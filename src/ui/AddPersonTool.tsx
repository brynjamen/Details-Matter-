import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Eye,
  Move,
  SunMedium,
  Undo2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { resampleMask, segmentSubjectInCanvas } from '../ai/backgroundSegmenter';
import {
  computeLightingMatchGains,
  extractTrimmedCutoutFromCanvas,
  renderAddedPersonCanvas,
  type ExtractedPersonCutout,
  type LightingMatchGains,
  type PersonPlacement,
} from '../engine/everydayFixes';
import { clamp } from '../engine/math';
import { PhotoSavedCelebration, RainbowTopStrip } from './CommunitySignpost';

interface AddPersonToolProps {
  baseCanvas: HTMLCanvasElement;
  originalCanvas: HTMLCanvasElement | null;
  isShowingOriginal: boolean;
  canUndo: boolean;
  actionFeedback: string | null;
  savedConfirmation: string | null;
  onApplyComposite: (resultCanvas: HTMLCanvasElement, feedback: string) => void;
  onHoldOriginalStart: () => void;
  onHoldOriginalEnd: () => void;
  onUndo: () => void;
  onSavePhoto: () => Promise<void>;
  onBack: () => void;
}

function loadFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not read that photo'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not open that file as a photo'));
    };
    img.src = url;
  });
}

function downscaleCanvas(src: HTMLCanvasElement, maxDim: number): HTMLCanvasElement {
  const maxSide = Math.max(src.width, src.height);
  if (maxSide <= maxDim) return src;
  const ratio = maxDim / maxSide;
  const out = document.createElement('canvas');
  out.width = Math.max(16, Math.round(src.width * ratio));
  out.height = Math.max(16, Math.round(src.height * ratio));
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, out.width, out.height);
  }
  return out;
}

function downscaleCutout(cut: ExtractedPersonCutout, maxDim: number): ExtractedPersonCutout {
  const maxSide = Math.max(cut.width, cut.height);
  if (maxSide <= maxDim) return cut;
  const ratio = maxDim / maxSide;
  const dstW = Math.max(16, Math.round(cut.width * ratio));
  const dstH = Math.max(16, Math.round(cut.height * ratio));

  const srcC = document.createElement('canvas');
  srcC.width = cut.width;
  srcC.height = cut.height;
  const sCtx = srcC.getContext('2d');
  if (sCtx) {
    sCtx.putImageData(new ImageData(new Uint8ClampedArray(cut.rgba), cut.width, cut.height), 0, 0);
  }

  const dstC = document.createElement('canvas');
  dstC.width = dstW;
  dstC.height = dstH;
  const dCtx = dstC.getContext('2d', { willReadFrequently: true });
  if (!dCtx) return cut;
  dCtx.imageSmoothingEnabled = true;
  dCtx.imageSmoothingQuality = 'high';
  dCtx.drawImage(srcC, 0, 0, dstW, dstH);

  const rgba = new Uint8ClampedArray(dCtx.getImageData(0, 0, dstW, dstH).data);
  const mask = resampleMask(cut.mask, cut.width, cut.height, dstW, dstH);
  return { rgba, mask, width: dstW, height: dstH };
}

export const AddPersonTool: React.FC<AddPersonToolProps> = ({
  baseCanvas,
  originalCanvas,
  isShowingOriginal,
  canUndo,
  actionFeedback,
  savedConfirmation,
  onApplyComposite,
  onHoldOriginalStart,
  onHoldOriginalEnd,
  onUndo,
  onSavePhoto,
  onBack,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [fullCutout, setFullCutout] = useState<ExtractedPersonCutout | null>(null);
  const [previewCutout, setPreviewCutout] = useState<ExtractedPersonCutout | null>(null);
  const [lightingGains, setLightingGains] = useState<LightingMatchGains | null>(null);
  const [placement, setPlacement] = useState<PersonPlacement>({
    cx: 0.56,
    cy: 0.6,
    scale: 0.58,
    matchLighting: false,
    softenEdges: 25,
    softShadow: true,
  });

  // Multi-touch drag & pinch state
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    startCx: number;
    startCy: number;
    mode: 'move' | 'resize';
    startScale: number;
    pinchDist: number;
  } | null>(null);

  // Fast preview copy of base photo so dragging & sliders stay buttery smooth
  const previewBaseCanvas = useMemo(
    () => downscaleCanvas(baseCanvas, 900),
    [baseCanvas]
  );

  // Re-render live canvas whenever base, cutout, placement, or Hold-Original changes
  useEffect(() => {
    const target = displayCanvasRef.current;
    if (!target) return;

    const src = isShowingOriginal && originalCanvas ? downscaleCanvas(originalCanvas, 900) : previewBaseCanvas;

    if (isShowingOriginal || !previewCutout) {
      target.width = src.width;
      target.height = src.height;
      const ctx = target.getContext('2d');
      ctx?.drawImage(src, 0, 0);
      return;
    }

    const composed = renderAddedPersonCanvas(
      previewBaseCanvas,
      previewCutout,
      placement,
      lightingGains ?? undefined
    );
    target.width = composed.width;
    target.height = composed.height;
    const ctx = target.getContext('2d');
    ctx?.drawImage(composed, 0, 0);
  }, [
    isShowingOriginal,
    originalCanvas,
    previewBaseCanvas,
    previewCutout,
    placement,
    lightingGains,
  ]);

  const handleChooseSecondPhoto = useCallback(
    async (file: File) => {
      setLocalError(null);
      setIsBusy(true);
      setBusyMessage('Finding and cutting out the person privately on your device…');
      try {
        const secondCanvas = await loadFileToCanvas(file);
        const seg = await segmentSubjectInCanvas(secondCanvas);
        const fullMask = resampleMask(
          seg.mask,
          seg.width,
          seg.height,
          secondCanvas.width,
          secondCanvas.height
        );
        const extracted = extractTrimmedCutoutFromCanvas(secondCanvas, fullMask);
        if (!extracted) {
          setLocalError('Could not cut out a subject from that photo. Please try another.');
          return;
        }

        const fastCutout = downscaleCutout(extracted, 440);
        const baseCtx = previewBaseCanvas.getContext('2d', { willReadFrequently: true });
        if (baseCtx) {
          const baseRgba = baseCtx.getImageData(
            0,
            0,
            previewBaseCanvas.width,
            previewBaseCanvas.height
          ).data;
          const gains = computeLightingMatchGains(
            baseRgba,
            previewBaseCanvas.width,
            previewBaseCanvas.height,
            fastCutout.rgba,
            fastCutout.mask,
            fastCutout.width,
            fastCutout.height
          );
          setLightingGains(gains);
        }

        setFullCutout(extracted);
        setPreviewCutout(fastCutout);
        setPlacement({
          cx: 0.56,
          cy: 0.62,
          scale: 0.58,
          matchLighting: false,
          softenEdges: 25,
          softShadow: true,
        });
      } catch {
        setLocalError('That file could not be opened as a photo. Please try another.');
      } finally {
        setIsBusy(false);
        setBusyMessage(null);
      }
    },
    [previewBaseCanvas]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleChooseSecondPhoto(file);
      e.target.value = '';
    }
  };

  // Drag & two-finger pinch gesture handlers on the photo stage
  const handleStagePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    mode: 'move' | 'resize' = 'move'
  ) => {
    if (!previewCutout || isShowingOriginal || isBusy) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pointers = Array.from(activePointersRef.current.values());
    if (pointers.length >= 2) {
      const dist = Math.hypot(
        pointers[1].x - pointers[0].x,
        pointers[1].y - pointers[0].y
      );
      dragStartRef.current = {
        pointerX: (pointers[0].x + pointers[1].x) * 0.5,
        pointerY: (pointers[0].y + pointers[1].y) * 0.5,
        startCx: placement.cx,
        startCy: placement.cy,
        mode: 'resize',
        startScale: placement.scale,
        pinchDist: Math.max(12, dist),
      };
    } else {
      dragStartRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        startCx: placement.cx,
        startCy: placement.cy,
        mode,
        startScale: placement.scale,
        pinchDist: 0,
      };
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || !stageRef.current || !previewCutout) return;
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const pointers = Array.from(activePointersRef.current.values());
    const start = dragStartRef.current;

    // Two-finger pinch-to-resize + pan
    if (pointers.length >= 2 && start.pinchDist > 0) {
      const curDist = Math.hypot(
        pointers[1].x - pointers[0].x,
        pointers[1].y - pointers[0].y
      );
      const scaleRatio = curDist / start.pinchDist;
      const midX = (pointers[0].x + pointers[1].x) * 0.5;
      const midY = (pointers[0].y + pointers[1].y) * 0.5;
      const dx = (midX - start.pointerX) / rect.width;
      const dy = (midY - start.pointerY) / rect.height;

      setPlacement((prev) => ({
        ...prev,
        cx: clamp(start.startCx + dx, 0.05, 0.95),
        cy: clamp(start.startCy + dy, 0.05, 0.95),
        scale: clamp(Number((start.startScale * scaleRatio).toFixed(3)), 0.16, 1.2),
      }));
      return;
    }

    if (start.mode === 'resize') {
      const dyNorm = (e.clientY - start.pointerY) / rect.height;
      const dxNorm = (e.clientX - start.pointerX) / rect.width;
      const delta = (dxNorm + dyNorm) * 0.8;
      setPlacement((prev) => ({
        ...prev,
        scale: clamp(Number((start.startScale + delta).toFixed(3)), 0.16, 1.2),
      }));
    } else {
      const dx = (e.clientX - start.pointerX) / rect.width;
      const dy = (e.clientY - start.pointerY) / rect.height;
      setPlacement((prev) => ({
        ...prev,
        cx: clamp(start.startCx + dx, 0.05, 0.95),
        cy: clamp(start.startCy + dy, 0.05, 0.95),
      }));
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size === 0) {
      dragStartRef.current = null;
    }
  };

  const handleBakeIntoPhoto = () => {
    if (!fullCutout) return;
    setIsBusy(true);
    setBusyMessage('Blending the added person cleanly into your photo…');
    requestAnimationFrame(() => {
      try {
        const baked = renderAddedPersonCanvas(
          baseCanvas,
          fullCutout,
          placement,
          lightingGains ?? undefined
        );
        onApplyComposite(baked, 'Added the person into your photo.');
        setFullCutout(null);
        setPreviewCutout(null);
      } finally {
        setIsBusy(false);
        setBusyMessage(null);
      }
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      // If user hasn't tapped Apply yet, bake their placed cutout before saving
      if (fullCutout) {
        const baked = renderAddedPersonCanvas(
          baseCanvas,
          fullCutout,
          placement,
          lightingGains ?? undefined
        );
        onApplyComposite(baked, 'Added the person into your photo.');
        setFullCutout(null);
        setPreviewCutout(null);
      }
      await onSavePhoto();
    } finally {
      setIsSaving(false);
    }
  };

  // Placement guide box percentages for visible drag & corner-resize affordance
  const boxStyle = useMemo(() => {
    if (!previewCutout || previewBaseCanvas.width === 0 || previewBaseCanvas.height === 0) {
      return null;
    }
    const baseAspect = previewBaseCanvas.width / previewBaseCanvas.height;
    const cutAspect = previewCutout.width / previewCutout.height;
    const hPct = placement.scale * 100;
    const wPct = (placement.scale * cutAspect / baseAspect) * 100;
    return {
      left: `${placement.cx * 100 - wPct / 2}%`,
      top: `${placement.cy * 100 - hPct / 2}%`,
      width: `${wPct}%`,
      height: `${hPct}%`,
    };
  }, [previewCutout, previewBaseCanvas, placement]);

  return (
    <div
      className="min-h-screen bg-[var(--dm-bg)] text-[var(--dm-text)] flex flex-col"
      data-testid="focused-screen-add-person"
    >
      <input
        ref={fileInputRef}
        data-testid="add-person-file-input"
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Choose a second photo to add someone from"
      />

      <header className="w-full border-b border-[var(--dm-border)] bg-[var(--dm-bg)] sticky top-0 z-30">
        <RainbowTopStrip />
        <div className="max-w-6xl mx-auto px-3.5 sm:px-8 h-14 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4">
          <button
            type="button"
            disabled={isBusy}
            onClick={onBack}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[44px] px-3 sm:px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm sm:text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
            <span>
              Back<span className="hidden sm:inline"> to all tools</span>
            </span>
          </button>

          <h1 className="font-serif text-base sm:text-2xl font-semibold text-[var(--dm-text)] truncate min-w-0 text-right">
            Add someone from another photo
          </h1>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
        {(actionFeedback || localError) && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-2xl border px-4 sm:px-5 py-3.5 ${
              localError
                ? 'border-[#E5B8B8] dark:border-[#7A3535] bg-[#FCEEEE] dark:bg-[#311717] text-[#6E1F1F] dark:text-[#F8C2C2]'
                : 'border-[var(--dm-border)] bg-[var(--dm-surface-muted)] text-[var(--dm-text)]'
            }`}
          >
            <p className="text-base sm:text-lg font-medium leading-snug">
              {localError || actionFeedback}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
          {/* LEFT: Interactive photo preview + core buttons */}
          <section className="lg:col-span-7 lg:sticky lg:top-24 space-y-4">
            <div className="relative rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-stage)] p-3 sm:p-4 flex items-center justify-center min-h-[260px] sm:min-h-[440px] overflow-hidden">
              <div
                ref={stageRef}
                onPointerDown={(e) => handleStagePointerDown(e, 'move')}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
                className={`relative inline-block max-w-full max-h-[62vh] leading-none rounded-xl overflow-hidden shadow-sm select-none ${
                  previewCutout && !isShowingOriginal ? 'touch-none cursor-grab active:cursor-grabbing' : ''
                }`}
              >
                <canvas
                  ref={displayCanvasRef}
                  data-testid="photo-preview-canvas"
                  className="block max-w-full max-h-[62vh] w-auto h-auto select-none"
                />

                {/* Gentle placement frame with corner resize handle */}
                {previewCutout && boxStyle && !isShowingOriginal && (
                  <div
                    data-testid="added-person-frame"
                    style={boxStyle}
                    className="absolute border-2 border-dashed border-white/90 shadow-[0_0_0_1px_rgba(31,92,68,0.85)] rounded-lg pointer-events-none"
                  >
                    <div
                      onPointerDown={(e) => handleStagePointerDown(e, 'resize')}
                      aria-label="Drag to resize added person"
                      className="pointer-events-auto absolute -right-3 -bottom-3 h-8 w-8 rounded-full bg-[var(--dm-accent)] border-2 border-white shadow-md flex items-center justify-center text-white cursor-nwse-resize"
                    >
                      <Move className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>
                )}

                {isShowingOriginal && (
                  <div className="pointer-events-none absolute top-3 left-3 rounded-lg bg-[#1A1918]/85 px-3 py-1.5 text-sm font-semibold text-white">
                    Showing original photo
                  </div>
                )}
              </div>

              {isBusy && (
                <div
                  role="status"
                  className="absolute inset-0 bg-[var(--dm-bg)]/92 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center gap-4"
                >
                  <div className="w-full max-w-xs h-2 rounded-full bg-[var(--dm-border)] overflow-hidden">
                    <div className="h-full w-2/3 dm-rainbow-bar animate-pulse" />
                  </div>
                  <p className="font-serif text-xl sm:text-2xl font-semibold text-[var(--dm-text)] max-w-md">
                    {busyMessage || 'Working privately on your device…'}
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-3">
              <button
                type="button"
                disabled={isBusy}
                onPointerDown={onHoldOriginalStart}
                onPointerUp={onHoldOriginalEnd}
                onPointerLeave={onHoldOriginalEnd}
                onPointerCancel={onHoldOriginalEnd}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') onHoldOriginalStart();
                }}
                onKeyUp={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') onHoldOriginalEnd();
                }}
                className="sm:col-span-5 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-50 select-none whitespace-nowrap"
              >
                <Eye className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                <span>Hold to see original</span>
              </button>

              <button
                type="button"
                disabled={!canUndo || isBusy}
                onClick={onUndo}
                className="sm:col-span-3 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45 whitespace-nowrap"
              >
                <Undo2 className="h-5 w-5" aria-hidden="true" />
                <span>Undo</span>
              </button>

              <button
                type="button"
                disabled={isBusy || isSaving}
                onClick={handleSave}
                className="sm:col-span-4 inline-flex items-center justify-center gap-2 min-h-[52px] px-5 py-3 rounded-2xl bg-[var(--dm-accent)] text-white text-base font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="h-5 w-5" aria-hidden="true" />
                <span>{isSaving ? 'Saving…' : 'Save Photo'}</span>
              </button>
            </div>

            {savedConfirmation && (
              <PhotoSavedCelebration message={savedConfirmation} />
            )}
          </section>

          {/* RIGHT: Calm step-by-step controls */}
          <section className="lg:col-span-5">
            <div className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
              {!previewCutout ? (
                <>
                  <div className="space-y-2">
                    <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                      Pick a second photo
                    </h2>
                    <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
                      Choose another photo with the person you would like to add. We will
                      automatically cut them out privately on your device so you can drag
                      and resize them into place.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-2.5 min-h-[58px] px-6 py-4 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50 transition-colors"
                  >
                    <UserPlus className="h-6 w-6" aria-hidden="true" />
                    <span>Choose second photo</span>
                  </button>
                </>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                      Place and blend them in
                    </h2>
                    <p className="text-base text-[var(--dm-text-muted)] leading-snug">
                      Drag the person on the photo to move them. Pinch with two fingers or
                      use the size slider below to resize.
                    </p>
                  </div>

                  {/* Size slider (companion to pinch-to-resize) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="add-person-size"
                        className="text-base font-semibold text-[var(--dm-text)]"
                      >
                        Size
                      </label>
                      <span className="text-sm font-semibold tabular-nums text-[var(--dm-text-muted)]">
                        {Math.round(placement.scale * 100)}%
                      </span>
                    </div>
                    <input
                      id="add-person-size"
                      type="range"
                      min={20}
                      max={115}
                      step={1}
                      value={Math.round(placement.scale * 100)}
                      onChange={(e) =>
                        setPlacement((prev) => ({
                          ...prev,
                          scale: Number(e.target.value) / 100,
                        }))
                      }
                      className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-sm text-[var(--dm-text-subtle)]">
                      <span>Smaller</span>
                      <span>Bigger</span>
                    </div>
                  </div>

                  {/* 1-tap Match lighting & colours button */}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      setPlacement((prev) => ({
                        ...prev,
                        matchLighting: !prev.matchLighting,
                      }))
                    }
                    className={`w-full text-left p-4 flex items-center gap-3.5 min-h-[60px] rounded-2xl border transition-colors ${
                      placement.matchLighting
                        ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                        : 'border-[var(--dm-border)] bg-[var(--dm-bg)] hover:border-[var(--dm-accent)]'
                    }`}
                  >
                    <span
                      className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${
                        placement.matchLighting
                          ? 'bg-[var(--dm-accent)] text-white'
                          : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                      }`}
                    >
                      {placement.matchLighting ? (
                        <Check className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <SunMedium className="h-5 w-5" aria-hidden="true" />
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-base font-bold text-[var(--dm-text)]">
                        Match lighting &amp; colours
                      </span>
                      <span className="block text-sm text-[var(--dm-text-muted)]">
                        {placement.matchLighting
                          ? 'Brightness and warmth matched to this photo.'
                          : 'Adjust brightness and warmth to fit this scene.'}
                      </span>
                    </span>
                  </button>

                  {/* Soften edges slider */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="add-person-soften-edges"
                        className="text-base font-semibold text-[var(--dm-text)]"
                      >
                        Soften edges
                      </label>
                      <span className="text-sm font-semibold tabular-nums text-[var(--dm-text-muted)]">
                        {placement.softenEdges}%
                      </span>
                    </div>
                    <input
                      id="add-person-soften-edges"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={placement.softenEdges}
                      onChange={(e) =>
                        setPlacement((prev) => ({
                          ...prev,
                          softenEdges: Number(e.target.value),
                        }))
                      }
                      className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-sm text-[var(--dm-text-subtle)]">
                      <span>Crisp</span>
                      <span>Soft</span>
                    </div>
                  </div>

                  {/* Soft shadow toggle */}
                  <label className="flex items-center justify-between gap-3 p-4 rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-bg)] min-h-[58px] cursor-pointer">
                    <span className="min-w-0">
                      <span className="block text-base font-bold text-[var(--dm-text)]">
                        Soft shadow
                      </span>
                      <span className="block text-sm text-[var(--dm-text-muted)]">
                        Adds a gentle natural shadow so they belong in the room.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={placement.softShadow}
                      onChange={(e) =>
                        setPlacement((prev) => ({
                          ...prev,
                          softShadow: e.target.checked,
                        }))
                      }
                      className="h-6 w-6 accent-[var(--dm-accent)] shrink-0"
                    />
                  </label>

                  <div className="space-y-2.5 pt-2 border-t border-[var(--dm-border)]">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleBakeIntoPhoto}
                      className="w-full inline-flex items-center justify-center gap-2 min-h-[56px] px-5 py-3.5 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50"
                    >
                      <Check className="h-5 w-5" aria-hidden="true" />
                      <span>Apply to photo</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-4 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)]"
                    >
                      <Upload className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                      <span>Choose a different photo</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
