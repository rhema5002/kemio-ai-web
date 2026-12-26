import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Hand,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  RefreshCw,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  isUnusableLiveReply,
  LiveVoiceQueue,
  type LiveVoiceSource,
} from '../lib/liveVoiceQueue';
import { getSpeechVoices, VOICE_PRESETS } from '../lib/speech';
import type { ChatMessage, KemioSettings, KemioVoicePreset } from '../types/kemio';
import { KemioBrandMark, KemioOrbMark } from './KemioMarks';
import { RichMessage } from './RichMessage';

// Minimal cross-browser SpeechRecognition types
interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export type LivePhase = 'idle' | 'listening' | 'thinking' | 'speaking' | 'muted';

interface KemioLiveOverlayProps {
  open: boolean;
  messages: ChatMessage[];
  settings: KemioSettings;
  onUpdateSettings: (next: KemioSettings) => void;
  onClose: () => void;
  onSendLiveTurn: (
    text: string,
    opts: {
      frameDataUrl?: string;
      signal: AbortSignal;
      onToken?: (token: string, accumulated: string) => void;
    }
  ) => Promise<ChatMessage | null>;
}

function captureVideoFrame(video: HTMLVideoElement | null): string | undefined {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return undefined;
  }
  const maxWidth = 1024;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const width = Math.round(video.videoWidth * scale);
  const height = Math.round(video.videoHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.drawImage(video, 0, 0, width, height);
  try {
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return undefined;
  }
}

export function KemioLiveOverlay({
  open,
  messages,
  settings,
  onUpdateSettings,
  onClose,
  onSendLiveTurn,
}: KemioLiveOverlayProps) {
  const [phase, setPhase] = useState<LivePhase>('listening');
  const [voiceSource, setVoiceSource] = useState<LiveVoiceSource>('none');
  const [isMuted, setIsMuted] = useState(false);
  const [videoMode, setVideoMode] = useState<'none' | 'camera' | 'screen'>('none');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [capturedFrame, setCapturedFrame] = useState<string | null>(null);
  const [captionText, setCaptionText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [typedDraft, setTypedDraft] = useState('');
  const [whatsNextDraft, setWhatsNextDraft] = useState('');
  const [isTogglingMic, setIsTogglingMic] = useState(false);
  const [isTogglingCamera, setIsTogglingCamera] = useState(false);
  const [isTogglingScreen, setIsTogglingScreen] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [micSupported] = useState(() => Boolean(getSpeechRecognitionCtor()));
  const [screenShareSupported] = useState(
    () =>
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)
  );

  // Refs for fresh closures inside speech/audio callbacks
  const phaseRef = useRef<LivePhase>('listening');
  const isMutedRef = useRef(false);
  const settingsRef = useRef(settings);
  const videoModeRef = useRef<'none' | 'camera' | 'screen'>('none');
  const capturedFrameRef = useRef<string | null>(null);
  const optionsOpenRef = useRef(false);
  const selectedMicIdRef = useRef('');
  const isTogglingRef = useRef({ mic: false, camera: false, screen: false });
  const mountedRef = useRef(false);
  const closingRef = useRef(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const liveVoiceQueueRef = useRef<LiveVoiceQueue | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastSubmittedRef = useRef('');
  const highEnergyFramesRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const optionsPopoverRef = useRef<HTMLDivElement | null>(null);
  const optionsTopBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    settingsRef.current = settings;
    liveVoiceQueueRef.current?.updateOptions({
      voice: settings.voicePreset || 'natural',
      speechPreset: settings.voicePreset,
      speechVoiceUri: settings.speechVoiceUri,
      speechRate: settings.speechRate,
    });
  }, [settings]);

  useEffect(() => {
    videoModeRef.current = videoMode;
  }, [videoMode]);

  useEffect(() => {
    capturedFrameRef.current = capturedFrame;
  }, [capturedFrame]);

  useEffect(() => {
    optionsOpenRef.current = optionsOpen;
  }, [optionsOpen]);

  useEffect(() => {
    selectedMicIdRef.current = selectedMicId;
  }, [selectedMicId]);

  const refreshAudioDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === 'audioinput');
      if (mountedRef.current && !closingRef.current) {
        setAudioInputs(mics);
      }
    } catch (err) {
      console.error('[LiveUI] Failed to enumerate audio devices:', err);
    }
  }, []);

  const showNotice = useCallback((msg: string, durationMs = 4500) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, durationMs);
  }, []);

  const stopVideoStream = useCallback(() => {
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setVideoMode('none');
  }, []);

  const stopAudioMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => {
        t.enabled = false;
        t.stop();
      });
      audioStreamRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopRecognition = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      recognitionRef.current.onend = null;
      recognitionRef.current.onerror = null;
      recognitionRef.current.onresult = null;
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
  }, []);

  const interrupt = useCallback((keepReason = false) => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    liveVoiceQueueRef.current?.interrupt();
    highEnergyFramesRef.current = 0;
    setVoiceSource('none');
    if (!keepReason) {
      setCaptionText('');
    }
    if (!closingRef.current && mountedRef.current) {
      setPhase(isMutedRef.current ? 'muted' : 'listening');
    }
  }, []);

  const ensureLiveVoiceQueue = useCallback(() => {
    if (liveVoiceQueueRef.current) return liveVoiceQueueRef.current;
    const s = settingsRef.current;
    const queue = new LiveVoiceQueue({
      voice: s.voicePreset || 'natural',
      speechPreset: s.voicePreset,
      speechVoiceUri: s.speechVoiceUri,
      speechRate: s.speechRate,
      ttsTimeoutMs: 8000,
      maxConcurrentTts: 2,
      onSourceChange: (source) => {
        if (closingRef.current || !mountedRef.current) return;
        setVoiceSource(source);
      },
      onStart: (source) => {
        if (closingRef.current || !mountedRef.current) return;
        setVoiceSource(source);
        setPhase('speaking');
      },
      onCaption: (segment) => {
        if (closingRef.current || !mountedRef.current) return;
        setCaptionText(segment);
      },
      onError: (msg) => {
        if (closingRef.current || !mountedRef.current) return;
        showNotice(msg, 4500);
      },
      onEnd: () => {
        if (closingRef.current || !mountedRef.current) return;
        setVoiceSource('none');
        setPhase(isMutedRef.current ? 'muted' : 'listening');
        if (!isMutedRef.current) {
          startRecognitionRef.current();
        }
      },
    });
    liveVoiceQueueRef.current = queue;
    return queue;
  }, [showNotice]);

  const submitTurn = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      // Barge in cleanly if a previous response is still playing or generating
      interrupt(false);
      setInterimText('');
      setCaptionText(text);
      setPhase('thinking');

      let frameToSend = capturedFrameRef.current || undefined;
      if (
        !frameToSend &&
        settingsRef.current.autoAttachFrame &&
        videoModeRef.current !== 'none'
      ) {
        frameToSend = captureVideoFrame(videoRef.current);
      }

      // Clear pending manual snapshot once dispatched
      if (capturedFrameRef.current) {
        setCapturedFrame(null);
      }

      const controller = new AbortController();
      abortRef.current = controller;

      const queue = ensureLiveVoiceQueue();
      const epoch = queue.beginTurn();

      try {
        const assistantMsg = await onSendLiveTurn(text, {
          frameDataUrl: frameToSend,
          signal: controller.signal,
          onToken: (_token, accumulated) => {
            if (
              controller.signal.aborted ||
              closingRef.current ||
              !mountedRef.current ||
              queue.getEpoch() !== epoch
            ) {
              return;
            }
            // Print full reply first while keeping phase on Thinking... until audio plays.
            setCaptionText(accumulated);
          },
        });

        if (
          controller.signal.aborted ||
          closingRef.current ||
          !mountedRef.current ||
          queue.getEpoch() !== epoch
        ) {
          if (queue.getEpoch() === epoch) queue.interrupt();
          return;
        }

        if (!assistantMsg || !assistantMsg.content || !assistantMsg.content.trim()) {
          queue.interrupt();
          setVoiceSource('none');
          setPhase(isMutedRef.current ? 'muted' : 'listening');
          return;
        }

        if (assistantMsg.frameNotAccepted) {
          showNotice('Router answered using text only (image frame was not accepted).');
        }

        if (assistantMsg.error || isUnusableLiveReply(assistantMsg.content)) {
          queue.interrupt();
          setVoiceSource('none');
          setCaptionText(assistantMsg.content);
          if (assistantMsg.error) {
            showNotice(assistantMsg.content, 6000);
          }
          setPhase(isMutedRef.current ? 'muted' : 'listening');
          return;
        }

        // Speak once at the end using a single POST /tts binary MP3 response.
        setCaptionText(assistantMsg.content);
        queue.speakFullReply(assistantMsg.content, epoch);
      } catch (err) {
        if (queue.getEpoch() === epoch) {
          queue.interrupt();
        }
        if (!controller.signal.aborted && !closingRef.current && mountedRef.current) {
          console.error('[Kemio Live] Turn failed:', err);
          const fallback =
            err instanceof Error && err.message.trim()
              ? err.message
              : 'Could not reach Kemio right now. Please try again in a moment.';
          setVoiceSource('none');
          setCaptionText(fallback);
          showNotice(fallback, 6000);
          setPhase(isMutedRef.current ? 'muted' : 'listening');
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [ensureLiveVoiceQueue, interrupt, onSendLiveTurn, showNotice]
  );

  const startRecognitionRef = useRef<() => void>(() => {});

  const startRecognition = useCallback(() => {
    if (closingRef.current || !mountedRef.current || isMutedRef.current) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    stopRecognition();

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = navigator.language || 'en-US';

      rec.onresult = (event) => {
        if (closingRef.current || isMutedRef.current) return;

        let interim = '';
        let finalChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript || '';
          if (result.isFinal) {
            finalChunk += `${text} `;
          } else {
            interim += text;
          }
        }

        const cleanInterim = interim.trim();
        const cleanFinal = finalChunk.trim();

        // Automatic barge-in via speech recognition interim words
        if (
          settingsRef.current.autoBargeIn &&
          (cleanInterim.length > 2 || cleanFinal.length > 1) &&
          (phaseRef.current === 'speaking' || phaseRef.current === 'thinking')
        ) {
          interrupt(false);
        }

        if (cleanInterim) {
          setInterimText(cleanInterim);
          setCaptionText(cleanInterim);
        }

        if (cleanFinal && cleanFinal !== lastSubmittedRef.current) {
          lastSubmittedRef.current = cleanFinal;
          window.setTimeout(() => {
            if (lastSubmittedRef.current === cleanFinal) {
              lastSubmittedRef.current = '';
            }
          }, 1200);
          void submitTurn(cleanFinal);
        }
      };

      rec.onerror = (event) => {
        // Ignore harmless lifecycle/silence events
        if (event.error === 'no-speech' || event.error === 'aborted') {
          return;
        }
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          showNotice('Microphone permission blocked. You can still type in the transcript.');
          setIsMuted(true);
          setPhase('muted');
        }
      };

      rec.onend = () => {
        if (closingRef.current || !mountedRef.current || isMutedRef.current) return;
        restartTimerRef.current = window.setTimeout(() => {
          startRecognition();
        }, 280);
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      // Ignore already-started errors on mobile browsers
    }
  }, [interrupt, showNotice, stopRecognition, submitTurn]);

  useEffect(() => {
    startRecognitionRef.current = startRecognition;
  }, [startRecognition]);

  const startAudioMeter = useCallback(async (overrideDeviceId?: string): Promise<boolean> => {
    if (
      closingRef.current ||
      !mountedRef.current ||
      isMutedRef.current ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return false;
    }

    stopAudioMeter();
    const deviceId = (overrideDeviceId ?? selectedMicIdRef.current).trim();

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });
      if (closingRef.current || !mountedRef.current || isMutedRef.current) {
        stream.getTracks().forEach((t) => {
          t.enabled = false;
          t.stop();
        });
        return false;
      }

      audioStreamRef.current = stream;
      void refreshAudioDevices();

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return true;

      const ctx = new AudioCtx();
      audioContextRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.75;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        if (closingRef.current || !mountedRef.current) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          sum += data[i];
        }
        const avg = sum / data.length / 255;
        const normalized = Math.min(1, avg * 2.8);
        setAudioLevel(normalized);

        // Energy-based automatic barge-in when speaking (sustained voice threshold)
        if (
          settingsRef.current.autoBargeIn &&
          !isMutedRef.current &&
          phaseRef.current === 'speaking' &&
          normalized > 0.34
        ) {
          highEnergyFramesRef.current += 1;
          if (highEnergyFramesRef.current >= 5) {
            highEnergyFramesRef.current = 0;
            interrupt(false);
          }
        } else {
          highEnergyFramesRef.current = Math.max(0, highEnergyFramesRef.current - 1);
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
      return true;
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      console.error('[LiveUI] Microphone error:', err);
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        showNotice('Microphone permission blocked. Allow mic access in browser settings or type below.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        showNotice('No microphone found. Connect a mic or type in the bar below.');
      } else {
        showNotice('Microphone access unavailable — use the text bar below to chat.');
      }
      isMutedRef.current = true;
      setIsMuted(true);
      setPhase('muted');
      return false;
    }
  }, [interrupt, refreshAudioDevices, showNotice, stopAudioMeter]);

  const endLiveSession = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    mountedRef.current = false;

    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }

    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    if (liveVoiceQueueRef.current) {
      liveVoiceQueueRef.current.dispose();
      liveVoiceQueueRef.current = null;
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    stopRecognition();
    stopAudioMeter();
    stopVideoStream();

    setOptionsOpen(false);
    setShowTranscript(false);
    setCapturedFrame(null);
    setInterimText('');
    setCaptionText('');
    setTypedDraft('');
    setWhatsNextDraft('');
    setVoiceSource('none');
    setNotice(null);
    setIsMuted(false);
    isMutedRef.current = false;
    setPhase('listening');
    phaseRef.current = 'listening';
    isTogglingRef.current = { mic: false, camera: false, screen: false };

    onClose();
  }, [onClose, stopAudioMeter, stopRecognition, stopVideoStream]);

  // Lifecycle when Live overlay opens/closes
  useEffect(() => {
    if (!open) return;

    mountedRef.current = true;
    closingRef.current = false;
    isTogglingRef.current = { mic: false, camera: false, screen: false };
    setPhase('listening');
    setVoiceSource('none');
    setIsMuted(false);
    isMutedRef.current = false;
    setInterimText('');
    setCaptionText('');
    setNotice(null);
    setCapturedFrame(null);
    setOptionsOpen(false);
    setWhatsNextDraft('');
    setShowTranscript(window.innerWidth >= 1024);

    ensureLiveVoiceQueue();
    getSpeechVoices();
    void refreshAudioDevices();
    void startAudioMeter();
    startRecognition();

    const onDeviceChange = () => {
      void refreshAudioDevices();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (optionsOpenRef.current) {
          setOptionsOpen(false);
        } else {
          endLiveSession();
        }
      } else if (
        e.code === 'Space' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'BUTTON'
      ) {
        if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') {
          e.preventDefault();
          interrupt(false);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      closingRef.current = true;
      mountedRef.current = false;
      window.removeEventListener('keydown', onKeyDown);
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      liveVoiceQueueRef.current?.dispose();
      liveVoiceQueueRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      stopRecognition();
      stopAudioMeter();
      stopVideoStream();
    };
    // Intentionally tied to open state transitions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Dismiss Options popover on outside click
  useEffect(() => {
    if (!optionsOpen) return;
    void refreshAudioDevices();

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (optionsPopoverRef.current?.contains(target)) return;
      if (optionsTopBtnRef.current?.contains(target)) return;
      setOptionsOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [optionsOpen, refreshAudioDevices]);

  // Sync video element srcObject whenever mode changes
  useEffect(() => {
    if (videoRef.current && videoStreamRef.current && videoMode !== 'none') {
      videoRef.current.srcObject = videoStreamRef.current;
      void videoRef.current.play().catch((err) => {
        console.error('[LiveUI] Video preview play failed:', err);
      });
    }
  }, [videoMode]);

  // Scroll transcript to latest turn
  useEffect(() => {
    if (showTranscript) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, showTranscript]);

  const toggleMute = async () => {
    if (isTogglingRef.current.mic || closingRef.current) return;
    isTogglingRef.current.mic = true;
    setIsTogglingMic(true);

    try {
      const nextMuted = !isMutedRef.current;
      if (nextMuted) {
        isMutedRef.current = true;
        setIsMuted(true);
        stopRecognition();
        stopAudioMeter();
        setInterimText('');
        interrupt(false);
        setPhase('muted');
      } else {
        isMutedRef.current = false;
        setIsMuted(false);
        if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') {
          interrupt(false);
        }
        const ok = await startAudioMeter();
        if (ok && !closingRef.current && !isMutedRef.current) {
          startRecognition();
          setPhase('listening');
        }
      }
    } finally {
      isTogglingRef.current.mic = false;
      if (mountedRef.current && !closingRef.current) {
        setIsTogglingMic(false);
      }
    }
  };

  const handleSelectMicDevice = async (deviceId: string) => {
    setSelectedMicId(deviceId);
    selectedMicIdRef.current = deviceId;
    if (!isMutedRef.current && !closingRef.current) {
      await startAudioMeter(deviceId);
    }
  };

  const startCamera = async (requestedFacing: 'user' | 'environment') => {
    if (!navigator.mediaDevices?.getUserMedia) {
      console.error('[LiveUI] getUserMedia not available for camera');
      showNotice('Camera access is not available in this browser.');
      return;
    }
    stopVideoStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: requestedFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      if (closingRef.current || !mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      videoStreamRef.current = stream;
      setFacingMode(requestedFacing);
      setVideoMode('camera');
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          stopVideoStream();
        };
      }
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      console.error('[LiveUI] Camera error:', err);
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        showNotice('Camera permission denied. Allow camera access and retry.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        showNotice('No camera found on this device.');
      } else {
        showNotice('Could not open camera. Check camera permission and retry.');
      }
    }
  };

  const toggleCamera = async () => {
    if (isTogglingRef.current.camera || closingRef.current) return;
    isTogglingRef.current.camera = true;
    setIsTogglingCamera(true);
    try {
      if (videoModeRef.current === 'camera') {
        stopVideoStream();
      } else {
        await startCamera(facingMode);
      }
    } finally {
      isTogglingRef.current.camera = false;
      if (mountedRef.current && !closingRef.current) {
        setIsTogglingCamera(false);
      }
    }
  };

  const flipCamera = () => {
    if (isTogglingRef.current.camera || closingRef.current) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    void startCamera(nextFacing);
  };

  const toggleScreenShare = async () => {
    if (isTogglingRef.current.screen || closingRef.current) return;
    if (videoModeRef.current === 'screen') {
      stopVideoStream();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      console.error('[LiveUI] getDisplayMedia not supported');
      showNotice('Screen sharing is not supported on this device or browser.');
      return;
    }
    isTogglingRef.current.screen = true;
    setIsTogglingScreen(true);
    stopVideoStream();
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      if (closingRef.current || !mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      videoStreamRef.current = stream;
      setVideoMode('screen');
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          stopVideoStream();
        };
      }
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      if (errName !== 'AbortError' && errName !== 'NotAllowedError') {
        console.error('[LiveUI] Screen share error:', err);
        showNotice('Could not start screen sharing.');
      }
    } finally {
      isTogglingRef.current.screen = false;
      if (mountedRef.current && !closingRef.current) {
        setIsTogglingScreen(false);
      }
    }
  };

  const handleCaptureSnapshot = () => {
    const frame = captureVideoFrame(videoRef.current);
    if (!frame) {
      showNotice('Turn on camera or screen share first to capture a frame.');
      return;
    }
    setCapturedFrame(frame);
    showNotice('Frame captured — it will be sent with your next turn.', 3200);
  };

  const handleTypedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = typedDraft.trim();
    if (!text) return;
    setTypedDraft('');
    void submitTurn(text);
  };

  const handleWhatsNextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = whatsNextDraft.trim();
    if (!text) return;
    setWhatsNextDraft('');
    void submitTurn(text);
  };

  if (!open) return null;

  const isBusy = phase === 'thinking' || phase === 'speaking';
  const phaseLabel =
    phase === 'muted'
      ? 'Muted'
      : phase === 'thinking'
        ? 'Thinking...'
        : phase === 'speaking'
          ? 'Speaking'
          : 'Listening';

  const orbScale =
    phase === 'listening'
      ? 1 + audioLevel * 0.24
      : phase === 'speaking'
        ? 1.06
        : 1;

  const displayedCaption =
    phase === 'listening' && interimText ? interimText : captionText;

  return (
    <div
      className="animate-kemio-fade fixed inset-0 z-50 flex h-[100dvh] max-h-[100dvh] flex-col justify-between overflow-hidden bg-[var(--bg)] text-[var(--text)]"
      role="dialog"
      aria-modal="true"
      aria-label="Kemio Live"
    >
      {/* Subtle #38bdf8 / #a855f7 ambient studio field */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(56,189,248,0.12),rgba(168,85,247,0.08)_32%,transparent_60%)]"
      />

      {/* Clean Single-Row Top Bar (no squeezed status text or duplicate icons) */}
      <header className="relative z-20 flex min-h-[56px] shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-[var(--border)] bg-[var(--bg)]/90 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur-md sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <KemioBrandMark size={22} className="shrink-0" />
          <span className="truncate font-display text-[15px] font-semibold tracking-tight text-[var(--text)]">
            Kemio Live
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            ref={optionsTopBtnRef}
            type="button"
            onClick={() => setOptionsOpen((v) => !v)}
            className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border transition-colors ${
              optionsOpen
                ? 'border-[var(--incognito)] bg-[var(--surface-2)] text-[var(--text)]'
                : 'border-transparent text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]'
            }`}
            aria-label="Live options"
            aria-expanded={optionsOpen}
            title="Live options"
          >
            <SlidersHorizontal className="h-4.5 w-4.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium whitespace-nowrap transition-colors sm:px-2.5 ${
              showTranscript
                ? 'border-[var(--incognito)] bg-[var(--surface-2)] text-[var(--text)]'
                : 'border-transparent text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]'
            }`}
            aria-label={showTranscript ? 'Hide chat history' : 'Show chat history'}
          >
            <MessageSquare className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">History</span>
            <span className="tabular-nums text-[var(--dim)]">{messages.length}</span>
          </button>

          <button
            type="button"
            onClick={endLiveSession}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-transparent text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)]"
            aria-label="End Kemio Live"
            title="End Live"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Main Split Stage */}
      <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
        {/* Live Stage (video + #live-orb + captions) */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-4 py-4">
            {/* Active Camera or Screen Stream */}
            {videoMode !== 'none' ? (
              <div className="relative h-full w-full max-w-4xl overflow-hidden rounded-2xl border border-[var(--border)] bg-black">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-contain ${
                    videoMode === 'camera' && facingMode === 'user'
                      ? '-scale-x-100'
                      : ''
                  }`}
                />
                <div className="absolute left-3 top-3 flex items-center gap-2">
                  <span className="rounded-lg border border-[var(--border)] bg-[var(--bg)]/85 px-2.5 py-1 text-xs font-medium text-[var(--text)] backdrop-blur-sm">
                    {videoMode === 'camera' ? 'Camera' : 'Screen'}
                  </span>
                  {videoMode === 'camera' && (
                    <button
                      type="button"
                      onClick={flipCamera}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)]/85 px-2.5 py-1 text-xs font-medium text-[var(--text)] backdrop-blur-sm transition-colors hover:bg-[var(--surface)]"
                      aria-label="Flip camera"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Flip</span>
                    </button>
                  )}
                </div>

                {/* Compact speaking/listening cue over video */}
                <button
                  type="button"
                  onClick={() => (isBusy ? interrupt(false) : toggleMute())}
                  className="absolute right-3 top-3 inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)]/85 px-3 text-xs font-medium text-[var(--text)] backdrop-blur-sm transition-colors hover:bg-[var(--surface)]"
                  aria-label={isBusy ? 'Interrupt Kemio' : isMuted ? 'Unmute microphone' : 'Mute microphone'}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      phase === 'muted'
                        ? 'bg-[var(--dim)]'
                        : phase === 'speaking'
                          ? 'bg-[#a855f7]'
                          : 'bg-[#38bdf8]'
                    }`}
                  />
                  <span>{isBusy ? 'Interrupt' : phaseLabel}</span>
                </button>
              </div>
            ) : (
              /* Centered Kemio Live Orb (#live-orb) */
              <div className="flex flex-col items-center justify-center gap-4 sm:gap-6">
                <button
                  id="live-orb"
                  type="button"
                  onClick={() => {
                    if (isBusy) {
                      interrupt(false);
                    } else {
                      void toggleMute();
                    }
                  }}
                  className={`group relative flex h-36 w-36 items-center justify-center rounded-full transition-opacity duration-200 focus-visible:outline-[#38bdf8] sm:h-44 sm:w-44 md:h-52 md:w-52 ${
                    phase === 'muted' ? 'opacity-65' : 'opacity-100'
                  }`}
                  aria-label={
                    isBusy
                      ? 'Tap to interrupt Kemio'
                      : isMuted
                        ? 'Tap to unmute microphone'
                        : 'Tap to mute microphone'
                  }
                >
                  {/* Reactive gradient energy ring */}
                  <div
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                      phase === 'muted'
                        ? 'bg-[var(--surface-2)]/60'
                        : 'bg-[radial-gradient(circle,rgba(56,189,248,0.22)_0%,rgba(168,85,247,0.16)_52%,transparent_72%)]'
                    }`}
                    style={{ transform: `scale(${orbScale})` }}
                  />
                  {/* Inner orb housing exact #38bdf8 -> #a855f7 SVG */}
                  <div
                    className={`relative flex h-28 w-28 items-center justify-center rounded-full border transition-transform duration-150 sm:h-32 sm:w-32 md:h-36 md:w-36 ${
                      phase === 'muted'
                        ? 'border-[var(--incognito)] bg-[var(--surface)]'
                        : phase === 'thinking'
                          ? 'border-[var(--incognito)] bg-[var(--sidebar)] shadow-[0_0_32px_rgba(56,189,248,0.18)]'
                          : phase === 'speaking'
                            ? 'border-[var(--incognito)] bg-[var(--sidebar)] shadow-[0_0_38px_rgba(168,85,247,0.24)]'
                            : 'border-[var(--border)] bg-[var(--sidebar)] shadow-[0_0_28px_rgba(56,189,248,0.14)]'
                    }`}
                    style={{ transform: `scale(${phase === 'muted' ? 1 : 0.98 + (orbScale - 1) * 0.45})` }}
                  >
                    <KemioOrbMark
                      size={52}
                      className={
                        phase === 'thinking'
                          ? 'animate-pulse sm:scale-110'
                          : phase === 'speaking'
                            ? 'scale-105 transition-transform duration-200 sm:scale-115'
                            : 'transition-transform duration-200 sm:scale-110'
                      }
                    />
                  </div>
                </button>

                <div className="flex flex-col items-center text-center">
                  <span className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--sidebar)]/85 px-3 py-1 text-xs font-medium text-[var(--text)] backdrop-blur-sm">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        phase === 'muted'
                          ? 'bg-[var(--dim)]'
                          : phase === 'speaking'
                            ? 'bg-[#a855f7]'
                            : phase === 'thinking'
                              ? 'animate-pulse bg-[#38bdf8]'
                              : 'bg-[#38bdf8]'
                      }`}
                    />
                    <span>
                      {phase === 'muted'
                        ? 'Microphone muted'
                        : phase === 'thinking'
                          ? 'Thinking...'
                          : phase === 'speaking'
                            ? 'Speaking'
                            : micSupported
                              ? 'Listening...'
                              : 'Ready — type below'}
                    </span>
                  </span>
                  <p className="mt-2 px-4 text-xs text-[var(--muted)]">
                    {isBusy
                      ? phase === 'speaking'
                        ? `${
                            voiceSource === 'browser-fallback'
                              ? 'Browser voice (fallback)'
                              : 'Kemio voice'
                          } · Tap orb to interrupt`
                        : 'Speak or tap the orb to interrupt'
                      : phase === 'muted'
                        ? 'Unmute to resume hands-free voice'
                        : micSupported
                          ? 'Kemio voice'
                          : 'Speech recognition is unavailable in this browser'}
                  </p>
                </div>
              </div>
            )}

            {/* Attached Manual Frame Thumbnail */}
            {capturedFrame && (
              <div className="absolute bottom-4 left-4 z-20 flex items-end gap-2 rounded-xl border border-[var(--border)] bg-[var(--sidebar)]/92 p-1.5 backdrop-blur-md">
                <img
                  src={capturedFrame}
                  alt="Captured frame ready to send"
                  referrerPolicy="no-referrer"
                  className="h-14 w-20 rounded-lg object-cover"
                />
                <button
                  type="button"
                  onClick={() => setCapturedFrame(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  aria-label="Discard captured frame"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Quiet inline notice banner */}
            {notice && (
              <div
                role="status"
                className="animate-kemio-fade absolute top-3 left-1/2 z-30 max-w-[90%] -translate-x-1/2 rounded-xl border border-[var(--incognito)] bg-[var(--surface)]/95 px-4 py-2 text-center text-xs text-[var(--text)] backdrop-blur-md"
              >
                {notice}
              </div>
            )}
          </div>

          {/* Captions Band */}
          {settings.captionsEnabled && displayedCaption && (
            <div className="relative z-20 mx-auto w-full max-w-md px-3 pb-2 md:max-w-xl">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--sidebar)]/88 px-3.5 py-2.5 text-center backdrop-blur-md">
                <p className="line-clamp-3 text-sm leading-relaxed text-[var(--text)] sm:text-[15px]">
                  {displayedCaption}
                </p>
              </div>
            </div>
          )}

          {/* "What's next?" inline follow-up prompt bar (16px text prevents mobile auto-zoom) */}
          <div className="relative z-20 mx-auto w-full max-w-md px-3 pb-2 md:max-w-xl">
            <form
              onSubmit={handleWhatsNextSubmit}
              className="flex w-full items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--sidebar)]/92 p-1.5 pl-4 shadow-[0_8px_24px_rgba(0,0,0,0.32)] backdrop-blur-md focus-within:border-[var(--menu-border)]"
            >
              <input
                type="text"
                value={whatsNextDraft}
                onChange={(e) => setWhatsNextDraft(e.target.value)}
                placeholder="What's next?"
                aria-label="What's next? Send a follow-up in Live mode"
                className="min-h-[36px] min-w-0 flex-1 bg-transparent text-base text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none sm:text-sm"
              />
              <button
                type="submit"
                disabled={!whatsNextDraft.trim()}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:bg-[var(--surface-2)] disabled:text-[var(--dim)]"
                aria-label="Send follow-up message"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>

          {/* Responsive Options: bottom sheet on mobile (<768px), anchored popover on tablet/desktop */}
          {optionsOpen && (
            <>
              <div
                aria-hidden="true"
                className="animate-kemio-fade fixed inset-0 z-40 bg-[var(--scrim)] backdrop-blur-[1px] md:hidden"
                onClick={() => setOptionsOpen(false)}
              />
              <div
                ref={optionsPopoverRef}
                role="dialog"
                aria-label="Live voice and video options"
                className="animate-kemio-sheet fixed inset-x-0 bottom-0 z-50 max-h-[75dvh] overflow-y-auto rounded-t-2xl border-t border-[var(--menu-border)] bg-[var(--sidebar)] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[var(--text)] shadow-[0_-16px_48px_rgba(0,0,0,0.65)] md:animate-kemio-fade md:inset-auto md:top-[62px] md:right-5 md:bottom-auto md:left-auto md:w-[360px] md:max-w-md md:rounded-2xl md:border md:pb-4 md:shadow-[0_20px_48px_rgba(0,0,0,0.65)]"
              >
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--incognito)] md:hidden" />

                <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                  <h2 className="font-display text-sm font-semibold text-[var(--text)]">
                    Live options
                  </h2>
                  <button
                    type="button"
                    onClick={() => setOptionsOpen(false)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                    aria-label="Close Live options"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-3.5 text-xs">
                  {/* Audio input device selector */}
                  <div className="space-y-1">
                    <label
                      htmlFor="live-mic-select"
                      className="block font-medium text-[var(--text)]"
                    >
                      Microphone
                    </label>
                    <select
                      id="live-mic-select"
                      value={selectedMicId}
                      onChange={(e) => void handleSelectMicDevice(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 text-sm text-[var(--text)] focus:border-[var(--menu-border)] focus:outline-none md:min-h-[38px] md:text-xs"
                    >
                      <option value="">System default microphone</option>
                      {audioInputs.map((dev, idx) => (
                        <option key={dev.deviceId || idx} value={dev.deviceId}>
                          {dev.label || `Microphone ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* TTS voice preset */}
                  <div className="space-y-1">
                    <label
                      htmlFor="live-voice-select"
                      className="block font-medium text-[var(--text)]"
                    >
                      Voice output ({voiceSource === 'browser-fallback' ? 'Browser fallback' : 'Kemio voice'})
                    </label>
                    <select
                      id="live-voice-select"
                      value={settings.voicePreset ?? 'natural'}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          voicePreset: e.target.value as KemioVoicePreset,
                        })
                      }
                      className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 text-sm text-[var(--text)] focus:border-[var(--menu-border)] focus:outline-none md:min-h-[38px] md:text-xs"
                    >
                      {VOICE_PRESETS.map((preset) => (
                        <option key={preset.value} value={preset.value}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Speech speed */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="live-speed-range"
                      className="block font-medium tabular-nums text-[var(--text)]"
                    >
                      Speed: {Math.round(settings.speechRate * 100) / 100}x
                    </label>
                    <input
                      id="live-speed-range"
                      type="range"
                      min={0.75}
                      max={1.5}
                      step={0.05}
                      value={settings.speechRate}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          speechRate: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[var(--btn-primary-bg)]"
                    />
                  </div>

                  {/* Real-time toggles */}
                  <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
                    <label className="flex cursor-pointer items-center justify-between gap-3 select-none">
                      <span className="text-[var(--text)]">Interrupt / barge-in when speaking</span>
                      <input
                        type="checkbox"
                        checked={settings.autoBargeIn}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            autoBargeIn: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-[var(--border)] bg-[var(--bg)] accent-[var(--btn-primary-bg)]"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center justify-between gap-3 select-none">
                      <span className="text-[var(--text)]">Show live captions</span>
                      <input
                        type="checkbox"
                        checked={settings.captionsEnabled}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            captionsEnabled: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-[var(--border)] bg-[var(--bg)] accent-[var(--btn-primary-bg)]"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center justify-between gap-3 select-none">
                      <span className="text-[var(--text)]">Auto-send video frame on turn</span>
                      <input
                        type="checkbox"
                        checked={settings.autoAttachFrame}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            autoAttachFrame: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-[var(--border)] bg-[var(--bg)] accent-[var(--btn-primary-bg)]"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Single Unified Bottom Control Dock (zero horizontal overflow on mobile) */}
          <div className="relative z-20 shrink-0 border-t border-[var(--border)] bg-[var(--bg)]/95 px-2 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:px-6 sm:pt-3">
            <div className="mx-auto flex w-full max-w-md items-stretch justify-center gap-1.5 overflow-hidden sm:max-w-xl sm:gap-2.5">
              {/* Mute / Unmute */}
              <DockButton
                active={isMuted}
                disabled={isTogglingMic}
                variant={isMuted ? 'danger' : 'default'}
                onClick={() => void toggleMute()}
                label={isMuted ? 'Unmute' : 'Mute'}
                icon={isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              />

              {/* Interrupt button on tablet/desktop (on mobile, tap the center orb to interrupt) */}
              {isBusy && (
                <DockButton
                  active
                  variant="accent"
                  onClick={() => interrupt(false)}
                  label="Interrupt"
                  className="hidden sm:flex"
                  icon={<Hand className="h-5 w-5" />}
                />
              )}

              {/* Camera toggle */}
              <DockButton
                active={videoMode === 'camera'}
                disabled={isTogglingCamera}
                onClick={() => void toggleCamera()}
                label={videoMode === 'camera' ? 'Cam off' : 'Camera'}
                icon={
                  videoMode === 'camera' ? (
                    <CameraOff className="h-5 w-5" />
                  ) : (
                    <Camera className="h-5 w-5" />
                  )
                }
              />

              {/* Screen share toggle (hidden automatically if unsupported on mobile browsers) */}
              {screenShareSupported && (
                <DockButton
                  active={videoMode === 'screen'}
                  disabled={isTogglingScreen}
                  onClick={() => void toggleScreenShare()}
                  label={videoMode === 'screen' ? 'Stop' : 'Screen'}
                  icon={<MonitorUp className="h-5 w-5" />}
                />
              )}

              {/* Frame snapshot capture when video is active */}
              {videoMode !== 'none' && (
                <DockButton
                  active={Boolean(capturedFrame)}
                  onClick={handleCaptureSnapshot}
                  label="Snap"
                  icon={<Camera className="h-5 w-5" />}
                />
              )}

              {/* End Live (always visible & tappable) */}
              <DockButton
                variant="danger"
                onClick={endLiveSession}
                label="End"
                icon={<X className="h-5 w-5" />}
              />
            </div>
          </div>
        </div>

        {/* Multi-turn Transcript Panel (side drawer on desktop, bottom sheet on mobile) */}
        {showTranscript && (
          <>
            {/* Mobile backdrop */}
            <button
              type="button"
              onClick={() => setShowTranscript(false)}
              className="fixed inset-0 z-30 bg-[var(--scrim)] backdrop-blur-[1px] lg:hidden"
              aria-label="Close transcript panel"
            />
            <aside className="animate-kemio-sheet fixed inset-x-0 bottom-0 z-40 flex h-[68dvh] flex-col rounded-t-3xl border-t border-[var(--border)] bg-[var(--sidebar)] lg:static lg:h-auto lg:w-[340px] lg:shrink-0 lg:rounded-none lg:border-l lg:border-t-0 lg:border-[var(--border)]">
              <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-[var(--incognito)] lg:hidden" />

              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                <span className="font-display text-sm font-semibold text-[var(--text)]">
                  Chat history
                </span>
                <button
                  type="button"
                  onClick={() => setShowTranscript(false)}
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  aria-label="Close chat history"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="kemio-scroll-dark flex-1 space-y-4 overflow-y-auto px-4 py-4">
                {messages.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[var(--dim)]">
                    Start speaking or send a message below to build this conversation.
                  </p>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={
                        msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'
                      }
                    >
                      <div
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm ${
                          msg.role === 'user'
                            ? 'rounded-tr-sm border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]'
                            : msg.error
                              ? 'border border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-200'
                              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
                        }`}
                      >
                        {msg.frameDataUrl && (
                          <img
                            src={msg.frameDataUrl}
                            alt="Attached frame"
                            referrerPolicy="no-referrer"
                            className="mb-2 max-h-28 rounded-lg object-cover"
                          />
                        )}
                        <RichMessage content={msg.content} inverted />
                      </div>
                    </div>
                  ))
                )}
                <div ref={transcriptEndRef} />
              </div>

              <form
                onSubmit={handleTypedSubmit}
                className="flex items-center gap-2 border-t border-[var(--border)] p-3 pb-safe"
              >
                <input
                  type="text"
                  value={typedDraft}
                  onChange={(e) => setTypedDraft(e.target.value)}
                  placeholder="Type in Live…"
                  className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-base sm:text-sm text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--focus)] focus:bg-[var(--surface-2)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!typedDraft.trim()}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:bg-[var(--border)] disabled:text-[var(--dim)]"
                  aria-label="Send message in Live"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </aside>
          </>
        )}
      </div>
    </div>
  );
}

function DockButton({
  icon,
  label,
  onClick,
  active = false,
  disabled = false,
  variant = 'default',
  className = '',
  buttonRef,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  variant?: 'default' | 'accent' | 'danger';
  className?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  let cls =
    'bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-2)] border border-[var(--border)]';
  if (variant === 'danger') {
    cls = 'bg-red-600/90 text-white hover:bg-red-500 border border-red-400/30';
  } else if (variant === 'accent') {
    cls = 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] border border-[var(--btn-primary-bg)]';
  } else if (active) {
    cls = 'bg-[var(--surface-2)] text-[var(--text)] hover:bg-[var(--border)] border border-[var(--incognito)]';
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1.5 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[52px] sm:min-w-[74px] sm:flex-none sm:px-3 ${cls} ${className}`}
      aria-label={label}
      aria-pressed={variant === 'default' ? active : undefined}
    >
      {icon}
      <span className="max-w-full truncate text-[11px] font-medium leading-none">
        {label}
      </span>
    </button>
  );
}
