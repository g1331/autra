// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseSelectOption } from './support/select.mjs';
import { parseStylesheetRules, resolveCascade } from './support/css-cascade.mjs';
import { auditDomHardAssertions } from './ui-review/assertions.mjs';
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { createGatewayActions } from '../src/features/editing/gatewayActions';
import { useWorkbench } from '../src/app/useWorkbench';
import {
  buildGatewayViewModel,
  evaluateComGwCandidate,
  evaluatePduRCandidate,
} from '../src/features/views/model';
import { localize, previewLanguage, translate } from '../src/i18n';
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
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
  native.invoke.mockReset();
});

afterEach(() => {
  cleanup();
});

function makeThreeChannelProjection() {
  const mkObj = (objectId, shortName, path, definitionId, parentId = null) => ({
    objectId,
    shortName,
    path,
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId,
    parentId,
    sourceId: 'src-ecuc',
    writable: true,
    order: 0,
  });

  const objects = [
    mkObj(
      'ctrl-a',
      'CAN_A',
      '/Configuration/Can/ConfigSet/CAN_A',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    mkObj(
      'ctrl-b',
      'CAN_B',
      '/Configuration/Can/ConfigSet/CAN_B',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    mkObj(
      'ctrl-c',
      'CAN_C',
      '/Configuration/Can/ConfigSet/CAN_C',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
    mkObj(
      'rx-a-123',
      'CanIfRx_A_123',
      '/Configuration/CanIf/Init/CanIfRx_A_123',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    mkObj(
      'tx-b-321',
      'CanIfTx_B_321',
      '/Configuration/CanIf/Init/CanIfTx_B_321',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    ),
    mkObj(
      'tx-c-123',
      'CanIfTx_C_123',
      '/Configuration/CanIf/Init/CanIfTx_C_123',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    ),
    mkObj(
      'rx-b-456',
      'CanIfRx_B_456',
      '/Configuration/CanIf/Init/CanIfRx_B_456',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
    ),
    mkObj(
      'com-rx-a',
      'SpeedRxPdu',
      '/Configuration/Com/Config/SpeedRxPdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    mkObj(
      'com-tx-b',
      'SpeedTxPdu',
      '/Configuration/Com/Config/SpeedTxPdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    ),
    mkObj(
      'sig-rx-a',
      'SpeedRaw',
      '/Configuration/Com/Config/SpeedRaw',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    mkObj(
      'sig-tx-b',
      'VehicleSpeed',
      '/Configuration/Com/Config/VehicleSpeed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    ),
    mkObj(
      'gw-rt-1',
      'Gw_A_to_B',
      '/Configuration/PduR/Routes/Gw_A_to_B',
      '/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath',
    ),
    mkObj(
      'gw-com-1',
      'GwSig_Speed',
      '/Configuration/Com/Config/GwSig_Speed',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping',
    ),
  ];

  const field = (fieldId, objectId, defName, lexeme, kind = 'integer') => ({
    fieldId,
    objectId,
    definitionId: `/AUTOSAR/EcucDefs/Test/${defName}`,
    shortName: defName,
    elementKind: 'ECUC-INTEGER-PARAM-DEF',
    kind,
    lowerMultiplicity: 0,
    upperMultiplicity: 1,
    writable: true,
    current: { state: 'explicit', value: { kind, lexeme } },
    reference: null,
    linkedEdit: null,
    enumeration: [],
    referenceTargets: [],
  });

  const fields = [
    field('f-rx-a-id', 'rx-a-123', 'CanIfRxPduCanId', '291'), // 0x123
    field('f-rx-a-type', 'rx-a-123', 'CanIfRxPduCanIdType', 'STANDARD_NO_FD_CAN', 'enumeration'),
    field('f-rx-a-dlc', 'rx-a-123', 'CanIfRxPduDataLength', '8'),
    field('f-tx-b-id', 'tx-b-321', 'CanIfTxPduCanId', '801'), // 0x321
    field('f-tx-b-type', 'tx-b-321', 'CanIfTxPduCanIdType', 'STANDARD_CAN', 'enumeration'),
    field('f-tx-b-dlc', 'tx-b-321', 'CanIfTxPduDataLength', '8'),
    field('f-tx-c-id', 'tx-c-123', 'CanIfTxPduCanId', '291'), // 0x123 same ID on CAN_C!
    field('f-tx-c-type', 'tx-c-123', 'CanIfTxPduCanIdType', 'STANDARD_CAN', 'enumeration'),
    field('f-tx-c-dlc', 'tx-c-123', 'CanIfTxPduDataLength', '8'),
    field('f-sig-rx-bit', 'sig-rx-a', 'ComBitPosition', '0'),
    field('f-sig-rx-len', 'sig-rx-a', 'ComBitSize', '16'),
    field('f-sig-rx-type', 'sig-rx-a', 'ComSignalType', 'UINT16', 'enumeration'),
    field('f-sig-tx-bit', 'sig-tx-b', 'ComBitPosition', '16'),
    field('f-sig-tx-len', 'sig-tx-b', 'ComBitSize', '16'),
    field('f-sig-tx-type', 'sig-tx-b', 'ComSignalType', 'UINT16', 'enumeration'),
  ];

  const references = [
    {
      sourceId: 'com-rx-a',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      targetId: 'sig-rx-a',
    },
    {
      sourceId: 'com-tx-b',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
      targetId: 'sig-tx-b',
    },
  ];

  return mockProjection({
    inputFingerprint: 'epoch-gw:1',
    objects,
    fields,
    references,
  });
}

function makeThreeChannelGatewayProjection(overrides = {}) {
  const channels = [
    {
      id: 'CAN_A',
      name: 'CAN_A',
      physicalChannelPath: '/Extract/CAN_A/Channel',
      clusterPath: '/Extract/CAN_A',
      controllerPath: '/Configuration/Can/ConfigSet/CAN_A',
      controllerObjectId: 'ctrl-a',
      fdEnabled: false,
      nominalBitrate: 500000,
      dataBitrate: null,
      maxDlc: 8,
    },
    {
      id: 'CAN_B',
      name: 'CAN_B',
      physicalChannelPath: '/Extract/CAN_B/Channel',
      clusterPath: '/Extract/CAN_B',
      controllerPath: '/Configuration/Can/ConfigSet/CAN_B',
      controllerObjectId: 'ctrl-b',
      fdEnabled: true,
      nominalBitrate: 500000,
      dataBitrate: 2000000,
      maxDlc: 64,
    },
    {
      id: 'CAN_C',
      name: 'CAN_C',
      physicalChannelPath: '/Extract/CAN_C/Channel',
      clusterPath: '/Extract/CAN_C',
      controllerPath: '/Configuration/Can/ConfigSet/CAN_C',
      controllerObjectId: 'ctrl-c',
      fdEnabled: false,
      nominalBitrate: 500000,
      dataBitrate: null,
      maxDlc: 8,
    },
  ];

  const epRxA = {
    canIfPduPath: '/Configuration/CanIf/Init/CanIfRx_A_123',
    canIfPduName: 'CanIfRx_A_123',
    canIfPduObjectId: 'rx-a-123',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_A_123',
    globalPduName: 'Pdu_A_123',
    channelId: 'CAN_A',
    channelName: 'CAN_A',
    physicalChannelPath: '/Extract/CAN_A/Channel',
    direction: 'rx',
    canId: 0x123,
    idFormat: 'standard',
    isFd: false,
    acceptsFd: false,
    length: 8,
    rxLengthCheck: true,
    ownerKind: 'gateway',
    ownerPath: '/Configuration/PduR/Routes/Gw_A_to_B',
    comIpduPath: null,
    txMode: null,
    txPeriodMs: null,
    rxTimeoutMs: null,
    framePath: '/Extract/CAN_A/Frame_123',
    frameName: 'Frame_123',
  };

  const epRxAFree = {
    ...epRxA,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfRx_A_Free',
    canIfPduName: 'CanIfRx_A_Free',
    canIfPduObjectId: 'rx-a-free',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_A_Free',
    globalPduName: 'Pdu_A_Free',
    canId: 0x123, // Same CAN ID on CAN_A
    ownerKind: 'dedicated',
    ownerPath: null,
  };

  const epRxAFd12 = {
    ...epRxAFree,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfRx_B_Fd12',
    canIfPduName: 'CanIfRx_B_Fd12',
    canIfPduObjectId: 'rx-b-fd12',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_B_Fd12',
    globalPduName: 'Pdu_B_Fd12',
    channelId: 'CAN_B',
    channelName: 'CAN_B',
    physicalChannelPath: '/Extract/CAN_B/Channel',
    canId: 0x200,
    isFd: true,
    length: 12,
  };

  const epTxB = {
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_B_321',
    canIfPduName: 'CanIfTx_B_321',
    canIfPduObjectId: 'tx-b-321',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_B_321',
    globalPduName: 'Pdu_B_321',
    channelId: 'CAN_B',
    channelName: 'CAN_B',
    physicalChannelPath: '/Extract/CAN_B/Channel',
    direction: 'tx',
    canId: 0x321,
    idFormat: 'standard',
    isFd: false,
    acceptsFd: false,
    length: 8,
    rxLengthCheck: null,
    ownerKind: 'gateway',
    ownerPath: '/Configuration/PduR/Routes/Gw_A_to_B',
    comIpduPath: null,
    txMode: null,
    txPeriodMs: null,
    rxTimeoutMs: null,
    framePath: '/Extract/CAN_B/Frame_321',
    frameName: 'Frame_321',
  };

  const epTxCSameId = {
    ...epTxB,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_C_123',
    canIfPduName: 'CanIfTx_C_123',
    canIfPduObjectId: 'tx-c-123',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_C_123',
    globalPduName: 'Pdu_C_123',
    channelId: 'CAN_C',
    channelName: 'CAN_C',
    physicalChannelPath: '/Extract/CAN_C/Channel',
    canId: 0x123, // Same CAN ID 0x123 on a different bus CAN_C -> 100% legal!
    ownerKind: 'dedicated',
    ownerPath: null,
  };

  const epTxCShort4B = {
    ...epTxCSameId,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_C_Short4B',
    canIfPduName: 'CanIfTx_C_Short4B',
    canIfPduObjectId: 'tx-c-4b',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_C_Short4B',
    globalPduName: 'Pdu_C_Short4B',
    canId: 0x222,
    length: 4, // 8 B -> 4 B truncation conflict!
  };

  const epTxCComOwned = {
    ...epTxCSameId,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_C_ComOwned',
    canIfPduName: 'CanIfTx_C_ComOwned',
    canIfPduObjectId: 'tx-c-com',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_C_ComOwned',
    globalPduName: 'Pdu_C_ComOwned',
    canId: 0x223,
    ownerKind: 'com',
    ownerPath: '/Configuration/Com/Config/TxCComPdu',
    comIpduPath: '/Configuration/Com/Config/TxCComPdu',
  };

  const epRxB321 = {
    ...epRxAFree,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfRx_B_321',
    canIfPduName: 'CanIfRx_B_321',
    canIfPduObjectId: 'rx-b-321',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_B_321_Rx',
    globalPduName: 'Pdu_B_321_Rx',
    channelId: 'CAN_B',
    channelName: 'CAN_B',
    physicalChannelPath: '/Extract/CAN_B/Channel',
    canId: 0x321,
  };

  const epTxA123 = {
    ...epTxCSameId,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_A_123',
    canIfPduName: 'CanIfTx_A_123',
    canIfPduObjectId: 'tx-a-123',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_A_123_Tx',
    globalPduName: 'Pdu_A_123_Tx',
    channelId: 'CAN_A',
    channelName: 'CAN_A',
    physicalChannelPath: '/Extract/CAN_A/Channel',
    canId: 0x123,
  };

  const epTxA555 = {
    ...epTxA123,
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_A_555',
    canIfPduName: 'CanIfTx_A_555',
    canIfPduObjectId: 'tx-a-555',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_A_555_Tx',
    globalPduName: 'Pdu_A_555_Tx',
    canId: 0x555,
  };

  const sigRxA = {
    signalPath: '/Configuration/Com/Config/SpeedRaw',
    signalName: 'SpeedRaw',
    signalObjectId: 'sig-rx-a',
    isGroupSignal: false,
    signalGroupPath: null,
    signalGroupName: null,
    comIpduPath: '/Configuration/Com/Config/SpeedRxPdu',
    comIpduName: 'SpeedRxPdu',
    comIpduObjectId: 'com-rx-a',
    globalPduPath: '/Configuration/EcuC/Pdus/ComSpeedRx',
    canIfPduPath: '/Configuration/CanIf/Init/CanIfRx_A_123',
    canIfPduName: 'CanIfRx_A_123',
    canIfPduObjectId: 'rx-a-123',
    channelId: 'CAN_A',
    channelName: 'CAN_A',
    physicalChannelPath: '/Extract/CAN_A/Channel',
    direction: 'rx',
    canId: 0x123,
    idFormat: 'standard',
    isFd: false,
    dlc: 8,
    startBit: 0,
    bitLength: 16,
    byteLength: null,
    endianness: 'LITTLE_ENDIAN',
    signalType: 'UINT16',
    unit: 'km/h',
    scaleFactor: 0.1,
    scaleOffset: 0,
    rxProcessing: 'IMMEDIATE',
    rxTimeoutMs: 100,
    txMode: null,
    txPeriodMs: null,
    transferProperty: null,
    existingWriters: [],
  };

  const sigTxB = {
    ...sigRxA,
    signalPath: '/Configuration/Com/Config/VehicleSpeed',
    signalName: 'VehicleSpeed',
    signalObjectId: 'sig-tx-b',
    comIpduPath: '/Configuration/Com/Config/SpeedTxPdu',
    comIpduName: 'SpeedTxPdu',
    comIpduObjectId: 'com-tx-b',
    globalPduPath: '/Configuration/EcuC/Pdus/ComSpeedTx',
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_B_321',
    canIfPduName: 'CanIfTx_B_321',
    canIfPduObjectId: 'tx-b-321',
    channelId: 'CAN_B',
    channelName: 'CAN_B',
    physicalChannelPath: '/Extract/CAN_B/Channel',
    direction: 'tx',
    canId: 0x456,
    startBit: 16,
    rxProcessing: null,
    rxTimeoutMs: null,
    txMode: 'PERIODIC',
    txPeriodMs: 20,
    transferProperty: 'PENDING',
    existingWriters: [],
  };

  const sigTxCDirect = {
    ...sigTxB,
    signalPath: '/Configuration/Com/Config/ClusterSpeed',
    signalName: 'ClusterSpeed',
    signalObjectId: 'sig-tx-c',
    comIpduPath: '/Configuration/Com/Config/ClusterTxPdu',
    comIpduName: 'ClusterTxPdu',
    comIpduObjectId: 'com-tx-c',
    globalPduPath: '/Configuration/EcuC/Pdus/ComClusterTx',
    canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_C_123',
    canIfPduName: 'CanIfTx_C_123',
    canIfPduObjectId: 'tx-c-123',
    channelId: 'CAN_C',
    channelName: 'CAN_C',
    physicalChannelPath: '/Extract/CAN_C/Channel',
    canId: 0x123,
    txMode: 'DIRECT',
    txPeriodMs: null,
  };

  const sigTxBTypeConflict = {
    ...sigTxB,
    signalPath: '/Configuration/Com/Config/SignedTorque',
    signalName: 'SignedTorque',
    signalType: 'SINT16',
    bitLength: 16,
  };

  const sigTxBWidthConflict = {
    ...sigTxB,
    signalPath: '/Configuration/Com/Config/ByteSpeed',
    signalName: 'ByteSpeed',
    signalType: 'UINT8',
    bitLength: 8,
  };

  const sigTxBUnitConflict = {
    ...sigTxB,
    signalPath: '/Configuration/Com/Config/SpeedMps',
    signalName: 'SpeedMps',
    unit: 'm/s',
    scaleFactor: 1.0,
  };

  const sigTxBWriterConflict = {
    ...sigTxB,
    signalPath: '/Configuration/Com/Config/SwcOwnedSpeed',
    signalName: 'SwcOwnedSpeed',
    existingWriters: [
      { kind: 'swcPort', path: '/Application/SpeedSwc/SpeedOut', label: 'SpeedSwc.SpeedOut' },
    ],
  };

  const sigTxBOverlapPduR = {
    ...sigTxB,
    signalPath: '/Configuration/Com/Config/OverlappedSignal',
    signalName: 'OverlappedSignal',
    globalPduPath: '/Configuration/EcuC/Pdus/Pdu_B_321', // Covered by Gw_A_to_B PduR route!
  };

  return {
    revision: 'rev-gw-1',
    channels,
    pdurEndpoints: [
      epRxA,
      epRxAFree,
      epRxAFd12,
      epRxB321,
      epTxB,
      epTxCSameId,
      epTxCShort4B,
      epTxCComOwned,
      epTxA123,
      epTxA555,
    ],
    comSignals: [
      sigRxA,
      sigTxB,
      sigTxCDirect,
      sigTxBTypeConflict,
      sigTxBWidthConflict,
      sigTxBUnitConflict,
      sigTxBWriterConflict,
      sigTxBOverlapPduR,
    ],
    pdurRoutes: [
      {
        path: '/Configuration/PduR/Routes/Gw_A_to_B',
        shortName: 'Gw_A_to_B',
        objectId: 'gw-rt-1',
        sourcePduPath: '/Configuration/PduR/Routes/Gw_A_to_BSource',
        destPduPath: '/Configuration/PduR/Routes/Gw_A_to_BDestination',
        sourceHandle: 10,
        destHandle: 10,
        dataProvision: 'PDUR_DIRECT',
        strategy: 'receive_trigger',
        sourceEndpoint: epRxA,
        destEndpoint: epTxB,
        generationSupported: true,
        issues: [],
      },
    ],
    comMappings: [
      {
        path: '/Configuration/Com/Config/GwSig_Speed',
        shortName: 'GwSig_Speed',
        objectId: 'gw-com-1',
        sourceSignalPath: sigRxA.signalPath,
        sourceSignal: sigRxA,
        destinations: [
          {
            containerPath: '/Configuration/Com/Config/GwSig_Speed/Destination',
            containerName: 'Destination',
            objectId: 'gw-com-1-d1',
            signalPath: sigTxB.signalPath,
            signal: sigTxB,
            issues: [],
          },
        ],
        generationSupported: false,
        issues: [],
      },
    ],
    otherRoutes: [
      {
        path: '/Configuration/PduR/Routes/LocalSpeedRx',
        shortName: 'LocalSpeedRx',
        objectId: 'local-1',
        pduName: 'ComSpeedRx',
        globalPduPath: '/Configuration/EcuC/Pdus/ComSpeedRx',
        sourceModule: 'CanIf',
        destinationModule: 'Com',
        channelId: 'CAN_A',
        channelName: 'CAN_A',
        canId: 0x123,
        idFormat: 'standard',
        direction: 'rx',
        canIfPduPath: '/Configuration/CanIf/Init/CanIfRx_A_123',
        canIfPduObjectId: 'rx-a-123',
      },
    ],
    cycles: [],
    canAuthorPdur: true,
    pdurAuthorBlockedReason: null,
    canAuthorComGw: true,
    comGwAuthorBlockedReason: null,
    comGwGenerationSupported: false,
    comGwGenerationNotice: 'ARXML 配置已写 · 运行时代码生成暂未开放',
    ...overrides,
  };
}

describe('Cross-channel CAN gateway model & conflict rules (Issue #872 Slice B)', () => {
  test('allows identical CAN ID across distinct buses and blocks length truncation, FD mismatch, Com owner, and real loops (while permitting bidirectional pairs)', () => {
    const gwProj = makeThreeChannelGatewayProjection();
    const model = buildGatewayViewModel(gwProj, null, null, [], []);

    const epRxAFree = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfRx_A_Free');
    const epTxCSameId = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfTx_C_123');
    const epTxCShort4B = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfTx_C_Short4B');
    const epTxCComOwned = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfTx_C_ComOwned');
    const epRxBFd12 = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfRx_B_Fd12');
    const epRxB321 = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfRx_B_321');
    const epTxA123 = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfTx_A_123');
    const epTxA555 = model.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfTx_A_555');

    // 1. Different buses with same CAN ID (CAN_A 0x123 -> CAN_C 0x123) is 100% legal!
    const sameIdCrossBus = evaluatePduRCandidate(model, epRxAFree, epTxCSameId);
    expect(sameIdCrossBus.status).toBe('connectable');
    expect(sameIdCrossBus.issues).toHaveLength(0);

    // 2. 8 B -> 4 B length truncation blocked
    const truncation = evaluatePduRCandidate(model, epRxAFree, epTxCShort4B);
    expect(truncation.status).toBe('blocked');
    expect(truncation.issues.some((i) => i.code === 'PAYLOAD_LENGTH_MISMATCH')).toBe(true);

    // 3. FD 12 B -> Classic 8 B blocked with both length & FD mismatch
    const fdMismatch = evaluatePduRCandidate(model, epRxBFd12, epTxCSameId);
    expect(fdMismatch.status).toBe('blocked');
    expect(fdMismatch.issues.some((i) => i.code === 'FD_CAPABILITY_MISMATCH')).toBe(true);

    // 4. Com-owned PDU blocked and suggests Com Signal mode
    const comOwned = evaluatePduRCandidate(model, epRxAFree, epTxCComOwned);
    expect(comOwned.status).toBe('blocked');
    expect(comOwned.suggestComMode).toBe(true);
    expect(comOwned.issues.some((i) => i.code === 'PDU_OWNED_BY_OTHER_MODULE')).toBe(true);

    // 5. Real forwarding loop (CAN_A 0x123 -> CAN_B 0x321 exists; proposing CAN_B 0x321 -> CAN_A 0x123) blocked!
    const loopEval = evaluatePduRCandidate(model, epRxB321, epTxA123);
    expect(loopEval.status).toBe('blocked');
    expect(loopEval.issues.some((i) => i.code === 'FORWARDING_LOOP')).toBe(true);

    // 6. Legal bidirectional channel pair (CAN_B 0x321 -> CAN_A 0x555) is NOT a loop!
    const legalBidi = evaluatePduRCandidate(model, epRxB321, epTxA555);
    expect(legalBidi.status).toBe('connectable');
    expect(legalBidi.issues.some((i) => i.code === 'FORWARDING_LOOP')).toBe(false);
  });

  test('blocks Com signal type, width, unit/scaling, existing writer, and PduR passthrough payload overlap', () => {
    const gwProj = makeThreeChannelGatewayProjection();
    const model = buildGatewayViewModel(gwProj, null, null, [], []);

    const src = model.comSignals.find((s) => s.signalName === 'SpeedRaw');
    const dstOk = model.comSignals.find((s) => s.signalName === 'ClusterSpeed');
    const dstDup = model.comSignals.find((s) => s.signalName === 'VehicleSpeed');
    const dstType = model.comSignals.find((s) => s.signalName === 'SignedTorque');
    const dstWidth = model.comSignals.find((s) => s.signalName === 'ByteSpeed');
    const dstUnit = model.comSignals.find((s) => s.signalName === 'SpeedMps');
    const dstWriter = model.comSignals.find((s) => s.signalName === 'SwcOwnedSpeed');
    const dstOverlap = model.comSignals.find((s) => s.signalName === 'OverlappedSignal');

    expect(evaluateComGwCandidate(model, src, dstOk).status).toBe('connectable');

    const dup = evaluateComGwCandidate(model, src, dstDup);
    expect(dup.status).toBe('connected');
    expect(dup.existingRoutePath).toBe('/Configuration/Com/Config/GwSig_Speed');

    expect(
      evaluateComGwCandidate(model, src, dstType).issues.some(
        (i) => i.code === 'SIGNAL_TYPE_MISMATCH',
      ),
    ).toBe(true);
    expect(
      evaluateComGwCandidate(model, src, dstWidth).issues.some(
        (i) => i.code === 'SIGNAL_LENGTH_MISMATCH',
      ),
    ).toBe(true);
    expect(
      evaluateComGwCandidate(model, src, dstUnit).issues.some(
        (i) => i.code === 'SIGNAL_UNIT_SCALING_MISMATCH',
      ),
    ).toBe(true);
    expect(
      evaluateComGwCandidate(model, src, dstWriter).issues.some(
        (i) => i.code === 'DESTINATION_ALREADY_WRITTEN',
      ),
    ).toBe(true);
    expect(
      evaluateComGwCandidate(model, src, dstOverlap).issues.some(
        (i) => i.code === 'PASSTHROUGH_PAYLOAD_OVERLAP',
      ),
    ).toBe(true);
  });
});

describe('CommunicationView GW dual-pane UI, round-trip navigation, and authoring lifecycle', () => {
  test('highlights only selected route channels across 3 channels, renders Com generation boundary without 0ms, supports Matrix <-> GW round-trip, and renders zero native selects', () => {
    const projection = makeThreeChannelProjection();
    const gatewayProjection = makeThreeChannelGatewayProjection();
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      gatewayProjection,
    });

    const view = render(React.createElement(CommunicationView, { controller }));

    // Zero native <select> across entire CommunicationView
    expect(view.container.querySelectorAll('select')).toHaveLength(0);

    // Click GW tab
    fireEvent.click(view.getByTestId('comm-channel-tab-GW'));
    expect(view.getByTestId('comm-gateway-panel')).toBeTruthy();

    // Selecting Gw_A_to_B highlights ONLY CAN_A (source) and CAN_B (target), NOT CAN_C!
    expect(view.getByTestId('gw-src-channel-CAN_A').getAttribute('data-linked')).toBe('true');
    expect(view.getByTestId('gw-dst-channel-CAN_B').getAttribute('data-linked')).toBe('true');
    expect(view.getByTestId('gw-src-channel-CAN_C').getAttribute('data-linked')).toBe('false');
    expect(view.getByTestId('gw-dst-channel-CAN_C').getAttribute('data-linked')).toBe('false');

    // Locate Matrix from GW source -> jumps to CAN_A matrix and shows Return to GW button
    fireEvent.click(view.getByTestId('gw-locate-matrix-source-Gw_A_to_B'));
    expect(view.getByTestId('comm-matrix-return-gw-btn')).toBeTruthy();

    // Return to GW restores mode & context
    fireEvent.click(view.getByTestId('comm-matrix-return-gw-btn'));
    expect(view.getByTestId('comm-gateway-panel')).toBeTruthy();

    // Switch to Com Signal mode -> concise Com signal gateway limitation banner visible
    fireEvent.click(view.getByTestId('gw-mode-com'));
    expect(view.getByTestId('gw-com-generation-notice').textContent).toContain('Com 信号网关');
    expect(view.getByTestId('gw-com-generation-notice').textContent).toContain(
      '可编辑 ARXML，暂不支持生成或导出 ECU',
    );
    expect(view.getByTestId('gw-com-strategy-bridge').textContent).toContain('20 ms');

    // Open Create Com Dialog -> verify zero native <select> and always-visible rejection reasons
    fireEvent.click(view.getByTestId('gw-add-com-btn'));
    expect(document.querySelectorAll('select')).toHaveLength(0);
    expect(
      within(document.body).getByTestId('gw-com-candidate-SignedTorque').textContent,
    ).toContain('信号类型不兼容');
    expect(
      within(document.body).getByTestId('gw-com-candidate-SwcOwnedSpeed').textContent,
    ).toContain('目标已有写入方');
  });

  test('renders read-only single-channel notice when fewer than two CAN channels exist', () => {
    const singleGw = makeThreeChannelGatewayProjection({
      channels: [makeThreeChannelGatewayProjection().channels[0]],
      pdurRoutes: [],
      comMappings: [],
      canAuthorPdur: false,
      pdurAuthorBlockedReason: '当前工程少于两路 CAN 物理通道',
      canAuthorComGw: false,
      comGwAuthorBlockedReason: '当前工程少于两路 CAN 物理通道',
    });
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: makeThreeChannelProjection(),
      gatewayProjection: singleGw,
    });

    const view = render(React.createElement(CommunicationView, { controller }));
    fireEvent.click(view.getByTestId('comm-channel-tab-GW'));

    expect(view.getByTestId('gw-single-channel-notice')).toBeTruthy();
    expect(view.getByTestId('gw-add-pdur-btn').disabled).toBe(true);
  });

  test('end-to-end Preview Diff -> Apply -> Switch View -> Undo -> Redo -> Save/Reopen chain via useWorkbench', async () => {
    const projV1 = makeThreeChannelProjection();
    const gwV1 = makeThreeChannelGatewayProjection();
    const gwV2 = makeThreeChannelGatewayProjection({
      revision: 'rev-gw-2',
      pdurRoutes: [
        ...gwV1.pdurRoutes,
        {
          path: '/Configuration/PduR/Routes/Gw_A_to_C',
          shortName: 'Gw_A_to_C',
          objectId: 'gw-rt-2',
          sourcePduPath: '/Configuration/PduR/Routes/Gw_A_to_CSource',
          destPduPath: '/Configuration/PduR/Routes/Gw_A_to_CDestination',
          sourceHandle: 11,
          destHandle: 11,
          dataProvision: 'PDUR_DIRECT',
          strategy: 'receive_trigger',
          sourceEndpoint: gwV1.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfRx_A_Free'),
          destEndpoint: gwV1.pdurEndpoints.find((e) => e.canIfPduName === 'CanIfTx_C_123'),
          generationSupported: true,
          issues: [],
        },
      ],
    });

    let currentStep = 0; // 0 = v1, 1 = v2
    let revision = 0;
    let undoHappened = false;
    let savedStep = 0;
    const fp = () => `epoch-gw:${revision}`;
    const caps = () =>
      mockCapabilities({
        hasWorkspace: true,
        fingerprint: fp(),
        canUndo: currentStep > 0,
        canRedo: currentStep === 0 && undoHappened,
      });
    const reply = (value, requestedFp) => ({
      value,
      capabilities: caps(),
      inputFingerprint: requestedFp ?? fp(),
    });

    native.invoke.mockImplementation(async (command, args) => {
      const reqFp = args?.fingerprint;
      if (command === 'workbench_capabilities') return caps();
      if (command === 'take_pending_external_open') return null;
      if (command === 'open_project') {
        currentStep = savedStep;
        revision += 1;
      }
      if (command === 'open_project' || command === 'workspace_view') {
        return reply(mockWorkspace({ dirty: currentStep !== savedStep }), reqFp);
      }
      if (command === 'project_projection') {
        return reply({ ...projV1, inputFingerprint: fp() }, reqFp);
      }
      if (command === 'gateway_projection') {
        return reply(currentStep === 0 ? gwV1 : gwV2, reqFp);
      }
      if (command === 'inspect_integration') {
        return reply(
          { profile: 'singlecore-ecu-v1', description: null, diagnostics: [], connections: [] },
          reqFp,
        );
      }
      if (command === 'preview_gateway_change') {
        return reply(
          {
            revision: 'preview-rev-1',
            path: '/Configuration/PduR/Routes/Gw_A_to_C',
            removed: [],
            references: [],
            issues: [],
            files: [
              {
                path: 'ecuc.arxml',
                changed: true,
                before: '<SUB-CONTAINERS></SUB-CONTAINERS>',
                after: '<SUB-CONTAINERS><SHORT-NAME>Gw_A_to_C</SHORT-NAME></SUB-CONTAINERS>',
              },
            ],
          },
          reqFp,
        );
      }
      if (command === 'apply_gateway_change') {
        currentStep = 1;
        revision += 1;
        return reply(
          {
            workspace: mockWorkspace({ dirty: true }),
            path: '/Configuration/PduR/Routes/Gw_A_to_C',
            historyDepth: 1,
          },
          reqFp,
        );
      }
      if (command === 'undo_workspace') {
        currentStep = 0;
        revision += 1;
        undoHappened = true;
        return reply(
          {
            workspace: mockWorkspace({ dirty: false }),
            projection: { ...projV1, inputFingerprint: fp() },
            label: '更新跨通道网关配置',
          },
          reqFp,
        );
      }
      if (command === 'redo_workspace') {
        currentStep = 1;
        revision += 1;
        return reply(
          {
            workspace: mockWorkspace({ dirty: true }),
            projection: { ...projV1, inputFingerprint: fp() },
            label: '更新跨通道网关配置',
          },
          reqFp,
        );
      }
      if (command === 'preview_integration_save') {
        return reply(
          {
            revision: 'save-rev-1',
            files: [
              {
                path: 'ecuc.arxml',
                changed: true,
                before: '<SUB-CONTAINERS></SUB-CONTAINERS>',
                after: '<SUB-CONTAINERS><SHORT-NAME>Gw_A_to_C</SHORT-NAME></SUB-CONTAINERS>',
              },
            ],
          },
          reqFp,
        );
      }
      if (command === 'save_integration') {
        savedStep = currentStep;
        return reply(
          { workspace: mockWorkspace({ dirty: false }), savedFiles: ['ecuc.arxml'] },
          reqFp,
        );
      }
      return reply(null, reqFp);
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    act(() => result.current.setImportPaths(['/proj/ecuc.arxml']));
    await act(async () => {
      result.current.importProject();
    });
    act(() => {
      result.current.openDocument({ kind: 'communication' });
    });

    await waitFor(() => {
      expect(result.current.gatewayProjection?.pdurRoutes.length).toBe(1);
    });

    // 1. Preview Diff
    const req = {
      createPduR: {
        name: 'Gw_A_to_C',
        sourceCanIfPdu: '/Configuration/CanIf/Init/CanIfRx_A_Free',
        destCanIfPdu: '/Configuration/CanIf/Init/CanIfTx_C_123',
        dataProvision: 'PDUR_DIRECT',
      },
    };
    const preview = await result.current.previewGatewayChange(req);
    expect(preview.revision).toBe('preview-rev-1');
    expect(preview.files).toHaveLength(1);

    // 2. Apply atomically
    await act(async () => {
      await result.current.applyGatewayChange(req, {
        revision: preview.revision,
        label: 'Gw_A_to_C',
      });
    });
    expect(result.current.gatewayProjection?.pdurRoutes.length).toBe(2);

    // 3. Switch view (open configuration document then back to communication)
    act(() => {
      result.current.openDocument({ kind: 'configuration' });
      result.current.openDocument({ kind: 'communication' });
    });
    expect(result.current.gatewayProjection?.pdurRoutes.length).toBe(2);

    // 4. Undo -> restores 1 route
    await act(async () => {
      await result.current.undoWorkspace();
    });
    await waitFor(() => {
      expect(result.current.gatewayProjection?.pdurRoutes.length).toBe(1);
    });

    // 5. Redo -> restores 2 routes
    await act(async () => {
      await result.current.redoWorkspace();
    });
    await waitFor(() => {
      expect(result.current.gatewayProjection?.pdurRoutes.length).toBe(2);
    });

    // 6. Save & reopen preserves 2 routes
    await act(async () => {
      await result.current.saveDirect();
    });
    expect(result.current.workspace.dirty).toBe(false);
    expect(savedStep).toBe(1);
    const beforeOpen = revision;
    act(() => result.current.setImportPaths(['/proj/ecuc.arxml']));
    await act(async () => {
      result.current.importProject();
    });
    expect(revision).toBe(beforeOpen + 1);
    act(() => result.current.openDocument({ kind: 'communication' }));
    await waitFor(() => {
      expect(result.current.gatewayProjection?.pdurRoutes.length).toBe(2);
    });
  });
});

describe('Gateway authoring from the communication matrix', () => {
  const preview = {
    revision: 'gw-v1',
    removed: [],
    references: [],
    issues: [],
    files: [{ path: 'ecuc.arxml', changed: true, before: '<OLD/>', after: '<NEW/>' }],
  };

  function openGateway(gatewayProjection = makeThreeChannelGatewayProjection()) {
    const previewGatewayChange = vi.fn().mockResolvedValue(preview);
    const applyGatewayChange = vi
      .fn()
      .mockResolvedValue({ result: { path: '/Configuration/Com/Config/GwSig_Speed' } });
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: makeThreeChannelProjection(),
      gatewayProjection,
      previewGatewayChange,
      applyGatewayChange,
    });
    const view = render(React.createElement(CommunicationView, { controller }));
    fireEvent.click(view.getByTestId('comm-channel-tab-GW'));
    return { previewGatewayChange, applyGatewayChange };
  }

  const body = within(document.body);
  const click = (id) => fireEvent.click(body.getByTestId(id));
  const name = (value) =>
    fireEvent.change(body.getByTestId('gw-create-name-input'), { target: { value } });

  test('filters out the source bus and distinguishes truncation from a reverse forwarding loop', () => {
    const { previewGatewayChange } = openGateway();
    click('gw-add-pdur-btn');
    expect(body.queryByTestId('gw-pdur-candidate-CanIfTx_A_123')).toBeNull();
    const short = body.getByTestId('gw-pdur-candidate-CanIfTx_C_Short4B');
    expect(short.textContent).toContain('长度不匹配');
    expect(within(short).getByRole('radio').disabled).toBe(true);
    chooseSelectOption(body.getByLabelText('来源物理通道 (Rx)'), 'CAN_B');
    chooseSelectOption(
      body.getByLabelText('来源 CanIf Rx PDU'),
      '/Configuration/CanIf/Init/CanIfRx_B_321',
    );
    const loop = body.getByTestId('gw-pdur-candidate-CanIfTx_A_123');
    expect(loop.textContent).toContain('疑似转发回路');
    expect(within(loop).getByRole('radio').disabled).toBe(true);
    fireEvent.click(body.getByRole('radio', { name: 'CanIfTx_A_555' }));
    click('gw-create-cancel-btn');
    expect(previewGatewayChange).not.toHaveBeenCalled();
  });

  test('PduR validates short name and destination, discards stale Diff and retries with a fresh revision', async () => {
    const { previewGatewayChange, applyGatewayChange } = openGateway();
    click('gw-add-pdur-btn');
    name('9invalid');
    click('gw-create-preview-btn');
    expect(body.getByText(/请输入合法的 AUTOSAR 短名/)).toBeTruthy();
    name('Route_AC');
    click('gw-create-submit-btn');
    expect(body.getByText(/请至少选择一个合法/)).toBeTruthy();
    expect(applyGatewayChange).not.toHaveBeenCalled();
    fireEvent.change(body.getByLabelText(/搜索目的端点/), { target: { value: 'tx_c_123' } });
    fireEvent.click(body.getByRole('radio', { name: 'CanIfTx_C_123' }));
    const request = {
      createPduR: {
        name: 'Route_AC',
        sourceCanIfPdu: '/Configuration/CanIf/Init/CanIfRx_A_Free',
        destCanIfPdu: '/Configuration/CanIf/Init/CanIfTx_C_123',
        dataProvision: 'PDUR_DIRECT',
      },
    };
    click('gw-create-preview-btn');
    expect((await body.findByTestId('gw-create-diff-preview')).textContent).toContain('NEW');
    expect(previewGatewayChange).toHaveBeenCalledWith(request);
    applyGatewayChange.mockRejectedValueOnce(new Error('stale preview'));
    click('gw-create-submit-btn');
    await body.findByText(/已保留当前草稿/);
    expect(body.queryByTestId('gw-create-diff-preview')).toBeNull();
    expect(body.getByRole('radio', { name: 'CanIfTx_C_123' }).checked).toBe(true);
    previewGatewayChange.mockResolvedValueOnce({ ...preview, revision: 'gw-v2' });
    click('gw-create-preview-btn');
    await body.findByTestId('gw-create-diff-preview');
    click('gw-create-submit-btn');
    await waitFor(() => expect(body.queryByTestId('gw-create-form-pdur')).toBeNull());
    expect(applyGatewayChange).toHaveBeenLastCalledWith(request, {
      revision: 'gw-v2',
      label: 'Route_AC',
    });
  });

  test('Com validates the selection and invalidates Diff when a destination is unchecked', async () => {
    const { previewGatewayChange, applyGatewayChange } = openGateway();
    click('gw-mode-com');
    click('gw-add-com-btn');
    expect(
      within(body.getByTestId('gw-com-candidate-SignedTorque')).getByRole('checkbox').disabled,
    ).toBe(true);
    name('!bad');
    click('gw-create-submit-btn');
    expect(body.getByText(/请输入合法的 AUTOSAR 短名/)).toBeTruthy();
    name('SpeedCopy');
    fireEvent.change(body.getByLabelText(/搜索目的端点/), { target: { value: 'cluster' } });
    const dest = body.getByRole('checkbox', { name: 'ClusterSpeed' });
    fireEvent.click(dest);
    previewGatewayChange.mockResolvedValueOnce({
      ...preview,
      issues: [{ severity: 'error', message: 'Destination in use' }],
    });
    click('gw-create-preview-btn');
    await body.findByText('Destination in use');
    expect(body.queryByTestId('gw-create-diff-preview')).toBeNull();
    click('gw-create-preview-btn');
    await body.findByTestId('gw-create-diff-preview');
    fireEvent.click(dest);
    expect(body.queryByTestId('gw-create-diff-preview')).toBeNull();
    click('gw-create-submit-btn');
    expect(body.getByText(/请至少选择一个合法/)).toBeTruthy();
    fireEvent.click(dest);
    click('gw-create-continue-checkbox');
    click('gw-create-submit-btn');
    await waitFor(() => expect(dest.checked).toBe(false));
    expect(applyGatewayChange).toHaveBeenCalledWith(
      {
        createComGw: {
          name: 'SpeedCopy',
          sourceSignal: '/Configuration/Com/Config/SpeedRaw',
          destSignals: ['/Configuration/Com/Config/ClusterSpeed'],
        },
      },
      { revision: null, label: 'SpeedCopy' },
    );
  });

  test('adding a branch keeps the mapping locked and preserves the radio selection on write failure', async () => {
    const { applyGatewayChange } = openGateway();
    click('gw-mode-com');
    click('gw-add-com-branch-GwSig_Speed');
    click('gw-create-submit-btn');
    expect(body.getByText(/请至少选择一个合法/)).toBeTruthy();
    const dest = body.getByRole('radio', { name: 'ClusterSpeed' });
    fireEvent.click(dest);
    applyGatewayChange.mockRejectedValueOnce(new Error('Read-only ARXML'));
    click('gw-create-submit-btn');
    await body.findByText('Read-only ARXML');
    expect(dest.checked).toBe(true);
    expect(applyGatewayChange).toHaveBeenCalledWith(
      {
        addComGwDestination: {
          mappingPath: '/Configuration/Com/Config/GwSig_Speed',
          destSignal: '/Configuration/Com/Config/ClusterSpeed',
        },
      },
      expect.objectContaining({ revision: null }),
    );
  });

  test('PduR deletion requires a clean reference scan and pins confirmation to the displayed Diff', async () => {
    const { previewGatewayChange, applyGatewayChange } = openGateway();
    previewGatewayChange.mockResolvedValueOnce({ ...preview, references: ['/Refs/Consumer'] });
    click('gw-delete-pdur-Gw_A_to_B');
    expect((await body.findByTestId('gw-delete-blocked')).textContent).toContain('/Refs/Consumer');
    expect(body.getByTestId('gw-delete-confirm-btn').disabled).toBe(true);
    click('gw-delete-cancel-btn');
    click('gw-delete-pdur-Gw_A_to_B');
    fireEvent.click(await body.findByTestId('gw-delete-diff-toggle'));
    expect(body.getByTestId('gw-delete-diff-preview').textContent).toContain('OLD');
    applyGatewayChange.mockRejectedValueOnce(new Error('Reference changed'));
    click('gw-delete-confirm-btn');
    await body.findByText('Reference changed');
    click('gw-delete-confirm-btn');
    await waitFor(() => expect(body.queryByTestId('gw-delete-dialog-body')).toBeNull());
    expect(applyGatewayChange).toHaveBeenCalledWith(
      { deletePduR: { path: '/Configuration/PduR/Routes/Gw_A_to_B' } },
      { revision: 'gw-v1', label: 'Gw_A_to_B' },
    );
  });

  test.each([1, 2])(
    'deleting a Com destination with %i branches removes only the intended scope',
    async (count) => {
      const gw = makeThreeChannelGatewayProjection();
      const mapping = gw.comMappings[0];
      if (count === 2) {
        const signal = gw.comSignals.find((s) => s.signalName === 'ClusterSpeed');
        mapping.destinations.push({
          containerPath: mapping.path + '/Cluster',
          containerName: 'Cluster',
          objectId: 'cluster',
          signalPath: signal.signalPath,
          signal,
          issues: [],
        });
      }
      const { applyGatewayChange } = openGateway(gw);
      click('gw-mode-com');
      click('gw-delete-com-branch-Destination');
      await waitFor(() => expect(body.getByTestId('gw-delete-confirm-btn').disabled).toBe(false));
      click('gw-delete-confirm-btn');
      await waitFor(() => expect(body.queryByTestId('gw-delete-dialog-body')).toBeNull());
      expect(applyGatewayChange).toHaveBeenCalledWith(
        {
          deleteComGw: {
            mappingPath: mapping.path,
            destinationPath: count === 1 ? null : mapping.destinations[0].containerPath,
          },
        },
        { revision: 'gw-v1', label: 'GwSig_Speed' },
      );
    },
  );

  test('channel filters hide unrelated routes and the other routes tab exposes local delivery', () => {
    openGateway();
    click('gw-src-channel-CAN_C');
    expect(body.getByTestId('gw-pdur-empty')).toBeTruthy();
    click('gw-src-channel-ALL');
    expect(body.getByTestId('gw-pdur-workspace')).toBeTruthy();
    click('gw-mode-com');
    click('gw-dst-channel-CAN_C');
    expect(body.getByTestId('gw-com-empty')).toBeTruthy();
    click('gw-dst-channel-ALL');
    click('gw-mode-other');
    expect(body.getByTestId('gw-other-routes-table').textContent).toContain('ComSpeedRx');
  });

  test.each(['zh-CN', 'en'])(
    '%s: PduR create dialog renders all 8 GatewayPduOwnerKind labels (including canTp and canNm) without errors',
    (language) => {
      previewLanguage(language);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const allOwnerKinds = [
        'dedicated',
        'com',
        'dcm',
        'canTp',
        'canNm',
        'cdd',
        'gateway',
        'unknown',
      ];
      const baseGw = makeThreeChannelGatewayProjection();
      const mkEndpoint = (ownerKind, direction, idx) => {
        const isRx = direction === 'rx';
        const channelId = isRx ? 'CAN_A' : 'CAN_B';
        const suffix = `${direction === 'rx' ? 'Rx' : 'Tx'}_${ownerKind}`;
        return {
          canIfPduPath: `/Configuration/CanIf/Init/CanIf_${suffix}`,
          canIfPduName: `CanIf_${suffix}`,
          canIfPduObjectId: `obj-${suffix}`,
          globalPduPath: `/Configuration/EcuC/Pdus/Global_${suffix}`,
          globalPduName: `Global_${suffix}`,
          channelId,
          channelName: channelId,
          physicalChannelPath: `/Extract/${channelId}/Channel`,
          direction,
          canId: (isRx ? 0x400 : 0x500) + idx,
          idFormat: 'standard',
          isFd: false,
          acceptsFd: false,
          length: 8,
          rxLengthCheck: isRx ? true : null,
          ownerKind,
          ownerPath: ownerKind === 'dedicated' ? null : `/Configuration/${ownerKind}/Pdu_${idx}`,
          comIpduPath: ownerKind === 'com' ? `/Configuration/Com/Pdu_${idx}` : null,
          txMode: isRx ? null : 'DIRECT',
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: `/Extract/${channelId}/Frame_${suffix}`,
          frameName: `Frame_${suffix}`,
        };
      };

      const fullOwnerGw = {
        ...baseGw,
        pdurEndpoints: [
          ...allOwnerKinds.map((kind, idx) => mkEndpoint(kind, 'rx', idx)),
          ...allOwnerKinds.map((kind, idx) => mkEndpoint(kind, 'tx', idx)),
        ],
      };

      try {
        openGateway(fullOwnerGw);
        click('gw-add-pdur-btn');

        const form = body.getByTestId('gw-create-form-pdur');
        expect(form).toBeTruthy();

        // Check source SelectField renders all 8 owner labels including canTp & canNm.
        const sourceTrigger = body.getByLabelText(translate('editor.comm.gw.fieldSourcePdu'));
        fireEvent.keyDown(sourceTrigger, { key: 'ArrowDown' });
        const listbox = body.getByRole('listbox');
        const optionTexts = within(listbox)
          .getAllByRole('option')
          .map((opt) => opt.textContent ?? '');
        for (const kind of allOwnerKinds) {
          const expectedLabel = translate(`editor.comm.gw.ownerLabel.${kind}`);
          expect(
            optionTexts.some((txt) => txt.includes(expectedLabel)),
            `${language}: source dropdown missing ownerLabel for ${kind} (${expectedLabel})`,
          ).toBe(true);
        }
        fireEvent.keyDown(listbox, { key: 'Escape' });

        // Destination candidate rows show all 8 owner labels (onlyConnectable defaults to false).
        const destList = body.getByTestId('gw-pdur-dest-candidates');
        for (const kind of allOwnerKinds) {
          const row = within(destList).getByTestId(`gw-pdur-candidate-CanIf_Tx_${kind}`);
          expect(row.textContent).toContain(translate(`editor.comm.gw.ownerLabel.${kind}`));
        }
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    },
  );
});

test('fallback gateway preserves standard and extended hex CAN identifiers', () => {
  const frames = ['0x123', '0x18FEF100', '123bad'].map((canIdRaw, i) => ({
    id: String(i),
    canIdRaw,
    idType: i === 1 ? '29-bit' : '11-bit',
    signals: [],
  }));
  const model = buildGatewayViewModel(null, null, null, [], frames);
  expect(model.pdurEndpoints.map((pdu) => pdu.canId)).toEqual([0x123, 0x18fef100, null]);
});

test('B6 (#1275): CommunicationGateway.css removes inset 2px left accent shadows (any token order), preserves selected error route cue, expands focused path, and allows wrapping on 1080px bridge/endpoint cards', () => {
  const gwCss = readFileSync(
    join(import.meta.dirname, '../src/features/views/CommunicationGateway.css'),
    'utf8',
  );
  const parsed = parseStylesheetRules(gwCss);
  // Zero left-side inset accent shadow in ANY CSS token order (inset-first OR color-first)
  const leftInsetDecls = parsed.allDeclarations.filter((d) => {
    if (d.prop !== 'box-shadow' || !/\binset\b/i.test(d.val)) return false;
    const stripped = d.val.replace(/[a-zA-Z_-]+\([^)]*\)/g, ' ').replace(/\binset\b/gi, ' ');
    const lengths = stripped
      .split(/\s+/)
      .filter((t) => /^(?:-?\d+(?:\.\d+)?px|0)$/.test(t))
      .map((t) => Number.parseFloat(t));
    return lengths.length >= 2 && lengths[0] >= 2 && lengths[1] === 0 && (lengths[2] ?? 0) === 0;
  });
  expect(leftInsetDecls).toEqual([]);

  // Cascade verification: unselected error vs selected source/target error must stay visually distinct
  const unselectedErrCard = { classes: ['autra-card', 'gw-item-card', 'has-error'] };
  const selectedErrSourceCard = {
    classes: ['autra-card', 'gw-item-card', 'is-selected', 'has-error'],
  };
  const selectedErrTargetCard = {
    classes: ['autra-card', 'gw-item-card', 'is-selected-target', 'has-error'],
  };
  expect(resolveCascade(parsed.rules, unselectedErrCard, 'background')?.value).toBe(
    'var(--error-bg)',
  );
  expect(resolveCascade(parsed.rules, unselectedErrCard, 'box-shadow')?.value).toBeUndefined();
  expect(resolveCascade(parsed.rules, selectedErrSourceCard, 'background')?.value).toBe(
    'var(--selection)',
  );
  expect(resolveCascade(parsed.rules, selectedErrSourceCard, 'box-shadow')?.value).toBe(
    'inset 0 0 0 var(--border-width) var(--error)',
  );
  expect(resolveCascade(parsed.rules, selectedErrTargetCard, 'background')?.value).toBe(
    'var(--data-teal-bg)',
  );
  expect(resolveCascade(parsed.rules, selectedErrTargetCard, 'box-shadow')?.value).toBe(
    'inset 0 0 0 var(--border-width) var(--error)',
  );

  // Selected error name stays semibold while unselected error stays medium weight
  expect(
    resolveCascade(
      parsed.rules,
      { classes: ['gw-item-name'], ancestors: [unselectedErrCard] },
      'font-weight',
    )?.value,
  ).toBe('var(--font-weight-medium)');
  expect(
    resolveCascade(
      parsed.rules,
      { classes: ['gw-item-name'], ancestors: [selectedErrSourceCard] },
      'font-weight',
    )?.value,
  ).toBe('var(--font-weight-semibold)');
  expect(
    resolveCascade(
      parsed.rules,
      { classes: ['gw-item-name'], ancestors: [selectedErrSourceCard] },
      'color',
    )?.value,
  ).toBe('var(--error)');

  // Clear keyboard focus-visible outline + full-path expansion strictly on :focus-visible
  // (never on :focus-within, which shifts card action buttons during mousedown)
  expect(gwCss).toMatch(
    /\.gw-pane-list\s+:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring-width\)\s+solid\s+var\(--focus\)/,
  );
  expect(gwCss).toMatch(
    /gw-item-select:focus-visible\s+\.gw-item-path[\s\S]*?white-space:\s*normal[\s\S]*?overflow-wrap:\s*anywhere/,
  );
  expect(gwCss).not.toMatch(/:focus-within\s+\.gw-item-path/);

  // Wrapping and anywhere overflow-wrap for 1080px bridge/endpoint readability
  expect(gwCss).toMatch(/\.gw-bridge-head\s*\{[^}]*flex-wrap:\s*wrap/);
  expect(gwCss).toMatch(/\.gw-bridge-rail\s*\{[^}]*flex-wrap:\s*wrap/);
  expect(gwCss).toMatch(/\.gw-item-top\s*\{[^}]*flex-wrap:\s*wrap/);
  expect(gwCss).toMatch(/\.gw-bridge-kv\s+dd\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test.each(['light', 'dark'])(
  'B6 R2 (#1275 P1) %s theme: swapping selection between two conflicting same-prefix PduR routes keeps both endpoints visually distinct from unselected error rows after keyboard focus leaves the list',
  (theme) => {
    document.documentElement.dataset.theme = theme;
    const baseCss = readFileSync(join(import.meta.dirname, '../src/shared/ui/base.css'), 'utf8');
    const gwCss = readFileSync(
      join(import.meta.dirname, '../src/features/views/CommunicationGateway.css'),
      'utf8',
    );
    const styleEl = document.createElement('style');
    styleEl.textContent = `${baseCss}\n${gwCss}`;
    document.head.appendChild(styleEl);

    try {
      const gw = makeThreeChannelGatewayProjection();
      const baseRoute = gw.pdurRoutes[0];
      const epSrcB = {
        ...baseRoute.sourceEndpoint,
        canIfPduPath: '/Configuration/CanIf/Init/CanIfRx_A_124_ExtendedPathTail',
        canIfPduName: 'CanIfRx_A_124',
        canId: 0x124,
      };
      const epDstB = {
        ...baseRoute.destEndpoint,
        canIfPduPath: '/Configuration/CanIf/Init/CanIfTx_B_322_ExtendedPathTail',
        canIfPduName: 'CanIfTx_B_322',
        canId: 0x322,
      };
      const conflictGw = {
        ...gw,
        pdurRoutes: [
          {
            ...baseRoute,
            shortName: 'Gw_BodyToPt_Alpha',
            path: '/Configuration/PduR/Routes/Gw_BodyToPt_Alpha',
            generationSupported: false,
            issues: [{ severity: 'error', code: 'lengthMismatch', message: 'Length mismatch A' }],
          },
          {
            ...baseRoute,
            shortName: 'Gw_BodyToPt_Beta',
            path: '/Configuration/PduR/Routes/Gw_BodyToPt_Beta',
            objectId: 'gw-rt-2',
            sourceEndpoint: epSrcB,
            destEndpoint: epDstB,
            generationSupported: false,
            issues: [{ severity: 'error', code: 'fdMismatch', message: 'FD mismatch B' }],
          },
        ],
      };

      const { objects, fields, references } = makeThreeChannelProjection();
      const controller = mockController({
        workspace: mockWorkspace({ name: 'GwConflictEcu' }),
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection: mockProjection({ objects, fields, references }),
        gatewayProjection: conflictGw,
      });

      const view = render(React.createElement(CommunicationView, { controller }));
      fireEvent.click(view.getByTestId('comm-channel-tab-GW'));

      const srcAlpha = view.getByTestId('gw-pdur-source-Gw_BodyToPt_Alpha');
      const srcBeta = view.getByTestId('gw-pdur-source-Gw_BodyToPt_Beta');
      const dstAlpha = view.getByTestId('gw-pdur-target-Gw_BodyToPt_Alpha');
      const dstBeta = view.getByTestId('gw-pdur-target-Gw_BodyToPt_Beta');

      // Select second conflicting route, then move keyboard focus away to the center bridge delete button
      fireEvent.click(within(srcBeta).getByRole('button', { pressed: false }));
      const bridgeDeleteBtn = view.getByTestId('gw-delete-pdur-Gw_BodyToPt_Beta');
      act(() => bridgeDeleteBtn.focus());
      expect(document.activeElement).toBe(bridgeDeleteBtn);

      // Center bridge & both endpoint panes agree on Gw_BodyToPt_Beta
      expect(view.getByTestId('gw-pdur-strategy-bridge').textContent).toContain('Gw_BodyToPt_Beta');
      expect(srcBeta.className).toContain('is-selected');
      expect(srcBeta.className).toContain('has-error');
      expect(srcAlpha.className).not.toContain('is-selected');
      expect(srcAlpha.className).toContain('has-error');
      expect(dstBeta.className).toContain('is-selected-target');
      expect(dstBeta.className).toContain('has-error');
      expect(dstAlpha.className).not.toContain('is-selected-target');
      expect(dstAlpha.className).toContain('has-error');

      // Explicit non-color selection cues appear ONLY on the selected endpoints
      expect(view.getByTestId('gw-pdur-source-selected-cue-Gw_BodyToPt_Beta')).toBeTruthy();
      expect(view.getByTestId('gw-pdur-target-selected-cue-Gw_BodyToPt_Beta')).toBeTruthy();
      expect(view.queryByTestId('gw-pdur-source-selected-cue-Gw_BodyToPt_Alpha')).toBeNull();
      expect(view.queryByTestId('gw-pdur-target-selected-cue-Gw_BodyToPt_Alpha')).toBeNull();

      // Resolve the actual theme tokens from base.css + CommunicationGateway.css cascade
      // for the rendered DOM elements' live classes (both light and dark Harbor themes)
      const parsedGw = parseStylesheetRules(gwCss);
      const rootTokens = Object.fromEntries(
        [
          ...(/:root\s*\{([\s\S]*?)\n\}/.exec(baseCss)?.[1] ?? '').matchAll(
            /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi,
          ),
        ].map(([, k, v]) => [k, v.trim()]),
      );
      const darkTokens = Object.fromEntries(
        [
          ...(/:root\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/.exec(baseCss)?.[1] ?? '').matchAll(
            /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi,
          ),
        ].map(([, k, v]) => [k, v.trim()]),
      );
      const themeTokens = theme === 'dark' ? { ...rootTokens, ...darkTokens } : rootTokens;
      const resolveThemeVal = (val) =>
        val?.replace(/var\((--[a-z0-9-]+)\)/gi, (_, name) => themeTokens[name] ?? `var(${name})`);
      const resolvedCardStyle = (el) => {
        const target = { classes: [...el.classList] };
        const bg = resolveThemeVal(resolveCascade(parsedGw.rules, target, 'background')?.value);
        const shadow = resolveThemeVal(resolveCascade(parsedGw.rules, target, 'box-shadow')?.value);
        return { bg, shadow };
      };
      const srcAlphaStyle = resolvedCardStyle(srcAlpha);
      const srcBetaStyle = resolvedCardStyle(srcBeta);
      const dstAlphaStyle = resolvedCardStyle(dstAlpha);
      const dstBetaStyle = resolvedCardStyle(dstBeta);
      expect(srcAlphaStyle.bg).toBe(themeTokens['--error-bg']);
      expect(srcAlphaStyle.shadow).toBeUndefined();
      expect(srcBetaStyle.bg).toBe(themeTokens['--selection']);
      expect(srcBetaStyle.bg).not.toBe(srcAlphaStyle.bg);
      expect(srcBetaStyle.shadow).toBe(`inset 0 0 0 1px ${themeTokens['--error']}`);
      expect(dstAlphaStyle.bg).toBe(themeTokens['--error-bg']);
      expect(dstAlphaStyle.shadow).toBeUndefined();
      expect(dstBetaStyle.bg).toBe(themeTokens['--data-teal-bg']);
      expect(dstBetaStyle.bg).not.toBe(dstAlphaStyle.bg);
      expect(dstBetaStyle.shadow).toBe(`inset 0 0 0 1px ${themeTokens['--error']}`);

      // Mock bounding boxes and confirm G2 reports 0 left-accent-stripe violations
      for (const el of [srcAlpha, srcBeta, dstAlpha, dstBeta]) {
        el.getBoundingClientRect = () => ({
          left: 10,
          top: 10,
          right: 320,
          bottom: 90,
          width: 310,
          height: 80,
          x: 10,
          y: 10,
          toJSON: () => ({}),
        });
      }
      const g2Violations = auditDomHardAssertions({
        doc: document,
        win: window,
        onlyG2LeftAccent: true,
      }).violations.filter((v) => v.category === 'left-accent-stripe');
      expect(g2Violations).toEqual([]);

      // Swap back to first conflicting route -> selection cues & classes swap cleanly
      fireEvent.click(within(dstAlpha).getByRole('button', { pressed: false }));
      expect(view.getByTestId('gw-pdur-strategy-bridge').textContent).toContain(
        'Gw_BodyToPt_Alpha',
      );
      expect(srcAlpha.className).toContain('is-selected');
      expect(dstAlpha.className).toContain('is-selected-target');
      expect(view.getByTestId('gw-pdur-source-selected-cue-Gw_BodyToPt_Alpha')).toBeTruthy();
      expect(view.queryByTestId('gw-pdur-source-selected-cue-Gw_BodyToPt_Beta')).toBeNull();
    } finally {
      styleEl.remove();
      delete document.documentElement.dataset.theme;
    }
  },
);

test('B6 R2 (#1275 P2-1): clicking Locate in matrix or ECUC tree from outside a gateway card fires once without :focus-within path expansion', () => {
  const gw = makeThreeChannelGatewayProjection();
  const { objects, fields, references } = makeThreeChannelProjection();
  const selectObject = vi.fn().mockResolvedValue(undefined);
  const controller = mockController({
    workspace: mockWorkspace({ name: 'GwClickEcu' }),
    capabilities: mockCapabilities({ hasWorkspace: true }),
    projection: mockProjection({ objects, fields, references }),
    gatewayProjection: gw,
    selectObject,
  });

  const view = render(React.createElement(CommunicationView, { controller }));
  fireEvent.click(view.getByTestId('comm-channel-tab-GW'));

  // Start with focus outside the card, then click the card's ECUC tree action
  const outsideBtn = view.getByTestId('gw-mode-pdur');
  act(() => outsideBtn.focus());
  const srcCard = view.getByTestId('gw-pdur-source-Gw_A_to_B');
  const treeBtn = within(srcCard).getByRole('button', {
    name: translate('editor.comm.gw.locateTree'),
  });
  fireEvent.mouseDown(treeBtn);
  act(() => treeBtn.focus());
  fireEvent.click(treeBtn);
  expect(selectObject).toHaveBeenCalledTimes(1);
  expect(selectObject).toHaveBeenCalledWith('rx-a-123');

  // Move focus outside the card again, then click Locate in matrix once
  act(() => outsideBtn.focus());
  const locateBtn = view.getByTestId('gw-locate-matrix-source-Gw_A_to_B');
  fireEvent.mouseDown(locateBtn);
  act(() => locateBtn.focus());
  fireEvent.click(locateBtn);
  expect(view.queryByTestId('comm-gateway-panel')).toBeNull();
  expect(view.getByTestId('comm-channel-tab-CAN_A').getAttribute('aria-selected')).toBe('true');
});

test.each(['zh-CN', 'en'])(
  'B6 (#1275) %s: GatewayCreateDialog uses compact footer continue-adding copy and retains source channel context for both PduR and Com',
  async (language) => {
    previewLanguage(language);
    const gw = makeThreeChannelGatewayProjection();
    const { objects, fields, references } = makeThreeChannelProjection();
    const applyGatewayChange = vi.fn().mockResolvedValue({
      result: { path: '/Configuration/PduR/Routes/Created', revision: 'gw-v2' },
    });
    const controller = mockController({
      workspace: mockWorkspace({ name: 'GwEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection({ objects, fields, references }),
      gatewayProjection: gw,
      applyGatewayChange,
      previewGatewayChange: vi.fn(),
    });
    const view = render(React.createElement(CommunicationView, { controller }));
    fireEvent.click(view.getByTestId('comm-channel-tab-GW'));

    const expectedCheckboxText = language === 'zh-CN' ? '应用后继续新增' : 'Add another';

    // 1. PduR dialog: short checkbox copy + preserves source channel & source PDU after apply
    fireEvent.click(view.getByTestId('gw-add-pdur-btn'));
    const pdurDialog = document.querySelector('[role="dialog"]');
    expect(pdurDialog).not.toBeNull();
    const pdurContinue = within(pdurDialog).getByTestId('gw-create-continue-checkbox');
    expect(pdurContinue.closest('label')?.textContent?.trim()).toBe(expectedCheckboxText);

    const pdurSrcChannelTrigger = within(pdurDialog).getByLabelText(
      translate('editor.comm.gw.fieldSourceChannel'),
    );
    const pdurSrcPduTrigger = within(pdurDialog).getByLabelText(
      translate('editor.comm.gw.fieldSourcePdu'),
    );
    const initialPdurSrcChannelText = pdurSrcChannelTrigger.textContent;
    const initialPdurSrcPduText = pdurSrcPduTrigger.textContent;

    fireEvent.click(within(pdurDialog).getByRole('radio', { name: 'CanIfTx_C_123' }));
    fireEvent.click(pdurContinue);
    fireEvent.click(within(pdurDialog).getByTestId('gw-create-submit-btn'));
    await waitFor(() =>
      expect(within(pdurDialog).getByRole('radio', { name: 'CanIfTx_C_123' }).checked).toBe(false),
    );
    // Dialog remains open and retains exact source channel & source PDU context
    expect(within(pdurDialog).getByTestId('gw-create-form-pdur')).toBeTruthy();
    expect(
      within(pdurDialog).getByLabelText(translate('editor.comm.gw.fieldSourceChannel')).textContent,
    ).toBe(initialPdurSrcChannelText);
    expect(
      within(pdurDialog).getByLabelText(translate('editor.comm.gw.fieldSourcePdu')).textContent,
    ).toBe(initialPdurSrcPduText);
    fireEvent.click(within(pdurDialog).getByTestId('gw-create-cancel-btn'));

    // 2. Com dialog: short checkbox copy + preserves source channel & source signal after apply
    fireEvent.click(view.getByTestId('gw-mode-com'));
    fireEvent.click(view.getByTestId('gw-add-com-btn'));
    const comDialog = document.querySelector('[role="dialog"]');
    expect(comDialog).not.toBeNull();
    const comContinue = within(comDialog).getByTestId('gw-create-continue-checkbox');
    expect(comContinue.closest('label')?.textContent?.trim()).toBe(expectedCheckboxText);

    const initialComSrcChannelText = within(comDialog).getByLabelText(
      translate('editor.comm.gw.fieldSourceChannel'),
    ).textContent;
    const initialComSrcSigText = within(comDialog).getByLabelText(
      translate('editor.comm.gw.fieldSourceSignal'),
    ).textContent;

    fireEvent.click(within(comDialog).getByRole('checkbox', { name: 'ClusterSpeed' }));
    fireEvent.click(comContinue);
    fireEvent.click(within(comDialog).getByTestId('gw-create-submit-btn'));
    await waitFor(() =>
      expect(within(comDialog).getByRole('checkbox', { name: 'ClusterSpeed' }).checked).toBe(false),
    );
    expect(within(comDialog).getByTestId('gw-create-form-com')).toBeTruthy();
    expect(
      within(comDialog).getByLabelText(translate('editor.comm.gw.fieldSourceChannel')).textContent,
    ).toBe(initialComSrcChannelText);
    expect(
      within(comDialog).getByLabelText(translate('editor.comm.gw.fieldSourceSignal')).textContent,
    ).toBe(initialComSrcSigText);
  },
);

test.each(['zh-CN', 'en'])(
  'Issue #1336 %s: COM create and add-branch dialogs surface ARXML-only notice in footer and continue-adding toast while PduR stays unchanged',
  async (language) => {
    previewLanguage(language);
    const gw = makeThreeChannelGatewayProjection();
    const { objects, fields, references } = makeThreeChannelProjection();
    const applyGatewayChange = vi.fn().mockResolvedValue({
      result: { path: '/Configuration/Com/Config/Created', revision: 'gw-v2' },
    });
    const controller = mockController({
      workspace: mockWorkspace({ name: 'GwNoticeEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection({ objects, fields, references }),
      gatewayProjection: gw,
      applyGatewayChange,
      previewGatewayChange: vi.fn(),
    });
    const view = render(React.createElement(CommunicationView, { controller }));
    fireEvent.click(view.getByTestId('comm-channel-tab-GW'));

    // 1. PduR dialog omits COM ARXML-only footer hint and keeps standard createdToast
    fireEvent.click(view.getByTestId('gw-add-pdur-btn'));
    const pdurDialog = document.querySelector('[role="dialog"]');
    expect(pdurDialog).not.toBeNull();
    expect(within(pdurDialog).queryByTestId('gw-create-com-scope-note')).toBeNull();
    fireEvent.click(within(pdurDialog).getByRole('radio', { name: 'CanIfTx_C_123' }));
    fireEvent.click(within(pdurDialog).getByTestId('gw-create-continue-checkbox'));
    fireEvent.click(within(pdurDialog).getByTestId('gw-create-submit-btn'));
    const pdurStatus = await waitFor(() => {
      const node = pdurDialog.querySelector('.notice.success');
      expect(node).not.toBeNull();
      return node;
    });
    expect(pdurStatus.textContent).toContain(
      translate('editor.comm.gw.createdToast', { name: 'Gw_CanIfRx_A_Free' }),
    );
    expect(pdurStatus.textContent).not.toContain('ARXML');
    expect(pdurStatus.textContent).not.toMatch(
      /暂不生成 C 代码|C code generation is not yet supported/i,
    );
    fireEvent.click(within(pdurDialog).getByTestId('gw-create-cancel-btn'));

    // 2. COM create dialog renders ARXML-only footer hint and ARXML-only continue-adding toast
    fireEvent.click(view.getByTestId('gw-mode-com'));
    fireEvent.click(view.getByTestId('gw-add-com-btn'));
    const comDialog = document.querySelector('[role="dialog"]');
    expect(comDialog).not.toBeNull();
    const comFooter = comDialog.querySelector('footer');
    const comScopeNote = within(comFooter).getByTestId('gw-create-com-scope-note');
    expect(comScopeNote.textContent).toContain(translate('editor.comm.gw.comArxmlOnlyFooterNote'));
    const standingSpan = comScopeNote.querySelector('[data-copy-role="standing"]');
    expect(standingSpan?.getAttribute('data-copy-key')).toBe(
      'editor.comm.gw.comArxmlOnlyFooterNote',
    );
    fireEvent.click(within(comDialog).getByRole('checkbox', { name: 'ClusterSpeed' }));
    fireEvent.click(within(comDialog).getByTestId('gw-create-continue-checkbox'));
    fireEvent.click(within(comDialog).getByTestId('gw-create-submit-btn'));
    const comStatus = await waitFor(() => {
      const node = comDialog.querySelector('.notice.success');
      expect(node).not.toBeNull();
      return node;
    });
    expect(comStatus.textContent).toContain(
      translate('editor.comm.gw.createdComToast', { name: 'GwSig_SpeedRaw' }),
    );
    expect(comStatus.textContent).not.toMatch(/Saved|已保存|已写入/i);
    expect(comStatus.textContent).toContain(
      language === 'zh-CN'
        ? '已应用到 ARXML，暂不生成 C 代码'
        : 'Applied gateway mapping GwSig_SpeedRaw to ARXML. C code generation is not yet supported.',
    );
    fireEvent.click(within(comDialog).getByTestId('gw-create-cancel-btn'));

    // 3. COM add-branch dialog also renders ARXML-only footer hint
    fireEvent.click(view.getByTestId('gw-add-com-branch-GwSig_Speed'));
    const branchDialog = document.querySelector('[role="dialog"]');
    expect(branchDialog).not.toBeNull();
    const branchFooter = branchDialog.querySelector('footer');
    const branchScopeNote = within(branchFooter).getByTestId('gw-create-com-scope-note');
    expect(branchScopeNote.textContent).toContain(
      translate('editor.comm.gw.comArxmlOnlyFooterNote'),
    );
  },
);

test.each(['zh-CN', 'en'])(
  'Issue #1336 %s: applyGatewayChange sets ARXML-only success notice for COM create/branch and keeps PduR/delete unchanged',
  async (language) => {
    previewLanguage(language);
    const makeSession = () => {
      const stateRef = {
        current: {
          workspace: mockWorkspace({ name: 'GwToastEcu', integrationCandidate: false }),
          changes: [],
          integrationUnapplied: false,
          notice: null,
          activeDocument: { kind: 'communication' },
          stages: {},
          integrationInspection: null,
        },
      };
      return {
        stateRef,
        running: { current: false },
        capabilitiesRef: { current: { hasWorkspace: false } },
        epoch: { current: 1 },
        call: vi.fn().mockResolvedValue({
          workspace: mockWorkspace({
            name: 'GwToastEcu',
            dirty: true,
            integrationCandidate: false,
          }),
          path: '/Configuration/Gateway/Created',
        }),
        patchState: (patch) => {
          Object.assign(stateRef.current, patch);
        },
        field: (key) => (value) => {
          stateRef.current[key] = value;
        },
      };
    };

    const cases = [
      {
        request: {
          createComGw: {
            name: 'GwSig_New',
            sourceSignal: '/Config/Com/Src',
            destSignals: ['/Config/Com/Dst'],
          },
        },
        label: 'GwSig_New',
        expectedKey: 'editor.comm.gw.createdComToast',
        expectArxml: true,
      },
      {
        request: {
          addComGwDestination: {
            mappingPath: '/Config/Com/GwSig_Speed',
            destSignal: '/Config/Com/ClusterSpeed',
          },
        },
        label: 'GwSig_Speed',
        expectedKey: 'editor.comm.gw.createdComToast',
        expectArxml: true,
      },
      {
        request: {
          createPduR: {
            name: 'Gw_A_to_C',
            sourceCanIfPdu: '/Config/CanIf/Rx',
            destCanIfPdu: '/Config/CanIf/Tx',
            dataProvision: 'PDUR_DIRECT',
          },
        },
        label: 'Gw_A_to_C',
        expectedKey: 'editor.comm.gw.createdToast',
        expectArxml: false,
      },
      {
        request: {
          deleteComGw: {
            mappingPath: '/Config/Com/GwSig_Speed',
            destinationPath: null,
          },
        },
        label: 'GwSig_Speed',
        expectedKey: 'editor.comm.gw.deletedToast',
        expectArxml: false,
      },
    ];

    for (const item of cases) {
      const session = makeSession();
      const actions = createGatewayActions(session, {
        invalidateAfterEdit: vi.fn(),
        acceptIntegration: vi.fn(),
      });
      await actions.applyGatewayChange(item.request, { label: item.label });
      expect(session.stateRef.current.workspace?.dirty).toBe(true);
      expect(session.stateRef.current.notice?.tone).toBe('success');
      const rendered = localize(session.stateRef.current.notice.text);
      expect(rendered).toBe(translate(item.expectedKey, { name: item.label }));
      if (item.expectArxml) {
        expect(rendered).toContain('ARXML');
        expect(rendered).not.toMatch(/Saved|已保存|已写入/i);
        expect(rendered).toContain(language === 'zh-CN' ? '已应用' : 'Applied');
        expect(rendered).toContain(
          language === 'zh-CN' ? '暂不生成 C 代码' : 'C code generation is not yet supported',
        );
      } else {
        expect(rendered).not.toContain('ARXML');
        expect(rendered).not.toMatch(/暂不生成 C 代码|C code generation is not yet supported/i);
      }
    }
  },
);
