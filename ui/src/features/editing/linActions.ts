import { useEffect, useEffectEvent } from 'react';
import { composedMessage, isMessage, message, ProductError, translate } from '../../i18n';
import type {
  IntegrationInspection,
  LdfImportApplyOutcome,
  LdfWorkspaceImportPreview,
  LdfWorkspaceImportRequest,
  LinCommunicationProjection,
  LinScheduleEditApplyOutcome,
  LinScheduleEditPreview,
  LinScheduleEditRequest,
  ProjectProjection,
} from '../../ipc/types';
import { openNativeDialog } from '../../ipc/dialog';
import { native } from '../../ipc/native';
import { rememberDialogOpener } from '../../shared/ui/Dialog';
import { errorText, headline } from '../../shared/ui/forms';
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
import type { WorkbenchState } from '../../app/state';
import type { CommFocusRequest } from '../../app/shellState';
import { moduleLabel } from '../project/projectGroups';
import { LIN_ARCH_MODULES } from '../views/model/moduleNavigation';

export function hasAnyLinModuleRoot(projection: ProjectProjection | null | undefined): boolean {
  if (!projection?.objects?.length) return false;
  return projection.objects.some(
    (obj) =>
      obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' && LIN_ARCH_MODULES.has(moduleLabel(obj)),
  );
}

interface Dependencies {
  invalidateAfterEdit: () => void;
  acceptIntegration: (report: IntegrationInspection) => void;
  refreshProjection: (options?: { force?: boolean; silentNotice?: boolean }) => Promise<unknown>;
  focusCommunication: (focus: CommFocusRequest) => void;
  refreshTestbenchStatus?: () => Promise<void>;
}

export function isLdfPreviewBusy(busy: WorkbenchState['busy']): boolean {
  return isMessage(busy) && busy.key === 'activity.previewLdfImport';
}

export function serializeLdfImportRequest(request: LdfWorkspaceImportRequest): string {
  return JSON.stringify({
    ldfPath: request.ldfPath.trim(),
    channelName: request.channelName?.trim() || null,
    packageName: request.packageName?.trim() || null,
    linChannelId: request.linChannelId ?? null,
    includeTrcv: Boolean(request.includeTrcv),
    trcvChannelId: request.trcvChannelId ?? null,
    mcuClockRef: request.mcuClockRef?.trim() || null,
    commChannelRef: request.commChannelRef?.trim() || null,
    ecucPduCollectionPath: request.ecucPduCollectionPath?.trim() || null,
    allowPartialImport: Boolean(request.allowPartialImport),
  });
}

export function emptyLdfImportRequest(): LdfWorkspaceImportRequest {
  return {
    ldfPath: '',
    channelName: null,
    packageName: null,
    linChannelId: null,
    includeTrcv: false,
    trcvChannelId: null,
    mcuClockRef: null,
    commChannelRef: null,
    ecucPduCollectionPath: null,
    allowPartialImport: false,
  };
}

export function createLinActions(session: WorkbenchSession, dependencies: Dependencies) {
  const {
    invalidateAfterEdit,
    acceptIntegration,
    refreshProjection,
    focusCommunication,
    refreshTestbenchStatus,
  } = dependencies;
  const { stateRef, running, capabilitiesRef, epoch, call, patchState, field } = session;
  const setBusy = field('busy');
  const setNotice = field('notice');
  const ldfPreviewSeq = session.ldfPreviewSeq ?? { current: 0 };
  const ldfPickerSeq = session.ldfPickerSeq ?? { current: 0 };

  async function loadLinProjection(options?: {
    force?: boolean;
  }): Promise<LinCommunicationProjection | null> {
    if (!native || !capabilitiesRef.current?.hasWorkspace || !stateRef.current.workspace) {
      return null;
    }
    const generation = epoch.current;
    const coordinator = getRefreshCoordinator(session);
    let pendingIntegrationSync: Promise<IntegrationInspection | null> | null = null;
    if (
      options?.force &&
      (stateRef.current.projectionStatus === 'error' || isMainProjectionMismatched(session))
    ) {
      coordinator.resyncingMain.add('lin');
      patchState({ linProjectionStatus: 'loading', linProjectionError: null });
      let sync;
      try {
        sync = await ensureMainProjectionSynced(session, { force: true });
      } catch (error) {
        coordinator.resyncingMain.delete('lin');
        throw error;
      }
      if (generation !== epoch.current || sync.status === 'superseded') {
        coordinator.resyncingMain.delete('lin');
        return null;
      }
      if (sync.status === 'error') {
        coordinator.resyncingMain.delete('lin');
        patchState({
          linProjectionStatus: 'error',
          linProjectionError: sync.error,
          linProjectionFingerprint: activeSessionFingerprint(session),
        });
        return null;
      }
      pendingIntegrationSync = syncPendingIntegrationValidation(session, acceptIntegration);
    }
    const loadedPromise = runLaneRefresh(
      session,
      'lin',
      async (ctx) => {
        patchState({ linProjectionStatus: 'loading', linProjectionError: null });
        try {
          const linProjection = await call('lin_communication_projection', { channelPath: null });
          if (!ctx.isCurrent()) return null;
          patchState({
            linProjection,
            linProjectionStatus: 'ready',
            linProjectionError: null,
            linProjectionFingerprint: ctx.fingerprint,
          });
          return linProjection;
        } catch (error) {
          if (isStaleSupersededError(error) || !ctx.isCurrent()) return null;
          const hasLin = hasAnyLinModuleRoot(stateRef.current.projection);
          patchState({
            linProjectionStatus: hasLin ? 'error' : 'idle',
            linProjectionError: hasLin ? errorText(error) : null,
            linProjectionFingerprint: ctx.fingerprint,
          });
          return null;
        }
      },
      { force: options?.force },
    );
    coordinator.resyncingMain.delete('lin');
    const loaded = await loadedPromise;
    if (pendingIntegrationSync) {
      await pendingIntegrationSync;
    } else if (options?.force && generation === epoch.current) {
      await syncPendingIntegrationValidation(session, acceptIntegration);
    }
    return loaded;
  }

  function openLdfImport(initialPath?: string) {
    const current = stateRef.current;
    if (!native || running.current || !current.workspace) return;
    if (current.changes.length > 0 || current.integrationUnapplied) {
      setNotice({ tone: 'error', text: message('shell.reason.draft') });
      return;
    }
    rememberDialogOpener();
    ldfPreviewSeq.current += 1;
    const trimmedPath = initialPath?.trim() ?? '';
    const nextRequest: LdfWorkspaceImportRequest = trimmedPath
      ? { ...emptyLdfImportRequest(), ldfPath: trimmedPath }
      : emptyLdfImportRequest();
    patchState({
      ...(isLdfPreviewBusy(stateRef.current.busy) ? { busy: null } : {}),
      ldfImportOpen: true,
      ldfImportRequest: nextRequest,
      ldfImportPreview: null,
      ldfImportPreviewKey: '',
      ldfImportDiffPath: '',
      ldfImportReloadNeeded: false,
      notice: null,
    });
    if (trimmedPath) {
      void previewLdfImport(nextRequest);
    }
  }

  function closeLdfImport() {
    if (running.current) return;
    ldfPreviewSeq.current += 1;
    patchState({
      ...(isLdfPreviewBusy(stateRef.current.busy) ? { busy: null } : {}),
      ldfImportOpen: false,
      ldfImportPreview: null,
      ldfImportPreviewKey: '',
      ldfImportDiffPath: '',
      ldfImportReloadNeeded: false,
    });
  }

  function updateLdfImportRequest(patch: Partial<LdfWorkspaceImportRequest>) {
    if (running.current) return;
    const current = stateRef.current.ldfImportRequest;
    const next: LdfWorkspaceImportRequest = { ...current, ...patch };
    const semanticsChanged = serializeLdfImportRequest(next) !== serializeLdfImportRequest(current);
    const previewBusy = isLdfPreviewBusy(stateRef.current.busy);
    if (semanticsChanged || previewBusy) {
      ldfPreviewSeq.current += 1;
    }
    patchState({
      ...(previewBusy ? { busy: null } : {}),
      ldfImportRequest: next,
      ldfImportReloadNeeded: false,
    });
  }

  async function previewLdfImport(
    overrideRequest?: LdfWorkspaceImportRequest,
  ): Promise<LdfWorkspaceImportPreview | null> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    if (running.current) return null;
    const current = stateRef.current;
    if (!current.workspace) throw new ProductError(message('shell.reason.noProject'));
    const request = overrideRequest ?? current.ldfImportRequest;
    if (!request.ldfPath.trim()) return null;

    const seq = ++ldfPreviewSeq.current;
    const generation = epoch.current;
    const requestKey = serializeLdfImportRequest(request);
    const label = message('activity.previewLdfImport');
    patchState({
      busy: label,
      notice: null,
      ldfImportReloadNeeded: false,
    });
    try {
      const preview = await call('preview_ldf_import', { request });
      if (generation !== epoch.current || seq !== ldfPreviewSeq.current || running.current) {
        return null;
      }
      const firstChanged =
        preview.files.find((file) => file.changed)?.path ?? preview.files[0]?.path ?? '';
      patchState({
        ldfImportRequest: request,
        ldfImportPreview: preview,
        ldfImportPreviewKey: requestKey,
        ldfImportDiffPath: firstChanged,
      });
      return preview;
    } catch (error) {
      if (generation !== epoch.current || seq !== ldfPreviewSeq.current || running.current) {
        return null;
      }
      const detail = errorText(error);
      setNotice({
        tone: 'error',
        text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
        detail,
      });
      return null;
    } finally {
      if (
        generation === epoch.current &&
        seq === ldfPreviewSeq.current &&
        !running.current &&
        isLdfPreviewBusy(stateRef.current.busy)
      ) {
        setBusy(null);
      }
    }
  }

  async function chooseLdfFile() {
    if (!native || stateRef.current.busy || running.current) return;
    const generation = epoch.current;
    const seq = ldfPreviewSeq.current;
    const pickerSeq = ++ldfPickerSeq.current;
    const isStale = () =>
      generation !== epoch.current ||
      seq !== ldfPreviewSeq.current ||
      pickerSeq !== ldfPickerSeq.current ||
      running.current ||
      !stateRef.current.ldfImportOpen ||
      !stateRef.current.workspace;
    try {
      const defaultPath = session.capabilitiesRef.current?.dialogDirectories?.dbc ?? undefined;
      const picked = await openNativeDialog(
        {
          multiple: false,
          ...(defaultPath ? { defaultPath } : {}),
          filters: [{ name: 'LIN Description File', extensions: ['ldf'] }],
          title: translate('workflow.ldf.dialogChooseTitle'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (isStale()) return;
      if (typeof picked !== 'string' || !picked.trim()) {
        // Cancel preserves previous path, options, and preview state.
        return;
      }
      const nextRequest: LdfWorkspaceImportRequest = {
        ...stateRef.current.ldfImportRequest,
        ldfPath: picked,
        allowPartialImport: false,
      };
      patchState({
        ldfImportRequest: nextRequest,
        ldfImportReloadNeeded: false,
      });
      await previewLdfImport(nextRequest);
    } catch (error) {
      if (isStale()) return;
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.ldf.errorChooseFile', { error: errorText(error) }),
      });
    }
  }

  async function reloadAfterLdfImport() {
    if (!native || running.current) return;
    const generation = epoch.current;
    running.current = true;
    patchState({ busy: message('activity.reopen'), notice: null });
    try {
      await refreshProjection();
      if (generation !== epoch.current) return;
      await loadLinProjection();
      if (generation !== epoch.current) return;
      if (stateRef.current.workspace?.integrationCandidate) {
        try {
          const report = await call('inspect_integration');
          if (generation === epoch.current) acceptIntegration(report);
        } catch {
          // Non-blocking; problems remain inspectable.
        }
      }
      if (refreshTestbenchStatus) {
        await refreshTestbenchStatus();
      }
      if (generation !== epoch.current) return;
      patchState({
        ldfImportOpen: false,
        ldfImportPreview: null,
        ldfImportPreviewKey: '',
        ldfImportDiffPath: '',
        ldfImportReloadNeeded: false,
      });
    } catch (error) {
      if (generation !== epoch.current) return;
      setNotice({
        tone: 'warning',
        text: composedMessage('workflow.ldf.appliedReloadNeeded', { error: errorText(error) }),
      });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function applyLdfImport(): Promise<LdfImportApplyOutcome | null> {
    if (!native || running.current) return null;
    const current = stateRef.current;
    const preview = current.ldfImportPreview;
    const request = current.ldfImportRequest;
    if (!current.workspace || !preview || !preview.canApply || !preview.hasChanges) return null;
    if (preview.requiresPartialImportConfirmation && !request.allowPartialImport) return null;
    if (serializeLdfImportRequest(request) !== current.ldfImportPreviewKey) return null;

    const label = message('activity.applyLdfImport');
    const generation = epoch.current;
    ldfPreviewSeq.current += 1;
    running.current = true;
    patchState({ busy: label, notice: null, ldfImportReloadNeeded: false });

    let appliedOutcome: LdfImportApplyOutcome | null = null;
    try {
      try {
        const outcome = await call('apply_ldf_import', {
          request,
          revision: preview.revision,
        });
        if (generation !== epoch.current) return null;
        appliedOutcome = outcome;

        invalidateRefreshLanes(session, ['assembly', 'gateway', 'lin', 'integration']);
        const coordinator = getRefreshCoordinator(session);
        const nextFp = outcome.projection.inputFingerprint || activeSessionFingerprint(session);
        if (nextFp) {
          coordinator.autoInspectedFingerprint = nextFp;
        }

        invalidateAfterEdit();
        patchState({
          workspace: outcome.workspace,
          projection: outcome.projection,
          projectionStatus: 'ready',
          projectionError: null,
          memberProjectPath: outcome.projection.projectPath,
          linProjection: outcome.linProjection,
          linProjectionStatus: 'ready',
          linProjectionError: null,
          linProjectionFingerprint: nextFp,
          assemblyProjection: null,
          assemblyProjectionStatus: 'idle',
          assemblyProjectionError: null,
          assemblyProjectionFingerprint: null,
          gatewayProjection: null,
          gatewayProjectionStatus:
            stateRef.current.activeDocument?.kind === 'communication' ? 'loading' : 'idle',
          gatewayProjectionError: null,
          gatewayProjectionFingerprint: null,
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
        });
      } catch (error) {
        if (generation !== epoch.current) return null;
        const detail = errorText(error);
        setNotice({
          tone: 'error',
          text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
          detail,
        });
        return null;
      }

      try {
        if (appliedOutcome.workspace.integrationCandidate) {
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
        if (refreshTestbenchStatus) {
          await refreshTestbenchStatus();
        }
        if (generation !== epoch.current) return null;
        patchState({
          ldfImportOpen: false,
          ldfImportPreview: null,
          ldfImportPreviewKey: '',
          ldfImportDiffPath: '',
          ldfImportReloadNeeded: false,
        });
        focusCommunication({
          linChannelPath: appliedOutcome.stats.linIfChannelPath,
          linSubTab: 'frames',
        });
        setNotice({
          tone: 'success',
          text: message('workflow.ldf.appliedSuccess', {
            channel: appliedOutcome.stats.channelName,
            files: appliedOutcome.stats.changedFiles.length,
          }),
        });
        return appliedOutcome;
      } catch (error) {
        if (generation !== epoch.current) return null;
        patchState({ ldfImportReloadNeeded: true });
        setNotice({
          tone: 'warning',
          text: composedMessage('workflow.ldf.appliedReloadNeeded', { error: errorText(error) }),
        });
        return appliedOutcome;
      }
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function previewLinScheduleEdit(
    request: LinScheduleEditRequest,
  ): Promise<LinScheduleEditPreview> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    if (!stateRef.current.workspace) throw new ProductError(message('shell.reason.noProject'));
    return call('preview_lin_schedule_edit', { request });
  }

  async function applyLinScheduleEdit(
    request: LinScheduleEditRequest,
    revision?: string | null,
  ): Promise<LinScheduleEditApplyOutcome | null> {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    const before = stateRef.current;
    if (!before.workspace) throw new ProductError(message('shell.reason.noProject'));
    if (before.changes.length > 0 || before.integrationUnapplied) {
      throw new ProductError(message('controller.error.batchDraft'));
    }
    if (running.current) return null;

    const label = message('activity.applyLinScheduleEdit');
    const generation = epoch.current;
    running.current = true;
    patchState({
      busy: label,
      notice: null,
      fieldErrors: {},
      rejection: null,
    });
    try {
      let effectiveRevision = revision ?? null;
      if (!effectiveRevision) {
        const preview = await call('preview_lin_schedule_edit', { request });
        if (generation !== epoch.current) return null;
        if (!preview.hasChanges) {
          return null;
        }
        effectiveRevision = preview.revision;
      }
      const outcome = await call('apply_lin_schedule_edit', {
        request,
        revision: effectiveRevision,
      });
      if (generation !== epoch.current) return null;

      invalidateRefreshLanes(session, ['assembly', 'gateway', 'lin', 'integration']);
      const coordinator = getRefreshCoordinator(session);
      const nextFp = outcome.projection.inputFingerprint || activeSessionFingerprint(session);
      if (nextFp) {
        coordinator.autoInspectedFingerprint = nextFp;
      }

      invalidateAfterEdit();
      patchState({
        workspace: outcome.workspace,
        projection: outcome.projection,
        projectionStatus: 'ready',
        projectionError: null,
        memberProjectPath: outcome.projection.projectPath,
        linProjection: outcome.linProjection,
        linProjectionStatus: 'ready',
        linProjectionError: null,
        linProjectionFingerprint: nextFp,
        assemblyProjection: null,
        assemblyProjectionStatus: 'idle',
        assemblyProjectionError: null,
        assemblyProjectionFingerprint: null,
        gatewayProjection: null,
        gatewayProjectionStatus:
          stateRef.current.activeDocument?.kind === 'communication' ? 'loading' : 'idle',
        gatewayProjectionError: null,
        gatewayProjectionFingerprint: null,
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
      });
      if (outcome.workspace.integrationCandidate || before.integrationInspection) {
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
      if (refreshTestbenchStatus) {
        void refreshTestbenchStatus();
      }
      setNotice({
        tone: 'success',
        text: message('editor.comm.lin.scheduleEditedToast'),
      });
      return outcome;
    } catch (error) {
      if (generation !== epoch.current) return null;
      const detail = errorText(error);
      setNotice({
        tone: 'error',
        text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
        detail,
      });
      throw error;
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  return {
    loadLinProjection,
    openLdfImport,
    closeLdfImport,
    chooseLdfFile,
    updateLdfImportRequest,
    previewLdfImport,
    applyLdfImport,
    reloadAfterLdfImport,
    previewLinScheduleEdit,
    applyLinScheduleEdit,
    setLdfImportDiffPath: field('ldfImportDiffPath'),
  };
}

export function useSyncLinProjection(
  session: WorkbenchSession,
  loadLinProjection: (options?: { force?: boolean }) => Promise<LinCommunicationProjection | null>,
) {
  const { state, patchState } = session;
  const fingerprint = state.projection?.inputFingerprint ?? null;
  const capabilitiesFingerprint = state.capabilities?.fingerprint ?? null;
  const projectionStatus = state.projectionStatus;
  const hasWorkspace = Boolean(state.workspace);
  const hasCapabilities = Boolean(state.capabilities?.hasWorkspace);
  const hasLinModules = hasAnyLinModuleRoot(state.projection);
  const needsLin =
    state.activeDocument.kind === 'communication' || state.activeDocument.kind === 'architecture';
  const loadedFingerprint = state.linProjectionFingerprint;
  const loadStatus = state.linProjectionStatus;
  const triggerLoad = useEffectEvent(() => {
    void loadLinProjection();
  });
  const clearProjection = useEffectEvent(() => {
    if (
      state.linProjection !== null ||
      state.linProjectionStatus !== 'idle' ||
      state.linProjectionError !== null ||
      state.linProjectionFingerprint !== null
    ) {
      patchState({
        linProjection: null,
        linProjectionStatus: 'idle',
        linProjectionError: null,
        linProjectionFingerprint: null,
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
    if (!hasLinModules) {
      if (loadedFingerprint !== fingerprint) clearProjection();
      return;
    }
    if (!needsLin) return;
    const coordinator = getRefreshCoordinator(session);
    if (
      coordinator.resyncingMain.has('lin') ||
      isLaneInFlightForCurrent(session, 'lin', fingerprint)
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
    hasLinModules,
    needsLin,
    loadedFingerprint,
    loadStatus,
  ]);
}
