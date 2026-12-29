import { describe, expect, test, vi } from 'vitest';
import { createAssemblyActions } from '../src/features/editing/assemblyActions';
import { createDiagnosticActions } from '../src/features/editing/diagnosticActions';
import { createTestbenchActions } from '../src/features/delivery/testbenchActions';

vi.mock('../src/ipc/native', () => ({ native: true }));

function sessionForEdit() {
  const stateRef = {
    current: {
      workspace: { dirty: false },
      changes: [],
      projection: { inputFingerprint: 'v1' },
      activeDocument: { kind: 'source', sourceId: 'source' },
      activeObjectId: 'kept',
      activeFieldId: 'obsolete',
      activeSourceId: 'source',
      objectSelection: ['deleted'],
      savePreview: { revision: 'v1' },
      generationPreview: { revision: 'v1' },
      sourceText: 'original',
      integrationInspection: { diagnostics: [] },
    },
  };
  const patchState = (patch) => {
    stateRef.current = { ...stateRef.current, ...patch };
  };
  return {
    stateRef,
    patchState,
    field: (key) => (value) => patchState({ [key]: value }),
    running: { current: false },
    epoch: { current: 1 },
    capabilitiesRef: { current: { hasWorkspace: true } },
    call: vi.fn(),
  };
}

const project = {
  objects: [{ objectId: 'kept' }],
  fields: [],
  sources: [{ sourceId: 'source' }],
  projectPath: '/project',
  inputFingerprint: 'v2',
};
const assembly = { compositions: ['/Pipeline'] };
const edited = { workspace: { dirty: true }, historyDepth: 1, path: '/Pipeline/Left' };

describe.each([
  ['assembly', createAssemblyActions, { deleteInstance: { path: '/Pipeline/Left' } }],
  ['diagnostic', createDiagnosticActions, { delete: '/Dcm/SpeedDid' }],
])('%s authoring', (kind, create, request) => {
  function setup() {
    const session = sessionForEdit();
    const deps = { invalidateAfterEdit: vi.fn(), acceptIntegration: vi.fn() };
    const actions = create(session, deps);
    return {
      ...session,
      ...deps,
      preview: actions.previewAssemblyChange ?? actions.previewDiagnosticChange,
      apply: actions.applyAssemblyChange ?? actions.applyDiagnosticChange,
    };
  }

  test('a rejected preview revision preserves the workspace and releases the write lock', async () => {
    const { call, stateRef, preview, apply, running, invalidateAfterEdit } = setup();
    const original = stateRef.current.workspace;
    call
      .mockResolvedValueOnce({ revision: 'v1' })
      .mockRejectedValueOnce(new Error('revision conflict'));
    const { revision } = await preview(request);
    expect(call).toHaveBeenCalledWith('preview_' + kind + '_change', { request });
    await expect(apply(request, { revision })).rejects.toThrow('revision conflict');
    expect(call).toHaveBeenLastCalledWith('apply_' + kind + '_change', { request, revision });
    expect(invalidateAfterEdit).not.toHaveBeenCalled();
    expect(stateRef.current.workspace).toBe(original);
    expect(stateRef.current).toMatchObject({
      sourceText: 'original',
      savePreview: { revision: 'v1' },
      busy: null,
    });
    expect(running.current).toBe(false);
  });

  test('blocks drafts, concurrent writes and late replies after a project switch', async () => {
    const { call, stateRef, epoch, apply, invalidateAfterEdit } = setup();
    stateRef.current.integrationUnapplied = true;
    await expect(apply(request)).rejects.toThrow();
    stateRef.current.integrationUnapplied = false;
    const pending = Promise.withResolvers();
    call.mockReturnValueOnce(pending.promise);
    const first = apply(request);
    expect(await apply(request)).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
    epoch.current++;
    const next = { dirty: false, name: 'Other ECU' };
    stateRef.current.workspace = next;
    pending.resolve(edited);
    expect(await first).toBeNull();
    expect(invalidateAfterEdit).not.toHaveBeenCalled();
    expect(stateRef.current.workspace).toBe(next);
  });

  test('successful write invalidates previews and reconciles selection, open source and inspection', async () => {
    const { call, stateRef, apply, acceptIntegration, invalidateAfterEdit } = setup();
    const report = { diagnostics: [] };
    const result = {
      ...edited,
      path: kind === 'assembly' ? request.deleteInstance.path : request.delete,
    };
    const replies = {
      ['apply_' + kind + '_change']: result,
      project_projection: project,
      assembly_projection: assembly,
      read_project_source: 'updated',
      inspect_integration: report,
    };
    call.mockImplementation(async (command) => replies[command]);
    expect(await apply(request)).toMatchObject({ result, projection: project });
    expect(invalidateAfterEdit).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledWith('read_project_source', { sourceId: 'source' });
    expect(acceptIntegration).toHaveBeenCalledWith(report);
    expect(stateRef.current).toMatchObject({
      workspace: result.workspace,
      objectSelection: ['kept'],
      activeFieldId: null,
      activeSourceId: 'source',
      sourceText: 'updated',
      savePreview: null,
      generationPreview: null,
      notice: { tone: 'success' },
      busy: null,
    });
    if (kind === 'assembly') expect(stateRef.current.assemblyProjection).toBe(assembly);
  });

  test('failed projection refresh retains the applied workspace and surfaces the failure', async () => {
    const { call, stateRef, apply } = setup();
    call
      .mockResolvedValueOnce(edited)
      .mockRejectedValueOnce(new Error('projection unavailable'))
      .mockResolvedValue(assembly);
    const outcome = await apply(request);
    expect(outcome.projection).toBeNull();
    expect(stateRef.current.workspace).toBe(edited.workspace);
    expect(stateRef.current.notice.tone).toBe(kind === 'assembly' ? 'warning' : 'error');
    expect(stateRef.current.sourceText).toBeNull();
    if (kind === 'assembly') expect(outcome.refreshFailed).toBe(true);
  });
});

test('assembly loads only publish complete projections for the active fingerprint', async () => {
  const session = sessionForEdit();
  const actions = createAssemblyActions(session, {
    invalidateAfterEdit: vi.fn(),
    acceptIntegration: vi.fn(),
  });
  session.call
    .mockResolvedValueOnce(assembly)
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ compositions: ['/Other'] });
  expect(await actions.loadAssemblyProjection()).toBe(assembly);
  expect(await actions.loadAssemblyProjection()).toBeNull();
  const pending = actions.loadAssemblyProjection();
  session.stateRef.current.projection = project;
  expect(await pending).toBeNull();
  expect(session.stateRef.current.assemblyProjection).toBe(assembly);
});

test('diagnostic defaults are optional and an unopened project cannot preview or write', async () => {
  const session = sessionForEdit();
  const actions = createDiagnosticActions(session, {
    invalidateAfterEdit: vi.fn(),
    acceptIntegration: vi.fn(),
  });
  session.call.mockRejectedValueOnce(new Error('defaults unavailable'));
  expect(await actions.loadDiagnosticDefaults()).toBeNull();
  session.stateRef.current.workspace = null;
  await expect(actions.previewDiagnosticChange({ delete: '/Dcm/Did' })).rejects.toThrow();
  await expect(actions.applyDiagnosticChange({ delete: '/Dcm/Did' })).rejects.toThrow();
  expect(session.call).toHaveBeenCalledTimes(1);
});

function bench() {
  const session = sessionForEdit();
  const history = Array.from({ length: 30 }, (_, id) => ({ id }));
  const snapshot = { traces: [{ id: 4 }, { id: 8 }] };
  session.patchState({
    testbenchUdsHistory: history,
    testbenchSnapshot: snapshot,
    testbenchError: 'old',
    testbenchRejection: { code: 'old' },
  });
  let pending;
  const actions = createTestbenchActions(session, {
    run: (_operation, execute, accept) => {
      pending = execute().then(accept);
      return pending;
    },
  });
  return {
    ...session,
    actions,
    history,
    snapshot,
    invoke: (name, ...args) => {
      actions[name](...args);
      return pending;
    },
  };
}

describe('Virtual ECU command boundary', () => {
  test.each([
    [
      'sendVirtualEcuCan',
      'virtual_ecu_send_can',
      {
        channelId: 0,
        canId: 0x7ff,
        extended: false,
        fd: false,
        frameId: null,
        rawPayloadHex: '00',
        advanceMs: 0,
      },
    ],
    [
      'setVirtualEcuComMRequest',
      'virtual_ecu_set_comm_request',
      { channelId: 0, requested: false, advanceMs: null },
    ],
    [
      'injectVirtualEcuNmFrame',
      'virtual_ecu_inject_nm_frame',
      { channelId: 0, sourceNodeId: 255, repeatMsgRequest: false, userDataHex: null, advanceMs: 0 },
    ],
    [
      'injectVirtualEcuBusOff',
      'virtual_ecu_inject_bus_off',
      { channelId: 0, mode: 'latch_off', advanceMs: null },
    ],
    [
      'setVirtualEcuRxMute',
      'virtual_ecu_set_rx_mute',
      { frameId: 'Speed', muted: false, advanceMs: 0 },
    ],
    [
      'replayVirtualEcuTrace',
      'virtual_ecu_replay_trace',
      {
        content: 'invalid',
        sourceLabel: null,
        format: null,
        chunkSpanMs: null,
        maxFramesPerChunk: 1,
      },
    ],
  ])(
    '%s forwards zero/false/null values and separates transport errors from ECU rejections',
    async (action, command, request) => {
      const { call, invoke, stateRef, history, snapshot } = bench();
      const rejection = { code: 'INVALID_STATE' };
      const next = { traces: [] };
      let turnCalls = 0;
      call.mockImplementation(async (cmd) => {
        if (cmd === 'testbench_status') return snapshot;
        turnCalls += 1;
        if (turnCalls === 1) throw new Error('offline');
        return { snapshot: next, rejection };
      });
      await expect(invoke(action, request)).rejects.toThrow('offline');
      expect(call).toHaveBeenCalledWith(command, { request });
      expect(call).toHaveBeenCalledWith('testbench_status');
      expect(stateRef.current).toMatchObject({
        testbenchError: 'offline',
        testbenchRejection: null,
        testbenchSnapshot: snapshot,
      });
      await invoke(action, request);
      expect(stateRef.current).toMatchObject({
        testbenchError: null,
        testbenchRejection: rejection,
        testbenchSnapshot: next,
      });
      expect(stateRef.current.testbenchUdsHistory).toBe(history);
    },
  );

  test('UDS and DTC refresh keep the latest 30 actual replies and skip rejected requests', async () => {
    const { call, invoke, stateRef, history } = bench();
    const request = { requestHex: '19 02 FF', label: null };
    const response = { snapshot: { traces: [] }, rejection: null };
    call
      .mockResolvedValueOnce({ ...response, udsResponse: { id: 31 } })
      .mockResolvedValueOnce({ ...response, rejection: { code: 'busy' } })
      .mockResolvedValueOnce({ ...response, udsResponse: { id: 32 } });
    await invoke('sendVirtualEcuUds', request);
    expect(call).toHaveBeenCalledWith('virtual_ecu_send_uds', { request });
    await invoke('refreshVirtualEcuDtcs');
    expect(stateRef.current.testbenchUdsHistory).toEqual([{ id: 31 }, ...history.slice(0, 29)]);
    await invoke('refreshVirtualEcuDtcs');
    expect(stateRef.current.testbenchUdsHistory).toEqual([
      { id: 32 },
      { id: 31 },
      ...history.slice(0, 28),
    ]);
  });

  test('managed rebuild clears transient failures and keeps formal output and configuration issues', async () => {
    const { call, invoke, stateRef, patchState } = bench();
    const issue = { category: 'configuration', code: 'UNMAPPED' };
    patchState({
      built: { path: 'formal' },
      operationIssues: [{ code: 'OLD' }],
      integrationIssues: [issue, { category: 'tool' }, { code: 'UNSAVED_CHANGES' }],
    });
    call.mockResolvedValueOnce({ snapshot: { traces: [] }, log: 'built' });
    await invoke('buildTestbenchEcu');
    expect(call).toHaveBeenCalledWith('build_testbench_ecu', {
      outputDirectory: null,
      buildDirectory: null,
    });
    expect(stateRef.current).toMatchObject({
      built: { path: 'formal' },
      operationIssues: [],
      integrationIssues: [issue],
      testbenchBuildLog: 'built',
    });
  });

  test('restart failure resyncs status without dropping history, successful restart clears it', async () => {
    const { call, invoke, history, stateRef, actions } = bench();
    actions.clearTestbenchTraces();
    expect(stateRef.current.testbenchClearedBeforeId).toBe(8);
    const stopped = { traces: [] };
    call
      .mockRejectedValueOnce(new Error('restart failed'))
      .mockResolvedValueOnce(stopped)
      .mockResolvedValueOnce({ traces: [{ id: 9 }] });
    await expect(invoke('restartVirtualEcu', false)).rejects.toThrow('restart failed');
    expect(call).toHaveBeenCalledWith('restart_virtual_ecu', { preserveNvStore: false });
    expect(call).toHaveBeenLastCalledWith('testbench_status');
    expect(stateRef.current.testbenchSnapshot).toBe(stopped);
    expect(stateRef.current.testbenchUdsHistory).toBe(history);
    await invoke('restartVirtualEcu', true);
    expect(stateRef.current.testbenchUdsHistory).toEqual([]);
  });
});
