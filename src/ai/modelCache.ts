import { getModelUrl, MODEL_CACHE_NAME, ONNX_MODELS, type ModelId } from './config';

/**
 * Fetches an ONNX model binary from the Cache API if present, otherwise downloads
 * it from MODEL_BASE_URL with streaming progress and stores it in Cache API.
 */
export async function loadModelBytes(
  modelId: ModelId,
  options?: {
    signal?: AbortSignal;
    onProgress?: (fraction: number, fromCache: boolean) => void;
    timeoutMs?: number;
  }
): Promise<{ bytes: ArrayBuffer; fromCache: boolean }> {
  const url = getModelUrl(modelId);
  const canUseCache = typeof caches !== 'undefined';

  if (canUseCache) {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        const bytes = await cached.arrayBuffer();
        if (bytes.byteLength > 1024) {
          options?.onProgress?.(1, true);
          return { bytes, fromCache: true };
        }
      }
    } catch {
      // Cache API may be restricted in certain private contexts; fall through to fetch
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error('Model fetch timed out')),
    options?.timeoutMs ?? 15000
  );

  const onExternalAbort = () => controller.abort(new Error('Aborted by user'));
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      mode: 'cors',
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Model HTTP ${response.status}`);
    }

    const totalHeader = response.headers.get('content-length');
    const totalBytes = totalHeader ? Number.parseInt(totalHeader, 10) : 0;

    let bytes: ArrayBuffer;
    if (response.body && totalBytes > 0) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          options?.onProgress?.(Math.min(0.99, received / totalBytes), false);
        }
      }

      const merged = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      bytes = merged.buffer;
    } else {
      bytes = await response.arrayBuffer();
    }

    if (bytes.byteLength < 1024) {
      throw new Error('Model response unexpectedly small');
    }

    options?.onProgress?.(1, false);

    if (canUseCache) {
      try {
        const cache = await caches.open(MODEL_CACHE_NAME);
        await cache.put(
          url,
          new Response(bytes.slice(0), {
            headers: { 'Content-Type': 'application/octet-stream' },
          })
        );
      } catch {
        // Quota or private-browsing cache refusal is non-fatal
      }
    }

    return { bytes, fromCache: false };
  } finally {
    clearTimeout(timeout);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function getCachedModelIds(): Promise<ModelId[]> {
  if (typeof caches === 'undefined') return [];
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const ids: ModelId[] = [];
    for (const id of Object.keys(ONNX_MODELS) as ModelId[]) {
      const match = await cache.match(getModelUrl(id));
      if (match && match.ok) ids.push(id);
    }
    return ids;
  } catch {
    return [];
  }
}

export async function clearModelCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(MODEL_CACHE_NAME);
  } catch {
    // ignore
  }
}
