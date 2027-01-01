import { Fragment, useId, useMemo, useState } from 'react';
import { FileCode2, FileDiff, ListChecks, RefreshCw, TriangleAlert } from 'lucide-react';
import { message, type useLocale } from '../../i18n';
import { editorScopeKeys } from '../../i18n/editors';
import type { Workbench } from '../../app/useWorkbench';
import { Dialog, NoticeBanner } from '../../shared/ui/Dialog';
import {
  CopyInline,
  Disclosure,
  EmptyState,
  KeyValueList,
  KeyValueRow,
} from '../../shared/ui/Primitives';
import { Badge, Button } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import {
  buildRemediationImpactRows,
  buildSkippedFixRows,
  canReplanRemediationPreview,
  extractPreviewDiffFiles,
  getRemediationApplyBlockReason,
  groupRemediationFileDiffs,
  REMEDIATION_OP_LABEL_KEYS,
  type RemediationPreviewSession,
} from './remediationPreview';

function renderBreakablePath(value: string) {
  if (!value.includes('/')) return value;
  const parts = value.split('/');
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? (
        <>
          /<wbr />
        </>
      ) : null}
      {part}
    </Fragment>
  ));
}

type RemediationDialogController = Pick<
  Workbench,
  | 'applyRemediationPreview'
  | 'busy'
  | 'cancelOperation'
  | 'cancelRemediationPreview'
  | 'notice'
  | 'remediationPreview'
  | 'remediationPreviewError'
> &
  Partial<
    Pick<
      Workbench,
      | 'actionReason'
      | 'capabilities'
      | 'changes'
      | 'integrationUnapplied'
      | 'planDiagnosticFixes'
      | 'projection'
      | 'unapplied'
      | 'updateInstalling'
    >
  >;

type PreviewTab = 'impacts' | 'files';

function RemediationPreviewDialogInner({
  c,
  session,
  locale,
}: {
  c: RemediationDialogController;
  session: RemediationPreviewSession;
  locale: ReturnType<typeof useLocale>;
}) {
  const { t, text } = locale;
  const [activeTab, setActiveTab] = useState<PreviewTab>('impacts');
  const [selectedDiffPath, setSelectedDiffPath] = useState('');
  const tabsBaseId = useId();
  const { preview } = session;

  const impactRows = useMemo(
    () => buildRemediationImpactRows(session, c.projection, t, text),
    [session, c.projection, t, text],
  );
  const fileGroups = useMemo(
    () => groupRemediationFileDiffs(impactRows, c.projection),
    [impactRows, c.projection],
  );
  const skippedRows = useMemo(
    () => buildSkippedFixRows(preview.skipped, session.diagnostics, c.projection, text),
    [preview.skipped, session.diagnostics, c.projection, text],
  );
  const rawDiffFiles = useMemo(
    () => extractPreviewDiffFiles(preview.changePreview),
    [preview.changePreview],
  );

  const hasRawDiffFiles = Boolean(rawDiffFiles && rawDiffFiles.length > 0);
  const fileCount = hasRawDiffFiles ? rawDiffFiles!.length : fileGroups.length;
  const filesTabLabel = hasRawDiffFiles
    ? t('workflow.remediation.tabFiles', { count: fileCount })
    : t('workflow.remediation.tabChangesByFile', { count: fileCount });
  const applicableCount = preview.changeSet.changes.length;
  const canApply = applicableCount > 0;
  const unappliedCount = c.changes?.length ?? (c.unapplied ? 1 : 0);
  const guardInput = {
    session,
    busy: c.busy,
    updateInstalling: c.updateInstalling,
    editActionReason: c.actionReason ? c.actionReason('edit') : undefined,
    capabilities: c.capabilities,
    projection: c.projection,
    unappliedCount,
    integrationUnapplied: c.integrationUnapplied,
  };
  const applyBlock = getRemediationApplyBlockReason(guardInput);
  const applyDisabled = applyBlock !== null;
  const applyDisabledReason = applyBlock ? text(applyBlock.reason) : undefined;
  const showReplan = canReplanRemediationPreview({
    ...guardInput,
    canPlan: typeof c.planDiagnosticFixes === 'function',
    selectionsCount: session.selections.length,
  });

  const footerSummary =
    applyBlock?.kind === 'stale'
      ? t('workflow.remediation.footerStale')
      : applyBlock?.kind === 'permission'
        ? t('workflow.remediation.footerPermissionLost')
        : applyBlock?.kind === 'drafts'
          ? t('shell.reason.draft')
          : !canApply
            ? t('workflow.remediation.footerAllSkipped', { skipped: skippedRows.length })
            : skippedRows.length > 0
              ? t('workflow.remediation.footerSummaryWithSkipped', {
                  applied: applicableCount,
                  skipped: skippedRows.length,
                })
              : t('workflow.remediation.footerSummary', { applied: applicableCount });

  const resolvedDiffPath =
    rawDiffFiles?.find((file) => file.path === selectedDiffPath)?.path ??
    rawDiffFiles?.[0]?.path ??
    '';

  const impactsTabId = `${tabsBaseId}-impacts-tab`;
  const filesTabId = `${tabsBaseId}-files-tab`;
  const impactsPanelId = `${tabsBaseId}-impacts-panel`;
  const filesPanelId = `${tabsBaseId}-files-panel`;

  // If an explicit fail-closed apply error occurred, render it prominently at the top of the
  // dialog body and suppress duplicate Dialog.notice rendering of the same error.
  const dialogNotice = c.remediationPreviewError ? null : c.notice;
  const passiveBlockNotice =
    !c.remediationPreviewError &&
    (applyBlock?.kind === 'stale' ||
      applyBlock?.kind === 'permission' ||
      applyBlock?.kind === 'drafts')
      ? {
          tone: applyBlock.kind === 'permission' ? ('error' as const) : ('warning' as const),
          text:
            applyBlock.kind === 'stale'
              ? message('workflow.remediation.staleBannerText')
              : applyBlock.kind === 'permission'
                ? message('workflow.remediation.permissionLostBannerText')
                : message('shell.reason.draft'),
        }
      : null;

  return (
    <Dialog
      size="preview"
      className="remediation-preview-dialog"
      notice={dialogNotice}
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      title={
        session.mode === 'batch'
          ? t('workflow.remediation.batchTitle')
          : t('workflow.remediation.title')
      }
      onClose={() => c.cancelRemediationPreview()}
      footer={
        <>
          <span data-testid="remediation-footer-summary">{footerSummary}</span>
          <Button
            variant="secondary"
            data-testid="remediation-cancel-btn"
            disabled={Boolean(c.busy)}
            disabledReason={c.busy ? text(c.busy) : undefined}
            onClick={() => c.cancelRemediationPreview()}
          >
            {t('action.cancel')}
          </Button>
          {showReplan ? (
            <Button
              variant="secondary"
              data-testid="remediation-replan-btn"
              icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
              onClick={() => void c.planDiagnosticFixes?.(session.selections, session.mode)}
            >
              {t('action.replanFixes')}
            </Button>
          ) : null}
          <Button
            variant="primary"
            className="primary-button"
            data-testid="remediation-apply-btn"
            disabled={applyDisabled}
            disabledReason={applyDisabledReason}
            onClick={() => void c.applyRemediationPreview()}
          >
            {t('action.apply')}
          </Button>
        </>
      }
    >
      {c.remediationPreviewError ? (
        <div className="remediation-apply-error" data-testid="remediation-preview-error">
          <NoticeBanner notice={c.remediationPreviewError} />
        </div>
      ) : passiveBlockNotice ? (
        <div
          className="remediation-apply-error"
          data-testid="remediation-stale-banner"
          data-copy-role="diagnostic"
        >
          <NoticeBanner notice={passiveBlockNotice} />
        </div>
      ) : null}

      <div className="remediation-summary-bar" data-testid="remediation-summary-bar">
        <div className="remediation-summary-chips">
          <Badge tone={applicableCount > 0 ? 'info' : 'neutral'}>
            {t('workflow.remediation.summaryPlanned', { count: impactRows.length })}
          </Badge>
          <Badge tone="neutral">
            {t('workflow.remediation.summaryFiles', { count: fileCount })}
          </Badge>
          {skippedRows.length > 0 ? (
            <Badge tone="warning" data-testid="remediation-skipped-count-badge">
              {t('workflow.remediation.summarySkipped', { count: skippedRows.length })}
            </Badge>
          ) : null}
        </div>
        <div
          className="remediation-view-tabs"
          role="tablist"
          aria-label={t('workflow.remediation.tabsLabel')}
          data-testid="remediation-preview-tabs"
        >
          <Button
            id={impactsTabId}
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={activeTab === 'impacts'}
            aria-controls={impactsPanelId}
            className="remediation-tab-btn"
            data-testid="remediation-tab-impacts"
            icon={<ListChecks size={iconSize.inline} aria-hidden="true" />}
            onClick={() => setActiveTab('impacts')}
          >
            {t('workflow.remediation.tabImpacts', { count: impactRows.length })}
          </Button>
          <Button
            id={filesTabId}
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={activeTab === 'files'}
            aria-controls={filesPanelId}
            className="remediation-tab-btn"
            data-testid="remediation-tab-files"
            icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
            onClick={() => setActiveTab('files')}
          >
            {filesTabLabel}
          </Button>
        </div>
      </div>

      {skippedRows.length > 0 ? (
        <section
          className="remediation-skipped-section"
          data-testid="remediation-skipped-section"
          aria-labelledby={`${tabsBaseId}-skipped-heading`}
        >
          <header className="remediation-skipped-header">
            <TriangleAlert size={iconSize.inline} aria-hidden="true" />
            <h3 id={`${tabsBaseId}-skipped-heading`}>
              {t('workflow.remediation.skippedTitle', { count: skippedRows.length })}
            </h3>
          </header>
          <div
            className="remediation-skipped-list"
            role="region"
            aria-label={t('workflow.remediation.skippedTitle', { count: skippedRows.length })}
            tabIndex={0}
          >
            {skippedRows.map((item) => (
              <div
                key={item.key}
                className="remediation-skipped-item"
                data-testid="remediation-skipped-item"
                data-skip-reason={item.reason}
              >
                <div className="remediation-skipped-item-head">
                  <Badge
                    tone={item.reason === 'conflictingWrite' ? 'error' : 'warning'}
                    className="remediation-skip-badge"
                  >
                    {t(item.reasonLabelKey)}
                  </Badge>
                  <span className="remediation-skipped-target mono">
                    {item.diagnosticCode ? `${item.diagnosticCode} · ` : ''}
                    {item.diagnosticTarget ?? item.diagnosticId}
                  </span>
                  {item.actionId ? (
                    <span className="remediation-skipped-action mono">
                      {t('workflow.remediation.skippedAction')}: {item.actionId}
                    </span>
                  ) : null}
                </div>
                <p className="remediation-skipped-message" data-copy-role="diagnostic">
                  {item.message}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {activeTab === 'impacts' ? (
        <section
          id={impactsPanelId}
          role="tabpanel"
          aria-labelledby={impactsTabId}
          className="remediation-panel"
          data-testid="remediation-panel-impacts"
        >
          {impactRows.length > 0 ? (
            <div
              className="table-wrap remediation-impacts-wrap"
              role="region"
              aria-label={t('workflow.remediation.tabImpacts', { count: impactRows.length })}
              tabIndex={0}
            >
              <table
                className="change-preview-table remediation-impacts-table"
                data-testid="remediation-impacts-table"
              >
                <colgroup>
                  <col className="col-remediation-object" />
                  <col className="col-remediation-kind" />
                  <col className="col-remediation-before" />
                  <col className="col-remediation-after" />
                  <col className="col-remediation-rationale" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">{t('workflow.batch.objectChangeId')}</th>
                    <th scope="col">{t('workflow.remediation.changeKind')}</th>
                    <th scope="col">{t('workflow.batch.before')}</th>
                    <th scope="col">{t('workflow.batch.after')}</th>
                    <th scope="col">{t('workflow.remediation.rationale')}</th>
                  </tr>
                </thead>
                <tbody>
                  {impactRows.map((row) => (
                    <tr key={row.key} data-testid="remediation-impact-row">
                      <td className="change-impact-object-cell">
                        <span className="change-impact-path mono" title={row.path}>
                          {renderBreakablePath(row.path)}
                        </span>
                        {row.fieldLabel ? (
                          <span className="change-impact-field" title={row.paramDefinitionId}>
                            {row.fieldLabel}
                          </span>
                        ) : null}
                      </td>
                      <td className="change-impact-kind-cell">
                        <div className="remediation-kind-stack">
                          <Badge
                            tone={row.incoming ? 'warning' : 'neutral'}
                            className={`change-impact-badge${row.incoming ? ' is-incoming' : ''}`}
                          >
                            {row.incoming
                              ? t('workflow.batch.incoming')
                              : t(REMEDIATION_OP_LABEL_KEYS[row.opKind])}
                          </Badge>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`change-impact-value mono${row.before.muted ? ' is-muted' : ''}${row.before.text.includes('/') ? ' is-path' : ''}`}
                          title={row.before.title ?? row.before.text}
                        >
                          {renderBreakablePath(row.before.text)}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`change-impact-value mono${row.after.muted ? ' is-muted' : ''}${row.after.text.includes('/') ? ' is-path' : ''}`}
                          title={row.after.title ?? row.after.text}
                        >
                          {renderBreakablePath(row.after.text)}
                        </span>
                      </td>
                      <td className="remediation-rationale-cell">
                        {row.rationale ? (
                          <span className="remediation-rationale-text" data-copy-role="diagnostic">
                            {row.rationale}
                          </span>
                        ) : (
                          <span className="change-impact-value is-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState compact title={t('workflow.remediation.noApplicableChanges')} />
          )}

          {preview.changePreview.diagnostics.map((issue, index) => (
            <p
              key={`${issue.code}-${index}`}
              className={issue.severity === 'error' ? 'error-text' : 'field-help'}
              data-copy-role="diagnostic"
            >
              {t(editorScopeKeys[issue.scope])} · {issue.code} · {text(issue.message)} ·{' '}
              {text(issue.remedy)}
            </p>
          ))}

          {canApply ? (
            <div className="change-fingerprints" data-testid="remediation-preview-fingerprints">
              <Disclosure label={t('workflow.batch.technicalFingerprints')}>
                <KeyValueList>
                  <KeyValueRow label={t('workflow.batch.inputFingerprintLabel')}>
                    <CopyInline value={preview.changePreview.inputFingerprint} />
                  </KeyValueRow>
                  <KeyValueRow label={t('workflow.batch.definitionFingerprintLabel')}>
                    <CopyInline value={preview.changePreview.definitionFingerprint} />
                  </KeyValueRow>
                  <KeyValueRow label={t('workflow.batch.confirmationRevisionLabel')}>
                    <CopyInline value={preview.changePreview.changeRevision} />
                  </KeyValueRow>
                </KeyValueList>
              </Disclosure>
            </div>
          ) : null}
        </section>
      ) : (
        <section
          id={filesPanelId}
          role="tabpanel"
          aria-labelledby={filesTabId}
          className="remediation-panel remediation-files-panel"
          data-testid="remediation-panel-files"
        >
          {rawDiffFiles && rawDiffFiles.length > 0 ? (
            <GitDiffViewer
              files={rawDiffFiles}
              selectedPath={resolvedDiffPath}
              onSelectPath={setSelectedDiffPath}
            />
          ) : fileGroups.length > 0 ? (
            <>
              <div
                className="remediation-file-diff-list"
                data-testid="remediation-file-diff-list"
                role="region"
                aria-label={filesTabLabel}
                tabIndex={0}
              >
                {fileGroups.map((group) => (
                  <article
                    key={group.sourceId}
                    className="remediation-file-diff-card"
                    data-testid="remediation-file-diff-card"
                  >
                    <header className="remediation-file-diff-head">
                      <span className="remediation-file-diff-title mono" title={group.filePath}>
                        <FileCode2 size={iconSize.inline} aria-hidden="true" />
                        <span>{group.displayFilePath}</span>
                      </span>
                      <div className="remediation-file-diff-stats">
                        <span className="diff-stat-del mono">-{group.entries.length}</span>
                        <span className="diff-stat-add mono">+{group.entries.length}</span>
                        <Badge tone="neutral">
                          {t('workflow.remediation.fileChangeCount', {
                            count: group.entries.length,
                          })}
                        </Badge>
                      </div>
                    </header>
                    <div className="remediation-file-diff-hunks">
                      {group.entries.map((entry) => (
                        <div key={entry.key} className="remediation-file-diff-hunk">
                          <div className="remediation-file-diff-hunk-head mono">
                            @@ {entry.path}
                            {entry.fieldLabel ? ` · ${entry.fieldLabel}` : ''} @@
                          </div>
                          <div className="remediation-file-diff-line is-del mono">
                            <span className="remediation-diff-sign" aria-hidden="true">
                              -
                            </span>
                            <span className="remediation-diff-text">{entry.before.text}</span>
                          </div>
                          <div className="remediation-file-diff-line is-add mono">
                            <span className="remediation-diff-sign" aria-hidden="true">
                              +
                            </span>
                            <span className="remediation-diff-text">{entry.after.text}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
              <p className="field-help remediation-file-diff-info" data-copy-role="detail">
                {t('workflow.remediation.fileDiffFooterInfo')}
              </p>
            </>
          ) : (
            <EmptyState compact title={t('workflow.remediation.noFileChanges')} />
          )}
        </section>
      )}
    </Dialog>
  );
}

export function renderRemediationPreview(
  c: RemediationDialogController,
  locale: ReturnType<typeof useLocale>,
) {
  if (!c.remediationPreview) return null;
  return <RemediationPreviewDialogInner c={c} session={c.remediationPreview} locale={locale} />;
}
