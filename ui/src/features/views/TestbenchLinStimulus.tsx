import { useMemo, useState } from 'react';
import { BellRing, Eraser, Send, StepForward } from 'lucide-react';
import { useLocale } from '../../i18n';
import type {
  TestbenchLinChannelCatalog,
  TestbenchLinChannelState,
  TestbenchLinFrameCatalog,
  VirtualEcuLinClearSlaveResponseRequest,
  VirtualEcuLinScheduleRequest,
  VirtualEcuLinSetSlaveResponseRequest,
  VirtualEcuLinWakeupRequest,
} from '../../ipc/types';
import { Disclosure } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { parseHexPayload } from './TestbenchView';

function formatLinId(frameId: number): string {
  return `0x${frameId.toString(16).toUpperCase().padStart(2, '0')}`;
}

export type LinPrefillRequest = {
  channelKey: string;
  frameId: number;
  payloadHex: string;
  seq: number;
};

export function TestbenchLinStimulus({
  channel,
  channelState,
  canInteract,
  isRunning,
  isFresh,
  defaultStepMs,
  prefill,
  onSetSlaveResponse,
  onClearSlaveResponse,
  onTriggerWakeup,
  onRequestSchedule,
  onStepMs,
}: {
  channel: TestbenchLinChannelCatalog;
  channelState: TestbenchLinChannelState | null;
  canInteract: boolean;
  isRunning: boolean;
  isFresh: boolean;
  defaultStepMs: number;
  prefill: LinPrefillRequest | null;
  onSetSlaveResponse: (req: VirtualEcuLinSetSlaveResponseRequest) => void;
  onClearSlaveResponse: (req: VirtualEcuLinClearSlaveResponseRequest) => void;
  onTriggerWakeup: (req: VirtualEcuLinWakeupRequest) => void;
  onRequestSchedule: (req: VirtualEcuLinScheduleRequest) => void;
  onStepMs: (ms: number) => void;
}) {
  const { t } = useLocale();
  const rxFrames = useMemo(
    () => channel.frames.filter((f) => f.slaveResponseSupported),
    [channel.frames],
  );

  const [selectedFrameId, setSelectedFrameId] = useState<string>(
    rxFrames[0] ? String(rxFrames[0].frameId) : '',
  );
  const [payloadText, setPayloadText] = useState<string>(() => {
    const first = rxFrames[0];
    return first ? Array.from({ length: first.length }, () => '00').join(' ') : '';
  });
  const [corruptChecksum, setCorruptChecksum] = useState<boolean>(false);
  const [selectedScheduleHandle, setSelectedScheduleHandle] = useState<string>(
    channel.schedules[0] ? String(channel.schedules[0].handle) : '0',
  );
  const [lastStagedBanner, setLastStagedBanner] = useState<string | null>(null);
  const [appliedPrefillSeq, setAppliedPrefillSeq] = useState<number | null>(null);

  // Sync prefill from clicking a LIN Rx trace row (requires explicit user confirmation click).
  if (prefill && prefill.channelKey === channel.channelKey && prefill.seq !== appliedPrefillSeq) {
    setAppliedPrefillSeq(prefill.seq);
    const matched = rxFrames.find((f) => f.frameId === prefill.frameId);
    if (matched) {
      setSelectedFrameId(String(matched.frameId));
      setPayloadText(
        prefill.payloadHex.trim()
          ? prefill.payloadHex.trim()
          : Array.from({ length: matched.length }, () => '00').join(' '),
      );
      setCorruptChecksum(false);
    }
  }

  const activeFrame: TestbenchLinFrameCatalog | null = useMemo(() => {
    if (!rxFrames.length) return null;
    return rxFrames.find((f) => String(f.frameId) === selectedFrameId) ?? rxFrames[0]!;
  }, [rxFrames, selectedFrameId]);

  const parsedPayload = useMemo(() => parseHexPayload(payloadText), [payloadText]);

  const payloadError = useMemo(() => {
    if (!activeFrame) return null;
    if (!parsedPayload.ok) {
      return parsedPayload.kind === 'odd_digits'
        ? t('editor.testbench.lin.payloadOddError', { token: parsedPayload.token })
        : t('editor.testbench.lin.payloadInvalidError', { token: parsedPayload.token });
    }
    if (parsedPayload.bytes.length !== activeFrame.length) {
      return t('editor.testbench.lin.payloadLengthError', {
        expected: activeFrame.length,
        actual: parsedPayload.bytes.length,
      });
    }
    return null;
  }, [activeFrame, parsedPayload, t]);

  const existingStaged = useMemo(() => {
    if (!activeFrame || !channelState) return null;
    return (
      channelState.stagedResponses.find(
        (item) =>
          item.linChannelId === channel.linChannelId && item.frameId === activeFrame.frameId,
      ) ?? null
    );
  }, [activeFrame, channelState, channel.linChannelId]);

  const stagedWillOverwrite = Boolean(
    existingStaged &&
    parsedPayload.ok &&
    !payloadError &&
    (existingStaged.payloadHex !== parsedPayload.hex ||
      existingStaged.corruptChecksum !== corruptChecksum),
  );

  const observed = Boolean(channelState?.observed);
  const isSleeping = Boolean(
    observed &&
    channelState &&
    (channelState.linStatus === 'LIN_CH_SLEEP' || channelState.linsmMode === 'LINSM_NO_COM'),
  );
  const canWakeup = Boolean(
    canInteract && isRunning && isFresh && channel.wakeupSupport && isSleeping,
  );
  const canSetResponse = Boolean(canInteract && activeFrame && parsedPayload.ok && !payloadError);
  const canClearResponse = Boolean(canInteract && activeFrame);

  const handleSelectFrame = (nextId: string) => {
    setSelectedFrameId(nextId);
    // Reset corrupt checksum toggle on frame switch per UX spec.
    setCorruptChecksum(false);
    setLastStagedBanner(null);
    const nextFrame = rxFrames.find((f) => String(f.frameId) === nextId);
    if (nextFrame) {
      const staged = channelState?.stagedResponses.find(
        (item) => item.linChannelId === channel.linChannelId && item.frameId === nextFrame.frameId,
      );
      setPayloadText(
        staged ? staged.payloadHex : Array.from({ length: nextFrame.length }, () => '00').join(' '),
      );
    }
  };

  const handleSetResponse = () => {
    if (!activeFrame || !canSetResponse || !parsedPayload.ok) return;
    onSetSlaveResponse({
      channelKey: channel.channelKey,
      linChannelId: channel.linChannelId,
      frameId: activeFrame.frameId,
      payloadHex: parsedPayload.hex,
      corruptChecksum,
      advanceMs: 0,
    });
    setLastStagedBanner(t('editor.testbench.lin.stagedHint', { payload: parsedPayload.hex }));
  };

  const handleClearResponse = () => {
    if (!activeFrame || !canClearResponse) return;
    onClearSlaveResponse({
      channelKey: channel.channelKey,
      linChannelId: channel.linChannelId,
      frameId: activeFrame.frameId,
      advanceMs: 0,
    });
    setLastStagedBanner(
      t('editor.testbench.lin.clearedHint', {
        channel: channel.name,
        id: formatLinId(activeFrame.frameId),
      }),
    );
  };

  const handleRequestSchedule = () => {
    if (!canInteract || !channel.scheduleRequestSupported) return;
    const handle = Number.parseInt(selectedScheduleHandle, 10);
    if (!Number.isFinite(handle)) return;
    onRequestSchedule({
      channelKey: channel.channelKey,
      commChannelId: channel.commChannelId,
      scheduleHandle: handle,
      advanceMs: defaultStepMs,
    });
  };

  return (
    <div className="tb-lin-panel" data-testid="tb-lin-stimulus-panel">
      {/* First-row real runtime status strip (never faked when unobserved) */}
      <div className="tb-lin-status-strip" data-testid="tb-lin-status-strip">
        {observed && channelState ? (
          <>
            <span className="tb-lin-status-item">
              <span className="tb-lin-status-label">{t('editor.testbench.lin.stateLabel')}</span>
              <strong className="mono" data-testid="tb-lin-state-value">
                {channelState.linStatus}
              </strong>
            </span>
            <span className="tb-lin-status-item">
              <span className="tb-lin-status-label">
                {t('editor.testbench.lin.confirmedSchedule')}
              </span>
              <strong className="mono" data-testid="tb-lin-confirmed-schedule">
                {channelState.activeScheduleName ?? `#${channelState.activeScheduleHandle}`}
              </strong>
            </span>
            <span className="tb-lin-status-item">
              <span className="tb-lin-status-label">{t('editor.testbench.lin.lastSlot')}</span>
              <strong className="mono" data-testid="tb-lin-last-slot">
                {channelState.hasLastSlot && channelState.lastEntryIndex != null
                  ? `#${channelState.lastEntryIndex}`
                  : '—'}
              </strong>
            </span>
            {channelState.wakeupPending ? (
              <span className="tb-lin-status-badge is-warn" data-testid="tb-lin-wakeup-latched">
                {t('editor.testbench.lin.wakeupLatched')}
              </span>
            ) : null}
          </>
        ) : (
          <span className="secondary" data-testid="tb-lin-unobserved-notice">
            {t('editor.testbench.lin.noObservedState')}
          </span>
        )}
      </div>

      {/* Collapsible Schedule & Mode Details */}
      <Disclosure label={t('editor.testbench.lin.scheduleDetails')} defaultOpen={false}>
        <div className="tb-lin-details-grid mono" data-testid="tb-lin-details-grid">
          <div>
            <span className="tb-lin-status-label">{t('editor.testbench.lin.linSmState')}</span>
            <div>{observed && channelState ? channelState.linsmMode : '—'}</div>
          </div>
          <div>
            <span className="tb-lin-status-label">{t('editor.testbench.lin.linDriverState')}</span>
            <div>{observed && channelState ? channelState.linStatus : '—'}</div>
          </div>
          <div>
            <span className="tb-lin-status-label">
              {t('editor.testbench.lin.requestedSchedule')}
            </span>
            <div>
              {observed && channelState && channelState.requestedScheduleHandle != null
                ? `#${channelState.requestedScheduleHandle}`
                : '—'}
              {channelState?.schedulePending ? ` (${t('editor.testbench.lin.switchPending')})` : ''}
            </div>
          </div>
          <div>
            <span className="tb-lin-status-label">{t('editor.testbench.lin.nextSlot')}</span>
            <div>
              {observed && channelState && channelState.nextEntryIndex != null
                ? `#${channelState.nextEntryIndex}`
                : '—'}
            </div>
          </div>
          <div>
            <span className="tb-lin-status-label">{t('editor.testbench.lin.remainingTicks')}</span>
            <div>
              {observed && channelState && channelState.remainingTicks != null
                ? channelState.remainingTicks
                : '—'}
            </div>
          </div>
        </div>

        {channel.scheduleRequestSupported && channel.schedules.length > 0 ? (
          <div className="tb-lin-schedule-switch" data-testid="tb-lin-schedule-switch">
            <span className="tb-field-label">{t('editor.testbench.lin.switchScheduleLabel')}</span>
            <SelectField
              ariaLabel={t('editor.testbench.lin.switchScheduleLabel')}
              value={selectedScheduleHandle}
              onValueChange={setSelectedScheduleHandle}
              disabled={!canInteract}
              options={channel.schedules.map((sch) => ({
                value: String(sch.handle),
                label: `${sch.name} (#${sch.handle})`,
              }))}
            />
            <button
              type="button"
              disabled={!canInteract}
              onClick={handleRequestSchedule}
              data-testid="tb-lin-switch-schedule-btn"
            >
              {t('editor.testbench.lin.switchScheduleBtn')}
            </button>
          </div>
        ) : null}
      </Disclosure>

      {/* Slave response stimulus editor (Rx / SRF only) */}
      <div className="tb-lin-response-card" data-testid="tb-lin-response-editor">
        <span className="tb-field-label">{t('editor.testbench.lin.responseSection')}</span>
        {activeFrame ? (
          <>
            <SelectField
              ariaLabel={t('editor.testbench.lin.selectRxFrame')}
              value={String(activeFrame.frameId)}
              onValueChange={handleSelectFrame}
              options={rxFrames.map((frame) => ({
                value: String(frame.frameId),
                label: `${frame.name} (${formatLinId(frame.frameId)} · ${frame.length} B · ${frame.checksumModel})`,
              }))}
            />
            <div className="tb-lin-payload-row">
              <div className="tb-raw-label-row">
                <label className="tb-field-label" htmlFor="tb-lin-payload-input">
                  {t('editor.testbench.lin.payloadLabel')}
                </label>
                <span
                  className={`tb-byte-badge mono${payloadError ? ' is-error' : ''}`}
                  data-testid="tb-lin-byte-count"
                >
                  {parsedPayload.ok
                    ? `${parsedPayload.bytes.length} / ${activeFrame.length} B`
                    : `— / ${activeFrame.length} B`}
                </span>
              </div>
              <input
                id="tb-lin-payload-input"
                type="text"
                spellCheck={false}
                className={`tb-lin-payload-input mono${payloadError ? ' is-invalid' : ''}`}
                aria-invalid={payloadError ? true : undefined}
                value={payloadText}
                placeholder={t('editor.testbench.lin.payloadPlaceholder')}
                onChange={(e) => setPayloadText(e.target.value)}
                data-testid="tb-lin-payload-input"
              />
              {payloadError ? (
                <p className="tb-field-error" role="alert" data-testid="tb-lin-payload-error">
                  {payloadError}
                </p>
              ) : null}
            </div>

            {stagedWillOverwrite && existingStaged && parsedPayload.ok ? (
              <div className="tb-lin-diff-note mono" data-testid="tb-lin-overwrite-diff">
                {t('editor.testbench.lin.stagedDiffNotice', {
                  previous: existingStaged.payloadHex,
                  next: parsedPayload.hex,
                })}
              </div>
            ) : null}

            <Disclosure label={t('editor.testbench.lin.advancedOptions')} defaultOpen={false}>
              <label className="ldf-checkbox-row" style={{ paddingTop: 4 }}>
                <input
                  type="checkbox"
                  checked={corruptChecksum}
                  onChange={(e) => setCorruptChecksum(e.target.checked)}
                  data-testid="tb-lin-corrupt-checksum"
                />
                <span>{t('editor.testbench.lin.corruptChecksum')}</span>
              </label>
            </Disclosure>

            <div className="tb-action-bar">
              <button
                type="button"
                className="primary-button"
                disabled={!canSetResponse}
                onClick={handleSetResponse}
                data-testid="tb-lin-set-response-btn"
              >
                <Send size={iconSize.inline} aria-hidden="true" />
                {t('editor.testbench.lin.setResponseBtn')}
              </button>
              <button
                type="button"
                disabled={!canClearResponse}
                onClick={handleClearResponse}
                data-testid="tb-lin-clear-response-btn"
              >
                <Eraser size={iconSize.inline} aria-hidden="true" />
                {t('editor.testbench.lin.clearResponseBtn')}
              </button>
              <button
                type="button"
                disabled={!canInteract}
                onClick={() => onStepMs(defaultStepMs)}
                data-testid="tb-lin-step-btn"
              >
                <StepForward size={iconSize.inline} aria-hidden="true" />
                {t('editor.testbench.stepBtn', { ms: defaultStepMs })}
              </button>
            </div>

            {lastStagedBanner ? (
              <div className="tb-lin-staged-note" role="status" data-testid="tb-lin-staged-banner">
                {lastStagedBanner}
              </div>
            ) : null}
          </>
        ) : (
          <p className="field-help" data-copy-role="detail">
            {t('editor.testbench.lin.noRxFrames')}
          </p>
        )}
      </div>

      {/* Wake-up pulse injection (only when running + fresh + sleeping + wakeupSupport) */}
      <div className="tb-lin-wakeup-bar" data-testid="tb-lin-wakeup-bar">
        <span className="tb-lin-wakeup-hint">
          {!channel.wakeupSupport
            ? t('editor.testbench.lin.wakeupUnsupported')
            : !isSleeping
              ? t('editor.testbench.lin.wakeupRequiresSleep')
              : channelState?.wakeupPending
                ? t('editor.testbench.lin.wakeupLatched')
                : `${channel.name} · ${channelState?.linStatus ?? ''}`}
        </span>
        <button
          type="button"
          disabled={!canWakeup}
          onClick={() =>
            onTriggerWakeup({
              channelKey: channel.channelKey,
              linChannelId: channel.linChannelId,
              advanceMs: defaultStepMs,
            })
          }
          data-testid="tb-lin-wakeup-btn"
        >
          <BellRing size={iconSize.inline} aria-hidden="true" />
          {t('editor.testbench.lin.wakeupBtn')}
        </button>
      </div>
    </div>
  );
}
