import { useId, useMemo, useState } from 'react';
import { ChevronDown, Copy, RefreshCw, RotateCcw } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { TestbenchDiagnosticInfo, UdsResponseView } from '../../ipc/types';
import {
  parseSingleDidReadRequest,
  type TestbenchDidTargetContext,
  type TestbenchHistoricalUdsEntry,
} from '../delivery/state';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { parseHexPayload } from './TestbenchView';
import {
  buildUds1904RequestHex,
  decodeIso14229DtcStatusBits,
  decodePrintableAsciiFromHex,
  formatFreezeFrameDidValue,
  isUds1904Exchange,
  resolveUdsSnapshotView,
} from './TestbenchDtcDecoder';
import {
  formatCommControlModeShort,
  formatCommControlSubnetShort,
  formatCommControlTypeShort,
  formatEcuResetName,
  formatPowerDownTimeLabel,
  type UdsConsoleTab,
} from './TestbenchUdsConsole';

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
  diag,
  udsHistory,
  historicalUdsHistory = [],
  buildGeneration = 0,
  selectedDidTarget = null,
  bufferBytes,
  canInteract,
  onSendUds,
  onStepMs,
  onSelectUdsTab,
}: {
  diag?: TestbenchDiagnosticInfo | null;
  udsHistory: UdsResponseView[];
  historicalUdsHistory?: TestbenchHistoricalUdsEntry[];
  buildGeneration?: number;
  selectedDidTarget?: TestbenchDidTargetContext | null;
  bufferBytes: number;
  canInteract: boolean;
  onSendUds: (hex: string, label?: string) => void;
  onStepMs: (ms: number) => void;
  onSelectUdsTab: (tab: UdsConsoleTab) => void;
}) {
  const { t, language } = useLocale();
  const snapPanelId = useId();
  const ffPanelId = useId();
  const [snapCollapsed, setSnapCollapsed] = useState(false);
  const [ffCollapsed, setFfCollapsed] = useState(false);
  const snapshotSupported = Boolean(diag?.dem?.snapshotSupported);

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

  // Locate the most recent UDS 0x19 04 freeze-frame snapshot exchange.
  const freezeFrameSnapshot = useMemo(() => {
    const ffIdx = udsHistory.findIndex((item) => isUds1904Exchange(item));
    if (ffIdx === -1) return null;
    const item = udsHistory[ffIdx]!;
    const clearIdx = udsHistory.findIndex(
      (entry) => entry.status === 'positive' && entry.responseSid === 0x54,
    );
    const clearedAfterRead = clearIdx !== -1 && clearIdx < ffIdx;
    const decoded = resolveUdsSnapshotView(item, diag);
    return { item, decoded, clearedAfterRead };
  }, [udsHistory, diag]);

  const monitorTargetDid = useMemo(() => {
    if (selectedDidTarget?.didHex) {
      const targetNum = selectedDidTarget.didNumeric;
      const inCatalog =
        targetNum != null
          ? diag?.dids.find((d) => d.did === targetNum)
          : diag?.dids.find(
              (d) => d.hex.toUpperCase() === selectedDidTarget.didHex.trim().toUpperCase(),
            );
      if (inCatalog) {
        return {
          hex: inCatalog.hex,
          name: inCatalog.name,
          expectedBytes: inCatalog.byteLength,
        };
      }
      return {
        hex: selectedDidTarget.didHex,
        name: selectedDidTarget.didName,
        expectedBytes: selectedDidTarget.expectedByteLength,
      };
    }
    const firstHistDid = historicalUdsHistory
      .map((entry) => parseSingleDidReadRequest(entry.response.requestHex))
      .find((did): did is number => did !== null);
    if (firstHistDid != null) {
      const inCatalog = diag?.dids.find((d) => d.did === firstHistDid);
      if (inCatalog) {
        return {
          hex: inCatalog.hex,
          name: inCatalog.name,
          expectedBytes: inCatalog.byteLength,
        };
      }
    }
    return null;
  }, [selectedDidTarget, diag, historicalUdsHistory]);

  const displayHistory = useMemo(
    () => [
      ...udsHistory.map((item) => ({
        item,
        historical: false as const,
        entryBuildGeneration: buildGeneration > 0 ? buildGeneration : null,
        archivedExpectedBytes: undefined as number | null | undefined,
      })),
      ...historicalUdsHistory.map((entry) => ({
        item: entry.response,
        historical: true as const,
        entryBuildGeneration: entry.buildGeneration > 0 ? entry.buildGeneration : null,
        archivedExpectedBytes: entry.expectedBytes ?? null,
      })),
    ],
    [udsHistory, historicalUdsHistory, buildGeneration],
  );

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
                        {snapshotSupported ? (
                          <th scope="col" className="col-dtc-action">
                            {t('editor.testbench.dtcSnapActionFf')}
                          </th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody>
                      {dtcSnapshot.records.map((rec) => {
                        const bits = decodeIso14229DtcStatusBits(rec.statusByte);
                        const byteHex = `0x${rec.statusByte.toString(16).toUpperCase().padStart(2, '0')}`;
                        const ffReq = buildUds1904RequestHex(rec.dtc, 0xff);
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
                            {snapshotSupported ? (
                              <td className="col-dtc-action cell-nowrap">
                                <button
                                  type="button"
                                  className="ghost-button tb-jump-btn"
                                  disabled={!canInteract}
                                  title={t('editor.testbench.dtcSnapActionFfTitle', {
                                    dtc: rec.dtcHex,
                                  })}
                                  onClick={() =>
                                    onSendUds(ffReq, `Read Freeze-Frame ${rec.dtcHex}`)
                                  }
                                  data-testid={`tb-dtc-snap-ff-${rec.dtcHex}`}
                                >
                                  {t('editor.testbench.dtcSnapActionFf')}
                                </button>
                              </td>
                            ) : null}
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

      {/* Pinned Collapsible Latest Freeze-Frame Snapshot (0x19 04) */}
      {freezeFrameSnapshot ? (
        <div className="tb-dtc-snapshot tb-ff-snapshot" data-testid="tb-ff-snapshot">
          <div className="tb-dtc-snap-head">
            <span className="tb-pane-title">
              {freezeFrameSnapshot.decoded
                ? t('editor.testbench.ffSnapTitle', {
                    dtc: freezeFrameSnapshot.decoded.dtcHex,
                    epoch: freezeFrameSnapshot.item.epochMs,
                  })
                : freezeFrameSnapshot.item.nrcCode != null
                  ? t('editor.testbench.ffSnapNegativeTitle', {
                      nrc: `0x${freezeFrameSnapshot.item.nrcCode.toString(16).toUpperCase().padStart(2, '0')}`,
                    })
                  : t('editor.testbench.ffSnapTitle', {
                      dtc: '0x19 04',
                      epoch: freezeFrameSnapshot.item.epochMs,
                    })}
            </span>
            <div className="tb-uds-inline">
              <button
                type="button"
                className="ghost-button tb-jump-btn mono"
                disabled={!canInteract}
                onClick={() => onSendUds(freezeFrameSnapshot.item.requestHex, 'Refresh Snapshot')}
                data-testid="tb-ff-snap-refresh"
              >
                <RefreshCw size={iconSize.inline} aria-hidden="true" />
                {t('editor.testbench.ffSnapRefresh')}
              </button>
              <button
                type="button"
                className="ghost-button tb-jump-btn"
                aria-expanded={!ffCollapsed}
                aria-controls={ffPanelId}
                aria-label={
                  ffCollapsed
                    ? t('editor.testbench.ffSnapExpandAria')
                    : t('editor.testbench.ffSnapCollapseAria')
                }
                title={
                  ffCollapsed
                    ? t('editor.testbench.ffSnapExpandAria')
                    : t('editor.testbench.ffSnapCollapseAria')
                }
                onClick={() => setFfCollapsed((prev) => !prev)}
                data-testid="tb-ff-snap-toggle"
              >
                <ChevronDown
                  size={iconSize.inline}
                  className="collapsible-chevron is-flip"
                  data-open={!ffCollapsed ? 'true' : 'false'}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {freezeFrameSnapshot.clearedAfterRead ? (
            <p className="tb-field-warn" role="status" data-testid="tb-ff-snap-cleared">
              {t('editor.testbench.ffSnapCleared')}
            </p>
          ) : null}

          <CollapsiblePanel open={!ffCollapsed} id={ffPanelId}>
            <div className="tb-dtc-snap-body tb-ff-snap-body">
              {freezeFrameSnapshot.item.status === 'negative' &&
              freezeFrameSnapshot.item.nrcCode != null ? (
                <div className="tb-ff-state-box is-negative" data-testid="tb-ff-snap-negative">
                  <div className="tb-ff-state-head mono">
                    <strong>
                      NRC 0x
                      {freezeFrameSnapshot.item.nrcCode.toString(16).toUpperCase().padStart(2, '0')}
                    </strong>
                    {freezeFrameSnapshot.item.nrcName ? (
                      <span>{freezeFrameSnapshot.item.nrcName}</span>
                    ) : null}
                  </div>
                  <p className="tb-ff-state-desc">
                    {language === 'en'
                      ? freezeFrameSnapshot.item.nrcDescriptionEn
                      : freezeFrameSnapshot.item.nrcDescriptionZh}
                  </p>
                </div>
              ) : freezeFrameSnapshot.decoded ? (
                (() => {
                  const snap = freezeFrameSnapshot.decoded!;
                  const bits = decodeIso14229DtcStatusBits(snap.statusByte);
                  const statusHex = `0x${snap.statusByte.toString(16).toUpperCase().padStart(2, '0')}`;
                  const reqRecHex =
                    snap.requestedRecordNumber != null
                      ? `0x${snap.requestedRecordNumber.toString(16).toUpperCase().padStart(2, '0')}`
                      : null;
                  return (
                    <>
                      <div className="tb-ff-status-bar">
                        <div className="tb-ff-status-id">
                          <span className="mono cell-strong">{snap.dtcHex}</span>
                          {snap.eventName ? (
                            <span className="mono secondary" title={snap.eventName}>
                              {snap.eventName}
                            </span>
                          ) : null}
                          {reqRecHex ? (
                            <span className="role-tag mono">
                              {t('editor.testbench.ffSnapReqRecord', { hex: reqRecHex })}
                            </span>
                          ) : null}
                        </div>
                        <div className="tb-ff-status-bits-wrap">
                          <span className="secondary tb-ff-status-label">
                            {t('editor.testbench.ffSnapStatusLabel')}
                          </span>
                          <span className="mono cell-strong">{statusHex}</span>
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
                        </div>
                      </div>

                      {snap.parseError ? (
                        <p
                          className="tb-field-warn"
                          role="status"
                          data-testid="tb-ff-snap-parse-err"
                        >
                          {t('editor.testbench.ffSnapParseError', { reason: snap.parseError })}
                        </p>
                      ) : null}

                      {snap.records.length > 0 ? (
                        <div className="tb-ff-records">
                          {snap.records.map((rec) => (
                            <div
                              key={`${rec.recordNumber}-${rec.didCount}`}
                              className="tb-ff-record-group"
                              data-testid={`tb-ff-record-${rec.recordNumber}`}
                            >
                              <div className="tb-ff-record-head mono">
                                {t('editor.testbench.ffSnapRecordGroup', {
                                  num: rec.recordNumber,
                                  hex: rec.recordHex,
                                  count: rec.didCount,
                                })}
                              </div>
                              <div className="eng-table-wrap">
                                <table className="eng-table tb-ff-did-table">
                                  <thead>
                                    <tr>
                                      <th scope="col" className="col-ff-did">
                                        {t('editor.testbench.ffSnapColDid')}
                                      </th>
                                      <th scope="col" className="col-ff-name">
                                        {t('editor.testbench.ffSnapColName')}
                                      </th>
                                      <th scope="col" className="col-ff-raw">
                                        {t('editor.testbench.ffSnapColRaw')}
                                      </th>
                                      <th scope="col" className="col-ff-val">
                                        {t('editor.testbench.ffSnapColDecoded')}
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {rec.dids.map((didItem) => {
                                      const formatted = formatFreezeFrameDidValue(didItem.dataHex);
                                      return (
                                        <tr
                                          key={`${rec.recordNumber}-${didItem.didHex}`}
                                          data-testid={`tb-ff-did-${rec.recordNumber}-${didItem.didHex}`}
                                        >
                                          <td className="mono cell-strong cell-nowrap">
                                            {didItem.didHex}
                                          </td>
                                          <td
                                            className="mono col-ff-name"
                                            title={didItem.name ?? undefined}
                                          >
                                            <span className="cell-ellipsis">
                                              {didItem.name ?? '—'}
                                            </span>
                                          </td>
                                          <td className="mono col-ff-raw">{formatted.rawHex}</td>
                                          <td className="mono col-ff-val">
                                            <div className="tb-sig-val-stack">
                                              <strong>{formatted.primary}</strong>
                                              {formatted.secondary ? (
                                                <span className="secondary tb-sig-val-sub">
                                                  {formatted.secondary}
                                                </span>
                                              ) : null}
                                            </div>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="tb-ff-state-box" data-testid="tb-ff-snap-empty">
                          <div className="tb-ff-state-head">
                            <strong>{t('editor.testbench.ffSnapEmptyTitle')}</strong>
                          </div>
                          <p className="tb-ff-state-desc">
                            {t('editor.testbench.ffSnapEmptyDesc', { status: statusHex })}
                          </p>
                        </div>
                      )}
                    </>
                  );
                })()
              ) : null}
            </div>
          </CollapsiblePanel>
        </div>
      ) : null}

      {/* UDS Exchange History Feed */}
      <div className="tb-uds-detail">
        {buildGeneration > 0 && (selectedDidTarget != null || historicalUdsHistory.length > 0) ? (
          <div
            className="tb-uds-monitor-target-bar mono"
            data-testid="tb-uds-monitor-current-target"
          >
            <span className="tb-did-target-label">
              {t('editor.testbench.didCurrentTargetLabel')}
            </span>
            <span className="role-tag mono" data-testid="tb-uds-monitor-current-build">
              {t('editor.testbench.didBuildContext', { gen: buildGeneration })}
            </span>
            {monitorTargetDid ? (
              <>
                <span className="cell-strong">{monitorTargetDid.hex}</span>
                <span className="tb-byte-badge" data-testid="tb-uds-monitor-expected-len">
                  {monitorTargetDid.expectedBytes != null
                    ? t('editor.testbench.didExpectedLength', {
                        bytes: monitorTargetDid.expectedBytes,
                      })
                    : t('editor.testbench.didExpectedLengthUnknown')}
                </span>
              </>
            ) : null}
          </div>
        ) : null}

        {displayHistory.length > 0 ? (
          displayHistory.map(
            ({ item, historical, entryBuildGeneration, archivedExpectedBytes }, idx) => {
              const asciiDid = decodePrintableAsciiFromHex(item.didDataHex);
              const nrc = item.nrcCode;
              const decodedSnapshot = resolveUdsSnapshotView(item, diag);
              // Restrict single-DID expected-vs-actual length comparison strictly to verified
              // 3-byte single-DID 0x22 reads (`22 XX YY`), never multi-DID raw requests.
              const singleDidRequestId = parseSingleDidReadRequest(item.requestHex);
              const isVerifiedSingleDidRead =
                singleDidRequestId !== null &&
                item.status === 'positive' &&
                item.responseSid === 0x62 &&
                item.did === singleDidRequestId &&
                item.didDataHex != null;
              const expectedDidBytes = !isVerifiedSingleDidRead
                ? null
                : historical
                  ? (archivedExpectedBytes ?? null)
                  : (diag?.dids.find((d) => d.did === singleDidRequestId)?.byteLength ?? null);
              const parsedDidData =
                isVerifiedSingleDidRead && item.didDataHex != null
                  ? parseHexPayload(item.didDataHex)
                  : null;
              const actualDidBytes = parsedDidData?.ok ? parsedDidData.bytes.length : null;
              const didLengthText = !isVerifiedSingleDidRead
                ? null
                : historical
                  ? actualDidBytes != null && expectedDidBytes != null
                    ? t('editor.testbench.didActualExpectedAtReadLength', {
                        actual: actualDidBytes,
                        expected: expectedDidBytes,
                      })
                    : actualDidBytes != null
                      ? t('editor.testbench.didActualLengthOnly', { actual: actualDidBytes })
                      : null
                  : actualDidBytes != null && expectedDidBytes != null
                    ? t('editor.testbench.didActualExpectedLength', {
                        actual: actualDidBytes,
                        expected: expectedDidBytes,
                      })
                    : actualDidBytes != null
                      ? t('editor.testbench.didActualLengthOnly', { actual: actualDidBytes })
                      : null;
              const historicalBadgeText =
                entryBuildGeneration != null
                  ? t('editor.testbench.udsHistoricalBuildGenBadge', { gen: entryBuildGeneration })
                  : t('editor.testbench.udsHistoricalBuildBadge');
              const historicalInlineText =
                entryBuildGeneration != null
                  ? t('editor.testbench.udsHistoricalSourceInline', { gen: entryBuildGeneration })
                  : t('editor.testbench.udsHistoricalSourceInlineGeneric');
              return (
                <div
                  key={`${historical ? 'hist' : 'live'}-${item.epochMs}-${item.requestHex}-${idx}`}
                  className={`tb-uds-card${
                    historical
                      ? ' is-historical'
                      : item.status === 'positive'
                        ? ' is-positive'
                        : item.status === 'negative'
                          ? ' is-negative'
                          : ''
                  }`}
                  data-testid={`tb-uds-card-${idx}`}
                  data-historical={historical ? 'true' : undefined}
                >
                  <div className="tb-alert-head">
                    <div className="tb-uds-card-title-group">
                      <strong className="mono">{udsStatusLabel(item.status, t)}</strong>
                      {historical ? (
                        <span
                          className="tb-uds-historical-badge"
                          data-testid={`tb-uds-historical-badge-${idx}`}
                        >
                          {historicalBadgeText}
                        </span>
                      ) : entryBuildGeneration != null ? (
                        <span
                          className="role-tag mono"
                          data-testid={`tb-uds-live-build-badge-${idx}`}
                        >
                          {t('editor.testbench.didBuildContext', { gen: entryBuildGeneration })}
                        </span>
                      ) : null}
                    </div>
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
                        title={
                          !canInteract ? t('editor.testbench.didReadDisabledNotRunning') : undefined
                        }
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
                        <span className="tb-uds-v tb-did-payload-line mono">
                          {historical ? (
                            <span
                              className="tb-uds-historical-badge tb-uds-historical-badge-inline"
                              data-testid={`tb-uds-card-payload-historical-${idx}`}
                            >
                              {historicalInlineText}
                            </span>
                          ) : null}
                          <span>
                            {item.didHex}
                            {item.didDataHex != null ? `: ${item.didDataHex}` : ' (OK)'}
                            {item.didDecodedU32 != null
                              ? ` (uint32 = ${item.didDecodedU32} / 0x${item.didDecodedU32.toString(16).toUpperCase().padStart(8, '0')})`
                              : ''}
                            {asciiDid ? ` · "${asciiDid}"` : ''}
                          </span>
                        </span>
                        {didLengthText ? (
                          <>
                            <span className="tb-uds-k">
                              {historical
                                ? t('editor.testbench.udsHistoricalLengthLabel')
                                : t('editor.testbench.udsExpectedLength')}
                            </span>
                            <span
                              className="tb-uds-v mono"
                              data-testid={`tb-uds-card-length-${idx}`}
                            >
                              {didLengthText}
                            </span>
                          </>
                        ) : null}
                      </>
                    ) : null}

                    {item.sessionId != null && item.serviceId === 0x10 ? (
                      <>
                        <span className="tb-uds-k">{t('editor.testbench.udsDecodedSession')}</span>
                        <span className="tb-uds-v mono">
                          {item.sessionId === 0x01
                            ? t('editor.testbench.sessionDefault')
                            : item.sessionId === 0x02
                              ? t('editor.testbench.sessionProgramming')
                              : item.sessionId === 0x03
                                ? t('editor.testbench.sessionExtended')
                                : t('editor.testbench.sessionOther', {
                                    code: `0x${item.sessionId.toString(16).toUpperCase().padStart(2, '0')}`,
                                  })}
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

                    {item.bootloaderHandoffReady ? (
                      <>
                        <span className="tb-uds-k">
                          {t('editor.testbench.udsDecodedBootHandoff')}
                        </span>
                        <span
                          className="tb-uds-v tb-meta-ok"
                          data-testid="tb-uds-decoded-boot-ready"
                        >
                          {t('editor.testbench.udsDecodedBootHandoffReady')}
                        </span>
                      </>
                    ) : null}

                    {item.commControlType != null ? (
                      <>
                        <span className="tb-uds-k">
                          {t('editor.testbench.udsDecodedCommControl')}
                        </span>
                        <span className="tb-uds-v mono" data-testid="tb-uds-decoded-comm-control">
                          {formatCommControlModeShort(item.commControlType)}
                          {item.commControlCommType != null
                            ? ` · ${formatCommControlTypeShort(item.commControlCommType)}`
                            : ''}
                          {item.commControlSubnet != null
                            ? ` · ${formatCommControlSubnetShort(item.commControlSubnet)}`
                            : ''}
                        </span>
                      </>
                    ) : null}

                    {item.ecuResetType != null ? (
                      <>
                        <span className="tb-uds-k">{t('editor.testbench.udsDecodedEcuReset')}</span>
                        <span className="tb-uds-v mono" data-testid="tb-uds-decoded-ecu-reset">
                          0x{item.ecuResetType.toString(16).toUpperCase().padStart(2, '0')}{' '}
                          {formatEcuResetName(item.ecuResetType)}
                          {item.powerDownTime != null
                            ? ` · ${formatPowerDownTimeLabel(item.powerDownTime, t)}`
                            : ''}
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
                          {(item.routineSubfunction ?? 0)
                            .toString(16)
                            .toUpperCase()
                            .padStart(2, '0')}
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

                    {decodedSnapshot ? (
                      <>
                        <span className="tb-uds-k">{t('editor.testbench.udsDecodedSnapshot')}</span>
                        <span className="tb-uds-v mono">
                          {decodedSnapshot.records.length > 0
                            ? t('editor.testbench.udsDecodedSnapshotCount', {
                                dtc: decodedSnapshot.dtcHex,
                                status: `0x${decodedSnapshot.statusByte.toString(16).toUpperCase().padStart(2, '0')}`,
                                count: decodedSnapshot.records.length,
                              })
                            : t('editor.testbench.udsDecodedSnapshotEmpty', {
                                dtc: decodedSnapshot.dtcHex,
                                status: `0x${decodedSnapshot.statusByte.toString(16).toUpperCase().padStart(2, '0')}`,
                              })}
                        </span>
                      </>
                    ) : null}

                    {item.responseSid === 0x54 ? (
                      <>
                        <span className="tb-uds-k">{t('editor.testbench.udsDecodedDtcClear')}</span>
                        <span className="tb-uds-v">
                          {t('editor.testbench.udsDecodedDtcClearOk')}
                        </span>
                      </>
                    ) : null}

                    {item.dtcSettingOn != null ? (
                      <>
                        <span className="tb-uds-k">
                          {t('editor.testbench.udsDecodedDtcSetting')}
                        </span>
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
            },
          )
        ) : (
          <p className="tb-empty">{t('editor.testbench.emptyUds')}</p>
        )}
      </div>
    </div>
  );
}
