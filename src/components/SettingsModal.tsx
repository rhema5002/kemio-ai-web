import { useEffect, useState } from 'react';
import { LogOut, X } from 'lucide-react';
import { VOICE_PRESETS } from '../lib/speech';
import type {
  GoogleUserProfile,
  KemioAppearance,
  KemioSettings,
  KemioTone,
  KemioVoicePreset,
} from '../types/kemio';
import { GoogleAvatar, GoogleGIcon } from './GoogleMarks';

interface SettingsModalProps {
  open: boolean;
  settings: KemioSettings;
  onChange: (next: KemioSettings) => void;
  onClose: () => void;
  googleProfile: GoogleUserProfile | null;
  isGoogleBusy: boolean;
  googleNotice: string | null;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
}

const APPEARANCE_OPTIONS: Array<{ value: KemioAppearance; label: string }> = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' },
];

const TONE_OPTIONS: Array<{ value: KemioTone; label: string }> = [
  { value: 'natural', label: 'Natural' },
  { value: 'concise', label: 'Concise' },
  { value: 'detailed', label: 'Detailed' },
  { value: 'friendly', label: 'Friendly' },
];

function normalizeToneValue(raw: unknown): KemioTone {
  const lower = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (lower === 'concise' || lower === 'detailed' || lower === 'friendly') return lower;
  return 'natural';
}

function formatSpeed(rate: number): string {
  const rounded = Math.round(rate * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toString()}x`;
}

export function SettingsModal({
  open,
  settings,
  onChange,
  onClose,
  googleProfile,
  isGoogleBusy,
  googleNotice,
  onGoogleSignIn,
  onGoogleSignOut,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<KemioSettings>(settings);

  useEffect(() => {
    if (open) {
      setDraft({
        ...settings,
        appearance: settings.appearance ?? 'dark',
        notifyWhenDone: settings.notifyWhenDone ?? false,
        userName: settings.userName ?? '',
        tone: normalizeToneValue(settings.tone),
        customInstructions: settings.customInstructions ?? '',
        voicePreset: settings.voicePreset ?? 'natural',
        streamResponses: settings.streamResponses ?? true,
        autoSpeakReplies: settings.autoSpeakReplies ?? false,
      });
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open || !googleProfile) return;
    const suggested = (googleProfile.givenName || googleProfile.name.split(/\s+/)[0] || '').trim();
    if (!suggested) return;
    setDraft((prev) =>
      prev.userName?.trim() ? prev : { ...prev, userName: suggested }
    );
  }, [open, googleProfile]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const update = <K extends keyof KemioSettings>(key: K, value: KemioSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    if (
      draft.notifyWhenDone &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      void Notification.requestPermission().catch(() => undefined);
    }

    onChange({
      ...draft,
      theme:
        draft.appearance === 'light'
          ? 'light'
          : draft.appearance === 'system'
            ? typeof window !== 'undefined' &&
              window.matchMedia('(prefers-color-scheme: dark)').matches
              ? 'dark'
              : 'light'
            : 'dark',
    });
    onClose();
  };

  const speedLabel = formatSpeed(draft.speechRate);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kemio-settings-title"
    >
      <button
        type="button"
        onClick={onClose}
        className="animate-kemio-fade fixed inset-0 bg-[var(--scrim)] backdrop-blur-xs"
        aria-label="Close settings"
      />

      <div className="animate-kemio-sheet relative z-10 flex max-h-[90dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-2xl border border-[var(--menu-border)]/70 bg-[var(--sidebar)] text-[var(--text)] shadow-[0_24px_60px_rgba(0,0,0,0.65)] sm:rounded-2xl">
        {/* Header: Title + top-right x close button */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <h2
            id="kemio-settings-title"
            className="font-display text-base font-semibold tracking-tight text-[var(--text)]"
          >
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clean consumer-ready fields (top to bottom) */}
        <div className="kemio-scroll flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {/* 0. Optional Google Account Card */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
            {googleProfile ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <GoogleAvatar profile={googleProfile} size={36} />
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-[var(--dim)]">
                      Signed in as
                    </p>
                    <p className="truncate text-[13.5px] font-semibold text-[var(--text)]">
                      {googleProfile.name}
                    </p>
                    {googleProfile.email && (
                      <p className="truncate text-xs text-[var(--muted)]">
                        {googleProfile.email}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--sidebar)] px-2.5 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign out</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium text-[var(--text)]">
                      Guest session
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--muted)]">
                      Optional — sign in to personalize your name and avatar.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onGoogleSignIn}
                    disabled={isGoogleBusy}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--sidebar)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)] disabled:opacity-50"
                  >
                    <GoogleGIcon className="h-3.5 w-3.5 shrink-0" />
                    <span>{isGoogleBusy ? 'Connecting…' : 'Continue with Google'}</span>
                  </button>
                </div>
                {googleNotice && (
                  <p role="status" className="text-[11px] leading-relaxed text-[var(--muted)]">
                    {googleNotice}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 1. Appearance */}
          <div className="space-y-1.5">
            <label
              htmlFor="kemio-setting-appearance"
              className="block text-[13px] font-medium text-[var(--text)]"
            >
              Appearance
            </label>
            <select
              id="kemio-setting-appearance"
              value={draft.appearance ?? 'dark'}
              onChange={(e) => update('appearance', e.target.value as KemioAppearance)}
              className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] focus:border-[var(--menu-border)] focus:outline-none"
            >
              {APPEARANCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Notify me when done */}
          <label className="flex cursor-pointer items-center gap-2.5 py-0.5 select-none">
            <input
              type="checkbox"
              checked={Boolean(draft.notifyWhenDone)}
              onChange={(e) => update('notifyWhenDone', e.target.checked)}
              className="h-4 w-4 rounded border-[var(--border)] bg-[var(--bg)] accent-[var(--btn-primary-bg)]"
            />
            <span className="text-[13px] text-[var(--text)]">Notify me when done</span>
          </label>

          {/* 3. Your name */}
          <div className="space-y-1.5">
            <label
              htmlFor="kemio-setting-name"
              className="block text-[13px] font-medium text-[var(--text)]"
            >
              Your name
            </label>
            <input
              id="kemio-setting-name"
              type="text"
              value={draft.userName ?? ''}
              onChange={(e) => update('userName', e.target.value)}
              placeholder="e.g. Friend"
              className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--menu-border)] focus:outline-none"
            />
          </div>

          {/* 4. Tone */}
          <div className="space-y-1.5">
            <label
              htmlFor="kemio-setting-tone"
              className="block text-[13px] font-medium text-[var(--text)]"
            >
              Tone
            </label>
            <select
              id="kemio-setting-tone"
              value={normalizeToneValue(draft.tone)}
              onChange={(e) => update('tone', e.target.value as KemioTone)}
              className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] focus:border-[var(--menu-border)] focus:outline-none"
            >
              {TONE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* 5. Custom instructions */}
          <div className="space-y-1.5">
            <label
              htmlFor="kemio-setting-instructions"
              className="block text-[13px] font-medium text-[var(--text)]"
            >
              Custom instructions
            </label>
            <textarea
              id="kemio-setting-instructions"
              rows={3}
              value={draft.customInstructions ?? ''}
              onChange={(e) => update('customInstructions', e.target.value)}
              placeholder="How should Kemio respond?"
              className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm leading-relaxed text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--menu-border)] focus:outline-none"
            />
          </div>

          {/* 6. Voice (curated Kemio presets) */}
          <div className="space-y-1.5">
            <label
              htmlFor="kemio-setting-voice"
              className="block text-[13px] font-medium text-[var(--text)]"
            >
              Voice
            </label>
            <select
              id="kemio-setting-voice"
              value={draft.voicePreset ?? 'natural'}
              onChange={(e) => update('voicePreset', e.target.value as KemioVoicePreset)}
              className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] focus:border-[var(--menu-border)] focus:outline-none"
            >
              {VOICE_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          {/* 7. Speech speed */}
          <div className="space-y-2">
            <label
              htmlFor="kemio-setting-speed"
              className="block text-[13px] font-medium text-[var(--text)] tabular-nums"
            >
              Speech speed: {speedLabel}
            </label>
            <input
              id="kemio-setting-speed"
              type="range"
              min={0.75}
              max={1.5}
              step={0.05}
              value={draft.speechRate}
              onChange={(e) => update('speechRate', Number(e.target.value))}
              className="w-full accent-[var(--btn-primary-bg)]"
            />
          </div>

          {/* 8. Stream responses */}
          <label className="flex cursor-pointer items-center gap-2.5 py-0.5 select-none">
            <input
              type="checkbox"
              checked={draft.streamResponses ?? true}
              onChange={(e) => update('streamResponses', e.target.checked)}
              className="h-4 w-4 rounded border-[var(--border)] bg-[var(--bg)] accent-[var(--btn-primary-bg)]"
            />
            <span className="text-[13px] text-[var(--text)]">Stream responses</span>
          </label>

          {/* 9. Auto-speak replies */}
          <label className="flex cursor-pointer items-center gap-2.5 py-0.5 select-none">
            <input
              type="checkbox"
              checked={Boolean(draft.autoSpeakReplies)}
              onChange={(e) => update('autoSpeakReplies', e.target.checked)}
              className="h-4 w-4 rounded border-[var(--border)] bg-[var(--bg)] accent-[var(--btn-primary-bg)]"
            />
            <span className="text-[13px] text-[var(--text)]">Auto-speak replies</span>
          </label>
        </div>

        {/* Footer pinned at bottom right: Cancel and Save */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--sidebar)] px-5 py-3.5 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-1.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="min-h-[38px] rounded-xl bg-[var(--btn-primary-bg)] px-4 py-1.5 text-[13px] font-medium text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)]"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
