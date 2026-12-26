import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Check,
  EyeOff,
  Folder,
  GitBranch,
  LogOut,
  MoreVertical,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { Conversation, GoogleUserProfile, KemioSettings } from '../types/kemio';
import { GoogleAvatar, GoogleGIcon } from './GoogleMarks';
import { KemioBrandMark } from './KemioMarks';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  conversations: Conversation[];
  activeId: string;
  settings: KemioSettings;
  isIncognito: boolean;
  isHistoryOpen: boolean;
  isOpenMobile: boolean;
  onToggleHistory: () => void;
  onCloseMobile: () => void;
  onToggleIncognito: () => void;
  onOpenLive: () => void;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onPinConversation: (id: string) => void;
  onMoveConversation: (id: string, direction: 'up' | 'down') => void;
  onRenameConversation: (id: string, nextTitle: string) => void;
  onBranchConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onOpenSettings: () => void;
  googleProfile: GoogleUserProfile | null;
  isGoogleBusy: boolean;
  googleNotice: string | null;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
}

const PROJECTS_KEY = 'kemio.projects.v1';

interface LocalProject {
  id: string;
  name: string;
}

function loadProjects(): LocalProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as LocalProject[]) : [];
  } catch {
    return [];
  }
}

export function sortConversations(list: Conversation[]): Conversation[] {
  return [...list].sort((a, b) => {
    const aPinned = a.pinned ? 1 : 0;
    const bPinned = b.pinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    const aOrder = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
    const bOrder = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return b.updatedAt - a.updatedAt;
  });
}

interface MenuState {
  convId: string;
  top: number;
  left: number;
}

const MENU_WIDTH = 196;
const MENU_ESTIMATED_HEIGHT = 252;

export function Sidebar({
  conversations,
  activeId,
  settings,
  isIncognito,
  isHistoryOpen,
  isOpenMobile,
  onToggleHistory,
  onCloseMobile,
  onToggleIncognito,
  onOpenLive,
  onSelectConversation,
  onNewConversation,
  onPinConversation,
  onMoveConversation,
  onRenameConversation,
  onBranchConversation,
  onDeleteConversation,
  onOpenSettings,
  googleProfile,
  isGoogleBusy,
  googleNotice,
  onGoogleSignIn,
  onGoogleSignOut,
}: SidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projects, setProjects] = useState<LocalProject[]>(() => loadProjects());
  const [newProjectName, setNewProjectName] = useState('');

  const [menuState, setMenuState] = useState<MenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Conversation | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    try {
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
    } catch {
      // ignore quota errors
    }
  }, [projects]);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (renamingId) {
      window.setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 20);
    }
  }, [renamingId]);

  const sortedAll = useMemo(() => sortConversations(conversations), [conversations]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedAll;
    return sortedAll.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [sortedAll, query]);

  const closeMenu = useCallback(() => {
    setMenuState(null);
  }, []);

  // Close floating menu on outside click, Escape, scroll, or resize
  useEffect(() => {
    if (!menuState) return;

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      const trigger = triggerRefs.current.get(menuState.convId);
      if (trigger?.contains(target)) return;
      closeMenu();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeMenu();
      }
    };

    const onResize = () => closeMenu();
    const scrollEl = listScrollRef.current;
    const onScroll = () => closeMenu();

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    scrollEl?.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
      scrollEl?.removeEventListener('scroll', onScroll);
    };
  }, [menuState, closeMenu]);

  // Close delete confirmation modal on Escape
  useEffect(() => {
    if (!pendingDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPendingDelete(null);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [pendingDelete]);

  const handleOpenMenu = (convId: string, buttonEl: HTMLButtonElement) => {
    if (menuState?.convId === convId) {
      closeMenu();
      return;
    }

    const rect = buttonEl.getBoundingClientRect();
    const spaceRight = window.innerWidth - rect.right;
    const left =
      spaceRight >= MENU_WIDTH + 16
        ? rect.right + 8
        : Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));

    const preferredTop = rect.top;
    const top =
      preferredTop + MENU_ESTIMATED_HEIGHT > window.innerHeight - 12
        ? Math.max(12, Math.min(rect.bottom - MENU_ESTIMATED_HEIGHT, window.innerHeight - MENU_ESTIMATED_HEIGHT - 12))
        : Math.max(12, preferredTop);

    setMenuState({ convId, top, left });
  };

  const startRename = (conv: Conversation) => {
    closeMenu();
    setRenamingId(conv.id);
    setRenameDraft(conv.title);
  };

  const commitRename = () => {
    if (!renamingId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameConversation(renamingId, trimmed);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft('');
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProjectName.trim();
    if (!name) return;
    setProjects((prev) => [{ id: `p_${Date.now()}`, name }, ...prev]);
    setNewProjectName('');
  };

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => prev.filter((p) => p.id !== id));
  };

  const toggleSearch = () => {
    setSearchOpen((prev) => {
      if (prev) setQuery('');
      return !prev;
    });
  };

  const activeMenuConv = menuState
    ? sortedAll.find((c) => c.id === menuState.convId) ?? null
    : null;

  const canMoveUp = useMemo(() => {
    if (!activeMenuConv) return false;
    const group = sortedAll.filter((c) => Boolean(c.pinned) === Boolean(activeMenuConv.pinned));
    return group.findIndex((c) => c.id === activeMenuConv.id) > 0;
  }, [activeMenuConv, sortedAll]);

  const canMoveDown = useMemo(() => {
    if (!activeMenuConv) return false;
    const group = sortedAll.filter((c) => Boolean(c.pinned) === Boolean(activeMenuConv.pinned));
    const idx = group.findIndex((c) => c.id === activeMenuConv.id);
    return idx !== -1 && idx < group.length - 1;
  }, [activeMenuConv, sortedAll]);

  const drawerContent = (
    <div className="flex h-full w-full flex-col bg-[var(--sidebar)] text-[var(--text)]">
      {/* Header row: Kemio monogram + label on left, search and collapse icons on right */}
      <div className="flex min-h-[56px] shrink-0 items-center justify-between px-3.5 pb-1 pt-safe">
        <div className="flex min-w-0 items-center gap-2.5">
          <KemioBrandMark size={24} className="shrink-0" />
          <span className="font-display text-[15px] font-semibold tracking-tight text-[var(--text)] whitespace-nowrap">
            Kemio
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={toggleSearch}
            aria-pressed={searchOpen}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
              searchOpen
                ? 'border-[var(--menu-border)] bg-[var(--surface-2)] text-[var(--text)]'
                : 'border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
            }`}
            aria-label={searchOpen ? 'Close search' : 'Search chats'}
            title="Search chats"
          >
            <Search className="h-4 w-4" />
          </button>

          {/* Desktop collapse button */}
          <button
            type="button"
            onClick={onToggleHistory}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] md:inline-flex"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>

          {/* Mobile close button */}
          <button
            type="button"
            onClick={onCloseMobile}
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] md:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Expandable inline search field */}
      {searchOpen && (
        <div className="px-3 pb-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--dim)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats…"
              className="min-h-[36px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-8.5 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--menu-border)] focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Primary navigation stack */}
      <nav aria-label="Primary" className="space-y-2 px-3 pt-1.5 pb-4">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onCloseMobile();
          }}
          className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)]/80 px-3.5 text-[13.5px] font-medium text-[var(--text)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)]"
        >
          <Plus className="h-4 w-4 shrink-0 text-[var(--text)]" />
          <span className="whitespace-nowrap">New chat</span>
        </button>

        <button
          type="button"
          onClick={onToggleIncognito}
          aria-pressed={isIncognito}
          className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3.5 text-[13.5px] font-medium transition-colors ${
            isIncognito
              ? 'border-[var(--menu-border)] bg-[var(--surface-2)] text-[var(--text)]'
              : 'border-[var(--border)] bg-[var(--surface)]/80 text-[var(--text)] hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)]'
          }`}
        >
          <span className="inline-flex items-center gap-2.5">
            <EyeOff className="h-4 w-4 shrink-0 text-[var(--muted)]" />
            <span className="whitespace-nowrap">Incognito</span>
          </span>
          {isIncognito && (
            <span className="text-[11px] font-medium text-[var(--muted)]">On</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setProjectsOpen((v) => !v)}
          aria-expanded={projectsOpen}
          className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3.5 text-[13.5px] font-medium transition-colors ${
            projectsOpen
              ? 'border-[var(--menu-border)] bg-[var(--surface-2)] text-[var(--text)]'
              : 'border-[var(--border)] bg-[var(--surface)]/80 text-[var(--text)] hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)]'
          }`}
        >
          <span className="inline-flex items-center gap-2.5">
            <Folder className="h-4 w-4 shrink-0 text-[var(--muted)]" />
            <span className="whitespace-nowrap">Projects</span>
          </span>
          {projects.length > 0 && (
            <span className="text-[11px] font-normal tabular-nums text-[var(--dim)]">
              {projects.length}
            </span>
          )}
        </button>

        {projectsOpen && (
          <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5">
            <form onSubmit={handleCreateProject} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="New project…"
                className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--sidebar)] px-2.5 text-xs text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--menu-border)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newProjectName.trim()}
                className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--sidebar)] text-[var(--text)] transition-colors hover:bg-[var(--surface-2)] disabled:opacity-40"
                aria-label="Add project"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </form>
            {projects.length === 0 ? (
              <p className="px-1 text-[11px] text-[var(--dim)]">
                No projects yet. Create one to keep topics handy.
              </p>
            ) : (
              <ul className="kemio-scroll max-h-28 space-y-0.5 overflow-y-auto">
                {projects.map((p) => (
                  <li
                    key={p.id}
                    className="group flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 text-xs text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <span className="truncate">{p.name}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteProject(p.id)}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--dim)] hover:text-red-400"
                      aria-label={`Delete project ${p.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            onOpenLive();
            onCloseMobile();
          }}
          className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)]/80 px-3.5 text-[13.5px] font-medium text-[var(--text)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)]"
        >
          <AudioLines className="h-4 w-4 shrink-0 text-[var(--accent-icon)]" />
          <span className="whitespace-nowrap">Live</span>
        </button>
      </nav>

      {/* RECENT history section */}
      <div
        ref={listScrollRef}
        className="kemio-scroll flex-1 overflow-y-auto px-3 pb-3"
      >
        <div className="px-1.5 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--dim)]">
          RECENT
        </div>

        {isIncognito && (
          <div className="mb-2 rounded-xl border border-[var(--menu-border)] bg-[var(--surface-2)] px-3 py-2 text-[11px] leading-relaxed text-[var(--text)]">
            Incognito active — turns stay in memory only.
          </div>
        )}

        {filtered.length === 0 ? (
          <p className="px-1.5 py-4 text-xs text-[var(--dim)]">
            {query.trim() ? 'No matching chats.' : 'No saved chats yet.'}
          </p>
        ) : (
          <ul className="space-y-1">
            {filtered.map((conv) => {
              const active = conv.id === activeId;
              const isMenuOpen = menuState?.convId === conv.id;
              const isRenaming = renamingId === conv.id;

              if (isRenaming) {
                return (
                  <li key={conv.id} className="px-0.5">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        commitRename();
                      }}
                      className="flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--menu-border)] bg-[var(--surface-2)] px-2 py-1"
                    >
                      <input
                        ref={renameInputRef}
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelRename();
                          }
                        }}
                        aria-label="Rename chat"
                        className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text)] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text)] hover:bg-[var(--bg)]/40"
                        aria-label="Save name"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={cancelRename}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--bg)]/40 hover:text-[var(--text)]"
                        aria-label="Cancel rename"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  </li>
                );
              }

              return (
                <li
                  key={conv.id}
                  className={`group flex min-h-[40px] items-center gap-1 rounded-xl border px-1.5 transition-colors ${
                    active || isMenuOpen
                      ? 'border-[var(--menu-border)]/70 bg-[var(--surface-2)] text-[var(--text)]'
                      : 'border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)]/80 hover:text-[var(--text)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectConversation(conv.id);
                      onCloseMobile();
                    }}
                    className="flex min-h-[38px] min-w-0 flex-1 items-center gap-2 px-1.5 text-left text-[13px]"
                  >
                    <span
                      className={`truncate ${
                        active ? 'font-medium text-[var(--text)]' : ''
                      }`}
                    >
                      {conv.title}
                    </span>
                  </button>

                  {/* Three-dot context menu trigger */}
                  <button
                    ref={(el) => {
                      if (el) {
                        triggerRefs.current.set(conv.id, el);
                      } else {
                        triggerRefs.current.delete(conv.id);
                      }
                    }}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenMenu(conv.id, e.currentTarget);
                    }}
                    aria-haspopup="menu"
                    aria-expanded={isMenuOpen}
                    aria-label={`Chat options for ${conv.title}`}
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      isMenuOpen
                        ? 'bg-[var(--bg)]/50 text-[var(--text)]'
                        : 'text-[var(--dim)] hover:bg-[var(--bg)]/40 hover:text-[var(--text)]'
                    }`}
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Bottom pinned Google Profile + Install + Settings bar */}
      <div className="shrink-0 space-y-1.5 border-t border-[var(--border)] p-3 pb-safe">
        {googleProfile ? (
          <div className="flex min-h-[46px] items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)]/85 px-2.5 py-1.5">
            <button
              type="button"
              onClick={() => {
                onOpenSettings();
                onCloseMobile();
              }}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left transition-colors hover:opacity-90"
              title="Account settings"
            >
              <GoogleAvatar profile={googleProfile} size={28} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium leading-tight text-[var(--text)]">
                  {googleProfile.name}
                </p>
                {googleProfile.email && (
                  <p className="truncate text-[11px] leading-tight text-[var(--dim)]">
                    {googleProfile.email}
                  </p>
                )}
              </div>
            </button>
            <button
              type="button"
              onClick={onGoogleSignOut}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              aria-label="Sign out of Google"
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                onGoogleSignIn();
              }}
              disabled={isGoogleBusy}
              className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)]/85 px-3 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--menu-border)] hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              <GoogleGIcon className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {isGoogleBusy ? 'Connecting…' : 'Continue with Google'}
              </span>
            </button>
            {googleNotice && (
              <p
                role="status"
                className="px-1.5 text-[11px] leading-snug text-[var(--muted)]"
              >
                {googleNotice}
              </p>
            )}
          </div>
        )}

        <PWAInstallButton onAction={onCloseMobile} />
        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 text-[13.5px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <span className="inline-flex items-center gap-2.5">
            <Settings className="h-4 w-4 shrink-0" />
            <span className="whitespace-nowrap">Settings</span>
          </span>
          <span className="text-[11px] font-normal capitalize text-[var(--dim)]">
            {settings.tier}
          </span>
        </button>
      </div>
    </div>
  );

  const contextMenuPortal =
    menuState && activeMenuConv && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${activeMenuConv.title}`}
            style={{ top: menuState.top, left: menuState.left, width: MENU_WIDTH }}
            className="animate-kemio-fade fixed z-[100] rounded-xl border border-[var(--menu-border)] bg-[var(--menu)] p-1.5 text-[var(--text)] shadow-[0_14px_36px_rgba(0,0,0,0.55)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onPinConversation(activeMenuConv.id);
                closeMenu();
              }}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10"
            >
              {activeMenuConv.pinned ? (
                <PinOff className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              ) : (
                <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              )}
              <span>{activeMenuConv.pinned ? 'Unpin from top' : 'Pin to top'}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={!canMoveUp}
              onClick={() => {
                onMoveConversation(activeMenuConv.id, 'up');
                closeMenu();
              }}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowUp className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              <span>Move up</span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={!canMoveDown}
              onClick={() => {
                onMoveConversation(activeMenuConv.id, 'down');
                closeMenu();
              }}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowDown className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              <span>Move down</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => startRename(activeMenuConv)}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10"
            >
              <Pencil className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              <span>Rename</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetId = activeMenuConv.id;
                closeMenu();
                onBranchConversation(targetId);
                onCloseMobile();
              }}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text)] transition-colors hover:bg-white/10"
            >
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              <span>Branch in new chat</span>
            </button>

            <div className="my-1 border-t border-white/10" role="separator" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setPendingDelete(activeMenuConv);
                closeMenu();
              }}
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-red-400 transition-colors hover:bg-red-500/15 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>Delete</span>
            </button>
          </div>,
          document.body
        )
      : null;

  const deleteModalPortal =
    pendingDelete && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="animate-kemio-fade fixed inset-0 z-[110] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-chat-title"
          >
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className="fixed inset-0 bg-[var(--scrim)] backdrop-blur-[2px]"
              aria-label="Cancel delete"
            />
            <div className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--menu-border)] bg-[var(--sidebar)] p-5 text-[var(--text)] shadow-2xl">
              <h2
                id="delete-chat-title"
                className="font-display text-base font-semibold text-[var(--text)]"
              >
                Delete chat?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                This will permanently remove{' '}
                <span className="font-medium text-[var(--text)]">
                  “{pendingDelete.title}”
                </span>{' '}
                from your history.
              </p>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingDelete(null)}
                  className="min-h-[38px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/70 px-4 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetId = pendingDelete.id;
                    setPendingDelete(null);
                    onDeleteConversation(targetId);
                  }}
                  className="min-h-[38px] rounded-xl bg-red-600 px-4 text-xs font-medium text-white transition-colors hover:bg-red-500"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {/* Desktop (>= 768px) full-height collapsible 260px sidebar */}
      {isHistoryOpen && (
        <aside className="hidden h-full w-[260px] shrink-0 border-r border-[var(--border)] md:block">
          {drawerContent}
        </aside>
      )}

      {/* Mobile (< 768px) slide-over drawer */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <button
            type="button"
            onClick={onCloseMobile}
            className="animate-kemio-fade fixed inset-0 bg-[var(--scrim)] backdrop-blur-[2px]"
            aria-label="Close menu backdrop"
          />
          <aside className="relative z-10 h-full w-[264px] max-w-[85vw] border-r border-[var(--border)] shadow-2xl">
            {drawerContent}
          </aside>
        </div>
      )}

      {contextMenuPortal}
      {deleteModalPortal}
    </>
  );
}
