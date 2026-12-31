// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { beginMainResync, isMainResyncCurrent } from '../src/app/refreshQueue';
import { useWorkbench } from '../src/app/useWorkbench';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { message, previewLanguage } from '../src/i18n';
import { mockCapabilities, mockWorkspace } from './support/workbench-state.mjs';
import {
  CAN_ID_EDIT_CHANGE,
  EXTRACT_SCALING_ARXML,
  SERVER_TRANSFORM_BIND_REQ,
  installRefreshQueueWindowShims,
  makeAssemblyProjection,
  makeDbcLikeProjection,
  makeGatewayProjection,
  makeInspection,
} from './support/refresh-queue-fixtures.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(undefined),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

installRefreshQueueWindowShims();

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
});

test('BUG-03 full lifecycle: open -> CAN ID edit -> DBC delta -> bind ServerTransform -> undo -> redo has zero operation_active or read failures and updates bindings immediately', async () => {
  let rev = 1;
  let canId = '256';
  let bound = false;
  let dirty = false;
  let history = [];
  let redoStack = [];
  let activeWrite = false;

  const currentFp = () => `inst-1:${rev}`;
  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: rev > 0,
      fingerprint: currentFp(),
      canUndo: history.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: history.at(-1)?.label ?? null,
      redoLabel: redoStack.at(-1)?.label ?? null,
    });
  const currentWorkspace = () =>
    mockWorkspace({
      name: 'RivianActuator',
      dirty,
      integrationCandidate: true,
      memberProject: true,
    });

  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? currentFp(),
    capabilities: currentCaps(),
    value,
  });

  const recordLogErrors = [];
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') return reply(args, null);
    if (command === 'testbench_status') return reply(args, null);
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }));
    }
    if (command === 'gateway_projection') {
      // Read-only queries run safely without contending for write locks
      return reply(args, makeGatewayProjection({ revision: currentFp() }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: currentFp(), bound }));
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection({ canId: Number(canId) }));
    }
    if (command === 'read_project_source') return reply(args, EXTRACT_SCALING_ARXML);
    if (command === 'workspace_view') return reply(args, currentWorkspace());
    if (command === 'open_member_project') {
      rev = 1;
      dirty = false;
      return reply(args, currentWorkspace());
    }
    if (command === 'prepare_configuration_change') {
      return reply(args, { changeRevision: `chg-${rev}`, files: [] });
    }
    if (command === 'apply_configuration_change') {
      if (activeWrite) throw message('backend.workbench.operation_active');
      activeWrite = true;
      try {
        history.push({
          label: 'Edit CAN ID',
          prevCanId: canId,
          prevBound: bound,
          prevDirty: dirty,
        });
        redoStack = [];
        canId = '512';
        dirty = true;
        rev += 1;
        return reply(args, {
          projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
          createdIds: [],
          selectionId: 'canif-rx-1',
        });
      } finally {
        activeWrite = false;
      }
    }
    if (command === 'list_dbc_channels') {
      return reply(args, [
        {
          clusterPath: '/Extract/rivian_primary_actuator',
          clusterShortName: 'rivian_primary_actuator',
          channelName: 'rivian_primary_actuator',
          defaultEcuNode: 'ActuatorEcu',
        },
      ]);
    }
    if (command === 'preview_dbc_delta_update') {
      return reply(args, {
        clusterPath: '/Extract/rivian_primary_actuator',
        targetChannel: 'rivian_primary_actuator',
        dbcPath: args.request.dbcPath,
        ecuNode: 'ActuatorEcu',
        revision: currentFp(),
        canApply: true,
        hasChanges: true,
        files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
        stats: { addedMessages: 2, modifiedMessages: 1, removedMessages: 0 },
      });
    }
    if (command === 'apply_dbc_delta_update') {
      if (activeWrite) throw message('backend.workbench.operation_active');
      activeWrite = true;
      try {
        history.push({ label: 'DBC Delta', prevCanId: canId, prevBound: bound, prevDirty: dirty });
        redoStack = [];
        dirty = true;
        rev += 1;
        return reply(args, {
          workspace: currentWorkspace(),
          projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
          changedFiles: 2,
          stats: { addedMessages: 2, modifiedMessages: 1, removedMessages: 0 },
        });
      } finally {
        activeWrite = false;
      }
    }
    if (command === 'apply_assembly_change') {
      if (activeWrite) throw message('backend.workbench.operation_active');
      activeWrite = true;
      try {
        history.push({
          label: 'Bind ServerTransform',
          prevCanId: canId,
          prevBound: bound,
          prevDirty: dirty,
        });
        redoStack = [];
        bound = true;
        dirty = true;
        rev += 1;
        return reply(args, {
          workspace: currentWorkspace(),
          historyDepth: history.length,
          path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
        });
      } finally {
        activeWrite = false;
      }
    }
    if (command === 'undo_workspace') {
      const entry = history.pop();
      redoStack.push({
        label: entry.label,
        prevCanId: canId,
        prevBound: bound,
        prevDirty: dirty,
      });
      canId = entry.prevCanId;
      bound = entry.prevBound;
      dirty = entry.prevDirty;
      rev += 1;
      return reply(args, {
        label: entry.label,
        workspace: currentWorkspace(),
        projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
      });
    }
    if (command === 'redo_workspace') {
      const entry = redoStack.pop();
      history.push({
        label: entry.label,
        prevCanId: canId,
        prevBound: bound,
        prevDirty: dirty,
      });
      canId = entry.prevCanId;
      bound = entry.prevBound;
      dirty = entry.prevDirty;
      rev += 1;
      return reply(args, {
        label: entry.label,
        workspace: currentWorkspace(),
        projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
      });
    }
    recordLogErrors.push(`unexpected:${command}`);
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // 1. Open project -> inspect + gateway load on communication view with 0 errors
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/demo.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:1');
    expect(result.current.gatewayProjection?.revision).toBe('inst-1:1');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 2. Edit CAN ID & apply -> zero operation_active, re-validates to done
  act(() => {
    result.current.stageChange(CAN_ID_EDIT_CHANGE);
  });
  await act(async () => {
    await result.current.applyField('f-rx-canid');
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:2');
    expect(result.current.gatewayProjection?.revision).toBe('inst-1:2');
    expect(result.current.integrationInspection?.description?.signals[0]?.canId).toBe(512);
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 3. DBC delta update -> zero operation_active, validation finishes at done (NOT stale!)
  await act(async () => {
    await result.current.openDbcDeltaUpdate('rivian_primary_actuator', 'delta');
  });
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({
      targetChannel: '/Extract/rivian_primary_actuator',
      dbcPath: '/dbc/rivian_primary_actuator.dbc',
      ecuNode: 'ActuatorEcu',
    });
  });
  await act(async () => {
    await result.current.confirmDbcDeltaUpdate();
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:3');
    expect(result.current.gatewayProjection?.revision).toBe('inst-1:3');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 4. Switch to Scheduling & bind ServerLeft.ServerTransform -> Task_ServerTransform
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => {
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:3');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('unbound');
  });
  await act(async () => {
    await result.current.applyAssemblyChange(SERVER_TRANSFORM_BIND_REQ, {
      revision: 'inst-1:3',
      label: 'ServerTransform',
    });
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:4');
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:4');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
    expect(result.current.assemblyProjection?.events[0]?.task).toBe(
      '/Ecuc/Os/Task_ServerTransform',
    );
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 5. Undo -> immediately removes binding, zero read errors
  await act(async () => {
    await result.current.undoWorkspace();
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:5');
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:5');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('unbound');
    expect(result.current.assemblyProjection?.events[0]?.task).toBeNull();
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 6. Redo -> immediately restores binding, zero read errors
  await act(async () => {
    await result.current.redoWorkspace();
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:6');
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:6');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
    expect(result.current.assemblyProjection?.events[0]?.task).toBe(
      '/Ecuc/Os/Task_ServerTransform',
    );
    expect(result.current.stages.validate.state).toBe('done');
  });

  // Assert zero failures across the entire workflow
  const failedLogs = result.current.operationLog.filter((entry) => entry.outcome === 'failed');
  expect(failedLogs).toEqual([]);
  expect(recordLogErrors).toEqual([]);
});

test('BUG-03 + BUG-17④ stale response barrier: delayed old read and validation promises resolving or rejecting late never overwrite newer revision state', async () => {
  let rev = 1;
  let bound = false;
  const staleGateway = Promise.withResolvers();
  const staleAssembly = Promise.withResolvers();
  const staleInspect = Promise.withResolvers();

  const capsFor = (r) =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-2:${r}`,
      canUndo: r > 1,
    });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return capsFor(rev);
    if (command === 'open_member_project') {
      rev = 1;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(1),
        value: mockWorkspace({ name: 'StaleRaceEcu', integrationCandidate: true }),
      };
    }
    if (command === 'project_projection') {
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeDbcLikeProjection({
          fingerprint: `inst-2:${rev}`,
          canId: rev === 1 ? '256' : '777',
        }),
      };
    }
    if (command === 'gateway_projection') {
      if (args.fingerprint === 'inst-2:1') return staleGateway.promise;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeGatewayProjection({ revision: `inst-2:${rev}`, otherRoutes: [] }),
      };
    }
    if (command === 'assembly_projection') {
      if (args.fingerprint === 'inst-2:1') return staleAssembly.promise;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeAssemblyProjection({ revision: `inst-2:${rev}`, bound }),
      };
    }
    if (command === 'inspect_integration') {
      if (args.fingerprint === 'inst-2:1') return staleInspect.promise;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeInspection({ canId: 777 }),
      };
    }
    if (command === 'apply_assembly_change') {
      bound = true;
      rev = 2;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(2),
        value: {
          workspace: mockWorkspace({
            name: 'StaleRaceEcu',
            dirty: true,
            integrationCandidate: true,
          }),
          historyDepth: 1,
          path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
        },
      };
    }
    return { inputFingerprint: args.fingerprint, capabilities: capsFor(rev), value: null };
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // Open on rev 1 -> staleInspect and staleAssembly start and stay pending
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/stale.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-2:1'));

  // Advance to rev 2 while rev 1 gateway/assembly/inspect are still pending
  await act(async () => {
    await result.current.applyAssemblyChange(SERVER_TRANSFORM_BIND_REQ, { revision: 'inst-2:1' });
  });

  await waitFor(() => {
    expect(result.current.capabilities?.fingerprint).toBe('inst-2:2');
    expect(result.current.assemblyProjection?.revision).toBe('inst-2:2');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
    expect(result.current.gatewayProjection?.revision).toBe('inst-2:2');
    expect(result.current.integrationInspection?.description?.signals[0]?.canId).toBe(777);
  });

  // Now resolve stale rev-1 assembly & inspect late, and reject stale rev-1 gateway late
  await act(async () => {
    staleAssembly.resolve({
      inputFingerprint: 'inst-2:1',
      capabilities: capsFor(1),
      value: makeAssemblyProjection({ revision: 'inst-2:1', bound: false }),
    });
    staleInspect.resolve({
      inputFingerprint: 'inst-2:1',
      capabilities: capsFor(1),
      value: makeInspection({ canId: 256 }),
    });
    staleGateway.reject(new Error('late stale gateway error'));
    await Promise.resolve();
  });

  // Newer rev-2 state and fingerprint must remain completely intact, with zero fake error logs
  expect(result.current.capabilities?.fingerprint).toBe('inst-2:2');
  expect(result.current.assemblyProjection?.revision).toBe('inst-2:2');
  expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
  expect(result.current.gatewayProjection?.revision).toBe('inst-2:2');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.integrationInspection?.description?.signals[0]?.canId).toBe(777);
  expect(result.current.operationLog.filter((entry) => entry.outcome === 'failed')).toEqual([]);
});

test('P1-1a: successful cancel advancing R -> R+1 resyncs workspace and main projection so subsequent derived reads succeed', async () => {
  let rev = 1;
  const delayedPreCancelGateway = Promise.withResolvers();
  const delayedPreCancelInspect = Promise.withResolvers();
  const derivedFingerprints = [];

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-cancel:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-cancel:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'CancelSyncEcu', integrationCandidate: true }));
    }
    if (command === 'workspace_view') {
      return reply(args, mockWorkspace({ name: 'CancelSyncEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-cancel:${rev}` }));
    }
    if (command === 'cancel_operation') {
      // Matches backend `cancel -> detach -> invalidate` advancing revision R -> R+1 on success
      rev = 2;
      return reply(args, null);
    }
    if (command === 'gateway_projection') {
      derivedFingerprints.push(`gw:${args.fingerprint}`);
      if (args.fingerprint === 'inst-cancel:1') return delayedPreCancelGateway.promise;
      return reply(args, makeGatewayProjection({ revision: `inst-cancel:${rev}` }));
    }
    if (command === 'assembly_projection') {
      derivedFingerprints.push(`asm:${args.fingerprint}`);
      return reply(args, makeAssemblyProjection({ revision: `inst-cancel:${rev}`, bound: false }));
    }
    if (command === 'inspect_integration') {
      derivedFingerprints.push(`inspect:${args.fingerprint}`);
      if (args.fingerprint === 'inst-cancel:1') return delayedPreCancelInspect.promise;
      return reply(args, makeInspection());
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/cancel-sync.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-cancel:1'));

  // Cancel succeeds and advances backend revision 1 -> 2 while rev-1 reads are still pending
  await act(async () => {
    await result.current.cancelOperation();
  });

  // Main projection MUST immediately sync to inst-cancel:2, allowing derived reads on inst-cancel:2 to succeed
  await waitFor(() => {
    expect(result.current.capabilities?.fingerprint).toBe('inst-cancel:2');
    expect(result.current.projection?.inputFingerprint).toBe('inst-cancel:2');
    expect(result.current.gatewayProjection?.revision).toBe('inst-cancel:2');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // Late pre-cancel reads resolving after cancel must never revert state to inst-cancel:1
  await act(async () => {
    delayedPreCancelGateway.resolve({
      inputFingerprint: 'inst-cancel:1',
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-cancel:1' }),
      value: makeGatewayProjection({ revision: 'inst-cancel:1' }),
    });
    delayedPreCancelInspect.resolve({
      inputFingerprint: 'inst-cancel:1',
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-cancel:1' }),
      value: makeInspection({ canId: 999 }),
    });
    await Promise.resolve();
  });

  expect(result.current.capabilities?.fingerprint).toBe('inst-cancel:2');
  expect(result.current.projection?.inputFingerprint).toBe('inst-cancel:2');
  expect(result.current.gatewayProjection?.revision).toBe('inst-cancel:2');
  expect(derivedFingerprints).toContain('gw:inst-cancel:2');
  expect(derivedFingerprints).toContain('inspect:inst-cancel:2');
});

test('P2-1: old reads rejected with stale_delivery (direct and WORKBENCH_CONTEXT) before write reply arrives never pollute operationLog; real errors still log even if capabilities lookup fails', async () => {
  let rev = 1;
  const startedRev1Reads = [];
  const oldGwGate = Promise.withResolvers();
  const oldInspectGate = Promise.withResolvers();
  const writeReplyGate = Promise.withResolvers();
  let failRealGw = false;
  let failCapsRefresh = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p21:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p21:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') {
      if (failCapsRefresh) throw new Error('Capabilities service unreachable');
      return currentCaps();
    }
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'StaleLogEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p21:${rev}`, dirty: rev > 1 }));
    }
    if (command === 'workspace_view') {
      return reply(
        args,
        mockWorkspace({ name: 'StaleLogEcu', dirty: rev > 1, integrationCandidate: true }),
      );
    }
    if (command === 'prepare_configuration_change') {
      return reply(args, { changeRevision: `chg-${rev}`, files: [] });
    }
    if (command === 'gateway_projection') {
      if (args.fingerprint === 'inst-p21:1') {
        startedRev1Reads.push('gateway_projection');
        return oldGwGate.promise;
      }
      if (failRealGw) {
        throw new Error('Genuine current-revision gateway I/O failure');
      }
      return reply(args, makeGatewayProjection({ revision: `inst-p21:${rev}` }));
    }
    if (command === 'inspect_integration') {
      if (args.fingerprint === 'inst-p21:1') {
        startedRev1Reads.push('inspect_integration');
        return oldInspectGate.promise;
      }
      return reply(args, makeInspection());
    }
    if (command === 'apply_configuration_change') {
      // Backend commits rev 2 immediately, but holds the IPC reply in flight!
      rev = 2;
      const writeOutcome = reply(args, {
        projection: makeDbcLikeProjection({ fingerprint: 'inst-p21:2', canId: '512', dirty: true }),
        createdIds: [],
        selectionId: 'canif-rx-1',
      });
      return writeReplyGate.promise.then(() => writeOutcome);
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p21.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });

  // Explicitly assert BOTH rev-1 reads started BEFORE the write begins!
  await waitFor(() => {
    expect(startedRev1Reads).toContain('gateway_projection');
    expect(startedRev1Reads).toContain('inspect_integration');
  });

  // Start write (backend advances rev -> 2, reply still held in flight)
  act(() => {
    result.current.stageChange(CAN_ID_EDIT_CHANGE);
  });
  let writePromise;
  act(() => {
    writePromise = result.current.applyField('f-rx-canid');
  });

  // Wait until backend has committed rev = 2 (while writeReplyGate is still pending!)
  await waitFor(() => expect(rev).toBe(2));

  // Deliver BOTH stale rejections BEFORE the write reply arrives:
  // 1) direct backend.workbench.stale_delivery
  // 2) WORKBENCH_CONTEXT-wrapped backend.workbench.stale_delivery
  await act(async () => {
    oldGwGate.reject(message('backend.workbench.stale_delivery'));
    oldInspectGate.reject([
      {
        category: 'tool',
        code: 'WORKBENCH_CONTEXT',
        file: null,
        object: null,
        message: message('backend.workbench.stale_delivery'),
        remedy: message('backend.workbench.resolve_context'),
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();
  });

  // Now deliver the write reply -> rev-2 reads complete with ZERO bogus failed logs!
  await act(async () => {
    writeReplyGate.resolve();
    await writePromise;
  });

  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-p21:2');
    expect(result.current.gatewayProjection?.revision).toBe('inst-p21:2');
    expect(result.current.stages.validate.state).toBe('done');
  });
  expect(result.current.operationLog.filter((entry) => entry.outcome === 'failed')).toEqual([]);

  // Genuine current-revision I/O failure MUST still log and surface even when workbench_capabilities fails!
  failRealGw = true;
  failCapsRefresh = true;
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(result.current.gatewayProjectionStatus).toBe('error');
  expect(String(result.current.gatewayProjectionError)).toContain(
    'Genuine current-revision gateway I/O failure',
  );
  expect(
    result.current.operationLog.some(
      (entry) => entry.command === 'gateway_projection' && entry.outcome === 'failed',
    ),
  ).toBe(true);

  // Forced retry on same fingerprint recovers cleanly
  failRealGw = false;
  failCapsRefresh = false;
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p21:2');
});

test('R3 P2-1 (F3): late R+1 project_projection failure from syncWorkspaceAfterCancel never clobbers completed R+2 undo state or notice', async () => {
  let rev = 1;
  const heldCancelProjection = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      canUndo: rev >= 2,
      fingerprint: `inst-p21:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p21:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'CancelUndoRaceEcu', integrationCandidate: true }));
    }
    if (command === 'workspace_view') {
      return reply(args, mockWorkspace({ name: 'CancelUndoRaceEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      if (args.fingerprint === 'inst-p21:2') return heldCancelProjection.promise;
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p21:${rev}` }));
    }
    if (command === 'cancel_operation') {
      rev = 2;
      return reply(args, null);
    }
    if (command === 'undo_workspace') {
      rev = 3;
      return reply(args, {
        label: 'Undo Bind',
        workspace: mockWorkspace({
          name: 'CancelUndoRaceEcu',
          dirty: false,
          integrationCandidate: true,
        }),
        projection: makeDbcLikeProjection({ fingerprint: 'inst-p21:3', dirty: false }),
      });
    }
    if (command === 'gateway_projection') {
      return reply(args, makeGatewayProjection({ revision: `inst-p21:${rev}` }));
    }
    if (command === 'inspect_integration') return reply(args, makeInspection());
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p21.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjection?.revision).toBe('inst-p21:1'));

  // Start cancel (advances rev 1 -> 2), hold R+1 project_projection
  let cancelPromise;
  act(() => {
    cancelPromise = result.current.cancelOperation();
  });
  await waitFor(() => expect(result.current.capabilities?.fingerprint).toBe('inst-p21:2'));

  // User immediately runs Undo (Ctrl+Z) advancing rev 2 -> 3 with ready projections & Undo notice
  await act(async () => {
    await result.current.undoWorkspace();
  });
  await waitFor(() => {
    expect(result.current.capabilities?.fingerprint).toBe('inst-p21:3');
    expect(result.current.projection?.inputFingerprint).toBe('inst-p21:3');
    expect(result.current.projectionStatus).toBe('ready');
    expect(result.current.gatewayProjection?.revision).toBe('inst-p21:3');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.notice?.tone).toBe('success');
  });
  const undoNoticeSnapshot = result.current.notice;

  // Now release the late R+1 project_projection with a rejection -> MUST be discarded!
  await act(async () => {
    heldCancelProjection.reject(new Error('Late R+1 cancel projection read failed'));
    await cancelPromise;
    await Promise.resolve();
  });

  expect(result.current.capabilities?.fingerprint).toBe('inst-p21:3');
  expect(result.current.projection?.inputFingerprint).toBe('inst-p21:3');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p21:3');
  expect(result.current.notice).toEqual(undoNoticeSnapshot);
});

test.each(['gateway', 'assembly', 'lin'])(
  '%s retry cleanup cannot release another owner',
  (lane) => {
    const session = { epoch: { current: 1 }, capabilitiesRef: { current: { fingerprint: 'R' } } };
    const releaseFirst = beginMainResync(session, lane);
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(true);
    expect(isMainResyncCurrent(session, lane, 'R+1')).toBe(false);
    session.epoch.current++;
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(false);
    const releaseNext = beginMainResync(session, lane);
    releaseFirst();
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(true);
    releaseNext();
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(false);
  },
);

test.each(['gateway_projection', 'project_projection retry'])(
  'held revision-R %s cannot block the single R+1 gateway read after Ctrl+S or overwrite its result',
  async (held) => {
    const holdMain = held === 'project_projection retry';
    let mainCalls = 0;
    let retry;
    let rev = 1;
    const heldRev1 = Promise.withResolvers();
    let gwRev1Calls = 0;
    let gwRev2Calls = 0;

    const currentCaps = () =>
      mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: `inst-r4-3:${rev}` });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? `inst-r4-3:${rev}`,
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'open_member_project') {
        rev = 1;
        return reply(args, mockWorkspace({ name: 'SaveInFlightEcu', dirty: true }));
      }
      if (command === 'project_projection') {
        if (holdMain && rev === 1) {
          if (++mainCalls === 1) throw new Error('Initial projection failed');
          return heldRev1.promise;
        }
        return reply(
          args,
          makeDbcLikeProjection({ fingerprint: `inst-r4-3:${rev}`, dirty: rev === 1 }),
        );
      }
      if (command === 'gateway_projection') {
        if (args.fingerprint === 'inst-r4-3:1') {
          gwRev1Calls += 1;
          return heldRev1.promise;
        }
        gwRev2Calls += 1;
        return reply(
          args,
          makeGatewayProjection({
            revision: 'inst-r4-3:2',
            pdurRoutes: [{ path: '/Ecuc/PduR/Gw_Save_1' }, { path: '/Ecuc/PduR/Gw_Save_2' }],
          }),
        );
      }
      if (command === 'preview_save_project') {
        return reply(args, {
          revision: 'save-rev-1',
          files: [
            {
              path: 'config/CanIf.arxml',
              changed: true,
              before: '<OLD/>',
              after: '<NEW/>',
            },
          ],
        });
      }
      if (command === 'save_project') {
        rev = 2;
        return reply(args, {
          workspace: mockWorkspace({ name: 'SaveInFlightEcu', dirty: false }),
          error: null,
        });
      }
      return reply(args, null);
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());
    await act(async () => {
      await result.current.openMemberProjectPath('/workspace/r4-3.autra');
    });
    act(() => {
      result.current.openDocument({ kind: 'communication' });
    });

    if (holdMain) {
      expect(result.current.projectionStatus).toBe('error');
      act(() => {
        retry = result.current.loadGatewayProjection({ force: true });
      });
      await waitFor(() => expect(mainCalls).toBe(2));
      expect(gwRev1Calls).toBe(0);
    } else {
      await waitFor(() => expect(gwRev1Calls).toBe(1));
    }
    expect(result.current.gatewayProjectionStatus).toBe('loading');

    // Execute Ctrl+S save advancing revision 1 -> 2 while the old read is held.
    await act(async () => {
      await result.current.directSaveProject();
    });

    // BEFORE releasing rev-1, rev-2 main projection AND rev-2 gateway_projection MUST independently complete!
    await waitFor(() => {
      expect(result.current.projection?.inputFingerprint).toBe('inst-r4-3:2');
      expect(gwRev2Calls).toBe(1);
      expect(result.current.gatewayProjectionStatus).toBe('ready');
      expect(result.current.gatewayProjection?.revision).toBe('inst-r4-3:2');
      expect(result.current.gatewayProjection?.pdurRoutes).toHaveLength(2);
    });

    // Now release late rev-1 response -> MUST NEVER overwrite rev-2!
    await act(async () => {
      heldRev1.resolve(
        reply(
          { fingerprint: 'inst-r4-3:1' },
          holdMain
            ? makeDbcLikeProjection({ fingerprint: 'inst-r4-3:1', dirty: true })
            : makeGatewayProjection({
                revision: 'inst-r4-3:1',
                pdurRoutes: [{ path: '/Ecuc/PduR/Gw_Stale_1' }],
              }),
        ),
      );
      await retry;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(gwRev2Calls).toBe(1);
    expect(result.current.projection?.inputFingerprint).toBe('inst-r4-3:2');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.gatewayProjection?.revision).toBe('inst-r4-3:2');
    expect(result.current.gatewayProjection?.pdurRoutes).toHaveLength(2);
  },
);

test('R4 #4: capabilities advancing to R+1 before held write reply keeps CommunicationView and SchedulingView in loading (zero error banners, + Add disabled), while real projection error stays visible', async () => {
  let rev = 1;
  const oldGwGate = Promise.withResolvers();
  const writeReplyGate = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: `inst-r4-4:${rev}` });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-r4-4:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(
        args,
        mockWorkspace({ name: 'InFlightCapsRaceEcu', integrationCandidate: true }),
      );
    }
    if (command === 'workspace_view') {
      return reply(
        args,
        mockWorkspace({ name: 'InFlightCapsRaceEcu', dirty: rev > 1, integrationCandidate: true }),
      );
    }
    if (command === 'project_projection') {
      return reply(
        args,
        makeDbcLikeProjection({ fingerprint: `inst-r4-4:${rev}`, dirty: rev > 1 }),
      );
    }
    if (command === 'gateway_projection') {
      if (args.fingerprint === 'inst-r4-4:1') return oldGwGate.promise;
      return reply(
        args,
        makeGatewayProjection({
          revision: `inst-r4-4:${rev}`,
          pdurRoutes: [{ path: '/Ecuc/PduR/Gw_Ready_1' }, { path: '/Ecuc/PduR/Gw_Ready_2' }],
        }),
      );
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: `inst-r4-4:${rev}`, bound: rev > 1 }));
    }
    if (command === 'inspect_integration') return reply(args, makeInspection());
    if (command === 'prepare_configuration_change') {
      return reply(args, { changeRevision: `chg-${rev}`, files: [] });
    }
    if (command === 'apply_configuration_change') {
      // Backend commits rev 2 immediately while holding the write reply so busy stays active!
      rev = 2;
      const writeOutcome = reply(args, {
        projection: makeDbcLikeProjection({
          fingerprint: 'inst-r4-4:2',
          canId: '512',
          dirty: true,
        }),
        createdIds: [],
        selectionId: 'canif-rx-1',
      });
      return writeReplyGate.promise.then(() => writeOutcome);
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r4-4.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r4-4:1'));

  // Start write (busy becomes truthy, backend commits rev 2, write reply held)
  act(() => {
    result.current.stageChange(CAN_ID_EDIT_CHANGE);
  });
  let writePromise;
  act(() => {
    writePromise = result.current.applyField('f-rx-canid');
  });
  await waitFor(() => {
    expect(rev).toBe(2);
    expect(result.current.busy).not.toBeNull();
  });

  // Old read fails with stale_delivery -> capabilities lookup advances capabilities.fingerprint to R+1
  // BEFORE write reply arrives!
  await act(async () => {
    oldGwGate.reject(message('backend.workbench.stale_delivery'));
    await Promise.resolve();
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.capabilities?.fingerprint).toBe('inst-r4-4:2'));
  expect(result.current.projection?.inputFingerprint).toBe('inst-r4-4:1');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.busy).not.toBeNull();

  // BEFORE releasing write reply: render CommunicationView (channel + GW) and SchedulingView ->
  // MUST show loading, ZERO error banners, and + Add button disabled!
  const commView = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(commView.queryByTestId('comm-projection-error-banner')).toBeNull();
  fireEvent.click(commView.getByTestId('comm-channel-tab-GW'));
  expect(commView.queryByTestId('gw-load-error-banner')).toBeNull();
  expect(commView.getByTestId('gw-loading-banner')).toBeTruthy();
  expect(commView.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);
  commView.unmount();

  const schedView = render(React.createElement(SchedulingView, { controller: result.current }));
  expect(schedView.queryByTestId('sched-assembly-error-banner')).toBeNull();
  schedView.unmount();

  // Real projectionStatus === 'error' retains highest priority even while busy is non-null
  const realErrorComm = render(
    React.createElement(CommunicationView, {
      controller: {
        ...result.current,
        projectionStatus: 'error',
        projectionError: 'Real main projection read failure',
      },
    }),
  );
  expect(realErrorComm.getByTestId('comm-projection-error-banner')).toBeTruthy();
  realErrorComm.unmount();

  // Release write reply -> cleanly transitions to ready on R+1!
  await act(async () => {
    writeReplyGate.resolve();
    await writePromise;
  });
  await waitFor(() => {
    expect(result.current.projectionStatus).toBe('ready');
    expect(result.current.projection?.inputFingerprint).toBe('inst-r4-4:2');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.gatewayProjection?.revision).toBe('inst-r4-4:2');
    expect(result.current.busy).toBeNull();
  });
});
