// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { useWorkbench } from '../src/app/useWorkbench';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import {
  collectDbcBlueprintRxCandidates,
  resolveDbcRxSignalInProjection,
} from '../src/features/project/dbcDialogHelpers';
import { mockCapabilities, mockController } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  confirm: vi.fn(),
  setTitle: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setTitle: native.setTitle }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: native.confirm }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  previewLanguage('system');
});

const baseCapabilities = {
  fingerprint: 'fp-1324-1',
  target: 'linux-x64-controlled-v1',
  targets: ['linux-x64-controlled-v1'],
  nativeExecution: true,
  hasWorkspace: false,
  settingsError: null,
  executionTools: null,
  configuredExecutionTools: null,
  toolError: null,
  environmentOverrides: [],
  operation: null,
  ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc123' },
  ruleError: null,
  ruleCoverage: [],
  definitionFingerprint: 'defs-1',
  appearance: 'system',
  language: 'en',
  recentProjects: [
    {
      kind: 'manifest',
      name: 'ChassisEcuA',
      path: '/work/ChassisEcuA/ChassisEcuA.autra',
      paths: [],
      exists: true,
    },
    {
      kind: 'manifest',
      name: 'PowertrainEcuB',
      path: '/work/PowertrainEcuB/PowertrainEcuB.autra',
      paths: [],
      exists: true,
    },
  ],
  actions: ['open', 'create', 'edit', 'save'].map((action) => ({
    action,
    available: true,
    reason: null,
  })),
  verificationMode: false,
};

function makeDualChannelInspection() {
  return {
    nodes: ['BodyEcu', 'Gateway'],
    selectedEcuNode: 'BodyEcu',
    ecuTxPeriodMs: 20,
    channels: [
      {
        channelName: 'Chassis1',
        sourceId: 'dbc:channel:Chassis1',
        fileName: 'chassis1.dbc',
        detectedEncoding: 'utf-8',
        nominalBitrate: 500000,
        fdEnabled: false,
        dataBitrate: null,
        nodes: ['BodyEcu', 'Gateway'],
        totalMessages: 2,
        rxMessages: 1,
        txMessages: 1,
        rxSignals: 2,
        txSignals: 1,
        messages: [
          {
            name: 'SpeedFrame',
            sourceId: 'dbc:frame:Chassis1:std:0x100',
            canId: 0x100,
            extended: false,
            fd: false,
            dlc: 8,
            transmitter: 'Gateway',
            direction: 'rx',
            cycleTimeMs: 20,
            mappedSignalCount: 1,
            totalSignalCount: 2,
            signals: [
              {
                name: 'VehicleSpeed',
                sourceId: 'dbc:signal:Chassis1:std:0x100:VehicleSpeed',
                direction: 'rx',
                startBit: 0,
                bitLength: 16,
                bigEndian: false,
                signed: false,
                nativeType: 'uint16',
                factor: 0.01,
                offset: 0,
                unit: 'km/h',
                timeoutMs: 100,
                supported: true,
              },
              {
                name: 'UnsupportedFloatSig',
                sourceId: 'dbc:signal:Chassis1:std:0x100:UnsupportedFloatSig',
                direction: 'rx',
                startBit: 16,
                bitLength: 32,
                bigEndian: false,
                signed: false,
                nativeType: null,
                factor: 1,
                offset: 0,
                unit: '',
                timeoutMs: null,
                supported: false,
              },
            ],
          },
          {
            name: 'BodyTxFrame',
            sourceId: 'dbc:frame:Chassis1:std:0x200',
            canId: 0x200,
            extended: false,
            fd: false,
            dlc: 8,
            transmitter: 'BodyEcu',
            direction: 'tx',
            cycleTimeMs: 20,
            mappedSignalCount: 1,
            totalSignalCount: 1,
            signals: [
              {
                name: 'DoorStateTx',
                sourceId: 'dbc:signal:Chassis1:std:0x200:DoorStateTx',
                direction: 'tx',
                startBit: 0,
                bitLength: 8,
                bigEndian: false,
                signed: false,
                nativeType: 'uint8',
                factor: 1,
                offset: 0,
                unit: '',
                timeoutMs: null,
                supported: true,
              },
            ],
          },
        ],
      },
      {
        channelName: 'Chassis2',
        sourceId: 'dbc:channel:Chassis2',
        fileName: 'chassis2.dbc',
        detectedEncoding: 'utf-8',
        nominalBitrate: 500000,
        fdEnabled: true,
        dataBitrate: 2000000,
        nodes: ['BodyEcu', 'Gateway'],
        totalMessages: 1,
        rxMessages: 1,
        txMessages: 0,
        rxSignals: 1,
        txSignals: 0,
        messages: [
          {
            name: 'SpeedFrame',
            sourceId: 'dbc:frame:Chassis2:std:0x100',
            canId: 0x100,
            extended: false,
            fd: true,
            dlc: 8,
            transmitter: 'Gateway',
            direction: 'rx',
            cycleTimeMs: 10,
            mappedSignalCount: 1,
            totalSignalCount: 1,
            signals: [
              {
                name: 'VehicleSpeed',
                sourceId: 'dbc:signal:Chassis2:std:0x100:VehicleSpeed',
                direction: 'rx',
                startBit: 0,
                bitLength: 16,
                bigEndian: false,
                signed: false,
                nativeType: 'uint16',
                factor: 0.01,
                offset: 0,
                unit: 'km/h',
                timeoutMs: 100,
                supported: true,
              },
            ],
          },
        ],
      },
    ],
    totalMessages: 3,
    totalSignals: 4,
    importedSignalCount: 3,
    skippedSignalCount: 1,
    rxMessages: 2,
    txMessages: 1,
    rxSignals: 2,
    txSignals: 1,
    unsupportedItems: [],
    conflicts: [],
    canImport: true,
  };
}

function makeDualChannelExtractXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR>
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <CAN-CLUSTER>
          <SHORT-NAME>Chassis1</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource"><SD GID="sourceId">dbc:channel:Chassis1</SD><SD GID="channelName">Chassis1</SD></SDG></SDGS></ADMIN-DATA>
        </CAN-CLUSTER>
        <CAN-CLUSTER>
          <SHORT-NAME>Chassis2</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource"><SD GID="sourceId">dbc:channel:Chassis2</SD><SD GID="channelName">Chassis2</SD></SDG></SDGS></ADMIN-DATA>
        </CAN-CLUSTER>
        <CAN-FRAME>
          <SHORT-NAME>SpeedFrameFrame</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource"><SD GID="sourceId">dbc:frame:Chassis1:std:0x100</SD><SD GID="messageName">SpeedFrame</SD></SDG></SDGS></ADMIN-DATA>
        </CAN-FRAME>
        <I-SIGNAL-I-PDU><SHORT-NAME>SpeedFramePdu</SHORT-NAME><LENGTH>8</LENGTH></I-SIGNAL-I-PDU>
        <I-SIGNAL>
          <SHORT-NAME>VehicleSpeedSignal</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource"><SD GID="sourceId">dbc:signal:Chassis1:std:0x100:VehicleSpeed</SD><SD GID="signalName">VehicleSpeed</SD></SDG></SDGS></ADMIN-DATA>
        </I-SIGNAL>
        <CAN-FRAME>
          <SHORT-NAME>SpeedFrame_2Frame</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource"><SD GID="sourceId">dbc:frame:Chassis2:std:0x100</SD><SD GID="messageName">SpeedFrame</SD></SDG></SDGS></ADMIN-DATA>
        </CAN-FRAME>
        <I-SIGNAL-I-PDU><SHORT-NAME>SpeedFrame_2Pdu</SHORT-NAME><LENGTH>8</LENGTH></I-SIGNAL-I-PDU>
        <I-SIGNAL>
          <SHORT-NAME>VehicleSpeed_2Signal</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource"><SD GID="sourceId">dbc:signal:Chassis2:std:0x100:VehicleSpeed</SD><SD GID="signalName">VehicleSpeed</SD></SDG></SDGS></ADMIN-DATA>
        </I-SIGNAL>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;
}

function makeField(objectId, definitionId, value, refPath = null, targetObjectId = null) {
  const fieldId = `${objectId}:${definitionId}`;
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind: refPath ? 'ECUC-REFERENCE-VALUE' : 'ECUC-NUMERICAL-PARAM-VALUE',
    kind: refPath ? 'reference' : 'integer',
    writable: true,
    unit: null,
    enumeration: [],
    defaultValue: null,
    current: refPath
      ? { state: 'absent' }
      : { state: 'explicit', value: { kind: 'integer', lexeme: String(value) } },
    reference: refPath
      ? {
          state: 'explicit',
          rawPath: refPath,
          target: targetObjectId
            ? { kind: 'existing', objectId: targetObjectId }
            : { kind: 'external', path: refPath },
        }
      : null,
  };
}

function makeDualChannelProjection() {
  const obj = (
    objectId,
    shortName,
    path,
    definitionId,
    kind = 'ECUC-CONTAINER-VALUE',
    parentId = null,
  ) => ({
    objectId,
    parentId,
    sourceId: kind.startsWith('CAN-') ? 'src-extract' : 'src-ecuc',
    path,
    shortName,
    kind,
    definitionId,
    writable: !kind.startsWith('CAN-'),
    reason: null,
  });

  const objects = [];
  const fields = [];
  const addChannel = (idx, clusterName, suffix, idType) => {
    const chNum = idx + 1;
    const ctrlName = idx === 0 ? 'Controller' : `Controller${idx}`;
    const frameBase = `SpeedFrame${suffix}`;
    const sigName = `VehicleSpeed${suffix}`;
    const clusterId = `cluster-${chNum}`;
    const physId = `phys-${chNum}`;
    const canCtrlId = `can-ctrl-${chNum}`;
    const canIfCtrlId = `canif-ctrl-${chNum}`;
    const hrhId = `hrh-${chNum}`;
    const ecucPduId = `ecuc-pdu-${chNum}`;
    const canIfRxId = `canif-rx-ch${chNum}-speed`;
    const comIpduId = `com-ipdu-${chNum}`;
    const comSigId = `com-sig-ch${chNum}-speed`;

    objects.push(
      obj(clusterId, clusterName, `/Extract/${clusterName}`, 'CAN-CLUSTER', 'CAN-CLUSTER'),
      obj(
        physId,
        'Channel',
        `/Extract/${clusterName}/Channel`,
        'CAN-PHYSICAL-CHANNEL',
        'CAN-PHYSICAL-CHANNEL',
        clusterId,
      ),
      obj(
        canCtrlId,
        ctrlName,
        `/Config/Can/CanConfigSet/${ctrlName}`,
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      ),
      obj(
        canIfCtrlId,
        `CanIfCtrlCfg_${idx}`,
        `/Config/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg_${idx}`,
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
      ),
      obj(
        hrhId,
        `Hrh${idx}`,
        `/Config/CanIf/CanIfInitCfg/CanIfInitHohCfg/Hrh${idx}`,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg',
      ),
      obj(
        ecucPduId,
        `${frameBase}Pdu`,
        `/Config/EcuC/EcucPduCollection/${frameBase}Pdu`,
        '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
      ),
      obj(
        canIfRxId,
        `${frameBase}RxPdu`,
        `/Config/CanIf/CanIfInitCfg/${frameBase}RxPdu`,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      ),
      obj(
        comIpduId,
        `${frameBase}Pdu`,
        `/Config/Com/ComConfig/${frameBase}Pdu`,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      ),
      obj(
        comSigId,
        sigName,
        `/Config/Com/ComConfig/${sigName}`,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      ),
    );

    fields.push(
      makeField(ecucPduId, '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu/PduLength', 8),
      makeField(
        ecucPduId,
        '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
        '',
        `/Extract/${clusterName}/Channel/${frameBase}Trigger`,
      ),
      makeField(
        canIfCtrlId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg/CanIfCtrlCanCtrlRef',
        '',
        `/Config/Can/CanConfigSet/${ctrlName}`,
        canCtrlId,
      ),
      makeField(
        hrhId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhCanCtrlIdRef',
        '',
        `/Config/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg_${idx}`,
        canIfCtrlId,
      ),
      makeField(
        canIfRxId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
        256,
      ),
      makeField(
        canIfRxId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdType',
        idType,
      ),
      makeField(
        canIfRxId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
        8,
      ),
      makeField(
        canIfRxId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
        '',
        `/Config/CanIf/CanIfInitCfg/CanIfInitHohCfg/Hrh${idx}`,
        hrhId,
      ),
      makeField(
        canIfRxId,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        '',
        `/Config/EcuC/EcucPduCollection/${frameBase}Pdu`,
        ecucPduId,
      ),
      makeField(
        comIpduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
        '',
        `/Config/EcuC/EcucPduCollection/${frameBase}Pdu`,
        ecucPduId,
      ),
      makeField(
        comIpduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
        '',
        `/Config/Com/ComConfig/${sigName}`,
        comSigId,
      ),
      makeField(comSigId, '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition', 0),
      makeField(comSigId, '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize', 16),
      makeField(
        comSigId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSystemTemplateSystemSignalRef',
        '',
        `/Extract/${frameBase}Pdu/${sigName}Map`,
      ),
    );
  };

  addChannel(0, 'Chassis1', '', 'STANDARD_CAN');
  addChannel(1, 'Chassis2', '_2', 'STANDARD_FD_CAN');

  return {
    workspaceEpoch: 'e-dual',
    inputFingerprint: 'fp-1324-dual',
    definitionFingerprint: 'defs-1',
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/work/DualCanProject',
    dirty: false,
    sources: [{ sourceId: 'src-extract', path: 'extract.arxml', role: 'extract' }],
    objects,
    fields,
    references: [],
    diagnostics: [],
    validation: [],
    issues: [],
    capabilities: [],
    referenceCandidates: [],
    instanceDefinitions: [],
    extensionDefinitions: [],
  };
}

describe('Issue #1324 Slice 1 · S1-01: Welcome DBC one-click picker, cancel preservation, and DemoEcu primary invariant', () => {
  test('S1-01: English welcome keeps DemoEcu as sole primary button, DBC card first with refined copy, one-click opens picker, cancel keeps state with zero error/inspect', async () => {
    previewLanguage('en');
    const inspectSpy = vi.fn();
    native.invoke.mockImplementation(async (command) => {
      if (command === 'workbench_capabilities') return baseCapabilities;
      if (command === 'inspect_dbc_import') {
        inspectSpy();
        return {
          value: makeDualChannelInspection(),
          capabilities: baseCapabilities,
          inputFingerprint: 'fp-1324-1',
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    let controller;
    function Harness() {
      controller = useWorkbench();
      return React.createElement(SourceEntry, { controller, logo: '/logo.png' });
    }

    const view = render(React.createElement(Harness));
    await waitFor(() => expect(controller.capabilities).not.toBeNull());

    // Blank state preserves DemoEcu as the single solid primary CTA
    expect(view.container.querySelectorAll('.autra-btn-primary,.autra-btn-danger')).toHaveLength(1);
    expect(view.getByTestId('welcome-demo-btn').dataset.variant).toBe('primary');

    // DBC card is first with exact refined subtitle
    const cards = view.container.querySelectorAll('.entry-card');
    expect(cards).toHaveLength(3);
    expect(cards[0].getAttribute('data-entry-id')).toBe('dbc');
    expect(cards[0].textContent).toContain('Import DBC');
    expect(cards[0].textContent).toContain('Create a project from CAN or CAN FD databases');

    // One-click when no DBC inputs opens picker directly; user cancel preserves state with zero error/inspect
    native.open.mockResolvedValueOnce(null);
    await act(async () => {
      fireEvent.click(cards[0]);
    });
    expect(native.open).toHaveBeenCalledTimes(1);
    expect(controller.source).toBe('dbc');
    expect(controller.dbcChannels).toEqual([]);
    expect(controller.notice).toBeNull();
    expect(inspectSpy).not.toHaveBeenCalled();

    // Once DBC inputs exist, clicking DBC card focuses form without re-opening picker
    act(() => {
      controller.setDbcChannelsFromText('/inputs/existing.dbc');
    });
    await act(async () => {
      fireEvent.click(cards[0]);
    });
    expect(native.open).toHaveBeenCalledTimes(1);
    expect(controller.dbcChannels).toHaveLength(1);

    // SourceEntry.css enforces compact 1080px height budget, 1.2fr/1fr body split, <760px stack, and 3-row scroll
    const css = readFileSync('src/features/project/SourceEntry.css', 'utf8');
    expect(css).toContain('grid-template-columns: 180px minmax(0, 1fr);');
    expect(css).toContain('grid-template-columns: minmax(0, 1.2fr) minmax(280px, 1fr);');
    expect(css).toContain('@container welcome-content (max-width: 759px)');
    expect(css).toMatch(/\.dbc-channel-list\s*\{[^}]*max-height:\s*138px;/);
  });
});

describe('Issue #1324 Slice 1 · S1-02: File picker and drag-drop share identical auto-inspect and form state', () => {
  test('S1-02: chooseDbcFiles and handleExternalOpen(dbc) produce identical channels, nodes, and direction counts', async () => {
    previewLanguage('en');
    const inspection = makeDualChannelInspection();
    const inspectPayloads = [];
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return baseCapabilities;
      if (command === 'inspect_dbc_import') {
        inspectPayloads.push(args);
        return { value: inspection, capabilities: baseCapabilities, inputFingerprint: 'fp-1324-1' };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    let controller;
    function Harness() {
      controller = useWorkbench();
      return React.createElement(SourceEntry, { controller, logo: '/logo.png' });
    }

    render(React.createElement(Harness));
    await waitFor(() => expect(controller.capabilities).not.toBeNull());

    const paths = ['/inputs/chassis1.dbc', '/inputs/chassis2.dbc'];
    native.open.mockResolvedValueOnce(paths);
    await act(async () => {
      await controller.chooseDbcFiles();
    });
    await waitFor(() => expect(controller.dbcInspection).not.toBeNull());
    const fromPicker = {
      channels: controller.dbcChannels,
      pathText: controller.dbcPathText,
      nodes: controller.dbcInspection.nodes,
      rxMessages: controller.dbcInspection.rxMessages,
      txMessages: controller.dbcInspection.txMessages,
      rxSignals: controller.dbcInspection.rxSignals,
      txSignals: controller.dbcInspection.txSignals,
    };

    // Reset and trigger via drag-drop external open
    await act(async () => {
      await controller.handleExternalOpen({ kind: 'dbc', paths });
    });
    await waitFor(() => expect(controller.dbcInspection).not.toBeNull());
    const fromDrop = {
      channels: controller.dbcChannels,
      pathText: controller.dbcPathText,
      nodes: controller.dbcInspection.nodes,
      rxMessages: controller.dbcInspection.rxMessages,
      txMessages: controller.dbcInspection.txMessages,
      rxSignals: controller.dbcInspection.rxSignals,
      txSignals: controller.dbcInspection.txSignals,
    };

    expect(fromDrop).toEqual(fromPicker);
    expect(inspectPayloads).toHaveLength(2);
    expect(inspectPayloads[0].channels).toEqual(inspectPayloads[1].channels);
    expect(inspectPayloads[0].ecuNode).toBeNull();
    expect(inspectPayloads[1].ecuNode).toBeNull();
  });
});

describe('Issue #1324 Slice 1 · S1-03: Node state guards & A->B rapid switch race protection', () => {
  test('S1-03: no-node blocks, single-node waits for direction stats, multi-node never guesses, and late A response never overwrites B', async () => {
    previewLanguage('en');

    const deferred = {};
    const makeDeferred = (key) =>
      new Promise((resolve) => {
        deferred[key] = resolve;
      });

    let inspectScenario = 'none';
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return baseCapabilities;
      if (command === 'inspect_dbc_import') {
        if (inspectScenario === 'none') {
          return {
            value: {
              ...makeDualChannelInspection(),
              nodes: [],
              selectedEcuNode: null,
              rxMessages: 0,
              txMessages: 0,
              rxSignals: 0,
              txSignals: 0,
              canImport: false,
            },
            capabilities: baseCapabilities,
            inputFingerprint: 'fp-1324-1',
          };
        }
        if (inspectScenario === 'single') {
          if (!args.ecuNode) {
            return {
              value: {
                ...makeDualChannelInspection(),
                nodes: ['SoloEcu'],
                selectedEcuNode: null,
                rxMessages: 0,
                txMessages: 0,
                rxSignals: 0,
                txSignals: 0,
                canImport: false,
              },
              capabilities: baseCapabilities,
              inputFingerprint: 'fp-1324-1',
            };
          }
          return await makeDeferred('singleStats');
        }
        if (inspectScenario === 'multi') {
          if (!args.ecuNode) {
            return {
              value: {
                ...makeDualChannelInspection(),
                nodes: ['NodeA', 'NodeB'],
                selectedEcuNode: null,
                rxMessages: 0,
                txMessages: 0,
                rxSignals: 0,
                txSignals: 0,
                canImport: false,
              },
              capabilities: baseCapabilities,
              inputFingerprint: 'fp-1324-1',
            };
          }
          if (args.ecuNode === 'NodeA') return await makeDeferred('nodeA');
          if (args.ecuNode === 'NodeB') return await makeDeferred('nodeB');
        }
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    let controller;
    function Harness() {
      controller = useWorkbench();
      return React.createElement(SourceEntry, { controller, logo: '/logo.png' });
    }

    const view = render(React.createElement(Harness));
    await waitFor(() => expect(controller.capabilities).not.toBeNull());

    // 1. No ECU nodes -> blocked with explicit diagnostic
    inspectScenario = 'none';
    native.open.mockResolvedValueOnce(['/inputs/empty_nodes.dbc']);
    await act(async () => {
      await controller.chooseDbcFiles();
    });
    await waitFor(() => expect(controller.dbcInspection?.nodes).toEqual([]));
    expect(view.getByTestId('dbc-no-nodes-diagnostic').textContent).toContain('No ECU nodes found');
    expect(view.getByTestId('dbc-preview-project-btn').disabled).toBe(true);

    // 2. Single ECU node -> waits for direction stats before committing dbcInspection
    inspectScenario = 'single';
    native.open.mockResolvedValueOnce(['/inputs/solo.dbc']);
    let singlePromise;
    act(() => {
      singlePromise = controller.chooseDbcFiles();
    });
    await waitFor(() => expect(deferred.singleStats).toBeTypeOf('function'));
    // Directionless initial pass must NOT be committed while single-node stats are still pending
    expect(controller.dbcInspection).toBeNull();
    await act(async () => {
      deferred.singleStats({
        value: {
          ...makeDualChannelInspection(),
          nodes: ['SoloEcu'],
          selectedEcuNode: 'SoloEcu',
          rxMessages: 3,
          txMessages: 2,
          rxSignals: 7,
          txSignals: 4,
          canImport: true,
        },
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-1',
      });
      await singlePromise;
    });
    expect(controller.dbcEcuNode).toBe('SoloEcu');
    expect(controller.dbcInspection?.rxMessages).toBe(3);
    expect(controller.dbcInspection?.rxSignals).toBe(7);

    // 3. Multi-node -> NEVER guesses first node
    inspectScenario = 'multi';
    native.open.mockResolvedValueOnce(['/inputs/multi.dbc']);
    await act(async () => {
      await controller.chooseDbcFiles();
    });
    expect(controller.dbcEcuNode).toBe('');
    expect(controller.dbcInspection?.nodes).toEqual(['NodeA', 'NodeB']);

    // 4. Rapid A -> B switch: B finishes first, late A resolves afterwards and MUST NOT overwrite B
    let switchA;
    let switchB;
    act(() => {
      switchA = controller.selectDbcEcuNode('NodeA');
      switchB = controller.selectDbcEcuNode('NodeB');
    });
    await waitFor(() => expect(deferred.nodeA).toBeTypeOf('function'));
    await waitFor(() => expect(deferred.nodeB).toBeTypeOf('function'));

    await act(async () => {
      deferred.nodeB({
        value: {
          ...makeDualChannelInspection(),
          nodes: ['NodeA', 'NodeB'],
          selectedEcuNode: 'NodeB',
          rxMessages: 5,
          txMessages: 1,
          rxSignals: 9,
          txSignals: 2,
          canImport: true,
        },
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-1',
      });
      await switchB;
    });
    expect(controller.dbcEcuNode).toBe('NodeB');
    expect(controller.dbcInspection?.rxSignals).toBe(9);

    // Now late NodeA resolves
    await act(async () => {
      deferred.nodeA({
        value: {
          ...makeDualChannelInspection(),
          nodes: ['NodeA', 'NodeB'],
          selectedEcuNode: 'NodeA',
          rxMessages: 1,
          txMessages: 4,
          rxSignals: 1,
          txSignals: 8,
          canImport: true,
        },
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-1',
      });
      await switchA;
    });
    // NodeB MUST stay intact!
    expect(controller.dbcEcuNode).toBe('NodeB');
    expect(controller.dbcInspection?.selectedEcuNode).toBe('NodeB');
    expect(controller.dbcInspection?.rxSignals).toBe(9);
  });
});

describe('Issue #1324 Slice 1 · S1-04: Dual-channel same-name same-CAN-ID VehicleSpeed exact handoff & port assembly link', () => {
  test('S1-04: selecting Chassis2 VehicleSpeed in blueprint lands on Chassis2 frame/signal in CommunicationView and exposes View port assembly action', async () => {
    previewLanguage('en');
    const inspection = makeDualChannelInspection();
    const extractXml = makeDualChannelExtractXml();
    const dualProjection = makeDualChannelProjection();
    let opened = false;

    const previewPayload = {
      request: {
        directory: '/work/DualCanProject',
        name: 'DualCanProject',
        ecuNode: 'BodyEcu',
        channels: [
          { channelName: 'Chassis1', path: '/inputs/Chassis1.dbc' },
          { channelName: 'Chassis2', path: '/inputs/Chassis2.dbc' },
        ],
        encoding: null,
      },
      inspection,
      project: {
        directory: '/work/DualCanProject',
        name: 'DualCanProject',
        templateId: 'dbc-import',
        files: [
          { path: 'extract.arxml', contents: extractXml },
          { path: 'DualCanProject.autra', contents: '{}' },
        ],
        acceptedExtensionDefinitions: [],
      },
    };

    const reply = (value, reqFp = 'fp-1324-1') => ({
      value,
      capabilities: {
        ...baseCapabilities,
        hasWorkspace: opened,
        fingerprint: opened ? 'fp-1324-dual' : 'fp-1324-1',
      },
      inputFingerprint: reqFp,
    });

    native.invoke.mockImplementation(async (command, args) => {
      const reqFp = args?.fingerprint ?? (opened ? 'fp-1324-dual' : 'fp-1324-1');
      if (command === 'workbench_capabilities')
        return {
          ...baseCapabilities,
          hasWorkspace: opened,
          fingerprint: opened ? 'fp-1324-dual' : 'fp-1324-1',
        };
      if (command === 'inspect_dbc_import') return reply(inspection, reqFp);
      if (command === 'preview_dbc_project_creation') return reply(previewPayload, reqFp);
      if (command === 'create_dbc_project_previewed') {
        opened = true;
        return reply(
          {
            integrationCandidate: true,
            applicationInitialized: false,
            name: 'DualCanProject',
            dirty: false,
            files: [],
            issues: [],
          },
          reqFp,
        );
      }
      if (command === 'project_projection') return reply(dualProjection, reqFp);
      if (command === 'read_project_source') return reply(extractXml, reqFp);
      if (command === 'inspect_integration') {
        return reply(
          {
            profile: 'singlecore-ecu-v1',
            diagnostics: [],
            description: null,
          },
          reqFp,
        );
      }
      if (command === 'gateway_projection') {
        return reply(
          { inputFingerprint: 'fp-1324-dual', pdurRoutes: [], comMappings: [], otherRoutes: [] },
          reqFp,
        );
      }
      if (command === 'lin_communication_projection') {
        return reply({ inputFingerprint: 'fp-1324-dual', channels: [] }, reqFp);
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    let controller;
    function Harness() {
      controller = useWorkbench();
      return React.createElement(
        React.Fragment,
        null,
        !controller.workspace
          ? React.createElement(SourceEntry, { controller, logo: '/logo.png' })
          : controller.activeDocument.kind === 'communication'
            ? React.createElement(CommunicationView, { controller })
            : React.createElement(ArchitectureCanvas, { controller }),
        React.createElement(PreviewDialogs, { controller }),
      );
    }

    const view = render(React.createElement(Harness));
    await waitFor(() => expect(controller.capabilities).not.toBeNull());

    native.open.mockResolvedValueOnce(['/inputs/Chassis1.dbc', '/inputs/Chassis2.dbc']);
    await act(async () => {
      await controller.chooseDbcFiles();
    });
    await waitFor(() => expect(controller.dbcInspection).not.toBeNull());

    act(() => {
      controller.setProjectName('DualCanProject');
      controller.setProjectDirectory('/work/DualCanProject');
    });

    await act(async () => {
      fireEvent.click(view.getByTestId('dbc-preview-project-btn'));
    });
    await waitFor(() => expect(controller.dbcProjectPreview).not.toBeNull());

    const dialog = within(view.getByRole('dialog'));
    // Defaults to Project overview tab (NOT raw XML files)
    expect(dialog.getByTestId('dbc-preview-tab-overview').getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(dialog.getByTestId('dbc-blueprint-overview')).toBeTruthy();

    // Never auto-selects first row or *Speed* signal by default
    expect(controller.dbcSelectedRxSignal).toBeNull();
    const initialRows = dialog.getAllByTestId('dbc-blueprint-rx-row');
    expect(initialRows).toHaveLength(2);
    expect(initialRows.every((row) => row.getAttribute('aria-selected') === 'false')).toBe(true);
    // Unsupported and Tx signals must NOT appear in Rx candidate list
    expect(dialog.queryByText('UnsupportedFloatSig')).toBeNull();
    expect(dialog.queryByText('DoorStateTx')).toBeNull();

    // Search by hex CAN ID 0x100 keeps both channels' VehicleSpeed; pick Chassis2's VehicleSpeed
    fireEvent.change(dialog.getByTestId('dbc-blueprint-rx-search'), {
      target: { value: '0x100' },
    });
    const ch2Row = dialog
      .getAllByTestId('dbc-blueprint-rx-row')
      .find((el) => el.dataset.rxChannel === 'Chassis2' && el.dataset.rxSignal === 'VehicleSpeed');
    expect(ch2Row).toBeTruthy();
    fireEvent.click(ch2Row);
    expect(controller.dbcSelectedRxSignal?.channelName).toBe('Chassis2');
    expect(dialog.getByTestId('dbc-blueprint-selected-hint').textContent).toContain('Chassis2');

    // Switching to Project files tab preserves full XML preview
    fireEvent.click(dialog.getByTestId('dbc-preview-tab-files'));
    expect(dialog.getByLabelText(translate('workflow.project.snapshot')).textContent).toContain(
      'VehicleSpeed_2Signal',
    );
    fireEvent.click(dialog.getByTestId('dbc-preview-tab-overview'));

    // Confirm create -> resolves exact Chassis2 object identity in created projection
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: translate('action.confirmCreate') }));
    });
    await waitFor(() => expect(controller.activeDocument.kind).toBe('communication'));
    await waitFor(() =>
      expect(controller.commFocus).toMatchObject({
        frameId: 'canif-rx-ch2-speed',
        signalId: 'com-sig-ch2-speed',
        subTab: 'matrix',
      }),
    );
    // Verify the active channel tab in CommunicationView is Chassis2 (never Chassis1)
    await waitFor(() => {
      const selectedChannelTab = view.container.querySelector('[role="tab"][aria-selected="true"]');
      expect(selectedChannelTab?.textContent).toContain('Chassis2');
    });

    // Selected Rx signal exposes "Connect to SWC" (Slice 4) and "View port assembly" actions
    const connectSwcBtn = await view.findByTestId('comm-rx-connect-to-swc');
    expect(connectSwcBtn.textContent).toContain('Connect to SWC');
    const portAssemblyBtn = await view.findByTestId('comm-rx-view-port-assembly');
    expect(portAssemblyBtn.textContent).toContain('View port assembly');
    fireEvent.click(portAssemblyBtn);
    await waitFor(() => expect(controller.activeDocument.kind).toBe('scheduling'));
    expect(controller.schedFocus?.tab).toBe('assembly');
  });

  test('S1-04 ambiguity guard: never silently falls back to first candidate when channel/signal cannot be uniquely matched', () => {
    const projection = makeDualChannelProjection();
    const outcome = resolveDbcRxSignalInProjection(
      {
        channelName: 'UnknownChannel',
        channelSourceId: 'dbc:channel:UnknownChannel',
        messageName: 'SpeedFrame',
        messageSourceId: 'dbc:frame:UnknownChannel:std:0x100',
        canId: 0x100,
        extended: false,
        signalName: 'VehicleSpeed',
        signalSourceId: 'dbc:signal:UnknownChannel:std:0x100:VehicleSpeed',
        startBit: 0,
        bitLength: 16,
      },
      projection,
      null,
      null,
    );
    expect(outcome.status).toBe('ambiguous');
    expect(outcome.candidates.length).toBe(2);
  });
});

describe('Issue #1324 Slice 1 · S1-05: Pure Tx creation, unsupported/tx exclusion, and live input invalidation', () => {
  test('S1-05: pure Tx project creates without Rx selection and lands on Architecture with comm handoff; input mutation invalidates open blueprint & Rx selection', async () => {
    previewLanguage('en');
    const pureTxInspection = {
      nodes: ['TxOnlyEcu'],
      selectedEcuNode: 'TxOnlyEcu',
      ecuTxPeriodMs: 10,
      channels: [
        {
          channelName: 'Powertrain',
          sourceId: 'dbc:channel:Powertrain',
          fileName: 'powertrain.dbc',
          detectedEncoding: 'utf-8',
          nominalBitrate: 500000,
          fdEnabled: false,
          dataBitrate: null,
          nodes: ['TxOnlyEcu'],
          totalMessages: 1,
          rxMessages: 0,
          txMessages: 1,
          rxSignals: 0,
          txSignals: 2,
          messages: [
            {
              name: 'EngineTx',
              sourceId: 'dbc:frame:Powertrain:std:0x300',
              canId: 0x300,
              extended: false,
              fd: false,
              dlc: 8,
              transmitter: 'TxOnlyEcu',
              direction: 'tx',
              cycleTimeMs: 10,
              mappedSignalCount: 2,
              totalSignalCount: 2,
              signals: [
                {
                  name: 'EngineRpm',
                  sourceId: 'dbc:signal:Powertrain:std:0x300:EngineRpm',
                  direction: 'tx',
                  startBit: 0,
                  bitLength: 16,
                  bigEndian: false,
                  signed: false,
                  nativeType: 'uint16',
                  factor: 1,
                  offset: 0,
                  unit: 'rpm',
                  timeoutMs: null,
                  supported: true,
                },
              ],
            },
          ],
        },
      ],
      totalMessages: 1,
      totalSignals: 1,
      importedSignalCount: 1,
      skippedSignalCount: 0,
      rxMessages: 0,
      txMessages: 1,
      rxSignals: 0,
      txSignals: 1,
      unsupportedItems: [],
      conflicts: [],
      canImport: true,
    };

    // Pure helper check: Tx and unsupported signals are excluded
    expect(collectDbcBlueprintRxCandidates(pureTxInspection)).toEqual([]);
    const dualCandidates = collectDbcBlueprintRxCandidates(makeDualChannelInspection());
    expect(dualCandidates.every((c) => c.signalName === 'VehicleSpeed')).toBe(true);
    expect(dualCandidates).toHaveLength(2);

    let opened = false;
    const txPreview = {
      request: {
        directory: '/work/TxOnlyProj',
        name: 'TxOnlyProj',
        ecuNode: 'TxOnlyEcu',
        channels: [{ channelName: 'Powertrain', path: '/inputs/Powertrain.dbc' }],
        encoding: null,
      },
      inspection: pureTxInspection,
      project: {
        directory: '/work/TxOnlyProj',
        name: 'TxOnlyProj',
        templateId: 'dbc-import',
        files: [{ path: 'TxOnlyProj.autra', contents: '{}' }],
        acceptedExtensionDefinitions: [],
      },
    };
    const reply = (value) => ({
      value,
      capabilities: { ...baseCapabilities, hasWorkspace: opened },
      inputFingerprint: 'fp-1324-1',
    });

    native.invoke.mockImplementation(async (command) => {
      if (command === 'workbench_capabilities')
        return { ...baseCapabilities, hasWorkspace: opened };
      if (command === 'inspect_dbc_import') return reply(pureTxInspection);
      if (command === 'preview_dbc_project_creation') return reply(txPreview);
      if (command === 'create_dbc_project_previewed') {
        opened = true;
        return reply({
          integrationCandidate: true,
          applicationInitialized: false,
          name: 'TxOnlyProj',
          dirty: false,
          files: [],
          issues: [],
        });
      }
      if (command === 'project_projection') {
        return reply({
          workspaceEpoch: 'e-tx',
          inputFingerprint: 'fp-1324-1',
          definitionFingerprint: 'defs-1',
          release: 'R24-11',
          profile: 'singlecore-ecu-v1',
          projectPath: '/work/TxOnlyProj',
          dirty: false,
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          issues: [],
          capabilities: [],
          referenceCandidates: [],
          instanceDefinitions: [],
          extensionDefinitions: [],
        });
      }
      if (command === 'inspect_integration') {
        return reply({ profile: 'singlecore-ecu-v1', diagnostics: [], description: null });
      }
      if (command === 'assembly_projection') {
        return reply({
          inputFingerprint: 'fp-1324-1',
          compositions: [],
          componentTypes: [],
          instances: [],
          connectors: [],
        });
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    let controller;
    function Harness() {
      controller = useWorkbench();
      return React.createElement(
        React.Fragment,
        null,
        !controller.workspace
          ? React.createElement(SourceEntry, { controller, logo: '/logo.png' })
          : React.createElement(ArchitectureCanvas, { controller }),
        React.createElement(PreviewDialogs, { controller }),
      );
    }

    const view = render(React.createElement(Harness));
    await waitFor(() => expect(controller.capabilities).not.toBeNull());

    native.open.mockResolvedValueOnce(['/inputs/Powertrain.dbc']);
    await act(async () => {
      await controller.chooseDbcFiles();
    });
    act(() => {
      controller.setProjectName('TxOnlyProj');
      controller.setProjectDirectory('/work/TxOnlyProj');
    });

    // Open preview -> simulate stale invalidation when channel name changes
    await act(async () => {
      fireEvent.click(view.getByTestId('dbc-preview-project-btn'));
    });
    await waitFor(() => expect(controller.dbcProjectPreview).not.toBeNull());
    act(() => {
      controller.setDbcSelectedRxSignal({
        channelName: 'StaleCh',
        channelSourceId: 'dbc:channel:StaleCh',
        messageName: 'StaleFrame',
        messageSourceId: 'dbc:frame:StaleCh:std:0x1',
        canId: 1,
        extended: false,
        signalName: 'StaleSig',
        signalSourceId: 'dbc:signal:StaleCh:std:0x1:StaleSig',
        startBit: 0,
        bitLength: 8,
      });
    });
    expect(controller.dbcSelectedRxSignal).not.toBeNull();
    act(() => {
      controller.updateDbcChannelName(0, 'PowertrainRenamed');
    });
    expect(controller.dbcProjectPreview).toBeNull();
    expect(controller.projectPreview).toBeNull();
    expect(controller.dbcSelectedRxSignal).toBeNull();

    // Restore valid channel name, re-inspect, preview pure Tx project and create with no Rx selected
    act(() => {
      controller.updateDbcChannelName(0, 'Powertrain');
    });
    await act(async () => {
      await controller.inspectDbcImport();
    });
    await act(async () => {
      fireEvent.click(view.getByTestId('dbc-preview-project-btn'));
    });
    await waitFor(() => expect(controller.dbcProjectPreview).not.toBeNull());

    const dialog = within(view.getByRole('dialog'));
    expect(dialog.getByTestId('dbc-blueprint-rx-empty')).toBeTruthy();
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: translate('action.confirmCreate') }));
    });
    await waitFor(() => expect(controller.workspace?.name).toBe('TxOnlyProj'));
    expect(controller.activeDocument.kind).toBe('architecture');
    await waitFor(() => expect(controller.dbcPostCreateHandoff?.kind).toBe('no-rx-selected'));

    // Architecture shows compact comm handoff banner
    const handoffBtn = await view.findByTestId('arch-dbc-open-comm-btn');
    fireEvent.click(handoffBtn);
    expect(controller.activeDocument.kind).toBe('communication');
  });

  test('renders ambiguous Rx handoff banner in CommunicationView without silently selecting any signal', () => {
    previewLanguage('en');
    const c = withCommands(
      mockController({
        workspace: {
          integrationCandidate: true,
          applicationInitialized: false,
          name: 'DualCanProject',
          dirty: false,
          files: [],
          issues: [],
        },
        projection: makeDualChannelProjection(),
        projectionStatus: 'ready',
        capabilities: mockCapabilities({ hasWorkspace: true }),
        dbcPostCreateHandoff: {
          kind: 'ambiguous-rx',
          selected: {
            channelName: 'Chassis2',
            channelSourceId: 'dbc:channel:Chassis2',
            messageName: 'SpeedFrame',
            messageSourceId: 'dbc:frame:Chassis2:std:0x100',
            canId: 0x100,
            extended: false,
            signalName: 'VehicleSpeed',
            signalSourceId: 'dbc:signal:Chassis2:std:0x100:VehicleSpeed',
            startBit: 0,
            bitLength: 16,
          },
          candidates: [
            {
              channelId: 'Chassis1',
              channelName: 'Chassis1',
              frameId: 'canif-rx-ch1-speed',
              frameName: 'SpeedFramePdu',
              canIdDisplay: '0x100',
              signalId: 'com-sig-ch1-speed',
              signalName: 'VehicleSpeed',
              startBit: 0,
              bitLength: 16,
            },
            {
              channelId: 'Chassis2',
              channelName: 'Chassis2',
              frameId: 'canif-rx-ch2-speed',
              frameName: 'SpeedFrame_2Pdu',
              canIdDisplay: '0x100',
              signalId: 'com-sig-ch2-speed',
              signalName: 'VehicleSpeed_2',
              startBit: 0,
              bitLength: 16,
            },
          ],
        },
      }),
    );

    const view = render(React.createElement(CommunicationView, { controller: c }));
    const banner = view.getByTestId('comm-dbc-ambiguous-banner');
    expect(banner.textContent).toContain('Select the matching project signal');
    const choices = within(view.getByTestId('comm-dbc-ambiguous-candidates')).getAllByRole(
      'button',
    );
    expect(choices).toHaveLength(2);
    fireEvent.click(choices[1]);
    expect(c.setDbcPostCreateHandoff).toHaveBeenCalledWith(null);
    expect(c.focusCommunication).toHaveBeenCalledWith({
      channel: 'Chassis2',
      frameId: 'canif-rx-ch2-speed',
      signalId: 'com-sig-ch2-speed',
      subTab: 'matrix',
    });
  });
});
