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
import { makeField, makeRefField } from './fixtures/ui-states/helpers.mjs';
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
    testbenchRetiredGenerations: { current: new Set() },
    testbenchRetiredSessionIds: { current: new Set() },
    testbenchProjectKey: { current: '' },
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

function makeDiagnosticInfo({ withDem = true, with0x19 = true, with0x14 = with0x19 } = {}) {
  const supportedServices = [0x10, 0x22, 0x3e];
  if (with0x19) supportedServices.push(0x19);
  if (with0x14) supportedServices.push(0x14);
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
    supportedServices,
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

function makeCatalog({ withDem = true, with0x19 = true, with0x14 = with0x19 } = {}) {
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
    diagnostic: makeDiagnosticInfo({ withDem, with0x19, with0x14 }),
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
      // P2-4: no redundant warning badge in missing-service state; status note conveys missing 0x19 cleanly.
      expect(state3.queryByTestId('tb-rt-dtc-no-0x19-badge')).toBeNull();
      expect(state3.getByTestId('tb-rt-dtc-status-note').textContent).toContain('0x19');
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
      // P2-4 / R3 P2-2: unambiguous standing caption + keyboard-focusable HelpHint with technical details.
      expect(state4a.getByTestId('tb-rt-dtc-capability-note').textContent).toBe(
        language === 'zh-CN'
          ? '此处显示读码结果，暂不支持直接注入 Dem 事件'
          : 'Shows readback results here; direct Dem event injection is not supported yet.',
      );
      const helpBtn4a = state4a.getByTestId('tb-rt-dtc-capability-help');
      expect(helpBtn4a.getAttribute('data-tooltip-label')).toContain('Dem_SetEventStatus');
      expect(helpBtn4a.getAttribute('data-tooltip-label')).toContain('0x14');
      expect(helpBtn4a.getAttribute('data-tooltip-label')).toContain('8.3.3.29');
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
          dtcReadContext: {
            kind: 'full-read',
            maskHex: 'FF',
            epochMs: 320,
            sessionId: 'sess-gen-1',
          },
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
      expect(
        state4b.getByTestId('tb-rt-dtc-capability-help').getAttribute('data-tooltip-label'),
      ).toContain('Dem_SetEventStatus');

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

describe('PR #1291 R2 regression gates (P1-1..P1-5 & P2-1..P2-6)', () => {
  test('P1-1: same-generation late running status/step responses cannot revert confirmed exit, cross-project broadcast does not pollute, and G+1 recovers cleanly', async () => {
    const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
    const runningG3 = makeSnapshot({
      state: 'running',
      sessionId: 'sess-g3',
      sessionGeneration: 3,
      unexpectedExit: null,
    });
    const stoppedG3 = makeSnapshot({
      state: 'stopped',
      sessionId: 'sess-g3',
      sessionGeneration: 3,
      unexpectedExit: { generation: 3, sessionId: 'sess-g3', error: exitError },
    });
    const runningG4 = makeSnapshot({
      state: 'running',
      sessionId: 'sess-g4',
      sessionGeneration: 4,
      unexpectedExit: null,
    });

    let resolveLateStatusA;
    let resolveLateStepB;
    let statusCallCount = 0;
    const call = vi.fn(async (cmd) => {
      if (cmd === 'testbench_status') {
        statusCallCount += 1;
        if (statusCallCount === 1) {
          return await new Promise((resolve) => {
            resolveLateStatusA = resolve;
          });
        }
        return stoppedG3;
      }
      if (cmd === 'virtual_ecu_step') {
        return await new Promise((resolve) => {
          resolveLateStepB = resolve;
        });
      }
      if (cmd === 'start_virtual_ecu') {
        return runningG4;
      }
      throw new Error(`unexpected command ${cmd}`);
    });

    const { session, state } = createSessionHarness({
      workspace: mockWorkspace({ path: '/projects/project-a', dirty: false }),
      projection: mockProjection({ projectPath: '/projects/project-a' }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      testbenchSnapshot: runningG3,
    });
    session.call = call;
    session.testbenchBackendGeneration.current = 3;
    const run = async (_spec, work, done) => {
      const res = await work();
      done?.(res);
    };
    const actions = createTestbenchActions(session, { run });

    // Start in-flight status request A and step turn B while running at generation 3.
    const pendingStatusA = actions.refreshTestbenchStatus();
    actions.stepVirtualEcu(10);
    await vi.waitFor(() => {
      expect(typeof resolveLateStatusA).toBe('function');
      expect(typeof resolveLateStepB).toBe('function');
    });

    // Process exits while A & B are still in-flight; event & authoritative refresh deliver stopped(3).
    actions.handleSessionExitedEvent({
      generation: 3,
      sessionId: 'sess-g3',
      error: exitError,
    });
    await vi.waitFor(() => expect(statusCallCount).toBe(2));
    expect(state.testbenchSnapshot.state).toBe('stopped');
    expect(state.testbenchSnapshot.unexpectedExit?.generation).toBe(3);
    expect(state.testbenchError).toEqual(exitError);

    // Late same-generation running(3) responses arrive from A and B — BOTH must be rejected!
    resolveLateStatusA(runningG3);
    resolveLateStepB({ snapshot: { ...runningG3, sessionGeneration: undefined }, rejection: null });
    await pendingStatusA;
    await Promise.resolve();
    await Promise.resolve();

    expect(state.testbenchSnapshot.state).toBe('stopped');
    expect(state.testbenchSnapshot.unexpectedExit?.generation).toBe(3);
    expect(state.testbenchError).toEqual(exitError);
    expect(computeTestbenchRailStatus(state)).toEqual({
      state: 'error',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuError',
    });

    const exitedView = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: state.workspace,
          projection: state.projection,
          capabilities: state.capabilities,
          testbenchSnapshot: state.testbenchSnapshot,
          testbenchError: state.testbenchError,
        }),
      }),
    );
    expect(exitedView.getByTestId('tb-process-exited-box')).toBeTruthy();
    expect(exitedView.getByTestId('tb-uds-10-01').disabled).toBe(true);
    exitedView.unmount();

    // Restarting into generation 4 cleanly restores running state.
    actions.startVirtualEcu();
    await vi.waitFor(() => expect(state.testbenchSnapshot.sessionGeneration).toBe(4));
    expect(state.testbenchSnapshot.state).toBe('running');
    expect(state.testbenchSnapshot.sessionId).toBe('sess-g4');
    expect(state.testbenchError).toBeNull();
    expect(computeTestbenchRailStatus(state).state).toBe('running');

    // Cross-project broadcast isolation: switch to Project B with empty snapshot;
    // late broadcast from Project A must NOT write error into Project B, only query authoritative status.
    session.epoch.current += 1;
    const projectBStopped = makeSnapshot({
      state: 'stopped',
      sessionId: null,
      sessionGeneration: 1,
      unexpectedExit: null,
    });
    state.workspace = mockWorkspace({ path: '/projects/project-b', dirty: false });
    state.projection = mockProjection({ projectPath: '/projects/project-b' });
    state.testbenchSnapshot = null;
    state.testbenchError = null;
    call.mockImplementation(async (cmd) => {
      if (cmd === 'testbench_status') return projectBStopped;
      throw new Error(`unexpected ${cmd}`);
    });

    actions.handleSessionExitedEvent({
      generation: 99,
      sessionId: 'sess-g4',
      error: exitError,
    });
    expect(state.testbenchError).toBeNull();
    await vi.waitFor(() => expect(state.testbenchSnapshot).toEqual(projectBStopped));
    expect(state.testbenchError).toBeNull();
  });

  test('P1-2: external file changes and unsaved edits coexist with real abnormal exit diagnostics without masking them', async () => {
    const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
    const extPath = 'workspace/projects/ecu/config/CanIf.arxml';

    // Case A: stopped + unexpectedExit + externalChanges
    const extExitSnap = makeSnapshot({
      state: 'stopped',
      freshness: 'stale',
      staleReason: 'external_changes',
      externalChanges: [extPath],
      sessionGeneration: 2,
      unexpectedExit: { generation: 2, sessionId: 'sess-gen-1', error: exitError },
    });

    // refreshTestbenchStatus must preserve testbenchError even when externalChanges exist.
    const { session, state } = createSessionHarness({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      testbenchSnapshot: makeSnapshot({ sessionGeneration: 1 }),
    });
    session.call = vi.fn(async () => extExitSnap);
    const actions = createTestbenchActions(session, { run: vi.fn() });
    await actions.refreshTestbenchStatus();
    expect(state.testbenchError).toEqual(exitError);
    expect(computeTestbenchRailStatus(state)).toEqual({
      state: 'error',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuError',
    });

    const extView = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          projection: mockProjection(),
          testbenchSnapshot: extExitSnap,
          testbenchError: exitError,
        }),
      }),
    );
    expect(extView.getByTestId('tb-external-changes-banner')).toBeTruthy();
    const extExitedBox = extView.getByTestId('tb-process-exited-box');
    expect(extExitedBox.textContent).toContain('exit_code=7');
    expect(extView.getByTestId('tb-status-banner').className).toContain('is-error');
    // Safety constraint: direct restart stays disabled until reloaded & rebuilt.
    expect(extView.getByTestId('tb-process-exited-restart-btn').disabled).toBe(true);
    extView.unmount();

    // Case B: stopped + unexpectedExit + unsaved edits
    const unsavedExitSnap = makeSnapshot({
      state: 'stopped',
      freshness: 'stale',
      staleReason: 'unsaved_changes',
      externalChanges: [],
      sessionGeneration: 2,
      unexpectedExit: { generation: 2, sessionId: 'sess-gen-1', error: exitError },
    });
    const unsavedController = mockController({
      workspace: mockWorkspace({ dirty: true }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: unsavedExitSnap,
      testbenchError: exitError,
    });
    expect(computeTestbenchRailStatus(unsavedController)).toEqual({
      state: 'error',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuError',
    });
    const unsavedView = render(
      React.createElement(TestbenchView, { controller: unsavedController }),
    );
    expect(unsavedView.getByTestId('tb-process-exited-box').textContent).toContain('exit_code=7');
    expect(unsavedView.getByTestId('tb-status-banner').className).toContain('is-error');
    expect(unsavedView.getByTestId('tb-process-exited-restart-btn').disabled).toBe(true);
    unsavedView.unmount();
  });

  test.each(['zh-CN', 'en'])(
    'P1-3 (%s): CAN channels never show green STARTED when never started, normally stopped, or abnormally exited',
    (language) => {
      previewLanguage(language);
      localStorage.setItem('autra.testbench.runtime.expanded.v1', 'true');
      const channels = makeCatalog().channels;

      // 1. Never started (observation === null) -> Not running, no green, no STARTED
      const neverStarted = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: null,
          diagnostic: makeDiagnosticInfo(),
          isRunning: false,
          catalogAvailable: true,
          channels,
          channelModes: { 0: 'STARTED' },
          nmChannels: [],
          canInteract: false,
          onRefreshDtcs: vi.fn(),
        }),
      );
      const badgeNever = neverStarted.getByTestId('tb-rt-ch-badge-0');
      expect(badgeNever.getAttribute('data-channel-state')).toBe('not-running');
      expect(badgeNever.className).not.toContain('is-ok');
      expect(badgeNever.textContent).not.toContain('STARTED');
      expect(badgeNever.textContent).toContain(language === 'zh-CN' ? '未运行' : 'Not running');
      neverStarted.unmount();

      // 2. Normal stop with retained observation -> marked Last snapshot, no green (.is-ok)
      const histObs = makeSnapshot().runtimeObservation;
      const normalStop = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: histObs,
          diagnostic: makeDiagnosticInfo(),
          isRunning: false,
          catalogAvailable: true,
          channels,
          channelModes: { 0: 'STARTED' },
          nmChannels: [],
          canInteract: false,
          onRefreshDtcs: vi.fn(),
        }),
      );
      const badgeStop = normalStop.getByTestId('tb-rt-ch-badge-0');
      expect(badgeStop.getAttribute('data-channel-state')).toBe('snapshot');
      expect(badgeStop.className).not.toContain('is-ok');
      expect(badgeStop.textContent).toBe('STARTED');
      expect(badgeStop.getAttribute('title')).toContain(
        language === 'zh-CN' ? '上次快照' : 'Last snapshot',
      );
      expect(normalStop.getByTestId('tb-rt-nm-snapshot-hint').textContent).toBe(
        language === 'zh-CN' ? '上次快照' : 'Last snapshot',
      );
      normalStop.unmount();

      // 3. Abnormal exit in full TestbenchView -> channel badge neutral snapshot + no green STARTED
      const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
      const exitedView = render(
        React.createElement(TestbenchView, {
          controller: mockController({
            workspace: mockWorkspace({ dirty: false }),
            capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
            projection: mockProjection(),
            testbenchError: exitError,
            testbenchSnapshot: makeSnapshot({
              state: 'stopped',
              unexpectedExit: { generation: 2, sessionId: 'sess-gen-1', error: exitError },
            }),
          }),
        }),
      );
      const badgeExited = exitedView.getByTestId('tb-rt-ch-badge-0');
      expect(badgeExited.getAttribute('data-channel-state')).toBe('snapshot');
      expect(badgeExited.className).not.toContain('is-ok');
      exitedView.unmount();
    },
  );

  test.each(['zh-CN', 'en'])(
    'P1-4 (%s): running ECU with 0x19 disabled due to busy or stale config never falsely reports not-running on Refresh DTC (unqueried & queried)',
    (language) => {
      previewLanguage(language);
      localStorage.setItem('autra.testbench.runtime.expanded.v1', 'true');
      const notRunningRe = /虚拟\s*ECU\s*未运行|Virtual\s+ECU\s+is\s+not\s+running/i;

      for (const queriedEpochMs of [null, 240]) {
        // Busy while running
        const busyView = render(
          React.createElement(TestbenchView, {
            controller: mockController({
              workspace: mockWorkspace({ dirty: false }),
              capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
              projection: mockProjection(),
              busy: message('activity.stepVirtualEcu'),
              testbenchSnapshot: makeSnapshot({
                state: 'running',
                freshness: 'fresh',
                runtimeObservation: {
                  ...makeSnapshot().runtimeObservation,
                  dtcSummary: {
                    available: true,
                    queriedEpochMs,
                    confirmedCount: 0,
                    pendingCount: 0,
                    totalConfigured: 1,
                    activeDtcs: [],
                  },
                },
              }),
            }),
          }),
        );
        const busyBtn = busyView.getByTestId('tb-rt-refresh-dtc-btn');
        expect(busyBtn.disabled).toBe(true);
        const busyReasonId = busyBtn.getAttribute('aria-describedby');
        const busyReasonText = busyReasonId
          ? (busyView.container.ownerDocument.getElementById(busyReasonId)?.textContent ?? '')
          : '';
        expect(busyReasonText.length).toBeGreaterThan(0);
        expect(busyReasonText).not.toMatch(notRunningRe);
        busyView.unmount();

        // Stale config while running
        const staleView = render(
          React.createElement(TestbenchView, {
            controller: mockController({
              workspace: mockWorkspace({ dirty: false }),
              capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
              projection: mockProjection(),
              busy: null,
              testbenchSnapshot: makeSnapshot({
                state: 'running',
                freshness: 'stale',
                staleReason: 'config_changed',
                runtimeObservation: {
                  ...makeSnapshot().runtimeObservation,
                  dtcSummary: {
                    available: true,
                    queriedEpochMs,
                    confirmedCount: 0,
                    pendingCount: 0,
                    totalConfigured: 1,
                    activeDtcs: [],
                  },
                },
              }),
            }),
          }),
        );
        const staleBtn = staleView.getByTestId('tb-rt-refresh-dtc-btn');
        expect(staleBtn.disabled).toBe(true);
        const staleReasonId = staleBtn.getAttribute('aria-describedby');
        const staleReasonText = staleReasonId
          ? (staleView.container.ownerDocument.getElementById(staleReasonId)?.textContent ?? '')
          : '';
        expect(staleReasonText.length).toBeGreaterThan(0);
        expect(staleReasonText).not.toMatch(notRunningRe);
        staleView.unmount();
      }
    },
  );

  test.each(['zh-CN', 'en'])(
    'P1-5 (%s): filtered 19 02 08 empty result, 14 FF FF FF clear, and unknown scope never claim zero active DTCs until full 19 02 FF read',
    async (language) => {
      previewLanguage(language);
      localStorage.setItem('autra.testbench.runtime.expanded.v1', 'true');
      const noActiveRe = /当前无激活\s*DTC|No\s+active\s+DTCs/i;

      const makeEmptyObs = (epochMs) => ({
        epochMs,
        tickCount: epochMs,
        osTasks: [],
        rxTimeouts: [],
        dtcSummary: {
          available: true,
          queriedEpochMs: epochMs,
          confirmedCount: 0,
          pendingCount: 0,
          totalConfigured: 2,
          activeDtcs: [],
        },
        mutedRxFrames: [],
      });

      const { session, state } = createSessionHarness({
        workspace: mockWorkspace({ dirty: false }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        testbenchSnapshot: makeSnapshot({ sessionGeneration: 1 }),
      });
      const run = async (_spec, work, done) => {
        const res = await work();
        done?.(res);
      };
      const actions = createTestbenchActions(session, { run });

      // 1. Filtered read 19 02 08 returning empty -> running-filtered (NOT "No active DTCs")
      session.call.mockImplementation(async () => ({
        snapshot: makeSnapshot({
          epochMs: 210,
          runtimeObservation: makeEmptyObs(210),
        }),
        rejection: null,
        udsResponse: {
          requestHex: '19 02 08',
          responseHex: '59 02 7F',
          status: 'positive',
          epochMs: 210,
        },
      }));
      actions.sendVirtualEcuUds({ requestHex: '19 02 08', label: 'Confirmed only' });
      await vi.waitFor(() => expect(state.testbenchDtcReadContext?.kind).toBe('filtered-read'));
      expect(state.testbenchDtcReadContext?.maskHex).toBe('08');

      const filteredView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: state.testbenchSnapshot.runtimeObservation,
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: state.testbenchDtcReadContext,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      expect(filteredView.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'running-filtered',
      );
      expect(filteredView.getByTestId('tb-rt-dtc-filter-mask-badge').textContent).toContain('0x08');
      expect(filteredView.getByTestId('tb-rt-dtc-filtered-empty').textContent).not.toMatch(
        noActiveRe,
      );
      filteredView.unmount();

      // 2. ClearDTC 14 FF FF FF -> running-cleared (NOT "No active DTCs")
      session.call.mockImplementation(async () => ({
        snapshot: makeSnapshot({
          epochMs: 260,
          runtimeObservation: makeEmptyObs(260),
        }),
        rejection: null,
        udsResponse: {
          requestHex: '14 FF FF FF',
          responseHex: '54',
          status: 'positive',
          epochMs: 260,
        },
      }));
      actions.sendVirtualEcuUds({ requestHex: '14 FF FF FF', label: 'Clear DTC' });
      await vi.waitFor(() =>
        expect(state.testbenchDtcReadContext?.kind).toBe('cleared-unverified'),
      );

      const clearedView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: state.testbenchSnapshot.runtimeObservation,
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: state.testbenchDtcReadContext,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      expect(clearedView.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'running-cleared',
      );
      expect(clearedView.getByTestId('tb-rt-dtc-cleared-label').textContent).toContain('0x14');
      expect(clearedView.getByTestId('tb-rt-dtc-card').textContent).not.toMatch(noActiveRe);
      clearedView.unmount();

      // 3. Unknown provenance with empty activeDtcs -> conservative refresh prompt
      const unknownView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: makeEmptyObs(300),
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: null,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      expect(unknownView.getByTestId('tb-rt-dtc-unknown-scope')).toBeTruthy();
      expect(unknownView.getByTestId('tb-rt-dtc-card').textContent).not.toMatch(noActiveRe);
      unknownView.unmount();

      // 4. Full 19 02 FF read returning empty -> now legitimately displays "No active DTCs"
      session.call.mockImplementation(async () => ({
        snapshot: makeSnapshot({
          epochMs: 340,
          runtimeObservation: makeEmptyObs(340),
        }),
        rejection: null,
        udsResponse: {
          requestHex: '19 02 FF',
          responseHex: '59 02 7F',
          status: 'positive',
          epochMs: 340,
        },
      }));
      actions.refreshVirtualEcuDtcs();
      await vi.waitFor(() => expect(state.testbenchDtcReadContext?.kind).toBe('full-read'));

      const fullView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: state.testbenchSnapshot.runtimeObservation,
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: state.testbenchDtcReadContext,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      expect(fullView.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
        'running-queried',
      );
      expect(fullView.getByTestId('tb-rt-dtc-live-empty').textContent).toMatch(noActiveRe);
      fullView.unmount();
    },
  );

  test('P2-1: catalog-unavailable never says Dem not configured, and explicit no-Dem catalog ignores stale stopped observation', () => {
    previewLanguage('zh-CN');
    localStorage.setItem('autra.testbench.runtime.expanded.v1', 'true');

    // Case 1: Catalog unavailable (dirty + no artifact) -> catalog-unavailable, NOT "未启用 Dem"
    const unavail = render(
      React.createElement(TestbenchRuntimePanel, {
        observation: null,
        diagnostic: null,
        isRunning: false,
        catalogAvailable: false,
        channels: [],
        channelModes: {},
        nmChannels: [],
        canInteract: false,
        onRefreshDtcs: vi.fn(),
      }),
    );
    expect(unavail.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
      'catalog-unavailable',
    );
    expect(unavail.getByTestId('tb-rt-dtc-card').textContent).not.toMatch(/未启用\s*Dem/);
    expect(unavail.getByTestId('tb-rt-dtc-state-label').textContent).toContain('目录暂不可用');
    unavail.unmount();

    // Case 2: Explicit catalog has NO Dem, but stale stopped observation still has old dtcSummary
    const staleObs = makeSnapshot({
      runtimeObservation: {
        epochMs: 120,
        tickCount: 120,
        osTasks: [],
        rxTimeouts: [],
        dtcSummary: {
          available: true,
          queriedEpochMs: 120,
          confirmedCount: 1,
          pendingCount: 0,
          totalConfigured: 1,
          activeDtcs: [{ dtc: 0x001234, dtcHex: '0x001234', statusByte: 0x09, eventName: 'Old' }],
        },
        mutedRxFrames: [],
      },
    }).runtimeObservation;

    const noDem = render(
      React.createElement(TestbenchRuntimePanel, {
        observation: staleObs,
        diagnostic: makeDiagnosticInfo({ withDem: false, with0x19: false }),
        isRunning: false,
        catalogAvailable: true,
        channels: [],
        channelModes: {},
        nmChannels: [],
        canInteract: false,
        onRefreshDtcs: vi.fn(),
      }),
    );
    expect(noDem.getByTestId('tb-rt-dtc-summary').getAttribute('data-dem-state')).toBe(
      'not-configured',
    );
    expect(noDem.getByTestId('tb-rt-dtc-card').textContent).toContain('未启用 Dem');
    noDem.unmount();
  });

  test('P2-2: UDS Console independently gates 0x19 and 0x14 structured buttons while keeping Raw UDS enabled, and emits zero IPC after exit', () => {
    const sendVirtualEcuUds = vi.fn();

    // Case 1: Missing 0x19, has 0x14 -> Read DTC disabled (0 IPC), Clear DTC enabled, Raw UDS enabled
    const no19View = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          projection: mockProjection(),
          sendVirtualEcuUds,
          testbenchSnapshot: makeSnapshot({
            catalog: makeCatalog({ withDem: true, with0x19: false, with0x14: true }),
          }),
        }),
      }),
    );
    fireEvent.click(no19View.getByTestId('tb-uds-tab-dtc'));
    const readBtn1 = no19View.getByTestId('tb-dtc-read-btn');
    const clearBtn1 = no19View.getByTestId('tb-dtc-clear-btn');
    expect(readBtn1.disabled).toBe(true);
    expect(clearBtn1.disabled).toBe(false);
    fireEvent.click(readBtn1);
    expect(sendVirtualEcuUds).not.toHaveBeenCalled();

    // Raw UDS stays enabled for negative-response verification (e.g. sending 19 02 FF expecting NRC 0x11)
    fireEvent.click(no19View.getByTestId('tb-uds-tab-raw'));
    fireEvent.change(no19View.getByTestId('tb-custom-uds-input'), {
      target: { value: '19 02 FF' },
    });
    const rawBtn1 = no19View.getByTestId('tb-custom-uds-send');
    expect(rawBtn1.disabled).toBe(false);
    fireEvent.click(rawBtn1);
    expect(sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '19 02 FF',
      label: 'Custom UDS',
    });
    no19View.unmount();

    // Case 2: Has 0x19, missing 0x14 -> Clear DTC disabled (0 IPC), Read DTC enabled
    sendVirtualEcuUds.mockClear();
    const no14View = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          projection: mockProjection(),
          sendVirtualEcuUds,
          testbenchSnapshot: makeSnapshot({
            catalog: makeCatalog({ withDem: true, with0x19: true, with0x14: false }),
          }),
        }),
      }),
    );
    fireEvent.click(no14View.getByTestId('tb-uds-tab-dtc'));
    const readBtn2 = no14View.getByTestId('tb-dtc-read-btn');
    const clearBtn2 = no14View.getByTestId('tb-dtc-clear-btn');
    expect(readBtn2.disabled).toBe(false);
    expect(clearBtn2.disabled).toBe(true);
    fireEvent.click(clearBtn2);
    expect(sendVirtualEcuUds).not.toHaveBeenCalled();
    no14View.unmount();

    // Case 3: After abnormal exit -> all structured and raw UDS controls disabled and emit zero IPC
    sendVirtualEcuUds.mockClear();
    const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
    const exitedView = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          projection: mockProjection(),
          sendVirtualEcuUds,
          testbenchError: exitError,
          testbenchSnapshot: makeSnapshot({
            state: 'stopped',
            unexpectedExit: { generation: 2, sessionId: 'sess-gen-1', error: exitError },
          }),
        }),
      }),
    );
    fireEvent.click(exitedView.getByTestId('tb-uds-tab-dtc'));
    fireEvent.click(exitedView.getByTestId('tb-dtc-read-btn'));
    fireEvent.click(exitedView.getByTestId('tb-dtc-clear-btn'));
    fireEvent.click(exitedView.getByTestId('tb-uds-tab-raw'));
    fireEvent.change(exitedView.getByTestId('tb-custom-uds-input'), {
      target: { value: '19 02 FF' },
    });
    fireEvent.click(exitedView.getByTestId('tb-custom-uds-send'));
    expect(sendVirtualEcuUds).not.toHaveBeenCalled();
    exitedView.unmount();
  });

  test.each(['zh-CN', 'en'])(
    'P2-3 (%s): Dem DTC storage policy uses concise trigger labels while preserving full option descriptions',
    (language) => {
      previewLanguage(language);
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
          {
            objectId: 'dem-dtc-1',
            parentId: 'dem-cfg',
            sourceId: 'src-1',
            path: '/Configuration/Dem/DemConfigSet/DemoFaultDtc',
            shortName: 'DemoFaultDtc',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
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
          makeRefField(
            'f-ev-dtc-ref',
            'dem-ev-1',
            '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemDTCRef',
            'dem-dtc-1',
            '/Configuration/Dem/DemConfigSet/DemoFaultDtc',
          ),
          makeField(
            'f-dtc-val',
            'dem-dtc-1',
            '/AUTOSAR/EcucDefs/Dem/DemDTC/DemDtcValue',
            'integer',
            '4660',
          ),
          makeField(
            'f-ev-storage',
            'dem-dtc-1',
            '/AUTOSAR/EcucDefs/Dem/DemDTC/DemNvStorageStrategy',
            'enumeration',
            'IMMEDIATE_AT_FIRST_OCCURRENCE',
          ),
        ],
        references: [
          { fromObjectId: 'dem-ev-1', toObjectId: 'dem-dtc-1', definitionId: 'DemDTCRef' },
        ],
      });
      const view = render(
        React.createElement(DiagnosticsView, {
          controller: mockController({
            workspace: mockWorkspace({ dirty: false }),
            capabilities: mockCapabilities({ hasWorkspace: true }),
            projection,
          }),
        }),
      );
      fireEvent.click(view.getByTestId('diag-tab-dem'));
      const trigger = view.getByLabelText('DemoFault Storage Strategy');
      expect(trigger.textContent).toBe(language === 'zh-CN' ? '即时落盘' : 'Immediate');
      expect(trigger.getAttribute('title')).toBe(
        language === 'zh-CN' ? '即时落盘 (首次确认)' : 'Immediate (first occurrence)',
      );
      view.unmount();
    },
  );

  test('P2-5: same-basename different-middle-dir conflict paths expose full paths on keyboard focus via Tooltip & CSS focus-visible expansion', () => {
    const css = readFileSync(
      path.resolve(process.cwd(), 'src/features/views/TestbenchView.css'),
      'utf8',
    );
    expect(css).toMatch(/\.tb-external-file-chip:focus-visible\s+\.tb-external-file-dir/);

    const closeExternalUnsavedPrompt = vi.fn();
    const pathAlpha = 'workspace/projects/ecu/module_alpha/generated/src/CanIf_Cfg.c';
    const pathBeta = 'workspace/projects/ecu/module_beta/generated/src/CanIf_Cfg.c';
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
        externalChanges: [pathAlpha, pathBeta],
      }),
    });
    const view = render(React.createElement(TestbenchView, { controller }));
    const items = within(view.getByTestId('tb-external-unsaved-dialog')).getAllByTestId(
      'tb-external-file-item',
    );
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute('data-tooltip-label')).toBe(pathAlpha);
    expect(items[1].getAttribute('data-tooltip-label')).toBe(pathBeta);
    expect(items[0].tabIndex).toBe(0);
    expect(items[1].tabIndex).toBe(0);

    fireEvent.click(view.getByTestId('tb-external-unsaved-cancel'));
    expect(closeExternalUnsavedPrompt).toHaveBeenCalledTimes(1);
    expect(controller.workspace.dirty).toBe(true);
    view.unmount();
  });

  test('P2-6: useSyncTestbenchStatus stops all polling immediately after running->stopped transition and after project switch', () => {
    vi.useFakeTimers();
    const wsA = mockWorkspace({ path: '/projects/a' });
    const wsB = mockWorkspace({ path: '/projects/b' });
    const refresh = vi.fn(async () => {});
    const { session, state } = createSessionHarness({
      workspace: wsA,
      activeDocument: { kind: 'architecture' },
      testbenchSnapshot: makeSnapshot({ state: 'running', bridgeStatus: null }),
      busy: null,
    });

    const hook = renderHook(({ s }) => useSyncTestbenchStatus(s, refresh), {
      initialProps: { s: session },
    });
    refresh.mockClear();
    vi.advanceTimersByTime(600);
    expect(refresh).toHaveBeenCalledTimes(1);

    // 1. Transition running -> stopped: advancing 5 s produces ZERO polling calls
    session.state = {
      ...state,
      testbenchSnapshot: makeSnapshot({ state: 'stopped', bridgeStatus: null }),
    };
    session.stateRef.current = session.state;
    hook.rerender({ s: session });
    refresh.mockClear();
    vi.advanceTimersByTime(5000);
    expect(refresh).toHaveBeenCalledTimes(0);

    // 2. Running in Project A -> switch to Project B (null/stopped snapshot): ZERO polling calls
    session.state = {
      ...state,
      workspace: wsA,
      testbenchSnapshot: makeSnapshot({ state: 'running', bridgeStatus: null }),
    };
    session.stateRef.current = session.state;
    hook.rerender({ s: session });
    refresh.mockClear();
    vi.advanceTimersByTime(600);
    expect(refresh).toHaveBeenCalledTimes(1);

    session.state = {
      ...state,
      workspace: wsB,
      testbenchSnapshot: null,
    };
    session.stateRef.current = session.state;
    hook.rerender({ s: session });
    refresh.mockClear();
    vi.advanceTimersByTime(5000);
    expect(refresh).toHaveBeenCalledTimes(0);
    hook.unmount();
  });
});

describe('PR #1291 R3 final closure gates (P1-1..P1-3 & P2-1..P2-3)', () => {
  test('R3 P1-1: late KeepInMemoryEdits reload_external_sources response cannot revert confirmed abnormal exit or wipe exit diagnostics before status refresh resolves', async () => {
    const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
    const runningG3 = makeSnapshot({
      state: 'running',
      freshness: 'stale',
      staleReason: 'external_changes',
      externalChanges: ['application/EchoApplication.c'],
      sessionId: 'sess-g3',
      sessionGeneration: 3,
      unexpectedExit: null,
    });
    const staleRunningOutcomeSnap = makeSnapshot({
      state: 'running',
      freshness: 'stale',
      staleReason: 'unsaved_changes',
      externalChanges: [],
      sessionId: 'sess-g3',
      sessionGeneration: undefined,
      unexpectedExit: undefined,
    });

    let resolveReload;
    let resolveAuthoritativeStatus;
    let statusCalls = 0;
    const call = vi.fn(async (cmd) => {
      if (cmd === 'reload_external_sources') {
        return await new Promise((resolve) => {
          resolveReload = resolve;
        });
      }
      if (cmd === 'testbench_status') {
        statusCalls += 1;
        return await new Promise((resolve) => {
          resolveAuthoritativeStatus = resolve;
        });
      }
      throw new Error(`unexpected command ${cmd}`);
    });

    const { session, state } = createSessionHarness({
      workspace: mockWorkspace({ name: 'DemoEcu', dirty: true }),
      projection: mockProjection({ projectPath: '/projects/demo-ecu' }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      testbenchSnapshot: runningG3,
      testbenchError: null,
    });
    session.call = call;
    session.testbenchBackendGeneration.current = 3;
    const run = async (_spec, work, done) => {
      const res = await work();
      done?.(res);
    };
    const actions = createTestbenchActions(session, { run });

    // 1. User triggers KeepInMemoryEdits while ECU is running (returns plain snapshot without generation).
    actions.keepInMemoryEditsAndSyncExternalSources();
    await vi.waitFor(() => expect(typeof resolveReload).toBe('function'));

    // 2. Process exits abnormally BEFORE reload_external_sources resolves.
    actions.handleSessionExitedEvent({
      generation: 4,
      sessionId: 'sess-g3',
      error: exitError,
    });
    expect(state.testbenchSnapshot.state).toBe('stopped');
    expect(state.testbenchSnapshot.unexpectedExit?.error).toEqual(exitError);
    expect(state.testbenchError).toEqual(exitError);
    const statusCallsBeforeReloadResolve = statusCalls;

    // 3. Delayed reload_external_sources response arrives carrying stale `running` snapshot.
    const syncedWorkspace = mockWorkspace({ name: 'DemoEcu', dirty: true });
    const syncedProjection = mockProjection({ projectPath: '/projects/demo-ecu' });
    resolveReload({
      workspace: syncedWorkspace,
      projection: syncedProjection,
      snapshot: staleRunningOutcomeSnap,
      reloadedFiles: ['application/EchoApplication.c'],
      keptUnsavedEdits: true,
    });
    await vi.waitFor(() => expect(state.workspace).toBe(syncedWorkspace));

    // BEFORE authoritative testbench_status even resolves:
    // - Exit state, exit diagnostics, and red rail MUST remain completely intact!
    expect(state.testbenchSnapshot.state).toBe('stopped');
    expect(state.testbenchSnapshot.sessionGeneration).toBe(4);
    expect(state.testbenchSnapshot.unexpectedExit?.error).toEqual(exitError);
    expect(state.testbenchError).toEqual(exitError);
    expect(computeTestbenchRailStatus(state)).toEqual({
      state: 'error',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuError',
    });
    // - Workspace sync, cleared externalChanges, staleReason, and user notice MUST all be committed!
    expect(state.projection).toBe(syncedProjection);
    expect(state.testbenchSnapshot.externalChanges).toEqual([]);
    expect(state.testbenchSnapshot.staleReason).toBe('unsaved_changes');
    expect(state.notice?.text).toEqual(message('editor.testbench.externalKeptNotice'));
    // - Authoritative status refresh was queued for reconciliation.
    await vi.waitFor(() => expect(statusCalls).toBeGreaterThan(statusCallsBeforeReloadResolve));

    // Clean up deferred status promise.
    resolveAuthoritativeStatus?.(
      makeSnapshot({
        state: 'stopped',
        freshness: 'stale',
        staleReason: 'unsaved_changes',
        externalChanges: [],
        sessionId: 'sess-g3',
        sessionGeneration: 4,
        unexpectedExit: { generation: 4, sessionId: 'sess-g3', error: exitError },
      }),
    );
  });

  test.each(['zh-CN', 'en'])(
    'R3 P1-2 & P2-1 (%s): full TestbenchView keeps CAN selector, fault panel, and LIN drops honest across empty, retained STARTED, and retained BUS_OFF stopped/exited states',
    (language) => {
      previewLanguage(language);
      localStorage.setItem('autra.testbench.runtime.expanded.v1', 'true');
      localStorage.setItem('autra.testbench.can.expanded.v1', 'true');
      const notRunningText = language === 'zh-CN' ? '未运行' : 'Not running';
      const lastSnapshotText = language === 'zh-CN' ? '上次快照' : 'Last snapshot';
      const rxFrame = {
        id: '/CanIf/RxPdu',
        name: 'IngressRxFrame',
        framePath: '/Frames/IngressRxFrame',
        canIfPdu: '/CanIf/RxPdu',
        channelId: 0,
        channelName: 'CAN0',
        direction: 'rx',
        canId: 0x320,
        extended: false,
        fd: false,
        acceptsFd: false,
        dlc: 4,
        pduLength: 4,
        frameOffset: 0,
        unusedByte: 0,
        periodMs: 10,
        timeoutMs: 100,
        firstTimeoutMs: 100,
        gatewayTargetChannel: null,
        gatewayTargetCanId: null,
        signals: [],
      };
      const catalogWithRx = { ...makeCatalog(), frames: [rxFrame] };

      // Case 1: Never started (empty channelModes, runtimeObservation === null)
      const idleView = render(
        React.createElement(TestbenchView, {
          controller: mockController({
            workspace: mockWorkspace({ dirty: false }),
            capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
            projection: mockProjection(),
            testbenchSnapshot: makeSnapshot({
              state: 'stopped',
              channelModes: {},
              catalog: catalogWithRx,
              runtimeObservation: null,
              linDroppedEvents: 0,
            }),
          }),
        }),
      );
      const idleModeSelect = idleView.getByLabelText('CAN0 mode');
      expect(idleModeSelect.textContent).toContain(notRunningText);
      expect(idleModeSelect.textContent).not.toContain('STARTED');
      expect(idleView.queryByTestId('tb-channel-modes-snapshot-tag')).toBeNull();

      // Expand fault injection panel
      fireEvent.click(idleView.getByTestId('tb-fault-toggle'));
      const idleFaultBadge = idleView.getByTestId('tb-fault-active-badge');
      expect(idleFaultBadge.textContent).toBe(notRunningText);
      expect(idleFaultBadge.className).not.toContain('is-err');
      const idleFaultCh = idleView.getByTestId('tb-fault-busoff-CAN0');
      expect(idleFaultCh.textContent).toContain(notRunningText);
      expect(idleFaultCh.textContent).not.toContain('STARTED');
      expect(idleView.getByTestId('tb-fault-busoff-btn-CAN0').disabled).toBe(true);
      // R3 P2-1: LIN drops shows neutral "—" (zero live green)
      const idleLinBadge = idleView.getByTestId('tb-rt-lin-drops-badge');
      expect(idleLinBadge.textContent).toBe('—');
      expect(idleLinBadge.className).not.toContain('is-ok');
      idleView.unmount();

      // Case 2: Stopped retaining STARTED historical observation
      const startedHistView = render(
        React.createElement(TestbenchView, {
          controller: mockController({
            workspace: mockWorkspace({ dirty: false }),
            capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
            projection: mockProjection(),
            testbenchSnapshot: makeSnapshot({
              state: 'stopped',
              channelModes: { 0: 'STARTED' },
              catalog: catalogWithRx,
              linDroppedEvents: 0,
            }),
          }),
        }),
      );
      expect(startedHistView.getByTestId('tb-channel-modes-snapshot-tag').textContent).toBe(
        lastSnapshotText,
      );
      const startedHistSelect = startedHistView.getByLabelText('CAN0 mode');
      expect(startedHistSelect.textContent).toContain(lastSnapshotText);
      expect(startedHistSelect.textContent).toContain('STARTED');

      fireEvent.click(startedHistView.getByTestId('tb-fault-toggle'));
      expect(startedHistView.getByTestId('tb-fault-active-badge').textContent).toBe(
        lastSnapshotText,
      );
      const startedHistFaultCh = startedHistView.getByTestId('tb-fault-busoff-CAN0');
      expect(startedHistFaultCh.getAttribute('data-channel-state')).toBe('snapshot');
      expect(startedHistFaultCh.textContent).toContain('STARTED');
      expect(startedHistView.getByTestId('tb-fault-busoff-btn-CAN0').disabled).toBe(true);
      // R3 P2-1: LIN drops shows Last snapshot header + neutral value without live green
      expect(startedHistView.getByTestId('tb-rt-drops-snapshot-hint').textContent).toBe(
        lastSnapshotText,
      );
      expect(
        startedHistView.getByTestId('tb-rt-live-drops').querySelector('.tb-rt-sublabel')
          .textContent,
      ).toMatch(/^(丢包统计|Drop Counters)$/);
      const histLinBadge = startedHistView.getByTestId('tb-rt-lin-drops-badge');
      expect(histLinBadge.getAttribute('data-channel-state')).toBe('snapshot');
      expect(histLinBadge.textContent).toBe('0');
      expect(histLinBadge.className).not.toContain('is-ok');
      startedHistView.unmount();

      // Case 3: Abnormal exit retaining BUS_OFF + mutedRxFrames observation
      const exitError = message('backend.testbench.process_exited', { detail: 'exit_code=7' });
      const busOffExitView = render(
        React.createElement(TestbenchView, {
          controller: mockController({
            workspace: mockWorkspace({ dirty: false }),
            capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
            projection: mockProjection(),
            testbenchError: exitError,
            testbenchSnapshot: makeSnapshot({
              state: 'stopped',
              channelModes: { 0: 'BUS_OFF' },
              catalog: catalogWithRx,
              unexpectedExit: { generation: 2, sessionId: 'sess-gen-1', error: exitError },
              runtimeObservation: {
                ...makeSnapshot().runtimeObservation,
                mutedRxFrames: ['/CanIf/RxPdu'],
              },
              linDroppedEvents: 2,
            }),
          }),
        }),
      );
      const busOffSelect = busOffExitView.getByLabelText('CAN0 mode');
      expect(busOffSelect.textContent).toContain(lastSnapshotText);
      expect(busOffSelect.textContent).toContain('BUS_OFF');

      fireEvent.click(busOffExitView.getByTestId('tb-fault-toggle'));
      // Historical BUS_OFF & muted Rx must NOT be counted as currently active faults!
      expect(busOffExitView.queryByTestId('tb-fault-busoff-summary')).toBeNull();
      expect(busOffExitView.queryByTestId('tb-fault-muted-summary')).toBeNull();
      const busOffActiveBadge = busOffExitView.getByTestId('tb-fault-active-badge');
      expect(busOffActiveBadge.textContent).toBe(lastSnapshotText);
      expect(busOffActiveBadge.className).not.toContain('is-err');
      const busOffFaultRow = busOffExitView.getByTestId('tb-fault-busoff-CAN0');
      expect(busOffFaultRow.className).not.toContain('is-active');
      expect(busOffFaultRow.getAttribute('data-channel-state')).toBe('snapshot');
      expect(busOffFaultRow.textContent).toContain('BUS_OFF');
      expect(busOffExitView.getByTestId('tb-fault-busoff-btn-CAN0').disabled).toBe(true);
      expect(busOffExitView.getByTestId('tb-fault-mute-btn-IngressRxFrame').disabled).toBe(true);
      expect(busOffExitView.getByTestId('tb-rt-drops-snapshot-hint').textContent).toBe(
        lastSnapshotText,
      );
      const exitLinBadge = busOffExitView.getByTestId('tb-rt-lin-drops-badge');
      expect(exitLinBadge.textContent).toBe('2');
      expect(exitLinBadge.className).not.toContain('is-ok');
      busOffExitView.unmount();
    },
  );

  test.each(['zh-CN', 'en'])(
    'R3 P1-3 (%s): unknown DTC provenance with non-empty activeDtcs always displays unverified-scope warning without misleading green full-scope zero badges',
    (language) => {
      previewLanguage(language);
      localStorage.setItem('autra.testbench.runtime.expanded.v1', 'true');
      const nonEmptyObs = {
        epochMs: 350,
        tickCount: 350,
        osTasks: [],
        rxTimeouts: [],
        dtcSummary: {
          available: true,
          queriedEpochMs: 350,
          confirmedCount: 0,
          pendingCount: 1,
          totalConfigured: 2,
          activeDtcs: [
            {
              dtc: 0x001234,
              dtcHex: '0x001234',
              statusByte: 0x04,
              eventName: 'DemoFault',
            },
          ],
        },
        mutedRxFrames: [],
      };

      // 1. Full 19 02 FF read -> full scope verified, no unknown-scope warning
      const fullView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: nonEmptyObs,
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: {
            kind: 'full-read',
            maskHex: 'FF',
            epochMs: 350,
            sessionId: 'sess-1',
          },
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      expect(fullView.queryByTestId('tb-rt-dtc-unknown-scope')).toBeNull();
      expect(fullView.getByTestId('tb-rt-dtc-summary').textContent).toContain('0x001234');
      fullView.unmount();

      // 2. Filtered read (19 02 04) -> mask badge shown, zero green .is-ok badge
      const filteredView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: nonEmptyObs,
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: {
            kind: 'filtered-read',
            maskHex: '04',
            epochMs: 350,
            sessionId: 'sess-1',
          },
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      expect(filteredView.getByTestId('tb-rt-dtc-filter-mask-badge').textContent).toContain('0x04');
      expect(filteredView.getByTestId('tb-rt-dtc-summary').querySelector('.is-ok')).toBeNull();
      filteredView.unmount();

      // 3. Unknown provenance: dtcReadContext === null with non-empty activeDtcs
      const nullCtxView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: nonEmptyObs,
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: null,
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      const nullSummary = nullCtxView.getByTestId('tb-rt-dtc-summary');
      const hint = nullCtxView.getByTestId('tb-rt-dtc-unknown-scope');
      expect(hint.classList.contains('tb-rt-scope-hint')).toBe(true);
      expect(hint.textContent).toContain('19 02 FF');
      expect(nullCtxView.getByTestId('tb-rt-dtc-returned-count')).toBeTruthy();
      expect(nullSummary.textContent).toContain('0x001234');
      expect(nullSummary.querySelector('.is-ok')).toBeNull();
      nullCtxView.unmount();

      // 4. Unknown provenance: epoch mismatch (context epoch 200 !== queriedEpochMs 350) with non-empty activeDtcs
      const mismatchView = render(
        React.createElement(TestbenchRuntimePanel, {
          observation: nonEmptyObs,
          diagnostic: makeDiagnosticInfo(),
          isRunning: true,
          catalogAvailable: true,
          dtcReadContext: {
            kind: 'full-read',
            maskHex: 'FF',
            epochMs: 200,
            sessionId: 'sess-1',
          },
          channels: [],
          channelModes: {},
          nmChannels: [],
          canInteract: true,
          onRefreshDtcs: vi.fn(),
        }),
      );
      const mismatchSummary = mismatchView.getByTestId('tb-rt-dtc-summary');
      expect(mismatchView.getByTestId('tb-rt-dtc-unknown-scope')).toBeTruthy();
      expect(mismatchView.getByTestId('tb-rt-dtc-returned-count')).toBeTruthy();
      expect(mismatchSummary.textContent).toContain('0x001234');
      expect(mismatchSummary.querySelector('.is-ok')).toBeNull();
      mismatchView.unmount();
    },
  );

  test('R3 P2-3: Dem DTC Confirm column header keeps single-line nowrap CSS', () => {
    const domainCss = readFileSync(
      path.resolve(process.cwd(), 'src/features/views/DomainViews.css'),
      'utf8',
    );
    expect(domainCss).toMatch(
      /\.diag-dem-table\s+th\.col-dem-conf\s*\{[^}]*white-space:\s*nowrap/s,
    );
  });
});
