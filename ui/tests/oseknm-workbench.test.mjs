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
  nodeId = '1',
  baseId = '1024',
  txCanId = '1025',
  tTyp = '0.08',
  tMax = '0.26',
  tError = '1.0',
  tWaitBusSleep = '1.5',
  genericShutdown = '1.5',
  passive = false,
  userData = true,
  comControl = false,
} = {}) {
  const objects = [
    makeObj('mod-can', null, '/Config/Can', 'Can', '/AUTOSAR/EcucDefs/Can', true),
    makeObj(
      'ctrl-0',
      'mod-can',
      '/Config/Can/CanCh0',
      'CanCh0',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj(
      'ctrl-1',
      'mod-can',
      '/Config/Can/CanCh1',
      'CanCh1',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj('mod-canif', null, '/Config/CanIf', 'CanIf', '/AUTOSAR/EcucDefs/CanIf', true),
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
    makeObj(
      'canif-osek-range',
      'canif-osek-rx',
      '/Config/CanIf/OsekRx/Range',
      'Range',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdRange',
    ),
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
    makeObj(
      'nm-ch-1-gen',
      'nm-ch-1',
      '/Config/Nm/NmCh1/Gen',
      'Gen',
      '/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmGenericBusNmConfig',
    ),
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
    makeRef('r-canif-c0', 'canif-c0', 'CanIfCtrlCanCtrlRef', '/Config/Can/CanCh0', 'ctrl-0'),
    makeRef('r-canif-c1', 'canif-c1', 'CanIfCtrlCanCtrlRef', '/Config/Can/CanCh1', 'ctrl-1'),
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
    makeField('f-nm1-prefix', 'nm-ch-1-gen', 'NmGenericBusNmPrefix', 'string', 'OsekNm'),
    makeField('f-nm1-shut', 'nm-ch-1-gen', 'NmGenericBusNmShutdownTime', 'float', genericShutdown),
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
    makeField('f-osek-rxlim', 'oseknm-ch-1', 'OsekNmRxLimit', 'integer', '4'),
    makeField('f-osek-txlim', 'oseknm-ch-1', 'OsekNmTxLimit', 'integer', '8'),
    makeField('f-osek-udinit', 'oseknm-ch-1', 'OsekNmUserDataInitValue', 'integer', '255'),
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
    makeField('f-canif-osek-tx-id', 'canif-osek-tx', 'CanIfTxPduCanId', 'integer', txCanId),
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

  test('renders OsekNm editor with Radix SelectField (zero native <select>), syncs WaitBusSleepTime -> ShutdownTime, and toggles passive/user-data', () => {
    previewLanguage('en');
    const projection = buildOsekNmDualProjection();
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      commFocus: { channel: 'CanCh1', subTab: 'nm' },
      stageChange: vi.fn(),
      discardChanges: vi.fn(),
    });
    const view = render(React.createElement(CommunicationView, { controller }));

    expect(view.container.querySelectorAll('select')).toHaveLength(0);
    const busSelectTrigger = view.container.querySelector(
      '[data-select-name="comm-nm-bus-select"]',
    );
    expect(busSelectTrigger).not.toBeNull();
    expect(busSelectTrigger.getAttribute('data-select-value')).toBe('OsekNm');

    expect(view.getByTestId('comm-oseknm-editor')).toBeTruthy();
    expect(view.getByTestId('comm-oseknm-computed-txid').textContent).toContain('0x401');
    expect(view.getByTestId('comm-oseknm-summary').textContent).toContain('T_Typ 80 ms');

    // Editing OsekNmWaitBusSleepTime stages BOTH OsekNmWaitBusSleepTime and NmGenericBusNmShutdownTime in lockstep
    const waitInput = view.container.querySelector('[data-field-id="f-osek-twbs"]');
    fireEvent.change(waitInput, { target: { value: '2.0' } });
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-osek-twbs' }),
    );
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-nm1-shut' }),
    );

    // Toggling Passive & UserData stages boolean lexemes
    fireEvent.click(view.getByTestId('comm-oseknm-passive-toggle'));
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-osek-passive' }),
    );
    fireEvent.click(view.getByTestId('comm-oseknm-userdata-toggle'));
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({ changeId: 'f-osek-userdata' }),
    );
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
});
