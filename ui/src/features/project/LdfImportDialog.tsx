import { Button, FilterBar, Card } from '../../shared/ui';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FileDiff,
  FolderOpen,
  Info,
  ListTree,
  RefreshCw,
} from 'lucide-react';
import type { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { LdfWorkspaceDiagnostic } from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { CopyText, Dialog } from '../../shared/ui/Dialog';
import { Disclosure } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import { isLdfPreviewBusy, serializeLdfImportRequest } from '../editing/linActions';

type LdfTab = 'summary' | 'diff' | 'source';

export type LdfImportDialogController = Pick<
  Workbench,
  | 'applyLdfImport'
  | 'busy'
  | 'cancelOperation'
  | 'chooseLdfFile'
  | 'closeLdfImport'
  | 'ldfImportDiffPath'
  | 'ldfImportOpen'
  | 'ldfImportPreview'
  | 'ldfImportPreviewKey'
  | 'ldfImportReloadNeeded'
  | 'ldfImportRequest'
  | 'notice'
  | 'previewLdfImport'
  | 'reloadAfterLdfImport'
  | 'setLdfImportDiffPath'
  | 'updateLdfImportRequest'
>;

export function LdfImportDialog({
  controller: c,
  locale,
}: {
  controller: LdfImportDialogController;
  locale: ReturnType<typeof useLocale>;
}) {
  const { t, text } = locale;
  const [activeTab, setActiveTab] = useState<LdfTab>('summary');
  const [showFullPath, setShowFullPath] = useState(false);
  const [highlightLine, setHighlightLine] = useState<number | null>(null);

  const preview = c.ldfImportPreview;
  const request = c.ldfImportRequest;
  const currentKey = useMemo(() => serializeLdfImportRequest(request), [request]);
  const previewMatchesInputs = Boolean(
    preview && request.ldfPath.trim().length > 0 && currentKey === c.ldfImportPreviewKey,
  );

  const diagnosticsBySeverity = useMemo(() => {
    const errors: LdfWorkspaceDiagnostic[] = [];
    const warnings: LdfWorkspaceDiagnostic[] = [];
    const infos: LdfWorkspaceDiagnostic[] = [];
    for (const diag of preview?.diagnostics ?? []) {
      if (diag.severity === 'error') errors.push(diag);
      else if (diag.severity === 'warning') warnings.push(diag);
      else infos.push(diag);
    }
    return { errors, warnings, infos };
  }, [preview]);

  if (!c.ldfImportOpen) return null;

  const blockerCount =
    (preview?.blockers.length ?? 0) +
    diagnosticsBySeverity.errors.length +
    (preview &&
    !preview.canApply &&
    !preview.requiresPartialImportConfirmation &&
    preview.blockers.length === 0 &&
    diagnosticsBySeverity.errors.length === 0
      ? 1
      : 0);
  const needsPartialConfirm = Boolean(
    preview?.requiresPartialImportConfirmation && !request.allowPartialImport,
  );
  const changedFiles = preview?.files.filter((file) => file.changed) ?? [];
  const commitBusy = Boolean(c.busy) && !isLdfPreviewBusy(c.busy);
  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
  const canConfirm = Boolean(
    !c.busy &&
    !c.ldfImportReloadNeeded &&
    preview &&
    previewMatchesInputs &&
    preview.canApply &&
    preview.hasChanges &&
    !needsPartialConfirm &&
    blockerCount === 0,
  );

  const fileName = preview?.ldfFileName || request.ldfPath.trim().split(/[\\/]/).at(-1) || '';

  const footerBlocked = blockerCount > 0 || needsPartialConfirm;
  const footerText = !preview
    ? ''
    : !previewMatchesInputs
      ? t('workflow.ldf.footerStaleInputs')
      : blockerCount > 0
        ? t('workflow.ldf.footerBlocked', { count: blockerCount })
        : needsPartialConfirm
          ? t('workflow.ldf.footerPartialConfirm')
          : !preview.hasChanges
            ? t('workflow.ldf.footerNoChanges')
            : t('workflow.ldf.footerReady', {
                files: changedFiles.length,
                channel: preview.stats.effectiveChannelName,
              });

  const jumpToSourceLine = (line: number | null) => {
    if (!line || line <= 0) return;
    setHighlightLine(line);
    setActiveTab('source');
  };

  const renderDiagnosticRow = (diag: LdfWorkspaceDiagnostic, index: number) => (
    <div
      key={`${diag.code}:${diag.line}:${index}`}
      className={`ldf-diag-row is-${diag.severity}`}
      data-testid={`ldf-diag-${diag.severity}-${index}`}
    >
      <div className="ldf-diag-body">
        <div>
          <strong>{text(diag.message)}</strong>
          {diag.line > 0 ? (
            <span className="lin-meta-chip mono">
              {t('workflow.ldf.diagLineBadge', { line: diag.line })}
            </span>
          ) : null}
        </div>
        <div className="secondary">{text(diag.remedy)}</div>
      </div>
      <div className="ldf-diag-actions">
        {diag.line > 0 ? (
          <Button
            type="button"
            variant="ghost"
            data-testid={`ldf-diag-jump-${diag.line}`}
            onClick={() => jumpToSourceLine(diag.line)}
          >
            {t('workflow.ldf.diagJumpSource', { line: diag.line })}
          </Button>
        ) : null}
        <CopyText
          text={`${diag.code}${diag.line > 0 ? ` (L${diag.line})` : ''}: ${diag.rawMessage}`}
          label={t('workflow.ldf.diagCopyRaw')}
        />
      </div>
    </div>
  );

  const selectedDiffPath = preview?.files.some((file) => file.path === c.ldfImportDiffPath)
    ? c.ldfImportDiffPath
    : (changedFiles[0]?.path ?? preview?.files[0]?.path ?? '');

  return (
    <Dialog
      size="preview"
      className="preview-split-dialog ldf-import-dialog"
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      notice={c.notice}
      title={t('workflow.ldf.title')}
      onClose={c.closeLdfImport}
      footer={
        <>
          <span
            className={`ldf-footer-status${footerBlocked ? ' is-error' : ''}`}
            data-testid="ldf-import-footer-status"
          >
            {footerText}
          </span>
          <Button
            type="button"
            disabledReason={busyReason}
            disabled={Boolean(c.busy)}
            onClick={c.closeLdfImport}
          >
            {t('action.cancel')}
          </Button>
          {c.ldfImportReloadNeeded ? (
            <Button
              icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
              type="button"
              variant="primary"
              data-testid="ldf-reload-view-btn"
              disabledReason={busyReason}
              disabled={Boolean(c.busy)}
              onClick={() => void c.reloadAfterLdfImport()}
            >
              {t('workflow.ldf.reloadView')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              data-testid="ldf-confirm-import-btn"
              disabled={!canConfirm}
              disabledReason={busyReason ?? (footerText || t('workflow.ldf.sourceEmptyHint'))}
              onClick={() => void c.applyLdfImport()}
            >
              {t('action.confirmLdfImport')}
            </Button>
          )}
        </>
      }
    >
      <p
        className="secondary"

        data-copy-role="standing"
        data-copy-key="workflow.ldf.subtitle"
      >
        {t('workflow.ldf.subtitle')}
      </p>

      {/* File picker bar */}
      <FilterBar className="ldf-source-bar" data-testid="ldf-source-bar">
        <div className="ldf-source-meta">
          <span className="ldf-field-label">{t('workflow.ldf.sourceSection')}</span>
          {request.ldfPath.trim() ? (
            <>
              <span className="ldf-source-name mono" title={fileName} data-testid="ldf-file-name">
                {fileName}
              </span>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setShowFullPath((prev) => !prev)}
                data-testid="ldf-toggle-fullpath"
              >
                {showFullPath ? t('workflow.ldf.hideFullPath') : t('workflow.ldf.showFullPath')}
              </Button>
              {showFullPath ? (
                <span className="ldf-source-fullpath mono" data-testid="ldf-full-path">
                  {displayPath(request.ldfPath)}
                </span>
              ) : null}
            </>
          ) : (
            <span className="secondary">{t('workflow.ldf.sourceEmpty')}</span>
          )}
        </div>
        <div className="ldf-source-actions">
          <Button
            icon={<FolderOpen size={iconSize.inline} aria-hidden="true" />}
            type="button"
            disabledReason={busyReason}
            disabled={Boolean(c.busy)}
            onClick={() => void c.chooseLdfFile()}
            data-testid="ldf-choose-file-btn"
          >
            {request.ldfPath.trim() ? t('action.replaceLdf') : t('action.chooseLdf')}
          </Button>
          <Button
            icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
            type="button"
            disabledReason={busyReason ?? t('workflow.ldf.sourceEmpty')}
            disabled={Boolean(c.busy) || !request.ldfPath.trim()}
            onClick={() => void c.previewLdfImport()}
            data-testid="ldf-preview-btn"
          >
            {t('action.previewLdfImport')}
          </Button>
        </div>
      </FilterBar>

      {/* Collapsible Advanced Options (strictly backend-honored fields) */}
      <Disclosure label={t('workflow.ldf.advancedTitle')} defaultOpen={false}>
        <div className="ldf-advanced-grid" data-testid="ldf-advanced-options">
          <div className="ldf-advanced-field">
            <label htmlFor="ldf-channel-name">{t('workflow.ldf.metricChannelShortName')}</label>
            <input
              id="ldf-channel-name"
              type="text"
              className="mono"
              disabled={commitBusy}
              value={request.channelName ?? ''}
              placeholder={preview?.candidates.suggestedChannelName || 'LinChannel'}
              onChange={(e) =>
                c.updateLdfImportRequest({
                  channelName: e.target.value.trim() ? e.target.value : null,
                })
              }
            />
          </div>
          <div className="ldf-advanced-field">
            <label htmlFor="ldf-package-name">{t('workflow.ldf.packageName')}</label>
            <input
              id="ldf-package-name"
              type="text"
              className="mono"
              disabled={commitBusy}
              value={request.packageName ?? ''}
              placeholder={preview?.candidates.suggestedPackageName || 'LinConfig'}
              onChange={(e) =>
                c.updateLdfImportRequest({
                  packageName: e.target.value.trim() ? e.target.value : null,
                })
              }
            />
          </div>
          <div className="ldf-advanced-field">
            <label htmlFor="ldf-channel-id">{t('workflow.ldf.linChannelId')}</label>
            <input
              id="ldf-channel-id"
              type="number"
              min={0}
              max={65535}
              className="mono"
              disabled={commitBusy}
              value={request.linChannelId ?? ''}
              placeholder={
                preview
                  ? String(preview.candidates.suggestedLinChannelId)
                  : t('workflow.ldf.linChannelIdAuto')
              }
              onChange={(e) => {
                const raw = e.target.value.trim();
                const parsed = raw === '' ? null : Number.parseInt(raw, 10);
                c.updateLdfImportRequest({
                  linChannelId:
                    parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null,
                });
              }}
            />
          </div>
          <div className="ldf-advanced-field">
            <span className="ldf-field-label">{t('workflow.ldf.commChannelPath')}</span>
            <SelectField
              ariaLabel={t('workflow.ldf.commChannelPath')}
              disabled={commitBusy}
              value={request.commChannelRef ?? ''}
              onValueChange={(value) => c.updateLdfImportRequest({ commChannelRef: value || null })}
              options={[
                { value: '', label: t('workflow.ldf.commChannelAuto') },
                ...(preview?.candidates.commLinChannels ?? []).map((path) => ({
                  value: path,
                  label: path,
                })),
              ]}
            />
          </div>
          <div className="ldf-advanced-field">
            <span className="ldf-field-label">{t('workflow.ldf.mcuClockHz')}</span>
            <SelectField
              ariaLabel={t('workflow.ldf.mcuClockHz')}
              disabled={commitBusy}
              value={request.mcuClockRef ?? ''}
              onValueChange={(value) => c.updateLdfImportRequest({ mcuClockRef: value || null })}
              options={[
                { value: '', label: t('workflow.ldf.linChannelIdAuto') },
                ...(preview?.candidates.mcuClocks ?? []).map((path) => ({
                  value: path,
                  label: path,
                })),
              ]}
            />
          </div>
          <div className="ldf-advanced-field">
            <span className="ldf-field-label">{t('workflow.ldf.ecucPduCollectionPath')}</span>
            <SelectField
              ariaLabel={t('workflow.ldf.ecucPduCollectionPath')}
              disabled={commitBusy}
              value={request.ecucPduCollectionPath ?? ''}
              onValueChange={(value) =>
                c.updateLdfImportRequest({ ecucPduCollectionPath: value || null })
              }
              options={[
                { value: '', label: t('workflow.ldf.ecucPduCollectionAuto') },
                ...(preview?.candidates.ecucPduCollections ?? []).map((path) => ({
                  value: path,
                  label: path,
                })),
              ]}
            />
          </div>
          <div className="ldf-advanced-field">
            <label className="ldf-checkbox-row">
              <input
                type="checkbox"
                disabled={commitBusy}
                checked={Boolean(request.includeTrcv)}
                onChange={(e) => c.updateLdfImportRequest({ includeTrcv: e.target.checked })}
              />
              <span>{t('workflow.ldf.linTrcvEnabled')}</span>
            </label>
          </div>
          {request.includeTrcv ? (
            <div className="ldf-advanced-field">
              <label htmlFor="ldf-trcv-id">{t('workflow.ldf.linTrcvChannelId')}</label>
              <input
                id="ldf-trcv-id"
                type="number"
                min={0}
                max={65535}
                className="mono"
                disabled={commitBusy}
                value={request.trcvChannelId ?? ''}
                placeholder={String(preview?.candidates.suggestedTrcvChannelId ?? 0)}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  const parsed = raw === '' ? null : Number.parseInt(raw, 10);
                  c.updateLdfImportRequest({
                    trcvChannelId:
                      parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null,
                  });
                }}
              />
            </div>
          ) : null}
        </div>
      </Disclosure>

      {/* Preview Tabs */}
      {preview ? (
        <>
          <div className="ldf-tabs-bar">
            <div className="seg-group" role="tablist">
              <Button
                icon={<ListTree size={iconSize.inline} aria-hidden="true" />}
                type="button"
                role="tab"
                aria-selected={activeTab === 'summary'}
                variant="ghost"
                size="sm"
                className={`seg-btn${activeTab === 'summary' ? ' active' : ''}`}
                onClick={() => setActiveTab('summary')}
                data-testid="ldf-tab-summary"
              >
                {t('workflow.ldf.tabSummary')}
              </Button>
              <Button
                icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
                type="button"
                role="tab"
                aria-selected={activeTab === 'diff'}
                variant="ghost"
                size="sm"
                className={`seg-btn${activeTab === 'diff' ? ' active' : ''}`}
                onClick={() => setActiveTab('diff')}
                data-testid="ldf-tab-diff"
              >
                {t('workflow.ldf.tabDiff', { count: changedFiles.length })}
              </Button>
              <Button
                icon={<FileCode2 size={iconSize.inline} aria-hidden="true" />}
                type="button"
                role="tab"
                aria-selected={activeTab === 'source'}
                variant="ghost"
                size="sm"
                className={`seg-btn${activeTab === 'source' ? ' active' : ''}`}
                onClick={() => setActiveTab('source')}
                data-testid="ldf-tab-source"
              >
                {t('workflow.ldf.tabSource')}
              </Button>
            </div>
          </div>

          {activeTab === 'summary' ? (
            <div className="ldf-summary-stack">
              {/* In-file vs Will-write Summary */}
              <div className="ldf-summary-grid" data-testid="ldf-summary-grid">
                <Card className="ldf-summary-card">
                  <h4>{t('workflow.ldf.summaryFileHeading')}</h4>
                  <div className="ldf-metrics-kv">
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricProtocol')}</span>
                      <span className="ldf-metric-value mono">
                        LIN {preview.stats.protocolVersion || '—'}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricSpeed')}</span>
                      <span className="ldf-metric-value mono">{preview.stats.speedBps} bps</span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricMaster')}</span>
                      <span
                        className="ldf-metric-value mono"
                        title={preview.stats.masterNode || undefined}
                      >
                        {preview.stats.masterNode || '—'}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricSlaves')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.inFileSlaveCount}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricSignals')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.inFileSignalCount}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricFrames')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.inFileFrameCount}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricSchedules')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.inFileScheduleCount}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricDiagSlots')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.inFileDiagnosticSlotCount}
                      </span>
                    </div>
                  </div>
                </Card>

                <Card className="ldf-summary-card">
                  <h4>{t('workflow.ldf.summaryWriteHeading')}</h4>
                  <div className="ldf-metrics-kv">
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">
                        {t('workflow.ldf.metricChannelShortName')}
                      </span>
                      <span
                        className="ldf-metric-value mono"
                        title={preview.stats.effectiveChannelName}
                      >
                        {preview.stats.effectiveChannelName}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">
                        {t('workflow.ldf.metricLinChannelId')}
                      </span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.effectiveLinChannelId}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricFrames')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.willWriteFrameCount}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricSchedules')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.willWriteScheduleCount}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricDiagSlots')}</span>
                      <span className="ldf-metric-value mono">
                        {preview.stats.willWriteDiagnosticSlotCount}
                      </span>
                    </div>
                    <div className="ldf-metric-item">
                      <span className="ldf-metric-label">{t('workflow.ldf.metricTargetFile')}</span>
                      <span
                        className="ldf-metric-value mono"
                        title={preview.stats.effectiveTargetFile}
                      >
                        {preview.stats.effectiveTargetFile}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`ldf-banner ${
                      preview.stats.commChannelMode === 'existing' ||
                      preview.stats.commChannelMode === 'autoCreate'
                        ? 'is-ok'
                        : 'is-error'
                    }`}
                    data-testid="ldf-comm-binding-status"
                  >
                    {preview.stats.commChannelMode === 'autoCreate' ? (
                      <span>
                        <CheckCircle2
                          size={iconSize.inline}
                          className="ldf-inline-icon"
                          aria-hidden="true"
                        />
                        {t('workflow.ldf.commAutoCreateBadge', {
                          path: preview.stats.effectiveCommChannelRef ?? '',
                        })}
                      </span>
                    ) : preview.stats.commChannelMode === 'existing' ? (
                      <span>
                        <CheckCircle2
                          size={iconSize.inline}
                          className="ldf-inline-icon"
                          aria-hidden="true"
                        />
                        {t('workflow.ldf.commExistingBadge', {
                          path: preview.stats.effectiveCommChannelRef ?? '',
                        })}
                      </span>
                    ) : preview.stats.commChannelMode === 'ambiguous' ? (
                      <span>
                        <AlertTriangle
                          size={iconSize.inline}
                          className="ldf-inline-icon"
                          aria-hidden="true"
                        />
                        {t('workflow.ldf.commAmbiguousBadge')}
                      </span>
                    ) : (
                      <span>
                        <AlertTriangle
                          size={iconSize.inline}
                          className="ldf-inline-icon"
                          aria-hidden="true"
                        />
                        {t('workflow.ldf.commBlockBadge')}
                      </span>
                    )}
                  </div>
                </Card>
              </div>

              {/* Explicit blockers */}
              {preview.blockers.length > 0 ? (
                <div className="ldf-banner is-error" role="alert" data-testid="ldf-blockers-box">
                  <strong>
                    {t('workflow.ldf.footerBlocked', { count: preview.blockers.length })}
                  </strong>
                  <div className="ldf-diag-list">
                    {preview.blockers.map((blocker, idx) => (
                      <div key={`${blocker.code}:${idx}`} className="ldf-diag-row is-error">
                        <div className="ldf-diag-body">
                          <div>
                            <strong>{text(blocker.message)}</strong>
                            {blocker.line ? (
                              <span className="lin-meta-chip mono">
                                {t('workflow.ldf.diagLineBadge', { line: blocker.line })}
                              </span>
                            ) : null}
                          </div>
                          <div className="secondary">{text(blocker.remedy)}</div>
                        </div>
                        {blocker.line ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => jumpToSourceLine(blocker.line)}
                          >
                            {t('workflow.ldf.diagJumpSource', { line: blocker.line })}
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Unconsumed sections explicit opt-in */}
              {preview.unconsumedSections.length > 0 ? (
                <div className="ldf-banner is-warn" data-testid="ldf-unconsumed-box">
                  <strong>{t('workflow.ldf.unconsumedHeading')}</strong>
                  <div className="lin-slot-ref-chips">
                    {preview.unconsumedSections.map((sec, idx) => (
                      <Button
                        key={`${sec.sectionName}:${idx}`}
                        type="button"
                        variant="ghost"
                        className="mono"
                        onClick={() => jumpToSourceLine(sec.line)}
                      >
                        {sec.sectionName} (L{sec.line})
                      </Button>
                    ))}
                  </div>
                  {preview.requiresPartialImportConfirmation ? (
                    <label className="ldf-checkbox-row" data-testid="ldf-partial-import-checkbox">
                      <input
                        type="checkbox"
                        disabled={commitBusy}
                        checked={Boolean(request.allowPartialImport)}
                        onChange={(e) => {
                          const next = {
                            ...request,
                            allowPartialImport: e.target.checked,
                          };
                          c.updateLdfImportRequest({ allowPartialImport: e.target.checked });
                          void c.previewLdfImport(next);
                        }}
                      />
                      <span>{t('workflow.ldf.partialImportCheckbox')}</span>
                    </label>
                  ) : null}
                </div>
              ) : null}

              {/* Quantization notes */}
              {preview.quantizationNotes.length > 0 ? (
                <Disclosure
                  label={t('workflow.ldf.quantizationHeading', {
                    count: preview.quantizationNotes.length,
                  })}
                  defaultOpen={false}
                >
                  <div className="ldf-diag-list" data-testid="ldf-quantization-list">
                    {preview.quantizationNotes.map((note, idx) => (
                      <div
                        key={`${note.scheduleName}:${note.slotIndex}:${idx}`}
                        className="ldf-diag-row is-info"
                      >
                        <span>
                          {t('workflow.ldf.quantizationItem', {
                            table: note.scheduleName,
                            slot: note.slotIndex,
                            frame: `L${note.line}`,
                            configured: note.configuredDelayMs ?? '—',
                            period: note.mainPeriodMs ?? '—',
                            effective: note.effectiveDelayMs ?? '—',
                          })}
                        </span>
                        {note.line > 0 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => jumpToSourceLine(note.line)}
                          >
                            {t('workflow.ldf.diagJumpSource', { line: note.line })}
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </Disclosure>
              ) : null}

              {/* Diagnostics grouped by severity */}
              <div data-testid="ldf-diagnostics-section">
                {diagnosticsBySeverity.errors.length === 0 &&
                diagnosticsBySeverity.warnings.length === 0 &&
                diagnosticsBySeverity.infos.length === 0 ? (
                  <p className="secondary">{t('workflow.ldf.noDiagnostics')}</p>
                ) : (
                  <div className="ldf-diag-list">
                    {diagnosticsBySeverity.errors.length > 0 ? (
                      <div className="ldf-diag-list" data-testid="ldf-error-diagnostics">
                        <strong className="ldf-error-text">
                          {t('workflow.ldf.diagErrors', {
                            count: diagnosticsBySeverity.errors.length,
                          })}
                        </strong>
                        {diagnosticsBySeverity.errors.map(renderDiagnosticRow)}
                      </div>
                    ) : null}
                    {diagnosticsBySeverity.warnings.length > 0 ? (
                      <Disclosure
                        label={t('workflow.ldf.diagWarnings', {
                          count: diagnosticsBySeverity.warnings.length,
                        })}
                        meta={text(diagnosticsBySeverity.warnings[0]!.message)}
                        defaultOpen={false}
                      >
                        <div className="ldf-diag-list" data-testid="ldf-warning-diagnostics">
                          {diagnosticsBySeverity.warnings.map(renderDiagnosticRow)}
                        </div>
                      </Disclosure>
                    ) : null}
                    {diagnosticsBySeverity.infos.length > 0 ? (
                      <Disclosure
                        label={
                          <span>
                            <Info
                              size={iconSize.inline}
                              className="ldf-inline-icon"
                              aria-hidden="true"
                            />
                            {t('workflow.ldf.diagInfo', {
                              count: diagnosticsBySeverity.infos.length,
                            })}
                          </span>
                        }
                        defaultOpen={false}
                      >
                        <div className="ldf-diag-list">
                          {diagnosticsBySeverity.infos.map(renderDiagnosticRow)}
                        </div>
                      </Disclosure>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {activeTab === 'diff' ? (
            <div data-testid="ldf-diff-pane">
              <div className="ldf-diff-file-picker">
                <SelectField
                  ariaLabel={t('workflow.ldf.diffFilesLabel')}
                  value={selectedDiffPath}
                  onValueChange={c.setLdfImportDiffPath}
                  options={preview.files.map((file) => ({
                    value: file.path,
                    label: `${file.before === null ? `[${t('workflow.ldf.diffNewTag')}] ` : ''}${file.path}`,
                  }))}
                />
              </div>
              <GitDiffViewer
                files={preview.files}
                selectedPath={selectedDiffPath}
                onSelectPath={c.setLdfImportDiffPath}
              />
            </div>
          ) : null}

          {activeTab === 'source' ? (
            <div className="ldf-source-viewer mono" data-testid="ldf-source-viewer">
              {preview.sourceLines.length > 0 ? (
                preview.sourceLines.map((lineText, idx) => {
                  const lineNo = idx + 1;
                  const highlighted = highlightLine === lineNo;
                  return (
                    <div
                      key={lineNo}
                      className={`ldf-source-line${highlighted ? ' is-highlighted' : ''}`}
                      data-line-number={lineNo}
                      data-highlighted={highlighted ? 'true' : undefined}
                    >
                      <span className="ldf-source-lineno">{lineNo}</span>
                      <span>{lineText || ' '}</span>
                    </div>
                  );
                })
              ) : (
                <p className="secondary">{t('workflow.ldf.sourceEmptyHint')}</p>
              )}
            </div>
          ) : null}
        </>
      ) : (
        <p className="secondary">{t('workflow.ldf.sourceEmptyHint')}</p>
      )}
    </Dialog>
  );
}
