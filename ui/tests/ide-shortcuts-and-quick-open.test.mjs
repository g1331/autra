// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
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
  readPersistedToolsHeight,
  readPersistedTreeVisible,
  readPersistedTreeWidth,
  TOOLS_HEIGHT_MIN,
  TOOLS_HEIGHT_STORAGE_KEY,
  TREE_VISIBLE_STORAGE_KEY,
  TREE_WIDTH_MIN,
  TREE_WIDTH_STORAGE_KEY,
  writePersistedToolsHeight,
  writePersistedTreeVisible,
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

function setupMockAppBackend({ integrationCandidate = true, dirtyInitial = true } = {}) {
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

  await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy());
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
}, 15_000);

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
}, 15_000);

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

  // Ctrl+W inside an <input> prevents default (blocks WebView2 close) WITHOUT closing the tab!
  const treeSearch = view.container.querySelector('.project-tree input');
  act(() => treeSearch.focus());
  const wInInput = new KeyboardEvent('keydown', {
    key: 'w',
    code: 'KeyW',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  treeSearch.dispatchEvent(wInInput);
  expect(wInInput.defaultPrevented).toBe(true);
  expect(tabList()).toHaveLength(3);

  // Blur input -> Ctrl+W (even with non-Latin key 'ц') closes active configuration tab
  act(() => treeSearch.blur());
  fireEvent.keyDown(document.body, { key: 'ц', code: 'KeyW', ctrlKey: true });
  await waitFor(() => expect(tabList()).toHaveLength(2));

  // Ctrl+, opens Settings modal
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
}, 10_000);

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
}, 10_000);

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
  writePersistedTreeVisible(false);
  expect(readPersistedTreeWidth(1440)).toBe(312);
  expect(readPersistedToolsHeight(900)).toBe(275);
  expect(readPersistedTreeVisible()).toBe(false);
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

  // Controller setTreeVisible writes to localStorage
  localStorage.clear();
  native.invoke.mockResolvedValue(mockCapabilities({ language: 'en' }));
  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  expect(result.current.treeVisible).toBe(true);
  act(() => result.current.setTreeVisible(false));
  expect(result.current.treeVisible).toBe(false);
  expect(localStorage.getItem(TREE_VISIBLE_STORAGE_KEY)).toBe('false');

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
  expect(collapseAllBtn.disabled).toBe(false);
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
  expect(collapseAllBtn.disabled).toBe(true);

  // Expanding BSW modules shows BswM / CanIf / Com / EcuC collapsed at 1 line each (not exploded!)
  fireEvent.click(bswModulesGroup);
  expect(view.getByRole('treeitem', { name: 'BswM' }).getAttribute('aria-expanded')).toBe('false');
  expect(view.getByRole('treeitem', { name: 'CanIf' }).getAttribute('aria-expanded')).toBe('false');
  expect(view.getByRole('treeitem', { name: 'EcuC' }).getAttribute('aria-expanded')).toBe('false');
  expect(view.queryByRole('treeitem', { name: 'StartupRule' })).toBeNull();
  expect(collapseAllBtn.disabled).toBe(false);
});
