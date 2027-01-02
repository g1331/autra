import { ArrowRight, CircleCheck, GitFork, Link2, Play, X } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { ProjectProjection } from '../../ipc/types';
import { Banner, Button } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import type { CommChannelInfo, CommFrameView, CommSignalView } from './model';
import { buildCanSignalHandoff } from './model/testbenchHandoff';

export type AppliedRxChainChannel =
  | (Pick<CommChannelInfo, 'id' | 'name' | 'physicalChannelPath'> & {
      controllerId?: number | null;
    })
  | null;

export type AppliedRxChainFeedback = {
  workspaceEpoch: string | null;
  inputFingerprint: string | null;
  channelId: string | null;
  frameId: string;
  signalId: string;
  comSignalPath: string;
  signalName: string;
  instancePath: string;
  instanceName: string;
  composition?: string;
};

export function isAppliedRxChainFeedbackVisible(
  feedback: AppliedRxChainFeedback | null,
  projection: ProjectProjection | null | undefined,
  frame: Pick<CommFrameView, 'id' | 'channelId'>,
  channel: AppliedRxChainChannel,
): feedback is AppliedRxChainFeedback {
  if (!feedback) return false;
  const currentEpoch = projection?.workspaceEpoch ?? null;
  const currentFingerprint = projection?.inputFingerprint ?? null;
  const currentChannelId = channel?.id ?? frame.channelId ?? null;
  return (
    feedback.workspaceEpoch === currentEpoch &&
    feedback.inputFingerprint === currentFingerprint &&
    feedback.frameId === frame.id &&
    feedback.channelId === currentChannelId
  );
}

export function resolveAppliedFeedbackSignal(
  frame: CommFrameView,
  feedback: Pick<AppliedRxChainFeedback, 'signalId' | 'comSignalPath'>,
): CommSignalView | null {
  return (
    frame.signals.find((sig) => sig.id === feedback.signalId) ??
    frame.signals.find((sig) => sig.comSignalPath?.trim() === feedback.comSignalPath) ??
    null
  );
}

export function openCanSignalInVirtualEcu(
  c: Workbench,
  frame: CommFrameView,
  signal: CommSignalView,
  channel: AppliedRxChainChannel,
): void {
  if (frame.direction !== 'RX') return;
  const canSignal = buildCanSignalHandoff({
    source: c,
    projection: c.projection,
    frame,
    signal,
    channel,
  });
  if (typeof c.focusTestbench === 'function') {
    c.focusTestbench({
      monitorTab: 'traces',
      canSignal,
    });
  } else {
    c.setTestbenchFocus({
      monitorTab: 'traces',
      canSignal,
    });
    c.openDocument({ kind: 'testbench' });
  }
}

export function ensureAssemblyLoadedForRxChain(c: Workbench): void {
  const assemblyNeedsLoad =
    !c.assemblyProjection ||
    c.assemblyProjectionStatus === 'error' ||
    Boolean(
      c.projection?.inputFingerprint &&
      c.assemblyProjectionFingerprint &&
      c.assemblyProjectionFingerprint !== c.projection.inputFingerprint,
    );
  if (
    assemblyNeedsLoad &&
    c.assemblyProjectionStatus !== 'loading' &&
    typeof c.loadAssemblyProjection === 'function'
  ) {
    void c.loadAssemblyProjection(
      c.assemblyProjectionStatus === 'error' ? { force: true } : undefined,
    );
  }
}

export function CommRxSignalSubheadActions({
  controller: c,
  frame,
  selectedSignal,
  channel = null,
  editBlocked,
  onOpenRxSignalChain,
}: {
  controller: Workbench;
  frame: CommFrameView;
  selectedSignal: CommSignalView | null;
  channel?: AppliedRxChainChannel;
  editBlocked: boolean;
  onOpenRxSignalChain: (comSignalPath: string, signal: CommSignalView) => void;
}) {
  const { t, text } = useLocale();
  if (
    frame.direction !== 'RX' ||
    !selectedSignal ||
    c.dbcPostCreateHandoff?.kind === 'ambiguous-rx'
  ) {
    return null;
  }

  const canonicalComSignalPath = selectedSignal.comSignalPath?.trim() || null;
  const hasUnappliedDrafts = c.changes.length > 0 || c.integrationUnapplied;
  const editCapabilityReason = c.actionReason?.('edit');
  const rxConnectDisabledReason = !c.native
    ? t('controller.error.desktopRequired')
    : !c.workspace
      ? t('shell.reason.noProject')
      : c.updateInstalling
        ? t('shell.busy', { operation: t('activity.installUpdate') })
        : c.busy
          ? t('shell.busy', { operation: text(c.busy) })
          : hasUnappliedDrafts
            ? t('editor.sched.events.writeBlockedDrafts')
            : editBlocked
              ? text(c.actionReason('prepare-change'))
              : editCapabilityReason
                ? text(editCapabilityReason)
                : c.assemblyProjection?.readOnlyReason
                  ? text(c.assemblyProjection.readOnlyReason)
                  : c.disabled
                    ? t('editor.sched.events.writeBlockedBackend')
                    : !canonicalComSignalPath
                      ? t('editor.comm.rxChain.missingCanonicalSignal')
                      : undefined;

  return (
    <div className="comm-subhead-actions">
      <Button
        variant="secondary"
        size="sm"
        className="comm-rx-connect-btn"
        data-testid="comm-rx-connect-to-swc"
        icon={<Link2 size={iconSize.inline - 1} aria-hidden="true" />}
        disabled={Boolean(rxConnectDisabledReason)}
        disabledReason={rxConnectDisabledReason}
        onClick={() => {
          if (!canonicalComSignalPath || rxConnectDisabledReason) return;
          ensureAssemblyLoadedForRxChain(c);
          onOpenRxSignalChain(canonicalComSignalPath, selectedSignal);
        }}
      >
        {t('editor.comm.connectToSwc')}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="comm-subhead-action"
        data-testid="comm-rx-view-port-assembly"
        icon={<ArrowRight size={iconSize.inline - 1} aria-hidden="true" />}
        onClick={() => c.focusScheduling({ tab: 'assembly' })}
      >
        {t('editor.comm.viewPortAssembly')}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="comm-subhead-action"
        data-testid="comm-rx-test-in-virtual-ecu"
        icon={<Play size={iconSize.inline - 1} aria-hidden="true" />}
        onClick={() => openCanSignalInVirtualEcu(c, frame, selectedSignal, channel)}
      >
        {t('editor.comm.testInVirtualEcu')}
      </Button>
    </div>
  );
}

export function CommRxChainAppliedBanner({
  controller: c,
  feedback,
  frame,
  channel = null,
  onDismiss,
}: {
  controller: Workbench;
  feedback: AppliedRxChainFeedback | null;
  frame: CommFrameView;
  channel?: AppliedRxChainChannel;
  onDismiss: () => void;
}) {
  const { t } = useLocale();
  if (!isAppliedRxChainFeedbackVisible(feedback, c.projection, frame, channel)) {
    return null;
  }

  const targetSignal = resolveAppliedFeedbackSignal(frame, feedback);

  return (
    <Banner
      tone="success"
      className="comm-rx-chain-applied-banner"
      data-testid="comm-rx-chain-applied-banner"
    >
      <div className="comm-rx-chain-applied-main">
        <CircleCheck size={iconSize.inline} aria-hidden="true" />
        <div className="comm-rx-chain-applied-copy">
          <span className="comm-rx-chain-applied-title">
            {t('editor.comm.rxChain.appliedBannerTitle', {
              signal: feedback.signalName,
              instance: feedback.instanceName,
            })}
          </span>
          <span className="comm-rx-chain-applied-meta" data-copy-role="detail">
            {t('editor.comm.rxChain.appliedBannerUndoSummary')}
          </span>
        </div>
      </div>
      <div className="comm-rx-chain-applied-actions">
        <Button
          variant="secondary"
          size="sm"
          data-testid="comm-rx-chain-view-topology"
          icon={<GitFork size={iconSize.inline - 1} aria-hidden="true" />}
          onClick={() =>
            c.focusScheduling({
              tab: 'assembly',
              composition: feedback.composition,
              instancePath: feedback.instancePath,
              delegation: false,
            })
          }
        >
          {t('editor.comm.rxChain.viewTopologyAction')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          data-testid="comm-rx-chain-test-virtual-ecu"
          disabled={!targetSignal}
          icon={<Play size={iconSize.inline - 1} aria-hidden="true" />}
          onClick={() => {
            if (!targetSignal) return;
            openCanSignalInVirtualEcu(c, frame, targetSignal, channel);
          }}
        >
          {t('editor.comm.testInVirtualEcu')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('action.close')}
          icon={<X size={iconSize.inline - 1} aria-hidden="true" />}
          onClick={onDismiss}
        />
      </div>
    </Banner>
  );
}
