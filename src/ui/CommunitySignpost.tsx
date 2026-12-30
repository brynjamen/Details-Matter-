import React from 'react';
import { CheckCircle2, ExternalLink, HeartHandshake, Users } from 'lucide-react';

export const FACEBOOK_GROUP_URL = 'https://www.facebook.com/share/g/19AhZW84AX/';

export const RainbowTopStrip: React.FC = () => (
  <div
    className="w-full h-1 dm-rainbow-bar shrink-0"
    aria-hidden="true"
    data-testid="rainbow-top-strip"
  />
);

export const BrandWordmark: React.FC<{
  asButton?: boolean;
  onClick?: () => void;
}> = ({ asButton, onClick }) => {
  const inner = (
    <span className="inline-flex flex-col items-start shrink-0">
      <span className="font-serif text-lg sm:text-2xl font-semibold tracking-tight text-[var(--dm-text)] whitespace-nowrap leading-none">
        Details Matter
      </span>
      <span
        className="mt-1 h-[3px] w-full rounded-full dm-rainbow-bar"
        aria-hidden="true"
      />
    </span>
  );

  if (asButton && onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center min-h-[44px] py-1 text-left shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
        aria-label="Details Matter — return to home screen"
      >
        {inner}
      </button>
    );
  }

  return <div className="inline-flex items-center py-1 shrink-0">{inner}</div>;
};

export const WelcomeCommunityCard: React.FC = () => (
  <section
    data-testid="welcome-community-card"
    className="rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface)] p-4 sm:p-5 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
  >
    <div className="flex items-start gap-3 min-w-0">
      <span className="h-10 w-10 rounded-xl bg-[var(--dm-accent-soft)] text-[var(--dm-accent-ink)] flex items-center justify-center shrink-0 mt-0.5">
        <Users className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm sm:text-base font-bold text-[var(--dm-text)] leading-snug">
          From the community behind FREE!! Photoshop Edits &amp; Requests (139k+ members)
        </p>
        <p className="text-sm text-[var(--dm-text-muted)] leading-snug">
          You imagine. We edit. Everyone wins.
        </p>
      </div>
    </div>

    <a
      href={FACEBOOK_GROUP_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[var(--dm-accent)] bg-[var(--dm-accent-tint)] text-sm sm:text-base font-bold text-[var(--dm-accent-ink)] hover:bg-[var(--dm-accent-soft)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
    >
      <span>Visit Facebook group</span>
      <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
    </a>
  </section>
);

export const AskHumanEditorCard: React.FC<{ compact?: boolean }> = ({ compact }) => (
  <aside
    data-testid="ask-human-editor-card"
    className={`rounded-2xl border border-[var(--dm-border)] bg-[var(--dm-surface-muted)] ${
      compact ? 'p-3.5 space-y-2.5' : 'p-4 sm:p-5 space-y-3'
    }`}
  >
    <div className="flex items-start gap-2.5">
      <HeartHandshake
        className="h-5 w-5 text-[var(--dm-accent-ink)] shrink-0 mt-0.5"
        aria-hidden="true"
      />
      <div className="space-y-1 min-w-0">
        <p className="text-sm sm:text-base font-bold text-[var(--dm-text)]">
          Need a real human editor?
        </p>
        <p className="text-sm text-[var(--dm-text-muted)] leading-snug">
          Tricky edit? Don&apos;t let AI ruin a special photo—ask our friendly human
          editors for free.
        </p>
      </div>
    </div>

    <a
      href={FACEBOOK_GROUP_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm font-bold text-[var(--dm-text)] hover:border-[var(--dm-accent)] hover:bg-[var(--dm-accent-tint)] transition-colors whitespace-nowrap"
    >
      <span>Ask our Facebook group</span>
      <ExternalLink className="h-4 w-4 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
    </a>
  </aside>
);

export const PhotoSavedCelebration: React.FC<{ message: string }> = ({ message }) => (
  <div
    role="status"
    data-testid="saved-confirmation"
    className="rounded-2xl border border-[var(--dm-accent-border)] bg-[var(--dm-accent-soft)] overflow-hidden"
  >
    <div className="h-1.5 w-full dm-rainbow-bar" aria-hidden="true" />
    <div className="px-4 py-3.5 space-y-2 text-left">
      <div className="flex items-start gap-2.5">
        <CheckCircle2
          className="h-5 w-5 text-[var(--dm-accent-ink)] shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-0.5 min-w-0">
          <p className="text-base font-bold text-[var(--dm-accent-ink)] leading-snug">
            Photo Saved!
          </p>
          <p className="text-sm font-medium text-[var(--dm-text)] leading-snug">
            {message}
          </p>
        </div>
      </div>
      <p className="text-sm text-[var(--dm-text-muted)] leading-snug pl-7">
        Happy with your edit, or want a human pro to take it further?{' '}
        <a
          href={FACEBOOK_GROUP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-bold text-[var(--dm-accent-ink)] underline underline-offset-4 hover:opacity-85 inline-flex items-center gap-1"
        >
          <span>Visit our Facebook group</span>
          <ExternalLink className="h-3.5 w-3.5 inline shrink-0" aria-hidden="true" />
        </a>
        .
      </p>
    </div>
  </div>
);
