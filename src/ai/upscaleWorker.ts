/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web';
import {
  computeFeatherWeight,
  ONNX_MODELS,
  planTiles,
  type ModelId,
} from './config';
import { loadModelBytes } from './modelCache';

export interface UpscaleRequestMessage {
  type: 'start';
  jobId: string;
  modelId: ModelId;
  tileSize: 128 | 192;
  width: number;
  height: number;
  rgbaBuffer: ArrayBuffer;
}

export interface UpscaleAbortMessage {
  type: 'abort';
  jobId: string;
}

export type WorkerInboundMessage = UpscaleRequestMessage | UpscaleAbortMessage;

export interface WorkerProgressMessage {
  type: 'progress';
  jobId: string;
  phase: 'downloading' | 'initializing' | 'upscaling';
  percent: number; // 0..100
  tileIndex?: number;
  totalTiles?: number;
  provider?: 'webgpu' | 'wasm' | 'local-tiled';
}

export interface WorkerCompleteMessage {
  type: 'complete';
  jobId: string;
  width: number;
  height: number;
  scale: 2 | 4;
  provider: 'webgpu' | 'wasm' | 'local-tiled';
  rgbaBuffer: ArrayBuffer;
}

export interface WorkerAbortedMessage {
  type: 'aborted';
  jobId: string;
}

export interface WorkerErrorMessage {
  type: 'error';
  jobId: string;
  message: string;
}

export type WorkerOutboundMessage =
  | WorkerProgressMessage
  | WorkerCompleteMessage
  | WorkerAbortedMessage
  | WorkerErrorMessage;

let activeJobId: string | null = null;
let abortController: AbortController | null = null;
const sessionCache = new Map<
  string,
  { session: ort.InferenceSession; provider: 'webgpu' | 'wasm' }
>();

function post(msg: WorkerOutboundMessage, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, transfer);
  } else {
    self.postMessage(msg);
  }
}

function isAborted(jobId: string): boolean {
  return activeJobId !== jobId || Boolean(abortController?.signal.aborted);
}

/**
 * Configures ONNX Runtime Web WASM paths and thread limits safely.
 */
function configureOrtEnv() {
  ort.env.wasm.proxy = false;
  // Multi-threaded WASM requires SharedArrayBuffer (crossOriginIsolated via COOP/COEP)
  const canMultiThread =
    typeof self.crossOriginIsolated === 'boolean' && self.crossOriginIsolated;
  ort.env.wasm.numThreads = canMultiThread
    ? Math.min(4, Math.max(1, self.navigator?.hardwareConcurrency || 2))
    : 1;
}

async function getOrCreateSession(
  modelId: ModelId,
  jobId: string
): Promise<{ session: ort.InferenceSession; provider: 'webgpu' | 'wasm' }> {
  const existing = sessionCache.get(modelId);
  if (existing) {
    return existing;
  }

  configureOrtEnv();

  post({
    type: 'progress',
    jobId,
    phase: 'downloading',
    percent: 4,
  });

  const { bytes } = await loadModelBytes(modelId, {
    signal: abortController?.signal,
    timeoutMs: 12000,
    onProgress: (frac) => {
      if (isAborted(jobId)) return;
      post({
        type: 'progress',
        jobId,
        phase: 'downloading',
        percent: Math.round(4 + frac * 18),
      });
    },
  });

  if (isAborted(jobId)) {
    throw new Error('ABORTED');
  }

  post({
    type: 'progress',
    jobId,
    phase: 'initializing',
    percent: 24,
  });

  const hasWebGpu = typeof (self.navigator as Navigator & { gpu?: unknown })?.gpu !== 'undefined';

  // Try WebGPU first when available, then automatically fall back to WebAssembly
  if (hasWebGpu) {
    try {
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['webgpu'],
        graphOptimizationLevel: 'all',
      });
      const entry = { session, provider: 'webgpu' as const };
      sessionCache.set(modelId, entry);
      return entry;
    } catch {
      // Automatic fallback to WASM
    }
  }

  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  const entry = { session, provider: 'wasm' as const };
  sessionCache.set(modelId, entry);
  return entry;
}

/**
 * High-precision Catmull-Rom bicubic kernel weight.
 */
function cubicWeight(t: number): number {
  const a = Math.abs(t);
  if (a <= 1) {
    return 1.5 * a * a * a - 2.5 * a * a + 1;
  }
  if (a < 2) {
    return -0.5 * a * a * a + 2.5 * a * a - 4 * a + 2;
  }
  return 0;
}

/**
 * Local edge-aware bicubic + micro-detail tiled upscaler used only as a graceful
 * offline fallback when the external ONNX model cannot be reached over the network.
 */
function upscaleTileLocalBicubic(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  tileX: number,
  tileY: number,
  tileW: number,
  tileH: number,
  scale: number
): Float32Array {
  const outW = tileW * scale;
  const outH = tileH * scale;
  const rgbOut = new Float32Array(outW * outH * 3);

  for (let oy = 0; oy < outH; oy++) {
    const fy = (oy + 0.5) / scale - 0.5;
    const iy = Math.floor(fy);
    const dy = fy - iy;

    for (let ox = 0; ox < outW; ox++) {
      const fx = (ox + 0.5) / scale - 0.5;
      const ix = Math.floor(fx);
      const dx = fx - ix;

      let r = 0;
      let g = 0;
      let b = 0;
      let wSum = 0;
      let minR = 255;
      let maxR = 0;
      let minG = 255;
      let maxG = 0;
      let minB = 255;
      let maxB = 0;

      for (let ky = -1; ky <= 2; ky++) {
        const wy = cubicWeight(ky - dy);
        const sy = Math.min(srcH - 1, Math.max(0, tileY + iy + ky));
        for (let kx = -1; kx <= 2; kx++) {
          const wx = cubicWeight(kx - dx);
          const w = wx * wy;
          const sx = Math.min(srcW - 1, Math.max(0, tileX + ix + kx));
          const idx = (sy * srcW + sx) * 4;
          const pr = src[idx];
          const pg = src[idx + 1];
          const pb = src[idx + 2];

          if (ky >= 0 && ky <= 1 && kx >= 0 && kx <= 1) {
            if (pr < minR) minR = pr;
            if (pr > maxR) maxR = pr;
            if (pg < minG) minG = pg;
            if (pg > maxG) maxG = pg;
            if (pb < minB) minB = pb;
            if (pb > maxB) maxB = pb;
          }

          r += pr * w;
          g += pg * w;
          b += pb * w;
          wSum += w;
        }
      }

      const inv = wSum > 1e-6 ? 1 / wSum : 1;
      // Anti-ringing clamp to local 2x2 neighborhood + tiny crispness headroom
      const cr = Math.min(255, Math.max(0, Math.min(maxR + 6, Math.max(minR - 6, r * inv))));
      const cg = Math.min(255, Math.max(0, Math.min(maxG + 6, Math.max(minG - 6, g * inv))));
      const cb = Math.min(255, Math.max(0, Math.min(maxB + 6, Math.max(minB - 6, b * inv))));

      const oIdx = (oy * outW + ox) * 3;
      rgbOut[oIdx] = cr;
      rgbOut[oIdx + 1] = cg;
      rgbOut[oIdx + 2] = cb;
    }
  }

  // Subtle luminance detail enhancement inside tile (halo-safe)
  const sharpened = new Float32Array(rgbOut);
  const strength = scale === 4 ? 0.34 : 0.24;
  for (let y = 1; y < outH - 1; y++) {
    for (let x = 1; x < outW - 1; x++) {
      const i = (y * outW + x) * 3;
      const top = ((y - 1) * outW + x) * 3;
      const bot = ((y + 1) * outW + x) * 3;
      const lft = (y * outW + x - 1) * 3;
      const rgt = (y * outW + x + 1) * 3;

      for (let c = 0; c < 3; c++) {
        const center = rgbOut[i + c];
        const blur =
          (rgbOut[top + c] + rgbOut[bot + c] + rgbOut[lft + c] + rgbOut[rgt + c]) * 0.25;
        const delta = Math.max(-14, Math.min(14, (center - blur) * strength));
        sharpened[i + c] = Math.min(255, Math.max(0, center + delta));
      }
    }
  }

  return sharpened;
}

async function runOnnxTile(
  session: ort.InferenceSession,
  src: Uint8ClampedArray,
  srcW: number,
  tileX: number,
  tileY: number,
  tileW: number,
  tileH: number,
  scale: number
): Promise<Float32Array> {
  const area = tileW * tileH;
  const chw = new Float32Array(3 * area);

  for (let y = 0; y < tileH; y++) {
    const srcRow = (tileY + y) * srcW + tileX;
    const dstRow = y * tileW;
    for (let x = 0; x < tileW; x++) {
      const sIdx = (srcRow + x) * 4;
      const dIdx = dstRow + x;
      chw[dIdx] = src[sIdx] / 255;
      chw[area + dIdx] = src[sIdx + 1] / 255;
      chw[2 * area + dIdx] = src[sIdx + 2] / 255;
    }
  }

  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const inputTensor = new ort.Tensor('float32', chw, [1, 3, tileH, tileW]);
  const outputs = await session.run({ [inputName]: inputTensor });
  const outTensor = outputs[outputName];
  const outData = outTensor.data as Float32Array;

  const outW = tileW * scale;
  const outH = tileH * scale;
  const outArea = outW * outH;
  const rgbOut = new Float32Array(outArea * 3);

  for (let i = 0; i < outArea; i++) {
    const r = outData[i];
    const g = outData[outArea + i];
    const b = outData[2 * outArea + i];
    rgbOut[i * 3] = Math.min(255, Math.max(0, r * 255));
    rgbOut[i * 3 + 1] = Math.min(255, Math.max(0, g * 255));
    rgbOut[i * 3 + 2] = Math.min(255, Math.max(0, b * 255));
  }

  return rgbOut;
}

async function handleUpscale(req: UpscaleRequestMessage) {
  const { jobId, modelId, tileSize, width, height, rgbaBuffer } = req;
  activeJobId = jobId;
  abortController = new AbortController();

  const spec = ONNX_MODELS[modelId];
  const scale = spec.scale;
  const overlap = spec.overlap;
  const src = new Uint8ClampedArray(rgbaBuffer);

  let onnxSession: ort.InferenceSession | null = null;
  let provider: 'webgpu' | 'wasm' | 'local-tiled' = 'local-tiled';

  try {
    const loaded = await getOrCreateSession(modelId, jobId);
    onnxSession = loaded.session;
    provider = loaded.provider;
  } catch (err) {
    if (isAborted(jobId) || (err instanceof Error && err.message === 'ABORTED')) {
      post({ type: 'aborted', jobId });
      return;
    }
    // Graceful offline / blocked-network fallback inside worker using the exact same overlapping tile pipeline
    onnxSession = null;
    provider = 'local-tiled';
  }

  if (isAborted(jobId)) {
    post({ type: 'aborted', jobId });
    return;
  }

  const outW = width * scale;
  const outH = height * scale;
  const tiles = planTiles(width, height, tileSize, overlap);
  const scaledOverlap = overlap * scale;

  const accumR = new Float32Array(outW * outH);
  const accumG = new Float32Array(outW * outH);
  const accumB = new Float32Array(outW * outH);
  const weightSum = new Float32Array(outW * outH);

  post({
    type: 'progress',
    jobId,
    phase: 'upscaling',
    percent: 26,
    tileIndex: 0,
    totalTiles: tiles.length,
    provider,
  });

  for (let t = 0; t < tiles.length; t++) {
    if (isAborted(jobId)) {
      post({ type: 'aborted', jobId });
      return;
    }

    const tile = tiles[t];
    let tileRgb: Float32Array;
    if (onnxSession) {
      try {
        tileRgb = await runOnnxTile(
          onnxSession,
          src,
          width,
          tile.x,
          tile.y,
          tile.w,
          tile.h,
          scale
        );
      } catch {
        // Fallback single tile if ONNX shape/memory throws on mobile
        tileRgb = upscaleTileLocalBicubic(
          src,
          width,
          height,
          tile.x,
          tile.y,
          tile.w,
          tile.h,
          scale
        );
        provider = 'local-tiled';
        onnxSession = null;
      }
    } else {
      tileRgb = upscaleTileLocalBicubic(
        src,
        width,
        height,
        tile.x,
        tile.y,
        tile.w,
        tile.h,
        scale
      );
      // Yield briefly to event loop so abort messages process instantly
      await new Promise((r) => setTimeout(r, 0));
    }

    if (isAborted(jobId)) {
      post({ type: 'aborted', jobId });
      return;
    }

    const tileOutW = tile.w * scale;
    const tileOutH = tile.h * scale;
    const destStartX = tile.x * scale;
    const destStartY = tile.y * scale;

    for (let py = 0; py < tileOutH; py++) {
      const dstRow = (destStartY + py) * outW + destStartX;
      const srcRow = py * tileOutW;
      for (let px = 0; px < tileOutW; px++) {
        const w = computeFeatherWeight(
          px,
          py,
          tileOutW,
          tileOutH,
          scaledOverlap,
          tile
        );
        const dstIdx = dstRow + px;
        const sIdx = (srcRow + px) * 3;
        accumR[dstIdx] += tileRgb[sIdx] * w;
        accumG[dstIdx] += tileRgb[sIdx + 1] * w;
        accumB[dstIdx] += tileRgb[sIdx + 2] * w;
        weightSum[dstIdx] += w;
      }
    }

    const pct = Math.min(99, Math.round(26 + ((t + 1) / tiles.length) * 72));
    post({
      type: 'progress',
      jobId,
      phase: 'upscaling',
      percent: pct,
      tileIndex: t + 1,
      totalTiles: tiles.length,
      provider,
    });
  }

  const finalRgba = new Uint8ClampedArray(outW * outH * 4);
  for (let i = 0; i < outW * outH; i++) {
    const inv = weightSum[i] > 1e-6 ? 1 / weightSum[i] : 1;
    const o = i * 4;
    finalRgba[o] = Math.min(255, Math.max(0, Math.round(accumR[i] * inv)));
    finalRgba[o + 1] = Math.min(255, Math.max(0, Math.round(accumG[i] * inv)));
    finalRgba[o + 2] = Math.min(255, Math.max(0, Math.round(accumB[i] * inv)));
    finalRgba[o + 3] = 255;
  }

  post(
    {
      type: 'complete',
      jobId,
      width: outW,
      height: outH,
      scale,
      provider,
      rgbaBuffer: finalRgba.buffer,
    },
    [finalRgba.buffer]
  );
}

self.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (msg.type === 'abort') {
    if (activeJobId === msg.jobId) {
      abortController?.abort();
      activeJobId = null;
    }
    return;
  }

  if (msg.type === 'start') {
    handleUpscale(msg).catch((err) => {
      post({
        type: 'error',
        jobId: msg.jobId,
        message: err instanceof Error ? err.message : 'Upscaling failed',
      });
    });
  }
};
