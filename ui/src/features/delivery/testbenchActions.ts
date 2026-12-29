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
};

const fallbackGuardBySession = new WeakMap<WorkbenchSession, SessionGuardBox>();

function getSessionGuard(session: WorkbenchSession): SessionGuardBox {
  if (session.testbenchSessionSeq && session.testbenchBackendGeneration) {
    const seqRef = session.testbenchSessionSeq;
    const genRef = session.testbenchBackendGeneration;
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
    };
  }
  let box = fallbackGuardBySession.get(session);
  if (!box) {
    box = { seq: 0, backendGen: 0 };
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

  function advanceSessionEpoch(): number {
    guard.seq += 1;
    return guard.seq;
  }

  function acceptSnapshotGeneration(snapshot: WorkbenchTestbenchSnapshot): boolean {
    const gen = snapshot.sessionGeneration;
    if (typeof gen === 'number') {
      if (gen < guard.backendGen) return false;
      if (gen > guard.backendGen) guard.backendGen = gen;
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
    const reqSeq = guard.seq;
    const reqGen = guard.backendGen;
    try {
      const snapshot = (await call('testbench_status')) as WorkbenchTestbenchSnapshot;
      if (!snapshot || typeof snapshot !== 'object') return;
      if (reqSeq !== guard.seq) return;
      if (typeof snapshot.sessionGeneration === 'number' && snapshot.sessionGeneration < reqGen) {
        return;
      }
      if (!acceptSnapshotGeneration(snapshot)) return;
      const hasExternal =
        snapshot.staleReason === 'external_changes' || (snapshot.externalChanges?.length ?? 0) > 0;
      const unexpectedError =
        !hasExternal && snapshot.state !== 'running' && snapshot.unexpectedExit
          ? errorText(snapshot.unexpectedExit.error)
          : null;
      const currentError = stateRef.current.testbenchError;
      const shouldClearStaleExitError =
        !hasExternal &&
        !unexpectedError &&
        isMessage(currentError) &&
        isProcessExitErrorKey(currentError.key);
      patchState({
        testbenchSnapshot: snapshot,
        ...(hasExternal
          ? { testbenchError: null }
          : unexpectedError
            ? { testbenchError: unexpectedError }
            : shouldClearStaleExitError
              ? { testbenchError: null }
              : {}),
      });
    } catch {
      // Status refresh is opportunistic; explicit operations surface actionable errors.
    }
  }

  function handleSessionExitedEvent(payload: unknown) {
    if (!isTestbenchUnexpectedExitPayload(payload)) return;
    if (payload.generation < guard.backendGen) return;
    const currentSnap = stateRef.current.testbenchSnapshot;
    if (
      currentSnap?.state === 'running' &&
      currentSnap.sessionId &&
      payload.sessionId &&
      currentSnap.sessionId !== payload.sessionId
    ) {
      return;
    }
    guard.backendGen = Math.max(guard.backendGen, payload.generation);
    const normalizedExit: TestbenchUnexpectedExitView = {
      generation: payload.generation,
      sessionId: payload.sessionId ?? null,
      error: errorText(payload.error),
    };
    const hasExternal = Boolean(
      currentSnap &&
      (currentSnap.staleReason === 'external_changes' ||
        (currentSnap.externalChanges?.length ?? 0) > 0),
    );
    if (currentSnap) {
      patchState({
        testbenchSnapshot: {
          ...currentSnap,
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
        ...(hasExternal ? {} : { testbenchError: normalizedExit.error }),
      });
    } else if (!hasExternal) {
      patchState({ testbenchError: normalizedExit.error });
    }
    void refreshTestbenchStatus();
  }

  function buildTestbenchEcu() {
    const opSeq = advanceSessionEpoch();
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
          if (opSeq !== guard.seq) throw error;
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
        if (!report || opSeq !== guard.seq) return;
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
    const opSeq = advanceSessionEpoch();
    let shouldRebuild = false;
    await run(
      { kind: 'action', label: message('activity.reloadExternalSources') },
      async () => call('reload_external_sources', { mode }),
      (outcome) => {
        if (opSeq !== guard.seq) return;
        const currentIssues = stateRef.current.integrationIssues ?? [];
        const remainingIssues = currentIssues.filter((issue) => issue.code !== 'SOURCE_CHANGED');
        patchState({
          workspace: outcome.workspace,
          projection: outcome.projection,
          testbenchSnapshot: outcome.snapshot,
          testbenchError: null,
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
    const opSeq = advanceSessionEpoch();
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.startVirtualEcu') },
      async () => {
        try {
          return (await call('start_virtual_ecu')) as WorkbenchTestbenchSnapshot;
        } catch (error) {
          if (opSeq !== guard.seq) throw error;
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
        if (!snapshot || opSeq !== guard.seq || !acceptSnapshotGeneration(snapshot)) return;
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
          testbenchClearedBeforeId: 0,
          testbenchUdsHistory: [],
        });
      },
    );
  }

  function restartVirtualEcu(preserveNvStore: boolean) {
    const opSeq = advanceSessionEpoch();
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.restartVirtualEcu') },
      async () => {
        try {
          return (await call('restart_virtual_ecu', {
            preserveNvStore,
          })) as WorkbenchTestbenchSnapshot;
        } catch (error) {
          if (opSeq !== guard.seq) throw error;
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
        if (!snapshot || opSeq !== guard.seq || !acceptSnapshotGeneration(snapshot)) return;
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
          testbenchUdsHistory: [],
        });
      },
    );
  }

  function stopVirtualEcu() {
    const opSeq = advanceSessionEpoch();
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stopVirtualEcu') },
      async () => {
        try {
          return (await call('stop_virtual_ecu')) as WorkbenchTestbenchSnapshot;
        } catch (error) {
          if (opSeq === guard.seq) {
            patchState({ testbenchError: errorText(error) });
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (snapshot) => {
        if (opSeq !== guard.seq || !acceptSnapshotGeneration(snapshot)) return;
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
        });
      },
    );
  }

  function runTurnCommand(labelKey: string, invoke: () => Promise<TestbenchTurnResult>) {
    const turnSeq = guard.seq;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message(labelKey) },
      async () => {
        try {
          return await invoke();
        } catch (error) {
          if (turnSeq === guard.seq) {
            patchState({ testbenchError: errorText(error) });
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (result) => {
        if (turnSeq !== guard.seq) return;
        patchState({
          testbenchSnapshot: withActiveGeneration(result.snapshot),
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function runUdsTurnCommand(labelKey: string, invoke: () => Promise<TestbenchTurnResult>) {
    const turnSeq = guard.seq;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message(labelKey) },
      async () => {
        try {
          return await invoke();
        } catch (error) {
          if (turnSeq === guard.seq) {
            patchState({ testbenchError: errorText(error) });
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (result) => {
        if (turnSeq !== guard.seq) return;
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
        patchState({
          testbenchSnapshot: withActiveGeneration(result.snapshot),
          testbenchRejection: result.rejection,
          testbenchError: null,
          testbenchUdsHistory: nextHistory,
        });
      },
    );
  }

  function sendVirtualEcuCan(request: VirtualEcuCanRequest) {
    runTurnCommand('activity.sendCanFrame', () => call('virtual_ecu_send_can', { request }));
  }

  function sendVirtualEcuUds(request: VirtualEcuUdsRequest) {
    runUdsTurnCommand('activity.sendUdsRequest', () => call('virtual_ecu_send_uds', { request }));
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
    runUdsTurnCommand('activity.refreshDtcs', () => call('virtual_ecu_refresh_dtcs'));
  }

  function replayVirtualEcuTrace(request: VirtualEcuTraceReplayRequest) {
    runTurnCommand('activity.replayTrace', () => call('virtual_ecu_replay_trace', { request }));
  }

  function startVirtualEcuBridge(request: VirtualEcuBridgeStartRequest) {
    const turnSeq = guard.seq;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.startBridge') },
      async () => {
        try {
          return await call('virtual_ecu_start_bridge', { request });
        } catch (error) {
          if (turnSeq === guard.seq) {
            patchState({ testbenchError: errorText(error) });
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (snapshot) => {
        if (turnSeq !== guard.seq) return;
        patchState({
          testbenchSnapshot: withActiveGeneration(snapshot),
          testbenchError: null,
          testbenchRejection: null,
        });
      },
    );
  }

  function stopVirtualEcuBridge() {
    const turnSeq = guard.seq;
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stopBridge') },
      async () => {
        try {
          return await call('virtual_ecu_stop_bridge');
        } catch (error) {
          if (turnSeq === guard.seq) {
            patchState({ testbenchError: errorText(error) });
            void refreshTestbenchStatus();
          }
          throw error;
        }
      },
      (snapshot) => {
        if (turnSeq !== guard.seq) return;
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
  useEffect(() => {
    if (!native || !workspace) return;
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
  }, [workspace]);
}
