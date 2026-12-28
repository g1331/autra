import type { DocumentKind } from '../features/project/projectTypes';

export const TREE_PREFERENCES_STORAGE_KEY = 'autra.shell.treePrefs.v1';
export const TREE_WIDTH_STORAGE_KEY = 'autra.shell.treeWidth';
export const TOOLS_HEIGHT_STORAGE_KEY = 'autra.shell.toolsHeight';

export const TREE_WIDTH_MIN = 180;
export const TREE_WIDTH_MAX = 600;
export const TOOLS_HEIGHT_MIN = 100;
export const TOOLS_HEIGHT_MAX = 600;
export const TREE_OVERLAY_BREAKPOINT = 960;

export const DEFAULT_TREE_PROJECT_KEY = '__default__';
const MAX_STORED_TREE_PROJECTS = 64;

export type PersistedPanelKind = 'tree' | 'inspector' | 'tools';

/**
 * Three contextual project-tree groups (Wave 2A-1, #1210):
 *  - `domain`: 7 domain views (architecture, communication, diagnostics, scheduling,
 *    system-io, delivery, testbench) + project-entry -> collapsed by default.
 *  - `configuration`: ECUC object browser/editor -> expanded by default (`objects` mode).
 *  - `source`: standard input workspace & ARXML source viewer -> expanded by default (`files` mode).
 */
export type TreeContextGroup = 'domain' | 'configuration' | 'source';

export type TreeGroupPreferenceMap = Partial<Record<TreeContextGroup, boolean>>;

export type PersistedTreePreferencesMap = Record<string, TreeGroupPreferenceMap>;

export type TreeProjectKeySource = {
  projectRoot?: string | null;
  memberProjectPath?: string | null;
  projectionProjectPath?: string | null;
  workspaceFiles?: readonly (string | { path?: string })[] | null;
  workspaceName?: string | null;
};

const VALID_TREE_GROUPS: readonly TreeContextGroup[] = ['domain', 'configuration', 'source'];
const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function treeContextGroupForDocument(kind: DocumentKind): TreeContextGroup {
  switch (kind) {
    case 'configuration':
      return 'configuration';
    case 'integration':
    case 'source':
      return 'source';
    case 'architecture':
    case 'communication':
    case 'diagnostics':
    case 'scheduling':
    case 'system-io':
    case 'delivery':
    case 'testbench':
    case 'project-entry':
      return 'domain';
  }
}

export function defaultTreeVisibleForGroup(group: TreeContextGroup): boolean {
  return group !== 'domain';
}

export function defaultTreeModeForGroup(group: TreeContextGroup): 'objects' | 'files' | null {
  if (group === 'configuration') return 'objects';
  if (group === 'source') return 'files';
  return null;
}

export function isNarrowTreeViewport(viewportWidth?: number): boolean {
  const width =
    viewportWidth !== undefined
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : Number.POSITIVE_INFINITY;
  return Number.isFinite(width) && width > 0 && width <= TREE_OVERLAY_BREAKPOINT;
}

function normalizeProjectKeyPath(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const stripped = trimmed.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '').replace(/\\/g, '/');
  return stripped.length > 1 ? stripped.replace(/\/+$/, '') : stripped;
}

/**
 * Resolves a stable per-project key for contextual tree preferences.
 * Prioritizes the normalized `.autra` manifest file path (`projectionProjectPath` /
 * `memberProjectPath`) so multiple manifests inside the same directory stay isolated,
 * falling back to `projectRoot` only for non-manifest workspaces.
 */
export function resolveTreeProjectKey(source: TreeProjectKeySource): string {
  const projPath = normalizeProjectKeyPath(source.projectionProjectPath);
  if (projPath) return `project:${projPath}`;
  const member = normalizeProjectKeyPath(source.memberProjectPath);
  if (member) return `project:${member}`;
  const root = normalizeProjectKeyPath(source.projectRoot);
  if (root) return `root:${root}`;
  const files = (source.workspaceFiles ?? [])
    .map((entry) => normalizeProjectKeyPath(typeof entry === 'string' ? entry : entry?.path))
    .filter(Boolean)
    .sort();
  if (files.length > 0) return `files:${files.join('|')}`;
  const name = source.workspaceName?.trim();
  if (name) return `name:${name}`;
  return DEFAULT_TREE_PROJECT_KEY;
}

function sanitizeTreePreferencesMap(raw: unknown): PersistedTreePreferencesMap {
  const result: PersistedTreePreferencesMap = Object.create(null) as PersistedTreePreferencesMap;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const candidate = raw as Record<string, unknown>;
  const projects =
    candidate.version === 1 &&
    candidate.projects &&
    typeof candidate.projects === 'object' &&
    !Array.isArray(candidate.projects)
      ? (candidate.projects as Record<string, unknown>)
      : null;
  if (!projects) return result;

  const entries = Object.entries(projects).slice(-MAX_STORED_TREE_PROJECTS);
  for (const [projectKey, groupValue] of entries) {
    if (!projectKey || FORBIDDEN_RECORD_KEYS.has(projectKey)) continue;
    if (!groupValue || typeof groupValue !== 'object' || Array.isArray(groupValue)) continue;
    const rawGroups = groupValue as Record<string, unknown>;
    const sanitizedGroups: TreeGroupPreferenceMap = {};
    let hasAny = false;
    for (const group of VALID_TREE_GROUPS) {
      if (Object.hasOwn(rawGroups, group) && typeof rawGroups[group] === 'boolean') {
        sanitizedGroups[group] = rawGroups[group];
        hasAny = true;
      }
    }
    if (hasAny) result[projectKey] = sanitizedGroups;
  }
  return result;
}

export function readPersistedTreePreferences(): PersistedTreePreferencesMap {
  try {
    if (typeof window === 'undefined') {
      return Object.create(null) as PersistedTreePreferencesMap;
    }
    const raw = window.localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY);
    if (!raw) return Object.create(null) as PersistedTreePreferencesMap;
    return sanitizeTreePreferencesMap(JSON.parse(raw));
  } catch {
    return Object.create(null) as PersistedTreePreferencesMap;
  }
}

export function writePersistedTreePreferences(preferences: PersistedTreePreferencesMap): void {
  try {
    if (typeof window === 'undefined') return;
    const plainProjects: Record<string, TreeGroupPreferenceMap> = {};
    const keys = Object.keys(preferences).slice(-MAX_STORED_TREE_PROJECTS);
    for (const key of keys) {
      if (!key || FORBIDDEN_RECORD_KEYS.has(key)) continue;
      const groups = preferences[key];
      if (!groups) continue;
      const entry: TreeGroupPreferenceMap = {};
      for (const group of VALID_TREE_GROUPS) {
        if (Object.hasOwn(groups, group) && typeof groups[group] === 'boolean') {
          entry[group] = groups[group];
        }
      }
      if (Object.keys(entry).length > 0) plainProjects[key] = entry;
    }
    window.localStorage.setItem(
      TREE_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, projects: plainProjects }),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function setProjectGroupTreePreference(
  preferences: PersistedTreePreferencesMap,
  projectKey: string,
  group: TreeContextGroup,
  visible: boolean,
): PersistedTreePreferencesMap {
  const safeKey =
    projectKey && !FORBIDDEN_RECORD_KEYS.has(projectKey) ? projectKey : DEFAULT_TREE_PROJECT_KEY;
  const next = Object.create(null) as PersistedTreePreferencesMap;
  const existingKeys = Object.keys(preferences).filter((key) => key !== safeKey);
  const keptKeys = existingKeys.slice(-(MAX_STORED_TREE_PROJECTS - 1));
  for (const key of keptKeys) {
    next[key] = preferences[key];
  }
  const previousGroupMap = Object.hasOwn(preferences, safeKey) ? preferences[safeKey] : undefined;
  next[safeKey] = {
    ...(previousGroupMap ?? {}),
    [group]: visible,
  };
  return next;
}

/**
 * Resolves effective docked tree visibility strictly across the three isolated layers:
 *   1. Temporary reveal override (`revealOverride`) -> always visible without touching manual prefs.
 *   2. Persisted manual user preference for `(projectKey, contextGroup)`.
 *   3. Automatic context default (`domain` -> false, `configuration` -> true, `source` -> true).
 */
export function resolveEffectiveTreeVisible(
  contextGroup: TreeContextGroup,
  projectKey: string,
  manualPreferences: PersistedTreePreferencesMap,
  revealOverride: boolean,
): boolean {
  if (revealOverride) return true;
  const projectPrefs = Object.hasOwn(manualPreferences, projectKey)
    ? manualPreferences[projectKey]
    : undefined;
  const manual =
    projectPrefs && Object.hasOwn(projectPrefs, contextGroup)
      ? projectPrefs[contextGroup]
      : undefined;
  if (typeof manual === 'boolean') return manual;
  return defaultTreeVisibleForGroup(contextGroup);
}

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
