import { composedMessage, message, ProductError } from '../../i18n';
import type {
  DiagnosticApplyResult,
  DiagnosticChange,
  DiagnosticDefaults,
  DiagnosticPreview,
  IntegrationInspection,
  ProjectProjection,
} from '../../ipc/types';
import { native } from '../../ipc/native';
import { errorText } from '../../shared/ui/forms';
import {
  activeSessionFingerprint,
  getRefreshCoordinator,
  invalidateRefreshLanes,
  isStaleSupersededError,
  reconcileProjectionSelection,
} from '../../app/refreshQueue';
import type { WorkbenchSession } from '../../app/session';

interface Dependencies {
  invalidateAfterEdit: () => void;
  acceptIntegration: (report: IntegrationInspection) => void;
}

export type DiagnosticApplyOutcome = {
  result: DiagnosticApplyResult;
  projection: ProjectProjection | null;
};

export function createDiagnosticActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { invalidateAfterEdit, acceptIntegration } = dependencies;
  const { stateRef, running, capabilitiesRef, epoch, call, patchState, field } = session;
  const setBusy = field('busy');
  const setNotice = field('notice');

  async function loadDiagnosticDefaults(): Promise<DiagnosticDefaults | null> {
    if (!native || !capabilitiesRef.current?.hasWorkspace) return null;
    try {
      return await call('diagnostic_defaults');
    } catch {
      return null;
    }
  }

  async function previewDiagnosticChange(request: DiagnosticChange): Promise<DiagnosticPreview> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    if (!stateRef.current.workspace) throw new ProductError(message('shell.reason.noProject'));
    return call('preview_diagnostic_change', { request });
  }

  async function applyDiagnosticChange(
    request: DiagnosticChange,
    options?: { revision?: string | null; label?: string },
  ): Promise<DiagnosticApplyOutcome | null> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    const before = stateRef.current;
    if (!before.workspace) throw new ProductError(message('shell.reason.noProject'));
    if (before.changes.length > 0 || before.integrationUnapplied) {
      throw new ProductError(message('controller.error.batchDraft'));
    }
    if (running.current) return null;

    const isDelete = 'delete' in request && typeof request.delete === 'string';
    const activityKey = isDelete
      ? 'activity.deleteDiagnosticItem'
      : 'activity.applyDiagnosticChange';
    running.current = true;
    const generation = epoch.current;
    patchState({
      busy: message(activityKey),
      notice: null,
      fieldErrors: {},
      rejection: null,
    });

    try {
      const result = await call('apply_diagnostic_change', {
        request,
        revision: options?.revision ?? null,
      });
      if (generation !== epoch.current) return null;

      invalidateRefreshLanes(session, ['assembly', 'gateway', 'lin', 'integration']);
      const coordinator = getRefreshCoordinator(session);
      const nextFp = activeSessionFingerprint(session);
      if (nextFp) {
        coordinator.autoInspectedFingerprint = nextFp;
      }

      invalidateAfterEdit();
      patchState({
        workspace: result.workspace,
        integrationSavePending: false,
        savePreview: null,
        generationPreview: null,
        changePreview: null,
        preparedChangeSet: null,
        applicationPreview: null,
        sourceText: null,
        integrationInspection: null,
        integrationIssues: [],
        integrationPreview: null,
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

      let projection: ProjectProjection | null = null;
      if (capabilitiesRef.current?.hasWorkspace) {
        try {
          projection = await call('project_projection');
          if (generation !== epoch.current) return null;
          patchState(reconcileProjectionSelection(stateRef.current, projection));
        } catch (error) {
          if (generation !== epoch.current) return null;
          const detail = errorText(error);
          patchState({
            projectionStatus: 'error',
            projectionError: detail,
          });
          setNotice({
            tone: 'error',
            text: composedMessage('controller.project.projectionFailed', {
              error: detail,
            }),
          });
        }
      }

      const activeDoc = stateRef.current.activeDocument;
      if (
        projection &&
        activeDoc.kind === 'source' &&
        activeDoc.sourceId &&
        projection.sources.some((src) => src.sourceId === activeDoc.sourceId)
      ) {
        try {
          const sourceText = await call('read_project_source', { sourceId: activeDoc.sourceId });
          if (generation !== epoch.current) return null;
          patchState({ sourceText, activeSourceId: activeDoc.sourceId });
        } catch (error) {
          if (generation !== epoch.current) return null;
          setNotice({
            tone: 'error',
            text: composedMessage('workflow.error.readSource', { error: errorText(error) }),
          });
        }
      }

      if (result.workspace.integrationCandidate || before.integrationInspection) {
        const inspectSeq = ++coordinator.seq.integration;
        try {
          const report = await call('inspect_integration');
          if (generation !== epoch.current || coordinator.seq.integration !== inspectSeq)
            return null;
          acceptIntegration(report);
        } catch (error) {
          if (
            !isStaleSupersededError(error) &&
            generation === epoch.current &&
            coordinator.seq.integration === inspectSeq
          ) {
            const detail = errorText(error);
            patchState({
              stages: {
                ...stateRef.current.stages,
                validate: { state: 'failed', detail },
              },
              integrationNotice: composedMessage('workflow.error.integrationRecheckRequired', {
                error: detail,
              }),
            });
          }
        }
      }

      if (!stateRef.current.notice) {
        const displayName = options?.label || result.path.split('/').at(-1) || result.path;
        setNotice({
          tone: 'success',
          text: message(
            isDelete ? 'editor.diag.crud.deletedToast' : 'editor.diag.crud.createdToast',
            {
              name: displayName,
            },
          ),
        });
      }

      return { result, projection };
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  return {
    loadDiagnosticDefaults,
    previewDiagnosticChange,
    applyDiagnosticChange,
  };
}
