/**
 * UI State Fixtures for Views 1-4:
 *   1. source-entry (empty, stress, error)
 *   2. architecture (normal-focused, stress-38, error)
 *   3. communication (empty, stress-can-fd, lin-schedule, gateway)
 *   4. scheduling (empty, stress-multi-swc, stress-ports, error)
 */
import {
  verifyArchitectureCardGeometry,
  verifyArchitecturePaths,
  verifyArchitectureFocus,
} from '../../ui-review/architecture.mjs';
import { verifyMatrix } from '../../ui-review/comm-matrix.mjs';
import { verifyFocusedTopologyGeometry } from '../../ui-review/topology-geometry.mjs';
import {
  makeCapabilities,
  makeField,
  makeIntegrationInspection,
  makeModuleObject,
  makeObject,
  makeProjection,
  makeRefField,
  makeSavePreview,
  makeTreeOpenLocalStorage,
  makeWorkspace,
} from './helpers.mjs';

export const ALL_38_MODULES = [
  'Os',
  'EcuM',
  'BswM',
  'Det',
  'Dem',
  'FiM',
  'Xcp',
  'WdgM',
  'WdgIf',
  'NvM',
  'MemIf',
  'Fee',
  'MemAcc',
  'Crc',
  'E2E',
  'Com',
  'Dcm',
  'PduR',
  'LSduR',
  'ComM',
  'Nm',
  'CanSM',
  'CanNm',
  'CanTp',
  'CanIf',
  'CanTrcv',
  'LinSM',
  'LinIf',
  'LinTrcv',
  'IoHwAb',
  'Wdg',
  'Gpt',
  'Fls',
  'Can',
  'Lin',
  'Dio',
  'Adc',
  'Pwm',
];

const COMP_PATH = '/Application/VehicleChassisPowertrainComposition';
const TYPE_SENSOR = '/Application/SwComponentTypes/SensorFrontLeftWheelSpeedProcessingType';
const TYPE_CTRL = '/Application/SwComponentTypes/PowertrainTorqueCoordinatorPrimaryType';
const TYPE_DIAG = '/Application/SwComponentTypes/DiagnosticsHealthSupervisorType';
const INST_A = `${COMP_PATH}/SensorFrontLeftWheelSpeed_Instance_A`;
const INST_B = `${COMP_PATH}/SensorFrontLeftWheelSpeed_Instance_B`;
const INST_CTRL = `${COMP_PATH}/PowertrainTorqueCoordinator_PrimaryCtrl_Instance_A`;
const INST_DIAG = `${COMP_PATH}/DiagnosticsHealthSupervisor_Instance_A`;
const IF_SPEED = '/Interfaces/SenderReceiver/VehicleWheelSpeedTelemetryInterface';
const IF_TORQUE = '/Interfaces/SenderReceiver/PowertrainTorqueCommandInterface';
const IF_HEALTH = '/Interfaces/ClientServer/DiagnosticsFaultReportInterface';
const TASK_MAIN = '/Configuration/Os/Task_AppControl_10ms';
const TASK_COM = '/Configuration/Os/Task_ComStack_5ms';
const EV_RX = `${TYPE_SENSOR}/IB/Ev_WheelSpeedDataReceived`;
const EV_TIMING = `${TYPE_CTRL}/IB/Ev_TorqueSupervisor_10ms`;
const EV_UNBOUND = `${TYPE_DIAG}/IB/Ev_DiagHealthMonitor_20ms`;
const RUNNABLE_FILTER = `${TYPE_SENSOR}/IB/FilterWheelSpeedRunnable`;
const RUNNABLE_TORQUE = `${TYPE_CTRL}/IB/ComputeTorqueTargetRunnable`;
const RUNNABLE_DIAG = `${TYPE_DIAG}/IB/CheckFaultDebouncingRunnable`;

export const SCHED_MULTI_SWC_CONSTANTS = {
  COMP_PATH,
  INST_A,
  INST_B,
  INST_CTRL,
  TASK_MAIN,
  EV_RX,
  EV_UNBOUND,
  RUNNABLE_FILTER,
  DISORDERED_BSW_SLOTS: [1, 9, 10, 11, 12, 2, 3, 7, 8, 0],
};

/**
 * Builds a realistic 64B CAN FD + signal groups + overlapping-bit communication projection.
 * Also reused by Script A (Day-0 demo ECU -> overlapping bit fix -> Ctrl+Shift+S save).
 */
export function buildCanFdStressScenario({
  withOverlap = true,
  withLongChineseComments = true,
} = {}) {
  const objects = [
    makeModuleObject('Os'),
    makeModuleObject('EcuM'),
    makeModuleObject('Com'),
    makeModuleObject('PduR'),
    makeModuleObject('CanIf'),
    makeModuleObject('Can'),
    makeModuleObject('EcuC'),
    makeObject(
      'ctrl-0',
      'mod-can',
      '/Configuration/Can/Config/PowertrainFdChannel',
      'PowertrainFdChannel',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObject(
      'ctrl-1',
      'mod-can',
      '/Configuration/Can/Config/BodyComfortChannel',
      'BodyComfortChannel',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObject(
      'gpdu-fd-rx',
      'mod-ecuc',
      '/Configuration/EcuC/Config/Pdus/ChassisTelemetryFdRxPdu',
      'ChassisTelemetryFdRxPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
    ),
    makeObject(
      'gpdu-fd-tx',
      'mod-ecuc',
      '/Configuration/EcuC/Config/Pdus/PowertrainCommandFdTxPdu',
      'PowertrainCommandFdTxPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
    ),
    makeObject(
      'gpdu-body-rx',
      'mod-ecuc',
      '/Configuration/EcuC/Config/Pdus/BodyStatusClassicRxPdu',
      'BodyStatusClassicRxPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
    ),
    makeObject(
      'canif-fd-rx',
      'mod-canif',
      '/Configuration/CanIf/Config/ChassisTelemetryFdRx',
      'ChassisTelemetryFdRx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    makeObject(
      'canif-fd-tx',
      'mod-canif',
      '/Configuration/CanIf/Config/PowertrainCommandFdTx',
      'PowertrainCommandFdTx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    ),
    makeObject(
      'canif-body-rx',
      'mod-canif',
      '/Configuration/CanIf/Config/BodyStatusClassicRx',
      'BodyStatusClassicRx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    makeObject(
      'compdu-fd-rx',
      'mod-com',
      '/Configuration/Com/Config/ChassisTelemetryFdRx',
      'ChassisTelemetryFdRx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    makeObject(
      'compdu-fd-tx',
      'mod-com',
      '/Configuration/Com/Config/PowertrainCommandFdTx',
      'PowertrainCommandFdTx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    makeObject(
      'compdu-body-rx',
      'mod-com',
      '/Configuration/Com/Config/BodyStatusClassicRx',
      'BodyStatusClassicRx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    // Signal Group inside Com
    makeObject(
      'siggrp-wheel',
      'mod-com',
      '/Configuration/Com/Config/SG_WheelSpeedQuadGroup',
      'SG_WheelSpeedQuadGroup',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup',
    ),
    // Signals in 64B CAN FD frame
    makeObject(
      'sig-speed',
      'mod-com',
      '/Configuration/Com/Config/VehicleWheelSpeedFL',
      'VehicleWheelSpeedFL',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObject(
      'sig-overlap',
      'mod-com',
      '/Configuration/Com/Config/YawRateOverlapSensor',
      'YawRateOverlapSensor',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObject(
      'sig-brake',
      'mod-com',
      '/Configuration/Com/Config/BrakeMasterPressureBar',
      'BrakeMasterPressureBar',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObject(
      'sig-vin-bytes',
      'mod-com',
      '/Configuration/Com/Config/E2EProtectionPayloadBlock',
      'E2EProtectionPayloadBlock',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObject(
      'sig-cmd-torque',
      'mod-com',
      '/Configuration/Com/Config/MotorTorqueTargetNm',
      'MotorTorqueTargetNm',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    makeObject(
      'sig-door-state',
      'mod-com',
      '/Configuration/Com/Config/BodyDoorLockStatusFlags',
      'BodyDoorLockStatusFlags',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
  ];

  const overlapStartBit = withOverlap ? '8' : '24';

  const fields = [
    // Controller bitrates
    makeField(
      'f-c0-br',
      'ctrl-0',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
      'integer',
      '500',
    ),
    makeField(
      'f-c0-fd',
      'ctrl-0',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerFdBaudRate',
      'integer',
      '2000',
    ),
    makeField(
      'f-c1-br',
      'ctrl-1',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
      'integer',
      '500',
    ),

    // CanIf FD RX 64B
    makeField(
      'f-fdrx-id',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
      'integer',
      '256',
    ),
    makeField(
      'f-fdrx-type',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_FD_CAN',
    ),
    makeField(
      'f-fdrx-dlc',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
      'integer',
      '64',
    ),
    makeRefField(
      'f-fdrx-pdu',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      'gpdu-fd-rx',
      '/Configuration/EcuC/Config/Pdus/ChassisTelemetryFdRxPdu',
    ),
    makeRefField(
      'f-fdrx-ctrl',
      'canif-fd-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
      'ctrl-0',
      '/Configuration/Can/Config/PowertrainFdChannel',
    ),

    // CanIf FD TX 64B
    makeField(
      'f-fdtx-id',
      'canif-fd-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
      'integer',
      '272',
    ),
    makeField(
      'f-fdtx-type',
      'canif-fd-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanIdType',
      'enumeration',
      'STANDARD_FD_CAN',
    ),
    makeField(
      'f-fdtx-dlc',
      'canif-fd-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduDataLength',
      'integer',
      '64',
    ),
    makeRefField(
      'f-fdtx-pdu',
      'canif-fd-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
      'gpdu-fd-tx',
      '/Configuration/EcuC/Config/Pdus/PowertrainCommandFdTxPdu',
    ),
    makeRefField(
      'f-fdtx-ctrl',
      'canif-fd-tx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduBufferRef',
      'ctrl-0',
      '/Configuration/Can/Config/PowertrainFdChannel',
    ),

    // CanIf Classic RX 8B
    makeField(
      'f-clrx-id',
      'canif-body-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
      'integer',
      '512',
    ),
    makeField(
      'f-clrx-type',
      'canif-body-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_CAN',
    ),
    makeField(
      'f-clrx-dlc',
      'canif-body-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
      'integer',
      '8',
    ),
    makeRefField(
      'f-clrx-pdu',
      'canif-body-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      'gpdu-body-rx',
      '/Configuration/EcuC/Config/Pdus/BodyStatusClassicRxPdu',
    ),
    makeRefField(
      'f-clrx-ctrl',
      'canif-body-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
      'ctrl-1',
      '/Configuration/Can/Config/BodyComfortChannel',
    ),

    // Com IPdu directions & refs
    makeField(
      'f-compdu-fdrx-dir',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection',
      'enumeration',
      'RECEIVE',
    ),
    makeRefField(
      'f-compdu-fdrx-ref',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      'gpdu-fd-rx',
      '/Configuration/EcuC/Config/Pdus/ChassisTelemetryFdRxPdu',
    ),
    makeField(
      'f-compdu-fdtx-dir',
      'compdu-fd-tx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection',
      'enumeration',
      'SEND',
    ),
    makeRefField(
      'f-compdu-fdtx-ref',
      'compdu-fd-tx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      'gpdu-fd-tx',
      '/Configuration/EcuC/Config/Pdus/PowertrainCommandFdTxPdu',
    ),
    makeField(
      'f-compdu-body-dir',
      'compdu-body-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection',
      'enumeration',
      'RECEIVE',
    ),
    makeRefField(
      'f-compdu-body-ref',
      'compdu-body-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      'gpdu-body-rx',
      '/Configuration/EcuC/Config/Pdus/BodyStatusClassicRxPdu',
    ),

    // Signal group link
    makeRefField(
      'f-compdu-fdrx-sgrp',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalGroupRef',
      'siggrp-wheel',
      '/Configuration/Com/Config/SG_WheelSpeedQuadGroup',
    ),
    makeRefField(
      'f-sgrp-sig1',
      'siggrp-wheel',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal',
      'sig-speed',
      '/Configuration/Com/Config/VehicleWheelSpeedFL',
    ),
    makeRefField(
      'f-sgrp-sig2',
      'siggrp-wheel',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal',
      'sig-overlap',
      '/Configuration/Com/Config/YawRateOverlapSensor',
    ),

    // ComIPdu -> ComSignal refs
    makeRefField(
      'f-compdu-fdrx-s1',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'sig-speed',
      '/Configuration/Com/Config/VehicleWheelSpeedFL',
    ),
    makeRefField(
      'f-compdu-fdrx-s2',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'sig-overlap',
      '/Configuration/Com/Config/YawRateOverlapSensor',
    ),
    makeRefField(
      'f-compdu-fdrx-s3',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'sig-brake',
      '/Configuration/Com/Config/BrakeMasterPressureBar',
    ),
    makeRefField(
      'f-compdu-fdrx-s4',
      'compdu-fd-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'sig-vin-bytes',
      '/Configuration/Com/Config/E2EProtectionPayloadBlock',
    ),
    makeRefField(
      'f-compdu-fdtx-s1',
      'compdu-fd-tx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'sig-cmd-torque',
      '/Configuration/Com/Config/MotorTorqueTargetNm',
    ),
    makeRefField(
      'f-compdu-body-s1',
      'compdu-body-rx',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      'sig-door-state',
      '/Configuration/Com/Config/BodyDoorLockStatusFlags',
    ),

    // Signal 1: VehicleWheelSpeedFL (bits 0..15)
    makeField(
      'f-sig-speed-pos',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-sig-speed-len',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
    ),
    makeField(
      'f-sig-speed-end',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
    ),
    makeField(
      'f-sig-speed-typ',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'UINT16',
    ),
    makeField(
      'f-sig-speed-to',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTimeout',
      'float',
      '0.15',
    ),
    makeField(
      'f-sig-speed-fto',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComFirstTimeout',
      'float',
      '0.30',
    ),

    // Signal 2: YawRateOverlapSensor (bits 8..23 overlaps bits 8..15 when withOverlap=true!)
    makeField(
      'f-sig-overlap-pos',
      'sig-overlap',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      overlapStartBit,
    ),
    makeField(
      'f-sig-overlap-len',
      'sig-overlap',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
    ),
    makeField(
      'f-sig-overlap-end',
      'sig-overlap',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
    ),
    makeField(
      'f-sig-overlap-typ',
      'sig-overlap',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'SINT16',
    ),
    makeField(
      'f-sig-overlap-to',
      'sig-overlap',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTimeout',
      'float',
      '0.1',
    ),

    // Signal 3: BrakeMasterPressureBar (bits 48..63)
    makeField(
      'f-sig-brake-pos',
      'sig-brake',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '48',
    ),
    makeField(
      'f-sig-brake-len',
      'sig-brake',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
    ),
    makeField(
      'f-sig-brake-end',
      'sig-brake',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
    ),
    makeField(
      'f-sig-brake-typ',
      'sig-brake',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'UINT16',
    ),

    // Signal 4: 16-byte UINT8_N payload block in high CAN FD bytes (bit 256 = byte 32..47)
    makeField(
      'f-sig-vin-pos',
      'sig-vin-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '256',
    ),
    makeField(
      'f-sig-vin-len',
      'sig-vin-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalLength',
      'integer',
      '16',
    ),
    makeField(
      'f-sig-vin-end',
      'sig-vin-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'OPAQUE',
    ),
    makeField(
      'f-sig-vin-typ',
      'sig-vin-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'UINT8_N',
    ),

    // TX signal
    makeField(
      'f-sig-tx-pos',
      'sig-cmd-torque',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-sig-tx-len',
      'sig-cmd-torque',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
    ),
    makeField(
      'f-sig-tx-end',
      'sig-cmd-torque',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
    ),
    makeField(
      'f-sig-tx-typ',
      'sig-cmd-torque',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'SINT16',
    ),

    // Body Classic RX signal
    makeField(
      'f-sig-door-pos',
      'sig-door-state',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-sig-door-len',
      'sig-door-state',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '8',
    ),
    makeField(
      'f-sig-door-end',
      'sig-door-state',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
    ),
    makeField(
      'f-sig-door-typ',
      'sig-door-state',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'UINT8',
    ),
  ];

  const references = [
    { fromObjectId: 'canif-fd-rx', toObjectId: 'gpdu-fd-rx', definitionId: 'CanIfRxPduRef' },
    { fromObjectId: 'canif-fd-rx', toObjectId: 'ctrl-0', definitionId: 'CanIfRxPduHrhIdRef' },
    { fromObjectId: 'canif-fd-tx', toObjectId: 'gpdu-fd-tx', definitionId: 'CanIfTxPduRef' },
    { fromObjectId: 'canif-fd-tx', toObjectId: 'ctrl-0', definitionId: 'CanIfTxPduBufferRef' },
    { fromObjectId: 'canif-body-rx', toObjectId: 'gpdu-body-rx', definitionId: 'CanIfRxPduRef' },
    { fromObjectId: 'canif-body-rx', toObjectId: 'ctrl-1', definitionId: 'CanIfRxPduHrhIdRef' },
    { fromObjectId: 'compdu-fd-rx', toObjectId: 'gpdu-fd-rx', definitionId: 'ComPduIdRef' },
    { fromObjectId: 'compdu-fd-tx', toObjectId: 'gpdu-fd-tx', definitionId: 'ComPduIdRef' },
    { fromObjectId: 'compdu-body-rx', toObjectId: 'gpdu-body-rx', definitionId: 'ComPduIdRef' },
    {
      fromObjectId: 'compdu-fd-rx',
      toObjectId: 'siggrp-wheel',
      definitionId: 'ComIPduSignalGroupRef',
    },
    { fromObjectId: 'siggrp-wheel', toObjectId: 'sig-speed', definitionId: 'ComGroupSignal' },
    { fromObjectId: 'siggrp-wheel', toObjectId: 'sig-overlap', definitionId: 'ComGroupSignal' },
    { fromObjectId: 'compdu-fd-rx', toObjectId: 'sig-speed', definitionId: 'ComIPduSignalRef' },
    { fromObjectId: 'compdu-fd-rx', toObjectId: 'sig-overlap', definitionId: 'ComIPduSignalRef' },
    { fromObjectId: 'compdu-fd-rx', toObjectId: 'sig-brake', definitionId: 'ComIPduSignalRef' },
    { fromObjectId: 'compdu-fd-rx', toObjectId: 'sig-vin-bytes', definitionId: 'ComIPduSignalRef' },
    {
      fromObjectId: 'compdu-fd-tx',
      toObjectId: 'sig-cmd-torque',
      definitionId: 'ComIPduSignalRef',
    },
    {
      fromObjectId: 'compdu-body-rx',
      toObjectId: 'sig-door-state',
      definitionId: 'ComIPduSignalRef',
    },
  ];

  const diagnostics = withOverlap
    ? [
        {
          scope: 'definition',
          ruleId: 'R-COM-BIT-OVERLAP',
          code: 'COM_SIGNAL_BIT_OVERLAP',
          severity: 'error',
          message:
            'ComSignal YawRateOverlapSensor (bits 8..23) overlaps VehicleWheelSpeedFL (bits 0..15) in ChassisTelemetryFdRx',
          remedy:
            'Adjust ComBitPosition of YawRateOverlapSensor to a non-overlapping start bit (>= 16).',
          file: 'ecuc.arxml',
          path: '/Configuration/Com/Config/YawRateOverlapSensor',
          objectId: 'sig-overlap',
          fieldId: 'f-sig-overlap-pos',
          sourceId: 'src-ecuc',
          witness: null,
        },
      ]
    : [];

  const extractXml = withLongChineseComments
    ? `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR>
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <I-SIGNAL>
          <SHORT-NAME>VehicleWheelSpeedFL</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="signalName">VehicleWheelSpeedFL</SD>
                <SD GID="factor">0.0625</SD>
                <SD GID="offset">0</SD>
                <SD GID="min">0</SD>
                <SD GID="max">320</SD>
                <SD GID="unit">km/h（前左轮速高精度采样信号，含超长中文注释用于验证表格省略号与防溢出契约）</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>
        <I-SIGNAL>
          <SHORT-NAME>YawRateOverlapSensor</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="signalName">YawRateOverlapSensor</SD>
                <SD GID="factor">0.01</SD>
                <SD GID="offset">-180</SD>
                <SD GID="min">-180</SD>
                <SD GID="max">180</SD>
                <SD GID="unit">deg/s（横摆角速度传感器原始采样与位域冲突校验）</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`
    : '<AUTOSAR/>';

  const projection = makeProjection({
    objects,
    fields,
    references,
    diagnostics,
    validation: [
      { scope: 'schema', status: 'passed', coverage: [], diagnostics: [] },
      { scope: 'definition', status: withOverlap ? 'failed' : 'passed', coverage: [], diagnostics },
      { scope: 'target-generation', status: 'passed', coverage: [], diagnostics: [] },
    ],
  });

  const workspace = makeWorkspace({
    name: 'PowertrainCanFdEcu',
    issues: [],
  });

  return {
    workspace,
    projection,
    sourcesById: { 'src-extract': extractXml },
    savePreview: makeSavePreview(),
    integrationInspection: makeIntegrationInspection(),
    buildSavePreview(state) {
      const f = state.projection?.fields?.find((item) => item.fieldId === 'f-sig-overlap-pos');
      const currentLexeme = String(f?.current?.value?.lexeme ?? 8);
      return makeSavePreview({
        bitPositionBefore: 8,
        bitPositionAfter: currentLexeme,
      });
    },
    onProjectionMutated(state) {
      const f = state.projection?.fields?.find((item) => item.fieldId === 'f-sig-overlap-pos');
      const pos = Number(f?.current?.value?.lexeme ?? 8);
      if (pos >= 16) {
        state.projection.diagnostics = [];
        state.projection.validation = state.projection.validation.map((v) => ({
          ...v,
          status: 'passed',
          diagnostics: [],
        }));
        if (state.workspace) state.workspace.issues = [];
      }
      state.savePreview = makeSavePreview({
        bitPositionBefore: 8,
        bitPositionAfter: String(f?.current?.value?.lexeme ?? 8),
      });
    },
  };
}

/**
 * Builds the LIN schedule projection for CommunicationView -> lin-schedule.
 */
export function buildLinProjection() {
  const makeChannel = (index, name) => {
    const path = '/Configuration/LinIf/LinIfGlobalConfig/' + name;
    return {
      channelKey: name,
      shortName: name,
      linIfChannelPath: path,
      linChannelPath: '/Configuration/Lin/LinGlobalConfig/LinChannel_' + index,
      linTrcvChannelPath: '/Configuration/LinTrcv/LinTrcvConfigSet/LinTrcvChannel_' + index,
      commChannelPath: '/Configuration/ComM/ComMConfigSet/ComMChannel_Lin' + index,
      linSmChannelPath: '/Configuration/LinSM/LinSMConfigSet/LinSMChannel_' + index,
      linChannelId: index,
      commChannelId: index + 1,
      baudrate: 19200,
      mainFunctionPeriodMs: 10,
      role: 'MASTER',
      wakeupSupport: true,
      editable: true,
      readonlyReason: null,
      frames: [
        {
          path: path + '/Frame_SeatHeatCmd',
          shortName: 'Frame_SeatHeatCmd',
          frameId: 0x10,
          pid: 0x50,
          frameType: 'UNCONDITIONAL',
          isDiagnostic: false,
          direction: 'TX',
          length: 4,
          checksumModel: 'ENHANCED',
          pduRef: '/Configuration/EcuC/Pdus/LinSeatHeatCmdPdu',
          pduResolved: true,
          txPduId: 0,
          publisherNode: 'BodyMasterEcu',
          referencingSlots: [
            {
              scheduleTablePath: path + '/Sched_NormalCycle',
              scheduleName: 'Sched_NormalCycle',
              entryPath: path + '/Sched_NormalCycle/Slot_0',
              slotNumber: 0,
            },
          ],
        },
        {
          path: path + '/Frame_SeatTempStatus',
          shortName: 'Frame_SeatTempStatus',
          frameId: 0x11,
          pid: 0x11,
          frameType: 'UNCONDITIONAL',
          isDiagnostic: false,
          direction: 'RX',
          length: 8,
          checksumModel: 'ENHANCED',
          pduRef: '/Configuration/EcuC/Pdus/LinSeatTempStatusPdu',
          pduResolved: true,
          txPduId: null,
          publisherNode: 'SeatModuleLeft',
          referencingSlots: [
            {
              scheduleTablePath: path + '/Sched_NormalCycle',
              scheduleName: 'Sched_NormalCycle',
              entryPath: path + '/Sched_NormalCycle/Slot_1',
              slotNumber: 1,
            },
          ],
        },
        {
          path: path + '/Frame_DiagMasterReq',
          shortName: 'Frame_DiagMasterReq',
          frameId: 0x3c,
          pid: 0x3c,
          frameType: 'MRF',
          isDiagnostic: true,
          direction: 'TX',
          length: 8,
          checksumModel: 'CLASSIC',
          pduRef: '/Configuration/EcuC/Pdus/LinDiagMrfPdu',
          pduResolved: true,
          txPduId: 1,
          publisherNode: 'BodyMasterEcu',
          referencingSlots: [
            {
              scheduleTablePath: path + '/Sched_DiagBurst',
              scheduleName: 'Sched_DiagBurst',
              entryPath: path + '/Sched_DiagBurst/Slot_0',
              slotNumber: 0,
            },
          ],
        },
      ],
      schedules: [
        {
          path: path + '/Sched_NormalCycle',
          shortName: 'Sched_NormalCycle',
          editable: true,
          readonlyReason: null,
          isNullSchedule: false,
          handle: 1,
          resumePosition: 'START_FROM_BEGINNING',
          runMode: 'RUN_CONTINUOUS',
          configuredDurationMs: 30,
          quantizedDurationMs: 30,
          entries: [
            {
              path: path + '/Sched_NormalCycle/Slot_0',
              shortName: 'Slot_0',
              entryIndex: 0,
              displayOrder: 1,
              frameResolved: true,
              editable: true,
              isQuantized: false,
              delaySecondsRaw: '0.01',
              effectiveTicks: 1,
              effectiveDelayMs: 10,
              delayMs: 10,
              frameRef: path + '/Frame_SeatHeatCmd',
              frameName: 'Frame_SeatHeatCmd',
              frameId: 0x10,
              frameIsDiagnostic: false,
              frameDirection: 'TX',
            },
            {
              path: path + '/Sched_NormalCycle/Slot_1',
              shortName: 'Slot_1',
              entryIndex: 1,
              displayOrder: 2,
              frameResolved: true,
              editable: true,
              isQuantized: false,
              delaySecondsRaw: '0.02',
              effectiveTicks: 2,
              effectiveDelayMs: 20,
              delayMs: 20,
              frameRef: path + '/Frame_SeatTempStatus',
              frameName: 'Frame_SeatTempStatus',
              frameId: 0x11,
              frameIsDiagnostic: false,
              frameDirection: 'RX',
            },
          ],
        },
        {
          path: path + '/Sched_DiagBurst',
          shortName: 'Sched_DiagBurst',
          editable: true,
          readonlyReason: null,
          isNullSchedule: false,
          handle: 2,
          resumePosition: 'CONTINUE_AT_IT_POINT',
          runMode: 'RUN_ONCE',
          configuredDurationMs: 20,
          quantizedDurationMs: 20,
          entries: [
            {
              path: path + '/Sched_DiagBurst/Slot_0',
              shortName: 'Slot_0',
              entryIndex: 0,
              displayOrder: 1,
              frameResolved: true,
              editable: true,
              isQuantized: false,
              delaySecondsRaw: '0.02',
              effectiveTicks: 2,
              effectiveDelayMs: 20,
              delayMs: 20,
              frameRef: path + '/Frame_DiagMasterReq',
              frameName: 'Frame_DiagMasterReq',
              frameId: 0x3c,
              frameIsDiagnostic: true,
              frameDirection: 'TX',
            },
          ],
        },
      ],
      issues: [],
    };
  };
  return {
    workspaceRevision: 1,
    channels: [makeChannel(0, 'LinChannel_BodySeat'), makeChannel(1, 'LinChannel_Cabin')],
  };
}

/**
 * Builds a rich cross-channel Gateway projection (PduR + ComGw routes).
 */
export function buildGatewayProjection() {
  const epChassisFdRx = {
    canIfPduPath: '/Configuration/CanIf/Config/ChassisTelemetryFdRx',
    canIfPduName: 'ChassisTelemetryFdRx',
    canIfPduObjectId: 'canif-rx-0',
    globalPduPath: '/Configuration/EcuC/Config/Pdus/ChassisTelemetryFdRxPdu',
    globalPduName: 'ChassisTelemetryFdRxPdu',
    channelId: 'PowertrainFdChannel',
    channelName: 'PowertrainFdChannel',
    physicalChannelPath: '/Extract/PowertrainFdChannel',
    direction: 'rx',
    canId: 0x100,
    idFormat: 'standard',
    isFd: true,
    acceptsFd: true,
    length: 64,
    rxLengthCheck: true,
    ownerKind: 'com',
    ownerPath: '/Configuration/Com/Config/ChassisTelemetryFdRx',
    comIpduPath: '/Configuration/Com/Config/ChassisTelemetryFdRx',
    txMode: null,
    txPeriodMs: null,
    rxTimeoutMs: 100,
    framePath: '/Extract/PowertrainFdChannel/ChassisTelemetryFdRx',
    frameName: 'ChassisTelemetryFdRx',
  };

  const epBodyClassicRx = {
    canIfPduPath: '/Configuration/CanIf/Config/BodyStatusClassicRx',
    canIfPduName: 'BodyStatusClassicRx',
    canIfPduObjectId: 'canif-rx-1',
    globalPduPath: '/Configuration/EcuC/Config/Pdus/BodyStatusClassicRxPdu',
    globalPduName: 'BodyStatusClassicRxPdu',
    channelId: 'BodyComfortChannel',
    channelName: 'BodyComfortChannel',
    physicalChannelPath: '/Extract/BodyComfortChannel',
    direction: 'rx',
    canId: 0x200,
    idFormat: 'standard',
    isFd: false,
    acceptsFd: false,
    length: 8,
    rxLengthCheck: true,
    ownerKind: 'gateway',
    ownerPath: '/Configuration/PduR/RoutingPaths/Gw_BodyToPowertrain',
    comIpduPath: null,
    txMode: null,
    txPeriodMs: null,
    rxTimeoutMs: null,
    framePath: '/Extract/BodyComfortChannel/BodyStatusClassicRx',
    frameName: 'BodyStatusClassicRx',
  };

  const epPowertrainFdTx = {
    canIfPduPath: '/Configuration/CanIf/Config/PowertrainCommandFdTx',
    canIfPduName: 'PowertrainCommandFdTx',
    canIfPduObjectId: 'canif-tx-0',
    globalPduPath: '/Configuration/EcuC/Config/Pdus/PowertrainCommandFdTxPdu',
    globalPduName: 'PowertrainCommandFdTxPdu',
    channelId: 'PowertrainFdChannel',
    channelName: 'PowertrainFdChannel',
    physicalChannelPath: '/Extract/PowertrainFdChannel',
    direction: 'tx',
    canId: 0x110,
    idFormat: 'standard',
    isFd: true,
    acceptsFd: true,
    length: 64,
    rxLengthCheck: null,
    ownerKind: 'gateway',
    ownerPath: '/Configuration/PduR/RoutingPaths/Gw_BodyToPowertrain',
    comIpduPath: '/Configuration/Com/Config/PowertrainCommandFdTx',
    txMode: 'PERIODIC',
    txPeriodMs: 20,
    rxTimeoutMs: null,
    framePath: '/Extract/PowertrainFdChannel/PowertrainCommandFdTx',
    frameName: 'PowertrainCommandFdTx',
  };

  const sigWheelSpeedFl = {
    signalPath: '/Configuration/Com/Config/VehicleWheelSpeedFL',
    signalName: 'VehicleWheelSpeedFL',
    signalObjectId: 'sig-rx-0',
    isGroupSignal: false,
    signalGroupPath: null,
    signalGroupName: null,
    comIpduPath: '/Configuration/Com/Config/ChassisTelemetryFdRx',
    comIpduName: 'ChassisTelemetryFdRx',
    comIpduObjectId: 'com-rx-0',
    globalPduPath: '/Configuration/EcuC/Config/Pdus/ChassisTelemetryFdRxPdu',
    canIfPduPath: '/Configuration/CanIf/Config/ChassisTelemetryFdRx',
    canIfPduName: 'ChassisTelemetryFdRx',
    canIfPduObjectId: 'canif-rx-0',
    channelId: 'PowertrainFdChannel',
    channelName: 'PowertrainFdChannel',
    physicalChannelPath: '/Extract/PowertrainFdChannel',
    direction: 'rx',
    canId: 0x100,
    idFormat: 'standard',
    isFd: true,
    dlc: 64,
    startBit: 0,
    bitLength: 16,
    byteLength: null,
    endianness: 'LITTLE_ENDIAN',
    signalType: 'UINT16',
    unit: 'km/h',
    scaleFactor: 0.1,
    scaleOffset: 0,
    rxProcessing: 'IMMEDIATE',
    rxTimeoutMs: 100,
    txMode: null,
    txPeriodMs: null,
    transferProperty: null,
    existingWriters: [],
  };

  const sigMotorTorqueTarget = {
    signalPath: '/Configuration/Com/Config/MotorTorqueTargetNm',
    signalName: 'MotorTorqueTargetNm',
    signalObjectId: 'sig-tx-0',
    isGroupSignal: false,
    signalGroupPath: null,
    signalGroupName: null,
    comIpduPath: '/Configuration/Com/Config/PowertrainCommandFdTx',
    comIpduName: 'PowertrainCommandFdTx',
    comIpduObjectId: 'com-tx-0',
    globalPduPath: '/Configuration/EcuC/Config/Pdus/PowertrainCommandFdTxPdu',
    canIfPduPath: '/Configuration/CanIf/Config/PowertrainCommandFdTx',
    canIfPduName: 'PowertrainCommandFdTx',
    canIfPduObjectId: 'canif-tx-0',
    channelId: 'PowertrainFdChannel',
    channelName: 'PowertrainFdChannel',
    physicalChannelPath: '/Extract/PowertrainFdChannel',
    direction: 'tx',
    canId: 0x110,
    idFormat: 'standard',
    isFd: true,
    dlc: 64,
    startBit: 0,
    bitLength: 16,
    byteLength: null,
    endianness: 'LITTLE_ENDIAN',
    signalType: 'SINT16',
    unit: 'Nm',
    scaleFactor: 0.5,
    scaleOffset: 0,
    rxProcessing: null,
    rxTimeoutMs: null,
    txMode: 'PERIODIC',
    txPeriodMs: 20,
    transferProperty: 'PENDING',
    existingWriters: [],
  };

  return {
    revision: 'gw-rev-1',
    channels: [
      {
        id: 'PowertrainFdChannel',
        name: 'PowertrainFdChannel',
        physicalChannelPath: '/Extract/PowertrainFdChannel',
        clusterPath: '/Extract/PowertrainFdChannel',
        controllerPath: '/Configuration/Can/Config/PowertrainFdChannel',
        controllerObjectId: 'ctrl-0',
        fdEnabled: true,
        nominalBitrate: 500000,
        dataBitrate: 2000000,
        maxDlc: 64,
      },
      {
        id: 'BodyComfortChannel',
        name: 'BodyComfortChannel',
        physicalChannelPath: '/Extract/BodyComfortChannel',
        clusterPath: '/Extract/BodyComfortChannel',
        controllerPath: '/Configuration/Can/Config/BodyComfortChannel',
        controllerObjectId: 'ctrl-1',
        fdEnabled: false,
        nominalBitrate: 500000,
        dataBitrate: null,
        maxDlc: 8,
      },
    ],
    pdurEndpoints: [epChassisFdRx, epBodyClassicRx, epPowertrainFdTx],
    comSignals: [sigWheelSpeedFl, sigMotorTorqueTarget],
    pdurRoutes: [
      {
        path: '/Configuration/PduR/RoutingPaths/Gw_BodyToPowertrain',
        shortName: 'Gw_BodyToPowertrain',
        objectId: 'gw-pdur-0',
        sourcePduPath: '/Configuration/PduR/RoutingPaths/Gw_BodyToPowertrain/Source',
        destPduPath: '/Configuration/PduR/RoutingPaths/Gw_BodyToPowertrain/Destination',
        sourceHandle: 10,
        destHandle: 10,
        dataProvision: 'PDUR_DIRECT',
        strategy: 'receive_trigger',
        sourceEndpoint: epBodyClassicRx,
        destEndpoint: epPowertrainFdTx,
        generationSupported: true,
        issues: [],
      },
    ],
    comMappings: [
      {
        path: '/Configuration/Com/ComGwMappings/GwMap_WheelSpeedToTorque',
        shortName: 'GwMap_WheelSpeedToTorque',
        objectId: 'gw-com-0',
        sourceSignalPath: sigWheelSpeedFl.signalPath,
        sourceSignal: sigWheelSpeedFl,
        destinations: [
          {
            containerPath: '/Configuration/Com/ComGwMappings/GwMap_WheelSpeedToTorque/Dest_0',
            containerName: 'Dest_0',
            objectId: 'gw-com-0-dest-0',
            signalPath: sigMotorTorqueTarget.signalPath,
            signal: sigMotorTorqueTarget,
            issues: [],
          },
        ],
        generationSupported: true,
        issues: [],
      },
    ],
    otherRoutes: [],
    cycles: [],
    canAuthorPdur: true,
    pdurAuthorBlockedReason: null,
    canAuthorComGw: true,
    comGwAuthorBlockedReason: null,
    comGwGenerationSupported: true,
    comGwGenerationNotice: '',
  };
}

/**
 * Builds the Multi-SWC same-name Runnable + 15+ ports + unbound event + disordered BSW slots
 * assembly projection used for SchedulingView stress states, Modal 3, and E2E Script B.
 */
export function buildMultiSwcAssemblyProjection({ readOnly = false } = {}) {
  const extraPorts = [];
  const extraConnectors = [];
  for (let i = 1; i <= 14; i += 1) {
    const portName = `R_ChassisSignalChannel_${String(i).padStart(2, '0')}`;
    const pPortName = `P_ChassisSignalChannel_${String(i).padStart(2, '0')}`;
    const connPath = `${COMP_PATH}/AsmConn_Signal_${String(i).padStart(2, '0')}`;
    extraPorts.push({
      endpoint: { context: INST_CTRL, port: `${TYPE_CTRL}/${pPortName}` },
      composition: COMP_PATH,
      direction: 'P',
      interface: IF_TORQUE,
      specs: [
        { kind: 'NONQUEUED-SENDER-COM-SPEC', member: `${IF_TORQUE}/TorqueNm`, queueLength: null },
      ],
      connections: [connPath],
      readOnlyReason: readOnly ? 'Read-only composition layer' : null,
    });
    extraPorts.push({
      endpoint: { context: i % 2 === 0 ? INST_B : INST_A, port: `${TYPE_SENSOR}/${portName}` },
      composition: COMP_PATH,
      direction: 'R',
      interface: IF_TORQUE,
      specs: [
        { kind: 'NONQUEUED-RECEIVER-COM-SPEC', member: `${IF_TORQUE}/TorqueNm`, queueLength: null },
      ],
      connections: [connPath],
      readOnlyReason: readOnly ? 'Read-only composition layer' : null,
    });
    extraConnectors.push({
      interface: IF_TORQUE,
      interfaceKind: 'SENDER-RECEIVER-INTERFACE',
      path: connPath,
      composition: COMP_PATH,
      delegation: false,
      from: { context: INST_CTRL, port: `${TYPE_CTRL}/${pPortName}` },
      to: { context: i % 2 === 0 ? INST_B : INST_A, port: `${TYPE_SENSOR}/${portName}` },
    });
  }

  return {
    revision: 'asm-stress-rev-1',
    readOnlyReason: readOnly
      ? 'SWC composition is locked by external read-only ARXML extract; interface type mismatch detected on R_WheelSpeedIn (uint16 vs sint32).'
      : null,
    compositions: [COMP_PATH],
    instances: [
      { composition: COMP_PATH, path: INST_CTRL, file: 'comp.arxml', typePath: TYPE_CTRL },
      { composition: COMP_PATH, path: INST_A, file: 'comp.arxml', typePath: TYPE_SENSOR },
      { composition: COMP_PATH, path: INST_B, file: 'comp.arxml', typePath: TYPE_SENSOR },
      { composition: COMP_PATH, path: INST_DIAG, file: 'comp.arxml', typePath: TYPE_DIAG },
    ],
    types: [
      {
        path: TYPE_CTRL,
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: false,
        instances: [INST_CTRL],
      },
      {
        path: TYPE_SENSOR,
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: true,
        instances: [INST_A, INST_B],
      },
      {
        path: TYPE_DIAG,
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: false,
        instances: [INST_DIAG],
      },
      {
        path: COMP_PATH,
        file: 'comp.arxml',
        kind: 'COMPOSITION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: null,
        instances: [],
      },
    ],
    interfaces: [
      {
        path: IF_SPEED,
        kind: 'SENDER-RECEIVER-INTERFACE',
        members: [
          {
            path: `${IF_SPEED}/WheelSpeedKph`,
            dataType: '/DataTypes/uint16',
            queued: false,
            arguments: [],
            errors: [],
          },
        ],
      },
      {
        path: IF_TORQUE,
        kind: 'SENDER-RECEIVER-INTERFACE',
        members: [
          {
            path: `${IF_TORQUE}/TorqueNm`,
            dataType: '/DataTypes/sint16',
            queued: false,
            arguments: [],
            errors: readOnly
              ? ['Incompatible data element type: expected sint16, found uint32']
              : [],
          },
        ],
      },
      {
        path: IF_HEALTH,
        kind: 'CLIENT-SERVER-INTERFACE',
        members: [
          {
            path: `${IF_HEALTH}/ReportFaultStatus`,
            dataType: null,
            queued: false,
            arguments: [],
            errors: [],
          },
        ],
      },
    ],
    ports: [
      {
        endpoint: { context: INST_CTRL, port: `${TYPE_CTRL}/P_WheelSpeedCommandOut` },
        composition: COMP_PATH,
        direction: 'P',
        interface: IF_SPEED,
        specs: [
          {
            kind: 'NONQUEUED-SENDER-COM-SPEC',
            member: `${IF_SPEED}/WheelSpeedKph`,
            queueLength: null,
          },
        ],
        connections: [`${COMP_PATH}/AsmConn_CtrlToA`, `${COMP_PATH}/AsmConn_CtrlToB`],
        readOnlyReason: readOnly ? 'Read-only composition layer' : null,
      },
      {
        endpoint: { context: INST_A, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
        composition: COMP_PATH,
        direction: 'R',
        interface: IF_SPEED,
        specs: [
          {
            kind: 'NONQUEUED-RECEIVER-COM-SPEC',
            member: `${IF_SPEED}/WheelSpeedKph`,
            queueLength: null,
          },
        ],
        connections: [`${COMP_PATH}/AsmConn_CtrlToA`],
        readOnlyReason: readOnly ? 'Read-only composition layer' : null,
      },
      {
        endpoint: { context: INST_B, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
        composition: COMP_PATH,
        direction: 'R',
        interface: IF_SPEED,
        specs: [
          {
            kind: 'NONQUEUED-RECEIVER-COM-SPEC',
            member: `${IF_SPEED}/WheelSpeedKph`,
            queueLength: null,
          },
        ],
        connections: [`${COMP_PATH}/AsmConn_CtrlToB`],
        readOnlyReason: readOnly ? 'Read-only composition layer' : null,
      },
      ...extraPorts,
    ],
    connectors: [
      {
        interface: IF_SPEED,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP_PATH}/AsmConn_CtrlToA`,
        composition: COMP_PATH,
        delegation: false,
        from: { context: INST_CTRL, port: `${TYPE_CTRL}/P_WheelSpeedCommandOut` },
        to: { context: INST_A, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
      },
      {
        interface: IF_SPEED,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP_PATH}/AsmConn_CtrlToB`,
        composition: COMP_PATH,
        delegation: false,
        from: { context: INST_CTRL, port: `${TYPE_CTRL}/P_WheelSpeedCommandOut` },
        to: { context: INST_B, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
      },
      ...extraConnectors,
    ],
    tasks: [
      {
        path: TASK_MAIN,
        extended: true,
        osEvents: [
          '/Configuration/Os/OsEvent_WheelSpeedRx_10ms',
          '/Configuration/Os/OsEvent_DiagMonitor_20ms',
        ],
        reservedPositions: [...SCHED_MULTI_SWC_CONSTANTS.DISORDERED_BSW_SLOTS],
      },
      {
        path: TASK_COM,
        extended: false,
        osEvents: [],
        reservedPositions: [0, 1],
      },
    ],
    events: [
      {
        instance: INST_A,
        event: EV_RX,
        kind: 'DATA-RECEIVED-EVENT',
        runnable: RUNNABLE_FILTER,
        periodSeconds: null,
        sourcePort: `${TYPE_SENSOR}/R_WheelSpeedIn`,
        member: `${IF_SPEED}/WheelSpeedKph`,
        owner: '/Configuration/Rte/RteInst_A',
        mapping: '/Configuration/Rte/RteInst_A/Map_Filter',
        state: 'bound',
        task: TASK_MAIN,
        osEvent: '/Configuration/Os/OsEvent_WheelSpeedRx_10ms',
        position: 4,
        timingSource: null,
      },
      {
        instance: INST_B,
        event: EV_RX,
        kind: 'DATA-RECEIVED-EVENT',
        runnable: RUNNABLE_FILTER,
        periodSeconds: null,
        sourcePort: `${TYPE_SENSOR}/R_WheelSpeedIn`,
        member: `${IF_SPEED}/WheelSpeedKph`,
        owner: '/Configuration/Rte/RteInst_B',
        mapping: '/Configuration/Rte/RteInst_B/Map_Filter',
        state: 'bound',
        task: TASK_MAIN,
        osEvent: '/Configuration/Os/OsEvent_WheelSpeedRx_10ms',
        position: 5,
        timingSource: null,
      },
      {
        instance: INST_CTRL,
        event: EV_TIMING,
        kind: 'TIMING-EVENT',
        runnable: RUNNABLE_TORQUE,
        periodSeconds: 0.01,
        sourcePort: null,
        member: null,
        owner: '/Configuration/Rte/RteInst_Ctrl',
        mapping: '/Configuration/Rte/RteInst_Ctrl/Map_Torque',
        state: 'bound',
        task: TASK_MAIN,
        osEvent: '/Configuration/Os/OsEvent_WheelSpeedRx_10ms',
        position: 6,
        timingSource: '/Configuration/Os/Alarm_10ms',
      },
      {
        instance: INST_DIAG,
        event: EV_UNBOUND,
        kind: 'TIMING-EVENT',
        runnable: RUNNABLE_DIAG,
        periodSeconds: 0.02,
        sourcePort: null,
        member: null,
        owner: '/Configuration/Rte/RteInst_Diag',
        mapping: null,
        state: 'unbound',
        task: null,
        osEvent: null,
        position: null,
        timingSource: null,
      },
    ],
    timingSources: ['/Configuration/Os/Alarm_10ms', '/Configuration/Os/Alarm_20ms'],
    generationDiagnostics: readOnly
      ? [
          {
            code: 'RTE_PORT_TYPE_CONFLICT',
            severity: 'error',
            message:
              'Port R_WheelSpeedIn interface type mismatch across SensorFrontLeftWheelSpeed_Instance_B',
            objectPath: INST_B,
          },
        ]
      : [],
  };
}

/**
 * Stateful assembly IPC handlers so Event Binding modal preview/apply + Ctrl+Z undo work in real Chromium.
 */
export function buildAssemblyHandlers() {
  return {
    preview_assembly_change: ({ args, state, inputFp, reply }) => {
      const req = args.request || {};
      const taskPath = req.binding?.task || TASK_MAIN;
      const pos = req.binding?.position ?? 13;
      const evPath = req.binding?.event || EV_UNBOUND;
      const before =
        '<AUTOSAR><SHORT-NAME>RteEventMap</SHORT-NAME><POSITION>unbound</POSITION></AUTOSAR>\n';
      const after = `<AUTOSAR><SHORT-NAME>RteEventMap</SHORT-NAME><TASK>${taskPath}</TASK><EVENT>${evPath}</EVENT><POSITION>${pos}</POSITION></AUTOSAR>\n`;
      return reply(inputFp, {
        revision: 'asm-preview-1',
        canApply: true,
        summary: `Bind ${evPath} to ${taskPath} at slot ${pos}`,
        issues: [],
        files: [{ path: 'ecuc_rte.arxml', changed: true, before, after }],
        resultingSequence: (state.assemblyProjection?.events || [])
          .filter((e) => e.task === taskPath)
          .map((e) => ({
            instance: e.instance,
            event: e.event,
            runnable: e.runnable,
            position: e.position,
          })),
      });
    },
    apply_assembly_change: ({ args, state, inputFp, bumpRev, snapshotForUndo, reply }) => {
      snapshotForUndo('Bind RTE event to task');
      const req = args.request || {};
      const binding = req.bind || req.binding || req.bindEvent;
      let createdPath = '/Configuration/Rte/Map_Bound';
      if (binding && state.assemblyProjection) {
        const target = state.assemblyProjection.events.find(
          (e) => e.instance === binding.instance && e.event === binding.event,
        );
        if (target) {
          target.state = 'bound';
          target.task = binding.task || TASK_MAIN;
          target.position = binding.position ?? 13;
          target.osEvent = binding.osEvent || null;
          target.timingSource = binding.timingSource || null;
          target.mapping = `/Configuration/Rte/Map_${target.position}`;
          createdPath = target.mapping;
        }
      }
      if (state.workspace) state.workspace.dirty = true;
      bumpRev();
      return reply(inputFp, {
        workspace: state.workspace,
        path: createdPath,
        historyDepth: state.historyStack.length,
      });
    },
  };
}

/**
 * Exports fixture specs for Views 1-4 (14 core states).
 */
export function buildBasicViewFixtures() {
  const longChineseRecentProjects = [
    {
      name: '新能源底盘域控制器_多通道CANFD_主工程',
      path: '/workspace/汽车电子平台项目组/2026量产平台_架构研发/新能源底盘域控制器_多通道CANFD_量产主工程/ChassisDomainEcu.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1766649600000,
    },
    {
      name: '车身舒适域_LIN座椅加热与氛围灯控制',
      path: '/workspace/汽车电子平台项目组/车身舒适域子系统/LIN总线与氛围灯控制器_2026Q4_冻结版/BodySeatLinEcu.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1766563200000,
    },
    {
      name: '动力总成扭矩协调_已移除旧分支（缺失项）',
      path: '/workspace/历史归档工程/动力总成扭矩协调控制器_旧版工作区_已迁移目录/PowertrainTorqueOld.autra',
      kind: 'project',
      exists: false,
      lastOpenedEpochMs: 1766476800000,
    },
    {
      name: '中央网关路由_PduR与ComGw跨通道转发',
      path: '/workspace/汽车电子平台项目组/中央网关平台/跨通道CANFD与以太网路由验证工程/CentralGateway.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1766390400000,
    },
    {
      name: '诊断与持久化_Dem冻结帧与NvM冗余块',
      path: '/workspace/汽车电子平台项目组/诊断基础设施/UDS_0x19_0x22_0x27_全栈回归工程/DiagStorageEcu.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1766304000000,
    },
    {
      name: 'S32K144_外置SDK_ConfigOnly裸机验证',
      path: '/workspace/芯片移植与标定/NXP_S32K144_CortexM4_外置AUTOSAR_R44_SDK接缝工程/S32K144Baremetal.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1766217600000,
    },
    {
      name: '功能安全看门狗_WdgM与EcuM生命周期（缺失）',
      path: '/workspace/功能安全ASIL_D验证/看门狗监督实体与睡眠唤醒状态机_归档/SafetyWdgEcu.autra',
      kind: 'project',
      exists: false,
      lastOpenedEpochMs: 1766131200000,
    },
    {
      name: '网络管理_CanNm与ComM总线休眠协调',
      path: '/workspace/网络通信栈/CAN网络管理_主动唤醒与BusOff恢复验证工程/CanNmCoord.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1766044800000,
    },
    {
      name: '标定测量协议_XCP_on_CAN_DAQ列表验证',
      path: '/workspace/芯片移植与标定/XCP测量与标定协议栈_虚拟ECU联调工程/XcpCalibEcu.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1765958400000,
    },
    {
      name: '端到端保护_E2E_Profile01与Profile05校验',
      path: '/workspace/功能安全ASIL_D验证/端到端通信保护_CRC与RollingCounter验证工程/E2EGuardEcu.autra',
      kind: 'project',
      exists: true,
      lastOpenedEpochMs: 1765872000000,
    },
    {
      name: '故障抑制管理_FiM权限与事件掩码联动（缺失）',
      path: '/workspace/功能安全ASIL_D验证/故障抑制管理器_FiM与Dem联合测试工程_已清理/FimInhibitEcu.autra',
      kind: 'project',
      exists: false,
      lastOpenedEpochMs: 1765785600000,
    },
  ];

  const makeAutoOpenSession = (overrides = {}) => ({
    capabilities: makeCapabilities({
      hasWorkspace: true,
      ...(overrides.capabilities || {}),
    }),
    workspace: overrides.workspace || makeWorkspace(),
    projection: overrides.projection || makeProjection(),
    integrationInspection: overrides.integrationInspection || makeIntegrationInspection(),
    assemblyProjection: overrides.assemblyProjection || null,
    gatewayProjection: overrides.gatewayProjection || null,
    linProjection: overrides.linProjection || null,
    testbenchSnapshot: overrides.testbenchSnapshot || null,
    sourcesById: overrides.sourcesById || {},
    dbcChannels: overrides.dbcChannels || [],
    dbcDeltaPreview: overrides.dbcDeltaPreview || null,
    generationPreview: overrides.generationPreview || null,
    savePreview: overrides.savePreview || makeSavePreview(),
    externalSdkProbe: overrides.externalSdkProbe || null,
    pendingExternalOpen: {
      kind: 'project',
      paths: ['/workspace/ecu-projects/demo-body-ecu/VehicleBodyEcu.autra'],
    },
    handlers: overrides.handlers || {},
    onProjectionMutated: overrides.onProjectionMutated,
  });

  const canFdScenario = buildCanFdStressScenario({ withOverlap: true });
  const multiSwcAssembly = buildMultiSwcAssemblyProjection({ readOnly: false });
  const multiSwcErrorAssembly = buildMultiSwcAssemblyProjection({ readOnly: true });

  function buildBms38DbcInspectionFixture(selectedEcuNode = 'BMS') {
    const normalizedNode =
      typeof selectedEcuNode === 'string' && selectedEcuNode.trim() ? selectedEcuNode.trim() : null;
    if (!normalizedNode) {
      return {
        nodes: ['BMS', 'VCU', 'MCU', 'DCDC', 'CGW'],
        selectedEcuNode: null,
        ecuTxPeriodMs: 10,
        channels: [
          {
            channelName: 'vehicle_bms_24frames',
            sourceId: 'dbc:channel:vehicle_bms_24frames',
            fileName: 'vehicle-bms-24frames.dbc',
            detectedEncoding: 'utf-8',
            nominalBitrate: 500000,
            fdEnabled: false,
            dataBitrate: null,
            nodes: ['BMS', 'VCU', 'MCU', 'DCDC', 'CGW'],
            totalMessages: 24,
            rxMessages: 0,
            txMessages: 0,
            rxSignals: 0,
            txSignals: 0,
            messages: [],
          },
        ],
        totalMessages: 24,
        totalSignals: 104,
        importedSignalCount: 0,
        skippedSignalCount: 0,
        rxMessages: 0,
        txMessages: 0,
        rxSignals: 0,
        txSignals: 0,
        unsupportedItems: [],
        conflicts: [],
        canImport: false,
      };
    }

    const scalingItems = [
      ['BMS_HighVoltagePackStatus_01', 'BMS_PackTotalVoltage', '0.1', '0'],
      ['BMS_HighVoltagePackStatus_01', 'BMS_PackTotalCurrent', '0.1', '0'],
      ['BMS_HighVoltagePackStatus_01', 'BMS_PackStateOfCharge', '0.1', '0'],
      ['BMS_CellVoltageExtremeStats_02', 'BMS_MaxCellVoltIndex', '1', '1'],
      ['BMS_CellVoltageExtremeStats_02', 'BMS_MinCellVoltIndex', '1', '1'],
      ['BMS_CellTemperatureDistribution_03', 'BMS_MaxCellTemp', '1', '-40'],
      ['BMS_CellTemperatureDistribution_03', 'BMS_MinCellTemp', '1', '-40'],
      ['BMS_CellTemperatureDistribution_03', 'BMS_AvgCellTemp', '1', '-40'],
      ['BMS_CellTemperatureDistribution_03', 'BMS_MaxTempProbeId', '1', '1'],
      ['BMS_CellTemperatureDistribution_03', 'BMS_MinTempProbeId', '1', '1'],
      ['BMS_CellTemperatureDistribution_03', 'BMS_CoolantInletTemp', '1', '-40'],
      ['BMS_CellTemperatureDistribution_03', 'BMS_CoolantOutletTemp', '1', '-40'],
      ['BMS_ChargeDischargePowerLimit_04', 'BMS_MaxDischargePowerCont', '0.1', '0'],
      ['BMS_ChargeDischargePowerLimit_04', 'BMS_MaxDischargePowerPeak', '0.1', '0'],
      ['BMS_ChargeDischargePowerLimit_04', 'BMS_MaxChargePowerCont', '0.1', '0'],
      ['BMS_ChargeDischargePowerLimit_04', 'BMS_MaxChargePowerPeak', '0.1', '0'],
      ['BMS_InsulationResistanceMonitor_05', 'BMS_StateOfHealth', '0.1', '0'],
      ['BMS_ThermalManagementCooling_06', 'BMS_TargetCoolantTemp', '0.5', '-40'],
      ['BMS_ThermalManagementCooling_06', 'BMS_TargetPumpFlowRate', '0.1', '0'],
      ['BMS_ThermalManagementCooling_06', 'BMS_HeaterPowerReq', '0.1', '0'],
      ['BMS_FaultDiagnosticStatus_07', 'BMS_DerateFactorPct', '0.5', '0'],
      ['BMS_ContactorRelayFeedback_08', 'BMS_DcLinkVoltage', '0.1', '0'],
      ['BMS_ContactorRelayFeedback_08', 'BMS_PrechargeProgressPct', '0.5', '0'],
      ['BMS_ExtendedPackTelemetry_09', 'BMS_RemainingEnergyKwh', '0.01', '0'],
      ['BMS_ExtendedPackTelemetry_09', 'BMS_FullChargeCapacityAh', '0.1', '0'],
      ['VCU_PowertrainDriveCommand_01', 'VCU_TorqueRequest', '0.1', '0'],
      ['VCU_ThermalLoopTargetCmd_03', 'VCU_CoolantTargetTemp', '0.5', '-40'],
      ['MCU_InverterTorqueFeedback_01', 'MCU_ActualTorque', '0.1', '0'],
      ['DCDC_OutputVoltageCurrent_01', 'DCDC_LvOutputVoltage', '0.05', '0'],
    ].map(([messageName, signalName, factor, offset]) => ({
      severity: 'warning',
      code: 'linearScalingMetadataOnly',
      channel: 'vehicle_bms_24frames',
      messageName,
      signalName,
      message: {
        key: 'backend.dbc.finding.linear_scaling_metadata_only',
        params: { message: messageName, signal: signalName, factor, offset },
      },
    }));

    const cycleItems = [
      ['BMS_CellVoltageExtremeStats_02', 50],
      ['BMS_CellTemperatureDistribution_03', 100],
      ['BMS_ChargeDischargePowerLimit_04', 50],
      ['BMS_InsulationResistanceMonitor_05', 200],
      ['BMS_ThermalManagementCooling_06', 100],
      ['BMS_ContactorRelayFeedback_08', 20],
      ['BMS_ExtendedPackTelemetry_09', 500],
    ].map(([messageName, declared_ms]) => ({
      severity: 'warning',
      code: 'mixedTxCycleTime',
      channel: 'vehicle_bms_24frames',
      messageName,
      signalName: null,
      message: {
        key: 'backend.dbc.finding.mixed_tx_cycle_time',
        params: { message: messageName, declared_ms, effective_ms: 10 },
      },
    }));

    const otherItems = [
      {
        severity: 'warning',
        code: 'mixedRxFrameTimeout',
        channel: 'vehicle_bms_24frames',
        messageName: 'VCU_HighVoltagePowerRequest_02',
        signalName: 'VCU_HvPowerOnReq',
        message: {
          key: 'backend.dbc.finding.mixed_rx_frame_timeout',
          params: {
            message: 'VCU_HighVoltagePowerRequest_02',
            signal: 'VCU_HvPowerOnReq',
            declared_ms: 250,
            effective_ms: 100,
          },
        },
      },
      {
        severity: 'info',
        code: 'multipleTransmitters',
        channel: 'vehicle_bms_24frames',
        messageName: 'VCU_ExtendedFleetModeCtrl_05',
        signalName: null,
        message: {
          key: 'backend.dbc.finding.multiple_transmitters',
          params: { message: 'VCU_ExtendedFleetModeCtrl_05', transmitters: 'CGW' },
        },
      },
    ];

    return {
      nodes: ['BMS', 'VCU', 'MCU', 'DCDC', 'CGW'],
      selectedEcuNode: 'BMS',
      ecuTxPeriodMs: 10,
      channels: [
        {
          channelName: 'vehicle_bms_24frames',
          sourceId: 'dbc:channel:vehicle_bms_24frames',
          fileName: 'vehicle-bms-24frames.dbc',
          detectedEncoding: 'utf-8',
          nominalBitrate: 500000,
          fdEnabled: false,
          dataBitrate: null,
          nodes: ['BMS', 'VCU', 'MCU', 'DCDC', 'CGW'],
          totalMessages: 24,
          rxMessages: 11,
          txMessages: 9,
          rxSignals: 32,
          txSignals: 48,
          messages: [
            {
              name: 'BMS_HighVoltagePackStatus_01',
              sourceId: 'dbc:frame:vehicle_bms_24frames:std:0x101',
              canId: 257,
              extended: false,
              fd: false,
              dlc: 8,
              transmitter: 'BMS',
              direction: 'tx',
              cycleTimeMs: 10,
              mappedSignalCount: 7,
              totalSignalCount: 7,
              comment: '高压电池包总压、总流、SOC 与工作模式主状态报文',
              signals: [
                {
                  name: 'BMS_PackTotalVoltage',
                  sourceId: 'dbc:signal:vehicle_bms_24frames:std:0x101:BMS_PackTotalVoltage',
                  direction: 'tx',
                  startBit: 7,
                  bitLength: 16,
                  bigEndian: true,
                  signed: false,
                  nativeType: 'uint16',
                  factor: 0.1,
                  offset: 0,
                  unit: 'V',
                  timeoutMs: null,
                  supported: true,
                  comment: '电池包总电压（Motorola 大端）',
                  valueDescriptions: [],
                },
              ],
            },
          ],
        },
      ],
      totalMessages: 24,
      totalSignals: 104,
      importedSignalCount: 80,
      skippedSignalCount: 0,
      rxMessages: 11,
      txMessages: 9,
      rxSignals: 32,
      txSignals: 48,
      unsupportedItems: [...scalingItems, ...cycleItems, ...otherItems],
      conflicts: [],
      canImport: true,
    };
  }

  return [
    // ============================================================
    // View 1: SourceEntry (欢迎页) — 5 states
    // ============================================================
    {
      id: 'source-entry/empty',
      view: 'source-entry',
      state: 'empty',
      kind: 'view',
      title: 'Welcome · Empty Zero-Project + One-Click Demo ECU',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) => ({
        capabilities: makeCapabilities({
          appearance: theme,
          language,
          hasWorkspace: false,
          recentProjects: [],
        }),
      }),
      readySelector: '[data-testid="welcome-window"]',
    },
    {
      id: 'source-entry/stress',
      view: 'source-entry',
      state: 'stress',
      kind: 'view',
      title: 'Welcome · 11 Long Chinese Paths + Missing Items + Missing Compiler',
      flagship: false,
      buildSession: ({ theme, language }) => ({
        capabilities: makeCapabilities({
          appearance: theme,
          language,
          hasWorkspace: false,
          recentProjects: longChineseRecentProjects,
          toolError:
            'C compiler (clang / gcc / cl) was not found in PATH or configured tool overrides.',
        }),
      }),
      readySelector: '[data-testid="welcome-window"]',
    },
    {
      id: 'source-entry/error',
      view: 'source-entry',
      state: 'error',
      kind: 'view',
      title: 'Welcome · Project Load Failure Banner',
      flagship: false,
      buildSession: ({ theme, language }) => ({
        capabilities: makeCapabilities({
          appearance: theme,
          language,
          hasWorkspace: false,
          recentProjects: longChineseRecentProjects.slice(0, 3),
        }),
        pendingExternalOpen: {
          kind: 'project',
          paths: ['/workspace/broken-project/CorruptedManifest.autra'],
        },
        failOpenError:
          'Failed to open /workspace/broken-project/CorruptedManifest.autra: ARXML schema mismatch in ecuc.arxml (line 418).',
      }),
      readySelector: '.notice.error, [role="alert"]',
    },
    {
      id: 'source-entry/dbc-bms-warnings',
      view: 'source-entry',
      state: 'dbc-bms-warnings',
      kind: 'view',
      title: 'Welcome · 24-Frame BMS DBC (38 Collapsed Notices + Read-Only Directory Picker)',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) => ({
        capabilities: makeCapabilities({
          appearance: theme,
          language,
          hasWorkspace: false,
          recentProjects: [],
        }),
        pendingExternalOpen: {
          kind: 'dbc',
          paths: ['/workspace/inputs/vehicle-bms-24frames.dbc'],
        },
        handlers: {
          inspect_dbc_import: ({ args, inputFp, reply }) =>
            reply(inputFp, buildBms38DbcInspectionFixture(args?.ecuNode ?? null)),
        },
      }),
      readySelector: '[data-select-name="dbcEcuNode"]',
      navigate: async (page) => {
        // Reproduce real user flow: start from unselected multi-ECU report, select BMS via
        // the real SelectField, and preserve the natural post-selection scroll position.
        const ecuSelect = page.locator('[data-select-name="dbcEcuNode"]');
        await ecuSelect.waitFor({ state: 'visible', timeout: 8000 });
        await ecuSelect.click();
        const bmsOption = page.locator('[data-select-option-value="BMS"]');
        await bmsOption.waitFor({ state: 'visible', timeout: 5000 });
        await bmsOption.click();
        await page.waitForSelector('[data-testid="dbc-unsupported-disclosure"]', { timeout: 8000 });
      },
    },
    {
      id: 'source-entry/dbc-blocking-conflicts',
      view: 'source-entry',
      state: 'dbc-blocking-conflicts',
      kind: 'view',
      title: 'Welcome · Overflowing Blocking DBC Conflicts (Always Visible + Keyboard Scrollable)',
      flagship: false,
      buildSession: ({ theme, language }) => {
        const base = buildBms38DbcInspectionFixture('BMS');
        const blockingConflicts = Array.from({ length: 12 }, (_, idx) => ({
          severity: 'error',
          code: 'duplicateCanId',
          channel: 'vehicle_bms_24frames',
          messageName: `BMS_LongDiagnosticConflictFrame_${idx + 1}`,
          signalName: null,
          message: {
            key: 'backend.dbc.finding.duplicate_can_id',
            params: {
              channel: 'vehicle_bms_24frames',
              message: `BMS_LongDiagnosticConflictFrame_${idx + 1}`,
              id: `0x${(0x200 + idx).toString(16).toUpperCase()}`,
            },
          },
        }));
        return {
          capabilities: makeCapabilities({
            appearance: theme,
            language,
            hasWorkspace: false,
            recentProjects: [],
          }),
          pendingExternalOpen: {
            kind: 'dbc',
            paths: ['/workspace/inputs/vehicle-bms-24frames.dbc'],
          },
          handlers: {
            inspect_dbc_import: ({ inputFp, reply }) =>
              reply(inputFp, {
                ...base,
                conflicts: blockingConflicts,
                canImport: false,
              }),
          },
        };
      },
      readySelector: '[data-testid="dbc-blocking-conflicts-scroll"]',
    },
    {
      id: 'source-entry/in-tab',
      view: 'source-entry',
      state: 'in-tab',
      kind: 'view',
      title: 'Project Source Tab · Standing Retained Copy & Read-Only Directory Picker',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: canFdScenario.workspace,
          projection: buildCanFdStressScenario({ withOverlap: false }).projection,
          assemblyProjection: multiSwcAssembly,
        }),
      readySelector: '.tool-rail .nav-rail-item',
      navigate: async (page) => {
        await page.locator('[role="menubar"] [role="menuitem"]').first().click();
        await page.locator('[role="menu"] [role="menuitem"]').first().click();
        await page.waitForSelector(
          '.start-page > header > p[data-copy-key="editor.source.retained"]',
        );
      },
    },

    // ============================================================
    // View 2: ArchitectureCanvas (架构全景) — 3 states
    // ============================================================
    {
      id: 'architecture/normal-focused',
      afterCapture: verifyArchitectureCardGeometry,
      view: 'architecture',
      state: 'normal-focused',
      kind: 'view',
      title: 'Architecture · Focused Configured Modules + 4-Step Guide Expanded',
      flagship: false,
      localStorage: {
        'autra.arch.moduleScope': 'configured',
        'autra.arch.guideExpanded': 'true',
      },
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: canFdScenario.workspace,
          projection: buildCanFdStressScenario({ withOverlap: false }).projection,
          assemblyProjection: multiSwcAssembly,
        }),
      readySelector: '[data-testid="architecture-canvas"]',
    },
    {
      id: 'architecture/stress-38',
      afterCapture: verifyArchitecturePaths,
      view: 'architecture',
      state: 'stress-38',
      kind: 'view',
      title: 'Architecture · Full 38 Modules (E2E/FiM/Xcp/LIN/MemAcc)',
      flagship: true,
      localStorage: {
        'autra.arch.moduleScope': 'all',
        'autra.arch.guideExpanded': 'false',
      },
      buildSession: ({ theme, language }) => {
        const objects = [
          ...ALL_38_MODULES.map((m) => makeModuleObject(m)),
          ...canFdScenario.projection.objects.filter(
            (o) => !ALL_38_MODULES.includes(o.shortName) || o.parentId !== null,
          ),
        ];
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'Full38ModuleDomainEcu' }),
          projection: makeProjection({
            objects,
            fields: canFdScenario.projection.fields,
            references: canFdScenario.projection.references,
          }),
          assemblyProjection: multiSwcAssembly,
          linProjection: buildLinProjection(),
        });
      },
      readySelector: '[data-testid="architecture-canvas"]',
    },
    {
      id: 'architecture/error',
      afterCapture: verifyArchitectureFocus,
      view: 'architecture',
      state: 'error',
      kind: 'view',
      title: 'Architecture · Blocking Errors + Unsaved Dirty State',
      flagship: false,
      localStorage: {
        'autra.arch.moduleScope': 'all',
        'autra.arch.guideExpanded': 'true',
      },
      buildSession: ({ theme, language }) => {
        const base = buildCanFdStressScenario({ withOverlap: true });
        base.workspace.dirty = true;
        base.projection.dirty = true;
        base.projection.objects.push(
          makeModuleObject('Dcm'),
          makeModuleObject('Dem'),
          makeModuleObject('NvM'),
        );
        base.projection.diagnostics.push(
          {
            scope: 'definition',
            ruleId: 'R-OS-PRIO',
            code: 'OS_TASK_PRIORITY_CONFLICT',
            severity: 'error',
            message:
              'OsTask Task_AppControl_10ms shares duplicate priority level 5 with Task_ComStack_5ms',
            remedy: 'Assign distinct priorities to OsTask instances.',
            file: 'ecuc.arxml',
            path: '/Configuration/Os',
            objectId: 'mod-os',
            fieldId: null,
            sourceId: 'src-ecuc',
            witness: null,
          },
          {
            scope: 'definition',
            ruleId: 'R-DCM-BUF',
            code: 'DCM_BUFFER_OVERFLOW',
            severity: 'error',
            message: 'DID 0xF190 payload length (32B) exceeds DcmDslBufferSize (16B)',
            remedy: 'Increase DcmDslBufferSize to at least 32 bytes.',
            file: 'ecuc.arxml',
            path: '/Configuration/Dcm',
            objectId: 'mod-dcm',
            fieldId: null,
            sourceId: 'src-ecuc',
            witness: null,
          },
        );
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: base.workspace,
          projection: base.projection,
        });
      },
      readySelector: '[data-testid="statusbar-unsaved-btn"]',
    },

    // ============================================================
    // View 3: CommunicationView (通信与路由) — 4 states
    // ============================================================
    {
      id: 'communication/empty',
      view: 'communication',
      state: 'empty',
      kind: 'view',
      title: 'Communication · Empty State',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'EmptyCommEcu' }),
          projection: makeProjection({ objects: [makeModuleObject('Os')] }),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('.comm-stage, [data-testid="communication-view"], .empty-state');
      },
    },
    {
      id: 'communication/stress-can-fd',
      view: 'communication',
      state: 'stress-can-fd',
      kind: 'view',
      title: 'Communication · 64B CAN FD + Chinese Comments + Signal Group + Bit Overlap',
      flagship: true,
      afterCapture: async (page) => {
        const tab = page.getByTestId('comm-detail-tab-bitgrid');
        if (await tab.count()) await tab.click();
        await page.getByTestId('bit-overview-byte-63').click();
        await page.locator('[data-testid="bit-local-ruler"][data-selected-byte="63"]').waitFor();
      },
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          ...buildCanFdStressScenario({ withOverlap: true, withLongChineseComments: true }),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-detail-pane"]');
      },
    },
    {
      id: 'communication/bms-prefix-first-timeout',
      afterCapture: verifyMatrix,
      view: 'communication',
      state: 'bms-prefix-first-timeout',
      kind: 'view',
      title:
        'Communication · Same-Prefix BMS Frames + Editable Motorola & First-Timeout (Tree Open)',
      flagship: true,
      en1080: true,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const ENDIAN_ENUM = ['BIG_ENDIAN', 'LITTLE_ENDIAN', 'OPAQUE'];
        const TYPE_ENUM = ['BOOLEAN', 'UINT8', 'SINT8', 'UINT16', 'SINT16', 'UINT32', 'UINT8_N'];
        const objects = [
          makeModuleObject('Os'),
          makeModuleObject('EcuM'),
          makeModuleObject('Com'),
          makeModuleObject('PduR'),
          makeModuleObject('CanIf'),
          makeModuleObject('Can'),
          makeModuleObject('EcuC'),
          makeObject(
            'ctrl-0',
            'mod-can',
            '/Configuration/Can/Config/CAN0_Powertrain',
            'CAN0_Powertrain',
            '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
          ),
        ];
        const fields = [
          makeField(
            'f-c0-br',
            'ctrl-0',
            '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
            'integer',
            '500',
          ),
        ];
        const references = [];
        const frameDefs = [
          {
            key: 'bms2d5',
            name: 'BMS_BatteryPackContactorStatus_01Pdu',
            canId: '725',
            idType: 'STANDARD_CAN',
            dir: 'RECEIVE',
            dlc: '8',
          },
          {
            key: 'bms3d1',
            name: 'BMS_BatteryPackContactorStatus_04Pdu',
            canId: '977',
            idType: 'STANDARD_CAN',
            dir: 'RECEIVE',
            dlc: '8',
          },
          {
            key: 'bms3d5',
            name: 'BMS_3D5Pdu',
            canId: '981',
            idType: 'STANDARD_CAN',
            dir: 'RECEIVE',
            dlc: '8',
          },
          {
            key: 'dcdc310',
            name: 'DCDC_0x310',
            canId: '784',
            idType: 'STANDARD_CAN',
            dir: 'SEND',
            dlc: '8',
          },
          {
            key: 'vcuext',
            name: 'VCU_ExtStatus_0x18FF50E5',
            canId: '419385573',
            idType: 'EXTENDED_CAN',
            dir: 'RECEIVE',
            dlc: '8',
          },
        ];
        for (const fr of frameDefs) {
          const isRx = fr.dir === 'RECEIVE';
          const gpduId = `gpdu-${fr.key}`;
          const gpduPath = `/Configuration/EcuC/Config/Pdus/${fr.name}`;
          const canifId = `canif-${fr.key}`;
          const compduId = `compdu-${fr.key}`;
          objects.push(
            makeObject(
              gpduId,
              'mod-ecuc',
              gpduPath,
              fr.name,
              '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
            ),
            makeObject(
              canifId,
              'mod-canif',
              `/Configuration/CanIf/Config/${fr.name}`,
              fr.name,
              isRx
                ? '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg'
                : '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
            ),
            makeObject(
              compduId,
              'mod-com',
              `/Configuration/Com/Config/${fr.name}`,
              fr.name,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
            ),
          );
          const canifPrefix = isRx
            ? '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPdu'
            : '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPdu';
          fields.push(
            makeField(`f-${fr.key}-id`, canifId, `${canifPrefix}CanId`, 'integer', fr.canId),
            makeField(
              `f-${fr.key}-type`,
              canifId,
              `${canifPrefix}CanIdType`,
              'enumeration',
              fr.idType,
            ),
            makeField(`f-${fr.key}-dlc`, canifId, `${canifPrefix}DataLength`, 'integer', fr.dlc),
            makeRefField(`f-${fr.key}-pdu`, canifId, `${canifPrefix}Ref`, gpduId, gpduPath),
            makeRefField(
              `f-${fr.key}-ctrl`,
              canifId,
              isRx ? `${canifPrefix}HrhIdRef` : `${canifPrefix}BufferRef`,
              'ctrl-0',
              '/Configuration/Can/Config/CAN0_Powertrain',
            ),
            makeField(
              `f-com-${fr.key}-dir`,
              compduId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection',
              'enumeration',
              fr.dir,
            ),
            makeRefField(
              `f-com-${fr.key}-ref`,
              compduId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
              gpduId,
              gpduPath,
            ),
          );
          references.push(
            {
              fromObjectId: canifId,
              toObjectId: gpduId,
              definitionId: isRx ? 'CanIfRxPduRef' : 'CanIfTxPduRef',
            },
            {
              fromObjectId: canifId,
              toObjectId: 'ctrl-0',
              definitionId: isRx ? 'CanIfRxPduHrhIdRef' : 'CanIfTxPduBufferRef',
            },
            { fromObjectId: compduId, toObjectId: gpduId, definitionId: 'ComPduIdRef' },
          );
        }
        const sigs = [
          {
            key: 'command',
            enumCount: 4,
            name: 'BMS_MainPosContactorCommand',
            pos: '7',
            len: '8',
            endian: 'BIG_ENDIAN',
            type: 'UINT8',
            fto: '0',
          },
          {
            key: 'feedback',
            enumCount: 6,
            name: 'BMS_MainPosContactorFeedback',
            pos: '15',
            len: '8',
            endian: 'BIG_ENDIAN',
            type: 'UINT8',
            fto: '0',
          },
          {
            key: 'val',
            name: 'BMS_PackTotalCurrent',
            pos: '23',
            len: '16',
            endian: 'BIG_ENDIAN',
            type: 'UINT16',
            fto: '0.25',
          },
          {
            key: 'vld',
            name: 'BMS_Max_CellVolt_Valid',
            pos: '32',
            len: '1',
            endian: 'LITTLE_ENDIAN',
            type: 'BOOLEAN',
            fto: '0',
          },
          ...[
            'DCDC_OperatingModeRequest',
            'DCDC_OperatingModeStatus',
            'BMS_Max_CellVolt_Value',
          ].map((name, index) => ({
            key: 'aux' + index,
            name,
            pos: String(40 + 8 * index),
            len: '8',
            endian: 'LITTLE_ENDIAN',
            type: 'UINT8',
            fto: '0',
          })),
        ];
        for (const s of sigs) {
          const sigId = `sig-${s.key}`;
          const sigPath = `/Configuration/Com/Config/${s.name}`;
          objects.push(
            makeObject(
              sigId,
              'mod-com',
              sigPath,
              s.name,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
            ),
          );
          fields.push(
            makeRefField(
              `f-bms2d5-${s.key}`,
              'compdu-bms2d5',
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
              sigId,
              sigPath,
            ),
            makeField(
              `f-${s.key}-pos`,
              sigId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
              'integer',
              s.pos,
            ),
            makeField(
              `f-${s.key}-len`,
              sigId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
              'integer',
              s.len,
            ),
            makeField(
              `f-${s.key}-end`,
              sigId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
              'enumeration',
              s.endian,
              { enumeration: ENDIAN_ENUM },
            ),
            makeField(
              `f-${s.key}-typ`,
              sigId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
              'enumeration',
              s.type,
              { enumeration: TYPE_ENUM },
            ),
            makeField(
              `f-${s.key}-ini`,
              sigId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalInitValue',
              'string',
              '0',
            ),
            makeField(
              `f-${s.key}-to`,
              sigId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTimeout',
              'float',
              '0.5',
              { lowerMultiplicity: 0 },
            ),
            makeField(
              `f-${s.key}-fto`,
              sigId,
              '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComFirstTimeout',
              'float',
              s.fto,
              { lowerMultiplicity: 0 },
            ),
          );
          references.push({
            fromObjectId: 'compdu-bms2d5',
            toObjectId: sigId,
            definitionId: 'ComIPduSignalRef',
          });
        }
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'BmsPrefixMatrixEcu' }),
          sourcesById: {
            'src-extract': `<AUTOSAR>${sigs
              .filter((s) => s.enumCount)
              .map(
                ({ name, enumCount }) =>
                  `<I-SIGNAL><SHORT-NAME>${name}</SHORT-NAME><ADMIN-DATA><SDGS><SDG GID="DbcSource">
               <SD GID="signalName">${name}</SD>
               <SD GID="valueTable">${JSON.stringify(['Off', 'On', 'Fault', 'Pending', 'Unknown', 'Invalid'].slice(0, enumCount).map((description, value) => ({ value, description })))}</SD>
             </SDG></SDGS></ADMIN-DATA></I-SIGNAL>`,
              )
              .join('')}</AUTOSAR>`,
          },
          projection: makeProjection({ objects, fields, references }),
        });
      },
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-detail-pane"]');
      },
    },
    {
      id: 'communication/lin-schedule',
      view: 'communication',
      state: 'lin-schedule',
      kind: 'view',
      title: 'Communication · LIN Channel & Schedule Table',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'LinSeatBodyEcu' }),
          projection: makeProjection({
            objects: [
              makeModuleObject('Os'),
              makeModuleObject('Lin'),
              makeModuleObject('LinIf'),
              makeModuleObject('LinSM'),
              makeModuleObject('LinTrcv'),
            ],
          }),
          linProjection: buildLinProjection(),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('.lin-pane, [data-testid^="lin-channel-pane-"]');
        const schedBtn = page.locator('[data-testid="lin-subtab-schedules"]').first();
        if (await schedBtn.isVisible().catch(() => false)) {
          await schedBtn.click();
        }
      },
    },
    {
      id: 'communication/gateway',
      view: 'communication',
      state: 'gateway',
      kind: 'view',
      title: 'Communication · Cross-Channel PduR & ComGw Gateway',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          ...buildCanFdStressScenario({ withOverlap: false }),
          gatewayProjection: buildGatewayProjection(),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-detail-pane"]');
        const gwTab = page
          .locator(
            '[data-testid="comm-tab-gateway"], button[role="tab"]:has-text("网关"), button[role="tab"]:has-text("Gateway")',
          )
          .first();
        if (await gwTab.isVisible().catch(() => false)) {
          await gwTab.click();
        }
      },
    },
    {
      id: 'communication/gateway-com-empty',
      view: 'communication',
      state: 'gateway-com-empty',
      kind: 'view',
      title: 'Communication · Com Signal Gateway Empty Mode (No False Configured Pill)',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          ...buildCanFdStressScenario({ withOverlap: false }),
          gatewayProjection: {
            ...buildGatewayProjection(),
            comMappings: [],
          },
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-detail-pane"]');
        const gwTab = page.locator('[data-testid="comm-channel-tab-GW"]').first();
        await gwTab.click();
        await page.waitForSelector('[data-testid="gw-mode-com"]');
        await page.locator('[data-testid="gw-mode-com"]').click();
        await page.waitForSelector('[data-testid="gw-com-generation-notice"]');
        const noticeText =
          (await page.locator('[data-testid="gw-com-generation-notice"]').textContent()) || '';
        if (/ARXML 已配置|ARXML configured/i.test(noticeText)) {
          throw new Error(`Empty Com gateway must not claim ARXML configured: ${noticeText}`);
        }
      },
    },
    {
      id: 'communication/oseknm-panel',
      view: 'communication',
      state: 'oseknm-panel',
      kind: 'view',
      title: 'Communication · Dual-BusNm OsekNm Panel on CanCh1',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const objects = [
          makeModuleObject('Can'),
          makeObject(
            'ctrl-0',
            'mod-can',
            '/Config/Can/CanCh0',
            'CanCh0',
            '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
          ),
          makeObject(
            'ctrl-1',
            'mod-can',
            '/Config/Can/CanCh1',
            'CanCh1',
            '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
          ),
          makeModuleObject('CanIf'),
          makeObject(
            'canif-pub',
            'mod-canif',
            '/Config/CanIf/CanIfPublicCfg',
            'CanIfPublicCfg',
            '/AUTOSAR/EcucDefs/CanIf/CanIfPublicCfg',
          ),
          makeObject(
            'canif-c0',
            'mod-canif',
            '/Config/CanIf/Ctrl0',
            'Ctrl0',
            '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
          ),
          makeObject(
            'canif-c1',
            'mod-canif',
            '/Config/CanIf/Ctrl1',
            'Ctrl1',
            '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
          ),
          makeModuleObject('EcuC'),
          makeObject(
            'pdu-osek-rx',
            'mod-ecuc',
            '/Config/EcuC/OsekRxPdu',
            'OsekRxPdu',
            '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
          ),
          makeObject(
            'pdu-osek-tx',
            'mod-ecuc',
            '/Config/EcuC/OsekTxPdu',
            'OsekTxPdu',
            '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
          ),
          makeObject(
            'canif-osek-rx',
            'mod-canif',
            '/Config/CanIf/OsekRx',
            'OsekRx',
            '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
          ),
          makeObject(
            'canif-osek-range',
            'canif-osek-rx',
            '/Config/CanIf/OsekRx/Range',
            'Range',
            '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdRange',
          ),
          makeObject(
            'canif-osek-tx',
            'mod-canif',
            '/Config/CanIf/OsekTx',
            'OsekTx',
            '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
          ),
          makeModuleObject('ComM'),
          makeObject(
            'comm-0',
            'mod-comm',
            '/Config/ComM/ComMCh0',
            'ComMCh0',
            '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
          ),
          makeObject(
            'comm-0-nm',
            'comm-0',
            '/Config/ComM/ComMCh0/Nm',
            'Nm',
            '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement',
          ),
          makeObject(
            'comm-1',
            'mod-comm',
            '/Config/ComM/ComMCh1',
            'ComMCh1',
            '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
          ),
          makeObject(
            'comm-1-nm',
            'comm-1',
            '/Config/ComM/ComMCh1/Nm',
            'Nm',
            '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement',
          ),
          makeModuleObject('CanSM'),
          makeObject(
            'cansm-0',
            'mod-cansm',
            '/Config/CanSM/Net0',
            'Net0',
            '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
          ),
          makeObject(
            'cansm-0-ctrl',
            'cansm-0',
            '/Config/CanSM/Net0/Ctrl',
            'Ctrl',
            '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
          ),
          makeObject(
            'cansm-1',
            'mod-cansm',
            '/Config/CanSM/Net1',
            'Net1',
            '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
          ),
          makeObject(
            'cansm-1-ctrl',
            'cansm-1',
            '/Config/CanSM/Net1/Ctrl',
            'Ctrl',
            '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
          ),
          makeModuleObject('Nm'),
          makeObject(
            'nm-ch-0',
            'mod-nm',
            '/Config/Nm/NmCh0',
            'NmCh0',
            '/AUTOSAR/EcucDefs/Nm/NmChannelConfig',
          ),
          makeObject(
            'nm-ch-0-std',
            'nm-ch-0',
            '/Config/Nm/NmCh0/Std',
            'Std',
            '/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmStandardBusNmConfig',
          ),
          makeObject(
            'nm-ch-1',
            'mod-nm',
            '/Config/Nm/NmCh1',
            'NmCh1',
            '/AUTOSAR/EcucDefs/Nm/NmChannelConfig',
          ),
          makeObject(
            'nm-ch-1-gen',
            'nm-ch-1',
            '/Config/Nm/NmCh1/Gen',
            'Gen',
            '/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmGenericBusNmConfig',
          ),
          makeModuleObject('CanNm'),
          makeObject(
            'cannm-global',
            'mod-cannm',
            '/Config/CanNm/Global',
            'Global',
            '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig',
          ),
          makeObject(
            'cannm-ch-0',
            'cannm-global',
            '/Config/CanNm/Global/Ch0',
            'Ch0',
            '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig',
          ),
          makeObject(
            'mod-oseknm',
            null,
            '/Config/OsekNm',
            'OsekNm',
            '/AUTOSAR_Autra/EcucDefs/OsekNm',
            { kind: 'ECUC-MODULE-CONFIGURATION-VALUES' },
          ),
          makeObject(
            'oseknm-global',
            'mod-oseknm',
            '/Config/OsekNm/Global',
            'Global',
            '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig',
          ),
          makeObject(
            'oseknm-ch-1',
            'oseknm-global',
            '/Config/OsekNm/Global/Ch1',
            'Ch1',
            '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig',
          ),
          makeObject(
            'oseknm-ch-1-rx',
            'oseknm-ch-1',
            '/Config/OsekNm/Global/Ch1/Rx',
            'Rx',
            '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmRxPdu',
          ),
          makeObject(
            'oseknm-ch-1-tx',
            'oseknm-ch-1',
            '/Config/OsekNm/Global/Ch1/Tx',
            'Tx',
            '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmTxPdu',
          ),
        ];
        const fields = [
          makeRefField(
            'r-canif-c0',
            'canif-c0',
            'CanIfCtrlCanCtrlRef',
            'ctrl-0',
            '/Config/Can/CanCh0',
          ),
          makeRefField(
            'r-canif-c1',
            'canif-c1',
            'CanIfCtrlCanCtrlRef',
            'ctrl-1',
            '/Config/Can/CanCh1',
          ),
          makeRefField(
            'r-cansm0-comm',
            'cansm-0',
            'CanSMComMNetworkHandleRef',
            'comm-0',
            '/Config/ComM/ComMCh0',
          ),
          makeRefField(
            'r-cansm0-ctrl',
            'cansm-0-ctrl',
            'CanSMControllerId',
            'canif-c0',
            '/Config/CanIf/Ctrl0',
          ),
          makeRefField(
            'r-cansm1-comm',
            'cansm-1',
            'CanSMComMNetworkHandleRef',
            'comm-1',
            '/Config/ComM/ComMCh1',
          ),
          makeRefField(
            'r-cansm1-ctrl',
            'cansm-1-ctrl',
            'CanSMControllerId',
            'canif-c1',
            '/Config/CanIf/Ctrl1',
          ),
          makeRefField(
            'r-nm0-comm',
            'nm-ch-0',
            'NmComMChannelRef',
            'comm-0',
            '/Config/ComM/ComMCh0',
          ),
          makeRefField(
            'r-nm1-comm',
            'nm-ch-1',
            'NmComMChannelRef',
            'comm-1',
            '/Config/ComM/ComMCh1',
          ),
          makeRefField(
            'r-cannm0-comm',
            'cannm-ch-0',
            'CanNmComMNetworkHandleRef',
            'comm-0',
            '/Config/ComM/ComMCh0',
          ),
          makeRefField(
            'r-oseknm1-comm',
            'oseknm-ch-1',
            'OsekNmComMNetworkHandleRef',
            'comm-1',
            '/Config/ComM/ComMCh1',
          ),
          makeRefField(
            'r-oseknm1-rx',
            'oseknm-ch-1-rx',
            'OsekNmRxPduRef',
            'pdu-osek-rx',
            '/Config/EcuC/OsekRxPdu',
          ),
          makeRefField(
            'r-oseknm1-tx',
            'oseknm-ch-1-tx',
            'OsekNmTxPduRef',
            'pdu-osek-tx',
            '/Config/EcuC/OsekTxPdu',
          ),
          makeRefField(
            'r-canif-osek-rx',
            'canif-osek-rx',
            'CanIfRxPduRef',
            'pdu-osek-rx',
            '/Config/EcuC/OsekRxPdu',
          ),
          makeRefField(
            'r-canif-osek-tx',
            'canif-osek-tx',
            'CanIfTxPduRef',
            'pdu-osek-tx',
            '/Config/EcuC/OsekTxPdu',
          ),
          makeField('f-comm0-bus', 'comm-0', 'ComMBusType', 'enumeration', 'COMM_BUS_TYPE_CAN'),
          makeField('f-comm0-id', 'comm-0', 'ComMChannelId', 'integer', '0'),
          makeField('f-comm0-var', 'comm-0-nm', 'ComMNmVariant', 'enumeration', 'FULL'),
          makeField('f-comm1-bus', 'comm-1', 'ComMBusType', 'enumeration', 'COMM_BUS_TYPE_CAN'),
          makeField('f-comm1-id', 'comm-1', 'ComMChannelId', 'integer', '1'),
          makeField('f-comm1-var', 'comm-1-nm', 'ComMNmVariant', 'enumeration', 'FULL'),
          makeField('f-cansm0-l1', 'cansm-0', 'CanSMBorTimeL1', 'float', '0.1'),
          makeField('f-cansm1-l1', 'cansm-1', 'CanSMBorTimeL1', 'float', '0.1'),
          makeField(
            'f-nm0-std',
            'nm-ch-0-std',
            'NmStandardBusType',
            'enumeration',
            'NM_BUSNM_CANNM',
          ),
          makeField('f-nm1-prefix', 'nm-ch-1-gen', 'NmGenericBusNmPrefix', 'string', 'OsekNm'),
          makeField('f-nm1-shut', 'nm-ch-1-gen', 'NmGenericBusNmShutdownTime', 'float', '1.5'),
          makeField(
            'f-cannm-passive',
            'cannm-global',
            'CanNmPassiveModeEnabled',
            'boolean',
            'false',
          ),
          makeField('f-cannm0-node', 'cannm-ch-0', 'CanNmNodeId', 'integer', '16'),
          makeField(
            'f-osek-passive',
            'oseknm-global',
            'OsekNmPassiveModeEnabled',
            'boolean',
            'false',
          ),
          makeField('f-osek-userdata', 'oseknm-global', 'OsekNmUserDataEnabled', 'boolean', 'true'),
          makeField(
            'f-osek-comctrl',
            'oseknm-global',
            'OsekNmComControlEnabled',
            'boolean',
            'false',
          ),
          makeField('f-osek-base', 'oseknm-ch-1', 'OsekNmBaseId', 'integer', '1024'),
          makeField('f-osek-node', 'oseknm-ch-1', 'OsekNmNodeId', 'integer', '1'),
          makeField('f-osek-ttyp', 'oseknm-ch-1', 'OsekNmTypTime', 'float', '0.08'),
          makeField('f-osek-tmax', 'oseknm-ch-1', 'OsekNmMaxTime', 'float', '0.26'),
          makeField('f-osek-terr', 'oseknm-ch-1', 'OsekNmErrorTime', 'float', '1.0'),
          makeField('f-osek-twbs', 'oseknm-ch-1', 'OsekNmWaitBusSleepTime', 'float', '1.5'),
          makeField('f-osek-rxlim', 'oseknm-ch-1', 'OsekNmRxLimit', 'integer', '4'),
          makeField('f-osek-txlim', 'oseknm-ch-1', 'OsekNmTxLimit', 'integer', '8'),
          makeField('f-osek-udinit', 'oseknm-ch-1', 'OsekNmUserDataInitValue', 'integer', '255'),
          makeField(
            'f-canif-meta-support',
            'canif-pub',
            'CanIfMetaDataSupport',
            'boolean',
            'false',
          ),
          makeField(
            'f-canif-osek-rx-type',
            'canif-osek-rx',
            'CanIfRxPduCanIdType',
            'enumeration',
            'STANDARD_CAN',
          ),
          makeField(
            'f-canif-osek-rx-low',
            'canif-osek-range',
            'CanIfRxPduCanIdRangeLowerCanId',
            'integer',
            '1024',
          ),
          makeField(
            'f-canif-osek-rx-high',
            'canif-osek-range',
            'CanIfRxPduCanIdRangeUpperCanId',
            'integer',
            '1279',
          ),
          makeField('f-canif-osek-tx-id', 'canif-osek-tx', 'CanIfTxPduCanId', 'integer', '1025'),
          makeField(
            'f-canif-osek-tx-type',
            'canif-osek-tx',
            'CanIfTxPduCanIdType',
            'enumeration',
            'STANDARD_CAN',
          ),
        ];
        const references = fields
          .filter((f) => f.reference?.target?.kind === 'existing')
          .map((f) => ({
            fieldId: f.fieldId,
            objectId: f.objectId,
            targetId: f.reference.target.objectId,
            rawPath: f.reference.rawPath,
            state: 'explicit',
          }));
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DualBusNmEcu' }),
          projection: makeProjection({ objects, fields, references }),
        });
      },
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-channel-tab-CanCh1"]');
        await page.locator('[data-testid="comm-channel-tab-CanCh1"]').click();
        await page.waitForSelector('[data-testid="comm-subtab-nm"]');
        await page.locator('[data-testid="comm-subtab-nm"]').click();
        await page.waitForSelector('[data-testid="comm-oseknm-editor"]');
      },
    },

    // ============================================================
    // View 4: SchedulingView (组件与调度) — 4 states
    // ============================================================
    {
      id: 'scheduling/empty',
      view: 'scheduling',
      state: 'empty',
      kind: 'view',
      title: 'Scheduling · Empty State',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'EmptySchedEcu' }),
          projection: makeProjection({ objects: [makeModuleObject('Os')] }),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(3).click();
        await page.waitForSelector('[data-testid="scheduling-view"]');
      },
    },
    {
      id: 'scheduling/stress-multi-swc',
      view: 'scheduling',
      state: 'stress-multi-swc',
      kind: 'view',
      title: 'Scheduling · Multi-SWC Same-Name Runnable + 15+ Ports + Unbound Events',
      flagship: true,
      en1080: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'MultiInstanceSwcEcu' }),
          projection: makeProjection({
            objects: [
              makeModuleObject('Os'),
              makeObject(
                'obj-task-main',
                'mod-os',
                TASK_MAIN,
                'Task_AppControl_10ms',
                '/AUTOSAR/EcucDefs/Os/OsTask',
              ),
              makeObject(
                'obj-task-com',
                'mod-os',
                TASK_COM,
                'Task_ComStack_5ms',
                '/AUTOSAR/EcucDefs/Os/OsTask',
              ),
            ],
          }),
          assemblyProjection: multiSwcAssembly,
          handlers: buildAssemblyHandlers(),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(3).click();
        await page.waitForSelector('[data-testid="sched-tasks-panel"]');
        const rowB = page.locator(
          '[data-testid="sched-seq-row-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived"]',
        );
        if (await rowB.isVisible().catch(() => false)) {
          await rowB.click();
        }
      },
    },
    {
      id: 'scheduling/stress-ports',
      view: 'scheduling',
      state: 'stress-ports',
      kind: 'view',
      title: 'Scheduling · Port Assembly 15+ Ports & Connectors',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'MultiInstanceSwcEcu' }),
          projection: makeProjection({
            objects: [
              makeModuleObject('Os'),
              makeObject(
                'obj-task-main',
                'mod-os',
                TASK_MAIN,
                'Task_AppControl_10ms',
                '/AUTOSAR/EcucDefs/Os/OsTask',
              ),
            ],
          }),
          assemblyProjection: multiSwcAssembly,
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(3).click();
        await page.waitForSelector('[data-testid="sched-tab-assembly"]');
        await page.locator('[data-testid="sched-tab-assembly"]').click();
        await page.waitForSelector('[data-testid="port-assembly-panel"]');
      },
      afterCapture: async (page) => verifyFocusedTopologyGeometry(page),
    },
    {
      id: 'scheduling/error',
      view: 'scheduling',
      state: 'error',
      kind: 'view',
      title: 'Scheduling · Read-Only Composition & Interface Type Conflict',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'ReadOnlyConflictEcu' }),
          projection: makeProjection({
            objects: [
              makeModuleObject('Os'),
              makeObject(
                'obj-task-main',
                'mod-os',
                TASK_MAIN,
                'Task_AppControl_10ms',
                '/AUTOSAR/EcucDefs/Os/OsTask',
              ),
            ],
          }),
          assemblyProjection: multiSwcErrorAssembly,
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(3).click();
        await page.waitForSelector('[data-testid="sched-assembly-readonly-notice"]');
      },
    },
    {
      id: 'scheduling/direct-invocation',
      view: 'scheduling',
      state: 'direct-invocation',
      kind: 'view',
      title: 'Scheduling · Directly-Invoked C/S Events Filtered Out of Task Bind Queue',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const directAssembly = structuredClone(multiSwcAssembly);
        directAssembly.events.push(
          {
            instance: INST_DIAG,
            event:
              '/Application/DiagnosticSwc/Behavior/InvokeDataServices_SoftwareVersion_ReadData',
            kind: 'OPERATION-INVOKED-EVENT',
            runnable:
              '/Application/DiagnosticSwc/Behavior/ServerDataServices_SoftwareVersion_ReadData',
            periodSeconds: null,
            sourcePort: '/Application/DiagnosticSwc/DataServices_SoftwareVersion',
            member: 'ReadData',
            owner: null,
            mapping: null,
            state: 'unbound',
            task: null,
            osEvent: null,
            position: null,
            timingSource: null,
            bindingMode: 'directlyInvoked',
            compatibleTasks: [],
            canCreateCompatibleTask: false,
            compatibilityReason: {
              key: 'backend.assembly.event.directly_invoked_no_task',
              params: {},
            },
          },
          {
            instance: INST_CTRL,
            event: '/Application/ChassisCtrl/Behavior/InvokeGetCurrentComMode',
            kind: 'OPERATION-INVOKED-EVENT',
            runnable: '/Application/ChassisCtrl/Behavior/GetCurrentComMode',
            periodSeconds: null,
            sourcePort: '/Application/ChassisCtrl/ComM_UserRequest',
            member: 'GetCurrentComMode',
            owner: null,
            mapping: null,
            state: 'unbound',
            task: null,
            osEvent: null,
            position: null,
            timingSource: null,
            bindingMode: 'directlyInvoked',
            compatibleTasks: [],
            canCreateCompatibleTask: false,
            compatibilityReason: {
              key: 'backend.assembly.event.directly_invoked_no_task',
              params: {},
            },
          },
        );
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DirectInvocationEcu' }),
          projection: makeProjection({
            objects: [
              makeModuleObject('Os'),
              makeObject(
                'obj-task-main',
                'mod-os',
                TASK_MAIN,
                'Task_AppControl_10ms',
                '/AUTOSAR/EcucDefs/Os/OsTask',
              ),
              makeObject(
                'obj-task-com',
                'mod-os',
                TASK_COM,
                'Task_ComStack_5ms',
                '/AUTOSAR/EcucDefs/Os/OsTask',
              ),
            ],
          }),
          assemblyProjection: directAssembly,
          handlers: buildAssemblyHandlers(),
        });
      },
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(3).click();
        await page.waitForSelector('[data-testid="sched-tasks-panel"]');
        const directRail = page.locator('[data-testid="task-rail-directly-invoked"]');
        if (!(await directRail.isVisible().catch(() => false))) {
          const toggle = page.locator('[data-testid="sched-mobile-rail-toggle"]');
          if (await toggle.isVisible().catch(() => false)) {
            await toggle.click();
          }
        }
        await directRail.waitFor({ state: 'visible', timeout: 8000 });
        await directRail.click();
        await page.waitForSelector('[data-testid="sched-directly-invoked-events"]');
        const toggle = page.locator('[data-testid="sched-mobile-rail-toggle"]');
        if (
          (await toggle.isVisible().catch(() => false)) &&
          (await toggle.getAttribute('aria-expanded')) === 'true'
        ) {
          await toggle.click();
        }
      },
    },
  ];
}
