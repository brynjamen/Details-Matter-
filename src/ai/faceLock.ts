export interface FaceBox {
  x: number; // normalized 0..1 left
  y: number; // normalized 0..1 top
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  score: number; // 0..1 confidence
}

const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';
const BLAZEFACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

type MediaPipeFaceDetector = {
  detect: (image: HTMLCanvasElement) => {
    detections: Array<{
      boundingBox?: {
        originX: number;
        originY: number;
        width: number;
        height: number;
      };
      categories?: Array<{ score?: number }>;
    }>;
  };
};

let detectorPromise: Promise<MediaPipeFaceDetector | null> | null = null;

function isHarmlessTfliteInfo(args: unknown[]): boolean {
  const first = args[0];
  return (
    typeof first === 'string' &&
    first.startsWith('INFO: Created TensorFlow Lite')
  );
}

/**
 * MediaPipe's Emscripten WASM runtime writes its startup
 * "INFO: Created TensorFlow Lite XNNPACK delegate for CPU." message to stderr
 * (console.error). This scoped wrapper suppresses only that benign INFO line
 * while forwarding every genuine error untouched.
 */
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
 * Lazily loads @mediapipe/tasks-vision Face Detector (Apache 2.0) on first use
 * so initial page boot remains fast and offline-resilient.
 */
async function getFaceDetector(): Promise<MediaPipeFaceDetector | null> {
  if (typeof window === 'undefined') return null;
  if (detectorPromise) return detectorPromise;

  detectorPromise = withQuietTfliteInfo(async () => {
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      const detector = await vision.FaceDetector.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: BLAZEFACE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.45,
      });
      return detector as unknown as MediaPipeFaceDetector;
    } catch {
      // Offline or blocked CDN: fail silently without disturbing the user
      return null;
    }
  });

  return detectorPromise;
}

/**
 * Automatically detects all faces on an uploaded photo canvas.
 * Runs locally on-device and returns normalized FaceBox coordinates (0..1).
 */
export async function detectFacesInCanvas(
  sourceCanvas: HTMLCanvasElement
): Promise<FaceBox[]> {
  if (sourceCanvas.width < 16 || sourceCanvas.height < 16) return [];
  const detector = await getFaceDetector();
  if (!detector) return [];

  try {
    // Downscale a working copy if huge so MediaPipe stays instantaneous on phones
    const maxEdge = 960;
    let target = sourceCanvas;
    if (Math.max(sourceCanvas.width, sourceCanvas.height) > maxEdge) {
      const scale = maxEdge / Math.max(sourceCanvas.width, sourceCanvas.height);
      const tmp = document.createElement('canvas');
      tmp.width = Math.max(32, Math.round(sourceCanvas.width * scale));
      tmp.height = Math.max(32, Math.round(sourceCanvas.height * scale));
      const ctx = tmp.getContext('2d');
      if (ctx) {
        ctx.drawImage(sourceCanvas, 0, 0, tmp.width, tmp.height);
        target = tmp;
      }
    }

    const result = await withQuietTfliteInfo(async () => detector.detect(target));
    const w = target.width;
    const h = target.height;
    const boxes: FaceBox[] = [];

    for (const det of result.detections ?? []) {
      const bb = det.boundingBox;
      if (!bb || bb.width <= 0 || bb.height <= 0) continue;
      // Slightly pad the face box to include forehead & chin naturally
      const padX = bb.width * 0.1;
      const padY = bb.height * 0.14;
      const x = Math.max(0, (bb.originX - padX) / w);
      const y = Math.max(0, (bb.originY - padY) / h);
      const bw = Math.min(1 - x, (bb.width + padX * 2) / w);
      const bh = Math.min(1 - y, (bb.height + padY * 2) / h);
      const score = det.categories?.[0]?.score ?? 0.7;
      boxes.push({ x, y, width: bw, height: bh, score });
    }

    return boxes;
  } catch {
    return [];
  }
}

/**
 * Computes a smooth feathered elliptical mask weight (0..1) at normalized pixel
 * coordinate (nx, ny) for a single FaceBox.
 * Core (radius <= 0.58) has weight 1.0; outer feather smoothly cosine-fades to 0 at 1.05.
 */
export function computeEllipticalFaceWeight(
  nx: number,
  ny: number,
  box: FaceBox
): number {
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  const rx = Math.max(0.001, box.width * 0.52);
  const ry = Math.max(0.001, box.height * 0.54);

  const dx = (nx - cx) / rx;
  const dy = (ny - cy) / ry;
  const dist = Math.sqrt(dx * dx + dy * dy);

  const innerR = 0.58;
  const outerR = 1.05;
  if (dist <= innerR) return 1;
  if (dist >= outerR) return 0;

  const t = (dist - innerR) / (outerR - innerR);
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

/**
 * Pure RGBA pixel blender for Face Protection (unit-testable in Node).
 * Blends `upscaledRgba` toward `originalRgba` inside feathered elliptical face
 * masks according to `blendPercent` (0..100, default 65% in Easy Mode).
 */
export function blendFaceRegionsRgba(
  upscaledRgba: Uint8ClampedArray,
  originalRgba: Uint8ClampedArray,
  width: number,
  height: number,
  faces: FaceBox[],
  blendPercent: number
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(upscaledRgba);
  const strength = Math.min(1, Math.max(0, blendPercent / 100));
  if (faces.length === 0 || strength <= 0.001) {
    return out;
  }

  for (let f = 0; f < faces.length; f++) {
    const box = faces[f];
    const minX = Math.max(0, Math.floor((box.x - box.width * 0.08) * width));
    const maxX = Math.min(
      width - 1,
      Math.ceil((box.x + box.width * 1.08) * width)
    );
    const minY = Math.max(0, Math.floor((box.y - box.height * 0.08) * height));
    const maxY = Math.min(
      height - 1,
      Math.ceil((box.y + box.height * 1.08) * height)
    );

    for (let y = minY; y <= maxY; y++) {
      const ny = (y + 0.5) / height;
      const row = y * width;
      for (let x = minX; x <= maxX; x++) {
        const nx = (x + 0.5) / width;
        const mask = computeEllipticalFaceWeight(nx, ny, box);
        if (mask <= 0.001) continue;

        const alpha = mask * strength;
        const inv = 1 - alpha;
        const idx = (row + x) * 4;
        out[idx] = Math.round(out[idx] * inv + originalRgba[idx] * alpha);
        out[idx + 1] = Math.round(out[idx + 1] * inv + originalRgba[idx + 1] * alpha);
        out[idx + 2] = Math.round(out[idx + 2] * inv + originalRgba[idx + 2] * alpha);
      }
    }
  }

  return out;
}
