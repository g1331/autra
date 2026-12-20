import { type ChangeEvent, useId, useRef, useState } from 'react';
import { ChevronDown, FileUp, Info, Network, Play, Square } from 'lucide-react';
import { useLocale } from '../../i18n';
import type {
  TestbenchBridgeStatus,
  TestbenchBridgeTransport,
  TestbenchChannel,
  TestbenchTraceReplaySummary,
  VirtualEcuBridgeStartRequest,
  VirtualEcuTraceReplayRequest,
} from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import {
  TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY,
  readPersistedTestbenchPanelExpanded,
  writePersistedTestbenchPanelExpanded,
} from './testbenchPanelPersistence';

export function TestbenchBridgeReplayPanel({
  channels,
  bridgeStatus,
  lastReplaySummary,
  canInteract,
  onReplayTrace,
  onStartBridge,
  onStopBridge,
}: {
  channels: readonly TestbenchChannel[];
  bridgeStatus: TestbenchBridgeStatus | null;
  lastReplaySummary: TestbenchTraceReplaySummary | null;
  canInteract: boolean;
  onReplayTrace: (request: VirtualEcuTraceReplayRequest) => void;
  onStartBridge: (request: VirtualEcuBridgeStartRequest) => void;
  onStopBridge: () => void;
}) {
  const { t } = useLocale();
  const panelId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(
    () => !readPersistedTestbenchPanelExpanded(TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY, false),
  );

  const handleToggle = () => {
    setCollapsed((prev) => {
      const nextCollapsed = !prev;
      writePersistedTestbenchPanelExpanded(TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY, !nextCollapsed);
      return nextCollapsed;
    });
  };

  // Segmented trace replay draft state
  const [traceContent, setTraceContent] = useState<string>('');
  const [traceLabel, setTraceLabel] = useState<string>('');

  // Virtual bus bridge form state
  const [transport, setTransport] = useState<TestbenchBridgeTransport>('tcp_jsonl');
  const [endpoint, setEndpoint] = useState<string>('127.0.0.1:19520');
  const [channelId, setChannelId] = useState<string>(() => String(channels[0]?.controllerId ?? 0));
  const [tickMsText, setTickMsText] = useState<string>('10');

  const isBridgeLive = Boolean(bridgeStatus?.running);
  const activeTransport: TestbenchBridgeTransport =
    isBridgeLive && bridgeStatus?.transport ? bridgeStatus.transport : transport;
  const showSocketCanHint = activeTransport === 'socket_can';
  const hasStagedTrace = traceContent.trim().length > 0;
  const parsedTick = Number.parseInt(tickMsText, 10);
  const tickValid = Number.isFinite(parsedTick) && parsedTick >= 1 && parsedTick <= 200;
  const canStartBridge = canInteract && !isBridgeLive && endpoint.trim().length > 0 && tickValid;
  const canRunReplay = canInteract && hasStagedTrace;
  const bridgeStatusText = isBridgeLive
    ? t('editor.testbench.bridge.statusLive', {
        endpoint: bridgeStatus?.endpoint ?? endpoint,
      })
    : t('editor.testbench.bridge.statusIdle');
  const protocolShortLabel =
    activeTransport === 'socket_can'
      ? t('editor.testbench.bridge.protocolShortSocketCan')
      : t('editor.testbench.bridge.protocolShortTcp');
  const replaySummaryTitle = lastReplaySummary
    ? `${t('editor.testbench.bridge.replaySummary', {
        source: lastReplaySummary.sourceLabel,
        dispatched: lastReplaySummary.dispatchedFrames,
        total: lastReplaySummary.totalFrames,
        segments: lastReplaySummary.segmentsExecuted,
        duration: lastReplaySummary.durationMs,
        tx: lastReplaySummary.txFrames,
      })}${
        lastReplaySummary.mutedFrames > 0
          ? t('editor.testbench.bridge.replayMutedSuffix', {
              muted: lastReplaySummary.mutedFrames,
            })
          : ''
      }`
    : undefined;

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setTraceLabel(file.name);
    void file.text().then((content) => {
      setTraceContent(content);
    });
    event.target.value = '';
  };

  const handleTransportChange = (next: string) => {
    const mode = next as TestbenchBridgeTransport;
    setTransport(mode);
    if (mode === 'socket_can' && endpoint.includes(':')) {
      setEndpoint('vcan0');
    } else if (mode === 'tcp_jsonl' && !endpoint.includes(':')) {
      setEndpoint('127.0.0.1:19520');
    }
  };

  return (
    <section
      className="tb-pane"
      aria-label={t('editor.testbench.bridge.paneTitle')}
      data-testid="tb-bridge-replay-panel"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <div className="tb-pane-head">
        <div className="tb-pane-head-main">
          <Network size={iconSize.inline} aria-hidden="true" />
          <span className="tb-pane-title" title={t('editor.testbench.bridge.paneTitle')}>
            {t('editor.testbench.bridge.paneTitle')}
          </span>
          <button
            type="button"
            className="ghost-button tb-collapse-btn"
            aria-expanded={!collapsed}
            aria-controls={panelId}
            onClick={handleToggle}
            data-testid="tb-bridge-toggle"
          >
            <ChevronDown
              size={iconSize.inline}
              className="collapsible-chevron is-flip"
              data-open={!collapsed ? 'true' : 'false'}
              aria-hidden="true"
            />
            {collapsed
              ? t('editor.testbench.bridge.expand')
              : t('editor.testbench.bridge.collapse')}
          </button>
        </div>
        <div className="tb-pane-head-pills">
          <span className="tb-rt-badge mono" data-testid="tb-bridge-protocol-pill">
            {protocolShortLabel}
          </span>
          {lastReplaySummary ? (
            <span
              className="tb-rt-badge mono"
              title={replaySummaryTitle}
              data-testid="tb-bridge-replay-pill"
            >
              {t('editor.testbench.bridge.replayPillDone', {
                count: lastReplaySummary.dispatchedFrames,
              })}
            </span>
          ) : hasStagedTrace ? (
            <span className="tb-rt-badge mono" data-testid="tb-bridge-replay-pill">
              {t('editor.testbench.bridge.replayPillReady')}
            </span>
          ) : null}
          <span
            className={`tb-rt-badge mono is-endpoint${isBridgeLive ? ' is-ok' : ''}`}
            title={bridgeStatusText}
            data-testid="tb-bridge-status-pill"
          >
            {bridgeStatusText}
          </span>
        </div>
      </div>

      <CollapsiblePanel open={!collapsed} id={panelId}>
        <div className="tb-pane-body tb-br-grid">
          {/* Left sub-column: Segmented .asc / JSONL Trace Replay */}
          <div className="tb-br-card" data-testid="tb-replay-section">
            <div className="tb-br-card-head">
              <span className="tb-field-label">{t('editor.testbench.bridge.replaySection')}</span>
              <div className="tb-uds-inline">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".asc,.jsonl,.log,.txt"
                  className="tb-hidden-file-input"
                  onChange={handleFileChange}
                  data-testid="tb-replay-file-input"
                />
                <button
                  type="button"
                  className="ghost-button tb-mini-btn"
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="tb-replay-load-btn"
                >
                  <FileUp size={12} aria-hidden="true" />
                  {t('editor.testbench.bridge.replayImportFile')}
                </button>
                <button
                  type="button"
                  className="primary-button tb-mini-btn"
                  disabled={!canRunReplay}
                  onClick={() =>
                    onReplayTrace({
                      content: traceContent,
                      sourceLabel: traceLabel || null,
                      format: 'auto',
                      chunkSpanMs: 500,
                      maxFramesPerChunk: 128,
                    })
                  }
                  data-testid="tb-replay-run-btn"
                >
                  <Play size={12} aria-hidden="true" />
                  {t('editor.testbench.bridge.replayRunBtn')}
                </button>
              </div>
            </div>
            <textarea
              className="tb-replay-textarea mono"
              rows={2}
              value={traceContent}
              placeholder={t('editor.testbench.bridge.replayPlaceholder')}
              onChange={(e) => setTraceContent(e.target.value)}
              data-testid="tb-replay-textarea"
            />
            {lastReplaySummary ? (
              <div className="tb-br-summary mono" data-testid="tb-replay-summary">
                {t('editor.testbench.bridge.replaySummary', {
                  source: lastReplaySummary.sourceLabel,
                  dispatched: lastReplaySummary.dispatchedFrames,
                  total: lastReplaySummary.totalFrames,
                  segments: lastReplaySummary.segmentsExecuted,
                  duration: lastReplaySummary.durationMs,
                  tx: lastReplaySummary.txFrames,
                })}
                {lastReplaySummary.mutedFrames > 0
                  ? t('editor.testbench.bridge.replayMutedSuffix', {
                      muted: lastReplaySummary.mutedFrames,
                    })
                  : ''}
              </div>
            ) : null}
          </div>

          {/* Right sub-column: Free-running Real-Time Virtual Bus Bridge */}
          <div className="tb-br-card" data-testid="tb-vbus-section">
            <div className="tb-br-card-head">
              <span className="tb-field-label">{t('editor.testbench.bridge.vbusSection')}</span>
              {isBridgeLive ? (
                <button
                  type="button"
                  className="danger-button tb-mini-btn"
                  onClick={onStopBridge}
                  data-testid="tb-bridge-stop-btn"
                >
                  <Square size={12} aria-hidden="true" />
                  {t('editor.testbench.bridge.stopBtn')}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-button tb-mini-btn"
                  disabled={!canStartBridge}
                  onClick={() =>
                    onStartBridge({
                      transport,
                      endpoint: endpoint.trim(),
                      channelId: Number(channelId) || 0,
                      tickMs: parsedTick,
                    })
                  }
                  data-testid="tb-bridge-start-btn"
                >
                  <Play size={12} aria-hidden="true" />
                  {t('editor.testbench.bridge.startBtn')}
                </button>
              )}
            </div>
            <div className="tb-br-controls">
              <SelectField
                variant="cell"
                className="tb-br-select"
                ariaLabel={t('editor.testbench.bridge.transportLabel')}
                value={transport}
                disabled={isBridgeLive}
                onValueChange={handleTransportChange}
                options={[
                  { value: 'tcp_jsonl', label: t('editor.testbench.bridge.transportTcp') },
                  { value: 'socket_can', label: t('editor.testbench.bridge.transportSocketCan') },
                ]}
              />
              <input
                type="text"
                className="tb-raw-input tb-br-endpoint mono"
                aria-label={t('editor.testbench.bridge.endpointLabel')}
                value={endpoint}
                disabled={isBridgeLive}
                onChange={(e) => setEndpoint(e.target.value)}
                data-testid="tb-bridge-endpoint-input"
              />
              <SelectField
                variant="cell"
                className="tb-br-ch-select"
                ariaLabel={t('editor.testbench.bridge.channelLabel')}
                value={channelId}
                disabled={isBridgeLive}
                onValueChange={setChannelId}
                options={(channels.length ? channels : [{ controllerId: 0, name: 'CAN0' }]).map(
                  (ch) => ({
                    value: String(ch.controllerId),
                    label: ch.name,
                  }),
                )}
              />
              <input
                type="number"
                className="tb-raw-input tb-br-tick mono"
                aria-label={t('editor.testbench.bridge.tickLabel')}
                min={1}
                max={200}
                value={tickMsText}
                disabled={isBridgeLive}
                onChange={(e) => setTickMsText(e.target.value)}
                data-testid="tb-bridge-tick-input"
              />
            </div>
            {showSocketCanHint ? (
              <p className="tb-br-inline-hint" role="note" data-testid="tb-bridge-socketcan-hint">
                <Info size={13} aria-hidden="true" className="tb-br-inline-hint-icon" />
                <span>{t('editor.testbench.bridge.socketCanLoopbackHint')}</span>
              </p>
            ) : null}
            {bridgeStatus ? (
              <div className="tb-br-summary mono" data-testid="tb-bridge-counters">
                {t('editor.testbench.bridge.counters', {
                  clients: bridgeStatus.connectedClients,
                  rx: bridgeStatus.rxFrames,
                  tx: bridgeStatus.txFrames,
                  dropped: bridgeStatus.droppedFrames,
                })}
              </div>
            ) : null}
          </div>
        </div>
      </CollapsiblePanel>
    </section>
  );
}
