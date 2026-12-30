import { i18n, localize, type Text } from '../i18n';
import type { Notice, NoticeFocusAction, NoticeOperation, NoticeTone } from '../shared/ui/forms';
import { summarizeNoticeContent, type FormattedNoticeContent } from './errorSummary';

export const NOTIFICATIONS_STORAGE_KEY = 'autra.shell.notifications.v1';
export const NOTIFICATIONS_MUTED_STORAGE_KEY = 'autra.shell.notificationsMuted';

export const MAX_NOTIFICATIONS = 60;
export const MAX_PERSISTED_BYTES = 120 * 1024;
export const MAX_FALLBACK_TEXT_LENGTH = 2000;
export const MAX_FALLBACK_DETAIL_LENGTH = 4000;
export const MAX_SOURCE_JSON_LENGTH = 4096;
export const MAX_PERSISTED_COPY_PATH_BYTES = 32 * 1024;
export const MAX_REPEAT_COUNT = 999;

export const NOTICE_AUTO_COLLAPSE_MS: Record<NoticeTone, number> = {
  success: 4500,
  info: 4500,
  warning: 8000,
  error: 12000,
};

export const AUTO_COLLAPSE_RESUME_GRACE_MS = 1500;

export type NotificationItem = {
  id: string;
  tone: NoticeTone;
  /** Structured Text AST for live zh-CN <-> en re-translation; omitted on persistence when over size cap. */
  textSource?: Text;
  /** Complete rendered text in live session memory; bounded only on localStorage persistence. */
  fallbackText: string;
  detailSource?: Text;
  /** Complete rendered detail in live session memory; bounded only on localStorage persistence. */
  fallbackDetail?: string;
  /** Set when cross-session persistence truncated fallbackText/fallbackDetail to fit localStorage budget. */
  persistedTruncated?: true;
  focusAction?: NoticeFocusAction;
  rejected?: true;
  persistent?: true;
  /** Unmodified full target path for one-click copy; never truncated to a partial path. */
  copyPath?: string;
  operation?: NoticeOperation;
  errorKey?: string;
  /** Consecutive duplicate merge count (default 1, displayed up to x99+). */
  count: number;
  createdAt: number;
  updatedAt: number;
  read: boolean;
};

type PersistedNotificationsPayload = {
  version: 1;
  items: NotificationItem[];
};

const VALID_TONES = new Set<NoticeTone>(['error', 'warning', 'info', 'success']);
const VALID_OPERATIONS = new Set<NoticeOperation>([
  'open-file-manager',
  'save',
  'compile',
  'validation',
]);

export function isAlertTone(tone: NoticeTone): boolean {
  return tone === 'error' || tone === 'warning';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isSerializableText(value: unknown, depth = 0): value is Text {
  if (depth > 12) return false;
  if (typeof value === 'string') return true;
  if (Array.isArray(value)) {
    return value.every((entry) => isSerializableText(entry, depth + 1));
  }
  if (!isPlainRecord(value)) return false;
  if (typeof value.key !== 'string' || !value.key) return false;
  if (!isPlainRecord(value.params)) return false;
  for (const param of Object.values(value.params)) {
    if (
      param !== null &&
      typeof param !== 'string' &&
      typeof param !== 'boolean' &&
      !(typeof param === 'number' && Number.isFinite(param))
    ) {
      return false;
    }
  }
  if ('values' in value && value.values !== undefined) {
    if (!isPlainRecord(value.values)) return false;
    for (const nested of Object.values(value.values)) {
      if (!isSerializableText(nested, depth + 1)) return false;
    }
  }
  return true;
}

export function hasAllKnownKeys(value: Text | undefined, depth = 0): boolean {
  if (value === undefined || depth > 12) return false;
  if (typeof value === 'string') return true;
  if (Array.isArray(value)) {
    return value.every((entry) => hasAllKnownKeys(entry, depth + 1));
  }
  if (!i18n.exists(value.key, { lng: i18n.language })) return false;
  if ('values' in value && value.values) {
    return Object.values(value.values).every((entry) => hasAllKnownKeys(entry, depth + 1));
  }
  return true;
}

function keepSerializableSource(
  source: Text | undefined,
  maxJsonLength?: number,
): Text | undefined {
  if (source === undefined || typeof source === 'string') return undefined;
  if (!isSerializableText(source)) return undefined;
  try {
    const encoded = JSON.stringify(source);
    if (!encoded) return undefined;
    if (maxJsonLength !== undefined && encoded.length > maxJsonLength) return undefined;
    return JSON.parse(encoded) as Text;
  } catch {
    return undefined;
  }
}

export function resolveNotificationText(source: Text | undefined, fallback: string): string {
  if (source !== undefined && hasAllKnownKeys(source)) {
    try {
      const rendered = localize(source);
      if (rendered) return rendered;
    } catch {
      // Fall back to captured snapshot if interpolation fails.
    }
  }
  return fallback;
}

export function formatNoticeContent(
  rawText: string,
  rawDetail?: string,
  options?: {
    copyPath?: string;
    operation?: NoticeOperation;
    errorKey?: string;
    persistent?: boolean;
  },
): FormattedNoticeContent {
  return summarizeNoticeContent(rawText, rawDetail, options);
}

export function notificationSignature(
  tone: NoticeTone,
  renderedText: string,
  renderedDetail?: string,
  copyPath?: string,
): string {
  const normalizedHeadline = renderedText.trim();
  const normalizedDetail = (renderedDetail ?? '').trim();
  const normalizedPath = (copyPath ?? '').trim();
  return `${tone}\0${normalizedHeadline}\0${normalizedDetail}\0${normalizedPath}`;
}

function safeLocalize(value: Text | undefined): string {
  if (value === undefined) return '';
  try {
    return localize(value);
  } catch {
    return typeof value === 'string' ? value : '';
  }
}

export function itemSignature(item: NotificationItem): string {
  const renderedText = resolveNotificationText(item.textSource, item.fallbackText);
  const renderedDetail =
    item.detailSource !== undefined || item.fallbackDetail !== undefined
      ? resolveNotificationText(item.detailSource, item.fallbackDetail ?? '')
      : undefined;
  return notificationSignature(item.tone, renderedText, renderedDetail, item.copyPath);
}

export function recordNotification(
  shell: { notifications: readonly NotificationItem[]; activeNoticeSeq: number },
  notice: NonNullable<Notice>,
  now = Date.now(),
): {
  notifications: NotificationItem[];
  activeNoticeId: string;
  activeNoticeSeq: number;
} {
  // Keep full backend-returned text, details, AST sources, and copyPath intact in live session memory.
  const renderedText = safeLocalize(notice.text);
  const hasDetail = notice.detail !== undefined;
  const renderedDetail = hasDetail ? safeLocalize(notice.detail) : undefined;
  const textSource = keepSerializableSource(notice.text);
  const detailSource = hasDetail ? keepSerializableSource(notice.detail) : undefined;
  const copyPath = notice.copyPath?.trim() || undefined;
  const nextSeq = shell.activeNoticeSeq + 1;
  const alertTone = isAlertTone(notice.tone);
  const incomingSignature = notificationSignature(
    notice.tone,
    renderedText,
    renderedDetail,
    copyPath,
  );

  const head = shell.notifications[0];
  if (head && itemSignature(head) === incomingSignature) {
    const merged: NotificationItem = {
      ...head,
      ...(textSource !== undefined ? { textSource } : {}),
      fallbackText: renderedText || head.fallbackText,
      ...(detailSource !== undefined ? { detailSource } : {}),
      ...(renderedDetail !== undefined ? { fallbackDetail: renderedDetail } : {}),
      ...(notice.focusAction ? { focusAction: notice.focusAction } : {}),
      ...(notice.rejected ? { rejected: true as const } : {}),
      ...(notice.persistent ? { persistent: true as const } : {}),
      ...(copyPath ? { copyPath } : {}),
      ...(notice.operation ? { operation: notice.operation } : {}),
      ...(notice.errorKey ? { errorKey: notice.errorKey } : {}),
      count: Math.min(MAX_REPEAT_COUNT, head.count + 1),
      updatedAt: now,
      read: alertTone ? false : head.read,
    };
    return {
      notifications: [merged, ...shell.notifications.slice(1)],
      activeNoticeId: merged.id,
      activeNoticeSeq: nextSeq,
    };
  }

  let id = `notif-${now}-${nextSeq}`;
  const existingIds = new Set(shell.notifications.map((entry) => entry.id));
  let suffix = 1;
  while (existingIds.has(id)) {
    id = `notif-${now}-${nextSeq}-${suffix++}`;
  }

  const created: NotificationItem = {
    id,
    tone: notice.tone,
    ...(textSource !== undefined ? { textSource } : {}),
    fallbackText: renderedText,
    ...(detailSource !== undefined ? { detailSource } : {}),
    ...(renderedDetail !== undefined ? { fallbackDetail: renderedDetail } : {}),
    ...(notice.focusAction ? { focusAction: notice.focusAction } : {}),
    ...(notice.rejected ? { rejected: true as const } : {}),
    ...(notice.persistent ? { persistent: true as const } : {}),
    ...(copyPath ? { copyPath } : {}),
    ...(notice.operation ? { operation: notice.operation } : {}),
    ...(notice.errorKey ? { errorKey: notice.errorKey } : {}),
    count: 1,
    createdAt: now,
    updatedAt: now,
    read: !alertTone,
  };

  return {
    notifications: [created, ...shell.notifications].slice(0, MAX_NOTIFICATIONS),
    activeNoticeId: created.id,
    activeNoticeSeq: nextSeq,
  };
}

export function collapseNotificationItem(
  items: NotificationItem[],
  id: string | null,
): NotificationItem[] {
  if (!id) return items;
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) return items;
  const target = items[index];
  if (isAlertTone(target.tone) || target.read) return items;
  const next = items.slice();
  next[index] = { ...target, read: true };
  return next;
}

export function markNotificationReadById(
  items: NotificationItem[],
  id: string | null,
): NotificationItem[] {
  if (!id) return items;
  const index = items.findIndex((item) => item.id === id);
  if (index === -1 || items[index].read) return items;
  const next = items.slice();
  next[index] = { ...items[index], read: true };
  return next;
}

export function markAllNotificationsReadList(items: NotificationItem[]): NotificationItem[] {
  if (!items.some((item) => !item.read)) return items;
  return items.map((item) => (item.read ? item : { ...item, read: true }));
}

export function removeNotificationById(items: NotificationItem[], id: string): NotificationItem[] {
  const next = items.filter((item) => item.id !== id);
  return next.length === items.length ? items : next;
}

function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return value.length;
}

function sanitizeItemForPersistence(item: NotificationItem): NotificationItem {
  const textSource = keepSerializableSource(item.textSource, MAX_SOURCE_JSON_LENGTH);
  const detailSource = keepSerializableSource(item.detailSource, MAX_SOURCE_JSON_LENGTH);
  const textTruncated = item.fallbackText.length > MAX_FALLBACK_TEXT_LENGTH;
  const detailTruncated =
    item.fallbackDetail !== undefined && item.fallbackDetail.length > MAX_FALLBACK_DETAIL_LENGTH;
  const persistedTruncated = Boolean(item.persistedTruncated || textTruncated || detailTruncated);
  // Preserve copyPath verbatim when complete; omit rather than saving a corrupted truncated path.
  const trimmedCopyPath = typeof item.copyPath === 'string' ? item.copyPath.trim() : '';
  const completeCopyPath =
    trimmedCopyPath && utf8ByteLength(trimmedCopyPath) <= MAX_PERSISTED_COPY_PATH_BYTES
      ? trimmedCopyPath
      : undefined;

  return {
    id: item.id,
    tone: item.tone,
    ...(textSource !== undefined ? { textSource } : {}),
    fallbackText: item.fallbackText.slice(0, MAX_FALLBACK_TEXT_LENGTH),
    ...(detailSource !== undefined ? { detailSource } : {}),
    ...(item.fallbackDetail !== undefined
      ? { fallbackDetail: item.fallbackDetail.slice(0, MAX_FALLBACK_DETAIL_LENGTH) }
      : {}),
    ...(persistedTruncated ? { persistedTruncated: true as const } : {}),
    ...(item.focusAction === 'external-sdk-input' ? { focusAction: item.focusAction } : {}),
    ...(item.rejected ? { rejected: true as const } : {}),
    ...(item.persistent ? { persistent: true as const } : {}),
    ...(completeCopyPath ? { copyPath: completeCopyPath } : {}),
    ...(item.operation && VALID_OPERATIONS.has(item.operation)
      ? { operation: item.operation }
      : {}),
    ...(typeof item.errorKey === 'string' && item.errorKey.trim()
      ? { errorKey: item.errorKey.trim() }
      : {}),
    count: Math.max(1, Math.min(MAX_REPEAT_COUNT, Math.floor(item.count))),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    read: item.read,
  };
}

export function serializePersistedNotifications(items: readonly NotificationItem[]): string {
  const persisted = items.slice(0, MAX_NOTIFICATIONS).map(sanitizeItemForPersistence);
  let encoded = JSON.stringify({
    version: 1,
    items: persisted,
  } satisfies PersistedNotificationsPayload);
  while (utf8ByteLength(encoded) > MAX_PERSISTED_BYTES && persisted.length > 0) {
    persisted.pop();
    encoded = JSON.stringify({
      version: 1,
      items: persisted,
    } satisfies PersistedNotificationsPayload);
  }
  return encoded;
}

function isValidTimestamp(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    !Number.isNaN(new Date(value).getTime())
  );
}

function parsePersistedNotificationItem(raw: unknown): NotificationItem | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  if (typeof raw.tone !== 'string' || !VALID_TONES.has(raw.tone as NoticeTone)) return null;
  if (typeof raw.fallbackText !== 'string' || !raw.fallbackText.trim()) return null;
  if (typeof raw.read !== 'boolean') return null;
  if (!isValidTimestamp(raw.createdAt) || !isValidTimestamp(raw.updatedAt)) {
    return null;
  }
  if (typeof raw.count !== 'number' || !Number.isFinite(raw.count) || raw.count < 1) {
    return null;
  }
  if (raw.fallbackDetail !== undefined && typeof raw.fallbackDetail !== 'string') {
    return null;
  }

  const textSource =
    raw.textSource !== undefined && isSerializableText(raw.textSource)
      ? keepSerializableSource(raw.textSource, MAX_SOURCE_JSON_LENGTH)
      : undefined;
  const detailSource =
    raw.detailSource !== undefined && isSerializableText(raw.detailSource)
      ? keepSerializableSource(raw.detailSource, MAX_SOURCE_JSON_LENGTH)
      : undefined;
  const rawCopyPath = typeof raw.copyPath === 'string' ? raw.copyPath.trim() : '';
  const completeCopyPath =
    rawCopyPath && utf8ByteLength(rawCopyPath) <= MAX_PERSISTED_COPY_PATH_BYTES
      ? rawCopyPath
      : undefined;

  return {
    id: raw.id,
    tone: raw.tone as NoticeTone,
    ...(textSource !== undefined ? { textSource } : {}),
    fallbackText: raw.fallbackText.slice(0, MAX_FALLBACK_TEXT_LENGTH),
    ...(detailSource !== undefined ? { detailSource } : {}),
    ...(typeof raw.fallbackDetail === 'string'
      ? { fallbackDetail: raw.fallbackDetail.slice(0, MAX_FALLBACK_DETAIL_LENGTH) }
      : {}),
    ...(raw.persistedTruncated === true ? { persistedTruncated: true as const } : {}),
    ...(raw.focusAction === 'external-sdk-input'
      ? { focusAction: 'external-sdk-input' as const }
      : {}),
    ...(raw.rejected === true ? { rejected: true as const } : {}),
    ...(raw.persistent === true ? { persistent: true as const } : {}),
    ...(completeCopyPath ? { copyPath: completeCopyPath } : {}),
    ...(typeof raw.operation === 'string' && VALID_OPERATIONS.has(raw.operation as NoticeOperation)
      ? { operation: raw.operation as NoticeOperation }
      : {}),
    ...(typeof raw.errorKey === 'string' && raw.errorKey.trim()
      ? { errorKey: raw.errorKey.trim() }
      : {}),
    count: Math.max(1, Math.min(MAX_REPEAT_COUNT, Math.floor(raw.count))),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    read: raw.read,
  };
}

export function readPersistedNotifications(): NotificationItem[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(NOTIFICATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.items)) {
      return [];
    }
    const items: NotificationItem[] = [];
    const seenIds = new Set<string>();
    for (const entry of parsed.items) {
      const item = parsePersistedNotificationItem(entry);
      if (!item || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      items.push(item);
      if (items.length >= MAX_NOTIFICATIONS) break;
    }
    return items;
  } catch {
    return [];
  }
}

export function writePersistedNotifications(items: readonly NotificationItem[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, serializePersistedNotifications(items));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function readPersistedNotificationsMuted(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(NOTIFICATIONS_MUTED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writePersistedNotificationsMuted(muted: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(NOTIFICATIONS_MUTED_STORAGE_KEY, String(muted));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}
