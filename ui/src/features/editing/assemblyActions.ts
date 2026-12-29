import { useEffect, useEffectEvent } from 'react';
import { composedMessage, message, ProductError } from '../../i18n';
import type {
  AssemblyApplyResult,
  AssemblyCandidate,
  AssemblyChange,
  AssemblyPreview,
  AssemblyProjection,
  ConnectionQuery,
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
  isMainProjectionMismatched,
  isStaleSupersededError,
  isStrictlyOlderFingerprint,
  reconcileProjectionSelection,
  runLaneRefresh,
} from '../../app/refreshQueue';
import type { WorkbenchSession } from '../../app/session';

interface Dependencies {
  invalidateAfterEdit: () => void;
  acceptIntegration: (report: IntegrationInspection) => void;
}

export type AssemblyApplyOutcome = {
  result: AssemblyApplyResult;
  projection: ProjectProjection | null;
  assemblyProjection: AssemblyProjection | null;
  refreshFailed: boolean;
};

export function createAssemblyActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { invalidateAfterEdit, acceptIntegration } = dependencies;
  const { stateRef, running, capabilitiesRef, epoch, call, patchState, field } = session;
  const setBusy = field('busy');
  const setNotice = field('notice');

  async function loadAssemblyProjection(options?: {
    force?: boolean;
  }): Promise<AssemblyProjection | null> {
    if (!native || !capabilitiesRef.current?.hasWorkspace || !stateRef.current.workspace) {
      return null;
    }
    const generation = epoch.current;
    const hadMainSyncIssue =
      stateRef.current.projectionStatus === 'error' || isMainProjectionMismatched(session);
    if (options?.force && hadMainSyncIssue) {
      patchState({ assemblyProjectionStatus: 'loading', assemblyProjectionError: null });
      const sync = await ensureMainProjectionSynced(session, { force: true });
      if (generation !== epoch.current) return null;
      if (sync.status === 'superseded') return null;
      if (sync.status === 'error') {
        patchState({
          assemblyProjection: null,
          assemblyProjectionStatus: 'error',
          assemblyProjectionError: sync.error,
          assemblyProjectionFingerprint: activeSessionFingerprint(session),
        });
        return null;
      }
    }
    const loaded = await runLaneRefresh(
      session,
      'assembly',
      async (ctx) => {
        patchState({ assemblyProjectionStatus: 'loading', assemblyProjectionError: null });
        try {
          const projection = await call('assembly_projection');
          if (!ctx.isCurrent()) return null;
          if (
            !projection ||
            typeof projection !== 'object' ||
            !Array.isArray(projection.compositions)
          ) {
            const keepExisting =
              stateRef.current.assemblyProjection !== null &&
              stateRef.current.assemblyProjectionFingerprint !== null &&
              stateRef.current.assemblyProjectionFingerprint === ctx.fingerprint;
            patchState({
              ...(keepExisting ? {} : { assemblyProjection: null }),
              assemblyProjectionStatus: 'error',
              assemblyProjectionError: message('editor.sched.assembly.invalidPayload'),
              assemblyProjectionFingerprint: ctx.fingerprint,
            });
            return null;
          }
          patchState({
            assemblyProjection: projection,
            assemblyProjectionStatus: 'ready',
            assemblyProjectionError: null,
            assemblyProjectionFingerprint: ctx.fingerprint,
          });
          return projection;
        } catch (error) {
          if (isStaleSupersededError(error) || !ctx.isCurrent()) return null;
          const keepExisting =
            stateRef.current.assemblyProjection !== null &&
            stateRef.current.assemblyProjectionFingerprint !== null &&
            stateRef.current.assemblyProjectionFingerprint === ctx.fingerprint;
          patchState({
            ...(keepExisting ? {} : { assemblyProjection: null }),
            assemblyProjectionStatus: 'error',
            assemblyProjectionError: errorText(error),
            assemblyProjectionFingerprint: ctx.fingerprint,
          });
          return null;
        }
      },
      { force: options?.force },
    );
    if (
      options?.force &&
      hadMainSyncIssue &&
      loaded &&
      generation === epoch.current &&
      stateRef.current.workspace?.integrationCandidate &&
      !stateRef.current.integrationInspection
    ) {
      const coordinator = getRefreshCoordinator(session);
      const inspectSeq = ++coordinator.seq.integration;
      try {
        const report = await call('inspect_integration');
        if (generation === epoch.current && coordinator.seq.integration === inspectSeq) {
          acceptIntegration(report);
        }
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
    return loaded;
  }

  async function loadAssemblyCandidates(query: ConnectionQuery): Promise<AssemblyCandidate[]> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    if (!stateRef.current.workspace) throw new ProductError(message('shell.reason.noProject'));
    return call('assembly_candidates', { query });
  }

  async function previewAssemblyChange(request: AssemblyChange): Promise<AssemblyPreview> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    if (!stateRef.current.workspace) throw new ProductError(message('shell.reason.noProject'));
    return call('preview_assembly_change', { request });
  }

  async function applyAssemblyChange(
    request: AssemblyChange,
    options?: { revision?: string | null; label?: string },
  ): Promise<AssemblyApplyOutcome | null> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    const before = stateRef.current;
    if (!before.workspace) throw new ProductError(message('shell.reason.noProject'));
    if (before.changes.length > 0 || before.integrationUnapplied) {
      throw new ProductError(message('controller.error.batchDraft'));
    }
    if (running.current) return null;

    const isDelete = 'deleteInstance' in request || 'disconnect' in request || 'unbind' in request;
    const activityKey = isDelete ? 'activity.deleteAssemblyItem' : 'activity.applyAssemblyChange';
    running.current = true;
    const generation = epoch.current;
    patchState({
      busy: message(activityKey),
      notice: null,
      fieldErrors: {},
      rejection: null,
    });

    try {
      const result = await call('apply_assembly_change', {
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
        assemblyProjectionStatus: 'loading',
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
      let assemblyProjection: AssemblyProjection | null = null;
      let refreshFailed = false;
      let mainProjectionFailed = false;

      if (capabilitiesRef.current?.hasWorkspace) {
        try {
          projection = await call('project_projection');
          if (generation !== epoch.current) return null;
          patchState(reconcileProjectionSelection(stateRef.current, projection));
        } catch (error) {
          if (generation !== epoch.current) return null;
          const detail = errorText(error);
          refreshFailed = true;
          mainProjectionFailed = true;
          patchState({
            projectionStatus: 'error',
            projectionError: detail,
            assemblyProjection: null,
            assemblyProjectionStatus: 'error',
            assemblyProjectionError: detail,
            assemblyProjectionFingerprint: nextFp,
          });
          setNotice({
            tone: 'warning',
            text: composedMessage('editor.sched.assembly.appliedReloadNeeded', {
              error: detail,
            }),
          });
        }

        if (!mainProjectionFailed) {
          assemblyProjection = await runLaneRefresh(
            session,
            'assembly',
            async (ctx) => {
              patchState({ assemblyProjectionStatus: 'loading', assemblyProjectionError: null });
              try {
                const nextAssembly = await call('assembly_projection');
                if (!ctx.isCurrent()) return null;
                if (
                  !nextAssembly ||
                  typeof nextAssembly !== 'object' ||
                  !Array.isArray(nextAssembly.compositions)
                ) {
                  refreshFailed = true;
                  patchState({
                    assemblyProjection: null,
                    assemblyProjectionStatus: 'error',
                    assemblyProjectionError: message('editor.sched.assembly.invalidPayload'),
                    assemblyProjectionFingerprint: ctx.fingerprint,
                  });
                  return null;
                }
                patchState({
                  assemblyProjection: nextAssembly,
                  assemblyProjectionStatus: 'ready',
                  assemblyProjectionError: null,
                  assemblyProjectionFingerprint: ctx.fingerprint,
                });
                return nextAssembly;
              } catch (error) {
                if (isStaleSupersededError(error) || !ctx.isCurrent()) return null;
                refreshFailed = true;
                patchState({
                  assemblyProjection: null,
                  assemblyProjectionStatus: 'error',
                  assemblyProjectionError: errorText(error),
                  assemblyProjectionFingerprint: ctx.fingerprint,
                });
                setNotice({
                  tone: 'warning',
                  text: composedMessage('editor.sched.assembly.appliedReloadNeeded', {
                    error: errorText(error),
                  }),
                });
                return null;
              }
            },
            { force: false },
          );
          if (generation !== epoch.current) return null;
          if (!assemblyProjection && stateRef.current.assemblyProjectionStatus === 'error') {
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
          // Non-fatal; user can re-open source file if needed.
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

      if (!refreshFailed && !stateRef.current.notice) {
        const displayName = options?.label || result.path.split('/').at(-1) || result.path;
        setNotice({
          tone: 'success',
          text: message(
            isDelete ? 'editor.sched.assembly.removedToast' : 'editor.sched.assembly.appliedToast',
            { name: displayName },
          ),
        });
      }

      return { result, projection, assemblyProjection, refreshFailed };
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  return {
    loadAssemblyProjection,
    loadAssemblyCandidates,
    previewAssemblyChange,
    applyAssemblyChange,
  };
}

export function useSyncAssemblyProjection(
  { state, patchState }: WorkbenchSession,
  loadAssemblyProjection: (options?: { force?: boolean }) => Promise<AssemblyProjection | null>,
) {
  const fingerprint = state.projection?.inputFingerprint ?? null;
  const capabilitiesFingerprint = state.capabilities?.fingerprint ?? null;
  const projectionStatus = state.projectionStatus;
  const hasWorkspace = Boolean(state.workspace);
  const hasCapabilities = Boolean(state.capabilities?.hasWorkspace);
  const needsAssembly =
    state.activeDocument.kind === 'scheduling' ||
    state.activeDocument.kind === 'architecture' ||
    state.activeDocument.kind === 'testbench';
  const loadedFingerprint = state.assemblyProjectionFingerprint;
  const loadStatus = state.assemblyProjectionStatus;
  const triggerLoad = useEffectEvent(() => {
    void loadAssemblyProjection();
  });
  const clearProjection = useEffectEvent(() => {
    if (
      state.assemblyProjection !== null ||
      state.assemblyProjectionStatus !== 'idle' ||
      state.assemblyProjectionError !== null ||
      state.assemblyProjectionFingerprint !== null
    ) {
      patchState({
        assemblyProjection: null,
        assemblyProjectionStatus: 'idle',
        assemblyProjectionError: null,
        assemblyProjectionFingerprint: null,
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
    if (!needsAssembly) return;
    if (loadedFingerprint === fingerprint && (loadStatus === 'ready' || loadStatus === 'error')) {
      return;
    }
    triggerLoad();
  }, [
    hasWorkspace,
    hasCapabilities,
    fingerprint,
    capabilitiesFingerprint,
    projectionStatus,
    needsAssembly,
    loadedFingerprint,
    loadStatus,
  ]);
}
