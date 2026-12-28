import { useId, useMemo, useState } from 'react';
import { ChevronDown, Radio, ShieldAlert } from 'lucide-react';
import { Section } from '../../shared/ui/Surfaces';
import { Button } from '../../shared/ui/Button';
import { useLocale } from '../../i18n';
import type {
  TestbenchNmCatalog,
  TestbenchNmChannelCatalog,
  TestbenchNmChannelState,
  TestbenchNmState,
  VirtualEcuBusOffRequest,
  VirtualEcuComMRequest,
  VirtualEcuNmFrameRequest,
} from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { usePersistedCollapse } from '../../shared/ui/usePersistedCollapse';
import { formatHexIdentifier } from './bitLayout';
import { TESTBENCH_NM_PANEL_EXPANDED_KEY } from './testbenchPanelPersistence';

const NM_FIVE_STATES: {
  id: TestbenchNmState;
  title: string;
  subKey: string;
  tone: 'sleep' | 'warn' | 'run';
}[] = [
  {
    id: 'BUS_SLEEP',
    title: 'Bus-Sleep',
    subKey: 'editor.testbench.nm.stateBusSleepSub',
    tone: 'sleep',
  },
  {
    id: 'PREPARE_BUS_SLEEP',
    title: 'Prepare Sleep',
    subKey: 'editor.testbench.nm.statePrepareSleepSub',
    tone: 'warn',
  },
  {
    id: 'REPEAT_MESSAGE',
    title: 'Repeat Msg',
    subKey: 'editor.testbench.nm.stateRepeatMsgSub',
    tone: 'run',
  },
  {
    id: 'NORMAL_OPERATION',
    title: 'Normal Op',
    subKey: 'editor.testbench.nm.stateNormalOpSub',
    tone: 'run',
  },
  {
    id: 'READY_SLEEP',
    title: 'Ready Sleep',
    subKey: 'editor.testbench.nm.stateReadySleepSub',
    tone: 'warn',
  },
];

function parseNodeIdHex(raw: string): number | null {
  const trimmed = raw.trim();
  const body = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!body || !/^[0-9a-fA-F]{1,2}$/.test(body)) return null;
  const parsed = Number.parseInt(body, 16);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 0xff) return null;
  return parsed;
}

function defaultRemoteNodeHex(localNodeId: number): string {
  const candidate = localNodeId === 0x02 ? 0x03 : 0x02;
  return `0x${candidate.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function TestbenchNmConsole({
  nmCatalog,
  nmStates,
  canInteract,
  onSetComMRequest,
  onInjectNmFrame,
  onInjectBusOff,
  onStepMs,
}: {
  nmCatalog: TestbenchNmCatalog;
  nmStates: readonly TestbenchNmChannelState[];
  canInteract: boolean;
  onSetComMRequest: (request: VirtualEcuComMRequest) => void;
  onInjectNmFrame: (request: VirtualEcuNmFrameRequest) => void;
  onInjectBusOff: (request: VirtualEcuBusOffRequest) => void;
  onStepMs: (advanceMs: number) => void;
}) {
  const { t } = useLocale();
  const nmPanelId = useId();
  const { collapsed, toggle } = usePersistedCollapse(TESTBENCH_NM_PANEL_EXPANDED_KEY, true);
  const [selectedChannelId, setSelectedChannelId] = useState<number>(
    () => nmCatalog.channels[0]?.commChannelId ?? 0,
  );
  const [remoteNodeByChannel, setRemoteNodeByChannel] = useState<Record<number, string>>({});
  const [rmrByChannel, setRmrByChannel] = useState<Record<number, boolean>>({});

  const activeChannel: TestbenchNmChannelCatalog = useMemo(
    () =>
      nmCatalog.channels.find((ch) => ch.commChannelId === selectedChannelId) ??
      nmCatalog.channels[0]!,
    [nmCatalog.channels, selectedChannelId],
  );

  const activeState: TestbenchNmChannelState | null = useMemo(
    () => nmStates.find((st) => st.commChannelId === activeChannel.commChannelId) ?? null,
    [nmStates, activeChannel.commChannelId],
  );

  const nmState: TestbenchNmState =
    activeState?.nmState ?? (activeChannel.canNmEnabled ? 'BUS_SLEEP' : 'UNINIT');
  const commMode = activeState?.commMode ?? 'NO_COM';
  const cansmState = activeState?.cansmState ?? 'NO_COM';
  const borCounter = activeState?.borCounter ?? 0;
  const localRequest = activeState?.localRequest ?? false;
  const busOffSustained = activeState?.busOffSustained ?? false;

  const remoteNodeText =
    remoteNodeByChannel[activeChannel.commChannelId] ?? defaultRemoteNodeHex(activeChannel.nodeId);
  const parsedRemoteNode = parseNodeIdHex(remoteNodeText);
  const rmrSupported =
    activeChannel.nodeDetectionEnabled && activeChannel.cbvPosition !== 'CANNM_PDU_OFF';
  const rmrChecked = rmrSupported && Boolean(rmrByChannel[activeChannel.commChannelId]);

  const targetRxEndpoint = useMemo(() => {
    if (!activeChannel.rxEndpoints.length) return null;
    if (parsedRemoteNode !== null) {
      const exact = activeChannel.rxEndpoints.find(
        (ep) => (ep.canId & 0x7f) === (parsedRemoteNode & 0x7f),
      );
      if (exact !== undefined) return exact;
    }
    return activeChannel.rxEndpoints[0]!;
  }, [activeChannel.rxEndpoints, parsedRemoteNode]);

  const targetRxIdLabel =
    targetRxEndpoint !== null
      ? formatHexIdentifier(targetRxEndpoint.canId, targetRxEndpoint.extended ? 8 : 3)
      : '—';

  const localRequestDisabledReason = activeChannel.passiveMode
    ? t('editor.testbench.nm.passiveRequestTooltip')
    : !activeChannel.controllableUser
      ? t('editor.testbench.nm.noUserTooltip')
      : null;
  const canSendLocalRequest = canInteract && !localRequestDisabledReason;
  const canInjectNm =
    canInteract &&
    activeChannel.canNmEnabled &&
    targetRxEndpoint !== null &&
    (activeChannel.nidPosition === 'CANNM_PDU_OFF' || parsedRemoteNode !== null);

  const l2Threshold = Math.max(1, activeChannel.borCounterL1ToL2);
  const isBorWait = cansmState === 'BUS_OFF';
  const isBorL2 = isBorWait && borCounter >= l2Threshold;
  const isTxEnsured = cansmState === 'FULL_COM' && borCounter > 0;

  const canSmMetricText = isBorWait
    ? isBorL2
      ? `BOR L2 (#${borCounter} · ${activeChannel.borTimeL2Ms} ms)`
      : `BOR L1 (${borCounter}/${l2Threshold} · ${activeChannel.borTimeL1Ms} ms)`
    : isTxEnsured
      ? `TxEnsured (#${borCounter} · ${activeChannel.borTxEnsuredMs} ms)`
      : cansmState;

  const borBadgeText = isBorWait
    ? isBorL2
      ? t('editor.testbench.nm.borStatusL2', {
          count: borCounter,
          ms: activeChannel.borTimeL2Ms,
        })
      : t('editor.testbench.nm.borStatusL1', {
          count: borCounter,
          threshold: l2Threshold,
          ms: activeChannel.borTimeL1Ms,
        })
    : isTxEnsured
      ? t('editor.testbench.nm.borStatusEnsured', {
          count: borCounter,
          ms: activeChannel.borTxEnsuredMs,
        })
      : t('editor.testbench.nm.borStatusNormal');

  const identityMetricText = activeChannel.passiveMode
    ? t('editor.testbench.nm.identityPassive', { rx: targetRxIdLabel })
    : t('editor.testbench.nm.identityActive', {
        tx:
          activeChannel.txCanId !== null
            ? formatHexIdentifier(activeChannel.txCanId, activeChannel.txExtended ? 8 : 3)
            : '—',
        node: formatHexIdentifier(activeChannel.nodeId, 2),
      });

  return (
    <Section
      className="tb-pane"
      aria-label={t('editor.testbench.nm.paneTitle')}
      data-testid="tb-nm-console"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <div className="tb-pane-head">
        <div className="tb-uds-inline">
          <span className="tb-pane-title">{t('editor.testbench.nm.paneTitle')}</span>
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
            aria-controls={nmPanelId}
            onClick={toggle}
            data-testid="tb-nm-toggle"
          >
            {collapsed ? t('editor.testbench.nm.expand') : t('editor.testbench.nm.collapse')}
          </Button>
        </div>
        {nmCatalog.channels.length > 1 ? (
          <div className="seg-group" role="tablist" data-testid="tb-nm-channel-tabs">
            {nmCatalog.channels.map((ch) => (
              <Button
                variant="ghost"
                size="sm"
                key={ch.commChannelId}
                role="tab"
                aria-selected={activeChannel.commChannelId === ch.commChannelId}
                className={`seg-btn mono${activeChannel.commChannelId === ch.commChannelId ? ' active' : ''}`}
                onClick={() => setSelectedChannelId(ch.commChannelId)}
                data-testid={`tb-nm-ch-${ch.channelName}`}
              >
                {ch.channelName}
              </Button>
            ))}
          </div>
        ) : (
          <span className="role-tag mono">{activeChannel.channelName}</span>
        )}
      </div>

      <CollapsiblePanel open={!collapsed} id={nmPanelId}>
        <div className="tb-pane-body">
          {/* A. 5-State CanNm Stepper */}
          {activeChannel.canNmEnabled ? (
            <div className="tb-nm-stepper" data-testid="tb-nm-stepper">
              {NM_FIVE_STATES.map((st) => {
                const isActive = nmState === st.id;
                const activeClass = isActive ? ` is-active is-${st.tone}` : '';
                return (
                  <div
                    key={st.id}
                    className={`tb-nm-step${activeClass}`}
                    data-nm-state={st.id}
                    data-active={isActive ? 'true' : 'false'}
                  >
                    <span className="tb-nm-step-title mono">{st.title}</span>
                    <span className="tb-nm-step-sub">{t(st.subKey)}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="tb-precond-hint" data-testid="tb-nm-no-cannm-hint">
              {t('editor.testbench.nm.noCanNmChannel')}
            </p>
          )}

          {/* Live 3-Column Channel Metrics */}
          <div className="tb-nm-metrics" data-testid="tb-nm-metrics">
            <div className="tb-nm-metric-cell">
              <span className="tb-nm-metric-label">{t('editor.testbench.nm.metricComM')}</span>
              <span className="tb-nm-metric-val mono" data-testid="tb-nm-comm-mode">
                {commMode}
              </span>
            </div>
            <div className="tb-nm-metric-cell">
              <span className="tb-nm-metric-label">{t('editor.testbench.nm.metricIdentity')}</span>
              <span className="tb-nm-metric-val mono" title={identityMetricText}>
                {identityMetricText}
              </span>
            </div>
            <div className="tb-nm-metric-cell">
              <span className="tb-nm-metric-label">{t('editor.testbench.nm.metricCanSm')}</span>
              <span
                className={`tb-nm-metric-val mono${isBorWait ? ' is-err' : isTxEnsured ? ' is-warn' : ''}`}
                data-testid="tb-nm-cansm-state"
              >
                {canSmMetricText}
              </span>
            </div>
          </div>

          {/* B. Local ComM Request + Quick Time Step */}
          <div className="tb-uds-row-between">
            <div className="tb-uds-inline">
              <span className="tb-field-label">{t('editor.testbench.nm.localRequestLabel')}</span>
              <div className="seg-group" role="group" data-testid="tb-nm-comm-group">
                <Button
                  variant="ghost"
                  size="sm"
                  className={`seg-btn${localRequest ? ' active' : ''}`}
                  disabled={!canSendLocalRequest}
                  title={localRequestDisabledReason ?? undefined}
                  onClick={() =>
                    onSetComMRequest({
                      channelId: activeChannel.commChannelId,
                      requested: true,
                      advanceMs: null,
                    })
                  }
                  data-testid="tb-nm-comm-full"
                >
                  {t('editor.testbench.nm.requestFull')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className={`seg-btn${!localRequest ? ' active' : ''}`}
                  disabled={!canSendLocalRequest}
                  title={localRequestDisabledReason ?? undefined}
                  onClick={() =>
                    onSetComMRequest({
                      channelId: activeChannel.commChannelId,
                      requested: false,
                      advanceMs: null,
                    })
                  }
                  data-testid="tb-nm-comm-no"
                >
                  {t('editor.testbench.nm.releaseNo')}
                </Button>
              </div>
            </div>
            <div className="tb-uds-inline" data-testid="tb-nm-quick-steps">
              {[100, 500, 2000].map((ms) => (
                <Button
                  size="sm"
                  key={ms}
                  className="tb-mini-chip mono"
                  disabled={!canInteract}
                  onClick={() => onStepMs(ms)}
                  data-testid={`tb-nm-step-${ms}`}
                >
                  +{ms} ms
                </Button>
              ))}
            </div>
          </div>

          {localRequestDisabledReason ? (
            <p className="tb-precond-hint" data-testid="tb-nm-local-disabled-hint">
              {localRequestDisabledReason}
            </p>
          ) : null}

          {/* C. Remote NM Frame Injection */}
          {activeChannel.canNmEnabled && activeChannel.rxEndpoints.length > 0 ? (
            <div className="tb-nm-inject-row">
              <div className="tb-uds-inline">
                <label className="tb-field-label" htmlFor="tb-nm-source-node-input">
                  {t('editor.testbench.nm.remoteNodeLabel')}
                </label>
                <input
                  id="tb-nm-source-node-input"
                  type="text"
                  className={`tb-nm-node-input mono${parsedRemoteNode === null ? ' is-invalid' : ''}`}
                  value={remoteNodeText}
                  disabled={activeChannel.nidPosition === 'CANNM_PDU_OFF'}
                  onChange={(event) =>
                    setRemoteNodeByChannel((prev) => ({
                      ...prev,
                      [activeChannel.commChannelId]: event.target.value,
                    }))
                  }
                  data-testid="tb-nm-source-node"
                />
                <label
                  className={`tb-check-inline${!rmrSupported ? ' is-disabled' : ''}`}
                  title={!rmrSupported ? t('editor.testbench.nm.rmrDisabledTooltip') : undefined}
                >
                  <input
                    type="checkbox"
                    checked={rmrChecked}
                    disabled={!rmrSupported}
                    onChange={(event) =>
                      setRmrByChannel((prev) => ({
                        ...prev,
                        [activeChannel.commChannelId]: event.target.checked,
                      }))
                    }
                    data-testid="tb-nm-rmr-checkbox"
                  />
                  <span>{t('editor.testbench.nm.rmrCheckbox')}</span>
                </label>
              </div>
              <Button
                icon={<Radio size={iconSize.inline} aria-hidden="true" />}
                disabled={!canInjectNm}
                onClick={() =>
                  onInjectNmFrame({
                    channelId: activeChannel.commChannelId,
                    sourceNodeId: parsedRemoteNode ?? 0x02,
                    repeatMsgRequest: rmrChecked,
                    userDataHex: null,
                    advanceMs: null,
                  })
                }
                data-testid="tb-nm-inject-btn"
              >
                {t('editor.testbench.nm.injectNmBtn', { id: targetRxIdLabel })}
              </Button>
            </div>
          ) : null}

          {/* D. CanSM L1 / L2 Bus-Off Recovery Controls */}
          <div
            className={`tb-nm-bor-box${isBorWait ? ' is-err' : isTxEnsured ? ' is-warn' : ''}`}
            data-testid="tb-nm-bor-box"
          >
            <div className="tb-uds-row-between">
              <div className="tb-uds-inline">
                <span className="tb-nm-bor-title">{t('editor.testbench.nm.borTitle')}</span>
                <span className="mono secondary tb-nm-bor-spec">
                  L1 {activeChannel.borTimeL1Ms} ms → L2 {activeChannel.borTimeL2Ms} ms (#
                  {l2Threshold}) · TxEnsured {activeChannel.borTxEnsuredMs} ms
                </span>
              </div>
              <span
                className={`mono tb-nm-bor-badge${isBorWait ? ' is-err' : isTxEnsured ? ' is-warn' : ''}`}
                data-testid="tb-nm-bor-status"
              >
                {borBadgeText}
              </span>
            </div>
            <div className="tb-action-bar">
              <Button
                icon={<ShieldAlert size={iconSize.inline} aria-hidden="true" />}
                disabled={!canInteract}
                onClick={() =>
                  onInjectBusOff({
                    channelId: activeChannel.commChannelId,
                    mode: 'once',
                    advanceMs: null,
                  })
                }
                data-testid="tb-nm-busoff-once"
              >
                {t('editor.testbench.nm.borOnceBtn')}
              </Button>
              {nmCatalog.supportsSustainedBusOff ? (
                <Button
                  disabled={!canInteract}
                  onClick={() =>
                    onInjectBusOff({
                      channelId: activeChannel.commChannelId,
                      mode: busOffSustained ? 'latch_off' : 'latch_on',
                      advanceMs: null,
                    })
                  }
                  data-testid="tb-nm-busoff-latch"
                >
                  {busOffSustained
                    ? t('editor.testbench.nm.borLatchOffBtn')
                    : t('editor.testbench.nm.borLatchOnBtn')}
                </Button>
              ) : null}
            </div>
            {activeChannel.demBusoffDtcHex || activeChannel.demBusoffEventName ? (
              <p className="tb-precond-hint mono" data-testid="tb-nm-bor-dtc-hint">
                {t('editor.testbench.nm.borDtcHint', {
                  dtc: activeChannel.demBusoffDtcHex ?? activeChannel.demBusoffEventName ?? '—',
                })}
              </p>
            ) : null}
          </div>
        </div>
      </CollapsiblePanel>
    </Section>
  );
}
