import type { KeyboardEvent } from 'react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { Badge, Banner, Button, Section, SelectField } from '../../shared/ui';
import { stageFieldLexeme, type DiagnosticsModel } from './model';
import type { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';
import { DiagAddButton, DiagEmptyCta, DiagRowActions } from './DiagnosticsAuthoringControls';
import type {
  DiagnosticAuthoringKind,
  DiagnosticDeleteTarget,
} from './DiagnosticsAuthoringHelpers';

type EquivDrafts = ReturnType<typeof useEquivalentFieldDrafts>;

function printableAsciiPreview(hex: string): string | null {
  const clean = hex.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  let out = '';
  for (let i = 0; i < clean.length; i += 2) {
    const code = Number.parseInt(clean.slice(i, i + 2), 16);
    if (code < 0x20 || code > 0x7e) return null;
    out += String.fromCharCode(code);
  }
  return out.length >= 2 ? out : null;
}

export function DemFaultPanel({
  controller: c,
  diag,
  editBlocked,
  canAuthor,
  authorDisabledReason,
  equivDrafts,
  handleFieldKeyDown,
  highlightDemEventId,
  onJumpToNvmBlock,
  onOpenCreate,
  onRequestDelete,
}: {
  controller: Workbench;
  diag: DiagnosticsModel;
  editBlocked: boolean;
  canAuthor: boolean;
  authorDisabledReason?: string;
  equivDrafts: EquivDrafts;
  handleFieldKeyDown: (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => void;
  highlightDemEventId: string | null;
  onJumpToNvmBlock: (blockId: number | null) => void;
  onOpenCreate: (kind: DiagnosticAuthoringKind) => void;
  onRequestDelete: (target: DiagnosticDeleteTarget) => void;
}) {
  const { t } = useLocale();
  return (
    <Section className="view-fade-pane diag-panel-section" data-testid="diag-panel-dem">
      {!diag.dem.available ? (
        <Banner
          tone="warning"
          className="diag-unconfigured-banner"
          data-testid="diag-dem-unconfigured"
        >
          <Badge tone="warning">Dem</Badge>
          <span>{t('editor.diag.demNotConfigured')}</span>
        </Banner>
      ) : (
        <>
          <Section className="kv-strip cols-5" aria-label={t('editor.diag.tabDem')}>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.demMaskLabel')}</span>
              <div className="kv-val">
                <span className="mono kv-readonly-val">{diag.dem.statusMaskHex}</span>
              </div>
            </div>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.demCapacityLabel')}</span>
              <div className="kv-val">
                <span className="mono kv-readonly-val">
                  {diag.dem.dtcCount} / {diag.dem.maxPrimaryEntries ?? '—'}
                </span>
              </div>
            </div>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.demCycleLabel')}</span>
              <div className="kv-val">
                <span className="mono kv-readonly-val" title={diag.dem.cyclesSummary}>
                  {diag.dem.cyclesSummary}
                </span>
              </div>
            </div>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.demCondLabel')}</span>
              <div className="kv-val">
                <span className="mono kv-readonly-val" title={diag.dem.conditionsSummary}>
                  {diag.dem.conditionsSummary}
                </span>
              </div>
            </div>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.demNvmLinkLabel')}</span>
              <div className="kv-val">
                {diag.dem.nvmBlockId !== null ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="kv-link mono"
                    data-testid="dem-jump-nvm-block"
                    onClick={() => onJumpToNvmBlock(diag.dem.nvmBlockId)}
                  >
                    Block #{diag.dem.nvmBlockId}
                    {diag.dem.nvmBlockLength !== null ? ` (${diag.dem.nvmBlockLength} B)` : ''} →
                  </Button>
                ) : (
                  <span className="mono kv-readonly-val">—</span>
                )}
              </div>
            </div>
          </Section>

          <div className="diag-section-head">
            <h2 className="diag-section-title">
              {t('editor.diag.tabDem')}
              <Badge tone="neutral" className="mono">
                DemEventParameter
              </Badge>
              {diag.dem.snapshotServiceEnabled ? (
                <Badge
                  tone="teal"
                  className="mono"
                  data-testid="dem-snapshot-enabled-tag"
                  title={t('editor.diag.demSnapshotEnabledTitle')}
                >
                  UDS 0x19 04
                </Badge>
              ) : null}
            </h2>
            <div className="diag-section-actions">
              <DiagAddButton
                label={t('editor.diag.crud.addDem')}
                testId="diag-add-dem-btn"
                disabled={!canAuthor}
                disabledReason={authorDisabledReason}
                onClick={() => onOpenCreate('dem')}
              />
            </div>
          </div>

          <div className="eng-table-wrap">
            <table className="eng-table diag-dem-table">
              <thead>
                <tr>
                  <th scope="col" className="col-dem-id">
                    {t('editor.diag.demColEvent')}
                  </th>
                  <th scope="col" className="col-dem-name">
                    {t('editor.diag.demColName')}
                  </th>
                  <th scope="col" className="col-dem-dtc">
                    {t('editor.diag.demColDtc')}
                  </th>
                  <th scope="col" className="col-dem-conf">
                    {t('editor.diag.demColConfirm')}
                  </th>
                  <th scope="col" className="col-dem-deb">
                    {t('editor.diag.demColDebounce')}
                  </th>
                  <th scope="col" className="col-dem-storage">
                    {t('editor.diag.demColStorage')}
                  </th>
                  <th scope="col" className="col-dem-cycle">
                    {t('editor.diag.demColCycleCond')}
                  </th>
                  <th scope="col" className="col-dem-ff">
                    {t('editor.diag.demColFreezeFrame')}
                  </th>
                  <th scope="col" className="col-dem-aging">
                    {t('editor.diag.demColAging')}
                  </th>
                  <th scope="col" className="col-did-action">
                    {t('editor.comm.routeAction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {diag.dem.events.length ? (
                  diag.dem.events.map((ev) => {
                    const isHighlighted =
                      highlightDemEventId !== null && ev.id === highlightDemEventId;
                    return (
                      <tr
                        key={ev.id}
                        data-dem-event-row={ev.id}
                        data-highlighted={isHighlighted ? 'true' : undefined}
                        className={
                          [
                            ev.staged ? 'row-modified' : '',
                            isHighlighted ? 'diag-row-highlight' : '',
                          ]
                            .filter(Boolean)
                            .join(' ') || undefined
                        }
                      >
                        <td className="mono secondary cell-nowrap">
                          {ev.eventId !== null ? `#${ev.eventId}` : '—'}
                        </td>
                        <td className="mono cell-strong" title={ev.name}>
                          <span className="diag-wrap-name">{ev.name}</span>
                        </td>
                        <td>
                          {ev.dtcField?.writable && !editBlocked ? (
                            <input
                              type="text"
                              className="cell-input cell-hex cell-input-hex"
                              aria-label={`${ev.name} DTC`}
                              data-field-id={ev.dtcField.fieldId}
                              value={equivDrafts.displayIdentifierValue(
                                ev.dtcField,
                                c.changes,
                                'hex',
                                6,
                              )}
                              readOnly={Boolean(c.busy)}
                              onBlur={() => equivDrafts.clear(ev.dtcField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(ev.dtcField.fieldId)}
                              onChange={(e) =>
                                equivDrafts.stageIdentifier(
                                  c,
                                  ev.dtcField!,
                                  e.target.value,
                                  6,
                                  'dec',
                                )
                              }
                            />
                          ) : (
                            <span className="mono cell-strong">{ev.dtcHex}</span>
                          )}
                        </td>
                        <td>
                          {ev.confirmationField?.writable && !editBlocked ? (
                            <input
                              type="text"
                              className="cell-input cell-num cell-input-narrow"
                              aria-label={`${ev.name} Confirmation`}
                              value={equivDrafts.displayValue(ev.confirmationField, c.changes)}
                              readOnly={Boolean(c.busy)}
                              onBlur={() => equivDrafts.clear(ev.confirmationField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(ev.confirmationField.fieldId)}
                              onChange={(e) =>
                                equivDrafts.stage(c, ev.confirmationField!, e.target.value)
                              }
                            />
                          ) : (
                            <span className="mono">{ev.confirmationThreshold}</span>
                          )}
                        </td>
                        <td className="mono secondary col-dem-deb">
                          {ev.debounceKind === 'monitor'
                            ? t('editor.diag.demMonitorInternal')
                            : ev.debounceSummary}
                        </td>
                        <td>
                          {ev.storageStrategyField?.writable && !editBlocked ? (
                            <SelectField
                              variant="cell"
                              ariaLabel={`${ev.name} Storage Strategy`}
                              dataFieldId={ev.storageStrategyField.fieldId}
                              value={ev.storageStrategy || 'DURING_SHUTDOWN'}
                              disabled={Boolean(c.busy)}
                              onValueChange={(next) =>
                                stageFieldLexeme(c, ev.storageStrategyField!, next)
                              }
                              options={[
                                {
                                  value: 'IMMEDIATE_AT_FIRST_OCCURRENCE',
                                  label: t('editor.diag.demStorageImmediate'),
                                  triggerLabel: t('editor.diag.demStorageImmediateShort'),
                                },
                                {
                                  value: 'DURING_SHUTDOWN',
                                  label: t('editor.diag.demStorageShutdown'),
                                  triggerLabel: t('editor.diag.demStorageShutdownShort'),
                                },
                              ]}
                            />
                          ) : ev.storageStrategy ? (
                            <span
                              className="mono"
                              title={
                                ev.storageStrategy === 'IMMEDIATE_AT_FIRST_OCCURRENCE'
                                  ? t('editor.diag.demStorageImmediate')
                                  : t('editor.diag.demStorageShutdown')
                              }
                            >
                              {ev.storageStrategy === 'IMMEDIATE_AT_FIRST_OCCURRENCE'
                                ? t('editor.diag.demStorageImmediateShort')
                                : t('editor.diag.demStorageShutdownShort')}
                            </span>
                          ) : (
                            <span className="secondary">—</span>
                          )}
                        </td>
                        <td className="mono secondary col-dem-cycle">
                          {ev.cycleLabel}
                          {ev.conditionLabel ? ` · ${ev.conditionLabel}` : ''}
                        </td>
                        <td className="col-dem-ff" data-testid={`dem-event-ff-${ev.id}`}>
                          {ev.freezeFrameRecords.length > 0 || ev.freezeFrameDids.length > 0 ? (
                            <div className="dem-ff-cell">
                              {ev.freezeFrameRecords.length > 0 ? (
                                <div className="dem-ff-recs">
                                  {ev.freezeFrameRecords.map((rec) => (
                                    <Badge
                                      key={rec}
                                      tone="neutral"
                                      className="mono dem-ff-rec-tag"
                                      title={t('editor.diag.demFreezeFrameRecordTitle', {
                                        record: `0x${rec.toString(16).toUpperCase().padStart(2, '0')}`,
                                      })}
                                    >
                                      #{rec}
                                    </Badge>
                                  ))}
                                </div>
                              ) : null}
                              {ev.freezeFrameDids.length > 0 ? (
                                <div className="dem-ff-dids">
                                  {ev.freezeFrameDids.map((did) => {
                                    const sizeLabel =
                                      did.byteLength !== null ? ` (${did.byteLength} B)` : '';
                                    const fullLabel = `${did.hex} ${did.name}${sizeLabel}`;
                                    return (
                                      <Badge
                                        key={did.did}
                                        tone="neutral"
                                        className="mono did-binding-chip dem-ff-did-chip"
                                        title={fullLabel}
                                      >
                                        {did.hex} {did.name}
                                        {did.byteLength !== null ? ` · ${did.byteLength}B` : ''}
                                      </Badge>
                                    );
                                  })}
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span
                              className="secondary"
                              title={t('editor.diag.demFreezeFrameUnconfigured')}
                            >
                              —
                            </span>
                          )}
                        </td>
                        <td className="mono col-dem-aging" data-testid={`dem-event-aging-${ev.id}`}>
                          {ev.agingThreshold !== null ? (
                            <span
                              className="dem-aging-val"
                              title={
                                ev.agingCycleLabel
                                  ? t('editor.diag.demAgingWithCycleTitle', {
                                      count: ev.agingThreshold,
                                      cycle: ev.agingCycleLabel,
                                    })
                                  : undefined
                              }
                            >
                              {t('editor.diag.demAgingCycles', { count: ev.agingThreshold })}
                            </span>
                          ) : (
                            <span
                              className="secondary"
                              title={t('editor.diag.demAgingUnconfigured')}
                            >
                              —
                            </span>
                          )}
                        </td>
                        <td className="cell-nowrap">
                          <DiagRowActions
                            onLocate={() => void c.selectObject(ev.objectId)}
                            onDelete={() =>
                              onRequestDelete({
                                kind: 'dem',
                                name: ev.name,
                                path: ev.path,
                                badge:
                                  ev.dtcHex !== '—'
                                    ? ev.dtcHex
                                    : ev.eventId !== null
                                      ? `#${ev.eventId}`
                                      : 'Dem',
                              })
                            }
                            deleteDisabled={!canAuthor}
                            deleteTestId={`diag-delete-dem-${ev.id}`}
                            deleteDisabledReason={authorDisabledReason}
                          />
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <DiagEmptyCta
                    colSpan={10}
                    message={t('editor.diag.demNoEvents')}
                    actionLabel={t('editor.diag.crud.addFirstDem')}
                    actionTestId="diag-empty-add-dem-btn"
                    canCreate={canAuthor}
                    disabledReason={authorDisabledReason}
                    onCreate={() => onOpenCreate('dem')}
                  />
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Section>
  );
}

export function NvmStoragePanel({
  controller: c,
  diag,
  editBlocked,
  canAuthor,
  authorDisabledReason,
  equivDrafts,
  handleFieldKeyDown,
  highlightBlockId,
  highlightNvmObjectId,
  onOpenCreate,
  onRequestDelete,
}: {
  controller: Workbench;
  diag: DiagnosticsModel;
  editBlocked: boolean;
  canAuthor: boolean;
  authorDisabledReason?: string;
  equivDrafts: EquivDrafts;
  handleFieldKeyDown: (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => void;
  highlightBlockId: number | null;
  highlightNvmObjectId: string | null;
  onOpenCreate: (kind: DiagnosticAuthoringKind) => void;
  onRequestDelete: (target: DiagnosticDeleteTarget) => void;
}) {
  const { t } = useLocale();
  return (
    <Section className="view-fade-pane diag-panel-section" data-testid="diag-panel-nvm">
      {!diag.nvm.available ? (
        <Banner
          tone="neutral"
          className="diag-unconfigured-banner diag-unconfigured-row"
          data-testid="diag-nvm-unconfigured"
        >
          <span className="diag-unconfigured-main">
            <Badge tone="teal">NvM · Fee</Badge>
            <span>{t('editor.diag.nvmNotConfigured')}</span>
          </span>
          {diag.available ? (
            <DiagAddButton
              label={t('editor.diag.crud.addFirstNvm')}
              testId="diag-empty-add-nvm-btn"
              disabled={!canAuthor}
              disabledReason={authorDisabledReason}
              onClick={() => onOpenCreate('nvm')}
            />
          ) : null}
        </Banner>
      ) : (
        <>
          <Section className="kv-strip" aria-label={t('editor.diag.tabNvm')}>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.nvmConfigId')}</span>
              <div className="kv-val">
                {diag.nvm.compiledConfigIdField?.writable && !editBlocked ? (
                  <input
                    type="text"
                    className="cell-input cell-num"
                    aria-label={t('editor.diag.nvmConfigId')}
                    value={equivDrafts.displayValue(diag.nvm.compiledConfigIdField, c.changes)}
                    readOnly={Boolean(c.busy)}
                    onBlur={() => equivDrafts.clear(diag.nvm.compiledConfigIdField!.fieldId)}
                    onKeyDown={handleFieldKeyDown(diag.nvm.compiledConfigIdField.fieldId)}
                    onChange={(e) =>
                      equivDrafts.stage(c, diag.nvm.compiledConfigIdField!, e.target.value)
                    }
                  />
                ) : (
                  <span className="mono kv-readonly-val">{diag.nvm.compiledConfigId}</span>
                )}
              </div>
            </div>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.nvmDatasetBits')}</span>
              <div className="kv-val">
                {diag.nvm.datasetSelectionBitsField?.writable && !editBlocked ? (
                  <SelectField
                    variant="cell"
                    ariaLabel={t('editor.diag.nvmDatasetBits')}
                    dataFieldId={diag.nvm.datasetSelectionBitsField.fieldId}
                    value={String(diag.nvm.datasetSelectionBits)}
                    disabled={Boolean(c.busy)}
                    onValueChange={(next) =>
                      stageFieldLexeme(c, diag.nvm.datasetSelectionBitsField!, next)
                    }
                    options={[
                      { value: '0', label: t('editor.diag.nvmDatasetBits0') },
                      { value: '1', label: t('editor.diag.nvmDatasetBits1') },
                    ]}
                  />
                ) : (
                  <span className="mono kv-readonly-val">
                    {diag.nvm.datasetSelectionBits === 0
                      ? t('editor.diag.nvmDatasetBits0')
                      : t('editor.diag.nvmDatasetBits1')}
                  </span>
                )}
              </div>
            </div>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.nvmHostDriver')}</span>
              <div className="kv-val">
                <span className="mono kv-readonly-val">Dual-Bank Fee → Fls (Virtual NOR)</span>
              </div>
            </div>
            <div className="kv-cell">
              <span className="kv-label">{t('editor.diag.nvmTotalSummary')}</span>
              <div className="kv-val">
                <span className="mono kv-readonly-val">
                  {diag.nvm.blocks.length} Block · {diag.nvm.totalBytes} B
                </span>
              </div>
            </div>
          </Section>

          <div className="diag-section-head">
            <h2 className="diag-section-title">
              {t('editor.diag.tabNvm')}
              <Badge tone="neutral" className="mono">
                NvMBlockDescriptor
              </Badge>
            </h2>
            <div className="diag-section-actions">
              <DiagAddButton
                label={t('editor.diag.crud.addNvm')}
                testId="diag-add-nvm-btn"
                disabled={!canAuthor}
                disabledReason={authorDisabledReason}
                onClick={() => onOpenCreate('nvm')}
              />
            </div>
          </div>

          <div className="eng-table-wrap" data-allow-hscroll="true">
            <table className="eng-table">
              <thead>
                <tr>
                  <th scope="col" className="col-nvm-id">
                    {t('editor.diag.nvmColBlockId')}
                  </th>
                  <th scope="col" className="col-nvm-name">
                    {t('editor.diag.nvmColName')}
                  </th>
                  <th scope="col" className="col-nvm-mgmt">
                    {t('editor.diag.nvmColMgmt')}
                  </th>
                  <th scope="col" className="col-nvm-crc">
                    {t('editor.diag.nvmColCrc')}
                  </th>
                  <th scope="col" className="col-nvm-len">
                    {t('editor.diag.nvmColLength')}
                  </th>
                  <th scope="col" className="col-nvm-rom">
                    {t('editor.diag.nvmColRom')}
                  </th>
                  <th scope="col" className="col-did-action">
                    {t('editor.comm.routeAction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {diag.nvm.blocks.length ? (
                  diag.nvm.blocks.map((blk) => {
                    const isHighlighted =
                      (highlightBlockId !== null && blk.blockId === highlightBlockId) ||
                      (highlightNvmObjectId !== null && blk.objectId === highlightNvmObjectId);
                    const ascii = !blk.romDefaultError
                      ? printableAsciiPreview(blk.romDefaultHex)
                      : null;
                    const romErrorText =
                      blk.romDefaultError === 'odd_or_invalid'
                        ? t('editor.diag.nvmRomInvalid')
                        : blk.romDefaultError === 'length_mismatch'
                          ? t('editor.diag.nvmRomLengthErr', {
                              bytes: blk.length ?? 0,
                              digits: (blk.length ?? 0) * 2,
                            })
                          : blk.romDefaultError === 'dem_nonzero'
                            ? t('editor.diag.nvmRomDemNonZero')
                            : null;
                    return (
                      <tr
                        key={blk.id}
                        data-nvm-block-id={blk.blockId ?? undefined}
                        data-nvm-object-id={blk.objectId}
                        data-highlighted={isHighlighted ? 'true' : undefined}
                        className={
                          [
                            blk.staged ? 'row-modified' : '',
                            isHighlighted ? 'diag-row-highlight' : '',
                          ]
                            .filter(Boolean)
                            .join(' ') || undefined
                        }
                      >
                        <td className="mono cell-strong cell-nowrap">
                          {blk.blockId !== null ? `#${blk.blockId}` : '—'}
                        </td>
                        <td>
                          <div className="cell-stack">
                            <span className="mono cell-strong" title={blk.name}>
                              {blk.name}
                            </span>
                            <span className="cell-hint-sub">
                              {blk.isDemPrimary
                                ? t('editor.diag.nvmConsumerDem')
                                : t('editor.diag.nvmConsumerApp')}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="cell-stack">
                            {blk.managementTypeField?.writable && !editBlocked ? (
                              <SelectField
                                variant="cell"
                                ariaLabel={`${blk.name} Management Type`}
                                dataFieldId={blk.managementTypeField.fieldId}
                                value={blk.managementType}
                                disabled={Boolean(c.busy)}
                                onValueChange={(next) => {
                                  stageFieldLexeme(c, blk.managementTypeField!, next);
                                  if (blk.nvBlockNumField?.writable) {
                                    stageFieldLexeme(
                                      c,
                                      blk.nvBlockNumField,
                                      next === 'NVM_BLOCK_REDUNDANT' ? '2' : '1',
                                    );
                                  }
                                }}
                                options={[
                                  {
                                    value: 'NVM_BLOCK_NATIVE',
                                    label: t('editor.diag.nvmMgmtNative'),
                                  },
                                  {
                                    value: 'NVM_BLOCK_REDUNDANT',
                                    label: t('editor.diag.nvmMgmtRedundant'),
                                  },
                                ]}
                              />
                            ) : (
                              <span className="mono">
                                {blk.managementType === 'NVM_BLOCK_REDUNDANT'
                                  ? t('editor.diag.nvmMgmtRedundant')
                                  : t('editor.diag.nvmMgmtNative')}
                              </span>
                            )}
                            {blk.slotA !== null ? (
                              <span className="mono cell-hint-sub">
                                Slot A: {blk.slotA}
                                {blk.slotB !== null ? ` / B: ${blk.slotB}` : ''}
                              </span>
                            ) : null}
                            {blk.redundantConflict ? (
                              <span
                                className="cell-hint-err"
                                role="alert"
                                data-testid={`nvm-redundant-conflict-${blk.blockId}`}
                              >
                                {t('editor.diag.nvmRedundantConflict')}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          {blk.crcTypeField?.writable && !editBlocked ? (
                            <SelectField
                              variant="cell"
                              ariaLabel={`${blk.name} CRC`}
                              dataFieldId={blk.crcTypeField.fieldId}
                              value={blk.crcType}
                              disabled={Boolean(c.busy)}
                              onValueChange={(next) => stageFieldLexeme(c, blk.crcTypeField!, next)}
                              options={[
                                { value: 'NVM_CRC8', label: 'NVM_CRC8 (1 B)' },
                                { value: 'NVM_CRC16', label: 'NVM_CRC16 (2 B)' },
                                { value: 'NVM_CRC32', label: 'NVM_CRC32 (4 B)' },
                              ]}
                            />
                          ) : (
                            <span className="mono">
                              {blk.crcType} ({blk.crcBytes} B)
                            </span>
                          )}
                        </td>
                        <td className="mono cell-nowrap">
                          <span>{blk.length !== null ? `${blk.length} B` : '—'}</span>
                          {blk.demLengthMismatch ? (
                            <div className="cell-hint-warn">
                              {t('editor.diag.nvmDemLengthHint', {
                                expected: diag.dem.expectedNvmBytes || diag.dem.events.length * 2,
                              })}
                            </div>
                          ) : null}
                        </td>
                        <td>
                          {blk.romDefaultField?.writable && !editBlocked ? (
                            <input
                              type="text"
                              className={`cell-input mono cell-input-rom${romErrorText ? ' is-invalid' : ''}`}
                              aria-label={`${blk.name} ROM Default Hex`}
                              data-field-id={blk.romDefaultField.fieldId}
                              value={equivDrafts.displayValue(blk.romDefaultField, c.changes)}
                              readOnly={Boolean(c.busy)}
                              onBlur={() => equivDrafts.clear(blk.romDefaultField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(blk.romDefaultField.fieldId)}
                              onChange={(e) =>
                                equivDrafts.stage(
                                  c,
                                  blk.romDefaultField!,
                                  e.target.value.toUpperCase(),
                                )
                              }
                            />
                          ) : (
                            <span className="mono">{blk.romDefaultHex || '—'}</span>
                          )}
                          {romErrorText ? (
                            <div
                              className="cell-hint-err"
                              role="alert"
                              data-testid={`nvm-rom-error-${blk.blockId}`}
                            >
                              {romErrorText}
                            </div>
                          ) : ascii ? (
                            <div className="cell-hint-sub mono">ASCII &quot;{ascii}&quot;</div>
                          ) : null}
                        </td>
                        <td className="cell-nowrap">
                          <DiagRowActions
                            onLocate={() => void c.selectObject(blk.objectId)}
                            onDelete={() =>
                              onRequestDelete({
                                kind: 'nvm',
                                name: blk.name,
                                path: blk.path,
                                badge: blk.blockId !== null ? `#${blk.blockId}` : 'NvM',
                              })
                            }
                            deleteDisabled={!canAuthor}
                            deleteTestId={`diag-delete-nvm-${blk.id}`}
                            deleteDisabledReason={authorDisabledReason}
                          />
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <DiagEmptyCta
                    colSpan={7}
                    message={t('editor.diag.nvmNoBlocks')}
                    actionLabel={t('editor.diag.crud.addFirstNvm')}
                    actionTestId="diag-empty-add-nvm-btn"
                    canCreate={canAuthor}
                    disabledReason={authorDisabledReason}
                    onCreate={() => onOpenCreate('nvm')}
                  />
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Section>
  );
}
