import { useEffect, useEffectEvent } from 'react';
import { composedMessage, message, ProductError } from '../../i18n';
import type {
  GatewayApplyResult,
  GatewayChange,
  GatewayPreview,
  GatewayProjection,
  IntegrationInspection,
  ProjectProjection,
} from '../../ipc/types';
import { native } from '../../ipc/native';
import { errorText } from '../../shared/ui/forms';
import type { WorkbenchSession } from '../../app/session';

interface Dependencies {
  invalidateAfterEdit: () => void;
  acceptIntegration: (report: IntegrationInspection) => void;
}

export type GatewayApplyOutcome = {
  result: GatewayApplyResult;
  projection: ProjectProjection | null;
  gatewayProjection: GatewayProjection | null;
  refreshFailed: boolean;
};

export function createGatewayActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { invalidateAfterEdit, acceptIntegration } = dependencies;
  const { stateRef, running, capabilitiesRef, epoch, call, patchState, field } = session;
  const setBusy = field('busy');
  const setNotice = field('notice');

  async function loadGatewayProjection(): Promise<GatewayProjection | null> {
    if (!native || !capabilitiesRef.current?.hasWorkspace || !stateRef.current.workspace) {
      return null;
    }
    const generation = epoch.current;
    const expectedFingerprint = stateRef.current.projection?.inputFingerprint ?? null;
    try {
      const projection = await call('gateway_projection');
      if (generation !== epoch.current) return null;
      const latestFingerprint = stateRef.current.projection?.inputFingerprint ?? null;
      if (expectedFingerprint && latestFingerprint && expectedFingerprint !== latestFingerprint) {
        return null;
      }
      patchState({ gatewayProjection: projection });
      return projection;
    } catch {
      return null;
    }
  }

  async function previewGatewayChange(request: GatewayChange): Promise<GatewayPreview> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    if (!stateRef.current.workspace) throw new ProductError(message('shell.reason.noProject'));
    return call('preview_gateway_change', { request });
  }

  async function applyGatewayChange(
    request: GatewayChange,
    options?: { revision?: string | null; label?: string },
  ): Promise<GatewayApplyOutcome | null> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    const before = stateRef.current;
    if (!before.workspace) throw new ProductError(message('shell.reason.noProject'));
    if (before.changes.length > 0 || before.integrationUnapplied) {
      throw new ProductError(message('controller.error.batchDraft'));
    }
    if (running.current) return null;

    const isDelete = 'deletePduR' in request || 'deleteComGw' in request;
    const activityKey = isDelete ? 'activity.deleteGatewayItem' : 'activity.applyGatewayChange';
    running.current = true;
    const generation = epoch.current;
    patchState({
      busy: message(activityKey),
      notice: null,
      fieldErrors: {},
      rejection: null,
    });

    try {
      const result = await call('apply_gateway_change', {
        request,
        revision: options?.revision ?? null,
      });
      if (generation !== epoch.current) return null;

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
        gatewayProjection: null,
      });

      let projection: ProjectProjection | null = null;
      let gatewayProjection: GatewayProjection | null = null;
      let refreshFailed = false;

      if (capabilitiesRef.current?.hasWorkspace) {
        try {
          projection = await call('project_projection');
          if (generation !== epoch.current) return null;
          const current = stateRef.current;
          const objectIds = new Set(projection.objects.map((object) => object.objectId));
          const fieldIds = new Set(projection.fields.map((item) => item.fieldId));
          const sourceIds = new Set(projection.sources.map((item) => item.sourceId));
          const activeObjectId =
            current.activeObjectId && objectIds.has(current.activeObjectId)
              ? current.activeObjectId
              : null;
          const activeFieldId =
            current.activeFieldId && fieldIds.has(current.activeFieldId)
              ? current.activeFieldId
              : null;
          const activeSourceId =
            current.activeSourceId && sourceIds.has(current.activeSourceId)
              ? current.activeSourceId
              : null;
          const objectSelection = current.objectSelection.filter((id) => objectIds.has(id));
          if (activeObjectId && !objectSelection.includes(activeObjectId)) {
            objectSelection.push(activeObjectId);
          }
          patchState({
            projection,
            memberProjectPath: projection.projectPath,
            activeObjectId,
            activeFieldId,
            activeSourceId,
            objectSelection,
          });
        } catch (error) {
          if (generation !== epoch.current) return null;
          refreshFailed = true;
          setNotice({
            tone: 'warning',
            text: composedMessage('editor.comm.gw.appliedReloadNeeded', {
              error: errorText(error),
            }),
          });
        }

        try {
          gatewayProjection = await call('gateway_projection');
          if (generation !== epoch.current) return null;
          patchState({ gatewayProjection });
        } catch {
          if (generation !== epoch.current) return null;
          refreshFailed = true;
          setNotice({
            tone: 'warning',
            text: message('editor.comm.gw.appliedReloadNeeded'),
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
        } catch {
          // Non-fatal for gateway view; user can re-open source file if needed.
        }
      }

      if (result.workspace.integrationCandidate || before.integrationInspection) {
        try {
          const report = await call('inspect_integration');
          if (generation !== epoch.current) return null;
          acceptIntegration(report);
        } catch {
          // Expected when ComGwMapping is present (COM_GW_UNSUPPORTED); keep applied ARXML state intact.
        }
      }

      if (!refreshFailed && !stateRef.current.notice) {
        const displayName = options?.label || result.path.split('/').at(-1) || result.path;
        setNotice({
          tone: 'success',
          text: message(isDelete ? 'editor.comm.gw.deletedToast' : 'editor.comm.gw.createdToast', {
            name: displayName,
          }),
        });
      }

      return { result, projection, gatewayProjection, refreshFailed };
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  return {
    loadGatewayProjection,
    previewGatewayChange,
    applyGatewayChange,
  };
}

export function useSyncGatewayProjection(
  { state, patchState }: WorkbenchSession,
  loadGatewayProjection: () => Promise<GatewayProjection | null>,
) {
  const fingerprint = state.projection?.inputFingerprint ?? null;
  const hasWorkspace = Boolean(state.workspace);
  const hasCapabilities = Boolean(state.capabilities?.hasWorkspace);
  const onCommunication = state.activeDocument.kind === 'communication';
  const triggerLoad = useEffectEvent(() => {
    void loadGatewayProjection();
  });
  const clearProjection = useEffectEvent(() => {
    if (state.gatewayProjection !== null) {
      patchState({ gatewayProjection: null });
    }
  });

  useEffect(() => {
    if (!native || !hasWorkspace || !hasCapabilities || !fingerprint) {
      if (!hasWorkspace) clearProjection();
      return;
    }
    if (!onCommunication) return;
    triggerLoad();
  }, [hasWorkspace, hasCapabilities, fingerprint, onCommunication]);
}
