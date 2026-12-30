import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Eraser,
  Eye,
  Image as ImageIcon,
  Layers,
  Scissors,
  Sparkles,
  Square,
  Undo2,
  Wand2,
} from 'lucide-react';
import type { BackgroundEditMode } from '../ai/backgroundSegmenter';
import type { TruthStroke } from '../engine/truthBrush';
import { CanvasFidelityOverlay } from './CanvasFidelityOverlay';
import {
  AskHumanEditorCard,
  PhotoSavedCelebration,
  RainbowTopStrip,
} from './CommunitySignpost';

export type FocusedToolId =
  | 'background'
  | 'remove'
  | 'restore'
  | 'add-person'
  | 'fix-eyes'
  | 'tidy'
  | 'creative'
  | 'batch';

type CoreFocusedToolId = 'background' | 'remove' | 'restore';

interface FocusedToolViewProps {
  tool: CoreFocusedToolId;
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  isShowingOriginal: boolean;
  canUndo: boolean;
  actionFeedback: string | null;
  savedConfirmation: string | null;
  isBusy: boolean;
  busyMessage: string | null;
  // Background tool props
  backgroundMode: BackgroundEditMode;
  backgroundBlurStrength: number;
  hasCustomBackground: boolean;
  onSelectBackgroundMode: (mode: BackgroundEditMode) => void;
  onChangeBackgroundBlur: (strength: number) => void;
  onPickBackgroundPhoto: (file: File) => void;
  // Remove something props
  eraseStrokes: TruthStroke[];
  eraseBrushRadius: number;
  canUndoEraseStroke: boolean;
  removeNotice: string | null;
  onChangeEraseBrushRadius: (radius: number) => void;
  onCommitEraseStroke: (stroke: TruthStroke) => void;
  onUndoEraseStroke: () => void;
  onClearEraseStrokes: () => void;
  onRunQuickErase: () => void;
  onRunMagicErase: () => Promise<void>;
  // Restore old photo props
  hasRestoredPhoto: boolean;
  onRunRestoreOldPhoto: () => void;
  // Universal safety net & navigation
  onHoldOriginalStart: () => void;
  onHoldOriginalEnd: () => void;
  onUndo: () => void;
  onSavePhoto: () => Promise<void>;
  onBack: () => void;
}

const TOOL_TITLES: Record<CoreFocusedToolId, string> = {
  background: 'Change the background',
  remove: 'Remove something',
  restore: 'Restore an old photo',
};

export const FocusedToolView: React.FC<FocusedToolViewProps> = ({
  tool,
  previewCanvasRef,
  isShowingOriginal,
  canUndo,
  actionFeedback,
  savedConfirmation,
  isBusy,
  busyMessage,
  backgroundMode,
  backgroundBlurStrength,
  hasCustomBackground,
  onSelectBackgroundMode,
  onChangeBackgroundBlur,
  onPickBackgroundPhoto,
  eraseStrokes,
  eraseBrushRadius,
  canUndoEraseStroke,
  removeNotice,
  onChangeEraseBrushRadius,
  onCommitEraseStroke,
  onUndoEraseStroke,
  onClearEraseStrokes,
  onRunQuickErase,
  onRunMagicErase,
  hasRestoredPhoto,
  onRunRestoreOldPhoto,
  onHoldOriginalStart,
  onHoldOriginalEnd,
  onUndo,
  onSavePhoto,
  onBack,
}) => {
  const bgFileInputRef = useRef<HTMLInputElement>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSavePhoto();
    } finally {
      setIsSaving(false);
    }
  };

  const handleBgFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onPickBackgroundPhoto(file);
      e.target.value = '';
    }
  };

  const showCheckerboard =
    tool === 'background' && backgroundMode === 'transparent' && !isShowingOriginal;

  return (
    <div
      className="min-h-screen bg-[var(--dm-bg)] text-[var(--dm-text)] flex flex-col"
      data-testid={`focused-screen-${tool}`}
    >
      <input
        ref={bgFileInputRef}
        type="file"
        accept="image/*"
        onChange={handleBgFileChange}
        className="hidden"
        aria-label="Pick a new background photo"
      />

      {/* Focused single-purpose top bar */}
      <header className="w-full border-b border-[var(--dm-border)] bg-[var(--dm-bg)] sticky top-0 z-30">
        <RainbowTopStrip />
        <div className="max-w-6xl mx-auto px-3.5 sm:px-8 h-14 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4">
          <button
            type="button"
            disabled={isBusy}
            onClick={onBack}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[44px] px-3 sm:px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm sm:text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
          >
            <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
            <span>
              Back<span className="hidden sm:inline"> to all tools</span>
            </span>
          </button>

          <h1 className="font-serif text-base sm:text-2xl font-semibold text-[var(--dm-text)] truncate min-w-0 text-right">
            {TOOL_TITLES[tool]}
          </h1>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
        {actionFeedback && (
          <div
            role="status"
            aria-live="polite"
            data-testid="focused-status"
            className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface-muted)] px-4 sm:px-5 py-3.5"
          >
            <p className="text-base sm:text-lg font-medium text-[var(--dm-text)] leading-snug">
              {actionFeedback}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
          {/* LEFT: Photo + Essential Safety Net (Hold to see original, Undo, Save Photo) */}
          <section className="lg:col-span-7 lg:sticky lg:top-24 space-y-4">
            <div className="relative rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-stage)] p-3 sm:p-4 flex items-center justify-center min-h-[260px] sm:min-h-[440px] overflow-hidden">
              <div
                className="relative inline-block max-w-full max-h-[62vh] leading-none rounded-xl overflow-hidden shadow-sm"
                style={
                  showCheckerboard
                    ? {
                        backgroundColor: '#FFFFFF',
                        backgroundImage:
                          'linear-gradient(45deg, #E2DFD7 25%, transparent 25%), linear-gradient(-45deg, #E2DFD7 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #E2DFD7 75%), linear-gradient(-45deg, transparent 75%, #E2DFD7 75%)',
                        backgroundSize: '20px 20px',
                        backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
                      }
                    : undefined
                }
              >
                <canvas
                  ref={previewCanvasRef}
                  data-testid="photo-preview-canvas"
                  className="block max-w-full max-h-[62vh] w-auto h-auto select-none"
                />

                {tool === 'remove' && !isShowingOriginal && (
                  <CanvasFidelityOverlay
                    brushActive={!isBusy}
                    brushRadius={eraseBrushRadius}
                    strokes={eraseStrokes}
                    showMaskOverlay={true}
                    onCommitStroke={onCommitEraseStroke}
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

            {/* Strictly the 3 calm core buttons: Hold to see original, Undo, Save Photo */}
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
                className="sm:col-span-5 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-50 select-none whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
              >
                <Eye className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                <span>Hold to see original</span>
              </button>

              <button
                type="button"
                disabled={!canUndo || isBusy}
                onClick={onUndo}
                className="sm:col-span-3 inline-flex items-center justify-center gap-2 min-h-[52px] px-4 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45 whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
              >
                <Undo2 className="h-5 w-5" aria-hidden="true" />
                <span>Undo</span>
              </button>

              <button
                type="button"
                disabled={isBusy || isSaving}
                onClick={handleSave}
                className="sm:col-span-4 inline-flex items-center justify-center gap-2 min-h-[52px] px-5 py-3 rounded-2xl bg-[var(--dm-accent)] text-white text-base font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50 whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
              >
                <Download className="h-5 w-5" aria-hidden="true" />
                <span>{isSaving ? 'Saving…' : 'Save Photo'}</span>
              </button>
            </div>

            {savedConfirmation && (
              <PhotoSavedCelebration message={savedConfirmation} />
            )}
          </section>

          {/* RIGHT: Single focused tool panel */}
          <section className="lg:col-span-5">
            {tool === 'background' && (
              <div className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
                <div className="space-y-1.5">
                  <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                    Choose a background style
                  </h2>
                  <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
                    Everything stays private right on your device. Tap any look below to
                    try it.
                  </p>
                </div>

                <div className="space-y-3">
                  {/* 1. Blur background + Soft <-> Strong slider */}
                  <div
                    className={`rounded-2xl border transition-colors ${
                      backgroundMode === 'blur'
                        ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                        : 'border-[var(--dm-border)] bg-[var(--dm-surface)]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onSelectBackgroundMode('blur')}
                      className="w-full text-left p-4 flex items-center gap-3.5 sm:gap-4 min-h-[64px] rounded-2xl hover:bg-[var(--dm-surface-hover)]/40 transition-colors"
                    >
                      <span
                        className={`h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                          backgroundMode === 'blur'
                            ? 'bg-[var(--dm-accent)] text-white'
                            : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                        }`}
                      >
                        {backgroundMode === 'blur' ? (
                          <Check className="h-6 w-6" aria-hidden="true" />
                        ) : (
                          <Layers className="h-6 w-6" aria-hidden="true" />
                        )}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-lg font-bold text-[var(--dm-text)]">
                          Blur background
                        </span>
                        <span className="block text-sm text-[var(--dm-text-muted)]">
                          Gently softens everything behind the main subject.
                        </span>
                      </span>
                    </button>

                    {backgroundMode === 'blur' && (
                      <div className="px-4 pb-4 pt-2 border-t border-[var(--dm-accent-border)] space-y-2">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="bg-blur-strength"
                            className="text-base font-semibold text-[var(--dm-text)]"
                          >
                            Blur strength
                          </label>
                          <span className="text-sm font-semibold text-[var(--dm-text-muted)]">
                            {backgroundBlurStrength < 35
                              ? 'Soft'
                              : backgroundBlurStrength < 70
                                ? 'Medium'
                                : 'Strong'}
                          </span>
                        </div>
                        <input
                          id="bg-blur-strength"
                          type="range"
                          min={10}
                          max={100}
                          step={5}
                          value={backgroundBlurStrength}
                          onChange={(e) =>
                            onChangeBackgroundBlur(Number(e.target.value))
                          }
                          className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                        />
                        <div className="flex items-center justify-between text-sm text-[var(--dm-text-subtle)]">
                          <span>Soft</span>
                          <span>Strong</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. Plain white background */}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onSelectBackgroundMode('white')}
                    className={`w-full text-left p-4 flex items-center gap-3.5 sm:gap-4 min-h-[64px] rounded-2xl border transition-colors ${
                      backgroundMode === 'white'
                        ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                        : 'border-[var(--dm-border)] bg-[var(--dm-surface)] hover:border-[var(--dm-accent)]'
                    }`}
                  >
                    <span
                      className={`h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                        backgroundMode === 'white'
                          ? 'bg-[var(--dm-accent)] text-white'
                          : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                      }`}
                    >
                      {backgroundMode === 'white' ? (
                        <Check className="h-6 w-6" aria-hidden="true" />
                      ) : (
                        <Square className="h-6 w-6" aria-hidden="true" />
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-lg font-bold text-[var(--dm-text)]">
                        Plain white background
                      </span>
                      <span className="block text-sm text-[var(--dm-text-muted)]">
                        Clean, bright studio look great for portraits and items.
                      </span>
                    </span>
                  </button>

                  {/* 3. Cut-out (see-through) */}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onSelectBackgroundMode('transparent')}
                    className={`w-full text-left p-4 flex items-center gap-3.5 sm:gap-4 min-h-[64px] rounded-2xl border transition-colors ${
                      backgroundMode === 'transparent'
                        ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                        : 'border-[var(--dm-border)] bg-[var(--dm-surface)] hover:border-[var(--dm-accent)]'
                    }`}
                  >
                    <span
                      className={`h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                        backgroundMode === 'transparent'
                          ? 'bg-[var(--dm-accent)] text-white'
                          : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                      }`}
                    >
                      {backgroundMode === 'transparent' ? (
                        <Check className="h-6 w-6" aria-hidden="true" />
                      ) : (
                        <Scissors className="h-6 w-6" aria-hidden="true" />
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-lg font-bold text-[var(--dm-text)]">
                        Cut-out (see-through)
                      </span>
                      <span className="block text-sm text-[var(--dm-text-muted)]">
                        Removes the background completely so you can place it anywhere.
                      </span>
                    </span>
                  </button>

                  {/* 4. Pick a new background photo */}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => bgFileInputRef.current?.click()}
                    className={`w-full text-left p-4 flex items-center gap-3.5 sm:gap-4 min-h-[64px] rounded-2xl border transition-colors ${
                      backgroundMode === 'custom' && hasCustomBackground
                        ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                        : 'border-[var(--dm-border)] bg-[var(--dm-surface)] hover:border-[var(--dm-accent)]'
                    }`}
                  >
                    <span
                      className={`h-11 w-11 sm:h-12 sm:w-12 rounded-xl flex items-center justify-center shrink-0 ${
                        backgroundMode === 'custom' && hasCustomBackground
                          ? 'bg-[var(--dm-accent)] text-white'
                          : 'bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)]'
                      }`}
                    >
                      <ImageIcon className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-lg font-bold text-[var(--dm-text)]">
                        Pick a new background photo
                      </span>
                      <span className="block text-sm text-[var(--dm-text-muted)]">
                        Choose another picture from your device to place behind the subject.
                      </span>
                    </span>
                  </button>
                </div>

                {backgroundMode !== 'none' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onSelectBackgroundMode('none')}
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors"
                  >
                    Keep original background
                  </button>
                )}
              </div>
            )}

            {tool === 'remove' && (
              <div className="space-y-4">
                <div className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
                  <div className="space-y-2">
                    <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                      Mark what you want gone
                    </h2>
                    <p className="text-base text-[var(--dm-text)] leading-relaxed font-medium">
                      Rub your finger over the person or thing you want gone, then tap
                      Erase.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="remove-brush-size"
                        className="text-base font-semibold text-[var(--dm-text)]"
                      >
                        Brush size
                      </label>
                      <span className="text-sm font-semibold text-[var(--dm-text-muted)]">
                        {eraseBrushRadius < 0.04
                          ? 'Small'
                          : eraseBrushRadius < 0.08
                            ? 'Medium'
                            : 'Large'}
                      </span>
                    </div>
                    <input
                      id="remove-brush-size"
                      type="range"
                      min={0.02}
                      max={0.12}
                      step={0.005}
                      value={eraseBrushRadius}
                      onChange={(e) => onChangeEraseBrushRadius(Number(e.target.value))}
                      className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={!canUndoEraseStroke || isBusy}
                      onClick={onUndoEraseStroke}
                      className="min-h-[48px] px-4 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45"
                    >
                      Undo mark
                    </button>
                    <button
                      type="button"
                      disabled={eraseStrokes.length === 0 || isBusy}
                      onClick={onClearEraseStrokes}
                      className="min-h-[48px] px-4 py-2.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-45"
                    >
                      Clear marks
                    </button>
                  </div>

                  <div className="space-y-3 pt-2 border-t border-[var(--dm-border)]">
                    <button
                      type="button"
                      disabled={eraseStrokes.length === 0 || isBusy}
                      onClick={onRunQuickErase}
                      className="w-full inline-flex items-center justify-center gap-2.5 min-h-[58px] px-5 py-3.5 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-45 transition-colors"
                    >
                      <Eraser className="h-5 w-5" aria-hidden="true" />
                      <span>Quick Erase</span>
                    </button>
                    <p className="text-sm text-[var(--dm-text-subtle)] leading-snug">
                      Works right away on your device — great for wires, spots, bins, and
                      simple backgrounds.
                    </p>

                    <button
                      type="button"
                      disabled={eraseStrokes.length === 0 || isBusy}
                      onClick={onRunMagicErase}
                      className="w-full inline-flex items-center justify-center gap-2.5 min-h-[54px] px-5 py-3 rounded-2xl border border-[var(--dm-accent)] bg-[var(--dm-accent-tint)] text-[var(--dm-accent-ink)] text-base font-bold hover:bg-[var(--dm-accent-soft)] disabled:opacity-45 transition-colors"
                    >
                      <Wand2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span>Magic Erase (for tricky backgrounds)</span>
                    </button>
                  </div>

                  {removeNotice && (
                    <div
                      role="status"
                      data-testid="remove-notice"
                      className="rounded-xl border border-[#E7CFA0] dark:border-[#6A5121] bg-[#FDF6E7] dark:bg-[#2F2512] px-4 py-3 text-base text-[#5C3F0D] dark:text-[#F6DCA2] leading-snug"
                    >
                      {removeNotice}
                    </div>
                  )}
                </div>

                {/* Friendly "Need a real human editor?" help card at bottom of Remove something */}
                <AskHumanEditorCard />
              </div>
            )}

            {tool === 'restore' && (
              <div className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
                <div className="space-y-2">
                  <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                    One-tap old photo rescue
                  </h2>
                  <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
                    Gently cleans up grain, dust, and tiny scratches, brings back faded
                    colours and contrast, and keeps faces looking natural.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onRunRestoreOldPhoto}
                  className="w-full inline-flex items-center justify-center gap-2.5 min-h-[60px] px-6 py-4 rounded-2xl bg-[var(--dm-accent)] text-white text-xl font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50 transition-colors"
                >
                  {hasRestoredPhoto ? (
                    <Check className="h-6 w-6" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-6 w-6" aria-hidden="true" />
                  )}
                  <span>
                    {hasRestoredPhoto ? 'Restore again' : 'Restore this photo'}
                  </span>
                </button>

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
                  className="w-full inline-flex items-center justify-center gap-2.5 min-h-[54px] px-5 py-3 rounded-2xl border border-[var(--dm-border-strong)] bg-[var(--dm-bg)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] select-none transition-colors"
                >
                  <Eye className="h-5 w-5 text-[var(--dm-accent-ink)]" aria-hidden="true" />
                  <span>Before &amp; After (hold to compare)</span>
                </button>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
