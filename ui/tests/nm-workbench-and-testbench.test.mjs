// @vitest-environment jsdom
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { groupedObjectTree } from '../src/features/project/projectGroups';
import {
  buildArchitectureModel,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildNetworkManagementModel,
  buildSchedulingModel,
} from '../src/features/views/model';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeObj(objectId, parentId, pathStr, shortName, definitionId, isModule = false) {
  return {
    objectId,
    parentId,
    sourceId: 's1',
    path: pathStr,
    shortName,
    kind: isModule ? 'ECUC-MODULE-CONFIGURATION-VALUES' : 'ECUC-CONTAINER-VALUE',
    definitionId,
    writable: true,
    reason: null,
  };
}

function makeField(fieldId, objectId, definitionId, kind, value, extra = {}) {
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
    ...extra,
  };
}

function makeRef(fieldId, objectId, definitionId, targetPath, targetObjectId = null) {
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
    current: targetPath
      ? { state: 'explicit', value: { kind: 'reference', lexeme: targetPath } }
      : { state: 'absent' },
    reference: targetPath
      ? {
          state: 'explicit',
          rawPath: targetPath,
          target: targetObjectId
            ? { kind: 'existing', objectId: targetObjectId }
            : { kind: 'unresolved', rawPath: targetPath },
        }
      : { state: 'absent' },
    linkedEdit: null,
  };
}

function buildNmProjection({
  includeNm = true,
  includeCanSm = true,
  includeDem = true,
  includeNvm = true,
  passiveMode = false,
  timeoutSec = '1.0',
  msgCycleSec = '0.2',
  repeatMsgSec = '0.4',
} = {}) {
  const objects = [
    makeObj('mod-can', null, '/Config/Can', 'Can', '/AUTOSAR/EcucDefs/Can', true),
    makeObj(
      'can-c0',
      'mod-can',
      '/Config/Can/CanConfigSet/CAN0',
      'CAN0',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj(
      'can-c1',
      'mod-can',
      '/Config/Can/CanConfigSet/CAN1',
      'CAN1',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    makeObj('mod-canif', null, '/Config/CanIf', 'CanIf', '/AUTOSAR/EcucDefs/CanIf', true),
    makeObj(
      'canif-c0',
      'mod-canif',
      '/Config/CanIf/CanIfCtrlDrvCfg/CanIfCtrl_0',
      'CanIfCtrl_0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    ),
    makeObj(
      'canif-c1',
      'mod-canif',
      '/Config/CanIf/CanIfCtrlDrvCfg/CanIfCtrl_1',
      'CanIfCtrl_1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    ),
    makeObj('mod-com', null, '/Config/Com', 'Com', '/AUTOSAR/EcucDefs/Com', true),
    makeObj('mod-pdur', null, '/Config/PduR', 'PduR', '/AUTOSAR/EcucDefs/PduR', true),
    makeObj('mod-ecum', null, '/Config/EcuM', 'EcuM', '/AUTOSAR/EcucDefs/EcuM', true),
    makeObj('mod-bswm', null, '/Config/BswM', 'BswM', '/AUTOSAR/EcucDefs/BswM', true),
    makeObj('mod-ecuc', null, '/Config/EcuC', 'EcuC', '/AUTOSAR/EcucDefs/EcuC', true),
    makeObj(
      'pdu-nm-tx-0',
      'mod-ecuc',
      '/Config/EcuC/EcucPduCollection/NmTx_0',
      'NmTx_0',
      '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
    ),
    makeObj(
      'pdu-nm-rx-0',
      'mod-ecuc',
      '/Config/EcuC/EcucPduCollection/NmRx_0',
      'NmRx_0',
      '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
    ),
    makeObj(
      'canif-nm-tx-0',
      'mod-canif',
      '/Config/CanIf/CanIfInitCfg/CanIfTxNm_0',
      'CanIfTxNm_0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    ),
    makeObj(
      'canif-nm-rx-0',
      'mod-canif',
      '/Config/CanIf/CanIfInitCfg/CanIfRxNm_0',
      'CanIfRxNm_0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
  ];

  const fields = [
    makeField('f-can0-id', 'can-c0', 'CanControllerId', 'integer', '0'),
    makeField('f-can1-id', 'can-c1', 'CanControllerId', 'integer', '1'),
    makeField('f-canif0-id', 'canif-c0', 'CanIfCtrlId', 'integer', '0'),
    makeRef(
      'f-canif0-ref',
      'canif-c0',
      'CanIfCtrlCanCtrlRef',
      '/Config/Can/CanConfigSet/CAN0',
      'can-c0',
    ),
    makeField('f-canif1-id', 'canif-c1', 'CanIfCtrlId', 'integer', '1'),
    makeRef(
      'f-canif1-ref',
      'canif-c1',
      'CanIfCtrlCanCtrlRef',
      '/Config/Can/CanConfigSet/CAN1',
      'can-c1',
    ),
    makeField(
      'f-nm-tx0-ul',
      'canif-nm-tx-0',
      'CanIfTxPduUserTxConfirmationUL',
      'enumeration',
      'CAN_NM',
    ),
    makeField('f-nm-tx0-canid', 'canif-nm-tx-0', 'CanIfTxPduCanId', 'integer', '1281'),
    makeRef(
      'f-nm-tx0-ref',
      'canif-nm-tx-0',
      'CanIfTxPduRef',
      '/Config/EcuC/EcucPduCollection/NmTx_0',
      'pdu-nm-tx-0',
    ),
    makeField(
      'f-nm-rx0-ul',
      'canif-nm-rx-0',
      'CanIfRxPduUserRxIndicationUL',
      'enumeration',
      'CAN_NM',
    ),
    makeField('f-nm-rx0-canid', 'canif-nm-rx-0', 'CanIfRxPduCanId', 'integer', '1280'),
    makeField('f-nm-rx0-mask', 'canif-nm-rx-0', 'CanIfRxPduCanIdMask', 'integer', '1920'),
    makeRef(
      'f-nm-rx0-ref',
      'canif-nm-rx-0',
      'CanIfRxPduRef',
      '/Config/EcuC/EcucPduCollection/NmRx_0',
      'pdu-nm-rx-0',
    ),
  ];

  if (includeDem) {
    objects.push(
      makeObj('mod-dem', null, '/Config/Dem', 'Dem', '/AUTOSAR/EcucDefs/Dem', true),
      makeObj(
        'dem-ev-bo0',
        'mod-dem',
        '/Config/Dem/DemConfigSet/DemEvent_BusOff_0',
        'DemEvent_BusOff_0',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
      ),
      makeObj(
        'dem-dtc-bo0',
        'mod-dem',
        '/Config/Dem/DemConfigSet/DemDtc_BusOff_0',
        'DemDtc_BusOff_0',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
      ),
    );
    fields.push(
      makeField('f-dem-ev0-id', 'dem-ev-bo0', 'DemEventId', 'integer', '1'),
      makeRef(
        'f-dem-ev0-dtc',
        'dem-ev-bo0',
        'DemDTCRef',
        '/Config/Dem/DemConfigSet/DemDtc_BusOff_0',
        'dem-dtc-bo0',
      ),
      makeField('f-dem-dtc0-val', 'dem-dtc-bo0', 'DemDtcValue', 'integer', '0x00C073'),
    );
  }
  if (includeNvm) {
    objects.push(makeObj('mod-nvm', null, '/Config/NvM', 'NvM', '/AUTOSAR/EcucDefs/NvM', true));
  }

  if (includeCanSm) {
    objects.push(
      makeObj('mod-cansm', null, '/Config/CanSM', 'CanSM', '/AUTOSAR/EcucDefs/CanSM', true),
      makeObj(
        'cansm-net-0',
        'mod-cansm',
        '/Config/CanSM/CanSMConfiguration/CanSMNet_0',
        'CanSMNet_0',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
      ),
      makeObj(
        'cansm-ctrl-0',
        'cansm-net-0',
        '/Config/CanSM/CanSMConfiguration/CanSMNet_0/Ctrl_0',
        'Ctrl_0',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
      ),
      makeObj(
        'cansm-dem-0',
        'cansm-net-0',
        '/Config/CanSM/CanSMConfiguration/CanSMNet_0/DemRefs',
        'DemRefs',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMDemEventParameterRefs',
      ),
    );
    fields.push(
      makeField('f-bor-l1-0', 'cansm-net-0', 'CanSMBorTimeL1', 'float', '0.1'),
      makeField('f-bor-l2-0', 'cansm-net-0', 'CanSMBorTimeL2', 'float', '1.0'),
      makeField('f-bor-cnt-0', 'cansm-net-0', 'CanSMBorCounterL1ToL2', 'integer', '5'),
      makeField('f-bor-ens-0', 'cansm-net-0', 'CanSMBorTimeTxEnsured', 'float', '2.0'),
      makeRef(
        'f-cansm-ctrl0',
        'cansm-ctrl-0',
        'CanSMControllerId',
        '/Config/CanIf/CanIfCtrlDrvCfg/CanIfCtrl_0',
        'canif-c0',
      ),
    );
    if (includeDem) {
      fields.push(
        makeRef(
          'f-cansm-dem0',
          'cansm-dem-0',
          'CANSM_E_BUS_OFF',
          '/Config/Dem/DemConfigSet/DemEvent_BusOff_0',
          'dem-ev-bo0',
        ),
      );
    }
  }

  if (includeNm) {
    objects.push(
      makeObj('mod-comm', null, '/Config/ComM', 'ComM', '/AUTOSAR/EcucDefs/ComM', true),
      makeObj(
        'comm-ch-0',
        'mod-comm',
        '/Config/ComM/ComMConfigSet/ComMChannel_0',
        'ComMChannel_0',
        '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
      ),
      makeObj(
        'comm-nm-0',
        'comm-ch-0',
        '/Config/ComM/ComMConfigSet/ComMChannel_0/ComMNetworkManagement',
        'ComMNetworkManagement',
        '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMNetworkManagement',
      ),
      makeObj('mod-nm', null, '/Config/Nm', 'Nm', '/AUTOSAR/EcucDefs/Nm', true),
      makeObj(
        'nm-ch-0',
        'mod-nm',
        '/Config/Nm/NmChannelConfig_0',
        'NmChannelConfig_0',
        '/AUTOSAR/EcucDefs/Nm/NmChannelConfig',
      ),
      makeObj(
        'nm-ch-0-std',
        'nm-ch-0',
        '/Config/Nm/NmChannelConfig_0/NmStandardBusNmConfig',
        'NmStandardBusNmConfig',
        '/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmStandardBusNmConfig',
      ),
      makeObj('mod-cannm', null, '/Config/CanNm', 'CanNm', '/AUTOSAR/EcucDefs/CanNm', true),
      makeObj(
        'cannm-global',
        'mod-cannm',
        '/Config/CanNm/CanNmGlobalConfig',
        'CanNmGlobalConfig',
        '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig',
      ),
      makeObj(
        'cannm-ch-0',
        'cannm-global',
        '/Config/CanNm/CanNmGlobalConfig/CanNmChannel_0',
        'CanNmChannel_0',
        '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig',
      ),
      makeObj(
        'cannm-tx-0',
        'cannm-ch-0',
        '/Config/CanNm/CanNmGlobalConfig/CanNmChannel_0/CanNmTxPdu',
        'CanNmTxPdu',
        '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmTxPdu',
      ),
      makeObj(
        'cannm-rx-0',
        'cannm-ch-0',
        '/Config/CanNm/CanNmGlobalConfig/CanNmChannel_0/CanNmRxPdu',
        'CanNmRxPdu',
        '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig/CanNmRxPdu',
      ),
    );
    fields.push(
      makeField('f-comm0-id', 'comm-ch-0', 'ComMChannelId', 'integer', '0'),
      makeField('f-comm0-bus', 'comm-ch-0', 'ComMBusType', 'enumeration', 'COMM_BUS_TYPE_CAN'),
      makeField(
        'f-comm0-var',
        'comm-nm-0',
        'ComMNmVariant',
        'enumeration',
        passiveMode ? 'PASSIVE' : 'FULL',
      ),
      makeField(
        'f-nm0-std-bus',
        'nm-ch-0-std',
        'NmStandardBusType',
        'enumeration',
        'NM_BUSNM_CANNM',
      ),
      makeField(
        'f-nm0-passive',
        'nm-ch-0',
        'NmPassiveModeEnabled',
        'boolean',
        passiveMode ? 'true' : 'false',
      ),
      makeRef(
        'f-nm0-comm',
        'nm-ch-0',
        'NmComMChannelRef',
        '/Config/ComM/ComMConfigSet/ComMChannel_0',
        'comm-ch-0',
      ),
      makeField(
        'f-cannm-passive',
        'cannm-global',
        'CanNmPassiveModeEnabled',
        'boolean',
        passiveMode ? 'true' : 'false',
      ),
      makeField('f-cannm-nd', 'cannm-global', 'CanNmNodeDetectionEnabled', 'boolean', 'true'),
      makeField('f-cannm-nid-en', 'cannm-global', 'CanNmNodeIdEnabled', 'boolean', 'true'),
      makeField('f-cannm0-nid', 'cannm-ch-0', 'CanNmNodeId', 'integer', '1'),
      makeField('f-cannm0-cycle', 'cannm-ch-0', 'CanNmMsgCycleTime', 'float', msgCycleSec),
      makeField('f-cannm0-repeat', 'cannm-ch-0', 'CanNmRepeatMessageTime', 'float', repeatMsgSec),
      makeField('f-cannm0-timeout', 'cannm-ch-0', 'CanNmTimeoutTime', 'float', timeoutSec),
      makeField('f-cannm0-wait', 'cannm-ch-0', 'CanNmWaitBusSleepTime', 'float', '1.5'),
      makeField('f-cannm0-len', 'cannm-ch-0', 'CanNmPduLength', 'integer', '8'),
      makeField(
        'f-cannm0-nidpos',
        'cannm-ch-0',
        'CanNmPduNidPosition',
        'enumeration',
        'CANNM_PDU_BYTE_0',
      ),
      makeField(
        'f-cannm0-cbvpos',
        'cannm-ch-0',
        'CanNmPduCbvPosition',
        'enumeration',
        'CANNM_PDU_BYTE_1',
      ),
      makeRef(
        'f-cannm0-comm',
        'cannm-ch-0',
        'CanNmComMNetworkHandleRef',
        '/Config/ComM/ComMConfigSet/ComMChannel_0',
        'comm-ch-0',
      ),
      makeRef(
        'f-cannm0-txref',
        'cannm-tx-0',
        'CanNmTxPduRef',
        '/Config/EcuC/EcucPduCollection/NmTx_0',
        'pdu-nm-tx-0',
      ),
      makeRef(
        'f-cannm0-rxref',
        'cannm-rx-0',
        'CanNmRxPduRef',
        '/Config/EcuC/EcucPduCollection/NmRx_0',
        'pdu-nm-rx-0',
      ),
    );
    if (includeCanSm) {
      fields.push(
        makeRef(
          'f-cansm-comm0',
          'cansm-net-0',
          'CanSMComMNetworkHandleRef',
          '/Config/ComM/ComMConfigSet/ComMChannel_0',
          'comm-ch-0',
        ),
      );
    }
  }

  return mockProjection({ objects, fields });
}

function makeNmCatalog({
  protocolVersion = 'HostBatchV3',
  passiveMode = false,
  controllableUser = true,
  nodeDetectionEnabled = true,
  cbvPosition = 'CANNM_PDU_BYTE_1',
  includeNm = true,
} = {}) {
  return {
    profile: 'singlecore-ecu-v1',
    protocolVersion,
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
      {
        controllerId: 1,
        name: 'CAN1',
        physicalChannel: '/Cluster/CAN1',
        fdEnabled: false,
        nominalBitrate: 500000,
        dataBitrate: null,
        brs: false,
      },
    ],
    frames: [],
    diagnostic: null,
    networkManagement: includeNm
      ? {
          supportsSustainedBusOff: true,
          passiveMode,
          channels: [
            {
              commChannelId: 0,
              controllerId: 0,
              channelName: 'CAN0',
              commChannelName: 'ComMChannel_0',
              busType: 'COMM_BUS_TYPE_CAN',
              nmVariant: passiveMode ? 'PASSIVE' : 'FULL',
              passiveMode,
              controllableUser,
              canNmEnabled: true,
              txCanId: 0x501,
              txExtended: false,
              rxEndpoints: [
                { canId: 0x502, extended: false },
                { canId: 0x18ff5009, extended: true },
              ],
              pduLength: 8,
              nodeId: 0x01,
              nidPosition: 'CANNM_PDU_BYTE_0',
              cbvPosition,
              nodeDetectionEnabled,
              msgCycleMs: 200,
              repeatMsgMs: 400,
              timeoutMs: 1000,
              waitBusSleepMs: 1500,
              borTimeL1Ms: 100,
              borTimeL2Ms: 1000,
              borCounterL1ToL2: 5,
              borTxEnsuredMs: 2000,
              demBusoffEventId: 1,
              demBusoffEventName: 'DemEvent_BusOff_0',
              demBusoffDtcHex: '0x00C073',
            },
            {
              commChannelId: 1,
              controllerId: 1,
              channelName: 'CAN1',
              commChannelName: 'ComMChannel_1',
              busType: 'COMM_BUS_TYPE_CAN',
              nmVariant: passiveMode ? 'PASSIVE' : 'FULL',
              passiveMode,
              controllableUser,
              canNmEnabled: true,
              txCanId: 0x502,
              txExtended: false,
              rxEndpoints: [
                { canId: 0x501, extended: false },
                { canId: 0x509, extended: false },
              ],
              pduLength: 8,
              nodeId: 0x02,
              nidPosition: 'CANNM_PDU_BYTE_0',
              cbvPosition,
              nodeDetectionEnabled,
              msgCycleMs: 200,
              repeatMsgMs: 400,
              timeoutMs: 1000,
              waitBusSleepMs: 1500,
              borTimeL1Ms: 100,
              borTimeL2Ms: 1000,
              borCounterL1ToL2: 5,
              borTxEnsuredMs: 2000,
              demBusoffEventId: 2,
              demBusoffEventName: 'DemEvent_BusOff_1',
              demBusoffDtcHex: '0x00C074',
            },
          ],
        }
      : null,
  };
}

function makeRunningSnapshot({
  protocolVersion = 'HostBatchV3',
  catalog = makeNmCatalog({ protocolVersion }),
  nmChannels = [],
  traces = [],
  allChannelsBusSleep = false,
  nvShutdownCommitted = false,
} = {}) {
  return {
    state: 'running',
    freshness: 'fresh',
    staleReason: null,
    protocolVersion,
    binaryPath: '/tmp/ecu_host_batch',
    sourceDirectory: '/tmp/ecu-src',
    buildDirectory: '/tmp/build',
    epochMs: 200,
    activeSession: 1,
    s3RemainingMs: null,
    activeSecurityLevel: 0,
    securityAttemptCount: 0,
    securityDelayRemainingMs: 0,
    securityLevelStates: [],
    dtcSettingEnabled: true,
    nvStoreActive: true,
    nvStoreLabel: 'nv-store',
    allChannelsBusSleep,
    nvShutdownCommitted,
    catalog,
    channelModes: { 0: 'started', 1: 'started' },
    nmChannels,
    signals: [],
    traces,
    lastUds: null,
    rawLogTail: [],
  };
}

describe('#774 PR-5 Network Management Workbench & HostBatchV3 Testbench (12 Counterexamples)', () => {
  test('CE-1: legacy CDD / Ecu_HostBusSM project renders honest unconfigured NM, CDD CanSM, and hides Testbench NM console', () => {
    const projection = buildNmProjection({ includeNm: false, includeCanSm: false });
    const commModel = buildCommunicationModel(projection, null, [], new Map(), new Map());
    const diagModel = buildDiagnosticsModel(projection, null, []);
    const schedModel = buildSchedulingModel(projection, null, [], commModel);
    const arch = buildArchitectureModel(
      projection,
      groupedObjectTree(projection.objects),
      new Map(),
      null,
      commModel,
      diagModel,
      schedModel,
      [],
    );
    const canNm = arch.modules.CanNm;
    const canSm = arch.modules.CanSM;
    expect(canNm.present).toBe(false);
    expect(arch.modules.Nm.present).toBe(false);
    expect(arch.paths.Nm).toBeUndefined();
    expect(canNm.planned).toBeFalsy();
    expect(canSm.present).toBe(false);
    expect(canSm.planned).toBeFalsy();

    // CommunicationView NM sub-tab shows honest unconfigured / CDD notices
    const commCtrl = mockController({
      workspace: mockWorkspace(),
      projection,
      commFocus: { channel: 'CAN0', subTab: 'nm' },
    });
    const commView = render(React.createElement(CommunicationView, { controller: commCtrl }));
    expect(commView.getByTestId('comm-nm-panel')).toBeTruthy();
    expect(commView.getByTestId('comm-nm-unconfigured-notice')).toBeTruthy();
    expect(commView.getByTestId('comm-cansm-cdd-notice')).toBeTruthy();

    // TestbenchView hides 5-state NM console and keeps the CAN controller mode control
    const v2Catalog = makeNmCatalog({ protocolVersion: 'HostBatchV2', includeNm: false });
    const tbCtrl = mockController({
      capabilities: mockCapabilities(),
      workspace: mockWorkspace(),
      projection,
      testbenchSnapshot: makeRunningSnapshot({
        protocolVersion: 'HostBatchV2',
        catalog: v2Catalog,
      }),
    });
    const tbView = render(React.createElement(TestbenchView, { controller: tbCtrl }));
    expect(tbView.queryByTestId('tb-nm-console')).toBeNull();
    expect(tbView.getByTestId('tb-protocol-badge').textContent).toBe('C99 + FreeRTOS SC1');
    expect(tbView.container.textContent).not.toContain('HostBatch');
  });

  test('CE-2: configured CanNm/CanSM/ComM light up role-blue with 0 M2 badges, direct CanNm->CanIf path (zero PduR), CanSM->Dem path, and jump to comm nm subTab', () => {
    const projection = buildNmProjection({ includeNm: true, includeCanSm: true, includeDem: true });
    const controller = mockController({ workspace: mockWorkspace(), projection });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));

    for (const modName of ['CanNm', 'CanSM', 'ComM', 'Nm']) {
      const card = view.container.querySelector(`[data-mod="${modName}"]`);
      expect(card).toBeTruthy();
      expect(card.dataset.present).toBe('true');
      expect(card.dataset.role).toBe('blue');
      expect(card.className).not.toContain('is-planned');
      expect(card.textContent).not.toContain('M2');
    }
    // Stale M2 badges and legend are completely retired across the entire canvas
    expect(view.container.textContent).not.toContain('M2');
    expect(view.container.querySelector('[data-mod="IoHwAb"]').textContent).not.toContain('M4');
    expect(view.container.querySelector('[data-mod="IoHwAb"]').className).not.toContain('planned');
    expect(view.container.querySelector('[data-mod="CanTrcv"]').textContent).not.toContain('M4');
    expect(view.container.querySelector('[data-mod="CanTrcv"]').className).not.toContain('planned');
    expect(view.container.querySelector('[data-mod="MemIf"]').textContent).not.toContain('M5');
    expect(view.container.querySelector('[data-mod="MemIf"]').className).not.toContain('planned');
    expect(view.container.querySelector('[data-mod="Fls"]').className).not.toContain('planned');
    const lsdurCard = view.container.querySelector('[data-mod="LSduR"]');
    expect(lsdurCard.className).not.toContain('planned');
    expect(lsdurCard.dataset.present).toBe('true');
    expect(lsdurCard.dataset.role).toBe('blue');
    expect(lsdurCard.textContent).toContain('PduR / CanTp ↔ CanIf');

    // Hover CanNm -> direct CanNm -> CanIf -> Can -> VHOST, ZERO PduR / LSduR
    const canNmCard = view.container.querySelector('[data-mod="CanNm"]');
    fireEvent.mouseEnter(canNmCard);
    expect(view.container.querySelector('[data-mod="CanIf"]').className).toContain('path-active');
    expect(view.container.querySelector('[data-mod="PduR"]').className).not.toContain(
      'path-active',
    );
    expect(view.container.querySelector('[data-mod="LSduR"]').className).not.toContain(
      'path-active',
    );
    expect(view.container.querySelector('[data-edge="CanNm->CanIf"]')).toBeTruthy();
    expect(view.container.querySelector('[data-edge="Nm->CanNm"]')).toBeTruthy();
    expect(view.container.querySelector('[data-edge="CanNm->PduR"]')).toBeNull();
    expect(view.container.querySelector('[data-edge="PduR->CanNm"]')).toBeNull();

    // Hover CanSM -> includes CanSM -> Dem and omits unconfigured CanTrcv edge
    const canSmCard = view.container.querySelector('[data-mod="CanSM"]');
    fireEvent.mouseEnter(canSmCard);
    expect(view.container.querySelector('[data-mod="Dem"]').className).toContain('path-active');
    expect(view.container.querySelector('[data-edge="CanSM->Dem"]')).toBeTruthy();
    expect(view.container.querySelector('[data-edge="CanIf->CanTrcv"]')).toBeNull();

    const nmCard = view.container.querySelector('[data-mod="Nm"]');
    for (const [activate, deactivate] of [
      [fireEvent.mouseEnter, fireEvent.mouseLeave],
      [fireEvent.focus, fireEvent.blur],
    ]) {
      activate(nmCard);
      expect(nmCard.classList.contains('path-origin')).toBe(true);
      for (const edge of ['ComM->Nm', 'Nm->CanNm', 'CanNm->CanIf', 'CanIf->Can']) {
        expect(view.container.querySelector(`[data-edge="${edge}"]`)).toBeTruthy();
      }
      expect(view.container.querySelector('[data-edge="ComM->CanNm"]')).toBeNull();
      deactivate(nmCard);
      expect(nmCard.classList.contains('path-origin')).toBe(false);
    }
    fireEvent.click(nmCard);
    expect(controller.setCommFocus).toHaveBeenCalledWith({ subTab: 'nm' });
    expect(controller.openDocument).toHaveBeenCalledWith({ kind: 'communication' });
  });

  test('CE-3 & CE-10: dual-channel NM 5-state console isolates CAN0 vs CAN1', () => {
    const catalog = makeNmCatalog({ protocolVersion: 'HostBatchV3' });
    catalog.networkManagement.channels[1].controllableUser = false;
    const snapshot = makeRunningSnapshot({
      protocolVersion: 'HostBatchV3',
      catalog,
      nmChannels: [
        {
          commChannelId: 0,
          controllerId: 0,
          channelName: 'CAN0',
          commState: 'FULL_COM_NETWORK_REQUESTED',
          commMode: 'FULL_COM',
          cansmState: 'FULL_COM',
          nmState: 'NORMAL_OPERATION',
          localRequest: true,
          borCounter: 0,
          busOffSustained: false,
        },
        {
          commChannelId: 1,
          controllerId: 1,
          channelName: 'CAN1',
          commState: 'NO_COM_NO_PENDING_REQUEST',
          commMode: 'NO_COM',
          cansmState: 'NO_COM',
          nmState: 'BUS_SLEEP',
          localRequest: false,
          borCounter: 0,
          busOffSustained: false,
        },
      ],
    });
    const controller = mockController({
      capabilities: mockCapabilities(),
      workspace: mockWorkspace(),
      projection: buildNmProjection(),
      testbenchSnapshot: snapshot,
    });
    const view = render(React.createElement(TestbenchView, { controller }));
    expect(view.getByTestId('tb-protocol-badge').textContent).toBe('C99 + FreeRTOS SC1');
    expect(view.container.textContent).not.toContain('HostBatch');
    expect(view.container.querySelector('[data-nm-state="NORMAL_OPERATION"]').dataset.active).toBe(
      'true',
    );
    expect(view.container.querySelector('[data-nm-state="BUS_SLEEP"]').dataset.active).toBe(
      'false',
    );

    // Switch to CAN1 -> Bus-Sleep active, Normal Op inactive
    fireEvent.click(view.getByTestId('tb-nm-ch-CAN1'));
    const request = view.getByTestId('tb-nm-comm-full');
    expect(request.disabled).toBe(true);
    expect(request.title).toContain('ComMUser');
    expect(request.title).not.toContain('HostBatch');
    expect(view.container.querySelector('[data-nm-state="BUS_SLEEP"]').dataset.active).toBe('true');
    expect(view.container.querySelector('[data-nm-state="NORMAL_OPERATION"]').dataset.active).toBe(
      'false',
    );
  });

  test('CE-4, CE-5, CE-6: Prepare Bus-Sleep wakeup, mixed Standard/Extended NM Rx preview, RMR injection, and honest sleep-ready vs verified NV shutdown commit badges', () => {
    const catalog = makeNmCatalog({ nodeDetectionEnabled: true, cbvPosition: 'CANNM_PDU_BYTE_1' });
    const snapshot = makeRunningSnapshot({
      catalog,
      allChannelsBusSleep: true,
      nvShutdownCommitted: false,
      nmChannels: [
        {
          commChannelId: 0,
          controllerId: 0,
          channelName: 'CAN0',
          commState: 'SILENT_COM',
          commMode: 'SILENT_COM',
          cansmState: 'SILENT_COM',
          nmState: 'PREPARE_BUS_SLEEP',
          localRequest: false,
          borCounter: 0,
          busOffSustained: false,
        },
      ],
      traces: [
        {
          id: 1,
          epochMs: 2500,
          channelId: 0,
          channelName: 'CAN0',
          direction: 'SYS',
          kind: 'system',
          isNm: true,
          canId: null,
          extended: false,
          fd: false,
          dlc: 0,
          payloadHex: 'BUS_SLEEP_READY (NV on shutdown)',
          frameId: null,
          frameName: null,
          summary: '全通道已进入 Bus-Sleep 就绪态（执行温重启或正常停机时触发关机 NV 落盘）',
          signals: [],
        },
      ],
    });
    const controller = mockController({
      capabilities: mockCapabilities(),
      workspace: mockWorkspace(),
      projection: buildNmProjection(),
      testbenchSnapshot: snapshot,
    });
    const view = render(React.createElement(TestbenchView, { controller }));
    // Bus-Sleep readiness must NOT falsely claim NV shutdown has already committed
    expect(view.getByTestId('tb-status-bus-sleep')).toBeTruthy();
    expect(view.queryByTestId('tb-status-nv-committed')).toBeNull();
    expect(view.container.textContent).not.toContain('EcuM_GoDown');

    // Default node 0x02 matches standard endpoint 0x502 (3-digit hex)
    expect(view.getByTestId('tb-nm-inject-btn').textContent).toContain('0x502');

    // Switching remote node to 0x09 matches extended endpoint 0x18FF5009 (8-digit hex)
    const rmr = view.getByTestId('tb-nm-rmr-checkbox');
    expect(rmr.disabled).toBe(false);
    fireEvent.click(rmr);
    fireEvent.change(view.getByTestId('tb-nm-source-node'), { target: { value: '0x09' } });
    expect(view.getByTestId('tb-nm-inject-btn').textContent).toContain('0x18FF5009');
    fireEvent.click(view.getByTestId('tb-nm-inject-btn'));
    expect(controller.injectVirtualEcuNmFrame).toHaveBeenCalledWith({
      channelId: 0,
      sourceNodeId: 0x09,
      repeatMsgRequest: true,
      userDataHex: null,
      advanceMs: null,
    });

    // Verified clean shutdown with --nv-store displays tb-status-nv-committed
    cleanup();
    const committedCtrl = mockController({
      capabilities: mockCapabilities(),
      workspace: mockWorkspace(),
      projection: buildNmProjection(),
      testbenchSnapshot: makeRunningSnapshot({
        catalog,
        allChannelsBusSleep: true,
        nvShutdownCommitted: true,
        nmChannels: snapshot.nmChannels,
      }),
    });
    const committedView = render(React.createElement(TestbenchView, { controller: committedCtrl }));
    expect(committedView.getByTestId('tb-status-nv-committed')).toBeTruthy();

    // When nodeDetectionEnabled is false, RMR checkbox is honestly disabled
    cleanup();
    const noRmrCatalog = makeNmCatalog({ nodeDetectionEnabled: false });
    const noRmrCtrl = mockController({
      capabilities: mockCapabilities(),
      workspace: mockWorkspace(),
      projection: buildNmProjection(),
      testbenchSnapshot: makeRunningSnapshot({
        catalog: noRmrCatalog,
        nmChannels: snapshot.nmChannels,
      }),
    });
    const noRmrView = render(React.createElement(TestbenchView, { controller: noRmrCtrl }));
    expect(noRmrView.getByTestId('tb-nm-rmr-checkbox').disabled).toBe(true);
  });

  test('CE-7: passive mode gates local FULL_COM in Testbench and renders honest read-only mode + ECUC tree jump in CommunicationView', () => {
    const passiveProj = buildNmProjection({ passiveMode: true });
    const selectObject = vi.fn();
    const commCtrl = mockController({
      workspace: mockWorkspace(),
      projection: passiveProj,
      commFocus: { channel: 'CAN0', subTab: 'nm' },
      selectObject,
      stageChange: vi.fn(),
    });
    const commView = render(React.createElement(CommunicationView, { controller: commCtrl }));
    expect(commView.getByTestId('comm-nm-tx-passive-hint')).toBeTruthy();
    expect(commView.getByTestId('comm-nm-global-passive-value').textContent).toContain('PASSIVE');
    expect(commView.getByTestId('comm-nm-global-passive-note')).toBeTruthy();

    // Honest jump button navigates directly to CanNmGlobalConfig instead of staging half-migrated edits
    fireEvent.click(commView.getByTestId('comm-nm-global-passive-jump'));
    expect(selectObject).toHaveBeenCalledWith('cannm-global');
    expect(commCtrl.stageChange).not.toHaveBeenCalled();

    // TestbenchView disables local FULL_COM request in passive mode while allowing remote NM injection
    const passiveCatalog = makeNmCatalog({ passiveMode: true });
    const tbCtrl = mockController({
      capabilities: mockCapabilities(),
      workspace: mockWorkspace(),
      projection: passiveProj,
      testbenchSnapshot: makeRunningSnapshot({
        catalog: passiveCatalog,
        nmChannels: [
          {
            commChannelId: 0,
            controllerId: 0,
            channelName: 'CAN0',
            commState: 'NO_COM_NO_PENDING_REQUEST',
            commMode: 'NO_COM',
            cansmState: 'NO_COM',
            nmState: 'BUS_SLEEP',
            localRequest: false,
            borCounter: 0,
            busOffSustained: false,
          },
        ],
      }),
    });
    const tbView = render(React.createElement(TestbenchView, { controller: tbCtrl }));
    expect(tbView.getByTestId('tb-nm-comm-full').disabled).toBe(true);
    expect(tbView.getByTestId('tb-nm-inject-btn').disabled).toBe(false);
  });

  test('CE-8: Bus-Off L1 -> L2 display, sustained BUS_OFF_HOLD/CLEAR actions, Dem DTC hint, and NM trace filter', () => {
    const catalog = makeNmCatalog();
    const snapshot = makeRunningSnapshot({
      catalog,
      nmChannels: [
        {
          commChannelId: 0,
          controllerId: 0,
          channelName: 'CAN0',
          commState: 'FULL_COM_NETWORK_REQUESTED',
          commMode: 'SILENT_COM',
          cansmState: 'BUS_OFF',
          nmState: 'NORMAL_OPERATION',
          localRequest: true,
          borCounter: 5,
          busOffSustained: true,
        },
      ],
      traces: [
        {
          id: 1,
          epochMs: 100,
          channelId: 0,
          channelName: 'CAN0',
          direction: 'Tx',
          kind: 'nm',
          isNm: true,
          canId: 0x501,
          extended: false,
          fd: false,
          dlc: 8,
          payloadHex: '01 00 FF FF FF FF FF FF',
          frameId: null,
          frameName: 'NM Tx',
          summary: 'NM Tx · Node 0x01 · CBV 0x00',
          signals: [],
        },
        {
          id: 2,
          epochMs: 120,
          channelId: 0,
          channelName: 'CAN0',
          direction: 'Tx',
          kind: 'can',
          isNm: false,
          canId: 0x321,
          extended: false,
          fd: false,
          dlc: 4,
          payloadHex: '00 00 00 01',
          frameId: null,
          frameName: 'AppFrame',
          summary: 'AppFrame',
          signals: [],
        },
      ],
    });
    const controller = mockController({
      capabilities: mockCapabilities(),
      workspace: mockWorkspace(),
      projection: buildNmProjection(),
      testbenchSnapshot: snapshot,
    });
    const view = render(React.createElement(TestbenchView, { controller }));
    expect(view.getByTestId('tb-nm-bor-status').textContent).toContain('L2');
    expect(view.getByTestId('tb-nm-bor-dtc-hint').textContent).toContain('0x00C073');

    // Sustained Bus-Off is active -> button dispatches latch_off
    fireEvent.click(view.getByTestId('tb-nm-busoff-latch'));
    expect(controller.injectVirtualEcuBusOff).toHaveBeenCalledWith({
      channelId: 0,
      mode: 'latch_off',
      advanceMs: null,
    });

    // NM filter chip filters out non-NM CAN traces
    const nmFilterBtn = Array.from(
      view.container.querySelectorAll('.tb-trace-toolbar .seg-btn'),
    ).find((btn) => btn.textContent.trim() === 'NM');
    expect(nmFilterBtn).toBeTruthy();
    fireEvent.click(nmFilterBtn);
    const rows = view.container.querySelectorAll('.tb-trace-table tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Node 0x01');
  });

  test('CE-9: CommunicationView NM panel shows amber timing warning and preserves Hex equivalence without fake dirty', () => {
    const badTimingProj = buildNmProjection({
      timeoutSec: '0.2',
      msgCycleSec: '0.2',
      repeatMsgSec: '0.1',
    });
    const stageChange = vi.fn();
    const discardChanges = vi.fn();
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: badTimingProj,
      commFocus: { channel: 'CAN0', subTab: 'nm' },
      stageChange,
      discardChanges,
    });
    const view = render(React.createElement(CommunicationView, { controller }));
    expect(view.getByTestId('comm-nm-timing-warning')).toBeTruthy();

    // Equivalent hex input ('0x0501' / '1281' for 0x501) must NOT stage a fake dirty edit
    const txInput = view.container.querySelector('[data-field-id="f-nm-tx0-canid"]');
    expect(txInput.value).toBe('0x501');
    fireEvent.change(txInput, { target: { value: '0x0501' } });
    fireEvent.blur(txInput);
    expect(stageChange).not.toHaveBeenCalled();

    // Non-equivalent value ('0x505') stages integer lexeme '1285'
    fireEvent.change(txInput, { target: { value: '0x505' } });
    fireEvent.blur(txInput);
    expect(stageChange).toHaveBeenCalledWith(
      expect.objectContaining({
        changeId: 'f-nm-tx0-canid',
        value: { state: 'explicit', value: { kind: 'integer', lexeme: '1285' } },
      }),
    );
  });

  test('CE-11 & CE-12: zero native <select> elements and zero hardcoded hex colors in added NM CSS', () => {
    const projection = buildNmProjection();
    const commView = render(
      React.createElement(CommunicationView, {
        controller: mockController({
          workspace: mockWorkspace(),
          projection,
          commFocus: { channel: 'CAN0', subTab: 'nm' },
        }),
      }),
    );
    expect(commView.container.querySelectorAll('select')).toHaveLength(0);
    cleanup();

    const tbView = render(
      React.createElement(TestbenchView, {
        controller: mockController({
          capabilities: mockCapabilities(),
          workspace: mockWorkspace(),
          projection,
          testbenchSnapshot: makeRunningSnapshot(),
        }),
      }),
    );
    expect(tbView.container.querySelectorAll('select')).toHaveLength(0);

    // Check added NM CSS sections contain zero hardcoded hex colors (anchored on real selectors)
    const commCss = fs.readFileSync(
      path.join(__dirname, '../src/features/views/CommunicationView.css'),
      'utf8',
    );
    const tbCss = fs.readFileSync(
      path.join(__dirname, '../src/features/views/TestbenchView.css'),
      'utf8',
    );
    const assertNoRawHexInSection = (css, marker, expectedSelector) => {
      const idx = css.indexOf(marker);
      expect(idx, `expected CSS marker "${marker}" to exist`).toBeGreaterThanOrEqual(0);
      const section = css.slice(idx);
      expect(section.length).toBeGreaterThanOrEqual(50);
      expect(section).toContain(expectedSelector);
      expect(section).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    };
    assertNoRawHexInSection(commCss, '.comm-nm-panel', '.comm-nm');
    assertNoRawHexInSection(tbCss, '.tb-nm-stepper', '.tb-nm');
    expect(() =>
      assertNoRawHexInSection(
        '.comm-nm-panel { color: #ff0000; background: var(--surface); padding: 8px; }',
        '.comm-nm-panel',
        '.comm-nm',
      ),
    ).toThrow();
    expect(() => assertNoRawHexInSection(commCss, 'nonexistent-marker', '.comm-nm')).toThrow();

    // Verify model builds cleanly for dual-channel NM without throwing
    const commModel = buildCommunicationModel(projection, null, [], new Map(), new Map());
    const diagModel = buildDiagnosticsModel(projection, null, []);
    const nmModel = buildNetworkManagementModel(projection, null, [], commModel, diagModel);
    expect(nmModel.hasCanNm).toBe(true);
    expect(nmModel.channels[0].canNm?.txCanIdDisplay).toBe('0x501');
    expect(nmModel.channels[0].canSm?.demEventName).toBe('DemEvent_BusOff_0');
  });

  test('ComM channel fallback never steals a ComMChannel explicitly bound to a later CanController', () => {
    const objects = [
      makeObj('mod-can', null, '/Config/Can', 'Can', '/AUTOSAR/EcucDefs/Can', true),
      makeObj(
        'can-ctrl-0',
        'mod-can',
        '/Config/Can/CAN0',
        'CAN0',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      ),
      makeObj(
        'can-ctrl-1',
        'mod-can',
        '/Config/Can/CAN1',
        'CAN1',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      ),
      makeObj('mod-canif', null, '/Config/CanIf', 'CanIf', '/AUTOSAR/EcucDefs/CanIf', true),
      makeObj(
        'canif-ctrl-0',
        'mod-canif',
        '/Config/CanIf/CanIfCtrl0',
        'CanIfCtrl0',
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
      ),
      makeObj(
        'canif-ctrl-1',
        'mod-canif',
        '/Config/CanIf/CanIfCtrl1',
        'CanIfCtrl1',
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
      ),
      makeObj('mod-comm', null, '/Config/ComM', 'ComM', '/AUTOSAR/EcucDefs/ComM', true),
      makeObj(
        'comm-ch-b',
        'mod-comm',
        '/Config/ComM/ComMChannel_B',
        'ComMChannel_B',
        '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
      ),
      makeObj('mod-cansm', null, '/Config/CanSM', 'CanSM', '/AUTOSAR/EcucDefs/CanSM', true),
      makeObj(
        'cansm-net-b',
        'mod-cansm',
        '/Config/CanSM/CanSMManagerNetwork_B',
        'CanSMManagerNetwork_B',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
      ),
      makeObj(
        'cansm-ctrl-b',
        'cansm-net-b',
        '/Config/CanSM/CanSMManagerNetwork_B/CanSMController_B',
        'CanSMController_B',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
      ),
    ];
    const fields = [
      makeField(
        'f-can-id-0',
        'can-ctrl-0',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        'integer',
        '0',
      ),
      makeField(
        'f-can-id-1',
        'can-ctrl-1',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        'integer',
        '1',
      ),
      makeRef(
        'f-canif-ref-0',
        'canif-ctrl-0',
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        '/Config/Can/CAN0',
        'can-ctrl-0',
      ),
      makeRef(
        'f-canif-ref-1',
        'canif-ctrl-1',
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        '/Config/Can/CAN1',
        'can-ctrl-1',
      ),
      makeField(
        'f-comm-b-id',
        'comm-ch-b',
        '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMChannelId',
        'integer',
        '1',
      ),
      makeField(
        'f-comm-b-bus',
        'comm-ch-b',
        '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel/ComMBusType',
        'enumeration',
        'COMM_BUS_TYPE_CAN',
      ),
      makeRef(
        'f-cansm-net-comm',
        'cansm-net-b',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMComMNetworkHandleRef',
        '/Config/ComM/ComMChannel_B',
        'comm-ch-b',
      ),
      makeRef(
        'f-cansm-ctrl-id',
        'cansm-ctrl-b',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController/CanSMControllerId',
        '/Config/CanIf/CanIfCtrl1',
        'canif-ctrl-1',
      ),
      makeField(
        'f-cansm-bor-l1',
        'cansm-net-b',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMBorTimeL1',
        'float',
        '0.05',
      ),
      makeField(
        'f-cansm-bor-l2',
        'cansm-net-b',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMBorTimeL2',
        'float',
        '0.2',
      ),
      makeField(
        'f-cansm-bor-cnt',
        'cansm-net-b',
        '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMBorCounterL1ToL2',
        'integer',
        '3',
      ),
    ];
    const projection = mockProjection({ objects, fields });
    const commModel = buildCommunicationModel(projection, null, [], new Map(), new Map());
    const diagModel = buildDiagnosticsModel(projection, null, []);
    const nmModel = buildNetworkManagementModel(projection, null, [], commModel, diagModel);

    // CAN0 has no CanSM binding and must stay unconfigured instead of stealing CAN1's ComMChannel_B.
    expect(nmModel.byChannelId.CAN0.comMChannelObjectId).toBeNull();
    expect(nmModel.byChannelId.CAN0.canSm).toBeNull();
    expect(nmModel.byChannelId.CAN1.comMChannelObjectId).toBe('comm-ch-b');
    expect(nmModel.byChannelId.CAN1.comMChannelName).toBe('ComMChannel_B');
    expect(nmModel.byChannelId.CAN1.canSm).not.toBeNull();
  });

  test('CommunicationView sub-tab switch after commFocus persists CAN1 instead of snapping back to CAN0', () => {
    const projection = buildNmProjection();
    let commFocus = { channel: 'CAN1', subTab: 'nm' };
    const setCommFocus = vi.fn((next) => {
      commFocus = next;
    });
    const makeCtrl = () =>
      mockController({
        workspace: mockWorkspace({ name: 'DualChFocus', integrationCandidate: true }),
        capabilities: mockCapabilities({ language: 'zh-CN' }),
        projection,
        commFocus,
        setCommFocus,
      });

    const view = render(React.createElement(CommunicationView, { controller: makeCtrl() }));
    const ch1Tab = () => view.getByRole('tab', { name: /CAN1/ });
    const ch0Tab = () => view.getByRole('tab', { name: /CAN0/ });
    expect(ch1Tab().getAttribute('aria-selected')).toBe('true');
    expect(view.getByTestId('comm-nm-panel')).toBeTruthy();

    // Switch sub-tab from NM back to Matrix -> commFocus clears, yet CAN1 must remain selected!
    fireEvent.click(view.getByTestId('comm-subtab-matrix'));
    expect(setCommFocus).toHaveBeenCalledWith(null);
    view.rerender(React.createElement(CommunicationView, { controller: makeCtrl() }));

    expect(ch1Tab().getAttribute('aria-selected')).toBe('true');
    expect(ch0Tab().getAttribute('aria-selected')).toBe('false');

    // Also verify CAN0 CanSM ladder summary distinguishes first-fault PREFAILED from L1 -> L2 wait escalation
    fireEvent.click(ch0Tab());
    fireEvent.click(view.getByTestId('comm-subtab-nm'));
    const ladderSummary = view.getByTestId('comm-cansm-ladder-summary').textContent ?? '';
    expect(ladderSummary).toContain('PREFAILED');

    // When no Dem event is bound on CanSM, ladder summary omits unconditional Dem PREFAILED reporting
    cleanup();
    const noDemView = render(
      React.createElement(CommunicationView, {
        controller: mockController({
          workspace: mockWorkspace({ name: 'NoDemBor', integrationCandidate: true }),
          capabilities: mockCapabilities({ language: 'zh-CN' }),
          projection: buildNmProjection({ includeDem: false }),
          commFocus: { channel: 'CAN0', subTab: 'nm' },
        }),
      }),
    );
    const noDemSummary = noDemView.getByTestId('comm-cansm-ladder-summary').textContent ?? '';
    expect(noDemSummary).not.toContain('PREFAILED');
    expect(noDemSummary).toMatch(/no Dem event bound|未绑定 Dem/);
  });
});
