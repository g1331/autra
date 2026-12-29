import { useMemo, useState } from 'react';
import { AlertTriangle, Columns2, FileCode2, FileDiff, Info, ListTree } from 'lucide-react';
import { Button } from '../../shared/ui/Button';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import { iconSize } from '../../shared/ui/icons';
import {
  computeFileDiff,
  extractSemanticChanges,
  type ComputeDiffOptions,
  type FileDiffResult,
  type InlineToken,
} from './diffEngine';

export type SaveDiffFile = {
  path: string;
  changed: boolean;
  before: string | null;
  after: string | null;
};

export type NonHunkChangeKind = 'line-endings' | 'empty-added' | 'empty-deleted';

/**
 * Strictly compares raw `before` / `after` content and existence (`null` vs `""`)
 * without normalizing line endings, matching backend disk persistence rules.
 */
export function hasSaveFileContentChange(file: SaveDiffFile): boolean {
  if (!file.changed) return false;
  if (file.before === undefined && file.after === undefined) return true;
  if (file.before === null && file.after === null) return false;
  return file.before !== file.after;
}

export function detectNonHunkChange(
  file: SaveDiffFile,
  diff: FileDiffResult,
): NonHunkChangeKind | null {
  if (!hasSaveFileContentChange(file) || diff.degraded || diff.hunks.length > 0) {
    return null;
  }
  if (file.before === null && file.after === '') return 'empty-added';
  if (file.before === '' && file.after === null) return 'empty-deleted';
  if (
    typeof file.before === 'string' &&
    typeof file.after === 'string' &&
    file.before !== file.after
  ) {
    return 'line-endings';
  }
  return null;
}

export function hasEffectiveFileDiff(file: SaveDiffFile, diff: FileDiffResult): boolean {
  if (!hasSaveFileContentChange(file)) return false;
  if (file.before === undefined && file.after === undefined) return true;
  if (diff.degraded) return true;
  if (diff.additions > 0 || diff.deletions > 0 || diff.hunks.length > 0) return true;
  return detectNonHunkChange(file, diff) !== null;
}

export type GitDiffViewerMode = 'arxml-save' | 'external-disk-change';

type ViewMode = 'diff' | 'summary';
type DiffLayout = 'unified' | 'split';

function renderTokens(text: string, tokens: InlineToken[] | undefined, highlightClass: string) {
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

export function GitDiffViewer({
  files,
  selectedPath,
  onSelectPath,
  mode = 'arxml-save',
  excludesUnsavedDrafts = false,
  diffOptions,
}: {
  files: readonly SaveDiffFile[];
  selectedPath: string;
  onSelectPath: (path: string) => void;
  mode?: GitDiffViewerMode;
  excludesUnsavedDrafts?: boolean;
  diffOptions?: ComputeDiffOptions;
}) {
  const { t } = useLocale();
  const isExternalDiskChange = mode === 'external-disk-change';
  const [viewMode, setViewMode] = useState<ViewMode>('diff');
  const [layout, setLayout] = useState<DiffLayout>('unified');
  const [changedOnly, setChangedOnly] = useState(true);
  const effectiveViewMode: ViewMode = isExternalDiskChange ? 'diff' : viewMode;

  const analyzed = useMemo(
    () =>
      files.map((file) => {
        const diff = computeFileDiff(file.before, file.after, 3, diffOptions);
        const semantic = isExternalDiskChange
          ? []
          : extractSemanticChanges(file.before, file.after, diff);
        const nonHunkChange = detectNonHunkChange(file, diff);
        const effectiveChanged = hasEffectiveFileDiff(file, diff);
        return { file, diff, semantic, nonHunkChange, effectiveChanged };
      }),
    [files, isExternalDiskChange, diffOptions],
  );

  const changedFiles = analyzed.filter((entry) => entry.effectiveChanged);
  const navEntries = changedOnly ? changedFiles : analyzed;
  const activeEntry =
    navEntries.find((entry) => entry.file.path === selectedPath) ?? navEntries[0] ?? null;

  const degradedChangedCount = changedFiles.filter((item) => Boolean(item.diff.degraded)).length;
  const exactChangedCount = changedFiles.length - degradedChangedCount;
  const allChangedNonHunkOnly =
    changedFiles.length > 0 &&
    degradedChangedCount === 0 &&
    changedFiles.every((item) => item.nonHunkChange !== null);

  const totalAdditions = changedFiles.reduce(
    (sum, item) => sum + (item.diff.degraded ? 0 : item.diff.additions),
    0,
  );
  const totalDeletions = changedFiles.reduce(
    (sum, item) => sum + (item.diff.degraded ? 0 : item.diff.deletions),
    0,
  );

  const fileStatusBadge = (file: SaveDiffFile, effectiveChanged: boolean) => {
    if (isExternalDiskChange) {
      if (file.before === null && file.after !== null) return t('workflow.externalDiff.added');
      if (file.before !== null && file.after === null) return t('workflow.externalDiff.missing');
      return effectiveChanged ? t('workflow.externalDiff.modified') : t('workflow.save.unchanged');
    }
    if (file.before === null && file.after !== null) return t('workflow.save.newFile');
    if (file.before !== null && file.after === null) return t('workflow.save.deletedFile');
    return effectiveChanged ? t('workflow.save.changed') : t('workflow.save.unchanged');
  };

  const nonHunkNoticeText = (kind: NonHunkChangeKind) => {
    if (kind === 'line-endings') return t('workflow.save.lineEndingOnly');
    if (kind === 'empty-added') {
      return isExternalDiskChange
        ? t('workflow.externalDiff.emptyFileAdded')
        : t('workflow.save.emptyFileAdded');
    }
    return isExternalDiskChange
      ? t('workflow.externalDiff.emptyFileDeleted')
      : t('workflow.save.emptyFileDeleted');
  };

  return (
    <div className="git-diff-viewer" data-testid="git-diff-viewer" data-diff-mode={mode}>
      {isExternalDiskChange ? (
        <div className="diff-context-banner" data-testid="git-diff-context-banner">
          <div className="diff-context-main">
            <span className="diff-context-title">
              <FileDiff size={iconSize.inline} aria-hidden="true" />
              <span>{t('workflow.externalDiff.title')}</span>
            </span>
            <span className="diff-context-direction" data-testid="git-diff-direction">
              {t('workflow.externalDiff.direction')}
            </span>
          </div>
          {excludesUnsavedDrafts ? (
            <div className="diff-context-notice" role="note" data-testid="git-diff-unsaved-notice">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              <span>{t('workflow.externalDiff.excludesUnsavedDrafts')}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="diff-toolbar">
        {!isExternalDiskChange ? (
          <div className="diff-toolbar-group" role="group" aria-label={t('workflow.save.modeDiff')}>
            <Button
              variant="ghost"
              size="sm"
              className="diff-seg-btn"
              icon={<FileDiff size={iconSize.inline} />}
              aria-pressed={effectiveViewMode === 'diff'}
              onClick={() => setViewMode('diff')}
            >
              <span>{t('workflow.save.modeDiff')}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="diff-seg-btn"
              icon={<ListTree size={iconSize.inline} />}
              aria-pressed={effectiveViewMode === 'summary'}
              onClick={() => setViewMode('summary')}
            >
              <span>{t('workflow.save.modeSummary')}</span>
            </Button>
          </div>
        ) : null}

        {effectiveViewMode === 'diff' ? (
          <div
            className="diff-toolbar-group"
            role="group"
            aria-label={t('workflow.save.layoutUnified')}
          >
            <Button
              variant="ghost"
              size="sm"
              className="diff-seg-btn"
              aria-pressed={layout === 'unified'}
              onClick={() => setLayout('unified')}
            >
              <span>{t('workflow.save.layoutUnified')}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="diff-seg-btn"
              icon={<Columns2 size={iconSize.inline} />}
              aria-pressed={layout === 'split'}
              onClick={() => setLayout('split')}
            >
              <span>{t('workflow.save.layoutSplit')}</span>
            </Button>
          </div>
        ) : null}

        <div className="diff-toolbar-meta">
          <Button
            variant="ghost"
            className="diff-filter-toggle"
            aria-pressed={changedOnly}
            onClick={() => setChangedOnly((prev) => !prev)}
          >
            {changedOnly ? t('workflow.save.showChangedOnly') : t('workflow.save.showAllFiles')}
          </Button>
          {degradedChangedCount > 0 ? (
            exactChangedCount === 0 ? (
              <span className="diff-stats mono" data-testid="git-diff-toolbar-stats">
                <span className="diff-stat-muted" data-testid="git-diff-toolbar-degraded">
                  {t('workflow.save.statsUnavailable', { count: degradedChangedCount })}
                </span>
              </span>
            ) : (
              <span className="diff-stats mono" data-testid="git-diff-toolbar-stats">
                <span className="diff-stat-muted" data-testid="git-diff-toolbar-partial">
                  {t('workflow.save.statsPartial', {
                    counted: exactChangedCount,
                    total: changedFiles.length,
                  })}
                </span>
                <span className="diff-stat-add">+{totalAdditions}</span>
                <span className="diff-stat-del">−{totalDeletions}</span>
              </span>
            )
          ) : !allChangedNonHunkOnly ? (
            <span className="diff-stats mono" data-testid="git-diff-toolbar-stats">
              <span className="diff-stat-add">+{totalAdditions}</span>
              <span className="diff-stat-del">−{totalDeletions}</span>
            </span>
          ) : null}
        </div>
      </div>

      <div className="preview-layout git-diff-layout">
        <nav aria-label={t('workflow.save.files')} className="diff-file-nav">
          {navEntries.length === 0 ? (
            <p className="diff-empty" data-testid="git-diff-empty-changed">
              {t('workflow.save.noChangedFiles')}
            </p>
          ) : (
            navEntries.map(({ file, diff, nonHunkChange, effectiveChanged }) => {
              const shown = displayPath(file.path);
              const fileName = shown.split(/[\\/]/).at(-1) ?? shown;
              return (
                <Button
                  key={file.path}
                  variant="ghost"
                  className="diff-file-nav-item"
                  aria-current={activeEntry?.file.path === file.path ? 'true' : undefined}
                  title={shown}
                  onClick={() => onSelectPath(file.path)}
                >
                  <span className="diff-file-nav-main">
                    <FileCode2 size={iconSize.inline} aria-hidden="true" />
                    <span className="diff-file-nav-name mono">{fileName}</span>
                  </span>
                  <span className="diff-file-nav-badges mono">
                    {effectiveChanged ? (
                      diff.degraded ? (
                        <span className="diff-stat-muted" data-testid="git-diff-nav-degraded">
                          {fileStatusBadge(file, effectiveChanged)}
                        </span>
                      ) : nonHunkChange === 'line-endings' ? (
                        <span className="diff-stat-muted" data-testid="git-diff-nav-line-endings">
                          CRLF ↔ LF
                        </span>
                      ) : nonHunkChange !== null ? (
                        <span className="diff-stat-muted" data-testid="git-diff-nav-empty-file">
                          {fileStatusBadge(file, effectiveChanged)}
                        </span>
                      ) : (
                        <>
                          <span className="diff-stat-add">+{diff.additions}</span>
                          <span className="diff-stat-del">−{diff.deletions}</span>
                        </>
                      )
                    ) : (
                      <span className="diff-stat-muted">{t('workflow.save.unchanged')}</span>
                    )}
                  </span>
                </Button>
              );
            })
          )}
        </nav>

        <section className="diff-stage">
          {activeEntry ? (
            <div className="diff-file-card">
              <header className="diff-file-head">
                <span className="diff-file-path mono" title={displayPath(activeEntry.file.path)}>
                  {displayPath(activeEntry.file.path)}
                </span>
                <span className="diff-file-head-right">
                  <span className="role-tag" data-testid="git-diff-file-status">
                    {fileStatusBadge(activeEntry.file, activeEntry.effectiveChanged)}
                  </span>
                  {activeEntry.effectiveChanged &&
                  !activeEntry.diff.degraded &&
                  !activeEntry.nonHunkChange &&
                  activeEntry.diff.hunks.length > 0 ? (
                    <span className="diff-stats mono" data-testid="git-diff-file-stats">
                      <span className="diff-stat-add">+{activeEntry.diff.additions}</span>
                      <span className="diff-stat-del">−{activeEntry.diff.deletions}</span>
                    </span>
                  ) : null}
                </span>
              </header>

              {activeEntry.diff.degraded ? (
                <div className="diff-degraded-notice" role="status" data-testid="git-diff-degraded">
                  <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                  <p>
                    {activeEntry.diff.degraded === 'timeout'
                      ? t('workflow.save.diffDegradedTimeout')
                      : t('workflow.save.diffDegradedSize')}
                  </p>
                </div>
              ) : activeEntry.nonHunkChange ? (
                <div
                  className="diff-info-notice"
                  role="status"
                  data-testid="git-diff-non-hunk-change"
                >
                  <Info size={iconSize.inline} aria-hidden="true" />
                  <p>{nonHunkNoticeText(activeEntry.nonHunkChange)}</p>
                </div>
              ) : !activeEntry.effectiveChanged || activeEntry.diff.hunks.length === 0 ? (
                <p className="diff-empty">{t('workflow.save.noDiffChanges')}</p>
              ) : effectiveViewMode === 'summary' ? (
                activeEntry.semantic.length > 0 ? (
                  <div className="table-wrap">
                    <table className="diff-summary-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('workflow.save.summaryTarget')}</th>
                          <th scope="col">{t('workflow.save.summaryBefore')}</th>
                          <th scope="col">{t('workflow.save.summaryAfter')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeEntry.semantic.map((item) => (
                          <tr key={item.key}>
                            <td className="mono" title={`${item.target} · ${item.field}`}>
                              <strong>{item.target}</strong>
                              <span className="secondary"> · {item.field}</span>
                            </td>
                            <td className="mono diff-cell-del">{item.before ?? '—'}</td>
                            <td className="mono diff-cell-add">{item.after ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="diff-empty">{t('workflow.save.summaryEmpty')}</p>
                )
              ) : (
                <div className="diff-hunks-scroll">
                  {activeEntry.diff.hunks.map((hunk, hunkIdx) => (
                    <div key={`${hunk.header}-${hunkIdx}`} className="diff-hunk">
                      <div className="diff-hunk-bar mono">{hunk.header}</div>
                      {layout === 'unified' ? (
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
                                    ? renderTokens(row.text, row.tokens, 'diff-word-del')
                                    : row.kind === 'add'
                                      ? renderTokens(row.text, row.tokens, 'diff-word-add')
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
                                    ? renderTokens(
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
                                    ? renderTokens(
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
                  ))}
                </div>
              )}
            </div>
          ) : changedOnly && analyzed.length > 0 ? (
            <div
              className="diff-file-card diff-empty-stage"
              data-testid="git-diff-no-changed-stage"
            >
              <p className="diff-empty">{t('workflow.save.noChangedFilesEmpty')}</p>
              <div className="diff-empty-actions">
                <Button variant="secondary" size="sm" onClick={() => setChangedOnly(false)}>
                  {t('workflow.save.showAllFiles')}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
