import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

const THEME_KEY = 'dm-theme-mode';
const TEXT_SIZE_KEY = 'dm-larger-text';

export function useDisplayPreferences() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const saved = window.localStorage.getItem(THEME_KEY);
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    } catch {
      // Ignore storage access errors
    }
    return false;
  });

  const [isLargeText, setIsLargeText] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(TEXT_SIZE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    try {
      window.localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage write errors
    }
  }, [isDark]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dm-large-text', isLargeText);
    try {
      window.localStorage.setItem(TEXT_SIZE_KEY, isLargeText ? 'true' : 'false');
    } catch {
      // Ignore storage write errors
    }
  }, [isLargeText]);

  return {
    isDark,
    isLargeText,
    toggleDark: () => setIsDark((v) => !v),
    toggleLargeText: () => setIsLargeText((v) => !v),
  };
}

interface DisplayPrefsControlsProps {
  isDark: boolean;
  isLargeText: boolean;
  onToggleDark: () => void;
  onToggleLargeText: () => void;
}

export const DisplayPrefsControls: React.FC<DisplayPrefsControlsProps> = ({
  isDark,
  isLargeText,
  onToggleDark,
  onToggleLargeText,
}) => (
  <div className="inline-flex items-center gap-1.5 shrink-0">
    <button
      type="button"
      onClick={onToggleLargeText}
      aria-pressed={isLargeText}
      aria-label={isLargeText ? 'Switch back to standard text size' : 'Make text larger'}
      title={isLargeText ? 'Standard text size' : 'Larger text'}
      data-testid="larger-text-toggle"
      className={`inline-flex items-center justify-center min-h-[42px] min-w-[42px] px-2 rounded-xl border text-sm font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)] ${
        isLargeText
          ? 'bg-[var(--dm-accent)] text-white border-[var(--dm-accent)]'
          : 'bg-[var(--dm-surface)] text-[var(--dm-text)] border-[var(--dm-border-strong)] hover:bg-[var(--dm-surface-hover)]'
      }`}
    >
      Aa
    </button>

    <button
      type="button"
      onClick={onToggleDark}
      aria-pressed={isDark}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Light mode' : 'Dark mode'}
      data-testid="theme-mode-toggle"
      className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dm-accent)]"
    >
      {isDark ? (
        <Sun className="h-[18px] w-[18px] text-[#F7C948]" aria-hidden="true" />
      ) : (
        <Moon className="h-[18px] w-[18px] text-[var(--dm-accent)]" aria-hidden="true" />
      )}
    </button>
  </div>
);
