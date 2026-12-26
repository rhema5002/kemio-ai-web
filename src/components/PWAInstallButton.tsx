import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, PlusSquare, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onAction?: () => void;
}

export function PWAInstallButton({ onAction }: PWAInstallButtonProps) {
  const { canPrompt, showIosGuide, isInstalled, isInstalling, promptInstall } = usePWAInstall();
  const [iosModalOpen, setIosModalOpen] = useState(false);

  useEffect(() => {
    if (!iosModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIosModalOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [iosModalOpen]);

  if (isInstalled || (!canPrompt && !showIosGuide)) {
    return null;
  }

  const handleClick = async () => {
    if (canPrompt) {
      onAction?.();
      await promptInstall();
      return;
    }
    if (showIosGuide) {
      setIosModalOpen(true);
    }
  };

  const iosModal =
    iosModalOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="animate-kemio-fade fixed inset-0 z-[120] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <button
              type="button"
              onClick={() => setIosModalOpen(false)}
              className="fixed inset-0 bg-[var(--scrim)] backdrop-blur-[2px]"
              aria-label="Close install instructions"
            />
            <div className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--menu-border)] bg-[var(--sidebar)] p-5 text-[var(--text)] shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <h2
                  id="ios-install-title"
                  className="font-display text-base font-semibold text-[var(--text)]"
                >
                  Install Kemio
                </h2>
                <button
                  type="button"
                  onClick={() => setIosModalOpen(false)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
                Add Kemio to your Home Screen for a full-screen app experience.
              </p>
              <ol className="mt-4 space-y-3 text-[13px] text-[var(--text)]">
                <li className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                  <Share className="h-4 w-4 shrink-0 text-[var(--accent-icon)]" />
                  <span>
                    Tap <span className="font-semibold">Share</span> in Safari’s toolbar.
                  </span>
                </li>
                <li className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                  <PlusSquare className="h-4 w-4 shrink-0 text-[var(--accent-icon)]" />
                  <span>
                    Scroll down and tap <span className="font-semibold">Add to Home Screen</span>.
                  </span>
                </li>
              </ol>
              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setIosModalOpen(false)}
                  className="min-h-[38px] rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-medium text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)]"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          void handleClick();
        }}
        disabled={isInstalling}
        className="mb-1 flex min-h-[40px] w-full items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)]/80 px-3 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)] disabled:opacity-50"
      >
        <Download className="h-4 w-4 shrink-0 text-[var(--accent-icon)]" />
        <span className="whitespace-nowrap">
          {isInstalling ? 'Installing…' : 'Install app'}
        </span>
      </button>
      {iosModal}
    </>
  );
}
