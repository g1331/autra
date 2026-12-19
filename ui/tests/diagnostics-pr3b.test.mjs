// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import {
  decodeIso14229DtcStatusBits,
  decodePrintableAsciiFromHex,
} from '../src/features/views/TestbenchDtcDecoder';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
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
          targetPath,
          targetObjectId,
          targetKind: 'ECUC-CONTAINER-VALUE',
          resolved: Boolean(targetObjectId),
        }
      : null,
    linkedEdit: null,
  };
}

function makeFullDiagnosticProjection({
  includeDem = true,
  includeNvm = true,
  datasetBits = 1,
} = {}) {
  const objects = [
    makeObj('mod-dcm', null, '/Config/Dcm', 'Dcm', '/AUTOSAR/EcucDefs/Dcm', true),
    makeObj(
      'o-buf',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer_0',
      'DcmDslBuffer_0',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer',
    ),
    makeObj(
      'o-sess-def',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DefaultSession',
      'DefaultSession',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow',
    ),
    makeObj(
      'o-sess-ext',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/ExtendedSession',
      'ExtendedSession',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow',
    ),
    makeObj(
      'o-sec-l1',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/Level1',
      'Level1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow',
    ),
    makeObj(
      'o-did-vin',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DidVin',
      'DidVin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
    ),
    makeObj(
      'o-did-vin-info',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DidVinInfo',
      'DidVinInfo',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo',
    ),
    makeObj(
      'o-did-vin-r',
      'o-did-vin-info',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DidVinInfo/Read',
      'Read',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidRead',
    ),
    makeObj(
      'o-did-vin-w',
      'o-did-vin-info',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DidVinInfo/Write',
      'Write',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidWrite',
    ),
    makeObj(
      'o-did-vin-sig',
      'o-did-vin',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DidVin/Sig',
      'Sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
    ),
    makeObj(
      'o-data-vin',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DataVin',
      'DataVin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
    ),
    makeObj(
      'o-routine',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/RoutineSelfTest',
      'RoutineSelfTest',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine',
    ),
    makeObj(
      'o-routine-start',
      'o-routine',
      '/Config/Dcm/DcmConfigSet/DcmDsp/RoutineSelfTest/Start',
      'Start',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspStartRoutine',
    ),
    makeObj(
      'o-routine-out',
      'o-routine-start',
      '/Config/Dcm/DcmConfigSet/DcmDsp/RoutineSelfTest/Start/Out',
      'Out',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspStartRoutine/DcmDspStartRoutineOut',
    ),
    makeObj(
      'o-routine-sig',
      'o-routine-out',
      '/Config/Dcm/DcmConfigSet/DcmDsp/RoutineSelfTest/Start/Out/StatusSig',
      'StatusSig',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspStartRoutine/DcmDspStartRoutineOut/DcmDspStartRoutineOutSignal',
    ),
    makeObj(
      'o-auth-l1',
      'mod-dcm',
      '/Config/Dcm/DcmConfigSet/DcmDsp/AuthExtL1',
      'AuthExtL1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspCommonAuthorization',
    ),
  ];

  const serviceIds = [0x10, 0x3e, 0x22, 0x2e, 0x27, 0x31];
  if (includeDem) serviceIds.push(0x19, 0x14, 0x85);
  for (const sid of serviceIds) {
    objects.push(
      makeObj(
        `o-svc-${sid}`,
        'mod-dcm',
        `/Config/Dcm/Svc_${sid}`,
        `Svc_${sid}`,
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
      ),
    );
  }

  const fields = [
    makeField(
      'f-buf',
      'o-buf',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer/DcmDslBufferSize',
      'integer',
      64,
    ),
    makeField(
      'f-sess-def',
      'o-sess-def',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow/DcmDspSessionLevel',
      'integer',
      1,
    ),
    makeField(
      'f-sess-ext',
      'o-sess-ext',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow/DcmDspSessionLevel',
      'integer',
      3,
    ),
    makeField(
      'f-sec-lvl',
      'o-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecurityLevel',
      'integer',
      1,
    ),
    makeField(
      'f-sec-seed',
      'o-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecuritySeedSize',
      'integer',
      4,
    ),
    makeField(
      'f-sec-key',
      'o-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecurityKeySize',
      'integer',
      4,
    ),
    makeField(
      'f-sec-att',
      'o-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecurityNumAttDelay',
      'integer',
      3,
    ),
    makeField(
      'f-sec-delay',
      'o-sec-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow/DcmDspSecurityDelayTime',
      'float',
      '5.0',
    ),
    makeField(
      'f-did-vin',
      'o-did-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidIdentifier',
      'integer',
      61840,
    ),
    makeField(
      'f-data-vin-len',
      'o-data-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData/DcmDspDataByteSize',
      'integer',
      17,
    ),
    makeField(
      'f-routine-id',
      'o-routine',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspRoutineIdentifier',
      'integer',
      65280,
    ),
    makeField(
      'f-routine-out-bits',
      'o-routine-sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspStartRoutine/DcmDspStartRoutineOut/DcmDspStartRoutineOutSignal/DcmDspRoutineParameterSize',
      'integer',
      16,
    ),
    ...serviceIds.map((sid) =>
      makeField(
        `f-svc-${sid}`,
        `o-svc-${sid}`,
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService/DcmDsdSidTabServiceId',
        'integer',
        sid,
      ),
    ),
    makeRef(
      'r-did-info',
      'o-did-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidInfoRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DidVinInfo',
      'o-did-vin-info',
    ),
    makeRef(
      'r-did-data',
      'o-did-vin-sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal/DcmDspDidDataRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DataVin',
      'o-data-vin',
    ),
    makeRef(
      'r-did-r-sess',
      'o-did-vin-r',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidRead/DcmDspDidReadSessionRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DefaultSession',
      'o-sess-def',
    ),
    makeRef(
      'r-did-w-sess',
      'o-did-vin-w',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidWrite/DcmDspDidWriteSessionRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/ExtendedSession',
      'o-sess-ext',
    ),
    makeRef(
      'r-did-w-sec',
      'o-did-vin-w',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidWrite/DcmDspDidWriteSecurityLevelRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/Level1',
      'o-sec-l1',
    ),
    makeRef(
      'r-routine-auth',
      'o-routine-start',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspStartRoutine/DcmDspStartRoutineCommonAuthorizationRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/AuthExtL1',
      'o-auth-l1',
    ),
    makeRef(
      'r-auth-sess',
      'o-auth-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspCommonAuthorization/DcmDspCommonAuthorizationSessionRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/ExtendedSession',
      'o-sess-ext',
    ),
    makeRef(
      'r-auth-sec',
      'o-auth-l1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspCommonAuthorization/DcmDspCommonAuthorizationSecurityLevelRef',
      '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/Level1',
      'o-sec-l1',
    ),
  ];

  const references = [
    {
      fieldId: 'r-did-info',
      objectId: 'o-did-vin',
      targetId: 'o-did-vin-info',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/DidVinInfo',
      dest: 'ECUC-CONTAINER-VALUE',
    },
    {
      fieldId: 'r-did-data',
      objectId: 'o-did-vin-sig',
      targetId: 'o-data-vin',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/DataVin',
      dest: 'ECUC-CONTAINER-VALUE',
    },
    {
      fieldId: 'r-did-r-sess',
      objectId: 'o-did-vin-r',
      targetId: 'o-sess-def',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DefaultSession',
      dest: 'ECUC-CONTAINER-VALUE',
    },
    {
      fieldId: 'r-did-w-sess',
      objectId: 'o-did-vin-w',
      targetId: 'o-sess-ext',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/ExtendedSession',
      dest: 'ECUC-CONTAINER-VALUE',
    },
    {
      fieldId: 'r-did-w-sec',
      objectId: 'o-did-vin-w',
      targetId: 'o-sec-l1',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/Level1',
      dest: 'ECUC-CONTAINER-VALUE',
    },
    {
      fieldId: 'r-routine-auth',
      objectId: 'o-routine-start',
      targetId: 'o-auth-l1',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/AuthExtL1',
      dest: 'ECUC-CONTAINER-VALUE',
    },
    {
      fieldId: 'r-auth-sess',
      objectId: 'o-auth-l1',
      targetId: 'o-sess-ext',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/ExtendedSession',
      dest: 'ECUC-CONTAINER-VALUE',
    },
    {
      fieldId: 'r-auth-sec',
      objectId: 'o-auth-l1',
      targetId: 'o-sec-l1',
      rawPath: '/Config/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/Level1',
      dest: 'ECUC-CONTAINER-VALUE',
    },
  ];

  if (includeDem) {
    objects.push(
      makeObj('mod-dem', null, '/Config/Dem', 'Dem', '/AUTOSAR/EcucDefs/Dem', true),
      makeObj(
        'o-dem-pri',
        'mod-dem',
        '/Config/Dem/PrimaryMem',
        'PrimaryMem',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemMemory/DemPrimaryMemory',
      ),
      makeObj(
        'o-dtc-1',
        'mod-dem',
        '/Config/Dem/DtcCanTimeout',
        'DtcCanTimeout',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
      ),
      makeObj(
        'o-ev-1',
        'mod-dem',
        '/Config/Dem/EvCanTimeout',
        'EvCanTimeout',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
      ),
      makeObj(
        'o-ev-1-deb',
        'o-ev-1',
        '/Config/Dem/EvCanTimeout/Debounce',
        'Debounce',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceCounterBased',
      ),
      makeObj(
        'o-dem-nv',
        'mod-dem',
        '/Config/Dem/NvRefDem',
        'NvRefDem',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemNvRamBlockId',
      ),
    );
    fields.push(
      makeField(
        'f-dem-max',
        'o-dem-pri',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemMemory/DemPrimaryMemory/DemMaxNumberEventEntryPrimary',
        'integer',
        8,
      ),
      makeField(
        'f-dtc-val',
        'o-dtc-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC/DemDtcValue',
        'integer',
        0xc10087,
      ),
      makeField(
        'f-ev-id',
        'o-ev-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemEventId',
        'integer',
        1,
      ),
      makeField(
        'f-ev-th',
        'o-ev-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemEventConfirmationThreshold',
        'integer',
        1,
      ),
      makeField(
        'f-ev-nv-strat',
        'o-dtc-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC/DemNvStorageStrategy',
        'enumeration',
        'DEM_NV_STORAGE_ON_SHUTDOWN',
        {
          enumeration: ['DEM_NV_STORAGE_IMMEDIATE', 'DEM_NV_STORAGE_ON_SHUTDOWN'],
        },
      ),
      makeField(
        'f-ev-deb-f',
        'o-ev-1-deb',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceCounterBased/DemDebounceCounterFailedThreshold',
        'integer',
        3,
      ),
      makeField(
        'f-ev-deb-p',
        'o-ev-1-deb',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceCounterBased/DemDebounceCounterPassedThreshold',
        'integer',
        -3,
      ),
      makeRef(
        'r-ev-dtc',
        'o-ev-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDTCRef',
        '/Config/Dem/DtcCanTimeout',
        'o-dtc-1',
      ),
      makeRef(
        'r-dem-nvm',
        'o-dem-nv',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemNvRamBlockId/DemNvRamBlockIdRef',
        includeNvm ? '/Config/NvM/DemPrimaryBlock' : null,
        includeNvm ? 'o-nvm-1' : null,
      ),
    );
    references.push({
      fieldId: 'r-ev-dtc',
      objectId: 'o-ev-1',
      targetId: 'o-dtc-1',
      rawPath: '/Config/Dem/DtcCanTimeout',
      dest: 'ECUC-CONTAINER-VALUE',
    });
    if (includeNvm) {
      references.push({
        fieldId: 'r-dem-nvm',
        objectId: 'o-dem-nv',
        targetId: 'o-nvm-1',
        rawPath: '/Config/NvM/DemPrimaryBlock',
        dest: 'ECUC-CONTAINER-VALUE',
      });
    }
  }

  if (includeNvm) {
    objects.push(
      makeObj('mod-nvm', null, '/Config/NvM', 'NvM', '/AUTOSAR/EcucDefs/NvM', true),
      makeObj(
        'o-nvm-common',
        'mod-nvm',
        '/Config/NvM/NvMCommon',
        'NvMCommon',
        '/AUTOSAR/EcucDefs/NvM/NvMCommon',
      ),
      makeObj(
        'o-nvm-1',
        'mod-nvm',
        '/Config/NvM/DemPrimaryBlock',
        'DemPrimaryBlock',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
      ),
      makeObj(
        'o-nvm-2',
        'mod-nvm',
        '/Config/NvM/DidBlock',
        'DidBlock',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
      ),
      makeObj('mod-fee', null, '/Config/Fee', 'Fee', '/AUTOSAR/EcucDefs/Fee', true),
      makeObj(
        'o-fee-gen',
        'mod-fee',
        '/Config/Fee/FeeGeneral',
        'FeeGeneral',
        '/AUTOSAR/EcucDefs/Fee/FeeGeneral',
      ),
      makeObj(
        'o-fee-1',
        'mod-fee',
        '/Config/Fee/FeeDemBlock',
        'FeeDemBlock',
        '/AUTOSAR/EcucDefs/Fee/FeeBlockConfiguration',
      ),
      makeObj(
        'o-fee-2',
        'mod-fee',
        '/Config/Fee/FeeDidBlock',
        'FeeDidBlock',
        '/AUTOSAR/EcucDefs/Fee/FeeBlockConfiguration',
      ),
    );
    fields.push(
      makeField(
        'f-nvm-ds',
        'o-nvm-common',
        '/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMDatasetSelectionBits',
        'integer',
        datasetBits,
      ),
      makeField(
        'f-fee-ps',
        'o-fee-gen',
        '/AUTOSAR/EcucDefs/Fee/FeeGeneral/FeeVirtualPageSize',
        'integer',
        8,
      ),
      makeField(
        'f-nvm-1-id',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvramBlockIdentifier',
        'integer',
        2,
      ),
      makeField(
        'f-nvm-1-len',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockLength',
        'integer',
        4,
      ),
      makeField(
        'f-nvm-1-mgmt',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockManagementType',
        'enumeration',
        'NVM_BLOCK_REDUNDANT',
        {
          enumeration: ['NVM_BLOCK_NATIVE', 'NVM_BLOCK_REDUNDANT'],
        },
      ),
      makeField(
        'f-nvm-1-num',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockNum',
        'integer',
        2,
      ),
      makeField(
        'f-nvm-1-crc-en',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockUseCrc',
        'boolean',
        'true',
      ),
      makeField(
        'f-nvm-1-crc-t',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockCrcType',
        'enumeration',
        'NVM_CRC16',
        {
          enumeration: ['NVM_CRC16', 'NVM_CRC32'],
        },
      ),
      makeField(
        'f-nvm-1-rom',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/AutraNvMRomDefaultHex',
        'string',
        'AA BB',
      ),
      makeField(
        'f-nvm-1-base',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockBaseNumber',
        'integer',
        1,
      ),
      makeField(
        'f-nvm-2-id',
        'o-nvm-2',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvramBlockIdentifier',
        'integer',
        3,
      ),
      makeField(
        'f-nvm-2-len',
        'o-nvm-2',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockLength',
        'integer',
        17,
      ),
      makeField(
        'f-nvm-2-mgmt',
        'o-nvm-2',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockManagementType',
        'enumeration',
        'NVM_BLOCK_NATIVE',
        {
          enumeration: ['NVM_BLOCK_NATIVE', 'NVM_BLOCK_REDUNDANT'],
        },
      ),
      makeField(
        'f-nvm-2-num',
        'o-nvm-2',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockNum',
        'integer',
        1,
      ),
      makeField(
        'f-nvm-2-base',
        'o-nvm-2',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockBaseNumber',
        'integer',
        2,
      ),
      makeField(
        'f-fee-1-num',
        'o-fee-1',
        '/AUTOSAR/EcucDefs/Fee/FeeBlockConfiguration/FeeBlockNumber',
        'integer',
        2,
      ),
      makeField(
        'f-fee-2-num',
        'o-fee-2',
        '/AUTOSAR/EcucDefs/Fee/FeeBlockConfiguration/FeeBlockNumber',
        'integer',
        4,
      ),
    );
  }

  return mockProjection({
    sources: [{ sourceId: 's1', path: '/tmp/diag/ecuc.arxml', readonly: false, sha256: '1' }],
    objects,
    fields,
    references,
    referenceCandidates: [
      {
        fieldId: 'r-did-data',
        candidates: [
          {
            objectId: 'o-data-vin',
            path: '/Config/Dcm/DcmConfigSet/DcmDsp/DataVin',
            shortName: 'DataVin',
          },
        ],
      },
    ],
  });
}

function makeFullTestbenchSnapshot(overrides = {}) {
  const catalog = {
    defaultStepMs: 10,
    channels: [{ controllerId: 0, name: 'CAN0', fdEnabled: false, bitrate: 500000 }],
    frames: [],
    persistenceEnabled: true,
    diagnostic: {
      channelId: 0,
      channelName: 'CAN0',
      requestCanId: 0x700,
      requestExtended: false,
      requestFd: false,
      responseCanId: 0x708,
      responseExtended: false,
      responseFd: false,
      rxMaxDl: 8,
      txDl: 8,
      paddingByte: 0x55,
      p2Ms: 50,
      p2StarMs: 5000,
      s3Ms: 5000,
      nCrMs: 1000,
      bufferBytes: 64,
      dids: [
        {
          did: 0xf190,
          hex: '0xF190',
          name: 'VIN',
          builtIn: false,
          readable: true,
          writable: true,
          byteLength: 4,
          sessions: [1, 3],
          writeSessions: [3],
          writeSecurityLevels: [1],
          nvmBacked: true,
        },
        {
          did: 0xf186,
          hex: '0xF186',
          name: 'ActiveDiagnosticSession',
          builtIn: true,
          readable: true,
          writable: false,
          byteLength: 1,
          sessions: [1, 3],
          writeSessions: [],
          writeSecurityLevels: [],
          nvmBacked: false,
        },
      ],
      securityLevels: [
        {
          name: 'Level1',
          level: 1,
          seedSize: 4,
          keySize: 4,
          maxAttempts: 3,
          delayMs: 5000,
          bootDelayMs: 0,
          resetAttemptsOnTimeout: true,
        },
      ],
      routines: [
        {
          routineId: 0xff00,
          hex: '0xFF00',
          name: 'SelfTest',
          supportsStart: true,
          supportsStop: false,
          supportsResults: true,
          startRequestBytes: 2,
          stopRequestBytes: 0,
          resultRequestBytes: 0,
          sessions: [3],
          securityLevels: [1],
          subfunctions: [
            { subfunction: 0x01, inBytes: 2, outBytes: 1, sessions: [3], securityLevels: [1] },
            { subfunction: 0x03, inBytes: 0, outBytes: 2, sessions: [3], securityLevels: [] },
          ],
        },
      ],
      dem: {
        statusMask: 0x7f,
        events: [
          {
            eventId: 1,
            name: 'EvCanTimeout',
            dtc: 0xc10087,
            dtcHex: '0xC10087',
            immediate: false,
          },
        ],
      },
      persistenceEnabled: true,
      supportedServices: [0x10, 0x3e, 0x22, 0x2e, 0x27, 0x31, 0x19, 0x14, 0x85],
      plannedServices: [],
    },
  };
  return {
    state: 'running',
    freshness: 'fresh',
    staleReason: null,
    binaryPath: '/tmp/ecu_host_batch',
    sourceDirectory: '/tmp/src',
    buildDirectory: '/tmp/build',
    epochMs: 120,
    activeSession: 0x01,
    s3RemainingMs: null,
    activeSecurityLevel: 0,
    securityAttemptCount: 0,
    securityDelayRemainingMs: 0,
    securityLevelStates: [],
    dtcSettingEnabled: true,
    nvStoreActive: true,
    nvStoreLabel: 'nv-store/demo',
    catalog,
    channelModes: { 0: 'STARTED' },
    signals: [],
    traces: [],
    lastUds: null,
    rawLogTail: [],
    ...overrides,
  };
}

describe('Issue #773 PR-3b — 13 Counterexamples & Full Diagnostics/Testbench UX', () => {
  test('#1: unconfigured Dem/NvM stays honest in ArchitectureCanvas, DiagnosticsView, and TestbenchView', () => {
    const m1Projection = makeFullDiagnosticProjection({ includeDem: false, includeNvm: false });
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: m1Projection,
      testbenchSnapshot: makeFullTestbenchSnapshot({
        nvStoreActive: false,
        nvStoreLabel: null,
        catalog: {
          ...makeFullTestbenchSnapshot().catalog,
          persistenceEnabled: false,
          diagnostic: {
            ...makeFullTestbenchSnapshot().catalog.diagnostic,
            dem: null,
            persistenceEnabled: false,
          },
        },
      }),
    });

    const arch = render(React.createElement(ArchitectureCanvas, { controller: c }));
    expect(arch.container.querySelector('[data-mod="Dem"]').getAttribute('data-present')).toBe(
      'false',
    );
    expect(arch.container.querySelector('[data-mod="NvM"]').getAttribute('data-present')).toBe(
      'false',
    );
    cleanup();

    const diag = render(React.createElement(DiagnosticsView, { controller: c }));
    expect(diag.queryByTestId('diag-m2-slot')).toBeNull();
    expect(diag.getByTestId('diagnostics-view').textContent).not.toContain('M2-A');
    fireEvent.click(diag.getByTestId('diag-tab-dem'));
    expect(diag.getByTestId('diag-dem-unconfigured')).toBeTruthy();
    fireEvent.click(diag.getByTestId('diag-tab-nvm'));
    expect(diag.getByTestId('diag-nvm-unconfigured')).toBeTruthy();
    cleanup();

    const tb = render(React.createElement(TestbenchView, { controller: c }));
    expect(tb.queryByTestId('tb-reset-nv-btn')).toBeNull();
    expect(tb.queryByTestId('tb-status-nv')).toBeNull();
    expect(tb.getByTestId('tb-restart-btn').textContent).not.toContain('NV');
  });

  test('#1b: configured Dem/NvM light up on ArchitectureCanvas and navigate directly to Dem/NvM sub-tabs', () => {
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeFullDiagnosticProjection({ includeDem: true, includeNvm: true }),
    });
    const arch = render(React.createElement(ArchitectureCanvas, { controller: c }));
    const demCard = arch.container.querySelector('[data-mod="Dem"]');
    const nvmCard = arch.container.querySelector('[data-mod="NvM"]');
    expect(demCard.getAttribute('data-present')).toBe('true');
    expect(nvmCard.getAttribute('data-present')).toBe('true');
    expect(demCard.querySelector('.status-icon-ok')).toBeTruthy();
    expect(nvmCard.querySelector('.status-icon-ok')).toBeTruthy();

    fireEvent.click(demCard);
    expect(c.setDiagFocus).toHaveBeenCalledWith({ tab: 'dem' });
    expect(c.openDocument).toHaveBeenCalledWith({ kind: 'diagnostics' });

    fireEvent.click(nvmCard);
    expect(c.setDiagFocus).toHaveBeenCalledWith({ tab: 'nvm' });
  });

  test('#2 & #3 & #4: negative testability (never disable 0x2E/0x31), 0x27 no fake keygen, S3/cooldown status, NRC 1-click helpers', () => {
    const udsHistory = [
      {
        epochMs: 120,
        requestHex: '2E F1 90 01 02 03 04',
        responseHex: '7F 2E 33',
        status: 'negative',
        serviceId: 0x2e,
        responseSid: 0x7f,
        did: null,
        didHex: null,
        didDataHex: null,
        didDecodedU32: null,
        sessionId: null,
        p2Ms: null,
        p2StarMs: null,
        routineIdHex: null,
        routineSubfunction: null,
        routineStatusHex: null,
        securitySeedHex: null,
        securityUnlockedLevel: null,
        dtcSubfunction: null,
        dtcStatusAvailabilityMask: null,
        dtcCount: null,
        dtcRecords: [],
        dtcSettingOn: null,
        rcrrpCount: 0,
        nrcCode: 0x33,
        nrcName: 'securityAccessDenied',
        nrcDescriptionZh: '安全访问被拒绝',
        nrcDescriptionEn: 'Security access denied',
        frameCount: 1,
      },
      {
        epochMs: 110,
        requestHex: '31 01 FF 00',
        responseHex: '7F 31 7F',
        status: 'negative',
        serviceId: 0x31,
        responseSid: 0x7f,
        did: null,
        didHex: null,
        didDataHex: null,
        didDecodedU32: null,
        sessionId: null,
        p2Ms: null,
        p2StarMs: null,
        routineIdHex: null,
        routineSubfunction: null,
        routineStatusHex: null,
        securitySeedHex: null,
        securityUnlockedLevel: null,
        dtcSubfunction: null,
        dtcStatusAvailabilityMask: null,
        dtcCount: null,
        dtcRecords: [],
        dtcSettingOn: null,
        rcrrpCount: 0,
        nrcCode: 0x7f,
        nrcName: 'serviceNotSupportedInActiveSession',
        nrcDescriptionZh: '当前会话不支持该服务',
        nrcDescriptionEn: 'Service not supported in active session',
        frameCount: 1,
      },
      {
        epochMs: 100,
        requestHex: '27 01',
        responseHex: '7F 27 37',
        status: 'negative',
        serviceId: 0x27,
        responseSid: 0x7f,
        did: null,
        didHex: null,
        didDataHex: null,
        didDecodedU32: null,
        sessionId: null,
        p2Ms: null,
        p2StarMs: null,
        routineIdHex: null,
        routineSubfunction: null,
        routineStatusHex: null,
        securitySeedHex: null,
        securityUnlockedLevel: null,
        dtcSubfunction: null,
        dtcStatusAvailabilityMask: null,
        dtcCount: null,
        dtcRecords: [],
        dtcSettingOn: null,
        rcrrpCount: 0,
        nrcCode: 0x37,
        nrcName: 'requiredTimeDelayNotExpired',
        nrcDescriptionZh: '冷却时间未到',
        nrcDescriptionEn: 'Required time delay not expired',
        frameCount: 1,
      },
    ];
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection(),
      testbenchUdsHistory: udsHistory,
      testbenchSnapshot: makeFullTestbenchSnapshot({
        activeSession: 0x03,
        s3RemainingMs: 800,
        activeSecurityLevel: 0,
        securityAttemptCount: 3,
        securityDelayRemainingMs: 4200,
      }),
    });

    const tb = render(React.createElement(TestbenchView, { controller: c }));

    // #4 S3 remaining <= 1000ms warning pill & #3 cooldown pill
    expect(tb.getByTestId('tb-status-s3').className).toContain('is-warn');
    expect(tb.getByTestId('tb-status-security').textContent).toContain('4200');
    expect(tb.getByTestId('tb-status-security').textContent).toContain('3/3');

    // #3 Session tab: step buttons work and no fake keygen button exists
    fireEvent.click(tb.getByTestId('tb-uds-step-5000'));
    expect(c.stepVirtualEcu).toHaveBeenCalledWith(5000);
    expect(tb.getByTestId('tb-uds-panel-session').textContent).not.toMatch(
      /自动算\s*Key|Auto.?Key/i,
    );

    // #2 DID Write stays ENABLED even while locked -> allows negative testing NRC 0x33
    fireEvent.click(tb.getByTestId('tb-uds-tab-did'));
    fireEvent.change(tb.getByTestId('tb-did-write-input'), { target: { value: '01 02 03 04' } });
    expect(tb.getByTestId('tb-did-precond-hint')).toBeTruthy();
    const writeBtn = tb.getByTestId('tb-did-write-send');
    expect(writeBtn.disabled).toBe(false);
    fireEvent.click(writeBtn);
    expect(c.sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '2E F1 90 01 02 03 04',
      label: 'Write VIN',
    });

    // #2 Routine Control stays ENABLED even while locked
    fireEvent.click(tb.getByTestId('tb-uds-tab-routine'));
    const runBtn = tb.getByTestId('tb-routine-run-btn');
    expect(runBtn.disabled).toBe(false);
    fireEvent.click(runBtn);
    expect(c.sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '31 01 FF 00',
      label: 'Routine SelfTest',
    });

    // #2 NRC 1-click helpers in UDS monitor
    fireEvent.click(tb.getByTestId('tb-tab-uds'));
    fireEvent.click(tb.getByTestId('tb-nrc-action-ext-session'));
    expect(c.sendVirtualEcuUds).toHaveBeenCalledWith({
      requestHex: '10 03',
      label: 'Extended Session',
    });
    fireEvent.click(tb.getByTestId('tb-nrc-action-step-5000'));
    expect(c.stepVirtualEcu).toHaveBeenCalledWith(5000);
    fireEvent.click(tb.getByTestId('tb-nrc-action-go-unlock'));
    expect(tb.getByTestId('tb-uds-panel-session')).toBeTruthy();
  });

  test('#5 & #6 & #10: NV restart/reset confirmation, dynamic 64 B buffer overflow block, and zero native <select>', () => {
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection(),
      testbenchSnapshot: makeFullTestbenchSnapshot(),
    });
    const tb = render(React.createElement(TestbenchView, { controller: c }));

    // #5 Restart ECU (Keep NV) vs Reset NV with confirmation
    expect(tb.getByTestId('tb-status-nv')).toBeTruthy();
    fireEvent.click(tb.getByTestId('tb-restart-btn'));
    expect(c.restartVirtualEcu).toHaveBeenCalledWith(true);

    c.restartVirtualEcu.mockClear();
    fireEvent.click(tb.getByTestId('tb-reset-nv-btn'));
    expect(tb.getByTestId('tb-reset-nv-confirm-strip')).toBeTruthy();
    expect(c.restartVirtualEcu).not.toHaveBeenCalled();
    fireEvent.click(tb.getByTestId('tb-reset-nv-confirm'));
    expect(c.restartVirtualEcu).toHaveBeenCalledWith(false);

    // #6 Raw UDS exceeding 64 B buffer is blocked with dynamic counter
    fireEvent.click(tb.getByTestId('tb-uds-tab-raw'));
    const over65Bytes = Array.from({ length: 65 }, () => 'AA').join(' ');
    fireEvent.change(tb.getByTestId('tb-custom-uds-input'), { target: { value: over65Bytes } });
    expect(tb.getByTestId('tb-raw-uds-overflow-err').textContent).toContain('65 / 64 B');
    expect(tb.getByTestId('tb-custom-uds-send').disabled).toBe(true);

    // #10 Zero native <select> across all 5 UDS console tabs
    for (const tab of ['session', 'did', 'routine', 'dtc', 'raw']) {
      fireEvent.click(tb.getByTestId(`tb-uds-tab-${tab}`));
      expect(tb.container.querySelectorAll('select')).toHaveLength(0);
    }
  });

  test('#7, #8, #10: DiagnosticsView hex equivalence (zero fake dirty), Dem->NvM jump, NvM ROM hex & REDUNDANT conflict validation', () => {
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeFullDiagnosticProjection({
        includeDem: true,
        includeNvm: true,
        datasetBits: 0,
      }),
      stageChange: vi.fn(),
      discardChanges: vi.fn(),
      applyField: vi.fn(),
    });
    const view = render(React.createElement(DiagnosticsView, { controller: c }));

    // #7 DID 61840 displays as 0xF190; equivalent edits do NOT trigger stageChange
    const didInput = view.container.querySelector('[data-field-id="f-did-vin"]');
    expect(didInput.value).toBe('0xF190');
    fireEvent.change(didInput, { target: { value: '0xf190' } });
    expect(c.stageChange).not.toHaveBeenCalled();
    fireEvent.change(didInput, { target: { value: '61840' } });
    expect(c.stageChange).not.toHaveBeenCalled();

    // Security & Routines tab: 65280 displays as 0xFF00
    fireEvent.click(view.getByTestId('diag-tab-security'));
    const routineInput = view.container.querySelector('[data-field-id="f-routine-id"]');
    expect(routineInput.value).toBe('0xFF00');
    expect(view.container.querySelectorAll('select')).toHaveLength(0);

    // Dem tab: DTC displays as 0xC10087, and clicking NvM Block #2 jumps to NvM tab
    fireEvent.click(view.getByTestId('diag-tab-dem'));
    const dtcInput = view.container.querySelector('[data-field-id="f-dtc-val"]');
    expect(dtcInput.value).toBe('0xC10087');
    expect(view.container.querySelectorAll('select')).toHaveLength(0);

    fireEvent.click(view.getByTestId('dem-jump-nvm-block'));
    expect(view.getByTestId('diag-panel-nvm')).toBeTruthy();

    // #8 NvM validation: ROM hex length mismatch (2 bytes vs 4 bytes) & REDUNDANT conflict with datasetBits = 0
    expect(view.getByTestId('nvm-rom-error-2')).toBeTruthy();
    expect(view.getByTestId('nvm-redundant-conflict-2')).toBeTruthy();
    expect(view.container.querySelectorAll('select')).toHaveLength(0);
  });

  test('#9 & #13: ISO 14229-1 8-bit DTC status decoder, pinned snapshot table, and 0x14 RCRRP (0x78 -> 0x54) positive card', () => {
    // #9 Pure bit decoder verification against ISO 14229-1
    expect(decodeIso14229DtcStatusBits(0x6c).map((b) => b.code)).toEqual([
      'PDTC',
      'CDTC',
      'TFSLC',
      'TNCTOC',
    ]);
    expect(decodeIso14229DtcStatusBits(0x09).map((b) => b.code)).toEqual(['TF', 'CDTC']);
    expect(decodeIso14229DtcStatusBits(0x50).map((b) => b.code)).toEqual(['TNCSLC', 'TNCTOC']);
    expect(decodePrintableAsciiFromHex('41 55 54 52 41')).toBe('AUTRA');

    const udsHistory = [
      {
        epochMs: 240,
        requestHex: '14 FF FF FF',
        responseHex: '54',
        status: 'positive',
        serviceId: 0x14,
        responseSid: 0x54,
        did: null,
        didHex: null,
        didDataHex: null,
        didDecodedU32: null,
        sessionId: null,
        p2Ms: null,
        p2StarMs: null,
        routineIdHex: null,
        routineSubfunction: null,
        routineStatusHex: null,
        securitySeedHex: null,
        securityUnlockedLevel: null,
        dtcSubfunction: null,
        dtcStatusAvailabilityMask: null,
        dtcCount: null,
        dtcRecords: [],
        dtcSettingOn: null,
        rcrrpCount: 2,
        nrcCode: null,
        nrcName: null,
        nrcDescriptionZh: null,
        nrcDescriptionEn: null,
        frameCount: 2,
      },
      {
        epochMs: 200,
        requestHex: '19 02 FF',
        responseHex: '59 02 FF C1 00 87 09 C1 01 00 6C',
        status: 'positive',
        serviceId: 0x19,
        responseSid: 0x59,
        did: null,
        didHex: null,
        didDataHex: null,
        didDecodedU32: null,
        sessionId: null,
        p2Ms: null,
        p2StarMs: null,
        routineIdHex: null,
        routineSubfunction: null,
        routineStatusHex: null,
        securitySeedHex: null,
        securityUnlockedLevel: null,
        dtcSubfunction: 0x02,
        dtcStatusAvailabilityMask: 0xff,
        dtcCount: 2,
        dtcRecords: [
          {
            dtc: 0xc10087,
            dtcHex: '0xC10087',
            statusByte: 0x09,
            eventName: 'EvCanTimeout',
          },
          {
            dtc: 0xc10100,
            dtcHex: '0xC10100',
            statusByte: 0x6c,
            eventName: 'EvSensorRange',
          },
        ],
        dtcSettingOn: null,
        rcrrpCount: 0,
        nrcCode: null,
        nrcName: null,
        nrcDescriptionZh: null,
        nrcDescriptionEn: null,
        frameCount: 2,
      },
    ];

    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection(),
      testbenchUdsHistory: udsHistory,
      testbenchSnapshot: makeFullTestbenchSnapshot(),
    });
    const tb = render(React.createElement(TestbenchView, { controller: c }));
    fireEvent.click(tb.getByTestId('tb-tab-uds'));

    // Pinned DTC snapshot table renders both records and clear-after-read prompt
    const snap = tb.getByTestId('tb-dtc-snapshot');
    expect(snap.textContent).toContain('0xC10087');
    expect(snap.textContent).toContain('EvCanTimeout');
    expect(snap.textContent).toContain('0xC10100');
    expect(within(snap).getByTestId('tb-dtc-snap-cleared')).toBeTruthy();

    // #13 RCRRP positive card renders neutral RCRRP note and is-positive (NOT is-negative)
    const rcrrpNote = tb.getByTestId('tb-uds-rcrrp-note');
    expect(rcrrpNote.textContent).toContain('0x78');
    expect(rcrrpNote.textContent).toContain('2');
    const card = rcrrpNote.closest('.tb-uds-card');
    expect(card.className).toContain('is-positive');
    expect(card.className).not.toContain('is-negative');

    // #11 Accessibility: DTC snapshot collapse button has localized aria-label
    const collapseBtn = within(snap).getByTestId('tb-dtc-snap-toggle');
    expect(collapseBtn.getAttribute('aria-label')).toBeTruthy();
  });

  test('PR #827 review regressions: per-level 0x27 isolation, single-DID 0x2E autofill guard, per-subfn 0x31 hints, modal Reset NV dialog, atomic NvM toggle, and MemIf/Fee/Fls truth alignment', () => {
    // 1) ArchitectureCanvas: MemIf (Device Routing), Fee (Dual-Bank · Fls), and Fls (Virtual NOR) are delivered
    const archC = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeFullDiagnosticProjection({ includeDem: true, includeNvm: true }),
    });
    const arch = render(React.createElement(ArchitectureCanvas, { controller: archC }));
    const memIfCard = arch.container.querySelector('[data-mod="MemIf"]');
    const feeCard = arch.container.querySelector('[data-mod="Fee"]');
    const flsCard = arch.container.querySelector('[data-mod="Fls"]');
    const crcCard = arch.container.querySelector('[data-mod="Crc"]');
    expect(memIfCard.dataset.present).toBe('true');
    expect(memIfCard.dataset.role).toBe('teal');
    expect(memIfCard.className).not.toContain('planned');
    expect(memIfCard.textContent).toContain('Device Routing');
    expect(memIfCard.textContent).not.toContain('M2');
    expect(memIfCard.textContent).not.toContain('M5');
    expect(feeCard.dataset.present).toBe('true');
    expect(feeCard.textContent).toContain('Dual-Bank · Fls');
    expect(feeCard.textContent).not.toContain('host_fee_image.bin');
    expect(flsCard.dataset.present).toBe('true');
    expect(flsCard.dataset.role).toBe('teal');
    expect(flsCard.className).not.toContain('planned');
    expect(flsCard.textContent).toContain('Virtual NOR');
    expect(flsCard.textContent).not.toContain('M5');
    expect(flsCard.textContent).not.toContain('M2');
    expect(crcCard.dataset.present).toBe('true');
    for (const [activate, deactivate] of [
      [fireEvent.mouseEnter, fireEvent.mouseLeave],
      [fireEvent.focus, fireEvent.blur],
    ]) {
      activate(crcCard);
      expect(crcCard.classList.contains('path-origin')).toBe(true);
      expect(arch.container.querySelector('[data-edge="NvM->Crc"]')).toBeTruthy();
      expect(arch.container.querySelector('[data-edge="NvM->MemIf"]')).toBeTruthy();
      expect(arch.container.querySelector('[data-edge="MemIf->Fee"]')).toBeTruthy();
      expect(arch.container.querySelector('[data-edge="Fls->VHOST"]')).toBeTruthy();
      deactivate(crcCard);
      expect(crcCard.classList.contains('path-origin')).toBe(false);
    }
    fireEvent.click(crcCard);
    expect(archC.setDiagFocus).toHaveBeenLastCalledWith({ tab: 'nvm' });
    expect(archC.openDocument).toHaveBeenLastCalledWith({ kind: 'diagnostics' });
    fireEvent.mouseEnter(flsCard);
    expect(arch.container.querySelector('[data-edge="NvM->Crc"]')).toBeTruthy();
    expect(arch.container.querySelector('[data-edge="Fee->Fls"]')).toBeTruthy();
    expect(arch.container.querySelector('[data-edge="Fls->VHOST"]')).toBeTruthy();
    fireEvent.click(flsCard);
    expect(archC.setDiagFocus).toHaveBeenCalledWith({ tab: 'nvm' });
    expect(archC.openDocument).toHaveBeenCalledWith({ kind: 'diagnostics' });
    cleanup();

    // 2) DiagnosticsView: toggling NvMBlockManagementType atomically stages NvMNvBlockNum (1 vs 2)
    const staged = [];
    const diagC = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeFullDiagnosticProjection({ includeDem: true, includeNvm: true }),
      stageChange: vi.fn((ch) => staged.push(ch)),
      discardChanges: vi.fn(),
    });
    const diag = render(React.createElement(DiagnosticsView, { controller: diagC }));
    fireEvent.click(diag.getByTestId('diag-tab-nvm'));
    const mgmtTrigger = diag.container.querySelector('[data-field-id="f-nvm-2-mgmt"]');
    expect(mgmtTrigger).toBeTruthy();
    fireEvent.keyDown(mgmtTrigger, { key: 'ArrowDown' });
    const redundantOpt = Array.from(document.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('REDUNDANT'),
    );
    expect(redundantOpt).toBeTruthy();
    fireEvent.click(redundantOpt);
    const stagedIds = staged.map((ch) => ch.changeId);
    expect(stagedIds).toContain('f-nvm-2-mgmt');
    expect(stagedIds).toContain('f-nvm-2-num');
    expect(staged.find((ch) => ch.changeId === 'f-nvm-2-num')?.value?.value?.lexeme).toBe('2');
    cleanup();

    // 3) TestbenchView: per-level 0x27 isolation (L1 vs L2), single-DID 0x2E autofill guard,
    //    per-subfunction 0x31 access & expected input-bytes hint, modal Reset NV dialog + Escape close
    const baseSnap = makeFullTestbenchSnapshot();
    const multiLevelSnap = {
      ...baseSnap,
      activeSession: 0x03,
      activeSecurityLevel: 0,
      securityAttemptCount: 2,
      securityDelayRemainingMs: 0,
      securityLevelStates: [
        { level: 1, failedAttempts: 2, cooldownRemainingMs: 0, latestSeedHex: 'AA BB CC DD' },
        { level: 2, failedAttempts: 0, cooldownRemainingMs: 0, latestSeedHex: null },
      ],
      catalog: {
        ...baseSnap.catalog,
        diagnostic: {
          ...baseSnap.catalog.diagnostic,
          securityLevels: [
            ...baseSnap.catalog.diagnostic.securityLevels,
            {
              name: 'Level2',
              level: 2,
              seedSize: 4,
              keySize: 4,
              maxAttempts: 2,
              delayMs: 8000,
              bootDelayMs: 0,
              resetAttemptsOnTimeout: true,
            },
          ],
        },
      },
    };
    const multiDidUdsHistory = [
      // Multi-DID 0x22 request (5 bytes, NOT single-DID 3 bytes) -> must NOT enable 0x2E autofill!
      {
        epochMs: 130,
        requestHex: '22 F1 90 F1 86',
        responseHex: '62 F1 90 01 02 03 04 F1 86 03',
        status: 'positive',
        serviceId: 0x22,
        responseSid: 0x62,
        did: 0xf190,
        didHex: '0xF190',
        didDataHex: '01 02 03 04 F1 86 03',
        didDecodedU32: null,
        sessionId: null,
        p2Ms: null,
        p2StarMs: null,
        routineIdHex: null,
        routineSubfunction: null,
        routineStatusHex: null,
        securitySeedHex: null,
        securitySeedLevel: null,
        securityUnlockedLevel: null,
        dtcSubfunction: null,
        dtcStatusAvailabilityMask: null,
        dtcCount: null,
        dtcRecords: [],
        dtcSettingOn: null,
        rcrrpCount: 0,
        nrcCode: null,
        nrcName: null,
        nrcDescriptionZh: null,
        nrcDescriptionEn: null,
        frameCount: 2,
      },
    ];
    const tbC = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection(),
      testbenchSnapshot: multiLevelSnap,
      testbenchUdsHistory: multiDidUdsHistory,
    });
    const tb = render(React.createElement(TestbenchView, { controller: tbC }));

    // L1 shows L1 seed & 2/3 attempts + copy button has aria-label
    expect(tb.getByTestId('tb-sec-seed-value').textContent).toBe('AA BB CC DD');
    expect(tb.getByTestId('tb-sec-status-text').textContent).toContain('2 / 3');
    expect(tb.getByTestId('tb-sec-copy-seed').getAttribute('aria-label')).toBeTruthy();

    // Switch security level dropdown to L2 -> must NOT show L1's seed or attempts!
    const secSelect = tb.getByLabelText(/Security Level|安全等级/i);
    fireEvent.keyDown(secSelect, { key: 'ArrowDown' });
    const l2Opt = Array.from(document.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('L2'),
    );
    expect(l2Opt).toBeTruthy();
    fireEvent.click(l2Opt);
    expect(tb.getByTestId('tb-sec-seed-value').textContent).not.toContain('AA BB CC DD');
    expect(tb.getByTestId('tb-sec-status-text').textContent).toContain('0 / 2');

    // Tab 2 (DID): multi-DID 0x22 must NOT show "填入当前读值"
    fireEvent.click(tb.getByTestId('tb-uds-tab-did'));
    expect(tb.queryByTestId('tb-did-fill-last-read')).toBeNull();

    // Tab 3 (Routine): Start (01) requires L1 + 2 B inBytes -> shows precond hint + 2 B hint + warn when empty (still clickable!)
    fireEvent.click(tb.getByTestId('tb-uds-tab-routine'));
    expect(tb.getByTestId('tb-routine-precond-hint')).toBeTruthy();
    expect(tb.getByTestId('tb-routine-in-hint').textContent).toContain('2 B');
    expect(tb.getByTestId('tb-routine-len-warn')).toBeTruthy();
    expect(tb.getByTestId('tb-routine-run-btn').disabled).toBe(false);

    // Switch to Result (03): requires only Extended (0x03) and 0 inBytes -> NO precond hint, NO length warn!
    fireEvent.click(tb.getByTestId('tb-routine-sub-03'));
    expect(tb.queryByTestId('tb-routine-precond-hint')).toBeNull();
    expect(tb.queryByTestId('tb-routine-len-warn')).toBeNull();

    // Modal Reset NV AlertDialog traps focus and closes on Escape
    fireEvent.click(tb.getByTestId('tb-reset-nv-btn'));
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog.className).toContain('workbench-dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
