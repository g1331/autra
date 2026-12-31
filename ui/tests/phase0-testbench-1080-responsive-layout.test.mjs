// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import { TESTBENCH_DUAL_MIN_WIDTH_PX, TestbenchView } from '../src/features/views/TestbenchView';
import { TESTBENCH_CAN_PANEL_EXPANDED_KEY } from '../src/features/views/testbenchPanelPersistence';
import { previewLanguage, translate } from '../src/i18n';
import { expandFixtureMatrix } from './fixtures/ui-states/registry.mjs';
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
    // Single-column fallback matches TESTBENCH_DUAL_MIN_WIDTH_PX (720px) with exact range syntax.
    expect(TESTBENCH_CSS).toMatch(
      /@container\s+testbench\s*\(\s*width\s*<\s*720px\s*\)\s*\{[\s\S]*?\.tb-split\s*\{[^}]*grid-template-columns:\s*1fr;/,
    );
    // #1319 DTC scope hint anti-truncation rule stays intact.
    expect(TESTBENCH_CSS).toMatch(
      /\.tb-rt-scope-hint\s*\{[^}]*white-space:\s*normal;[^}]*overflow:\s*visible;/s,
    );
    // Signal watch table adapts inside narrow monitor columns and DTC snapshot table resets bare table min-width.
    expect(TESTBENCH_CSS).toMatch(/@container\s+monitor\s*\(\s*max-width:\s*560px\s*\)/);
    expect(TESTBENCH_CSS).toMatch(/\.tb-dtc-snap-table\s*\{[^}]*min-width:\s*0;/s);
    // P1-2: compact dock sticks to top of scrollport; P2-2: scrollable table wrapper exposes focus-visible ring.
    expect(TESTBENCH_CSS).toMatch(/\.tb-compact-dock\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s);
    expect(TESTBENCH_CSS).toMatch(/\.tb-table-wrap:focus-visible\s*\{[^}]*outline:/s);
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

      // 3. Switch to Live Monitor via keyboard-focused summary jump -> Monitor visible, summary unmounted, focus handed off.
      const jumpBtn = within(summaryBar).getByTestId('tb-live-summary-jump');
      jumpBtn.focus();
      fireEvent.click(jumpBtn);
      expect(stage.getAttribute('data-compact-pane')).toBe('monitor');
      expect(stimulusCol.hidden).toBe(true);
      expect(monitorCol.hidden).toBe(false);
      expect(view.queryByTestId('tb-live-summary-bar')).toBeNull();
      expect(document.activeElement).toBe(within(monitorCol).getByTestId('tb-tab-traces'));
      expect(within(dock).getByTestId('tb-compact-tab-monitor').getAttribute('aria-selected')).toBe(
        'true',
      );

      // P2-2: Trace & Signal scrollable wrappers are keyboard-focusable regions with localized accessible names.
      const traceWrap = within(monitorCol).getByTestId('tb-trace-list');
      expect(traceWrap.tabIndex).toBe(0);
      expect(traceWrap.getAttribute('role')).toBe('region');
      expect(traceWrap.getAttribute('aria-label')).toBe(
        translate('editor.testbench.traceTableRegionAria'),
      );
      fireEvent.click(within(monitorCol).getByTestId('tb-tab-signals'));
      const signalWrap = within(monitorCol).getByTestId('tb-signal-table');
      expect(signalWrap.tabIndex).toBe(0);
      expect(signalWrap.getAttribute('role')).toBe('region');
      expect(signalWrap.getAttribute('aria-label')).toBe(
        translate('editor.testbench.signalTableRegionAria'),
      );
      fireEvent.click(within(monitorCol).getByTestId('tb-tab-traces'));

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

    // P1-3: Scrolled off above viewport (top = -600) MUST fail instead of passing top < vh * 0.72.
    doc
      .querySelector('[data-testid="virtual-ecu-testbench"]')
      .setAttribute('data-layout-mode', 'compact');
    summaryEl.getBoundingClientRect = () => ({
      left: 20,
      top: -600,
      right: 620,
      bottom: -564,
      width: 600,
      height: 36,
    });
    const scrolledOffTopFail = auditDomHardAssertions({
      doc,
      win: mockWin,
      checkMonitor: true,
      skipStaticCssomG2: true,
    });
    expect(scrolledOffTopFail.violations.some((v) => v.category === 'testbench-monitor-fold')).toBe(
      true,
    );

    // P1-3: Below scrollport bottom (e.g. bottom drawer shrunk .document-content to 75..400) MUST fail even when top < 72% vh.
    const clippedDoc = document.implementation.createHTMLDocument('tb-scrollport-clip');
    clippedDoc.body.innerHTML = `
      <div class="document-content" style="overflow-y: auto">
        <div data-testid="virtual-ecu-testbench" data-layout-mode="dual">
          <div class="tb-pane"><div class="tb-monitor-head">Monitor</div><div data-testid="tb-trace-list"></div></div>
        </div>
      </div>
    `;
    const scrollEl = clippedDoc.querySelector('.document-content');
    const paneEl = clippedDoc.querySelector('.tb-pane');
    scrollEl.getBoundingClientRect = () => ({
      left: 0,
      top: 75,
      right: 1080,
      bottom: 400,
      width: 1080,
      height: 325,
    });
    paneEl.getBoundingClientRect = () => ({
      left: 420,
      top: 450,
      right: 1040,
      bottom: 700,
      width: 620,
      height: 250,
    });
    const clippedWin = {
      innerWidth: 1080,
      innerHeight: 720,
      getComputedStyle: (el) => ({
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        overflowX: 'visible',
        overflowY: el === scrollEl ? 'auto' : 'visible',
        getPropertyValue: () => '',
      }),
    };
    const clippedBelowFail = auditDomHardAssertions({
      doc: clippedDoc,
      win: clippedWin,
      checkMonitor: true,
      skipStaticCssomG2: true,
    });
    expect(clippedBelowFail.violations.some((v) => v.category === 'testbench-monitor-fold')).toBe(
      true,
    );
  });

  test('P1-1: compact NRC 0x33 Go-to-Unlock switches to visible Stimulus 0x27 panel, scrolls, and focuses control', () => {
    previewLanguage('zh-CN');
    globalThis.ResizeObserver = ControlledResizeObserver;

    const isActuallyVisible = (el) =>
      Boolean(el) && !el.closest('[hidden], [inert], [aria-hidden="true"]');

    const scrollSpy = vi.fn();
    const origScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;

    try {
      const baseSnap = makeRunningSnapshot();
      baseSnap.catalog.diagnostic.securityLevels = [
        {
          level: 1,
          seedSubfunction: 1,
          keySubfunction: 2,
          name: 'Level1_Cal',
          seedSize: 4,
          keySize: 4,
          maxAttempts: 3,
          delayMs: 10000,
          bootDelayMs: 0,
          sessions: [3],
        },
      ];
      baseSnap.catalog.diagnostic.supportedServices.push(0x27, 0x2e);
      const nrc33Reply = {
        epochMs: 1320,
        requestHex: '2E F1 90 01 02',
        responseHex: '7F 2E 33',
        status: 'negative',
        serviceId: 0x2e,
        responseSid: 0x7f,
        nrcCode: 0x33,
        nrcName: 'securityAccessDenied',
        nrcDescriptionZh: '安全访问被拒绝',
        nrcDescriptionEn: 'Security access denied',
        frameCount: 1,
        rcrrpCount: 0,
      };
      const controller = makeTestbenchController({
        testbenchSnapshot: { ...baseSnap, lastUds: nrc33Reply },
        testbenchUdsHistory: [nrc33Reply],
        testbenchFocus: { monitorTab: 'uds' },
      });

      const view = render(React.createElement(TestbenchView, { controller }));
      const stage = view.getByTestId('virtual-ecu-testbench');
      const stimulusCol = stage.querySelector('.tb-col-stimulus');
      const monitorCol = stage.querySelector('.tb-col-monitor');

      // Start on compact monitor pane with UDS console initially on DID tab so switching to Session is proved.
      emitStageWidth(650);
      fireEvent.click(view.getByTestId('tb-compact-tab-stimulus'));
      fireEvent.click(view.getByTestId('tb-uds-tab-did'));
      fireEvent.click(view.getByTestId('tb-compact-tab-monitor'));
      expect(stage.getAttribute('data-compact-pane')).toBe('monitor');
      expect(stimulusCol.hidden).toBe(true);
      expect(monitorCol.hidden).toBe(false);

      const unlockBtn = view.getByTestId('tb-nrc-action-go-unlock');
      expect(isActuallyVisible(unlockBtn)).toBe(true);
      fireEvent.click(unlockBtn);

      expect(stage.getAttribute('data-compact-pane')).toBe('stimulus');
      expect(stimulusCol.hidden).toBe(false);
      expect(monitorCol.hidden).toBe(true);
      const secCard = view.getByTestId('tb-uds-security-card');
      const seedBtn = view.getByTestId('tb-uds-27-seed');
      expect(isActuallyVisible(view.getByTestId('tb-uds-panel-session'))).toBe(true);
      expect(isActuallyVisible(secCard)).toBe(true);
      expect(isActuallyVisible(seedBtn)).toBe(true);
      expect(scrollSpy).toHaveBeenCalled();
      expect(document.activeElement).toBe(seedBtn);
    } finally {
      Element.prototype.scrollIntoView = origScrollIntoView;
    }
  });

  test('P1-1: compact LIN Prefill switches to Stimulus, expands collapsed panel, focuses payload input, and never auto-sends', () => {
    previewLanguage('zh-CN');
    globalThis.ResizeObserver = ControlledResizeObserver;
    // Start with the CAN/LIN Stimulus pane collapsed to verify auto-expansion on LIN prefill.
    localStorage.setItem(TESTBENCH_CAN_PANEL_EXPANDED_KEY, 'false');

    const isActuallyVisible = (el) =>
      Boolean(el) && !el.closest('[hidden], [inert], [aria-hidden="true"]');

    const scrollSpy = vi.fn();
    const origScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;

    try {
      const linChannelKey = 'lin:0:/LinBody/BodyBus';
      const baseSnap = makeRunningSnapshot();
      baseSnap.catalog.linChannels = [
        {
          channelKey: linChannelKey,
          linChannelId: 0,
          commChannelId: 1,
          name: 'BodyBus',
          baudrate: 19200,
          wakeupSupport: true,
          scheduleRequestSupported: true,
          schedules: [{ handle: 1, name: 'NormalTable' }],
          frames: [
            {
              frameId: 0x11,
              name: 'DoorSensorRx',
              direction: 'rx',
              length: 2,
              checksumModel: 'ENHANCED',
              slaveResponseSupported: true,
            },
          ],
        },
      ];
      baseSnap.linChannels = [
        {
          channelKey: linChannelKey,
          linChannelId: 0,
          observed: true,
          linStatus: 'LIN_OPERATIONAL',
          linsmMode: 'LINSM_FULL_COM',
          activeScheduleHandle: 1,
          activeScheduleName: 'NormalTable',
          requestedScheduleHandle: null,
          schedulePending: false,
          hasLastSlot: true,
          lastEntryIndex: 0,
          nextEntryIndex: 1,
          remainingTicks: 10,
          wakeupPending: false,
          stagedResponses: [],
        },
      ];
      baseSnap.traces = [
        {
          id: 3,
          epochMs: 1200,
          channelId: 0,
          channelName: 'BodyBus',
          direction: 'Rx',
          canId: null,
          extended: false,
          fd: false,
          dlc: 2,
          payloadHex: '00 00',
          frameId: null,
          frameName: 'DoorSensorRx',
          kind: 'lin',
          isNm: false,
          summary: 'DoorSensorRx',
          signals: [],
          lin: {
            channelKey: linChannelKey,
            linChannelId: 0,
            frameId: 0x11,
            pid: 0x11,
            receptionStatus: 'RX_OK',
            payloadValid: true,
            hasWireBytes: true,
            checksumModel: 'ENHANCED',
            wireChecksum: 0xee,
            scheduleHandle: 1,
            scheduleName: 'NormalTable',
            entryIndex: 0,
            sequence: 1,
          },
        },
      ];

      const setLinResp = vi.fn();
      const controller = makeTestbenchController({
        testbenchSnapshot: baseSnap,
        testbenchFocus: { monitorTab: 'traces' },
        setVirtualEcuLinSlaveResponse: setLinResp,
      });

      const view = render(React.createElement(TestbenchView, { controller }));
      const stage = view.getByTestId('virtual-ecu-testbench');
      const stimulusCol = stage.querySelector('.tb-col-stimulus');
      const monitorCol = stage.querySelector('.tb-col-monitor');

      emitStageWidth(650);
      expect(stage.getAttribute('data-compact-pane')).toBe('monitor');
      expect(stimulusCol.hidden).toBe(true);
      expect(view.getByTestId('tb-can-toggle').getAttribute('aria-expanded')).toBe('false');

      const prefillBtn = view.getByTestId('tb-lin-prefill-3');
      expect(isActuallyVisible(prefillBtn)).toBe(true);
      fireEvent.click(prefillBtn);

      expect(stage.getAttribute('data-compact-pane')).toBe('stimulus');
      expect(stimulusCol.hidden).toBe(false);
      expect(monitorCol.hidden).toBe(true);
      expect(view.getByTestId('tb-can-toggle').getAttribute('aria-expanded')).toBe('true');

      const linPanel = view.getByTestId('tb-lin-stimulus-panel');
      const payloadInput = view.getByTestId('tb-lin-payload-input');
      expect(isActuallyVisible(linPanel)).toBe(true);
      expect(isActuallyVisible(payloadInput)).toBe(true);
      expect(payloadInput.value).toBe('00 00');
      expect(scrollSpy).toHaveBeenCalled();
      expect(document.activeElement).toBe(payloadInput);
      // Must preserve existing contract: prefill never auto-sends.
      expect(setLinResp).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = origScrollIntoView;
    }
  });

  test.each(['zh-CN', 'en'])(
    'P2-3: structured UDS summary branch triggers when lastUds is newer than latest trace and jumps to UDS tab with focus (%s)',
    (lang) => {
      previewLanguage(lang);
      globalThis.ResizeObserver = ControlledResizeObserver;

      const newerNegUds = {
        epochMs: 1350,
        requestHex: '2E F1 90 01',
        responseHex: '7F 2E 33',
        status: 'negative',
        serviceId: 0x2e,
        responseSid: 0x7f,
        nrcCode: 0x33,
        nrcName: 'securityAccessDenied',
        frameCount: 1,
        rcrrpCount: 0,
      };
      const controller = makeTestbenchController({
        testbenchSnapshot: makeRunningSnapshot({ lastUds: newerNegUds }),
        testbenchUdsHistory: [newerNegUds],
      });
      const view = render(React.createElement(TestbenchView, { controller }));
      emitStageWidth(650);

      const summaryBar = view.getByTestId('tb-live-summary-bar');
      expect(summaryBar.classList.contains('is-negative')).toBe(true);
      expect(summaryBar.textContent).toContain('UDS');
      expect(summaryBar.textContent).toContain('2E F1 90 01');
      expect(summaryBar.textContent).toContain('1350 ms');
      expect(summaryBar.textContent).toContain('7F 2E 33');
      expect(summaryBar.textContent).toContain('NRC 0x33');
      expect(summaryBar.textContent).toContain('securityAccessDenied');

      const jumpBtn = within(summaryBar).getByTestId('tb-live-summary-jump');
      expect(jumpBtn.textContent).toBe(translate('editor.testbench.liveSummaryOpenUds'));

      // Also verify fallback when responseHex is null (NRC-only negative summary).
      const nrcOnlyUds = { ...newerNegUds, epochMs: 1380, responseHex: null };
      view.rerender(
        React.createElement(TestbenchView, {
          controller: makeTestbenchController({
            testbenchSnapshot: makeRunningSnapshot({ lastUds: nrcOnlyUds }),
            testbenchUdsHistory: [nrcOnlyUds],
          }),
        }),
      );
      const fallbackBar = view.getByTestId('tb-live-summary-bar');
      expect(fallbackBar.textContent).toContain('1380 ms');
      expect(fallbackBar.textContent).toContain('NRC 0x33 securityAccessDenied');

      // Keyboard-focus & activate View UDS jump -> switches to monitor + UDS tab + transfers focus.
      const fallbackJump = within(fallbackBar).getByTestId('tb-live-summary-jump');
      fallbackJump.focus();
      fireEvent.click(fallbackJump);
      expect(view.getByTestId('virtual-ecu-testbench').getAttribute('data-compact-pane')).toBe(
        'monitor',
      );
      const udsTabBtn = view.getByTestId('tb-tab-uds');
      expect(udsTabBtn.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(udsTabBtn);
    },
  );

  test('P1-3: responsive Testbench review fixtures expand cleanly to full dark/light × zh-CN/en × 1080/1440 matrix with zero duplicates', () => {
    const scenarios = expandFixtureMatrix({
      filter: 'testbench/narrow-dual-tree,testbench/narrow-compact-summary',
    });
    expect(scenarios).toHaveLength(16);
    const ids = scenarios.map((s) => s.scenarioId);
    expect(new Set(ids).size).toBe(16);
    for (const fixtureId of ['testbench/narrow-dual-tree', 'testbench/narrow-compact-summary']) {
      const subset = scenarios.filter((s) => s.fixture.id === fixtureId);
      expect(subset).toHaveLength(8);
      for (const theme of ['dark', 'light']) {
        for (const language of ['zh-CN', 'en']) {
          for (const width of [1080, 1440]) {
            expect(
              subset.some(
                (s) =>
                  s.baseline.theme === theme &&
                  s.baseline.language === language &&
                  s.baseline.viewport.width === width,
              ),
            ).toBe(true);
          }
        }
      }
    }
  });
});
