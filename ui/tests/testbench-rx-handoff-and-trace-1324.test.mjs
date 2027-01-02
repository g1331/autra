// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import { CommunicationView } from '../src/features/views/CommunicationView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import {
  createViewNavigationMemoryStore,
  ViewNavigationMemoryProvider,
} from '../src/app/viewNavigationMemory';
import {
  formatHistoricalTraceSignal,
  resolveTestbenchHandoff,
  resolveTestbenchProjectIdentity,
  resolveUniqueCatalogRxTarget,
  resolveUniqueCommDefinitionJump,
} from '../src/features/views/model/testbenchHandoff';
import { previewLanguage, translate } from '../src/i18n';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';
import {
  makeCan1SpeedHandoff,
  makeDualChannelCatalog,
  makeDualChannelCommProjection,
  makeRunningDualSnapshot,
} from './support/testbench-fixtures.mjs';

let resizeObserverCallbacks = [];
class MockResizeObserver {
  constructor(cb) {
    this.cb = cb;
    resizeObserverCallbacks.push(cb);
  }
  observe() {}
  disconnect() {
    resizeObserverCallbacks = resizeObserverCallbacks.filter((item) => item !== this.cb);
  }
}

beforeEach(() => {
  globalThis.ResizeObserver = MockResizeObserver;
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  resizeObserverCallbacks = [];
  vi.clearAllMocks();
  previewLanguage('system');
});

function makeRxSpeedTrace(id, epochMs, rawValue, hexValue, extraSignals = [], overrides = {}) {
  return {
    id,
    epochMs,
    channelId: 1,
    channelName: 'CAN1',
    direction: 'Rx',
    canId: 0x100,
    extended: false,
    fd: false,
    dlc: 8,
    payloadHex: '58 02 00 00 00 00 00 00',
    frameId: '/Config/CanIf/Rx_CAN1_Chassis',
    frameName: 'ChassisRx',
    kind: 'can',
    summary: `Rx ChassisRx: VehicleSpeed=${rawValue}`,
    signals: [
      ...extraSignals,
      {
        signalId: '/Config/Com/Sig_CAN1_VehicleSpeed',
        signalName: 'VehicleSpeed',
        frameId: '/Config/CanIf/Rx_CAN1_Chassis',
        frameName: 'ChassisRx',
        channelId: 1,
        channelName: 'CAN1',
        direction: 'rx',
        signalKind: 'integer',
        rawValue,
        hexValue,
        nativeType: 'uint16',
        updatedEpochMs: epochMs,
      },
    ],
    ...overrides,
  };
}

describe('Issue #1324 Slice 5 · Communication Rx signal handoff entry', () => {
  test('renders Test in virtual ECU beside View port assembly only for unambiguous Rx signal and dispatches full unique payload without side effects', () => {
    const focusTestbench = vi.fn();
    const requestSave = vi.fn();
    const buildTestbenchEcu = vi.fn();
    const startVirtualEcu = vi.fn();
    const sendVirtualEcuCan = vi.fn();

    const controller = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu', dirty: false }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      commFocus: {
        channel: 'CAN1',
        frameId: 'obj-can1-rx',
        signalId: 'obj-can1-sig-speed',
        subTab: 'matrix',
      },
      focusTestbench,
      requestSave,
      buildTestbenchEcu,
      startVirtualEcu,
      sendVirtualEcuCan,
    });

    const view = render(React.createElement(CommunicationView, { controller }));
    const rxBtn = view.getByTestId('comm-rx-test-in-virtual-ecu');
    expect(rxBtn.textContent).toContain('在虚拟 ECU 中测试');
    expect(view.getByTestId('comm-rx-view-port-assembly')).toBeTruthy();

    fireEvent.click(rxBtn);

    expect(focusTestbench).toHaveBeenCalledTimes(1);
    const arg = focusTestbench.mock.calls[0][0];
    expect(arg.monitorTab).toBe('traces');
    expect(arg.canSignal).toMatchObject({
      projectKey: 'project:/workspace/proj-a/ecu.autra',
      projectPath: '/workspace/proj-a/ecu.autra',
      workspaceEpoch: 'epoch-proj-a',
      channelId: 'CAN1',
      channelName: 'CAN1',
      canIfPdu: '/Config/CanIf/Rx_CAN1_Chassis',
      frameObjectId: 'obj-can1-rx',
      comSignalPath: '/Config/Com/Sig_CAN1_VehicleSpeed',
      signalObjectId: 'obj-can1-sig-speed',
      frameName: 'ChassisRx',
      signalName: 'VehicleSpeed',
      direction: 'RX',
      canId: 0x100,
      extended: false,
      fd: false,
      dlc: 8,
    });
    expect(requestSave).not.toHaveBeenCalled();
    expect(buildTestbenchEcu).not.toHaveBeenCalled();
    expect(startVirtualEcu).not.toHaveBeenCalled();
    expect(sendVirtualEcuCan).not.toHaveBeenCalled();

    const txController = mockController({
      ...controller,
      commFocus: {
        channel: 'CAN1',
        frameId: 'obj-can1-tx',
        signalId: 'obj-can1-sig-tx-echo',
        subTab: 'matrix',
      },
    });
    view.rerender(React.createElement(CommunicationView, { controller: txController }));
    expect(view.queryByTestId('comm-rx-test-in-virtual-ecu')).toBeNull();
  });

  test('suppresses Test in virtual ECU while dbcPostCreateHandoff is ambiguous-rx', () => {
    const controller = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeDualChannelCommProjection(),
      dbcPostCreateHandoff: {
        kind: 'ambiguous-rx',
        selected: {
          channelName: 'CAN1',
          channelSourceId: 'ch:1',
          messageName: 'ChassisRx',
          messageSourceId: 'msg:1',
          canId: 0x100,
          extended: false,
          signalName: 'VehicleSpeed',
          signalSourceId: 'sig:1',
          startBit: 0,
          bitLength: 16,
        },
        candidates: [],
      },
    });

    const view = render(React.createElement(CommunicationView, { controller }));
    expect(view.queryByTestId('comm-rx-test-in-virtual-ecu')).toBeNull();
  });
});

describe('S5-01 & S5-02 · Preselection stop-and-hold guard (zero fallback to rxFrames[0])', () => {
  test('S5-01a: same-name Project B mismatch blocks preselection without falling back to rxFrames[0]', () => {
    const openMemberProjectPath = vi.fn();
    const sendVirtualEcuCan = vi.fn();
    const controller = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu', dirty: false }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        nativeExecution: true,
        projectPaths: { projectRoot: '/workspace/proj-b' },
      }),
      projection: makeDualChannelCommProjection({
        projectPath: '/workspace/proj-b/ecu.autra',
        workspaceEpoch: 'epoch-proj-b',
      }),
      testbenchFocus: { requestId: 1, monitorTab: 'traces', canSignal: makeCan1SpeedHandoff() },
      testbenchSnapshot: makeRunningDualSnapshot(),
      openMemberProjectPath,
      sendVirtualEcuCan,
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    const guard = view.getByTestId('tb-handoff-guard');
    expect(guard.getAttribute('data-handoff-block-reason')).toBe('project-mismatch');
    expect(guard.textContent).toContain('工程不一致');
    expect(view.queryByTestId('tb-send-can-btn')).toBeNull();
    expect(view.queryByTestId('tb-signal-row-VehicleSpeed')).toBeNull();

    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(openMemberProjectPath).toHaveBeenCalledWith('/workspace/proj-a/ecu.autra');
    expect(sendVirtualEcuCan).not.toHaveBeenCalled();
  });

  test('S5-01b: unapplied drafts and unsaved changes block preselection and auto-resolve after save without auto-start/send', () => {
    const focusCommunication = vi.fn();
    const requestSave = vi.fn();
    const buildTestbenchEcu = vi.fn();
    const startVirtualEcu = vi.fn();
    const sendVirtualEcuCan = vi.fn();

    const unappliedCtrl = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu', dirty: false }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        nativeExecution: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      unapplied: true,
      testbenchFocus: { requestId: 2, monitorTab: 'traces', canSignal: makeCan1SpeedHandoff() },
      testbenchSnapshot: makeRunningDualSnapshot(),
      focusCommunication,
      requestSave,
      buildTestbenchEcu,
      startVirtualEcu,
      sendVirtualEcuCan,
    });
    const view = render(React.createElement(TestbenchView, { controller: unappliedCtrl }));
    expect(view.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
      'unapplied-changes',
    );
    expect(view.getByTestId('tb-handoff-guard').textContent).toContain('有修改尚未应用');
    expect(view.queryByTestId('tb-send-can-btn')).toBeNull();
    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(focusCommunication).toHaveBeenCalledWith(makeCan1SpeedHandoff().returnCommFocus);

    const unsavedCtrl = mockController({
      ...unappliedCtrl,
      unapplied: false,
      workspace: mockWorkspace({ name: 'SameNameEcu', dirty: true }),
      testbenchFocus: null,
    });
    view.rerender(React.createElement(TestbenchView, { controller: unsavedCtrl }));
    expect(view.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
      'unsaved-project',
    );
    expect(view.getByTestId('tb-handoff-guard').textContent).toContain('请先保存工程');
    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(requestSave).toHaveBeenCalledTimes(1);

    const cleanCtrl = mockController({
      ...unsavedCtrl,
      workspace: mockWorkspace({ name: 'SameNameEcu', dirty: false }),
      testbenchSnapshot: makeRunningDualSnapshot({ state: 'stopped' }),
    });
    view.rerender(React.createElement(TestbenchView, { controller: cleanCtrl }));
    expect(view.queryByTestId('tb-handoff-guard')).toBeNull();
    const readyStrip = view.getByTestId('tb-handoff-ready-strip');
    expect(readyStrip.textContent).toContain('CAN1');
    expect(readyStrip.textContent).toContain('VehicleSpeed');
    expect(view.getByTestId('tb-signal-row-VehicleSpeed').getAttribute('data-signal-id')).toBe(
      '/Config/Com/Sig_CAN1_VehicleSpeed',
    );
    expect(buildTestbenchEcu).not.toHaveBeenCalled();
    expect(startVirtualEcu).not.toHaveBeenCalled();
    expect(sendVirtualEcuCan).not.toHaveBeenCalled();
  });

  test('S5-02: external changes, uninitialized app, not built, stale build, and unresolved target block with exact recovery actions', () => {
    const inspectExternalSourceChanges = vi.fn();
    const previewApplicationInitialization = vi.fn();
    const buildTestbenchEcu = vi.fn();
    const focusCommunication = vi.fn();
    const startVirtualEcu = vi.fn();
    const sendVirtualEcuCan = vi.fn();

    const baseProps = {
      workspace: mockWorkspace({ name: 'SameNameEcu', dirty: false }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        nativeExecution: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      inspectExternalSourceChanges,
      previewApplicationInitialization,
      buildTestbenchEcu,
      focusCommunication,
      startVirtualEcu,
      sendVirtualEcuCan,
    };

    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseProps,
          testbenchFocus: {
            requestId: 10,
            monitorTab: 'traces',
            canSignal: makeCan1SpeedHandoff(),
          },
          testbenchSnapshot: makeRunningDualSnapshot({
            freshness: 'stale',
            staleReason: 'external_changes',
            externalChanges: ['config/CanIf.arxml'],
          }),
        }),
      }),
    );
    expect(view.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
      'external-changes',
    );
    expect(view.getByTestId('tb-handoff-guard').textContent).toContain('磁盘文件已更改');
    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(inspectExternalSourceChanges).toHaveBeenCalledTimes(1);

    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseProps,
          workspace: mockWorkspace({
            name: 'SameNameEcu',
            dirty: false,
            applicationInitialized: false,
          }),
          testbenchFocus: null,
          testbenchSnapshot: makeRunningDualSnapshot({
            state: 'stopped',
            freshness: 'not_built',
            binaryPath: null,
          }),
        }),
      }),
    );
    expect(view.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
      'app-not-initialized',
    );
    expect(view.getByTestId('tb-handoff-guard').textContent).toContain('应用尚未初始化');
    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(previewApplicationInitialization).toHaveBeenCalledTimes(1);

    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseProps,
          testbenchFocus: null,
          testbenchSnapshot: makeRunningDualSnapshot({
            state: 'stopped',
            freshness: 'not_built',
            staleReason: 'not_built',
            binaryPath: null,
            catalog: null,
          }),
        }),
      }),
    );
    expect(view.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
      'not-built',
    );
    expect(view.getByTestId('tb-handoff-guard').textContent).toContain('尚未构建');
    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(buildTestbenchEcu).toHaveBeenCalledTimes(1);

    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseProps,
          testbenchFocus: null,
          testbenchSnapshot: makeRunningDualSnapshot({
            state: 'stopped',
            freshness: 'stale',
            staleReason: 'config_changed',
          }),
        }),
      }),
    );
    expect(view.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
      'build-stale',
    );
    expect(view.getByTestId('tb-handoff-guard').textContent).toContain('构建已过期');
    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(buildTestbenchEcu).toHaveBeenCalledTimes(2);

    const missingCan1Catalog = makeDualChannelCatalog();
    missingCan1Catalog.frames = missingCan1Catalog.frames.filter(
      (f) => f.id !== '/Config/CanIf/Rx_CAN1_Chassis',
    );
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseProps,
          testbenchFocus: null,
          testbenchSnapshot: makeRunningDualSnapshot({ catalog: missingCan1Catalog }),
        }),
      }),
    );
    expect(view.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
      'target-unresolved',
    );
    expect(view.getByTestId('tb-handoff-guard').textContent).toContain('无法唯一定位信号');
    expect(view.queryByTestId('tb-send-can-btn')).toBeNull();
    fireEvent.click(view.getByTestId('tb-handoff-primary-action'));
    expect(focusCommunication).toHaveBeenCalledWith(makeCan1SpeedHandoff().returnCommFocus);

    const scrollSpy = vi.fn();
    const origScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;
    try {
      view.rerender(
        React.createElement(TestbenchView, {
          controller: mockController({
            ...baseProps,
            testbenchFocus: null,
            testbenchBuildGeneration: 2,
            testbenchSnapshot: makeRunningDualSnapshot(),
          }),
        }),
      );
      const sigRow = view.getByTestId('tb-signal-row-VehicleSpeed');
      expect(sigRow.getAttribute('data-signal-id')).toBe('/Config/Com/Sig_CAN1_VehicleSpeed');
      expect(sigRow.getAttribute('data-handoff-target')).toBe('true');
      const numInput = sigRow.querySelector('input[type="number"]');
      expect(numInput.value).toBe('0');
      expect(document.activeElement).toBe(numInput);
      expect(scrollSpy).toHaveBeenCalled();

      fireEvent.change(numInput, { target: { value: '600' } });
      fireEvent.click(view.getByTestId('tb-send-can-btn'));
      expect(sendVirtualEcuCan).toHaveBeenCalledWith(
        expect.objectContaining({
          channelId: 1,
          canId: 0x100,
          frameId: '/Config/CanIf/Rx_CAN1_Chassis',
          signalValues: expect.objectContaining({
            '/Config/Com/Sig_CAN1_VehicleSpeed': 600,
          }),
        }),
      );
      expect(startVirtualEcu).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = origScroll;
    }
  });
});

describe('S5-03 · Historical trace inline signal decode single source of truth & signal kinds', () => {
  test('S5-03: 3 historical frames of same CAN ID retain 30, 60, 90 km/h independently of latest snapshot.signals cache', () => {
    const driveModeSig = {
      signalId: '/Config/Com/Sig_CAN1_DriveMode',
      signalName: 'DriveMode',
      frameId: '/Config/CanIf/Rx_CAN1_Chassis',
      frameName: 'ChassisRx',
      channelId: 1,
      channelName: 'CAN1',
      direction: 'rx',
      signalKind: 'integer',
      rawValue: 1,
      hexValue: '0x01',
      nativeType: 'uint8',
      updatedEpochMs: 10,
    };
    const traces = [
      makeRxSpeedTrace(1, 10, 300, '0x012C', [driveModeSig]),
      makeRxSpeedTrace(2, 20, 600, '0x0258'),
      makeRxSpeedTrace(3, 30, 900, '0x0384'),
    ];

    const controller = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu', dirty: false }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        nativeExecution: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      testbenchFocus: { requestId: 5, monitorTab: 'traces', canSignal: makeCan1SpeedHandoff() },
      testbenchSnapshot: makeRunningDualSnapshot({ traces }),
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    fireEvent.click(view.getByTestId('tb-trace-expand-1'));
    fireEvent.click(view.getByTestId('tb-trace-expand-2'));
    fireEvent.click(view.getByTestId('tb-trace-expand-3'));

    const row1Speed = view.getByTestId('tb-trace-decode-sig-1-VehicleSpeed');
    expect(row1Speed.textContent).toContain('30 km/h');
    expect(row1Speed.textContent).toContain('300');
    expect(row1Speed.textContent).toContain('0x012C');
    expect(row1Speed.textContent).not.toContain('90 km/h');

    const row1Items = view
      .getByTestId('tb-trace-decode-list-1')
      .querySelectorAll('.tb-trace-decode-item');
    expect(row1Items[0].getAttribute('data-signal-id')).toBe('/Config/Com/Sig_CAN1_VehicleSpeed');
    expect(row1Items[1].getAttribute('data-signal-id')).toBe('/Config/Com/Sig_CAN1_DriveMode');
    expect(view.getByTestId('tb-trace-decode-raw-only-1-DriveMode').textContent).toContain(
      '仅原始值',
    );

    expect(view.getByTestId('tb-trace-decode-sig-2-VehicleSpeed').textContent).toContain('60 km/h');
    expect(view.getByTestId('tb-trace-decode-sig-2-VehicleSpeed').textContent).toContain('0x0258');
    expect(view.getByTestId('tb-trace-decode-sig-3-VehicleSpeed').textContent).toContain('90 km/h');
    expect(view.getByTestId('tb-trace-decode-sig-3-VehicleSpeed').textContent).toContain('0x0384');
  });

  test('formats enum valueDescriptions preserving raw value, boolean, float32, uint8_n, and marks >6 signals scrollable', () => {
    const baseSig = {
      frameId: '/CanIf/Rx',
      frameName: 'Rx',
      channelId: 0,
      channelName: 'CAN0',
      direction: 'rx',
      updatedEpochMs: 10,
    };
    const enumFmt = formatHistoricalTraceSignal(
      {
        ...baseSig,
        signalId: '/Com/Gear',
        signalName: 'GearPos',
        signalKind: 'integer',
        rawValue: 2,
        hexValue: '0x02',
        nativeType: 'uint8',
      },
      {
        metadata: {
          valueDescriptions: [
            { value: 0, description: 'Park' },
            { value: 2, description: 'Drive' },
          ],
        },
        rawUnitLabel: 'raw',
      },
    );
    expect(enumFmt.primaryValue).toBe('Drive (2)');
    expect(enumFmt.rawValueText).toContain('2 raw');
    expect(enumFmt.isRawOnly).toBe(false);

    expect(
      formatHistoricalTraceSignal(
        {
          ...baseSig,
          signalId: '/Com/Flag',
          signalName: 'BrakeActive',
          signalKind: 'boolean',
          rawValue: 1,
          boolValue: true,
          hexValue: '0x01',
          nativeType: 'boolean',
        },
        { rawUnitLabel: 'raw' },
      ).primaryValue,
    ).toBe('TRUE');

    const floatFmt = formatHistoricalTraceSignal(
      {
        ...baseSig,
        signalId: '/Com/Temp',
        signalName: 'CoolantTemp',
        signalKind: 'float32',
        rawValue: 0x41480000,
        floatValue: 12.5,
        displayValue: '12.5',
        hexValue: '0x41480000',
        nativeType: 'float32',
      },
      { rawUnitLabel: 'raw' },
    );
    expect(floatFmt.primaryValue).toBe('12.5');
    expect(floatFmt.rawValueText).toContain('0x41480000');

    const bytesFmt = formatHistoricalTraceSignal(
      {
        ...baseSig,
        signalId: '/Com/Vin',
        signalName: 'VinChunk',
        signalKind: 'uint8_n',
        rawValue: 0,
        bytesHex: '41 55 54 52',
        hexValue: '41 55 54 52',
        nativeType: 'uint8_n',
      },
      { rawUnitLabel: 'raw' },
    );
    expect(bytesFmt.primaryValue).toBe('41 55 54 52');
    expect(bytesFmt.rawValueText).toContain('4 B');

    const sevenSignals = Array.from({ length: 7 }, (_, idx) => ({
      signalId: `/Com/S${idx}`,
      signalName: `Sig_${idx}`,
      frameId: '/Config/CanIf/Rx_CAN1_Chassis',
      frameName: 'ChassisRx',
      channelId: 1,
      channelName: 'CAN1',
      direction: 'rx',
      signalKind: 'integer',
      rawValue: idx + 1,
      hexValue: `0x0${idx + 1}`,
      nativeType: 'uint8',
      updatedEpochMs: 50,
    }));
    const controller = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeDualChannelCommProjection(),
      testbenchSnapshot: makeRunningDualSnapshot({
        traces: [makeRxSpeedTrace(77, 50, 0, '0x00', [], { signals: sevenSignals })],
      }),
    });
    const view = render(React.createElement(TestbenchView, { controller }));
    fireEvent.click(view.getByTestId('tb-trace-expand-77'));
    expect(view.getByTestId('tb-trace-decode-list-77').getAttribute('data-scrollable')).toBe(
      'true',
    );
  });
});

describe('S5-04 & S5-05 · Honest observation boundary & dual-channel zero-mistarget Go to definition', () => {
  test.each([
    ['zh-CN', '发送数据解析', '总线已收到'],
    ['en', 'Submitted payload', 'Received on bus'],
  ])(
    'S5-04 (%s): rejected trace with decodable signals shows rejection reason and Submitted payload, NEVER Received on bus',
    (lang, expectedHeading, forbiddenBusClaim) => {
      previewLanguage(lang);
      const rejectTrace = makeRxSpeedTrace(11, 40, 600, '0x0258', [], {
        kind: 'reject',
        summary: 'Channel CAN1 is STOPPED',
      });
      const controller = mockController({
        workspace: mockWorkspace({ name: 'SameNameEcu' }),
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection: makeDualChannelCommProjection(),
        testbenchSnapshot: makeRunningDualSnapshot({
          channelModes: { 0: 'STARTED', 1: 'STOPPED' },
          traces: [rejectTrace],
        }),
      });

      const view = render(React.createElement(TestbenchView, { controller }));
      fireEvent.click(view.getByTestId('tb-trace-expand-11'));
      const decodeRow = view.getByTestId('tb-trace-decode-row-11');
      expect(decodeRow.getAttribute('data-observation-kind')).toBe('reject');
      expect(view.getByTestId('tb-trace-reject-badge-11')).toBeTruthy();
      expect(view.getByTestId('tb-trace-reject-reason-11').textContent).toContain(
        'Channel CAN1 is STOPPED',
      );
      expect(view.getByTestId('tb-trace-decode-heading-11').textContent).toBe(expectedHeading);
      expect(decodeRow.textContent).toContain('60 km/h');
      expect(decodeRow.textContent).not.toContain(forbiddenBusClaim);
    },
  );

  test('S5-05: accepted Rx trace adjacent to periodic Tx shows honest bus-only notice, dual-channel Go to definition hits CAN1, and ambiguity stops locally', () => {
    const setCommFocus = vi.fn();
    const openDocument = vi.fn();
    const txSig = {
      signalId: '/Config/Com/Sig_CAN1_Heartbeat',
      signalName: 'Heartbeat',
      frameId: '/Config/CanIf/Tx_CAN1_Chassis',
      frameName: 'ChassisTx',
      channelId: 1,
      channelName: 'CAN1',
      direction: 'tx',
      signalKind: 'integer',
      rawValue: 1,
      hexValue: '0x01',
      nativeType: 'uint8',
      updatedEpochMs: 110,
    };
    const traces = [
      makeRxSpeedTrace(21, 100, 600, '0x0258'),
      {
        id: 22,
        epochMs: 110,
        channelId: 1,
        channelName: 'CAN1',
        direction: 'Tx',
        canId: 0x200,
        extended: false,
        fd: false,
        dlc: 8,
        payloadHex: '01 00 00 00 00 00 00 00',
        frameId: '/Config/CanIf/Tx_CAN1_Chassis',
        frameName: 'ChassisTx',
        kind: 'can',
        summary: 'Tx ChassisTx: Heartbeat=1',
        signals: [txSig],
      },
      {
        id: 23,
        epochMs: 115,
        channelId: 1,
        channelName: 'CAN1',
        direction: 'Tx',
        canId: 0x200,
        extended: false,
        fd: false,
        dlc: 8,
        payloadHex: '02 00 00 00 00 00 00 00',
        frameId: '/Config/CanIf/Tx_CAN1_Chassis',
        frameName: 'ChassisTx',
        kind: 'gateway',
        summary: 'PduR gateway Tx: ChassisTx',
        signals: [{ ...txSig, rawValue: 2, hexValue: '0x02', updatedEpochMs: 115 }],
      },
      {
        id: 24,
        epochMs: 120,
        channelId: null,
        channelName: '',
        direction: 'Rx',
        canId: 0x100,
        extended: false,
        fd: false,
        dlc: 8,
        payloadHex: '2C 01 00 00 00 00 00 00',
        frameId: null,
        frameName: 'ChassisRx',
        kind: 'can',
        summary: 'Ambiguous trace without channel or canonical IDs',
        signals: [
          {
            signalId: '',
            signalName: 'VehicleSpeed',
            frameId: '',
            frameName: 'ChassisRx',
            channelId: -1,
            channelName: '',
            direction: 'rx',
            signalKind: 'integer',
            rawValue: 300,
            hexValue: '0x012C',
            nativeType: 'uint16',
            updatedEpochMs: 120,
          },
        ],
      },
    ];

    const controller = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      testbenchSnapshot: makeRunningDualSnapshot({ traces }),
      setCommFocus,
      openDocument,
    });

    const view = render(React.createElement(TestbenchView, { controller }));

    fireEvent.click(view.getByTestId('tb-trace-expand-21'));
    expect(view.getByTestId('tb-trace-evidence-21').textContent).toBe(
      '总线已收到 · 尚无应用侧读取记录',
    );
    expect(view.getByTestId('tb-trace-decode-row-21').textContent).not.toMatch(
      /Runnable 已读取|Runnable read observed|SWC 已消费|因果输出/,
    );

    fireEvent.click(view.getByTestId('tb-trace-expand-22'));
    expect(view.getByTestId('tb-trace-evidence-22').textContent).toBe('总线已发出');
    fireEvent.click(view.getByTestId('tb-trace-expand-23'));
    expect(view.getByTestId('tb-trace-evidence-23').textContent).toBe('网关转发输出');

    fireEvent.click(view.getByTestId('tb-trace-sig-goto-21-VehicleSpeed'));
    expect(setCommFocus).toHaveBeenCalledWith({
      channel: 'CAN1',
      frameId: 'obj-can1-rx',
      signalId: 'obj-can1-sig-speed',
    });
    expect(openDocument).toHaveBeenCalledWith({ kind: 'communication' });

    setCommFocus.mockClear();
    openDocument.mockClear();
    const row21 = view.container.querySelector('tr[data-trace-id="21"]');
    fireEvent.click(
      within(row21).getByRole('button', { name: translate('editor.testbench.jumpBitGrid') }),
    );
    expect(setCommFocus).toHaveBeenCalledWith({
      channel: 'CAN1',
      frameId: 'obj-can1-rx',
      signalId: 'obj-can1-sig-speed',
    });

    setCommFocus.mockClear();
    openDocument.mockClear();
    fireEvent.click(view.getByTestId('tb-trace-expand-24'));
    fireEvent.click(view.getByTestId('tb-trace-sig-goto-24-VehicleSpeed'));
    expect(setCommFocus).not.toHaveBeenCalled();
    expect(openDocument).not.toHaveBeenCalled();
    expect(view.getByTestId('tb-trace-jump-error-24').textContent).toContain('无法唯一定位定义');
  });

  test('pure guard rejects ambiguity and cross-project drift for both forward handoff and backward definition jump', () => {
    const dupFrames = [
      ...makeDualChannelCatalog().frames.filter((f) => f.id === '/Config/CanIf/Rx_CAN1_Chassis'),
      ...makeDualChannelCatalog().frames.filter((f) => f.id === '/Config/CanIf/Rx_CAN1_Chassis'),
    ];
    expect(
      resolveUniqueCatalogRxTarget(
        makeCan1SpeedHandoff(),
        dupFrames,
        makeDualChannelCatalog().channels,
      ),
    ).toEqual({ ok: false, detail: 'ambiguous-frame', candidateCount: 2 });

    const projA = resolveTestbenchProjectIdentity({
      projection: makeDualChannelCommProjection(),
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
    });
    const projB = resolveTestbenchProjectIdentity({
      projection: makeDualChannelCommProjection({
        projectPath: '/workspace/proj-b/ecu.autra',
        workspaceEpoch: 'epoch-proj-b',
      }),
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
    });
    expect(
      resolveTestbenchHandoff({
        handoff: makeCan1SpeedHandoff(),
        currentProject: projB,
        hasUnappliedDrafts: false,
        needsSave: false,
        hasExternalChanges: false,
        appNotInitialized: false,
        snapshot: makeRunningDualSnapshot(),
        canInteract: true,
      }),
    ).toEqual({ status: 'blocked', reason: 'project-mismatch' });

    expect(
      resolveUniqueCommDefinitionJump({
        comm: { channels: [], frames: [] },
        objectPathById: new Map(),
        currentProject: projA,
        expectedProject: projB,
        target: { signalId: '/Config/Com/Sig_CAN1_VehicleSpeed', channelName: 'CAN1' },
      }),
    ).toEqual({ ok: false, reason: 'project-mismatch', candidateCount: 0 });
  });
});

describe('S5-06 · Expand isolation, non-bubbling controls, round-trip persistence, and <720px compact trace jump', () => {
  test('S5-06a: expand does not bubble to Pin/time cursor, survives filter toggle, and clears on Clear/rebuild/session reset/eviction', () => {
    const clearTestbenchTraces = vi.fn();
    const trace1 = makeRxSpeedTrace(1, 10, 300, '0x012C');
    const trace2 = {
      id: 2,
      epochMs: 20,
      channelId: 1,
      channelName: 'CAN1',
      direction: 'Tx',
      canId: 0x7e8,
      extended: false,
      fd: false,
      dlc: 3,
      payloadHex: '02 50 03',
      frameId: null,
      frameName: null,
      kind: 'uds_positive',
      summary: 'UDS Positive',
      signals: [],
    };
    const baseCtrl = {
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      testbenchBuildGeneration: 1,
      testbenchSnapshot: makeRunningDualSnapshot({ sessionId: 'sess-1', traces: [trace1, trace2] }),
      clearTestbenchTraces,
    };

    const view = render(
      React.createElement(TestbenchView, { controller: mockController(baseCtrl) }),
    );
    const expandBtn = view.getByTestId('tb-trace-expand-1');
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(expandBtn);
    expect(expandBtn.getAttribute('aria-expanded')).toBe('true');
    expect(view.getByTestId('tb-trace-decode-row-1')).toBeTruthy();

    const row1 = view.container.querySelector('tr[data-trace-id="1"]');
    expect(row1.hasAttribute('data-reference')).toBe(false);
    expect(view.container.querySelector('.tb-follow')?.textContent).toContain(
      translate('editor.testbench.following'),
    );

    fireEvent.click(row1.querySelector('.tb-pin'));
    expect(row1.getAttribute('data-reference')).toBe('true');
    expect(view.getByTestId('tb-trace-decode-row-1')).toBeTruthy();

    const filterButtons = Array.from(view.container.querySelectorAll('.tb-trace-toolbar .seg-btn'));
    fireEvent.click(filterButtons.find((b) => b.textContent.trim() === 'UDS'));
    expect(view.queryByTestId('tb-trace-decode-row-1')).toBeNull();
    fireEvent.click(
      filterButtons.find((b) => b.textContent.trim() === translate('editor.testbench.filterAll')),
    );
    expect(view.getByTestId('tb-trace-decode-row-1')).toBeTruthy();

    // Sliding window eviction removes trace #1; recycled id:1 does NOT resurrect expanded
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseCtrl,
          testbenchSnapshot: makeRunningDualSnapshot({ sessionId: 'sess-1', traces: [trace2] }),
        }),
      }),
    );
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseCtrl,
          testbenchSnapshot: makeRunningDualSnapshot({
            sessionId: 'sess-1',
            traces: [{ ...trace1, epochMs: 999 }, trace2],
          }),
        }),
      }),
    );
    expect(view.queryByTestId('tb-trace-decode-row-1')).toBeNull();

    // Rebuild wipes expanded state
    fireEvent.click(view.getByTestId('tb-trace-expand-1'));
    expect(view.getByTestId('tb-trace-decode-row-1')).toBeTruthy();
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseCtrl,
          testbenchBuildGeneration: 2,
          testbenchSnapshot: makeRunningDualSnapshot({
            sessionId: 'sess-1',
            traces: [trace1, trace2],
          }),
        }),
      }),
    );
    expect(view.queryByTestId('tb-trace-decode-row-1')).toBeNull();

    // Session reset wipes expanded state
    fireEvent.click(view.getByTestId('tb-trace-expand-1'));
    expect(view.getByTestId('tb-trace-decode-row-1')).toBeTruthy();
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseCtrl,
          testbenchBuildGeneration: 2,
          testbenchSnapshot: makeRunningDualSnapshot({
            sessionId: 'sess-2',
            traces: [trace1, trace2],
          }),
        }),
      }),
    );
    expect(view.queryByTestId('tb-trace-decode-row-1')).toBeNull();

    // Clear traces wipes expanded state
    fireEvent.click(view.getByTestId('tb-trace-expand-1'));
    expect(view.getByTestId('tb-trace-decode-row-1')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: translate('editor.testbench.clearTraces') }));
    expect(clearTestbenchTraces).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId('tb-trace-decode-row-1')).toBeNull();
  });

  test('S5-06b: round-trip unmount/remount preserves expanded row, Pin, filter, and scrollTop for the same capture, and wipes after rebuild', () => {
    const store = createViewNavigationMemoryStore();
    const projectKey = 'project:/workspace/proj-a/ecu.autra';
    const trace1 = makeRxSpeedTrace(31, 10, 300, '0x012C');
    const ctrl1 = mockController({
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      testbenchBuildGeneration: 1,
      testbenchSnapshot: makeRunningDualSnapshot({ sessionId: 'sess-rt', traces: [trace1] }),
    });

    const first = render(
      React.createElement(
        ViewNavigationMemoryProvider,
        { projectKey, store },
        React.createElement(TestbenchView, { controller: ctrl1 }),
      ),
    );
    fireEvent.click(first.getByTestId('tb-trace-expand-31'));
    fireEvent.click(first.container.querySelector('tr[data-trace-id="31"] .tb-pin'));
    fireEvent.click(
      Array.from(first.container.querySelectorAll('.tb-trace-toolbar .seg-btn')).find(
        (b) => b.textContent.trim() === 'CAN1',
      ),
    );
    const wrap = first.getByTestId('tb-trace-list');
    wrap.scrollTop = 140;
    fireEvent.scroll(wrap);
    first.unmount();

    const second = render(
      React.createElement(
        ViewNavigationMemoryProvider,
        { projectKey, store },
        React.createElement(TestbenchView, { controller: ctrl1 }),
      ),
    );
    expect(second.getByTestId('tb-trace-decode-row-31')).toBeTruthy();
    expect(
      second.container.querySelector('tr[data-trace-id="31"]').getAttribute('data-reference'),
    ).toBe('true');
    expect(
      Array.from(second.container.querySelectorAll('.tb-trace-toolbar .seg-btn'))
        .find((b) => b.textContent.trim() === 'CAN1')
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(second.getByTestId('tb-trace-list').scrollTop).toBe(140);
    second.unmount();

    const third = render(
      React.createElement(
        ViewNavigationMemoryProvider,
        { projectKey, store },
        React.createElement(TestbenchView, {
          controller: mockController({ ...ctrl1, testbenchBuildGeneration: 2 }),
        }),
      ),
    );
    expect(third.queryByTestId('tb-trace-decode-row-31')).toBeNull();
  });

  test('S5-06c: compact (<720px) Rx handoff lands in Stimulus and offers View this trace after send, switching to Monitor and highlighting the trace', () => {
    const sendVirtualEcuCan = vi.fn();
    const baseCtrl = {
      workspace: mockWorkspace({ name: 'SameNameEcu' }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        nativeExecution: true,
        projectPaths: { projectRoot: '/workspace/proj-a' },
      }),
      projection: makeDualChannelCommProjection(),
      testbenchFocus: { requestId: 9, monitorTab: 'traces', canSignal: makeCan1SpeedHandoff() },
      testbenchSnapshot: makeRunningDualSnapshot({ traces: [] }),
      sendVirtualEcuCan,
    };

    const view = render(
      React.createElement(TestbenchView, { controller: mockController(baseCtrl) }),
    );
    act(() => {
      for (const cb of resizeObserverCallbacks) {
        cb([{ contentRect: { width: 640 }, contentBoxSize: [{ inlineSize: 640 }] }]);
      }
    });

    const stage = view.getByTestId('virtual-ecu-testbench');
    expect(stage.getAttribute('data-layout-mode')).toBe('compact');
    expect(stage.getAttribute('data-compact-pane')).toBe('stimulus');

    fireEvent.click(view.getByTestId('tb-send-can-btn'));
    expect(sendVirtualEcuCan).toHaveBeenCalledTimes(1);

    const sentTrace = makeRxSpeedTrace(51, 130, 600, '0x0258');
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseCtrl,
          testbenchFocus: null,
          testbenchSnapshot: makeRunningDualSnapshot({ traces: [sentTrace] }),
        }),
      }),
    );

    const viewTraceBtn = view.getByTestId('tb-view-sent-trace-btn');
    expect(viewTraceBtn.textContent).toContain('查看本次 Trace');
    fireEvent.click(viewTraceBtn);

    expect(stage.getAttribute('data-compact-pane')).toBe('monitor');
    const row51 = view.container.querySelector('tr[data-trace-id="51"]');
    expect(row51.getAttribute('data-handoff-flash')).toBe('true');
  });
});
