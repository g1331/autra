import { useMemo, useState } from 'react';
import { Columns2, FileCode2, FileDiff, ListTree } from 'lucide-react';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import { iconSize } from '../../shared/ui/icons';
import { computeFileDiff, extractSemanticChanges, type InlineToken } from './diffEngine';

export type SaveDiffFile = {
  path: string;
  changed: boolean;
  before: string | null;
  after: string | null;
};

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
}: {
  files: readonly SaveDiffFile[];
  selectedPath: string;
  onSelectPath: (path: string) => void;
}) {
  const { t } = useLocale();
  const [viewMode, setViewMode] = useState<ViewMode>('diff');
  const [layout, setLayout] = useState<DiffLayout>('unified');
  const [changedOnly, setChangedOnly] = useState(true);

  const analyzed = useMemo(
    () =>
      files.map((file) => {
        const diff = computeFileDiff(file.before, file.after);
        const semantic = extractSemanticChanges(file.before, file.after, diff);
        return { file, diff, semantic };
      }),
    [files],
  );

  const changedFiles = analyzed.filter((entry) => entry.file.changed);
  const navEntries = changedOnly && changedFiles.length > 0 ? changedFiles : analyzed;
  const activeEntry =
    analyzed.find((entry) => entry.file.path === selectedPath) ??
    navEntries[0] ??
    analyzed[0] ??
    null;

  const totalAdditions = analyzed.reduce((sum, item) => sum + item.diff.additions, 0);
  const totalDeletions = analyzed.reduce((sum, item) => sum + item.diff.deletions, 0);

  return (
    <div className="git-diff-viewer" data-testid="git-diff-viewer">
      <div className="diff-toolbar">
        <div className="diff-toolbar-group" role="group" aria-label={t('workflow.save.modeDiff')}>
          <button
            type="button"
            className="diff-seg-btn"
            aria-pressed={viewMode === 'diff'}
            onClick={() => setViewMode('diff')}
          >
            <FileDiff size={iconSize.inline} aria-hidden="true" />
            <span>{t('workflow.save.modeDiff')}</span>
          </button>
          <button
            type="button"
            className="diff-seg-btn"
            aria-pressed={viewMode === 'summary'}
            onClick={() => setViewMode('summary')}
          >
            <ListTree size={iconSize.inline} aria-hidden="true" />
            <span>{t('workflow.save.modeSummary')}</span>
          </button>
        </div>

        {viewMode === 'diff' ? (
          <div
            className="diff-toolbar-group"
            role="group"
            aria-label={t('workflow.save.layoutUnified')}
          >
            <button
              type="button"
              className="diff-seg-btn"
              aria-pressed={layout === 'unified'}
              onClick={() => setLayout('unified')}
            >
              <span>{t('workflow.save.layoutUnified')}</span>
            </button>
            <button
              type="button"
              className="diff-seg-btn"
              aria-pressed={layout === 'split'}
              onClick={() => setLayout('split')}
            >
              <Columns2 size={iconSize.inline} aria-hidden="true" />
              <span>{t('workflow.save.layoutSplit')}</span>
            </button>
          </div>
        ) : null}

        <div className="diff-toolbar-meta">
          <button
            type="button"
            className="ghost-button diff-filter-toggle"
            aria-pressed={changedOnly}
            onClick={() => setChangedOnly((prev) => !prev)}
          >
            {changedOnly ? t('workflow.save.showChangedOnly') : t('workflow.save.showAllFiles')}
          </button>
          <span className="diff-stats mono">
            <span className="diff-stat-add">+{totalAdditions}</span>
            <span className="diff-stat-del">−{totalDeletions}</span>
          </span>
        </div>
      </div>

      <div className="preview-layout git-diff-layout">
        <nav aria-label={t('workflow.save.files')} className="diff-file-nav">
          {navEntries.map(({ file, diff }) => {
            const shown = displayPath(file.path);
            const fileName = shown.split(/[\\/]/).at(-1) ?? shown;
            return (
              <button
                type="button"
                key={file.path}
                className="ghost-button diff-file-nav-item"
                aria-current={activeEntry?.file.path === file.path ? 'true' : undefined}
                title={shown}
                onClick={() => onSelectPath(file.path)}
              >
                <span className="diff-file-nav-main">
                  <FileCode2 size={iconSize.inline} aria-hidden="true" />
                  <span className="diff-file-nav-name mono">{fileName}</span>
                </span>
                <span className="diff-file-nav-badges mono">
                  {file.changed ? (
                    <>
                      <span className="diff-stat-add">+{diff.additions}</span>
                      <span className="diff-stat-del">−{diff.deletions}</span>
                    </>
                  ) : (
                    <span className="diff-stat-muted">{t('workflow.save.unchanged')}</span>
                  )}
                </span>
              </button>
            );
          })}
        </nav>

        <section className="diff-stage">
          {activeEntry ? (
            <div className="diff-file-card">
              <header className="diff-file-head">
                <span className="diff-file-path mono" title={displayPath(activeEntry.file.path)}>
                  {displayPath(activeEntry.file.path)}
                </span>
                <span className="diff-file-head-right">
                  <span className="role-tag">
                    {activeEntry.file.before === null && activeEntry.file.after !== null
                      ? t('workflow.save.newFile')
                      : activeEntry.file.before !== null && activeEntry.file.after === null
                        ? t('workflow.save.deletedFile')
                        : activeEntry.file.changed
                          ? t('workflow.save.changed')
                          : t('workflow.save.unchanged')}
                  </span>
                  <span className="diff-stats mono">
                    <span className="diff-stat-add">+{activeEntry.diff.additions}</span>
                    <span className="diff-stat-del">−{activeEntry.diff.deletions}</span>
                  </span>
                </span>
              </header>

              {!activeEntry.file.changed || activeEntry.diff.hunks.length === 0 ? (
                <p className="diff-empty">{t('workflow.save.noDiffChanges')}</p>
              ) : viewMode === 'summary' ? (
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
          ) : null}
        </section>
      </div>
    </div>
  );
}
