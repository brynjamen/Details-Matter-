import { injectJpegDpi, injectPngDpi } from './math';
import { renderToCanvas } from './pipeline';
import type { EditSettings, ExportOptions } from './types';

function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode image'));
      },
      format,
      quality
    );
  });
}

/**
 * Renders the full-resolution edited photo, injects exact DPI metadata
 * into JPEG (APP0 JFIF) or PNG (pHYs), and downloads it straight to the device.
 */
export async function exportEditedPhoto(
  sourceCanvas: HTMLCanvasElement,
  settings: EditSettings,
  options: ExportOptions
): Promise<{ width: number; height: number; byteSize: number; filename: string }> {
  const fullCanvas = document.createElement('canvas');
  renderToCanvas(sourceCanvas, fullCanvas, settings, {
    ignoreCrop: false,
  });

  const rawBlob = await canvasToBlob(fullCanvas, options.format, options.quality);
  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());

  let finalBytes: Uint8Array = rawBytes;
  if (options.format === 'image/jpeg') {
    finalBytes = injectJpegDpi(rawBytes, options.dpi);
  } else if (options.format === 'image/png') {
    finalBytes = injectPngDpi(rawBytes, options.dpi);
  }

  const finalBlob = new Blob([finalBytes as Uint8Array<ArrayBuffer>], {
    type: options.format,
  });
  const ext =
    options.format === 'image/png'
      ? 'png'
      : options.format === 'image/webp'
        ? 'webp'
        : 'jpg';
  const baseName = options.filename.replace(/\.[^.]+$/, '') || 'details-matter-photo';
  const downloadName = `${baseName}-edited.${ext}`;

  const url = URL.createObjectURL(finalBlob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = downloadName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);

  return {
    width: fullCanvas.width,
    height: fullCanvas.height,
    byteSize: finalBlob.size,
    filename: downloadName,
  };
}
