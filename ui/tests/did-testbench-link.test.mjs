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
    expect(state.testbenchHistoricalUdsHistory[0].expectedBytes).toBe(4);
    expect(state.testbenchHistoricalUdsHistory[0].buildGeneration).toBe(1);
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
    expect(view.getByTestId('tb-did-read-historical-badge').textContent).toBe('历史记录 · 构建 #1');
    expect(view.getByTestId('tb-did-read-response').textContent).toBe('62 F1 95 00 00 00 00');
    expect(view.getByTestId('tb-uds-card-0').getAttribute('data-historical')).toBe('true');
    expect(view.getByTestId('tb-uds-historical-badge-0').textContent).toBe('历史记录 · 构建 #1');
    expect(view.getByTestId('tb-uds-card-payload-historical-0').textContent).toBe('旧构建 #1');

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
    expect(view.getByTestId('tb-uds-historical-badge-1').textContent).toBe('历史记录 · 构建 #1');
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
        { response: v1Read, expectedBytes: 4, buildGeneration: 1, buildFingerprint: 'fp-v1' },
      ],
    };

    for (const [lang, expected] of [
      [
        'zh-CN',
        {
          implement: '实现回调',
          readTb: '在试验台读取',
          historical: '历史记录 · 构建 #1',
          expectedLen: '预期长度 4 B',
        },
      ],
      [
        'en',
        {
          implement: 'Implement Callback',
          readTb: 'Read in Testbench',
          historical: 'Historical · Build #1',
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

function makeUdsDidNrcResponse(
  nrcCode = 0x31,
  {
    requestHex = '22 F1 95',
    epochMs = 50,
    nrcName = 'requestOutOfRange',
    nrcDescriptionZh = '请求超出范围或当前未支持该数据标识',
    nrcDescriptionEn = 'Request out of range or unsupported DID',
  } = {},
) {
  const nrcHex = nrcCode.toString(16).toUpperCase().padStart(2, '0');
  return {
    epochMs,
    requestHex,
    responseHex: `7F 22 ${nrcHex}`,
    status: 'negative',
    serviceId: 0x22,
    responseSid: 0x7f,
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
    ecuResetType: null,
    powerDownTime: null,
    bootloaderHandoffReady: null,
    rcrrpCount: 0,
    nrcCode,
    nrcName,
    nrcDescriptionZh,
    nrcDescriptionEn,
    frameCount: 1,
  };
}

function makeSnapshotWithDidLength({ f195ByteLength = 4, includeF195 = true, sessionId = 'v1' }) {
  const snap = makeTestbenchSnapshot({ includeF195, sessionId, running: true });
  const f195 = snap.catalog.diagnostic.dids.find((d) => d.did === 0xf195);
  if (f195) {
    f195.byteLength = f195ByteLength;
    f195.writable = true;
    f195.writeSessions = [0x03];
  }
  return snap;
}

describe('PR #1145 Round-1 fixes: exact NRC matching, historical length separation, multi-DID guard, exact callback binding', () => {
  test('Fix 1a: success -> NRC (7F 22 31) on the same DID displays NRC and clears positive payload while write autofill remains positive-only', () => {
    const posRead = makeUdsDidReadResponse('41 42 43 44', { epochMs: 20, decodedU32: 0x41424344 });
    const nrcRead = makeUdsDidNrcResponse(0x31, { epochMs: 40 });
    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
          capabilities: mockCapabilities(),
          projection: makeDidProjection(),
          testbenchSnapshot: makeSnapshotWithDidLength({ f195ByteLength: 4, sessionId: 'v1' }),
          testbenchBuildGeneration: 1,
          testbenchSelectedDid: {
            didHex: '0xF195',
            didNumeric: 0xf195,
            didName: 'CustomBuildId',
            expectedByteLength: 4,
            buildVersion: 'v1',
          },
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF195' },
          // Newest turn first: NRC followed by older positive read
          testbenchUdsHistory: [nrcRead, posRead],
        }),
      }),
    );

    const didPanel = view.getByTestId('tb-uds-panel-did');
    expect(within(didPanel).getByTestId('tb-did-readout-box').getAttribute('data-negative')).toBe(
      'true',
    );
    expect(within(didPanel).getByTestId('tb-did-read-response').textContent).toContain('7F 22 31');
    expect(within(didPanel).getByTestId('tb-did-read-nrc').textContent).toContain('NRC 0x31');
    expect(within(didPanel).getByTestId('tb-did-read-nrc').textContent).toContain(
      'requestOutOfRange',
    );
    // Positive payload is cleared/suppressed — NEVER shows stale 41 42 43 44 or stale actual 4 B
    expect(within(didPanel).getByTestId('tb-did-last-read').textContent).toBe('—');
    expect(within(didPanel).getByTestId('tb-did-payload-length').textContent).not.toContain('4 B');
    expect(within(didPanel).getByTestId('tb-did-readback-panel').textContent).not.toContain(
      '41 42 43 44',
    );

    // Separate positive-only write autofill only fills valid positive bytes, never NRC hex
    const fillBtn = within(didPanel).getByTestId('tb-did-fill-last-read');
    fireEvent.click(fillBtn);
    expect(within(didPanel).getByTestId('tb-did-write-input').value).toBe('41 42 43 44');
  });

  test('Fix 1b: historical build success -> fresh build NRC displays fresh NRC and never falls back to historical positive payload', () => {
    const oldPos = makeUdsDidReadResponse('41 42 43 44', { epochMs: 20, decodedU32: 0x41424344 });
    const freshNrc = makeUdsDidNrcResponse(0x31, { epochMs: 60 });
    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
          capabilities: mockCapabilities(),
          projection: makeDidProjection(),
          testbenchSnapshot: makeSnapshotWithDidLength({ f195ByteLength: 4, sessionId: 'v2' }),
          testbenchBuildGeneration: 2,
          testbenchSelectedDid: {
            didHex: '0xF195',
            didNumeric: 0xf195,
            didName: 'CustomBuildId',
            expectedByteLength: 4,
            buildVersion: 'v2',
          },
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF195' },
          testbenchUdsHistory: [freshNrc],
          testbenchHistoricalUdsHistory: [
            { response: oldPos, expectedBytes: 4, buildGeneration: 1, buildFingerprint: 'fp-v1' },
          ],
        }),
      }),
    );

    const didPanel = view.getByTestId('tb-uds-panel-did');
    expect(within(didPanel).queryByTestId('tb-did-read-historical-badge')).toBeNull();
    expect(within(didPanel).getByTestId('tb-did-read-response').textContent).toContain('7F 22 31');
    expect(within(didPanel).getByTestId('tb-did-read-nrc').textContent).toContain('NRC 0x31');
    expect(within(didPanel).getByTestId('tb-did-last-read').textContent).toBe('—');
    expect(within(didPanel).getByTestId('tb-did-readback-panel').textContent).not.toContain(
      '41 42 43 44',
    );
    // No live positive read exists, so write autofill is absent (never fills from failed read)
    expect(within(didPanel).queryByTestId('tb-did-fill-last-read')).toBeNull();
  });

  test('Fix 1c: first-read NRC displays NRC cleanly without bare dash hiding the error', () => {
    const firstNrc = makeUdsDidNrcResponse(0x31, { epochMs: 10 });
    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
          capabilities: mockCapabilities(),
          projection: makeDidProjection(),
          testbenchSnapshot: makeSnapshotWithDidLength({ f195ByteLength: 4, sessionId: 'v1' }),
          testbenchBuildGeneration: 1,
          testbenchSelectedDid: {
            didHex: '0xF195',
            didNumeric: 0xf195,
            didName: 'CustomBuildId',
            expectedByteLength: 4,
            buildVersion: 'v1',
          },
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF195' },
          testbenchUdsHistory: [firstNrc],
        }),
      }),
    );

    const didPanel = view.getByTestId('tb-uds-panel-did');
    expect(within(didPanel).getByTestId('tb-did-read-response').textContent).not.toBe('—');
    expect(within(didPanel).getByTestId('tb-did-read-response').textContent).toContain('7F 22 31');
    expect(within(didPanel).getByTestId('tb-did-read-nrc').textContent).toContain('NRC 0x31');
    expect(within(didPanel).getByTestId('tb-did-last-read').textContent).toBe('—');
  });

  test('Fix 2a: Build #1 reads 4/4 B -> change DID to 8 B & rebuild #2 (before first new read) separates target #2/8 B from historical #1/4 B', async () => {
    const v1Read = makeUdsDidReadResponse('41 42 43 44', { epochMs: 20, decodedU32: 0x41424344 });
    const v1Snap = makeSnapshotWithDidLength({ f195ByteLength: 4, sessionId: 'build-v1' });
    const v2Snap = makeSnapshotWithDidLength({ f195ByteLength: 8, sessionId: 'build-v2' });

    const state = {
      ...initialDeliveryState(),
      workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
      capabilities: mockCapabilities(),
      testbenchSnapshot: v1Snap,
      testbenchBuildGeneration: 1,
      testbenchBuildFingerprint: 'fp-v1',
      testbenchUdsHistory: [],
      changes: [],
      integrationUnapplied: false,
      integrationIssues: [],
      operationIssues: [],
      busy: null,
    };

    const call = vi.fn().mockImplementation(async (cmd) => {
      if (cmd === 'virtual_ecu_send_uds') {
        return {
          snapshot: v1Snap,
          newTraces: [],
          udsResponse: v1Read,
          rejection: null,
        };
      }
      if (cmd === 'build_testbench_ecu') {
        return {
          binaryPath: '/managed/v2/ecu_host_batch',
          sourceDirectory: '/managed/v2/src',
          buildDirectory: '/managed/v2/build',
          planFingerprint: 'fp-v2',
          log: 'rebuild v2 ok',
          snapshot: v2Snap,
        };
      }
      return v2Snap;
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

    // Read 4/4 B on Build #1
    actions.sendVirtualEcuUds({ requestHex: '22 F1 95', label: 'Read CustomBuildId' });
    await vi.waitFor(() => expect(state.testbenchUdsHistory).toHaveLength(1));

    // Change DID to 8 B and rebuild Build #2 (before any Build #2 read)
    actions.buildTestbenchEcu();
    await vi.waitFor(() => expect(state.testbenchBuildGeneration).toBe(2));
    expect(state.testbenchHistoricalUdsHistory).toHaveLength(1);
    expect(state.testbenchHistoricalUdsHistory[0]).toMatchObject({
      expectedBytes: 4,
      buildGeneration: 1,
      buildFingerprint: 'fp-v1',
    });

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
            expectedByteLength: 8,
            buildVersion: 'build-v2',
          },
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF195' },
        }),
      }),
    );

    // Console current target bar shows Build #2 / 8 B separately
    const targetMeta = view.getByTestId('tb-did-target-meta');
    expect(within(targetMeta).getByTestId('tb-did-expected-len').textContent).toBe('预期长度 8 B');
    expect(within(targetMeta).getByTestId('tb-did-build-context').textContent).toBe('构建 #2');

    // Console readback panel shows Build #1 / 4 B (expected at read 4 B), NEVER #2 or 4 / 8 B
    const readbackPanel = view.getByTestId('tb-did-readback-panel');
    expect(within(readbackPanel).getByTestId('tb-did-read-historical-badge').textContent).toBe(
      '历史记录 · 构建 #1',
    );
    expect(within(readbackPanel).getByTestId('tb-did-last-read').textContent).toBe('41 42 43 44');
    expect(within(readbackPanel).getByTestId('tb-did-payload-length').textContent).toContain(
      '实际 4 B / 当时预期 4 B',
    );
    expect(readbackPanel.textContent).not.toContain('构建 #2');
    expect(readbackPanel.textContent).not.toContain('预期 8 B');

    // Monitor current target strip shows #2 / 8 B separately from historical card #1 / 4 B
    const monitorTarget = view.getByTestId('tb-uds-monitor-current-target');
    expect(within(monitorTarget).getByTestId('tb-uds-monitor-current-build').textContent).toBe(
      '构建 #2',
    );
    expect(within(monitorTarget).getByTestId('tb-uds-monitor-expected-len').textContent).toBe(
      '预期长度 8 B',
    );

    const card0 = view.getByTestId('tb-uds-card-0');
    expect(card0.getAttribute('data-historical')).toBe('true');
    expect(within(card0).getByTestId('tb-uds-historical-badge-0').textContent).toBe(
      '历史记录 · 构建 #1',
    );
    expect(within(card0).getByTestId('tb-uds-card-payload-historical-0').textContent).toBe(
      '旧构建 #1',
    );
    expect(within(card0).getByTestId('tb-uds-card-length-0').textContent).toBe(
      '实际 4 B / 当时预期 4 B',
    );
    expect(card0.textContent).not.toContain('构建 #2');
    expect(card0.textContent).not.toContain('8 B');
  });

  test('Fix 2b: removed DID archived readback preserves original archived expectedBytes and omits expected comparison when unknown', () => {
    const knownArchived = makeUdsDidReadResponse('41 42 43 44', {
      epochMs: 20,
      decodedU32: 0x41424344,
    });
    const unknownArchived = makeUdsDidReadResponse('DE AD BE EF', {
      epochMs: 10,
      decodedU32: 0xdeadbeef,
    });

    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
          capabilities: mockCapabilities(),
          projection: makeDidProjection(),
          // 0xF195 removed from Build #2 catalog!
          testbenchSnapshot: makeTestbenchSnapshot({ includeF195: false, sessionId: 'build-v2' }),
          testbenchBuildGeneration: 2,
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds' },
          testbenchHistoricalUdsHistory: [
            {
              response: knownArchived,
              expectedBytes: 4,
              buildGeneration: 1,
              buildFingerprint: 'fp-v1',
            },
            {
              response: unknownArchived,
              expectedBytes: null,
              buildGeneration: 1,
              buildFingerprint: 'fp-v1',
            },
          ],
        }),
      }),
    );

    // Card 0 preserves archived 4 B expected length without crashing
    const card0 = view.getByTestId('tb-uds-card-0');
    expect(within(card0).getByTestId('tb-uds-card-length-0').textContent).toBe(
      '实际 4 B / 当时预期 4 B',
    );
    // Card 1 has expectedBytes: null -> omits expected comparison completely (actual only)
    const card1 = view.getByTestId('tb-uds-card-1');
    expect(within(card1).getByTestId('tb-uds-card-length-1').textContent).toBe('实际 4 B');
    expect(within(card1).getByTestId('tb-uds-card-length-1').textContent).not.toContain('预期');
  });

  test('Fix 2c: no-focus rebuild with archived 0xF195 (4/4 B from #1) does NOT promote 0xF195 / 8 B into Monitor current target while Console defaults to 22 12 34', () => {
    const v1Read = makeUdsDidReadResponse('41 42 43 44', {
      epochMs: 20,
      decodedU32: 0x41424344,
    });
    const v2Snap = makeSnapshotWithDidLength({
      f195ByteLength: 8,
      includeF195: true,
      sessionId: 'build-v2',
    });
    expect(v2Snap.catalog.diagnostic.dids[0]).toMatchObject({ did: 0x1234, byteLength: 4 });
    expect(v2Snap.catalog.diagnostic.dids[1]).toMatchObject({ did: 0xf195, byteLength: 8 });

    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
          capabilities: mockCapabilities(),
          projection: makeDidProjection(),
          testbenchSnapshot: v2Snap,
          testbenchBuildGeneration: 2,
          testbenchFocus: null,
          testbenchSelectedDid: null,
          testbenchUdsHistory: [],
          testbenchHistoricalUdsHistory: [
            {
              response: v1Read,
              expectedBytes: 4,
              buildGeneration: 1,
              buildFingerprint: 'fp-v1',
            },
          ],
        }),
      }),
    );

    fireEvent.click(view.getByTestId('tb-uds-tab-did'));
    fireEvent.click(view.getByTestId('tb-tab-uds'));

    // Console defaults to catalog's first DID (0x1234, 4 B) -> Read button targets 22 12 34
    const didPanel = view.getByTestId('tb-uds-panel-did');
    const readBtn = within(didPanel).getByTestId('tb-uds-22-1234');
    expect(readBtn.textContent).toContain('22 12 34');
    expect(within(didPanel).queryByTestId('tb-uds-22-F195')).toBeNull();
    expect(within(didPanel).getByTestId('tb-did-expected-len').textContent).toBe('预期长度 4 B');

    // Monitor shows ONLY current build generation (#2), never mislabeling archived 0xF195 / 8 B as current target
    const monitorTarget = view.getByTestId('tb-uds-monitor-current-target');
    expect(within(monitorTarget).getByTestId('tb-uds-monitor-current-build').textContent).toBe(
      '构建 #2',
    );
    expect(within(monitorTarget).queryByTestId('tb-uds-monitor-expected-len')).toBeNull();
    expect(monitorTarget.textContent).not.toContain('0xF195');
    expect(monitorTarget.textContent).not.toContain('8 B');

    // Archived card still clearly identifies 0xF195, Build #1, and 4/4 B metadata
    const card0 = view.getByTestId('tb-uds-card-0');
    expect(card0.getAttribute('data-historical')).toBe('true');
    expect(within(card0).getByTestId('tb-uds-historical-badge-0').textContent).toBe(
      '历史记录 · 构建 #1',
    );
    expect(within(card0).getByTestId('tb-uds-card-payload-historical-0').textContent).toBe(
      '旧构建 #1',
    );
    expect(card0.textContent).toContain('0xF195');
    expect(card0.textContent).toContain('62 F1 95 41 42 43 44');
    expect(within(card0).getByTestId('tb-uds-card-length-0').textContent).toBe(
      '实际 4 B / 当时预期 4 B',
    );
    expect(card0.textContent).not.toContain('构建 #2');
    expect(card0.textContent).not.toContain('8 B');
  });

  test('Fix 3: raw multi-DID read (22 F1 95 F1 86 -> 62 F1 95 41 42 43 44 F1 86 01) does NOT render false 7 B / 4 B mismatch in UDS monitor', () => {
    const multiDidResp = {
      ...makeUdsDidReadResponse('41 42 43 44 F1 86 01', { epochMs: 30, decodedU32: null }),
      requestHex: '22 F1 95 F1 86',
      responseHex: '62 F1 95 41 42 43 44 F1 86 01',
    };
    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'DidEcu', applicationInitialized: true }),
          capabilities: mockCapabilities(),
          projection: makeDidProjection(),
          testbenchSnapshot: makeTestbenchSnapshot({ includeF195: true, sessionId: 'build-v1' }),
          testbenchBuildGeneration: 1,
          testbenchFocus: { udsTab: 'did', monitorTab: 'uds', didHex: '0xF195' },
          testbenchUdsHistory: [multiDidResp],
        }),
      }),
    );

    const card0 = view.getByTestId('tb-uds-card-0');
    expect(card0.textContent).toContain('22 F1 95 F1 86');
    expect(card0.textContent).toContain('62 F1 95 41 42 43 44 F1 86 01');
    expect(within(card0).queryByTestId('tb-uds-card-length-0')).toBeNull();
    expect(card0.textContent).not.toContain('实际 7 B');
    expect(card0.textContent).not.toContain('预期 4 B');
  });

  test('Fix 4a: prefix collision DataServices_SpeedLimit before DataServices_Speed resolves ONLY Speed.c, and ambiguous duplicate does not guess', () => {
    const objects = [
      makeObj('mod-dcm', null, '/Configuration/Dcm', 'Dcm', '/AUTOSAR/EcucDefs/Dcm', true),
      makeObj(
        'o-data-speed',
        'mod-dcm',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/Speed',
        'Speed',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
      ),
      makeObj(
        'o-data-dup',
        'mod-dcm',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/AmbiguousVal',
        'AmbiguousVal',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
      ),
      makeObj(
        'o-did-speed',
        'mod-dcm',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/SpeedDid',
        'SpeedDid',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
      ),
      makeObj(
        'o-did-speed-sig',
        'o-did-speed',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/SpeedDid/Val',
        'Val',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
      ),
      makeObj(
        'o-did-dup',
        'mod-dcm',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/AmbiguousDid',
        'AmbiguousDid',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
      ),
      makeObj(
        'o-did-dup-sig',
        'o-did-dup',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/AmbiguousDid/Val',
        'Val',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
      ),
    ];
    const fields = [
      makeField(
        'f-speed-sz',
        'o-data-speed',
        '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataByteSize',
        'integer',
        2,
      ),
      makeField(
        'f-dup-sz',
        'o-data-dup',
        '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataByteSize',
        'integer',
        2,
      ),
      makeField(
        'f-did-speed-id',
        'o-did-speed',
        '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidIdentifier',
        'integer',
        0x2001,
      ),
      makeField(
        'f-did-dup-id',
        'o-did-dup',
        '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidIdentifier',
        'integer',
        0x2002,
      ),
      makeRef(
        'r-speed-data',
        'o-did-speed-sig',
        '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataRef',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/Speed',
        'o-data-speed',
      ),
      makeRef(
        'r-dup-data',
        'o-did-dup-sig',
        '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataRef',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/AmbiguousVal',
        'o-data-dup',
      ),
    ];

    const openInFileManager = vi.fn();
    const view = render(
      React.createElement(DiagnosticsView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'PrefixEcu', applicationInitialized: true }),
          capabilities: mockCapabilities({
            projectPaths: {
              projectRoot: '/workspace/PrefixEcu',
              ecuOutputDirectory: '/workspace/PrefixEcu/out/ecu',
              buildDirectory: '/workspace/PrefixEcu/out/build',
              dbcExportDirectory: '/workspace/PrefixEcu/out/dbc',
              externalSdkDirectory: null,
              defaultEcuOutputDirectory: '/workspace/PrefixEcu/out/ecu',
              defaultBuildDirectory: '/workspace/PrefixEcu/out/build',
              defaultDbcExportDirectory: '/workspace/PrefixEcu/out/dbc',
              defaultExternalSdkDirectory: null,
              hasLocalOverride: false,
            },
          }),
          projection: mockProjection({ objects, fields }),
          integrationInspection: {
            description: {
              signals: [],
              routes: [],
              events: [],
              handles: [],
              configuration: [],
              symbols: [
                // SpeedLimit listed BEFORE Speed!
                {
                  symbol: 'ReadSpeedLimit',
                  returnType: 'Std_ReturnType',
                  arguments: [{ name: 'Data', nativeType: 'uint8*', direction: 'OUT' }],
                  declarationOwner: 'include/Rte_SpeedLimit.h',
                  definitionOwner: 'application/SpeedLimit.c',
                  consumers: ['/Application/DcmService/DataServices_SpeedLimit'],
                },
                {
                  symbol: 'ReadSpeed',
                  returnType: 'Std_ReturnType',
                  arguments: [{ name: 'Data', nativeType: 'uint8*', direction: 'OUT' }],
                  declarationOwner: 'include/Rte_Speed.h',
                  definitionOwner: 'application/Speed.c',
                  consumers: ['/Application/DcmService/DataServices_Speed'],
                },
                // Ambiguous duplicate across two different files
                {
                  symbol: 'ReadAmbiguousA',
                  returnType: 'Std_ReturnType',
                  arguments: [{ name: 'Data', nativeType: 'uint8*', direction: 'OUT' }],
                  declarationOwner: 'include/Rte_A.h',
                  definitionOwner: 'application/ModuleA.c',
                  consumers: ['/Application/DcmService/DataServices_AmbiguousVal'],
                },
                {
                  symbol: 'ReadAmbiguousB',
                  returnType: 'Std_ReturnType',
                  arguments: [{ name: 'Data', nativeType: 'uint8*', direction: 'OUT' }],
                  declarationOwner: 'include/Rte_B.h',
                  definitionOwner: 'application/ModuleB.c',
                  consumers: ['/Application/DcmService/DataServices_AmbiguousVal'],
                },
              ],
            },
          },
          openInFileManager,
        }),
      }),
    );

    // 1. SpeedDid resolves ONLY application/Speed.c (never SpeedLimit.c)
    fireEvent.click(view.container.querySelector('[data-did-row="o-did-speed"]'));
    expect(view.getByTestId('diag-did-detail-callback').textContent).toContain(
      'application/Speed.c',
    );
    expect(view.getByTestId('diag-did-detail-callback').textContent).not.toContain('SpeedLimit.c');
    const implBtn = view.getByTestId('diag-did-implement-callback');
    expect(implBtn.disabled).toBe(false);
    fireEvent.click(implBtn);
    expect(openInFileManager).toHaveBeenCalledWith('/workspace/PrefixEcu/application/Speed.c');

    // 2. AmbiguousDid does NOT guess either ModuleA.c or ModuleB.c and disables Implement Callback
    openInFileManager.mockClear();
    fireEvent.click(view.container.querySelector('[data-did-row="o-did-dup"]'));
    expect(view.getByTestId('diag-did-detail-callback').getAttribute('data-resolution')).toBe(
      'ambiguous',
    );
    expect(view.getByTestId('diag-did-detail-callback').textContent).not.toContain('ModuleA.c');
    expect(view.getByTestId('diag-did-detail-callback').textContent).not.toContain('ModuleB.c');
    const ambBtn = view.getByTestId('diag-did-implement-callback');
    expect(ambBtn.disabled).toBe(true);
    expect(ambBtn.closest('.disabled-tooltip-wrap')?.tabIndex).toBe(0);
    expect(document.getElementById(ambBtn.getAttribute('aria-describedby'))?.textContent).toContain(
      '多个回调源文件',
    );
    expect(ambBtn.hasAttribute('title')).toBe(false);
    fireEvent.click(ambBtn);
    expect(openInFileManager).not.toHaveBeenCalled();
  });

  test('Fix 4b: unmatched imported DID alongside 1 unrelated application file (Other.c) does NOT claim Other.c and disables Implement Callback', () => {
    const openInFileManager = vi.fn();
    const view = render(
      React.createElement(DiagnosticsView, {
        controller: mockController({
          native: true,
          workspace: mockWorkspace({ name: 'ImportedEcu', applicationInitialized: true }),
          capabilities: mockCapabilities({
            projectPaths: {
              projectRoot: '/workspace/ImportedEcu',
              ecuOutputDirectory: '/workspace/ImportedEcu/out/ecu',
              buildDirectory: '/workspace/ImportedEcu/out/build',
              dbcExportDirectory: '/workspace/ImportedEcu/out/dbc',
              externalSdkDirectory: null,
              defaultEcuOutputDirectory: '/workspace/ImportedEcu/out/ecu',
              defaultBuildDirectory: '/workspace/ImportedEcu/out/build',
              defaultDbcExportDirectory: '/workspace/ImportedEcu/out/dbc',
              defaultExternalSdkDirectory: null,
              hasLocalOverride: false,
            },
          }),
          projection: makeDidProjection(),
          integrationInspection: {
            description: {
              signals: [],
              routes: [],
              events: [],
              handles: [],
              configuration: [],
              symbols: [
                {
                  symbol: 'UnrelatedTask',
                  returnType: 'void',
                  arguments: [],
                  declarationOwner: 'include/Rte_Other.h',
                  definitionOwner: 'application/Other.c',
                  consumers: ['/Application/OtherService/SomethingElse'],
                },
              ],
            },
          },
          openInFileManager,
        }),
      }),
    );

    fireEvent.click(view.getByText('CustomBuildId'));
    const callbackText = view.getByTestId('diag-did-detail-callback');
    expect(callbackText.getAttribute('data-resolution')).toBe('unresolved');
    expect(callbackText.textContent).not.toContain('Other.c');
    expect(callbackText.textContent).toContain('未解析到回调符号');

    const implBtn = view.getByTestId('diag-did-implement-callback');
    expect(implBtn.disabled).toBe(true);
    expect(implBtn.closest('.disabled-tooltip-wrap')?.tabIndex).toBe(0);
    expect(
      document.getElementById(implBtn.getAttribute('aria-describedby'))?.textContent,
    ).toContain('未解析到唯一的回调源文件');
    expect(implBtn.hasAttribute('title')).toBe(false);
    fireEvent.click(implBtn);
    expect(openInFileManager).not.toHaveBeenCalled();
  });

  test('Fix 4c: unavailable native file access disables Implement Callback and projectActions never silently no-op', async () => {
    const openInFileManager = vi.fn();
    const readSource = vi.fn();
    const view = render(
      React.createElement(DiagnosticsView, {
        controller: mockController({
          native: false,
          workspace: mockWorkspace({ name: 'WebEcu', applicationInitialized: true }),
          capabilities: mockCapabilities({
            projectPaths: {
              projectRoot: '/workspace/WebEcu',
              ecuOutputDirectory: '/workspace/WebEcu/out/ecu',
              buildDirectory: '/workspace/WebEcu/out/build',
              dbcExportDirectory: '/workspace/WebEcu/out/dbc',
              externalSdkDirectory: null,
              defaultEcuOutputDirectory: '/workspace/WebEcu/out/ecu',
              defaultBuildDirectory: '/workspace/WebEcu/out/build',
              defaultDbcExportDirectory: '/workspace/WebEcu/out/dbc',
              defaultExternalSdkDirectory: null,
              hasLocalOverride: false,
            },
          }),
          projection: makeDidProjection(),
          integrationInspection: makeInspectionWithCallbacks(),
          openInFileManager,
          readSource,
        }),
      }),
    );

    fireEvent.click(view.getByText('CustomBuildId'));
    const implBtn = view.getByTestId('diag-did-implement-callback');
    expect(implBtn.disabled).toBe(true);
    expect(implBtn.closest('.disabled-tooltip-wrap')?.tabIndex).toBe(0);
    expect(
      document.getElementById(implBtn.getAttribute('aria-describedby'))?.textContent,
    ).toContain('无法打开回调源文件');
    expect(implBtn.hasAttribute('title')).toBe(false);
    fireEvent.click(implBtn);
    expect(openInFileManager).not.toHaveBeenCalled();
    expect(readSource).not.toHaveBeenCalled();

    // Also verify createProjectActions openInFileManager/readSource report error notice instead of silent no-op when native === false
    vi.resetModules();
    vi.doMock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));
    const { createProjectActions } = await import('../src/features/project/projectActions');
    const notices = [];
    const mockState = {
      workspace: mockWorkspace({ name: 'WebEcu', applicationInitialized: true }),
      capabilities: mockCapabilities(),
      projection: makeDidProjection(),
      changes: [],
      activeDocument: { kind: 'diagnostics' },
      busy: null,
    };
    const fakeSession = {
      state: mockState,
      stateRef: { current: mockState },
      capabilitiesRef: { current: mockState.capabilities },
      call: vi.fn(),
      patchState: (patch) => Object.assign(mockState, patch),
      field: (key) => (next) => {
        const value = typeof next === 'function' ? next(mockState[key]) : next;
        mockState[key] = value;
        if (key === 'notice' && value) notices.push(value);
      },
      setBusy: () => {},
      setNotice: (n) => notices.push(n),
      recordOperation: () => {},
      epoch: { current: 1 },
      running: { current: false },
    };
    const projectActions = createProjectActions(fakeSession, {
      run: vi.fn(),
      guardContext: vi.fn(),
      openDocument: vi.fn(),
      invalidateAfterEdit: vi.fn(),
      invalidateOperation: vi.fn(),
      refreshExternalSources: vi.fn(),
    });

    const opened = await projectActions.openInFileManager('/workspace/WebEcu/application/App.c');
    expect(opened).toBe(false);
    expect(notices.length).toBeGreaterThan(0);
    expect(notices[0].tone).toBe('error');

    const readOk = await projectActions.readSource('s1');
    expect(readOk).toBe(false);
    expect(notices.length).toBeGreaterThan(1);
    expect(notices[1].tone).toBe('error');
  });
});
