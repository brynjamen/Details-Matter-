import { analysePhoto, computeAutoEnhance } from './analyse';
import { injectJpegDpi, injectPngDpi } from './math';
import { renderToCanvas } from './pipeline';
import { createDefaultSettings, type EditSettings, type ExportOptions } from './types';

export interface SafeFrameLayout {
  canvasWidth: number;
  canvasHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

/**
 * Computes a zero-crop safe placement so a photo fits completely inside a target
 * aspect ratio (e.g. square social post or classic print frame) with a clean
 * soft border — guaranteeing heads and feet are never cut off.
 */
export function computeNeverCropFrameLayout(
  srcWidth: number,
  srcHeight: number,
  targetAspectRatio: number | null,
  borderPaddingRatio = 0.03
): SafeFrameLayout {
  if (!targetAspectRatio || targetAspectRatio <= 0) {
    return {
      canvasWidth: srcWidth,
      canvasHeight: srcHeight,
      drawX: 0,
      drawY: 0,
      drawWidth: srcWidth,
      drawHeight: srcHeight,
    };
  }

  const srcAspect = srcWidth / Math.max(1, srcHeight);
  let canvasWidth = srcWidth;
  let canvasHeight = srcHeight;

  if (Math.abs(srcAspect - targetAspectRatio) > 0.015) {
    if (srcAspect > targetAspectRatio) {
      // Photo is wider than target shape -> expand height so nothing is cut off
      canvasWidth = srcWidth;
      canvasHeight = Math.round(srcWidth / targetAspectRatio);
    } else {
      // Photo is taller than target shape -> expand width so nothing is cut off
      canvasHeight = srcHeight;
      canvasWidth = Math.round(srcHeight * targetAspectRatio);
    }
  }

  const pad = Math.round(Math.min(canvasWidth, canvasHeight) * borderPaddingRatio);
  const availW = Math.max(16, canvasWidth - pad * 2);
  const availH = Math.max(16, canvasHeight - pad * 2);
  const scale = Math.min(availW / srcWidth, availH / srcHeight);
  const drawWidth = Math.max(1, Math.round(srcWidth * scale));
  const drawHeight = Math.max(1, Math.round(srcHeight * scale));
  const drawX = Math.round((canvasWidth - drawWidth) * 0.5);
  const drawY = Math.round((canvasHeight - drawHeight) * 0.5);

  return {
    canvasWidth,
    canvasHeight,
    drawX,
    drawY,
    drawWidth,
    drawHeight,
  };
}

/**
 * Strips messy camera/location metadata segments (EXIF APP1, IPTC APP13, XMP,
 * and camera comment COM markers) from JPEG bytes while keeping clean image data intact.
 */
export function stripJpegCameraMetadata(jpegBytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return new Uint8Array(jpegBytes);
  }

  const chunks: Uint8Array[] = [jpegBytes.slice(0, 2)]; // SOI
  let offset = 2;

  while (offset + 1 < jpegBytes.length) {
    if (jpegBytes[offset] !== 0xff) {
      chunks.push(jpegBytes.slice(offset));
      break;
    }

    // Skip fill 0xFF bytes
    while (offset < jpegBytes.length && jpegBytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= jpegBytes.length) break;

    const marker = jpegBytes[offset];
    offset++;

    // Start of Scan (SOS) or End of Image (EOI): copy the rest verbatim
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(new Uint8Array([0xff, marker]));
      chunks.push(jpegBytes.slice(offset));
      break;
    }

    // Standalone markers without length field
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      chunks.push(new Uint8Array([0xff, marker]));
      continue;
    }

    if (offset + 2 > jpegBytes.length) break;
    const segLen = (jpegBytes[offset] << 8) | jpegBytes[offset + 1];
    const segEnd = Math.min(jpegBytes.length, offset + segLen);

    // Strip APP1 (EXIF/GPS/XMP), APP2 (ICC/Flashpix), APP12/APP13 (camera/IPTC), APP14, COM (0xFE)
    const isMessyMetadata =
      marker === 0xe1 ||
      marker === 0xec ||
      marker === 0xed ||
      marker === 0xfe;

    if (!isMessyMetadata) {
      const seg = new Uint8Array(2 + (segEnd - offset));
      seg[0] = 0xff;
      seg[1] = marker;
      seg.set(jpegBytes.slice(offset, segEnd), 2);
      chunks.push(seg);
    }

    offset = segEnd;
  }

  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export type CollageLayoutId = '2-side' | '2-stack' | '3-feature' | '4-grid';

export interface CollageSlotRect {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

/**
 * Computes crisp, evenly spaced 2, 3, and 4-photo collage slot rectangles
 * inside a canvas of (canvasW, canvasH).
 */
export function computeCollageSlots(
  layout: CollageLayoutId,
  canvasW: number,
  canvasH: number,
  gapRatio = 0.025
): CollageSlotRect[] {
  const pad = Math.round(Math.min(canvasW, canvasH) * gapRatio);
  const innerW = canvasW - pad * 2;
  const innerH = canvasH - pad * 2;

  if (layout === '2-side') {
    const slotW = Math.floor((innerW - pad) / 2);
    return [
      { x: pad, y: pad, width: slotW, height: innerH, label: 'Photo 1' },
      { x: pad + slotW + pad, y: pad, width: innerW - slotW - pad, height: innerH, label: 'Photo 2' },
    ];
  }

  if (layout === '2-stack') {
    const slotH = Math.floor((innerH - pad) / 2);
    return [
      { x: pad, y: pad, width: innerW, height: slotH, label: 'Photo 1' },
      { x: pad, y: pad + slotH + pad, width: innerW, height: innerH - slotH - pad, label: 'Photo 2' },
    ];
  }

  if (layout === '3-feature') {
    const leftW = Math.floor((innerW - pad) * 0.56);
    const rightW = innerW - leftW - pad;
    const rightH = Math.floor((innerH - pad) / 2);
    return [
      { x: pad, y: pad, width: leftW, height: innerH, label: 'Photo 1' },
      { x: pad + leftW + pad, y: pad, width: rightW, height: rightH, label: 'Photo 2' },
      {
        x: pad + leftW + pad,
        y: pad + rightH + pad,
        width: rightW,
        height: innerH - rightH - pad,
        label: 'Photo 3',
      },
    ];
  }

  // 4-grid
  const slotW = Math.floor((innerW - pad) / 2);
  const slotH = Math.floor((innerH - pad) / 2);
  const rightW = innerW - slotW - pad;
  const botH = innerH - slotH - pad;
  return [
    { x: pad, y: pad, width: slotW, height: slotH, label: 'Photo 1' },
    { x: pad + slotW + pad, y: pad, width: rightW, height: slotH, label: 'Photo 2' },
    { x: pad, y: pad + slotH + pad, width: slotW, height: botH, label: 'Photo 3' },
    { x: pad + slotW + pad, y: pad + slotH + pad, width: rightW, height: botH, label: 'Photo 4' },
  ];
}

export interface CleanExportOptions extends ExportOptions {
  /** When true, ignores destructive crops and fits the full photo inside any target frame cleanly */
  neverCrop?: boolean;
  /** Optional target aspect ratio (e.g. 1 for square, 4/5 for portrait) when neverCrop is on */
  safeFrameAspect?: number | null;
  /** Always strips messy EXIF/GPS/camera tags by default */
  stripCameraMetadata?: boolean;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not save photo'));
      },
      format,
      quality
    );
  });
}

/**
 * Clean export helper with "Never crop my photo" safety and automatic camera
 * metadata stripping by default — without altering src/engine/export.ts.
 */
export async function exportPhotoWithHygiene(
  sourceCanvas: HTMLCanvasElement,
  settings: EditSettings,
  options: CleanExportOptions
): Promise<{ width: number; height: number; byteSize: number; filename: string }> {
  const rendered = document.createElement('canvas');
  renderToCanvas(sourceCanvas, rendered, settings, {
    ignoreCrop: Boolean(options.neverCrop),
  });

  let finalCanvas = rendered;
  if (options.neverCrop && options.safeFrameAspect) {
    const layout = computeNeverCropFrameLayout(
      rendered.width,
      rendered.height,
      options.safeFrameAspect
    );
    const framed = document.createElement('canvas');
    framed.width = layout.canvasWidth;
    framed.height = layout.canvasHeight;
    const ctx = framed.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FAF9F6';
      ctx.fillRect(0, 0, framed.width, framed.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        rendered,
        layout.drawX,
        layout.drawY,
        layout.drawWidth,
        layout.drawHeight
      );
      finalCanvas = framed;
    }
  }

  const rawBlob = await canvasToBlob(finalCanvas, options.format, options.quality);
  let bytes: Uint8Array = new Uint8Array(await rawBlob.arrayBuffer());

  const stripMeta = options.stripCameraMetadata !== false;
  if (options.format === 'image/jpeg') {
    if (stripMeta) {
      bytes = stripJpegCameraMetadata(bytes);
    }
    bytes = injectJpegDpi(bytes, options.dpi);
  } else if (options.format === 'image/png') {
    bytes = injectPngDpi(bytes, options.dpi);
  }

  const finalBlob = new Blob([bytes as Uint8Array<ArrayBuffer>], {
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
    width: finalCanvas.width,
    height: finalCanvas.height,
    byteSize: finalBlob.size,
    filename: downloadName,
  };
}

export interface BatchFixOptions {
  applyAutoEnhance: boolean;
  resizeForPhoneSharing: boolean;
}

export interface BatchResultItem {
  id: string;
  originalName: string;
  outputName: string;
  previewUrl: string;
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Processes a single image file in a batch privately on-device:
 * optionally runs "Make it look better" and/or resizes cleanly to crisp
 * Phone & WhatsApp sharing size (max 1600px on the long edge), stripping camera metadata.
 */
export async function processSingleBatchFile(
  file: File,
  options: BatchFixOptions
): Promise<BatchResultItem> {
  const srcCanvas = await new Promise<HTMLCanvasElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Could not read photo'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      resolve(c);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not open photo'));
    };
    img.src = url;
  });

  let settings = createDefaultSettings();
  if (options.applyAutoEnhance) {
    const ctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const data = ctx.getImageData(0, 0, srcCanvas.width, srcCanvas.height).data;
      const analysis = analysePhoto(data, srcCanvas.width, srcCanvas.height);
      settings = computeAutoEnhance(settings, analysis, 50);
    }
  }

  const outCanvas = document.createElement('canvas');
  renderToCanvas(srcCanvas, outCanvas, settings, {
    ignoreCrop: true,
    maxDimension: options.resizeForPhoneSharing ? 1600 : undefined,
  });

  const rawBlob = await canvasToBlob(outCanvas, 'image/jpeg', 0.9);
  const cleanBytes = injectJpegDpi(
    stripJpegCameraMetadata(new Uint8Array(await rawBlob.arrayBuffer())),
    300
  );
  const cleanBlob = new Blob([cleanBytes as Uint8Array<ArrayBuffer>], {
    type: 'image/jpeg',
  });
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
  const suffix = options.resizeForPhoneSharing ? '-phone' : '-fixed';

  return {
    id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    originalName: file.name,
    outputName: `${baseName}${suffix}.jpg`,
    previewUrl: URL.createObjectURL(cleanBlob),
    blob: cleanBlob,
    width: outCanvas.width,
    height: outCanvas.height,
  };
}
