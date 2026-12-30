import { clamp } from './math';
import { rasterizeTruthMask, type TruthStroke } from './truthBrush';

/**
 * Configurable cloud helper endpoint for "Magic Erase (for tricky backgrounds)".
 * Defaults to '/api/magic-fix'. If no backend helper is connected yet, the app
 * falls back gracefully with a friendly everyday message.
 */
export const MAGIC_FIX_ENDPOINT = '/api/magic-fix';

/**
 * Blends an erased result back onto the original image using a feathered mask
 * (0..1) so 100% of untouched pixels outside the painted area remain byte-for-byte
 * sharp and unaltered.
 */
export function blendEraseResultWithFeatheredMask(
  originalRgba: Uint8ClampedArray,
  erasedRgba: Uint8ClampedArray,
  mask: Float32Array
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(originalRgba);
  const pixelCount = Math.min(mask.length, Math.floor(originalRgba.length / 4));

  for (let i = 0; i < pixelCount; i++) {
    const m = mask[i];
    if (m <= 0.001) continue;
    const idx = i * 4;
    if (m >= 0.999) {
      out[idx] = erasedRgba[idx];
      out[idx + 1] = erasedRgba[idx + 1];
      out[idx + 2] = erasedRgba[idx + 2];
      out[idx + 3] = originalRgba[idx + 3];
    } else {
      const inv = 1 - m;
      out[idx] = Math.round(originalRgba[idx] * inv + erasedRgba[idx] * m);
      out[idx + 1] = Math.round(originalRgba[idx + 1] * inv + erasedRgba[idx + 1] * m);
      out[idx + 2] = Math.round(originalRgba[idx + 2] * inv + erasedRgba[idx + 2] * m);
      out[idx + 3] = originalRgba[idx + 3];
    }
  }

  return out;
}

/**
 * Fast local texture-matching inpainting ("Quick Erase") running 100% privately
 * on-device.
 *
 * Stage 1: Concentric inward boundary-onion fill seeded from clean surrounding pixels.
 * Stage 2: Local patch-guided texture transfer along the surrounding ring so skies,
 *          walls, grass, and masonry keep natural micro-texture instead of flat smudges.
 * Stage 3: Feathered edge compositing so untouched pixels stay 100% sharp and identical.
 */
export function inpaintMaskedRgba(
  srcRgba: Uint8ClampedArray,
  mask: Float32Array,
  width: number,
  height: number
): Uint8ClampedArray<ArrayBuffer> {
  const total = width * height;
  const work = new Float32Array(total * 3);
  const known = new Uint8Array(total);
  const hardMask = new Uint8Array(total);

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let maskedCount = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const idx = p * 4;
      work[p * 3] = srcRgba[idx];
      work[p * 3 + 1] = srcRgba[idx + 1];
      work[p * 3 + 2] = srcRgba[idx + 2];
      // Threshold slightly below feather skirt so the fill reaches cleanly under the transition
      if (mask[p] > 0.14) {
        known[p] = 0;
        hardMask[p] = 1;
        maskedCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      } else {
        known[p] = 1;
      }
    }
  }

  if (maskedCount === 0) {
    return new Uint8ClampedArray(srcRgba);
  }

  // Stage 1: Peel inward layer by layer (fast onion-skin boundary fill)
  const padMinX = Math.max(0, minX - 2);
  const padMaxX = Math.min(width - 1, maxX + 2);
  const padMinY = Math.max(0, minY - 2);
  const padMaxY = Math.min(height - 1, maxY + 2);

  const offsets = [
    [-1, 0, 1.0],
    [1, 0, 1.0],
    [0, -1, 1.0],
    [0, 1, 1.0],
    [-1, -1, 0.7],
    [1, -1, 0.7],
    [-1, 1, 0.7],
    [1, 1, 0.7],
  ] as const;

  let remaining = maskedCount;
  const maxRings = Math.max(width, height);
  const frontier: number[] = [];

  for (let ring = 0; ring < maxRings && remaining > 0; ring++) {
    frontier.length = 0;

    for (let y = padMinY; y <= padMaxY; y++) {
      const row = y * width;
      for (let x = padMinX; x <= padMaxX; x++) {
        const p = row + x;
        if (known[p] === 1) continue;

        let wSum = 0;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;

        for (let k = 0; k < offsets.length; k++) {
          const nx = x + offsets[k][0];
          const ny = y + offsets[k][1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const np = ny * width + nx;
          if (known[np] === 1) {
            const w = offsets[k][2];
            wSum += w;
            rSum += work[np * 3] * w;
            gSum += work[np * 3 + 1] * w;
            bSum += work[np * 3 + 2] * w;
          }
        }

        if (wSum > 0) {
          work[p * 3] = rSum / wSum;
          work[p * 3 + 1] = gSum / wSum;
          work[p * 3 + 2] = bSum / wSum;
          frontier.push(p);
        }
      }
    }

    if (frontier.length === 0) break;
    for (let i = 0; i < frontier.length; i++) {
      known[frontier[i]] = 1;
    }
    remaining -= frontier.length;
  }

  // Stage 2: Smooth harmonic relaxation inside the filled hole (prevents directional streaks)
  const relaxPasses = 12;
  const nextWork = new Float32Array(work);
  for (let pass = 0; pass < relaxPasses; pass++) {
    for (let y = Math.max(1, minY); y <= Math.min(height - 2, maxY); y++) {
      const row = y * width;
      for (let x = Math.max(1, minX); x <= Math.min(width - 2, maxX); x++) {
        const p = row + x;
        if (hardMask[p] === 0) continue;
        const pL = p - 1;
        const pR = p + 1;
        const pU = p - width;
        const pD = p + width;
        nextWork[p * 3] =
          (work[pL * 3] + work[pR * 3] + work[pU * 3] + work[pD * 3]) * 0.25;
        nextWork[p * 3 + 1] =
          (work[pL * 3 + 1] +
            work[pR * 3 + 1] +
            work[pU * 3 + 1] +
            work[pD * 3 + 1]) *
          0.25;
        nextWork[p * 3 + 2] =
          (work[pL * 3 + 2] +
            work[pR * 3 + 2] +
            work[pU * 3 + 2] +
            work[pD * 3 + 2]) *
          0.25;
      }
    }
    for (let y = Math.max(1, minY); y <= Math.min(height - 2, maxY); y++) {
      const row = y * width;
      for (let x = Math.max(1, minX); x <= Math.min(width - 2, maxX); x++) {
        const p = row + x;
        if (hardMask[p] === 0) continue;
        work[p * 3] = nextWork[p * 3];
        work[p * 3 + 1] = nextWork[p * 3 + 1];
        work[p * 3 + 2] = nextWork[p * 3 + 2];
      }
    }
  }

  // Stage 3: Texture matching — collect clean ring pixels around the hole and transfer high-frequency texture
  const ringSpan = clamp(Math.round(Math.max(maxX - minX, maxY - minY) * 0.35), 8, 42);
  const sampleMinX = Math.max(2, minX - ringSpan);
  const sampleMaxX = Math.min(width - 3, maxX + ringSpan);
  const sampleMinY = Math.max(2, minY - ringSpan);
  const sampleMaxY = Math.min(height - 3, maxY + ringSpan);

  // Build candidate clean sample pool from surrounding ring
  const samples: Array<{
    x: number;
    y: number;
    r: number;
    g: number;
    b: number;
    dr: number;
    dg: number;
    db: number;
  }> = [];

  const step = Math.max(1, Math.floor(Math.sqrt((sampleMaxX - sampleMinX + 1) * (sampleMaxY - sampleMinY + 1) / 900)));
  for (let y = sampleMinY; y <= sampleMaxY; y += step) {
    const row = y * width;
    for (let x = sampleMinX; x <= sampleMaxX; x += step) {
      const p = row + x;
      if (hardMask[p] === 1) continue;
      // Ensure 3x3 neighbourhood is clean
      if (
        hardMask[p - 1] ||
        hardMask[p + 1] ||
        hardMask[p - width] ||
        hardMask[p + width]
      ) {
        continue;
      }
      const r = srcRgba[p * 4];
      const g = srcRgba[p * 4 + 1];
      const b = srcRgba[p * 4 + 2];
      const avgR =
        (srcRgba[(p - 1) * 4] +
          srcRgba[(p + 1) * 4] +
          srcRgba[(p - width) * 4] +
          srcRgba[(p + width) * 4]) *
        0.25;
      const avgG =
        (srcRgba[(p - 1) * 4 + 1] +
          srcRgba[(p + 1) * 4 + 1] +
          srcRgba[(p - width) * 4 + 1] +
          srcRgba[(p + width) * 4 + 1]) *
        0.25;
      const avgB =
        (srcRgba[(p - 1) * 4 + 2] +
          srcRgba[(p + 1) * 4 + 2] +
          srcRgba[(p - width) * 4 + 2] +
          srcRgba[(p + width) * 4 + 2]) *
        0.25;

      samples.push({
        x,
        y,
        r,
        g,
        b,
        dr: r - avgR,
        dg: g - avgG,
        db: b - avgB,
      });
    }
  }

  const erased = new Uint8ClampedArray(srcRgba);
  const sampleLen = samples.length;

  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const p = row + x;
      if (hardMask[p] === 0) continue;

      let r = work[p * 3];
      let g = work[p * 3 + 1];
      let b = work[p * 3 + 2];

      if (sampleLen > 0) {
        // Deterministic spatial hash selects a nearby tone-matching sample to carry real grain/texture
        let bestIdx = ((x * 73856093) ^ (y * 19349663)) >>> 0;
        bestIdx %= sampleLen;
        let bestCost = Number.POSITIVE_INFINITY;

        // Check 8 deterministic nearby candidates to match local tone + proximity
        for (let k = 0; k < 8; k++) {
          const candIdx = (bestIdx + k * 17) % sampleLen;
          const s = samples[candIdx];
          const colorDist =
            Math.abs(s.r - r) + Math.abs(s.g - g) + Math.abs(s.b - b);
          const spaceDist = (Math.abs(s.x - x) + Math.abs(s.y - y)) * 0.25;
          const cost = colorDist + spaceDist;
          if (cost < bestCost) {
            bestCost = cost;
            bestIdx = candIdx;
          }
        }

        const chosen = samples[bestIdx];
        // Transfer subtle high-frequency texture detail while keeping smooth local colour continuity
        r = clamp(r + chosen.dr * 0.85, 0, 255);
        g = clamp(g + chosen.dg * 0.85, 0, 255);
        b = clamp(b + chosen.db * 0.85, 0, 255);
      }

      const idx = p * 4;
      erased[idx] = Math.round(r);
      erased[idx + 1] = Math.round(g);
      erased[idx + 2] = Math.round(b);
      erased[idx + 3] = srcRgba[idx + 3];
    }
  }

  return blendEraseResultWithFeatheredMask(srcRgba, erased, mask);
}

/**
 * Runs local Quick Erase directly on an HTMLCanvasElement and returns a new canvas.
 */
export function runQuickEraseOnCanvas(
  sourceCanvas: HTMLCanvasElement,
  strokes: TruthStroke[]
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return sourceCanvas;
  ctx.drawImage(sourceCanvas, 0, 0);

  if (strokes.length === 0) return out;

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const mask = rasterizeTruthMask(strokes, out.width, out.height);
  const result = inpaintMaskedRgba(imgData.data, mask, out.width, out.height);
  ctx.putImageData(new ImageData(result, out.width, out.height), 0, 0);
  return out;
}

export type MagicEraseResult =
  | { ok: true; canvas: HTMLCanvasElement; message: string }
  | { ok: false; message: string };

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not prepare photo'));
      },
      'image/png'
    );
  });
}

function loadBlobToCanvas(blob: Blob, width: number, height: number): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not read returned image'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode returned image'));
    };
    img.src = url;
  });
}

/**
 * Sends the photo and mask to `MAGIC_FIX_ENDPOINT` for tricky backgrounds.
 * When a result returns, automatically composites it through our feathered mask
 * so untouched areas stay 100% sharp and unaltered. If the helper is not connected,
 * returns a calm plain-English message without errors.
 */
export async function runMagicEraseOnCanvas(
  sourceCanvas: HTMLCanvasElement,
  strokes: TruthStroke[]
): Promise<MagicEraseResult> {
  if (strokes.length === 0) {
    return {
      ok: false,
      message: 'First rub over the person or thing you want gone, then tap Erase.',
    };
  }

  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const mask = rasterizeTruthMask(strokes, width, height);

  // Build grayscale mask canvas for the optional helper service
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const mCtx = maskCanvas.getContext('2d');
  if (mCtx) {
    const mImg = mCtx.createImageData(width, height);
    for (let i = 0; i < mask.length; i++) {
      const v = Math.round(mask[i] * 255);
      const idx = i * 4;
      mImg.data[idx] = v;
      mImg.data[idx + 1] = v;
      mImg.data[idx + 2] = v;
      mImg.data[idx + 3] = 255;
    }
    mCtx.putImageData(mImg, 0, 0);
  }

  try {
    const [imageBlob, maskBlob] = await Promise.all([
      canvasToPngBlob(sourceCanvas),
      canvasToPngBlob(maskCanvas),
    ]);

    const form = new FormData();
    form.append('image', imageBlob, 'photo.png');
    form.append('mask', maskBlob, 'mask.png');

    const response = await fetch(MAGIC_FIX_ENDPOINT, {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      return {
        ok: false,
        message:
          'The extra magic helper is not connected right now. Tap Quick Erase instead — it works privately right on your device.',
      };
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) {
      return {
        ok: false,
        message:
          'The extra magic helper is not connected right now. Tap Quick Erase instead — it works privately right on your device.',
      };
    }

    const returnedBlob = await response.blob();
    const returnedCanvas = await loadBlobToCanvas(returnedBlob, width, height);

    // Strictly preserve untouched pixels outside the feathered mask
    const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    const retCtx = returnedCanvas.getContext('2d', { willReadFrequently: true });
    if (!srcCtx || !retCtx) {
      return {
        ok: false,
        message: 'Could not finish blending the photo. Please try Quick Erase.',
      };
    }

    const origData = srcCtx.getImageData(0, 0, width, height).data;
    const retData = retCtx.getImageData(0, 0, width, height).data;
    const blended = blendEraseResultWithFeatheredMask(origData, retData, mask);

    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = width;
    finalCanvas.height = height;
    const fCtx = finalCanvas.getContext('2d');
    if (!fCtx) {
      return {
        ok: false,
        message: 'Could not prepare the updated photo.',
      };
    }
    fCtx.putImageData(new ImageData(blended, width, height), 0, 0);

    return {
      ok: true,
      canvas: finalCanvas,
      message: 'Removed the marked area while keeping the rest of your photo sharp.',
    };
  } catch {
    return {
      ok: false,
      message:
        'The extra magic helper is not connected right now. Tap Quick Erase instead — it works privately right on your device.',
    };
  }
}
