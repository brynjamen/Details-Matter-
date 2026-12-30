import { computeEllipticalFaceWeight, type FaceBox } from '../ai/faceLock';
import { clamp, clampByte } from './math';
import type { TruthPoint } from './truthBrush';

export interface MaskBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LightingMatchGains {
  rGain: number;
  gGain: number;
  bGain: number;
  lumaOffset: number;
}

export interface PersonPlacement {
  /** Normalized center X on main photo (0..1) */
  cx: number;
  /** Normalized center Y on main photo (0..1) */
  cy: number;
  /** Height of placed subject as a fraction of main photo height (0.12..1.25) */
  scale: number;
  /** Whether to match brightness & warmth to the main photo */
  matchLighting: boolean;
  /** Edge softening slider (0..100) */
  softenEdges: number;
  /** Soft natural shadow behind/under the added person */
  softShadow: boolean;
}

/**
 * Finds the tight bounding box around the segmented person/subject so placing
 * them onto the main photo feels natural without huge transparent borders.
 */
export function trimCutoutBounds(
  mask: Float32Array,
  width: number,
  height: number,
  threshold = 0.14
): MaskBounds {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[row + x] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, width, height };
  }

  const padX = Math.max(4, Math.round((maxX - minX + 1) * 0.04));
  const padY = Math.max(4, Math.round((maxY - minY + 1) * 0.04));
  const x = Math.max(0, minX - padX);
  const y = Math.max(0, minY - padY);
  const x2 = Math.min(width, maxX + 1 + padX);
  const y2 = Math.min(height, maxY + 1 + padY);

  return {
    x,
    y,
    width: Math.max(1, x2 - x),
    height: Math.max(1, y2 - y),
  };
}

/**
 * Computes natural brightness & colour-temperature gains so a person cut out
 * from another photo blends smoothly into the main photo's lighting.
 * Ignores extreme black/white pixels (<15 or >245) and clamps strictly so
 * skin tones never look artificial.
 */
export function computeLightingMatchGains(
  mainRgba: Uint8ClampedArray,
  mainWidth: number,
  mainHeight: number,
  subjectRgba: Uint8ClampedArray,
  subjectMask: Float32Array,
  subjWidth: number,
  subjHeight: number
): LightingMatchGains {
  let mR = 0;
  let mG = 0;
  let mB = 0;
  let mCount = 0;
  const mainPixels = mainWidth * mainHeight;
  const mainStep = Math.max(1, Math.floor(mainPixels / 8000));

  for (let p = 0; p < mainPixels; p += mainStep) {
    const idx = p * 4;
    const r = mainRgba[idx];
    const g = mainRgba[idx + 1];
    const b = mainRgba[idx + 2];
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma < 15 || luma > 245) continue;
    mR += r;
    mG += g;
    mB += b;
    mCount++;
  }

  let sR = 0;
  let sG = 0;
  let sB = 0;
  let sCount = 0;
  const subjPixels = subjWidth * subjHeight;
  const subjStep = Math.max(1, Math.floor(subjPixels / 8000));

  for (let p = 0; p < subjPixels; p += subjStep) {
    if (subjectMask[p] < 0.55) continue;
    const idx = p * 4;
    const r = subjectRgba[idx];
    const g = subjectRgba[idx + 1];
    const b = subjectRgba[idx + 2];
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma < 15 || luma > 245) continue;
    sR += r;
    sG += g;
    sB += b;
    sCount++;
  }

  if (mCount < 16 || sCount < 16) {
    return { rGain: 1, gGain: 1, bGain: 1, lumaOffset: 0 };
  }

  const avgMR = mR / mCount;
  const avgMG = mG / mCount;
  const avgMB = mB / mCount;
  const avgMLuma = 0.2126 * avgMR + 0.7152 * avgMG + 0.0722 * avgMB;

  const avgSR = Math.max(12, sR / sCount);
  const avgSG = Math.max(12, sG / sCount);
  const avgSB = Math.max(12, sB / sCount);
  const avgSLuma = 0.2126 * avgSR + 0.7152 * avgSG + 0.0722 * avgSB;

  // Dampen by 62% so the person keeps their own clothing/skin character while sharing the scene's light
  const damp = 0.62;
  const rGain = clamp(1 + (avgMR / avgSR - 1) * damp, 0.78, 1.28);
  const gGain = clamp(1 + (avgMG / avgSG - 1) * damp, 0.78, 1.28);
  const bGain = clamp(1 + (avgMB / avgSB - 1) * damp, 0.78, 1.28);

  // Subtle brightness shift in 0..255 space when overall scene brightness differs strongly
  const lumaOffset = clamp((avgMLuma - avgSLuma) * 0.16, -24, 24);

  return { rGain, gGain, bGain, lumaOffset };
}

/**
 * Progressively softens the outer boundary of a 0..1 foreground cutout mask
 * without shrinking the subject away.
 */
export function applyEdgeSofteningToMask(
  mask: Float32Array,
  width: number,
  height: number,
  softenAmount: number
): Float32Array {
  const amt = clamp(softenAmount, 0, 100);
  if (amt <= 1) return new Float32Array(mask);

  const passes = Math.max(1, Math.round((amt / 100) * 6));
  let cur = new Float32Array(mask);
  let tmp = new Float32Array(mask.length);

  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(width - 1, x + 1);
        tmp[row + x] = (cur[row + xm] + cur[row + x] * 2 + cur[row + xp]) * 0.25;
      }
    }
    for (let y = 0; y < height; y++) {
      const ym = Math.max(0, y - 1) * width;
      const yc = y * width;
      const yp = Math.min(height - 1, y + 1) * width;
      for (let x = 0; x < width; x++) {
        const blurred = (tmp[ym + x] + tmp[yc + x] * 2 + tmp[yp + x]) * 0.25;
        // Keep deep interior solid while softening edges inward so no halo leaks in
        cur[yc + x] = Math.min(cur[yc + x], blurred);
      }
    }
  }

  return cur;
}

function sampleRgbaBilinear(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  fx: number,
  fy: number
): [number, number, number] {
  const cx = clamp(fx, 0, width - 1);
  const cy = clamp(fy, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  const r = rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11;
  const g =
    rgba[i00 + 1] * w00 +
    rgba[i10 + 1] * w10 +
    rgba[i01 + 1] * w01 +
    rgba[i11 + 1] * w11;
  const b =
    rgba[i00 + 2] * w00 +
    rgba[i10 + 2] * w10 +
    rgba[i01 + 2] * w01 +
    rgba[i11 + 2] * w11;

  return [r, g, b];
}

function sampleMaskBilinear(
  mask: Float32Array,
  width: number,
  height: number,
  fx: number,
  fy: number
): number {
  const cx = clamp(fx, 0, width - 1);
  const cy = clamp(fy, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const v00 = mask[y0 * width + x0];
  const v10 = mask[y0 * width + x1];
  const v01 = mask[y1 * width + x0];
  const v11 = mask[y1 * width + x1];

  return (
    v00 * (1 - tx) * (1 - ty) +
    v10 * tx * (1 - ty) +
    v01 * (1 - tx) * ty +
    v11 * tx * ty
  );
}

/**
 * Pure RGBA compositor for "Add someone from another photo" (unit-testable in Node).
 * Places a segmented person onto `baseRgba` with optional lighting match,
 * softened edges, and a natural soft shadow behind/beneath them.
 */
export function compositeAddedPersonRgba(
  baseRgba: Uint8ClampedArray,
  baseW: number,
  baseH: number,
  cutoutRgba: Uint8ClampedArray,
  cutoutMask: Float32Array,
  cutW: number,
  cutH: number,
  placement: PersonPlacement,
  precomputedGains?: LightingMatchGains
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(baseRgba);
  if (baseW < 2 || baseH < 2 || cutW < 2 || cutH < 2) return out;

  const softMask =
    placement.softenEdges > 1
      ? applyEdgeSofteningToMask(cutoutMask, cutW, cutH, placement.softenEdges)
      : cutoutMask;

  const gains: LightingMatchGains = placement.matchLighting
    ? (precomputedGains ??
      computeLightingMatchGains(
        baseRgba,
        baseW,
        baseH,
        cutoutRgba,
        softMask,
        cutW,
        cutH
      ))
    : { rGain: 1, gGain: 1, bGain: 1, lumaOffset: 0 };

  const targetH = Math.max(8, baseH * clamp(placement.scale, 0.12, 1.35));
  const aspect = cutW / cutH;
  const targetW = Math.max(8, targetH * aspect);
  const left = placement.cx * baseW - targetW * 0.5;
  const top = placement.cy * baseH - targetH * 0.5;

  // Optional soft ambient shadow behind & slightly below the added person
  if (placement.softShadow) {
    const shadowOffsetX = targetW * 0.03;
    const shadowOffsetY = targetH * 0.035;
    const shadowBlurR = Math.max(2, Math.round(Math.min(targetW, targetH) * 0.035));
    const sMinX = Math.max(0, Math.floor(left + shadowOffsetX - shadowBlurR));
    const sMaxX = Math.min(baseW - 1, Math.ceil(left + targetW + shadowOffsetX + shadowBlurR));
    const sMinY = Math.max(0, Math.floor(top + shadowOffsetY - shadowBlurR));
    const sMaxY = Math.min(baseH - 1, Math.ceil(top + targetH + shadowOffsetY + shadowBlurR));

    // Fast 5-tap softened shadow sampling
    const offsets: Array<[number, number, number]> = [
      [0, 0, 0.36],
      [-shadowBlurR, 0, 0.16],
      [shadowBlurR, 0, 0.16],
      [0, -shadowBlurR, 0.16],
      [0, shadowBlurR, 0.16],
    ];

    for (let y = sMinY; y <= sMaxY; y++) {
      const row = y * baseW;
      for (let x = sMinX; x <= sMaxX; x++) {
        let shadowAlpha = 0;
        for (let k = 0; k < offsets.length; k++) {
          const sx = ((x - shadowOffsetX + offsets[k][0] - left) / targetW) * (cutW - 1);
          const sy = ((y - shadowOffsetY + offsets[k][1] - top) / targetH) * (cutH - 1);
          if (sx >= 0 && sx <= cutW - 1 && sy >= 0 && sy <= cutH - 1) {
            shadowAlpha += sampleMaskBilinear(softMask, cutW, cutH, sx, sy) * offsets[k][2];
          }
        }
        if (shadowAlpha <= 0.01) continue;
        const darken = 1 - clamp(shadowAlpha * 0.34, 0, 0.34);
        const idx = (row + x) * 4;
        out[idx] = Math.round(out[idx] * darken);
        out[idx + 1] = Math.round(out[idx + 1] * darken);
        out[idx + 2] = Math.round(out[idx + 2] * darken);
      }
    }
  }

  // Composite the person cleanly on top
  const minX = Math.max(0, Math.floor(left));
  const maxX = Math.min(baseW - 1, Math.ceil(left + targetW));
  const minY = Math.max(0, Math.floor(top));
  const maxY = Math.min(baseH - 1, Math.ceil(top + targetH));

  for (let y = minY; y <= maxY; y++) {
    const sy = ((y - top) / targetH) * (cutH - 1);
    if (sy < 0 || sy > cutH - 1) continue;
    const row = y * baseW;

    for (let x = minX; x <= maxX; x++) {
      const sx = ((x - left) / targetW) * (cutW - 1);
      if (sx < 0 || sx > cutW - 1) continue;

      const alpha = clamp(sampleMaskBilinear(softMask, cutW, cutH, sx, sy), 0, 1);
      if (alpha <= 0.004) continue;

      const [sr, sg, sb] = sampleRgbaBilinear(cutoutRgba, cutW, cutH, sx, sy);
      const mr = clampByte(sr * gains.rGain + gains.lumaOffset);
      const mg = clampByte(sg * gains.gGain + gains.lumaOffset);
      const mb = clampByte(sb * gains.bGain + gains.lumaOffset);

      const inv = 1 - alpha;
      const idx = (row + x) * 4;
      out[idx] = Math.round(out[idx] * inv + mr * alpha);
      out[idx + 1] = Math.round(out[idx + 1] * inv + mg * alpha);
      out[idx + 2] = Math.round(out[idx + 2] * inv + mb * alpha);
    }
  }

  return out;
}

/**
 * Pure RGBA face swapper for "Fix closed eyes or expression" (unit-testable in Node).
 * Automatically aligns, scales, colour-matches, and feathered-blends the donor face
 * (open eyes / better smile) onto the target face while keeping everything outside
 * the elliptical face mask 100% untouched.
 */
export function swapFaceRgba(
  mainRgba: Uint8ClampedArray,
  mainW: number,
  mainH: number,
  targetFace: FaceBox,
  donorRgba: Uint8ClampedArray,
  donorW: number,
  donorH: number,
  donorFace: FaceBox
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(mainRgba);
  if (mainW < 4 || mainH < 4 || donorW < 4 || donorH < 4) return out;

  const minX = Math.max(0, Math.floor((targetFace.x - targetFace.width * 0.1) * mainW));
  const maxX = Math.min(
    mainW - 1,
    Math.ceil((targetFace.x + targetFace.width * 1.1) * mainW)
  );
  const minY = Math.max(0, Math.floor((targetFace.y - targetFace.height * 0.1) * mainH));
  const maxY = Math.min(
    mainH - 1,
    Math.ceil((targetFace.y + targetFace.height * 1.1) * mainH)
  );

  // Pass 1: Measure weighted skin/face tone means inside both faces for natural colour matching
  let tR = 0;
  let tG = 0;
  let tB = 0;
  let dR = 0;
  let dG = 0;
  let dB = 0;
  let weightSum = 0;

  for (let y = minY; y <= maxY; y++) {
    const ny = (y + 0.5) / mainH;
    const relY = (ny - targetFace.y) / Math.max(0.001, targetFace.height);
    const donorY = (donorFace.y + relY * donorFace.height) * donorH - 0.5;

    for (let x = minX; x <= maxX; x++) {
      const nx = (x + 0.5) / mainW;
      const w = computeEllipticalFaceWeight(nx, ny, targetFace);
      if (w < 0.35) continue;

      const relX = (nx - targetFace.x) / Math.max(0.001, targetFace.width);
      const donorX = (donorFace.x + relX * donorFace.width) * donorW - 0.5;
      if (donorX < 0 || donorX > donorW - 1 || donorY < 0 || donorY > donorH - 1) {
        continue;
      }

      const idx = (y * mainW + x) * 4;
      const [sr, sg, sb] = sampleRgbaBilinear(donorRgba, donorW, donorH, donorX, donorY);
      tR += mainRgba[idx] * w;
      tG += mainRgba[idx + 1] * w;
      tB += mainRgba[idx + 2] * w;
      dR += sr * w;
      dG += sg * w;
      dB += sb * w;
      weightSum += w;
    }
  }

  let rGain = 1;
  let gGain = 1;
  let bGain = 1;
  if (weightSum > 8) {
    const meanTR = tR / weightSum;
    const meanTG = tG / weightSum;
    const meanTB = tB / weightSum;
    const meanDR = Math.max(10, dR / weightSum);
    const meanDG = Math.max(10, dG / weightSum);
    const meanDB = Math.max(10, dB / weightSum);

    // Strong yet highlight-safe colour match so cheek/forehead seams disappear
    rGain = clamp(1 + (meanTR / meanDR - 1) * 0.85, 0.72, 1.35);
    gGain = clamp(1 + (meanTG / meanDG - 1) * 0.85, 0.72, 1.35);
    bGain = clamp(1 + (meanTB / meanDB - 1) * 0.85, 0.72, 1.35);
  }

  // Pass 2: Feathered elliptical alignment + colour-matched blend
  for (let y = minY; y <= maxY; y++) {
    const ny = (y + 0.5) / mainH;
    const relY = (ny - targetFace.y) / Math.max(0.001, targetFace.height);
    const donorY = (donorFace.y + relY * donorFace.height) * donorH - 0.5;
    if (donorY < 0 || donorY > donorH - 1) continue;

    const row = y * mainW;
    for (let x = minX; x <= maxX; x++) {
      const nx = (x + 0.5) / mainW;
      const alpha = computeEllipticalFaceWeight(nx, ny, targetFace);
      if (alpha <= 0.002) continue;

      const relX = (nx - targetFace.x) / Math.max(0.001, targetFace.width);
      const donorX = (donorFace.x + relX * donorFace.width) * donorW - 0.5;
      if (donorX < 0 || donorX > donorW - 1) continue;

      const [sr, sg, sb] = sampleRgbaBilinear(donorRgba, donorW, donorH, donorX, donorY);
      const mr = clampByte(sr * rGain);
      const mg = clampByte(sg * gGain);
      const mb = clampByte(sb * bGain);

      const inv = 1 - alpha;
      const idx = (row + x) * 4;
      out[idx] = Math.round(out[idx] * inv + mr * alpha);
      out[idx + 1] = Math.round(out[idx + 1] * inv + mg * alpha);
      out[idx + 2] = Math.round(out[idx + 2] * inv + mb * alpha);
    }
  }

  return out;
}

export interface TidyBrushStroke {
  /** Normalized 0..1 clean texture sample point tapped by the user */
  sample: TruthPoint;
  /** Normalized 0..1 points rubbed by the user */
  points: TruthPoint[];
  /** Brush radius normalized to max(width, height) */
  radius: number;
}

/**
 * Pure RGBA texture-blending brush for "Tidy clothes, straps & glare" (unit-testable in Node).
 * Samples clean fabric/skin/background texture relative to the user's tapped clean spot,
 * gently adapts brightness to the surrounding border so patches blend seamlessly,
 * and feathers edges cleanly with a cosine falloff.
 */
export function applyTidyBrushStrokeRgba(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  stroke: TidyBrushStroke
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(srcRgba);
  if (stroke.points.length === 0 || width < 4 || height < 4) return out;

  const maxDim = Math.max(width, height);
  const radiusPx = Math.max(3, stroke.radius * maxDim);
  const innerR = radiusPx * 0.48;

  // Rasterize soft mask for this stroke
  const mask = new Float32Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  const stamp = (cx: number, cy: number) => {
    const x0 = Math.max(0, Math.floor(cx - radiusPx));
    const x1 = Math.min(width - 1, Math.ceil(cx + radiusPx));
    const y0 = Math.max(0, Math.floor(cy - radiusPx));
    const y1 = Math.min(height - 1, Math.ceil(cy + radiusPx));
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist >= radiusPx) continue;
        let w = 1;
        if (dist > innerR) {
          const t = (dist - innerR) / Math.max(1, radiusPx - innerR);
          w = 0.5 * (1 + Math.cos(Math.PI * t));
        }
        if (w > mask[row + x]) {
          mask[row + x] = w;
        }
      }
    }
  };

  for (let i = 0; i < stroke.points.length; i++) {
    const p = stroke.points[i];
    const cx = p.x * width;
    const cy = p.y * height;
    if (i === 0) {
      stamp(cx, cy);
    } else {
      const prev = stroke.points[i - 1];
      const px = prev.x * width;
      const py = prev.y * height;
      const segLen = Math.hypot(cx - px, cy - py);
      const steps = Math.max(1, Math.ceil(segLen / Math.max(1.5, radiusPx * 0.28)));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        stamp(px + (cx - px) * t, py + (cy - py) * t);
      }
    }
  }

  if (maxX < minX || maxY < minY) return out;

  // Offset from stroke start to the user's tapped clean sample spot
  const anchorX = stroke.points[0].x * width;
  const anchorY = stroke.points[0].y * height;
  const sampleX = stroke.sample.x * width;
  const sampleY = stroke.sample.y * height;
  const offsetX = sampleX - anchorX;
  const offsetY = sampleY - anchorY;

  // Measure subtle illumination difference along the outer ring of the stroke vs source
  // so shirt shadows & skin lighting match seamlessly without smudging the unwanted strap/glare into the mean
  let ringDstR = 0;
  let ringDstG = 0;
  let ringDstB = 0;
  let ringSrcR = 0;
  let ringSrcG = 0;
  let ringSrcB = 0;
  let ringCount = 0;

  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const m = mask[row + x];
      if (m <= 0.04 || m >= 0.42) continue;
      const sx = clamp(Math.round(x + offsetX), 0, width - 1);
      const sy = clamp(Math.round(y + offsetY), 0, height - 1);
      const dIdx = (row + x) * 4;
      const sIdx = (sy * width + sx) * 4;
      ringDstR += srcRgba[dIdx];
      ringDstG += srcRgba[dIdx + 1];
      ringDstB += srcRgba[dIdx + 2];
      ringSrcR += srcRgba[sIdx];
      ringSrcG += srcRgba[sIdx + 1];
      ringSrcB += srcRgba[sIdx + 2];
      ringCount++;
    }
  }

  // Gentle luminance adaptation (only up to +/- 18 levels so clean texture colour stays authentic)
  let deltaLuma = 0;
  if (ringCount >= 8) {
    const dstL =
      (0.2126 * ringDstR + 0.7152 * ringDstG + 0.0722 * ringDstB) / ringCount;
    const srcL =
      (0.2126 * ringSrcR + 0.7152 * ringSrcG + 0.0722 * ringSrcB) / ringCount;
    deltaLuma = clamp((dstL - srcL) * 0.45, -18, 18);
  }

  // Blend sampled clean texture with subtle illumination matching and feathered mask
  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const alpha = mask[row + x];
      if (alpha <= 0.004) continue;

      const sx = clamp(x + offsetX, 0, width - 1);
      const sy = clamp(y + offsetY, 0, height - 1);
      const [sr, sg, sb] = sampleRgbaBilinear(srcRgba, width, height, sx, sy);

      const tr = clampByte(sr + deltaLuma);
      const tg = clampByte(sg + deltaLuma);
      const tb = clampByte(sb + deltaLuma);

      const inv = 1 - alpha;
      const idx = (row + x) * 4;
      out[idx] = Math.round(srcRgba[idx] * inv + tr * alpha);
      out[idx + 1] = Math.round(srcRgba[idx + 1] * inv + tg * alpha);
      out[idx + 2] = Math.round(srcRgba[idx + 2] * inv + tb * alpha);
    }
  }

  return out;
}

/**
 * Helper: extracts a trimmed cutout (RGBA + Float32 mask) from a second photo canvas
 * and its segmentation mask.
 */
export interface ExtractedPersonCutout {
  rgba: Uint8ClampedArray<ArrayBuffer>;
  mask: Float32Array;
  width: number;
  height: number;
}

export function extractTrimmedCutoutFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  resampledMask: Float32Array
): ExtractedPersonCutout | null {
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const fullW = sourceCanvas.width;
  const fullH = sourceCanvas.height;
  const bounds = trimCutoutBounds(resampledMask, fullW, fullH, 0.14);

  const imgData = ctx.getImageData(bounds.x, bounds.y, bounds.width, bounds.height);
  const croppedMask = new Float32Array(bounds.width * bounds.height);

  for (let y = 0; y < bounds.height; y++) {
    const srcRow = (bounds.y + y) * fullW + bounds.x;
    const dstRow = y * bounds.width;
    for (let x = 0; x < bounds.width; x++) {
      croppedMask[dstRow + x] = resampledMask[srcRow + x];
    }
  }

  return {
    rgba: new Uint8ClampedArray(imgData.data),
    mask: croppedMask,
    width: bounds.width,
    height: bounds.height,
  };
}

/**
 * Renders the added-person preview or final bake directly onto a new HTMLCanvasElement.
 */
export function renderAddedPersonCanvas(
  baseCanvas: HTMLCanvasElement,
  cutout: ExtractedPersonCutout,
  placement: PersonPlacement,
  precomputedGains?: LightingMatchGains
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = baseCanvas.width;
  out.height = baseCanvas.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  const baseCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !baseCtx) return baseCanvas;

  const baseData = baseCtx.getImageData(0, 0, baseCanvas.width, baseCanvas.height);
  const composed = compositeAddedPersonRgba(
    baseData.data,
    baseCanvas.width,
    baseCanvas.height,
    cutout.rgba,
    cutout.mask,
    cutout.width,
    cutout.height,
    placement,
    precomputedGains
  );

  ctx.putImageData(new ImageData(composed, baseCanvas.width, baseCanvas.height), 0, 0);
  return out;
}

/**
 * Renders a face-swapped canvas from mainCanvas + donorCanvas + both FaceBoxes.
 */
export function renderFaceSwapCanvas(
  mainCanvas: HTMLCanvasElement,
  targetFace: FaceBox,
  donorCanvas: HTMLCanvasElement,
  donorFace: FaceBox
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = mainCanvas.width;
  out.height = mainCanvas.height;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const mainCtx = mainCanvas.getContext('2d', { willReadFrequently: true });
  const donorCtx = donorCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !mainCtx || !donorCtx) return mainCanvas;

  const mainData = mainCtx.getImageData(0, 0, mainCanvas.width, mainCanvas.height);
  const donorData = donorCtx.getImageData(0, 0, donorCanvas.width, donorCanvas.height);
  const blended = swapFaceRgba(
    mainData.data,
    mainCanvas.width,
    mainCanvas.height,
    targetFace,
    donorData.data,
    donorCanvas.width,
    donorCanvas.height,
    donorFace
  );

  outCtx.putImageData(new ImageData(blended, mainCanvas.width, mainCanvas.height), 0, 0);
  return out;
}

/**
 * Applies a single "Tidy & Smooth" texture-blending brush stroke onto a photo canvas.
 */
export function applyTidyStrokeOnCanvas(
  sourceCanvas: HTMLCanvasElement,
  stroke: TidyBrushStroke
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !srcCtx) return sourceCanvas;

  const srcData = srcCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
  const tidied = applyTidyBrushStrokeRgba(
    srcData.data,
    sourceCanvas.width,
    sourceCanvas.height,
    stroke
  );

  outCtx.putImageData(
    new ImageData(tidied, sourceCanvas.width, sourceCanvas.height),
    0,
    0
  );
  return out;
}
