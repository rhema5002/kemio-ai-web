export type ArtifactKind = 'code' | 'pptx' | 'docx' | 'xlsx' | 'access';

export interface PptxSlide {
  title: string;
  subtitle?: string;
  bullets?: string[];
  body?: string;
  notes?: string;
  layout?: 'title' | 'content' | 'two-column' | 'section';
  columns?: [string[], string[]];
}

export interface PptxSpec {
  title: string;
  subtitle?: string;
  author?: string;
  themeColor?: string;
  slides: PptxSlide[];
}

export type DocxBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'callout'; title?: string; text: string; tone?: 'info' | 'warning' | 'success' }
  | { type: 'table'; headers: string[]; rows: string[][] };

export interface DocxSpec {
  title: string;
  subtitle?: string;
  author?: string;
  date?: string;
  sections: DocxBlock[];
}

export type XlsxCell = string | number | boolean | null;

export interface XlsxSheet {
  name: string;
  columns: string[];
  rows: XlsxCell[][];
  notes?: string;
}

export interface XlsxSpec {
  title: string;
  sheets: XlsxSheet[];
}

export interface AccessColumn {
  name: string;
  type: string;
  primaryKey?: boolean;
  required?: boolean;
  defaultValue?: string;
  description?: string;
}

export interface AccessRelationship {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  type?: '1:N' | '1:1' | 'N:M';
}

export interface AccessTable {
  name: string;
  description?: string;
  columns: AccessColumn[];
  rows: XlsxCell[][];
}

export interface AccessSpec {
  title: string;
  description?: string;
  tables: AccessTable[];
  relationships: AccessRelationship[];
}

export const ARTIFACT_KIND_META: Record<
  ArtifactKind,
  { label: string; shortLabel: string; cardTitle: string; ext: string }
> = {
  code: { label: 'Code', shortLabel: 'Code', cardTitle: 'Open Code & Run', ext: 'txt' },
  pptx: { label: 'PowerPoint', shortLabel: 'PPTX', cardTitle: 'Open Slide Deck', ext: 'pptx' },
  docx: { label: 'Word', shortLabel: 'DOCX', cardTitle: 'Open Document', ext: 'docx' },
  xlsx: { label: 'Excel', shortLabel: 'XLSX', cardTitle: 'Open Spreadsheet', ext: 'xlsx' },
  access: { label: 'Access DB', shortLabel: 'Access', cardTitle: 'Open Database', ext: 'zip' },
};

function sanitizeBaseFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'kemio-artifact';
}

function triggerBlobDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

function safeJsonParse(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function asString(val: unknown): string | undefined {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return undefined;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => asString(item)?.trim() ?? '')
    .filter((item) => item.length > 0);
}

function asCellValue(val: unknown): XlsxCell {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') {
    return val;
  }
  return JSON.stringify(val);
}

/**
 * Returns true when source text reads like a structured prose document/proposal
 * (headings + narrative prose, possibly with an embedded table) rather than a spreadsheet or SQL DDL.
 */
export function isProseDocumentContent(source: string): boolean {
  const trimmed = (source || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return false;
  if (/\bCREATE\s+TABLE\b/i.test(trimmed)) return false;
  if (/^(?:#{1,4}\s*)?(?:\*{1,2})?\s*slide\s+\d+\s*[:.\-—–]/im.test(trimmed)) return false;

  const lines = trimmed.split(/\r?\n/);
  const headingCount = (trimmed.match(/^#{1,3}\s+/gm) || []).length;
  const boldHeadingCount = (trimmed.match(/^\*\*[^*\n]{3,80}\*\*\s*$/gm) || []).length;
  const totalHeadingCount = headingCount + boldHeadingCount;
  const hasReportKeywords =
    /\b(?:memo|memorandum|executive\s+summary|quarterly\s+report|project\s+report|specification|technical\s+spec|proposal|briefing|policy|standard\s+operating\s+procedure|key\s+features|findings|recommendations|overview|timeline|deliverables|next\s+steps|methodology|scope\s+of\s+work)\b/i.test(
      trimmed
    );
  const nonTableProse = lines.filter((raw) => {
    const l = raw.trim();
    if (!l) return false;
    if (/^#{1,6}\s+/.test(l)) return false;
    if (/^\*\*[^*\n]{3,80}\*\*\s*$/.test(l)) return false;
    if (/^\|.*\|$/.test(l) || isMarkdownDividerRow(l)) return false;
    if (/^---+$/.test(l)) return false;
    if (isConversationalLead(l)) return false;
    return true;
  });

  if (totalHeadingCount >= 2 && nonTableProse.length >= 2) return true;
  if (totalHeadingCount >= 1 && hasReportKeywords && nonTableProse.length >= 1) return true;
  if (hasReportKeywords && nonTableProse.length >= 3) return true;
  return false;
}

/**
 * Detect whether a fenced code block represents a structured Office / Access artifact.
 * Always re-classifies stale `xlsx` tags on prose/proposal documents to `docx`.
 */
export function detectArtifactKind(rawLang?: string, source?: string): ArtifactKind {
  const norm = (rawLang || '').trim().toLowerCase();
  if (['pptx', 'ppt', 'powerpoint', 'slides', 'deck'].includes(norm)) return 'pptx';
  if (['docx', 'doc', 'word', 'report'].includes(norm)) return 'docx';
  if (['xlsx', 'xls', 'excel', 'spreadsheet', 'sheet', 'csv'].includes(norm)) {
    if (source && isProseDocumentContent(source)) return 'docx';
    return 'xlsx';
  }
  if (['access', 'accdb', 'msaccess', 'db-schema', 'database'].includes(norm)) return 'access';

  if (norm === 'json' && source) {
    const parsed = safeJsonParse(source);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      const declared = String(rec.type ?? rec.artifact_type ?? rec.format ?? '')
        .trim()
        .toLowerCase();
      if (declared === 'pptx' || declared === 'powerpoint' || declared === 'slides') return 'pptx';
      if (declared === 'docx' || declared === 'word') return 'docx';
      if (declared === 'xlsx' || declared === 'excel' || declared === 'spreadsheet') return 'xlsx';
      if (declared === 'access' || declared === 'accdb' || declared === 'database') return 'access';
    }
    // Partial/streaming JSON fallback so cards show the right Office type before closing brace arrives
    const typeHint = source.match(/"(?:type|artifact_type|format)"\s*:\s*"([a-z0-9_-]+)"/i);
    if (typeHint) {
      const hint = typeHint[1].toLowerCase();
      if (hint === 'pptx' || hint === 'powerpoint' || hint === 'slides') return 'pptx';
      if (hint === 'docx' || hint === 'word') return 'docx';
      if (hint === 'xlsx' || hint === 'excel' || hint === 'spreadsheet') return 'xlsx';
      if (hint === 'access' || hint === 'accdb' || hint === 'database') return 'access';
    }
    if (/"slides"\s*:\s*\[/i.test(source)) return 'pptx';
    if (/"sheets"\s*:\s*\[/i.test(source)) return 'xlsx';
    if (/"tables"\s*:\s*\[/i.test(source) && /"columns"\s*:\s*\[|"fields"\s*:\s*\[/i.test(source)) {
      return 'access';
    }
  }

  return 'code';
}

/* -------------------------------------------------------------------------- */
/*                               PPTX Parser                                  */
/* -------------------------------------------------------------------------- */

export interface InlineMarkdownRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

function stripOuterBold(text: string): string {
  const t = text.trim();
  if (/^\*\*(?:(?!\*\*).)+\*\*$/.test(t)) return t.slice(2, -2).trim();
  if (/^__(?:(?!__).)+__$/.test(t)) return t.slice(2, -2).trim();
  return t;
}

function stripStrayMarkdownMarkers(text: string): string {
  let out = text
    .replace(/\*\*/g, '')
    .replace(/(?<![A-Za-z0-9_])__|__(?![A-Za-z0-9_])/g, '');
  // Strip unmatched emphasis `*` around words/punctuation while keeping math like `2 * 3`.
  out = out.replace(/(^|[\s([{"'—–-])\*+(?=\S)/g, '$1');
  out = out.replace(/(?<=\S)\*+($|[\s)\]}"'.,;:!?—–-])/g, '$1');
  return out;
}

/**
 * Parses inline Markdown (code, bold+italic, bold, italic, strikethrough, links)
 * into styled text runs without leaving literal `**`, `__`, backticks, or stray `*` markers.
 */
export function parseInlineMarkdown(raw: string): InlineMarkdownRun[] {
  if (!raw) return [];

  const runs: InlineMarkdownRun[] = [];
  const pushRun = (run: InlineMarkdownRun) => {
    if (!run.text) return;
    const prev = runs[runs.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(run.bold) &&
      Boolean(prev.italic) === Boolean(run.italic) &&
      Boolean(prev.code) === Boolean(run.code)
    ) {
      prev.text += run.text;
    } else {
      runs.push({ ...run });
    }
  };

  const parseSegment = (
    input: string,
    style: { bold?: boolean; italic?: boolean; code?: boolean }
  ) => {
    const tokenRe =
      /(`[^`\n]+`|\*\*\*[^\s*](?:[^*\n]*?[^\s*])?\*\*\*|___[^\s_](?:[^_\n]*?[^\s_])?___|\*\*[^\s*](?:[\s\S]*?[^\s*])?\*\*|(?<![A-Za-z0-9_])__[^\s_](?:[\s\S]*?[^\s_])?__(?![A-Za-z0-9_])|~~[^~\n]+~~|\[([^\]]+)\]\((https?:\/\/[^)]+)\)|(?<!\d)\*[^\s*](?:[^*\n]*?[^\s*])?\*(?!\d)|(?<![A-Za-z0-9_])_[^\s_](?:[^_\n]*?[^\s_])?_(?![A-Za-z0-9_]))/g;

    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = tokenRe.exec(input)) !== null) {
      if (match.index > lastIdx) {
        const plain = stripStrayMarkdownMarkers(input.slice(lastIdx, match.index));
        if (plain) pushRun({ text: plain, ...style });
      }

      const tok = match[0];
      if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
        pushRun({ text: tok.slice(1, -1), ...style, code: true });
      } else if (
        (tok.startsWith('***') && tok.endsWith('***') && tok.length > 6) ||
        (tok.startsWith('___') && tok.endsWith('___') && tok.length > 6)
      ) {
        parseSegment(tok.slice(3, -3), { ...style, bold: true, italic: true });
      } else if (
        (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) ||
        (tok.startsWith('__') && tok.endsWith('__') && tok.length > 4)
      ) {
        parseSegment(tok.slice(2, -2), { ...style, bold: true });
      } else if (tok.startsWith('~~') && tok.endsWith('~~') && tok.length > 4) {
        parseSegment(tok.slice(2, -2), style);
      } else if (tok.startsWith('[') && match[2] !== undefined) {
        parseSegment(match[2], style);
      } else if (
        (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) ||
        (tok.startsWith('_') && tok.endsWith('_') && tok.length > 2)
      ) {
        parseSegment(tok.slice(1, -1), { ...style, italic: true });
      } else {
        const plain = stripStrayMarkdownMarkers(tok);
        if (plain) pushRun({ text: plain, ...style });
      }

      lastIdx = tokenRe.lastIndex;
    }

    if (lastIdx < input.length) {
      const plain = stripStrayMarkdownMarkers(input.slice(lastIdx));
      if (plain) pushRun({ text: plain, ...style });
    }
  };

  parseSegment(raw, {});
  return runs;
}

/**
 * Strips inline Markdown formatting markers to plain text.
 * Leaves spreadsheet formulas (starting with `=`) untouched.
 */
export function stripInlineMarkdown(raw: string): string {
  if (!raw) return '';
  if (raw.startsWith('=')) return raw;
  return parseInlineMarkdown(raw)
    .map((r) => r.text)
    .join('')
    .trim();
}

/**
 * Splits table cell text on HTML `<br>` / `<br/>` / `<br />` tags and literal newlines,
 * leaving `<br>` untouched when it appears inside inline backtick code spans.
 */
export function splitHtmlLineBreaks(raw: string): string[] {
  if (!raw) return [''];
  const parts: string[] = [];
  let current = '';
  let i = 0;
  let inCode = false;

  while (i < raw.length) {
    if (raw[i] === '`') {
      inCode = !inCode;
      current += raw[i];
      i += 1;
      continue;
    }

    if (!inCode) {
      const rest = raw.slice(i);
      const brMatch = rest.match(/^<br\s*\/?>/i);
      if (brMatch) {
        parts.push(current.trim());
        current = '';
        i += brMatch[0].length;
        continue;
      }
      const nlMatch = rest.match(/^\r?\n/);
      if (nlMatch) {
        parts.push(current.trim());
        current = '';
        i += nlMatch[0].length;
        continue;
      }
    }

    current += raw[i];
    i += 1;
  }

  parts.push(current.trim());
  return parts.length > 0 ? parts : [''];
}

function parseMarkdownSlides(raw: string): PptxSpec | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const slideHeaderLineRe =
    /^(?:#{1,4}\s*)?(?:\*{1,2})?\s*slide\s+\d+\s*[:.\-—–](?:\*{1,2})?\s*(.+?)$/i;
  const slideHeaderMatches = trimmed.match(
    /^(?:#{1,4}\s*)?(?:\*{1,2})?\s*slide\s+\d+\s*[:.\-—–]/gim
  );

  let chunks: string[];
  let deckTitleHint = '';

  if (slideHeaderMatches && slideHeaderMatches.length >= 2) {
    // Split on every "Slide N:" boundary
    const splitRe = /(?=^(?:#{1,4}\s*)?(?:\*{1,2})?\s*slide\s+\d+\s*[:.\-—–])/im;
    const rawParts = trimmed.split(splitRe);
    if (rawParts.length > 1 && !slideHeaderLineRe.test(rawParts[0].trim().split(/\r?\n/)[0] || '')) {
      const lead = rawParts.shift() || '';
      const leadHeading = lead.match(/^#{1,3}\s+(.+)$/m) || lead.match(/^\*\*(.+?)\*\*$/m);
      if (leadHeading) {
        deckTitleHint = stripInlineMarkdown(leadHeading[1]);
      }
    }
    chunks = rawParts;
  } else if (/\n\s*---+\s*\n/.test(trimmed)) {
    chunks = trimmed.split(/\n\s*---+\s*\n/);
  } else {
    chunks = trimmed.split(/(?=^#{1,2}\s+)/m);
  }

  const slides: PptxSlide[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/).map((l) => l.trimEnd());
    let title = '';
    let subtitle = '';
    const bullets: string[] = [];
    const bodyLines: string[] = [];
    const noteLines: string[] = [];
    let inNotes = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || /^---+$/.test(line)) continue;

      const cleanLine = stripOuterBold(line);
      if (/^(?:\*{0,2})(?:speaker\s*)?notes?(?:\*{0,2})\s*:/i.test(line)) {
        inNotes = true;
        const rest = line
          .replace(/^(?:\*{0,2})(?:speaker\s*)?notes?(?:\*{0,2})\s*:\s*(?:\*{0,2})?/i, '')
          .replace(/\*{1,2}$/, '')
          .trim();
        if (rest) noteLines.push(rest);
        continue;
      }

      if (inNotes) {
        noteLines.push(cleanLine);
        continue;
      }

      const explicitSlide = cleanLine.match(slideHeaderLineRe);
      if (explicitSlide && !title) {
        title = stripOuterBold(explicitSlide[1]);
        continue;
      }

      const heading = line.match(/^#{1,3}\s+(.+)$/);
      if (heading && !title) {
        title = stripOuterBold(heading[1]);
        continue;
      }

      const subtitlePrefix = cleanLine.match(
        /^(?:\*{0,2})(?:subtitle|tagline|focus)(?:\*{0,2})\s*:\s*(?:\*{0,2})?\s*(.+)$/i
      );
      if (subtitlePrefix && !subtitle) {
        subtitle = subtitlePrefix[1].trim();
        continue;
      }

      const titlePrefix = cleanLine.match(
        /^(?:\*{0,2})title(?:\*{0,2})\s*:\s*(?:\*{0,2})?\s*(.+)$/i
      );
      if (titlePrefix && !title) {
        title = stripOuterBold(titlePrefix[1].trim());
        continue;
      }

      const bullet = line.match(/^[-*+•]\s+(.+)$/) || line.match(/^\d+[.)]\s+(.+)$/);
      if (bullet) {
        bullets.push(bullet[1].trim());
        continue;
      }

      if (!title) {
        title = cleanLine;
      } else if (!subtitle && bullets.length === 0 && bodyLines.length === 0) {
        subtitle = cleanLine;
      } else {
        bodyLines.push(cleanLine);
      }
    }

    if (!title && bullets.length === 0 && bodyLines.length === 0) continue;
    slides.push({
      title: title || `Slide ${slides.length + 1}`,
      subtitle: subtitle || undefined,
      bullets: bullets.length > 0 ? bullets : undefined,
      body: bodyLines.length > 0 ? bodyLines.join('\n') : undefined,
      notes: noteLines.length > 0 ? noteLines.join('\n') : undefined,
      layout: slides.length === 0 && bullets.length === 0 ? 'title' : 'content',
    });
  }

  if (slides.length === 0) return null;
  return {
    title: stripInlineMarkdown(deckTitleHint || slides[0].title || 'Presentation') || 'Presentation',
    subtitle: slides[0].subtitle,
    slides,
  };
}

export function parsePptxSpec(source: string): PptxSpec | null {
  const json = safeJsonParse(source);
  if (json) {
    const rawSlides = Array.isArray(json)
      ? json
      : typeof json === 'object' && Array.isArray((json as Record<string, unknown>).slides)
        ? ((json as Record<string, unknown>).slides as unknown[])
        : null;

    if (rawSlides && rawSlides.length > 0) {
      const obj = !Array.isArray(json) ? (json as Record<string, unknown>) : {};
      const slides: PptxSlide[] = rawSlides
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s, idx) => {
          const cols =
            Array.isArray(s.columns) && s.columns.length >= 2
              ? ([asStringArray(s.columns[0]), asStringArray(s.columns[1])] as [
                  string[],
                  string[],
                ])
              : undefined;
          const rawLayout = String(s.layout || '').toLowerCase();
          const layout: PptxSlide['layout'] =
            rawLayout === 'title' ||
            rawLayout === 'two-column' ||
            rawLayout === 'section' ||
            rawLayout === 'content'
              ? rawLayout
              : idx === 0 && !s.bullets && !cols
                ? 'title'
                : cols
                  ? 'two-column'
                  : 'content';
          const bullets = asStringArray(s.bullets ?? s.points ?? s.items);
          return {
            title: asString(s.title) || `Slide ${idx + 1}`,
            subtitle: asString(s.subtitle),
            bullets: bullets.length > 0 ? bullets : undefined,
            body: asString(s.body ?? s.content ?? s.text),
            notes: asString(s.notes ?? s.speaker_notes ?? s.speakerNotes),
            layout,
            columns: cols,
          };
        });

      if (slides.length > 0) {
        const themeRaw = asString(obj.themeColor ?? obj.theme_color ?? obj.accent);
        return {
          title:
            stripInlineMarkdown(asString(obj.title) || slides[0].title || 'Presentation') ||
            'Presentation',
          subtitle: asString(obj.subtitle),
          author: asString(obj.author),
          themeColor: themeRaw ? themeRaw.replace(/^#/, '') : undefined,
          slides,
        };
      }
    }
  }

  return parseMarkdownSlides(source);
}

/* -------------------------------------------------------------------------- */
/*                               DOCX Parser                                  */
/* -------------------------------------------------------------------------- */

function parsePipeTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isMarkdownDividerRow(line: string): boolean {
  const cells = parsePipeTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseMarkdownDocx(raw: string): DocxSpec | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const lines = trimmed.split(/\r?\n/);
  const sections: DocxBlock[] = [];
  let title = '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3;
      const text = heading[2].trim();
      if (!title && level === 1) {
        title = text;
      } else {
        sections.push({ type: 'heading', level, text });
      }
      i += 1;
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && isMarkdownDividerRow(lines[i + 1])) {
      const headers = parsePipeTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parsePipeTableRow(lines[i]));
        i += 1;
      }
      sections.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote / Callout
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const first = quoteLines[0] || '';
      const toneMatch = first.match(/^\[!(NOTE|INFO|TIP|WARNING|CAUTION|SUCCESS)\]\s*(.*)$/i);
      if (toneMatch) {
        const tag = toneMatch[1].toUpperCase();
        const tone: 'info' | 'warning' | 'success' =
          tag === 'WARNING' || tag === 'CAUTION'
            ? 'warning'
            : tag === 'TIP' || tag === 'SUCCESS'
              ? 'success'
              : 'info';
        const rest = [toneMatch[2], ...quoteLines.slice(1)].filter(Boolean).join(' ').trim();
        sections.push({
          type: 'callout',
          title: tag.charAt(0) + tag.slice(1).toLowerCase(),
          text: rest,
          tone,
        });
      } else {
        sections.push({ type: 'callout', text: quoteLines.join(' ').trim(), tone: 'info' });
      }
      continue;
    }

    // Bullet list
    if (/^[-*+•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+•]\s+/, ''));
        i += 1;
      }
      sections.push({ type: 'bullets', items });
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('>') &&
      !/^[-*+•]\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isMarkdownDividerRow(lines[i + 1]))
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    if (pLines.length > 0) {
      sections.push({ type: 'paragraph', text: pLines.join(' ') });
    }
  }

  if (!title && sections.length === 0) return null;
  return {
    title: stripInlineMarkdown(title || 'Document') || 'Document',
    sections,
  };
}

export function parseDocxSpec(source: string): DocxSpec | null {
  const json = safeJsonParse(source);
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const obj = json as Record<string, unknown>;
    const rawBlocks = obj.sections ?? obj.blocks ?? obj.content;
    if (Array.isArray(rawBlocks) && rawBlocks.length > 0) {
      const sections: DocxBlock[] = [];
      for (const item of rawBlocks) {
        if (!item || typeof item !== 'object') {
          const text = asString(item);
          if (text) sections.push({ type: 'paragraph', text });
          continue;
        }
        const b = item as Record<string, unknown>;
        const bType = String(b.type || 'paragraph').toLowerCase();

        if (bType === 'heading' || bType === 'h1' || bType === 'h2' || bType === 'h3') {
          const levelNum =
            bType === 'h1'
              ? 1
              : bType === 'h3'
                ? 3
                : b.level === 1 || b.level === 2 || b.level === 3
                  ? (b.level as 1 | 2 | 3)
                  : 2;
          const text = asString(b.text ?? b.title) || '';
          if (text) sections.push({ type: 'heading', level: levelNum, text });
        } else if (bType === 'bullets' || bType === 'list') {
          const items = asStringArray(b.items ?? b.bullets);
          if (items.length > 0) sections.push({ type: 'bullets', items });
        } else if (bType === 'callout' || bType === 'note' || bType === 'alert') {
          const rawTone = String(b.tone ?? b.variant ?? 'info').toLowerCase();
          const tone: 'info' | 'warning' | 'success' =
            rawTone === 'warning' || rawTone === 'caution'
              ? 'warning'
              : rawTone === 'success' || rawTone === 'tip'
                ? 'success'
                : 'info';
          const text = asString(b.text ?? b.body ?? b.content) || '';
          if (text) {
            sections.push({
              type: 'callout',
              title: asString(b.title),
              text,
              tone,
            });
          }
        } else if (bType === 'table') {
          const headers = asStringArray(b.headers ?? b.columns);
          const rows = Array.isArray(b.rows)
            ? b.rows.map((r) =>
                Array.isArray(r)
                  ? r.map((cell) => asString(cell) ?? '')
                  : headers.map((h) => asString((r as Record<string, unknown>)?.[h]) ?? '')
              )
            : [];
          if (headers.length > 0 || rows.length > 0) {
            sections.push({ type: 'table', headers, rows });
          }
        } else {
          // Support section-shaped object { heading, body, bullets, table, callout }
          const sectionHeading = asString(b.heading ?? b.title);
          if (sectionHeading) {
            sections.push({ type: 'heading', level: 2, text: sectionHeading });
          }
          const bodyText = asString(b.text ?? b.body ?? b.content ?? b.paragraph);
          if (bodyText) {
            sections.push({ type: 'paragraph', text: bodyText });
          }
          const listItems = asStringArray(b.bullets ?? b.items);
          if (listItems.length > 0) {
            sections.push({ type: 'bullets', items: listItems });
          }
        }
      }

      if (sections.length > 0) {
        return {
          title: stripInlineMarkdown(asString(obj.title) || 'Document') || 'Document',
          subtitle: asString(obj.subtitle),
          author: asString(obj.author),
          date: asString(obj.date),
          sections,
        };
      }
    }
  }

  return parseMarkdownDocx(source);
}

/* -------------------------------------------------------------------------- */
/*                               XLSX Parser                                  */
/* -------------------------------------------------------------------------- */

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function maybeNumber(val: string): XlsxCell {
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('=')) return trimmed;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.toLowerCase() === 'true') return true;
  if (trimmed.toLowerCase() === 'false') return false;
  return trimmed;
}

function normalizeSheetRows(
  rawColumns: string[],
  rawRows: unknown[]
): { columns: string[]; rows: XlsxCell[][] } {
  if (
    rawColumns.length === 0 &&
    rawRows.length > 0 &&
    typeof rawRows[0] === 'object' &&
    rawRows[0] !== null &&
    !Array.isArray(rawRows[0])
  ) {
    const keys = Array.from(
      new Set(
        rawRows.flatMap((r) =>
          r && typeof r === 'object' ? Object.keys(r as Record<string, unknown>) : []
        )
      )
    );
    const rows = rawRows.map((r) =>
      keys.map((k) => asCellValue((r as Record<string, unknown>)?.[k]))
    );
    return { columns: keys, rows };
  }

  const rows: XlsxCell[][] = rawRows.map((r) => {
    if (Array.isArray(r)) return r.map(asCellValue);
    if (r && typeof r === 'object') {
      const rec = r as Record<string, unknown>;
      return rawColumns.map((col) => asCellValue(rec[col]));
    }
    return [asCellValue(r)];
  });

  const colCount = Math.max(
    rawColumns.length,
    ...rows.map((r) => r.length),
    0
  );
  const columns =
    rawColumns.length >= colCount
      ? rawColumns
      : Array.from({ length: colCount }, (_, idx) => rawColumns[idx] || colIndexToLetter(idx));

  return {
    columns,
    rows: rows.map((r) => Array.from({ length: colCount }, (_, idx) => r[idx] ?? null)),
  };
}

export function parseXlsxSpec(source: string): XlsxSpec | null {
  const json = safeJsonParse(source);
  if (json) {
    if (Array.isArray(json) && json.length > 0) {
      const normalized = normalizeSheetRows([], json);
      if (normalized.columns.length > 0) {
        return {
          title: 'Workbook',
          sheets: [{ name: 'Sheet1', columns: normalized.columns, rows: normalized.rows }],
        };
      }
    }

    if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
      const obj = json as Record<string, unknown>;
      if (Array.isArray(obj.sheets) && obj.sheets.length > 0) {
        const sheets: XlsxSheet[] = [];
        obj.sheets.forEach((s, idx) => {
          if (!s || typeof s !== 'object') return;
          const rec = s as Record<string, unknown>;
          const rawCols = asStringArray(rec.columns ?? rec.headers);
          const rawRows = Array.isArray(rec.rows ?? rec.data)
            ? ((rec.rows ?? rec.data) as unknown[])
            : [];
          const normalized = normalizeSheetRows(rawCols, rawRows);
          if (normalized.columns.length === 0 && normalized.rows.length === 0) return;
          sheets.push({
            name: (asString(rec.name ?? rec.title) || `Sheet${idx + 1}`).slice(0, 31),
            columns: normalized.columns,
            rows: normalized.rows,
            notes: asString(rec.notes),
          });
        });
        if (sheets.length > 0) {
          return {
            title: asString(obj.title) || 'Workbook',
            sheets,
          };
        }
      }

      if (Array.isArray(obj.rows ?? obj.data)) {
        const rawCols = asStringArray(obj.columns ?? obj.headers);
        const normalized = normalizeSheetRows(
          rawCols,
          (obj.rows ?? obj.data) as unknown[]
        );
        if (normalized.columns.length > 0) {
          return {
            title: asString(obj.title) || 'Workbook',
            sheets: [
              {
                name: (asString(obj.sheetName ?? obj.name) || 'Sheet1').slice(0, 31),
                columns: normalized.columns,
                rows: normalized.rows,
              },
            ],
          };
        }
      }
    }
  }

  // Fallback: Markdown table(s) (even if preceded/followed by short prose) or CSV
  const rawLines = source.trim().split(/\r?\n/);
  const trimmedLines = rawLines.map((l) => l.trim()).filter(Boolean);
  if (trimmedLines.length < 2) return null;

  for (let i = 0; i < trimmedLines.length - 1; i += 1) {
    if (trimmedLines[i].includes('|') && isMarkdownDividerRow(trimmedLines[i + 1])) {
      const columns = parsePipeTableRow(trimmedLines[i]);
      const rows: XlsxCell[][] = [];
      for (let j = i + 2; j < trimmedLines.length; j += 1) {
        if (!trimmedLines[j].includes('|')) break;
        rows.push(parsePipeTableRow(trimmedLines[j]).map(maybeNumber));
      }
      if (columns.length >= 2 && rows.length > 0) {
        return {
          title: 'Workbook',
          sheets: [{ name: 'Sheet1', columns, rows }],
        };
      }
    }
  }

  if (trimmedLines[0].includes(',')) {
    const columns = parseCsvLine(trimmedLines[0]);
    if (columns.length >= 2) {
      const rows = trimmedLines.slice(1).map((line) => {
        const cells = parseCsvLine(line);
        return Array.from({ length: columns.length }, (_, idx) => maybeNumber(cells[idx] ?? ''));
      });
      return {
        title: 'Workbook',
        sheets: [{ name: 'Sheet1', columns, rows }],
      };
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/*                       Formula Evaluation (Safe, No eval)                   */
/* -------------------------------------------------------------------------- */

export function colIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

function colLetterToIndex(letters: string): number {
  let idx = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = ref.trim().match(/^\$?([A-Za-z]+)\$?(\d+)$/);
  if (!m) return null;
  const col = colLetterToIndex(m[1]);
  // Row 1 is the header row; data row 0 corresponds to Excel row 2
  const row = Number(m[2]) - 2;
  if (col < 0 || row < 0) return null;
  return { row, col };
}

function getNumericRange(sheet: XlsxSheet, rangeStr: string, depth: number): number[] {
  const values: number[] = [];
  const parts = rangeStr.split(',').map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    if (part.includes(':')) {
      const [startStr, endStr] = part.split(':');
      const start = parseCellRef(startStr);
      const end = parseCellRef(endStr);
      if (!start || !end) continue;
      for (let r = Math.min(start.row, end.row); r <= Math.max(start.row, end.row); r += 1) {
        for (let c = Math.min(start.col, end.col); c <= Math.max(start.col, end.col); c += 1) {
          const val = evaluateCell(sheet, sheet.rows[r]?.[c] ?? null, depth + 1);
          if (typeof val === 'number' && Number.isFinite(val)) values.push(val);
        }
      }
    } else {
      const ref = parseCellRef(part);
      if (ref) {
        const val = evaluateCell(sheet, sheet.rows[ref.row]?.[ref.col] ?? null, depth + 1);
        if (typeof val === 'number' && Number.isFinite(val)) values.push(val);
      } else if (/^-?\d+(?:\.\d+)?$/.test(part)) {
        values.push(Number(part));
      }
    }
  }
  return values;
}

function evalSimpleArithmetic(expr: string): number | null {
  const tokens = expr.replace(/\s+/g, '').match(/(?:\d+(?:\.\d+)?|[+\-*/()])/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '')) return null;
  let pos = 0;

  const parseExpr = (): number => {
    let left = parseTerm();
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      const op = tokens[pos++];
      const right = parseFactor();
      left = op === '*' ? left * right : right === 0 ? NaN : left / right;
    }
    return left;
  };

  const parseFactor = (): number => {
    const tok = tokens[pos++];
    if (tok === '(') {
      const inner = parseExpr();
      pos += 1; // ')'
      return inner;
    }
    if (tok === '-') return -parseFactor();
    if (tok === '+') return parseFactor();
    return Number(tok);
  };

  const res = parseExpr();
  return Number.isFinite(res) ? res : null;
}

export function evaluateCell(sheet: XlsxSheet, raw: XlsxCell, depth = 0): XlsxCell {
  if (depth > 8 || typeof raw !== 'string' || !raw.startsWith('=')) return raw;
  const formula = raw.slice(1).trim();

  const fnMatch = formula.match(/^(SUM|AVERAGE|AVG|COUNT|MIN|MAX)\(([^)]+)\)$/i);
  if (fnMatch) {
    const fn = fnMatch[1].toUpperCase();
    const nums = getNumericRange(sheet, fnMatch[2], depth);
    if (fn === 'SUM') return nums.reduce((a, b) => a + b, 0);
    if (fn === 'AVERAGE' || fn === 'AVG') {
      return nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : 0;
    }
    if (fn === 'COUNT') return nums.length;
    if (fn === 'MIN') return nums.length ? Math.min(...nums) : 0;
    if (fn === 'MAX') return nums.length ? Math.max(...nums) : 0;
  }

  // Substitute cell refs and safely evaluate simple arithmetic
  const substituted = formula.replace(/\$?[A-Za-z]+\$?\d+/g, (ref) => {
    const pos = parseCellRef(ref);
    if (!pos) return 'NaN';
    const val = evaluateCell(sheet, sheet.rows[pos.row]?.[pos.col] ?? 0, depth + 1);
    return typeof val === 'number' ? String(val) : 'NaN';
  });
  const computed = evalSimpleArithmetic(substituted);
  if (computed !== null) {
    return Math.round(computed * 10000) / 10000;
  }

  return raw;
}

/* -------------------------------------------------------------------------- */
/*                              Access Parser                                 */
/* -------------------------------------------------------------------------- */

function stripUnbalancedIdentQuotes(raw: string): string {
  return raw.trim().replace(/^[`"[]+|[`"\]]+$/g, '').trim();
}

function splitSqlValuesTuples(valuesBody: string): string[] {
  const tuples: string[] = [];
  let depth = 0;
  let inQuote = false;
  let start = -1;

  for (let i = 0; i < valuesBody.length; i += 1) {
    const ch = valuesBody[i];
    if (ch === "'") {
      if (inQuote && valuesBody[i + 1] === "'") {
        i += 1;
      } else {
        inQuote = !inQuote;
      }
      continue;
    }
    if (inQuote) continue;
    if (ch === '(') {
      if (depth === 0) start = i + 1;
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        tuples.push(valuesBody.slice(start, i));
        start = -1;
      }
    }
  }
  return tuples;
}

function parseSqlAccessSpec(sql: string): AccessSpec | null {
  const tables: AccessTable[] = [];
  const relationships: AccessRelationship[] = [];

  // Match CREATE TABLE with optional trailing semicolon (supports EOF/fenced SQL snippets or adjacent statements)
  const createRegex =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\(([\s\S]*?)\)\s*(?:;|(?=\s*(?:CREATE\s+TABLE|ALTER\s+TABLE|INSERT\s+INTO|DROP\s+TABLE|--|$)))/gi;
  let match: RegExpExecArray | null;

  while ((match = createRegex.exec(sql)) !== null) {
    const tableName = match[1];
    const body = match[2];
    const columns: AccessColumn[] = [];

    const parts = body
      .replace(/--[^\r\n]*/g, '')
      .split(/,(?![^(]*\))/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      const fkMatch = part.match(
        /FOREIGN\s+KEY\s*\(\s*[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\)\s*REFERENCES\s+[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\(\s*[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\)/i
      );
      if (fkMatch) {
        relationships.push({
          fromTable: tableName,
          fromColumn: fkMatch[1],
          toTable: fkMatch[2],
          toColumn: fkMatch[3],
          type: '1:N',
        });
        continue;
      }
      if (/^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|INDEX)\b/i.test(part)) {
        const pkList = part.match(/PRIMARY\s+KEY\s*\(([^)]+)\)/i);
        if (pkList) {
          const pkNames = pkList[1].split(',').map((n) => stripUnbalancedIdentQuotes(n).toLowerCase());
          for (const col of columns) {
            if (pkNames.includes(col.name.toLowerCase())) col.primaryKey = true;
          }
        }
        continue;
      }
      const colMatch = part.match(
        /^[`"[]?([A-Za-z0-9_]+)[`"\]]?\s+([A-Za-z0-9_().,]+(?:\s+TEXT)?)(.*)$/i
      );
      if (colMatch) {
        const colName = colMatch[1];
        const colType = colMatch[2].trim();
        const rest = colMatch[3] || '';
        const inlineFk = rest.match(
          /REFERENCES\s+[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\(\s*[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\)/i
        );
        if (inlineFk) {
          relationships.push({
            fromTable: tableName,
            fromColumn: colName,
            toTable: inlineFk[1],
            toColumn: inlineFk[2],
            type: '1:N',
          });
        }
        const isAutoPk = /\b(?:AUTOINCREMENT|AUTO_INCREMENT|AUTONUMBER|COUNTER|IDENTITY)\b/i.test(
          `${colType} ${rest}`
        );
        columns.push({
          name: colName,
          type: colType,
          primaryKey: /PRIMARY\s+KEY/i.test(rest) || (isAutoPk && /id$/i.test(colName)),
          required: /NOT\s+NULL/i.test(rest) || /PRIMARY\s+KEY/i.test(rest),
        });
      }
    }

    if (columns.length > 0) {
      tables.push({ name: tableName, columns, rows: [] });
    }
  }

  // Parse ALTER TABLE ... ADD [CONSTRAINT ...] FOREIGN KEY (...) REFERENCES ...(...)
  const alterFkRegex =
    /ALTER\s+TABLE\s+[`"[]?([A-Za-z0-9_]+)[`"\]]?\s+ADD\s+(?:CONSTRAINT\s+[`"[]?[A-Za-z0-9_]+[`"\]]?\s+)?FOREIGN\s+KEY\s*\(\s*[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\)\s*REFERENCES\s+[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\(\s*[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*\)/gi;
  while ((match = alterFkRegex.exec(sql)) !== null) {
    relationships.push({
      fromTable: match[1],
      fromColumn: match[2],
      toTable: match[3],
      toColumn: match[4],
      type: '1:N',
    });
  }

  // Parse single-row and multi-row INSERT INTO statements to populate preview rows
  const insertRegex =
    /INSERT\s+INTO\s+[`"[]?([A-Za-z0-9_]+)[`"\]]?\s*(?:\(([^)]+)\))?\s*VALUES\s*([\s\S]*?);/gi;
  while ((match = insertRegex.exec(sql)) !== null) {
    const tName = match[1];
    const table = tables.find((t) => t.name.toLowerCase() === tName.toLowerCase());
    if (!table) continue;
    const tuples = splitSqlValuesTuples(match[3]);
    const colNames = match[2]
      ? match[2].split(',').map((c) => stripUnbalancedIdentQuotes(c))
      : null;
    for (const tuple of tuples) {
      const rawVals = parseCsvLine(tuple).map((v) =>
        maybeNumber(v.trim().replace(/^'|'$/g, '').replace(/''/g, "'"))
      );
      if (colNames) {
        const row = table.columns.map((c) => {
          const idx = colNames.findIndex((n) => n.toLowerCase() === c.name.toLowerCase());
          return idx >= 0 ? (rawVals[idx] ?? null) : null;
        });
        table.rows.push(row);
      } else {
        table.rows.push(
          Array.from({ length: table.columns.length }, (_, idx) => rawVals[idx] ?? null)
        );
      }
    }
  }

  if (tables.length === 0) return null;
  return {
    title: 'Access Database',
    tables,
    relationships,
  };
}

function parseJsonAccessObject(obj: Record<string, unknown>): AccessSpec | null {
  if (!Array.isArray(obj.tables) || obj.tables.length === 0) return null;
  const tables: AccessTable[] = [];
  const relationships: AccessRelationship[] = [];

  const pushRelationship = (rawRel: unknown, fallbackFromTable?: string) => {
    if (!rawRel || typeof rawRel !== 'object') return;
    const rec = rawRel as Record<string, unknown>;
    const fromTable =
      asString(rec.fromTable ?? rec.from_table ?? rec.sourceTable ?? rec.source_table ?? rec.from) ||
      fallbackFromTable;
    const fromColumn = asString(
      rec.fromColumn ?? rec.from_column ?? rec.sourceColumn ?? rec.source_column ?? rec.column ?? rec.field
    );
    const toTable = asString(
      rec.toTable ?? rec.to_table ?? rec.targetTable ?? rec.target_table ?? rec.to ?? rec.referencesTable
    );
    const toColumn = asString(
      rec.toColumn ?? rec.to_column ?? rec.targetColumn ?? rec.target_column ?? rec.referencesColumn
    );
    if (!fromTable || !fromColumn || !toTable || !toColumn) return;
    const rawType = String(rec.type ?? rec.cardinality ?? '1:N').toUpperCase();
    const type: AccessRelationship['type'] =
      rawType === '1:1' || rawType === 'N:M' || rawType === 'M:N'
        ? rawType === 'M:N'
          ? 'N:M'
          : rawType
        : '1:N';
    const exists = relationships.some(
      (r) =>
        r.fromTable.toLowerCase() === fromTable.toLowerCase() &&
        r.fromColumn.toLowerCase() === fromColumn.toLowerCase() &&
        r.toTable.toLowerCase() === toTable.toLowerCase() &&
        r.toColumn.toLowerCase() === toColumn.toLowerCase()
    );
    if (!exists) {
      relationships.push({ fromTable, fromColumn, toTable, toColumn, type });
    }
  };

  for (const rawTable of obj.tables) {
    if (!rawTable || typeof rawTable !== 'object') continue;
    const t = rawTable as Record<string, unknown>;
    const tableName = asString(t.name ?? t.tableName ?? t.table_name) || `Table${tables.length + 1}`;
    const rawCols = Array.isArray(t.columns ?? t.fields ?? t.schema)
      ? ((t.columns ?? t.fields ?? t.schema) as unknown[])
      : [];
    const columns: AccessColumn[] = rawCols
      .map((c): AccessColumn | null => {
        if (typeof c === 'string') return { name: c, type: 'TEXT' };
        if (!c || typeof c !== 'object') return null;
        const rec = c as Record<string, unknown>;
        const name = asString(rec.name ?? rec.column ?? rec.field);
        if (!name) return null;
        const fkTarget = asString(rec.references ?? rec.foreignKey ?? rec.foreign_key ?? rec.fk);
        if (fkTarget) {
          const fkMatch = fkTarget.match(/([A-Za-z0-9_]+)\s*[.(]\s*([A-Za-z0-9_]+)\)?/);
          if (fkMatch) {
            pushRelationship({
              fromTable: tableName,
              fromColumn: name,
              toTable: fkMatch[1],
              toColumn: fkMatch[2],
              type: '1:N',
            });
          }
        }
        return {
          name,
          type: asString(rec.type ?? rec.dataType ?? rec.data_type) || 'TEXT',
          primaryKey: Boolean(rec.primaryKey ?? rec.pk ?? rec.primary_key),
          required: Boolean(rec.required ?? rec.notNull ?? rec.not_null),
          defaultValue: asString(rec.default ?? rec.defaultValue ?? rec.default_value),
          description: asString(rec.description ?? rec.notes ?? rec.purpose),
        };
      })
      .filter((c): c is AccessColumn => c !== null);

    // Support per-table `relations` / `relationships` / `foreignKeys`
    const tableRels = t.relations ?? t.relationships ?? t.foreignKeys ?? t.foreign_keys;
    if (Array.isArray(tableRels)) {
      for (const rel of tableRels) {
        if (typeof rel === 'string') {
          const m = rel.match(
            /([A-Za-z0-9_]+)\s*[.(]\s*([A-Za-z0-9_]+)\)?\s*(?:->|→|REFERENCES|TO)\s*([A-Za-z0-9_]+)\s*[.(]\s*([A-Za-z0-9_]+)\)?(?:\s*\((1:N|1:1|N:M|M:N)\))?/i
          );
          if (m) {
            pushRelationship({
              fromTable: m[1],
              fromColumn: m[2],
              toTable: m[3],
              toColumn: m[4],
              type: m[5] || '1:N',
            });
          }
        } else {
          pushRelationship(rel, tableName);
        }
      }
    }

    const rawRows = Array.isArray(t.rows ?? t.data ?? t.records ?? t.sampleRows ?? t.sample_records)
      ? ((t.rows ?? t.data ?? t.records ?? t.sampleRows ?? t.sample_records) as unknown[])
      : [];
    const colNames = columns.map((c) => c.name);
    const normalized = normalizeSheetRows(colNames, rawRows);
    const finalColumns =
      columns.length > 0
        ? columns
        : normalized.columns.map((name) => ({ name, type: 'TEXT' }));

    if (finalColumns.length === 0) continue;
    tables.push({
      name: tableName,
      description: asString(t.description ?? t.purpose ?? t.notes),
      columns: finalColumns,
      rows: normalized.rows,
    });
  }

  const rootRels = obj.relationships ?? obj.relations ?? obj.foreignKeys ?? obj.foreign_keys;
  if (Array.isArray(rootRels)) {
    for (const r of rootRels) {
      pushRelationship(r);
    }
  }

  if (tables.length === 0) return null;
  return {
    title: asString(obj.title ?? obj.database ?? obj.name) || 'Access Database',
    description: asString(obj.description ?? obj.purpose),
    tables,
    relationships,
  };
}

export function parseAccessSpec(source: string): AccessSpec | null {
  if (!source || !source.trim()) return null;

  // 1. Direct JSON object
  const json = safeJsonParse(source);
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const parsed = parseJsonAccessObject(json as Record<string, unknown>);
    if (parsed) return parsed;
  }

  // 2. Fenced JSON block(s) embedded in prose
  const jsonFences = Array.from(source.matchAll(/```(?:json|access|accdb|database)?\s*\n([\s\S]*?)```/gi));
  for (const fence of jsonFences) {
    const parsedFenceJson = safeJsonParse(fence[1]);
    if (parsedFenceJson && typeof parsedFenceJson === 'object' && !Array.isArray(parsedFenceJson)) {
      const parsed = parseJsonAccessObject(parsedFenceJson as Record<string, unknown>);
      if (parsed) return parsed;
    }
  }

  // 3. SQL DDL (direct or inside fenced SQL block(s))
  const sqlFences = Array.from(source.matchAll(/```(?:sql|sqlite|access|accdb)?\s*\n([\s\S]*?)```/gi));
  if (sqlFences.length > 0) {
    const combinedSql = sqlFences.map((m) => m[1]).join('\n\n');
    const sqlSpec = parseSqlAccessSpec(combinedSql);
    if (sqlSpec) {
      // Supplement with any sample markdown tables/relationships outside the SQL fences
      const mdSpec = parsePlainTextSchemaTables(source);
      if (mdSpec) {
        if (sqlSpec.title === 'Access Database' && mdSpec.title !== 'Access DB') {
          sqlSpec.title = mdSpec.title;
        }
        for (const mdTable of mdSpec.tables) {
          const matchTbl = sqlSpec.tables.find(
            (t) => t.name.toLowerCase() === mdTable.name.toLowerCase()
          );
          if (matchTbl) {
            if (!matchTbl.description && mdTable.description) {
              matchTbl.description = mdTable.description;
            }
            if (matchTbl.rows.length === 0 && mdTable.rows.length > 0) {
              matchTbl.rows = mdTable.rows;
            }
          }
        }
        for (const rel of mdSpec.relationships) {
          const exists = sqlSpec.relationships.some(
            (r) =>
              r.fromTable.toLowerCase() === rel.fromTable.toLowerCase() &&
              r.fromColumn.toLowerCase() === rel.fromColumn.toLowerCase() &&
              r.toTable.toLowerCase() === rel.toTable.toLowerCase() &&
              r.toColumn.toLowerCase() === rel.toColumn.toLowerCase()
          );
          if (!exists) sqlSpec.relationships.push(rel);
        }
      }
      return sqlSpec;
    }
  }

  const directSqlSpec = parseSqlAccessSpec(source);
  if (directSqlSpec) return directSqlSpec;

  // 4. Loose Markdown / Access outlines (Table:, Purpose:, pipe tables with || or wrapped cells, Sample Records:, Relationships:)
  return parsePlainTextSchemaTables(source);
}

/* -------------------------------------------------------------------------- */
/*                       Client-Side Real Exporters                           */
/* -------------------------------------------------------------------------- */

function toPptxTextRuns(
  raw: string,
  base: {
    color?: string;
    bold?: boolean;
    italic?: boolean;
    fontSize?: number;
    codeColor?: string;
    codeFill?: string;
    bullet?: boolean;
    breakLine?: boolean;
  } = {}
): Array<{
  text: string;
  options: {
    bold?: boolean;
    italic?: boolean;
    fontFace?: string;
    fontSize?: number;
    color?: string;
    highlight?: string;
    bullet?: boolean;
    breakLine?: boolean;
  };
}> {
  const runs = parseInlineMarkdown(raw);
  if (runs.length === 0) {
    return [
      {
        text: '',
        options: {
          ...(base.bullet ? { bullet: true } : {}),
          ...(base.breakLine ? { breakLine: true } : {}),
        },
      },
    ];
  }

  return runs.map((run, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === runs.length - 1;
    const opts: {
      bold?: boolean;
      italic?: boolean;
      fontFace?: string;
      fontSize?: number;
      color?: string;
      highlight?: string;
      bullet?: boolean;
      breakLine?: boolean;
    } = {};

    if (base.bold || run.bold) opts.bold = true;
    if (base.italic || run.italic) opts.italic = true;
    if (run.code) {
      opts.fontFace = 'Consolas';
      if (base.fontSize) opts.fontSize = Math.max(8, base.fontSize - 1);
      opts.color = base.codeColor || '0F172A';
      if (base.codeFill) opts.highlight = base.codeFill;
    } else if (base.color) {
      opts.color = base.color;
    }
    if (isFirst && base.bullet) opts.bullet = true;
    if (isLast && base.breakLine) opts.breakLine = true;

    return { text: run.text, options: opts };
  });
}

function toPptxBulletRuns(
  items: string[],
  opts: { color?: string; fontSize?: number; codeColor?: string; codeFill?: string } = {}
) {
  return items.flatMap((item, idx) =>
    toPptxTextRuns(item, {
      color: opts.color,
      fontSize: opts.fontSize,
      codeColor: opts.codeColor,
      codeFill: opts.codeFill,
      bullet: true,
      breakLine: idx < items.length - 1,
    })
  );
}

function toPptxParagraphRuns(
  raw: string,
  opts: { color?: string; fontSize?: number; codeColor?: string; codeFill?: string } = {}
) {
  const lines = raw.split(/\r?\n/);
  return lines.flatMap((line, idx) =>
    toPptxTextRuns(line, {
      color: opts.color,
      fontSize: opts.fontSize,
      codeColor: opts.codeColor,
      codeFill: opts.codeFill,
      breakLine: idx < lines.length - 1,
    })
  );
}

export async function exportPptx(spec: PptxSpec, filename?: string): Promise<string> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.title = stripInlineMarkdown(spec.title);
  pptx.author = spec.author || 'Kemio AI';

  const accent = (spec.themeColor || '2563EB').replace(/^#/, '').slice(0, 6) || '2563EB';
  const darkText = '0F172A';
  const mutedText = '475569';

  spec.slides.forEach((s, idx) => {
    const slide = pptx.addSlide();
    if (s.layout === 'title' || (idx === 0 && !s.bullets && !s.columns)) {
      slide.background = { color: '0F172A' };
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.7,
        y: 2.0,
        w: 1.0,
        h: 0.08,
        fill: { color: accent },
      });
      slide.addText(
        toPptxTextRuns(s.title, {
          bold: true,
          color: 'FFFFFF',
          fontSize: 34,
          codeColor: '7DD3FC',
        }),
        {
          x: 0.7,
          y: 2.25,
          w: 8.6,
          h: 1.2,
          fontSize: 34,
          bold: true,
          color: 'FFFFFF',
        }
      );
      if (s.subtitle || spec.subtitle) {
        slide.addText(
          toPptxTextRuns(s.subtitle || spec.subtitle || '', {
            color: 'CBD5E1',
            fontSize: 16,
            codeColor: 'E2E8F0',
          }),
          {
            x: 0.7,
            y: 3.55,
            w: 8.4,
            h: 0.7,
            fontSize: 16,
            color: 'CBD5E1',
          }
        );
      }
    } else {
      slide.background = { color: 'FFFFFF' };
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 10,
        h: 0.1,
        fill: { color: accent },
      });
      slide.addText(
        toPptxTextRuns(s.title, {
          bold: true,
          color: darkText,
          fontSize: 24,
          codeColor: darkText,
          codeFill: 'E2E8F0',
        }),
        {
          x: 0.65,
          y: 0.4,
          w: 8.7,
          h: 0.6,
          fontSize: 24,
          bold: true,
          color: darkText,
        }
      );

      const bodyY = s.subtitle ? 1.48 : 1.25;
      const bodyH = s.subtitle ? 3.55 : 3.8;
      if (s.subtitle) {
        slide.addText(
          toPptxTextRuns(s.subtitle, {
            color: mutedText,
            fontSize: 13,
            codeColor: darkText,
            codeFill: 'F1F5F9',
          }),
          {
            x: 0.65,
            y: 1.0,
            w: 8.7,
            h: 0.4,
            fontSize: 13,
            color: mutedText,
          }
        );
      }

      if (s.columns) {
        slide.addText(
          toPptxBulletRuns(s.columns[0], {
            color: darkText,
            fontSize: 15,
            codeColor: darkText,
            codeFill: 'F1F5F9',
          }),
          {
            x: 0.65,
            y: bodyY,
            w: 4.1,
            h: bodyH,
            fontSize: 15,
            color: darkText,
            valign: 'top',
          }
        );
        slide.addText(
          toPptxBulletRuns(s.columns[1], {
            color: darkText,
            fontSize: 15,
            codeColor: darkText,
            codeFill: 'F1F5F9',
          }),
          {
            x: 5.15,
            y: bodyY,
            w: 4.1,
            h: bodyH,
            fontSize: 15,
            color: darkText,
            valign: 'top',
          }
        );
      } else if (s.bullets && s.bullets.length > 0) {
        slide.addText(
          toPptxBulletRuns(s.bullets, {
            color: darkText,
            fontSize: 16,
            codeColor: darkText,
            codeFill: 'F1F5F9',
          }),
          {
            x: 0.65,
            y: bodyY,
            w: 8.6,
            h: bodyH,
            fontSize: 16,
            color: darkText,
            valign: 'top',
            paraSpaceAfter: 10,
          }
        );
      } else if (s.body) {
        slide.addText(
          toPptxParagraphRuns(s.body, {
            color: darkText,
            fontSize: 15,
            codeColor: darkText,
            codeFill: 'F1F5F9',
          }),
          {
            x: 0.65,
            y: bodyY,
            w: 8.6,
            h: bodyH,
            fontSize: 15,
            color: darkText,
            valign: 'top',
          }
        );
      }

      slide.addText(`${idx + 1} / ${spec.slides.length}`, {
        x: 8.5,
        y: 5.2,
        w: 1.0,
        h: 0.3,
        fontSize: 10,
        color: mutedText,
        align: 'right',
      });
    }

    if (s.notes) {
      slide.addNotes(stripInlineMarkdown(s.notes));
    }
  });

  const finalName = filename || `${sanitizeBaseFilename(stripInlineMarkdown(spec.title))}.pptx`;
  const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
  return triggerBlobDownload(blob, finalName);
}

export async function exportDocx(spec: DocxSpec, filename?: string): Promise<string> {
  const docxLib = await import('docx');
  const {
    AlignmentType,
    BorderStyle,
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = docxLib;

  const toDocxTextRuns = (
    raw: string,
    base: { bold?: boolean; italics?: boolean; color?: string; size?: number } = {}
  ) => {
    const runs = parseInlineMarkdown(raw);
    if (runs.length === 0) return [new TextRun({ text: '', ...base })];
    return runs.map(
      (run) =>
        new TextRun({
          text: run.text,
          bold: Boolean(base.bold || run.bold) || undefined,
          italics: Boolean(base.italics || run.italic) || undefined,
          color: base.color,
          size: run.code && base.size ? Math.max(16, base.size - 2) : base.size,
          ...(run.code
            ? {
                font: 'Consolas',
                shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
              }
            : {}),
        })
    );
  };

  const toDocxCellRuns = (
    raw: string,
    base: { bold?: boolean; italics?: boolean; color?: string; size?: number } = {}
  ) => {
    const lines = splitHtmlLineBreaks(raw);
    const out: InstanceType<typeof TextRun>[] = [];
    lines.forEach((line, lineIdx) => {
      if (lineIdx > 0) {
        out.push(new TextRun({ break: 1 }));
      }
      if (line.length > 0) {
        out.push(...toDocxTextRuns(line, base));
      } else if (lines.length === 1) {
        out.push(new TextRun({ text: '', ...base }));
      }
    });
    return out;
  };

  const cleanTitle = stripInlineMarkdown(spec.title);
  const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [
    new Paragraph({
      children: toDocxTextRuns(spec.title),
      heading: HeadingLevel.TITLE,
      spacing: { after: 120 },
    }),
  ];

  if (spec.subtitle) {
    children.push(
      new Paragraph({
        children: toDocxTextRuns(spec.subtitle, { italics: true, color: '475569', size: 24 }),
        spacing: { after: 200 },
      })
    );
  }

  for (const block of spec.sections) {
    if (block.type === 'heading') {
      const levelMap = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
      } as const;
      children.push(
        new Paragraph({
          children: toDocxTextRuns(block.text),
          heading: levelMap[block.level],
          spacing: { before: 200, after: 100 },
        })
      );
    } else if (block.type === 'paragraph') {
      children.push(
        new Paragraph({
          children: toDocxTextRuns(block.text, { size: 22 }),
          spacing: { after: 120 },
        })
      );
    } else if (block.type === 'bullets') {
      for (const item of block.items) {
        children.push(
          new Paragraph({
            children: toDocxTextRuns(item, { size: 22 }),
            bullet: { level: 0 },
            spacing: { after: 60 },
          })
        );
      }
    } else if (block.type === 'callout') {
      const borderColor =
        block.tone === 'warning' ? 'D97706' : block.tone === 'success' ? '059669' : '2563EB';
      const fill =
        block.tone === 'warning' ? 'FEF3C7' : block.tone === 'success' ? 'D1FAE5' : 'EFF6FF';
      children.push(
        new Paragraph({
          shading: { type: ShadingType.CLEAR, fill },
          border: {
            left: { color: borderColor, space: 8, style: BorderStyle.SINGLE, size: 18 },
          },
          indent: { left: 200, right: 200 },
          spacing: { before: 120, after: 140 },
          children: [
            ...(block.title
              ? toDocxTextRuns(`${stripInlineMarkdown(block.title)}: `, { bold: true, size: 21 })
              : []),
            ...toDocxTextRuns(block.text, { size: 21 }),
          ],
        })
      );
    } else if (block.type === 'table') {
      const tableRows: InstanceType<typeof TableRow>[] = [];
      if (block.headers.length > 0) {
        tableRows.push(
          new TableRow({
            tableHeader: true,
            children: block.headers.map(
              (h) =>
                new TableCell({
                  shading: { type: ShadingType.CLEAR, fill: 'E2E8F0' },
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.LEFT,
                      children: toDocxCellRuns(h, { bold: true, size: 20 }),
                    }),
                  ],
                })
            ),
          })
        );
      }
      for (const r of block.rows) {
        tableRows.push(
          new TableRow({
            children: r.map(
              (cell) =>
                new TableCell({
                  children: [
                    new Paragraph({
                      children: toDocxCellRuns(cell, { size: 20 }),
                    }),
                  ],
                })
            ),
          })
        );
      }
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: tableRows,
        })
      );
      children.push(new Paragraph({ text: '', spacing: { after: 120 } }));
    }
  }

  const doc = new Document({
    creator: spec.author || 'Kemio AI',
    title: cleanTitle,
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  const finalName = filename || `${sanitizeBaseFilename(cleanTitle)}.docx`;
  return triggerBlobDownload(blob, finalName);
}

function buildXlsxWorkbook(XLSX: typeof import('xlsx'), spec: XlsxSpec) {
  const wb = XLSX.utils.book_new();
  wb.Props = { Title: stripInlineMarkdown(spec.title), Author: 'Kemio AI' };

  const cleanNonFormulaCell = (cell: XlsxCell): XlsxCell => {
    if (typeof cell === 'string' && !cell.startsWith('=')) {
      return stripInlineMarkdown(cell);
    }
    return cell;
  };

  spec.sheets.forEach((sheet, idx) => {
    const cleanColumns = sheet.columns.map((col) => stripInlineMarkdown(col));
    const cleanRows = sheet.rows.map((row) => row.map(cleanNonFormulaCell));
    const aoa: XlsxCell[][] = [cleanColumns, ...cleanRows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Convert "=..." strings into real Excel formula cells
    sheet.rows.forEach((row, rIdx) => {
      row.forEach((cell, cIdx) => {
        if (typeof cell === 'string' && cell.startsWith('=')) {
          const ref = XLSX.utils.encode_cell({ r: rIdx + 1, c: cIdx });
          const evaluated = evaluateCell(sheet, cell);
          ws[ref] = {
            t: typeof evaluated === 'number' ? 'n' : 's',
            f: cell.slice(1),
            v: evaluated ?? '',
          };
        }
      });
    });

    // Auto column widths
    ws['!cols'] = cleanColumns.map((col, cIdx) => {
      const maxLen = Math.max(
        col.length,
        ...cleanRows.map((r) => String(r[cIdx] ?? '').length),
        8
      );
      return { wch: Math.min(maxLen + 3, 40) };
    });

    const safeName = stripInlineMarkdown(sheet.name || `Sheet${idx + 1}`)
      .replace(/[\\/?*[\]:]/g, '')
      .slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, safeName || `Sheet${idx + 1}`);
  });

  return wb;
}

export async function exportXlsx(spec: XlsxSpec, filename?: string): Promise<string> {
  const XLSX = await import('xlsx');
  const wb = buildXlsxWorkbook(XLSX, spec);
  const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([data], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const finalName = filename || `${sanitizeBaseFilename(spec.title)}.xlsx`;
  return triggerBlobDownload(blob, finalName);
}

function sqlLiteral(val: XlsxCell): string {
  if (val === null || val === undefined || val === '') return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function buildAccessSql(spec: AccessSpec): string {
  const lines: string[] = [
    `-- ${spec.title}`,
    `-- Exported from Kemio AI`,
    `-- Note: Browser-native .accdb files cannot be created directly in the browser.`,
    `-- Run these DDL/seed statements or import the companion .xlsx workbook in Microsoft Access.`,
    '',
  ];

  for (const table of spec.tables) {
    lines.push(`CREATE TABLE [${table.name}] (`);
    const colDefs: string[] = table.columns.map((col) => {
      const parts = [`  [${col.name}]`, col.type || 'TEXT'];
      if (col.primaryKey) parts.push('PRIMARY KEY');
      if (col.required && !col.primaryKey) parts.push('NOT NULL');
      if (col.defaultValue) parts.push(`DEFAULT ${col.defaultValue}`);
      return parts.join(' ');
    });
    const rels = spec.relationships.filter(
      (r) => r.fromTable.toLowerCase() === table.name.toLowerCase()
    );
    for (const rel of rels) {
      colDefs.push(
        `  FOREIGN KEY ([${rel.fromColumn}]) REFERENCES [${rel.toTable}]([${rel.toColumn}])`
      );
    }
    lines.push(colDefs.join(',\n'));
    lines.push(');');
    lines.push('');
  }

  for (const table of spec.tables) {
    if (table.rows.length === 0) continue;
    const colsSql = table.columns.map((c) => `[${c.name}]`).join(', ');
    for (const row of table.rows) {
      const valsSql = table.columns.map((_, idx) => sqlLiteral(row[idx] ?? null)).join(', ');
      lines.push(`INSERT INTO [${table.name}] (${colsSql}) VALUES (${valsSql});`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export async function exportAccessPackage(spec: AccessSpec, filename?: string): Promise<string> {
  const [XLSX, { default: JSZip }] = await Promise.all([import('xlsx'), import('jszip')]);
  const base = sanitizeBaseFilename(spec.title);

  const xlsxSpec: XlsxSpec = {
    title: spec.title,
    sheets: [
      ...spec.tables.map((t) => ({
        name: t.name.slice(0, 31),
        columns: t.columns.map((c) => c.name),
        rows: t.rows,
      })),
      {
        name: '_Schema',
        columns: ['Table', 'Column', 'Type', 'Primary Key', 'Required', 'Description'],
        rows: spec.tables.flatMap((t) =>
          t.columns.map((c) => [
            t.name,
            c.name,
            c.type,
            c.primaryKey ? 'YES' : 'NO',
            c.required ? 'YES' : 'NO',
            c.description || '',
          ])
        ),
      },
      {
        name: '_Relationships',
        columns: ['From Table', 'From Column', 'To Table', 'To Column', 'Type'],
        rows: spec.relationships.map((r) => [
          r.fromTable,
          r.fromColumn,
          r.toTable,
          r.toColumn,
          r.type || '1:N',
        ]),
      },
    ],
  };

  const wb = buildXlsxWorkbook(XLSX, xlsxSpec);
  const xlsxArray = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const sqlContent = buildAccessSql(spec);

  const readme = [
    `${spec.title} — Ready-to-Import Microsoft Access Package`,
    '================================================================',
    '',
    'Why is this a .zip package instead of an .accdb file?',
    'Browser-native .accdb binary generation is not supported directly in web browsers.',
    '',
    'Included files:',
    `1. ${base}.xlsx — All tables (one worksheet per table) plus _Schema and _Relationships.`,
    `2. ${base}.sql  — Complete CREATE TABLE DDL, FOREIGN KEY constraints, and INSERT seed rows.`,
    '',
    'How to import into Microsoft Access:',
    '1. Open Microsoft Access and create a Blank Database.',
    `2. Go to External Data → New Data Source → From File → Excel and select ${base}.xlsx.`,
    '3. Import each table worksheet (check "First Row Contains Column Headings").',
    `4. Open Database Tools → Relationships to wire the foreign keys listed in _Relationships (or inspect ${base}.sql).`,
    '',
  ].join('\n');

  const zip = new JSZip();
  zip.file(`${base}.xlsx`, xlsxArray);
  zip.file(`${base}.sql`, sqlContent);
  zip.file('README.txt', readme);

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const finalName = filename || `${base}-access-package.zip`;
  return triggerBlobDownload(zipBlob, finalName);
}

/* -------------------------------------------------------------------------- */
/*                Freeform Assistant Reply Artifact Detection                 */
/* -------------------------------------------------------------------------- */

export interface DetectedMessageArtifact {
  kind: ArtifactKind;
  source: string;
  title: string;
  language?: string;
  introText?: string;
  outroText?: string;
}

/**
 * Infers the intended artifact type from the user's prompt so streaming replies
 * can hide raw artifact bodies immediately on the first tokens.
 */
export function inferArtifactKindFromPrompt(prompt?: string): ArtifactKind | null {
  const text = (prompt || '').trim();
  if (!text) return null;

  const hasCreationVerb =
    /\b(?:write|create|build|make|draft|generate|design|produce|prepare|give\s+me|show\s+me|code|develop|craft|compose|put\s+together|turn\s+(?:this|it)\s+into|export|save\s+as|format\s+as|convert)\b/i.test(
      text
    );
  const isPureQuestion =
    /^(?:what|why|how\s+does|how\s+do|how\s+is|how\s+are|who|when|where|explain|compare|define|difference\s+between|tell\s+me\s+about)\b/i.test(
      text
    );
  if (isPureQuestion && !hasCreationVerb) {
    return null;
  }

  // 1. Explicit Office/Database format requests take top priority
  if (
    /\b(?:ms\s+access|microsoft\s+access|access\s+(?:db|database)|accdb|database\s+schema|db\s+schema|sql\s+schema|relational\s+database|erd|database\s+design|create\s+table|tables?\s+and\s+relationships)\b/i.test(
      text
    ) &&
    !/\b(?:web\s*app|webapp|website|landing\s+page)\b/i.test(text)
  ) {
    return 'access';
  }
  if (/\b(?:powerpoint|pptx|ppt|slide\s*deck|pitch\s*deck|slides?|presentation|keynote)\b/i.test(text)) {
    return 'pptx';
  }
  if (/\b(?:xlsx|excel|spreadsheet|workbook)\b/i.test(text)) {
    return 'xlsx';
  }
  if (/\b(?:docx|word\s+doc(?:ument)?)\b/i.test(text)) {
    return 'docx';
  }

  // 2. Explicit code / web app / script requests beat generic office nouns
  //    (e.g. "Build a budgeting web app" -> code, "Write a Python report script" -> code)
  if (
    /\b(?:html|css|javascript|typescript|react|jsx|tsx|python|web\s*app|webapp|website|landing\s+page|game|calculator|component|script|svg|canvas|snippet|program|algorithm)\b/i.test(
      text
    )
  ) {
    return 'code';
  }

  // 3. Document nouns beat secondary table nouns (e.g. "Write a proposal with a budget table" -> docx)
  if (
    /\b(?:document|proposal|report|cover\s+letter|formal\s+letter|letter|memo|memorandum|white\s*paper|executive\s+summary|policy|specification|technical\s+spec|sop|standard\s+operating\s+procedure|briefing|agreement|contract|resume|cv|essay|newsletter)\b/i.test(
      text
    )
  ) {
    return 'docx';
  }

  // 4. Spreadsheet / tabular nouns
  if (
    /\b(?:sheet|budget|invoice|schedule|expense\s+tracker|financial\s+model|forecast|csv|table\s+of\s+data|tracker)\b/i.test(
      text
    ) &&
    !/\b(?:app|dashboard)\b/i.test(text)
  ) {
    return 'xlsx';
  }

  // 5. Generic app / dashboard / code requests
  if (/\b(?:app|dashboard|code|sql)\b/i.test(text)) {
    return 'code';
  }

  return null;
}

function findMarkdownTableSpan(lines: string[]): { start: number; end: number } | null {
  for (let i = 0; i < lines.length - 2; i += 1) {
    if (lines[i].includes('|') && isMarkdownDividerRow(lines[i + 1])) {
      let end = i + 2;
      while (end < lines.length && lines[end].trim().includes('|')) {
        end += 1;
      }
      if (end - (i + 2) >= 2) {
        return { start: i, end };
      }
    }
  }
  return null;
}

function looksLikeNumericOrTotalsTable(tableText: string): boolean {
  if (/\b(?:total|subtotal|grand\s+total|sum|average|revenue|budget|forecast|cost|profit|qty|quantity|amount)\b/i.test(tableText)) {
    return true;
  }
  const parsed = parseXlsxSpec(tableText);
  if (!parsed || !parsed.sheets[0]) return false;
  const sheet = parsed.sheets[0];
  let numericCount = 0;
  for (const row of sheet.rows) {
    for (const cell of row) {
      if (
        typeof cell === 'number' ||
        (typeof cell === 'string' && /^(?:[$€£]?\s*-?[\d,]+(?:\.\d+)?%?|=.+)$/.test(cell.trim()))
      ) {
        numericCount += 1;
      }
    }
  }
  return numericCount >= 3;
}

function isAccessTypeToken(raw: string): boolean {
  return /\b(?:autonumber|auto_increment|autoincrement|short\s+text|long\s+text|memo|text|varchar|char|nvarchar|int|integer|bigint|smallint|tinyint|number|numeric|decimal|float|double|real|currency|money|date\/time|datetime|date|time|timestamp|yes\/no|boolean|bool|bit|ole\s+object|hyperlink|attachment|lookup|uuid|guid|blob|calculated)\b/i.test(
    raw
  );
}

function inferAccessDbTitle(text: string): string {
  const h = text.match(/^#{1,3}\s+([^\n]+)$/m);
  if (h) {
    const cleaned = stripInlineMarkdown(h[1]).replace(/^table\s*\d*\s*[:.\-—–]\s*/i, '').trim();
    if (cleaned && cleaned.length <= 64 && !/^(?:table|tables|students?|courses?|enrollments?)$/i.test(cleaned)) {
      return cleaned;
    }
  }
  return 'Access DB';
}

/**
 * Splits a loose Markdown/Access pipe row, handling double-pipe (`||`) separators
 * and optional missing outer pipes cleanly.
 */
function parseLoosePipeRow(line: string): string[] {
  const normalized = line
    .trim()
    .replace(/\|\|+/g, '|')
    .replace(/^\|/, '')
    .replace(/\|$/, '');
  return normalized.split('|').map((c) => c.trim());
}

function isLooseDividerRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || (!trimmed.includes('|') && !trimmed.includes('-'))) return false;
  const cells = parseLoosePipeRow(trimmed);
  return cells.length >= 2 && cells.every((c) => /^:?[-=]{2,}:?$/.test(c));
}

interface ParsedPipeTable {
  headers: string[];
  rows: string[][];
  startLine: number;
  endLine: number;
}

/**
 * Extracts pipe tables from a section, supporting:
 * - Standard Markdown tables (`| a | b |` + `| --- | --- |`)
 * - Double-pipe (`||`) separators & missing outer pipes
 * - Multi-line wrapped continuation rows (lines between/after pipe rows)
 * - Header+row pipe blocks without a divider row when rows have consistent pipes
 */
function extractLoosePipeTables(sectionText: string): ParsedPipeTable[] {
  const rawLines = sectionText.split(/\r?\n/);
  const tables: ParsedPipeTable[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line || line.startsWith('```') || /^#{1,6}\s/.test(line) || /^[-*+•]\s/.test(line)) {
      i += 1;
      continue;
    }

    const nextLine = i + 1 < rawLines.length ? rawLines[i + 1].trim() : '';
    const hasDivider = line.includes('|') && isLooseDividerRow(nextLine);
    const hasHeaderPipes = !hasDivider && (line.match(/\|/g) || []).length >= 2;
    const nextHasPipes = !hasDivider && (nextLine.match(/\|/g) || []).length >= 2;

    if (!hasDivider && !(hasHeaderPipes && nextHasPipes)) {
      i += 1;
      continue;
    }

    const startLine = i;
    const headers = parseLoosePipeRow(line).map((h) => stripInlineMarkdown(h));
    if (headers.length < 2) {
      i += 1;
      continue;
    }

    const rows: string[][] = [];
    let r = hasDivider ? i + 2 : i + 1;

    while (r < rawLines.length) {
      const curRaw = rawLines[r];
      const cur = curRaw.trim();
      if (!cur) break;
      if (
        cur.startsWith('```') ||
        /^#{1,6}\s/.test(cur) ||
        /^(?:\*{0,2})(?:Table(?:\s+\d+)?|Purpose|Description|Sample\s+(?:Records?|Data|Rows?)|Example\s+(?:Records?|Data|Rows?)|Relationships?|Notes?)(?:\*{0,2})\s*:/i.test(
          cur
        )
      ) {
        break;
      }
      if (isLooseDividerRow(cur)) {
        r += 1;
        continue;
      }
      if (cur.includes('|')) {
        const parsed = parseLoosePipeRow(cur);
        // Handle a soft-wrapped pipe continuation where a row splits across lines
        // with fewer cells than the header (e.g. trailing `|` or leading `|`)
        if (
          parsed.length === 1 &&
          rows.length > 0 &&
          (cur.startsWith('|') || cur.endsWith('|'))
        ) {
          const prev = rows[rows.length - 1];
          const lastIdx = prev.length - 1;
          prev[lastIdx] = `${prev[lastIdx]} ${parsed[0]}`.trim();
        } else {
          rows.push(parsed);
        }
        r += 1;
        continue;
      }
      // Plain text continuation line (multi-line wrapped cell)
      if (rows.length > 0 && !/^(?:[-*+•]\s|\d+[.)]\s)/.test(cur)) {
        const prev = rows[rows.length - 1];
        const lastIdx = prev.length - 1;
        prev[lastIdx] = `${prev[lastIdx]} ${cur}`.trim();
        r += 1;
        continue;
      }
      break;
    }

    if (rows.length > 0) {
      tables.push({ headers, rows, startLine, endLine: r });
    }
    i = Math.max(r, i + 1);
  }

  return tables;
}

function isSchemaPipeTable(headers: string[]): boolean {
  const lower = headers.map((h) => h.toLowerCase());
  const hasField = lower.some((h) => /\b(?:field|column|attribute|name)\b/.test(h));
  const hasType = lower.some((h) => /\b(?:type|data\s*type|format)\b/.test(h));
  const hasKey = lower.some((h) => /\b(?:key|constraint|pk|fk|rule|notes?|description)\b/.test(h));
  return hasField && (hasType || hasKey);
}

function mapSchemaPipeTableToColumns(
  table: ParsedPipeTable,
  tableName: string,
  relationships: AccessRelationship[]
): AccessColumn[] {
  const lower = table.headers.map((h) => h.toLowerCase());
  const fieldIdx = lower.findIndex((h) => /\b(?:field|column|attribute|name)\b/.test(h));
  const typeIdx = lower.findIndex((h) => /\b(?:type|data\s*type|format)\b/.test(h));
  const notesIdx = lower.findIndex((h) =>
    /\b(?:notes?|description|detail|purpose|comment|explanation|example)\b/.test(h)
  );
  if (fieldIdx < 0) return [];

  const columns: AccessColumn[] = [];
  for (const rawRow of table.rows) {
    const cells = rawRow.map((c) => stripInlineMarkdown(c));
    const colName = (cells[fieldIdx] || '').replace(/`/g, '').trim();
    if (!colName) continue;
    const rawType = typeIdx >= 0 ? (cells[typeIdx] || '').trim() : 'Short Text';
    const extraNotes = cells
      .filter((_, idx) => idx !== fieldIdx && idx !== typeIdx)
      .filter(Boolean)
      .join(' · ');
    const meta = [rawType, extraNotes].join(' ').trim();
    const isPk = /\b(?:PK|PRIMARY\s+KEY|AUTOINCREMENT|AUTO_INCREMENT|AUTONUMBER)\b/i.test(meta);
    const isRequired = /\b(?:NOT\s+NULL|REQUIRED|PRIMARY\s+KEY|PK)\b/i.test(meta);
    const fkRef = meta.match(
      /\b(?:FK|FOREIGN\s+KEY)\b[^A-Za-z0-9_]*(?:->|→|REFERENCES|TO|IN)?\s*`?([A-Za-z0-9_]+)`?\s*[.(]\s*`?([A-Za-z0-9_]+)`?\)?/i
    );
    if (fkRef) {
      pushUniqueRelationship(relationships, {
        fromTable: tableName,
        fromColumn: colName,
        toTable: fkRef[1],
        toColumn: fkRef[2],
        type: '1:N',
      });
    }
    const primaryNote = notesIdx >= 0 && cells[notesIdx] ? cells[notesIdx] : '';
    const finalDescription =
      primaryNote && extraNotes && extraNotes !== primaryNote
        ? primaryNote
        : extraNotes && extraNotes !== rawType
          ? extraNotes
          : primaryNote || undefined;
    columns.push({
      name: colName,
      type: rawType || 'Short Text',
      primaryKey: isPk,
      required: isRequired,
      description: finalDescription,
    });
  }
  return columns;
}

function pushUniqueRelationship(
  list: AccessRelationship[],
  rel: AccessRelationship
) {
  const exists = list.some(
    (r) =>
      r.fromTable.toLowerCase() === rel.fromTable.toLowerCase() &&
      r.fromColumn.toLowerCase() === rel.fromColumn.toLowerCase() &&
      r.toTable.toLowerCase() === rel.toTable.toLowerCase() &&
      r.toColumn.toLowerCase() === rel.toColumn.toLowerCase()
  );
  if (!exists) list.push(rel);
}

function parseRelationshipLines(text: string, relationships: AccessRelationship[]) {
  const relPattern =
    /`?([A-Za-z0-9_]+)`?\s*[.(]\s*`?([A-Za-z0-9_]+)`?\)?\s*(?:->|→|REFERENCES|TO)\s*`?([A-Za-z0-9_]+)`?\s*[.(]\s*`?([A-Za-z0-9_]+)`?\)?(?:\s*\(?(1:N|1:1|N:M|M:N|one-to-many|one-to-one|many-to-many)\)?)?/gi;
  let m: RegExpExecArray | null;
  while ((m = relPattern.exec(text)) !== null) {
    const rawCard = (m[5] || '1:N').toUpperCase();
    const type: AccessRelationship['type'] =
      rawCard === '1:1' || rawCard === 'ONE-TO-ONE'
        ? '1:1'
        : rawCard === 'N:M' || rawCard === 'M:N' || rawCard === 'MANY-TO-MANY'
          ? 'N:M'
          : '1:N';
    pushUniqueRelationship(relationships, {
      fromTable: m[1],
      fromColumn: m[2],
      toTable: m[3],
      toColumn: m[4],
      type,
    });
  }
}

function populateRowsFromSampleTable(table: AccessTable, sample: ParsedPipeTable) {
  if (sample.rows.length === 0) return;
  const headerLower = sample.headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  for (const rawRow of sample.rows) {
    const row = table.columns.map((col, cIdx) => {
      const colKey = col.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      const matchedIdx = headerLower.indexOf(colKey);
      const val = matchedIdx >= 0 ? rawRow[matchedIdx] : rawRow[cIdx];
      return maybeNumber(stripInlineMarkdown(val ?? ''));
    });
    table.rows.push(row);
  }
}

function parsePlainTextSchemaTables(text: string): AccessSpec | null {
  const cleanText = text.replace(/```[a-zA-Z0-9_+-]*\r?\n?/g, '\n').replace(/```/g, '\n');

  const tableHeaderRe =
    /^(?:#{1,4}\s*)?(?:\*{1,2})?(?:\d+[.)]\s*)?Table(?:\s+\d+)?\s*:\s*`?([A-Za-z0-9_ ]+?)`?(?:\s*\([^)]*\))?(?:\*{1,2})?$/gim;
  let matches = Array.from(cleanText.matchAll(tableHeaderRe));

  // Also accept headings like "### 1. Students" / "### Students Table" when Access keywords appear
  if (
    matches.length === 0 &&
    /\b(?:autonumber|short\s+text|long\s+text|primary\s+key|foreign\s+key|ms\s+access|microsoft\s+access|access\s+db|purpose\s*:|sample\s+records?)\b/i.test(
      cleanText
    )
  ) {
    const headingTableRe =
      /^(?:#{2,4}\s+)(?:\d+[.)]\s*)?(?:\*{1,2})?`?([A-Za-z][A-Za-z0-9_]{1,32})`?(?:\s+Table)?(?:\*{1,2})?\s*$/gim;
    matches = Array.from(cleanText.matchAll(headingTableRe)).filter(
      (m) =>
        !/^(?:overview|relationships?|sample|data|records|sample\s*records|queries|forms|reports|summary|notes|introduction|conclusion|design|schema|steps?|tips?|tables?|sql|fields?|example|examples)$/i.test(
          m[1].trim()
        )
    );
  }

  if (matches.length < 1) return null;

  const tables: AccessTable[] = [];
  const relationships: AccessRelationship[] = [];

  for (let i = 0; i < matches.length; i += 1) {
    const startIdx = matches[i].index ?? 0;
    const endIdx =
      i + 1 < matches.length ? (matches[i + 1].index ?? cleanText.length) : cleanText.length;
    const tableName = matches[i][1].replace(/[`*]/g, '').trim();
    const section = cleanText.slice(startIdx, endIdx);

    // Extract optional Purpose: / Description: line
    const purposeMatch = section.match(
      /^(?:[-*+•]\s*)?(?:\*{0,2})(?:Purpose|Description|About)(?:\*{0,2})\s*:\s*(.+)$/im
    );
    const description = purposeMatch ? stripInlineMarkdown(purposeMatch[1]) : undefined;

    // Extract all pipe tables in this section (first schema table + optional sample records table)
    const pipeTables = extractLoosePipeTables(section);
    let columns: AccessColumn[] = [];
    const sampleTables: ParsedPipeTable[] = [];

    for (const pt of pipeTables) {
      if (columns.length === 0 && isSchemaPipeTable(pt.headers)) {
        columns = mapSchemaPipeTableToColumns(pt, tableName, relationships);
      } else {
        sampleTables.push(pt);
      }
    }

    // Fallback: bulleted field definitions
    if (columns.length === 0) {
      const colLines = section.split(/\r?\n/).slice(1);
      for (const rawLine of colLines) {
        const trimmedLine = rawLine.trim();
        if (/^(?:[-*+•]\s*)?(?:\*{0,2})(?:Purpose|Description|About)(?:\*{0,2})\s*:/i.test(trimmedLine)) {
          continue;
        }
        const m = trimmedLine.match(
          /^[-*+•]\s*(?:\*{1,2})?`?([A-Za-z0-9_ ]+?)`?(?:\*{1,2})?\s*[:(\-—]\s*([^)\n]+)\)?/
        );
        if (!m) continue;
        const colName = m[1].trim();
        const meta = m[2].trim();
        if (!isAccessTypeToken(meta) && !/\b(?:PK|PRIMARY\s+KEY|FK|FOREIGN\s+KEY)\b/i.test(meta)) {
          continue;
        }
        const typeToken = meta.split(/[,;(\-—]/)[0]?.trim() || 'Short Text';
        const isPk = /\b(?:PK|PRIMARY\s+KEY|AUTOINCREMENT|AUTO_INCREMENT|AUTONUMBER)\b/i.test(meta);
        const isRequired = /\b(?:NOT\s+NULL|REQUIRED|PRIMARY\s+KEY|PK)\b/i.test(meta);
        const fkRef = meta.match(
          /\b(?:FK|FOREIGN\s+KEY)\b[^A-Za-z0-9_]*(?:->|→|REFERENCES|TO)?\s*`?([A-Za-z0-9_]+)`?\s*[.(]\s*`?([A-Za-z0-9_]+)`?\)?/i
        );
        if (fkRef) {
          pushUniqueRelationship(relationships, {
            fromTable: tableName,
            fromColumn: colName,
            toTable: fkRef[1],
            toColumn: fkRef[2],
            type: '1:N',
          });
        }
        columns.push({ name: colName, type: typeToken, primaryKey: isPk, required: isRequired });
      }
    }

    // If only a data/sample pipe table exists (e.g. a compact Access table preview without schema rows)
    if (columns.length === 0 && sampleTables.length > 0) {
      const firstData = sampleTables.shift()!;
      columns = firstData.headers.map((h) => ({
        name: h,
        type: 'Short Text',
        primaryKey: /^id$|id$/i.test(h),
      }));
      const tbl: AccessTable = { name: tableName, description, columns, rows: [] };
      populateRowsFromSampleTable(tbl, firstData);
      tables.push(tbl);
      continue;
    }

    if (columns.length > 0) {
      const tbl: AccessTable = { name: tableName, description, columns, rows: [] };
      for (const st of sampleTables) {
        populateRowsFromSampleTable(tbl, st);
      }
      tables.push(tbl);
    }
  }

  // Also parse standalone "Sample Records:" / "Sample Data:" blocks referencing a known table name
  const sampleSectionRe =
    /^(?:#{1,4}\s*)?(?:\*{0,2})(?:Sample\s+(?:Records?|Data|Rows?)|Example\s+(?:Records?|Data|Rows?))\s*(?:[:\-—(]\s*`?([A-Za-z0-9_ ]+?)`?\)?)?(?:\*{0,2})\s*:?\s*$/gim;
  const sampleMatches = Array.from(cleanText.matchAll(sampleSectionRe));
  for (let i = 0; i < sampleMatches.length; i += 1) {
    const startIdx = sampleMatches[i].index ?? 0;
    const endIdx =
      i + 1 < sampleMatches.length
        ? (sampleMatches[i + 1].index ?? cleanText.length)
        : cleanText.length;
    const hint = (sampleMatches[i][1] || '').trim().toLowerCase();
    if (!hint) continue;
    const targetTable = tables.find(
      (t) => t.name.toLowerCase() === hint || hint.includes(t.name.toLowerCase())
    );
    if (!targetTable || targetTable.rows.length > 0) continue;
    const samplePts = extractLoosePipeTables(cleanText.slice(startIdx, endIdx));
    if (samplePts.length > 0) {
      populateRowsFromSampleTable(targetTable, samplePts[0]);
    }
  }

  // Parse relationship declarations anywhere in the outline
  parseRelationshipLines(cleanText, relationships);

  const hasAccessKeywords =
    /\b(?:autonumber|short\s+text|long\s+text|primary\s+key|foreign\s+key|ms\s+access|microsoft\s+access|relationships?|purpose\s*:|sample\s+records?)\b/i.test(
      cleanText
    );
  if (tables.length < 1 || (tables.length < 2 && !hasAccessKeywords)) return null;
  return {
    title: inferAccessDbTitle(cleanText),
    tables,
    relationships,
  };
}

function isAccessDatabaseResponse(
  trimmed: string,
  promptIntent: ArtifactKind | null,
  fenceLangs: string[]
): boolean {
  const hasWebOrAppFence = fenceLangs.some((l) =>
    ['html', 'htm', 'svg', 'css', 'js', 'javascript', 'ts', 'typescript', 'jsx', 'tsx', 'py', 'python'].includes(l)
  );
  if (hasWebOrAppFence) return false;
  if (promptIntent === 'access') return true;
  if (/\bCREATE\s+TABLE\b/i.test(trimmed)) return true;

  const explicitTableHeaders = (
    trimmed.match(/^(?:#{1,4}\s*)?(?:\*{1,2})?(?:\d+[.)]\s*)?Table(?:\s+\d+)?\s*:/gim) || []
  ).length;
  const hasAccessFieldTypes =
    /\b(?:autonumber|short\s+text|long\s+text|date\/time|yes\/no|currency|ole\s+object)\b/i.test(
      trimmed
    );
  const hasKeyHints = /\b(?:primary\s+key|foreign\s+key|one-to-many|many-to-many|1:n|1:1|n:m)\b/i.test(
    trimmed
  );
  if (explicitTableHeaders >= 2) return true;
  if (explicitTableHeaders >= 1 && (hasAccessFieldTypes || hasKeyHints)) return true;
  if (hasAccessFieldTypes && hasKeyHints) return true;
  return false;
}

/**
 * Detects structured Office/Database content inside freeform assistant replies
 * (e.g. "Slide 1:" decks, structured memos/reports, Markdown/CSV tables with totals,
 * or SQL/table schemas) when the reply doesn't already wrap them in a fenced block.
 */
function splitConversationalIntro(
  text: string,
  artifactStartIdx: number,
  maxIntroLen = 360
): { introText?: string; source: string } {
  if (artifactStartIdx <= 0) return { source: text.trim() };
  const before = text.slice(0, artifactStartIdx).trim();
  const after = text.slice(artifactStartIdx).trim();
  if (!before || before.length > maxIntroLen) {
    return { source: text.trim() };
  }
  // If `before` starts with a conversational line followed by a Markdown heading (e.g. deck title),
  // keep only the conversational lead outside the artifact card.
  const headingOffset = before.search(/^#{1,3}\s+/m);
  if (headingOffset > 0) {
    const lead = before.slice(0, headingOffset).trim();
    const docHead = before.slice(headingOffset).trim();
    if (lead && lead.length <= maxIntroLen) {
      return { introText: lead, source: `${docHead}\n\n${after}`.trim() };
    }
  }
  if (/^#{1,3}\s+/.test(before)) {
    return { source: text.trim() };
  }
  return { introText: before, source: after };
}

function countMarkdownTables(lines: string[]): {
  count: number;
  firstSpan: { start: number; end: number } | null;
  tableLineIndices: Set<number>;
} {
  let count = 0;
  let firstSpan: { start: number; end: number } | null = null;
  const tableLineIndices = new Set<number>();
  let i = 0;

  while (i < lines.length - 1) {
    if (lines[i].includes('|') && isMarkdownDividerRow(lines[i + 1])) {
      const start = i;
      let end = i + 2;
      while (end < lines.length && lines[end].trim().includes('|')) {
        end += 1;
      }
      if (end - (i + 2) >= 2) {
        count += 1;
        if (!firstSpan) firstSpan = { start, end };
        for (let k = start; k < end; k += 1) {
          tableLineIndices.add(k);
        }
      }
      i = end;
      continue;
    }
    i += 1;
  }

  return { count, firstSpan, tableLineIndices };
}

function isConversationalLead(text: string): boolean {
  const lead = text.trim();
  if (!lead || lead.length > 240) return false;
  if (/^(?:#{1,6}\s|\||[-*+•]\s|```|CREATE\s+TABLE\b)/im.test(lead)) return false;
  const nonEmptyLines = lead.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length > 2) return false;
  return (
    nonEmptyLines.length === 1 &&
    (lead.endsWith(':') ||
      /^(?:sure|certainly|here(?:'s|\s+is|\s+are)|of\s+course|below\s+is|i(?:'ve|\s+have)\s+(?:created|drafted|prepared|written|put\s+together)|absolutely|happy\s+to)/i.test(
        lead
      ))
  ) || (nonEmptyLines.length === 2 && /:\s*$/.test(lead));
}

function splitDocumentIntro(trimmed: string): { introText?: string; source: string } {
  const hasMemoHeaders =
    /^(?:\*{0,2})To(?:\*{0,2})\s*:/im.test(trimmed) &&
    /^(?:\*{0,2})(?:From|Subject|Date|Re)(?:\*{0,2})\s*:/im.test(trimmed);
  const markerRe = hasMemoHeaders
    ? /^(?:\*{0,2})To(?:\*{0,2})\s*:/im
    : /^(?:#{1,3}\s+|\*\*[^*\n]{3,90}\*\*\s*$|Dear\s+)/im;
  const match = markerRe.exec(trimmed);
  if (!match || match.index === undefined || match.index === 0) {
    return { source: trimmed };
  }
  const before = trimmed.slice(0, match.index).trim();
  const after = trimmed.slice(match.index).trim();
  if (isConversationalLead(before) && after) {
    return { introText: before, source: after };
  }
  return { source: trimmed };
}

function findStreamingTableStart(lines: string[]): number {
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (lines[i].includes('|') && isMarkdownDividerRow(lines[i + 1])) {
      return i;
    }
  }
  return -1;
}

function splitLeadingIntroForIntent(
  trimmed: string,
  markerRe: RegExp
): { introText?: string; source: string; hasMarker: boolean } {
  const match = markerRe.exec(trimmed);
  if (match && match.index !== undefined) {
    if (match.index === 0) {
      return { source: trimmed, hasMarker: true };
    }
    const { introText, source } = splitConversationalIntro(trimmed, match.index, 280);
    return { introText, source, hasMarker: true };
  }
  const blankLineIdx = trimmed.search(/\n\s*\n/);
  if (blankLineIdx > 0) {
    const lead = trimmed.slice(0, blankLineIdx).trim();
    const rest = trimmed.slice(blankLineIdx).trim();
    if (lead && rest && isConversationalLead(lead)) {
      return { introText: lead, source: rest, hasMarker: true };
    }
  }
  return { source: trimmed, hasMarker: false };
}

function looksLikeCsvStreamStart(lines: string[]): number {
  for (let i = 0; i < lines.length - 1; i += 1) {
    const a = lines[i].trim();
    const b = lines[i + 1].trim();
    if (!a.includes(',') || !b.includes(',')) continue;
    const ca = parseCsvLine(a).length;
    const cb = parseCsvLine(b).length;
    if (ca >= 3 && ca === cb) return i;
  }
  return -1;
}

function extractHtmlTitle(source: string, fallback: string): string {
  const m = source.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (m && m[1].trim()) return m[1].trim();
  return fallback;
}

export function detectStructuredMessageArtifact(
  content: string,
  opts: { isStreaming?: boolean; promptHint?: string } = {}
): DetectedMessageArtifact | null {
  const trimmed = (content || '').trim();
  const promptIntent = inferArtifactKindFromPrompt(opts.promptHint);
  if (!promptIntent) return null;
  const minLen = opts.isStreaming ? 1 : 30;
  if (!trimmed || trimmed.length < minLen) return null;

  // Skip if the message already has a fenced artifact or runnable code block (fences render their own cards)
  const fenceLangs = Array.from(trimmed.matchAll(/```([a-zA-Z0-9_+-]*)/g)).map((m) =>
    (m[1] || '').toLowerCase()
  );
  if (
    fenceLangs.some((l) =>
      [
        'pptx',
        'ppt',
        'powerpoint',
        'slides',
        'docx',
        'doc',
        'word',
        'xlsx',
        'xls',
        'excel',
        'spreadsheet',
        'access',
        'accdb',
        'database',
      ].includes(l)
    )
  ) {
    return null;
  }

  // Whole-response Access DB check BEFORE fenced-code bailout so SQL/table fences
  // inside an Access DB design NEVER split into separate Code Canvas cards or dump to chat.
  if (isAccessDatabaseResponse(trimmed, promptIntent, fenceLangs)) {
    const startMatch =
      /^(?:```(?:sql|sqlite|access|accdb|text|md|markdown)?\s*$|CREATE\s+TABLE\b|ALTER\s+TABLE\b|(?:#{1,4}\s*)?(?:\*{0,2})(?:\d+[.)]\s*)?Table(?:\s+\d+)?\s*:|#{1,3}\s+)/im.exec(
        trimmed
      );
    let split: { introText?: string; source: string } = { source: trimmed };
    if (startMatch && startMatch.index !== undefined && startMatch.index > 0) {
      const before = trimmed.slice(0, startMatch.index).trim();
      const after = trimmed.slice(startMatch.index).trim();
      if (isConversationalLead(before) && after) {
        split = { introText: before, source: after };
      }
    }
    const parsedDb = parseAccessSpec(split.source);
    if (opts.isStreaming) {
      return {
        kind: 'access',
        source: split.source,
        title: parsedDb?.title || inferAccessDbTitle(split.source),
        introText: split.introText,
      };
    }
    if (parsedDb && parsedDb.tables.length > 0) {
      return {
        kind: 'access',
        source: split.source,
        title: parsedDb.title,
        introText: split.introText,
      };
    }
    // Even if sample rows or prose schema didn't match strict DDL, keep whole Access design locked
    if (
      promptIntent === 'access' ||
      /\b(?:autonumber|short\s+text|long\s+text)\b/i.test(split.source)
    ) {
      return {
        kind: 'access',
        source: split.source,
        title: inferAccessDbTitle(split.source),
        introText: split.introText,
      };
    }
  }

  // While streaming, fenced code blocks are handled directly by RichMessage's fence splitter.
  if (opts.isStreaming && fenceLangs.length > 0) {
    return null;
  }

  const lines = trimmed.split(/\r?\n/);
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);

  // Whole-message structural signals computed BEFORE any sub-block extraction
  const h2Count = (trimmed.match(/^#{1,2}\s+/gm) || []).length;
  const headingCount = (trimmed.match(/^#{1,3}\s+/gm) || []).length;
  const boldHeadingCount = (trimmed.match(/^\*\*[^*\n]{3,80}\*\*\s*$/gm) || []).length;
  const totalHeadingCount = headingCount + boldHeadingCount;
  const hasMemoHeaders =
    /^(?:\*{0,2})To(?:\*{0,2})\s*:/im.test(trimmed) &&
    /^(?:\*{0,2})(?:From|Subject|Date|Re)(?:\*{0,2})\s*:/im.test(trimmed);
  const hasReportKeywords =
    /\b(?:memo|memorandum|executive\s+summary|quarterly\s+report|project\s+report|specification|technical\s+spec|proposal|briefing|policy|standard\s+operating\s+procedure|key\s+features|findings|recommendations|overview|timeline|deliverables|next\s+steps|methodology|scope\s+of\s+work)\b/i.test(
      trimmed
    );
  const hasBullets = /^\s*[-*+•]\s+/m.test(trimmed);
  const tableStats = countMarkdownTables(lines);
  const hasListOrTable = hasBullets || tableStats.count > 0 || /^>\s+/m.test(trimmed);

  const proseLinesOutsideTables = lines.filter((rawLine, idx) => {
    if (tableStats.tableLineIndices.has(idx)) return false;
    const l = rawLine.trim();
    if (!l) return false;
    if (/^#{1,6}\s+/.test(l)) return false;
    if (/^\*\*[^*\n]{3,80}\*\*\s*$/.test(l)) return false;
    if (/^---+$/.test(l)) return false;
    if (isMarkdownDividerRow(l)) return false;
    if (isConversationalLead(l)) return false;
    return true;
  });

  const hasExplicitNonDocIntent =
    promptIntent === 'xlsx' ||
    promptIntent === 'pptx' ||
    promptIntent === 'access' ||
    promptIntent === 'code';

  // 0. Unfenced raw HTML / SVG documents (code-primary)
  const unfencedWebMatch = /^(?:<!doctype\s+html\b|<html\b|<svg\b)/im.exec(trimmed);
  if (unfencedWebMatch && unfencedWebMatch.index !== undefined && fenceLangs.length === 0) {
    const { introText, source } = splitConversationalIntro(trimmed, unfencedWebMatch.index, 280);
    const isSvg = /^<svg\b/i.test(source) && !/^(?:<!doctype|<html\b)/i.test(source);
    const looksCompleteOrStreaming =
      Boolean(opts.isStreaming) ||
      promptIntent === 'code' ||
      /<\/(?:html|svg)>/i.test(source) ||
      source.length >= 120;
    if (looksCompleteOrStreaming) {
      return {
        kind: 'code',
        language: isSvg ? 'svg' : 'html',
        source,
        title: extractHtmlTitle(source, isSvg ? 'SVG Preview' : 'HTML Preview'),
        introText,
      };
    }
  }

  // 1. PowerPoint decks (pptx-primary)
  const slideMarkers = trimmed.match(
    /^(?:#{1,4}\s*)?(?:\*{1,2})?\s*slide\s+\d+\s*[:.\-—–]/gim
  );
  const firstSlideIdx = trimmed.search(
    /^(?:#{1,4}\s*)?(?:\*{1,2})?\s*slide\s+1\s*[:.\-—–]/im
  );
  const dividerCount = (trimmed.match(/\n\s*---+\s*\n/g) || []).length;
  const hasDeckKeywords =
    /\b(?:pitch\s+deck|slide\s+deck|presentation|powerpoint|speaker\s+notes|keynote)\b/i.test(
      trimmed
    );

  const isStreamingDeckStart =
    Boolean(opts.isStreaming) &&
    (firstSlideIdx !== -1 ||
      (slideMarkers && slideMarkers.length >= 1) ||
      (hasDeckKeywords && dividerCount >= 1));

  if (
    isStreamingDeckStart ||
    (slideMarkers && slideMarkers.length >= 2) ||
    (dividerCount >= 2 && (hasDeckKeywords || h2Count >= 2)) ||
    (hasDeckKeywords && h2Count >= 3 && dividerCount >= 1)
  ) {
    const startIdx =
      firstSlideIdx !== -1
        ? firstSlideIdx
        : trimmed.search(/^(?:#{1,4}\s*)?(?:\*{1,2})?\s*slide\s+\d+\s*[:.\-—–]/im);
    const { introText, source: deckSource } =
      startIdx >= 0 ? splitConversationalIntro(trimmed, startIdx) : { source: trimmed };
    const parsed = parsePptxSpec(deckSource);
    const minSlides = opts.isStreaming ? 1 : promptIntent === 'pptx' ? 1 : 2;
    if (parsed && parsed.slides.length >= minSlides) {
      return {
        kind: 'pptx',
        source: deckSource,
        title: parsed.title,
        introText,
      };
    }
    if (opts.isStreaming && isStreamingDeckStart) {
      return {
        kind: 'pptx',
        source: deckSource,
        title: 'PowerPoint Deck',
        introText,
      };
    }
  }

  // While streaming, classify whole message FIRST (prompt intent + document/schema checks)
  // BEFORE falling back to standalone table extraction, so embedded tables stay inside docx.
  if (opts.isStreaming) {
    // 1a. Prompt-driven instant detection for all structured artifact types
    if (promptIntent === 'pptx') {
      const split = splitLeadingIntroForIntent(
        trimmed,
        /^(?:#{1,6}(?:\s|$)|(?:\*{1,2})?slide\b|---)/im
      );
      if (split.hasMarker) {
        const parsed = parsePptxSpec(split.source);
        return {
          kind: 'pptx',
          source: split.source,
          title: parsed?.title || 'PowerPoint Deck',
          introText: split.introText,
        };
      }
    }

    if (promptIntent === 'docx') {
      const split = splitLeadingIntroForIntent(
        trimmed,
        /^(?:#{1,6}(?:\s|$)|(?:\*{0,2})(?:To|From|Subject|Date|Re)(?:\*{0,2})\s*:|Dear\s+|---)/im
      );
      if (split.hasMarker) {
        const parsed = parseDocxSpec(split.source);
        return {
          kind: 'docx',
          source: split.source,
          title: parsed?.title || 'Word Document',
          introText: split.introText,
        };
      }
    }

    if (promptIntent === 'xlsx') {
      const pipeIdx = trimmed.search(/^(?:\s*\|.*|[^|\n]+\|[^|\n]+\|)/m);
      const csvLineIdx = looksLikeCsvStreamStart(lines);
      const headingIdx = trimmed.search(/^#{1,6}(?:\s|$)/m);
      const startMarker =
        pipeIdx >= 0
          ? /^(?:\s*\|.*|[^|\n]+\|[^|\n]+\|)/m
          : csvLineIdx >= 0
            ? new RegExp(`^\\s*${lines[csvLineIdx].trim().slice(0, 12).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm')
            : headingIdx >= 0
              ? /^#{1,6}(?:\s|$)/m
              : null;
      if (startMarker) {
        const split = splitLeadingIntroForIntent(trimmed, startMarker);
        const headingMatch = split.introText?.match(/^#{1,3}\s+(.+)$/m) || split.source.match(/^#{1,3}\s+(.+)$/m);
        const parsed = parseXlsxSpec(split.source);
        return {
          kind: 'xlsx',
          source: split.source,
          title: parsed?.title && parsed.title !== 'Spreadsheet'
            ? parsed.title
            : headingMatch
              ? stripInlineMarkdown(headingMatch[1])
              : 'Spreadsheet',
          introText: split.introText,
        };
      }
      const split = splitLeadingIntroForIntent(trimmed, /(?!)/);
      if (split.hasMarker) {
        return {
          kind: 'xlsx',
          source: split.source,
          title: 'Spreadsheet',
          introText: split.introText,
        };
      }
    }

    if (promptIntent === 'access') {
      const split = splitLeadingIntroForIntent(
        trimmed,
        /^(?:CREATE\s+TABLE\b|ALTER\s+TABLE\b|(?:#{1,6}\s*)?(?:\*{0,2})Table\s*:|#{1,6}(?:\s|$))/im
      );
      if (split.hasMarker) {
        const parsed = parseAccessSpec(split.source);
        return {
          kind: 'access',
          source: split.source,
          title: parsed?.title || 'Database Schema',
          introText: split.introText,
        };
      }
    }

    // 1b. Prompt-independent early database schema triggers
    const createIdx = trimmed.search(/CREATE\s+TABLE\b/i);
    if (createIdx >= 0) {
      const { introText, source } = splitConversationalIntro(trimmed, createIdx);
      const parsedDb = parseAccessSpec(source);
      return {
        kind: 'access',
        source,
        title: parsedDb?.title || 'Database Schema',
        introText,
      };
    }

    const tableSchemaIdx = trimmed.search(
      /^(?:#{1,4}\s*)?(?:\*{1,2})?Table\s*:\s*[A-Za-z0-9_ ]+/im
    );
    if (tableSchemaIdx >= 0) {
      const afterHeader = trimmed.slice(tableSchemaIdx);
      if (/\n\s*[-*+•]\s+/m.test(afterHeader)) {
        const { introText, source } = splitConversationalIntro(trimmed, tableSchemaIdx);
        return {
          kind: 'access',
          source,
          title: 'Database Schema',
          introText,
        };
      }
    }

    // 1c. Document-primary check BEFORE standalone table extraction so embedded tables stay in docx
    const isStreamingDocumentPrimary =
      !hasExplicitNonDocIntent &&
      (hasMemoHeaders ||
        (totalHeadingCount >= 1 && hasReportKeywords) ||
        (h2Count >= 2 && proseLinesOutsideTables.length >= 1) ||
        (boldHeadingCount >= 2 && proseLinesOutsideTables.length >= 1));
    if (isStreamingDocumentPrimary) {
      const { introText, source } = splitDocumentIntro(trimmed);
      const parsedDoc = parseDocxSpec(source);
      return {
        kind: 'docx',
        source,
        title: parsedDoc?.title || 'Word Document',
        introText,
      };
    }

    // 1d. Spreadsheet-primary table trigger ONLY when there is no surrounding document structure
    const streamTableLineIdx = findStreamingTableStart(lines);
    if (streamTableLineIdx >= 0) {
      const introLines = lines.slice(0, streamTableLineIdx).join('\n').trim();
      const tableSource = lines.slice(streamTableLineIdx).join('\n').trim();
      const headerLine = lines[streamTableLineIdx] || '';
      const introHasDocSections =
        /^#{1,2}\s+/m.test(introLines) && proseLinesOutsideTables.length >= 2;
      const headerLooksSpreadsheet =
        /\b(?:total|subtotal|sum|avg|average|revenue|budget|forecast|cost|profit|qty|quantity|amount|price|q[1-4]|month|year|sales|item|expense|metric|count|rate)\b/i.test(
          `${headerLine}\n${introLines}`
        );
      if (
        !introHasDocSections &&
        (headerLooksSpreadsheet || looksLikeNumericOrTotalsTable(tableSource))
      ) {
        const headingMatch = introLines.match(/^#{1,3}\s+(.+)$/m);
        const keepIntro = isConversationalLead(introLines) ? introLines : undefined;
        return {
          kind: 'xlsx',
          source: tableSource,
          title: headingMatch ? stripInlineMarkdown(headingMatch[1]) : 'Spreadsheet',
          introText: keepIntro,
        };
      }
    }

    return null;
  }

  // 2. Access / relational database schemas (SQL DDL or "Table: Name" schema outlines)
  const createTableCount = (trimmed.match(/CREATE\s+TABLE\b/gi) || []).length;
  if (createTableCount >= 1) {
    const sqlFences = Array.from(trimmed.matchAll(/```(?:sql|sqlite|access)?\s*\n([\s\S]*?)```/gi));
    const candidateSql =
      sqlFences.length > 0
        ? sqlFences.map((m) => m[1]).join('\n\n')
        : trimmed;
    const hasRelationalHints =
      createTableCount >= 2 ||
      promptIntent === 'access' ||
      /\b(?:FOREIGN\s+KEY|REFERENCES|INSERT\s+INTO|PRIMARY\s+KEY)\b/i.test(candidateSql);
    if (hasRelationalHints) {
      const parsedDb = parseAccessSpec(candidateSql);
      if (parsedDb && parsedDb.tables.length > 0) {
        const createIdx = sqlFences.length === 0 ? trimmed.search(/CREATE\s+TABLE\b/i) : -1;
        const intro = createIdx > 0 ? splitConversationalIntro(trimmed, createIdx).introText : undefined;
        return {
          kind: 'access',
          source: candidateSql,
          title: parsedDb.title,
          introText: intro,
        };
      }
    }
  } else {
    const plainDb = parsePlainTextSchemaTables(trimmed);
    if (plainDb) {
      return {
        kind: 'access',
        source: JSON.stringify(
          {
            title: plainDb.title,
            tables: plainDb.tables,
            relationships: plainDb.relationships,
          },
          null,
          2
        ),
        title: plainDb.title,
      };
    }
  }

  // Skip auto-converting runnable code messages (HTML/JS/Python/etc.) to DOCX/XLSX
  if (
    fenceLangs.some((l) =>
      ['html', 'htm', 'svg', 'css', 'js', 'javascript', 'ts', 'typescript', 'jsx', 'tsx', 'py', 'python'].includes(l)
    )
  ) {
    return null;
  }

  // 3. Whole-message DOCX classification FIRST — keeps headings, prose, lists, and embedded
  //    tables together inside ONE Word document artifact instead of splitting tables to Excel.
  const isDocIntentFinished = promptIntent === 'docx';
  const isFinishedDocumentPrimary =
    isDocIntentFinished ||
    (!hasExplicitNonDocIntent &&
      (hasMemoHeaders ||
        (totalHeadingCount >= 2 && (hasReportKeywords || hasListOrTable || proseLinesOutsideTables.length >= 2)) ||
        (tableStats.count === 1 &&
          (totalHeadingCount >= 1 || hasReportKeywords) &&
          (hasReportKeywords || proseLinesOutsideTables.length >= 2))));

  if (isFinishedDocumentPrimary) {
    const docSplit = splitDocumentIntro(trimmed);
    const parsedDoc = parseDocxSpec(docSplit.source);
    const hasEnoughSections = isDocIntentFinished
      ? Boolean(parsedDoc && (parsedDoc.sections.length >= 2 || (parsedDoc.title && parsedDoc.sections.length >= 1)))
      : Boolean(
          parsedDoc &&
            (parsedDoc.sections.length >= 2 ||
              (hasMemoHeaders && parsedDoc.sections.length >= 1))
        );
    if (parsedDoc && hasEnoughSections) {
      return {
        kind: 'docx',
        source: docSplit.source,
        title: parsedDoc.title || 'Word Document',
        introText: docSplit.introText,
      };
    }
  }

  // 4. Spreadsheet-primary XLSX classification:
  //    Only emit xlsx when the user asked for a spreadsheet/budget/sheet, OR when the
  //    response has multiple tables/CSV blocks (or a single standalone numeric table)
  //    without surrounding report/document prose.
  const tableSpan = tableStats.firstSpan;
  if (tableSpan) {
    const tableText = lines.slice(tableSpan.start, tableSpan.end).join('\n');
    const isStandaloneSpreadsheet =
      tableStats.count >= 2
        ? proseLinesOutsideTables.length <= 2
        : totalHeadingCount <= 1 &&
          proseLinesOutsideTables.length <= 1 &&
          !hasReportKeywords &&
          looksLikeNumericOrTotalsTable(tableText);

    if (promptIntent === 'xlsx' || isStandaloneSpreadsheet) {
      const introLines = lines.slice(0, tableSpan.start).join('\n').trim();
      const outroLines = lines.slice(tableSpan.end).join('\n').trim();
      const headingMatch = introLines.match(/^#{1,3}\s+(.+)$/m);
      const keepIntro =
        introLines && isConversationalLead(introLines) ? introLines : undefined;
      const sourceText =
        tableStats.count >= 2
          ? lines.slice(keepIntro ? tableSpan.start : 0).join('\n').trim()
          : tableText;
      return {
        kind: 'xlsx',
        source: sourceText,
        title: headingMatch ? stripInlineMarkdown(headingMatch[1]) : 'Spreadsheet',
        introText: keepIntro,
        outroText: tableStats.count >= 2 ? undefined : outroLines || undefined,
      };
    }
  }

  // Check raw CSV-style blocks (at least 3 consistent comma-separated lines without report prose)
  if (nonEmpty.length >= 3) {
    const csvCounts = nonEmpty.map((l) => (l.includes(',') ? parseCsvLine(l).length : 0));
    const firstCols = csvCounts[0];
    if (
      firstCols >= 3 &&
      csvCounts.every((c) => c === firstCols) &&
      (promptIntent === 'xlsx' || looksLikeNumericOrTotalsTable(nonEmpty.join('\n')))
    ) {
      return {
        kind: 'xlsx',
        source: nonEmpty.join('\n'),
        title: 'Spreadsheet',
      };
    }
  }

  return null;
}

/**
 * Pure single-source-of-truth classifier for any message (new, streaming, or previously saved).
 * Always re-computes the artifact type from the message content so stale `xlsx` tags never
 * misclassify prose/proposal documents that contain headings and an embedded table.
 */
export function detectArtifactType(
  content: string,
  opts: { promptHint?: string; isStreaming?: boolean; rawLang?: string } = {}
): ArtifactKind | null {
  const text = (content || '').trim();
  if (!text) return null;

  if (opts.rawLang) {
    const fencedKind = detectArtifactKind(opts.rawLang, text);
    if (fencedKind !== 'code') return fencedKind;
    return 'code';
  }
  if (!inferArtifactKindFromPrompt(opts.promptHint)) return null;

  const structured = detectStructuredMessageArtifact(text, {
    isStreaming: opts.isStreaming,
    promptHint: opts.promptHint,
  });
  if (structured) return structured.kind;

  // Check first fenced block if the message isn't a freeform structured artifact
  const firstFence = text.match(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)(?:```|$)/);
  if (firstFence) {
    return detectArtifactKind(firstFence[1], firstFence[2]);
  }

  if (isProseDocumentContent(text)) {
    return 'docx';
  }

  return null;
}
