import type { CurvePoint } from './types';

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function clampByte(val: number): number {
  return val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
}

/**
 * Builds a 256-entry lookup table (0..1) from control points using
 * Fritsch-Carlson monotone cubic Hermite interpolation so tone curves
 * remain smooth and never overshoot wildly.
 */
export function buildCurveLUT(rawPoints: CurvePoint[]): Float32Array {
  const lut = new Float32Array(256);
  const pts = [...rawPoints]
    .map((p) => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);

  // Deduplicate closely spaced x values
  const points: CurvePoint[] = [];
  for (const p of pts) {
    if (points.length === 0 || p.x - points[points.length - 1].x > 0.004) {
      points.push(p);
    }
  }

  if (points.length === 0) {
    for (let i = 0; i < 256; i++) lut[i] = i / 255;
    return lut;
  }

  if (points.length === 1) {
    lut.fill(points[0].y);
    return lut;
  }

  const n = points.length;
  const dx = new Float64Array(n - 1);
  const dy = new Float64Array(n - 1);
  const slope = new Float64Array(n - 1);

  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1].x - points[i].x;
    dy[i] = points[i + 1].y - points[i].y;
    slope[i] = dy[i] / dx[i];
  }

  const tangent = new Float64Array(n);
  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) {
      tangent[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangent[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
    }
  }

  // Enforce monotonicity constraint
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slope[i]) < 1e-6) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
    } else {
      const alpha = tangent[i] / slope[i];
      const beta = tangent[i + 1] / slope[i];
      const sumSq = alpha * alpha + beta * beta;
      if (sumSq > 9) {
        const tau = 3 / Math.sqrt(sumSq);
        tangent[i] = tau * alpha * slope[i];
        tangent[i + 1] = tau * beta * slope[i];
      }
    }
  }

  let seg = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    if (x <= points[0].x) {
      lut[i] = points[0].y;
      continue;
    }
    if (x >= points[n - 1].x) {
      lut[i] = points[n - 1].y;
      continue;
    }
    while (seg < n - 2 && x > points[seg + 1].x) {
      seg++;
    }
    const h = dx[seg];
    const t = (x - points[seg].x) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    const val =
      h00 * points[seg].y +
      h10 * h * tangent[seg] +
      h01 * points[seg + 1].y +
      h11 * h * tangent[seg + 1];
    lut[i] = clamp(val, 0, 1);
  }

  return lut;
}

/**
 * Converts normalized RGB (0..1) to HSL (h in 0..360, s in 0..1, l in 0..1).
 */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = r > g ? (r > b ? r : b) : g > b ? g : b;
  const min = r < g ? (r < b ? r : b) : g < b ? g : b;
  const l = (max + min) * 0.5;
  const d = max - min;

  if (d < 1e-6) {
    return [0, 0, l];
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return [h * 60, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 0.5) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

/**
 * Converts HSL (h in 0..360, s in 0..1, l in 0..1) to normalized RGB (0..1).
 */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 1e-6) {
    return [l, l, l];
  }
  const hn = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hueToRgb(p, q, hn + 1 / 3),
    hueToRgb(p, q, hn),
    hueToRgb(p, q, hn - 1 / 3),
  ];
}

/**
 * Computes angular distance between two hues in degrees (0..180).
 */
export function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Computes the inscribed rectangle scale factor when rotating by angleDeg
 * so no empty black triangles appear at corners during straightening.
 */
export function computeStraightenScale(
  width: number,
  height: number,
  angleDeg: number
): number {
  const rad = Math.abs((angleDeg * Math.PI) / 180);
  if (rad < 1e-5) return 1;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const aspect = width / height;
  const invAspect = height / width;
  const scaleW = cos + sin * invAspect;
  const scaleH = cos + sin * aspect;
  return Math.max(scaleW, scaleH);
}

/**
 * Injects or updates JFIF APP0 DPI metadata in a JPEG Uint8Array.
 */
export function injectJpegDpi(jpegBytes: Uint8Array, dpi: number): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }
  const dpiClamped = clamp(Math.round(dpi), 1, 65535);
  const hi = (dpiClamped >> 8) & 0xff;
  const lo = dpiClamped & 0xff;

  // Check if an APP0 JFIF segment already starts right after SOI (0xFFD8)
  if (
    jpegBytes.length >= 20 &&
    jpegBytes[2] === 0xff &&
    jpegBytes[3] === 0xe0 &&
    jpegBytes[6] === 0x4a && // 'J'
    jpegBytes[7] === 0x46 && // 'F'
    jpegBytes[8] === 0x49 && // 'I'
    jpegBytes[9] === 0x46 && // 'F'
    jpegBytes[10] === 0x00
  ) {
    const out = new Uint8Array(jpegBytes);
    out[13] = 1; // units: pixels per inch
    out[14] = hi;
    out[15] = lo;
    out[16] = hi;
    out[17] = lo;
    return out;
  }

  // Otherwise prepend a valid 18-byte JFIF APP0 segment right after SOI
  const app0 = new Uint8Array([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, // JFIF\0
    0x01, 0x01, // v1.1
    0x01, // units = DPI
    hi, lo, // Xdensity
    hi, lo, // Ydensity
    0x00, 0x00, // no thumbnail
  ]);

  const out = new Uint8Array(jpegBytes.length + app0.length);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.set(app0, 2);
  out.set(jpegBytes.subarray(2), 2 + app0.length);
  return out;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Injects a pHYs DPI chunk right after IHDR in a PNG Uint8Array.
 */
export function injectPngDpi(pngBytes: Uint8Array, dpi: number): Uint8Array {
  // Verify PNG signature (8 bytes) + IHDR chunk (25 bytes = 33 bytes total)
  if (
    pngBytes.length < 33 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes;
  }

  const ppm = Math.round(clamp(dpi, 1, 10000) / 0.0254); // pixels per meter
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9); // data length
  chunk[4] = 0x70; // 'p'
  chunk[5] = 0x48; // 'H'
  chunk[6] = 0x59; // 'Y'
  chunk[7] = 0x73; // 's'
  view.setUint32(8, ppm);
  view.setUint32(12, ppm);
  chunk[16] = 1; // meter unit
  const crc = crc32(chunk.subarray(4, 17));
  view.setUint32(17, crc);

  // Insert immediately after IHDR (byte offset 33)
  const out = new Uint8Array(pngBytes.length + chunk.length);
  out.set(pngBytes.subarray(0, 33), 0);
  out.set(chunk, 33);
  out.set(pngBytes.subarray(33), 33 + chunk.length);
  return out;
}
