import type { CommFocusRequest, DiagFocusRequest } from '../../app/shellState';
import type { ProjectProjection } from '../../ipc/types';
import type { DocumentTab } from './projectTypes';

export const MAX_NAVIGATION_HISTORY = 50;

export type NavigationEntry = {
  document: DocumentTab;
  activeObjectId: string | null;
  commFocus: CommFocusRequest | null;
  diagFocus?: DiagFocusRequest | null;
};

export type NavigationHistory = {
  entries: NavigationEntry[];
  index: number;
};

export function emptyNavigationHistory(): NavigationHistory {
  return { entries: [], index: -1 };
}

function normalizeCommFocus(focus: CommFocusRequest | null | undefined): CommFocusRequest | null {
  if (!focus) return null;
  const normalized: CommFocusRequest = {};
  if (focus.channel !== undefined) normalized.channel = focus.channel;
  if (focus.subTab !== undefined) normalized.subTab = focus.subTab;
  if (focus.frameId !== undefined) normalized.frameId = focus.frameId;
  if (focus.signalId !== undefined) normalized.signalId = focus.signalId;
  if (focus.gwMode !== undefined) normalized.gwMode = focus.gwMode;
  if (focus.gwSourceChannel !== undefined) normalized.gwSourceChannel = focus.gwSourceChannel;
  if (focus.gwTargetChannel !== undefined) normalized.gwTargetChannel = focus.gwTargetChannel;
  if (focus.gwSourceCanIfPath !== undefined) normalized.gwSourceCanIfPath = focus.gwSourceCanIfPath;
  if (focus.gwRouteId !== undefined) normalized.gwRouteId = focus.gwRouteId;
  return Object.keys(normalized).length ? normalized : null;
}

function normalizeDiagFocus(focus: DiagFocusRequest | null | undefined): DiagFocusRequest | null {
  if (!focus) return null;
  const normalized: DiagFocusRequest = { tab: focus.tab };
  if (focus.highlightBlockId !== undefined) normalized.highlightBlockId = focus.highlightBlockId;
  if (focus.nvmBlockId !== undefined) normalized.nvmBlockId = focus.nvmBlockId;
  if (focus.didId !== undefined) normalized.didId = focus.didId;
  if (focus.demEventId !== undefined) normalized.demEventId = focus.demEventId;
  if (focus.routineId !== undefined) normalized.routineId = focus.routineId;
  if (focus.securityRowId !== undefined) normalized.securityRowId = focus.securityRowId;
  return normalized;
}

/** Normalizes a navigation snapshot so unrelated fields never create spurious duplicates. */
export function normalizeNavigationEntry(entry: NavigationEntry): NavigationEntry {
  const document: DocumentTab =
    entry.document.kind === 'source'
      ? { kind: 'source', sourceId: entry.document.sourceId }
      : { kind: entry.document.kind };
  return {
    document,
    activeObjectId: document.kind === 'configuration' ? (entry.activeObjectId ?? null) : null,
    commFocus: document.kind === 'communication' ? normalizeCommFocus(entry.commFocus) : null,
    ...(document.kind === 'diagnostics' && entry.diagFocus
      ? { diagFocus: normalizeDiagFocus(entry.diagFocus) }
      : {}),
  };
}

export function sameNavigationEntry(a: NavigationEntry, b: NavigationEntry): boolean {
  if (a.document.kind !== b.document.kind) return false;
  if ((a.document.sourceId ?? null) !== (b.document.sourceId ?? null)) return false;
  if ((a.activeObjectId ?? null) !== (b.activeObjectId ?? null)) return false;
  const fa = a.commFocus;
  const fb = b.commFocus;
  if (Boolean(fa) !== Boolean(fb)) return false;
  if (
    fa &&
    fb &&
    ((fa.channel ?? null) !== (fb.channel ?? null) ||
      (fa.subTab ?? null) !== (fb.subTab ?? null) ||
      (fa.frameId ?? null) !== (fb.frameId ?? null) ||
      (fa.signalId ?? null) !== (fb.signalId ?? null) ||
      (fa.gwMode ?? null) !== (fb.gwMode ?? null) ||
      (fa.gwSourceChannel ?? null) !== (fb.gwSourceChannel ?? null) ||
      (fa.gwTargetChannel ?? null) !== (fb.gwTargetChannel ?? null) ||
      (fa.gwSourceCanIfPath ?? null) !== (fb.gwSourceCanIfPath ?? null) ||
      (fa.gwRouteId ?? null) !== (fb.gwRouteId ?? null))
  ) {
    return false;
  }
  const da = a.diagFocus ?? null;
  const db = b.diagFocus ?? null;
  if (!da && !db) return true;
  if (!da || !db) return false;
  return (
    da.tab === db.tab &&
    (da.highlightBlockId ?? null) === (db.highlightBlockId ?? null) &&
    (da.nvmBlockId ?? null) === (db.nvmBlockId ?? null) &&
    (da.didId ?? null) === (db.didId ?? null) &&
    (da.demEventId ?? null) === (db.demEventId ?? null) &&
    (da.routineId ?? null) === (db.routineId ?? null) &&
    (da.securityRowId ?? null) === (db.securityRowId ?? null)
  );
}

/** Appends a distinct entry, truncating any forward branch and capping history length. */
export function pushNavigationHistory(
  history: NavigationHistory,
  rawEntry: NavigationEntry,
  maxEntries = MAX_NAVIGATION_HISTORY,
): NavigationHistory {
  const entry = normalizeNavigationEntry(rawEntry);
  if (history.index >= 0 && history.index < history.entries.length) {
    if (sameNavigationEntry(history.entries[history.index], entry)) {
      return history;
    }
  }
  const base = history.index >= 0 ? history.entries.slice(0, history.index + 1) : [];
  const next = [...base, entry];
  const trimmed = next.length > maxEntries ? next.slice(next.length - maxEntries) : next;
  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}

/** Returns false when a previously visited ECUC object or source file no longer exists. */
export function isNavigationEntryValid(
  entry: NavigationEntry,
  projection: ProjectProjection | null,
): boolean {
  if (entry.document.kind === 'source') {
    if (!entry.document.sourceId) return false;
    if (!projection) return true;
    return projection.sources.some((source) => source.sourceId === entry.document.sourceId);
  }
  if (entry.document.kind === 'configuration' && entry.activeObjectId) {
    if (!projection) return true;
    return projection.objects.some((object) => object.objectId === entry.activeObjectId);
  }
  return true;
}

/** Walks backward (-1) or forward (+1), skipping entries whose backing object/source vanished. */
export function findNavigationTarget(
  history: NavigationHistory,
  direction: -1 | 1,
  projection: ProjectProjection | null,
): { index: number; entry: NavigationEntry } | null {
  let cursor = history.index + direction;
  while (cursor >= 0 && cursor < history.entries.length) {
    const candidate = history.entries[cursor];
    if (isNavigationEntryValid(candidate, projection)) {
      return { index: cursor, entry: candidate };
    }
    cursor += direction;
  }
  return null;
}

export function canNavigateBack(
  history: NavigationHistory,
  projection: ProjectProjection | null,
): boolean {
  return findNavigationTarget(history, -1, projection) !== null;
}

export function canNavigateForward(
  history: NavigationHistory,
  projection: ProjectProjection | null,
): boolean {
  return findNavigationTarget(history, 1, projection) !== null;
}
