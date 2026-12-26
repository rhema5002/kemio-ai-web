import React, { useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Play,
  Presentation,
} from 'lucide-react';
import {
  classifyLanguage,
  createArtifact,
  downloadArtifact,
  isTableOrSampleDataBlock,
  splitMarkdownCodeSegments,
  type ArtifactKind,
  type CodeArtifact,
} from '../lib/codeRunner';
import {
  ARTIFACT_KIND_META,
  detectArtifactKind,
  detectStructuredMessageArtifact,
} from '../lib/officeArtifacts';

interface RichMessageProps {
  content: string;
  inverted?: boolean;
  isStreaming?: boolean;
  promptHint?: string;
  lockedArtifact?: CodeArtifact | null;
  onOpenArtifact?: (artifact: CodeArtifact) => void;
}

function getKindIcon(kind: ArtifactKind) {
  switch (kind) {
    case 'pptx':
      return Presentation;
    case 'docx':
      return FileText;
    case 'xlsx':
      return FileSpreadsheet;
    case 'access':
      return Database;
    default:
      return Code2;
  }
}

function getStreamingCardLabel(kind: ArtifactKind, language?: string, label?: string): string {
  if (kind === 'pptx') return 'Creating PowerPoint…';
  if (kind === 'docx') return 'Creating Word Document…';
  if (kind === 'xlsx') return 'Building Spreadsheet…';
  if (kind === 'access') return 'Creating Access DB…';

  const norm = (language || '').trim().toLowerCase();
  if (norm === 'html' || norm === 'htm') return 'Writing HTML…';
  if (norm === 'svg') return 'Drawing SVG…';
  if (norm === 'css' || norm === 'scss') return 'Writing CSS…';
  if (norm === 'jsx' || norm === 'tsx' || norm === 'react') return 'Writing React…';
  if (norm === 'js' || norm === 'javascript' || norm === 'mjs' || norm === 'cjs') {
    return 'Writing JavaScript…';
  }
  if (norm === 'ts' || norm === 'typescript') return 'Writing TypeScript…';
  if (norm === 'py' || norm === 'python' || norm === 'python3') return 'Writing Python…';
  if (norm === 'sql') return 'Writing SQL…';
  if (norm === 'json') return 'Writing JSON…';
  return label && label !== 'Code' ? `Writing ${label}…` : 'Writing Code…';
}

function ArtifactCard({
  code,
  kind,
  language,
  blockKey,
  titleOverride,
  subtitleLabel,
  runnable = false,
  isStreaming = false,
  onOpenArtifact,
}: {
  code: string;
  kind: ArtifactKind;
  language?: string;
  blockKey?: string;
  titleOverride?: string;
  subtitleLabel: string;
  runnable?: boolean;
  isStreaming?: boolean;
  onOpenArtifact: (artifact: CodeArtifact) => void;
}) {
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const isOfficeArtifact = kind !== 'code';
  const KindIcon = getKindIcon(kind);
  const cardTitle = isStreaming
    ? getStreamingCardLabel(kind, language, classifyLanguage(language).label)
    : titleOverride ||
      (isOfficeArtifact
        ? ARTIFACT_KIND_META[kind].cardTitle
        : runnable
          ? 'Open Code & Run'
          : 'Open in Code Canvas');

  const handleOpen = () => {
    const artifact = createArtifact(code, isOfficeArtifact ? kind : language);
    if (titleOverride && !isStreaming) {
      artifact.title = titleOverride;
    }
    artifact.blockKey = blockKey;
    artifact.isStreaming = isStreaming;
    onOpenArtifact(artifact);
  };

  const handleDownload = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (isStreaming || isDownloading) return;
    setIsDownloading(true);
    try {
      await downloadArtifact(code, {
        kind,
        language: isOfficeArtifact ? kind : language,
      });
      setDownloaded(true);
      window.setTimeout(() => setDownloaded(false), 1800);
    } catch {
      // ignore download errors
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpen();
        }
      }}
      className={`group flex w-full cursor-pointer flex-wrap items-center justify-between gap-2.5 rounded-xl border bg-[var(--surface)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-icon)]/50 ${
        isStreaming ? 'border-[var(--accent-icon)]/45' : 'border-[var(--border)]'
      }`}
    >
      <div className="flex min-w-0 shrink-0 items-center gap-2.5">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent-icon)]">
          {isStreaming ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <KindIcon className="h-4 w-4" />
          )}
        </span>
        <div className="min-w-0">
          <div
            className={`font-display text-[13px] font-semibold text-[var(--text)] ${
              titleOverride && !isStreaming
                ? 'max-w-[240px] truncate sm:max-w-[340px]'
                : 'whitespace-nowrap'
            }`}
            title={cardTitle}
          >
            {cardTitle}
          </div>
          <div className="flex items-center gap-1.5 whitespace-nowrap text-[11px] text-[var(--muted)]">
            {isStreaming && (
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--accent-icon)]" />
            )}
            <span>{subtitleLabel}</span>
          </div>
        </div>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={(e) => void handleDownload(e)}
          disabled={isStreaming || isDownloading}
          className="inline-flex min-h-[30px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--sidebar)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text)] transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)] disabled:cursor-not-allowed disabled:opacity-50"
          aria-label={downloaded ? 'Downloaded' : 'Download artifact'}
          title="Download"
        >
          {isDownloading ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
          ) : downloaded ? (
            <Check className="h-3 w-3 shrink-0" />
          ) : (
            <Download className="h-3 w-3 shrink-0" />
          )}
          <span>{downloaded ? 'Saved' : 'Download'}</span>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleOpen();
          }}
          className="inline-flex min-h-[30px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--btn-primary-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)]"
        >
          {isStreaming ? (
            <KindIcon className="h-3 w-3 shrink-0" />
          ) : !isOfficeArtifact && runnable ? (
            <Play className="h-3 w-3 shrink-0 fill-current" />
          ) : (
            <KindIcon className="h-3 w-3 shrink-0" />
          )}
          <span>{isStreaming ? 'Watch live' : !isOfficeArtifact && runnable ? 'Run' : 'Open'}</span>
        </button>
      </div>
    </div>
  );
}

function CodeBlock({
  code,
  language,
  blockKey,
  isStreaming = false,
  onOpenArtifact,
}: {
  code: string;
  language?: string;
  blockKey?: string;
  isStreaming?: boolean;
  onOpenArtifact?: (artifact: CodeArtifact) => void;
}) {
  const [copied, setCopied] = useState(false);

  const kind = detectArtifactKind(language, code);
  const isOfficeArtifact = kind !== 'code';
  const isTableData = kind === 'code' && isTableOrSampleDataBlock(code, language);
  const info = classifyLanguage(language);
  const lineCount = code ? code.split('\n').length : 0;
  const runnable = info.runtime !== 'text';
  const hasRunnerCard = Boolean(onOpenArtifact) && !isTableData;
  const isFullWebOrLong =
    isOfficeArtifact ||
    info.normalized === 'html' ||
    info.normalized === 'htm' ||
    info.normalized === 'svg' ||
    info.runtime === 'web' ||
    lineCount > 20;
  const collapsible =
    hasRunnerCard && (isStreaming || isOfficeArtifact || (runnable && isFullWebOrLong));
  const badgeLabel = isOfficeArtifact ? ARTIFACT_KIND_META[kind].label : info.label;
  const subtitleLabel = isStreaming
    ? lineCount > 0
      ? `${badgeLabel} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'} · Tap to preview live`
      : `${badgeLabel} · Tap to watch live`
    : `${badgeLabel} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  if (isTableData) {
    return (
      <div className="my-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <pre className="kemio-scroll overflow-x-auto p-3.5 text-[12.5px] leading-relaxed font-mono text-[var(--text)]">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  const shouldRenderCode = !collapsible;

  return (
    <div className="my-3 space-y-2">
      {hasRunnerCard && onOpenArtifact && (
        <ArtifactCard
          code={code}
          kind={kind}
          language={language}
          blockKey={blockKey}
          subtitleLabel={subtitleLabel}
          runnable={runnable}
          isStreaming={isStreaming}
          onOpenArtifact={onOpenArtifact}
        />
      )}

      {shouldRenderCode && (
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--code-bg)] text-[var(--code-text)]">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[var(--code-header)] px-3.5 py-2 text-xs text-slate-300">
            <span className="font-mono">{language || 'code'}</span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="kemio-scroll-dark overflow-x-auto p-3.5 text-[13px] leading-relaxed font-mono">
            <code>{code}</code>
          </pre>
        </div>
      )}
    </div>
  );
}

function renderInline(text: string, keyPrefix: string, inverted?: boolean): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\[[^\]]+\]\(https?:\/\/[^)]+\)|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${i++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={key}
          className={
            inverted
              ? 'rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[0.88em] text-[var(--text)]'
              : 'rounded border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[0.88em] text-[var(--text)]'
          }
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      tokens.push(
        <strong key={key} className="font-semibold text-[var(--text)]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('[') && token.includes('](')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (linkMatch) {
        tokens.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent-icon)] underline underline-offset-2 hover:opacity-80"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        tokens.push(token);
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else {
      tokens.push(token);
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

export function RichMessage({
  content,
  inverted,
  isStreaming = false,
  promptHint,
  lockedArtifact,
  onOpenArtifact,
}: RichMessageProps) {
  if (!content) return null;

  // Strict streaming card lock: while streaming a detected/fenced artifact, render ONLY
  // its brief conversational intro (if any) and the single locked pulsing card.
  if (onOpenArtifact && !inverted && isStreaming && lockedArtifact) {
    const resolvedKind: ArtifactKind = lockedArtifact.kind ?? 'code';
    const isCode = resolvedKind === 'code';
    const codeInfo = isCode ? classifyLanguage(lockedArtifact.language || 'code') : null;
    const badgeLabel = isCode ? codeInfo!.label : ARTIFACT_KIND_META[resolvedKind].label;
    const lineCount = lockedArtifact.code ? lockedArtifact.code.split('\n').length : 0;
    const subtitleLabel =
      lineCount > 0
        ? `${badgeLabel} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'} · Tap to preview live`
        : `${badgeLabel} · Tap to watch live`;

    return (
      <div className="space-y-3 text-[15px] leading-[1.65] break-words text-[var(--text)]">
        {lockedArtifact.introText && <RichMessage content={lockedArtifact.introText} />}
        <ArtifactCard
          key={lockedArtifact.id}
          code={lockedArtifact.code}
          kind={resolvedKind}
          language={isCode ? lockedArtifact.language : resolvedKind}
          blockKey={lockedArtifact.blockKey}
          titleOverride={lockedArtifact.title}
          subtitleLabel={subtitleLabel}
          runnable={isCode ? lockedArtifact.runtime !== 'text' : false}
          isStreaming
          onOpenArtifact={() => onOpenArtifact(lockedArtifact)}
        />
      </div>
    );
  }

  if (onOpenArtifact && !inverted) {
    const detected = detectStructuredMessageArtifact(content, { isStreaming, promptHint });
    if (detected) {
      const resolvedKind: ArtifactKind = detected.kind;
      const isCode = resolvedKind === 'code';
      const codeInfo = isCode ? classifyLanguage(detected.language || 'html') : null;
      const badgeLabel = isCode ? codeInfo!.label : ARTIFACT_KIND_META[resolvedKind].label;
      const lineCount = detected.source ? detected.source.split('\n').length : 0;
      const subtitleLabel = isStreaming
        ? lineCount > 0
          ? `${badgeLabel} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'} · Tap to preview live`
          : `${badgeLabel} · Tap to watch live`
        : `${badgeLabel} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`;
      return (
        <div className="space-y-3 text-[15px] leading-[1.65] break-words text-[var(--text)]">
          {detected.introText && <RichMessage content={detected.introText} />}
          <ArtifactCard
            key={`detected-${resolvedKind}`}
            code={detected.source}
            kind={resolvedKind}
            language={isCode ? detected.language || 'html' : resolvedKind}
            blockKey="detected"
            titleOverride={
              detected.title ||
              (isCode ? `${codeInfo!.label} Preview` : ARTIFACT_KIND_META[resolvedKind].cardTitle)
            }
            subtitleLabel={subtitleLabel}
            runnable={isCode ? codeInfo!.runtime !== 'text' : false}
            isStreaming={isStreaming}
            onOpenArtifact={onOpenArtifact}
          />
          {detected.outroText && <RichMessage content={detected.outroText} />}
        </div>
      );
    }
  }

  const segments = splitMarkdownCodeSegments(content, isStreaming && !inverted);

  return (
    <div className="space-y-2.5 text-[15px] leading-[1.65] break-words text-[var(--text)]">
      {segments.map((seg, sIdx) => {
        if (seg.type === 'code') {
          return (
            <CodeBlock
              key={seg.blockKey || `code-${sIdx}`}
              code={seg.value}
              language={seg.lang}
              blockKey={seg.blockKey}
              isStreaming={Boolean(isStreaming && seg.isOpen)}
              onOpenArtifact={onOpenArtifact}
            />
          );
        }

        const lines = seg.value.split('\n');
        const blocks: React.ReactNode[] = [];
        let listBuffer: { ordered: boolean; items: string[] } | null = null;
        let pBuffer: string[] = [];

        const flushParagraph = (key: string) => {
          if (pBuffer.length === 0) return;
          const joined = pBuffer.join(' ');
          pBuffer = [];
          blocks.push(
            <p key={key}>{renderInline(joined, key, inverted)}</p>
          );
        };

        const flushList = (key: string) => {
          if (!listBuffer) return;
          const { ordered, items } = listBuffer;
          listBuffer = null;
          if (ordered) {
            blocks.push(
              <ol key={key} className="my-2 list-decimal space-y-1 pl-5">
                {items.map((item, i) => (
                  <li key={`${key}-${i}`}>{renderInline(item, `${key}-${i}`, inverted)}</li>
                ))}
              </ol>
            );
          } else {
            blocks.push(
              <ul key={key} className="my-2 list-disc space-y-1 pl-5">
                {items.map((item, i) => (
                  <li key={`${key}-${i}`}>{renderInline(item, `${key}-${i}`, inverted)}</li>
                ))}
              </ul>
            );
          }
        };

        lines.forEach((rawLine, lIdx) => {
          const line = rawLine.trimEnd();
          const key = `s${sIdx}-l${lIdx}`;

          if (!line.trim()) {
            flushParagraph(`p-${key}`);
            flushList(`ul-${key}`);
            return;
          }

          const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
          if (headingMatch) {
            flushParagraph(`p-${key}`);
            flushList(`ul-${key}`);
            const level = headingMatch[1].length;
            const cls =
              level === 1
                ? 'font-display text-lg font-semibold tracking-tight text-[var(--text)] pt-1'
                : level === 2
                  ? 'font-display text-base font-semibold tracking-tight text-[var(--text)] pt-1'
                  : 'font-display text-[15px] font-semibold text-[var(--text)] pt-0.5';
            blocks.push(
              <h4 key={key} className={cls}>
                {renderInline(headingMatch[2], key, inverted)}
              </h4>
            );
            return;
          }

          const ulMatch = line.match(/^\s*[-*+]\s+(.+)$/);
          if (ulMatch) {
            flushParagraph(`p-${key}`);
            if (!listBuffer || listBuffer.ordered) {
              flushList(`ol-${key}`);
              listBuffer = { ordered: false, items: [] };
            }
            listBuffer.items.push(ulMatch[1]);
            return;
          }

          const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
          if (olMatch) {
            flushParagraph(`p-${key}`);
            if (!listBuffer || !listBuffer.ordered) {
              flushList(`ul-${key}`);
              listBuffer = { ordered: true, items: [] };
            }
            listBuffer.items.push(olMatch[1]);
            return;
          }

          flushList(`list-${key}`);
          pBuffer.push(line.trim());
        });

        flushParagraph(`p-end-${sIdx}`);
        flushList(`list-end-${sIdx}`);

        return <React.Fragment key={`seg-${sIdx}`}>{blocks}</React.Fragment>;
      })}
    </div>
  );
}
