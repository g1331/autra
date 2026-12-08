export const TREE_VISIBLE_STORAGE_KEY = 'autra.shell.treeVisible';
export const TREE_WIDTH_STORAGE_KEY = 'autra.shell.treeWidth';
export const TOOLS_HEIGHT_STORAGE_KEY = 'autra.shell.toolsHeight';

export const TREE_WIDTH_MIN = 180;
export const TREE_WIDTH_MAX = 600;
export const TOOLS_HEIGHT_MIN = 100;
export const TOOLS_HEIGHT_MAX = 600;

export type PersistedPanelKind = 'tree' | 'inspector' | 'tools';

/** Clamps a persisted project-tree width into safe viewport-aware bounds. */
export function clampTreeWidth(raw: number, viewportWidth?: number): number {
  const maxByViewport =
    viewportWidth !== undefined && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? Math.max(TREE_WIDTH_MIN, Math.floor(viewportWidth - 380))
      : TREE_WIDTH_MAX;
  const max = Math.min(TREE_WIDTH_MAX, maxByViewport);
  return Math.max(TREE_WIDTH_MIN, Math.min(max, Math.round(raw)));
}

/** Clamps a persisted bottom-tools height into safe viewport-aware bounds (<= 60% height). */
export function clampToolsHeight(raw: number, viewportHeight?: number): number {
  const maxByViewport =
    viewportHeight !== undefined && Number.isFinite(viewportHeight) && viewportHeight > 0
      ? Math.max(TOOLS_HEIGHT_MIN, Math.floor(viewportHeight * 0.6))
      : TOOLS_HEIGHT_MAX;
  const max = Math.min(TOOLS_HEIGHT_MAX, maxByViewport);
  return Math.max(TOOLS_HEIGHT_MIN, Math.min(max, Math.round(raw)));
}

function parseFinitePositive(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function readPersistedTreeVisible(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem(TREE_VISIBLE_STORAGE_KEY);
    if (saved === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function writePersistedTreeVisible(visible: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(TREE_VISIBLE_STORAGE_KEY, String(visible));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function readPersistedTreeWidth(viewportWidth?: number): number | null {
  try {
    if (typeof window === 'undefined') return null;
    const parsed = parseFinitePositive(window.localStorage.getItem(TREE_WIDTH_STORAGE_KEY));
    if (parsed === null) return null;
    return clampTreeWidth(parsed, viewportWidth ?? window.innerWidth);
  } catch {
    return null;
  }
}

export function writePersistedTreeWidth(width: number): void {
  try {
    if (typeof window === 'undefined' || !Number.isFinite(width) || width <= 0) return;
    window.localStorage.setItem(
      TREE_WIDTH_STORAGE_KEY,
      String(Math.max(TREE_WIDTH_MIN, Math.min(TREE_WIDTH_MAX, Math.round(width)))),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function clearPersistedTreeWidth(): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(TREE_WIDTH_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function readPersistedToolsHeight(viewportHeight?: number): number | null {
  try {
    if (typeof window === 'undefined') return null;
    const parsed = parseFinitePositive(window.localStorage.getItem(TOOLS_HEIGHT_STORAGE_KEY));
    if (parsed === null) return null;
    return clampToolsHeight(parsed, viewportHeight ?? window.innerHeight);
  } catch {
    return null;
  }
}

export function writePersistedToolsHeight(height: number): void {
  try {
    if (typeof window === 'undefined' || !Number.isFinite(height) || height <= 0) return;
    window.localStorage.setItem(
      TOOLS_HEIGHT_STORAGE_KEY,
      String(Math.max(TOOLS_HEIGHT_MIN, Math.min(TOOLS_HEIGHT_MAX, Math.round(height)))),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function clearPersistedToolsHeight(): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(TOOLS_HEIGHT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function writePersistedPanelSize(kind: PersistedPanelKind, size: number): void {
  if (kind === 'tree') writePersistedTreeWidth(size);
  else if (kind === 'tools') writePersistedToolsHeight(size);
}

export function clearPersistedPanelSize(kind: PersistedPanelKind): void {
  if (kind === 'tree') clearPersistedTreeWidth();
  else if (kind === 'tools') clearPersistedToolsHeight();
}
