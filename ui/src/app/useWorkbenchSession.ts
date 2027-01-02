import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { composedMessage, message, ProductError } from '../i18n';
import type { Text } from '../i18n';
import { invoke } from '../ipc';
import {
  COMPACT_PROJECTION_COMMANDS,
  extractReplyProjection,
  hydrateCapabilities,
  hydrateIpcResultAsync,
  isMissingDefinitionTemplatesError,
  pinCachedDefinitionTemplates,
  type PinnedDefinitionTemplates,
} from '../ipc/hydrateProjection';
import { indexProjectionAsync } from '../features/views/model/shared';
import { projectionBaselineAsync } from '../features/project/state';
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

function shallowJsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Checks whether two `WorkbenchCapabilities` snapshots carry identical UI-visible state.
 * Read-only IPC commands (`inspect_integration`, `gateway_projection`, `read_project_source`)
 * return a fresh JSON object whose fields match the previous snapshot; skipping redundant
 * `patchState({ capabilities })` avoids full-app synchronous React re-renders.
 */
function areCapabilitiesEqual(
  previous: WorkbenchCapabilities | null,
  next: WorkbenchCapabilities,
): boolean {
  if (!previous) return false;
  if (previous === next) return true;
  if (
    previous.fingerprint !== next.fingerprint ||
    previous.definitionFingerprint !== next.definitionFingerprint ||
    previous.target !== next.target ||
    previous.deliveryMode !== next.deliveryMode ||
    previous.withAppTests !== next.withAppTests ||
    previous.nativeExecution !== next.nativeExecution ||
    previous.hasWorkspace !== next.hasWorkspace ||
    previous.canUndo !== next.canUndo ||
    previous.canRedo !== next.canRedo ||
    previous.appearance !== next.appearance ||
    previous.language !== next.language ||
    previous.appVersion !== next.appVersion ||
    previous.updateChannel !== next.updateChannel ||
    previous.updaterConfigured !== next.updaterConfigured ||
    previous.verificationMode !== next.verificationMode ||
    previous.autoReopenLastProject !== next.autoReopenLastProject ||
    previous.hasPendingExternalOpen !== next.hasPendingExternalOpen
  ) {
    return false;
  }
  const prevSha = previous.ruleSetIdentity?.sha256 ?? null;
  const nextSha = next.ruleSetIdentity?.sha256 ?? null;
  if (prevSha !== nextSha) return false;
  if (
    (previous.ruleCoverage?.length ?? 0) !== (next.ruleCoverage?.length ?? 0) ||
    previous.ruleCoverage !== next.ruleCoverage
  ) {
    return false;
  }
  return (
    shallowJsonEqual(previous.operation, next.operation) &&
    shallowJsonEqual(previous.undoLabel, next.undoLabel) &&
    shallowJsonEqual(previous.redoLabel, next.redoLabel) &&
    shallowJsonEqual(previous.actions, next.actions) &&
    shallowJsonEqual(previous.toolError, next.toolError) &&
    shallowJsonEqual(previous.ruleError, next.ruleError) &&
    shallowJsonEqual(previous.settingsError, next.settingsError) &&
    shallowJsonEqual(previous.dialogDirectories, next.dialogDirectories) &&
    shallowJsonEqual(previous.projectPaths, next.projectPaths) &&
    shallowJsonEqual(previous.recentProjects, next.recentProjects) &&
    shallowJsonEqual(previous.executionTools, next.executionTools) &&
    shallowJsonEqual(previous.configuredExecutionTools, next.configuredExecutionTools) &&
    shallowJsonEqual(previous.environmentOverrides, next.environmentOverrides)
  );
}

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
  const patchStateQuiet = useCallback(
    (patch: Partial<WorkbenchState>) => {
      stateRef.current = store.patchQuiet(patch);
    },
    [store],
  );
  const batchState = useCallback(<T>(fn: () => T) => store.batch(fn), [store]);
  const flushState = useCallback(() => store.flush(), [store]);
  const deferCapabilitiesFlush = useRef(false);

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
  const sourceReadSeq = useRef(0);
  const dbcInspectSeq = useRef(0);
  const dbcPreviewSeq = useRef(0);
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
      // Preserve cached ruleCoverage across compact Reply<T> payloads for the same rule set.
      const normalizedCapabilities =
        previous &&
        previous.ruleCoverage?.length > 0 &&
        (!capabilities.ruleCoverage || capabilities.ruleCoverage.length === 0) &&
        previous.ruleSetIdentity?.sha256 &&
        previous.ruleSetIdentity.sha256 === capabilities.ruleSetIdentity?.sha256
          ? { ...capabilities, ruleCoverage: previous.ruleCoverage }
          : capabilities;
      if (
        previous &&
        isStrictlyOlderFingerprint(normalizedCapabilities.fingerprint, previous.fingerprint)
      ) {
        return false;
      }
      // A transient capabilities snapshot captured while a concurrent backend
      // operation was active (`operation !== null`, which temporarily disables
      // `edit`/`save`/`validate`) must not clobber an idle snapshot of the
      // same fingerprint/definitionFingerprint when an out-of-order read reply
      // (such as `project_projection`) arrives after that operation finishes.
      if (
        previous &&
        previous.fingerprint === normalizedCapabilities.fingerprint &&
        previous.definitionFingerprint === normalizedCapabilities.definitionFingerprint &&
        previous.operation === null &&
        normalizedCapabilities.operation !== null
      ) {
        if (options?.patch && Object.keys(options.patch).length > 0) {
          patchState(options.patch);
        }
        return false;
      }
      const emitPatch = deferCapabilitiesFlush.current ? patchStateQuiet : patchState;
      if (areCapabilitiesEqual(previous, normalizedCapabilities)) {
        if (options?.patch && Object.keys(options.patch).length > 0) {
          emitPatch(options.patch);
        }
        return true;
      }
      capabilitiesVersion.current++;
      capabilitiesRef.current = normalizedCapabilities;
      emitPatch({
        capabilities: normalizedCapabilities,
        buildTarget: normalizedCapabilities.target,
        deliveryMode: normalizedCapabilities.deliveryMode ?? 'standalone-virtual-ecu',
        withAppTests: Boolean(normalizedCapabilities.withAppTests),
        ...(options?.patch ?? {}),
      });
      return true;
    },
    [patchState, patchStateQuiet],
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
      .then((rawCapabilities) => {
        if (!live) return;
        const capabilities = hydrateCapabilities(rawCapabilities);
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
      const pinnedTemplates =
        COMPACT_PROJECTION_COMMANDS.has(command) && !('knownDefinitionFingerprint' in payload)
          ? pinCachedDefinitionTemplates(capabilities.definitionFingerprint)
          : null;
      const requestPayload = pinnedTemplates
        ? { ...payload, fingerprint, knownDefinitionFingerprint: pinnedTemplates.fingerprint }
        : { ...payload, fingerprint };
      const rawReply = await invoke(
        command,
        requestPayload as CommandMap[WorkbenchCommand]['args'],
      );
      const rawVal: unknown = rawReply?.value;
      const rawProj = (
        rawVal && typeof rawVal === 'object' && 'projection' in rawVal
          ? (rawVal as { projection?: Record<string, unknown> }).projection
          : rawVal && typeof rawVal === 'object'
            ? rawVal
            : null
      ) as Record<string, unknown> | null;
      const hadCompactPayload = Boolean(rawProj?.compact);
      const isCancelled = () => generation !== epoch.current;
      let reply: typeof rawReply;
      try {
        reply = await hydrateIpcResultAsync(command, rawReply, {
          budgetMs: 6,
          isCancelled,
          pinnedTemplates,
        });
      } catch (hydrationError) {
        if (!isMissingDefinitionTemplatesError(hydrationError)) {
          throw hydrationError;
        }
        if (isCancelled()) {
          if (silentRead) throw new StaleDeliverySupersededError();
          throw new ProductError(message('controller.error.staleDelivery'));
        }
        if (rawReply.inputFingerprint !== fingerprint) {
          throw new ProductError(message('controller.error.staleDelivery'));
        }
        const recoveryFingerprint = rawReply.capabilities?.fingerprint || fingerprint;
        const currentFpBeforeRecovery = capabilitiesRef.current?.fingerprint ?? null;
        if (isStrictlyOlderFingerprint(recoveryFingerprint, currentFpBeforeRecovery)) {
          throw new StaleDeliverySupersededError();
        }
        // Safe read-only recovery: fetch full definition templates via read-only
        // `project_projection` WITHOUT `knownDefinitionFingerprint`. Never replay
        // the original command (which may be a mutating write such as DBC import).
        const recoveryRaw = await invoke('project_projection', {
          fingerprint: recoveryFingerprint,
        });
        const hydratedRecovery = await hydrateIpcResultAsync('project_projection', recoveryRaw, {
          budgetMs: 6,
          isCancelled,
        });
        if (isCancelled()) {
          if (silentRead) throw new StaleDeliverySupersededError();
          throw new ProductError(message('controller.error.staleDelivery'));
        }
        const recoveryProjection = extractReplyProjection(hydratedRecovery);
        if (
          !recoveryProjection ||
          recoveryProjection.definitionFingerprint !== hydrationError.definitionFingerprint
        ) {
          throw hydrationError;
        }
        const recoveredPin: PinnedDefinitionTemplates = {
          fingerprint: recoveryProjection.definitionFingerprint,
          templates: recoveryProjection.definitionTemplates ?? {},
        };
        if (command === 'project_projection' && hydratedRecovery.inputFingerprint === fingerprint) {
          reply = hydratedRecovery as unknown as typeof rawReply;
        } else {
          reply = await hydrateIpcResultAsync(command, rawReply, {
            budgetMs: 6,
            isCancelled,
            pinnedTemplates: recoveredPin,
          });
        }
      }
      if (isCancelled()) {
        if (silentRead) throw new StaleDeliverySupersededError();
        throw new ProductError(message('controller.error.staleDelivery'));
      }
      if (hadCompactPayload) {
        const hydratedProjection = extractReplyProjection(reply);
        if (hydratedProjection && hydratedProjection.fields.length >= 500) {
          await indexProjectionAsync(hydratedProjection, {
            budgetMs: 6,
            isCancelled,
          });
          if (!isCancelled() && !hydratedProjection.dirty) {
            await projectionBaselineAsync(hydratedProjection, {
              budgetMs: 6,
              isCancelled,
            });
          }
        }
      }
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
      const outcome: 'not_applicable' | 'failed' | 'done' = isNotApplicable
        ? 'not_applicable'
        : failed
          ? 'failed'
          : 'done';
      if (shouldRecordOperationLog(command, outcome)) {
        const logUpdate = {
          operationLog: [...stateRef.current.operationLog, { command, outcome, detail }],
        };
        if (deferCapabilitiesFlush.current) patchStateQuiet(logUpdate);
        else patchState(logUpdate);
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
          const current = hydrateCapabilities(await invoke('workbench_capabilities'));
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
    sourceReadSeq.current++;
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
      remediationPreview: null,
      remediationPreviewError: null,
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
    sourceReadSeq,
    dbcInspectSeq,
    dbcPreviewSeq,
    liveUdsMeta,
    pendingGuard,
    pendingReplacement,
    changeConfirmation,
    catalogDecision,
    deferCapabilitiesFlush,
    field,
    patchState,
    batchState,
    flushState,
    call,
    invalidateOperation,
    cancelOperation,
  };
}
