import { ONNX_MODELS, type ModelId } from './config';
import type { WorkerOutboundMessage } from './upscaleWorker';

export type RuntimeCapability = 'webgpu' | 'wasm';

export interface UpscaleProgress {
  phase: 'downloading' | 'initializing' | 'upscaling';
  percent: number;
  tileIndex?: number;
  totalTiles?: number;
  provider?: 'webgpu' | 'wasm' | 'local-tiled';
}

export interface UpscaleResult {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  scale: 2 | 4;
  provider: 'webgpu' | 'wasm' | 'local-tiled';
}

/**
 * Checks whether WebGPU is available in this browser (for the Pro Studio badge).
 */
export async function detectRuntimeCapability(): Promise<RuntimeCapability> {
  if (typeof navigator === 'undefined') return 'wasm';
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter?: () => Promise<unknown | null> };
  };
  if (nav.gpu && typeof nav.gpu.requestAdapter === 'function') {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    } catch {
      return 'wasm';
    }
  }
  return 'wasm';
}

/**
 * Caps input dimensions safely before 2x/4x upscaling so mobile browsers never
 * hit canvas max-texture or RAM limits.
 */
function prepareSafeInput(
  sourceCanvas: HTMLCanvasElement,
  scale: 2 | 4
): { imageData: ImageData; width: number; height: number } {
  const maxOutputEdge = scale === 4 ? 4096 : 3600;
  const maxInputEdge = Math.floor(maxOutputEdge / scale);
  let w = sourceCanvas.width;
  let h = sourceCanvas.height;

  if (Math.max(w, h) > maxInputEdge) {
    const ratio = maxInputEdge / Math.max(w, h);
    w = Math.max(32, Math.round(w * ratio));
    h = Math.max(32, Math.round(h * ratio));
  }

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not read canvas image data');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  return { imageData: ctx.getImageData(0, 0, w, h), width: w, height: h };
}

export class UpscalerClient {
  private worker: Worker | null = null;
  private activeJobId: string | null = null;
  private activeReject: ((err: Error) => void) | null = null;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./upscaleWorker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return this.worker;
  }

  public cancel(): void {
    if (this.worker && this.activeJobId) {
      this.worker.postMessage({ type: 'abort', jobId: this.activeJobId });
      // Hard-terminate worker if needed so heavy WASM tile stops immediately on mobile
      this.worker.terminate();
      this.worker = null;
    }
    this.activeJobId = null;
    if (this.activeReject) {
      const reject = this.activeReject;
      this.activeReject = null;
      reject(new Error('CANCELLED'));
    }
  }

  public async upscale(
    sourceCanvas: HTMLCanvasElement,
    options: {
      modelId: ModelId;
      tileSize?: 128 | 192;
      onProgress?: (progress: UpscaleProgress) => void;
    }
  ): Promise<UpscaleResult> {
    if (this.activeJobId) {
      this.cancel();
    }

    const spec = ONNX_MODELS[options.modelId];
    const tileSize = options.tileSize ?? spec.recommendedTileSize;
    const { imageData, width, height } = prepareSafeInput(sourceCanvas, spec.scale);
    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const worker = this.ensureWorker();
    this.activeJobId = jobId;

    return new Promise<UpscaleResult>((resolve, reject) => {
      this.activeReject = reject;

      const cleanup = () => {
        if (this.worker) {
          this.worker.onmessage = null;
          this.worker.onerror = null;
        }
        this.activeJobId = null;
        this.activeReject = null;
      };

      worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
        const msg = event.data;
        if (msg.jobId !== jobId) return;

        if (msg.type === 'progress') {
          options.onProgress?.({
            phase: msg.phase,
            percent: msg.percent,
            tileIndex: msg.tileIndex,
            totalTiles: msg.totalTiles,
            provider: msg.provider,
          });
        } else if (msg.type === 'complete') {
          cleanup();
          const outCanvas = document.createElement('canvas');
          outCanvas.width = msg.width;
          outCanvas.height = msg.height;
          const outCtx = outCanvas.getContext('2d');
          if (!outCtx) {
            reject(new Error('Could not create output canvas'));
            return;
          }
          const outData = new ImageData(
            new Uint8ClampedArray(msg.rgbaBuffer),
            msg.width,
            msg.height
          );
          outCtx.putImageData(outData, 0, 0);
          resolve({
            canvas: outCanvas,
            width: msg.width,
            height: msg.height,
            scale: msg.scale,
            provider: msg.provider,
          });
        } else if (msg.type === 'aborted') {
          cleanup();
          reject(new Error('CANCELLED'));
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.message));
        }
      };

      worker.onerror = (err) => {
        cleanup();
        reject(new Error(err.message || 'Worker crashed'));
      };

      const copyBuf = imageData.data.buffer.slice(0);
      worker.postMessage(
        {
          type: 'start',
          jobId,
          modelId: options.modelId,
          tileSize,
          width,
          height,
          rgbaBuffer: copyBuf,
        },
        [copyBuf]
      );
    });
  }

  public dispose(): void {
    this.cancel();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
