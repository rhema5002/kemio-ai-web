import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Eye,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { KemioApiError, sendChat } from '../lib/kemioClient';
import {
  buildAutoFixPrompt,
  buildSandboxHtml,
  extractCodeFromReply,
  runPythonCode,
  type ArtifactKind,
  type CodeArtifact,
  type ConsoleEntry,
} from '../lib/codeRunner';
import {
  ARTIFACT_KIND_META,
  parseAccessSpec,
  parseDocxSpec,
  parsePptxSpec,
  parseXlsxSpec,
} from '../lib/officeArtifacts';
import {
  AccessFallbackPreview,
  AccessPreview,
  DocxPreview,
  PptxPreview,
  XlsxPreview,
} from './OfficePreview';
import type { KemioSettings } from '../types/kemio';

interface CodeArtifactPanelProps {
  artifact: CodeArtifact;
  settings: KemioSettings;
  isDarkTheme: boolean;
  onClose: () => void;
}

const MAX_AUTO_FIX_ATTEMPTS = 2;

function makeEntry(
  level: ConsoleEntry['level'],
  text: string
): ConsoleEntry {
  return {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    level,
    text,
    timestamp: Date.now(),
  };
}

export function CodeArtifactPanel({
  artifact,
  settings,
  isDarkTheme,
  onClose,
}: CodeArtifactPanelProps) {
  const selectedKind: ArtifactKind = artifact.kind ?? 'code';
  const [code, setCode] = useState(artifact.code);
  const [lastRunCode, setLastRunCode] = useState(artifact.code);
  const [activeTab, setActiveTab] = useState<'code' | 'preview'>(
    (artifact.kind ?? 'code') !== 'code' || artifact.runtime !== 'text' ? 'preview' : 'code'
  );
  const [autoFixEnabled, setAutoFixEnabled] = useState(true);
  const [consoleOpen, setConsoleOpen] = useState(
    artifact.runtime === 'js' || artifact.runtime === 'python'
  );
  const [consoleEntries, setConsoleEntries] = useState<ConsoleEntry[]>([]);
  const [srcDoc, setSrcDoc] = useState('');
  const [iframeKey, setIframeKey] = useState(0);
  const [pythonStatus, setPythonStatus] = useState<string | null>(null);
  const [isRunningPython, setIsRunningPython] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [fixState, setFixState] = useState<{
    status: 'idle' | 'fixing' | 'fixed' | 'exhausted' | 'failed';
    attempt: number;
    message?: string;
  }>({ status: 'idle', attempt: 0 });

  const containerRef = useRef<HTMLElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const nativeFullscreenRef = useRef(false);
  const isFullscreenRef = useRef(false);
  const activeRunIdRef = useRef('');
  const codeRef = useRef(code);
  const autoFixEnabledRef = useRef(autoFixEnabled);
  const fixAbortRef = useRef<AbortController | null>(null);
  const isFixingRef = useRef(false);
  const autoFixAttemptsRef = useRef(0);
  const lastAutoErrorSigRef = useRef('');
  const pendingErrorsRef = useRef<string[]>([]);
  const errorDebounceRef = useRef<number | null>(null);
  const fixedCheckTimerRef = useRef<number | null>(null);
  const wasAutoFixRunRef = useRef(false);
  const wasStreamingRef = useRef(Boolean(artifact.isStreaming));
  const latestArtifactRef = useRef(artifact);
  const runCodeRef = useRef<(overrideCode?: string, isAutoRetry?: boolean) => void>(() => undefined);

  useEffect(() => {
    latestArtifactRef.current = artifact;
  }, [artifact]);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  useEffect(() => {
    autoFixEnabledRef.current = autoFixEnabled;
  }, [autoFixEnabled]);

  const cancelPendingTimersAndFix = useCallback(() => {
    if (errorDebounceRef.current !== null) {
      window.clearTimeout(errorDebounceRef.current);
      errorDebounceRef.current = null;
    }
    if (fixedCheckTimerRef.current !== null) {
      window.clearTimeout(fixedCheckTimerRef.current);
      fixedCheckTimerRef.current = null;
    }
    if (fixAbortRef.current) {
      fixAbortRef.current.abort();
      fixAbortRef.current = null;
    }
    isFixingRef.current = false;
  }, []);

  const triggerRepair = useCallback(
    async (errorText: string, isManual: boolean) => {
      const trimmedError = errorText.trim();
      if (!trimmedError || isFixingRef.current) return;
      if (artifact.runtime === 'text') return;

      if (!isManual) {
        if (!autoFixEnabledRef.current) return;

        if (/\b(SyntaxError|IndentationError|TabError)\b/.test(trimmedError)) {
          setFixState({
            status: 'exhausted',
            attempt: autoFixAttemptsRef.current,
            message: 'Syntax/indentation error detected — auto-fix paused (click Repair to fix manually).',
          });
          return;
        }

        const errorSig = trimmedError
          .replace(/File "[^"]+", line \d+/g, 'File <loc>')
          .slice(0, 240);

        if (lastAutoErrorSigRef.current === errorSig) {
          setFixState({
            status: 'exhausted',
            attempt: autoFixAttemptsRef.current,
            message: 'Repeated error detected — auto-fix stopped to prevent a loop.',
          });
          return;
        }

        if (autoFixAttemptsRef.current >= MAX_AUTO_FIX_ATTEMPTS) {
          setFixState({
            status: 'exhausted',
            attempt: autoFixAttemptsRef.current,
            message: `Auto-fix stopped after ${MAX_AUTO_FIX_ATTEMPTS} attempts — review the error below.`,
          });
          return;
        }

        lastAutoErrorSigRef.current = errorSig;
        autoFixAttemptsRef.current += 1;
      } else {
        lastAutoErrorSigRef.current = '';
        autoFixAttemptsRef.current = Math.min(
          MAX_AUTO_FIX_ATTEMPTS,
          autoFixAttemptsRef.current + 1
        );
      }

      const attemptNum = autoFixAttemptsRef.current;
      isFixingRef.current = true;
      setConsoleOpen(true);
      setFixState({
        status: 'fixing',
        attempt: attemptNum,
        message: isManual
          ? 'Kemio is fixing this error…'
          : `Error detected — Kemio is fixing it… (${attemptNum}/${MAX_AUTO_FIX_ATTEMPTS})`,
      });
      setConsoleEntries((prev) => [
        ...prev,
        makeEntry('system', `Sending error to Kemio for repair (attempt ${attemptNum})…`),
      ]);

      const controller = new AbortController();
      fixAbortRef.current = controller;
      const failingCode = codeRef.current;
      const prompt = buildAutoFixPrompt(failingCode, artifact.language, trimmedError);

      try {
        const res = await sendChat(
          {
            message: prompt,
            messages: [
              {
                role: 'system',
                content:
                  'You are a precise code debugger. Return only the complete corrected code inside a single fenced code block with no commentary.',
              },
              { role: 'user', content: prompt },
            ],
            tier: 'reasoning',
            enable_thinking: true,
            max_tokens: settings.maxTokens,
            voice_reply: false,
          },
          controller.signal
        );

        if (controller.signal.aborted) return;

        const patched = extractCodeFromReply(res.reply, artifact.language);
        if (!patched || !patched.trim()) {
          throw new Error('Kemio returned an empty fix.');
        }

        isFixingRef.current = false;
        fixAbortRef.current = null;
        codeRef.current = patched;
        setCode(patched);
        setConsoleEntries((prev) => [
          ...prev,
          makeEntry('system', 'Applied fix from Kemio — re-running…'),
        ]);
        runCodeRef.current(patched, true);
      } catch (err) {
        if (err instanceof KemioApiError && err.isAbort) {
          isFixingRef.current = false;
          return;
        }
        isFixingRef.current = false;
        fixAbortRef.current = null;
        const msg = err instanceof Error ? err.message : 'Unable to fetch fix from Kemio.';
        setFixState({
          status: 'failed',
          attempt: attemptNum,
          message: `Auto-fix failed: ${msg}`,
        });
      }
    },
    [artifact.language, artifact.runtime, settings.maxTokens]
  );

  const queueErrorForAutoFix = useCallback(
    (errText: string) => {
      if (fixedCheckTimerRef.current !== null) {
        window.clearTimeout(fixedCheckTimerRef.current);
        fixedCheckTimerRef.current = null;
      }
      pendingErrorsRef.current.push(errText);
      if (!autoFixEnabledRef.current) return;

      if (errorDebounceRef.current !== null) {
        window.clearTimeout(errorDebounceRef.current);
      }
      errorDebounceRef.current = window.setTimeout(() => {
        errorDebounceRef.current = null;
        const combined = Array.from(new Set(pendingErrorsRef.current)).join('\n\n');
        pendingErrorsRef.current = [];
        if (combined) {
          void triggerRepair(combined, false);
        }
      }, 280);
    },
    [triggerRepair]
  );

  const runCode = useCallback(
    (overrideCode?: string, isAutoRetry = false) => {
      const targetCode = overrideCode !== undefined ? overrideCode : codeRef.current;

      if (!isAutoRetry) {
        cancelPendingTimersAndFix();
        autoFixAttemptsRef.current = 0;
        setFixState({ status: 'idle', attempt: 0 });
      }
      wasAutoFixRunRef.current = isAutoRetry;
      pendingErrorsRef.current = [];

      if (artifact.runtime === 'text') {
        setActiveTab('code');
        return;
      }

      const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      activeRunIdRef.current = runId;
      setLastRunCode(targetCode);
      setActiveTab('preview');
      setConsoleEntries([]);
      setPythonStatus(null);

      if (artifact.runtime === 'python') {
        setConsoleOpen(true);
        setIsRunningPython(true);
        void runPythonCode(targetCode, {
          onStatus: (status) => {
            if (activeRunIdRef.current === runId) {
              setPythonStatus(status);
            }
          },
          onStdout: (line) => {
            if (activeRunIdRef.current === runId) {
              setConsoleEntries((prev) => [...prev, makeEntry('log', line)]);
            }
          },
          onStderr: (line) => {
            if (activeRunIdRef.current === runId) {
              setConsoleEntries((prev) => [...prev, makeEntry('error', line)]);
            }
          },
        }).then((result) => {
          if (activeRunIdRef.current !== runId) return;
          setIsRunningPython(false);
          setPythonStatus(null);
          if (!result.ok && result.error) {
            queueErrorForAutoFix(result.error);
          } else if (isAutoRetry) {
            setFixState({
              status: 'fixed',
              attempt: autoFixAttemptsRef.current,
              message: 'Fixed automatically',
            });
          }
        });
        return;
      }

      // Sandboxed iframe runner for HTML / CSS / JS / JSX / TS
      if (artifact.runtime === 'js') {
        setConsoleOpen(true);
      }
      const html = buildSandboxHtml(targetCode, artifact.language, runId, isDarkTheme);
      setSrcDoc(html);
      setIframeKey((k) => k + 1);
    },
    [artifact.language, artifact.runtime, cancelPendingTimersAndFix, isDarkTheme, queueErrorForAutoFix]
  );

  useEffect(() => {
    runCodeRef.current = runCode;
  }, [runCode]);

  // Listen to sandboxed iframe console / error / ready messages
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        source?: string;
        runId?: string;
        type?: 'log' | 'error' | 'ready';
        level?: ConsoleEntry['level'];
        text?: string;
      } | null;

      if (!data || data.source !== 'kemio-runner') return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      if (data.runId !== activeRunIdRef.current) return;

      if (data.type === 'log' && data.text !== undefined) {
        setConsoleEntries((prev) => [...prev, makeEntry(data.level || 'log', data.text!)]);
      } else if (data.type === 'error' && data.text !== undefined) {
        setConsoleOpen(true);
        setConsoleEntries((prev) => [...prev, makeEntry('error', data.text!)]);
        queueErrorForAutoFix(data.text);
      } else if (data.type === 'ready' && wasAutoFixRunRef.current) {
        if (fixedCheckTimerRef.current !== null) {
          window.clearTimeout(fixedCheckTimerRef.current);
        }
        fixedCheckTimerRef.current = window.setTimeout(() => {
          if (pendingErrorsRef.current.length === 0 && !isFixingRef.current) {
            setFixState({
              status: 'fixed',
              attempt: autoFixAttemptsRef.current,
              message: 'Fixed automatically',
            });
          }
        }, 700);
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [queueErrorForAutoFix]);

  // Reset and auto-run only when a different artifact (artifact.id) is opened
  useEffect(() => {
    const current = latestArtifactRef.current;
    const nextKind = current.kind ?? 'code';
    const streamingNow = Boolean(current.isStreaming);
    cancelPendingTimersAndFix();
    autoFixAttemptsRef.current = 0;
    wasStreamingRef.current = streamingNow;
    setCode(current.code);
    setLastRunCode(current.code);
    codeRef.current = current.code;
    setFixState({ status: 'idle', attempt: 0 });
    setConsoleEntries([]);
    setPythonStatus(null);
    setConsoleOpen(
      !streamingNow &&
        nextKind === 'code' &&
        (current.runtime === 'js' || current.runtime === 'python')
    );

    if (nextKind !== 'code') {
      // Office artifacts stream live right in the Preview tab
      setActiveTab('preview');
      setSrcDoc('');
    } else if (streamingNow) {
      // Code artifacts stream line-by-line in the Code tab until generation finishes
      setActiveTab('code');
      setSrcDoc('');
    } else if (current.runtime === 'text') {
      setActiveTab('code');
      setSrcDoc('');
    } else {
      runCodeRef.current(current.code, false);
    }
    return () => {
      cancelPendingTimersAndFix();
    };
  }, [artifact.id, cancelPendingTimersAndFix]);

  // Sync live-streaming updates into the open panel without resetting user state
  useEffect(() => {
    const isNowStreaming = Boolean(artifact.isStreaming);
    const justFinished = wasStreamingRef.current && !isNowStreaming;

    if (isNowStreaming || justFinished) {
      setCode(artifact.code);
      codeRef.current = artifact.code;

      const nextKind = artifact.kind ?? 'code';

      if (isNowStreaming && editorRef.current) {
        const el = editorRef.current;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (distanceFromBottom < 120) {
          el.scrollTop = el.scrollHeight;
          if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
        }
      }

      if (justFinished) {
        setLastRunCode(artifact.code);
        if (nextKind === 'code' && artifact.runtime !== 'text') {
          runCodeRef.current(artifact.code, false);
        }
      }
    }

    wasStreamingRef.current = isNowStreaming;
  }, [artifact.code, artifact.isStreaming, artifact.kind, artifact.runtime]);

  useEffect(() => {
    isFullscreenRef.current = isFullscreen;
  }, [isFullscreen]);

  const exitFullscreenMode = useCallback(() => {
    nativeFullscreenRef.current = false;
    setIsFullscreen(false);
    if (
      typeof document !== 'undefined' &&
      document.fullscreenElement &&
      document.fullscreenElement === containerRef.current
    ) {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreenRef.current) {
      exitFullscreenMode();
      return;
    }

    // Apply CSS fixed-overlay fallback immediately so fullscreen works even when
    // sandboxed iframes or browser policies block the Fullscreen API.
    setIsFullscreen(true);

    const target = containerRef.current;
    if (target && typeof target.requestFullscreen === 'function') {
      try {
        const result = target.requestFullscreen();
        if (result && typeof result.then === 'function') {
          result
            .then(() => {
              nativeFullscreenRef.current = true;
            })
            .catch(() => {
              nativeFullscreenRef.current = false;
            });
        } else {
          nativeFullscreenRef.current = true;
        }
      } catch {
        nativeFullscreenRef.current = false;
      }
    }
  }, [exitFullscreenMode]);

  // Sync state with browser fullscreenchange events
  useEffect(() => {
    const onFullscreenChange = () => {
      const current = document.fullscreenElement;
      if (current && current === containerRef.current) {
        nativeFullscreenRef.current = true;
        setIsFullscreen(true);
      } else if (!current && nativeFullscreenRef.current) {
        nativeFullscreenRef.current = false;
        setIsFullscreen(false);
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (
        document.fullscreenElement &&
        document.fullscreenElement === containerRef.current
      ) {
        void document.exitFullscreen?.().catch(() => undefined);
      }
    };
  }, []);

  // Escape exits fullscreen first; otherwise closes the panel on mobile/desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isFullscreenRef.current) {
        exitFullscreenMode();
        return;
      }
      cancelPendingTimersAndFix();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelPendingTimersAndFix, exitFullscreenMode, onClose]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${code.slice(0, start)}  ${code.slice(end)}`;
      setCode(next);
      window.requestAnimationFrame(() => {
        el.selectionStart = start + 2;
        el.selectionEnd = start + 2;
      });
    }
  };

  const lineCount = useMemo(() => code.split('\n').length, [code]);
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, i) => i + 1),
    [lineCount]
  );
  const errorCount = useMemo(
    () => consoleEntries.filter((e) => e.level === 'error').length,
    [consoleEntries]
  );
  const isOfficeMode = selectedKind !== 'code';
  const isSourceView = activeTab !== 'preview';
  const canShowPreviewTab = isOfficeMode || artifact.runtime !== 'text';
  const isDirty = code !== lastRunCode;
  const showHeaderRun =
    !isOfficeMode && artifact.runtime !== 'text' && (activeTab === 'code' || isDirty);

  const pptxSpec = useMemo(
    () => (selectedKind === 'pptx' ? parsePptxSpec(code) : null),
    [selectedKind, code]
  );
  const docxSpec = useMemo(
    () => (selectedKind === 'docx' ? parseDocxSpec(code) : null),
    [selectedKind, code]
  );
  const xlsxSpec = useMemo(
    () => (selectedKind === 'xlsx' ? parseXlsxSpec(code) : null),
    [selectedKind, code]
  );
  const accessSpec = useMemo(
    () => (selectedKind === 'access' ? parseAccessSpec(code) : null),
    [selectedKind, code]
  );

  return (
    <aside
      ref={containerRef}
      aria-label="Code Canvas"
      className={
        isFullscreen
          ? 'animate-kemio-fade fixed inset-0 z-50 flex h-screen h-dvh w-screen flex-col overflow-hidden bg-[var(--sidebar)] text-[var(--text)]'
          : 'animate-kemio-fade fixed inset-0 z-40 flex h-dvh flex-col overflow-hidden bg-[var(--sidebar)] text-[var(--text)] lg:static lg:z-auto lg:h-full lg:w-[46%] lg:min-w-[420px] lg:max-w-[720px] lg:shrink-0 lg:border-l lg:border-[var(--border)]'
      }
    >
      {/* Top Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 pt-safe sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--sidebar)] p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('code')}
              className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'code'
                  ? 'bg-[var(--surface-2)] text-[var(--text)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Code2 className="h-3.5 w-3.5 shrink-0" />
              <span>Code</span>
            </button>
            {canShowPreviewTab && (
              <button
                type="button"
                onClick={() => setActiveTab('preview')}
                className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'preview'
                    ? 'bg-[var(--surface-2)] text-[var(--text)]'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <Eye className="h-3.5 w-3.5 shrink-0" />
                <span>{!isOfficeMode && artifact.runtime === 'python' ? 'Output' : 'Preview'}</span>
              </button>
            )}
          </div>

          <span
            className={`${
              isFullscreen ? 'inline' : 'hidden xl:inline'
            } truncate text-xs font-medium text-[var(--muted)]`}
          >
            {artifact.title}
          </span>

          {artifact.isStreaming && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--accent-icon)]/35 bg-[var(--accent-icon)]/10 px-2 py-0.5 text-[10px] font-medium text-[var(--accent-icon)]">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              <span>Live</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {showHeaderRun && !artifact.isStreaming && (
            <button
              type="button"
              onClick={() => runCode(undefined, false)}
              disabled={isRunningPython}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-2.5 text-xs font-medium text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-60 whitespace-nowrap"
              aria-label="Run code"
              title="Run"
            >
              {isRunningPython ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
              <span>Run</span>
            </button>
          )}

          {isSourceView && (
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--sidebar)] px-2.5 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)] whitespace-nowrap"
              aria-label={copied ? 'Copied source' : 'Copy source'}
              title="Copy"
            >
              {copied ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--sidebar)] px-2.5 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)] whitespace-nowrap"
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              exitFullscreenMode();
              cancelPendingTimersAndFix();
              onClose();
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            aria-label="Close code panel"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Sub-bar: Auto-fix errors toggle + status badge (code mode only) */}
      {!isOfficeMode && artifact.runtime !== 'text' && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--sidebar)] px-3 py-1.5 sm:px-4">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--muted)] select-none">
            <input
              type="checkbox"
              checked={autoFixEnabled}
              onChange={(e) => setAutoFixEnabled(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-[var(--border)] bg-[var(--surface)] accent-[var(--accent-icon)]"
            />
            <span className="inline-flex items-center gap-1 font-medium text-[var(--text)]">
              <Sparkles className="h-3 w-3 text-[var(--accent-icon)]" />
              Auto-fix errors
            </span>
          </label>

          {fixState.status === 'fixing' && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-icon)]/40 bg-[var(--accent-icon)]/10 px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-icon)]"
            >
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{fixState.message}</span>
            </span>
          )}

          {fixState.status === 'fixed' && (
            <span
              role="status"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-300"
            >
              <Check className="h-3 w-3" />
              <span>{fixState.message}</span>
            </span>
          )}

          {(fixState.status === 'exhausted' || fixState.status === 'failed') && (
            <span
              role="status"
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
            >
              <span>{fixState.message}</span>
            </span>
          )}
        </div>
      )}

      {/* Main Content Area: Code Editor OR Preview / Output */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {isSourceView ? (
          <div className="flex min-h-0 flex-1 flex-col bg-[var(--code-bg)] text-[var(--code-text)]">
            {(isOfficeMode || artifact.runtime === 'text') && (
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[var(--code-header)] px-3 py-1.5 text-xs text-slate-300">
                <span className="truncate font-mono text-[11px]">
                  {artifact.label} · Source
                </span>
                <span className="shrink-0 text-[10px] text-slate-400">
                  {lineCount} {lineCount === 1 ? 'line' : 'lines'}
                </span>
              </div>
            )}
            <div className="relative flex min-h-0 flex-1 overflow-hidden">
              {/* Line number gutter */}
              <div
                ref={gutterRef}
                aria-hidden="true"
                className="w-11 shrink-0 select-none overflow-hidden border-r border-white/10 bg-[var(--code-header)] py-3 pr-2 text-right font-mono text-[12px] leading-[1.65] text-slate-500"
              >
                {lineNumbers.map((num) => (
                  <div key={num}>{num}</div>
                ))}
              </div>
              <textarea
                ref={editorRef}
                value={code}
                readOnly={Boolean(artifact.isStreaming)}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={handleEditorKeyDown}
                onScroll={(e) => {
                  if (gutterRef.current) {
                    gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                aria-label="Editable code"
                className="kemio-scroll-dark h-full w-full flex-1 resize-none bg-transparent p-3 font-mono text-[13px] leading-[1.65] text-[var(--code-text)] focus:outline-none"
              />
            </div>
            <div className="flex shrink-0 items-center justify-between border-t border-white/10 bg-[var(--code-header)] px-3 py-1.5 text-[11px] text-slate-400">
              <span className="font-mono">{artifact.label} · {lineCount} lines</span>
              <span>
                {artifact.isStreaming
                  ? 'Streaming live…'
                  : artifact.runtime === 'text'
                    ? 'Read & copy snippet'
                    : 'Edit code and press Run'}
              </span>
            </div>
          </div>
        ) : isOfficeMode ? (
          selectedKind === 'pptx' && pptxSpec ? (
            <PptxPreview spec={pptxSpec} />
          ) : selectedKind === 'docx' && docxSpec ? (
            <DocxPreview spec={docxSpec} />
          ) : selectedKind === 'xlsx' && xlsxSpec ? (
            <XlsxPreview spec={xlsxSpec} />
          ) : selectedKind === 'access' && accessSpec ? (
            <AccessPreview spec={accessSpec} />
          ) : selectedKind === 'access' ? (
            <AccessFallbackPreview
              source={code}
              isStreaming={Boolean(artifact.isStreaming)}
              onOpenSource={() => setActiveTab('code')}
            />
          ) : artifact.isStreaming ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[var(--bg)] p-6 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-[var(--accent-icon)]" />
              <p className="max-w-md text-sm font-medium text-[var(--text)]">
                Building {ARTIFACT_KIND_META[selectedKind].label} preview…
              </p>
              <p className="max-w-md text-xs leading-relaxed text-[var(--muted)]">
                Waiting for the first structured section ({lineCount} {lineCount === 1 ? 'line' : 'lines'} streamed).
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('code')}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Watch source</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[var(--bg)] p-6 text-center">
              <p className="max-w-md text-sm font-medium text-[var(--text)]">
                Could not parse this as a structured {ARTIFACT_KIND_META[selectedKind].label} spec.
              </p>
              <p className="max-w-md text-xs leading-relaxed text-[var(--muted)]">
                You can inspect or edit the source in the <strong>Code</strong> tab.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('code')}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Open source</span>
              </button>
            </div>
          )
        ) : artifact.isStreaming ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[var(--bg)] p-6 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--accent-icon)]" />
            <p className="max-w-md text-sm font-medium text-[var(--text)]">
              Writing {artifact.label}…
            </p>
            <p className="max-w-md text-xs leading-relaxed text-[var(--muted)]">
              The live preview will run automatically as soon as generation finishes ({lineCount}{' '}
              {lineCount === 1 ? 'line' : 'lines'} received).
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('code')}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)]"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Watch code live</span>
            </button>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
            {artifact.runtime === 'python' ? (
              <div className="kemio-scroll flex-1 overflow-y-auto bg-[var(--code-bg)] p-4 font-mono text-[13px] leading-relaxed text-[var(--code-text)]">
                {pythonStatus && (
                  <div className="mb-3 inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[var(--code-header)] px-3 py-1.5 text-xs text-slate-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38bdf8]" />
                    <span>{pythonStatus}</span>
                  </div>
                )}
                {consoleEntries.length === 0 && !pythonStatus ? (
                  <p className="text-xs text-slate-400">
                    No stdout output yet. Click Run to execute this Python snippet with Pyodide.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {consoleEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className={`flex items-start justify-between gap-2 whitespace-pre-wrap break-words ${
                          entry.level === 'error'
                            ? 'rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-red-200'
                            : entry.level === 'system'
                              ? 'text-xs text-slate-400 italic'
                              : 'text-slate-100'
                        }`}
                      >
                        <span className="min-w-0 flex-1">{entry.text}</span>
                        {entry.level === 'error' && (
                          <button
                            type="button"
                            onClick={() => void triggerRepair(entry.text, true)}
                            disabled={fixState.status === 'fixing'}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-400/35 bg-red-500/20 px-2 py-0.5 text-[11px] font-sans font-medium text-red-100 transition-colors hover:bg-red-500/30 disabled:opacity-50"
                          >
                            <Wrench className="h-3 w-3" />
                            <span>Fix with Kemio</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <iframe
                key={iframeKey}
                ref={iframeRef}
                sandbox="allow-scripts"
                srcDoc={srcDoc}
                title={artifact.title}
                className="w-full flex-1 border-0 bg-[var(--bg)]"
              />
            )}
          </div>
        )}

        {/* Expandable Console Drawer below Preview (for web/js/python) */}
        {!isOfficeMode && artifact.runtime !== 'text' && (
          <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] pb-safe">
            <div className="flex items-center justify-between px-3 py-1.5">
              <button
                type="button"
                onClick={() => setConsoleOpen((v) => !v)}
                className="inline-flex min-h-[30px] items-center gap-2 text-xs font-medium text-[var(--text)]"
              >
                <Terminal className="h-3.5 w-3.5 text-[var(--muted)]" />
                <span>Console</span>
                <span className="tabular-nums text-[var(--dim)]">
                  {consoleEntries.length}
                </span>
                {errorCount > 0 && (
                  <span className="rounded-full bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-600 dark:text-red-300 tabular-nums">
                    {errorCount} {errorCount === 1 ? 'error' : 'errors'}
                  </span>
                )}
                {consoleOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--muted)]" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5 text-[var(--muted)]" />
                )}
              </button>

              {consoleEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConsoleEntries([])}
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  aria-label="Clear console"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {consoleOpen && (
              <div className="kemio-scroll max-h-44 overflow-y-auto border-t border-[var(--border)] bg-[var(--sidebar)] px-3 py-2 font-mono text-[12px] leading-relaxed">
                {consoleEntries.length === 0 ? (
                  <p className="py-2 text-[11px] font-sans text-[var(--dim)]">
                    Console output, logs, and runtime errors appear here.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {consoleEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className={`flex items-start justify-between gap-2 rounded-lg px-2 py-1 whitespace-pre-wrap break-words ${
                          entry.level === 'error'
                            ? 'border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-200'
                            : entry.level === 'warn'
                              ? 'border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-200'
                              : entry.level === 'system'
                                ? 'text-[11px] font-sans text-[var(--muted)] italic'
                                : 'text-[var(--text)]'
                        }`}
                      >
                        <span className="min-w-0 flex-1">{entry.text}</span>
                        {entry.level === 'error' && (
                          <button
                            type="button"
                            onClick={() => void triggerRepair(entry.text, true)}
                            disabled={fixState.status === 'fixing'}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-500/35 bg-red-500/15 px-2 py-0.5 font-sans text-[11px] font-medium text-red-700 transition-colors hover:bg-red-500/25 disabled:opacity-50 dark:text-red-200"
                          >
                            <Wrench className="h-3 w-3" />
                            <span>Fix with Kemio</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
