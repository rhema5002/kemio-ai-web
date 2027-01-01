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

import type {
  KemioChatRequest,
  KemioChatResponse,
  KemioStreamDonePayload,
  KemioStreamRequest,
  KemioTier,
  KemioWireMessage,
} from '../types/kemio';

const VALID_TIERS: ReadonlySet<KemioTier> = new Set<KemioTier>([
  'fast',
  'balanced',
  'reasoning',
]);

export function normalizeTier(tier: unknown): KemioTier {
  if (typeof tier === 'string' && VALID_TIERS.has(tier as KemioTier)) {
    return tier as KemioTier;
  }
  return 'balanced';
}

const MAX_WIRE_HISTORY_MESSAGES = 12;

function normalizeWireMessages(
  messages: unknown,
  fallbackMessage: string,
  maxHistoryMessages = MAX_WIRE_HISTORY_MESSAGES
): KemioWireMessage[] {
  const rawValid: KemioWireMessage[] = [];
  if (Array.isArray(messages)) {
    for (const item of messages) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const role = rec.role;
      const content = typeof rec.content === 'string' ? rec.content.trim() : '';
      if (
        (role === 'user' || role === 'assistant' || role === 'system') &&
        content.length > 0
      ) {
        rawValid.push({ role, content });
      }
    }
  }

  // Separate system directives (keep only at index 0) from conversation turns
  const systemParts: string[] = [];
  const turns: KemioWireMessage[] = [];
  for (const msg of rawValid) {
    if (msg.role === 'system') {
      systemParts.push(msg.content);
    } else {
      // Coalesce consecutive same-role turns so strict user/assistant alternation holds
      // (prevents HTTP 500s on LoRA/LLM chat templates after an errored assistant turn)
      const prev = turns[turns.length - 1];
      if (prev && prev.role === msg.role) {
        prev.content = `${prev.content}\n\n${msg.content}`;
      } else {
        turns.push({ role: msg.role, content: msg.content });
      }
    }
  }

  const limit =
    typeof maxHistoryMessages === 'number' && maxHistoryMessages > 0
      ? Math.round(maxHistoryMessages)
      : MAX_WIRE_HISTORY_MESSAGES;

  // Trim older turns to keep request payloads fast and within upstream GPU context limits
  const trimmedTurns =
    turns.length > limit ? turns.slice(turns.length - limit) : turns;

  // Ensure history starts with a user turn when non-empty
  while (trimmedTurns.length > 1 && trimmedTurns[0].role === 'assistant') {
    trimmedTurns.shift();
  }

  const result: KemioWireMessage[] = [];
  if (systemParts.length > 0) {
    result.push({ role: 'system', content: systemParts.join(' ') });
  }
  result.push(...trimmedTurns);

  const cleanFallback = fallbackMessage.trim();
  if (trimmedTurns.length === 0 && cleanFallback) {
    result.push({ role: 'user', content: cleanFallback });
  }
  return result;
}

function buildCanonicalChatBody(req: {
  message: string;
  messages?: KemioWireMessage[];
  tier?: unknown;
  enable_thinking?: boolean;
  max_tokens?: number;
  voice_reply?: boolean;
  maxHistoryMessages?: number;
}) {
  const message = String(req.message ?? '').trim();
  const maxTokens =
    typeof req.max_tokens === 'number' &&
    Number.isFinite(req.max_tokens) &&
    req.max_tokens > 0
      ? Math.min(Math.round(req.max_tokens), 4096)
      : 512;

  return {
    message,
    messages: normalizeWireMessages(req.messages, message, req.maxHistoryMessages),
    tier: normalizeTier(req.tier),
    enable_thinking: Boolean(req.enable_thinking),
    max_tokens: maxTokens,
    voice_reply: Boolean(req.voice_reply),
  };
}

function summarizePayloadForLog(payload: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = { ...payload };
  if (typeof summary.image === 'string') {
    summary.image = `[data-url ${summary.image.length} chars]`;
  }
  if (Array.isArray(summary.messages)) {
    summary.messagesCount = summary.messages.length;
    summary.messageRoles = summary.messages.map((m) =>
      m && typeof m === 'object' ? (m as Record<string, unknown>).role : typeof m
    );
    delete summary.messages;
  }
  return summary;
}

function logRouterHttpError(
  endpoint: string,
  status: number,
  bodyText: string,
  payload?: Record<string, unknown>
): void {
  let parsedBody: unknown = undefined;
  const trimmed = bodyText.trim();
  if (trimmed) {
    try {
      parsedBody = JSON.parse(trimmed);
    } catch {
      parsedBody = undefined;
    }
  }
  console.error(`[Kemio Router] ${endpoint} returned HTTP ${status}`, {
    status,
    responseBody: parsedBody ?? (trimmed || '<empty body>'),
    requestSummary: payload ? summarizePayloadForLog(payload) : undefined,
  });
}

/**
 * Single client module for all calls to the Kemio Router backend.
 * Default base URL: https://kemio-router.onrender.com
 */
export const KEMIO_ROUTER_BASE_URL = (
  import.meta.env.VITE_KEMIO_ROUTER_URL || 'https://kemio-router.onrender.com'
).replace(/\/+$/, '');

export class KemioApiError extends Error {
  status?: number;
  isAbort: boolean;
  isTimeout: boolean;

  constructor(
    message: string,
    opts: { status?: number; isAbort?: boolean; isTimeout?: boolean } = {}
  ) {
    super(message);
    this.name = 'KemioApiError';
    this.status = opts.status;
    this.isAbort = Boolean(opts.isAbort);
    this.isTimeout = Boolean(opts.isTimeout);
  }
}

function combineSignals(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
    didTimeout: () => timedOut,
  };
}

function createInactivityAbort(
  externalSignal: AbortSignal | undefined,
  inactivityMs: number
): {
  signal: AbortSignal;
  reset: () => void;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;
  let timer: number | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const reset = () => {
    clearTimer();
    timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('SSE inactivity timeout', 'TimeoutError'));
    }, inactivityMs);
  };

  const onExternalAbort = () => {
    clearTimer();
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      reset();
    }
  } else {
    reset();
  }

  return {
    signal: controller.signal,
    reset,
    cleanup: () => {
      clearTimer();
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
    didTimeout: () => timedOut,
  };
}

function inferCodeLanguage(block: string): string {
  const langParam = block.match(
    /<parameter(?:\s*=\s*["']?(?:language|lang)["']?|\s+name\s*=\s*["'](?:language|lang)["'])\s*>([\s\S]*?)<\/parameter>/i
  );
  if (langParam && langParam[1].trim()) {
    const raw = langParam[1].trim().toLowerCase();
    if (/^[a-z0-9_+-]+$/.test(raw)) return raw;
  }

  const fnMatch = block.match(
    /<function(?:\s*=\s*["']?([^"'>\s]+)["']?|\s+name\s*=\s*["']([^"']+)["'])/i
  );
  const fnName = (fnMatch?.[1] || fnMatch?.[2] || '').toLowerCase();
  if (!fnName) return '';
  if (fnName.includes('python') || fnName.includes('pyodide') || /(^|[_-])py($|[_-])/.test(fnName)) {
    return 'python';
  }
  if (fnName.includes('typescript') || /(^|[_-])ts($|[_-])/.test(fnName)) return 'typescript';
  if (fnName.includes('javascript') || fnName.includes('node') || /(^|[_-])js($|[_-])/.test(fnName)) {
    return 'javascript';
  }
  if (fnName.includes('html')) return 'html';
  if (fnName.includes('css')) return 'css';
  if (fnName.includes('bash') || fnName.includes('shell') || /(^|[_-])sh($|[_-])/.test(fnName)) {
    return 'bash';
  }
  if (fnName.includes('sql')) return 'sql';
  if (fnName.includes('json')) return 'json';
  return '';
}

function formatCodeBlockFromXml(innerBlock: string): string {
  const codeOpenRegex =
    /<parameter(?:\s*=\s*["']?code["']?|\s+name\s*=\s*["']code["'])\s*>/i;
  const openMatch = codeOpenRegex.exec(innerBlock);
  if (!openMatch) return '';

  const afterOpen = innerBlock.slice(openMatch.index + openMatch[0].length);
  const closeIdx = afterOpen.search(/<\/parameter\s*>/i);
  const rawCode = (closeIdx === -1 ? afterOpen : afterOpen.slice(0, closeIdx))
    .replace(/^\r?\n/, '')
    .replace(/\r?\n$/, '');

  if (!rawCode.trim()) return '';
  const lang = inferCodeLanguage(innerBlock);
  return `\n\n\`\`\`${lang}\n${rawCode}\n\`\`\`\n\n`;
}

/**
 * Strips <tool_call>...</tool_call> XML blocks from assistant replies (including
 * incomplete trailing blocks during streaming). If a <parameter=code> block is
 * present inside a tool call, converts it into a normal fenced markdown code block.
 */
export function sanitizeToolCallXml(text: string): string {
  if (!text) return text;
  if (!/<tool_call\b/i.test(text)) return text;

  // 1. Replace complete <tool_call>...</tool_call> blocks
  let cleaned = text.replace(/<tool_call\b[^>]*>([\s\S]*?)<\/tool_call\s*>/gi, (_full, inner: string) =>
    formatCodeBlockFromXml(inner)
  );

  // 2. Handle an incomplete trailing <tool_call>... block while streaming
  cleaned = cleaned.replace(/<tool_call\b[^>]*>([\s\S]*)$/i, (_full, inner: string) =>
    formatCodeBlockFromXml(inner)
  );

  // Collapse excessive blank lines created by stripped blocks without touching single/double newlines
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n');
  return cleaned.trimStart();
}

function extractString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  return undefined;
}

function extractThinking(data: Record<string, unknown>): string | undefined {
  return (
    extractString(data.thinking) ||
    extractString(data.reasoning) ||
    extractString(data.reasoning_content) ||
    extractString(data.thought) ||
    extractString(data.thoughts)
  );
}

function extractAudioUrl(data: Record<string, unknown>): string | undefined {
  const direct =
    extractString(data.url) ||
    extractString(data.audio_url) ||
    extractString(data.audioUrl) ||
    extractString(data.tts_url) ||
    extractString(data.voice_url);
  if (!direct) return undefined;
  if (/^https?:\/\//i.test(direct) || direct.startsWith('data:') || direct.startsWith('blob:')) {
    return direct;
  }
  return `${KEMIO_ROUTER_BASE_URL}${direct.startsWith('/') ? '' : '/'}${direct}`;
}

function extractAudioBase64(data: Record<string, unknown>): string | undefined {
  const raw =
    extractString(data.audio_base64) ||
    extractString(data.audioBase64) ||
    extractString(data.audio);
  if (!raw) return undefined;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return undefined;
  return raw;
}

function parseChatPayload(payload: unknown): KemioChatResponse {
  if (typeof payload === 'string') {
    return { reply: payload, raw: payload };
  }

  if (!payload || typeof payload !== 'object') {
    return { reply: '', raw: payload };
  }

  const data = payload as Record<string, unknown>;

  let reply =
    extractString(data.reply) ||
    extractString(data.response) ||
    extractString(data.answer) ||
    extractString(data.output) ||
    extractString(data.text) ||
    extractString(data.content);

  if (!reply && typeof data.message === 'string') {
    reply = data.message;
  } else if (!reply && data.message && typeof data.message === 'object') {
    const msgObj = data.message as Record<string, unknown>;
    reply = extractString(msgObj.content) || extractString(msgObj.text);
  }

  if (!reply && Array.isArray(data.choices) && data.choices.length > 0) {
    const first = data.choices[0] as Record<string, unknown>;
    const msg = first?.message as Record<string, unknown> | undefined;
    reply = extractString(msg?.content) || extractString(first?.text);
  }

  // Some backends wrap <think>...</think> inline inside the reply string
  let thinking = extractThinking(data);
  if (reply && !thinking) {
    const thinkMatch = reply.match(/<think>([\s\S]*?)<\/think>/i);
    if (thinkMatch) {
      thinking = thinkMatch[1].trim();
      reply = reply.replace(/<think>[\s\S]*?<\/think>/i, '').trim();
    }
  }

  const audioUrl = extractAudioUrl(data);
  const audioBase64 =
    extractAudioBase64(data) ||
    (typeof data.audio === 'string' && /^https?:\/\//i.test(data.audio)
      ? undefined
      : undefined);

  if (reply) {
    reply = sanitizeToolCallXml(reply);
  }

  return {
    reply: reply ?? '',
    thinking,
    model: extractString(data.model) || extractString(data.model_used) || extractString(data.provider),
    tier: extractString(data.tier) || extractString(data.selected_tier),
    audioUrl:
      audioUrl ||
      (typeof data.audio === 'string' && /^https?:\/\//i.test(data.audio)
        ? data.audio
        : undefined),
    audioBase64,
    tools_used: Array.isArray(data.tools_used) ? data.tools_used : undefined,
    artifacts: Array.isArray(data.artifacts) ? data.artifacts : undefined,
    sources: Array.isArray(data.sources) ? data.sources : undefined,
    raw: payload,
  };
}

function buildReadableError(status: number, bodyText: string): string {
  const trimmed = bodyText.trim();
  if (trimmed) {
    try {
      const json = JSON.parse(trimmed) as Record<string, unknown>;
      const rawDetail = json.detail ?? json.error ?? json.message;
      if (typeof rawDetail === 'string' && rawDetail.trim()) {
        return `Kemio returned an error (HTTP ${status}): ${rawDetail.trim()}`;
      }
      if (rawDetail !== undefined && rawDetail !== null) {
        return `Kemio returned an error (HTTP ${status}): ${JSON.stringify(rawDetail).slice(0, 300)}`;
      }
    } catch {
      // Plain-text / non-JSON error body (skip dumping raw HTML pages to the user)
      if (!/<html\b|<!doctype\b/i.test(trimmed)) {
        const snippet = trimmed.replace(/\s+/g, ' ').slice(0, 260);
        return `Kemio returned an error (HTTP ${status}): ${snippet}`;
      }
    }
  }

  if (status >= 500) {
    return `Kemio's AI server is temporarily unavailable (HTTP ${status}). The backend may be busy or restarting — please try again in a moment.`;
  }
  return `Request failed (HTTP ${status}). Please try again.`;
}

function buildUnreachableError(): string {
  return 'Could not reach Kemio right now. The server may be starting up or offline — please try again in a moment.';
}

function buildTimeoutError(timeoutMs: number): string {
  return `Kemio's AI backend timed out after ${Math.round(timeoutMs / 1000)}s. The GPU server may be busy or temporarily offline — please try again in a moment.`;
}

/**
 * Sends a multi-turn chat request to POST /chat on kemio-router.onrender.com.
 * Always sends the canonical { message, messages, tier, enable_thinking, max_tokens, voice_reply } body.
 * When a camera/screen frame is provided, attaches `image` and gracefully retries
 * without `image` if the router rejects it (400/422/500).
 */
export async function sendChat(
  req: KemioChatRequest,
  signal?: AbortSignal,
  timeoutMs = 75_000
): Promise<KemioChatResponse> {
  const coreBody = buildCanonicalChatBody(req);

  const reqImages = Array.isArray((req as { images?: unknown }).images)
    ? ((req as { images?: string[] }).images || []).filter(Boolean)
    : [];
  const allImages = [
    ...(req.frameDataUrl ? [req.frameDataUrl] : []),
    ...reqImages,
  ];
  const bodyWithFrame =
    allImages.length > 0
      ? { ...coreBody, image: allImages[0], images: allImages }
      : coreBody;

  const attempt = async (payload: Record<string, unknown>) => {
    const { signal: combinedSignal, cleanup, didTimeout } = combineSignals(signal, timeoutMs);
    try {
      const response = await fetch(`${KEMIO_ROUTER_BASE_URL}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: combinedSignal,
      });

      const text = await response.text();
      if (!response.ok) {
        logRouterHttpError('POST /chat', response.status, text, payload);
        return { ok: false as const, status: response.status, text };
      }

      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        parsed = text;
      }

      return { ok: true as const, data: parseChatPayload(parsed) };
    } catch (err) {
      if (didTimeout()) {
        console.error(`[Kemio Router] POST /chat timed out after ${Math.round(timeoutMs / 1000)}s`);
        throw new KemioApiError(buildTimeoutError(timeoutMs), { isTimeout: true });
      }
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new KemioApiError('Generation stopped.', { isAbort: true });
      }
      console.error('[Kemio Router] POST /chat network error:', err);
      throw new KemioApiError(buildUnreachableError());
    } finally {
      cleanup();
    }
  };

  const first = await attempt(bodyWithFrame);
  if (first.ok) {
    return first.data;
  }

  // If the router rejects or crashes on the optional image field,
  // retry cleanly with only the canonical 6 core fields so the user still gets an answer.
  const hasFrame = Boolean(req?.frameDataUrl || (bodyWithFrame as any)?.image);
  if (hasFrame && (first.status === 400 || first.status === 422 || first.status === 500)) {
    const retry = await attempt(coreBody);
    if (retry.ok) {
      return { ...retry.data, frameNotAccepted: true };
    }
    throw new KemioApiError(buildReadableError(retry.status, retry.text), {
      status: retry.status,
    });
  }

  throw new KemioApiError(buildReadableError(first.status, first.text), {
    status: first.status,
  });
}

export interface StreamChatCallbacks {
  onStatus?: (status: string) => void;
  onToken?: (token: string, accumulated: string) => void;
  onDone?: (payload: KemioStreamDonePayload) => void;
  onError?: (errorMessage: string) => void;
}

function shouldInsertSpaceBetween(
  prev: string,
  next: string,
  insideCodeFence: boolean,
  repairedSoFar: string
): boolean {
  if (!prev || !next) return false;
  if (/\s$/.test(prev) || /^\s/.test(next)) return false;
  if (prev.endsWith('```') || next.startsWith('```')) return false;
  if (prev.endsWith('`') || next.startsWith('`')) return false;

  if (insideCodeFence) {
    // Inside code blocks, only separate adjacent identifier/keyword tokens.
    return /[A-Za-z0-9_]$/.test(prev) && /^[A-Za-z0-9_]/.test(next);
  }

  // Keep consecutive Markdown heading hashes attached (`#` + `#` -> `##`),
  // but ALWAYS separate heading hashes from heading text (`#` + `Project` -> `# Project`).
  if (/^#{1,6}$/.test(prev)) {
    return !/^#/.test(next);
  }

  // Keep opening brackets/quotes/slashes/hyphens attached to the next token.
  if (/[([{"'/—–-]$/.test(prev)) return false;

  // Keep bold/italic markers attached when opening, but allow space after closing markers.
  if (/(\*\*|__|\*|_)$/.test(prev)) {
    const marker = prev.endsWith('**')
      ? '**'
      : prev.endsWith('__')
        ? '__'
        : prev.slice(-1);
    const occurrences =
      marker === '**'
        ? (repairedSoFar.match(/\*\*/g) || []).length
        : marker === '__'
          ? (repairedSoFar.match(/__/g) || []).length
          : marker === '*'
            ? (repairedSoFar.match(/(?<!\*)\*(?!\*)/g) || []).length
            : (repairedSoFar.match(/(?<!_)_(?!_)/g) || []).length;
    if (occurrences % 2 === 1) return false;
  }

  // Never add space before closing punctuation, contractions, hyphens, slashes
  if (/^[.,!?;:)\]}'"/\-—–]/.test(next)) return false;
  if (/^'(?:s|t|re|ve|ll|d|m)\b/i.test(next)) return false;
  // Keep markdown closing markers attached when following non-whitespace
  if (/^\*{1,3}$/.test(next) || /^_{1,3}$/.test(next)) return false;
  return true;
}

export function createStreamTokenAssembler() {
  const rawTokens: string[] = [];
  let hasBoundarySpace = false;
  let repairedText = '';
  let fenceCount = 0;

  return {
    push(token: string): string {
      rawTokens.push(token);
      if (!hasBoundarySpace && /^[ \t]|[ \t]$/.test(token)) {
        // Backend preserves spaces natively (standard BPE stream) — keep exact raw concat.
        hasBoundarySpace = true;
      }

      if (hasBoundarySpace) {
        return rawTokens.join('');
      }

      const prev = rawTokens.length >= 2 ? rawTokens[rawTokens.length - 2] : '';
      const insideCodeFence = fenceCount % 2 === 1;
      if (shouldInsertSpaceBetween(prev, token, insideCodeFence, repairedText)) {
        repairedText += ` ${token}`;
      } else {
        repairedText += token;
      }

      const newFences = (token.match(/```/g) || []).length;
      fenceCount += newFences;
      return repairedText;
    },
    getText(): string {
      return hasBoundarySpace ? rawTokens.join('') : repairedText;
    },
  };
}

let streamRejectsRoutingFields = false;
const STREAM_UNAVAILABLE_KEY = 'kemio_stream_unavailable';
let streamEndpointUnavailable =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_DISABLE_CHAT_STREAM === 'true' ||
  (() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(STREAM_UNAVAILABLE_KEY) === '1';
    } catch {
      return false;
    }
  })();

function markStreamUnavailable(): void {
  streamEndpointUnavailable = true;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(STREAM_UNAVAILABLE_KEY, '1');
    }
  } catch {
    // ignore storage restrictions
  }
}

/**
 * Primary SSE streaming client for standard text chats via POST /chat/stream.
 * Falls back to POST /chat ONLY when /chat/stream returns HTTP 404 or 405.
 * Never performs automatic retry loops on 503 or other non-200 errors.
 */
export async function streamChat(
  req: KemioStreamRequest,
  callbacks: StreamChatCallbacks,
  signal?: AbortSignal,
  inactivityTimeoutMs = 90_000
): Promise<KemioStreamDonePayload> {
  const reqImages = Array.isArray((req as { images?: unknown }).images)
    ? ((req as { images?: string[] }).images || []).filter(Boolean)
    : [];

  const runFallbackChat = async (): Promise<KemioStreamDonePayload> => {
    const fallbackReq = {
      ...buildCanonicalChatBody({
        message: req.message,
        messages: req.messages,
        tier: req.tier,
        enable_thinking: req.enable_thinking,
        max_tokens: req.max_tokens,
        voice_reply: req.voice_reply,
        maxHistoryMessages: req.maxHistoryMessages,
      }),
      ...(reqImages.length > 0 ? { image: reqImages[0], images: reqImages } : {}),
    } as KemioChatRequest;
    const fallback = await sendChat(fallbackReq, signal);
    const donePayload: KemioStreamDonePayload = {
      reply: sanitizeToolCallXml(fallback.reply),
      thinking: fallback.thinking,
      model: fallback.model,
      tier: fallback.tier,
      tools_used: fallback.tools_used,
      artifacts: fallback.artifacts,
      sources: fallback.sources,
    };
    callbacks.onDone?.(donePayload);
    return donePayload;
  };

  if (streamEndpointUnavailable) {
    return runFallbackChat();
  }

  const {
    signal: combinedSignal,
    reset: resetInactivity,
    cleanup,
    didTimeout,
  } = createInactivityAbort(signal, inactivityTimeoutMs);

  const cleanMessage = String(req.message ?? '').trim();
  const baseStreamBody = {
    message: cleanMessage,
    messages: normalizeWireMessages(req.messages, cleanMessage, req.maxHistoryMessages),
    max_tokens: req.max_tokens ?? 512,
    temperature: req.temperature ?? 0.7,
    deep: req.deep ?? false,
  };
  const includeRoutingFields =
    !streamRejectsRoutingFields &&
    (req.tier !== undefined || req.enable_thinking !== undefined);
  const streamBody = includeRoutingFields
    ? {
        ...baseStreamBody,
        ...(req.tier !== undefined ? { tier: normalizeTier(req.tier) } : {}),
        ...(req.enable_thinking !== undefined
          ? { enable_thinking: Boolean(req.enable_thinking) }
          : {}),
      }
    : baseStreamBody;

  const fetchStream = (body: Record<string, unknown>) =>
    fetch(`${KEMIO_ROUTER_BASE_URL}/chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(
          Array.isArray((req as { images?: unknown }).images) &&
            (req as { images?: string[] }).images!.length > 0
            ? {
                ...body,
                image: (req as { images?: string[] }).images![0],
                images: (req as { images?: string[] }).images,
              }
            : body
        ),
      signal: combinedSignal,
    });

  let response: Response;
  try {
    response = await fetchStream(streamBody);
    // If /chat/stream enforces a strict schema that rejects tier/enable_thinking, retry once without them.
    if (response.status === 422 && includeRoutingFields) {
      streamRejectsRoutingFields = true;
      response = await fetchStream(baseStreamBody);
    }
    resetInactivity();
  } catch (err) {
    cleanup();
    if (didTimeout()) {
      console.error(`[Kemio Router] POST /chat/stream timed out after ${Math.round(inactivityTimeoutMs / 1000)}s`);
      throw new KemioApiError(buildTimeoutError(inactivityTimeoutMs), { isTimeout: true });
    }
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new KemioApiError('Generation stopped.', { isAbort: true });
    }
    console.error('[Kemio Router] POST /chat/stream network error:', err);
    throw new KemioApiError(buildUnreachableError());
  }

  // Fallback to POST /chat ONLY on HTTP 404 or 405, and cache unavailability
  if (response.status === 404 || response.status === 405) {
    markStreamUnavailable();
    cleanup();
    return runFallbackChat();
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    logRouterHttpError('POST /chat/stream', response.status, errText, streamBody);
    cleanup();
    throw new KemioApiError(buildReadableError(response.status, errText), {
      status: response.status,
    });
  }

  if (!response.body) {
    const text = await response.text().catch(() => '');
    cleanup();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = text;
    }
    const parsedReply = parseChatPayload(parsed);
    const donePayload: KemioStreamDonePayload = {
      reply: sanitizeToolCallXml(parsedReply.reply),
      thinking: parsedReply.thinking,
      model: parsedReply.model,
      tier: parsedReply.tier,
      tools_used: parsedReply.tools_used,
      artifacts: parsedReply.artifacts,
      sources: parsedReply.sources,
    };
    callbacks.onDone?.(donePayload);
    return donePayload;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const tokenAssembler = createStreamTokenAssembler();
  let buffer = '';
  let finished = false;
  let finalPayload: KemioStreamDonePayload | null = null;
  let streamError: string | null = null;

  const processLine = (rawLine: string) => {
    if (finished || streamError) return;
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;

    const dataStr = line.slice(5).trim();
    if (!dataStr) return;
    if (dataStr === '[DONE]') {
      const donePayload: KemioStreamDonePayload = {
        reply: sanitizeToolCallXml(tokenAssembler.getText()),
      };
      finalPayload = donePayload;
      finished = true;
      callbacks.onDone?.(donePayload);
      return;
    }

    let evt: Record<string, unknown>;
    try {
      const parsed = JSON.parse(dataStr) as unknown;
      if (!parsed || typeof parsed !== 'object') return;
      evt = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof evt.error === 'string' && evt.error.trim().length > 0) {
      streamError = evt.error.trim();
      callbacks.onError?.(streamError);
      return;
    }
    if (evt.error !== undefined && evt.error !== null && evt.error !== false && evt.error !== '') {
      streamError =
        typeof evt.error === 'object' ? JSON.stringify(evt.error) : String(evt.error);
      callbacks.onError?.(streamError);
      return;
    }

    const type = typeof evt.type === 'string' ? evt.type : '';

    if (type === 'status') {
      const statusText =
        extractString(evt.text) ||
        extractString(evt.status) ||
        extractString(evt.message) ||
        '';
      if (statusText) callbacks.onStatus?.(statusText);
      return;
    }

    const choiceDeltaContent = (() => {
      if (!Array.isArray(evt.choices) || evt.choices.length === 0) return '';
      const first = evt.choices[0] as Record<string, unknown> | undefined;
      const delta = first?.delta as Record<string, unknown> | undefined;
      return typeof delta?.content === 'string' ? delta.content : '';
    })();

    const extractedToken =
      typeof evt.token === 'string'
        ? evt.token
        : typeof evt.text === 'string'
          ? evt.text
          : typeof evt.delta === 'string'
            ? evt.delta
            : typeof evt.content === 'string'
              ? evt.content
              : choiceDeltaContent;

    if (type === 'token' || (!type && extractedToken.length > 0)) {
      if (extractedToken.length > 0) {
        const nextText = tokenAssembler.push(extractedToken);
        callbacks.onToken?.(extractedToken, sanitizeToolCallXml(nextText));
      }
      return;
    }

    if (type === 'done' || evt.done === true) {
      const doneReply = extractString(evt.reply) ?? extractString(evt.response);
      const assembled = tokenAssembler.getText();
      const rawReply = doneReply && doneReply.trim().length > 0 ? doneReply : assembled;
      const donePayload: KemioStreamDonePayload = {
        reply: sanitizeToolCallXml(rawReply),
        thinking: extractThinking(evt),
        model: extractString(evt.model) || extractString(evt.model_used),
        tier: extractString(evt.tier) || extractString(evt.selected_tier),
        tools_used: Array.isArray(evt.tools_used) ? evt.tools_used : undefined,
        artifacts: Array.isArray(evt.artifacts) ? evt.artifacts : undefined,
        sources: Array.isArray(evt.sources) ? evt.sources : undefined,
      };
      finalPayload = donePayload;
      finished = true;
      callbacks.onDone?.(donePayload);
    }
  };

  try {
    while (!finished && !streamError) {
      const { value, done } = await reader.read();
      if (done) break;
      resetInactivity();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
        if (finished || streamError) break;
      }
    }

    if (!finished && !streamError) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
          if (finished || streamError) break;
        }
      }
    }

    if (streamError) {
      void reader.cancel().catch(() => undefined);
      throw new KemioApiError(streamError);
    }

    if (finalPayload) {
      return finalPayload;
    }

    const implicitDone: KemioStreamDonePayload = {
      reply: sanitizeToolCallXml(tokenAssembler.getText()),
    };
    callbacks.onDone?.(implicitDone);
    return implicitDone;
  } catch (err) {
    if (err instanceof KemioApiError) throw err;
    if (didTimeout()) {
      throw new KemioApiError(
        `No stream data received for ${Math.round(inactivityTimeoutMs / 1000)}s from ${KEMIO_ROUTER_BASE_URL}/chat/stream.`,
        { isTimeout: true }
      );
    }
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new KemioApiError('Generation stopped.', { isAbort: true });
    }
    const detail = err instanceof Error && err.message ? err.message : String(err);
    throw new KemioApiError(`Stream error calling ${KEMIO_ROUTER_BASE_URL}/chat/stream: ${detail}`);
  } finally {
    cleanup();
  }
}

export interface SynthesizeTtsResult {
  blob?: Blob;
  audioUrl?: string;
  filename?: string;
  mime?: string;
  cached?: boolean;
  isBinary?: boolean;
  status?: number;
}

/**
 * Calls POST /tts on kemio-router.onrender.com.
 * Primary format: raw binary `audio/mpeg` (or `audio/*` / `application/octet-stream`).
 * Legacy fallback: JSON `{ url: "/files/...", filename, mime, cached }` or base64 audio.
 */
export async function synthesizeTts(
  text: string,
  options: { voice?: string; speed?: number; signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<SynthesizeTtsResult> {
  const { signal: combinedSignal, cleanup, didTimeout } = combineSignals(
    options.signal,
    options.timeoutMs ?? 8_000
  );

  const payload: Record<string, unknown> = { text };
  if (options.voice) payload.voice = options.voice;
  if (typeof options.speed === 'number' && Number.isFinite(options.speed)) {
    payload.speed = options.speed;
  }

  try {
    const response = await fetch(`${KEMIO_ROUTER_BASE_URL}/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg, audio/*, application/octet-stream, application/json',
      },
      body: JSON.stringify(payload),
      signal: combinedSignal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      logRouterHttpError('POST /tts', response.status, errText, {
        textLength: text.length,
        voice: options.voice,
        speed: options.speed,
      });
      throw new KemioApiError(buildReadableError(response.status, errText), {
        status: response.status,
      });
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    if (
      contentType.includes('audio/') ||
      contentType.includes('application/octet-stream')
    ) {
      const blob = await response.blob();
      if (!blob.size) {
        throw new KemioApiError('Router /tts returned empty audio.');
      }
      return {
        blob,
        mime: contentType || blob.type || 'audio/mpeg',
        isBinary: true,
        status: response.status,
      };
    }

    if (contentType.includes('application/json')) {
      const json = (await response.json()) as Record<string, unknown>;
      const filename = extractString(json.filename);
      const mime = extractString(json.mime);
      const cached = typeof json.cached === 'boolean' ? json.cached : undefined;

      const url = extractAudioUrl(json);
      if (url) {
        return {
          audioUrl: url,
          filename,
          mime,
          cached,
          isBinary: false,
          status: response.status,
        };
      }

      const b64 = extractAudioBase64(json);
      if (b64) {
        return {
          blob: base64ToAudioBlob(b64, mime || 'audio/mpeg'),
          filename,
          mime,
          cached,
          isBinary: true,
          status: response.status,
        };
      }

      throw new KemioApiError('Router /tts returned JSON without audio data.');
    }

    // Fallback when content-type header is omitted or non-standard
    const blob = await response.blob();
    if (!blob.size) {
      throw new KemioApiError('Router /tts returned empty audio.');
    }
    return {
      blob,
      mime: contentType || blob.type || 'audio/mpeg',
      isBinary: true,
      status: response.status,
    };
  } catch (err) {
    if (err instanceof KemioApiError) throw err;
    if (didTimeout()) {
      throw new KemioApiError('Router /tts timed out.', { isTimeout: true });
    }
    if (options.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new KemioApiError('Speech playback stopped.', { isAbort: true });
    }
    const detail = err instanceof Error && err.message ? err.message : String(err);
    throw new KemioApiError(`Network error calling ${KEMIO_ROUTER_BASE_URL}/tts: ${detail}`);
  } finally {
    cleanup();
  }
}

export function base64ToAudioBlob(input: string, defaultMime = 'audio/mpeg'): Blob {
  let mime = defaultMime;
  let clean = input.trim();

  if (clean.startsWith('data:')) {
    const match = clean.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      mime = match[1];
      clean = match[2];
    }
  }

  const binary = window.atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Optional lightweight wake/health check to help warm up the Render router on demand.
 */
export async function pingRouter(signal?: AbortSignal): Promise<boolean> {
  const { signal: combinedSignal, cleanup } = combineSignals(signal, 15_000);
  try {
    const res = await fetch(`${KEMIO_ROUTER_BASE_URL}/`, {
      method: 'GET',
      signal: combinedSignal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    cleanup();
  }
}
