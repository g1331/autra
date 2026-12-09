import type { Language, MessageParams } from '../../i18n';
import type { UpdateProgressEvent, UpdateProgressPhase } from '../../ipc/types';

export const RELEASES_PAGE_URL = 'https://github.com/g1331/autra/releases';
export const UPDATE_PROGRESS_EVENT = 'autra://update-progress';

const VALID_PHASES = new Set<UpdateProgressPhase>([
  'checking',
  'downloading',
  'verifyingAndInstalling',
  'restarting',
  'failed',
]);

export type Translator = (key: string, params?: MessageParams) => string;

export type ReleaseNoteInlineSegment =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; text: string };

export type ReleaseNoteBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'paragraph'; lines: string[] };

export function isUpdateProgressEvent(value: unknown): value is UpdateProgressEvent {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.phase !== 'string' || !VALID_PHASES.has(record.phase as UpdateProgressPhase)) {
    return false;
  }
  if (
    typeof record.downloadedBytes !== 'number' ||
    !Number.isFinite(record.downloadedBytes) ||
    record.downloadedBytes < 0
  ) {
    return false;
  }
  if (
    record.totalBytes !== null &&
    record.totalBytes !== undefined &&
    (typeof record.totalBytes !== 'number' ||
      !Number.isFinite(record.totalBytes) ||
      record.totalBytes < 0)
  ) {
    return false;
  }
  if (
    record.bytesPerSecond !== null &&
    record.bytesPerSecond !== undefined &&
    (typeof record.bytesPerSecond !== 'number' ||
      !Number.isFinite(record.bytesPerSecond) ||
      record.bytesPerSecond < 0)
  ) {
    return false;
  }
  if (
    record.version !== null &&
    record.version !== undefined &&
    typeof record.version !== 'string'
  ) {
    return false;
  }
  if (record.error !== null && record.error !== undefined && typeof record.error !== 'string') {
    return false;
  }
  return true;
}

export function formatBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < 1024) return `${Math.round(safe)} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatBytesPerSecond(bytesPerSecond: number | null | undefined): string | null {
  if (bytesPerSecond == null || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return null;
  }
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function computeProgressPercent(
  downloadedBytes: number,
  totalBytes: number | null | undefined,
): number | null {
  if (totalBytes == null || !Number.isFinite(totalBytes) || totalBytes <= 0) return null;
  const safeDownloaded =
    Number.isFinite(downloadedBytes) && downloadedBytes > 0 ? downloadedBytes : 0;
  return Math.min(100, Math.max(0, Math.round((safeDownloaded / totalBytes) * 100)));
}

export function estimateRemainingSeconds(
  downloadedBytes: number,
  totalBytes: number | null | undefined,
  bytesPerSecond: number | null | undefined,
): number | null {
  if (
    totalBytes == null ||
    !Number.isFinite(totalBytes) ||
    totalBytes <= 0 ||
    bytesPerSecond == null ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond <= 0
  ) {
    return null;
  }
  const safeDownloaded =
    Number.isFinite(downloadedBytes) && downloadedBytes > 0 ? downloadedBytes : 0;
  const remaining = totalBytes - safeDownloaded;
  if (remaining <= 0) return null;
  return Math.max(1, Math.ceil(remaining / bytesPerSecond));
}

export function formatRemainingDuration(seconds: number, t: Translator): string {
  const safe = Math.max(1, Math.round(seconds));
  if (safe < 60) {
    return t('shell.settings.updateEtaSeconds', { seconds: safe });
  }
  if (safe < 3600) {
    const minutes = Math.floor(safe / 60);
    const remSeconds = safe % 60;
    if (remSeconds === 0) {
      return t('shell.settings.updateEtaMinutes', { minutes });
    }
    return t('shell.settings.updateEtaMinutesSeconds', { minutes, seconds: remSeconds });
  }
  const hours = Math.floor(safe / 3600);
  const minutes = Math.ceil((safe % 3600) / 60);
  return t('shell.settings.updateEtaHoursMinutes', { hours, minutes });
}

export function updatePhaseLabelKey(phase: UpdateProgressPhase): string {
  switch (phase) {
    case 'checking':
      return 'shell.settings.updatePhaseChecking';
    case 'downloading':
      return 'shell.settings.updatePhaseDownloading';
    case 'verifyingAndInstalling':
      return 'shell.settings.updatePhaseVerifying';
    case 'restarting':
      return 'shell.settings.updatePhaseRestarting';
    case 'failed':
      return 'shell.settings.updatePhaseChecking';
  }
}

export function formatUpdateTelemetry(progress: UpdateProgressEvent, t: Translator): string | null {
  if (progress.phase === 'downloading') {
    const parts: string[] = [];
    const percent = computeProgressPercent(progress.downloadedBytes, progress.totalBytes);
    if (progress.totalBytes != null && progress.totalBytes > 0 && percent !== null) {
      parts.push(
        `${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)} (${percent}%)`,
      );
    } else if (progress.downloadedBytes > 0) {
      parts.push(formatBytes(progress.downloadedBytes));
    }
    const speed = formatBytesPerSecond(progress.bytesPerSecond);
    if (speed) parts.push(speed);
    const eta = estimateRemainingSeconds(
      progress.downloadedBytes,
      progress.totalBytes,
      progress.bytesPerSecond,
    );
    if (eta !== null) parts.push(formatRemainingDuration(eta, t));
    return parts.length > 0 ? parts.join(' · ') : null;
  }
  if (progress.phase === 'verifyingAndInstalling' || progress.phase === 'restarting') {
    if (progress.downloadedBytes > 0) {
      return progress.version
        ? `${progress.version} · ${formatBytes(progress.downloadedBytes)}`
        : formatBytes(progress.downloadedBytes);
    }
    return progress.version ?? null;
  }
  return progress.version ?? null;
}

function normalizeRustOffsetDateTime(raw: string): string {
  // Rust `time::OffsetDateTime::Display` emits single-digit hours for 0..9, e.g.
  // `2026-12-09 0:25:00.0 +00:00:00`, as well as two-digit hours `14:25:00.0`.
  const match = raw.match(
    /^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2}:\d{2}(?:\.\d+)?)\s+([+-]\d{2}:\d{2})(?::\d{2})?$/,
  );
  if (!match) return raw;
  const [, datePart, hourPart, restTimePart, offsetPart] = match;
  return `${datePart}T${hourPart.padStart(2, '0')}:${restTimePart}${offsetPart}`;
}

export function formatReleaseDate(
  pubDate: string | null | undefined,
  language: Language,
): string | null {
  const trimmed = pubDate?.trim();
  if (!trimmed) return null;
  const normalized = normalizeRustOffsetDateTime(trimmed);
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed;
  }
  try {
    return new Intl.DateTimeFormat(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(parsed);
  } catch {
    return trimmed;
  }
}

export function parseReleaseNotes(notes: string): ReleaseNoteBlock[] {
  const normalized = notes.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: ReleaseNoteBlock[] = [];
  let paragraph: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ kind: 'paragraph', lines: paragraph });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ kind: 'list', items: listItems });
      listItems = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      continue;
    }
    const listMatch = rawLine.match(/^\s*[-*+]\s+(.+)$/);
    if (listMatch) {
      flushParagraph();
      listItems.push(listMatch[1].trim());
      continue;
    }
    flushList();
    paragraph.push(trimmed);
  }
  flushParagraph();
  flushList();
  return blocks;
}

export function parseInlineSegments(text: string): ReleaseNoteInlineSegment[] {
  const segments: ReleaseNoteInlineSegment[] = [];
  let index = 0;
  let buffer = '';

  const flushText = () => {
    if (buffer.length > 0) {
      segments.push({ kind: 'text', text: buffer });
      buffer = '';
    }
  };

  while (index < text.length) {
    if (text[index] === '`') {
      const end = text.indexOf('`', index + 1);
      if (end > index + 1) {
        flushText();
        segments.push({ kind: 'code', text: text.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }
    if (text[index] === '*' && text[index + 1] === '*') {
      const end = text.indexOf('**', index + 2);
      if (end > index + 2) {
        flushText();
        segments.push({ kind: 'strong', text: text.slice(index + 2, end) });
        index = end + 2;
        continue;
      }
    }
    buffer += text[index];
    index += 1;
  }
  flushText();
  return segments;
}
