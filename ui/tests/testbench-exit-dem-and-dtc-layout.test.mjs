// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import {
  TestbenchView,
  isProcessExitedTestbenchError,
  isRuntimeTestbenchError,
  splitExternalPathDisplay,
} from '../src/features/views/TestbenchView';
import {
  TestbenchRuntimePanel,
  resolveTestbenchDemState,
} from '../src/features/views/TestbenchRuntimePanel';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import {
  createTestbenchActions,
  useSyncTestbenchStatus,
} from '../src/features/delivery/testbenchActions';
import { computeTestbenchRailStatus } from '../src/app/testbenchRailStatus';
import { message, previewLanguage, translate } from '../src/i18n';
import { makeField } from './fixtures/ui-states/helpers.mjs';
import {
  initialState,
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

function createSessionHarness(overrides = {}) {
  const state = {
    ...initialState(),
    capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
    ...overrides,
  };
  const stateRef = { current: state };
  const capabilitiesRef = { current: state.capabilities };
  const session = {
    state,
    stateRef,
    capabilitiesRef,
    epoch: { current: 0 },
    running: { current: false },
    testbenchSessionSeq: { current: 0 },
    testbenchBackendGeneration: { current: 0 },
    pendingGuard: { current: null },
    pendingReplacement: { current: null },
    changeConfirmation: { current: null },
    catalogDecision: { current: null },
    field: (key) => (next) => {
      state[key] = typeof next === 'function' ? next(state[key]) : next;
    },
    patchState: (patch) => {
      Object.assign(state, patch);
      if ('capabilities' in patch) capabilitiesRef.current = patch.capabilities;
    },
    call: vi.fn(),
  };
  return { session, state };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  previewLanguage('system');
});

const baseDemInfo = {
  statusMask: 0x7f,
  snapshotSupported: false,
  events: [
    {
      eventId: 1,
      name: 'DemoFault',
      dtc: 0x001234,
      dtcHex: '0x001234',
      immediate: false,
      agingThreshold: 40,
      freezeFrameRecords: [],
      freezeFrameDids: [],
    },
  ],
};

function makeDiagnosticInfo({ withDem = true, with0x19 = true } = {}) {
  return {
    channelId: 0,
    channelName: 'CAN0',
    requestCanId: 0x7e0,
    requestExtended: false,
    requestFd: false,
    responseCanId: 0x7e8,
    responseExtended: false,
    responseFd: false,
    rxMaxDl: 8,
    txDl: 8,
    paddingByte: 0x55,
    p2Ms: 50,
    p2StarMs: 5000,
    s3Ms: 5000,
    nCrMs: 1000,
    bufferBytes: 256,
    dids: [],
    securityLevels: [],
    routines: [],
    dem: withDem ? baseDemInfo : null,
    persistenceEnabled: false,
    supportedServices: with0x19 ? [0x10, 0x14, 0x19, 0x22, 0x3e] : [0x10, 0x22, 0x3e],
    plannedServices: [],
    communicationControl: {
      enabled: false,
      controlTypes: [],
      communicationTypes: [],
      subnets: [],
      sessions: [],
      securityLevels: [],
      subfunctionAccess: [],
    },
    ecuReset: {
      enabled: false,
      resetTypes: [],
      sessions: [],
      securityLevels: [],
    },
    programmingSession: {
      enabled: false,
      bootType: null,
      responseTiming: null,
      sessions: [],
      securityLevels: [],
    },
  };
}

function makeCatalog({ withDem = true, with0x19 = true } = {}) {
  return {
    profile: 'singlecore-ecu-v1',
    protocolVersion: 'HostBatchV2',
    defaultStepMs: 10,
    persistenceEnabled: false,
    channels: [
      {
        controllerId: 0,
        name: 'CAN0',
        physicalChannel: '/Cluster/CAN0',
        fdEnabled: false,
        nominalBitrate: 500000,
        dataBitrate: null,
        brs: false,
      },
    ],
    frames: [],
    diagnostic: makeDiagnosticInfo({ withDem, with0x19 }),
    networkManagement: null,
    linChannels: [],
    osTasks: [],
    counterTickMs: 1,
  };
}

function makeSnapshot(overrides = {}) {
  return {
    state: 'running',
    freshness: 'fresh',
    staleReason: null,
    externalChanges: [],
    protocolVersion: 'HostBatchV2',
    binaryPath: '/tmp/ecu_host_batch',
    sourceDirectory: '/tmp/src',
    buildDirectory: '/tmp/bld',
    epochMs: 120,
    activeSession: 0x01,
    s3RemainingMs: null,
    activeSecurityLevel: 0,
    securityAttemptCount: 0,
    securityDelayRemainingMs: 0,
    securityLevelStates: [],
    dtcSettingEnabled: true,
    nvStoreActive: false,
    nvStoreLabel: null,
    allChannelsBusSleep: false,
    nvShutdownCommitted: false,
    catalog: makeCatalog(),
    channelModes: { 0: 'STARTED' },
    nmChannels: [],
    linChannels: [],
    linDroppedEvents: 0,
    sessionId: 'sess-gen-1',
    signals: [],
    traces: [],
    lastUds: null,
    rawLogTail: [],
    runtimeObservation: {
      epochMs: 120,
      tickCount: 120,
      osTasks: [],
      rxTimeouts: [],
      dtcSummary: {
        available: true,
        queriedEpochMs: null,
        confirmedCount: 0,
        pendingCount: 0,
        totalConfigured: 1,
        activeDtcs: [],
      },
      mutedRxFrames: [],
    },
    bridgeStatus: null,
    lastReplaySummary: null,
    ...overrides,
  };
}

describe('BUG-09: abnormal virtual ECU exit sync, generation isolation, and honest alert', () => {
  test('isRuntimeTestbenchError rejects process_exited and already_completed even if isRunning is true', () => {
    const exited = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
    const completed = message('backend.execution.already_completed');
    const invalidDlc = message('backend.testbench.invalid_dlc', { length: 65 });

    expect(isProcessExitedTestbenchError(exited)).toBe(true);
    expect(isProcessExitedTestbenchError(completed)).toBe(true);
    expect(isProcessExitedTestbenchError(invalidDlc)).toBe(false);

    expect(isRuntimeTestbenchError(exited, false)).toBe(false);
    expect(isRuntimeTestbenchError(exited, true)).toBe(false);
    expect(isRuntimeTestbenchError(completed, false)).toBe(false);
    expect(isRuntimeTestbenchError(completed, true)).toBe(false);
    expect(isRuntimeTestbenchError(invalidDlc, true)).toBe(true);
  });

  test.each(['zh-CN', 'en'])(
    '%s: abnormal exit alert renders exit detail + one-click restart and never says ECU is running',
    (language) => {
      previewLanguage(language);
      const startVirtualEcu = vi.fn();
      const exitError = message('backend.testbench.process_exited', {
        detail: 'exit_code=7; stdout: lifecycle=Closed state=Failed reason=13',
      });
      const controller = mockController({
        workspace: mockWorkspace({ dirty: false }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        projection: mockProjection(),
        startVirtualEcu,
        testbenchError: exitError,
        testbenchSnapshot: makeSnapshot({
          state: 'stopped',
          sessionGeneration: 1,
          unexpectedExit: {
            generation: 1,
            sessionId: 'sess-gen-1',
            error: exitError,
          },
        }),
      });

      const view = render(React.createElement(TestbenchView, { controller }));
      expect(view.queryByTestId('tb-runtime-error-box')).toBeNull();
      expect(view.queryByTestId('tb-error-box')).toBeNull();

      const exitedBox = view.getByTestId('tb-process-exited-box');
      expect(exitedBox.textContent).toContain('exit_code=7');
      expect(exitedBox.textContent).toContain('reason=13');
      expect(exitedBox.textContent).not.toMatch(
        /虚拟\s*ECU\s*正在运行|virtual\s+ECU\s+session\s+is\s+running/i,
      );

      const banner = view.getByTestId('tb-status-banner');
      expect(banner.className).toContain('is-error');
      expect(banner.className).not.toContain('is-running');

      const restartBtn = view.getByTestId('tb-process-exited-restart-btn');
      expect(restartBtn.disabled).toBe(false);
      expect(restartBtn.textContent).toContain(
        language === 'zh-CN' ? '重新启动虚拟 ECU' : 'Restart Virtual ECU',
      );
      fireEvent.click(restartBtn);
      expect(startVirtualEcu).toHaveBeenCalledTimes(1);
    },
  );

  test('normal Stop renders stopped ready state without abnormal exit alert', () => {
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchError: null,
      testbenchSnapshot: makeSnapshot({
        state: 'stopped',
        sessionGeneration: 2,
        unexpectedExit: null,
      }),
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    expect(view.queryByTestId('tb-process-exited-box')).toBeNull();
    expect(view.queryByTestId('tb-runtime-error-box')).toBeNull();
    expect(view.queryByTestId('tb-error-box')).toBeNull();
    expect(view.getByTestId('tb-status-banner').className).not.toContain('is-error');

    const rail = computeTestbenchRailStatus(controller);
    expect(rail).toEqual({
      state: 'stopped',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStopped',
    });
  });

  test('computeTestbenchRailStatus marks abnormal exit as error and never running', () => {
    const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
    const rail = computeTestbenchRailStatus({
      unapplied: false,
      workspace: mockWorkspace({ dirty: false }),
      projection: mockProjection(),
      integrationSavePending: false,
      testbenchError: null,
      testbenchSnapshot: makeSnapshot({
        state: 'stopped',
        unexpectedExit: { generation: 1, sessionId: 'sess-gen-1', error: exitError },
      }),
    });
    expect(rail).toEqual({
      state: 'error',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuError',
    });
  });

  test('turn catch branches refresh testbench_status immediately and old-generation responses cannot pollute restarted sessions', async () => {
    const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
    const retiredSnapshot = makeSnapshot({
      state: 'stopped',
      sessionGeneration: 1,
      unexpectedExit: { generation: 1, sessionId: 'sess-gen-1', error: exitError },
    });
    const restartedSnapshot = makeSnapshot({
      state: 'running',
      sessionId: 'sess-gen-2',
      sessionGeneration: 2,
      unexpectedExit: null,
    });
    const normalStoppedSnapshot = makeSnapshot({
      state: 'stopped',
      sessionId: 'sess-gen-2',
      sessionGeneration: 3,
      unexpectedExit: null,
    });

    let rejectOldTurn;
    let statusCalls = 0;
    const call = vi.fn(async (cmd) => {
      if (cmd === 'testbench_status') {
        statusCalls += 1;
        return retiredSnapshot;
      }
      if (
        cmd === 'virtual_ecu_send_uds' ||
        cmd === 'virtual_ecu_refresh_dtcs' ||
        cmd === 'virtual_ecu_replay_trace'
      ) {
        throw exitError;
      }
      if (cmd === 'virtual_ecu_step') {
        return await new Promise((_resolve, reject) => {
          rejectOldTurn = reject;
        });
      }
      if (cmd === 'start_virtual_ecu') {
        return restartedSnapshot;
      }
      if (cmd === 'stop_virtual_ecu') {
        return normalStoppedSnapshot;
      }
      throw new Error(`unexpected command ${cmd}`);
    });

    const { session, state } = createSessionHarness({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      testbenchSnapshot: makeSnapshot({ sessionGeneration: 1 }),
    });
    session.call = call;
    const run = async (_spec, work, done) => {
      try {
        const res = await work();
        done?.(res);
      } catch {
        // Error already handled by action catch block.
      }
    };
    const actions = createTestbenchActions(session, { run });

    // 1. UDS, DTC refresh, and trace replay errors each immediately trigger testbench_status refresh.
    actions.sendVirtualEcuUds({ requestHex: '10 03', label: null });
    await vi.waitFor(() => expect(statusCalls).toBe(1));
    expect(state.testbenchSnapshot.state).toBe('stopped');
    expect(state.testbenchSnapshot.unexpectedExit?.generation).toBe(1);

    actions.refreshVirtualEcuDtcs();
    await vi.waitFor(() => expect(statusCalls).toBe(2));

    actions.replayVirtualEcuTrace({
      content: '0.0 1 100 Rx d 1 00',
      sourceLabel: null,
      format: null,
      chunkSpanMs: null,
      maxFramesPerChunk: null,
    });
    await vi.waitFor(() => expect(statusCalls).toBe(3));

    // 2. Generation isolation: launch a turn in gen 1, restart into gen 2 before gen 1 rejects,
    //    and deliver both the delayed rejection AND a stale gen-1 exit event.
    actions.stepVirtualEcu(10);
    await vi.waitFor(() => expect(typeof rejectOldTurn).toBe('function'));

    actions.startVirtualEcu();
    await vi.waitFor(() => expect(state.testbenchSnapshot.sessionId).toBe('sess-gen-2'));
    expect(state.testbenchSnapshot.state).toBe('running');
    expect(state.testbenchError).toBeNull();

    const statusCallsBeforeStale = statusCalls;
    rejectOldTurn(exitError);
    await Promise.resolve();
    await Promise.resolve();

    // Delayed rejection from old generation must NOT overwrite new running session.
    expect(state.testbenchSnapshot.state).toBe('running');
    expect(state.testbenchSnapshot.sessionId).toBe('sess-gen-2');
    expect(state.testbenchError).toBeNull();
    expect(statusCalls).toBe(statusCallsBeforeStale);

    // Delayed Tauri exit event from generation 1 must also be discarded.
    actions.handleSessionExitedEvent({
      generation: 1,
      sessionId: 'sess-gen-1',
      error: exitError,
    });
    expect(state.testbenchSnapshot.state).toBe('running');
    expect(state.testbenchSnapshot.sessionId).toBe('sess-gen-2');
    expect(state.testbenchError).toBeNull();

    // 3. Normal Stop produces clean stopped state without unexpectedExit.
    actions.stopVirtualEcu();
    await vi.waitFor(() => expect(state.testbenchSnapshot.state).toBe('stopped'));
    expect(state.testbenchSnapshot.unexpectedExit).toBeNull();
    expect(state.testbenchError).toBeNull();
  });

  test('useSyncTestbenchStatus polls within <= 1s while ECU is running (even off-tab) and zero polls when stopped', () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    const workspace = mockWorkspace();
    const refresh = vi.fn(async () => {});

    // Stopped state -> zero polling intervals created
    const stoppedHarness = createSessionHarness({
      workspace,
      activeDocument: { kind: 'architecture' },
      testbenchSnapshot: makeSnapshot({ state: 'stopped', bridgeStatus: null }),
      busy: null,
    });
    const stoppedHook = renderHook(() => useSyncTestbenchStatus(stoppedHarness.session, refresh));
    const intervalsWhenStopped = setIntervalSpy.mock.calls.length;
    expect(intervalsWhenStopped).toBe(0);
    stoppedHook.unmount();

    // Running state on another tab -> polls within <= 1000 ms (600 ms)
    refresh.mockClear();
    const runningHarness = createSessionHarness({
      workspace,
      activeDocument: { kind: 'architecture' },
      testbenchSnapshot: makeSnapshot({ state: 'running', bridgeStatus: null }),
      busy: null,
    });
    const runningHook = renderHook(() => useSyncTestbenchStatus(runningHarness.session, refresh));
    expect(setIntervalSpy.mock.calls.length).toBe(1);
    const delayMs = setIntervalSpy.mock.calls[0][1];
    expect(delayMs).toBeLessThanOrEqual(1000);
    refresh.mockClear();
    vi.advanceTimersByTime(600);
    expect(refresh).toHaveBeenCalledTimes(1);
    runningHook.unmount();
  });
});

describe('BUG-12: TestbenchRuntimePanel honest 4-state Dem presentation', () => {
  const forbiddenUnconfiguredRe = /未启用\s*Dem|Dem\s+not\s+configured|Dem\s+disabled/i;

  test.each(['zh-CN', 'en'])(
    '%s: covers all 4 Dem states + exit fallback and never mislabels configured Dem as unconfigured',
    (language) => {
      previewLanguage(language);
      localStorage.setItem('autra.testbench.runtime.expanded.v1', 'true');
      const onRefreshDtcs = vi.fn();

      // State 1: Dem not configured
      const state1 = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: null,
          diagnostic: makeDiagnosticInfo({ withDem: false, with0x19: false }),
          isRunning: false,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: false,
          onRefreshDtcs,
        }),
      );
      expect(state1.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'not-configured',
      );
      expect(state1.getByTestId('tb-rt-dtc-card').textContent).toContain(
        language === 'zh-CN' ? '未启用 Dem' : 'Dem not configured',
      );
      state1.unmount();

      // State 2: Dem configured (DemoFault 0x001234), ECU stopped (observation === null)
      const state2 = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: null,
          diagnostic: makeDiagnosticInfo({ withDem: true, with0x19: true }),
          isRunning: false,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: false,
          onRefreshDtcs,
        }),
      );
      const card2Text = state2.getByTestId('tb-rt-dtc-card').textContent ?? '';
      expect(state2.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'stopped',
      );
      expect(card2Text).not.toMatch(forbiddenUnconfiguredRe);
      expect(card2Text).toContain('DemoFault');
      expect(card2Text).toContain('0x001234');
      expect(state2.getByTestId('tb-rt-dtc-configured-badge').textContent).toContain('1');
      expect(state2.getByTestId('tb-rt-refresh-dtc-btn').disabled).toBe(true);
      state2.unmount();

      // State 3: Dem configured, ECU running, UDS 0x19 NOT enabled
      const state3 = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: {
            epochMs: 200,
            tickCount: 200,
            osTasks: [],
            rxTimeouts: [],
            dtcSummary: {
              available: false,
              queriedEpochMs: null,
              confirmedCount: 0,
              pendingCount: 0,
              totalConfigured: 1,
              activeDtcs: [],
            },
            mutedRxFrames: [],
          },
          diagnostic: makeDiagnosticInfo({ withDem: true, with0x19: false }),
          isRunning: true,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs,
        }),
      );
      const card3Text = state3.getByTestId('tb-rt-dtc-card').textContent ?? '';
      expect(state3.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'missing-read-service',
      );
      expect(card3Text).not.toMatch(forbiddenUnconfiguredRe);
      expect(state3.getByTestId('tb-rt-dtc-no-0x19-badge').textContent).toContain('0x19');
      const refreshBtn3 = state3.getByTestId('tb-rt-refresh-dtc-btn');
      expect(refreshBtn3.disabled).toBe(true);
      fireEvent.click(refreshBtn3);
      expect(onRefreshDtcs).not.toHaveBeenCalled();
      state3.unmount();

      // State 4a: Dem configured + UDS 0x19 + ECU running + not yet queried
      const state4a = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: {
            epochMs: 250,
            tickCount: 250,
            osTasks: [],
            rxTimeouts: [],
            dtcSummary: {
              available: true,
              queriedEpochMs: null,
              confirmedCount: 0,
              pendingCount: 0,
              totalConfigured: 1,
              activeDtcs: [],
            },
            mutedRxFrames: [],
          },
          diagnostic: makeDiagnosticInfo({ withDem: true, with0x19: true }),
          isRunning: true,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs,
        }),
      );
      const card4aText = state4a.getByTestId('tb-rt-dtc-card').textContent ?? '';
      expect(state4a.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'running-unqueried',
      );
      expect(card4aText).not.toMatch(forbiddenUnconfiguredRe);
      expect(state4a.getByTestId('tb-rt-dtc-capability-note').textContent).toContain(
        'Dem_SetEventStatus',
      );
      expect(state4a.getByTestId('tb-rt-dtc-capability-note').textContent).toContain('0x14');
      fireEvent.click(state4a.getByTestId('tb-rt-refresh-dtc-btn'));
      expect(onRefreshDtcs).toHaveBeenCalledTimes(1);
      state4a.unmount();

      // State 4b: Running + queried live DTC result
      const queriedObservation = {
        epochMs: 320,
        tickCount: 320,
        osTasks: [],
        rxTimeouts: [],
        dtcSummary: {
          available: true,
          queriedEpochMs: 320,
          confirmedCount: 1,
          pendingCount: 0,
          totalConfigured: 1,
          activeDtcs: [
            {
              dtc: 0x001234,
              dtcHex: '0x001234',
              statusByte: 0x09,
              eventName: 'DemoFault',
            },
          ],
        },
        mutedRxFrames: [],
      };
      const state4b = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: queriedObservation,
          diagnostic: makeDiagnosticInfo({ withDem: true, with0x19: true }),
          isRunning: true,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs,
        }),
      );
      const card4bText = state4b.getByTestId('tb-rt-dtc-card').textContent ?? '';
      expect(state4b.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'running-queried',
      );
      expect(card4bText).not.toMatch(forbiddenUnconfiguredRe);
      expect(card4bText).toContain('0x001234');
      expect(state4b.getByTestId('tb-rt-dtc-capability-note').textContent).toContain(
        'Dem_SetEventStatus',
      );

      // Exit fallback: ECU stops/exits while retained observation is still present -> State 2 (stopped), NEVER unconfigured
      state4b.rerender(
        React.createElement(TestbenchRuntimePanel, {
          observation: queriedObservation,
          diagnostic: makeDiagnosticInfo({ withDem: true, with0x19: true }),
          isRunning: false,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: false,
          onRefreshDtcs,
        }),
      );
      expect(state4b.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'stopped',
      );
      expect(state4b.getByTestId('tb-rt-dtc-card').textContent).not.toMatch(
        forbiddenUnconfiguredRe,
      );
      state4b.unmount();

      // Pure state resolver sanity check
      expect(
        resolveTestbenchDemState({
          diagnostic: makeDiagnosticInfo({ withDem: true, with0x19: true }),
          observation: null,
          isRunning: false,
        }).kind,
      ).toBe('stopped');
    },
  );
});

describe('BUG-19 & Run 3.4b: unified 测试台 copy, DTC table fixed layout, and 478px conflict path disambiguation', () => {
  test('unifies 测试台 terminology across i18n with zero 试验台 occurrences', () => {
    previewLanguage('zh-CN');
    expect(translate('editor.diag.readInTestbench')).toBe('在测试台读取');
    const editorsSource = readFileSync(path.resolve(process.cwd(), 'src/i18n/editors.ts'), 'utf8');
    expect(editorsSource).not.toContain('试验台');
  });

  test('Dem DTC table uses fixed non-overflow layout and Delete button opens & cancels safely', async () => {
    const domainCss = readFileSync(
      path.resolve(process.cwd(), 'src/features/views/DomainViews.css'),
      'utf8',
    );
    expect(domainCss).toMatch(/\.eng-table\.diag-dem-table\s*\{[^}]*table-layout:\s*fixed/s);

    const projection = mockProjection({
      objects: [
        {
          objectId: 'mod-dem',
          parentId: null,
          sourceId: 'src-1',
          path: '/Configuration/Dem',
          shortName: 'Dem',
          kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
          definitionId: '/AUTOSAR/EcucDefs/Dem',
          writable: true,
          reason: null,
        },
        {
          objectId: 'dem-cfg',
          parentId: 'mod-dem',
          sourceId: 'src-1',
          path: '/Configuration/Dem/DemConfigSet',
          shortName: 'DemConfigSet',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Dem/DemConfigSet',
          writable: true,
          reason: null,
        },
        {
          objectId: 'dem-ev-1',
          parentId: 'dem-cfg',
          sourceId: 'src-1',
          path: '/Configuration/Dem/DemConfigSet/DemoFault',
          shortName: 'DemoFault',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
          writable: true,
          reason: null,
        },
      ],
      fields: [
        makeField(
          'f-ev-id',
          'dem-ev-1',
          '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemEventId',
          'integer',
          '1',
        ),
      ],
    });

    const previewDiagnosticChange = vi.fn(async () => ({
      blocked: false,
      removedPaths: ['/Configuration/Dem/DemConfigSet/DemoFault'],
      blockingReferences: [],
      files: [],
    }));
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection,
      previewDiagnosticChange,
    });

    const view = render(React.createElement(DiagnosticsView, { controller }));
    fireEvent.click(view.getByTestId('diag-tab-dem'));
    const table = view.container.querySelector('.diag-dem-table');
    expect(table).not.toBeNull();
    expect(table.closest('.eng-table-wrap')?.getAttribute('data-allow-hscroll')).toBeNull();

    const deleteBtn = view.getByTestId('diag-delete-dem-dem-ev-1');
    expect(deleteBtn.disabled).toBe(false);
    fireEvent.click(deleteBtn);
    await vi.waitFor(() => {
      expect(previewDiagnosticChange).toHaveBeenCalledTimes(1);
      expect(view.container.ownerDocument.querySelector('.diag-delete-scanning')).toBeNull();
    });
    const cancelBtn = view.getByTestId('diag-delete-cancel-btn');
    fireEvent.click(cancelBtn);
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(view.getByTestId('diag-delete-dem-dem-ev-1')).toBeTruthy();
  });

  test('splitExternalPathDisplay preserves tail directory, filename, and extension across path shapes', () => {
    const cases = [
      [
        'workspace/projects/powertrain/controller_v2/delivery/generated/src/CanIf_Cfg.c',
        'workspace/projects/powertrain/controller_v2/delivery/generated',
        '/src/CanIf_Cfg.c',
      ],
      [
        'workspace/projects/powertrain/controller_v2/delivery/generated/src/CanIf_PBcfg.c',
        'workspace/projects/powertrain/controller_v2/delivery/generated',
        '/src/CanIf_PBcfg.c',
      ],
      ['application/EchoApplication.c', 'application', '/EchoApplication.c'],
      ['CanIf_Cfg.c', '', 'CanIf_Cfg.c'],
      [
        'C:\\repo\\powertrain\\generated\\src\\CanIf_PBcfg.c',
        'C:\\repo\\powertrain\\generated',
        '\\src\\CanIf_PBcfg.c',
      ],
      [
        'root/extremely_long_intermediate_directory_segment_beyond_limit/CanIf_Cfg.c',
        'root/extremely_long_intermediate_directory_segment_beyond_limit',
        '/CanIf_Cfg.c',
      ],
    ];
    for (const [input, expectedDir, expectedLeaf] of cases) {
      const split = splitExternalPathDisplay(input);
      expect(split).toEqual({ dirPrefix: expectedDir, leaf: expectedLeaf });
      expect(`${split.dirPrefix}${split.leaf}`).toBe(input);
    }
  });

  test('478px unsaved conflict dialog keeps same-prefix long filenames distinct and preserves unsaved state on Cancel', () => {
    const closeExternalUnsavedPrompt = vi.fn();
    const pathA = 'workspace/projects/powertrain/controller_v2/delivery/generated/src/CanIf_Cfg.c';
    const pathB =
      'workspace/projects/powertrain/controller_v2/delivery/generated/src/CanIf_PBcfg.c';
    const controller = mockController({
      workspace: mockWorkspace({ dirty: true }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchExternalUnsavedPromptOpen: true,
      closeExternalUnsavedPrompt,
      testbenchSnapshot: makeSnapshot({
        state: 'stopped',
        freshness: 'stale',
        staleReason: 'external_changes',
        externalChanges: [pathA, pathB],
      }),
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    const dialogBody = view.getByTestId('tb-external-unsaved-dialog');
    const items = within(dialogBody).getAllByTestId('tb-external-file-item');
    expect(items).toHaveLength(2);

    const leaves = items.map((el) => el.querySelector('.tb-external-file-leaf')?.textContent);
    expect(leaves).toEqual(['/src/CanIf_Cfg.c', '/src/CanIf_PBcfg.c']);
    expect(items[0].getAttribute('title')).toBe(pathA);
    expect(items[1].getAttribute('title')).toBe(pathB);
    expect(items[0].tabIndex).toBe(0);
    expect(items[1].tabIndex).toBe(0);

    fireEvent.click(view.getByTestId('tb-external-unsaved-cancel'));
    expect(closeExternalUnsavedPrompt).toHaveBeenCalledTimes(1);
    expect(controller.workspace.dirty).toBe(true);
  });
});
