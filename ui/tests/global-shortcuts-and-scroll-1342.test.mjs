// @vitest-environment jsdom
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import App, { focusWorkbenchFilterInput } from '../src/app/App';
import {
  CommFrameListPane,
  getEffectiveScrollBounds,
  isRectVisibleWithinBounds,
} from '../src/features/views/CommFrameListPane';
import { previewLanguage, translate } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';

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

beforeAll(async () => {
  await Promise.all([
    import('../src/app/CommandPalette'),
    import('../src/features/settings/SettingsPage'),
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/views/CommunicationView'),
    import('../src/features/views/SchedulingView'),
    import('../src/features/views/TestbenchView'),
    import('../src/features/project/SourceEntry'),
  ]);
});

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

function makeFixture({ withLin = false } = {}) {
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
    ...(withLin
      ? [
          {
            objectId: 'mod-linif',
            parentId: 'pkg-root',
            sourceId: 'src-ecuc',
            path: '/Configuration/LinIf',
            shortName: 'LinIf',
            kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
            definitionId: '/AUTOSAR/EcucDefs/LinIf',
            writable: true,
            reason: null,
          },
        ]
      : []),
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
      '8',
    ),
    refField(
      'f-canif-pdu',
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
      'f-com-dir',
      'com-pdu',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection',
      'enumeration',
      'RECEIVE',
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
    workspaceEpoch: 'ep-1342',
    inputFingerprint: 'fp-1342',
    definitionFingerprint: 'def-1342',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/tmp/ShortcutsEcu/workbench-project.json',
    dirty: false,
    sources: [
      {
        sourceId: 'src-ecuc',
        path: '/tmp/ShortcutsEcu/config/EcucValues.arxml',
        readonly: false,
        sha256: 'sha-1',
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
      },
      handles: [],
      symbols: [],
      runtimeSources: {},
      validationDependencies: {},
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
      requiredExtensionDefinitions: [],
    },
  };

  const assemblyProjection = {
    revision: 'rev-asm-1',
    readOnlyReason: null,
    compositions: ['/Application/TopComposition'],
    instances: [
      {
        composition: '/Application/TopComposition',
        path: '/Application/TopComposition/SensorSwc',
        file: '/tmp/ShortcutsEcu/config/EcucValues.arxml',
        typePath: '/Application/Swcs/SensorType',
      },
    ],
    types: [
      {
        path: '/Application/Swcs/SensorType',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        ports: [],
        instances: ['/Application/TopComposition/SensorSwc'],
      },
    ],
    interfaces: [],
    ports: [],
    connectors: [],
    tasks: [
      {
        path: '/Configuration/Os/OsTask_10ms',
        extended: false,
        osEvents: [],
        reservedPositions: [0],
        priority: 10,
        isOwner: true,
      },
    ],
    events: [
      {
        instance: '/Application/TopComposition/SensorSwc',
        event: '/Application/Swcs/SensorType/IB/TE_10ms',
        kind: 'TIMING-EVENT',
        runnable: 'Sensor_Step10ms',
        periodSeconds: '0.01',
        sourcePort: null,
        member: null,
        owner: null,
        mapping: '/Configuration/Rte/RteSwComponentInstance/SensorSwc/Map_0',
        state: 'bound',
        task: '/Configuration/Os/OsTask_10ms',
        osEvent: null,
        position: 0,
        timingSource: '/Configuration/Os/OsAlarm_10ms',
        bindingMode: 'mapped',
        compatibleTasks: ['/Configuration/Os/OsTask_10ms'],
        compatibleTaskOptions: [],
        canCreateCompatibleTask: false,
        reason: null,
      },
    ],
    timingSources: ['/Configuration/Os/OsAlarm_10ms'],
    generationDiagnostics: [],
  };

  const linProjection = {
    workspaceRevision: 1,
    channels: [
      {
        channelKey: 'LinCh0',
        shortName: 'LinCh0',
        linIfChannelPath: '/Configuration/LinIf/LinIfGlobalConfig/LinCh0',
        linChannelPath: '/Configuration/Lin/LinGlobalConfig/LinCh0',
        linTrcvChannelPath: null,
        commChannelPath: '/Configuration/ComM/ComMConfigSet/LinCh0',
        linSmChannelPath: null,
        linChannelId: 0,
        commChannelId: 1,
        baudrate: 19200,
        mainFunctionPeriodMs: 10,
        role: 'MASTER',
        wakeupSupport: false,
        editable: true,
        readonlyReason: null,
        issues: [],
        frames: [
          {
            path: '/Configuration/LinIf/LinIfGlobalConfig/LinCh0/Frame_DoorStatus',
            shortName: 'Frame_DoorStatus',
            frameId: 0x12,
            pid: 0x52,
            frameType: 'UNCONDITIONAL',
            isDiagnostic: false,
            direction: 'RX',
            length: 4,
            checksumModel: 'ENHANCED',
            pduRef: '/Configuration/EcuC/PowertrainRxPdu',
            pduResolved: true,
            txPduId: null,
            publisherNode: 'DoorSlave',
            referencingSlots: [],
          },
        ],
        schedules: [],
      },
    ],
  };

  return { projection, inspection, assemblyProjection, linProjection };
}

async function openMockApp({ language = 'en', withLin = false } = {}) {
  previewLanguage(language);
  const { projection, inspection, assemblyProjection, linProjection } = makeFixture({ withLin });
  let opened = false;

  const caps = () =>
    mockCapabilities({
      fingerprint: 'fp-1342',
      hasWorkspace: opened,
      language,
      canUndo: true,
      canRedo: true,
      undoLabel: 'Edit parameter',
      redoLabel: 'Reapply parameter',
      recentProjects: [
        {
          kind: 'manifest',
          name: 'ShortcutsEcu',
          path: '/tmp/ShortcutsEcu/workbench-project.json',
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
          name: 'ShortcutsEcu',
          dirty: false,
          integrationCandidate: true,
          applicationInitialized: true,
          files: [{ path: '/tmp/ShortcutsEcu/config/EcucValues.arxml' }],
          issues: [],
        },
        reqFp,
      );
    }
    if (command === 'project_projection') return reply(projection, reqFp);
    if (command === 'inspect_integration') return reply(inspection, reqFp);
    if (command === 'assembly_projection') return reply(assemblyProjection, reqFp);
    if (command === 'lin_communication_projection') {
      return reply(withLin ? linProjection : null, reqFp);
    }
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
    if (command === 'undo_workspace' || command === 'redo_workspace') {
      return reply(
        {
          workspace: {
            name: 'ShortcutsEcu',
            dirty: false,
            integrationCandidate: true,
            applicationInitialized: true,
            files: [{ path: '/tmp/ShortcutsEcu/config/EcucValues.arxml' }],
            issues: [],
          },
          projection,
        },
        reqFp,
      );
    }
    return reply(null, reqFp);
  });

  const view = render(React.createElement(App));
  const recentBtn = await waitFor(() => {
    const btn = [...view.container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('ShortcutsEcu'),
    );
    expect(btn).toBeTruthy();
    return btn;
  });
  fireEvent.click(recentBtn);
  await waitFor(() => expect(view.container.querySelector('.tool-rail')).toBeTruthy());
  return { view };
}

function dispatchKey(target, init) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe('Issue #1342: Global IDE shortcuts across editable fields & negative boundaries', () => {
  test('Ctrl+, Ctrl+O, Ctrl+N (and Meta equivalents) + Alt+0/1/4/5/9 work inside editable inputs while respecting modal and IME guards', async () => {
    const { view } = await openMockApp();

    // Ensure tree is open and focus its search input (an editable field).
    fireEvent.keyDown(window, { key: 'b', code: 'KeyB', ctrlKey: true });
    const treeInput = await waitFor(() => {
      const el = view.container.querySelector('.project-tree .search-field input');
      expect(el).toBeTruthy();
      expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBeNull();
      return el;
    });
    act(() => treeInput.focus());
    expect(document.activeElement).toBe(treeInput);

    // 1. IME composition guard: isComposing=true and key='Process' MUST NOT trigger shortcuts.
    const composingComma = dispatchKey(treeInput, {
      key: ',',
      code: 'Comma',
      ctrlKey: true,
      isComposing: true,
    });
    expect(composingComma.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    const processAlt4 = dispatchKey(treeInput, {
      key: 'Process',
      code: 'Digit4',
      altKey: true,
    });
    expect(processAlt4.defaultPrevented).toBe(false);
    expect(view.container.querySelector('.tool-content.is-collapsed')).toBeTruthy();

    // 2. Ctrl+, inside focused input opens Settings dialog.
    const commaEv = dispatchKey(treeInput, { key: ',', code: 'Comma', ctrlKey: true });
    expect(commaEv.defaultPrevented).toBe(true);
    const settingsDialog = await waitFor(() => {
      const d = document.querySelector('[role="dialog"]');
      expect(d).toBeTruthy();
      return d;
    });
    expect(settingsDialog.textContent).toContain(translate('shell.settings.appearance'));

    // 3. While modal is open, Ctrl+O / Alt+4 are prevented/blocked from firing background actions.
    const openWhileModal = dispatchKey(settingsDialog, { key: 'o', code: 'KeyO', ctrlKey: true });
    expect(openWhileModal.defaultPrevented).toBe(true);
    const alt4WhileModal = dispatchKey(settingsDialog, { key: '4', code: 'Digit4', altKey: true });
    expect(alt4WhileModal.defaultPrevented).toBe(true);
    expect(view.container.querySelector('.tool-content.is-collapsed')).toBeTruthy();

    // Close Settings dialog and re-focus an editable input.
    fireEvent.keyDown(settingsDialog, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    act(() => treeInput.focus());

    // 4. Meta+, (macOS Cmd+,) inside editable input opens Settings dialog too.
    const metaCommaEv = dispatchKey(treeInput, { key: ',', code: 'Comma', metaKey: true });
    expect(metaCommaEv.defaultPrevented).toBe(true);
    const settingsDialog2 = await waitFor(() => {
      const d = document.querySelector('[role="dialog"]');
      expect(d).toBeTruthy();
      return d;
    });
    fireEvent.keyDown(settingsDialog2, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

    // 5. Alt+4 opens Build tool window, Alt+9 switches to Host verification, Alt+5 opens Testbench, Alt+0 returns to Architecture — all while focused inside an editable input!
    act(() => treeInput.focus());
    const alt4Ev = dispatchKey(treeInput, { key: '4', code: 'Digit4', altKey: true });
    expect(alt4Ev.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(view.container.querySelector('.tool-content.is-collapsed')).toBeNull(),
    );
    expect(
      view.container
        .querySelector('[data-testid="tool-tab-build"], .tool-tabs button[aria-pressed="true"]')
        ?.textContent?.toLowerCase(),
    ).toContain('build');

    act(() => treeInput.focus());
    const alt9Ev = dispatchKey(treeInput, { key: '9', code: 'Digit9', altKey: true });
    expect(alt9Ev.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(
        view.container.querySelector('.tool-tabs button[aria-pressed="true"]')?.textContent,
      ).toContain(translate('editor.tools.tab.host')),
    );

    act(() => treeInput.focus());
    const alt5Ev = dispatchKey(treeInput, { key: '5', code: 'Digit5', altKey: true });
    expect(alt5Ev.defaultPrevented).toBe(true);
    await waitFor(() => {
      const selectedTab = view.container.querySelector(
        '.document-tabs [role="tab"][aria-selected="true"]',
      );
      expect(selectedTab?.textContent).toContain(translate('shell.document.testbench'));
    });

    act(() => treeInput.focus());
    const alt0Ev = dispatchKey(treeInput, { key: '0', code: 'Digit0', altKey: true });
    expect(alt0Ev.defaultPrevented).toBe(true);
    await waitFor(() => {
      const selectedTab = view.container.querySelector(
        '.document-tabs [role="tab"][aria-selected="true"]',
      );
      expect(selectedTab?.textContent).toContain(translate('shell.document.architecture'));
    });

    // 6. Ctrl+O inside editable input opens Import ARXML project-entry mode.
    act(() => treeInput.focus());
    const openEv = dispatchKey(treeInput, { key: 'o', code: 'KeyO', ctrlKey: true });
    expect(openEv.defaultPrevented).toBe(true);
    await waitFor(() => {
      const selectedTab = view.container.querySelector(
        '.document-tabs [role="tab"][aria-selected="true"]',
      );
      expect(selectedTab?.textContent).toContain(translate('shell.document.project-entry'));
    });

    // Return to Architecture, focus input, press Ctrl+N -> opens New Project entry tab.
    fireEvent.keyDown(window, { key: '0', code: 'Digit0', altKey: true });
    await waitFor(() => {
      const selectedTab = view.container.querySelector(
        '.document-tabs [role="tab"][aria-selected="true"]',
      );
      expect(selectedTab?.textContent).toContain(translate('shell.document.architecture'));
    });
    act(() => treeInput.focus());
    const newEv = dispatchKey(treeInput, { key: 'n', code: 'KeyN', ctrlKey: true });
    expect(newEv.defaultPrevented).toBe(true);
    await waitFor(() => {
      const selectedTab = view.container.querySelector(
        '.document-tabs [role="tab"][aria-selected="true"]',
      );
      expect(selectedTab?.textContent).toContain(translate('shell.document.project-entry'));
    });

    // 7. Alt+1 inside editable input toggles Project Tree collapsed state.
    act(() => treeInput.focus());
    const alt1Ev = dispatchKey(treeInput, { key: '1', code: 'Digit1', altKey: true });
    expect(alt1Ev.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBe(
        'true',
      ),
    );
  });

  test('native text-editing shortcuts (Ctrl/Cmd+A/C/V/X/Z/Y/Shift+Z, arrows, Home/End, Backspace, Delete) are NEVER hijacked inside editable controls', async () => {
    const { view } = await openMockApp();

    // Create representative editable hosts matching App.tsx editableFields selector:
    // <input>, <textarea>, contenteditable, ARIA textbox, and .monaco-editor.
    const host = document.createElement('div');
    const textInput = document.createElement('input');
    textInput.type = 'text';
    const textArea = document.createElement('textarea');
    const contentEditable = document.createElement('div');
    contentEditable.setAttribute('contenteditable', 'true');
    contentEditable.tabIndex = 0;
    const ariaTextbox = document.createElement('div');
    ariaTextbox.setAttribute('role', 'textbox');
    ariaTextbox.tabIndex = 0;
    const monacoWrapper = document.createElement('div');
    monacoWrapper.className = 'monaco-editor';
    const monacoInner = document.createElement('div');
    monacoInner.tabIndex = 0;
    monacoWrapper.append(monacoInner);

    host.append(textInput, textArea, contentEditable, ariaTextbox, monacoWrapper);
    view.container.append(host);

    const editableTargets = [textInput, textArea, contentEditable, ariaTextbox, monacoInner];
    const nativeTextCombos = [
      { key: 'a', code: 'KeyA', ctrlKey: true },
      { key: 'c', code: 'KeyC', ctrlKey: true },
      { key: 'v', code: 'KeyV', ctrlKey: true },
      { key: 'x', code: 'KeyX', ctrlKey: true },
      { key: 'z', code: 'KeyZ', ctrlKey: true },
      { key: 'y', code: 'KeyY', ctrlKey: true },
      { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true },
      { key: 'z', code: 'KeyZ', metaKey: true },
      { key: 'Z', code: 'KeyZ', metaKey: true, shiftKey: true },
      { key: 'ArrowLeft', code: 'ArrowLeft' },
      { key: 'ArrowRight', code: 'ArrowRight' },
      { key: 'Home', code: 'Home' },
      { key: 'End', code: 'End' },
      { key: 'Backspace', code: 'Backspace' },
      { key: 'Delete', code: 'Delete' },
    ];

    try {
      for (const target of editableTargets) {
        act(() => target.focus());
        for (const combo of nativeTextCombos) {
          const ev = dispatchKey(target, combo);
          expect(ev.defaultPrevented, `${target.tagName || target.className} ${combo.code}`).toBe(
            false,
          );
        }
      }
      // Global undo/redo backend commands must NEVER have been invoked while typing in editable controls.
      expect(
        native.invoke.mock.calls.some(
          ([cmd]) => cmd === 'undo_workspace' || cmd === 'redo_workspace',
        ),
      ).toBe(false);
    } finally {
      host.remove();
    }
  });
});

describe('Issue #1342: Ctrl+F active-view filter focus & fallback priority', () => {
  test('with collapsed project tree, Ctrl+F focuses active view search inputs in Scheduling, Port Assembly, CAN, and LIN views', async () => {
    const { view } = await openMockApp({ withLin: true });

    // Confirm project tree is collapsed by default on Architecture.
    expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBe('true');

    // 1. Scheduling Tasks view -> Ctrl+F focuses [data-testid="sched-events-search"] (.sched-search-input).
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    const schedSearch = await waitFor(() => view.getByTestId('sched-events-search'));
    fireEvent.change(schedSearch, { target: { value: 'OsTask' } });
    act(() => schedSearch.blur());

    const ctrlFSched = dispatchKey(document.body, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(ctrlFSched.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(schedSearch);

    // 2. Port Assembly sub-tab -> Ctrl+F focuses [data-testid="asm-left-search"] (.sched-search-input).
    fireEvent.click(view.getByTestId('sched-tab-assembly'));
    const asmSearch = await waitFor(() => view.getByTestId('asm-left-search'));
    act(() => asmSearch.blur());
    dispatchKey(document.body, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(document.activeElement).toBe(asmSearch);

    // 3. Communication CAN Matrix -> Ctrl+F focuses .comm-search-input.
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    const commSearch = await waitFor(() => {
      const el = view.container.querySelector('.comm-search-input');
      expect(el).toBeTruthy();
      return el;
    });
    act(() => commSearch.blur());
    dispatchKey(document.body, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(document.activeElement).toBe(commSearch);

    // 4. Communication LIN channel tab -> Ctrl+F focuses [data-testid="lin-frame-search"].
    const linTab = await waitFor(() => view.getByTestId('comm-lin-channel-tab-LinCh0'));
    fireEvent.click(linTab);
    const linSearch = await waitFor(() => view.getByTestId('lin-frame-search'));
    act(() => linSearch.blur());
    dispatchKey(document.body, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(document.activeElement).toBe(linSearch);
  });

  test('focusWorkbenchFilterInput prioritizes visible stage search over tree/problems and falls back cleanly when stage has none', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <aside class="project-tree" aria-hidden="true" inert>
        <label class="search-field"><input id="tree-hidden" value="tree" /></label>
      </aside>
      <div class="document-content">
        <div style="display: none"><input class="sched-search-input" id="stage-hidden" value="hidden" /></div>
        <div><input class="sched-search-input" id="stage-disabled" disabled value="disabled" /></div>
        <div><input class="sched-search-input" id="stage-visible" value="active-query" /></div>
      </div>
      <div class="problem-filters">
        <input id="problem-visible" value="err" />
      </div>
    `;
    document.body.append(root);

    try {
      const stageVisible = root.querySelector('#stage-visible');
      const problemVisible = root.querySelector('#problem-visible');
      const treeHidden = root.querySelector('#tree-hidden');
      const treeAside = root.querySelector('.project-tree');

      // 1. Skips display:none and disabled stage inputs; focuses the visible stage input and selects its text.
      expect(focusWorkbenchFilterInput()).toBe(true);
      expect(document.activeElement).toBe(stageVisible);
      expect(stageVisible.selectionStart).toBe(0);
      expect(stageVisible.selectionEnd).toBe('active-query'.length);

      // 2. Remove visible stage input while tree is still hidden -> falls back to visible .problem-filters input.
      stageVisible.remove();
      expect(focusWorkbenchFilterInput()).toBe(true);
      expect(document.activeElement).toBe(problemVisible);

      // 3. Expand project tree -> falls back to visible .project-tree .search-field input BEFORE .problem-filters.
      treeAside.removeAttribute('aria-hidden');
      treeAside.removeAttribute('inert');
      expect(focusWorkbenchFilterInput()).toBe(true);
      expect(document.activeElement).toBe(treeHidden);

      // 4. Hide both tree and problems -> returns false without focusing hidden inputs.
      treeAside.setAttribute('aria-hidden', 'true');
      root.querySelector('.problem-filters').setAttribute('hidden', '');
      treeHidden.blur();
      expect(focusWorkbenchFilterInput()).toBe(false);
    } finally {
      root.remove();
    }
  });
});

describe('Issue #1342: Bilingual Help -> Keyboard Shortcuts dialog completeness', () => {
  test.each(['en', 'zh-CN'])(
    'Help dialog in %s lists every active global shortcut with non-wrapping <kbd> badges',
    async (lang) => {
      const { view } = await openMockApp({ language: lang });

      // Open Help menu -> Support and dependencies dialog (Radix Menubar opens via keyboard ArrowDown in jsdom).
      const menubarButtons = [...view.container.querySelectorAll('[role="menubar"] button')];
      const helpMenuBtn = menubarButtons[menubarButtons.length - 1];
      act(() => helpMenuBtn.focus());
      fireEvent.keyDown(helpMenuBtn, { key: 'ArrowDown' });
      const menuItem = await waitFor(() => {
        const item = document.querySelector('[role="menu"] [role="menuitem"]');
        expect(item).toBeTruthy();
        return item;
      });
      fireEvent.click(menuItem);

      const dialog = await waitFor(() => {
        const d = document.querySelector('[role="dialog"]');
        expect(d).toBeTruthy();
        return d;
      });

      const list = dialog.querySelector('.help-shortcuts-list');
      expect(list).toBeTruthy();

      const kbdLabels = [...list.querySelectorAll('kbd.help-shortcut-kbd')].map((el) =>
        el.textContent?.trim(),
      );
      expect(kbdLabels).toEqual(
        expect.arrayContaining([
          'Ctrl+P',
          'Ctrl+Shift+P',
          'Ctrl+K',
          'Ctrl+F',
          'Ctrl+S',
          'Ctrl+Shift+S',
          'Ctrl+Z',
          'Ctrl+Shift+Z',
          'Ctrl+Y',
          'Ctrl+N',
          'Ctrl+O',
          'Ctrl+W',
          'Ctrl+Tab',
          'Ctrl+Shift+Tab',
          'Ctrl+B',
          'Alt+1',
          'Ctrl+J',
          'Alt+0',
          'Alt+4',
          'Alt+5',
          'Alt+9',
          'Ctrl+,',
          'Alt+←',
          'Alt+→',
          'Ctrl+=',
          'Ctrl+-',
          'Ctrl+0',
        ]),
      );

      // Verify localized descriptions for all newly added entries.
      const text = list.textContent ?? '';
      expect(text).toContain(translate('shell.help.shortcutFilter'));
      expect(text).toContain(translate('shell.app.commandSearch'));
      expect(text).toContain(translate('action.undo'));
      expect(text).toContain(translate('action.redo'));
      expect(text).toContain(translate('shell.document.architecture'));
      expect(text).toContain(translate('shell.command.tree'));
      expect(text).toContain(translate('shell.command.build'));
      expect(text).toContain(translate('shell.document.testbench'));
      expect(text).toContain(translate('shell.command.host'));
    },
  );
});

describe('Issue #1342: CommFrameListPane sticky-header & top/middle/bottom frame scroll alignment', () => {
  const equivDrafts = {
    displayIdentifierValue: () => '0x100',
    clear: vi.fn(),
    stageIdentifier: vi.fn(),
  };

  function makeCommFrames(count) {
    return Array.from({ length: count }, (_, i) => {
      const pad = String(i).padStart(3, '0');
      return {
        id: `frame-${pad}`,
        name: `CanFrame_${pad}`,
        comment: '',
        canIdRaw: 0x100 + i,
        canIdField: null,
        idType: '11-bit',
        isFd: i % 2 === 0,
        dlc: 8,
        direction: i % 2 === 0 ? 'TX' : 'RX',
        periodText: '20 ms',
        signals: [{ id: `sig-${pad}`, name: `Sig_${pad}` }],
        ecucErrors: 0,
        staged: false,
        modified: false,
        analysis: { overlaps: [], overflows: [] },
      };
    });
  }

  /**
   * Simulates a real browser scroll container with a sticky <thead> header, taller-than-estimate
   * actual row heights (56px vs 48px estimate), and clamped scrollTop physics.
   */
  function attachLayoutGeometry(
    scroller,
    { scrollerTop = 100, clientHeight = 360, stickyHeight = 36, rowHeight = 56 },
  ) {
    const table = scroller.querySelector('table.comm-master-table');
    let thead = table.querySelector('thead');
    if (!thead) {
      thead = document.createElement('thead');
      thead.innerHTML = '<tr><th>Frame</th></tr>';
      thead.style.position = 'sticky';
      thead.style.top = '0px';
      table.prepend(thead);
    }

    const computeScrollHeight = () => {
      const rows = [...scroller.querySelectorAll('tr[data-frame-row]')];
      const spacers = [...scroller.querySelectorAll('tr.virtual-spacer-row td')];
      const spacerTotal = spacers.reduce(
        (sum, td) =>
          sum + (Number.parseFloat(td.style.getPropertyValue('--comm-spacer-height')) || 0),
        0,
      );
      return stickyHeight + spacerTotal + rows.length * rowHeight;
    };

    let internalScrollTop = 0;
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      get: () => clientHeight,
    });
    Object.defineProperty(scroller, 'clientTop', {
      configurable: true,
      get: () => 0,
    });
    Object.defineProperty(scroller, 'scrollHeight', {
      configurable: true,
      get: computeScrollHeight,
    });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => internalScrollTop,
      set: (val) => {
        const maxScroll = Math.max(0, computeScrollHeight() - clientHeight);
        internalScrollTop = Math.max(0, Math.min(maxScroll, Number(val) || 0));
      },
    });

    scroller.getBoundingClientRect = () => ({
      top: scrollerTop,
      bottom: scrollerTop + clientHeight,
      left: 0,
      right: 320,
      width: 320,
      height: clientHeight,
      x: 0,
      y: scrollerTop,
      toJSON: () => {},
    });

    thead.getBoundingClientRect = () => ({
      top: scrollerTop,
      bottom: scrollerTop + stickyHeight,
      left: 0,
      right: 320,
      width: 320,
      height: stickyHeight,
      x: 0,
      y: scrollerTop,
      toJSON: () => {},
    });

    const origTrGetRect = HTMLTableRowElement.prototype.getBoundingClientRect;
    HTMLTableRowElement.prototype.getBoundingClientRect = function () {
      if (this.closest('.comm-frame-table-wrap') === scroller && this.dataset.frameRow) {
        const tbody = table.querySelector('tbody');
        let contentY = stickyHeight;
        for (const tr of tbody.children) {
          if (tr === this) {
            const top = scrollerTop + contentY - internalScrollTop;
            return {
              top,
              bottom: top + rowHeight,
              left: 0,
              right: 320,
              width: 320,
              height: rowHeight,
              x: 0,
              y: top,
              toJSON: () => {},
            };
          }
          if (tr.classList.contains('virtual-spacer-row')) {
            const td = tr.querySelector('td');
            contentY += Number.parseFloat(td?.style.getPropertyValue('--comm-spacer-height')) || 0;
          } else if (tr.dataset.frameRow) {
            contentY += rowHeight;
          }
        }
      }
      return origTrGetRect.call(this);
    };

    return {
      syncRowRects: () => {},
      cleanup: () => {
        HTMLTableRowElement.prototype.getBoundingClientRect = origTrGetRect;
      },
      netVisibleTop: scrollerTop + stickyHeight,
      netVisibleBottom: scrollerTop + clientHeight,
    };
  }

  test('getEffectiveScrollBounds and isRectVisibleWithinBounds strictly reject sticky-header occlusion and bottom-edge clipping', () => {
    const scroller = document.createElement('div');
    const thead = document.createElement('thead');
    thead.style.position = 'sticky';
    scroller.append(thead);
    document.body.append(scroller);

    try {
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 360 });
      Object.defineProperty(scroller, 'clientTop', { configurable: true, value: 0 });
      scroller.getBoundingClientRect = () => ({
        top: 100,
        bottom: 460,
        left: 0,
        right: 300,
        width: 300,
        height: 360,
        x: 0,
        y: 100,
        toJSON: () => {},
      });
      thead.getBoundingClientRect = () => ({
        top: 100,
        bottom: 136,
        left: 0,
        right: 300,
        width: 300,
        height: 36,
        x: 0,
        y: 100,
        toJSON: () => {},
      });

      const bounds = getEffectiveScrollBounds(scroller);
      expect(bounds).toEqual({ top: 136, bottom: 460, height: 324, stickyTopInset: 36 });

      // Occluded by sticky header (top=120 < 136) -> NOT visible!
      expect(isRectVisibleWithinBounds(bounds, { top: 120, bottom: 176, height: 56 })).toBe(false);
      // Clipped at bottom edge (bottom=464 > 460) -> NOT visible!
      expect(isRectVisibleWithinBounds(bounds, { top: 408, bottom: 464, height: 56 })).toBe(false);
      // Fully within net clearance [136, 460] -> visible!
      expect(isRectVisibleWithinBounds(bounds, { top: 136, bottom: 192, height: 56 })).toBe(true);
      expect(isRectVisibleWithinBounds(bounds, { top: 404, bottom: 460, height: 56 })).toBe(true);
    } finally {
      scroller.remove();
    }
  });

  test('virtualized 60-frame list with sticky header keeps top, middle, and bottom target frames strictly inside visible clearance without calling scrollIntoView', () => {
    const frames = makeCommFrames(60);
    const origScrollIntoView = Element.prototype.scrollIntoView;
    // Simulate a buggy WebKitGTK scrollIntoView that would clip/shift the row if invoked!
    const scrollIntoViewSpy = vi.fn(function () {
      const scroller = this.closest('.comm-frame-table-wrap');
      if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollTop - 40);
    });
    Element.prototype.scrollIntoView = scrollIntoViewSpy;

    const renderProps = (activeFrame, scrollTargetRequest) =>
      createElement(
        TooltipProvider,
        null,
        createElement(CommFrameListPane, {
          controller: mockController({ workspace: mockWorkspace() }),
          activeChannelTab: 'CanCh0',
          filteredFrames: frames,
          activeFrame,
          search: '',
          onSearchChange: vi.fn(),
          dirFilter: 'ALL',
          onDirFilterChange: vi.fn(),
          idRadix: 'hex',
          onIdRadixChange: vi.fn(),
          framesCollapsed: false,
          onToggleFramesCollapsed: vi.fn(),
          onChooseFrame: vi.fn(),
          scrollTargetRequest,
          onScrollTargetConsumed: vi.fn(),
          layoutReady: true,
          editBlocked: false,
          handleFieldKeyDown: () => () => {},
          equivDrafts,
        }),
      );

    let geom;
    try {
      const view = render(renderProps(frames[0], null));
      const scroller = view.container.querySelector('.comm-frame-table-wrap');
      geom = attachLayoutGeometry(scroller, {
        scrollerTop: 100,
        clientHeight: 360,
        stickyHeight: 36,
        rowHeight: 56,
      });

      // 1. Jump to BOTTOM frame (frame-059) from top.
      view.rerender(renderProps(frames[59], { frameId: 'frame-059', seq: 1 }));
      geom.syncRowRects();
      const bottomRow = view.container.querySelector('tr[data-frame-row="frame-059"]');
      expect(bottomRow).not.toBeNull();
      const bottomRect = bottomRow.getBoundingClientRect();
      expect(bottomRect.top).toBeGreaterThanOrEqual(geom.netVisibleTop - 0.5);
      expect(bottomRect.bottom).toBeLessThanOrEqual(geom.netVisibleBottom + 0.5);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();

      // 2. Jump to MIDDLE frame (frame-030) from bottom.
      view.rerender(renderProps(frames[30], { frameId: 'frame-030', seq: 2 }));
      geom.syncRowRects();
      const midRow = view.container.querySelector('tr[data-frame-row="frame-030"]');
      expect(midRow).not.toBeNull();
      const midRect = midRow.getBoundingClientRect();
      expect(midRect.top).toBeGreaterThanOrEqual(geom.netVisibleTop - 0.5);
      expect(midRect.bottom).toBeLessThanOrEqual(geom.netVisibleBottom + 0.5);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();

      // 3. Jump to TOP frame (frame-000) from middle -> must clear sticky 36px header!
      view.rerender(renderProps(frames[0], { frameId: 'frame-000', seq: 3 }));
      geom.syncRowRects();
      const topRow = view.container.querySelector('tr[data-frame-row="frame-000"]');
      expect(topRow).not.toBeNull();
      const topRect = topRow.getBoundingClientRect();
      expect(topRect.top).toBeGreaterThanOrEqual(geom.netVisibleTop - 0.5);
      expect(topRect.bottom).toBeLessThanOrEqual(geom.netVisibleBottom + 0.5);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    } finally {
      geom?.cleanup();
      Element.prototype.scrollIntoView = origScrollIntoView;
    }
  });

  test('non-virtualized list with sticky header aligns top row clear of sticky header when row was scrolled underneath it', () => {
    const frames = makeCommFrames(15);
    const origScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewSpy;

    const renderProps = (activeFrame, scrollTargetRequest) =>
      createElement(
        TooltipProvider,
        null,
        createElement(CommFrameListPane, {
          controller: mockController({ workspace: mockWorkspace() }),
          activeChannelTab: 'CanCh0',
          filteredFrames: frames,
          activeFrame,
          search: '',
          onSearchChange: vi.fn(),
          dirFilter: 'ALL',
          onDirFilterChange: vi.fn(),
          idRadix: 'hex',
          onIdRadixChange: vi.fn(),
          framesCollapsed: false,
          onToggleFramesCollapsed: vi.fn(),
          onChooseFrame: vi.fn(),
          scrollTargetRequest,
          onScrollTargetConsumed: vi.fn(),
          layoutReady: true,
          editBlocked: false,
          handleFieldKeyDown: () => () => {},
          equivDrafts,
        }),
      );

    let geom;
    try {
      const view = render(renderProps(frames[14], null));
      const scroller = view.container.querySelector('.comm-frame-table-wrap');
      geom = attachLayoutGeometry(scroller, {
        scrollerTop: 100,
        clientHeight: 360,
        stickyHeight: 36,
        rowHeight: 56,
      });

      // Position scrollTop so frame-001 sits underneath the sticky header (top=116 < 136).
      scroller.scrollTop = 76;
      geom.syncRowRects();
      const row1Before = view.container
        .querySelector('tr[data-frame-row="frame-001"]')
        .getBoundingClientRect();
      expect(row1Before.top).toBeLessThan(geom.netVisibleTop);

      // Jump to frame-001 -> must scroll up so frame-001 is completely below the 36px sticky header.
      view.rerender(renderProps(frames[1], { frameId: 'frame-001', seq: 1 }));
      geom.syncRowRects();
      const row1After = view.container
        .querySelector('tr[data-frame-row="frame-001"]')
        .getBoundingClientRect();
      expect(row1After.top).toBeGreaterThanOrEqual(geom.netVisibleTop - 0.5);
      expect(row1After.bottom).toBeLessThanOrEqual(geom.netVisibleBottom + 0.5);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();

      // Jump to bottom frame-014 -> must sit completely within [netVisibleTop, netVisibleBottom].
      view.rerender(renderProps(frames[14], { frameId: 'frame-014', seq: 2 }));
      geom.syncRowRects();
      const row14After = view.container
        .querySelector('tr[data-frame-row="frame-014"]')
        .getBoundingClientRect();
      expect(row14After.top).toBeGreaterThanOrEqual(geom.netVisibleTop - 0.5);
      expect(row14After.bottom).toBeLessThanOrEqual(geom.netVisibleBottom + 0.5);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    } finally {
      geom?.cleanup();
      Element.prototype.scrollIntoView = origScrollIntoView;
    }
  });
});
