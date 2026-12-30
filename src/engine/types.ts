export interface CurvePoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface ToneCurves {
  rgb: CurvePoint[];
  r: CurvePoint[];
  g: CurvePoint[];
  b: CurvePoint[];
}

export type HSLBandKey = 'reds' | 'oranges' | 'yellows' | 'greens' | 'blues' | 'purples';

export interface HSLAdjustment {
  hue: number; // -30..+30 degrees
  saturation: number; // -100..+100
  luminance: number; // -100..+100
}

export type HSLSettings = Record<HSLBandKey, HSLAdjustment>;

export interface CropRect {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0.05..1
  height: number; // 0.05..1
}

export type AspectRatioPreset = 'free' | '1:1' | '4:3' | '3:2' | '16:9' | '4:5';

export interface GeometrySettings {
  crop: CropRect;
  rotate90: 0 | 90 | 180 | 270;
  straighten: number; // -45..+45 degrees
  perspectiveV: number; // -45..+45
  perspectiveH: number; // -45..+45
  flipH: boolean;
  flipV: boolean;
}

export interface AutoEnhanceProfile {
  /** White-balance Red gain (strictly clamped 0.88..1.12, dampened 50%) */
  rGain: number;
  /** White-balance Blue gain (strictly clamped 0.88..1.12, dampened 50%) */
  bGain: number;
  /** Highlight-protected shadow lift (0..0.22): x_out = x + lift * (1 - x)^2 */
  shadowLift: number;
  /** Gentle S-curve contrast boost (0..0.08, max +8%) */
  sCurveContrast: number;
  /** Subtle vibrance boost (0..0.08, max +8%, never raw saturation) */
  vibranceBoost: number;
}

export interface EditSettings {
  // Light & Tone
  exposure: number; // -2.0..+2.0 stops
  contrast: number; // -100..+100
  highlights: number; // -100..+100
  shadows: number; // -100..+100
  // Colour
  warmth: number; // -100..+100
  tint: number; // -100..+100
  vibrance: number; // -100..+100
  saturation: number; // -100..+100
  // Tone Curve & HSL
  curves: ToneCurves;
  hsl: HSLSettings;
  // Detail & Clarity
  sharpen: number; // 0..100 (halo-safe)
  denoise: number; // 0..100
  dehaze: number; // -50..+100
  microClarity: number; // 0..100 (halo-safe micro-detail clarity)
  printGrain: number; // 0..4 (% monochromatic anti-banding print grain)
  faceBlend: number; // 0..100 (natural face protection blend, default 65%)
  printFinish: boolean; // subtle micro-contrast & tonal roll-off for large prints
  // Geometry
  geometry: GeometrySettings;
  // Friendly auto-enhance state ("Make it look better")
  autoEnhanced: boolean;
  /** Real-time blend strength (0..100, default 50 = Natural) */
  autoEnhanceStrength: number;
  /** Deterministic auto-enhance profile computed once from the original image */
  autoEnhanceProfile: AutoEnhanceProfile | null;
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxBin: number;
}

export interface PhotoAnalysis {
  meanLuma: number; // 0..1 (excluding border/extreme pixels < 15 or > 245)
  meanLuma255: number; // 0..255 (excluding border/extreme pixels < 15 or > 245)
  contrastSpread: number; // 0..1 (p95 - p05)
  shadowClipRatio: number; // 0..1
  highlightClipRatio: number; // 0..1
  meanSaturation: number; // 0..1
  colorCastWarmth: number; // negative = cool/blue, positive = warm/amber (from near-neutral midtones)
  colorCastTint: number; // negative = green, positive = magenta
  /** Direction-safe dampened & clamped white balance gains (0.88..1.12) */
  wbRGain: number;
  wbBGain: number;
  neutralMidtoneCount: number;
  hazeScore: number; // 0..1 (elevated black point / flat mids)
  width: number;
  height: number;
  isLowResolution: boolean;
  primaryIssue:
    | 'dark'
    | 'bright'
    | 'hazy'
    | 'dull'
    | 'color-cast'
    | 'small'
    | 'balanced';
  friendlySuggestion: string;
  suggestedAction: 'enhance' | 'upscale' | 'crop';
}

export type ExportFormat = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ExportOptions {
  format: ExportFormat;
  quality: number; // 0.5..1.0
  dpi: 72 | 150 | 300;
  filename: string;
}

export interface UpscaleRecord {
  scale: 2 | 4;
  modelId: 'span-2x' | 'clear-reality-4x';
  presetLabel: string;
  provider: 'webgpu' | 'wasm' | 'local-tiled';
  printFinishApplied: boolean;
}

export function createDefaultCurves(): ToneCurves {
  return {
    rgb: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    r: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    g: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    b: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  };
}

export function createDefaultHSL(): HSLSettings {
  return {
    reds: { hue: 0, saturation: 0, luminance: 0 },
    oranges: { hue: 0, saturation: 0, luminance: 0 },
    yellows: { hue: 0, saturation: 0, luminance: 0 },
    greens: { hue: 0, saturation: 0, luminance: 0 },
    blues: { hue: 0, saturation: 0, luminance: 0 },
    purples: { hue: 0, saturation: 0, luminance: 0 },
  };
}

export function createDefaultGeometry(): GeometrySettings {
  return {
    crop: { x: 0, y: 0, width: 1, height: 1 },
    rotate90: 0,
    straighten: 0,
    perspectiveV: 0,
    perspectiveH: 0,
    flipH: false,
    flipV: false,
  };
}

export function createDefaultSettings(): EditSettings {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    warmth: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    curves: createDefaultCurves(),
    hsl: createDefaultHSL(),
    sharpen: 0,
    denoise: 0,
    dehaze: 0,
    microClarity: 0,
    printGrain: 0,
    faceBlend: 65,
    printFinish: false,
    geometry: createDefaultGeometry(),
    autoEnhanced: false,
    autoEnhanceStrength: 50,
    autoEnhanceProfile: null,
  };
}

export function cloneSettings(settings: EditSettings): EditSettings {
  return {
    ...settings,
    autoEnhanceProfile: settings.autoEnhanceProfile
      ? { ...settings.autoEnhanceProfile }
      : null,
    curves: {
      rgb: settings.curves.rgb.map((p) => ({ ...p })),
      r: settings.curves.r.map((p) => ({ ...p })),
      g: settings.curves.g.map((p) => ({ ...p })),
      b: settings.curves.b.map((p) => ({ ...p })),
    },
    hsl: {
      reds: { ...settings.hsl.reds },
      oranges: { ...settings.hsl.oranges },
      yellows: { ...settings.hsl.yellows },
      greens: { ...settings.hsl.greens },
      blues: { ...settings.hsl.blues },
      purples: { ...settings.hsl.purples },
    },
    geometry: {
      ...settings.geometry,
      crop: { ...settings.geometry.crop },
    },
  };
}

export function hasNonDefaultEdits(settings: EditSettings): boolean {
  const isDefaultCurve = (pts: CurvePoint[]) =>
    pts.length === 2 &&
    Math.abs(pts[0].x) < 0.001 &&
    Math.abs(pts[0].y) < 0.001 &&
    Math.abs(pts[1].x - 1) < 0.001 &&
    Math.abs(pts[1].y - 1) < 0.001;

  const hslActive = Object.values(settings.hsl).some(
    (c) => c.hue !== 0 || c.saturation !== 0 || c.luminance !== 0
  );

  const g = settings.geometry;
  const cropActive =
    g.crop.x > 0.001 ||
    g.crop.y > 0.001 ||
    g.crop.width < 0.999 ||
    g.crop.height < 0.999;

  return (
    (settings.autoEnhanced && settings.autoEnhanceStrength > 0) ||
    settings.exposure !== 0 ||
    settings.contrast !== 0 ||
    settings.highlights !== 0 ||
    settings.shadows !== 0 ||
    settings.warmth !== 0 ||
    settings.tint !== 0 ||
    settings.vibrance !== 0 ||
    settings.saturation !== 0 ||
    settings.sharpen !== 0 ||
    settings.denoise !== 0 ||
    settings.dehaze !== 0 ||
    settings.microClarity !== 0 ||
    settings.printGrain !== 0 ||
    settings.printFinish ||
    !isDefaultCurve(settings.curves.rgb) ||
    !isDefaultCurve(settings.curves.r) ||
    !isDefaultCurve(settings.curves.g) ||
    !isDefaultCurve(settings.curves.b) ||
    hslActive ||
    cropActive ||
    g.rotate90 !== 0 ||
    g.straighten !== 0 ||
    g.perspectiveV !== 0 ||
    g.perspectiveH !== 0 ||
    g.flipH ||
    g.flipV
  );
}
