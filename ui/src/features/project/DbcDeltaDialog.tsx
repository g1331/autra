import { useState } from 'react';
import {
  AlertTriangle,
  FileDiff,
  FolderOpen,
  GitCompareArrows,
  ListTree,
  ShieldCheck,
} from 'lucide-react';
import type { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type {
  DbcDeltaChangeKind,
  DbcFieldDiff,
  DbcMessageDelta,
  DbcReferenceCategory,
} from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { Dialog } from '../../shared/ui/Dialog';
import { Disclosure } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';

type DeltaTab = 'summary' | 'diff';

function formatCanIdHex(canId: number, extended: boolean): string {
  const width = extended ? 8 : 3;
  return `0x${canId.toString(16).toUpperCase().padStart(width, '0')}`;
}

function deltaKindClass(kind: DbcDeltaChangeKind): string {
  if (kind === 'added') return 'is-added';
  if (kind === 'removed') return 'is-removed';
  return 'is-modified';
}

function deltaKindSigil(kind: DbcDeltaChangeKind): string {
  if (kind === 'added') return '+';
  if (kind === 'removed') return '−';
  return '~';
}

function referenceCategoryKey(category: DbcReferenceCategory): string {
  return `workflow.dbc.deltaRefCat.${category}`;
}

function fieldLabel(field: string, t: ReturnType<typeof useLocale>['t']): string {
  const key = `workflow.dbc.deltaField.${field}`;
  const translated = t(key);
  return translated === key ? field : translated;
}

function renderFieldDiffs(fields: readonly DbcFieldDiff[], t: ReturnType<typeof useLocale>['t']) {
  if (!fields.length) return null;
  return (
    <ul className="dbc-delta-field-diffs">
      {fields.map((diff) => (
        <li key={`${diff.field}:${diff.before}:${diff.after}`} className="dbc-delta-field-chip">
          <span className="dbc-delta-field-name">{fieldLabel(diff.field, t)}</span>
          <span className="mono dbc-delta-val-del" title={diff.before}>
            {diff.before || '—'}
          </span>
          <span className="dbc-delta-arrow" aria-hidden="true">
            →
          </span>
          <span className="mono dbc-delta-val-add" title={diff.after}>
            {diff.after || '—'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function renderMessageRow(msg: DbcMessageDelta, t: ReturnType<typeof useLocale>['t']) {
  const idLabel = formatCanIdHex(msg.canId, msg.extended);
  const dirLabel = msg.direction === 'rx' ? 'Rx' : msg.direction === 'tx' ? 'Tx' : '—';
  return (
    <div
      key={`${msg.kind}:${msg.extended}:${msg.canId}:${msg.name}`}
      className={`dbc-delta-msg-row ${deltaKindClass(msg.kind)}`}
      data-testid={`dbc-delta-msg-${msg.name}`}
    >
      <div className="dbc-delta-msg-head">
        <span className={`dbc-delta-badge ${deltaKindClass(msg.kind)}`}>
          {deltaKindSigil(msg.kind)} {t(`workflow.dbc.deltaKind.${msg.kind}`)}
        </span>
        <span className="dbc-delta-msg-name mono" title={msg.name}>
          {msg.previousName ? `${msg.previousName} → ${msg.name}` : msg.name}
        </span>
        <span className="dbc-delta-msg-meta mono">
          <span>{idLabel}</span>
          <span>{msg.extended ? '29-bit' : '11-bit'}</span>
          <span>{msg.fd ? `FD ${msg.dlc}B` : `${msg.dlc}B`}</span>
          <span className="role-tag">{dirLabel}</span>
        </span>
      </div>
      {renderFieldDiffs(msg.fields, t)}
      {msg.signals.length > 0 ? (
        <ul className="dbc-delta-sig-list">
          {msg.signals.map((sig) => (
            <li
              key={`${sig.kind}:${sig.name}:${sig.startBit}`}
              className={`dbc-delta-sig-row ${deltaKindClass(sig.kind)}`}
            >
              <div className="dbc-delta-sig-head">
                <span className={`dbc-delta-sig-tag ${deltaKindClass(sig.kind)}`}>
                  {deltaKindSigil(sig.kind)}
                </span>
                <span className="dbc-delta-sig-name mono" title={sig.name}>
                  {sig.previousName ? `${sig.previousName} → ${sig.name}` : sig.name}
                </span>
                <span className="dbc-delta-sig-pos mono">
                  bit {sig.startBit} · {sig.bitLength}b
                </span>
              </div>
              {renderFieldDiffs(sig.fields, t)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export type DbcDeltaController = Pick<
  Workbench,
  | 'busy'
  | 'cancelOperation'
  | 'chooseDbcDeltaFile'
  | 'closeDbcDeltaUpdate'
  | 'confirmDbcDeltaUpdate'
  | 'dbcDeltaChannels'
  | 'dbcDeltaDiffPath'
  | 'dbcDeltaEcuNode'
  | 'dbcDeltaOpen'
  | 'dbcDeltaPath'
  | 'dbcDeltaPreview'
  | 'dbcDeltaPreviewInputs'
  | 'dbcDeltaTargetChannel'
  | 'native'
  | 'notice'
  | 'previewDbcDeltaUpdate'
  | 'setDbcDeltaDiffPath'
  | 'setDbcDeltaEcuNode'
  | 'setDbcDeltaPath'
  | 'setDbcDeltaTargetChannel'
>;

export function DbcDeltaDialog({
  controller: c,
  locale,
}: {
  controller: DbcDeltaController;
  locale: ReturnType<typeof useLocale>;
}) {
  const { t, text } = locale;
  const [activeTab, setActiveTab] = useState<DeltaTab>('summary');

  if (!c.dbcDeltaOpen) return null;

  const preview = c.dbcDeltaPreview;
  const channelNameCounts = new Map<string, number>();
  for (const ch of c.dbcDeltaChannels) {
    channelNameCounts.set(ch.channelName, (channelNameCounts.get(ch.channelName) ?? 0) + 1);
  }
  const channelOptions = c.dbcDeltaChannels.map((ch) => {
    const disambiguate = (channelNameCounts.get(ch.channelName) ?? 0) > 1;
    const prefix = disambiguate ? `${ch.channelName} · ${ch.clusterPath}` : ch.channelName;
    return {
      value: ch.clusterPath,
      label: `${prefix} (${ch.fdEnabled ? 'CAN FD · ' : ''}${Math.round(ch.nominalBitrate / 1000)} kbps · ${ch.frameCount})`,
    };
  });

  const ecuNodes = preview?.availableEcuNodes ?? [];
  const ecuOptions = ecuNodes.length
    ? ecuNodes.map((node) => ({ value: node, label: node }))
    : c.dbcDeltaEcuNode
      ? [{ value: c.dbcDeltaEcuNode, label: c.dbcDeltaEcuNode }]
      : [];

  const blockingRefs = preview?.referenceImpacts.filter((item) => item.blocking) ?? [];
  const blockingCount = blockingRefs.length + (preview?.conflicts.length ?? 0);
  const changedFileCount = preview?.files.filter((file) => file.changed).length ?? 0;

  const previewMatchesInputs = Boolean(
    preview &&
    c.dbcDeltaTargetChannel.trim() ===
      (c.dbcDeltaPreviewInputs?.targetChannel ?? preview.clusterPath).trim() &&
    c.dbcDeltaPath.trim() === (c.dbcDeltaPreviewInputs?.dbcPath ?? preview.dbcPath).trim() &&
    c.dbcDeltaPath.trim().length > 0 &&
    c.dbcDeltaEcuNode.trim() === (c.dbcDeltaPreviewInputs?.ecuNode ?? preview.ecuNode).trim(),
  );

  const footerText = !preview
    ? ''
    : blockingCount > 0
      ? t('workflow.dbc.deltaFooterBlocked', { count: blockingCount })
      : !preview.hasChanges
        ? t('workflow.dbc.deltaFooterNoChanges')
        : t('workflow.dbc.deltaFooterReady', { files: changedFileCount });

  const canConfirm = Boolean(
    !c.busy &&
    preview &&
    previewMatchesInputs &&
    preview.canApply &&
    preview.hasChanges &&
    blockingCount === 0,
  );
  const selectedDiffPath =
    preview?.files.find((f) => f.path === c.dbcDeltaDiffPath)?.path ??
    preview?.files.find((f) => f.changed)?.path ??
    preview?.files[0]?.path ??
    '';

  return (
    <Dialog
      size="preview"
      className="preview-split-dialog dbc-delta-dialog"
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      notice={c.notice}
      title={t('workflow.dbc.deltaTitle')}
      onClose={c.closeDbcDeltaUpdate}
      footer={
        <>
          <span className={blockingCount > 0 ? 'dbc-delta-footer-err' : undefined}>
            {footerText}
          </span>
          <button type="button" disabled={Boolean(c.busy)} onClick={c.closeDbcDeltaUpdate}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="primary-button"
            data-testid="dbc-delta-confirm-btn"
            disabled={!canConfirm}
            onClick={() => void c.confirmDbcDeltaUpdate()}
          >
            {t('action.confirmMerge')}
          </button>
        </>
      }
    >
      <div className="preview-banner">
        <p className="preview-banner-note">{t('workflow.dbc.deltaSubtitle')}</p>
      </div>

      {/* Top configuration strip (strictly Radix SelectField, zero native <select>) */}
      <div className="dbc-delta-controls">
        <div className="dbc-delta-field">
          <span className="dbc-delta-label">{t('workflow.dbc.deltaTargetChannel')}</span>
          <SelectField
            name="dbcDeltaTargetChannel"
            ariaLabel={t('workflow.dbc.deltaTargetChannel')}
            placeholder={t('workflow.dbc.deltaSelectChannel')}
            value={c.dbcDeltaTargetChannel}
            options={channelOptions}
            disabled={Boolean(c.busy) || channelOptions.length === 0}
            onValueChange={(nextChannel) => {
              c.setDbcDeltaTargetChannel(nextChannel);
              if (c.dbcDeltaPath.trim()) {
                void c.previewDbcDeltaUpdate({ targetChannel: nextChannel });
              }
            }}
          />
        </div>

        <div className="dbc-delta-field dbc-delta-field-path">
          <label htmlFor="dbc-delta-path-input" className="dbc-delta-label">
            {t('workflow.dbc.deltaFilePath')}
          </label>
          <div className="path-picker">
            <input
              id="dbc-delta-path-input"
              data-testid="dbc-delta-path-input"
              value={displayPath(c.dbcDeltaPath)}
              placeholder={t('workflow.dbc.deltaFilePlaceholder')}
              disabled={Boolean(c.busy)}
              onChange={(event) => c.setDbcDeltaPath(event.target.value)}
            />
            <button
              type="button"
              disabled={!c.native || Boolean(c.busy)}
              onClick={() => void c.chooseDbcDeltaFile()}
            >
              <FolderOpen size={iconSize.control} aria-hidden="true" />
              {t('action.browse')}
            </button>
          </div>
        </div>

        <div className="dbc-delta-field dbc-delta-field-ecu">
          <span className="dbc-delta-label">{t('workflow.dbc.deltaEcuNode')}</span>
          <div className="dbc-delta-ecu-row">
            <SelectField
              name="dbcDeltaEcuNode"
              ariaLabel={t('workflow.dbc.deltaEcuNode')}
              placeholder={t('workflow.dbc.deltaSelectEcuNode')}
              value={c.dbcDeltaEcuNode}
              options={ecuOptions}
              disabled={Boolean(c.busy) || ecuOptions.length === 0}
              onValueChange={(nextEcu) => {
                c.setDbcDeltaEcuNode(nextEcu);
                if (c.dbcDeltaPath.trim() && c.dbcDeltaTargetChannel.trim()) {
                  void c.previewDbcDeltaUpdate({ ecuNode: nextEcu });
                }
              }}
            />
            <button
              type="button"
              data-testid="dbc-delta-compare-btn"
              disabled={
                Boolean(c.busy) || !c.dbcDeltaTargetChannel.trim() || !c.dbcDeltaPath.trim()
              }
              onClick={() => void c.previewDbcDeltaUpdate()}
            >
              <GitCompareArrows size={iconSize.control} aria-hidden="true" />
              {t('action.compareDbcDelta')}
            </button>
          </div>
        </div>
      </div>

      {!preview ? (
        <div className="dbc-delta-empty-state" data-testid="dbc-delta-empty">
          <p>{t('workflow.dbc.deltaEmptyPrompt')}</p>
        </div>
      ) : (
        <div className="dbc-delta-preview-body" data-testid="dbc-delta-preview">
          {blockingCount > 0 ? (
            <div
              className="dbc-delta-blocking-banner"
              role="alert"
              data-testid="dbc-delta-blocking-banner"
            >
              <AlertTriangle size={iconSize.control} aria-hidden="true" />
              <span>{t('workflow.dbc.deltaBlockingBanner', { count: blockingCount })}</span>
            </div>
          ) : null}

          <div className="dbc-delta-bar">
            <div
              className="diff-toolbar-group"
              role="tablist"
              aria-label={t('workflow.dbc.deltaTitle')}
            >
              <button
                type="button"
                role="tab"
                className="diff-seg-btn"
                aria-selected={activeTab === 'summary'}
                aria-pressed={activeTab === 'summary'}
                data-testid="dbc-delta-tab-summary"
                onClick={() => setActiveTab('summary')}
              >
                <ListTree size={iconSize.inline} aria-hidden="true" />
                <span>{t('workflow.dbc.deltaTabSummary')}</span>
              </button>
              <button
                type="button"
                role="tab"
                className="diff-seg-btn"
                aria-selected={activeTab === 'diff'}
                aria-pressed={activeTab === 'diff'}
                data-testid="dbc-delta-tab-diff"
                onClick={() => setActiveTab('diff')}
              >
                <FileDiff size={iconSize.inline} aria-hidden="true" />
                <span>
                  {t('workflow.dbc.deltaTabDiff')} ({changedFileCount})
                </span>
              </button>
            </div>

            <div className="dbc-delta-stats mono">
              {preview.stats.addedMessages > 0 ? (
                <span className="diff-stat-add">
                  {t('workflow.dbc.deltaStatAddedMsg', { count: preview.stats.addedMessages })}
                </span>
              ) : null}
              {preview.stats.modifiedMessages > 0 ? (
                <span className="dbc-delta-stat-mod">
                  {t('workflow.dbc.deltaStatModMsg', { count: preview.stats.modifiedMessages })}
                </span>
              ) : null}
              {preview.stats.removedMessages > 0 ? (
                <span className="diff-stat-del">
                  {t('workflow.dbc.deltaStatRemMsg', { count: preview.stats.removedMessages })}
                </span>
              ) : null}
              {preview.stats.addedSignals > 0 ? (
                <span className="diff-stat-add">
                  {t('workflow.dbc.deltaStatAddedSig', { count: preview.stats.addedSignals })}
                </span>
              ) : null}
              {preview.stats.modifiedSignals > 0 ? (
                <span className="dbc-delta-stat-mod">
                  {t('workflow.dbc.deltaStatModSig', { count: preview.stats.modifiedSignals })}
                </span>
              ) : null}
              {preview.stats.removedSignals > 0 ? (
                <span className="diff-stat-del">
                  {t('workflow.dbc.deltaStatRemSig', { count: preview.stats.removedSignals })}
                </span>
              ) : null}
              <span className="diff-stat-muted">
                {t('workflow.dbc.deltaStatUnchanged', {
                  messages: preview.stats.unchangedMessages,
                  signals: preview.stats.unchangedSignals,
                })}
              </span>
            </div>
          </div>

          {activeTab === 'diff' ? (
            <GitDiffViewer
              files={preview.files}
              selectedPath={selectedDiffPath}
              onSelectPath={c.setDbcDeltaDiffPath}
            />
          ) : (
            <div className="dbc-delta-summary-scroll">
              {preview.referenceImpacts.length > 0 ? (
                <section
                  className="dbc-delta-section dbc-delta-section-error"
                  data-testid="dbc-delta-ref-impacts"
                >
                  <h3>
                    {t('workflow.dbc.deltaRefImpactsHeading', {
                      count: preview.referenceImpacts.length,
                    })}
                  </h3>
                  <div className="table-wrap">
                    <table className="dbc-delta-ref-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('workflow.dbc.deltaRefColCategory')}</th>
                          <th scope="col">{t('workflow.dbc.deltaRefColTarget')}</th>
                          <th scope="col">{t('workflow.dbc.deltaRefColReferrer')}</th>
                          <th scope="col">{t('workflow.dbc.deltaRefColReason')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.referenceImpacts.map((impact) => (
                          <tr key={`${impact.referencingPath}:${impact.targetPath}`}>
                            <td className="dbc-delta-ref-cat">
                              <span className="status-pill-err">
                                {t(referenceCategoryKey(impact.category))}
                              </span>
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

              {preview.conflicts.length > 0 ? (
                <section
                  className="dbc-delta-section dbc-delta-section-error"
                  data-testid="dbc-delta-conflicts"
                >
                  <h3>
                    {t('workflow.dbc.deltaConflictsHeading', { count: preview.conflicts.length })}
                  </h3>
                  <ul className="dbc-delta-finding-list">
                    {preview.conflicts.map((item, idx) => (
                      <li key={`${item.code}:${idx}`}>{text(item.message)}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section className="dbc-delta-section">
                <h3>{t('workflow.dbc.deltaMessagesHeading')}</h3>
                {!preview.hasChanges ? (
                  <p className="dbc-delta-noop" data-testid="dbc-delta-noop">
                    {t('workflow.dbc.deltaNoSemanticChanges')}
                  </p>
                ) : (
                  <div className="dbc-delta-msg-list">
                    {preview.messages.map((msg) => renderMessageRow(msg, t))}
                  </div>
                )}
              </section>

              <section className="dbc-delta-preserved" data-testid="dbc-delta-preserved">
                <div className="dbc-delta-preserved-head">
                  <ShieldCheck size={iconSize.inline} aria-hidden="true" />
                  <span>{t('workflow.dbc.deltaPreservedHeading')}</span>
                </div>
                <dl className="dbc-delta-preserved-dl">
                  {preview.preserved.preservedModules.length > 0 ? (
                    <>
                      <dt>{t('workflow.dbc.deltaPreservedModules')}</dt>
                      <dd className="mono">{preview.preserved.preservedModules.join(' · ')}</dd>
                    </>
                  ) : null}
                  {preview.preserved.otherChannels.length > 0 ? (
                    <>
                      <dt>{t('workflow.dbc.deltaPreservedChannels')}</dt>
                      <dd className="mono">{preview.preserved.otherChannels.join(' · ')}</dd>
                    </>
                  ) : null}
                  {preview.preserved.diagnosticFrames.length > 0 ? (
                    <>
                      <dt>{t('workflow.dbc.deltaPreservedDiagFrames')}</dt>
                      <dd className="mono">{preview.preserved.diagnosticFrames.join(' · ')}</dd>
                    </>
                  ) : null}
                </dl>
              </section>

              {preview.unsupportedItems.length > 0 ? (
                <div className="dbc-delta-unsupported">
                  <Disclosure
                    label={t('workflow.dbc.deltaUnsupportedHeading', {
                      count: preview.unsupportedItems.length,
                    })}
                  >
                    <ul className="dbc-delta-finding-list">
                      {preview.unsupportedItems.map((item, idx) => (
                        <li key={`${item.code}:${idx}`}>{text(item.message)}</li>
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
