// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useWorkbench } from '../src/app/useWorkbench';
import { emptyLdfImportRequest } from '../src/features/editing/linActions';
import { DbcDeltaDialog } from '../src/features/project/DbcDeltaDialog';
import { LdfImportDialog } from '../src/features/project/LdfImportDialog';
import {
  AddInstanceDialog,
  AddPortDialog,
  RenameInstanceDialog,
} from '../src/features/views/AssemblyAuthoringDialogs';
import { CommunicationGatewayPanel } from '../src/features/views/CommunicationGatewayPanel';
import { buildGatewayViewModel } from '../src/features/views/model/gateway';
import { message, previewLanguage, useLocale } from '../src/i18n';
import { createMockIpcDispatcher } from './fixtures/ui-states/mock-ipc-bridge.mjs';
import {
  buildDbcDeltaModalData,
  buildDiagnosticsHandlers,
} from './fixtures/ui-states/views-advanced.mjs';
import { buildGatewayProjection } from './fixtures/ui-states/views-basic.mjs';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({ invoke: vi.fn(), openDialog: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.openDialog, save: vi.fn() }));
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

const baseCaps = {
  ...mockCapabilities(),
  fingerprint: '1:0',
  definitionFingerprint: 'defs',
  hasWorkspace: false,
  language: 'zh-CN',
};

function okReply(value, inputFingerprint = '1:0', capabilities = baseCaps) {
  return { value, inputFingerprint, capabilities };
}

function makeAssemblyModel() {
  return {
    compositions: ['/App/TopComp'],
    selectedComposition: '/App/TopComp',
    readOnlyReason: null,
    applicationTypes: [
      {
        path: '/App/SwcTypes/SpeedSensor',
        instances: ['/App/TopComp/SpeedSensorInst'],
        supportsMultipleInstantiation: true,
      },
      {
        path: '/App/SwcTypes/BrakeController',
        instances: [],
        supportsMultipleInstantiation: false,
      },
    ],
    instances: [
      {
        path: '/App/TopComp/SpeedSensorInst',
        shortName: 'SpeedSensorInst',
        typePath: '/App/SwcTypes/SpeedSensor',
      },
    ],
    interfaces: [
      {
        path: '/App/Interfaces/VehicleSpeedIf',
        kind: 'SENDER-RECEIVER-INTERFACE',
        members: [
          {
            path: '/App/Interfaces/VehicleSpeedIf/SpeedKmh',
            dataType: '/App/DataTypes/uint16',
            queued: false,
            arguments: [],
          },
        ],
      },
    ],
    objectIdByPath: new Map(),
  };
}

function DbcDeltaHarness({ controller }) {
  const locale = useLocale();
  return React.createElement(DbcDeltaDialog, { controller, locale });
}

function LdfDialogHarness({ controller }) {
  const locale = useLocale();
  return React.createElement(LdfImportDialog, { controller, locale });
}

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
  native.invoke.mockReset();
  native.openDialog.mockReset();
});

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

describe('Bug 1: testbenchActions persists liveUdsMeta across React re-renders', () => {
  test('archived UDS expectedBytes and buildGeneration survive React re-renders between read and rebuild', async () => {
    const openedCaps = { ...baseCaps, hasWorkspace: true, fingerprint: '1:1' };
    const workspace = mockWorkspace({ integrationCandidate: false });
    const projection = {
      workspaceEpoch: 'epoch-1',
      inputFingerprint: '1:1',
      definitionFingerprint: 'defs',
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      sources: [],
      objects: [],
      fields: [],
      references: [],
      diagnostics: [],
      validation: [],
      issues: [],
      capabilities: [],
      extensionDefinitions: [],
      acceptedExtensionDefinitions: [],
      dirty: false,
    };

    const udsResponse = {
      requestHex: '22 F1 95',
      responseHex: '62 F1 95 01 02 03 04 05 06 07 08',
      positive: true,
      nrc: null,
      timestampMs: 100,
    };
    const snapshotBeforeEdit = {
      sessionId: 'sess-gen-0',
      running: true,
      freshness: 'fresh',
      staleReason: null,
      externalChanges: [],
      traces: [],
      lastUds: udsResponse,
      catalog: {
        diagnostic: {
          dids: [{ did: 0xf195, name: 'SwVersion', byteLength: 8 }],
        },
      },
    };
    // Simulate a subsequent status update where catalog DID byteLength changed from 8 -> 16
    // so fallback lookup against the current snapshot would produce 16 instead of the captured 8.
    const snapshotAfterCatalogChange = {
      ...snapshotBeforeEdit,
      catalog: {
        diagnostic: {
          dids: [{ did: 0xf195, name: 'SwVersion', byteLength: 16 }],
        },
      },
    };
    const rebuiltReport = {
      snapshot: {
        ...snapshotAfterCatalogChange,
        sessionId: 'sess-gen-1',
        lastUds: null,
      },
      log: 'rebuilt ok',
      planFingerprint: 'plan-gen-1',
    };

    let currentCaps = baseCaps;
    let statusCalls = 0;
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return currentCaps;
      const fp = args?.fingerprint ?? currentCaps.fingerprint;
      switch (command) {
        case 'open_project':
          currentCaps = openedCaps;
          return okReply(workspace, fp, currentCaps);
        case 'project_projection':
          return okReply(projection, fp, currentCaps);
        case 'virtual_ecu_send_uds':
          return okReply(
            { snapshot: snapshotBeforeEdit, udsResponse, rejection: null },
            fp,
            currentCaps,
          );
        case 'testbench_status':
          statusCalls += 1;
          return okReply(
            statusCalls === 1 ? snapshotBeforeEdit : snapshotAfterCatalogChange,
            fp,
            currentCaps,
          );
        case 'build_testbench_ecu':
          return okReply(rebuiltReport, fp, currentCaps);
        default:
          return okReply(null, fp, currentCaps);
      }
    });

    let hook;
    await act(async () => {
      hook = renderHook(() => useWorkbench());
    });

    act(() => hook.result.current.setImportPaths(['ecu.arxml']));
    await act(async () => {
      await hook.result.current.importProject();
    });

    // Capture a UDS response when catalog DID 0xF195 is 8 bytes (generation 0, sess-gen-0)
    await act(async () => {
      hook.result.current.sendVirtualEcuUds({ requestHex: '22 F1 95' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.result.current.testbenchUdsHistory).toHaveLength(1);

    // Trigger React re-renders and refresh snapshot to a modified 16-byte catalog
    act(() => hook.result.current.setProjectName('TriggerRerender'));
    await act(async () => {
      await hook.result.current.refreshTestbenchStatus();
      await hook.result.current.refreshTestbenchStatus();
    });
    expect(hook.result.current.testbenchSnapshot.catalog.diagnostic.dids[0].byteLength).toBe(16);

    // Rebuild virtual ECU — archived entry must retain captured expectedBytes=8 & buildGeneration=0
    await act(async () => {
      hook.result.current.buildTestbenchEcu();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(hook.result.current.testbenchHistoricalUdsHistory).toHaveLength(1);
    expect(hook.result.current.testbenchHistoricalUdsHistory[0]).toMatchObject({
      response: udsResponse,
      expectedBytes: 8,
      buildGeneration: 0,
      buildFingerprint: 'sess-gen-0',
    });
  });
});

describe('Bug 2: linActions persists ldfPreviewSeq across renders and clears busy on close', () => {
  async function mountWithWorkspace(invokeHandler) {
    const openedCaps = { ...baseCaps, hasWorkspace: true, fingerprint: '1:1' };
    const workspace = mockWorkspace({ integrationCandidate: false });
    const projection = {
      workspaceEpoch: 'epoch-1',
      inputFingerprint: '1:1',
      definitionFingerprint: 'defs',
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      sources: [],
      objects: [],
      fields: [],
      references: [],
      diagnostics: [],
      validation: [],
      issues: [],
      capabilities: [],
      extensionDefinitions: [],
      acceptedExtensionDefinitions: [],
      dirty: false,
    };

    let currentCaps = baseCaps;
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return currentCaps;
      const fp = args?.fingerprint ?? currentCaps.fingerprint;
      if (command === 'open_project') {
        currentCaps = openedCaps;
        return okReply(workspace, fp, currentCaps);
      }
      if (command === 'project_projection') {
        return okReply(projection, fp, currentCaps);
      }
      if (invokeHandler) {
        return invokeHandler(command, args, fp, currentCaps);
      }
      return okReply(null, fp, currentCaps);
    });

    let hook;
    await act(async () => {
      hook = renderHook(() => useWorkbench());
    });
    act(() => hook.result.current.setImportPaths(['ecu.arxml']));
    await act(async () => {
      await hook.result.current.importProject();
    });
    return hook.result;
  }

  test('overlapping previewLdfImport across React re-renders discards late stale response', async () => {
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    let previewCall = 0;

    const result = await mountWithWorkspace((command, _args, fp, caps) => {
      if (command === 'preview_ldf_import') {
        previewCall += 1;
        return previewCall === 1 ? first.promise : second.promise;
      }
      return okReply(null, fp, caps);
    });

    act(() => result.current.openLdfImport());

    let p1;
    act(() => {
      p1 = result.current.previewLdfImport({
        ...emptyLdfImportRequest(),
        ldfPath: '/tmp/first.ldf',
      });
    });
    expect(result.current.busy).not.toBeNull();

    // Force a React re-render between overlapping previews
    act(() => result.current.setProjectName('RerenderBetweenLdfPreviews'));

    let p2;
    act(() => {
      p2 = result.current.previewLdfImport({
        ...emptyLdfImportRequest(),
        ldfPath: '/tmp/second.ldf',
      });
    });

    const previewA = {
      revision: 'rev-a',
      canApply: true,
      hasChanges: true,
      requiresPartialImportConfirmation: false,
      files: [{ path: 'first.arxml', changed: true, before: null, after: '<A/>' }],
    };
    const previewB = {
      revision: 'rev-b',
      canApply: true,
      hasChanges: true,
      requiresPartialImportConfirmation: false,
      files: [{ path: 'second.arxml', changed: true, before: null, after: '<B/>' }],
    };

    // Second preview finishes first
    await act(async () => {
      second.resolve(
        okReply(previewB, '1:1', { ...baseCaps, hasWorkspace: true, fingerprint: '1:1' }),
      );
      await p2;
    });
    expect(result.current.ldfImportPreview?.revision).toBe('rev-b');
    expect(result.current.busy).toBeNull();

    // First (stale) preview resolves late — must NOT overwrite rev-b
    await act(async () => {
      first.resolve(
        okReply(previewA, '1:1', { ...baseCaps, hasWorkspace: true, fingerprint: '1:1' }),
      );
      await p1;
    });
    expect(result.current.ldfImportPreview?.revision).toBe('rev-b');
    expect(result.current.busy).toBeNull();
  });

  test('closing LDF import while previewLdfImport is in flight immediately clears busy and ignores late resolve/reject', async () => {
    const pendingResolve = Promise.withResolvers();
    const pendingReject = Promise.withResolvers();
    let previewCall = 0;

    const result = await mountWithWorkspace((command, _args, fp, caps) => {
      if (command === 'preview_ldf_import') {
        previewCall += 1;
        return previewCall === 1 ? pendingResolve.promise : pendingReject.promise;
      }
      return okReply(null, fp, caps);
    });

    // Case 1: close while preview pending -> late resolve
    act(() => result.current.openLdfImport());
    let p1;
    act(() => {
      p1 = result.current.previewLdfImport({
        ...emptyLdfImportRequest(),
        ldfPath: '/tmp/slow.ldf',
      });
    });
    expect(result.current.busy).not.toBeNull();

    act(() => result.current.closeLdfImport());
    expect(result.current.ldfImportOpen).toBe(false);
    expect(result.current.busy).toBeNull();

    await act(async () => {
      pendingResolve.resolve(
        okReply(
          {
            revision: 'stale-rev',
            canApply: true,
            hasChanges: true,
            requiresPartialImportConfirmation: false,
            files: [{ path: 'stale.arxml', changed: true, before: null, after: '<S/>' }],
          },
          '1:1',
          { ...baseCaps, hasWorkspace: true, fingerprint: '1:1' },
        ),
      );
      await p1;
    });
    expect(result.current.ldfImportPreview).toBeNull();
    expect(result.current.busy).toBeNull();

    // Case 2: close while preview pending -> late reject
    act(() => result.current.openLdfImport());
    let p2;
    act(() => {
      p2 = result.current.previewLdfImport({
        ...emptyLdfImportRequest(),
        ldfPath: '/tmp/fail.ldf',
      });
    });
    expect(result.current.busy).not.toBeNull();

    act(() => result.current.closeLdfImport());
    expect(result.current.busy).toBeNull();

    await act(async () => {
      pendingReject.reject(new Error('network abort'));
      await p2;
    });
    expect(result.current.notice).toBeNull();
    expect(result.current.busy).toBeNull();
  });

  test('closeLdfImport does not clobber an active applyLdfImport busy state when running.current is true', async () => {
    const applyDeferred = Promise.withResolvers();
    const previewPayload = {
      revision: 'rev-apply',
      canApply: true,
      hasChanges: true,
      requiresPartialImportConfirmation: false,
      files: [{ path: 'lin_Body.arxml', changed: true, before: null, after: '<L/>' }],
    };
    const result = await mountWithWorkspace((command, _args, fp, caps) => {
      if (command === 'preview_ldf_import') return okReply(previewPayload, fp, caps);
      if (command === 'apply_ldf_import') return applyDeferred.promise;
      return okReply(null, fp, caps);
    });

    act(() => result.current.openLdfImport());
    await act(async () => {
      await result.current.previewLdfImport({
        ...emptyLdfImportRequest(),
        ldfPath: '/tmp/body.ldf',
      });
    });

    let applyPromise;
    act(() => {
      applyPromise = result.current.applyLdfImport();
    });
    expect(result.current.busy).not.toBeNull();

    // Closing while apply is running must be ignored and keep busy intact
    act(() => result.current.closeLdfImport());
    expect(result.current.ldfImportOpen).toBe(true);
    expect(result.current.busy).not.toBeNull();

    await act(async () => {
      applyDeferred.reject(new Error('abort'));
      await applyPromise;
    });
    expect(result.current.busy).toBeNull();
  });

  test('editing LDF import inputs while preview is in flight invalidates stale preview on both late resolve and late reject', async () => {
    const firstResolve = Promise.withResolvers();
    const secondReject = Promise.withResolvers();
    let previewCall = 0;
    let applyCalls = 0;

    const result = await mountWithWorkspace((command, _args, fp, caps) => {
      if (command === 'preview_ldf_import') {
        previewCall += 1;
        return previewCall === 1 ? firstResolve.promise : secondReject.promise;
      }
      if (command === 'apply_ldf_import') {
        applyCalls += 1;
        return okReply(null, fp, caps);
      }
      return okReply(null, fp, caps);
    });

    act(() => result.current.openLdfImport());
    act(() =>
      result.current.updateLdfImportRequest({
        ldfPath: '/tmp/body.ldf',
        channelName: 'ChannelA',
      }),
    );

    // Case 1: Start preview with ChannelA, edit to ChannelB while in flight, then stale ChannelA resolves late
    let p1;
    act(() => {
      p1 = result.current.previewLdfImport();
    });
    expect(result.current.busy).toEqual(message('activity.previewLdfImport'));

    act(() => result.current.updateLdfImportRequest({ channelName: 'ChannelB' }));
    expect(result.current.ldfImportRequest.channelName).toBe('ChannelB');
    expect(result.current.busy).toBeNull();

    await act(async () => {
      firstResolve.resolve(
        okReply(
          {
            revision: 'rev-channel-a',
            canApply: true,
            hasChanges: true,
            requiresPartialImportConfirmation: false,
            files: [{ path: 'lin_A.arxml', changed: true, before: null, after: '<A/>' }],
          },
          '1:1',
          { ...baseCaps, hasWorkspace: true, fingerprint: '1:1' },
        ),
      );
      await p1;
    });

    // ChannelB must remain intact, stale ChannelA preview must be dropped, and apply must refuse stale state
    expect(result.current.ldfImportRequest.channelName).toBe('ChannelB');
    expect(result.current.ldfImportPreview).toBeNull();
    expect(result.current.ldfImportPreviewKey).toBe('');
    expect(result.current.busy).toBeNull();
    let applied;
    await act(async () => {
      applied = await result.current.applyLdfImport();
    });
    expect(applied).toBeNull();
    expect(applyCalls).toBe(0);

    // Case 2: Start preview with ChannelB, edit to ChannelC while in flight, then stale ChannelB rejects late
    let p2;
    act(() => {
      p2 = result.current.previewLdfImport();
    });
    expect(result.current.busy).toEqual(message('activity.previewLdfImport'));

    act(() => result.current.updateLdfImportRequest({ channelName: 'ChannelC' }));
    expect(result.current.ldfImportRequest.channelName).toBe('ChannelC');
    expect(result.current.busy).toBeNull();

    await act(async () => {
      secondReject.reject(new Error('stale preview A failed'));
      await p2;
    });
    expect(result.current.ldfImportRequest.channelName).toBe('ChannelC');
    expect(result.current.notice).toBeNull();
    expect(result.current.busy).toBeNull();
  });

  test('editing LDF request or calling previewLdfImport while applyLdfImport is in flight is blocked and preserves apply busy/result', async () => {
    const applyDeferred = Promise.withResolvers();
    let previewCalls = 0;
    const previewPayload = {
      revision: 'rev-partial',
      canApply: true,
      hasChanges: true,
      requiresPartialImportConfirmation: true,
      files: [{ path: 'lin_Body.arxml', changed: true, before: null, after: '<L/>' }],
    };
    const result = await mountWithWorkspace((command, _args, fp, caps) => {
      if (command === 'preview_ldf_import') {
        previewCalls += 1;
        return okReply(previewPayload, fp, caps);
      }
      if (command === 'apply_ldf_import') return applyDeferred.promise;
      return okReply(null, fp, caps);
    });

    act(() => result.current.openLdfImport());
    const confirmedReq = {
      ...emptyLdfImportRequest(),
      ldfPath: '/tmp/body.ldf',
      allowPartialImport: true,
    };
    await act(async () => {
      await result.current.previewLdfImport(confirmedReq);
    });
    expect(previewCalls).toBe(1);

    let applyPromise;
    act(() => {
      applyPromise = result.current.applyLdfImport();
    });
    expect(result.current.busy).toEqual(message('activity.applyLdfImport'));

    // While apply is in flight, attempting to uncheck partial-import confirmation & preview must be ignored
    act(() => result.current.updateLdfImportRequest({ allowPartialImport: false }));
    let blockedPreview;
    await act(async () => {
      blockedPreview = await result.current.previewLdfImport({
        ...confirmedReq,
        allowPartialImport: false,
      });
    });
    expect(blockedPreview).toBeNull();
    expect(previewCalls).toBe(1);
    expect(result.current.ldfImportRequest.allowPartialImport).toBe(true);
    expect(result.current.busy).toEqual(message('activity.applyLdfImport'));

    // Resolving apply succeeds cleanly with success notice and closes dialog
    await act(async () => {
      applyDeferred.resolve(
        okReply(
          {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: false }),
            projection: {
              workspaceEpoch: 'epoch-1',
              inputFingerprint: '1:2',
              definitionFingerprint: 'defs',
              release: 'R24-11',
              profile: 'singlecore-ecu-v1',
              sources: [],
              objects: [],
              fields: [],
              references: [],
              diagnostics: [],
              validation: [],
              issues: [],
              capabilities: [],
              extensionDefinitions: [],
              acceptedExtensionDefinitions: [],
              dirty: true,
            },
            linProjection: { workspaceRevision: 2, channels: [] },
            stats: {
              channelName: 'LinBody',
              linIfChannelPath: '/LinBody/LinIf/LinBody',
              changedFiles: ['lin_Body.arxml'],
              frameCount: 2,
              scheduleTableCount: 1,
            },
            historyDepth: 1,
          },
          '1:1',
          { ...baseCaps, hasWorkspace: true, fingerprint: '1:2' },
        ),
      );
      await applyPromise;
    });
    expect(result.current.busy).toBeNull();
    expect(result.current.ldfImportOpen).toBe(false);
    expect(result.current.notice?.tone).toBe('success');
  });

  test('LdfImportDialog disables partial-import checkbox and advanced inputs during commit busy, but keeps them editable during preview busy', () => {
    const partialPreview = {
      revision: 'rev-ui',
      ldfFileName: 'body.ldf',
      sourceText: 'LIN_description_file;',
      canApply: true,
      hasChanges: true,
      requiresPartialImportConfirmation: true,
      blockers: [],
      diagnostics: [],
      unconsumedSections: [{ sectionName: 'Sporadic_frames', line: 5, itemCount: 1 }],
      quantizationNotes: [],
      candidates: {
        suggestedChannelName: 'LinBody',
        suggestedPackageName: 'LinConfig',
        suggestedLinChannelId: 0,
        suggestedTrcvChannelId: 0,
        commLinChannels: [],
        mcuClocks: [],
        ecucPduCollections: [],
      },
      stats: {
        protocolVersion: '2.1',
        speedBps: 19200,
        masterNode: 'Master',
        inFileSlaveCount: 1,
        inFileSignalCount: 2,
        inFileFrameCount: 2,
        inFileScheduleCount: 1,
        inFileDiagnosticSlotCount: 0,
        effectiveChannelName: 'LinBody',
        effectiveLinChannelId: 0,
        willWriteFrameCount: 2,
        willWriteScheduleCount: 1,
        willWriteDiagnosticSlotCount: 0,
        effectiveTargetFile: 'lin_Body.arxml',
        commChannelMode: 'existing',
        effectiveCommChannelRef: '/ComM/LinBody',
      },
      files: [{ path: 'lin_Body.arxml', changed: true, before: null, after: '<L/>' }],
    };

    const baseLdfCtrl = (busy) =>
      mockController({
        busy,
        ldfImportOpen: true,
        ldfImportRequest: {
          ...emptyLdfImportRequest(),
          ldfPath: '/tmp/body.ldf',
          allowPartialImport: true,
        },
        ldfImportPreview: partialPreview,
        ldfImportPreviewKey: '',
      });

    // During apply commit busy -> partial-import checkbox & channel input are disabled
    const view = render(
      React.createElement(LdfDialogHarness, {
        controller: baseLdfCtrl(message('activity.applyLdfImport')),
      }),
    );
    const partialCheckbox = within(view.getByTestId('ldf-partial-import-checkbox')).getByRole(
      'checkbox',
    );
    expect(partialCheckbox.disabled).toBe(true);
    const channelInput = view.baseElement.querySelector('#ldf-channel-name');
    expect(channelInput.disabled).toBe(true);

    // During preview busy -> user can still edit inputs to invalidate in-flight preview
    view.rerender(
      React.createElement(LdfDialogHarness, {
        controller: baseLdfCtrl(message('activity.previewLdfImport')),
      }),
    );
    expect(partialCheckbox.disabled).toBe(false);
    expect(channelInput.disabled).toBe(false);
  });

  test.each([
    { settle: 'fulfill', timing: 'during' },
    { settle: 'reject', timing: 'during' },
    { settle: 'reject', timing: 'after' },
    { settle: 'fulfill', timing: 'after' },
  ])(
    'deferred chooseLdfFile picker that $settle(s) $timing applyLdfImport is completely discarded',
    async ({ settle, timing }) => {
      const pickerDeferred = Promise.withResolvers();
      const applyDeferred = Promise.withResolvers();
      let previewCalls = 0;

      const previewPayload = {
        revision: 'rev-a',
        canApply: true,
        hasChanges: true,
        requiresPartialImportConfirmation: true,
        files: [{ path: 'lin_A.arxml', changed: true, before: null, after: '<A/>' }],
      };
      const applyOutcome = {
        workspace: mockWorkspace({ dirty: true, integrationCandidate: false }),
        projection: {
          workspaceEpoch: 'epoch-1',
          inputFingerprint: '1:2',
          definitionFingerprint: 'defs',
          release: 'R24-11',
          profile: 'singlecore-ecu-v1',
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          issues: [],
          capabilities: [],
          extensionDefinitions: [],
          acceptedExtensionDefinitions: [],
          dirty: true,
        },
        linProjection: { workspaceRevision: 2, channels: [] },
        stats: {
          channelName: 'LinA',
          linIfChannelPath: '/LinA/LinIf/LinA',
          changedFiles: ['lin_A.arxml'],
          frameCount: 2,
          scheduleTableCount: 1,
        },
        historyDepth: 1,
      };

      const result = await mountWithWorkspace((command, _args, fp, caps) => {
        if (command === 'preview_ldf_import') {
          previewCalls += 1;
          return okReply(previewPayload, fp, caps);
        }
        if (command === 'apply_ldf_import') {
          return applyDeferred.promise;
        }
        return okReply(null, fp, caps);
      });

      act(() => result.current.openLdfImport());
      const confirmedReq = {
        ...emptyLdfImportRequest(),
        ldfPath: '/tmp/a.ldf',
        allowPartialImport: true,
      };
      await act(async () => {
        await result.current.previewLdfImport(confirmedReq);
      });
      expect(previewCalls).toBe(1);

      // Launch chooseLdfFile with a suspended picker promise
      native.openDialog.mockReturnValueOnce(pickerDeferred.promise);
      let pickerPromise;
      act(() => {
        pickerPromise = result.current.chooseLdfFile();
      });

      // Start applyLdfImport before picker settles
      let applyPromise;
      act(() => {
        applyPromise = result.current.applyLdfImport();
      });
      expect(result.current.busy).toEqual(message('activity.applyLdfImport'));

      const settlePicker = async () => {
        if (settle === 'fulfill') {
          pickerDeferred.resolve('/tmp/b.ldf');
        } else {
          pickerDeferred.reject(new Error('picker crashed'));
        }
        await pickerPromise;
      };

      const finishApply = async () => {
        applyDeferred.resolve(
          okReply(applyOutcome, '1:1', { ...baseCaps, hasWorkspace: true, fingerprint: '1:2' }),
        );
        await applyPromise;
      };

      if (timing === 'during') {
        await act(async () => {
          await settlePicker();
        });
        // Apply must remain busy, no error notice, no second preview, request untouched
        expect(result.current.busy).toEqual(message('activity.applyLdfImport'));
        expect(result.current.notice).toBeNull();
        expect(result.current.ldfImportRequest.ldfPath).toBe('/tmp/a.ldf');
        expect(previewCalls).toBe(1);

        await act(async () => {
          await finishApply();
        });
      } else {
        await act(async () => {
          await finishApply();
        });
        expect(result.current.busy).toBeNull();
        expect(result.current.ldfImportOpen).toBe(false);
        expect(result.current.notice?.tone).toBe('success');

        await act(async () => {
          await settlePicker();
        });
      }

      // Final invariants for all 4 completion paths
      expect(result.current.busy).toBeNull();
      expect(result.current.ldfImportOpen).toBe(false);
      expect(result.current.notice?.tone).toBe('success');
      expect(result.current.ldfImportRequest.ldfPath).toBe('/tmp/a.ldf');
      expect(previewCalls).toBe(1);
    },
  );

  test('overlapping chooseLdfFile calls discard an earlier picker when a newer picker cancels', async () => {
    const picker1 = Promise.withResolvers();
    const picker2 = Promise.withResolvers();
    let previewCalls = 0;

    const result = await mountWithWorkspace((command, _args, fp, caps) => {
      if (command === 'preview_ldf_import') {
        previewCalls += 1;
        return okReply(
          {
            revision: 'rev-overlap',
            canApply: true,
            hasChanges: true,
            requiresPartialImportConfirmation: false,
            files: [{ path: 'lin.arxml', changed: true, before: null, after: '<L/>' }],
          },
          fp,
          caps,
        );
      }
      return okReply(null, fp, caps);
    });

    act(() => result.current.openLdfImport());
    act(() => result.current.updateLdfImportRequest({ ldfPath: '/tmp/initial.ldf' }));

    native.openDialog.mockReturnValueOnce(picker1.promise).mockReturnValueOnce(picker2.promise);
    let p1;
    let p2;
    act(() => {
      p1 = result.current.chooseLdfFile();
      p2 = result.current.chooseLdfFile();
    });

    // Newer picker is cancelled (returns null) -> preserves initial.ldf
    await act(async () => {
      picker2.resolve(null);
      await p2;
    });
    expect(result.current.ldfImportRequest.ldfPath).toBe('/tmp/initial.ldf');

    // Older picker resolves late with a stale file -> must be ignored
    await act(async () => {
      picker1.resolve('/tmp/stale.ldf');
      await p1;
    });
    expect(result.current.ldfImportRequest.ldfPath).toBe('/tmp/initial.ldf');
    expect(previewCalls).toBe(0);
  });
});

describe('Bug 3: projectActions persists commFocusSeq and testbenchFocusSeq across renders', () => {
  test('repeated LIN focusCommunication and focusTestbench calls yield strictly increasing requestId across renders', async () => {
    native.invoke.mockResolvedValueOnce(baseCaps);
    let hook;
    await act(async () => {
      hook = renderHook(() => useWorkbench());
    });

    const commIds = [];
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        hook.result.current.focusCommunication({
          linChannelPath: '/LinBody/LinIf/LinBody',
          linSubTab: 'frames',
        });
      });
      commIds.push(hook.result.current.commFocus?.requestId);
      act(() => hook.result.current.setProjectName(`CommRender-${i}`));
    }
    expect(commIds).toEqual([1, 2, 3]);

    const tbIds = [];
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        hook.result.current.focusTestbench({
          didHex: 'F195',
        });
      });
      tbIds.push(hook.result.current.testbenchFocus?.requestId);
      act(() => hook.result.current.setProjectName(`TbRender-${i}`));
    }
    expect(tbIds).toEqual([1, 2, 3]);
  });
});

describe('Bug 4: AssemblyAuthoringDialogs clears previewing on edit/cancel across all 3 dialogs', () => {
  const fakePreview = {
    revision: 'asm-rev-1',
    path: '/App/TopComp/NewItem',
    affected: ['/App/TopComp/Ref1'],
    removed: [],
    blockers: [],
    generationDiagnostics: [],
    files: [{ path: 'app/TopComp.arxml', changed: true, before: '<A/>', after: '<B/>' }],
  };

  test('AddInstanceDialog recovers buttons on edit & cancel and ignores stale resolve/reject', async () => {
    const p1 = Promise.withResolvers();
    const p2 = Promise.withResolvers();
    const p3 = Promise.withResolvers();
    const previewAssemblyChange = vi
      .fn()
      .mockReturnValueOnce(p1.promise)
      .mockReturnValueOnce(p2.promise)
      .mockReturnValueOnce(p3.promise);
    const onClose = vi.fn();

    const view = render(
      React.createElement(AddInstanceDialog, {
        controller: mockController({ previewAssemblyChange }),
        model: makeAssemblyModel(),
        onClose,
        onApplied: vi.fn(),
      }),
    );

    const nameInput = view.baseElement.querySelector('#asm-add-inst-name');
    const getPreviewBtn = () => view.getByTestId('add-instance-preview-btn');
    const getApplyBtn = () => view.getByTestId('add-instance-apply-btn');
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    // 1. Edit while pending -> immediate recovery + late resolve ignored
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    expect(getApplyBtn().disabled).toBe(true);

    fireEvent.change(nameInput, { target: { value: 'SpeedSensorInst_Next' } });
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    await act(async () => {
      p1.resolve(fakePreview);
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('.diag-diff-section')).toBeNull();
    expect(getPreviewBtn().disabled).toBe(false);

    // 2. Edit while pending -> late reject ignored (no error notice)
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    fireEvent.change(nameInput, { target: { value: 'SpeedSensorInst_Third' } });
    expect(getPreviewBtn().disabled).toBe(false);

    await act(async () => {
      p2.reject(new Error('stale preview boom'));
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('[role="alert"]')).toBeNull();
    expect(getPreviewBtn().disabled).toBe(false);

    // 3. Cancel while pending -> recovers immediately and calls onClose
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    fireEvent.click(view.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    await act(async () => {
      p3.resolve(fakePreview);
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('.diag-diff-section')).toBeNull();
  });

  test('AddPortDialog recovers buttons on edit & cancel and ignores stale resolve/reject', async () => {
    const p1 = Promise.withResolvers();
    const p2 = Promise.withResolvers();
    const p3 = Promise.withResolvers();
    const previewAssemblyChange = vi
      .fn()
      .mockReturnValueOnce(p1.promise)
      .mockReturnValueOnce(p2.promise)
      .mockReturnValueOnce(p3.promise);
    const onClose = vi.fn();

    const view = render(
      React.createElement(AddPortDialog, {
        controller: mockController({ previewAssemblyChange }),
        model: makeAssemblyModel(),
        onClose,
        onApplied: vi.fn(),
      }),
    );

    const nameInput = view.baseElement.querySelector('#asm-add-port-name');
    fireEvent.change(nameInput, { target: { value: 'P_SpeedOut' } });
    const getPreviewBtn = () => view.getByTestId('add-port-preview-btn');
    const getApplyBtn = () => view.getByTestId('add-port-apply-btn');
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    // 1. Edit while pending -> immediate recovery + late resolve ignored
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    expect(getApplyBtn().disabled).toBe(true);

    fireEvent.change(nameInput, { target: { value: 'P_SpeedOut2' } });
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    await act(async () => {
      p1.resolve(fakePreview);
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('.diag-diff-section')).toBeNull();

    // 2. Edit while pending -> late reject ignored
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    fireEvent.change(nameInput, { target: { value: 'P_SpeedOut3' } });
    expect(getPreviewBtn().disabled).toBe(false);

    await act(async () => {
      p2.reject(new Error('stale port preview error'));
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('[role="alert"]')).toBeNull();

    // 3. Cancel while pending -> recovers immediately and calls onClose
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    fireEvent.click(view.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    await act(async () => {
      p3.resolve(fakePreview);
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('.diag-diff-section')).toBeNull();
  });

  test('RenameInstanceDialog recovers buttons on edit & cancel and ignores stale resolve/reject', async () => {
    const p1 = Promise.withResolvers();
    const p2 = Promise.withResolvers();
    const p3 = Promise.withResolvers();
    const previewAssemblyChange = vi
      .fn()
      .mockReturnValueOnce(p1.promise)
      .mockReturnValueOnce(p2.promise)
      .mockReturnValueOnce(p3.promise);
    const onClose = vi.fn();

    const view = render(
      React.createElement(RenameInstanceDialog, {
        controller: mockController({ previewAssemblyChange }),
        instance: {
          path: '/App/TopComp/SpeedSensorInst',
          typePath: '/App/SwcTypes/SpeedSensor',
        },
        existingNames: new Set(['SpeedSensorInst']),
        onClose,
        onApplied: vi.fn(),
      }),
    );

    const nameInput = view.baseElement.querySelector('#asm-rename-inst-input');
    fireEvent.change(nameInput, { target: { value: 'SpeedSensorMain' } });
    const getPreviewBtn = () => view.getByTestId('rename-instance-preview-btn');
    const getApplyBtn = () => view.getByTestId('rename-instance-apply-btn');
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    // 1. Edit while pending -> immediate recovery + late resolve ignored
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    expect(getApplyBtn().disabled).toBe(true);

    fireEvent.change(nameInput, { target: { value: 'SpeedSensorMain2' } });
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    await act(async () => {
      p1.resolve(fakePreview);
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('.diag-diff-section')).toBeNull();

    // 2. Edit while pending -> late reject ignored
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    fireEvent.change(nameInput, { target: { value: 'SpeedSensorMain3' } });
    expect(getPreviewBtn().disabled).toBe(false);

    await act(async () => {
      p2.reject(new Error('stale rename preview error'));
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('[role="alert"]')).toBeNull();

    // 3. Cancel while pending -> recovers immediately and calls onClose
    fireEvent.click(getPreviewBtn());
    expect(getPreviewBtn().disabled).toBe(true);
    fireEvent.click(view.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getPreviewBtn().disabled).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);

    await act(async () => {
      p3.resolve(fakePreview);
      await Promise.resolve();
    });
    expect(view.baseElement.querySelector('.diag-diff-section')).toBeNull();
  });
});

describe('Bug 5: UI-state fixtures IPC command and GatewayProjection schema', () => {
  test('mock-ipc-bridge handles preview_dbc_delta_update with a renderable non-null DbcDeltaPreview', async () => {
    const { dbcChannels, dbcDeltaPreview } = buildDbcDeltaModalData();
    const dispatch = createMockIpcDispatcher({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: mockWorkspace(),
      dbcChannels,
      dbcDeltaPreview,
    });

    const reply = await dispatch('preview_dbc_delta_update', {
      fingerprint: '1:0',
      request: {
        targetChannel: dbcChannels[0].clusterPath,
        dbcPath: dbcDeltaPreview.dbcPath,
        ecuNode: dbcDeltaPreview.ecuNode,
        encoding: null,
      },
    });

    expect(reply.value).not.toBeNull();
    expect(reply.value.revision).toBe(dbcDeltaPreview.revision);
    expect(reply.value.detectedEncoding).toBe('utf-8');
    expect(Array.isArray(reply.value.unsupportedItems)).toBe(true);
    expect(Array.isArray(reply.value.preserved.preservedModules)).toBe(true);

    // Verify DbcDeltaDialog renders the returned preview cleanly without throwing
    const controller = mockController({
      dbcDeltaOpen: true,
      dbcDialogMode: 'delta',
      dbcDeltaChannels: dbcChannels,
      dbcDeltaTargetChannel: dbcChannels[0].clusterPath,
      dbcDeltaPath: dbcDeltaPreview.dbcPath,
      dbcDeltaEcuNode: dbcDeltaPreview.ecuNode,
      dbcDeltaEncoding: 'auto',
      dbcDeltaPreview: reply.value,
      dbcDeltaPreviewInputs: {
        targetChannel: dbcChannels[0].clusterPath,
        dbcPath: dbcDeltaPreview.dbcPath,
        ecuNode: dbcDeltaPreview.ecuNode,
        encoding: 'auto',
      },
    });
    const view = render(React.createElement(DbcDeltaHarness, { controller }));
    expect(view.getByTestId('dbc-delta-preview')).toBeTruthy();
    expect(view.getByTestId('dbc-delta-detected-encoding').textContent).toBe('UTF-8');
    expect(view.getByTestId('dbc-delta-msg-ChassisTelemetryFdRx')).toBeTruthy();
  });

  test('buildGatewayProjection conforms to GatewayProjection and renders valid PduR & ComGw routes in CommunicationGatewayPanel', () => {
    const gwProjection = buildGatewayProjection();
    const model = buildGatewayViewModel(gwProjection, null, null, null, [], []);

    expect(model.projected).toBe(true);
    expect(model.pdurCount).toBe(1);
    expect(model.comMappingCount).toBe(1);
    expect(model.pdurRoutes[0].sourceEndpoint?.channelId).toBe('BodyComfortChannel');
    expect(model.pdurRoutes[0].destEndpoint?.channelId).toBe('PowertrainFdChannel');
    expect(model.comMappings[0].sourceSignal?.signalName).toBe('VehicleWheelSpeedFL');
    expect(model.comMappings[0].destinations[0].signal?.signalName).toBe('MotorTorqueTargetNm');

    // Render PduR mode
    const pdurView = render(
      React.createElement(CommunicationGatewayPanel, {
        controller: mockController(),
        model,
        idRadix: 'hex',
        gwMode: 'pdur',
        onChangeGwMode: vi.fn(),
        sourceChannelFilter: 'ALL',
        onChangeSourceChannel: vi.fn(),
        targetChannelFilter: 'ALL',
        onChangeTargetChannel: vi.fn(),
        sourcePduFilter: null,
        onClearSourcePduFilter: vi.fn(),
        selectedRouteId: model.pdurRoutes[0].path,
        onSelectRouteId: vi.fn(),
        onLocateMatrix: vi.fn(),
        onOpenAddChannel: vi.fn(),
      }),
    );
    const srcCard = pdurView.getByTestId('gw-pdur-source-Gw_BodyToPowertrain');
    const dstCard = pdurView.getByTestId('gw-pdur-target-Gw_BodyToPowertrain');
    expect(srcCard.textContent).toContain('BodyStatusClassicRx');
    expect(srcCard.textContent).toContain('BodyComfortChannel');
    expect(dstCard.textContent).toContain('PowertrainCommandFdTx');
    expect(dstCard.textContent).toContain('PowertrainFdChannel');
    cleanup();

    // Render ComGw mode
    const comView = render(
      React.createElement(CommunicationGatewayPanel, {
        controller: mockController(),
        model,
        idRadix: 'hex',
        gwMode: 'com',
        onChangeGwMode: vi.fn(),
        sourceChannelFilter: 'ALL',
        onChangeSourceChannel: vi.fn(),
        targetChannelFilter: 'ALL',
        onChangeTargetChannel: vi.fn(),
        sourcePduFilter: null,
        onClearSourcePduFilter: vi.fn(),
        selectedRouteId: model.comMappings[0].path,
        onSelectRouteId: vi.fn(),
        onLocateMatrix: vi.fn(),
        onOpenAddChannel: vi.fn(),
      }),
    );
    expect(comView.container.textContent).toContain('VehicleWheelSpeedFL');
    expect(comView.container.textContent).toContain('MotorTorqueTargetNm');
  });
});

test('empty gateway IPC supplies authoring flags and generation notice', async () => {
  const dispatch = createMockIpcDispatcher({ capabilities: mockCapabilities() });
  const { value } = await dispatch('gateway_projection', { fingerprint: '1:0' });
  expect(value).toMatchObject({ canAuthorPdur: true, comGwGenerationNotice: '' });
  expect(value).not.toHaveProperty('canAuthorPduR');
});

test('diagnostic IPC returns defaults and a preview for the requested DID', async () => {
  const dispatch = createMockIpcDispatcher({
    capabilities: mockCapabilities(),
    handlers: buildDiagnosticsHandlers(),
  });
  const args = { fingerprint: '1:0', request: { did: { name: 'TestDid' } } };
  const defaults = await dispatch('diagnostic_defaults', { fingerprint: '1:0' });
  expect(defaults.value).toEqual({
    did: 0xf195,
    securityLevel: 2,
    eventId: 3,
    blockId: 5,
    bufferBytes: 256,
    datasetSelectionBits: 1,
  });
  const preview = await dispatch('preview_diagnostic_change', args);
  expect(preview.value).toMatchObject({
    path: '/Configuration/Dcm/Dids/TestDid',
    removed: [],
    references: [],
    files: [{ changed: true, after: expect.stringContaining('TestDid') }],
  });
});
