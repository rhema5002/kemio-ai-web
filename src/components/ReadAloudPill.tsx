import { Pause, Play, X } from 'lucide-react';

interface ReadAloudPillProps {
  elapsedSeconds: number;
  isPaused: boolean;
  onTogglePause: () => void;
  onClose: () => void;
}

const WAVE_BARS = [
  { height: 'h-2 sm:h-2.5', delay: '0ms' },
  { height: 'h-3.5 sm:h-4', delay: '140ms' },
  { height: 'h-2.5 sm:h-3', delay: '280ms' },
  { height: 'h-3.5 sm:h-4', delay: '190ms' },
  { height: 'h-2 sm:h-2.5', delay: '90ms' },
];

function formatElapsed(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ReadAloudPill({
  elapsedSeconds,
  isPaused,
  onTogglePause,
  onClose,
}: ReadAloudPillProps) {
  return (
    <div
      role="region"
      aria-label="Read-aloud playback controls"
      className="animate-kemio-fade pointer-events-auto flex h-9 min-w-0 max-w-full shrink-0 items-center gap-1.5 overflow-hidden rounded-full border border-[var(--border)] bg-[var(--sidebar)]/95 px-1.5 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.34)] backdrop-blur-md sm:gap-2 sm:px-2"
    >
      <button
        type="button"
        onClick={onTogglePause}
        className="inline-flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--border)] sm:h-7 sm:w-7"
        aria-label={isPaused ? 'Resume read-aloud playback' : 'Pause read-aloud playback'}
        title={isPaused ? 'Play' : 'Pause'}
      >
        {isPaused ? (
          <Play className="h-3 w-3 translate-x-[0.5px] fill-current sm:h-3.5 sm:w-3.5" />
        ) : (
          <Pause className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
        )}
      </button>

      <span
        className="min-w-[32px] shrink-0 text-center font-mono text-[11px] font-medium tabular-nums text-[var(--text)] sm:min-w-[38px] sm:text-xs"
        aria-live="off"
      >
        {formatElapsed(elapsedSeconds)}
      </span>

      <div
        aria-hidden="true"
        className="hidden h-4 shrink-0 items-center gap-[2px] min-[340px]:flex sm:h-5 sm:gap-[2.5px]"
      >
        {WAVE_BARS.map((bar, idx) => (
          <span
            key={idx}
            className={`w-[2px] rounded-full transition-all duration-200 sm:w-[2.5px] ${
              isPaused
                ? 'h-1 bg-[var(--dim)]'
                : `${bar.height} animate-kemio-bar bg-[var(--accent-icon)]`
            }`}
            style={isPaused ? undefined : { animationDelay: bar.delay }}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={onClose}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] sm:h-6.5 sm:w-6.5"
        aria-label="Stop and close read-aloud player"
        title="Stop"
      >
        <X className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
      </button>
    </div>
  );
}
