import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Eraser,
  Eye,
  Smile,
  Undo2,
  Upload,
} from 'lucide-react';
import { detectFacesInCanvas, type FaceBox } from '../ai/faceLock';
import { renderFaceSwapCanvas } from '../engine/everydayFixes';
import { clamp } from '../engine/math';
import {
  applyTruthBrushRgba,
  clearTruthStrokes,
  createEmptyTruthHistory,
  pushTruthStroke,
  rasterizeTruthMask,
  undoTruthStroke,
  type TruthBrushHistory,
  type TruthStroke,
} from '../engine/truthBrush';
import { CanvasFidelityOverlay } from './CanvasFidelityOverlay';
import {
  AskHumanEditorCard,
  PhotoSavedCelebration,
  RainbowTopStrip,
} from './CommunitySignpost';

interface FixEyesToolProps {
  baseCanvas: HTMLCanvasElement;
  originalCanvas: HTMLCanvasElement | null;
  initialMainFaces: FaceBox[];
  isShowingOriginal: boolean;
  canUndo: boolean;
  actionFeedback: string | null;
  savedConfirmation: string | null;
  onApplyFaceFix: (resultCanvas: HTMLCanvasElement, feedback: string) => void;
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
        reject(new Error('Could not open that photo'));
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

function buildManualFaceBox(nx: number, ny: number): FaceBox {
  const size = 0.24;
  const x = clamp(nx - size * 0.5, 0.02, 1 - size - 0.02);
  const y = clamp(ny - size * 0.5, 0.02, 1 - size - 0.02);
  return { x, y, width: size, height: size, score: 1 };
}

function blendEdgeFixCanvas(
  swappedCanvas: HTMLCanvasElement,
  beforeSwapCanvas: HTMLCanvasElement,
  strokes: TruthStroke[]
): HTMLCanvasElement {
  if (strokes.length === 0) return swappedCanvas;
  const w = swappedCanvas.width;
  const h = swappedCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d');
  const sCtx = swappedCanvas.getContext('2d', { willReadFrequently: true });
  const bCtx = beforeSwapCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !sCtx || !bCtx) return swappedCanvas;

  const swapData = sCtx.getImageData(0, 0, w, h).data;
  const beforeData = bCtx.getImageData(0, 0, w, h).data;
  const mask = rasterizeTruthMask(strokes, w, h);
  const blended = applyTruthBrushRgba(swapData, beforeData, mask);
  outCtx.putImageData(new ImageData(blended, w, h), 0, 0);
  return out;
}

export const FixEyesTool: React.FC<FixEyesToolProps> = ({
  baseCanvas,
  originalCanvas,
  initialMainFaces,
  isShowingOriginal,
  canUndo,
  actionFeedback,
  savedConfirmation,
  onApplyFaceFix,
  onHoldOriginalStart,
  onHoldOriginalEnd,
  onUndo,
  onSavePhoto,
  onBack,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mainPreviewRef = useRef<HTMLCanvasElement>(null);
  const mainStageRef = useRef<HTMLDivElement>(null);
  const donorCanvasRef = useRef<HTMLCanvasElement>(null);
  const donorStageRef = useRef<HTMLDivElement>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Main photo faces & selected target face
  const [mainFaces, setMainFaces] = useState<FaceBox[]>(initialMainFaces);
  const [selectedMainIndex, setSelectedMainIndex] = useState<number | null>(
    initialMainFaces.length === 1 ? 0 : null
  );

  // Second (open-eyes) photo + detected faces & selected donor face
  const [donorCanvas, setDonorCanvas] = useState<HTMLCanvasElement | null>(null);
  const [donorFaces, setDonorFaces] = useState<FaceBox[]>([]);
  const [selectedDonorIndex, setSelectedDonorIndex] = useState<number | null>(null);

  // Post-swap state + built-in "Fix a weird spot" edge tidying right underneath
  const [beforeSwapCanvas, setBeforeSwapCanvas] = useState<HTMLCanvasElement | null>(null);
  const [swappedCanvas, setSwappedCanvas] = useState<HTMLCanvasElement | null>(null);
  const [isEdgeBrushActive, setIsEdgeBrushActive] = useState(false);
  const [edgeBrushRadius, setEdgeBrushRadius] = useState(0.045);
  const [edgeHistory, setEdgeHistory] = useState<TruthBrushHistory>(
    createEmptyTruthHistory
  );

  // Detect faces in main photo if none were passed in
  useEffect(() => {
    let active = true;
    if (initialMainFaces.length > 0) {
      setMainFaces(initialMainFaces);
      setSelectedMainIndex((prev) =>
        prev !== null ? prev : initialMainFaces.length === 1 ? 0 : null
      );
      return;
    }

    detectFacesInCanvas(baseCanvas)
      .then((boxes) => {
        if (!active) return;
        setMainFaces(boxes);
        if (boxes.length === 1) {
          setSelectedMainIndex(0);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [baseCanvas, initialMainFaces]);

  // Render main preview canvas (including Hold to see original + live Fix a weird spot strokes)
  useEffect(() => {
    const target = mainPreviewRef.current;
    if (!target) return;

    let src = baseCanvas;
    if (isShowingOriginal && originalCanvas) {
      src = originalCanvas;
    } else if (swappedCanvas && beforeSwapCanvas && edgeHistory.strokes.length > 0) {
      src = blendEdgeFixCanvas(swappedCanvas, beforeSwapCanvas, edgeHistory.strokes);
    } else if (swappedCanvas) {
      src = swappedCanvas;
    }

    target.width = src.width;
    target.height = src.height;
    const ctx = target.getContext('2d');
    ctx?.drawImage(src, 0, 0);
  }, [
    baseCanvas,
    originalCanvas,
    isShowingOriginal,
    swappedCanvas,
    beforeSwapCanvas,
    edgeHistory.strokes,
  ]);

  // Render second photo preview canvas whenever donorCanvas updates
  useEffect(() => {
    const target = donorCanvasRef.current;
    if (!target || !donorCanvas) return;
    target.width = donorCanvas.width;
    target.height = donorCanvas.height;
    const ctx = target.getContext('2d');
    ctx?.drawImage(donorCanvas, 0, 0);
  }, [donorCanvas]);

  const handleUploadSecondPhoto = useCallback(async (file: File) => {
    setLocalError(null);
    setIsBusy(true);
    setBusyMessage('Finding faces in your second photo privately on your device…');
    try {
      const canvas = await loadFileToCanvas(file);
      const boxes = await detectFacesInCanvas(canvas);
      setDonorCanvas(canvas);
      setDonorFaces(boxes);
      setSelectedDonorIndex(boxes.length === 1 ? 0 : null);
    } catch {
      setLocalError('That file could not be opened as a photo. Please try another.');
    } finally {
      setIsBusy(false);
      setBusyMessage(null);
    }
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleUploadSecondPhoto(file);
      e.target.value = '';
    }
  };

  // Fallback tap-to-mark face on main photo if automatic detection missed a face
  const handleMainPhotoTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isEdgeBrushActive || isShowingOriginal || isBusy) return;
    if (!mainStageRef.current) return;
    const rect = mainStageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);

    // Check if user tapped inside an existing detected face first
    const hitIndex = mainFaces.findIndex(
      (f) => nx >= f.x && nx <= f.x + f.width && ny >= f.y && ny <= f.y + f.height
    );
    if (hitIndex >= 0) {
      setSelectedMainIndex(hitIndex);
      return;
    }

    // Otherwise place/update a clean manual face marker so it always works
    const manualBox = buildManualFaceBox(nx, ny);
    setMainFaces((prev) => [...prev, manualBox]);
    setSelectedMainIndex(mainFaces.length);
  };

  const handleDonorPhotoTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isBusy || !donorStageRef.current) return;
    const rect = donorStageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);

    const hitIndex = donorFaces.findIndex(
      (f) => nx >= f.x && nx <= f.x + f.width && ny >= f.y && ny <= f.y + f.height
    );
    if (hitIndex >= 0) {
      setSelectedDonorIndex(hitIndex);
      return;
    }

    const manualBox = buildManualFaceBox(nx, ny);
    setDonorFaces((prev) => [...prev, manualBox]);
    setSelectedDonorIndex(donorFaces.length);
  };

  const handleBlendOpenEyes = () => {
    if (
      !donorCanvas ||
      selectedMainIndex === null ||
      selectedDonorIndex === null
    ) {
      return;
    }
    const targetFace = mainFaces[selectedMainIndex];
    const donorFace = donorFaces[selectedDonorIndex];
    if (!targetFace || !donorFace) return;

    setIsBusy(true);
    setBusyMessage('Aligning, colour-matching, and blending the open-eyed face…');

    requestAnimationFrame(() => {
      try {
        const snapshotBefore = document.createElement('canvas');
        snapshotBefore.width = baseCanvas.width;
        snapshotBefore.height = baseCanvas.height;
        snapshotBefore.getContext('2d')?.drawImage(baseCanvas, 0, 0);

        const result = renderFaceSwapCanvas(
          baseCanvas,
          targetFace,
          donorCanvas,
          donorFace
        );
        setBeforeSwapCanvas(snapshotBefore);
        setSwappedCanvas(result);
        setEdgeHistory(createEmptyTruthHistory());
        setIsEdgeBrushActive(false);
        onApplyFaceFix(
          result,
          'Blended the open-eyed face smoothly into your photo.'
        );
      } finally {
        setIsBusy(false);
        setBusyMessage(null);
      }
    });
  };

  const commitEdgeFixesIfAny = useCallback(
    (nextHistory: TruthBrushHistory, feedback?: string) => {
      if (!swappedCanvas || !beforeSwapCanvas) return;
      const tidied = blendEdgeFixCanvas(
        swappedCanvas,
        beforeSwapCanvas,
        nextHistory.strokes
      );
      onApplyFaceFix(tidied, feedback || 'Tidied the edge cleanly.');
    },
    [swappedCanvas, beforeSwapCanvas, onApplyFaceFix]
  );

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSavePhoto();
    } finally {
      setIsSaving(false);
    }
  };

  const canBlend =
    Boolean(donorCanvas) &&
    selectedMainIndex !== null &&
    selectedDonorIndex !== null;

  return (
    <div
      className="min-h-screen bg-[var(--dm-bg)] text-[var(--dm-text)] flex flex-col"
      data-testid="focused-screen-fix-eyes"
    >
      <input
        ref={fileInputRef}
        data-testid="fix-eyes-file-input"
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Choose a second photo with open eyes"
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
            Fix closed eyes or expression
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
          {/* LEFT: Main Photo with tappable highlighted face boxes + Fix a weird spot overlay */}
          <section className="lg:col-span-7 lg:sticky lg:top-24 space-y-4">
            <div className="space-y-1.5">
              <p className="text-base font-semibold text-[var(--dm-text)]">
                {isEdgeBrushActive
                  ? 'Rub gently over any edge that looks odd to restore the original'
                  : 'Your main photo — tap the face you want to fix'}
              </p>
            </div>

            <div className="relative rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-stage)] p-3 sm:p-4 flex items-center justify-center min-h-[260px] sm:min-h-[440px] overflow-hidden">
              <div
                ref={mainStageRef}
                onClick={handleMainPhotoTap}
                className={`relative inline-block max-w-full max-h-[62vh] leading-none rounded-xl overflow-hidden shadow-sm select-none ${
                  !isEdgeBrushActive && !isShowingOriginal ? 'cursor-pointer' : ''
                }`}
              >
                <canvas
                  ref={mainPreviewRef}
                  data-testid="photo-preview-canvas"
                  className="block max-w-full max-h-[62vh] w-auto h-auto select-none"
                />

                {/* Tappable highlighted face boxes on main photo */}
                {!isEdgeBrushActive &&
                  !isShowingOriginal &&
                  mainFaces.map((face, idx) => {
                    const isSelected = selectedMainIndex === idx;
                    return (
                      <button
                        key={`main-face-${idx}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedMainIndex(idx);
                        }}
                        aria-label={`Select main photo face ${idx + 1} to fix`}
                        style={{
                          left: `${face.x * 100}%`,
                          top: `${face.y * 100}%`,
                          width: `${face.width * 100}%`,
                          height: `${face.height * 100}%`,
                        }}
                        className={`absolute rounded-2xl border-[3px] transition-all ${
                          isSelected
                            ? 'border-[#1F5C44] bg-[#1F5C44]/15 shadow-[0_0_0_3px_rgba(255,255,255,0.9)]'
                            : 'border-[#E6A23C] bg-[#E6A23C]/10 hover:bg-[#1F5C44]/15'
                        }`}
                      >
                        <span
                          className={`absolute -top-7 left-0 px-2 py-0.5 rounded-md text-xs font-bold whitespace-nowrap shadow-xs ${
                            isSelected
                              ? 'bg-[#1F5C44] text-white'
                              : 'bg-[#1A1918]/85 text-white'
                          }`}
                        >
                          {isSelected ? `Fix Face ${idx + 1}` : `Face ${idx + 1}`}
                        </span>
                      </button>
                    );
                  })}

                {/* Built-in "Fix a weird spot" edge tidying brush right on the photo */}
                {isEdgeBrushActive && !isShowingOriginal && (
                  <CanvasFidelityOverlay
                    brushActive={!isBusy}
                    brushRadius={edgeBrushRadius}
                    strokes={edgeHistory.strokes}
                    showMaskOverlay={true}
                    onCommitStroke={(stroke) => {
                      const next = pushTruthStroke(edgeHistory, stroke);
                      setEdgeHistory(next);
                      commitEdgeFixesIfAny(next, 'Restored the original edge spot.');
                    }}
                  />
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
                onClick={() => {
                  setSwappedCanvas(null);
                  setBeforeSwapCanvas(null);
                  setEdgeHistory(createEmptyTruthHistory());
                  setIsEdgeBrushActive(false);
                  onUndo();
                }}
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

          {/* RIGHT: Second photo face selector + Blend button + Fix a weird spot right underneath */}
          <section className="lg:col-span-5 space-y-5">
            <div className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
              <div className="space-y-1.5">
                <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                  Pick the open-eyed photo
                </h2>
                <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
                  Choose another photo taken at the same moment where their eyes are open
                  or they are smiling nicely.
                </p>
              </div>

              {!donorCanvas ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-2.5 min-h-[58px] px-6 py-4 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50"
                >
                  <Upload className="h-6 w-6" aria-hidden="true" />
                  <span>Choose second photo</span>
                </button>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-base font-semibold text-[var(--dm-text)]">
                        Tap the better face to use
                      </p>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => fileInputRef.current?.click()}
                        className="text-sm font-semibold text-[var(--dm-accent-ink)] underline underline-offset-2 hover:opacity-80"
                      >
                        Change photo
                      </button>
                    </div>
                    <p className="text-sm text-[var(--dm-text-subtle)]">
                      {donorFaces.length > 0
                        ? 'Tap any outlined face below (or tap right on a face to mark it).'
                        : 'Tap right on the open-eyed face below to mark it.'}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-stage)] p-2.5 flex items-center justify-center">
                    <div
                      ref={donorStageRef}
                      onClick={handleDonorPhotoTap}
                      data-testid="donor-photo-stage"
                      className="relative inline-block max-w-full max-h-[260px] leading-none rounded-lg overflow-hidden cursor-pointer select-none"
                    >
                      <canvas
                        ref={donorCanvasRef}
                        className="block max-w-full max-h-[260px] w-auto h-auto"
                      />

                      {donorFaces.map((face, idx) => {
                        const isSelected = selectedDonorIndex === idx;
                        return (
                          <button
                            key={`donor-face-${idx}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDonorIndex(idx);
                            }}
                            aria-label={`Select second photo face ${idx + 1} to use`}
                            style={{
                              left: `${face.x * 100}%`,
                              top: `${face.y * 100}%`,
                              width: `${face.width * 100}%`,
                              height: `${face.height * 100}%`,
                            }}
                            className={`absolute rounded-xl border-[3px] transition-all ${
                              isSelected
                                ? 'border-[#1F5C44] bg-[#1F5C44]/15 shadow-[0_0_0_2px_rgba(255,255,255,0.9)]'
                                : 'border-[#E6A23C] bg-[#E6A23C]/10 hover:bg-[#1F5C44]/15'
                            }`}
                          >
                            <span
                              className={`absolute -top-6 left-0 px-2 py-0.5 rounded-md text-xs font-bold whitespace-nowrap ${
                                isSelected
                                  ? 'bg-[#1F5C44] text-white'
                                  : 'bg-[#1A1918]/85 text-white'
                              }`}
                            >
                              {isSelected ? `Use Face ${idx + 1}` : `Face ${idx + 1}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Clear status of both selections */}
                  <div className="rounded-xl border border-[var(--dm-border)] bg-[var(--dm-bg)] px-4 py-3 space-y-1.5 text-sm">
                    <p className="flex items-center justify-between gap-2">
                      <span className="text-[var(--dm-text-muted)]">Face to fix (main photo):</span>
                      <span className="font-bold text-[var(--dm-text)]">
                        {selectedMainIndex !== null
                          ? `Face ${selectedMainIndex + 1} picked`
                          : 'Tap a face on the left'}
                      </span>
                    </p>
                    <p className="flex items-center justify-between gap-2">
                      <span className="text-[var(--dm-text-muted)]">Better face (second photo):</span>
                      <span className="font-bold text-[var(--dm-text)]">
                        {selectedDonorIndex !== null
                          ? `Face ${selectedDonorIndex + 1} picked`
                          : 'Tap a face above'}
                      </span>
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={!canBlend || isBusy}
                    onClick={handleBlendOpenEyes}
                    className="w-full inline-flex items-center justify-center gap-2.5 min-h-[58px] px-5 py-3.5 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-45 transition-colors"
                  >
                    <Smile className="h-5 w-5" aria-hidden="true" />
                    <span>Blend face into photo</span>
                  </button>
                </div>
              )}
            </div>

            {/* Right underneath: "Fix a weird spot" to tidy any hair, ear, or glasses edge */}
            <div
              data-testid="fix-eyes-weird-spot-card"
              className={`rounded-3xl border transition-colors ${
                isEdgeBrushActive || edgeHistory.strokes.length > 0
                  ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                  : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
              }`}
            >
              <button
                type="button"
                disabled={!swappedCanvas || isBusy}
                onClick={() => setIsEdgeBrushActive((v) => !v)}
                aria-expanded={isEdgeBrushActive}
                className="w-full text-left p-5 flex items-start gap-4 min-h-[72px] rounded-3xl hover:bg-[var(--dm-surface-hover)]/40 disabled:opacity-55 transition-colors"
              >
                <span
                  className={`mt-0.5 h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${
                    isEdgeBrushActive
                      ? 'bg-[var(--dm-accent)] text-white'
                      : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                  }`}
                >
                  {edgeHistory.strokes.length > 0 && !isEdgeBrushActive ? (
                    <Check className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Eraser className="h-5 w-5" aria-hidden="true" />
                  )}
                </span>
                <span className="flex-1 min-w-0 space-y-1">
                  <span className="block text-lg font-bold text-[var(--dm-text)]">
                    Fix a weird spot
                  </span>
                  <span className="block text-sm text-[var(--dm-text-muted)] leading-snug">
                    {swappedCanvas
                      ? 'Rub your finger over any edge around hair or glasses to put it back to normal.'
                      : 'Available right after you blend a face so you can tidy any edge.'}
                  </span>
                </span>
              </button>

              {isEdgeBrushActive && swappedCanvas && (
                <div className="px-5 pb-5 pt-2 space-y-4 border-t border-[var(--dm-accent-border)]">
                  <p className="text-sm font-medium text-[var(--dm-text)]">
                    Rub your finger over anything that looks odd to put it back to normal.
                  </p>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="fix-eyes-spot-size"
                        className="text-base font-semibold text-[var(--dm-text)]"
                      >
                        Brush size
                      </label>
                      <span className="text-sm font-semibold text-[var(--dm-text-muted)]">
                        {edgeBrushRadius < 0.035
                          ? 'Small'
                          : edgeBrushRadius < 0.07
                            ? 'Medium'
                            : 'Large'}
                      </span>
                    </div>
                    <input
                      id="fix-eyes-spot-size"
                      type="range"
                      min={0.02}
                      max={0.11}
                      step={0.005}
                      value={edgeBrushRadius}
                      onChange={(e) => setEdgeBrushRadius(Number(e.target.value))}
                      className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={edgeHistory.undoStack.length === 0}
                      onClick={() => {
                        const next = undoTruthStroke(edgeHistory);
                        setEdgeHistory(next);
                        commitEdgeFixesIfAny(next, 'Undid the last brush stroke.');
                      }}
                      className="min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45"
                    >
                      Undo
                    </button>
                    <button
                      type="button"
                      disabled={edgeHistory.strokes.length === 0}
                      onClick={() => {
                        const next = clearTruthStrokes(edgeHistory);
                        setEdgeHistory(next);
                        commitEdgeFixesIfAny(next, 'Cleared brushed edge spots.');
                      }}
                      className="min-h-[48px] px-3 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEdgeBrushActive(false)}
                      className="min-h-[48px] px-3 py-2 rounded-xl bg-[var(--dm-accent)] text-base font-semibold text-white hover:bg-[var(--dm-accent-hover)]"
                    >
                      Done
                    </button>
                  </div>

                  <AskHumanEditorCard compact />
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
