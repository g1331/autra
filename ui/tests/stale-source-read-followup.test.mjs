// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useWorkbench } from '../src/app/useWorkbench';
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

function makeIntegrationReport(port = 'Speed') {
  return {
    description: {
      signals: [{ port, canId: 256, extended: false }],
      schedule: { entities: [{ application: true, periodMs: 10 }] },
    },
    diagnostics: [],
    hostVerification: { applicable: true, summary: 'ready', prerequisites: [] },
    layers: null,
  };
}

function makeDeltaPreview(revision = 'delta-rev-r3') {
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

function makeRemovalPreview(revision = 'rm-rev-r3') {
  return {
    revision,
    clusterPath: '/Extract/CanA',
    channelName: 'CanA',
    canApply: true,
    hasChanges: true,
    stats: {
      removedFrames: 2,
      removedSignals: 6,
      remainingChannels: 1,
    },
    preserved: {
      otherChannels: ['CanB'],
    },
    impact: [],
    findings: [],
    files: [{ path: 'extract.arxml', changed: true, before: '<A/>', after: '<B/>' }],
  };
}

const TWO_SOURCES = [
  { sourceId: 'src-a', path: '/work/a.arxml', readonly: false, sha256: 'sha-a' },
  { sourceId: 'src-b', path: '/work/b.arxml', readonly: false, sha256: 'sha-b' },
];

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

describe('P1-01 / F6: stale source read never swallows post-import inspect_integration or CAN removal follow-up', () => {
  test.each(['resolve', 'reject'])(
    'confirmDbcDeltaUpdate (integrationCandidate=true) runs inspect_integration once even when stale read_project_source %ss after tab switch',
    async (staleOutcome) => {
      const fp0 = staleOutcome === 'resolve' ? '21:1' : '22:1';
      const fp1 = staleOutcome === 'resolve' ? '21:2' : '22:2';
      const caps0 = mockCapabilities({ fingerprint: fp0, hasWorkspace: true });
      const caps1 = mockCapabilities({ fingerprint: fp1, hasWorkspace: true });
      const bgReadA = deferred();
      const freshReadA = deferred();
      const report = makeIntegrationReport(staleOutcome === 'resolve' ? 'PackVolt' : 'PackCurr');
      let readACalls = 0;
      const inspectPayloads = [];

      native.invoke.mockImplementation(async (command, payload) => {
        if (command === 'workbench_capabilities') return caps0;
        if (command === 'apply_dbc_delta_update') {
          return {
            inputFingerprint: fp0,
            capabilities: caps1,
            value: {
              workspace: mockWorkspace({ dirty: true, integrationCandidate: true }),
              projection: mockProjection({
                inputFingerprint: fp1,
                dirty: true,
                sources: TWO_SOURCES,
              }),
              stats: { addedMessages: 1, modifiedMessages: 0, removedMessages: 0, changedFiles: 1 },
              changedFiles: 1,
            },
          };
        }
        if (command === 'read_project_source') {
          if (payload.sourceId === 'src-a') {
            readACalls += 1;
            return readACalls === 1 ? bgReadA.promise : freshReadA.promise;
          }
          return { inputFingerprint: fp1, capabilities: caps1, value: '<SRC_B/>' };
        }
        if (command === 'inspect_integration') {
          inspectPayloads.push(payload);
          return { inputFingerprint: fp1, capabilities: caps1, value: report };
        }
        throw new Error(`Unexpected command: ${command}`);
      });

      const { result } = renderHook(() => useWorkbench());
      await act(async () => {
        await Promise.resolve();
      });

      const preview = makeDeltaPreview(`rev-stale-${staleOutcome}`);
      act(() => {
        result.current.store.patch({
          workspace: mockWorkspace({ integrationCandidate: true }),
          projection: mockProjection({ inputFingerprint: fp0, sources: TWO_SOURCES }),
          integrationInspection: makeIntegrationReport('Initial'),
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
        expect(readACalls).toBe(1);
      });

      // Switch tabs while background read_project_source(src-a) is still in flight.
      await act(async () => {
        await result.current.readSource('src-b');
      });
      expect(result.current.sourceText).toBe('<SRC_B/>');

      let expectedText = '<SRC_B/>';
      if (staleOutcome === 'reject') {
        const freshPromise = result.current.readSource('src-a');
        await vi.waitFor(() => {
          expect(readACalls).toBe(2);
        });
        await act(async () => {
          freshReadA.resolve({ inputFingerprint: fp1, capabilities: caps1, value: '<FRESH_A/>' });
          await freshPromise;
        });
        expectedText = '<FRESH_A/>';
        expect(result.current.sourceText).toBe('<FRESH_A/>');
      }

      // Now settle the stale background read_project_source from confirmDbcDeltaUpdate.
      await act(async () => {
        if (staleOutcome === 'resolve') {
          bgReadA.resolve({ inputFingerprint: fp1, capabilities: caps1, value: '<STALE_A/>' });
        } else {
          bgReadA.reject(new Error('stale background source failure'));
        }
        await confirmPromise;
      });

      // 1. Stale source response neither overwrites current sourceText nor surfaces an error toast.
      expect(result.current.sourceText).toBe(expectedText);
      expect(result.current.notice?.tone).not.toBe('error');
      // 2. Post-import inspect_integration still executed strictly once and updated validate stage.
      expect(inspectPayloads).toHaveLength(1);
      expect(inspectPayloads[0]).toEqual(expect.objectContaining({ fingerprint: fp1 }));
      expect(result.current.integrationInspection).toEqual(report);
      expect(result.current.stages.validate.state).toBe('done');
    },
  );

  test.each(['resolve', 'reject'])(
    'confirmCanChannelRemoval completes validation, remaining-channel focus, and completion notice after stale read_project_source %ss',
    async (staleOutcome) => {
      const fp0 = staleOutcome === 'resolve' ? '23:1' : '24:1';
      const fp1 = staleOutcome === 'resolve' ? '23:2' : '24:2';
      const caps0 = mockCapabilities({ fingerprint: fp0, hasWorkspace: true });
      const caps1 = mockCapabilities({ fingerprint: fp1, hasWorkspace: true });
      const bgReadA = deferred();
      const report = makeIntegrationReport('RemainingCanB');
      const inspectPayloads = [];

      native.invoke.mockImplementation(async (command, payload) => {
        if (command === 'workbench_capabilities') return caps0;
        if (command === 'apply_can_channel_removal') {
          return {
            inputFingerprint: fp0,
            capabilities: caps1,
            value: {
              workspace: mockWorkspace({ dirty: true, integrationCandidate: true }),
              projection: mockProjection({
                inputFingerprint: fp1,
                dirty: true,
                sources: TWO_SOURCES,
              }),
              stats: {
                channelName: 'CanA',
                removedFrames: 2,
                removedSignals: 6,
                remainingChannels: 1,
              },
            },
          };
        }
        if (command === 'read_project_source') {
          return bgReadA.promise;
        }
        if (command === 'inspect_integration') {
          inspectPayloads.push(payload);
          return { inputFingerprint: fp1, capabilities: caps1, value: report };
        }
        if (command === 'gateway_projection') {
          return {
            inputFingerprint: fp1,
            capabilities: caps1,
            value: {
              channels: [],
              routes: [],
              diagnostics: [],
              pdurRoutes: [],
              canIfMappings: [],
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
          workspace: mockWorkspace({ integrationCandidate: true }),
          projection: mockProjection({ inputFingerprint: fp0, sources: TWO_SOURCES }),
          integrationInspection: makeIntegrationReport('Initial'),
          tabs: [{ kind: 'source', sourceId: 'src-a' }],
          activeDocument: { kind: 'source', sourceId: 'src-a' },
          activeSourceId: 'src-a',
          canChannelRemovalOpen: true,
          canChannelRemovalTarget: {
            clusterPath: '/Extract/CanA',
            channelName: 'CanA',
            physicalChannelPath: '/Extract/CanA/Phys',
            adjacentChannel: 'CanB',
          },
          canChannelRemovalPreview: makeRemovalPreview(`rm-${staleOutcome}`),
        });
      });

      const removalPromise = result.current.confirmCanChannelRemoval();
      await vi.waitFor(() => {
        expect(native.invoke).toHaveBeenCalledWith(
          'read_project_source',
          expect.objectContaining({ sourceId: 'src-a' }),
        );
      });

      // User switches to another source tab while removal's background source reload is pending.
      act(() => {
        result.current.openDocument({ kind: 'source', sourceId: 'src-b' });
        result.current.store.patch({ sourceText: '<KEEP_B/>', activeSourceId: 'src-b' });
      });

      await act(async () => {
        if (staleOutcome === 'resolve') {
          bgReadA.resolve({ inputFingerprint: fp1, capabilities: caps1, value: '<STALE_A/>' });
        } else {
          bgReadA.reject(new Error('stale channel removal read failure'));
        }
        await removalPromise;
      });

      // 1. Stale source read did not overwrite or clear the switched-to sourceText.
      expect(result.current.sourceText).toBe('<KEEP_B/>');
      // 2. Post-removal integration validation still ran once.
      expect(inspectPayloads).toHaveLength(1);
      expect(result.current.integrationInspection).toEqual(report);
      expect(result.current.stages.validate.state).toBe('done');
      // 3. Remaining channel focus & completion success notice still ran.
      expect(result.current.activeDocument).toEqual({ kind: 'communication' });
      expect(result.current.commFocus).toEqual({ channel: 'CanB', subTab: 'matrix' });
      expect(result.current.notice?.tone).toBe('success');
    },
  );
});
