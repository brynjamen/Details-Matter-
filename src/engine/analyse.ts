import { clamp } from './math';
import type {
  AutoEnhanceProfile,
  EditSettings,
  HistogramData,
  PhotoAnalysis,
} from './types';
import { cloneSettings } from './types';

/**
 * Computes RGB and luminance histograms from an RGBA pixel buffer.
 */
export function computeHistogram(
  rgba: Uint8ClampedArray,
  sampleStep = 1
): HistogramData {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);

  const stride = Math.max(1, Math.floor(sampleStep)) * 4;
  for (let i = 0; i < rgba.length; i += stride) {
    const rv = rgba[i];
    const gv = rgba[i + 1];
    const bv = rgba[i + 2];
    const lv = Math.min(255, Math.round(0.2126 * rv + 0.7152 * gv + 0.0722 * bv));
    r[rv]++;
    g[gv]++;
    b[bv]++;
    luma[lv]++;
  }

  // Ignore extreme clipping bins 0 and 255 when normalizing chart height
  let maxBin = 1;
  for (let i = 2; i <= 253; i++) {
    if (r[i] > maxBin) maxBin = r[i];
    if (g[i] > maxBin) maxBin = g[i];
    if (b[i] > maxBin) maxBin = b[i];
    if (luma[i] > maxBin) maxBin = luma[i];
  }
  return { r, g, b, luma, maxBin };
}

/**
 * Analyses a photo locally (100% private) while:
 * 1. Skipping border/extreme pixels (luminance < 15 or > 245) for average brightness & stats.
 * 2. Estimating colour cast ONLY from near-neutral midtones (luma 40..215 and RGB spread < 45),
 *    computing direction-safe white-balance gains dampened by 50% and strictly clamped 0.88..1.12.
 */
export function analysePhoto(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): PhotoAnalysis {
  const totalPixels = Math.max(1, width * height);
  // Sample up to ~50k pixels for instant sub-5ms analysis on phones
  const step = Math.max(1, Math.floor(totalPixels / 50000));
  const stride = step * 4;

  const validLumaHist = new Uint32Array(256);
  const allLumaHist = new Uint32Array(256);

  let totalSampled = 0;
  let allSumLuma255 = 0;

  // Rule 1: Valid pixels excluding extreme dark (< 15) and extreme bright (> 245)
  let validCount = 0;
  let validSumLuma255 = 0;
  let validSumSat = 0;

  // Rule 2: Near-neutral midtones (luma 40..215 and max(R,G,B) - min(R,G,B) < 45)
  let neutralCount = 0;
  let neutralSumR = 0;
  let neutralSumG = 0;
  let neutralSumB = 0;

  let shadowClipped = 0;
  let highlightClipped = 0;

  for (let i = 0; i < rgba.length; i += stride) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const luma255 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const lBin = Math.min(255, Math.round(luma255));

    allLumaHist[lBin]++;
    allSumLuma255 += luma255;
    totalSampled++;

    if (luma255 < 15) shadowClipped++;
    if (luma255 > 245) highlightClipped++;

    // Rule 1: Skip extreme borders/black bars (< 15) and pure white borders (> 245)
    if (luma255 >= 15 && luma255 <= 245) {
      validLumaHist[lBin]++;
      validSumLuma255 += luma255;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      validSumSat += sat;
      validCount++;

      // Rule 2: Near-neutral midtone white-balance sampling
      if (luma255 >= 40 && luma255 <= 215 && maxC - minC < 45) {
        neutralSumR += r;
        neutralSumG += g;
        neutralSumB += b;
        neutralCount++;
      }
    }
  }

  const totalN = Math.max(1, totalSampled);
  const useValid = validCount > 0;
  const meanLuma255 = useValid
    ? validSumLuma255 / validCount
    : allSumLuma255 / totalN;
  const meanLuma = meanLuma255 / 255;
  const meanSaturation = useValid ? validSumSat / validCount : 0;
  const shadowClipRatio = shadowClipped / totalN;
  const highlightClipRatio = highlightClipped / totalN;

  // Percentile 5% and 95% luminance on valid pixels (fallback to all if image is 100% extreme)
  const hist = useValid ? validLumaHist : allLumaHist;
  const histN = useValid ? validCount : totalN;
  const p05Target = histN * 0.05;
  const p95Target = histN * 0.95;
  let cumulative = 0;
  let p05 = 0;
  let p95 = 1;
  let found05 = false;
  for (let i = 0; i < 256; i++) {
    cumulative += hist[i];
    if (!found05 && cumulative >= p05Target) {
      p05 = i / 255;
      found05 = true;
    }
    if (cumulative >= p95Target) {
      p95 = i / 255;
      break;
    }
  }

  const contrastSpread = Math.max(0, p95 - p05);
  const hazeScore = clamp(
    (p05 - 0.11) * 2.8 + Math.max(0, 0.52 - contrastSpread) * 1.1,
    0,
    1
  );

  // Rule 2: Direction-safe white balance from near-neutral midtones
  // rGain = avgG / avgR, bGain = avgG / avgB
  // If photo is too yellow/warm (avgR > avgG > avgB), rGain < 1.0 (reduces Red) and bGain > 1.0 (boosts Blue)
  let wbRGain = 1.0;
  let wbBGain = 1.0;
  let colorCastWarmth = 0;
  let colorCastTint = 0;

  if (neutralCount > 0) {
    const avgR = Math.max(1, neutralSumR / neutralCount);
    const avgG = Math.max(1, neutralSumG / neutralCount);
    const avgB = Math.max(1, neutralSumB / neutralCount);

    const rawRGain = avgG / avgR;
    const rawBGain = avgG / avgB;

    // Dampen correction by 50% and clamp strictly between 0.88 and 1.12
    wbRGain = clamp(1 + (rawRGain - 1) * 0.5, 0.88, 1.12);
    wbBGain = clamp(1 + (rawBGain - 1) * 0.5, 0.88, 1.12);

    const avgChannel = Math.max(1, (avgR + avgG + avgB) / 3);
    colorCastWarmth = (avgR - avgB) / avgChannel; // positive = warm/yellow, negative = cool/blue
    colorCastTint = ((avgR + avgB) * 0.5 - avgG) / avgChannel;
  }

  const isLowResolution = Math.max(width, height) < 1100;

  let primaryIssue: PhotoAnalysis['primaryIssue'] = 'balanced';
  let friendlySuggestion =
    'This photo already looks lovely — tap below to give it a gentle polish or make it clearer.';
  let suggestedAction: PhotoAnalysis['suggestedAction'] = 'enhance';

  if (meanLuma255 < 115) {
    primaryIssue = 'dark';
    friendlySuggestion =
      'This photo looks a bit dark — tap "Make it look better" below to brighten it up.';
    suggestedAction = 'enhance';
  } else if (meanLuma255 > 188 || highlightClipRatio > 0.2) {
    primaryIssue = 'bright';
    friendlySuggestion =
      'This photo looks a little bright — tap "Make it look better" to bring back gentle detail.';
    suggestedAction = 'enhance';
  } else if (Math.abs(colorCastWarmth) > 0.12) {
    primaryIssue = 'color-cast';
    friendlySuggestion =
      colorCastWarmth > 0
        ? 'The colours look a bit too yellow — tap "Make it look better" to make them look natural.'
        : 'The colours look a bit chilly — tap "Make it look better" to warm them up nicely.';
    suggestedAction = 'enhance';
  } else if (hazeScore > 0.34 || contrastSpread < 0.44) {
    primaryIssue = 'hazy';
    friendlySuggestion =
      'This photo looks a little hazy or flat — tap "Make it look better" to clear it right up.';
    suggestedAction = 'enhance';
  } else if (meanSaturation < 0.2) {
    primaryIssue = 'dull';
    friendlySuggestion =
      'The colours look a little faded — tap "Make it look better" to bring them back to life.';
    suggestedAction = 'enhance';
  } else if (isLowResolution) {
    primaryIssue = 'small';
    friendlySuggestion =
      'This is a smaller photo — tap "Make it bigger & clearer" if you plan to print or share it.';
    suggestedAction = 'upscale';
  }

  return {
    meanLuma,
    meanLuma255,
    contrastSpread,
    shadowClipRatio,
    highlightClipRatio,
    meanSaturation,
    colorCastWarmth,
    colorCastTint,
    wbRGain,
    wbBGain,
    neutralMidtoneCount: neutralCount,
    hazeScore,
    width,
    height,
    isLowResolution,
    primaryIssue,
    friendlySuggestion,
    suggestedAction,
  };
}

/**
 * Computes a deterministic, highlight-safe auto-enhancement profile strictly
 * from the original photo's analysis (never stacks if called repeatedly):
 * - Direction-safe dampened white balance (gains clamped 0.88..1.12)
 * - Highlight-protected shadow lift: x_out = x + lift * (1 - x)^2, lift <= 0.22 (when meanLuma255 < 115)
 * - Gentle S-curve contrast boost (max +8%)
 * - Subtle vibrance (max +8%, never raw saturation)
 */
export function buildAutoEnhanceProfile(
  analysis: PhotoAnalysis
): AutoEnhanceProfile {
  // Rule 2: White balance gains already dampened 50% and clamped 0.88..1.12
  const rGain = clamp(analysis.wbRGain, 0.88, 1.12);
  const bGain = clamp(analysis.wbBGain, 0.88, 1.12);

  // Rule 3: Highlight-protected shadow lift ONLY when dark (meanLuma255 < 115), max 0.22
  const shadowLift =
    analysis.meanLuma255 < 115
      ? clamp(((115 - analysis.meanLuma255) / 115) * 0.3, 0, 0.22)
      : 0;

  // Rule 3: Gentle S-curve contrast boost (max +8% -> 0.08)
  const sCurveContrast = clamp(
    0.04 + Math.max(0, 0.6 - analysis.contrastSpread) * 0.08,
    0.03,
    0.08
  );

  // Rule 3: Subtle vibrance (max +8% -> 0.08, never raw saturation)
  const vibranceBoost = clamp(
    0.04 + Math.max(0, 0.36 - analysis.meanSaturation) * 0.12,
    0.03,
    0.08
  );

  return {
    rGain,
    bGain,
    shadowLift,
    sCurveContrast,
    vibranceBoost,
  };
}

/**
 * Applies the highlight-safe, direction-safe auto-enhancement cleanly from the
 * original image analysis. Never stacks if called again, never adds flat exposure,
 * and defaults the Easy Mode Strength slider to 50% (Natural).
 */
export function computeAutoEnhance(
  current: EditSettings,
  analysis: PhotoAnalysis,
  strength = 50
): EditSettings {
  const next = cloneSettings(current);

  next.autoEnhanced = true;
  next.autoEnhanceStrength = clamp(Math.round(strength), 0, 100);
  next.autoEnhanceProfile = buildAutoEnhanceProfile(analysis);

  return next;
}
