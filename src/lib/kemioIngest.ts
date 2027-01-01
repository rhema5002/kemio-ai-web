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

export interface IngestResult {
  manifest: Array<{ file: string; bytes?: number; entries?: string[]; total_entries?: number }>;
  warnings: string[];
  context_text?: string;
  context_b64?: string;
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi']);

export function partitionFiles(files: File[]) {
  const images: File[] = [];
  const videos: File[] = [];
  const documents: File[] = [];

  for (const file of files) {
    const lower = file.name.toLowerCase();
    const dot = lower.lastIndexOf('.');
    const ext = dot >= 0 ? lower.slice(dot) : '';

    if (file.type.startsWith('image/') || IMAGE_EXTS.has(ext)) {
      images.push(file);
    } else if (file.type.startsWith('video/') || VIDEO_EXTS.has(ext)) {
      videos.push(file);
    } else {
      documents.push(file);
    }
  }

  return { images, videos, documents };
}

export async function ingestFiles(
  routerBaseUrl: string,
  files: File[],
  signal?: AbortSignal,
): Promise<IngestResult> {
  if (!files.length) {
    return { manifest: [], warnings: [], context_text: '' };
  }

  const form = new FormData();
  for (const file of files) {
    form.append('files', file, file.name);
  }

  const resp = await fetch(`${routerBaseUrl.replace(/\/+$/, '')}/ingest/files`, {
    method: 'POST',
    body: form,
    signal,
  });

  if (!resp.ok) {
    const detail = await resp.text().catch(() => resp.statusText);
    throw new Error(`File ingest failed (${resp.status}): ${detail}`);
  }

  return (await resp.json()) as IngestResult;
}

export function buildPromptWithContext(userMessage: string, contextText: string): string {
  const cleanContext = contextText.trim();
  const cleanMessage = userMessage.trim();
  if (!cleanContext) return cleanMessage;

  return [
    'Attached file contents (extracted for reference; note any truncation or unsupported files):',
    cleanContext,
    cleanMessage ? `User question:\n${cleanMessage}` : 'Summarize and analyze the attached files.',
  ].join('\n\n');
}
