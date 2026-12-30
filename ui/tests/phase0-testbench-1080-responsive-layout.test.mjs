// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import { TESTBENCH_DUAL_MIN_WIDTH_PX, TestbenchView } from '../src/features/views/TestbenchView';
import { previewLanguage, translate } from '../src/i18n';
import { auditDomHardAssertions } from './ui-review/assertions.mjs';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

const TESTBENCH_CSS = readFileSync(
  path.resolve(import.meta.dirname, '../src/features/views/TestbenchView.css'),
  'utf8',
);

const resizeObservers = [];

class ControlledResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    resizeObservers.push(this);
  }
  observe(target) {
    this.targets.add(target);
  }
  unobserve(target) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
}

const originalResizeObserver = globalThis.ResizeObserver;

function emitStageWidth(widthPx) {
  act(() => {
    for (const observer of resizeObservers) {
      for (const target of observer.targets) {
        if (target.getAttribute('data-testid') !== 'virtual-ecu-testbench') continue;
        observer.callback([
          {
            target,
            contentRect: { width: widthPx, height: 600 },
            contentBoxSize: [{ inlineSize: widthPx, blockSize: 600 }],
          },
        ]);
      }
    }
  });
}

function makeCatalog() {
  return {
    profile: 'singlecore-ecu-v1',
    protocolVersion: 'HostBatchV3',
    defaultStepMs: 10,
    persistenceEnabled: false,
    channels: [
      {
        controllerId: 0,
        name: 'PowertrainFdChannel',
        physicalChannel: '/Cluster/PowertrainFdChannel',
        fdEnabled: true,
        nominalBitrate: 500000,
        dataBitrate: 2000000,
        brs: true,
      },
    ],
    frames: [
      {
        id: '/CanIf/RxChassis',
        name: 'ChassisTelemetryFdRx',
        framePath: '/Frames/ChassisTelemetryFdRx',
        canIfPdu: '/CanIf/RxChassis',
        channelId: 0,
        channelName: 'PowertrainFdChannel',
        direction: 'rx',
        canId: 0x100,
        extended: false,
        fd: true,
        acceptsFd: true,
        dlc: 8,
        pduLength: 8,
        frameOffset: 0,
        unusedByte: 0,
        periodMs: 10,
        gatewayTargetChannel: null,
        gatewayTargetCanId: null,
        signals: [
          {
            id: '/Com/WheelSpeedFL',
            name: 'VehicleWheelSpeedFL',
            comSignalPath: '/Com/WheelSpeedFL',
            framePath: '/Frames/ChassisTelemetryFdRx',
            startBit: 0,
            bitLength: 16,
            bigEndian: false,
            signed: false,
            nativeType: 'uint16',
            initialValue: 0,
            minValue: 0,
            maxValue: 65535,
          },
        ],
      },
    ],
    diagnostic: {
      channelId: 0,
      channelName: 'PowertrainFdChannel',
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
      dids: [
        {
          did: 0xf190,
          hex: '0xF190',
          name: 'VIN',
          builtIn: false,
          readable: true,
          writable: false,
          byteLength: 17,
          sessions: [1, 3],
          writeSessions: [],
          writeSecurityLevels: [],
          nvmBacked: false,
        },
      ],
      securityLevels: [],
      routines: [],
      dem: null,
      persistenceEnabled: false,
      supportedServices: [0x10, 0x22, 0x3e],
      plannedServices: [],
    },
    networkManagement: null,
    linChannels: [],
    osTasks: [],
    counterTickMs: 1,
  };
}

function makeRunningSnapshot(overrides = {}) {
  return {
    state: 'running',
    freshness: 'fresh',
    staleReason: null,
    externalChanges: [],
    protocolVersion: 'HostBatchV3',
    binaryPath: '/tmp/ecu_host_batch',
    sourceDirectory: '/tmp/src',
    buildDirectory: '/tmp/bld',
    epochMs: 1110,
    activeSession: 0x03,
    s3RemainingMs: 4950,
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
    signals: [
      {
        signalId: '/Com/WheelSpeedFL',
        signalName: 'VehicleWheelSpeedFL',
        frameId: '/CanIf/RxChassis',
        frameName: 'ChassisTelemetryFdRx',
        channelId: 0,
        channelName: 'PowertrainFdChannel',
        direction: 'rx',
        rawValue: 250,
        hexValue: '0x00FA',
        nativeType: 'uint16',
        updatedEpochMs: 1100,
      },
    ],
    traces: [
      {
        id: 1,
        epochMs: 1100,
        channelId: 0,
        channelName: 'PowertrainFdChannel',
        direction: 'Rx',
        canId: 0x7e0,
        extended: false,
        fd: false,
        dlc: 2,
        payloadHex: '10 03',
        frameId: null,
        frameName: null,
        kind: 'uds_request',
        isNm: false,
        summary: 'DiagnosticSessionControl (0x03)',
        signals: [],
      },
      {
        id: 2,
        epochMs: 1110,
        channelId: 0,
        channelName: 'PowertrainFdChannel',
        direction: 'Tx',
        canId: 0x7e8,
        extended: false,
        fd: false,
        dlc: 6,
        payloadHex: '06 50 03 00 32 01 F4',
        frameId: null,
        frameName: null,
        kind: 'uds_positive',
        isNm: false,
        summary: 'Positive Response 0x50 03',
        signals: [],
      },
    ],
    lastUds: {
      epochMs: 1110,
      requestHex: '10 03',
      responseHex: '50 03 00 32 01 F4',
      status: 'positive',
      serviceId: 0x10,
      responseSid: 0x50,
      did: null,
      didHex: null,
      didDataHex: null,
      didDecodedU32: null,
      sessionId: 3,
      p2Ms: 50,
      p2StarMs: 5000,
      routineIdHex: null,
      routineSubfunction: null,
      nrcCode: null,
      nrcName: null,
      frameCount: 1,
      rcrrpCount: 0,
    },
    rawLogTail: ['[1110ms] UDS 10 03 -> 50 03'],
    runtimeObservation: null,
    bridgeStatus: null,
    lastReplaySummary: null,
    ...overrides,
  };
}

function makeTestbenchController(overrides = {}) {
  return mockController({
    native: true,
    workspace: mockWorkspace({ name: 'ResponsiveTestbenchEcu' }),
    projection: mockProjection(),
    capabilities: mockCapabilities({ nativeExecution: true, hasWorkspace: true }),
    testbenchSnapshot: makeRunningSnapshot(),
    testbenchClearedBeforeId: 0,
    testbenchUdsHistory: [],
    testbenchHistoricalUdsHistory: [],
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  resizeObservers.length = 0;
  globalThis.ResizeObserver = originalResizeObserver;
  previewLanguage('system');
  vi.clearAllMocks();
});

describe('Issue #1321 P2: Testbench container-driven responsive CSS invariants', () => {
  test('removes conflicting viewport fold rules and drives split layout purely from named containers', () => {
    expect(TESTBENCH_DUAL_MIN_WIDTH_PX).toBe(720);
    // Conflicting viewport fold and NM viewport rules must be gone.
    expect(TESTBENCH_CSS).not.toMatch(/@media\s*\(\s*max-width:\s*1024px\s*\)/);
    expect(TESTBENCH_CSS).not.toMatch(/@media\s*\(\s*max-width:\s*1240px\s*\)/);
    // Named stage & column containers drive all narrow layout refinements.
    expect(TESTBENCH_CSS).toMatch(
      /\.testbench-stage\s*\{[^}]*container-type:\s*inline-size;[^}]*container-name:\s*testbench;/s,
    );
    expect(TESTBENCH_CSS).toMatch(
      /\.tb-col-stimulus\s*\{[^}]*container:\s*stimulus\s*\/\s*inline-size;/s,
    );
    expect(TESTBENCH_CSS).toMatch(
      /\.tb-col-monitor\s*\{[^}]*container:\s*monitor\s*\/\s*inline-size;/s,
    );
    // Single-column fallback matches TESTBENCH_DUAL_MIN_WIDTH_PX (720px).
    expect(TESTBENCH_CSS).toMatch(
      /@container\s+testbench\s*\(\s*max-width:\s*719\.99px\s*\)\s*\{[\s\S]*?\.tb-split\s*\{[^}]*grid-template-columns:\s*1fr;/,
    );
    // #1319 DTC scope hint anti-truncation rule stays intact.
    expect(TESTBENCH_CSS).toMatch(
      /\.tb-rt-scope-hint\s*\{[^}]*white-space:\s*normal;[^}]*overflow:\s*visible;/s,
    );
    // Signal watch table adapts inside narrow monitor columns and DTC snapshot table resets bare table min-width.
    expect(TESTBENCH_CSS).toMatch(/@container\s+monitor\s*\(\s*max-width:\s*560px\s*\)/);
    expect(TESTBENCH_CSS).toMatch(/\.tb-dtc-snap-table\s*\{[^}]*min-width:\s*0;/s);
    // Redline: zero 3px left border or 3px left inset accent stripes.
    expect(TESTBENCH_CSS).not.toMatch(/border-left\s*:\s*[2-9]px/i);
    expect(TESTBENCH_CSS).not.toMatch(/inset\s+[2-9]px\s+0/i);
  });
});

describe('Issue #1321 P2: Testbench dual-column and compact master-detail transitions', () => {
  test.each(['zh-CN', 'en'])(
    'keeps dual-column at >= 720px, switches to compact master-detail with live reply summary below 720px, and restores cleanly (%s)',
    (lang) => {
      previewLanguage(lang);
      globalThis.ResizeObserver = ControlledResizeObserver;

      const controller = makeTestbenchController();
      const view = render(React.createElement(TestbenchView, { controller }));
      const stage = view.getByTestId('virtual-ecu-testbench');
      const stimulusCol = stage.querySelector('.tb-col-stimulus');
      const monitorCol = stage.querySelector('.tb-col-monitor');

      // 1. At 750px (1080x720 + default left tree) and exact 720px threshold -> dual-column side-by-side.
      for (const wideWidth of [970, 750, 720]) {
        emitStageWidth(wideWidth);
        expect(stage.getAttribute('data-layout-mode')).toBe('dual');
        expect(stage.getAttribute('data-compact-pane')).toBeNull();
        expect(view.queryByTestId('tb-compact-dock')).toBeNull();
        expect(stimulusCol.hidden).toBe(false);
        expect(monitorCol.hidden).toBe(false);
        expect(view.getByTestId('tb-send-can-btn')).toBeTruthy();
        expect(view.getByTestId('tb-trace-list')).toBeTruthy();
      }

      // Edit a signal input so we can verify zero draft loss across compact transitions and round-trips.
      const signalInput = view.getByLabelText(
        translate('editor.testbench.signalRawInputAria', { signal: 'VehicleWheelSpeedFL' }),
      );
      fireEvent.change(signalInput, { target: { value: '1234' } });
      expect(signalInput.value).toBe('1234');

      // 2. Just below threshold (719px) -> compact master-detail with live latest-reply summary bar.
      emitStageWidth(719);
      expect(stage.getAttribute('data-layout-mode')).toBe('compact');
      expect(stage.getAttribute('data-compact-pane')).toBe('stimulus');
      expect(stimulusCol.hidden).toBe(false);
      expect(monitorCol.hidden).toBe(true);

      const dock = view.getByTestId('tb-compact-dock');
      expect(
        within(dock).getByTestId('tb-compact-tab-stimulus').getAttribute('aria-selected'),
      ).toBe('true');
      expect(within(dock).getByTestId('tb-compact-tab-monitor').getAttribute('aria-selected')).toBe(
        'false',
      );
      expect(within(dock).getByTestId('tb-compact-trace-count').textContent).toBe('2');

      const summaryBar = within(dock).getByTestId('tb-live-summary-bar');
      expect(summaryBar.classList.contains('is-positive')).toBe(true);
      expect(summaryBar.textContent).toContain('0x7E8');
      expect(summaryBar.textContent).toContain('1110 ms');
      expect(summaryBar.textContent).toContain('Positive Response 0x50 03');
      // Zero native <select> inside compact dock or stage.
      expect(stage.querySelectorAll('select').length).toBe(0);

      // 3. Switch to Live Monitor via summary jump button -> Monitor becomes visible, Stimulus hides.
      fireEvent.click(within(summaryBar).getByTestId('tb-live-summary-jump'));
      expect(stage.getAttribute('data-compact-pane')).toBe('monitor');
      expect(stimulusCol.hidden).toBe(true);
      expect(monitorCol.hidden).toBe(false);
      expect(view.queryByTestId('tb-live-summary-bar')).toBeNull();
      expect(within(dock).getByTestId('tb-compact-tab-monitor').getAttribute('aria-selected')).toBe(
        'true',
      );

      // Apply a restrictive filter (GW) while on Monitor, then switch back to Stimulus and jump again:
      // jump must reset filter to ALL so the latest trace is immediately visible.
      fireEvent.click(within(monitorCol).getByText(translate('editor.testbench.filterGateway')));
      expect(within(monitorCol).getByTestId('tb-empty-filtered')).toBeTruthy();

      fireEvent.click(within(dock).getByTestId('tb-compact-tab-stimulus'));
      expect(stage.getAttribute('data-compact-pane')).toBe('stimulus');
      expect(stimulusCol.hidden).toBe(false);
      expect(signalInput.value).toBe('1234');

      fireEvent.click(view.getByTestId('tb-live-summary-jump'));
      expect(stage.getAttribute('data-compact-pane')).toBe('monitor');
      expect(within(monitorCol).queryByTestId('tb-empty-filtered')).toBeNull();
      expect(
        within(monitorCol).getByTestId('tb-trace-list').querySelectorAll('tbody tr').length,
      ).toBe(2);

      // 4. Round-trip resize back to wide (650 -> 1159) -> restores dual-column cleanly with drafts intact.
      emitStageWidth(650);
      expect(stage.getAttribute('data-layout-mode')).toBe('compact');
      emitStageWidth(1159);
      expect(stage.getAttribute('data-layout-mode')).toBe('dual');
      expect(stage.getAttribute('data-compact-pane')).toBeNull();
      expect(view.queryByTestId('tb-compact-dock')).toBeNull();
      expect(stimulusCol.hidden).toBe(false);
      expect(monitorCol.hidden).toBe(false);
      expect(signalInput.value).toBe('1234');
    },
  );

  test('updates live summary bar tone/payload immediately on negative UDS reply and supports empty trace state', () => {
    previewLanguage('zh-CN');
    globalThis.ResizeObserver = ControlledResizeObserver;

    const emptyCtrl = makeTestbenchController({
      testbenchSnapshot: makeRunningSnapshot({ traces: [], lastUds: null }),
    });
    const view = render(React.createElement(TestbenchView, { controller: emptyCtrl }));
    emitStageWidth(650);

    const summaryBar = view.getByTestId('tb-live-summary-bar');
    expect(summaryBar.textContent).toContain(translate('editor.testbench.liveSummaryEmpty'));
    expect(view.queryByTestId('tb-compact-trace-count')).toBeNull();

    // Update controller with a negative UDS response trace (NRC 0x33) -> summary updates immediately.
    const negCtrl = makeTestbenchController({
      testbenchSnapshot: makeRunningSnapshot({
        traces: [
          {
            id: 9,
            epochMs: 1250,
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Tx',
            canId: 0x7e8,
            extended: false,
            fd: false,
            dlc: 3,
            payloadHex: '7F 2E 33',
            frameId: null,
            frameName: null,
            kind: 'uds_negative',
            isNm: false,
            summary: 'NRC 0x33 securityAccessDenied',
            signals: [],
          },
        ],
        lastUds: {
          epochMs: 1250,
          requestHex: '2E F1 90 01',
          responseHex: '7F 2E 33',
          status: 'negative',
          serviceId: 0x2e,
          responseSid: 0x7f,
          nrcCode: 0x33,
          nrcName: 'securityAccessDenied',
          frameCount: 1,
          rcrrpCount: 0,
        },
      }),
    });
    view.rerender(React.createElement(TestbenchView, { controller: negCtrl }));

    const updatedBar = view.getByTestId('tb-live-summary-bar');
    expect(updatedBar.classList.contains('is-negative')).toBe(true);
    expect(updatedBar.textContent).toContain('7F 2E 33');
    expect(updatedBar.textContent).toContain('NRC 0x33');
    expect(view.getByTestId('tb-compact-trace-count').textContent).toBe('1');
  });

  test('routes testbenchFocus monitorTab/udsTab to the right compact pane', () => {
    previewLanguage('en');
    globalThis.ResizeObserver = ControlledResizeObserver;

    const baseCtrl = makeTestbenchController({
      testbenchFocus: { monitorTab: 'uds' },
    });
    const view = render(React.createElement(TestbenchView, { controller: baseCtrl }));
    emitStageWidth(640);
    expect(view.getByTestId('virtual-ecu-testbench').getAttribute('data-compact-pane')).toBe(
      'monitor',
    );

    view.rerender(
      React.createElement(TestbenchView, {
        controller: makeTestbenchController({
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF190' },
        }),
      }),
    );
    expect(view.getByTestId('virtual-ecu-testbench').getAttribute('data-compact-pane')).toBe(
      'stimulus',
    );
  });

  test('DOM hard assertion #4 keeps dual-column monitor strict while verifying compact live summary above fold', () => {
    const doc = document.implementation.createHTMLDocument('tb-fold-check');
    doc.body.innerHTML = `
      <div data-testid="virtual-ecu-testbench" data-layout-mode="compact" data-compact-pane="stimulus">
        <div data-testid="tb-live-summary-bar">Latest reply</div>
        <div class="tb-pane" hidden><div class="tb-monitor-head">Monitor</div></div>
      </div>
    `;
    const summaryEl = doc.querySelector('[data-testid="tb-live-summary-bar"]');
    summaryEl.getBoundingClientRect = () => ({
      left: 20,
      top: 180,
      right: 620,
      bottom: 216,
      width: 600,
      height: 36,
    });
    const mockWin = {
      innerWidth: 1080,
      innerHeight: 720,
      getComputedStyle: (el) => ({
        display: el.hasAttribute('hidden') ? 'none' : 'flex',
        visibility: 'visible',
        opacity: '1',
        overflowX: 'visible',
        overflowY: 'visible',
        getPropertyValue: () => '',
      }),
    };

    const compactPass = auditDomHardAssertions({
      doc,
      win: mockWin,
      checkMonitor: true,
      skipStaticCssomG2: true,
    });
    expect(compactPass.violations.filter((v) => v.category === 'testbench-monitor-fold')).toEqual(
      [],
    );
    expect(compactPass.testbenchMonitorTop).toBe(180);

    // If stage claims dual mode while monitor is hidden, hard assertion MUST still fail.
    doc
      .querySelector('[data-testid="virtual-ecu-testbench"]')
      .setAttribute('data-layout-mode', 'dual');
    const dualFail = auditDomHardAssertions({
      doc,
      win: mockWin,
      checkMonitor: true,
      skipStaticCssomG2: true,
    });
    expect(dualFail.violations.some((v) => v.category === 'testbench-monitor-fold')).toBe(true);
  });
});
