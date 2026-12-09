import type { KeyboardEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import type { CommNmChannelView, NetworkManagementModel } from './model';
import { stageFieldLexeme } from './model';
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
  const canSm = channel?.canSm ?? null;
  const passiveMode = nm.globalPassiveMode;

  const busTypeText =
    channel?.busType === 'COMM_BUS_TYPE_CAN'
      ? canNm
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

  const handleGlobalPassiveChange = (next: string) => {
    if (c.busy || editBlocked) return;
    const isPassive = next === 'true';
    if (nm.globalPassiveField?.writable) {
      stageFieldLexeme(c, nm.globalPassiveField, isPassive ? 'true' : 'false');
    }
    for (const field of nm.nmChannelPassiveFields) {
      if (field.writable) {
        stageFieldLexeme(c, field, isPassive ? 'true' : 'false');
      }
    }
    for (const field of nm.commNmVariantFields) {
      if (field.writable) {
        stageFieldLexeme(c, field, isPassive ? 'PASSIVE' : 'FULL');
      }
    }
  };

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
            onChange={(event) => equivDrafts.stage(c, field, event.target.value)}
          />
        ) : (
          <span className={readOnly ? 'muted' : undefined}>{raw || '—'}</span>
        )}
        <span className="secondary">s</span>
        {ms !== null ? <span className="muted">({ms} ms)</span> : null}
      </div>
    );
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
              <button
                type="button"
                className="kv-link mono"
                onClick={() => jumpToEcucObject(channel.comMChannelObjectId)}
              >
                {channel.comMChannelName}
                {channel.comMChannelId !== null ? ` (#${channel.comMChannelId})` : ''}
              </button>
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
        {/* Block 1: CanNm Channel Configuration */}
        <section className="comm-nm-section" aria-label={t('editor.comm.nm.canNmTitle')}>
          <div className="comm-nm-section-head">
            <h2 className="comm-nm-section-title">{t('editor.comm.nm.canNmTitle')}</h2>
            <span className="role-tag mono">CanNmChannelConfig</span>
          </div>
          {canNm ? (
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
                        {nm.globalPassiveField?.writable && !editBlocked ? (
                          <SelectField
                            variant="cell"
                            className="comm-nm-passive-select"
                            ariaLabel={t('editor.comm.nm.globalPassiveLabel')}
                            dataFieldId={nm.globalPassiveField.fieldId}
                            value={passiveMode ? 'true' : 'false'}
                            disabled={Boolean(c.busy)}
                            onFocus={() => c.setActiveFieldId(nm.globalPassiveField!.fieldId)}
                            onValueChange={handleGlobalPassiveChange}
                            options={[
                              { value: 'false', label: t('editor.comm.nm.passiveOptActive') },
                              { value: 'true', label: t('editor.comm.nm.passiveOptPassive') },
                            ]}
                          />
                        ) : (
                          <span className="mono">
                            {passiveMode
                              ? t('editor.comm.nm.passiveOptPassive')
                              : t('editor.comm.nm.passiveOptActive')}
                          </span>
                        )}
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
                <div className="comm-nm-warning" role="status" data-testid="comm-nm-timing-warning">
                  <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                  <span>
                    {t('editor.comm.nm.timingWarning', {
                      timeoutMs: canNm.timeoutMs ?? 0,
                      repeatMs: canNm.repeatMsgMs ?? 0,
                      cycleMs: canNm.msgCycleMs ?? 0,
                    })}
                  </span>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="scope-notice comm-nm-notice" data-testid="comm-nm-unconfigured-notice">
              <span>{t('editor.comm.nm.canNmUnconfigured')}</span>
              <button
                type="button"
                className="ghost-button comm-locate-btn"
                onClick={() => jumpToEcucObject(nm.canNmObjectId ?? nm.comMObjectId)}
              >
                {t('editor.comm.nm.viewInEcucTree')}
              </button>
            </div>
          )}
        </section>

        {/* Block 2: CanSM Bus-Off L1 / L2 Recovery */}
        <section className="comm-nm-section" aria-label={t('editor.comm.nm.canSmTitle')}>
          <div className="comm-nm-section-head">
            <h2 className="comm-nm-section-title">{t('editor.comm.nm.canSmTitle')}</h2>
            <span className="role-tag mono">CanSMManagerNetwork</span>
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
                          <button
                            type="button"
                            className="kv-link mono"
                            data-testid="comm-cansm-dem-jump"
                            onClick={() => {
                              c.setDiagFocus({ tab: 'dem' });
                              c.openDocument({ kind: 'diagnostics' });
                            }}
                          >
                            {canSm.demEventName}
                            {canSm.demDtcHex ? ` · DTC ${canSm.demDtcHex}` : ''} →
                          </button>
                        ) : (
                          <span className="secondary">{t('editor.comm.nm.demUnbound')}</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="comm-nm-summary mono" data-testid="comm-cansm-ladder-summary">
                {borThreshold > 1
                  ? t('editor.comm.nm.borLadderSummary', {
                      l1Count: borThreshold - 1,
                      l1Ms: borL1Ms,
                      l2Start: borThreshold,
                      l2Ms: borL2Ms,
                      ensuredMs: borEnsuredMs,
                    })
                  : t('editor.comm.nm.borLadderDirectL2', {
                      l2Ms: borL2Ms,
                      ensuredMs: borEnsuredMs,
                    })}
              </div>
            </div>
          ) : (
            <div className="scope-notice comm-nm-notice" data-testid="comm-cansm-cdd-notice">
              <span>{t('editor.comm.nm.canSmCddNotice')}</span>
              <button
                type="button"
                className="ghost-button comm-locate-btn"
                onClick={() => jumpToEcucObject(nm.canSmObjectId ?? nm.comMObjectId)}
              >
                {t('editor.comm.nm.viewInEcucTree')}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
