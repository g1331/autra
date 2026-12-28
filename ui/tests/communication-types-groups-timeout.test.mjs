// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import {
  analyzeFrameBitLayout,
  computeSignalBitIndices,
  endianFromLexeme,
  findNextFreeStartBit,
} from '../src/features/views/bitLayout';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { buildCommunicationModel } from '../src/features/views/model';
import { formatSecondsOrMs } from '../src/features/views/model/shared';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';
import { chooseSelectOption } from './support/select.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

const SIGNAL_TYPE_ENUM = [
  'BOOLEAN',
  'FLOAT32',
  'FLOAT64',
  'SINT8',
  'SINT16',
  'SINT32',
  'SINT64',
  'UINT8',
  'UINT16',
  'UINT32',
  'UINT64',
  'UINT8_DYN',
  'UINT8_N',
];
const ENDIAN_ENUM = ['BIG_ENDIAN', 'LITTLE_ENDIAN', 'OPAQUE'];

beforeEach(() => previewLanguage('en'));
afterEach(() => {
  cleanup();
  previewLanguage('system');
});

function makeObj(objectId, parentId, path, shortName, definitionId, kind = 'ECUC-CONTAINER-VALUE') {
  return {
    objectId,
    parentId,
    sourceId: 's1',
    path,
    shortName,
    kind,
    definitionId,
    writable: true,
    reason: null,
  };
}

function makeField(fieldId, objectId, definitionId, kind, lexeme, extra = {}) {
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind: kind === 'enumeration' ? 'ECUC-TEXTUAL-PARAM-VALUE' : 'ECUC-NUMERICAL-PARAM-VALUE',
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
    current: lexeme === null ? { state: 'absent' } : { state: 'explicit', value: { kind, lexeme } },
    reference: null,
    linkedEdit: null,
    ...extra,
  };
}

function makeRefField(fieldId, objectId, definitionId, targetId, rawPath) {
  return makeField(fieldId, objectId, definitionId, null, null, {
    elementKind: 'ECUC-REFERENCE-VALUE',
    current: { state: 'absent' },
    reference: {
      state: 'explicit',
      rawPath,
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'existing', objectId: targetId },
    },
  });
}

function makeProjection({
  rxTimeoutSeconds = '15',
  txPeriodSeconds = '15',
  bytesStartBit = '40',
  bytesLength = '3',
  bytesEndian = 'OPAQUE',
  standaloneTimeoutSeconds = '0.25',
  fdArrayLength = '12',
} = {}) {
  const objects = [
    makeObj(
      'mod-com',
      null,
      '/Config/Com',
      'Com',
      '/AUTOSAR/EcucDefs/Com',
      'ECUC-MODULE-CONFIGURATION-VALUES',
    ),
    makeObj(
      'com-cfg',
      'mod-com',
      '/Config/Com/ComConfig',
      'ComConfig',
      '/AUTOSAR/EcucDefs/Com/ComConfig',
    ),
    makeObj(
      'can-ch0',
      null,
      '/Config/Can/CAN0',
      'CAN0',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj(
      'canif-ctrl0',
      null,
      '/Config/CanIf/Ctrl0',
      'Ctrl0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    ),

    // Frame 1 (RX): ComSignalGroup "RxRecordGroup" (BOOLEAN Flag + FLOAT32 Load + UINT8_N Bytes)
    makeObj(
      'pdu-grp',
      null,
      '/Config/EcuC/RxRecordPdu',
      'RxRecordPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
    ),
    makeObj(
      'canif-rx-grp',
      null,
      '/Config/CanIf/RxRecord',
      'RxRecord',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    makeObj(
      'com-pdu-grp',
      'com-cfg',
      '/Config/Com/ComConfig/RxRecordPdu',
      'RxRecordPdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    makeObj(
      'com-grp',
      'com-cfg',
      '/Config/Com/ComConfig/RxRecordGroup',
      'RxRecordGroup',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup',
    ),
    makeObj(
      'gsig-flag',
      'com-grp',
      '/Config/Com/ComConfig/RxRecordGroup/Flag',
      'Flag',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal',
    ),
    makeObj(
      'gsig-load',
      'com-grp',
      '/Config/Com/ComConfig/RxRecordGroup/Load',
      'Load',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal',
    ),
    makeObj(
      'gsig-bytes',
      'com-grp',
      '/Config/Com/ComConfig/RxRecordGroup/Bytes',
      'Bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal',
    ),

    // Frame 2 (RX): Standalone ComSignal with configurable ComTimeout (e.g. 0.25 / 10 / 15 s)
    makeObj(
      'pdu-rx2',
      null,
      '/Config/EcuC/RxTimeoutPdu',
      'RxTimeoutPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
    ),
    makeObj(
      'canif-rx2',
      null,
      '/Config/CanIf/RxTimeoutFrame',
      'RxTimeoutFrame',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    makeObj(
      'com-pdu-rx2',
      'com-cfg',
      '/Config/Com/ComConfig/RxTimeoutPdu',
      'RxTimeoutPdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    makeObj(
      'sig-rx2',
      'com-cfg',
      '/Config/Com/ComConfig/SigTimeout',
      'SigTimeout',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),

    // Frame 3 (TX FD 64B): Standalone 12-byte (96-bit) UINT8_N + 15s ComTxModeTimePeriod
    makeObj(
      'pdu-txfd',
      null,
      '/Config/EcuC/TxFdPdu',
      'TxFdPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
    ),
    makeObj(
      'canif-txfd',
      null,
      '/Config/CanIf/TxFdFrame',
      'TxFdFrame',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    ),
    makeObj(
      'com-pdu-txfd',
      'com-cfg',
      '/Config/Com/ComConfig/TxFdPdu',
      'TxFdPdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    makeObj(
      'com-txmode',
      'com-pdu-txfd',
      '/Config/Com/ComConfig/TxFdPdu/ComTxIPdu/ComTxModeTrue/ComTxMode',
      'ComTxMode',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode',
    ),
    makeObj(
      'sig-fd-bytes',
      'com-cfg',
      '/Config/Com/ComConfig/FdPayload',
      'FdPayload',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
  ];

  const fields = [
    makeField(
      'f-can-baud',
      'can-ch0',
      '/AUTOSAR/EcucDefs/Can/CanControllerBaudRate',
      'integer',
      '500',
    ),
    makeField(
      'f-can-fd',
      'can-ch0',
      '/AUTOSAR/EcucDefs/Can/CanControllerFdBaudRate',
      'integer',
      '2000',
    ),
    makeRefField(
      'f-if-ctrl',
      'canif-ctrl0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlCanCtrlRef',
      'can-ch0',
      '/Config/Can/CAN0',
    ),

    // Frame 1 (RX grouped)
    makeField(
      'f-grp-canid',
      'canif-rx-grp',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanId',
      'integer',
      '0x120',
    ),
    makeField(
      'f-grp-idtype',
      'canif-rx-grp',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_CAN',
    ),
    makeField(
      'f-grp-dlc',
      'canif-rx-grp',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduDataLength',
      'integer',
      '8',
    ),
    makeRefField(
      'f-grp-pduref',
      'canif-rx-grp',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduRef',
      'pdu-grp',
      '/Config/EcuC/RxRecordPdu',
    ),
    makeRefField(
      'f-grp-compdu',
      'com-pdu-grp',
      '/AUTOSAR/EcucDefs/Com/ComPduIdRef',
      'pdu-grp',
      '/Config/EcuC/RxRecordPdu',
    ),
    makeRefField(
      'f-grp-siggrp',
      'com-pdu-grp',
      '/AUTOSAR/EcucDefs/Com/ComIPduSignalGroupRef',
      'com-grp',
      '/Config/Com/ComConfig/RxRecordGroup',
    ),
    makeField(
      'f-grp-timeout',
      'com-grp',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComTimeout',
      'float',
      rxTimeoutSeconds,
      {
        unit: 's',
        lowerMultiplicity: 0,
      },
    ),

    // Member 1: Flag (BOOLEAN, LITTLE_ENDIAN, bit 0, 1 bit)
    makeField(
      'f-flag-pos',
      'gsig-flag',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-flag-size',
      'gsig-flag',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitSize',
      'integer',
      '1',
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-flag-len',
      'gsig-flag',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalLength',
      'integer',
      null,
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-flag-end',
      'gsig-flag',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
      { enumeration: ENDIAN_ENUM },
    ),
    makeField(
      'f-flag-type',
      'gsig-flag',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalType',
      'enumeration',
      'BOOLEAN',
      { enumeration: SIGNAL_TYPE_ENUM },
    ),
    makeField(
      'f-flag-init',
      'gsig-flag',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalInitValue',
      'string',
      '0',
      { lowerMultiplicity: 0 },
    ),

    // Member 2: Load (FLOAT32, BIG_ENDIAN, bit 15, ComBitSize intentionally absent per R24-11!)
    makeField(
      'f-load-pos',
      'gsig-load',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitPosition',
      'integer',
      '15',
    ),
    makeField(
      'f-load-size',
      'gsig-load',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitSize',
      'integer',
      null,
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-load-len',
      'gsig-load',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalLength',
      'integer',
      null,
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-load-end',
      'gsig-load',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalEndianness',
      'enumeration',
      'BIG_ENDIAN',
      { enumeration: ENDIAN_ENUM },
    ),
    makeField(
      'f-load-type',
      'gsig-load',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalType',
      'enumeration',
      'FLOAT32',
      { enumeration: SIGNAL_TYPE_ENUM },
    ),
    makeField(
      'f-load-init',
      'gsig-load',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalInitValue',
      'string',
      '0.0',
      { lowerMultiplicity: 0 },
    ),

    // Member 3: Bytes (UINT8_N, OPAQUE, bit 40, ComSignalLength=3, ComBitSize absent)
    makeField(
      'f-bytes-pos',
      'gsig-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitPosition',
      'integer',
      bytesStartBit,
    ),
    makeField(
      'f-bytes-size',
      'gsig-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComBitSize',
      'integer',
      null,
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-bytes-len',
      'gsig-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalLength',
      'integer',
      bytesLength,
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-bytes-end',
      'gsig-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalEndianness',
      'enumeration',
      bytesEndian,
      { enumeration: ENDIAN_ENUM },
    ),
    makeField(
      'f-bytes-type',
      'gsig-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalType',
      'enumeration',
      'UINT8_N',
      { enumeration: SIGNAL_TYPE_ENUM },
    ),
    makeField(
      'f-bytes-init',
      'gsig-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignalGroup/ComGroupSignal/ComSignalInitValue',
      'string',
      '0 0 0',
      { lowerMultiplicity: 0 },
    ),

    // Frame 2 (RX standalone timeout)
    makeField(
      'f-rx2-canid',
      'canif-rx2',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanId',
      'integer',
      '0x210',
    ),
    makeField(
      'f-rx2-idtype',
      'canif-rx2',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_CAN',
    ),
    makeField(
      'f-rx2-dlc',
      'canif-rx2',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduDataLength',
      'integer',
      '8',
    ),
    makeRefField(
      'f-rx2-pduref',
      'canif-rx2',
      '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduRef',
      'pdu-rx2',
      '/Config/EcuC/RxTimeoutPdu',
    ),
    makeRefField(
      'f-rx2-compdu',
      'com-pdu-rx2',
      '/AUTOSAR/EcucDefs/Com/ComPduIdRef',
      'pdu-rx2',
      '/Config/EcuC/RxTimeoutPdu',
    ),
    makeRefField(
      'f-rx2-sigref',
      'com-pdu-rx2',
      '/AUTOSAR/EcucDefs/Com/ComIPduSignalRef',
      'sig-rx2',
      '/Config/Com/ComConfig/SigTimeout',
    ),
    makeField(
      'f-rx2-pos',
      'sig-rx2',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-rx2-size',
      'sig-rx2',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-rx2-end',
      'sig-rx2',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'LITTLE_ENDIAN',
      { enumeration: ENDIAN_ENUM },
    ),
    makeField(
      'f-rx2-type',
      'sig-rx2',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'UINT16',
      { enumeration: SIGNAL_TYPE_ENUM },
    ),
    makeField(
      'f-rx2-timeout',
      'sig-rx2',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTimeout',
      'float',
      standaloneTimeoutSeconds,
      {
        unit: 's',
        lowerMultiplicity: 0,
      },
    ),

    // Frame 3 (TX FD 64B with 12-byte UINT8_N)
    makeField(
      'f-txfd-canid',
      'canif-txfd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfTxPduCanId',
      'integer',
      '0x310',
    ),
    makeField(
      'f-txfd-idtype',
      'canif-txfd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfTxPduCanIdType',
      'enumeration',
      'STANDARD_FD_CAN',
    ),
    makeField(
      'f-txfd-dlc',
      'canif-txfd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfTxPduDataLength',
      'integer',
      '64',
    ),
    makeRefField(
      'f-txfd-pduref',
      'canif-txfd',
      '/AUTOSAR/EcucDefs/CanIf/CanIfTxPduRef',
      'pdu-txfd',
      '/Config/EcuC/TxFdPdu',
    ),
    makeRefField(
      'f-txfd-compdu',
      'com-pdu-txfd',
      '/AUTOSAR/EcucDefs/Com/ComPduIdRef',
      'pdu-txfd',
      '/Config/EcuC/TxFdPdu',
    ),
    makeRefField(
      'f-txfd-sigref',
      'com-pdu-txfd',
      '/AUTOSAR/EcucDefs/Com/ComIPduSignalRef',
      'sig-fd-bytes',
      '/Config/Com/ComConfig/FdPayload',
    ),
    makeField(
      'f-txfd-period',
      'com-txmode',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComTxIPdu/ComTxModeTrue/ComTxMode/ComTxModeTimePeriod',
      'float',
      txPeriodSeconds,
      { unit: 's' },
    ),
    makeField(
      'f-fdbytes-pos',
      'sig-fd-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '64',
    ),
    makeField(
      'f-fdbytes-len',
      'sig-fd-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalLength',
      'integer',
      fdArrayLength,
      { lowerMultiplicity: 0 },
    ),
    makeField(
      'f-fdbytes-end',
      'sig-fd-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
      'enumeration',
      'OPAQUE',
      { enumeration: ENDIAN_ENUM },
    ),
    makeField(
      'f-fdbytes-type',
      'sig-fd-bytes',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
      'enumeration',
      'UINT8_N',
      { enumeration: SIGNAL_TYPE_ENUM },
    ),
  ];

  return {
    workspaceEpoch: 'ep-932',
    inputFingerprint: 'fp-932',
    definitionFingerprint: 'def-932',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/tmp/ComTypesTest/workbench-project.json',
    sources: [
      { sourceId: 's1', path: '/tmp/ComTypesTest/ecuc.arxml', readonly: false, sha256: '1' },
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
}

function makeController(projectionOptions = {}, overrides = {}) {
  return withCommands({
    ...initialState(),
    workspace: {
      name: 'ComTypesTest',
      dirty: false,
      integrationCandidate: true,
      files: [],
      issues: [],
    },
    native: true,
    disabled: false,
    projection: makeProjection(projectionOptions),
    integrationInspection: null,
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

test('bitLayout supports OPAQUE byte arrays (>64b CAN FD) and byte-aligned free-bit search', () => {
  expect(endianFromLexeme('OPAQUE')).toBe('Opaque');
  expect(endianFromLexeme('opaque')).toBe('Opaque');

  // 3-byte UINT8_N at startBit 40 -> bits 40..63 without MSB/LSB markers
  const opaque3B = computeSignalBitIndices({ startBit: 40, bitLength: 24, endian: 'Opaque' });
  expect(opaque3B).toHaveLength(24);
  expect(opaque3B[0].absBit).toBe(40);
  expect(opaque3B[23].absBit).toBe(63);
  expect(opaque3B.every((c) => !c.isLsb && !c.isMsb)).toBe(true);

  // 12-byte (96-bit) CAN FD UINT8_N must NOT be truncated at 64 bits
  const opaque12B = computeSignalBitIndices({ startBit: 64, bitLength: 96, endian: 'Opaque' });
  expect(opaque12B).toHaveLength(96);
  expect(opaque12B[0].absBit).toBe(64);
  expect(opaque12B[95].absBit).toBe(159);

  const fdAnalysis = analyzeFrameBitLayout(64, [
    {
      id: 'fd-arr',
      name: 'FdPayload',
      startBit: 64,
      bitLength: 96,
      endian: 'Opaque',
      byteAligned: true,
    },
  ]);
  expect(fdAnalysis.overlaps).toHaveLength(0);
  expect(fdAnalysis.overflows).toHaveLength(0);
  for (let byte = 8; byte < 20; byte++) {
    expect(fdAnalysis.emptyBytes.has(byte)).toBe(false);
  }
  expect(fdAnalysis.emptyBytes.has(7)).toBe(true);
  expect(fdAnalysis.emptyBytes.has(20)).toBe(true);

  // Next free startBit for a byte-aligned OPAQUE signal overlapping bits 0..11 must snap to Byte 2 (bit 16), not bit 12
  expect(
    findNextFreeStartBit(
      8,
      [
        { id: 's-other', name: 'Other', startBit: 0, bitLength: 12, endian: 'Intel' },
        {
          id: 's-arr',
          name: 'Bytes',
          startBit: 0,
          bitLength: 16,
          endian: 'Opaque',
          byteAligned: true,
        },
      ],
      's-arr',
    ),
  ).toBe(16);
});

test('ComTimeout and ComTxModeTimePeriod always convert AUTOSAR seconds to milliseconds (0.25s, 10s, 15s)', () => {
  for (const [seconds, expectedMs] of [
    ['0.25', 250],
    ['10', 10000],
    ['15', 15000],
  ]) {
    const proj = makeProjection({
      standaloneTimeoutSeconds: seconds,
      rxTimeoutSeconds: seconds,
      txPeriodSeconds: seconds,
    });
    const model = buildCommunicationModel(proj, null, [], new Map(), null);

    const standaloneFrame = model.frames.find((f) => f.id === 'canif-rx2');
    expect(standaloneFrame.signals[0].timeoutMs).toBe(expectedMs);
    expect(standaloneFrame.periodText).toBe(`T: ${expectedMs} ms`);

    // ComSignalGroup.ComTimeout propagates to members and frame periodText
    const groupedFrame = model.frames.find((f) => f.id === 'canif-rx-grp');
    expect(groupedFrame.signals.every((s) => s.timeoutMs === expectedMs)).toBe(true);
    expect(groupedFrame.periodText).toBe(`T: ${expectedMs} ms`);

    // ComTxModeTimePeriod > 10s also converts seconds -> ms cleanly
    const txFdFrame = model.frames.find((f) => f.id === 'canif-txfd');
    expect(txFdFrame.periodText).toBe(`${expectedMs} ms`);
    expect(formatSecondsOrMs(seconds)).toBe(`${expectedMs} ms`);
  }

  // ComTimeout = 0 disables timeout monitoring
  const zeroModel = buildCommunicationModel(
    makeProjection({ standaloneTimeoutSeconds: '0' }),
    null,
    [],
    new Map(),
    null,
  );
  const zeroFrame = zeroModel.frames.find((f) => f.id === 'canif-rx2');
  expect(zeroFrame.signals[0].timeoutMs).toBeNull();
  expect(zeroFrame.periodText).toBe('—');

  // Staged ComTimeout change in seconds updates display immediately in ms
  const stagedProj = makeProjection({ standaloneTimeoutSeconds: '0.25' });
  const stagedChange = {
    op: 'set-value',
    changeId: 'f-rx2-timeout',
    field: { kind: 'existing', fieldId: 'f-rx2-timeout' },
    expected: { state: 'explicit', value: { kind: 'float', lexeme: '0.25' } },
    value: { state: 'explicit', value: { kind: 'float', lexeme: '12.5' } },
  };
  const stagedModel = buildCommunicationModel(stagedProj, null, [stagedChange], new Map(), null);
  const stagedFrame = stagedModel.frames.find((f) => f.id === 'canif-rx2');
  expect(stagedFrame.signals[0].timeoutMs).toBe(12500);
  expect(stagedFrame.periodText).toBe('T: 12500 ms');
  expect(stagedFrame.staged).toBe(true);
});

test('buildCommunicationModel projects ComSignalGroup/ComGroupSignal, FLOAT32 default 32b, and UINT8_N ComSignalLength * 8', () => {
  const model = buildCommunicationModel(makeProjection(), null, [], new Map(), null);
  const groupedFrame = model.frames.find((f) => f.id === 'canif-rx-grp');
  expect(groupedFrame).toBeTruthy();
  expect(groupedFrame.signalGroups).toEqual([
    {
      id: 'com-grp',
      name: 'RxRecordGroup',
      path: '/Config/Com/ComConfig/RxRecordGroup',
      memberIds: ['gsig-flag', 'gsig-load', 'gsig-bytes'],
    },
  ]);
  expect(groupedFrame.signals).toHaveLength(3);
  expect(groupedFrame.analysis.overlaps).toHaveLength(0);
  expect(groupedFrame.analysis.overflows).toHaveLength(0);

  const [flag, load, bytes] = groupedFrame.signals;
  expect(flag).toMatchObject({
    name: 'Flag',
    startBit: 0,
    bitLength: 1,
    endian: 'Intel',
    isByteArray: false,
    signalGroupName: 'RxRecordGroup',
  });
  expect(load).toMatchObject({
    name: 'Load',
    startBit: 15,
    bitLength: 32,
    endian: 'Motorola',
    isByteArray: false,
    signalTypeLexeme: 'FLOAT32',
    signalGroupName: 'RxRecordGroup',
  });
  expect(bytes).toMatchObject({
    name: 'Bytes',
    startBit: 40,
    bitLength: 24,
    byteLength: 3,
    endian: 'Opaque',
    isByteArray: true,
    byteAligned: true,
    signalTypeLexeme: 'UINT8_N',
    signalGroupName: 'RxRecordGroup',
  });

  // 64B CAN FD frame with 12-byte (96-bit) UINT8_N signal
  const txFdFrame = model.frames.find((f) => f.id === 'canif-txfd');
  expect(txFdFrame.signals[0]).toMatchObject({
    name: 'FdPayload',
    startBit: 64,
    bitLength: 96,
    byteLength: 12,
    endian: 'Opaque',
    isByteArray: true,
  });
  expect(txFdFrame.analysis.overlaps).toHaveLength(0);
  expect(txFdFrame.analysis.overflows).toHaveLength(0);
});

test('CommunicationView renders FLOAT32, UINT8_N (ComSignalLength + OPAQUE), ComSignalGroup badges, and R24-11 editing constraints with zero native selects', () => {
  const c = makeController({ rxTimeoutSeconds: '15' });
  const view = render(React.createElement(CommunicationView, { controller: c }));

  // Redline: zero native <select> elements
  expect(view.container.querySelectorAll('select')).toHaveLength(0);

  // Frame table preserves 8 columns and shows 15000 ms timeout (not 15 ms)
  const frameRow = view.container.querySelector('[data-frame-row="canif-rx-grp"]');
  expect(frameRow.textContent).toContain('T: 15000 ms');

  // Signals table strictly preserves 8-column progressive disclosure layout
  const sigHeaders = view.container.querySelectorAll('.comm-signals-table thead th');
  expect(sigHeaders).toHaveLength(8);

  // Frame subheader displays ComSignalGroup summary badge
  expect(view.getByTestId('comm-frame-groups-badge').textContent).toContain('RxRecordGroup');

  // All 3 grouped members carry ComSignalGroup badge inside name cell
  expect(view.container.querySelectorAll('[data-signal-group-badge="RxRecordGroup"]')).toHaveLength(
    3,
  );

  // FLOAT32 member (absent ComBitSize) displays 32-bit width & Float32 label
  const loadRow = view.container.querySelector('[data-signal-row="gsig-load"]');
  expect(loadRow.textContent).toContain('32');
  expect(loadRow.textContent).toContain('Float32');
  expect(loadRow.textContent).toContain('Motorola (BE)');

  // UINT8_N member displays ComSignalLength=3 B, locked OPAQUE endianness, Byte 5–7 position, and step=8 startBit
  const bytesRow = view.container.querySelector('[data-signal-row="gsig-bytes"]');
  expect(bytesRow.textContent).toContain('Uint8_N');
  expect(bytesRow.textContent).toContain('Opaque');
  expect(bytesRow.textContent).toContain('Byte 5–7');

  const bytesStartInput = view.container.querySelector('[data-field-id="f-bytes-pos"]');
  expect(bytesStartInput.getAttribute('step')).toBe('8');

  const bytesLenInput = view.container.querySelector('[data-field-id="f-bytes-len"]');
  expect(bytesLenInput.value).toBe('3');
  fireEvent.change(bytesLenInput, { target: { value: '2' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-bytes-len',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '2' } },
    }),
  );

  // OPAQUE endianness trigger is locked per R24-11 for UINT8_N
  const bytesEndianTrigger = view.container.querySelector('[data-field-id="f-bytes-end"]');
  expect(bytesEndianTrigger.disabled).toBe(true);

  // Overview renders 24 ticks for Bytes (bits 40..63), tagged with group; local ruler focuses Byte 5 on click
  const bytesTicks = Array.from(view.container.querySelectorAll('[data-tick-signal="gsig-bytes"]'));
  expect(bytesTicks).toHaveLength(24);
  const bytesBitIndices = bytesTicks
    .map((el) => Number(el.getAttribute('data-tick-bit')))
    .sort((a, b) => a - b);
  expect(bytesBitIndices).toEqual(Array.from({ length: 24 }, (_, i) => 40 + i));
  expect(bytesTicks[0].getAttribute('data-tick-group')).toBe('RxRecordGroup');

  // Legend displays 40+24b OPAQUE and group tag
  const legendText = view.container.querySelector('.bitgrid-legend').textContent;
  expect(legendText).toContain('40+24b OPAQUE');
  expect(legendText).toContain('RxRecordGroup');

  // Selecting Bytes focuses Byte 5 in local ruler with neutral dot marker & highlights sibling ComSignalGroup members
  fireEvent.click(bytesRow);
  const bytesCells = Array.from(view.container.querySelectorAll('[data-bit-signal="gsig-bytes"]'));
  expect(bytesCells).toHaveLength(8);
  expect(bytesCells[0].getAttribute('data-bit-group')).toBe('RxRecordGroup');
  expect(bytesCells[0].textContent).toContain('·');
  expect(bytesCells[0].textContent).not.toContain('M');
  expect(bytesCells[0].textContent).not.toContain('L');
  expect(bytesCells[0].className).toContain('sig-selected');
  expect(view.container.querySelector('[data-tick-signal="gsig-load"]').className).toContain(
    'is-group-peer',
  );
  expect(view.container.querySelector('[data-tick-signal="gsig-flag"]').className).toContain(
    'is-group-peer',
  );

  // Switch local ruler to Byte 0 and verify sibling group cells carry .sig-group-peer
  fireEvent.click(view.getByTestId('bit-overview-byte-0'));
  expect(view.container.querySelector('[data-bit-signal="gsig-flag"]').className).toContain(
    'sig-group-peer',
  );

  // Clicking empty bit 3 (Byte 0, b3) while UINT8_N Bytes is selected snaps ComBitPosition to Byte 0 boundary (0)
  c.stageChange.mockClear();
  const emptyBit3 = view.container.querySelector('[data-bit-index="3"]');
  fireEvent.click(emptyBit3);
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-bytes-pos',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
    }),
  );
});

test('CommunicationView filters frames by ComSignalGroup name and renders 64B CAN FD UINT8_N (>64b) bit grid', () => {
  const c = makeController({ rxTimeoutSeconds: '15' });
  const view = render(React.createElement(CommunicationView, { controller: c }));

  // Searching by ComSignalGroup name filters frame table
  const searchInput = view.getByPlaceholderText(translate('editor.comm.searchPlaceholder'));
  fireEvent.change(searchInput, { target: { value: 'RxRecordGroup' } });
  expect(view.container.querySelectorAll('[data-frame-row]')).toHaveLength(1);
  expect(view.container.querySelector('[data-frame-row="canif-rx-grp"]')).toBeTruthy();

  // Clear search and select 64B CAN FD frame -> 12-byte UINT8_N renders all 96 overview ticks (64..159) + Byte 8 local ruler
  fireEvent.change(searchInput, { target: { value: '' } });
  fireEvent.click(view.container.querySelector('[data-frame-row="canif-txfd"]'));
  expect(view.container.querySelectorAll('[data-byte-index]')).toHaveLength(64);
  const fdTicks = Array.from(view.container.querySelectorAll('[data-tick-signal="sig-fd-bytes"]'));
  expect(fdTicks).toHaveLength(96);
  const fdBitIndices = fdTicks
    .map((el) => Number(el.getAttribute('data-tick-bit')))
    .sort((a, b) => a - b);
  expect(fdBitIndices).toEqual(Array.from({ length: 96 }, (_, i) => 64 + i));
  const localFdCells = Array.from(
    view.container.querySelectorAll('[data-bit-signal="sig-fd-bytes"]'),
  );
  expect(localFdCells).toHaveLength(8);
  expect(
    localFdCells.map((el) => Number(el.getAttribute('data-bit-index'))).sort((a, b) => a - b),
  ).toEqual([64, 65, 66, 67, 68, 69, 70, 71]);
});

test('CommunicationView enforces R24-11 pairing when switching signal types between UINT8_N, FLOAT32, and BOOLEAN', () => {
  const c = makeController({ rxTimeoutSeconds: '15' });
  const view = render(React.createElement(CommunicationView, { controller: c }));

  // Switching Bytes from UINT8_N -> FLOAT32 stages ComSignalType=FLOAT32, LITTLE_ENDIAN, ComBitSize=32, and clears ComSignalLength
  const bytesTypeTrigger = view.container.querySelector('[data-field-id="f-bytes-type"]');
  chooseSelectOption(bytesTypeTrigger, 'Float32');
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-bytes-type',
      value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'FLOAT32' } },
    }),
  );
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-bytes-end',
      value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'LITTLE_ENDIAN' } },
    }),
  );
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-bytes-len',
      value: { state: 'absent' },
    }),
  );
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-bytes-size',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '32' } },
    }),
  );

  // Switching Flag (BOOLEAN, LITTLE_ENDIAN, ComBitSize=1) -> UINT8_N enforces OPAQUE + ComSignalLength=1 + clears ComBitSize
  c.stageChange.mockClear();
  const flagTypeTrigger = view.container.querySelector('[data-field-id="f-flag-type"]');
  chooseSelectOption(flagTypeTrigger, 'Uint8_N');
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-flag-type',
      value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'UINT8_N' } },
    }),
  );
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-flag-end',
      value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'OPAQUE' } },
    }),
  );
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-flag-len',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '1' } },
    }),
  );
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-flag-size',
      value: { state: 'absent' },
    }),
  );
});

test('CommunicationView flags misaligned UINT8_N start bit and non-OPAQUE endianness for repair', () => {
  const c = makeController({ bytesStartBit: '42', bytesLength: '2', bytesEndian: 'LITTLE_ENDIAN' });
  const view = render(React.createElement(CommunicationView, { controller: c }));

  const bytesRow = view.container.querySelector('[data-signal-row="gsig-bytes"]');
  expect(bytesRow.className).toContain('row-error');
  expect(bytesRow.textContent).toContain(translate('editor.comm.statusUnaligned'));

  // Non-OPAQUE endianness on UINT8_N remains editable so the user can repair it to Opaque
  const endianTrigger = view.container.querySelector('[data-field-id="f-bytes-end"]');
  expect(endianTrigger.disabled).toBe(false);
  chooseSelectOption(endianTrigger, 'Opaque');
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      changeId: 'f-bytes-end',
      value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'OPAQUE' } },
    }),
  );
});
