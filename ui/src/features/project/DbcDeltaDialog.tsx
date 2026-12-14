import { useState } from 'react';
import type { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { Dialog } from '../../shared/ui/Dialog';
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
  const { t } = locale;
  const [deltaTab, setDeltaTab] = useState<DbcPreviewTab>('summary');
  const [addTab, setAddTab] = useState<DbcPreviewTab>('summary');

  if (!c.dbcDeltaOpen) return null;

  const hasExistingChannels = c.dbcDeltaChannels.length > 0;
  const mode = !hasExistingChannels ? 'add' : c.dbcDialogMode;

  // Compute footer state for active mode
  let footerText = '';
  let footerBlocked = false;
  let canConfirm = false;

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
      c.dbcDeltaEcuNode.trim() === (c.dbcDeltaPreviewInputs?.ecuNode ?? preview.ecuNode).trim(),
    );

    footerBlocked = blockingCount > 0;
    footerText = !preview
      ? ''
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
      c.dbcAddDataBitrate.trim() === bound.dataBitrate.trim(),
    );

    footerBlocked = blockingCount > 0;
    footerText = !preview
      ? ''
      : blockingCount > 0
        ? t('workflow.dbc.addFooterBlocked', { count: blockingCount })
        : t('workflow.dbc.addFooterReady', {
            channel: preview.channelName || c.dbcAddChannelName.trim(),
            files: changedFileCount,
          });

    canConfirm = Boolean(
      !c.busy && preview && previewMatchesInputs && preview.canApply && blockingCount === 0,
    );
  }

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
          <span className={footerBlocked ? 'dbc-delta-footer-err' : undefined}>{footerText}</span>
          <button type="button" disabled={Boolean(c.busy)} onClick={c.closeDbcDeltaUpdate}>
            {t('action.cancel')}
          </button>
          {mode === 'delta' ? (
            <button
              type="button"
              className="primary-button"
              data-testid="dbc-delta-confirm-btn"
              disabled={!canConfirm}
              onClick={() => void c.confirmDbcDeltaUpdate()}
            >
              {t('action.confirmMerge')}
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              data-testid="dbc-add-confirm-btn"
              disabled={!canConfirm}
              onClick={() => void c.confirmDbcChannelAddition()}
            >
              {t('action.confirmAddChannel')}
            </button>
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
          <button
            type="button"
            role="tab"
            className={`seg-btn${mode === 'delta' ? ' active' : ''}`}
            aria-selected={mode === 'delta'}
            data-testid="dbc-mode-delta"
            disabled={Boolean(c.busy) || !hasExistingChannels}
            title={!hasExistingChannels ? t('workflow.dbc.modeDeltaDisabledHint') : undefined}
            onClick={() => c.setDbcDialogMode('delta')}
          >
            {t('workflow.dbc.modeDelta')}
          </button>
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
        </div>

        <p
          className={`dbc-mode-hint${!hasExistingChannels ? ' is-guided' : ''}`}
          data-testid="dbc-mode-hint"
        >
          {!hasExistingChannels
            ? t('workflow.dbc.modeDeltaDisabledHint')
            : mode === 'delta'
              ? t('workflow.dbc.deltaSubtitle')
              : t('workflow.dbc.addSubtitle')}
        </p>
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
