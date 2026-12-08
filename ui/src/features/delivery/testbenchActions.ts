import { useEffect, useEffectEvent } from 'react';
import { message } from '../../i18n';
import type { Text } from '../../i18n';
import type {
  TestbenchChannelMode,
  TestbenchSessionSnapshot,
  VirtualEcuCanRequest,
  VirtualEcuUdsRequest,
} from '../../ipc/types';
import type { RunOperation } from '../../app/operationRunner';
import type { WorkbenchSession } from '../../app/session';
import { errorText } from '../../shared/ui/forms';
import { native } from '../../ipc/native';
import type { Stage, StageState } from './stages';

interface Dependencies {
  run: RunOperation;
  markStage: (key: Stage, state: StageState, detail: Text) => void;
}

export function createTestbenchActions(session: WorkbenchSession, dependencies: Dependencies) {
  const { run, markStage } = dependencies;
  const { call, stateRef, patchState } = session;

  function syncStagesFromSnapshot(snapshot: TestbenchSessionSnapshot) {
    if (snapshot.state === 'running') {
      markStage(
        'virtual',
        snapshot.freshness === 'stale' ? 'stale' : 'running',
        snapshot.freshness === 'stale'
          ? message('controller.stage.editedVirtual')
          : message('activity.startVirtualEcu'),
      );
    } else if (snapshot.freshness === 'fresh' && snapshot.binaryPath) {
      markStage('build', 'done', snapshot.binaryPath);
      if (stateRef.current.stages.virtual.state === 'running') {
        markStage('virtual', 'done', message('workflow.stage.ecuVerified'));
      }
    } else if (snapshot.freshness === 'stale') {
      if (stateRef.current.stages.build.state === 'done') {
        markStage('build', 'stale', message('controller.stage.editedBuild'));
      }
      if (
        stateRef.current.stages.virtual.state === 'done' ||
        stateRef.current.stages.virtual.state === 'running'
      ) {
        markStage('virtual', 'stale', message('controller.stage.editedVirtual'));
      }
    }
  }

  async function refreshTestbenchStatus() {
    if (!native || !stateRef.current.workspace || !session.capabilitiesRef.current?.hasWorkspace)
      return;
    try {
      const snapshot = await call('testbench_status');
      patchState({ testbenchSnapshot: snapshot });
      syncStagesFromSnapshot(snapshot);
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
          patchState({ testbenchError: errorText(error) });
          throw error;
        }
      },
      (report) => {
        patchState({
          testbenchSnapshot: report.snapshot,
          testbenchBuildLog: report.log,
          testbenchError: null,
          testbenchRejection: null,
          integrationIssues: [],
          integrationNotice: '',
          operationIssues: [],
          built: { binaryPath: report.binaryPath, log: report.log },
        });
        markStage('generate', 'done', report.sourceDirectory);
        markStage('build', 'done', report.binaryPath);
        markStage('virtual', 'pending', message('workflow.stage.buildNotVerified'));
      },
      'build',
    );
  }

  function startVirtualEcu() {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.startVirtualEcu') },
      async () => {
        try {
          return await call('start_virtual_ecu');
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
          testbenchClearedBeforeId: 0,
        });
        markStage('virtual', 'running', message('activity.startVirtualEcu'));
      },
    );
  }

  function stopVirtualEcu() {
    patchState({ testbenchError: null, testbenchRejection: null });
    void run(
      { kind: 'action', label: message('activity.stopVirtualEcu') },
      () => call('stop_virtual_ecu'),
      (snapshot) => {
        patchState({
          testbenchSnapshot: snapshot,
          testbenchError: null,
          testbenchRejection: null,
        });
        markStage(
          'virtual',
          snapshot.freshness === 'fresh' ? 'done' : 'stale',
          snapshot.freshness === 'fresh'
            ? message('workflow.stage.ecuVerified')
            : message('controller.stage.editedVirtual'),
        );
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
        syncStagesFromSnapshot(result.snapshot);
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
        const prev = stateRef.current.testbenchUdsHistory;
        const nextHistory = result.udsResponse ? [result.udsResponse, ...prev].slice(0, 30) : prev;
        patchState({
          testbenchSnapshot: result.snapshot,
          testbenchRejection: result.rejection,
          testbenchError: null,
          testbenchUdsHistory: nextHistory,
        });
        syncStagesFromSnapshot(result.snapshot);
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
        syncStagesFromSnapshot(result.snapshot);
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
        syncStagesFromSnapshot(result.snapshot);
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
    startVirtualEcu,
    stopVirtualEcu,
    sendVirtualEcuCan,
    sendVirtualEcuUds,
    stepVirtualEcu,
    setVirtualEcuChannelMode,
    clearTestbenchTraces,
  };
}

export function useSyncTestbenchStatus(
  session: WorkbenchSession,
  refreshTestbenchStatus: () => Promise<void>,
) {
  const { workspace, activeDocument, capabilities } = session.state;
  const fingerprint = capabilities?.fingerprint ?? '';
  const dirty = workspace?.dirty ?? false;
  const syncStatus = useEffectEvent(() => {
    void refreshTestbenchStatus();
  });
  useEffect(() => {
    if (!native || !workspace) return;
    if (activeDocument.kind !== 'testbench') return;
    syncStatus();
  }, [workspace, activeDocument.kind, fingerprint, dirty]);
}
