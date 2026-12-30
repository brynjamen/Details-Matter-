import { clamp } from '../engine/math';

export type BackgroundEditMode = 'none' | 'blur' | 'white' | 'transparent' | 'custom';

const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';
const SELFIE_SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

type MediaPipeImageSegmenter = {
  segment: (image: HTMLCanvasElement) => {
    confidenceMasks?: Array<{
      width: number;
      height: number;
      getAsFloat32Array: () => Float32Array;
    }>;
    categoryMask?: {
      width: number;
      height: number;
      getAsUint8Array: () => Uint8Array;
    };
    close?: () => void;
  };
};

let segmenterPromise: Promise<MediaPipeImageSegmenter | null> | null = null;

function isHarmlessTfliteInfo(args: unknown[]): boolean {
  const first = args[0];
  return (
    typeof first === 'string' &&
    first.startsWith('INFO: Created TensorFlow Lite')
  );
}

async function withQuietTfliteInfo<T>(fn: () => Promise<T>): Promise<T> {
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    if (isHarmlessTfliteInfo(args)) return;
    originalError.apply(console, args);
  };
  try {
    return await fn();
  } finally {
    console.error = originalError;
  }
}

/**
 * Lazily loads Apache 2.0 @mediapipe/tasks-vision Image Segmenter locally on-device.
 */
async function getImageSegmenter(): Promise<MediaPipeImageSegmenter | null> {
  if (typeof window === 'undefined') return null;
  if (segmenterPromise) return segmenterPromise;

  segmenterPromise = withQuietTfliteInfo(async () => {
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      const segmenter = await vision.ImageSegmenter.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: SELFIE_SEGMENTER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      return segmenter as unknown as MediaPipeImageSegmenter;
    } catch {
      return null;
    }
  });

  return segmenterPromise;
}

/**
 * Smooths a normalized 0..1 foreground mask with a fast separable 3×3 tent blur
 * to prevent harsh stair-stepped cutouts around hair and shoulders.
 */
export function smoothForegroundMask(
  mask: Float32Array,
  width: number,
  height: number,
  passes = 2
): Float32Array {
  let cur = new Float32Array(mask);
  let next = new Float32Array(mask.length);

  for (let pass = 0; pass < passes; pass++) {
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(width - 1, x + 1);
        next[row + x] = (cur[row + xm] + cur[row + x] * 2 + cur[row + xp]) * 0.25;
      }
    }
    // Vertical pass
    for (let y = 0; y < height; y++) {
      const ym = Math.max(0, y - 1) * width;
      const yc = y * width;
      const yp = Math.min(height - 1, y + 1) * width;
      for (let x = 0; x < width; x++) {
        cur[yc + x] = (next[ym + x] + next[yc + x] * 2 + next[yp + x]) * 0.25;
      }
    }
  }

  return cur;
}

/**
 * Deterministic local center-saliency foreground fallback when the device is
 * offline or when the photo has an object/scene without a detected person.
 */
export function buildFallbackSubjectMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const mask = new Float32Array(width * height);

  // Sample perimeter border average colour as background prior
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let count = 0;
  const stepX = Math.max(1, Math.floor(width / 32));
  const stepY = Math.max(1, Math.floor(height / 32));
  for (let x = 0; x < width; x += stepX) {
    const topIdx = x * 4;
    const botIdx = ((height - 1) * width + x) * 4;
    bgR += rgba[topIdx] + rgba[botIdx];
    bgG += rgba[topIdx + 1] + rgba[botIdx + 1];
    bgB += rgba[topIdx + 2] + rgba[botIdx + 2];
    count += 2;
  }
  for (let y = 0; y < height; y += stepY) {
    const leftIdx = y * width * 4;
    const rightIdx = (y * width + width - 1) * 4;
    bgR += rgba[leftIdx] + rgba[rightIdx];
    bgG += rgba[leftIdx + 1] + rgba[rightIdx + 1];
    bgB += rgba[leftIdx + 2] + rgba[rightIdx + 2];
    count += 2;
  }
  bgR /= Math.max(1, count);
  bgG /= Math.max(1, count);
  bgB /= Math.max(1, count);

  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height;
    const dy = (ny - 0.56) / 0.42;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5) / width;
      const dx = (nx - 0.5) / 0.36;
      const radial = Math.sqrt(dx * dx + dy * dy);
      const centerWeight = clamp(1.22 - radial, 0, 1);

      const idx = (row + x) * 4;
      const colourDiff =
        (Math.abs(rgba[idx] - bgR) +
          Math.abs(rgba[idx + 1] - bgG) +
          Math.abs(rgba[idx + 2] - bgB)) /
        (3 * 95);

      const raw = clamp(centerWeight * 0.72 + colourDiff * centerWeight * 0.55, 0, 1);
      // Soft S-curve threshold for a pleasing portrait-style foreground isolation
      const s = clamp((raw - 0.28) / 0.38, 0, 1);
      mask[row + x] = s * s * (3 - 2 * s);
    }
  }

  return smoothForegroundMask(mask, width, height, 3);
}

/**
 * Bilinearly resamples a float mask to any target dimensions.
 */
export function resampleMask(
  mask: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Float32Array {
  if (srcW === dstW && srcH === dstH) return mask;
  const out = new Float32Array(dstW * dstH);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = clamp((y + 0.5) * scaleY - 0.5, 0, srcH - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    const row = y * dstW;

    for (let x = 0; x < dstW; x++) {
      const sx = clamp((x + 0.5) * scaleX - 0.5, 0, srcW - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const v00 = mask[y0 * srcW + x0];
      const v10 = mask[y0 * srcW + x1];
      const v01 = mask[y1 * srcW + x0];
      const v11 = mask[y1 * srcW + x1];
      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      out[row + x] = top + (bot - top) * fy;
    }
  }

  return out;
}

/**
 * Separable box blur on RGBA pixels (3 passes ≈ true Gaussian blur) for pure
 * local background softening without relying on browser-specific filter quirks.
 */
function boxBlurRgba(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number
): Uint8ClampedArray<ArrayBuffer> {
  const r = clamp(Math.round(radius), 1, 36);
  let cur = new Uint8ClampedArray(src);
  let tmp = new Uint8ClampedArray(src.length);

  for (let pass = 0; pass < 2; pass++) {
    // Horizontal
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const span = r * 2 + 1;

      for (let k = -r; k <= r; k++) {
        const cx = clamp(k, 0, width - 1);
        const idx = (row + cx) * 4;
        rSum += cur[idx];
        gSum += cur[idx + 1];
        bSum += cur[idx + 2];
      }

      for (let x = 0; x < width; x++) {
        const outIdx = (row + x) * 4;
        tmp[outIdx] = Math.round(rSum / span);
        tmp[outIdx + 1] = Math.round(gSum / span);
        tmp[outIdx + 2] = Math.round(bSum / span);
        tmp[outIdx + 3] = cur[outIdx + 3];

        const removeX = clamp(x - r, 0, width - 1);
        const addX = clamp(x + r + 1, 0, width - 1);
        const remIdx = (row + removeX) * 4;
        const addIdx = (row + addX) * 4;
        rSum += cur[addIdx] - cur[remIdx];
        gSum += cur[addIdx + 1] - cur[remIdx + 1];
        bSum += cur[addIdx + 2] - cur[remIdx + 2];
      }
    }

    // Vertical
    for (let x = 0; x < width; x++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const span = r * 2 + 1;

      for (let k = -r; k <= r; k++) {
        const cy = clamp(k, 0, height - 1);
        const idx = (cy * width + x) * 4;
        rSum += tmp[idx];
        gSum += tmp[idx + 1];
        bSum += tmp[idx + 2];
      }

      for (let y = 0; y < height; y++) {
        const outIdx = (y * width + x) * 4;
        cur[outIdx] = Math.round(rSum / span);
        cur[outIdx + 1] = Math.round(gSum / span);
        cur[outIdx + 2] = Math.round(bSum / span);
        cur[outIdx + 3] = tmp[outIdx + 3];

        const removeY = clamp(y - r, 0, height - 1);
        const addY = clamp(y + r + 1, 0, height - 1);
        const remIdx = (removeY * width + x) * 4;
        const addIdx = (addY * width + x) * 4;
        rSum += tmp[addIdx] - tmp[remIdx];
        gSum += tmp[addIdx + 1] - tmp[remIdx + 1];
        bSum += tmp[addIdx + 2] - tmp[remIdx + 2];
      }
    }
  }

  return cur;
}

/**
 * Pure RGBA background compositor (unit-testable in Node).
 * Supports 'blur', 'white', 'transparent', and 'custom' background replacement.
 */
export function applyBackgroundCompositeRgba(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  fgMask: Float32Array,
  mode: Exclude<BackgroundEditMode, 'none'>,
  options?: {
    blurStrength?: number; // 0..100
    customBgRgba?: Uint8ClampedArray | null;
  }
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(srcRgba.length);
  const pixelCount = width * height;

  if (mode === 'transparent') {
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const fg = clamp(fgMask[i], 0, 1);
      out[idx] = srcRgba[idx];
      out[idx + 1] = srcRgba[idx + 1];
      out[idx + 2] = srcRgba[idx + 2];
      out[idx + 3] = Math.round(srcRgba[idx + 3] * fg);
    }
    return out;
  }

  if (mode === 'white') {
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const fg = clamp(fgMask[i], 0, 1);
      const bg = 1 - fg;
      out[idx] = Math.round(srcRgba[idx] * fg + 255 * bg);
      out[idx + 1] = Math.round(srcRgba[idx + 1] * fg + 255 * bg);
      out[idx + 2] = Math.round(srcRgba[idx + 2] * fg + 255 * bg);
      out[idx + 3] = 255;
    }
    return out;
  }

  if (mode === 'custom' && options?.customBgRgba && options.customBgRgba.length === srcRgba.length) {
    const bgData = options.customBgRgba;
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const fg = clamp(fgMask[i], 0, 1);
      const bg = 1 - fg;
      out[idx] = Math.round(srcRgba[idx] * fg + bgData[idx] * bg);
      out[idx + 1] = Math.round(srcRgba[idx + 1] * fg + bgData[idx + 1] * bg);
      out[idx + 2] = Math.round(srcRgba[idx + 2] * fg + bgData[idx + 2] * bg);
      out[idx + 3] = 255;
    }
    return out;
  }

  // Blur background mode (default)
  const strength = clamp(options?.blurStrength ?? 55, 0, 100);
  const maxDim = Math.max(width, height);
  const blurRadius = Math.max(2, Math.round((strength / 100) * Math.max(10, maxDim * 0.022)));
  const blurred = boxBlurRgba(srcRgba, width, height, blurRadius);

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const fg = clamp(fgMask[i], 0, 1);
    const bg = 1 - fg;
    out[idx] = Math.round(srcRgba[idx] * fg + blurred[idx] * bg);
    out[idx + 1] = Math.round(srcRgba[idx + 1] * fg + blurred[idx + 1] * bg);
    out[idx + 2] = Math.round(srcRgba[idx + 2] * fg + blurred[idx + 2] * bg);
    out[idx + 3] = 255;
  }

  return out;
}

export interface ForegroundSegmentation {
  mask: Float32Array;
  width: number;
  height: number;
  usedFallback: boolean;
}

/**
 * Segments the foreground person/subject privately on-device using Apache 2.0
 * MediaPipe Image Segmenter, falling back smoothly to local saliency if offline
 * or if no person is present in the scene.
 */
export async function segmentSubjectInCanvas(
  sourceCanvas: HTMLCanvasElement
): Promise<ForegroundSegmentation> {
  const maxEdge = 512;
  const scale = Math.min(1, maxEdge / Math.max(sourceCanvas.width, sourceCanvas.height));
  const w = Math.max(32, Math.round(sourceCanvas.width * scale));
  const h = Math.max(32, Math.round(sourceCanvas.height * scale));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      mask: new Float32Array(w * h).fill(1),
      width: w,
      height: h,
      usedFallback: true,
    };
  }
  ctx.drawImage(sourceCanvas, 0, 0, w, h);

  const segmenter = await getImageSegmenter();
  if (segmenter) {
    try {
      const result = await withQuietTfliteInfo(async () => segmenter.segment(work));
      const confMask = result.confidenceMasks?.[0];
      if (confMask) {
        const raw = confMask.getAsFloat32Array();
        const mw = confMask.width;
        const mh = confMask.height;

        // Check whether a real subject was detected (avoid empty all-zero masks on landscapes)
        let fgPixels = 0;
        for (let i = 0; i < raw.length; i++) {
          if (raw[i] > 0.45) fgPixels++;
        }
        const coverage = fgPixels / Math.max(1, raw.length);
        const copied = new Float32Array(raw);
        result.close?.();

        if (coverage > 0.03 && coverage < 0.96) {
          const smoothed = smoothForegroundMask(copied, mw, mh, 2);
          return {
            mask: smoothed,
            width: mw,
            height: mh,
            usedFallback: false,
          };
        }
      } else {
        result.close?.();
      }
    } catch {
      // Fall through cleanly to local subject mask
    }
  }

  const fallbackRgba = ctx.getImageData(0, 0, w, h).data;
  return {
    mask: buildFallbackSubjectMask(fallbackRgba, w, h),
    width: w,
    height: h,
    usedFallback: true,
  };
}

/**
 * Renders a background-edited canvas from `sourceCanvas` and a precomputed
 * `ForegroundSegmentation`. Fast enough for live blur-slider updates.
 */
export function compositeBackgroundOnCanvas(
  sourceCanvas: HTMLCanvasElement,
  segmentation: ForegroundSegmentation,
  mode: Exclude<BackgroundEditMode, 'none'>,
  options?: {
    blurStrength?: number;
    customBgCanvas?: HTMLCanvasElement | null;
  }
): HTMLCanvasElement {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return sourceCanvas;

  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return sourceCanvas;
  const srcRgba = srcCtx.getImageData(0, 0, width, height).data;

  const fgMask = resampleMask(
    segmentation.mask,
    segmentation.width,
    segmentation.height,
    width,
    height
  );

  let customBgRgba: Uint8ClampedArray | null = null;
  if (mode === 'custom' && options?.customBgCanvas) {
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = width;
    bgCanvas.height = height;
    const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true });
    if (bgCtx) {
      // Cover-fit the chosen background image cleanly without stretching
      const srcBg = options.customBgCanvas;
      const scale = Math.max(width / srcBg.width, height / srcBg.height);
      const drawW = srcBg.width * scale;
      const drawH = srcBg.height * scale;
      const dx = (width - drawW) / 2;
      const dy = (height - drawH) / 2;
      bgCtx.drawImage(srcBg, dx, dy, drawW, drawH);
      customBgRgba = bgCtx.getImageData(0, 0, width, height).data;
    }
  }

  const composed = applyBackgroundCompositeRgba(srcRgba, width, height, fgMask, mode, {
    blurStrength: options?.blurStrength,
    customBgRgba,
  });

  ctx.putImageData(new ImageData(composed, width, height), 0, 0);
  return out;
}
