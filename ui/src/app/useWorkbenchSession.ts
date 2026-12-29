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
      if (options?.expectedVersion !== undefined && previous) {
        const [prevInst, prevRevRaw] = previous.fingerprint.split(':');
        const [nextInst, nextRevRaw] = capabilities.fingerprint.split(':');
        const prevRev = Number(prevRevRaw);
        const nextRev = Number(nextRevRaw);
        if (
          prevInst === nextInst &&
          Number.isFinite(prevRev) &&
          Number.isFinite(nextRev) &&
          nextRev < prevRev
        ) {
          return false;
        }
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
    try {
      const reply = await invoke(command, {
        ...payload,
        fingerprint,
      } as CommandMap[WorkbenchCommand]['args']);
      if (generation !== epoch.current || reply.inputFingerprint !== fingerprint) {
        throw new ProductError(message('controller.error.staleDelivery'));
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
      if (generation === epoch.current && shouldRecordOperationLog(command, 'failed')) {
        field('operationLog')((logs) => [
          ...logs,
          { command, outcome: 'failed', detail: errorText(error) },
        ]);
      }
      if (generation === epoch.current) {
        const expectedVersion = capabilitiesVersion.current;
        const previous = capabilitiesRef.current;
        const current = await invoke('workbench_capabilities');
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
      }
      throw error;
    }
  }

  function invalidateOperation() {
    epoch.current++;
    capabilitiesVersion.current++;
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

  async function cancelOperation() {
    invalidateOperation();
    const cancelGen = epoch.current;
    const previousFingerprint = capabilitiesRef.current?.fingerprint;
    try {
      await call('cancel_operation');
      if (cancelGen === epoch.current) {
        patchState({ notice: { tone: 'info', text: message('controller.operation.cancelled') } });
      }
    } catch (error) {
      if (cancelGen !== epoch.current) return;
      const errorNotice = {
        tone: 'error' as const,
        text: composedMessage('controller.operation.cancelFailed', { error: errorText(error) }),
      };
      field('notice')(errorNotice);
      // If an in-flight mutating operation (e.g. undo/redo/apply) committed before cancel
      // reached the session gate, `call('cancel_operation')` already refreshed capabilities
      // with the new fingerprint. Re-read authoritative workspace and projection state so
      // the frontend never stays on a stale clean state.
      const currentCaps = capabilitiesRef.current;
      if (currentCaps?.hasWorkspace && currentCaps.fingerprint !== previousFingerprint) {
        try {
          const view = await call('workspace_view');
          if (cancelGen !== epoch.current) return;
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
            notice: errorNotice,
          });
          const projection = await call('project_projection');
          if (cancelGen !== epoch.current) return;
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
          const filteredTabs = current.tabs.filter(
            (tab) =>
              tab.kind !== 'source' || (tab.sourceId !== undefined && sourceIds.has(tab.sourceId)),
          );
          const nextTabs = filteredTabs.length ? filteredTabs : [{ kind: 'architecture' as const }];
          const activeStillOpen = nextTabs.some(
            (tab) =>
              tab.kind === current.activeDocument.kind &&
              tab.sourceId === current.activeDocument.sourceId,
          );
          const nextActiveDocument = activeStillOpen ? current.activeDocument : nextTabs[0];
          patchState({
            projection,
            memberProjectPath: projection.projectPath,
            activeObjectId,
            activeFieldId,
            activeSourceId,
            objectSelection,
            tabs: nextTabs,
            activeDocument: nextActiveDocument,
            notice: errorNotice,
          });
          if (nextActiveDocument.kind === 'source' && nextActiveDocument.sourceId) {
            const sourceText = await call('read_project_source', {
              sourceId: nextActiveDocument.sourceId,
            });
            if (cancelGen !== epoch.current) return;
            patchState({ sourceText, activeSourceId: nextActiveDocument.sourceId });
          }
        } catch {
          if (cancelGen === epoch.current && !stateRef.current.workspace?.dirty) {
            patchState({ integrationSavePending: true, notice: errorNotice });
          }
        }
      }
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
