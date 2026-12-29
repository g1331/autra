import { useId, useMemo } from 'react';
import { Activity, ChevronDown, RefreshCw } from 'lucide-react';
import { Section } from '../../shared/ui/Surfaces';
import { Button } from '../../shared/ui/Button';
import { useLocale } from '../../i18n';
import type {
  AssemblyProjection,
  TestbenchChannel,
  TestbenchChannelMode,
  TestbenchDemEvent,
  TestbenchDiagnosticInfo,
  TestbenchDtcRecord,
  TestbenchNmChannelState,
  TestbenchRuntimeObservation,
} from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { usePersistedCollapse } from '../../shared/ui/usePersistedCollapse';
import { formatHexIdentifier } from './bitLayout';
import { TESTBENCH_RUNTIME_PANEL_EXPANDED_KEY } from './testbenchPanelPersistence';

type ConfiguredQueuedReceiver = {
  id: string;
  label: string;
  depth: number | null;
};

function shortTail(path: string): string {
  return path.split('/').at(-1) ?? path;
}

function collectConfiguredQueuedReceivers(
  assembly: AssemblyProjection | null | undefined,
): ConfiguredQueuedReceiver[] {
  if (!assembly) return [];
  const interfaceByPath = new Map(assembly.interfaces.map((iface) => [iface.path, iface]));
  const out: ConfiguredQueuedReceiver[] = [];
  for (const port of assembly.ports) {
    if (port.direction !== 'required') continue;
    const iface = port.interface ? interfaceByPath.get(port.interface) : undefined;
    const queuedByMember = new Set(
      (iface?.members ?? []).filter((m) => m.queued).map((m) => m.path),
    );
    const swc = shortTail(port.endpoint.context);
    const portLabel = `${swc}.${port.endpoint.port}`;
    let matchedSpec = false;
    for (const spec of port.specs) {
      if (spec.queueLength == null && !queuedByMember.has(spec.member)) continue;
      matchedSpec = true;
      const elem = shortTail(spec.member);
      out.push({
        id: `${port.endpoint.context}:${port.endpoint.port}:${spec.member}`,
        label: elem ? `${portLabel}/${elem}` : portLabel,
        depth: spec.queueLength ?? null,
      });
    }
    if (!matchedSpec && queuedByMember.size > 0) {
      out.push({
        id: `${port.endpoint.context}:${port.endpoint.port}`,
        label: portLabel,
        depth: null,
      });
    }
  }
  return out;
}

export type TestbenchDemState =
  | { kind: 'not-configured' }
  | {
      kind: 'stopped';
      configuredCount: number;
      events: readonly TestbenchDemEvent[];
      supportsReadDtc: boolean;
    }
  | {
      kind: 'missing-read-service';
      configuredCount: number;
      events: readonly TestbenchDemEvent[];
    }
  | {
      kind: 'running-unqueried';
      configuredCount: number;
    }
  | {
      kind: 'running-queried';
      configuredCount: number;
      confirmedCount: number;
      pendingCount: number;
      activeDtcs: readonly TestbenchDtcRecord[];
      queriedEpochMs: number;
    };

export function resolveTestbenchDemState({
  diagnostic,
  observation,
  isRunning,
}: {
  diagnostic?: TestbenchDiagnosticInfo | null;
  observation: TestbenchRuntimeObservation | null;
  isRunning?: boolean;
}): TestbenchDemState {
  const dem = diagnostic?.dem ?? null;
  const dtc = observation?.dtcSummary ?? null;
  const hasDem = dem !== null || Boolean(dtc && (dtc.available || dtc.totalConfigured > 0));
  if (!hasDem) {
    return { kind: 'not-configured' };
  }
  const events = dem?.events ?? [];
  const configuredCount = dem ? dem.events.length : (dtc?.totalConfigured ?? 0);
  const supportsReadDtc = diagnostic
    ? diagnostic.supportedServices.includes(0x19) || Boolean(dtc?.available)
    : Boolean(dtc?.available);
  const running = isRunning ?? Boolean(observation !== null);

  if (!running) {
    return {
      kind: 'stopped',
      configuredCount,
      events,
      supportsReadDtc,
    };
  }
  if (!supportsReadDtc) {
    return {
      kind: 'missing-read-service',
      configuredCount,
      events,
    };
  }
  if (dtc && dtc.queriedEpochMs != null) {
    return {
      kind: 'running-queried',
      configuredCount,
      confirmedCount: dtc.confirmedCount,
      pendingCount: dtc.pendingCount,
      activeDtcs: dtc.activeDtcs,
      queriedEpochMs: dtc.queriedEpochMs,
    };
  }
  return {
    kind: 'running-unqueried',
    configuredCount,
  };
}

function formatConfiguredEventsPreview(events: readonly TestbenchDemEvent[]): {
  shortText: string;
  fullText: string;
} {
  const formatted = events.map((ev) => `${ev.name} ${ev.dtcHex}`);
  const fullText = formatted.join(', ');
  const shortText =
    formatted.length > 2
      ? `${formatted.slice(0, 2).join(', ')} +${formatted.length - 2}`
      : fullText;
  return { shortText, fullText };
}

export function TestbenchRuntimePanel({
  observation,
  diagnostic = null,
  isRunning,
  channels,
  channelModes,
  nmChannels,
  canInteract,
  onRefreshDtcs,
  assemblyProjection = null,
  linDroppedEvents = 0,
  bridgeDroppedFrames = null,
}: {
  observation: TestbenchRuntimeObservation | null;
  diagnostic?: TestbenchDiagnosticInfo | null;
  isRunning?: boolean;
  channels: readonly TestbenchChannel[];
  channelModes: Record<number, TestbenchChannelMode | undefined>;
  nmChannels: readonly TestbenchNmChannelState[];
  canInteract: boolean;
  onRefreshDtcs: () => void;
  assemblyProjection?: AssemblyProjection | null;
  linDroppedEvents?: number;
  bridgeDroppedFrames?: number | null;
}) {
  const { t } = useLocale();
  const panelId = useId();
  const { collapsed, toggle } = usePersistedCollapse(TESTBENCH_RUNTIME_PANEL_EXPANDED_KEY, true);
  const queuedReceivers = useMemo(
    () => collectConfiguredQueuedReceivers(assemblyProjection),
    [assemblyProjection],
  );

  const epochMs = observation?.epochMs ?? 0;
  const tickCount = observation?.tickCount ?? epochMs;
  const osTasks = observation?.osTasks ?? [];
  const rxTimeouts = observation?.rxTimeouts ?? [];
  const demState = resolveTestbenchDemState({ diagnostic, observation, isRunning });
  const canRefreshDtc =
    canInteract && (demState.kind === 'running-unqueried' || demState.kind === 'running-queried');
  const refreshDisabledReason = canRefreshDtc
    ? undefined
    : demState.kind === 'missing-read-service'
      ? t('editor.testbench.rt.dtcNoReadServiceReason')
      : demState.kind === 'stopped'
        ? demState.supportsReadDtc
          ? t('editor.testbench.rt.dtcStoppedHint')
          : t('editor.testbench.rt.dtcNoReadServiceReason')
        : t('editor.testbench.rt.dtcStoppedHint');
  const configuredEventsPreview =
    demState.kind === 'stopped' || demState.kind === 'missing-read-service'
      ? formatConfiguredEventsPreview(demState.events)
      : null;

  return (
    <Section
      className="tb-pane"
      aria-label={t('editor.testbench.rt.paneTitle')}
      data-testid="tb-runtime-panel"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <div className="tb-pane-head">
        <div className="tb-uds-inline">
          <Activity size={iconSize.inline} aria-hidden="true" />
          <span className="tb-pane-title">{t('editor.testbench.rt.paneTitle')}</span>
          <Button
            variant="ghost"
            size="sm"
            icon={
              <ChevronDown
                size={iconSize.inline}
                className="collapsible-chevron is-flip"
                data-open={!collapsed ? 'true' : 'false'}
                aria-hidden="true"
              />
            }
            className="tb-collapse-btn"
            aria-expanded={!collapsed}
            aria-controls={panelId}
            onClick={toggle}
            data-testid="tb-runtime-toggle"
          >
            {collapsed ? t('editor.testbench.rt.expand') : t('editor.testbench.rt.collapse')}
          </Button>
        </div>
        <span className="tb-pane-meta mono" data-testid="tb-runtime-ticks">
          {t('editor.testbench.rt.ticksMeta', { epoch: epochMs, ticks: tickCount })}
        </span>
      </div>

      <CollapsiblePanel open={!collapsed} id={panelId}>
        <div className="tb-pane-body tb-rt-body">
          <div className="tb-rt-grid">
            {/* 1. OS Task Schedule & Logical Cycle Progress */}
            <div className="tb-rt-card" data-testid="tb-rt-os-card">
              <div className="tb-rt-card-head">
                <span className="tb-rt-card-title">{t('editor.testbench.rt.osCardTitle')}</span>
                <span className="tb-rt-card-hint" title={t('editor.testbench.rt.osHonestHint')}>
                  {t('editor.testbench.rt.osHonestHint')}
                </span>
              </div>
              {osTasks.length > 0 ? (
                <div className="tb-rt-list">
                  {osTasks.slice(0, 4).map((task) => (
                    <div key={task.name} className="tb-rt-row mono">
                      <span className="tb-rt-name" title={task.entities.join(', ') || task.name}>
                        {task.name}
                      </span>
                      <span className="tb-rt-tag">
                        P{task.priority} ·{' '}
                        {task.periodMs
                          ? t('editor.testbench.rt.osPeriod', { ms: task.periodMs })
                          : t('editor.testbench.rt.osAperiodic')}
                      </span>
                      <span className="tb-rt-val">
                        {t('editor.testbench.rt.osCycles', { cycles: task.estimatedCycles })}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="tb-rt-empty">{t('editor.testbench.rt.osEmpty')}</p>
              )}
            </div>

            {/* 2. ComM / CanSM / CanNm & Controller Mode */}
            <div className="tb-rt-card" data-testid="tb-rt-nm-card">
              <div className="tb-rt-card-head">
                <span className="tb-rt-card-title">{t('editor.testbench.rt.nmCardTitle')}</span>
              </div>
              {channels.length > 0 ? (
                <div className="tb-rt-list">
                  {channels.map((ch) => {
                    const nm = nmChannels.find((n) => n.controllerId === ch.controllerId);
                    const ctrlMode = channelModes[ch.controllerId] ?? 'STARTED';
                    const isBusOff = ctrlMode === 'BUS_OFF' || nm?.cansmState === 'BUS_OFF';
                    const modeSummary = nm
                      ? `${nm.commMode} · ${nm.cansmState}${nm.nmState !== 'UNINIT' ? ` · ${nm.nmState}` : ''}`
                      : ctrlMode;
                    return (
                      <div key={ch.controllerId} className="tb-rt-row mono">
                        <span className="tb-rt-name">{ch.name}</span>
                        <span
                          className={`tb-rt-badge${isBusOff ? ' is-err' : ctrlMode !== 'STARTED' ? ' is-warn' : ' is-ok'}`}
                          title={modeSummary}
                        >
                          {modeSummary}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="tb-rt-empty">{t('editor.testbench.rt.nmEmpty')}</p>
              )}
            </div>

            {/* 3. DTC Confirmed/Pending & ComTimeout Rx Watch */}
            <div className="tb-rt-card" data-testid="tb-rt-dtc-card">
              <div className="tb-rt-card-head">
                <span className="tb-rt-card-title">{t('editor.testbench.rt.dtcCardTitle')}</span>
                {demState.kind !== 'not-configured' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<RefreshCw size={11} aria-hidden="true" />}
                    className="tb-mini-action"
                    disabled={!canRefreshDtc}
                    disabledReason={refreshDisabledReason}
                    onClick={onRefreshDtcs}
                    data-testid="tb-rt-refresh-dtc-btn"
                  >
                    {t('editor.testbench.rt.dtcRefreshBtn')}
                  </Button>
                ) : null}
              </div>
              <div
                className="tb-rt-dtc-strip mono"
                data-testid="tb-rt-dtc-summary"
                data-dem-state={demState.kind}
              >
                {demState.kind === 'not-configured' ? (
                  <span className="tb-rt-tag" data-testid="tb-rt-dtc-state-label">
                    {t('editor.testbench.rt.dtcNotConfigured')}
                  </span>
                ) : demState.kind === 'stopped' ? (
                  <>
                    <span className="tb-rt-badge" data-testid="tb-rt-dtc-configured-badge">
                      {t('editor.testbench.rt.dtcConfiguredCount', {
                        count: demState.configuredCount,
                      })}
                    </span>
                    {!demState.supportsReadDtc ? (
                      <span className="tb-rt-badge is-warn" data-testid="tb-rt-dtc-no-0x19-badge">
                        {t('editor.testbench.rt.dtcNoReadServiceBadge')}
                      </span>
                    ) : null}
                  </>
                ) : demState.kind === 'missing-read-service' ? (
                  <>
                    <span className="tb-rt-badge" data-testid="tb-rt-dtc-configured-badge">
                      {t('editor.testbench.rt.dtcConfiguredCount', {
                        count: demState.configuredCount,
                      })}
                    </span>
                    <span className="tb-rt-badge is-warn" data-testid="tb-rt-dtc-no-0x19-badge">
                      {t('editor.testbench.rt.dtcNoReadServiceBadge')}
                    </span>
                  </>
                ) : demState.kind === 'running-queried' ? (
                  <>
                    <span
                      className={`tb-rt-badge${demState.confirmedCount > 0 ? ' is-err' : ' is-ok'}`}
                    >
                      {t('editor.testbench.rt.dtcConfirmed', { count: demState.confirmedCount })}
                    </span>
                    <span className={`tb-rt-badge${demState.pendingCount > 0 ? ' is-warn' : ''}`}>
                      {t('editor.testbench.rt.dtcPending', { count: demState.pendingCount })}
                    </span>
                    {demState.activeDtcs.length > 0 ? (
                      demState.activeDtcs.slice(0, 2).map((rec) => (
                        <span
                          key={rec.dtcHex}
                          className="tb-rt-badge is-err"
                          title={rec.eventName ?? rec.dtcHex}
                        >
                          {rec.dtcHex}
                        </span>
                      ))
                    ) : (
                      <span className="tb-rt-tag" data-testid="tb-rt-dtc-live-empty">
                        {t('editor.testbench.rt.dtcLiveEmpty', {
                          count: demState.configuredCount,
                        })}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span className="tb-rt-badge" data-testid="tb-rt-dtc-configured-badge">
                      {t('editor.testbench.rt.dtcConfiguredCount', {
                        count: demState.configuredCount,
                      })}
                    </span>
                    <span className="tb-rt-tag">{t('editor.testbench.rt.dtcUnqueried')}</span>
                  </>
                )}
              </div>
              {configuredEventsPreview && configuredEventsPreview.shortText ? (
                <p
                  className="tb-rt-dtc-overview mono"
                  title={configuredEventsPreview.fullText}
                  data-testid="tb-rt-dtc-configured-overview"
                >
                  {t('editor.testbench.rt.dtcConfiguredOverview', {
                    events: configuredEventsPreview.shortText,
                  })}
                </p>
              ) : null}
              {demState.kind === 'stopped' ? (
                <p className="tb-rt-dtc-note" data-testid="tb-rt-dtc-status-note">
                  {demState.supportsReadDtc
                    ? t('editor.testbench.rt.dtcStoppedHint')
                    : t('editor.testbench.rt.dtcStoppedNoReadServiceHint')}
                </p>
              ) : demState.kind === 'missing-read-service' ? (
                <p className="tb-rt-dtc-note" data-testid="tb-rt-dtc-status-note">
                  {t('editor.testbench.rt.dtcNoReadServiceHint', {
                    count: demState.configuredCount,
                  })}
                </p>
              ) : demState.kind === 'running-unqueried' || demState.kind === 'running-queried' ? (
                <p className="tb-rt-dtc-note" data-testid="tb-rt-dtc-capability-note">
                  {t('editor.testbench.rt.dtcCapabilityNote')}
                </p>
              ) : null}
              {rxTimeouts.length > 0 ? (
                <div className="tb-rt-list">
                  {rxTimeouts.slice(0, 3).map((item) => {
                    const awaitingFirstFrame =
                      !item.timedOut &&
                      !item.muted &&
                      item.lastRxEpochMs == null &&
                      item.firstTimeoutMs === 0;
                    const limit =
                      item.lastRxEpochMs == null && item.firstTimeoutMs > 0
                        ? item.firstTimeoutMs
                        : item.timeoutMs || item.firstTimeoutMs;
                    const timeoutState = item.timedOut
                      ? 'timed-out'
                      : item.muted
                        ? 'muted'
                        : awaitingFirstFrame
                          ? 'awaiting-first-frame'
                          : 'ok';
                    const idHex = formatHexIdentifier(item.canId, item.extended ? 8 : 3);
                    return (
                      <div
                        key={item.frameId}
                        className="tb-rt-row mono"
                        data-testid={`tb-rt-timeout-${item.frameName}`}
                      >
                        <span className="tb-rt-name" title={`${item.frameName} (${idHex})`}>
                          {item.frameName}
                        </span>
                        <span
                          className={`tb-rt-badge${
                            item.timedOut
                              ? ' is-err'
                              : item.muted
                                ? ' is-warn'
                                : awaitingFirstFrame
                                  ? ' is-awaiting'
                                  : ' is-ok'
                          }`}
                          title={
                            awaitingFirstFrame
                              ? t('editor.testbench.rt.rxTimeoutAwaitingFirstHint', { limit })
                              : undefined
                          }
                          data-testid={`tb-rt-timeout-badge-${item.frameName}`}
                          data-timeout-state={timeoutState}
                        >
                          {item.timedOut
                            ? t('editor.testbench.rt.rxTimeoutTimedOut', {
                                elapsed: item.elapsedSinceRxMs,
                                limit,
                              })
                            : item.muted
                              ? t('editor.testbench.rt.rxTimeoutMuted')
                              : awaitingFirstFrame
                                ? t('editor.testbench.rt.rxTimeoutAwaitingFirst')
                                : t('editor.testbench.rt.rxTimeoutOk', {
                                    elapsed: item.elapsedSinceRxMs,
                                    limit,
                                  })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="tb-rt-empty">{t('editor.testbench.rt.rxTimeoutNone')}</p>
              )}
            </div>

            {/* 4. Queues & Live Drop Telemetry (Honest Split: Configured RTE Queues vs Live Snapshot Drops) */}
            <div className="tb-rt-card" data-testid="tb-rt-queue-card">
              <div className="tb-rt-card-head">
                <span className="tb-rt-card-title">{t('editor.testbench.rt.queueCardTitle')}</span>
              </div>

              <div className="tb-rt-subblock" data-testid="tb-rt-rte-queues">
                <span className="tb-rt-sublabel">{t('editor.testbench.rt.rteQueueSection')}</span>
                {queuedReceivers.length > 0 ? (
                  <>
                    <div className="tb-rt-list">
                      {queuedReceivers.slice(0, 3).map((item) => (
                        <div key={item.id} className="tb-rt-row mono">
                          <span className="tb-rt-name" title={item.label}>
                            {item.label}
                          </span>
                          <span className="tb-rt-badge">
                            {item.depth !== null ? `Q=${item.depth}` : 'Queued'}
                          </span>
                        </div>
                      ))}
                      {queuedReceivers.length > 3 ? (
                        <span className="tb-rt-tag">
                          {t('editor.testbench.rt.rteQueueMore', {
                            count: queuedReceivers.length - 3,
                          })}
                        </span>
                      ) : null}
                    </div>
                    <p className="tb-rt-note" data-testid="tb-rt-rte-overflow-note">
                      {t('editor.testbench.rt.rteQueueOverflowHint')}
                    </p>
                  </>
                ) : (
                  <p className="tb-rt-empty">{t('editor.testbench.rt.rteQueueNone')}</p>
                )}
              </div>

              <div className="tb-rt-subblock is-divider" data-testid="tb-rt-live-drops">
                <span className="tb-rt-sublabel">{t('editor.testbench.rt.liveDropSection')}</span>
                <div className="tb-rt-list">
                  <div className="tb-rt-row mono" data-testid="tb-rt-lin-drops">
                    <span className="tb-rt-name">{t('editor.testbench.rt.linDrops')}</span>
                    <span className={`tb-rt-badge${linDroppedEvents > 0 ? ' is-err' : ' is-ok'}`}>
                      {linDroppedEvents}
                    </span>
                  </div>
                  <div className="tb-rt-row mono" data-testid="tb-rt-bridge-drops">
                    <span className="tb-rt-name">{t('editor.testbench.rt.bridgeDrops')}</span>
                    <span
                      className={`tb-rt-badge${
                        bridgeDroppedFrames === null
                          ? ''
                          : bridgeDroppedFrames > 0
                            ? ' is-err'
                            : ' is-ok'
                      }`}
                    >
                      {bridgeDroppedFrames === null ? '—' : bridgeDroppedFrames}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </CollapsiblePanel>
    </Section>
  );
}
