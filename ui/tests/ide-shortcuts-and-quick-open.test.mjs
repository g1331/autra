// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import {
  buildQuickOpenItems,
  filterCommands,
  filterQuickOpenItems,
  fuzzyScore,
  fuzzyTokenScore,
} from '../src/app/quickOpen';
import {
  clampToolsHeight,
  clampTreeWidth,
  clearPersistedToolsHeight,
  clearPersistedTreeWidth,
  DEFAULT_TREE_PROJECT_KEY,
  readPersistedToolsHeight,
  readPersistedTreePreferences,
  readPersistedTreeWidth,
  setProjectGroupTreePreference,
  TOOLS_HEIGHT_MIN,
  TOOLS_HEIGHT_STORAGE_KEY,
  TREE_PREFERENCES_STORAGE_KEY,
  TREE_WIDTH_MIN,
  TREE_WIDTH_STORAGE_KEY,
  writePersistedToolsHeight,
  writePersistedTreePreferences,
  writePersistedTreeWidth,
} from '../src/app/layoutPersistence';
import { initialShellState } from '../src/app/shellState';
import { useWorkbench } from '../src/app/useWorkbench';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { PanelResizeHandle } from '../src/shared/ui/PanelResizeHandle';
import { message, previewLanguage, translate } from '../src/i18n';
import { initialState, mockCapabilities } from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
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

beforeEach(() => {
  localStorage.clear();
  previewLanguage('en');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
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

function makeRichProjectFixture() {
  const refField = (fieldId, objectId, defId, rawPath, targetId) =>
    makeField(fieldId, objectId, defId, 'reference', '', {
      current: { state: 'absent' },
      reference: {
        state: 'explicit',
        rawPath,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: targetId },
      },
    });

  const objects = [
    {
      objectId: 'pkg-root',
      parentId: null,
      sourceId: 'src-ecuc',
      path: '/Configuration',
      shortName: 'Configuration',
      kind: 'AR-PACKAGE',
      definitionId: null,
      writable: false,
      reason: null,
    },
    {
      objectId: 'mod-bswm',
      parentId: 'pkg-root',
      sourceId: 'src-ecuc',
      path: '/Configuration/BswM',
      shortName: 'BswM',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/BswM',
      writable: true,
      reason: null,
    },
    {
      objectId: 'bswm-cfg',
      parentId: 'mod-bswm',
      sourceId: 'src-ecuc',
      path: '/Configuration/BswM/BswMConfig',
      shortName: 'BswMConfig',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/BswM/BswMConfig',
      writable: true,
      reason: null,
    },
    {
      objectId: 'bswm-arb',
      parentId: 'bswm-cfg',
      sourceId: 'src-ecuc',
      path: '/Configuration/BswM/BswMConfig/BswMArbitration',
      shortName: 'BswMArbitration',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration',
      writable: true,
      reason: null,
    },
    {
      objectId: 'bswm-rule',
      parentId: 'bswm-arb',
      sourceId: 'src-ecuc',
      path: '/Configuration/BswM/BswMConfig/BswMArbitration/StartupRule',
      shortName: 'StartupRule',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMRule',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-ecuc',
      parentId: 'pkg-root',
      sourceId: 'src-ecuc',
      path: '/Configuration/EcuC',
      shortName: 'EcuC',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/EcuC',
      writable: true,
      reason: null,
    },
    {
      objectId: 'gpdu-pt',
      parentId: 'mod-ecuc',
      sourceId: 'src-ecuc',
      path: '/Configuration/EcuC/PowertrainRxPdu',
      shortName: 'PowertrainRxPdu',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-canif',
      parentId: 'pkg-root',
      sourceId: 'src-ecuc',
      path: '/Configuration/CanIf',
      shortName: 'CanIf',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/CanIf',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-rx',
      parentId: 'mod-canif',
      sourceId: 'src-ecuc',
      path: '/Configuration/CanIf/PowertrainRx',
      shortName: 'PowertrainRx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-com',
      parentId: 'pkg-root',
      sourceId: 'src-ecuc',
      path: '/Configuration/Com',
      shortName: 'Com',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Com',
      writable: true,
      reason: null,
    },
    {
      objectId: 'com-pdu',
      parentId: 'mod-com',
      sourceId: 'src-ecuc',
      path: '/Configuration/Com/PowertrainRx',
      shortName: 'PowertrainRx',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      writable: true,
      reason: null,
    },
    {
      objectId: 'sig-speed',
      parentId: 'mod-com',
      sourceId: 'src-ecuc',
      path: '/Configuration/Com/VehicleSpeed',
      shortName: 'VehicleSpeed',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ctrl-0',
      parentId: 'pkg-root',
      sourceId: 'src-ecuc',
      path: '/Configuration/Can/Controller0',
      shortName: 'Controller0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-dcm',
      parentId: 'pkg-root',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dcm',
      shortName: 'Dcm',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Dcm',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dcm-data-vin',
      parentId: 'mod-dcm',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dcm/DcmDspData_Vin',
      shortName: 'DcmDspData_Vin',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dcm-did-vin',
      parentId: 'mod-dcm',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dcm/VinDid',
      shortName: 'VinDid',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dcm-did-vin-sig',
      parentId: 'dcm-did-vin',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dcm/VinDid/VinSignal',
      shortName: 'VinSignal',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dcm-sec-l1',
      parentId: 'mod-dcm',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dcm/DcmDspSecurityRow_Extended',
      shortName: 'DcmDspSecurityRow_Extended',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dcm-rtn-selftest',
      parentId: 'mod-dcm',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dcm/DcmDspRoutine_SelfTest',
      shortName: 'DcmDspRoutine_SelfTest',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dcm-rtn-selftest-start',
      parentId: 'dcm-rtn-selftest',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dcm/DcmDspRoutine_SelfTest/Start',
      shortName: 'Start',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspStartRoutine',
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-dem',
      parentId: 'pkg-root',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dem',
      shortName: 'Dem',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Dem',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dem-dtc-busoff',
      parentId: 'mod-dem',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dem/DemDTC_CanBusOff',
      shortName: 'DemDTC_CanBusOff',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
      writable: true,
      reason: null,
    },
    {
      objectId: 'dem-ev-busoff',
      parentId: 'mod-dem',
      sourceId: 'src-ecuc',
      path: '/Configuration/Dem/DemEvent_CanBusOff',
      shortName: 'DemEvent_CanBusOff',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
      writable: true,
      reason: null,
    },
  ];

  const fields = [
    makeField(
      'f-id',
      'canif-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
      'integer',
      '256',
    ),
    makeField(
      'f-type',
      'canif-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType',
      'enumeration',
      'STANDARD_FD_CAN',
    ),
    makeField(
      'f-dlc',
      'canif-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
      'integer',
      '16',
    ),
    refField(
      'f-ref',
      'canif-rx',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
      '/Configuration/EcuC/PowertrainRxPdu',
      'gpdu-pt',
    ),
    refField(
      'f-com-pdu',
      'com-pdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
      '/Configuration/EcuC/PowertrainRxPdu',
      'gpdu-pt',
    ),
    makeField(
      'f-did-vin-id',
      'dcm-did-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidIdentifier',
      'integer',
      '61840',
    ),
    makeField(
      'f-data-vin-size',
      'dcm-data-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataSize',
      'integer',
      '136',
    ),
    refField(
      'f-did-vin-sig-ref',
      'dcm-did-vin-sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal/DcmDspDidDataRef',
      '/Configuration/Dcm/DcmDspData_Vin',
      'dcm-data-vin',
    ),
    makeField(
      'f-sec-l1-lvl',
      'dcm-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecurityLevel',
      'integer',
      '1',
    ),
    makeField(
      'f-sec-l1-seed',
      'dcm-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecuritySeedSize',
      'integer',
      '4',
    ),
    makeField(
      'f-sec-l1-key',
      'dcm-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecurityKeySize',
      'integer',
      '4',
    ),
    makeField(
      'f-rtn-id',
      'dcm-rtn-selftest',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspRoutineIdentifier',
      'integer',
      '515',
    ),
    makeField(
      'f-dem-dtc-val',
      'dem-dtc-busoff',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC/DemDtcValue',
      'integer',
      '12612488',
    ),
    makeField(
      'f-dem-ev-id',
      'dem-ev-busoff',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemEventId',
      'integer',
      '1',
    ),
    refField(
      'f-dem-ev-dtc',
      'dem-ev-busoff',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDTCRef',
      '/Configuration/Dem/DemDTC_CanBusOff',
      'dem-dtc-busoff',
    ),
    refField(
      'f-com-sig',
      'com-pdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      '/Configuration/Com/VehicleSpeed',
      'sig-speed',
    ),
    makeField(
      'f-s-pos',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      'integer',
      '0',
    ),
    makeField(
      'f-s-len',
      'sig-speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
      'integer',
      '16',
    ),
  ];

  const projection = {
    workspaceEpoch: 'ep-quick',
    inputFingerprint: 'fp-quick',
    definitionFingerprint: 'def-quick',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/tmp/QuickEcu/workbench-project.json',
    dirty: true,
    sources: [
      {
        sourceId: 'src-ecuc',
        path: '/tmp/QuickEcu/config/EcucValues.arxml',
        readonly: false,
        sha256: 'sha-1',
      },
      {
        sourceId: 'src-extract',
        path: '/tmp/QuickEcu/extract/SystemExtract.arxml',
        readonly: true,
        sha256: 'sha-2',
      },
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
  };

  const inspection = {
    profile: 'singlecore-ecu-v1',
    diagnostics: [],
    description: {
      sources: [],
      objects: [],
      communicationRuntime: {
        pduCollection: '/Configuration/EcuC',
        pduIdType: 'UINT16',
        pduLengthType: 'UINT16',
        can: null,
        channels: [
          {
            physicalChannel: '/Extract/PowertrainFD/Channel',
            network: '/Extract/PowertrainFD',
            connector: 'Conn0',
            canIfController: 'Controller0',
            controller: '/Configuration/Can/Controller0',
            controllerId: 0,
            canIfControllerId: 0,
            receiveHardware: 'Rx0',
            receiveIdType: 'STANDARD_FD_CAN',
            receiveHandle: 0,
            transmitHardware: 'Tx0',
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
            dataBitrate: 2_000_000,
            brs: true,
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
        system: '/Extract',
        composition: '/Comp',
        ecu: '/Ecu',
        components: [],
        connections: [],
        networkEndpoints: [
          {
            endpoint: { instance: '/Comp/App', port: 'VehicleSpeed', member: 'Value' },
            network: '/Extract/PowertrainFD',
            channel: '/Extract/PowertrainFD/Channel',
            transport: { canIfPdu: '/Configuration/CanIf/PowertrainRx' },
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
          port: '/Application/Ecu/VehicleSpeed',
          systemSignal: '/Extract/VehicleSpeedSys',
          signal: '/Extract/VehicleSpeedSig',
          signalMapping: '',
          systemPdu: '',
          globalPdu: '/Configuration/EcuC/PowertrainRxPdu',
          comSignal: '/Configuration/Com/VehicleSpeed',
          comPdu: '/Configuration/Com/PowertrainRx',
          frame: '/Extract/PowertrainRxFrame',
          trigger: '',
          canIfPdu: '/Configuration/CanIf/PowertrainRx',
          canId: 0x100,
          extended: false,
          acceptsFd: false,
          fd: true,
          canIfHandle: 0,
          receive: true,
          dlc: 16,
          startBit: 0,
          bitLength: 16,
          bigEndian: false,
          nativeType: 'uint16',
          initialValue: 0,
          pduLength: 16,
          frameMapping: '',
          frameStartBit: 0,
          frameBigEndian: false,
          frameOffset: 0,
          unusedByte: 0,
          deadlineMs: 100,
          transmitPeriodMs: null,
        },
      ],
      routes: [],
      schedule: {
        task: '/Os/Task',
        taskPriority: 1,
        counter: '/Os/Counter',
        counterMaximum: 65535,
        counterTicksPerBase: 1,
        counterMinimumCycle: 1,
        counterTickMs: 1,
        entities: [],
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

  return { projection, inspection };
}

function setupMockAppBackend({
  integrationCandidate = true,
  dirtyInitial = true,
  linProjection = null,
} = {}) {
  const { projection, inspection } = makeRichProjectFixture();
  let opened = false;
  let dirty = dirtyInitial;

  const caps = () =>
    mockCapabilities({
      fingerprint: dirty ? 'fp-dirty' : 'fp-clean',
      hasWorkspace: opened,
      language: 'en',
      recentProjects: [
        {
          kind: 'manifest',
          name: 'QuickEcu',
          path: '/tmp/QuickEcu/workbench-project.json',
          paths: [],
        },
      ],
    });

  const reply = (value, inputFingerprint) => ({
    value,
    capabilities: caps(),
    inputFingerprint: inputFingerprint ?? caps().fingerprint,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    const reqFp = args.fingerprint;
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_member_project' || command === 'open_project') {
      opened = true;
      return reply(
        {
          name: 'QuickEcu',
          dirty,
          integrationCandidate,
          applicationInitialized: true,
          files: [{ path: '/tmp/QuickEcu/config/EcucValues.arxml' }],
          issues: [],
        },
        reqFp,
      );
    }
    if (command === 'project_projection') {
      return reply({ ...projection, dirty, inputFingerprint: caps().fingerprint }, reqFp);
    }
    if (command === 'inspect_integration') return reply(inspection, reqFp);
    if (command === 'lin_communication_projection') return reply(linProjection, reqFp);
    if (command === 'testbench_status') {
      return reply(
        {
          state: 'stopped',
          freshness: 'not_built',
          epochMs: 0,
          activeSession: 1,
          canTraces: [],
          udsTraces: [],
        },
        reqFp,
      );
    }
    if (command === 'read_project_source') {
      return reply('<AUTOSAR><!-- EcucValues --></AUTOSAR>', reqFp);
    }
    if (command === 'preview_save_project' || command === 'preview_integration_save') {
      return reply(
        {
          revision: 'rev-direct-1',
          files: [
            {
              path: '/tmp/QuickEcu/config/EcucValues.arxml',
              changed: dirty,
              before: '<VALUE>1</VALUE>',
              after: '<VALUE>2</VALUE>',
            },
          ],
        },
        reqFp,
      );
    }
    if (command === 'save_project' || command === 'save_integration') {
      dirty = false;
      return reply(
        {
          workspace: {
            name: 'QuickEcu',
            dirty: false,
            integrationCandidate,
            applicationInitialized: true,
            files: [{ path: '/tmp/QuickEcu/config/EcucValues.arxml' }],
            issues: [],
          },
          error: null,
        },
        reqFp,
      );
    }
    return reply(null, reqFp);
  });

  return {
    getDirty: () => dirty,
    setDirty: (next) => {
      dirty = next;
    },
  };
}

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/views/CommunicationView'),
    import('../src/features/views/DiagnosticsView'),
    import('../src/features/editing/ContainerView'),
    import('../src/features/settings/SettingsPage'),
    import('../src/app/CommandPalette'),
    import('../src/app/PreviewDialogs'),
  ]);
});

async function openMockApp(options) {
  localStorage.setItem('autra.language', 'en');
  previewLanguage('en');
  const backend = setupMockAppBackend(options);
  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByText('QuickEcu')).toBeTruthy());
  await act(async () => {
    fireEvent.click(view.getByText('QuickEcu').closest('button'));
  });
  await waitFor(() => expect(view.getByTestId('breadcrumb-bar')).toBeTruthy());
  await waitFor(() =>
    expect(view.container.querySelector('.project-tree [role="treeitem"]')).toBeTruthy(),
  );
  return { view, backend };
}

test('quickOpen fuzzy engine indexes ECUC objects, CAN frames/signals, and source files while skipping AR-PACKAGE', () => {
  const { projection, inspection } = makeRichProjectFixture();
  const items = buildQuickOpenItems(projection, inspection, [], null);

  // AR-PACKAGE is omitted; CAN frame/signal, ECUC objects, and sources are indexed.
  expect(items.some((item) => item.kind === 'object' && item.objectId === 'pkg-root')).toBe(false);
  expect(items.some((item) => item.kind === 'can-frame' && item.title === 'PowertrainRx')).toBe(
    true,
  );
  expect(items.some((item) => item.kind === 'can-signal' && item.title === 'VehicleSpeed')).toBe(
    true,
  );
  expect(items.some((item) => item.kind === 'object' && item.objectId === 'bswm-rule')).toBe(true);
  expect(items.some((item) => item.kind === 'source' && item.title === 'EcucValues.arxml')).toBe(
    true,
  );

  // Fuzzy subsequence match ("vspd" -> VehicleSpeed) and CAN ID hex/decimal match ("0x100" / "256")
  expect(fuzzyTokenScore('vspd', 'VehicleSpeed')).toBeGreaterThan(0);
  expect(
    fuzzyScore('Powertrain 0x100', 'VehicleSpeed', 'VehicleSpeed PowertrainFD 0x100'),
  ).toBeGreaterThan(0);

  const byCanId = filterQuickOpenItems(items, '0x100');
  expect(byCanId.can.map((item) => item.kind)).toEqual(
    expect.arrayContaining(['can-frame', 'can-signal']),
  );

  const byChannelAndSignal = filterQuickOpenItems(items, 'PowertrainFD vspd');
  expect(byChannelAndSignal.can[0]).toMatchObject({
    kind: 'can-signal',
    title: 'VehicleSpeed',
    channelId: 'Controller0',
    frameId: 'canif-rx',
    signalId: 'sig-speed',
  });

  const byModuleAndPath = filterQuickOpenItems(items, 'BswM StartupRule');
  expect(byModuleAndPath.objects[0]).toMatchObject({
    kind: 'object',
    objectId: 'bswm-rule',
    title: 'StartupRule',
  });

  const bySource = filterQuickOpenItems(items, 'SystemExtract');
  expect(bySource.sources[0]).toMatchObject({
    kind: 'source',
    sourceId: 'src-extract',
    title: 'SystemExtract.arxml',
  });

  // Diagnostic entities (DIDs, Dem DTCs, 0x31 Routines, 0x27 Security Levels) are indexed.
  expect(filterQuickOpenItems(items, '0xF190').diagnostics[0]).toMatchObject({
    kind: 'diag-did',
    didId: 'dcm-did-vin',
    title: 'VinDid',
    badge: '0xF190',
  });
  expect(filterQuickOpenItems(items, 'f190').diagnostics[0]).toMatchObject({
    kind: 'diag-did',
    didId: 'dcm-did-vin',
  });
  expect(filterQuickOpenItems(items, 'DcmDspData_Vin').diagnostics[0]).toMatchObject({
    kind: 'diag-did',
    didId: 'dcm-did-vin',
  });
  expect(filterQuickOpenItems(items, 'c07388').diagnostics[0]).toMatchObject({
    kind: 'diag-dtc',
    eventId: 'dem-ev-busoff',
    title: 'DemEvent_CanBusOff',
    badge: '0xC07388',
  });
  expect(filterQuickOpenItems(items, '0203').diagnostics[0]).toMatchObject({
    kind: 'diag-routine',
    routineId: 'dcm-rtn-selftest',
    title: 'DcmDspRoutine_SelfTest',
    badge: '0x0203',
  });
  expect(filterQuickOpenItems(items, 'SecurityRow_Extended').diagnostics[0]).toMatchObject({
    kind: 'diag-security',
    securityRowId: 'dcm-sec-l1',
    badge: 'L1',
  });

  // Command filtering matches labels and shortcuts cleanly
  const filteredCmds = filterCommands(
    [
      { id: 'save', label: 'Save', shortcut: 'Ctrl+S', reason: '', run: () => {} },
      { id: 'settings', label: 'Settings…', shortcut: 'Ctrl+,', reason: '', run: () => {} },
    ],
    'sav',
    (value) => String(value),
  );
  expect(filteredCmds.map((c) => c.id)).toEqual(['save']);
});

test('quickOpen indexes LIN frames across channels and matches by name, hex/dec Frame ID, hex/dec PID, direction, publisherNode, and channel', () => {
  const { projection, inspection } = makeRichProjectFixture();
  const bodyPath = '/LinBody/LinIf/LinIfGlobalConfig/BodyBus';
  const seatPath = '/LinSeat/LinIf/LinIfGlobalConfig/SeatBus';
  const linProjection = {
    workspaceRevision: 3,
    channels: [
      {
        channelKey: `lin:0:${bodyPath}`,
        shortName: 'BodyBus',
        linIfChannelPath: bodyPath,
        linChannelPath: '/LinBody/Lin/LinGlobalConfig/BodyBus',
        linTrcvChannelPath: null,
        commChannelPath: '/ComM/ComMConfigSet/BodyBus',
        linSmChannelPath: '/LinBody/LinSM/LinSMConfigSet/BodyBus',
        linChannelId: 0,
        commChannelId: 1,
        baudrate: 19200,
        mainFunctionPeriodMs: 10,
        role: 'MASTER',
        wakeupSupport: true,
        editable: true,
        readonlyReason: null,
        issues: [],
        frames: [
          {
            path: `${bodyPath}/MirrorControlFrame`,
            shortName: 'MirrorControlFrame',
            frameId: 0x12,
            pid: 0x52,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'TX',
            length: 2,
            checksumModel: 'ENHANCED',
            pduRef: '/EcuC/EcucPduCollection/Pdu_MirrorControlFrame',
            pduResolved: true,
            txPduId: 1,
            publisherNode: 'BodyMaster',
            referencingSlots: [],
          },
          {
            path: `${bodyPath}/WindowStatusFrame`,
            shortName: 'WindowStatusFrame',
            frameId: 0x11,
            pid: 0x11,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'RX',
            length: 4,
            checksumModel: 'ENHANCED',
            pduRef: '/EcuC/EcucPduCollection/Pdu_WindowStatusFrame',
            pduResolved: true,
            txPduId: null,
            publisherNode: 'DoorSlaveFL',
            referencingSlots: [],
          },
        ],
        schedules: [
          {
            path: `${bodyPath}/NormalTable`,
            shortName: 'NormalTable',
            handle: 1,
            isNullSchedule: false,
            runMode: 'RUN_CONTINUOUS',
            resumePosition: 'START_FROM_BEGINNING',
            editable: true,
            readonlyReason: null,
            configuredDurationMs: 20,
            quantizedDurationMs: 20,
            entries: [],
          },
        ],
      },
      {
        channelKey: `lin:1:${seatPath}`,
        shortName: 'SeatBus',
        linIfChannelPath: seatPath,
        linChannelPath: null,
        linTrcvChannelPath: null,
        commChannelPath: null,
        linSmChannelPath: null,
        linChannelId: 1,
        commChannelId: 2,
        baudrate: 9600,
        mainFunctionPeriodMs: 10,
        role: 'SLAVE',
        wakeupSupport: false,
        editable: false,
        readonlyReason: null,
        issues: [],
        frames: [
          {
            path: `${seatPath}/IdOnlyFrame`,
            shortName: 'IdOnlyFrame',
            frameId: 0x05,
            pid: null,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'RX',
            length: null,
            checksumModel: 'CLASSIC',
            pduRef: null,
            pduResolved: false,
            txPduId: null,
            publisherNode: null,
            referencingSlots: [],
          },
          {
            path: `${seatPath}/PidOnlyFrame`,
            shortName: 'PidOnlyFrame',
            frameId: null,
            pid: 0xc4,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'TX',
            length: 8,
            checksumModel: 'ENHANCED',
            pduRef: null,
            pduResolved: false,
            txPduId: null,
            publisherNode: null,
            referencingSlots: [],
          },
          {
            path: `${seatPath}/BareLinFrame`,
            shortName: 'BareLinFrame',
            frameId: null,
            pid: null,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: '',
            length: null,
            checksumModel: 'CLASSIC',
            pduRef: null,
            pduResolved: false,
            txPduId: null,
            publisherNode: null,
            referencingSlots: [],
          },
        ],
        schedules: [],
      },
    ],
  };

  const items = buildQuickOpenItems(projection, inspection, [], null, linProjection, 'ready');
  const linFrames = items.filter((item) => item.kind === 'lin-frame');
  expect(linFrames).toHaveLength(5);

  // Badge & subtitle formatting across combinations of frameId, pid, length, and publisherNode
  const mirror = linFrames.find((f) => f.title === 'MirrorControlFrame');
  expect(mirror).toMatchObject({
    kind: 'lin-frame',
    linChannelPath: bodyPath,
    linFramePath: `${bodyPath}/MirrorControlFrame`,
    channelName: 'BodyBus',
    subtitle: 'BodyBus · TX · 2B · BodyMaster',
    badge: '0x12 · PID 0x52',
    direction: 'TX',
  });
  expect(linFrames.find((f) => f.title === 'IdOnlyFrame')?.badge).toBe('0x05');
  expect(linFrames.find((f) => f.title === 'PidOnlyFrame')?.badge).toBe('PID 0xC4');
  expect(linFrames.find((f) => f.title === 'BareLinFrame')?.badge).toBe('LIN');

  // Empty query includes channels, schedules, and frames under GroupedQuickOpenResults.lin
  const emptyGrouped = filterQuickOpenItems(items, '');
  expect(emptyGrouped.lin.map((i) => i.kind)).toEqual(
    expect.arrayContaining(['lin-channel', 'lin-schedule', 'lin-frame']),
  );

  // Match by name, hex/dec Frame ID, hex/dec PID, direction, publisherNode, channel, and bilingual keywords
  expect(filterQuickOpenItems(items, 'MirrorControlFrame').lin[0]?.title).toBe(
    'MirrorControlFrame',
  );
  expect(filterQuickOpenItems(items, '0x12').lin[0]).toMatchObject({
    kind: 'lin-frame',
    title: 'MirrorControlFrame',
  });
  expect(filterQuickOpenItems(items, '18').lin).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'lin-frame', title: 'MirrorControlFrame' }),
    ]),
  );
  expect(filterQuickOpenItems(items, '0x52').lin[0]).toMatchObject({
    kind: 'lin-frame',
    title: 'MirrorControlFrame',
  });
  expect(filterQuickOpenItems(items, '82').lin).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'lin-frame', title: 'MirrorControlFrame' }),
    ]),
  );
  expect(filterQuickOpenItems(items, 'DoorSlaveFL').lin[0]).toMatchObject({
    kind: 'lin-frame',
    title: 'WindowStatusFrame',
  });
  expect(filterQuickOpenItems(items, 'BodyBus Rx').lin).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'lin-frame', title: 'WindowStatusFrame' }),
    ]),
  );
  expect(filterQuickOpenItems(items, 'LIN 帧').lin.some((i) => i.kind === 'lin-frame')).toBe(true);
  expect(filterQuickOpenItems(items, 'SeatBus 0x05').lin[0]?.title).toBe('IdOnlyFrame');
});

test('Ctrl+P Quick Open jumps directly to a LIN frame in LinChannelPane, handles repeated same-channel frame jumps, and preserves Alt+Left history', async () => {
  const chPath = '/LinBody/LinIf/LinIfGlobalConfig/BodyBus';
  const linProjection = {
    workspaceRevision: 1,
    channels: [
      {
        channelKey: `lin:0:${chPath}`,
        shortName: 'BodyBus',
        linIfChannelPath: chPath,
        linChannelPath: '/LinBody/Lin/LinGlobalConfig/BodyBus',
        linTrcvChannelPath: null,
        commChannelPath: '/ComM/ComMConfigSet/BodyBus',
        linSmChannelPath: '/LinBody/LinSM/LinSMConfigSet/BodyBus',
        linChannelId: 0,
        commChannelId: 1,
        baudrate: 19200,
        mainFunctionPeriodMs: 10,
        role: 'MASTER',
        wakeupSupport: true,
        editable: true,
        readonlyReason: null,
        issues: [],
        frames: [
          {
            path: `${chPath}/BodyCmdFrame`,
            shortName: 'BodyCmdFrame',
            frameId: 0x10,
            pid: 0x50,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'TX',
            length: 4,
            checksumModel: 'ENHANCED',
            pduRef: '/EcuC/EcucPduCollection/Pdu_BodyCmdFrame',
            pduResolved: true,
            txPduId: 0,
            publisherNode: 'BodyMaster',
            referencingSlots: [],
          },
          {
            path: `${chPath}/MirrorControlFrame`,
            shortName: 'MirrorControlFrame',
            frameId: 0x12,
            pid: 0x52,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'TX',
            length: 2,
            checksumModel: 'ENHANCED',
            pduRef: '/EcuC/EcucPduCollection/Pdu_MirrorControlFrame',
            pduResolved: true,
            txPduId: 1,
            publisherNode: 'BodyMaster',
            referencingSlots: [],
          },
          {
            path: `${chPath}/WindowStatusFrame`,
            shortName: 'WindowStatusFrame',
            frameId: 0x11,
            pid: 0x11,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'RX',
            length: 4,
            checksumModel: 'ENHANCED',
            pduRef: '/EcuC/EcucPduCollection/Pdu_WindowStatusFrame',
            pduResolved: true,
            txPduId: null,
            publisherNode: 'DoorSlaveFL',
            referencingSlots: [],
          },
        ],
        schedules: [
          {
            path: `${chPath}/NormalTable`,
            shortName: 'NormalTable',
            handle: 1,
            isNullSchedule: false,
            runMode: 'RUN_CONTINUOUS',
            resumePosition: 'START_FROM_BEGINNING',
            editable: true,
            readonlyReason: null,
            configuredDurationMs: 20,
            quantizedDurationMs: 20,
            entries: [],
          },
        ],
      },
    ],
  };

  const { view } = await openMockApp({ linProjection, dirtyInitial: false });

  // 1. Ctrl+P -> search by hex Frame ID "0x12" -> select MirrorControlFrame -> lands directly on BodyBus Frames with MirrorControlFrame selected
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const palette1 = await waitFor(() => view.getByTestId('command-palette'));
  const input1 = palette1.querySelector('[role="combobox"]');
  fireEvent.change(input1, { target: { value: '0x12' } });
  await waitFor(() => {
    const opt = findPaletteOption(palette1, /MirrorControlFrame/);
    expect(opt).toBeTruthy();
    expect(opt.textContent).toContain('0x12 · PID 0x52');
    expect(opt.textContent).toContain(translate('shell.palette.kindLinFrame'));
  });
  fireEvent.keyDown(input1, { key: 'Enter' });

  await waitFor(() => expect(view.queryByTestId('lin-channel-pane-BodyBus')).not.toBeNull());
  expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
  expect(
    view.getByTestId('lin-frame-row-MirrorControlFrame').classList.contains('is-selected'),
  ).toBe(true);
  expect(view.getByTestId('lin-frame-detail').textContent).toContain('Pdu_MirrorControlFrame');

  // 2. Same-channel jump to WindowStatusFrame via publisherNode "DoorSlaveFL" -> switches selection & calls scrollIntoView
  const windowRow = view.getByTestId('lin-frame-row-WindowStatusFrame');
  const scrollSpy = vi.fn();
  windowRow.scrollIntoView = scrollSpy;

  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const palette2 = await waitFor(() => view.getByTestId('command-palette'));
  const input2 = palette2.querySelector('[role="combobox"]');
  fireEvent.change(input2, { target: { value: 'DoorSlaveFL' } });
  await waitFor(() => expect(findPaletteOption(palette2, /WindowStatusFrame/)).toBeTruthy());
  fireEvent.keyDown(input2, { key: 'Enter' });

  await waitFor(() =>
    expect(
      view.getByTestId('lin-frame-row-WindowStatusFrame').classList.contains('is-selected'),
    ).toBe(true),
  );
  expect(view.getByTestId('lin-frame-detail').textContent).toContain('Pdu_WindowStatusFrame');
  expect(scrollSpy).toHaveBeenCalledTimes(1);

  // 3. Alt+Left navigates back to MirrorControlFrame on BodyBus
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
  await waitFor(() =>
    expect(
      view.getByTestId('lin-frame-row-MirrorControlFrame').classList.contains('is-selected'),
    ).toBe(true),
  );
});

function waitForDialog() {
  return waitFor(() => {
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    return dialog;
  });
}

function findPaletteOption(palette, pattern) {
  return [...palette.querySelectorAll('[role="option"]')].find((el) =>
    pattern.test(el.textContent ?? ''),
  );
}

test('Ctrl+P Quick Open jumps to CAN signal with commFocus and ECUC object with tree reveal, returning via Alt+Left', async () => {
  const { view } = await openMockApp();

  // Start on Architecture overview
  expect(view.getByTestId('architecture-canvas')).toBeTruthy();

  // 1. Ctrl+P -> search CAN signal "PowertrainFD vspd" -> Enter -> CommunicationView with commFocus
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const palette = await waitFor(() => view.getByTestId('command-palette'));
  expect(palette.dataset.paletteMode).toBe('quick-open');

  const input = palette.querySelector('[role="combobox"]');
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: 'PowertrainFD vspd' } });
  await waitFor(() => expect(findPaletteOption(palette, /VehicleSpeed/)).toBeTruthy());
  fireEvent.keyDown(input, { key: 'Enter' });

  await waitFor(() => expect(view.queryByTestId('communication-view')).not.toBeNull());
  expect(view.queryByTestId('command-palette')).toBeNull();
  expect(
    view.container.querySelector('[data-frame-row="canif-rx"]')?.classList.contains('selected'),
  ).toBe(true);
  expect(
    view.container
      .querySelector('[data-bit-signal="sig-speed"]')
      ?.classList.contains('sig-selected'),
  ).toBe(true);

  // Alt+Left navigates right back to Architecture
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
  await waitFor(() => expect(view.getByTestId('architecture-canvas')).toBeTruthy());

  // 2. Ctrl+P -> search ECUC object "StartupRule" -> Enter -> ConfigurationDocument + tree reveal
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const objPalette = await waitFor(() => view.getByTestId('command-palette'));
  const objInput = objPalette.querySelector('[role="combobox"]');
  fireEvent.change(objInput, { target: { value: 'StartupRule' } });
  await waitFor(() => expect(findPaletteOption(objPalette, /StartupRule/)).toBeTruthy());
  fireEvent.keyDown(objInput, { key: 'Enter' });

  await waitFor(() =>
    expect(view.getByTestId('breadcrumb-bar').textContent).toContain('StartupRule'),
  );
  // Alt+Left returns back to Architecture
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
  await waitFor(() => expect(view.getByTestId('architecture-canvas')).toBeTruthy());
});

test('Ctrl+P Quick Open opens source files with Alt+Left history and toggles command mode via > / Ctrl+K / Ctrl+P', async () => {
  const { view } = await openMockApp();
  expect(view.getByTestId('architecture-canvas')).toBeTruthy();

  // 1. Ctrl+P -> search source file "EcucValues.arxml" -> Enter -> opens source tab
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const srcPalette = await waitFor(() => view.getByTestId('command-palette'));
  const srcInput = srcPalette.querySelector('[role="combobox"]');
  fireEvent.change(srcInput, { target: { value: 'EcucValues.arxml' } });
  await waitFor(() => expect(findPaletteOption(srcPalette, /EcucValues\.arxml/)).toBeTruthy());
  fireEvent.keyDown(srcInput, { key: 'Enter' });

  await waitFor(() =>
    expect(view.container.querySelector('.source-document h2')?.textContent).toBe(
      'EcucValues.arxml',
    ),
  );
  // Alt+Left returns back to Architecture
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
  await waitFor(() => expect(view.getByTestId('architecture-canvas')).toBeTruthy());

  // 2. Typing ">" inside Ctrl+P switches directly to command filtering; Ctrl+K / Ctrl+P toggles mode
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const cmdPalette = await waitFor(() => view.getByTestId('command-palette'));
  const cmdInput = cmdPalette.querySelector('[role="combobox"]');
  fireEvent.change(cmdInput, { target: { value: '>Settings' } });
  expect(cmdPalette.dataset.paletteMode).toBe('commands');
  expect(findPaletteOption(cmdPalette, /Settings/)).toBeTruthy();

  // Switch back to quick-open via Ctrl+P while palette is open
  fireEvent.keyDown(cmdInput, { key: 'p', code: 'KeyP', ctrlKey: true });
  fireEvent.change(cmdInput, { target: { value: '' } });
  expect(cmdPalette.dataset.paletteMode).toBe('quick-open');

  // Switch to commands via Ctrl+K while palette is open
  fireEvent.keyDown(cmdInput, { key: 'k', code: 'KeyK', ctrlKey: true });
  expect(cmdPalette.dataset.paletteMode).toBe('commands');
});

test('Ctrl+P Quick Open jumps to diagnostic DID, DTC/Dem event, 0x31 routine, and 0x27 security level with row highlight and Escape stability', async () => {
  const { view } = await openMockApp();
  expect(view.getByTestId('architecture-canvas')).toBeTruthy();

  // 1. Search DID by lowercase hex "f190" -> jumps to DiagnosticsView did tab & highlights DID row
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const didPalette = await waitFor(() => view.getByTestId('command-palette'));
  const didInput = didPalette.querySelector('[role="combobox"]');
  fireEvent.change(didInput, { target: { value: 'f190' } });
  await waitFor(() => expect(findPaletteOption(didPalette, /VinDid/)).toBeTruthy());
  fireEvent.keyDown(didInput, { key: 'Enter' });

  await waitFor(() => expect(view.queryByTestId('diag-panel-did')).not.toBeNull());
  expect(
    view.container.querySelector('[data-did-row="dcm-did-vin"]')?.getAttribute('data-highlighted'),
  ).toBe('true');

  // Bare Escape on DiagnosticsView must NOT kick user back to ArchitectureCanvas
  fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
  expect(view.getByTestId('diagnostics-view')).toBeTruthy();

  // 2. Search Dem DTC by lowercase 24-bit hex "c07388" -> jumps to dem tab & highlights event row
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const dtcPalette = await waitFor(() => view.getByTestId('command-palette'));
  const dtcInput = dtcPalette.querySelector('[role="combobox"]');
  fireEvent.change(dtcInput, { target: { value: 'c07388' } });
  await waitFor(() => expect(findPaletteOption(dtcPalette, /DemEvent_CanBusOff/)).toBeTruthy());
  fireEvent.keyDown(dtcInput, { key: 'Enter' });

  await waitFor(() => expect(view.queryByTestId('diag-panel-dem')).not.toBeNull());
  expect(
    view.container
      .querySelector('[data-dem-event-row="dem-ev-busoff"]')
      ?.getAttribute('data-highlighted'),
  ).toBe('true');

  // 3. Search 0x31 Routine by RID "0203" -> jumps to security tab & highlights routine row
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const rtnPalette = await waitFor(() => view.getByTestId('command-palette'));
  const rtnInput = rtnPalette.querySelector('[role="combobox"]');
  fireEvent.change(rtnInput, { target: { value: '0203' } });
  await waitFor(() => expect(findPaletteOption(rtnPalette, /DcmDspRoutine_SelfTest/)).toBeTruthy());
  fireEvent.keyDown(rtnInput, { key: 'Enter' });

  await waitFor(() => expect(view.getByTestId('diag-panel-security')).toBeTruthy());
  expect(
    view.container
      .querySelector('[data-routine-row="dcm-rtn-selftest"]')
      ?.getAttribute('data-highlighted'),
  ).toBe('true');

  // 4. Search 0x27 Security Level by name -> highlights security row on security tab
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const secPalette = await waitFor(() => view.getByTestId('command-palette'));
  const secInput = secPalette.querySelector('[role="combobox"]');
  fireEvent.change(secInput, { target: { value: 'SecurityRow_Extended' } });
  await waitFor(() =>
    expect(findPaletteOption(secPalette, /DcmDspSecurityRow_Extended/)).toBeTruthy(),
  );
  fireEvent.keyDown(secInput, { key: 'Enter' });

  await waitFor(() =>
    expect(
      view.container
        .querySelector('[data-security-row="dcm-sec-l1"]')
        ?.getAttribute('data-highlighted'),
    ).toBe('true'),
  );

  // Alt+Left steps back through diagnostic navigation history cleanly
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
  await waitFor(() =>
    expect(
      view.container
        .querySelector('[data-routine-row="dcm-rtn-selftest"]')
        ?.getAttribute('data-highlighted'),
    ).toBe('true'),
  );
});

test('Repeated Quick Open selection re-scrolls the highlighted diagnostic row and Alt+Left restores default did tab from unfocused diagnostics history', async () => {
  const { view } = await openMockApp();

  // Open Diagnostics via the navigation rail (unfocused openDocument -> default did tab)
  const diagNavBtn = view.container.querySelector(
    `.tool-rail button[aria-label="${translate('shell.document.diagnostics')}"]`,
  );
  expect(diagNavBtn).toBeTruthy();
  fireEvent.click(diagNavBtn);
  await waitFor(() => expect(view.queryByTestId('diag-panel-did')).not.toBeNull());

  // Jump via Quick Open to Dem event 0xC07388
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const palette1 = await waitFor(() => view.getByTestId('command-palette'));
  const input1 = palette1.querySelector('[role="combobox"]');
  fireEvent.change(input1, { target: { value: 'c07388' } });
  await waitFor(() => expect(findPaletteOption(palette1, /DemEvent_CanBusOff/)).toBeTruthy());
  fireEvent.keyDown(input1, { key: 'Enter' });
  await waitFor(() => expect(view.queryByTestId('diag-panel-dem')).not.toBeNull());

  const demRow = view.container.querySelector('[data-dem-event-row="dem-ev-busoff"]');
  expect(demRow?.getAttribute('data-highlighted')).toBe('true');

  // Re-select the exact same DTC via Quick Open -> scrollIntoView must fire again!
  const scrollSpy = vi.fn();
  demRow.scrollIntoView = scrollSpy;
  fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
  const palette2 = await waitFor(() => view.getByTestId('command-palette'));
  const input2 = palette2.querySelector('[role="combobox"]');
  fireEvent.change(input2, { target: { value: 'c07388' } });
  await waitFor(() => expect(findPaletteOption(palette2, /DemEvent_CanBusOff/)).toBeTruthy());
  fireEvent.keyDown(input2, { key: 'Enter' });
  await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(1));

  // Alt+Left back to the unfocused diagnostics history entry restores the default did tab
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
  await waitFor(() => expect(view.queryByTestId('diag-panel-did')).not.toBeNull());

  // Desktop sourceSurface selector: with collapsed left nav rail (`button[aria-label="Project tree"]`
  // preceding `aside[aria-label="Project tree"]`), scoping to `aside[aria-label=...]` finds the
  // Files tab source button cleanly.
  const filesTab = [
    ...view.container.querySelectorAll(
      `[aria-label="${translate('editor.tree.views')}"] [role="tab"]`,
    ),
  ].find((node) => node.textContent?.trim() === translate('editor.tree.files'));
  expect(filesTab).toBeTruthy();
  fireEvent.click(filesTab);
  const treeHeading = translate('editor.tree.heading');
  const treeAside = view.container.querySelector(`aside[aria-label="${treeHeading}"]`);
  expect(treeAside).toBeTruthy();
  const findTreeButton = (root, target) =>
    [...(root?.querySelectorAll('button') ?? [])].find((node) => {
      const clone = node.cloneNode(true);
      clone.querySelectorAll('small,kbd').forEach((extra) => extra.remove());
      return clone.textContent.trim() === target || node.getAttribute('aria-label') === target;
    }) ?? null;
  expect(findTreeButton(treeAside, 'EcucValues.arxml')).toBeTruthy();
});

test('Desktop shortcuts Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+,, Ctrl+N work via physical code and respect inputs/modals', async () => {
  const { view } = await openMockApp();

  // Initial tabs for integration project: [architecture, configuration, integration]
  const tabList = () => [...view.container.querySelectorAll('.document-tabs [role="tab"]')];
  expect(tabList()).toHaveLength(3);
  expect(tabList()[0].getAttribute('aria-selected')).toBe('true');

  // Ctrl+Tab cycles forward: architecture -> configuration -> integration -> wraps to architecture
  const tabFwd = new KeyboardEvent('keydown', {
    key: 'Tab',
    code: 'Tab',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(tabFwd);
  expect(tabFwd.defaultPrevented).toBe(true);
  await waitFor(() => expect(tabList()[1].getAttribute('aria-selected')).toBe('true'));

  fireEvent.keyDown(document.body, { key: 'Tab', code: 'Tab', ctrlKey: true });
  await waitFor(() => expect(tabList()[2].getAttribute('aria-selected')).toBe('true'));

  // Ctrl+Shift+Tab cycles backward: integration -> configuration
  fireEvent.keyDown(document.body, { key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true });
  await waitFor(() => expect(tabList()[1].getAttribute('aria-selected')).toBe('true'));

  // Text-editing shortcuts stay native inside an <input>, while IDE shortcuts (Ctrl+B, Ctrl+Tab, Ctrl+W) work seamlessly!
  const treeSearch = view.container.querySelector('.project-tree input');
  act(() => treeSearch.focus());
  const copyInInput = new KeyboardEvent('keydown', {
    key: 'c',
    code: 'KeyC',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  treeSearch.dispatchEvent(copyInInput);
  expect(copyInInput.defaultPrevented).toBe(false);

  // Ctrl+W inside an <input> prevents default and closes the active configuration tab
  const wInInput = new KeyboardEvent('keydown', {
    key: 'ц',
    code: 'KeyW',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  treeSearch.dispatchEvent(wInInput);
  expect(wInInput.defaultPrevented).toBe(true);
  await waitFor(() => expect(tabList()).toHaveLength(2));

  // Ctrl+B toggles the project tree panel from inside an input or document body
  expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBeNull();
  fireEvent.keyDown(treeSearch, { key: 'b', code: 'KeyB', ctrlKey: true });
  await waitFor(() =>
    expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBe('true'),
  );
  fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB', ctrlKey: true });
  await waitFor(() =>
    expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBeNull(),
  );

  // Blur input -> Ctrl+, opens Settings modal
  act(() => treeSearch.blur());
  fireEvent.keyDown(document.body, { key: 'б', code: 'Comma', ctrlKey: true });
  const settingsDialog = await waitForDialog();
  expect(settingsDialog.textContent).toContain(translate('shell.settings.appearance'));

  // While modal is open, Ctrl+N is prevented (no new browser window) and does NOT open project-entry
  const nInModal = new KeyboardEvent('keydown', {
    key: 'n',
    code: 'KeyN',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(nInModal);
  expect(nInModal.defaultPrevented).toBe(true);

  // Close Settings -> Ctrl+N opens New project entry tab
  fireEvent.keyDown(settingsDialog, { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  if (document.activeElement instanceof HTMLElement) {
    act(() => document.activeElement.blur());
  }

  fireEvent.keyDown(document.body, { key: 'т', code: 'KeyN', ctrlKey: true });
  await waitFor(() =>
    expect(
      tabList().some((tab) => tab.textContent === translate('shell.document.project-entry')),
    ).toBe(true),
  );

  // File menu exposes updated shortcut annotations via aria-keyshortcuts
  const fileTrigger = view.container.querySelector('[role="menubar"] button');
  act(() => fileTrigger.focus());
  fireEvent.keyDown(fileTrigger, { key: 'ArrowDown' });
  const fileMenu = document.querySelector('[role="menu"]');
  const shortcuts = [...fileMenu.querySelectorAll('[role="menuitem"]')].map((el) =>
    el.getAttribute('aria-keyshortcuts'),
  );
  expect(shortcuts).toEqual(
    expect.arrayContaining(['Ctrl+N', 'Ctrl+O', 'Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+W', 'Ctrl+,']),
  );
  fireEvent.keyDown(fileMenu, { key: 'Escape' });
});

test('Ctrl+S directly saves with toast and no modal; Ctrl+Shift+S opens Git Diff preview modal; clean save shows no-changes toast', async () => {
  const { view } = await openMockApp({ integrationCandidate: true, dirtyInitial: true });

  // 1. Ctrl+Shift+S opens Git Diff save preview modal without calling save_integration
  fireEvent.keyDown(document.body, { key: 'S', code: 'KeyS', ctrlKey: true, shiftKey: true });
  const previewDialog = await waitForDialog();
  expect(previewDialog.textContent).toContain(translate('workflow.save.title'));
  expect(native.invoke.mock.calls.some(([cmd]) => cmd === 'save_integration')).toBe(false);

  // Cancel diff preview dialog
  const cancelBtn = [...previewDialog.querySelectorAll('button')].find(
    (btn) => btn.textContent?.trim() === translate('action.cancel'),
  );
  fireEvent.click(cancelBtn);
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

  // 2. Ctrl+S directly saves using preview revision -> NO modal, clear success toast!
  fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
  const toast = await waitFor(() => view.getByTestId('workspace-notice-toast'));
  expect(toast.dataset.tone).toBe('success');
  expect(toast.textContent).toContain(translate('workflow.save.saved', { count: 1 }));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(native.invoke.mock.calls.filter(([cmd]) => cmd === 'save_integration')).toHaveLength(1);
  expect(native.invoke.mock.calls.find(([cmd]) => cmd === 'save_integration')[1]).toMatchObject({
    revision: 'rev-direct-1',
  });

  // 3. Pressing Ctrl+S again when clean shows info toast ("no changes") and does NOT write again
  fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
  await waitFor(() => {
    const infoToast = view.getByTestId('workspace-notice-toast');
    expect(infoToast.dataset.tone).toBe('info');
    expect(infoToast.textContent).toContain(translate('workflow.save.noChanges'));
  });
  expect(native.invoke.mock.calls.filter(([cmd]) => cmd === 'save_integration')).toHaveLength(1);
});

test('directSaveProject commits non-integration projects with returned revision and preserves save stage when clean', async () => {
  const stateRef = {
    current: {
      ...initialState(),
      stages: {
        ...initialState().stages,
        save: { state: 'done', detail: message('workflow.stage.projectSaved') },
      },
    },
  };
  const session = {
    get state() {
      return stateRef.current;
    },
    stateRef,
    call: vi.fn(),
    patchState(patch) {
      stateRef.current = { ...stateRef.current, ...patch };
    },
    field(key) {
      return (value) =>
        session.patchState({
          [key]: typeof value === 'function' ? value(stateRef.current[key]) : value,
        });
    },
  };
  const markStage = vi.fn();
  const actions = createDeliveryActions(session, {
    run: async (_op, job, onSuccess) => onSuccess(await job()),
    acceptView: vi.fn(),
    markStage,
    continueReplacement: vi.fn(),
    unapplied: false,
    acceptIntegration: vi.fn(),
  });

  // Clean project: preview reports changed=false -> info toast, save stage restored, no save_project call
  session.call.mockResolvedValueOnce({
    revision: 'rev-0',
    files: [{ path: 'ecuc.arxml', changed: false }],
  });
  await actions.directSaveProject();
  expect(session.call).toHaveBeenCalledTimes(1);
  expect(session.call).toHaveBeenCalledWith('preview_save_project');
  expect(stateRef.current.notice).toEqual({
    tone: 'info',
    text: message('workflow.save.noChanges'),
  });
  expect(markStage).toHaveBeenCalledWith('save', 'done', message('workflow.stage.projectSaved'));

  // Dirty project: preview reports changed=true -> calls save_project with revision, success toast
  session.call
    .mockResolvedValueOnce({
      revision: 'rev-42',
      files: [{ path: 'ecuc.arxml', changed: true }],
    })
    .mockResolvedValueOnce({
      workspace: { dirty: false, issues: [] },
      error: null,
    });
  await actions.directSaveProject();
  expect(session.call).toHaveBeenNthCalledWith(3, 'save_project', { revision: 'rev-42' });
  expect(stateRef.current.notice).toEqual({
    tone: 'success',
    text: message('workflow.save.saved', { count: 1 }),
  });
});

test('Layout persistence clamps unsafe values, persists tree visibility/width and tools height across reloads, and clears on reset', async () => {
  // Pure clamp boundaries & invalid storage handling
  expect(clampTreeWidth(9999, 1440)).toBe(600);
  expect(clampTreeWidth(50, 1440)).toBe(TREE_WIDTH_MIN);
  expect(clampTreeWidth(520, 620)).toBe(240); // viewportWidth - 380 protects central stage
  expect(clampToolsHeight(9999, 720)).toBe(432); // 60% of 720
  expect(clampToolsHeight(20, 720)).toBe(TOOLS_HEIGHT_MIN);

  localStorage.setItem(TREE_WIDTH_STORAGE_KEY, 'not-a-number');
  localStorage.setItem(TOOLS_HEIGHT_STORAGE_KEY, '-10');
  expect(readPersistedTreeWidth(1440)).toBeNull();
  expect(readPersistedToolsHeight(900)).toBeNull();

  writePersistedTreeWidth(312);
  writePersistedToolsHeight(275);
  writePersistedTreePreferences(
    setProjectGroupTreePreference({}, DEFAULT_TREE_PROJECT_KEY, 'configuration', false),
  );
  expect(readPersistedTreeWidth(1440)).toBe(312);
  expect(readPersistedToolsHeight(900)).toBe(275);
  expect(readPersistedTreePreferences()[DEFAULT_TREE_PROJECT_KEY]?.configuration).toBe(false);
  expect(initialShellState().treeVisible).toBe(false);

  // App hydrates persisted CSS vars (clamped) on mount!
  localStorage.setItem(TREE_WIDTH_STORAGE_KEY, '9000');
  localStorage.setItem(TOOLS_HEIGHT_STORAGE_KEY, '9000');
  const prevW = window.innerWidth;
  const prevH = window.innerHeight;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1080 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  try {
    native.invoke.mockResolvedValue(mockCapabilities({ language: 'en' }));
    const view = render(React.createElement(App));
    const shell = view.getByTestId('app-shell');
    expect(shell.style.getPropertyValue('--panel-tree-width')).toBe('600px');
    expect(shell.style.getPropertyValue('--panel-tools-height')).toBe('432px');
    cleanup();
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevW });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevH });
  }

  // Controller setTreeVisible writes per-project contextual preferences to localStorage
  localStorage.clear();
  native.invoke.mockResolvedValue(mockCapabilities({ language: 'en' }));
  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  expect(result.current.treeVisible).toBe(true);
  act(() => result.current.setTreeVisible(false));
  expect(result.current.treeVisible).toBe(false);
  expect(JSON.parse(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY))).toEqual({
    version: 1,
    projects: {
      [DEFAULT_TREE_PROJECT_KEY]: { configuration: false },
    },
  });

  // PanelResizeHandle keyboard resize persists width & double-click resets and clears storage
  const host = render(
    React.createElement(
      'div',
      { className: 'app-shell' },
      React.createElement(
        'div',
        { className: 'workspace-frame' },
        React.createElement(
          'aside',
          { className: 'project-tree' },
          React.createElement(PanelResizeHandle, { kind: 'tree' }),
        ),
      ),
    ),
  );
  const frame = host.container.querySelector('.workspace-frame');
  const panel = host.container.querySelector('.project-tree');
  const separator = host.getByRole('separator');
  Object.defineProperty(frame, 'clientWidth', { configurable: true, value: 1200 });
  Object.defineProperty(frame, 'clientHeight', { configurable: true, value: 800 });
  panel.getClientRects = () => [{ width: 260, height: 700 }];
  panel.getBoundingClientRect = () => ({ width: 260, height: 700 });

  fireEvent.keyDown(separator, { key: 'ArrowRight', shiftKey: true });
  expect(localStorage.getItem(TREE_WIDTH_STORAGE_KEY)).toBe('300');
  expect(
    host.container.querySelector('.app-shell').style.getPropertyValue('--panel-tree-width'),
  ).toBe('300px');

  fireEvent.doubleClick(separator);
  expect(localStorage.getItem(TREE_WIDTH_STORAGE_KEY)).toBeNull();
  expect(
    host.container.querySelector('.app-shell').style.getPropertyValue('--panel-tree-width'),
  ).toBe('');

  clearPersistedTreeWidth();
  clearPersistedToolsHeight();
});

test('ProjectTree Collapse All collapses deep BswM/EcuC/CanIf subtrees, clears treeRevealId, and keeps modules collapsed when reopening group', () => {
  const { projection } = makeRichProjectFixture();
  const setTreeRevealId = vi.fn();
  const controller = {
    ...initialState(),
    workspace: { name: 'QuickEcu' },
    projection,
    treeRevealId: 'bswm-rule',
    selectObject: vi.fn(),
    setTreeVisible: vi.fn(),
    setTreeMode: vi.fn(),
    setTreeFilter: vi.fn(),
    setTreeRevealId,
  };

  const view = render(React.createElement(ProjectTree, { controller }));
  // Initially deep BswM chain is expanded and visible
  expect(view.getByRole('treeitem', { name: 'StartupRule' })).toBeTruthy();
  expect(view.getByRole('treeitem', { name: 'PowertrainRxPdu' })).toBeTruthy();

  const collapseAllBtn = view.getByTestId('tree-collapse-all');
  expect(view.getByTestId('tree-collapse-all').disabled).toBe(false);
  expect(collapseAllBtn.getAttribute('aria-label')).toBe(translate('shell.tree.collapseAll'));

  fireEvent.click(collapseAllBtn);
  expect(setTreeRevealId).toHaveBeenCalledWith(null);

  // Rerender with cleared treeRevealId (mirroring real controller update)
  view.rerender(
    React.createElement(ProjectTree, { controller: { ...controller, treeRevealId: null } }),
  );
  // All deep items collapsed; only top-level group visible and collapsed
  expect(view.queryByRole('treeitem', { name: 'StartupRule' })).toBeNull();
  expect(view.queryByRole('treeitem', { name: 'BswM' })).toBeNull();
  const bswModulesGroup = view.getByRole('treeitem', { name: 'BSW modules' });
  expect(bswModulesGroup.getAttribute('aria-expanded')).toBe('false');
  expect(view.getByTestId('tree-collapse-all').disabled).toBe(true);

  // Expanding BSW modules shows BswM / CanIf / Com / EcuC collapsed at 1 line each (not exploded!)
  fireEvent.click(bswModulesGroup);
  expect(view.getByRole('treeitem', { name: 'BswM' }).getAttribute('aria-expanded')).toBe('false');
  expect(view.getByRole('treeitem', { name: 'CanIf' }).getAttribute('aria-expanded')).toBe('false');
  expect(view.getByRole('treeitem', { name: 'EcuC' }).getAttribute('aria-expanded')).toBe('false');
  expect(view.queryByRole('treeitem', { name: 'StartupRule' })).toBeNull();
  expect(view.getByTestId('tree-collapse-all').disabled).toBe(false);
});
