import { DEFAULT_SETTINGS, type Conversation, type KemioSettings } from '../types/kemio';

const CONVERSATIONS_KEY = 'kemio.conversations.v1';
const SETTINGS_KEY = 'kemio.settings.v1';
const ACTIVE_ID_KEY = 'kemio.activeConversationId.v1';

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `k_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createEmptyConversation(): Conversation {
  const now = Date.now();
  return {
    id: createId(),
    title: 'New chat',
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!raw) return [createEmptyConversation()];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [createEmptyConversation()];
    return parsed as Conversation[];
  } catch {
    return [createEmptyConversation()];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  try {
    // Strip large inline base64 data URLs from stored history beyond the 3 most recent frames
    // to stay well within localStorage quota limits on mobile browsers.
    let keptFrames = 0;
    const compact = conversations.map((conv) => ({
      ...conv,
      messages: conv.messages.map((msg) => {
        if (msg.frameDataUrl) {
          keptFrames += 1;
          if (keptFrames > 3) {
            const { frameDataUrl: _omitted, ...rest } = msg;
            return rest;
          }
        }
        return {
          ...msg,
          audioBase64: undefined,
        };
      }),
    }));
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(compact));
  } catch {
    // Quota exceeded or storage disabled — silently ignore so UI keeps working
  }
}

export function loadActiveConversationId(fallbackId: string): string {
  try {
    return localStorage.getItem(ACTIVE_ID_KEY) || fallbackId;
  } catch {
    return fallbackId;
  }
}

export function saveActiveConversationId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_ID_KEY, id);
  } catch {
    // ignore
  }
}

export function loadSettings(): KemioSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<KemioSettings>;
    const validTier =
      parsed.tier === 'fast' || parsed.tier === 'balanced' || parsed.tier === 'reasoning'
        ? parsed.tier
        : DEFAULT_SETTINGS.tier;
    const validMaxTokens =
      typeof parsed.maxTokens === 'number' && Number.isFinite(parsed.maxTokens) && parsed.maxTokens > 0
        ? Math.min(Math.round(parsed.maxTokens), 4096)
        : DEFAULT_SETTINGS.maxTokens;
    const rawTone =
      typeof parsed.tone === 'string' ? parsed.tone.trim().toLowerCase() : '';
    const validTone: KemioSettings['tone'] =
      rawTone === 'concise' || rawTone === 'detailed' || rawTone === 'friendly'
        ? rawTone
        : 'natural';
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      tier: validTier,
      tone: validTone,
      maxTokens: validMaxTokens,
      enableThinking: Boolean(parsed.enableThinking ?? DEFAULT_SETTINGS.enableThinking),
      voiceReply: Boolean(parsed.voiceReply ?? DEFAULT_SETTINGS.voiceReply),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: KemioSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

const DRAFT_KEY = 'kemio.draft.v1';

export function loadDraft(): string {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw || typeof raw !== 'string') return '';
    return raw.trim().length > 0 ? raw : '';
  } catch {
    return '';
  }
}

export function saveDraft(text: string): void {
  try {
    if (text.trim().length > 0) {
      localStorage.setItem(DRAFT_KEY, text);
    } else {
      localStorage.removeItem(DRAFT_KEY);
    }
  } catch {
    // ignore
  }
}

export function clearDraft(): void {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // ignore
  }
}

export function deriveTitle(firstMessage: string): string {
  const cleaned = firstMessage.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New chat';
  return cleaned.length > 42 ? `${cleaned.slice(0, 42).trim()}…` : cleaned;
}
