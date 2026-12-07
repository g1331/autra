import { expect, test } from 'vitest';
import { buildCanMatrix, buildStackNodes } from '../src/features/editing/canOverview';
import { groupedObjectTree } from '../src/features/project/projectGroups';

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
