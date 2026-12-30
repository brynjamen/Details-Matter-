/**
 * Single base URL for ONNX super-resolution weights.
 * Defaults to HuggingFace and can be swapped to a Cloudflare R2 bucket URL in one line.
 */
export const MODEL_BASE_URL =
  'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/';

export const MODEL_CACHE_NAME = 'details-matter-onnx-models-v1';

export type ModelId = 'span-2x' | 'clear-reality-4x';

export interface ModelSpec {
  id: ModelId;
  filename: string;
  scale: 2 | 4;
  displayName: string;
  recommendedTileSize: 128 | 192;
  overlap: number;
  licence: string;
}

export const ONNX_MODELS: Record<ModelId, ModelSpec> = {
  'span-2x': {
    id: 'span-2x',
    filename: '2x-spanx2-ch48.onnx',
    scale: 2,
    displayName: 'SPAN 2× Fast',
    recommendedTileSize: 192,
    overlap: 16,
    licence: 'Apache-2.0',
  },
  'clear-reality-4x': {
    id: 'clear-reality-4x',
    filename: '4x-ClearRealityV1-fp32-opset17.onnx',
    scale: 4,
    displayName: 'ClearReality V1 4×',
    recommendedTileSize: 128,
    overlap: 16,
    licence: 'CC-BY-4.0',
  },
};

export function getModelUrl(modelId: ModelId): string {
  const base = MODEL_BASE_URL.endsWith('/') ? MODEL_BASE_URL : `${MODEL_BASE_URL}/`;
  return `${base}${ONNX_MODELS[modelId].filename}`;
}

export interface TileSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  hasLeft: boolean;
  hasRight: boolean;
  hasTop: boolean;
  hasBottom: boolean;
}

/**
 * Partitions an image of size (width, height) into overlapping tiles of up to
 * tileSize x tileSize with `overlap` pixels of shared border for seamless linear feathering.
 */
export function planTiles(
  width: number,
  height: number,
  tileSize: number,
  overlap: number
): TileSpec[] {
  const safeTile = Math.max(32, Math.round(tileSize));
  const safeOverlap = Math.min(Math.floor(safeTile / 3), Math.max(0, Math.round(overlap)));
  const stride = Math.max(16, safeTile - safeOverlap);

  const xs: number[] = [];
  if (width <= safeTile) {
    xs.push(0);
  } else {
    for (let x = 0; x < width; x += stride) {
      if (x + safeTile >= width) {
        const lastX = Math.max(0, width - safeTile);
        if (xs.length === 0 || xs[xs.length - 1] !== lastX) {
          xs.push(lastX);
        }
        break;
      }
      xs.push(x);
    }
  }

  const ys: number[] = [];
  if (height <= safeTile) {
    ys.push(0);
  } else {
    for (let y = 0; y < height; y += stride) {
      if (y + safeTile >= height) {
        const lastY = Math.max(0, height - safeTile);
        if (ys.length === 0 || ys[ys.length - 1] !== lastY) {
          ys.push(lastY);
        }
        break;
      }
      ys.push(y);
    }
  }

  const tiles: TileSpec[] = [];
  for (let yi = 0; yi < ys.length; yi++) {
    const y = ys[yi];
    const h = Math.min(safeTile, height - y);
    for (let xi = 0; xi < xs.length; xi++) {
      const x = xs[xi];
      const w = Math.min(safeTile, width - x);
      tiles.push({
        x,
        y,
        w,
        h,
        hasLeft: x > 0,
        hasRight: x + w < width,
        hasTop: y > 0,
        hasBottom: y + h < height,
      });
    }
  }

  return tiles;
}

/**
 * Computes linear seam-feathering weight [0..1] for pixel (px, py) inside an upscaled tile.
 * Exterior image borders stay at weight 1.0; internal overlapping seams ramp linearly.
 */
export function computeFeatherWeight(
  px: number,
  py: number,
  outW: number,
  outH: number,
  scaledOverlap: number,
  edges: Pick<TileSpec, 'hasLeft' | 'hasRight' | 'hasTop' | 'hasBottom'>
): number {
  if (scaledOverlap <= 0) return 1;

  let wx = 1;
  if (edges.hasLeft && px < scaledOverlap) {
    wx = Math.min(wx, (px + 1) / (scaledOverlap + 1));
  }
  if (edges.hasRight && px >= outW - scaledOverlap) {
    wx = Math.min(wx, (outW - px) / (scaledOverlap + 1));
  }

  let wy = 1;
  if (edges.hasTop && py < scaledOverlap) {
    wy = Math.min(wy, (py + 1) / (scaledOverlap + 1));
  }
  if (edges.hasBottom && py >= outH - scaledOverlap) {
    wy = Math.min(wy, (outH - py) / (scaledOverlap + 1));
  }

  return Math.max(0.001, wx * wy);
}
