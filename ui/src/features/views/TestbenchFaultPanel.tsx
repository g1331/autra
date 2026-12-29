import { useId, useMemo } from 'react';
import { ChevronDown, ShieldAlert, Volume2, VolumeX } from 'lucide-react';
import { Section } from '../../shared/ui/Surfaces';
import { Button } from '../../shared/ui/Button';
import { useLocale } from '../../i18n';
import type {
  TestbenchChannel,
  TestbenchChannelMode,
  TestbenchFrame,
  VirtualEcuRxMuteRequest,
} from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { usePersistedCollapse } from '../../shared/ui/usePersistedCollapse';
import { formatHexIdentifier } from './bitLayout';
import { TESTBENCH_FAULT_PANEL_EXPANDED_KEY } from './testbenchPanelPersistence';
import { resolveTestbenchChannelLifecycle } from '../delivery/state';

export function TestbenchFaultPanel({
  channels,
  channelModes,
  rxFrames,
  mutedRxFrames,
  isRunning = true,
  hasHistoricalObservation = false,
  canInteract,
  interactDisabledReason,
  onSetRxMute,
  onSetChannelMode,
}: {
  channels: readonly TestbenchChannel[];
  channelModes: Record<number, TestbenchChannelMode | undefined>;
  rxFrames: readonly TestbenchFrame[];
  mutedRxFrames: readonly string[];
  isRunning?: boolean;
  hasHistoricalObservation?: boolean;
  canInteract: boolean;
  interactDisabledReason?: string;
  onSetRxMute: (request: VirtualEcuRxMuteRequest) => void;
  onSetChannelMode: (channelId: number, mode: TestbenchChannelMode) => void;
}) {
  const { t } = useLocale();
  const panelId = useId();
  const { collapsed, toggle: handleToggle } = usePersistedCollapse(
    TESTBENCH_FAULT_PANEL_EXPANDED_KEY,
    false,
  );

  const lifecycle = resolveTestbenchChannelLifecycle(isRunning, hasHistoricalObservation);
  const mutedSet = useMemo(() => new Set(mutedRxFrames), [mutedRxFrames]);
  const liveMutedCount = lifecycle === 'running' ? mutedSet.size : 0;
  const liveBusOffCount = useMemo(
    () =>
      lifecycle === 'running'
        ? channels.filter((ch) => channelModes[ch.controllerId] === 'BUS_OFF').length
        : 0,
    [lifecycle, channels, channelModes],
  );
  const activeFaultCount = liveMutedCount + liveBusOffCount;
  const effectiveDisabledReason = canInteract
    ? undefined
    : (interactDisabledReason ?? t('editor.testbench.rt.channelNotRunning'));

  return (
    <Section
      className="tb-pane"
      aria-label={t('editor.testbench.fault.paneTitle')}
      data-testid="tb-fault-panel"
      data-collapsed={collapsed ? 'true' : undefined}
      data-fault-lifecycle={lifecycle}
    >
      <div className="tb-pane-head">
        <div className="tb-pane-head-main">
          <ShieldAlert size={iconSize.inline} aria-hidden="true" />
          <span className="tb-pane-title" title={t('editor.testbench.fault.paneTitle')}>
            {t('editor.testbench.fault.paneTitle')}
          </span>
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
            onClick={handleToggle}
            data-testid="tb-fault-toggle"
          >
            {collapsed ? t('editor.testbench.fault.expand') : t('editor.testbench.fault.collapse')}
          </Button>
        </div>
        <div className="tb-pane-head-pills">
          {liveMutedCount > 0 ? (
            <span className="tb-rt-badge mono is-warn" data-testid="tb-fault-muted-summary">
              {t('editor.testbench.fault.mutedSummary', { count: liveMutedCount })}
            </span>
          ) : null}
          {liveBusOffCount > 0 ? (
            <span className="tb-rt-badge mono is-err" data-testid="tb-fault-busoff-summary">
              {t('editor.testbench.fault.busOffSummary', { count: liveBusOffCount })}
            </span>
          ) : null}
          <span
            className={`tb-rt-badge mono${activeFaultCount > 0 ? ' is-err' : ''}`}
            data-testid="tb-fault-active-badge"
            data-fault-lifecycle={lifecycle}
          >
            {lifecycle === 'stopped-idle'
              ? t('editor.testbench.rt.channelNotRunning')
              : lifecycle === 'stopped-historical'
                ? t('editor.testbench.rt.lastSnapshotTag')
                : activeFaultCount > 0
                  ? t('editor.testbench.fault.activeCount', { count: activeFaultCount })
                  : t('editor.testbench.fault.standby')}
          </span>
        </div>
      </div>

      <CollapsiblePanel open={!collapsed} id={panelId}>
        <div className="tb-pane-body tb-fault-body">
          {/* Row 1: Rx Frame Silence / ComTimeout Fault Injection */}
          <div className="tb-fault-group">
            <span className="tb-field-label">{t('editor.testbench.fault.rxMuteTitle')}</span>
            {rxFrames.length > 0 ? (
              <div className="tb-fault-rx-list">
                {rxFrames.map((frame) => {
                  const isMuted = mutedSet.has(frame.id);
                  const isLiveMuted = lifecycle === 'running' && isMuted;
                  const isHistoricalMuted = lifecycle === 'stopped-historical' && isMuted;
                  const idLabel = formatHexIdentifier(frame.canId, frame.extended ? 8 : 3);
                  const stepMs = frame.timeoutMs ?? frame.firstTimeoutMs ?? 0;
                  return (
                    <div
                      key={frame.id}
                      className={`tb-fault-item${isLiveMuted ? ' is-active' : ''}`}
                      data-testid={`tb-fault-rx-${frame.name}`}
                    >
                      <span
                        className="tb-fault-item-name mono"
                        title={`${frame.channelName} · ${frame.name} (${idLabel})`}
                      >
                        {frame.name} ({idLabel})
                        {isHistoricalMuted
                          ? ` · ${t('editor.testbench.rt.lastSnapshotTag')}: ${t('editor.testbench.rt.rxTimeoutMuted')}`
                          : ''}
                      </span>
                      <div className="tb-fault-item-actions">
                        <Button
                          size="sm"
                          icon={
                            isLiveMuted ? (
                              <Volume2 size={12} aria-hidden="true" />
                            ) : (
                              <VolumeX size={12} aria-hidden="true" />
                            )
                          }
                          className="tb-mini-btn"
                          disabled={!canInteract}
                          disabledReason={effectiveDisabledReason}
                          onClick={() =>
                            onSetRxMute({
                              frameId: frame.id,
                              muted: !isLiveMuted,
                              advanceMs: null,
                            })
                          }
                          data-testid={`tb-fault-mute-btn-${frame.name}`}
                        >
                          {isLiveMuted
                            ? t('editor.testbench.fault.rxRestoreBtn')
                            : t('editor.testbench.fault.rxMuteBtn')}
                        </Button>
                        {!isLiveMuted && stepMs > 0 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="tb-mini-btn mono"
                            disabled={!canInteract}
                            disabledReason={effectiveDisabledReason}
                            onClick={() =>
                              onSetRxMute({
                                frameId: frame.id,
                                muted: true,
                                advanceMs: stepMs + 20,
                              })
                            }
                            data-testid={`tb-fault-timeout-btn-${frame.name}`}
                          >
                            {t('editor.testbench.fault.rxTriggerTimeoutBtn', { ms: stepMs + 20 })}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="tb-rt-empty">{t('editor.testbench.fault.rxMuteEmpty')}</p>
            )}
          </div>

          {/* Row 2: Per-Channel CAN Bus-Off Inject & Recover */}
          {channels.length > 0 ? (
            <div className="tb-fault-group">
              <span className="tb-field-label">{t('editor.testbench.fault.busOffTitle')}</span>
              <div className="tb-fault-chip-list">
                {channels.map((ch) => {
                  const rawMode = channelModes[ch.controllerId];
                  const liveMode = rawMode ?? 'STARTED';
                  const inLiveBusOff = lifecycle === 'running' && liveMode === 'BUS_OFF';
                  const channelStatusText =
                    lifecycle === 'running'
                      ? liveMode
                      : lifecycle === 'stopped-historical' && rawMode
                        ? rawMode
                        : t('editor.testbench.rt.channelNotRunning');
                  const channelStatusTitle =
                    lifecycle === 'stopped-historical' && rawMode
                      ? `${ch.name} · ${t('editor.testbench.rt.lastSnapshotTag')} · ${rawMode}`
                      : `${ch.name} · ${channelStatusText}`;
                  return (
                    <div
                      key={ch.controllerId}
                      className={`tb-fault-item${inLiveBusOff ? ' is-active' : ''}`}
                      data-testid={`tb-fault-busoff-${ch.name}`}
                      data-channel-state={
                        lifecycle === 'running'
                          ? 'live'
                          : lifecycle === 'stopped-historical' && rawMode
                            ? 'snapshot'
                            : 'not-running'
                      }
                    >
                      <span className="tb-fault-item-name mono" title={channelStatusTitle}>
                        {ch.name} · {channelStatusText}
                      </span>
                      <div className="tb-fault-item-actions">
                        <Button
                          size="sm"
                          className="tb-mini-btn"
                          disabled={!canInteract}
                          disabledReason={effectiveDisabledReason}
                          onClick={() =>
                            onSetChannelMode(ch.controllerId, inLiveBusOff ? 'STARTED' : 'BUS_OFF')
                          }
                          data-testid={`tb-fault-busoff-btn-${ch.name}`}
                        >
                          {inLiveBusOff
                            ? t('editor.testbench.fault.busOffRecoverBtn')
                            : t('editor.testbench.fault.busOffInjectBtn')}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </CollapsiblePanel>
    </Section>
  );
}
