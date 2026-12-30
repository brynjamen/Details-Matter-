import type { CropRect } from './types';

export type PosterSizeId = 'none' | 'a3' | 'a2' | 'a1' | '24x36';

export interface PosterSizeSpec {
  id: Exclude<PosterSizeId, 'none'>;
  label: string;
  shortEdgeInches: number;
  longEdgeInches: number;
  dimensionsLabel: string;
}

export const POSTER_SIZES: Record<Exclude<PosterSizeId, 'none'>, PosterSizeSpec> = {
  a3: {
    id: 'a3',
    label: 'A3',
    shortEdgeInches: 11.69,
    longEdgeInches: 16.54,
    dimensionsLabel: '11.7 × 16.5″ (297 × 420 mm)',
  },
  a2: {
    id: 'a2',
    label: 'A2',
    shortEdgeInches: 16.54,
    longEdgeInches: 23.39,
    dimensionsLabel: '16.5 × 23.4″ (420 × 594 mm)',
  },
  a1: {
    id: 'a1',
    label: 'A1',
    shortEdgeInches: 23.39,
    longEdgeInches: 33.11,
    dimensionsLabel: '23.4 × 33.1″ (594 × 841 mm)',
  },
  '24x36': {
    id: '24x36',
    label: '24×36″',
    shortEdgeInches: 24,
    longEdgeInches: 36,
    dimensionsLabel: '24 × 36″ (610 × 914 mm)',
  },
};

export type DpiVerdictTier =
  | 'gallery'
  | 'poster-ready'
  | 'acceptable'
  | 'too-low';

export interface PosterDpiVerdict {
  posterId: Exclude<PosterSizeId, 'none'>;
  effectiveDpi: number;
  tier: DpiVerdictTier;
  label: 'Gallery-Grade' | 'Poster-Ready' | 'Acceptable' | 'Too Low';
  guidance: string;
  targetWidthInches: number;
  targetHeightInches: number;
  aspectRatio: number; // width / height matching photo orientation
}

/**
 * Computes effective print DPI and colour-coded Print Lab verdict for a chosen
 * poster format, automatically matching portrait or landscape orientation.
 * Tiers: Gallery-Grade 240+, Poster-Ready 150+, Acceptable 110+, Too Low <110.
 */
export function computePosterVerdict(
  pixelWidth: number,
  pixelHeight: number,
  posterId: Exclude<PosterSizeId, 'none'>
): PosterDpiVerdict {
  const spec = POSTER_SIZES[posterId];
  const isLandscape = pixelWidth >= pixelHeight;

  const targetWidthInches = isLandscape
    ? spec.longEdgeInches
    : spec.shortEdgeInches;
  const targetHeightInches = isLandscape
    ? spec.shortEdgeInches
    : spec.longEdgeInches;

  // When cropping to fill the poster aspect ratio, the limiting edge determines true DPI
  const dpiX = pixelWidth / targetWidthInches;
  const dpiY = pixelHeight / targetHeightInches;
  const effectiveDpi = Math.round(Math.min(dpiX, dpiY));

  let tier: DpiVerdictTier;
  let label: PosterDpiVerdict['label'];
  let guidance: string;

  if (effectiveDpi >= 240) {
    tier = 'gallery';
    label = 'Gallery-Grade';
    guidance = 'Razor-sharp even up close for museum and fine-art prints.';
  } else if (effectiveDpi >= 150) {
    tier = 'poster-ready';
    label = 'Poster-Ready';
    guidance = 'Crisp detail at normal wall-viewing distance.';
  } else if (effectiveDpi >= 110) {
    tier = 'acceptable';
    label = 'Acceptable';
    guidance = 'Good from a few steps back; 2×/4× AI upscaling will improve crispness.';
  } else {
    tier = 'too-low';
    label = 'Too Low';
    guidance = 'Run 4× ClearReality upscaling before printing at this poster size.';
  }

  return {
    posterId,
    effectiveDpi,
    tier,
    label,
    guidance,
    targetWidthInches,
    targetHeightInches,
    aspectRatio: targetWidthInches / targetHeightInches,
  };
}

/**
 * Computes the largest centered normalized CropRect (0..1) inside an image of
 * size (pixelWidth, pixelHeight) that matches the chosen poster aspect ratio.
 */
export function computePosterCropRect(
  pixelWidth: number,
  pixelHeight: number,
  posterId: Exclude<PosterSizeId, 'none'>
): CropRect {
  if (pixelWidth <= 0 || pixelHeight <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const verdict = computePosterVerdict(pixelWidth, pixelHeight, posterId);
  const imgAspect = pixelWidth / pixelHeight;
  const targetAspect = verdict.aspectRatio;

  if (Math.abs(imgAspect - targetAspect) < 0.005) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }

  if (imgAspect > targetAspect) {
    // Image is wider than poster -> trim left & right
    const w = targetAspect / imgAspect;
    return { x: (1 - w) / 2, y: 0, width: w, height: 1 };
  } else {
    // Image is taller than poster -> trim top & bottom
    const h = imgAspect / targetAspect;
    return { x: 0, y: (1 - h) / 2, width: 1, height: h };
  }
}
