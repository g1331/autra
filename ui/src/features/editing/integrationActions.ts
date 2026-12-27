import { integrationPayload } from './signalSettings';
import { useEffect, useEffectEvent } from 'react';
import { message } from '../../i18n';
import type { Text } from '../../i18n';
import { native } from '../../ipc/native';
import type { IntegrationInspection, WorkspaceView } from '../../ipc/types';
import type { RunOperation } from '../../app/operationRunner';
import type { WorkbenchSession } from '../../app/session';
import type { Stage, StageState } from '../delivery/stages';
import { stageDefaults } from '../delivery/stages';
import { errorText } from '../../shared/ui/forms';
import { applicationPeriodDraft, applicationPeriodMs } from './applicationPeriod';
import { formatHexIdentifier } from '../views/bitLayout';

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

  function acceptIntegration(report: IntegrationInspection) {
    const currentStages = stateRef.current.stages;
    const hostApplicability = report.hostVerification ?? null;
    let stagesPatch: { stages: typeof currentStages } | Record<string, never> = {};
    if (
      stateRef.current.deliveryMode !== 'config-only' &&
      hostApplicability &&
      !hostApplicability.applicable
    ) {
      stagesPatch = {
        stages: {
          ...currentStages,
          virtual: {
            state: 'not_applicable',
            detail: hostApplicability.summary,
          },
        },
      };
    } else if (hostApplicability?.applicable && currentStages.virtual.state === 'not_applicable') {
      stagesPatch = {
        stages: {
          ...currentStages,
          virtual: stageDefaults.virtual,
        },
      };
    }
    patchState({
      ...stagesPatch,
      integrationInspection: report,
      integrationIssues: report.diagnostics,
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
    });
  }

  function restoreIntegrationDraft() {
    if (state.integrationInspection) acceptIntegration(state.integrationInspection);
  }

  function runInspectIntegration(recordLog: boolean) {
    void run(
      { kind: 'action', label: message('activity.validate') },
      () => call('inspect_integration'),
      (report) => {
        acceptIntegration(report);
        const validationDetail = report.description
          ? message('workflow.stage.integrationValidated')
          : message('workflow.stage.blockingErrors', { count: report.diagnostics.length });
        if (recordLog || !report.description) {
          field('operationLog')((logs) => [
            ...logs,
            {
              command: 'inspect_integration',
              outcome: report.description ? 'done' : 'failed',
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
        // Standard inputs are validated by this inspection; every surface reads this stage.
        markStage('validate', report.description ? 'done' : 'failed', validationDetail);
      },
    );
  }

  function inspectIntegration() {
    runInspectIntegration(true);
  }

  function inspectIntegrationAuto() {
    runInspectIntegration(false);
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
          patchState({ integrationSavePending: true });
          invalidateAfterEdit();
          acceptIntegration(report);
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

export function useInspectIntegration(
  { state, running }: WorkbenchSession,
  inspectIntegration: () => void,
) {
  const { workspace } = state;
  const inspectCurrentIntegration = useEffectEvent(() => inspectIntegration());
  useEffect(() => {
    if (
      !native ||
      !workspace ||
      state.integrationInspection ||
      state.integrationIssues.length ||
      !state.capabilities
    )
      return;
    if (!workspace.integrationCandidate && state.activeDocument.kind !== 'integration') return;
    if (!running.current) inspectCurrentIntegration();
  }, [
    workspace,
    state.activeDocument.kind,
    state.integrationInspection,
    state.integrationIssues.length,
    state.capabilities,
    running,
  ]);
}
