// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import {
  analyzeFrameBitLayout,
  computeSignalBitIndices,
  findNextFreeStartBit,
  formatBitRanges,
} from '../src/features/views/bitLayout';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';
import { chooseSelectOption } from './support/select.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeEach(() => previewLanguage('en'));
afterEach(() => {
  cleanup();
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

function makeRichController(overrides = {}) {
  const objects = [
    {
      objectId: 'mod-com',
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
      objectId: 'mod-dcm',
      parentId: null,
      sourceId: 's1',
      path: '/Config/Dcm',
      shortName: 'Dcm',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Dcm',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-cantp',
      parentId: null,
      sourceId: 's1',
      path: '/Config/CanTp',
      shortName: 'CanTp',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/CanTp',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-pdur',
      parentId: null,
      sourceId: 's1',
      path: '/Config/PduR',
      shortName: 'PduR',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/PduR',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-canif',
      parentId: null,
      sourceId: 's1',
      path: '/Config/CanIf',
      shortName: 'CanIf',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/CanIf',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-can',
      parentId: null,
      sourceId: 's1',
      path: '/Config/Can',
      shortName: 'Can',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Can',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-os',
      parentId: null,
      sourceId: 's1',
      path: '/Config/Os',
      shortName: 'Os',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Os',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-rte',
      parentId: null,
      sourceId: 's1',
      path: '/Config/Rte',
      shortName: 'Rte',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Rte',
      writable: true,
      reason: null,
    },
    // Can controllers
    {
      objectId: 'ctrl-can0',
      parentId: 'mod-can',
      sourceId: 's1',
      path: '/Config/Can/CanConfigSet/CAN0',
      shortName: 'CAN0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ctrl-can1',
      parentId: 'mod-can',
      sourceId: 's1',
      path: '/Config/Can/CanConfigSet/CAN1',
      shortName: 'CAN1',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
    // Global PDUs
    {
      objectId: 'gpdu-fd',
      parentId: null,
      sourceId: 's1',
      path: '/Config/EcuC/Pdu_ChassisFd',
      shortName: 'Pdu_ChassisFd',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'gpdu-body',
      parentId: null,
      sourceId: 's1',
      path: '/Config/EcuC/Pdu_BodyLight',
      shortName: 'Pdu_BodyLight',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    // CanIf PDUs
    {
      objectId: 'canif-fd',
      parentId: 'mod-canif',
      sourceId: 's1',
      path: '/Config/CanIf/CanIfInitCfg/VCU_ChassisStatus',
      shortName: 'VCU_ChassisStatus',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-body',
      parentId: 'mod-canif',
      sourceId: 's1',
      path: '/Config/CanIf/CanIfInitCfg/BCM_LightCtrl',
      shortName: 'BCM_LightCtrl',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
      writable: true,
      reason: null,
    },
    // Com IPdus
    {
      objectId: 'compdu-fd',
      parentId: 'mod-com',
      sourceId: 's1',
      path: '/Config/Com/ComConfig/VCU_ChassisStatus',
      shortName: 'VCU_ChassisStatus',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'compdu-body',
      parentId: 'mod-com',
      sourceId: 's1',
      path: '/Config/Com/ComConfig/BCM_LightCtrl',
      shortName: 'BCM_LightCtrl',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      writable: true,
      reason: null,
    },
    // Com Signals (FD frame has 16b at 0, leaving 62 empty bytes -> foldable!)
    {
      objectId: 'sig-spd',
      parentId: 'mod-com',
      sourceId: 's1',
      path: '/Config/Com/ComConfig/Sig_VehicleSpeed',
      shortName: 'Sig_VehicleSpeed',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      writable: true,
      reason: null,
    },
    // Body frame has overlapping signals: HeadlightMode (8..15) and TurnSignal (14..17)
    {
      objectId: 'sig-head',
      parentId: 'mod-com',
      sourceId: 's1',
      path: '/Config/Com/ComConfig/Sig_HeadlightMode',
      shortName: 'Sig_HeadlightMode',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      writable: true,
      reason: null,
    },
    {
      objectId: 'sig-turn',
      parentId: 'mod-com',
      sourceId: 's1',
      path: '/Config/Com/ComConfig/Sig_TurnSignal',
      shortName: 'Sig_TurnSignal',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      writable: true,
      reason: null,
    },
    // Diagnostics DID + Signal
    {
      objectId: 'did-1',
      parentId: 'mod-dcm',
      sourceId: 's1',
      path: '/Config/Dcm/DcmDsp/DID_BodyLight',
      shortName: 'DID_BodyLight',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
      writable: true,
      reason: null,
    },
    {
      objectId: 'didsig-1',
      parentId: 'did-1',
      sourceId: 's1',
      path: '/Config/Dcm/DcmDsp/DID_BodyLight/SigRef1',
      shortName: 'SigRef1',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dcmdata-1',
      parentId: 'mod-dcm',
      sourceId: 's1',
      path: '/Config/Dcm/DcmDsp/Data_Headlight',
      shortName: 'Data_Headlight',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
      writable: true,
      reason: null,
    },
    // SWC & Timing event
    {
      objectId: 'swc-body',
      parentId: null,
      sourceId: 's1',
      path: '/Application/BodyCtrlSwc',
      shortName: 'BodyCtrlSwc',
      kind: 'APPLICATION-SW-COMPONENT-TYPE',
      definitionId: 'APPLICATION-SW-COMPONENT-TYPE',
      writable: false,
      reason: null,
    },
    {
      objectId: 'ev-app',
      parentId: 'swc-body',
      sourceId: 's1',
      path: '/Application/BodyCtrlSwc/Behavior/Timing_10ms',
      shortName: 'Timing_10ms',
      kind: 'TIMING-EVENT',
      definitionId: 'TIMING-EVENT',
      writable: true,
      reason: null,
    },
  ];

  const fields = [
    // CanIf FD frame
    makeField(
      'f-fd-id',
      'canif-fd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
      'integer',
      '0x18FF50E5',
    ),
    makeField(
      'f-fd-type',
      'canif-fd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType',
      'enumeration',
      'EXTENDED_FD_CAN',
    ),
    makeField(
      'f-fd-dlc',
      'canif-fd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
      'integer',
      '64',
    ),
    makeField(
      'f-fd-ref',
      'canif-fd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/EcuC/Pdu_ChassisFd',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'gpdu-fd' },
        },
      },
    ),
    // CanIf Body frame
    makeField(
      'f-body-id',
      'canif-body',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
      'integer',
      '532',
    ),
    makeField(
      'f-body-type',
      'canif-body',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanIdType',
      'enumeration',
      'STANDARD_CAN',
    ),
    makeField(
      'f-body-dlc',
      'canif-body',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduDataLength',
      'integer',
      '8',
    ),
    makeField(
      'f-body-ref',
      'canif-body',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/EcuC/Pdu_BodyLight',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'gpdu-body' },
        },
      },
    ),
    // Com IPdu links
    makeField(
      'f-compdu-fd-pdu',
      'compdu-fd',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/EcuC/Pdu_ChassisFd',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'gpdu-fd' },
        },
      },
    ),
    makeField(
      'f-compdu-fd-sig',
      'compdu-fd',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/Com/ComConfig/Sig_VehicleSpeed',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'sig-spd' },
        },
      },
    ),
    makeField(
      'f-compdu-body-pdu',
      'compdu-body',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/EcuC/Pdu_BodyLight',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'gpdu-body' },
        },
      },
    ),
    makeField(
      'f-compdu-body-s1',
      'compdu-body',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/Com/ComConfig/Sig_HeadlightMode',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'sig-head' },
        },
      },
    ),
    makeField(
      'f-compdu-body-s2',
      'compdu-body',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/Com/ComConfig/Sig_TurnSignal',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'sig-turn' },
        },
      },
    ),
    // Signals
    makeField(
      'f-spd-sb',
      'sig-spd',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-spd-len',
      'sig-spd',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
    ),
    makeField(
      'f-spd-end',
      'sig-spd',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
      {
        enumeration: ['LITTLE_ENDIAN', 'BIG_ENDIAN'],
      },
    ),
    makeField(
      'f-spd-type',
      'sig-spd',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'UINT16',
      {
        enumeration: ['UINT8', 'UINT16', 'UINT32', 'SINT16'],
      },
    ),
    makeField(
      'f-head-sb',
      'sig-head',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '8',
    ),
    makeField(
      'f-head-len',
      'sig-head',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '8',
    ),
    makeField(
      'f-head-end',
      'sig-head',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
      {
        enumeration: ['LITTLE_ENDIAN', 'BIG_ENDIAN'],
      },
    ),
    makeField(
      'f-turn-sb',
      'sig-turn',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '14',
    ),
    makeField(
      'f-turn-len',
      'sig-turn',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '4',
    ),
    makeField(
      'f-turn-end',
      'sig-turn',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
      {
        enumeration: ['LITTLE_ENDIAN', 'BIG_ENDIAN'],
      },
    ),
    // DID fields
    makeField(
      'f-did-id',
      'did-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidIdentifier',
      'integer',
      '0x0102',
    ),
    makeField(
      'f-did-off',
      'didsig-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal/DcmDspDidByteOffset',
      'integer',
      '0',
    ),
    makeField(
      'f-did-ref',
      'didsig-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal/DcmDspDidDataRef',
      'reference',
      '',
      {
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Config/Dcm/DcmDsp/Data_Headlight',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'dcmdata-1' },
        },
      },
    ),
    makeField(
      'f-dcmdata-size',
      'dcmdata-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataSize',
      'integer',
      '16',
    ),
    // Linked application period field
    makeField('f-app-period', 'ev-app', 'TIMING-EVENT#PERIOD', 'float', '0.010', {
      linkedEdit: {
        kind: 'application-com-period',
        groupId: 'g1',
        operation: 'set-value',
        locations: [],
      },
    }),
  ];

  const integrationInspection = {
    profile: 'singlecore-ecu-v1',
    diagnostics: [],
    description: {
      sources: [],
      objects: [],
      communicationRuntime: {
        pduCollection: '/Config/EcuC',
        pduIdType: 'UINT16',
        pduLengthType: 'UINT16',
        can: {
          physicalChannel: '/Sys/CAN0',
          network: 'Chassis_FD',
          connector: 'C0',
          canIfController: 'CanIfCtrl0',
          controller: '/Config/Can/CanConfigSet/CAN0',
          controllerId: 0,
          canIfControllerId: 0,
          receiveHardware: 'Hrh0',
          receiveIdType: 'STANDARD',
          receiveHandle: 0,
          transmitHardware: 'Hth0',
          transmitIdType: 'STANDARD',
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
          dataBitrate: 5_000_000,
          brs: true,
          fdPadding: 0,
        },
        channels: [
          {
            physicalChannel: '/Sys/CAN0',
            network: 'Chassis_FD',
            connector: 'C0',
            canIfController: 'CanIfCtrl0',
            controller: '/Config/Can/CanConfigSet/CAN0',
            controllerId: 0,
            canIfControllerId: 0,
            receiveHardware: 'Hrh0',
            receiveIdType: 'EXTENDED_FD_CAN',
            receiveHandle: 0,
            transmitHardware: 'Hth0',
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
            dataBitrate: 5_000_000,
            brs: true,
            fdPadding: 0,
          },
          {
            physicalChannel: '/Sys/CAN1',
            network: 'Body_Classic',
            connector: 'C1',
            canIfController: 'CanIfCtrl1',
            controller: '/Config/Can/CanConfigSet/CAN1',
            controllerId: 1,
            canIfControllerId: 1,
            receiveHardware: 'Hrh1',
            receiveIdType: 'STANDARD_CAN',
            receiveHandle: 2,
            transmitHardware: 'Hth1',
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
        system: '/Sys',
        composition: '/Comp',
        ecu: '/Ecu',
        components: [
          {
            component: '/Application/BodyCtrlSwc',
            instance: '/Comp/BodyCtrlInst',
            ecu: '/Ecu',
            ecuMapping: '/Map',
            rteInstance: 'Rte_Inst',
            behavior: '/Application/BodyCtrlSwc/Behavior',
            header: 'Rte_BodyCtrlSwc.h',
            interfaces: {},
            diagnosticSessionPort: null,
            diagnosticModePorts: [],
            modePorts: [],
            dataPorts: [
              {
                path: '/Application/BodyCtrlSwc/R_VehicleSpeed',
                name: 'R_VehicleSpeed',
                element: 'Speed',
                elementName: 'Speed',
                applicationType: 'uint16',
                implementationType: 'uint16',
                cType: 'uint16',
                read: true,
                apiSymbol: 'Rte_Read_R_VehicleSpeed',
                runnable: '/Application/BodyCtrlSwc/Behavior/BodyCtrl_10ms',
                initialValue: 0,
                handleNeverReceived: false,
                aliveTimeoutMs: 100,
              },
            ],
            dataAccesses: [],
            operations: [],
            portArguments: {},
            runnables: [
              {
                path: '/Application/BodyCtrlSwc/Behavior/BodyCtrl_10ms',
                symbol: 'BodyCtrl_10ms',
                event: 'Timing_10ms',
                periodMs: 10,
                bswTarget: null,
              },
            ],
          },
        ],
        connections: [],
        networkEndpoints: [
          {
            endpoint: { instance: '/Comp/BodyCtrlInst', port: 'R_VehicleSpeed', member: 'Speed' },
            network: 'Chassis_FD',
            channel: '/Sys/CAN0',
            transport: { canIfPdu: '/Config/CanIf/CanIfInitCfg/VCU_ChassisStatus' },
          },
          {
            endpoint: { instance: '/Comp/BodyCtrlInst', port: 'P_HeadlightMode', member: 'Mode' },
            network: 'Body_Classic',
            channel: '/Sys/CAN1',
            transport: { canIfPdu: '/Config/CanIf/CanIfInitCfg/BCM_LightCtrl' },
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
          port: '/Application/BodyCtrlSwc/R_VehicleSpeed',
          systemSignal: '/Sys/Sig_VehicleSpeed',
          signal: '/Sys/ISig_VehicleSpeed',
          signalMapping: '/Sys/Map1',
          systemPdu: '/Sys/Pdu_ChassisFd',
          globalPdu: '/Config/EcuC/Pdu_ChassisFd',
          comSignal: '/Config/Com/ComConfig/Sig_VehicleSpeed',
          comPdu: '/Config/Com/ComConfig/VCU_ChassisStatus',
          frame: '/Sys/VCU_ChassisStatus',
          trigger: '/Sys/Trg1',
          canIfPdu: '/Config/CanIf/CanIfInitCfg/VCU_ChassisStatus',
          canId: 0x18ff50e5,
          extended: true,
          acceptsFd: true,
          fd: true,
          canIfHandle: 0,
          receive: true,
          dlc: 64,
          startBit: 0,
          bitLength: 16,
          bigEndian: false,
          nativeType: 'uint16',
          initialValue: 0,
          pduLength: 64,
          frameMapping: '',
          frameStartBit: 0,
          frameBigEndian: false,
          frameOffset: 0,
          unusedByte: 0,
          deadlineMs: 100,
          transmitPeriodMs: null,
        },
        {
          port: '/Application/BodyCtrlSwc/P_HeadlightMode',
          systemSignal: '/Sys/Sig_HeadlightMode',
          signal: '/Sys/ISig_HeadlightMode',
          signalMapping: '/Sys/Map2',
          systemPdu: '/Sys/Pdu_BodyLight',
          globalPdu: '/Config/EcuC/Pdu_BodyLight',
          comSignal: '/Config/Com/ComConfig/Sig_HeadlightMode',
          comPdu: '/Config/Com/ComConfig/BCM_LightCtrl',
          frame: '/Sys/BCM_LightCtrl',
          trigger: '/Sys/Trg2',
          canIfPdu: '/Config/CanIf/CanIfInitCfg/BCM_LightCtrl',
          canId: 0x214,
          extended: false,
          acceptsFd: false,
          fd: false,
          canIfHandle: 1,
          receive: false,
          dlc: 8,
          startBit: 8,
          bitLength: 8,
          bigEndian: false,
          nativeType: 'uint8',
          initialValue: 1,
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
      diagnosticTransport: {
        rxSdu: '/Config/CanTp/Rx',
        txSdu: '/Config/CanTp/Tx',
        rxNpdu: '/Config/CanIf/DiagRx',
        txNpdu: '/Config/CanIf/DiagTx',
        requestCanId: 0x720,
        requestExtended: false,
        requestAcceptsFd: false,
        responseCanId: 0x728,
        responseExtended: false,
        requestCanIfHandle: 10,
        responseCanIfHandle: 11,
        p2Ms: 50,
        p2StarMs: 5000,
        s3Ms: 5000,
        nArMs: 1000,
        nBrMs: 1000,
        nCrMs: 1000,
        nAsMs: 1000,
        nBsMs: 1000,
        nCsMs: 1000,
        bufferBytes: 64,
        receiveNsdu: 0,
        transmitNsdu: 0,
        receiveNpdu: 0,
        transmitNpdu: 0,
        dcmReceive: 0,
        dcmTransmit: 0,
        maxDidToRead: 1,
      },
      diagnostic: {
        data: '/Config/Dcm/DcmDsp/Data_Headlight',
        didObject: '/Config/Dcm/DcmDsp/DID_BodyLight',
        did: 0x0102,
        clientPort: '/Application/BodyCtrlSwc/DidPort',
        rxSdu: '/Config/CanTp/Rx',
        txSdu: '/Config/CanTp/Tx',
        rxNpdu: '/Config/CanIf/DiagRx',
        txNpdu: '/Config/CanIf/DiagTx',
        requestCanId: 0x720,
        requestExtended: false,
        requestAcceptsFd: false,
        responseCanId: 0x728,
        responseExtended: false,
        requestCanIfHandle: 10,
        responseCanIfHandle: 11,
        p2Ms: 50,
        p2StarMs: 5000,
        s3Ms: 5000,
        nArMs: 1000,
        nBrMs: 1000,
        nCrMs: 1000,
        nAsMs: 1000,
        nBsMs: 1000,
        nCsMs: 1000,
        bufferBytes: 64,
        sessions: [1, 3],
      },
      routes: [
        {
          path: '/Config/PduR/Gw_ChassisToBody',
          pdu: '/Config/EcuC/Pdu_ChassisFd',
          source: 'CanIf',
          destination: 'CanIf',
          sourceHandle: 0,
          destinationHandle: 1,
          receive: true,
          transport: false,
          gateway: {
            receive: {
              canIfPdu: '/Config/CanIf/CanIfInitCfg/VCU_ChassisStatus',
              channel: '/Sys/CAN0',
              canId: 0x120,
              acceptsFd: true,
              fdTrigger: true,
              handle: 0,
              length: 16,
            },
            transmit: {
              canIfPdu: '/Config/CanIf/CanIfInitCfg/GW_DriveCmd',
              channel: '/Sys/CAN1',
              canId: 0x120,
              acceptsFd: false,
              fdTrigger: false,
              handle: 1,
              length: 8,
            },
          },
        },
      ],
      schedule: {
        task: '/Config/Os/Task_Ecu',
        taskPriority: 1,
        counter: '/Config/Os/SystemCounter',
        counterMaximum: 65535,
        counterTicksPerBase: 1,
        counterMinimumCycle: 1,
        counterTickMs: 1,
        entities: [
          {
            mapping: 'm1',
            event: 'e1',
            entity: 'Com_MainFunctionRx',
            symbol: 'Com_MainFunctionRx',
            task: '/Config/Os/Task_Ecu',
            alarm: '/Config/Os/Alarm_Work',
            expiryPoint: null,
            scheduleTable: null,
            expiryOffset: null,
            tableStart: null,
            osEvent: 'Ev_Work',
            periodMs: 1,
            position: 0,
            application: false,
          },
          {
            mapping: 'm2',
            event: 'e2',
            entity: 'BodyCtrl_10ms',
            symbol: 'BodyCtrl_10ms',
            task: '/Config/Os/Task_Ecu',
            alarm: '/Config/Os/Alarm_App',
            expiryPoint: null,
            scheduleTable: null,
            expiryOffset: null,
            tableStart: null,
            osEvent: 'Ev_App',
            periodMs: 10,
            position: 1,
            application: true,
          },
        ],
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

  return withCommands({
    ...initialState(),
    workspace: {
      name: 'BodyCtrl_ECU',
      dirty: false,
      integrationCandidate: true,
      files: [],
      issues: [],
    },
    native: true,
    disabled: false,
    projection: {
      workspaceEpoch: 'ep-1',
      inputFingerprint: 'fp-1',
      definitionFingerprint: 'def-1',
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      projectPath: '/tmp/BodyCtrl_ECU/workbench-project.json',
      sources: [
        { sourceId: 's1', path: '/tmp/BodyCtrl_ECU/ecuc.arxml', readonly: false, sha256: '1' },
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
    },
    integrationInspection,
    actionReason: () => '',
    openDocument: vi.fn(),
    openProjectEntry: vi.fn(),
    previewExportDbc: vi.fn(),
    selectObject: vi.fn(),
    stageChange: vi.fn(),
    applyField: vi.fn(),
    discardChanges: vi.fn(),
    setActiveFieldId: vi.fn(),
    setInspectorTab: vi.fn(),
    setInspectorVisible: vi.fn(),
    setPlannedModuleHelp: vi.fn(),
    setCommFocus: vi.fn(),
    setDiagFocus: vi.fn(),
    ...overrides,
  });
}

test('bitLayout computes Intel and Motorola sawtooth bits, detects overlaps/overflows, finds free bit, and folds 64B tails', () => {
  // Intel: startBit 8, len 4 -> bits 8 (LSB), 9, 10, 11 (MSB)
  const intel = computeSignalBitIndices({ startBit: 8, bitLength: 4, endian: 'Intel' });
  expect(intel.map((c) => c.absBit)).toEqual([8, 9, 10, 11]);
  expect(intel[0].isLsb).toBe(true);
  expect(intel[3].isMsb).toBe(true);

  // Motorola sawtooth: startBit 39 (Byte 4 b7), len 10 -> 39..32 (Byte 4), then 47, 46 (Byte 5)
  const moto = computeSignalBitIndices({ startBit: 39, bitLength: 10, endian: 'Motorola' });
  expect(moto.map((c) => c.absBit)).toEqual([39, 38, 37, 36, 35, 34, 33, 32, 47, 46]);
  expect(moto[0].isMsb).toBe(true);
  expect(moto[9].isLsb).toBe(true);

  // Overlap & overflow detection
  const analysis = analyzeFrameBitLayout(8, [
    { id: 's1', name: 'Headlight', startBit: 8, bitLength: 8, endian: 'Intel' },
    { id: 's2', name: 'Turn', startBit: 14, bitLength: 4, endian: 'Intel' },
    { id: 's3', name: 'Overflow', startBit: 60, bitLength: 8, endian: 'Intel' },
  ]);
  expect(analysis.overlaps).toHaveLength(1);
  expect(analysis.overlaps[0].bits).toEqual([14, 15]);
  expect(analysis.overflows).toHaveLength(1);
  expect(analysis.overflows[0].outCount).toBe(4);

  // Next free startBit for s2 (len 4) after s1 (8..15) is 16
  expect(
    findNextFreeStartBit(
      8,
      [
        { id: 's1', name: 'Headlight', startBit: 8, bitLength: 8, endian: 'Intel' },
        { id: 's2', name: 'Turn', startBit: 14, bitLength: 4, endian: 'Intel' },
      ],
      's2',
    ),
  ).toBe(16);

  // Compact bit range formatting for conflict & local ruler readouts
  expect(formatBitRanges([14, 15])).toBe('14–15 (B1)');
  expect(formatBitRanges([14, 15, 16, 17])).toBe('14–17 (B1–B2)');
  expect(formatBitRanges([0, 3, 4])).toBe('0, 3–4 (B0)');
  expect(formatBitRanges([])).toBe('—');

  // 64B empty byte tracking
  const fdAnalysis = analyzeFrameBitLayout(64, [
    { id: 'spd', name: 'Speed', startBit: 0, bitLength: 16, endian: 'Intel' },
  ]);
  expect(fdAnalysis.emptyBytes.size).toBe(62);
  expect(fdAnalysis.emptyBytes.has(0)).toBe(false);
  expect(fdAnalysis.emptyBytes.has(1)).toBe(false);
  expect(fdAnalysis.emptyBytes.has(2)).toBe(true);
});

test('ArchitectureCanvas highlights hover paths (Dcm & Com), drills into views, and honestly explains planned M2 modules', () => {
  const c = makeRichController();
  const view = render(React.createElement(ArchitectureCanvas, { controller: c }));

  // Live project metrics (never static completion %)
  expect(view.getByTestId('architecture-canvas').textContent).toContain('2 CAN ch');
  expect(view.getByTestId('architecture-canvas').textContent).not.toMatch(/\d+%/);

  // Hovering Dcm highlights Dcm -> PduR -> CanTp -> CanIf -> Can
  const dcmCard = view.container.querySelector('[data-mod="Dcm"]');
  fireEvent.mouseEnter(dcmCard);
  expect(view.getByTestId('arch-canvas-wrap').className).toContain('has-hover');
  expect(dcmCard.className).toContain('path-origin');
  expect(view.container.querySelector('[data-mod="CanTp"]').className).toContain('path-active');
  expect(view.container.querySelector('[data-mod="PduR"]').className).toContain('path-active');
  expect(view.getByTestId('arch-flow-strip').textContent).toContain('CanTp');

  // Clicking Com navigates to communication view
  fireEvent.click(view.container.querySelector('[data-mod="Com"]'));
  expect(c.openDocument).toHaveBeenCalledWith({ kind: 'communication' });

  // Clicking CanNm navigates directly to CommunicationView NM sub-tab
  fireEvent.click(view.container.querySelector('[data-mod="CanNm"]'));
  expect(c.setCommFocus).toHaveBeenCalledWith({ subTab: 'nm' });
  expect(c.openDocument).toHaveBeenCalledWith({ kind: 'communication' });

  // Delivered LSduR, MemIf, Fls, CanTrcv & IoHwAb cards are not planned
  const lsdurCard = view.container.querySelector('[data-mod="LSduR"]');
  expect(lsdurCard.dataset.present).toBe('true');
  expect(lsdurCard.dataset.role).toBe('blue');
  expect(lsdurCard.className).not.toContain('planned');
  expect(lsdurCard.textContent).toContain('PduR / CanTp ↔ CanIf');
  fireEvent.mouseEnter(lsdurCard);
  expect(view.container.querySelector('[data-edge="PduR->LSduR"]')).toBeTruthy();
  expect(view.container.querySelector('[data-edge="LSduR->CanIf"]')).toBeTruthy();
  fireEvent.mouseLeave(lsdurCard);

  const canIfCard = view.container.querySelector('[data-mod="CanIf"]');
  fireEvent.mouseEnter(canIfCard);
  expect(view.container.querySelector('[data-edge="CanIf->Can"]')).toBeTruthy();
  expect(view.container.querySelector('[data-edge="CanIf->CanTrcv"]')).toBeNull();
  fireEvent.mouseLeave(canIfCard);

  // Delivered IoHwAb card opens System & Peripheral I/O Overview instead of planned help drawer
  const ioHwAbCard = view.container.querySelector('[data-mod="IoHwAb"]');
  expect(ioHwAbCard.className).not.toContain('planned');
  expect(ioHwAbCard.textContent).not.toContain('M4');
  fireEvent.click(ioHwAbCard);
  expect(c.openDocument).toHaveBeenCalledWith({ kind: 'system-io' });

  // Delivered MemIf card opens DiagnosticsView focused on NvM instead of planned help drawer
  const memIfCard = view.container.querySelector('[data-mod="MemIf"]');
  expect(memIfCard.className).not.toContain('planned');
  expect(memIfCard.textContent).not.toContain('M5');
  fireEvent.click(memIfCard);
  expect(c.setDiagFocus).toHaveBeenCalledWith({ tab: 'nvm' });
  expect(c.openDocument).toHaveBeenCalledWith({ kind: 'diagnostics' });

  const canTrcvCard = view.container.querySelector('[data-mod="CanTrcv"]');
  expect(canTrcvCard.className).not.toContain('planned');
  expect(canTrcvCard.textContent).not.toContain('M4');
  fireEvent.click(canTrcvCard);
  expect(c.openDocument).toHaveBeenCalledWith({ kind: 'communication' });

  // Clicking Dem opens DiagnosticsView focused on the Dem sub-tab
  fireEvent.click(view.container.querySelector('[data-mod="Dem"]'));
  expect(c.setDiagFocus).toHaveBeenCalledWith({ tab: 'dem' });
  expect(c.openDocument).toHaveBeenCalledWith({ kind: 'diagnostics' });
});

test('CommunicationView supports 64B precision bit ruler, collapsible frame table, overlap quick-fix, and shared ECUC staging', () => {
  const c = makeRichController();
  const view = render(React.createElement(CommunicationView, { controller: c }));

  // Starts on CAN0 (64B FD frame) with 8-column 64-byte overview + coupled b7..b0 local ruler
  expect(view.getByTestId('bit-byte-overview')).toBeTruthy();
  expect(view.container.querySelectorAll('[data-byte-index]')).toHaveLength(64);
  expect(view.container.querySelectorAll('[data-tick-bit]')).toHaveLength(512);
  expect(view.getByTestId('bit-local-ruler').getAttribute('data-selected-byte')).toBe('0');
  expect(view.container.querySelectorAll('[data-bit-index]')).toHaveLength(8);
  fireEvent.click(view.getByTestId('bit-overview-byte-1'));
  expect(view.getByTestId('bit-local-ruler').getAttribute('data-selected-byte')).toBe('1');
  expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B1');

  // Collapse frame list shows compact summary strip
  fireEvent.click(view.getByTestId('toggle-frame-list'));
  expect(view.getByTestId('collapsed-frame-strip').textContent).toContain('VCU_ChassisStatus');
  fireEvent.click(view.getByTestId('toggle-frame-list'));

  // Direct DBC export connects #727
  fireEvent.click(
    within(view.container.querySelector('.autra-page-header')).getByRole('button', {
      name: translate('editor.comm.exportChannelDbc'),
    }),
  );
  expect(c.previewExportDbc).toHaveBeenCalled();

  // Switch to CAN1 where Sig_HeadlightMode (8..15) and Sig_TurnSignal (14..17) overlap on B1 (14..15)
  fireEvent.click(
    within(view.container.querySelector('.comm-tab-list')).getByRole('tab', { name: /CAN1/ }),
  );
  expect(view.getByTestId('bitgrid-overlap-alert')).toBeTruthy();
  expect(view.getByTestId('bitgrid-overlap-range').textContent).toContain('14–15 (B1)');
  expect(view.getByTestId('bit-local-ruler').getAttribute('data-selected-byte')).toBe('1');
  expect(view.container.querySelectorAll('[data-bit-overlap="true"]')).toHaveLength(2);
  expect(view.getByTestId('bit-overview-byte-1').getAttribute('data-byte-conflict')).toBe('true');

  // Clicking one-click resolve names the exact target signal and stages ComBitPosition = 16
  fireEvent.click(
    within(view.getByTestId('bitgrid-overlap-alert')).getByRole('button', {
      name: /Move Sig_TurnSignal to Bit 16/,
    }),
  );
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-turn-sb',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
    }),
  );

  // Radix SelectField edits signal endianness with zero native <select>
  expect(view.container.querySelectorAll('select')).toHaveLength(0);
  const endianTrigger = view.container.querySelector('[data-field-id="f-head-end"]');
  chooseSelectOption(endianTrigger, 'Motorola (BE)');
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-head-end',
      value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'BIG_ENDIAN' } },
    }),
  );

  // Switch to Gateway tab
  fireEvent.click(
    within(view.container.querySelector('.comm-tab-list')).getByRole('tab', {
      name: new RegExp(translate('editor.comm.gatewayTab')),
    }),
  );
  expect(view.container.textContent).toContain('0x120 → 0x120');
});

test('DiagnosticsView renders DoCAN summary, stages DID edits into shared changes, and shows honest 9-service bar + 4 sub-tabs', () => {
  const c = makeRichController();
  const view = render(React.createElement(DiagnosticsView, { controller: c }));

  expect(view.getByTestId('diagnostics-view').textContent).toContain('0x720');
  expect(view.getByTestId('diagnostics-view').textContent).toContain('0x728');
  expect(view.queryByTestId('diag-m2-slot')).toBeNull();
  expect(view.getByTestId('diag-service-bar').textContent).not.toContain('M2-A');
  expect(view.getByTestId('diag-tab-did')).toBeTruthy();
  expect(view.getByTestId('diag-tab-security')).toBeTruthy();
  expect(view.getByTestId('diag-tab-dem')).toBeTruthy();
  expect(view.getByTestId('diag-tab-nvm')).toBeTruthy();

  const didInput = view.container.querySelector('[data-field-id="f-did-id"]');
  expect(didInput.value).toBe('0x0102');
  // Imported hex DID "0x0102" must be repairable to strict decimal "258" (Rust DcmDspDidIdentifier contract)
  fireEvent.change(didInput, { target: { value: '258' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-did-id',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '258' } },
    }),
  );
  c.stageChange.mockClear();
  fireEvent.change(didInput, { target: { value: '0x0103' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-did-id',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '259' } },
    }),
  );
  c.stageChange.mockClear();
  fireEvent.change(didInput, { target: { value: '0xF190' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-did-id',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '61840' } },
    }),
  );

  // Unconfigured Dem/NvM tabs render honest empty states with zero native selects
  fireEvent.click(view.getByTestId('diag-tab-dem'));
  expect(view.getByTestId('diag-dem-unconfigured')).toBeTruthy();
  fireEvent.click(view.getByTestId('diag-tab-nvm'));
  expect(view.getByTestId('diag-nvm-unconfigured')).toBeTruthy();
  expect(view.container.querySelectorAll('select')).toHaveLength(0);
});

test('CommunicationView displays uppercase hex CAN IDs by default, supports HEX/DEC toggle, and accepts hex or decimal input with zero fake dirty', () => {
  const c = makeRichController();
  const view = render(React.createElement(CommunicationView, { controller: c }));

  const radixGroup = view.getByTestId('can-id-radix-toggle');
  const hexBtn = within(radixGroup).getByRole('button', { name: 'HEX' });
  const decBtn = within(radixGroup).getByRole('button', { name: 'DEC' });
  expect(hexBtn.getAttribute('aria-pressed')).toBe('true');
  expect(decBtn.getAttribute('aria-pressed')).toBe('false');

  // CAN0 has 29-bit extended frame 0x18FF50E5 (decimal 419385573)
  const extInput = within(view.container.querySelector('.comm-frame-table-wrap')).getByRole(
    'textbox',
    { name: 'VCU_ChassisStatus CAN ID' },
  );
  expect(extInput.value).toBe('0x18FF50E5');
  expect(extInput.getAttribute('title')).toBe('DEC: 419385573');

  // Toggle to DEC without producing any dirty staged change
  fireEvent.click(decBtn);
  expect(decBtn.getAttribute('aria-pressed')).toBe('true');
  expect(extInput.value).toBe('419385573');
  expect(extInput.getAttribute('title')).toBe('HEX: 0x18FF50E5');
  expect(c.stageChange).not.toHaveBeenCalled();

  // Toggle back to HEX and switch to CAN1 where BCM_LightCtrl is stored as decimal "532" (0x214)
  fireEvent.click(hexBtn);
  fireEvent.click(
    within(view.container.querySelector('.comm-tab-list')).getByRole('tab', { name: /CAN1/ }),
  );
  const stdInput = within(view.container.querySelector('.comm-frame-table-wrap')).getByRole(
    'textbox',
    { name: 'BCM_LightCtrl CAN ID' },
  );
  expect(stdInput.value).toBe('0x214');
  expect(stdInput.getAttribute('title')).toBe('DEC: 532');

  // Focusing and blurring without editing produces zero dirty changes
  fireEvent.focus(stdInput);
  fireEvent.blur(stdInput);
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(stdInput.value).toBe('0x214');

  // Typing semantically equivalent hex or decimal ("0X0214", "532") produces ZERO fake dirty
  fireEvent.change(stdInput, { target: { value: '0X0214' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-body-id');
  expect(stdInput.value).toBe('0X0214');
  // Pressing Enter on an equivalent (unstaged) draft immediately normalizes display without applying
  fireEvent.keyDown(stdInput, { key: 'Enter' });
  expect(stdInput.value).toBe('0x214');
  expect(c.applyField).not.toHaveBeenCalled();
  expect(c.stageChange).not.toHaveBeenCalled();

  fireEvent.change(stdInput, { target: { value: '0X0214' } });
  expect(stdInput.value).toBe('0X0214');
  fireEvent.blur(stdInput);
  expect(stdInput.value).toBe('0x214');

  c.discardChanges.mockClear();
  fireEvent.change(stdInput, { target: { value: '532' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-body-id');
  fireEvent.blur(stdInput);
  expect(stdInput.value).toBe('0x214');

  // Entering a new hex CAN ID ("0x700") stages canonical decimal "1792" (preserving decimal ARXML contract)
  fireEvent.change(stdInput, { target: { value: '0x700' } });
  const staged = {
    op: 'set-value',
    changeId: 'f-body-id',
    field: { kind: 'existing', fieldId: 'f-body-id' },
    expected: { state: 'explicit', value: { kind: 'integer', lexeme: '532' } },
    value: { state: 'explicit', value: { kind: 'integer', lexeme: '1792' } },
  };
  expect(c.stageChange).toHaveBeenCalledWith(staged);

  // Rerender with staged "1792": after blur it formats as "0x700" in HEX and "1792" in DEC
  view.rerender(
    React.createElement(CommunicationView, {
      controller: { ...c, changes: [staged] },
    }),
  );
  fireEvent.blur(stdInput);
  expect(stdInput.value).toBe('0x700');
  fireEvent.click(decBtn);
  expect(stdInput.value).toBe('1792');

  // Entering decimal "291" while in HEX mode preserves typed text until blur, then formats as "0x123"
  fireEvent.click(hexBtn);
  c.stageChange.mockClear();
  fireEvent.change(stdInput, { target: { value: '291' } });
  const staged291 = {
    op: 'set-value',
    changeId: 'f-body-id',
    field: { kind: 'existing', fieldId: 'f-body-id' },
    expected: { state: 'explicit', value: { kind: 'integer', lexeme: '532' } },
    value: { state: 'explicit', value: { kind: 'integer', lexeme: '291' } },
  };
  expect(c.stageChange).toHaveBeenCalledWith(staged291);
  view.rerender(
    React.createElement(CommunicationView, {
      controller: { ...c, changes: [staged291] },
    }),
  );
  expect(stdInput.value).toBe('291');
  fireEvent.blur(stdInput);
  expect(stdInput.value).toBe('0x123');
});

test('DiagnosticsView shows uppercase hex for decimal-stored UDS CAN IDs and DIDs without duplicate gray hints and preserves zero fake dirty', () => {
  const base = makeRichController();
  const diagObjects = [
    ...base.projection.objects,
    {
      objectId: 'canif-diag-rx',
      parentId: 'mod-canif',
      sourceId: 's1',
      path: '/Config/CanIf/DiagRx',
      shortName: 'DiagRx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-diag-tx',
      parentId: 'mod-canif',
      sourceId: 's1',
      path: '/Config/CanIf/DiagTx',
      shortName: 'DiagTx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
      writable: true,
      reason: null,
    },
  ];
  const diagFields = [
    ...base.projection.fields.map((field) =>
      field.fieldId === 'f-did-id'
        ? { ...field, current: { state: 'explicit', value: { kind: 'integer', lexeme: '61840' } } }
        : field,
    ),
    makeField(
      'f-diag-rx-ul',
      'canif-diag-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduUserRxIndicationUL',
      'enumeration',
      'CAN_TP',
    ),
    makeField(
      'f-diag-rx-id',
      'canif-diag-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
      'integer',
      '1792',
    ),
    makeField(
      'f-diag-tx-ul',
      'canif-diag-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduUserTxConfirmationUL',
      'enumeration',
      'CAN_TP',
    ),
    makeField(
      'f-diag-tx-id',
      'canif-diag-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
      'integer',
      '1800',
    ),
  ];
  const c = {
    ...base,
    projection: {
      ...base.projection,
      objects: diagObjects,
      fields: diagFields,
    },
  };

  const view = render(React.createElement(DiagnosticsView, { controller: c }));
  const reqInput = view.container.querySelector('[data-field-id="f-diag-rx-id"]');
  const respInput = view.container.querySelector('[data-field-id="f-diag-tx-id"]');
  const didInput = view.container.querySelector('[data-field-id="f-did-id"]');

  // Decimal ARXML values 1792 / 1800 / 61840 render directly as uppercase 0x700 / 0x708 / 0xF190
  expect(reqInput.value).toBe('0x700');
  expect(reqInput.getAttribute('title')).toBe('DEC: 1792');
  expect(respInput.value).toBe('0x708');
  expect(respInput.getAttribute('title')).toBe('DEC: 1800');
  expect(didInput.value).toBe('0xF190');
  expect(didInput.getAttribute('title')).toBe('DEC: 61840');

  // No duplicate gray .kv-hint beside hex identifier inputs
  expect(reqInput.parentElement.querySelector('.kv-hint')).toBeNull();
  expect(respInput.parentElement.querySelector('.kv-hint')).toBeNull();
  expect(didInput.parentElement.querySelector('.kv-hint')).toBeNull();

  // Semantically equivalent inputs ("1792", "0X700", "61840", "0xf190") cause ZERO fake dirty
  // and pressing Enter immediately normalizes display without calling applyField
  fireEvent.change(reqInput, { target: { value: '1792' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-diag-rx-id');
  expect(reqInput.value).toBe('1792');
  fireEvent.keyDown(reqInput, { key: 'Enter' });
  expect(reqInput.value).toBe('0x700');
  expect(c.applyField).not.toHaveBeenCalled();

  fireEvent.change(didInput, { target: { value: '0xf190' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-did-id');
  expect(didInput.value).toBe('0xf190');
  fireEvent.keyDown(didInput, { key: 'Enter' });
  expect(didInput.value).toBe('0xF190');
  expect(c.applyField).not.toHaveBeenCalled();

  // Editing DID with hex "0x1234" stages decimal "4660" (matching Rust DcmDspDidIdentifier contract) and formats back to "0x1234" on blur
  fireEvent.change(didInput, { target: { value: '0x1234' } });
  const stagedDid = {
    op: 'set-value',
    changeId: 'f-did-id',
    field: { kind: 'existing', fieldId: 'f-did-id' },
    expected: { state: 'explicit', value: { kind: 'integer', lexeme: '61840' } },
    value: { state: 'explicit', value: { kind: 'integer', lexeme: '4660' } },
  };
  expect(c.stageChange).toHaveBeenCalledWith(stagedDid);
  view.rerender(
    React.createElement(DiagnosticsView, {
      controller: { ...c, changes: [stagedDid] },
    }),
  );
  fireEvent.blur(didInput);
  expect(didInput.value).toBe('0x1234');
});

test('SchedulingView renders SC1 boundary without internal issue numbers, stages application period, keeps priority read-only, and jumps from SWC port to CommView', () => {
  const c = makeRichController();
  const view = render(React.createElement(SchedulingView, { controller: c }));

  const noticeText = view.getByTestId('sched-boundary-notice').textContent;
  expect(noticeText).toContain('Os');
  expect(noticeText).not.toMatch(/Issue\s*#\d+|#\d+/i);
  const periodInput = view.container.querySelector('[data-field-id="f-app-period"]');
  expect(periodInput).not.toBeNull();
  fireEvent.change(periodInput, { target: { value: '20' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-app-period',
      value: { state: 'explicit', value: { kind: 'float', lexeme: '0.020' } },
    }),
  );

  // Switch to Port Assembly sub-tab (which hosts SWC Port & RTE mapping details)
  fireEvent.click(view.getByTestId('sched-tab-assembly'));

  // Clicking locate on SWC port jumps to communication view with channel/frame/signal focused
  const portRow = view.container.querySelector(
    '[data-port-row="/Comp/BodyCtrlInst:R_VehicleSpeed"]',
  );
  fireEvent.click(within(portRow).getByRole('button'));
  expect(c.setCommFocus).toHaveBeenCalledWith(
    expect.objectContaining({
      channel: 'CAN0',
      frameId: 'canif-fd',
      signalId: 'sig-spd',
    }),
  );
  expect(c.openDocument).toHaveBeenCalledWith({ kind: 'communication' });
});
