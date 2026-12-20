import { useId, useMemo, useState } from 'react';
import { ChevronDown, ShieldAlert, Volume2, VolumeX } from 'lucide-react';
import { useLocale } from '../../i18n';
import type {
  TestbenchChannel,
  TestbenchChannelMode,
  TestbenchFrame,
  VirtualEcuRxMuteRequest,
} from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { formatHexIdentifier } from './bitLayout';
import {
  TESTBENCH_FAULT_PANEL_EXPANDED_KEY,
  readPersistedTestbenchPanelExpanded,
  writePersistedTestbenchPanelExpanded,
} from './testbenchPanelPersistence';

export function TestbenchFaultPanel({
  channels,
  channelModes,
  rxFrames,
  mutedRxFrames,
  canInteract,
  onSetRxMute,
  onSetChannelMode,
}: {
  channels: readonly TestbenchChannel[];
  channelModes: Record<number, TestbenchChannelMode | undefined>;
  rxFrames: readonly TestbenchFrame[];
  mutedRxFrames: readonly string[];
  canInteract: boolean;
  onSetRxMute: (request: VirtualEcuRxMuteRequest) => void;
  onSetChannelMode: (channelId: number, mode: TestbenchChannelMode) => void;
}) {
  const { t } = useLocale();
  const panelId = useId();
  const [collapsed, setCollapsed] = useState<boolean>(
    () => !readPersistedTestbenchPanelExpanded(TESTBENCH_FAULT_PANEL_EXPANDED_KEY, false),
  );

  const handleToggle = () => {
    setCollapsed((prev) => {
      const nextCollapsed = !prev;
      writePersistedTestbenchPanelExpanded(TESTBENCH_FAULT_PANEL_EXPANDED_KEY, !nextCollapsed);
      return nextCollapsed;
    });
  };

  const mutedSet = useMemo(() => new Set(mutedRxFrames), [mutedRxFrames]);
  const busOffCount = useMemo(
    () => channels.filter((ch) => channelModes[ch.controllerId] === 'BUS_OFF').length,
    [channels, channelModes],
  );
  const activeFaultCount = mutedSet.size + busOffCount;

  return (
    <section
      className="tb-pane"
      aria-label={t('editor.testbench.fault.paneTitle')}
      data-testid="tb-fault-panel"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <div className="tb-pane-head">
        <div className="tb-pane-head-main">
          <ShieldAlert size={iconSize.inline} aria-hidden="true" />
          <span className="tb-pane-title" title={t('editor.testbench.fault.paneTitle')}>
            {t('editor.testbench.fault.paneTitle')}
          </span>
          <button
            type="button"
            className="ghost-button tb-collapse-btn"
            aria-expanded={!collapsed}
            aria-controls={panelId}
            onClick={handleToggle}
            data-testid="tb-fault-toggle"
          >
            <ChevronDown
              size={iconSize.inline}
              className="collapsible-chevron is-flip"
              data-open={!collapsed ? 'true' : 'false'}
              aria-hidden="true"
            />
            {collapsed ? t('editor.testbench.fault.expand') : t('editor.testbench.fault.collapse')}
          </button>
        </div>
        <div className="tb-pane-head-pills">
          {mutedSet.size > 0 ? (
            <span className="tb-rt-badge mono is-warn" data-testid="tb-fault-muted-summary">
              {t('editor.testbench.fault.mutedSummary', { count: mutedSet.size })}
            </span>
          ) : null}
          {busOffCount > 0 ? (
            <span className="tb-rt-badge mono is-err" data-testid="tb-fault-busoff-summary">
              {t('editor.testbench.fault.busOffSummary', { count: busOffCount })}
            </span>
          ) : null}
          <span
            className={`tb-rt-badge mono${activeFaultCount > 0 ? ' is-err' : ''}`}
            data-testid="tb-fault-active-badge"
          >
            {activeFaultCount > 0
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
                  const idLabel = formatHexIdentifier(frame.canId, frame.extended ? 8 : 3);
                  const stepMs = frame.timeoutMs ?? frame.firstTimeoutMs ?? 0;
                  return (
                    <div
                      key={frame.id}
                      className={`tb-fault-item${isMuted ? ' is-active' : ''}`}
                      data-testid={`tb-fault-rx-${frame.name}`}
                    >
                      <span
                        className="tb-fault-item-name mono"
                        title={`${frame.channelName} · ${frame.name} (${idLabel})`}
                      >
                        {frame.name} ({idLabel})
                      </span>
                      <div className="tb-fault-item-actions">
                        <button
                          type="button"
                          className={isMuted ? 'danger-button tb-mini-btn' : 'tb-mini-btn'}
                          disabled={!canInteract}
                          onClick={() =>
                            onSetRxMute({
                              frameId: frame.id,
                              muted: !isMuted,
                              advanceMs: null,
                            })
                          }
                          data-testid={`tb-fault-mute-btn-${frame.name}`}
                        >
                          {isMuted ? (
                            <>
                              <Volume2 size={12} aria-hidden="true" />
                              {t('editor.testbench.fault.rxRestoreBtn')}
                            </>
                          ) : (
                            <>
                              <VolumeX size={12} aria-hidden="true" />
                              {t('editor.testbench.fault.rxMuteBtn')}
                            </>
                          )}
                        </button>
                        {!isMuted && stepMs > 0 ? (
                          <button
                            type="button"
                            className="ghost-button tb-mini-btn mono"
                            disabled={!canInteract}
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
                          </button>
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
                  const mode = channelModes[ch.controllerId] ?? 'STARTED';
                  const inBusOff = mode === 'BUS_OFF';
                  return (
                    <div
                      key={ch.controllerId}
                      className={`tb-fault-item${inBusOff ? ' is-active' : ''}`}
                      data-testid={`tb-fault-busoff-${ch.name}`}
                    >
                      <span className="tb-fault-item-name mono">
                        {ch.name} · {mode}
                      </span>
                      <div className="tb-fault-item-actions">
                        <button
                          type="button"
                          className={
                            inBusOff ? 'primary-button tb-mini-btn' : 'danger-button tb-mini-btn'
                          }
                          disabled={!canInteract}
                          onClick={() =>
                            onSetChannelMode(ch.controllerId, inBusOff ? 'STARTED' : 'BUS_OFF')
                          }
                          data-testid={`tb-fault-busoff-btn-${ch.name}`}
                        >
                          {inBusOff
                            ? t('editor.testbench.fault.busOffRecoverBtn')
                            : t('editor.testbench.fault.busOffInjectBtn')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </CollapsiblePanel>
    </section>
  );
}
