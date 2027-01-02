export function encodeUtf8Base64(value: string): string {
  if (!value) return "";
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Camera,
  Check,
  ChevronDown,
  Gauge,
  Image as ImageIcon,
  Menu,
  Mic,
  PanelLeft,
  Paperclip,
  Plus,
  Square,
  X,
} from 'lucide-react';
import { CameraCaptureModal } from './components/CameraCaptureModal';
import { CodeArtifactPanel } from './components/CodeArtifactPanel';
import { HeaderShareControls } from './components/HeaderShareControls';
import { KemioLiveOverlay } from './components/KemioLiveOverlay';
import { MessageItem } from './components/MessageItem';
import { ReadAloudPill } from './components/ReadAloudPill';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar, sortConversations } from './components/Sidebar';
import { useGoogleAuth } from './hooks/useGoogleAuth';
import {
  extractArtifactUpdateFromMessage,
  resolveStreamingArtifactCandidate,
  type CodeArtifact,
} from './lib/codeRunner';
import { getPreferredFirstName } from './lib/googleAuth';
import {
  KemioApiError,
  normalizeTier,
  sanitizeToolCallXml,
  sendChat,
  streamChat,
} from './lib/kemioClient';
import { buildPromptWithContext, ingestFiles, partitionFiles } from './lib/kemioIngest';
import { speakText, type SpeechController } from './lib/speech';
import {
  clearDraft,
  createEmptyConversation,
  createId,
  deriveTitle,
  loadActiveConversationId,
  loadConversations,
  loadDraft,
  loadSettings,
  saveActiveConversationId,
  saveConversations,
  saveDraft,
  saveSettings,
} from './lib/storage';
import type {
  ChatAttachment,
  ChatMessage,
  Conversation,
  KemioSettings,
  KemioTier,
  KemioWireMessage,
} from './types/kemio';

const TEXT_FILE_EXT_RE =
  /\.(txt|md|markdown|csv|tsv|json|xml|yaml|yml|toml|ini|env|log|sql|js|jsx|ts|tsx|mjs|cjs|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|html|htm|css|scss|less|sh|bash|zsh|ps1|bat|r|swift|dart|vue|svelte|graphql|gql|prisma|dockerfile|makefile|gitignore)$/i;

const MAX_ATTACHMENT_TEXT_CHARS = 24000;

function isLikelyTextFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  if (
    file.type === 'application/json' ||
    file.type === 'application/xml' ||
    file.type === 'application/javascript' ||
    file.type === 'application/x-javascript' ||
    file.type === 'application/typescript' ||
    file.type === 'application/sql' ||
    file.type === 'application/x-yaml'
  ) {
    return true;
  }
  return TEXT_FILE_EXT_RE.test(file.name);
}

function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`;
}

function buildWireContentWithAttachments(
  baseText: string,
  attachments?: ChatAttachment[]
): string {
  if (!attachments || attachments.length === 0) return baseText;
  const textFiles = attachments.filter((a) => a.kind === 'file');
  if (textFiles.length === 0) return baseText;
  const sections = textFiles.map((file) => {
    if (file.textContent && file.textContent.trim().length > 0) {
      return `Attached file: ${file.name}\n\`\`\`\n${file.textContent}\n\`\`\``;
    }
    return `Attached file: ${file.name}${file.mimeType ? ` (${file.mimeType})` : ''}`;
  });
  return `${baseText}\n\n${sections.join('\n\n')}`;
}

const LIVE_VOICE_SYSTEM_INSTRUCTION =
  'You are in a live voice conversation. Answer naturally in 1 to 3 short, direct sentences without markdown, bullet lists, code blocks, or emojis.';

const PROMPT_STARTERS = [
  {
    title: 'Summarize a concept',
    prompt: 'Explain how transformer attention works in plain language with one short example.',
  },
  {
    title: 'Draft a clear note',
    prompt: 'Help me write a concise project update email highlighting progress, blockers, and next steps.',
  },
  {
    title: 'Review code logic',
    prompt: 'Show a clean TypeScript helper that retries a fetch request with exponential backoff and AbortSignal.',
  },
  {
    title: 'Plan my week',
    prompt: 'Give me a simple structure for prioritizing three major tasks each day without overloading my calendar.',
  },
];

const TIER_OPTIONS: Array<{
  value: KemioTier;
  label: string;
  description: string;
  enableThinking: boolean;
}> = [
  {
    value: 'fast',
    label: 'Fast',
    description: 'Quick everyday replies',
    enableThinking: false,
  },
  {
    value: 'balanced',
    label: 'Balanced',
    description: 'Adapts to your needs',
    enableThinking: false,
  },
  {
    value: 'reasoning',
    label: 'Reasoning',
    description: 'Deeper analysis & step-by-step thinking',
    enableThinking: true,
  },
];


const __kemioIngestAndMerge = async (
  rawMessage: string,
  attachedFiles?: File[] | FileList | null,
  signal?: AbortSignal,
): Promise<string> => {
  const list = attachedFiles ? Array.from(attachedFiles) : [];
  if (!list.length) return rawMessage;
  const { documents, videos } = partitionFiles(list);
  const toIngest = [...documents, ...videos];
  if (!toIngest.length) return rawMessage;
  const routerUrl =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_KEMIO_ROUTER_URL || 'https://kemio-router.onrender.com';
  const ingested = await ingestFiles(routerUrl, toIngest, signal);
  return buildPromptWithContext(rawMessage, ingested.context_text ?? '');
};

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [activeId, setActiveId] = useState<string>(() => {
    const initial = loadConversations();
    const saved = loadActiveConversationId(initial[0].id);
    return initial.some((c) => c.id === saved) ? saved : initial[0].id;
  });
  const [settings, setSettings] = useState<KemioSettings>(() => {
    const loaded = loadSettings();
    return {
      ...loaded,
      appearance: loaded.appearance ?? (loaded.theme === 'light' ? 'light' : 'dark'),
    };
  });

  const googleAuth = useGoogleAuth({
    onSignedIn: (profile) => {
      const first = (profile.givenName || profile.name.split(/\s+/)[0] || '').trim();
      if (!first) return;
      setSettings((prev) =>
        prev.userName?.trim() ? prev : { ...prev, userName: first }
      );
    },
  });

  const greetingFirstName = getPreferredFirstName(settings.userName, googleAuth.profile);

  const [draft, setDraft] = useState<string>(() => loadDraft());
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [tierMenuOpen, setTierMenuOpen] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [retryInFlightId, setRetryInFlightId] = useState<string | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(true);
  const [isIncognito, setIsIncognito] = useState(false);
  const [incognitoConversation, setIncognitoConversation] = useState<Conversation | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isLiveOpen, setIsLiveOpen] = useState(false);
  const [activeArtifact, setActiveArtifact] = useState<CodeArtifact | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [isSpeechPaused, setIsSpeechPaused] = useState(false);
  const [speechElapsedSec, setSpeechElapsedSec] = useState(0);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const conversationsRef = useRef(conversations);
  const incognitoConvRef = useRef(incognitoConversation);
  const isIncognitoRef = useRef(isIncognito);
  const activeIdRef = useRef(activeId);
  const settingsRef = useRef(settings);
  const isLiveOpenRef = useRef(isLiveOpen);
  const retryInFlightRef = useRef<string | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatSpeechCtrlRef = useRef<SpeechController | null>(null);
  const dictationRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const photosInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const tierMenuRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const previousTierRef = useRef<KemioTier>(
    settings.tier === 'reasoning' ? 'balanced' : settings.tier
  );
  const streamingArtifactLockRef = useRef<Map<string, CodeArtifact>>(new Map());

  useEffect(() => {
    conversationsRef.current = conversations;
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    incognitoConvRef.current = incognitoConversation;
  }, [incognitoConversation]);

  useEffect(() => {
    isIncognitoRef.current = isIncognito;
  }, [isIncognito]);

  useEffect(() => {
    activeIdRef.current = activeId;
    saveActiveConversationId(activeId);
  }, [activeId]);

  useEffect(() => {
    settingsRef.current = settings;
    saveSettings(settings);

    const appearance = settings.appearance ?? (settings.theme === 'light' ? 'light' : 'dark');
    const applyResolvedTheme = () => {
      const resolved: 'dark' | 'light' =
        appearance === 'light'
          ? 'light'
          : appearance === 'system'
            ? typeof window !== 'undefined' &&
              window.matchMedia('(prefers-color-scheme: dark)').matches
              ? 'dark'
              : 'light'
            : 'dark';

      const root = document.documentElement;
      root.setAttribute('data-theme', resolved);
      root.classList.remove('dark', 'light');
      root.classList.add(resolved);

      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', resolved === 'light' ? '#f8fafc' : '#232323');
      }
    };

    applyResolvedTheme();

    if (appearance === 'system' && typeof window !== 'undefined' && window.matchMedia) {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => applyResolvedTheme();
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
  }, [settings]);

  useEffect(() => {
    isLiveOpenRef.current = isLiveOpen;
  }, [isLiveOpen]);

  // Close the + attachment popover on outside click or Escape
  useEffect(() => {
    if (!plusMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlusMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [plusMenuOpen]);

  // Close the compact tier dropdown on outside click or Escape
  useEffect(() => {
    if (!tierMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (tierMenuRef.current && !tierMenuRef.current.contains(e.target as Node)) {
        setTierMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTierMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tierMenuOpen]);

  const savedActiveConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? conversations[0],
    [conversations, activeId]
  );

  const activeConversation = isIncognito && incognitoConversation
    ? incognitoConversation
    : savedActiveConversation;

  const updateScrollToBottomVisibility = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 100;
    isNearBottomRef.current = nearBottom;
    setShowScrollToBottom(!nearBottom && el.scrollHeight > el.clientHeight + 40);
  }, []);

  const handleScrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    setShowScrollToBottom(false);
    isNearBottomRef.current = true;
  }, []);

  useEffect(() => {
    if (isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    const raf = window.requestAnimationFrame(updateScrollToBottomVisibility);
    return () => window.cancelAnimationFrame(raf);
  }, [activeConversation?.messages.length, isGenerating, updateScrollToBottomVisibility]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(updateScrollToBottomVisibility);
    return () => window.cancelAnimationFrame(raf);
  }, [activeConversation?.id, isIncognito, updateScrollToBottomVisibility]);

  // Persist only non-empty draft text; clear stored key whenever draft is emptied
  useEffect(() => {
    saveDraft(draft);
  }, [draft]);

  // Auto-size chat textarea smoothly up to max-h-36 (144px) without clipping vertically
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  const stopChatSpeech = useCallback(() => {
    chatSpeechCtrlRef.current?.cancel();
    chatSpeechCtrlRef.current = null;
    setSpeakingMessageId(null);
    setIsSpeechPaused(false);
    setSpeechElapsedSec(0);
  }, []);

  const handleTogglePauseSpeech = useCallback(() => {
    const ctrl = chatSpeechCtrlRef.current;
    if (!ctrl || !speakingMessageId || isLiveOpenRef.current) return;
    if (isSpeechPaused) {
      ctrl.resume();
      setIsSpeechPaused(false);
    } else {
      ctrl.pause();
      setIsSpeechPaused(true);
    }
  }, [isSpeechPaused, speakingMessageId]);

  // Increment elapsed timer while read-aloud is actively playing outside Live mode
  useEffect(() => {
    if (!speakingMessageId || isSpeechPaused || isLiveOpen) return;
    const id = window.setInterval(() => {
      setSpeechElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [speakingMessageId, isSpeechPaused, isLiveOpen]);

  // Hard guard: cancel any active read-aloud playback whenever Live mode is open
  useEffect(() => {
    if (isLiveOpen) {
      stopChatSpeech();
    }
  }, [isLiveOpen, stopChatSpeech]);

  const stopDictation = useCallback(() => {
    const rec = dictationRef.current;
    dictationRef.current = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // ignore stop errors
      }
    }
    setIsDictating(false);
  }, []);

  const handleToggleDictation = useCallback(() => {
    if (isLiveOpenRef.current) return;
    if (dictationRef.current) {
      stopDictation();
      return;
    }

    type SpeechRecognitionLike = {
      lang: string;
      continuous: boolean;
      interimResults: boolean;
      onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
      abort: () => void;
    };
    type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!Recognition) {
      setVoiceNotice('Voice dictation is not supported in this browser.');
      return;
    }

    setVoiceNotice(null);
    const recognition = new Recognition();
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
      let finalized = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) {
          finalized += res[0].transcript;
        }
      }
      const trimmed = finalized.trim();
      if (!trimmed) return;
      setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${trimmed}` : trimmed));
      textareaRef.current?.focus();
    };

    recognition.onerror = () => {
      if (dictationRef.current === recognition) {
        dictationRef.current = null;
      }
      setIsDictating(false);
    };

    recognition.onend = () => {
      if (dictationRef.current === recognition) {
        dictationRef.current = null;
      }
      setIsDictating(false);
    };

    dictationRef.current = recognition;
    setIsDictating(true);
    try {
      recognition.start();
    } catch {
      dictationRef.current = null;
      setIsDictating(false);
      setVoiceNotice('Unable to start microphone dictation.');
    }
  }, [stopDictation]);

  // Cancel any active read-aloud playback or dictation on unmount
  useEffect(() => {
    return () => {
      chatSpeechCtrlRef.current?.cancel();
      chatSpeechCtrlRef.current = null;
      try {
        dictationRef.current?.abort();
      } catch {
        // ignore
      }
      dictationRef.current = null;
    };
  }, []);

  // Ensure zero overlapping audio or secondary voice bars when entering Live mode
  const openLive = useCallback(() => {
    stopDictation();
    stopChatSpeech();
    setVoiceNotice(null);
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setIsGenerating(false);
    setIsSidebarOpen(false);
    setIsLiveOpen(true);
  }, [stopChatSpeech, stopDictation]);

  const appendMessage = useCallback((convId: string, msg: ChatMessage, incognitoTarget: boolean) => {
    if (incognitoTarget) {
      setIncognitoConversation((prev) => {
        if (!prev || prev.id !== convId) return prev;
        const isFirstUser =
          msg.role === 'user' && !prev.messages.some((m) => m.role === 'user');
        return {
          ...prev,
          title: isFirstUser ? deriveTitle(msg.content) : prev.title,
          messages: [...prev.messages, msg],
          updatedAt: Date.now(),
        };
      });
      return;
    }

    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== convId) return conv;
        const isFirstUser =
          msg.role === 'user' && !conv.messages.some((m) => m.role === 'user');
        return {
          ...conv,
          title: isFirstUser ? deriveTitle(msg.content) : conv.title,
          messages: [...conv.messages, msg],
          updatedAt: Date.now(),
        };
      })
    );
  }, []);

  const buildWireHistory = useCallback((convId: string, incognitoTarget: boolean): KemioWireMessage[] => {
    const conv = incognitoTarget
      ? incognitoConvRef.current
      : conversationsRef.current.find((c) => c.id === convId);
    if (!conv) return [];

    const s = settingsRef.current;
    const directives: string[] = [];
    if (s.userName?.trim()) {
      directives.push(`The user's name is ${s.userName.trim()}.`);
    }
    if (s.tone && s.tone !== 'natural') {
      const toneGuide: Record<string, string> = {
        concise: 'Respond concisely and directly.',
        detailed: 'Provide thorough, well-structured explanations.',
        friendly: 'Use a warm, approachable, and friendly tone.',
      };
      if (toneGuide[s.tone]) directives.push(toneGuide[s.tone]);
    }
    if (s.customInstructions?.trim()) {
      directives.push(s.customInstructions.trim());
    }

    const history: KemioWireMessage[] = conv.messages
      .filter((m) => !m.error && m.content.trim().length > 0)
      .map((m) => ({
        role: m.role,
        content:
          m.role === 'user'
            ? buildWireContentWithAttachments(m.content, m.attachments)
            : m.content,
      }));

    if (directives.length > 0) {
      return [{ role: 'system', content: directives.join(' ') }, ...history];
    }
    return history;
  }, []);

  const replaceMessage = useCallback(
    (
      convId: string,
      messageId: string,
      updater: (prev: ChatMessage) => ChatMessage,
      incognitoTarget: boolean
    ) => {
      if (incognitoTarget) {
        setIncognitoConversation((prev) => {
          if (!prev || prev.id !== convId) return prev;
          const updated: Conversation = {
            ...prev,
            messages: prev.messages.map((m) => (m.id === messageId ? updater(m) : m)),
            updatedAt: Date.now(),
          };
          incognitoConvRef.current = updated;
          return updated;
        });
        return;
      }

      setConversations((prev) => {
        const nextList = prev.map((conv) => {
          if (conv.id !== convId) return conv;
          return {
            ...conv,
            messages: conv.messages.map((m) => (m.id === messageId ? updater(m) : m)),
            updatedAt: Date.now(),
          };
        });
        conversationsRef.current = nextList;
        return nextList;
      });
    },
    []
  );

  const removeMessage = useCallback(
    (convId: string, messageId: string, incognitoTarget: boolean) => {
      if (incognitoTarget) {
        setIncognitoConversation((prev) => {
          if (!prev || prev.id !== convId) return prev;
          const updated: Conversation = {
            ...prev,
            messages: prev.messages.filter((m) => m.id !== messageId),
            updatedAt: Date.now(),
          };
          incognitoConvRef.current = updated;
          return updated;
        });
        return;
      }

      setConversations((prev) => {
        const nextList = prev.map((conv) => {
          if (conv.id !== convId) return conv;
          return {
            ...conv,
            messages: conv.messages.filter((m) => m.id !== messageId),
            updatedAt: Date.now(),
          };
        });
        conversationsRef.current = nextList;
        return nextList;
      });
    },
    []
  );

  const dispatchChatTurn = useCallback(
    async (
      rawText: string,
      opts: {
        source: 'text' | 'live';
        frameDataUrl?: string;
        attachments?: ChatAttachment[];
        signal?: AbortSignal;
        onToken?: (token: string, accumulated: string) => void;
      }
    ): Promise<ChatMessage | null> => {
      const content = rawText.trim();
      if (!content) return null;

      const incognitoTarget = isIncognitoRef.current && Boolean(incognitoConvRef.current);
      const convId = incognitoTarget && incognitoConvRef.current
        ? incognitoConvRef.current.id
        : activeIdRef.current;
      const priorMessages = buildWireHistory(convId, incognitoTarget);
      const wireContent = buildWireContentWithAttachments(content, opts.attachments);

      const userMessage: ChatMessage = {
        id: createId(),
        role: 'user',
        content,
        createdAt: Date.now(),
        source: opts.source,
        frameDataUrl: opts.frameDataUrl,
        attachments:
          opts.attachments && opts.attachments.length > 0 ? opts.attachments : undefined,
      };

      const s = settingsRef.current;
      const isLiveTurn = opts.source === 'live';

      const nextWireMessages: KemioWireMessage[] = [
        ...(isLiveTurn
          ? [{ role: 'system' as const, content: LIVE_VOICE_SYSTEM_INSTRUCTION }]
          : []),
        ...priorMessages,
        { role: 'user', content: wireContent },
      ];

      isNearBottomRef.current = true;
      appendMessage(convId, userMessage, incognitoTarget);

      const maxHistoryMessages = isLiveTurn ? 4 : 12;
      const requestTier: KemioTier = isLiveTurn ? 'fast' : normalizeTier(s.tier);
      const outgoingImageUrls: string[] = [
        ...(opts.frameDataUrl ? [opts.frameDataUrl] : []),
        ...(opts.attachments ?? [])
          .filter((a) => a.kind === 'image' && a.dataUrl)
          .map((a) => a.dataUrl as string),
      ];
      const sharedChatPayload = {
        message: wireContent,
        messages: nextWireMessages,
        tier: requestTier,
        enable_thinking: isLiveTurn ? false : Boolean(s.enableThinking),
        max_tokens: isLiveTurn ? 180 : 512,
        voice_reply: isLiveTurn ? false : Boolean(s.voiceReply),
        maxHistoryMessages,
        ...(outgoingImageUrls.length > 0 ? { images: outgoingImageUrls } : {}),
      };
      // Use non-streaming /chat when images are attached so vision payloads aren't dropped
      const useSseStream = !opts.frameDataUrl && outgoingImageUrls.length === 0;

      if (useSseStream) {
        const assistantId = createId();
        const placeholder: ChatMessage = {
          id: assistantId,
          role: 'assistant',
          content: '',
          statusText: 'Thinking…',
          createdAt: Date.now(),
          source: opts.source,
          tier: requestTier,
          error: false,
        };
        appendMessage(convId, placeholder, incognitoTarget);
        setStreamingMessageId(assistantId);

        let accumulatedText = '';
        let finalized: ChatMessage | null = null;

        try {
          const done = await streamChat(
            {
              ...sharedChatPayload,
              temperature: 0.7,
              deep: sharedChatPayload.enable_thinking,
            },
            {
              onStatus: (status) => {
                setVoiceNotice(null);
                replaceMessage(
                  convId,
                  assistantId,
                  (prev) => ({
                    ...prev,
                    statusText: status,
                    error: false,
                  }),
                  incognitoTarget
                );
              },
              onToken: (token, accumulated) => {
                accumulatedText = accumulated;
                setVoiceNotice(null);
                opts.onToken?.(token, accumulated);
                replaceMessage(
                  convId,
                  assistantId,
                  (prev) => ({
                    ...prev,
                    content: accumulated,
                    statusText: undefined,
                    error: false,
                  }),
                  incognitoTarget
                );
              },
              onDone: (payload) => {
                setVoiceNotice(null);
                const finalContent =
                  payload.reply && payload.reply.trim().length > 0
                    ? payload.reply
                    : accumulatedText || 'I received an empty response from the router.';
                const nextMsg: ChatMessage = {
                  id: assistantId,
                  role: 'assistant',
                  content: finalContent,
                  thinking: payload.thinking,
                  createdAt: Date.now(),
                  source: opts.source,
                  model: payload.model,
                  tier: isLiveTurn ? 'fast' : payload.tier || requestTier,
                  tools_used: payload.tools_used,
                  artifacts: payload.artifacts,
                  sources: payload.sources,
                  statusText: undefined,
                  error: false,
                };
                finalized = nextMsg;
                replaceMessage(convId, assistantId, () => nextMsg, incognitoTarget);
              },
            },
            opts.signal
          );

          const assistantMessage: ChatMessage = finalized ?? {
            id: assistantId,
            role: 'assistant',
            content:
              done.reply && done.reply.trim().length > 0
                ? done.reply
                : accumulatedText || 'I received an empty response from the router.',
            thinking: done.thinking,
            createdAt: Date.now(),
            source: opts.source,
            model: done.model,
            tier: isLiveTurn ? 'fast' : done.tier || requestTier,
            tools_used: done.tools_used,
            artifacts: done.artifacts,
            sources: done.sources,
            statusText: undefined,
            error: false,
          };

          if (
            s.notifyWhenDone &&
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted' &&
            document.hidden
          ) {
            try {
              new Notification('Kemio', {
                body: assistantMessage.content.slice(0, 140),
              });
            } catch {
              // ignore notification errors
            }
          }

          if (s.autoSpeakReplies && !isLiveOpenRef.current) {
            stopChatSpeech();
            setSpeakingMessageId(assistantMessage.id);
            setIsSpeechPaused(false);
            setSpeechElapsedSec(0);
            const ctrl = speakText({
              text: assistantMessage.content,
              useRouterTts: s.useRouterTts,
              voiceUri: s.speechVoiceUri,
              voicePreset: s.voicePreset,
              rate: s.speechRate,
              onFallbackToBrowser: (msg) => setVoiceNotice(msg),
              onError: (msg) => setVoiceNotice(msg),
              onEnd: () => {
                if (chatSpeechCtrlRef.current !== ctrl) return;
                chatSpeechCtrlRef.current = null;
                setSpeakingMessageId(null);
                setIsSpeechPaused(false);
                setSpeechElapsedSec(0);
              },
            });
            chatSpeechCtrlRef.current = ctrl;
          }

          return assistantMessage;
        } catch (err) {
          if (err instanceof KemioApiError && err.isAbort) {
            if (!accumulatedText.trim()) {
              removeMessage(convId, assistantId, incognitoTarget);
            } else {
              replaceMessage(
                convId,
                assistantId,
                (prev) => ({ ...prev, statusText: undefined }),
                incognitoTarget
              );
            }
            return null;
          }
          const errorText =
            err instanceof Error
              ? err.message
              : 'Something went wrong reaching kemio-router.onrender.com.';
          const errorMessage: ChatMessage = {
            id: assistantId,
            role: 'assistant',
            content: errorText,
            createdAt: Date.now(),
            source: opts.source,
            statusText: undefined,
            error: true,
          };
          replaceMessage(convId, assistantId, () => errorMessage, incognitoTarget);
          return errorMessage;
        } finally {
          setStreamingMessageId((curr) => (curr === assistantId ? null : curr));
        }
      }

      try {
        const res = await sendChat(
          {
            ...sharedChatPayload,
            frameDataUrl: opts.frameDataUrl,
          },
          opts.signal,
          opts.source === 'live' ? 45_000 : 75_000
        );

        setVoiceNotice(null);

        const assistantMessage: ChatMessage = {
          id: createId(),
          role: 'assistant',
          content: res.reply || 'I received an empty response from the router.',
          thinking: res.thinking,
          createdAt: Date.now(),
          source: opts.source,
          model: res.model,
          tier: res.tier || s.tier,
          audioUrl: res.audioUrl,
          audioBase64: res.audioBase64,
          frameNotAccepted: res.frameNotAccepted,
          tools_used: res.tools_used,
          artifacts: res.artifacts,
          sources: res.sources,
        };

        appendMessage(convId, assistantMessage, incognitoTarget);

        // Optional desktop/mobile notification when reply finishes
        if (
          s.notifyWhenDone &&
          opts.source === 'text' &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted' &&
          document.hidden
        ) {
          try {
            new Notification('Kemio', {
              body: assistantMessage.content.slice(0, 140),
            });
          } catch {
            // ignore notification errors
          }
        }

        // Optional auto-speak for standard text replies when Live overlay is closed
        if (s.autoSpeakReplies && opts.source === 'text' && !isLiveOpenRef.current) {
          stopChatSpeech();
          setSpeakingMessageId(assistantMessage.id);
          setIsSpeechPaused(false);
          setSpeechElapsedSec(0);
          const ctrl = speakText({
            text: assistantMessage.content,
            useRouterTts: s.useRouterTts,
            voiceUri: s.speechVoiceUri,
            voicePreset: s.voicePreset,
            rate: s.speechRate,
            prefetchedAudioUrl: assistantMessage.audioUrl,
            prefetchedAudioBase64: assistantMessage.audioBase64,
            onFallbackToBrowser: (msg) => setVoiceNotice(msg),
            onError: (msg) => setVoiceNotice(msg),
            onEnd: () => {
              if (chatSpeechCtrlRef.current !== ctrl) return;
              chatSpeechCtrlRef.current = null;
              setSpeakingMessageId(null);
              setIsSpeechPaused(false);
              setSpeechElapsedSec(0);
            },
          });
          chatSpeechCtrlRef.current = ctrl;
        }

        return assistantMessage;
      } catch (err) {
        if (err instanceof KemioApiError && err.isAbort) {
          return null;
        }
        const errorText =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'Could not reach Kemio right now. Please try again in a moment.';
        if (!(err instanceof KemioApiError)) {
          console.error('[Kemio] Unexpected chat turn error:', err);
        }
        const errorMessage: ChatMessage = {
          id: createId(),
          role: 'assistant',
          content: errorText,
          createdAt: Date.now(),
          source: opts.source,
          error: true,
        };
        appendMessage(convId, errorMessage, incognitoTarget);
        return errorMessage;
      }
    },
    [appendMessage, buildWireHistory, removeMessage, replaceMessage, stopChatSpeech]
  );

  const handleSendText = useCallback(
    async (
      textOverride?: string,
      sendOpts?: {
        source?: 'text' | 'live';
        frameDataUrl?: string;
        signal?: AbortSignal;
        onToken?: (token: string, accumulated: string) => void;
      }
    ): Promise<ChatMessage | null> => {
      const source = sendOpts?.source ?? 'text';
      const isLiveTurn = source === 'live';
      const rawContent = (textOverride ?? draft).trim();
      const outgoingAttachments =
        textOverride === undefined && !isLiveTurn ? pendingAttachments : [];
      const hasImage = outgoingAttachments.some((a) => a.kind === 'image');
      const hasFile = outgoingAttachments.length > 0;
      const content =
        rawContent ||
        (hasImage
          ? 'Describe the attached image.'
          : hasFile
            ? 'Please review the attached file.'
            : '');
      if (!content) return null;
      if (!isLiveTurn && isGenerating) return null;

      // For Live barge-in, abort any previous turn before starting the new spoken turn
      if (isLiveTurn && chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }

      const targetEditId = textOverride === undefined && !isLiveTurn ? editingMessageId : null;
      let attachedFrame =
        sendOpts?.frameDataUrl ??
        outgoingAttachments.find((a) => a.kind === 'image' && a.dataUrl)?.dataUrl;

      if (targetEditId) {
        const incognitoTarget = isIncognitoRef.current && Boolean(incognitoConvRef.current);
        const conv = incognitoTarget
          ? incognitoConvRef.current
          : conversationsRef.current.find((c) => c.id === activeIdRef.current);
        const editIdx = conv ? conv.messages.findIndex((m) => m.id === targetEditId) : -1;

        if (conv && editIdx !== -1) {
          attachedFrame = attachedFrame ?? conv.messages[editIdx].frameDataUrl;
          const truncated = conv.messages.slice(0, editIdx);
          if (incognitoTarget && incognitoConvRef.current) {
            const updated = { ...incognitoConvRef.current, messages: truncated };
            incognitoConvRef.current = updated;
            setIncognitoConversation(updated);
          } else {
            const nextList = conversationsRef.current.map((c) =>
              c.id === conv.id ? { ...c, messages: truncated, updatedAt: Date.now() } : c
            );
            conversationsRef.current = nextList;
            setConversations(nextList);
          }
        }
        setEditingMessageId(null);
      }

      stopDictation();
      stopChatSpeech();
      setVoiceNotice(null);
      if (textOverride === undefined && !isLiveTurn) {
        setDraft('');
        clearDraft();
        setPendingAttachments([]);
      }
      setPlusMenuOpen(false);
      setTierMenuOpen(false);
      setIsGenerating(true);

      const controller = new AbortController();
      const onExternalAbort = () => controller.abort(sendOpts?.signal?.reason);
      if (sendOpts?.signal) {
        if (sendOpts.signal.aborted) {
          controller.abort(sendOpts.signal.reason);
        } else {
          sendOpts.signal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      chatAbortRef.current = controller;

      try {
        return await dispatchChatTurn(content, {
          source,
          frameDataUrl: attachedFrame,
          attachments: outgoingAttachments,
          signal: controller.signal,
          onToken: sendOpts?.onToken,
        });
      } finally {
        sendOpts?.signal?.removeEventListener('abort', onExternalAbort);
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
          setIsGenerating(false);
        }
      }
    },
    [
      dispatchChatTurn,
      draft,
      editingMessageId,
      isGenerating,
      pendingAttachments,
      stopChatSpeech,
      stopDictation,
    ]
  );

  const readImageFileAsAttachment = (file: File): Promise<ChatAttachment | null> =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve({
            id: createId(),
            kind: 'image',
            name: file.name || 'image',
            size: file.size,
            mimeType: file.type,
            dataUrl: reader.result,
          });
        } else {
          resolve(null);
        }
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });

  const handleImagesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    if (files.length === 0) return;
    const loaded = (await Promise.all(files.map(readImageFileAsAttachment))).filter(
      (item): item is ChatAttachment => item !== null
    );
    if (loaded.length > 0) {
      setPendingAttachments((prev) => [...prev, ...loaded]);
      textareaRef.current?.focus();
    }
  };

  const handleGeneralFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const loaded = await Promise.all(
      files.map(async (file): Promise<ChatAttachment | null> => {
        if (file.type.startsWith('image/')) {
          return readImageFileAsAttachment(file);
        }
        let textContent: string | undefined;
        if (isLikelyTextFile(file) && file.size <= 512 * 1024) {
          try {
            const raw = await file.text();
            textContent =
              raw.length > MAX_ATTACHMENT_TEXT_CHARS
                ? `${raw.slice(0, MAX_ATTACHMENT_TEXT_CHARS)}\n…[truncated]`
                : raw;
          } catch {
            textContent = undefined;
          }
        }
        return {
          id: createId(),
          kind: 'file',
          name: file.name || 'file',
          size: file.size,
          mimeType: file.type || undefined,
          textContent,
        };
      })
    );

    const valid = loaded.filter((item): item is ChatAttachment => item !== null);
      const needsIngestFiles = files.filter((f, i) => loaded[i]?.kind === "file" && !loaded[i]?.textContent);
      if (needsIngestFiles.length > 0) {
        try {
          const u = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_KEMIO_ROUTER_URL || "https://kemio-router.onrender.com";
          const ing = await ingestFiles(u, needsIngestFiles);
          const txt = ing.context_text?.trim();
          const doc = valid.find((x) => x.kind === "file" && !x.textContent);
          if (txt && doc) doc.textContent = txt.length > MAX_ATTACHMENT_TEXT_CHARS ? txt.slice(0, MAX_ATTACHMENT_TEXT_CHARS) + "\n…[truncated]" : txt;
        } catch (e) { console.warn("[kemioIngest failed]", e); }
      }
    if (valid.length > 0) {
      setPendingAttachments((prev) => [...prev, ...valid]);
      textareaRef.current?.focus();
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const handleToggleThinkHarder = () => {
    setSettings((s) => {
      if (s.enableThinking) {
        const restoreTier =
          previousTierRef.current === 'reasoning' ? 'balanced' : previousTierRef.current;
        return {
          ...s,
          tier: restoreTier,
          enableThinking: false,
        };
      }
      if (s.tier !== 'reasoning') {
        previousTierRef.current = s.tier;
      }
      return {
        ...s,
        tier: 'reasoning',
        enableThinking: true,
      };
    });
    setPlusMenuOpen(false);
  };

  const handleStopGenerating = () => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setIsGenerating(false);
  };



  const handleRetryInPlace = useCallback(
    async (targetMsg: ChatMessage) => {
      if (
        isGenerating ||
        retryInFlightRef.current !== null ||
        chatAbortRef.current !== null
      ) {
        return;
      }

      const incognitoTarget = isIncognitoRef.current && Boolean(incognitoConvRef.current);
      const conv = incognitoTarget
        ? incognitoConvRef.current
        : conversationsRef.current.find((c) => c.id === activeIdRef.current);
      if (!conv) return;

      const assistantIdx = conv.messages.findIndex((m) => m.id === targetMsg.id);
      if (assistantIdx === -1) return;

      // Reuse the exact preceding user message (never push a duplicate user turn)
      let userIdx = -1;
      for (let i = assistantIdx - 1; i >= 0; i -= 1) {
        if (conv.messages[i].role === 'user') {
          userIdx = i;
          break;
        }
      }
      if (userIdx === -1) return;

      const existingUser = conv.messages[userIdx];
      const previousSnapshot: ChatMessage = { ...conv.messages[assistantIdx] };
      const convId = conv.id;
      const assistantErrorId = targetMsg.id;

      // Build wire history strictly from turns BEFORE the reused user message
      const s = settingsRef.current;
      const directives: string[] = [];
      if (s.userName?.trim()) {
        directives.push(`The user's name is ${s.userName.trim()}.`);
      }
      if (s.tone && s.tone !== 'natural') {
        const toneGuide: Record<string, string> = {
          concise: 'Respond concisely and directly.',
          detailed: 'Provide thorough, well-structured explanations.',
          friendly: 'Use a warm, approachable, and friendly tone.',
        };
        if (toneGuide[s.tone]) directives.push(toneGuide[s.tone]);
      }
      if (s.customInstructions?.trim()) {
        directives.push(s.customInstructions.trim());
      }

      const priorHistory: KemioWireMessage[] = conv.messages
        .slice(0, userIdx)
        .filter((m) => !m.error && m.content.trim().length > 0)
        .map((m) => ({
          role: m.role,
          content: m.content,
        }));

      const nextWireMessages: KemioWireMessage[] = [
        ...(directives.length > 0
          ? [{ role: 'system' as const, content: directives.join(' ') }]
          : []),
        ...priorHistory,
        { role: 'user', content: existingUser.content },
      ];

      stopDictation();
      stopChatSpeech();
      setVoiceNotice(null);

      const controller = new AbortController();
      chatAbortRef.current = controller;
      retryInFlightRef.current = assistantErrorId;
      setRetryInFlightId(assistantErrorId);
      setIsGenerating(true);

      // Update the existing error/assistant bubble in place to Thinking…
      replaceMessage(
        convId,
        assistantErrorId,
        (prev) => ({
          ...prev,
          content: '',
          statusText: 'Thinking…',
          thinking: undefined,
          error: false,
          frameNotAccepted: undefined,
          audioUrl: undefined,
          audioBase64: undefined,
          tools_used: undefined,
          artifacts: undefined,
          sources: undefined,
        }),
        incognitoTarget
      );

      let accumulatedText = '';

      try {
        let updatedAssistant: ChatMessage;

        if (!existingUser.frameDataUrl) {
          setStreamingMessageId(assistantErrorId);
          let finalized: ChatMessage | null = null;

          const retryWireContent = buildWireContentWithAttachments(
            existingUser.content,
            existingUser.attachments
          );
          const done = await streamChat(
            {
              message: retryWireContent,
              messages: nextWireMessages,
              max_tokens: 512,
              temperature: 0.7,
              deep: s.enableThinking,
              tier: s.tier,
              enable_thinking: s.enableThinking,
              voice_reply: s.voiceReply,
            },
            {
              onStatus: (status) => {
                setVoiceNotice(null);
                replaceMessage(
                  convId,
                  assistantErrorId,
                  (prev) => ({
                    ...prev,
                    statusText: status,
                    error: false,
                  }),
                  incognitoTarget
                );
              },
              onToken: (_token, accumulated) => {
                accumulatedText = accumulated;
                setVoiceNotice(null);
                replaceMessage(
                  convId,
                  assistantErrorId,
                  (prev) => ({
                    ...prev,
                    content: accumulated,
                    statusText: undefined,
                    error: false,
                  }),
                  incognitoTarget
                );
              },
              onDone: (payload) => {
                setVoiceNotice(null);
                const finalContent =
                  payload.reply && payload.reply.trim().length > 0
                    ? payload.reply
                    : accumulatedText || 'I received an empty response from the router.';
                const nextMsg: ChatMessage = {
                  id: assistantErrorId,
                  role: 'assistant',
                  content: finalContent,
                  thinking: payload.thinking,
                  createdAt: Date.now(),
                  source: previousSnapshot.source ?? 'text',
                  model: payload.model,
                  tier: payload.tier || s.tier,
                  tools_used: payload.tools_used,
                  artifacts: payload.artifacts,
                  sources: payload.sources,
                  statusText: undefined,
                  error: false,
                };
                finalized = nextMsg;
                replaceMessage(convId, assistantErrorId, () => nextMsg, incognitoTarget);
              },
            },
            controller.signal
          );

          updatedAssistant = finalized ?? {
            id: assistantErrorId,
            role: 'assistant',
            content:
              done.reply && done.reply.trim().length > 0
                ? done.reply
                : accumulatedText || 'I received an empty response from the router.',
            thinking: done.thinking,
            createdAt: Date.now(),
            source: previousSnapshot.source ?? 'text',
            model: done.model,
            tier: done.tier || s.tier,
            tools_used: done.tools_used,
            artifacts: done.artifacts,
            sources: done.sources,
            statusText: undefined,
            error: false,
          };
        } else {
          const res = await sendChat(
            {
              message: existingUser.content,
              messages: nextWireMessages,
              tier: s.tier,
              enable_thinking: s.enableThinking,
              max_tokens: s.maxTokens,
              voice_reply: s.voiceReply,
              frameDataUrl: existingUser.frameDataUrl,
            },
            controller.signal
          );

          setVoiceNotice(null);

          updatedAssistant = {
            id: assistantErrorId,
            role: 'assistant',
            content: res.reply || 'I received an empty response from the router.',
            thinking: res.thinking,
            createdAt: Date.now(),
            source: previousSnapshot.source ?? 'text',
            model: res.model,
            tier: res.tier || s.tier,
            audioUrl: res.audioUrl,
            audioBase64: res.audioBase64,
            frameNotAccepted: res.frameNotAccepted,
            tools_used: res.tools_used,
            artifacts: res.artifacts,
            sources: res.sources,
            statusText: undefined,
            error: false,
          };

          replaceMessage(convId, assistantErrorId, () => updatedAssistant, incognitoTarget);
        }

        if (
          s.autoSpeakReplies &&
          updatedAssistant.source === 'text' &&
          !isLiveOpenRef.current
        ) {
          stopChatSpeech();
          setSpeakingMessageId(updatedAssistant.id);
          setIsSpeechPaused(false);
          setSpeechElapsedSec(0);
          const ctrl = speakText({
            text: updatedAssistant.content,
            useRouterTts: s.useRouterTts,
            voiceUri: s.speechVoiceUri,
            voicePreset: s.voicePreset,
            rate: s.speechRate,
            prefetchedAudioUrl: updatedAssistant.audioUrl,
            prefetchedAudioBase64: updatedAssistant.audioBase64,
            onFallbackToBrowser: (msg) => setVoiceNotice(msg),
            onError: (msg) => setVoiceNotice(msg),
            onEnd: () => {
              if (chatSpeechCtrlRef.current !== ctrl) return;
              chatSpeechCtrlRef.current = null;
              setSpeakingMessageId(null);
              setIsSpeechPaused(false);
              setSpeechElapsedSec(0);
            },
          });
          chatSpeechCtrlRef.current = ctrl;
        }
      } catch (err) {
        if (err instanceof KemioApiError && err.isAbort) {
          if (!accumulatedText.trim()) {
            replaceMessage(convId, assistantErrorId, () => previousSnapshot, incognitoTarget);
          } else {
            replaceMessage(
              convId,
              assistantErrorId,
              (prev) => ({ ...prev, statusText: undefined }),
              incognitoTarget
            );
          }
          return;
        }
        const errorText =
          err instanceof Error
            ? err.message
            : 'Something went wrong reaching kemio-router.onrender.com.';
        replaceMessage(
          convId,
          assistantErrorId,
          () => ({
            ...previousSnapshot,
            id: assistantErrorId,
            content: errorText,
            statusText: undefined,
            createdAt: Date.now(),
            error: true,
          }),
          incognitoTarget
        );
      } finally {
        setStreamingMessageId((curr) => (curr === assistantErrorId ? null : curr));
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
        }
        if (retryInFlightRef.current === assistantErrorId) {
          retryInFlightRef.current = null;
          setRetryInFlightId(null);
        }
        setIsGenerating(false);
      }
    },
    [isGenerating, replaceMessage, stopChatSpeech, stopDictation]
  );

  const handleBranchMessage = useCallback(
    (targetMsg: ChatMessage) => {
      if (!activeConversation) return;
      stopChatSpeech();
      handleStopGenerating();
      const idx = activeConversation.messages.findIndex((m) => m.id === targetMsg.id);
      if (idx === -1) return;

      const now = Date.now();
      const branchedMessages = activeConversation.messages
        .slice(0, idx + 1)
        .map((m) => ({ ...m, id: createId() }));

      const baseTitle = activeConversation.title.replace(/^Branch:\s*/i, '');
      const branched: Conversation = {
        id: createId(),
        title: `Branch: ${baseTitle}`,
        messages: branchedMessages,
        createdAt: now,
        updatedAt: now,
      };

      setIsIncognito(false);
      setIncognitoConversation(null);
      setEditingMessageId(null);
      setConversations((prev) => [branched, ...prev]);
      setActiveId(branched.id);
    },
    [activeConversation, stopChatSpeech]
  );

  const handleReplyMessage = useCallback((targetMsg: ChatMessage) => {
    const snippet = targetMsg.content
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    setEditingMessageId(null);
    setDraft((prev) => {
      const prefix = snippet ? `Regarding: "${snippet}${targetMsg.content.length > 120 ? '…' : ''}"\n\n` : '';
      return prev.trim() ? `${prefix}${prev}` : prefix;
    });
    window.setTimeout(() => textareaRef.current?.focus(), 20);
  }, []);

  const handleEditMessage = useCallback((targetMsg: ChatMessage) => {
    if (isGenerating) return;
    setEditingMessageId(targetMsg.id);
    setDraft(targetMsg.content);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }, 20);
  }, [isGenerating]);

  const handleCancelEdit = useCallback(() => {
    setEditingMessageId(null);
    setDraft('');
    clearDraft();
  }, []);

  const handleClearDraft = useCallback(() => {
    setDraft('');
    clearDraft();
    textareaRef.current?.focus();
  }, []);

  const handleSendLiveTurn = useCallback(
    (
      text: string,
      opts: {
        frameDataUrl?: string;
        signal: AbortSignal;
        onToken?: (token: string, accumulated: string) => void;
      }
    ) =>
      handleSendText(text, {
        source: 'live',
        frameDataUrl: opts.frameDataUrl,
        signal: opts.signal,
        onToken: opts.onToken,
      }),
    [handleSendText]
  );

  const handleToggleSpeak = useCallback(
    (message: ChatMessage) => {
      if (isLiveOpen) return;
      if (speakingMessageId === message.id) {
        stopChatSpeech();
        return;
      }

      stopChatSpeech();
      setVoiceNotice(null);
      setSpeakingMessageId(message.id);
      setIsSpeechPaused(false);
      setSpeechElapsedSec(0);

      const ctrl = speakText({
        text: message.content,
        useRouterTts: settings.useRouterTts,
        voiceUri: settings.speechVoiceUri,
        voicePreset: settings.voicePreset,
        rate: settings.speechRate,
        prefetchedAudioUrl: message.audioUrl,
        prefetchedAudioBase64: message.audioBase64,
        onFallbackToBrowser: (msg) => setVoiceNotice(msg),
        onError: (msg) => setVoiceNotice(msg),
        onEnd: () => {
          if (chatSpeechCtrlRef.current !== ctrl) return;
          chatSpeechCtrlRef.current = null;
          setSpeakingMessageId(null);
          setIsSpeechPaused(false);
          setSpeechElapsedSec(0);
        },
      });
      chatSpeechCtrlRef.current = ctrl;
    },
    [isLiveOpen, settings, speakingMessageId, stopChatSpeech]
  );

  const handleToggleIncognito = () => {
    stopChatSpeech();
    handleStopGenerating();
    if (!isIncognito) {
      const temp = createEmptyConversation();
      temp.title = 'Incognito chat';
      setIncognitoConversation(temp);
      setIsIncognito(true);
    } else {
      setIsIncognito(false);
      setIncognitoConversation(null);
    }
    setEditingMessageId(null);
    setPendingAttachments([]);
    setPlusMenuOpen(false);
    setDraft('');
    clearDraft();
  };

  const handleNewConversation = () => {
    stopChatSpeech();
    handleStopGenerating();
    setEditingMessageId(null);
    setPendingAttachments([]);
    setPlusMenuOpen(false);
    setDraft('');
    clearDraft();
    if (isIncognito) {
      const temp = createEmptyConversation();
      temp.title = 'Incognito chat';
      setIncognitoConversation(temp);
      return;
    }
    const fresh = createEmptyConversation();
    setConversations((prev) => {
      const sortedUnpinned = sortConversations(prev).filter((c) => !c.pinned);
      const orderMap = new Map<string, number>();
      sortedUnpinned.forEach((c, idx) => orderMap.set(c.id, idx + 1));
      return [
        { ...fresh, order: 0 },
        ...prev.map((c) => (orderMap.has(c.id) ? { ...c, order: orderMap.get(c.id) } : c)),
      ];
    });
    setActiveId(fresh.id);
  };

  const handleSelectConversation = (id: string) => {
    stopChatSpeech();
    handleStopGenerating();
    setEditingMessageId(null);
    setPendingAttachments([]);
    setPlusMenuOpen(false);
    setDraft('');
    clearDraft();
    if (isIncognito) {
      setIsIncognito(false);
      setIncognitoConversation(null);
    }
    if (id !== activeId) {
      setActiveId(id);
    }
  };

  const handlePinConversation = useCallback((id: string) => {
    setConversations((prev) => {
      const target = prev.find((c) => c.id === id);
      if (!target) return prev;
      const nextPinned = !target.pinned;
      const sorted = sortConversations(prev);
      const othersInTargetGroup = sorted.filter(
        (c) => c.id !== id && Boolean(c.pinned) === nextPinned
      );
      const reorderedIds = [id, ...othersInTargetGroup.map((c) => c.id)];
      const orderMap = new Map<string, number>();
      reorderedIds.forEach((cid, idx) => orderMap.set(cid, idx));

      return prev.map((c) => {
        if (c.id === id) {
          return { ...c, pinned: nextPinned, order: 0 };
        }
        if (orderMap.has(c.id)) {
          return { ...c, order: orderMap.get(c.id) };
        }
        return c;
      });
    });
  }, []);

  const handleMoveConversation = useCallback((id: string, direction: 'up' | 'down') => {
    setConversations((prev) => {
      const sorted = sortConversations(prev);
      const target = sorted.find((c) => c.id === id);
      if (!target) return prev;
      const isPinnedGroup = Boolean(target.pinned);
      const group = sorted.filter((c) => Boolean(c.pinned) === isPinnedGroup);
      const index = group.findIndex((c) => c.id === id);
      const swapIndex = direction === 'up' ? index - 1 : index + 1;
      if (index === -1 || swapIndex < 0 || swapIndex >= group.length) return prev;

      const reordered = [...group];
      [reordered[index], reordered[swapIndex]] = [reordered[swapIndex], reordered[index]];
      const orderMap = new Map<string, number>();
      reordered.forEach((c, idx) => orderMap.set(c.id, idx));

      return prev.map((c) =>
        orderMap.has(c.id) ? { ...c, order: orderMap.get(c.id) } : c
      );
    });
  }, []);

  const handleRenameConversation = useCallback((id: string, nextTitle: string) => {
    const cleaned = nextTitle.trim();
    if (!cleaned) return;
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, title: cleaned } : c))
    );
  }, []);

  const handleBranchConversation = useCallback(
    (id: string) => {
      const source = conversationsRef.current.find((c) => c.id === id);
      if (!source) return;

      stopChatSpeech();
      handleStopGenerating();

      const cloneValue = <T,>(value: T): T => {
        if (value === undefined || value === null || typeof value !== 'object') return value;
        try {
          if (typeof structuredClone === 'function') {
            return structuredClone(value);
          }
        } catch {
          // fallback below
        }
        try {
          return JSON.parse(JSON.stringify(value)) as T;
        } catch {
          return value;
        }
      };

      const clonedMessages: ChatMessage[] = source.messages.map((msg) => {
        const cloned = cloneValue(msg);
        return {
          ...cloned,
          id: createId(),
          createdAt: msg.createdAt,
          attachments: cloned.attachments
            ? cloned.attachments.map((att) => ({ ...att, id: createId() }))
            : undefined,
        };
      });

      const now = Date.now();
      const branched: Conversation = {
        id: createId(),
        session_id: createId(),
        title: `${source.title} (Branch)`,
        messages: clonedMessages,
        createdAt: now,
        updatedAt: now,
        pinned: false,
        order: 0,
      };

      setIsIncognito(false);
      setIncognitoConversation(null);
      setEditingMessageId(null);
      setPendingAttachments([]);
      setPlusMenuOpen(false);
      setDraft('');
      clearDraft();

      setConversations((prev) => {
        const sortedUnpinned = sortConversations(prev).filter((c) => !c.pinned);
        const orderMap = new Map<string, number>();
        sortedUnpinned.forEach((c, idx) => orderMap.set(c.id, idx + 1));

        const updatedPrev = prev.map((c) =>
          orderMap.has(c.id) ? { ...c, order: orderMap.get(c.id) } : c
        );
        return [branched, ...updatedPrev];
      });
      setActiveId(branched.id);
    },
    [stopChatSpeech]
  );

  const handleDeleteConversation = (id: string) => {
    if (activeId === id) {
      setEditingMessageId(null);
      setPendingAttachments([]);
      setPlusMenuOpen(false);
      setDraft('');
      clearDraft();
    }
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (next.length === 0) {
        const fresh = createEmptyConversation();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === id) {
        setActiveId(next[0].id);
      }
      return next;
    });
  };

  const handleComposerPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const rawText = e.clipboardData?.getData('text/plain');
      if (rawText === undefined || rawText === null || rawText.length === 0) return;

      // Strip accidental empty `` markers and unwrap stray outer code-fence wrappers only
      let cleaned = rawText.replace(/\r\n/g, '\n');
      const outerFenceMatch = cleaned.match(/^\s*```[a-zA-Z0-9_+-]*\n([\s\S]*?)\n```\s*$/);
      if (outerFenceMatch) {
        cleaned = outerFenceMatch[1];
      }
      cleaned = cleaned.replace(/(^|\s)``(?=\s|$)/g, '$1');

      if (cleaned === rawText.replace(/\r\n/g, '\n')) {
        return;
      }

      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      setDraft((prev) => `${prev.slice(0, start)}${cleaned}${prev.slice(end)}`);
      const nextCaret = start + cleaned.length;
      window.requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = nextCaret;
          textareaRef.current.selectionEnd = nextCaret;
        }
      });
    },
    []
  );

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && editingMessageId) {
      e.preventDefault();
      handleCancelEdit();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendText();
    }
  };

  const messages = activeConversation?.messages ?? [];
  const hasMessages = messages.length > 0;

  const findPrecedingUserPrompt = useCallback(
    (msgIndex: number): string | undefined => {
      for (let i = msgIndex - 1; i >= 0; i -= 1) {
        if (messages[i]?.role === 'user') return messages[i].content;
      }
      return undefined;
    },
    [messages]
  );

  const activeStreamMsgId = streamingMessageId || retryInFlightId;

  const lockedStreamingArtifact = useMemo<CodeArtifact | null>(() => {
    if (!activeStreamMsgId) {
      streamingArtifactLockRef.current.clear();
      return null;
    }
    const msgIdx = messages.findIndex((m) => m.id === activeStreamMsgId);
    if (msgIdx === -1) return null;
    const msg = messages[msgIdx];
    const clean = sanitizeToolCallXml(msg.content);
    const promptHint = findPrecedingUserPrompt(msgIdx);
    const candidate = resolveStreamingArtifactCandidate(clean, msg.id, promptHint);
    const existing = streamingArtifactLockRef.current.get(msg.id);

    if (!existing) {
      if (!candidate) return null;
      streamingArtifactLockRef.current.set(msg.id, candidate);
      return candidate;
    }

    // Keep the locked artifact's id, kind, blockKey, and introText stable while streaming
    if (candidate) {
      const updated: CodeArtifact = {
        ...existing,
        code: candidate.code,
        title: candidate.title || existing.title,
        introText: existing.introText ?? candidate.introText,
        isStreaming: true,
      };
      streamingArtifactLockRef.current.set(msg.id, updated);
      return updated;
    }

    return existing;
  }, [activeStreamMsgId, findPrecedingUserPrompt, messages]);

  const liveActiveArtifact = useMemo<CodeArtifact | null>(() => {
    if (!activeArtifact) return null;
    if (!activeArtifact.messageId) return activeArtifact;

    // While the drawer is linked to the currently locked streaming artifact, serve that exact object
    if (
      lockedStreamingArtifact &&
      activeArtifact.messageId === lockedStreamingArtifact.messageId
    ) {
      return lockedStreamingArtifact;
    }

    if (!activeArtifact.blockKey) return activeArtifact;
    const msgIdx = messages.findIndex((m) => m.id === activeArtifact.messageId);
    if (msgIdx === -1) return activeArtifact;
    const msg = messages[msgIdx];
    const isMsgStreaming = streamingMessageId === msg.id || retryInFlightId === msg.id;
    const clean = sanitizeToolCallXml(msg.content);
    const promptHint = findPrecedingUserPrompt(msgIdx);
    const updated = extractArtifactUpdateFromMessage(
      clean,
      activeArtifact,
      isMsgStreaming,
      promptHint
    );
    if (!updated) {
      return activeArtifact.isStreaming && !isMsgStreaming
        ? { ...activeArtifact, isStreaming: false }
        : activeArtifact;
    }
    return {
      ...activeArtifact,
      ...updated,
    };
  }, [
    activeArtifact,
    findPrecedingUserPrompt,
    lockedStreamingArtifact,
    messages,
    retryInFlightId,
    streamingMessageId,
  ]);

  return (
    <div className="flex h-dvh w-screen max-w-full overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      <Sidebar
        conversations={conversations}
        activeId={isIncognito ? '' : savedActiveConversation.id}
        settings={settings}
        isIncognito={isIncognito}
        isHistoryOpen={isHistoryOpen}
        isOpenMobile={isSidebarOpen}
        onToggleHistory={() => setIsHistoryOpen((v) => !v)}
        onCloseMobile={() => setIsSidebarOpen(false)}
        onToggleIncognito={handleToggleIncognito}
        onOpenLive={openLive}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onPinConversation={handlePinConversation}
        onMoveConversation={handleMoveConversation}
        onRenameConversation={handleRenameConversation}
        onBranchConversation={handleBranchConversation}
        onDeleteConversation={handleDeleteConversation}
        onOpenSettings={() => setIsSettingsOpen(true)}
        googleProfile={googleAuth.profile}
        isGoogleBusy={googleAuth.isBusy}
        googleNotice={googleAuth.authNotice}
        onGoogleSignIn={() => {
          void googleAuth.signIn();
        }}
        onGoogleSignOut={googleAuth.signOut}
      />

      {/* Full-height main pane: only message thread and bottom composer */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
        {/* Single-row top workspace header: menu on far left, compact playback pill inward, Share + overflow on far right */}
        {!isLiveOpen && (
          <header className="pointer-events-none absolute top-0 right-0 left-0 z-30 flex items-center justify-between gap-3 overflow-hidden px-3 pb-3 pt-safe sm:gap-4">
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                className="pointer-events-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--sidebar)]/90 text-[var(--text)] backdrop-blur-md transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)] md:hidden"
                aria-label="Open sidebar"
              >
                <Menu className="h-5 w-5" />
              </button>

              {!isHistoryOpen && (
                <button
                  type="button"
                  onClick={() => setIsHistoryOpen(true)}
                  className="pointer-events-auto hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--sidebar)]/90 text-[var(--muted)] backdrop-blur-md transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] md:inline-flex"
                  aria-label="Expand sidebar"
                  title="Expand sidebar"
                >
                  <PanelLeft className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Middle slot: shifts naturally left/inward away from Share + overflow with guaranteed clearance */}
            <div className="flex min-w-0 flex-1 items-center justify-center overflow-hidden">
              {speakingMessageId && (
                <ReadAloudPill
                  elapsedSeconds={speechElapsedSec}
                  isPaused={isSpeechPaused}
                  onTogglePause={handleTogglePauseSpeech}
                  onClose={stopChatSpeech}
                />
              )}
            </div>

            <HeaderShareControls
              conversation={activeConversation}
              isIncognito={isIncognito}
              onRenameConversation={handleRenameConversation}
              onDeleteConversation={handleDeleteConversation}
            />
          </header>
        )}

        {/* Smooth top gradient fade mask so older messages fade cleanly at the top */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-0 left-0 z-20 h-14 bg-gradient-to-b from-[var(--bg)] via-[var(--bg)]/80 to-transparent"
        />

        {/* Scrollable Chat Viewport */}
        <main
          ref={chatScrollRef}
          onScroll={updateScrollToBottomVisibility}
          className={`kemio-scroll flex-1 overflow-y-auto px-4 pb-6 md:px-6 ${
            !isLiveOpen && speakingMessageId ? 'pt-20' : 'pt-16'
          }`}
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
              {!hasMessages ? (
                <div className="flex min-h-[55dvh] flex-col items-center justify-center py-6">
                  <div className="max-w-xl text-center">
                    <h2 className="font-display text-3xl font-semibold tracking-tight text-[var(--text)] text-balance md:text-4xl">
                      {isIncognito
                        ? 'Private session'
                        : greetingFirstName
                          ? `What's on your mind, ${greetingFirstName}?`
                          : 'What would you like to work on?'}
                    </h2>
                    <p className="mt-3 text-[15px] leading-relaxed text-[var(--muted)]">
                      {isIncognito
                        ? 'Messages in this incognito chat stay in memory only and are cleared when you exit incognito mode.'
                        : 'Chat across multiple turns, enable reasoning when needed, or switch into Kemio Live for hands-free voice, camera, and screen context.'}
                    </p>
                  </div>

                  <div className="mt-8 grid w-full grid-cols-1 gap-3 md:grid-cols-2">
                    {PROMPT_STARTERS.map((starter) => (
                      <button
                        key={starter.title}
                        type="button"
                        onClick={() => void handleSendText(starter.prompt)}
                        className="flex w-full min-w-0 flex-col items-start rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left whitespace-normal transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)]"
                      >
                        <span className="font-display text-sm font-semibold text-[var(--text)] whitespace-normal break-words">
                          {starter.title}
                        </span>
                        <span className="mt-1.5 text-xs leading-relaxed text-[var(--muted)] whitespace-normal break-words">
                          {starter.prompt}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
            ) : (
              messages.map((msg, msgIdx) => (
                <MessageItem
                  key={msg.id}
                  message={msg}
                  isSpeaking={!isLiveOpen && speakingMessageId === msg.id}
                  onToggleSpeak={handleToggleSpeak}
                  hideVoiceControls={isLiveOpen}
                  isStreaming={streamingMessageId === msg.id}
                  isRetrying={retryInFlightId === msg.id}
                  retryDisabled={isGenerating || Boolean(retryInFlightId)}
                  promptHint={msg.role === 'assistant' ? findPrecedingUserPrompt(msgIdx) : undefined}
                  lockedArtifact={
                    msg.role === 'assistant' && lockedStreamingArtifact?.messageId === msg.id
                      ? lockedStreamingArtifact
                      : null
                  }
                  onBranch={msg.role === 'assistant' ? handleBranchMessage : undefined}
                  onReply={msg.role === 'assistant' ? handleReplyMessage : undefined}
                  onEdit={msg.role === 'user' ? handleEditMessage : undefined}
                  onOpenArtifact={msg.role === 'assistant' ? setActiveArtifact : undefined}
                  onRetry={
                    msg.role === 'assistant'
                      ? () => void handleRetryInPlace(msg)
                      : undefined
                  }
                />
              ))
            )}

            {isGenerating && !retryInFlightId && !streamingMessageId && (
              <div className="flex justify-start">
                <div className="text-sm text-[var(--muted)]">Thinking…</div>
              </div>
            )}

            {voiceNotice && !isLiveOpen && (
              <div
                role="status"
                className="rounded-xl border border-[var(--incognito)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--text)]"
              >
                {voiceNotice}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </main>

        {/* Bottom Composer */}
        <footer className="relative shrink-0 bg-[var(--bg)] px-3 pt-2 pb-safe sm:px-6">
          <div className="relative mx-auto w-full max-w-3xl">
            {/* Floating Scroll-to-Bottom Button centered above composer */}
            {showScrollToBottom && (
              <button
                type="button"
                onClick={handleScrollToBottom}
                aria-label="Scroll to bottom"
                title="Scroll to bottom"
                className="animate-kemio-fade absolute bottom-full left-1/2 z-30 mb-3 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] shadow-lg transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface)] dark:border-white/10 dark:bg-[#1e1f22] dark:text-[#f3f3f6] dark:hover:bg-[#2a2b30]"
              >
                <ArrowDown className="h-4 w-4" />
              </button>
            )}

            {/* Edit indicator when editing a prior user turn */}
            {editingMessageId && (
              <div className="mb-1.5 flex items-center justify-between gap-2 px-2 text-xs text-[var(--muted)]">
                <span>Editing message — sending replaces this turn</span>
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="inline-flex min-h-[26px] items-center gap-1 rounded-md px-1.5 font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                  aria-label="Cancel editing message"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Cancel</span>
                </button>
              </div>
            )}

            {/* Hidden file pickers for + menu */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.xlsm,.csv,.tsv,.txt,.md,.json,.py,.js,.ts,.tsx,.html,.css,.sql,.zip,.accdb,.mdb"
              capture="environment"
              onChange={(e) => void handleImagesSelected(e)}
              className="hidden"
              tabIndex={-1}
            />
            <input
              ref={photosInputRef}
              type="file"
              accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.xlsm,.csv,.tsv,.txt,.md,.json,.py,.js,.ts,.tsx,.html,.css,.sql,.zip,.accdb,.mdb"
              multiple
              onChange={(e) => void handleImagesSelected(e)}
              className="hidden"
              tabIndex={-1}
            />
            <input
              ref={filesInputRef}
              type="file"
              multiple
              onChange={(e) => void handleGeneralFilesSelected(e)}
              className="hidden"
              tabIndex={-1}
            />

            {/* Vertical Flex-Column Composer Card (textarea on top, toolbar on bottom) */}
            <div
              className={`relative flex w-full min-w-0 flex-col gap-2 rounded-[26px] border bg-[var(--surface)] p-3 transition-colors focus-within:bg-[var(--surface-2)] ${
                isIncognito || editingMessageId
                  ? 'border-[var(--incognito)]'
                  : 'border-[var(--border)] focus-within:border-[var(--incognito)]'
              }`}
            >
              {/* Attached image preview thumbnails & removable file chips */}
              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pb-1">
                  {pendingAttachments.map((att) =>
                    att.kind === 'image' && att.dataUrl ? (
                      <div
                        key={att.id}
                        className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-2)]"
                      >
                        <img
                          src={att.dataUrl}
                          alt={att.name}
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.id)}
                          aria-label={`Remove ${att.name}`}
                          title="Remove"
                          className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white transition-opacity hover:bg-black"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <div
                        key={att.id}
                        className="inline-flex max-w-[240px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] py-1.5 pr-1.5 pl-2.5 text-xs text-[var(--text)]"
                      >
                        <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                        <span className="truncate font-medium">{att.name}</span>
                        {att.size !== undefined && (
                          <span className="shrink-0 text-[11px] text-[var(--muted)]">
                            {formatFileSize(att.size)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.id)}
                          aria-label={`Remove ${att.name}`}
                          title="Remove"
                          className="ml-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  )}
                </div>
              )}

              {/* TOP ROW: Auto-resizing textarea */}
              <textarea
                ref={textareaRef}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onPaste={handleComposerPaste}
                onKeyDown={handleComposerKeyDown}
                placeholder={isIncognito ? 'Message Kemio (incognito)…' : 'Message Kemio…'}
                aria-label="Message Kemio"
                className="kemio-scroll w-full min-w-0 max-h-36 min-h-[28px] resize-none overflow-y-auto bg-transparent px-1 py-0.5 text-[15px] leading-snug text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none"
              />

              {/* BOTTOM ROW: Separate Action Toolbar */}
              <div className="flex items-center justify-between gap-2">
                {/* Left Toolbar Group: + popover trigger & optional clear button */}
                <div className="flex items-center gap-1">
                  <div className="relative" ref={plusMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        setTierMenuOpen(false);
                        setPlusMenuOpen((v) => !v);
                      }}
                      aria-haspopup="menu"
                      aria-expanded={plusMenuOpen}
                      aria-label="Open attachment and mode menu"
                      title="Add attachment or toggle thinking"
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                        plusMenuOpen
                          ? 'bg-[var(--surface-2)] text-[var(--text)] dark:bg-white/15'
                          : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Plus
                        className={`h-5 w-5 transition-transform duration-150 ${
                          plusMenuOpen ? 'rotate-45' : ''
                        }`}
                      />
                    </button>

                    {plusMenuOpen && (
                      <div
                        role="menu"
                        aria-label="Attachments and thinking mode"
                        className="animate-kemio-fade absolute bottom-full left-0 z-40 mb-3 w-64 rounded-2xl border border-[var(--menu-border)]/70 bg-[var(--sidebar)] p-2 shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
                      >
                        <div className="flex flex-col gap-1">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setPlusMenuOpen(false);
                              if (
                                typeof navigator !== 'undefined' &&
                                typeof navigator.mediaDevices?.getUserMedia === 'function'
                              ) {
                                setIsCameraModalOpen(true);
                              } else {
                                cameraInputRef.current?.click();
                              }
                            }}
                            className="flex w-full items-center gap-3 rounded-xl p-1.5 pr-3 text-left text-[14px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--text)]">
                              <Camera className="h-[17px] w-[17px]" />
                            </span>
                            <span>Camera</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setPlusMenuOpen(false);
                              photosInputRef.current?.click();
                            }}
                            className="flex w-full items-center gap-3 rounded-xl p-1.5 pr-3 text-left text-[14px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--text)]">
                              <ImageIcon className="h-[17px] w-[17px]" />
                            </span>
                            <span>Photos</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setPlusMenuOpen(false);
                              filesInputRef.current?.click();
                            }}
                            className="flex w-full items-center gap-3 rounded-xl p-1.5 pr-3 text-left text-[14px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--text)]">
                              <Paperclip className="h-[17px] w-[17px]" />
                            </span>
                            <span>Files</span>
                          </button>

                          <button
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={settings.enableThinking}
                            onClick={handleToggleThinkHarder}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl p-1.5 pr-3 text-left text-[14px] font-medium transition-colors ${
                              settings.enableThinking
                                ? 'bg-[var(--surface-2)] text-[var(--text)]'
                                : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                            }`}
                          >
                            <span className="flex items-center gap-3">
                              <span
                                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                                  settings.enableThinking
                                    ? 'bg-[var(--accent-icon)]/20 text-[var(--accent-icon)]'
                                    : 'bg-[var(--surface-2)] text-[var(--text)]'
                                }`}
                              >
                                <Gauge className="h-[17px] w-[17px]" />
                              </span>
                              <span>Think harder</span>
                            </span>
                            {settings.enableThinking && (
                              <Check className="h-4 w-4 shrink-0 text-[var(--accent-icon)]" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Single-click Clear draft button */}
                  {draft.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearDraft}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                      aria-label="Clear draft"
                      title="Clear draft"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Right Toolbar Group: Mode selector, mic, and send/stop/live */}
                <div className="flex items-center gap-1">
                  {/* Compact Mode / Tier Pill Button + Anchored Popover */}
                  <div className="relative shrink-0" ref={tierMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        setTierMenuOpen((v) => !v);
                      }}
                      aria-haspopup="menu"
                      aria-expanded={tierMenuOpen}
                      aria-label="Select response mode"
                      className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:h-9 sm:px-3 ${
                        settings.enableThinking
                          ? 'border-[var(--accent-icon)]/60 bg-[var(--accent-icon)]/10 text-[var(--text)] hover:border-[var(--accent-icon)]'
                          : tierMenuOpen
                            ? 'border-[var(--incognito)] bg-[var(--surface-2)] text-[var(--text)]'
                            : 'border-[var(--border)] bg-[var(--surface-2)]/70 text-[var(--text)] hover:border-[var(--incognito)] hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      {settings.enableThinking && (
                        <Gauge className="h-3.5 w-3.5 shrink-0 text-[var(--accent-icon)]" />
                      )}
                      <span>
                        {settings.enableThinking
                          ? 'Think harder'
                          : TIER_OPTIONS.find((t) => t.value === settings.tier)?.label ?? 'Balanced'}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-[var(--muted)] transition-transform ${
                          tierMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {tierMenuOpen && (
                      <div
                        role="menu"
                        aria-label="Response mode"
                        className="animate-kemio-fade absolute right-0 bottom-full z-30 mb-2.5 w-[272px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-1.5 shadow-2xl"
                      >
                        {TIER_OPTIONS.map((opt) => {
                          const active = settings.tier === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              role="menuitemradio"
                              aria-checked={active}
                              onClick={() => {
                                if (opt.value !== 'reasoning') {
                                  previousTierRef.current = opt.value;
                                }
                                setSettings((s) => ({
                                  ...s,
                                  tier: opt.value,
                                  enableThinking: opt.enableThinking,
                                }));
                                setTierMenuOpen(false);
                              }}
                              className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                                active
                                  ? 'bg-[var(--surface)] text-[var(--text)]'
                                  : 'text-[var(--text)] hover:bg-[var(--surface)]/70'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-[13px] font-medium leading-tight">
                                  {opt.label}
                                </div>
                                <div className="mt-0.5 text-[11px] leading-snug text-[var(--muted)]">
                                  {opt.description}
                                </div>
                              </div>
                              {active && (
                                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-icon)]" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Standard Dictate / Mic button */}
                  <button
                    type="button"
                    onClick={handleToggleDictation}
                    aria-pressed={isDictating}
                    className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                      isDictating
                        ? 'bg-[var(--surface-2)] text-[var(--accent-icon)] ring-1 ring-[var(--accent-icon)]/60 animate-pulse'
                        : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                    }`}
                    aria-label={isDictating ? 'Stop dictation' : 'Dictate'}
                    title={isDictating ? 'Stop dictation' : 'Dictate'}
                  >
                    <Mic className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                  </button>

                  {/* Dynamic Primary Button: Stop (generating) / Send (has text or attachment) / Kemio Live (empty) */}
                  {isGenerating ? (
                    <button
                      type="button"
                      onClick={handleStopGenerating}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] transition-all duration-150 hover:bg-[var(--btn-primary-hover)]"
                      aria-label="Stop response"
                      title="Stop response"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                    </button>
                  ) : draft.trim().length > 0 || pendingAttachments.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleSendText()}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] transition-all duration-150 hover:bg-[var(--btn-primary-hover)]"
                      aria-label="Send message"
                      title="Send"
                    >
                      <ArrowUp className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={openLive}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] transition-all duration-150 hover:bg-[var(--btn-primary-hover)]"
                      aria-label="Start Kemio Live"
                      title="Kemio Live"
                    >
                      <AudioLines className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <p className="mt-2 text-center text-[11px] leading-tight text-[var(--dim)]">
              Kemio is AI and can make mistakes.
            </p>
          </div>
        </footer>
      </div>

      {/* Interactive Code Canvas & Self-Healing Runner (side-by-side on desktop, full-screen sheet on mobile) */}
      {liveActiveArtifact && (
        <CodeArtifactPanel
          artifact={liveActiveArtifact}
          settings={settings}
          isDarkTheme={
            (settings.appearance ?? settings.theme) === 'light'
              ? false
              : (settings.appearance ?? settings.theme) === 'system'
                ? typeof window !== 'undefined' &&
                  !window.matchMedia('(prefers-color-scheme: dark)').matches
                : true
          }
          onClose={() => setActiveArtifact(null)}
        />
      )}

      {/* Full-viewport Kemio Live Overlay (zero floating secondary voice bars) */}
      <KemioLiveOverlay
        open={isLiveOpen}
        messages={messages}
        settings={settings}
        onUpdateSettings={setSettings}
        onClose={() => setIsLiveOpen(false)}
        onSendLiveTurn={handleSendLiveTurn}
      />

      <CameraCaptureModal
        open={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
        onCapture={(attachment) => {
          setPendingAttachments((prev) => [...prev, attachment]);
          textareaRef.current?.focus();
        }}
        onFallbackFilePick={() => cameraInputRef.current?.click()}
      />

      <SettingsModal
        open={isSettingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setIsSettingsOpen(false)}
        googleProfile={googleAuth.profile}
        isGoogleBusy={googleAuth.isBusy}
        googleNotice={googleAuth.authNotice}
        onGoogleSignIn={() => {
          void googleAuth.signIn();
        }}
        onGoogleSignOut={googleAuth.signOut}
      />
    </div>
  );
}
