// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import {
  TestbenchView,
  isValidWireLength,
  parseFloat32Input,
  parseHexPayload,
  previewEncodedPayloadHex,
  signalByteIndices,
} from '../src/features/views/TestbenchView';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { stageDefaults } from '../src/features/delivery/stages';
import { createStageActions } from '../src/features/delivery/stageActions';
import { createTestbenchActions } from '../src/features/delivery/testbenchActions';
import { message, previewLanguage, translate } from '../src/i18n';
import { chooseSelectOption } from './support/select.mjs';
import { withCommands } from './support/commands.mjs';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { computeTestbenchRailStatus } from '../src/app/testbenchRailStatus';
import {
  TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY,
  TESTBENCH_FAULT_PANEL_EXPANDED_KEY,
  readPersistedTestbenchPanelExpanded,
  writePersistedTestbenchPanelExpanded,
} from '../src/features/views/testbenchPanelPersistence';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { inspectionFromCatalog } from './support/testbench-fixtures.mjs';

afterEach(() => {
  cleanup();
  localStorage.clear();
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
      {
        did: 0x1234,
        hex: '0x1234',
        name: 'AppEchoDid',
        builtIn: false,
        readable: true,
        writable: false,
        byteLength: 4,
        sessions: [1, 3],
        writeSessions: [],
        writeSecurityLevels: [],
        nvmBacked: false,
      },
      {
        did: 0xf186,
        hex: '0xF186',
        name: 'ActiveDiagnosticSession',
        builtIn: true,
        readable: true,
        writable: false,
        byteLength: 1,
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
    supportedServices: [0x10, 0x3e, 0x22],
    plannedServices: [],
  },
  persistenceEnabled: false,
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
    s3RemainingMs: 4980,
    activeSecurityLevel: 0,
    securityAttemptCount: 0,
    securityDelayRemainingMs: 0,
    dtcSettingEnabled: true,
    nvStoreActive: false,
    nvStoreLabel: null,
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
      epochMs: 20,
      rcrrpCount: 0,
      routineId: null,
      routineHex: null,
      routineSubfunction: null,
      routineStatusHex: null,
      securitySubfunction: null,
      securitySeedHex: null,
      securityUnlockedLevel: null,
      dtcSubfunction: null,
      dtcStatusAvailabilityMask: null,
      dtcCount: null,
      dtcRecords: [],
      dtcSettingType: null,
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

  test.each(['zh-CN', 'en'])('%s keeps protocol identifiers in raw logs only', (language) => {
    previewLanguage(language);
    try {
      const snapshot = runningSnapshot({ protocolVersion: 'HostBatchV2' });
      const controller = mockController({
        workspace: mockWorkspace(),
        capabilities: mockCapabilities(),
        testbenchSnapshot: snapshot,
      });
      const view = render(React.createElement(TestbenchView, { controller }));
      expect(view.container.textContent).not.toMatch(/HostBatch|{{protocol}}|ecu_host_batch/);
      expect(view.getByText(translate('editor.testbench.channelModesTitle'))).toBeTruthy();

      fireEvent.click(view.getByTestId('tb-tab-logs'));
      const log = view.getByTestId('tb-logs-view').querySelector('pre');
      expect(log.getAttribute('aria-label')).toBe(translate('editor.testbench.hostLogSection'));
      expect(log.getAttribute('aria-label')).not.toMatch(/HostBatch|{{protocol}}/);
      expect(log.textContent).toBe(snapshot.rawLogTail.join('\n'));
    } finally {
      previewLanguage('system');
    }
  });

  test('dispatches CAN stimulus, UDS quick requests, custom UDS, and jumps to CommunicationView bit grid', () => {
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      integrationInspection: inspectionFromCatalog(sampleCatalog),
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

    fireEvent.click(getByTestId('tb-uds-tab-did'));
    fireEvent.click(getByTestId('tb-uds-22-1234'));
    expect(controller.sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '22 12 34',
      label: 'Read AppEchoDid',
    });

    // Trace row bit-grid cross-view jump
    const jumpLabel = translate('editor.testbench.jumpBitGrid');
    fireEvent.click(within(getByTestId('tb-trace-list')).getByRole('button', { name: jumpLabel }));
    expect(controller.setCommFocus).toHaveBeenCalled();
    expect(controller.openDocument).toHaveBeenCalledWith({ kind: 'communication' });

    // UDS detail tab renders NRC explanation
    fireEvent.click(getByTestId('tb-tab-uds'));
    const udsDetail = getByTestId('tb-uds-detail');
    expect(udsDetail.textContent).toContain('serviceNotSupported');
    expect(udsDetail.textContent).toContain('7F 2E 11');
  });

  test('ArchitectureCanvas VHOST card routes directly to testbench and rail status tracks running ECU', () => {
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

    const railStatus = computeTestbenchRailStatus(controller);
    expect(railStatus).toMatchObject({ state: 'running', ecuRunning: true });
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
    const run = vi.fn(async (_op, job, onSuccess) => {
      const res = await job();
      onSuccess(res);
    });
    const actions = createTestbenchActions(session, { run });

    actions.buildTestbenchEcu();
    await vi.waitFor(() => expect(state.testbenchSnapshot).not.toBeNull());

    // Must ignore non-empty Source Delivery paths and request an isolated managed work dir,
    // without passing a formal delivery stage key to the operation runner.
    expect(run).toHaveBeenCalledWith(
      { kind: 'action', label: message('activity.buildTestbench') },
      expect.any(Function),
      expect.any(Function),
    );
    expect(call).toHaveBeenCalledWith('build_testbench_ecu', {
      outputDirectory: null,
      buildDirectory: null,
    });
    // User delivery paths, formal build artifact, and formal stage pills stay untouched;
    // testbench state updates and stale transient build errors are cleared.
    expect(state.ecuOutputDirectory).toBe('/user/delivery/src');
    expect(state.buildDirectory).toBe('/user/delivery/build-nonempty');
    expect(state.built).toBeNull();
    expect(state.stages.generate.state).toBe('stale');
    expect(state.stages.build.state).toBe('failed');
    expect(state.stages.virtual.state).toBe('stale');
    expect(state.testbenchBuildLog).toBe('build ok');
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

  test('P1-07: isolated testbench build/start/stop/refresh never mutates formal Source Delivery stages or built artifact', async () => {
    previewLanguage('en');
    try {
      const freshStopped = runningSnapshot({
        state: 'stopped',
        freshness: 'fresh',
        binaryPath: '/tmp/autra-testbench/build/ecu_host_batch',
        sourceDirectory: '/tmp/autra-testbench/source',
        buildDirectory: '/tmp/autra-testbench/build',
      });
      const freshRunning = runningSnapshot({
        state: 'running',
        freshness: 'fresh',
        binaryPath: '/tmp/autra-testbench/build/ecu_host_batch',
        sourceDirectory: '/tmp/autra-testbench/source',
        buildDirectory: '/tmp/autra-testbench/build',
      });

      // Scenario A: after formal delivery, user edits & saves -> formal delivery stages are pending
      // and generated/built/virtualResult are cleared. Running the full testbench lifecycle must
      // keep formal delivery stages pending while the activity bar ECU status follows testbenchSnapshot.
      const stateA = {
        ...mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          ecuOutputDirectory: '/user/delivery/src',
          buildDirectory: '/user/delivery/build',
          stages: {
            ...stageDefaults,
            save: { state: 'done', detail: message('workflow.stage.projectSaved') },
          },
          generated: null,
          built: null,
          virtualResult: null,
          testbenchSnapshot: null,
          testbenchBuildLog: '',
          testbenchError: 'previous sandbox error',
          testbenchRejection: null,
          testbenchUdsHistory: [],
          testbenchClearedBeforeId: 0,
        }),
      };
      const callA = vi.fn(async (cmd) => {
        if (cmd === 'build_testbench_ecu') {
          return {
            binaryPath: freshStopped.binaryPath,
            sourceDirectory: freshStopped.sourceDirectory,
            buildDirectory: freshStopped.buildDirectory,
            planFingerprint: 'fp-edited',
            log: 'managed build ok',
            snapshot: freshStopped,
          };
        }
        if (cmd === 'start_virtual_ecu') return freshRunning;
        if (cmd === 'testbench_status') return freshRunning;
        if (cmd === 'stop_virtual_ecu') return freshStopped;
        throw new Error(`Unexpected command: ${cmd}`);
      });
      const sessionA = {
        state: stateA,
        stateRef: { current: stateA },
        patchState: (patch) => Object.assign(stateA, patch),
        field: (key) => (next) => {
          stateA[key] = typeof next === 'function' ? next(stateA[key]) : next;
        },
        call: callA,
        capabilitiesRef: { current: stateA.capabilities },
      };
      const runA = vi.fn(async (_op, job, onSuccess) => {
        const res = await job();
        onSuccess(res);
      });
      const actionsA = createTestbenchActions(sessionA, { run: runA });

      actionsA.buildTestbenchEcu();
      await vi.waitFor(() => expect(stateA.testbenchSnapshot).toEqual(freshStopped));
      expect(stateA.testbenchBuildLog).toBe('managed build ok');
      expect(stateA.testbenchError).toBeNull();
      expect(stateA.generated).toBeNull();
      expect(stateA.built).toBeNull();
      expect(stateA.virtualResult).toBeNull();
      expect(stateA.stages.generate.state).toBe('pending');
      expect(stateA.stages.build.state).toBe('pending');
      expect(stateA.stages.virtual.state).toBe('pending');

      let railStatus = computeTestbenchRailStatus(stateA);
      expect(railStatus).toMatchObject({
        state: 'stopped',
        ecuRunning: false,
      });

      actionsA.startVirtualEcu();
      await vi.waitFor(() => expect(stateA.testbenchSnapshot?.state).toBe('running'));
      expect(stateA.stages.generate.state).toBe('pending');
      expect(stateA.stages.build.state).toBe('pending');
      expect(stateA.stages.virtual.state).toBe('pending');
      expect(stateA.built).toBeNull();

      railStatus = computeTestbenchRailStatus(stateA);
      expect(railStatus).toMatchObject({
        state: 'running',
        ecuRunning: true,
      });

      await actionsA.refreshTestbenchStatus();
      expect(callA).toHaveBeenCalledWith('testbench_status');
      expect(stateA.stages.generate.state).toBe('pending');
      expect(stateA.stages.build.state).toBe('pending');
      expect(stateA.stages.virtual.state).toBe('pending');
      expect(stateA.built).toBeNull();

      actionsA.stopVirtualEcu();
      await vi.waitFor(() => expect(stateA.testbenchSnapshot?.state).toBe('stopped'));
      expect(stateA.stages.generate.state).toBe('pending');
      expect(stateA.stages.build.state).toBe('pending');
      expect(stateA.stages.virtual.state).toBe('pending');
      expect(stateA.built).toBeNull();

      railStatus = computeTestbenchRailStatus(stateA);
      expect(railStatus).toMatchObject({
        state: 'stopped',
        ecuRunning: false,
      });

      // Returning to Source Delivery shows honest Not run pills (never green Done) and consistent Build disablement.
      const deliveryController = withCommands({
        ...stateA,
        native: true,
        unapplied: false,
        actionReason: () => '',
      });
      const deliveryView = render(
        React.createElement(IntegrationDelivery, { controller: deliveryController, active: true }),
      );
      expect(
        deliveryView.container.querySelector('[data-stage="Generate"]')?.textContent,
      ).toContain(translate('shell.stage.pending'));
      expect(deliveryView.container.querySelector('[data-stage="Build"]')?.textContent).toContain(
        translate('shell.stage.pending'),
      );
      expect(
        deliveryView.container.querySelector('[data-stage="Host verification"]')?.textContent,
      ).toContain(translate('shell.stage.pending'));
      expect(deliveryView.queryByTestId('delivery-open-testbench')).toBeNull();
      const buildButton = deliveryView.getByRole('button', { name: translate('action.build') });
      expect(buildButton.getAttribute('aria-disabled')).toBe('true');
      expect(deliveryView.container.textContent).toContain(translate('shell.reason.generateFirst'));
      deliveryView.unmount();

      // Scenario B: formal delivery already has an outdated built artifact with stale stages ->
      // managed testbench build/start/stop/refresh must preserve the formal artifact & stale stages
      // (never flipping stale formal delivery to done or overwriting built with managed sandbox path).
      const formalGenerated = { outputDirectory: '/user/delivery/src', files: ['Rte.c'] };
      const formalBuilt = {
        binaryPath: '/user/delivery/build/ecu_host_batch',
        log: 'formal build log',
      };
      const formalVerified = { passed: true, log: 'formal verify log' };
      const stateB = {
        ...mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          ecuOutputDirectory: '/user/delivery/src',
          buildDirectory: '/user/delivery/build',
          stages: {
            save: { state: 'done', detail: message('workflow.stage.projectSaved') },
            validate: { state: 'stale', detail: message('controller.stage.editedValidate') },
            generate: { state: 'stale', detail: message('controller.stage.editedGenerate') },
            build: { state: 'stale', detail: message('controller.stage.editedBuild') },
            virtual: { state: 'stale', detail: message('controller.stage.editedVirtual') },
          },
          generated: formalGenerated,
          built: formalBuilt,
          virtualResult: formalVerified,
          testbenchSnapshot: null,
          testbenchBuildLog: '',
          testbenchError: null,
          testbenchRejection: null,
        }),
      };
      const sessionB = {
        state: stateB,
        stateRef: { current: stateB },
        patchState: (patch) => Object.assign(stateB, patch),
        field: (key) => (next) => {
          stateB[key] = typeof next === 'function' ? next(stateB[key]) : next;
        },
        call: callA,
        capabilitiesRef: { current: stateB.capabilities },
      };
      const actionsB = createTestbenchActions(sessionB, { run: runA });

      actionsB.buildTestbenchEcu();
      await vi.waitFor(() => expect(stateB.testbenchSnapshot).toEqual(freshStopped));
      actionsB.startVirtualEcu();
      await vi.waitFor(() => expect(stateB.testbenchSnapshot?.state).toBe('running'));
      await actionsB.refreshTestbenchStatus();
      actionsB.stopVirtualEcu();
      await vi.waitFor(() => expect(stateB.testbenchSnapshot?.state).toBe('stopped'));

      expect(stateB.generated).toBe(formalGenerated);
      expect(stateB.built).toBe(formalBuilt);
      expect(stateB.virtualResult).toBe(formalVerified);
      expect(stateB.stages.generate.state).toBe('stale');
      expect(stateB.stages.build.state).toBe('stale');
      expect(stateB.stages.virtual.state).toBe('stale');

      // Activity bar ECU status reflects the fresh managed testbench even while formal delivery is stale.
      const railStatusB = computeTestbenchRailStatus(stateB);
      expect(railStatusB).toMatchObject({
        state: 'stopped',
        ecuRunning: false,
      });
    } finally {
      previewLanguage('system');
    }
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

  test('trace cursors use event identity, exact signed milliseconds and no samples in gaps', () => {
    const sample = runningSnapshot().traces[0];
    const traces = [100, 101, 101, 1100].map((epochMs, index) => ({
      ...sample,
      id: index + 1,
      epochMs,
    }));
    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({ traces }),
      testbenchBuildGeneration: 1,
    });
    const view = render(React.createElement(TestbenchView, { controller }));
    const instrument = view.container.querySelector('.tb-instrument');
    const values = () =>
      Array.from(instrument.querySelectorAll('strong'), (node) => node.textContent);
    const pins = view.getByTestId('tb-trace-list').querySelectorAll('.tb-pin');
    const times = view.getByTestId('tb-trace-list').querySelectorAll('.tb-time');
    expect(
      view.container.querySelectorAll('.autra-btn-primary,.autra-btn-danger').length,
    ).toBeLessThanOrEqual(1);
    expect(values()).toEqual(['0x321', '1100 ms', '—']);
    expect(instrument.querySelector('path,polyline,polygon')).toBeNull();
    const events = instrument.querySelectorAll("line[data-event='Tx']");
    expect(Array.from(events, (e) => e.getAttribute('x1'))).toEqual(['100%', '0.1%', '0.1%', '0%']);
    for (const event of events) expect(event.getAttribute('x1')).toBe(event.getAttribute('x2'));
    fireEvent.click(pins[2]);
    expect(values()[2]).toBe('+999 ms');
    expect(instrument.querySelector('.tb-reference').getAttribute('x1')).toBe('0.1%');
    fireEvent.click(times[3]);
    expect(values()).toEqual(['0x321', '100 ms', '-1 ms']);
    expect(instrument.querySelector('.tb-current').getAttribute('x1')).toBe('0%');
    fireEvent.click(pins[0]);
    expect(values()[2]).toBe('-1000 ms');
    expect(pins[2].getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(pins[0]);
    expect(values()[2]).toBe('—');
    expect(instrument.querySelector('.tb-reference')).toBeNull();
    fireEvent.click(times[1]);
    fireEvent.click(pins[2]);
    expect(values()[2]).toBe('+0 ms');
    view.rerender(
      React.createElement(TestbenchView, {
        controller: { ...controller, testbenchBuildGeneration: 2 },
      }),
    );
    expect(values()).toEqual(['0x321', '1100 ms', '—']);
    view.rerender(
      React.createElement(TestbenchView, {
        controller: { ...controller, testbenchClearedBeforeId: 4 },
      }),
    );
    expect(view.container.querySelector('.tb-instrument')).toBeNull();
  });

  describe('trace cursor lifetime', () => {
    function mountCapture() {
      const sample = runningSnapshot().traces[0];
      const traces = [1010, 1100, 1110].map((epochMs, i) => ({
        ...sample,
        id: i + 1,
        epochMs,
        kind: i ? 'uds_request' : 'can',
      }));
      const controller = mockController({
        workspace: mockWorkspace({ dirty: false }),
        projection: mockProjection({ projectPath: '/a.autra' }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        testbenchSnapshot: runningSnapshot({ sessionId: 'A', traces }),
        testbenchBuildGeneration: 1,
      });
      const view = render(React.createElement(TestbenchView, { controller }));
      const click = (selector, index = 0) =>
        fireEvent.click(view.container.querySelectorAll(selector)[index]);
      const update = (snapshot, patch = {}) =>
        view.rerender(
          React.createElement(TestbenchView, {
            controller: {
              ...controller,
              ...patch,
              testbenchSnapshot: { ...controller.testbenchSnapshot, ...snapshot },
            },
          }),
        );
      const readings = () =>
        Array.from(view.container.querySelectorAll('.tb-readings strong'), (el) => el.textContent);
      click('.tb-time', 2);
      click('.tb-pin', 1);
      expect(readings().slice(1)).toEqual(['1010 ms', '-90 ms']);
      return { view, click, update, readings, traces, controller };
    }
    test('filters suspend locked readings without moving either cursor and allow explicit resume', () => {
      const { view, readings } = mountCapture();
      const press = (key) =>
        fireEvent.click(view.getByRole('button', { name: translate('editor.testbench.' + key) }));
      expect(view.getByText(translate('editor.testbench.locked'))).toBeTruthy();
      press('filterUds');
      expect(view.getByText(translate('editor.testbench.lockedHidden'))).toBeTruthy();
      expect(readings()).toEqual(['—', '—', '—']);
      expect(view.container.querySelector('.tb-current')).toBeNull();
      expect(view.container.querySelector('.tb-reference')).toBeTruthy();
      press('filterAll');
      expect(readings().slice(1)).toEqual(['1010 ms', '-90 ms']);
      press('filterUds');
      press('resume');
      expect(view.getByText(translate('editor.testbench.following'))).toBeTruthy();
      expect(readings().slice(1)).toEqual(['1110 ms', '+10 ms']);
    });
    test.each([{ sessionId: 'B' }, { sessionId: 'A' }])(
      'stop retains measurements, new capture or project resets reused IDs %o',
      ({ sessionId }) => {
        const { update, readings, view } = mountCapture();
        update({ state: 'stopped' });
        expect(readings()[2]).toBe('-90 ms');
        update(
          { sessionId },
          sessionId === 'A' ? { projection: mockProjection({ projectPath: '/b.autra' }) } : {},
        );
        expect(readings().slice(1)).toEqual(['1110 ms', '—']);
        expect(view.container.querySelector('.tb-reference')).toBeNull();
      },
    );
    test('ring eviction expires each cursor independently and reappearing IDs stay unselected', () => {
      const { update, readings, traces } = mountCapture();
      update({ traces: traces.slice(1) });
      expect(readings().slice(1)).toEqual(['1110 ms', '+10 ms']);
      update({ traces: traces.slice(2) });
      update({ traces });
      expect(readings().slice(1)).toEqual(['1110 ms', '—']);
    });
    test('a second timestamp click resumes latest, and clear resets both cursors before the next snapshot', () => {
      const { click, view, readings, controller, update, traces } = mountCapture();
      click('.tb-time', 2);
      expect(readings()[2]).toBe('+10 ms');
      click('.tb-time', 2);
      fireEvent.click(
        view.getByRole('button', { name: translate('editor.testbench.clearTraces') }),
      );
      expect(controller.clearTestbenchTraces).toHaveBeenCalledOnce();
      expect(readings().slice(1)).toEqual(['1110 ms', '—']);
      update({ traces: [] });
      expect(view.container.querySelector('.tb-instrument')).toBeNull();
      update({ traces });
      expect(readings()[2]).toBe('—');
    });
    test('uppercase LIN directions map to the same event and row tokens as CAN', () => {
      const { view, update, traces } = mountCapture();
      update({
        traces: ['RX', 'TX'].map((direction, i) => ({
          ...traces[i],
          kind: 'lin',
          direction,
          lin: { frameId: i },
        })),
      });
      for (const [dir, label] of [
        ['rx', 'Rx'],
        ['tx', 'Tx'],
      ]) {
        expect(view.container.querySelector('.tb-col-dir.tb-dir-' + dir).textContent).toBe(
          dir.toUpperCase(),
        );
        expect(view.container.querySelector(`line[data-event="${label}"]`)).toBeTruthy();
      }
    });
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
      integrationInspection: inspectionFromCatalog(sampleCatalog),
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
    const jumpBtn = within(getByTestId('tb-trace-list')).getByRole('button', {
      name: translate('editor.testbench.jumpBitGrid'),
    });
    fireEvent.click(jumpBtn);
    expect(stoppedRetained.openDocument).toHaveBeenCalledWith({ kind: 'communication' });
  });

  test('Issue #946: supports FLOAT32, UINT8_N, BOOLEAN, and ComSignalGroup in stimulus, live preview, validation, and watch table', () => {
    const typedRxFrame = {
      id: '/CanIf/TypedRxPdu',
      name: 'TypedSensorRx',
      framePath: '/Frames/TypedSensorRx',
      canIfPdu: '/CanIf/TypedRxPdu',
      channelId: 0,
      channelName: 'CAN0',
      direction: 'rx',
      canId: 0x340,
      extended: false,
      fd: true,
      acceptsFd: true,
      dlc: 16,
      pduLength: 16,
      frameOffset: 0,
      unusedByte: 0x00,
      periodMs: 10,
      gatewayTargetChannel: null,
      gatewayTargetCanId: null,
      signals: [
        {
          id: '/Com/TempF32',
          name: 'TempF32',
          comSignalPath: '/Com/TempF32',
          framePath: '/Frames/TypedSensorRx',
          startBit: 0,
          bitLength: 32,
          bigEndian: false,
          signed: false,
          nativeType: 'float32',
          signalKind: 'float32',
          signalGroup: 'SensorGroup',
          initialValue: 0x3fc00000,
          initialFloat: 1.5,
          initialBytesHex: null,
          minValue: 0,
          maxValue: 0,
        },
        {
          id: '/Com/EnableBool',
          name: 'EnableBool',
          comSignalPath: '/Com/EnableBool',
          framePath: '/Frames/TypedSensorRx',
          startBit: 32,
          bitLength: 8,
          bigEndian: false,
          signed: false,
          nativeType: 'boolean',
          signalKind: 'boolean',
          signalGroup: 'SensorGroup',
          initialValue: 0,
          initialFloat: null,
          initialBytesHex: null,
          minValue: 0,
          maxValue: 1,
        },
        {
          id: '/Com/CalibBlob',
          name: 'CalibBlob',
          comSignalPath: '/Com/CalibBlob',
          framePath: '/Frames/TypedSensorRx',
          startBit: 64, // byte 8..13 (6 bytes > 32 bits!)
          bitLength: 48,
          bigEndian: false,
          signed: false,
          nativeType: 'uint8_n',
          signalKind: 'uint8_n',
          signalGroup: 'SensorGroup',
          initialValue: 0,
          initialFloat: null,
          initialBytesHex: '01 A2 FF 3C 10 20',
          minValue: 0,
          maxValue: 0,
        },
      ],
    };

    // 1) Pure codec helpers: FLOAT32 LE/BE, UINT8_N > 4 bytes, BOOLEAN
    expect(signalByteIndices(typedRxFrame, typedRxFrame.signals[2])).toEqual([
      8, 9, 10, 11, 12, 13,
    ]);
    expect(parseFloat32Input('-12.75')).toMatchObject({
      ok: true,
      value: -12.75,
      hex: '0xC14C0000',
    });
    expect(parseFloat32Input('NaN').ok).toBe(false);
    expect(parseFloat32Input('Infinity').ok).toBe(false);
    expect(parseFloat32Input('-Infinity').ok).toBe(false);
    expect(parseFloat32Input('1e40').ok).toBe(false);

    const previewDefault = previewEncodedPayloadHex(typedRxFrame, {});
    expect(previewDefault.split(' ').slice(0, 5)).toEqual(['00', '00', 'C0', '3F', '00']);
    expect(previewDefault.split(' ').slice(8, 14)).toEqual(['01', 'A2', 'FF', '3C', '10', '20']);

    // Big-endian FLOAT32 at startBit 7: -12.75 -> C1 4C 00 00
    const beFloatFrame = {
      ...typedRxFrame,
      dlc: 8,
      pduLength: 8,
      fd: false,
      signals: [{ ...typedRxFrame.signals[0], startBit: 7, bigEndian: true }],
    };
    expect(
      previewEncodedPayloadHex(beFloatFrame, { '/Com/TempF32': '-12.75' }).split(' ').slice(0, 4),
    ).toEqual(['C1', '4C', '00', '00']);

    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({
        catalog: { ...sampleCatalog, frames: [typedRxFrame] },
        signals: [
          {
            signalId: '/Com/TempF32',
            signalName: 'TempF32',
            frameId: '/CanIf/TypedRxPdu',
            frameName: 'TypedSensorRx',
            channelId: 0,
            channelName: 'CAN0',
            direction: 'rx',
            signalKind: 'float32',
            signalGroup: 'SensorGroup',
            rawValue: 0xc14c0000,
            floatValue: -12.75,
            bytesHex: null,
            boolValue: null,
            displayValue: '-12.75',
            hexValue: '0xC14C0000',
            nativeType: 'float32',
            updatedEpochMs: 30,
          },
          {
            signalId: '/Com/EnableBool',
            signalName: 'EnableBool',
            frameId: '/CanIf/TypedRxPdu',
            frameName: 'TypedSensorRx',
            channelId: 0,
            channelName: 'CAN0',
            direction: 'rx',
            signalKind: 'boolean',
            signalGroup: 'SensorGroup',
            rawValue: 1,
            floatValue: null,
            bytesHex: null,
            boolValue: true,
            displayValue: 'TRUE',
            hexValue: '0x01',
            nativeType: 'boolean',
            updatedEpochMs: 30,
          },
          {
            signalId: '/Com/CalibBlob',
            signalName: 'CalibBlob',
            frameId: '/CanIf/TypedRxPdu',
            frameName: 'TypedSensorRx',
            channelId: 0,
            channelName: 'CAN0',
            direction: 'rx',
            signalKind: 'uint8_n',
            signalGroup: 'SensorGroup',
            rawValue: 0,
            floatValue: null,
            bytesHex: '01 A2 FF 3C 10 20',
            boolValue: null,
            displayValue: '01 A2 FF 3C 10 20',
            hexValue: '01 A2 FF 3C 10 20',
            nativeType: 'uint8_n',
            updatedEpochMs: 30,
          },
        ],
      }),
    });

    const { getByTestId, queryByTestId, getByLabelText } = render(
      React.createElement(TestbenchView, { controller }),
    );

    // 2) No integer range sliders for float32, boolean, or uint8_n; group badges visible
    const floatRow = getByTestId('tb-signal-row-TempF32');
    const boolRow = getByTestId('tb-signal-row-EnableBool');
    const blobRow = getByTestId('tb-signal-row-CalibBlob');
    expect(floatRow.querySelector('input[type="range"]')).toBeNull();
    expect(boolRow.querySelector('input[type="range"]')).toBeNull();
    expect(blobRow.querySelector('input[type="range"]')).toBeNull();
    expect(floatRow.querySelector('[data-signal-group-badge="SensorGroup"]')).not.toBeNull();
    expect(boolRow.querySelector('[data-signal-group-badge="SensorGroup"]')).not.toBeNull();
    expect(blobRow.querySelector('[data-signal-group-badge="SensorGroup"]')).not.toBeNull();

    // 3) Rejects NaN / Infinity and wrong uint8_n byte length inline, disabling Send
    const floatInput = getByLabelText('TempF32 value');
    fireEvent.change(floatInput, { target: { value: 'NaN' } });
    expect(getByTestId('tb-signal-error-TempF32')).not.toBeNull();
    expect(getByTestId('tb-send-can-btn').disabled).toBe(true);

    fireEvent.change(floatInput, { target: { value: '-12.75' } });
    expect(queryByTestId('tb-signal-error-TempF32')).toBeNull();

    const blobInput = getByLabelText('CalibBlob value');
    fireEvent.change(blobInput, { target: { value: 'AA BB' } });
    expect(getByTestId('tb-bytes-count-CalibBlob').textContent).toBe('2 / 6 B');
    expect(getByTestId('tb-signal-error-CalibBlob')).not.toBeNull();
    expect(getByTestId('tb-send-can-btn').disabled).toBe(true);

    fireEvent.change(blobInput, { target: { value: 'AA BB CC DD EE FF' } });
    expect(getByTestId('tb-bytes-count-CalibBlob').textContent).toBe('6 / 6 B');
    expect(queryByTestId('tb-signal-error-CalibBlob')).toBeNull();

    // Toggle BOOLEAN to TRUE and dispatch typed CAN stimulus
    fireEvent.click(getByTestId('tb-bool-true-EnableBool'));
    expect(getByTestId('tb-send-can-btn').disabled).toBe(false);
    fireEvent.click(getByTestId('tb-send-can-btn'));
    expect(controller.sendVirtualEcuCan).toHaveBeenCalledWith(
      expect.objectContaining({
        frameId: '/CanIf/TypedRxPdu',
        typedSignalValues: {
          '/Com/TempF32': { kind: 'float32', value: -12.75 },
          '/Com/EnableBool': { kind: 'boolean', value: true },
          '/Com/CalibBlob': { kind: 'uint8_n', value: 'AA BB CC DD EE FF' },
        },
      }),
    );

    // 4) Decoded signals watch table renders formatted float, boolean pill, hex bytes, and group badges
    fireEvent.click(getByTestId('tb-tab-signals'));
    const table = getByTestId('tb-signal-table');
    expect(table.textContent).toContain('-12.75');
    expect(table.textContent).toContain('0xC14C0000');
    expect(table.textContent).not.toContain('3242983424');
    expect(table.textContent).toContain('TRUE');
    expect(table.textContent).toContain('01 A2 FF 3C 10 20');
    expect(table.querySelectorAll('[data-signal-group-badge="SensorGroup"]')).toHaveLength(3);
  });

  test('renders runtime snapshot, fault injection, trace replay, and virtual bus bridge controls without native selects', () => {
    const controller = mockController({
      workspace: mockWorkspace({ name: 'BridgeBenchEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      testbenchSnapshot: runningSnapshot({
        epochMs: 420,
        catalog: {
          ...sampleCatalog,
          frames: [
            {
              ...sampleCatalog.frames[0],
              timeoutMs: 100,
              firstTimeoutMs: 150,
            },
            sampleCatalog.frames[1],
          ],
          osTasks: [
            {
              name: 'EcuOwnerTask',
              priority: 10,
              kind: 'EXTENDED',
              periodMs: 10,
              entityCount: 3,
              entities: ['Com_MainFunctionRx', 'Com_MainFunctionTx', 'Dcm_MainFunction'],
            },
          ],
          counterTickMs: 1,
        },
        runtimeObservation: {
          epochMs: 420,
          tickCount: 420,
          osTasks: [
            {
              name: 'EcuOwnerTask',
              priority: 10,
              kind: 'EXTENDED',
              periodMs: 10,
              entityCount: 3,
              estimatedCycles: 42,
              entities: ['Com_MainFunctionRx', 'Com_MainFunctionTx', 'Dcm_MainFunction'],
            },
          ],
          rxTimeouts: [
            {
              frameId: '/CanIf/RxPdu',
              frameName: 'IngressRxFrame',
              channelId: 0,
              channelName: 'CAN0',
              canId: 0x320,
              extended: false,
              timeoutMs: 100,
              firstTimeoutMs: 150,
              muted: false,
              lastRxEpochMs: 300,
              elapsedSinceRxMs: 120,
              timedOut: true,
            },
          ],
          dtcSummary: {
            available: true,
            queriedEpochMs: 420,
            confirmedCount: 1,
            pendingCount: 0,
            totalConfigured: 1,
            activeDtcs: [
              {
                dtc: 0xd10000,
                dtcHex: '0xD10000',
                statusByte: 0x09,
                eventName: 'COM_E_TIMEOUT',
              },
            ],
          },
          mutedRxFrames: [],
        },
        bridgeStatus: {
          running: false,
          transport: null,
          endpoint: null,
          channelId: 0,
          tickMs: 10,
          connectedClients: 0,
          rxFrames: 0,
          txFrames: 0,
          droppedFrames: 0,
          lastError: null,
        },
        lastReplaySummary: {
          format: 'asc',
          sourceLabel: 'sample.asc',
          totalFrames: 64,
          dispatchedFrames: 60,
          mutedFrames: 4,
          rejectedFrames: 0,
          txFrames: 58,
          segmentsExecuted: 2,
          startEpochMs: 0,
          endEpochMs: 420,
          durationMs: 420,
        },
      }),
    });

    const { container, getByTestId } = render(React.createElement(TestbenchView, { controller }));
    expect(container.querySelectorAll('select')).toHaveLength(0);

    // 1. Runtime status snapshot shows OS task schedule, DTC summary, and Rx timeout watch
    expect(getByTestId('tb-rt-os-card').textContent).toContain('EcuOwnerTask');
    expect(getByTestId('tb-rt-os-card').textContent).toContain('42');
    expect(getByTestId('tb-rt-dtc-summary').textContent).toContain('0xD10000');
    expect(getByTestId('tb-rt-timeout-IngressRxFrame').textContent).toContain('120/100 ms');

    fireEvent.click(getByTestId('tb-rt-refresh-dtc-btn'));
    expect(controller.refreshVirtualEcuDtcs).toHaveBeenCalledTimes(1);

    // 2. Fault injection panel starts collapsed with summary badge; expand before interacting
    expect(getByTestId('tb-fault-panel').getAttribute('data-collapsed')).toBe('true');
    expect(getByTestId('tb-fault-toggle').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(getByTestId('tb-fault-toggle'));
    expect(getByTestId('tb-fault-panel').getAttribute('data-collapsed')).toBeNull();
    expect(getByTestId('tb-fault-toggle').getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(getByTestId('tb-fault-mute-btn-IngressRxFrame'));
    expect(controller.setVirtualEcuRxMute).toHaveBeenCalledWith({
      frameId: '/CanIf/RxPdu',
      muted: true,
      advanceMs: null,
    });

    fireEvent.click(getByTestId('tb-fault-timeout-btn-IngressRxFrame'));
    expect(controller.setVirtualEcuRxMute).toHaveBeenCalledWith({
      frameId: '/CanIf/RxPdu',
      muted: true,
      advanceMs: 120,
    });

    fireEvent.click(getByTestId('tb-fault-busoff-btn-CAN0'));
    expect(controller.setVirtualEcuChannelMode).toHaveBeenCalledWith(0, 'BUS_OFF');

    // 3. Segmented trace replay & real-time bridge panel starts collapsed with summary pills; expand before interacting
    expect(getByTestId('tb-bridge-replay-panel').getAttribute('data-collapsed')).toBe('true');
    expect(getByTestId('tb-bridge-toggle').getAttribute('aria-expanded')).toBe('false');
    expect(getByTestId('tb-bridge-protocol-pill').textContent).toBe('TCP/JSONL');
    expect(getByTestId('tb-bridge-replay-pill').textContent).toContain('60');
    fireEvent.click(getByTestId('tb-bridge-toggle'));
    expect(getByTestId('tb-bridge-replay-panel').getAttribute('data-collapsed')).toBeNull();
    expect(getByTestId('tb-bridge-toggle').getAttribute('aria-expanded')).toBe('true');

    expect(getByTestId('tb-replay-summary').textContent).toContain('sample.asc');
    fireEvent.change(getByTestId('tb-replay-textarea'), {
      target: {
        value: '{"timestamp_ms":0,"channel":0,"can_id":"0x320","data":"01 02 03 04"}',
      },
    });
    fireEvent.click(getByTestId('tb-replay-run-btn'));
    expect(controller.replayVirtualEcuTrace).toHaveBeenCalledWith(
      expect.objectContaining({
        format: 'auto',
        chunkSpanMs: 500,
        maxFramesPerChunk: 128,
      }),
    );

    fireEvent.click(getByTestId('tb-bridge-start-btn'));
    expect(controller.startVirtualEcuBridge).toHaveBeenCalledWith({
      transport: 'tcp_jsonl',
      endpoint: '127.0.0.1:19520',
      channelId: 0,
      tickMs: 10,
    });
  });

  test('UDS 0x28 CommunicationControl, 0x11 ECUReset, and 0x10 02 Bootloader handoff keep 5 tabs, zero native selects, and decode responses', async () => {
    previewLanguage('zh-CN');
    try {
      const configuredCatalog = {
        ...sampleCatalog,
        diagnostic: {
          ...sampleCatalog.diagnostic,
          supportedServices: [0x10, 0x11, 0x22, 0x28, 0x3e],
          communicationControl: {
            enabled: true,
            controlTypes: [0x00, 0x01, 0x02, 0x03],
            communicationTypes: [0x01, 0x02, 0x03],
            subnets: [0x00, 0x02, 0x0f],
            sessions: [0x03],
            securityLevels: [],
            subfunctionAccess: [
              { subfunction: 0x00, sessions: [], securityLevels: [] },
              { subfunction: 0x01, sessions: [], securityLevels: [1] },
              { subfunction: 0x02, sessions: [0x01], securityLevels: [] },
              { subfunction: 0x03, sessions: [], securityLevels: [] },
            ],
          },
          ecuReset: {
            enabled: true,
            resetTypes: [
              {
                resetType: 0x01,
                name: 'HardReset',
                responseTiming: 'after_reset',
                sessions: [],
                securityLevels: [],
              },
              {
                resetType: 0x03,
                name: 'SoftReset',
                responseTiming: 'before_reset',
                sessions: [],
                securityLevels: [],
              },
            ],
            sessions: [],
            securityLevels: [],
          },
          programmingSession: {
            enabled: true,
            bootType: 'oem_boot',
            responseTiming: 'after_reset',
            sessions: [],
            securityLevels: [],
          },
        },
      };

      const history = [
        {
          epochMs: 220,
          requestHex: '10 02',
          responseHex: '50 02 00 32 01 F4',
          status: 'positive',
          serviceId: 0x10,
          responseSid: 0x50,
          did: null,
          didHex: null,
          didDataHex: null,
          didDecodedU32: null,
          sessionId: 0x02,
          p2Ms: 50,
          p2StarMs: 5000,
          routineIdHex: null,
          routineSubfunction: null,
          routineStatusHex: null,
          securitySeedLevel: null,
          securitySeedHex: null,
          securityUnlockedLevel: null,
          dtcSubfunction: null,
          dtcStatusAvailabilityMask: null,
          dtcCount: null,
          dtcRecords: [],
          dtcSnapshot: null,
          dtcSettingOn: null,
          commControlType: null,
          commControlCommType: null,
          commControlSubnet: null,
          ecuResetType: null,
          powerDownTime: null,
          bootloaderHandoffReady: true,
          rcrrpCount: 0,
          nrcCode: null,
          nrcName: null,
          nrcDescriptionZh: null,
          nrcDescriptionEn: null,
          frameCount: 1,
        },
        {
          epochMs: 180,
          requestHex: '11 04',
          responseHex: '51 04 1E',
          status: 'positive',
          serviceId: 0x11,
          responseSid: 0x51,
          did: null,
          didHex: null,
          didDataHex: null,
          didDecodedU32: null,
          sessionId: null,
          p2Ms: null,
          p2StarMs: null,
          routineIdHex: null,
          routineSubfunction: null,
          routineStatusHex: null,
          securitySeedLevel: null,
          securitySeedHex: null,
          securityUnlockedLevel: null,
          dtcSubfunction: null,
          dtcStatusAvailabilityMask: null,
          dtcCount: null,
          dtcRecords: [],
          dtcSnapshot: null,
          dtcSettingOn: null,
          commControlType: null,
          commControlCommType: null,
          commControlSubnet: null,
          ecuResetType: 0x04,
          powerDownTime: 30,
          bootloaderHandoffReady: null,
          rcrrpCount: 0,
          nrcCode: null,
          nrcName: null,
          nrcDescriptionZh: null,
          nrcDescriptionEn: null,
          frameCount: 1,
        },
        {
          epochMs: 140,
          requestHex: '28 03 23',
          responseHex: '68 03',
          status: 'positive',
          serviceId: 0x28,
          responseSid: 0x68,
          did: null,
          didHex: null,
          didDataHex: null,
          didDecodedU32: null,
          sessionId: null,
          p2Ms: null,
          p2StarMs: null,
          routineIdHex: null,
          routineSubfunction: null,
          routineStatusHex: null,
          securitySeedLevel: null,
          securitySeedHex: null,
          securityUnlockedLevel: null,
          dtcSubfunction: null,
          dtcStatusAvailabilityMask: null,
          dtcCount: null,
          dtcRecords: [],
          dtcSnapshot: null,
          dtcSettingOn: null,
          commControlType: 0x03,
          commControlCommType: 0x03,
          commControlSubnet: 0x02,
          ecuResetType: null,
          powerDownTime: null,
          bootloaderHandoffReady: null,
          rcrrpCount: 0,
          nrcCode: null,
          nrcName: null,
          nrcDescriptionZh: null,
          nrcDescriptionEn: null,
          frameCount: 1,
        },
      ];

      const controller = mockController({
        workspace: mockWorkspace({ dirty: false }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        projection: mockProjection(),
        testbenchUdsHistory: history,
        testbenchSnapshot: runningSnapshot({
          activeSession: 0x01,
          activeSecurityLevel: 0,
          catalog: configuredCatalog,
          lastUds: history[0],
        }),
      });

      const view = render(React.createElement(TestbenchView, { controller }));
      expect(view.container.querySelectorAll('select')).toHaveLength(0);

      // Strictly preserves the 5-tab UDS console layout
      const tabButtons = view.container.querySelectorAll('[data-testid^="tb-uds-tab-"]');
      expect(tabButtons).toHaveLength(5);

      // Active session is Default (0x01) while 0x28 requires Extended (0x03): hint shown, send button remains clickable for NRC testing
      expect(view.getByTestId('tb-cc-precond-hint')).toBeTruthy();
      expect(view.getByTestId('tb-uds-28-send').disabled).toBe(false);

      // Select Specific subnet #2 (0x02) -> send 28 03 23
      await chooseSelectOption(
        view.getByLabelText(translate('editor.testbench.ccSubnetLabel')),
        '2',
      );
      fireEvent.click(view.getByTestId('tb-uds-28-send'));
      expect(controller.sendVirtualEcuUds).toHaveBeenCalledWith({
        requestHex: '28 03 23',
        label: 'CommunicationControl 0x03 DisableRxAndTx',
      });

      // Enable SPRMIB and send 0x10 02 + 0x11 03 SoftReset
      fireEvent.click(view.getByTestId('tb-uds-sprmib'));
      fireEvent.click(view.getByTestId('tb-uds-10-02'));
      expect(controller.sendVirtualEcuUds).toHaveBeenCalledWith({
        requestHex: '10 82',
        label: 'Programming Session',
      });

      await chooseSelectOption(
        view.getByLabelText(translate('editor.testbench.resetTypeLabel')),
        '3',
      );
      fireEvent.click(view.getByTestId('tb-uds-11-send'));
      expect(controller.sendVirtualEcuUds).toHaveBeenCalledWith({
        requestHex: '11 83',
        label: 'ECUReset SoftReset',
      });

      // Inline card status echoes show latest 0x68 & 0x50 02 Bootloader handoff
      expect(view.getByTestId('tb-cc-last-result').textContent).toContain('0x68');
      expect(view.getByTestId('tb-cc-last-result').textContent).toContain('Subnet #2');
      expect(view.getByTestId('tb-boot-last-result').textContent).toContain('0x50 02');
      expect(view.getByTestId('tb-boot-status-text').textContent).toContain(
        translate('editor.testbench.bootReadyBadge'),
      );

      // UDS detail monitor decodes 0x50 02 Bootloader handoff, 0x51 + powerDownTime, and 0x68
      fireEvent.click(view.getByTestId('tb-tab-uds'));
      expect(view.getByTestId('tb-uds-decoded-boot-ready').textContent).toContain('0x02');
      expect(view.getByTestId('tb-uds-decoded-ecu-reset').textContent).toContain('30 s');
      expect(view.getByTestId('tb-uds-decoded-comm-control').textContent).toContain(
        '0x03 DisableRxAndTx',
      );
      expect(view.getByTestId('tb-uds-decoded-comm-control').textContent).toContain('Subnet #2');
    } finally {
      previewLanguage('system');
    }
  });

  test.each(['zh-CN', 'en'])(
    '%s honestly disables unconfigured 0x28, 0x11, and 0x10 02 controls with visible reasons',
    (language) => {
      previewLanguage(language);
      try {
        const disabledCatalog = {
          ...sampleCatalog,
          diagnostic: {
            ...sampleCatalog.diagnostic,
            supportedServices: [0x10, 0x3e, 0x22],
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
          },
        };
        const controller = mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          projection: mockProjection(),
          testbenchSnapshot: runningSnapshot({ catalog: disabledCatalog }),
        });

        const view = render(React.createElement(TestbenchView, { controller }));
        expect(view.container.querySelectorAll('select')).toHaveLength(0);
        expect(view.getByTestId('tb-uds-10-02').disabled).toBe(true);
        expect(view.getByTestId('tb-uds-boot-10-02').disabled).toBe(true);
        expect(view.getByTestId('tb-uds-28-send').disabled).toBe(true);
        expect(view.getByTestId('tb-uds-11-send').disabled).toBe(true);
        expect(view.getByTestId('tb-cc-not-configured').textContent).toBe(
          translate('editor.testbench.ccNotConfigured'),
        );
        expect(view.getByTestId('tb-prog-not-configured').textContent).toBe(
          translate('editor.testbench.progNotConfigured'),
        );
        expect(view.getByTestId('tb-reset-not-configured').textContent).toBe(
          translate('editor.testbench.resetNotConfigured'),
        );
      } finally {
        previewLanguage('system');
      }
    },
  );

  test('fault and bridge panels default collapsed with summary capsules, persist user toggle state, and fall back safely when storage throws', () => {
    previewLanguage('zh-CN');
    try {
      const controller = mockController({
        workspace: mockWorkspace({ dirty: false }),
        capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
        projection: mockProjection(),
        testbenchSnapshot: runningSnapshot({
          channelModes: { 0: 'BUS_OFF' },
          runtimeObservation: {
            epochMs: 250,
            tickCount: 250,
            osTasks: [],
            rxTimeouts: [],
            dtcSummary: {
              available: false,
              queriedEpochMs: null,
              confirmedCount: 0,
              pendingCount: 0,
              totalConfigured: 0,
              activeDtcs: [],
            },
            mutedRxFrames: ['/CanIf/RxPdu'],
          },
          bridgeStatus: {
            running: true,
            transport: 'socket_can',
            endpoint: 'vcan0',
            channelId: 0,
            tickMs: 10,
            connectedClients: 1,
            rxFrames: 4,
            txFrames: 4,
            droppedFrames: 0,
            lastError: null,
          },
          lastReplaySummary: null,
        }),
      });

      const first = render(React.createElement(TestbenchView, { controller }));
      expect(first.getByTestId('tb-fault-panel').getAttribute('data-collapsed')).toBe('true');
      expect(first.getByTestId('tb-bridge-replay-panel').getAttribute('data-collapsed')).toBe(
        'true',
      );
      expect(first.getByTestId('tb-fault-active-badge').textContent).toBe(
        translate('editor.testbench.fault.activeCount', { count: 2 }),
      );
      expect(first.getByTestId('tb-fault-muted-summary').textContent).toBe(
        translate('editor.testbench.fault.mutedSummary', { count: 1 }),
      );
      expect(first.getByTestId('tb-fault-busoff-summary').textContent).toBe(
        translate('editor.testbench.fault.busOffSummary', { count: 1 }),
      );
      expect(first.getByTestId('tb-bridge-protocol-pill').textContent).toBe('SocketCAN');
      expect(first.getByTestId('tb-bridge-status-pill').textContent).toContain('vcan0');
      expect(first.queryByTestId('tb-bridge-replay-pill')).toBeNull();

      // Expand fault panel only and persist choice across unmount/remount
      fireEvent.click(first.getByTestId('tb-fault-toggle'));
      expect(localStorage.getItem(TESTBENCH_FAULT_PANEL_EXPANDED_KEY)).toBe('true');
      expect(localStorage.getItem(TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY)).toBeNull();
      first.unmount();

      const second = render(React.createElement(TestbenchView, { controller }));
      expect(second.getByTestId('tb-fault-panel').getAttribute('data-collapsed')).toBeNull();
      expect(second.getByTestId('tb-fault-toggle').getAttribute('aria-expanded')).toBe('true');
      expect(second.getByTestId('tb-bridge-replay-panel').getAttribute('data-collapsed')).toBe(
        'true',
      );

      // Expand bridge panel and stage a trace to verify staged replay pill
      fireEvent.click(second.getByTestId('tb-bridge-toggle'));
      expect(localStorage.getItem(TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY)).toBe('true');
      fireEvent.change(second.getByTestId('tb-replay-textarea'), {
        target: { value: '0.000 1 320 Rx d 4 01 02 03 04' },
      });
      expect(second.getByTestId('tb-bridge-replay-pill').textContent).toBe(
        translate('editor.testbench.bridge.replayPillReady'),
      );

      // Collapse fault panel back and verify 'false' persistence
      fireEvent.click(second.getByTestId('tb-fault-toggle'));
      expect(localStorage.getItem(TESTBENCH_FAULT_PANEL_EXPANDED_KEY)).toBe('false');
      expect(readPersistedTestbenchPanelExpanded(TESTBENCH_FAULT_PANEL_EXPANDED_KEY, true)).toBe(
        false,
      );

      // Storage failures safely fall back to default without throwing
      const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('storage blocked');
      });
      const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('storage blocked');
      });
      expect(readPersistedTestbenchPanelExpanded(TESTBENCH_FAULT_PANEL_EXPANDED_KEY, false)).toBe(
        false,
      );
      expect(() =>
        writePersistedTestbenchPanelExpanded(TESTBENCH_FAULT_PANEL_EXPANDED_KEY, true),
      ).not.toThrow();
      getSpy.mockRestore();
      setSpy.mockRestore();
    } finally {
      previewLanguage('system');
    }
  });

  test.each(['zh-CN', 'en'])(
    '%s: bridge panel displays inline vcan0 loopback hint only when socket_can is active',
    (language) => {
      previewLanguage(language);
      try {
        const controller = mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
          projection: mockProjection(),
          testbenchSnapshot: runningSnapshot({
            bridgeStatus: {
              running: false,
              transport: null,
              endpoint: null,
              channelId: 0,
              tickMs: 10,
              connectedClients: 0,
              rxFrames: 0,
              txFrames: 0,
              droppedFrames: 0,
              lastError: null,
            },
          }),
        });

        const view = render(React.createElement(TestbenchView, { controller }));
        expect(view.container.querySelectorAll('select')).toHaveLength(0);

        // Expand bridge panel; default transport is tcp_jsonl so hint is hidden
        fireEvent.click(view.getByTestId('tb-bridge-toggle'));
        expect(view.queryByTestId('tb-bridge-socketcan-hint')).toBeNull();
        expect(view.getByTestId('tb-bridge-protocol-pill').textContent).toBe('TCP/JSONL');

        // Select Linux SocketCAN via SelectField combobox
        const vbusSection = view.getByTestId('tb-vbus-section');
        const transportTrigger = within(vbusSection).getByRole('combobox', {
          name: translate('editor.testbench.bridge.transportLabel'),
        });
        chooseSelectOption(
          transportTrigger,
          translate('editor.testbench.bridge.transportSocketCan'),
        );

        const hint = view.getByTestId('tb-bridge-socketcan-hint');
        expect(hint.getAttribute('role')).toBe('note');
        expect(hint.textContent).toContain('vcan0');
        expect(hint.textContent).toContain('python-can');
        expect(hint.textContent).toContain('is_rx');
        expect(view.getByTestId('tb-bridge-protocol-pill').textContent).toBe('SocketCAN');
        expect(view.getByTestId('tb-bridge-endpoint-input').value).toBe('vcan0');

        // Switch back to TCP/JSONL -> hint disappears
        chooseSelectOption(transportTrigger, translate('editor.testbench.bridge.transportTcp'));
        expect(view.queryByTestId('tb-bridge-socketcan-hint')).toBeNull();
        expect(view.getByTestId('tb-bridge-protocol-pill').textContent).toBe('TCP/JSONL');
      } finally {
        previewLanguage('system');
      }
    },
  );

  test.each(['zh-CN', 'en'])(
    '%s: runtime panel distinguishes ComFirstTimeout=0 awaiting-first-frame state from armed, muted, and timed-out states',
    (language) => {
      previewLanguage(language);
      try {
        const makeController = (rxTimeouts) =>
          mockController({
            workspace: mockWorkspace({ dirty: false }),
            capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
            projection: mockProjection(),
            testbenchSnapshot: runningSnapshot({
              runtimeObservation: {
                epochMs: 420,
                tickCount: 420,
                osTasks: [],
                rxTimeouts,
                dtcSummary: {
                  available: false,
                  queriedEpochMs: null,
                  confirmedCount: 0,
                  pendingCount: 0,
                  totalConfigured: 0,
                  activeDtcs: [],
                },
                mutedRxFrames: [],
              },
            }),
          });

        const view = render(
          React.createElement(TestbenchView, {
            controller: makeController([
              {
                frameId: '/CanIf/WaitFirstRx',
                frameName: 'WaitFirstRx',
                channelId: 0,
                channelName: 'CAN0',
                canId: 0x320,
                extended: false,
                timeoutMs: 100,
                firstTimeoutMs: 0,
                muted: false,
                lastRxEpochMs: null,
                elapsedSinceRxMs: 420,
                timedOut: false,
              },
              {
                frameId: '/CanIf/ArmedFirstRx',
                frameName: 'ArmedFirstRx',
                channelId: 0,
                channelName: 'CAN0',
                canId: 0x322,
                extended: false,
                timeoutMs: 100,
                firstTimeoutMs: 150,
                muted: false,
                lastRxEpochMs: null,
                elapsedSinceRxMs: 80,
                timedOut: false,
              },
              {
                frameId: '/CanIf/MutedWaitRx',
                frameName: 'MutedWaitRx',
                channelId: 0,
                channelName: 'CAN0',
                canId: 0x324,
                extended: false,
                timeoutMs: 100,
                firstTimeoutMs: 0,
                muted: true,
                lastRxEpochMs: null,
                elapsedSinceRxMs: 420,
                timedOut: false,
              },
            ]),
          }),
        );

        const waitBadge = view.getByTestId('tb-rt-timeout-badge-WaitFirstRx');
        expect(waitBadge.getAttribute('data-timeout-state')).toBe('awaiting-first-frame');
        expect(waitBadge.className).toContain('is-awaiting');
        expect(waitBadge.textContent).toBe(translate('editor.testbench.rt.rxTimeoutAwaitingFirst'));
        expect(waitBadge.getAttribute('title')).toContain('ComFirstTimeout=0');
        expect(waitBadge.getAttribute('title')).toContain('100 ms');

        // Armed first timeout uses firstTimeoutMs (150 ms) before first frame arrives
        const armedBadge = view.getByTestId('tb-rt-timeout-badge-ArmedFirstRx');
        expect(armedBadge.getAttribute('data-timeout-state')).toBe('ok');
        expect(armedBadge.textContent).toContain('80/150 ms');

        // Muted still takes precedence over awaiting-first-frame
        const mutedBadge = view.getByTestId('tb-rt-timeout-badge-MutedWaitRx');
        expect(mutedBadge.getAttribute('data-timeout-state')).toBe('muted');
        expect(mutedBadge.textContent).toBe(translate('editor.testbench.rt.rxTimeoutMuted'));

        // Once first frame arrives (lastRxEpochMs != null), WaitFirstRx transitions to regular ok monitoring
        view.rerender(
          React.createElement(TestbenchView, {
            controller: makeController([
              {
                frameId: '/CanIf/WaitFirstRx',
                frameName: 'WaitFirstRx',
                channelId: 0,
                channelName: 'CAN0',
                canId: 0x320,
                extended: false,
                timeoutMs: 100,
                firstTimeoutMs: 0,
                muted: false,
                lastRxEpochMs: 390,
                elapsedSinceRxMs: 30,
                timedOut: false,
              },
            ]),
          }),
        );

        const activeBadge = view.getByTestId('tb-rt-timeout-badge-WaitFirstRx');
        expect(activeBadge.getAttribute('data-timeout-state')).toBe('ok');
        expect(activeBadge.className).toContain('is-ok');
        expect(activeBadge.textContent).toContain('30/100 ms');
      } finally {
        previewLanguage('system');
      }
    },
  );
});

test('wide integer byte highlights follow Intel and Motorola bit positions', () => {
  const frame = { fd: true, dlc: 12, frameOffset: 1, pduLength: 10 };
  for (const bigEndian of [false, true]) {
    for (const bitLength of [40, 64]) {
      const sig = { nativeType: 'uint64', bigEndian, startBit: bigEndian ? 6 : 1, bitLength };
      expect(signalByteIndices(frame, sig)).toEqual(
        Array.from({ length: bitLength / 8 + 1 }, (_, i) => i + 1),
      );
    }
  }
});

test('raw CAN shows and sends the resolved controller after catalog changes', () => {
  const makeController = (channels) =>
    mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      testbenchSnapshot: runningSnapshot({ catalog: { ...sampleCatalog, channels } }),
    });
  const view = render(
    React.createElement(TestbenchView, { controller: makeController(sampleCatalog.channels) }),
  );
  fireEvent.click(view.getByRole('tab', { name: /自定义原始帧|Custom raw frame/ }));
  const controller = makeController([
    { ...sampleCatalog.channels[0], controllerId: 7, name: 'CAN7' },
  ]);
  view.rerender(React.createElement(TestbenchView, { controller }));
  fireEvent.click(view.getByTestId('tb-send-raw-btn'));
  expect(controller.sendVirtualEcuCan).toHaveBeenCalledWith(
    expect.objectContaining({ channelId: 7 }),
  );
  expect(view.getByRole('combobox', { name: /目标通道|Channel/ }).textContent).toContain('CAN7');
  view.rerender(React.createElement(TestbenchView, { controller: makeController([]) }));
  expect(view.getByTestId('tb-send-raw-btn').disabled).toBe(true);
});
