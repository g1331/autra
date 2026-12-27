// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import {
  buildUds1904RequestHex,
  formatFreezeFrameDidValue,
  parseUds1904SnapshotResponse,
} from '../src/features/views/TestbenchDtcDecoder';
import { buildDiagnosticsModel } from '../src/features/views/model';
import { translate } from '../src/i18n';
import { chooseSelectOption } from './support/select.mjs';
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
    current:
      value === undefined
        ? { state: 'absent' }
        : { state: 'explicit', value: { kind, lexeme: String(value) } },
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
    current: { state: 'absent' },
    reference: {
      state: 'explicit',
      dest: 'ECUC-CONTAINER-VALUE',
      rawPath: targetPath,
      target: { kind: 'existing', objectId: targetObjectId },
    },
    linkedEdit: null,
  };
}

function makeSnapshotTestbenchCatalog({ snapshotSupported = true } = {}) {
  return {
    profile: 'singlecore-ecu-v1',
    protocolVersion: 'HostBatchV2',
    defaultStepMs: 10,
    persistenceEnabled: true,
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
          name: 'BatteryVoltage',
          builtIn: false,
          readable: true,
          writable: true,
          byteLength: 4,
          sessions: [1, 3],
          writeSessions: [3],
          writeSecurityLevels: [1],
          nvmBacked: false,
        },
        {
          did: 0x2001,
          hex: '0x2001',
          name: 'CoolantTemp',
          builtIn: false,
          readable: true,
          writable: false,
          byteLength: 2,
          sessions: [1, 3],
          writeSessions: [],
          writeSecurityLevels: [],
          nvmBacked: false,
        },
      ],
      securityLevels: [],
      routines: [],
      dem: {
        statusMask: 0x7f,
        snapshotSupported,
        events: [
          {
            eventId: 1,
            name: 'Ev_OverVoltage',
            dtc: 0x123456,
            dtcHex: '0x123456',
            immediate: true,
            agingThreshold: 2,
            freezeFrameRecords: [1, 3],
            freezeFrameDids: [
              { did: 0x1234, hex: '0x1234', name: 'BatteryVoltage', byteLength: 4 },
              { did: 0x2001, hex: '0x2001', name: 'CoolantTemp', byteLength: 2 },
            ],
          },
          {
            eventId: 2,
            name: 'Ev_ShutdownOnly',
            dtc: 0x654321,
            dtcHex: '0x654321',
            immediate: false,
            agingThreshold: null,
            freezeFrameRecords: [],
            freezeFrameDids: [],
          },
        ],
      },
      persistenceEnabled: true,
      supportedServices: [0x10, 0x3e, 0x22, 0x2e, 0x27, 0x19, 0x14, 0x85],
      plannedServices: [],
    },
    networkManagement: null,
  };
}

function makeRunningSnapshot(catalog, lastUds = null) {
  return {
    state: 'running',
    freshness: 'fresh',
    staleReason: null,
    protocolVersion: 'HostBatchV2',
    binaryPath: '/tmp/ecu',
    sourceDirectory: '/tmp/src',
    buildDirectory: '/tmp/build',
    epochMs: 250,
    activeSession: 0x03,
    s3RemainingMs: 4200,
    activeSecurityLevel: 0,
    securityAttemptCount: 0,
    securityDelayRemainingMs: 0,
    securityLevelStates: [],
    dtcSettingEnabled: true,
    nvStoreActive: true,
    nvStoreLabel: 'nv-store',
    allChannelsBusSleep: false,
    nvShutdownCommitted: false,
    catalog,
    channelModes: { 0: 'STARTED' },
    nmChannels: [],
    signals: [],
    traces: [],
    lastUds,
    rawLogTail: [],
  };
}

describe('UDS 0x19 04 freeze-frame response decoder', () => {
  test('builds canonical 19 04 requests and formats 1/2/4-byte integer and ASCII values', () => {
    expect(buildUds1904RequestHex(0x123456, 0x03)).toBe('19 04 12 34 56 03');
    expect(buildUds1904RequestHex(0xc10087, 0xff)).toBe('19 04 C1 00 87 FF');

    const u8 = formatFreezeFrameDidValue('FE');
    expect(u8.primary).toBe('254');
    expect(u8.secondary).toContain('int8 -2');

    const u16 = formatFreezeFrameDidValue('01 90');
    expect(u16.primary).toBe('400');
    expect(u16.secondary).toContain('0x0190');

    const u32 = formatFreezeFrameDidValue('11 22 33 44');
    expect(u32.primary).toBe('287454020');
    expect(u32.secondary).toContain('0x11223344');

    const ascii = formatFreezeFrameDidValue('56 49 4E 30 30 31');
    expect(ascii.primary).toBe('"VIN001"');
    expect(ascii.ascii).toBe('VIN001');

    const raw = formatFreezeFrameDidValue('01 02 03 04 05 06');
    expect(raw.primary).toBe('6 B');
    expect(raw.secondary).toBe('UINT8_N');
  });

  test('parses multi-record 59 04 responses, empty 6-byte responses, and truncated payloads', () => {
    const catalog = makeSnapshotTestbenchCatalog().diagnostic;

    const multi = parseUds1904SnapshotResponse(
      '59 04 12 34 56 2F 01 02 12 34 11 22 33 44 20 01 00 5A 03 01 12 34 00 00 01 90',
      '19 04 12 34 56 FF',
      catalog,
    );
    expect(multi).not.toBeNull();
    expect(multi.dtcHex).toBe('0x123456');
    expect(multi.statusByte).toBe(0x2f);
    expect(multi.eventName).toBe('Ev_OverVoltage');
    expect(multi.requestedRecordNumber).toBe(0xff);
    expect(multi.parseError).toBeNull();
    expect(multi.records).toHaveLength(2);
    expect(multi.records[0].recordNumber).toBe(1);
    expect(multi.records[0].dids[0]).toMatchObject({
      didHex: '0x1234',
      name: 'BatteryVoltage',
      dataHex: '11 22 33 44',
      decodedU32: 0x11223344,
    });
    expect(multi.records[0].dids[1]).toMatchObject({
      didHex: '0x2001',
      name: 'CoolantTemp',
      dataHex: '00 5A',
      decodedU32: 90,
    });
    expect(multi.records[1].recordNumber).toBe(3);
    expect(multi.records[1].dids[0].decodedU32).toBe(400);

    const empty = parseUds1904SnapshotResponse('59 04 12 34 56 60', '19 04 12 34 56 03', catalog);
    expect(empty.records).toHaveLength(0);
    expect(empty.statusByte).toBe(0x60);
    expect(empty.parseError).toBeNull();

    const truncated = parseUds1904SnapshotResponse(
      '59 04 12 34 56 2F 03 01 12 34 11',
      '19 04 12 34 56 03',
      catalog,
    );
    expect(truncated.parseError).toBe('truncated_did_data:0x1234');
  });
});

describe('TestbenchView UDS 0x19 04 console and snapshot monitor', () => {
  test('state 1: selects DTC + record (specific & 0xFF), dispatches 19 04, and renders grouped decoded records', () => {
    const catalog = makeSnapshotTestbenchCatalog({ snapshotSupported: true });
    const capturedUds = {
      epochMs: 250,
      requestHex: '19 04 12 34 56 FF',
      responseHex: '59 04 12 34 56 2F 01 02 12 34 11 22 33 44 20 01 00 5A 03 01 12 34 00 00 01 90',
      status: 'positive',
      serviceId: 0x19,
      responseSid: 0x59,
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
      dtcSubfunction: 0x04,
      dtcStatusAvailabilityMask: null,
      dtcCount: null,
      dtcRecords: [],
      dtcSnapshot: null,
      dtcSettingOn: null,
      rcrrpCount: 0,
      nrcCode: null,
      nrcName: null,
      nrcDescriptionZh: null,
      nrcDescriptionEn: null,
      frameCount: 3,
    };
    const sendVirtualEcuUds = vi.fn().mockResolvedValue(undefined);
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      capabilities: mockCapabilities(),
      testbenchSnapshot: makeRunningSnapshot(catalog, capturedUds),
      testbenchUdsHistory: [capturedUds],
      sendVirtualEcuUds,
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    expect(view.container.querySelectorAll('select')).toHaveLength(0);

    // Switch UDS console to DTC tab and choose 0x04
    fireEvent.click(view.getByTestId('tb-uds-tab-dtc'));
    const dtcPanel = view.getByTestId('tb-uds-panel-dtc');
    chooseSelectOption(
      within(dtcPanel).getByRole('combobox', { name: translate('editor.testbench.dtcSubfnLabel') }),
      '04',
    );

    expect(view.getByTestId('tb-dtc-snapshot-meta').textContent).toContain('0x1234 BatteryVoltage');
    expect(view.getByTestId('tb-dtc-snapshot-meta').textContent).toContain(
      translate('editor.testbench.dtcSnapshotAgingTag', { count: 2 }),
    );

    // Default record #1 -> sends 19 04 12 34 56 01
    fireEvent.click(view.getByTestId('tb-dtc-snapshot-read-btn'));
    expect(sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '19 04 12 34 56 01',
      label: 'Read Freeze-Frame 0x123456',
    });

    // Switch record number to 0xFF -> sends 19 04 12 34 56 FF
    chooseSelectOption(
      within(dtcPanel).getByRole('combobox', {
        name: translate('editor.testbench.dtcSnapshotRecordLabel'),
      }),
      'FF',
    );
    fireEvent.click(view.getByTestId('tb-dtc-snapshot-read-btn'));
    expect(sendVirtualEcuUds).toHaveBeenLastCalledWith({
      requestHex: '19 04 12 34 56 FF',
      label: 'Read Freeze-Frame 0x123456',
    });

    // Switch right monitor to UDS tab and verify grouped freeze-frame table
    fireEvent.click(view.getByTestId('tb-tab-uds'));
    const ffSnap = view.getByTestId('tb-ff-snapshot');
    expect(ffSnap.textContent).toContain('0x123456');
    expect(ffSnap.textContent).toContain('Ev_OverVoltage');
    expect(ffSnap.textContent).toContain('CDTC');
    expect(view.getByTestId('tb-ff-record-1').textContent).toContain('BatteryVoltage');
    expect(view.getByTestId('tb-ff-record-1').textContent).toContain('11 22 33 44');
    expect(view.getByTestId('tb-ff-record-1').textContent).toContain('287454020');
    expect(view.getByTestId('tb-ff-record-1').textContent).toContain('CoolantTemp');
    expect(view.getByTestId('tb-ff-record-1').textContent).toContain('90');
    expect(view.getByTestId('tb-ff-record-3').textContent).toContain('400');
  });

  test('state 2: renders honest empty snapshot notice when DTC exists but 0 records captured', () => {
    const catalog = makeSnapshotTestbenchCatalog({ snapshotSupported: true });
    const emptyUds = {
      epochMs: 310,
      requestHex: '19 04 12 34 56 03',
      responseHex: '59 04 12 34 56 60',
      status: 'positive',
      serviceId: 0x19,
      responseSid: 0x59,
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
      dtcSubfunction: 0x04,
      dtcStatusAvailabilityMask: null,
      dtcCount: null,
      dtcRecords: [],
      dtcSnapshot: null,
      dtcSettingOn: null,
      rcrrpCount: 0,
      nrcCode: null,
      nrcName: null,
      nrcDescriptionZh: null,
      nrcDescriptionEn: null,
      frameCount: 1,
    };
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      capabilities: mockCapabilities(),
      testbenchSnapshot: makeRunningSnapshot(catalog, emptyUds),
      testbenchUdsHistory: [emptyUds],
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    fireEvent.click(view.getByTestId('tb-tab-uds'));
    const emptyBox = view.getByTestId('tb-ff-snap-empty');
    expect(emptyBox.textContent).toContain('0x60');
    expect(emptyBox.textContent).toContain(translate('editor.testbench.ffSnapEmptyTitle'));
  });

  test('state 3: renders NRC 0x31 and 0x7F explanations and remediation for negative 0x19 04 responses', () => {
    const catalog = makeSnapshotTestbenchCatalog({ snapshotSupported: true });
    const nrc31 = {
      epochMs: 340,
      requestHex: '19 04 12 34 56 09',
      responseHex: '7F 19 31',
      status: 'negative',
      serviceId: 0x19,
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
      rcrrpCount: 0,
      nrcCode: 0x31,
      nrcName: 'requestOutOfRange',
      nrcDescriptionZh: '请求超出范围：目标 DID / Routine ID / DTC 组未配置',
      nrcDescriptionEn: 'Request out of range',
      frameCount: 1,
    };
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      capabilities: mockCapabilities(),
      testbenchSnapshot: makeRunningSnapshot(catalog, nrc31),
      testbenchUdsHistory: [nrc31],
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    fireEvent.click(view.getByTestId('tb-tab-uds'));
    const negBox = view.getByTestId('tb-ff-snap-negative');
    expect(negBox.textContent).toContain('NRC 0x31');
    expect(negBox.textContent).toContain('requestOutOfRange');
    expect(negBox.textContent).toContain('Request out of range');
  });

  test('state 4: disables 0x19 04 and explains reason when project has not enabled snapshot subfunction', () => {
    const catalog = makeSnapshotTestbenchCatalog({ snapshotSupported: false });
    const sendVirtualEcuUds = vi.fn().mockResolvedValue(undefined);
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      capabilities: mockCapabilities(),
      testbenchSnapshot: makeRunningSnapshot(catalog),
      sendVirtualEcuUds,
    });

    const view = render(React.createElement(TestbenchView, { controller }));
    fireEvent.click(view.getByTestId('tb-uds-tab-dtc'));
    const dtcPanel = view.getByTestId('tb-uds-panel-dtc');
    chooseSelectOption(
      within(dtcPanel).getByRole('combobox', { name: translate('editor.testbench.dtcSubfnLabel') }),
      '04',
    );

    expect(view.getByTestId('tb-dtc-snapshot-disabled').textContent).toBe(
      translate('editor.testbench.dtcSnapshotDisabledHint'),
    );
    const btn = view.getByTestId('tb-dtc-snapshot-read-btn');
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(sendVirtualEcuUds).not.toHaveBeenCalled();
  });
});

describe('DiagnosticsView Dem freeze-frame and aging display', () => {
  test('renders configured freeze-frame records, bound DIDs, aging threshold, and clean dashes for unconfigured events', () => {
    const objects = [
      makeObj('mod-dcm', null, '/Config/Dcm', 'Dcm', '/AUTOSAR/EcucDefs/Dcm', true),
      makeObj(
        'o-svc-19',
        'mod-dcm',
        '/Config/Dcm/Svc19',
        'Svc19',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
      ),
      makeObj(
        'o-sub-04',
        'o-svc-19',
        '/Config/Dcm/Svc19/Sub4',
        'Sub4',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService/DcmDsdSubService',
      ),
      makeObj(
        'o-did-dcm',
        'mod-dcm',
        '/Config/Dcm/DcmConfigSet/DcmDsp/BatteryVoltage',
        'BatteryVoltage',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
      ),
      makeObj('mod-dem', null, '/Config/Dem', 'Dem', '/AUTOSAR/EcucDefs/Dem', true),
      makeObj(
        'o-dem-cycle',
        'mod-dem',
        '/Config/Dem/General/IgnCycle',
        'IgnCycle',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemOperationCycle',
      ),
      makeObj(
        'o-dem-elem',
        'mod-dem',
        '/Config/Dem/General/EnvVolt',
        'EnvVolt',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemDataElementClass/DemExternalCSDataElementClass',
      ),
      makeObj(
        'o-dem-did',
        'mod-dem',
        '/Config/Dem/General/ValueDid',
        'ValueDid',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemDidClass',
      ),
      makeObj(
        'o-dem-ff',
        'mod-dem',
        '/Config/Dem/General/FrameClass',
        'FrameClass',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemFreezeFrameClass',
      ),
      makeObj(
        'o-dem-rec',
        'mod-dem',
        '/Config/Dem/General/Rec3',
        'Rec3',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemFreezeFrameRecordClass',
      ),
      makeObj(
        'o-dem-recnum',
        'mod-dem',
        '/Config/Dem/General/RecNumbers',
        'RecNumbers',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemFreezeFrameRecNumClass',
      ),
      makeObj(
        'o-dem-attrs-ff',
        'mod-dem',
        '/Config/Dem/Config/SnapshotAttributes',
        'SnapshotAttributes',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTCAttributes',
      ),
      makeObj(
        'o-dem-attrs-plain',
        'mod-dem',
        '/Config/Dem/Config/PlainAttributes',
        'PlainAttributes',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTCAttributes',
      ),
      makeObj(
        'o-dtc-1',
        'mod-dem',
        '/Config/Dem/Config/DtcOverVolt',
        'DtcOverVolt',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
      ),
      makeObj(
        'o-dtc-2',
        'mod-dem',
        '/Config/Dem/Config/DtcPlain',
        'DtcPlain',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
      ),
      makeObj(
        'o-ev-1',
        'mod-dem',
        '/Config/Dem/Config/Ev_OverVoltage',
        'Ev_OverVoltage',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
      ),
      makeObj(
        'o-ev-2',
        'mod-dem',
        '/Config/Dem/Config/Ev_PlainFault',
        'Ev_PlainFault',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
      ),
      makeObj('mod-nvm', null, '/Config/NvM', 'NvM', '/AUTOSAR/EcucDefs/NvM', true),
      makeObj(
        'o-nvm-dem',
        'mod-nvm',
        '/Config/NvM/DemPrimaryBlock',
        'DemPrimaryBlock',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
      ),
      makeObj(
        'o-dem-nvref',
        'mod-dem',
        '/Config/Dem/General/Storage',
        'Storage',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemNvRamBlockId',
      ),
    ];

    const fields = [
      makeField('f-svc-19', 'o-svc-19', '.../DcmDsdSidTabServiceId', 'integer', 0x19),
      makeField('f-sub-04', 'o-sub-04', '.../DcmDsdSubServiceId', 'integer', 4),
      makeField('f-sub-04-used', 'o-sub-04', '.../DcmDsdSubServiceUsed', 'boolean', 'true'),
      makeField('f-did-dcm', 'o-did-dcm', '.../DcmDspDidIdentifier', 'integer', 0x1234),
      makeField('f-cyc-id', 'o-dem-cycle', '.../DemOperationCycleId', 'integer', 0),
      makeField('f-elem-sz', 'o-dem-elem', '.../DemDataElementArraySize', 'integer', 4),
      makeField('f-dem-did-id', 'o-dem-did', '.../DemDidIdentifier', 'integer', 0x1234),
      makeRef(
        'r-dem-did-elem',
        'o-dem-did',
        '.../DemDidDataElementClassRef',
        '/Config/Dem/General/EnvVolt',
        'o-dem-elem',
      ),
      makeRef(
        'r-ff-did',
        'o-dem-ff',
        '.../DemDidClassRef',
        '/Config/Dem/General/ValueDid',
        'o-dem-did',
      ),
      makeField('f-rec-num', 'o-dem-rec', '.../DemFreezeFrameRecordNumber', 'integer', 3),
      makeRef(
        'r-rec-list',
        'o-dem-recnum',
        '.../DemFreezeFrameRecordClassRef',
        '/Config/Dem/General/Rec3',
        'o-dem-rec',
      ),
      makeField('f-aging', 'o-dem-attrs-ff', '.../DemAgingCycleCounterThreshold', 'integer', 2),
      makeRef(
        'r-aging-cyc',
        'o-dem-attrs-ff',
        '.../DemAgingCycleRef',
        '/Config/Dem/General/IgnCycle',
        'o-dem-cycle',
      ),
      makeRef(
        'r-attrs-ff',
        'o-dem-attrs-ff',
        '.../DemFreezeFrameClassRef',
        '/Config/Dem/General/FrameClass',
        'o-dem-ff',
      ),
      makeRef(
        'r-attrs-rec',
        'o-dem-attrs-ff',
        '.../DemFreezeFrameRecNumClassRef',
        '/Config/Dem/General/RecNumbers',
        'o-dem-recnum',
      ),
      makeField('f-dtc-1', 'o-dtc-1', '.../DemDtcValue', 'integer', 0x123456),
      makeField(
        'f-sto-1',
        'o-dtc-1',
        '.../DemNvStorageStrategy',
        'enumeration',
        'IMMEDIATE_AT_FIRST_OCCURRENCE',
      ),
      makeRef(
        'r-dtc-1-attrs',
        'o-dtc-1',
        '.../DemDTCAttributesRef',
        '/Config/Dem/Config/SnapshotAttributes',
        'o-dem-attrs-ff',
      ),
      makeField('f-dtc-2', 'o-dtc-2', '.../DemDtcValue', 'integer', 0x654321),
      makeField('f-sto-2', 'o-dtc-2', '.../DemNvStorageStrategy', 'enumeration', 'DURING_SHUTDOWN'),
      makeRef(
        'r-dtc-2-attrs',
        'o-dtc-2',
        '.../DemDTCAttributesRef',
        '/Config/Dem/Config/PlainAttributes',
        'o-dem-attrs-plain',
      ),
      makeField('f-ev-1-id', 'o-ev-1', '.../DemEventId', 'integer', 1),
      makeField('f-ev-1-conf', 'o-ev-1', '.../DemEventConfirmationThreshold', 'integer', 1),
      makeRef('r-ev-1-dtc', 'o-ev-1', '.../DemDTCRef', '/Config/Dem/Config/DtcOverVolt', 'o-dtc-1'),
      makeRef(
        'r-ev-1-cyc',
        'o-ev-1',
        '.../DemOperationCycleRef',
        '/Config/Dem/General/IgnCycle',
        'o-dem-cycle',
      ),
      makeField('f-ev-2-id', 'o-ev-2', '.../DemEventId', 'integer', 2),
      makeField('f-ev-2-conf', 'o-ev-2', '.../DemEventConfirmationThreshold', 'integer', 2),
      makeRef('r-ev-2-dtc', 'o-ev-2', '.../DemDTCRef', '/Config/Dem/Config/DtcPlain', 'o-dtc-2'),
      makeRef(
        'r-ev-2-cyc',
        'o-ev-2',
        '.../DemOperationCycleRef',
        '/Config/Dem/General/IgnCycle',
        'o-dem-cycle',
      ),
      makeField('f-nvm-id', 'o-nvm-dem', '.../NvMNvramBlockIdentifier', 'integer', 2),
      // Ev1: 2 + 1 (aging) + 1 * (2 + 2 + 4) = 11 B; Ev2: 2 B -> total 13 B
      makeField('f-nvm-len', 'o-nvm-dem', '.../NvMNvBlockLength', 'integer', 13),
      makeRef(
        'r-dem-nvm',
        'o-dem-nvref',
        '.../DemNvRamBlockIdRef',
        '/Config/NvM/DemPrimaryBlock',
        'o-nvm-dem',
      ),
    ];

    const projection = mockProjection({ objects, fields });
    const model = buildDiagnosticsModel(projection, null, []);
    expect(model.dem.snapshotServiceEnabled).toBe(true);
    expect(model.dem.expectedNvmBytes).toBe(13);
    expect(model.nvm.blocks[0].demLengthMismatch).toBe(false);

    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      capabilities: mockCapabilities(),
      diagFocus: { tab: 'dem' },
    });
    const view = render(React.createElement(DiagnosticsView, { controller }));
    expect(view.container.querySelectorAll('select')).toHaveLength(0);

    expect(view.getByTestId('dem-snapshot-enabled-tag').textContent).toContain('UDS 0x19 04');
    const ffCell1 = view.getByTestId('dem-event-ff-o-ev-1');
    expect(ffCell1.textContent).toContain('#3');
    expect(ffCell1.textContent).toContain('0x1234 BatteryVoltage · 4B');
    expect(ffCell1.querySelectorAll('input, select')).toHaveLength(0);

    const agingCell1 = view.getByTestId('dem-event-aging-o-ev-1');
    expect(agingCell1.textContent).toContain(translate('editor.diag.demAgingCycles', { count: 2 }));
    expect(agingCell1.querySelectorAll('input, select')).toHaveLength(0);

    expect(view.getByTestId('dem-event-ff-o-ev-2').textContent?.trim()).toBe('—');
    expect(view.getByTestId('dem-event-aging-o-ev-2').textContent?.trim()).toBe('—');
  });
});
