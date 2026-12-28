// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import { TestbenchView, computeEncodedPayload } from '../src/features/views/TestbenchView';
import { GitDiffViewer } from '../src/features/delivery/GitDiffViewer';
import {
  formatPhysicalNumber,
  formatPhysicalValue,
  formatRawWithPhysical,
  formatSliderValueText,
  getSafeIntegerBounds,
  getSignalSliderConfig,
  parseSafeIntegerInput,
  resolveSignalScaling,
} from '../src/features/views/testbenchSignals';
import { createTestbenchActions } from '../src/features/delivery/testbenchActions';
import { createOperationRunner } from '../src/app/operationRunner';
import { initialDeliveryState } from '../src/features/delivery/state';
import { message, previewLanguage, translate } from '../src/i18n';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  previewLanguage('system');
});

function chassisCatalog() {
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
    frames: [
      {
        id: '/CanIf/VehicleSpeedRx',
        name: 'VehicleSpeed',
        framePath: '/Frames/VehicleSpeed',
        canIfPdu: '/CanIf/VehicleSpeedRx',
        channelId: 0,
        channelName: 'CAN0',
        direction: 'rx',
        canId: 0x100,
        extended: false,
        fd: false,
        acceptsFd: false,
        dlc: 8,
        pduLength: 8,
        frameOffset: 0,
        unusedByte: 0,
        periodMs: 20,
        timeoutMs: 60,
        firstTimeoutMs: 60,
        gatewayTargetChannel: null,
        gatewayTargetCanId: null,
        signals: [
          {
            id: '/Com/YawRateSignal',
            name: 'YawRateSignal',
            comSignalPath: '/Com/YawRateSignal',
            framePath: '/Frames/VehicleSpeed',
            startBit: 0,
            bitLength: 16,
            bigEndian: false,
            signed: true,
            nativeType: 'sint16',
            signalKind: 'integer',
            signalGroup: null,
            initialValue: 0,
            initialFloat: null,
            initialBytesHex: null,
            minValue: -32768,
            maxValue: 32767,
            scaleFactor: 0.01,
            scaleOffset: 0,
            unit: 'deg/s',
          },
          {
            id: '/Com/SpeedKph',
            name: 'SpeedKph',
            comSignalPath: '/Com/SpeedKph',
            framePath: '/Frames/VehicleSpeed',
            startBit: 16,
            bitLength: 16,
            bigEndian: false,
            signed: false,
            nativeType: 'uint16',
            signalKind: 'integer',
            signalGroup: null,
            initialValue: 500,
            initialFloat: null,
            initialBytesHex: null,
            minValue: 0,
            maxValue: 65535,
            scaleFactor: 0.1,
            scaleOffset: 0,
            unit: 'km/h',
          },
          {
            id: '/Com/Odometer48',
            name: 'Odometer48',
            comSignalPath: '/Com/Odometer48',
            framePath: '/Frames/VehicleSpeed',
            startBit: 32,
            bitLength: 48,
            bigEndian: false,
            signed: false,
            nativeType: 'uint64',
            signalKind: 'integer',
            signalGroup: null,
            initialValue: 1000,
            initialFloat: null,
            initialBytesHex: null,
            minValue: 0,
            maxValue: 281474976710655,
            scaleFactor: 0.001,
            scaleOffset: 0,
            unit: 'km',
          },
        ],
      },
    ],
    diagnostic: null,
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
    binaryPath: '/work/build/ecu_host_batch',
    sourceDirectory: '/work/source',
    buildDirectory: '/work/build',
    epochMs: 20,
    activeSession: 1,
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
    catalog: chassisCatalog(),
    channelModes: { 0: 'STARTED' },
    nmChannels: [],
    linChannels: [],
    linDroppedEvents: 0,
    sessionId: 'sess-1',
    signals: [
      {
        signalId: '/Com/YawRateSignal',
        signalName: 'YawRateSignal',
        frameId: '/CanIf/VehicleSpeedRx',
        frameName: 'VehicleSpeed',
        channelId: 0,
        channelName: 'CAN0',
        direction: 'rx',
        signalKind: 'integer',
        signalGroup: null,
        rawValue: 0,
        floatValue: null,
        bytesHex: null,
        boolValue: null,
        displayValue: '0',
        hexValue: '0x0000',
        nativeType: 'sint16',
        updatedEpochMs: 20,
      },
      {
        signalId: '/Com/SpeedKph',
        signalName: 'SpeedKph',
        frameId: '/CanIf/VehicleSpeedRx',
        frameName: 'VehicleSpeed',
        channelId: 0,
        channelName: 'CAN0',
        direction: 'rx',
        signalKind: 'integer',
        signalGroup: null,
        rawValue: 500,
        floatValue: null,
        bytesHex: null,
        boolValue: null,
        displayValue: '500',
        hexValue: '0x01F4',
        nativeType: 'uint16',
        updatedEpochMs: 20,
      },
    ],
    traces: [],
    lastUds: null,
    rawLogTail: [],
    runtimeObservation: null,
    bridgeStatus: null,
    lastReplaySummary: null,
    ...overrides,
  };
}

describe('Testbench full-range signal sliders & physical value display (#1134)', () => {
  test('getSignalSliderConfig enables full-range slider for 1..32-bit signals and disables for >32-bit wide signals', () => {
    expect(getSignalSliderConfig({ bitLength: 16, minValue: -32768, maxValue: 32767 })).toEqual({
      supported: true,
      min: -32768,
      max: 32767,
      step: 1,
    });

    expect(getSignalSliderConfig({ bitLength: 16, minValue: 0, maxValue: 65535 })).toEqual({
      supported: true,
      min: 0,
      max: 65535,
      step: 1,
    });

    expect(getSignalSliderConfig({ bitLength: 32, minValue: 0, maxValue: 4294967295 })).toEqual({
      supported: true,
      min: 0,
      max: 4294967295,
      step: 1,
    });

    expect(
      getSignalSliderConfig({ bitLength: 48, minValue: 0, maxValue: 281474976710655 }),
    ).toEqual({ supported: false, reason: 'wide' });
  });

  test('scaling helpers format raw + physical values cleanly without IEEE-754 noise', () => {
    const speedScale = resolveSignalScaling({ scaleFactor: 0.1, scaleOffset: 0, unit: 'km/h' });
    expect(formatPhysicalValue(500, speedScale)).toBe('50 km/h');
    expect(formatRawWithPhysical(500, speedScale)).toBe('500 raw → 50 km/h');
    expect(formatPhysicalValue(3, speedScale)).toBe('0.3 km/h');

    const yawScale = resolveSignalScaling({ scaleFactor: 0.01, scaleOffset: 0, unit: 'deg/s' });
    expect(formatPhysicalValue(-32768, yawScale)).toBe('-327.68 deg/s');
    expect(formatPhysicalValue(0, yawScale)).toBe('0 deg/s');
    expect(formatPhysicalValue(32767, yawScale)).toBe('327.67 deg/s');

    // Trivial unitless identity scaling returns null
    expect(resolveSignalScaling({ scaleFactor: 1, scaleOffset: 0, unit: '' })).toBeNull();

    // Preserves 12 significant digits while eliminating IEEE-754 noise
    expect(formatPhysicalNumber(0.1 + 0.2)).toBe('0.3');
    expect(formatPhysicalNumber(123456789.123)).toBe('123456789.123');
    expect(formatSliderValueText(500, 'raw', speedScale)).toBe('500 raw (50 km/h)');
    expect(formatSliderValueText(500, 'raw', null)).toBe('500 raw');
  });

  test('safe-integer parser rejects >53-bit values instead of silently rounding via JS Number', () => {
    const bounds64 = getSafeIntegerBounds({
      bitLength: 64,
      minValue: 0,
      maxValue: 18446744073709552000,
    });
    expect(bounds64).toEqual({
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
      clippedToSafeInteger: true,
    });

    expect(parseSafeIntegerInput('9007199254740991', bounds64.min, bounds64.max)).toEqual({
      ok: true,
      value: 9007199254740991,
    });
    expect(parseSafeIntegerInput('9007199254740993', bounds64.min, bounds64.max)).toEqual({
      ok: false,
      reason: 'unsafe_integer',
      minSafe: Number.MIN_SAFE_INTEGER,
      maxSafe: Number.MAX_SAFE_INTEGER,
    });
    expect(
      parseSafeIntegerInput('-9007199254740993', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    ).toEqual({
      ok: false,
      reason: 'unsafe_integer',
      minSafe: Number.MIN_SAFE_INTEGER,
      maxSafe: Number.MAX_SAFE_INTEGER,
    });
    expect(parseSafeIntegerInput(9007199254740992, bounds64.min, bounds64.max)).toEqual({
      ok: false,
      reason: 'unsafe_integer',
      minSafe: Number.MIN_SAFE_INTEGER,
      maxSafe: Number.MAX_SAFE_INTEGER,
    });
  });

  test.each(['zh-CN', 'en'])(
    '%s: accessible raw/physical semantics on sliders, numeric inputs, unscaled signals, wide signals, and >53-bit precision guard',
    (language) => {
      previewLanguage(language);
      const sendVirtualEcuCan = vi.fn();
      const baseCatalog = chassisCatalog();
      baseCatalog.frames[0].signals.push(
        {
          id: '/Com/RawCounter',
          name: 'RawCounter',
          comSignalPath: '/Com/RawCounter',
          framePath: '/Frames/VehicleSpeed',
          startBit: 0,
          bitLength: 8,
          bigEndian: false,
          signed: false,
          nativeType: 'uint8',
          signalKind: 'integer',
          signalGroup: null,
          initialValue: 42,
          initialFloat: null,
          initialBytesHex: null,
          minValue: 0,
          maxValue: 255,
          scaleFactor: null,
          scaleOffset: null,
          unit: null,
        },
        {
          id: '/Com/Timestamp64',
          name: 'Timestamp64',
          comSignalPath: '/Com/Timestamp64',
          framePath: '/Frames/VehicleSpeed',
          startBit: 0,
          bitLength: 64,
          bigEndian: false,
          signed: false,
          nativeType: 'uint64',
          signalKind: 'integer',
          signalGroup: null,
          initialValue: 0,
          initialFloat: null,
          initialBytesHex: null,
          minValue: 0,
          maxValue: 18446744073709552000,
          scaleFactor: null,
          scaleOffset: null,
          unit: null,
        },
      );

      const controller = mockController({
        workspace: mockWorkspace({ dirty: false }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        projection: mockProjection(),
        testbenchSnapshot: makeSnapshot({ catalog: baseCatalog }),
        sendVirtualEcuCan,
      });

      const view = render(React.createElement(TestbenchView, { controller }));
      const canToggle = view.getByTestId('tb-can-toggle');
      if (canToggle.getAttribute('aria-expanded') === 'false') {
        fireEvent.click(canToggle);
      }

      // 1. Scaled signal SpeedKph (raw = 500, factor = 0.1, unit = km/h)
      const speedRow = view.getByTestId('tb-signal-row-SpeedKph');
      const speedSlider = speedRow.querySelector('input[type="range"]');
      const speedNumber = speedRow.querySelector('input[type="number"]');
      const speedReadout = view.getByTestId('tb-signal-physical-SpeedKph');

      expect(speedSlider.getAttribute('aria-label')).toContain('SpeedKph');
      expect(speedSlider.getAttribute('aria-label')).toContain('raw');
      expect(speedNumber.getAttribute('aria-label')).toContain('SpeedKph');
      expect(speedNumber.getAttribute('aria-label')).toContain('raw');
      expect(speedSlider.getAttribute('aria-label')).not.toBe(
        speedNumber.getAttribute('aria-label'),
      );

      expect(speedSlider.getAttribute('aria-valuetext')).toContain('500 raw');
      expect(speedSlider.getAttribute('aria-valuetext')).toContain('50 km/h');

      const readoutId = speedReadout.getAttribute('id');
      expect(readoutId).toBeTruthy();
      expect(speedNumber.getAttribute('aria-describedby')).toBe(readoutId);
      expect(speedSlider.getAttribute('aria-describedby')).toBe(readoutId);
      expect(document.getElementById(readoutId).textContent).toContain('50 km/h');

      // Keyboard / value update dynamically updates aria-valuetext & linked readout
      fireEvent.change(speedSlider, { target: { value: '1250' } });
      expect(speedSlider.getAttribute('aria-valuetext')).toContain('1250 raw');
      expect(speedSlider.getAttribute('aria-valuetext')).toContain('125 km/h');
      expect(document.getElementById(readoutId).textContent).toContain('125 km/h');

      // 2. Unscaled signal RawCounter reports raw only and omits aria-describedby
      const rawRow = view.getByTestId('tb-signal-row-RawCounter');
      const rawSlider = rawRow.querySelector('input[type="range"]');
      const rawNumber = rawRow.querySelector('input[type="number"]');
      expect(rawSlider.getAttribute('aria-valuetext')).toBe('42 raw');
      expect(rawSlider.getAttribute('aria-describedby')).toBeNull();
      expect(rawNumber.getAttribute('aria-describedby')).toBeNull();
      expect(view.queryByTestId('tb-signal-physical-RawCounter')).toBeNull();

      // 3. Wide 48-bit Odometer48 has distinguishable wide label and no slider
      const wide48Row = view.getByTestId('tb-signal-row-Odometer48');
      expect(wide48Row.querySelector('input[type="range"]')).toBeNull();
      const wide48Input = wide48Row.querySelector('input[type="number"]');
      expect(wide48Input.getAttribute('aria-label')).toBe(
        translate('editor.testbench.signalWideRawInputAria', { signal: 'Odometer48' }),
      );
      expect(wide48Input.getAttribute('aria-label')).toContain('raw');

      // 4. >53-bit (64-bit) Timestamp64 rejects 9007199254740993 without silently rounding
      const wide64Row = view.getByTestId('tb-signal-row-Timestamp64');
      expect(wide64Row.querySelector('input[type="range"]')).toBeNull();
      const wide64Input = wide64Row.querySelector('input[type="number"]');
      const sendBtn = view.getByTestId('tb-send-can-btn');
      expect(sendBtn.disabled).toBe(false);

      fireEvent.change(wide64Input, { target: { value: '9007199254740993' } });
      expect(wide64Input.value).toBe('9007199254740993');
      expect(wide64Input.getAttribute('aria-invalid')).toBe('true');
      expect(view.getByTestId('tb-signal-error-Timestamp64').textContent).toContain(
        String(Number.MAX_SAFE_INTEGER),
      );
      expect(sendBtn.disabled).toBe(true);

      // Restoring exact MAX_SAFE_INTEGER clears error and re-enables Send
      fireEvent.change(wide64Input, { target: { value: '9007199254740991' } });
      expect(wide64Input.getAttribute('aria-invalid')).toBeNull();
      expect(view.queryByTestId('tb-signal-error-Timestamp64')).toBeNull();
      expect(sendBtn.disabled).toBe(false);
    },
  );

  test('signed (-32768..32767) and unsigned (0..65535) sliders map full range, transmit exact CAN bytes, and wide >32-bit renders exact input only', () => {
    previewLanguage('en');
    const sendVirtualEcuCan = vi.fn();
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: makeSnapshot(),
      sendVirtualEcuCan,
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    // Expand CAN stimulus panel
    const canToggle = view.getByTestId('tb-can-toggle');
    if (canToggle.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(canToggle);
    }

    // 1. Signed 16-bit YawRateSignal: full range -32768..32767 (NOT clamped to -28673)
    const yawRow = view.getByTestId('tb-signal-row-YawRateSignal');
    const yawSlider = yawRow.querySelector('input[type="range"]');
    const yawNumber = yawRow.querySelector('input[type="number"]');
    expect(yawSlider).not.toBeNull();
    expect(yawSlider.min).toBe('-32768');
    expect(yawSlider.max).toBe('32767');
    expect(yawSlider.value).toBe('0'); // midpoint!
    expect(yawNumber.value).toBe('0');
    expect(view.getByTestId('tb-signal-raw-tag-YawRateSignal').textContent).toBe('raw');
    expect(view.getByTestId('tb-signal-physical-YawRateSignal').textContent).toBe(
      '0 raw → 0 deg/s',
    );

    // 2. Unsigned 16-bit SpeedKph: full range 0..65535 (NOT clamped to 4095)
    const speedRow = view.getByTestId('tb-signal-row-SpeedKph');
    const speedSlider = speedRow.querySelector('input[type="range"]');
    const speedNumber = speedRow.querySelector('input[type="number"]');
    expect(speedSlider).not.toBeNull();
    expect(speedSlider.min).toBe('0');
    expect(speedSlider.max).toBe('65535');
    expect(speedSlider.value).toBe('500');
    expect(speedNumber.value).toBe('500');
    expect(view.getByTestId('tb-signal-raw-tag-SpeedKph').textContent).toBe('raw');
    expect(view.getByTestId('tb-signal-physical-SpeedKph').textContent).toBe('500 raw → 50 km/h');

    // 3. Wide 48-bit signal renders exact numeric input ONLY (zero slider!)
    const wideRow = view.getByTestId('tb-signal-row-Odometer48');
    expect(wideRow.querySelector('input[type="range"]')).toBeNull();
    expect(wideRow.querySelector('input[type="number"]')).not.toBeNull();
    expect(view.getByTestId('tb-signal-raw-tag-Odometer48').textContent).toContain('raw');

    // 4. Verify min, zero, midpoint, max across slider, numeric input, and transmitted bytes
    const frame = chassisCatalog().frames[0];
    const cases = [
      {
        yaw: -32768,
        speed: 0,
        yawHex: '00 80',
        speedHex: '00 00',
        yawPhys: '-327.68 deg/s',
        speedPhys: '0 km/h',
      },
      {
        yaw: 0,
        speed: 32768,
        yawHex: '00 00',
        speedHex: '00 80',
        yawPhys: '0 deg/s',
        speedPhys: '3276.8 km/h',
      },
      {
        yaw: 32767,
        speed: 65535,
        yawHex: 'FF 7F',
        speedHex: 'FF FF',
        yawPhys: '327.67 deg/s',
        speedPhys: '6553.5 km/h',
      },
    ];
    for (const c of cases) {
      fireEvent.change(yawSlider, { target: { value: String(c.yaw) } });
      fireEvent.change(speedSlider, { target: { value: String(c.speed) } });
      expect(yawNumber.value).toBe(String(c.yaw));
      expect(speedNumber.value).toBe(String(c.speed));
      expect(view.getByTestId('tb-signal-physical-YawRateSignal').textContent).toBe(
        `${c.yaw} raw → ${c.yawPhys}`,
      );
      expect(view.getByTestId('tb-signal-physical-SpeedKph').textContent).toBe(
        `${c.speed} raw → ${c.speedPhys}`,
      );

      const encoded = computeEncodedPayload(frame, {
        '/Com/YawRateSignal': c.yaw,
        '/Com/SpeedKph': c.speed,
      });
      expect(encoded.hex.startsWith(`${c.yawHex} ${c.speedHex}`)).toBe(true);

      fireEvent.click(view.getByTestId('tb-send-can-btn'));
      expect(sendVirtualEcuCan).toHaveBeenLastCalledWith(
        expect.objectContaining({
          signalValues: expect.objectContaining({
            '/Com/YawRateSignal': c.yaw,
            '/Com/SpeedKph': c.speed,
          }),
        }),
      );
    }

    // 5. Decoded Signals monitor tab displays physical value + explicit raw + hex
    fireEvent.click(view.getByTestId('tb-tab-signals'));
    const sigTable = view.getByTestId('tb-signal-table');
    expect(sigTable.textContent).toContain('50 km/h');
    expect(sigTable.textContent).toContain('500 raw · 0x01F4');
    expect(sigTable.textContent).toContain('0 deg/s');
    expect(sigTable.textContent).toContain('0 raw · 0x0000');
  });
});

describe('Testbench external C source change detection, diff preview & safe reload (#1134)', () => {
  test.each(['zh-CN', 'en'])(
    '%s: unified external-change stale state lists changed files, disables Start, suppresses CMake error box, and supports View Diff + Reload',
    (language) => {
      previewLanguage(language);
      const inspectExternalSourceChanges = vi.fn();
      const requestLoadExternalChangesAndRebuild = vi.fn();
      const controller = mockController({
        workspace: mockWorkspace({ dirty: false }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        projection: mockProjection(),
        testbenchSnapshot: makeSnapshot({
          state: 'stopped',
          freshness: 'stale',
          staleReason: 'external_changes',
          externalChanges: ['application/EchoApplication.c'],
        }),
        testbenchError: message('backend.testbench.external_changes'),
        inspectExternalSourceChanges,
        requestLoadExternalChangesAndRebuild,
      });

      const view = render(React.createElement(TestbenchView, { controller }));

      // Status banner reflects external_changes (NEVER "Binary ready")
      const statusBanner = view.getByTestId('tb-status-banner');
      expect(statusBanner.getAttribute('data-freshness')).toBe('external_changes');
      expect(statusBanner.textContent).toContain(
        translate('editor.testbench.bannerExternalChanges'),
      );
      expect(statusBanner.textContent).not.toContain(translate('editor.testbench.bannerReady'));

      // Start button is disabled while external changes exist
      const startBtn = view.getByTestId('tb-start-btn');
      expect(startBtn.disabled).toBe(true);

      // Generic CMake/toolchain build failure box MUST NOT render for external changes
      expect(view.queryByTestId('tb-error-box')).toBeNull();

      // Recovery banner lists exact changed file and wires View Diff & Load Disk Changes & Rebuild
      const extBanner = view.getByTestId('tb-external-changes-banner');
      expect(extBanner.textContent).toContain('application/EchoApplication.c');

      fireEvent.click(view.getByTestId('tb-external-diff-btn'));
      expect(inspectExternalSourceChanges).toHaveBeenCalledTimes(1);

      fireEvent.click(view.getByTestId('tb-external-reload-rebuild-btn'));
      expect(requestLoadExternalChangesAndRebuild).toHaveBeenCalledTimes(1);
      view.rerender(
        React.createElement(TestbenchView, { controller: { ...controller, busy: 'Build' } }),
      );
      const reload = view.getByTestId('tb-external-reload-rebuild-btn');
      expect(reload.closest('.disabled-tooltip-wrap').tabIndex).toBe(0);
      expect(
        document.getElementById(reload.getAttribute('aria-describedby')).textContent,
      ).toContain('Build');
      expect(reload.hasAttribute('title')).toBe(false);
      fireEvent.click(reload);
      expect(requestLoadExternalChangesAndRebuild).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    {
      language: 'zh-CN',
      expectedTitle: '文件差异',
      expectedDirection: '工作台已保存版本 → 当前磁盘版本',
      expectedModified: '磁盘已修改',
      expectedMissing: '磁盘已删除',
      expectedUnsavedNotice: '本次对比不含当前未保存的内存草稿',
      forbidden: ['ARXML 源码差异', '业务语义摘要', '将修改'],
    },
    {
      language: 'en',
      expectedTitle: 'File Diff',
      expectedDirection: 'Workbench saved baseline → Current disk version',
      expectedModified: 'Modified on disk',
      expectedMissing: 'Missing on disk',
      expectedUnsavedNotice: 'This comparison excludes unsaved in-memory drafts',
      forbidden: ['ARXML Git Diff', 'Semantic summary', 'Will change'],
    },
  ])(
    '$language: View Diff dialog uses truthful external-disk-change copy (no ARXML/write-intent copy) and shows unsaved draft notice when dirty',
    ({
      language,
      expectedTitle,
      expectedDirection,
      expectedModified,
      expectedMissing,
      expectedUnsavedNotice,
      forbidden,
    }) => {
      previewLanguage(language);
      const closeExternalSourceDiff = vi.fn();
      const requestLoadExternalChangesAndRebuild = vi.fn();
      const controller = mockController({
        workspace: mockWorkspace({ dirty: false }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        projection: mockProjection(),
        testbenchSnapshot: makeSnapshot({
          state: 'stopped',
          freshness: 'stale',
          staleReason: 'external_changes',
          externalChanges: ['application/EchoApplication.c'],
        }),
        testbenchExternalDiffOpen: true,
        testbenchExternalDiffPath: 'application/EchoApplication.c',
        testbenchExternalDiff: {
          hasChanges: true,
          hasUnsavedEdits: false,
          changedFiles: [
            {
              path: 'application/EchoApplication.c',
              kind: 'application',
              before: 'uint8 did_f195[4] = {0x00, 0x00, 0x00, 0x00};\n',
              after: 'uint8 did_f195[4] = {0x41, 0x42, 0x43, 0x44};\n',
              missing: false,
            },
          ],
        },
        closeExternalSourceDiff,
        requestLoadExternalChangesAndRebuild,
      });

      const view = render(React.createElement(TestbenchView, { controller }));
      const diffDialog = view.getByTestId('tb-external-diff-dialog');
      expect(within(diffDialog).getByTestId('git-diff-viewer')).toBeTruthy();
      expect(diffDialog.textContent).toContain(expectedTitle);
      expect(diffDialog.textContent).toContain(expectedDirection);
      expect(within(diffDialog).getByTestId('git-diff-file-status').textContent).toBe(
        expectedModified,
      );
      expect(diffDialog.textContent).toContain('application/EchoApplication.c');
      expect(diffDialog.textContent).toContain('0x41, 0x42, 0x43, 0x44');
      expect(within(diffDialog).queryByTestId('git-diff-unsaved-notice')).toBeNull();
      for (const bad of forbidden) {
        expect(diffDialog.textContent).not.toContain(bad);
      }

      fireEvent.click(view.getByTestId('tb-external-diff-close'));
      expect(closeExternalSourceDiff).toHaveBeenCalledTimes(1);
      cleanup();

      // Dirty workspace + missing file on disk -> shows unsaved-draft disclaimer + Missing on disk badge
      const dirtyController = mockController({
        workspace: mockWorkspace({ dirty: true }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        projection: mockProjection({ dirty: true }),
        testbenchSnapshot: makeSnapshot({
          state: 'stopped',
          freshness: 'stale',
          staleReason: 'external_changes',
          externalChanges: ['application/DeletedApp.c'],
        }),
        testbenchExternalDiffOpen: true,
        testbenchExternalDiffPath: 'application/DeletedApp.c',
        testbenchExternalDiff: {
          hasChanges: true,
          hasUnsavedEdits: true,
          changedFiles: [
            {
              path: 'application/DeletedApp.c',
              kind: 'application',
              before: 'void App_Main(void) {}\n',
              after: null,
              missing: true,
            },
          ],
        },
      });
      const dirtyView = render(React.createElement(TestbenchView, { controller: dirtyController }));
      const dirtyDialog = dirtyView.getByTestId('tb-external-diff-dialog');
      expect(within(dirtyDialog).getByTestId('git-diff-unsaved-notice').textContent).toContain(
        expectedUnsavedNotice,
      );
      expect(within(dirtyDialog).getByTestId('git-diff-file-status').textContent).toBe(
        expectedMissing,
      );
      for (const bad of forbidden) {
        expect(dirtyDialog.textContent).not.toContain(bad);
      }
    },
  );

  test.each([
    {
      language: 'zh-CN',
      modeDiff: 'ARXML 源码差异',
      modeSummary: '业务语义摘要',
      changed: '将修改',
    },
    {
      language: 'en',
      modeDiff: 'ARXML Git Diff',
      modeSummary: 'Semantic summary',
      changed: 'Will change',
    },
  ])(
    '$language: default ARXML save GitDiffViewer retains original ARXML save copy',
    ({ language, modeDiff, modeSummary, changed }) => {
      previewLanguage(language);
      const view = render(
        React.createElement(GitDiffViewer, {
          files: [
            {
              path: 'arxml/CanIf.arxml',
              changed: true,
              before: '<VALUE>1</VALUE>\n',
              after: '<VALUE>2</VALUE>\n',
            },
          ],
          selectedPath: 'arxml/CanIf.arxml',
          onSelectPath: vi.fn(),
        }),
      );
      const viewer = view.getByTestId('git-diff-viewer');
      expect(viewer.textContent).toContain(modeDiff);
      expect(viewer.textContent).toContain(modeSummary);
      expect(within(viewer).getByTestId('git-diff-file-status').textContent).toBe(changed);
      expect(within(viewer).queryByTestId('git-diff-context-banner')).toBeNull();
    },
  );

  test('unsaved in-app edits guard prompts Keep / Compare / Cancel and canceling leaves both disk and memory untouched', async () => {
    previewLanguage('zh-CN');
    const calls = [];
    let state = {
      ...initialDeliveryState(),
      workspace: mockWorkspace({ dirty: true }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection({ dirty: true }),
      changes: [],
      integrationUnapplied: false,
      integrationIssues: [],
      integrationNotice: '',
      integrationProcessing: false,
      busy: null,
      notice: null,
      settingsOpen: false,
      settingsNotice: null,
      savingForReplacement: false,
      replacementReady: false,
      testbenchSnapshot: makeSnapshot({
        state: 'stopped',
        freshness: 'stale',
        staleReason: 'external_changes',
        externalChanges: ['application/EchoApplication.c'],
      }),
    };

    const session = {
      state,
      stateRef: { current: state },
      capabilitiesRef: { current: state.capabilities },
      running: { current: false },
      epoch: { current: 1 },
      pendingReplacement: { current: null },
      field: (key) => (val) => {
        state = { ...state, [key]: val };
        session.state = state;
        session.stateRef.current = state;
      },
      patchState: (patch) => {
        state = { ...state, ...patch };
        session.state = state;
        session.stateRef.current = state;
      },
      call: vi.fn(async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'reload_external_sources') {
          return {
            workspace: mockWorkspace({ dirty: args.mode === 'keep_in_memory_edits' }),
            projection: mockProjection({ dirty: args.mode === 'keep_in_memory_edits' }),
            snapshot: makeSnapshot({
              state: 'stopped',
              freshness: 'stale',
              staleReason:
                args.mode === 'keep_in_memory_edits' ? 'unsaved_changes' : 'config_changed',
              externalChanges: [],
            }),
            reloadedFiles: ['application/EchoApplication.c'],
            keptUnsavedEdits: args.mode === 'keep_in_memory_edits',
          };
        }
        if (cmd === 'build_testbench_ecu') {
          return {
            binaryPath: '/work/build/ecu_host_batch',
            sourceDirectory: '/work/source',
            buildDirectory: '/work/build',
            planFingerprint: 'fp-new',
            log: 'build ok',
            snapshot: makeSnapshot({ state: 'stopped', freshness: 'fresh', staleReason: null }),
          };
        }
        if (cmd === 'testbench_status') {
          return state.testbenchSnapshot;
        }
        return null;
      }),
    };

    const run = createOperationRunner(session, vi.fn().mockResolvedValue(undefined), vi.fn());
    const actions = createTestbenchActions(session, { run });

    // 1. With unsaved edits: requestLoadExternalChangesAndRebuild opens prompt, makes ZERO backend calls
    actions.requestLoadExternalChangesAndRebuild();
    expect(state.testbenchExternalUnsavedPromptOpen).toBe(true);
    expect(calls).toHaveLength(0);

    // Cancel closes prompt and still leaves both disk & unsaved edits untouched
    actions.closeExternalUnsavedPrompt();
    expect(state.testbenchExternalUnsavedPromptOpen).toBe(false);
    expect(state.workspace.dirty).toBe(true);
    expect(calls).toHaveLength(0);

    // 2. Keep In-Memory Edits syncs disk application sources without discarding unsaved edits
    await act(async () => {
      actions.keepInMemoryEditsAndSyncExternalSources();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(calls).toContainEqual({
        cmd: 'reload_external_sources',
        args: { mode: 'keep_in_memory_edits' },
      }),
    );
    expect(state.workspace.dirty).toBe(true);
    expect(state.testbenchSnapshot.externalChanges).toEqual([]);
    expect(state.testbenchSnapshot.staleReason).toBe('unsaved_changes');
    expect(state.notice?.text).toEqual(message('editor.testbench.externalKeptNotice'));

    // 2b. KeepInMemoryEdits when NO application files were reloaded (reloadedFiles: []) shows accurate notice
    session.call.mockImplementationOnce(async () => ({
      workspace: mockWorkspace({ dirty: true }),
      projection: mockProjection({ dirty: true }),
      snapshot: makeSnapshot({
        state: 'stopped',
        freshness: 'stale',
        staleReason: 'unsaved_changes',
        externalChanges: [],
      }),
      reloadedFiles: [],
      keptUnsavedEdits: true,
    }));
    await act(async () => {
      actions.keepInMemoryEditsAndSyncExternalSources();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(state.notice?.text).toEqual(message('editor.testbench.externalKeptNoAppReloadNotice')),
    );

    // 3. When clean (no unsaved edits): requestLoadExternalChangesAndRebuild reloads AND rebuilds immediately
    calls.length = 0;
    session.patchState({
      workspace: mockWorkspace({ dirty: false }),
      projection: mockProjection({ dirty: false }),
      testbenchSnapshot: makeSnapshot({
        state: 'stopped',
        freshness: 'stale',
        staleReason: 'external_changes',
        externalChanges: ['application/EchoApplication.c'],
      }),
    });
    await act(async () => {
      actions.requestLoadExternalChangesAndRebuild();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(calls.map((c) => c.cmd)).toEqual(['reload_external_sources', 'build_testbench_ecu']),
    );
    expect(state.testbenchSnapshot.freshness).toBe('fresh');
    expect(state.testbenchSnapshot.externalChanges).toEqual([]);
    expect(state.testbenchError).toBeNull();
  });

  test('SOURCE_CHANGED build failure refreshes testbench status instead of showing CMake error box or locking Rebuild', async () => {
    let state = {
      ...initialDeliveryState(),
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection({ dirty: false }),
      changes: [],
      integrationUnapplied: false,
      integrationIssues: [],
      integrationNotice: '',
      integrationProcessing: false,
      busy: null,
      notice: null,
      settingsOpen: false,
      settingsNotice: null,
      savingForReplacement: false,
      replacementReady: false,
      testbenchSnapshot: makeSnapshot({ state: 'stopped', freshness: 'fresh' }),
    };

    const session = {
      state,
      stateRef: { current: state },
      capabilitiesRef: { current: state.capabilities },
      running: { current: false },
      epoch: { current: 1 },
      pendingReplacement: { current: null },
      field: (key) => (val) => {
        state = { ...state, [key]: val };
        session.state = state;
        session.stateRef.current = state;
      },
      patchState: (patch) => {
        state = { ...state, ...patch };
        session.state = state;
        session.stateRef.current = state;
      },
      call: vi.fn(async (cmd) => {
        if (cmd === 'build_testbench_ecu') {
          throw [
            {
              category: 'input',
              code: 'SOURCE_CHANGED',
              file: 'application/EchoApplication.c',
              object: null,
              message: message('backend.arxml.persistence.application_source_externally_modified'),
              remedy: message('backend.arxml.reopen_inputs_remedy'),
            },
          ];
        }
        if (cmd === 'testbench_status') {
          return makeSnapshot({
            state: 'stopped',
            freshness: 'stale',
            staleReason: 'external_changes',
            externalChanges: ['application/EchoApplication.c'],
          });
        }
        return null;
      }),
    };

    const run = createOperationRunner(session, vi.fn().mockResolvedValue(undefined), vi.fn());
    const actions = createTestbenchActions(session, { run });

    await act(async () => {
      actions.buildTestbenchEcu();
      await Promise.resolve();
    });

    await waitFor(() => expect(state.testbenchSnapshot.staleReason).toBe('external_changes'));
    expect(state.testbenchSnapshot.externalChanges).toEqual(['application/EchoApplication.c']);
    expect(state.testbenchError).toBeNull();
    expect(state.integrationIssues).toEqual([]);
  });
});
