// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  TestbenchView,
  isValidWireLength,
  parseHexPayload,
  previewEncodedPayloadHex,
  signalByteIndices,
} from '../src/features/views/TestbenchView';
import { createStageActions } from '../src/features/delivery/stageActions';
import { createTestbenchActions } from '../src/features/delivery/testbenchActions';
import { message } from '../src/i18n';
import { chooseSelectOption } from './support/select.mjs';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { computePipelineStages } from '../src/app/StagePipeline';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const sampleCatalog = {
  profile: 'singlecore-ecu-v1',
  defaultStepMs: 10,
  channels: [
    {
      controllerId: 0,
      name: 'CAN0',
      physicalChannel: '/Cluster/CAN0',
      fdEnabled: true,
      nominalBitrate: 500000,
      dataBitrate: 2000000,
      brs: true,
    },
  ],
  frames: [
    {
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
      gatewayTargetChannel: null,
      gatewayTargetCanId: null,
      signals: [
        {
          id: '/Com/RxVal',
          name: 'RxVal',
          comSignalPath: '/Com/RxVal',
          framePath: '/Frames/IngressRxFrame',
          startBit: 0,
          bitLength: 32,
          bigEndian: false,
          signed: false,
          nativeType: 'uint32',
          initialValue: 0,
          minValue: 0,
          maxValue: 4294967295,
        },
      ],
    },
    {
      id: '/CanIf/TxPdu',
      name: 'EgressTxFrame',
      framePath: '/Frames/EgressTxFrame',
      canIfPdu: '/CanIf/TxPdu',
      channelId: 0,
      channelName: 'CAN0',
      direction: 'tx',
      canId: 0x321,
      extended: false,
      fd: false,
      acceptsFd: false,
      dlc: 4,
      pduLength: 4,
      frameOffset: 0,
      unusedByte: 0,
      periodMs: 10,
      gatewayTargetChannel: null,
      gatewayTargetCanId: null,
      signals: [
        {
          id: '/Com/TxVal',
          name: 'TxVal',
          comSignalPath: '/Com/TxVal',
          framePath: '/Frames/EgressTxFrame',
          startBit: 0,
          bitLength: 32,
          bigEndian: false,
          signed: false,
          nativeType: 'uint32',
          initialValue: 0,
          minValue: 0,
          maxValue: 4294967295,
        },
      ],
    },
  ],
  diagnostic: {
    channelId: 0,
    channelName: 'CAN0',
    requestCanId: 0x700,
    requestExtended: false,
    requestFd: false,
    responseCanId: 0x708,
    responseExtended: false,
    responseFd: false,
    rxMaxDl: 8,
    txDl: 8,
    paddingByte: 0x55,
    p2Ms: 50,
    p2StarMs: 5000,
    s3Ms: 5000,
    nCrMs: 1000,
    bufferBytes: 64,
    dids: [
      { did: 0x1234, hex: '0x1234', name: 'AppEchoDid', builtIn: false, sessions: [1, 3] },
      {
        did: 0xf186,
        hex: '0xF186',
        name: 'ActiveDiagnosticSession',
        builtIn: true,
        sessions: [1, 3],
      },
    ],
    supportedServices: [0x10, 0x3e, 0x22],
    plannedServices: [0x2e, 0x27, 0x31, 0x19, 0x14],
  },
};

function runningSnapshot(overrides = {}) {
  return {
    state: 'running',
    freshness: 'fresh',
    staleReason: null,
    binaryPath: '/tmp/ecu_host_batch',
    sourceDirectory: '/tmp/source',
    buildDirectory: '/tmp/build',
    epochMs: 20,
    activeSession: 0x03,
    catalog: sampleCatalog,
    channelModes: { 0: 'STARTED' },
    signals: [
      {
        signalId: '/Com/TxVal',
        signalName: 'TxVal',
        frameId: '/CanIf/TxPdu',
        frameName: 'EgressTxFrame',
        channelId: 0,
        channelName: 'CAN0',
        direction: 'tx',
        rawValue: 0x12345678,
        hexValue: '0x12345678',
        nativeType: 'uint32',
        updatedEpochMs: 20,
      },
    ],
    traces: [
      {
        id: 1,
        epochMs: 10,
        channelId: 0,
        channelName: 'CAN0',
        direction: 'Tx',
        canId: 0x321,
        extended: false,
        fd: false,
        dlc: 4,
        payloadHex: '78 56 34 12',
        frameId: '/CanIf/TxPdu',
        frameName: 'EgressTxFrame',
        kind: 'can',
        summary: 'EgressTxFrame: TxVal=305419896',
        signals: [
          {
            signalId: '/Com/TxVal',
            signalName: 'TxVal',
            frameId: '/CanIf/TxPdu',
            frameName: 'EgressTxFrame',
            channelId: 0,
            channelName: 'CAN0',
            direction: 'tx',
            rawValue: 0x12345678,
            hexValue: '0x12345678',
            nativeType: 'uint32',
            updatedEpochMs: 10,
          },
        ],
      },
    ],
    lastUds: {
      requestHex: '2E 12 34 00',
      responseHex: '7F 2E 11',
      status: 'negative',
      serviceId: 0x2e,
      responseSid: 0x7f,
      did: null,
      didHex: null,
      didDataHex: null,
      didDecodedU32: null,
      sessionId: null,
      p2Ms: null,
      p2StarMs: null,
      nrcCode: 0x11,
      nrcName: 'serviceNotSupported',
      nrcDescriptionZh: '服务不支持：当前 ECU 固件未启用该 UDS 服务',
      nrcDescriptionEn: 'Service not supported by this ECU configuration',
      frameCount: 1,
    },
    rawLogTail: ['<< READY HostBatchV2', '>> PROTOCOL HostBatchV2', '<< PROTOCOL_OK HostBatchV2'],
    ...overrides,
  };
}

describe('Virtual ECU Testbench', () => {
  test('previewEncodedPayloadHex matches Com.c Intel, Motorola, and CAN FD 64B packing', () => {
    expect(previewEncodedPayloadHex(sampleCatalog.frames[0], { '/Com/RxVal': 0x12345678 })).toBe(
      '78 56 34 12',
    );

    const fdFrame = {
      ...sampleCatalog.frames[0],
      fd: true,
      dlc: 12,
      pduLength: 4,
      frameOffset: 4,
      unusedByte: 0xaa,
      signals: [
        {
          ...sampleCatalog.frames[0].signals[0],
          startBit: 7,
          bitLength: 16,
          bigEndian: true,
          signed: true,
          nativeType: 'sint16',
          minValue: -32768,
          maxValue: 32767,
        },
      ],
    };
    const hex = previewEncodedPayloadHex(fdFrame, { '/Com/RxVal': -1000 });
    expect(hex.split(' ').length).toBe(12);
    expect(hex.split(' ').slice(4, 8)).toEqual(['FC', '18', 'AA', 'AA']);
  });

  test('renders zero native <select> elements and blocks start when build is stale', () => {
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({
        state: 'stopped',
        freshness: 'stale',
        staleReason: 'config_changed',
      }),
    });

    const { container, getByTestId } = render(React.createElement(TestbenchView, { controller }));
    expect(container.querySelectorAll('select').length).toBe(0);

    const banner = getByTestId('tb-status-banner');
    expect(banner.getAttribute('data-freshness')).toBe('stale');
    expect(getByTestId('tb-start-btn').disabled).toBe(true);
    expect(getByTestId('tb-rebuild-btn').disabled).toBe(false);
    expect(getByTestId('tb-send-can-btn').disabled).toBe(true);
  });

  test('dispatches CAN stimulus, UDS quick requests, custom UDS, and jumps to CommunicationView bit grid', () => {
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot(),
    });

    const { getByTestId } = render(React.createElement(TestbenchView, { controller }));

    fireEvent.click(getByTestId('tb-send-can-btn'));
    expect(controller.sendVirtualEcuCan).toHaveBeenCalledTimes(1);

    fireEvent.click(getByTestId('tb-uds-10-03'));
    expect(controller.sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '10 03',
      label: 'Extended Session',
    });

    fireEvent.click(getByTestId('tb-uds-22-1234'));
    expect(controller.sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '22 12 34',
      label: 'Read AppEchoDid',
    });

    // Trace row bit-grid cross-view jump
    const traceList = getByTestId('tb-trace-list');
    const jumpBtn = within(traceList).getByRole('button');
    fireEvent.click(jumpBtn);
    expect(controller.setCommFocus).toHaveBeenCalled();
    expect(controller.openDocument).toHaveBeenCalledWith({ kind: 'communication' });

    // UDS detail tab renders NRC explanation
    fireEvent.click(getByTestId('tb-tab-uds'));
    const udsDetail = getByTestId('tb-uds-detail');
    expect(udsDetail.textContent).toContain('serviceNotSupported');
    expect(udsDetail.textContent).toContain('7F 2E 11');
  });

  test('ArchitectureCanvas VHOST card and StagePipeline run stage route directly to testbench', () => {
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection({
        objects: [],
        fields: [],
        references: [],
        diagnostics: [],
        validation: [],
      }),
      testbenchSnapshot: runningSnapshot(),
    });

    const { container } = render(React.createElement(ArchitectureCanvas, { controller }));
    const vhost = container.querySelector('[data-mod="VHOST"]');
    expect(vhost).not.toBeNull();
    fireEvent.click(vhost);
    expect(controller.openDocument).toHaveBeenCalledWith({ kind: 'testbench' });

    const stages = computePipelineStages(controller, vi.fn());
    const runStage = stages.find((s) => s.id === 'run');
    expect(runStage?.state).toBe('running');
    runStage?.onActivate();
    expect(controller.openDocument).toHaveBeenCalledWith({ kind: 'testbench' });
  });

  test('P1-01 & P1-04: testbench rebuild uses isolated managed directory and clears resolved build errors on success', async () => {
    const staleToolDiagnostic = {
      category: 'tool',
      code: 'WORKBENCH_CONTEXT',
      file: null,
      object: null,
      message: 'Build output must be a new or empty directory',
      remedy: 'Choose an empty directory',
    };
    const state = {
      ecuOutputDirectory: '/user/delivery/src',
      buildDirectory: '/user/delivery/build-nonempty',
      stages: {
        save: { state: 'done', detail: '' },
        validate: { state: 'done', detail: '' },
        generate: { state: 'stale', detail: '' },
        build: { state: 'failed', detail: '' },
        virtual: { state: 'stale', detail: '' },
      },
      integrationIssues: [staleToolDiagnostic],
      integrationNotice: 'Build failed',
      operationIssues: [{ severity: 'error', code: 'BUILD', message: 'old', path: null }],
      testbenchError: 'os error 5',
      testbenchRejection: null,
      testbenchSnapshot: null,
      testbenchBuildLog: '',
      testbenchUdsHistory: [],
      testbenchClearedBeforeId: 0,
      built: null,
    };
    const stateRef = { current: state };
    const patchState = (patch) => {
      Object.assign(state, patch);
    };
    const field = (key) => (next) => {
      state[key] = typeof next === 'function' ? next(state[key]) : next;
    };
    const call = vi.fn().mockResolvedValue({
      binaryPath: '/tmp/autra-testbench/build/ecu_host_batch',
      sourceDirectory: '/tmp/autra-testbench/source',
      buildDirectory: '/tmp/autra-testbench/build',
      planFingerprint: 'fp-new',
      log: 'build ok',
      snapshot: runningSnapshot({ state: 'stopped', freshness: 'fresh' }),
    });
    const session = {
      state,
      stateRef,
      patchState,
      field,
      call,
      capabilitiesRef: { current: null },
    };
    const { markStage } = createStageActions(session);
    const run = async (_op, job, onSuccess) => {
      const res = await job();
      onSuccess(res);
    };
    const actions = createTestbenchActions(session, { run, markStage });

    actions.buildTestbenchEcu();
    await vi.waitFor(() => expect(state.built).not.toBeNull());

    // Must ignore non-empty Source Delivery paths and request an isolated managed work dir.
    expect(call).toHaveBeenCalledWith('build_testbench_ecu', {
      outputDirectory: null,
      buildDirectory: null,
    });
    // User delivery paths stay untouched; stale build errors are cleared.
    expect(state.ecuOutputDirectory).toBe('/user/delivery/src');
    expect(state.buildDirectory).toBe('/user/delivery/build-nonempty');
    expect(state.integrationIssues).toEqual([]);
    expect(state.operationIssues).toEqual([]);
    expect(state.testbenchError).toBeNull();

    // Also verify markStage('virtual', 'done') clears residual build errors from Source Delivery flow.
    state.integrationIssues = [staleToolDiagnostic];
    state.testbenchError = 'stale build error';
    markStage('virtual', 'done', message('workflow.stage.ecuVerified'));
    expect(state.integrationIssues).toEqual([]);
    expect(state.testbenchError).toBeNull();
  });

  test('P1-02 & P1-05: unified hex parser handles 64B ascending/repeated/compact payloads, rejects 65B inline without build failure banner', async () => {
    const ascendingBytes = Array.from({ length: 64 }, (_, i) => i);
    const spaced64 = ascendingBytes
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ');
    const compact64 = ascendingBytes
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join('');
    const repeated64 = Array.from({ length: 64 }, () => 'AA').join(' ');
    const spaced65 = `${spaced64} 40`;

    const pSpaced = parseHexPayload(spaced64);
    const pCompact = parseHexPayload(compact64);
    const pRepeated = parseHexPayload(repeated64);
    const p65 = parseHexPayload(spaced65);

    expect(pSpaced.ok).toBe(true);
    expect(pCompact.ok).toBe(true);
    expect(pRepeated.ok).toBe(true);
    expect(p65.ok).toBe(true);
    if (pSpaced.ok && pCompact.ok && pRepeated.ok && p65.ok) {
      expect(pSpaced.bytes).toHaveLength(64);
      expect(pSpaced.bytes).toEqual(ascendingBytes);
      expect(pCompact.bytes).toEqual(pSpaced.bytes);
      expect(pRepeated.bytes).toHaveLength(64);
      expect(isValidWireLength(true, pSpaced.bytes.length)).toBe(true);
      expect(p65.bytes).toHaveLength(65);
      expect(isValidWireLength(true, p65.bytes.length)).toBe(false);
    }
    expect(parseHexPayload('0 1')).toEqual({ ok: false, kind: 'odd_digits', token: '0' });

    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({
        catalog: {
          ...sampleCatalog,
          channels: [
            ...sampleCatalog.channels,
            {
              controllerId: 1,
              name: 'CAN1',
              physicalChannel: '/Cluster/CAN1',
              fdEnabled: false,
              nominalBitrate: 500000,
              dataBitrate: null,
              brs: false,
            },
          ],
        },
      }),
    });

    const { getByRole, getByTestId, queryByTestId, getByLabelText } = render(
      React.createElement(TestbenchView, { controller }),
    );

    // Switch to Custom raw frame tab
    fireEvent.click(getByRole('tab', { name: /自定义原始帧|Custom raw frame/ }));
    await chooseSelectOption(getByRole('combobox', { name: /Classical \/ CAN FD/ }), 'fd');
    await chooseSelectOption(getByRole('combobox', { name: /帧格式|ID format/ }), 'extended');

    const canIdInput = getByLabelText(/CAN ID/);
    const payloadInput = getByLabelText(/十六进制负载|Payload bytes/);
    fireEvent.change(canIdInput, { target: { value: '18FF50E5' } });
    fireEvent.change(payloadInput, { target: { value: spaced64 } });

    expect(getByTestId('tb-raw-byte-count').textContent).toBe('64 / 64 B');
    expect(queryByTestId('tb-raw-payload-error')).toBeNull();
    expect(getByTestId('tb-send-raw-btn').disabled).toBe(false);

    fireEvent.click(getByTestId('tb-send-raw-btn'));
    expect(controller.sendVirtualEcuCan).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 0,
        canId: 0x18ff50e5,
        extended: true,
        fd: true,
        rawPayloadHex: spaced64,
      }),
    );

    // Enter real 65-byte payload -> inline counter 65 / 64 B + inline error, NO build failure box.
    fireEvent.change(payloadInput, { target: { value: spaced65 } });
    expect(getByTestId('tb-raw-byte-count').textContent).toBe('65 / 64 B');
    expect(getByTestId('tb-raw-payload-error').textContent).toContain('65');
    expect(getByTestId('tb-send-raw-btn').disabled).toBe(true);
    expect(queryByTestId('tb-error-box')).toBeNull();

    // Selecting Classical-only CAN1 while CAN FD is chosen shows channel capability warning.
    await chooseSelectOption(getByRole('combobox', { name: /目标通道|Channel/ }), '1');
    expect(getByTestId('tb-raw-channel-warn').textContent).toContain('CAN1');
  });

  test('P1-04 & P1-05: runtime error never shows build failure/toolchain settings; tool error does not lock out rebuild', () => {
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      integrationIssues: [
        {
          category: 'tool',
          code: 'WORKBENCH_CONTEXT',
          file: null,
          object: null,
          message: 'transient build error',
          remedy: 'retry',
        },
      ],
      errorCount: 1,
      testbenchError: message('backend.testbench.invalid_dlc', { length: 65 }),
      testbenchSnapshot: runningSnapshot(),
    });

    const { getByTestId, queryByTestId } = render(
      React.createElement(TestbenchView, { controller }),
    );

    // Tool-only issue does not block Rebuild or show "validation error".
    expect(queryByTestId('tb-blocking-errors')).toBeNull();
    expect(getByTestId('tb-rebuild-btn').disabled).toBe(false);

    // Runtime send error renders runtime-error box, NOT build-failure box with execution tools button.
    expect(queryByTestId('tb-error-box')).toBeNull();
    const runtimeBox = getByTestId('tb-runtime-error-box');
    expect(within(runtimeBox).queryByRole('button')).toBeNull();
  });

  test('P2-05: 64B configured frame preview shows byte count, expands full 64B, highlights signal bytes, and copies hex', () => {
    const fd64Frame = {
      ...sampleCatalog.frames[0],
      id: '/CanIf/Fd64Rx',
      name: 'Fd64RxFrame',
      fd: true,
      acceptsFd: true,
      dlc: 64,
      pduLength: 64,
      frameOffset: 0,
      unusedByte: 0x00,
      signals: [
        {
          ...sampleCatalog.frames[0].signals[0],
          id: '/Com/HighSig',
          name: 'HighSig',
          startBit: 136, // byte 17..18
          bitLength: 16,
          bigEndian: false,
          signed: false,
          nativeType: 'uint16',
          initialValue: 0xbeef,
          minValue: 0,
          maxValue: 65535,
        },
      ],
    };
    expect(signalByteIndices(fd64Frame, fd64Frame.signals[0])).toEqual([17, 18]);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({
        catalog: { ...sampleCatalog, frames: [fd64Frame] },
      }),
    });

    const { getByTestId, queryByTestId } = render(
      React.createElement(TestbenchView, { controller }),
    );

    expect(getByTestId('tb-preview-byte-count').textContent).toContain('64');
    expect(getByTestId('tb-preview-signal-tag').textContent).toContain('HighSig');
    expect(queryByTestId('tb-preview-expanded-grid')).toBeNull();

    // Expand full 64 bytes and verify bytes 17 & 18 are highlighted.
    fireEvent.click(getByTestId('tb-preview-toggle'));
    const grid = getByTestId('tb-preview-expanded-grid');
    expect(grid.querySelectorAll('.tb-byte-chip')).toHaveLength(64);
    expect(grid.querySelector('[data-byte-index="17"]')?.getAttribute('data-highlighted')).toBe(
      'true',
    );
    expect(grid.querySelector('[data-byte-index="18"]')?.getAttribute('data-highlighted')).toBe(
      'true',
    );
    expect(grid.querySelector('[data-byte-index="17"]')?.textContent).toBe('EF');
    expect(grid.querySelector('[data-byte-index="18"]')?.textContent).toBe('BE');

    // One-click copy sends full 64-byte space-separated hex string.
    fireEvent.click(getByTestId('tb-preview-copy'));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0].split(' ')).toHaveLength(64);
  });

  test('P2-07: distinguishes stopped/running/filtered empty states, formats DLC with B unit, and preserves traces after stop', () => {
    // 1) Stopped with no traces -> stopped empty state
    const stoppedEmpty = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({ state: 'stopped', traces: [] }),
    });
    const first = render(React.createElement(TestbenchView, { controller: stoppedEmpty }));
    expect(first.getByTestId('tb-empty-stopped')).not.toBeNull();
    first.unmount();

    // 2) Running with no traces -> running empty state
    const runningEmpty = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({ state: 'running', traces: [] }),
    });
    const second = render(React.createElement(TestbenchView, { controller: runningEmpty }));
    expect(second.getByTestId('tb-empty-running')).not.toBeNull();
    second.unmount();

    // 3) Stopped with retained traces -> retained badge, DLC shows "4 B", filter empty state + reset, jump works
    const stoppedRetained = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({ state: 'stopped' }),
    });
    const { getByTestId, getByRole } = render(
      React.createElement(TestbenchView, { controller: stoppedRetained }),
    );
    expect(getByTestId('tb-retained-badge')).not.toBeNull();
    const traceList = getByTestId('tb-trace-list');
    expect(traceList.textContent).toContain('4 B');

    // Filter to UDS -> no matching traces -> distinct filtered empty state with reset button
    fireEvent.click(getByRole('button', { name: 'UDS' }));
    const filteredEmpty = getByTestId('tb-empty-filtered');
    fireEvent.click(within(filteredEmpty).getByRole('button'));
    expect(getByTestId('tb-trace-list').textContent).toContain('78 56 34 12');

    // Jump to bit grid still works after stopping
    fireEvent.click(within(getByTestId('tb-trace-list')).getByRole('button'));
    expect(stoppedRetained.openDocument).toHaveBeenCalledWith({ kind: 'communication' });
  });
});
