// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { buildSystemIoProjection } from './fixtures/ui-states/views-advanced.mjs';
import { SystemIoOverviewView } from '../src/features/views/SystemIoOverviewView';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { TestbenchRuntimePanel } from '../src/features/views/TestbenchRuntimePanel';
import {
  SYSTEM_IO_OVERVIEW_MODULES,
  buildSystemIoModel,
  buildCommunicationModel,
  resolveModuleNavigation,
  executeModuleNavigation,
} from '../src/features/views/model';
import { workbenchCommands } from '../src/app/commands';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  previewLanguage('system');
});

function mkObj(
  objectId,
  parentId,
  pathStr,
  shortName,
  definitionId,
  kind = 'ECUC-CONTAINER-VALUE',
) {
  return {
    objectId,
    parentId,
    sourceId: 'src-1',
    kind,
    shortName,
    path: pathStr,
    definitionId,
    childCount: 0,
    writable: true,
  };
}

function mkField(fieldId, objectId, defTail, lexeme, valueKind = 'integer', opts = {}) {
  return {
    fieldId,
    objectId,
    definitionId: `/AUTOSAR/EcucDefs/Test/${defTail}`,
    shortName: defTail,
    kind: valueKind,
    writable: opts.writable ?? true,
    lowerMultiplicity: opts.lower ?? 0,
    upperMultiplicity: 1,
    enumeration: opts.enumeration ?? [],
    unit: opts.unit ?? null,
    defaultValue: null,
    current:
      lexeme === null
        ? { state: 'absent' }
        : { state: 'explicit', value: { kind: valueKind, lexeme: String(lexeme) } },
    reference: null,
  };
}

function mkRef(fieldId, objectId, defTail, targetId, targetPath) {
  return {
    fieldId,
    objectId,
    definitionId: `/AUTOSAR/EcucDefs/Test/${defTail}`,
    shortName: defTail,
    kind: 'reference',
    valueKind: 'reference',
    writable: true,
    lowerMultiplicity: 0,
    upperMultiplicity: 1,
    enumeration: [],
    unit: null,
    defaultValue: null,
    current: { state: 'absent' },
    reference: {
      state: 'explicit',
      rawPath: targetPath,
      target: targetId ? { kind: 'existing', objectId: targetId } : null,
    },
  };
}

describe('#1052 (1): Lightweight System & Peripheral I/O Overview', () => {
  function buildSampleSystemIoProjection() {
    const objects = [
      mkObj(
        'mod-ecum',
        null,
        '/Config/EcuM',
        'EcuM',
        '/AUTOSAR/EcucDefs/EcuM',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'ecum-gen',
        'mod-ecum',
        '/Config/EcuM/EcuMGeneral',
        'EcuMGeneral',
        '/AUTOSAR/EcucDefs/EcuM/EcuMGeneral',
      ),
      mkObj(
        'ecum-wk',
        'mod-ecum',
        '/Config/EcuM/CanWakeup',
        'CanWakeup',
        '/AUTOSAR/EcucDefs/EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMWakeupSource',
      ),
      mkObj(
        'ecum-slp',
        'mod-ecum',
        '/Config/EcuM/DeepSleep',
        'DeepSleep',
        '/AUTOSAR/EcucDefs/EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMSleepMode',
      ),
      mkObj(
        'mod-wdgm',
        null,
        '/Config/WdgM',
        'WdgM',
        '/AUTOSAR/EcucDefs/WdgM',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'wdgm-se1',
        'mod-wdgm',
        '/Config/WdgM/SE_Ctrl',
        'SE_Ctrl',
        '/AUTOSAR/EcucDefs/WdgM/WdgMGeneral/WdgMSupervisedEntity',
      ),
      mkObj(
        'wdgm-cp1',
        'wdgm-se1',
        '/Config/WdgM/SE_Ctrl/CP0',
        'CP0',
        '/AUTOSAR/EcucDefs/WdgM/WdgMGeneral/WdgMSupervisedEntity/WdgMCheckpoint',
      ),
      mkObj(
        'wdgm-w0',
        'mod-wdgm',
        '/Config/WdgM/Wdg0',
        'Wdg0',
        '/AUTOSAR/EcucDefs/WdgM/WdgMGeneral/WdgMWatchdog',
      ),
      mkObj(
        'mod-wdgif',
        null,
        '/Config/WdgIf',
        'WdgIf',
        '/AUTOSAR/EcucDefs/WdgIf',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'wdgif-dev0',
        'mod-wdgif',
        '/Config/WdgIf/Dev0',
        'Dev0',
        '/AUTOSAR/EcucDefs/WdgIf/WdgIfDevice',
      ),
      mkObj(
        'mod-wdg',
        null,
        '/Config/Wdg',
        'Wdg',
        '/AUTOSAR/EcucDefs/Wdg',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'wdg-gen',
        'mod-wdg',
        '/Config/Wdg/WdgGeneral',
        'WdgGeneral',
        '/AUTOSAR/EcucDefs/Wdg/WdgGeneral',
      ),
      mkObj(
        'wdg-pub',
        'mod-wdg',
        '/Config/Wdg/WdgPub',
        'WdgPub',
        '/AUTOSAR/EcucDefs/Wdg/WdgPublishedInformation',
      ),
      mkObj(
        'mod-gpt',
        null,
        '/Config/Gpt',
        'Gpt',
        '/AUTOSAR/EcucDefs/Gpt',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'gpt-ch0',
        'mod-gpt',
        '/Config/Gpt/GptTick',
        'GptTick',
        '/AUTOSAR/EcucDefs/Gpt/GptChannelConfigSet/GptChannelConfiguration',
      ),
      mkObj(
        'mod-iohwab',
        null,
        '/Config/IoHwAb',
        'IoHwAb',
        '/AUTOSAR/EcucDefs/IoHwAb',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'io-dig0',
        'mod-iohwab',
        '/Config/IoHwAb/BrakeSw',
        'BrakeSw',
        '/AUTOSAR/EcucDefs/IoHwAb/IoHwAbConfigSet/IoHwAbDigitalSignal',
      ),
      mkObj(
        'mod-dio',
        null,
        '/Config/Dio',
        'Dio',
        '/AUTOSAR/EcucDefs/Dio',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'dio-p0',
        'mod-dio',
        '/Config/Dio/PortA',
        'PortA',
        '/AUTOSAR/EcucDefs/Dio/DioConfig/DioPort',
      ),
      mkObj(
        'dio-c0',
        'dio-p0',
        '/Config/Dio/PortA/Pin0',
        'Pin0',
        '/AUTOSAR/EcucDefs/Dio/DioConfig/DioPort/DioChannel',
      ),
      mkObj(
        'mod-adc',
        null,
        '/Config/Adc',
        'Adc',
        '/AUTOSAR/EcucDefs/Adc',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'adc-u0',
        'mod-adc',
        '/Config/Adc/Unit0',
        'Unit0',
        '/AUTOSAR/EcucDefs/Adc/AdcConfigSet/AdcHwUnit',
      ),
      mkObj(
        'adc-g0',
        'adc-u0',
        '/Config/Adc/Unit0/Grp0',
        'Grp0',
        '/AUTOSAR/EcucDefs/Adc/AdcConfigSet/AdcHwUnit/AdcGroup',
      ),
      // Pwm intentionally absent to verify explicit Not Configured status
    ];
    const fields = [
      mkField('f1', 'ecum-gen', 'EcuMMainFunctionPeriod', '0.01', 'float'),
      mkField('f2', 'ecum-wk', 'EcuMWakeupSourceId', '5', 'integer'),
      mkField('f3', 'ecum-slp', 'EcuMSleepModeId', '0', 'integer'),
      mkField('f4', 'wdgm-se1', 'WdgMSupervisedEntityId', '0', 'integer'),
      mkRef('f5', 'wdgm-w0', 'WdgMWatchdogDeviceRef', 'wdgif-dev0', '/Config/WdgIf/Dev0'),
      mkField('f6', 'wdgif-dev0', 'WdgIfDeviceIndex', '0', 'integer'),
      mkRef('f7', 'wdgif-dev0', 'WdgIfDriverRef', 'wdg-gen', '/Config/Wdg/WdgGeneral'),
      mkField('f8', 'wdg-gen', 'WdgInitialTimeout', '0.2', 'float'),
      mkField('f9', 'wdg-gen', 'WdgMaxTimeout', '1.0', 'float'),
      mkField('f10', 'wdg-pub', 'WdgTriggerMode', 'WDG_WINDOW', 'enumeration'),
      mkField('f11', 'gpt-ch0', 'GptChannelId', '0', 'integer'),
      mkField('f12', 'gpt-ch0', 'GptChannelMode', 'GPT_CH_MODE_CONTINUOUS', 'enumeration'),
      mkField('f13', 'gpt-ch0', 'GptChannelTickFrequency', '1000000', 'float'),
      mkField('f14', 'io-dig0', 'IoHwAbSignalId', '0', 'integer'),
      mkField('f15', 'io-dig0', 'IoHwAbDirection', 'IOHWAB_INPUT', 'enumeration'),
      mkField('f16', 'io-dig0', 'IoHwAbRtePortName', 'BrakePort', 'string'),
      mkRef('f17', 'io-dig0', 'IoHwAbDioChannelRef', 'dio-c0', '/Config/Dio/PortA/Pin0'),
      mkField('f18', 'dio-c0', 'DioChannelId', '2', 'integer'),
      mkField('f19', 'adc-g0', 'AdcGroupId', '0', 'integer'),
      mkField('f20', 'adc-g0', 'AdcGroupConversionMode', 'ADC_CONV_MODE_ONESHOT', 'enumeration'),
    ];
    return mockProjection({ objects, fields });
  }

  test('projects real ECUC containers and cross-links for all 11 overview modules with honest Configured/Not Configured status', () => {
    const projection = buildSampleSystemIoProjection();
    const model = buildSystemIoModel(projection, new Map(), null, []);
    expect(model.totalCount).toBe(11);
    expect(model.configuredCount).toBe(8);
    expect(model.modules.WdgM.configured).toBe(true);
    expect(model.modules.WdgM.linkedModules).toEqual(['WdgIf']);
    expect(model.modules.WdgIf.linkedModules).toEqual(['Wdg']);
    expect(model.modules.IoHwAb.linkedModules).toEqual(['Dio']);
    expect(model.modules.Gpt.rows[0].summary).toContain('1 MHz');
    expect(model.modules.Pwm.configured).toBe(false);
    expect(model.modules.Pwm.rows).toEqual([]);
  });

  test('keeps both transceiver channel links, including zero and false values, on shared surfaces', () => {
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: buildSystemIoProjection(),
    });
    const view = render(React.createElement(SystemIoOverviewView, { controller }));
    expect(view.container.querySelector('.autra-page-header h1')).toBeTruthy();
    expect(view.container.querySelectorAll('.autra-section .autra-filter-bar')).toHaveLength(2);
    expect(view.container.querySelectorAll('.autra-card.sysio-card')).toHaveLength(11);
    expect(
      view.container.querySelectorAll('.autra-btn-primary,.autra-btn-danger').length,
    ).toBeLessThanOrEqual(1);
    for (const bus of ['CanTrcv', 'LinTrcv']) {
      const card = view.getByTestId(`sysio-card-${bus}`);
      expect(
        view.getByTestId(`sysio-status-${bus}`).matches('.autra-badge[data-tone="success"]'),
      ).toBe(true);
      expect(card.textContent).toContain('Ch #0 · WakeupByBusUsed=false');
      fireEvent.click(within(card).getByRole('button', { name: `Powertrain${bus}Channel` }));
      expect(controller.selectObject).toHaveBeenCalledWith(`${bus}Channel`);
    }
  });

  test('renders System & Watchdog vs Peripheral I/O groups, highlights focused module, and navigates 1-click to ECUC Tree', () => {
    previewLanguage('en');
    const projection = buildSampleSystemIoProjection();
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      systemIoFocus: { moduleId: 'WdgM', requestId: 1 },
      treeFilter: 'old-filter',
    });

    const view = render(React.createElement(SystemIoOverviewView, { controller }));
    const iconActions = view.container.querySelectorAll(
      '.autra-page-actions button, .sysio-card-head button, .sysio-link-chip',
    );
    expect(view.container.querySelectorAll('.sysio-link-chip').length).toBeGreaterThan(0);
    for (const button of iconActions) {
      expect(button.querySelector('.autra-btn-icon > svg')).toBeTruthy();
      expect(button.querySelector('.autra-btn-label svg')).toBeNull();
    }
    expect(view.getByTestId('sysio-group-system-watchdog')).toBeTruthy();
    expect(view.getByTestId('sysio-group-peripheral-io')).toBeTruthy();
    expect(view.getByTestId('sysio-card-WdgM').getAttribute('data-focused')).toBe('true');
    expect(view.getByTestId('sysio-status-WdgM').textContent).toContain('Configured');
    expect(view.getByTestId('sysio-status-Pwm').textContent).toContain('Not Configured');

    // Configured module: 1-click View in ECUC Tree clears filter and selects root object
    fireEvent.click(view.getByTestId('sysio-open-ecuc-WdgM'));
    expect(controller.setTreeFilter).toHaveBeenCalledWith('');
    expect(controller.selectObject).toHaveBeenCalledWith('mod-wdgm');

    // Unconfigured module: 1-click View in ECUC Tree opens Configuration with unconfigured hint
    controller.setUnconfiguredModuleHint.mockClear();
    fireEvent.click(view.getByTestId('sysio-open-ecuc-Pwm'));
    expect(controller.clearActiveObject).toHaveBeenCalledTimes(1);
    expect(controller.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'Pwm',
        reason: 'notConfigured',
      },
    });
    expect(controller.setUnconfiguredModuleHint).not.toHaveBeenCalled();

    // Clicking a pill switches focus cleanly
    fireEvent.click(view.getByTestId('sysio-pill-IoHwAb'));
    expect(view.getByTestId('sysio-card-IoHwAb').getAttribute('data-focused')).toBe('true');

    // Clicking a row entity link opens that container in ECUC tree directly
    fireEvent.click(
      within(view.getByTestId('sysio-card-IoHwAb')).getByRole('button', { name: 'BrakeSw' }),
    );
    expect(controller.selectObject).toHaveBeenCalledWith('io-dig0');

    // Clicking linked module chip shifts focus to Dio
    fireEvent.click(
      within(view.getByTestId('sysio-card-IoHwAb')).getByRole('button', { name: 'Dio' }),
    );
    expect(view.getByTestId('sysio-card-Dio').getAttribute('data-focused')).toBe('true');
  });

  test('resolveModuleNavigation routes all 9 System & I/O modules to focus-system-io and leaves MemAcc/CanTrcv on ECUC tree', () => {
    const projection = buildSampleSystemIoProjection();
    expect(SYSTEM_IO_OVERVIEW_MODULES.size).toBe(9);
    for (const modId of SYSTEM_IO_OVERVIEW_MODULES) {
      const target = resolveModuleNavigation(
        { moduleId: modId },
        { projection, linProjection: null },
      );
      expect(target).toEqual({ kind: 'focus-system-io', moduleId: modId });
      const controller = mockController();
      executeModuleNavigation(controller, target, { translate });
      expect(controller.focusSystemIo).toHaveBeenCalledWith({ moduleId: modId });
    }
    const memAccTarget = resolveModuleNavigation(
      { moduleId: 'MemAcc' },
      { projection, linProjection: null },
    );
    expect(memAccTarget.kind).toBe('unconfigured');
  });
});

describe('#1052 (2): Delivery Page 1-Line Mode Selector Cards', () => {
  function makeDeliveryController(overrides = {}) {
    const base = mockController({
      capabilities: mockCapabilities({
        hasWorkspace: true,
        deliveryMode: overrides.deliveryMode ?? 'standalone-virtual-ecu',
      }),
      workspace: mockWorkspace({ applicationInitialized: true }),
      ecuOutputDirectory: '/workspace/demo/generated',
      buildDirectory: '/workspace/demo/build/linux-x64-controlled-v1',
      ...overrides,
    });
    return { ...base, commands: workbenchCommands(base) };
  }

  test('renders 3 concise 1-line mode cards above stage-list and switches to config-only when clicking External Chip SDK Seam', () => {
    previewLanguage('en');
    const changeDeliveryMode = vi.fn();
    const controller = makeDeliveryController({
      deliveryMode: 'standalone-virtual-ecu',
      changeDeliveryMode,
    });
    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(IntegrationDelivery, { controller, active: true }),
      ),
    );
    const modeStrip = view.getByTestId('delivery-mode-cards');
    const stageList = view.container.querySelector('.stage-list');
    // Mode cards precede stage-list at the top of Delivery view
    expect(
      modeStrip.compareDocumentPosition(stageList) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      view.getByTestId('delivery-mode-standalone-virtual-ecu').getAttribute('aria-checked'),
    ).toBe('true');
    expect(view.getByTestId('delivery-mode-config-only').getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(view.getByTestId('delivery-mode-external-sdk')).toBeTruthy();
    expect(view.container.querySelectorAll('select')).toHaveLength(0);

    fireEvent.click(view.getByTestId('delivery-mode-external-sdk'));
    expect(changeDeliveryMode).toHaveBeenCalledWith('config-only');
  });
});

describe('#1052 (3): Automotive Semantic Guardrails (ComFirstTimeout & RTE Queue Overflow Telemetry)', () => {
  test('CommunicationView projects and inline-edits ComFirstTimeout on RX signals with 0=disabled guidance', () => {
    previewLanguage('en');
    const objects = [
      mkObj(
        'mod-can',
        null,
        '/Config/Can',
        'Can',
        '/AUTOSAR/EcucDefs/Can',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'mod-canif',
        null,
        '/Config/CanIf',
        'CanIf',
        '/AUTOSAR/EcucDefs/CanIf',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'rx-pdu',
        'mod-canif',
        '/Config/CanIf/VehSpeed_Rx',
        'VehSpeed_Rx',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      ),
      mkObj(
        'mod-ecuc',
        null,
        '/Config/EcuC',
        'EcuC',
        '/AUTOSAR/EcucDefs/EcuC',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'global-pdu',
        'mod-ecuc',
        '/Config/EcuC/Pdu_Rx',
        'Pdu_Rx',
        '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu',
      ),
      mkObj(
        'mod-com',
        null,
        '/Config/Com',
        'Com',
        '/AUTOSAR/EcucDefs/Com',
        'ECUC-MODULE-CONFIGURATION-VALUES',
      ),
      mkObj(
        'com-ipdu',
        'mod-com',
        '/Config/Com/VehSpeed_Rx',
        'VehSpeed_Rx',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      ),
      mkObj(
        'com-sig',
        'mod-com',
        '/Config/Com/SpeedSig',
        'SpeedSig',
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      ),
    ];
    const fields = [
      mkField('f-id', 'rx-pdu', 'CanIfRxPduCanId', '0x120', 'integer'),
      mkField('f-type', 'rx-pdu', 'CanIfRxPduCanIdType', 'STANDARD_CAN', 'enumeration'),
      mkField('f-dlc', 'rx-pdu', 'CanIfRxPduDataLength', '8', 'integer'),
      mkField('f-bit', 'com-sig', 'ComBitPosition', '0', 'integer'),
      mkField('f-len', 'com-sig', 'ComBitSize', '16', 'integer'),
      mkField('f-end', 'com-sig', 'ComSignalEndianness', 'LITTLE_ENDIAN', 'enumeration', {
        enumeration: ['LITTLE_ENDIAN', 'BIG_ENDIAN'],
      }),
      mkField('f-stype', 'com-sig', 'ComSignalType', 'UINT16', 'enumeration', {
        enumeration: ['UINT8', 'UINT16'],
      }),
      mkField('f-init', 'com-sig', 'ComSignalInitValue', '0', 'string'),
      mkField('f-to', 'com-sig', 'ComTimeout', '0.1', 'float'),
      mkField('f-fto', 'com-sig', 'ComFirstTimeout', '0', 'float'),
      mkRef('r-canif', 'rx-pdu', 'CanIfRxPduRef', 'global-pdu', '/Config/EcuC/Pdu_Rx'),
      mkRef('r-compdu', 'com-ipdu', 'ComPduIdRef', 'global-pdu', '/Config/EcuC/Pdu_Rx'),
      mkRef('r-comsig', 'com-ipdu', 'ComIPduSignalRef', 'com-sig', '/Config/Com/SpeedSig'),
    ];
    const projection = mockProjection({ objects, fields });
    const comm = buildCommunicationModel(projection, null, [], new Map(), null);
    expect(comm.frames[0].signals[0].firstTimeoutMs).toBe(0);
    expect(comm.frames[0].signals[0].firstTimeoutField?.fieldId).toBe('f-fto');

    const stageChange = vi.fn();
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      stageChange,
    });
    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommunicationView, { controller }),
      ),
    );
    expect(view.getByTestId('comm-first-timeout-guidance').textContent).toContain(
      '0 disables the first-timeout deadline for this entry',
    );
    expect(view.queryByTestId('comm-first-timeout-zero-SpeedSig')).toBeNull();
    expect(view.getByTestId('comm-first-timeout-help')).toBeTruthy();

    const input = view.getByTestId('comm-first-timeout-SpeedSig');
    fireEvent.change(input, { target: { value: '0.25' } });
    expect(stageChange).toHaveBeenCalledWith(
      expect.objectContaining({
        op: 'set-value',
        field: { kind: 'existing', fieldId: 'f-fto' },
        value: { state: 'explicit', value: { kind: 'float', lexeme: '0.25' } },
      }),
    );

    // Clearing optional ComFirstTimeout stages absent
    fireEvent.change(input, { target: { value: '' } });
    expect(stageChange).toHaveBeenCalledWith(
      expect.objectContaining({
        op: 'set-value',
        field: { kind: 'existing', fieldId: 'f-fto' },
        value: { state: 'absent' },
      }),
    );
  });

  test('TestbenchRuntimePanel honestly splits configured queued S/R receivers from live snapshot drop counters', () => {
    previewLanguage('en');
    localStorage.setItem('autra.testbench.runtimePanelExpanded', 'true');
    const assemblyProjection = {
      workspaceRevision: 1,
      compositions: ['/App/Top'],
      swcTypes: [],
      interfaces: [
        {
          path: '/IF/Speed',
          kind: 'SENDER-RECEIVER-INTERFACE',
          members: [
            { path: '/IF/Speed/Val', dataType: 'uint16', queued: true, arguments: [], errors: [] },
          ],
        },
      ],
      instances: [],
      ports: [
        {
          endpoint: { context: '/App/Top/CtrlSwc', port: 'SpeedRx' },
          composition: '/App/Top',
          direction: 'required',
          interface: '/IF/Speed',
          specs: [{ kind: 'queued-receiver', member: '/IF/Speed/Val', queueLength: 4 }],
          connections: [],
          readOnlyReason: null,
        },
      ],
      connectors: [],
      events: [],
      tasks: [],
    };
    const view = render(
      React.createElement(TestbenchRuntimePanel, {
        observation: {
          epochMs: 500,
          tickCount: 500,
          osTasks: [],
          rxTimeouts: [],
          dtcSummary: {
            available: false,
            queriedEpochMs: null,
            confirmedCount: 0,
            pendingCount: 0,
            totalConfigured: 0,
            activeDtcs: [],
          },
          mutedRxFrames: [],
        },
        channels: [],
        channelModes: {},
        nmChannels: [],
        canInteract: true,
        onRefreshDtcs: vi.fn(),
        assemblyProjection,
        linDroppedEvents: 3,
        bridgeDroppedFrames: 1,
      }),
    );

    const card = view.getByTestId('tb-rt-queue-card');
    expect(within(card).getByTestId('tb-rt-rte-queues').textContent).toContain(
      'CtrlSwc.SpeedRx/Val',
    );
    expect(within(card).getByTestId('tb-rt-rte-queues').textContent).toContain('Q=4');
    expect(within(card).getByTestId('tb-rt-rte-overflow-note').textContent).toContain(
      'not yet emitted by host runtime',
    );
    expect(within(card).getByTestId('tb-rt-lin-drops').textContent).toContain('3');
    expect(within(card).getByTestId('tb-rt-bridge-drops').textContent).toContain('1');
    cleanup();

    // Empty queued S/R state + inactive bridge renders honest empty & dash markers
    const emptyView = render(
      React.createElement(TestbenchRuntimePanel, {
        observation: null,
        channels: [],
        channelModes: {},
        nmChannels: [],
        canInteract: false,
        onRefreshDtcs: vi.fn(),
        assemblyProjection: null,
        linDroppedEvents: 0,
        bridgeDroppedFrames: null,
      }),
    );
    const emptyCard = emptyView.getByTestId('tb-rt-queue-card');
    expect(within(emptyCard).getByTestId('tb-rt-rte-queues').textContent).toContain(
      'No queued S/R receiver ports configured',
    );
    expect(within(emptyCard).getByTestId('tb-rt-bridge-drops').textContent).toContain('—');
  });
});
