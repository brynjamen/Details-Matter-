import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Crosshair,
  Download,
  Eye,
  Paintbrush,
  Undo2,
} from 'lucide-react';
import { applyTidyStrokeOnCanvas } from '../engine/everydayFixes';
import { clamp } from '../engine/math';
import type { TruthPoint } from '../engine/truthBrush';
import { PhotoSavedCelebration, RainbowTopStrip } from './CommunitySignpost';

interface TidyBrushToolProps {
  baseCanvas: HTMLCanvasElement;
  originalCanvas: HTMLCanvasElement | null;
  isShowingOriginal: boolean;
  canUndo: boolean;
  actionFeedback: string | null;
  savedConfirmation: string | null;
  onApplyTidyCanvas: (resultCanvas: HTMLCanvasElement, feedback: string) => void;
  onHoldOriginalStart: () => void;
  onHoldOriginalEnd: () => void;
  onUndo: () => void;
  onSavePhoto: () => Promise<void>;
  onBack: () => void;
}

export const TidyBrushTool: React.FC<TidyBrushToolProps> = ({
  baseCanvas,
  originalCanvas,
  isShowingOriginal,
  canUndo,
  actionFeedback,
  savedConfirmation,
  onApplyTidyCanvas,
  onHoldOriginalStart,
  onHoldOriginalEnd,
  onUndo,
  onSavePhoto,
  onBack,
}) => {
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [samplePoint, setSamplePoint] = useState<TruthPoint | null>(null);
  const [brushMode, setBrushMode] = useState<'pick' | 'brush'>('pick');
  const [brushRadius, setBrushRadius] = useState(0.045);
  const [strokeCount, setStrokeCount] = useState(0);
  const [isSaving, setIsSaving] = useState(false);

  const isDrawingRef = useRef(false);
  const activeStrokeRef = useRef<TruthPoint[]>([]);

  // Render live photo canvas
  useEffect(() => {
    const target = displayCanvasRef.current;
    if (!target) return;
    const src = isShowingOriginal && originalCanvas ? originalCanvas : baseCanvas;
    target.width = src.width;
    target.height = src.height;
    const ctx = target.getContext('2d');
    ctx?.drawImage(src, 0, 0);
  }, [baseCanvas, originalCanvas, isShowingOriginal]);

  // Helper to paint live green brush trail while rubbing
  const drawLiveTrail = (points: TruthPoint[]) => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (overlay.width !== Math.round(rect.width) || overlay.height !== Math.round(rect.height)) {
      overlay.width = Math.round(rect.width);
      overlay.height = Math.round(rect.height);
    }
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (points.length === 0) return;

    const rPx = Math.max(8, brushRadius * Math.max(overlay.width, overlay.height));
    ctx.save();
    ctx.strokeStyle = 'rgba(31, 92, 68, 0.45)';
    ctx.fillStyle = 'rgba(31, 92, 68, 0.45)';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = rPx * 2;
    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x * overlay.width, points[0].y * overlay.height, rPx, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(points[0].x * overlay.width, points[0].y * overlay.height);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x * overlay.width, points[i].y * overlay.height);
      }
      ctx.stroke();
    }
    ctx.restore();
  };

  const getNormalizedPoint = (e: React.PointerEvent<HTMLDivElement>): TruthPoint => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return { x: 0.5, y: 0.5 };
    }
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isShowingOriginal) return;
    const pt = getNormalizedPoint(e);

    if (brushMode === 'pick' || !samplePoint) {
      setSamplePoint(pt);
      setBrushMode('brush');
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    activeStrokeRef.current = [pt];
    drawLiveTrail(activeStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawingRef.current || brushMode !== 'brush' || isShowingOriginal) return;
    const pt = getNormalizedPoint(e);
    const prev = activeStrokeRef.current[activeStrokeRef.current.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 0.004) {
      activeStrokeRef.current.push(pt);
      drawLiveTrail(activeStrokeRef.current);
    }
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const pts = activeStrokeRef.current;
    activeStrokeRef.current = [];
    drawLiveTrail([]);

    if (samplePoint && pts.length > 0) {
      const updated = applyTidyStrokeOnCanvas(baseCanvas, {
        sample: samplePoint,
        points: pts,
        radius: brushRadius,
      });
      setStrokeCount((c) => c + 1);
      onApplyTidyCanvas(updated, 'Blended cleanly with your picked texture.');
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSavePhoto();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="min-h-screen bg-[var(--dm-bg)] text-[var(--dm-text)] flex flex-col"
      data-testid="focused-screen-tidy"
    >
      <header className="w-full border-b border-[var(--dm-border)] bg-[var(--dm-bg)] sticky top-0 z-30">
        <RainbowTopStrip />
        <div className="max-w-6xl mx-auto px-3.5 sm:px-8 h-14 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[44px] px-3 sm:px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm sm:text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
            <span>
              Back<span className="hidden sm:inline"> to all tools</span>
            </span>
          </button>

          <h1 className="font-serif text-base sm:text-2xl font-semibold text-[var(--dm-text)] truncate min-w-0 text-right">
            Tidy clothes, straps &amp; glare
          </h1>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
        {actionFeedback && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface-muted)] px-4 sm:px-5 py-3.5"
          >
            <p className="text-base sm:text-lg font-medium text-[var(--dm-text)] leading-snug">
              {actionFeedback}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
          {/* LEFT: Interactive Tidy & Smooth canvas */}
          <section className="lg:col-span-7 lg:sticky lg:top-24 space-y-4">
            <div className="relative rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-stage)] p-3 sm:p-4 flex items-center justify-center min-h-[260px] sm:min-h-[440px] overflow-hidden">
              <div
                ref={stageRef}
                data-testid="tidy-photo-stage"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`relative inline-block max-w-full max-h-[62vh] leading-none rounded-xl overflow-hidden shadow-sm select-none touch-none ${
                  brushMode === 'pick' ? 'cursor-crosshair' : 'cursor-pointer'
                }`}
              >
                <canvas
                  ref={displayCanvasRef}
                  data-testid="photo-preview-canvas"
                  className="block max-w-full max-h-[62vh] w-auto h-auto select-none"
                />

                <canvas
                  ref={overlayCanvasRef}
                  className="pointer-events-none absolute inset-0 w-full h-full"
                />

                {/* Clean-spot target marker */}
                {samplePoint && !isShowingOriginal && (
                  <div
                    data-testid="tidy-sample-marker"
                    style={{
                      left: `${samplePoint.x * 100}%`,
                      top: `${samplePoint.y * 100}%`,
                    }}
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                  >
                    <div className="h-9 w-9 rounded-full border-[3px] border-white bg-[#1F5C44]/30 shadow-[0_0_0_2px_#1F5C44] flex items-center justify-center">
                      <div className="h-2 w-2 rounded-full bg-white" />
                    </div>
                    <span className="mt-1 rounded-md bg-[#1F5C44] px-2 py-0.5 text-xs font-bold text-white whitespace-nowrap shadow-xs">
                      Clean spot
                    </span>
                  </div>
                )}

                {isShowingOriginal && (
                  <div className="pointer-events-none absolute top-3 left-3 rounded-lg bg-[#1A1918]/85 px-3 py-1.5 text-sm font-semibold text-white">
                    Showing original photo
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-3">
              <button
                type="button"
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
                className="sm:col-span-5 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] select-none whitespace-nowrap"
              >
                <Eye className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                <span>Hold to see original</span>
              </button>

              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                className="sm:col-span-3 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45 whitespace-nowrap"
              >
                <Undo2 className="h-5 w-5" aria-hidden="true" />
                <span>Undo</span>
              </button>

              <button
                type="button"
                disabled={isSaving}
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

          {/* RIGHT: Calm 2-step Tidy & Smooth brush instructions & controls */}
          <section className="lg:col-span-5">
            <div className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
              <div className="space-y-1.5">
                <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                  Tidy &amp; Smooth brush
                </h2>
                <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
                  Great for blending away bra straps, flash glare on glasses, stray
                  hairs, or creases in clothes.
                </p>
              </div>

              {/* Step 1 & Step 2 clear visual cards */}
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setBrushMode('pick')}
                  data-testid="tidy-step-pick"
                  className={`w-full text-left p-4 rounded-2xl border flex items-start gap-3.5 min-h-[64px] transition-colors ${
                    brushMode === 'pick'
                      ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                      : 'border-[var(--dm-border)] bg-[var(--dm-bg)] hover:border-[var(--dm-accent)]'
                  }`}
                >
                  <span
                    className={`mt-0.5 h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                      brushMode === 'pick'
                        ? 'bg-[var(--dm-accent)] text-white'
                        : samplePoint
                          ? 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                          : 'bg-[var(--dm-surface-muted)] text-[var(--dm-text-subtle)]'
                    }`}
                  >
                    {samplePoint && brushMode !== 'pick' ? (
                      <Check className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Crosshair className="h-5 w-5" aria-hidden="true" />
                    )}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-base font-bold text-[var(--dm-text)]">
                      Step 1: Pick a clean spot
                    </span>
                    <span className="block text-sm text-[var(--dm-text-muted)] leading-snug">
                      {samplePoint && brushMode !== 'pick'
                        ? 'Clean texture picked! Tap here anytime to pick a new spot.'
                        : 'Tap once on a clean bit of shirt, skin, or background.'}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!samplePoint}
                  onClick={() => setBrushMode('brush')}
                  data-testid="tidy-step-brush"
                  className={`w-full text-left p-4 rounded-2xl border flex items-start gap-3.5 min-h-[64px] transition-colors disabled:opacity-50 ${
                    brushMode === 'brush'
                      ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                      : 'border-[var(--dm-border)] bg-[var(--dm-bg)] hover:border-[var(--dm-accent)]'
                  }`}
                >
                  <span
                    className={`mt-0.5 h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                      brushMode === 'brush'
                        ? 'bg-[var(--dm-accent)] text-white'
                        : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                    }`}
                  >
                    <Paintbrush className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-base font-bold text-[var(--dm-text)]">
                      Step 2: Rub to tidy &amp; smooth
                    </span>
                    <span className="block text-sm text-[var(--dm-text-muted)] leading-snug">
                      {brushMode === 'brush'
                        ? 'Now rub your finger over straps, glasses glare, stray hairs, or creases.'
                        : 'Pick a clean spot in Step 1 first, then rub over what you want tidied.'}
                    </span>
                  </span>
                </button>
              </div>

              {/* Brush size slider */}
              <div className="space-y-1.5 pt-2 border-t border-[var(--dm-border)]">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="tidy-brush-size"
                    className="text-base font-semibold text-[var(--dm-text)]"
                  >
                    Brush size
                  </label>
                  <span className="text-sm font-semibold text-[var(--dm-text-muted)]">
                    {brushRadius < 0.035
                      ? 'Small'
                      : brushRadius < 0.065
                        ? 'Medium'
                        : 'Large'}
                  </span>
                </div>
                <input
                  id="tidy-brush-size"
                  type="range"
                  min={0.015}
                  max={0.1}
                  step={0.005}
                  value={brushRadius}
                  onChange={(e) => setBrushRadius(Number(e.target.value))}
                  className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                />
                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm text-[var(--dm-text-subtle)]">
                  <span>Small (stray hairs &amp; glare)</span>
                  <span className="text-right">Large (clothes &amp; straps)</span>
                </div>
              </div>

              {strokeCount > 0 && (
                <p className="rounded-xl border border-[var(--dm-accent-border)] bg-[var(--dm-accent-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--dm-accent-ink)]">
                  {strokeCount === 1
                    ? '1 area tidied — tap Undo anytime if you want to try again.'
                    : `${strokeCount} areas tidied — tap Undo anytime if you want to step back.`}
                </p>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
