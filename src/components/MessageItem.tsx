import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  GitBranch,
  Layers,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Reply,
  RotateCcw,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  Wrench,
} from 'lucide-react';
import type { ChatMessage } from '../types/kemio';
import type { CodeArtifact } from '../lib/codeRunner';
import { sanitizeToolCallXml } from '../lib/kemioClient';
import { detectArtifactType } from '../lib/officeArtifacts';
import { RichMessage } from './RichMessage';

function formatMetaLabel(item: unknown): string {
  if (typeof item === 'string') return item.trim();
  if (item && typeof item === 'object') {
    const rec = item as Record<string, unknown>;
    const candidate = rec.title ?? rec.name ?? rec.label ?? rec.tool ?? rec.id;
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

function extractSafeUrl(item: unknown): string | undefined {
  if (!item || typeof item !== 'object') return undefined;
  const rec = item as Record<string, unknown>;
  const raw = rec.url ?? rec.href ?? rec.link;
  if (typeof raw === 'string' && /^https?:\/\//i.test(raw.trim())) {
    return raw.trim();
  }
  return undefined;
}

interface MessageItemProps {
  message: ChatMessage;
  isSpeaking: boolean;
  onToggleSpeak: (message: ChatMessage) => void;
  onRetry?: () => void;
  isStreaming?: boolean;
  isRetrying?: boolean;
  retryDisabled?: boolean;
  onBranch?: (message: ChatMessage) => void;
  onReply?: (message: ChatMessage) => void;
  onEdit?: (message: ChatMessage) => void;
  onOpenArtifact?: (artifact: CodeArtifact) => void;
  promptHint?: string;
  lockedArtifact?: CodeArtifact | null;
  hideVoiceControls?: boolean;
}

export function MessageItem({
  message,
  isSpeaking,
  onToggleSpeak,
  onRetry,
  isStreaming = false,
  isRetrying = false,
  retryDisabled = false,
  onBranch,
  onReply,
  onEdit,
  onOpenArtifact,
  promptHint,
  lockedArtifact,
  hideVoiceControls = false,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [showThinking, setShowThinking] = useState(false);
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const isUser = message.role === 'user';
  const displayContent = isUser ? message.content : sanitizeToolCallXml(message.content);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(displayContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] sm:max-w-[78%]">
          {(message.frameDataUrl || (message.attachments && message.attachments.length > 0)) && (
            <div className="mb-2 flex flex-wrap justify-end gap-2">
              {message.attachments && message.attachments.length > 0 ? (
                message.attachments.map((att) =>
                  att.kind === 'image' && att.dataUrl ? (
                    <img
                      key={att.id}
                      src={att.dataUrl}
                      alt={att.name}
                      referrerPolicy="no-referrer"
                      className="max-h-36 max-w-[180px] rounded-xl border border-[var(--border)] object-cover"
                    />
                  ) : (
                    <span
                      key={att.id}
                      className="inline-flex max-w-[220px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text)]"
                    >
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                      <span className="truncate">{att.name}</span>
                    </span>
                  )
                )
              ) : (
                message.frameDataUrl && (
                  <img
                    src={message.frameDataUrl}
                    alt="Captured frame attached to message"
                    referrerPolicy="no-referrer"
                    className="max-h-40 rounded-xl border border-[var(--border)] object-cover"
                  />
                )
              )}
            </div>
          )}
          <div className="rounded-2xl rounded-tr-sm border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 text-[var(--text)]">
            <RichMessage content={message.content} inverted />
          </div>
          <div className="mt-1 flex items-center justify-end gap-0.5">
            {message.source === 'live' && (
              <span className="mr-1 text-[11px] text-[var(--dim)]">Live</span>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--dim)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              aria-label={copied ? 'Copied message' : 'Copy message'}
              title={copied ? 'Copied' : 'Copy'}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied && <span>Copied</span>}
            </button>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(message)}
                className="inline-flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md px-1.5 py-0.5 text-[var(--dim)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                aria-label="Edit message"
                title="Edit"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="w-full max-w-[96%] sm:max-w-[86%]">
        {message.thinking && (
          <div className="mb-2.5 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <button
              type="button"
              onClick={() => setShowThinking((v) => !v)}
              className="flex w-full min-h-[40px] items-center justify-between px-3.5 py-2 text-left text-xs font-medium text-[var(--muted)] transition-colors hover:text-[var(--text)]"
            >
              <span>Reasoning trace</span>
              {showThinking ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              )}
            </button>
            {showThinking && (
              <div className="border-t border-[var(--border)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--muted)] whitespace-pre-wrap">
                {message.thinking}
              </div>
            )}
          </div>
        )}

        {(() => {
          const isBusy = isStreaming || isRetrying;
          const hasText = displayContent.trim().length > 0;
          const toolsList = Array.isArray(message.tools_used)
            ? message.tools_used.map(formatMetaLabel).filter(Boolean)
            : [];
          const resolvedType = !isUser
            ? detectArtifactType(displayContent, { promptHint, isStreaming: isBusy })
            : null;
          const staleFormatTagRe = /^(?:xlsx|xls|excel|spreadsheet|docx|doc|word|pptx|ppt|powerpoint|access|accdb)$/i;
          const artifactsList = Array.isArray(message.artifacts)
            ? message.artifacts
                .map(formatMetaLabel)
                .filter(Boolean)
                .filter((label) => !(resolvedType && staleFormatTagRe.test(label)))
            : [];
          const sourcesList = Array.isArray(message.sources)
            ? message.sources
                .map((s) => ({
                  label: formatMetaLabel(s) || extractSafeUrl(s) || '',
                  url: extractSafeUrl(s),
                }))
                .filter((s) => s.label.length > 0)
            : [];

          return (
            <>
              <div
                className={
                  isBusy && !hasText
                    ? 'text-sm text-[var(--muted)]'
                    : message.error
                      ? 'rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-red-700 dark:text-red-200'
                      : 'text-[var(--text)]'
                }
              >
                {isBusy && !hasText ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-icon)]" />
                    <span>{message.statusText || 'Thinking…'}</span>
                  </span>
                ) : (
                  <>
                    {isBusy && message.statusText && (
                      <div className="mb-1.5 inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-icon)]" />
                        <span>{message.statusText}</span>
                      </div>
                    )}
                    <RichMessage
                      content={displayContent}
                      isStreaming={isBusy}
                      promptHint={promptHint}
                      lockedArtifact={isBusy ? lockedArtifact : null}
                      onOpenArtifact={
                        onOpenArtifact
                          ? (artifact) =>
                              onOpenArtifact({
                                ...artifact,
                                messageId: message.id,
                              })
                          : undefined
                      }
                    />
                  </>
                )}
                {!isBusy && message.frameNotAccepted && (
                  <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    Note: the router replied to your text only — it did not accept the attached image frame.
                  </p>
                )}
              </div>

              {!isBusy && !message.error && (toolsList.length > 0 || artifactsList.length > 0 || sourcesList.length > 0) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {toolsList.map((label, idx) => (
                    <span
                      key={`tool-${idx}-${label}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]"
                    >
                      <Wrench className="h-3 w-3 shrink-0" />
                      <span>{label}</span>
                    </span>
                  ))}
                  {artifactsList.map((label, idx) => (
                    <span
                      key={`artifact-${idx}-${label}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]"
                    >
                      <Layers className="h-3 w-3 shrink-0" />
                      <span>{label}</span>
                    </span>
                  ))}
                  {sourcesList.map((src, idx) =>
                    src.url ? (
                      <a
                        key={`src-${idx}-${src.url}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)] transition-colors hover:border-[var(--incognito)] hover:text-[var(--text)]"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span className="max-w-[200px] truncate">{src.label}</span>
                      </a>
                    ) : (
                      <span
                        key={`src-${idx}-${src.label}`}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]"
                      >
                        <span className="max-w-[200px] truncate">{src.label}</span>
                      </span>
                    )
                  )}
                </div>
              )}
            </>
          );
        })()}

        {/* Message actions: Copy, Listen, Thumbs up/down, and More menu */}
        {!isStreaming && !isRetrying && (
        <div className="mt-2 flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            aria-label={copied ? 'Copied response' : 'Copy response'}
            title={copied ? 'Copied' : 'Copy'}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          {!message.error && !hideVoiceControls && (
            <button
              type="button"
              onClick={() => onToggleSpeak(message)}
              aria-pressed={isSpeaking}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                isSpeaking
                  ? 'border-[var(--accent-icon)]/60 bg-[var(--surface-2)] text-[var(--text)] ring-1 ring-[var(--accent-icon)]/35'
                  : 'border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
              }`}
              aria-label={isSpeaking ? 'Stop reading aloud' : 'Read response aloud'}
              title={isSpeaking ? 'Stop' : 'Listen'}
            >
              {isSpeaking ? (
                <Square className="h-3 w-3 fill-current" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              <span>{isSpeaking ? 'Stop' : 'Listen'}</span>
            </button>
          )}

          {!message.error && (
            <>
              <button
                type="button"
                onClick={() => setFeedback((f) => (f === 'up' ? null : 'up'))}
                aria-pressed={feedback === 'up'}
                className={`inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg transition-colors ${
                  feedback === 'up'
                    ? 'bg-[var(--surface-2)] text-[var(--text)]'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                }`}
                aria-label="Good response"
                title="Good response"
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setFeedback((f) => (f === 'down' ? null : 'down'))}
                aria-pressed={feedback === 'down'}
                className={`inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg transition-colors ${
                  feedback === 'down'
                    ? 'bg-[var(--surface-2)] text-[var(--text)]'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                }`}
                aria-label="Poor response"
                title="Poor response"
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>

              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  className={`inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg transition-colors ${
                    menuOpen
                      ? 'bg-[var(--surface-2)] text-[var(--text)]'
                      : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                  }`}
                  aria-label="More message actions"
                  title="More actions"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    className="animate-kemio-fade absolute left-0 bottom-full z-30 mb-1.5 w-52 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-xl"
                  >
                    {onBranch && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          onBranch(message);
                        }}
                        className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                      >
                        <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                        <span>Branch in new chat</span>
                      </button>
                    )}

                    {onReply && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          onReply(message);
                        }}
                        className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                      >
                        <Reply className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                        <span>Reply</span>
                      </button>
                    )}

                    {onRetry && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={retryDisabled}
                        onClick={() => {
                          setMenuOpen(false);
                          onRetry();
                        }}
                        className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                        <span>Retry Kemio response</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {message.error && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={retryDisabled}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
