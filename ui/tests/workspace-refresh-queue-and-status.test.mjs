// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { beginMainResync, isMainResyncCurrent } from '../src/app/refreshQueue';
import { useWorkbench } from '../src/app/useWorkbench';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { formatSignalScaling, indexProjection } from '../src/features/views/model';
import { collectCanChannels } from '../src/features/views/model/canChannels';
import { message, previewLanguage, translate } from '../src/i18n';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(undefined),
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

function makeDbcLikeProjection({
  fingerprint = 'inst-1:1',
  canId = '256',
  dirty = false,
  clusterName = 'rivian_primary_actuator',
  sourceSha = 'sha-extract-v1',
} = {}) {
  return mockProjection({
    workspaceEpoch: 'inst-1',
    inputFingerprint: fingerprint,
    projectPath: '/workspace/demo.autra',
    dirty,
    sources: [
      {
        sourceId: 'src-extract',
        path: 'extract/SystemExtract.arxml',
        role: 'extract',
        readonly: false,
        sha256: sourceSha,
      },
      {
        sourceId: 'src-ecuc',
        path: 'config/Ecuc.arxml',
        role: 'ecuc',
        readonly: false,
        sha256: `sha-ecuc-${fingerprint}`,
      },
    ],
    objects: [
      {
        objectId: 'cluster-1',
        parentId: null,
        sourceId: 'src-extract',
        path: `/Extract/${clusterName}`,
        shortName: clusterName,
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'phys-1',
        parentId: 'cluster-1',
        sourceId: 'src-extract',
        path: `/Extract/${clusterName}/Channel`,
        shortName: 'Channel',
        kind: 'CAN-PHYSICAL-CHANNEL',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'can-ctrl-0',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Ecuc/Can/CanConfigSet/Controller',
        shortName: 'Controller',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-ctrl-0',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Ecuc/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg_0',
        shortName: 'CanIfCtrlCfg_0',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-hrh-0',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Ecuc/CanIf/CanIfInitCfg/CanIfInitHohCfg/Receive',
        shortName: 'Receive',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'ecuc-pdu-rx',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Ecuc/EcuC/EcucConfigSet/EcucPduCollection/ActuatorCmdPdu',
        shortName: 'ActuatorCmdPdu',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-rx-1',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Ecuc/CanIf/CanIfInitCfg/ActuatorCmdRx',
        shortName: 'ActuatorCmdRx',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'com-ipdu-rx',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Ecuc/Com/ComConfig/ActuatorCmd',
        shortName: 'ActuatorCmd',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
        writable: true,
        reason: null,
      },
      {
        objectId: 'com-sig-torque',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Ecuc/Com/ComConfig/TorqueTarget',
        shortName: 'TorqueTarget',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
        writable: true,
        reason: null,
      },
      // 4 local PduRRoutingPath entries that previously flashed as "4 条路由" during refresh
      ...[1, 2, 3, 4].map((idx) => ({
        objectId: `pdur-path-${idx}`,
        parentId: null,
        sourceId: 'src-ecuc',
        path: `/Ecuc/PduR/PduRRoutingTables/PduRRoutingTable/Route_${idx}`,
        shortName: `Route_${idx}`,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/PduR/PduRRoutingTables/PduRRoutingTable/PduRRoutingPath',
        writable: true,
        reason: null,
      })),
    ],
    fields: [
      {
        fieldId: 'f-can-ctrl-id',
        objectId: 'can-ctrl-0',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: null,
      },
      {
        fieldId: 'f-can-baud',
        objectId: 'can-ctrl-0',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: null,
      },
      {
        fieldId: 'f-canif-ctrl-ref',
        objectId: 'canif-ctrl-0',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/Can/CanConfigSet/Controller',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'can-ctrl-0' },
        },
      },
      {
        fieldId: 'f-canif-hrh-ctrl-ref',
        objectId: 'canif-hrh-0',
        definitionId:
          '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg_0',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-ctrl-0' },
        },
      },
      {
        fieldId: 'f-ecuc-pdu-trig',
        objectId: 'ecuc-pdu-rx',
        definitionId:
          '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 0,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: `/Extract/${clusterName}/Channel/Ft_ActuatorCmd`,
          dest: 'CAN-FRAME-TRIGGERING',
          target: null,
        },
      },
      {
        fieldId: 'f-rx-hrh-ref',
        objectId: 'canif-rx-1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/CanIfInitCfg/CanIfInitHohCfg/Receive',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-hrh-0' },
        },
      },
      {
        fieldId: 'f-rx-pdu-ref',
        objectId: 'canif-rx-1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/EcuC/EcucConfigSet/EcucPduCollection/ActuatorCmdPdu',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ecuc-pdu-rx' },
        },
      },
      {
        fieldId: 'f-rx-canid',
        objectId: 'canif-rx-1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: canId } },
        defaultValue: null,
        enumeration: [],
        minimum: 0,
        maximum: 536870911,
        reference: null,
      },
      {
        fieldId: 'f-rx-dlc',
        objectId: 'canif-rx-1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
        defaultValue: null,
        enumeration: [],
        minimum: 1,
        maximum: 64,
        reference: null,
      },
      {
        fieldId: 'f-com-pdu-ref',
        objectId: 'com-ipdu-rx',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/EcuC/EcucConfigSet/EcucPduCollection/ActuatorCmdPdu',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ecuc-pdu-rx' },
        },
      },
      {
        fieldId: 'f-com-pdu-sig-ref',
        objectId: 'com-ipdu-rx',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 0,
        upperMultiplicity: null,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/Com/ComConfig/TorqueTarget',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'com-sig-torque' },
        },
      },
      {
        fieldId: 'f-sig-start',
        objectId: 'com-sig-torque',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
        defaultValue: null,
        enumeration: [],
        minimum: 0,
        maximum: 63,
        reference: null,
      },
      {
        fieldId: 'f-sig-len',
        objectId: 'com-sig-torque',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
        defaultValue: null,
        enumeration: [],
        minimum: 1,
        maximum: 64,
        reference: null,
      },
      {
        fieldId: 'f-sig-type',
        objectId: 'com-sig-torque',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
        kind: 'enumeration',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'UINT16' } },
        defaultValue: null,
        enumeration: ['UINT8', 'UINT16', 'UINT32'],
        minimum: null,
        maximum: null,
        reference: null,
      },
    ],
  });
}

function makeAssemblyProjection({ revision = 'inst-1:1', bound = false } = {}) {
  return {
    revision,
    readOnlyReason: null,
    compositions: ['/Pipeline/TopComposition'],
    types: [
      {
        path: '/Types/ServerSwc',
        shortName: 'ServerSwc',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        ports: [],
        instances: ['/Pipeline/TopComposition/ServerLeft'],
      },
    ],
    interfaces: [],
    instances: [
      {
        composition: '/Pipeline/TopComposition',
        path: '/Pipeline/TopComposition/ServerLeft',
        shortName: 'ServerLeft',
        typePath: '/Types/ServerSwc',
        typeName: 'ServerSwc',
        typeKind: 'APPLICATION-SW-COMPONENT-TYPE',
        role: 'server',
        objectId: 'inst-server-left',
      },
    ],
    ports: [
      {
        composition: '/Pipeline/TopComposition',
        endpoint: {
          context: '/Pipeline/TopComposition/ServerLeft',
          port: '/Types/ServerSwc/TransformPort',
        },
        shortName: 'TransformPort',
        direction: 'P',
        interfacePath: '/Interfaces/TransformIf',
        interfaceName: 'TransformIf',
        interfaceKind: 'CLIENT-SERVER-INTERFACE',
        specs: [],
        connections: [],
        readOnlyReason: null,
      },
    ],
    connectors: [],
    tasks: [
      {
        path: '/Ecuc/Os/Task_ServerTransform',
        extended: true,
        osEvents: ['/Ecuc/Os/Ev_ServerTransform'],
        reservedPositions: [],
        priority: 10,
        isOwner: true,
      },
    ],
    events: [
      {
        instance: '/Pipeline/TopComposition/ServerLeft',
        instanceShortName: 'ServerLeft',
        runnable: 'ServerTransform',
        event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
        eventShortName: 'Ev_ServerTransform',
        kind: 'OPERATION-INVOKED-EVENT',
        bindingMode: 'mustBind',
        state: bound ? 'bound' : 'unbound',
        task: bound ? '/Ecuc/Os/Task_ServerTransform' : null,
        osEvent: bound ? '/Ecuc/Os/Ev_ServerTransform' : null,
        position: bound ? 0 : null,
        periodSeconds: null,
        sourcePort: '/Types/ServerSwc/TransformPort',
        member: 'Transform',
        mappingPath: bound ? '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0' : null,
        mappingObjectId: bound ? 'map-0' : null,
        issues: [],
      },
    ],
    timingSources: [],
    generationDiagnostics: [],
  };
}

function makeGatewayProjection({ revision = 'inst-1:1', pdurRoutes = [], otherRoutes = [] } = {}) {
  return {
    revision,
    channels: [
      {
        id: 'Controller',
        name: 'rivian_primary_actuator',
        physicalChannelPath: '/Extract/rivian_primary_actuator/Channel',
        clusterPath: '/Extract/rivian_primary_actuator',
        nominalBitrate: 500000,
        dataBitrate: null,
        fdEnabled: false,
      },
    ],
    pdurEndpoints: [],
    comSignals: [],
    pdurRoutes,
    comMappings: [],
    otherRoutes,
    cycles: [],
    canAuthorPduR: false,
    pdurAuthorBlockedReason: null,
    canAuthorComGw: false,
    comGwAuthorBlockedReason: null,
    comGwGenerationSupported: false,
  };
}

function makeInspection({ canId = 256, clusterName = 'rivian_primary_actuator' } = {}) {
  return {
    diagnostics: [],
    description: {
      signals: [
        {
          port: '/Pipeline/ServerLeft/TorqueTarget',
          comSignal: '/Ecuc/Com/ComConfig/TorqueTarget',
          canIfPdu: '/Ecuc/CanIf/CanIfInitCfg/ActuatorCmdRx',
          frame: '/Extract/ActuatorCmdFrame',
          signal: '/Extract/TorqueTargetSignal',
          canId,
          extended: false,
          fd: false,
          dlc: 8,
          startBit: 0,
          bitLength: 16,
          bigEndian: false,
          nativeType: 'uint16',
          initialValue: 0,
          receive: true,
          deadlineMs: 50,
          transmitPeriodMs: null,
        },
      ],
      communicationRuntime: {
        channels: [
          {
            controller: '/Ecuc/Can/CanConfigSet/Controller',
            physicalChannel: `/Extract/${clusterName}/Channel`,
            network: `/Extract/${clusterName}`,
            nominalBitrate: 500000,
            dataBitrate: null,
          },
        ],
      },
      schedule: { entities: [] },
    },
    hostVerification: { applicable: true, summary: 'Ready' },
  };
}

const EXTRACT_SCALING_ARXML = `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR>
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <I-SIGNAL>
          <SHORT-NAME>TorqueTargetSignal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="factor">0.125</SD>
                <SD GID="offset">0</SD>
                <SD GID="unit">Nm</SD>
                <SD GID="signalName">TorqueTarget</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
});

test('BUG-03 full lifecycle: open -> CAN ID edit -> DBC delta -> bind ServerTransform -> undo -> redo has zero operation_active or read failures and updates bindings immediately', async () => {
  let rev = 1;
  let canId = '256';
  let bound = false;
  let dirty = false;
  let history = [];
  let redoStack = [];
  let activeWrite = false;

  const currentFp = () => `inst-1:${rev}`;
  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: rev > 0,
      fingerprint: currentFp(),
      canUndo: history.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: history.at(-1)?.label ?? null,
      redoLabel: redoStack.at(-1)?.label ?? null,
    });
  const currentWorkspace = () =>
    mockWorkspace({
      name: 'RivianActuator',
      dirty,
      integrationCandidate: true,
      memberProject: true,
    });

  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? currentFp(),
    capabilities: currentCaps(),
    value,
  });

  const recordLogErrors = [];
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') {
      return currentCaps();
    }
    if (command === 'take_pending_external_open') {
      return reply(args, null);
    }
    if (command === 'testbench_status') {
      return reply(args, null);
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }));
    }
    if (command === 'gateway_projection') {
      // Read-only queries run safely without contending for write locks
      return reply(args, makeGatewayProjection({ revision: currentFp() }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: currentFp(), bound }));
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection({ canId: Number(canId) }));
    }
    if (command === 'read_project_source') {
      return reply(args, EXTRACT_SCALING_ARXML);
    }
    if (command === 'workspace_view') {
      return reply(args, currentWorkspace());
    }
    if (command === 'open_member_project') {
      rev = 1;
      dirty = false;
      return reply(args, currentWorkspace());
    }
    if (command === 'prepare_configuration_change') {
      return reply(args, { changeRevision: `chg-${rev}`, files: [] });
    }
    if (command === 'apply_configuration_change') {
      if (activeWrite) throw message('backend.workbench.operation_active');
      activeWrite = true;
      try {
        history.push({
          label: 'Edit CAN ID',
          prevCanId: canId,
          prevBound: bound,
          prevDirty: dirty,
        });
        redoStack = [];
        canId = '512';
        dirty = true;
        rev += 1;
        return reply(args, {
          projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
          createdIds: [],
          selectionId: 'canif-rx-1',
        });
      } finally {
        activeWrite = false;
      }
    }
    if (command === 'list_dbc_channels') {
      return reply(args, [
        {
          clusterPath: '/Extract/rivian_primary_actuator',
          clusterShortName: 'rivian_primary_actuator',
          channelName: 'rivian_primary_actuator',
          defaultEcuNode: 'ActuatorEcu',
        },
      ]);
    }
    if (command === 'preview_dbc_delta_update') {
      return reply(args, {
        clusterPath: '/Extract/rivian_primary_actuator',
        targetChannel: 'rivian_primary_actuator',
        dbcPath: args.request.dbcPath,
        ecuNode: 'ActuatorEcu',
        revision: currentFp(),
        canApply: true,
        hasChanges: true,
        files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
        stats: { addedMessages: 2, modifiedMessages: 1, removedMessages: 0 },
      });
    }
    if (command === 'apply_dbc_delta_update') {
      if (activeWrite) throw message('backend.workbench.operation_active');
      activeWrite = true;
      try {
        history.push({ label: 'DBC Delta', prevCanId: canId, prevBound: bound, prevDirty: dirty });
        redoStack = [];
        dirty = true;
        rev += 1;
        return reply(args, {
          workspace: currentWorkspace(),
          projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
          changedFiles: 2,
          stats: { addedMessages: 2, modifiedMessages: 1, removedMessages: 0 },
        });
      } finally {
        activeWrite = false;
      }
    }
    if (command === 'apply_assembly_change') {
      if (activeWrite) throw message('backend.workbench.operation_active');
      activeWrite = true;
      try {
        history.push({
          label: 'Bind ServerTransform',
          prevCanId: canId,
          prevBound: bound,
          prevDirty: dirty,
        });
        redoStack = [];
        bound = true;
        dirty = true;
        rev += 1;
        return reply(args, {
          workspace: currentWorkspace(),
          historyDepth: history.length,
          path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
        });
      } finally {
        activeWrite = false;
      }
    }
    if (command === 'undo_workspace') {
      const entry = history.pop();
      redoStack.push({
        label: entry.label,
        prevCanId: canId,
        prevBound: bound,
        prevDirty: dirty,
      });
      canId = entry.prevCanId;
      bound = entry.prevBound;
      dirty = entry.prevDirty;
      rev += 1;
      return reply(args, {
        label: entry.label,
        workspace: currentWorkspace(),
        projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
      });
    }
    if (command === 'redo_workspace') {
      const entry = redoStack.pop();
      history.push({
        label: entry.label,
        prevCanId: canId,
        prevBound: bound,
        prevDirty: dirty,
      });
      canId = entry.prevCanId;
      bound = entry.prevBound;
      dirty = entry.prevDirty;
      rev += 1;
      return reply(args, {
        label: entry.label,
        workspace: currentWorkspace(),
        projection: makeDbcLikeProjection({ fingerprint: currentFp(), canId, dirty }),
      });
    }
    recordLogErrors.push(`unexpected:${command}`);
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // 1. Open project -> inspect + gateway load on communication view with 0 errors
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/demo.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:1');
    expect(result.current.gatewayProjection?.revision).toBe('inst-1:1');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 2. Edit CAN ID & apply -> zero operation_active, re-validates to done
  act(() => {
    result.current.stageChange({
      op: 'set-value',
      changeId: 'f-rx-canid',
      field: { kind: 'existing', fieldId: 'f-rx-canid' },
      expected: { state: 'explicit', value: { kind: 'integer', lexeme: '256' } },
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '512' } },
    });
  });
  await act(async () => {
    await result.current.applyField('f-rx-canid');
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:2');
    expect(result.current.gatewayProjection?.revision).toBe('inst-1:2');
    expect(result.current.integrationInspection?.description?.signals[0]?.canId).toBe(512);
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 3. DBC delta update -> zero operation_active, validation finishes at done (NOT stale!)
  await act(async () => {
    await result.current.openDbcDeltaUpdate('rivian_primary_actuator', 'delta');
  });
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({
      targetChannel: '/Extract/rivian_primary_actuator',
      dbcPath: '/dbc/rivian_primary_actuator.dbc',
      ecuNode: 'ActuatorEcu',
    });
  });
  await act(async () => {
    await result.current.confirmDbcDeltaUpdate();
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:3');
    expect(result.current.gatewayProjection?.revision).toBe('inst-1:3');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 4. Switch to Scheduling & bind ServerLeft.ServerTransform -> Task_ServerTransform
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => {
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:3');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('unbound');
  });
  await act(async () => {
    await result.current.applyAssemblyChange(
      {
        bind: {
          instance: '/Pipeline/TopComposition/ServerLeft',
          event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
          task: '/Ecuc/Os/Task_ServerTransform',
          osEvent: '/Ecuc/Os/Ev_ServerTransform',
        },
      },
      { revision: 'inst-1:3', label: 'ServerTransform' },
    );
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:4');
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:4');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
    expect(result.current.assemblyProjection?.events[0]?.task).toBe(
      '/Ecuc/Os/Task_ServerTransform',
    );
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 5. Undo -> immediately removes binding, zero read errors
  await act(async () => {
    await result.current.undoWorkspace();
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:5');
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:5');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('unbound');
    expect(result.current.assemblyProjection?.events[0]?.task).toBeNull();
    expect(result.current.stages.validate.state).toBe('done');
  });

  // 6. Redo -> immediately restores binding, zero read errors
  await act(async () => {
    await result.current.redoWorkspace();
  });
  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-1:6');
    expect(result.current.assemblyProjection?.revision).toBe('inst-1:6');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
    expect(result.current.assemblyProjection?.events[0]?.task).toBe(
      '/Ecuc/Os/Task_ServerTransform',
    );
    expect(result.current.stages.validate.state).toBe('done');
  });

  // Assert zero failures across the entire workflow
  const failedLogs = result.current.operationLog.filter((entry) => entry.outcome === 'failed');
  expect(failedLogs).toEqual([]);
  expect(recordLogErrors).toEqual([]);
});

test('BUG-03 + BUG-17④ stale response barrier: delayed old read and validation promises resolving or rejecting late never overwrite newer revision state', async () => {
  let rev = 1;
  let bound = false;
  const staleGateway = Promise.withResolvers();
  const staleAssembly = Promise.withResolvers();
  const staleInspect = Promise.withResolvers();

  const capsFor = (r) =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-2:${r}`,
      canUndo: r > 1,
    });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return capsFor(rev);
    if (command === 'open_member_project') {
      rev = 1;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(1),
        value: mockWorkspace({ name: 'StaleRaceEcu', integrationCandidate: true }),
      };
    }
    if (command === 'project_projection') {
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeDbcLikeProjection({
          fingerprint: `inst-2:${rev}`,
          canId: rev === 1 ? '256' : '777',
        }),
      };
    }
    if (command === 'gateway_projection') {
      if (args.fingerprint === 'inst-2:1') return staleGateway.promise;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeGatewayProjection({ revision: `inst-2:${rev}`, otherRoutes: [] }),
      };
    }
    if (command === 'assembly_projection') {
      if (args.fingerprint === 'inst-2:1') return staleAssembly.promise;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeAssemblyProjection({ revision: `inst-2:${rev}`, bound }),
      };
    }
    if (command === 'inspect_integration') {
      if (args.fingerprint === 'inst-2:1') return staleInspect.promise;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(rev),
        value: makeInspection({ canId: 777 }),
      };
    }
    if (command === 'apply_assembly_change') {
      bound = true;
      rev = 2;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: capsFor(2),
        value: {
          workspace: mockWorkspace({
            name: 'StaleRaceEcu',
            dirty: true,
            integrationCandidate: true,
          }),
          historyDepth: 1,
          path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
        },
      };
    }
    return { inputFingerprint: args.fingerprint, capabilities: capsFor(rev), value: null };
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // Open on rev 1 -> staleInspect and staleAssembly start and stay pending
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/stale.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-2:1'));

  // Advance to rev 2 while rev 1 gateway/assembly/inspect are still pending
  await act(async () => {
    await result.current.applyAssemblyChange(
      {
        bind: {
          instance: '/Pipeline/TopComposition/ServerLeft',
          event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
          task: '/Ecuc/Os/Task_ServerTransform',
          osEvent: '/Ecuc/Os/Ev_ServerTransform',
        },
      },
      { revision: 'inst-2:1' },
    );
  });

  await waitFor(() => {
    expect(result.current.capabilities?.fingerprint).toBe('inst-2:2');
    expect(result.current.assemblyProjection?.revision).toBe('inst-2:2');
    expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
    expect(result.current.gatewayProjection?.revision).toBe('inst-2:2');
    expect(result.current.integrationInspection?.description?.signals[0]?.canId).toBe(777);
  });

  // Now resolve stale rev-1 assembly & inspect late, and reject stale rev-1 gateway late
  await act(async () => {
    staleAssembly.resolve({
      inputFingerprint: 'inst-2:1',
      capabilities: capsFor(1),
      value: makeAssemblyProjection({ revision: 'inst-2:1', bound: false }),
    });
    staleInspect.resolve({
      inputFingerprint: 'inst-2:1',
      capabilities: capsFor(1),
      value: makeInspection({ canId: 256 }),
    });
    staleGateway.reject(new Error('late stale gateway error'));
    await Promise.resolve();
  });

  // Newer rev-2 state and fingerprint must remain completely intact, with zero fake error logs
  expect(result.current.capabilities?.fingerprint).toBe('inst-2:2');
  expect(result.current.assemblyProjection?.revision).toBe('inst-2:2');
  expect(result.current.assemblyProjection?.events[0]?.state).toBe('bound');
  expect(result.current.gatewayProjection?.revision).toBe('inst-2:2');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.integrationInspection?.description?.signals[0]?.canId).toBe(777);
  expect(result.current.operationLog.filter((entry) => entry.outcome === 'failed')).toEqual([]);
});

test('BUG-03 honest failures: real gateway, assembly, and validation failures surface visibly with retry recovery and no infinite loop', async () => {
  let gatewayShouldFail = true;
  let assemblyShouldFail = true;
  let inspectShouldFail = true;
  let gatewayCalls = 0;
  let assemblyCalls = 0;
  let pendingExternalConsumed = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-3:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-3:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/fail.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'FailureTestEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-3:1' }));
    }
    if (command === 'read_project_source') {
      return reply(args, EXTRACT_SCALING_ARXML);
    }
    if (command === 'testbench_status') {
      return reply(args, null);
    }
    if (command === 'gateway_projection') {
      gatewayCalls += 1;
      if (gatewayShouldFail) throw new Error('Simulated PduR gateway read I/O failure');
      return reply(args, makeGatewayProjection({ revision: 'inst-3:1' }));
    }
    if (command === 'assembly_projection') {
      assemblyCalls += 1;
      if (assemblyShouldFail) throw new Error('Simulated SWC assembly read I/O failure');
      return reply(args, makeAssemblyProjection({ revision: 'inst-3:1', bound: false }));
    }
    if (command === 'inspect_integration') {
      if (inspectShouldFail) throw new Error('Simulated integration inspection failure');
      return reply(args, makeInspection());
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));

  // Initial auto-validation fails honestly -> statusbar shows failed + red icon
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('failed');
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).not.toBeNull();
  });

  // Navigate to Communication -> Gateway tab -> real failure banner shown without infinite retry loop
  const commNavBtn = view.getByRole('button', { name: '通信与路由' });
  fireEvent.click(commNavBtn);
  await waitFor(() => expect(view.getByTestId('comm-channel-tab-GW')).toBeTruthy());
  expect(view.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  fireEvent.click(view.getByTestId('comm-channel-tab-GW'));
  await waitFor(() => {
    const banner = view.getByTestId('gw-load-error-banner');
    expect(banner.textContent).toContain('Simulated PduR gateway read I/O failure');
  });
  const gatewayCallsAfterError = gatewayCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(gatewayCalls).toBe(gatewayCallsAfterError);

  // Retry gateway read -> recovers cleanly
  gatewayShouldFail = false;
  fireEvent.click(view.getByTestId('gw-retry-projection-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('gw-load-error-banner')).toBeNull();
    expect(view.getByTestId('comm-channel-tab-GW').textContent).toContain('0 条路由');
  });

  // Navigate to Scheduling -> real assembly failure banner shown without infinite loop -> Retry recovers
  const schedNavBtn = view.getByRole('button', { name: '组件与调度' });
  fireEvent.click(schedNavBtn);
  await waitFor(() => {
    const banner = view.getByTestId('sched-assembly-error-banner');
    expect(banner.textContent).toContain('Simulated SWC assembly read I/O failure');
  });
  const assemblyCallsAfterError = assemblyCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(assemblyCalls).toBe(assemblyCallsAfterError);

  assemblyShouldFail = false;
  fireEvent.click(view.getByTestId('sched-assembly-retry-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('sched-assembly-error-banner')).toBeNull();
    expect(view.getByTestId('scheduling-view').textContent).toContain('ServerTransform');
  });

  // Recover validation by opening Problems and clicking re-validate
  inspectShouldFail = false;
  fireEvent.click(view.getByTestId('statusbar-validation'));
  await waitFor(() => expect(view.getByTestId('problems-validate-btn')).toBeTruthy());
  fireEvent.click(view.getByTestId('problems-validate-btn'));
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });
});

test('BUG-17④ zero transient placeholders: never flashes Controller, uint16 · raw, or stale 4 条路由 while extract and gateway load', async () => {
  expect(formatSignalScaling(null)).toBe('1 · raw');
  expect(formatSignalScaling(undefined)).not.toContain('uint16');

  const extractGate = Promise.withResolvers();
  native.invoke.mockImplementation(async (command) => {
    if (command === 'read_project_source') {
      return extractGate.promise;
    }
    return { inputFingerprint: 'inst-4:1', capabilities: mockCapabilities(), value: null };
  });

  const projection = makeDbcLikeProjection({
    fingerprint: 'inst-4:1',
    clusterName: 'rivian_primary_actuator',
    sourceSha: 'sha-unique-bug17-loading-test',
  });
  const loadingController = mockController({
    native: true,
    workspace: mockWorkspace({ name: 'RivianActuator' }),
    capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-4:1' }),
    projection,
    integrationInspection: null,
    gatewayProjection: null,
    gatewayProjectionStatus: 'loading',
    gatewayProjectionFingerprint: null,
  });

  const view = render(React.createElement(CommunicationView, { controller: loadingController }));

  // Frame 0 while extract ARXML + gateway_projection + inspect_integration are still in-flight:
  // 1) Real cluster name is resolved directly from projection — NEVER "Controller"
  expect(view.getByTestId('comm-channel-tab-rivian_primary_actuator')).toBeTruthy();
  expect(view.queryByTestId('comm-channel-tab-Controller')).toBeNull();
  // 2) Signal scaling shows "—" while extract metadata loads — NEVER "uint16 · raw"
  const scaleCell = view.container.querySelector('[data-signal-scale="com-sig-torque"]');
  expect(scaleCell?.textContent).toBe('—');
  expect(view.container.textContent).not.toContain('uint16 · raw');
  // 3) Gateway tab shows loading state — NEVER fallback "4 条路由"
  const gwTab = view.getByTestId('comm-channel-tab-GW');
  expect(gwTab.textContent).not.toContain('4 条路由');
  expect(gwTab.textContent).toContain('正在加载配置');

  // Resolve extract ARXML and gateway projection -> settles cleanly with real scaling and real 0 routes
  await act(async () => {
    extractGate.resolve({
      inputFingerprint: 'inst-4:1',
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-4:1' }),
      value: EXTRACT_SCALING_ARXML,
    });
    await Promise.resolve();
  });

  const readyController = mockController({
    ...loadingController,
    gatewayProjection: makeGatewayProjection({ revision: 'inst-4:1' }),
    gatewayProjectionStatus: 'ready',
    gatewayProjectionFingerprint: 'inst-4:1',
  });
  view.rerender(React.createElement(CommunicationView, { controller: readyController }));

  await waitFor(() => {
    expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
      '×0.125 + 0 Nm · raw',
    );
    expect(view.getByTestId('comm-channel-tab-GW').textContent).toContain('0 条路由');
  });
});

test('BUG-22② validation statusbar decoupling: build or preview failure keeps passed validation green, while validation failure turns red', async () => {
  let inspectFails = false;
  let pendingExternalConsumed = false;
  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-5:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-5:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/delivery.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DeliveryStatusEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-5:1' }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: 'inst-5:1', bound: false }));
    }
    if (command === 'inspect_integration') {
      if (inspectFails) {
        return reply(args, {
          diagnostics: [
            {
              category: 'input',
              code: 'VALIDATION_ERROR',
              file: 'config/Ecuc.arxml',
              object: '/Ecuc/Com',
              message: 'Validation failed on Com signal',
              remedy: 'Fix Com signal mapping',
            },
          ],
          description: null,
        });
      }
      return reply(args, makeInspection());
    }
    if (command === 'preview_ecu_project') {
      throw [
        {
          category: 'tool',
          code: 'DELIVERY_PREVIEW_FAILED',
          file: null,
          object: null,
          message: 'Source delivery preview failed due to target directory error',
          remedy: 'Select a writable output directory',
        },
      ];
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));

  // Initial validation passes -> green checkmark beside "校验 · 完成"
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.textContent).toContain('校验 · 完成');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });

  // Trigger delivery preview failure (populates integrationIssues so errorCount > 0)
  const deliveryNavBtn = view.getByRole('button', { name: '源码交付' });
  fireEvent.click(deliveryNavBtn);
  await waitFor(() => expect(view.getByRole('button', { name: '预览源码' })).toBeTruthy());
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));

  // Even after delivery preview failure with non-zero errorCount, validation statusbar MUST remain green!
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.textContent).toContain('校验 · 完成');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });

  // Now fail validation itself -> statusbar MUST turn red with CircleX!
  inspectFails = true;
  fireEvent.click(view.getByTestId('statusbar-validation'));
  await waitFor(() => expect(view.getByTestId('problems-validate-btn')).toBeTruthy());
  fireEvent.click(view.getByTestId('problems-validate-btn'));

  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.textContent).toContain('校验 · 失败');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('failed');
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).toBeNull();
  });
});

test('P1-1a: successful cancel advancing R -> R+1 resyncs workspace and main projection so subsequent derived reads succeed', async () => {
  let rev = 1;
  const delayedPreCancelGateway = Promise.withResolvers();
  const delayedPreCancelInspect = Promise.withResolvers();
  const derivedFingerprints = [];

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-cancel:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-cancel:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'CancelSyncEcu', integrationCandidate: true }));
    }
    if (command === 'workspace_view') {
      return reply(args, mockWorkspace({ name: 'CancelSyncEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-cancel:${rev}` }));
    }
    if (command === 'cancel_operation') {
      // Matches backend `cancel -> detach -> invalidate` advancing revision R -> R+1 on success
      rev = 2;
      return reply(args, null);
    }
    if (command === 'gateway_projection') {
      derivedFingerprints.push(`gw:${args.fingerprint}`);
      if (args.fingerprint === 'inst-cancel:1') return delayedPreCancelGateway.promise;
      return reply(args, makeGatewayProjection({ revision: `inst-cancel:${rev}` }));
    }
    if (command === 'assembly_projection') {
      derivedFingerprints.push(`asm:${args.fingerprint}`);
      return reply(args, makeAssemblyProjection({ revision: `inst-cancel:${rev}`, bound: false }));
    }
    if (command === 'inspect_integration') {
      derivedFingerprints.push(`inspect:${args.fingerprint}`);
      if (args.fingerprint === 'inst-cancel:1') return delayedPreCancelInspect.promise;
      return reply(args, makeInspection());
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/cancel-sync.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-cancel:1'));

  // Cancel succeeds and advances backend revision 1 -> 2 while rev-1 reads are still pending
  await act(async () => {
    await result.current.cancelOperation();
  });

  // Main projection MUST immediately sync to inst-cancel:2, allowing derived reads on inst-cancel:2 to succeed
  await waitFor(() => {
    expect(result.current.capabilities?.fingerprint).toBe('inst-cancel:2');
    expect(result.current.projection?.inputFingerprint).toBe('inst-cancel:2');
    expect(result.current.gatewayProjection?.revision).toBe('inst-cancel:2');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // Late pre-cancel reads resolving after cancel must never revert state to inst-cancel:1
  await act(async () => {
    delayedPreCancelGateway.resolve({
      inputFingerprint: 'inst-cancel:1',
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-cancel:1' }),
      value: makeGatewayProjection({ revision: 'inst-cancel:1' }),
    });
    delayedPreCancelInspect.resolve({
      inputFingerprint: 'inst-cancel:1',
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-cancel:1' }),
      value: makeInspection({ canId: 999 }),
    });
    await Promise.resolve();
  });

  expect(result.current.capabilities?.fingerprint).toBe('inst-cancel:2');
  expect(result.current.projection?.inputFingerprint).toBe('inst-cancel:2');
  expect(result.current.gatewayProjection?.revision).toBe('inst-cancel:2');
  expect(derivedFingerprints).toContain('gw:inst-cancel:2');
  expect(derivedFingerprints).toContain('inspect:inst-cancel:2');
});

test('P1-1b: write succeeds then main project_projection fails -> honest error state (no fake success), Retry resyncs R+1 main and derived reads without repeating the write', async () => {
  let rev = 1;
  let failNextMainProjection = false;
  let assemblyWriteCalls = 0;
  let gatewayWriteCalls = 0;
  let dbcAddWriteCalls = 0;
  const mainProjectionFingerprints = [];
  const derivedFingerprints = [];

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p1b:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p1b:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'MainProjFailEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      mainProjectionFingerprints.push(args.fingerprint);
      if (failNextMainProjection) {
        failNextMainProjection = false;
        throw new Error('Transient main projection I/O failure');
      }
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p1b:${rev}`, dirty: rev > 1 }));
    }
    if (command === 'assembly_projection') {
      derivedFingerprints.push(`asm:${args.fingerprint}`);
      return reply(args, makeAssemblyProjection({ revision: `inst-p1b:${rev}`, bound: rev >= 2 }));
    }
    if (command === 'gateway_projection') {
      derivedFingerprints.push(`gw:${args.fingerprint}`);
      return reply(args, makeGatewayProjection({ revision: `inst-p1b:${rev}` }));
    }
    if (command === 'inspect_integration') {
      derivedFingerprints.push(`inspect:${args.fingerprint}`);
      return reply(args, makeInspection());
    }
    if (command === 'apply_assembly_change') {
      assemblyWriteCalls += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'MainProjFailEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 1,
        path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
      });
    }
    if (command === 'apply_gateway_change') {
      gatewayWriteCalls += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'MainProjFailEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 2,
        path: '/Ecuc/PduR/Gw_A_to_B',
      });
    }
    if (command === 'preview_dbc_channel_addition') {
      return reply(args, {
        suggestedChannelName: 'AuxCan',
        selectedEcuNode: 'ActuatorEcu',
        effectiveFdEnabled: false,
        effectiveNominalBitrate: 500000,
        effectiveDataBitrate: null,
        revision: `inst-p1b:${rev}`,
        canApply: true,
        files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
      });
    }
    if (command === 'apply_dbc_channel_addition') {
      dbcAddWriteCalls += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'MainProjFailEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        stats: { channelName: 'AuxCan', addedFrames: 2, addedSignals: 4, remappedCount: 0 },
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p1b.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => expect(result.current.assemblyProjection?.revision).toBe('inst-p1b:1'));

  // 1) Assembly write commits (rev 1 -> 2), first project_projection rejects
  failNextMainProjection = true;
  await act(async () => {
    await result.current.applyAssemblyChange(
      {
        bind: {
          instance: '/Pipeline/TopComposition/ServerLeft',
          event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
          task: '/Ecuc/Os/Task_ServerTransform',
          osEvent: '/Ecuc/Os/Ev_ServerTransform',
        },
      },
      { revision: 'inst-p1b:1' },
    );
  });
  expect(assemblyWriteCalls).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.assemblyProjectionStatus).toBe('error');
  expect(result.current.notice?.tone).not.toBe('success');

  // Clicking Retry (loadAssemblyProjection({ force: true })) MUST first resync main projection at inst-p1b:2,
  // then load assembly_projection at inst-p1b:2 without ever re-invoking apply_assembly_change!
  await act(async () => {
    await result.current.loadAssemblyProjection({ force: true });
  });
  expect(assemblyWriteCalls).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p1b:2');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.assemblyProjection?.revision).toBe('inst-p1b:2');
  expect(result.current.assemblyProjectionStatus).toBe('ready');
  expect(derivedFingerprints).toContain('asm:inst-p1b:2');

  // 2) Gateway write commits (rev 2 -> 3), first project_projection rejects -> Retry recovers without re-writing
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjection?.revision).toBe('inst-p1b:2'));
  failNextMainProjection = true;
  await act(async () => {
    await result.current.applyGatewayChange(
      { deletePduR: { path: '/Ecuc/PduR/Gw_A_to_B' } },
      { revision: 'inst-p1b:2' },
    );
  });
  expect(gatewayWriteCalls).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.gatewayProjectionStatus).toBe('error');
  expect(result.current.notice?.tone).not.toBe('success');

  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(gatewayWriteCalls).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p1b:3');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p1b:3');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(derivedFingerprints).toContain('gw:inst-p1b:3');

  // 3) DBC channel addition commits (rev 3 -> 4), first project_projection rejects -> MUST NOT overwrite error with success toast!
  await act(async () => {
    await result.current.previewDbcChannelAddition({
      dbcPath: '/dbc/aux.dbc',
      channelName: 'AuxCan',
      ecuNode: 'ActuatorEcu',
      fdMode: 'classic',
      nominalBitrate: '500',
      dataBitrate: '',
      encoding: 'auto',
    });
  });
  failNextMainProjection = true;
  await act(async () => {
    await result.current.confirmDbcChannelAddition();
  });
  expect(dbcAddWriteCalls).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.gatewayProjectionStatus).toBe('error');
  expect(result.current.notice?.tone).toBe('error');

  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(dbcAddWriteCalls).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p1b:4');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p1b:4');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(
    mainProjectionFingerprints.filter((fp) => fp === 'inst-p1b:4').length,
  ).toBeGreaterThanOrEqual(2);
});

test('P1-2 all 3 delivery branches: pre-preview input failure turns validation red without calling preview; preview failure and build failure keep passed validation green', async () => {
  let inspectMode = 'pass';
  let previewMode = 'fail';
  let previewCalls = 0;
  let buildCalls = 0;
  let pendingExternalConsumed = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-p12:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
      projectPaths: {
        projectRoot: '/workspace/p12',
        ecuOutputDirectory: '/workspace/p12/generated',
        buildDirectory: '/workspace/p12/build',
        dbcExportDirectory: '/workspace/p12/dbc',
        externalSdkDirectory: '',
        defaultEcuOutputDirectory: '/workspace/p12/generated',
        defaultBuildDirectory: '/workspace/p12/build',
        defaultDbcExportDirectory: '/workspace/p12/dbc',
        defaultExternalSdkDirectory: '',
        hasLocalOverride: false,
      },
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p12:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/p12/p12.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DeliveryBranchEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p12:1' }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: 'inst-p12:1', bound: false }));
    }
    if (command === 'inspect_integration') {
      if (inspectMode === 'source_changed') {
        return reply(args, {
          diagnostics: [
            {
              category: 'input',
              code: 'SOURCE_CHANGED',
              file: 'config/Ecuc.arxml',
              object: null,
              message: 'ARXML file changed externally on disk',
              remedy: 'Reload project before previewing',
            },
          ],
          description: null,
        });
      }
      return reply(args, makeInspection());
    }
    if (command === 'preview_ecu_project') {
      previewCalls += 1;
      if (previewMode === 'fail') {
        throw [
          {
            category: 'tool',
            code: 'WORKBENCH_CONTEXT',
            file: null,
            object: null,
            message: 'Simulated preview_ecu_project failure',
            remedy: 'Check output directory',
          },
        ];
      }
      return reply(args, {
        revision: 'prev-1',
        outputDirectory: '/workspace/p12/generated',
        files: [
          {
            path: 'src/main.c',
            status: 'created',
            before: null,
            after: 'int main(void) { return 0; }\n',
          },
        ],
      });
    }
    if (command === 'generate_ecu_project') {
      return reply(args, {
        outputDirectory: '/workspace/p12/generated',
        previousOutputDirectory: null,
        files: ['src/main.c'],
        preservedFiles: [],
        issues: [],
      });
    }
    if (command === 'build_ecu') {
      buildCalls += 1;
      throw [
        {
          category: 'tool',
          code: 'BUILD_FAILED',
          file: null,
          object: null,
          message: 'Simulated compiler link error during build_ecu',
          remedy: 'Inspect build log',
        },
      ];
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
  });

  fireEvent.click(view.getByRole('button', { name: '源码交付' }));
  await waitFor(() => expect(view.getByRole('button', { name: '预览源码' })).toBeTruthy());

  // Branch 1: pre-preview inspect_integration fails with SOURCE_CHANGED (description = null) ->
  // validation MUST immediately turn failed (red) AND preview_ecu_project MUST NOT be called!
  inspectMode = 'source_changed';
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('failed');
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).not.toBeNull();
  });
  expect(previewCalls).toBe(0);

  // Branch 2: inspect_integration passes, preview_ecu_project rejects ->
  // preview failure occurs while validation statusbar turns back to done (green)!
  inspectMode = 'pass';
  previewMode = 'fail';
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));
  await waitFor(() => {
    expect(previewCalls).toBe(1);
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });
  expect(view.container.textContent).toContain('Simulated preview_ecu_project failure');

  // Branch 3: preview & generate succeed, then build_ecu rejects ->
  // build fails while validation statusbar STAYS done (green)!
  previewMode = 'pass';
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));
  await waitFor(() => expect(view.getByTestId('gen-preview-confirm')).toBeTruthy());
  fireEvent.click(view.getByTestId('gen-preview-confirm'));
  const findPrimaryBuildBtn = () =>
    view
      .getAllByRole('button', { name: /^构建$/ })
      .find((btn) => btn.classList.contains('primary-button'));
  await waitFor(() => {
    const buildBtn = findPrimaryBuildBtn();
    expect(buildBtn).toBeTruthy();
    expect(buildBtn?.hasAttribute('disabled')).toBe(false);
  });
  fireEvent.click(findPrimaryBuildBtn());
  await waitFor(() => {
    expect(buildCalls).toBe(1);
    expect(view.container.textContent).toContain('Simulated compiler link error during build_ecu');
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });
});

test('P1-3: never guesses clusterPath by CanControllerId or array index on reverse-ordered [B, A], conflicting candidates, or non-contiguous IDs', async () => {
  const projection = mockProjection({
    inputFingerprint: 'inst-p13:1',
    sources: [
      { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 'sha1' },
    ],
    objects: [
      // Reverse cluster order: [ClusterB, ClusterA]
      {
        objectId: 'cluster-b',
        parentId: null,
        sourceId: 's1',
        path: '/Extract/ClusterB',
        shortName: 'ClusterB',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'phys-b',
        parentId: 'cluster-b',
        sourceId: 's1',
        path: '/Extract/ClusterB/Channel',
        shortName: 'Channel',
        kind: 'CAN-PHYSICAL-CHANNEL',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'cluster-a',
        parentId: null,
        sourceId: 's1',
        path: '/Extract/ClusterA',
        shortName: 'ClusterA',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'phys-a',
        parentId: 'cluster-a',
        sourceId: 's1',
        path: '/Extract/ClusterA/Channel',
        shortName: 'Channel',
        kind: 'CAN-PHYSICAL-CHANNEL',
        definitionId: null,
        writable: true,
        reason: null,
      },
      // Controller (CanControllerId = 0) belongs to ClusterA, but has NO resolvable PDU trigger ref yet
      {
        objectId: 'ctrl-0',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/Can/CanConfigSet/Controller',
        shortName: 'Controller',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      // Controller1 (CanControllerId = 1) has explicit trigger ref -> /Extract/ClusterB/Channel/Ft_B
      {
        objectId: 'ctrl-1',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/Can/CanConfigSet/Controller1',
        shortName: 'Controller1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      // Controller2 (non-contiguous CanControllerId = 5) with conflicting refs to BOTH ClusterA & ClusterB
      {
        objectId: 'ctrl-2',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/Can/CanConfigSet/Controller2',
        shortName: 'Controller2',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-ctrl-1',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/Ctrl1',
        shortName: 'Ctrl1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-hrh-1',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/Hrh1',
        shortName: 'Hrh1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'ecuc-pdu-b',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/EcuC/PduB',
        shortName: 'PduB',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-rx-b',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/RxB',
        shortName: 'RxB',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
        writable: true,
        reason: null,
      },
      // Conflicting PDU refs for Controller2
      {
        objectId: 'canif-ctrl-2',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/Ctrl2',
        shortName: 'Ctrl2',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-hrh-2',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/Hrh2',
        shortName: 'Hrh2',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'ecuc-pdu-conflict-a',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/EcuC/PduConflictA',
        shortName: 'PduConflictA',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-rx-c2-a',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/RxC2A',
        shortName: 'RxC2A',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-rx-c2-b',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/RxC2B',
        shortName: 'RxC2B',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
        writable: true,
        reason: null,
      },
    ],
    fields: [
      {
        fieldId: 'f-id-0',
        objectId: 'ctrl-0',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: null,
      },
      {
        fieldId: 'f-id-1',
        objectId: 'ctrl-1',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '1' } },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: null,
      },
      {
        fieldId: 'f-id-2',
        objectId: 'ctrl-2',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        kind: 'integer',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '5' } },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: null,
      },
      {
        fieldId: 'f-c1-ref',
        objectId: 'canif-ctrl-1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/Can/CanConfigSet/Controller1',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ctrl-1' },
        },
      },
      {
        fieldId: 'f-h1-ref',
        objectId: 'canif-hrh-1',
        definitionId:
          '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/Ctrl1',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-ctrl-1' },
        },
      },
      {
        fieldId: 'f-rxb-hrh',
        objectId: 'canif-rx-b',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/Hrh1',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-hrh-1' },
        },
      },
      {
        fieldId: 'f-rxb-pdu',
        objectId: 'canif-rx-b',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/EcuC/PduB',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ecuc-pdu-b' },
        },
      },
      {
        fieldId: 'f-pdub-trig',
        objectId: 'ecuc-pdu-b',
        definitionId:
          '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 0,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Extract/ClusterB/Channel/Ft_B',
          dest: 'CAN-FRAME-TRIGGERING',
          target: null,
        },
      },
      // Conflicting refs for Controller2 (points to BOTH ClusterA and ClusterB!)
      {
        fieldId: 'f-c2-ref',
        objectId: 'canif-ctrl-2',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/Can/CanConfigSet/Controller2',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ctrl-2' },
        },
      },
      {
        fieldId: 'f-h2-ref',
        objectId: 'canif-hrh-2',
        definitionId:
          '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/Ctrl2',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-ctrl-2' },
        },
      },
      {
        fieldId: 'f-rxc2a-hrh',
        objectId: 'canif-rx-c2-a',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/Hrh2',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-hrh-2' },
        },
      },
      {
        fieldId: 'f-rxc2a-pdu',
        objectId: 'canif-rx-c2-a',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/EcuC/PduConflictA',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ecuc-pdu-conflict-a' },
        },
      },
      {
        fieldId: 'f-pduca-trig',
        objectId: 'ecuc-pdu-conflict-a',
        definitionId:
          '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 0,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Extract/ClusterA/Channel/Ft_A',
          dest: 'CAN-FRAME-TRIGGERING',
          target: null,
        },
      },
      {
        fieldId: 'f-rxc2b-hrh',
        objectId: 'canif-rx-c2-b',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/Hrh2',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-hrh-2' },
        },
      },
      {
        fieldId: 'f-rxc2b-pdu',
        objectId: 'canif-rx-c2-b',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/EcuC/PduB',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ecuc-pdu-b' },
        },
      },
    ],
  });

  // 1) Before integrationInspection arrives:
  const lookup = indexProjection(projection);
  const { channelMap } = collectCanChannels(projection, null, lookup, []);
  const ctrl0 = channelMap.get('Controller');
  const ctrl1 = channelMap.get('Controller1');
  const ctrl2 = channelMap.get('Controller2');

  // Controller1 has unique explicit trigger ref -> resolves cleanly to ClusterB
  expect(ctrl1?.name).toBe('ClusterB');
  expect(ctrl1?.clusterPath).toBe('/Extract/ClusterB');
  expect(ctrl1?.identityUnresolved).toBe(false);

  // Controller (ID 0, belongs to A) MUST NOT be guessed as ClusterB (index 0) nor exposed as "Controller"!
  expect(ctrl0?.name).not.toBe('ClusterB');
  expect(ctrl0?.name).not.toBe('Controller');
  expect(ctrl0?.clusterPath).toBeNull();
  expect(ctrl0?.identityUnresolved).toBe(true);

  // Conflicting candidates + non-contiguous ID (5) MUST also remain unresolved with null clusterPath
  expect(ctrl2?.clusterPath).toBeNull();
  expect(ctrl2?.identityUnresolved).toBe(true);

  // Render CommunicationView while inspection is still null -> destructive/update actions on Controller MUST be disabled!
  const openDbcDeltaUpdate = vi.fn();
  const openCanChannelRemoval = vi.fn();
  const pendingController = mockController({
    native: false,
    workspace: mockWorkspace({ name: 'ReverseClusterEcu' }),
    projection,
    integrationInspection: null,
    openDbcDeltaUpdate,
    openCanChannelRemoval,
  });
  const view = render(React.createElement(CommunicationView, { controller: pendingController }));
  expect(view.queryByTestId('comm-channel-tab-Controller')).toBeNull();
  expect(view.getByTestId('comm-channel-tab-ClusterB')).toBeTruthy();
  // Active tab defaults to first channel (Controller -> unresolved neutral tab)
  expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(true);
  expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(true);
  fireEvent.click(view.getByTestId('comm-dbc-delta-btn'));
  fireEvent.click(view.getByTestId('comm-remove-channel-btn'));
  expect(openDbcDeltaUpdate).not.toHaveBeenCalled();
  expect(openCanChannelRemoval).not.toHaveBeenCalled();

  // 2) Once authoritative integrationInspection arrives mapping Controller -> /Extract/ClusterA:
  const authoritativeInspection = {
    diagnostics: [],
    description: {
      signals: [],
      communicationRuntime: {
        channels: [
          {
            controller: '/Ecuc/Can/CanConfigSet/Controller',
            physicalChannel: '/Extract/ClusterA/Channel',
            network: '/Extract/ClusterA',
            nominalBitrate: 500000,
            dataBitrate: null,
          },
          {
            controller: '/Ecuc/Can/CanConfigSet/Controller1',
            physicalChannel: '/Extract/ClusterB/Channel',
            network: '/Extract/ClusterB',
            nominalBitrate: 500000,
            dataBitrate: null,
          },
        ],
      },
      schedule: { entities: [] },
    },
  };
  const resolvedController = mockController({
    ...pendingController,
    integrationInspection: authoritativeInspection,
  });
  view.rerender(React.createElement(CommunicationView, { controller: resolvedController }));

  expect(view.getByTestId('comm-channel-tab-ClusterA')).toBeTruthy();
  expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(false);
  expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(false);
  fireEvent.click(view.getByTestId('comm-remove-channel-btn'));
  expect(openCanChannelRemoval).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'ClusterA',
      clusterPath: '/Extract/ClusterA',
    }),
  );
});

test('P1-4a: dual-channel gateway shows em-dash, no empty-routes claim, and disabled + Add button while loading or errored, then recovers real routes on Retry', async () => {
  const gwDeferred = Promise.withResolvers();
  let gwPhase = 'pending';
  let pendingExternalConsumed = false;

  const twoChannelGateway = {
    revision: 'inst-p14a:1',
    channels: [
      {
        id: 'Controller',
        name: 'BusA',
        physicalChannelPath: '/Extract/BusA/Channel',
        clusterPath: '/Extract/BusA',
        nominalBitrate: 500000,
        dataBitrate: null,
        fdEnabled: false,
      },
      {
        id: 'Controller1',
        name: 'BusB',
        physicalChannelPath: '/Extract/BusB/Channel',
        clusterPath: '/Extract/BusB',
        nominalBitrate: 500000,
        dataBitrate: null,
        fdEnabled: false,
      },
    ],
    pdurEndpoints: [],
    comSignals: [],
    pdurRoutes: [
      {
        path: '/Ecuc/PduR/Gw_A_to_B',
        shortName: 'Gw_A_to_B',
        objectId: 'pdur-path-1',
        dataProvision: 'PDUR_DIRECT',
        strategy: 'receive_trigger',
        generationSupported: true,
        issues: [],
        sourceEndpoint: {
          canIfPduPath: '/Ecuc/CanIf/RxA',
          canIfPduName: 'RxA',
          canIfPduObjectId: null,
          globalPduPath: null,
          globalPduName: null,
          channelId: 'Controller',
          channelName: 'BusA',
          physicalChannelPath: '/Extract/BusA/Channel',
          direction: 'rx',
          canId: 0x120,
          idFormat: 'standard',
          isFd: false,
          acceptsFd: false,
          length: 8,
          rxLengthCheck: true,
          ownerKind: 'gateway',
          ownerPath: '/Ecuc/PduR/Gw_A_to_B',
          comIpduPath: null,
          txMode: null,
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: null,
          frameName: 'RxA',
        },
        destEndpoint: {
          canIfPduPath: '/Ecuc/CanIf/TxB',
          canIfPduName: 'TxB',
          canIfPduObjectId: null,
          globalPduPath: null,
          globalPduName: null,
          channelId: 'Controller1',
          channelName: 'BusB',
          physicalChannelPath: '/Extract/BusB/Channel',
          direction: 'tx',
          canId: 0x220,
          idFormat: 'standard',
          isFd: false,
          acceptsFd: false,
          length: 8,
          rxLengthCheck: null,
          ownerKind: 'gateway',
          ownerPath: '/Ecuc/PduR/Gw_A_to_B',
          comIpduPath: null,
          txMode: null,
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: null,
          frameName: 'TxB',
        },
      },
    ],
    comMappings: [],
    otherRoutes: [],
    cycles: [],
    canAuthorPdur: true,
    pdurAuthorBlockedReason: null,
    canAuthorComGw: true,
    comGwAuthorBlockedReason: null,
    comGwGenerationSupported: false,
  };

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-p14a:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p14a:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/p14a.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DualBusGwEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p14a:1' }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: 'inst-p14a:1', bound: false }));
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection());
    }
    if (command === 'read_project_source') {
      return reply(args, EXTRACT_SCALING_ARXML);
    }
    if (command === 'gateway_projection') {
      if (gwPhase === 'pending') return gwDeferred.promise;
      if (gwPhase === 'fail') throw new Error('Simulated dual-bus gateway load error');
      return reply(args, twoChannelGateway);
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByTestId('statusbar-validation')).toBeTruthy());

  // Switch to Communication -> Gateway tab while gateway_projection is still pending
  fireEvent.click(view.getByRole('button', { name: '通信与路由' }));
  await waitFor(() => expect(view.getByTestId('comm-channel-tab-GW')).toBeTruthy());
  expect(view.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  fireEvent.click(view.getByTestId('comm-channel-tab-GW'));

  await waitFor(() => expect(view.getByTestId('gw-loading-banner')).toBeTruthy());
  // Loading state: counts must be em-dash (not 0), no empty-routes card, + Add disabled
  expect(view.getByTestId('gw-mode-pdur').textContent).toContain('—');
  expect(view.getByTestId('gw-mode-com').textContent).toContain('—');
  expect(view.getByTestId('gw-mode-other').textContent).toContain('—');
  expect(view.queryByTestId('gw-pdur-empty')).toBeNull();
  expect(view.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);

  // Reject pending gateway_projection -> error state: STILL em-dash, NO empty-routes card, + Add disabled, error+Retry visible
  gwPhase = 'fail';
  await act(async () => {
    gwDeferred.reject(new Error('Simulated dual-bus gateway load error'));
    await Promise.resolve();
  });
  await waitFor(() => expect(view.getByTestId('gw-load-error-banner')).toBeTruthy());
  expect(view.getByTestId('gw-load-error-banner').textContent).toContain(
    'Simulated dual-bus gateway load error',
  );
  expect(view.getByTestId('gw-mode-pdur').textContent).toContain('—');
  expect(view.queryByTestId('gw-pdur-empty')).toBeNull();
  expect(view.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);

  // Click Retry -> succeeds with 1 real PduR route -> real count + route card + enabled + Add restored!
  gwPhase = 'ready';
  fireEvent.click(view.getByTestId('gw-retry-projection-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('gw-load-error-banner')).toBeNull();
    expect(view.getByTestId('gw-mode-pdur').textContent).toContain('1');
    expect(view.getByTestId('gw-pdur-source-Gw_A_to_B')).toBeTruthy();
    expect(view.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(false);
  });
});

test('P1-4b: closing adjacent scheduling tab (single close and batch close) back to communication after an assembly edit never flashes 4 routes or 0 while gateway_projection is pending', async () => {
  let rev = 1;
  let pendingGwRev2 = Promise.withResolvers();
  let pendingGwRev3 = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p14b:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p14b:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'CloseTabGwEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(
        args,
        makeDbcLikeProjection({ fingerprint: `inst-p14b:${rev}`, dirty: rev > 1 }),
      );
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: `inst-p14b:${rev}`, bound: rev > 1 }));
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection());
    }
    if (command === 'gateway_projection') {
      if (rev === 2) return pendingGwRev2.promise;
      if (rev === 3) return pendingGwRev3.promise;
      return reply(args, makeGatewayProjection({ revision: `inst-p14b:${rev}` }));
    }
    if (command === 'apply_assembly_change') {
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'CloseTabGwEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: rev - 1,
        path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p14b.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjectionStatus).toBe('ready'));

  // Open Scheduling tab right next to Communication, then edit assembly (rev 1 -> 2)
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => expect(result.current.assemblyProjection?.revision).toBe('inst-p14b:1'));
  await act(async () => {
    await result.current.applyAssemblyChange(
      {
        bind: {
          instance: '/Pipeline/TopComposition/ServerLeft',
          event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
          task: '/Ecuc/Os/Task_ServerTransform',
          osEvent: '/Ecuc/Os/Ev_ServerTransform',
        },
      },
      { revision: 'inst-p14b:1' },
    );
  });
  expect(result.current.gatewayProjectionStatus).toBe('idle');

  // 1) Close single adjacent Scheduling tab -> lands directly back on Communication with status === 'loading' on Frame 0!
  await act(async () => {
    await result.current.closeDocument({ kind: 'scheduling' });
  });
  expect(result.current.activeDocument.kind).toBe('communication');
  expect(result.current.gatewayProjectionStatus).toBe('loading');

  // Render CommunicationView right on Frame 0 while gateway_projection rev 2 is still pending
  const view1 = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(view1.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  expect(view1.getByTestId('comm-channel-tab-GW').textContent).not.toContain('0 条路由');
  expect(view1.getByTestId('comm-channel-tab-GW').textContent).toContain('正在加载配置');
  view1.unmount();

  await act(async () => {
    pendingGwRev2.resolve(
      reply({ fingerprint: 'inst-p14b:2' }, makeGatewayProjection({ revision: 'inst-p14b:2' })),
    );
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.gatewayProjectionStatus).toBe('ready'));

  // 2) Batch close (closeOtherDocuments) back to Communication after another edit (rev 2 -> 3)
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await act(async () => {
    await result.current.applyAssemblyChange(
      {
        bind: {
          instance: '/Pipeline/TopComposition/ServerLeft',
          event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
          task: '/Ecuc/Os/Task_ServerTransform',
          osEvent: '/Ecuc/Os/Ev_ServerTransform',
        },
      },
      { revision: 'inst-p14b:2' },
    );
  });
  await act(async () => {
    await result.current.closeOtherDocuments({ kind: 'communication' });
  });
  expect(result.current.activeDocument.kind).toBe('communication');
  expect(result.current.gatewayProjectionStatus).toBe('loading');

  const view2 = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(view2.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  expect(view2.getByTestId('comm-channel-tab-GW').textContent).toContain('正在加载配置');
  view2.unmount();

  await act(async () => {
    pendingGwRev3.resolve(
      reply({ fingerprint: 'inst-p14b:3' }, makeGatewayProjection({ revision: 'inst-p14b:3' })),
    );
    await Promise.resolve();
  });
});

test('P2-1: old reads rejected with stale_delivery (direct and WORKBENCH_CONTEXT) before write reply arrives never pollute operationLog; real errors still log even if capabilities lookup fails', async () => {
  let rev = 1;
  const startedRev1Reads = [];
  const oldGwGate = Promise.withResolvers();
  const oldInspectGate = Promise.withResolvers();
  const writeReplyGate = Promise.withResolvers();
  let failRealGw = false;
  let failCapsRefresh = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p21:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p21:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') {
      if (failCapsRefresh) throw new Error('Capabilities service unreachable');
      return currentCaps();
    }
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'StaleLogEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p21:${rev}`, dirty: rev > 1 }));
    }
    if (command === 'workspace_view') {
      return reply(
        args,
        mockWorkspace({ name: 'StaleLogEcu', dirty: rev > 1, integrationCandidate: true }),
      );
    }
    if (command === 'prepare_configuration_change') {
      return reply(args, { changeRevision: `chg-${rev}`, files: [] });
    }
    if (command === 'gateway_projection') {
      if (args.fingerprint === 'inst-p21:1') {
        startedRev1Reads.push('gateway_projection');
        return oldGwGate.promise;
      }
      if (failRealGw) {
        throw new Error('Genuine current-revision gateway I/O failure');
      }
      return reply(args, makeGatewayProjection({ revision: `inst-p21:${rev}` }));
    }
    if (command === 'inspect_integration') {
      if (args.fingerprint === 'inst-p21:1') {
        startedRev1Reads.push('inspect_integration');
        return oldInspectGate.promise;
      }
      return reply(args, makeInspection());
    }
    if (command === 'apply_configuration_change') {
      // Backend commits rev 2 immediately, but holds the IPC reply in flight!
      rev = 2;
      const writeOutcome = reply(args, {
        projection: makeDbcLikeProjection({ fingerprint: 'inst-p21:2', canId: '512', dirty: true }),
        createdIds: [],
        selectionId: 'canif-rx-1',
      });
      return writeReplyGate.promise.then(() => writeOutcome);
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p21.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });

  // Explicitly assert BOTH rev-1 reads started BEFORE the write begins!
  await waitFor(() => {
    expect(startedRev1Reads).toContain('gateway_projection');
    expect(startedRev1Reads).toContain('inspect_integration');
  });

  // Start write (backend advances rev -> 2, reply still held in flight)
  act(() => {
    result.current.stageChange({
      op: 'set-value',
      changeId: 'f-rx-canid',
      field: { kind: 'existing', fieldId: 'f-rx-canid' },
      expected: { state: 'explicit', value: { kind: 'integer', lexeme: '256' } },
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '512' } },
    });
  });
  let writePromise;
  act(() => {
    writePromise = result.current.applyField('f-rx-canid');
  });

  // Wait until backend has committed rev = 2 (while writeReplyGate is still pending!)
  await waitFor(() => expect(rev).toBe(2));

  // Deliver BOTH stale rejections BEFORE the write reply arrives:
  // 1) direct backend.workbench.stale_delivery
  // 2) WORKBENCH_CONTEXT-wrapped backend.workbench.stale_delivery
  await act(async () => {
    oldGwGate.reject(message('backend.workbench.stale_delivery'));
    oldInspectGate.reject([
      {
        category: 'tool',
        code: 'WORKBENCH_CONTEXT',
        file: null,
        object: null,
        message: message('backend.workbench.stale_delivery'),
        remedy: message('backend.workbench.resolve_context'),
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();
  });

  // Now deliver the write reply -> rev-2 reads complete with ZERO bogus failed logs!
  await act(async () => {
    writeReplyGate.resolve();
    await writePromise;
  });

  await waitFor(() => {
    expect(result.current.projection?.inputFingerprint).toBe('inst-p21:2');
    expect(result.current.gatewayProjection?.revision).toBe('inst-p21:2');
    expect(result.current.stages.validate.state).toBe('done');
  });
  expect(result.current.operationLog.filter((entry) => entry.outcome === 'failed')).toEqual([]);

  // Genuine current-revision I/O failure MUST still log and surface even when workbench_capabilities fails!
  failRealGw = true;
  failCapsRefresh = true;
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(result.current.gatewayProjectionStatus).toBe('error');
  expect(String(result.current.gatewayProjectionError)).toContain(
    'Genuine current-revision gateway I/O failure',
  );
  expect(
    result.current.operationLog.some(
      (entry) => entry.command === 'gateway_projection' && entry.outcome === 'failed',
    ),
  ).toBe(true);

  // Forced retry on same fingerprint recovers cleanly
  failRealGw = false;
  failCapsRefresh = false;
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p21:2');
});

test('P2-2: restoreIntegrationDraft clears draft edits without turning failed validation back to green done', async () => {
  let inspectShouldReject = false;
  const caps = mockCapabilities({
    language: 'zh-CN',
    hasWorkspace: true,
    fingerprint: 'inst-p22:1',
  });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p22:1',
    capabilities: caps,
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return caps;
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DraftRestoreEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p22:1' }));
    }
    if (command === 'inspect_integration') {
      if (inspectShouldReject) throw new Error('Manual re-validation failed on backend');
      return reply(args, makeInspection());
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // 1. Validation initially passes -> done
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p22.autra');
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));

  // 2. Manual inspectIntegration IPC rejects -> failed
  inspectShouldReject = true;
  await act(async () => {
    result.current.inspectIntegration();
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('failed'));

  // 3. Modify signal draft, then discard/restore draft -> draft resets, validation MUST stay failed!
  act(() => {
    result.current.setIntegrationIds({ '/Pipeline/ServerLeft/TorqueTarget': '0x333' });
    result.current.setIntegrationUnapplied(true);
  });
  expect(result.current.integrationUnapplied).toBe(true);

  act(() => {
    result.current.restoreIntegrationDraft();
  });
  expect(result.current.integrationUnapplied).toBe(false);
  expect(result.current.integrationIds['/Pipeline/ServerLeft/TorqueTarget']).toBe('0x100');
  expect(result.current.stages.validate.state).toBe('failed');

  // 4. Only the next successful validation turns stages.validate back to done
  inspectShouldReject = false;
  await act(async () => {
    result.current.inspectIntegration();
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));
});

test('P2-3: extract ARXML read failure keeps scaling as em-dash (never 1 · raw), shows retryable error with no auto-loop, and recovers real scaling on Retry', async () => {
  let failExtractRead = true;
  let readSourceCalls = 0;

  native.invoke.mockImplementation(async (command) => {
    if (command === 'read_project_source') {
      readSourceCalls += 1;
      if (failExtractRead) {
        throw new Error('Simulated extract ARXML read permission error');
      }
      return {
        inputFingerprint: 'inst-p23:1',
        capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-p23:1' }),
        value: EXTRACT_SCALING_ARXML,
      };
    }
    return { inputFingerprint: 'inst-p23:1', capabilities: mockCapabilities(), value: null };
  });

  const projection = makeDbcLikeProjection({
    fingerprint: 'inst-p23:1',
    clusterName: 'rivian_primary_actuator',
    sourceSha: 'sha-unique-p23-extract-fail-test',
  });
  const controller = mockController({
    native: true,
    workspace: mockWorkspace({ name: 'ExtractRetryEcu' }),
    capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-p23:1' }),
    projection,
    integrationInspection: makeInspection(),
    gatewayProjection: makeGatewayProjection({ revision: 'inst-p23:1' }),
    gatewayProjectionStatus: 'ready',
    gatewayProjectionFingerprint: 'inst-p23:1',
  });

  const view = render(React.createElement(CommunicationView, { controller }));

  // Extract read fails -> shows error banner + Retry, scale cell STAYS "—" (NEVER "1 · raw"!)
  await waitFor(() => {
    const banner = view.getByTestId('comm-extract-error-banner');
    expect(banner.textContent).toContain('Simulated extract ARXML read permission error');
  });
  const scaleCell = view.container.querySelector('[data-signal-scale="com-sig-torque"]');
  expect(scaleCell?.textContent).toBe('—');
  expect(view.container.textContent).not.toContain('1 · raw');
  expect(view.container.textContent).not.toContain('uint16 · raw');

  // Verify zero auto-retry loop
  const callsAfterFail = readSourceCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(readSourceCalls).toBe(callsAfterFail);

  // Click Retry -> recovers real physical scaling ×0.125 + 0 Nm · raw
  failExtractRead = false;
  fireEvent.click(view.getByTestId('comm-extract-retry-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('comm-extract-error-banner')).toBeNull();
    expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
      '×0.125 + 0 Nm · raw',
    );
  });
});

test('P2-4: malformed assembly_projection payload missing compositions enters error state with zero re-entry loop and recovers on Retry', async () => {
  let returnMalformed = true;
  let assemblyCalls = 0;
  let pendingExternalConsumed = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-p24:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p24:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/p24.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(
        args,
        mockWorkspace({ name: 'MalformedAssemblyEcu', integrationCandidate: true }),
      );
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p24:1' }));
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection());
    }
    if (command === 'assembly_projection') {
      assemblyCalls += 1;
      if (returnMalformed) return reply(args, {});
      return reply(args, makeAssemblyProjection({ revision: 'inst-p24:1', bound: false }));
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByTestId('statusbar-validation')).toBeTruthy());

  fireEvent.click(view.getByRole('button', { name: '组件与调度' }));
  await waitFor(() => {
    expect(view.getByTestId('sched-assembly-error-banner')).toBeTruthy();
  });

  // Ensure NO infinite loading -> idle -> loading re-entry loop!
  const callsAfterMalformed = assemblyCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(assemblyCalls).toBe(callsAfterMalformed);

  // Clicking Retry with valid payload recovers cleanly
  returnMalformed = false;
  fireEvent.click(view.getByTestId('sched-assembly-retry-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('sched-assembly-error-banner')).toBeNull();
    expect(view.getByTestId('scheduling-view').textContent).toContain('ServerTransform');
  });
});

test('R3 P1-A (F1): previewEcu claims integration-lane seq so delayed same-revision auto inspect_integration never overwrites SOURCE_CHANGED red state in either arrival order', async () => {
  for (const arrivalOrder of ['preview-first', 'auto-first']) {
    cleanup();
    native.invoke.mockReset();

    let inspectCallIndex = 0;
    const autoInspectDeferred = Promise.withResolvers();
    const previewInspectDeferred = Promise.withResolvers();
    let previewCalls = 0;

    const currentCaps = () =>
      mockCapabilities({
        language: 'zh-CN',
        hasWorkspace: true,
        fingerprint: 'inst-r3p1a:1',
        projectPaths: {
          projectRoot: '/workspace/r3p1a',
          ecuOutputDirectory: '/workspace/r3p1a/generated',
          buildDirectory: '/workspace/r3p1a/build',
          dbcExportDirectory: '/workspace/r3p1a/dbc',
          externalSdkDirectory: '',
          defaultEcuOutputDirectory: '/workspace/r3p1a/generated',
          defaultBuildDirectory: '/workspace/r3p1a/build',
          defaultDbcExportDirectory: '/workspace/r3p1a/dbc',
          defaultExternalSdkDirectory: '',
          hasLocalOverride: false,
        },
      });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? 'inst-r3p1a:1',
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'open_member_project') {
        return reply(args, mockWorkspace({ name: 'PreviewSeqEcu', integrationCandidate: true }));
      }
      if (command === 'project_projection') {
        return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-r3p1a:1' }));
      }
      if (command === 'inspect_integration') {
        inspectCallIndex += 1;
        if (inspectCallIndex === 1) return autoInspectDeferred.promise;
        return previewInspectDeferred.promise;
      }
      if (command === 'preview_ecu_project') {
        previewCalls += 1;
        return reply(args, {
          revision: 'prev-r3',
          outputDirectory: '/workspace/r3p1a/generated',
          files: [{ path: 'src/main.c', status: 'created', before: null, after: 'int main(){}\n' }],
        });
      }
      return reply(args, null);
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.openMemberProjectPath('/workspace/r3p1a.autra');
    });
    // Wait until auto inspect_integration (A) has been launched and is in flight
    await waitFor(() => expect(inspectCallIndex).toBe(1));
    expect(result.current.stages.validate.state).toBe('running');

    // Launch previewEcu (B) while A is still in flight on the exact same revision
    act(() => {
      result.current.previewEcu();
    });
    await waitFor(() => expect(inspectCallIndex).toBe(2));

    const sourceChangedReport = {
      diagnostics: [
        {
          category: 'input',
          code: 'SOURCE_CHANGED',
          file: 'config/Ecuc.arxml',
          object: null,
          message: 'ARXML changed on disk before preview',
          remedy: 'Reload project',
        },
      ],
      description: null,
    };

    if (arrivalOrder === 'preview-first') {
      // B resolves first with SOURCE_CHANGED failure -> turns validation red, skips preview_ecu_project
      await act(async () => {
        previewInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, sourceChangedReport));
        await Promise.resolve();
      });
      await waitFor(() => expect(result.current.stages.validate.state).toBe('failed'));
      expect(result.current.integrationIssues[0]?.code).toBe('SOURCE_CHANGED');
      expect(previewCalls).toBe(0);

      // Delayed older auto-check A now resolves with green success -> MUST be ignored!
      await act(async () => {
        autoInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, makeInspection()));
        await Promise.resolve();
      });
      expect(result.current.stages.validate.state).toBe('failed');
      expect(result.current.integrationIssues[0]?.code).toBe('SOURCE_CHANGED');
      expect(previewCalls).toBe(0);
    } else {
      // A resolves first while B is still in flight -> A MUST be discarded (superseded by B's seq)!
      await act(async () => {
        autoInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, makeInspection()));
        await Promise.resolve();
      });
      expect(result.current.stages.validate.state).not.toBe('done');

      // B resolves next with SOURCE_CHANGED failure -> turns validation red, keeps B diagnostics, 0 preview calls
      await act(async () => {
        previewInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, sourceChangedReport));
        await Promise.resolve();
      });
      await waitFor(() => expect(result.current.stages.validate.state).toBe('failed'));
      expect(result.current.integrationIssues[0]?.code).toBe('SOURCE_CHANGED');
      expect(previewCalls).toBe(0);
    }
  }
});

test('R3 P1-B: isolates display name from clusterPath across ClusterB-named, BodyCAN-named, and same-PDU dual-conflict controllers at UI + context-menu + action layers', async () => {
  // Verify exact zh-CN and EN copy for channelUnresolvedReason
  previewLanguage('zh-CN');
  expect(translate('editor.comm.channelUnresolvedReason')).toBe('尚未确认通道映射，无法更新或删除');
  previewLanguage('en');
  expect(translate('editor.comm.channelUnresolvedReason')).toBe(
    'Channel mapping is not yet confirmed; updates and removal are disabled.',
  );
  previewLanguage('zh-CN');

  const makeMultiClusterBase = ({ ctrl0Name, samePduConflictOnCtrl1 = false }) => {
    const objects = [
      {
        objectId: 'cluster-b',
        parentId: null,
        sourceId: 's1',
        path: '/Extract/ClusterB',
        shortName: 'ClusterB',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'phys-b',
        parentId: 'cluster-b',
        sourceId: 's1',
        path: '/Extract/ClusterB/Channel',
        shortName: 'Channel',
        kind: 'CAN-PHYSICAL-CHANNEL',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'cluster-a',
        parentId: null,
        sourceId: 's1',
        path: '/Extract/ClusterA',
        shortName: 'ClusterA',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'phys-a',
        parentId: 'cluster-a',
        sourceId: 's1',
        path: '/Extract/ClusterA/Channel',
        shortName: 'Channel',
        kind: 'CAN-PHYSICAL-CHANNEL',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'ctrl-0',
        parentId: null,
        sourceId: 's1',
        path: `/Ecuc/Can/CanConfigSet/${ctrl0Name}`,
        shortName: ctrl0Name,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      {
        objectId: 'ctrl-1',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/Can/CanConfigSet/Controller1',
        shortName: 'Controller1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-ctrl-1',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/Ctrl1',
        shortName: 'Ctrl1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-hrh-1',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/Hrh1',
        shortName: 'Hrh1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'ecuc-pdu-b',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/EcuC/PduB',
        shortName: 'PduB',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
        writable: true,
        reason: null,
      },
      {
        objectId: 'canif-rx-b',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/CanIf/RxB',
        shortName: 'RxB',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
        writable: true,
        reason: null,
      },
    ];
    const fields = [
      {
        fieldId: 'f-c1-ref',
        objectId: 'canif-ctrl-1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/Can/CanConfigSet/Controller1',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ctrl-1' },
        },
      },
      {
        fieldId: 'f-h1-ref',
        objectId: 'canif-hrh-1',
        definitionId:
          '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/Ctrl1',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-ctrl-1' },
        },
      },
      {
        fieldId: 'f-rxb-hrh',
        objectId: 'canif-rx-b',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/CanIf/Hrh1',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'canif-hrh-1' },
        },
      },
      {
        fieldId: 'f-rxb-pdu',
        objectId: 'canif-rx-b',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Ecuc/EcuC/PduB',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'ecuc-pdu-b' },
        },
      },
      {
        fieldId: 'f-pdub-frame-trig',
        objectId: 'ecuc-pdu-b',
        definitionId:
          '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 0,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Extract/ClusterB/Channel/Ft_B',
          dest: 'CAN-FRAME-TRIGGERING',
          target: null,
        },
      },
    ];
    if (samePduConflictOnCtrl1) {
      // Same global PDU also carries conflicting SysTPduToPduTriggeringRef -> ClusterA,
      // PLUS a second clean PDU on Controller1 pointing solely to ClusterB (must NOT unlock!).
      fields.push({
        fieldId: 'f-pdub-pdu-trig-conflict',
        objectId: 'ecuc-pdu-b',
        definitionId:
          '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToPduTriggeringRef',
        kind: 'reference',
        writable: true,
        lowerMultiplicity: 0,
        upperMultiplicity: 1,
        current: { state: 'absent' },
        defaultValue: null,
        enumeration: [],
        minimum: null,
        maximum: null,
        reference: {
          state: 'explicit',
          rawPath: '/Extract/ClusterA/Channel/Pt_A',
          dest: 'PDU-TRIGGERING',
          target: null,
        },
      });
      objects.push(
        {
          objectId: 'ecuc-pdu-b-clean',
          parentId: null,
          sourceId: 's1',
          path: '/Ecuc/EcuC/PduBClean',
          shortName: 'PduBClean',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
          writable: true,
          reason: null,
        },
        {
          objectId: 'canif-rx-b-clean',
          parentId: null,
          sourceId: 's1',
          path: '/Ecuc/CanIf/RxBClean',
          shortName: 'RxBClean',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
          writable: true,
          reason: null,
        },
      );
      fields.push(
        {
          fieldId: 'f-rxb2-hrh',
          objectId: 'canif-rx-b-clean',
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
          kind: 'reference',
          writable: true,
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          current: { state: 'absent' },
          defaultValue: null,
          enumeration: [],
          minimum: null,
          maximum: null,
          reference: {
            state: 'explicit',
            rawPath: '/Ecuc/CanIf/Hrh1',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'canif-hrh-1' },
          },
        },
        {
          fieldId: 'f-rxb2-pdu',
          objectId: 'canif-rx-b-clean',
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
          kind: 'reference',
          writable: true,
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          current: { state: 'absent' },
          defaultValue: null,
          enumeration: [],
          minimum: null,
          maximum: null,
          reference: {
            state: 'explicit',
            rawPath: '/Ecuc/EcuC/PduBClean',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'ecuc-pdu-b-clean' },
          },
        },
        {
          fieldId: 'f-pdub2-trig',
          objectId: 'ecuc-pdu-b-clean',
          definitionId:
            '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
          kind: 'reference',
          writable: true,
          lowerMultiplicity: 0,
          upperMultiplicity: 1,
          current: { state: 'absent' },
          defaultValue: null,
          enumeration: [],
          minimum: null,
          maximum: null,
          reference: {
            state: 'explicit',
            rawPath: '/Extract/ClusterB/Channel/Ft_BClean',
            dest: 'CAN-FRAME-TRIGGERING',
            target: null,
          },
        },
      );
    }
    return mockProjection({
      inputFingerprint: 'inst-r3p1b:1',
      sources: [
        { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 's1' },
      ],
      objects,
      fields,
    });
  };

  // Variant 1 & 2: ctrl-0 named "ClusterB" and ctrl-0 named "BodyCAN"
  for (const ctrl0Name of ['ClusterB', 'BodyCAN']) {
    const proj = makeMultiClusterBase({ ctrl0Name, samePduConflictOnCtrl1: false });
    const lookup = indexProjection(proj);
    const { channelMap } = collectCanChannels(proj, null, lookup, []);
    const ctrl0 = channelMap.get(ctrl0Name);
    expect(ctrl0?.clusterPath).toBeNull();
    expect(ctrl0?.identityUnresolved).toBe(true);
    if (ctrl0Name === 'ClusterB') {
      expect(ctrl0?.name).not.toBe('ClusterB');
    }

    // UI toolbar + context menu disabled before inspection
    const openDbcDeltaUpdate = vi.fn();
    const openCanChannelRemoval = vi.fn();
    const view = render(
      React.createElement(CommunicationView, {
        controller: mockController({
          native: false,
          workspace: mockWorkspace({ name: 'MultiClusterEcu' }),
          projection: proj,
          integrationInspection: null,
          openDbcDeltaUpdate,
          openCanChannelRemoval,
        }),
      }),
    );
    expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(true);
    expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(true);
    expect(view.getByTestId('comm-remove-channel-btn').getAttribute('title')).toBe(
      '尚未确认通道映射，无法更新或删除',
    );
    const tabEl = view.container.querySelector(`[data-channel-id="${ctrl0Name}"]`);
    expect(tabEl).toBeTruthy();
    fireEvent.contextMenu(tabEl);
    const menuDelta = document.querySelector(
      `[data-testid="comm-channel-menu-delta-${ctrl0?.name}"]`,
    );
    const menuRemove = document.querySelector(
      `[data-testid="comm-channel-menu-remove-${ctrl0?.name}"]`,
    );
    expect(menuDelta?.getAttribute('aria-disabled')).toBe('true');
    expect(menuRemove?.getAttribute('aria-disabled')).toBe('true');
    view.unmount();
  }

  // Variant 3: same-PDU dual conflicting Frame (ClusterB) + PDU (ClusterA) trigger refs on Controller1
  const conflictProj = makeMultiClusterBase({ ctrl0Name: 'BodyCAN', samePduConflictOnCtrl1: true });
  const conflictLookup = indexProjection(conflictProj);
  const { channelMap: conflictMap } = collectCanChannels(conflictProj, null, conflictLookup, []);
  const ctrl1Conflict = conflictMap.get('Controller1');
  expect(ctrl1Conflict?.clusterPath).toBeNull();
  expect(ctrl1Conflict?.identityUnresolved).toBe(true);

  // Action-layer independent blocking + no fallback to channels[0] (ClusterB) + unlock to ClusterA once authoritative mapping arrives!
  const inspectDeferred = Promise.withResolvers();
  const removalPreviewTargets = [];
  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-r3p1b:1',
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-r3p1b:1',
    capabilities: currentCaps(),
    value,
  });

  const actionProj = makeMultiClusterBase({ ctrl0Name: 'ClusterB', samePduConflictOnCtrl1: false });
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'ActionGuardEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') return reply(args, actionProj);
    if (command === 'inspect_integration') return inspectDeferred.promise;
    if (command === 'list_dbc_channels') {
      return reply(args, [
        {
          channelName: 'ClusterB',
          clusterShortName: 'ClusterB',
          clusterPath: '/Extract/ClusterB',
          nominalBitrate: 500000,
          fdEnabled: false,
          frameCount: 1,
          signalCount: 2,
          defaultEcuNode: 'EcuB',
        },
        {
          channelName: 'ClusterA',
          clusterShortName: 'ClusterA',
          clusterPath: '/Extract/ClusterA',
          nominalBitrate: 500000,
          fdEnabled: false,
          frameCount: 1,
          signalCount: 2,
          defaultEcuNode: 'EcuA',
        },
      ]);
    }
    if (command === 'preview_can_channel_removal') {
      removalPreviewTargets.push(args.request?.clusterPath);
      return reply(args, {
        channelName: args.request?.clusterPath?.split('/').at(-1) ?? '',
        clusterPath: args.request?.clusterPath ?? '',
        revision: 'rem-rev-1',
        remainingChannels: 1,
        canApply: true,
        summary: { removedFrames: 1, removedSignals: 2, removedSignalGroups: 0, removedObjects: 5 },
        preserved: { otherChannels: ['ClusterB'], gatewayRoutesRemoved: 0 },
        files: [],
        diagnostics: [],
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r3p1b.autra');
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r3p1b:1'));

  // Direct action-layer calls BEFORE authoritative inspection arrives MUST block ctrl-0 (named ClusterB)
  // even when caller omits identityUnresolved flag!
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: null,
      physicalChannelPath: null,
      adjacentChannel: null,
    });
  });
  expect(removalPreviewTargets).toHaveLength(0);

  await act(async () => {
    await result.current.openDbcDeltaUpdate('ClusterB', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).not.toBe('/Extract/ClusterB');

  // Unmatched explicit target name in delta mode MUST NEVER fall back to channels[0] (/Extract/ClusterB)
  await act(async () => {
    await result.current.openDbcDeltaUpdate('BodyCAN', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('');

  // Authoritative inspection arrives mapping ctrl-0 (/Ecuc/Can/CanConfigSet/ClusterB) -> /Extract/ClusterA
  await act(async () => {
    inspectDeferred.resolve(
      reply(
        { fingerprint: 'inst-r3p1b:1' },
        {
          diagnostics: [],
          description: {
            signals: [],
            communicationRuntime: {
              channels: [
                {
                  controller: '/Ecuc/Can/CanConfigSet/ClusterB',
                  physicalChannel: '/Extract/ClusterA/Channel',
                  network: '/Extract/ClusterA',
                  nominalBitrate: 500000,
                  dataBitrate: null,
                },
                {
                  controller: '/Ecuc/Can/CanConfigSet/Controller1',
                  physicalChannel: '/Extract/ClusterB/Channel',
                  network: '/Extract/ClusterB',
                  nominalBitrate: 500000,
                  dataBitrate: null,
                },
              ],
            },
            schedule: { entities: [] },
          },
        },
      ),
    );
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.integrationInspection).not.toBeNull());

  // Now both actions for ctrl-0 precisely target /Extract/ClusterA
  await act(async () => {
    await result.current.openDbcDeltaUpdate('/Extract/ClusterA', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/ClusterA');

  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterA',
      clusterPath: '/Extract/ClusterA',
      physicalChannelPath: '/Extract/ClusterA/Channel',
      adjacentChannel: 'ClusterB',
    });
  });
  expect(removalPreviewTargets).toEqual(['/Extract/ClusterA']);
});

test('R3 P2-1 (F3): late R+1 project_projection failure from syncWorkspaceAfterCancel never clobbers completed R+2 undo state or notice', async () => {
  let rev = 1;
  const heldCancelProjection = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      canUndo: rev >= 2,
      fingerprint: `inst-p21:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p21:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'CancelUndoRaceEcu', integrationCandidate: true }));
    }
    if (command === 'workspace_view') {
      return reply(args, mockWorkspace({ name: 'CancelUndoRaceEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      if (args.fingerprint === 'inst-p21:2') return heldCancelProjection.promise;
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p21:${rev}` }));
    }
    if (command === 'cancel_operation') {
      rev = 2;
      return reply(args, null);
    }
    if (command === 'undo_workspace') {
      rev = 3;
      return reply(args, {
        label: 'Undo Bind',
        workspace: mockWorkspace({
          name: 'CancelUndoRaceEcu',
          dirty: false,
          integrationCandidate: true,
        }),
        projection: makeDbcLikeProjection({ fingerprint: 'inst-p21:3', dirty: false }),
      });
    }
    if (command === 'gateway_projection') {
      return reply(args, makeGatewayProjection({ revision: `inst-p21:${rev}` }));
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection());
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p21.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjection?.revision).toBe('inst-p21:1'));

  // Start cancel (advances rev 1 -> 2), hold R+1 project_projection
  let cancelPromise;
  act(() => {
    cancelPromise = result.current.cancelOperation();
  });
  await waitFor(() => expect(result.current.capabilities?.fingerprint).toBe('inst-p21:2'));

  // User immediately runs Undo (Ctrl+Z) advancing rev 2 -> 3 with ready projections & Undo notice
  await act(async () => {
    await result.current.undoWorkspace();
  });
  await waitFor(() => {
    expect(result.current.capabilities?.fingerprint).toBe('inst-p21:3');
    expect(result.current.projection?.inputFingerprint).toBe('inst-p21:3');
    expect(result.current.projectionStatus).toBe('ready');
    expect(result.current.gatewayProjection?.revision).toBe('inst-p21:3');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.notice?.tone).toBe('success');
  });
  const undoNoticeSnapshot = result.current.notice;

  // Now release the late R+1 project_projection with a rejection -> MUST be discarded!
  await act(async () => {
    heldCancelProjection.reject(new Error('Late R+1 cancel projection read failed'));
    await cancelPromise;
    await Promise.resolve();
  });

  expect(result.current.capabilities?.fingerprint).toBe('inst-p21:3');
  expect(result.current.projection?.inputFingerprint).toBe('inst-p21:3');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p21:3');
  expect(result.current.notice).toEqual(undoNoticeSnapshot);
});

test('R3 P2-2 (F4): after DBC add + main projection failure, two consecutive retries (retry 1 main ok/gw fail, retry 2 gw ok) still run R+1 validation with write count = 1 and no loop', async () => {
  let rev = 1;
  let dbcAddWrites = 0;
  let failNextMainProj = false;
  let failNextGateway = false;
  const inspectFingerprints = [];

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p22:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p22:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'TwoRetryEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      if (failNextMainProj) {
        failNextMainProj = false;
        throw new Error('Main projection failed after DBC add');
      }
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p22:${rev}`, dirty: rev > 1 }));
    }
    if (command === 'gateway_projection') {
      if (failNextGateway) {
        failNextGateway = false;
        throw new Error('Transient gateway failure on retry 1');
      }
      return reply(args, makeGatewayProjection({ revision: `inst-p22:${rev}` }));
    }
    if (command === 'inspect_integration') {
      inspectFingerprints.push(args.fingerprint);
      return reply(args, makeInspection());
    }
    if (command === 'preview_dbc_channel_addition') {
      return reply(args, {
        suggestedChannelName: 'AuxBus',
        selectedEcuNode: 'ActuatorEcu',
        effectiveFdEnabled: false,
        effectiveNominalBitrate: 500000,
        effectiveDataBitrate: null,
        revision: `inst-p22:${rev}`,
        canApply: true,
        files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
      });
    }
    if (command === 'apply_dbc_channel_addition') {
      dbcAddWrites += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({ name: 'TwoRetryEcu', dirty: true, integrationCandidate: true }),
        stats: { channelName: 'AuxBus', addedFrames: 2, addedSignals: 4, remappedCount: 0 },
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p22.autra');
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));

  await act(async () => {
    await result.current.previewDbcChannelAddition({
      dbcPath: '/dbc/aux.dbc',
      channelName: 'AuxBus',
      ecuNode: 'ActuatorEcu',
      fdMode: 'classic',
      nominalBitrate: '500',
      dataBitrate: '',
      encoding: 'auto',
    });
  });

  // DBC add commits (rev 1 -> 2), main project_projection fails
  failNextMainProj = true;
  await act(async () => {
    await result.current.confirmDbcChannelAddition();
  });
  expect(dbcAddWrites).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.stages.validate.state).toBe('failed');

  // Retry #1: main projection succeeds (R+1), gateway_projection fails -> R+1 validation MUST STILL RUN!
  failNextGateway = true;
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(dbcAddWrites).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p22:2');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.gatewayProjectionStatus).toBe('error');
  await waitFor(() => {
    expect(inspectFingerprints).toContain('inst-p22:2');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // Retry #2: gateway_projection succeeds -> everything ready, write count still 1, no auto-loop!
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(dbcAddWrites).toBe(1);
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.stages.validate.state).toBe('done');
  const inspectCountAtEnd = inspectFingerprints.filter((fp) => fp === 'inst-p22:2').length;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(inspectFingerprints.filter((fp) => fp === 'inst-p22:2').length).toBe(inspectCountAtEnd);
  expect(inspectCountAtEnd).toBe(1);
});

test('R3 P2-3 (F5): DBC add and channel removal commit followed by validation failure (null description OR reject) never show standalone green success toast', async () => {
  for (const failureMode of ['null-description', 'reject']) {
    cleanup();
    native.invoke.mockReset();

    let rev = 1;
    let addWriteCalls = 0;
    let removeWriteCalls = 0;
    let failValidationOnNext = false;

    const currentCaps = () =>
      mockCapabilities({
        language: 'zh-CN',
        hasWorkspace: true,
        fingerprint: `inst-p23f5:${rev}`,
      });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? `inst-p23f5:${rev}`,
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'open_member_project') {
        rev = 1;
        return reply(args, mockWorkspace({ name: 'DbcValFailEcu', integrationCandidate: true }));
      }
      if (command === 'project_projection') {
        return reply(
          args,
          makeDbcLikeProjection({ fingerprint: `inst-p23f5:${rev}`, dirty: rev > 1 }),
        );
      }
      if (command === 'inspect_integration') {
        if (failValidationOnNext) {
          failValidationOnNext = false;
          if (failureMode === 'reject') {
            throw new Error('Integration check IPC rejected');
          }
          return reply(args, {
            diagnostics: [
              {
                category: 'input',
                code: 'CAN_ID_COLLISION',
                file: 'config/CanIf.arxml',
                object: null,
                message: 'Duplicate CAN ID detected after channel edit',
                remedy: 'Resolve colliding CAN IDs',
              },
            ],
            description: null,
          });
        }
        return reply(args, makeInspection());
      }
      if (command === 'preview_dbc_channel_addition') {
        return reply(args, {
          suggestedChannelName: 'AuxCan',
          selectedEcuNode: 'ActuatorEcu',
          effectiveFdEnabled: false,
          effectiveNominalBitrate: 500000,
          effectiveDataBitrate: null,
          revision: `inst-p23f5:${rev}`,
          canApply: true,
          files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
        });
      }
      if (command === 'apply_dbc_channel_addition') {
        addWriteCalls += 1;
        rev += 1;
        return reply(args, {
          workspace: mockWorkspace({
            name: 'DbcValFailEcu',
            dirty: true,
            integrationCandidate: true,
          }),
          stats: { channelName: 'AuxCan', addedFrames: 2, addedSignals: 4, remappedCount: 0 },
        });
      }
      if (command === 'preview_can_channel_removal') {
        return reply(args, {
          channelName: 'AuxCan',
          clusterPath: '/Extract/AuxCan',
          revision: `rem-${rev}`,
          remainingChannels: 1,
          canApply: true,
          summary: {
            removedFrames: 2,
            removedSignals: 4,
            removedSignalGroups: 0,
            removedObjects: 6,
          },
          preserved: { otherChannels: ['rivian_primary_actuator'], gatewayRoutesRemoved: 0 },
          files: [],
          diagnostics: [],
        });
      }
      if (command === 'apply_can_channel_removal') {
        removeWriteCalls += 1;
        rev += 1;
        return reply(args, {
          workspace: mockWorkspace({
            name: 'DbcValFailEcu',
            dirty: true,
            integrationCandidate: true,
          }),
          projection: makeDbcLikeProjection({ fingerprint: `inst-p23f5:${rev}`, dirty: true }),
          stats: {
            channelName: 'AuxCan',
            clusterPath: '/Extract/AuxCan',
            removedFrames: 2,
            removedSignals: 4,
            removedSignalGroups: 0,
            removedObjects: 6,
            remainingChannels: 1,
            changedFiles: 1,
          },
          historyDepth: 2,
        });
      }
      return reply(args, null);
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());
    await act(async () => {
      await result.current.openMemberProjectPath('/workspace/p23f5.autra');
    });
    await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));

    // 1) DBC channel addition commits, validation fails -> error notice (NOT green success!), validate = failed
    await act(async () => {
      await result.current.previewDbcChannelAddition({
        dbcPath: '/dbc/aux.dbc',
        channelName: 'AuxCan',
        ecuNode: 'ActuatorEcu',
        fdMode: 'classic',
        nominalBitrate: '500',
        dataBitrate: '',
        encoding: 'auto',
      });
    });
    failValidationOnNext = true;
    await act(async () => {
      await result.current.confirmDbcChannelAddition();
    });
    expect(addWriteCalls).toBe(1);
    expect(result.current.stages.validate.state).toBe('failed');
    expect(result.current.notice?.tone).toBe('error');
    expect(result.current.notice?.text?.key).toBe('workflow.dbc.channelAddedValidationFailed');
    if (failureMode === 'null-description') {
      expect(result.current.integrationIssues[0]?.code).toBe('CAN_ID_COLLISION');
    }

    // 2) Channel removal commits, validation fails -> error notice (NOT green success!), validate = failed
    await act(async () => {
      await result.current.openCanChannelRemoval({
        id: 'AuxCan',
        name: 'AuxCan',
        clusterPath: '/Extract/AuxCan',
        physicalChannelPath: '/Extract/AuxCan/Channel',
        adjacentChannel: 'rivian_primary_actuator',
      });
    });
    failValidationOnNext = true;
    await act(async () => {
      await result.current.confirmCanChannelRemoval();
    });
    expect(removeWriteCalls).toBe(1);
    expect(result.current.stages.validate.state).toBe('failed');
    expect(result.current.notice?.tone).toBe('error');
    expect(result.current.notice?.text?.key).toBe('workflow.dbc.channelRemovedValidationFailed');
    if (failureMode === 'null-description') {
      expect(result.current.integrationIssues[0]?.code).toBe('CAN_ID_COLLISION');
    }
  }
});

test('R3 P2-4 (F6): waiting for delayed-succeeding project_projection after normal gateway and assembly edits shows loading state with zero error banner', async () => {
  let rev = 1;
  let heldMainProjRev2 = Promise.withResolvers();
  let heldMainProjRev3 = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p24f6:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p24f6:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'DelayedMainProjEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      if (args.fingerprint === 'inst-p24f6:2') return heldMainProjRev2.promise;
      if (args.fingerprint === 'inst-p24f6:3') return heldMainProjRev3.promise;
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p24f6:${rev}` }));
    }
    if (command === 'gateway_projection') {
      return reply(args, makeGatewayProjection({ revision: `inst-p24f6:${rev}` }));
    }
    if (command === 'assembly_projection') {
      return reply(
        args,
        makeAssemblyProjection({ revision: `inst-p24f6:${rev}`, bound: rev >= 3 }),
      );
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection());
    }
    if (command === 'apply_gateway_change') {
      rev = 2;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'DelayedMainProjEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 1,
        path: '/Ecuc/PduR/Gw_A_to_B',
      });
    }
    if (command === 'apply_assembly_change') {
      rev = 3;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'DelayedMainProjEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 2,
        path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p24f6.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjection?.revision).toBe('inst-p24f6:1'));

  // 1) Gateway edit commits (rev 1 -> 2), project_projection delayed -> CommunicationView MUST show loading, ZERO error banner!
  let gwApplyPromise;
  act(() => {
    gwApplyPromise = result.current.applyGatewayChange(
      { deletePduR: { path: '/Ecuc/PduR/Gw_A_to_B' } },
      { revision: 'inst-p24f6:1' },
    );
  });
  await waitFor(() => expect(result.current.projectionStatus).toBe('loading'));

  const commView = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(commView.queryByTestId('comm-projection-error-banner')).toBeNull();
  fireEvent.click(commView.getByTestId('comm-channel-tab-GW'));
  expect(commView.queryByTestId('gw-load-error-banner')).toBeNull();
  expect(commView.getByTestId('gw-loading-banner')).toBeTruthy();
  expect(commView.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);

  await act(async () => {
    heldMainProjRev2.resolve(
      reply(
        { fingerprint: 'inst-p24f6:2' },
        makeDbcLikeProjection({ fingerprint: 'inst-p24f6:2', dirty: true }),
      ),
    );
    await gwApplyPromise;
  });
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  commView.unmount();

  // 2) Assembly edit commits (rev 2 -> 3), project_projection delayed -> SchedulingView MUST show loading, ZERO error banner!
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => expect(result.current.assemblyProjection?.revision).toBe('inst-p24f6:2'));

  let asmApplyPromise;
  act(() => {
    asmApplyPromise = result.current.applyAssemblyChange(
      {
        bind: {
          instance: '/Pipeline/TopComposition/ServerLeft',
          event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
          task: '/Ecuc/Os/Task_ServerTransform',
          osEvent: '/Ecuc/Os/Ev_ServerTransform',
        },
      },
      { revision: 'inst-p24f6:2' },
    );
  });
  await waitFor(() => expect(result.current.projectionStatus).toBe('loading'));

  const schedView = render(React.createElement(SchedulingView, { controller: result.current }));
  expect(schedView.queryByTestId('sched-assembly-error-banner')).toBeNull();

  await act(async () => {
    heldMainProjRev3.resolve(
      reply(
        { fingerprint: 'inst-p24f6:3' },
        makeDbcLikeProjection({ fingerprint: 'inst-p24f6:3', dirty: true }),
      ),
    );
    await asmApplyPromise;
  });
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.assemblyProjectionStatus).toBe('ready');
  schedView.unmount();
});

test('R3 P2-5 (F7): initial project_projection failure (projection === null) shows reachable error and Retry on both CommunicationView and SchedulingView without reopening project', async () => {
  for (const targetNav of ['communication', 'scheduling']) {
    cleanup();
    native.invoke.mockReset();

    let failFirstMainProj = true;
    let pendingExternalConsumed = false;
    const currentCaps = () =>
      mockCapabilities({
        language: 'zh-CN',
        hasWorkspace: true,
        fingerprint: 'inst-p25f7:1',
        hasPendingExternalOpen: !pendingExternalConsumed,
      });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? 'inst-p25f7:1',
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'take_pending_external_open') {
        if (pendingExternalConsumed) return null;
        pendingExternalConsumed = true;
        return { kind: 'project', paths: ['/workspace/p25f7.autra'] };
      }
      if (command === 'open_member_project') {
        return reply(args, mockWorkspace({ name: 'InitProjFailEcu', integrationCandidate: true }));
      }
      if (command === 'project_projection') {
        if (failFirstMainProj) {
          failFirstMainProj = false;
          throw new Error('Initial main project_projection I/O failure');
        }
        return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p25f7:1' }));
      }
      if (command === 'gateway_projection') {
        return reply(args, makeGatewayProjection({ revision: 'inst-p25f7:1' }));
      }
      if (command === 'assembly_projection') {
        return reply(args, makeAssemblyProjection({ revision: 'inst-p25f7:1', bound: false }));
      }
      if (command === 'inspect_integration') {
        return reply(args, makeInspection());
      }
      if (command === 'read_project_source') {
        return reply(args, EXTRACT_SCALING_ARXML);
      }
      return reply(args, null);
    });

    const view = render(React.createElement(App));
    await waitFor(() =>
      expect(view.getByTestId('workspace-name').textContent).toBe('InitProjFailEcu'),
    );

    if (targetNav === 'communication') {
      fireEvent.click(view.getByRole('button', { name: '通信与路由' }));
      await waitFor(() => {
        const banner = view.getByTestId('comm-projection-error-banner');
        expect(banner.textContent).toContain('Initial main project_projection I/O failure');
      });
      fireEvent.click(view.getByTestId('comm-projection-retry-btn'));
      await waitFor(() => {
        expect(view.queryByTestId('comm-projection-error-banner')).toBeNull();
        expect(view.getByTestId('comm-channel-tab-GW')).toBeTruthy();
      });
    } else {
      fireEvent.click(view.getByRole('button', { name: '组件与调度' }));
      await waitFor(() => {
        const banner = view.getByTestId('sched-assembly-error-banner');
        expect(banner.textContent).toContain('Initial main project_projection I/O failure');
      });
      fireEvent.click(view.getByTestId('sched-assembly-retry-btn'));
      await waitFor(() => {
        expect(view.queryByTestId('sched-assembly-error-banner')).toBeNull();
        expect(view.getByTestId('scheduling-view').textContent).toContain('ServerTransform');
      });
    }
  }
});

test('R3 P2-6 (F8): extract ARXML read failure is scoped by projection fingerprint so same-sha256 R+1 revision auto-recovers real scaling while same-revision failure never loops', async () => {
  let readCallsRev1 = 0;
  let readCallsRev2 = 0;
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'read_project_source') {
      if (args.fingerprint === 'inst-p26f8:1') {
        readCallsRev1 += 1;
        throw new Error('Stale revision R extract read failed');
      }
      readCallsRev2 += 1;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: args.fingerprint }),
        value: EXTRACT_SCALING_ARXML,
      };
    }
    return null;
  });

  const makeCtrlForRev = (rev) =>
    mockController({
      native: true,
      workspace: mockWorkspace({ name: 'ExtractFpScopeEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: `inst-p26f8:${rev}` }),
      projection: makeDbcLikeProjection({
        fingerprint: `inst-p26f8:${rev}`,
        sourceSha: 'sha-p26-unchanged-content',
      }),
      projectionStatus: 'ready',
      integrationInspection: makeInspection(),
      gatewayProjection: makeGatewayProjection({ revision: `inst-p26f8:${rev}` }),
      gatewayProjectionStatus: 'ready',
      gatewayProjectionFingerprint: `inst-p26f8:${rev}`,
    });

  const view = render(React.createElement(CommunicationView, { controller: makeCtrlForRev(1) }));

  // Revision R fails -> displays error banner + "—", zero auto-retry loop on same R
  await waitFor(() => expect(view.getByTestId('comm-extract-error-banner')).toBeTruthy());
  expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
    '—',
  );
  const rev1Count = readCallsRev1;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(readCallsRev1).toBe(rev1Count);

  // Revision R+1 arrives with the EXACT SAME sourceSha -> auto-retries once and recovers real scaling!
  view.rerender(React.createElement(CommunicationView, { controller: makeCtrlForRev(2) }));
  await waitFor(() => {
    expect(view.queryByTestId('comm-extract-error-banner')).toBeNull();
    expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
      '×0.125 + 0 Nm · raw',
    );
  });
  expect(readCallsRev2).toBe(1);
});

test('R4 #1: single PDU with multiple stale unmatched explicit trigger refs permanently locks controller despite a second clean PDU, while same-field edge never double-counts', async () => {
  const objects = [
    {
      objectId: 'cluster-b',
      parentId: null,
      sourceId: 's1',
      path: '/Extract/ClusterB',
      shortName: 'ClusterB',
      kind: 'CAN-CLUSTER',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'phys-b',
      parentId: 'cluster-b',
      sourceId: 's1',
      path: '/Extract/ClusterB/Channel',
      shortName: 'Channel',
      kind: 'CAN-PHYSICAL-CHANNEL',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'cluster-a',
      parentId: null,
      sourceId: 's1',
      path: '/Extract/ClusterA',
      shortName: 'ClusterA',
      kind: 'CAN-CLUSTER',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'phys-a',
      parentId: 'cluster-a',
      sourceId: 's1',
      path: '/Extract/ClusterA/Channel',
      shortName: 'Channel',
      kind: 'CAN-PHYSICAL-CHANNEL',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'ft-a-clean',
      parentId: 'phys-a',
      sourceId: 's1',
      path: '/Extract/ClusterA/Channel/Ft_AClean',
      shortName: 'Ft_AClean',
      kind: 'CAN-FRAME-TRIGGERING',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'ctrl-0',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/Can/CanConfigSet/Controller0',
      shortName: 'Controller0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ctrl-1',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/Can/CanConfigSet/Controller1',
      shortName: 'Controller1',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-ctrl-0',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/CanIf/Ctrl0',
      shortName: 'Ctrl0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-hrh-0',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/CanIf/Hrh0',
      shortName: 'Hrh0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ecuc-pdu-a',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/EcuC/PduA',
      shortName: 'PduA',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-rx-a',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/CanIf/RxA',
      shortName: 'RxA',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-ctrl-1',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/CanIf/Ctrl1',
      shortName: 'Ctrl1',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-hrh-1',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/CanIf/Hrh1',
      shortName: 'Hrh1',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ecuc-pdu-b-stale-dual',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/EcuC/PduBStaleDual',
      shortName: 'PduBStaleDual',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-rx-b-stale-dual',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/CanIf/RxBStaleDual',
      shortName: 'RxBStaleDual',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ecuc-pdu-b-clean',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/EcuC/PduBClean',
      shortName: 'PduBClean',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-rx-b-clean',
      parentId: null,
      sourceId: 's1',
      path: '/Ecuc/CanIf/RxBClean',
      shortName: 'RxBClean',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
  ];
  const makeRefField = (fieldId, objectId, definitionId, rawPath, targetId = null) => ({
    fieldId,
    objectId,
    definitionId,
    kind: 'reference',
    writable: true,
    lowerMultiplicity: 0,
    upperMultiplicity: 1,
    current: { state: 'absent' },
    defaultValue: null,
    enumeration: [],
    minimum: null,
    maximum: null,
    reference: {
      state: 'explicit',
      rawPath,
      dest: 'ECUC-CONTAINER-VALUE',
      target: targetId ? { kind: 'existing', objectId: targetId } : null,
    },
  });
  const fields = [
    // Controller0 has ONE single explicit trigger ref + matching projection edge for SAME fieldId -> resolves cleanly to ClusterA!
    makeRefField(
      'f-c0-ref',
      'canif-ctrl-0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
      '/Ecuc/Can/CanConfigSet/Controller0',
      'ctrl-0',
    ),
    makeRefField(
      'f-h0-ref',
      'canif-hrh-0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
      '/Ecuc/CanIf/Ctrl0',
      'canif-ctrl-0',
    ),
    makeRefField(
      'f-rxa-hrh',
      'canif-rx-a',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
      '/Ecuc/CanIf/Hrh0',
      'canif-hrh-0',
    ),
    makeRefField(
      'f-rxa-pdu',
      'canif-rx-a',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      '/Ecuc/EcuC/PduA',
      'ecuc-pdu-a',
    ),
    makeRefField(
      'f-pdua-trig',
      'ecuc-pdu-a',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
      '/Extract/ClusterA/Channel/Ft_AClean',
      'ft-a-clean',
    ),
    // Controller1 PDU #1 has TWO stale unmatched explicit trigger refs -> MUST permanently lock Controller1!
    makeRefField(
      'f-c1-ref',
      'canif-ctrl-1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
      '/Ecuc/Can/CanConfigSet/Controller1',
      'ctrl-1',
    ),
    makeRefField(
      'f-h1-ref',
      'canif-hrh-1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
      '/Ecuc/CanIf/Ctrl1',
      'canif-ctrl-1',
    ),
    makeRefField(
      'f-rxb1-hrh',
      'canif-rx-b-stale-dual',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
      '/Ecuc/CanIf/Hrh1',
      'canif-hrh-1',
    ),
    makeRefField(
      'f-rxb1-pdu',
      'canif-rx-b-stale-dual',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      '/Ecuc/EcuC/PduBStaleDual',
      'ecuc-pdu-b-stale-dual',
    ),
    makeRefField(
      'f-pdub1-frame-stale',
      'ecuc-pdu-b-stale-dual',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
      '/Old/ClusterB/Channel/Ft_B',
    ),
    makeRefField(
      'f-pdub1-pdu-stale',
      'ecuc-pdu-b-stale-dual',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToPduTriggeringRef',
      '/Old/ClusterA/Channel/Pt_A',
    ),
    // Controller1 PDU #2 points cleanly to ClusterB -> MUST NOT unlock Controller1!
    makeRefField(
      'f-rxb2-hrh',
      'canif-rx-b-clean',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
      '/Ecuc/CanIf/Hrh1',
      'canif-hrh-1',
    ),
    makeRefField(
      'f-rxb2-pdu',
      'canif-rx-b-clean',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      '/Ecuc/EcuC/PduBClean',
      'ecuc-pdu-b-clean',
    ),
    makeRefField(
      'f-pdub2-frame-clean',
      'ecuc-pdu-b-clean',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
      '/Extract/ClusterB/Channel/Ft_BClean',
    ),
  ];

  const proj = mockProjection({
    inputFingerprint: 'inst-r4-1:1',
    sources: [
      { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 's1' },
    ],
    objects,
    fields,
    references: [
      {
        objectId: 'ecuc-pdu-a',
        fieldId: 'f-pdua-trig',
        targetId: 'ft-a-clean',
        dest: 'CAN-FRAME-TRIGGERING',
      },
    ],
  });

  const lookup = indexProjection(proj);
  const { channelMap } = collectCanChannels(proj, null, lookup, []);
  const ctrl0 = channelMap.get('Controller0');
  const ctrl1 = channelMap.get('Controller1');

  // Same-field edge on Controller0 did NOT double-count -> cleanly resolves to ClusterA
  expect(ctrl0?.clusterPath).toBe('/Extract/ClusterA');
  expect(ctrl0?.identityUnresolved).toBe(false);
  // Dual stale unmatched trigger refs on Controller1 PDU #1 locked Controller1 despite clean PDU #2
  expect(ctrl1?.clusterPath).toBeNull();
  expect(ctrl1?.identityUnresolved).toBe(true);

  // UI toolbar + context menu disabled on Controller1
  const view = render(
    React.createElement(CommunicationView, {
      controller: mockController({
        native: false,
        workspace: mockWorkspace({ name: 'DualStaleRefEcu' }),
        projection: proj,
        integrationInspection: null,
      }),
    }),
  );
  const ctrl1Tab = view.container.querySelector('[data-channel-id="Controller1"]');
  expect(ctrl1Tab).toBeTruthy();
  fireEvent.click(ctrl1Tab);
  expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(true);
  expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(true);
  fireEvent.contextMenu(ctrl1Tab);
  const menuDelta = document.querySelector(
    `[data-testid="comm-channel-menu-delta-${ctrl1?.name}"]`,
  );
  const menuRemove = document.querySelector(
    `[data-testid="comm-channel-menu-remove-${ctrl1?.name}"]`,
  );
  expect(menuDelta?.getAttribute('aria-disabled')).toBe('true');
  expect(menuRemove?.getAttribute('aria-disabled')).toBe('true');
  view.unmount();

  // Action-layer blocking: 0 removal preflight calls & 0 erroneous ClusterB preselection
  let removalPreviewCalls = 0;
  let listChannelsCalls = 0;
  const currentCaps = () =>
    mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: 'inst-r4-1:1' });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-r4-1:1',
    capabilities: currentCaps(),
    value,
  });
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DualStaleRefEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') return reply(args, proj);
    if (command === 'inspect_integration') return new Promise(() => {});
    if (command === 'list_dbc_channels') {
      listChannelsCalls += 1;
      return reply(args, [
        {
          channelName: 'ClusterB',
          clusterShortName: 'ClusterB',
          clusterPath: '/Extract/ClusterB',
          nominalBitrate: 500000,
          fdEnabled: false,
          frameCount: 1,
          signalCount: 2,
          defaultEcuNode: 'EcuB',
        },
        {
          channelName: 'ClusterA',
          clusterShortName: 'ClusterA',
          clusterPath: '/Extract/ClusterA',
          nominalBitrate: 500000,
          fdEnabled: false,
          frameCount: 1,
          signalCount: 2,
          defaultEcuNode: 'EcuA',
        },
      ]);
    }
    if (command === 'preview_can_channel_removal') {
      removalPreviewCalls += 1;
      return reply(args, null);
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r4-1.autra');
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r4-1:1'));

  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'Controller1',
      name: 'Controller1',
      clusterPath: null,
    });
    await result.current.openDbcDeltaUpdate('Controller1', 'delta');
  });
  expect(removalPreviewCalls).toBe(0);
  expect(listChannelsCalls).toBe(0);
  expect(result.current.dbcDeltaTargetChannel).not.toBe('/Extract/ClusterB');
});

test('R4 #2: action layer prefers authoritative liveChannel.clusterPath on verbatim replay and rejects conflicting or unresolved stale clusterPath with zero IPC calls', async () => {
  const proj = mockProjection({
    inputFingerprint: 'inst-r4-2:1',
    sources: [
      { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 's1' },
    ],
    objects: [
      {
        objectId: 'cluster-b',
        parentId: null,
        sourceId: 's1',
        path: '/Extract/ClusterB',
        shortName: 'ClusterB',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'phys-b',
        parentId: 'cluster-b',
        sourceId: 's1',
        path: '/Extract/ClusterB/Channel',
        shortName: 'Channel',
        kind: 'CAN-PHYSICAL-CHANNEL',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'cluster-a',
        parentId: null,
        sourceId: 's1',
        path: '/Extract/ClusterA',
        shortName: 'ClusterA',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'phys-a',
        parentId: 'cluster-a',
        sourceId: 's1',
        path: '/Extract/ClusterA/Channel',
        shortName: 'Channel',
        kind: 'CAN-PHYSICAL-CHANNEL',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'ctrl-0',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/Can/CanConfigSet/ClusterB',
        shortName: 'ClusterB',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      {
        objectId: 'ctrl-1',
        parentId: null,
        sourceId: 's1',
        path: '/Ecuc/Can/CanConfigSet/Controller1',
        shortName: 'Controller1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
    ],
    fields: [],
  });

  const inspectDeferred = Promise.withResolvers();
  const removalPreviewTargets = [];
  let listChannelsCalls = 0;

  const currentCaps = () =>
    mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: 'inst-r4-2:1' });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-r4-2:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'AuthActionPathEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') return reply(args, proj);
    if (command === 'inspect_integration') return inspectDeferred.promise;
    if (command === 'list_dbc_channels') {
      listChannelsCalls += 1;
      return reply(args, [
        {
          channelName: 'ClusterB',
          clusterShortName: 'ClusterB',
          clusterPath: '/Extract/ClusterB',
          nominalBitrate: 500000,
          fdEnabled: false,
          frameCount: 1,
          signalCount: 2,
          defaultEcuNode: 'EcuB',
        },
        {
          channelName: 'ClusterA',
          clusterShortName: 'ClusterA',
          clusterPath: '/Extract/ClusterA',
          nominalBitrate: 500000,
          fdEnabled: false,
          frameCount: 1,
          signalCount: 2,
          defaultEcuNode: 'EcuA',
        },
      ]);
    }
    if (command === 'preview_can_channel_removal') {
      removalPreviewTargets.push(args.request?.clusterPath);
      return reply(args, {
        channelName: args.request?.clusterPath?.split('/').at(-1) ?? '',
        clusterPath: args.request?.clusterPath ?? '',
        revision: 'rem-r4-2',
        remainingChannels: 1,
        canApply: true,
        summary: { removedFrames: 1, removedSignals: 2, removedSignalGroups: 0, removedObjects: 4 },
        preserved: { otherChannels: ['ClusterB'], gatewayRoutesRemoved: 0 },
        files: [],
        diagnostics: [],
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r4-2.autra');
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r4-2:1'));

  // 1) While unresolved, passing a stale non-empty clusterPath MUST NOT bypass blocking (0 IPC calls!)
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: '/Extract/ClusterB',
    });
    await result.current.openDbcDeltaUpdate('ClusterB', 'delta');
  });
  expect(removalPreviewTargets).toHaveLength(0);
  expect(listChannelsCalls).toBe(0);

  // 2) Authoritative mapping arrives: controller "ClusterB" -> /Extract/ClusterA, "Controller1" -> /Extract/ClusterB
  await act(async () => {
    inspectDeferred.resolve(
      reply(
        { fingerprint: 'inst-r4-2:1' },
        {
          diagnostics: [],
          description: {
            signals: [],
            communicationRuntime: {
              channels: [
                {
                  controller: '/Ecuc/Can/CanConfigSet/ClusterB',
                  physicalChannel: '/Extract/ClusterA/Channel',
                  network: '/Extract/ClusterA',
                  nominalBitrate: 500000,
                  dataBitrate: null,
                },
                {
                  controller: '/Ecuc/Can/CanConfigSet/Controller1',
                  physicalChannel: '/Extract/ClusterB/Channel',
                  network: '/Extract/ClusterB',
                  nominalBitrate: 500000,
                  dataBitrate: null,
                },
              ],
            },
            schedule: { entities: [] },
          },
        },
      ),
    );
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.integrationInspection).not.toBeNull());

  // 3) Verbatim replay of controller-id calls MUST resolve strictly to /Extract/ClusterA (never ClusterB)
  await act(async () => {
    await result.current.openDbcDeltaUpdate('ClusterB', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/ClusterA');

  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: null,
    });
  });
  expect(removalPreviewTargets).toEqual(['/Extract/ClusterA']);

  // 4) Passing a conflicting clusterPath (/Extract/ClusterB for id "ClusterB") MUST be rejected with 0 IPC calls
  const listCallsBeforeConflict = listChannelsCalls;
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: '/Extract/ClusterB',
    });
  });
  expect(removalPreviewTargets).toEqual(['/Extract/ClusterA']);
  expect(listChannelsCalls).toBe(listCallsBeforeConflict);

  // 5) Legitimate explicit full clusterPath (/Extract/ClusterB) and add-channel flow remain intact
  await act(async () => {
    await result.current.openDbcDeltaUpdate('/Extract/ClusterB', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/ClusterB');

  await act(async () => {
    await result.current.openDbcDeltaUpdate(undefined, 'add');
  });
  expect(result.current.dbcDialogMode).toBe('add');
});

test.each(['gateway', 'assembly', 'lin'])(
  '%s retry cleanup cannot release another owner',
  (lane) => {
    const session = { epoch: { current: 1 }, capabilitiesRef: { current: { fingerprint: 'R' } } };
    const releaseFirst = beginMainResync(session, lane);
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(true);
    expect(isMainResyncCurrent(session, lane, 'R+1')).toBe(false);
    session.epoch.current++;
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(false);
    const releaseNext = beginMainResync(session, lane);
    releaseFirst();
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(true);
    releaseNext();
    expect(isMainResyncCurrent(session, lane, 'R')).toBe(false);
  },
);

test.each(['gateway_projection', 'project_projection retry'])(
  'held revision-R %s cannot block the single R+1 gateway read after Ctrl+S or overwrite its result',
  async (held) => {
    const holdMain = held === 'project_projection retry';
    let mainCalls = 0;
    let retry;
    let rev = 1;
    const heldRev1 = Promise.withResolvers();
    let gwRev1Calls = 0;
    let gwRev2Calls = 0;

    const currentCaps = () =>
      mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: `inst-r4-3:${rev}` });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? `inst-r4-3:${rev}`,
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'open_member_project') {
        rev = 1;
        return reply(args, mockWorkspace({ name: 'SaveInFlightEcu', dirty: true }));
      }
      if (command === 'project_projection') {
        if (holdMain && rev === 1) {
          if (++mainCalls === 1) throw new Error('Initial projection failed');
          return heldRev1.promise;
        }
        return reply(
          args,
          makeDbcLikeProjection({ fingerprint: `inst-r4-3:${rev}`, dirty: rev === 1 }),
        );
      }
      if (command === 'gateway_projection') {
        if (args.fingerprint === 'inst-r4-3:1') {
          gwRev1Calls += 1;
          return heldRev1.promise;
        }
        gwRev2Calls += 1;
        return reply(
          args,
          makeGatewayProjection({
            revision: 'inst-r4-3:2',
            pdurRoutes: [{ path: '/Ecuc/PduR/Gw_Save_1' }, { path: '/Ecuc/PduR/Gw_Save_2' }],
          }),
        );
      }
      if (command === 'preview_save_project') {
        return reply(args, {
          revision: 'save-rev-1',
          files: [
            {
              path: 'config/CanIf.arxml',
              changed: true,
              before: '<OLD/>',
              after: '<NEW/>',
            },
          ],
        });
      }
      if (command === 'save_project') {
        rev = 2;
        return reply(args, {
          workspace: mockWorkspace({ name: 'SaveInFlightEcu', dirty: false }),
          error: null,
        });
      }
      return reply(args, null);
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());
    await act(async () => {
      await result.current.openMemberProjectPath('/workspace/r4-3.autra');
    });
    act(() => {
      result.current.openDocument({ kind: 'communication' });
    });

    if (holdMain) {
      expect(result.current.projectionStatus).toBe('error');
      act(() => {
        retry = result.current.loadGatewayProjection({ force: true });
      });
      await waitFor(() => expect(mainCalls).toBe(2));
      expect(gwRev1Calls).toBe(0);
    } else {
      await waitFor(() => expect(gwRev1Calls).toBe(1));
    }
    expect(result.current.gatewayProjectionStatus).toBe('loading');

    // Execute Ctrl+S save advancing revision 1 -> 2 while the old read is held.
    await act(async () => {
      await result.current.directSaveProject();
    });

    // BEFORE releasing rev-1, rev-2 main projection AND rev-2 gateway_projection MUST independently complete!
    await waitFor(() => {
      expect(result.current.projection?.inputFingerprint).toBe('inst-r4-3:2');
      expect(gwRev2Calls).toBe(1);
      expect(result.current.gatewayProjectionStatus).toBe('ready');
      expect(result.current.gatewayProjection?.revision).toBe('inst-r4-3:2');
      expect(result.current.gatewayProjection?.pdurRoutes).toHaveLength(2);
    });

    // Now release late rev-1 response -> MUST NEVER overwrite rev-2!
    await act(async () => {
      heldRev1.resolve(
        reply(
          { fingerprint: 'inst-r4-3:1' },
          holdMain
            ? makeDbcLikeProjection({ fingerprint: 'inst-r4-3:1', dirty: true })
            : makeGatewayProjection({
                revision: 'inst-r4-3:1',
                pdurRoutes: [{ path: '/Ecuc/PduR/Gw_Stale_1' }],
              }),
        ),
      );
      await retry;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(gwRev2Calls).toBe(1);
    expect(result.current.projection?.inputFingerprint).toBe('inst-r4-3:2');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.gatewayProjection?.revision).toBe('inst-r4-3:2');
    expect(result.current.gatewayProjection?.pdurRoutes).toHaveLength(2);
  },
);

test('R4 #4: capabilities advancing to R+1 before held write reply keeps CommunicationView and SchedulingView in loading (zero error banners, + Add disabled), while real projection error stays visible', async () => {
  let rev = 1;
  const oldGwGate = Promise.withResolvers();
  const writeReplyGate = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: `inst-r4-4:${rev}` });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-r4-4:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(
        args,
        mockWorkspace({ name: 'InFlightCapsRaceEcu', integrationCandidate: true }),
      );
    }
    if (command === 'workspace_view') {
      return reply(
        args,
        mockWorkspace({ name: 'InFlightCapsRaceEcu', dirty: rev > 1, integrationCandidate: true }),
      );
    }
    if (command === 'project_projection') {
      return reply(
        args,
        makeDbcLikeProjection({ fingerprint: `inst-r4-4:${rev}`, dirty: rev > 1 }),
      );
    }
    if (command === 'gateway_projection') {
      if (args.fingerprint === 'inst-r4-4:1') return oldGwGate.promise;
      return reply(
        args,
        makeGatewayProjection({
          revision: `inst-r4-4:${rev}`,
          pdurRoutes: [{ path: '/Ecuc/PduR/Gw_Ready_1' }, { path: '/Ecuc/PduR/Gw_Ready_2' }],
        }),
      );
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: `inst-r4-4:${rev}`, bound: rev > 1 }));
    }
    if (command === 'inspect_integration') {
      return reply(args, makeInspection());
    }
    if (command === 'prepare_configuration_change') {
      return reply(args, { changeRevision: `chg-${rev}`, files: [] });
    }
    if (command === 'apply_configuration_change') {
      // Backend commits rev 2 immediately while holding the write reply so busy stays active!
      rev = 2;
      const writeOutcome = reply(args, {
        projection: makeDbcLikeProjection({
          fingerprint: 'inst-r4-4:2',
          canId: '512',
          dirty: true,
        }),
        createdIds: [],
        selectionId: 'canif-rx-1',
      });
      return writeReplyGate.promise.then(() => writeOutcome);
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r4-4.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r4-4:1'));

  // Start write (busy becomes truthy, backend commits rev 2, write reply held)
  act(() => {
    result.current.stageChange({
      op: 'set-value',
      changeId: 'f-rx-canid',
      field: { kind: 'existing', fieldId: 'f-rx-canid' },
      expected: { state: 'explicit', value: { kind: 'integer', lexeme: '256' } },
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '512' } },
    });
  });
  let writePromise;
  act(() => {
    writePromise = result.current.applyField('f-rx-canid');
  });
  await waitFor(() => {
    expect(rev).toBe(2);
    expect(result.current.busy).not.toBeNull();
  });

  // Old read fails with stale_delivery -> capabilities lookup advances capabilities.fingerprint to R+1
  // BEFORE write reply arrives!
  await act(async () => {
    oldGwGate.reject(message('backend.workbench.stale_delivery'));
    await Promise.resolve();
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.capabilities?.fingerprint).toBe('inst-r4-4:2'));
  expect(result.current.projection?.inputFingerprint).toBe('inst-r4-4:1');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.busy).not.toBeNull();

  // BEFORE releasing write reply: render CommunicationView (channel + GW) and SchedulingView ->
  // MUST show loading, ZERO error banners, and + Add button disabled!
  const commView = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(commView.queryByTestId('comm-projection-error-banner')).toBeNull();
  fireEvent.click(commView.getByTestId('comm-channel-tab-GW'));
  expect(commView.queryByTestId('gw-load-error-banner')).toBeNull();
  expect(commView.getByTestId('gw-loading-banner')).toBeTruthy();
  expect(commView.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);
  commView.unmount();

  const schedView = render(React.createElement(SchedulingView, { controller: result.current }));
  expect(schedView.queryByTestId('sched-assembly-error-banner')).toBeNull();
  schedView.unmount();

  // Real projectionStatus === 'error' retains highest priority even while busy is non-null
  const realErrorComm = render(
    React.createElement(CommunicationView, {
      controller: {
        ...result.current,
        projectionStatus: 'error',
        projectionError: 'Real main projection read failure',
      },
    }),
  );
  expect(realErrorComm.getByTestId('comm-projection-error-banner')).toBeTruthy();
  realErrorComm.unmount();

  // Release write reply -> cleanly transitions to ready on R+1!
  await act(async () => {
    writeReplyGate.resolve();
    await writePromise;
  });
  await waitFor(() => {
    expect(result.current.projectionStatus).toBe('ready');
    expect(result.current.projection?.inputFingerprint).toBe('inst-r4-4:2');
    expect(result.current.gatewayProjectionStatus).toBe('ready');
    expect(result.current.gatewayProjection?.revision).toBe('inst-r4-4:2');
    expect(result.current.busy).toBeNull();
  });
});
