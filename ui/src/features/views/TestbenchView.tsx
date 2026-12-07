import { useMemo, useState } from 'react';
import { AlertTriangle, Play, RefreshCw, Send, Square, StepForward, XCircle } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type {
  DecodedSignalValue,
  TestbenchChannelMode,
  TestbenchFrame,
  TestbenchTraceEntry,
  UdsResponseView,
} from '../../ipc/types';
import { projectNeedsSave } from '../project/state';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { targetLabel } from '../../shared/ui/labels';
import { SelectField } from '../../shared/ui/SelectField';
import { OwnedLog } from '../../shared/ui/Dialog';
import { iconSize } from '../../shared/ui/icons';
import { BatchBar } from '../editing/ObjectEditor';
import { buildCommunicationModel } from './model';
import { formatHexIdentifier } from './bitLayout';

type MonitorTab = 'traces' | 'signals' | 'uds' | 'logs';
type StimulusMode = 'configured' | 'raw';

const CHANNEL_MODE_OPTIONS: { value: TestbenchChannelMode; label: string }[] = [
  { value: 'STARTED', label: 'STARTED' },
  { value: 'STOPPED', label: 'STOPPED' },
  { value: 'OFFLINE', label: 'OFFLINE' },
  { value: 'BUS_OFF', label: 'BUS_OFF' },
];

function comBitPos(startBit: number, bigEndian: boolean, ordinal: number): number {
  return bigEndian ? ((startBit ^ 7) + ordinal) ^ 7 : startBit + ordinal;
}

function comBitShift(bitLength: number, bigEndian: boolean, ordinal: number): number {
  return bigEndian ? bitLength - 1 - ordinal : ordinal;
}

function roundUpWireLength(fd: boolean, length: number): number {
  if (!fd) return Math.min(8, Math.max(0, length));
  for (const valid of [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64]) {
    if (valid >= length) return valid;
  }
  return 64;
}

/** Client-side live preview matching `Com.c` and Rust `core::integration::testbench`. */
export function previewEncodedPayloadHex(
  frame: TestbenchFrame,
  overrides: Record<string, number>,
): string {
  const wireLen = roundUpWireLength(
    frame.fd || frame.dlc > 8,
    Math.max(frame.dlc, frame.frameOffset + frame.pduLength),
  );
  const bytes = new Uint8Array(wireLen);
  const pduEnd = Math.min(wireLen, frame.frameOffset + frame.pduLength);
  for (let i = frame.frameOffset; i < pduEnd; i++) {
    bytes[i] = frame.unusedByte & 0xff;
  }
  for (const sig of frame.signals) {
    const rawVal = overrides[sig.id] ?? sig.initialValue;
    const width = Math.max(1, Math.min(32, sig.bitLength));
    const mask = width === 32 ? 0xffffffffn : (1n << BigInt(width)) - 1n;
    const encoded = BigInt.asUintN(64, BigInt(Math.trunc(rawVal))) & mask;
    for (let ordinal = 0; ordinal < width; ordinal++) {
      const pduBit = comBitPos(sig.startBit, sig.bigEndian, ordinal);
      const byteOffset = frame.frameOffset + Math.floor(pduBit / 8);
      if (byteOffset >= wireLen) continue;
      const bitMask = 1 << (pduBit % 8);
      const shift = BigInt(comBitShift(width, sig.bigEndian, ordinal));
      if (((encoded >> shift) & 1n) !== 0n) {
        bytes[byteOffset] |= bitMask;
      } else {
        bytes[byteOffset] &= ~bitMask;
      }
    }
  }
  if (!bytes.length) return '-';
  return Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
}

function formatCanIdLabel(canId: number, extended: boolean): string {
  return formatHexIdentifier(canId, extended ? 8 : 3);
}

function sessionLabel(
  sessionId: number,
  t: (key: string, params?: Record<string, unknown>) => string,
) {
  if (sessionId === 0x01) return t('editor.testbench.sessionDefault');
  if (sessionId === 0x03) return t('editor.testbench.sessionExtended');
  return t('editor.testbench.sessionOther', {
    code: `0x${sessionId.toString(16).toUpperCase().padStart(2, '0')}`,
  });
}

function udsStatusLabel(status: UdsResponseView['status'], t: (key: string) => string): string {
  if (status === 'positive') return t('editor.testbench.udsStatusPositive');
  if (status === 'negative') return t('editor.testbench.udsStatusNegative');
  if (status === 'suppressed') return t('editor.testbench.udsStatusSuppressed');
  return t('editor.testbench.udsStatusNoResponse');
}

export function TestbenchView({ controller: c }: { controller: Workbench }) {
  const { t, text, language } = useLocale();
  const [stimulusMode, setStimulusMode] = useState<StimulusMode>('configured');
  const [selectedFrameId, setSelectedFrameId] = useState<string>('');
  const [signalDrafts, setSignalDrafts] = useState<Record<string, number>>({});
  const [rawChannelId, setRawChannelId] = useState<string>('0');
  const [rawFormat, setRawFormat] = useState<'standard' | 'extended'>('standard');
  const [rawFd, setRawFd] = useState<'classic' | 'fd'>('classic');
  const [rawCanIdText, setRawCanIdText] = useState<string>('0x320');
  const [rawPayloadText, setRawPayloadText] = useState<string>('78 56 34 12');
  const [customUdsText, setCustomUdsText] = useState<string>('');
  const [monitorTab, setMonitorTab] = useState<MonitorTab>('traces');
  const [traceFilter, setTraceFilter] = useState<string>('ALL');

  const tree = useMemo(() => groupedObjectTree(c.projection?.objects ?? []), [c.projection]);
  const marks = useObjectMarks(c, tree);
  const comm = useMemo(
    () =>
      buildCommunicationModel(
        c.projection,
        c.integrationInspection,
        c.changes,
        marks,
        c.savedValues,
      ),
    [c.projection, c.integrationInspection, c.changes, marks, c.savedValues],
  );

  const snapshot = c.testbenchSnapshot;
  const catalog = snapshot?.catalog ?? null;
  const channels = useMemo(() => catalog?.channels ?? [], [catalog]);
  const rxFrames = useMemo(
    () => (catalog?.frames ?? []).filter((f) => f.direction === 'rx'),
    [catalog],
  );
  const activeFrame = useMemo(() => {
    if (!rxFrames.length) return null;
    return rxFrames.find((f) => f.id === selectedFrameId) ?? rxFrames[0]!;
  }, [rxFrames, selectedFrameId]);

  const effectiveUnsaved =
    c.unapplied || projectNeedsSave(c) || snapshot?.staleReason === 'unsaved_changes';
  const backendStale = snapshot?.freshness === 'stale';
  const isStale = effectiveUnsaved || backendStale;
  const isRunning = snapshot?.state === 'running';
  const isFresh = snapshot?.freshness === 'fresh' && !effectiveUnsaved;
  const canInteract = isRunning && isFresh && !c.busy;
  const nativeBlocked = Boolean(c.executionReason) || !c.capabilities?.nativeExecution;
  const appNotInitialized = Boolean(c.workspace && !c.workspace.applicationInitialized);
  const canBuild =
    !c.busy &&
    !effectiveUnsaved &&
    !nativeBlocked &&
    !appNotInitialized &&
    c.errorCount === 0 &&
    Boolean(c.workspace?.integrationCandidate);
  const canStart = !c.busy && isFresh && !isRunning && !nativeBlocked;

  const visibleTraces = useMemo(() => {
    const all = (snapshot?.traces ?? []).filter((tr) => tr.id > c.testbenchClearedBeforeId);
    const reversed = [...all].reverse();
    return reversed.filter((tr) => {
      if (traceFilter === 'ALL') return true;
      if (traceFilter === 'UDS') {
        return (
          tr.kind === 'uds_request' || tr.kind === 'uds_positive' || tr.kind === 'uds_negative'
        );
      }
      if (traceFilter === 'GW') return tr.kind === 'gateway';
      return tr.channelName === traceFilter;
    });
  }, [snapshot?.traces, c.testbenchClearedBeforeId, traceFilter]);

  const signalRows: DecodedSignalValue[] = useMemo(() => snapshot?.signals ?? [], [snapshot]);

  const encodedPreview = useMemo(() => {
    if (!activeFrame) return '-';
    return previewEncodedPayloadHex(activeFrame, signalDrafts);
  }, [activeFrame, signalDrafts]);

  const resolveCommJump = (
    channelName: string,
    frameName?: string | null,
    canId?: number | null,
    signalName?: string | null,
  ) => {
    const matchedFrame = comm.frames.find((frame) => {
      if (frameName && frame.name === frameName) return true;
      if (canId != null) {
        const parsed = frame.canIdRaw.trim().toLowerCase().startsWith('0x')
          ? Number.parseInt(frame.canIdRaw, 16)
          : Number.parseInt(frame.canIdRaw, 10);
        if (parsed === canId) return true;
      }
      return false;
    });
    const matchedSignal =
      matchedFrame && signalName
        ? matchedFrame.signals.find((sig) => sig.name === signalName)
        : matchedFrame?.signals[0];
    const targetChannel = matchedFrame?.channelId ?? comm.channels[0]?.id ?? channelName;
    c.setCommFocus({
      channel: targetChannel,
      frameId: matchedFrame?.id,
      signalId: matchedSignal?.id,
    });
    c.openDocument({ kind: 'communication' });
  };

  const handleSendConfiguredFrame = () => {
    if (!activeFrame || !canInteract) return;
    const signalValues: Record<string, number> = {};
    for (const sig of activeFrame.signals) {
      signalValues[sig.id] = signalDrafts[sig.id] ?? sig.initialValue;
    }
    c.sendVirtualEcuCan({
      channelId: activeFrame.channelId,
      canId: activeFrame.canId,
      extended: activeFrame.extended,
      fd: activeFrame.fd,
      frameId: activeFrame.id,
      signalValues,
      rawPayloadHex: null,
      advanceMs: catalog?.defaultStepMs ?? 10,
    });
  };

  const handleSendRawFrame = () => {
    if (!canInteract) return;
    const parsedId = Number.parseInt(rawCanIdText.trim(), 16);
    if (!Number.isFinite(parsedId) || parsedId < 0) return;
    c.sendVirtualEcuCan({
      channelId: Number(rawChannelId) || 0,
      canId: parsedId,
      extended: rawFormat === 'extended',
      fd: rawFd === 'fd',
      frameId: null,
      signalValues: {},
      rawPayloadHex: rawPayloadText.trim(),
      advanceMs: catalog?.defaultStepMs ?? 10,
    });
  };

  const handleSendUds = (hex: string, label?: string) => {
    if (!canInteract || !hex.trim()) return;
    c.sendVirtualEcuUds({
      requestHex: hex.trim(),
      label: label ?? null,
    });
  };

  const bannerToneClass = isStale
    ? 'is-stale'
    : isRunning
      ? 'is-running'
      : c.testbenchError
        ? 'is-error'
        : '';

  const bannerTitle = effectiveUnsaved
    ? t('editor.testbench.bannerUnsaved')
    : isRunning && isStale
      ? t('editor.testbench.bannerStaleRunning')
      : isStale
        ? t('editor.testbench.bannerStale')
        : isRunning
          ? t('editor.testbench.bannerRunning')
          : isFresh
            ? t('editor.testbench.bannerReady')
            : t('editor.testbench.bannerNotBuilt');

  const defaultStepMs = catalog?.defaultStepMs ?? 10;
  const diag = catalog?.diagnostic ?? null;
  const udsHistory: UdsResponseView[] = c.testbenchUdsHistory.length
    ? c.testbenchUdsHistory
    : snapshot?.lastUds
      ? [snapshot.lastUds]
      : [];

  const filterChoices = useMemo(() => {
    const base = [{ id: 'ALL', label: t('editor.testbench.filterAll') }];
    for (const ch of channels) {
      base.push({ id: ch.name, label: ch.name });
    }
    base.push({ id: 'UDS', label: t('editor.testbench.filterUds') });
    base.push({ id: 'GW', label: t('editor.testbench.filterGateway') });
    return base;
  }, [channels, t]);

  if (!c.workspace) {
    return (
      <div className="document-page stage-centered testbench-stage">
        <p className="empty-state">{t('shell.reason.noProject')}</p>
      </div>
    );
  }

  return (
    <div
      className="document-page stage-centered testbench-stage"
      data-testid="virtual-ecu-testbench"
    >
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">{t('editor.testbench.title')}</span>
            <span className="role-tag role-teal">HostBatchV2 · C99 + FreeRTOS SC1</span>
          </h1>
          <p className="stage-subtitle">{t('editor.testbench.subtitle')}</p>
        </div>
        <div className="stage-actions">
          {c.busy ? (
            <button
              type="button"
              className="danger-button"
              onClick={() => void c.cancelOperation()}
            >
              <XCircle size={iconSize.inline} aria-hidden="true" />
              {t('action.cancelOperation')}
            </button>
          ) : null}
          <button
            type="button"
            disabled={!canBuild}
            onClick={() => c.buildTestbenchEcu()}
            data-testid="tb-rebuild-btn"
          >
            <RefreshCw size={iconSize.inline} aria-hidden="true" />
            {isRunning && isStale
              ? t('editor.testbench.stopAndRebuild')
              : t('action.rebuildTestbench')}
          </button>
          {isRunning ? (
            <button
              type="button"
              className="danger-button"
              disabled={Boolean(c.busy)}
              onClick={() => c.stopVirtualEcu()}
              data-testid="tb-stop-btn"
            >
              <Square size={iconSize.inline} aria-hidden="true" />
              {t('action.stopVirtualEcu')}
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={!canStart}
              onClick={() => c.startVirtualEcu()}
              data-testid="tb-start-btn"
            >
              <Play size={iconSize.inline} aria-hidden="true" />
              {t('action.startVirtualEcu')}
            </button>
          )}
        </div>
      </header>

      {/* Honest Freshness & Session Status Banner */}
      <section
        className={`tb-status-banner ${bannerToneClass}`}
        data-testid="tb-status-banner"
        data-freshness={effectiveUnsaved ? 'unsaved' : (snapshot?.freshness ?? 'not_built')}
      >
        <div className="tb-status-left">
          <span className={`tb-status-dot ${bannerToneClass}`} aria-hidden="true" />
          <div className="tb-status-copy">
            <span className="tb-status-title" title={bannerTitle}>
              {bannerTitle}
            </span>
            <span className="tb-status-meta mono">
              {t('editor.testbench.bannerMeta', {
                target: targetLabel(c.buildTarget),
                epochMs: snapshot?.epochMs ?? 0,
                session: sessionLabel(snapshot?.activeSession ?? 0x01, t),
              })}
            </span>
          </div>
        </div>
        <div className="tb-status-actions">
          {effectiveUnsaved ? (
            <button type="button" className="primary-button" onClick={() => c.requestSave()}>
              {t('action.previewSave')}
            </button>
          ) : null}
          {!effectiveUnsaved && appNotInitialized ? (
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(c.busy)}
              onClick={() => void c.previewApplicationInitialization()}
            >
              {t('action.initializeApplication')}
            </button>
          ) : null}
          {c.errorCount > 0 ? (
            <button
              type="button"
              className="danger-button"
              onClick={() => c.setToolWindow('problems')}
            >
              {t('editor.arch.errorsShort', { count: c.errorCount })}
            </button>
          ) : null}
          {nativeBlocked ? (
            <button type="button" onClick={() => c.setSettingsOpen(true)}>
              {t('action.executionTools')}
            </button>
          ) : null}
        </div>
      </section>

      {/* Transparent Environment / Prerequisite / Build Error Notices */}
      {nativeBlocked ? (
        <div className="tb-alert-box is-warning" role="status" data-testid="tb-env-notice">
          <div className="tb-alert-head">
            <span className="tb-alert-title">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              {t('editor.testbench.envUnavailable', {
                reason: text(c.executionReason) || t('shell.app.noNativeExecution'),
              })}
            </span>
          </div>
        </div>
      ) : null}

      {appNotInitialized ? (
        <div className="tb-alert-box is-warning" role="status">
          <p className="tb-alert-text">{t('editor.testbench.appInitRequired')}</p>
        </div>
      ) : null}

      {c.errorCount > 0 ? (
        <div className="tb-alert-box" role="alert">
          <p className="tb-alert-text">
            {t('editor.testbench.blockingErrors', { count: c.errorCount })}
          </p>
        </div>
      ) : null}

      {c.testbenchError ? (
        <div className="tb-alert-box" role="alert" data-testid="tb-error-box">
          <div className="tb-alert-head">
            <span className="tb-alert-title">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              {t('editor.testbench.buildFailureTitle')}
            </span>
            <button type="button" onClick={() => c.setSettingsOpen(true)}>
              {t('action.executionTools')}
            </button>
          </div>
          <p className="tb-alert-text">{t('editor.testbench.buildFailureHint')}</p>
          <OwnedLog text={text(c.testbenchError)} label={t('editor.dialog.details')} />
        </div>
      ) : null}

      {c.testbenchRejection ? (
        <div className="tb-alert-box is-warning" role="status" data-testid="tb-rejection-box">
          <span className="tb-alert-title">{t('editor.testbench.rejectionTitle')}</span>
          <p className="tb-alert-text mono">{c.testbenchRejection}</p>
        </div>
      ) : null}

      {/* Balanced Left / Right Dual-Column Testbench */}
      <div className="tb-split">
        {/* LEFT: CAN Stimulus + UDS Quick Panel */}
        <div className="tb-col">
          <section className="tb-pane" aria-label={t('editor.testbench.canPaneTitle')}>
            <div className="tb-pane-head">
              <span className="tb-pane-title">{t('editor.testbench.canPaneTitle')}</span>
              <div className="seg-group" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={stimulusMode === 'configured'}
                  className={`seg-btn${stimulusMode === 'configured' ? ' active' : ''}`}
                  onClick={() => setStimulusMode('configured')}
                >
                  {t('editor.testbench.modeConfigured')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={stimulusMode === 'raw'}
                  className={`seg-btn${stimulusMode === 'raw' ? ' active' : ''}`}
                  onClick={() => setStimulusMode('raw')}
                >
                  {t('editor.testbench.modeRaw')}
                </button>
              </div>
            </div>

            <div className="tb-pane-body">
              {stimulusMode === 'configured' ? (
                activeFrame ? (
                  <>
                    <div className="tb-field-row">
                      <span className="tb-field-label">{t('editor.testbench.selectFrame')}</span>
                      <SelectField
                        className="tb-frame-select"
                        ariaLabel={t('editor.testbench.selectFrame')}
                        value={activeFrame.id}
                        onValueChange={setSelectedFrameId}
                        options={rxFrames.map((frame) => ({
                          value: frame.id,
                          label: `[${frame.channelName}] ${frame.name} (${formatCanIdLabel(frame.canId, frame.extended)} · ${frame.dlc}B${frame.fd ? ' FD' : ''})`,
                        }))}
                      />
                    </div>

                    {activeFrame.gatewayTargetChannel != null &&
                    activeFrame.gatewayTargetCanId != null ? (
                      <div className="tb-gw-hint mono">
                        {t('editor.testbench.gatewayForwardHint', {
                          channel: activeFrame.gatewayTargetChannel,
                          id: formatCanIdLabel(
                            activeFrame.gatewayTargetCanId,
                            activeFrame.extended,
                          ),
                        })}
                      </div>
                    ) : null}

                    {activeFrame.signals.length > 0 ? (
                      <div className="tb-signal-list">
                        {activeFrame.signals.map((sig) => {
                          const val = signalDrafts[sig.id] ?? sig.initialValue;
                          const sliderMax = Math.min(sig.maxValue, sig.minValue + 4095);
                          const rangeTitle = t('editor.testbench.signalRangeHint', {
                            min: sig.minValue,
                            max: sig.maxValue,
                            type: sig.nativeType,
                            bits: sig.bitLength,
                          });
                          return (
                            <div key={sig.id} className="tb-signal-row" title={rangeTitle}>
                              <span className="tb-signal-name mono" title={sig.name}>
                                {sig.name}
                              </span>
                              <input
                                type="range"
                                className="tb-signal-range"
                                aria-label={sig.name}
                                min={sig.minValue}
                                max={sliderMax}
                                value={Math.max(sig.minValue, Math.min(sliderMax, val))}
                                onChange={(e) => {
                                  const next = Number(e.target.value);
                                  setSignalDrafts((prev) => ({ ...prev, [sig.id]: next }));
                                }}
                              />
                              <input
                                type="number"
                                className="tb-signal-input mono"
                                aria-label={`${sig.name} value`}
                                min={sig.minValue}
                                max={sig.maxValue}
                                value={val}
                                onChange={(e) => {
                                  const next = Number(e.target.value);
                                  if (Number.isFinite(next)) {
                                    setSignalDrafts((prev) => ({
                                      ...prev,
                                      [sig.id]: Math.trunc(next),
                                    }));
                                  }
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    <div className="tb-hex-preview mono">
                      <span className="tb-field-label">{t('editor.testbench.encodedPreview')}</span>
                      <span className="tb-hex-bytes" title={encodedPreview}>
                        {encodedPreview}
                      </span>
                    </div>

                    <div className="tb-action-bar">
                      <button
                        type="button"
                        className="primary-button"
                        disabled={!canInteract}
                        onClick={handleSendConfiguredFrame}
                        data-testid="tb-send-can-btn"
                      >
                        <Send size={iconSize.inline} aria-hidden="true" />
                        {t('editor.testbench.sendFrame')}
                      </button>
                      <button
                        type="button"
                        disabled={!canInteract}
                        onClick={() => c.stepVirtualEcu(defaultStepMs)}
                        data-testid="tb-step-btn"
                      >
                        <StepForward size={iconSize.inline} aria-hidden="true" />
                        {t('editor.testbench.stepBtn', { ms: defaultStepMs })}
                      </button>
                      <button
                        type="button"
                        disabled={!canInteract}
                        onClick={() => c.stepVirtualEcu(100)}
                      >
                        {t('editor.testbench.stepBtn', { ms: 100 })}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="field-help">{t('editor.testbench.noRxFrames')}</p>
                )
              ) : (
                <>
                  <div className="tb-raw-grid">
                    <div className="tb-raw-field">
                      <span className="tb-field-label">{t('editor.testbench.rawChannel')}</span>
                      <SelectField
                        className="tb-compact-select"
                        ariaLabel={t('editor.testbench.rawChannel')}
                        value={rawChannelId}
                        onValueChange={setRawChannelId}
                        options={(channels.length
                          ? channels
                          : [{ controllerId: 0, name: 'CAN0' }]
                        ).map((ch) => ({
                          value: String(ch.controllerId),
                          label: ch.name,
                        }))}
                      />
                    </div>
                    <div className="tb-raw-field">
                      <span className="tb-field-label">{t('editor.testbench.rawFormat')}</span>
                      <SelectField
                        className="tb-compact-select"
                        ariaLabel={t('editor.testbench.rawFormat')}
                        value={rawFormat}
                        onValueChange={(next) => setRawFormat(next as 'standard' | 'extended')}
                        options={[
                          { value: 'standard', label: t('editor.testbench.formatStandard') },
                          { value: 'extended', label: t('editor.testbench.formatExtended') },
                        ]}
                      />
                    </div>
                    <div className="tb-raw-field">
                      <span className="tb-field-label">Classical / FD</span>
                      <SelectField
                        className="tb-compact-select"
                        ariaLabel="Classical / CAN FD"
                        value={rawFd}
                        onValueChange={(next) => setRawFd(next as 'classic' | 'fd')}
                        options={[
                          { value: 'classic', label: t('editor.testbench.frameClassical') },
                          { value: 'fd', label: t('editor.testbench.frameFd') },
                        ]}
                      />
                    </div>
                    <div className="tb-raw-field">
                      <label className="tb-field-label" htmlFor="tb-raw-can-id">
                        {t('editor.testbench.rawCanId')}
                      </label>
                      <input
                        id="tb-raw-can-id"
                        className="tb-raw-input mono"
                        value={rawCanIdText}
                        onChange={(e) => setRawCanIdText(e.target.value)}
                      />
                    </div>
                    <div className="tb-raw-field tb-raw-field-full">
                      <label className="tb-field-label" htmlFor="tb-raw-payload">
                        {t('editor.testbench.rawPayload')}
                      </label>
                      <input
                        id="tb-raw-payload"
                        className="tb-raw-input mono"
                        value={rawPayloadText}
                        placeholder={t('editor.testbench.rawPayloadPlaceholder')}
                        onChange={(e) => setRawPayloadText(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="tb-action-bar">
                    <button
                      type="button"
                      className="primary-button"
                      disabled={!canInteract}
                      onClick={handleSendRawFrame}
                    >
                      <Send size={iconSize.inline} aria-hidden="true" />
                      {t('editor.testbench.sendFrame')}
                    </button>
                  </div>
                </>
              )}

              {channels.length > 0 ? (
                <div className="tb-channel-modes">
                  <span className="tb-field-label">{t('editor.testbench.channelModesTitle')}</span>
                  <div className="tb-channel-mode-list">
                    {channels.map((ch) => {
                      const mode: TestbenchChannelMode =
                        snapshot?.channelModes[ch.controllerId] ?? 'STARTED';
                      return (
                        <div key={ch.controllerId} className="tb-channel-mode-item mono">
                          <span>{ch.name}</span>
                          <SelectField
                            variant="cell"
                            className="tb-compact-select"
                            ariaLabel={`${ch.name} mode`}
                            value={mode}
                            disabled={!canInteract}
                            onValueChange={(next) =>
                              c.setVirtualEcuChannelMode(
                                ch.controllerId,
                                next as TestbenchChannelMode,
                              )
                            }
                            options={CHANNEL_MODE_OPTIONS}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          {/* UDS Quick Diagnostic Panel */}
          <section className="tb-pane" aria-label={t('editor.testbench.udsPaneTitle')}>
            <div className="tb-pane-head">
              <span className="tb-pane-title">{t('editor.testbench.udsPaneTitle')}</span>
              {diag ? (
                <span className="tb-pane-meta mono">
                  {diag.channelName} · {formatCanIdLabel(diag.requestCanId, diag.requestExtended)} →{' '}
                  {formatCanIdLabel(diag.responseCanId, diag.responseExtended)}
                </span>
              ) : null}
            </div>
            <div className="tb-pane-body">
              {diag ? (
                <>
                  <div className="tb-uds-grid">
                    <button
                      type="button"
                      className="tb-uds-btn"
                      disabled={!canInteract}
                      onClick={() => handleSendUds('10 01', 'Default Session')}
                      data-testid="tb-uds-10-01"
                    >
                      <span className="tb-uds-btn-hex mono">10 01</span>
                      <span className="tb-uds-btn-desc">
                        {t('editor.testbench.udsDefaultSession')}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tb-uds-btn"
                      disabled={!canInteract}
                      onClick={() => handleSendUds('10 03', 'Extended Session')}
                      data-testid="tb-uds-10-03"
                    >
                      <span className="tb-uds-btn-hex mono">10 03</span>
                      <span className="tb-uds-btn-desc">
                        {t('editor.testbench.udsExtendedSession')}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tb-uds-btn"
                      disabled={!canInteract}
                      onClick={() => handleSendUds('3E 00', 'TesterPresent')}
                      data-testid="tb-uds-3e-00"
                    >
                      <span className="tb-uds-btn-hex mono">3E 00</span>
                      <span className="tb-uds-btn-desc">
                        {t('editor.testbench.udsTesterPresent')}
                      </span>
                    </button>
                    {diag.dids.map((did) => {
                      const hi = ((did.did >> 8) & 0xff)
                        .toString(16)
                        .toUpperCase()
                        .padStart(2, '0');
                      const lo = (did.did & 0xff).toString(16).toUpperCase().padStart(2, '0');
                      const req = `22 ${hi} ${lo}`;
                      return (
                        <button
                          key={did.did}
                          type="button"
                          className="tb-uds-btn"
                          disabled={!canInteract}
                          onClick={() => handleSendUds(req, `Read ${did.name}`)}
                          data-testid={`tb-uds-22-${hi}${lo}`}
                        >
                          <span className="tb-uds-btn-hex mono">{req}</span>
                          <span className="tb-uds-btn-desc" title={did.name}>
                            {t('editor.testbench.udsReadDid', { name: did.name })}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="tb-uds-custom">
                    <input
                      type="text"
                      className="mono"
                      aria-label={t('editor.testbench.sendUds')}
                      placeholder={t('editor.testbench.udsCustomPlaceholder')}
                      value={customUdsText}
                      onChange={(e) => setCustomUdsText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSendUds(customUdsText, 'Custom UDS');
                      }}
                      data-testid="tb-custom-uds-input"
                    />
                    <button
                      type="button"
                      disabled={!canInteract || !customUdsText.trim()}
                      onClick={() => handleSendUds(customUdsText, 'Custom UDS')}
                      data-testid="tb-custom-uds-send"
                    >
                      {t('editor.testbench.sendUds')}
                    </button>
                  </div>

                  <div className="tb-planned-strip">
                    <span className="tb-field-label">{t('editor.testbench.udsPlannedTitle')}</span>
                    <div className="tb-planned-chips">
                      <span className="svc-chip planned mono">
                        0x2E {t('editor.diag.svcWriteDid')} · M2-A
                      </span>
                      <span className="svc-chip planned mono">
                        0x27 {t('editor.diag.svcSecurity')} · M2-A
                      </span>
                      <span className="svc-chip planned mono">
                        0x31 {t('editor.diag.svcRoutine')} · M2-A
                      </span>
                      <span className="svc-chip planned mono">
                        0x19/0x14 {t('editor.diag.svcDtc')} · M2-A
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <p className="field-help">{t('editor.testbench.udsNotConfigured')}</p>
              )}
            </div>
          </section>
        </div>

        {/* RIGHT: Live Traces, Decoded Signals, UDS Detail, Raw Logs */}
        <div className="tb-col">
          <section className="tb-pane" aria-label={t('editor.testbench.monitorTitle')}>
            <div className="tb-pane-head tb-monitor-head">
              <span className="tb-pane-title">{t('editor.testbench.monitorTitle')}</span>
              <div className="seg-group" role="tablist">
                {(
                  [
                    ['traces', t('editor.testbench.tabTraces')],
                    ['signals', t('editor.testbench.tabSignals')],
                    ['uds', t('editor.testbench.tabUds')],
                    ['logs', t('editor.testbench.tabLogs')],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={monitorTab === key}
                    className={`seg-btn${monitorTab === key ? ' active' : ''}`}
                    onClick={() => setMonitorTab(key)}
                    data-testid={`tb-tab-${key}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {monitorTab === 'traces' ? (
              <>
                <div className="tb-trace-toolbar">
                  <div className="seg-group">
                    {filterChoices.map((choice) => (
                      <button
                        key={choice.id}
                        type="button"
                        className={`seg-btn${traceFilter === choice.id ? ' active' : ''}`}
                        onClick={() => setTraceFilter(choice.id)}
                      >
                        {choice.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="ghost-button tb-jump-btn"
                    onClick={() => c.clearTestbenchTraces()}
                  >
                    {t('editor.testbench.clearTraces')}
                  </button>
                </div>
                <div className="tb-table-wrap" data-testid="tb-trace-list">
                  {visibleTraces.length > 0 ? (
                    <table className="tb-trace-table">
                      <thead>
                        <tr>
                          <th className="tb-col-epoch">{t('editor.testbench.colEpoch')}</th>
                          <th className="tb-col-ch">{t('editor.testbench.colChannel')}</th>
                          <th className="tb-col-dir">{t('editor.testbench.colDir')}</th>
                          <th className="tb-col-id">{t('editor.testbench.colCanId')}</th>
                          <th className="tb-col-dlc">{t('editor.testbench.colDlc')}</th>
                          <th className="tb-col-payload">{t('editor.testbench.colPayload')}</th>
                          <th className="tb-col-action">{t('editor.testbench.colAction')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleTraces.map((tr: TestbenchTraceEntry) => {
                          const rowClass =
                            tr.kind === 'uds_positive'
                              ? 'tb-row-uds-pos'
                              : tr.kind === 'uds_negative'
                                ? 'tb-row-uds-neg'
                                : tr.kind === 'reject'
                                  ? 'tb-row-reject'
                                  : tr.kind === 'gateway'
                                    ? 'tb-row-gw'
                                    : undefined;
                          const dirClass =
                            tr.direction === 'Tx'
                              ? 'tb-dir-tx'
                              : tr.direction === 'Rx'
                                ? 'tb-dir-rx'
                                : 'tb-dir-sys';
                          const canJump =
                            tr.canId != null && (tr.kind === 'can' || tr.kind === 'gateway');
                          return (
                            <tr key={tr.id} className={rowClass}>
                              <td className="mono tb-col-epoch">{tr.epochMs} ms</td>
                              <td className="mono tb-col-ch">{tr.channelName}</td>
                              <td className={`mono tb-col-dir ${dirClass}`}>{tr.direction}</td>
                              <td className="mono tb-col-id">
                                {tr.canId != null
                                  ? `${formatCanIdLabel(tr.canId, tr.extended)}${tr.fd ? ' FD' : ''}`
                                  : '—'}
                              </td>
                              <td className="mono tb-col-dlc">{tr.canId != null ? tr.dlc : '—'}</td>
                              <td className="tb-col-payload">
                                <div className="tb-payload-hex mono">{tr.payloadHex}</div>
                                <div className="tb-payload-summary">{tr.summary}</div>
                              </td>
                              <td className="tb-col-action">
                                {canJump ? (
                                  <button
                                    type="button"
                                    className="ghost-button tb-jump-btn"
                                    onClick={() =>
                                      resolveCommJump(
                                        tr.channelName,
                                        tr.frameName,
                                        tr.canId,
                                        tr.signals[0]?.signalName,
                                      )
                                    }
                                  >
                                    {t('editor.testbench.jumpBitGrid')}
                                  </button>
                                ) : (
                                  <span className="secondary">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <p className="tb-empty">{t('editor.testbench.emptyTraces')}</p>
                  )}
                </div>
              </>
            ) : null}

            {monitorTab === 'signals' ? (
              <div className="tb-table-wrap" data-testid="tb-signal-table">
                {signalRows.length > 0 ? (
                  <table className="tb-trace-table">
                    <thead>
                      <tr>
                        <th className="tb-sig-col-name">{t('editor.testbench.colSignalName')}</th>
                        <th className="tb-sig-col-frame">{t('editor.testbench.colFrameName')}</th>
                        <th className="tb-col-ch">{t('editor.testbench.colChannel')}</th>
                        <th className="tb-col-dir">{t('editor.testbench.colDir')}</th>
                        <th className="tb-sig-col-val">{t('editor.testbench.colValue')}</th>
                        <th className="tb-sig-col-type">{t('editor.testbench.colType')}</th>
                        <th className="tb-col-epoch">{t('editor.testbench.colUpdated')}</th>
                        <th className="tb-col-action">{t('editor.testbench.colAction')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {signalRows.map((sig) => (
                        <tr key={sig.signalId}>
                          <td className="mono tb-sig-col-name" title={sig.signalName}>
                            {sig.signalName}
                          </td>
                          <td className="mono tb-sig-col-frame" title={sig.frameName}>
                            {sig.frameName}
                          </td>
                          <td className="mono tb-col-ch">{sig.channelName}</td>
                          <td
                            className={`mono tb-col-dir ${sig.direction === 'tx' ? 'tb-dir-tx' : 'tb-dir-rx'}`}
                          >
                            {sig.direction === 'tx' ? 'Tx' : 'Rx'}
                          </td>
                          <td className="mono tb-sig-col-val">
                            <strong>{sig.rawValue}</strong>{' '}
                            <span className="secondary">({sig.hexValue})</span>
                          </td>
                          <td className="mono tb-sig-col-type">{sig.nativeType}</td>
                          <td className="mono tb-col-epoch">{sig.updatedEpochMs} ms</td>
                          <td className="tb-col-action">
                            <button
                              type="button"
                              className="ghost-button tb-jump-btn"
                              onClick={() =>
                                resolveCommJump(
                                  sig.channelName,
                                  sig.frameName,
                                  null,
                                  sig.signalName,
                                )
                              }
                            >
                              {t('editor.testbench.jumpBitGrid')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="tb-empty">{t('editor.testbench.emptySignals')}</p>
                )}
              </div>
            ) : null}

            {monitorTab === 'uds' ? (
              <div className="tb-uds-detail" data-testid="tb-uds-detail">
                {udsHistory.length > 0 ? (
                  udsHistory.map((item, idx) => (
                    <div
                      key={`${item.requestHex}-${idx}`}
                      className={`tb-uds-card${item.status === 'positive' ? ' is-positive' : item.status === 'negative' ? ' is-negative' : ''}`}
                    >
                      <div className="tb-alert-head">
                        <strong className="mono">{udsStatusLabel(item.status, t)}</strong>
                        <span className="role-tag mono">
                          SID 0x{item.serviceId.toString(16).toUpperCase().padStart(2, '0')}
                          {item.nrcCode != null
                            ? ` · NRC 0x${item.nrcCode.toString(16).toUpperCase().padStart(2, '0')}`
                            : ''}
                        </span>
                      </div>
                      <div className="tb-uds-kv">
                        <span className="tb-uds-k">{t('editor.testbench.udsRequestBytes')}</span>
                        <span className="tb-uds-v mono">{item.requestHex}</span>
                        <span className="tb-uds-k">{t('editor.testbench.udsResponseBytes')}</span>
                        <span className="tb-uds-v mono">{item.responseHex ?? '—'}</span>
                        {item.didHex ? (
                          <>
                            <span className="tb-uds-k">{t('editor.testbench.udsDecodedDid')}</span>
                            <span className="tb-uds-v mono">
                              {item.didHex}: {item.didDataHex ?? '—'}
                              {item.didDecodedU32 != null
                                ? ` (uint32 = ${item.didDecodedU32} / 0x${item.didDecodedU32.toString(16).toUpperCase().padStart(8, '0')})`
                                : ''}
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
                        {item.nrcCode != null ? (
                          <>
                            <span className="tb-uds-k">{t('editor.testbench.udsNrcExplain')}</span>
                            <span className="tb-uds-v">
                              <span className="mono">{item.nrcName}</span> —{' '}
                              {language === 'en' ? item.nrcDescriptionEn : item.nrcDescriptionZh}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="tb-empty">{t('editor.testbench.emptyUds')}</p>
                )}
              </div>
            ) : null}

            {monitorTab === 'logs' ? (
              <div className="tb-logs-body" data-testid="tb-logs-view">
                {c.testbenchBuildLog ? (
                  <div>
                    <p className="tb-field-label">{t('editor.testbench.buildLogSection')}</p>
                    <OwnedLog
                      text={c.testbenchBuildLog}
                      label={t('editor.testbench.buildLogSection')}
                    />
                  </div>
                ) : null}
                {snapshot?.rawLogTail.length ? (
                  <div>
                    <p className="tb-field-label">{t('editor.testbench.hostLogSection')}</p>
                    <OwnedLog
                      text={snapshot.rawLogTail.join('\n')}
                      label={t('editor.testbench.hostLogSection')}
                    />
                  </div>
                ) : null}
                {!c.testbenchBuildLog && !snapshot?.rawLogTail.length ? (
                  <p className="tb-empty">{t('editor.testbench.emptyLogs')}</p>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      </div>

      <BatchBar controller={c} />
    </div>
  );
}
