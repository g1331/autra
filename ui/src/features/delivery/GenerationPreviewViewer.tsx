import { Fragment, useMemo, useState } from 'react';
import {
  ChevronRight,
  Columns2,
  FileCode2,
  FileDiff,
  Folder,
  FolderOpen,
  FolderTree,
  List,
  TriangleAlert,
  UnfoldVertical,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { GenerationPreview } from '../../ipc/types';

type GenerationPreviewFile = GenerationPreview['files'][number];
import { CollapsiblePanel } from '../../shared/ui/Collapsible';
import { CopyText } from '../../shared/ui/CopyText';
import { VirtualCodeViewer } from '../../shared/ui/VirtualCodeViewer';
import { iconSize } from '../../shared/ui/icons';
import { fileStatusLabel, ownerLabel } from '../../shared/ui/labels';
import {
  computeFileDiff,
  splitNormalizedLines,
  type ComputeDiffOptions,
  type DiffHunk,
  type InlineToken,
} from './diffEngine';

type ExplorerMode = 'tree' | 'list';
type FileFilter = 'all' | 'changed';
type ContentMode = 'diff' | 'source';
type DiffLayout = 'unified' | 'split';

type TreeFolderNode = {
  kind: 'folder';
  path: string;
  name: string;
  children: TreeEntryNode[];
  fileCount: number;
  changedCount: number;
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

export function isGenerationFileChanged(file: GenerationPreviewFile): boolean {
  return file.status !== 'unchanged';
}

function normalizeSlashPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

function splitDirAndBase(path: string): { dir: string; base: string } {
  const normalized = normalizeSlashPath(path);
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) return { dir: '', base: normalized };
  return { dir: normalized.slice(0, idx), base: normalized.slice(idx + 1) };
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
    const normalized = normalizeSlashPath(file.path);
    const segments = normalized.split('/').filter(Boolean);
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
  ): { entries: TreeEntryNode[]; fileCount: number; changedCount: number } => {
    const sortedFolders = [...folder.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
    const sortedFiles = [...folder.files].sort((a, b) => a.name.localeCompare(b.name));

    const entries: TreeEntryNode[] = [];
    let fileCount = 0;
    let changedCount = 0;

    for (const sub of sortedFolders) {
      const result = finalize(sub);
      fileCount += result.fileCount;
      changedCount += result.changedCount;
      entries.push({
        kind: 'folder',
        path: sub.path,
        name: sub.name,
        children: result.entries,
        fileCount: result.fileCount,
        changedCount: result.changedCount,
      });
    }

    for (const f of sortedFiles) {
      fileCount += 1;
      if (isGenerationFileChanged(f.file)) changedCount += 1;
      entries.push(f);
    }

    return { entries, fileCount, changedCount };
  };

  return finalize(root).entries;
}

function statusToneClass(status: string): string {
  switch (status) {
    case 'new':
    case 'added':
      return 'is-added';
    case 'changed':
    case 'modified':
      return 'is-changed';
    case 'removed':
    case 'deleted':
      return 'is-removed';
    default:
      return 'is-unchanged';
  }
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
  /** Optional diff budget override for unit testing degradation behavior. */
  diffOptions?: ComputeDiffOptions;
};

export function GenerationPreviewViewer({
  files,
  selectedPath,
  onSelectPath,
  diffOptions,
}: GenerationPreviewViewerProps) {
  const { t } = useLocale();
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>('tree');
  const [fileFilter, setFileFilter] = useState<FileFilter>('all');
  const [contentMode, setContentMode] = useState<ContentMode>('diff');
  const [diffLayout, setDiffLayout] = useState<DiffLayout>('unified');
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedGapsByFile, setExpandedGapsByFile] = useState<Record<string, ReadonlySet<string>>>(
    {},
  );

  const changedCount = useMemo(
    () => files.reduce((sum, item) => sum + (isGenerationFileChanged(item) ? 1 : 0), 0),
    [files],
  );

  const filteredFiles = useMemo(
    () => (fileFilter === 'changed' ? files.filter(isGenerationFileChanged) : files),
    [files, fileFilter],
  );

  const treeEntries = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const activeFile = useMemo(
    () => filteredFiles.find((item) => item.path === selectedPath) ?? filteredFiles[0] ?? null,
    [filteredFiles, selectedPath],
  );

  // On-demand Myers diff strictly for the currently selected file (with size & time budget protection).
  const activeDiff = useMemo(() => {
    if (!activeFile) return null;
    if (activeFile.before === null && activeFile.after === null) return null;
    return computeFileDiff(activeFile.before, activeFile.after, 3, diffOptions);
  }, [activeFile, diffOptions]);

  const afterLines = useMemo(
    () => (activeFile ? splitNormalizedLines(activeFile.after) : []),
    [activeFile],
  );

  const gaps = useMemo(() => {
    if (!activeFile || !activeDiff || activeDiff.degraded) {
      return { beforeFirst: null, between: [], afterLast: null };
    }
    return computeContextGaps(
      activeDiff.hunks,
      activeDiff.totalOldLines,
      activeDiff.totalNewLines,
      activeFile.before !== null && activeFile.after !== null,
    );
  }, [activeFile, activeDiff]);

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

  const renderTreeNodes = (nodes: readonly TreeEntryNode[], depth: number) =>
    nodes.map((node) => {
      if (node.kind === 'folder') {
        const expanded = !collapsedFolders.has(node.path);
        const FolderIcon = expanded ? FolderOpen : Folder;
        return (
          <div key={`dir:${node.path}`} className="gen-tree-branch">
            <button
              type="button"
              className="ghost-button gen-tree-folder"
              style={{ paddingLeft: `${8 + depth * 12}px` }}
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
              <span className="gen-folder-meta mono">
                {node.changedCount > 0 ? (
                  <span className="gen-folder-dot" aria-hidden="true" />
                ) : null}
                {node.fileCount}
              </span>
            </button>
            <CollapsiblePanel open={expanded} className="gen-tree-children">
              {renderTreeNodes(node.children, depth + 1)}
            </CollapsiblePanel>
          </div>
        );
      }

      const selected = activeFile?.path === node.file.path;
      return (
        <button
          key={node.file.path}
          type="button"
          className="ghost-button gen-file-row"
          style={{ paddingLeft: `${22 + depth * 12}px` }}
          aria-current={selected ? 'true' : undefined}
          title={node.file.path}
          data-file-path={node.file.path}
          onClick={() => onSelectPath(node.file.path)}
        >
          <FileCode2 size={iconSize.inline} className="gen-file-icon" aria-hidden="true" />
          <span className="gen-file-name mono">{node.name}</span>
          <span className={`gen-status-pill ${statusToneClass(node.file.status)}`}>
            {fileStatusLabel(node.file.status)}
          </span>
        </button>
      );
    });

  const renderContextGap = (gap: ContextGap | null) => {
    if (!gap || !activeFile) return null;
    const isExpanded = activeExpandedGaps.has(gap.key);
    if (!isExpanded) {
      return (
        <div className="gen-diff-fold-row" key={gap.key}>
          <button
            type="button"
            className="ghost-button gen-diff-fold-btn"
            data-testid={`expand-gap-${gap.key}`}
            onClick={() => expandGap(activeFile.path, gap.key)}
          >
            <UnfoldVertical size={iconSize.inline} aria-hidden="true" />
            <span>{t('workflow.generation.expandContext', { count: gap.count })}</span>
          </button>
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

  return (
    <div className="gen-preview-root preview-layout" data-testid="generation-preview-viewer">
      <aside className="gen-explorer" aria-label={t('workflow.generation.files')}>
        <div className="gen-explorer-controls">
          <div
            className="diff-toolbar-group gen-seg-group"
            role="group"
            aria-label={t('workflow.generation.viewTree')}
          >
            <button
              type="button"
              className="diff-seg-btn"
              aria-pressed={explorerMode === 'tree'}
              data-testid="gen-view-tree"
              onClick={() => setExplorerMode('tree')}
            >
              <FolderTree size={iconSize.inline} aria-hidden="true" />
              <span>{t('workflow.generation.viewTree')}</span>
            </button>
            <button
              type="button"
              className="diff-seg-btn"
              aria-pressed={explorerMode === 'list'}
              data-testid="gen-view-list"
              onClick={() => setExplorerMode('list')}
            >
              <List size={iconSize.inline} aria-hidden="true" />
              <span>{t('workflow.generation.viewList')}</span>
            </button>
          </div>
          <div
            className="diff-toolbar-group gen-seg-group"
            role="group"
            aria-label={t('workflow.generation.filterAll', { count: files.length })}
          >
            <button
              type="button"
              className="diff-seg-btn"
              aria-pressed={fileFilter === 'all'}
              data-testid="gen-filter-all"
              onClick={() => setFileFilter('all')}
            >
              <span>{t('workflow.generation.filterAll', { count: files.length })}</span>
            </button>
            <button
              type="button"
              className="diff-seg-btn"
              aria-pressed={fileFilter === 'changed'}
              data-testid="gen-filter-changed"
              onClick={() => setFileFilter('changed')}
            >
              <span>{t('workflow.generation.filterChanged', { count: changedCount })}</span>
            </button>
          </div>
        </div>

        <nav className="gen-file-list" aria-label={t('workflow.generation.files')}>
          {filteredFiles.length === 0 ? (
            <p className="gen-explorer-empty">{t('workflow.generation.noChangedFiles')}</p>
          ) : explorerMode === 'tree' ? (
            renderTreeNodes(treeEntries, 0)
          ) : (
            filteredFiles.map((item) => {
              const { dir, base } = splitDirAndBase(item.path);
              const selected = activeFile?.path === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  className="ghost-button gen-list-row"
                  aria-current={selected ? 'true' : undefined}
                  title={item.path}
                  data-file-path={item.path}
                  onClick={() => onSelectPath(item.path)}
                >
                  <FileCode2 size={iconSize.inline} className="gen-file-icon" aria-hidden="true" />
                  <span className="gen-list-main">
                    <span className="gen-file-name mono">{base}</span>
                    {dir ? <span className="gen-list-dir mono">{dir}</span> : null}
                  </span>
                  <span className={`gen-status-pill ${statusToneClass(item.status)}`}>
                    {fileStatusLabel(item.status)}
                  </span>
                </button>
              );
            })
          )}
        </nav>
      </aside>

      <section className="gen-stage">
        {activeFile ? (
          <>
            <div className="preview-file-meta gen-file-header">
              <div className="gen-file-header-top">
                <span className="preview-file-meta-path mono" title={activeFile.path}>
                  {activeFile.path}
                </span>
                <div className="gen-file-header-right">
                  <span className={`gen-status-pill ${statusToneClass(activeFile.status)}`}>
                    {fileStatusLabel(activeFile.status)}
                  </span>
                  {activeDiff && !activeDiff.degraded && activeDiff.hunks.length > 0 ? (
                    <span className="diff-stats mono">
                      <span className="diff-stat-add">+{activeDiff.additions}</span>
                      <span className="diff-stat-del">−{activeDiff.deletions}</span>
                    </span>
                  ) : null}
                  <div
                    className="diff-toolbar-group"
                    role="group"
                    aria-label={t('workflow.generation.modeDiff')}
                  >
                    <button
                      type="button"
                      className="diff-seg-btn"
                      aria-pressed={contentMode === 'diff'}
                      data-testid="gen-mode-diff"
                      onClick={() => setContentMode('diff')}
                    >
                      <FileDiff size={iconSize.inline} aria-hidden="true" />
                      <span>{t('workflow.generation.modeDiff')}</span>
                    </button>
                    <button
                      type="button"
                      className="diff-seg-btn"
                      aria-pressed={contentMode === 'source'}
                      data-testid="gen-mode-source"
                      onClick={() => setContentMode('source')}
                    >
                      <FileCode2 size={iconSize.inline} aria-hidden="true" />
                      <span>{t('workflow.generation.modeSource')}</span>
                    </button>
                  </div>
                </div>
              </div>
              <dl className="preview-file-meta-dl">
                <div className="preview-file-meta-item">
                  <dt>{t('workflow.generation.owner')}</dt>
                  <dd>
                    {activeFile.owner
                      ? ownerLabel(activeFile.owner)
                      : t('workflow.generation.backendUnavailable')}
                  </dd>
                </div>
                <div className="preview-file-meta-item">
                  <dt>{t('workflow.generation.producer')}</dt>
                  <dd className="mono">
                    {activeFile.producerId ?? t('workflow.generation.backendUnavailable')}
                  </dd>
                </div>
                {activeFile.snapshotOf ? (
                  <div className="preview-file-meta-item">
                    <dt>{t('workflow.generation.snapshotSource')}</dt>
                    <dd className="mono">{activeFile.snapshotOf}</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            {activeFile.before === null && activeFile.after === null ? (
              <div className="gen-empty-card">
                <p className="diff-empty">{t('workflow.generation.binary')}</p>
              </div>
            ) : contentMode === 'source' ? (
              <div className="gen-source-wrap">
                {activeFile.status === 'removed' && activeFile.after === null ? (
                  <p className="gen-removed-hint">{t('workflow.generation.removedSourceHint')}</p>
                ) : null}
                <VirtualCodeViewer
                  key={activeFile.path}
                  text={activeFile.after ?? activeFile.before ?? ''}
                  filePath={activeFile.path}
                  label={
                    activeFile.after !== null
                      ? t('workflow.generation.snapshotAfter')
                      : t('workflow.generation.snapshotBefore')
                  }
                />
              </div>
            ) : activeDiff?.degraded ? (
              <div className="gen-degraded-card" role="status" data-testid="gen-diff-degraded">
                <TriangleAlert size={iconSize.control} aria-hidden="true" />
                <div className="gen-degraded-body">
                  <p>{t('workflow.generation.diffDegraded')}</p>
                  <button
                    type="button"
                    data-testid="gen-degraded-switch-source"
                    onClick={() => setContentMode('source')}
                  >
                    <FileCode2 size={iconSize.inline} aria-hidden="true" />
                    {t('workflow.generation.switchToFullSource')}
                  </button>
                </div>
              </div>
            ) : !activeDiff || activeDiff.hunks.length === 0 ? (
              <div className="gen-empty-card" data-testid="gen-diff-unchanged">
                <p className="diff-empty">{t('workflow.generation.unchangedHint')}</p>
                <button type="button" onClick={() => setContentMode('source')}>
                  <FileCode2 size={iconSize.inline} aria-hidden="true" />
                  {t('workflow.generation.switchToFullSource')}
                </button>
              </div>
            ) : (
              <div className="diff-file-card gen-diff-card" data-testid="gen-diff-view">
                <div className="gen-diff-subbar">
                  <div
                    className="diff-toolbar-group"
                    role="group"
                    aria-label={t('workflow.save.layoutUnified')}
                  >
                    <button
                      type="button"
                      className="diff-seg-btn"
                      aria-pressed={diffLayout === 'unified'}
                      onClick={() => setDiffLayout('unified')}
                    >
                      <span>{t('workflow.save.layoutUnified')}</span>
                    </button>
                    <button
                      type="button"
                      className="diff-seg-btn"
                      aria-pressed={diffLayout === 'split'}
                      onClick={() => setDiffLayout('split')}
                    >
                      <Columns2 size={iconSize.inline} aria-hidden="true" />
                      <span>{t('workflow.save.layoutSplit')}</span>
                    </button>
                  </div>
                  <CopyText
                    text={activeFile.after ?? activeFile.before ?? ''}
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
                                  <td className={`ln side-${pair.left.kind}`}>
                                    {pair.left.line ?? ''}
                                  </td>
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
            )}
          </>
        ) : (
          <div className="gen-empty-card">
            <p className="diff-empty">{t('workflow.generation.noChangedFiles')}</p>
          </div>
        )}
      </section>
    </div>
  );
}
