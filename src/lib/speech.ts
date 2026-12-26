import { base64ToAudioBlob, synthesizeTts } from './kemioClient';
import type { KemioVoicePreset } from '../types/kemio';

export interface VoicePresetDefinition {
  value: KemioVoicePreset;
  label: string;
  pitch: number;
  rateOffset: number;
  preferredNames: string[];
}

export const VOICE_PRESETS: VoicePresetDefinition[] = [
  {
    value: 'natural',
    label: 'Kemio Natural',
    pitch: 1.0,
    rateOffset: 0,
    preferredNames: ['Aria', 'Google US English', 'Samantha'],
  },
  {
    value: 'warm',
    label: 'Kemio Warm',
    pitch: 0.97,
    rateOffset: -0.04,
    preferredNames: ['Jenny', 'Google UK English Female', 'Karen'],
  },
  {
    value: 'crisp',
    label: 'Kemio Crisp',
    pitch: 1.06,
    rateOffset: 0.04,
    preferredNames: ['Zira', 'Victoria', 'Google US English'],
  },
  {
    value: 'deep',
    label: 'Kemio Deep',
    pitch: 0.86,
    rateOffset: -0.05,
    preferredNames: ['Guy', 'Google UK English Male', 'Daniel'],
  },
  {
    value: 'velour',
    label: 'Kemio Velour',
    pitch: 0.9,
    rateOffset: -0.07,
    preferredNames: ['Christopher', 'Mark', 'Alex'],
  },
  {
    value: 'nova',
    label: 'Kemio Nova',
    pitch: 1.1,
    rateOffset: 0.05,
    preferredNames: ['Michelle', 'Tessa', 'Google US English'],
  },
  {
    value: 'sage',
    label: 'Kemio Sage',
    pitch: 0.92,
    rateOffset: -0.06,
    preferredNames: ['Steffan', 'David', 'Oliver'],
  },
  {
    value: 'pulse',
    label: 'Kemio Pulse',
    pitch: 1.02,
    rateOffset: 0.08,
    preferredNames: ['Eric', 'Google UK English Male', 'Google US English'],
  },
];

const HIGH_QUALITY_VOICE_RE = /natural|online|google/i;
const ENHANCED_VOICE_RE = /neural|enhanced|premium/i;

let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesListenerAttached = false;

function refreshCachedVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const next = window.speechSynthesis.getVoices();
  if (next.length > 0) {
    cachedVoices = next;
  }
  return cachedVoices.length > 0 ? cachedVoices : next;
}

function ensureVoicesListener(): void {
  if (voicesListenerAttached || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }
  voicesListenerAttached = true;
  refreshCachedVoices();
  try {
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      refreshCachedVoices();
    });
  } catch {
    // Fallback for older implementations
    window.speechSynthesis.onvoiceschanged = () => {
      refreshCachedVoices();
    };
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolvePresetVoice(
  voices: SpeechSynthesisVoice[],
  preset: KemioVoicePreset,
  explicitUri?: string
): { voice?: SpeechSynthesisVoice; pitch: number; rateOffset: number } {
  const def = VOICE_PRESETS.find((p) => p.value === preset) ?? VOICE_PRESETS[0];

  if (explicitUri) {
    const exact = voices.find((v) => v.voiceURI === explicitUri);
    if (exact) return { voice: exact, pitch: def.pitch, rateOffset: def.rateOffset };
  }

  const english = voices.filter((v) => /^en\b/i.test(v.lang));
  const pool = english.length > 0 ? english : voices;

  // Pass 1: Preferred voice names that are Natural / Online / Google variants.
  for (const preferred of def.preferredNames) {
    const re = new RegExp(escapeRegExp(preferred), 'i');
    const highQualityMatch = pool.find((v) => re.test(v.name) && HIGH_QUALITY_VOICE_RE.test(v.name));
    if (highQualityMatch) {
      return { voice: highQualityMatch, pitch: def.pitch, rateOffset: def.rateOffset };
    }
  }

  // Pass 2: Any remaining Natural / Online / Google voice before plain system voices?
  // First check direct preferred-name matches among remaining voices if no HQ preferred voice matched.
  for (const preferred of def.preferredNames) {
    const re = new RegExp(escapeRegExp(preferred), 'i');
    const directMatch = pool.find((v) => re.test(v.name));
    if (directMatch) {
      return { voice: directMatch, pitch: def.pitch, rateOffset: def.rateOffset };
    }
  }

  const matched =
    pool.find((v) => HIGH_QUALITY_VOICE_RE.test(v.name)) ||
    pool.find((v) => ENHANCED_VOICE_RE.test(v.name)) ||
    pool[0];

  return {
    voice: matched,
    pitch: def.pitch,
    rateOffset: def.rateOffset,
  };
}

const EMOJI_AND_PICTOGRAPH_RE =
  /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u200D\uFE0F]/gu;

/**
 * Strip Unicode emojis, pictographs, variation selectors (\uFE0F), ZWJs (\u200D),
 * and leftover markdown formatting characters so speechSynthesis never speaks them aloud.
 */
export function sanitizeForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(EMOJI_AND_PICTOGRAPH_RE, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/\*\*|__|`|#|>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strip common markdown markers and emojis so spoken output reads naturally. */
export function cleanTextForSpeech(raw: string): string {
  return sanitizeForSpeech(raw);
}

/** Keep original emojis intact for on-screen Live captions while tidying code fences and spacing. */
function splitCaptionSentences(raw: string): string[] {
  const display = raw
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!display) return [];
  const matches = display.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  return (matches ?? [display]).map((s) => s.trim()).filter(Boolean);
}

export function splitIntoSentences(text: string): string[] {
  const cleaned = sanitizeForSpeech(text);
  if (!cleaned) return [];
  const matches = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  return (matches ?? [cleaned]).map((s) => s.trim()).filter(Boolean);
}

export function getSpeechVoices(): SpeechSynthesisVoice[] {
  ensureVoicesListener();
  return refreshCachedVoices();
}

export function resolveVoiceForSpeech(
  preset: KemioVoicePreset = 'natural',
  explicitUri?: string
): { voice?: SpeechSynthesisVoice; pitch: number; rateOffset: number } {
  ensureVoicesListener();
  return resolvePresetVoice(refreshCachedVoices(), preset, explicitUri);
}

export interface SpeechController {
  cancel: () => void;
  pause: () => void;
  resume: () => void;
}

export interface SpeakOptions {
  text: string;
  useRouterTts: boolean;
  voiceUri?: string;
  voicePreset?: KemioVoicePreset;
  rate?: number;
  /** Optional audio already returned by POST /chat when voice_reply was true. */
  prefetchedAudioUrl?: string;
  prefetchedAudioBase64?: string;
  onStart?: () => void;
  onCaption?: (segment: string) => void;
  onEnd?: () => void;
  onError?: (notice: string) => void;
  onFallbackToBrowser?: (notice: string) => void;
}

/**
 * Plays spoken audio defaulting to browser speechSynthesis, with an explicit
 * opt-in path to POST /tts via kemioClient when `useRouterTts` is true.
 * Maps curated Kemio voice presets internally to the best matching speechSynthesis voice.
 * Returns a controller whose `cancel()` immediately barges in / stops playback.
 */
export function speakText(options: SpeakOptions): SpeechController {
  const {
    text,
    useRouterTts,
    voiceUri,
    voicePreset = 'natural',
    rate = 1.0,
    prefetchedAudioUrl,
    prefetchedAudioBase64,
    onStart,
    onCaption,
    onEnd,
    onError,
    onFallbackToBrowser,
  } = options;

  let cancelled = false;
  let paused = false;
  let usingBrowserSynth = false;
  let pendingNextSentence = false;
  let speakNextRef: (() => void) | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let objectUrl: string | null = null;
  let captionTimer: number | null = null;
  let voiceWaitCleanup: (() => void) | null = null;
  const abortController = new AbortController();

  const cleanupTimers = () => {
    if (captionTimer !== null) {
      window.clearInterval(captionTimer);
      captionTimer = null;
    }
    if (voiceWaitCleanup) {
      voiceWaitCleanup();
      voiceWaitCleanup = null;
    }
  };

  const cleanupAudio = () => {
    cleanupTimers();
    if (audioEl) {
      audioEl.pause();
      audioEl.src = '';
      audioEl = null;
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    paused = false;
    pendingNextSentence = false;
    speakNextRef = null;
    abortController.abort();
    cleanupAudio();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore synthesis cancel errors
      }
    }
  };

  const pause = () => {
    if (cancelled || paused) return;
    paused = true;
    if (audioEl) {
      try {
        audioEl.pause();
      } catch {
        // ignore
      }
    }
    if (usingBrowserSynth && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.pause();
      } catch {
        // ignore
      }
    }
  };

  const resume = () => {
    if (cancelled || !paused) return;
    paused = false;
    if (audioEl) {
      void audioEl.play().catch(() => {
        // ignore resume errors
      });
    }
    if (usingBrowserSynth && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      if (pendingNextSentence && speakNextRef) {
        pendingNextSentence = false;
        speakNextRef();
        return;
      }
      try {
        window.speechSynthesis.resume();
      } catch {
        // ignore
      }
    }
  };

  const playWithBrowserSynthesis = () => {
    if (cancelled) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onError?.('Voice playback is not supported in this browser.');
      onEnd?.();
      return;
    }

    const captionSegments = splitCaptionSentences(text);
    const hasSpokenContent = sanitizeForSpeech(text).length > 0;
    if (!captionSegments.length || !hasSpokenContent) {
      onEnd?.();
      return;
    }

    ensureVoicesListener();
    usingBrowserSynth = true;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }

    const startSpeakingWithVoices = (voices: SpeechSynthesisVoice[]) => {
      if (cancelled) return;
      const resolved = resolvePresetVoice(voices, voicePreset, voiceUri);
      const effectiveRate = Math.min(1.6, Math.max(0.7, rate * (1 + resolved.rateOffset)));

      let idx = 0;
      let started = false;

      const speakNext = () => {
        if (cancelled) return;
        if (paused) {
          pendingNextSentence = true;
          return;
        }
        if (idx >= captionSegments.length) {
          onEnd?.();
          return;
        }

        const captionSegment = captionSegments[idx];
        idx += 1;
        const spokenText = sanitizeForSpeech(captionSegment);
        if (!spokenText) {
          speakNext();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(spokenText);
        if (resolved.voice) utterance.voice = resolved.voice;
        utterance.rate = effectiveRate;
        utterance.pitch = resolved.pitch;

        utterance.onstart = () => {
          if (cancelled) return;
          if (!started) {
            started = true;
            onStart?.();
          }
          onCaption?.(captionSegment);
        };

        utterance.onend = () => {
          if (cancelled) return;
          if (paused) {
            pendingNextSentence = true;
            return;
          }
          speakNext();
        };

        utterance.onerror = (event) => {
          if (cancelled || event.error === 'canceled' || event.error === 'interrupted') {
            return;
          }
          onError?.('Browser speech playback hit an issue.');
          onEnd?.();
        };

        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          onError?.('Unable to start browser speech playback.');
          onEnd?.();
        }
      };

      speakNextRef = speakNext;
      speakNext();
    };

    const initialVoices = refreshCachedVoices();
    if (initialVoices.length > 0) {
      startSpeakingWithVoices(initialVoices);
      return;
    }

    // Wait briefly for voiceschanged so Natural / Online / Google voices resolve reliably.
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (voiceWaitCleanup) {
        voiceWaitCleanup();
        voiceWaitCleanup = null;
      }
      if (cancelled) return;
      startSpeakingWithVoices(refreshCachedVoices());
    };

    const onVoicesChanged = () => finish();
    const timer = window.setTimeout(finish, 450);

    try {
      window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged);
    } catch {
      // ignore if unsupported
    }

    voiceWaitCleanup = () => {
      window.clearTimeout(timer);
      try {
        window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged);
      } catch {
        // ignore
      }
    };
  };

  const playHtmlAudio = (src: string, revokeAfter: boolean) => {
    if (cancelled) {
      if (revokeAfter) URL.revokeObjectURL(src);
      return;
    }

    if (revokeAfter) objectUrl = src;
    const audio = new Audio(src);
    audioEl = audio;

    const sentences = splitIntoSentences(text);
    let audioStarted = false;

    audio.onplay = () => {
      if (cancelled) {
        cleanupAudio();
        return;
      }
      if (audioStarted) return;
      audioStarted = true;
      onStart?.();
      if (sentences.length > 0) {
        onCaption?.(sentences[0]);
        const estDurationMs =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration * 1000
            : Math.max(2000, text.length * 55);
        const perSentence = Math.max(1200, estDurationMs / sentences.length);
        let sIdx = 1;
        captionTimer = window.setInterval(() => {
          if (cancelled || sIdx >= sentences.length) {
            cleanupTimers();
            return;
          }
          if (paused) return;
          onCaption?.(sentences[sIdx]);
          sIdx += 1;
        }, perSentence);
      }
    };

    audio.onended = () => {
      if (cancelled) return;
      cleanupAudio();
      onEnd?.();
    };

    audio.onerror = () => {
      if (cancelled) return;
      cleanupAudio();
      onFallbackToBrowser?.('Audio stream failed — switched to browser voice.');
      playWithBrowserSynthesis();
    };

    audio.play().catch(() => {
      if (cancelled) return;
      cleanupAudio();
      onFallbackToBrowser?.('Autoplay blocked or audio unavailable — switched to browser voice.');
      playWithBrowserSynthesis();
    });
  };

  const run = async () => {
    if (useRouterTts && prefetchedAudioUrl) {
      playHtmlAudio(prefetchedAudioUrl, false);
      return;
    }
    if (useRouterTts && prefetchedAudioBase64) {
      try {
        const blob = base64ToAudioBlob(prefetchedAudioBase64);
        playHtmlAudio(URL.createObjectURL(blob), true);
        return;
      } catch {
        // fall through
      }
    }

    if (useRouterTts) {
      const cleaned = cleanTextForSpeech(text);
      if (!cleaned) {
        onEnd?.();
        return;
      }
      try {
        const result = await synthesizeTts(cleaned, { signal: abortController.signal });
        if (cancelled) return;
        if (result.audioUrl) {
          playHtmlAudio(result.audioUrl, false);
          return;
        }
        if (result.blob) {
          playHtmlAudio(URL.createObjectURL(result.blob), true);
          return;
        }
        throw new Error('Missing audio payload');
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Router /tts unavailable.';
        onFallbackToBrowser?.(`${msg} Using browser voice instead.`);
        playWithBrowserSynthesis();
        return;
      }
    }

    playWithBrowserSynthesis();
  };

  void run();
  return { cancel, pause, resume };
}

const COMMON_ABBREV_RE = /\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|no|approx|est)\.$/i;

export function sanitizeStreamingBuffer(raw: string): string {
  let cleaned = raw;
  // Remove completed <think>...</think> blocks and suppress unclosed trailing <think>
  if (cleaned.includes('<think')) {
    cleaned = cleaned.replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, '');
    cleaned = cleaned.replace(/<think\b[^>]*>[\s\S]*$/i, '');
  }
  // Remove completed fenced code blocks and suppress unclosed trailing fences
  if (cleaned.includes('```')) {
    cleaned = cleaned.replace(/```[\s\S]*?```/g, ' ');
    cleaned = cleaned.replace(/```[\s\S]*$/g, '');
  }
  return cleaned;
}

export interface ExtractSentencesOptions {
  minChars?: number;
  softMaxChars?: number;
}

const CLAUSE_BOUNDARY_RE = /[,;:—–](?=\s)/g;

export function extractCompleteSentences(
  text: string,
  flush: boolean,
  options: ExtractSentencesOptions = {}
): { sentences: string[]; consumed: number } {
  const minChars = options.minChars ?? 0;
  const softMaxChars = options.softMaxChars ?? 0;
  const sentences: string[] = [];
  let cursor = 0;

  // Split on sentence-ending punctuation (. ! ?) followed by whitespace/newline, or on newlines.
  const boundaryRe = /[.!?]+(?=\s)|[\n]+/g;
  boundaryRe.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = boundaryRe.exec(text)) !== null) {
    const endIdx = match.index + match[0].length;
    const candidate = text.slice(cursor, endIdx).trim();

    if (!candidate) {
      cursor = endIdx;
      continue;
    }

    if (match[0].startsWith('.') && COMMON_ABBREV_RE.test(candidate)) {
      continue;
    }

    if (match[0] === '.' && /^\d+\.$/.test(candidate)) {
      continue;
    }

    // Wait for more text when a sentence fragment is shorter than minChars (unless flushing).
    if (!flush && minChars > 0 && candidate.length < minChars) {
      continue;
    }

    let nextCursor = endIdx;
    while (nextCursor < text.length && /\s/.test(text[nextCursor])) {
      nextCursor += 1;
    }

    sentences.push(candidate);
    cursor = nextCursor;
    boundaryRe.lastIndex = nextCursor;
  }

  // If no sentence boundary arrived yet and the buffer exceeds softMaxChars,
  // slice at a natural comma/clause boundary so first TTS audio starts immediately.
  if (!flush && softMaxChars > 0) {
    while (text.length - cursor >= softMaxChars) {
      const remaining = text.slice(cursor);
      let splitEnd = -1;

      CLAUSE_BOUNDARY_RE.lastIndex = 0;
      let clauseMatch: RegExpExecArray | null;
      while ((clauseMatch = CLAUSE_BOUNDARY_RE.exec(remaining)) !== null) {
        const end = clauseMatch.index + clauseMatch[0].length;
        const piece = remaining.slice(0, end).trim();
        if (piece.length >= Math.max(1, minChars)) {
          splitEnd = end;
        }
        if (end >= softMaxChars + 40) break;
      }

      // Hard fallback if a long run-on chunk has no clause punctuation at all.
      if (splitEnd === -1 && remaining.length >= softMaxChars + 40) {
        const wsIdx = remaining.lastIndexOf(' ', softMaxChars + 40);
        if (wsIdx >= Math.max(1, minChars)) {
          splitEnd = wsIdx;
        }
      }

      if (splitEnd === -1) break;

      const clause = remaining.slice(0, splitEnd).trim();
      let nextCursor = cursor + splitEnd;
      while (nextCursor < text.length && /\s/.test(text[nextCursor])) {
        nextCursor += 1;
      }
      if (clause) {
        sentences.push(clause);
      }
      cursor = nextCursor;
    }
  }

  if (flush) {
    const tail = text.slice(cursor).trim();
    if (tail) {
      sentences.push(tail);
      cursor = text.length;
    }
  }

  return { sentences, consumed: cursor };
}

export interface StreamingSpeechQueueOptions {
  voiceUri?: string;
  voicePreset?: KemioVoicePreset;
  rate?: number;
  onStart?: () => void;
  onCaption?: (segment: string) => void;
  onEnd?: () => void;
  onError?: (notice: string) => void;
}

export interface StreamingSpeechQueue {
  pushAccumulated: (fullText: string) => void;
  finish: (finalFullText?: string) => void;
  cancel: () => void;
}

/**
 * Low-latency streaming speech queue for Kemio Live.
 * Buffers incoming SSE text until each sentence boundary (., !, ?, or \n) and
 * immediately passes each sentence to window.speechSynthesis.speak(...) in order
 * without waiting for the full reply to finish generating.
 */
export function createStreamingSpeechQueue(
  options: StreamingSpeechQueueOptions
): StreamingSpeechQueue {
  const {
    voiceUri,
    voicePreset = 'natural',
    rate = 1.0,
    onStart,
    onCaption,
    onEnd,
    onError,
  } = options;

  let cancelled = false;
  let streamFinished = false;
  let endedNotified = false;
  let started = false;
  let consumedLength = 0;
  let lastRawText = '';
  let inFlightCount = 0;
  // Retain active utterance objects so Chromium does not GC them before onstart/onend fire.
  const activeUtterances = new Set<SpeechSynthesisUtterance>();

  ensureVoicesListener();

  const notifyEndedOnce = () => {
    if (cancelled || endedNotified) return;
    endedNotified = true;
    onEnd?.();
  };

  const enqueueSentence = (rawSegment: string) => {
    if (cancelled) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      if (!endedNotified) {
        onError?.('Voice playback is not supported in this browser.');
      }
      return;
    }

    const spokenText = sanitizeForSpeech(rawSegment);
    if (!spokenText) return;
    const captionSegment = rawSegment.replace(/\s+/g, ' ').trim();

    const voices = refreshCachedVoices();
    const resolved = resolvePresetVoice(voices, voicePreset, voiceUri);
    const effectiveRate = Math.min(1.6, Math.max(0.7, rate * (1 + resolved.rateOffset)));

    const utterance = new SpeechSynthesisUtterance(spokenText);
    if (resolved.voice) utterance.voice = resolved.voice;
    utterance.rate = effectiveRate;
    utterance.pitch = resolved.pitch;

    inFlightCount += 1;
    activeUtterances.add(utterance);

    utterance.onstart = () => {
      if (cancelled) return;
      if (!started) {
        started = true;
        onStart?.();
      }
      if (captionSegment) {
        onCaption?.(captionSegment);
      }
    };

    const settle = () => {
      activeUtterances.delete(utterance);
      if (cancelled) return;
      inFlightCount = Math.max(0, inFlightCount - 1);
      if (streamFinished && inFlightCount === 0) {
        notifyEndedOnce();
      }
    };

    utterance.onend = () => {
      settle();
    };

    utterance.onerror = (event) => {
      if (event.error !== 'canceled' && event.error !== 'interrupted' && !cancelled) {
        onError?.('Browser speech playback hit an issue.');
      }
      settle();
    };

    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utterance);
    } catch {
      onError?.('Unable to start browser speech playback.');
      settle();
    }
  };

  const processBuffer = (fullText: string, flush: boolean) => {
    if (cancelled) return;
    lastRawText = fullText;
    const clean = sanitizeStreamingBuffer(fullText);
    if (clean.length < consumedLength) {
      // Upstream replaced/shorter text — clamp cursor safely.
      consumedLength = clean.length;
    }
    const pending = clean.slice(consumedLength);
    if (!pending) return;

    const { sentences, consumed } = extractCompleteSentences(pending, flush);
    if (consumed > 0) {
      consumedLength += consumed;
    }
    for (const sentence of sentences) {
      enqueueSentence(sentence);
    }
  };

  return {
    pushAccumulated(fullText: string) {
      if (cancelled || streamFinished) return;
      processBuffer(fullText, false);
    },

    finish(finalFullText?: string) {
      if (cancelled || streamFinished) return;
      streamFinished = true;
      const source =
        typeof finalFullText === 'string' && finalFullText.length >= lastRawText.length
          ? finalFullText
          : lastRawText;
      if (source) {
        processBuffer(source, true);
      }
      if (inFlightCount === 0) {
        notifyEndedOnce();
      }
    },

    cancel() {
      if (cancelled) return;
      cancelled = true;
      streamFinished = true;
      inFlightCount = 0;
      for (const utt of activeUtterances) {
        utt.onstart = null;
        utt.onend = null;
        utt.onerror = null;
      }
      activeUtterances.clear();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore synthesis cancel errors
        }
      }
    },
  };
}

