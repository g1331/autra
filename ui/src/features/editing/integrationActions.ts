import { integrationPayload } from './signalSettings';
import { useEffect, useEffectEvent } from 'react';
import { composedMessage, message } from '../../i18n';
import type { Text } from '../../i18n';
import { native } from '../../ipc/native';
import type { IntegrationInspection, WorkspaceView } from '../../ipc/types';
import type { RunOperation } from '../../app/operationRunner';
import {
  activeSessionFingerprint,
  getRefreshCoordinator,
  invalidateRefreshLanes,
  isLaneInFlightForCurrent,
  isStaleSupersededError,
  runLaneRefresh,
} from '../../app/refreshQueue';
import type { WorkbenchSession } from '../../app/session';
import type { Stage, StageState } from '../delivery/stages';
import { stageDefaults } from '../delivery/stages';
import { errorText, headline } from '../../shared/ui/forms';
import { applicationPeriodDraft, applicationPeriodMs } from './applicationPeriod';
import { formatHexIdentifier } from '../views/bitLayout';

export interface AcceptIntegrationOptions {
  /**
   * When true (explicit draft commit such as `applyIntegration` / `applyDrafts`), also resets
   * `integrationPreview` and integration draft fields from the accepted report.
   * Defaults to false so background validation writes never clear open save previews or drafts.
   */
  resetInteractiveState?: boolean;
}

interface Dependencies {
  run: RunOperation;
  markStage: (key: Stage, state: StageState, detail: Text) => void;
  acceptView: (view: WorkspaceView) => void;
  invalidateAfterEdit: () => void;
}

export function createIntegrationActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { state, stateRef, patchState, call, field, epoch } = session;
  const { run, markStage, acceptView, invalidateAfterEdit } = dependencies;
  const setNotice = field('notice');
  const setIntegrationNotice = field('integrationNotice');

  function integrationDraftPatch(report: IntegrationInspection) {
    return {
      integrationPreview: null,
      integrationUnapplied: false,
      connectionDrafts: [],
      variantSelection: null,
      signalDrafts: {},
      integrationIds: report.description
        ? Object.fromEntries(
            report.description.signals.map((signal) => [
              signal.port,
              formatHexIdentifier(signal.canId, signal.extended ? 8 : 3),
            ]),
          )
        : {},
      integrationPeriod: applicationPeriodDraft(report.description),
      integrationProcessing: false,
    };
  }

  function syncIntegrationDraftFields(report: IntegrationInspection) {
    patchState(integrationDraftPatch(report));
  }

  function acceptIntegration(report: IntegrationInspection, options?: AcceptIntegrationOptions) {
    const coordinator = getRefreshCoordinator(session);
    const currentFp = activeSessionFingerprint(session);
    if (currentFp) {
      coordinator.autoInspectedFingerprint = currentFp;
    }
    const current = stateRef.current;
    const currentStages = current.stages;
    const hostApplicability = report.hostVerification ?? null;
    const validationDetail = report.description
      ? message('workflow.stage.integrationValidated')
      : message('workflow.stage.blockingErrors', { count: report.diagnostics.length });
    const nextStages: typeof currentStages = {
      ...currentStages,
      validate: {
        state: report.description ? 'done' : 'failed',
        detail: validationDetail,
      },
    };
    if (
      current.deliveryMode !== 'config-only' &&
      hostApplicability &&
      !hostApplicability.applicable
    ) {
      nextStages.virtual = {
        state: 'not_applicable',
        detail: hostApplicability.summary,
      };
    } else if (hostApplicability?.applicable && currentStages.virtual.state === 'not_applicable') {
      nextStages.virtual = stageDefaults.virtual;
    }
    if (!options?.resetInteractiveState) {
      const hasInteractiveDraft =
        current.integrationUnapplied ||
        current.connectionDrafts.length > 0 ||
        current.variantSelection !== null ||
        Object.keys(current.signalDrafts).length > 0;
      patchState({
        stages: nextStages,
        integrationInspection: report,
        integrationIssues: report.diagnostics,
        ...(!hasInteractiveDraft
          ? {
              integrationIds: report.description
                ? Object.fromEntries(
                    report.description.signals.map((signal) => [
                      signal.port,
                      formatHexIdentifier(signal.canId, signal.extended ? 8 : 3),
                    ]),
                  )
                : {},
              integrationPeriod: applicationPeriodDraft(report.description),
            }
          : {}),
      });
      return;
    }
    patchState({
      stages: nextStages,
      integrationInspection: report,
      integrationIssues: report.diagnostics,
      ...integrationDraftPatch(report),
    });
  }

  function restoreIntegrationDraft() {
    if (stateRef.current.integrationInspection) {
      syncIntegrationDraftFields(stateRef.current.integrationInspection);
    }
  }

  function inspectIntegration() {
    const coordinator = getRefreshCoordinator(session);
    const requestFp = activeSessionFingerprint(session);
    invalidateRefreshLanes(session, ['integration']);
    if (requestFp) {
      coordinator.autoInspectedFingerprint = requestFp;
    }
    const seq = ++coordinator.seq.integration;
    const generation = epoch.current;
    void run(
      { kind: 'action', label: message('activity.validate') },
      () => call('inspect_integration'),
      (report) => {
        if (generation !== epoch.current || coordinator.seq.integration !== seq) return;
        acceptIntegration(report);
        const validationDetail = report.description
          ? message('workflow.stage.integrationValidated')
          : message('workflow.stage.blockingErrors', { count: report.diagnostics.length });
        field('operationLog')((logs) => [
          ...logs,
          {
            command: 'inspect_integration',
            outcome: report.description ? 'done' : 'failed',
            detail: validationDetail,
          },
        ]);
        setIntegrationNotice(
          message(
            report.description
              ? 'controller.integration.validated'
              : 'controller.integration.failed',
          ),
        );
      },
      'validate',
    );
  }

  function inspectIntegrationAuto() {
    if (!native || !session.capabilitiesRef.current?.hasWorkspace || !stateRef.current.workspace) {
      return;
    }
    const coordinator = getRefreshCoordinator(session);
    const label = message('activity.validate');
    void runLaneRefresh(
      session,
      'integration',
      async (ctx) => {
        if (ctx.fingerprint) {
          coordinator.autoInspectedFingerprint = ctx.fingerprint;
        }
        markStage(
          'validate',
          'running',
          composedMessage('controller.operation.running', { label }),
        );
        try {
          const report = await call('inspect_integration');
          if (!ctx.isCurrent()) return null;
          acceptIntegration(report);
          const validationDetail = report.description
            ? message('workflow.stage.integrationValidated')
            : message('workflow.stage.blockingErrors', { count: report.diagnostics.length });
          if (!report.description) {
            field('operationLog')((logs) => [
              ...logs,
              {
                command: 'inspect_integration',
                outcome: 'failed',
                detail: validationDetail,
              },
            ]);
          }
          setIntegrationNotice(
            message(
              report.description
                ? 'controller.integration.validated'
                : 'controller.integration.failed',
            ),
          );
          return report;
        } catch (error) {
          if (isStaleSupersededError(error) || !ctx.isCurrent()) return null;
          const detail = errorText(error);
          markStage('validate', 'failed', detail);
          setIntegrationNotice(
            composedMessage('workflow.error.integrationRecheckRequired', { error: detail }),
          );
          setNotice({
            tone: 'error',
            text: composedMessage('controller.operation.failed', {
              label,
              error: headline(error),
            }),
            detail,
          });
          return null;
        }
      },
      { force: false },
    );
  }

  function applyIntegration() {
    if (
      !state.variantSelection &&
      applicationPeriodMs(state.integrationInspection?.description) === null
    ) {
      setIntegrationNotice(message('shell.integration.parametersUnavailable'));
      return;
    }
    try {
      const changes = integrationPayload(state);
      void run(
        { kind: 'integrationEdit', label: message('activity.apply') },
        async () => {
          const generation = epoch.current;
          const report = await call('edit_integration', {
            changes,
          });
          if (generation !== epoch.current) return;
          invalidateRefreshLanes(session, ['assembly', 'gateway', 'lin', 'integration']);
          patchState({
            integrationSavePending: true,
            assemblyProjection: null,
            assemblyProjectionStatus: 'idle',
            assemblyProjectionError: null,
            assemblyProjectionFingerprint: null,
            gatewayProjection: null,
            gatewayProjectionStatus: 'idle',
            gatewayProjectionError: null,
            gatewayProjectionFingerprint: null,
            linProjection: null,
            linProjectionStatus: 'idle',
            linProjectionError: null,
            linProjectionFingerprint: null,
          });
          invalidateAfterEdit();
          acceptIntegration(report, { resetInteractiveState: true });
          setIntegrationNotice(message('controller.integration.modified'));
          return call('workspace_view');
        },
        (view) => {
          if (!view) return;
          acceptView(view);
          patchState({ integrationSavePending: false });
        },
      );
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    }
  }

  async function previewVariantSelection(
    show: (rows: import('../../ipc/bindings').VariantDifference[]) => void,
  ) {
    const selection = state.variantSelection;
    if (selection)
      await run(
        { kind: 'action', label: message('activity.compareVariants') },
        () => call('preview_variant_selection', { selection }),
        show,
      );
  }

  return {
    previewVariantSelection,
    acceptIntegration,
    inspectIntegration,
    inspectIntegrationAuto,
    applyIntegration,
    restoreIntegrationDraft,
  };
}

export function useInspectIntegration(session: WorkbenchSession, inspectIntegration: () => void) {
  const { state, running } = session;
  const { workspace } = state;
  const inspectCurrentIntegration = useEffectEvent(() => inspectIntegration());
  const currentFp = state.capabilities?.fingerprint ?? state.projection?.inputFingerprint ?? null;
  const projectionFp = state.projection?.inputFingerprint ?? null;
  useEffect(() => {
    if (
      !native ||
      !workspace ||
      state.integrationInspection ||
      state.integrationIssues.length ||
      !state.capabilities?.hasWorkspace
    )
      return;
    if (!workspace.integrationCandidate && state.activeDocument.kind !== 'integration') return;
    if (state.projectionStatus === 'loading' || state.projectionStatus === 'error') return;
    if (
      state.capabilities.fingerprint &&
      projectionFp &&
      projectionFp !== state.capabilities.fingerprint
    )
      return;
    const coordinator = getRefreshCoordinator(session);
    if (currentFp && coordinator.autoInspectedFingerprint === currentFp) return;
    if (isLaneInFlightForCurrent(session, 'integration', currentFp)) return;
    if (!running.current) inspectCurrentIntegration();
  }, [
    session,
    workspace,
    state.activeDocument.kind,
    state.integrationInspection,
    state.integrationIssues.length,
    state.capabilities,
    state.projectionStatus,
    projectionFp,
    currentFp,
    running,
  ]);
}
