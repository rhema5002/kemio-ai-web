import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Download,
  Link2,
  MoreVertical,
  Pencil,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { Conversation } from '../types/kemio';

interface HeaderShareControlsProps {
  conversation: Conversation;
  isIncognito: boolean;
  onRenameConversation: (id: string, nextTitle: string) => void;
  onDeleteConversation: (id: string) => void;
}

function buildShareUrl(conversationId: string): string {
  if (typeof window === 'undefined') return '';
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#chat=${encodeURIComponent(conversationId)}`;
}

function buildMarkdownTranscript(conversation: Conversation): string {
  const lines: string[] = [`# ${conversation.title}`, ''];
  for (const msg of conversation.messages) {
    const label = msg.role === 'user' ? 'User' : 'Kemio';
    lines.push(`## ${label}`);
    lines.push('');
    lines.push(msg.content);
    lines.push('');
  }
  return lines.join('\n').trim() + '\n';
}

function sanitizeFilename(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'kemio-chat';
}

async function copyText(value: string): Promise<boolean> {
  if (!value) return false;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

interface AnchorPos {
  top: number;
  right: number;
}

function computeAnchor(el: HTMLElement | null): AnchorPos {
  if (!el || typeof window === 'undefined') {
    return { top: 52, right: 12 };
  }
  const rect = el.getBoundingClientRect();
  return {
    top: Math.round(rect.bottom + 8),
    right: Math.max(12, Math.round(window.innerWidth - rect.right)),
  };
}

export function HeaderShareControls({
  conversation,
  isIncognito,
  onRenameConversation,
  onDeleteConversation,
}: HeaderShareControlsProps) {
  const [shareOpen, setShareOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedState, setCopiedState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);

  const [shareAnchor, setShareAnchor] = useState<AnchorPos>({ top: 52, right: 12 });
  const [menuAnchor, setMenuAnchor] = useState<AnchorPos>({ top: 52, right: 12 });

  const shareBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const sharePopoverRef = useRef<HTMLDivElement | null>(null);
  const menuPopoverRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const shareUrl = buildShareUrl(conversation.id);

  const closeOverlays = useCallback(() => {
    setShareOpen(false);
    setMenuOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Reset copied state when switching chats
  useEffect(() => {
    setCopiedState('idle');
    closeOverlays();
  }, [conversation.id, closeOverlays]);

  useEffect(() => {
    if (renameOpen) {
      window.setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 20);
    }
  }, [renameOpen]);

  // Dismiss share/overflow popovers on outside click, Escape, or resize
  useEffect(() => {
    if (!shareOpen && !menuOpen) return;

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (shareOpen) {
        if (sharePopoverRef.current?.contains(target)) return;
        if (shareBtnRef.current?.contains(target)) return;
      }
      if (menuOpen) {
        if (menuPopoverRef.current?.contains(target)) return;
        if (menuBtnRef.current?.contains(target)) return;
      }
      closeOverlays();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeOverlays();
      }
    };

    const onResize = () => closeOverlays();

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);

    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [shareOpen, menuOpen, closeOverlays]);

  // Dismiss modals on Escape
  useEffect(() => {
    if (!renameOpen && !deleteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setRenameOpen(false);
        setDeleteOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [renameOpen, deleteOpen]);

  const handleCopyLink = async () => {
    const ok = await copyText(shareUrl);
    setCopiedState(ok ? 'copied' : 'error');
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedState('idle');
    }, 2200);
  };

  const handleExport = () => {
    setMenuOpen(false);
    const md = buildMarkdownTranscript(conversation);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(conversation.title)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleToggleShare = () => {
    setMenuOpen(false);
    if (!shareOpen) {
      setShareAnchor(computeAnchor(shareBtnRef.current));
    }
    setShareOpen((v) => !v);
  };

  const handleToggleMenu = () => {
    setShareOpen(false);
    if (!menuOpen) {
      setMenuAnchor(computeAnchor(menuBtnRef.current));
    }
    setMenuOpen((v) => !v);
  };

  const handleOpenRename = () => {
    setMenuOpen(false);
    setRenameDraft(conversation.title);
    setRenameOpen(true);
  };

  const handleSubmitRename = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = renameDraft.trim();
    if (cleaned) {
      onRenameConversation(conversation.id, cleaned);
    }
    setRenameOpen(false);
  };

  return (
    <>
      <div className="pointer-events-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        {/* Subtle dark pill Share button */}
        <button
          ref={shareBtnRef}
          type="button"
          onClick={handleToggleShare}
          aria-haspopup="dialog"
          aria-expanded={shareOpen}
          className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] sm:gap-2 sm:px-3.5 ${
            shareOpen
              ? 'border-[var(--menu-border)] bg-[var(--surface-2)] text-[var(--text)]'
              : 'border-[var(--border)] bg-[var(--bg)]/85 text-[var(--text)] backdrop-blur-md hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)]'
          }`}
        >
          <Share2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          <span>Share</span>
        </button>

        {/* Vertical three-dot overflow trigger */}
        <button
          ref={menuBtnRef}
          type="button"
          onClick={handleToggleMenu}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label="Chat actions"
          title="Chat actions"
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] ${
            menuOpen
              ? 'border-[var(--menu-border)] bg-[var(--surface-2)] text-[var(--text)]'
              : 'border-transparent bg-transparent text-[var(--muted)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
          }`}
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </div>

      {/* Compact dark Share popover */}
      {shareOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={sharePopoverRef}
            role="dialog"
            aria-label="Share chat"
            style={{ top: shareAnchor.top, right: shareAnchor.right }}
            className="animate-kemio-fade fixed z-[90] w-[312px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--menu-border)] bg-[var(--sidebar)] p-4 text-[var(--text)] shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-[var(--text)]">
                  Share chat
                </h2>
                <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                  {conversation.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                aria-label="Close share popover"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIncognito ? (
              <p className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-xs leading-relaxed text-[var(--muted)]">
                Incognito chats stay in memory only and aren’t saved to a shareable link.
              </p>
            ) : (
              <>
                <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-1.5">
                  <Link2 className="ml-1.5 h-3.5 w-3.5 shrink-0 text-[var(--dim)]" />
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Share link"
                    className="min-w-0 flex-1 bg-transparent text-xs text-[var(--muted)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      copiedState === 'copied'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-[var(--surface-2)] text-[var(--text)] hover:bg-white/20'
                    }`}
                  >
                    {copiedState === 'copied' ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--dim)]" role="status">
                  {copiedState === 'copied'
                    ? 'Link copied to your clipboard.'
                    : copiedState === 'error'
                      ? 'Unable to copy automatically — select the link above.'
                      : 'Copy this link to open this conversation in this browser.'}
                </p>
              </>
            )}
          </div>,
          document.body
        )}

      {/* Compact dark overflow menu */}
      {menuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuPopoverRef}
            role="menu"
            aria-label="Chat actions"
            style={{ top: menuAnchor.top, right: menuAnchor.right }}
            className="animate-kemio-fade fixed z-[90] w-[184px] rounded-xl border border-[var(--menu-border)] bg-[var(--menu)] p-1.5 text-[var(--text)] shadow-[0_14px_36px_rgba(0,0,0,0.55)]"
          >
            <button
              type="button"
              role="menuitem"
              disabled={isIncognito}
              onClick={() => {
                void handleCopyLink();
                setMenuOpen(false);
              }}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              <span>Copy link</span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={conversation.messages.length === 0}
              onClick={handleExport}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              <span>Export</span>
            </button>

            {!isIncognito && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleOpenRename}
                  className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10"
                >
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                  <span>Rename</span>
                </button>

                <div className="my-1 border-t border-white/10" role="separator" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setDeleteOpen(true);
                  }}
                  className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-red-400 transition-colors hover:bg-red-500/15 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}

      {/* Rename modal */}
      {renameOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="animate-kemio-fade fixed inset-0 z-[110] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="header-rename-title"
          >
            <button
              type="button"
              onClick={() => setRenameOpen(false)}
              className="fixed inset-0 bg-[var(--scrim)] backdrop-blur-[2px]"
              aria-label="Cancel rename"
            />
            <form
              onSubmit={handleSubmitRename}
              className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--menu-border)] bg-[var(--sidebar)] p-5 text-[var(--text)] shadow-2xl"
            >
              <h2
                id="header-rename-title"
                className="font-display text-base font-semibold text-[var(--text)]"
              >
                Rename chat
              </h2>
              <input
                ref={renameInputRef}
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                placeholder="Chat title"
                className="mt-3 min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--menu-border)] focus:outline-none"
              />
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenameOpen(false)}
                  className="min-h-[38px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 px-4 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!renameDraft.trim()}
                  className="min-h-[38px] rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-medium text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
                >
                  Save
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Delete confirmation modal */}
      {deleteOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="animate-kemio-fade fixed inset-0 z-[110] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="header-delete-title"
          >
            <button
              type="button"
              onClick={() => setDeleteOpen(false)}
              className="fixed inset-0 bg-[var(--scrim)] backdrop-blur-[2px]"
              aria-label="Cancel delete"
            />
            <div className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--menu-border)] bg-[var(--sidebar)] p-5 text-[var(--text)] shadow-2xl">
              <h2
                id="header-delete-title"
                className="font-display text-base font-semibold text-[var(--text)]"
              >
                Delete chat?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                This will permanently remove{' '}
                <span className="font-medium text-[var(--text)]">
                  “{conversation.title}”
                </span>{' '}
                from your history.
              </p>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteOpen(false)}
                  className="min-h-[38px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 px-4 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteOpen(false);
                    onDeleteConversation(conversation.id);
                  }}
                  className="min-h-[38px] rounded-xl bg-red-600 px-4 text-xs font-medium text-white transition-colors hover:bg-red-500"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
