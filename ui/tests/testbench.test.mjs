// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TestbenchView, previewEncodedPayloadHex } from '../src/features/views/TestbenchView';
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
});
