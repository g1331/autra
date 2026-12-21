import { useId } from 'react';
import { Activity, ChevronDown, RefreshCw } from 'lucide-react';
import { useLocale } from '../../i18n';
import type {
  TestbenchChannel,
  TestbenchChannelMode,
  TestbenchNmChannelState,
  TestbenchRuntimeObservation,
} from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { usePersistedCollapse } from '../../shared/ui/usePersistedCollapse';
import { formatHexIdentifier } from './bitLayout';
import { TESTBENCH_RUNTIME_PANEL_EXPANDED_KEY } from './testbenchPanelPersistence';

export function TestbenchRuntimePanel({
  observation,
  channels,
  channelModes,
  nmChannels,
  canInteract,
  onRefreshDtcs,
}: {
  observation: TestbenchRuntimeObservation | null;
  channels: readonly TestbenchChannel[];
  channelModes: Record<number, TestbenchChannelMode | undefined>;
  nmChannels: readonly TestbenchNmChannelState[];
  canInteract: boolean;
  onRefreshDtcs: () => void;
}) {
  const { t } = useLocale();
  const panelId = useId();
  const { collapsed, toggle } = usePersistedCollapse(TESTBENCH_RUNTIME_PANEL_EXPANDED_KEY, true);

  const epochMs = observation?.epochMs ?? 0;
  const tickCount = observation?.tickCount ?? epochMs;
  const osTasks = observation?.osTasks ?? [];
  const rxTimeouts = observation?.rxTimeouts ?? [];
  const dtc = observation?.dtcSummary ?? null;
  const canRefreshDtc = canInteract && Boolean(dtc?.available);

  return (
    <section
      className="tb-pane"
      aria-label={t('editor.testbench.rt.paneTitle')}
      data-testid="tb-runtime-panel"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <div className="tb-pane-head">
        <div className="tb-uds-inline">
          <Activity size={iconSize.inline} aria-hidden="true" />
          <span className="tb-pane-title">{t('editor.testbench.rt.paneTitle')}</span>
          <button
            type="button"
            className="ghost-button tb-collapse-btn"
            aria-expanded={!collapsed}
            aria-controls={panelId}
            onClick={toggle}
            data-testid="tb-runtime-toggle"
          >
            <ChevronDown
              size={iconSize.inline}
              className="collapsible-chevron is-flip"
              data-open={!collapsed ? 'true' : 'false'}
              aria-hidden="true"
            />
            {collapsed ? t('editor.testbench.rt.expand') : t('editor.testbench.rt.collapse')}
          </button>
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
                {dtc?.available ? (
                  <button
                    type="button"
                    className="ghost-button tb-mini-action"
                    disabled={!canRefreshDtc}
                    onClick={onRefreshDtcs}
                    data-testid="tb-rt-refresh-dtc-btn"
                  >
                    <RefreshCw size={11} aria-hidden="true" />
                    {t('editor.testbench.rt.dtcRefreshBtn')}
                  </button>
                ) : null}
              </div>
              <div className="tb-rt-dtc-strip mono" data-testid="tb-rt-dtc-summary">
                {dtc?.available ? (
                  dtc.queriedEpochMs != null ? (
                    <>
                      <span
                        className={`tb-rt-badge${dtc.confirmedCount > 0 ? ' is-err' : ' is-ok'}`}
                      >
                        {t('editor.testbench.rt.dtcConfirmed', { count: dtc.confirmedCount })}
                      </span>
                      <span className={`tb-rt-badge${dtc.pendingCount > 0 ? ' is-warn' : ''}`}>
                        {t('editor.testbench.rt.dtcPending', { count: dtc.pendingCount })}
                      </span>
                      {dtc.activeDtcs.slice(0, 2).map((rec) => (
                        <span
                          key={rec.dtcHex}
                          className="tb-rt-badge is-err"
                          title={rec.eventName ?? rec.dtcHex}
                        >
                          {rec.dtcHex}
                        </span>
                      ))}
                    </>
                  ) : (
                    <span className="tb-rt-tag">{t('editor.testbench.rt.dtcUnqueried')}</span>
                  )
                ) : (
                  <span className="tb-rt-tag">{t('editor.testbench.rt.dtcNotConfigured')}</span>
                )}
              </div>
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
          </div>
        </div>
      </CollapsiblePanel>
    </section>
  );
}
