import { expect, test } from 'vitest';
import { buildCanMatrix, buildStackNodes } from '../src/features/editing/canOverview';
import { groupedObjectTree } from '../src/features/project/projectGroups';
import { parseCanIfIdType } from '../src/shared/canIdType';

test('buildStackNodes orders communication and auxiliary AUTOSAR modules with error counts', () => {
  const objects = [
    {
      objectId: 'can',
      parentId: null,
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      shortName: 'Can',
      definitionId: '/AUTOSAR/EcucDefs/Can',
    },
    {
      objectId: 'com',
      parentId: null,
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      shortName: 'Com',
      definitionId: '/AUTOSAR/EcucDefs/Com',
    },
    {
      objectId: 'canif',
      parentId: null,
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      shortName: 'CanIf',
      definitionId: '/AUTOSAR/EcucDefs/CanIf',
    },
    {
      objectId: 'tx',
      parentId: 'canif',
      kind: 'ECUC-CONTAINER-VALUE',
      shortName: 'TxPdu_Speed',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    },
    {
      objectId: 'os',
      parentId: null,
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      shortName: 'Os',
      definitionId: '/AUTOSAR/EcucDefs/Os',
    },
  ];
  const tree = groupedObjectTree(objects);
  const marks = new Map([['canif', { errors: 2, warnings: 0, modified: true, unapplied: false }]]);
  const stack = buildStackNodes(tree, marks);
  expect(stack.comm.map((n) => n.module)).toEqual(['Com', 'CanIf', 'Can']);
  expect(stack.comm[1]).toMatchObject({
    module: 'CanIf',
    containerCount: 1,
    errors: 2,
    modified: true,
  });
  expect(stack.aux.map((n) => n.module)).toEqual(['Os']);
});

test('buildCanMatrix extracts real CanIf TX/RX PDUs and formats hex CAN IDs', () => {
  const projection = {
    objects: [
      {
        objectId: 'tx1',
        parentId: 'init',
        kind: 'ECUC-CONTAINER-VALUE',
        shortName: 'TxPdu_VehicleSpeed',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
      },
      {
        objectId: 'rx1',
        parentId: 'init',
        kind: 'ECUC-CONTAINER-VALUE',
        shortName: 'RxPdu_WheelTicks',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      },
    ],
    fields: [
      {
        fieldId: 'f1',
        objectId: 'tx1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '288' } },
        defaultValue: null,
      },
      {
        fieldId: 'f2',
        objectId: 'tx1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduDlc',
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
        defaultValue: null,
      },
      {
        fieldId: 'f3',
        objectId: 'tx1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanIdType',
        current: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'STANDARD_FD_CAN' } },
        defaultValue: null,
      },
      {
        fieldId: 'f4',
        objectId: 'rx1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '0x204' } },
        defaultValue: null,
      },
    ],
  };
  const marks = new Map([['tx1', { errors: 1, warnings: 0, modified: false, unapplied: false }]]);
  const rows = buildCanMatrix(projection, marks, null);
  expect(rows).toEqual([
    {
      id: 'tx1',
      objectId: 'tx1',
      name: 'TxPdu_VehicleSpeed',
      canId: '0x120',
      direction: 'TX',
      payload: 'FD · 8 B',
      period: '—',
      errors: 1,
      modified: false,
    },
    {
      id: 'rx1',
      objectId: 'rx1',
      name: 'RxPdu_WheelTicks',
      canId: '0x204',
      direction: 'RX',
      payload: '—',
      period: '—',
      errors: 0,
      modified: false,
    },
  ]);
});

test('buildCanMatrix classifies STANDARD_NO_FD_CAN, EXTENDED_NO_FD_CAN, STANDARD_FD_CAN, EXTENDED_FD_CAN, and dual-accept RX STANDARD_CAN consistently with parseCanIfIdType', () => {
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
  expect(parseCanIfIdType('STANDARD_FD_CAN', false)).toEqual({
    isFd: true,
    isExtended: false,
    acceptsFd: false,
  });
  expect(parseCanIfIdType('EXTENDED_FD_CAN', true)).toEqual({
    isFd: true,
    isExtended: true,
    acceptsFd: false,
  });
  expect(parseCanIfIdType('STANDARD_CAN', true)).toEqual({
    isFd: false,
    isExtended: false,
    acceptsFd: true,
  });

  const makePdu = (objectId, shortName, isRx, path) => ({
    objectId,
    parentId: 'init',
    path,
    kind: 'ECUC-CONTAINER-VALUE',
    shortName,
    definitionId: `/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/${isRx ? 'CanIfRxPduCfg' : 'CanIfTxPduCfg'}`,
  });
  const makeField = (fieldId, objectId, isRx, param, lexeme, kind = 'enumeration') => ({
    fieldId,
    objectId,
    definitionId: `/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/${isRx ? 'CanIfRxPduCfg' : 'CanIfTxPduCfg'}/${param}`,
    current: { state: 'explicit', value: { kind, lexeme } },
    defaultValue: null,
  });

  const projection = {
    objects: [
      makePdu('rx-std-no-fd', 'RxStdNoFd', true, '/Config/CanIf/RxStdNoFd'),
      makePdu('rx-std-no-fd-nodlc', 'RxStdNoFdNoDlc', true, '/Config/CanIf/RxStdNoFdNoDlc'),
      makePdu('rx-ext-no-fd', 'RxExtNoFd', true, '/Config/CanIf/RxExtNoFd'),
      makePdu('tx-std-fd', 'TxStdFd', false, '/Config/CanIf/TxStdFd'),
      makePdu('rx-ext-fd', 'RxExtFd', true, '/Config/CanIf/RxExtFd'),
      makePdu('tx-ext-fd-nodlc', 'TxExtFdNoDlc', false, '/Config/CanIf/TxExtFdNoDlc'),
      makePdu('rx-dual-std', 'RxDualStd', true, '/Config/CanIf/RxDualStd'),
      makePdu('tx-std-plan-dlc', 'TxStdPlanDlc', false, '/Config/CanIf/TxStdPlanDlc'),
    ],
    fields: [
      makeField('f1', 'rx-std-no-fd', true, 'CanIfRxPduCanId', '0x200', 'integer'),
      makeField('f2', 'rx-std-no-fd', true, 'CanIfRxPduCanIdType', 'STANDARD_NO_FD_CAN'),
      makeField('f3', 'rx-std-no-fd', true, 'CanIfRxPduDataLength', '8', 'integer'),

      makeField('f4', 'rx-std-no-fd-nodlc', true, 'CanIfRxPduCanId', '0x201', 'integer'),
      makeField('f5', 'rx-std-no-fd-nodlc', true, 'CanIfRxPduCanIdType', 'STANDARD_NO_FD_CAN'),

      makeField('f6', 'rx-ext-no-fd', true, 'CanIfRxPduCanId', '0x18FF50E5', 'integer'),
      makeField('f7', 'rx-ext-no-fd', true, 'CanIfRxPduCanIdType', 'EXTENDED_NO_FD_CAN'),
      makeField('f8', 'rx-ext-no-fd', true, 'CanIfRxPduDataLength', '8', 'integer'),

      makeField('f9', 'tx-std-fd', false, 'CanIfTxPduCanId', '0x100', 'integer'),
      makeField('f10', 'tx-std-fd', false, 'CanIfTxPduCanIdType', 'STANDARD_FD_CAN'),
      makeField('f11', 'tx-std-fd', false, 'CanIfTxPduDataLength', '16', 'integer'),

      makeField('f12', 'rx-ext-fd', true, 'CanIfRxPduCanId', '0x18DA10F1', 'integer'),
      makeField('f13', 'rx-ext-fd', true, 'CanIfRxPduCanIdType', 'EXTENDED_FD_CAN'),
      makeField('f14', 'rx-ext-fd', true, 'CanIfRxPduDataLength', '64', 'integer'),

      makeField('f15', 'tx-ext-fd-nodlc', false, 'CanIfTxPduCanId', '0x18DA10F2', 'integer'),
      makeField('f16', 'tx-ext-fd-nodlc', false, 'CanIfTxPduCanIdType', 'EXTENDED_FD_CAN'),

      makeField('f17', 'rx-dual-std', true, 'CanIfRxPduCanId', '0x320', 'integer'),
      makeField('f18', 'rx-dual-std', true, 'CanIfRxPduCanIdType', 'STANDARD_CAN'),
      makeField('f19', 'rx-dual-std', true, 'CanIfRxPduDataLength', '8', 'integer'),

      makeField('f20', 'tx-std-plan-dlc', false, 'CanIfTxPduCanId', '0x321', 'integer'),
      makeField('f21', 'tx-std-plan-dlc', false, 'CanIfTxPduCanIdType', 'STANDARD_CAN'),
    ],
  };

  const inspection = {
    description: {
      signals: [
        {
          canIfPdu: '/Config/CanIf/TxStdPlanDlc',
          dlc: 4,
          fd: false,
          extended: false,
          acceptsFd: false,
        },
      ],
    },
  };

  const rows = buildCanMatrix(projection, new Map(), inspection);
  expect(rows.map((r) => [r.name, r.direction, r.canId, r.payload])).toEqual([
    ['RxStdNoFd', 'RX', '0x200', '8 B'],
    ['RxStdNoFdNoDlc', 'RX', '0x201', '—'],
    ['RxExtNoFd', 'RX', '0x18FF50E5', '8 B'],
    ['TxStdFd', 'TX', '0x100', 'FD · 16 B'],
    ['RxExtFd', 'RX', '0x18DA10F1', 'FD · 64 B'],
    ['TxExtFdNoDlc', 'TX', '0x18DA10F2', 'CAN FD'],
    ['RxDualStd', 'RX', '0x320', '8 B'],
    ['TxStdPlanDlc', 'TX', '0x321', '4 B'],
  ]);
});
