import { Button, Badge, Banner, Section } from '../../shared/ui';
import { useState } from 'react';
import {
  AlertTriangle,
  FileDiff,
  Info,
  ListTree,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { I18nKey, useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { DbcFinding, DbcNoticeSeverity } from '../../ipc/types';
import { Dialog, NoticeBanner } from '../../shared/ui/Dialog';
import { Disclosure } from '../../shared/ui/Primitives';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import { referenceCategoryKey } from './dbcDialogHelpers';

export type CanChannelRemovalTab = 'summary' | 'diff';

export type CanChannelRemovalController = Pick<
  Workbench,
  | 'busy'
  | 'canChannelRemovalDiffPath'
  | 'canChannelRemovalOpen'
  | 'canChannelRemovalPreview'
  | 'canChannelRemovalTarget'
  | 'cancelOperation'
  | 'changes'
  | 'closeCanChannelRemoval'
  | 'confirmCanChannelRemoval'
  | 'integrationInspection'
  | 'integrationUnapplied'
  | 'notice'
  | 'setCanChannelRemovalDiffPath'
> &
  Partial<Pick<Workbench, 'canChannelRemovalError' | 'openCanChannelRemoval'>>;

const DBC_REMOVE_FINDING_SEVERITY_KEY: Record<DbcNoticeSeverity, I18nKey> = {
  error: 'workflow.dbc.removeFindingSeverity.error',
  warning: 'workflow.dbc.removeFindingSeverity.warning',
  info: 'workflow.dbc.removeFindingSeverity.info',
};

function findingSubject(item: DbcFinding): string {
  if (item.messageName && item.signalName) return `${item.messageName}.${item.signalName}`;
  if (item.messageName) return item.messageName;
  if (item.signalName) return item.signalName;
  return '';
}

export function CanChannelRemovalDialog({
  controller: c,
  locale,
}: {
  controller: CanChannelRemovalController;
  locale: ReturnType<typeof useLocale>;
}) {
  const { t, text } = locale;
  const [activeTab, setActiveTab] = useState<CanChannelRemovalTab>('summary');

  if (!c.canChannelRemovalOpen) return null;

  const preview = c.canChannelRemovalPreview;
  const target = c.canChannelRemovalTarget;
  const targetName = preview?.channelName || target?.channelName || '';
  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const isLayered = Boolean(c.integrationInspection?.layers);
  const inlineError = c.canChannelRemovalError ?? (c.notice?.tone === 'error' ? c.notice : null);
  const isPreflightFailed = !preview && !c.busy;

  const blockingRefs = preview?.referenceImpacts.filter((item) => item.blocking) ?? [];
  const errorFindings = preview?.findings.filter((item) => item.severity === 'error') ?? [];
  const nonErrorFindings = preview?.findings.filter((item) => item.severity !== 'error') ?? [];
  const blockingCount =
    blockingRefs.length +
    errorFindings.length +
    (preview && !preview.canApply && blockingRefs.length === 0 && errorFindings.length === 0
      ? 1
      : 0);
  const changedFileCount = preview?.files.filter((file) => file.changed).length ?? 0;

  const selectedDiffPath =
    preview?.files.find((f) => f.path === c.canChannelRemovalDiffPath)?.path ??
    preview?.files.find((f) => f.changed)?.path ??
    preview?.files[0]?.path ??
    '';

  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
  const canConfirm = Boolean(
    !c.busy && preview && preview.canApply && blockingCount === 0 && !hasDraftChanges && !isLayered,
  );
  const canRetry = Boolean(target && c.openCanChannelRemoval);
  const retryDisabled = Boolean(c.busy || !canRetry || hasDraftChanges || isLayered);
  const retryDisabledReason =
    busyReason ??
    (hasDraftChanges
      ? t('controller.error.batchDraft')
      : isLayered
        ? t('shell.reason.layeredDbc')
        : !canRetry
          ? t('workflow.dbc.removeFailedEmpty')
          : undefined);
  const handleRetry = () => {
    if (!target || !c.openCanChannelRemoval || retryDisabled) return;
    void c.openCanChannelRemoval({
      id: target.id,
      name: target.channelName,
      clusterPath: target.clusterPath || null,
      physicalChannelPath: target.physicalChannelPath ?? null,
      adjacentChannel: target.adjacentChannel,
    });
  };

  const blockingBannerText =
    blockingRefs.length > 0 && errorFindings.length > 0
      ? t('workflow.dbc.removeBlockingBannerBoth', {
          refs: blockingRefs.length,
          errors: errorFindings.length,
        })
      : blockingRefs.length > 0
        ? t('workflow.dbc.removeBlockingBannerRefs', { count: blockingRefs.length })
        : t('workflow.dbc.removeBlockingBannerErrors', { count: Math.max(1, blockingCount) });

  const footerText = !preview
    ? isPreflightFailed
      ? t('workflow.dbc.removeFooterFailed')
      : ''
    : !preview.canApply || blockingCount > 0
      ? t('workflow.dbc.removeFooterBlocked', { count: Math.max(1, blockingCount) })
      : preview.remainingChannels === 0
        ? t('workflow.dbc.removeFooterReadyZero', {
            channel: preview.channelName,
            files: changedFileCount,
          })
        : t('workflow.dbc.removeFooterReady', {
            channel: preview.channelName,
            files: changedFileCount,
          });

  const footerBlocked = Boolean(
    isPreflightFailed || (preview && (!preview.canApply || blockingCount > 0)),
  );

  return (
    <Dialog
      size="preview"
      className="preview-split-dialog can-remove-dialog"
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      notice={isPreflightFailed ? null : c.notice}
      title={t('workflow.dbc.removeTitle', { channel: targetName || '—' })}
      onClose={c.closeCanChannelRemoval}
      footer={
        <>
          <span
            className={footerBlocked ? 'dbc-delta-footer-err' : undefined}
            data-testid="can-remove-footer-status"
          >
            {footerText}
          </span>
          <Button
            type="button"
            disabledReason={busyReason}
            disabled={Boolean(c.busy)}
            data-testid="can-remove-cancel-btn"
            onClick={c.closeCanChannelRemoval}
          >
            {preview && preview.canApply ? t('action.cancel') : t('action.close')}
          </Button>
          <Button
            icon={<Trash2 size={iconSize.inline} aria-hidden="true" />}
            type="button"
            variant="danger"
            className="can-remove-confirm-btn"
            data-testid="can-remove-confirm-btn"
            disabled={!canConfirm}
            disabledReason={
              busyReason ??
              (hasDraftChanges
                ? t('controller.error.batchDraft')
                : isLayered
                  ? t('shell.reason.layeredDbc')
                  : isPreflightFailed
                    ? t('workflow.dbc.removeFailedEmpty')
                    : footerText || t('workflow.dbc.removeFailedEmpty'))
            }
            onClick={() => void c.confirmCanChannelRemoval()}
          >
            <span>{t('action.confirmRemoveCanChannel')}</span>
          </Button>
        </>
      }
    >
      {!preview ? (
        c.busy ? (
          <div className="dbc-delta-empty-state" role="status" data-testid="can-remove-loading">
            <p>{t('workflow.dbc.removeScanning')}</p>
          </div>
        ) : (
          <div
            className="dbc-delta-empty-state can-remove-error-state"
            role="alert"
            data-testid="can-remove-error-empty"
          >
            <div className="can-remove-error-card">
              <div className="can-remove-error-head">
                <AlertTriangle size={iconSize.control} aria-hidden="true" />
                <strong>{t('workflow.dbc.removeFailedEmpty')}</strong>
              </div>
              <div className="can-remove-error-reason" data-testid="can-remove-error-reason">
                {inlineError ? (
                  <NoticeBanner notice={inlineError} />
                ) : (
                  <p className="can-remove-error-fallback">
                    {t('workflow.dbc.removeFailedFallback')}
                  </p>
                )}
              </div>
              <p className="can-remove-error-safe">{t('workflow.dbc.removeFailedNoMutation')}</p>
              {canRetry ? (
                <div className="can-remove-error-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
                    data-testid="can-remove-retry-btn"
                    disabled={retryDisabled}
                    disabledReason={retryDisabledReason}
                    onClick={handleRetry}
                  >
                    {t('workflow.dbc.removeRetry')}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        )
      ) : (
        <div className="dbc-delta-preview-body" data-testid="can-remove-preview">
          <div className="can-remove-target-strip" data-testid="can-remove-target-strip">
            <div className="can-remove-target-identity">
              <span className="role-tag role-blue">{preview.channelName}</span>
              <span className="can-remove-target-label">
                {t('workflow.dbc.removeTargetCluster')}
              </span>
              <span
                className="can-remove-target-path mono"
                title={preview.clusterPath}
                data-testid="can-remove-cluster-path"
              >
                {preview.clusterPath}
              </span>
            </div>
            <Badge
              tone={preview.remainingChannels === 0 ? 'warning' : 'neutral'}
              className={`can-remove-remaining-pill mono${preview.remainingChannels === 0 ? ' is-zero' : ''}`}
              data-testid="can-remove-remaining-badge"
            >
              {preview.remainingChannels === 0
                ? t('workflow.dbc.removeRemainingZeroBadge')
                : t('workflow.dbc.removeRemainingBadge', { count: preview.remainingChannels })}
            </Badge>
          </div>

          {!preview.canApply || blockingCount > 0 ? (
            <Banner
              tone="error"
              className="dbc-delta-blocking-banner"
              role="alert"
              data-testid="can-remove-blocking-banner"
            >
              <AlertTriangle size={iconSize.control} aria-hidden="true" />
              <span>{blockingBannerText}</span>
            </Banner>
          ) : preview.remainingChannels === 0 ? (
            <Banner
              className="can-remove-zero-banner"
              role="status"
              data-testid="can-remove-zero-channel-hint"
            >
              <Info size={iconSize.control} aria-hidden="true" />
              <span data-copy-role="standing" data-copy-key="workflow.dbc.removeZeroChannelHint">
                {t('workflow.dbc.removeZeroChannelHint')}
              </span>
            </Banner>
          ) : null}

          <div className="dbc-delta-bar">
            <div
              className="seg-group"
              role="tablist"
              aria-label={t('workflow.dbc.removeTitle', { channel: preview.channelName })}
            >
              <Button
                icon={<ListTree size={iconSize.inline} aria-hidden="true" />}
                type="button"
                role="tab"
                variant="ghost"
                size="sm"
                className={`seg-btn${activeTab === 'summary' ? ' active' : ''}`}
                aria-selected={activeTab === 'summary'}
                aria-pressed={activeTab === 'summary'}
                data-testid="can-remove-tab-summary"
                onClick={() => setActiveTab('summary')}
              >
                <span>{t('workflow.dbc.removeTabSummary')}</span>
              </Button>
              <Button
                icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
                type="button"
                role="tab"
                variant="ghost"
                size="sm"
                className={`seg-btn${activeTab === 'diff' ? ' active' : ''}`}
                aria-selected={activeTab === 'diff'}
                aria-pressed={activeTab === 'diff'}
                data-testid="can-remove-tab-diff"
                onClick={() => setActiveTab('diff')}
              >
                <span>
                  {t('workflow.dbc.removeTabDiff')} ({changedFileCount})
                </span>
              </Button>
            </div>

            <div className="dbc-delta-stats mono" data-testid="can-remove-stats">
              <span className="diff-stat-del">
                {t('workflow.dbc.removeStatFrames', { count: preview.stats.removedFrames })}
              </span>
              <span className="diff-stat-del">
                {t('workflow.dbc.removeStatSignals', { count: preview.stats.removedSignals })}
              </span>
              {preview.stats.removedSignalGroups > 0 ? (
                <span className="diff-stat-del">
                  {t('workflow.dbc.removeStatSignalGroups', {
                    count: preview.stats.removedSignalGroups,
                  })}
                </span>
              ) : null}
              <span className="diff-stat-muted">
                {t('workflow.dbc.removeStatObjects', { count: preview.stats.removedObjects })}
              </span>
            </div>
          </div>

          {activeTab === 'diff' ? (
            changedFileCount > 0 ? (
              <GitDiffViewer
                files={preview.files}
                selectedPath={selectedDiffPath}
                onSelectPath={c.setCanChannelRemovalDiffPath}
              />
            ) : (
              <div className="dbc-delta-empty-state" data-testid="can-remove-no-diff">
                <p>{t('workflow.dbc.removeNoDiffPreview')}</p>
              </div>
            )
          ) : (
            <div className="dbc-delta-summary-scroll" data-testid="can-remove-summary">
              <dl className="can-remove-metrics" data-testid="can-remove-metrics">
                <div className="can-remove-metric">
                  <dt>{t('workflow.dbc.removeMetricChannel')}</dt>
                  <dd className="mono" title={preview.channelName}>
                    {preview.channelName}
                  </dd>
                </div>
                <div className="can-remove-metric">
                  <dt>{t('workflow.dbc.removeMetricFrames')}</dt>
                  <dd className="mono is-removed">{preview.stats.removedFrames}</dd>
                </div>
                <div className="can-remove-metric">
                  <dt>{t('workflow.dbc.removeMetricSignals')}</dt>
                  <dd className="mono is-removed">{preview.stats.removedSignals}</dd>
                </div>
                <div className="can-remove-metric">
                  <dt>{t('workflow.dbc.removeMetricSignalGroups')}</dt>
                  <dd className="mono">{preview.stats.removedSignalGroups}</dd>
                </div>
                <div className="can-remove-metric">
                  <dt>{t('workflow.dbc.removeMetricObjects')}</dt>
                  <dd className="mono">{preview.stats.removedObjects}</dd>
                </div>
                <div className="can-remove-metric">
                  <dt>{t('workflow.dbc.removeMetricRemaining')}</dt>
                  <dd className="mono">{preview.remainingChannels}</dd>
                </div>
              </dl>

              {preview.referenceImpacts.length > 0 ? (
                <section
                  className={`dbc-delta-section${blockingRefs.length > 0 ? ' dbc-delta-section-error' : ''}`}
                  data-testid="can-remove-ref-impacts"
                >
                  <h3>
                    {t('workflow.dbc.removeRefImpactsHeading', {
                      count: preview.referenceImpacts.length,
                    })}
                  </h3>
                  <div className="table-wrap">
                    <table className="dbc-delta-ref-table can-remove-ref-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('workflow.dbc.removeRefColStatus')}</th>
                          <th scope="col">{t('workflow.dbc.removeRefColTarget')}</th>
                          <th scope="col">{t('workflow.dbc.removeRefColReferrer')}</th>
                          <th scope="col">{t('workflow.dbc.removeRefColReason')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.referenceImpacts.map((impact) => (
                          <tr
                            key={`${impact.referencingPath}:${impact.targetPath}:${impact.category}`}
                            data-blocking={impact.blocking ? 'true' : 'false'}
                          >
                            <td className="can-remove-ref-status">
                              <div className="can-remove-ref-badges">
                                <span className={impact.blocking ? 'status-pill-err' : 'role-tag'}>
                                  {t(referenceCategoryKey(impact.category))}
                                </span>
                                <span
                                  className={`can-remove-severity-tag ${impact.blocking ? 'is-blocking' : 'is-advisory'}`}
                                >
                                  {impact.blocking
                                    ? t('workflow.dbc.removeRefBlockingTag')
                                    : t('workflow.dbc.removeRefAdvisoryTag')}
                                </span>
                              </div>
                            </td>
                            <td className="mono dbc-delta-ref-cell" title={impact.targetPath}>
                              <strong>{impact.targetName}</strong>
                              <span className="secondary">{impact.targetPath}</span>
                            </td>
                            <td
                              className="mono dbc-delta-ref-cell"
                              title={`${impact.referencingPath} (${impact.referencingFile})`}
                            >
                              <span>{impact.referencingPath}</span>
                              <span className="secondary">{impact.referencingFile}</span>
                            </td>
                            <td className="dbc-delta-ref-reason">{text(impact.reason)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}

              {errorFindings.length > 0 ? (
                <Section
                  className="dbc-delta-section dbc-delta-section-error"
                  data-testid="can-remove-blocking-findings"
                >
                  <h3>
                    {t('workflow.dbc.removeBlockingFindingsHeading', {
                      count: errorFindings.length,
                    })}
                  </h3>
                  <ul className="can-remove-finding-list">
                    {errorFindings.map((item, idx) => {
                      const subject = findingSubject(item);
                      return (
                        <li
                          key={`${item.code}:${subject}:${idx}`}
                          className="can-remove-finding-item is-error"
                        >
                          <span className="can-remove-severity-tag is-blocking">
                            {t(DBC_REMOVE_FINDING_SEVERITY_KEY[item.severity])}
                          </span>
                          {subject ? (
                            <span className="role-tag mono" title={subject}>
                              {subject}
                            </span>
                          ) : null}
                          <span className="can-remove-finding-text">{text(item.message)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </Section>
              ) : null}

              {nonErrorFindings.length > 0 ? (
                <Section className="dbc-delta-section" data-testid="can-remove-findings">
                  <h3>
                    {t('workflow.dbc.removeFindingsHeading', {
                      count: nonErrorFindings.length,
                    })}
                  </h3>
                  <ul className="can-remove-finding-list">
                    {nonErrorFindings.map((item, idx) => {
                      const subject = findingSubject(item);
                      return (
                        <li
                          key={`${item.code}:${subject}:${idx}`}
                          className={`can-remove-finding-item is-${item.severity}`}
                        >
                          <span className={`can-remove-severity-tag is-${item.severity}`}>
                            {t(DBC_REMOVE_FINDING_SEVERITY_KEY[item.severity])}
                          </span>
                          {subject ? (
                            <span className="role-tag mono" title={subject}>
                              {subject}
                            </span>
                          ) : null}
                          <span className="can-remove-finding-text">{text(item.message)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </Section>
              ) : null}

              <section className="dbc-delta-preserved" data-testid="can-remove-preserved">
                <div className="dbc-delta-preserved-head">
                  <ShieldCheck size={iconSize.inline} aria-hidden="true" />
                  <span>{t('workflow.dbc.deltaPreservedHeading')}</span>
                </div>
                <dl className="dbc-delta-preserved-dl can-remove-preserved-dl">
                  <dt>{t('workflow.dbc.deltaPreservedChannels')}</dt>
                  <dd
                    className={preview.preserved.otherChannels.length > 0 ? 'mono' : undefined}
                    title={
                      preview.preserved.otherChannels.length > 0
                        ? preview.preserved.otherChannels.join(' · ')
                        : undefined
                    }
                  >
                    {preview.preserved.otherChannels.length > 0
                      ? preview.preserved.otherChannels.join(' · ')
                      : t('workflow.dbc.removePreservedNoOtherChannels')}
                  </dd>
                  {preview.preserved.preservedModules.length > 0 ? (
                    <>
                      <dt>{t('workflow.dbc.deltaPreservedModules')}</dt>
                      <dd className="mono" title={preview.preserved.preservedModules.join(' · ')}>
                        {preview.preserved.preservedModules.join(' · ')}
                      </dd>
                    </>
                  ) : null}
                  {preview.preserved.diagnosticFrames.length > 0 ? (
                    <>
                      <dt>{t('workflow.dbc.deltaPreservedDiagFrames')}</dt>
                      <dd className="mono" title={preview.preserved.diagnosticFrames.join(' · ')}>
                        {preview.preserved.diagnosticFrames.join(' · ')}
                      </dd>
                    </>
                  ) : null}
                </dl>
              </section>

              {preview.removedPaths.length > 0 ? (
                <div className="dbc-add-remap-section" data-testid="can-remove-paths-disclosure">
                  <Disclosure
                    label={t('workflow.dbc.removeRemovedPathsHeading', {
                      count: preview.removedPaths.length,
                    })}
                  >
                    <ul className="can-remove-path-list">
                      {preview.removedPaths.map((path) => (
                        <li key={path} className="mono" title={path}>
                          {path}
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
