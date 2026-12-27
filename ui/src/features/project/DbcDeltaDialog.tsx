import { useState } from 'react';
import type { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { Dialog } from '../../shared/ui/Dialog';
import { DisabledTooltip } from '../../shared/ui/Tooltip';
import { DbcChannelAddPane, type DbcChannelAddPaneController } from './DbcChannelAddPane';
import {
  DbcDeltaUpdatePane,
  type DbcDeltaUpdatePaneController,
  type DbcPreviewTab,
} from './DbcDeltaUpdatePane';

export type DbcDeltaController = DbcDeltaUpdatePaneController &
  DbcChannelAddPaneController &
  Pick<
    Workbench,
    | 'cancelOperation'
    | 'closeDbcDeltaUpdate'
    | 'confirmDbcChannelAddition'
    | 'confirmDbcDeltaUpdate'
    | 'dbcAddPreviewInputs'
    | 'dbcAddPreviewRequest'
    | 'dbcDeltaOpen'
    | 'dbcDeltaPreviewInputs'
    | 'dbcDialogMode'
    | 'notice'
    | 'setDbcDialogMode'
  >;

export function DbcDeltaDialog({
  controller: c,
  locale,
}: {
  controller: DbcDeltaController;
  locale: ReturnType<typeof useLocale>;
}) {
  const { t, text } = locale;
  const [deltaTab, setDeltaTab] = useState<DbcPreviewTab>('summary');
  const [addTab, setAddTab] = useState<DbcPreviewTab>('summary');

  if (!c.dbcDeltaOpen) return null;

  const hasExistingChannels = c.dbcDeltaChannels.length > 0;
  const mode = !hasExistingChannels ? 'add' : c.dbcDialogMode;
  const hasPreview = mode === 'delta' ? Boolean(c.dbcDeltaPreview) : Boolean(c.dbcAddPreview);
  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;

  // Compute footer state for active mode
  let footerText = '';
  let footerBlocked = false;
  let canConfirm = false;
  let confirmDisabledReason: string | null = null;

  if (mode === 'delta') {
    const preview = c.dbcDeltaPreview;
    const blockingRefs = preview?.referenceImpacts.filter((item) => item.blocking) ?? [];
    const blockingCount = blockingRefs.length + (preview?.conflicts.length ?? 0);
    const changedFileCount = preview?.files.filter((file) => file.changed).length ?? 0;

    const previewMatchesInputs = Boolean(
      preview &&
      c.dbcDeltaTargetChannel.trim() ===
        (c.dbcDeltaPreviewInputs?.targetChannel ?? preview.clusterPath).trim() &&
      c.dbcDeltaPath.trim() === (c.dbcDeltaPreviewInputs?.dbcPath ?? preview.dbcPath).trim() &&
      c.dbcDeltaPath.trim().length > 0 &&
      c.dbcDeltaEcuNode.trim() === (c.dbcDeltaPreviewInputs?.ecuNode ?? preview.ecuNode).trim() &&
      (c.dbcDeltaEncoding ?? 'auto') === (c.dbcDeltaPreviewInputs?.encoding ?? 'auto'),
    );

    footerBlocked = blockingCount > 0;
    footerText = !preview
      ? t('workflow.dbc.deltaEmptyPrompt')
      : blockingCount > 0
        ? t('workflow.dbc.deltaFooterBlocked', { count: blockingCount })
        : !preview.hasChanges
          ? t('workflow.dbc.deltaFooterNoChanges')
          : t('workflow.dbc.deltaFooterReady', { files: changedFileCount });

    canConfirm = Boolean(
      !c.busy &&
      preview &&
      previewMatchesInputs &&
      preview.canApply &&
      preview.hasChanges &&
      blockingCount === 0,
    );
    if (!canConfirm) {
      confirmDisabledReason =
        busyReason ??
        (!preview
          ? t('workflow.dbc.deltaConfirmNeedPreview')
          : !previewMatchesInputs
            ? t('workflow.dbc.deltaConfirmInputsChanged')
            : blockingCount > 0
              ? t('workflow.dbc.deltaFooterBlocked', { count: blockingCount })
              : !preview.hasChanges
                ? t('workflow.dbc.deltaFooterNoChanges')
                : t('workflow.dbc.deltaConfirmNeedPreview'));
    }
  } else {
    const preview = c.dbcAddPreview;
    const bound = c.dbcAddPreviewInputs;
    const errorFindings = preview?.findings.filter((item) => item.severity === 'error') ?? [];
    const blockingCount =
      errorFindings.length + (preview && !preview.canApply && errorFindings.length === 0 ? 1 : 0);
    const changedFileCount = preview?.files.filter((file) => file.changed).length ?? 0;

    const previewMatchesInputs = Boolean(
      preview &&
      bound &&
      c.dbcAddPath.trim().length > 0 &&
      c.dbcAddPath.trim() === bound.dbcPath.trim() &&
      c.dbcAddChannelName.trim() === bound.channelName.trim() &&
      c.dbcAddEcuNode.trim() === bound.ecuNode.trim() &&
      c.dbcAddFdMode === bound.fdMode &&
      c.dbcAddNominalBitrate.trim() === bound.nominalBitrate.trim() &&
      c.dbcAddDataBitrate.trim() === bound.dataBitrate.trim() &&
      (c.dbcAddEncoding ?? 'auto') === (bound.encoding ?? 'auto'),
    );

    footerBlocked = blockingCount > 0;
    footerText = !preview
      ? t('workflow.dbc.addEmptyPrompt')
      : blockingCount > 0
        ? t('workflow.dbc.addFooterBlocked', { count: blockingCount })
        : t('workflow.dbc.addFooterReady', {
            channel: preview.channelName || c.dbcAddChannelName.trim(),
            files: changedFileCount,
          });

    canConfirm = Boolean(
      !c.busy && preview && previewMatchesInputs && preview.canApply && blockingCount === 0,
    );
    if (!canConfirm) {
      confirmDisabledReason =
        busyReason ??
        (!preview
          ? t('workflow.dbc.addConfirmNeedPreview')
          : !previewMatchesInputs
            ? t('workflow.dbc.addConfirmInputsChanged')
            : blockingCount > 0
              ? t('workflow.dbc.addFooterBlocked', { count: blockingCount })
              : t('workflow.dbc.addConfirmNeedPreview'));
    }
  }

  const deltaModeDisabled = Boolean(c.busy) || !hasExistingChannels;
  const deltaModeDisabledReason =
    busyReason ?? (!hasExistingChannels ? t('workflow.dbc.modeDeltaDisabledHint') : null);

  return (
    <Dialog
      size="preview"
      className={
        hasPreview
          ? 'preview-split-dialog dbc-delta-dialog has-preview'
          : 'dbc-delta-dialog is-compact'
      }
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      notice={c.notice}
      title={t('workflow.dbc.deltaTitle')}
      onClose={c.closeDbcDeltaUpdate}
      footer={
        <>
          <span
            className={
              footerBlocked
                ? 'dbc-delta-footer-err'
                : !hasPreview
                  ? 'dbc-delta-footer-guide'
                  : undefined
            }
          >
            {footerText}
          </span>
          <DisabledTooltip disabled={Boolean(c.busy)} reason={busyReason} side="top">
            <button type="button" disabled={Boolean(c.busy)} onClick={c.closeDbcDeltaUpdate}>
              {t('action.cancel')}
            </button>
          </DisabledTooltip>
          {mode === 'delta' ? (
            <DisabledTooltip disabled={!canConfirm} reason={confirmDisabledReason} side="top">
              <button
                type="button"
                className="primary-button"
                data-testid="dbc-delta-confirm-btn"
                disabled={!canConfirm}
                onClick={() => void c.confirmDbcDeltaUpdate()}
              >
                {t('action.confirmMerge')}
              </button>
            </DisabledTooltip>
          ) : (
            <DisabledTooltip disabled={!canConfirm} reason={confirmDisabledReason} side="top">
              <button
                type="button"
                className="primary-button"
                data-testid="dbc-add-confirm-btn"
                disabled={!canConfirm}
                onClick={() => void c.confirmDbcChannelAddition()}
              >
                {t('action.confirmAddChannel')}
              </button>
            </DisabledTooltip>
          )}
        </>
      }
    >
      <div className="dbc-mode-bar">
        <div
          className="seg-group"
          role="tablist"
          aria-label={t('workflow.dbc.modeSwitchAria')}
          data-testid="dbc-mode-switcher"
        >
          <DisabledTooltip disabled={deltaModeDisabled} reason={deltaModeDisabledReason}>
            <button
              type="button"
              role="tab"
              className={`seg-btn${mode === 'delta' ? ' active' : ''}`}
              aria-selected={mode === 'delta'}
              data-testid="dbc-mode-delta"
              disabled={deltaModeDisabled}
              title={deltaModeDisabledReason ?? undefined}
              onClick={() => c.setDbcDialogMode('delta')}
            >
              {t('workflow.dbc.modeDelta')}
            </button>
          </DisabledTooltip>
          <DisabledTooltip disabled={Boolean(c.busy)} reason={busyReason}>
            <button
              type="button"
              role="tab"
              className={`seg-btn${mode === 'add' ? ' active' : ''}`}
              aria-selected={mode === 'add'}
              data-testid="dbc-mode-add"
              disabled={Boolean(c.busy)}
              onClick={() => c.setDbcDialogMode('add')}
            >
              {t('workflow.dbc.modeAddChannel')}
            </button>
          </DisabledTooltip>
        </div>

        {(() => {
          const modeHintKey = !hasExistingChannels
            ? 'workflow.dbc.modeDeltaDisabledHint'
            : mode === 'delta'
              ? 'workflow.dbc.deltaSubtitle'
              : 'workflow.dbc.addSubtitle';
          return (
            <p
              className={`dbc-mode-hint${!hasExistingChannels ? ' is-guided' : ''}`}
              data-testid="dbc-mode-hint"
              data-copy-role="standing"
              data-copy-key={modeHintKey}
            >
              {t(modeHintKey)}
            </p>
          );
        })()}
      </div>

      {mode === 'delta' ? (
        <DbcDeltaUpdatePane
          controller={c}
          locale={locale}
          activeTab={deltaTab}
          onTabChange={setDeltaTab}
        />
      ) : (
        <DbcChannelAddPane
          controller={c}
          locale={locale}
          activeTab={addTab}
          onTabChange={setAddTab}
        />
      )}
    </Dialog>
  );
}
