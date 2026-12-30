import { blendFaceRegionsRgba, type FaceBox } from '../ai/faceLock';
import { clamp } from './math';
import { cloneSettings, type EditSettings, type PhotoAnalysis } from './types';

function median9(
  a0: number,
  a1: number,
  a2: number,
  a3: number,
  a4: number,
  a5: number,
  a6: number,
  a7: number,
  a8: number
): number {
  const arr = [a0, a1, a2, a3, a4, a5, a6, a7, a8];
  arr.sort((x, y) => x - y);
  return arr[4];
}

/**
 * Pure impulse dust & fine scratch remover for old scanned/printed photos.
 * Only replaces pixels that stand out sharply from their 3×3 neighbourhood
 * (dust specks, pinhole scratches, JPEG blocks), leaving real detail intact.
 */
export function applyDustAndScratchCleanupRgba(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 24
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(srcRgba);
  if (width < 3 || height < 3) return out;

  for (let y = 1; y < height - 1; y++) {
    const rowU = (y - 1) * width;
    const row = y * width;
    const rowD = (y + 1) * width;

    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      const idx = p * 4;

      const pUL = (rowU + x - 1) * 4;
      const pU = (rowU + x) * 4;
      const pUR = (rowU + x + 1) * 4;
      const pL = (row + x - 1) * 4;
      const pR = (row + x + 1) * 4;
      const pDL = (rowD + x - 1) * 4;
      const pD = (rowD + x) * 4;
      const pDR = (rowD + x + 1) * 4;

      const medR = median9(
        srcRgba[pUL],
        srcRgba[pU],
        srcRgba[pUR],
        srcRgba[pL],
        srcRgba[idx],
        srcRgba[pR],
        srcRgba[pDL],
        srcRgba[pD],
        srcRgba[pDR]
      );
      const medG = median9(
        srcRgba[pUL + 1],
        srcRgba[pU + 1],
        srcRgba[pUR + 1],
        srcRgba[pL + 1],
        srcRgba[idx + 1],
        srcRgba[pR + 1],
        srcRgba[pDL + 1],
        srcRgba[pD + 1],
        srcRgba[pDR + 1]
      );
      const medB = median9(
        srcRgba[pUL + 2],
        srcRgba[pU + 2],
        srcRgba[pUR + 2],
        srcRgba[pL + 2],
        srcRgba[idx + 2],
        srcRgba[pR + 2],
        srcRgba[pDL + 2],
        srcRgba[pD + 2],
        srcRgba[pDR + 2]
      );

      const diff =
        (Math.abs(srcRgba[idx] - medR) +
          Math.abs(srcRgba[idx + 1] - medG) +
          Math.abs(srcRgba[idx + 2] - medB)) /
        3;

      if (diff >= threshold) {
        // Strong dust speck or thin scratch -> replace cleanly with local median
        out[idx] = medR;
        out[idx + 1] = medG;
        out[idx + 2] = medB;
      } else if (diff >= threshold * 0.55) {
        // Mild compression block / subtle speckle -> gently blend toward median
        const blend = (diff - threshold * 0.55) / (threshold * 0.45);
        const inv = 1 - blend * 0.5;
        const w = blend * 0.5;
        out[idx] = Math.round(srcRgba[idx] * inv + medR * w);
        out[idx + 1] = Math.round(srcRgba[idx + 1] * inv + medG * w);
        out[idx + 2] = Math.round(srcRgba[idx + 2] * inv + medB * w);
      }
    }
  }

  return out;
}

/**
 * Computes calm, well-balanced restoration settings for faded/aged photos:
 * heavy compression & noise cleanup, faded-colour & contrast recovery, gentle
 * crispness, and natural Face Protection (65%).
 */
export function computeRestoreOldPhotoSettings(
  current: EditSettings,
  analysis: PhotoAnalysis | null
): EditSettings {
  const next = cloneSettings(current);

  // Heavy noise / compression cleanup + subtle print-safe crispness
  next.denoise = Math.max(next.denoise, 54);
  next.microClarity = Math.max(next.microClarity, 22);
  next.sharpen = Math.max(next.sharpen, 18);
  next.faceBlend = 65;

  if (!analysis) {
    next.contrast = clamp(next.contrast + 22, -100, 100);
    next.dehaze = clamp(next.dehaze + 24, -50, 100);
    next.vibrance = clamp(next.vibrance + 20, -100, 100);
    return next;
  }

  // Lift dark aged prints or calm blown-out scans
  if (analysis.meanLuma < 0.42) {
    const lift = clamp((0.46 - analysis.meanLuma) * 1.9, 0.25, 0.95);
    next.exposure = Number(lift.toFixed(2));
    next.shadows = clamp(Math.round((0.46 - analysis.meanLuma) * 90), 18, 45);
  } else if (analysis.meanLuma > 0.7) {
    next.exposure = -0.3;
    next.highlights = -35;
  }

  // Recover faded contrast and milky black levels
  if (analysis.contrastSpread < 0.65 || analysis.hazeScore > 0.2) {
    next.contrast = clamp(Math.round((0.72 - analysis.contrastSpread) * 65), 16, 36);
    next.dehaze = clamp(Math.round(analysis.hazeScore * 65) + 16, 16, 42);
  } else {
    next.contrast = Math.max(next.contrast, 14);
    next.dehaze = Math.max(next.dehaze, 12);
  }

  // Gently neutralize aged yellow/magenta colour casts on old prints
  if (Math.abs(analysis.colorCastWarmth) > 0.04) {
    next.warmth = clamp(Math.round(-analysis.colorCastWarmth * 170), -42, 36);
  }
  if (Math.abs(analysis.colorCastTint) > 0.04) {
    next.tint = clamp(Math.round(-analysis.colorCastTint * 140), -30, 30);
  }

  // Restore faded colour richness naturally
  if (analysis.meanSaturation < 0.3) {
    next.vibrance = clamp(Math.round((0.36 - analysis.meanSaturation) * 110), 18, 42);
  } else {
    next.vibrance = Math.max(next.vibrance, 12);
  }

  return next;
}

/**
 * Runs on-device dust & scratch cleanup on a photo canvas while keeping detected
 * faces protected with feathered elliptical blending.
 */
export function runOldPhotoCleanupOnCanvas(
  sourceCanvas: HTMLCanvasElement,
  faceBoxes: FaceBox[]
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return sourceCanvas;
  ctx.drawImage(sourceCanvas, 0, 0);

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const cleaned = applyDustAndScratchCleanupRgba(imgData.data, out.width, out.height, 22);

  // Protect detected faces naturally so eyes and skin expressions stay true to the original
  const finalRgba =
    faceBoxes.length > 0
      ? blendFaceRegionsRgba(cleaned, imgData.data, out.width, out.height, faceBoxes, 65)
      : cleaned;

  ctx.putImageData(new ImageData(finalRgba, out.width, out.height), 0, 0);
  return out;
}
