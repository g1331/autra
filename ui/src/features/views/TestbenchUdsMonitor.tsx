import { useId, useMemo, useState } from 'react';
import { ChevronDown, Copy, RefreshCw, RotateCcw } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { UdsResponseView } from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { decodeIso14229DtcStatusBits, decodePrintableAsciiFromHex } from './TestbenchDtcDecoder';
import type { UdsConsoleTab } from './TestbenchUdsConsole';

function udsStatusLabel(status: UdsResponseView['status'], t: (key: string) => string): string {
  if (status === 'positive') return t('editor.testbench.udsStatusPositive');
  if (status === 'negative') return t('editor.testbench.udsStatusNegative');
  if (status === 'suppressed') return t('editor.testbench.udsStatusSuppressed');
  return t('editor.testbench.udsStatusNoResponse');
}

function copyText(text: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {});
  }
}

export function TestbenchUdsMonitor({
  udsHistory,
  bufferBytes,
  canInteract,
  onSendUds,
  onStepMs,
  onSelectUdsTab,
}: {
  udsHistory: UdsResponseView[];
  bufferBytes: number;
  canInteract: boolean;
  onSendUds: (hex: string, label?: string) => void;
  onStepMs: (ms: number) => void;
  onSelectUdsTab: (tab: UdsConsoleTab) => void;
}) {
  const { t, language } = useLocale();
  const snapPanelId = useId();
  const [snapCollapsed, setSnapCollapsed] = useState(false);

  // Locate the most recent DTC read (0x59 02 / 0x59 0A) and whether a 0x54 clear followed it.
  const dtcSnapshot = useMemo(() => {
    const readIdx = udsHistory.findIndex(
      (item) =>
        item.status === 'positive' &&
        item.responseSid === 0x59 &&
        (item.dtcSubfunction === 0x02 || item.dtcSubfunction === 0x0a),
    );
    const clearIdx = udsHistory.findIndex(
      (item) => item.status === 'positive' && item.responseSid === 0x54,
    );
    if (readIdx === -1 && clearIdx === -1) return null;
    const clearedAfterRead = clearIdx !== -1 && (readIdx === -1 || clearIdx < readIdx);
    const readItem = readIdx !== -1 ? udsHistory[readIdx]! : null;
    return {
      epochMs: readItem?.epochMs ?? udsHistory[clearIdx]!.epochMs,
      records: readItem?.dtcRecords ?? [],
      clearedAfterRead,
    };
  }, [udsHistory]);

  return (
    <div data-testid="tb-uds-detail">
      {/* Pinned Collapsible Latest DTC Snapshot Table */}
      {dtcSnapshot ? (
        <div className="tb-dtc-snapshot" data-testid="tb-dtc-snapshot">
          <div className="tb-dtc-snap-head">
            <span className="tb-pane-title">
              {t('editor.testbench.dtcSnapTitle', {
                epoch: dtcSnapshot.epochMs,
                count: dtcSnapshot.records.length,
              })}
            </span>
            <div className="tb-uds-inline">
              <button
                type="button"
                className="ghost-button tb-jump-btn mono"
                disabled={!canInteract}
                onClick={() => onSendUds('19 02 FF', 'Refresh DTC')}
                data-testid="tb-dtc-snap-refresh"
              >
                <RefreshCw size={iconSize.inline} aria-hidden="true" />
                {t('editor.testbench.dtcSnapRefresh')}
              </button>
              <button
                type="button"
                className="ghost-button tb-jump-btn"
                aria-expanded={!snapCollapsed}
                aria-controls={snapPanelId}
                aria-label={
                  snapCollapsed
                    ? t('editor.testbench.dtcSnapExpandAria')
                    : t('editor.testbench.dtcSnapCollapseAria')
                }
                title={
                  snapCollapsed
                    ? t('editor.testbench.dtcSnapExpandAria')
                    : t('editor.testbench.dtcSnapCollapseAria')
                }
                onClick={() => setSnapCollapsed((prev) => !prev)}
                data-testid="tb-dtc-snap-toggle"
              >
                <ChevronDown
                  size={iconSize.inline}
                  className="collapsible-chevron is-flip"
                  data-open={!snapCollapsed ? 'true' : 'false'}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {dtcSnapshot.clearedAfterRead ? (
            <p className="tb-field-warn" role="status" data-testid="tb-dtc-snap-cleared">
              {t('editor.testbench.dtcSnapCleared')}
            </p>
          ) : null}

          <CollapsiblePanel open={!snapCollapsed} id={snapPanelId}>
            <div className="tb-dtc-snap-body">
              {dtcSnapshot.records.length > 0 ? (
                <div className="eng-table-wrap">
                  <table className="eng-table tb-dtc-snap-table">
                    <thead>
                      <tr>
                        <th scope="col" className="col-dtc-hex">
                          {t('editor.testbench.dtcSnapColDtc')}
                        </th>
                        <th scope="col" className="col-dtc-event">
                          {t('editor.testbench.dtcSnapColEvent')}
                        </th>
                        <th scope="col" className="col-dtc-byte">
                          {t('editor.testbench.dtcSnapColByte')}
                        </th>
                        <th scope="col" className="col-dtc-bits">
                          {t('editor.testbench.dtcSnapColBits')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {dtcSnapshot.records.map((rec) => {
                        const bits = decodeIso14229DtcStatusBits(rec.statusByte);
                        const byteHex = `0x${rec.statusByte.toString(16).toUpperCase().padStart(2, '0')}`;
                        return (
                          <tr key={`${rec.dtcHex}-${rec.statusByte}`}>
                            <td className="mono cell-strong cell-nowrap">{rec.dtcHex}</td>
                            <td className="mono col-dtc-event" title={rec.eventName ?? undefined}>
                              <span className="cell-ellipsis">{rec.eventName ?? '—'}</span>
                            </td>
                            <td className="mono cell-nowrap">{byteHex}</td>
                            <td className="col-dtc-bits">
                              <div className="tb-dtc-bits">
                                {bits.length > 0 ? (
                                  bits.map((b) => (
                                    <span
                                      key={b.code}
                                      className={`tb-dtc-bit mono${b.tone === 'error' ? ' is-error' : b.tone === 'warning' ? ' is-warning' : ''}`}
                                      title={language === 'en' ? b.en : b.zh}
                                    >
                                      {b.code}
                                    </span>
                                  ))
                                ) : (
                                  <span className="secondary mono">0x00</span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="tb-precond-hint">{t('editor.testbench.dtcSnapEmpty')}</p>
              )}
            </div>
          </CollapsiblePanel>
        </div>
      ) : null}

      {/* UDS Exchange History Feed */}
      <div className="tb-uds-detail">
        {udsHistory.length > 0 ? (
          udsHistory.map((item, idx) => {
            const asciiDid = decodePrintableAsciiFromHex(item.didDataHex);
            const nrc = item.nrcCode;
            return (
              <div
                key={`${item.epochMs}-${item.requestHex}-${idx}`}
                className={`tb-uds-card${item.status === 'positive' ? ' is-positive' : item.status === 'negative' ? ' is-negative' : ''}`}
                data-testid={`tb-uds-card-${idx}`}
              >
                <div className="tb-alert-head">
                  <strong className="mono">{udsStatusLabel(item.status, t)}</strong>
                  <div className="tb-uds-card-actions">
                    <span className="role-tag mono">
                      SID 0x{item.serviceId.toString(16).toUpperCase().padStart(2, '0')}
                      {nrc != null
                        ? ` · NRC 0x${nrc.toString(16).toUpperCase().padStart(2, '0')}`
                        : ''}
                    </span>
                    <span className="mono secondary">{item.epochMs} ms</span>
                    {item.frameCount > 1 ? (
                      <span className="role-tag mono">
                        {t('editor.testbench.udsFramesBadge', { count: item.frameCount })}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="ghost-button tb-jump-btn"
                      disabled={!canInteract}
                      onClick={() => onSendUds(item.requestHex, 'Resend UDS')}
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      {t('editor.testbench.udsResend')}
                    </button>
                  </div>
                </div>

                {item.rcrrpCount > 0 ? (
                  <div className="tb-uds-rcrrp-note mono" data-testid="tb-uds-rcrrp-note">
                    {t('editor.testbench.udsRcrrpNote', { count: item.rcrrpCount })}
                  </div>
                ) : null}

                <div className="tb-uds-kv">
                  <span className="tb-uds-k">{t('editor.testbench.udsRequestBytes')}</span>
                  <span className="tb-uds-v mono">
                    {item.requestHex}{' '}
                    <button
                      type="button"
                      className="ghost-button tb-jump-btn"
                      aria-label={t('editor.testbench.copyHex')}
                      onClick={() => copyText(item.requestHex)}
                    >
                      <Copy size={11} aria-hidden="true" />
                    </button>
                  </span>
                  <span className="tb-uds-k">{t('editor.testbench.udsResponseBytes')}</span>
                  <span className="tb-uds-v mono">
                    {item.responseHex ?? '—'}
                    {item.responseHex ? (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="ghost-button tb-jump-btn"
                          aria-label={t('editor.testbench.copyHex')}
                          onClick={() => copyText(item.responseHex!)}
                        >
                          <Copy size={11} aria-hidden="true" />
                        </button>
                      </>
                    ) : null}
                  </span>

                  {item.didHex ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsDecodedDid')}</span>
                      <span className="tb-uds-v mono">
                        {item.didHex}
                        {item.didDataHex != null ? `: ${item.didDataHex}` : ' (OK)'}
                        {item.didDecodedU32 != null
                          ? ` (uint32 = ${item.didDecodedU32} / 0x${item.didDecodedU32.toString(16).toUpperCase().padStart(8, '0')})`
                          : ''}
                        {asciiDid ? ` · "${asciiDid}"` : ''}
                      </span>
                    </>
                  ) : null}

                  {item.p2Ms != null ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsTiming')}</span>
                      <span className="tb-uds-v mono">
                        P2 = {item.p2Ms} ms · P2* = {item.p2StarMs ?? 0} ms
                      </span>
                    </>
                  ) : null}

                  {item.securitySeedHex != null ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsDecodedSeed')}</span>
                      <span className="tb-uds-v mono">{item.securitySeedHex}</span>
                    </>
                  ) : null}

                  {item.securityUnlockedLevel != null ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsDecodedUnlocked')}</span>
                      <span className="tb-uds-v mono tb-meta-ok">
                        Level {item.securityUnlockedLevel}
                      </span>
                    </>
                  ) : null}

                  {item.routineIdHex ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsDecodedRoutine')}</span>
                      <span className="tb-uds-v mono">
                        {item.routineIdHex} (sub 0x
                        {(item.routineSubfunction ?? 0).toString(16).toUpperCase().padStart(2, '0')}
                        ){item.routineStatusHex ? ` → ${item.routineStatusHex}` : ''}
                      </span>
                    </>
                  ) : null}

                  {item.dtcCount != null ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsDecodedDtcCount')}</span>
                      <span className="tb-uds-v mono">
                        {item.dtcCount}
                        {item.dtcStatusAvailabilityMask != null
                          ? ` (mask 0x${item.dtcStatusAvailabilityMask.toString(16).toUpperCase().padStart(2, '0')})`
                          : ''}
                      </span>
                    </>
                  ) : null}

                  {item.responseSid === 0x54 ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsDecodedDtcClear')}</span>
                      <span className="tb-uds-v">{t('editor.testbench.udsDecodedDtcClearOk')}</span>
                    </>
                  ) : null}

                  {item.dtcSettingOn != null ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsDecodedDtcSetting')}</span>
                      <span className="tb-uds-v mono">
                        {item.dtcSettingOn ? 'ON (0x01)' : 'OFF (0x02)'}
                      </span>
                    </>
                  ) : null}

                  {nrc != null ? (
                    <>
                      <span className="tb-uds-k">{t('editor.testbench.udsNrcExplain')}</span>
                      <span className="tb-uds-v">
                        <span className="mono">{item.nrcName}</span> —{' '}
                        {language === 'en' ? item.nrcDescriptionEn : item.nrcDescriptionZh}
                      </span>
                    </>
                  ) : null}
                </div>

                {/* 1-Click NRC Remediation Actions */}
                {nrc === 0x7e ||
                nrc === 0x7f ||
                nrc === 0x33 ||
                nrc === 0x36 ||
                nrc === 0x37 ||
                nrc === 0x14 ? (
                  <div
                    className="tb-nrc-guide-bar"
                    data-testid={`tb-nrc-helper-${nrc.toString(16)}`}
                  >
                    {nrc === 0x14 ? (
                      <span className="secondary">
                        {t('editor.testbench.udsNrc14Hint', { max: bufferBytes })}
                      </span>
                    ) : (
                      <span className="secondary" />
                    )}
                    <div className="tb-uds-inline">
                      {nrc === 0x7e || nrc === 0x7f ? (
                        <button
                          type="button"
                          disabled={!canInteract}
                          onClick={() => onSendUds('10 03', 'Extended Session')}
                          data-testid="tb-nrc-action-ext-session"
                        >
                          {t('editor.testbench.udsActionSwitchExt')}
                        </button>
                      ) : null}
                      {nrc === 0x33 ? (
                        <button
                          type="button"
                          onClick={() => onSelectUdsTab('session')}
                          data-testid="tb-nrc-action-go-unlock"
                        >
                          {t('editor.testbench.udsActionGoUnlock')}
                        </button>
                      ) : null}
                      {nrc === 0x36 || nrc === 0x37 ? (
                        <button
                          type="button"
                          disabled={!canInteract}
                          onClick={() => onStepMs(5000)}
                          data-testid="tb-nrc-action-step-5000"
                        >
                          {t('editor.testbench.udsActionStep5s')}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })
        ) : (
          <p className="tb-empty">{t('editor.testbench.emptyUds')}</p>
        )}
      </div>
    </div>
  );
}
