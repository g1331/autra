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
  frameDirections = null,
  secondChannelName = null,
  secondChannelFrameNames = [],
  secondChannelDirections = null,
  instanceNames = ['ClientLeft', 'MonitorCenter', 'ServerRight'],
  compositions = null,
  diagnostics = [],
  gatewayProjection = null,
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

  if (secondChannelName) {
    objects.push(
      makeObject(
        'ctrl-1',
        'mod-can',
        `/Configuration/Can/Config/${secondChannelName}`,
        secondChannelName,
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      ),
    );
    fields.push(
      makeField(
        'f-c1-br',
        'ctrl-1',
        '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerBaudRate',
        'integer',
        '500',
      ),
    );
  }

  const addCanFrame = (frameName, idx, keyPrefix, ctrlId, ctrlPath, dirOverride) => {
    const key = `${keyPrefix}${idx}`;
    const isRx = dirOverride ? dirOverride === 'RX' : idx % 2 === 0;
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
        ctrlId,
        ctrlPath,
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
        toObjectId: ctrlId,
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
  };

  frameNames.forEach((frameName, idx) =>
    addCanFrame(
      frameName,
      idx,
      'f',
      'ctrl-0',
      '/Configuration/Can/Config/CAN0_Powertrain',
      frameDirections ? frameDirections[idx] : null,
    ),
  );
  if (secondChannelName) {
    secondChannelFrameNames.forEach((frameName, idx) =>
      addCanFrame(
        frameName,
        idx,
        'c1f',
        'ctrl-1',
        `/Configuration/Can/Config/${secondChannelName}`,
        secondChannelDirections ? secondChannelDirections[idx] : null,
      ),
    );
  }

  const resolvedComps = compositions ?? [
    { path: `/Application/${name}Composition`, instances: instanceNames },
  ];
  const typePath = `/Application/SwTypes/${name}SwcType`;
  const ifacePath = '/Interfaces/SenderReceiver/PowerTelemetryIf';
  const assemblyInstances = [];
  const assemblyPorts = [];
  const assemblyConnectors = [];
  const compTypes = [];

  for (const compDef of resolvedComps) {
    const compPath = compDef.path;
    compTypes.push({
      path: compPath,
      file: 'comp.arxml',
      kind: 'COMPOSITION-SW-COMPONENT-TYPE',
      supportsMultipleInstantiation: null,
      instances: [],
    });
    for (const inst of compDef.instances) {
      const instPath = `${compPath}/${inst}`;
      assemblyInstances.push({
        composition: compPath,
        path: instPath,
        file: 'comp.arxml',
        typePath,
      });
      objects.push(
        makeObject(`swc-inst-${compPath}-${inst}`, null, instPath, inst, null, {
          kind: 'SW-COMPONENT-PROTOTYPE',
        }),
      );
      assemblyPorts.push(
        {
          endpoint: { context: instPath, port: `${typePath}/P_Power` },
          composition: compPath,
          direction: 'P',
          interface: ifacePath,
          specs: [
            { kind: 'NONQUEUED-SENDER-COM-SPEC', member: `${ifacePath}/PowerW`, queueLength: null },
          ],
          connections: inst === compDef.instances[0] ? [`${compPath}/Asm_PrimaryLink`] : [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: instPath, port: `${typePath}/R_Power` },
          composition: compPath,
          direction: 'R',
          interface: ifacePath,
          specs: [
            {
              kind: 'NONQUEUED-RECEIVER-COM-SPEC',
              member: `${ifacePath}/PowerW`,
              queueLength: null,
            },
          ],
          connections: inst === compDef.instances[1] ? [`${compPath}/Asm_PrimaryLink`] : [],
          readOnlyReason: null,
        },
      );
    }
    if (compDef.instances.length >= 2) {
      assemblyConnectors.push({
        interface: ifacePath,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${compPath}/Asm_PrimaryLink`,
        composition: compPath,
        delegation: false,
        from: {
          context: `${compPath}/${compDef.instances[0]}`,
          port: `${typePath}/P_Power`,
        },
        to: {
          context: `${compPath}/${compDef.instances[1]}`,
          port: `${typePath}/R_Power`,
        },
      });
    }
  }

  const assemblyProjection = {
    revision: `asm-${name}-${resolvedComps.map((c) => c.path).join('|')}`,
    readOnlyReason: null,
    compositions: resolvedComps.map((c) => c.path),
    instances: assemblyInstances,
    types: [
      {
        path: typePath,
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: true,
        instances: assemblyInstances.map((i) => i.path),
      },
      ...compTypes,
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
    connectors: assemblyConnectors,
    tasks: [],
    events: [],
    timingSources: [],
    generationDiagnostics: [],
  };

  return {
    name,
    projectPath,
    projectRoot,
    workspace: makeWorkspace({ name, dirty, issues: diagnostics }),
    projection: makeProjection({ projectPath, objects, fields, references }),
    assemblyProjection,
    gatewayProjection,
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
        return reply(
          active?.projection ? { ...active.projection, inputFingerprint: `1:${rev}` } : null,
          inFp,
        );
      case 'inspect_integration':
        return reply(active?.integrationInspection ?? makeIntegrationInspection(), inFp);
      case 'assembly_projection':
        return reply(active?.assemblyProjection ?? null, inFp);
      case 'gateway_projection':
        return reply(
          active?.gatewayProjection ?? {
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
      rev += 1;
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
      matchedFrameId: 'canif-f6',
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

describe('Wave B4 R2: Virtual scroll calibration, cross-composition focus, NM/GW/filter round-trips, and Tooltip 450ms delay', () => {
  test('P1-1: Virtualized 67-frame matrix calibrates remote row jumps with real row height >= 40px so target bounds land inside scroller viewport', async () => {
    setViewportWidth(1440);
    const frameNames = Array.from(
      { length: 67 },
      (_, idx) => `BMS_VirtualFrame_${String(idx).padStart(2, '0')}Pdu`,
    );
    const project = buildBmsProject({ name: 'LargeMatrixEcu', frameNames });
    setupMultiProjectAppMocks({ initialProject: project });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('LargeMatrixEcu'),
      { timeout: 5000 },
    );

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });

    const scroller = view.container.querySelector('.comm-frame-table-wrap');
    expect(scroller).toBeTruthy();

    // Realistic virtualized table layout where each real row is 48px (>= 40px, taller than 35px estimate).
    const SCROLLER_TOP = 120;
    const VIEWPORT_HEIGHT = 320;
    const REAL_ROW_HEIGHT = 48;

    const getSpacerHeights = () => {
      const tbody = scroller.querySelector('tbody');
      const rows = tbody ? Array.from(tbody.children) : [];
      let topSpacer = 0;
      let bottomSpacer = 0;
      let seenDataRow = false;
      const dataRows = [];
      for (const tr of rows) {
        if (tr.classList.contains('virtual-spacer-row')) {
          const td = tr.querySelector('td');
          const raw = td?.style.getPropertyValue('--comm-spacer-height') ?? '0px';
          const px = Number.parseFloat(raw) || 0;
          if (!seenDataRow) topSpacer += px;
          else bottomSpacer += px;
        } else if (tr.hasAttribute('data-frame-row')) {
          seenDataRow = true;
          dataRows.push(tr);
        }
      }
      return { topSpacer, bottomSpacer, dataRows };
    };

    const getScrollHeight = () => {
      const { topSpacer, bottomSpacer, dataRows } = getSpacerHeights();
      return topSpacer + dataRows.length * REAL_ROW_HEIGHT + bottomSpacer;
    };

    let internalScrollTop = 0;
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      get: () => VIEWPORT_HEIGHT,
    });
    Object.defineProperty(scroller, 'scrollHeight', {
      configurable: true,
      get: () => getScrollHeight(),
    });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => internalScrollTop,
      set: (value) => {
        const maxScroll = Math.max(0, getScrollHeight() - VIEWPORT_HEIGHT);
        const numeric = Number(value) || 0;
        internalScrollTop = Math.max(0, Math.min(maxScroll, numeric));
      },
    });
    scroller.getBoundingClientRect = () => ({
      top: SCROLLER_TOP,
      bottom: SCROLLER_TOP + VIEWPORT_HEIGHT,
      left: 0,
      right: 340,
      width: 340,
      height: VIEWPORT_HEIGHT,
      x: 0,
      y: SCROLLER_TOP,
      toJSON: () => {},
    });

    const originalGetBCR = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockRowRect() {
      if (this.hasAttribute?.('data-frame-row') && scroller.contains(this)) {
        const { topSpacer, dataRows } = getSpacerHeights();
        const idx = dataRows.indexOf(this);
        if (idx >= 0) {
          const top = SCROLLER_TOP + topSpacer + idx * REAL_ROW_HEIGHT - internalScrollTop;
          return {
            top,
            bottom: top + REAL_ROW_HEIGHT,
            left: 0,
            right: 340,
            width: 340,
            height: REAL_ROW_HEIGHT,
            x: 0,
            y: top,
            toJSON: () => {},
          };
        }
      }
      return originalGetBCR.call(this);
    };

    const jumpAndVerifyVisible = async (targetName, targetFrameId) => {
      fireEvent.keyDown(window, { code: 'KeyP', ctrlKey: true });
      const palette = await waitFor(() => view.getByTestId('command-palette'), { timeout: 5000 });
      fireEvent.change(within(palette).getByRole('combobox'), { target: { value: targetName } });
      const option = await waitFor(
        () => {
          const hit = within(palette)
            .getAllByRole('option')
            .find(
              (opt) =>
                opt.textContent?.includes(targetName) &&
                opt.textContent?.includes(translate('shell.palette.kindFrame')),
            );
          expect(hit).toBeTruthy();
          return hit;
        },
        { timeout: 5000 },
      );
      fireEvent.click(option);

      await waitFor(
        () => {
          expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
            targetName,
          );
          const row = scroller.querySelector(`tr[data-frame-row="${targetFrameId}"]`);
          expect(row).toBeTruthy();
          const sRect = scroller.getBoundingClientRect();
          const rRect = row.getBoundingClientRect();
          expect(rRect.top).toBeGreaterThanOrEqual(sRect.top - 1);
          expect(rRect.bottom).toBeLessThanOrEqual(sRect.bottom + 1);
        },
        { timeout: 5000 },
      );
    };

    try {
      // 1. First -> Last remote row (index 66, far outside initial virtual slice)
      await jumpAndVerifyVisible('BMS_VirtualFrame_66Pdu', 'canif-f66');
      // 2. Last -> First remote row (index 0)
      await jumpAndVerifyVisible('BMS_VirtualFrame_00Pdu', 'canif-f0');
      // 3. First -> Middle remote row (index 35, exercises post-spacer-shift re-calibration)
      await jumpAndVerifyVisible('BMS_VirtualFrame_35Pdu', 'canif-f35');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBCR;
    }
  });

  test('P1-3: Switching to NM sub-tab and returning to Signal Matrix does not replay a consumed Ctrl+P jump', async () => {
    setViewportWidth(1080);
    const project = buildBmsProject({ name: 'NmRoundtripEcu' });
    setupMultiProjectAppMocks({ initialProject: project });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('NmRoundtripEcu'),
      { timeout: 5000 },
    );

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });

    // 1. Ctrl+P jump to last frame A (MCU_InverterTorqueFb_11Pdu)
    fireEvent.keyDown(window, { code: 'KeyP', ctrlKey: true });
    const palette = await waitFor(() => view.getByTestId('command-palette'), { timeout: 5000 });
    fireEvent.change(within(palette).getByRole('combobox'), {
      target: { value: 'MCU_InverterTorqueFb_11Pdu' },
    });
    const optA = await waitFor(() => {
      const hit = within(palette)
        .getAllByRole('option')
        .find(
          (el) =>
            el.textContent?.includes('MCU_InverterTorqueFb_11Pdu') &&
            el.textContent?.includes(translate('shell.palette.kindFrame')),
        );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(optA);
    await waitFor(() =>
      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'MCU_InverterTorqueFb_11Pdu',
      ),
    );

    // 2. Scroll back to top (scrollTop = 12) and manually select frame B (BMS_HighVoltagePackStatus_01Pdu)
    const scrollerBefore = view.container.querySelector('.comm-frame-table-wrap');
    scrollerBefore.scrollTop = 12;
    fireEvent.scroll(scrollerBefore);
    const rowB = Array.from(view.container.querySelectorAll('tr.comm-master-row')).find((r) =>
      r.textContent?.includes('BMS_HighVoltagePackStatus_01Pdu'),
    );
    expect(rowB).toBeTruthy();
    fireEvent.click(rowB);
    await waitFor(() =>
      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'BMS_HighVoltagePackStatus_01Pdu',
      ),
    );

    // 3. Switch to Network Management sub-tab (unmounts CommFrameListPane) then return to Signal Matrix
    const scrollIntoViewSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewSpy;

    fireEvent.click(view.getByTestId('comm-subtab-nm'));
    await waitFor(() => expect(view.container.querySelector('.comm-frame-table-wrap')).toBeNull());

    fireEvent.click(view.getByTestId('comm-subtab-matrix'));
    await waitFor(() =>
      expect(view.container.querySelector('.comm-frame-table-wrap')).toBeTruthy(),
    );

    // 4. Detail remains on B, left list keeps latest scrollTop (12) and B selected, NEVER scrolls back to A
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'BMS_HighVoltagePackStatus_01Pdu',
    );
    const scrollerAfter = view.container.querySelector('.comm-frame-table-wrap');
    expect(scrollerAfter.scrollTop).toBe(12);
    const selectedAfter = view.container.querySelector('tr.comm-master-row.selected');
    expect(selectedAfter?.textContent).toContain('BMS_HighVoltagePackStatus_01Pdu');
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
  });

  test('P1-2: Cross-composition Problems jump resolves composition before model build, clears hiding railSearch, and keeps deleted composition fallback consistent', async () => {
    setViewportWidth(1440);
    const compA = '/Application/CompAlpha';
    const compB = '/Application/CompBeta';
    const sensorPath = `${compA}/SensorAlpha`;
    const sensorObjId = `swc-inst-${compA}-SensorAlpha`;
    const dualProject = buildBmsProject({
      name: 'DualCompEcu',
      dirty: true,
      compositions: [
        { path: compA, instances: ['SensorAlpha', 'ActuatorAlpha'] },
        { path: compB, instances: ['ControllerBeta', 'MonitorBeta'] },
      ],
      diagnostics: [
        {
          severity: 'warning',
          code: 'SWC_UNCONNECTED_PORT',
          objectId: sensorObjId,
          fieldId: null,
          path: sensorPath,
          message: 'SensorAlpha port is not connected',
          remedy: 'Connect SensorAlpha in Port Assembly',
        },
      ],
    });
    const mocks = setupMultiProjectAppMocks({ initialProject: dualProject });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('DualCompEcu'),
      { timeout: 5000 },
    );

    // 1. Go to Scheduling -> Port Assembly -> switch to CompB and select MonitorBeta
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    await waitFor(() => expect(view.getByTestId('scheduling-view')).toBeTruthy(), {
      timeout: 5000,
    });
    fireEvent.click(view.getByTestId('sched-tab-assembly'));
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy(), {
      timeout: 5000,
    });

    const compTrigger = view.container.querySelector('#asm-composition-select');
    expect(compTrigger).toBeTruthy();
    fireEvent.click(compTrigger);
    const compBOption = await waitFor(() => {
      const hit = Array.from(document.querySelectorAll('[role="option"]')).find(
        (el) => el.textContent === compB,
      );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(compBOption);
    await waitFor(() => expect(view.getByTestId('asm-instance-item-MonitorBeta')).toBeTruthy());
    fireEvent.click(view.getByTestId('asm-instance-item-MonitorBeta'));
    expect(view.getByTestId('asm-instance-item-MonitorBeta').getAttribute('aria-current')).toBe(
      'true',
    );

    // 2. Leave to Architecture, open Problems, and click Smart Fix on CompA/SensorAlpha (request carries tab+instancePath ONLY, no composition!)
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('scheduling-view')).toBeNull());

    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    fireEvent.click(view.getByTestId('nav-rail-problems'));
    const smartFixBtn = await waitFor(() => view.getByTestId('problem-smart-fix-btn'), {
      timeout: 5000,
    });
    fireEvent.click(smartFixBtn);

    // Must switch to CompA BEFORE filtering so SensorAlpha renders in left rail & detail header (NOT empty / NOT CompB!)
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy(), {
      timeout: 5000,
    });
    await waitFor(() => expect(view.getByTestId('asm-instance-item-SensorAlpha')).toBeTruthy(), {
      timeout: 5000,
    });
    const sensorRow = view.getByTestId('asm-instance-item-SensorAlpha');
    expect(sensorRow.getAttribute('aria-current')).toBe('true');
    expect(view.container.querySelector('#asm-composition-select')?.textContent).toContain(compA);
    expect(view.container.querySelector('.sched-detail-title')?.textContent).toBe('SensorAlpha');
    expect(view.container.querySelector('.sched-detail-subtitle')?.textContent).toContain(compA);
    expect(scrollSpy.mock.instances.some((inst) => inst === sensorRow)).toBe(true);

    // 3. Same-page hiding railSearch: clear locate banner, filter left rail to "Actuator" (hiding SensorAlpha), then re-trigger Problems jump
    const clearLocateBtn = view.getByTestId('asm-locate-filter-banner').querySelector('button');
    fireEvent.click(clearLocateBtn);
    await waitFor(() => expect(view.getByTestId('asm-instance-item-ActuatorAlpha')).toBeTruthy());

    const railSearchInput = view.getByTestId('asm-left-search');
    expect(railSearchInput).toBeTruthy();
    fireEvent.change(railSearchInput, { target: { value: 'Actuator' } });
    expect(view.queryByTestId('asm-instance-item-SensorAlpha')).toBeNull();

    scrollSpy.mockClear();
    fireEvent.click(view.getByTestId('problem-smart-fix-btn'));
    await waitFor(() => expect(view.getByTestId('asm-instance-item-SensorAlpha')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(railSearchInput.value).toBe('');
    expect(
      scrollSpy.mock.instances.some(
        (inst) => inst === view.getByTestId('asm-instance-item-SensorAlpha'),
      ),
    ).toBe(true);

    // 4. Remember CompB, leave to Architecture, delete CompB from projection, return -> selector & subtitle consistently reflect CompA
    fireEvent.click(view.getByTestId('asm-locate-filter-banner').querySelector('button'));
    fireEvent.click(view.container.querySelector('#asm-composition-select'));
    const compBOption2 = await waitFor(() => {
      const hit = Array.from(document.querySelectorAll('[role="option"]')).find(
        (el) => el.textContent === compB,
      );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(compBOption2);
    await waitFor(() => expect(view.getByTestId('asm-instance-item-MonitorBeta')).toBeTruthy());
    fireEvent.click(view.getByTestId('asm-instance-item-MonitorBeta'));

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('scheduling-view')).toBeNull());

    const compBDeletedProject = buildBmsProject({
      name: 'DualCompEcu',
      projectPath: dualProject.projectPath,
      projectRoot: dualProject.projectRoot,
      dirty: true,
      compositions: [{ path: compA, instances: ['SensorAlpha', 'ActuatorAlpha'] }],
    });
    mocks.setActiveProjectData(compBDeletedProject);

    await waitFor(() => expect(view.container.querySelector('#operation-status')).toBeNull(), {
      timeout: 5000,
    });
    const prevAsmCalls = native.invoke.mock.calls.filter(
      ([c]) => c === 'assembly_projection',
    ).length;
    fireEvent.click(view.getByTestId('toolbar-preview-save'));
    const saveDlg = await waitFor(() => view.getByRole('dialog'), { timeout: 5000 });
    await waitFor(
      () =>
        expect(
          native.invoke.mock.calls.filter(([c]) => c === 'assembly_projection').length,
        ).toBeGreaterThan(prevAsmCalls),
      { timeout: 5000 },
    );
    fireEvent.click(saveDlg.querySelector('.dialog-close-btn'));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[3]);
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.container.querySelector('#asm-composition-select')?.textContent).toContain(compA);
    expect(view.container.querySelector('#asm-composition-select')?.textContent).not.toContain(
      compB,
    );
    expect(view.container.querySelector('.sched-detail-subtitle')?.textContent).toContain(compA);
    expect(view.container.querySelector('.sched-detail-subtitle')?.textContent).not.toContain(
      compB,
    );
    expect(view.getByTestId('asm-instance-item-SensorAlpha')).toBeTruthy();
  });

  test('P2-1: Gateway round-trip preserves source PDU filter across dual routes on same channel and keeps matrix return context & saved filters', async () => {
    setViewportWidth(1440);
    const makeEndpoint = ({ pduName, objectId, channelId, direction, canId }) => ({
      canIfPduPath: `/Configuration/CanIf/Config/${pduName}`,
      canIfPduName: pduName,
      canIfPduObjectId: objectId,
      globalPduPath: `/Configuration/EcuC/Config/Pdus/${pduName}`,
      globalPduName: pduName,
      channelId,
      channelName: channelId,
      physicalChannelPath: null,
      direction,
      canId,
      idFormat: 'standard_11',
      isFd: false,
      acceptsFd: false,
      length: 8,
      rxLengthCheck: null,
      ownerKind: 'com',
      ownerPath: `/Configuration/Com/Config/${pduName}`,
      comIpduPath: `/Configuration/Com/Config/${pduName}`,
      txMode: null,
      txPeriodMs: null,
    });

    const gwProject = buildBmsProject({
      name: 'GatewayRoundtripEcu',
      frameNames: ['RX_RouteSrcA_01Pdu', 'RX_RouteSrcB_02Pdu'],
      frameDirections: ['RX', 'RX'],
      secondChannelName: 'CAN1_Body',
      secondChannelFrameNames: ['TX_RouteDstA_01Pdu', 'TX_RouteDstB_02Pdu'],
      secondChannelDirections: ['TX', 'TX'],
      gatewayProjection: {
        revision: 'gw-rev-1',
        channels: [
          {
            id: 'CAN0_Powertrain',
            name: 'CAN0_Powertrain',
            physicalChannelPath: null,
            isFd: false,
            maxDlc: 8,
            rxCount: 2,
            txCount: 0,
          },
          {
            id: 'CAN1_Body',
            name: 'CAN1_Body',
            physicalChannelPath: null,
            isFd: false,
            maxDlc: 8,
            rxCount: 0,
            txCount: 2,
          },
        ],
        pdurEndpoints: [
          makeEndpoint({
            pduName: 'RX_RouteSrcA_01Pdu',
            objectId: 'canif-f0',
            channelId: 'CAN0_Powertrain',
            direction: 'rx',
            canId: 0x100,
          }),
          makeEndpoint({
            pduName: 'RX_RouteSrcB_02Pdu',
            objectId: 'canif-f1',
            channelId: 'CAN0_Powertrain',
            direction: 'rx',
            canId: 0x110,
          }),
          makeEndpoint({
            pduName: 'TX_RouteDstA_01Pdu',
            objectId: 'canif-c1f0',
            channelId: 'CAN1_Body',
            direction: 'tx',
            canId: 0x100,
          }),
          makeEndpoint({
            pduName: 'TX_RouteDstB_02Pdu',
            objectId: 'canif-c1f1',
            channelId: 'CAN1_Body',
            direction: 'tx',
            canId: 0x110,
          }),
        ],
        comSignals: [],
        pdurRoutes: [
          {
            path: '/Configuration/PduR/Routing/PduRRoute_A',
            shortName: 'PduRRoute_A',
            objectId: null,
            sourcePduPath: '/Configuration/EcuC/Config/Pdus/RX_RouteSrcA_01Pdu',
            destPduPath: '/Configuration/EcuC/Config/Pdus/TX_RouteDstA_01Pdu',
            sourceHandle: 0,
            destHandle: 0,
            dataProvision: 'DIRECT',
            strategy: 'direct',
            sourceEndpoint: makeEndpoint({
              pduName: 'RX_RouteSrcA_01Pdu',
              objectId: 'canif-f0',
              channelId: 'CAN0_Powertrain',
              direction: 'rx',
              canId: 0x100,
            }),
            destEndpoint: makeEndpoint({
              pduName: 'TX_RouteDstA_01Pdu',
              objectId: 'canif-c1f0',
              channelId: 'CAN1_Body',
              direction: 'tx',
              canId: 0x100,
            }),
            generationSupported: true,
            issues: [],
          },
          {
            path: '/Configuration/PduR/Routing/PduRRoute_B',
            shortName: 'PduRRoute_B',
            objectId: null,
            sourcePduPath: '/Configuration/EcuC/Config/Pdus/RX_RouteSrcB_02Pdu',
            destPduPath: '/Configuration/EcuC/Config/Pdus/TX_RouteDstB_02Pdu',
            sourceHandle: 1,
            destHandle: 1,
            dataProvision: 'DIRECT',
            strategy: 'direct',
            sourceEndpoint: makeEndpoint({
              pduName: 'RX_RouteSrcB_02Pdu',
              objectId: 'canif-f1',
              channelId: 'CAN0_Powertrain',
              direction: 'rx',
              canId: 0x110,
            }),
            destEndpoint: makeEndpoint({
              pduName: 'TX_RouteDstB_02Pdu',
              objectId: 'canif-c1f1',
              channelId: 'CAN1_Body',
              direction: 'tx',
              canId: 0x110,
            }),
            generationSupported: true,
            issues: [],
          },
          {
            path: '/Configuration/PduR/Routing/PduRRoute_B2',
            shortName: 'PduRRoute_B2',
            objectId: null,
            sourcePduPath: '/Configuration/EcuC/Config/Pdus/RX_RouteSrcB_02Pdu',
            destPduPath: '/Configuration/EcuC/Config/Pdus/TX_RouteDstA_01Pdu',
            sourceHandle: 2,
            destHandle: 2,
            dataProvision: 'DIRECT',
            strategy: 'direct',
            sourceEndpoint: makeEndpoint({
              pduName: 'RX_RouteSrcB_02Pdu',
              objectId: 'canif-f1',
              channelId: 'CAN0_Powertrain',
              direction: 'rx',
              canId: 0x110,
            }),
            destEndpoint: makeEndpoint({
              pduName: 'TX_RouteDstA_01Pdu',
              objectId: 'canif-c1f0',
              channelId: 'CAN1_Body',
              direction: 'tx',
              canId: 0x100,
            }),
            generationSupported: true,
            issues: [],
          },
        ],
        comMappings: [],
        otherRoutes: [],
        cycles: [],
        canAuthorPdur: true,
        pdurAuthorBlockedReason: null,
        canAuthorComGw: true,
        comGwAuthorBlockedReason: null,
        comGwGenerationSupported: true,
        comGwGenerationNotice: '',
      },
    });
    setupMultiProjectAppMocks({ initialProject: gwProject });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('GatewayRoundtripEcu'),
      { timeout: 5000 },
    );

    // 1. Open Communication -> select RX_RouteSrcB_02Pdu -> enter Gateway via "View in Gateway"
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    const rowB = Array.from(view.container.querySelectorAll('tr.comm-master-row')).find((r) =>
      r.textContent?.includes('RX_RouteSrcB_02Pdu'),
    );
    fireEvent.click(rowB);
    fireEvent.click(view.getByTestId('comm-rx-view-gw-RX_RouteSrcB_02Pdu'));

    await waitFor(() => expect(view.getByTestId('comm-gateway-panel')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.getByTestId('gw-temp-filter-banner').textContent).toContain('RX_RouteSrcB_02Pdu');
    expect(view.getByTestId('gw-pdur-source-PduRRoute_B')).toBeTruthy();
    expect(view.getByTestId('gw-pdur-source-PduRRoute_B2')).toBeTruthy();
    expect(view.queryByTestId('gw-pdur-source-PduRRoute_A')).toBeNull();

    // Select the second visible route from the same source (PduRRoute_B2) before leaving
    const routeB2Btn = view.getByTestId('gw-pdur-source-PduRRoute_B2').querySelector('button');
    expect(routeB2Btn).toBeTruthy();
    fireEvent.click(routeB2Btn);
    await waitFor(() =>
      expect(view.getByTestId('gw-pdur-source-selected-cue-PduRRoute_B2')).toBeTruthy(),
    );

    // 2. Round-trip through Architecture -> source PDU filter & second selected route PduRRoute_B2 stay preserved (Route A still filtered out!)
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('communication-view')).toBeNull());
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('comm-gateway-panel')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.getByTestId('gw-temp-filter-banner').textContent).toContain('RX_RouteSrcB_02Pdu');
    expect(view.getByTestId('gw-pdur-source-PduRRoute_B')).toBeTruthy();
    expect(view.getByTestId('gw-pdur-source-selected-cue-PduRRoute_B2')).toBeTruthy();
    expect(view.queryByTestId('gw-pdur-source-PduRRoute_A')).toBeNull();

    // 3. Apply a matrix search filter on CAN0, jump back to GW, click "Locate in matrix" on Route B,
    //    then round-trip via Architecture -> locate banner + Restore Filter + Return to Gateway survive!
    fireEvent.click(view.getByTestId('comm-channel-tab-CAN0_Powertrain'));
    const searchInput = view.container.querySelector('.comm-search-input');
    fireEvent.change(searchInput, { target: { value: 'RX_RouteSrcA' } });
    expect(view.container.querySelectorAll('tr.comm-master-row')).toHaveLength(1);

    fireEvent.click(view.getByTestId('comm-channel-tab-GW'));
    await waitFor(() =>
      expect(view.getByTestId('gw-locate-matrix-source-PduRRoute_B')).toBeTruthy(),
    );
    fireEvent.click(view.getByTestId('gw-locate-matrix-source-PduRRoute_B'));

    await waitFor(() => expect(view.getByTestId('comm-matrix-locate-banner')).toBeTruthy());
    expect(view.getByTestId('comm-matrix-restore-filter-btn')).toBeTruthy();
    expect(view.getByTestId('comm-matrix-return-gw-btn')).toBeTruthy();
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'RX_RouteSrcB_02Pdu',
    );

    // Round-trip through Architecture
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('communication-view')).toBeNull());
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);

    await waitFor(() => expect(view.getByTestId('comm-matrix-locate-banner')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.getByTestId('comm-matrix-restore-filter-btn')).toBeTruthy();
    expect(view.getByTestId('comm-matrix-return-gw-btn')).toBeTruthy();

    // Clicking "Return to Gateway" returns to GW and restores the saved matrix filter
    fireEvent.click(view.getByTestId('comm-matrix-return-gw-btn'));
    await waitFor(() => expect(view.getByTestId('comm-gateway-panel')).toBeTruthy());
    expect(view.getByTestId('gw-pdur-source-PduRRoute_B')).toBeTruthy();

    fireEvent.click(view.getByTestId('comm-channel-tab-CAN0_Powertrain'));
    expect(view.container.querySelector('.comm-search-input')?.value).toBe('RX_RouteSrcA');
  });

  test('P2-2: Exclusive search for a deleted frame clears on restore, while user-typed empty search stays preserved even if previously selected frame is deleted', async () => {
    setViewportWidth(1440);
    const initial = buildBmsProject({
      name: 'SearchFallbackEcu',
      dirty: true,
      frameNames: ['Frame_Survivor_01Pdu', 'Frame_Secondary_02Pdu', 'BMS_DeletedTarget_99Pdu'],
    });
    const mocks = setupMultiProjectAppMocks({ initialProject: initial });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('SearchFallbackEcu'),
      { timeout: 5000 },
    );

    // 1. Enter exclusive search matching ONLY BMS_DeletedTarget_99Pdu and select it
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    const searchInput = view.container.querySelector('.comm-search-input');
    fireEvent.change(searchInput, { target: { value: 'BMS_DeletedTarget_99Pdu' } });
    expect(view.container.querySelectorAll('tr.comm-master-row')).toHaveLength(1);
    fireEvent.click(view.container.querySelector('tr.comm-master-row'));
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'BMS_DeletedTarget_99Pdu',
    );

    // 2. Leave to Architecture; remove BMS_DeletedTarget_99Pdu while Frame_Survivor_01Pdu and Frame_Secondary_02Pdu remain
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('communication-view')).toBeNull());

    const afterFirstDelete = buildBmsProject({
      name: 'SearchFallbackEcu',
      projectPath: initial.projectPath,
      projectRoot: initial.projectRoot,
      dirty: true,
      frameNames: ['Frame_Survivor_01Pdu', 'Frame_Secondary_02Pdu'],
    });
    mocks.setActiveProjectData(afterFirstDelete);

    await waitFor(() => expect(view.container.querySelector('#operation-status')).toBeNull(), {
      timeout: 5000,
    });
    const reloadProjection = async () => {
      const prevProjCalls = native.invoke.mock.calls.filter(
        ([c]) => c === 'project_projection',
      ).length;
      fireEvent.click(view.getByTestId('toolbar-preview-save'));
      const saveDlg = await waitFor(() => view.getByRole('dialog'), { timeout: 5000 });
      await waitFor(
        () =>
          expect(
            native.invoke.mock.calls.filter(([c]) => c === 'project_projection').length,
          ).toBeGreaterThan(prevProjCalls),
        { timeout: 5000 },
      );
      fireEvent.click(saveDlg.querySelector('.dialog-close-btn'));
      await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    };
    await reloadProjection();

    // 3. Return to Communication -> stale exclusive search temporarily cleared, Frame_Survivor_01Pdu shown, restore button available
    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.container.querySelector('.comm-search-input')?.value).toBe('');
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'Frame_Survivor_01Pdu',
    );
    const restoreBtn = view.getByTestId('comm-matrix-restore-filter-btn');
    expect(restoreBtn).toBeTruthy();

    // Clicking restore-filter brings back the original search query cleanly
    fireEvent.click(restoreBtn);
    expect(view.container.querySelector('.comm-search-input')?.value).toBe(
      'BMS_DeletedTarget_99Pdu',
    );
    expect(view.getByTestId('comm-detail-empty')).toBeTruthy();

    // 4. R3 P2 counterexample: select Frame_Secondary_02Pdu (B) -> type USER_TYPED_NO_MATCH (already empty!) ->
    //    leave to Architecture -> delete B while A (Frame_Survivor_01Pdu) survives -> return:
    //    MUST preserve USER_TYPED_NO_MATCH empty state instead of mistakenly clearing user query!
    fireEvent.change(view.container.querySelector('.comm-search-input'), {
      target: { value: '' },
    });
    const rowSecondary = Array.from(view.container.querySelectorAll('tr.comm-master-row')).find(
      (r) => r.textContent?.includes('Frame_Secondary_02Pdu'),
    );
    expect(rowSecondary).toBeTruthy();
    fireEvent.click(rowSecondary);
    expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
      'Frame_Secondary_02Pdu',
    );
    fireEvent.change(view.container.querySelector('.comm-search-input'), {
      target: { value: 'USER_TYPED_NO_MATCH' },
    });
    expect(view.getByTestId('comm-detail-empty')).toBeTruthy();

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[0]);
    await waitFor(() => expect(view.queryByTestId('communication-view')).toBeNull());

    const afterSecondDelete = buildBmsProject({
      name: 'SearchFallbackEcu',
      projectPath: initial.projectPath,
      projectRoot: initial.projectRoot,
      dirty: true,
      frameNames: ['Frame_Survivor_01Pdu'],
    });
    mocks.setActiveProjectData(afterSecondDelete);
    await reloadProjection();

    fireEvent.click(view.container.querySelectorAll('.tool-rail .nav-rail-item')[1]);
    await waitFor(() => expect(view.getByTestId('communication-view')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(view.container.querySelector('.comm-search-input')?.value).toBe('USER_TYPED_NO_MATCH');
    expect(view.getByTestId('comm-detail-empty')).toBeTruthy();
    expect(view.queryByTestId('comm-matrix-restore-filter-btn')).toBeNull();
  });

  test('R3 P1: Ctrl+P jump from Architecture with expanded project tree waits for stageWidth narrow-layout commit (320px -> 124px) before consuming scroll request', async () => {
    setViewportWidth(1440);
    const frameNames = Array.from(
      { length: 67 },
      (_, idx) => `BMS_VirtualFrame_${String(idx).padStart(2, '0')}Pdu`,
    );
    const project = buildBmsProject({ name: 'NarrowStageJumpEcu', frameNames });
    setupMultiProjectAppMocks({ initialProject: project });

    const SCROLLER_TOP = 120;
    const WIDE_VIEWPORT_HEIGHT = 320;
    const NARROW_VIEWPORT_HEIGHT = 124;
    const REAL_ROW_HEIGHT = 48;

    const getViewportHeightForScroller = (scroller) => {
      const detail = scroller.closest('.comm-master-detail');
      return detail?.classList.contains('is-narrow')
        ? NARROW_VIEWPORT_HEIGHT
        : WIDE_VIEWPORT_HEIGHT;
    };

    const getSpacerHeights = (scroller) => {
      const tbody = scroller.querySelector('tbody');
      const rows = tbody ? Array.from(tbody.children) : [];
      let topSpacer = 0;
      let bottomSpacer = 0;
      let seenDataRow = false;
      const dataRows = [];
      for (const tr of rows) {
        if (tr.classList.contains('virtual-spacer-row')) {
          const td = tr.querySelector('td');
          const raw = td?.style.getPropertyValue('--comm-spacer-height') ?? '0px';
          const px = Number.parseFloat(raw) || 0;
          if (!seenDataRow) topSpacer += px;
          else bottomSpacer += px;
        } else if (tr.hasAttribute('data-frame-row')) {
          seenDataRow = true;
          dataRows.push(tr);
        }
      }
      return { topSpacer, bottomSpacer, dataRows };
    };

    const scrollTopByScroller = new WeakMap();
    const originalClientWidthDesc = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    const originalClientHeightDesc = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientHeight',
    );
    const originalScrollHeightDesc = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollHeight',
    );
    const originalScrollTopDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    const originalGetBCR = HTMLElement.prototype.getBoundingClientRect;

    const getScrollHeightFor = (scroller) => {
      const { topSpacer, bottomSpacer, dataRows } = getSpacerHeights(scroller);
      return topSpacer + dataRows.length * REAL_ROW_HEIGHT + bottomSpacer;
    };

    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        // Simulate ~400px expanded project tree leaving 960px (< 1100px SIDE_BY_SIDE_MIN_STAGE_WIDTH)
        if (this.classList?.contains('comm-stage')) return 960;
        return originalClientWidthDesc?.get ? originalClientWidthDesc.get.call(this) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get() {
        if (this.classList?.contains('comm-frame-table-wrap')) {
          return getViewportHeightForScroller(this);
        }
        return originalClientHeightDesc?.get ? originalClientHeightDesc.get.call(this) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get() {
        if (this.classList?.contains('comm-frame-table-wrap')) {
          return getScrollHeightFor(this);
        }
        return originalScrollHeightDesc?.get ? originalScrollHeightDesc.get.call(this) : 0;
      },
    });
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get() {
        if (this.classList?.contains('comm-frame-table-wrap')) {
          return scrollTopByScroller.get(this) ?? 0;
        }
        return originalScrollTopDesc?.get ? originalScrollTopDesc.get.call(this) : 0;
      },
      set(value) {
        if (this.classList?.contains('comm-frame-table-wrap')) {
          const vh = getViewportHeightForScroller(this);
          const maxScroll = Math.max(0, getScrollHeightFor(this) - vh);
          const numeric = Number(value) || 0;
          scrollTopByScroller.set(this, Math.max(0, Math.min(maxScroll, numeric)));
          return;
        }
        originalScrollTopDesc?.set?.call(this, value);
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function mockNarrowTransitionRect() {
      if (this.classList?.contains('comm-frame-table-wrap')) {
        const vh = getViewportHeightForScroller(this);
        return {
          top: SCROLLER_TOP,
          bottom: SCROLLER_TOP + vh,
          left: 0,
          right: 900,
          width: 900,
          height: vh,
          x: 0,
          y: SCROLLER_TOP,
          toJSON: () => {},
        };
      }
      if (this.hasAttribute?.('data-frame-row')) {
        const scroller = this.closest('.comm-frame-table-wrap');
        if (scroller) {
          const { topSpacer, dataRows } = getSpacerHeights(scroller);
          const idx = dataRows.indexOf(this);
          if (idx >= 0) {
            const currentTop = scrollTopByScroller.get(scroller) ?? 0;
            const top = SCROLLER_TOP + topSpacer + idx * REAL_ROW_HEIGHT - currentTop;
            return {
              top,
              bottom: top + REAL_ROW_HEIGHT,
              left: 0,
              right: 900,
              width: 900,
              height: REAL_ROW_HEIGHT,
              x: 0,
              y: top,
              toJSON: () => {},
            };
          }
        }
      }
      return originalGetBCR.call(this);
    };

    try {
      const view = render(React.createElement(App));
      await waitFor(
        () => expect(view.getByTestId('workspace-name').textContent).toBe('NarrowStageJumpEcu'),
        { timeout: 5000 },
      );

      // Expand the left project tree on Architecture (Ctrl+B) before invoking Ctrl+P
      const leftToggle = view.getByTestId('layout-toggle-left');
      if (leftToggle.getAttribute('aria-pressed') !== 'true') {
        fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
        await waitFor(() => expect(leftToggle.getAttribute('aria-pressed')).toBe('true'));
      }

      // Ctrl+P directly from Architecture to the 6th frame (index 5 = BMS_VirtualFrame_05Pdu):
      // At 48px/row, index 5 sits at 240..288px — visible in 320px wide layout, BELOW 124px narrow layout!
      fireEvent.keyDown(window, { code: 'KeyP', ctrlKey: true });
      const palette = await waitFor(() => view.getByTestId('command-palette'), { timeout: 5000 });
      fireEvent.change(within(palette).getByRole('combobox'), {
        target: { value: 'BMS_VirtualFrame_05Pdu' },
      });
      const opt5 = await waitFor(
        () => {
          const hit = within(palette)
            .getAllByRole('option')
            .find(
              (opt) =>
                opt.textContent?.includes('BMS_VirtualFrame_05Pdu') &&
                opt.textContent?.includes(translate('shell.palette.kindFrame')),
            );
          expect(hit).toBeTruthy();
          return hit;
        },
        { timeout: 5000 },
      );
      fireEvent.click(opt5);

      // Assert narrow layout committed (124px height) AND row 5 bounds land strictly inside the 124px scroller!
      await waitFor(
        () => {
          const detail = view.getByTestId('comm-master-detail');
          expect(detail.classList.contains('is-narrow')).toBe(true);
          const scroller = view.container.querySelector('.comm-frame-table-wrap');
          expect(scroller).toBeTruthy();
          expect(scroller.clientHeight).toBe(NARROW_VIEWPORT_HEIGHT);
          const row5 = scroller.querySelector('tr[data-frame-row="canif-f5"]');
          expect(row5).toBeTruthy();
          const sRect = scroller.getBoundingClientRect();
          const rRect = row5.getBoundingClientRect();
          expect(rRect.top).toBeGreaterThanOrEqual(sRect.top - 1);
          expect(rRect.bottom).toBeLessThanOrEqual(sRect.bottom + 1);
        },
        { timeout: 5000 },
      );

      // Manually scroll back to top, select Frame #0, and round-trip NM -> Matrix: old Frame #5 request must NOT replay
      const scroller = view.container.querySelector('.comm-frame-table-wrap');
      scroller.scrollTop = 0;
      fireEvent.scroll(scroller);
      await waitFor(() =>
        expect(scroller.querySelector('tr[data-frame-row="canif-f0"]')).toBeTruthy(),
      );
      fireEvent.click(scroller.querySelector('tr[data-frame-row="canif-f0"]'));
      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'BMS_VirtualFrame_00Pdu',
      );

      fireEvent.click(view.getByTestId('comm-subtab-nm'));
      await waitFor(() =>
        expect(view.container.querySelector('.comm-frame-table-wrap')).toBeNull(),
      );
      fireEvent.click(view.getByTestId('comm-subtab-matrix'));
      await waitFor(() =>
        expect(view.container.querySelector('.comm-frame-table-wrap')).toBeTruthy(),
      );

      expect(view.container.querySelector('.comm-detail-frame-name')?.textContent).toBe(
        'BMS_VirtualFrame_00Pdu',
      );
      expect(view.container.querySelector('.comm-frame-table-wrap')?.scrollTop).toBe(0);
    } finally {
      if (originalClientWidthDesc) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidthDesc);
      }
      if (originalClientHeightDesc) {
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeightDesc);
      }
      if (originalScrollHeightDesc) {
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', originalScrollHeightDesc);
      }
      if (originalScrollTopDesc) {
        Object.defineProperty(Element.prototype, 'scrollTop', originalScrollTopDesc);
      }
      HTMLElement.prototype.getBoundingClientRect = originalGetBCR;
    }
  });

  test('P2-3: Closing Settings via Escape suppresses TooltipProvider.onOpen so hovering another button after > 300ms still respects full 450ms delay', async () => {
    setViewportWidth(1440);
    const project = buildBmsProject({ name: 'TooltipDelayEcu', dirty: true });
    setupMultiProjectAppMocks({ initialProject: project });

    const view = render(React.createElement(App));
    await waitFor(
      () => expect(view.getByTestId('workspace-name').textContent).toBe('TooltipDelayEcu'),
      { timeout: 5000 },
    );
    await waitFor(() => expect(view.container.querySelector('.toolbar-settings-btn')).toBeTruthy());
    await waitFor(() => expect(view.container.querySelector('#operation-status')).toBeNull(), {
      timeout: 5000,
    });

    const settingsBtn = view.container.querySelector('.toolbar-settings-btn');
    const leftToggleBtn = view.getByTestId('layout-toggle-left');

    // Open Settings via click and close via Escape (focus returns to settingsBtn)
    settingsBtn.focus();
    fireEvent.click(settingsBtn);
    await waitFor(() => view.getByRole('dialog'), { timeout: 5000 });

    vi.useFakeTimers();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(view.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(settingsBtn);
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);

    // Do nothing else, wait > 300ms (past Radix skipDelayDuration), then hover another topbar button
    act(() => {
      vi.advanceTimersByTime(350);
    });
    fireEvent.pointerMove(leftToggleBtn, { pointerType: 'mouse' });

    // Must NOT open immediately (0ms) or before 450ms delayDuration
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);

    // Opens cleanly once past 450ms delayDuration
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(document.querySelectorAll('[role="tooltip"]').length).toBeGreaterThan(0);

    fireEvent.pointerLeave(leftToggleBtn, { pointerType: 'mouse' });
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);
    vi.useRealTimers();
  });
});
