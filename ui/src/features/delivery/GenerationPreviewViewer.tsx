import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronRight,
  Columns2,
  FileCode2,
  FileDiff,
  Folder,
  FolderOpen,
  FolderTree,
  List,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  UnfoldVertical,
} from 'lucide-react';
import { Badge } from '../../shared/ui/Surfaces';
import { Tooltip } from '../../shared/ui/Tooltip';
import { Button } from '../../shared/ui/Button';
import { message, translate, useLocale, type I18nKey, type Text } from '../../i18n';
import type { GenerationPreview, GenerationPreviewFileContent } from '../../ipc/types';
import { CollapsiblePanel } from '../../shared/ui/Collapsible';
import { CopyText } from '../../shared/ui/CopyText';
import { Disclosure } from '../../shared/ui/Primitives';
import { VirtualCodeViewer } from '../../shared/ui/VirtualCodeViewer';
import { errorText } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { fileStatusLabel, ownerLabel } from '../../shared/ui/labels';
import {
  computeFileDiff,
  splitNormalizedLines,
  type ComputeDiffOptions,
  type DiffHunk,
  type InlineToken,
} from './diffEngine';

type GenerationPreviewFile = GenerationPreview['files'][number];

type ExplorerMode = 'tree' | 'list';
export type FileCategory = 'added' | 'modified' | 'removed' | 'preserved' | 'unchanged';
type FileFilter = 'all' | 'changed' | 'added' | 'modified' | 'removed' | 'preserved';
type ContentMode = 'diff' | 'source';
type DiffLayout = 'unified' | 'split';

export type CachedLazyEntry =
  { state: 'loaded'; result: GenerationPreviewFileContent } | { state: 'stale' };

type LazyContentEntry = CachedLazyEntry | { state: 'error'; detail: string };

const STALE_PREVIEW_KEYS = new Set([
  'backend.generation.preview_stale',
  'backend.generation.confirmation_stale',
]);

const STALE_PREVIEW_CODES = new Set(['GENERATION_PREVIEW_STALE']);

function parseStructuredJsonEnvelope(raw: string): unknown {
  const trimmed = raw.trim();
  if (!(
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  )) {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function extractStalePreviewMessageInternal(
  value: unknown,
  depth: number,
  allowJsonParse: boolean,
): Text | null {
  if (!value || depth > 10) return null;
  if (typeof value === 'string') {
    if (!allowJsonParse) return null;
    const parsed = parseStructuredJsonEnvelope(value);
    if (parsed && typeof parsed === 'object') {
      return extractStalePreviewMessageInternal(parsed, depth + 1, false);
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractStalePreviewMessageInternal(item, depth + 1, allowJsonParse);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const isErrorObject = value instanceof Error;
    const record = value as Record<string, unknown>;
    if (typeof record.key === 'string' && STALE_PREVIEW_KEYS.has(record.key)) {
      return message(record.key);
    }
    for (const mapField of ['values', 'messages'] as const) {
      const nested = record[mapField];
      if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        for (const item of Object.values(nested as Record<string, unknown>)) {
          const found = extractStalePreviewMessageInternal(item, depth + 1, false);
          if (found) return found;
        }
      }
    }
    for (const field of ['text', 'message', 'detail', 'cause', 'error'] as const) {
      if (field in record) {
        const allowChildJson =
          isErrorObject && (field === 'message' || field === 'cause')
            ? allowJsonParse
            : field === 'cause' && allowJsonParse;
        const found = extractStalePreviewMessageInternal(record[field], depth + 1, allowChildJson);
        if (found) return found;
      }
    }
    if (typeof record.code === 'string' && STALE_PREVIEW_CODES.has(record.code)) {
      return message('backend.generation.preview_stale');
    }
    if (record.params && typeof record.params === 'object' && !Array.isArray(record.params)) {
      const params = record.params as Record<string, unknown>;
      if (typeof params.code === 'string' && STALE_PREVIEW_CODES.has(params.code)) {
        return message('backend.generation.preview_stale');
      }
    }
  }
  return null;
}

/** Extracts the structured backend stale-preview message key when present.
 * Strictly inspects structured `key` / `code` / `params.code` fields (plus top-level
 * JSON-serialized IPC error envelopes) without substring matching on free-text paths. */
export function extractStalePreviewMessage(value: unknown, depth = 0): Text | null {
  return extractStalePreviewMessageInternal(value, depth, true);
}

/** Detects structured backend `preview_stale` / `confirmation_stale` errors across
 * `Text`, `composedMessage`, `ProductError`, `PlanDiagnostic[]`, or JSON-serialized IPC envelopes. */
export function isStalePreviewError(value: unknown): boolean {
  return extractStalePreviewMessage(value) !== null;
}

type TreeFolderNode = {
  kind: 'folder';
  path: string;
  name: string;
  children: TreeEntryNode[];
  fileCount: number;
  changedCount: number;
  removedCount: number;
  preservedCount: number;
};

type TreeFileNode = {
  kind: 'file';
  path: string;
  name: string;
  file: GenerationPreviewFile;
};

type TreeEntryNode = TreeFolderNode | TreeFileNode;

type ContextGap = {
  key: string;
  oldStart: number;
  newStart: number;
  count: number;
};

export type GenerationPreviewCounts = {
  total: number;
  added: number;
  modified: number;
  removed: number;
  preserved: number;
  unchanged: number;
  changed: number;
  resulting: number;
};

export function classifyGenerationFile(file: Pick<GenerationPreviewFile, 'status'>): FileCategory {
  switch (file.status) {
    case 'new':
    case 'added':
      return 'added';
    case 'changed':
    case 'modified':
      return 'modified';
    case 'removed':
    case 'deleted':
      return 'removed';
    case 'preserved':
      return 'preserved';
    default:
      return 'unchanged';
  }
}

export function isGenerationFileChanged(file: GenerationPreviewFile): boolean {
  const category = classifyGenerationFile(file);
  return category === 'added' || category === 'modified' || category === 'removed';
}

export function summarizeGenerationPreviewFiles(
  files: readonly GenerationPreviewFile[],
): GenerationPreviewCounts {
  let added = 0;
  let modified = 0;
  let removed = 0;
  let preserved = 0;
  let unchanged = 0;
  for (const file of files) {
    switch (classifyGenerationFile(file)) {
      case 'added':
        added += 1;
        break;
      case 'modified':
        modified += 1;
        break;
      case 'removed':
        removed += 1;
        break;
      case 'preserved':
        preserved += 1;
        break;
      default:
        unchanged += 1;
        break;
    }
  }
  return {
    total: files.length,
    added,
    modified,
    removed,
    preserved,
    unchanged,
    changed: added + modified + removed,
    resulting: added + modified + unchanged + preserved,
  };
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export type ScopedLazyCache = {
  scope: string;
  entries: Record<string, CachedLazyEntry>;
};

export const MAX_LAZY_CACHE_ENTRIES = 64;

/** Inserts a loaded or stale lazy-read entry while strictly enforcing the
 * bounded cache capacity across all entry kinds and resetting on scope change. */
export function insertBoundedLazyCache(
  prev: ScopedLazyCache,
  scope: string,
  key: string,
  entry: CachedLazyEntry,
  maxEntries: number = MAX_LAZY_CACHE_ENTRIES,
): ScopedLazyCache {
  const base = prev.scope === scope ? { ...prev.entries } : {};
  if (key in base) {
    delete base[key];
  }
  const keys = Object.keys(base);
  while (keys.length >= maxEntries && keys.length > 0) {
    const oldest = keys.shift();
    if (oldest !== undefined) delete base[oldest];
  }
  base[key] = entry;
  return { scope, entries: base };
}

function splitPreviewPathSegments(path: string): string[] {
  const trimmed = path.replace(/^\/+/, '');
  // Preserve literal backslashes inside Unix filenames when forward slashes are
  // already present, while normalizing legacy Windows-only relative paths.
  const normalized =
    !trimmed.includes('/') && trimmed.includes('\\') ? trimmed.replace(/\\/g, '/') : trimmed;
  return normalized.split('/').filter(Boolean);
}

function splitDirAndBase(path: string): { dir: string; base: string } {
  const segments = splitPreviewPathSegments(path);
  if (segments.length <= 1) return { dir: '', base: segments[0] ?? path };
  return {
    dir: segments.slice(0, -1).join('/'),
    base: segments[segments.length - 1],
  };
}

function splitMiddleEllipsisName(name: string): { stem: string; tail: string } | null {
  if (name.length <= 14) return null;
  const dotIdx = name.lastIndexOf('.');
  const extLen = dotIdx > 0 ? name.length - dotIdx : 0;
  const tailLen = extLen > 0 && extLen <= 6 ? extLen + 4 : 6;
  if (name.length <= tailLen + 4) return null;
  return {
    stem: name.slice(0, name.length - tailLen),
    tail: name.slice(name.length - tailLen),
  };
}

function renderFileName(name: string, path?: string) {
  const split = splitMiddleEllipsisName(name);
  if (!split) {
    return (
      <span title={path} className="gen-file-name mono">
        {name}
      </span>
    );
  }
  return (
    <span title={path} className="gen-file-name is-middle-ellipsis mono">
      <span className="gen-file-stem">{split.stem}</span>
      <span className="gen-file-tail">{split.tail}</span>
    </span>
  );
}

const PreviewTreeFileRow = memo(function PreviewTreeFileRow({
  path,
  name,
  status,
  statusLabel,
  selected,
  onFocusPath,
  onBlurPath,
  onSelectPath,
}: {
  path: string;
  name: string;
  status: GenerationPreviewFile['status'];
  statusLabel: string;
  selected: boolean;
  onFocusPath: (path: string) => void;
  onBlurPath: (path: string) => void;
  onSelectPath: (path: string) => void;
}) {
  return (
    <Button
      variant="ghost"
      className="gen-file-row"
      aria-current={selected ? 'true' : undefined}
      aria-label={`${path} · ${statusLabel}`}
      data-file-path={path}
      onFocus={() => onFocusPath(path)}
      onBlur={() => onBlurPath(path)}
      onClick={() => onSelectPath(path)}
    >
      <FileCode2 size={iconSize.inline} className="gen-file-icon" aria-hidden="true" />
      {renderFileName(name, path)}
      <FileMarker status={status} />
    </Button>
  );
});

const GENERATION_ORIGIN_KEY: Partial<Record<string, I18nKey>> = {
  build: 'workflow.generation.origin.build',
  target: 'workflow.generation.origin.target',
  generated: 'workflow.generation.origin.generated',
  product: 'workflow.generation.origin.product',
  'user-application': 'workflow.generation.origin.user-application',
  configuration: 'workflow.generation.origin.configuration',
};

function originDisplayLabel(owner: string | null | undefined, fallback: string): string {
  if (!owner) return fallback;
  const key = GENERATION_ORIGIN_KEY[owner];
  if (key) return translate(key);
  return ownerLabel(owner);
}

function buildFileTree(files: readonly GenerationPreviewFile[]): TreeEntryNode[] {
  type MutableFolder = {
    path: string;
    name: string;
    folders: Map<string, MutableFolder>;
    files: TreeFileNode[];
  };

  const root: MutableFolder = {
    path: '',
    name: '',
    folders: new Map(),
    files: [],
  };

  for (const file of files) {
    const segments = splitPreviewPathSegments(file.path);
    if (segments.length === 0) continue;
    let current = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      const folderPath = current.path ? `${current.path}/${seg}` : seg;
      let next = current.folders.get(seg);
      if (!next) {
        next = { path: folderPath, name: seg, folders: new Map(), files: [] };
        current.folders.set(seg, next);
      }
      current = next;
    }
    const baseName = segments[segments.length - 1];
    current.files.push({
      kind: 'file',
      path: file.path,
      name: baseName,
      file,
    });
  }

  const finalize = (
    folder: MutableFolder,
  ): {
    entries: TreeEntryNode[];
    fileCount: number;
    changedCount: number;
    removedCount: number;
    preservedCount: number;
  } => {
    const sortedFolders = [...folder.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
    const sortedFiles = [...folder.files].sort((a, b) => a.name.localeCompare(b.name));

    const entries: TreeEntryNode[] = [];
    let fileCount = 0;
    let changedCount = 0;
    let removedCount = 0;
    let preservedCount = 0;

    for (const sub of sortedFolders) {
      const result = finalize(sub);
      fileCount += result.fileCount;
      changedCount += result.changedCount;
      removedCount += result.removedCount;
      preservedCount += result.preservedCount;
      entries.push({
        kind: 'folder',
        path: sub.path,
        name: sub.name,
        children: result.entries,
        fileCount: result.fileCount,
        changedCount: result.changedCount,
        removedCount: result.removedCount,
        preservedCount: result.preservedCount,
      });
    }

    for (const f of sortedFiles) {
      fileCount += 1;
      const category = classifyGenerationFile(f.file);
      if (category === 'added' || category === 'modified' || category === 'removed') {
        changedCount += 1;
      }
      if (category === 'removed') removedCount += 1;
      if (category === 'preserved') preservedCount += 1;
      entries.push(f);
    }

    return { entries, fileCount, changedCount, removedCount, preservedCount };
  };

  return finalize(root).entries;
}

const fileMarkers = {
  added: ['A', 'success'],
  modified: ['M', 'warning'],
  removed: ['D', 'error'],
  preserved: ['P', 'teal'],
  unchanged: ['–', 'neutral'],
} as const;

function FileMarker({
  status,
  full = false,
}: {
  status: GenerationPreviewFile['status'];
  full?: boolean;
}) {
  const [letter, tone] = fileMarkers[classifyGenerationFile({ status })];
  const label = fileStatusLabel(status);
  const badge = (
    <Badge className="gen-status-pill" tone={tone} aria-label={label}>
      {full ? label : letter}
    </Badge>
  );
  return full ? badge : <Tooltip label={label}>{badge}</Tooltip>;
}

function renderInlineTokens(
  text: string,
  tokens: InlineToken[] | undefined,
  highlightClass: string,
) {
  if (!tokens || tokens.length === 0) return text;
  if (tokens.length === 1) {
    return tokens[0].changed ? (
      <span className={highlightClass}>{tokens[0].text}</span>
    ) : (
      tokens[0].text
    );
  }
  return tokens.map((token, index) =>
    token.changed ? (
      <span key={index} className={highlightClass}>
        {token.text}
      </span>
    ) : (
      <span key={index}>{token.text}</span>
    ),
  );
}

function computeContextGaps(
  hunks: readonly DiffHunk[],
  totalOldLines: number,
  totalNewLines: number,
  hasBothSides: boolean,
): {
  beforeFirst: ContextGap | null;
  between: (ContextGap | null)[];
  afterLast: ContextGap | null;
} {
  if (!hasBothSides || hunks.length === 0) {
    return { beforeFirst: null, between: [], afterLast: null };
  }

  const first = hunks[0];
  const leadingCount = Math.min(first.oldStart - 1, first.newStart - 1);
  const beforeFirst: ContextGap | null =
    leadingCount > 0
      ? {
          key: 'gap-before-0',
          oldStart: 1,
          newStart: 1,
          count: leadingCount,
        }
      : null;

  const between: (ContextGap | null)[] = [];
  for (let i = 1; i < hunks.length; i++) {
    const prev = hunks[i - 1];
    const curr = hunks[i];
    const prevOldEnd = prev.oldStart + prev.oldLines - 1;
    const prevNewEnd = prev.newStart + prev.newLines - 1;
    const oldGap = curr.oldStart - prevOldEnd - 1;
    const newGap = curr.newStart - prevNewEnd - 1;
    const count = Math.min(oldGap, newGap);
    if (count > 0) {
      between.push({
        key: `gap-between-${i - 1}-${i}`,
        oldStart: prevOldEnd + 1,
        newStart: prevNewEnd + 1,
        count,
      });
    } else {
      between.push(null);
    }
  }

  const last = hunks[hunks.length - 1];
  const lastOldEnd = last.oldStart + last.oldLines - 1;
  const lastNewEnd = last.newStart + last.newLines - 1;
  const trailingCount = Math.min(totalOldLines - lastOldEnd, totalNewLines - lastNewEnd);
  const afterLast: ContextGap | null =
    trailingCount > 0
      ? {
          key: 'gap-after-last',
          oldStart: lastOldEnd + 1,
          newStart: lastNewEnd + 1,
          count: trailingCount,
        }
      : null;

  return { beforeFirst, between, afterLast };
}

export type GenerationPreviewViewerProps = {
  files: readonly GenerationPreviewFile[];
  selectedPath: string;
  onSelectPath: (path: string) => void;
  /** Output directory & revision scope for lazy content caching. */
  outputDirectory?: string;
  revision?: string;
  /** Monotonic instance key so a fresh re-preview with identical revision resets cached negative results. */
  previewInstanceKey?: string;
  /** True once this preview has been invalidated by a missing file or stale rejection; withdraws all delete/preserve promises. */
  previewInvalidated?: boolean;
  /** Optional structured backend stale reason surfaced inside the outdated banner when no matching error notice is visible. */
  previewInvalidationDetail?: Text | null;
  /** Optional controlled focused-file path for the explorer keyboard tooltip. */
  focusedFilePath?: string | null;
  onFocusedFilePathChange?: (path: string | null) => void;
  /** On-demand reader for removed / preserved files not eagerly loaded in inspect_prepared. */
  onLoadFileContent?: (path: string) => Promise<GenerationPreviewFileContent>;
  /** Called when an on-demand read discovers a previewed file has disappeared on disk or the preview became stale. */
  onPreviewInvalidated?: (reason: 'missing' | 'stale', path: string, detail?: Text | null) => void;
  /** Optional re-preview action surfaced inline when a standalone viewer detects missing/stale files. */
  onRepreview?: () => void;
  /** Optional diff budget override for unit testing degradation behavior. */
  diffOptions?: ComputeDiffOptions;
};

export function GenerationPreviewViewer({
  files,
  selectedPath,
  onSelectPath,
  outputDirectory = '',
  revision = '',
  previewInstanceKey = '',
  previewInvalidated = false,
  previewInvalidationDetail = null,
  focusedFilePath: controlledFocusedFilePath,
  onFocusedFilePathChange,
  onLoadFileContent,
  onPreviewInvalidated,
  onRepreview,
  diffOptions,
}: GenerationPreviewViewerProps) {
  const { t, text } = useLocale();
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>('tree');
  const [fileFilter, setFileFilter] = useState<FileFilter>('all');
  const [contentMode, setContentMode] = useState<ContentMode>('diff');
  const [diffLayout, setDiffLayout] = useState<DiffLayout>('unified');
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedGapsByFile, setExpandedGapsByFile] = useState<Record<string, ReadonlySet<string>>>(
    {},
  );
  const [uncontrolledFocusedPath, setUncontrolledFocusedPath] = useState<string | null>(null);
  const isFocusedPathControlled = controlledFocusedFilePath !== undefined;
  const focusedFilePath = isFocusedPathControlled
    ? controlledFocusedFilePath
    : uncontrolledFocusedPath;
  const explorerRef = useRef<HTMLElement | null>(null);
  const focusedFilePathRef = useRef<string | null>(focusedFilePath);
  const onFocusedFilePathChangeRef = useRef(onFocusedFilePathChange);
  const previewScope = `${outputDirectory}\0${revision}\0${previewInstanceKey}`;
  const activePreviewScopeRef = useRef(previewScope);
  const [lazyCache, setLazyCache] = useState<ScopedLazyCache>(() => ({
    scope: previewScope,
    entries: {},
  }));
  const [transientError, setTransientError] = useState<{ key: string; detail: string } | null>(
    null,
  );
  const [retryCounter, setRetryCounter] = useState(0);
  const activeRequestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const onPreviewInvalidatedRef = useRef(onPreviewInvalidated);
  const onLoadFileContentRef = useRef(onLoadFileContent);
  const onSelectPathRef = useRef(onSelectPath);
  const textRef = useRef(text);

  useLayoutEffect(() => {
    activePreviewScopeRef.current = previewScope;
    focusedFilePathRef.current = focusedFilePath;
  }, [previewScope, focusedFilePath]);

  useEffect(() => {
    onPreviewInvalidatedRef.current = onPreviewInvalidated;
    onLoadFileContentRef.current = onLoadFileContent;
    onFocusedFilePathChangeRef.current = onFocusedFilePathChange;
    onSelectPathRef.current = onSelectPath;
    textRef.current = text;
  }, [onPreviewInvalidated, onLoadFileContent, onFocusedFilePathChange, onSelectPath, text]);

  const setFocusedFilePath = useCallback(
    (next: string | null | ((current: string | null) => string | null)) => {
      const resolved = typeof next === 'function' ? next(focusedFilePathRef.current) : next;
      focusedFilePathRef.current = resolved;
      if (!isFocusedPathControlled) {
        setUncontrolledFocusedPath(resolved);
      }
      onFocusedFilePathChangeRef.current?.(resolved);
    },
    [isFocusedPathControlled],
  );

  const handleRowFocus = useCallback(
    (path: string) => setFocusedFilePath(path),
    [setFocusedFilePath],
  );
  const handleRowBlur = useCallback(
    (path: string) => setFocusedFilePath((cur) => (cur === path ? null : cur)),
    [setFocusedFilePath],
  );
  const handleRowSelect = useCallback((path: string) => onSelectPathRef.current(path), []);

  useEffect(() => {
    const el = explorerRef.current;
    if (!el) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && focusedFilePathRef.current) {
        event.preventDefault();
        event.stopPropagation();
        setFocusedFilePath(null);
      }
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [setFocusedFilePath]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const counts = useMemo(() => summarizeGenerationPreviewFiles(files), [files]);

  const effectiveFilter: FileFilter = useMemo(() => {
    if (fileFilter === 'added' && counts.added === 0) return 'all';
    if (fileFilter === 'modified' && counts.modified === 0) return 'all';
    if (fileFilter === 'removed' && counts.removed === 0) return 'all';
    if (fileFilter === 'preserved' && counts.preserved === 0) return 'all';
    return fileFilter;
  }, [fileFilter, counts]);

  const filteredFiles = useMemo(() => {
    switch (effectiveFilter) {
      case 'changed':
        return files.filter(isGenerationFileChanged);
      case 'added':
        return files.filter((item) => classifyGenerationFile(item) === 'added');
      case 'modified':
        return files.filter((item) => classifyGenerationFile(item) === 'modified');
      case 'removed':
        return files.filter((item) => classifyGenerationFile(item) === 'removed');
      case 'preserved':
        return files.filter((item) => classifyGenerationFile(item) === 'preserved');
      default:
        return files;
    }
  }, [files, effectiveFilter]);

  const treeEntries = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const activeFile = useMemo(
    () => filteredFiles.find((item) => item.path === selectedPath) ?? filteredFiles[0] ?? null,
    [filteredFiles, selectedPath],
  );
  const activeCategory = activeFile ? classifyGenerationFile(activeFile) : null;
  const activeCacheKey = activeFile ? `${previewScope}\0${activeFile.path}` : '';
  const scopedEntries = lazyCache.scope === previewScope ? lazyCache.entries : {};
  const activeLoadedEntry = activeCacheKey ? scopedEntries[activeCacheKey] : undefined;
  const activeTransientError =
    transientError && transientError.key === activeCacheKey ? transientError : null;
  const activeLazyEntry = useMemo<LazyContentEntry | undefined>(
    () =>
      activeLoadedEntry ??
      (activeTransientError ? { state: 'error', detail: activeTransientError.detail } : undefined),
    [activeLoadedEntry, activeTransientError],
  );
  const activeFilePath = activeFile?.path ?? '';
  const hasLazyLoader = Boolean(onLoadFileContent);
  const needsLazyLoad = Boolean(
    activeFile &&
    hasLazyLoader &&
    (activeCategory === 'removed' || activeCategory === 'preserved') &&
    activeFile.before === null &&
    activeFile.after === null,
  );
  const isLazyLoading = needsLazyLoad && !activeLazyEntry;

  // On-demand single-file load strictly for the currently selected removed or preserved file.
  // Transient errors are NEVER cached across selections and late responses from superseded
  // selections are discarded cleanly via request sequence tracking. Callback refs prevent
  // unrelated parent re-renders (e.g. capabilities updates) from cancelling an in-flight read.
  useEffect(() => {
    const loader = onLoadFileContentRef.current;
    if (!needsLazyLoad || !activeFilePath || !loader || activeLoadedEntry) return;
    if (activeTransientError) return;

    const seq = ++activeRequestSeqRef.current;
    const scope = previewScope;
    const key = activeCacheKey;
    const pathToRead = activeFilePath;
    let cancelled = false;

    void loader(pathToRead).then(
      (result) => {
        // Track whole-preview invalidation by preview instance (NOT per-selection
        // `cancelled`) so switching back to a cached file never swallows `missing`.
        if (!mountedRef.current || activePreviewScopeRef.current !== scope) return;
        if (result.status === 'missing') {
          onPreviewInvalidatedRef.current?.('missing', pathToRead);
        }
        if (cancelled || activeRequestSeqRef.current !== seq) return;
        setTransientError((prev) => (prev?.key === key ? null : prev));
        setLazyCache((prev) =>
          insertBoundedLazyCache(prev, scope, key, { state: 'loaded', result }),
        );
      },
      (err) => {
        if (!mountedRef.current || activePreviewScopeRef.current !== scope) return;
        const staleMessage = extractStalePreviewMessage(err);
        if (staleMessage) {
          onPreviewInvalidatedRef.current?.('stale', pathToRead, staleMessage);
          if (cancelled || activeRequestSeqRef.current !== seq) return;
          setTransientError((prev) => (prev?.key === key ? null : prev));
          setLazyCache((prev) => insertBoundedLazyCache(prev, scope, key, { state: 'stale' }));
          return;
        }
        if (cancelled || activeRequestSeqRef.current !== seq) return;
        setTransientError({ key, detail: textRef.current(errorText(err)) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [
    needsLazyLoad,
    activeFilePath,
    previewScope,
    activeCacheKey,
    activeLoadedEntry,
    activeTransientError,
    retryCounter,
  ]);

  const retryActiveLazyLoad = () => {
    if (!activeCacheKey) return;
    setTransientError(null);
    setRetryCounter((count) => count + 1);
  };

  const effectiveBefore = useMemo(() => {
    if (!activeFile) return null;
    if (activeFile.before !== null) return activeFile.before;
    if (
      activeCategory === 'removed' &&
      activeLazyEntry?.state === 'loaded' &&
      activeLazyEntry.result.status === 'text'
    ) {
      return activeLazyEntry.result.content;
    }
    return null;
  }, [activeFile, activeCategory, activeLazyEntry]);

  const effectiveAfter = useMemo(() => {
    if (!activeFile) return null;
    if (activeFile.after !== null) return activeFile.after;
    if (
      activeCategory === 'preserved' &&
      activeLazyEntry?.state === 'loaded' &&
      activeLazyEntry.result.status === 'text'
    ) {
      return activeLazyEntry.result.content;
    }
    return null;
  }, [activeFile, activeCategory, activeLazyEntry]);

  // On-demand Myers diff strictly for the currently selected file (with size & time budget protection).
  const activeDiff = useMemo(() => {
    if (!activeFile || activeCategory === 'preserved') return null;
    if (effectiveBefore === null && effectiveAfter === null) return null;
    return computeFileDiff(effectiveBefore, effectiveAfter, 3, diffOptions);
  }, [activeFile, activeCategory, effectiveBefore, effectiveAfter, diffOptions]);

  const afterLines = useMemo(() => splitNormalizedLines(effectiveAfter), [effectiveAfter]);

  const gaps = useMemo(() => {
    if (!activeFile || !activeDiff || activeDiff.degraded) {
      return { beforeFirst: null, between: [], afterLast: null };
    }
    return computeContextGaps(
      activeDiff.hunks,
      activeDiff.totalOldLines,
      activeDiff.totalNewLines,
      effectiveBefore !== null && effectiveAfter !== null,
    );
  }, [activeFile, activeDiff, effectiveBefore, effectiveAfter]);

  const activeExpandedGaps = activeFile
    ? (expandedGapsByFile[activeFile.path] ?? new Set<string>())
    : new Set<string>();

  const toggleFolder = (folderPath: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const expandGap = (filePath: string, gapKey: string) => {
    setExpandedGapsByFile((prev) => {
      const current = new Set(prev[filePath] ?? []);
      current.add(gapKey);
      return { ...prev, [filePath]: current };
    });
  };

  const renderTreeNodes = (nodes: readonly TreeEntryNode[]) =>
    nodes.map((node) => {
      if (node.kind === 'folder') {
        const expanded = !collapsedFolders.has(node.path);
        const FolderIcon = expanded ? FolderOpen : Folder;
        const allRemoved = node.removedCount > 0 && node.removedCount === node.fileCount;
        const allPreserved = node.preservedCount > 0 && node.preservedCount === node.fileCount;
        const dotClass = allRemoved
          ? 'gen-folder-dot is-removed'
          : allPreserved
            ? 'gen-folder-dot is-preserved'
            : 'gen-folder-dot';
        return (
          <div key={`dir:${node.path}`} className="gen-tree-branch">
            <Button
              variant="ghost"
              className={`gen-tree-folder${allRemoved ? ' is-removed-dir' : allPreserved ? ' is-preserved-dir' : ''}`}
              aria-expanded={expanded}
              aria-label={t('workflow.generation.toggleFolder', { name: node.name })}
              title={node.path}
              data-folder-path={node.path}
              onClick={() => toggleFolder(node.path)}
            >
              <ChevronRight
                size={iconSize.inline}
                className="collapsible-chevron"
                data-open={expanded ? 'true' : 'false'}
                aria-hidden="true"
              />
              <FolderIcon size={iconSize.inline} className="gen-folder-icon" aria-hidden="true" />
              <span className="gen-tree-label mono">{node.name}</span>
              <span
                className={`gen-folder-meta mono${allRemoved ? ' is-removed' : allPreserved ? ' is-preserved' : ''}`}
              >
                {node.changedCount > 0 || allPreserved ? (
                  <span className={dotClass} aria-hidden="true" />
                ) : null}
                {allRemoved ? `−${node.fileCount}` : node.fileCount}
              </span>
            </Button>
            <CollapsiblePanel open={expanded} className="gen-tree-children">
              {renderTreeNodes(node.children)}
            </CollapsiblePanel>
          </div>
        );
      }

      const selected = activeFile?.path === node.file.path;
      return (
        <PreviewTreeFileRow
          key={node.file.path}
          path={node.file.path}
          name={node.name}
          status={node.file.status}
          statusLabel={fileStatusLabel(node.file.status)}

          selected={selected}
          onFocusPath={handleRowFocus}
          onBlurPath={handleRowBlur}
          onSelectPath={handleRowSelect}
        />
      );
    });

  const renderContextGap = (gap: ContextGap | null) => {
    if (!gap || !activeFile) return null;
    const isExpanded = activeExpandedGaps.has(gap.key);
    if (!isExpanded) {
      return (
        <div className="gen-diff-fold-row" key={gap.key}>
          <Button
            variant="ghost"
            className="gen-diff-fold-btn"
            data-testid={`expand-gap-${gap.key}`}
            onClick={() => expandGap(activeFile.path, gap.key)}
          >
            <UnfoldVertical size={iconSize.inline} aria-hidden="true" />
            <span>{t('workflow.generation.expandContext', { count: gap.count })}</span>
          </Button>
        </div>
      );
    }

    const sliceRows = Array.from({ length: gap.count }, (_, idx) => ({
      oldLine: gap.oldStart + idx,
      newLine: gap.newStart + idx,
      text: afterLines[gap.newStart - 1 + idx] ?? '',
    }));

    return (
      <div className="gen-diff-expanded-gap" key={gap.key} data-testid={`expanded-gap-${gap.key}`}>
        {diffLayout === 'unified' ? (
          <table className="git-diff-table is-unified">
            <tbody>
              {sliceRows.map((row) => (
                <tr key={`${row.oldLine}-${row.newLine}`} className="diff-ctx">
                  <td className="ln">{row.oldLine}</td>
                  <td className="ln">{row.newLine}</td>
                  <td className="sigil"> </td>
                  <td className="code">{row.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="git-diff-table is-split">
            <tbody>
              {sliceRows.map((row) => (
                <tr key={`${row.oldLine}-${row.newLine}`}>
                  <td className="ln side-ctx">{row.oldLine}</td>
                  <td className="sigil side-ctx"> </td>
                  <td className="code side-ctx">{row.text}</td>
                  <td className="ln split-div side-ctx">{row.newLine}</td>
                  <td className="sigil side-ctx"> </td>
                  <td className="code side-ctx">{row.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  };

  const renderStageBody = () => {
    const renderOutdatedReasonDetail = () =>
      previewInvalidationDetail ? (
        <p className="gen-status-banner-detail" data-testid="gen-preview-outdated-reason">
          {text(previewInvalidationDetail)}
        </p>
      ) : null;

    const renderOutdatedBanner = () => (
      <div
        className="gen-status-banner is-outdated"
        role="status"
        data-testid="gen-preview-outdated-banner"
      >
        <TriangleAlert size={iconSize.inline} aria-hidden="true" />
        <div className="gen-status-banner-content">
          <span>{t('workflow.generation.previewOutdatedBanner')}</span>
          {previewInvalidationDetail ? (
            <span className="gen-status-banner-detail" data-testid="gen-preview-outdated-reason">
              {text(previewInvalidationDetail)}
            </span>
          ) : null}
        </div>
      </div>
    );

    if (!activeFile) {
      return (
        <div className="gen-source-wrap">
          {previewInvalidated ? renderOutdatedBanner() : null}
          <div className="gen-empty-card">
            <p className="diff-empty">
              {fileFilter === 'changed'
                ? t('workflow.generation.noChangedFiles')
                : t('workflow.generation.noMatchingFiles')}
            </p>
          </div>
        </div>
      );
    }

    if (activeCategory === 'preserved') {
      const preservedBannerKey = activeFile.path.startsWith('app/')
        ? 'workflow.generation.preservedBanner'
        : 'workflow.generation.preservedExistingBanner';
      if (activeLazyEntry?.state === 'stale') {
        return (
          <div className="gen-source-wrap">
            <div className="gen-degraded-card" role="status" data-testid="gen-preview-stale-read">
              <TriangleAlert size={iconSize.control} aria-hidden="true" />
              <div className="gen-degraded-body">
                <p>{t('workflow.generation.previewStaleRead')}</p>
                {renderOutdatedReasonDetail()}
                {onRepreview ? (
                  <Button data-testid="gen-missing-repreview" onClick={onRepreview}>
                    <RefreshCw size={iconSize.inline} aria-hidden="true" />
                    {t('action.repreviewSource')}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        );
      }
      if (activeLazyEntry?.state === 'error') {
        return (
          <div className="gen-source-wrap">
            {previewInvalidated ? renderOutdatedBanner() : null}
            <div className="gen-degraded-card" data-testid="gen-lazy-error">
              <TriangleAlert size={iconSize.control} aria-hidden="true" />
              <div className="gen-degraded-body">
                <p>{t('workflow.generation.lazyLoadFailed', { detail: activeLazyEntry.detail })}</p>
                <Button data-testid="gen-lazy-retry" onClick={retryActiveLazyLoad}>
                  <RefreshCw size={iconSize.inline} aria-hidden="true" />
                  {t('action.retryRead')}
                </Button>
              </div>
            </div>
          </div>
        );
      }
      if (activeLazyEntry?.state === 'loaded' && activeLazyEntry.result.status === 'missing') {
        return (
          <div className="gen-source-wrap">
            <div className="gen-degraded-card" role="status" data-testid="gen-preserved-missing">
              <TriangleAlert size={iconSize.control} aria-hidden="true" />
              <div className="gen-degraded-body">
                <p>{t('workflow.generation.removedMissingOnDisk')}</p>
                {renderOutdatedReasonDetail()}
                {onRepreview ? (
                  <Button data-testid="gen-missing-repreview" onClick={onRepreview}>
                    <RefreshCw size={iconSize.inline} aria-hidden="true" />
                    {t('action.repreviewSource')}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        );
      }
      if (activeLazyEntry?.state === 'loaded' && activeLazyEntry.result.status === 'binary') {
        return (
          <div className="gen-source-wrap">
            {previewInvalidated ? (
              renderOutdatedBanner()
            ) : (
              <div className="gen-status-banner is-preserved" data-testid="gen-preserved-banner">
                <ShieldCheck size={iconSize.inline} aria-hidden="true" />
                <span>{t(preservedBannerKey)}</span>
              </div>
            )}
            <div className="gen-empty-card" data-testid="gen-preserved-binary">
              <p className="diff-empty">
                {t(
                  previewInvalidated
                    ? 'workflow.generation.binaryOutdated'
                    : 'workflow.generation.preservedBinary',
                  {
                    size: formatByteSize(activeLazyEntry.result.byteSize),
                  },
                )}
              </p>
            </div>
          </div>
        );
      }
      if (activeLazyEntry?.state === 'loaded' && activeLazyEntry.result.status === 'too_large') {
        return (
          <div className="gen-source-wrap">
            {previewInvalidated ? (
              renderOutdatedBanner()
            ) : (
              <div className="gen-status-banner is-preserved" data-testid="gen-preserved-banner">
                <ShieldCheck size={iconSize.inline} aria-hidden="true" />
                <span>{t(preservedBannerKey)}</span>
              </div>
            )}
            <div className="gen-empty-card" data-testid="gen-preserved-too-large">
              <p className="diff-empty">
                {t(
                  previewInvalidated
                    ? 'workflow.generation.tooLargeOutdated'
                    : 'workflow.generation.preservedTooLarge',
                  {
                    size: formatByteSize(activeLazyEntry.result.byteSize),
                  },
                )}
              </p>
            </div>
          </div>
        );
      }
      const preservedText = effectiveAfter ?? effectiveBefore;
      return (
        <div className="gen-source-wrap">
          {previewInvalidated ? (
            renderOutdatedBanner()
          ) : (
            <div className="gen-status-banner is-preserved" data-testid="gen-preserved-banner">
              <ShieldCheck size={iconSize.inline} aria-hidden="true" />
              <span>{t(preservedBannerKey)}</span>
            </div>
          )}
          {preservedText !== null ? (
            <VirtualCodeViewer
              key={activeFile.path}
              text={preservedText}
              filePath={activeFile.path}
              label={t('workflow.generation.snapshotBefore')}
            />
          ) : isLazyLoading ? (
            <div className="gen-empty-card" data-testid="gen-lazy-loading">
              <LoaderCircle size={iconSize.control} className="sdk-spin" aria-hidden="true" />
              <p className="diff-empty">{t('workflow.generation.lazyLoading')}</p>
            </div>
          ) : (
            <div className="gen-empty-card" data-testid="gen-preserved-summary">
              <p className="diff-empty">
                {t(
                  previewInvalidated
                    ? 'workflow.generation.noContentOutdated'
                    : 'workflow.generation.preservedNoContent',
                )}
              </p>
            </div>
          )}
        </div>
      );
    }

    if (activeCategory === 'removed' && effectiveBefore === null) {
      if (isLazyLoading) {
        return (
          <div className="gen-source-wrap">
            {previewInvalidated ? (
              renderOutdatedBanner()
            ) : (
              <div className="gen-status-banner is-removed" data-testid="gen-removed-banner">
                <Trash2 size={iconSize.inline} aria-hidden="true" />
                <span>{t('workflow.generation.removedBanner')}</span>
              </div>
            )}
            <div className="gen-empty-card" data-testid="gen-lazy-loading">
              <LoaderCircle size={iconSize.control} className="sdk-spin" aria-hidden="true" />
              <p className="diff-empty">{t('workflow.generation.lazyLoading')}</p>
            </div>
          </div>
        );
      }
      if (activeLazyEntry?.state === 'stale') {
        return (
          <div className="gen-source-wrap">
            <div className="gen-degraded-card" role="status" data-testid="gen-preview-stale-read">
              <TriangleAlert size={iconSize.control} aria-hidden="true" />
              <div className="gen-degraded-body">
                <p>{t('workflow.generation.previewStaleRead')}</p>
                {renderOutdatedReasonDetail()}
                {onRepreview ? (
                  <Button data-testid="gen-missing-repreview" onClick={onRepreview}>
                    <RefreshCw size={iconSize.inline} aria-hidden="true" />
                    {t('action.repreviewSource')}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        );
      }
      if (activeLazyEntry?.state === 'error') {
        return (
          <div className="gen-source-wrap">
            {previewInvalidated ? renderOutdatedBanner() : null}
            <div className="gen-degraded-card" data-testid="gen-lazy-error">
              <TriangleAlert size={iconSize.control} aria-hidden="true" />
              <div className="gen-degraded-body">
                <p>{t('workflow.generation.lazyLoadFailed', { detail: activeLazyEntry.detail })}</p>
                <Button data-testid="gen-lazy-retry" onClick={retryActiveLazyLoad}>
                  <RefreshCw size={iconSize.inline} aria-hidden="true" />
                  {t('action.retryRead')}
                </Button>
              </div>
            </div>
          </div>
        );
      }
      if (activeLazyEntry?.state === 'loaded') {
        const loaded = activeLazyEntry.result;
        if (loaded.status === 'binary') {
          return (
            <div className="gen-source-wrap">
              {previewInvalidated ? (
                renderOutdatedBanner()
              ) : (
                <div className="gen-status-banner is-removed" data-testid="gen-removed-banner">
                  <Trash2 size={iconSize.inline} aria-hidden="true" />
                  <span>{t('workflow.generation.removedBanner')}</span>
                </div>
              )}
              <div className="gen-empty-card" data-testid="gen-removed-binary">
                <p className="diff-empty">
                  {t(
                    previewInvalidated
                      ? 'workflow.generation.binaryOutdated'
                      : 'workflow.generation.removedBinary',
                    {
                      size: formatByteSize(loaded.byteSize),
                    },
                  )}
                </p>
              </div>
            </div>
          );
        }
        if (loaded.status === 'too_large') {
          return (
            <div className="gen-source-wrap">
              {previewInvalidated ? (
                renderOutdatedBanner()
              ) : (
                <div className="gen-status-banner is-removed" data-testid="gen-removed-banner">
                  <Trash2 size={iconSize.inline} aria-hidden="true" />
                  <span>{t('workflow.generation.removedBanner')}</span>
                </div>
              )}
              <div className="gen-empty-card" data-testid="gen-removed-too-large">
                <p className="diff-empty">
                  {t(
                    previewInvalidated
                      ? 'workflow.generation.tooLargeOutdated'
                      : 'workflow.generation.removedTooLarge',
                    {
                      size: formatByteSize(loaded.byteSize),
                    },
                  )}
                </p>
              </div>
            </div>
          );
        }
        if (loaded.status === 'missing') {
          return (
            <div className="gen-source-wrap">
              <div className="gen-degraded-card" role="status" data-testid="gen-removed-missing">
                <TriangleAlert size={iconSize.control} aria-hidden="true" />
                <div className="gen-degraded-body">
                  <p>{t('workflow.generation.removedMissingOnDisk')}</p>
                  {renderOutdatedReasonDetail()}
                  {onRepreview ? (
                    <Button data-testid="gen-missing-repreview" onClick={onRepreview}>
                      <RefreshCw size={iconSize.inline} aria-hidden="true" />
                      {t('action.repreviewSource')}
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        }
      }
    }

    if (effectiveBefore === null && effectiveAfter === null) {
      return (
        <div className="gen-source-wrap">
          {previewInvalidated ? renderOutdatedBanner() : null}
          <div className="gen-empty-card">
            <p className="diff-empty">{t('workflow.generation.binary')}</p>
          </div>
        </div>
      );
    }

    if (contentMode === 'source') {
      return (
        <div className="gen-source-wrap">
          {previewInvalidated ? (
            renderOutdatedBanner()
          ) : activeCategory === 'removed' && effectiveAfter === null ? (
            <div className="gen-status-banner is-removed" data-testid="gen-removed-banner">
              <Trash2 size={iconSize.inline} aria-hidden="true" />
              <span>{t('workflow.generation.removedSourceHint')}</span>
            </div>
          ) : null}
          <VirtualCodeViewer
            key={activeFile.path}
            text={effectiveAfter ?? effectiveBefore ?? ''}
            filePath={activeFile.path}
            label={
              effectiveAfter !== null
                ? t('workflow.generation.snapshotAfter')
                : t('workflow.generation.snapshotBefore')
            }
          />
        </div>
      );
    }

    if (activeDiff?.degraded) {
      return (
        <div className="gen-source-wrap">
          {previewInvalidated ? renderOutdatedBanner() : null}
          <div className="gen-degraded-card" role="status" data-testid="gen-diff-degraded">
            <TriangleAlert size={iconSize.control} aria-hidden="true" />
            <div className="gen-degraded-body">
              <p>{t('workflow.generation.diffDegraded')}</p>
              <Button
                data-testid="gen-degraded-switch-source"
                onClick={() => setContentMode('source')}
              >
                <FileCode2 size={iconSize.inline} aria-hidden="true" />
                {t('workflow.generation.switchToFullSource')}
              </Button>
            </div>
          </div>
        </div>
      );
    }

    if (!activeDiff || activeDiff.hunks.length === 0) {
      return (
        <div className="gen-source-wrap">
          {previewInvalidated ? renderOutdatedBanner() : null}
          <div className="gen-empty-card" data-testid="gen-diff-unchanged">
            <p className="diff-empty">{t('workflow.generation.unchangedHint')}</p>
            <Button onClick={() => setContentMode('source')}>
              <FileCode2 size={iconSize.inline} aria-hidden="true" />
              {t('workflow.generation.switchToFullSource')}
            </Button>
          </div>
        </div>
      );
    }

    return (
      <>
        {previewInvalidated ? (
          renderOutdatedBanner()
        ) : activeCategory === 'removed' ? (
          <div className="gen-status-banner is-removed" data-testid="gen-removed-banner">
            <Trash2 size={iconSize.inline} aria-hidden="true" />
            <span>{t('workflow.generation.removedBanner')}</span>
          </div>
        ) : null}
        <div className="diff-file-card gen-diff-card" data-testid="gen-diff-view">
          <div className="gen-diff-subbar">
            <div
              className="diff-toolbar-group"
              role="group"
              aria-label={t('workflow.save.layoutUnified')}
            >
              <Button
                variant="ghost"
                size="sm"
                className="diff-seg-btn"
                aria-pressed={diffLayout === 'unified'}
                onClick={() => setDiffLayout('unified')}
              >
                <span>{t('workflow.save.layoutUnified')}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="diff-seg-btn"
                icon={<Columns2 size={iconSize.inline} />}
                aria-pressed={diffLayout === 'split'}
                onClick={() => setDiffLayout('split')}
              >
                <span>{t('workflow.save.layoutSplit')}</span>
              </Button>
            </div>
            <CopyText
              text={effectiveAfter ?? effectiveBefore ?? ''}
              label={t('editor.codeViewer.copyFull')}
            />
          </div>
          <div className="diff-hunks-scroll">
            {renderContextGap(gaps.beforeFirst)}
            {activeDiff.hunks.map((hunk, hunkIdx) => (
              <Fragment key={`${hunk.header}-${hunkIdx}`}>
                {hunkIdx > 0 ? renderContextGap(gaps.between[hunkIdx - 1] ?? null) : null}
                <div className="diff-hunk">
                  <div className="diff-hunk-bar mono">{hunk.header}</div>
                  {diffLayout === 'unified' ? (
                    <table className="git-diff-table is-unified">
                      <tbody>
                        {hunk.rows.map((row, rowIdx) => (
                          <tr key={rowIdx} className={`diff-${row.kind}`}>
                            <td className="ln">{row.oldLine ?? ''}</td>
                            <td className="ln">{row.newLine ?? ''}</td>
                            <td className="sigil">
                              {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
                            </td>
                            <td className="code">
                              {row.kind === 'del'
                                ? renderInlineTokens(row.text, row.tokens, 'diff-word-del')
                                : row.kind === 'add'
                                  ? renderInlineTokens(row.text, row.tokens, 'diff-word-add')
                                  : row.text}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="git-diff-table is-split">
                      <tbody>
                        {hunk.splitRows.map((pair, rowIdx) => (
                          <tr key={rowIdx}>
                            <td className={`ln side-${pair.left.kind}`}>{pair.left.line ?? ''}</td>
                            <td className={`sigil side-${pair.left.kind}`}>
                              {pair.left.kind === 'del' ? '−' : ' '}
                            </td>
                            <td className={`code side-${pair.left.kind}`}>
                              {pair.left.kind === 'del'
                                ? renderInlineTokens(
                                    pair.left.text,
                                    pair.left.tokens,
                                    'diff-word-del',
                                  )
                                : pair.left.text}
                            </td>
                            <td className={`ln split-div side-${pair.right.kind}`}>
                              {pair.right.line ?? ''}
                            </td>
                            <td className={`sigil side-${pair.right.kind}`}>
                              {pair.right.kind === 'add' ? '+' : ' '}
                            </td>
                            <td className={`code side-${pair.right.kind}`}>
                              {pair.right.kind === 'add'
                                ? renderInlineTokens(
                                    pair.right.text,
                                    pair.right.tokens,
                                    'diff-word-add',
                                  )
                                : pair.right.text}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </Fragment>
            ))}
            {renderContextGap(gaps.afterLast)}
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="gen-preview-shell" data-testid="generation-preview-viewer">
      <div className="gen-summary-bar" data-testid="gen-summary-bar">
        <div
          className="gen-filter-pills"
          role="group"
          aria-label={t('workflow.generation.filterAll', { count: counts.total })}
        >
          <Button
            size="sm"
            variant="ghost"
            className="gen-filter-chip"
            aria-pressed={effectiveFilter === 'all'}
            data-testid="gen-filter-all"
            onClick={() => setFileFilter('all')}
          >
            {t('workflow.generation.filterAll', { count: counts.total })}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="gen-filter-chip"
            aria-pressed={effectiveFilter === 'changed'}
            data-testid="gen-filter-changed"
            onClick={() => setFileFilter('changed')}
          >
            {t('workflow.generation.filterChanged', { count: counts.changed })}
          </Button>
          {counts.added > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              className="gen-filter-chip is-added"
              aria-pressed={effectiveFilter === 'added'}
              data-testid="gen-filter-added"
              onClick={() => setFileFilter('added')}
            >
              {t('workflow.generation.filterAdded', { count: counts.added })}
            </Button>
          ) : null}
          {counts.modified > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              className="gen-filter-chip is-changed"
              aria-pressed={effectiveFilter === 'modified'}
              data-testid="gen-filter-modified"
              onClick={() => setFileFilter('modified')}
            >
              {t('workflow.generation.filterModified', { count: counts.modified })}
            </Button>
          ) : null}
          {counts.removed > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              className="gen-filter-chip is-removed"
              aria-pressed={effectiveFilter === 'removed'}
              data-testid="gen-filter-removed"
              onClick={() => setFileFilter('removed')}
            >
              {t('workflow.generation.filterRemoved', { count: counts.removed })}
            </Button>
          ) : null}
          {counts.preserved > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              className="gen-filter-chip is-preserved"
              aria-pressed={effectiveFilter === 'preserved'}
              data-testid="gen-filter-preserved"
              onClick={() => setFileFilter('preserved')}
            >
              {t('workflow.generation.filterPreserved', { count: counts.preserved })}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="gen-preview-root preview-layout">
        <aside
          ref={explorerRef}
          className="gen-explorer"
          aria-label={t('workflow.generation.files')}
        >
          <div className="gen-explorer-controls">
            <div
              className="diff-toolbar-group gen-seg-group"
              role="group"
              aria-label={t('workflow.generation.viewTree')}
            >
              <Button
                variant="ghost"
                size="sm"
                className="diff-seg-btn"
                icon={<FolderTree size={iconSize.inline} />}
                aria-pressed={explorerMode === 'tree'}
                data-testid="gen-view-tree"
                onClick={() => setExplorerMode('tree')}
              >
                <span>{t('workflow.generation.viewTree')}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="diff-seg-btn"
                icon={<List size={iconSize.inline} />}
                aria-pressed={explorerMode === 'list'}
                data-testid="gen-view-list"
                onClick={() => setExplorerMode('list')}
              >
                <span>{t('workflow.generation.viewList')}</span>
              </Button>
            </div>
          </div>

          <nav className="gen-file-list" aria-label={t('workflow.generation.files')}>
            {filteredFiles.length === 0 ? (
              <p className="gen-explorer-empty">
                {fileFilter === 'changed'
                  ? t('workflow.generation.noChangedFiles')
                  : t('workflow.generation.noMatchingFiles')}
              </p>
            ) : explorerMode === 'tree' ? (
              renderTreeNodes(treeEntries)
            ) : (
              filteredFiles.map((item) => {
                const { dir, base } = splitDirAndBase(item.path);
                const selected = activeFile?.path === item.path;
                return (
                  <Button
                    key={item.path}
                    variant="ghost"
                    className="gen-list-row"
                    aria-current={selected ? 'true' : undefined}
                    aria-label={`${item.path} · ${fileStatusLabel(item.status)}`}
                    data-file-path={item.path}
                    onFocus={() => setFocusedFilePath(item.path)}
                    onBlur={() => setFocusedFilePath((cur) => (cur === item.path ? null : cur))}
                    onClick={() => onSelectPath(item.path)}
                  >
                    <FileCode2
                      size={iconSize.inline}
                      className="gen-file-icon"
                      aria-hidden="true"
                    />
                    <span className="gen-list-main" title={item.path}>
                      {renderFileName(base)}
                      {dir ? <span className="gen-list-dir mono">{dir}</span> : null}
                    </span>
                    <FileMarker status={item.status} />
                  </Button>
                );
              })
            )}
          </nav>
          {focusedFilePath ? (
            <div
              className="gen-focus-path mono"
              role="tooltip"
              data-testid="gen-explorer-focus-path"
            >
              {focusedFilePath}
            </div>
          ) : null}
        </aside>

        <section className="gen-stage">
          {activeFile ? (
            <>
              <div className="gen-file-header">
                <div className="gen-file-header-top">
                  <span className="preview-file-meta-path mono" title={activeFile.path}>
                    {activeFile.path}
                  </span>
                  <div className="gen-file-header-right">
                    <FileMarker status={activeFile.status} full />
                    {activeDiff && !activeDiff.degraded && activeDiff.hunks.length > 0 ? (
                      <span className="diff-stats mono">
                        <span className="diff-stat-add">+{activeDiff.additions}</span>
                        <span className="diff-stat-del">−{activeDiff.deletions}</span>
                      </span>
                    ) : null}
                    {activeCategory !== 'preserved' ? (
                      <div
                        className="diff-toolbar-group"
                        role="group"
                        aria-label={t('workflow.generation.modeDiff')}
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          className="diff-seg-btn"
                          icon={<FileDiff size={iconSize.inline} />}
                          aria-pressed={contentMode === 'diff'}
                          data-testid="gen-mode-diff"
                          onClick={() => setContentMode('diff')}
                        >
                          <span>{t('workflow.generation.modeDiff')}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="diff-seg-btn"
                          icon={<FileCode2 size={iconSize.inline} />}
                          aria-pressed={contentMode === 'source'}
                          data-testid="gen-mode-source"
                          onClick={() => setContentMode('source')}
                        >
                          <span>{t('workflow.generation.modeSource')}</span>
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="gen-file-meta-row">
                  <dl className="preview-file-meta-dl">
                    <div className="preview-file-meta-item">
                      <dt>{t('workflow.generation.fileOrigin')}</dt>
                      <dd data-testid="gen-file-origin">
                        {originDisplayLabel(
                          activeFile.owner,
                          t('workflow.generation.backendUnavailable'),
                        )}
                      </dd>
                    </div>
                  </dl>
                  {activeFile.producerId || activeFile.snapshotOf ? (
                    <Disclosure
                      variant="inline"
                      className="gen-tech-details"
                      label={t('workflow.generation.technicalDetails')}
                    >
                      <dl className="preview-file-meta-dl gen-tech-details-dl">
                        {activeFile.producerId ? (
                          <div className="preview-file-meta-item">
                            <dt>{t('workflow.generation.producer')}</dt>
                            <dd className="mono">{activeFile.producerId}</dd>
                          </div>
                        ) : null}
                        {activeFile.snapshotOf ? (
                          <div className="preview-file-meta-item">
                            <dt>{t('workflow.generation.snapshotSource')}</dt>
                            <dd className="mono">{activeFile.snapshotOf}</dd>
                          </div>
                        ) : null}
                      </dl>
                    </Disclosure>
                  ) : null}
                </div>
              </div>
              {renderStageBody()}
            </>
          ) : (
            renderStageBody()
          )}
        </section>
      </div>
    </div>
  );
}
