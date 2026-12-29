// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import {
  createViewNavigationMemoryStore,
  isNarrowNavRailViewport,
  NAV_RAIL_COLLAPSE_BREAKPOINT,
  ViewNavigationMemoryProvider,
} from '../src/app/viewNavigationMemory';
import { previewLanguage, translate } from '../src/i18n';
import { mockCapabilities } from './support/workbench-state.mjs';
import {
  makeField,
  makeIntegrationInspection,
  makeModuleObject,
  makeObject,
  makeProjection,
  makeRefField,
  makeSavePreview,
  makeWorkspace,
} from './fixtures/ui-states/helpers.mjs';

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

const originalInnerWidth = window.innerWidth;
const originalScrollIntoView = Element.prototype.scrollIntoView;

function setViewportWidth(width) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

function buildBmsProject({
  name = 'VehicleBmsEcu',
  projectPath = '/workspace/ecu-projects/bms/VehicleBmsEcu.autra',
  projectRoot = '/workspace/ecu-projects/bms',
  dirty = false,
  frameNames = [
    'BMS_HighVoltagePackStatus_01Pdu',
    'BMS_CellVoltageExtremeStats_02Pdu',
    'BMS_CellTemperatureDist_03Pdu',
    'BMS_InsulationMonitor_03BPdu',
    'BMS_PackBalancingState_03CPdu',
    'BMS_PrechargeContactor_03DPdu',
    'BMS_ChargeDischargePowerLimit_04Pdu',
    'BMS_InsulationResistance_05Pdu',
    'BMS_ThermalManagement_06Pdu',
    'BMS_FaultDiagnosticStatus_07Pdu',
    'BMS_ContactorFeedback_08Pdu',
    'MCU_InverterTorqueFb_11Pdu',
  ],
  instanceNames = ['ClientLeft', 'MonitorCenter', 'ServerRight'],
} = {}) {
  const objects = [
    makeModuleObject('Os'),
    makeModuleObject('EcuM'),
    makeModuleObject('Com'),
    makeModuleObject('PduR'),
    makeModuleObject('CanIf'),
    makeModuleObject('Can'),
    makeModuleObject('EcuC'),
    makeObject(
      'ctrl-0',
      'mod-can',
      '/Configuration/Can/Config/CAN0_Powertrain',
      'CAN0_Powertrain',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
    ),
  ];
  const fields = [
    makeField(
      'f-c0-br',
      'ctrl-0',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
      'integer',
      '500',
    ),
  ];
  const references = [];

  frameNames.forEach((frameName, idx) => {
    const key = `f${idx}`;
    const isRx = idx % 2 === 0;
    const gpduId = `gpdu-${key}`;
    const gpduPath = `/Configuration/EcuC/Config/Pdus/${frameName}`;
    const canifId = `canif-${key}`;
    const compduId = `compdu-${key}`;
    objects.push(
      makeObject(
        gpduId,
        'mod-ecuc',
        gpduPath,
        frameName,
        '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      ),
      makeObject(
        canifId,
        'mod-canif',
        `/Configuration/CanIf/Config/${frameName}`,
        frameName,
        isRx
          ? '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg'
          : '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
      ),
      makeObject(
        compduId,
        'mod-com',
        `/Configuration/Com/Config/${frameName}`,
        frameName,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      ),
    );
    const canifPrefix = isRx
      ? '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPdu'
      : '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPdu';
    fields.push(
      makeField(`f-${key}-id`, canifId, `${canifPrefix}CanId`, 'integer', String(0x100 + idx * 16)),
      makeField(`f-${key}-type`, canifId, `${canifPrefix}CanIdType`, 'enumeration', 'STANDARD_CAN'),
      makeField(`f-${key}-dlc`, canifId, `${canifPrefix}DataLength`, 'integer', '8'),
      makeRefField(`f-${key}-pdu`, canifId, `${canifPrefix}Ref`, gpduId, gpduPath),
      makeRefField(
        `f-${key}-ctrl`,
        canifId,
        isRx ? `${canifPrefix}HrhIdRef` : `${canifPrefix}BufferRef`,
        'ctrl-0',
        '/Configuration/Can/Config/CAN0_Powertrain',
      ),
      makeField(
        `f-com-${key}-dir`,
        compduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduDirection',
        'enumeration',
        isRx ? 'RECEIVE' : 'SEND',
      ),
      makeRefField(
        `f-com-${key}-ref`,
        compduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
        gpduId,
        gpduPath,
      ),
    );
    references.push(
      {
        fromObjectId: canifId,
        toObjectId: gpduId,
        definitionId: isRx ? 'CanIfRxPduRef' : 'CanIfTxPduRef',
      },
      {
        fromObjectId: canifId,
        toObjectId: 'ctrl-0',
        definitionId: isRx ? 'CanIfRxPduHrhIdRef' : 'CanIfTxPduBufferRef',
      },
      { fromObjectId: compduId, toObjectId: gpduId, definitionId: 'ComPduIdRef' },
    );

    const sigId = `sig-${key}-0`;
    const sigName = `${frameName.replace(/Pdu$/, '')}_SignalA`;
    const sigPath = `/Configuration/Com/Config/${sigName}`;
    objects.push(
      makeObject(sigId, 'mod-com', sigPath, sigName, '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal'),
    );
    fields.push(
      makeField(
        `f-${sigId}-pos`,
        sigId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
        'integer',
        '0',
      ),
      makeField(
        `f-${sigId}-len`,
        sigId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
        'integer',
        '16',
      ),
      makeField(
        `f-${sigId}-end`,
        sigId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalEndianness',
        'enumeration',
        'LITTLE_ENDIAN',
        { enumeration: ['BIG_ENDIAN', 'LITTLE_ENDIAN'] },
      ),
      makeField(
        `f-${sigId}-type`,
        sigId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalType',
        'enumeration',
        'UINT16',
        { enumeration: ['UINT8', 'UINT16', 'UINT32'] },
      ),
      makeField(
        `f-${sigId}-init`,
        sigId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalInitValue',
        'string',
        '0',
      ),
      makeRefField(
        `f-${sigId}-ipdu`,
        compduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
        sigId,
        sigPath,
      ),
    );
    references.push({
      fromObjectId: compduId,
      toObjectId: sigId,
      definitionId: 'ComIPduSignalRef',
    });
  });

  const compPath = `/Application/${name}Composition`;
  const typePath = `/Application/SwTypes/${name}SwcType`;
  const ifacePath = '/Interfaces/SenderReceiver/PowerTelemetryIf';
  const assemblyInstances = instanceNames.map((inst) => ({
    composition: compPath,
    path: `${compPath}/${inst}`,
    file: 'comp.arxml',
    typePath,
  }));
  const assemblyPorts = instanceNames.flatMap((inst) => [
    {
      endpoint: { context: `${compPath}/${inst}`, port: `${typePath}/P_Power` },
      composition: compPath,
      direction: 'P',
      interface: ifacePath,
      specs: [
        { kind: 'NONQUEUED-SENDER-COM-SPEC', member: `${ifacePath}/PowerW`, queueLength: null },
      ],
      connections: inst === instanceNames[0] ? [`${compPath}/Asm_PrimaryLink`] : [],
      readOnlyReason: null,
    },
    {
      endpoint: { context: `${compPath}/${inst}`, port: `${typePath}/R_Power` },
      composition: compPath,
      direction: 'R',
      interface: ifacePath,
      specs: [
        { kind: 'NONQUEUED-RECEIVER-COM-SPEC', member: `${ifacePath}/PowerW`, queueLength: null },
      ],
      connections: inst === instanceNames[1] ? [`${compPath}/Asm_PrimaryLink`] : [],
      readOnlyReason: null,
    },
  ]);
  const assemblyProjection = {
    revision: `asm-${name}`,
    readOnlyReason: null,
    compositions: [compPath],
    instances: assemblyInstances,
    types: [
      {
        path: typePath,
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: true,
        instances: assemblyInstances.map((i) => i.path),
      },
      {
        path: compPath,
        file: 'comp.arxml',
        kind: 'COMPOSITION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: null,
        instances: [],
      },
    ],
    interfaces: [
      {
        path: ifacePath,
        kind: 'SENDER-RECEIVER-INTERFACE',
        members: [
          {
            path: `${ifacePath}/PowerW`,
            dataType: '/DataTypes/uint16',
            queued: false,
            arguments: [],
            errors: [],
          },
        ],
      },
    ],
    ports: assemblyPorts,
    connectors:
      instanceNames.length >= 2
        ? [
            {
              interface: ifacePath,
              interfaceKind: 'SENDER-RECEIVER-INTERFACE',
              path: `${compPath}/Asm_PrimaryLink`,
              composition: compPath,
              delegation: false,
              from: {
                context: `${compPath}/${instanceNames[0]}`,
                port: `${typePath}/P_Power`,
              },
              to: {
                context: `${compPath}/${instanceNames[1]}`,
                port: `${typePath}/R_Power`,
              },
            },
          ]
        : [],
    tasks: [],
    events: [],
    timingSources: [],
    generationDiagnostics: [],
  };

  return {
    name,
    projectPath,
    projectRoot,
    workspace: makeWorkspace({ name, dirty }),
    projection: makeProjection({ projectPath, objects, fields, references }),
    assemblyProjection,
    integrationInspection: makeIntegrationInspection(),
  };
}

function setupMultiProjectAppMocks({
  initialProject,
  projectsByPath = {},
  language = 'zh-CN',
  recentProjects = [],
}) {
  let active = initialProject;
  let pendingLaunch = initialProject
    ? { kind: 'project', paths: [initialProject.projectPath] }
    : null;
  let rev = 1;
  const allProjects = {
    ...(initialProject ? { [initialProject.projectPath]: initialProject } : {}),
    ...projectsByPath,
  };

  const caps = () =>
    mockCapabilities({
      fingerprint: `1:${rev}`,
      hasWorkspace: Boolean(active),
      language,
      executionTools: null,
      recentProjects,
      actions: [
        { action: 'open', available: true, reason: null },
        { action: 'create', available: true, reason: null },
        { action: 'source-view', available: true, reason: null },
        { action: 'validate', available: true, reason: null },
        { action: 'edit', available: true, reason: null },
        { action: 'prepare-change', available: true, reason: null },
        { action: 'save', available: true, reason: null },
        { action: 'generate', available: true, reason: null },
        { action: 'preflight', available: true, reason: null },
        { action: 'build', available: true, reason: null },
        { action: 'run', available: true, reason: null },
      ],
      projectPaths: active
        ? {
            projectRoot: active.projectRoot,
            ecuOutputDirectory: `${active.projectRoot}/out/ecu`,
            buildDirectory: `${active.projectRoot}/out/build`,
            dbcExportDirectory: `${active.projectRoot}/out/dbc`,
            externalSdkDirectory: null,
            defaultEcuOutputDirectory: `${active.projectRoot}/out/ecu`,
            defaultBuildDirectory: `${active.projectRoot}/out/build`,
            defaultDbcExportDirectory: `${active.projectRoot}/out/dbc`,
            defaultExternalSdkDirectory: null,
            hasLocalOverride: false,
          }
        : null,
    });

  const reply = (value, inputFingerprint) => {
    const current = caps();
    return {
      value,
      inputFingerprint: inputFingerprint ?? current.fingerprint,
      capabilities: current,
    };
  };

  native.invoke.mockImplementation(async (command, args = {}) => {
    const inFp = args.fingerprint ?? `1:${rev}`;
    switch (command) {
      case 'workbench_capabilities':
        return caps();
      case 'take_pending_external_open': {
        const next = pendingLaunch;
        pendingLaunch = null;
        return next;
      }
      case 'open_demo_ecu_project':
        active = initialProject;
        rev += 1;
        return reply(active.workspace, inFp);
      case 'open_member_project': {
        const target = allProjects[args.path] ?? initialProject;
        active = target;
        rev += 1;
        return reply(active.workspace, inFp);
      }
      case 'close_project':
        active = null;
        rev += 1;
        return reply(null, inFp);
      case 'workspace_view':
        return reply(active?.workspace ?? null, inFp);
      case 'project_projection':
        return reply(active?.projection ?? null, inFp);
      case 'inspect_integration':
        return reply(active?.integrationInspection ?? makeIntegrationInspection(), inFp);
      case 'assembly_projection':
        return reply(active?.assemblyProjection ?? null, inFp);
      case 'gateway_projection':
        return reply(
          {
            projected: true,
            pdurRoutes: [],
            comMappings: [],
            otherRoutes: [],
            issues: [],
          },
          inFp,
        );
      case 'lin_communication_projection':
        return reply({ workspaceRevision: `1:${rev}`, channels: [], diagnostics: [] }, inFp);
      case 'testbench_status':
        return reply(null, inFp);
      case 'preview_save_project':
      case 'preview_integration_save':
        return reply(makeSavePreview(), inFp);
      case 'save_project':
        if (active) active = { ...active, workspace: { ...active.workspace, dirty: false } };
        rev += 1;
        return reply(active?.workspace ?? null, inFp);
      case 'read_project_source':
        return reply('<AUTOSAR />', inFp);
      default:
        return reply(null, inFp);
    }
  });

  return {
    setActiveProjectData(next) {
      active = next;
      if (next) allProjects[next.projectPath] = next;
    },
  };
}

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/views/CommunicationView'),
    import('../src/features/views/SchedulingView'),
    import('../src/features/views/PortAssemblyPanel'),
    import('../src/features/settings/SettingsPage'),
    import('../src/app/CommandPalette'),
    import('../src/app/PreviewDialogs'),
  ]);
});

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
  localStorage.setItem('autra.language', 'zh-CN');
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
  Element.prototype.scrollIntoView = originalScrollIntoView;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth });
});

describe('Wave B4: Cross-tab view state memory, explicit intent override, and project isolation (BUG-05)', () => {
  test('CommunicationView preserves scrolled frame list (100px), selected frame, bitgrid tab, selected byte B2, unapplied draft dirty state, and synced breadcrumb across Architecture round-trip', async () => {
    setViewportWidth(1080);
    const projectA = buildBmsProject({ name: 'VehicleBmsEcu' });
    setupMultiProjectAppMocks({ initialProject: projectA });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('VehicleBmsEcu'),
      { timeout: 5000 },
    );

    // Open Communication via nav rail
    const railButtons = view.container.querySelectorAll('.tool-rail .nav-rail-item');
    fireEvent.click(railButtons[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    await waitFor(() => expect(view.getByTestId('comm-master-pane')).toBeTruthy(), {
      timeout: 5000,
    });

    // 1. Scroll frame list to 100px
    const scroller = view.container.querySelector('.comm-frame-table-wrap');
    expect(scroller).toBeTruthy();
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);

    // 2. Select BMS_ChargeDischargePowerLimit_04Pdu
    const targetRow = Array.from(view.container.querySelectorAll('tr.comm-master-row')).find(
      (row) => row.textContent?.includes('BMS_ChargeDischargePowerLimit_04Pdu'),
    );
    expect(targetRow).toBeTruthy();
    fireEvent.click(targetRow);
    await waitFor(() =>
      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'BMS_ChargeDischargePowerLimit_04Pdu',
      ),
    );

    // 3. Stage an unapplied draft edit on the selected frame's signal start bit
    const startBitInput = view.container.querySelector('input[data-field-id="f-sig-f6-0-pos"]');
    expect(startBitInput).toBeTruthy();
    fireEvent.change(startBitInput, { target: { value: '8' } });
    await waitFor(() => expect(view.getByTestId('toolbar-save-dirty-dot')).toBeTruthy());

    // 4. Switch to Bitgrid sub-tab and select byte B2
    const bitgridTab = view.getByTestId('comm-detail-tab-bitgrid');
    fireEvent.click(bitgridTab);
    expect(bitgridTab.getAttribute('aria-selected')).toBe('true');

    const byte2Btn = view.getByTestId('bit-overview-byte-2');
    fireEvent.click(byte2Btn);
    expect(view.getByTestId('bit-local-ruler').getAttribute('data-selected-byte')).toBe('2');

    // 5. Switch away to Architecture (unmounts CommunicationView)
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('communication-view')).toBeNull());
    expect(view.getByTestId('breadcrumb-bar').querySelector('.crumb-active')?.textContent).toBe(
      translate('shell.document.architecture'),
    );

    // 6. Return to Communication -> assert complete workspace现场 restored
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy());
    await waitFor(() =>
      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'BMS_ChargeDischargePowerLimit_04Pdu',
      ),
    );
    expect(view.getByTestId('comm-detail-tab-bitgrid').getAttribute('aria-selected')).toBe('true');
    expect(view.getByTestId('bit-local-ruler').getAttribute('data-selected-byte')).toBe('2');
    expect(view.container.querySelector('.comm-frame-table-wrap')?.scrollTop).toBe(100);
    // Unapplied draft dirty state survived intact
    expect(view.getByTestId('toolbar-save-dirty-dot')).toBeTruthy();
    expect(view.container.querySelector('input[data-field-id="f-sig-f6-0-pos"]')?.value).toBe('8');
    // Breadcrumb remains synchronized
    expect(view.getByTestId('breadcrumb-bar').querySelector('.crumb-active')?.textContent).toBe(
      translate('shell.document.communication'),
    );
  });

  test('PortAssemblyPanel preserves selected ServerRight instance and rail scroll anchor across cross-tab return', async () => {
    setViewportWidth(1440);
    const projectA = buildBmsProject({
      name: 'AssemblyEcu',
      instanceNames: ['ClientLeft', 'MonitorCenter', 'ServerRight'],
    });
    setupMultiProjectAppMocks({ initialProject: projectA });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('AssemblyEcu'),
      { timeout: 5000 },
    );

    // Open Scheduling -> switch to Port Assembly sub-tab
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    await waitFor(() => expect(view.getByTestId('scheduling-view')).toBeTruthy(), {
      timeout: 5000,
    });
    fireEvent.click(view.getByTestId('sched-tab-assembly'));
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy(), {
      timeout: 5000,
    });

    // Scroll left rail and select ServerRight
    const railScroll = view.container.querySelector('.sched-rail-scroll');
    expect(railScroll).toBeTruthy();
    railScroll.scrollTop = 84;
    fireEvent.scroll(railScroll);

    const serverRightBtn = view.getByTestId('asm-instance-item-ServerRight');
    fireEvent.click(serverRightBtn);
    expect(serverRightBtn.getAttribute('aria-current')).toBe('true');

    // Switch to Architecture and back to Scheduling
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('scheduling-view')).toBeNull());
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);

    // Must return directly to Port Assembly with ServerRight selected and rail scroll restored
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy());
    expect(view.getByTestId('asm-instance-item-ServerRight').getAttribute('aria-current')).toBe(
      'true',
    );
    expect(view.container.querySelector('.sched-rail-scroll')?.scrollTop).toBe(84);
    expect(view.getByTestId('breadcrumb-bar').querySelector('.crumb-active')?.textContent).toBe(
      translate('shell.document.scheduling'),
    );
  });

  test('Explicit Ctrl+P Quick Open jump overrides remembered frame, scrolls target left row into viewport, and syncs breadcrumb', async () => {
    setViewportWidth(1080);
    const projectA = buildBmsProject({ name: 'VehicleBmsEcu' });
    setupMultiProjectAppMocks({ initialProject: projectA });

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.container.querySelector('.tool-rail')).toBeTruthy());

    // 1. Remember BMS_ChargeDischargePowerLimit_04Pdu + bitgrid + B2 + scrollTop=100
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy());
    const scroller = view.container.querySelector('.comm-frame-table-wrap');
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
    const bms04Row = Array.from(view.container.querySelectorAll('tr.comm-master-row')).find((row) =>
      row.textContent?.includes('BMS_ChargeDischargePowerLimit_04Pdu'),
    );
    fireEvent.click(bms04Row);
    fireEvent.click(view.getByTestId('comm-detail-tab-bitgrid'));
    fireEvent.click(view.getByTestId('bit-overview-byte-2'));

    // Leave to Architecture
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('communication-view')).toBeNull());

    // 2. Press Ctrl+P and explicitly jump to MCU_InverterTorqueFb_11Pdu
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    fireEvent.keyDown(window, { code: 'KeyP', ctrlKey: true });
    const palette = await waitFor(() => view.getByTestId('command-palette'));
    const input = within(palette).getByRole('combobox');
    fireEvent.change(input, { target: { value: 'MCU_InverterTorqueFb_11Pdu' } });

    const frameOption = await waitFor(() => {
      const options = within(palette).getAllByRole('option');
      const hit = options.find(
        (opt) =>
          opt.textContent?.includes('MCU_InverterTorqueFb_11Pdu') &&
          opt.textContent?.includes(translate('shell.palette.kindFrame')),
      );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(frameOption);

    // 3. Assert old remembered selection is overridden by MCU_InverterTorqueFb_11Pdu
    await waitFor(() =>
      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'MCU_InverterTorqueFb_11Pdu',
      ),
    );
    expect(view.getByTestId('comm-detail-tab-signals').getAttribute('aria-selected')).toBe('true');
    // Left frame row was scrolled into view
    const targetLeftRow = Array.from(view.container.querySelectorAll('tr.comm-master-row')).find(
      (row) => row.textContent?.includes('MCU_InverterTorqueFb_11Pdu'),
    );
    expect(targetLeftRow?.classList.contains('selected')).toBe(true);
    expect(scrollSpy).toHaveBeenCalled();
    expect(scrollSpy.mock.instances.some((instance) => instance === targetLeftRow)).toBe(true);
    // Breadcrumb synced to Communication
    expect(view.getByTestId('breadcrumb-bar').querySelector('.crumb-active')?.textContent).toBe(
      translate('shell.document.communication'),
    );

    // 4. Subsequent normal round-trip preserves user changes on MCU_InverterTorqueFb_11Pdu
    //    without being reset by the already-consumed commFocus
    fireEvent.click(view.getByTestId('comm-detail-tab-bitgrid'));
    fireEvent.click(view.getByTestId('bit-overview-byte-4'));
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('communication-view')).toBeNull());
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() =>
      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'MCU_InverterTorqueFb_11Pdu',
      ),
    );
    expect(view.getByTestId('comm-detail-tab-bitgrid').getAttribute('aria-selected')).toBe('true');
    expect(view.getByTestId('bit-local-ruler').getAttribute('data-selected-byte')).toBe('4');
  });

  test('Switching projects and closing/reopening a project completely clears view memory with zero cross-project leakage', async () => {
    // Pure store unit verification for project isolation + close/reopen reset
    const store = createViewNavigationMemoryStore();
    store.setCommunication('project:/a.autra', {
      channelTab: 'CAN0',
      channelSubTab: 'matrix',
      selectedFrameId: 'canif-f6',
      selectedSignalId: null,
      detailTab: 'bitgrid',
      selectedBitByte: { frameId: 'canif-f6', signalId: null, explicitSignal: false, byteIndex: 2 },
      frameListScrollTop: 100,
      search: '',
      dirFilter: 'ALL',
      idRadix: 'hex',
      framesCollapsed: false,
      gwMode: 'pdur',
      gwSourceChannel: 'ALL',
      gwTargetChannel: 'ALL',
      gwSelectedRouteId: null,
    });
    store.patchScheduling('project:/a.autra', {
      activeTab: 'assembly',
      selectedInstancePath: '/App/ServerRight',
      assemblyRailScrollTop: 88,
    });
    expect(store.getCommunication('project:/a.autra')?.selectedFrameId).toBe('canif-f6');
    expect(store.getCommunication('project:/b.autra')).toBeNull();
    expect(store.getScheduling('project:/b.autra')).toBeNull();

    // Closing project clears everything so reopening the exact same project starts clean
    store.syncProjectKey(null);
    expect(store.getCommunication('project:/a.autra')).toBeNull();
    expect(store.getScheduling('project:/a.autra')).toBeNull();

    // End-to-end App verification: Project A -> switch to Project B -> close & reopen Project A
    setViewportWidth(1080);
    const projectA = buildBmsProject({
      name: 'ProjectAlpha',
      projectPath: '/workspace/ecu-projects/alpha/ProjectAlpha.autra',
      projectRoot: '/workspace/ecu-projects/alpha',
      frameNames: ['Alpha_First_01Pdu', 'BMS_ChargeDischargePowerLimit_04Pdu'],
      instanceNames: ['AlphaLeft', 'ServerRight'],
    });
    const projectB = buildBmsProject({
      name: 'ProjectBeta',
      projectPath: '/workspace/ecu-projects/beta/ProjectBeta.autra',
      projectRoot: '/workspace/ecu-projects/beta',
      frameNames: ['Beta_Default_01Pdu', 'BMS_ChargeDischargePowerLimit_04Pdu'],
      instanceNames: ['BetaLeft', 'ServerRight'],
    });
    setupMultiProjectAppMocks({
      initialProject: projectA,
      projectsByPath: {
        [projectA.projectPath]: projectA,
        [projectB.projectPath]: projectB,
      },
      recentProjects: [
        {
          kind: 'manifest',
          name: projectB.name,
          path: projectB.projectPath,
          lastOpenedMs: 2000,
          exists: true,
        },
        {
          kind: 'manifest',
          name: projectA.name,
          path: projectA.projectPath,
          lastOpenedMs: 1000,
          exists: true,
        },
      ],
    });

    const view = render(React.createElement(App));
    await waitFor(() =>
      expect(view.getByTestId('workspace-name').textContent).toBe('ProjectAlpha'),
    );

    // Mutate Communication & Port Assembly navigation memory inside Project Alpha
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy());
    const alphaScroller = view.container.querySelector('.comm-frame-table-wrap');
    alphaScroller.scrollTop = 100;
    fireEvent.scroll(alphaScroller);
    fireEvent.click(
      Array.from(view.container.querySelectorAll('tr.comm-master-row')).find((r) =>
        r.textContent?.includes('BMS_ChargeDischargePowerLimit_04Pdu'),
      ),
    );
    fireEvent.click(view.getByTestId('comm-detail-tab-bitgrid'));
    fireEvent.click(view.getByTestId('bit-overview-byte-2'));

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    await waitFor(() => expect(view.getByTestId('scheduling-view')).toBeTruthy());
    fireEvent.click(view.getByTestId('sched-tab-assembly'));
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy());
    fireEvent.click(view.getByTestId('asm-instance-item-ServerRight'));

    // Close Project Alpha via Command Palette ("Close project") -> welcome screen
    fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
    const closePalette = await waitFor(() => view.getByTestId('command-palette'));
    fireEvent.change(within(closePalette).getByRole('combobox'), {
      target: { value: translate('action.closeProject') },
    });
    const closeOpt = await waitFor(() => {
      const hit = within(closePalette)
        .getAllByRole('option')
        .find((el) => el.textContent?.includes(translate('action.closeProject')));
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(closeOpt);
    await waitFor(() => expect(view.queryByTestId('welcome-demo-btn')).toBeTruthy());

    // Open Project Beta from recent projects list
    const betaRecentBtn = await waitFor(() => {
      const hit = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('ProjectBeta'),
      );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(betaRecentBtn);
    await waitFor(() => expect(view.getByTestId('workspace-name').textContent).toBe('ProjectBeta'));

    // Open Communication in Project Beta -> must start clean on Beta_Default_01Pdu (no carry-over from Alpha!)
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy());
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'Beta_Default_01Pdu',
    );
    expect(view.getByTestId('comm-detail-tab-signals').getAttribute('aria-selected')).toBe('true');
    expect(view.container.querySelector('.comm-frame-table-wrap')?.scrollTop).toBe(0);

    // Open Scheduling in Project Beta -> must start clean on Tasks tab (NOT Port Assembly / ServerRight)
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    await waitFor(() => expect(view.getByTestId('scheduling-view')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.getByTestId('sched-tab-tasks').getAttribute('aria-selected')).toBe('true');
    expect(view.queryByTestId('port-assembly-panel')).toBeNull();

    // Close Project Beta and reopen Project Alpha (same project path) -> must also start completely clean!
    fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
    const closeBetaPalette = await waitFor(() => view.getByTestId('command-palette'));
    fireEvent.change(within(closeBetaPalette).getByRole('combobox'), {
      target: { value: translate('action.closeProject') },
    });
    const closeBetaOpt = await waitFor(() => {
      const hit = within(closeBetaPalette)
        .getAllByRole('option')
        .find((el) => el.textContent?.includes(translate('action.closeProject')));
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(closeBetaOpt);
    await waitFor(() => expect(view.queryByTestId('welcome-demo-btn')).toBeTruthy());

    const alphaReopenBtn = await waitFor(() => {
      const hit = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('ProjectAlpha'),
      );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(alphaReopenBtn);
    await waitFor(() =>
      expect(view.getByTestId('workspace-name').textContent).toBe('ProjectAlpha'),
    );

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'Alpha_First_01Pdu',
    );
    expect(view.getByTestId('comm-detail-tab-signals').getAttribute('aria-selected')).toBe('true');
    expect(view.container.querySelector('.comm-frame-table-wrap')?.scrollTop).toBe(0);
  });

  test('Gracefully falls back to first valid frame and instance when remembered targets no longer exist after projection reload', async () => {
    setViewportWidth(1080);
    const projectA = buildBmsProject({
      name: 'FallbackEcu',
      dirty: true,
      frameNames: ['Frame_Alpha_01Pdu', 'BMS_ChargeDischargePowerLimit_04Pdu'],
      instanceNames: ['ClientLeft', 'ServerRight'],
    });
    const mocks = setupMultiProjectAppMocks({ initialProject: projectA });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('FallbackEcu'),
      { timeout: 5000 },
    );

    // 1. Remember second frame in Communication and ServerRight in Port Assembly
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    fireEvent.click(
      Array.from(view.container.querySelectorAll('tr.comm-master-row')).find((r) =>
        r.textContent?.includes('BMS_ChargeDischargePowerLimit_04Pdu'),
      ),
    );
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'BMS_ChargeDischargePowerLimit_04Pdu',
    );

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    await waitFor(() => expect(view.getByTestId('scheduling-view')).toBeTruthy(), {
      timeout: 5000,
    });
    fireEvent.click(view.getByTestId('sched-tab-assembly'));
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy(), {
      timeout: 5000,
    });
    fireEvent.click(view.getByTestId('asm-instance-item-ServerRight'));
    expect(view.getByTestId('asm-instance-item-ServerRight').getAttribute('aria-current')).toBe(
      'true',
    );

    // 2. Leave to Architecture; remove remembered frame + instance while keeping the same project key
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('scheduling-view')).toBeNull());

    const shrunk = buildBmsProject({
      name: 'FallbackEcu',
      projectPath: projectA.projectPath,
      projectRoot: projectA.projectRoot,
      dirty: true,
      frameNames: ['Frame_Alpha_01Pdu'],
      instanceNames: ['ClientLeft'],
    });
    mocks.setActiveProjectData(shrunk);

    // Trigger an in-project operation (Save Preview) so operationRunner runs refreshProjection()
    await waitFor(() => expect(view.container.querySelector('#operation-status')).toBeNull(), {
      timeout: 5000,
    });
    const prevProjCalls = native.invoke.mock.calls.filter(
      ([c]) => c === 'project_projection',
    ).length;
    fireEvent.click(view.getByTestId('toolbar-preview-save'));
    const saveDialog = await waitFor(() => view.getByRole('dialog'), { timeout: 5000 });
    await waitFor(
      () =>
        expect(
          native.invoke.mock.calls.filter(([c]) => c === 'project_projection').length,
        ).toBeGreaterThan(prevProjCalls),
      { timeout: 5000 },
    );
    fireEvent.click(saveDialog.querySelector('.dialog-close-btn'));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());

    // 3. Return to Communication -> must gracefully fall back to Frame_Alpha_01Pdu (1 row only)
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.container.querySelectorAll('tr.comm-master-row')).toHaveLength(1);
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'Frame_Alpha_01Pdu',
    );

    // 4. Return to Port Assembly -> must gracefully fall back to ClientLeft (ServerRight gone)
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.queryByTestId('asm-instance-item-ServerRight')).toBeNull();
    expect(view.getByTestId('asm-instance-item-ClientLeft').getAttribute('aria-current')).toBe(
      'true',
    );
  });
});

describe('Wave B4: Dialog close anti-sticky tooltip & 1080px narrow nav rail (BUG-21)', () => {
  test('Closing Settings or Save Preview dialog returns focus to opener with zero sticky tooltip, while subsequent Tab and mouse hover open and Esc/blur dismiss', async () => {
    setViewportWidth(1440);
    const projectA = buildBmsProject({ name: 'TooltipEcu', dirty: true });
    setupMultiProjectAppMocks({ initialProject: projectA });

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByTestId('workspace-name').textContent).toBe('TooltipEcu'), {
      timeout: 5000,
    });
    await waitFor(() => expect(view.container.querySelector('.toolbar-settings-btn')).toBeTruthy());
    await waitFor(() => expect(view.getByTestId('toolbar-preview-save')).toBeTruthy());
    await waitFor(() => expect(view.container.querySelector('#operation-status')).toBeNull(), {
      timeout: 5000,
    });

    const settingsBtn = view.container.querySelector('.toolbar-settings-btn');
    const previewSaveBtn = view.getByTestId('toolbar-preview-save');

    // 1. Open Settings via topbar button -> close via close button -> focus returns, ZERO sticky tooltip
    settingsBtn.focus();
    fireEvent.click(settingsBtn);
    const settingsDialog = await waitFor(() => view.getByRole('dialog'), { timeout: 5000 });
    fireEvent.click(settingsDialog.querySelector('.dialog-close-btn'));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(settingsBtn);
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);

    // 2. Open Settings again -> close via Escape -> focus returns, ZERO sticky tooltip
    fireEvent.click(settingsBtn);
    await waitFor(() => view.getByRole('dialog'), { timeout: 5000 });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(settingsBtn);
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);

    // 3. Open Save Preview via topbar button -> close -> focus returns to preview-save, ZERO sticky tooltip
    previewSaveBtn.focus();
    fireEvent.click(previewSaveBtn);
    const saveDialog = await waitFor(() => view.getByRole('dialog'), { timeout: 5000 });
    fireEvent.click(saveDialog.querySelector('.dialog-close-btn'));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(previewSaveBtn);
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);

    // 4. Subsequent active keyboard Tab onto Settings button DOES open Tooltip, and Escape closes it
    fireEvent.keyDown(document, { key: 'Tab' });
    fireEvent.focus(settingsBtn);
    await waitFor(() => {
      const tips = Array.from(document.querySelectorAll('[role="tooltip"]'));
      expect(tips.some((el) => el.textContent?.includes(translate('shell.settings.title')))).toBe(
        true,
      );
    });
    fireEvent.keyDown(settingsBtn, { key: 'Escape' });
    await waitFor(() => expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0));

    // 5. Subsequent keyboard Tab opens Tooltip again and blur closes it cleanly
    fireEvent.keyDown(document, { key: 'Tab' });
    fireEvent.focus(settingsBtn);
    await waitFor(() =>
      expect(document.querySelectorAll('[role="tooltip"]').length).toBeGreaterThan(0),
    );
    fireEvent.blur(settingsBtn);
    await waitFor(() => expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0));

    // 6. Subsequent mouse hover (pointerMove) opens Tooltip after delay and pointerLeave dismisses it
    vi.useFakeTimers();
    fireEvent.pointerMove(settingsBtn, { pointerType: 'mouse' });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(
      Array.from(document.querySelectorAll('[role="tooltip"]')).some((el) =>
        el.textContent?.includes(translate('shell.settings.title')),
      ),
    ).toBe(true);
    fireEvent.pointerLeave(settingsBtn, { pointerType: 'mouse' });
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);
    vi.useRealTimers();
  });

  test('At 1080x720 narrow window, expand rail button is explicitly disabled with bilingual reason, does not mutate preference, and stays collapsed when widened to 1440x900', async () => {
    expect(isNarrowNavRailViewport(1080)).toBe(true);
    expect(isNarrowNavRailViewport(NAV_RAIL_COLLAPSE_BREAKPOINT)).toBe(true);
    expect(isNarrowNavRailViewport(1440)).toBe(false);

    // Verify both zh-CN and en bilingual disabled reasons
    for (const [locale, expectedReason] of [
      ['zh-CN', '窗口宽度不足，拉宽后可展开导航栏'],
      ['en', 'Widen the window to expand the navigation rail'],
    ]) {
      cleanup();
      localStorage.clear();
      previewLanguage(locale);
      localStorage.setItem('autra.language', locale);
      setViewportWidth(1080);

      const projectA = buildBmsProject({ name: 'RailNarrowEcu' });
      setupMultiProjectAppMocks({ initialProject: projectA, language: locale });

      const view = render(React.createElement(App));
      await waitFor(() => expect(view.getByTestId('nav-rail-expand-toggle')).toBeTruthy());

      const rail = view.container.querySelector('.tool-rail');
      const toggleBtn = view.getByTestId('nav-rail-expand-toggle');
      expect(rail?.classList.contains('is-expanded')).toBe(false);
      expect(toggleBtn.disabled).toBe(true);
      expect(toggleBtn.getAttribute('aria-disabled')).toBe('true');

      // Explicit bilingual reason exposed via aria-describedby AND DisabledTooltip wrapper
      const describedId = toggleBtn.getAttribute('aria-describedby');
      expect(describedId).toBeTruthy();
      expect(document.getElementById(describedId)?.textContent).toBe(expectedReason);
      const wrap = toggleBtn.closest('.disabled-tooltip-wrap');
      expect(wrap).toBeTruthy();
      expect(wrap?.getAttribute('data-disabled-reason')).toBe(expectedReason);
      expect(wrap?.getAttribute('data-tooltip-label')).toBe(expectedReason);

      // Clicking the disabled toggle at 1080px must NOT silently write preference or expand rail
      fireEvent.click(toggleBtn);
      fireEvent.keyDown(toggleBtn, { key: 'Enter' });
      fireEvent.keyDown(toggleBtn, { key: ' ' });
      expect(localStorage.getItem('autra.shell.navExpanded')).toBeNull();
      expect(rail?.classList.contains('is-expanded')).toBe(false);

      // Widening window to 1440x900 must keep rail COLLAPSED (no surprise auto-expand!)
      setViewportWidth(1440);
      await waitFor(() => expect(view.getByTestId('nav-rail-expand-toggle').disabled).toBe(false));
      expect(view.container.querySelector('.tool-rail')?.classList.contains('is-expanded')).toBe(
        false,
      );
      expect(localStorage.getItem('autra.shell.navExpanded')).toBeNull();

      // At 1440x900, clicking expand/collapse works smoothly as expected
      const wideToggle = view.getByTestId('nav-rail-expand-toggle');
      expect(wideToggle.getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(wideToggle);
      expect(view.container.querySelector('.tool-rail')?.classList.contains('is-expanded')).toBe(
        true,
      );
      expect(localStorage.getItem('autra.shell.navExpanded')).toBe('true');

      fireEvent.click(wideToggle);
      expect(view.container.querySelector('.tool-rail')?.classList.contains('is-expanded')).toBe(
        false,
      );
      expect(localStorage.getItem('autra.shell.navExpanded')).toBe('false');
    }
  });

  test('ViewNavigationMemoryProvider cleanly isolates external store resets', () => {
    const store = createViewNavigationMemoryStore();
    const { rerender } = render(
      React.createElement(
        ViewNavigationMemoryProvider,
        { projectKey: 'project:/one.autra', store },
        React.createElement('div', null, 'child'),
      ),
    );
    store.patchScheduling('project:/one.autra', {
      activeTab: 'assembly',
      selectedInstancePath: '/Comp/ServerRight',
      assemblyRailScrollTop: 64,
    });
    expect(store.getScheduling('project:/one.autra')?.selectedInstancePath).toBe(
      '/Comp/ServerRight',
    );

    rerender(
      React.createElement(
        ViewNavigationMemoryProvider,
        { projectKey: 'project:/two.autra', store },
        React.createElement('div', null, 'child'),
      ),
    );
    expect(store.getScheduling('project:/one.autra')).toBeNull();
    expect(store.getScheduling('project:/two.autra')).toBeNull();
  });
});
