import { Button, Banner, Section } from '../../shared/ui';
import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileDiff,
  FolderOpen,
  ListTree,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { I18nKey, useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type {
  DbcMessageSummary,
  DbcNameRemap,
  DbcNameRemapKind,
  NetworkTextEncoding,
} from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { Disclosure } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import {
  DATA_BITRATE_KBPS_PRESETS,
  NOMINAL_BITRATE_KBPS_PRESETS,
  buildDbcEncodingSelectOptions,
  classifyDbcAddBlockers,
  formatBitrateKbpsLabel,
  formatCanIdHex,
  formatDbcEncodingName,
  isChannelNameTaken,
  isValidArxmlShortName,
} from './dbcDialogHelpers';
import type { DbcPreviewTab } from './DbcDeltaUpdatePane';

export type DbcChannelAddPaneController = Pick<
  Workbench,
  | 'busy'
  | 'chooseDbcAddFile'
  | 'dbcAddChannelName'
  | 'dbcAddDataBitrate'
  | 'dbcAddDiffPath'
  | 'dbcAddEcuNode'
  | 'dbcAddEncoding'
  | 'dbcAddFdMode'
  | 'dbcAddNominalBitrate'
  | 'dbcAddPath'
  | 'dbcAddPreview'
  | 'dbcDeltaChannels'
  | 'native'
  | 'previewDbcChannelAddition'
  | 'setDbcAddChannelName'
  | 'setDbcAddDataBitrate'
  | 'setDbcAddDiffPath'
  | 'setDbcAddEcuNode'
  | 'setDbcAddEncoding'
  | 'setDbcAddFdMode'
  | 'setDbcAddNominalBitrate'
  | 'setDbcAddPath'
>;

function buildBitrateOptions(
  presets: readonly number[],
  currentValue: string,
  effectiveBps: number | null | undefined,
  autoLabel: string,
) {
  const values = new Set<number>(presets);
  const currentNum = Number.parseInt(currentValue, 10);
  if (Number.isFinite(currentNum) && currentNum > 0) values.add(currentNum);
  if (effectiveBps && effectiveBps > 0) values.add(Math.round(effectiveBps / 1000));
  const sorted = [...values].sort((a, b) => a - b);
  return [
    { value: '', label: autoLabel },
    ...sorted.map((kbps) => ({
      value: String(kbps),
      label: formatBitrateKbpsLabel(kbps),
    })),
  ];
}

const DBC_ADD_REMAP_KIND_KEY: Record<DbcNameRemapKind, I18nKey> = {
  frame: 'workflow.dbc.addRemapKind.frame',
  signal: 'workflow.dbc.addRemapKind.signal',
  pdu: 'workflow.dbc.addRemapKind.pdu',
  port: 'workflow.dbc.addRemapKind.port',
};

function renderRemapRow(remap: DbcNameRemap, t: ReturnType<typeof useLocale>['t']) {
  return (
    <tr key={`${remap.kind}:${remap.originalName}:${remap.generatedName}`}>
      <td className="dbc-add-remap-kind">
        <span className="role-tag">{t(DBC_ADD_REMAP_KIND_KEY[remap.kind])}</span>
      </td>
      <td className="mono dbc-add-remap-name" title={remap.originalName}>
        {remap.originalName}
      </td>
      <td className="mono dbc-add-remap-gen" title={remap.generatedName}>
        {remap.generatedName}
      </td>
      <td className="dbc-delta-ref-reason">
        {remap.conflictChannel
          ? t('workflow.dbc.addRemapConflictChannel', { channel: remap.conflictChannel })
          : t('workflow.dbc.addRemapConflictWorkspace')}
      </td>
    </tr>
  );
}

function renderAddedMessageRow(msg: DbcMessageSummary, t: ReturnType<typeof useLocale>['t']) {
  const idLabel = formatCanIdHex(msg.canId, msg.extended);
  const dirLabel =
    msg.direction === 'rx'
      ? 'Rx'
      : msg.direction === 'tx'
        ? 'Tx'
        : t('workflow.dbc.addIgnoredDirection');
  const rowToneClass = msg.direction === 'ignored' ? 'is-muted' : 'is-added';
  return (
    <div
      key={`${msg.sourceId}:${msg.extended}:${msg.canId}:${msg.name}`}
      className={`dbc-delta-msg-row ${rowToneClass}`}
      data-testid={`dbc-add-msg-${msg.name}`}
    >
      <div className="dbc-delta-msg-head">
        <span
          className={`dir-badge ${msg.direction === 'tx' ? 'tx' : msg.direction === 'rx' ? 'rx' : ''}`}
        >
          {dirLabel}
        </span>
        <span className="dbc-delta-msg-name mono" title={msg.name}>
          {msg.name}
        </span>
        <span className="dbc-delta-msg-meta mono">
          <span>{idLabel}</span>
          <span>{msg.extended ? '29-bit' : '11-bit'}</span>
          <span>{msg.fd ? `FD ${msg.dlc}B` : `${msg.dlc}B`}</span>
          {msg.cycleTimeMs !== null ? <span>{msg.cycleTimeMs} ms</span> : null}
          <span className="role-tag">
            {msg.mappedSignalCount}/{msg.totalSignalCount}
          </span>
        </span>
      </div>
      {msg.comment ? (
        <div className="dbc-delta-msg-comment" title={msg.comment}>
          {msg.comment}
        </div>
      ) : null}
      {msg.signals.length > 0 ? (
        <ul className="dbc-delta-sig-list">
          {msg.signals.map((sig) => (
            <li
              key={`${sig.sourceId}:${sig.name}:${sig.startBit}`}
              className={`dbc-delta-sig-row${sig.supported ? '' : ' is-unsupported'}`}
            >
              <div className="dbc-delta-sig-head">
                <span className={`dbc-delta-sig-tag ${sig.supported ? 'is-added' : ''}`}>
                  {sig.supported ? '+' : '·'}
                </span>
                <span className="dbc-delta-sig-name mono" title={sig.name}>
                  {sig.name}
                </span>
                {!sig.supported ? (
                  <span className="role-tag">{t('workflow.dbc.addUnsupportedSignal')}</span>
                ) : null}
                <span className="dbc-delta-sig-pos mono">
                  bit {sig.startBit} · {sig.bitLength}b
                  {sig.nativeType ? ` · ${sig.nativeType}` : ''}
                  {sig.unit ? ` · ${sig.unit}` : ''}
                </span>
              </div>
              {sig.comment ? (
                <div className="dbc-delta-sig-comment" title={sig.comment}>
                  {sig.comment}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function DbcChannelAddPane({
  controller: c,
  locale,
  activeTab,
  onTabChange,
}: {
  controller: DbcChannelAddPaneController;
  locale: ReturnType<typeof useLocale>;
  activeTab: DbcPreviewTab;
  onTabChange: (tab: DbcPreviewTab) => void;
}) {
  const { t, text } = locale;
  const preview = c.dbcAddPreview;
  const trimmedName = c.dbcAddChannelName.trim();

  let channelNameError = '';
  if (!trimmedName) {
    channelNameError = t('workflow.dbc.addChannelNameRequired');
  } else if (!isValidArxmlShortName(trimmedName)) {
    channelNameError = t('workflow.dbc.addChannelNameInvalid');
  } else if (isChannelNameTaken(trimmedName, c.dbcDeltaChannels)) {
    channelNameError = t('workflow.dbc.addChannelNameDuplicate', { name: trimmedName });
  }

  const ecuNodes = preview?.availableNodes ?? [];
  const ecuOptions = ecuNodes.length
    ? ecuNodes.map((node) => ({ value: node, label: node }))
    : c.dbcAddEcuNode
      ? [{ value: c.dbcAddEcuNode, label: c.dbcAddEcuNode }]
      : [];

  const effectiveFd =
    c.dbcAddFdMode === 'fd'
      ? true
      : c.dbcAddFdMode === 'classic'
        ? false
        : Boolean(preview?.effectiveFdEnabled);

  const nominalOptions = buildBitrateOptions(
    NOMINAL_BITRATE_KBPS_PRESETS,
    c.dbcAddNominalBitrate,
    preview?.effectiveNominalBitrate,
    t('workflow.dbc.addBitrateAuto'),
  );
  const dataOptions = buildBitrateOptions(
    DATA_BITRATE_KBPS_PRESETS,
    c.dbcAddDataBitrate,
    preview?.effectiveDataBitrate,
    t('workflow.dbc.addBitrateAuto'),
  );

  const errorFindings = preview?.findings.filter((item) => item.severity === 'error') ?? [];
  const nonErrorFindings = preview?.findings.filter((item) => item.severity !== 'error') ?? [];
  const blockingCount =
    errorFindings.length + (preview && !preview.canApply && errorFindings.length === 0 ? 1 : 0);
  const blockerClassification = classifyDbcAddBlockers(errorFindings);
  const blockingBannerText =
    blockerClassification.kind === 'workspace'
      ? t('workflow.dbc.addBlockingBannerWorkspace', {
          count: blockerClassification.workspaceCount,
        })
      : blockerClassification.kind === 'mixed'
        ? t('workflow.dbc.addBlockingBannerMixed', {
            dbcCount: blockerClassification.dbcCount,
            workspaceCount: blockerClassification.workspaceCount,
          })
        : t('workflow.dbc.addBlockingBanner', { count: blockingCount });
  const changedFileCount = preview?.files.filter((file) => file.changed).length ?? 0;

  const selectedDiffPath =
    preview?.files.find((f) => f.path === c.dbcAddDiffPath)?.path ??
    preview?.files.find((f) => f.changed)?.path ??
    preview?.files[0]?.path ??
    '';

  const triggerPreview = () => {
    if (!c.dbcAddPath.trim()) return;
    void c.previewDbcChannelAddition();
  };

  const hasAdvancedError = Boolean(
    channelNameError ||
    errorFindings.some(
      (item) => item.code === 'invalidFrameLength' || item.code === 'duplicateChannelName',
    ),
  );
  const [advancedUserOpen, setAdvancedUserOpen] = useState<boolean | null>(null);
  const advancedOpen = advancedUserOpen ?? hasAdvancedError;

  const nominalKbps =
    Number.parseInt(c.dbcAddNominalBitrate, 10) ||
    (preview?.effectiveNominalBitrate ? Math.round(preview.effectiveNominalBitrate / 1000) : 0);
  const dataKbps =
    Number.parseInt(c.dbcAddDataBitrate, 10) ||
    (preview?.effectiveDataBitrate ? Math.round(preview.effectiveDataBitrate / 1000) : 0);

  const protocolSummary =
    c.dbcAddFdMode === 'fd'
      ? t('workflow.dbc.addBusFd')
      : c.dbcAddFdMode === 'classic'
        ? t('workflow.dbc.addBusClassic')
        : preview
          ? preview.effectiveFdEnabled
            ? t('workflow.dbc.addBusFd')
            : t('workflow.dbc.addBusClassic')
          : t('workflow.dbc.addAdvancedProtocolAuto');

  const bitrateSummary =
    nominalKbps > 0
      ? effectiveFd && dataKbps > 0
        ? `${formatBitrateKbpsLabel(nominalKbps)} / ${formatBitrateKbpsLabel(dataKbps)}`
        : formatBitrateKbpsLabel(nominalKbps)
      : t('workflow.dbc.addAdvancedBitrateAuto');

  const autoSummaryParts = [
    trimmedName || t('workflow.dbc.addChannelNamePlaceholder'),
    protocolSummary,
    bitrateSummary,
    preview ? `#${preview.assignedControllerId}` : null,
  ].filter(Boolean);

  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
  const browseDisabled = !c.native || Boolean(c.busy);
  const browseReason = busyReason ?? (!c.native ? t('workflow.dbc.browseDesktopOnly') : null);
  const previewBtnDisabled = Boolean(c.busy) || !c.dbcAddPath.trim();
  const previewBtnReason =
    busyReason ?? (!c.dbcAddPath.trim() ? t('workflow.dbc.addRequireInputs') : null);

  return (
    <>
      <div className="dbc-add-config" data-testid="dbc-add-controls">
        {/* Core 3-action primary row: DBC File + Local ECU Node + Generate Preview */}
        <div className="dbc-add-core-row">
          <div className="dbc-delta-field dbc-delta-field-path">
            <label htmlFor="dbc-add-path-input" className="dbc-delta-label">
              {t('workflow.dbc.addFilePath')}
            </label>
            <div className="path-picker">
              <input
                id="dbc-add-path-input"
                data-testid="dbc-add-path-input"
                value={displayPath(c.dbcAddPath)}
                placeholder={t('workflow.dbc.addFilePlaceholder')}
                disabled={Boolean(c.busy)}
                onChange={(event) => c.setDbcAddPath(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && c.dbcAddPath.trim()) {
                    event.preventDefault();
                    triggerPreview();
                  }
                }}
              />
              <Button
                icon={<FolderOpen size={iconSize.control} aria-hidden="true" />}
                disabledReason={browseReason}
                type="button"
                data-testid="dbc-add-browse-btn"
                disabled={browseDisabled}
                onClick={() => void c.chooseDbcAddFile()}
              >
                {t('action.browse')}
              </Button>
            </div>
          </div>

          <div className="dbc-delta-field dbc-delta-field-encoding">
            <div className="dbc-add-label-row">
              <span className="dbc-delta-label">{t('workflow.dbc.encoding')}</span>
              {(c.dbcAddEncoding ?? 'auto') === 'auto' && preview?.detectedEncoding ? (
                <span
                  className="dbc-encoding-detected mono"
                  data-testid="dbc-add-detected-encoding"
                >
                  {formatDbcEncodingName(preview.detectedEncoding)}
                </span>
              ) : null}
            </div>
            <SelectField
              name="dbcAddEncoding"
              ariaLabel={t('workflow.dbc.encoding')}
              value={c.dbcAddEncoding ?? 'auto'}
              options={buildDbcEncodingSelectOptions(t('workflow.dbc.encodingAuto'))}
              disabled={Boolean(c.busy)}
              onValueChange={(next) => {
                const enc = next as NetworkTextEncoding;
                c.setDbcAddEncoding(enc);
                if (c.dbcAddPath.trim()) {
                  void c.previewDbcChannelAddition({ encoding: enc });
                }
              }}
            />
          </div>

          <div className="dbc-delta-field dbc-delta-field-ecu">
            <div className="dbc-add-label-row">
              <span className="dbc-delta-label">{t('workflow.dbc.addEcuNode')}</span>
              {preview?.matchedWorkspaceEcuNode && preview.selectedEcuNode ? (
                <span className="dbc-add-ecu-match" data-testid="dbc-add-ecu-matched">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  <span>{t('workflow.dbc.addEcuMatchedHint')}</span>
                </span>
              ) : preview && !preview.selectedEcuNode && ecuNodes.length > 0 ? (
                <span className="dbc-add-ecu-warn">{t('workflow.dbc.addEcuRequiredHint')}</span>
              ) : null}
            </div>
            <div className="dbc-delta-ecu-row">
              <SelectField
                name="dbcAddEcuNode"
                ariaLabel={t('workflow.dbc.addEcuNode')}
                placeholder={t('workflow.dbc.addSelectEcuNode')}
                value={c.dbcAddEcuNode}
                options={ecuOptions}
                disabled={Boolean(c.busy) || ecuOptions.length === 0}
                onValueChange={(nextEcu) => {
                  c.setDbcAddEcuNode(nextEcu);
                  if (c.dbcAddPath.trim()) {
                    void c.previewDbcChannelAddition({ ecuNode: nextEcu });
                  }
                }}
              />
              <Button
                icon={<RefreshCw size={iconSize.control} aria-hidden="true" />}
                disabledReason={previewBtnReason}
                type="button"
                data-testid="dbc-add-preview-btn"
                disabled={previewBtnDisabled}
                onClick={triggerPreview}
              >
                {t('action.previewAddChannel')}
              </Button>
            </div>
          </div>
        </div>

        {/* Collapsible low-frequency channel settings (flat hairline Disclosure, zero nested boxes) */}
        <Disclosure
          testId="dbc-add-advanced-disclosure"
          className="dbc-add-advanced"
          open={advancedOpen}
          onOpenChange={setAdvancedUserOpen}
          label={t('workflow.dbc.addAdvancedHeading', {
            summary: autoSummaryParts.join(' · '),
          })}
        >
          <div className="dbc-add-advanced-grid">
            <div className="dbc-delta-field">
              <label htmlFor="dbc-add-channel-name-input" className="dbc-delta-label">
                {t('workflow.dbc.addChannelName')}
              </label>
              <input
                id="dbc-add-channel-name-input"
                data-testid="dbc-add-channel-name-input"
                className={channelNameError ? 'is-invalid' : undefined}
                aria-invalid={Boolean(channelNameError) || undefined}
                aria-describedby={channelNameError ? 'dbc-add-channel-name-error' : undefined}
                value={c.dbcAddChannelName}
                placeholder={t('workflow.dbc.addChannelNamePlaceholder')}
                disabled={Boolean(c.busy)}
                onChange={(event) => c.setDbcAddChannelName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && c.dbcAddPath.trim()) {
                    event.preventDefault();
                    triggerPreview();
                  }
                }}
              />
              {channelNameError ? (
                <span
                  id="dbc-add-channel-name-error"
                  className="dbc-add-inline-err"
                  data-testid="dbc-add-channel-name-error"
                  role="alert"
                >
                  {channelNameError}
                </span>
              ) : null}
            </div>

            <div className="dbc-delta-field">
              <span className="dbc-delta-label">{t('workflow.dbc.addBusFormat')}</span>
              <div
                className="seg-group"
                role="group"
                aria-label={t('workflow.dbc.addBusFormat')}
                data-testid="dbc-add-fd-toggle"
              >
                <Button
                  disabledReason={busyReason}
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={`seg-btn${!effectiveFd ? ' active' : ''}`}
                  aria-pressed={!effectiveFd}
                  data-testid="dbc-add-bus-classic"
                  disabled={Boolean(c.busy)}
                  onClick={() => {
                    c.setDbcAddFdMode('classic');
                    if (c.dbcAddPath.trim()) {
                      void c.previewDbcChannelAddition({ fdMode: 'classic', dataBitrate: '' });
                    }
                  }}
                >
                  {t('workflow.dbc.addBusClassic')}
                </Button>

                <Button
                  disabledReason={busyReason}
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={`seg-btn${effectiveFd ? ' active' : ''}`}
                  aria-pressed={effectiveFd}
                  data-testid="dbc-add-bus-fd"
                  disabled={Boolean(c.busy)}
                  onClick={() => {
                    c.setDbcAddFdMode('fd');
                    if (c.dbcAddPath.trim()) {
                      void c.previewDbcChannelAddition({ fdMode: 'fd' });
                    }
                  }}
                >
                  {t('workflow.dbc.addBusFd')}
                </Button>
              </div>
            </div>

            <div className="dbc-delta-field">
              <span className="dbc-delta-label">{t('workflow.dbc.addNominalBitrate')}</span>
              <SelectField
                variant="compact"
                className="dbc-add-bitrate-select"
                name="dbcAddNominalBitrate"
                ariaLabel={t('workflow.dbc.addNominalBitrate')}
                placeholder={t('workflow.dbc.addBitrateAuto')}
                value={c.dbcAddNominalBitrate}
                options={nominalOptions}
                disabled={Boolean(c.busy)}
                onValueChange={(nextNominal) => {
                  c.setDbcAddNominalBitrate(nextNominal);
                  if (c.dbcAddPath.trim()) {
                    void c.previewDbcChannelAddition({ nominalBitrate: nextNominal });
                  }
                }}
              />
            </div>

            <div className="dbc-delta-field">
              <span className="dbc-delta-label">{t('workflow.dbc.addDataBitrate')}</span>
              <SelectField
                variant="compact"
                className="dbc-add-bitrate-select"
                name="dbcAddDataBitrate"
                ariaLabel={t('workflow.dbc.addDataBitrate')}
                placeholder={
                  effectiveFd ? t('workflow.dbc.addBitrateAuto') : t('workflow.dbc.addBitrateNa')
                }
                value={effectiveFd ? c.dbcAddDataBitrate : ''}
                options={
                  effectiveFd ? dataOptions : [{ value: '', label: t('workflow.dbc.addBitrateNa') }]
                }
                disabled={Boolean(c.busy) || !effectiveFd}
                onValueChange={(nextData) => {
                  c.setDbcAddDataBitrate(nextData);
                  if (c.dbcAddPath.trim()) {
                    void c.previewDbcChannelAddition({ dataBitrate: nextData });
                  }
                }}
              />
            </div>

            <div className="dbc-add-ctrl-inline" data-testid="dbc-add-controller-ids">
              <Cpu size={iconSize.inline} aria-hidden="true" />
              <span className="dbc-add-ctrl-label">{t('workflow.dbc.addControllerIds')}</span>
              <span className="mono dbc-add-ctrl-val">
                {preview
                  ? t('workflow.dbc.addControllerIdsValue', {
                      ctrl: preview.assignedControllerId,
                      canIf: preview.assignedCanIfCtrlId,
                    })
                  : t('workflow.dbc.addControllerIdsPending')}
              </span>
            </div>
          </div>
        </Disclosure>
      </div>

      {!preview ? null : (
        <div className="dbc-delta-preview-body" data-testid="dbc-add-preview">
          {blockingCount > 0 ? (
            <Banner
              tone="error"
              className="dbc-delta-blocking-banner"
              role="alert"
              data-testid="dbc-add-blocking-banner"
              data-blocker-kind={blockerClassification.kind}
            >
              <AlertTriangle size={iconSize.control} aria-hidden="true" />
              <span>{blockingBannerText}</span>
            </Banner>
          ) : null}

          <div className="dbc-delta-bar">
            <div className="seg-group" role="tablist" aria-label={t('workflow.dbc.modeAddChannel')}>
              <Button
                icon={<ListTree size={iconSize.inline} aria-hidden="true" />}
                type="button"
                role="tab"
                variant="ghost"
                size="sm"
                className={`seg-btn${activeTab === 'summary' ? ' active' : ''}`}
                aria-selected={activeTab === 'summary'}
                aria-pressed={activeTab === 'summary'}
                data-testid="dbc-add-tab-summary"
                onClick={() => onTabChange('summary')}
              >
                <span>{t('workflow.dbc.addTabSummary')}</span>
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
                data-testid="dbc-add-tab-diff"
                onClick={() => onTabChange('diff')}
              >
                <span>
                  {t('workflow.dbc.deltaTabDiff')} ({changedFileCount})
                </span>
              </Button>
            </div>

            <div className="dbc-delta-stats mono" data-testid="dbc-add-stats">
              <span className="dbc-add-stat-pill is-rx">
                {t('workflow.dbc.addStatRx', { count: preview.rxFrameCount })}
              </span>
              <span className="dbc-add-stat-pill is-tx">
                {t('workflow.dbc.addStatTx', { count: preview.txFrameCount })}
              </span>
              <span className="dbc-add-stat-pill">
                {t('workflow.dbc.addStatSignals', { count: preview.mappedSignalCount })}
              </span>
              {preview.remappedNames.length > 0 ? (
                <span className="dbc-add-stat-pill is-remap">
                  {t('workflow.dbc.addStatRemapped', { count: preview.remappedNames.length })}
                </span>
              ) : null}
            </div>
          </div>

          {activeTab === 'diff' ? (
            <GitDiffViewer
              files={preview.files}
              selectedPath={selectedDiffPath}
              onSelectPath={c.setDbcAddDiffPath}
            />
          ) : (
            <div className="dbc-delta-summary-scroll">
              {errorFindings.length > 0 ? (
                <Section
                  className="dbc-delta-section dbc-delta-section-error"
                  data-testid="dbc-add-blocking-findings"
                >
                  <h3>{t('workflow.dbc.addBlockingHeading', { count: errorFindings.length })}</h3>
                  <ul className="dbc-delta-finding-list">
                    {errorFindings.map((item, idx) => (
                      <li key={`${item.code}:${item.messageName ?? ''}:${idx}`}>
                        {text(item.message)}
                      </li>
                    ))}
                  </ul>
                </Section>
              ) : null}

              {preview.remappedNames.length > 0 ? (
                <Section
                  className="dbc-delta-section dbc-add-remap-section"
                  data-testid="dbc-add-remapped-names"
                >
                  <Disclosure
                    defaultOpen
                    label={t('workflow.dbc.addRemapHeading', {
                      count: preview.remappedNames.length,
                    })}
                  >
                    <div className="table-wrap">
                      <table className="dbc-delta-ref-table dbc-add-remap-table">
                        <thead>
                          <tr>
                            <th scope="col">{t('workflow.dbc.addRemapColKind')}</th>
                            <th scope="col">{t('workflow.dbc.addRemapColOriginal')}</th>
                            <th scope="col">{t('workflow.dbc.addRemapColGenerated')}</th>
                            <th scope="col">{t('workflow.dbc.addRemapColConflict')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.remappedNames.map((remap) => renderRemapRow(remap, t))}
                        </tbody>
                      </table>
                    </div>
                  </Disclosure>
                </Section>
              ) : null}

              <Section className="dbc-delta-section" data-testid="dbc-add-messages">
                <h3>{t('workflow.dbc.addMessagesHeading', { count: preview.messages.length })}</h3>
                {preview.messages.length === 0 ? (
                  <p className="dbc-delta-noop">{t('workflow.dbc.addNoMessages')}</p>
                ) : (
                  <div className="dbc-delta-msg-list">
                    {preview.messages.map((msg) => renderAddedMessageRow(msg, t))}
                  </div>
                )}
              </Section>

              <section className="dbc-delta-preserved" data-testid="dbc-add-preserved">
                <div className="dbc-delta-preserved-head">
                  <ShieldCheck size={iconSize.inline} aria-hidden="true" />
                  <span>{t('workflow.dbc.deltaPreservedHeading')}</span>
                </div>
                {preview.preserved.preservedModules.length === 0 &&
                preview.preserved.otherChannels.length === 0 &&
                preview.preserved.diagnosticFrames.length === 0 ? (
                  <p className="dbc-add-preserved-note">{t('workflow.dbc.addPreservedEmpty')}</p>
                ) : (
                  <dl className="dbc-delta-preserved-dl">
                    {preview.preserved.otherChannels.length > 0 ? (
                      <>
                        <dt>{t('workflow.dbc.deltaPreservedChannels')}</dt>
                        <dd className="mono">{preview.preserved.otherChannels.join(' · ')}</dd>
                      </>
                    ) : null}
                    {preview.preserved.preservedModules.length > 0 ? (
                      <>
                        <dt>{t('workflow.dbc.deltaPreservedModules')}</dt>
                        <dd className="mono">{preview.preserved.preservedModules.join(' · ')}</dd>
                      </>
                    ) : null}
                    {preview.preserved.diagnosticFrames.length > 0 ? (
                      <>
                        <dt>{t('workflow.dbc.deltaPreservedDiagFrames')}</dt>
                        <dd className="mono">{preview.preserved.diagnosticFrames.join(' · ')}</dd>
                      </>
                    ) : null}
                  </dl>
                )}
              </section>

              {nonErrorFindings.length > 0 ? (
                <div className="dbc-delta-unsupported" data-testid="dbc-add-warnings">
                  <Disclosure
                    label={t('workflow.dbc.deltaUnsupportedHeading', {
                      count: nonErrorFindings.length,
                    })}
                  >
                    <ul className="dbc-delta-finding-list">
                      {nonErrorFindings.map((item, idx) => (
                        <li key={`${item.code}:${item.messageName ?? ''}:${idx}`}>
                          {text(item.message)}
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
    </>
  );
}
