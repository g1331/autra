import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { composedMessage, message, ProductError } from '../i18n';
import type { Text } from '../i18n';
import { invoke } from '../ipc';
import { native } from '../ipc/native';
import type { CallArgs, Value, WorkbenchCommand } from '../ipc';
import type { CommandMap } from '../ipc/bindings';
import type { UdsResponseView, WorkbenchCapabilities } from '../ipc/types';
import type { Stage } from '../features/delivery/stages';
import { errorText } from '../shared/ui/forms';
import { useLanguagePreview } from '../features/settings/useLanguagePreview';
import { normalizeToolDraft } from '../features/settings/state';
import { useWindowTitle } from './useWindowTitle';
import { writePersistedNotifications } from './notifications';
import { isSilentOperationCommand, shouldRecordOperationLog } from './operationLog';
import { applyUiZoom } from './uiZoom';
import { isNarrowTreeViewport } from './layoutPersistence';
import { createWorkbenchStore, useWorkbenchState, type WorkbenchStore } from './workbenchStore';
import {
  createWorkspaceRefreshCoordinator,
  isStaleDeliveryBackendError,
  isStaleSupersededError,
  isStrictlyOlderFingerprint,
  reconcileProjectionSelection,
  resetRefreshCoordinator,
  StaleDeliverySupersededError,
  type WorkspaceRefreshCoordinator,
} from './refreshQueue';
import type { WorkbenchState } from './state';
import type { CapturedUdsEntryMeta, PreferencePersistQueue, WorkbenchSession } from './session';

export function useWorkbenchSession(): WorkbenchSession & {
  store: WorkbenchStore;
  invalidateOperation(): void;
  cancelOperation(): Promise<void>;
} {
  const storeRef = useRef<WorkbenchStore | null>(null);
  storeRef.current ??= createWorkbenchStore();
  const store = storeRef.current;
  const state = useWorkbenchState(store);
  const stateRef = useRef(state);
  stateRef.current = state;

  const patchState = useCallback(
    (patch: Partial<WorkbenchState>) => {
      // Commands and their continuations can read the accepted transaction before React renders.
      stateRef.current = store.patch(patch);
    },
    [store],
  );

  useLanguagePreview(state.languageDraft);
  useWindowTitle(patchState);
  useLayoutEffect(() => {
    void applyUiZoom(state.uiZoom);
  }, [state.uiZoom]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncNarrowViewport = () => {
      const narrow = isNarrowTreeViewport();
      if (stateRef.current.treeNarrowViewport !== narrow) {
        patchState({ treeNarrowViewport: narrow });
      }
    };
    syncNarrowViewport();
    window.addEventListener('resize', syncNarrowViewport);
    return () => window.removeEventListener('resize', syncNarrowViewport);
  }, [patchState]);
  const persistedNotificationsRef = useRef(state.notifications);
  useEffect(() => {
    if (persistedNotificationsRef.current === state.notifications) return;
    persistedNotificationsRef.current = state.notifications;
    writePersistedNotifications(state.notifications);
  }, [state.notifications]);

  const capabilitiesRef = useRef<WorkbenchCapabilities | null>(null);
  const capabilitiesVersion = useRef(0);

  const epoch = useRef(0);

  const running = useRef(false);
  const doctorSeq = useRef(0);
  const smokeSeq = useRef(0);
  const draftDoctorSeq = useRef(0);
  const draftSmokeSeq = useRef(0);
  const externalSdkSeq = useRef(0);
  const preferencePersistQueue = useRef<PreferencePersistQueue>({
    tail: Promise.resolve(),
    pending: 0,
  });
  const refreshCoordinator = useRef<WorkspaceRefreshCoordinator>(
    createWorkspaceRefreshCoordinator(),
  );
  const cancelSyncSeq = useRef(0);
  const commFocusSeq = useRef(0);
  const testbenchFocusSeq = useRef(0);
  const testbenchSessionSeq = useRef(0);
  const testbenchBackendGeneration = useRef(0);
  const testbenchRetiredGenerations = useRef<Set<number>>(new Set());
  const testbenchRetiredSessionIds = useRef<Set<string>>(new Set());
  const testbenchProjectKey = useRef('');
  const ldfPreviewSeq = useRef(0);
  const ldfPickerSeq = useRef(0);
  const liveUdsMeta = useRef<WeakMap<UdsResponseView, CapturedUdsEntryMeta> | null>(null);

  const applyCapabilities = useCallback(
    (
      capabilities: WorkbenchCapabilities,
      options?: { expectedVersion?: number; patch?: Partial<WorkbenchState> },
    ) => {
      if (
        options?.expectedVersion !== undefined &&
        capabilitiesVersion.current !== options.expectedVersion
      ) {
        return false;
      }
      const previous = capabilitiesRef.current;
      if (previous && isStrictlyOlderFingerprint(capabilities.fingerprint, previous.fingerprint)) {
        return false;
      }
      // A transient capabilities snapshot captured while a concurrent backend
      // operation was active (`operation !== null`, which temporarily disables
      // `edit`/`save`/`validate`) must not clobber an idle snapshot of the
      // same fingerprint/definitionFingerprint when an out-of-order read reply
      // (such as `project_projection`) arrives after that operation finishes.
      if (
        previous &&
        previous.fingerprint === capabilities.fingerprint &&
        previous.definitionFingerprint === capabilities.definitionFingerprint &&
        previous.operation === null &&
        capabilities.operation !== null
      ) {
        if (options?.patch && Object.keys(options.patch).length > 0) {
          patchState(options.patch);
        }
        return false;
      }
      capabilitiesVersion.current++;
      capabilitiesRef.current = capabilities;
      patchState({
        capabilities,
        buildTarget: capabilities.target,
        deliveryMode: capabilities.deliveryMode ?? 'standalone-virtual-ecu',
        withAppTests: Boolean(capabilities.withAppTests),
        ...(options?.patch ?? {}),
      });
      return true;
    },
    [patchState],
  );

  const pendingGuard = useRef<(() => void | Promise<void>) | null>(null);
  const pendingReplacement = useRef<(() => void | Promise<void>) | null>(null);
  const changeConfirmation = useRef<((applied: boolean) => void) | null>(null);
  const catalogDecision = useRef<((accepted: boolean) => void) | null>(null);

  useEffect(() => {
    if (!native) return;
    let live = true;
    const operationEpoch = epoch;
    const doctorSequence = doctorSeq;
    const smokeSequence = smokeSeq;
    const draftDoctorSequence = draftDoctorSeq;
    const draftSmokeSequence = draftSmokeSeq;
    const externalSdkSequence = externalSdkSeq;
    const expectedVersion = capabilitiesVersion.current;
    void invoke('workbench_capabilities')
      .then((capabilities) => {
        if (!live) return;
        applyCapabilities(capabilities, {
          expectedVersion,
          patch: {
            languageDraft: capabilities.language ?? 'system',
            savedLanguage: capabilities.language ?? 'system',
            updateChannelDraft: capabilities.updateChannel ?? 'stable',
            toolDraft: normalizeToolDraft(capabilities.configuredExecutionTools),
          },
        });
      })
      .catch((error) => {
        if (live) patchState({ notice: { tone: 'error', text: errorText(error) } });
      });
    return () => {
      live = false;
      operationEpoch.current++;
      doctorSequence.current++;
      smokeSequence.current++;
      draftDoctorSequence.current++;
      draftSmokeSequence.current++;
      externalSdkSequence.current++;
    };
  }, [applyCapabilities, patchState]);

  const resumeReplacement = useEffectEvent(async () => {
    if (!stateRef.current.replacementReady || stateRef.current.busy || running.current) return;
    const action = pendingReplacement.current;
    pendingReplacement.current = null;
    patchState({ replacementReady: false, savingForReplacement: false });
    await action?.();
  });
  useEffect(() => {
    void resumeReplacement();
  }, [state.replacementReady, state.busy]);

  function call<C extends WorkbenchCommand>(command: C, ...args: CallArgs<C>): Promise<Value<C>>;
  async function call(command: WorkbenchCommand, payload: Record<string, unknown> = {}) {
    const capabilities = capabilitiesRef.current;
    if (!capabilities) throw new ProductError(message('controller.error.capabilitiesNotReady'));
    const generation = epoch.current;
    const fingerprint = capabilities.fingerprint;
    const silentRead = isSilentOperationCommand(command);
    try {
      const reply = await invoke(command, {
        ...payload,
        fingerprint,
      } as CommandMap[WorkbenchCommand]['args']);
      const currentFp = capabilitiesRef.current?.fingerprint ?? null;
      if (generation !== epoch.current) {
        if (silentRead) throw new StaleDeliverySupersededError();
        throw new ProductError(message('controller.error.staleDelivery'));
      }
      if (silentRead && currentFp && currentFp !== fingerprint) {
        throw new StaleDeliverySupersededError();
      }
      if (reply.inputFingerprint !== fingerprint) {
        throw new ProductError(message('controller.error.staleDelivery'));
      }
      if (isStrictlyOlderFingerprint(reply.capabilities.fingerprint, currentFp)) {
        throw new StaleDeliverySupersededError();
      }
      const previous = capabilitiesRef.current;
      applyCapabilities(reply.capabilities, {
        patch: {
          changePreview:
            previous?.fingerprint !== reply.capabilities.fingerprint ||
            previous?.definitionFingerprint !== reply.capabilities.definitionFingerprint
              ? null
              : stateRef.current.changePreview,
          preparedChangeSet:
            previous?.fingerprint !== reply.capabilities.fingerprint ||
            previous?.definitionFingerprint !== reply.capabilities.definitionFingerprint
              ? null
              : stateRef.current.preparedChangeSet,
          applicationPreview:
            previous?.fingerprint !== reply.capabilities.fingerprint ||
            previous?.definitionFingerprint !== reply.capabilities.definitionFingerprint
              ? null
              : stateRef.current.applicationPreview,
        },
      });
      const value = typeof reply.value === 'object' && reply.value !== null ? reply.value : null;
      const isNotApplicable = Boolean(
        value && 'outcome' in value && value.outcome === 'not_applicable',
      );
      const detail: Text | null =
        isNotApplicable &&
        value &&
        'applicability' in value &&
        value.applicability &&
        typeof value.applicability === 'object' &&
        'summary' in value.applicability &&
        value.applicability.summary
          ? errorText(value.applicability.summary)
          : value && 'log' in value && value.log
            ? errorText(value.log)
            : value && 'logs' in value && Array.isArray(value.logs) && value.logs.length > 0
              ? (value.logs as Text[])
              : null;
      const failed = Boolean(
        !isNotApplicable &&
        value &&
        (('outcome' in value && value.outcome === 'failed') ||
          ('status' in value && value.status === 'failed') ||
          ('passed' in value && value.passed === false) ||
          ('exitCode' in value && typeof value.exitCode === 'number' && value.exitCode !== 0)),
      );
      const outcome = isNotApplicable ? 'not_applicable' : failed ? 'failed' : 'done';
      if (shouldRecordOperationLog(command, outcome)) {
        field('operationLog')((logs) => [...logs, { command, outcome, detail }]);
      }
      return reply.value;
    } catch (error) {
      const currentFpBeforeCheck = capabilitiesRef.current?.fingerprint ?? null;
      const alreadySuperseded =
        isStaleSupersededError(error) ||
        (silentRead &&
          (generation !== epoch.current ||
            (currentFpBeforeCheck !== null && currentFpBeforeCheck !== fingerprint)));
      if (alreadySuperseded) {
        throw isStaleSupersededError(error) ? error : new StaleDeliverySupersededError();
      }

      // Defer failed operationLog recording until capabilities are checked so a silent read
      // rejected with stale_delivery after an already-committed backend mutation (whose reply
      // is still in flight) does not pollute the Activity Log with a bogus failure (P2-1).
      let refreshedCaps: WorkbenchCapabilities | null = null;
      if (generation === epoch.current) {
        const expectedVersion = capabilitiesVersion.current;
        const previous = capabilitiesRef.current;
        try {
          const current = await invoke('workbench_capabilities');
          refreshedCaps = current;
          if (generation === epoch.current) {
            const presentationOnly =
              command === 'configure_language' ||
              command === 'configure_appearance' ||
              command === 'configure_update_channel' ||
              command === 'configure_auto_reopen_last_project' ||
              command === 'remove_recent_project' ||
              command === 'prune_missing_recent_projects' ||
              command === 'update_project_preferences' ||
              command === 'reset_project_preferences';
            const fingerprintChanged =
              previous?.fingerprint !== current.fingerprint ||
              previous?.definitionFingerprint !== current.definitionFingerprint;
            const preservePreviews =
              presentationOnly || (!fingerprintChanged && isSilentOperationCommand(command));
            applyCapabilities(current, {
              expectedVersion,
              patch: preservePreviews
                ? {}
                : { changePreview: null, preparedChangeSet: null, applicationPreview: null },
            });
          }
        } catch {
          // Preserve the original failure below if the capabilities lookup itself fails.
        }
      }

      const currentFpAfterCheck =
        capabilitiesRef.current?.fingerprint ?? refreshedCaps?.fingerprint ?? null;
      const supersededAfterCheck =
        silentRead &&
        (generation !== epoch.current ||
          (currentFpAfterCheck !== null && currentFpAfterCheck !== fingerprint) ||
          (isStaleDeliveryBackendError(error) &&
            refreshedCaps !== null &&
            refreshedCaps.fingerprint !== fingerprint));
      if (supersededAfterCheck) {
        throw new StaleDeliverySupersededError();
      }

      if (generation === epoch.current && shouldRecordOperationLog(command, 'failed')) {
        field('operationLog')((logs) => [
          ...logs,
          { command, outcome: 'failed', detail: errorText(error) },
        ]);
      }
      throw error;
    }
  }

  function invalidateOperation() {
    epoch.current++;
    capabilitiesVersion.current++;
    cancelSyncSeq.current++;
    resetRefreshCoordinator(refreshCoordinator.current);
    running.current = false;
    changeConfirmation.current?.(false);
    changeConfirmation.current = null;
    catalogDecision.current?.(false);
    catalogDecision.current = null;
    pendingGuard.current = null;
    pendingReplacement.current = null;
    patchState({
      guard: null,
      catalogConfirmation: null,
      changePreview: null,
      preparedChangeSet: null,
      applicationPreview: null,
      savingForReplacement: false,
      replacementReady: false,
    });
    field('stages')((previous) => {
      const next = { ...previous };
      for (const key of Object.keys(next) as Stage[]) {
        if (next[key].state === 'running') {
          next[key] = { state: 'stale', detail: message('controller.operation.cancelledResult') };
        }
      }
      return next;
    });
    patchState({ busy: null, integrationProcessing: false, operationGeneration: epoch.current });
  }

  async function syncWorkspaceAfterCancel(
    cancelGen: number,
    targetFp: string,
    preservedNotice: NonNullable<WorkbenchState['notice']>,
    cancelFailed: boolean,
  ) {
    resetRefreshCoordinator(refreshCoordinator.current);
    const coordinator = refreshCoordinator.current;
    const syncSeq = ++cancelSyncSeq.current;
    const projSeq = ++coordinator.seq.projection;
    const isSyncOwnerCurrent = () => {
      if (cancelGen !== epoch.current) return false;
      if (syncSeq !== cancelSyncSeq.current) return false;
      if (coordinator.seq.projection !== projSeq) return false;
      const nowFp = capabilitiesRef.current?.fingerprint ?? null;
      if (nowFp && nowFp !== targetFp) return false;
      const nowProjFp = stateRef.current.projection?.inputFingerprint ?? null;
      if (nowProjFp && nowProjFp !== targetFp && !isStrictlyOlderFingerprint(nowProjFp, targetFp)) {
        return false;
      }
      return true;
    };

    const activeDocKind = stateRef.current.activeDocument.kind;
    patchState({
      projectionStatus: 'loading',
      projectionError: null,
      assemblyProjection: null,
      assemblyProjectionStatus:
        activeDocKind === 'scheduling' ||
        activeDocKind === 'architecture' ||
        activeDocKind === 'testbench'
          ? 'loading'
          : 'idle',
      assemblyProjectionError: null,
      assemblyProjectionFingerprint: null,
      gatewayProjection: null,
      gatewayProjectionStatus: activeDocKind === 'communication' ? 'loading' : 'idle',
      gatewayProjectionError: null,
      gatewayProjectionFingerprint: null,
      linProjection: null,
      linProjectionStatus: 'idle',
      linProjectionError: null,
      linProjectionFingerprint: null,
      notice: preservedNotice,
    });
    try {
      const view = await call('workspace_view');
      if (!isSyncOwnerCurrent()) return;
      patchState({
        workspace: view,
        integrationSavePending: false,
        savePreview: null,
        generationPreview: null,
        sourceText: null,
        integrationInspection: null,
        integrationIssues: [],
        integrationPreview: null,
        stages: {
          ...stateRef.current.stages,
          save: view.dirty
            ? { state: 'stale', detail: message('controller.stage.editedSave') }
            : { state: 'done', detail: message('workflow.stage.projectSaved') },
        },
        notice: preservedNotice,
      });
      const projection = await call('project_projection');
      if (!isSyncOwnerCurrent()) return;
      const reconciled = reconcileProjectionSelection(stateRef.current, projection);
      const nextActiveDocument = reconciled.activeDocument ?? stateRef.current.activeDocument;
      patchState({
        ...reconciled,
        notice: preservedNotice,
      });
      if (nextActiveDocument.kind === 'source' && nextActiveDocument.sourceId) {
        const sourceText = await call('read_project_source', {
          sourceId: nextActiveDocument.sourceId,
        });
        if (!isSyncOwnerCurrent()) return;
        patchState({ sourceText, activeSourceId: nextActiveDocument.sourceId });
      }
    } catch (syncError) {
      if (isStaleSupersededError(syncError) || !isSyncOwnerCurrent()) return;
      const detail = errorText(syncError);
      const currentKind = stateRef.current.activeDocument.kind;
      patchState({
        projectionStatus: 'error',
        projectionError: detail,
        ...(currentKind === 'communication'
          ? {
              gatewayProjectionStatus: 'error',
              gatewayProjectionError: detail,
              gatewayProjectionFingerprint: targetFp,
            }
          : {}),
        ...(currentKind === 'scheduling' ||
        currentKind === 'architecture' ||
        currentKind === 'testbench'
          ? {
              assemblyProjectionStatus: 'error',
              assemblyProjectionError: detail,
              assemblyProjectionFingerprint: targetFp,
            }
          : {}),
        ...(cancelFailed && !stateRef.current.workspace?.dirty
          ? { integrationSavePending: true }
          : {}),
        notice: preservedNotice,
      });
    }
  }

  async function cancelOperation() {
    invalidateOperation();
    const cancelGen = epoch.current;
    const previousFingerprint = capabilitiesRef.current?.fingerprint;
    let cancelNotice: NonNullable<WorkbenchState['notice']> = {
      tone: 'info',
      text: message('controller.operation.cancelled'),
    };
    let cancelFailed = false;
    try {
      await call('cancel_operation');
      if (cancelGen !== epoch.current) return;
      patchState({ notice: cancelNotice });
    } catch (error) {
      if (cancelGen !== epoch.current) return;
      cancelFailed = true;
      cancelNotice = {
        tone: 'error',
        text: composedMessage('controller.operation.cancelFailed', { error: errorText(error) }),
      };
      field('notice')(cancelNotice);
    }
    // Both successful cancel (detach -> invalidate bumps revision R -> R+1) and failed cancel
    // after a concurrent write commit advance capabilities.fingerprint. Re-read authoritative
    // workspace and main project_projection so derived projections are never stranded on R (P1-1).
    const currentCaps = capabilitiesRef.current;
    if (
      cancelGen === epoch.current &&
      currentCaps?.hasWorkspace &&
      currentCaps.fingerprint &&
      currentCaps.fingerprint !== previousFingerprint
    ) {
      await syncWorkspaceAfterCancel(
        cancelGen,
        currentCaps.fingerprint,
        cancelNotice,
        cancelFailed,
      );
    }
  }

  function field<K extends keyof WorkbenchState>(
    key: K,
  ): Dispatch<SetStateAction<WorkbenchState[K]>> {
    return (value) => {
      const previous = stateRef.current;
      const resolved =
        typeof value === 'function'
          ? (value as (previous: WorkbenchState[K]) => WorkbenchState[K])(previous[key])
          : value;
      const patch = {
        [key]: resolved,
        ...([
          'connectionDrafts',
          'variantSelection',
          'signalDrafts',
          'integrationIds',
          'integrationPeriod',
          'changes',
        ].includes(key as string)
          ? { changePreview: null, preparedChangeSet: null, applicationPreview: null }
          : {}),
      } as Partial<WorkbenchState>;
      patchState(patch);
    };
  }

  return {
    store,
    state,
    stateRef,
    capabilitiesRef,
    capabilitiesVersion,
    applyCapabilities,
    epoch,
    running,
    doctorSeq,
    smokeSeq,
    draftDoctorSeq,
    draftSmokeSeq,
    externalSdkSeq,
    preferencePersistQueue,
    refreshCoordinator,
    commFocusSeq,
    testbenchFocusSeq,
    testbenchSessionSeq,
    testbenchBackendGeneration,
    testbenchRetiredGenerations,
    testbenchRetiredSessionIds,
    testbenchProjectKey,
    ldfPreviewSeq,
    ldfPickerSeq,
    liveUdsMeta,
    pendingGuard,
    pendingReplacement,
    changeConfirmation,
    catalogDecision,
    field,
    patchState,
    call,
    invalidateOperation,
    cancelOperation,
  };
}
