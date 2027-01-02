// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: tauriMocks.invoke,
}));

import { CommunicationView } from '../src/features/views/CommunicationView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { clearDbcExtractMetaCache } from '../src/features/views/useDbcExtractMeta';
import { collectCanChannels } from '../src/features/views/model/canChannels';
import { indexProjection } from '../src/features/views/model/shared';
import { resolveUniqueCatalogRxTarget } from '../src/features/views/model/testbenchHandoff';
import { previewLanguage, translate } from '../src/i18n';
import { makeField, makeObj, makeRef } from './support/projection-fixtures.mjs';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { makeDualChannelCatalog, makeRunningDualSnapshot } from './support/testbench-fixtures.mjs';

class MockResizeObserver {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  globalThis.ResizeObserver = MockResizeObserver;
  clearDbcExtractMetaCache();
  tauriMocks.invoke.mockReset();
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearDbcExtractMetaCache();
  vi.clearAllMocks();
  previewLanguage('system');
});

/**
 * Builds a realistic dual-channel ECUC projection where CanControllers are named
 * `Controller` and `Controller1` with explicit/absent/duplicate `CanControllerId`,
 * two Extract CAN clusters exist without `SysTPduTo*TriggeringRef`, and `integrationInspection`
 * is `null` (matching freshly opened projects, post-assembly edits, and post-build Testbench).
 */
function makeGenericControllerDualProjection({
  controller0Id = '0',
  controller1Id = '1',
  controller0AbsentWithDefault = false,
  can1IdType = 'STANDARD_CAN',
  can1Dlc = 8,
  includeISignalLinks = false,
  can0HasISignalLink = true,
  includeExtractObjects = false,
  sources = [],
} = {}) {
  const objects = [
    makeObj('mod-can', null, '/Configuration/Can', 'Can', '/AUTOSAR/EcucDefs/Can', true),
    makeObj('mod-canif', null, '/Configuration/CanIf', 'CanIf', '/AUTOSAR/EcucDefs/CanIf', true),
    makeObj('mod-com', null, '/Configuration/Com', 'Com', '/AUTOSAR/EcucDefs/Com', true),
    makeObj('mod-ecuc', null, '/Configuration/EcuC', 'EcuC', '/AUTOSAR/EcucDefs/EcuC', true),
    {
      objectId: 'cluster-0',
      parentId: null,
      sourceId: 'src-extract',
      path: '/Extract/ClusterA',
      shortName: 'ClusterA',
      kind: 'CAN-CLUSTER',
      definitionId: null,
      writable: false,
      reason: null,
    },
    {
      objectId: 'cluster-1',
      parentId: null,
      sourceId: 'src-extract',
      path: '/Extract/ClusterB',
      shortName: 'ClusterB',
      kind: 'CAN-CLUSTER',
      definitionId: null,
      writable: false,
      reason: null,
    },
    makeObj(
      'can-ctrl-0',
      'mod-can',
      '/Configuration/Can/CanConfigSet/Controller',
      'Controller',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj(
      'can-ctrl-1',
      'mod-can',
      '/Configuration/Can/CanConfigSet/Controller1',
      'Controller1',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj(
      'canif-ctrl-0',
      'mod-canif',
      '/Configuration/CanIf/CanIfCtrlDrvCfg/Controller',
      'Controller',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    ),
    makeObj(
      'canif-ctrl-1',
      'mod-canif',
      '/Configuration/CanIf/CanIfCtrlDrvCfg/Controller1',
      'Controller1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    ),
    makeObj(
      'hrh-0',
      'mod-canif',
      '/Configuration/CanIf/CanIfInitCfg/Hrh0',
      'Hrh0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
    ),
    makeObj(
      'hrh-1',
      'mod-canif',
      '/Configuration/CanIf/CanIfInitCfg/Hrh1',
      'Hrh1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
    ),
    makeObj(
      'pdu-can0-rx',
      'mod-ecuc',
      '/Configuration/EcuC/Pdu_CAN0_ChassisRx',
      'Pdu_CAN0_ChassisRx',
      '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
    ),
    makeObj(
      'pdu-can1-rx',
      'mod-ecuc',
      '/Configuration/EcuC/Pdu_CAN1_ChassisRx',
      'Pdu_CAN1_ChassisRx',
      '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
    ),
    makeObj(
      'obj-can0-rx',
      'mod-canif',
      '/Config/CanIf/Rx_CAN0_Chassis',
      'ChassisRx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    makeObj(
      'obj-can1-rx',
      'mod-canif',
      '/Config/CanIf/Rx_CAN1_Chassis',
      'ChassisRx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    makeObj(
      'com-ipdu-can0-rx',
      'mod-com',
      '/Config/Com/IPdu_CAN0_Chassis',
      'ChassisRx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    makeObj(
      'com-ipdu-can1-rx',
      'mod-com',
      '/Config/Com/IPdu_CAN1_Chassis',
      'ChassisRx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    makeObj(
      'obj-can0-sig-speed',
      'mod-com',
      '/Config/Com/Sig_CAN0_VehicleSpeed',
      'VehicleSpeed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObj(
      'obj-can0-sig-mode',
      'mod-com',
      '/Config/Com/Sig_CAN0_DriveMode',
      'DriveMode',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObj(
      'obj-can1-sig-speed',
      'mod-com',
      '/Config/Com/Sig_CAN1_VehicleSpeed',
      'VehicleSpeed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObj(
      'obj-can1-sig-mode',
      'mod-com',
      '/Config/Com/Sig_CAN1_DriveMode',
      'DriveMode',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
  ];

  if (includeExtractObjects) {
    objects.push(
      {
        objectId: 'map-can0-mode',
        parentId: null,
        sourceId: 'src-extract',
        path: '/Extract/CAN0/ChassisRxPdu/DriveModeMap',
        shortName: 'DriveModeMap',
        kind: 'I-SIGNAL-TO-I-PDU-MAPPING',
        definitionId: null,
        writable: false,
        reason: null,
      },
      {
        objectId: 'isig-can0-mode',
        parentId: null,
        sourceId: 'src-extract',
        path: '/Extract/CAN0/DriveModeSignal',
        shortName: 'DriveModeSignal',
        kind: 'I-SIGNAL',
        definitionId: null,
        writable: false,
        reason: null,
      },
      {
        objectId: 'map-can1-mode',
        parentId: null,
        sourceId: 'src-extract',
        path: '/Extract/CAN1/ChassisRxPdu/DriveModeMap',
        shortName: 'DriveModeMap',
        kind: 'I-SIGNAL-TO-I-PDU-MAPPING',
        definitionId: null,
        writable: false,
        reason: null,
      },
      {
        objectId: 'isig-can1-mode',
        parentId: null,
        sourceId: 'src-extract',
        path: '/Extract/CAN1/DriveModeSignal',
        shortName: 'DriveModeSignal',
        kind: 'I-SIGNAL',
        definitionId: null,
        writable: false,
        reason: null,
      },
    );
  }

  const objPathById = new Map(objects.map((o) => [o.objectId, o.path]));
  const refField = (id, srcId, defName, targetId) =>
    makeRef(id, srcId, `/AUTOSAR/EcucDefs/${defName}`, objPathById.get(targetId), targetId);

  const fields = [];
  if (controller0AbsentWithDefault) {
    fields.push({
      ...makeField(
        'f-ctrl0-id',
        'can-ctrl-0',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        'integer',
        '0',
      ),
      current: { state: 'absent' },
      defaultValue: { kind: 'integer', lexeme: '0' },
    });
  } else if (controller0Id !== null) {
    fields.push(
      makeField(
        'f-ctrl0-id',
        'can-ctrl-0',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        'integer',
        controller0Id,
      ),
    );
  }
  if (controller1Id !== null) {
    fields.push(
      makeField(
        'f-ctrl1-id',
        'can-ctrl-1',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        'integer',
        controller1Id,
      ),
    );
  }

  fields.push(
    makeField(
      'f-c0-id',
      'obj-can0-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanId',
      'integer',
      0x100,
    ),
    makeField(
      'f-c0-type',
      'obj-can0-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_CAN',
    ),
    makeField(
      'f-c0-dlc',
      'obj-can0-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduDataLength',
      'integer',
      8,
    ),
    makeField(
      'f-c1-id',
      'obj-can1-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanId',
      'integer',
      0x100,
    ),
    makeField(
      'f-c1-type',
      'obj-can1-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanIdType',
      'enumeration',
      can1IdType,
    ),
    makeField(
      'f-c1-dlc',
      'obj-can1-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduDataLength',
      'integer',
      can1Dlc,
    ),
    makeField(
      'f-s0-pos',
      'obj-can0-sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComBitPosition',
      'integer',
      0,
    ),
    makeField('f-s0-len', 'obj-can0-sig-speed', '/AUTOSAR/EcucDefs/Com/ComBitSize', 'integer', 16),
    makeField(
      'f-s0-typ',
      'obj-can0-sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComSignalType',
      'enumeration',
      'UINT16',
    ),
    makeField(
      'f-s0m-pos',
      'obj-can0-sig-mode',
      '/AUTOSAR/EcucDefs/Com/ComBitPosition',
      'integer',
      16,
    ),
    makeField('f-s0m-len', 'obj-can0-sig-mode', '/AUTOSAR/EcucDefs/Com/ComBitSize', 'integer', 8),
    makeField(
      'f-s0m-typ',
      'obj-can0-sig-mode',
      '/AUTOSAR/EcucDefs/Com/ComSignalType',
      'enumeration',
      'UINT8',
    ),
    makeField(
      'f-s1-pos',
      'obj-can1-sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComBitPosition',
      'integer',
      0,
    ),
    makeField('f-s1-len', 'obj-can1-sig-speed', '/AUTOSAR/EcucDefs/Com/ComBitSize', 'integer', 16),
    makeField(
      'f-s1-typ',
      'obj-can1-sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComSignalType',
      'enumeration',
      'UINT16',
    ),
    makeField(
      'f-s1m-pos',
      'obj-can1-sig-mode',
      '/AUTOSAR/EcucDefs/Com/ComBitPosition',
      'integer',
      16,
    ),
    makeField('f-s1m-len', 'obj-can1-sig-mode', '/AUTOSAR/EcucDefs/Com/ComBitSize', 'integer', 8),
    makeField(
      'f-s1m-typ',
      'obj-can1-sig-mode',
      '/AUTOSAR/EcucDefs/Com/ComSignalType',
      'enumeration',
      'UINT8',
    ),
    refField('r-ctrl-0', 'canif-ctrl-0', 'CanIf/CanIfCtrlCanCtrlRef', 'can-ctrl-0'),
    refField('r-ctrl-1', 'canif-ctrl-1', 'CanIf/CanIfCtrlCanCtrlRef', 'can-ctrl-1'),
    refField('r-hrh-0', 'hrh-0', 'CanIf/CanIfHrhCanCtrlIdRef', 'canif-ctrl-0'),
    refField('r-hrh-1', 'hrh-1', 'CanIf/CanIfHrhCanCtrlIdRef', 'canif-ctrl-1'),
    refField('r-c0-hrh', 'obj-can0-rx', 'CanIf/CanIfRxPduHrhIdRef', 'hrh-0'),
    refField('r-c0-pdu', 'obj-can0-rx', 'CanIf/CanIfRxPduRef', 'pdu-can0-rx'),
    refField('r-c1-hrh', 'obj-can1-rx', 'CanIf/CanIfRxPduHrhIdRef', 'hrh-1'),
    refField('r-c1-pdu', 'obj-can1-rx', 'CanIf/CanIfRxPduRef', 'pdu-can1-rx'),
    refField('r-com-c0-pdu', 'com-ipdu-can0-rx', 'Com/ComPduIdRef', 'pdu-can0-rx'),
    refField('r-com-c0-sig1', 'com-ipdu-can0-rx', 'Com/ComIPduSignalRef', 'obj-can0-sig-speed'),
    refField('r-com-c0-sig2', 'com-ipdu-can0-rx', 'Com/ComIPduSignalRef', 'obj-can0-sig-mode'),
    refField('r-com-c1-pdu', 'com-ipdu-can1-rx', 'Com/ComPduIdRef', 'pdu-can1-rx'),
    refField('r-com-c1-sig1', 'com-ipdu-can1-rx', 'Com/ComIPduSignalRef', 'obj-can1-sig-speed'),
    refField('r-com-c1-sig2', 'com-ipdu-can1-rx', 'Com/ComIPduSignalRef', 'obj-can1-sig-mode'),
  );

  if (includeISignalLinks) {
    if (can0HasISignalLink) {
      fields.push(
        makeRef(
          'r-s0m-sys',
          'obj-can0-sig-mode',
          '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSystemTemplateSystemSignalRef',
          '/Extract/CAN0/ChassisRxPdu/DriveModeMap',
          includeExtractObjects ? 'map-can0-mode' : null,
          'I-SIGNAL-TO-I-PDU-MAPPING',
        ),
      );
    }
    fields.push(
      makeRef(
        'r-s1m-sys',
        'obj-can1-sig-mode',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSystemTemplateSystemSignalRef',
        '/Extract/CAN1/ChassisRxPdu/DriveModeMap',
        includeExtractObjects ? 'map-can1-mode' : null,
        'I-SIGNAL-TO-I-PDU-MAPPING',
      ),
    );
    if (includeExtractObjects) {
      fields.push(
        makeRef(
          'r-map0-isig',
          'map-can0-mode',
          'I-SIGNAL-TO-I-PDU-MAPPING#I-SIGNAL-REF',
          '/Extract/CAN0/DriveModeSignal',
          'isig-can0-mode',
          'I-SIGNAL',
        ),
        makeRef(
          'r-map1-isig',
          'map-can1-mode',
          'I-SIGNAL-TO-I-PDU-MAPPING#I-SIGNAL-REF',
          '/Extract/CAN1/DriveModeSignal',
          'isig-can1-mode',
          'I-SIGNAL',
        ),
      );
    }
  }

  return mockProjection({
    projectPath: '/workspace/proj-r2/ecu.autra',
    workspaceEpoch: 'epoch-proj-r2',
    sources,
    objects,
    fields,
    references: [],
  });
}

function makeDualChannelCatalogWithCan0DriveMode(overrides = {}) {
  const base = makeDualChannelCatalog();
  base.channels = [
    {
      controllerId: 0,
      name: 'CAN0',
      physicalChannel: '/Extract/ClusterA/Channel',
      fdEnabled: false,
      nominalBitrate: 500000,
      dataBitrate: null,
      brs: false,
    },
    {
      controllerId: 1,
      name: 'CAN1',
      physicalChannel: '/Extract/ClusterB/Channel',
      fdEnabled: true,
      nominalBitrate: 500000,
      dataBitrate: 2000000,
      brs: true,
    },
  ];
  base.frames[0].signals.push({
    id: '/Config/Com/Sig_CAN0_DriveMode',
    name: 'DriveMode',
    comSignalPath: '/Config/Com/Sig_CAN0_DriveMode',
    framePath: '/Frames/CAN0_ChassisRx',
    startBit: 16,
    bitLength: 8,
    bigEndian: false,
    signed: false,
    nativeType: 'uint8',
    signalKind: 'integer',
    initialValue: 0,
    minValue: 0,
    maxValue: 255,
  });
  if (overrides.can1FramePatch) {
    Object.assign(base.frames[1], overrides.can1FramePatch);
  }
  return base;
}

const DUAL_CHANNEL_ENUM_EXTRACT_ARXML = `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR>
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <AR-PACKAGES>
        <AR-PACKAGE>
          <SHORT-NAME>CAN0</SHORT-NAME>
          <ELEMENTS>
            <I-SIGNAL-I-PDU>
              <SHORT-NAME>ChassisRxPdu</SHORT-NAME>
              <I-SIGNAL-TO-PDU-MAPPINGS>
                <I-SIGNAL-TO-I-PDU-MAPPING>
                  <SHORT-NAME>DriveModeMap</SHORT-NAME>
                  <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/CAN0/DriveModeSignal</I-SIGNAL-REF>
                </I-SIGNAL-TO-I-PDU-MAPPING>
              </I-SIGNAL-TO-PDU-MAPPINGS>
            </I-SIGNAL-I-PDU>
            <I-SIGNAL>
              <SHORT-NAME>DriveModeSignal</SHORT-NAME>
            </I-SIGNAL>
          </ELEMENTS>
        </AR-PACKAGE>
        <AR-PACKAGE>
          <SHORT-NAME>CAN1</SHORT-NAME>
          <ELEMENTS>
            <I-SIGNAL-I-PDU>
              <SHORT-NAME>ChassisRxPdu</SHORT-NAME>
              <I-SIGNAL-TO-PDU-MAPPINGS>
                <I-SIGNAL-TO-I-PDU-MAPPING>
                  <SHORT-NAME>DriveModeMap</SHORT-NAME>
                  <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/CAN1/DriveModeSignal</I-SIGNAL-REF>
                </I-SIGNAL-TO-I-PDU-MAPPING>
              </I-SIGNAL-TO-PDU-MAPPINGS>
            </I-SIGNAL-I-PDU>
            <I-SIGNAL>
              <SHORT-NAME>DriveModeSignal</SHORT-NAME>
              <ADMIN-DATA>
                <SDGS>
                  <SDG GID="DbcSource">
                    <SD GID="signalName">DriveMode</SD>
                    <SD GID="valueTable">[{"value":0,"description":"Park"},{"value":2,"description":"Drive"}]</SD>
                  </SDG>
                </SDGS>
              </ADMIN-DATA>
            </I-SIGNAL>
          </ELEMENTS>
        </AR-PACKAGE>
      </AR-PACKAGES>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;

const NO_ENUM_EXTRACT_ARXML = `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR>
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <AR-PACKAGES>
        <AR-PACKAGE>
          <SHORT-NAME>CAN1</SHORT-NAME>
          <ELEMENTS>
            <I-SIGNAL-I-PDU>
              <SHORT-NAME>ChassisRxPdu</SHORT-NAME>
              <I-SIGNAL-TO-PDU-MAPPINGS>
                <I-SIGNAL-TO-I-PDU-MAPPING>
                  <SHORT-NAME>DriveModeMap</SHORT-NAME>
                  <I-SIGNAL-REF DEST="I-SIGNAL">/Extract/CAN1/DriveModeSignal</I-SIGNAL-REF>
                </I-SIGNAL-TO-I-PDU-MAPPING>
              </I-SIGNAL-TO-PDU-MAPPINGS>
            </I-SIGNAL-I-PDU>
            <I-SIGNAL>
              <SHORT-NAME>DriveModeSignal</SHORT-NAME>
            </I-SIGNAL>
          </ELEMENTS>
        </AR-PACKAGE>
      </AR-PACKAGES>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;

describe('PR #1368 R2 · P1-1: Controller/Controller1 + integrationInspection=null + FD dual-accept / sub-frame PDU', () => {
  test('mounted Communication -> Testbench handoff, Go to definition, and jumpBitGrid match CAN1 via unique ECUC CanControllerId when integrationInspection is null', () => {
    const projection = makeGenericControllerDualProjection({
      controller0Id: '0',
      controller1Id: '1',
    });
    const catalog = makeDualChannelCatalogWithCan0DriveMode();
    const focusTestbench = vi.fn();

    const commCtrl = mockController({
      workspace: mockWorkspace({ name: 'GenericCtrlEcu', dirty: false }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        nativeExecution: true,
        projectPaths: { projectRoot: '/workspace/proj-r2' },
      }),
      projection,
      integrationInspection: null,
      commFocus: {
        channel: 'Controller1',
        frameId: 'obj-can1-rx',
        signalId: 'obj-can1-sig-speed',
        subTab: 'matrix',
      },
      focusTestbench,
    });

    const commView = render(React.createElement(CommunicationView, { controller: commCtrl }));
    fireEvent.click(commView.getByTestId('comm-rx-test-in-virtual-ecu'));
    expect(focusTestbench).toHaveBeenCalledTimes(1);
    const handoff = focusTestbench.mock.calls[0][0].canSignal;
    expect(handoff).toMatchObject({
      channelId: 'Controller1',
      channelName: 'CAN — #2',
      controllerId: 1,
      physicalChannelPath: null,
      acceptsFd: true,
      canIfPdu: '/Config/CanIf/Rx_CAN1_Chassis',
      comSignalPath: '/Config/Com/Sig_CAN1_VehicleSpeed',
    });
    commView.unmount();

    const traces = [
      {
        id: 101,
        epochMs: 20,
        channelId: 0,
        channelName: 'CAN0',
        direction: 'Rx',
        canId: 0x100,
        extended: false,
        fd: false,
        dlc: 8,
        payloadHex: '64 00 00 00 00 00 00 00',
        frameId: '/Config/CanIf/Rx_CAN0_Chassis',
        frameName: 'ChassisRx',
        kind: 'can',
        summary: 'Rx ChassisRx CAN0',
        signals: [
          {
            signalId: '/Config/Com/Sig_CAN0_VehicleSpeed',
            signalName: 'VehicleSpeed',
            frameId: '/Config/CanIf/Rx_CAN0_Chassis',
            frameName: 'ChassisRx',
            channelId: 0,
            channelName: 'CAN0',
            direction: 'rx',
            signalKind: 'integer',
            rawValue: 100,
            hexValue: '0x0064',
            nativeType: 'uint16',
            updatedEpochMs: 20,
          },
        ],
      },
      {
        id: 102,
        epochMs: 30,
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
        summary: 'Rx ChassisRx CAN1',
        signals: [
          {
            signalId: '/Config/Com/Sig_CAN1_VehicleSpeed',
            signalName: 'VehicleSpeed',
            frameId: '/Config/CanIf/Rx_CAN1_Chassis',
            frameName: 'ChassisRx',
            channelId: 1,
            channelName: 'CAN1',
            direction: 'rx',
            signalKind: 'integer',
            rawValue: 600,
            hexValue: '0x0258',
            nativeType: 'uint16',
            updatedEpochMs: 30,
          },
        ],
      },
    ];
    const setCommFocus = vi.fn();
    const openDocument = vi.fn();

    const tbView = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: mockWorkspace({ name: 'GenericCtrlEcu', dirty: false }),
          capabilities: mockCapabilities({
            hasWorkspace: true,
            nativeExecution: true,
            projectPaths: { projectRoot: '/workspace/proj-r2' },
          }),
          projection,
          integrationInspection: null,
          testbenchFocus: { requestId: 41, monitorTab: 'traces', canSignal: handoff },
          testbenchSnapshot: makeRunningDualSnapshot({ catalog, traces }),
          setCommFocus,
          openDocument,
        }),
      }),
    );

    // Forward preselection resolves CAN1 without target-unresolved
    expect(tbView.queryByTestId('tb-handoff-guard')).toBeNull();
    expect(tbView.getByTestId('tb-handoff-ready-strip').textContent).toContain('CAN1');
    const targetRow = tbView.getByTestId('tb-signal-row-VehicleSpeed');
    expect(targetRow.getAttribute('data-signal-id')).toBe('/Config/Com/Sig_CAN1_VehicleSpeed');

    // Backward "Go to definition" from CAN1 decoded signal jumps to Controller1
    fireEvent.click(tbView.getByTestId('tb-trace-expand-102'));
    fireEvent.click(tbView.getByTestId('tb-trace-sig-goto-102-VehicleSpeed'));
    expect(setCommFocus).toHaveBeenCalledWith({
      channel: 'Controller1',
      frameId: 'obj-can1-rx',
      signalId: 'obj-can1-sig-speed',
    });
    expect(openDocument).toHaveBeenCalledWith({ kind: 'communication' });

    // Trace-table "定位位图" on CAN1 vs CAN0 distinguishes Controller1 vs Controller
    setCommFocus.mockClear();
    const row102 = tbView.container.querySelector('tr[data-trace-id="102"]');
    fireEvent.click(
      within(row102).getByRole('button', { name: translate('editor.testbench.jumpBitGrid') }),
    );
    expect(setCommFocus).toHaveBeenCalledWith({
      channel: 'Controller1',
      frameId: 'obj-can1-rx',
      signalId: 'obj-can1-sig-speed',
    });

    setCommFocus.mockClear();
    const row101 = tbView.container.querySelector('tr[data-trace-id="101"]');
    fireEvent.click(
      within(row101).getByRole('button', { name: translate('editor.testbench.jumpBitGrid') }),
    );
    expect(setCommFocus).toHaveBeenCalledWith({
      channel: 'Controller',
      frameId: 'obj-can0-rx',
      signalId: 'obj-can0-sig-speed',
    });

    // Live Signals table "定位位图" also hits Controller1 when integrationInspection is null
    setCommFocus.mockClear();
    fireEvent.click(tbView.getByTestId('tb-tab-signals'));
    fireEvent.click(
      tbView.getByRole('button', { name: translate('editor.testbench.jumpBitGrid') }),
    );
    expect(setCommFocus).toHaveBeenCalledWith({
      channel: 'Controller1',
      frameId: 'obj-can1-rx',
      signalId: 'obj-can1-sig-speed',
    });
  });

  test('supports RX dual-accept FD (STANDARD_CAN vs FD trigger) and sub-frame pduLength < wire dlc while rejecting NO_FD and mismatched length', () => {
    const projection = makeGenericControllerDualProjection({
      controller0Id: '0',
      controller1Id: '1',
      can1IdType: 'STANDARD_CAN',
      can1Dlc: 4,
    });
    const catalog = makeDualChannelCatalogWithCan0DriveMode({
      can1FramePatch: {
        fd: true,
        acceptsFd: true,
        dlc: 8,
        pduLength: 4,
      },
    });
    const focusTestbench = vi.fn();

    const commView = render(
      React.createElement(CommunicationView, {
        controller: mockController({
          workspace: mockWorkspace({ name: 'DualFdSubPduEcu', dirty: false }),
          capabilities: mockCapabilities({
            hasWorkspace: true,
            nativeExecution: true,
            projectPaths: { projectRoot: '/workspace/proj-r2' },
          }),
          projection,
          integrationInspection: null,
          commFocus: {
            channel: 'Controller1',
            frameId: 'obj-can1-rx',
            signalId: 'obj-can1-sig-speed',
            subTab: 'matrix',
          },
          focusTestbench,
        }),
      }),
    );
    fireEvent.click(commView.getByTestId('comm-rx-test-in-virtual-ecu'));
    const handoff = focusTestbench.mock.calls[0][0].canSignal;
    expect(handoff.fd).toBe(false);
    expect(handoff.acceptsFd).toBe(true);
    expect(handoff.dlc).toBe(4);
    commView.unmount();

    const tbView = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: mockWorkspace({ name: 'DualFdSubPduEcu', dirty: false }),
          capabilities: mockCapabilities({
            hasWorkspace: true,
            nativeExecution: true,
            projectPaths: { projectRoot: '/workspace/proj-r2' },
          }),
          projection,
          integrationInspection: null,
          testbenchFocus: { requestId: 42, monitorTab: 'traces', canSignal: handoff },
          testbenchSnapshot: makeRunningDualSnapshot({ catalog }),
        }),
      }),
    );
    expect(tbView.queryByTestId('tb-handoff-guard')).toBeNull();
    expect(tbView.getByTestId('tb-signal-row-VehicleSpeed').getAttribute('data-signal-id')).toBe(
      '/Config/Com/Sig_CAN1_VehicleSpeed',
    );

    // Reject strict NO_FD against non-dual FD frame and reject mismatched dlc/pduLength
    const strictFdFrame = {
      ...catalog.frames[1],
      fd: true,
      acceptsFd: false,
      dlc: 8,
      pduLength: 4,
    };
    expect(
      resolveUniqueCatalogRxTarget(
        { ...handoff, fd: false, acceptsFd: false, dlc: 4 },
        [strictFdFrame],
        catalog.channels,
      ),
    ).toEqual({ ok: false, detail: 'missing-frame', candidateCount: 0 });
    expect(
      resolveUniqueCatalogRxTarget(
        { ...handoff, fd: false, acceptsFd: true, dlc: 6 },
        [catalog.frames[1]],
        catalog.channels,
      ),
    ).toEqual({ ok: false, detail: 'missing-frame', candidateCount: 0 });
  });

  test.each([
    ['duplicate CanControllerId (both 0)', { controller0Id: '0', controller1Id: '0' }],
    [
      'missing explicit CanControllerId (absent with schema default 0)',
      { controller0Id: null, controller1Id: null, controller0AbsentWithDefault: true },
    ],
  ])(
    'safely rejects forward preselection and backward jumps when ECUC CanControllerId is %s',
    (_label, opts) => {
      const projection = makeGenericControllerDualProjection(opts);
      const { channelMap } = collectCanChannels(projection, null, indexProjection(projection), []);
      expect(channelMap.get('Controller')?.controllerId).toBeNull();
      expect(channelMap.get('Controller1')?.controllerId).toBeNull();

      const focusTestbench = vi.fn();
      const commView = render(
        React.createElement(CommunicationView, {
          controller: mockController({
            workspace: mockWorkspace({ name: 'UnsafeIdEcu', dirty: false }),
            capabilities: mockCapabilities({
              hasWorkspace: true,
              nativeExecution: true,
              projectPaths: { projectRoot: '/workspace/proj-r2' },
            }),
            projection,
            integrationInspection: null,
            commFocus: {
              channel: 'Controller1',
              frameId: 'obj-can1-rx',
              signalId: 'obj-can1-sig-speed',
              subTab: 'matrix',
            },
            focusTestbench,
          }),
        }),
      );
      fireEvent.click(commView.getByTestId('comm-rx-test-in-virtual-ecu'));
      const handoff = focusTestbench.mock.calls[0][0].canSignal;
      expect(handoff.controllerId).toBeNull();
      commView.unmount();

      const setCommFocus = vi.fn();
      const openDocument = vi.fn();
      const traces = [
        {
          id: 201,
          epochMs: 25,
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
          summary: 'Rx ChassisRx CAN1',
          signals: [
            {
              signalId: '/Config/Com/Sig_CAN1_VehicleSpeed',
              signalName: 'VehicleSpeed',
              frameId: '/Config/CanIf/Rx_CAN1_Chassis',
              frameName: 'ChassisRx',
              channelId: 1,
              channelName: 'CAN1',
              direction: 'rx',
              signalKind: 'integer',
              rawValue: 600,
              hexValue: '0x0258',
              nativeType: 'uint16',
              updatedEpochMs: 25,
            },
          ],
        },
      ];

      const tbView = render(
        React.createElement(TestbenchView, {
          controller: mockController({
            workspace: mockWorkspace({ name: 'UnsafeIdEcu', dirty: false }),
            capabilities: mockCapabilities({
              hasWorkspace: true,
              nativeExecution: true,
              projectPaths: { projectRoot: '/workspace/proj-r2' },
            }),
            projection,
            integrationInspection: null,
            testbenchFocus: { requestId: 43, monitorTab: 'traces', canSignal: handoff },
            testbenchSnapshot: makeRunningDualSnapshot({
              catalog: makeDualChannelCatalogWithCan0DriveMode(),
              traces,
            }),
            setCommFocus,
            openDocument,
          }),
        }),
      );

      expect(tbView.getByTestId('tb-handoff-guard').getAttribute('data-handoff-block-reason')).toBe(
        'target-unresolved',
      );
      expect(tbView.queryByTestId('tb-send-can-btn')).toBeNull();

      fireEvent.click(tbView.getByTestId('tb-trace-expand-201'));
      fireEvent.click(tbView.getByTestId('tb-trace-sig-goto-201-VehicleSpeed'));
      expect(setCommFocus).not.toHaveBeenCalled();
      expect(openDocument).not.toHaveBeenCalled();
      expect(tbView.getByTestId('tb-trace-jump-error-201').textContent).toContain(
        '无法唯一定位定义',
      );
    },
  );
});

describe('PR #1368 R2 · P1-2: TestbenchView shared Extract DBC valueTable load & zero cross-channel short-name pollution', () => {
  function makeDualDriveModeTraces() {
    return [
      {
        id: 301,
        epochMs: 10,
        channelId: 0,
        channelName: 'CAN0',
        direction: 'Rx',
        canId: 0x100,
        extended: false,
        fd: false,
        dlc: 8,
        payloadHex: '00 00 02 00 00 00 00 00',
        frameId: '/Config/CanIf/Rx_CAN0_Chassis',
        frameName: 'ChassisRx',
        kind: 'can',
        summary: 'Rx CAN0 DriveMode=2',
        signals: [
          {
            signalId: '/Config/Com/Sig_CAN0_DriveMode',
            signalName: 'DriveMode',
            frameId: '/Config/CanIf/Rx_CAN0_Chassis',
            frameName: 'ChassisRx',
            channelId: 0,
            channelName: 'CAN0',
            direction: 'rx',
            signalKind: 'integer',
            rawValue: 2,
            hexValue: '0x02',
            nativeType: 'uint8',
            updatedEpochMs: 10,
          },
        ],
      },
      {
        id: 302,
        epochMs: 20,
        channelId: 1,
        channelName: 'CAN1',
        direction: 'Rx',
        canId: 0x100,
        extended: false,
        fd: false,
        dlc: 8,
        payloadHex: '00 00 02 00 00 00 00 00',
        frameId: '/Config/CanIf/Rx_CAN1_Chassis',
        frameName: 'ChassisRx',
        kind: 'can',
        summary: 'Rx CAN1 DriveMode=2',
        signals: [
          {
            signalId: '/Config/Com/Sig_CAN1_DriveMode',
            signalName: 'DriveMode',
            frameId: '/Config/CanIf/Rx_CAN1_Chassis',
            frameName: 'ChassisRx',
            channelId: 1,
            channelName: 'CAN1',
            direction: 'rx',
            signalKind: 'integer',
            rawValue: 2,
            hexValue: '0x02',
            nativeType: 'uint8',
            updatedEpochMs: 20,
          },
        ],
      },
    ];
  }

  test.each([
    ['both channels linked via Extract I-SIGNAL-TO-I-PDU-MAPPING objects', true, true],
    [
      'mapping paths resolved from Extract XML + CAN0 signal unlinked (no ComSystemTemplateSystemSignalRef)',
      false,
      false,
    ],
  ])(
    'mounted TestbenchView async-loads Extract valueTable for CAN1 DriveMode -> "Drive (2)" while keeping CAN0 DriveMode "仅原始值" (%s)',
    async (_label, includeExtractObjects, can0HasISignalLink) => {
      const sha = `sha-r2-enum-${includeExtractObjects ? 'objs' : 'xml'}`;
      tauriMocks.invoke.mockImplementation(async (command) => {
        if (command === 'read_project_source') {
          return {
            inputFingerprint: 'epoch-proj-r2:0',
            capabilities: mockCapabilities({ hasWorkspace: true }),
            value: DUAL_CHANNEL_ENUM_EXTRACT_ARXML,
          };
        }
        return null;
      });

      const projection = makeGenericControllerDualProjection({
        controller0Id: '0',
        controller1Id: '1',
        includeISignalLinks: true,
        can0HasISignalLink,
        includeExtractObjects,
        sources: [{ sourceId: 'src-extract', path: 'extract.arxml', sha256: sha, readonly: false }],
      });

      const view = render(
        React.createElement(TestbenchView, {
          controller: mockController({
            workspace: mockWorkspace({ name: 'DualEnumEcu', dirty: false }),
            capabilities: mockCapabilities({
              hasWorkspace: true,
              nativeExecution: true,
              projectPaths: { projectRoot: '/workspace/proj-r2' },
            }),
            projection,
            integrationInspection: null,
            testbenchSnapshot: makeRunningDualSnapshot({
              catalog: makeDualChannelCatalogWithCan0DriveMode(),
              traces: makeDualDriveModeTraces(),
            }),
          }),
        }),
      );

      fireEvent.click(view.getByTestId('tb-trace-expand-301'));
      fireEvent.click(view.getByTestId('tb-trace-expand-302'));

      await waitFor(() => {
        const can1Sig = view.getByTestId('tb-trace-decode-sig-302-DriveMode');
        expect(can1Sig.textContent).toContain('Drive (2)');
      });
      expect(view.queryByTestId('tb-trace-decode-raw-only-302-DriveMode')).toBeNull();

      // CAN0 same-name DriveMode MUST stay Raw value only (zero cross-channel short-name pollution)
      const can0Sig = view.getByTestId('tb-trace-decode-sig-301-DriveMode');
      expect(can0Sig.querySelector('.tb-trace-decode-primary-text')?.textContent).toBe('2');
      expect(view.getByTestId('tb-trace-decode-raw-only-301-DriveMode').textContent).toContain(
        '仅原始值',
      );
      expect(can0Sig.textContent).not.toContain('Drive (2)');
      expect(can0Sig.textContent).not.toContain('Park');

      const readCalls = tauriMocks.invoke.mock.calls.filter(
        ([cmd]) => cmd === 'read_project_source',
      );
      expect(readCalls).toHaveLength(1);
    },
  );

  test('shares ${sourceId}:${sha256} cache from CommunicationView to TestbenchView with zero duplicate read_project_source IPC calls', async () => {
    tauriMocks.invoke.mockImplementation(async (command) => {
      if (command === 'read_project_source') {
        return {
          inputFingerprint: 'epoch-proj-r2:0',
          capabilities: mockCapabilities({ hasWorkspace: true }),
          value: DUAL_CHANNEL_ENUM_EXTRACT_ARXML,
        };
      }
      return null;
    });

    const projection = makeGenericControllerDualProjection({
      controller0Id: '0',
      controller1Id: '1',
      includeISignalLinks: true,
      can0HasISignalLink: true,
      includeExtractObjects: true,
      sources: [
        {
          sourceId: 'src-extract',
          path: 'extract.arxml',
          sha256: 'sha-r2-shared-cache-hit',
          readonly: false,
        },
      ],
    });

    const commView = render(
      React.createElement(CommunicationView, {
        controller: mockController({
          workspace: mockWorkspace({ name: 'SharedCacheEcu', dirty: false }),
          capabilities: mockCapabilities({
            hasWorkspace: true,
            nativeExecution: true,
            projectPaths: { projectRoot: '/workspace/proj-r2' },
          }),
          projection,
          integrationInspection: null,
          commFocus: {
            channel: 'Controller1',
            frameId: 'obj-can1-rx',
            signalId: 'obj-can1-sig-mode',
            subTab: 'matrix',
          },
        }),
      }),
    );

    await waitFor(() => {
      expect(
        tauriMocks.invoke.mock.calls.filter(([cmd]) => cmd === 'read_project_source'),
      ).toHaveLength(1);
      // Wait for an enum value label ("Park") that is NOT a substring of the signal name "DriveMode"
      // so CommunicationView has genuinely finished parsing and populating the shared cache.
      expect(commView.container.textContent).toContain('Park');
    });
    commView.unmount();

    // Entering TestbenchView hits the shared cache immediately with zero extra IPC reads
    const tbView = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          workspace: mockWorkspace({ name: 'SharedCacheEcu', dirty: false }),
          capabilities: mockCapabilities({
            hasWorkspace: true,
            nativeExecution: true,
            projectPaths: { projectRoot: '/workspace/proj-r2' },
          }),
          projection,
          integrationInspection: null,
          testbenchSnapshot: makeRunningDualSnapshot({
            catalog: makeDualChannelCatalogWithCan0DriveMode(),
            traces: makeDualDriveModeTraces(),
          }),
        }),
      }),
    );

    fireEvent.click(tbView.getByTestId('tb-trace-expand-301'));
    fireEvent.click(tbView.getByTestId('tb-trace-expand-302'));

    expect(tbView.getByTestId('tb-trace-decode-sig-302-DriveMode').textContent).toContain(
      'Drive (2)',
    );
    expect(tbView.getByTestId('tb-trace-decode-raw-only-301-DriveMode').textContent).toContain(
      '仅原始值',
    );
    expect(
      tauriMocks.invoke.mock.calls.filter(([cmd]) => cmd === 'read_project_source'),
    ).toHaveLength(1);
  });

  test('cancels stale in-flight Extract load when projection sources switch before completion', async () => {
    const gateA = Promise.withResolvers();
    const gateB = Promise.withResolvers();
    tauriMocks.invoke.mockImplementation(async (command, args) => {
      if (command === 'read_project_source') {
        if (args?.sourceId === 'src-extract-a') return gateA.promise;
        if (args?.sourceId === 'src-extract-b') return gateB.promise;
      }
      return null;
    });

    const projA = makeGenericControllerDualProjection({
      controller0Id: '0',
      controller1Id: '1',
      includeISignalLinks: true,
      includeExtractObjects: true,
      sources: [
        {
          sourceId: 'src-extract-a',
          path: 'extract.arxml',
          sha256: 'sha-r2-race-a',
          readonly: false,
        },
      ],
    });
    const projB = makeGenericControllerDualProjection({
      controller0Id: '0',
      controller1Id: '1',
      includeISignalLinks: true,
      includeExtractObjects: true,
      sources: [
        {
          sourceId: 'src-extract-b',
          path: 'extract.arxml',
          sha256: 'sha-r2-race-b',
          readonly: false,
        },
      ],
    });
    const baseCtrl = {
      workspace: mockWorkspace({ name: 'RaceGuardEcu', dirty: false }),
      capabilities: mockCapabilities({
        hasWorkspace: true,
        nativeExecution: true,
        projectPaths: { projectRoot: '/workspace/proj-r2' },
      }),
      integrationInspection: null,
      testbenchSnapshot: makeRunningDualSnapshot({
        catalog: makeDualChannelCatalogWithCan0DriveMode(),
        traces: makeDualDriveModeTraces(),
      }),
    };

    const view = render(
      React.createElement(TestbenchView, {
        controller: mockController({ ...baseCtrl, projection: projA }),
      }),
    );

    await waitFor(() => {
      expect(
        tauriMocks.invoke.mock.calls.some(
          ([cmd, args]) => cmd === 'read_project_source' && args?.sourceId === 'src-extract-a',
        ),
      ).toBe(true);
    });

    // Switch sources to Project B while Project A read is still in-flight
    view.rerender(
      React.createElement(TestbenchView, {
        controller: mockController({ ...baseCtrl, projection: projB }),
      }),
    );

    await waitFor(() => {
      expect(
        tauriMocks.invoke.mock.calls.some(
          ([cmd, args]) => cmd === 'read_project_source' && args?.sourceId === 'src-extract-b',
        ),
      ).toBe(true);
    });

    // Settle B (no valueTable) then settle stale A (with valueTable)
    gateB.resolve({
      inputFingerprint: projB.inputFingerprint,
      capabilities: mockCapabilities({ hasWorkspace: true }),
      value: NO_ENUM_EXTRACT_ARXML,
    });
    gateA.resolve({
      inputFingerprint: projA.inputFingerprint,
      capabilities: mockCapabilities({ hasWorkspace: true }),
      value: DUAL_CHANNEL_ENUM_EXTRACT_ARXML,
    });

    await new Promise((r) => setTimeout(r, 40));

    fireEvent.click(view.getByTestId('tb-trace-expand-302'));
    const sig302 = view.getByTestId('tb-trace-decode-sig-302-DriveMode');
    expect(sig302.querySelector('.tb-trace-decode-primary-text')?.textContent).toBe('2');
    expect(view.getByTestId('tb-trace-decode-raw-only-302-DriveMode').textContent).toContain(
      '仅原始值',
    );
    expect(sig302.textContent).not.toContain('Drive (2)');
  });
});

describe('PR #1368 R2 · P2-1: .tb-trace-decode-dismiss-btn hit area aligns to 24 x 24 px', () => {
  test('TestbenchView.css declares 24 x 24 px hit target with zero horizontal padding on .tb-trace-decode-dismiss-btn', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'src/features/views/TestbenchView.css'),
      'utf8',
    );
    const match = css.match(/\.tb-trace-decode-dismiss-btn\s*\{([^}]*)\}/);
    expect(match).not.toBeNull();
    const block = match[1];
    expect(block).toMatch(/\bwidth:\s*24px\s*;/);
    expect(block).toMatch(/\bmin-width:\s*24px\s*;/);
    expect(block).toMatch(/\bheight:\s*24px\s*;/);
    expect(block).toMatch(/\bmin-height:\s*24px\s*;/);
    expect(block).toMatch(/\bpadding:\s*0\s*;/);
  });
});
