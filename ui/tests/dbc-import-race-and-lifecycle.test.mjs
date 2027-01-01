// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useWorkbench } from '../src/app/useWorkbench';
import { waitNextPaintFrame } from '../src/features/project/projectActions';
import { resetIpcHydrationCaches } from '../src/ipc/hydrateProjection';
import { previewLanguage } from '../src/i18n';
import { mockCapabilities, mockProjection, mockWorkspace } from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCompactWireProjection({
  fingerprint = '1:1',
  definitionFingerprint = 'def-fp-live',
  fieldCount = 12,
  omittedTemplates = false,
  dirty = false,
  sourceId = 'src-a',
  sourcePath = '/work/a.arxml',
} = {}) {
  const fields = [];
  for (let i = 0; i < fieldCount; i += 1) {
    fields.push({
      i: `f-${i}`,
      o: 1,
      d: 0,
      v: String(i),
      ...(i === 0 ? { pv: { kind: 'definitionDefault' }, lk: 0 } : {}),
    });
  }
  return {
    workspaceEpoch: 'epoch-1',
    inputFingerprint: fingerprint,
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'rules-sha' },
    definitionFingerprint,
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/work/demo.autra',
    dirty,
    sources: [
      { sourceId, path: sourcePath, readonly: false, sha256: 'sha-a' },
      { sourceId: 'src-b', path: '/work/b.arxml', readonly: false, sha256: 'sha-b' },
    ],
    objects: [],
    fields: [],
    references: [],
    referenceCandidates: [],
    referenceTargetsByDefinition: {},
    instanceDefinitions: [],
    definitionTemplates: omittedTemplates
      ? {}
      : {
          '/AUTOSAR/EcucDefs/Com': {
            definition: {
              definitionId: '/AUTOSAR/EcucDefs/Com',
              description: null,
              elementKind: 'ECUC-MODULE-DEF',
              kind: null,
              lowerMultiplicity: 0,
              upperMultiplicity: 1,
              unit: null,
              minimum: null,
              maximum: null,
              enumeration: [],
              defaultValue: null,
              defaultOrigin: null,
              referenceDestinations: [],
              writable: true,
              reason: null,
            },
            fields: [],
            children: [],
            referenceOptions: [],
          },
        },
    parentInstanceDefinitions: {},
    extensionDefinitions: [],
    diagnostics: [],
    validation: [],
    capabilities: [],
    acceptedExtensionDefinitions: [],
    compact: {
      kinds: ['AR-PACKAGE', 'ECUC-MODULE-CONFIGURATION-VALUES', 'ECUC-INTEGER-PARAM-DEF'],
      definitionIds: ['/AUTOSAR/EcucDefs/Com', '/AUTOSAR/EcucDefs/Com/ComPduId'],
      reasons: [],
      locks: [{ reason: 'readOnlySourceFile', editableHint: 'Make writable' }],
      fieldDefinitions: [{ d: 1, ek: 2, k: 'integer', lo: 0, hi: 1, e: [], rd: [] }],
      objects: [
        { i: 'pkg-0', s: 0, n: 'Root', k: 0 },
        { i: 'mod-com', p: 0, s: 0, n: 'Com', k: 1, d: 0 },
      ],
      fields,
      extraReferences: [],
      refTargets: [],
      extraRefTargets: {},
      parentDefs: [],
      definitionTemplatesOmitted: omittedTemplates,
    },
  };
}

function makeDeltaPreview(revision = 'delta-rev-1') {
  return {
    revision,
    targetChannel: 'ChassisCan',
    clusterShortName: 'ChassisCan',
    clusterPath: '/Extract/ChassisCan',
    dbcPath: '/tmp/chassis.dbc',
    ecuNode: 'BMS',
    availableEcuNodes: ['BMS'],
    dbcFileName: 'chassis.dbc',
    stats: {
      addedMessages: 1,
      modifiedMessages: 0,
      removedMessages: 0,
      addedSignals: 2,
      modifiedSignals: 0,
      removedSignals: 0,
      unchangedMessages: 1,
      unchangedSignals: 2,
    },
    hasChanges: true,
    canApply: true,
    messages: [],
    impact: [],
    preserved: [],
    findings: [],
    files: [{ path: 'extract.arxml', changed: true, before: '<A/>', after: '<B/>' }],
  };
}

function makeIntegrationReport(overrides = {}) {
  return {
    description: {
      signals: [{ port: 'Speed', canId: 256, extended: false }],
      schedule: { entities: [{ application: true, periodMs: 10 }] },
    },
    diagnostics: [],
    hostVerification: { applicable: true, summary: 'ready', prerequisites: [] },
    layers: null,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  resetIpcHydrationCaches();
  previewLanguage('zh-CN');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  resetIpcHydrationCaches();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
});

describe('F5: missing definition template cache recovery without replaying write commands', () => {
  test('write command apply_dbc_delta_update recovers omitted templates via read-only project_projection and never replays write', async () => {
    const caps0 = mockCapabilities({
      fingerprint: '1:1',
      hasWorkspace: true,
      definitionFingerprint: 'def-fp-missing',
    });
    const caps1 = mockCapabilities({
      fingerprint: '1:2',
      hasWorkspace: true,
      definitionFingerprint: 'def-fp-missing',
    });

    const writeCalls = [];
    const readProjCalls = [];

    native.invoke.mockImplementation(async (command, payload) => {
      if (command === 'workbench_capabilities') return caps0;
      if (command === 'apply_dbc_delta_update') {
        writeCalls.push(payload);
        // Simulate an extreme cache miss where backend returned definitionTemplatesOmitted: true
        // for a fingerprint that is not in the client's LRU cache.
        return {
          inputFingerprint: '1:1',
          capabilities: caps1,
          value: {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: false }),
            projection: makeCompactWireProjection({
              fingerprint: '1:2',
              definitionFingerprint: 'def-fp-missing',
              omittedTemplates: true,
              dirty: true,
            }),
            stats: {
              addedMessages: 3,
              modifiedMessages: 1,
              removedMessages: 0,
              changedFiles: 2,
            },
            changedFiles: 2,
          },
        };
      }
      if (command === 'project_projection') {
        readProjCalls.push(payload);
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps1,
          value: makeCompactWireProjection({
            fingerprint: payload.fingerprint,
            definitionFingerprint: 'def-fp-missing',
            omittedTemplates: false,
            dirty: true,
          }),
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });

    const preview = makeDeltaPreview('rev-f5');
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ integrationCandidate: false }),
        projection: mockProjection({
          inputFingerprint: '1:1',
          definitionFingerprint: 'def-fp-missing',
        }),
        dbcDeltaOpen: true,
        dbcDeltaTargetChannel: '/Extract/ChassisCan',
        dbcDeltaPath: '/tmp/chassis.dbc',
        dbcDeltaEcuNode: 'BMS',
        dbcDeltaEncoding: 'auto',
        dbcDeltaPreview: preview,
        dbcDeltaPreviewInputs: {
          targetChannel: '/Extract/ChassisCan',
          dbcPath: '/tmp/chassis.dbc',
          ecuNode: 'BMS',
          encoding: 'auto',
        },
      });
    });

    await act(async () => {
      await result.current.confirmDbcDeltaUpdate();
    });

    // Write command MUST execute strictly once (never replayed!).
    expect(writeCalls).toHaveLength(1);
    // Recovery MUST issue a read-only `project_projection` WITHOUT `knownDefinitionFingerprint`.
    expect(readProjCalls).toHaveLength(1);
    expect(readProjCalls[0]).toEqual({ fingerprint: '1:2' });
    expect(readProjCalls[0]).not.toHaveProperty('knownDefinitionFingerprint');
    // Projection hydrated losslessly with full templates, locks, and provenance!
    expect(Object.keys(result.current.projection.definitionTemplates)).toEqual([
      '/AUTOSAR/EcucDefs/Com',
    ]);
    expect(result.current.projection.fields).toHaveLength(12);
    expect(result.current.projection.fields[0].provenance).toEqual({ kind: 'definitionDefault' });
    expect(result.current.projection.fields[0].lock).toEqual({
      reason: 'readOnlySourceFile',
      editableHint: 'Make writable',
    });
  });

  test('read-only project_projection recovers omitted templates without knownDefinitionFingerprint', async () => {
    const caps = mockCapabilities({
      fingerprint: '2:1',
      hasWorkspace: true,
      definitionFingerprint: 'def-fp-read',
    });
    const projCalls = [];
    native.invoke.mockImplementation(async (command, payload) => {
      if (command === 'workbench_capabilities') return caps;
      if (command === 'project_projection') {
        projCalls.push(payload);
        const isFirst = projCalls.length === 1;
        return {
          inputFingerprint: '2:1',
          capabilities: caps,
          value: makeCompactWireProjection({
            fingerprint: '2:1',
            definitionFingerprint: 'def-fp-read',
            omittedTemplates: isFirst,
          }),
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await result.current.refreshProjection({ force: true });
    });

    expect(projCalls).toHaveLength(2);
    expect(projCalls[1]).toEqual({ fingerprint: '2:1' });
    expect(Object.keys(result.current.projection.definitionTemplates)).toEqual([
      '/AUTOSAR/EcucDefs/Com',
    ]);
  });
});

describe('F3 & F6: delayed acceptIntegration preserves previews/drafts/#1282 save errors and read_project_source guards races', () => {
  test('F3: delayed inspect_integration after DBC import updates validation without clearing real opened save previews (requestSave/saveProject), active drafts, or #1282 saveErrorNotice', async () => {
    const caps0 = mockCapabilities({ fingerprint: '3:1', hasWorkspace: true });
    const caps1 = mockCapabilities({ fingerprint: '3:2', hasWorkspace: true });
    const inspectDef = deferred();
    const realIntegrationPreview = {
      revision: 'int-save-rev-1',
      files: [{ path: '/work/a.arxml', changed: true, before: '<A/>', after: '<C/>' }],
    };
    const realSavePreview = {
      revision: 'save-rev-1',
      files: [{ path: '/work/a.arxml', changed: true, before: '<A/>', after: '<B/>' }],
    };

    native.invoke.mockImplementation(async (command) => {
      if (command === 'workbench_capabilities') return caps0;
      if (command === 'apply_dbc_delta_update') {
        return {
          inputFingerprint: '3:1',
          capabilities: caps1,
          value: {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: true }),
            projection: makeCompactWireProjection({ fingerprint: '3:2', dirty: true }),
            stats: { addedMessages: 1, modifiedMessages: 0, removedMessages: 0, changedFiles: 1 },
            changedFiles: 1,
          },
        };
      }
      if (command === 'inspect_integration') {
        return inspectDef.promise;
      }
      if (command === 'preview_integration_save') {
        return { inputFingerprint: '3:2', capabilities: caps1, value: realIntegrationPreview };
      }
      if (command === 'preview_save_project') {
        return { inputFingerprint: '3:2', capabilities: caps1, value: realSavePreview };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });

    const preview = makeDeltaPreview('rev-f3');
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ integrationCandidate: true }),
        projection: mockProjection({ inputFingerprint: '3:1' }),
        dbcDeltaOpen: true,
        dbcDeltaTargetChannel: '/Extract/ChassisCan',
        dbcDeltaPath: '/tmp/chassis.dbc',
        dbcDeltaEcuNode: 'BMS',
        dbcDeltaEncoding: 'auto',
        dbcDeltaPreview: preview,
        dbcDeltaPreviewInputs: {
          targetChannel: '/Extract/ChassisCan',
          dbcPath: '/tmp/chassis.dbc',
          ecuNode: 'BMS',
          encoding: 'auto',
        },
      });
    });

    const confirmPromise = result.current.confirmDbcDeltaUpdate();

    // Wait until apply_dbc_delta_update committed and inspect_integration is in flight.
    await vi.waitFor(() => {
      expect(native.invoke).toHaveBeenCalledWith(
        'inspect_integration',
        expect.objectContaining({ fingerprint: '3:2' }),
      );
    });

    // Interleave REAL save-preview entrypoints (`requestSave` -> `preview_integration_save`,
    // and `saveProject` -> `preview_save_project`) while background inspect_integration is pending!
    await act(async () => {
      await result.current.requestSave();
    });
    await vi.waitFor(() => {
      expect(result.current.integrationPreview).toEqual(realIntegrationPreview);
    });

    act(() => {
      result.current.saveProject();
    });
    await vi.waitFor(() => {
      expect(result.current.savePreview).toEqual(realSavePreview);
    });

    // Also hold an active integration draft, projectPreview, and #1282 persistent saveErrorNotice.
    const openProjectPreview = {
      directory: '/work/out',
      manifestPath: '/work/out/demo.autra',
      files: [],
    };
    const persistentSaveErr = { tone: 'error', text: 'Disk full', persistent: true };
    act(() => {
      result.current.store.patch({
        projectPreview: openProjectPreview,
        saveErrorNotice: persistentSaveErr,
        integrationUnapplied: true,
        integrationPeriod: '25',
      });
    });

    // Now the delayed background inspect_integration resolves!
    const report = makeIntegrationReport();
    await act(async () => {
      inspectDef.resolve({
        inputFingerprint: '3:2',
        capabilities: caps1,
        value: report,
      });
      await confirmPromise;
    });

    // Background inspection result MUST be written...
    expect(result.current.integrationInspection).toEqual(report);
    expect(result.current.stages.validate.state).toBe('done');
    // ...while NEVER clearing real opened save previews, active draft, or #1282 persistent save error!
    expect(result.current.integrationPreview).toEqual(realIntegrationPreview);
    expect(result.current.savePreview).toEqual(realSavePreview);
    expect(result.current.projectPreview).toEqual(openProjectPreview);
    expect(result.current.integrationUnapplied).toBe(true);
    expect(result.current.integrationPeriod).toBe('25');
    expect(result.current.saveErrorNotice).toEqual(persistentSaveErr);
  });

  test('F6: background read_project_source ignores late success and late error after tab switch or newer sourceReadSeq', async () => {
    const caps0 = mockCapabilities({ fingerprint: '4:1', hasWorkspace: true });
    const caps1 = mockCapabilities({ fingerprint: '4:2', hasWorkspace: true });
    const bgReadA = deferred();
    const freshReadA = deferred();
    let readACount = 0;

    native.invoke.mockImplementation(async (command, payload) => {
      if (command === 'workbench_capabilities') return caps0;
      if (command === 'apply_dbc_delta_update') {
        return {
          inputFingerprint: '4:1',
          capabilities: caps1,
          value: {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: false }),
            projection: makeCompactWireProjection({ fingerprint: '4:2', dirty: true }),
            stats: { addedMessages: 1, modifiedMessages: 0, removedMessages: 0, changedFiles: 1 },
            changedFiles: 1,
          },
        };
      }
      if (command === 'read_project_source') {
        if (payload.sourceId === 'src-a') {
          readACount += 1;
          return readACount === 1 ? bgReadA.promise : freshReadA.promise;
        }
        return { inputFingerprint: '4:2', capabilities: caps1, value: '<SRC_B/>' };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });

    const preview = makeDeltaPreview('rev-f6');
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ integrationCandidate: false }),
        projection: mockProjection({
          inputFingerprint: '4:1',
          sources: [
            { sourceId: 'src-a', path: '/work/a.arxml', readonly: false, sha256: 'sha-a' },
            { sourceId: 'src-b', path: '/work/b.arxml', readonly: false, sha256: 'sha-b' },
          ],
        }),
        tabs: [{ kind: 'source', sourceId: 'src-a' }],
        activeDocument: { kind: 'source', sourceId: 'src-a' },
        activeSourceId: 'src-a',
        dbcDeltaOpen: true,
        dbcDeltaTargetChannel: '/Extract/ChassisCan',
        dbcDeltaPath: '/tmp/chassis.dbc',
        dbcDeltaEcuNode: 'BMS',
        dbcDeltaEncoding: 'auto',
        dbcDeltaPreview: preview,
        dbcDeltaPreviewInputs: {
          targetChannel: '/Extract/ChassisCan',
          dbcPath: '/tmp/chassis.dbc',
          ecuNode: 'BMS',
          encoding: 'auto',
        },
      });
    });

    const confirmPromise = result.current.confirmDbcDeltaUpdate();

    await vi.waitFor(() => {
      expect(readACount).toBe(1);
    });

    // User switches to Source B and then back to Source A (starting a newer readSource(src-a))!
    await act(async () => {
      await result.current.readSource('src-b');
    });
    expect(result.current.sourceText).toBe('<SRC_B/>');

    const freshReadPromise = result.current.readSource('src-a');
    await vi.waitFor(() => {
      expect(readACount).toBe(2);
    });

    // Now the newer read resolves first with fresh text...
    await act(async () => {
      freshReadA.resolve({
        inputFingerprint: '4:2',
        capabilities: caps1,
        value: '<FRESH_A/>',
      });
      await freshReadPromise;
    });
    expect(result.current.sourceText).toBe('<FRESH_A/>');

    // ...and the stale background read from confirmDbcDeltaUpdate rejects AFTERWARDS.
    // Because sourceReadSeq advanced, it MUST NOT clear sourceText or show a stale error toast!
    await act(async () => {
      bgReadA.reject(new Error('stale background source failure'));
      await confirmPromise;
    });
    expect(result.current.sourceText).toBe('<FRESH_A/>');
    expect(result.current.notice?.tone).not.toBe('error');
  });

  test('F6: background read_project_source ignores late success after user switches away to communication tab', async () => {
    const caps0 = mockCapabilities({ fingerprint: '5:1', hasWorkspace: true });
    const caps1 = mockCapabilities({ fingerprint: '5:2', hasWorkspace: true });
    const bgReadA = deferred();

    native.invoke.mockImplementation(async (command) => {
      if (command === 'workbench_capabilities') return caps0;
      if (command === 'apply_dbc_delta_update') {
        return {
          inputFingerprint: '5:1',
          capabilities: caps1,
          value: {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: false }),
            projection: makeCompactWireProjection({ fingerprint: '5:2', dirty: true }),
            stats: { addedMessages: 1, modifiedMessages: 0, removedMessages: 0, changedFiles: 1 },
            changedFiles: 1,
          },
        };
      }
      if (command === 'read_project_source') return bgReadA.promise;
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });

    const preview = makeDeltaPreview('rev-f6-tab');
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ integrationCandidate: false }),
        projection: mockProjection({
          inputFingerprint: '5:1',
          sources: [{ sourceId: 'src-a', path: '/work/a.arxml', readonly: false, sha256: 'sha-a' }],
        }),
        tabs: [{ kind: 'source', sourceId: 'src-a' }],
        activeDocument: { kind: 'source', sourceId: 'src-a' },
        activeSourceId: 'src-a',
        dbcDeltaOpen: true,
        dbcDeltaTargetChannel: '/Extract/ChassisCan',
        dbcDeltaPath: '/tmp/chassis.dbc',
        dbcDeltaEcuNode: 'BMS',
        dbcDeltaEncoding: 'auto',
        dbcDeltaPreview: preview,
        dbcDeltaPreviewInputs: {
          targetChannel: '/Extract/ChassisCan',
          dbcPath: '/tmp/chassis.dbc',
          ecuNode: 'BMS',
          encoding: 'auto',
        },
      });
    });

    const confirmPromise = result.current.confirmDbcDeltaUpdate();
    await vi.waitFor(() => {
      expect(native.invoke).toHaveBeenCalledWith(
        'read_project_source',
        expect.objectContaining({ sourceId: 'src-a' }),
      );
    });

    // User switches to Communication tab before background read finishes.
    act(() => {
      result.current.openDocument({ kind: 'communication' });
    });

    await act(async () => {
      bgReadA.resolve({
        inputFingerprint: '5:2',
        capabilities: caps1,
        value: '<STALE_A/>',
      });
      await confirmPromise;
    });

    expect(result.current.activeDocument).toEqual({ kind: 'communication' });
    expect(result.current.sourceText).toBeNull();
  });
});

describe('F7: concurrency boundaries (mid-hydration cancel/switch, undo/redo) and waitNextPaintFrame fallback', () => {
  test('cancelOperation mid-async-hydration after entering first field slice aborts subsequent slices and leaves state unpolluted', async () => {
    vi.useFakeTimers();
    let fakeNow = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);

    const caps0 = mockCapabilities({ fingerprint: '6:1', hasWorkspace: true });
    const capsCancel = mockCapabilities({ fingerprint: '6:1', hasWorkspace: true });
    const projDef = deferred();

    native.invoke.mockImplementation(async (command) => {
      if (command === 'workbench_capabilities') return caps0;
      if (command === 'project_projection') return projDef.promise;
      if (command === 'cancel_operation') {
        return { inputFingerprint: '6:1', capabilities: capsCancel, value: null };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });

    const refreshPromise = result.current.refreshProjection({ force: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(native.invoke).toHaveBeenCalledWith(
      'project_projection',
      expect.objectContaining({ fingerprint: '6:1' }),
    );

    // 1,536 fields span 3 async hydration slices of 512 ([0..511], [512..1023], [1024..1535]).
    // Instrument slice boundaries so reading field 511 exceeds the 6 ms slice budget and
    // forces a real macrotask yield strictly between slice 0 and slice 1.
    const wireProj = makeCompactWireProjection({ fingerprint: '6:1', fieldCount: 1536 });
    const field0 = wireProj.compact.fields[0];
    const field511 = wireProj.compact.fields[511];
    const field512 = wireProj.compact.fields[512];
    const field1024 = wireProj.compact.fields[1024];
    let slice0StartRead = false;
    let slice0EndRead = false;
    let slice1StartRead = false;
    let slice2StartRead = false;
    Object.defineProperty(wireProj.compact.fields, 0, {
      configurable: true,
      enumerable: true,
      get() {
        slice0StartRead = true;
        return field0;
      },
    });
    Object.defineProperty(wireProj.compact.fields, 511, {
      configurable: true,
      enumerable: true,
      get() {
        slice0EndRead = true;
        fakeNow += 20;
        return field511;
      },
    });
    Object.defineProperty(wireProj.compact.fields, 512, {
      configurable: true,
      enumerable: true,
      get() {
        slice1StartRead = true;
        return field512;
      },
    });
    Object.defineProperty(wireProj.compact.fields, 1024, {
      configurable: true,
      enumerable: true,
      get() {
        slice2StartRead = true;
        return field1024;
      },
    });

    projDef.resolve({
      inputFingerprint: '6:1',
      capabilities: caps0,
      value: wireProj,
    });

    // Advance only the initial 4 ms yield: hydration MUST enter slice 0 (fields 0..511)
    // and then pause at the macrotask yield BEFORE slice 1 (field 512).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4);
    });
    expect(slice0StartRead).toBe(true);
    expect(slice0EndRead).toBe(true);
    expect(slice1StartRead).toBe(false);

    // Cancel strictly mid-slice, then flush timers so the yielded slice resumes and aborts.
    await act(async () => {
      await result.current.cancelOperation();
      await vi.advanceTimersByTimeAsync(20);
      await refreshPromise;
    });

    // Subsequent slices MUST NOT execute and cancelled projection MUST NOT pollute state.
    expect(slice1StartRead).toBe(false);
    expect(slice2StartRead).toBe(false);
    expect(wireProj.compact).toBeDefined();
    expect(result.current.projection).toBeNull();
  });

  test('undoWorkspace interleaving with out-of-order inspect_integration preserves newer report when older report arrives late', async () => {
    const caps0 = mockCapabilities({
      fingerprint: '7:1',
      hasWorkspace: true,
      canUndo: true,
      undoLabel: 'DBC import',
    });
    const capsAfterUndo = mockCapabilities({
      fingerprint: '7:2',
      hasWorkspace: true,
      canUndo: false,
      canRedo: true,
      redoLabel: 'DBC import',
    });
    const staleInspect = deferred();
    const freshInspect = deferred();
    let inspectCalls = 0;

    native.invoke.mockImplementation(async (command, payload) => {
      if (command === 'workbench_capabilities') return caps0;
      if (command === 'inspect_integration') {
        inspectCalls += 1;
        return inspectCalls === 1 ? staleInspect.promise : freshInspect.promise;
      }
      if (command === 'undo_workspace') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: capsAfterUndo,
          value: {
            workspace: mockWorkspace({ dirty: false, integrationCandidate: true }),
            projection: makeCompactWireProjection({ fingerprint: '7:2', dirty: false }),
            label: 'DBC import',
          },
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ dirty: true, integrationCandidate: true }),
        projection: mockProjection({ inputFingerprint: '7:1', dirty: true }),
      });
    });

    // Trigger auto-inspection on 7:1...
    await vi.waitFor(() => {
      expect(inspectCalls).toBe(1);
    });

    // ...before 7:1 inspection returns, user runs Undo (advancing to 7:2).
    const undoPromise = result.current.undoWorkspace();
    await vi.waitFor(() => {
      expect(inspectCalls).toBe(2);
    });

    const staleReport = makeIntegrationReport({
      description: null,
      diagnostics: [
        {
          category: 'input',
          code: 'STALE',
          file: null,
          object: null,
          message: 'stale',
          remedy: '',
        },
      ],
    });
    const freshReport = makeIntegrationReport();

    // True out-of-order race: NEWER 7:2 report publishes FIRST...
    await act(async () => {
      freshInspect.resolve({
        inputFingerprint: '7:2',
        capabilities: capsAfterUndo,
        value: freshReport,
      });
      await undoPromise;
    });
    expect(result.current.projection?.inputFingerprint).toBe('7:2');
    expect(result.current.integrationInspection).toEqual(freshReport);
    expect(result.current.stages.validate.state).toBe('done');
    expect(result.current.integrationIssues).toEqual([]);

    // ...and OLDER 7:1 error report arrives AFTERWARDS; it MUST NOT overwrite the published new report!
    await act(async () => {
      staleInspect.resolve({ inputFingerprint: '7:1', capabilities: caps0, value: staleReport });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.projection?.inputFingerprint).toBe('7:2');
    expect(result.current.integrationInspection).toEqual(freshReport);
    expect(result.current.stages.validate.state).toBe('done');
    expect(result.current.integrationIssues).toEqual([]);
  });

  test('waitNextPaintFrame resolves via 32 ms fallback when rAF is paused and cancels pending rAF', async () => {
    vi.useFakeTimers();
    const cancelSpy = vi.fn();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 77);
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(cancelSpy);

    const onSettled = vi.fn();
    const promise = waitNextPaintFrame().then(onSettled);

    await vi.advanceTimersByTimeAsync(31);
    expect(onSettled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(cancelSpy).toHaveBeenCalledWith(77);
  });

  test('waitNextPaintFrame passes exact 32 ms fallback timer ID to clearTimeout on rAF completion and ignores late timer delivery', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    let rafCallback = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallback = cb;
      return 88;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const onSettled = vi.fn();
    const promise = waitNextPaintFrame().then(onSettled);

    const fallbackIdx = setTimeoutSpy.mock.calls.findIndex(([, delay]) => delay === 32);
    expect(fallbackIdx).toBeGreaterThanOrEqual(0);
    const fallbackTimerId = setTimeoutSpy.mock.results[fallbackIdx]?.value;
    const fallbackCallback = setTimeoutSpy.mock.calls[fallbackIdx]?.[0];
    expect(fallbackTimerId).toBeDefined();
    expect(typeof fallbackCallback).toBe('function');

    expect(typeof rafCallback).toBe('function');
    rafCallback(16);
    // rAF branch MUST immediately clear the exact timer ID returned by setTimeout(..., 32).
    expect(clearTimeoutSpy).toHaveBeenCalledWith(fallbackTimerId);

    await vi.advanceTimersByTimeAsync(4);
    await promise;

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(cancelSpy).not.toHaveBeenCalled();

    // Advancing past the 32 ms window and even firing a late timer callback MUST NOT settle twice.
    await vi.advanceTimersByTimeAsync(100);
    fallbackCallback();
    await Promise.resolve();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  test('F5: write command apply_configuration_change recovers omitted templates via read-only project_projection without replaying write', async () => {
    const caps0 = mockCapabilities({
      fingerprint: '8:1',
      hasWorkspace: true,
      definitionFingerprint: 'def-fp-edit',
    });
    const caps1 = mockCapabilities({
      fingerprint: '8:2',
      hasWorkspace: true,
      definitionFingerprint: 'def-fp-edit',
    });
    const applyCalls = [];
    const projCalls = [];

    native.invoke.mockImplementation(async (command, payload) => {
      if (command === 'workbench_capabilities') return caps0;
      if (command === 'prepare_configuration_change') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps0,
          value: {
            changeRevision: 'chg-rev-1',
            inputFingerprint: '8:1',
            definitionFingerprint: 'def-fp-edit',
            impacts: [],
            diagnostics: [],
          },
        };
      }
      if (command === 'apply_configuration_change') {
        applyCalls.push(payload);
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps1,
          value: {
            projection: makeCompactWireProjection({
              fingerprint: '8:2',
              definitionFingerprint: 'def-fp-edit',
              omittedTemplates: true,
              dirty: true,
            }),
            selectionId: 'mod-com',
            createdIds: [],
            createdFields: [],
          },
        };
      }
      if (command === 'project_projection') {
        projCalls.push(payload);
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps1,
          value: makeCompactWireProjection({
            fingerprint: payload.fingerprint,
            definitionFingerprint: 'def-fp-edit',
            omittedTemplates: false,
            dirty: true,
          }),
        };
      }
      if (command === 'workspace_view') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps1,
          value: mockWorkspace({ dirty: true, integrationCandidate: false }),
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });

    const initialProj = mockProjection({
      inputFingerprint: '8:1',
      definitionFingerprint: 'def-fp-edit',
      objects: [
        {
          objectId: 'mod-com',
          parentId: null,
          sourceId: 'src-a',
          path: '/Root/Com',
          shortName: 'Com',
          kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
          definitionId: '/AUTOSAR/EcucDefs/Com',
          writable: true,
          reason: null,
        },
      ],
      fields: [
        {
          fieldId: 'f-0',
          objectId: 'mod-com',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComPduId',
          elementKind: 'ECUC-INTEGER-PARAM-DEF',
          kind: 'integer',
          lowerMultiplicity: 0,
          upperMultiplicity: 1,
          enumeration: [],
          referenceDestinations: [],
          writable: true,
          reason: null,
          current: { state: 'explicit', value: { kind: 'integer', lexeme: '1' } },
          reference: null,
          linkedEdit: null,
        },
      ],
    });
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ integrationCandidate: false }),
        projection: initialProj,
        changes: [
          {
            op: 'set-value',
            changeId: 'chg-f0',
            field: { kind: 'existing', fieldId: 'f-0' },
            expected: { state: 'explicit', value: { kind: 'integer', lexeme: '1' } },
            value: { state: 'explicit', value: { kind: 'integer', lexeme: '99' } },
          },
        ],
      });
    });

    await act(async () => {
      await result.current.applyField('f-0');
    });

    expect(applyCalls).toHaveLength(1);
    expect(projCalls).toHaveLength(1);
    expect(projCalls[0]).toEqual({ fingerprint: '8:2' });
    expect(projCalls[0]).not.toHaveProperty('knownDefinitionFingerprint');
    expect(Object.keys(result.current.projection.definitionTemplates)).toEqual([
      '/AUTOSAR/EcucDefs/Com',
    ]);
  });

  test('cross-project out-of-order hydration: Project B publishes first while Project A late hydration/callback arrives afterwards without corrupting Project B', async () => {
    const capsA = mockCapabilities({ fingerprint: '9:1', hasWorkspace: true });
    const capsB = mockCapabilities({ fingerprint: '9:3', hasWorkspace: true });
    const projADef = deferred();

    native.invoke.mockImplementation(async (command, payload) => {
      if (command === 'workbench_capabilities') return capsA;
      if (command === 'project_projection') {
        if (payload.fingerprint === '9:1') return projADef.promise;
        return {
          inputFingerprint: '9:3',
          capabilities: capsB,
          value: makeCompactWireProjection({
            fingerprint: '9:3',
            definitionFingerprint: 'def-fp-b',
            sourceId: 'src-proj-b',
            sourcePath: '/work/project-b.arxml',
            fieldCount: 14,
          }),
        };
      }
      if (command === 'open_member_project') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: capsB,
          value: mockWorkspace({ name: 'ProjectB', integrationCandidate: false }),
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ name: 'ProjectA', dirty: false, integrationCandidate: false }),
      });
    });

    // 1. Start refreshing Project A; its projection reply stays in flight.
    const refreshA = result.current.refreshProjection({ force: true });
    await vi.waitFor(() => {
      expect(native.invoke).toHaveBeenCalledWith(
        'project_projection',
        expect.objectContaining({ fingerprint: '9:1' }),
      );
    });

    // 2. Switch directly to Project B and let Project B publish COMPLETELY first!
    await act(async () => {
      await result.current.openMemberProjectPath('/work/ProjectB.autra');
    });
    expect(result.current.workspace?.name).toBe('ProjectB');
    expect(result.current.projection?.inputFingerprint).toBe('9:3');
    expect(result.current.projection?.sources[0]?.path).toBe('/work/project-b.arxml');
    expect(result.current.projection?.fields).toHaveLength(14);

    // 3. ONLY NOW does Project A's late large compact payload arrive and finish its async hydration/callback.
    const lateProjAWire = makeCompactWireProjection({
      fingerprint: '9:1',
      definitionFingerprint: 'def-fp-a',
      sourceId: 'src-proj-a',
      sourcePath: '/work/project-a.arxml',
      fieldCount: 620,
    });
    await act(async () => {
      projADef.resolve({
        inputFingerprint: '9:1',
        capabilities: capsA,
        value: lateProjAWire,
      });
      await refreshA;
    });

    // Project B state MUST remain 100% intact and uncorrupted by Project A's late arrival.
    expect(result.current.workspace?.name).toBe('ProjectB');
    expect(result.current.projection?.inputFingerprint).toBe('9:3');
    expect(result.current.projection?.definitionFingerprint).toBe('def-fp-b');
    expect(result.current.projection?.sources[0]?.path).toBe('/work/project-b.arxml');
    expect(result.current.projection?.fields).toHaveLength(14);
    expect(lateProjAWire.compact).toBeDefined();
  });

  test('consecutive DBC delta import, redoWorkspace, and immediate saveDirect interleave cleanly with background inspect_integration', async () => {
    const caps1 = mockCapabilities({ fingerprint: '10:1', hasWorkspace: true });
    const caps2 = mockCapabilities({
      fingerprint: '10:2',
      hasWorkspace: true,
      canRedo: true,
      redoLabel: 'Redo edit',
    });
    const caps3 = mockCapabilities({ fingerprint: '10:3', hasWorkspace: true, canRedo: false });
    const caps4 = mockCapabilities({ fingerprint: '10:4', hasWorkspace: true, canRedo: false });
    const inspectAfterImport = deferred();
    const inspectAfterRedo = deferred();
    let inspectIdx = 0;

    native.invoke.mockImplementation(async (command, payload) => {
      if (command === 'workbench_capabilities') return caps1;
      if (command === 'apply_dbc_delta_update') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps2,
          value: {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: true }),
            projection: makeCompactWireProjection({ fingerprint: '10:2', dirty: true }),
            stats: { addedMessages: 2, modifiedMessages: 0, removedMessages: 0, changedFiles: 1 },
            changedFiles: 1,
          },
        };
      }
      if (command === 'redo_workspace') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps3,
          value: {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: true }),
            projection: makeCompactWireProjection({ fingerprint: '10:3', dirty: true }),
            label: 'Redo edit',
          },
        };
      }
      if (command === 'preview_integration_save' || command === 'preview_save_project') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps3,
          value: {
            revision: 'save-rev-10',
            files: [{ path: '/work/a.arxml', changed: true, before: '<A/>', after: '<B/>' }],
          },
        };
      }
      if (command === 'save_integration' || command === 'save_project') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps4,
          value: {
            workspace: mockWorkspace({ dirty: false, integrationCandidate: true }),
            error: null,
          },
        };
      }
      if (command === 'project_projection') {
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps4,
          value: makeCompactWireProjection({ fingerprint: '10:4', dirty: false }),
        };
      }
      if (command === 'inspect_integration') {
        inspectIdx += 1;
        if (payload.fingerprint === '10:2') return inspectAfterImport.promise;
        if (payload.fingerprint === '10:3') return inspectAfterRedo.promise;
        return {
          inputFingerprint: payload.fingerprint,
          capabilities: caps4,
          value: makeIntegrationReport(),
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const { result } = renderHook(() => useWorkbench());
    await act(async () => {
      await Promise.resolve();
    });

    const preview = makeDeltaPreview('rev-10');
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace({ integrationCandidate: true }),
        projection: mockProjection({ inputFingerprint: '10:1' }),
        integrationInspection: makeIntegrationReport(),
        dbcDeltaOpen: true,
        dbcDeltaTargetChannel: '/Extract/ChassisCan',
        dbcDeltaPath: '/tmp/chassis.dbc',
        dbcDeltaEcuNode: 'BMS',
        dbcDeltaEncoding: 'auto',
        dbcDeltaPreview: preview,
        dbcDeltaPreviewInputs: {
          targetChannel: '/Extract/ChassisCan',
          dbcPath: '/tmp/chassis.dbc',
          ecuNode: 'BMS',
          encoding: 'auto',
        },
      });
    });

    // 1. Confirm DBC import -> advances to 10:2 and starts background inspect_integration on 10:2.
    const importPromise = result.current.confirmDbcDeltaUpdate();
    await vi.waitFor(() => {
      expect(native.invoke).toHaveBeenCalledWith(
        'inspect_integration',
        expect.objectContaining({ fingerprint: '10:2' }),
      );
    });

    // 2. Immediately invoke Redo before 10:2 inspect resolves -> advances to 10:3 and starts 10:3 inspect.
    const redoPromise = result.current.redoWorkspace();
    await vi.waitFor(() => {
      expect(native.invoke).toHaveBeenCalledWith(
        'inspect_integration',
        expect.objectContaining({ fingerprint: '10:3' }),
      );
    });
    expect(inspectIdx).toBe(2);

    // True out-of-order validation: NEWER 10:3 redo report publishes FIRST...
    const staleErrorReport = makeIntegrationReport({
      description: null,
      diagnostics: [
        {
          category: 'input',
          code: 'STALE_IMPORT',
          file: null,
          object: null,
          message: 'stale',
          remedy: '',
        },
      ],
    });
    const redoReport = makeIntegrationReport();
    await act(async () => {
      inspectAfterRedo.resolve({
        inputFingerprint: '10:3',
        capabilities: caps3,
        value: redoReport,
      });
      await redoPromise;
    });
    expect(result.current.projection?.inputFingerprint).toBe('10:3');
    expect(result.current.integrationInspection).toEqual(redoReport);
    expect(result.current.stages.validate.state).toBe('done');
    expect(result.current.integrationIssues).toEqual([]);

    // ...then OLDER 10:2 import error report arrives late and MUST NOT overwrite 10:3!
    await act(async () => {
      inspectAfterImport.resolve({
        inputFingerprint: '10:2',
        capabilities: caps2,
        value: staleErrorReport,
      });
      await importPromise;
    });

    expect(result.current.projection?.inputFingerprint).toBe('10:3');
    expect(result.current.integrationInspection).toEqual(redoReport);
    expect(result.current.stages.validate.state).toBe('done');
    expect(result.current.integrationIssues).toEqual([]);

    // 3. Immediate saveDirect advances cleanly to clean 10:4.
    await act(async () => {
      await result.current.saveDirect();
    });
    expect(result.current.workspace?.dirty).toBe(false);
    expect(result.current.projection?.dirty).toBe(false);
    expect(result.current.projection?.inputFingerprint).toBe('10:4');
  });
});
