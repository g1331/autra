// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { previewLanguage, translate } from '../src/i18n';
import {
  initialState,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';
import { workbenchStyles } from './support/workbench-styles.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeAll(async () => {
  await import('../src/features/project/DbcDeltaDialog');
});

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  previewLanguage('system');
  vi.restoreAllMocks();
});

function makeDbcDialogController(overrides = {}) {
  return {
    ...initialState(),
    native: true,
    busy: null,
    notice: null,
    cancelOperation: vi.fn(),
    resolveGuard: vi.fn(),
    resolveCatalogConfirmation: vi.fn(),
    cancelChangePreview: vi.fn(),
    applyChanges: vi.fn(),
    setProjectPreview: vi.fn(),
    setDbcProjectPreview: vi.fn(),
    confirmProjectPreview: vi.fn(),
    setDbcExportPreview: vi.fn(),
    setDbcExportDirectory: vi.fn(),
    confirmExportDbc: vi.fn(),
    setApplicationPreview: vi.fn(),
    initializeApplicationPreviewed: vi.fn(),
    cancelSavePreview: vi.fn(),
    confirmSave: vi.fn(),
    saveIntegration: vi.fn(),
    setPreviewPath: vi.fn(),
    setIntegrationPreviewPath: vi.fn(),
    setGenerationPreview: vi.fn(),
    setGenerationPreviewPath: vi.fn(),
    generateEcu: vi.fn(),
    setHandoffImportOpen: vi.fn(),
    setHandoffImportDestination: vi.fn(),
    chooseDbcDeltaFile: vi.fn(),
    closeDbcDeltaUpdate: vi.fn(),
    confirmDbcDeltaUpdate: vi.fn(),
    previewDbcDeltaUpdate: vi.fn(),
    chooseDbcAddFile: vi.fn(),
    confirmDbcChannelAddition: vi.fn(),
    previewDbcChannelAddition: vi.fn(),
    setDbcDialogMode: vi.fn(),
    setDbcDeltaDiffPath: vi.fn(),
    setDbcDeltaEcuNode: vi.fn(),
    setDbcDeltaPath: vi.fn(),
    setDbcDeltaTargetChannel: vi.fn(),
    setDbcAddPath: vi.fn(),
    setDbcAddChannelName: vi.fn(),
    setDbcAddEcuNode: vi.fn(),
    setDbcAddFdMode: vi.fn(),
    setDbcAddNominalBitrate: vi.fn(),
    setDbcAddDataBitrate: vi.fn(),
    setDbcAddDiffPath: vi.fn(),
    dbcDeltaOpen: true,
    dbcDialogMode: 'add',
    dbcDeltaChannels: [],
    dbcDeltaTargetChannel: '',
    dbcDeltaPath: '',
    dbcDeltaEcuNode: '',
    dbcDeltaPreview: null,
    dbcDeltaPreviewInputs: null,
    dbcAddPath: '',
    dbcAddChannelName: 'CAN0',
    dbcAddEcuNode: '',
    dbcAddFdMode: 'auto',
    dbcAddNominalBitrate: '',
    dbcAddDataBitrate: '',
    dbcAddPreview: null,
    dbcAddPreviewInputs: null,
    dbcAddPreviewRequest: null,
    dbcAddDiffPath: '',
    ...overrides,
  };
}

function makeCommController(frameCount = 16, overrides = {}) {
  const objects = [
    {
      objectId: 'mod-com',
      parentId: null,
      sourceId: 's1',
      path: '/Config/Com',
      shortName: 'Com',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Com',
      writable: true,
      reason: null,
    },
    {
      objectId: 'ctrl-0',
      parentId: null,
      sourceId: 's1',
      path: '/Config/Can/CanConfigSet/CAN0',
      shortName: 'CAN0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      writable: true,
      reason: null,
    },
  ];
  const fields = [];
  for (let i = 0; i < frameCount; i += 1) {
    const gpduId = `gpdu-${i}`;
    const canIfId = `canif-${i}`;
    const comPduId = `compdu-${i}`;
    const sigId = `sig-${i}`;
    objects.push(
      {
        objectId: gpduId,
        parentId: null,
        sourceId: 's1',
        path: `/Config/EcuC/Pdu_${i}`,
        shortName: `Pdu_${i}`,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
        writable: true,
        reason: null,
      },
      {
        objectId: canIfId,
        parentId: null,
        sourceId: 's1',
        path: `/Config/CanIf/Frame_${i}`,
        shortName: `Frame_${i}`,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: comPduId,
        parentId: 'mod-com',
        sourceId: 's1',
        path: `/Config/Com/Frame_${i}`,
        shortName: `Frame_${i}`,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
        writable: true,
        reason: null,
      },
      {
        objectId: sigId,
        parentId: 'mod-com',
        sourceId: 's1',
        path: `/Config/Com/Sig_${i}`,
        shortName: `Sig_${i}`,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
        writable: true,
        reason: null,
      },
    );
    fields.push(
      {
        fieldId: `f-id-${i}`,
        objectId: canIfId,
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
        elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
        kind: 'integer',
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
        current: { state: 'explicit', value: { kind: 'integer', lexeme: String(0x100 + i) } },
        reference: null,
        linkedEdit: null,
      },
      {
        fieldId: `f-dlc-${i}`,
        objectId: canIfId,
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduDataLength',
        elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
        kind: 'integer',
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
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
        reference: null,
        linkedEdit: null,
      },
      {
        fieldId: `f-ref-${i}`,
        objectId: canIfId,
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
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
          rawPath: `/Config/EcuC/Pdu_${i}`,
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: gpduId },
        },
        linkedEdit: null,
      },
      {
        fieldId: `f-com-pdu-${i}`,
        objectId: comPduId,
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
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
          rawPath: `/Config/EcuC/Pdu_${i}`,
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: gpduId },
        },
        linkedEdit: null,
      },
      {
        fieldId: `f-com-sig-${i}`,
        objectId: comPduId,
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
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
          rawPath: `/Config/Com/Sig_${i}`,
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: sigId },
        },
        linkedEdit: null,
      },
      {
        fieldId: `f-sb-${i}`,
        objectId: sigId,
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
        elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
        kind: 'integer',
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
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
        reference: null,
        linkedEdit: null,
      },
      {
        fieldId: `f-len-${i}`,
        objectId: sigId,
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
        elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
        kind: 'integer',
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
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
        reference: null,
        linkedEdit: null,
      },
    );
  }
  return withCommands(
    mockController({
      workspace: mockWorkspace({ name: 'MasterDetailEcu' }),
      projection: mockProjection({ objects, fields }),
      ...overrides,
    }),
  );
}

describe('#1041 F6: flattened DBC Import / Update dialog', () => {
  test('omits dead empty placeholder box, uses compact height before preview, folds low-frequency channel settings into Disclosure, and wraps disabled buttons with reason tooltips', async () => {
    const controller = makeDbcDialogController();
    render(React.createElement(PreviewDialogs, { controller }));

    const dialog = await waitFor(() => {
      const el = document.querySelector('[role="dialog"]');
      expect(el).not.toBeNull();
      return el;
    });

    // Compact mode before preview (no forced 740px split height and no giant dashed empty box)
    expect(dialog.classList.contains('is-compact')).toBe(true);
    expect(dialog.classList.contains('preview-split-dialog')).toBe(false);
    expect(dialog.querySelector('.dbc-delta-empty-state')).toBeNull();
    expect(dialog.querySelectorAll('select')).toHaveLength(0);

    // Low-frequency channel parameters are collapsed by default inside Disclosure with auto summary
    const adv = within(dialog).getByTestId('dbc-add-advanced-disclosure');
    expect(adv.getAttribute('data-open')).toBe('false');
    const trigger = adv.querySelector('button.disclosure-trigger');
    expect(trigger?.textContent).toContain('高级通道参数');
    expect(trigger?.textContent).toContain('CAN0');
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');

    // Expanding Disclosure reveals channel short name, protocol, bitrates, and controller IDs
    fireEvent.click(trigger);
    expect(adv.getAttribute('data-open')).toBe('true');
    expect(within(dialog).getByTestId('dbc-add-channel-name-input').value).toBe('CAN0');

    // Disabled buttons (delta mode tab, preview button, confirm button) expose explicit disabled-reason tooltips
    for (const id of ['dbc-mode-delta', 'dbc-add-preview-btn', 'dbc-add-confirm-btn']) {
      const btn = within(dialog).getByTestId(id);
      expect(btn.disabled).toBe(true);
      const wrap = btn.closest('.disabled-tooltip-wrap');
      expect(wrap).not.toBeNull();
      expect(wrap.getAttribute('data-disabled-reason')?.trim().length).toBeGreaterThan(0);
    }
  });

  test('auto-expands Advanced Disclosure when channel name has a validation error', async () => {
    const controller = makeDbcDialogController({ dbcAddChannelName: '999BadName' });
    render(React.createElement(PreviewDialogs, { controller }));

    const dialog = await waitFor(() => {
      const el = document.querySelector('[role="dialog"]');
      expect(el).not.toBeNull();
      return el;
    });

    const adv = within(dialog).getByTestId('dbc-add-advanced-disclosure');
    expect(adv.getAttribute('data-open')).toBe('true');
    expect(within(dialog).getByTestId('dbc-add-channel-name-error').textContent).toBe(
      translate('workflow.dbc.addChannelNameInvalid'),
    );
  });
});

describe('#1041 F11: CommunicationView Master-Detail layout, resize handles, narrow tabs & UI polish', () => {
  test('renders Master-Detail two-column layout with resizable master width and vertical signal/bitgrid split handle', () => {
    const origWidth = window.innerWidth;
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
      const c = makeCommController(18);
      const view = render(React.createElement(CommunicationView, { controller: c }));

      const layout = view.getByTestId('comm-master-detail');
      expect(layout).toBeTruthy();
      expect(view.getByTestId('comm-master-pane')).toBeTruthy();
      expect(view.getByTestId('comm-detail-pane')).toBeTruthy();
      expect(view.getByTestId('signal-bit-grid')).toBeTruthy();
      expect(view.container.querySelectorAll('[data-frame-row]')).toHaveLength(18);
      expect(view.container.querySelectorAll('select')).toHaveLength(0);

      // Master width resize handle supports keyboard adjustment and persists width
      const masterHandle = view.getByTestId('comm-master-resize-handle');
      const beforeWidth = Number(masterHandle.getAttribute('aria-valuenow'));
      fireEvent.keyDown(masterHandle, { key: 'ArrowRight' });
      expect(Number(masterHandle.getAttribute('aria-valuenow'))).toBeGreaterThan(beforeWidth);
      fireEvent.keyDown(masterHandle, { key: 'Enter' });
      expect(Number(masterHandle.getAttribute('aria-valuenow'))).toBe(336);

      // Detail vertical split handle adjusts signals/bitgrid ratio via keyboard
      const splitHandle = view.getByTestId('comm-detail-split-handle');
      const beforeRatio = Number(splitHandle.getAttribute('aria-valuenow'));
      fireEvent.keyDown(splitHandle, { key: 'ArrowDown' });
      expect(Number(splitHandle.getAttribute('aria-valuenow'))).toBeGreaterThan(beforeRatio);
      fireEvent.keyDown(splitHandle, { key: 'Enter' });
      expect(Number(splitHandle.getAttribute('aria-valuenow'))).toBe(beforeRatio);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth });
    }
  });

  test('switches detail pane to 1-click Signals / Bit Grid tabs on narrow (<1200px) viewports while keeping bit grid mounted', () => {
    const origWidth = window.innerWidth;
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1120 });
      const c = makeCommController(6);
      const view = render(React.createElement(CommunicationView, { controller: c }));

      expect(view.getByTestId('comm-detail-tabs')).toBeTruthy();
      expect(view.getByTestId('signal-bit-grid')).toBeTruthy();
      expect(view.getByTestId('comm-signals-pane').classList.contains('is-tab-hidden')).toBe(false);
      expect(view.getByTestId('comm-bitgrid-pane').classList.contains('is-tab-hidden')).toBe(true);

      fireEvent.click(view.getByTestId('comm-detail-tab-bitgrid'));
      expect(view.getByTestId('comm-signals-pane').classList.contains('is-tab-hidden')).toBe(true);
      expect(view.getByTestId('comm-bitgrid-pane').classList.contains('is-tab-hidden')).toBe(false);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth });
    }
  });

  test('wraps disabled action buttons in CommunicationView and SchedulingView with explicit reason tooltips', () => {
    const disabledComm = makeCommController(2, { disabled: true });
    const commView = render(React.createElement(CommunicationView, { controller: disabledComm }));
    for (const id of ['comm-dbc-delta-btn', 'comm-import-ldf-btn', 'comm-add-channel-btn']) {
      const btn = commView.getByTestId(id);
      expect(btn.disabled).toBe(true);
      const wrap = btn.closest('.disabled-tooltip-wrap');
      expect(wrap).not.toBeNull();
      expect(wrap.getAttribute('data-disabled-reason')?.trim().length).toBeGreaterThan(0);
    }
    const exportBtn = within(commView.container.querySelector('.autra-page-header')).getByRole(
      'button',
      { name: translate('editor.comm.exportChannelDbc') },
    );
    expect(exportBtn.disabled).toBe(true);
    expect(
      exportBtn.closest('.disabled-tooltip-wrap')?.getAttribute('data-disabled-reason'),
    ).toBeTruthy();
    commView.unmount();

    // SchedulingView disabled buttons also carry explicit tooltips
    const schedCtrl = mockController({
      disabled: true,
      workspace: mockWorkspace({ name: 'SchedTooltipTest' }),
      projection: mockProjection(),
      assemblyProjection: {
        revision: 'r1',
        readOnlyReason: null,
        compositions: ['/App/Comp'],
        instances: [],
        types: [],
        interfaces: [],
        ports: [],
        connectors: [],
        tasks: [],
        events: [],
        timingSources: [],
        generationDiagnostics: [],
      },
    });
    const schedView = render(React.createElement(SchedulingView, { controller: schedCtrl }));
    const bindBtn = schedView.getByTestId('sched-bind-event-btn');
    expect(bindBtn.disabled).toBe(true);
    expect(
      bindBtn.closest('.disabled-tooltip-wrap')?.getAttribute('data-disabled-reason'),
    ).toBeTruthy();
    fireEvent.click(schedView.getByTestId('sched-tab-assembly'));
    const addInstBtn = schedView.getByTestId('asm-add-instance-btn');
    expect(addInstBtn.disabled).toBe(true);
    expect(
      addInstBtn.closest('.disabled-tooltip-wrap')?.getAttribute('data-disabled-reason'),
    ).toBeTruthy();
  });

  test('eliminates hardcoded Hex colors from CommunicationView.css and DbcDeltaDialog.css', () => {
    for (const rel of [
      'src/features/views/CommunicationView.css',
      'src/features/project/DbcDeltaDialog.css',
      'src/features/views/AssemblyScheduling.css',
    ]) {
      const css = readFileSync(rel, 'utf8');
      expect(css.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    }
    const fullStyles = workbenchStyles();
    expect(fullStyles).not.toContain('#a8adb8');
    expect(fullStyles).not.toContain('#9ba1ad');
  });
});
