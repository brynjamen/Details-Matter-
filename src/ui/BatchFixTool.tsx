import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Images,
  Sparkles,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  processSingleBatchFile,
  type BatchResultItem,
} from '../engine/batchAndExport';
import { PhotoSavedCelebration, RainbowTopStrip } from './CommunitySignpost';

interface BatchFixToolProps {
  onBack: () => void;
}

export const BatchFixTool: React.FC<BatchFixToolProps> = ({ onBack }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [applyAutoEnhance, setApplyAutoEnhance] = useState(true);
  const [resizeForPhoneSharing, setResizeForPhoneSharing] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressIndex, setProgressIndex] = useState(0);
  const [results, setResults] = useState<BatchResultItem[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      for (const item of results) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, [results]);

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    const imageFiles = list.filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)
    );
    if (imageFiles.length > 0) {
      setSelectedFiles((prev) => [...prev, ...imageFiles]);
      setResults([]);
      setStatusMessage(
        `${imageFiles.length} ${imageFiles.length === 1 ? 'photo' : 'photos'} ready to fix.`
      );
    }
    e.target.value = '';
  };

  const handleRemoveFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== index));
    setResults([]);
  };

  const handleRunBatch = async () => {
    if (selectedFiles.length === 0) return;
    if (!applyAutoEnhance && !resizeForPhoneSharing) {
      setStatusMessage('Please tick at least one fix before starting.');
      return;
    }

    setIsProcessing(true);
    setProgressIndex(0);
    setStatusMessage(null);
    for (const prevItem of results) {
      URL.revokeObjectURL(prevItem.previewUrl);
    }
    setResults([]);

    const finished: BatchResultItem[] = [];
    try {
      for (let i = 0; i < selectedFiles.length; i++) {
        setProgressIndex(i + 1);
        const item = await processSingleBatchFile(selectedFiles[i], {
          applyAutoEnhance,
          resizeForPhoneSharing,
        });
        finished.push(item);
      }
      setResults(finished);
      setStatusMessage(
        `Finished fixing ${finished.length} ${
          finished.length === 1 ? 'photo' : 'photos'
        }! Camera details were cleaned off automatically.`
      );
    } catch {
      setStatusMessage(
        'One of those files could not be opened as a photo. Please try again with standard picture files.'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const triggerDownload = (item: BatchResultItem) => {
    const url = URL.createObjectURL(item.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.outputName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleSaveAll = () => {
    results.forEach((item, index) => {
      setTimeout(() => triggerDownload(item), index * 220);
    });
    setSavedNotice(
      `Saving ${results.length} finished ${
        results.length === 1 ? 'photo' : 'photos'
      } to your Downloads or Photos folder.`
    );
  };

  return (
    <div
      className="min-h-screen bg-[var(--dm-bg)] text-[var(--dm-text)] flex flex-col"
      data-testid="focused-screen-batch"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*"
        onChange={handleFilesSelected}
        className="hidden"
        data-testid="batch-file-input"
        aria-label="Choose multiple photos from your device"
      />

      <header className="w-full border-b border-[var(--dm-border)] bg-[var(--dm-bg)] sticky top-0 z-30">
        <RainbowTopStrip />
        <div className="max-w-5xl mx-auto px-3.5 sm:px-8 h-14 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4">
          <button
            type="button"
            disabled={isProcessing}
            onClick={onBack}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[44px] px-3 sm:px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm sm:text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
            <span>Back</span>
          </button>

          <h1 className="font-serif text-base sm:text-2xl font-semibold text-[var(--dm-text)] truncate min-w-0 text-right">
            Fix multiple photos at once
          </h1>
        </div>
      </header>

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 sm:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
        {statusMessage && (
          <div
            role="status"
            aria-live="polite"
            data-testid="batch-status"
            className="rounded-2xl border border-[var(--dm-accent-border)] bg-[var(--dm-accent-soft)] px-4 sm:px-5 py-3.5 text-base font-semibold text-[var(--dm-accent-ink)]"
          >
            {statusMessage}
          </div>
        )}

        {savedNotice && <PhotoSavedCelebration message={savedNotice} />}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
          {/* Step 1: Pick photos */}
          <section className="lg:col-span-6 rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
            <div className="space-y-1.5">
              <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                1. Pick your photos
              </h2>
              <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
                Choose as many photos as you like. Everything is fixed privately on
                your own device.
              </p>
            </div>

            <button
              type="button"
              disabled={isProcessing}
              onClick={() => fileInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-3 min-h-[56px] px-6 py-4 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-50 transition-colors"
            >
              <Images className="h-6 w-6" aria-hidden="true" />
              <span>
                {selectedFiles.length > 0 ? 'Add more photos' : 'Choose photos'}
              </span>
            </button>

            {selectedFiles.length > 0 && (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between">
                  <p className="text-base font-semibold text-[var(--dm-text)]">
                    Selected ({selectedFiles.length})
                  </p>
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      setSelectedFiles([]);
                      setResults([]);
                      setStatusMessage(null);
                      setSavedNotice(null);
                    }}
                    className="text-sm font-semibold text-[var(--dm-text-subtle)] underline underline-offset-4 hover:text-[var(--dm-text)]"
                  >
                    Clear list
                  </button>
                </div>

                <ul className="divide-y divide-[var(--dm-border)] rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-bg)] max-h-[260px] overflow-y-auto">
                  {selectedFiles.map((file, idx) => (
                    <li
                      key={`${file.name}-${file.size}-${idx}`}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <span className="text-base font-medium text-[var(--dm-text)] truncate min-w-0">
                        {file.name}
                      </span>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleRemoveFile(idx)}
                        className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-lg border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm font-semibold text-[var(--dm-text-muted)] hover:bg-[var(--dm-surface-hover)] shrink-0"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Step 2: Pick fixes & run */}
          <section className="lg:col-span-6 rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5">
            <div className="space-y-1.5">
              <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                2. Choose what to apply
              </h2>
              <p className="text-base text-[var(--dm-text-muted)] leading-relaxed">
                Pick one or both everyday fixes below. Nothing is cropped or lost.
              </p>
            </div>

            <div className="space-y-3">
              <label
                className={`flex items-start gap-3.5 sm:gap-4 p-4 rounded-2xl border cursor-pointer transition-colors min-h-[72px] ${
                  applyAutoEnhance
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)] hover:border-[var(--dm-accent)]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={applyAutoEnhance}
                  disabled={isProcessing}
                  onChange={(e) => setApplyAutoEnhance(e.target.checked)}
                  className="mt-1 h-5 w-5 accent-[var(--dm-accent)] shrink-0"
                />
                <span className="flex-1 min-w-0 space-y-0.5">
                  <span className="flex items-center gap-2 text-lg font-bold text-[var(--dm-text)]">
                    <Sparkles className="h-5 w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
                    <span>Make it look better</span>
                  </span>
                  <span className="block text-base text-[var(--dm-text-muted)]">
                    Gently brightens dark snapshots and balances natural colours.
                  </span>
                </span>
              </label>

              <label
                className={`flex items-start gap-3.5 sm:gap-4 p-4 rounded-2xl border cursor-pointer transition-colors min-h-[72px] ${
                  resizeForPhoneSharing
                    ? 'border-[var(--dm-accent)] bg-[var(--dm-accent-tint)]'
                    : 'border-[var(--dm-border)] bg-[var(--dm-surface)] hover:border-[var(--dm-accent)]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={resizeForPhoneSharing}
                  disabled={isProcessing}
                  onChange={(e) => setResizeForPhoneSharing(e.target.checked)}
                  className="mt-1 h-5 w-5 accent-[var(--dm-accent)] shrink-0"
                />
                <span className="flex-1 min-w-0 space-y-0.5">
                  <span className="flex items-center gap-2 text-lg font-bold text-[var(--dm-text)]">
                    <Smartphone className="h-5 w-5 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
                    <span>Phone &amp; WhatsApp size</span>
                  </span>
                  <span className="block text-base text-[var(--dm-text-muted)]">
                    Saves a crisp, fast-to-send size that shares smoothly with family.
                  </span>
                </span>
              </label>
            </div>

            {isProcessing && selectedFiles.length > 0 && (
              <div className="space-y-1.5" role="status">
                <div className="h-2.5 w-full rounded-full bg-[var(--dm-border)] overflow-hidden">
                  <div
                    className="h-full dm-rainbow-bar transition-all duration-300"
                    style={{
                      width: `${Math.max(10, Math.round((progressIndex / selectedFiles.length) * 100))}%`,
                    }}
                  />
                </div>
                <p className="text-sm font-medium text-[var(--dm-text-muted)] tabular-nums">
                  Working on photo {progressIndex} of {selectedFiles.length}…
                </p>
              </div>
            )}

            <button
              type="button"
              disabled={selectedFiles.length === 0 || isProcessing}
              onClick={handleRunBatch}
              data-testid="batch-run-btn"
              className="w-full inline-flex items-center justify-center gap-2.5 min-h-[58px] px-6 py-4 rounded-2xl bg-[var(--dm-accent)] text-white text-xl font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] disabled:opacity-45 transition-colors"
            >
              <Check className="h-6 w-6" aria-hidden="true" />
              <span>
                {isProcessing
                  ? `Fixing photo ${progressIndex} of ${selectedFiles.length}…`
                  : 'Fix all photos'}
              </span>
            </button>
          </section>
        </div>

        {/* Step 3: Finished photos ready to save */}
        {results.length > 0 && (
          <section
            data-testid="batch-results"
            className="rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-serif text-2xl font-semibold text-[var(--dm-text)]">
                  3. Save your finished photos
                </h2>
                <p className="text-base text-[var(--dm-text-muted)]">
                  All {results.length} {results.length === 1 ? 'photo is' : 'photos are'}{' '}
                  ready. Save them all together or one at a time.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveAll}
                className="inline-flex items-center justify-center gap-2.5 min-h-[52px] px-6 py-3 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold shadow-sm hover:bg-[var(--dm-accent-hover)] transition-colors whitespace-nowrap"
              >
                <Download className="h-5 w-5" aria-hidden="true" />
                <span>Save all photos</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {results.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-bg)] overflow-hidden flex flex-col"
                >
                  <div className="aspect-[4/3] bg-[var(--dm-stage)] flex items-center justify-center overflow-hidden">
                    <img
                      src={item.previewUrl}
                      alt={item.originalName}
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="p-4 flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-[var(--dm-text)] truncate min-w-0">
                      {item.outputName}
                    </span>
                    <button
                      type="button"
                      onClick={() => triggerDownload(item)}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl border border-[var(--dm-accent)] bg-[var(--dm-surface)] text-sm font-bold text-[var(--dm-accent-ink)] hover:bg-[var(--dm-accent-soft)] shrink-0"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
