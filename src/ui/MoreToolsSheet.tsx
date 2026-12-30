import React, { useState } from 'react';
import { Columns2, Download, X } from 'lucide-react';
import type {
  EditSettings,
  ExportFormat,
  ExportOptions,
  HSLBandKey,
} from '../engine/types';
import { LightShadeCurve } from './LightShadeCurve';

interface MoreToolsSheetProps {
  isOpen: boolean;
  photoName: string;
  settings: EditSettings;
  compareBeforeAfter: boolean;
  isBusy: boolean;
  neverCropOnSave: boolean;
  onToggleNeverCrop: (enabled: boolean) => void;
  onClose: () => void;
  onToggleCompare: (enabled: boolean) => void;
  onUpdateSettingsLive: (updater: (prev: EditSettings) => EditSettings) => void;
  onCommitSettings: (next: EditSettings, feedback?: string) => void;
  onExportPhoto: (options: ExportOptions) => Promise<void>;
}

const COLOUR_GROUPS: { key: HSLBandKey; label: string; swatch: string }[] = [
  { key: 'reds', label: 'Reds', swatch: '#D64545' },
  { key: 'oranges', label: 'Oranges', swatch: '#E07A2E' },
  { key: 'yellows', label: 'Yellows', swatch: '#D9A726' },
  { key: 'greens', label: 'Greens', swatch: '#2E7D54' },
  { key: 'blues', label: 'Blues', swatch: '#2B6CB0' },
  { key: 'purples', label: 'Purples', swatch: '#7B4FA3' },
];

interface WarmSliderProps {
  id: string;
  label: string;
  helper: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (val: number) => string;
  onChange: (val: number) => void;
  onCommit: (val: number) => void;
  onReset: () => void;
}

const WarmSlider: React.FC<WarmSliderProps> = ({
  id,
  label,
  helper,
  value,
  min,
  max,
  step = 1,
  format,
  onChange,
  onCommit,
  onReset,
}) => {
  const isModified = Math.abs(value) > 0.001;
  const display = format ? format(value) : `${value > 0 && min < 0 ? '+' : ''}${value}`;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-base font-semibold text-[var(--dm-text)]">
          {label}
        </label>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-sm font-semibold tabular-nums text-[var(--dm-text-muted)]">
            {display}
          </span>
          {isModified && (
            <button
              type="button"
              onClick={onReset}
              className="text-sm font-medium text-[var(--dm-accent-ink)] underline underline-offset-2 hover:opacity-80"
            >
              Reset
            </button>
          )}
        </div>
      </div>
      <p className="text-sm text-[var(--dm-text-subtle)] leading-snug">{helper}</p>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
        className="w-full h-9 accent-[var(--dm-accent)] cursor-pointer"
      />
    </div>
  );
};

export const MoreToolsSheet: React.FC<MoreToolsSheetProps> = ({
  isOpen,
  photoName,
  settings,
  compareBeforeAfter,
  isBusy,
  neverCropOnSave,
  onToggleNeverCrop,
  onClose,
  onToggleCompare,
  onUpdateSettingsLive,
  onCommitSettings,
  onExportPhoto,
}) => {
  const [selectedColour, setSelectedColour] = useState<HSLBandKey>('blues');
  const [saveFormat, setSaveFormat] = useState<ExportFormat>('image/jpeg');
  const [saveQuality, setSaveQuality] = useState(94);
  const [isSaving, setIsSaving] = useState(false);

  if (!isOpen) return null;

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onExportPhoto({
        format: saveFormat,
        quality: saveQuality / 100,
        dpi: 300,
        filename: photoName || 'details-matter-photo',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="More tools"
    >
      {/* Backdrop click to dismiss */}
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      {/* Warm calm drawer matching the main screen */}
      <div className="w-full max-w-lg bg-[var(--dm-bg)] text-[var(--dm-text)] h-full shadow-2xl border-l border-[var(--dm-border)] flex flex-col">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[var(--dm-border)] shrink-0">
          <div className="min-w-0">
            <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[var(--dm-text)]">
              More tools
            </h2>
            <p className="text-sm sm:text-base text-[var(--dm-text-subtle)]">
              Extra controls in plain everyday words.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 sm:px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 sm:py-6 space-y-7 sm:space-y-8">
          {/* 1. Compare before & after */}
          <section className="space-y-3 pb-6 border-b border-[var(--dm-border)]">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-[var(--dm-text)]">
                  Compare before &amp; after
                </h3>
                <p className="text-sm sm:text-base text-[var(--dm-text-subtle)]">
                  Slide a curtain across your photo to compare the original with your
                  changes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleCompare(!compareBeforeAfter)}
                className={`inline-flex items-center gap-2 min-h-[46px] px-3.5 sm:px-4 py-2 rounded-xl border text-base font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  compareBeforeAfter
                    ? 'bg-[var(--dm-accent)] text-white border-[var(--dm-accent)]'
                    : 'bg-[var(--dm-surface)] text-[var(--dm-text)] border-[var(--dm-border-strong)] hover:bg-[var(--dm-surface-hover)]'
                }`}
              >
                <Columns2 className="h-5 w-5" aria-hidden="true" />
                <span>{compareBeforeAfter ? 'Comparing' : 'Compare'}</span>
              </button>
            </div>
          </section>

          {/* 2. Individual colours */}
          <section className="space-y-4 pb-6 border-b border-[var(--dm-border)]">
            <div>
              <h3 className="text-lg font-bold text-[var(--dm-text)]">
                Individual colours
              </h3>
              <p className="text-sm sm:text-base text-[var(--dm-text-subtle)]">
                Pick one colour family at a time — like making skies bluer or garden
                leaves greener.
              </p>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {COLOUR_GROUPS.map((group) => (
                <button
                  key={group.key}
                  type="button"
                  onClick={() => setSelectedColour(group.key)}
                  className={`flex flex-col items-center justify-center gap-1.5 min-h-[56px] rounded-xl border text-sm font-semibold transition-colors ${
                    selectedColour === group.key
                      ? 'bg-[var(--dm-accent-soft)] border-[var(--dm-accent)] text-[var(--dm-accent-ink)]'
                      : 'bg-[var(--dm-surface)] border-[var(--dm-border)] text-[var(--dm-text-muted)] hover:border-[var(--dm-accent)]'
                  }`}
                >
                  <span
                    className="h-4 w-4 rounded-full border border-black/15"
                    style={{ backgroundColor: group.swatch }}
                    aria-hidden="true"
                  />
                  <span>{group.label}</span>
                </button>
              ))}
            </div>

            <div className="space-y-4 pt-1">
              <WarmSlider
                id={`more-colour-shift-${selectedColour}`}
                label="Colour shade"
                helper="Gently shift this colour warmer or cooler."
                value={settings.hsl[selectedColour].hue}
                min={-30}
                max={30}
                onChange={(v) =>
                  onUpdateSettingsLive((p) => ({
                    ...p,
                    hsl: {
                      ...p.hsl,
                      [selectedColour]: { ...p.hsl[selectedColour], hue: v },
                    },
                  }))
                }
                onCommit={(v) =>
                  onCommitSettings(
                    {
                      ...settings,
                      hsl: {
                        ...settings.hsl,
                        [selectedColour]: { ...settings.hsl[selectedColour], hue: v },
                      },
                    },
                    `Updated ${selectedColour}.`
                  )
                }
                onReset={() =>
                  onCommitSettings(
                    {
                      ...settings,
                      hsl: {
                        ...settings.hsl,
                        [selectedColour]: { ...settings.hsl[selectedColour], hue: 0 },
                      },
                    },
                    `Reset ${selectedColour} shade.`
                  )
                }
              />

              <WarmSlider
                id={`more-colour-rich-${selectedColour}`}
                label="Colour richness"
                helper="Make this colour stand out more or look softer."
                value={settings.hsl[selectedColour].saturation}
                min={-100}
                max={100}
                onChange={(v) =>
                  onUpdateSettingsLive((p) => ({
                    ...p,
                    hsl: {
                      ...p.hsl,
                      [selectedColour]: { ...p.hsl[selectedColour], saturation: v },
                    },
                  }))
                }
                onCommit={(v) =>
                  onCommitSettings(
                    {
                      ...settings,
                      hsl: {
                        ...settings.hsl,
                        [selectedColour]: {
                          ...settings.hsl[selectedColour],
                          saturation: v,
                        },
                      },
                    },
                    `Updated ${selectedColour}.`
                  )
                }
                onReset={() =>
                  onCommitSettings(
                    {
                      ...settings,
                      hsl: {
                        ...settings.hsl,
                        [selectedColour]: {
                          ...settings.hsl[selectedColour],
                          saturation: 0,
                        },
                      },
                    },
                    `Reset ${selectedColour} richness.`
                  )
                }
              />

              <WarmSlider
                id={`more-colour-light-${selectedColour}`}
                label="Colour brightness"
                helper="Make this colour lighter or deeper."
                value={settings.hsl[selectedColour].luminance}
                min={-100}
                max={100}
                onChange={(v) =>
                  onUpdateSettingsLive((p) => ({
                    ...p,
                    hsl: {
                      ...p.hsl,
                      [selectedColour]: { ...p.hsl[selectedColour], luminance: v },
                    },
                  }))
                }
                onCommit={(v) =>
                  onCommitSettings(
                    {
                      ...settings,
                      hsl: {
                        ...settings.hsl,
                        [selectedColour]: {
                          ...settings.hsl[selectedColour],
                          luminance: v,
                        },
                      },
                    },
                    `Updated ${selectedColour}.`
                  )
                }
                onReset={() =>
                  onCommitSettings(
                    {
                      ...settings,
                      hsl: {
                        ...settings.hsl,
                        [selectedColour]: {
                          ...settings.hsl[selectedColour],
                          luminance: 0,
                        },
                      },
                    },
                    `Reset ${selectedColour} brightness.`
                  )
                }
              />
            </div>
          </section>

          {/* 3. Light & shade */}
          <section className="space-y-4 pb-6 border-b border-[var(--dm-border)]">
            <div>
              <h3 className="text-lg font-bold text-[var(--dm-text)]">
                Light &amp; shade
              </h3>
              <p className="text-sm sm:text-base text-[var(--dm-text-subtle)]">
                Fine-tune shadows, middle tones, and bright areas together.
              </p>
            </div>

            <LightShadeCurve
              curves={settings.curves}
              onChange={(curves) =>
                onUpdateSettingsLive((p) => ({ ...p, curves }))
              }
              onCommit={(curves) =>
                onCommitSettings({ ...settings, curves }, 'Adjusted light and shade.')
              }
            />
          </section>

          {/* 4. Detail & smoothness */}
          <section className="space-y-5 pb-6 border-b border-[var(--dm-border)]">
            <div>
              <h3 className="text-lg font-bold text-[var(--dm-text)]">
                Detail &amp; smoothness
              </h3>
              <p className="text-sm sm:text-base text-[var(--dm-text-subtle)]">
                Bring out gentle texture or calm down grainy indoor shots.
              </p>
            </div>

            <WarmSlider
              id="more-crispness"
              label="Crispness"
              helper="Brings out fine detail without creating harsh bright edges."
              value={settings.microClarity}
              min={0}
              max={100}
              format={(v) => `${v}%`}
              onChange={(v) =>
                onUpdateSettingsLive((p) => ({ ...p, microClarity: v }))
              }
              onCommit={(v) =>
                onCommitSettings(
                  { ...settings, microClarity: v },
                  'Updated crispness.'
                )
              }
              onReset={() =>
                onCommitSettings(
                  { ...settings, microClarity: 0 },
                  'Reset crispness.'
                )
              }
            />

            <WarmSlider
              id="more-sharpen"
              label="Edge sharpness"
              helper="Adds a touch of extra focus to softly blurred photos."
              value={settings.sharpen}
              min={0}
              max={100}
              format={(v) => `${v}%`}
              onChange={(v) =>
                onUpdateSettingsLive((p) => ({ ...p, sharpen: v }))
              }
              onCommit={(v) =>
                onCommitSettings(
                  { ...settings, sharpen: v },
                  'Updated edge sharpness.'
                )
              }
              onReset={() =>
                onCommitSettings(
                  { ...settings, sharpen: 0 },
                  'Reset edge sharpness.'
                )
              }
            />

            <WarmSlider
              id="more-denoise"
              label="Reduce graininess"
              helper="Smooths out speckled photos taken indoors or in dim light."
              value={settings.denoise}
              min={0}
              max={100}
              format={(v) => `${v}%`}
              onChange={(v) =>
                onUpdateSettingsLive((p) => ({ ...p, denoise: v }))
              }
              onCommit={(v) =>
                onCommitSettings(
                  { ...settings, denoise: v },
                  'Smoothed low-light speckles.'
                )
              }
              onReset={() =>
                onCommitSettings(
                  { ...settings, denoise: 0 },
                  'Reset speckle smoothing.'
                )
              }
            />

            <WarmSlider
              id="more-print-smoothness"
              label="Print smoothness"
              helper="Adds a gentle paper-like finish so large skies print smoothly."
              value={settings.printGrain}
              min={0}
              max={4}
              step={0.1}
              format={(v) => `${v.toFixed(1)}%`}
              onChange={(v) =>
                onUpdateSettingsLive((p) => ({ ...p, printGrain: v }))
              }
              onCommit={(v) =>
                onCommitSettings(
                  { ...settings, printGrain: v },
                  'Updated print smoothness.'
                )
              }
              onReset={() =>
                onCommitSettings(
                  { ...settings, printGrain: 0 },
                  'Reset print smoothness.'
                )
              }
            />

            <WarmSlider
              id="more-tint"
              label="Green / Pink balance"
              helper="Fixes greenish fluorescent bulbs or pinkish indoor lighting."
              value={settings.tint}
              min={-100}
              max={100}
              onChange={(v) => onUpdateSettingsLive((p) => ({ ...p, tint: v }))}
              onCommit={(v) =>
                onCommitSettings(
                  { ...settings, tint: v },
                  'Balanced indoor lighting colour.'
                )
              }
              onReset={() =>
                onCommitSettings(
                  { ...settings, tint: 0 },
                  'Reset lighting colour balance.'
                )
              }
            />
          </section>

          {/* 5. Saving options */}
          <section className="space-y-4">
            <div>
              <h3 className="text-lg font-bold text-[var(--dm-text)]">
                Saving options
              </h3>
              <p className="text-sm sm:text-base text-[var(--dm-text-subtle)]">
                Pick how you want your finished photo saved to your device.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {(
                [
                  {
                    id: 'image/jpeg',
                    title: 'Everyday photo (recommended)',
                    desc: 'Works everywhere — easy to email, text, or print.',
                  },
                  {
                    id: 'image/png',
                    title: 'Maximum detail copy',
                    desc: 'Larger file with zero compression for archiving.',
                  },
                  {
                    id: 'image/webp',
                    title: 'Compact sharing copy',
                    desc: 'Smaller file size that still looks crisp on screens.',
                  },
                ] as const
              ).map((choice) => (
                <button
                  key={choice.id}
                  type="button"
                  onClick={() => setSaveFormat(choice.id)}
                  className={`w-full text-left min-h-[56px] px-4 py-3 rounded-xl border transition-colors ${
                    saveFormat === choice.id
                      ? 'bg-[var(--dm-accent-soft)] border-[var(--dm-accent)]'
                      : 'bg-[var(--dm-surface)] border-[var(--dm-border)] hover:border-[var(--dm-accent)]'
                  }`}
                >
                  <span className="block text-base font-bold text-[var(--dm-text)]">
                    {choice.title}
                  </span>
                  <span className="block text-sm text-[var(--dm-text-muted)]">
                    {choice.desc}
                  </span>
                </button>
              ))}
            </div>

            {saveFormat !== 'image/png' && (
              <WarmSlider
                id="more-save-quality"
                label="Picture quality"
                helper="Higher keeps maximum detail; lower saves storage space."
                value={saveQuality}
                min={60}
                max={100}
                format={(v) => `${v}%`}
                onChange={setSaveQuality}
                onCommit={setSaveQuality}
                onReset={() => setSaveQuality(94)}
              />
            )}

            <label className="flex items-start gap-3 p-4 rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] cursor-pointer min-h-[60px]">
              <input
                type="checkbox"
                checked={neverCropOnSave}
                onChange={(e) => onToggleNeverCrop(e.target.checked)}
                className="mt-1 h-5 w-5 accent-[var(--dm-accent)] shrink-0"
              />
              <span className="flex-1">
                <span className="block text-base font-bold text-[var(--dm-text)]">
                  Never crop my photo
                </span>
                <span className="block text-sm text-[var(--dm-text-muted)] leading-snug">
                  Keeps the full picture intact so heads and feet are never cut off when
                  saving for frames or sharing.
                </span>
              </span>
            </label>

            <p className="text-sm text-[var(--dm-text-subtle)] leading-snug">
              Private by default: hidden camera details and location tags are cleaned off
              automatically when you save.
            </p>

            <button
              type="button"
              disabled={isBusy || isSaving}
              onClick={handleSave}
              className="w-full inline-flex items-center justify-center gap-2.5 min-h-[56px] px-6 py-3.5 rounded-2xl bg-[var(--dm-accent)] text-white text-lg font-bold hover:bg-[var(--dm-accent-hover)] disabled:opacity-50 transition-colors"
            >
              <Download className="h-5 w-5" aria-hidden="true" />
              <span>{isSaving ? 'Saving your photo…' : 'Save Photo'}</span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
};
