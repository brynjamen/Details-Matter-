import React, { useEffect, useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

declare global {
  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);

    const iosDevice =
      /iPad|iPhone|iPod/.test(navigator.userAgent) && !('MSStream' in window);
    setIsIOS(iosDevice);

    const handleBeforeInstall = (e: BeforeInstallPromptEvent) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsInstalled(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const promptInstall = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    return outcome === 'accepted';
  };

  return {
    canNativeInstall: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    promptInstall,
  };
}

interface PWAInstallButtonProps {
  /** Compact quiet footer link variant keeps the top bar clean and spacious */
  variant?: 'footer-link' | 'button';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'footer-link',
}) => {
  const { canNativeInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (canNativeInstall) {
      await promptInstall();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      {variant === 'footer-link' ? (
        <button
          type="button"
          onClick={handleClick}
          data-testid="install-app-btn"
          className="inline-flex items-center gap-1.5 min-h-[44px] px-2 text-sm sm:text-base font-semibold text-[var(--dm-accent-ink)] underline underline-offset-4 hover:opacity-80 transition-opacity whitespace-nowrap"
        >
          {canNativeInstall ? (
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>Add to Home Screen</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          data-testid="install-app-btn"
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm sm:text-base font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] transition-colors whitespace-nowrap"
        >
          {canNativeInstall ? (
            <Download className="h-4 w-4 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
          ) : (
            <Smartphone className="h-4 w-4 text-[var(--dm-accent-ink)] shrink-0" aria-hidden="true" />
          )}
          <span>Add to Home Screen</span>
        </button>
      )}

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Details Matter to your Home Screen"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl border border-[var(--dm-border)] bg-[var(--dm-bg)] text-[var(--dm-text)] p-5 sm:p-6 space-y-4 shadow-xl text-left">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[var(--dm-text)]">
                Keep Details Matter on your Home Screen
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="inline-flex items-center gap-1 min-h-[44px] px-3 py-1.5 rounded-xl border border-[var(--dm-border-strong)] bg-[var(--dm-surface)] text-sm font-semibold text-[var(--dm-text)] hover:bg-[var(--dm-surface-hover)] shrink-0 whitespace-nowrap"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Close</span>
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-3 text-base text-[var(--dm-text-muted)] list-decimal pl-5 leading-relaxed">
                <li>
                  Tap the <strong className="text-[var(--dm-text)]">Share</strong> button
                  at the bottom of your screen (the square with an upward arrow).
                </li>
                <li>
                  Scroll down and tap{' '}
                  <strong className="text-[var(--dm-text)]">Add to Home Screen</strong>,
                  then tap <strong className="text-[var(--dm-text)]">Add</strong>.
                </li>
              </ol>
            ) : (
              <ol className="space-y-3 text-base text-[var(--dm-text-muted)] list-decimal pl-5 leading-relaxed">
                <li>
                  Open your browser menu (usually three dots or the Share icon near the
                  address bar).
                </li>
                <li>
                  Choose <strong className="text-[var(--dm-text)]">Install app</strong> or{' '}
                  <strong className="text-[var(--dm-text)]">Add to Home Screen</strong> so
                  Details Matter opens just like a phone app.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-[var(--dm-accent)] text-white text-base font-bold hover:bg-[var(--dm-accent-hover)]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[#FDF6E7] dark:bg-[#2F2614] border-b border-[#E7CFA0] dark:border-[#6A5120] px-4 py-2 text-center text-sm sm:text-base font-semibold text-[#5C3F0D] dark:text-[#F6DC9E] flex items-center justify-center gap-2"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>You are offline — your photo editor still works privately on this device.</span>
    </div>
  );
};
