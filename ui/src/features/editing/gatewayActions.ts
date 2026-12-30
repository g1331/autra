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
import {
  activeSessionFingerprint,
  ensureMainProjectionSynced,
  getRefreshCoordinator,
  invalidateRefreshLanes,
  isLaneInFlightForCurrent,
  isMainProjectionMismatched,
  isStaleSupersededError,
  isStrictlyOlderFingerprint,
  runLaneRefresh,
  syncPendingIntegrationValidation,
} from '../../app/refreshQueue';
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

  async function loadGatewayProjection(options?: {
    force?: boolean;
  }): Promise<GatewayProjection | null> {
    if (!native || !capabilitiesRef.current?.hasWorkspace || !stateRef.current.workspace) {
      return null;
    }
    const generation = epoch.current;
    const coordinator = getRefreshCoordinator(session);
    const hadMainSyncIssue =
      stateRef.current.projectionStatus === 'error' || isMainProjectionMismatched(session);
    let pendingIntegrationSync: Promise<IntegrationInspection | null> | null = null;
    if (options?.force && hadMainSyncIssue) {
      coordinator.resyncingMain.add('gateway');
      patchState({ gatewayProjectionStatus: 'loading', gatewayProjectionError: null });
      let sync;
      try {
        sync = await ensureMainProjectionSynced(session, { force: true });
      } catch (error) {
        coordinator.resyncingMain.delete('gateway');
        throw error;
      }
      if (generation !== epoch.current || sync.status === 'superseded') {
        coordinator.resyncingMain.delete('gateway');
        return null;
      }
      if (sync.status === 'error') {
        coordinator.resyncingMain.delete('gateway');
        patchState({
          gatewayProjection: null,
          gatewayProjectionStatus: 'error',
          gatewayProjectionError: sync.error,
          gatewayProjectionFingerprint: activeSessionFingerprint(session),
        });
        return null;
      }
      // Once main projection has caught up to R+1, independently trigger R+1 validation
      // without gating on whether gateway_projection succeeds in this same retry (P2-2 / F4).
      pendingIntegrationSync = syncPendingIntegrationValidation(session, acceptIntegration);
    }
    const loadedPromise = runLaneRefresh(
      session,
      'gateway',
      async (ctx) => {
        patchState({ gatewayProjectionStatus: 'loading', gatewayProjectionError: null });
        try {
          const projection = await call('gateway_projection');
          if (!ctx.isCurrent()) return null;
          patchState({
            gatewayProjection: projection,
            gatewayProjectionStatus: 'ready',
            gatewayProjectionError: null,
            gatewayProjectionFingerprint: ctx.fingerprint,
          });
          return projection;
        } catch (error) {
          if (isStaleSupersededError(error) || !ctx.isCurrent()) return null;
          patchState({
            gatewayProjection: null,
            gatewayProjectionStatus: 'error',
            gatewayProjectionError: errorText(error),
            gatewayProjectionFingerprint: ctx.fingerprint,
          });
          return null;
        }
      },
      { force: options?.force },
    );
    coordinator.resyncingMain.delete('gateway');
    const loaded = await loadedPromise;
    if (pendingIntegrationSync) {
      await pendingIntegrationSync;
    } else if (options?.force && generation === epoch.current) {
      await syncPendingIntegrationValidation(session, acceptIntegration);
    }
    return loaded;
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

      invalidateRefreshLanes(session, ['projection', 'assembly', 'gateway', 'lin', 'integration']);
      const coordinator = getRefreshCoordinator(session);
      const nextFp = activeSessionFingerprint(session);

      invalidateAfterEdit();
      patchState({
        workspace: result.workspace,
        projectionStatus: 'loading',
        projectionError: null,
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
        gatewayProjectionStatus: 'loading',
        gatewayProjectionError: null,
        gatewayProjectionFingerprint: null,
        assemblyProjection: null,
        assemblyProjectionStatus: 'idle',
        assemblyProjectionError: null,
        assemblyProjectionFingerprint: null,
        linProjection: null,
        linProjectionStatus: 'idle',
        linProjectionError: null,
        linProjectionFingerprint: null,
      });

      let projection: ProjectProjection | null = null;
      let gatewayProjection: GatewayProjection | null = null;
      let refreshFailed = false;
      let mainProjectionFailed = false;

      if (capabilitiesRef.current?.hasWorkspace) {
        const syncOutcome = await ensureMainProjectionSynced(session, { force: true });
        if (generation !== epoch.current) return null;
        if (syncOutcome.status === 'ok') {
          projection = syncOutcome.projection;
        } else if (syncOutcome.status === 'error') {
          const detail = syncOutcome.error;
          refreshFailed = true;
          mainProjectionFailed = true;
          patchState({
            projectionStatus: 'error',
            projectionError: detail,
            gatewayProjection: null,
            gatewayProjectionStatus: 'error',
            gatewayProjectionError: detail,
            gatewayProjectionFingerprint: nextFp,
          });
          setNotice({
            tone: 'warning',
            text: composedMessage('editor.comm.gw.appliedReloadNeeded', {
              error: detail,
            }),
          });
        } else {
          return null;
        }

        if (!mainProjectionFailed) {
          gatewayProjection = await runLaneRefresh(
            session,
            'gateway',
            async (ctx) => {
              patchState({ gatewayProjectionStatus: 'loading', gatewayProjectionError: null });
              try {
                const nextGateway = await call('gateway_projection');
                if (!ctx.isCurrent()) return null;
                patchState({
                  gatewayProjection: nextGateway,
                  gatewayProjectionStatus: 'ready',
                  gatewayProjectionError: null,
                  gatewayProjectionFingerprint: ctx.fingerprint,
                });
                return nextGateway;
              } catch (error) {
                if (isStaleSupersededError(error) || !ctx.isCurrent()) return null;
                refreshFailed = true;
                patchState({
                  gatewayProjection: null,
                  gatewayProjectionStatus: 'error',
                  gatewayProjectionError: errorText(error),
                  gatewayProjectionFingerprint: ctx.fingerprint,
                });
                setNotice({
                  tone: 'warning',
                  text: composedMessage('editor.comm.gw.appliedReloadNeeded', {
                    error: errorText(error),
                  }),
                });
                return null;
              }
            },
            { force: false },
          );
          if (generation !== epoch.current) return null;
          if (!gatewayProjection && stateRef.current.gatewayProjectionStatus === 'error') {
            refreshFailed = true;
          }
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

      if (
        !mainProjectionFailed &&
        (result.workspace.integrationCandidate || before.integrationInspection)
      ) {
        const inspectFp = activeSessionFingerprint(session);
        if (inspectFp) {
          coordinator.autoInspectedFingerprint = inspectFp;
        }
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
  session: WorkbenchSession,
  loadGatewayProjection: (options?: { force?: boolean }) => Promise<GatewayProjection | null>,
) {
  const { state, patchState } = session;
  const fingerprint = state.projection?.inputFingerprint ?? null;
  const capabilitiesFingerprint = state.capabilities?.fingerprint ?? null;
  const projectionStatus = state.projectionStatus;
  const hasWorkspace = Boolean(state.workspace);
  const hasCapabilities = Boolean(state.capabilities?.hasWorkspace);
  const onCommunication = state.activeDocument.kind === 'communication';
  const loadedFingerprint = state.gatewayProjectionFingerprint;
  const loadStatus = state.gatewayProjectionStatus;
  const triggerLoad = useEffectEvent(() => {
    void loadGatewayProjection();
  });
  const clearProjection = useEffectEvent(() => {
    if (
      state.gatewayProjection !== null ||
      state.gatewayProjectionStatus !== 'idle' ||
      state.gatewayProjectionError !== null ||
      state.gatewayProjectionFingerprint !== null
    ) {
      patchState({
        gatewayProjection: null,
        gatewayProjectionStatus: 'idle',
        gatewayProjectionError: null,
        gatewayProjectionFingerprint: null,
      });
    }
  });

  useEffect(() => {
    if (!native || !hasWorkspace || !hasCapabilities || !fingerprint) {
      if (!hasWorkspace) clearProjection();
      return;
    }
    if (projectionStatus === 'loading' || projectionStatus === 'error') return;
    if (
      capabilitiesFingerprint &&
      fingerprint !== capabilitiesFingerprint &&
      !isStrictlyOlderFingerprint(capabilitiesFingerprint, fingerprint)
    )
      return;
    if (!onCommunication) return;
    const coordinator = getRefreshCoordinator(session);
    if (
      coordinator.resyncingMain.has('gateway') ||
      isLaneInFlightForCurrent(session, 'gateway', fingerprint)
    ) {
      return;
    }
    if (loadedFingerprint === fingerprint && (loadStatus === 'ready' || loadStatus === 'error')) {
      return;
    }
    triggerLoad();
  }, [
    session,
    hasWorkspace,
    hasCapabilities,
    fingerprint,
    capabilitiesFingerprint,
    projectionStatus,
    onCommunication,
    loadedFingerprint,
    loadStatus,
  ]);
}
