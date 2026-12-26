import { useEffect, useEffectEvent } from 'react';
import { message } from '../../i18n';
import type {
  ExternalReloadMode,
  TestbenchChannelMode,
  TestbenchSessionSnapshot,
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
import { parseSingleDidReadRequest } from './state';

interface Dependencies {
  run: RunOperation;
}

function resolveCatalogExpectedBytes(
  response: UdsResponseView,
  snapshot: TestbenchSessionSnapshot | null,
): number | null {
  const singleDid = parseSingleDidReadRequest(response.requestHex);
  if (singleDid === null) return null;
  const dids = snapshot?.catalog?.diagnostic?.dids ?? [];
  return dids.find((item) => item.did === singleDid)?.byteLength ?? null;
}

export function createTestbenchActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { run } = dependencies;
  const { call, stateRef, patchState } = session;
  const liveUdsMetaRef = session.liveUdsMeta ?? {
    current: new WeakMap<UdsResponseView, CapturedUdsEntryMeta>(),
  };

  function getLiveUdsMeta(): WeakMap<UdsResponseView, CapturedUdsEntryMeta> {
    if (!liveUdsMetaRef.current) {
      liveUdsMetaRef.current = new WeakMap<UdsResponseView, CapturedUdsEntryMeta>();
    }
    return liveUdsMetaRef.current;
  }

  async function refreshTestbenchStatus() {
    if (!native || !stateRef.current.workspace || !session.capabilitiesRef.current?.hasWorkspace)
      return;
    try {
      const snapshot = await call('testbench_status');
      const hasExternal =
        snapshot.staleReason === 'external_changes' || (snapshot.externalChanges?.length ?? 0) > 0;
      patchState({
        testbenchSnapshot: snapshot,
        ...(hasExternal ? { testbenchError: null } : {}),
      });
    } catch {
      // Status refresh is opportunistic; explicit operations surface actionable errors.
    }
  }

  function buildTestbenchEcu() {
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
        if (!report) return;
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
    let shouldRebuild = false;
    await run(
      { kind: 'action', label: message('activity.reloadExternalSources') },
      async () => call('reload_external_sources', { mode }),
      (outcome) => {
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
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.startVirtualEcu') },
      async () => {
        try {
          return await call('start_virtual_ecu');
        } catch (error) {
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
        if (!snapshot) return;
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
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.restartVirtualEcu') },
      async () => {
        try {
          return await call('restart_virtual_ecu', { preserveNvStore });
        } catch (error) {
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
        if (!snapshot) return;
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
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stopVirtualEcu') },
      async () => {
        try {
          return await call('stop_virtual_ecu');
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (snapshot) => {
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
        });
      },
    );
  }

  function sendVirtualEcuCan(request: VirtualEcuCanRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.sendCanFrame') },
      async () => {
        try {
          return await call('virtual_ecu_send_can', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function sendVirtualEcuUds(request: VirtualEcuUdsRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.sendUdsRequest') },
      async () => {
        try {
          return await call('virtual_ecu_send_uds', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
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
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
          testbenchUdsHistory: nextHistory,
        });
      },
    );
  }

  function stepVirtualEcu(advanceMs: number) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stepVirtualEcu') },
      async () => {
        try {
          return await call('virtual_ecu_step', { advanceMs });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function setVirtualEcuChannelMode(channelId: number, mode: TestbenchChannelMode) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.setChannelMode') },
      async () => {
        try {
          return await call('virtual_ecu_set_mode', { channelId, mode });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function setVirtualEcuComMRequest(request: VirtualEcuComMRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.setComMRequest') },
      async () => {
        try {
          return await call('virtual_ecu_set_comm_request', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function injectVirtualEcuNmFrame(request: VirtualEcuNmFrameRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.injectNmFrame') },
      async () => {
        try {
          return await call('virtual_ecu_inject_nm_frame', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function injectVirtualEcuBusOff(request: VirtualEcuBusOffRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.injectBusOff') },
      async () => {
        try {
          return await call('virtual_ecu_inject_bus_off', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function setVirtualEcuRxMute(request: VirtualEcuRxMuteRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.setRxMute') },
      async () => {
        try {
          return await call('virtual_ecu_set_rx_mute', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function refreshVirtualEcuDtcs() {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.refreshDtcs') },
      async () => {
        try {
          return await call('virtual_ecu_refresh_dtcs');
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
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
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
          testbenchUdsHistory: nextHistory,
        });
      },
    );
  }

  function replayVirtualEcuTrace(request: VirtualEcuTraceReplayRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.replayTrace') },
      async () => {
        try {
          return await call('virtual_ecu_replay_trace', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function startVirtualEcuBridge(request: VirtualEcuBridgeStartRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.startBridge') },
      async () => {
        try {
          return await call('virtual_ecu_start_bridge', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (snapshot) => {
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
        });
      },
    );
  }

  function stopVirtualEcuBridge() {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stopBridge') },
      async () => {
        try {
          return await call('virtual_ecu_stop_bridge');
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (snapshot) => {
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
        });
      },
    );
  }

  function setVirtualEcuLinSlaveResponse(request: VirtualEcuLinSetSlaveResponseRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.setLinSlaveResponse') },
      async () => {
        try {
          return await call('virtual_ecu_lin_set_slave_response', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function clearVirtualEcuLinSlaveResponse(request: VirtualEcuLinClearSlaveResponseRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.clearLinSlaveResponse') },
      async () => {
        try {
          return await call('virtual_ecu_lin_clear_slave_response', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function triggerVirtualEcuLinWakeup(request: VirtualEcuLinWakeupRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.triggerLinWakeup') },
      async () => {
        try {
          return await call('virtual_ecu_lin_trigger_wakeup', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function requestVirtualEcuLinSchedule(request: VirtualEcuLinScheduleRequest) {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.requestLinSchedule') },
      async () => {
        try {
          return await call('virtual_ecu_lin_request_schedule', { request });
        } catch (error) {
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (result) => {
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
        });
      },
    );
  }

  function clearTestbenchTraces() {
    const traces = stateRef.current.testbenchSnapshot?.traces ?? [];
    const lastId = traces.length ? traces[traces.length - 1]!.id : 0;
    patchState({ testbenchClearedBeforeId: lastId });
  }

  return {
    refreshTestbenchStatus,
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
) {
  const { workspace, activeDocument, capabilities, testbenchSnapshot } = session.state;
  const fingerprint = capabilities?.fingerprint ?? '';
  const dirty = workspace?.dirty ?? false;
  const bridgeRunning = Boolean(testbenchSnapshot?.bridgeStatus?.running);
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
    if (!native || !workspace || activeDocument.kind !== 'testbench' || !bridgeRunning) return;
    const timer = window.setInterval(() => {
      pollBridgeStatus();
    }, 600);
    return () => window.clearInterval(timer);
  }, [workspace, activeDocument.kind, bridgeRunning]);
}
