import {
  buildCurveLUT,
  clamp,
  clampByte,
  computeStraightenScale,
  hslToRgb,
  hueDistance,
  rgbToHsl,
} from './math';
import type { EditSettings, GeometrySettings, HSLBandKey } from './types';

const HSL_CENTERS: Record<HSLBandKey, { center: number; width: number }> = {
  reds: { center: 0, width: 34 },
  oranges: { center: 30, width: 30 },
  yellows: { center: 60, width: 34 },
  greens: { center: 130, width: 52 },
  blues: { center: 215, width: 55 },
  purples: { center: 285, width: 45 },
};

const HSL_KEYS: HSLBandKey[] = [
  'reds',
  'oranges',
  'yellows',
  'greens',
  'blues',
  'purples',
];

function isIdentityCurve(pts: { x: number; y: number }[]): boolean {
  return (
    pts.length === 2 &&
    Math.abs(pts[0].x) < 0.001 &&
    Math.abs(pts[0].y) < 0.001 &&
    Math.abs(pts[1].x - 1) < 0.001 &&
    Math.abs(pts[1].y - 1) < 0.001
  );
}

/**
 * Pure pixel-buffer tonal & colour pipeline (works identically in Browser and Node tests).
 * Mutates nothing in `source` — returns a newly processed Uint8ClampedArray.
 */
export function processPixels(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  settings: EditSettings
): Uint8ClampedArray<ArrayBuffer> {
  const len = width * height * 4;
  const out = new Uint8ClampedArray(len);

  const exposureMul = Math.pow(2, settings.exposure);
  const contrastFactor =
    settings.contrast >= 0
      ? 1 + (settings.contrast / 100) * 1.1
      : 1 / (1 + (-settings.contrast / 100) * 1.1);
  const shadowsAmt = settings.shadows / 100; // -1..+1
  const highlightsAmt = settings.highlights / 100; // -1..+1

  // Warmth & Tint multipliers
  const warmNorm = settings.warmth / 100;
  const tintNorm = settings.tint / 100;
  const wbR = 1 + warmNorm * 0.16 + tintNorm * 0.07;
  const wbG = 1 - tintNorm * 0.11;
  const wbB = 1 - warmNorm * 0.16 + tintNorm * 0.07;

  const vibranceAmt = settings.vibrance / 100;
  const saturationAmt = settings.saturation / 100;
  const dehazeAmt = settings.dehaze / 100;

  // Estimate dark-channel veil when dehaze is active
  let dehazeFloor = 0;
  if (Math.abs(dehazeAmt) > 0.005) {
    let minSum = 0;
    let count = 0;
    const step = Math.max(1, Math.floor((width * height) / 12000)) * 4;
    for (let i = 0; i < len; i += step) {
      const dark = Math.min(source[i], source[i + 1], source[i + 2]) / 255;
      if (dark < 0.45) {
        minSum += dark;
        count++;
      }
    }
    const avgDark = count > 0 ? minSum / count : 0.08;
    dehazeFloor = clamp(avgDark * 0.72, 0.02, 0.24);
  }

  // Tone Curve LUTs
  const useRgbCurve = !isIdentityCurve(settings.curves.rgb);
  const useRCurve = !isIdentityCurve(settings.curves.r);
  const useGCurve = !isIdentityCurve(settings.curves.g);
  const useBCurve = !isIdentityCurve(settings.curves.b);

  const lutRgb = useRgbCurve ? buildCurveLUT(settings.curves.rgb) : null;
  const lutR = useRCurve ? buildCurveLUT(settings.curves.r) : null;
  const lutG = useGCurve ? buildCurveLUT(settings.curves.g) : null;
  const lutB = useBCurve ? buildCurveLUT(settings.curves.b) : null;

  // Check if any HSL channel is active
  const activeHsl = HSL_KEYS.filter((k) => {
    const c = settings.hsl[k];
    return c.hue !== 0 || c.saturation !== 0 || c.luminance !== 0;
  });

  const printFinish = settings.printFinish;

  const autoProfile =
    settings.autoEnhanced &&
    settings.autoEnhanceProfile &&
    settings.autoEnhanceStrength > 0
      ? settings.autoEnhanceProfile
      : null;
  const autoAlpha = autoProfile
    ? clamp(settings.autoEnhanceStrength / 100, 0, 1)
    : 0;

  // Pass 1: Per-pixel auto-enhance (blended by Strength), tone, colour, curves, dehaze, and HSL
  for (let i = 0; i < len; i += 4) {
    let r = source[i] / 255;
    let g = source[i + 1] / 255;
    let b = source[i + 2] / 255;
    const a = source[i + 3];

    // Auto-Enhance ("Make it look better") — smoothly blended 0..100% with original pixel
    if (autoProfile && autoAlpha > 0) {
      // 1. Direction-safe dampened & clamped white balance (0.88..1.12)
      let ar = clamp(r * autoProfile.rGain, 0, 1);
      let ag = g;
      let ab = clamp(b * autoProfile.bGain, 0, 1);

      // 2. Highlight-protected shadow lift: x_out = x + lift * (1 - x)^2 (lift <= 0.22)
      if (autoProfile.shadowLift > 0) {
        const lift = autoProfile.shadowLift;
        ar = clamp(ar + lift * (1 - ar) * (1 - ar), 0, 1);
        ag = clamp(ag + lift * (1 - ag) * (1 - ag), 0, 1);
        ab = clamp(ab + lift * (1 - ab) * (1 - ab), 0, 1);
      }

      // 3. Gentle S-curve contrast boost (max +8% midtone slope: f'(0.5) = 1 + sCurveContrast)
      if (autoProfile.sCurveContrast > 0) {
        const k = autoProfile.sCurveContrast / (2 * Math.PI);
        ar = clamp(ar - k * Math.sin(2 * Math.PI * ar), 0, 1);
        ag = clamp(ag - k * Math.sin(2 * Math.PI * ag), 0, 1);
        ab = clamp(ab - k * Math.sin(2 * Math.PI * ab), 0, 1);
      }

      // 4. Subtle vibrance boost (max +8%, never raw saturation)
      if (autoProfile.vibranceBoost > 0) {
        const aLuma = 0.2126 * ar + 0.7152 * ag + 0.0722 * ab;
        const maxC = Math.max(ar, ag, ab);
        const minC = Math.min(ar, ag, ab);
        const curSat = maxC > 0.001 ? (maxC - minC) / maxC : 0;
        const vibScale = 1 + autoProfile.vibranceBoost * (1 - curSat * 0.78);
        ar = clamp(aLuma + (ar - aLuma) * vibScale, 0, 1);
        ag = clamp(aLuma + (ag - aLuma) * vibScale, 0, 1);
        ab = clamp(aLuma + (ab - aLuma) * vibScale, 0, 1);
      }

      const invAlpha = 1 - autoAlpha;
      r = r * invAlpha + ar * autoAlpha;
      g = g * invAlpha + ag * autoAlpha;
      b = b * invAlpha + ab * autoAlpha;
    }

    // Dehaze (atmospheric veil subtraction + local saturation lift)
    if (dehazeAmt > 0.005) {
      const veil = dehazeFloor * dehazeAmt;
      const invTrans = 1 / Math.max(0.45, 1 - veil * 1.15);
      r = clamp((r - veil) * invTrans, 0, 1);
      g = clamp((g - veil) * invTrans, 0, 1);
      b = clamp((b - veil) * invTrans, 0, 1);
    } else if (dehazeAmt < -0.005) {
      const mist = -dehazeAmt * 0.25;
      r = r * (1 - mist) + mist * 0.92;
      g = g * (1 - mist) + mist * 0.93;
      b = b * (1 - mist) + mist * 0.96;
    }

    // Exposure
    if (settings.exposure !== 0) {
      r *= exposureMul;
      g *= exposureMul;
      b *= exposureMul;
    }

    // White balance (Warmth & Tint)
    if (settings.warmth !== 0 || settings.tint !== 0) {
      r *= wbR;
      g *= wbG;
      b *= wbB;
    }

    // Soft highlight roll-off before clamping
    r = r > 1 ? 1 - 0.12 / (1 + (r - 1) * 6) + 0.12 : r;
    g = g > 1 ? 1 - 0.12 / (1 + (g - 1) * 6) + 0.12 : g;
    b = b > 1 ? 1 - 0.12 / (1 + (b - 1) * 6) + 0.12 : b;
    r = clamp(r, 0, 1);
    g = clamp(g, 0, 1);
    b = clamp(b, 0, 1);

    // Shadows & Highlights recovery (luminance-weighted)
    if (shadowsAmt !== 0 || highlightsAmt !== 0) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const shadowWeight = (1 - luma) * (1 - luma);
      const highlightWeight = luma * luma;
      const delta =
        shadowsAmt * 0.34 * shadowWeight + highlightsAmt * 0.34 * highlightWeight;
      // Preserve colour ratios cleanly
      const targetLuma = clamp(luma + delta, 0, 1);
      const gain = luma > 0.004 ? targetLuma / luma : 1 + delta * 3;
      const smoothGain = clamp(gain, 0.35, 2.4);
      r = clamp(r * smoothGain + (luma <= 0.004 ? delta : 0), 0, 1);
      g = clamp(g * smoothGain + (luma <= 0.004 ? delta : 0), 0, 1);
      b = clamp(b * smoothGain + (luma <= 0.004 ? delta : 0), 0, 1);
    }

    // Contrast around perceptual mid-grey (0.5)
    if (settings.contrast !== 0) {
      r = clamp((r - 0.5) * contrastFactor + 0.5, 0, 1);
      g = clamp((g - 0.5) * contrastFactor + 0.5, 0, 1);
      b = clamp((b - 0.5) * contrastFactor + 0.5, 0, 1);
    }

    // Print Finish: gentle filmic S-curve for gallery prints
    if (printFinish) {
      r = clamp(r + 0.032 * Math.sin(r * Math.PI * 2 - Math.PI), 0, 1);
      g = clamp(g + 0.032 * Math.sin(g * Math.PI * 2 - Math.PI), 0, 1);
      b = clamp(b + 0.032 * Math.sin(b * Math.PI * 2 - Math.PI), 0, 1);
    }

    // Tone Curves (Master RGB + Per-channel R/G/B)
    if (lutRgb) {
      r = lutRgb[Math.round(r * 255)];
      g = lutRgb[Math.round(g * 255)];
      b = lutRgb[Math.round(b * 255)];
    }
    if (lutR) r = lutR[Math.round(r * 255)];
    if (lutG) g = lutG[Math.round(g * 255)];
    if (lutB) b = lutB[Math.round(b * 255)];

    // Vibrance & Saturation
    if (vibranceAmt !== 0 || saturationAmt !== 0 || dehazeAmt > 0.05) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const curSat = maxC > 0.001 ? (maxC - minC) / maxC : 0;
      // Vibrance boosts low-sat colours more and protects already-vivid/skin tones
      const vibBoost = vibranceAmt * (1 - curSat * 0.78) * 0.85;
      const dehazeSat = dehazeAmt > 0.05 ? dehazeAmt * 0.14 : 0;
      const totalSatScale = Math.max(0, 1 + saturationAmt + vibBoost + dehazeSat);
      r = clamp(luma + (r - luma) * totalSatScale, 0, 1);
      g = clamp(luma + (g - luma) * totalSatScale, 0, 1);
      b = clamp(luma + (b - luma) * totalSatScale, 0, 1);
    }

    // 6-Band HSL Mixer
    if (activeHsl.length > 0) {
      let [h, s, l] = rgbToHsl(r, g, b);
      if (s > 0.025) {
        let dH = 0;
        let dS = 0;
        let dL = 0;
        for (let k = 0; k < activeHsl.length; k++) {
          const key = activeHsl[k];
          const band = HSL_CENTERS[key];
          const dist = hueDistance(h, band.center);
          if (dist < band.width) {
            const w = 0.5 * (1 + Math.cos((Math.PI * dist) / band.width));
            const adj = settings.hsl[key];
            dH += adj.hue * w;
            dS += (adj.saturation / 100) * w;
            dL += (adj.luminance / 100) * w;
          }
        }
        if (dH !== 0 || dS !== 0 || dL !== 0) {
          h = (h + dH + 360) % 360;
          s = clamp(s * (1 + dS), 0, 1);
          l = clamp(l + dL * 0.28 * Math.min(1, s * 2.5), 0, 1);
          [r, g, b] = hslToRgb(h, s, l);
        }
      }
    }

    out[i] = clampByte(r * 255);
    out[i + 1] = clampByte(g * 255);
    out[i + 2] = clampByte(b * 255);
    out[i + 3] = a;
  }

  // Pass 2: Edge-preserving Denoise (fast 3x3 bilateral filter)
  let working = out;
  if (settings.denoise > 0) {
    working = applyEdgePreservingDenoise(working, width, height, settings.denoise / 100);
  }

  // Pass 3: Halo-Safe Sharpening (unsharp mask clamped to local neighborhood min/max)
  const effectiveSharpen = settings.sharpen + (printFinish ? 14 : 0);
  if (effectiveSharpen > 0) {
    working = applyHaloSafeSharpen(
      working,
      width,
      height,
      Math.min(1, effectiveSharpen / 100)
    );
  }

  // Pass 4: Halo-Safe Micro-Detail Clarity (medium-radius local contrast with halo clamping)
  if (settings.microClarity > 0) {
    working = applyHaloSafeMicroClarity(
      working,
      width,
      height,
      Math.min(1, settings.microClarity / 100)
    );
  }

  // Pass 5: Monochromatic Anti-Banding Print Grain (0..4%, deterministic luminance-only dither)
  if (settings.printGrain > 0) {
    working = applyMonochromaticPrintGrain(
      working,
      width,
      height,
      clamp(settings.printGrain, 0, 4)
    );
  }

  return working;
}

/**
 * Fast 3x3 range-weighted edge-preserving denoise filter.
 * Smooths flat noise while preserving crisp edges.
 */
function applyEdgePreservingDenoise(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): Uint8ClampedArray<ArrayBuffer> {
  const dst = new Uint8ClampedArray(src.length);
  const sigmaColor = 14 + strength * 34;
  const invTwoSigmaSq = 1 / (2 * sigmaColor * sigmaColor);
  const blend = clamp(strength * 0.9, 0, 0.92);

  // Copy border pixels directly
  for (let x = 0; x < width; x++) {
    const top = x * 4;
    const bot = ((height - 1) * width + x) * 4;
    for (let c = 0; c < 4; c++) {
      dst[top + c] = src[top + c];
      dst[bot + c] = src[bot + c];
    }
  }
  for (let y = 0; y < height; y++) {
    const left = y * width * 4;
    const right = (y * width + (width - 1)) * 4;
    for (let c = 0; c < 4; c++) {
      dst[left + c] = src[left + c];
      dst[right + c] = src[right + c];
    }
  }

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      const cr = src[idx];
      const cg = src[idx + 1];
      const cb = src[idx + 2];

      let sumR = cr;
      let sumG = cg;
      let sumB = cb;
      let sumW = 1.0;

      for (let dy = -1; dy <= 1; dy++) {
        const rowOffset = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = (rowOffset + x + dx) * 4;
          const nr = src[nIdx];
          const ng = src[nIdx + 1];
          const nb = src[nIdx + 2];
          const diff =
            (nr - cr) * (nr - cr) * 0.3 +
            (ng - cg) * (ng - cg) * 0.59 +
            (nb - cb) * (nb - cb) * 0.11;
          const spatial = dx === 0 || dy === 0 ? 0.75 : 0.45;
          const w = spatial * Math.exp(-diff * invTwoSigmaSq);
          sumR += nr * w;
          sumG += ng * w;
          sumB += nb * w;
          sumW += w;
        }
      }

      const avgR = sumR / sumW;
      const avgG = sumG / sumW;
      const avgB = sumB / sumW;

      dst[idx] = clampByte(cr + (avgR - cr) * blend);
      dst[idx + 1] = clampByte(cg + (avgG - cg) * blend);
      dst[idx + 2] = clampByte(cb + (avgB - cb) * blend);
      dst[idx + 3] = src[idx + 3];
    }
  }

  return dst;
}

/**
 * Halo-Safe Sharpening:
 * Applies luminance-only unsharp masking, then suppresses overshoot/undershoot
 * against the local 3x3 neighborhood min/max so high-contrast silhouettes never
 * develop glowing white or dark ringing halos.
 */
function applyHaloSafeSharpen(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): Uint8ClampedArray<ArrayBuffer> {
  const dst = new Uint8ClampedArray(src);
  const amount = strength * 1.45;
  const maxOvershoot = 9 + strength * 14; // Tight halo-suppression ceiling

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      const r = src[idx];
      const g = src[idx + 1];
      const b = src[idx + 2];
      const cLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      let blurLuma = 0;
      let minLuma = cLuma;
      let maxLuma = cLuma;

      // 3x3 Gaussian-weighted luminance neighborhood
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const nIdx = (row + x + dx) * 4;
          const nl =
            0.2126 * src[nIdx] + 0.7152 * src[nIdx + 1] + 0.0722 * src[nIdx + 2];
          if (nl < minLuma) minLuma = nl;
          if (nl > maxLuma) maxLuma = nl;
          const kw = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          blurLuma += nl * kw;
        }
      }
      blurLuma /= 16;

      const detail = cLuma - blurLuma;
      // Noise threshold prevents sharpening flat sky grain
      if (Math.abs(detail) < 1.8) continue;

      // Dampen extreme edges where classic unsharp mask rings
      const localRange = maxLuma - minLuma;
      const edgeDamping = localRange > 75 ? 75 / localRange : 1;
      let targetLuma = cLuma + detail * amount * edgeDamping;

      // Halo clamp: never exceed local min/max by more than maxOvershoot
      targetLuma = clamp(
        targetLuma,
        Math.max(0, minLuma - maxOvershoot),
        Math.min(255, maxLuma + maxOvershoot)
      );

      const delta = targetLuma - cLuma;
      dst[idx] = clampByte(r + delta);
      dst[idx + 1] = clampByte(g + delta);
      dst[idx + 2] = clampByte(b + delta);
    }
  }

  return dst;
}

/**
 * Halo-Safe Micro-Detail Clarity (0..100%):
 * Enhances medium-frequency local contrast (5x5 separable luminance mean)
 * while damping high-contrast edges and clamping overshoot against local
 * neighborhood bounds so silhouettes never develop glowing halos.
 */
function applyHaloSafeMicroClarity(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): Uint8ClampedArray<ArrayBuffer> {
  const dst = new Uint8ClampedArray(src);
  if (width < 5 || height < 5) return dst;

  const pixelCount = width * height;
  const luma = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    luma[i] = 0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2];
  }

  // Separable 5-tap horizontal + vertical blur for fast medium-radius local average
  const horiz = new Float32Array(pixelCount);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 2);
      const x1 = Math.max(0, x - 1);
      const x3 = Math.min(width - 1, x + 1);
      const x4 = Math.min(width - 1, x + 2);
      horiz[row + x] =
        (luma[row + x0] +
          luma[row + x1] * 2 +
          luma[row + x] * 4 +
          luma[row + x3] * 2 +
          luma[row + x4]) /
        10;
    }
  }

  const amount = strength * 0.95;
  const maxSwing = 10 + strength * 16;

  for (let y = 2; y < height - 2; y++) {
    const row = y * width;
    for (let x = 2; x < width - 2; x++) {
      const i = row + x;
      const cLuma = luma[i];
      const meanLuma =
        (horiz[(y - 2) * width + x] +
          horiz[(y - 1) * width + x] * 2 +
          horiz[i] * 4 +
          horiz[(y + 1) * width + x] * 2 +
          horiz[(y + 2) * width + x]) /
        10;

      const localDiff = cLuma - meanLuma;
      if (Math.abs(localDiff) < 1.2) continue;

      // Midtone bell weight protects deep shadows and bright sky highlights
      const normL = cLuma / 255;
      const midWeight = 0.35 + 0.65 * Math.sin(normL * Math.PI);

      // Edge-gradient suppression to prevent halos on hard boundaries
      const gx = Math.abs(luma[i + 1] - luma[i - 1]);
      const gy = Math.abs(luma[i + width] - luma[i - width]);
      const grad = Math.max(gx, gy);
      const haloGuard = grad > 42 ? 42 / grad : 1;

      const delta = clamp(
        localDiff * amount * midWeight * haloGuard,
        -maxSwing,
        maxSwing
      );

      const o = i * 4;
      dst[o] = clampByte(src[o] + delta);
      dst[o + 1] = clampByte(src[o + 1] + delta);
      dst[o + 2] = clampByte(src[o + 2] + delta);
    }
  }

  return dst;
}

/**
 * Monochromatic Anti-Banding Print Grain (0..4%):
 * Adds deterministic, zero-chroma luminance dither grain weighted smoothly
 * across tonal gradients so large-format prints never suffer 8-bit sky banding.
 */
function applyMonochromaticPrintGrain(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  grainPercent: number
): Uint8ClampedArray<ArrayBuffer> {
  const dst = new Uint8ClampedArray(src);
  // 1% maps to ~3.2 luminance levels peak-to-peak; 4% gives subtle fine archival paper tooth
  const amplitude = grainPercent * 3.4;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      // Deterministic triangular-distribution (TPDF) hash for smooth anti-banding dither
      let h1 = Math.imul(x * 374761393 + y * 668265263, 1274126177);
      h1 = (h1 ^ (h1 >>> 13)) >>> 0;
      let h2 = Math.imul((x + 17) * 668265263 + (y + 31) * 374761393, 2246822519);
      h2 = (h2 ^ (h2 >>> 15)) >>> 0;

      const u1 = (h1 & 0xffff) / 65535;
      const u2 = (h2 & 0xffff) / 65535;
      // Triangular noise in [-1, 1] — optimal for eliminating banding
      const noise = u1 - u2;

      const idx = (row + x) * 4;
      const r = src[idx];
      const g = src[idx + 1];
      const b = src[idx + 2];
      const lumaNorm = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

      // Taper gently at pure black and pure white so paper whites stay clean
      const toneWeight = 0.25 + 0.75 * Math.sin(lumaNorm * Math.PI);
      const delta = Math.round(noise * amplitude * toneWeight);

      // Identical delta added to R, G, B -> strictly monochromatic (zero color noise)
      dst[idx] = clampByte(r + delta);
      dst[idx + 1] = clampByte(g + delta);
      dst[idx + 2] = clampByte(b + delta);
    }
  }

  return dst;
}

/**
 * Applies keystone perspective warp (horizontal & vertical) to an ImageData buffer
 * using inverse projective mapping with bilinear interpolation.
 */
function applyPerspectiveWarp(
  source: ImageData,
  perspectiveV: number,
  perspectiveH: number
): ImageData {
  const { width, height, data } = source;
  const out = new ImageData(width, height);
  const dst = out.data;

  const kv = (perspectiveV / 45) * 0.24;
  const kh = (perspectiveH / 45) * 0.24;

  // Auto-zoom slightly so warped edges stay inside frame
  const zoom = 1 + (Math.abs(kv) + Math.abs(kh)) * 0.65;

  for (let y = 0; y < height; y++) {
    const ny = ((y / (height - 1)) * 2 - 1) / zoom; // -1..1
    for (let x = 0; x < width; x++) {
      const nx = ((x / (width - 1)) * 2 - 1) / zoom; // -1..1

      const denom = 1 + kv * ny + kh * nx;
      const sxNorm = nx / denom;
      const syNorm = ny / denom;

      const sx = (sxNorm + 1) * 0.5 * (width - 1);
      const sy = (syNorm + 1) * 0.5 * (height - 1);

      const dstIdx = (y * width + x) * 4;
      if (sx < 0 || sx >= width - 1 || sy < 0 || sy >= height - 1) {
        dst[dstIdx] = 17;
        dst[dstIdx + 1] = 18;
        dst[dstIdx + 2] = 20;
        dst[dstIdx + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;

      const i00 = (y0 * width + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + width * 4;
      const i11 = i01 + 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      dst[dstIdx] = clampByte(
        data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11
      );
      dst[dstIdx + 1] = clampByte(
        data[i00 + 1] * w00 +
          data[i10 + 1] * w10 +
          data[i01 + 1] * w01 +
          data[i11 + 1] * w11
      );
      dst[dstIdx + 2] = clampByte(
        data[i00 + 2] * w00 +
          data[i10 + 2] * w10 +
          data[i01 + 2] * w01 +
          data[i11 + 2] * w11
      );
      dst[dstIdx + 3] = 255;
    }
  }

  return out;
}

/**
 * Computes output dimensions after geometry (rotate90 + crop), optionally capped
 * at maxDimension for fast interactive preview rendering.
 */
export function computeOutputDimensions(
  srcWidth: number,
  srcHeight: number,
  geometry: GeometrySettings,
  options?: { ignoreCrop?: boolean; maxDimension?: number }
): { width: number; height: number; rotatedWidth: number; rotatedHeight: number } {
  const swapped = geometry.rotate90 === 90 || geometry.rotate90 === 270;
  const rotatedWidth = swapped ? srcHeight : srcWidth;
  const rotatedHeight = swapped ? srcWidth : srcHeight;

  let outW = options?.ignoreCrop
    ? rotatedWidth
    : Math.max(16, Math.round(rotatedWidth * geometry.crop.width));
  let outH = options?.ignoreCrop
    ? rotatedHeight
    : Math.max(16, Math.round(rotatedHeight * geometry.crop.height));

  if (options?.maxDimension && Math.max(outW, outH) > options.maxDimension) {
    const scale = options.maxDimension / Math.max(outW, outH);
    outW = Math.max(16, Math.round(outW * scale));
    outH = Math.max(16, Math.round(outH * scale));
  }

  return { width: outW, height: outH, rotatedWidth, rotatedHeight };
}

/**
 * Renders the full photo editing pipeline onto a target HTMLCanvasElement.
 * Set `ignoreCrop: true` while the user is actively dragging crop handles.
 * Set `originalOnly: true` to display the untouched source (for Compare / Hold to see original).
 */
export function renderToCanvas(
  sourceCanvas: HTMLCanvasElement,
  targetCanvas: HTMLCanvasElement,
  settings: EditSettings,
  options?: {
    ignoreCrop?: boolean;
    maxDimension?: number;
    originalOnly?: boolean;
  }
): ImageData | null {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW === 0 || srcH === 0) return null;

  const geo = settings.geometry;
  const ignoreCrop = options?.ignoreCrop ?? false;
  const dims = computeOutputDimensions(srcW, srcH, geo, {
    ignoreCrop,
    maxDimension: options?.maxDimension,
  });

  // Step A: Build rotated/flipped/straightened intermediate canvas at preview/full scale
  const fullScale = ignoreCrop
    ? dims.width / dims.rotatedWidth
    : dims.width / Math.max(1, dims.rotatedWidth * geo.crop.width);
  const stageW = Math.max(16, Math.round(dims.rotatedWidth * fullScale));
  const stageH = Math.max(16, Math.round(dims.rotatedHeight * fullScale));

  const stageCanvas = document.createElement('canvas');
  stageCanvas.width = stageW;
  stageCanvas.height = stageH;
  const sCtx = stageCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;

  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  sCtx.save();
  sCtx.translate(stageW / 2, stageH / 2);

  if (geo.flipH || geo.flipV) {
    sCtx.scale(geo.flipH ? -1 : 1, geo.flipV ? -1 : 1);
  }

  const totalAngleRad =
    ((geo.rotate90 + (options?.originalOnly ? 0 : geo.straighten)) * Math.PI) / 180;
  const straightenScale = options?.originalOnly
    ? 1
    : computeStraightenScale(stageW, stageH, geo.straighten);
  sCtx.scale(straightenScale, straightenScale);
  sCtx.rotate(totalAngleRad);

  const drawW =
    geo.rotate90 === 90 || geo.rotate90 === 270 ? stageH : stageW;
  const drawH =
    geo.rotate90 === 90 || geo.rotate90 === 270 ? stageW : stageH;

  sCtx.drawImage(sourceCanvas, -drawW / 2, -drawH / 2, drawW, drawH);
  sCtx.restore();

  // Step B: Perspective warp if active
  if (!options?.originalOnly && (geo.perspectiveV !== 0 || geo.perspectiveH !== 0)) {
    const stageImg = sCtx.getImageData(0, 0, stageW, stageH);
    const warped = applyPerspectiveWarp(stageImg, geo.perspectiveV, geo.perspectiveH);
    sCtx.putImageData(warped, 0, 0);
  }

  // Step C: Apply crop into targetCanvas
  targetCanvas.width = dims.width;
  targetCanvas.height = dims.height;
  const tCtx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!tCtx) return null;

  if (ignoreCrop) {
    tCtx.drawImage(stageCanvas, 0, 0, dims.width, dims.height);
  } else {
    const cx = Math.round(geo.crop.x * stageW);
    const cy = Math.round(geo.crop.y * stageH);
    const cw = Math.max(8, Math.round(geo.crop.width * stageW));
    const ch = Math.max(8, Math.round(geo.crop.height * stageH));
    tCtx.drawImage(stageCanvas, cx, cy, cw, ch, 0, 0, dims.width, dims.height);
  }

  const targetImg = tCtx.getImageData(0, 0, dims.width, dims.height);
  if (options?.originalOnly) {
    return targetImg;
  }

  // Step D: Run pixel tone/colour/detail pipeline
  const processed = processPixels(targetImg.data, dims.width, dims.height, settings);
  const outImg = new ImageData(processed, dims.width, dims.height);
  tCtx.putImageData(outImg, 0, 0);
  return outImg;
}
