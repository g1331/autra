// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage } from '../src/i18n';
import { buildQuickOpenItems, filterQuickOpenItems } from '../src/app/quickOpen';
import { CommandPalette } from '../src/app/CommandPalette';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import {
  buildDemEventRequest,
  buildDidRequest,
  buildNvmBlockRequest,
  buildRoutineRequest,
  buildSecurityRequest,
  isReservedDid,
} from '../src/features/views/DiagnosticsAuthoringHelpers';
import { buildDiagnosticsModel } from '../src/features/views/model';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { chooseSelectOption } from './support/select.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  previewLanguage('system');
  vi.restoreAllMocks();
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
          state: 'explicit',
          rawPath: targetPath,
          dest: 'ECUC-CONTAINER-VALUE',
          target: targetObjectId ? { kind: 'existing', objectId: targetObjectId } : null,
        }
      : null,
    linkedEdit: null,
  };
}

function makeAuthoringProjection({
  includeDem = true,
  includeNvm = true,
  datasetBits = 1,
  emptyDids = false,
} = {}) {
  const objects = [
    makeObj('mod-dcm', null, '/Configuration/Dcm', 'Dcm', '/AUTOSAR/EcucDefs/Dcm', true),
    makeObj(
      'o-buf',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsl/RxBuf',
      'RxBuf',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer',
    ),
    makeObj(
      'o-sess-def',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DCM_DEFAULT_SESSION',
      'DCM_DEFAULT_SESSION',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow',
    ),
    makeObj(
      'o-sess-ext',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DCM_EXTENDED_DIAGNOSTIC_SESSION',
      'DCM_EXTENDED_DIAGNOSTIC_SESSION',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow',
    ),
    makeObj(
      'o-sec-l1',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/Security/Level1',
      'Level1',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow',
    ),
    makeObj(
      'o-data-vin',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DataVin',
      'DataVin',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
    ),
    makeObj(
      'o-routine',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/RoutineSelfTest',
      'RoutineSelfTest',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine',
    ),
    makeObj(
      'o-routine-start',
      'o-routine',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/RoutineSelfTest/StartRoutine',
      'StartRoutine',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspRoutine/DcmDspStartRoutine',
    ),
  ];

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
      0x0200,
    ),
  ];

  const references = [];

  if (!emptyDids) {
    objects.push(
      makeObj(
        'o-did-vin',
        'mod-dcm',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin',
        'DidVin',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
      ),
      makeObj(
        'o-did-vin-sig',
        'o-did-vin',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin/Value',
        'Value',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
      ),
    );
    fields.push(
      makeField(
        'f-did-vin',
        'o-did-vin',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidIdentifier',
        'integer',
        0xf190,
      ),
      makeRef(
        'r-did-data',
        'o-did-vin-sig',
        '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal/DcmDspDidDataRef',
        '/Configuration/Dcm/DcmConfigSet/DcmDsp/DataVin',
        'o-data-vin',
      ),
    );
    references.push({
      fieldId: 'r-did-data',
      objectId: 'o-did-vin-sig',
      targetId: 'o-data-vin',
      rawPath: '/Configuration/Dcm/DcmConfigSet/DcmDsp/DataVin',
      dest: 'ECUC-CONTAINER-VALUE',
    });
  }

  if (includeDem) {
    objects.push(
      makeObj('mod-dem', null, '/Configuration/Dem', 'Dem', '/AUTOSAR/EcucDefs/Dem', true),
      makeObj(
        'o-dem-cfg',
        'mod-dem',
        '/Configuration/Dem/DemConfigSet',
        'DemConfigSet',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet',
      ),
      makeObj(
        'o-dem-cycle-0',
        'mod-dem',
        '/Configuration/Dem/DemGeneral/PowerCycle',
        'PowerCycle',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemOperationCycle',
      ),
      makeObj(
        'o-dtc-1',
        'o-dem-cfg',
        '/Configuration/Dem/DemConfigSet/EvBusOffDtc',
        'EvBusOffDtc',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
      ),
      makeObj(
        'o-ev-1',
        'o-dem-cfg',
        '/Configuration/Dem/DemConfigSet/EvBusOff',
        'EvBusOff',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
      ),
      makeObj(
        'o-dem-nv',
        'mod-dem',
        '/Configuration/Dem/DemGeneral/PrimaryStorage',
        'PrimaryStorage',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemNvRamBlockId',
      ),
    );
    fields.push(
      makeField(
        'f-dem-cycle-0',
        'o-dem-cycle-0',
        '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemOperationCycle/DemOperationCycleId',
        'integer',
        0,
      ),
      makeField(
        'f-dtc-1',
        'o-dtc-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC/DemDtcValue',
        'integer',
        0xc10087,
      ),
      makeField(
        'f-ev-1-id',
        'o-ev-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemEventId',
        'integer',
        1,
      ),
      makeRef(
        'r-ev-1-dtc',
        'o-ev-1',
        '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDTCRef',
        '/Configuration/Dem/DemConfigSet/EvBusOffDtc',
        'o-dtc-1',
      ),
    );
    references.push({
      fieldId: 'r-ev-1-dtc',
      objectId: 'o-ev-1',
      targetId: 'o-dtc-1',
      rawPath: '/Configuration/Dem/DemConfigSet/EvBusOffDtc',
      dest: 'ECUC-CONTAINER-VALUE',
    });
    if (includeNvm) {
      references.push({
        fieldId: 'r-dem-nvm',
        objectId: 'o-dem-nv',
        targetId: 'o-nvm-1',
        rawPath: '/Configuration/NvM/DemPrimaryBlock',
        dest: 'ECUC-CONTAINER-VALUE',
      });
    }
  }

  if (includeNvm) {
    objects.push(
      makeObj('mod-nvm', null, '/Configuration/NvM', 'NvM', '/AUTOSAR/EcucDefs/NvM', true),
      makeObj(
        'o-nvm-common',
        'mod-nvm',
        '/Configuration/NvM/Common',
        'Common',
        '/AUTOSAR/EcucDefs/NvM/NvMCommon',
      ),
      makeObj(
        'o-nvm-1',
        'mod-nvm',
        '/Configuration/NvM/DemPrimaryBlock',
        'DemPrimaryBlock',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
      ),
      makeObj(
        'o-nvm-2',
        'mod-nvm',
        '/Configuration/NvM/AppCalibrationBlock',
        'AppCalibrationBlock',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
      ),
    );
    fields.push(
      makeField(
        'f-nvm-bits',
        'o-nvm-common',
        '/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMDatasetSelectionBits',
        'integer',
        datasetBits,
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
        2,
      ),
      makeField(
        'f-nvm-1-mgmt',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockManagementType',
        'enumeration',
        'NVM_BLOCK_REDUNDANT',
      ),
      makeField(
        'f-nvm-1-crc',
        'o-nvm-1',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockCrcType',
        'enumeration',
        'NVM_CRC16',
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
        16,
      ),
      makeField(
        'f-nvm-2-mgmt',
        'o-nvm-2',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockManagementType',
        'enumeration',
        'NVM_BLOCK_NATIVE',
      ),
      makeField(
        'f-nvm-2-crc',
        'o-nvm-2',
        '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockCrcType',
        'enumeration',
        'NVM_CRC32',
      ),
    );
  }

  return mockProjection({
    sources: [{ sourceId: 's1', path: '/tmp/diag/ecuc.arxml', readonly: false, sha256: '1' }],
    objects,
    fields,
    references,
    referenceCandidates: [],
  });
}

describe('Issue #920 — DiagnosticsView Guided Create, Diff Preview & Safe Delete', () => {
  test('DID create flow: defaults prefill, hex/dec input, ARXML diff preview, atomic submit & continue-adding increment', async () => {
    const loadDiagnosticDefaults = vi
      .fn()
      .mockResolvedValueOnce({
        did: 0xf191,
        securityLevel: 2,
        eventId: 2,
        blockId: 4,
        bufferBytes: 64,
        datasetSelectionBits: 1,
      })
      .mockResolvedValueOnce({
        did: 0xf192,
        securityLevel: 2,
        eventId: 2,
        blockId: 4,
        bufferBytes: 64,
        datasetSelectionBits: 1,
      });
    const previewDiagnosticChange = vi.fn().mockResolvedValue({
      revision: 'rev-did-1',
      path: '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidEngineTemp',
      removed: [],
      references: [],
      files: [
        {
          path: '/tmp/diag/ecuc.arxml',
          changed: true,
          before: '<SUB-CONTAINERS>\n</SUB-CONTAINERS>',
          after:
            '<SUB-CONTAINERS>\n<ECUC-CONTAINER-VALUE><SHORT-NAME>DidEngineTemp</SHORT-NAME></ECUC-CONTAINER-VALUE>\n</SUB-CONTAINERS>',
        },
      ],
    });
    const applyDiagnosticChange = vi.fn().mockResolvedValue({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path: '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidEngineTemp',
        historyDepth: 1,
      },
      projection: null,
    });

    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection(),
      loadDiagnosticDefaults,
      previewDiagnosticChange,
      applyDiagnosticChange,
    });

    const view = render(React.createElement(DiagnosticsView, { controller: c }));
    fireEvent.click(view.getByTestId('diag-add-did-btn'));

    const dialog = await waitFor(() => {
      const el = document.querySelector('[role="dialog"]');
      expect(el).not.toBeNull();
      return el;
    });
    // Zero native <select> inside authoring dialog
    expect(dialog.querySelectorAll('select')).toHaveLength(0);

    await waitFor(() => {
      expect(within(dialog).getByTestId('diag-create-did-id').value).toBe('0xF191');
    });

    fireEvent.change(within(dialog).getByTestId('diag-create-did-name'), {
      target: { value: 'DidEngineTemp' },
    });
    fireEvent.change(within(dialog).getByTestId('diag-create-did-length'), {
      target: { value: '8' },
    });
    // Switch to Read/Write (0x22 / 0x2E) and pick L1 security via Radix SelectField
    fireEvent.click(within(dialog).getByTestId('diag-create-did-rw'));
    const secSelect = dialog.querySelector('[data-select-name="didWriteSecurity"]');
    expect(secSelect).not.toBeNull();
    chooseSelectOption(secSelect, '/Configuration/Dcm/DcmConfigSet/DcmDsp/Security/Level1');

    // Preview ARXML diff on demand
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('diag-create-preview-btn'));
    });
    expect(previewDiagnosticChange).toHaveBeenCalledTimes(1);
    expect(previewDiagnosticChange.mock.calls[0][0]).toEqual({
      did: {
        name: 'DidEngineTemp',
        id: '0xF191',
        length: 8,
        writable: true,
        readSessions: null,
        writeSessions: [
          '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DCM_EXTENDED_DIAGNOSTIC_SESSION',
        ],
        writeSecurity: '/Configuration/Dcm/DcmConfigSet/DcmDsp/Security/Level1',
        dataRef: null,
        byteOffset: null,
        usePort: null,
        readCallback: null,
        writeCallback: null,
        nvmBlock: null,
      },
    });
    expect(within(dialog).getByTestId('diag-create-diff-preview')).toBeTruthy();
    expect(within(dialog).getByTestId('git-diff-viewer')).toBeTruthy();

    // Check "Create and add another" and confirm create -> forwards preview revision & auto-increments ID to 0xF192
    fireEvent.click(within(dialog).getByTestId('diag-create-continue-checkbox'));
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('diag-create-submit-btn'));
    });
    expect(applyDiagnosticChange).toHaveBeenCalledWith(previewDiagnosticChange.mock.calls[0][0], {
      revision: 'rev-did-1',
      label: 'DidEngineTemp',
    });
    await waitFor(() => {
      expect(within(dialog).getByTestId('diag-create-did-id').value).toBe('0xF192');
      expect(within(dialog).getByTestId('diag-create-did-name').value).toBe('');
    });
  });

  test('Routine (0x31) & Security (0x27) create flows send exact backend contracts', async () => {
    const applyDiagnosticChange = vi.fn().mockResolvedValue({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path: '/Configuration/Dcm/DcmConfigSet/DcmDsp/RoutineCalib',
        historyDepth: 1,
      },
      projection: null,
    });
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection(),
      loadDiagnosticDefaults: vi.fn().mockResolvedValue({
        did: 0xf191,
        securityLevel: 2,
        eventId: 2,
        blockId: 4,
        bufferBytes: 64,
        datasetSelectionBits: 1,
      }),
      applyDiagnosticChange,
    });

    const view = render(React.createElement(DiagnosticsView, { controller: c }));
    fireEvent.click(view.getByTestId('diag-tab-security'));

    // 1. Create Security Level L2
    fireEvent.click(view.getByTestId('diag-add-security-btn'));
    let dialog = await waitFor(() => document.querySelector('[role="dialog"]'));
    await waitFor(() => {
      expect(within(dialog).getByTestId('diag-create-sec-level').value).toBe('2');
    });
    fireEvent.change(within(dialog).getByTestId('diag-create-sec-name'), {
      target: { value: 'Level2' },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('diag-create-submit-btn'));
    });
    expect(applyDiagnosticChange).toHaveBeenLastCalledWith(
      {
        security: {
          name: 'Level2',
          level: 2,
          seedBytes: 4,
          keyBytes: 4,
          attempts: 3,
          cooldownSeconds: 10,
          bootDelaySeconds: null,
          usePort: null,
          getSeed: null,
          compareKey: null,
        },
      },
      { revision: null, label: 'Level2' },
    );
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

    // 2. Create Routine 0x0201 with Stop + Result enabled
    fireEvent.click(view.getByTestId('diag-add-routine-btn'));
    dialog = await waitFor(() => document.querySelector('[role="dialog"]'));
    expect(within(dialog).getByTestId('diag-create-routine-id').value).toBe('0x0201');
    fireEvent.change(within(dialog).getByTestId('diag-create-routine-name'), {
      target: { value: 'RoutineCalib' },
    });
    fireEvent.click(within(dialog).getByTestId('diag-create-routine-stop'));
    fireEvent.click(within(dialog).getByTestId('diag-create-routine-result'));
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('diag-create-submit-btn'));
    });
    expect(applyDiagnosticChange).toHaveBeenLastCalledWith(
      {
        routine: {
          name: 'RoutineCalib',
          id: '0x0201',
          start: { inputBytes: null, outputBytes: null, callback: null },
          stop: { inputBytes: null, outputBytes: null, callback: null },
          result: { inputBytes: null, outputBytes: null, callback: null },
          sessions: [
            '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DCM_EXTENDED_DIAGNOSTIC_SESSION',
          ],
          security: null,
          usePort: null,
        },
      },
      { revision: null, label: 'RoutineCalib' },
    );
  });

  test('Dem DTC & NvM Block create flows handle MonitorInternal, storage strategy, and datasetBits constraint', async () => {
    const applyDiagnosticChange = vi.fn().mockResolvedValue({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path: '/Configuration/Dem/DemConfigSet/EvVoltageHigh',
        historyDepth: 1,
      },
      projection: null,
    });
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection({ datasetBits: 1 }),
      loadDiagnosticDefaults: vi.fn().mockResolvedValue({
        did: 0xf191,
        securityLevel: 2,
        eventId: 2,
        blockId: 4,
        bufferBytes: 64,
        datasetSelectionBits: 1,
      }),
      applyDiagnosticChange,
    });

    const view = render(React.createElement(DiagnosticsView, { controller: c }));

    // 1. Dem DTC create
    fireEvent.click(view.getByTestId('diag-tab-dem'));
    fireEvent.click(view.getByTestId('diag-add-dem-btn'));
    let dialog = await waitFor(() => document.querySelector('[role="dialog"]'));
    fireEvent.change(within(dialog).getByTestId('diag-create-dem-name'), {
      target: { value: 'EvVoltageHigh' },
    });
    fireEvent.change(within(dialog).getByTestId('diag-create-dem-dtc'), {
      target: { value: '0xC20010' },
    });
    chooseSelectOption(
      dialog.querySelector('[data-select-name="demStorageStrategy"]'),
      'immediate',
    );
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('diag-create-submit-btn'));
    });
    expect(applyDiagnosticChange).toHaveBeenLastCalledWith(
      {
        event: {
          name: 'EvVoltageHigh',
          dtc: '0xC20010',
          immediate: true,
          confirmation: 1,
          monitorInternal: false,
          failed: 3,
          passed: -3,
          increment: 1,
          decrement: 1,
          cycle: null,
          enableGroup: null,
          nvmBlock: null,
        },
      },
      { revision: null, label: 'EvVoltageHigh' },
    );
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

    // 2. NvM Block create
    fireEvent.click(view.getByTestId('diag-tab-nvm'));
    fireEvent.click(view.getByTestId('diag-add-nvm-btn'));
    dialog = await waitFor(() => document.querySelector('[role="dialog"]'));
    await waitFor(() => {
      expect(within(dialog).getByTestId('diag-create-nvm-id').value).toBe('4');
    });
    fireEvent.change(within(dialog).getByTestId('diag-create-nvm-name'), {
      target: { value: 'OdometerBlock' },
    });
    fireEvent.change(within(dialog).getByTestId('diag-create-nvm-length'), {
      target: { value: '4' },
    });
    chooseSelectOption(
      dialog.querySelector('[data-select-name="nvmManagement"]'),
      'NVM_BLOCK_REDUNDANT',
    );
    chooseSelectOption(dialog.querySelector('[data-select-name="nvmCrc"]'), 'NVM_CRC32');
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('diag-create-submit-btn'));
    });
    expect(applyDiagnosticChange).toHaveBeenLastCalledWith(
      {
        block: {
          name: 'OdometerBlock',
          blockId: 4,
          length: 4,
          redundant: true,
          crc: 'NVM_CRC32',
          romHex: null,
          permanentRam: null,
          resistant: null,
        },
      },
      { revision: null, label: 'OdometerBlock' },
    );
  });

  test('Safe delete blocks when external references exist and confirms atomically when unreferenced', async () => {
    const previewDiagnosticChange = vi
      .fn()
      .mockResolvedValueOnce({
        revision: 'rev-del-blocked',
        path: '/Configuration/NvM/DemPrimaryBlock',
        removed: ['/Configuration/NvM/DemPrimaryBlock'],
        references: [
          '/Configuration/Dem/DemGeneral/PrimaryStorage → /Configuration/NvM/DemPrimaryBlock',
        ],
        files: [],
      })
      .mockResolvedValueOnce({
        revision: 'rev-del-ok',
        path: '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin',
        removed: [
          '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin',
          '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVinInfo',
          '/Configuration/Dcm/DcmConfigSet/DcmDsp/DataVin',
        ],
        references: [],
        files: [
          {
            path: '/tmp/diag/ecuc.arxml',
            changed: true,
            before: '<DID>DidVin</DID>\n',
            after: '',
          },
        ],
      });
    const applyDiagnosticChange = vi.fn().mockResolvedValue({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path: '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin',
        historyDepth: 1,
      },
      projection: null,
    });

    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection(),
      previewDiagnosticChange,
      applyDiagnosticChange,
    });

    const view = render(React.createElement(DiagnosticsView, { controller: c }));

    // Case A: Delete DemPrimaryBlock -> blocked by external reference
    fireEvent.click(view.getByTestId('diag-tab-nvm'));
    fireEvent.click(view.getByTestId('diag-delete-nvm-o-nvm-1'));
    let dialog = await waitFor(() => document.querySelector('[role="alertdialog"]'));
    await waitFor(() => {
      expect(within(dialog).getByTestId('diag-delete-blocked')).toBeTruthy();
    });
    expect(within(dialog).getByTestId('diag-delete-blocked').textContent).toContain(
      '/Configuration/Dem/DemGeneral/PrimaryStorage',
    );
    expect(within(dialog).queryByTestId('diag-delete-confirm-btn')).toBeNull();
    fireEvent.click(within(dialog).getByTestId('diag-delete-cancel-btn'));
    await waitFor(() => expect(document.querySelector('[role="alertdialog"]')).toBeNull());

    // Case B: Delete DidVin -> unreferenced, shows 3 exclusive containers + ARXML diff toggle + confirms with revision
    fireEvent.click(view.getByTestId('diag-tab-did'));
    fireEvent.click(view.getByTestId('diag-delete-did-o-did-vin'));
    dialog = await waitFor(() => document.querySelector('[role="alertdialog"]'));
    await waitFor(() => {
      expect(within(dialog).getByTestId('diag-delete-ready')).toBeTruthy();
    });
    expect(within(dialog).getByTestId('diag-delete-ready').textContent).toContain(
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DataVin',
    );
    // Toggle ARXML diff preview inside delete dialog
    fireEvent.click(within(dialog).getByTestId('diag-delete-diff-btn'));
    dialog = await waitFor(() => document.querySelector('[role="dialog"]'));
    expect(within(dialog).getByTestId('diag-delete-diff-preview')).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('diag-delete-confirm-btn'));
    });
    expect(applyDiagnosticChange).toHaveBeenCalledWith(
      { delete: '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin' },
      { revision: 'rev-del-ok', label: 'DidVin' },
    );
  });

  test('Empty DID & unconfigured NvM show direct guided create CTAs', () => {
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection({
        emptyDids: true,
        includeNvm: false,
        includeDem: false,
      }),
    });
    const view = render(React.createElement(DiagnosticsView, { controller: c }));
    expect(view.getByTestId('diag-empty-add-did-btn')).toBeTruthy();
    fireEvent.click(view.getByTestId('diag-tab-nvm'));
    expect(view.getByTestId('diag-nvm-unconfigured')).toBeTruthy();
    expect(view.getByTestId('diag-empty-add-nvm-btn')).toBeTruthy();
  });

  test('ArchitectureCanvas renders 3 quick action chips and navigates to Communication, Diagnostics, and Testbench', () => {
    const c = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection(),
    });
    const view = render(React.createElement(ArchitectureCanvas, { controller: c }));
    expect(view.getByTestId('arch-quick-strip')).toBeTruthy();

    fireEvent.click(view.getByTestId('arch-quick-comm'));
    expect(c.openDocument).toHaveBeenLastCalledWith({ kind: 'communication' });

    fireEvent.click(view.getByTestId('arch-quick-diag'));
    expect(c.setDiagFocus).toHaveBeenLastCalledWith({ tab: 'did' });
    expect(c.openDocument).toHaveBeenLastCalledWith({ kind: 'diagnostics' });

    fireEvent.click(view.getByTestId('arch-quick-testbench'));
    expect(c.openDocument).toHaveBeenLastCalledWith({ kind: 'testbench' });
  });

  test('Quick Open indexes NvM blocks alongside DID/DTC/Routine/Security and CommandPalette selects diag-nvm', () => {
    const projection = makeAuthoringProjection();
    const items = buildQuickOpenItems(projection, null, [], null);
    const nvmItems = items.filter((item) => item.kind === 'diag-nvm');
    expect(nvmItems).toHaveLength(2);
    expect(nvmItems.map((i) => i.title)).toEqual(['DemPrimaryBlock', 'AppCalibrationBlock']);
    expect(nvmItems[1].badge).toBe('#3');

    const filtered = filterQuickOpenItems(items, 'AppCalibrationBlock');
    expect(filtered.diagnostics.some((i) => i.kind === 'diag-nvm' && i.blockId === 3)).toBe(true);

    const onSelectItem = vi.fn();
    render(
      React.createElement(CommandPalette, {
        mode: 'quick-open',
        onModeChange: vi.fn(),
        commands: [],
        quickOpenItems: items,
        onRun: vi.fn(),
        onSelectItem,
        onClose: vi.fn(),
      }),
    );
    const palette = document.querySelector('[data-testid="command-palette"]');
    const input = within(palette).getByRole('combobox');
    fireEvent.change(input, { target: { value: 'AppCalibrationBlock' } });
    const option = within(palette)
      .getAllByRole('option')
      .find((el) => el.textContent?.includes('AppCalibrationBlock'));
    expect(option).toBeTruthy();
    fireEvent.click(option);
    expect(onSelectItem).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'diag-nvm',
        blockId: 3,
        blockObjectId: 'o-nvm-2',
      }),
    );
  });

  test('Helper validation enforces reserved DIDs, duplicate IDs, buffer limits, MonitorInternal & ROM hex length', () => {
    const diag = buildDiagnosticsModel(makeAuthoringProjection(), null, []);
    expect(isReservedDid(0)).toBe(true);
    expect(isReservedDid(0xf186)).toBe(true);
    expect(isReservedDid(0xf400)).toBe(true);
    expect(isReservedDid(0xf191)).toBe(false);

    // Duplicate DID 0xF190 rejected
    const dupDid = buildDidRequest(
      {
        id: '0xF190',
        name: 'DidDup',
        length: '4',
        writable: false,
        writeSessions: [],
        writeSecurity: '',
        dataRef: '',
        readCallback: '',
        writeCallback: '',
      },
      diag,
      64,
    );
    expect('error' in dupDid && dupDid.error.key).toBe('editor.diag.crud.errDuplicateId');

    // Routine output bytes exceeding bufferBytes - 4 (60 B) rejected
    const badRtn = buildRoutineRequest(
      {
        id: '0x0205',
        name: 'RtnTooBig',
        includeStop: false,
        includeResult: false,
        sessions: [
          '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DCM_EXTENDED_DIAGNOSTIC_SESSION',
        ],
        security: '',
        start: { inputBytes: '0', outputBytes: '61', callback: '' },
        stop: { inputBytes: '0', outputBytes: '0', callback: '' },
        result: { inputBytes: '0', outputBytes: '0', callback: '' },
      },
      diag,
      64,
    );
    expect('error' in badRtn && badRtn.error.key).toBe('editor.diag.crud.errRoutineBytes');

    // Security level > 63 rejected
    const badSec = buildSecurityRequest(
      {
        level: '64',
        name: 'Level64',
        seedBytes: '4',
        keyBytes: '4',
        attempts: '3',
        cooldownSeconds: '10',
        getSeed: '',
        compareKey: '',
      },
      diag,
      64,
    );
    expect('error' in badSec && badSec.error.key).toBe('editor.diag.crud.errSecurityLevel');

    // Dem MonitorInternal clears counter thresholds
    const monEv = buildDemEventRequest(
      {
        name: 'EvMonitor',
        dtc: '0x010203',
        immediate: false,
        confirmation: '1',
        debounceMode: 'monitor',
        failed: '3',
        passed: '-3',
        increment: '1',
        decrement: '1',
        cycle: '',
        enableGroup: '',
        nvmBlock: '',
      },
      diag,
    );
    expect('request' in monEv).toBe(true);
    if ('request' in monEv && 'event' in monEv.request) {
      expect(monEv.request.event.monitorInternal).toBe(true);
      expect(monEv.request.event.failed).toBeNull();
      expect(monEv.request.event.passed).toBeNull();
    }

    // NvM REDUNDANT rejected when datasetSelectionBits === 0 & ROM hex mismatch rejected
    const badNvmRedundant = buildNvmBlockRequest(
      {
        name: 'BlkRed',
        blockId: '5',
        length: '4',
        redundant: true,
        crc: 'NVM_CRC16',
        romHex: '',
      },
      diag,
      0,
    );
    expect('error' in badNvmRedundant && badNvmRedundant.error.key).toBe(
      'editor.diag.nvmRedundantConflict',
    );

    const badNvmRom = buildNvmBlockRequest(
      {
        name: 'BlkRom',
        blockId: '5',
        length: '4',
        redundant: false,
        crc: 'NVM_CRC16',
        romHex: 'AABB',
      },
      diag,
      1,
    );
    expect('error' in badNvmRom && badNvmRom.error.key).toBe('editor.diag.nvmRomLengthErr');
  });

  test('Create and Delete dialogs fetch defaults/preview once even when controller object identity refreshes on every render', async () => {
    const loadDiagnosticDefaults = vi.fn().mockResolvedValue({
      did: 0xf191,
      securityLevel: 2,
      eventId: 2,
      blockId: 4,
      bufferBytes: 64,
      datasetSelectionBits: 1,
    });
    const previewDiagnosticChange = vi.fn().mockResolvedValue({
      revision: 'rev-once',
      path: '/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin',
      removed: ['/Configuration/Dcm/DcmConfigSet/DcmDsp/DidVin'],
      references: [],
      files: [],
    });
    const base = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection(),
      loadDiagnosticDefaults,
      previewDiagnosticChange,
    });

    const view = render(React.createElement(DiagnosticsView, { controller: { ...base } }));
    fireEvent.click(view.getByTestId('diag-add-did-btn'));
    await waitFor(() => expect(loadDiagnosticDefaults).toHaveBeenCalledTimes(1));
    view.rerender(React.createElement(DiagnosticsView, { controller: { ...base } }));
    view.rerender(React.createElement(DiagnosticsView, { controller: { ...base } }));
    expect(loadDiagnosticDefaults).toHaveBeenCalledTimes(1);
    fireEvent.click(
      within(document.querySelector('[role="dialog"]')).getByTestId('diag-create-cancel-btn'),
    );
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

    fireEvent.click(view.getByTestId('diag-delete-did-o-did-vin'));
    await waitFor(() => expect(previewDiagnosticChange).toHaveBeenCalledTimes(1));
    view.rerender(React.createElement(DiagnosticsView, { controller: { ...base } }));
    view.rerender(React.createElement(DiagnosticsView, { controller: { ...base } }));
    expect(previewDiagnosticChange).toHaveBeenCalledTimes(1);
  });

  test('DiagnosticsView ODX-D export button triggers export when configured and disables with reason when unconfigured', () => {
    const exportOdxD = vi.fn().mockResolvedValue(null);
    const configured = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: makeAuthoringProjection(),
      exportOdxD,
    });
    const view = render(React.createElement(DiagnosticsView, { controller: configured }));
    const exportBtn = view.getByTestId('diag-export-odx');
    expect(exportBtn.disabled).toBe(false);
    fireEvent.click(exportBtn);
    expect(exportOdxD).toHaveBeenCalledTimes(1);
    cleanup();

    const empty = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection({ objects: [], fields: [], references: [] }),
      exportOdxD,
    });
    const emptyView = render(React.createElement(DiagnosticsView, { controller: empty }));
    const disabledBtn = emptyView.getByTestId('diag-export-odx');
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.closest('.disabled-tooltip-wrap')?.tabIndex).toBe(0);
    expect(
      document.getElementById(disabledBtn.getAttribute('aria-describedby'))?.textContent,
    ).toContain('ODX-D');
    expect(disabledBtn.hasAttribute('title')).toBe(false);
  });
});

test.each([
  ['false', true, false],
  ['0', true, false],
  ['true', false, true],
  ['1', false, true],
  [undefined, true, true],
  [undefined, false, false],
  ['', true, true],
  ['', false, false],
])('attempt counter %s with attempt limit %s resolves to %s', (enabled, limit, expected) => {
  const projection = makeAuthoringProjection();
  if (enabled !== undefined)
    projection.fields.push(
      makeField('enabled', 'o-sec-l1', 'DcmDspSecurityAttemptCounterEnabled', 'boolean', enabled),
    );
  if (limit)
    projection.fields.push(
      makeField('limit', 'o-sec-l1', 'DcmDspSecurityNumAttDelay', 'integer', 3),
    );
  expect(buildDiagnosticsModel(projection, null, []).securityRows[0].attemptCounterEnabled).toBe(
    expected,
  );
});
