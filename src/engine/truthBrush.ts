import { blendFaceRegionsRgba, type FaceBox } from '../ai/faceLock';

export interface TruthPoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export interface TruthStroke {
  points: TruthPoint[];
  radius: number; // normalized fraction of min(width, height), e.g. 0.02..0.12
  softness: number; // 0..1 feathered edge ratio (default 0.5)
}

export const MAX_TRUTH_UNDO_STEPS = 15;

export interface TruthBrushHistory {
  strokes: TruthStroke[];
  /** Snapshots of previous stroke arrays for up to 15-step undo */
  undoStack: TruthStroke[][];
}

export function createEmptyTruthHistory(): TruthBrushHistory {
  return { strokes: [], undoStack: [] };
}

export function pushTruthStroke(
  history: TruthBrushHistory,
  stroke: TruthStroke
): TruthBrushHistory {
  if (stroke.points.length === 0) return history;
  const nextUndo = [
    ...history.undoStack.slice(-(MAX_TRUTH_UNDO_STEPS - 1)),
    history.strokes,
  ];
  return {
    strokes: [...history.strokes, stroke],
    undoStack: nextUndo,
  };
}

export function undoTruthStroke(history: TruthBrushHistory): TruthBrushHistory {
  if (history.undoStack.length === 0) return history;
  const previous = history.undoStack[history.undoStack.length - 1];
  return {
    strokes: previous,
    undoStack: history.undoStack.slice(0, -1),
  };
}

export function clearTruthStrokes(history: TruthBrushHistory): TruthBrushHistory {
  if (history.strokes.length === 0) return history;
  const nextUndo = [
    ...history.undoStack.slice(-(MAX_TRUTH_UNDO_STEPS - 1)),
    history.strokes,
  ];
  return {
    strokes: [],
    undoStack: nextUndo,
  };
}

/**
 * Computes minimum squared distance from point (px, py) to segment (ax, ay)-(bx, by).
 */
function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-8) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

/**
 * Pure pixel mask rasterizer (0..1 per pixel) for Truth Brush strokes.
 * Works identically in browser and Node unit tests.
 */
export function rasterizeTruthMask(
  strokes: TruthStroke[],
  width: number,
  height: number
): Float32Array {
  const mask = new Float32Array(width * height);
  if (strokes.length === 0 || width <= 0 || height <= 0) return mask;

  const minDim = Math.min(width, height);

  for (let s = 0; s < strokes.length; s++) {
    const stroke = strokes[s];
    if (stroke.points.length === 0) continue;
    const radiusPx = Math.max(2, stroke.radius * minDim);
    const innerR = radiusPx * (1 - Math.min(0.85, Math.max(0.15, stroke.softness)));
    const radiusSq = radiusPx * radiusPx;

    const pts = stroke.points.map((p) => ({ x: p.x * width, y: p.y * height }));
    const segCount = Math.max(1, pts.length - 1);

    for (let seg = 0; seg < segCount; seg++) {
      const a = pts[seg];
      const b = pts[Math.min(pts.length - 1, seg + 1)];

      const minX = Math.max(0, Math.floor(Math.min(a.x, b.x) - radiusPx - 1));
      const maxX = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x) + radiusPx + 1));
      const minY = Math.max(0, Math.floor(Math.min(a.y, b.y) - radiusPx - 1));
      const maxY = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y) + radiusPx + 1));

      for (let y = minY; y <= maxY; y++) {
        const row = y * width;
        for (let x = minX; x <= maxX; x++) {
          const dSq = distToSegmentSq(x + 0.5, y + 0.5, a.x, a.y, b.x, b.y);
          if (dSq >= radiusSq) continue;
          const d = Math.sqrt(dSq);
          let w = 1;
          if (d > innerR) {
            const t = (d - innerR) / Math.max(0.001, radiusPx - innerR);
            w = 0.5 * (1 + Math.cos(Math.PI * t));
          }
          const idx = row + x;
          if (w > mask[idx]) mask[idx] = w;
        }
      }
    }
  }

  return mask;
}

/**
 * Applies a rasterized Truth Brush mask to blend `targetRgba` back to authentic
 * `originalRgba` pixels wherever the user painted.
 */
export function applyTruthBrushRgba(
  targetRgba: Uint8ClampedArray,
  originalRgba: Uint8ClampedArray,
  mask: Float32Array
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(targetRgba);
  const count = mask.length;
  for (let i = 0; i < count; i++) {
    const m = mask[i];
    if (m <= 0.001) continue;
    const inv = 1 - m;
    const idx = i * 4;
    out[idx] = Math.round(out[idx] * inv + originalRgba[idx] * m);
    out[idx + 1] = Math.round(out[idx + 1] * inv + originalRgba[idx + 1] * m);
    out[idx + 2] = Math.round(out[idx + 2] * inv + originalRgba[idx + 2] * m);
  }
  return out;
}

/**
 * Builds the fidelity-protected canvas combining:
 * 1. Upscaled canvas (base)
 * 2. Automatic Face Protection feathered elliptical blend toward original
 * 3. Truth Brush ("Fix a weird spot") manual restoration strokes toward original
 *
 * Updates live without re-running the AI upscaler.
 */
export function buildFidelityProtectedCanvas(
  upscaledCanvas: HTMLCanvasElement,
  originalCanvas: HTMLCanvasElement,
  faces: FaceBox[],
  faceBlendPercent: number,
  truthStrokes: TruthStroke[]
): HTMLCanvasElement {
  const hasFaces = faces.length > 0 && faceBlendPercent > 0.5;
  const hasStrokes = truthStrokes.length > 0;
  if (!hasFaces && !hasStrokes) {
    return upscaledCanvas;
  }

  const w = upscaledCanvas.width;
  const h = upscaledCanvas.height;

  // Draw original scaled smoothly to upscaled dimensions
  const origScaled = document.createElement('canvas');
  origScaled.width = w;
  origScaled.height = h;
  const oCtx = origScaled.getContext('2d', { willReadFrequently: true });
  const uCtx = upscaledCanvas.getContext('2d', { willReadFrequently: true });
  if (!oCtx || !uCtx) return upscaledCanvas;

  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';
  oCtx.drawImage(originalCanvas, 0, 0, w, h);

  const origData = oCtx.getImageData(0, 0, w, h).data;
  let working: Uint8ClampedArray<ArrayBuffer> = new Uint8ClampedArray(
    uCtx.getImageData(0, 0, w, h).data
  );

  // Step 1: Feathered elliptical Face Protection blend
  if (hasFaces) {
    working = blendFaceRegionsRgba(
      working,
      origData,
      w,
      h,
      faces,
      faceBlendPercent
    );
  }

  // Step 2: Truth Brush restoration strokes
  if (hasStrokes) {
    const mask = rasterizeTruthMask(truthStrokes, w, h);
    working = applyTruthBrushRgba(working, origData, mask);
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d');
  if (outCtx) {
    outCtx.putImageData(new ImageData(working, w, h), 0, 0);
  }
  return outCanvas;
}
