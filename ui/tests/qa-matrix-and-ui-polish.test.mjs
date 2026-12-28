// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App, { detectWebKitOverlayScrollbars, shouldAllowNativeContextMenu } from '../src/app/App';
import { BreadcrumbBar } from '../src/app/BreadcrumbBar';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { StagePipeline } from '../src/app/StagePipeline';
import { useWorkbench } from '../src/app/useWorkbench';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { stageDefaults } from '../src/features/delivery/stages';
import { ContainerView } from '../src/features/editing/ContainerView';
import {
  canNavigateBack,
  canNavigateForward,
  emptyNavigationHistory,
  findNavigationTarget,
  MAX_NAVIGATION_HISTORY,
  pushNavigationHistory,
} from '../src/features/project/navigationHistory';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { Tabs } from '../src/features/project/Tabs';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import { CommunicationView } from '../src/features/views/CommunicationView';
import {
  buildCommunicationModel,
  formatSignalScaling,
  parseCanIfIdType,
  parseDbcSignalMetadataFromArxml,
  physicalChannelDisplayName,
} from '../src/features/views/model';
import { message, previewLanguage, translate } from '../src/i18n';
import { withCommands } from './support/commands.mjs';
import {
  initialState,
  mockCapabilities,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { workbenchStyles } from './support/workbench-styles.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeEach(() => {
  previewLanguage('en');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
});

function makeField(fieldId, objectId, definitionId, kind, lexeme, extra = {}) {
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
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
    current: { state: 'explicit', value: { kind, lexeme } },
    reference: null,
    linkedEdit: null,
    ...extra,
  };
}

function makeDualChannelDbcScenario() {
  const extractXml = `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR>
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <I-SIGNAL>
          <SHORT-NAME>VehicleSpeedSignal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="signalName">VehicleSpeed</SD>
                <SD GID="factor">0.125</SD>
                <SD GID="offset">0</SD>
                <SD GID="min">0</SD>
                <SD GID="max">300</SD>
                <SD GID="unit">km/h</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>
        <I-SIGNAL>
          <SHORT-NAME>CoolantTempSignal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="signalName">CoolantTemp</SD>
                <SD GID="factor">0.5</SD>
                <SD GID="offset">-40</SD>
                <SD GID="min">-40</SD>
                <SD GID="max">215</SD>
                <SD GID="unit">degC</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;

  const objects = [
    {
      objectId: 'ctrl-0',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/Can/Config/Controller',
      shortName: 'Controller',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ctrl-1',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/Can/Config/Controller1',
      shortName: 'Controller1',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
    {
      objectId: 'gpdu-fd-rx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/EcuC/Config/Pdus/PowertrainRxPdu',
      shortName: 'PowertrainRxPdu',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'gpdu-cl-rx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/EcuC/Config/Pdus/BodyRxPdu',
      shortName: 'BodyRxPdu',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'gpdu-cl-tx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/EcuC/Config/Pdus/BodyTxPdu',
      shortName: 'BodyTxPdu',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-fd-rx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/CanIf/Config/PowertrainRx',
      shortName: 'PowertrainRx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-cl-rx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/CanIf/Config/BodyRx',
      shortName: 'BodyRx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-cl-tx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/CanIf/Config/BodyTx',
      shortName: 'BodyTx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'compdu-fd-rx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/Com/Config/PowertrainRx',
      shortName: 'PowertrainRx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'compdu-cl-rx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/Com/Config/BodyRx',
      shortName: 'BodyRx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'compdu-cl-tx',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/Com/Config/BodyTx',
      shortName: 'BodyTx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'sig-speed',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/Com/Config/VehicleSpeed',
      shortName: 'VehicleSpeed',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      writable: true,
      reason: null,
    },
    {
      objectId: 'sig-temp',
      parentId: null,
      sourceId: 'ecuc',
      path: '/Configuration/Com/Config/CoolantTemp',
      shortName: 'CoolantTemp',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      writable: true,
      reason: null,
    },
  ];

  const refField = (fieldId, objectId, defId, rawPath, targetId) =>
    makeField(fieldId, objectId, defId, 'reference', '', {
      current: { state: 'absent' },
      reference: {
        state: 'explicit',
        rawPath,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: targetId },
      },
    });

  const fields = [
    // PowertrainFD Rx (CAN FD, 11-bit, 16B)
    makeField(
      'f-fd-id',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
      'integer',
      '256',
    ),
    makeField(
      'f-fd-type',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_FD_CAN',
    ),
    makeField(
      'f-fd-dlc',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
      'integer',
      '16',
    ),
    refField(
      'f-fd-ref',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      '/Configuration/EcuC/Config/Pdus/PowertrainRxPdu',
      'gpdu-fd-rx',
    ),
    // BodyClassic Rx (Classical CAN with STANDARD_NO_FD_CAN — previously misclassified as FD!)
    makeField(
      'f-cl-rx-id',
      'canif-cl-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
      'integer',
      '512',
    ),
    makeField(
      'f-cl-rx-type',
      'canif-cl-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_NO_FD_CAN',
    ),
    makeField(
      'f-cl-rx-dlc',
      'canif-cl-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
      'integer',
      '8',
    ),
    refField(
      'f-cl-rx-ref',
      'canif-cl-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      '/Configuration/EcuC/Config/Pdus/BodyRxPdu',
      'gpdu-cl-rx',
    ),
    // BodyClassic Tx (Classical CAN with STANDARD_CAN)
    makeField(
      'f-cl-tx-id',
      'canif-cl-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
      'integer',
      '528',
    ),
    makeField(
      'f-cl-tx-type',
      'canif-cl-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanIdType',
      'enumeration',
      'STANDARD_CAN',
    ),
    makeField(
      'f-cl-tx-dlc',
      'canif-cl-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduDataLength',
      'integer',
      '8',
    ),
    refField(
      'f-cl-tx-ref',
      'canif-cl-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
      '/Configuration/EcuC/Config/Pdus/BodyTxPdu',
      'gpdu-cl-tx',
    ),
    // Com IPdu links
    refField(
      'f-com-fd-pdu',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      '/Configuration/EcuC/Config/Pdus/PowertrainRxPdu',
      'gpdu-fd-rx',
    ),
    refField(
      'f-com-fd-sig',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      '/Configuration/Com/Config/VehicleSpeed',
      'sig-speed',
    ),
    refField(
      'f-com-cl-rx-pdu',
      'compdu-cl-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      '/Configuration/EcuC/Config/Pdus/BodyRxPdu',
      'gpdu-cl-rx',
    ),
    refField(
      'f-com-cl-rx-sig',
      'compdu-cl-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      '/Configuration/Com/Config/CoolantTemp',
      'sig-temp',
    ),
    refField(
      'f-com-cl-tx-pdu',
      'compdu-cl-tx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      '/Configuration/EcuC/Config/Pdus/BodyTxPdu',
      'gpdu-cl-tx',
    ),
    // Signals
    makeField(
      'f-s1-pos',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-s1-len',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
    ),
    makeField(
      'f-s2-pos',
      'sig-temp',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-s2-len',
      'sig-temp',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '8',
    ),
  ];

  const projection = {
    workspaceEpoch: 'ep-dbc',
    inputFingerprint: 'fp-dbc',
    definitionFingerprint: 'def-dbc',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/tmp/DualBus/workbench-project.json',
    sources: [
      {
        sourceId: 'extract-1',
        path: '/tmp/DualBus/extract.arxml',
        readonly: false,
        sha256: 'sha-ext-1',
      },
      { sourceId: 'ecuc', path: '/tmp/DualBus/ecuc.arxml', readonly: false, sha256: 'sha-ecuc-1' },
    ],
    objects,
    fields,
    references: [],
    referenceCandidates: [],
    instanceDefinitions: [],
    extensionDefinitions: [],
    diagnostics: [],
    validation: [],
    capabilities: [],
    acceptedExtensionDefinitions: [],
    dirty: false,
  };

  const inspection = {
    profile: 'singlecore-ecu-v1',
    diagnostics: [],
    description: {
      sources: [],
      objects: [],
      communicationRuntime: {
        pduCollection: '/Configuration/EcuC',
        pduIdType: 'UINT16',
        pduLengthType: 'UINT16',
        can: null,
        channels: [
          {
            physicalChannel: '/Extract/PowertrainFD/Channel',
            network: '/Extract/PowertrainFD',
            connector: 'CanConnector',
            canIfController: 'Controller',
            controller: '/Configuration/Can/Config/Controller',
            controllerId: 0,
            canIfControllerId: 0,
            receiveHardware: 'Receive',
            receiveIdType: 'STANDARD_FD_CAN',
            receiveHandle: 0,
            transmitHardware: 'Transmit',
            transmitIdType: 'STANDARD_FD_CAN',
            transmitHandle: 1,
            readWritePeriod: '0.001',
            readWritePeriodMs: 1,
            busoffPeriodMs: 10,
            modePeriodMs: 10,
            receivePolling: true,
            transmitPolling: true,
            busoffPolling: true,
            wakeupPolling: false,
            nominalBitrate: 500_000,
            dataBitrate: 2_000_000,
            brs: true,
            fdPadding: 0,
          },
          {
            physicalChannel: '/Extract/BodyClassic/Channel',
            network: '/Extract/BodyClassic',
            connector: 'CanConnector1',
            canIfController: 'Controller1',
            controller: '/Configuration/Can/Config/Controller1',
            controllerId: 1,
            canIfControllerId: 1,
            receiveHardware: 'Receive1',
            receiveIdType: 'STANDARD_NO_FD_CAN',
            receiveHandle: 2,
            transmitHardware: 'Transmit1',
            transmitIdType: 'STANDARD_CAN',
            transmitHandle: 3,
            readWritePeriod: '0.001',
            readWritePeriodMs: 1,
            busoffPeriodMs: 10,
            modePeriodMs: 10,
            receivePolling: true,
            transmitPolling: true,
            busoffPolling: true,
            wakeupPolling: false,
            nominalBitrate: 500_000,
            dataBitrate: null,
            brs: false,
            fdPadding: 0,
          },
        ],
        hardware: [],
        partition: {
          path: '/P',
          name: 'P',
          id: 0,
          core: '0',
          rootComposition: '/Comp',
          instances: [],
        },
      },
      composition: {
        system: '/Extract',
        composition: '/Comp',
        ecu: '/Ecu',
        components: [],
        connections: [],
        networkEndpoints: [
          {
            endpoint: { instance: '/Comp/App', port: 'VehicleSpeed', member: 'Value' },
            network: '/Extract/PowertrainFD',
            channel: '/Extract/PowertrainFD/Channel',
            transport: { canIfPdu: '/Configuration/CanIf/Config/PowertrainRx' },
          },
          {
            endpoint: { instance: '/Comp/App', port: 'CoolantTemp', member: 'Value' },
            network: '/Extract/BodyClassic',
            channel: '/Extract/BodyClassic/Channel',
            transport: { canIfPdu: '/Configuration/CanIf/Config/BodyRx' },
          },
          {
            endpoint: { instance: '/Comp/App', port: 'BodyCmd', member: 'Value' },
            network: '/Extract/BodyClassic',
            channel: '/Extract/BodyClassic/Channel',
            transport: { canIfPdu: '/Configuration/CanIf/Config/BodyTx' },
          },
        ],
        arrayTypes: {},
        types: [],
        dcmModes: [],
        modeMachines: [],
        modeConnections: [],
      },
      signals: [
        {
          port: '/Application/EchoApplication/VehicleSpeed',
          systemSignal: '/Extract/VehicleSpeedSystemSignal',
          signal: '/Extract/VehicleSpeedSignal',
          signalMapping: '/Extract/VehicleSpeedMap',
          systemPdu: '/Extract/PowertrainRxPdu',
          globalPdu: '/Configuration/EcuC/Config/Pdus/PowertrainRxPdu',
          comSignal: '/Configuration/Com/Config/VehicleSpeed',
          comPdu: '/Configuration/Com/Config/PowertrainRx',
          frame: '/Extract/PowertrainRxFrame',
          trigger: '/Extract/PowertrainRxTrigger',
          canIfPdu: '/Configuration/CanIf/Config/PowertrainRx',
          canId: 0x100,
          extended: false,
          acceptsFd: false,
          fd: true,
          canIfHandle: 0,
          receive: true,
          dlc: 16,
          startBit: 0,
          bitLength: 16,
          bigEndian: false,
          nativeType: 'uint16',
          initialValue: 0,
          pduLength: 16,
          frameMapping: '',
          frameStartBit: 0,
          frameBigEndian: false,
          frameOffset: 0,
          unusedByte: 0,
          deadlineMs: 100,
          transmitPeriodMs: null,
        },
        {
          port: '/Application/EchoApplication/CoolantTemp',
          systemSignal: '/Extract/CoolantTempSystemSignal',
          signal: '/Extract/CoolantTempSignal',
          signalMapping: '/Extract/CoolantTempMap',
          systemPdu: '/Extract/BodyRxPdu',
          globalPdu: '/Configuration/EcuC/Config/Pdus/BodyRxPdu',
          comSignal: '/Configuration/Com/Config/CoolantTemp',
          comPdu: '/Configuration/Com/Config/BodyRx',
          frame: '/Extract/BodyRxFrame',
          trigger: '/Extract/BodyRxTrigger',
          canIfPdu: '/Configuration/CanIf/Config/BodyRx',
          canId: 0x200,
          extended: false,
          acceptsFd: false,
          fd: false,
          canIfHandle: 1,
          receive: true,
          dlc: 8,
          startBit: 0,
          bitLength: 8,
          bigEndian: false,
          nativeType: 'uint8',
          initialValue: 0,
          pduLength: 8,
          frameMapping: '',
          frameStartBit: 0,
          frameBigEndian: false,
          frameOffset: 0,
          unusedByte: 0,
          deadlineMs: 200,
          transmitPeriodMs: null,
        },
        {
          port: '/Application/EchoApplication/BodyCmd',
          systemSignal: '/Extract/BodyCmdSystemSignal',
          signal: '/Extract/BodyCmdSignal',
          signalMapping: '/Extract/BodyCmdMap',
          systemPdu: '/Extract/BodyTxPdu',
          globalPdu: '/Configuration/EcuC/Config/Pdus/BodyTxPdu',
          comSignal: '/Configuration/Com/Config/BodyCmd',
          comPdu: '/Configuration/Com/Config/BodyTx',
          frame: '/Extract/BodyTxFrame',
          trigger: '/Extract/BodyTxTrigger',
          canIfPdu: '/Configuration/CanIf/Config/BodyTx',
          canId: 0x210,
          extended: false,
          acceptsFd: false,
          fd: false,
          canIfHandle: 0,
          receive: false,
          dlc: 8,
          startBit: 0,
          bitLength: 8,
          bigEndian: false,
          nativeType: 'uint8',
          initialValue: 0,
          pduLength: 8,
          frameMapping: '',
          frameStartBit: 0,
          frameBigEndian: false,
          frameOffset: 0,
          unusedByte: 0,
          deadlineMs: null,
          transmitPeriodMs: 20,
        },
      ],
      routes: [
        {
          path: '/Configuration/PduR/Gw_PtToBody',
          pdu: '/Configuration/EcuC/Config/Pdus/PowertrainRxPdu',
          source: 'CanIf',
          destination: 'CanIf',
          sourceHandle: 0,
          destinationHandle: 0,
          receive: true,
          transport: false,
          gateway: {
            receive: {
              canIfPdu: '/Configuration/CanIf/Config/PowertrainRx',
              channel: '/Extract/PowertrainFD/Channel',
              canId: 0x100,
              acceptsFd: false,
              fdTrigger: true,
              handle: 0,
              length: 16,
            },
            transmit: {
              canIfPdu: '/Configuration/CanIf/Config/BodyTx',
              channel: '/Extract/BodyClassic/Channel',
              canId: 0x210,
              acceptsFd: false,
              fdTrigger: false,
              handle: 0,
              length: 8,
            },
          },
        },
      ],
      schedule: {
        task: '/Configuration/Os/Task_Ecu',
        taskPriority: 1,
        counter: '/Configuration/Os/SystemCounter',
        counterMaximum: 65535,
        counterTicksPerBase: 1,
        counterMinimumCycle: 1,
        counterTickMs: 1,
        entities: [],
        synchronousEvents: [],
      },
      configuration: [],
      events: [],
      handles: [],
      symbols: [],
      runtimeSources: {},
      validationDependencies: {},
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
      requiredExtensionDefinitions: [],
    },
  };

  return { extractXml, projection, inspection };
}

test('P1-03: dual-channel mixed FD/Classical DBC assigns frames to exact controllers and never mislabels NO_FD_CAN or dual-accept Classical RX as FD', () => {
  expect(
    physicalChannelDisplayName(
      '/Extract/PowertrainFD/Channel',
      '/Extract/PowertrainFD',
      'Controller',
    ),
  ).toBe('PowertrainFD');
  expect(
    physicalChannelDisplayName(
      '/Extract/BodyClassic/Channel',
      '/Extract/BodyClassic',
      'Controller1',
    ),
  ).toBe('BodyClassic');

  // Explicit CanIf ID type parsing
  expect(parseCanIfIdType('STANDARD_NO_FD_CAN', true)).toEqual({
    isFd: false,
    isExtended: false,
    acceptsFd: false,
  });
  expect(parseCanIfIdType('EXTENDED_NO_FD_CAN', true)).toEqual({
    isFd: false,
    isExtended: true,
    acceptsFd: false,
  });
  expect(parseCanIfIdType('STANDARD_CAN', true)).toEqual({
    isFd: false,
    isExtended: false,
    acceptsFd: true,
  });
  expect(parseCanIfIdType('STANDARD_FD_CAN', true)).toEqual({
    isFd: true,
    isExtended: false,
    acceptsFd: false,
  });

  const { extractXml, projection, inspection } = makeDualChannelDbcScenario();
  const scaling = parseDbcSignalMetadataFromArxml(extractXml);
  const model = buildCommunicationModel(projection, inspection, [], new Map(), null, scaling);

  // Exactly 2 real channels, no phantom "Channel"
  expect(
    model.channels.map((ch) => ({
      id: ch.id,
      name: ch.name,
      fd: ch.fdEnabled,
      frames: ch.frameCount,
    })),
  ).toEqual([
    { id: 'Controller', name: 'PowertrainFD', fd: true, frames: 1 },
    { id: 'Controller1', name: 'BodyClassic', fd: false, frames: 2 },
  ]);

  const ptRx = model.frames.find((f) => f.name === 'PowertrainRx');
  const bodyRx = model.frames.find((f) => f.name === 'BodyRx');
  const bodyTx = model.frames.find((f) => f.name === 'BodyTx');
  expect(ptRx).toMatchObject({ channelId: 'Controller', isFd: true, idType: '11-bit', dlc: 16 });
  expect(bodyRx).toMatchObject({ channelId: 'Controller1', isFd: false, idType: '11-bit', dlc: 8 });
  expect(bodyTx).toMatchObject({ channelId: 'Controller1', isFd: false, idType: '11-bit', dlc: 8 });

  // Gateway route uses real cluster names, not "Channel -> Channel"
  expect(model.routes[0]).toMatchObject({
    sourceChannel: 'PowertrainFD',
    targetChannel: 'BodyClassic',
  });

  // P1-06: DBC scaling metadata parsed and formatted cleanly
  expect(ptRx.signals[0].scaleText).toBe('×0.125 + 0 km/h · raw');
  expect(bodyRx.signals[0].scaleText).toBe('×0.5 - 40 degC · raw');
  expect(formatSignalScaling({ factor: '0.125', offset: '0', unit: 'km/h' })).toBe(
    '×0.125 + 0 km/h · raw',
  );
});

test('P1-06: CommunicationView loads DBC scaling metadata read-only from extract ARXML and displays raw-value/export hint', async () => {
  const { extractXml, projection, inspection } = makeDualChannelDbcScenario();
  native.invoke.mockImplementation(async (command, args) => {
    if (command === 'read_project_source' && args.sourceId === 'extract-1') {
      return { value: extractXml, capabilities: mockCapabilities(), inputFingerprint: 'fp-dbc' };
    }
    throw new Error(`Unexpected invoke: ${command}`);
  });

  const controller = withCommands({
    ...initialState(),
    workspace: { name: 'DualBus', dirty: false, integrationCandidate: true, files: [], issues: [] },
    native: true,
    disabled: false,
    projection,
    integrationInspection: inspection,
    actionReason: () => '',
    openDocument: vi.fn(),
    previewExportDbc: vi.fn(),
    selectObject: vi.fn(),
    stageChange: vi.fn(),
    applyField: vi.fn(),
    discardChanges: vi.fn(),
    setActiveFieldId: vi.fn(),
    setCommFocus: vi.fn(),
  });

  const view = render(React.createElement(CommunicationView, { controller }));

  // PowertrainFD channel tab shows 1 frame; BodyClassic shows 2 frames
  expect(view.getByRole('tab', { name: /PowertrainFD.*FD 64B · 1/ })).toBeTruthy();
  expect(view.getByRole('tab', { name: /BodyClassic.*Classic 8B · 2/ })).toBeTruthy();

  // Wait for silent extract ARXML metadata load
  await waitFor(() => {
    expect(view.container.querySelector('[data-signal-scale="sig-speed"]')?.textContent).toBe(
      '×0.125 + 0 km/h · raw',
    );
  });
  expect(view.getByTestId('comm-scale-readonly-note').textContent).toContain(
    translate('editor.comm.scaleReadonlyHint'),
  );

  // Switch to BodyClassic tab: Classical frames render "Classic · 11-bit", never "FD · 11-bit"
  fireEvent.click(view.getByRole('tab', { name: /BodyClassic/ }));
  const bodyRxRow = view.container.querySelector('[data-frame-row="canif-cl-rx"]');
  expect(bodyRxRow.textContent).toContain('Classic · 11-bit');
  expect(bodyRxRow.textContent).not.toContain('FD · 11-bit');
  expect(view.container.querySelector('[data-signal-scale="sig-temp"]')?.textContent).toBe(
    '×0.5 - 40 degC · raw',
  );
});

test('P2-04: IntegrationDelivery uses semantic green done styles, shows Open Interactive Testbench CTA after build/verify, and StagePipeline separates viewing delivery from ECU running', () => {
  const stagesCss = readFileSync('src/features/delivery/Stages.css', 'utf8');
  expect(stagesCss).toMatch(/\.stage\.done\s+\.stage-pill\s*\{[^}]*color:\s*var\(--success\)/);
  expect(stagesCss).toMatch(/\.stage\.running\s+\.stage-pill\s*\{[^}]*color:\s*var\(--primary\)/);

  const openDocument = vi.fn();
  const baseDelivery = withCommands({
    ...initialState(),
    workspace: {
      name: 'Demo',
      dirty: false,
      integrationCandidate: true,
      applicationInitialized: true,
    },
    native: true,
    capabilities: mockCapabilities({ nativeExecution: true }),
    stages: {
      ...stageDefaults,
      save: { state: 'done', detail: 'Saved' },
      validate: { state: 'done', detail: 'Valid' },
      generate: { state: 'done', detail: 'Generated' },
      build: { state: 'done', detail: 'Built' },
      virtual: { state: 'pending', detail: 'Not run' },
    },
    generated: { outputDirectory: '/out', files: ['Rte.c'] },
    built: { binaryPath: '/build/ecu_host_batch', log: 'ok' },
    unapplied: false,
    actionReason: () => '',
    openDocument,
  });

  const view = render(
    React.createElement(IntegrationDelivery, { controller: baseDelivery, active: true }),
  );
  const cta = view.getByTestId('delivery-open-testbench');
  expect(cta.textContent).toContain(translate('action.openTestbench'));
  fireEvent.click(cta);
  expect(openDocument).toHaveBeenCalledWith({ kind: 'testbench' });

  // StagePipeline on delivery page after generate is done highlights 'generate', NOT 'run'
  const pipeView = render(
    React.createElement(StagePipeline, {
      controller: {
        ...baseDelivery,
        activeDocument: { kind: 'delivery' },
        testbenchSnapshot: null,
      },
      onRunValidate: vi.fn(),
    }),
  );
  const genStep = pipeView.container.querySelector('[data-stage-id="generate"]');
  const runStep = pipeView.container.querySelector('[data-stage-id="run"]');
  expect(genStep.className).toContain('is-active');
  expect(runStep.className).not.toContain('is-active');
  expect(runStep.getAttribute('data-ecu-running')).toBeNull();

  // When Virtual ECU is actually running, run step explicitly carries data-ecu-running="true"
  pipeView.rerender(
    React.createElement(StagePipeline, {
      controller: {
        ...baseDelivery,
        activeDocument: { kind: 'testbench' },
        testbenchSnapshot: { state: 'running', freshness: 'fresh' },
      },
      onRunValidate: vi.fn(),
    }),
  );
  expect(runStep.className).toContain('is-active');
  expect(runStep.getAttribute('data-ecu-running')).toBe('true');
});

test('WorkspaceNoticeToast renders bottom-right IDE notification card with copy, expandable long details, Problems/Log jumps, and dismiss', () => {
  const onDismiss = vi.fn();
  const onOpenProblems = vi.fn();
  const onOpenLog = vi.fn();
  const longBuildErr =
    'BUILD_FAILED: CMake failed while configuring Windows toolchain at C:\\Program Files\\CMake\\bin\\cmake.exe — ' +
    'missing Ninja executable or invalid compiler target flags. '.repeat(6);

  const view = render(
    React.createElement(WorkspaceNoticeToast, {
      notice: { tone: 'error', text: longBuildErr, detail: `Full stderr:\n${longBuildErr}` },
      hasProblems: true,
      onDismiss,
      onOpenProblems,
      onOpenLog,
    }),
  );

  const toast = view.getByTestId('workspace-notice-toast');
  expect(toast.getAttribute('data-tone')).toBe('error');
  expect(toast.textContent).toContain(translate('shell.toast.titleError'));
  expect(toast.querySelector('.notice-toast-details pre').textContent).toContain('Full stderr:');

  fireEvent.click(
    within(toast).getByRole('button', { name: translate('shell.toast.openProblems') }),
  );
  expect(onOpenProblems).toHaveBeenCalledOnce();

  fireEvent.click(within(toast).getByRole('button', { name: translate('shell.toast.openLog') }));
  expect(onOpenLog).toHaveBeenCalledOnce();

  fireEvent.click(within(toast).getByRole('button', { name: translate('editor.dialog.dismiss') }));
  expect(onDismiss).toHaveBeenCalledOnce();
});

test('P2-06 & P2-03: SettingsPage allows closing during external build, gates only update install when dirty or busy, and widens sidebar without horizontal clipping', () => {
  const settingsCss = readFileSync('src/features/settings/SettingsPage.css', 'utf8');
  expect(settingsCss).toMatch(/grid-template-columns:\s*232px\s+minmax\(0,\s*1fr\)/);
  expect(settingsCss).toMatch(/overflow-x:\s*hidden;/);
  expect(settingsCss).toMatch(/white-space:\s*normal;/);

  const setSettingsOpen = vi.fn();
  const availableUpdate = {
    configured: true,
    channel: 'stable',
    currentVersion: '0.1.0',
    available: true,
    version: '0.2.0',
    notes: 'Release 0.2.0',
    pubDate: null,
  };
  const buildBusyController = withCommands({
    ...initialState(),
    settingsOpen: true,
    settingsCategory: 'updates',
    native: true,
    workspace: mockWorkspace({ name: 'ActiveEcu', dirty: false }),
    projection: mockProjection({ dirty: false }),
    busy: message('activity.build'),
    updateCheck: availableUpdate,
    capabilities: mockCapabilities({ appVersion: '0.1.0' }),
    setSettingsOpen,
    setLanguageDraft: vi.fn(),
    setUpdateChannelDraft: vi.fn(),
    setToolDraft: vi.fn(),
    setSettingsNotice: vi.fn(),
    setToolErrors: vi.fn(),
    setSettingsCategory: vi.fn(),
  });

  const view = render(React.createElement(SettingsPage, { controller: buildBusyController }));
  // External build hint shown, Close button is ENABLED, clicking Close dismisses Settings!
  expect(view.getByTestId('settings-external-busy-hint')).toBeTruthy();
  const closeBtn = view.getByRole('button', { name: translate('action.close') });
  expect(closeBtn.disabled).toBe(false);
  fireEvent.click(closeBtn);
  expect(setSettingsOpen).toHaveBeenCalledWith(false);

  // Read-only update check stays enabled during external build; only install is gated by busyUpdateHint
  expect(view.getByRole('button', { name: translate('action.checkUpdates') }).disabled).toBe(false);
  expect(view.getByRole('button', { name: translate('action.installUpdate') }).disabled).toBe(true);
  expect(view.getByTestId('update-disabled-reason').textContent).toBe(
    translate('shell.settings.busyUpdateHint'),
  );

  // Clean open project with no background operation enables both Check and Install with no reason
  view.rerender(
    React.createElement(SettingsPage, {
      controller: { ...buildBusyController, busy: null },
    }),
  );
  expect(view.getByRole('button', { name: translate('action.checkUpdates') }).disabled).toBe(false);
  expect(view.getByRole('button', { name: translate('action.installUpdate') }).disabled).toBe(
    false,
  );
  expect(view.queryByTestId('update-disabled-reason')).toBeNull();

  // Dirty open project keeps Check enabled and disables only Install with bilingual saveProjectToUpdate
  const dirtyController = {
    ...buildBusyController,
    busy: null,
    workspace: mockWorkspace({ name: 'ActiveEcu', dirty: true }),
    projection: mockProjection({ dirty: true }),
  };
  view.rerender(React.createElement(SettingsPage, { controller: dirtyController }));
  expect(view.getByRole('button', { name: translate('action.checkUpdates') }).disabled).toBe(false);
  expect(view.getByRole('button', { name: translate('action.installUpdate') }).disabled).toBe(true);
  expect(view.getByTestId('update-disabled-reason').textContent).toBe(
    translate('shell.settings.saveProjectToUpdate'),
  );

  // Chinese copy check
  previewLanguage('zh-CN');
  view.rerender(React.createElement(SettingsPage, { controller: dirtyController }));
  expect(view.getByTestId('update-disabled-reason').textContent).toBe(
    '请先保存未保存更改后再安装更新',
  );

  // Non-desktop mode disables both Check and Install with desktop-required reason
  previewLanguage('en');
  view.rerender(
    React.createElement(SettingsPage, {
      controller: { ...buildBusyController, busy: null, native: false },
    }),
  );
  expect(view.getByRole('button', { name: translate('action.checkUpdates') }).disabled).toBe(true);
  expect(view.getByRole('button', { name: translate('action.installUpdate') }).disabled).toBe(true);
  expect(view.getByTestId('update-disabled-reason').textContent).toBe(
    translate('shell.reason.desktop'),
  );

  // Settings' own save operation still blocks closing
  view.rerender(
    React.createElement(SettingsPage, {
      controller: { ...buildBusyController, busy: message('activity.saveTools') },
    }),
  );
  const cancelBtn = view.getByRole('button', { name: translate('action.cancel') });
  expect(cancelBtn.disabled).toBe(true);
});

test('P2-03 & P2-02 & P2-01: DBC long channel rows constrain width, dark 64B empty bits have strong contrast, and narrow-window drawer overlays main stage', () => {
  const sourceCss = readFileSync('src/features/project/SourceEntry.css', 'utf8');
  expect(sourceCss).toMatch(
    /\.dbc-channel-row\s*\{[^}]*grid-template-columns:\s*minmax\(96px,\s*152px\)\s+minmax\(0,\s*1fr\)\s+28px;/,
  );
  expect(sourceCss).toMatch(/\.dbc-channel-badge-name\s*\{[^}]*text-overflow:\s*ellipsis;/);

  const commCss = readFileSync('src/features/views/CommunicationView.css', 'utf8');
  const baseCss = readFileSync('src/shared/ui/base.css', 'utf8');
  const darkBlockStart = baseCss.indexOf(":root[data-theme='dark'] {");
  const darkBlock = baseCss.slice(darkBlockStart, baseCss.indexOf('\n}', darkBlockStart));
  const darkTokens = Object.fromEntries(
    [...darkBlock.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [
      `--${m[1]}`,
      m[2].toLowerCase(),
    ]),
  );
  const parseHex = (hex) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const relLum = (rgb) => {
    const ch = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const contrastRgb = (a, b) => {
    const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const resolveDarkColor = (expr) => {
    const varOnly = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(expr.trim());
    if (varOnly && darkTokens[varOnly[1]]) return parseHex(darkTokens[varOnly[1]]);
    const mix =
      /^color-mix\(\s*in\s+srgb\s*,\s*var\(\s*(--[a-z0-9-]+)\s*\)\s*(\d+(?:\.\d+)?)%\s*,\s*var\(\s*(--[a-z0-9-]+)\s*\)\s*\)$/i.exec(
        expr.trim(),
      );
    if (mix && darkTokens[mix[1]] && darkTokens[mix[3]]) {
      const a = parseHex(darkTokens[mix[1]]);
      const b = parseHex(darkTokens[mix[3]]);
      const t = Number(mix[2]) / 100;
      return [a[0] * t + b[0] * (1 - t), a[1] * t + b[1] * (1 - t), a[2] * t + b[2] * (1 - t)];
    }
    return null;
  };
  const evaluateDarkEmptyBitContrast = (cssText) => {
    const rule = cssText.match(/:root\[data-theme='dark'\]\s+\.bit-cell\.empty\s*\{([^}]*)\}/)?.[1];
    if (!rule) return { ok: false, reason: 'missing dark empty bit rule' };
    const colorExpr = rule.match(/(?:^|;)\s*color:\s*([^;]+)/)?.[1]?.trim();
    const bgExpr = rule.match(/(?:^|;)\s*background:\s*([^;]+)/)?.[1]?.trim();
    const borderExpr = rule.match(/(?:^|;)\s*border-color:\s*([^;]+)/)?.[1]?.trim();
    const fg = colorExpr ? resolveDarkColor(colorExpr) : null;
    const bg = bgExpr ? resolveDarkColor(bgExpr) : null;
    const bd = borderExpr ? resolveDarkColor(borderExpr) : null;
    if (!fg || !bg || !bd) return { ok: false, reason: 'unresolved semantic token' };
    const textRatio = contrastRgb(fg, bg);
    const borderRatio = contrastRgb(bd, bg);
    return {
      ok: textRatio >= 4.5 && borderRatio >= 3,
      textRatio,
      borderRatio,
    };
  };

  // Current stylesheet satisfies dark empty bit contrast regardless of color-mix vs premixed token syntax.
  const actualEmptyBit = evaluateDarkEmptyBitContrast(commCss);
  expect(actualEmptyBit.ok, JSON.stringify(actualEmptyBit)).toBe(true);
  // Equivalent premixed semantic token substitution passes; dropping the dark rule fails.
  const premixedSub = commCss.replace(
    /:root\[data-theme='dark'\]\s+\.bit-cell\.empty\s*\{[^}]*\}/,
    ":root[data-theme='dark'] .bit-cell.empty { color: var(--secondary); border-color: var(--border-control); background: var(--surface); }",
  );
  expect(evaluateDarkEmptyBitContrast(premixedSub).ok).toBe(true);
  expect(evaluateDarkEmptyBitContrast('.bit-cell.empty { color: var(--muted); }').ok).toBe(false);

  const responsiveCss = readFileSync('src/app/Responsive.css', 'utf8');
  expect(responsiveCss).toMatch(
    /@media\s*\(max-width:\s*1280px\)\s*\{[^}]*\.inspector-pane\s*\{[^}]*position:\s*absolute;/,
  );
  expect(responsiveCss).toMatch(/\.menubar\.is-busy\s+\.toolbar-reasons\s*\{[^}]*display:\s*none;/);

  // Render SourceEntry with an ultra-long channel name and verify attributes
  const longName = 'Powertrain_HighSpeed_Chassis_CANFD_Primary_Bus_Channel_01';
  const view = render(
    React.createElement(SourceEntry, {
      logo: '/logo-workbench.png',
      controller: withCommands({
        ...initialState(),
        source: 'dbc',
        dbcChannels: [{ channelName: longName, path: '/very/long/path/to/powertrain.dbc' }],
        dbcInspection: {
          nodes: ['ECU_Main'],
          selectedEcuNode: 'ECU_Main',
          ecuTxPeriodMs: 10,
          channels: [
            {
              sourceId: 'c1',
              channelName: longName,
              fdEnabled: true,
              nominalBitrate: 500000,
              rxMessages: 3,
              txMessages: 2,
            },
          ],
          totalMessages: 5,
          totalSignals: 12,
          rxMessages: 3,
          txMessages: 2,
          rxSignals: 7,
          txSignals: 5,
          unsupportedItems: [],
          conflicts: [],
          canImport: true,
        },
        actionReason: () => '',
        openProjectEntry: vi.fn(),
        chooseDbcFiles: vi.fn(),
        updateDbcChannelName: vi.fn(),
        removeDbcChannel: vi.fn(),
        inspectDbcImport: vi.fn(),
      }),
    }),
  );
  const nameBadge = view.container.querySelector('.dbc-channel-badge-name');
  expect(nameBadge.textContent).toBe(longName);
  expect(view.container.querySelector('.dbc-channel-input').getAttribute('title')).toBe(longName);
});

test('Tabs support middle-click close and Radix IDE context menu (Close / Close Others / Close to the Right / Close All)', () => {
  const onClose = vi.fn();
  const onCloseOthers = vi.fn();
  const onCloseRight = vi.fn();
  const onCloseAll = vi.fn();

  const tabItems = [
    {
      key: 'arch',
      label: 'Architecture',
      onClose: () => onClose('arch'),
      closeLabel: 'Close Architecture',
      contextMenuItems: [
        { key: 'close', label: 'Close', disabled: false, onSelect: () => onClose('arch') },
        {
          key: 'others',
          label: 'Close Others',
          disabled: false,
          onSelect: () => onCloseOthers('arch'),
        },
        {
          key: 'right',
          label: 'Close to the Right',
          disabled: false,
          onSelect: () => onCloseRight('arch'),
        },
        { key: 'all', label: 'Close All', disabled: false, onSelect: () => onCloseAll() },
      ],
    },
    {
      key: 'comm',
      label: 'Communication',
      onClose: () => onClose('comm'),
      closeLabel: 'Close Communication',
      contextMenuItems: [
        { key: 'close', label: 'Close', disabled: false, onSelect: () => onClose('comm') },
        {
          key: 'others',
          label: 'Close Others',
          disabled: false,
          onSelect: () => onCloseOthers('comm'),
        },
        {
          key: 'right',
          label: 'Close to the Right',
          disabled: true,
          onSelect: () => onCloseRight('comm'),
        },
        { key: 'all', label: 'Close All', disabled: false, onSelect: () => onCloseAll() },
      ],
    },
  ];

  const view = render(
    React.createElement(Tabs, {
      id: 'documents',
      label: 'Documents',
      selected: 'arch',
      onSelect: vi.fn(),
      items: tabItems,
    }),
  );

  // Middle-click (auxclick button === 1) closes the tab
  const commTab = view.getByRole('tab', { name: 'Communication' });
  fireEvent(commTab, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
  expect(onClose).toHaveBeenCalledWith('comm');

  // Right-click opens Radix ContextMenu with disabled state on "Close to the Right" for last tab
  fireEvent.contextMenu(commTab);
  const closeRightItem = document.querySelector('[role="menuitem"][aria-disabled="true"]');
  expect(closeRightItem?.textContent).toBe('Close to the Right');

  const closeOthersItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find(
    (el) => el.textContent === 'Close Others',
  );
  expect(closeOthersItem).toBeTruthy();
  fireEvent.click(closeOthersItem);
  expect(onCloseOthers).toHaveBeenCalledWith('comm');
});

test('Navigation history pure helpers handle deduplication, forward truncation, max capacity, and skipping deleted objects/sources', () => {
  let hist = emptyNavigationHistory();
  hist = pushNavigationHistory(hist, {
    document: { kind: 'testbench' },
    activeObjectId: null,
    commFocus: null,
  });
  hist = pushNavigationHistory(hist, {
    document: { kind: 'testbench' },
    activeObjectId: null,
    commFocus: null,
  });
  expect(hist.entries).toHaveLength(1);

  hist = pushNavigationHistory(hist, {
    document: { kind: 'communication' },
    activeObjectId: null,
    commFocus: { channel: 'Controller', frameId: 'f1', signalId: 's1' },
  });
  hist = pushNavigationHistory(hist, {
    document: { kind: 'configuration' },
    activeObjectId: 'obj-a',
    commFocus: null,
  });
  hist = pushNavigationHistory(hist, {
    document: { kind: 'configuration' },
    activeObjectId: 'obj-b',
    commFocus: null,
  });
  expect(hist.index).toBe(3);

  // Simulate obj-a deleted: walking back from obj-b skips obj-a and lands on communication with commFocus!
  const projectionWithoutA = {
    objects: [{ objectId: 'obj-b' }],
    sources: [],
  };
  const backTarget = findNavigationTarget(hist, -1, projectionWithoutA);
  expect(backTarget.index).toBe(1);
  expect(backTarget.entry).toEqual({
    document: { kind: 'communication' },
    activeObjectId: null,
    commFocus: { channel: 'Controller', frameId: 'f1', signalId: 's1' },
  });

  // Back to index 1, then pushing a new entry truncates forward branch
  const at1 = { ...hist, index: 1 };
  expect(canNavigateForward(at1, projectionWithoutA)).toBe(true);
  const branched = pushNavigationHistory(at1, {
    document: { kind: 'delivery' },
    activeObjectId: null,
    commFocus: null,
  });
  expect(branched.entries.map((e) => e.document.kind)).toEqual([
    'testbench',
    'communication',
    'delivery',
  ]);
  expect(canNavigateForward(branched, projectionWithoutA)).toBe(false);
  expect(canNavigateBack(branched, projectionWithoutA)).toBe(true);

  // Capacity cap (50 entries)
  let capped = emptyNavigationHistory();
  for (let i = 0; i < MAX_NAVIGATION_HISTORY + 15; i += 1) {
    capped = pushNavigationHistory(capped, {
      document: { kind: 'configuration' },
      activeObjectId: `obj-${i}`,
      commFocus: null,
    });
  }
  expect(capped.entries).toHaveLength(MAX_NAVIGATION_HISTORY);
  expect(capped.entries[0].activeObjectId).toBe('obj-15');
  expect(capped.index).toBe(MAX_NAVIGATION_HISTORY - 1);
});

test('Workbench navigation history supports multi-hop back/forward, closed tab auto-reopen, deleted object skip, draft guard cancel preservation, and project switch reset', async () => {
  let opened = false;
  const caps = () =>
    mockCapabilities({ fingerprint: 'fp-nav', hasWorkspace: opened, language: 'en' });
  const reply = (value) => ({ value, capabilities: caps(), inputFingerprint: 'fp-nav' });
  const objects = [
    {
      objectId: 'obj-a',
      parentId: null,
      sourceId: 's1',
      path: '/Config/Com',
      shortName: 'Com',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Com',
      writable: true,
      reason: null,
    },
    {
      objectId: 'obj-b',
      parentId: 'obj-a',
      sourceId: 's1',
      path: '/Config/Com/Sig1',
      shortName: 'Sig1',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComSignal',
      writable: true,
      reason: null,
    },
  ];

  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_project') {
      opened = true;
      return reply({
        name: 'NavEcu',
        dirty: false,
        integrationCandidate: true,
        files: [],
        issues: [],
      });
    }
    if (command === 'project_projection') {
      return reply({
        workspaceEpoch: 'ep-nav',
        inputFingerprint: 'fp-nav',
        definitionFingerprint: 'def-nav',
        release: 'R24-11',
        profile: 'singlecore-ecu-v1',
        projectPath: null,
        dirty: false,
        sources: [{ sourceId: 's1', path: '/tmp/ecuc.arxml', readonly: false, sha256: '1' }],
        objects,
        fields: [],
        references: [],
        referenceCandidates: [],
        instanceDefinitions: [],
        extensionDefinitions: [],
        diagnostics: [],
        validation: [],
        capabilities: [],
        acceptedExtensionDefinitions: [],
      });
    }
    if (command === 'inspect_integration') {
      return reply({
        profile: 'singlecore-ecu-v1',
        diagnostics: [],
        description: {
          sources: [],
          composition: { components: [] },
          schedule: { entities: [] },
          signals: [],
        },
      });
    }
    if (command === 'close_project') {
      opened = false;
      return reply(null);
    }
    return reply(null);
  });

  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  await waitFor(() => expect(hook.result.current.capabilities).not.toBeNull());

  // Open project -> lands on architecture (history index 0)
  await act(async () => {
    hook.result.current.setImportPaths(['/tmp/ecuc.arxml']);
  });
  await act(async () => {
    hook.result.current.importProject();
  });
  await waitFor(() => expect(hook.result.current.projection).not.toBeNull());
  expect(hook.result.current.canNavigateBack).toBe(false);

  // Jump 1: Testbench -> Jump 2: Communication with commFocus -> Jump 3: obj-a -> Jump 4: obj-b
  act(() => hook.result.current.openDocument({ kind: 'testbench' }));
  act(() => {
    hook.result.current.setCommFocus({ channel: 'CAN0', frameId: 'f1', signalId: 'sig1' });
    hook.result.current.openDocument({ kind: 'communication' });
  });
  await act(async () => hook.result.current.selectObject('obj-a'));
  await act(async () => hook.result.current.selectObject('obj-b'));

  expect(hook.result.current.activeDocument.kind).toBe('configuration');
  expect(hook.result.current.activeObjectId).toBe('obj-b');
  expect(hook.result.current.canNavigateBack).toBe(true);
  expect(hook.result.current.canNavigateForward).toBe(false);

  // Close the communication tab to verify Back auto-reopens closed tabs
  await act(async () => hook.result.current.closeDocument({ kind: 'communication' }));
  expect(hook.result.current.tabs.some((t) => t.kind === 'communication')).toBe(false);

  // Back -> obj-a
  await act(async () => hook.result.current.navigateBack());
  expect(hook.result.current.activeDocument.kind).toBe('configuration');
  expect(hook.result.current.activeObjectId).toBe('obj-a');

  // Back -> communication (auto-reopened with exact commFocus!)
  await act(async () => hook.result.current.navigateBack());
  expect(hook.result.current.activeDocument.kind).toBe('communication');
  expect(hook.result.current.tabs.some((t) => t.kind === 'communication')).toBe(true);
  expect(hook.result.current.commFocus).toEqual({
    channel: 'CAN0',
    frameId: 'f1',
    signalId: 'sig1',
  });

  // Back -> testbench
  await act(async () => hook.result.current.navigateBack());
  expect(hook.result.current.activeDocument.kind).toBe('testbench');

  // Forward -> communication
  await act(async () => hook.result.current.navigateForward());
  expect(hook.result.current.activeDocument.kind).toBe('communication');

  // Stage an unapplied draft and trigger Back -> draft guard appears; cancelling preserves history index!
  const indexBeforeGuard = hook.result.current.navigationHistory.index;
  act(() => hook.result.current.setIntegrationUnapplied(true));
  await act(async () => hook.result.current.navigateBack());
  expect(hook.result.current.guard).not.toBeNull();
  await act(async () => hook.result.current.resolveGuard('cancel'));
  expect(hook.result.current.navigationHistory.index).toBe(indexBeforeGuard);
  expect(hook.result.current.activeDocument.kind).toBe('communication');

  // Clear draft, close project -> navigation history resets cleanly
  act(() => hook.result.current.setIntegrationUnapplied(false));
  await act(async () => hook.result.current.startProject());
  expect(hook.result.current.navigationHistory.entries).toHaveLength(0);
  expect(hook.result.current.canNavigateBack).toBe(false);
  expect(hook.result.current.canNavigateForward).toBe(false);
});

test('Browser-shell leakage guards block default contextmenu, reload/print/source/find shortcuts, file drag/drop, and wire Alt+Left/Right + mouse side buttons', async () => {
  expect(shouldAllowNativeContextMenu(document.createElement('div'), '')).toBe(false);
  expect(shouldAllowNativeContextMenu(document.createElement('input'), '')).toBe(true);
  expect(shouldAllowNativeContextMenu(document.createElement('textarea'), '')).toBe(true);
  const editableDiv = document.createElement('div');
  editableDiv.setAttribute('contenteditable', 'true');
  expect(shouldAllowNativeContextMenu(editableDiv, '')).toBe(true);
  expect(shouldAllowNativeContextMenu(document.createElement('pre'), 'copied log line')).toBe(true);

  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return mockCapabilities({ language: 'en' });
    return {
      value: null,
      capabilities: mockCapabilities({ language: 'en' }),
      inputFingerprint: 'fp-1',
    };
  });

  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByTestId('app-shell')).toBeTruthy());

  // Right-click on non-editable shell surface is prevented
  const shellCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  view.getByTestId('app-shell').dispatchEvent(shellCtx);
  expect(shellCtx.defaultPrevented).toBe(true);

  // Right-click inside an <input> is allowed
  const inputEl = document.createElement('input');
  document.body.append(inputEl);
  const inputCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  inputEl.dispatchEvent(inputCtx);
  expect(inputCtx.defaultPrevented).toBe(false);
  inputEl.remove();

  // Dangerous browser shortcuts are prevented
  for (const init of [
    { key: 'F5', code: 'F5' },
    { key: 'r', code: 'KeyR', ctrlKey: true },
    { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true },
    { key: 'p', code: 'KeyP', ctrlKey: true },
    { key: 'u', code: 'KeyU', ctrlKey: true },
    { key: 'f', code: 'KeyF', ctrlKey: true },
    { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true },
    { key: 'ArrowRight', code: 'ArrowRight', altKey: true },
  ]) {
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented, `expected shortcut ${JSON.stringify(init)} to be prevented`).toBe(
      true,
    );
  }

  // Dragover and drop on window are prevented so external files cannot navigate the WebView
  const dragEv = new Event('dragover', { bubbles: true, cancelable: true });
  window.dispatchEvent(dragEv);
  expect(dragEv.defaultPrevented).toBe(true);

  const dropEv = new Event('drop', { bubbles: true, cancelable: true });
  window.dispatchEvent(dropEv);
  expect(dropEv.defaultPrevented).toBe(true);

  // Mouse side buttons (3 & 4) are prevented
  for (const button of [3, 4]) {
    const downEv = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button });
    window.dispatchEvent(downEv);
    expect(downEv.defaultPrevented).toBe(true);
  }

  // BreadcrumbBar renders Back/Forward buttons disabled when history is empty
  const bView = render(
    React.createElement(BreadcrumbBar, {
      controller: {
        ...initialState(),
        workspace: { name: 'Demo', dirty: false },
        activeDocument: { kind: 'architecture' },
        canNavigateBack: false,
        canNavigateForward: false,
        navigateBack: vi.fn(),
        navigateForward: vi.fn(),
      },
    }),
  );
  expect(bView.getByTestId('nav-back').disabled).toBe(true);
  expect(bView.getByTestId('nav-forward').disabled).toBe(true);
});

test('#801: scrollbar stability reserves gutter on primary scroll containers and protects classic engines from Radix modal jitter', () => {
  const styles = workbenchStyles();
  // Body locks viewport overflow and neutralizes react-remove-scroll margin/padding compensation
  expect(styles).toMatch(/html,\s*body\s*\{[^}]*height:\s*100%;[^}]*overflow:\s*hidden;/);
  expect(styles).toMatch(
    /html\s+body\[data-scroll-locked\]\s*\{[^}]*margin-right:\s*0\s*!important;[^}]*padding-right:\s*0\s*!important;/,
  );
  // Classic-scrollbar engines (Windows WebView2 / Chromium) must NOT hit unconditional #root[aria-hidden='true'] * { scrollbar-width: none }
  expect(styles).not.toMatch(/(?:^|\n)#root\[aria-hidden='true'\]\s*\*\s*\{/);
  expect(styles).toMatch(
    /:root\[data-webkit-overlay-scrollbars='true'\]\s+body:has\(\.modal-backdrop\)\s+#root\[aria-hidden='true'\]\s*\*\s*\{[^}]*scrollbar-width:\s*none;/,
  );

  // Every primary vertical scroll surface reserves a stable scrollbar gutter
  for (const selector of [
    /\.document-content\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.tree-content\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.inspector-scroll\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.tool-content\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.dialog-body\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.settings-sidebar\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.settings-content\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.command-results\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.comm-frame-table-wrap\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.tb-table-wrap\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.diff-file-nav\s*\{[^}]*scrollbar-gutter:\s*stable;/,
    /\.diff-hunks-scroll\s*\{[^}]*scrollbar-gutter:\s*stable;/,
  ]) {
    expect(styles).toMatch(selector);
  }

  // Chromium / Windows WebView2 user agents never enable WebKit overlay scrollbar suppression
  const originalUa = navigator.userAgent;
  try {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0',
    });
    expect(detectWebKitOverlayScrollbars()).toBe(false);
  } finally {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: originalUa,
    });
  }
});

test('#801: menus use content-adaptive compact width, right-aligned real shortcuts, hairline separators, and real tab context actions', async () => {
  const shellCss = readFileSync('src/app/Shell.css', 'utf8');
  expect(shellCss).not.toMatch(/\.menu-popup\s*\{[^}]*\bwidth:\s*280px;/);
  expect(shellCss).toMatch(
    /\.menu-popup\s*\{[^}]*width:\s*max-content;[^}]*min-width:\s*164px;[^}]*padding:\s*4px;/,
  );
  expect(shellCss).toMatch(/\.menu-item\s*\{[^}]*border-radius:\s*4px;[^}]*white-space:\s*nowrap;/);
  expect(shellCss).toMatch(
    /\.menu-item\[aria-disabled='true'\],\s*\.menu-item\[data-disabled\]\s*\{[^}]*cursor:\s*not-allowed;/,
  );

  // Tabs primitive renders shortcut hints, group separators, and keeps disabled items inert
  const onClose = vi.fn();
  const onCopyPath = vi.fn();
  const onCloseRight = vi.fn();
  const tabView = render(
    React.createElement(Tabs, {
      id: 'polish-tabs',
      label: 'Documents',
      selected: 'cfg',
      onSelect: vi.fn(),
      items: [
        {
          key: 'cfg',
          label: 'Configuration objects',
          contextMenuItems: [
            {
              key: 'close',
              group: 'close',
              label: 'Close',
              shortcut: 'Ctrl+W',
              onSelect: onClose,
            },
            {
              key: 'close-right',
              group: 'close',
              label: 'Close to the Right',
              disabled: true,
              onSelect: onCloseRight,
            },
            {
              key: 'copy-path',
              group: 'locate',
              label: 'Copy object path',
              onSelect: onCopyPath,
            },
          ],
        },
      ],
    }),
  );
  fireEvent.contextMenu(tabView.getByRole('tab', { name: 'Configuration objects' }));
  const menu = document.querySelector('[role="menu"]');
  expect(menu).toBeTruthy();
  expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
  const closeItem = menu.querySelector('[role="menuitem"][aria-keyshortcuts="Ctrl+W"]');
  expect(closeItem?.querySelector('kbd')?.textContent).toBe('Ctrl+W');
  const disabledItem = menu.querySelector('[role="menuitem"][aria-disabled="true"]');
  expect(disabledItem?.textContent).toBe('Close to the Right');
  fireEvent.click(disabledItem);
  expect(onCloseRight).not.toHaveBeenCalled();
  const copyItem = Array.from(menu.querySelectorAll('[role="menuitem"]')).find(
    (el) => el.textContent === 'Copy object path',
  );
  fireEvent.click(copyItem);
  expect(onCopyPath).toHaveBeenCalledOnce();
  tabView.unmount();

  // Real App integration:
  // 1) Ctrl+W shown consistently on ALL tabs (active and inactive) to avoid width jitter
  // 2) Copy path reports success AND error via workbench notice toast
  // 3) Reveal in project tree penetrates conflicting filters, targets exact sourceId without switching active document, and supports repeated triggers
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  let opened = false;
  const caps = () =>
    mockCapabilities({
      fingerprint: 'fp-801',
      hasWorkspace: opened,
      language: 'en',
      recentProjects: [
        {
          kind: 'manifest',
          name: 'CanDemo',
          path: '/tmp/CanDemo/workbench-project.json',
          paths: [],
          exists: true,
        },
      ],
    });
  const reply = (value) => ({ value, capabilities: caps(), inputFingerprint: 'fp-801' });
  const projection = {
    workspaceEpoch: 'ep-801',
    inputFingerprint: 'fp-801',
    definitionFingerprint: 'def-801',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/tmp/CanDemo/workbench-project.json',
    dirty: false,
    sources: [
      {
        sourceId: 'src-ecuc',
        path: '/tmp/CanDemo/config/EcucValues.arxml',
        readonly: false,
        sha256: 'sha-1',
      },
      {
        sourceId: 'src-extract',
        path: '/tmp/CanDemo/extract/SystemExtract.arxml',
        readonly: true,
        sha256: 'sha-2',
      },
    ],
    objects: [
      {
        objectId: 'mod-can',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Configuration/Can',
        shortName: 'Can',
        kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
        definitionId: '/AUTOSAR/EcucDefs/Can',
        writable: true,
        reason: null,
      },
      {
        objectId: 'can-ctrl',
        parentId: 'mod-can',
        sourceId: 'src-ecuc',
        path: '/Configuration/Can/CanConfigSet/CanController0',
        shortName: 'CanController0',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
    ],
    fields: [],
    references: [],
    referenceCandidates: [],
    instanceDefinitions: [],
    extensionDefinitions: [],
    diagnostics: [],
    validation: [],
    capabilities: [],
    acceptedExtensionDefinitions: [],
  };
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_member_project') {
      opened = true;
      return reply({
        name: 'CanDemo',
        dirty: false,
        integrationCandidate: false,
        applicationInitialized: false,
        files: [{ path: '/tmp/CanDemo/config/EcucValues.arxml' }],
        issues: [],
      });
    }
    if (command === 'project_projection') return reply(projection);
    if (command === 'read_project_source') return reply('<AUTOSAR/>');
    return reply(null);
  });

  const appView = render(React.createElement(App));
  await waitFor(() => expect(appView.getByText('CanDemo')).toBeTruthy());
  await act(async () => {
    fireEvent.click(appView.getByText('CanDemo').closest('button'));
  });
  // Switch to Configuration objects tab so the object tree expands by default (#1210),
  // then select CanController0 in the tree.
  const initialConfigTab = await waitFor(() =>
    appView.getByRole('tab', { name: translate('shell.document.configuration') }),
  );
  fireEvent.click(initialConfigTab);
  await waitFor(() =>
    expect(appView.getByRole('treeitem', { name: 'CanController0' })).toBeTruthy(),
  );
  await act(async () => {
    fireEvent.click(appView.getByRole('treeitem', { name: 'CanController0' }));
  });
  const configTab = await waitFor(() =>
    appView.getByRole('tab', { name: translate('shell.document.configuration') }),
  );
  const archTab = appView.getByRole('tab', { name: translate('shell.document.architecture') });

  // Right-click INACTIVE tab (Architecture): MUST also show unified Ctrl+W shortcut
  fireEvent.contextMenu(archTab);
  const inactiveMenu = document.querySelector('[role="menu"]');
  const inactiveClose = inactiveMenu.querySelector('[role="menuitem"][aria-keyshortcuts="Ctrl+W"]');
  expect(inactiveClose).toBeTruthy();
  expect(inactiveClose?.querySelector('kbd')?.textContent).toBe('Ctrl+W');
  fireEvent.keyDown(inactiveMenu, { key: 'Escape' });

  // Right-click ACTIVE tab (Configuration objects): MUST show Ctrl+W + separator + Copy object path (with success notice)
  fireEvent.contextMenu(configTab);
  const appMenu = document.querySelector('[role="menu"]');
  expect(appMenu.querySelector('[role="menuitem"][aria-keyshortcuts="Ctrl+W"]')).toBeTruthy();
  expect(appMenu.querySelectorAll('[role="separator"]')).toHaveLength(1);
  const copyObjItem = Array.from(appMenu.querySelectorAll('[role="menuitem"]')).find(
    (el) => el.textContent === translate('shell.tabs.copyObjectPath'),
  );
  expect(copyObjItem).toBeTruthy();
  await act(async () => {
    fireEvent.click(copyObjItem);
  });
  expect(writeText).toHaveBeenCalledWith('/Configuration/Can/CanConfigSet/CanController0');
  await waitFor(() => {
    const toast = appView.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-tone')).toBe('success');
    expect(toast.textContent).toContain(translate('editor.dialog.copied'));
  });

  // Clipboard failure surfaces explicit error toast with path detail (never swallowed silently)
  writeText.mockRejectedValueOnce(new Error('Permission denied'));
  fireEvent.contextMenu(configTab);
  const copyObjItemFail = Array.from(document.querySelectorAll('[role="menuitem"]')).find(
    (el) => el.textContent === translate('shell.tabs.copyObjectPath'),
  );
  await act(async () => {
    fireEvent.click(copyObjItemFail);
  });
  await waitFor(() => {
    const toast = appView.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-tone')).toBe('error');
    expect(toast.textContent).toContain(translate('editor.dialog.copyFailed'));
  });

  // Configuration tab Reveal in project tree penetrates conflicting tree filter
  const treeSearch = appView.getByRole('textbox', { name: translate('editor.tree.search') });
  fireEvent.change(treeSearch, { target: { value: 'NoSuchObjectXYZ' } });
  expect(appView.queryByRole('treeitem', { name: 'CanController0' })).toBeNull();
  fireEvent.contextMenu(configTab);
  const revealObjItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find(
    (el) => el.textContent === translate('shell.tabs.revealInTree'),
  );
  await act(async () => {
    fireEvent.click(revealObjItem);
  });
  await waitFor(() =>
    expect(appView.getByRole('treeitem', { name: 'CanController0' })).toBeTruthy(),
  );
  expect(treeSearch.value).toBe('');

  // Open two source tabs (EcucValues.arxml & SystemExtract.arxml), keep SystemExtract active,
  // apply a filter hiding EcucValues, then right-click inactive EcucValues tab -> Reveal in project tree
  await act(async () => {
    fireEvent.click(appView.getByRole('tab', { name: translate('editor.tree.files') }));
  });
  await act(async () => {
    fireEvent.click(appView.getByRole('treeitem', { name: /EcucValues\.arxml/ }));
  });
  await waitFor(() => appView.getByRole('tab', { name: 'EcucValues.arxml' }));
  await act(async () => {
    fireEvent.click(appView.getByRole('treeitem', { name: /SystemExtract\.arxml/ }));
  });
  await waitFor(() => appView.getByRole('tab', { name: 'SystemExtract.arxml' }));
  const ecucTab = appView.getByRole('tab', { name: 'EcucValues.arxml' });
  const extractTab = appView.getByRole('tab', { name: 'SystemExtract.arxml' });
  expect(extractTab.getAttribute('aria-selected')).toBe('true');

  // Switch tree back to objects mode with a filter that would exclude EcucValues.arxml
  fireEvent.change(treeSearch, { target: { value: 'SystemExtract' } });
  await act(async () => {
    fireEvent.click(appView.getByRole('tab', { name: translate('editor.tree.objects') }));
  });
  // Right-click INACTIVE source tab EcucValues.arxml -> unified Ctrl+W, Reveal targets src-ecuc without switching active doc
  fireEvent.contextMenu(ecucTab);
  const srcMenu = document.querySelector('[role="menu"]');
  const srcClose = srcMenu.querySelector('[role="menuitem"][aria-keyshortcuts="Ctrl+W"]');
  expect(srcClose).toBeTruthy();
  expect(srcClose?.querySelector('kbd')?.textContent).toBe('Ctrl+W');
  const revealSrcItem = Array.from(srcMenu.querySelectorAll('[role="menuitem"]')).find(
    (el) => el.textContent === translate('shell.tabs.revealInTree'),
  );
  await act(async () => {
    fireEvent.click(revealSrcItem);
  });
  await waitFor(() => {
    const ecucRow = appView.container.querySelector('[data-source-id="src-ecuc"]');
    expect(ecucRow).toBeTruthy();
    expect(ecucRow.getAttribute('data-revealed')).toBe('true');
    expect(ecucRow.classList.contains('is-revealed')).toBe(true);
  });
  // Active document tab MUST remain SystemExtract.arxml
  expect(extractTab.getAttribute('aria-selected')).toBe('true');
  expect(treeSearch.value).toBe('');
}, 15_000);

test('#801: ProjectTree repeated reveal requests with incrementing seq re-scroll after user scrolls away', () => {
  const objects = [
    {
      objectId: 'mod-os',
      parentId: null,
      sourceId: 's1',
      path: '/Configuration/Os',
      shortName: 'Os',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Os',
      writable: true,
      reason: null,
    },
    ...Array.from({ length: 60 }, (_, i) => ({
      objectId: `obj-${i}`,
      parentId: 'mod-os',
      sourceId: 's1',
      path: `/Configuration/Os/Item${i}`,
      shortName: `Item${i}`,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Os/OsTask',
      writable: true,
      reason: null,
    })),
  ];
  const baseCtrl = withCommands({
    ...initialState(),
    workspace: {
      name: 'ScrollDemo',
      dirty: false,
      integrationCandidate: false,
      files: [],
      issues: [],
    },
    native: true,
    treeVisible: true,
    treeMode: 'objects',
    activeObjectId: 'obj-50',
    treeRevealId: 'obj-50',
    treeRevealRequest: { kind: 'object', id: 'obj-50', seq: 1 },
    projection: {
      workspaceEpoch: 'ep-s',
      inputFingerprint: 'fp-s',
      definitionFingerprint: 'def-s',
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      sources: [],
      objects,
      fields: [],
      references: [],
      referenceCandidates: [],
      instanceDefinitions: [],
      extensionDefinitions: [],
      diagnostics: [],
      validation: [],
      capabilities: [],
      acceptedExtensionDefinitions: [],
      dirty: false,
    },
    setTreeVisible: vi.fn(),
    setTreeMode: vi.fn(),
    setTreeFilter: vi.fn(),
    setTreeRevealId: vi.fn(),
    selectObject: vi.fn(),
    readSource: vi.fn(),
    openInFileManager: vi.fn(),
  });
  const view = render(React.createElement(ProjectTree, { controller: baseCtrl }));
  const scroller = view.container.querySelector('.tree-content');
  const firstScrollTop = scroller.scrollTop;
  expect(firstScrollTop).toBeGreaterThan(0);

  // User scrolls back to the top
  scroller.scrollTop = 0;
  expect(scroller.scrollTop).toBe(0);

  // Repeated reveal for the SAME object ID with incremented seq re-scrolls to target
  view.rerender(
    React.createElement(ProjectTree, {
      controller: {
        ...baseCtrl,
        treeRevealRequest: { kind: 'object', id: 'obj-50', seq: 2 },
      },
    }),
  );
  expect(scroller.scrollTop).toBe(firstScrollTop);
});

test('#801: parameter grid uses content-adaptive short columns for kbit/s, 32/64-bit ranges, status labels, and omits misleading row context shortcuts', () => {
  const containerCss = readFileSync('src/features/editing/ContainerView.css', 'utf8');
  expect(containerCss).toMatch(
    /\.parameter-grid\s*\{[^}]*table-layout:\s*auto;[^}]*width:\s*100%;[^}]*min-width:\s*0;/,
  );
  expect(containerCss).toMatch(
    /\.parameter-grid\s+\.col-unit,\s*\.parameter-grid\s+\.col-default,\s*\.parameter-grid\s+\.col-range,\s*\.parameter-grid\s+\.col-multiplicity,\s*\.parameter-grid\s+\.col-status\s*\{\s*width:\s*1%;/,
  );
  expect(containerCss).toMatch(
    /\.parameter-grid\s+\.param-cell-nowrap\s*\{[^}]*white-space:\s*nowrap;[^}]*overflow-wrap:\s*normal;/,
  );
  expect(containerCss).not.toMatch(
    /\.parameter-grid\s+\.param-cell-nowrap\s*\{[^}]*text-overflow:\s*ellipsis;/,
  );
  expect(containerCss).toMatch(
    /\.parameter-grid\s+\.parameter-status\s*\{[^}]*white-space:\s*nowrap;[^}]*overflow-wrap:\s*normal;/,
  );

  const ctrlObj = {
    objectId: 'can-ctrl',
    parentId: null,
    sourceId: 'ecuc',
    path: '/Configuration/Can/CanConfigSet/CanController0',
    shortName: 'CanController0',
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    writable: true,
    reason: null,
  };
  const fields = [
    makeField(
      'f-baud',
      'can-ctrl',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
      'integer',
      '1000',
      {
        unit: 'kbit/s',
        minimum: '0',
        maximum: '2000',
        defaultValue: { kind: 'integer', lexeme: '500' },
      },
    ),
    makeField(
      'f-base',
      'can-ctrl',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaseAddress',
      'integer',
      '0',
      { minimum: '0', maximum: '4294967295' },
    ),
    makeField('f-mask', 'can-ctrl', '/AUTOSAR/EcucDefs/Os/OsEvent/OsEventMask', 'integer', '1', {
      minimum: '0',
      maximum: '18446744073709551615',
    }),
  ];
  const controller = withCommands({
    ...initialState(),
    workspace: {
      name: 'CanDemo',
      dirty: false,
      integrationCandidate: false,
      files: [],
      issues: [],
    },
    native: true,
    disabled: false,
    activeObjectId: 'can-ctrl',
    objectSelection: ['can-ctrl'],
    changes: [
      {
        op: 'set-value',
        changeId: 'f-baud',
        field: { kind: 'existing', fieldId: 'f-baud' },
        expected: { state: 'explicit', value: { kind: 'integer', lexeme: '1000' } },
        value: { state: 'explicit', value: { kind: 'integer', lexeme: '250' } },
      },
    ],
    actionReason: () => '',
    projection: {
      workspaceEpoch: 'ep-1',
      inputFingerprint: 'fp-1',
      definitionFingerprint: 'def-1',
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      sources: [],
      objects: [ctrlObj],
      fields,
      references: [],
      referenceCandidates: [],
      instanceDefinitions: [],
      extensionDefinitions: [],
      diagnostics: [],
      validation: [],
      capabilities: [],
      acceptedExtensionDefinitions: [],
      dirty: false,
    },
    selectObject: vi.fn(),
    stageChange: vi.fn(),
    applyField: vi.fn(),
    discardChanges: vi.fn(),
    setActiveFieldId: vi.fn(),
  });

  const view = render(React.createElement(ContainerView, { controller }));
  const baudRow = view.container.querySelector('[data-parameter-row="f-baud"]');
  const baseRow = view.container.querySelector('[data-parameter-row="f-base"]');
  const maskRow = view.container.querySelector('[data-parameter-row="f-mask"]');
  const baudTds = baudRow.querySelectorAll('td');
  const baseTds = baseRow.querySelectorAll('td');
  const maskTds = maskRow.querySelectorAll('td');

  // Unit cell (kbit/s)
  expect(baudTds[1].textContent).toBe('kbit/s');
  expect(baudTds[1].classList.contains('param-cell-nowrap')).toBe(true);
  expect(baudTds[1].getAttribute('title')).toBe('kbit/s');

  // 32-bit and 64-bit range cells stay unwrapped without ellipsis truncation
  expect(baseTds[3].textContent).toBe('0..4294967295');
  expect(baseTds[3].classList.contains('param-cell-nowrap')).toBe(true);
  expect(baseTds[3].getAttribute('title')).toBe('0..4294967295');
  expect(maskTds[3].textContent).toBe('0..18446744073709551615');
  expect(maskTds[3].classList.contains('param-cell-nowrap')).toBe(true);
  expect(maskTds[3].getAttribute('title')).toBe('0..18446744073709551615');

  // Multiplicity cell (1..1) and non-default English status label
  expect(baseTds[4].textContent).toBe('1..1');
  expect(baseTds[4].classList.contains('param-cell-nowrap')).toBe(true);
  expect(baudTds[5].textContent).toContain(translate('editor.container.nonDefault'));

  // Parameter row context menu does NOT display misleading Enter / Esc shortcut hints
  fireEvent.contextMenu(baudRow);
  const rowMenu = document.querySelector('[role="menu"]');
  expect(rowMenu).toBeTruthy();
  expect(rowMenu.querySelector('[aria-keyshortcuts]')).toBeNull();
  expect(rowMenu.querySelector('kbd')).toBeNull();
});
