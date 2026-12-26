import {
  ARTIFACT_KIND_META,
  detectArtifactKind,
  detectStructuredMessageArtifact,
  exportAccessPackage,
  exportDocx,
  exportPptx,
  exportXlsx,
  parseAccessSpec,
  parseDocxSpec,
  parsePptxSpec,
  parseXlsxSpec,
  type ArtifactKind,
} from './officeArtifacts';

export type CodeRuntime = 'web' | 'js' | 'python' | 'text';
export type { ArtifactKind };

export interface CodeArtifact {
  id: string;
  kind?: ArtifactKind;
  language: string;
  runtime: CodeRuntime;
  label: string;
  title: string;
  code: string;
  /** Links an open drawer to a message's artifact so it updates live during streaming. */
  messageId?: string;
  blockKey?: string;
  isStreaming?: boolean;
  /** Brief conversational intro line preserved outside the streaming artifact card. */
  introText?: string;
}

export interface MarkdownMessageSegment {
  type: 'text' | 'code';
  value: string;
  lang?: string;
  isOpen?: boolean;
  blockKey?: string;
}

/**
 * Returns true when a fenced block contains a Markdown pipe table, ASCII grid table,
 * or non-DDL database sample/table text so it is never wrapped in an "Open in Code Canvas" card.
 */
export function isTableOrSampleDataBlock(code: string, rawLang?: string): boolean {
  const text = (code || '').trim();
  if (!text) return false;
  const norm = (rawLang || '').trim().toLowerCase();

  // Real runnable/programming languages stay code
  const codeLangs = new Set([
    'html', 'htm', 'svg', 'css', 'scss',
    'js', 'javascript', 'mjs', 'cjs', 'ts', 'typescript', 'jsx', 'tsx', 'react',
    'py', 'python', 'python3', 'java', 'c', 'cpp', 'csharp', 'cs', 'go', 'rust', 'rs',
    'ruby', 'rb', 'php', 'swift', 'kotlin', 'sh', 'bash', 'shell', 'zsh', 'json', 'yaml', 'yml', 'xml',
  ]);
  if (codeLangs.has(norm)) return false;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return false;

  // ASCII box/grid tables (+---+---+)
  if (lines.some((l) => /^[+|][-=+]{3,}[+|]$/.test(l))) {
    return true;
  }

  // Markdown pipe tables (`| ... |` header + `| --- |` divider, or 2+ multi-pipe rows)
  const hasDivider = lines.some((l) => /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(l));
  const multiPipeRows = lines.filter((l) => (l.match(/\|/g) || []).length >= 2).length;
  if ((hasDivider && multiPipeRows >= 2) || multiPipeRows >= 2) {
    return true;
  }

  // Unlabeled/text/markdown table schema or Access sample records
  if (
    ['', 'text', 'txt', 'plain', 'md', 'markdown', 'ascii', 'table', 'csv', 'tsv'].includes(norm) &&
    (/\b(?:autonumber|short\s+text|long\s+text)\b/i.test(text) ||
      /^table\s*:\s*[A-Za-z0-9_ ]+/im.test(text))
  ) {
    return true;
  }

  // SQL sample-only records (INSERT/SELECT rows with no DDL) shouldn't spawn a Code Canvas card
  if (norm === 'sql' && !/\bCREATE\s+TABLE\b/i.test(text) && /\b(?:INSERT\s+INTO|SELECT)\s+/i.test(text)) {
    return true;
  }

  return false;
}

/**
 * Resolves the single active artifact candidate for a streaming message so App can lock
 * one artifact object per message ID and hide its raw body behind a pulsing card immediately.
 */
export function resolveStreamingArtifactCandidate(
  content: string,
  messageId: string,
  promptHint?: string
): CodeArtifact | null {
  const detected = detectStructuredMessageArtifact(content, {
    isStreaming: true,
    promptHint,
  });
  if (detected) {
    if (detected.kind === 'code') {
      const info = classifyLanguage(detected.language || 'html');
      return {
        id: `art_${messageId}`,
        messageId,
        blockKey: 'detected',
        kind: 'code',
        language: info.normalized,
        runtime: info.runtime,
        label: info.label,
        title: detected.title || `${info.label} Preview`,
        code: detected.source,
        isStreaming: true,
        introText: detected.introText,
      };
    }
    const meta = ARTIFACT_KIND_META[detected.kind];
    return {
      id: `art_${messageId}`,
      messageId,
      blockKey: 'detected',
      kind: detected.kind,
      language: detected.kind,
      runtime: 'text',
      label: meta.label,
      title: detected.title || meta.cardTitle,
      code: detected.source,
      isStreaming: true,
      introText: detected.introText,
    };
  }

  const segments = splitMarkdownCodeSegments(content, true);
  const openSeg = segments.find((s) => s.type === 'code' && s.isOpen);
  if (!openSeg) return null;

  // Never lock a Markdown/ASCII/sample-data table fence as a Code Canvas artifact
  if (isTableOrSampleDataBlock(openSeg.value, openSeg.lang)) {
    return null;
  }

  const firstIdx = segments.indexOf(openSeg);
  const leadText = segments
    .slice(0, firstIdx)
    .filter((s) => s.type === 'text')
    .map((s) => s.value)
    .join('')
    .trim();

  const kind = detectArtifactKind(openSeg.lang, openSeg.value);
  const info = classifyLanguage(openSeg.lang);
  if (kind !== 'code') {
    const meta = ARTIFACT_KIND_META[kind];
    return {
      id: `art_${messageId}`,
      messageId,
      blockKey: openSeg.blockKey || 'code-0',
      kind,
      language: info.normalized === 'json' ? kind : info.normalized,
      runtime: 'text',
      label: meta.label,
      title: meta.cardTitle,
      code: openSeg.value,
      isStreaming: true,
      introText: leadText && leadText.length <= 280 ? leadText : undefined,
    };
  }

  return {
    id: `art_${messageId}`,
    messageId,
    blockKey: openSeg.blockKey || 'code-0',
    kind: 'code',
    language: info.normalized,
    runtime: info.runtime,
    label: info.label,
    title: info.runtime === 'web' ? `${info.label} Preview` : `${info.label} Snippet`,
    code: openSeg.value,
    isStreaming: true,
    introText: leadText && leadText.length <= 280 ? leadText : undefined,
  };
}

/**
 * Splits a message into text and fenced code segments.
 * When `captureUnclosed` is true (streaming), an unclosed trailing ```lang block
 * is returned immediately as a `code` segment with `isOpen: true`.
 */
export function splitMarkdownCodeSegments(
  content: string,
  captureUnclosed = false
): MarkdownMessageSegment[] {
  const segments: MarkdownMessageSegment[] = [];
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIdx = 0;
  let codeIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ type: 'text', value: content.slice(lastIdx, match.index) });
    }
    segments.push({
      type: 'code',
      lang: match[1] || undefined,
      value: match[2].replace(/\n$/, ''),
      isOpen: false,
      blockKey: `code-${codeIndex++}`,
    });
    lastIdx = fenceRegex.lastIndex;
  }

  const tail = content.slice(lastIdx);
  if (tail.length > 0) {
    if (captureUnclosed) {
      const openFenceMatch = tail.match(/```([a-zA-Z0-9_+-]*)(?:\r?\n|$)([\s\S]*)$/);
      if (openFenceMatch && openFenceMatch.index !== undefined) {
        if (openFenceMatch.index > 0) {
          segments.push({ type: 'text', value: tail.slice(0, openFenceMatch.index) });
        }
        segments.push({
          type: 'code',
          lang: openFenceMatch[1] || undefined,
          value: (openFenceMatch[2] || '').replace(/\n$/, ''),
          isOpen: true,
          blockKey: `code-${codeIndex++}`,
        });
        return segments;
      }
    }
    segments.push({ type: 'text', value: tail });
  }

  return segments;
}

export interface ConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error' | 'system';
  text: string;
  timestamp: number;
}

export function classifyLanguage(rawLang?: string): {
  runtime: CodeRuntime;
  normalized: string;
  label: string;
} {
  const norm = (rawLang || '').trim().toLowerCase();

  if (['pptx', 'ppt', 'powerpoint', 'slides', 'deck'].includes(norm)) {
    return { runtime: 'text', normalized: 'pptx', label: 'PowerPoint' };
  }
  if (['docx', 'doc', 'word', 'report'].includes(norm)) {
    return { runtime: 'text', normalized: 'docx', label: 'Word' };
  }
  if (['xlsx', 'xls', 'excel', 'spreadsheet', 'sheet', 'csv'].includes(norm)) {
    return { runtime: 'text', normalized: 'xlsx', label: 'Excel' };
  }
  if (['access', 'accdb', 'msaccess', 'db-schema', 'database'].includes(norm)) {
    return { runtime: 'text', normalized: 'access', label: 'Access DB' };
  }
  if (norm === 'html' || norm === 'htm' || norm === 'svg') {
    return { runtime: 'web', normalized: norm, label: norm.toUpperCase() };
  }
  if (norm === 'css' || norm === 'scss') {
    return { runtime: 'web', normalized: 'css', label: 'CSS' };
  }
  if (norm === 'jsx' || norm === 'tsx' || norm === 'react') {
    return { runtime: 'web', normalized: norm, label: norm.toUpperCase() };
  }
  if (norm === 'js' || norm === 'javascript' || norm === 'mjs' || norm === 'cjs') {
    return { runtime: 'js', normalized: 'javascript', label: 'JavaScript' };
  }
  if (norm === 'ts' || norm === 'typescript') {
    return { runtime: 'js', normalized: 'typescript', label: 'TypeScript' };
  }
  if (norm === 'py' || norm === 'python' || norm === 'python3') {
    return { runtime: 'python', normalized: 'python', label: 'Python' };
  }

  return {
    runtime: 'text',
    normalized: norm || 'text',
    label: norm ? norm.toUpperCase() : 'Code',
  };
}

export function createArtifact(code: string, rawLang?: string, id?: string): CodeArtifact {
  const kind = detectArtifactKind(rawLang, code);
  const info = classifyLanguage(rawLang);
  if (kind !== 'code') {
    const meta = ARTIFACT_KIND_META[kind];
    const parsedTitle =
      kind === 'pptx'
        ? parsePptxSpec(code)?.title
        : kind === 'docx'
          ? parseDocxSpec(code)?.title
          : kind === 'xlsx'
            ? parseXlsxSpec(code)?.title
            : parseAccessSpec(code)?.title;
    return {
      id: id || `art_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind,
      language: info.normalized === 'json' ? kind : info.normalized,
      runtime: 'text',
      label: meta.label,
      title: parsedTitle || `${meta.label} Artifact`,
      code,
    };
  }

  const titleMap: Record<CodeRuntime, string> = {
    web: `${info.label} Preview`,
    js: `${info.label} Sandbox`,
    python: 'Python Runner',
    text: `${info.label} Snippet`,
  };
  return {
    id: id || `art_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    kind: 'code',
    language: info.normalized,
    runtime: info.runtime,
    label: info.label,
    title: titleMap[info.runtime],
    code,
  };
}

/**
 * Re-extracts the latest code/title/kind for an already-open artifact linked to a
 * message so the right-hand drawer streams updates in real time.
 */
export function extractArtifactUpdateFromMessage(
  content: string,
  current: CodeArtifact,
  isMessageStreaming: boolean,
  promptHint?: string
): Partial<CodeArtifact> | null {
  if (!current.blockKey) return null;

  if (current.blockKey === 'detected') {
    const detected = detectStructuredMessageArtifact(content, {
      isStreaming: isMessageStreaming,
      promptHint,
    });
    if (!detected) {
      return isMessageStreaming ? null : { isStreaming: false };
    }
    if (detected.kind === 'code') {
      const info = classifyLanguage(detected.language ?? current.language);
      return {
        kind: 'code',
        language: info.normalized,
        runtime: info.runtime,
        label: info.label,
        title: detected.title || current.title || `${info.label} Preview`,
        code: detected.source,
        isStreaming: isMessageStreaming,
      };
    }
    const meta = ARTIFACT_KIND_META[detected.kind];
    return {
      kind: detected.kind,
      language: detected.kind,
      runtime: 'text',
      label: meta.label,
      title: detected.title || current.title || meta.cardTitle,
      code: detected.source,
      isStreaming: isMessageStreaming,
    };
  }

  const segments = splitMarkdownCodeSegments(content, isMessageStreaming);
  const seg = segments.find((s) => s.type === 'code' && s.blockKey === current.blockKey);
  if (!seg) return null;

  const kind = detectArtifactKind(seg.lang ?? current.language, seg.value);
  const info = classifyLanguage(seg.lang ?? current.language);
  const isBlockStreaming = Boolean(isMessageStreaming && seg.isOpen);

  if (kind !== 'code') {
    const meta = ARTIFACT_KIND_META[kind];
    const parsedTitle =
      kind === 'pptx'
        ? parsePptxSpec(seg.value)?.title
        : kind === 'docx'
          ? parseDocxSpec(seg.value)?.title
          : kind === 'xlsx'
            ? parseXlsxSpec(seg.value)?.title
            : parseAccessSpec(seg.value)?.title;
    return {
      kind,
      language: info.normalized === 'json' ? kind : info.normalized,
      runtime: 'text',
      label: meta.label,
      title: parsedTitle || current.title || `${meta.label} Artifact`,
      code: seg.value,
      isStreaming: isBlockStreaming,
    };
  }

  const titleMap: Record<CodeRuntime, string> = {
    web: `${info.label} Preview`,
    js: `${info.label} Sandbox`,
    python: 'Python Runner',
    text: `${info.label} Snippet`,
  };
  return {
    kind: 'code',
    language: info.normalized,
    runtime: info.runtime,
    label: info.label,
    title: titleMap[info.runtime],
    code: seg.value,
    isStreaming: isBlockStreaming,
  };
}

const EXTENSION_MAP: Record<string, string> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  css: 'css',
  scss: 'css',
  js: 'js',
  javascript: 'js',
  mjs: 'js',
  cjs: 'js',
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  jsx: 'jsx',
  react: 'jsx',
  py: 'py',
  python: 'py',
  python3: 'py',
  json: 'json',
  sh: 'sh',
  bash: 'sh',
  shell: 'sh',
  zsh: 'sh',
  sql: 'sql',
  md: 'md',
  markdown: 'md',
  csv: 'csv',
};

const MIME_MAP: Record<string, string> = {
  html: 'text/html;charset=utf-8',
  svg: 'image/svg+xml;charset=utf-8',
  css: 'text/css;charset=utf-8',
  js: 'text/javascript;charset=utf-8',
  jsx: 'text/javascript;charset=utf-8',
  ts: 'text/typescript;charset=utf-8',
  tsx: 'text/typescript;charset=utf-8',
  py: 'text/x-python;charset=utf-8',
  json: 'application/json;charset=utf-8',
  sh: 'text/x-shellscript;charset=utf-8',
  sql: 'application/sql;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
  csv: 'text/csv;charset=utf-8',
  txt: 'text/plain;charset=utf-8',
};

export function getExtensionForLanguage(rawLang?: string): string {
  const norm = (rawLang || '').trim().toLowerCase();
  return EXTENSION_MAP[norm] || 'txt';
}

export function downloadCodeFile(
  code: string,
  language?: string,
  filename?: string
): string {
  const ext = getExtensionForLanguage(language);
  const sanitizedName = filename
    ? filename.trim().replace(/[\\/]+/g, '-').replace(/^\.+/, '')
    : '';
  const finalName = sanitizedName
    ? sanitizedName.includes('.')
      ? sanitizedName
      : `${sanitizedName}.${ext}`
    : `kemio-code.${ext}`;

  const mime = MIME_MAP[ext] || MIME_MAP.txt;
  const blob = new Blob([code], { type: mime });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = finalName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);

  return finalName;
}

/**
 * Exports real Office/Access files (.pptx, .docx, .xlsx, or Access ready-to-import .zip)
 * when the artifact spec parses cleanly; otherwise falls back to downloadCodeFile.
 */
export async function downloadArtifact(
  code: string,
  options: { kind?: ArtifactKind; language?: string; filename?: string } = {}
): Promise<{ filename: string; exportedAs: ArtifactKind | 'fallback' }> {
  const kind = options.kind ?? detectArtifactKind(options.language, code);

  if (kind === 'pptx') {
    const spec = parsePptxSpec(code);
    if (spec) {
      const filename = await exportPptx(spec, options.filename);
      return { filename, exportedAs: 'pptx' };
    }
  } else if (kind === 'docx') {
    const spec = parseDocxSpec(code);
    if (spec) {
      const filename = await exportDocx(spec, options.filename);
      return { filename, exportedAs: 'docx' };
    }
  } else if (kind === 'xlsx') {
    const spec = parseXlsxSpec(code);
    if (spec) {
      const filename = await exportXlsx(spec, options.filename);
      return { filename, exportedAs: 'xlsx' };
    }
  } else if (kind === 'access') {
    const spec = parseAccessSpec(code);
    if (spec) {
      const filename = await exportAccessPackage(spec, options.filename);
      return { filename, exportedAs: 'access' };
    }
  }

  const trimmed = code.trim();
  const fallbackLang =
    options.language && !['pptx', 'docx', 'xlsx', 'access'].includes(options.language.toLowerCase())
      ? options.language
      : trimmed.startsWith('{') || trimmed.startsWith('[')
        ? 'json'
        : kind === 'access' && /CREATE\s+TABLE/i.test(trimmed)
          ? 'sql'
          : 'txt';
  return {
    filename: downloadCodeFile(code, fallbackLang, options.filename),
    exportedAs: 'fallback',
  };
}

/** Escape closing </script> tags safely inside injected inline scripts. */
function escapeScriptClose(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script');
}

function buildBridgeScript(runId: string): string {
  return `<script>
(function() {
  var RUN_ID = ${JSON.stringify(runId)};
  function safeSerialize(val) {
    if (val === undefined) return 'undefined';
    if (val === null) return 'null';
    if (typeof val === 'string') return val;
    if (val instanceof Error) return val.stack || (val.name + ': ' + val.message);
    if (typeof val === 'function') return '[Function: ' + (val.name || 'anonymous') + ']';
    try {
      var seen = [];
      return JSON.stringify(val, function(k, v) {
        if (typeof v === 'object' && v !== null) {
          if (seen.indexOf(v) !== -1) return '[Circular]';
          seen.push(v);
        }
        return v;
      }, 2);
    } catch (e) {
      return String(val);
    }
  }
  function post(type, payload) {
    try {
      window.parent.postMessage(Object.assign({ source: 'kemio-runner', runId: RUN_ID, type: type }, payload), '*');
    } catch (e) {}
  }
  ['log', 'info', 'warn', 'error'].forEach(function(level) {
    var orig = console[level];
    console[level] = function() {
      var args = Array.prototype.slice.call(arguments).map(safeSerialize);
      post(level === 'error' ? 'error' : 'log', { level: level, text: args.join(' ') });
      if (orig && orig.apply) {
        try { orig.apply(console, arguments); } catch (e) {}
      }
    };
  });
  window.onerror = function(message, source, lineno, colno, error) {
    var loc = (lineno ? ' (line ' + lineno + (colno ? ':' + colno : '') + ')' : '');
    var detail = error && error.stack ? error.stack : (String(message) + loc);
    post('error', { level: 'error', text: detail });
    return false;
  };
  window.addEventListener('unhandledrejection', function(event) {
    var reason = event && event.reason ? safeSerialize(event.reason) : 'Unhandled promise rejection';
    post('error', { level: 'error', text: 'Unhandled Rejection: ' + reason });
  });
  window.addEventListener('DOMContentLoaded', function() {
    post('ready', {});
  });
  window.addEventListener('load', function() {
    post('ready', {});
  });
})();
</script>`;
}

/**
 * Generates self-contained sandboxed HTML for <iframe sandbox="allow-scripts">.
 * Supports full HTML docs, fragments, CSS previews, vanilla JS/TS, and JSX/TSX via React + Babel.
 */
export function buildSandboxHtml(
  code: string,
  language: string,
  runId: string,
  isDarkTheme: boolean
): string {
  const bridge = buildBridgeScript(runId);
  const lang = language.toLowerCase();
  const fg = isDarkTheme ? '#f3f3f6' : '#0f172a';
  const bg = isDarkTheme ? '#0b0b0d' : '#ffffff';
  const muted = isDarkTheme ? '#8b8b99' : '#475569';

  if (lang === 'html' || lang === 'htm' || lang === 'svg') {
    const hasHtmlTag = /<html[\s>]/i.test(code);
    const hasHeadTag = /<head[\s>]/i.test(code);
    if (hasHtmlTag && hasHeadTag) {
      return code.replace(/<head[^>]*>/i, (match) => `${match}\n${bridge}`);
    }
    if (hasHtmlTag) {
      return code.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${bridge}</head>`);
    }
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridge}
  <style>
    body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; color: ${fg}; background: ${bg}; }
  </style>
</head>
<body>
${code}
</body>
</html>`;
  }

  if (lang === 'css') {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridge}
  <style>
    body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; color: ${fg}; background: ${bg}; }
    ${code}
  </style>
</head>
<body>
  <div class="preview-card">
    <h2>CSS Preview</h2>
    <p>Styles from your snippet are applied to this canvas.</p>
    <button type="button">Sample button</button>
  </div>
</body>
</html>`;
  }

  if (lang === 'jsx' || lang === 'tsx' || lang === 'react') {
    const safeCode = escapeScriptClose(code);
    // Rewrite common ES module syntax so Babel standalone can run React snippets cleanly in-browser.
    const preparedCode = safeCode
      .replace(/^\s*import\s+[\s\S]*?from\s+['"]react['"];?\s*$/gm, '')
      .replace(/^\s*import\s+[\s\S]*?from\s+['"]react-dom(?:\/client)?['"];?\s*$/gm, '')
      .replace(/^\s*export\s+default\s+function\s+([A-Za-z0-9_]+)/gm, 'function $1')
      .replace(/^\s*export\s+default\s+class\s+([A-Za-z0-9_]+)/gm, 'class $1')
      .replace(/^\s*export\s+default\s+/gm, 'const __KemioDefault__ = ')
      .replace(/^\s*export\s+(?=(?:const|let|var|function|class)\b)/gm, '');

    const defaultExportMatch =
      code.match(/export\s+default\s+(?:function|class)\s+([A-Za-z0-9_]+)/) ||
      code.match(/function\s+(App|Demo|Main|Example|Component)\s*\(/) ||
      code.match(/const\s+(App|Demo|Main|Example|Component)\s*=/);
    const componentName = defaultExportMatch ? defaultExportMatch[1] : null;

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridge}
  <script crossorigin src="https://unpkg.com/react@18/umd/react.development.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; color: ${fg}; background: ${bg}; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/babel" data-presets="env,react${lang === 'tsx' ? ',typescript' : ''}">
    const { useState, useEffect, useMemo, useRef, useCallback, useReducer, useContext, createContext, Fragment } = React;
    try {
${preparedCode}
      const __Target__ =
        (typeof __KemioDefault__ !== 'undefined' ? __KemioDefault__ : null) ||
        ${componentName ? `(typeof ${componentName} !== 'undefined' ? ${componentName} : null)` : 'null'} ||
        (typeof App !== 'undefined' ? App : null);
      const __rootEl__ = document.getElementById('root');
      if (__Target__ && __rootEl__ && __rootEl__.childNodes.length === 0) {
        const __root__ = ReactDOM.createRoot(__rootEl__);
        __root__.render(React.isValidElement(__Target__) ? __Target__ : React.createElement(__Target__));
      }
    } catch (err) {
      console.error(err);
    }
  </script>
</body>
</html>`;
  }

  if (lang === 'typescript' || lang === 'ts') {
    const safeTs = escapeScriptClose(code);
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridge}
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <style>
    body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; color: ${muted}; background: ${bg}; font-size: 13px; }
  </style>
</head>
<body>
  <div id="app">TypeScript executed — check the Console below for output.</div>
  <script type="text/babel" data-presets="typescript">
    try {
${safeTs}
    } catch (err) {
      console.error(err);
    }
  </script>
</body>
</html>`;
  }

  // Plain JavaScript
  const safeJs = escapeScriptClose(code);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridge}
  <style>
    body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; color: ${muted}; background: ${bg}; font-size: 13px; }
  </style>
</head>
<body>
  <div id="app">JavaScript executed — check the Console below for output.</div>
  <script>
    try {
${safeJs}
    } catch (err) {
      console.error(err);
    }
  </script>
</body>
</html>`;
}

interface PyodideInstance {
  runPythonAsync: (code: string) => Promise<unknown>;
  loadPackagesFromImports?: (code: string) => Promise<void>;
  setStdout: (options: { batched: (msg: string) => void }) => void;
  setStderr: (options: { batched: (msg: string) => void }) => void;
}

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
let pyodidePromise: Promise<PyodideInstance> | null = null;

function loadPyodideScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${PYODIDE_INDEX_URL}pyodide.js"]`
    );
    if (existing) {
      if ((window as unknown as { loadPyodide?: unknown }).loadPyodide) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Pyodide CDN script.')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = `${PYODIDE_INDEX_URL}pyodide.js`;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Pyodide from CDN.'));
    document.head.appendChild(script);
  });
}

async function getPyodide(onStatus?: (msg: string) => void): Promise<PyodideInstance> {
  if (!pyodidePromise) {
    onStatus?.('Loading Python runtime (Pyodide)…');
    pyodidePromise = loadPyodideScript()
      .then(async () => {
        const loader = (window as unknown as {
          loadPyodide?: (config: { indexURL: string }) => Promise<PyodideInstance>;
        }).loadPyodide;
        if (!loader) throw new Error('Pyodide loader not found after script load.');
        return loader({ indexURL: PYODIDE_INDEX_URL });
      })
      .catch((err) => {
        pyodidePromise = null;
        throw err;
      });
  }
  return pyodidePromise;
}

export async function runPythonCode(
  code: string,
  callbacks: {
    onStdout: (line: string) => void;
    onStderr: (line: string) => void;
    onStatus?: (status: string) => void;
  }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const pyodide = await getPyodide(callbacks.onStatus);
    callbacks.onStatus?.('Running Python…');

    pyodide.setStdout({
      batched: (msg) => callbacks.onStdout(msg),
    });
    pyodide.setStderr({
      batched: (msg) => callbacks.onStderr(msg),
    });

    if (typeof pyodide.loadPackagesFromImports === 'function') {
      try {
        await pyodide.loadPackagesFromImports(code);
      } catch {
        // Non-fatal; allow execution to proceed so Python surfaces any ImportError cleanly.
      }
    }

    const result = await pyodide.runPythonAsync(code);
    if (result !== undefined && result !== null) {
      callbacks.onStdout(String(result));
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    callbacks.onStderr(message);
    return { ok: false, error: message };
  }
}

/** Extract the corrected code block from Kemio's self-healing reply. */
export function extractCodeFromReply(reply: string, preferredLang?: string): string {
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  const blocks: Array<{ lang: string; code: string }> = [];
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(reply)) !== null) {
    blocks.push({
      lang: (match[1] || '').toLowerCase(),
      code: match[2].replace(/\n$/, ''),
    });
  }

  if (blocks.length > 0) {
    if (preferredLang) {
      const target = preferredLang.toLowerCase();
      const exact = blocks.find((b) => b.lang === target);
      if (exact) return exact.code;
    }
    return blocks[0].code;
  }

  return reply.trim();
}

export function buildAutoFixPrompt(
  code: string,
  language: string,
  errorText: string
): string {
  return [
    `The following ${language || 'code'} snippet threw an error when executed in-browser.`,
    `Fix the bug and return ONLY the complete corrected code inside a single \`\`\`${language || ''}\`\`\` fenced block with no explanations or extra text.`,
    '',
    `Error:`,
    errorText.slice(0, 2000),
    '',
    `Failing code:`,
    `\`\`\`${language || ''}`,
    code,
    `\`\`\``,
  ].join('\n');
}
