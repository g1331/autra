// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { createTestbenchActions } from '../src/features/delivery/testbenchActions';
import { initialDeliveryState } from '../src/features/delivery/state';
import { createOperationRunner } from '../src/app/operationRunner';
import { previewLanguage } from '../src/i18n';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  previewLanguage('system');
});

function makeObj(objectId, parentId, path, shortName, definitionId, isModule = false) {
  return {
    objectId,
    parentId,
    sourceId: 's1',
    path,
    shortName,
    kind: isModule ? 'ECUC-MODULE-CONFIGURATION-VALUES' : 'ECUC-CONTAINER-VALUE',
    definitionId,
    writable: true,
    reason: null,
  };
}

function makeField(fieldId, objectId, definitionId, kind, value) {
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind:
      kind === 'enumeration' || kind === 'string'
        ? 'ECUC-TEXTUAL-PARAM-VALUE'
        : 'ECUC-NUMERICAL-PARAM-VALUE',
    kind,
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    unit: null,
    minimum: null,
    maximum: null,
    enumeration: [],
    defaultValue: null,
    defaultOrigin: null,
    referenceDestinations: [],
    description: null,
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind, lexeme: String(value) } },
    reference: null,
    linkedEdit: null,
  };
}

function makeRef(fieldId, objectId, definitionId, targetPath, targetObjectId) {
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind: 'ECUC-REFERENCE-VALUE',
    kind: 'reference',
    lowerMultiplicity: 0,
    upperMultiplicity: 1,
    unit: null,
    minimum: null,
    maximum: null,
    enumeration: [],
    defaultValue: null,
    defaultOrigin: null,
    referenceDestinations: [],
    description: null,
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'reference', lexeme: targetPath } },
    reference: {
      state: 'explicit',
      rawPath: targetPath,
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'existing', objectId: targetObjectId },
    },
    linkedEdit: null,
  };
}

function makeDidProjection() {
  const objects = [
    makeObj('mod-dcm', null, '/Configuration/Dcm', 'Dcm', '/AUTOSAR/EcucDefs/Dcm', true),
    makeObj(
      'o-buf',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsl/RxBuf',
      'RxBuf',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer',
    ),
    makeObj(
      'o-sess-def',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DefaultSession',
      'DefaultSession',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow',
    ),
    makeObj(
      'o-data-1234',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/ApplicationValue',
      'ApplicationValue',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
    ),
    makeObj(
      'o-data-f195',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/CustomBuildIdData',
      'CustomBuildIdData',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
    ),
    makeObj(
      'o-info-1234',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/ApplicationValueInfo',
      'ApplicationValueInfo',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo',
    ),
    makeObj(
      'o-info-1234-r',
      'o-info-1234',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/ApplicationValueInfo/Read',
      'Read',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidAccess/DcmDspDidRead',
    ),
    makeObj(
      'o-info-f195',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/CustomBuildIdInfo',
      'CustomBuildIdInfo',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo',
    ),
    makeObj(
      'o-info-f195-r',
      'o-info-f195',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/CustomBuildIdInfo/Read',
      'Read',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidAccess/DcmDspDidRead',
    ),
    makeObj(
      'o-did-1234',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/ApplicationValueDid',
      'ApplicationValueDid',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
    ),
    makeObj(
      'o-did-1234-sig',
      'o-did-1234',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/ApplicationValueDid/Value',
      'Value',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
    ),
    makeObj(
      'o-did-f195',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/CustomBuildId',
      'CustomBuildId',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
    ),
    makeObj(
      'o-did-f195-sig',
      'o-did-f195',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/CustomBuildId/Value',
      'Value',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
    ),
  ];

  const fields = [
    makeField(
      'f-buf',
      'o-buf',
      '/AUTOSAR/EcucDefs/Dcm/DcmDslBuffer/DcmDslBufferSize',
      'integer',
      64,
    ),
    makeField(
      'f-s1',
      'o-sess-def',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspSessionRow/DcmDspSessionLevel',
      'integer',
      1,
    ),
    makeField(
      'f-data-1234-sz',
      'o-data-1234',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataByteSize',
      'integer',
      4,
    ),
    makeField(
      'f-data-f195-sz',
      'o-data-f195',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataByteSize',
      'integer',
      4,
    ),
    makeField(
      'f-did-1234-id',
      'o-did-1234',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidIdentifier',
      'integer',
      0x1234,
    ),
    makeField(
      'f-did-1234-used',
      'o-did-1234',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidUsed',
      'boolean',
      'true',
    ),
    makeField(
      'f-did-f195-id',
      'o-did-f195',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidIdentifier',
      'integer',
      0xf195,
    ),
    makeField(
      'f-did-f195-used',
      'o-did-f195',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidUsed',
      'boolean',
      'true',
    ),
    makeRef(
      'r-1234-info',
      'o-did-1234',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidInfoRef',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/ApplicationValueInfo',
      'o-info-1234',
    ),
    makeRef(
      'r-1234-data',
      'o-did-1234-sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataRef',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/ApplicationValue',
      'o-data-1234',
    ),
    makeRef(
      'r-1234-r1',
      'o-info-1234-r',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDidRead/DcmDspDidReadSessionRef',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DefaultSession',
      'o-sess-def',
    ),
    makeRef(
      'r-f195-info',
      'o-did-f195',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidInfoRef',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/CustomBuildIdInfo',
      'o-info-f195',
    ),
    makeRef(
      'r-f195-data',
      'o-did-f195-sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataRef',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/CustomBuildIdData',
      'o-data-f195',
    ),
    makeRef(
      'r-f195-r1',
      'o-info-f195-r',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDidRead/DcmDspDidReadSessionRef',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DefaultSession',
      'o-sess-def',
    ),
  ];

  return mockProjection({ objects, fields });
}

function makeInspectionWithCallbacks() {
  return {
    description: {
      signals: [],
      routes: [],
      events: [],
      handles: [],
      configuration: [],
      symbols: [
        {
          symbol: 'EchoApplication_ReadData',
          returnType: 'Std_ReturnType',
          arguments: [
            {
              name: 'Data',
              nativeType: 'Dcm_DataElement_ApplicationValueType',
              direction: 'OUT',
            },
          ],
          declarationOwner: 'include/Rte_EchoApplication.h',
          definitionOwner: 'application/EchoApplication.c',
          consumers: ['/Application/DcmService/DataServices_ApplicationValue'],
        },
        {
          symbol: 'ReadCustomBuildId',
          returnType: 'Std_ReturnType',
          arguments: [
            {
              name: 'Data',
              nativeType: 'Dcm_DataElement_CustomBuildIdDataType',
              direction: 'OUT',
            },
          ],
          declarationOwner: 'include/Rte_EchoApplication.h',
          definitionOwner: 'application/EchoApplication.c',
          consumers: ['/Application/DcmService/DataServices_CustomBuildIdData'],
        },
      ],
    },
  };
}

function makeTestbenchSnapshot({
  includeF195 = true,
  sessionId = 'build-v1',
  running = true,
} = {}) {
  const dids = [
    {
      did: 0x1234,
      hex: '0x1234',
      name: 'ApplicationValueDid',
      builtIn: false,
      readable: true,
      writable: false,
      byteLength: 4,
      sessions: [0x01, 0x03],
      writeSessions: [],
      writeSecurityLevels: [],
      nvmBacked: false,
    },
  ];
  if (includeF195) {
    dids.push({
      did: 0xf195,
      hex: '0xF195',
      name: 'CustomBuildId',
      builtIn: false,
      readable: true,
      writable: false,
      byteLength: 4,
      sessions: [0x01, 0x03],
      writeSessions: [],
      writeSecurityLevels: [],
      nvmBacked: false,
    });
  }
  dids.push({
    did: 0xf186,
    hex: '0xF186',
    name: 'ActiveDiagnosticSession',
    builtIn: true,
    readable: true,
    writable: false,
    byteLength: 1,
    sessions: [0x01, 0x03],
    writeSessions: [],
    writeSecurityLevels: [],
    nvmBacked: false,
  });

  return {
    state: running ? 'running' : 'stopped',
    freshness: 'fresh',
    staleReason: null,
    externalChanges: [],
    protocolVersion: 'HostBatchV3',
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
    catalog: {
      profile: 'singlecore-ecu-v1',
      protocolVersion: 'HostBatchV3',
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
      diagnostic: {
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
        bufferBytes: 64,
        dids,
        securityLevels: [],
        routines: [],
        dem: null,
        persistenceEnabled: false,
        supportedServices: [0x10, 0x22, 0x3e],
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
        ecuReset: { enabled: false, resetTypes: [], sessions: [], securityLevels: [] },
        programmingSession: {
          enabled: false,
          bootType: null,
          responseTiming: null,
          sessions: [],
          securityLevels: [],
        },
      },
      networkManagement: null,
      linChannels: [],
      osTasks: [],
      counterTickMs: 1,
    },
    channelModes: { 0: 'STARTED' },
    nmChannels: [],
    linChannels: [],
    linDroppedEvents: 0,
    sessionId,
    signals: [],
    traces: [],
    lastUds: null,
    rawLogTail: [],
    runtimeObservation: null,
    bridgeStatus: null,
    lastReplaySummary: null,
  };
}

function makeUdsDidReadResponse(dataHex, { epochMs = 20, decodedU32 = 0 } = {}) {
  return {
    epochMs,
    requestHex: '22 F1 95',
    responseHex: `62 F1 95 ${dataHex}`,
    status: 'positive',
    serviceId: 0x22,
    responseSid: 0x62,
    did: 0xf195,
    didHex: '0xF195',
    didDataHex: dataHex,
    didDecodedU32: decodedU32,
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
    ecuResetType: null,
    powerDownTime: null,
    bootloaderHandoffReady: null,
    rcrrpCount: 0,
    nrcCode: null,
    nrcName: null,
    nrcDescriptionZh: null,
    nrcDescriptionEn: null,
    frameCount: 1,
  };
}

describe('Issue #1137: DID detail actions, pre-selected Testbench reads, and historical rebuild marking', () => {
  test('selecting DID 0xF195 in Diagnostics shows detail panel, Implement Callback opens exact application file, and Read in Testbench carries 0xF195 + length 4 + build context', () => {
    const focusTestbench = vi.fn();
    const openInFileManager = vi.fn();
    const controller = mockController({
      native: true,
      workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
      capabilities: mockCapabilities({
        projectPaths: {
          projectRoot: '/workspace/DidEcu',
          ecuOutputDirectory: '/workspace/DidEcu/out/ecu',
          buildDirectory: '/workspace/DidEcu/out/build',
          dbcExportDirectory: '/workspace/DidEcu/out/dbc',
          externalSdkDirectory: null,
          defaultEcuOutputDirectory: '/workspace/DidEcu/out/ecu',
          defaultBuildDirectory: '/workspace/DidEcu/out/build',
          defaultDbcExportDirectory: '/workspace/DidEcu/out/dbc',
          defaultExternalSdkDirectory: null,
          hasLocalOverride: false,
        },
      }),
      projection: makeDidProjection(),
      integrationInspection: makeInspectionWithCallbacks(),
      testbenchSnapshot: makeTestbenchSnapshot({ sessionId: 'build-v1' }),
      focusTestbench,
      openInFileManager,
    });

    const view = render(React.createElement(DiagnosticsView, { controller }));

    // Click DID 0xF195 row
    fireEvent.click(view.getByText('CustomBuildId'));

    const detail = view.getByTestId('diag-did-detail-panel');
    expect(detail.getAttribute('data-did-hex')).toBe('0xF195');
    expect(within(detail).getByTestId('diag-did-detail-hex').textContent).toBe('0xF195');
    expect(within(detail).getByTestId('diag-did-detail-len').textContent).toBe('4 B');
    expect(within(detail).getByTestId('diag-did-detail-callback').textContent).toContain(
      'ReadCustomBuildId',
    );
    expect(within(detail).getByTestId('diag-did-detail-callback').textContent).toContain(
      'application/EchoApplication.c',
    );

    // Click Implement Callback -> opens exact application C file
    fireEvent.click(within(detail).getByTestId('diag-did-implement-callback'));
    expect(openInFileManager).toHaveBeenCalledWith(
      '/workspace/DidEcu/application/EchoApplication.c',
    );

    // Click Read in Testbench -> carries 0xF195, expectedByteLength 4, active build version
    fireEvent.click(within(detail).getByTestId('diag-did-read-testbench'));
    expect(focusTestbench).toHaveBeenCalledWith({
      udsTab: 'did',
      monitorTab: 'uds',
      didHex: '0xF195',
      didNumeric: 0xf195,
      didName: 'CustomBuildId',
      expectedByteLength: 4,
      buildVersion: 'build-v1',
    });
  });

  test('Implement Callback launches application initialization preview when application scaffold is not initialized yet', () => {
    const previewApplicationInitialization = vi.fn();
    const controller = mockController({
      native: true,
      workspace: mockWorkspace({ name: 'UninitDidEcu', applicationInitialized: false }),
      capabilities: mockCapabilities(),
      projection: makeDidProjection(),
      integrationInspection: makeInspectionWithCallbacks(),
      previewApplicationInitialization,
    });

    const view = render(React.createElement(DiagnosticsView, { controller }));
    fireEvent.click(view.getByText('CustomBuildId'));
    fireEvent.click(view.getByTestId('diag-did-implement-callback'));
    expect(previewApplicationInitialization).toHaveBeenCalledTimes(1);
  });

  test('TestbenchView pre-selects 0xF195 from Diagnostics focus without resetting to 0x1234 and displays request, response, and expected/actual byte length', () => {
    const sendVirtualEcuUds = vi.fn();
    const udsRead = makeUdsDidReadResponse('41 42 43 44', {
      epochMs: 40,
      decodedU32: 0x41424344,
    });
    const controller = mockController({
      native: true,
      workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
      capabilities: mockCapabilities(),
      projection: makeDidProjection(),
      testbenchFocus: {
        requestId: 1,
        udsTab: 'did',
        monitorTab: 'uds',
        didHex: '0xF195',
        didNumeric: 0xf195,
        didName: 'CustomBuildId',
        expectedByteLength: 4,
        buildVersion: 'build-v2',
      },
      testbenchSnapshot: makeTestbenchSnapshot({ includeF195: true, sessionId: 'build-v2' }),
      testbenchBuildGeneration: 2,
      testbenchUdsHistory: [udsRead],
      sendVirtualEcuUds,
    });

    const view = render(React.createElement(TestbenchView, { controller }));

    // UDS console automatically lands on DID tab with 0xF195 pre-selected (NOT 0x1234!)
    const didPanel = view.getByTestId('tb-uds-panel-did');
    const readBtn = within(didPanel).getByTestId('tb-uds-22-F195');
    expect(readBtn.textContent).toContain('22 F1 95');
    expect(within(didPanel).queryByTestId('tb-uds-22-1234')).toBeNull();
    expect(within(didPanel).getByTestId('tb-did-expected-len').textContent).toContain('4 B');
    expect(within(didPanel).getByTestId('tb-did-read-request').textContent).toBe('22 F1 95');
    expect(within(didPanel).getByTestId('tb-did-read-response').textContent).toBe(
      '62 F1 95 41 42 43 44',
    );
    expect(within(didPanel).getByTestId('tb-did-last-read').textContent).toBe('41 42 43 44');
    expect(within(didPanel).getByTestId('tb-did-payload-length').textContent).toContain('4 B');

    // Clicking Read sends 22 F1 95
    fireEvent.click(readBtn);
    expect(sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '22 F1 95',
      label: 'Read CustomBuildId',
    });

    // UDS monitor card displays request, response, decoded ASCII "ABCD", and expected/actual length
    const card0 = view.getByTestId('tb-uds-card-0');
    expect(card0.getAttribute('data-historical')).toBeNull();
    expect(card0.textContent).toContain('22 F1 95');
    expect(card0.textContent).toContain('62 F1 95 41 42 43 44');
    expect(card0.textContent).toContain('"ABCD"');
    expect(within(card0).getByTestId('tb-uds-card-length-0').textContent).toContain('4 B');
  });

  test('Testbench keeps 0xF195 locked even before rebuild when catalog only has 0x1234, then seamlessly binds when rebuilt', () => {
    const baseProps = {
      native: true,
      workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
      capabilities: mockCapabilities(),
      projection: makeDidProjection(),
      testbenchFocus: {
        requestId: 2,
        udsTab: 'did',
        monitorTab: 'uds',
        didHex: '0xF195',
        didNumeric: 0xf195,
        didName: 'CustomBuildId',
        expectedByteLength: 4,
        buildVersion: 'build-v1',
      },
      testbenchSnapshot: makeTestbenchSnapshot({ includeF195: false, sessionId: 'build-v1' }),
    };

    const view = render(
      React.createElement(TestbenchView, { controller: mockController(baseProps) }),
    );
    const didPanel = view.getByTestId('tb-uds-panel-did');
    // Still locked to 0xF195, NOT reset to 0x1234
    const pendingBtn = within(didPanel).getByTestId('tb-uds-22-F195');
    expect(pendingBtn.disabled).toBe(true);
    expect(within(didPanel).getByTestId('tb-did-pending-rebuild-hint')).toBeTruthy();

    // After rebuild includes 0xF195 in catalog, button enables directly on 0xF195 without re-selecting
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...baseProps,
          testbenchFocus: null,
          testbenchSelectedDid: {
            didHex: '0xF195',
            didNumeric: 0xf195,
            didName: 'CustomBuildId',
            expectedByteLength: 4,
            buildVersion: 'build-v2',
          },
          testbenchSnapshot: makeTestbenchSnapshot({ includeF195: true, sessionId: 'build-v2' }),
        }),
      }),
    );
    const activeBtn = within(view.getByTestId('tb-uds-panel-did')).getByTestId('tb-uds-22-F195');
    expect(activeBtn.disabled).toBe(false);
    expect(view.queryByTestId('tb-did-pending-rebuild-hint')).toBeNull();
  });

  test('rebuilding virtual ECU archives prior UDS readbacks as historical without affecting formal delivery verification status', async () => {
    const v1Read = makeUdsDidReadResponse('00 00 00 00', { epochMs: 20, decodedU32: 0 });
    const v2Read = makeUdsDidReadResponse('41 42 43 44', { epochMs: 40, decodedU32: 0x41424344 });
    const formalBuilt = { binaryPath: '/formal/build/ecu_probe' };
    const formalVerified = { passed: true, log: 'formal ok' };

    const state = {
      ...initialDeliveryState(),
      workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
      capabilities: mockCapabilities(),
      built: formalBuilt,
      virtualResult: formalVerified,
      stages: {
        ...initialDeliveryState().stages,
        build: { state: 'done', detail: '' },
        virtual: { state: 'done', detail: '' },
      },
      testbenchSnapshot: makeTestbenchSnapshot({ sessionId: 'build-v1', running: true }),
      testbenchBuildGeneration: 1,
      testbenchBuildFingerprint: 'fp-v1',
      testbenchUdsHistory: [v1Read],
      changes: [],
      integrationUnapplied: false,
      integrationIssues: [],
      operationIssues: [],
      busy: null,
    };

    const call = vi.fn().mockImplementation(async (cmd) => {
      if (cmd === 'build_testbench_ecu') {
        return {
          binaryPath: '/managed/v2/ecu_host_batch',
          sourceDirectory: '/managed/v2/src',
          buildDirectory: '/managed/v2/build',
          planFingerprint: 'fp-v2',
          log: 'rebuild v2 ok',
          snapshot: makeTestbenchSnapshot({ sessionId: 'build-v2', running: false }),
        };
      }
      if (cmd === 'start_virtual_ecu') {
        return makeTestbenchSnapshot({ sessionId: 'build-v2', running: true });
      }
      if (cmd === 'virtual_ecu_send_uds') {
        return {
          snapshot: makeTestbenchSnapshot({ sessionId: 'build-v2', running: true }),
          newTraces: [],
          udsResponse: v2Read,
          rejection: null,
        };
      }
      return makeTestbenchSnapshot({ sessionId: 'build-v2', running: true });
    });

    const stateRef = { current: state };
    const session = {
      state,
      stateRef,
      capabilitiesRef: { current: state.capabilities },
      call,
      patchState: (patch) => Object.assign(state, patch),
      field: (key) => (next) => {
        state[key] = typeof next === 'function' ? next(state[key]) : next;
      },
      setBusy: () => {},
      setNotice: () => {},
      recordOperation: () => {},
      epoch: { current: 1 },
      running: { current: false },
    };
    const run = createOperationRunner(session, vi.fn(), vi.fn());
    const actions = createTestbenchActions(session, { run });

    // 1. Rebuild virtual ECU -> prior v1 readback becomes historical; formal delivery stays untouched
    actions.buildTestbenchEcu();
    await vi.waitFor(() => expect(state.testbenchBuildGeneration).toBe(2));
    expect(state.testbenchUdsHistory).toEqual([]);
    expect(state.testbenchHistoricalUdsHistory).toHaveLength(1);
    expect(state.testbenchHistoricalUdsHistory[0].response.responseHex).toBe(
      '62 F1 95 00 00 00 00',
    );
    expect(state.built).toBe(formalBuilt);
    expect(state.virtualResult).toBe(formalVerified);
    expect(state.stages.virtual.state).toBe('done');

    // 2. Start v2 virtual ECU -> historical v1 readback is still preserved
    actions.startVirtualEcu();
    await vi.waitFor(() => expect(state.testbenchSnapshot?.state).toBe('running'));
    expect(state.testbenchHistoricalUdsHistory).toHaveLength(1);

    // Render Testbench BEFORE v2 read -> DID readout shows historical badge for old 00 00 00 00
    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...state,
          native: true,
          projection: makeDidProjection(),
          testbenchSelectedDid: {
            didHex: '0xF195',
            didNumeric: 0xf195,
            didName: 'CustomBuildId',
            expectedByteLength: 4,
            buildVersion: 'build-v2',
          },
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF195' },
        }),
      }),
    );
    expect(view.getByTestId('tb-did-read-historical-badge').textContent).toBe('历史记录（旧构建）');
    expect(view.getByTestId('tb-did-read-response').textContent).toBe('62 F1 95 00 00 00 00');
    expect(view.getByTestId('tb-uds-card-0').getAttribute('data-historical')).toBe('true');
    expect(view.getByTestId('tb-uds-historical-badge-0').textContent).toBe('历史记录（旧构建）');

    // 3. Read 0xF195 on v2 -> live 62 F1 95 41 42 43 44 is card-0 (live), old v1 is card-1 (historical)
    actions.sendVirtualEcuUds({ requestHex: '22 F1 95', label: 'Read CustomBuildId' });
    await vi.waitFor(() => expect(state.testbenchUdsHistory).toHaveLength(1));

    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({
          ...state,
          native: true,
          projection: makeDidProjection(),
          testbenchSelectedDid: {
            didHex: '0xF195',
            didNumeric: 0xf195,
            didName: 'CustomBuildId',
            expectedByteLength: 4,
            buildVersion: 'build-v2',
          },
        }),
      }),
    );
    expect(view.queryByTestId('tb-did-read-historical-badge')).toBeNull();
    expect(view.getByTestId('tb-did-read-response').textContent).toBe('62 F1 95 41 42 43 44');
    expect(view.getByTestId('tb-uds-card-0').getAttribute('data-historical')).toBeNull();
    expect(view.getByTestId('tb-uds-card-0').textContent).toContain('62 F1 95 41 42 43 44');
    expect(view.getByTestId('tb-uds-card-1').getAttribute('data-historical')).toBe('true');
    expect(view.getByTestId('tb-uds-historical-badge-1').textContent).toBe('历史记录（旧构建）');
    expect(view.getByTestId('tb-uds-card-1').textContent).toContain('62 F1 95 00 00 00 00');
  });

  test('renders symmetric zh-CN and en labels across DID detail actions and Testbench historical readouts', () => {
    const v1Read = makeUdsDidReadResponse('00 00 00 00', { epochMs: 20, decodedU32: 0 });
    const shared = {
      native: true,
      workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
      capabilities: mockCapabilities(),
      projection: makeDidProjection(),
      integrationInspection: makeInspectionWithCallbacks(),
      testbenchSnapshot: makeTestbenchSnapshot({ sessionId: 'build-v2' }),
      testbenchBuildGeneration: 2,
      testbenchSelectedDid: {
        didHex: '0xF195',
        didNumeric: 0xf195,
        didName: 'CustomBuildId',
        expectedByteLength: 4,
        buildVersion: 'build-v2',
      },
      testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF195' },
      testbenchHistoricalUdsHistory: [
        { response: v1Read, buildGeneration: 1, buildFingerprint: 'fp-v1' },
      ],
    };

    for (const [lang, expected] of [
      [
        'zh-CN',
        {
          implement: '实现回调',
          readTb: '在试验台读取',
          historical: '历史记录（旧构建）',
          expectedLen: '预期长度 4 B',
        },
      ],
      [
        'en',
        {
          implement: 'Implement Callback',
          readTb: 'Read in Testbench',
          historical: 'Historical (previous build)',
          expectedLen: 'Expected 4 B',
        },
      ],
    ]) {
      previewLanguage(lang);
      const diagView = render(
        React.createElement(DiagnosticsView, { controller: mockController(shared) }),
      );
      expect(diagView.getByTestId('diag-did-implement-callback').textContent).toContain(
        expected.implement,
      );
      expect(diagView.getByTestId('diag-did-read-testbench').textContent).toContain(
        expected.readTb,
      );
      diagView.unmount();

      const tbView = render(
        React.createElement(TestbenchView, { controller: mockController(shared) }),
      );
      expect(tbView.getByTestId('tb-did-expected-len').textContent).toBe(expected.expectedLen);
      expect(tbView.getByTestId('tb-did-read-historical-badge').textContent).toBe(
        expected.historical,
      );
      expect(tbView.getByTestId('tb-uds-historical-badge-0').textContent).toBe(expected.historical);
      tbView.unmount();
    }
  });
});
