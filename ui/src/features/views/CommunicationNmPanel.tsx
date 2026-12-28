import type { KeyboardEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { Badge, Banner, Button, HelpHint, Section, type Tone } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import { stageFieldLexeme, type CommNmChannelView, type NetworkManagementModel } from './model';
import type { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';

function formatPositionShort(pos: string): string {
  if (pos === 'CANNM_PDU_BYTE_0') return 'B0';
  if (pos === 'CANNM_PDU_BYTE_1') return 'B1';
  if (pos === 'CANNM_PDU_OFF') return 'OFF';
  return pos;
}

export function CommunicationNmPanel({
  controller: c,
  nm,
  channel,
  editBlocked,
  handleFieldKeyDown,
  equivDrafts,
}: {
  controller: Workbench;
  nm: NetworkManagementModel;
  channel: CommNmChannelView | null;
  editBlocked: boolean;
  handleFieldKeyDown: (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => void;
  equivDrafts: ReturnType<typeof useEquivalentFieldDrafts>;
}) {
  const { t } = useLocale();

  const canNm = channel?.canNm ?? null;
  const osekNm = channel?.osekNm ?? null;
  const canSm = channel?.canSm ?? null;
  const passiveMode = nm.globalPassiveMode;
  const boundProtocol = channel?.busNmType ?? 'None';
  const bindingStatus = channel?.nmBindingStatus ?? 'unbound';

  const busTypeText =
    channel?.busType === 'COMM_BUS_TYPE_CAN'
      ? bindingStatus === 'bound_oseknm'
        ? 'CAN (CanSM + OsekNm)'
        : bindingStatus === 'bound_cannm'
          ? 'CAN (CanSM + CanNm)'
          : 'CAN (CanSM)'
      : channel?.busType === 'COMM_BUS_TYPE_CDD'
        ? 'CDD (Ecu_HostBusSM)'
        : t('editor.comm.nm.busTypeUnknown');

  const nmVariantText =
    channel?.nmVariant === 'FULL'
      ? t('editor.comm.nm.variantFull')
      : channel?.nmVariant === 'PASSIVE'
        ? t('editor.comm.nm.variantPassive')
        : t('editor.comm.nm.variantNone');

  const jumpToEcucObject = (objectId: string | null) => {
    if (objectId) void c.selectObject(objectId);
    else c.openDocument({ kind: 'configuration' });
  };

  const renderSecondsField = (
    label: string,
    field: NonNullable<typeof canNm>['msgCycleField'],
    raw: string,
    ms: number | null,
    readOnly = false,
    onStageExtra?: (nextLexeme: string) => void,
  ) => {
    const canEdit = Boolean(field?.writable && !editBlocked && !readOnly);
    return (
      <div className="cell-inline-pair mono">
        {canEdit && field ? (
          <input
            type="text"
            className="cell-input cell-num comm-nm-sec-input"
            aria-label={label}
            data-field-id={field.fieldId}
            value={equivDrafts.displayValue(field, c.changes)}
            readOnly={Boolean(c.busy)}
            onFocus={() => c.setActiveFieldId(field.fieldId)}
            onBlur={() => equivDrafts.clear(field.fieldId)}
            onKeyDown={handleFieldKeyDown(field.fieldId)}
            onChange={(event) => {
              const nextValue = event.target.value;
              equivDrafts.stage(c, field, nextValue);
              onStageExtra?.(nextValue);
            }}
          />
        ) : (
          <span className={readOnly ? 'muted' : undefined}>{raw || '—'}</span>
        )}
        <span className="secondary">s</span>
        {ms !== null ? <span className="muted">({ms} ms)</span> : null}
      </div>
    );
  };

  const boundProtocolLabel =
    bindingStatus === 'bound_oseknm'
      ? t('editor.comm.nm.boundProtocolOsekNm')
      : bindingStatus === 'bound_cannm'
        ? t('editor.comm.nm.boundProtocolCanNm')
        : bindingStatus === 'conflict'
          ? t('editor.comm.nm.boundProtocolConflict')
          : bindingStatus === 'missing'
            ? t('editor.comm.nm.boundProtocolMissing')
            : t('editor.comm.nm.boundProtocolNone');
  const boundProtocolTone: Tone =
    bindingStatus === 'bound_oseknm' || bindingStatus === 'bound_cannm'
      ? 'info'
      : bindingStatus === 'conflict'
        ? 'error'
        : bindingStatus === 'missing'
          ? 'warning'
          : 'neutral';
  const nmBindingTargetId =
    channel?.nmBusTypeObjectId ??
    channel?.nmChannelObjectId ??
    channel?.comMChannelObjectId ??
    nm.comMObjectId;
  const busNmSectionTitle =
    bindingStatus === 'bound_oseknm'
      ? t('editor.comm.nm.osekNmTitle')
      : bindingStatus === 'bound_cannm'
        ? t('editor.comm.nm.canNmTitle')
        : t('editor.comm.nm.busNmUnboundTitle');

  const bindingWarningText = (() => {
    if (bindingStatus === 'conflict') {
      if (channel?.nmGenericPrefixRaw && channel.nmGenericPrefixRaw !== 'OsekNm') {
        return t('editor.comm.nm.nmBindingConflictPrefixWarning', {
          prefix: channel.nmGenericPrefixRaw,
        });
      }
      if (channel?.nmStandardBusTypeRaw && channel.nmStandardBusTypeRaw !== 'NM_BUSNM_CANNM') {
        return t('editor.comm.nm.nmBindingConflictStandardWarning', {
          busType: channel.nmStandardBusTypeRaw,
        });
      }
      return t('editor.comm.nm.nmBindingConflictWarning');
    }
    if (bindingStatus === 'missing') {
      const presentConfigs = [
        osekNm ? 'OsekNmChannelConfig' : null,
        canNm ? 'CanNmChannelConfig' : null,
      ]
        .filter(Boolean)
        .join(' / ');
      return t('editor.comm.nm.nmBindingMissingWarning', {
        config: presentConfigs || 'BusNm',
      });
    }
    return '';
  })();

  const formatMaxCanId = (maxCanId: number) =>
    `0x${maxCanId
      .toString(16)
      .toUpperCase()
      .padStart(maxCanId > 0x7ff ? 8 : 3, '0')}`;

  const renderOsekRxFilterWarningText = (view: NonNullable<typeof osekNm>) => {
    const maxHex = formatMaxCanId(view.rxMaxCanId);
    switch (view.rxFilterIssue) {
      case 'missing':
        return t('editor.comm.nm.osekRxFilterMissingWarning');
      case 'range_bounds':
        return t('editor.comm.nm.osekRxFilterBoundsWarning', {
          filter: view.rxFilterDisplay,
          maxId: maxHex,
        });
      case 'base_mismatch':
        return t('editor.comm.nm.osekRxFilterBaseMismatchWarning', {
          baseId: view.baseIdDisplay,
          filter: view.rxFilterDisplay,
        });
      case 'span_exceeded':
        return t('editor.comm.nm.osekRxFilterSpanWarning', {
          filter: view.rxFilterDisplay,
          maxOffset: view.rxFilterMaxOffset ?? 0,
        });
      case 'node_offset_exceeded':
        return t('editor.comm.nm.osekRxFilterOffsetWarning', {
          nodeId: view.nodeIdDisplay,
          maxOffset: view.rxFilterMaxOffset ?? 0,
          filter: view.rxFilterDisplay,
        });
      case 'mask_invalid':
        return t('editor.comm.nm.osekRxFilterMaskInvalidWarning', {
          filter: view.rxFilterDisplay,
        });
      default:
        return '';
    }
  };

  const sleepTimeoutMs = canNm?.timeoutMs ?? 0;
  const sleepWaitMs = canNm?.waitBusSleepMs ?? 0;
  const borL1Ms = canSm?.l1Ms ?? 0;
  const borL2Ms = canSm?.l2Ms ?? 0;
  const borThreshold = canSm?.l1ToL2Count ?? 0;
  const borEnsuredMs = canSm?.txEnsuredMs ?? 0;

  return (
    <div className="comm-nm-panel" data-testid="comm-nm-panel">
      {/* 4-Column Lifecycle Overview Strip */}
      <div className="kv-strip" data-testid="comm-nm-overview-strip">
        <div className="kv-cell">
          <span className="kv-label">{t('editor.comm.nm.busTypeLabel')}</span>
          <div className="kv-val">
            <span className="kv-readonly-val mono" title={busTypeText}>
              {busTypeText}
            </span>
          </div>
        </div>
        <div className="kv-cell">
          <span className="kv-label">{t('editor.comm.nm.variantLabel')}</span>
          <div className="kv-val">
            <span className="kv-readonly-val mono" title={nmVariantText}>
              {nmVariantText}
            </span>
          </div>
        </div>
        <div className="kv-cell">
          <span className="kv-label">{t('editor.comm.nm.commChannelLabel')}</span>
          <div className="kv-val">
            {channel?.comMChannelName ? (
              <Button
                variant="ghost"
                size="sm"
                className="kv-link mono"
                onClick={() => jumpToEcucObject(channel.comMChannelObjectId)}
              >
                {channel.comMChannelName}
                {channel.comMChannelId !== null ? ` (#${channel.comMChannelId})` : ''}
              </Button>
            ) : (
              <span className="kv-readonly-val muted">—</span>
            )}
          </div>
        </div>
        <div className="kv-cell">
          <span className="kv-label">{t('editor.comm.nm.shutdownLabel')}</span>
          <div className="kv-val">
            <span
              className="kv-readonly-val"
              title={
                nm.hasPersistence
                  ? t('editor.comm.nm.shutdownWithNv')
                  : t('editor.comm.nm.shutdownNoNv')
              }
            >
              {nm.hasPersistence
                ? t('editor.comm.nm.shutdownWithNv')
                : t('editor.comm.nm.shutdownNoNv')}
            </span>
          </div>
        </div>
      </div>

      {/* 2-Column Flat Engineering Configuration Grid */}
      <div className="comm-nm-grid">
        {/* Block 1: Per-Channel Bound BusNm Configuration (CanNm / OsekNm) */}
        <Section className="comm-nm-section" aria-label={busNmSectionTitle}>
          <div className="comm-nm-section-head">
            <h2 className="comm-nm-section-title">{busNmSectionTitle}</h2>
            <div className="comm-nm-section-head-actions">
              <Badge
                tone={boundProtocolTone}
                className="comm-nm-protocol-badge"
                data-testid="comm-nm-bound-protocol"
                data-protocol={boundProtocol}
                data-binding-status={bindingStatus}
              >
                {boundProtocolLabel}
              </Badge>
              {bindingStatus === 'bound_oseknm' && osekNm ? (
                <Badge tone="neutral" className="mono">
                  OsekNmChannelConfig
                </Badge>
              ) : bindingStatus === 'bound_cannm' && canNm ? (
                <Badge tone="neutral" className="mono">
                  CanNmChannelConfig
                </Badge>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="comm-locate-btn"
                data-testid="comm-nm-binding-jump"
                onClick={() => jumpToEcucObject(nmBindingTargetId)}
              >
                {t('editor.comm.nm.inspectNmBinding')}
              </Button>
            </div>
          </div>

          {bindingStatus === 'conflict' || bindingStatus === 'missing' ? (
            <div className="comm-nm-section-body">
              <Banner
                tone={bindingStatus === 'conflict' ? 'error' : 'warning'}
                className={`comm-nm-warning${bindingStatus === 'conflict' ? ' is-error' : ''}`}
                role="alert"
                data-testid="comm-nm-binding-warning"
                data-binding-status={bindingStatus}
              >
                <div className="comm-nm-warning-body">
                  <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                  <span>{bindingWarningText}</span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="comm-nm-sync-btn"
                  data-testid="comm-nm-binding-warning-jump"
                  onClick={() => jumpToEcucObject(nmBindingTargetId)}
                >
                  {t('editor.comm.nm.inspectNmBinding')}
                </Button>
              </Banner>
            </div>
          ) : boundProtocol === 'OsekNm' ? (
            osekNm ? (
              <div className="comm-nm-section-body" data-testid="comm-oseknm-editor">
                <div className="eng-table-wrap">
                  <table className="eng-table comm-nm-table">
                    <tbody>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekBaseIdLabel')}</th>
                        <td>
                          {osekNm.baseIdField?.writable && !editBlocked ? (
                            <input
                              type="text"
                              className={`cell-input cell-hex${osekNm.baseIdOutOfRange ? ' is-error' : ''}`}
                              aria-label={t('editor.comm.nm.osekBaseIdLabel')}
                              aria-invalid={osekNm.baseIdOutOfRange || undefined}
                              data-field-id={osekNm.baseIdField.fieldId}
                              value={equivDrafts.displayIdentifierValue(
                                osekNm.baseIdField,
                                c.changes,
                                'hex',
                                (osekNm.rxCanIfObjectId ? osekNm.rxExtended : osekNm.txExtended)
                                  ? 8
                                  : 3,
                              )}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => c.setActiveFieldId(osekNm.baseIdField!.fieldId)}
                              onBlur={() => equivDrafts.clear(osekNm.baseIdField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(osekNm.baseIdField.fieldId)}
                              onChange={(event) =>
                                equivDrafts.stageIdentifier(
                                  c,
                                  osekNm.baseIdField!,
                                  event.target.value,
                                  (osekNm.rxCanIfObjectId ? osekNm.rxExtended : osekNm.txExtended)
                                    ? 8
                                    : 3,
                                  'dec',
                                )
                              }
                            />
                          ) : (
                            <span className="mono">{osekNm.baseIdDisplay}</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekNodeIdLabel')}</th>
                        <td>
                          <div className="cell-inline-pair mono">
                            {osekNm.nodeIdField?.writable && !editBlocked ? (
                              <input
                                type="text"
                                className={`cell-input cell-hex${osekNm.nodeIdOutOfRange ? ' is-error' : ''}`}
                                aria-label={t('editor.comm.nm.osekNodeIdLabel')}
                                aria-invalid={osekNm.nodeIdOutOfRange || undefined}
                                data-field-id={osekNm.nodeIdField.fieldId}
                                value={equivDrafts.displayIdentifierValue(
                                  osekNm.nodeIdField,
                                  c.changes,
                                  'hex',
                                  2,
                                )}
                                readOnly={Boolean(c.busy)}
                                onFocus={() => c.setActiveFieldId(osekNm.nodeIdField!.fieldId)}
                                onBlur={() => equivDrafts.clear(osekNm.nodeIdField!.fieldId)}
                                onKeyDown={handleFieldKeyDown(osekNm.nodeIdField.fieldId)}
                                onChange={(event) =>
                                  equivDrafts.stageIdentifier(
                                    c,
                                    osekNm.nodeIdField!,
                                    event.target.value,
                                    2,
                                    'dec',
                                  )
                                }
                              />
                            ) : (
                              <span>{osekNm.nodeIdDisplay}</span>
                            )}
                            <span className="muted">0..255</span>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekTxCanIdLabel')}</th>
                        <td>
                          {osekNm.passiveMode ? (
                            <span className="mono muted" data-testid="comm-oseknm-tx-passive-hint">
                              {t('editor.comm.nm.txPassiveReadonly')}
                            </span>
                          ) : (
                            <div
                              className={`comm-nm-computed-id mono${osekNm.txCanIdOutOfRange ? ' is-error' : ''}`}
                              data-testid="comm-oseknm-computed-txid"
                            >
                              <span>{osekNm.computedTxCanIdDisplay}</span>
                              {osekNm.baseIdDisplay !== '—' && osekNm.nodeIdDisplay !== '—' ? (
                                <span className="muted">
                                  ({osekNm.baseIdDisplay} + {osekNm.nodeIdDisplay})
                                </span>
                              ) : null}
                            </div>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekRxFilterLabel')}</th>
                        <td className="mono secondary">
                          <div className="comm-nm-rx-filter-cell">
                            <span>{osekNm.rxFilterDisplay}</span>
                            {osekNm.rxFilterKind !== 'none' ? (
                              <span className="muted">
                                ·{' '}
                                {osekNm.rxFilterKind === 'range'
                                  ? t('editor.comm.nm.osekRxFilterRange')
                                  : t('editor.comm.nm.osekRxFilterMask')}
                              </span>
                            ) : null}
                            <span
                              className={`comm-nm-meta-tag${osekNm.rxMetaDataVerified ? ' is-verified' : ''}`}
                              data-testid="comm-oseknm-rx-metadata"
                              data-verified={osekNm.rxMetaDataVerified ? 'true' : 'false'}
                            >
                              {osekNm.rxMetaDataVerified
                                ? t('editor.comm.nm.osekMetaDataVerified')
                                : t('editor.comm.nm.osekMetaDataRequired')}
                            </span>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekGlobalPassiveLabel')}</th>
                        <td>
                          <div className="comm-nm-passive-cell">
                            <div className="comm-nm-passive-head">
                              <span className="mono" data-testid="comm-oseknm-global-passive-value">
                                {osekNm.passiveMode
                                  ? t('editor.comm.nm.passiveModePassive')
                                  : t('editor.comm.nm.passiveModeActive')}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="comm-locate-btn"
                                data-testid="comm-oseknm-global-passive-jump"
                                onClick={() => jumpToEcucObject(nm.osekGlobalConfigObjectId)}
                              >
                                {t('editor.comm.nm.passiveAdjustInTree')}
                              </Button>
                            </div>
                            <p
                              className="comm-nm-passive-note"
                              data-testid="comm-oseknm-global-passive-note"
                              data-copy-role="standing"
                              data-copy-key="editor.comm.nm.osekPassiveModeNote"
                            >
                              {t('editor.comm.nm.osekPassiveModeNote', {
                                count: nm.osekNmCount,
                              })}
                            </p>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekUserDataLabel')}</th>
                        <td>
                          <div className="comm-nm-toggle-row">
                            <label
                              className={`comm-nm-toggle${!osekNm.userDataField?.writable || editBlocked ? ' is-disabled' : ''}`}
                            >
                              <input
                                type="checkbox"
                                data-testid="comm-oseknm-userdata-toggle"
                                checked={osekNm.userDataEnabled}
                                disabled={
                                  !osekNm.userDataField?.writable || editBlocked || Boolean(c.busy)
                                }
                                onChange={(event) => {
                                  if (osekNm.userDataField) {
                                    stageFieldLexeme(
                                      c,
                                      osekNm.userDataField,
                                      event.target.checked ? 'true' : 'false',
                                    );
                                  }
                                }}
                              />
                              <span>{t('editor.comm.nm.osekUserDataToggle')}</span>
                            </label>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekTypTimeLabel')}</th>
                        <td>
                          {renderSecondsField(
                            t('editor.comm.nm.osekTypTimeLabel'),
                            osekNm.tTypField,
                            osekNm.tTypRaw,
                            osekNm.tTypMs,
                          )}
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekMaxTimeLabel')}</th>
                        <td>
                          {renderSecondsField(
                            t('editor.comm.nm.osekMaxTimeLabel'),
                            osekNm.tMaxField,
                            osekNm.tMaxRaw,
                            osekNm.tMaxMs,
                          )}
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekErrorTimeLabel')}</th>
                        <td>
                          {renderSecondsField(
                            t('editor.comm.nm.osekErrorTimeLabel'),
                            osekNm.tErrorField,
                            osekNm.tErrorRaw,
                            osekNm.tErrorMs,
                          )}
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekWaitBusSleepLabel')}</th>
                        <td>
                          {renderSecondsField(
                            t('editor.comm.nm.osekWaitBusSleepLabel'),
                            osekNm.tWaitBusSleepField,
                            osekNm.tWaitBusSleepRaw,
                            osekNm.tWaitBusSleepMs,
                            false,
                            (nextLexeme) => {
                              if (osekNm.genericShutdownField?.writable && !editBlocked) {
                                equivDrafts.stage(c, osekNm.genericShutdownField, nextLexeme);
                              }
                            },
                          )}
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">{t('editor.comm.nm.osekLimitsLabel')}</th>
                        <td>
                          <div className="comm-nm-limit-pair mono">
                            <span className="comm-nm-limit-item">
                              <span className="secondary">RX</span>
                              {osekNm.rxLimitField?.writable && !editBlocked ? (
                                <input
                                  type="text"
                                  className={`cell-input cell-num comm-nm-limit-input${osekNm.rxLimitInvalid ? ' is-error' : ''}`}
                                  aria-label={t('editor.comm.nm.osekRxLimitLabel')}
                                  aria-invalid={osekNm.rxLimitInvalid || undefined}
                                  data-field-id={osekNm.rxLimitField.fieldId}
                                  value={equivDrafts.displayValue(osekNm.rxLimitField, c.changes)}
                                  readOnly={Boolean(c.busy)}
                                  onFocus={() => c.setActiveFieldId(osekNm.rxLimitField!.fieldId)}
                                  onBlur={() => equivDrafts.clear(osekNm.rxLimitField!.fieldId)}
                                  onKeyDown={handleFieldKeyDown(osekNm.rxLimitField.fieldId)}
                                  onChange={(event) =>
                                    equivDrafts.stage(c, osekNm.rxLimitField!, event.target.value)
                                  }
                                />
                              ) : (
                                <span>{osekNm.rxLimitRaw}</span>
                              )}
                            </span>
                            <span className="comm-nm-limit-item">
                              <span className="secondary">TX</span>
                              {osekNm.txLimitField?.writable && !editBlocked ? (
                                <input
                                  type="text"
                                  className={`cell-input cell-num comm-nm-limit-input${osekNm.txLimitInvalid ? ' is-error' : ''}`}
                                  aria-label={t('editor.comm.nm.osekTxLimitLabel')}
                                  aria-invalid={osekNm.txLimitInvalid || undefined}
                                  data-field-id={osekNm.txLimitField.fieldId}
                                  value={equivDrafts.displayValue(osekNm.txLimitField, c.changes)}
                                  readOnly={Boolean(c.busy)}
                                  onFocus={() => c.setActiveFieldId(osekNm.txLimitField!.fieldId)}
                                  onBlur={() => equivDrafts.clear(osekNm.txLimitField!.fieldId)}
                                  onKeyDown={handleFieldKeyDown(osekNm.txLimitField.fieldId)}
                                  onChange={(event) =>
                                    equivDrafts.stage(c, osekNm.txLimitField!, event.target.value)
                                  }
                                />
                              ) : (
                                <span>{osekNm.txLimitRaw}</span>
                              )}
                            </span>
                            {osekNm.userDataEnabled ? (
                              <span className="comm-nm-limit-item">
                                <span className="secondary">Init</span>
                                {osekNm.userDataInitField?.writable && !editBlocked ? (
                                  <input
                                    type="text"
                                    className={`cell-input cell-hex comm-nm-limit-input${osekNm.userDataInitInvalid ? ' is-error' : ''}`}
                                    aria-label={t('editor.comm.nm.osekUserDataInitLabel')}
                                    aria-invalid={osekNm.userDataInitInvalid || undefined}
                                    data-field-id={osekNm.userDataInitField.fieldId}
                                    value={equivDrafts.displayIdentifierValue(
                                      osekNm.userDataInitField,
                                      c.changes,
                                      'hex',
                                      2,
                                    )}
                                    readOnly={Boolean(c.busy)}
                                    onFocus={() =>
                                      c.setActiveFieldId(osekNm.userDataInitField!.fieldId)
                                    }
                                    onBlur={() =>
                                      equivDrafts.clear(osekNm.userDataInitField!.fieldId)
                                    }
                                    onKeyDown={handleFieldKeyDown(osekNm.userDataInitField.fieldId)}
                                    onChange={(event) =>
                                      equivDrafts.stageIdentifier(
                                        c,
                                        osekNm.userDataInitField!,
                                        event.target.value,
                                        2,
                                        'dec',
                                      )
                                    }
                                  />
                                ) : (
                                  <span>{osekNm.userDataInitDisplay}</span>
                                )}
                              </span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="comm-nm-summary mono" data-testid="comm-oseknm-summary">
                  {t('editor.comm.nm.osekSummary', {
                    tTypMs: osekNm.tTypMs ?? 0,
                    tMaxMs: osekNm.tMaxMs ?? 0,
                    tErrorMs: osekNm.tErrorMs ?? 0,
                    tWaitMs: osekNm.tWaitBusSleepMs ?? 0,
                    rxLimit: osekNm.rxLimitValue ?? 4,
                    txLimit: osekNm.txLimitValue ?? 8,
                  })}
                </div>

                {osekNm.timingInvalid ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-timing-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>
                        {t('editor.comm.nm.osekTimingWarning', {
                          tTypMs: osekNm.tTypMs ?? 0,
                          tMaxMs: osekNm.tMaxMs ?? 0,
                        })}
                      </span>
                    </div>
                  </Banner>
                ) : null}

                {osekNm.nodeIdOutOfRange ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-nodeid-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>{t('editor.comm.nm.osekNodeIdWarning')}</span>
                    </div>
                  </Banner>
                ) : null}

                {osekNm.shutdownMismatch ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-shutdown-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>
                        {t('editor.comm.nm.osekShutdownMismatchWarning', {
                          shutdownMs: osekNm.genericShutdownMs ?? 0,
                          waitMs: osekNm.tWaitBusSleepMs ?? 0,
                        })}
                      </span>
                    </div>
                    {osekNm.genericShutdownField?.writable && !editBlocked ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="comm-nm-sync-btn"
                        data-testid="comm-oseknm-sync-shutdown-btn"
                        onClick={() => {
                          if (osekNm.genericShutdownField && osekNm.tWaitBusSleepRaw) {
                            equivDrafts.stage(
                              c,
                              osekNm.genericShutdownField,
                              osekNm.tWaitBusSleepRaw,
                            );
                          }
                        }}
                      >
                        {t('editor.comm.nm.osekSyncShutdownBtn')}
                      </Button>
                    ) : null}
                  </Banner>
                ) : null}

                {osekNm.frameTypeMismatch ? (
                  <Banner
                    tone="error"
                    className="comm-nm-warning is-error"
                    data-testid="comm-oseknm-frametype-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>
                        {t('editor.comm.nm.osekFrameTypeMismatchWarning', {
                          rxBits: osekNm.rxExtended ? 29 : 11,
                          txBits: osekNm.txExtended ? 29 : 11,
                        })}
                      </span>
                    </div>
                  </Banner>
                ) : null}

                {osekNm.baseIdOutOfRange || osekNm.txCanIdOutOfRange ? (
                  <Banner
                    tone="error"
                    className="comm-nm-warning is-error"
                    data-testid="comm-oseknm-txid-range-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>
                        {t('editor.comm.nm.osekTxIdOutOfRangeWarning', {
                          txId:
                            osekNm.txCanIdOutOfRange && osekNm.computedTxCanIdDisplay !== '—'
                              ? osekNm.computedTxCanIdDisplay
                              : osekNm.baseIdDisplay,
                          maxId: formatMaxCanId(
                            osekNm.txCanIdOutOfRange ? osekNm.txMaxCanId : osekNm.rxMaxCanId,
                          ),
                          bits: (osekNm.txCanIdOutOfRange ? osekNm.txExtended : osekNm.rxExtended)
                            ? 29
                            : 11,
                        })}
                      </span>
                    </div>
                  </Banner>
                ) : null}

                {osekNm.txCanIdMismatch ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-txid-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>
                        {t('editor.comm.nm.osekTxIdMismatchWarning', {
                          actual: osekNm.txCanIdDisplay,
                          expected: osekNm.computedTxCanIdDisplay,
                        })}
                      </span>
                    </div>
                    {osekNm.txCanIdField?.writable &&
                    !editBlocked &&
                    osekNm.computedTxCanId !== null ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="comm-nm-sync-btn"
                        data-testid="comm-oseknm-sync-txid-btn"
                        disabled={
                          osekNm.txCanIdOutOfRange ||
                          osekNm.baseIdOutOfRange ||
                          osekNm.nodeIdOutOfRange ||
                          osekNm.frameTypeMismatch ||
                          Boolean(c.busy)
                        }
                        onClick={() => {
                          if (
                            osekNm.txCanIdOutOfRange ||
                            osekNm.baseIdOutOfRange ||
                            osekNm.nodeIdOutOfRange ||
                            osekNm.frameTypeMismatch
                          ) {
                            return;
                          }
                          if (osekNm.txCanIdField && osekNm.computedTxCanId !== null) {
                            equivDrafts.stageIdentifier(
                              c,
                              osekNm.txCanIdField,
                              String(osekNm.computedTxCanId),
                              osekNm.txExtended ? 8 : 3,
                              'dec',
                            );
                          }
                        }}
                      >
                        {t('editor.comm.nm.osekSyncTxIdBtn')}
                      </Button>
                    ) : null}
                  </Banner>
                ) : null}

                {osekNm.rxFilterIssue !== 'none' ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-rxfilter-warning"
                    data-issue={osekNm.rxFilterIssue}
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>{renderOsekRxFilterWarningText(osekNm)}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="comm-nm-sync-btn"
                      data-testid="comm-oseknm-rxfilter-jump"
                      onClick={() =>
                        jumpToEcucObject(
                          osekNm.rxRangeObjectId ?? osekNm.rxCanIfObjectId ?? osekNm.objectId,
                        )
                      }
                    >
                      {t('editor.comm.nm.osekInspectRxFilterBtn')}
                    </Button>
                  </Banner>
                ) : null}

                {osekNm.rxLimitInvalid || osekNm.txLimitInvalid ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-limits-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>{t('editor.comm.nm.osekLimitsWarning')}</span>
                    </div>
                  </Banner>
                ) : null}

                {osekNm.userDataInitInvalid ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-userdata-init-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>{t('editor.comm.nm.osekUserDataInitWarning')}</span>
                    </div>
                  </Banner>
                ) : null}

                {osekNm.comControlEnabled ? (
                  <Banner
                    tone="warning"
                    className="comm-nm-warning"
                    data-testid="comm-oseknm-comcontrol-warning"
                  >
                    <div className="comm-nm-warning-body">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <span>{t('editor.comm.nm.osekComControlWarning')}</span>
                    </div>
                  </Banner>
                ) : null}
              </div>
            ) : (
              <Banner
                tone="neutral"
                className="scope-notice comm-nm-notice"
                data-testid="comm-oseknm-unconfigured-notice"
              >
                <span>{t('editor.comm.nm.osekNmUnconfigured')}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="comm-locate-btn"
                  onClick={() =>
                    jumpToEcucObject(
                      channel?.nmBusTypeObjectId ??
                        channel?.nmChannelObjectId ??
                        nm.osekNmObjectId ??
                        nm.comMObjectId,
                    )
                  }
                >
                  {t('editor.comm.nm.viewInEcucTree')}
                </Button>
              </Banner>
            )
          ) : boundProtocol === 'CanNm' && canNm ? (
            <div className="comm-nm-section-body">
              <div className="eng-table-wrap">
                <table className="eng-table comm-nm-table">
                  <tbody>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.nodeIdLabel')}</th>
                      <td>
                        {canNm.nodeIdEnabled ? (
                          canNm.nodeIdField?.writable && !editBlocked ? (
                            <input
                              type="text"
                              className="cell-input cell-hex"
                              aria-label={t('editor.comm.nm.nodeIdLabel')}
                              data-field-id={canNm.nodeIdField.fieldId}
                              value={equivDrafts.displayIdentifierValue(
                                canNm.nodeIdField,
                                c.changes,
                                'hex',
                                2,
                              )}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => c.setActiveFieldId(canNm.nodeIdField!.fieldId)}
                              onBlur={() => equivDrafts.clear(canNm.nodeIdField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(canNm.nodeIdField.fieldId)}
                              onChange={(event) =>
                                equivDrafts.stageIdentifier(
                                  c,
                                  canNm.nodeIdField!,
                                  event.target.value,
                                  2,
                                )
                              }
                            />
                          ) : (
                            <span className="mono">{canNm.nodeIdDisplay}</span>
                          )
                        ) : (
                          <span className="mono muted">CANNM_PDU_OFF</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.txCanIdLabel')}</th>
                      <td>
                        {passiveMode ? (
                          <span className="mono muted" data-testid="comm-nm-tx-passive-hint">
                            {t('editor.comm.nm.txPassiveReadonly')}
                          </span>
                        ) : canNm.txCanIdField?.writable && !editBlocked ? (
                          <input
                            type="text"
                            className="cell-input cell-hex"
                            aria-label={t('editor.comm.nm.txCanIdLabel')}
                            data-field-id={canNm.txCanIdField.fieldId}
                            value={equivDrafts.displayIdentifierValue(
                              canNm.txCanIdField,
                              c.changes,
                              'hex',
                              canNm.txExtended ? 8 : 3,
                            )}
                            readOnly={Boolean(c.busy)}
                            onFocus={() => c.setActiveFieldId(canNm.txCanIdField!.fieldId)}
                            onBlur={() => equivDrafts.clear(canNm.txCanIdField!.fieldId)}
                            onKeyDown={handleFieldKeyDown(canNm.txCanIdField.fieldId)}
                            onChange={(event) =>
                              equivDrafts.stageIdentifier(
                                c,
                                canNm.txCanIdField!,
                                event.target.value,
                                canNm.txExtended ? 8 : 3,
                              )
                            }
                          />
                        ) : (
                          <span className="mono">{canNm.txCanIdDisplay}</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.rxCanIdLabel')}</th>
                      <td>
                        {canNm.rxEndpoints.length === 1 &&
                        canNm.rxEndpoints[0]!.field?.writable &&
                        !editBlocked ? (
                          <input
                            type="text"
                            className="cell-input cell-hex"
                            aria-label={t('editor.comm.nm.rxCanIdLabel')}
                            data-field-id={canNm.rxEndpoints[0]!.field.fieldId}
                            value={equivDrafts.displayIdentifierValue(
                              canNm.rxEndpoints[0]!.field,
                              c.changes,
                              'hex',
                              canNm.rxEndpoints[0]!.extended ? 8 : 3,
                            )}
                            readOnly={Boolean(c.busy)}
                            onFocus={() => c.setActiveFieldId(canNm.rxEndpoints[0]!.field!.fieldId)}
                            onBlur={() => equivDrafts.clear(canNm.rxEndpoints[0]!.field!.fieldId)}
                            onKeyDown={handleFieldKeyDown(canNm.rxEndpoints[0]!.field.fieldId)}
                            onChange={(event) =>
                              equivDrafts.stageIdentifier(
                                c,
                                canNm.rxEndpoints[0]!.field!,
                                event.target.value,
                                canNm.rxEndpoints[0]!.extended ? 8 : 3,
                              )
                            }
                          />
                        ) : canNm.rxEndpoints.length > 0 ? (
                          <span className="mono">
                            {canNm.rxEndpoints.map((ep) => ep.display).join(', ')}
                          </span>
                        ) : (
                          <span className="mono muted">—</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.pduLayoutLabel')}</th>
                      <td className="mono secondary">
                        {canNm.pduLength !== null ? `${canNm.pduLength} B` : '—'} · NID{' '}
                        {formatPositionShort(canNm.nidPosition)} · CBV{' '}
                        {formatPositionShort(canNm.cbvPosition)}
                        {canNm.nodeDetectionEnabled ? ' · RMR' : ''}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.globalPassiveLabel')}</th>
                      <td>
                        <div className="comm-nm-passive-cell">
                          <div className="comm-nm-passive-head">
                            <span className="mono" data-testid="comm-nm-global-passive-value">
                              {passiveMode
                                ? t('editor.comm.nm.passiveModePassive')
                                : t('editor.comm.nm.passiveModeActive')}
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="comm-locate-btn"
                              data-testid="comm-nm-global-passive-jump"
                              onClick={() => jumpToEcucObject(nm.globalConfigObjectId)}
                            >
                              {t('editor.comm.nm.passiveAdjustInTree')}
                            </Button>
                          </div>
                          <p
                            className="comm-nm-passive-note"
                            data-testid="comm-nm-global-passive-note"
                            data-copy-role="standing"
                            data-copy-key="editor.comm.nm.passiveModeNote"
                          >
                            {t('editor.comm.nm.passiveModeNote')}
                          </p>
                        </div>
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.msgCycleLabel')}</th>
                      <td>
                        {renderSecondsField(
                          t('editor.comm.nm.msgCycleLabel'),
                          canNm.msgCycleField,
                          passiveMode ? t('editor.comm.nm.txPassiveReadonly') : canNm.msgCycleRaw,
                          passiveMode ? null : canNm.msgCycleMs,
                          passiveMode,
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.repeatMsgLabel')}</th>
                      <td>
                        {renderSecondsField(
                          t('editor.comm.nm.repeatMsgLabel'),
                          canNm.repeatMsgField,
                          canNm.repeatMsgRaw,
                          canNm.repeatMsgMs,
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.timeoutLabel')}</th>
                      <td>
                        {renderSecondsField(
                          t('editor.comm.nm.timeoutLabel'),
                          canNm.timeoutField,
                          canNm.timeoutRaw,
                          canNm.timeoutMs,
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.waitBusSleepLabel')}</th>
                      <td>
                        {renderSecondsField(
                          t('editor.comm.nm.waitBusSleepLabel'),
                          canNm.waitBusSleepField,
                          canNm.waitBusSleepRaw,
                          canNm.waitBusSleepMs,
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="comm-nm-summary mono" data-testid="comm-nm-sleep-summary">
                {t('editor.comm.nm.sleepSummary', {
                  timeoutMs: sleepTimeoutMs,
                  waitMs: sleepWaitMs,
                  totalMs: sleepTimeoutMs + sleepWaitMs,
                })}
              </div>

              {canNm.timingWarning ? (
                <Banner
                  tone="warning"
                  className="comm-nm-warning"
                  data-testid="comm-nm-timing-warning"
                >
                  <div className="comm-nm-warning-body">
                    <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                    <span>
                      {t('editor.comm.nm.timingWarning', {
                        timeoutMs: canNm.timeoutMs ?? 0,
                        repeatMs: canNm.repeatMsgMs ?? 0,
                        cycleMs: canNm.msgCycleMs ?? 0,
                      })}
                    </span>
                  </div>
                </Banner>
              ) : null}
            </div>
          ) : (
            <Banner
              tone="neutral"
              className="scope-notice comm-nm-notice"
              data-testid="comm-nm-unconfigured-notice"
            >
              <span>
                {boundProtocol === 'CanNm'
                  ? t('editor.comm.nm.canNmUnconfigured')
                  : t('editor.comm.nm.busNmUnconfigured')}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="comm-locate-btn"
                onClick={() =>
                  jumpToEcucObject(
                    channel?.nmBusTypeObjectId ??
                      channel?.nmChannelObjectId ??
                      nm.canNmObjectId ??
                      nm.osekNmObjectId ??
                      nm.comMObjectId,
                  )
                }
              >
                {t('editor.comm.nm.viewInEcucTree')}
              </Button>
            </Banner>
          )}
        </Section>

        {/* Block 2: CanSM Bus-Off L1 / L2 Recovery */}
        <Section className="comm-nm-section" aria-label={t('editor.comm.nm.canSmTitle')}>
          <div className="comm-nm-section-head">
            <h2 className="comm-nm-section-title">{t('editor.comm.nm.canSmTitle')}</h2>
            <Badge tone="neutral" className="mono">
              CanSMManagerNetwork
            </Badge>
          </div>
          {canSm ? (
            <div className="comm-nm-section-body">
              <div className="eng-table-wrap">
                <table className="eng-table comm-nm-table">
                  <tbody>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.borL1Label')}</th>
                      <td>
                        {renderSecondsField(
                          t('editor.comm.nm.borL1Label'),
                          canSm.l1Field,
                          canSm.l1Raw,
                          canSm.l1Ms,
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.borCounterLabel')}</th>
                      <td>
                        <div className="cell-inline-pair mono">
                          {canSm.l1ToL2Field?.writable && !editBlocked ? (
                            <input
                              type="text"
                              className="cell-input cell-num comm-nm-sec-input"
                              aria-label={t('editor.comm.nm.borCounterLabel')}
                              data-field-id={canSm.l1ToL2Field.fieldId}
                              value={equivDrafts.displayValue(canSm.l1ToL2Field, c.changes)}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => c.setActiveFieldId(canSm.l1ToL2Field!.fieldId)}
                              onBlur={() => equivDrafts.clear(canSm.l1ToL2Field!.fieldId)}
                              onKeyDown={handleFieldKeyDown(canSm.l1ToL2Field.fieldId)}
                              onChange={(event) =>
                                equivDrafts.stage(c, canSm.l1ToL2Field!, event.target.value)
                              }
                            />
                          ) : (
                            <span>{canSm.l1ToL2Raw || '—'}</span>
                          )}
                          <span className="secondary">{t('editor.comm.nm.borCounterUnit')}</span>
                        </div>
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.borL2Label')}</th>
                      <td>
                        {renderSecondsField(
                          t('editor.comm.nm.borL2Label'),
                          canSm.l2Field,
                          canSm.l2Raw,
                          canSm.l2Ms,
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.borTxEnsuredLabel')}</th>
                      <td>
                        {renderSecondsField(
                          t('editor.comm.nm.borTxEnsuredLabel'),
                          canSm.txEnsuredField,
                          canSm.txEnsuredRaw,
                          canSm.txEnsuredMs,
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t('editor.comm.nm.demEventLabel')}</th>
                      <td>
                        {canSm.demEventName ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="kv-link mono"
                            data-testid="comm-cansm-dem-jump"
                            onClick={() => {
                              c.setDiagFocus({ tab: 'dem' });
                              c.openDocument({ kind: 'diagnostics' });
                            }}
                          >
                            {canSm.demEventName}
                            {canSm.demDtcHex ? ` · DTC ${canSm.demDtcHex}` : ''} →
                          </Button>
                        ) : (
                          <span className="secondary">{t('editor.comm.nm.demUnbound')}</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="comm-nm-summary mono" data-testid="comm-cansm-ladder-summary">
                <span data-copy-role="data">
                  {borThreshold > 1
                    ? t(
                        canSm.demEventName
                          ? 'editor.comm.nm.borLadderInline'
                          : 'editor.comm.nm.borLadderInlineNoDem',
                        {
                          l1Count: borThreshold - 1,
                          l1Ms: borL1Ms,
                          l2Start: borThreshold,
                          l2Ms: borL2Ms,
                          ensuredMs: borEnsuredMs,
                        },
                      )
                    : t(
                        canSm.demEventName
                          ? 'editor.comm.nm.borLadderDirectL2Inline'
                          : 'editor.comm.nm.borLadderDirectL2InlineNoDem',
                        {
                          l2Ms: borL2Ms,
                          ensuredMs: borEnsuredMs,
                        },
                      )}
                </span>
                <HelpHint
                  label={t('editor.comm.nm.borLadderHelpLabel')}
                  content={
                    borThreshold > 1
                      ? t(
                          canSm.demEventName
                            ? 'editor.comm.nm.borLadderSummary'
                            : 'editor.comm.nm.borLadderSummaryNoDem',
                          {
                            l1Count: borThreshold - 1,
                            l1Ms: borL1Ms,
                            l2Start: borThreshold,
                            l2Ms: borL2Ms,
                            ensuredMs: borEnsuredMs,
                          },
                        )
                      : t(
                          canSm.demEventName
                            ? 'editor.comm.nm.borLadderDirectL2'
                            : 'editor.comm.nm.borLadderDirectL2NoDem',
                          {
                            l2Ms: borL2Ms,
                            ensuredMs: borEnsuredMs,
                          },
                        )
                  }
                  testId="comm-cansm-ladder-help"
                />
              </div>
            </div>
          ) : (
            <Banner
              tone="neutral"
              className="scope-notice comm-nm-notice"
              data-testid="comm-cansm-cdd-notice"
            >
              <span data-copy-role="standing" data-copy-key="editor.comm.nm.canSmCddNotice">
                {t('editor.comm.nm.canSmCddNotice')}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="comm-locate-btn"
                onClick={() => jumpToEcucObject(nm.canSmObjectId ?? nm.comMObjectId)}
              >
                {t('editor.comm.nm.viewInEcucTree')}
              </Button>
            </Banner>
          )}
        </Section>
      </div>
    </div>
  );
}
