import { useEffect, useEffectEvent } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isMessage, message } from '../../i18n';
import type {
  ExternalReloadMode,
  TestbenchChannelMode,
  TestbenchTurnResult,
  UdsResponseView,
  VirtualEcuBridgeStartRequest,
  VirtualEcuBusOffRequest,
  VirtualEcuCanRequest,
  VirtualEcuComMRequest,
  VirtualEcuLinClearSlaveResponseRequest,
  VirtualEcuLinScheduleRequest,
  VirtualEcuLinSetSlaveResponseRequest,
  VirtualEcuLinWakeupRequest,
  VirtualEcuNmFrameRequest,
  VirtualEcuRxMuteRequest,
  VirtualEcuTraceReplayRequest,
  VirtualEcuUdsRequest,
} from '../../ipc/types';
import { isExternalSourceChangedError, type RunOperation } from '../../app/operationRunner';
import type { CapturedUdsEntryMeta, WorkbenchSession } from '../../app/session';
import { projectNeedsSave } from '../project/state';
import { errorText } from '../../shared/ui/forms';
import { native } from '../../ipc/native';
import {
  classifyDtcUdsResponse,
  parseSingleDidReadRequest,
  type TestbenchUnexpectedExitView,
  type WorkbenchTestbenchSnapshot,
} from './state';

export const TESTBENCH_SESSION_EXITED_EVENT = 'autra://testbench-session-exited';

interface Dependencies {
  run: RunOperation;
}

type SessionGuardBox = {
  seq: number;
  backendGen: number;
  retiredGenerations: Set<number>;
  retiredSessionIds: Set<string>;
  projectKey: string;
};

const fallbackGuardBySession = new WeakMap<WorkbenchSession, SessionGuardBox>();

function computeProjectKey(session: WorkbenchSession): string {
  const epoch = String(session.epoch?.current ?? 0);
  const projPath = session.stateRef.current.projection?.projectPath ?? '';
  const wsName = session.stateRef.current.workspace?.name ?? '';
  return `${epoch}\u0000${projPath}\u0000${wsName}`;
}

function parseProjectKey(key: string): {
  epoch: string;
  projectPath: string;
  workspaceName: string;
} {
  const [epoch = '0', projectPath = '', workspaceName = ''] = key.split('\u0000');
  return { epoch, projectPath, workspaceName };
}

function isSameProjectKey(prevKey: string, nextKey: string): boolean {
  if (!prevKey || prevKey === nextKey) return true;
  const a = parseProjectKey(prevKey);
  const b = parseProjectKey(nextKey);
  if (a.epoch !== b.epoch) return false;
  if (a.projectPath && b.projectPath && a.projectPath !== b.projectPath) return false;
  if (a.workspaceName && b.workspaceName && a.workspaceName !== b.workspaceName) return false;
  return true;
}

function mergeProjectKey(prevKey: string, nextKey: string): string {
  if (!prevKey || !isSameProjectKey(prevKey, nextKey)) return nextKey;
  const a = parseProjectKey(prevKey);
  const b = parseProjectKey(nextKey);
  return `${b.epoch}\u0000${b.projectPath || a.projectPath}\u0000${b.workspaceName || a.workspaceName}`;
}

function getSessionGuard(session: WorkbenchSession): SessionGuardBox {
  if (
    session.testbenchSessionSeq &&
    session.testbenchBackendGeneration &&
    session.testbenchRetiredGenerations &&
    session.testbenchRetiredSessionIds &&
    session.testbenchProjectKey
  ) {
    const seqRef = session.testbenchSessionSeq;
    const genRef = session.testbenchBackendGeneration;
    const retiredGenRef = session.testbenchRetiredGenerations;
    const retiredSidRef = session.testbenchRetiredSessionIds;
    const projectKeyRef = session.testbenchProjectKey;
    return {
      get seq() {
        return seqRef.current;
      },
      set seq(value: number) {
        seqRef.current = value;
      },
      get backendGen() {
        return genRef.current;
      },
      set backendGen(value: number) {
        genRef.current = value;
      },
      get retiredGenerations() {
        return retiredGenRef.current;
      },
      get retiredSessionIds() {
        return retiredSidRef.current;
      },
      get projectKey() {
        return projectKeyRef.current;
      },
      set projectKey(value: string) {
        projectKeyRef.current = value;
      },
    };
  }
  let box = fallbackGuardBySession.get(session);
  if (!box) {
    box = {
      seq: 0,
      backendGen: 0,
      retiredGenerations: new Set<number>(),
      retiredSessionIds: new Set<string>(),
      projectKey: '',
    };
    fallbackGuardBySession.set(session, box);
  }
  return box;
}

function isProcessExitErrorKey(key: string): boolean {
  return (
    key === 'backend.testbench.process_exited' || key === 'backend.execution.already_completed'
  );
}

function isTestbenchUnexpectedExitPayload(value: unknown): value is TestbenchUnexpectedExitView {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.generation === 'number' &&
    (candidate.sessionId === null ||
      candidate.sessionId === undefined ||
      typeof candidate.sessionId === 'string') &&
    candidate.error !== undefined &&
    candidate.error !== null
  );
}

function resolveCatalogExpectedBytes(
  response: UdsResponseView,
  snapshot: WorkbenchTestbenchSnapshot | null,
): number | null {
  const singleDid = parseSingleDidReadRequest(response.requestHex);
  if (singleDid === null) return null;
  const dids = snapshot?.catalog?.diagnostic?.dids ?? [];
  return dids.find((item) => item.did === singleDid)?.byteLength ?? null;
}

export function createTestbenchActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { run } = dependencies;
  const { call, stateRef, patchState } = session;
  const guard = getSessionGuard(session);
  const liveUdsMetaRef = session.liveUdsMeta ?? {
    current: new WeakMap<UdsResponseView, CapturedUdsEntryMeta>(),
  };

  function getLiveUdsMeta(): WeakMap<UdsResponseView, CapturedUdsEntryMeta> {
    if (!liveUdsMetaRef.current) {
      liveUdsMetaRef.current = new WeakMap<UdsResponseView, CapturedUdsEntryMeta>();
    }
    return liveUdsMetaRef.current;
  }

  function syncProjectGuard(): string {
    const nextKey = computeProjectKey(session);
    if (guard.projectKey && !isSameProjectKey(guard.projectKey, nextKey)) {
      guard.seq += 1;
      guard.backendGen = 0;
      guard.retiredGenerations.clear();
      guard.retiredSessionIds.clear();
      guard.projectKey = nextKey;
    } else {
      guard.projectKey = mergeProjectKey(guard.projectKey, nextKey);
    }
    return guard.projectKey;
  }

  function advanceSessionEpoch(): { opSeq: number; projectKey: string } {
    const projectKey = syncProjectGuard();
    guard.seq += 1;
    return { opSeq: guard.seq, projectKey };
  }

  function markRetired(gen: number | null | undefined, sessionId: string | null | undefined) {
    if (typeof gen === 'number' && gen > 0) {
      guard.retiredGenerations.add(gen);
      if (gen > guard.backendGen) guard.backendGen = gen;
    }
    if (sessionId) {
      guard.retiredSessionIds.add(sessionId);
    }
  }

  function acceptSnapshot(
    snapshot: WorkbenchTestbenchSnapshot,
    options?: {
      minGeneration?: number;
      requestGeneration?: number;
      requestSessionId?: string | null;
      allowNewSession?: boolean;
    },
  ): boolean {
    const gen = snapshot.sessionGeneration;
    const minGen = options?.minGeneration ?? 0;
    const reqGen = options?.requestGeneration ?? 0;
    const isRunningSnap = snapshot.state === 'running';

    if (typeof gen === 'number') {
      if (gen < minGen || gen < guard.backendGen) return false;
      if (isRunningSnap && guard.retiredGenerations.has(gen)) {
        return false;
      }
    } else if (isRunningSnap && !options?.allowNewSession) {
      if (reqGen > 0 && guard.retiredGenerations.has(reqGen)) return false;
      if (guard.backendGen > 0 && guard.retiredGenerations.has(guard.backendGen)) return false;
    }

    if (isRunningSnap) {
      const strictlyNewerGen = typeof gen === 'number' && gen > guard.backendGen;
      const allowReusedSid = Boolean(options?.allowNewSession && strictlyNewerGen);
      if (
        !allowReusedSid &&
        snapshot.sessionId &&
        guard.retiredSessionIds.has(snapshot.sessionId)
      ) {
        return false;
      }
      if (
        !options?.allowNewSession &&
        options?.requestSessionId &&
        guard.retiredSessionIds.has(options.requestSessionId)
      ) {
        return false;
      }
    }

    if (typeof gen === 'number' && gen > guard.backendGen) {
      guard.backendGen = gen;
    }
    if (!isRunningSnap) {
      if (snapshot.unexpectedExit) {
        markRetired(snapshot.unexpectedExit.generation, snapshot.unexpectedExit.sessionId);
        markRetired(gen, snapshot.sessionId);
        const prev = stateRef.current.testbenchSnapshot;
        if (prev?.state === 'running') {
          markRetired(prev.sessionGeneration, prev.sessionId);
        }
      } else if (typeof gen === 'number' && gen > 0) {
        markRetired(gen, snapshot.sessionId);
      }
    } else if (options?.allowNewSession && snapshot.sessionId) {
      // Newly started strictly newer session owns this sessionId cleanly.
      guard.retiredSessionIds.delete(snapshot.sessionId);
    }
    return true;
  }

  function withActiveGeneration(snapshot: WorkbenchTestbenchSnapshot): WorkbenchTestbenchSnapshot {
    if (typeof snapshot.sessionGeneration === 'number') {
      return snapshot;
    }
    if (guard.backendGen > 0) {
      return { ...snapshot, sessionGeneration: guard.backendGen };
    }
    return snapshot;
  }

  async function refreshTestbenchStatus() {
    if (!native || !stateRef.current.workspace || !session.capabilitiesRef.current?.hasWorkspace)
      return;
    const reqProjectKey = syncProjectGuard();
    const reqSeq = guard.seq;
    const reqGen = stateRef.current.testbenchSnapshot?.sessionGeneration ?? guard.backendGen;
    const reqSessionId = stateRef.current.testbenchSnapshot?.sessionId ?? null;
    try {
      const snapshot = (await call('testbench_status')) as WorkbenchTestbenchSnapshot;
      if (!snapshot || typeof snapshot !== 'object') return;
      if (!isSameProjectKey(reqProjectKey, computeProjectKey(session))) return;
      if (reqSeq !== guard.seq) return;
      if (
        !acceptSnapshot(snapshot, {
          minGeneration: reqGen,
          requestGeneration: reqGen,
          requestSessionId: reqSessionId,
        })
      ) {
        return;
      }
      const hasExternal =
        snapshot.staleReason === 'external_changes' || (snapshot.externalChanges?.length ?? 0) > 0;
      const unexpectedError =
        snapshot.state !== 'running' && snapshot.unexpectedExit
          ? errorText(snapshot.unexpectedExit.error)
          : null;
      const currentError = stateRef.current.testbenchError;
      const shouldClearStaleExitError =
        !unexpectedError && isMessage(currentError) && isProcessExitErrorKey(currentError.key);
      const currentDtcCtx = stateRef.current.testbenchDtcReadContext ?? null;
      const clearStaleDtcCtx = Boolean(
        currentDtcCtx &&
        (snapshot.state !== 'running' ||
          (currentDtcCtx.sessionId && snapshot.sessionId !== currentDtcCtx.sessionId)),
      );
      patchState({
        testbenchSnapshot: snapshot,
        ...(unexpectedError
          ? { testbenchError: unexpectedError }
          : hasExternal
            ? { testbenchError: null }
            : shouldClearStaleExitError
              ? { testbenchError: null }
              : {}),
        ...(clearStaleDtcCtx ? { testbenchDtcReadContext: null } : {}),
      });
    } catch {
      // Status refresh is opportunistic; explicit operations surface actionable errors.
    }
  }

  function handleSessionExitedEvent(payload: unknown) {
    if (!isTestbenchUnexpectedExitPayload(payload)) return;
    syncProjectGuard();
    const currentSnap = stateRef.current.testbenchSnapshot;
    const currentGen = currentSnap?.sessionGeneration ?? guard.backendGen;

    // Strict project/session matching: if there is no snapshot yet (e.g. just switched projects)
    // or the broadcast does not match the active session in this project, NEVER mutate local error
    // or generation state directly — only trigger an authoritative workspace-scoped status refresh.
    const matchesCurrentSession = (() => {
      if (!currentSnap) return false;
      if (payload.generation < guard.backendGen) return false;
      if (payload.sessionId) {
        return Boolean(currentSnap.sessionId && currentSnap.sessionId === payload.sessionId);
      }
      return (
        currentSnap.state === 'running' &&
        (currentSnap.sessionGeneration == null ||
          payload.generation >= currentSnap.sessionGeneration)
      );
    })();

    if (!matchesCurrentSession) {
      if (payload.generation >= guard.backendGen || !currentSnap) {
        void refreshTestbenchStatus();
      }
      return;
    }

    // Terminal retirement for both the running generation and the exit generation.
    markRetired(currentGen, currentSnap?.sessionId);
    markRetired(payload.generation, payload.sessionId);

    const normalizedExit: TestbenchUnexpectedExitView = {
      generation: payload.generation,
      sessionId: payload.sessionId ?? currentSnap?.sessionId ?? null,
      error: errorText(payload.error),
    };
    patchState({
      testbenchSnapshot: {
        ...currentSnap!,
        state: 'stopped',
        s3RemainingMs: null,
        activeSecurityLevel: 0,
        securityAttemptCount: 0,
        securityDelayRemainingMs: 0,
        securityLevelStates: [],
        bridgeStatus: null,
        sessionGeneration: payload.generation,
        unexpectedExit: normalizedExit,
      },
      testbenchError: normalizedExit.error,
      ...(stateRef.current.testbenchDtcReadContext ? { testbenchDtcReadContext: null } : {}),
    });
    void refreshTestbenchStatus();
  }

  function buildTestbenchEcu() {
    const { opSeq, projectKey: opProjectKey } = advanceSessionEpoch();
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.buildTestbench') },
      async () => {
        try {
          // One-click testbench rebuild always runs in an isolated managed work directory
          // so it never collides with or overwrites user delivery directories.
          return await call('build_testbench_ecu', {
            outputDirectory: null,
            buildDirectory: null,
          });
        } catch (error) {
          if (!isSameProjectKey(opProjectKey, computeProjectKey(session)) || opSeq !== guard.seq)
            throw error;
          if (isExternalSourceChangedError(error)) {
            const currentIssues = stateRef.current.integrationIssues ?? [];
            const cleanedIssues = currentIssues.filter((issue) => issue.code !== 'SOURCE_CHANGED');
            patchState({
              testbenchError: null,
              ...(cleanedIssues.length !== currentIssues.length
                ? { integrationIssues: cleanedIssues }
                : {}),
            });
            await refreshTestbenchStatus();
            return null;
          }
          patchState({ testbenchError: errorText(error) });
          void refreshTestbenchStatus();
          throw error;
        }
      },
      (report) => {
        if (
          !report ||
          !isSameProjectKey(opProjectKey, computeProjectKey(session)) ||
          opSeq !== guard.seq
        )
          return;
        const current = stateRef.current;
        const currentIssues = current.integrationIssues ?? [];
        const remainingConfigIssues = currentIssues.filter(
          (issue) =>
            issue.category !== 'tool' &&
            issue.code !== 'UNSAVED_CHANGES' &&
            issue.code !== 'SOURCE_CHANGED',
        );
        // Isolated managed testbench builds own only testbench state and transient tool errors;
        // formal Source Delivery artifacts (`generated`/`built`/`virtualResult`) and stage pills
        // must remain strictly isolated until the user runs delivery on the formal paths.
        const prevLiveHistory =
          current.testbenchUdsHistory.length > 0
            ? current.testbenchUdsHistory
            : current.testbenchSnapshot?.lastUds
              ? [current.testbenchSnapshot.lastUds]
              : [];
        const prevGeneration = current.testbenchBuildGeneration ?? 0;
        const prevFingerprint =
          current.testbenchBuildFingerprint ?? current.testbenchSnapshot?.sessionId ?? null;
        const archivedFromPrev = prevLiveHistory.map((response) => {
          const captured = getLiveUdsMeta().get(response);
          return {
            response,
            expectedBytes:
              captured !== undefined
                ? captured.expectedBytes
                : resolveCatalogExpectedBytes(response, current.testbenchSnapshot),
            buildGeneration: captured?.buildGeneration ?? prevGeneration,
            buildFingerprint: captured?.buildFingerprint ?? prevFingerprint,
          };
        });
        const nextHistorical = [
          ...archivedFromPrev,
          ...(current.testbenchHistoricalUdsHistory ?? []),
        ].slice(0, 30);
        patchState({
          testbenchSnapshot: report.snapshot,
          testbenchBuildLog: report.log,
          testbenchBuildGeneration: prevGeneration + 1,
          testbenchBuildFingerprint:
            report.planFingerprint ?? report.snapshot.sessionId ?? prevFingerprint,
          testbenchUdsHistory: [],
          testbenchHistoricalUdsHistory: nextHistorical,
          ...(current.testbenchDtcReadContext ? { testbenchDtcReadContext: null } : {}),
          testbenchError: null,
          testbenchRejection: null,
          testbenchExternalDiff: null,
          testbenchExternalDiffOpen: false,
          testbenchExternalUnsavedPromptOpen: false,
          ...(remainingConfigIssues.length !== currentIssues.length
            ? {
                integrationIssues: remainingConfigIssues,
                ...(remainingConfigIssues.length === 0 ? { integrationNotice: '' } : {}),
              }
            : {}),
          ...((current.operationIssues ?? []).length > 0 ? { operationIssues: [] } : {}),
        });
      },
    );
  }

  function inspectExternalSourceChanges() {
    patchState({ testbenchExternalUnsavedPromptOpen: false });
    void run(
      { kind: 'action', label: message('activity.inspectExternalSources') },
      async () => call('inspect_external_source_changes'),
      (check) => {
        patchState({
          testbenchExternalDiff: check,
          testbenchExternalDiffPath: check.changedFiles[0]?.path ?? '',
          testbenchExternalDiffOpen: true,
          testbenchExternalUnsavedPromptOpen: false,
        });
      },
    );
  }

  function closeExternalSourceDiff() {
    patchState({ testbenchExternalDiffOpen: false });
  }

  function selectExternalSourceDiffPath(path: string) {
    patchState({ testbenchExternalDiffPath: path });
  }

  function closeExternalUnsavedPrompt() {
    patchState({ testbenchExternalUnsavedPromptOpen: false });
  }

  async function reloadExternalSourcesAndMaybeRebuild(
    mode: ExternalReloadMode,
    rebuildAfter: boolean,
  ) {
    const isKeepInMemory = mode === 'keep_in_memory_edits';
    const opProjectKey = syncProjectGuard();
    // KeepInMemoryEdits does NOT stop/start/rebuild the virtual ECU session; avoid bumping
    // guard.seq so concurrent status refreshes and exit events are never discarded.
    const opSeq = isKeepInMemory ? guard.seq : advanceSessionEpoch().opSeq;
    const reqGen = stateRef.current.testbenchSnapshot?.sessionGeneration ?? guard.backendGen;
    const reqSessionId = stateRef.current.testbenchSnapshot?.sessionId ?? null;
    let shouldRebuild = false;
    let shouldRefreshStatus = false;
    await run(
      { kind: 'action', label: message('activity.reloadExternalSources') },
      async () => call('reload_external_sources', { mode }),
      (outcome) => {
        if (!isSameProjectKey(opProjectKey, computeProjectKey(session))) return;
        if (!isKeepInMemory && opSeq !== guard.seq) return;
        const current = stateRef.current;
        const currentSnap = current.testbenchSnapshot;
        const currentError = current.testbenchError;
        const currentIssues = current.integrationIssues ?? [];
        const remainingIssues = currentIssues.filter((issue) => issue.code !== 'SOURCE_CHANGED');
        const hasConfirmedExit = Boolean(
          currentSnap?.unexpectedExit ||
          (isMessage(currentError) && isProcessExitErrorKey(currentError.key)),
        );
        const sessionWasRetired = Boolean(
          (reqGen > 0 && guard.retiredGenerations.has(reqGen)) ||
          (reqSessionId && guard.retiredSessionIds.has(reqSessionId)) ||
          (outcome.snapshot.sessionId && guard.retiredSessionIds.has(outcome.snapshot.sessionId)),
        );

        // Decouple workspace/projection/external-conflict updates from virtual ECU session
        // lifecycle: un-generationed ExternalReloadOutcome.snapshot must NEVER overwrite an
        // existing session state or wipe confirmed abnormal-exit diagnostics.
        const preserveSessionState =
          isKeepInMemory ||
          outcome.keptUnsavedEdits ||
          hasConfirmedExit ||
          sessionWasRetired ||
          !rebuildAfter;

        let nextSnapshot: WorkbenchTestbenchSnapshot | null = currentSnap;
        let nextErrorPatch: { testbenchError?: typeof currentError } = {};

        if (preserveSessionState) {
          if (currentSnap) {
            nextSnapshot = {
              ...currentSnap,
              freshness: outcome.snapshot.freshness,
              staleReason: outcome.snapshot.staleReason,
              externalChanges: outcome.snapshot.externalChanges,
              catalog: outcome.snapshot.catalog ?? currentSnap.catalog,
            };
          } else if (
            acceptSnapshot(outcome.snapshot, {
              minGeneration: reqGen,
              requestGeneration: reqGen,
              requestSessionId: reqSessionId,
            })
          ) {
            nextSnapshot = outcome.snapshot;
          }
          // Preserve confirmed abnormal-exit error (and any error during KeepInMemoryEdits);
          // let the authoritative generation-guarded refresh reconcile session state.
          if (!hasConfirmedExit && !isKeepInMemory && !outcome.keptUnsavedEdits) {
            nextErrorPatch = { testbenchError: null };
          }
          shouldRefreshStatus = true;
        } else {
          // ReloadAll followed immediately by buildTestbenchEcu() with no confirmed exit:
          // accept stopped reload snapshot cleanly before launching managed rebuild.
          nextSnapshot = outcome.snapshot;
          nextErrorPatch = { testbenchError: null };
        }

        patchState({
          workspace: outcome.workspace,
          projection: outcome.projection,
          ...(nextSnapshot !== currentSnap ? { testbenchSnapshot: nextSnapshot } : {}),
          ...nextErrorPatch,
          testbenchRejection: null,
          testbenchExternalDiff: null,
          testbenchExternalDiffPath: '',
          testbenchExternalDiffOpen: false,
          testbenchExternalUnsavedPromptOpen: false,
          ...(remainingIssues.length !== currentIssues.length
            ? {
                integrationIssues: remainingIssues,
                ...(remainingIssues.length === 0 ? { integrationNotice: '' } : {}),
              }
            : {}),
          ...(outcome.keptUnsavedEdits
            ? {
                notice: {
                  tone: 'info',
                  text: message(
                    outcome.reloadedFiles.length > 0
                      ? 'editor.testbench.externalKeptNotice'
                      : 'editor.testbench.externalKeptNoAppReloadNotice',
                  ),
                },
              }
            : {}),
        });
        if (rebuildAfter && !outcome.keptUnsavedEdits) {
          shouldRebuild = true;
        }
      },
    );
    if (shouldRebuild) {
      buildTestbenchEcu();
    } else if (shouldRefreshStatus) {
      void refreshTestbenchStatus();
    }
  }

  function requestLoadExternalChangesAndRebuild() {
    const current = stateRef.current;
    const hasUnsaved =
      current.integrationUnapplied || current.changes.length > 0 || projectNeedsSave(current);
    if (hasUnsaved) {
      patchState({
        testbenchExternalDiffOpen: false,
        testbenchExternalUnsavedPromptOpen: true,
      });
      return;
    }
    void reloadExternalSourcesAndMaybeRebuild('reload_all', true);
  }

  function keepInMemoryEditsAndSyncExternalSources() {
    patchState({ testbenchExternalUnsavedPromptOpen: false });
    void reloadExternalSourcesAndMaybeRebuild('keep_in_memory_edits', false);
  }

  function startVirtualEcu() {
    const { opSeq, projectKey: opProjectKey } = advanceSessionEpoch();
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.startVirtualEcu') },
      async () => {
        try {
          return (await call('start_virtual_ecu')) as WorkbenchTestbenchSnapshot;
        } catch (error) {
          if (!isSameProjectKey(opProjectKey, computeProjectKey(session)) || opSeq !== guard.seq)
            throw error;
          if (isExternalSourceChangedError(error)) {
            patchState({ testbenchError: null });
            await refreshTestbenchStatus();
            return null;
          }
          patchState({ testbenchError: errorText(error) });
          void refreshTestbenchStatus();
          throw error;
        }
      },
      (snapshot) => {
        if (
          !snapshot ||
          !isSameProjectKey(opProjectKey, computeProjectKey(session)) ||
          opSeq !== guard.seq ||
          !acceptSnapshot(snapshot, { allowNewSession: true })
        ) {
          return;
        }
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
          testbenchClearedBeforeId: 0,
          testbenchUdsHistory: [],
          ...(stateRef.current.testbenchDtcReadContext ? { testbenchDtcReadContext: null } : {}),
        });
      },
    );
  }

  function restartVirtualEcu(preserveNvStore: boolean) {
    const { opSeq, projectKey: opProjectKey } = advanceSessionEpoch();
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.restartVirtualEcu') },
      async () => {
        try {
          return (await call('restart_virtual_ecu', {
            preserveNvStore,
          })) as WorkbenchTestbenchSnapshot;
        } catch (error) {
          if (!isSameProjectKey(opProjectKey, computeProjectKey(session)) || opSeq !== guard.seq)
            throw error;
          if (isExternalSourceChangedError(error)) {
            patchState({ testbenchError: null });
            await refreshTestbenchStatus();
            return null;
          }
          patchState({ testbenchError: errorText(error) });
          void refreshTestbenchStatus();
          throw error;
        }
      },
      (snapshot) => {
        if (
          !snapshot ||
          !isSameProjectKey(opProjectKey, computeProjectKey(session)) ||
          opSeq !== guard.seq ||
          !acceptSnapshot(snapshot, { allowNewSession: true })
        ) {
          return;
        }
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
          testbenchUdsHistory: [],
          ...(stateRef.current.testbenchDtcReadContext ? { testbenchDtcReadContext: null } : {}),
        });
      },
    );
  }

  function stopVirtualEcu() {
    const prevSnap = stateRef.current.testbenchSnapshot;
    const prevGen = prevSnap?.sessionGeneration ?? guard.backendGen;
    const prevSessionId = prevSnap?.sessionId ?? null;
    const { opSeq, projectKey: opProjectKey } = advanceSessionEpoch();
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stopVirtualEcu') },
      async () => {
        try {
          return (await call('stop_virtual_ecu')) as WorkbenchTestbenchSnapshot;
        } catch (error) {
          if (isSameProjectKey(opProjectKey, computeProjectKey(session)) && opSeq === guard.seq) {
            patchState({ testbenchError: errorText(error) });
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (snapshot) => {
        if (
          !isSameProjectKey(opProjectKey, computeProjectKey(session)) ||
          opSeq !== guard.seq ||
          !acceptSnapshot(snapshot)
        ) {
          return;
        }
        markRetired(prevGen, prevSessionId);
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
          ...(stateRef.current.testbenchDtcReadContext ? { testbenchDtcReadContext: null } : {}),
        });
      },
    );
  }

  function runTurnCommand(labelKey: string, invoke: () => Promise<TestbenchTurnResult>) {
    const turnProjectKey = syncProjectGuard();
    const turnSeq = guard.seq;
    const turnGen = stateRef.current.testbenchSnapshot?.sessionGeneration ?? guard.backendGen;
    const turnSessionId = stateRef.current.testbenchSnapshot?.sessionId ?? null;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message(labelKey) },
      async () => {
        try {
          return await invoke();
        } catch (error) {
          if (
            isSameProjectKey(turnProjectKey, computeProjectKey(session)) &&
            turnSeq === guard.seq
          ) {
            const alreadyRetiredWithExit = Boolean(
              turnGen > 0 &&
              guard.retiredGenerations.has(turnGen) &&
              stateRef.current.testbenchSnapshot?.unexpectedExit,
            );
            if (!alreadyRetiredWithExit) {
              patchState({ testbenchError: errorText(error) });
            }
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (result) => {
        if (!result || !result.snapshot) return;
        if (!isSameProjectKey(turnProjectKey, computeProjectKey(session)) || turnSeq !== guard.seq)
          return;
        if (
          !acceptSnapshot(result.snapshot, {
            minGeneration: turnGen,
            requestGeneration: turnGen,
            requestSessionId: turnSessionId,
          })
        ) {
          return;
        }
        patchState({
          testbenchSnapshot: withActiveGeneration(result.snapshot),
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function runUdsTurnCommand(
    labelKey: string,
    invoke: () => Promise<TestbenchTurnResult>,
    fallbackRequestHex?: string,
  ) {
    const turnProjectKey = syncProjectGuard();
    const turnSeq = guard.seq;
    const turnGen = stateRef.current.testbenchSnapshot?.sessionGeneration ?? guard.backendGen;
    const turnSessionId = stateRef.current.testbenchSnapshot?.sessionId ?? null;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message(labelKey) },
      async () => {
        try {
          return await invoke();
        } catch (error) {
          if (
            isSameProjectKey(turnProjectKey, computeProjectKey(session)) &&
            turnSeq === guard.seq
          ) {
            const alreadyRetiredWithExit = Boolean(
              turnGen > 0 &&
              guard.retiredGenerations.has(turnGen) &&
              stateRef.current.testbenchSnapshot?.unexpectedExit,
            );
            if (!alreadyRetiredWithExit) {
              patchState({ testbenchError: errorText(error) });
            }
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (result) => {
        if (!result || !result.snapshot) return;
        if (!isSameProjectKey(turnProjectKey, computeProjectKey(session)) || turnSeq !== guard.seq)
          return;
        if (
          !acceptSnapshot(result.snapshot, {
            minGeneration: turnGen,
            requestGeneration: turnGen,
            requestSessionId: turnSessionId,
          })
        ) {
          return;
        }
        const current = stateRef.current;
        if (result.udsResponse) {
          getLiveUdsMeta().set(result.udsResponse, {
            expectedBytes: resolveCatalogExpectedBytes(
              result.udsResponse,
              result.snapshot ?? current.testbenchSnapshot,
            ),
            buildGeneration: current.testbenchBuildGeneration ?? 0,
            buildFingerprint:
              current.testbenchBuildFingerprint ??
              result.snapshot?.sessionId ??
              current.testbenchSnapshot?.sessionId ??
              null,
          });
        }
        const prev = current.testbenchUdsHistory;
        const nextHistory = result.udsResponse ? [result.udsResponse, ...prev].slice(0, 30) : prev;
        const queriedEpochMs =
          result.snapshot?.runtimeObservation?.dtcSummary?.queriedEpochMs ?? null;
        const nextDtcCtx = classifyDtcUdsResponse(
          result.udsResponse?.requestHex ?? fallbackRequestHex,
          result.udsResponse,
          queriedEpochMs,
          result.snapshot?.sessionId ?? current.testbenchSnapshot?.sessionId ?? null,
        );
        patchState({
          testbenchSnapshot: withActiveGeneration(result.snapshot),
          testbenchRejection: result.rejection,
          testbenchError: null,
          testbenchUdsHistory: nextHistory,
          ...(nextDtcCtx ? { testbenchDtcReadContext: nextDtcCtx } : {}),
        });
      },
    );
  }

  function sendVirtualEcuCan(request: VirtualEcuCanRequest) {
    runTurnCommand('activity.sendCanFrame', () => call('virtual_ecu_send_can', { request }));
  }

  function sendVirtualEcuUds(request: VirtualEcuUdsRequest) {
    runUdsTurnCommand(
      'activity.sendUdsRequest',
      () => call('virtual_ecu_send_uds', { request }),
      request.requestHex,
    );
  }

  function stepVirtualEcu(advanceMs: number) {
    runTurnCommand('activity.stepVirtualEcu', () => call('virtual_ecu_step', { advanceMs }));
  }

  function setVirtualEcuChannelMode(channelId: number, mode: TestbenchChannelMode) {
    runTurnCommand('activity.setChannelMode', () =>
      call('virtual_ecu_set_mode', { channelId, mode }),
    );
  }

  function setVirtualEcuComMRequest(request: VirtualEcuComMRequest) {
    runTurnCommand('activity.setComMRequest', () =>
      call('virtual_ecu_set_comm_request', { request }),
    );
  }

  function injectVirtualEcuNmFrame(request: VirtualEcuNmFrameRequest) {
    runTurnCommand('activity.injectNmFrame', () =>
      call('virtual_ecu_inject_nm_frame', { request }),
    );
  }

  function injectVirtualEcuBusOff(request: VirtualEcuBusOffRequest) {
    runTurnCommand('activity.injectBusOff', () => call('virtual_ecu_inject_bus_off', { request }));
  }

  function setVirtualEcuRxMute(request: VirtualEcuRxMuteRequest) {
    runTurnCommand('activity.setRxMute', () => call('virtual_ecu_set_rx_mute', { request }));
  }

  function refreshVirtualEcuDtcs() {
    runUdsTurnCommand('activity.refreshDtcs', () => call('virtual_ecu_refresh_dtcs'), '19 02 FF');
  }

  function replayVirtualEcuTrace(request: VirtualEcuTraceReplayRequest) {
    runTurnCommand('activity.replayTrace', () => call('virtual_ecu_replay_trace', { request }));
  }

  function startVirtualEcuBridge(request: VirtualEcuBridgeStartRequest) {
    const turnProjectKey = syncProjectGuard();
    const turnSeq = guard.seq;
    const turnGen = stateRef.current.testbenchSnapshot?.sessionGeneration ?? guard.backendGen;
    const turnSessionId = stateRef.current.testbenchSnapshot?.sessionId ?? null;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.startBridge') },
      async () => {
        try {
          return await call('virtual_ecu_start_bridge', { request });
        } catch (error) {
          if (
            isSameProjectKey(turnProjectKey, computeProjectKey(session)) &&
            turnSeq === guard.seq
          ) {
            const alreadyRetiredWithExit = Boolean(
              turnGen > 0 &&
              guard.retiredGenerations.has(turnGen) &&
              stateRef.current.testbenchSnapshot?.unexpectedExit,
            );
            if (!alreadyRetiredWithExit) {
              patchState({ testbenchError: errorText(error) });
            }
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (snapshot) => {
        if (!snapshot) return;
        if (!isSameProjectKey(turnProjectKey, computeProjectKey(session)) || turnSeq !== guard.seq)
          return;
        if (
          !acceptSnapshot(snapshot, {
            minGeneration: turnGen,
            requestGeneration: turnGen,
            requestSessionId: turnSessionId,
          })
        ) {
          return;
        }
        patchState({
          testbenchSnapshot: withActiveGeneration(snapshot),
          testbenchError: null,
          testbenchRejection: null,
        });
      },
    );
  }

  function stopVirtualEcuBridge() {
    const turnProjectKey = syncProjectGuard();
    const turnSeq = guard.seq;
    const turnGen = stateRef.current.testbenchSnapshot?.sessionGeneration ?? guard.backendGen;
    const turnSessionId = stateRef.current.testbenchSnapshot?.sessionId ?? null;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stopBridge') },
      async () => {
        try {
          return await call('virtual_ecu_stop_bridge');
        } catch (error) {
          if (
            isSameProjectKey(turnProjectKey, computeProjectKey(session)) &&
            turnSeq === guard.seq
          ) {
            const alreadyRetiredWithExit = Boolean(
              turnGen > 0 &&
              guard.retiredGenerations.has(turnGen) &&
              stateRef.current.testbenchSnapshot?.unexpectedExit,
            );
            if (!alreadyRetiredWithExit) {
              patchState({ testbenchError: errorText(error) });
            }
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (snapshot) => {
        if (!snapshot) return;
        if (!isSameProjectKey(turnProjectKey, computeProjectKey(session)) || turnSeq !== guard.seq)
          return;
        if (
          !acceptSnapshot(snapshot, {
            minGeneration: turnGen,
            requestGeneration: turnGen,
            requestSessionId: turnSessionId,
          })
        ) {
          return;
        }
        patchState({
          testbenchSnapshot: withActiveGeneration(snapshot),
          testbenchError: null,
          testbenchRejection: null,
        });
      },
    );
  }

  function setVirtualEcuLinSlaveResponse(request: VirtualEcuLinSetSlaveResponseRequest) {
    runTurnCommand('activity.setLinSlaveResponse', () =>
      call('virtual_ecu_lin_set_slave_response', { request }),
    );
  }

  function clearVirtualEcuLinSlaveResponse(request: VirtualEcuLinClearSlaveResponseRequest) {
    runTurnCommand('activity.clearLinSlaveResponse', () =>
      call('virtual_ecu_lin_clear_slave_response', { request }),
    );
  }

  function triggerVirtualEcuLinWakeup(request: VirtualEcuLinWakeupRequest) {
    runTurnCommand('activity.triggerLinWakeup', () =>
      call('virtual_ecu_lin_trigger_wakeup', { request }),
    );
  }

  function requestVirtualEcuLinSchedule(request: VirtualEcuLinScheduleRequest) {
    runTurnCommand('activity.requestLinSchedule', () =>
      call('virtual_ecu_lin_request_schedule', { request }),
    );
  }

  function clearTestbenchTraces() {
    const traces = stateRef.current.testbenchSnapshot?.traces ?? [];
    const lastId = traces.length ? traces[traces.length - 1]!.id : 0;
    patchState({ testbenchClearedBeforeId: lastId });
  }

  return {
    refreshTestbenchStatus,
    handleSessionExitedEvent,
    buildTestbenchEcu,
    inspectExternalSourceChanges,
    closeExternalSourceDiff,
    selectExternalSourceDiffPath,
    closeExternalUnsavedPrompt,
    requestLoadExternalChangesAndRebuild,
    keepInMemoryEditsAndSyncExternalSources,
    startVirtualEcu,
    restartVirtualEcu,
    stopVirtualEcu,
    sendVirtualEcuCan,
    sendVirtualEcuUds,
    stepVirtualEcu,
    setVirtualEcuChannelMode,
    setVirtualEcuComMRequest,
    injectVirtualEcuNmFrame,
    injectVirtualEcuBusOff,
    setVirtualEcuRxMute,
    refreshVirtualEcuDtcs,
    replayVirtualEcuTrace,
    startVirtualEcuBridge,
    stopVirtualEcuBridge,
    setVirtualEcuLinSlaveResponse,
    clearVirtualEcuLinSlaveResponse,
    triggerVirtualEcuLinWakeup,
    requestVirtualEcuLinSchedule,
    clearTestbenchTraces,
  };
}

export function useSyncTestbenchStatus(
  session: WorkbenchSession,
  refreshTestbenchStatus: () => Promise<void>,
  onSessionExited?: (payload: unknown) => void,
) {
  const { workspace, activeDocument, capabilities, testbenchSnapshot } = session.state;
  const fingerprint = capabilities?.fingerprint ?? '';
  const dirty = workspace?.dirty ?? false;
  const ecuRunning = testbenchSnapshot?.state === 'running';
  const bridgeRunning = Boolean(testbenchSnapshot?.bridgeStatus?.running);
  const shouldPoll = (activeDocument.kind === 'testbench' && bridgeRunning) || ecuRunning;
  const syncOnTestbench = useEffectEvent(() => {
    if (!native || !workspace) return;
    void refreshTestbenchStatus();
  });
  const syncExistingSnapshot = useEffectEvent(() => {
    if (!native || !workspace || activeDocument.kind === 'testbench') return;
    if (!session.stateRef.current.testbenchSnapshot) return;
    void refreshTestbenchStatus();
  });
  useEffect(() => {
    if (activeDocument.kind !== 'testbench') return;
    syncOnTestbench();
  }, [workspace, activeDocument.kind, fingerprint, dirty]);
  useEffect(() => {
    syncExistingSnapshot();
  }, [workspace, fingerprint, dirty]);
  const syncOnFocusOrVisible = useEffectEvent(() => {
    if (document.visibilityState === 'hidden') return;
    if (!session.stateRef.current.busy) {
      void refreshTestbenchStatus();
    }
  });
  const pollBridgeStatus = useEffectEvent(() => {
    if (!session.stateRef.current.busy) {
      void refreshTestbenchStatus();
    }
  });
  const handleExitedEvent = useEffectEvent((payload: unknown) => {
    if (onSessionExited) {
      onSessionExited(payload);
    } else {
      void refreshTestbenchStatus();
    }
  });
  useEffect(() => {
    if (!native || !workspace || activeDocument.kind !== 'testbench') return;
    const onFocusOrVisible = () => {
      syncOnFocusOrVisible();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [workspace, activeDocument.kind]);
  useEffect(() => {
    if (!native || !workspace || !shouldPoll) return;
    const timer = window.setInterval(() => {
      pollBridgeStatus();
    }, 600);
    return () => window.clearInterval(timer);
  }, [workspace, shouldPoll]);
  const hasWorkspace = Boolean(workspace);
  useEffect(() => {
    if (!native || !hasWorkspace) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void Promise.resolve()
      .then(() =>
        listen(TESTBENCH_SESSION_EXITED_EVENT, (event) => {
          if (!active) return;
          handleExitedEvent(event.payload);
        }),
      )
      .then((dispose) => {
        if (!active) dispose();
        else unlisten = dispose;
      })
      .catch(() => {
        // Ignore in mocked test environments without a Tauri event bridge.
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [hasWorkspace]);
}
