// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage } from '../src/i18n';
import { CommunicationView } from '../src/features/views/CommunicationView';
import {
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildNetworkManagementModel,
  executeModuleNavigation,
  resolveModuleNavigation,
} from '../src/features/views/model';
import { mockController, mockProjection, mockWorkspace } from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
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

function makeField(fieldId, objectId, defName, kind, lexeme) {
  return {
    fieldId,
    objectId,
    definitionId: defName,
    elementKind:
      kind === 'string' || kind === 'enumeration'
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
    current: { state: 'explicit', value: { kind, lexeme: String(lexeme) } },
    reference: null,
    linkedEdit: null,
  };
}

function makeRef(fieldId, objectId, defName, rawPath, targetId) {
  return {
    fieldId,
    objectId,
    definitionId: defName,
    elementKind: 'ECUC-REFERENCE-VALUE',
    kind: 'reference',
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
    current: { state: 'absent' },
    reference: {
      state: 'explicit',
      rawPath,
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'existing', objectId: targetId },
    },
    linkedEdit: null,
  };
}

function buildOsekNmDualProjection({
  ch0Name = 'CanCh0',
  ch1Name = 'CanCh1',
  nodeId = '1',
  baseId = '1024',
  txCanId = '1025',
  rxIdType = 'STANDARD_CAN',
  txIdType = 'STANDARD_CAN',
  rxRangeLower = '1024',
  rxRangeUpper = '1279',
  rxFilterMode = 'range',
  rxMaskCanId = '1024',
  rxMaskValue = '1792',
  nmGenericPrefix = 'OsekNm',
  includeNmGenericBusCfg = true,
  includeCanId32Meta = false,
  canIfMetaDataSupport = false,
  tTyp = '0.08',
  tMax = '0.26',
  tError = '1.0',
  tWaitBusSleep = '1.5',
  genericShutdown = '1.5',
  rxLimit = '4',
  txLimit = '8',
  userDataInit = '255',
  passive = false,
  userData = true,
  comControl = false,
} = {}) {
  const objects = [
    makeObj('mod-can', null, '/Config/Can', 'Can', '/AUTOSAR/EcucDefs/Can', true),
    makeObj(
      'ctrl-0',
      'mod-can',
      `/Config/Can/${ch0Name}`,
      ch0Name,
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj(
      'ctrl-1',
      'mod-can',
      `/Config/Can/${ch1Name}`,
      ch1Name,
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj('mod-canif', null, '/Config/CanIf', 'CanIf', '/AUTOSAR/EcucDefs/CanIf', true),
    makeObj(
      'canif-pub',
      'mod-canif',
      '/Config/CanIf/CanIfPublicCfg',
      'CanIfPublicCfg',
      '/AUTOSAR/EcucDefs/CanIf/CanIfPublicCfg',
    ),
    makeObj(
      'canif-c0',
      'mod-canif',
      '/Config/CanIf/Ctrl0',
      'Ctrl0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    ),
    makeObj(
      'canif-c1',
      'mod-canif',
      '/Config/CanIf/Ctrl1',
      'Ctrl1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    ),
    makeObj('mod-ecuc', null, '/Config/EcuC', 'EcuC', '/AUTOSAR/EcucDefs/EcuC', true),
    makeObj(
      'pdu-osek-rx',
      'mod-ecuc',
      '/Config/EcuC/OsekRxPdu',
      'OsekRxPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
    ),
    makeObj(
      'pdu-osek-tx',
      'mod-ecuc',
      '/Config/EcuC/OsekTxPdu',
      'OsekTxPdu',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
    ),
    makeObj(
      'canif-osek-rx',
      'mod-canif',
      '/Config/CanIf/OsekRx',
      'OsekRx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    ...(rxFilterMode === 'range'
      ? [
          makeObj(
            'canif-osek-range',
            'canif-osek-rx',
            '/Config/CanIf/OsekRx/Range',
            'Range',
            '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdRange',
          ),
        ]
      : []),
    ...(includeCanId32Meta
      ? [
          makeObj(
            'meta-type-canid32',
            'mod-ecuc',
            '/Config/EcuC/MetaDataType_CAN_ID_32',
            'MetaDataType_CAN_ID_32',
            '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/MetaDataType',
          ),
          makeObj(
            'meta-item-canid32',
            'meta-type-canid32',
            '/Config/EcuC/MetaDataType_CAN_ID_32/CanId32',
            'CanId32',
            '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/MetaDataType/MetaDataItem',
          ),
        ]
      : []),
    makeObj(
      'canif-osek-tx',
      'mod-canif',
      '/Config/CanIf/OsekTx',
      'OsekTx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    ),
    makeObj('mod-comm', null, '/Config/ComM', 'ComM', '/AUTOSAR/EcucDefs/ComM', true),
    makeObj(
      'comm-0',
      'mod-comm',
      '/Config/ComM/ComMCh0',
      'ComMCh0',
      '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
    ),
    makeObj(
      'comm-0-nm',
      'comm-0',
      '/Config/ComM/ComMCh0/Nm',
      'Nm',
      '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement',
    ),
    makeObj(
      'comm-1',
      'mod-comm',
      '/Config/ComM/ComMCh1',
      'ComMCh1',
      '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
    ),
    makeObj(
      'comm-1-nm',
      'comm-1',
      '/Config/ComM/ComMCh1/Nm',
      'Nm',
      '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement',
    ),
    makeObj('mod-cansm', null, '/Config/CanSM', 'CanSM', '/AUTOSAR/EcucDefs/CanSM', true),
    makeObj(
      'cansm-0',
      'mod-cansm',
      '/Config/CanSM/Net0',
      'Net0',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
    ),
    makeObj(
      'cansm-0-ctrl',
      'cansm-0',
      '/Config/CanSM/Net0/Ctrl',
      'Ctrl',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
    ),
    makeObj(
      'cansm-1',
      'mod-cansm',
      '/Config/CanSM/Net1',
      'Net1',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
    ),
    makeObj(
      'cansm-1-ctrl',
      'cansm-1',
      '/Config/CanSM/Net1/Ctrl',
      'Ctrl',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
    ),
    makeObj('mod-nm', null, '/Config/Nm', 'Nm', '/AUTOSAR/EcucDefs/Nm', true),
    makeObj(
      'nm-ch-0',
      'mod-nm',
      '/Config/Nm/NmCh0',
      'NmCh0',
      '/AUTOSAR/EcucDefs/Nm/NmChannelConfig',
    ),
    makeObj(
      'nm-ch-0-std',
      'nm-ch-0',
      '/Config/Nm/NmCh0/Std',
      'Std',
      '/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmStandardBusNmConfig',
    ),
    makeObj(
      'nm-ch-1',
      'mod-nm',
      '/Config/Nm/NmCh1',
      'NmCh1',
      '/AUTOSAR/EcucDefs/Nm/NmChannelConfig',
    ),
    ...(includeNmGenericBusCfg
      ? [
          makeObj(
            'nm-ch-1-gen',
            'nm-ch-1',
            '/Config/Nm/NmCh1/Gen',
            'Gen',
            '/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmGenericBusNmConfig',
          ),
        ]
      : []),
    makeObj('mod-cannm', null, '/Config/CanNm', 'CanNm', '/AUTOSAR/EcucDefs/CanNm', true),
    makeObj(
      'cannm-global',
      'mod-cannm',
      '/Config/CanNm/Global',
      'Global',
      '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig',
    ),
    makeObj(
      'cannm-ch-0',
      'cannm-global',
      '/Config/CanNm/Global/Ch0',
      'Ch0',
      '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig',
    ),
    makeObj('mod-oseknm', null, '/Config/OsekNm', 'OsekNm', '/AUTOSAR_Autra/EcucDefs/OsekNm', true),
    makeObj(
      'oseknm-global',
      'mod-oseknm',
      '/Config/OsekNm/Global',
      'Global',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig',
    ),
    makeObj(
      'oseknm-ch-1',
      'oseknm-global',
      '/Config/OsekNm/Global/Ch1',
      'Ch1',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig',
    ),
    makeObj(
      'oseknm-ch-1-rx',
      'oseknm-ch-1',
      '/Config/OsekNm/Global/Ch1/Rx',
      'Rx',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmRxPdu',
    ),
    makeObj(
      'oseknm-ch-1-tx',
      'oseknm-ch-1',
      '/Config/OsekNm/Global/Ch1/Tx',
      'Tx',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig/OsekNmTxPdu',
    ),
  ];

  const fields = [
    makeRef('r-canif-c0', 'canif-c0', 'CanIfCtrlCanCtrlRef', `/Config/Can/${ch0Name}`, 'ctrl-0'),
    makeRef('r-canif-c1', 'canif-c1', 'CanIfCtrlCanCtrlRef', `/Config/Can/${ch1Name}`, 'ctrl-1'),
    makeRef(
      'r-cansm0-comm',
      'cansm-0',
      'CanSMComMNetworkHandleRef',
      '/Config/ComM/ComMCh0',
      'comm-0',
    ),
    makeRef(
      'r-cansm0-ctrl',
      'cansm-0-ctrl',
      'CanSMControllerId',
      '/Config/CanIf/Ctrl0',
      'canif-c0',
    ),
    makeRef(
      'r-cansm1-comm',
      'cansm-1',
      'CanSMComMNetworkHandleRef',
      '/Config/ComM/ComMCh1',
      'comm-1',
    ),
    makeRef(
      'r-cansm1-ctrl',
      'cansm-1-ctrl',
      'CanSMControllerId',
      '/Config/CanIf/Ctrl1',
      'canif-c1',
    ),
    makeRef('r-nm0-comm', 'nm-ch-0', 'NmComMChannelRef', '/Config/ComM/ComMCh0', 'comm-0'),
    makeRef('r-nm1-comm', 'nm-ch-1', 'NmComMChannelRef', '/Config/ComM/ComMCh1', 'comm-1'),
    makeRef(
      'r-cannm0-comm',
      'cannm-ch-0',
      'CanNmComMNetworkHandleRef',
      '/Config/ComM/ComMCh0',
      'comm-0',
    ),
    makeRef(
      'r-oseknm1-comm',
      'oseknm-ch-1',
      'OsekNmComMNetworkHandleRef',
      '/Config/ComM/ComMCh1',
      'comm-1',
    ),
    makeRef(
      'r-oseknm1-rx',
      'oseknm-ch-1-rx',
      'OsekNmRxPduRef',
      '/Config/EcuC/OsekRxPdu',
      'pdu-osek-rx',
    ),
    makeRef(
      'r-oseknm1-tx',
      'oseknm-ch-1-tx',
      'OsekNmTxPduRef',
      '/Config/EcuC/OsekTxPdu',
      'pdu-osek-tx',
    ),
    makeRef(
      'r-canif-osek-rx',
      'canif-osek-rx',
      'CanIfRxPduRef',
      '/Config/EcuC/OsekRxPdu',
      'pdu-osek-rx',
    ),
    makeRef(
      'r-canif-osek-tx',
      'canif-osek-tx',
      'CanIfTxPduRef',
      '/Config/EcuC/OsekTxPdu',
      'pdu-osek-tx',
    ),
    makeField('f-comm0-bus', 'comm-0', 'ComMBusType', 'enumeration', 'COMM_BUS_TYPE_CAN'),
    makeField('f-comm0-id', 'comm-0', 'ComMChannelId', 'integer', '0'),
    makeField('f-comm0-var', 'comm-0-nm', 'ComMNmVariant', 'enumeration', 'FULL'),
    makeField('f-comm1-bus', 'comm-1', 'ComMBusType', 'enumeration', 'COMM_BUS_TYPE_CAN'),
    makeField('f-comm1-id', 'comm-1', 'ComMChannelId', 'integer', '1'),
    makeField(
      'f-comm1-var',
      'comm-1-nm',
      'ComMNmVariant',
      'enumeration',
      passive ? 'PASSIVE' : 'FULL',
    ),
    makeField('f-cansm0-l1', 'cansm-0', 'CanSMBorTimeL1', 'float', '0.1'),
    makeField('f-cansm1-l1', 'cansm-1', 'CanSMBorTimeL1', 'float', '0.1'),
    makeField('f-nm0-std', 'nm-ch-0-std', 'NmStandardBusType', 'enumeration', 'NM_BUSNM_CANNM'),
    ...(includeNmGenericBusCfg
      ? [
          makeField(
            'f-nm1-prefix',
            'nm-ch-1-gen',
            'NmGenericBusNmPrefix',
            'string',
            nmGenericPrefix,
          ),
          makeField(
            'f-nm1-shut',
            'nm-ch-1-gen',
            'NmGenericBusNmShutdownTime',
            'float',
            genericShutdown,
          ),
        ]
      : []),
    makeField('f-cannm-passive', 'cannm-global', 'CanNmPassiveModeEnabled', 'boolean', 'false'),
    makeField('f-cannm0-node', 'cannm-ch-0', 'CanNmNodeId', 'integer', '16'),
    makeField(
      'f-osek-passive',
      'oseknm-global',
      'OsekNmPassiveModeEnabled',
      'boolean',
      passive ? 'true' : 'false',
    ),
    makeField(
      'f-osek-userdata',
      'oseknm-global',
      'OsekNmUserDataEnabled',
      'boolean',
      userData ? 'true' : 'false',
    ),
    makeField(
      'f-osek-comctrl',
      'oseknm-global',
      'OsekNmComControlEnabled',
      'boolean',
      comControl ? 'true' : 'false',
    ),
    makeField('f-osek-base', 'oseknm-ch-1', 'OsekNmBaseId', 'integer', baseId),
    makeField('f-osek-node', 'oseknm-ch-1', 'OsekNmNodeId', 'integer', nodeId),
    makeField('f-osek-ttyp', 'oseknm-ch-1', 'OsekNmTypTime', 'float', tTyp),
    makeField('f-osek-tmax', 'oseknm-ch-1', 'OsekNmMaxTime', 'float', tMax),
    makeField('f-osek-terr', 'oseknm-ch-1', 'OsekNmErrorTime', 'float', tError),
    makeField('f-osek-twbs', 'oseknm-ch-1', 'OsekNmWaitBusSleepTime', 'float', tWaitBusSleep),
    makeField('f-osek-rxlim', 'oseknm-ch-1', 'OsekNmRxLimit', 'integer', rxLimit),
    makeField('f-osek-txlim', 'oseknm-ch-1', 'OsekNmTxLimit', 'integer', txLimit),
    makeField('f-osek-udinit', 'oseknm-ch-1', 'OsekNmUserDataInitValue', 'integer', userDataInit),
    makeField(
      'f-canif-meta-support',
      'canif-pub',
      'CanIfMetaDataSupport',
      'boolean',
      canIfMetaDataSupport ? 'true' : 'false',
    ),
    ...(includeCanId32Meta
      ? [
          makeRef(
            'r-pdu-osek-rx-meta',
            'pdu-osek-rx',
            'MetaDataTypeRef',
            '/Config/EcuC/MetaDataType_CAN_ID_32',
            'meta-type-canid32',
          ),
          makeField(
            'f-meta-item-type',
            'meta-item-canid32',
            'MetaDataItemType',
            'enumeration',
            'CAN_ID_32',
          ),
          makeField('f-meta-item-len', 'meta-item-canid32', 'MetaDataItemLength', 'integer', '4'),
        ]
      : []),
    makeField(
      'f-canif-osek-rx-type',
      'canif-osek-rx',
      'CanIfRxPduCanIdType',
      'enumeration',
      rxIdType,
    ),
    ...(rxFilterMode === 'range'
      ? [
          makeField(
            'f-canif-osek-rx-low',
            'canif-osek-range',
            'CanIfRxPduCanIdRangeLowerCanId',
            'integer',
            rxRangeLower,
          ),
          makeField(
            'f-canif-osek-rx-high',
            'canif-osek-range',
            'CanIfRxPduCanIdRangeUpperCanId',
            'integer',
            rxRangeUpper,
          ),
        ]
      : rxFilterMode === 'mask'
        ? [
            makeField(
              'f-canif-osek-rx-id',
              'canif-osek-rx',
              'CanIfRxPduCanId',
              'integer',
              rxMaskCanId,
            ),
            makeField(
              'f-canif-osek-rx-mask',
              'canif-osek-rx',
              'CanIfRxPduCanIdMask',
              'integer',
              rxMaskValue,
            ),
          ]
        : []),
    makeField('f-canif-osek-tx-id', 'canif-osek-tx', 'CanIfTxPduCanId', 'integer', txCanId),
    makeField(
      'f-canif-osek-tx-type',
      'canif-osek-tx',
      'CanIfTxPduCanIdType',
      'enumeration',
      txIdType,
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

  return mockProjection({ objects, fields, references });
}

describe('#1077: OsekNm workbench model & CommunicationNmPanel', () => {
  test('buildNetworkManagementModel parses dual-BusNm (CanNm Ch0 + OsekNm Ch1) including NmGenericBusNmConfig and computed TxCanId', () => {
    const projection = buildOsekNmDualProjection();
    const comm = buildCommunicationModel(projection, null, [], new Map(), {});
    const diag = buildDiagnosticsModel(projection, null, []);
    const nm = buildNetworkManagementModel(projection, null, [], comm, diag);

    expect(nm.hasCanNm).toBe(true);
    expect(nm.hasOsekNm).toBe(true);
    expect(nm.canNmCount).toBe(1);
    expect(nm.osekNmCount).toBe(1);

    const ch0 = nm.byChannelId.CanCh0;
    const ch1 = nm.byChannelId.CanCh1;
    expect(ch0.busNmType).toBe('CanNm');
    expect(ch0.canNm).not.toBeNull();
    expect(ch0.osekNm).toBeNull();

    expect(ch1.busNmType).toBe('OsekNm');
    expect(ch1.nmGenericPrefixRaw).toBe('OsekNm');
    expect(ch1.nmGenericShutdownMs).toBe(1500);
    expect(ch1.osekNm).not.toBeNull();
    expect(ch1.osekNm.baseIdDisplay).toBe('0x400');
    expect(ch1.osekNm.nodeIdDisplay).toBe('0x01');
    expect(ch1.osekNm.computedTxCanId).toBe(0x401);
    expect(ch1.osekNm.computedTxCanIdDisplay).toBe('0x401');
    expect(ch1.osekNm.rxFilterKind).toBe('range');
    expect(ch1.osekNm.rxFilterDisplay).toBe('0x400..0x4FF');
    expect(ch1.osekNm.tTypMs).toBe(80);
    expect(ch1.osekNm.tMaxMs).toBe(260);
    expect(ch1.osekNm.tErrorMs).toBe(1000);
    expect(ch1.osekNm.tWaitBusSleepMs).toBe(1500);
    expect(ch1.osekNm.timingInvalid).toBe(false);
    expect(ch1.osekNm.nodeIdOutOfRange).toBe(false);
    expect(ch1.osekNm.shutdownMismatch).toBe(false);
    expect(ch1.osekNm.txCanIdMismatch).toBe(false);
  });

  test('renders honest bound-protocol badge (no fake switcher), read-only passive mode indicator with ECUC jump, editable user-data toggle, and WaitBusSleepTime -> ShutdownTime sync', () => {
    previewLanguage('en');
    const projection = buildOsekNmDualProjection();
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
      discardChanges: vi.fn(),
      selectObject: vi.fn(),
    });
    const view = render(React.createElement(CommunicationView, { controller }));

    // Zero native <select> AND zero fake BusNm protocol switcher
    expect(view.container.querySelectorAll('select')).toHaveLength(0);
    expect(view.container.querySelector('[data-select-name="comm-nm-bus-select"]')).toBeNull();

    // Honest read-only bound protocol badge + direct ECUC binding jump
    const boundBadge = view.getByTestId('comm-nm-bound-protocol');
    expect(boundBadge.getAttribute('data-protocol')).toBe('OsekNm');
    expect(boundBadge.textContent).toContain('OsekNm (OSEK 2.5.3)');
    fireEvent.click(view.getByTestId('comm-nm-binding-jump'));
    expect(controller.selectObject).toHaveBeenCalledWith('nm-ch-1-gen');

    expect(view.getByTestId('comm-oseknm-editor')).toBeTruthy();
    expect(view.getByTestId('comm-oseknm-computed-txid').textContent).toContain('0x401');
    expect(view.getByTestId('comm-oseknm-summary').textContent).toContain('T_Typ 80 ms');

    // Unverified metadata truthfully shows "Requires CAN_ID_32"
    const metaTag = view.getByTestId('comm-oseknm-rx-metadata');
    expect(metaTag.getAttribute('data-verified')).toBe('false');
    expect(metaTag.textContent).toBe('Requires CAN_ID_32');

    // Editing OsekNmWaitBusSleepTime stages BOTH OsekNmWaitBusSleepTime and NmGenericBusNmShutdownTime in lockstep
    const waitInput = view.container.querySelector('[data-field-id="f-osek-twbs"]');
    fireEvent.change(waitInput, { target: { value: '2.0' } });
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-osek-twbs' }),
    );
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-nm1-shut' }),
    );

    // Passive mode cannot be toggled via a standalone checkbox; it shows read-only mode + channel count + ECUC jump
    expect(view.queryByTestId('comm-oseknm-passive-toggle')).toBeNull();
    expect(view.getByTestId('comm-oseknm-global-passive-value').textContent).toContain('Active');
    expect(view.getByTestId('comm-oseknm-global-passive-note').textContent).toContain(
      '1 OsekNm channel',
    );
    expect(view.getByTestId('comm-oseknm-global-passive-note').textContent).toContain(
      'OsekNmTxPdu',
    );
    fireEvent.click(view.getByTestId('comm-oseknm-global-passive-jump'));
    expect(controller.selectObject).toHaveBeenCalledWith('oseknm-global');
    expect(controller.stageChange).not.toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-osek-passive' }),
    );

    // UserData toggle remains safely standalone & directly editable
    fireEvent.click(view.getByTestId('comm-oseknm-userdata-toggle'));
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-osek-userdata' }),
    );
  });

  test('verifies CAN_ID_32 metadata truthfully when MetaDataTypeRef + CanIfMetaDataSupport are present', () => {
    previewLanguage('zh-CN');
    const projection = buildOsekNmDualProjection({
      includeCanId32Meta: true,
      canIfMetaDataSupport: true,
    });
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
    });
    const view = render(React.createElement(CommunicationView, { controller }));
    const metaTag = view.getByTestId('comm-oseknm-rx-metadata');
    expect(metaTag.getAttribute('data-verified')).toBe('true');
    expect(metaTag.textContent).toBe('CAN_ID_32 已配置');
  });

  test('validates frame-bounded TxCanId (0x701 + 0xFF = 0x800 disables Sync), Rx filter mismatch after Tx sync, Rx offset violation, and RX/TX/UserDataInit limits', () => {
    previewLanguage('zh-CN');

    // 1. Standard frame overflow: BaseId = 0x701 (1793), NodeId = 0xFF (255) -> TxCanId = 0x800 > 0x7FF
    const overflowProj = buildOsekNmDualProjection({
      baseId: String(0x701),
      nodeId: String(0xff),
      txCanId: String(0x702),
    });
    const overflowCtrl = mockController({
      workspace: mockWorkspace(),
      projection: overflowProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
    });
    const overflowView = render(
      React.createElement(CommunicationView, { controller: overflowCtrl }),
    );
    expect(overflowView.getByTestId('comm-oseknm-txid-range-warning')).toBeTruthy();
    const disabledSyncBtn = overflowView.getByTestId('comm-oseknm-sync-txid-btn');
    expect(disabledSyncBtn.disabled).toBe(true);
    fireEvent.click(disabledSyncBtn);
    expect(overflowCtrl.stageChange).not.toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-canif-osek-tx-id' }),
    );
    cleanup();

    // 2. BaseId shifted 0x400 -> 0x500 with Tx ALREADY synced to 0x501 keeps Rx mismatch warning visible + ECUC jump
    const rxStaleProj = buildOsekNmDualProjection({
      baseId: String(0x500),
      nodeId: '1',
      txCanId: String(0x501),
      rxRangeLower: String(0x400),
      rxRangeUpper: String(0x4ff),
    });
    const rxStaleCtrl = mockController({
      workspace: mockWorkspace(),
      projection: rxStaleProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      selectObject: vi.fn(),
    });
    const rxStaleView = render(React.createElement(CommunicationView, { controller: rxStaleCtrl }));
    expect(rxStaleView.queryByTestId('comm-oseknm-txid-warning')).toBeNull();
    const rxWarn = rxStaleView.getByTestId('comm-oseknm-rxfilter-warning');
    expect(rxWarn.getAttribute('data-issue')).toBe('base_mismatch');
    fireEvent.click(rxStaleView.getByTestId('comm-oseknm-rxfilter-jump'));
    expect(rxStaleCtrl.selectObject).toHaveBeenCalledWith('canif-osek-range');
    cleanup();

    // 3. Narrowed Rx range 0x400..0x40F with NodeId = 16 flags node_offset_exceeded
    const offsetProj = buildOsekNmDualProjection({
      baseId: String(0x400),
      nodeId: '16',
      txCanId: String(0x410),
      rxRangeLower: String(0x400),
      rxRangeUpper: String(0x40f),
    });
    const offsetCtrl = mockController({
      workspace: mockWorkspace(),
      projection: offsetProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
    });
    const offsetView = render(React.createElement(CommunicationView, { controller: offsetCtrl }));
    expect(offsetView.getByTestId('comm-oseknm-rxfilter-warning').getAttribute('data-issue')).toBe(
      'node_offset_exceeded',
    );
    cleanup();

    // 4. RX_LIMIT = 0, TX_LIMIT = 256, UserDataInitValue = 256 show inline warnings
    for (const [rxLim, txLim, udInit] of [
      ['0', '8', '255'],
      ['256', '8', '255'],
      ['4', '0', '256'],
    ]) {
      const limProj = buildOsekNmDualProjection({
        rxLimit: rxLim,
        txLimit: txLim,
        userDataInit: udInit,
      });
      const limCtrl = mockController({
        workspace: mockWorkspace(),
        projection: limProj,
        commFocus: { channel: 'CanCh1', subTab: 'nm' },
      });
      const limView = render(React.createElement(CommunicationView, { controller: limCtrl }));
      expect(limView.getByTestId('comm-oseknm-limits-warning')).toBeTruthy();
      if (udInit === '256') {
        expect(limView.getByTestId('comm-oseknm-userdata-init-warning')).toBeTruthy();
      }
      cleanup();
    }

    // 5. Rx mask validation: valid aligned mask passes; non-contiguous mask & misaligned baseId flag warnings
    const validMaskProj = buildOsekNmDualProjection({
      rxFilterMode: 'mask',
      baseId: String(0x400),
      nodeId: '1',
      txCanId: String(0x401),
      rxMaskCanId: String(0x400),
      rxMaskValue: String(0x700),
    });
    const validMaskCtrl = mockController({
      workspace: mockWorkspace(),
      projection: validMaskProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
    });
    const validMaskView = render(
      React.createElement(CommunicationView, { controller: validMaskCtrl }),
    );
    expect(validMaskView.queryByTestId('comm-oseknm-rxfilter-warning')).toBeNull();
    cleanup();

    const badMaskProj = buildOsekNmDualProjection({
      rxFilterMode: 'mask',
      baseId: String(0x400),
      nodeId: '1',
      txCanId: String(0x401),
      rxMaskCanId: String(0x400),
      rxMaskValue: String(0x705),
    });
    const badMaskCtrl = mockController({
      workspace: mockWorkspace(),
      projection: badMaskProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
    });
    const badMaskView = render(React.createElement(CommunicationView, { controller: badMaskCtrl }));
    expect(badMaskView.getByTestId('comm-oseknm-rxfilter-warning').getAttribute('data-issue')).toBe(
      'mask_invalid',
    );
    cleanup();

    const unalignedMaskProj = buildOsekNmDualProjection({
      rxFilterMode: 'mask',
      baseId: String(0x410),
      nodeId: '1',
      txCanId: String(0x411),
      rxMaskCanId: String(0x410),
      rxMaskValue: String(0x700),
    });
    const unalignedMaskCtrl = mockController({
      workspace: mockWorkspace(),
      projection: unalignedMaskProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
    });
    const unalignedMaskView = render(
      React.createElement(CommunicationView, { controller: unalignedMaskCtrl }),
    );
    expect(
      unalignedMaskView.getByTestId('comm-oseknm-rxfilter-warning').getAttribute('data-issue'),
    ).toBe('base_mismatch');
  });

  test('Ctrl+P Quick Open for OsekNm from Ch0 (CanNm) navigates accurately to Ch1 (BodyComfortChannel / OsekNm)', () => {
    previewLanguage('en');
    const projection = buildOsekNmDualProjection({
      ch0Name: 'PowertrainChannel',
      ch1Name: 'BodyComfortChannel',
    });

    // Resolve OsekNm via the shared Quick Open navigation path (moduleId only, no targetChannel)
    const target = resolveModuleNavigation(
      { moduleId: 'OsekNm' },
      { projection, linProjection: null, linProjectionStatus: 'idle' },
    );
    expect(target).toEqual({
      kind: 'focus-communication',
      focus: { channel: 'BodyComfortChannel', subTab: 'nm' },
      useFocusAction: false,
    });

    // Simulate starting on Ch0 (PowertrainChannel / CanNm) and executing Ctrl+P -> OsekNm
    let activeFocus = { channel: 'PowertrainChannel', subTab: 'nm' };
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      commFocus: activeFocus,
      setCommFocus: vi.fn((next) => {
        activeFocus = next;
      }),
      openDocument: vi.fn(),
    });
    const view = render(React.createElement(CommunicationView, { controller }));
    expect(view.getByTestId('comm-nm-bound-protocol').getAttribute('data-protocol')).toBe('CanNm');

    executeModuleNavigation(controller, target, { translate: (k) => k });
    expect(controller.setCommFocus).toHaveBeenCalledWith({
      channel: 'BodyComfortChannel',
      subTab: 'nm',
    });

    // Rerender CommunicationView with updated commFocus and verify it lands on BodyComfortChannel (OsekNm)
    view.rerender(
      React.createElement(CommunicationView, {
        controller: { ...controller, commFocus: activeFocus },
      }),
    );
    expect(view.getByTestId('comm-nm-bound-protocol').getAttribute('data-protocol')).toBe('OsekNm');
    expect(view.getByTestId('comm-oseknm-editor')).toBeTruthy();
  });

  test('shows inline validation warnings for T_Typ >= T_Max, NodeId out of range, ShutdownTime mismatch, TxCanId mismatch, and ComControlEnabled with one-click sync', () => {
    previewLanguage('zh-CN');
    const projection = buildOsekNmDualProjection({
      nodeId: '300',
      tTyp: '0.30',
      tMax: '0.20',
      tWaitBusSleep: '1.5',
      genericShutdown: '2.0',
      comControl: true,
    });
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
      discardChanges: vi.fn(),
    });
    const view = render(React.createElement(CommunicationView, { controller }));

    expect(view.getByTestId('comm-oseknm-timing-warning')).toBeTruthy();
    expect(view.getByTestId('comm-oseknm-nodeid-warning')).toBeTruthy();
    expect(view.getByTestId('comm-oseknm-shutdown-warning')).toBeTruthy();
    expect(view.getByTestId('comm-oseknm-comcontrol-warning')).toBeTruthy();

    // One-click sync button stages OsekNmWaitBusSleepTime into NmGenericBusNmShutdownTime
    fireEvent.click(view.getByTestId('comm-oseknm-sync-shutdown-btn'));
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-nm1-shut' }),
    );
    cleanup();

    // Separate check for TxCanId mismatch when NodeId is in range (0x400 + 0x05 = 0x405 != 0x401)
    const txMismatchProj = buildOsekNmDualProjection({
      nodeId: '5',
      baseId: '1024',
      txCanId: '1025',
    });
    const txCtrl = mockController({
      workspace: mockWorkspace(),
      projection: txMismatchProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
      discardChanges: vi.fn(),
    });
    const txView = render(React.createElement(CommunicationView, { controller: txCtrl }));
    expect(txView.getByTestId('comm-oseknm-txid-warning')).toBeTruthy();
    fireEvent.click(txView.getByTestId('comm-oseknm-sync-txid-btn'));
    expect(txCtrl.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-canif-osek-tx-id' }),
    );
  });

  test('separates Rx and Tx CAN frame-type bounds: flags mismatch, disables Tx sync on overflow or mismatch, and allows dual-Extended 0x1FFFFFFF boundary', () => {
    previewLanguage('zh-CN');

    // (a) Extended Rx (0x701..0x800) + Standard Tx (0x702), BaseId=0x701, NodeId=255
    const extRxStdTxProj = buildOsekNmDualProjection({
      rxIdType: 'EXTENDED_CAN',
      txIdType: 'STANDARD_CAN',
      baseId: String(0x701),
      nodeId: '255',
      txCanId: String(0x702),
      rxRangeLower: String(0x701),
      rxRangeUpper: String(0x800),
    });
    const commA = buildCommunicationModel(extRxStdTxProj, null, [], new Map(), {});
    const diagA = buildDiagnosticsModel(extRxStdTxProj, null, []);
    const nmA = buildNetworkManagementModel(extRxStdTxProj, null, [], commA, diagA);
    const osekA = nmA.byChannelId.CanCh1.osekNm;
    expect(osekA.rxExtended).toBe(true);
    expect(osekA.txExtended).toBe(false);
    expect(osekA.rxMaxCanId).toBe(0x1fffffff);
    expect(osekA.txMaxCanId).toBe(0x7ff);
    expect(osekA.txCanIdOutOfRange).toBe(true);
    expect(osekA.frameTypeMismatch).toBe(true);
    expect(osekA.rxFilterIssue).toBe('none');

    const ctrlA = mockController({
      workspace: mockWorkspace(),
      projection: extRxStdTxProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
    });
    const viewA = render(React.createElement(CommunicationView, { controller: ctrlA }));
    expect(viewA.getByTestId('comm-oseknm-txid-range-warning').textContent).toContain('0x7FF');
    expect(viewA.getByTestId('comm-oseknm-frametype-warning')).toBeTruthy();
    const syncBtnA = viewA.getByTestId('comm-oseknm-sync-txid-btn');
    expect(syncBtnA.disabled).toBe(true);
    fireEvent.click(syncBtnA);
    expect(ctrlA.stageChange).not.toHaveBeenCalled();
    cleanup();

    // (b) Standard Rx (0x400..0x4FF) + Extended Tx (0x402), BaseId=0x400, NodeId=1
    const stdRxExtTxProj = buildOsekNmDualProjection({
      rxIdType: 'STANDARD_CAN',
      txIdType: 'EXTENDED_CAN',
      baseId: String(0x400),
      nodeId: '1',
      txCanId: String(0x402),
      rxRangeLower: String(0x400),
      rxRangeUpper: String(0x4ff),
    });
    const commB = buildCommunicationModel(stdRxExtTxProj, null, [], new Map(), {});
    const diagB = buildDiagnosticsModel(stdRxExtTxProj, null, []);
    const nmB = buildNetworkManagementModel(stdRxExtTxProj, null, [], commB, diagB);
    const osekB = nmB.byChannelId.CanCh1.osekNm;
    expect(osekB.rxExtended).toBe(false);
    expect(osekB.txExtended).toBe(true);
    expect(osekB.rxMaxCanId).toBe(0x7ff);
    expect(osekB.txMaxCanId).toBe(0x1fffffff);
    expect(osekB.txCanIdOutOfRange).toBe(false);
    expect(osekB.frameTypeMismatch).toBe(true);

    const ctrlB = mockController({
      workspace: mockWorkspace(),
      projection: stdRxExtTxProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
    });
    const viewB = render(React.createElement(CommunicationView, { controller: ctrlB }));
    expect(viewB.getByTestId('comm-oseknm-frametype-warning')).toBeTruthy();
    const syncBtnB = viewB.getByTestId('comm-oseknm-sync-txid-btn');
    expect(syncBtnB.disabled).toBe(true);
    fireEvent.click(syncBtnB);
    expect(ctrlB.stageChange).not.toHaveBeenCalled();
    cleanup();

    // (c) Dual-Extended valid boundary (0x1FFFFFFF) allowed
    const dualExtProj = buildOsekNmDualProjection({
      rxIdType: 'EXTENDED_CAN',
      txIdType: 'EXTENDED_CAN',
      baseId: String(0x1fffff00),
      nodeId: '255',
      txCanId: String(0x1fffff00),
      rxRangeLower: String(0x1fffff00),
      rxRangeUpper: String(0x1fffffff),
    });
    const commC = buildCommunicationModel(dualExtProj, null, [], new Map(), {});
    const diagC = buildDiagnosticsModel(dualExtProj, null, []);
    const nmC = buildNetworkManagementModel(dualExtProj, null, [], commC, diagC);
    const osekC = nmC.byChannelId.CanCh1.osekNm;
    expect(osekC.rxExtended).toBe(true);
    expect(osekC.txExtended).toBe(true);
    expect(osekC.rxMaxCanId).toBe(0x1fffffff);
    expect(osekC.txMaxCanId).toBe(0x1fffffff);
    expect(osekC.frameTypeMismatch).toBe(false);
    expect(osekC.baseIdOutOfRange).toBe(false);
    expect(osekC.txCanIdOutOfRange).toBe(false);
    expect(osekC.computedTxCanId).toBe(0x1fffffff);
    expect(osekC.rxFilterIssue).toBe('none');

    const ctrlC = mockController({
      workspace: mockWorkspace(),
      projection: dualExtProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
    });
    const viewC = render(React.createElement(CommunicationView, { controller: ctrlC }));
    expect(viewC.queryByTestId('comm-oseknm-frametype-warning')).toBeNull();
    expect(viewC.queryByTestId('comm-oseknm-txid-range-warning')).toBeNull();
    const syncBtnC = viewC.getByTestId('comm-oseknm-sync-txid-btn');
    expect(syncBtnC.disabled).toBe(false);
    fireEvent.click(syncBtnC);
    expect(ctrlC.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({
        changeId: 'f-canif-osek-tx-id',
        value: { state: 'explicit', value: { kind: 'integer', lexeme: String(0x1fffffff) } },
      }),
    );
  });

  test('derives bound protocol badge strictly from NmBusType: never reports bound OsekNm when prefix is Other or NmGenericBusNmConfig is missing', () => {
    previewLanguage('zh-CN');

    // (a) OsekNmChannelConfig present + NmGenericBusNmPrefix = "Other"
    const otherPrefixProj = buildOsekNmDualProjection({ nmGenericPrefix: 'Other' });
    const commA = buildCommunicationModel(otherPrefixProj, null, [], new Map(), {});
    const diagA = buildDiagnosticsModel(otherPrefixProj, null, []);
    const nmA = buildNetworkManagementModel(otherPrefixProj, null, [], commA, diagA);
    expect(nmA.byChannelId.CanCh1.busNmType).toBe('None');
    expect(nmA.byChannelId.CanCh1.nmBindingStatus).toBe('conflict');
    expect(nmA.byChannelId.CanCh1.osekNm).not.toBeNull();

    const ctrlA = mockController({
      workspace: mockWorkspace(),
      projection: otherPrefixProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      selectObject: vi.fn(),
    });
    const viewA = render(React.createElement(CommunicationView, { controller: ctrlA }));
    const badgeA = viewA.getByTestId('comm-nm-bound-protocol');
    expect(badgeA.getAttribute('data-protocol')).toBe('None');
    expect(badgeA.getAttribute('data-binding-status')).toBe('conflict');
    expect(badgeA.textContent).not.toContain('OsekNm');
    expect(badgeA.textContent).toContain('冲突');
    const warnA = viewA.getByTestId('comm-nm-binding-warning');
    expect(warnA.getAttribute('data-binding-status')).toBe('conflict');
    expect(warnA.textContent).toContain('Other');
    expect(viewA.queryByTestId('comm-oseknm-editor')).toBeNull();
    fireEvent.click(viewA.getByTestId('comm-nm-binding-jump'));
    expect(ctrlA.selectObject).toHaveBeenCalledWith('nm-ch-1-gen');
    fireEvent.click(viewA.getByTestId('comm-nm-binding-warning-jump'));
    expect(ctrlA.selectObject).toHaveBeenCalledWith('nm-ch-1-gen');
    cleanup();

    // (b) OsekNmChannelConfig present + NmGenericBusNmConfig removed
    const missingBindProj = buildOsekNmDualProjection({ includeNmGenericBusCfg: false });
    const commB = buildCommunicationModel(missingBindProj, null, [], new Map(), {});
    const diagB = buildDiagnosticsModel(missingBindProj, null, []);
    const nmB = buildNetworkManagementModel(missingBindProj, null, [], commB, diagB);
    expect(nmB.byChannelId.CanCh1.busNmType).toBe('None');
    expect(nmB.byChannelId.CanCh1.nmBindingStatus).toBe('missing');
    expect(nmB.byChannelId.CanCh1.osekNm).not.toBeNull();

    const ctrlB = mockController({
      workspace: mockWorkspace(),
      projection: missingBindProj,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      selectObject: vi.fn(),
    });
    const viewB = render(React.createElement(CommunicationView, { controller: ctrlB }));
    const badgeB = viewB.getByTestId('comm-nm-bound-protocol');
    expect(badgeB.getAttribute('data-protocol')).toBe('None');
    expect(badgeB.getAttribute('data-binding-status')).toBe('missing');
    expect(badgeB.textContent).not.toContain('OsekNm');
    expect(badgeB.textContent).toContain('缺少');
    const warnB = viewB.getByTestId('comm-nm-binding-warning');
    expect(warnB.getAttribute('data-binding-status')).toBe('missing');
    expect(warnB.textContent).toContain('OsekNmChannelConfig');
    expect(viewB.queryByTestId('comm-oseknm-editor')).toBeNull();
    fireEvent.click(viewB.getByTestId('comm-nm-binding-jump'));
    expect(ctrlB.selectObject).toHaveBeenCalledWith('nm-ch-1');
    fireEvent.click(viewB.getByTestId('comm-nm-binding-warning-jump'));
    expect(ctrlB.selectObject).toHaveBeenCalledWith('nm-ch-1');
  });
});

test.each(['', '-1'])('OsekNm rejects a mask with invalid receive ID "%s"', (rxMaskCanId) => {
  const projection = buildOsekNmDualProjection({
    rxFilterMode: 'mask',
    rxMaskCanId,
    rxMaskValue: '0x700',
  });
  const comm = buildCommunicationModel(projection, null, [], new Map(), {});
  const diag = buildDiagnosticsModel(projection, null, []);
  const nm = buildNetworkManagementModel(projection, null, [], comm, diag);
  expect(nm.byChannelId.CanCh1.osekNm.rxFilterIssue).toBe('mask_invalid');
});
