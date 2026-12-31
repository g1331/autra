import { mockProjection } from './workbench-state.mjs';

export function installRefreshQueueWindowShims() {
  window.matchMedia ??= () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });

  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
}

export const EXTRACT_SCALING_ARXML = `<?xml version="1.0" encoding="UTF-8"?>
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

export const SERVER_TRANSFORM_BIND_REQ = {
  bind: {
    instance: '/Pipeline/TopComposition/ServerLeft',
    event: '/Types/ServerSwc/InternalBehavior/Ev_ServerTransform',
    task: '/Ecuc/Os/Task_ServerTransform',
    osEvent: '/Ecuc/Os/Ev_ServerTransform',
  },
};

export const CAN_ID_EDIT_CHANGE = {
  op: 'set-value',
  changeId: 'f-rx-canid',
  field: { kind: 'existing', fieldId: 'f-rx-canid' },
  expected: { state: 'explicit', value: { kind: 'integer', lexeme: '256' } },
  value: { state: 'explicit', value: { kind: 'integer', lexeme: '512' } },
};

export function makeEcucObject(
  objectId,
  path,
  shortName,
  definitionId,
  { sourceId = 'src-ecuc', parentId = null, kind = 'ECUC-CONTAINER-VALUE' } = {},
) {
  return {
    objectId,
    parentId,
    sourceId,
    path,
    shortName,
    kind,
    definitionId,
    writable: true,
    reason: null,
  };
}

export function makeClusterNodes(clusterName, idSuffix, sourceId = 's1') {
  return [
    makeEcucObject(`cluster-${idSuffix}`, `/Extract/${clusterName}`, clusterName, null, {
      sourceId,
      kind: 'CAN-CLUSTER',
    }),
    makeEcucObject(`phys-${idSuffix}`, `/Extract/${clusterName}/Channel`, 'Channel', null, {
      sourceId,
      parentId: `cluster-${idSuffix}`,
      kind: 'CAN-PHYSICAL-CHANNEL',
    }),
  ];
}

export function makeIntField(fieldId, objectId, definitionId, lexeme, extra = {}) {
  return {
    fieldId,
    objectId,
    definitionId,
    kind: 'integer',
    writable: true,
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    current: { state: 'explicit', value: { kind: 'integer', lexeme } },
    defaultValue: null,
    enumeration: [],
    minimum: null,
    maximum: null,
    reference: null,
    ...extra,
  };
}

export function makeEnumField(fieldId, objectId, definitionId, lexeme, enumeration) {
  return {
    fieldId,
    objectId,
    definitionId,
    kind: 'enumeration',
    writable: true,
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    current: { state: 'explicit', value: { kind: 'enumeration', lexeme } },
    defaultValue: null,
    enumeration,
    minimum: null,
    maximum: null,
    reference: null,
  };
}

export function makeRefField(
  fieldId,
  objectId,
  definitionId,
  rawPath,
  targetId = null,
  { dest = 'ECUC-CONTAINER-VALUE', lowerMultiplicity = 1, upperMultiplicity = 1 } = {},
) {
  return {
    fieldId,
    objectId,
    definitionId,
    kind: 'reference',
    writable: true,
    lowerMultiplicity,
    upperMultiplicity,
    current: { state: 'absent' },
    defaultValue: null,
    enumeration: [],
    minimum: null,
    maximum: null,
    reference: {
      state: 'explicit',
      rawPath,
      dest,
      target: targetId ? { kind: 'existing', objectId: targetId } : null,
    },
  };
}

export function makeDbcLikeProjection({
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
      ...makeClusterNodes(clusterName, '1', 'src-extract'),
      makeEcucObject(
        'can-ctrl-0',
        '/Ecuc/Can/CanConfigSet/Controller',
        'Controller',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      ),
      makeEcucObject(
        'canif-ctrl-0',
        '/Ecuc/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg_0',
        'CanIfCtrlCfg_0',
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
      ),
      makeEcucObject(
        'canif-hrh-0',
        '/Ecuc/CanIf/CanIfInitCfg/CanIfInitHohCfg/Receive',
        'Receive',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
      ),
      makeEcucObject(
        'ecuc-pdu-rx',
        '/Ecuc/EcuC/EcucConfigSet/EcucPduCollection/ActuatorCmdPdu',
        'ActuatorCmdPdu',
        '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      ),
      makeEcucObject(
        'canif-rx-1',
        '/Ecuc/CanIf/CanIfInitCfg/ActuatorCmdRx',
        'ActuatorCmdRx',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      ),
      makeEcucObject(
        'com-ipdu-rx',
        '/Ecuc/Com/ComConfig/ActuatorCmd',
        'ActuatorCmd',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      ),
      makeEcucObject(
        'com-sig-torque',
        '/Ecuc/Com/ComConfig/TorqueTarget',
        'TorqueTarget',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      ),
      // 4 local PduRRoutingPath entries that previously flashed as "4 条路由" during refresh
      ...[1, 2, 3, 4].map((idx) =>
        makeEcucObject(
          `pdur-path-${idx}`,
          `/Ecuc/PduR/PduRRoutingTables/PduRRoutingTable/Route_${idx}`,
          `Route_${idx}`,
          '/AUTOSAR/EcucDefs/PduR/PduRRoutingTables/PduRRoutingTable/PduRRoutingPath',
        ),
      ),
    ],
    fields: [
      makeIntField(
        'f-can-ctrl-id',
        'can-ctrl-0',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId',
        '0',
      ),
      makeIntField(
        'f-can-baud',
        'can-ctrl-0',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
        '500',
      ),
      makeRefField(
        'f-canif-ctrl-ref',
        'canif-ctrl-0',
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        '/Ecuc/Can/CanConfigSet/Controller',
        'can-ctrl-0',
      ),
      makeRefField(
        'f-canif-hrh-ctrl-ref',
        'canif-hrh-0',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
        '/Ecuc/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg_0',
        'canif-ctrl-0',
      ),
      makeRefField(
        'f-ecuc-pdu-trig',
        'ecuc-pdu-rx',
        '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
        `/Extract/${clusterName}/Channel/Ft_ActuatorCmd`,
        null,
        { dest: 'CAN-FRAME-TRIGGERING', lowerMultiplicity: 0 },
      ),
      makeRefField(
        'f-rx-hrh-ref',
        'canif-rx-1',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        '/Ecuc/CanIf/CanIfInitCfg/CanIfInitHohCfg/Receive',
        'canif-hrh-0',
      ),
      makeRefField(
        'f-rx-pdu-ref',
        'canif-rx-1',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        '/Ecuc/EcuC/EcucConfigSet/EcucPduCollection/ActuatorCmdPdu',
        'ecuc-pdu-rx',
      ),
      makeIntField(
        'f-rx-canid',
        'canif-rx-1',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
        canId,
        { minimum: 0, maximum: 536870911 },
      ),
      makeIntField(
        'f-rx-dlc',
        'canif-rx-1',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
        '8',
        { minimum: 1, maximum: 64 },
      ),
      makeRefField(
        'f-com-pdu-ref',
        'com-ipdu-rx',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
        '/Ecuc/EcuC/EcucConfigSet/EcucPduCollection/ActuatorCmdPdu',
        'ecuc-pdu-rx',
      ),
      makeRefField(
        'f-com-pdu-sig-ref',
        'com-ipdu-rx',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
        '/Ecuc/Com/ComConfig/TorqueTarget',
        'com-sig-torque',
        { lowerMultiplicity: 0, upperMultiplicity: null },
      ),
      makeIntField(
        'f-sig-start',
        'com-sig-torque',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
        '0',
        { minimum: 0, maximum: 63 },
      ),
      makeIntField(
        'f-sig-len',
        'com-sig-torque',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
        '16',
        { minimum: 1, maximum: 64 },
      ),
      makeEnumField(
        'f-sig-type',
        'com-sig-torque',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
        'UINT16',
        ['UINT8', 'UINT16', 'UINT32'],
      ),
    ],
  });
}

export function makeAssemblyProjection({ revision = 'inst-1:1', bound = false } = {}) {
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

export function makeGatewayProjection({
  revision = 'inst-1:1',
  pdurRoutes = [],
  otherRoutes = [],
} = {}) {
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

export function makeDualChannelGatewayProjection({ revision = 'inst-p14a:1' } = {}) {
  return {
    revision,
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
}

export function makeInspection({ canId = 256, clusterName = 'rivian_primary_actuator' } = {}) {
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

export function makeAuthChannelsInspection(channels) {
  return {
    diagnostics: [],
    description: {
      signals: [],
      communicationRuntime: { channels },
      schedule: { entities: [] },
    },
  };
}

export function makeStandardDbcChannelList() {
  return [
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
  ];
}

export function makeProjectPaths(projectRoot) {
  return {
    projectRoot,
    ecuOutputDirectory: `${projectRoot}/generated`,
    buildDirectory: `${projectRoot}/build`,
    dbcExportDirectory: `${projectRoot}/dbc`,
    externalSdkDirectory: '',
    defaultEcuOutputDirectory: `${projectRoot}/generated`,
    defaultBuildDirectory: `${projectRoot}/build`,
    defaultDbcExportDirectory: `${projectRoot}/dbc`,
    defaultExternalSdkDirectory: '',
    hasLocalOverride: false,
  };
}

export function makeCanIfCtrlChain(
  index,
  ctrlObjectId,
  ctrlShortName,
  { sourceId = 's1', lowerMultiplicity = 1 } = {},
) {
  const ctrlId = `canif-ctrl-${index}`;
  const hrhId = `canif-hrh-${index}`;
  const ctrlPath = `/Ecuc/CanIf/Ctrl${index}`;
  const hrhPath = `/Ecuc/CanIf/Hrh${index}`;
  return {
    hrhId,
    hrhPath,
    objects: [
      makeEcucObject(
        ctrlId,
        ctrlPath,
        `Ctrl${index}`,
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
        { sourceId },
      ),
      makeEcucObject(
        hrhId,
        hrhPath,
        `Hrh${index}`,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
        { sourceId },
      ),
    ],
    fields: [
      makeRefField(
        `f-c${index}-ref`,
        ctrlId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        `/Ecuc/Can/CanConfigSet/${ctrlShortName}`,
        ctrlObjectId,
        { lowerMultiplicity },
      ),
      makeRefField(
        `f-h${index}-ref`,
        hrhId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
        ctrlPath,
        ctrlId,
        { lowerMultiplicity },
      ),
    ],
  };
}

export function makeRxPduBinding({
  rxId,
  rxName,
  pduId,
  pduName,
  hrhId,
  hrhPath,
  fieldPrefix,
  includePduObject = true,
  sourceId = 's1',
  lowerMultiplicity = 1,
}) {
  const pduPath = `/Ecuc/EcuC/${pduName}`;
  return {
    pduPath,
    objects: [
      ...(includePduObject
        ? [
            makeEcucObject(
              pduId,
              pduPath,
              pduName,
              '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
              { sourceId },
            ),
          ]
        : []),
      makeEcucObject(
        rxId,
        `/Ecuc/CanIf/${rxName}`,
        rxName,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
        { sourceId },
      ),
    ],
    fields: [
      makeRefField(
        `f-${fieldPrefix}-hrh`,
        rxId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        hrhPath,
        hrhId,
        { lowerMultiplicity },
      ),
      makeRefField(
        `f-${fieldPrefix}-pdu`,
        rxId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        pduPath,
        pduId,
        { lowerMultiplicity },
      ),
    ],
  };
}
