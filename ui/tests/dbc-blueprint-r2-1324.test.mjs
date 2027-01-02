// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { useWorkbench } from '../src/app/useWorkbench';
import { CommunicationView } from '../src/features/views/CommunicationView';
import {
  extractDbcSourceIdIndex,
  resolveDbcRxSignalInProjection,
} from '../src/features/project/dbcDialogHelpers';
import { buildCommunicationModel } from '../src/features/views/model/communication';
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
  fingerprint: 'fp-1324-r2',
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
  recentProjects: [],
  actions: ['open', 'create', 'edit', 'save'].map((action) => ({
    action,
    available: true,
    reason: null,
  })),
  verificationMode: false,
};

function makeField(objectId, definitionId, value, refPath = null, targetObjectId = null) {
  return {
    fieldId: `${objectId}:${definitionId}`,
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

/**
 * Builds a dual-channel projection matching real Rust `core/src/dbc/import/` output when
 * two DBC channels are named `Bus-A` and `Bus_A`, producing clusters `Bus_A` and `Bus_A_2`
 * with identical CAN ID `0x100`, frame `SpeedFrame`, and Rx signal `VehicleSpeed`.
 */
function makeBusACollisionProjection() {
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
        `/Configuration/EcuC/Config/Pdus/${frameBase}Pdu`,
        '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      ),
      obj(
        canIfRxId,
        frameBase,
        `/Configuration/CanIf/CanIfInitCfg/${frameBase}`,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      ),
      obj(
        comIpduId,
        `${frameBase}Pdu`,
        `/Configuration/Com/ComConfig/${frameBase}Pdu`,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      ),
      obj(
        comSigId,
        sigName,
        `/Configuration/Com/ComConfig/${sigName}`,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      ),
    );

    fields.push(
      makeField(
        ecucPduId,
        '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength',
        8,
      ),
      makeField(
        ecucPduId,
        '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef',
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
        `/Configuration/EcuC/Config/Pdus/${frameBase}Pdu`,
        ecucPduId,
      ),
      makeField(
        comIpduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
        '',
        `/Configuration/EcuC/Config/Pdus/${frameBase}Pdu`,
        ecucPduId,
      ),
      makeField(
        comIpduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
        '',
        `/Configuration/Com/ComConfig/${sigName}`,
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

  // Channel 0 ("Bus-A") -> sanitized cluster "Bus_A"; Channel 1 ("Bus_A") -> disambiguated "Bus_A_2"
  addChannel(0, 'Bus_A', '', 'STANDARD_CAN');
  addChannel(1, 'Bus_A_2', '_2', 'STANDARD_CAN');

  return {
    workspaceEpoch: 'e-bus-a',
    inputFingerprint: 'fp-bus-a',
    definitionFingerprint: 'defs-1',
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/work/BusACollision',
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

function makeRealRustBusACollisionExtractXml() {
  // Mirrors `core/src/dbc/import/extract.rs` & `core/src/dbc/import.rs:admin_data_block`:
  // `<SDG GID="DbcSource"><SD GID="sourceId">...</SD></SDG>` with `<I-SIGNAL-I-PDU>` and
  // `<I-SIGNAL-GROUP>` siblings adjacent to `<I-SIGNAL>`.
  return `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <CAN-CLUSTER>
          <SHORT-NAME>Bus_A</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:channel:Bus-A</SD>
                <SD GID="channelName">Bus-A</SD>
                <SD GID="fileName">bus-a.dbc</SD>
                <SD GID="nodes">BodyEcu,Gateway</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
          <CAN-CLUSTER-VARIANTS>
            <CAN-CLUSTER-CONDITIONAL>
              <PHYSICAL-CHANNELS>
                <CAN-PHYSICAL-CHANNEL>
                  <SHORT-NAME>Channel</SHORT-NAME>
                </CAN-PHYSICAL-CHANNEL>
              </PHYSICAL-CHANNELS>
            </CAN-CLUSTER-CONDITIONAL>
          </CAN-CLUSTER-VARIANTS>
        </CAN-CLUSTER>
        <CAN-CLUSTER>
          <SHORT-NAME>Bus_A_2</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:channel:Bus_A</SD>
                <SD GID="channelName">Bus_A</SD>
                <SD GID="fileName">bus_a.dbc</SD>
                <SD GID="nodes">BodyEcu,Gateway</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </CAN-CLUSTER>
        <I-SIGNAL-I-PDU>
          <SHORT-NAME>DecoyPrecedingPdu</SHORT-NAME>
          <LENGTH>8</LENGTH>
        </I-SIGNAL-I-PDU>
        <I-SIGNAL>
          <SHORT-NAME>VehicleSpeedSignal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:signal:Bus-A:std:0x100:VehicleSpeed</SD>
                <SD GID="signalName">VehicleSpeed</SD>
                <SD GID="factor">0.01</SD>
                <SD GID="offset">0</SD>
                <SD GID="unit">km/h</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
          <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/VehicleSpeedSystemSignal</SYSTEM-SIGNAL-REF>
        </I-SIGNAL>
        <CAN-FRAME>
          <SHORT-NAME>SpeedFrameFrame</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:frame:Bus-A:std:0x100</SD>
                <SD GID="messageName">SpeedFrame</SD>
                <SD GID="transmitter">Gateway</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </CAN-FRAME>
        <I-SIGNAL-I-PDU>
          <SHORT-NAME>SpeedFramePdu</SHORT-NAME>
          <LENGTH>8</LENGTH>
        </I-SIGNAL-I-PDU>
        <I-SIGNAL-GROUP>
          <SHORT-NAME>UnusedGroup</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:group:Bus_A:std:0x100:Unused</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL-GROUP>
        <I-SIGNAL>
          <SHORT-NAME>VehicleSpeed_2Signal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:signal:Bus_A:std:0x100:VehicleSpeed</SD>
                <SD GID="signalName">VehicleSpeed</SD>
                <SD GID="factor">0.01</SD>
                <SD GID="offset">0</SD>
                <SD GID="unit">km/h</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
          <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/VehicleSpeed_2SystemSignal</SYSTEM-SIGNAL-REF>
        </I-SIGNAL>
        <CAN-FRAME>
          <SHORT-NAME>SpeedFrame_2Frame</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:frame:Bus_A:std:0x100</SD>
                <SD GID="messageName">SpeedFrame</SD>
                <SD GID="transmitter">Gateway</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </CAN-FRAME>
        <I-SIGNAL-I-PDU>
          <SHORT-NAME>SpeedFrame_2Pdu</SHORT-NAME>
          <LENGTH>8</LENGTH>
        </I-SIGNAL-I-PDU>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;
}

function makeInspectionForNode(node, overrides = {}) {
  return {
    nodes: ['NodeA', 'NodeB'],
    selectedEcuNode: node,
    ecuTxPeriodMs: 20,
    channels: [
      {
        channelName: 'MainCan',
        sourceId: 'dbc:channel:MainCan',
        fileName: 'main.dbc',
        detectedEncoding: 'utf-8',
        nominalBitrate: 500000,
        fdEnabled: false,
        dataBitrate: null,
        nodes: ['NodeA', 'NodeB'],
        totalMessages: 2,
        rxMessages: node === 'NodeB' ? 5 : 1,
        txMessages: node === 'NodeB' ? 1 : 4,
        rxSignals: node === 'NodeB' ? 9 : 2,
        txSignals: node === 'NodeB' ? 2 : 7,
        messages: [],
      },
    ],
    totalMessages: 2,
    totalSignals: 9,
    importedSignalCount: 9,
    skippedSignalCount: 0,
    rxMessages: node === 'NodeB' ? 5 : 1,
    txMessages: node === 'NodeB' ? 1 : 4,
    rxSignals: node === 'NodeB' ? 9 : 2,
    txSignals: node === 'NodeB' ? 2 : 7,
    unsupportedItems: [],
    conflicts: [],
    canImport: Boolean(node),
    ...overrides,
  };
}

describe('PR #1365 R2 · P1-01: Real Rust DbcSource XML contract, strict tag boundaries, and Bus-A vs Bus_A disambiguation', () => {
  test('extracts DbcSource sourceIds without bleeding across <I-SIGNAL-I-PDU> or <I-SIGNAL-GROUP>, and rejects fake autra:dbc GID', () => {
    const realXml = makeRealRustBusACollisionExtractXml();
    const idx = extractDbcSourceIdIndex(realXml);
    expect(idx.clusterShortBySourceId.get('dbc:channel:Bus-A')).toBe('Bus_A');
    expect(idx.clusterShortBySourceId.get('dbc:channel:Bus_A')).toBe('Bus_A_2');
    expect(idx.frameShortBySourceId.get('dbc:frame:Bus-A:std:0x100')).toBe('SpeedFrameFrame');
    expect(idx.frameShortBySourceId.get('dbc:frame:Bus_A:std:0x100')).toBe('SpeedFrame_2Frame');
    // Must map to exact <I-SIGNAL> SHORT-NAMEs, NEVER to preceding <I-SIGNAL-I-PDU> or <I-SIGNAL-GROUP>
    expect(idx.signalShortBySourceId.get('dbc:signal:Bus-A:std:0x100:VehicleSpeed')).toBe(
      'VehicleSpeedSignal',
    );
    expect(idx.signalShortBySourceId.get('dbc:signal:Bus_A:std:0x100:VehicleSpeed')).toBe(
      'VehicleSpeed_2Signal',
    );
    expect(idx.signalShortBySourceId.has('dbc:group:Bus_A:std:0x100:Unused')).toBe(false);

    // Fake legacy GID="autra:dbc" must yield zero mappings
    const fakeXml = realXml.replaceAll('GID="DbcSource"', 'GID="autra:dbc"');
    const fakeIdx = extractDbcSourceIdIndex(fakeXml);
    expect(fakeIdx.clusterShortBySourceId.size).toBe(0);
    expect(fakeIdx.frameShortBySourceId.size).toBe(0);
    expect(fakeIdx.signalShortBySourceId.size).toBe(0);
  });

  test('Bus-A vs Bus_A dual-channel same-CAN-ID VehicleSpeed lands precisely on Bus_A_2 when selecting channel 2, and falls back to ambiguous when provenance is missing', () => {
    const projection = makeBusACollisionProjection();
    const realXml = makeRealRustBusACollisionExtractXml();
    const selectSecondChannel = {
      channelName: 'Bus_A',
      channelSourceId: 'dbc:channel:Bus_A',
      messageName: 'SpeedFrame',
      messageSourceId: 'dbc:frame:Bus_A:std:0x100',
      canId: 0x100,
      extended: false,
      signalName: 'VehicleSpeed',
      signalSourceId: 'dbc:signal:Bus_A:std:0x100:VehicleSpeed',
      startBit: 0,
      bitLength: 16,
    };

    const resolved = resolveDbcRxSignalInProjection(selectSecondChannel, projection, null, realXml);
    const comm = buildCommunicationModel(projection, null, [], new Map(), null);
    const busA2Channel = comm.channels.find((ch) => ch.name === 'Bus_A_2');
    expect(busA2Channel).toBeTruthy();
    expect(resolved).toEqual({
      status: 'unique',
      channelId: busA2Channel.id,
      frameId: 'canif-rx-ch2-speed',
      signalId: 'com-sig-ch2-speed',
    });

    // Without extractXml (missing provenance), MUST NOT guess Bus_A (which happens to share
    // channelName "Bus_A" with the first channel's sanitized cluster!) — MUST return ambiguous.
    const withoutExtract = resolveDbcRxSignalInProjection(
      selectSecondChannel,
      projection,
      null,
      null,
    );
    expect(withoutExtract.status).toBe('ambiguous');
    if (withoutExtract.status === 'ambiguous') {
      expect(withoutExtract.candidates).toHaveLength(2);
    }

    // With wrong GID="autra:dbc" (broken provenance), MUST also return ambiguous, never unique.
    const wrongGid = resolveDbcRxSignalInProjection(
      selectSecondChannel,
      projection,
      null,
      realXml.replaceAll('GID="DbcSource"', 'GID="autra:dbc"'),
    );
    expect(wrongGid.status).toBe('ambiguous');
  });
});

describe('PR #1365 R2 · P1-02 & P2-01: Cross-render sequence guard, stale stats hiding, and preview writeback guard', () => {
  test('P1-02: NodeA and NodeB switched in separate act() renders still reject late NodeA response', async () => {
    previewLanguage('en');
    const deferred = {};
    const makeDeferred = (key) =>
      new Promise((resolve) => {
        deferred[key] = resolve;
      });

    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return baseCapabilities;
      if (command === 'inspect_dbc_import') {
        if (!args.ecuNode) {
          return {
            value: makeInspectionForNode(null, { selectedEcuNode: null, canImport: false }),
            capabilities: baseCapabilities,
            inputFingerprint: 'fp-1324-r2',
          };
        }
        if (args.ecuNode === 'NodeA') return await makeDeferred('nodeA');
        if (args.ecuNode === 'NodeB') return await makeDeferred('nodeB');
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

    native.open.mockResolvedValueOnce(['/inputs/multi.dbc']);
    await act(async () => {
      await controller.chooseDbcFiles();
    });
    expect(controller.dbcInspection?.nodes).toEqual(['NodeA', 'NodeB']);

    // Act 1: select NodeA -> triggers real re-render with a new controller/session object
    const controllerBeforeA = controller;
    let switchA;
    await act(async () => {
      switchA = controller.selectDbcEcuNode('NodeA');
    });
    await waitFor(() => expect(deferred.nodeA).toBeTypeOf('function'));
    expect(controller).not.toBe(controllerBeforeA);
    expect(controller.dbcEcuNode).toBe('NodeA');
    expect(controller.dbcInspecting).toBe(true);

    // Act 2 (SEPARATE render!): select NodeB -> must increment the SAME stable ref
    const controllerBeforeB = controller;
    let switchB;
    await act(async () => {
      switchB = controller.selectDbcEcuNode('NodeB');
    });
    await waitFor(() => expect(deferred.nodeB).toBeTypeOf('function'));
    expect(controller).not.toBe(controllerBeforeB);
    expect(controller.dbcEcuNode).toBe('NodeB');

    // NodeB resolves first
    await act(async () => {
      deferred.nodeB({
        value: makeInspectionForNode('NodeB'),
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
      await switchB;
    });
    expect(controller.dbcEcuNode).toBe('NodeB');
    expect(controller.dbcInspection?.selectedEcuNode).toBe('NodeB');
    expect(controller.dbcInspection?.rxSignals).toBe(9);
    expect(controller.dbcInspecting).toBe(false);

    // Late NodeA resolves AFTER NodeB -> MUST be ignored across renders!
    await act(async () => {
      deferred.nodeA({
        value: makeInspectionForNode('NodeA'),
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
      await switchA;
    });
    expect(controller.dbcEcuNode).toBe('NodeB');
    expect(controller.dbcInspection?.selectedEcuNode).toBe('NodeB');
    expect(controller.dbcInspection?.rxSignals).toBe(9);
    expect(controller.dbcInspecting).toBe(false);
  });

  test('P1-02: channel rename, remove, paste paths, and encoding switch invalidate in-flight inspection across renders', async () => {
    previewLanguage('en');
    const pendingInspects = [];
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return baseCapabilities;
      if (command === 'inspect_dbc_import') {
        return await new Promise((resolve) => {
          pendingInspects.push({ args, resolve });
        });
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

    // 1. Rename channel invalidates in-flight inspect
    act(() => {
      controller.setDbcChannelsFromText('/inputs/a.dbc');
    });
    let inflight1;
    await act(async () => {
      inflight1 = controller.inspectDbcImport();
    });
    await waitFor(() => expect(pendingInspects).toHaveLength(1));
    await act(async () => {
      controller.updateDbcChannelName(0, 'RenamedBus');
    });
    await act(async () => {
      pendingInspects[0].resolve({
        value: makeInspectionForNode('NodeA'),
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
      await inflight1;
    });
    expect(controller.dbcInspection).toBeNull();

    // 2. Remove file invalidates in-flight inspect
    let inflight2;
    await act(async () => {
      inflight2 = controller.inspectDbcImport();
    });
    await waitFor(() => expect(pendingInspects).toHaveLength(2));
    await act(async () => {
      controller.removeDbcChannel(0);
    });
    await act(async () => {
      pendingInspects[1].resolve({
        value: makeInspectionForNode('NodeA'),
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
      await inflight2;
    });
    expect(controller.dbcInspection).toBeNull();

    // 3. Paste paths invalidates in-flight inspect
    act(() => {
      controller.setDbcChannelsFromText('/inputs/b.dbc');
    });
    let inflight3;
    await act(async () => {
      inflight3 = controller.inspectDbcImport();
    });
    await waitFor(() => expect(pendingInspects).toHaveLength(3));
    await act(async () => {
      controller.setDbcChannelsFromText('/inputs/c.dbc');
    });
    await act(async () => {
      pendingInspects[2].resolve({
        value: makeInspectionForNode('NodeA'),
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
      await inflight3;
    });
    expect(controller.dbcInspection).toBeNull();

    // 4. Encoding switch invalidates previous inspect
    let inflight4;
    await act(async () => {
      inflight4 = controller.inspectDbcImport();
    });
    await waitFor(() => expect(pendingInspects).toHaveLength(4));
    let inflightEnc;
    await act(async () => {
      inflightEnc = controller.selectDbcEncoding('gb18030');
    });
    await waitFor(() => expect(pendingInspects).toHaveLength(5));
    // Resolve encoding switch first, then resolve stale inspect #4
    await act(async () => {
      pendingInspects[4].resolve({
        value: makeInspectionForNode('NodeB'),
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
      await inflightEnc;
    });
    await act(async () => {
      pendingInspects[3].resolve({
        value: makeInspectionForNode('NodeA'),
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
      await inflight4;
    });
    expect(controller.dbcEncoding).toBe('gb18030');
    expect(controller.dbcInspection?.selectedEcuNode).toBe('NodeB');
  });

  test('P2-01: hides stale NodeA stats and disables Preview during NodeB inspection & after re-inspect failure, and blocks stale preview writeback', async () => {
    previewLanguage('en');
    const deferred = {};
    const makeDeferred = (key) =>
      new Promise((resolve, reject) => {
        deferred[key] = { resolve, reject };
      });

    let inspectMode = 'normal';
    native.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return baseCapabilities;
      if (command === 'inspect_dbc_import') {
        if (!args.ecuNode) {
          return {
            value: makeInspectionForNode(null, { selectedEcuNode: null, canImport: false }),
            capabilities: baseCapabilities,
            inputFingerprint: 'fp-1324-r2',
          };
        }
        if (args.ecuNode === 'NodeA' && inspectMode === 'normal') {
          return {
            value: makeInspectionForNode('NodeA'),
            capabilities: baseCapabilities,
            inputFingerprint: 'fp-1324-r2',
          };
        }
        if (args.ecuNode === 'NodeB') {
          return await makeDeferred('nodeB');
        }
      }
      if (command === 'preview_dbc_project_creation') {
        return await makeDeferred('preview');
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    let controller;
    function Harness() {
      controller = useWorkbench();
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(SourceEntry, { controller, logo: '/logo.png' }),
        React.createElement(PreviewDialogs, { controller }),
      );
    }

    const view = render(React.createElement(Harness));
    await waitFor(() => expect(controller.capabilities).not.toBeNull());

    native.open.mockResolvedValueOnce(['/inputs/multi.dbc']);
    await act(async () => {
      await controller.chooseDbcFiles();
    });
    await act(async () => {
      await controller.selectDbcEcuNode('NodeA');
    });
    act(() => {
      controller.setProjectName('DemoProj');
      controller.setProjectDirectory('/work/DemoProj');
    });

    // NodeA is fresh -> stats visible and Preview enabled
    expect(view.getByTestId('dbc-node-stats').textContent).toContain('Rx 1');
    expect(view.getByTestId('dbc-preview-project-btn').disabled).toBe(false);

    // Switch to NodeB while pending: dropdown remains visible, stale NodeA stats hidden, Preview disabled
    let switchB;
    await act(async () => {
      switchB = controller.selectDbcEcuNode('NodeB');
    });
    await waitFor(() => expect(deferred.nodeB).toBeTruthy());
    expect(view.container.querySelector('[data-select-name="dbcEcuNode"]')).not.toBeNull();
    expect(view.queryByTestId('dbc-node-stats')).toBeNull();
    expect(view.getByTestId('dbc-preview-project-btn').disabled).toBe(true);

    // Reject NodeB re-inspection -> dropdown stays visible, stale stats stay hidden, Preview stays disabled
    await act(async () => {
      deferred.nodeB.reject(new Error('DBC backend inspection failed'));
      await switchB;
    });
    expect(view.container.querySelector('[data-select-name="dbcEcuNode"]')).not.toBeNull();
    expect(view.queryByTestId('dbc-node-stats')).toBeNull();
    expect(view.getByTestId('dbc-preview-project-btn').disabled).toBe(true);
    expect(controller.dbcInspection?.nodes).toEqual(['NodeA', 'NodeB']);
    expect(controller.dbcInspection?.canImport).toBe(false);

    // Switch back to NodeA -> fresh again -> trigger preview, then mutate projectName before preview resolves
    await act(async () => {
      await controller.selectDbcEcuNode('NodeA');
    });
    expect(view.getByTestId('dbc-preview-project-btn').disabled).toBe(false);

    await act(async () => {
      fireEvent.click(view.getByTestId('dbc-preview-project-btn'));
    });
    await waitFor(() => expect(deferred.preview).toBeTruthy());

    // Mutate projectName in a new render before async preview resolves
    await act(async () => {
      controller.setProjectName('RenamedBeforePreviewReturned');
    });
    await act(async () => {
      deferred.preview.resolve({
        value: {
          request: {
            directory: '/work/DemoProj',
            name: 'DemoProj',
            ecuNode: 'NodeA',
            channels: controller.dbcChannels,
            encoding: null,
          },
          inspection: makeInspectionForNode('NodeA'),
          project: {
            directory: '/work/DemoProj',
            name: 'DemoProj',
            templateId: 'dbc-import',
            files: [{ path: 'DemoProj.autra', contents: '{}' }],
            acceptedExtensionDefinitions: [],
          },
        },
        capabilities: baseCapabilities,
        inputFingerprint: 'fp-1324-r2',
      });
    });

    // Stale preview response must NOT write back or open dialog
    expect(controller.dbcProjectPreview).toBeNull();
    expect(controller.projectPreview).toBeNull();
    expect(view.queryByRole('dialog')).toBeNull();
  });
});

describe('PR #1365 R2 · P1-03: ambiguous-rx suppresses default frame/signal pseudo-selection and port assembly CTA', () => {
  test('P1-03: initial ambiguous-rx has zero selected signal rows and no View port assembly button; clicking 2nd candidate highlights target row and exposes button', async () => {
    previewLanguage('en');
    const projection = makeBusACollisionProjection();

    function AmbiguousHarness() {
      const [handoff, setHandoff] = React.useState({
        kind: 'ambiguous-rx',
        selected: {
          channelName: 'Bus_A',
          channelSourceId: 'dbc:channel:Bus_A',
          messageName: 'SpeedFrame',
          messageSourceId: 'dbc:frame:Bus_A:std:0x100',
          canId: 0x100,
          extended: false,
          signalName: 'VehicleSpeed',
          signalSourceId: 'dbc:signal:Bus_A:std:0x100:VehicleSpeed',
          startBit: 0,
          bitLength: 16,
        },
        candidates: [
          {
            channelId: 'Bus_A',
            channelName: 'Bus_A',
            frameId: 'canif-rx-ch1-speed',
            frameName: 'SpeedFrame',
            canIdDisplay: '0x100',
            signalId: 'com-sig-ch1-speed',
            signalName: 'VehicleSpeed',
            startBit: 0,
            bitLength: 16,
          },
          {
            channelId: 'Bus_A_2',
            channelName: 'Bus_A_2',
            frameId: 'canif-rx-ch2-speed',
            frameName: 'SpeedFrame_2',
            canIdDisplay: '0x100',
            signalId: 'com-sig-ch2-speed',
            signalName: 'VehicleSpeed_2',
            startBit: 0,
            bitLength: 16,
          },
        ],
      });
      const [commFocus, setCommFocus] = React.useState(null);
      const controller = withCommands(
        mockController({
          workspace: {
            integrationCandidate: true,
            applicationInitialized: false,
            name: 'BusACollision',
            dirty: false,
            files: [],
            issues: [],
          },
          projection,
          projectionStatus: 'ready',
          capabilities: mockCapabilities({ hasWorkspace: true }),
          dbcPostCreateHandoff: handoff,
          setDbcPostCreateHandoff: setHandoff,
          commFocus,
          setCommFocus,
          focusCommunication: (req) => setCommFocus({ ...req, seq: Date.now() }),
        }),
      );
      return React.createElement(CommunicationView, { controller });
    }

    const view = render(React.createElement(AmbiguousHarness));

    // Initial ambiguous state: banner is visible, NO signal row selected, NO View port assembly CTA
    expect(view.getByTestId('comm-dbc-ambiguous-banner')).toBeTruthy();
    expect(view.container.querySelectorAll('tr[data-signal-row].selected')).toHaveLength(0);
    expect(view.queryByTestId('comm-rx-view-port-assembly')).toBeNull();
    expect(view.getByTestId('comm-detail-empty').textContent).toContain(
      translate('editor.comm.dbcAmbiguousTitle'),
    );

    // Click 2nd candidate -> disambiguates, selects Bus_A_2 / VehicleSpeed_2, reveals View port assembly button
    const choices = within(view.getByTestId('comm-dbc-ambiguous-candidates')).getAllByRole(
      'button',
    );
    expect(choices).toHaveLength(2);
    fireEvent.click(choices[1]);

    await waitFor(() => expect(view.queryByTestId('comm-dbc-ambiguous-banner')).toBeNull());
    const selectedSignalRows = view.container.querySelectorAll('tr[data-signal-row].selected');
    expect(selectedSignalRows).toHaveLength(1);
    expect(selectedSignalRows[0].dataset.signalRow).toBe('com-sig-ch2-speed');
    expect(view.getByTestId('comm-rx-view-port-assembly')).toBeTruthy();
  });

  test('P1-03: empty ambiguous-rx suppresses default selection until user explicitly clicks a frame row', () => {
    previewLanguage('en');
    const projection = makeBusACollisionProjection();

    function EmptyAmbiguousHarness() {
      const [handoff, setHandoff] = React.useState({
        kind: 'ambiguous-rx',
        selected: {
          channelName: 'MissingBus',
          channelSourceId: 'dbc:channel:MissingBus',
          messageName: 'MissingFrame',
          messageSourceId: 'dbc:frame:MissingBus:std:0x777',
          canId: 0x777,
          extended: false,
          signalName: 'MissingSignal',
          signalSourceId: 'dbc:signal:MissingBus:std:0x777:MissingSignal',
          startBit: 0,
          bitLength: 8,
        },
        candidates: [],
      });
      const controller = withCommands(
        mockController({
          workspace: {
            integrationCandidate: true,
            applicationInitialized: false,
            name: 'BusACollision',
            dirty: false,
            files: [],
            issues: [],
          },
          projection,
          projectionStatus: 'ready',
          capabilities: mockCapabilities({ hasWorkspace: true }),
          dbcPostCreateHandoff: handoff,
          setDbcPostCreateHandoff: setHandoff,
        }),
      );
      return React.createElement(CommunicationView, { controller });
    }

    const view = render(React.createElement(EmptyAmbiguousHarness));
    expect(view.getByTestId('comm-dbc-ambiguous-banner')).toBeTruthy();
    expect(view.container.querySelectorAll('tr[data-signal-row].selected')).toHaveLength(0);
    expect(view.queryByTestId('comm-rx-view-port-assembly')).toBeNull();

    // Explicitly clicking a frame row clears the pending ambiguous handoff and shows the frame detail
    const frameRow = view.container.querySelector('tr[data-frame-row]');
    expect(frameRow).not.toBeNull();
    fireEvent.click(frameRow);
    expect(view.queryByTestId('comm-dbc-ambiguous-banner')).toBeNull();
    expect(view.getByTestId('comm-rx-view-port-assembly')).toBeTruthy();
  });
});

describe('PR #1365 R2 · P2-02: Clicking Welcome DBC card with existing inputs focuses DBC form and scrolls into view', () => {
  test('P2-02: moves document.activeElement into first DBC form control without re-opening picker', async () => {
    previewLanguage('en');
    native.invoke.mockImplementation(async (command) => {
      if (command === 'workbench_capabilities') return baseCapabilities;
      throw new Error(`Unexpected command: ${command}`);
    });

    const scrollSpy = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;

    try {
      let controller;
      function Harness() {
        controller = useWorkbench();
        return React.createElement(SourceEntry, { controller, logo: '/logo.png' });
      }

      const view = render(React.createElement(Harness));
      await waitFor(() => expect(controller.capabilities).not.toBeNull());

      // Populate existing DBC channel, then switch away to 'empty'
      act(() => {
        controller.setDbcChannelsFromText('/inputs/existing.dbc');
        controller.openProjectEntry('empty');
      });
      expect(controller.source).toBe('empty');

      // Click Welcome DBC entry card -> switches to 'dbc', does NOT open file picker, focuses form control
      const dbcCard = view.container.querySelector('.entry-card[data-entry-id="dbc"]');
      expect(dbcCard).not.toBeNull();
      await act(async () => {
        fireEvent.click(dbcCard);
      });

      expect(controller.source).toBe('dbc');
      expect(native.open).not.toHaveBeenCalled();
      const firstChannelInput = view.container.querySelector('input.dbc-channel-input');
      expect(firstChannelInput).not.toBeNull();
      expect(document.activeElement).toBe(firstChannelInput);
      expect(scrollSpy).toHaveBeenCalled();

      // Even when already on 'dbc', clicking the DBC card button again re-focuses the DBC form
      const cardButton = within(dbcCard).getByRole('button');
      cardButton.focus();
      expect(document.activeElement).toBe(cardButton);
      scrollSpy.mockClear();
      await act(async () => {
        fireEvent.click(cardButton);
      });
      expect(native.open).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(firstChannelInput);
      expect(scrollSpy).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
