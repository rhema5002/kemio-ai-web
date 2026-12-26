import { KemioApiError, synthesizeTts, type SynthesizeTtsResult } from './kemioClient';
import {
  extractCompleteSentences,
  resolveVoiceForSpeech,
  sanitizeForSpeech,
  sanitizeStreamingBuffer,
} from './speech';
import type { KemioVoicePreset } from '../types/kemio';

export type LiveVoiceSource = 'none' | 'kemio' | 'browser-fallback';

export interface LiveVoiceQueueOptions {
  voice?: string;
  speechVoiceUri?: string;
  speechPreset?: KemioVoicePreset;
  speechRate?: number;
  ttsTimeoutMs?: number;
  maxConcurrentTts?: number;
  onSourceChange?: (source: LiveVoiceSource) => void;
  onStart?: (source: LiveVoiceSource) => void;
  onCaption?: (segment: string) => void;
  onEnd?: () => void;
  onError?: (notice: string) => void;
}

interface QueueEntry {
  spokenText: string;
  captionSegment: string;
  key: string;
}

const DEFAULT_TTS_TIMEOUT_MS = 8000;
const DEFAULT_MAX_CONCURRENT_TTS = 2;
const DEFAULT_MIN_SENTENCE_CHARS = 12;
const DEFAULT_SOFT_MAX_CLAUSE_CHARS = 120;

const LIVE_ERROR_REPLY_PATTERNS: RegExp[] = [
  /^error\b/i,
  /\bgpu worker offline\b/i,
  /\binternal server error\b/i,
  /^request failed\b/i,
  /^service unavailable\b/i,
  /^bad gateway\b/i,
  /^gateway timeout\b/i,
  /\bhttp\s*(?:500|502|503|504)\b/i,
  /^(?:500|502|503|504)\b/,
  /^kemio returned an error\b/i,
  /^kemio's ai (?:server is temporarily unavailable|backend timed out)/i,
  /^could not reach kemio right now/i,
  /^i received an empty response from the router/i,
  /^stream error calling\b/i,
  /^no stream data received\b/i,
];

/**
 * Returns true when a Live assistant reply is empty (or blank after speech sanitization)
 * or represents a backend/router error message that should not be sent to POST /tts.
 */
export function isUnusableLiveReply(rawText: string | null | undefined): boolean {
  if (typeof rawText !== 'string') return true;
  const trimmed = rawText.trim();
  if (!trimmed) return true;
  if (LIVE_ERROR_REPLY_PATTERNS.some((re) => re.test(trimmed))) return true;
  return sanitizeForSpeech(trimmed).trim().length === 0;
}

/**
 * Sentence-level streaming audio queue for Kemio Live backed by POST /tts
 * with N+1 parallel prefetching, concurrency cap (2), in-memory deduplication
 * keyed by `${voice}:${text.trim()}`, strict 8000ms timeout, single-sentence
 * browser speechSynthesis fallback, and epoch-based barge-in cancellation.
 */
export class LiveVoiceQueue {
  private voice: string;
  private speechVoiceUri?: string;
  private speechPreset: KemioVoicePreset;
  private speechRate: number;
  private ttsTimeoutMs: number;
  private maxConcurrentTts: number;

  private onSourceChange?: (source: LiveVoiceSource) => void;
  private onStart?: (source: LiveVoiceSource) => void;
  private onCaption?: (segment: string) => void;
  private onEnd?: () => void;
  private onError?: (notice: string) => void;

  // Session-scoped dedupe cache: `${voice}:${speed}:${text.trim()}` -> in-flight or resolved TTS result
  private ttsCache = new Map<string, Promise<SynthesizeTtsResult | null>>();
  private resolvedKeys = new Set<string>();
  private failureReasons = new Map<string, string>();

  private sessionEpoch = 0;
  private turnAbort: AbortController | null = null;
  private streamFinished = false;
  private consumedLength = 0;
  private lastRawText = '';

  private pending: QueueEntry[] = [];
  private isPlaying = false;
  private turnStarted = false;
  private endedNotified = false;

  private currentAudio: HTMLAudioElement | null = null;
  private currentObjectUrl: string | null = null;
  private currentLoadTimer: number | null = null;
  private currentUtterance: SpeechSynthesisUtterance | null = null;
  private currentSettle: (() => void) | null = null;

  private activeTtsFetches = 0;
  private fetchWaitQueue: Array<() => void> = [];

  constructor(options: LiveVoiceQueueOptions = {}) {
    this.voice = options.voice || options.speechPreset || 'natural';
    this.speechVoiceUri = options.speechVoiceUri;
    this.speechPreset = options.speechPreset ?? 'natural';
    this.speechRate = options.speechRate ?? 1.0;
    this.ttsTimeoutMs = options.ttsTimeoutMs ?? DEFAULT_TTS_TIMEOUT_MS;
    this.maxConcurrentTts = Math.max(1, options.maxConcurrentTts ?? DEFAULT_MAX_CONCURRENT_TTS);

    this.onSourceChange = options.onSourceChange;
    this.onStart = options.onStart;
    this.onCaption = options.onCaption;
    this.onEnd = options.onEnd;
    this.onError = options.onError;
  }

  public updateOptions(
    options: Pick<
      LiveVoiceQueueOptions,
      'voice' | 'speechVoiceUri' | 'speechPreset' | 'speechRate'
    >
  ): void {
    this.speechPreset = options.speechPreset ?? this.speechPreset;
    this.voice = options.voice || options.speechPreset || this.voice;
    this.speechVoiceUri = options.speechVoiceUri;
    if (typeof options.speechRate === 'number') {
      this.speechRate = options.speechRate;
    }
  }

  public getEpoch(): number {
    return this.sessionEpoch;
  }

  /**
   * Begins a fresh assistant turn after cancelling any prior in-flight playback or fetches.
   * Returns the new sessionEpoch for callers that want to correlate callbacks.
   */
  public beginTurn(): number {
    this.interrupt();
    this.turnAbort = new AbortController();
    this.streamFinished = false;
    this.consumedLength = 0;
    this.lastRawText = '';
    this.turnStarted = false;
    this.endedNotified = false;
    return this.sessionEpoch;
  }

  /**
   * Feed the full accumulated SSE text so far. Any newly completed sentences
   * terminated by `.`, `!`, `?`, or `\n` are enqueued and synthesized immediately.
   */
  public pushAccumulated(fullText: string, epoch = this.sessionEpoch): void {
    if (epoch !== this.sessionEpoch || this.streamFinished) return;
    this.processBuffer(fullText, false, epoch);
  }

  /**
   * Flush any trailing partial sentence when the stream finishes (or enqueue the
   * full reply for non-streaming turns such as image/frame requests).
   */
  public finish(finalFullText?: string, epoch = this.sessionEpoch): void {
    if (epoch !== this.sessionEpoch || this.streamFinished) return;
    this.streamFinished = true;
    const source =
      typeof finalFullText === 'string' && finalFullText.length >= this.lastRawText.length
        ? finalFullText
        : this.lastRawText;
    if (source) {
      this.processBuffer(source, true, epoch);
    }
    this.maybeNotifyEnded(epoch);
  }

  /**
   * Print-first-then-speak flow: sends one single POST /tts request for the complete
   * reply after generation finishes, skipping empty or error responses.
   */
  public speakFullReply(fullText: string, epoch = this.sessionEpoch): void {
    if (epoch !== this.sessionEpoch || this.streamFinished) return;
    this.streamFinished = true;
    this.lastRawText = fullText;

    if (isUnusableLiveReply(fullText)) {
      console.log('[LiveVoice] Skipping POST /tts for empty or error reply');
      this.maybeNotifyEnded(epoch);
      return;
    }

    const spokenText = sanitizeForSpeech(fullText).trim();
    const captionSegment = fullText.replace(/\s+/g, ' ').trim();
    if (!spokenText) {
      console.log('[LiveVoice] Skipping POST /tts for empty sanitized reply');
      this.maybeNotifyEnded(epoch);
      return;
    }

    this.pending.push({
      spokenText,
      captionSegment,
      key: this.makeKey(spokenText),
    });

    if (!this.isPlaying) {
      void this.playNext(epoch);
    }
  }

  /**
   * Immediately cancels in-flight /tts requests, pauses current <audio>,
   * clears the pending queue, and cancels window.speechSynthesis.
   * Preserves successfully resolved session cache entries for instant replay.
   */
  public interrupt(): void {
    this.sessionEpoch += 1;
    this.streamFinished = true;

    if (this.turnAbort) {
      this.turnAbort.abort();
      this.turnAbort = null;
    }

    this.pending = [];
    this.fetchWaitQueue = [];
    // Immediately evict in-flight aborted entries so repeated phrases in the next turn refetch cleanly.
    for (const key of Array.from(this.ttsCache.keys())) {
      if (!this.resolvedKeys.has(key)) {
        this.ttsCache.delete(key);
        this.failureReasons.delete(key);
      }
    }
    this.isPlaying = false;
    this.turnStarted = false;
    this.endedNotified = true;
    this.consumedLength = 0;
    this.lastRawText = '';

    this.stopCurrentLoadTimer();
    this.stopCurrentAudio();
    this.stopCurrentSpeechSynthesis();

    if (this.currentSettle) {
      const settle = this.currentSettle;
      this.currentSettle = null;
      settle();
    }

    this.onSourceChange?.('none');
  }

  /**
   * Tears down active playback/requests and clears session cache on overlay close.
   */
  public dispose(): void {
    this.interrupt();
    this.ttsCache.clear();
    this.resolvedKeys.clear();
    this.failureReasons.clear();
  }

  private makeKey(text: string): string {
    return `${this.voice}:${this.speechRate}:${text.trim()}`;
  }

  private stopCurrentLoadTimer(): void {
    if (this.currentLoadTimer !== null) {
      window.clearTimeout(this.currentLoadTimer);
      this.currentLoadTimer = null;
    }
  }

  private stopCurrentAudio(): void {
    if (this.currentAudio) {
      const audio = this.currentAudio;
      this.currentAudio = null;
      // Detach handlers first so clearing src cannot trigger a spurious fallback error.
      audio.onplay = null;
      audio.onplaying = null;
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.src = '';
        audio.load();
      } catch {
        // ignore audio teardown errors
      }
    }
    if (this.currentObjectUrl) {
      try {
        URL.revokeObjectURL(this.currentObjectUrl);
      } catch {
        // ignore revoke errors
      }
      this.currentObjectUrl = null;
    }
  }

  private stopCurrentSpeechSynthesis(): void {
    if (this.currentUtterance) {
      this.currentUtterance.onstart = null;
      this.currentUtterance.onend = null;
      this.currentUtterance.onerror = null;
      this.currentUtterance = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore synthesis cancel errors
      }
    }
  }

  private processBuffer(fullText: string, flush: boolean, epoch: number): void {
    if (epoch !== this.sessionEpoch) return;
    this.lastRawText = fullText;
    const clean = sanitizeStreamingBuffer(fullText);
    if (clean.length < this.consumedLength) {
      this.consumedLength = clean.length;
    }
    const pendingSlice = clean.slice(this.consumedLength);
    if (!pendingSlice) return;

    const { sentences, consumed } = extractCompleteSentences(pendingSlice, flush, {
      minChars: DEFAULT_MIN_SENTENCE_CHARS,
      softMaxChars: DEFAULT_SOFT_MAX_CLAUSE_CHARS,
    });
    if (consumed > 0) {
      this.consumedLength += consumed;
    }

    for (const raw of sentences) {
      this.enqueueSentence(raw, epoch);
    }
  }

  private enqueueSentence(rawSegment: string, epoch: number): void {
    if (epoch !== this.sessionEpoch) return;
    const spokenText = sanitizeForSpeech(rawSegment).trim();
    if (!spokenText) return;
    const captionSegment = rawSegment.replace(/\s+/g, ' ').trim();

    this.pending.push({
      spokenText,
      captionSegment,
      key: this.makeKey(spokenText),
    });

    if (!this.isPlaying) {
      void this.playNext(epoch);
    } else {
      // Download queued sentence Blobs in parallel (up to maxConcurrentTts = 2).
      this.pumpPrefetch(epoch);
    }
  }

  private runWithConcurrency<T>(epoch: number, task: () => Promise<T>): Promise<T | null> {
    if (epoch !== this.sessionEpoch) return Promise.resolve(null);

    return new Promise<T | null>((resolve) => {
      const execute = () => {
        if (epoch !== this.sessionEpoch) {
          resolve(null);
          this.drainFetchWaitQueue();
          return;
        }
        this.activeTtsFetches += 1;
        task()
          .then(resolve, () => resolve(null))
          .finally(() => {
            this.activeTtsFetches = Math.max(0, this.activeTtsFetches - 1);
            this.drainFetchWaitQueue();
            if (epoch === this.sessionEpoch) {
              this.pumpPrefetch(epoch);
            }
          });
      };

      if (this.activeTtsFetches < this.maxConcurrentTts) {
        execute();
      } else {
        this.fetchWaitQueue.push(execute);
      }
    });
  }

  private drainFetchWaitQueue(): void {
    while (
      this.activeTtsFetches < this.maxConcurrentTts &&
      this.fetchWaitQueue.length > 0
    ) {
      const next = this.fetchWaitQueue.shift();
      next?.();
    }
  }

  private fetchSentenceTts(
    spokenText: string,
    key: string,
    epoch: number
  ): Promise<SynthesizeTtsResult | null> {
    if (epoch !== this.sessionEpoch) return Promise.resolve(null);

    const existing = this.ttsCache.get(key);
    if (existing) {
      return existing;
    }

    const signal = this.turnAbort?.signal;
    const promise: Promise<SynthesizeTtsResult | null> = this.runWithConcurrency(
      epoch,
      async () => {
        if (epoch !== this.sessionEpoch || signal?.aborted) {
          return null;
        }
        try {
          const result = await synthesizeTts(spokenText, {
            voice: this.voice,
            speed: this.speechRate,
            signal,
            timeoutMs: this.ttsTimeoutMs,
          });
          console.log(
            `[LiveVoice] POST /tts -> status=${result.status ?? 'ok'} binary=${Boolean(
              result.isBinary
            )}${typeof result.cached === 'boolean' ? ` cached=${result.cached}` : ''}`
          );
          if (!result.audioUrl && !result.blob) {
            this.failureReasons.set(key, 'POST /tts returned no audio payload');
            return null;
          }
          this.failureReasons.delete(key);
          this.resolvedKeys.add(key);
          return result;
        } catch (err) {
          if (epoch === this.sessionEpoch && !signal?.aborted) {
            const statusLabel =
              err instanceof KemioApiError && typeof err.status === 'number'
                ? err.status
                : err instanceof KemioApiError && err.isTimeout
                  ? 'timeout'
                  : 'error';
            const reason =
              err instanceof KemioApiError && err.isTimeout
                ? `POST /tts timed out after ${this.ttsTimeoutMs}ms`
                : err instanceof KemioApiError && typeof err.status === 'number'
                  ? `POST /tts HTTP ${err.status}`
                  : err instanceof Error && err.message
                    ? err.message
                    : 'POST /tts network error';
            this.failureReasons.set(key, reason);
            console.log(`[LiveVoice] POST /tts -> status=${statusLabel}`, err);
          }
          return null;
        }
      }
    ).then((result) => {
      // Never poison the cache with aborted or failed requests so later sentences retry /tts.
      if (!result && this.ttsCache.get(key) === promise) {
        this.ttsCache.delete(key);
        this.resolvedKeys.delete(key);
      }
      return result;
    });

    this.ttsCache.set(key, promise);
    return promise;
  }

  private pumpPrefetch(epoch: number): void {
    if (epoch !== this.sessionEpoch) return;
    let remainingSlots = Math.max(0, this.maxConcurrentTts - this.activeTtsFetches);
    if (remainingSlots === 0) return;

    for (const entry of this.pending) {
      if (remainingSlots <= 0) break;
      if (this.ttsCache.has(entry.key)) continue;
      void this.fetchSentenceTts(entry.spokenText, entry.key, epoch);
      remainingSlots -= 1;
    }
  }

  private async playNext(epoch: number): Promise<void> {
    if (epoch !== this.sessionEpoch) return;

    const entry = this.pending.shift();
    if (!entry) {
      this.isPlaying = false;
      this.maybeNotifyEnded(epoch);
      return;
    }

    this.isPlaying = true;

    // Fire POST /tts for sentence N right away.
    const startedAt = Date.now();
    const wasAlreadyResolved = this.resolvedKeys.has(entry.key);
    const ttsPromise = this.fetchSentenceTts(entry.spokenText, entry.key, epoch);

    // Immediately prefetch upcoming sentences in parallel (capped at maxConcurrentTts = 2).
    this.pumpPrefetch(epoch);

    const ttsResult = await ttsPromise;
    if (epoch !== this.sessionEpoch) return;

    if (ttsResult && (ttsResult.audioUrl || ttsResult.blob)) {
      const loadTimeoutMs = wasAlreadyResolved || ttsResult.blob
        ? this.ttsTimeoutMs
        : Math.max(500, this.ttsTimeoutMs - (Date.now() - startedAt));

      const playOutcome = await this.playHtmlAudio(ttsResult, entry, epoch, loadTimeoutMs);
      if (epoch !== this.sessionEpoch) return;
      if (!playOutcome.ok) {
        await this.playWithBrowserFallback(
          entry,
          epoch,
          playOutcome.reason || 'Audio playback failed'
        );
      }
    } else {
      // Single-sentence fallback — backend /tts stays enabled for subsequent sentences.
      const reason = this.failureReasons.get(entry.key) || 'POST /tts unavailable';
      this.failureReasons.delete(entry.key);
      await this.playWithBrowserFallback(entry, epoch, reason);
    }

    if (epoch !== this.sessionEpoch) return;
    void this.playNext(epoch);
  }

  private playHtmlAudio(
    result: SynthesizeTtsResult,
    entry: QueueEntry,
    epoch: number,
    loadTimeoutMs: number
  ): Promise<{ ok: boolean; reason?: string }> {
    if (epoch !== this.sessionEpoch) return Promise.resolve({ ok: false, reason: 'interrupted' });

    let src = result.audioUrl;
    let objectUrl: string | null = null;
    if (result.blob) {
      try {
        objectUrl = URL.createObjectURL(result.blob);
        src = objectUrl;
      } catch (err) {
        return Promise.resolve({
          ok: false,
          reason: err instanceof Error ? err.message : 'Failed to create audio object URL',
        });
      }
    }
    if (!src) {
      return Promise.resolve({ ok: false, reason: 'Missing audio source' });
    }

    return new Promise<{ ok: boolean; reason?: string }>((resolve) => {
      let settled = false;
      let startedPlayback = false;
      let activeObjectUrl: string | null = objectUrl;

      const revokeOwnedObjectUrl = () => {
        if (!activeObjectUrl) return;
        const urlToRevoke = activeObjectUrl;
        activeObjectUrl = null;
        if (this.currentObjectUrl === urlToRevoke) {
          this.currentObjectUrl = null;
        }
        try {
          URL.revokeObjectURL(urlToRevoke);
        } catch {
          // ignore revoke errors
        }
      };

      const finish = (ok: boolean, reason?: string) => {
        if (settled) return;
        settled = true;
        this.currentSettle = null;
        this.stopCurrentLoadTimer();
        revokeOwnedObjectUrl();
        if (this.currentAudio === audio) {
          this.stopCurrentAudio();
        }
        resolve({ ok, reason });
      };

      const audio = new Audio(src);
      audio.preload = 'auto';
      this.currentAudio = audio;
      this.currentObjectUrl = activeObjectUrl;
      this.currentSettle = () => finish(true);

      this.currentLoadTimer = window.setTimeout(() => {
        if (!startedPlayback && epoch === this.sessionEpoch) {
          finish(false, `Audio load timed out after ${loadTimeoutMs}ms`);
        }
      }, loadTimeoutMs);

      const handleStart = () => {
        if (settled || epoch !== this.sessionEpoch) {
          finish(false, 'interrupted');
          return;
        }
        if (startedPlayback) return;
        startedPlayback = true;
        this.stopCurrentLoadTimer();
        console.log('[TTS] Playing server MP3');
        this.onSourceChange?.('kemio');
        this.onCaption?.(entry.captionSegment);
        if (!this.turnStarted) {
          this.turnStarted = true;
          this.onStart?.('kemio');
        }
        // Keep upcoming sentences prefetched as soon as sentence N begins playing.
        this.pumpPrefetch(epoch);
      };

      audio.onplay = handleStart;
      audio.onplaying = handleStart;

      audio.onended = () => {
        revokeOwnedObjectUrl();
        finish(true);
      };

      audio.onerror = () => {
        revokeOwnedObjectUrl();
        finish(false, 'HTMLAudioElement playback error');
      };

      audio.play().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        finish(false, `audio.play() rejected: ${msg}`);
      });
    });
  }

  private playWithBrowserFallback(
    entry: QueueEntry,
    epoch: number,
    reason: string
  ): Promise<void> {
    if (epoch !== this.sessionEpoch) return Promise.resolve();
    console.warn(`[TTS] Fallback to speechSynthesis: ${reason}`);
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.onError?.('Voice playback is not supported in this browser.');
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        this.currentSettle = null;
        if (this.currentUtterance === utterance) {
          this.currentUtterance = null;
        }
        resolve();
      };

      const resolved = resolveVoiceForSpeech(this.speechPreset, this.speechVoiceUri);
      const effectiveRate = Math.min(
        1.6,
        Math.max(0.7, this.speechRate * (1 + resolved.rateOffset))
      );

      const utterance = new SpeechSynthesisUtterance(entry.spokenText);
      if (resolved.voice) utterance.voice = resolved.voice;
      utterance.rate = effectiveRate;
      utterance.pitch = resolved.pitch;

      this.currentUtterance = utterance;
      this.currentSettle = finish;

      utterance.onstart = () => {
        if (settled || epoch !== this.sessionEpoch) return;
        this.onSourceChange?.('browser-fallback');
        this.onCaption?.(entry.captionSegment);
        if (!this.turnStarted) {
          this.turnStarted = true;
          this.onStart?.('browser-fallback');
        }
        // Keep upcoming sentences prefetching against backend /tts even during a fallback sentence.
        this.pumpPrefetch(epoch);
      };

      utterance.onend = () => {
        finish();
      };

      utterance.onerror = (event) => {
        if (event.error !== 'canceled' && event.error !== 'interrupted' && epoch === this.sessionEpoch) {
          this.onError?.('Browser speech playback hit an issue.');
        }
        finish();
      };

      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        window.speechSynthesis.speak(utterance);
      } catch {
        this.onError?.('Unable to start browser speech playback.');
        finish();
      }
    });
  }

  private maybeNotifyEnded(epoch: number): void {
    if (epoch !== this.sessionEpoch || this.endedNotified) return;
    if (this.streamFinished && !this.isPlaying && this.pending.length === 0) {
      this.endedNotified = true;
      this.onSourceChange?.('none');
      this.onEnd?.();
    }
  }
}
