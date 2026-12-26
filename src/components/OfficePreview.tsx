import { useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  FileText,
  Info,
  KeyRound,
  Link2,
  MessageSquare,
  Table2,
} from 'lucide-react';
import {
  colIndexToLetter,
  evaluateCell,
  parseInlineMarkdown,
  splitHtmlLineBreaks,
  stripInlineMarkdown,
  type AccessSpec,
  type DocxSpec,
  type PptxSpec,
  type XlsxCell,
  type XlsxSpec,
} from '../lib/officeArtifacts';

type InlineSurface = 'dark-slide' | 'light-slide' | 'theme';

function renderInlineMarkdown(
  raw: string,
  options: { surface?: InlineSurface; baseBold?: boolean } = {}
) {
  const { surface = 'theme', baseBold = false } = options;
  const runs = parseInlineMarkdown(raw);
  if (runs.length === 0) return null;

  const codeCls =
    surface === 'dark-slide'
      ? 'rounded bg-white/15 px-1 py-0.5 font-mono text-[0.9em] text-sky-200'
      : surface === 'light-slide'
        ? 'rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em] text-slate-900'
        : 'rounded border border-[var(--border)] bg-[var(--surface-2)] px-1 py-0.5 font-mono text-[0.9em] text-[var(--text)]';

  return runs.map((run, idx) => {
    let node: ReactNode = run.text;
    if (run.code) {
      node = <code className={codeCls}>{node}</code>;
    }
    if (run.italic) {
      node = <em className="italic">{node}</em>;
    }
    if (run.bold && !baseBold) {
      node = <strong className="font-semibold">{node}</strong>;
    }
    return <span key={idx}>{node}</span>;
  });
}

function renderCellMarkdown(raw: string, options: { baseBold?: boolean } = {}) {
  const lines = splitHtmlLineBreaks(raw);
  return lines.map((line, lineIdx) => (
    <span key={lineIdx}>
      {lineIdx > 0 && <br />}
      {renderInlineMarkdown(line, { surface: 'theme', baseBold: options.baseBold })}
    </span>
  ));
}

/* -------------------------------------------------------------------------- */
/*                               PPTX Viewer                                  */
/* -------------------------------------------------------------------------- */

export function PptxPreview({ spec }: { spec: PptxSpec }) {
  const [index, setIndex] = useState(0);
  const safeIdx = Math.min(Math.max(index, 0), Math.max(spec.slides.length - 1, 0));
  const slide = spec.slides[safeIdx];
  const accentHex = `#${(spec.themeColor || '2563EB').replace(/^#/, '').slice(0, 6) || '2563EB'}`;

  if (!slide) return null;
  const isTitleSlide = slide.layout === 'title' || (safeIdx === 0 && !slide.bullets && !slide.columns);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
      {/* Main slide stage */}
      <div className="kemio-scroll flex flex-1 flex-col items-center justify-center overflow-y-auto p-4 sm:p-6">
        <div className="w-full max-w-3xl">
          <div
            className={`relative aspect-video w-full overflow-hidden rounded-xl border border-[var(--border)] shadow-lg ${
              isTitleSlide ? 'bg-slate-950 text-white' : 'bg-white text-slate-900'
            }`}
          >
            {isTitleSlide ? (
              <div className="flex h-full flex-col justify-center px-8 py-8 sm:px-12">
                <div className="mb-4 h-1.5 w-16 rounded-full bg-blue-500" />
                <h2 className="font-display text-2xl font-bold tracking-tight sm:text-4xl">
                  {renderInlineMarkdown(slide.title, { surface: 'dark-slide', baseBold: true })}
                </h2>
                {(slide.subtitle || spec.subtitle) && (
                  <p className="mt-3 max-w-xl text-sm text-slate-300 sm:text-base">
                    {renderInlineMarkdown(slide.subtitle || spec.subtitle || '', {
                      surface: 'dark-slide',
                    })}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex h-full flex-col">
                <div className="h-2 w-full shrink-0" style={{ backgroundColor: accentHex }} />
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5 sm:px-9 sm:py-7">
                  <h3 className="font-display text-lg font-bold tracking-tight text-slate-900 sm:text-2xl">
                    {renderInlineMarkdown(slide.title, { surface: 'light-slide', baseBold: true })}
                  </h3>
                  {slide.subtitle && (
                    <p className="mt-1 text-xs text-slate-500 sm:text-sm">
                      {renderInlineMarkdown(slide.subtitle, { surface: 'light-slide' })}
                    </p>
                  )}

                  {slide.columns ? (
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6">
                      {slide.columns.map((colItems, cIdx) => (
                        <ul key={cIdx} className="list-disc space-y-2 pl-5 text-xs text-slate-700 sm:text-sm">
                          {colItems.map((item, i) => (
                            <li key={i}>
                              {renderInlineMarkdown(item, { surface: 'light-slide' })}
                            </li>
                          ))}
                        </ul>
                      ))}
                    </div>
                  ) : slide.bullets && slide.bullets.length > 0 ? (
                    <ul className="mt-4 list-disc space-y-2.5 pl-5 text-xs leading-relaxed text-slate-700 sm:text-sm">
                      {slide.bullets.map((b, i) => (
                        <li key={i}>{renderInlineMarkdown(b, { surface: 'light-slide' })}</li>
                      ))}
                    </ul>
                  ) : slide.body ? (
                    <p className="mt-4 whitespace-pre-wrap text-xs leading-relaxed text-slate-700 sm:text-sm">
                      {renderInlineMarkdown(slide.body, { surface: 'light-slide' })}
                    </p>
                  ) : null}

                  <div className="mt-auto pt-4 text-right text-[11px] font-medium text-slate-400">
                    {safeIdx + 1} / {spec.slides.length}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Prev / Next Controls */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              disabled={safeIdx === 0}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>

            <span className="text-xs font-medium tabular-nums text-[var(--muted)]">
              Slide {safeIdx + 1} of {spec.slides.length}
            </span>

            <button
              type="button"
              onClick={() => setIndex((i) => Math.min(spec.slides.length - 1, i + 1))}
              disabled={safeIdx >= spec.slides.length - 1}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-2)] disabled:opacity-40"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Thumbnail strip */}
      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
        <div className="kemio-scroll flex gap-2 overflow-x-auto pb-0.5">
          {spec.slides.map((s, idx) => {
            const active = idx === safeIdx;
            const thumbTitle = idx === 0 && !s.bullets && !s.columns;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => setIndex(idx)}
                className={`group flex h-14 w-24 shrink-0 flex-col justify-between overflow-hidden rounded-lg border p-1.5 text-left transition-colors ${
                  active
                    ? 'border-[var(--accent-icon)] ring-2 ring-[var(--accent-icon)]/30'
                    : 'border-[var(--border)] hover:border-[var(--incognito)]'
                } ${thumbTitle ? 'bg-slate-950 text-white' : 'bg-white text-slate-900'}`}
              >
                <span className="line-clamp-2 text-[9px] font-semibold leading-tight">
                  {stripInlineMarkdown(s.title)}
                </span>
                <span className={`text-[8px] ${thumbTitle ? 'text-slate-400' : 'text-slate-500'}`}>
                  {idx + 1}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Speaker Notes */}
      {slide.notes && (
        <div className="shrink-0 border-t border-[var(--border)] bg-[var(--sidebar)] px-4 py-2.5">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted)]">
            <MessageSquare className="h-3 w-3" />
            <span>Speaker notes</span>
          </div>
          <p className="max-h-24 overflow-y-auto text-xs leading-relaxed text-[var(--text)]">
            {renderInlineMarkdown(slide.notes, { surface: 'theme' })}
          </p>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               DOCX Viewer                                  */
/* -------------------------------------------------------------------------- */

export function DocxPreview({ spec }: { spec: DocxSpec }) {
  return (
    <div className="kemio-scroll flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
      <article className="mx-auto max-w-2xl rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-7 shadow-sm sm:px-9 sm:py-8">
        <header className="mb-6 border-b border-[var(--border)] pb-4">
          <div className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]">
            <FileText className="h-3.5 w-3.5" />
            <span>Document Preview</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
            {renderInlineMarkdown(spec.title, { surface: 'theme', baseBold: true })}
          </h1>
          {spec.subtitle && (
            <p className="mt-1.5 text-sm text-[var(--muted)]">
              {renderInlineMarkdown(spec.subtitle, { surface: 'theme' })}
            </p>
          )}
          {(spec.author || spec.date) && (
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-[var(--dim)]">
              {spec.author && <span>By {stripInlineMarkdown(spec.author)}</span>}
              {spec.date && <span>{stripInlineMarkdown(spec.date)}</span>}
            </div>
          )}
        </header>

        <div className="space-y-4 text-sm leading-relaxed text-[var(--text)]">
          {spec.sections.map((block, idx) => {
            if (block.type === 'heading') {
              const cls =
                block.level === 1
                  ? 'pt-2 font-display text-xl font-bold text-[var(--text)]'
                  : block.level === 2
                    ? 'pt-2 font-display text-lg font-semibold text-[var(--text)]'
                    : 'pt-1 font-display text-base font-semibold text-[var(--text)]';
              return (
                <h2 key={idx} className={cls}>
                  {renderInlineMarkdown(block.text, { surface: 'theme', baseBold: true })}
                </h2>
              );
            }

            if (block.type === 'paragraph') {
              return <p key={idx}>{renderInlineMarkdown(block.text, { surface: 'theme' })}</p>;
            }

            if (block.type === 'bullets') {
              return (
                <ul key={idx} className="list-disc space-y-1.5 pl-5">
                  {block.items.map((item, i) => (
                    <li key={i}>{renderInlineMarkdown(item, { surface: 'theme' })}</li>
                  ))}
                </ul>
              );
            }

            if (block.type === 'callout') {
              const isWarn = block.tone === 'warning';
              const isSuccess = block.tone === 'success';
              const Icon = isWarn ? AlertTriangle : isSuccess ? CheckCircle2 : Info;
              const styleCls = isWarn
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                : isSuccess
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : 'border-blue-500/40 bg-blue-500/10 text-blue-900 dark:text-blue-200';
              return (
                <div
                  key={idx}
                  className={`flex items-start gap-2.5 rounded-lg border-l-4 px-3.5 py-3 text-xs leading-relaxed sm:text-[13px] ${styleCls}`}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    {block.title && (
                      <strong className="font-semibold">
                        {stripInlineMarkdown(block.title)}:{' '}
                      </strong>
                    )}
                    <span>{renderInlineMarkdown(block.text, { surface: 'theme' })}</span>
                  </div>
                </div>
              );
            }

            if (block.type === 'table') {
              return (
                <div key={idx} className="overflow-x-auto rounded-lg border border-[var(--border)]">
                  <table className="w-full border-collapse text-left text-xs">
                    {block.headers.length > 0 && (
                      <thead className="bg-[var(--surface-2)] text-[var(--text)]">
                        <tr>
                          {block.headers.map((h, hIdx) => (
                            <th
                              key={hIdx}
                              className="border-b border-[var(--border)] px-3 py-2 align-top font-semibold whitespace-nowrap"
                            >
                              {renderCellMarkdown(h, { baseBold: true })}
                            </th>
                          ))}
                        </tr>
                      </thead>
                    )}
                    <tbody className="divide-y divide-[var(--border)]">
                      {block.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-[var(--surface-2)]/50">
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="px-3 py-2 align-top text-[var(--text)]">
                              {renderCellMarkdown(cell)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }

            return null;
          })}
        </div>
      </article>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               XLSX Viewer                                  */
/* -------------------------------------------------------------------------- */

function formatDisplayCell(val: XlsxCell): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    return Number.isInteger(val) ? val.toLocaleString() : val.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  const str = String(val);
  return str.startsWith('=') ? str : stripInlineMarkdown(str);
}

export function XlsxPreview({ spec }: { spec: XlsxSpec }) {
  const [sheetIdx, setSheetIdx] = useState(0);
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number } | null>(null);

  const safeIdx = Math.min(Math.max(sheetIdx, 0), Math.max(spec.sheets.length - 1, 0));
  const sheet = spec.sheets[safeIdx];

  const evaluatedRows = useMemo(() => {
    if (!sheet) return [];
    return sheet.rows.map((row) => row.map((cell) => evaluateCell(sheet, cell)));
  }, [sheet]);

  const columnTotals = useMemo(() => {
    if (!sheet) return [];
    return sheet.columns.map((_, cIdx) => {
      let sum = 0;
      let count = 0;
      for (const row of evaluatedRows) {
        const v = row[cIdx];
        if (typeof v === 'number' && Number.isFinite(v)) {
          sum += v;
          count += 1;
        }
      }
      return count >= 2 ? Math.round(sum * 100) / 100 : null;
    });
  }, [evaluatedRows, sheet]);

  if (!sheet) return null;
  const hasAnyTotal = columnTotals.some((t) => t !== null);

  const rawSelected = selectedCell ? sheet.rows[selectedCell.r]?.[selectedCell.c] : null;
  const evalSelected = selectedCell ? evaluatedRows[selectedCell.r]?.[selectedCell.c] : null;
  const selectedRef = selectedCell
    ? `${colIndexToLetter(selectedCell.c)}${selectedCell.r + 2}`
    : 'A1';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
      {/* Formula bar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--sidebar)] px-3 py-1.5 text-xs font-mono">
        <span className="min-w-[44px] rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-center text-[11px] font-semibold text-[var(--muted)]">
          {selectedRef}
        </span>
        <span className="text-[var(--dim)]">fx</span>
        <span className="min-w-0 flex-1 truncate text-[var(--text)]">
          {selectedCell
            ? typeof rawSelected === 'string' && rawSelected.startsWith('=')
              ? `${rawSelected}  →  ${formatDisplayCell(evalSelected)}`
              : formatDisplayCell(rawSelected)
            : 'Click any cell to inspect its value or formula'}
        </span>
      </div>

      {/* Interactive Grid */}
      <div className="kemio-scroll flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-[var(--surface)]">
            <tr>
              <th className="w-10 border-b border-r border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-center font-mono text-[10px] text-[var(--dim)]">
                #
              </th>
              {sheet.columns.map((_, cIdx) => (
                <th
                  key={`letter-${cIdx}`}
                  className="border-b border-r border-[var(--border)] bg-[var(--surface-2)] px-3 py-1 text-center font-mono text-[10px] font-semibold text-[var(--muted)]"
                >
                  {colIndexToLetter(cIdx)}
                </th>
              ))}
            </tr>
            <tr>
              <th className="border-b border-r border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-center font-mono text-[10px] text-[var(--dim)]">
                1
              </th>
              {sheet.columns.map((col, cIdx) => (
                <th
                  key={`col-${cIdx}`}
                  className="border-b border-r border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-semibold whitespace-nowrap text-[var(--text)]"
                >
                  {stripInlineMarkdown(col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-[var(--surface-2)]/40">
                <td className="border-b border-r border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-center font-mono text-[10px] text-[var(--dim)]">
                  {rIdx + 2}
                </td>
                {sheet.columns.map((_, cIdx) => {
                  const raw = row[cIdx] ?? null;
                  const evaluated = evaluatedRows[rIdx]?.[cIdx] ?? null;
                  const isFormula = typeof raw === 'string' && raw.startsWith('=');
                  const isSelected = selectedCell?.r === rIdx && selectedCell?.c === cIdx;
                  const isNumeric = typeof evaluated === 'number';
                  return (
                    <td
                      key={cIdx}
                      onClick={() => setSelectedCell({ r: rIdx, c: cIdx })}
                      className={`cursor-pointer border-b border-r border-[var(--border)] px-3 py-1.5 whitespace-nowrap ${
                        isNumeric ? 'text-right tabular-nums' : 'text-left'
                      } ${
                        isSelected
                          ? 'bg-[var(--accent-icon)]/15 ring-1 ring-inset ring-[var(--accent-icon)]'
                          : ''
                      } ${isFormula ? 'font-medium text-emerald-700 dark:text-emerald-300' : 'text-[var(--text)]'}`}
                      title={isFormula ? `Formula: ${raw}` : undefined}
                    >
                      {formatDisplayCell(evaluated)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          {hasAnyTotal && (
            <tfoot className="sticky bottom-0 bg-[var(--surface-2)] font-semibold">
              <tr>
                <td className="border-t border-r border-[var(--border)] px-2 py-2 text-center text-[10px] text-[var(--muted)]">
                  Σ
                </td>
                {columnTotals.map((total, cIdx) => (
                  <td
                    key={cIdx}
                    className={`border-t border-r border-[var(--border)] px-3 py-2 text-xs whitespace-nowrap ${
                      total !== null ? 'text-right tabular-nums text-[var(--text)]' : 'text-[var(--dim)]'
                    }`}
                  >
                    {total !== null ? total.toLocaleString(undefined, { maximumFractionDigits: 2 }) : cIdx === 0 ? 'Totals' : ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Sheet switcher tabs */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <div className="kemio-scroll flex items-center gap-1 overflow-x-auto">
          {spec.sheets.map((s, idx) => (
            <button
              key={`${s.name}-${idx}`}
              type="button"
              onClick={() => {
                setSheetIdx(idx);
                setSelectedCell(null);
              }}
              className={`inline-flex min-h-[28px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                idx === safeIdx
                  ? 'border-[var(--accent-icon)]/50 bg-[var(--surface-2)] text-[var(--text)]'
                  : 'border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)]/60 hover:text-[var(--text)]'
              }`}
            >
              <Table2 className="h-3 w-3 shrink-0" />
              <span>{stripInlineMarkdown(s.name)}</span>
            </button>
          ))}
        </div>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--dim)]">
          {sheet.rows.length} rows × {sheet.columns.length} cols
        </span>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              Access Viewer                                 */
/* -------------------------------------------------------------------------- */

function parseFallbackTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/\|\|+/g, '|')
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isFallbackDividerRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || (!trimmed.includes('|') && !trimmed.includes('-'))) return false;
  const cells = parseFallbackTableRow(trimmed);
  return cells.length >= 2 && cells.every((c) => /^:?[-=]{2,}:?$/.test(c));
}

export function AccessFallbackPreview({
  source,
  isStreaming = false,
  onOpenSource,
}: {
  source: string;
  isStreaming?: boolean;
  onOpenSource: () => void;
}) {
  const blocks = useMemo(() => {
    const out: Array<
      | { type: 'heading'; level: 1 | 2 | 3; text: string }
      | { type: 'paragraph'; text: string }
      | { type: 'bullets'; items: string[] }
      | { type: 'code'; lang?: string; value: string }
      | { type: 'table'; headers: string[]; rows: string[][] }
    > = [];

    const segments: Array<{ kind: 'text' | 'code'; value: string; lang?: string }> = [];
    const fenceRe = /```([a-zA-Z0-9_+-]*)\r?\n?([\s\S]*?)```/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = fenceRe.exec(source)) !== null) {
      if (match.index > lastIdx) {
        segments.push({ kind: 'text', value: source.slice(lastIdx, match.index) });
      }
      segments.push({ kind: 'code', lang: match[1] || undefined, value: match[2].replace(/\n$/, '') });
      lastIdx = fenceRe.lastIndex;
    }
    const tail = source.slice(lastIdx);
    if (tail) {
      const openMatch = tail.match(/```([a-zA-Z0-9_+-]*)(?:\r?\n|$)([\s\S]*)$/);
      if (openMatch && openMatch.index !== undefined) {
        if (openMatch.index > 0) {
          segments.push({ kind: 'text', value: tail.slice(0, openMatch.index) });
        }
        segments.push({
          kind: 'code',
          lang: openMatch[1] || undefined,
          value: (openMatch[2] || '').replace(/\n$/, ''),
        });
      } else {
        segments.push({ kind: 'text', value: tail });
      }
    }

    for (const seg of segments) {
      if (seg.kind === 'code') {
        if (seg.value.trim()) {
          out.push({ type: 'code', lang: seg.lang, value: seg.value });
        }
        continue;
      }
      const lines = seg.value.split(/\r?\n/);
      let i = 0;
      while (i < lines.length) {
        const line = lines[i].trim();
        if (!line) {
          i += 1;
          continue;
        }
        const h = line.match(/^(#{1,3})\s+(.+)$/);
        if (h) {
          out.push({ type: 'heading', level: h[1].length as 1 | 2 | 3, text: h[2].trim() });
          i += 1;
          continue;
        }
        const tblLabel = line.match(/^(?:\*{0,2})(Table(?:\s+\d+)?\s*:\s*.+?)(?:\*{0,2})$/i);
        if (tblLabel) {
          out.push({ type: 'heading', level: 2, text: tblLabel[1].trim() });
          i += 1;
          continue;
        }
        const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : '';
        const hasDivider = line.includes('|') && isFallbackDividerRow(nextLine);
        const loosePipes = !hasDivider && (line.match(/\|/g) || []).length >= 2 && (nextLine.match(/\|/g) || []).length >= 2;
        if (hasDivider || loosePipes) {
          const headers = parseFallbackTableRow(line);
          const rows: string[][] = [];
          let r = hasDivider ? i + 2 : i + 1;
          while (r < lines.length) {
            const cur = lines[r].trim();
            if (!cur || /^#{1,6}\s/.test(cur)) break;
            if (isFallbackDividerRow(cur)) {
              r += 1;
              continue;
            }
            if (cur.includes('|')) {
              const parsed = parseFallbackTableRow(cur);
              if (
                parsed.length === 1 &&
                rows.length > 0 &&
                (cur.startsWith('|') || cur.endsWith('|'))
              ) {
                const prev = rows[rows.length - 1];
                prev[prev.length - 1] = `${prev[prev.length - 1]} ${parsed[0]}`.trim();
              } else {
                rows.push(parsed);
              }
              r += 1;
              continue;
            }
            if (rows.length > 0 && !/^[-*+•]\s/.test(cur)) {
              const prev = rows[rows.length - 1];
              prev[prev.length - 1] = `${prev[prev.length - 1]} ${cur}`.trim();
              r += 1;
              continue;
            }
            break;
          }
          out.push({ type: 'table', headers, rows });
          i = r;
          continue;
        }
        if (/^[-*+•]\s+/.test(line)) {
          const items: string[] = [];
          while (i < lines.length && /^[-*+•]\s+/.test(lines[i].trim())) {
            items.push(lines[i].trim().replace(/^[-*+•]\s+/, ''));
            i += 1;
          }
          out.push({ type: 'bullets', items });
          continue;
        }
        const pLines: string[] = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^#{1,3}\s+/.test(lines[i].trim()) &&
          !/^[-*+•]\s+/.test(lines[i].trim()) &&
          !(lines[i].trim().includes('|') && i + 1 < lines.length && isFallbackDividerRow(lines[i + 1].trim()))
        ) {
          pLines.push(lines[i].trim());
          i += 1;
        }
        if (pLines.length > 0) {
          out.push({ type: 'paragraph', text: pLines.join(' ') });
        }
      }
    }

    return out;
  }, [source]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--muted)]">
          <Database className="h-3.5 w-3.5 text-[var(--accent-icon)]" />
          <span>{isStreaming ? 'Streaming schema outline…' : 'Schema & Notes Preview'}</span>
        </span>
        <button
          type="button"
          onClick={onOpenSource}
          className="inline-flex min-h-[28px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--sidebar)] px-2.5 text-[11px] font-medium text-[var(--text)] transition-colors hover:border-[var(--incognito)] hover:bg-[var(--surface-2)]"
        >
          <span>Open source</span>
        </button>
      </div>

      <div className="kemio-scroll flex-1 overflow-y-auto p-4 sm:p-6">
        <article className="mx-auto max-w-2xl space-y-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-sm leading-relaxed text-[var(--text)] sm:px-7">
          {blocks.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">
              {isStreaming ? 'Waiting for schema details…' : 'No database schema content yet.'}
            </p>
          ) : (
            blocks.map((block, idx) => {
              if (block.type === 'heading') {
                const cls =
                  block.level === 1
                    ? 'pt-1 font-display text-xl font-bold text-[var(--text)]'
                    : block.level === 2
                      ? 'pt-2 font-display text-base font-semibold text-[var(--text)]'
                      : 'pt-1 font-display text-sm font-semibold text-[var(--text)]';
                return (
                  <h3 key={idx} className={cls}>
                    {renderInlineMarkdown(block.text, { surface: 'theme', baseBold: true })}
                  </h3>
                );
              }
              if (block.type === 'paragraph') {
                return <p key={idx}>{renderInlineMarkdown(block.text, { surface: 'theme' })}</p>;
              }
              if (block.type === 'bullets') {
                return (
                  <ul key={idx} className="list-disc space-y-1 pl-5">
                    {block.items.map((item, i) => (
                      <li key={i}>{renderInlineMarkdown(item, { surface: 'theme' })}</li>
                    ))}
                  </ul>
                );
              }
              if (block.type === 'code') {
                return (
                  <pre
                    key={idx}
                    className="kemio-scroll-dark overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--code-bg)] p-3 font-mono text-xs leading-relaxed text-[var(--code-text)]"
                  >
                    <code>{block.value}</code>
                  </pre>
                );
              }
              if (block.type === 'table') {
                return (
                  <div key={idx} className="overflow-x-auto rounded-lg border border-[var(--border)]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="bg-[var(--surface-2)]">
                        <tr>
                          {block.headers.map((h, hIdx) => (
                            <th
                              key={hIdx}
                              className="border-b border-[var(--border)] px-3 py-2 align-top font-semibold whitespace-nowrap"
                            >
                              {renderCellMarkdown(h, { baseBold: true })}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {block.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-[var(--surface-2)]/40">
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-3 py-2 align-top text-[var(--text)]">
                                {renderCellMarkdown(cell)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }
              return null;
            })
          )}
        </article>
      </div>
    </div>
  );
}

export function AccessPreview({ spec }: { spec: AccessSpec }) {
  const [tableIdx, setTableIdx] = useState(0);
  const [view, setView] = useState<'rows' | 'schema' | 'relationships'>(
    spec.tables[0]?.rows.length ? 'rows' : 'schema'
  );

  const safeIdx = Math.min(Math.max(tableIdx, 0), Math.max(spec.tables.length - 1, 0));
  const table = spec.tables[safeIdx];
  if (!table) return null;

  const tableFkColumns = new Set(
    spec.relationships
      .filter((r) => r.fromTable.toLowerCase() === table.name.toLowerCase())
      .map((r) => r.fromColumn.toLowerCase())
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
      {/* Table switcher & view tabs */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <div className="kemio-scroll flex items-center gap-1 overflow-x-auto">
          {spec.tables.map((t, idx) => (
            <button
              key={t.name}
              type="button"
              onClick={() => setTableIdx(idx)}
              className={`inline-flex min-h-[28px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                idx === safeIdx
                  ? 'border-[var(--accent-icon)]/50 bg-[var(--surface-2)] text-[var(--text)]'
                  : 'border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)]/60 hover:text-[var(--text)]'
              }`}
            >
              <Database className="h-3 w-3 shrink-0" />
              <span>{t.name}</span>
              <span className="text-[10px] text-[var(--dim)] tabular-nums">({t.rows.length})</span>
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center rounded-lg border border-[var(--border)] bg-[var(--sidebar)] p-0.5">
          {(['rows', 'schema', 'relationships'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setView(tab)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium capitalize transition-colors whitespace-nowrap ${
                view === tab
                  ? 'bg-[var(--surface-2)] text-[var(--text)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              {tab === 'relationships' ? `Relations (${spec.relationships.length})` : tab}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="kemio-scroll flex-1 overflow-auto p-3 sm:p-4">
        {table.description && (
          <div className="mb-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--muted)]">
            <strong className="font-semibold text-[var(--text)]">Purpose: </strong>
            {renderInlineMarkdown(table.description, { surface: 'theme' })}
          </div>
        )}

        {view === 'rows' && (
          <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            {table.rows.length === 0 ? (
              <p className="p-4 text-xs text-[var(--muted)]">
                No sample rows defined for <strong>{table.name}</strong>. Switch to{' '}
                <strong>Schema</strong> to inspect columns and types.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-[var(--surface-2)]">
                  <tr>
                    {table.columns.map((col) => (
                      <th
                        key={col.name}
                        className="border-b border-r border-[var(--border)] px-3 py-2 font-semibold whitespace-nowrap text-[var(--text)] last:border-r-0"
                      >
                        <span className="inline-flex items-center gap-1">
                          {col.primaryKey && (
                            <KeyRound className="h-3 w-3 text-amber-500" aria-label="Primary key" />
                          )}
                          {tableFkColumns.has(col.name.toLowerCase()) && (
                            <Link2 className="h-3 w-3 text-blue-500" aria-label="Foreign key" />
                          )}
                          <span>{col.name}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {table.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[var(--surface-2)]/40">
                      {table.columns.map((col, cIdx) => (
                        <td
                          key={col.name}
                          className="border-r border-[var(--border)] px-3 py-1.5 align-top text-[var(--text)] last:border-r-0"
                        >
                          {row[cIdx] !== null && row[cIdx] !== undefined
                            ? renderCellMarkdown(formatDisplayCell(row[cIdx]))
                            : ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {view === 'schema' && (
          <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-[var(--surface-2)]">
                <tr>
                  <th className="border-b border-[var(--border)] px-3 py-2 font-semibold">Column</th>
                  <th className="border-b border-[var(--border)] px-3 py-2 font-semibold">Type</th>
                  <th className="border-b border-[var(--border)] px-3 py-2 font-semibold">Key / Rules</th>
                  <th className="border-b border-[var(--border)] px-3 py-2 font-semibold">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {table.columns.map((col) => {
                  const isFk = tableFkColumns.has(col.name.toLowerCase());
                  return (
                    <tr key={col.name}>
                      <td className="px-3 py-2 align-top font-mono font-medium text-[var(--text)]">
                        {col.name}
                      </td>
                      <td className="px-3 py-2 align-top font-mono text-[var(--muted)]">{col.type}</td>
                      <td className="px-3 py-2 align-top">
                        <div className="flex flex-wrap gap-1">
                          {col.primaryKey && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              PK
                            </span>
                          )}
                          {isFk && (
                            <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                              FK
                            </span>
                          )}
                          {col.required && (
                            <span className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                              NOT NULL
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 align-top text-[var(--muted)]">
                        {col.description
                          ? renderCellMarkdown(col.description)
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {view === 'relationships' && (
          <div className="space-y-2.5">
            {spec.relationships.length === 0 ? (
              <p className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs text-[var(--muted)]">
                No foreign-key relationships declared for this database.
              </p>
            ) : (
              spec.relationships.map((rel, idx) => (
                <div
                  key={idx}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    <span className="rounded bg-[var(--surface-2)] px-2 py-0.5 font-semibold text-[var(--text)]">
                      {rel.fromTable}.{rel.fromColumn}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--muted)]" />
                    <span className="rounded bg-[var(--surface-2)] px-2 py-0.5 font-semibold text-[var(--text)]">
                      {rel.toTable}.{rel.toColumn}
                    </span>
                  </div>
                  <span className="rounded border border-[var(--border)] bg-[var(--sidebar)] px-2 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                    {rel.type || '1:N'}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
