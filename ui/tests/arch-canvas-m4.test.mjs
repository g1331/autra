// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, resources, translate } from '../src/i18n';
import { ObjectInspector } from '../src/features/editing/ObjectEditor';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { LinChannelPane } from '../src/features/views/LinChannelPane';
import { ExternalSdkSeamSection } from '../src/features/delivery/ExternalSdkSeamSection';
import { ConfigurationDocument } from '../src/features/editing/ContainerView';
import { buildQuickOpenItems, filterQuickOpenItems } from '../src/app/quickOpen';
import {
  ARCH_MODULE_META,
  COMPANION_ARCH_MODULES,
  DELIVERED_ARCH_MODULES,
  ECUC_ROOT_M4_MODULES,
  M4_ARCH_MODULES,
  buildArchitectureModel,
  buildArchitecturePaths,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildNetworkManagementModel,
  buildSchedulingModel,
  executeModuleNavigation,
  resolveLinChannelTarget,
  resolveModuleNavigation,
} from '../src/features/views/model';
import { groupedObjectTree } from '../src/features/project/projectGroups';
import { mockController, mockProjection, mockWorkspace } from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

function makeModuleObject(name, extra = {}) {
  return {
    objectId: `mod-${name.toLowerCase()}`,
    parentId: null,
    sourceId: 's1',
    path: `/Config/${name}`,
    shortName: name,
    kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
    definitionId: `/AUTOSAR/EcucDefs/${name}`,
    writable: true,
    reason: null,
    ...extra,
  };
}

function makeContainer(id, parentId, path, defPath, shortName = path.split('/').at(-1)) {
  return {
    objectId: id,
    parentId,
    sourceId: 's1',
    path,
    shortName,
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId: defPath,
    writable: true,
    reason: null,
  };
}

function makeRefField(fieldId, objectId, defId, targetId, rawPath) {
  return {
    fieldId,
    objectId,
    definitionId: defId,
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
    current: { state: 'absent' },
    reference: {
      state: 'explicit',
      rawPath,
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'existing', objectId: targetId },
    },
    linkedEdit: null,
  };
}

function makeStringField(fieldId, objectId, defId, lexeme) {
  return {
    fieldId,
    objectId,
    definitionId: defId,
    elementKind: 'ECUC-TEXTUAL-PARAM-VALUE',
    kind: 'string',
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
    current: { state: 'explicit', value: { kind: 'string', lexeme } },
    reference: null,
    linkedEdit: null,
  };
}

function makeLinSchedule(name, path, handle = 1, isNullSchedule = false) {
  return {
    path,
    shortName: name,
    handle,
    isNullSchedule,
    runMode: 'RUN_CONTINUOUS',
    editable: !isNullSchedule,
    readonlyReason: null,
    configuredDurationMs: 20,
    quantizedDurationMs: 20,
    entries: [
      {
        path: `${path}/Entry0`,
        position: 0,
        framePath: '/Config/LinIf/Ch0/Frame0',
        frameName: 'Frame0',
        frameId: 0x10,
        delayMs: 10,
        delaySecondsRaw: '0.01',
        effectiveDelayMs: 10,
        isQuantized: false,
        editable: !isNullSchedule,
      },
    ],
  };
}

function makeLinChannel({
  shortName = 'LinCh0',
  channelKey = 'LinCh0',
  linChannelId = 0,
  linIfChannelPath = '/Config/LinIf/LinIfGlobalConfig/LinCh0',
  linChannelPath = '/Config/Lin/LinGlobalConfig/LinCh0',
  linTrcvChannelPath = '/Config/LinTrcv/LinTrcvConfigSet/LinTrcvCh0',
  commChannelPath = '/Config/ComM/ComMConfigSet/ComMChannel_Lin0',
  linSmChannelPath = '/Config/LinSM/LinSMConfigSet/LinSMCh0',
  schedules = [
    makeLinSchedule('NULL_SCHEDULE', `${linIfChannelPath}/NullSchedule`, 0, true),
    makeLinSchedule('SchedNormal', `${linIfChannelPath}/SchedNormal`, 1, false),
  ],
  frames = [
    {
      path: `${linIfChannelPath}/Frame0`,
      shortName: 'Frame0',
      frameId: 0x10,
      pid: 0x50,
      frameType: 'UNCONDITIONAL',
      isDiagnostic: false,
      direction: 'TX',
      length: 8,
      checksumModel: 'ENHANCED',
      pduRef: '/Config/EcuC/EcucPduCollection/Pdu_LinTx0',
      pduResolved: true,
      txPduId: 0,
      publisherNode: 'MasterNode',
      referencingSlots: [],
    },
  ],
} = {}) {
  return {
    channelKey,
    shortName,
    linIfChannelPath,
    linChannelPath,
    linTrcvChannelPath,
    commChannelPath,
    linSmChannelPath,
    linChannelId,
    commChannelId: 1,
    baudrate: 19200,
    mainFunctionPeriodMs: 10,
    role: 'MASTER',
    wakeupSupport: false,
    editable: true,
    readonlyReason: null,
    issues: [],
    frames,
    schedules,
  };
}

function parseCoverageDeliveredBswModules() {
  const coveragePath = resolve(process.cwd(), '../tools/python/src/autosar_tooling/coverage.py');
  const src = readFileSync(coveragePath, 'utf8');
  const groupsMatch = src.match(/GROUPS\s*:[^\n]*=\s*\[(.*?)\n\]/s);
  const mcalMatch = src.match(/MCAL\s*=\s*\[(.*?)\n\]/s);
  expect(groupsMatch, 'GROUPS block in coverage.py').not.toBeNull();
  expect(mcalMatch, 'MCAL block in coverage.py').not.toBeNull();
  const bswText = `${groupsMatch[1]}\n${mcalMatch[1]}`;
  return [...bswText.matchAll(/\bd\(\s*"([^"]+)"\s*,\s*"[^"]+"\s*\)/g)].map((m) => m[1]);
}

describe('#995/#1009 (1): delivered module parity with coverage.py, unique anchors, R24-11 memory order, and honest M4 config states', () => {
  test('DELIVERED_ARCH_MODULES matches coverage.py DELIVERED BSW/MCAL set exactly with complete metadata', () => {
    const coverageDelivered = parseCoverageDeliveredBswModules();
    const coverageSet = new Set(coverageDelivered);
    const uiSet = new Set(DELIVERED_ARCH_MODULES);

    expect(DELIVERED_ARCH_MODULES.length).toBe(uiSet.size);
    expect([...uiSet].sort()).toEqual([...coverageSet].sort());
    expect(Object.keys(ARCH_MODULE_META).sort()).toEqual([...uiSet].sort());
    expect(M4_ARCH_MODULES.has('MemAcc')).toBe(true);
    expect(M4_ARCH_MODULES.has('MemIf')).toBe(true);
    expect(ECUC_ROOT_M4_MODULES.has('MemAcc')).toBe(true);
  });

  test('renders unique delivered module anchors with Memory column in R24-11 order (NvM -> MemIf -> Fee -> MemAcc + Crc), Can/Lin/Fls in MCAL row, keeps CDD, and has no total count badge', () => {
    const coverageDelivered = parseCoverageDeliveredBswModules();
    expect(DELIVERED_ARCH_MODULES).toHaveLength(coverageDelivered.length);
    const projection = mockProjection({
      objects: DELIVERED_ARCH_MODULES.map((name) => makeModuleObject(name)),
    });
    const controller = mockController({ workspace: mockWorkspace(), projection });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));

    const allCards = [...view.container.querySelectorAll('.mod-card[data-mod]')];
    expect(DELIVERED_ARCH_MODULES).toHaveLength(38);
    expect(DELIVERED_ARCH_MODULES).toEqual(expect.arrayContaining(['E2E', 'FiM', 'Xcp']));
    expect(view.container.querySelector('.autra-page-header h1')).toBeTruthy();
    expect(view.container.querySelectorAll('.autra-section.arch-layer')).toHaveLength(5);
    expect(
      view.getByTestId('arch-module-scope-toggle').classList.contains('autra-filter-bar'),
    ).toBe(true);
    expect(
      view.container.querySelectorAll('.autra-btn-primary,.autra-btn-danger').length,
    ).toBeLessThanOrEqual(1);
    for (const card of allCards) expect(card.matches('button.autra-btn')).toBe(true);
    const modIds = allCards.map((el) => el.getAttribute('data-mod'));

    // Every data-mod is unique across the entire canvas (zero cross-layer duplication)
    expect(new Set(modIds).size).toBe(modIds.length);
    for (const id of DELIVERED_ARCH_MODULES) {
      const matches = view.container.querySelectorAll(`.mod-card[data-mod="${id}"]`);
      expect(matches, `unique anchor for ${id}`).toHaveLength(1);
    }

    // Memory column follows R24-11 layering order: NvM -> MemIf -> Fee -> MemAcc (+ Crc)
    const memoryCol = view.container.querySelector('.bsw-col-memory');
    const memoryIds = [...(memoryCol?.querySelectorAll('.mod-card[data-mod]') ?? [])].map((el) =>
      el.getAttribute('data-mod'),
    );
    expect(memoryIds).toEqual(['NvM', 'MemIf', 'Fee', 'MemAcc', 'Crc']);

    // MCAL shared bottom row holds exactly the 8 drivers including Can, Lin, Fls
    const mcalGrid = view.getByTestId('arch-mcal-grid');
    const mcalIds = [...mcalGrid.querySelectorAll('.mod-card[data-mod]')].map((el) =>
      el.getAttribute('data-mod'),
    );
    expect(mcalIds).toEqual(['Wdg', 'Gpt', 'Fls', 'Can', 'Lin', 'Dio', 'Adc', 'Pwm']);

    // MemIf and MemAcc are delivered (not M5 planned); CDD retains extension entry; no fixed total badge
    for (const id of ['MemIf', 'MemAcc']) {
      const card = view.container.querySelector(`.mod-card[data-mod="${id}"]`);
      expect(card?.classList.contains('planned')).toBe(false);
      expect(card?.textContent).not.toContain('M5');
    }
    expect(view.container.querySelector('.mod-card[data-mod="CDD"]')).not.toBeNull();
    expect(view.getByTestId('architecture-canvas').textContent).not.toMatch(/\b35\b/);
  });

  test('disabled DBC actions expose one focusable explanation and keep icons out of labels', () => {
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      disabled: true,
      actionReason: () => 'Import unavailable',
    });
    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller }),
      ),
    );
    const actions = [...view.container.querySelectorAll('.autra-page-actions button')];
    expect(actions).toHaveLength(3);
    for (const button of [
      ...actions,
      view.getByTestId('arch-guide-toggle'),
      view.getByTestId('arch-app-assembly-btn'),
    ]) {
      expect(button.querySelector('.autra-btn-icon > svg')).toBeTruthy();
      expect(button.querySelector('.autra-btn-label svg')).toBeNull();
    }
    const disabled = actions.filter((button) => button.disabled);
    expect(disabled).toHaveLength(2);
    for (const [index, button] of disabled.entries()) {
      const reason = index === 0 ? 'Import unavailable' : translate('shell.reason.backend');
      const trigger = button.closest('.disabled-tooltip-wrap');
      expect(trigger.dataset.disabledReason).toBe(reason);
      expect(trigger.tabIndex).toBe(0);
      act(() => trigger.focus());
      expect(document.activeElement).toBe(trigger);
      expect(button.closest('[title]')).toBeNull();
      expect(document.getElementById(button.getAttribute('aria-describedby'))?.textContent).toBe(
        reason,
      );
    }
  });

  test('CDD opens the help inspector with a neutral shared badge', () => {
    const controller = mockController({ workspace: mockWorkspace(), projection: mockProjection() });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="CDD"]'));
    expect(controller.setInspectorTab).toHaveBeenCalledWith('help');
    const [plannedModuleHelp] = controller.setPlannedModuleHelp.mock.lastCall;
    expect(plannedModuleHelp.name).toBe('CDD');
    view.rerender(
      React.createElement(ObjectInspector, {
        controller: {
          ...controller,
          inspectorTab: 'help',
          plannedModuleHelp,
          commands: [{ id: 'preview-changes' }],
        },
      }),
    );
    expect(
      view
        .getByText(translate('editor.arch.plannedTag'))
        .matches('.autra-badge[data-tone="neutral"]'),
    ).toBe(true);
  });

  test('Dio alone does NOT infer IoHwAb; unconfigured CanTrcv & IoHwAb use notConfigured with muted dot and zero plannedShort leftovers', () => {
    // Verify plannedShort.CanTrcv and plannedShort.IoHwAb are completely deleted in both locales
    for (const lang of ['zh-CN', 'en']) {
      expect(resources[lang].translation['editor.arch.plannedShort.CanTrcv']).toBeUndefined();
      expect(resources[lang].translation['editor.arch.plannedShort.IoHwAb']).toBeUndefined();
      expect(resources[lang].translation['editor.arch.plannedShort.MemIf']).toBeUndefined();
    }

    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const projection = mockProjection({
        objects: [makeModuleObject('Dio')],
      });
      const controller = mockController({ workspace: mockWorkspace(), projection });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));

      const dio = view.container.querySelector('.mod-card[data-mod="Dio"]');
      const ioHwAb = view.container.querySelector('.mod-card[data-mod="IoHwAb"]');
      const canTrcv = view.container.querySelector('.mod-card[data-mod="CanTrcv"]');

      expect(dio?.getAttribute('data-present')).toBe('true');
      expect(ioHwAb?.getAttribute('data-present')).toBe('false');
      expect(canTrcv?.getAttribute('data-present')).toBe('false');

      expect(ioHwAb?.textContent).toContain(translate('editor.arch.notConfigured'));
      expect(canTrcv?.textContent).toContain(translate('editor.arch.notConfigured'));
      expect(ioHwAb?.querySelector('.status-dot.muted')).not.toBeNull();
      expect(ioHwAb?.querySelector('.status-icon-ok')).toBeNull();
      expect(canTrcv?.querySelector('.status-dot.muted')).not.toBeNull();
      expect(canTrcv?.querySelector('.status-icon-ok')).toBeNull();
      cleanup();
    }
  });

  test('ExternalSdkSeamSection uses localized concise scope notice without internal prefix or hardware pass claim', () => {
    const controller = mockController({ workspace: mockWorkspace() });

    previewLanguage('zh-CN');
    const zhView = render(React.createElement(ExternalSdkSeamSection, { controller }));
    const zhText = zhView.getByTestId('external-sdk-boundary-notice').textContent ?? '';
    expect(zhText).toBe('仅检查目录、头文件和编译，未在实机运行');
    expect(zhText).not.toContain('诚实验证边界');
    expect(zhText).not.toContain('M5');
    expect(zhText).not.toContain('：：');
    cleanup();

    previewLanguage('en');
    const enView = render(React.createElement(ExternalSdkSeamSection, { controller }));
    const enText = enView.getByTestId('external-sdk-boundary-notice').textContent ?? '';
    expect(enText).toBe(
      'Checks cover folders, headers and compilation only, without hardware testing.',
    );
    expect(enText).not.toContain('Verification scope boundary');
    expect(enText).not.toContain('M5');
    expect(enText).not.toContain('：');
    expect(enText).not.toContain('::');
  });
});

describe('#995 (2): Four M4 dependency highlight paths (real evidence, broken segments, keyboard/mouse parity)', () => {
  const base = {
    demPresent: false,
    nvmPresent: false,
    crcPresent: false,
    feePresent: false,
    flsPresent: false,
    lsdurPresent: false,
    commPresent: true,
    canNmPresent: false,
    nmPresent: false,
    canTrcvPresent: false,
    canPresent: true,
  };

  test.each([
    [
      'Watchdog complete chain WdgM -> WdgIf -> Wdg (and reverse focus from Wdg, never Gpt)',
      {
        wdgMPresent: true,
        wdgIfPresent: true,
        wdgPresent: true,
        wdgMToWdgIf: true,
        wdgIfToWdg: true,
        gptPresent: true,
      },
      'Wdg',
      ['WdgM', 'WdgIf', 'Wdg'],
      [
        ['WdgM', 'WdgIf'],
        ['WdgIf', 'Wdg'],
      ],
      ['Gpt'],
    ],
    [
      'Watchdog missing WdgIf breaks chain (zero bridge WdgM -> Wdg)',
      {
        wdgMPresent: true,
        wdgIfPresent: false,
        wdgPresent: true,
        wdgMToWdgIf: false,
        wdgIfToWdg: false,
      },
      'WdgM',
      ['WdgM'],
      [],
      ['Wdg', 'WdgIf'],
    ],
    [
      'Gpt linked to Os via OsGptChannelRef highlights Os -> Gpt',
      { gptPresent: true, osGptLinked: true },
      'Gpt',
      ['Os', 'Gpt'],
      [['Os', 'Gpt']],
      ['Wdg'],
    ],
    [
      'Standalone Gpt without OsGptChannelRef does NOT infer OS timebase',
      { gptPresent: true, osGptLinked: false },
      'Gpt',
      ['Gpt'],
      [],
      ['Os'],
    ],
    [
      'I/O Adc branch highlights only mapped SWC -> RTE -> IoHwAb -> Adc (not Dio/Pwm or unmapped SWCs)',
      {
        ioHwAbPresent: true,
        dioPresent: true,
        adcPresent: true,
        pwmPresent: true,
        ioHwAbToDio: true,
        ioHwAbToAdc: true,
        ioHwAbToPwm: true,
        adcSwcIds: ['SWC_Sensor'],
        dioSwcIds: ['SWC_Other'],
      },
      'Adc',
      ['SWC_Sensor', 'RTE', 'IoHwAb', 'Adc'],
      [
        ['SWC_Sensor', 'RTE'],
        ['RTE', 'IoHwAb'],
        ['IoHwAb', 'Adc'],
      ],
      ['Dio', 'Pwm', 'SWC_Other'],
    ],
    [
      'I/O standalone Adc without IoHwAb stays isolated',
      { ioHwAbPresent: false, adcPresent: true, ioHwAbToAdc: false },
      'Adc',
      ['Adc'],
      [],
      ['IoHwAb', 'RTE', 'SWC_Sensor'],
    ],
    [
      'LIN without LinTrcv highlights Com -> PduR -> LinIf -> Lin (pure LIN omits CanIf)',
      {
        canPresent: false,
        canSmPresent: false,
        linPresent: true,
        linIfPresent: true,
        linTrcvPresent: false,
        comToPduRForLin: true,
        pduRToLinIf: true,
        linIfToLin: true,
        linIfToLinTrcv: false,
      },
      'LinIf',
      ['Com', 'PduR', 'LinIf', 'Lin'],
      [
        ['Com', 'PduR'],
        ['PduR', 'LinIf'],
        ['LinIf', 'Lin'],
      ],
      ['LinTrcv', 'CanIf', 'Can'],
    ],
    [
      'LIN missing PduR route only highlights verified downstream LinIf -> Lin + optional LinIf -> LinTrcv (never Lin -> LinTrcv)',
      {
        canPresent: false,
        canSmPresent: false,
        linPresent: true,
        linIfPresent: true,
        linTrcvPresent: true,
        comToPduRForLin: false,
        pduRToLinIf: false,
        linIfToLin: true,
        linIfToLinTrcv: true,
      },
      'LinIf',
      ['LinIf', 'Lin', 'LinTrcv'],
      [
        ['LinIf', 'Lin'],
        ['LinIf', 'LinTrcv'],
      ],
      ['Com', 'PduR', 'CanIf'],
    ],
    [
      'LIN management path LinSM highlights ComM -> LinSM -> LinIf and LinSM -> BswM',
      {
        canPresent: false,
        canSmPresent: false,
        commPresent: true,
        linSmPresent: true,
        linIfPresent: true,
        commToLinSm: true,
        linSmToLinIf: true,
        linSmToBswM: true,
      },
      'LinSM',
      ['ComM', 'LinSM', 'LinIf', 'BswM'],
      [
        ['ComM', 'LinSM'],
        ['LinSM', 'LinIf'],
        ['LinSM', 'BswM'],
      ],
      ['CanSM', 'CanIf'],
    ],
    [
      'CAN/LIN coexistence preserves CanNm -> CanIf direct edge while ComM links both',
      {
        canPresent: true,
        canSmPresent: true,
        canNmPresent: true,
        nmPresent: true,
        commPresent: true,
        linSmPresent: true,
        linIfPresent: true,
        commToLinSm: true,
        linSmToLinIf: true,
      },
      'CanNm',
      ['CanNm', 'CanIf', 'Can', 'VHOST', 'Nm', 'ComM', 'BswM', 'EcuM'],
      [
        ['CanNm', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
        ['ComM', 'Nm'],
        ['Nm', 'CanNm'],
        ['ComM', 'BswM'],
        ['BswM', 'EcuM'],
      ],
      ['LinIf', 'PduR'],
    ],
  ])('%s', (_label, overrides, origin, expectedNodes, expectedEdges, forbiddenNodes) => {
    const paths = buildArchitecturePaths(['SWC_Sensor', 'SWC_Other'], { ...base, ...overrides });
    const spec = paths[origin];
    expect(spec).toBeDefined();
    expect(spec.nodes).toEqual(expectedNodes);
    expect(spec.edges).toEqual(expectedEdges);
    for (const forbidden of forbiddenNodes) {
      expect(spec.nodes).not.toContain(forbidden);
    }
  });

  test('ArchitectureCanvas extracts real ECUC references for Watchdog/Gpt/IoHwAb and supports keyboard focus + mouse leave parity + fingerprint reset', () => {
    const wdgM = makeModuleObject('WdgM');
    const wdgMDev = makeContainer(
      'wdgm-dev',
      wdgM.objectId,
      '/Config/WdgM/Dev0',
      '/AUTOSAR/EcucDefs/WdgM/WdgMGeneral/WdgMWatchdog',
    );
    const wdgIf = makeModuleObject('WdgIf');
    const wdgIfDev = makeContainer(
      'wdgif-dev',
      wdgIf.objectId,
      '/Config/WdgIf/Dev0',
      '/AUTOSAR/EcucDefs/WdgIf/WdgIfDevice',
    );
    const wdg = makeModuleObject('Wdg');
    const wdgSet = makeContainer(
      'wdg-set',
      wdg.objectId,
      '/Config/Wdg/Settings0',
      '/AUTOSAR/EcucDefs/Wdg/WdgSettingsConfig',
    );
    const os = makeModuleObject('Os');
    const osDrv = makeContainer(
      'os-drv',
      os.objectId,
      '/Config/Os/Counter0',
      '/AUTOSAR/EcucDefs/Os/OsCounter',
    );
    const gpt = makeModuleObject('Gpt');
    const gptCh = makeContainer(
      'gpt-ch0',
      gpt.objectId,
      '/Config/Gpt/Ch0',
      '/AUTOSAR/EcucDefs/Gpt/GptChannelConfigSet/GptChannelConfiguration',
    );
    const ioHwAb = makeModuleObject('IoHwAb');
    const ioAna = makeContainer(
      'io-ana0',
      ioHwAb.objectId,
      '/Config/IoHwAb/Ana0',
      '/AUTOSAR/EcucDefs/IoHwAb/IoHwAbConfigSet/IoHwAbAnalogSignal',
    );
    const adc = makeModuleObject('Adc');
    const adcGrp = makeContainer(
      'adc-grp0',
      adc.objectId,
      '/Config/Adc/Grp0',
      '/AUTOSAR/EcucDefs/Adc/AdcConfigSet/AdcHwUnit/AdcGroup',
    );
    const swc = {
      objectId: 'swc-sensor',
      parentId: null,
      sourceId: 's1',
      path: '/Swc/SensorSwc',
      shortName: 'SensorSwc',
      kind: 'APPLICATION-SW-COMPONENT-TYPE',
      definitionId: 'APPLICATION-SW-COMPONENT-TYPE',
      writable: true,
      reason: null,
    };
    const swcPort = {
      objectId: 'swc-port-adc',
      parentId: 'swc-sensor',
      sourceId: 's1',
      path: '/Swc/SensorSwc/BatVoltage',
      shortName: 'BatVoltage',
      kind: 'R-PORT-PROTOTYPE',
      definitionId: 'R-PORT-PROTOTYPE',
      writable: true,
      reason: null,
    };

    const projection = mockProjection({
      inputFingerprint: 'fp:m4-1',
      objects: [
        wdgM,
        wdgMDev,
        wdgIf,
        wdgIfDev,
        wdg,
        wdgSet,
        os,
        osDrv,
        gpt,
        gptCh,
        ioHwAb,
        ioAna,
        adc,
        adcGrp,
        swc,
        swcPort,
      ],
      fields: [
        makeRefField(
          'f1',
          wdgMDev.objectId,
          'WdgMWatchdogDeviceRef',
          wdgIfDev.objectId,
          wdgIfDev.path,
        ),
        makeRefField('f2', wdgIfDev.objectId, 'WdgIfDriverRef', wdgSet.objectId, wdgSet.path),
        makeRefField('f3', osDrv.objectId, 'OsGptChannelRef', gptCh.objectId, gptCh.path),
        makeRefField('f4', ioAna.objectId, 'IoHwAbAdcGroupRef', adcGrp.objectId, adcGrp.path),
        makeStringField('f5', ioAna.objectId, 'IoHwAbRtePortName', 'BatVoltage'),
      ],
    });

    const controller = mockController({ workspace: mockWorkspace(), projection });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));

    // Keyboard focus on Wdg highlights WdgM -> WdgIf -> Wdg
    const wdgCard = view.container.querySelector('.mod-card[data-mod="Wdg"]');
    fireEvent.focus(wdgCard);
    expect(view.container.querySelector('[data-edge="WdgM->WdgIf"]')).not.toBeNull();
    expect(view.container.querySelector('[data-edge="WdgIf->Wdg"]')).not.toBeNull();

    // Mouse enter + leave while still focused keeps highlight until blur
    fireEvent.mouseEnter(wdgCard);
    fireEvent.mouseLeave(wdgCard);
    expect(wdgCard.classList.contains('path-origin')).toBe(true);
    fireEvent.blur(wdgCard);
    expect(wdgCard.classList.contains('path-origin')).toBe(false);
    expect(view.container.querySelector('[data-edge="WdgIf->Wdg"]')).toBeNull();

    // Focus Adc highlights SWC_Sensor -> RTE -> IoHwAb -> Adc
    const adcCard = view.container.querySelector('.mod-card[data-mod="Adc"]');
    fireEvent.focus(adcCard);
    expect(view.container.querySelector('[data-edge="SWC_SensorSwc->RTE"]')).not.toBeNull();
    expect(view.container.querySelector('[data-edge="RTE->IoHwAb"]')).not.toBeNull();
    expect(view.container.querySelector('[data-edge="IoHwAb->Adc"]')).not.toBeNull();

    // Project fingerprint change clears active highlight & connectors cleanly
    const nextController = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection({ inputFingerprint: 'fp:m4-2', objects: [] }),
    });
    view.rerender(React.createElement(ArchitectureCanvas, { controller: nextController }));
    expect(view.container.querySelector('.arch-svg-overlay path')).toBeNull();
  });
});

describe('#995/#1009 (3): Shared target resolver for M4 ECUC/LIN modules (including MemAcc), Ctrl+P ranking/revalidation, and LIN fixes', () => {
  const m4Modules = [
    'EcuM',
    'WdgM',
    'WdgIf',
    'Wdg',
    'Gpt',
    'MemAcc',
    'IoHwAb',
    'Dio',
    'Adc',
    'Pwm',
    'CanTrcv',
    'Lin',
    'LinIf',
    'LinTrcv',
    'LinSM',
  ];

  test('all M4 ECUC/LIN modules including MemAcc resolve identically between ArchitectureCanvas cards and Ctrl+P quick open', () => {
    const objects = m4Modules.map((name) => makeModuleObject(name));
    const singleLinChannel = makeLinChannel();
    const linProjection = { workspaceRevision: 3, channels: [singleLinChannel] };
    const projection = mockProjection({ objects });

    const quickItems = buildQuickOpenItems(projection, null, [], null, linProjection, 'ready');

    const cardController = mockController({
      workspace: mockWorkspace(),
      projection,
      linProjection,
      linProjectionStatus: 'ready',
      treeFilter: 'stale-filter',
    });
    const view = render(React.createElement(ArchitectureCanvas, { controller: cardController }));

    for (const modId of m4Modules) {
      vi.clearAllMocks();
      cardController.treeFilter = 'stale-filter';
      fireEvent.click(view.container.querySelector(`.mod-card[data-mod="${modId}"]`));

      const quickController = mockController({
        workspace: mockWorkspace(),
        projection,
        linProjection,
        linProjectionStatus: 'ready',
        treeFilter: 'stale-filter',
      });
      const quickModItem = quickItems.find(
        (item) => item.kind === 'module' && item.moduleId === modId,
      );
      expect(quickModItem, `Ctrl+P item for ${modId}`).toBeDefined();
      const target = resolveModuleNavigation(
        { moduleId: quickModItem.moduleId },
        { projection, linProjection, linProjectionStatus: 'ready' },
      );
      executeModuleNavigation(quickController, target, { translate });

      if (['Lin', 'LinIf', 'LinTrcv', 'LinSM'].includes(modId)) {
        const expectedSubTab = modId === 'LinSM' ? 'schedules' : 'frames';
        const expectedFocus = {
          linChannelPath: singleLinChannel.linIfChannelPath,
          linSubTab: expectedSubTab,
        };
        expect(cardController.focusCommunication).toHaveBeenCalledWith(expectedFocus);
        expect(quickController.focusCommunication).toHaveBeenCalledWith(expectedFocus);
      } else if (
        ['EcuM', 'WdgM', 'WdgIf', 'Wdg', 'Gpt', 'IoHwAb', 'Dio', 'Adc', 'Pwm'].includes(modId)
      ) {
        expect(cardController.focusSystemIo).toHaveBeenCalledWith({ moduleId: modId });
        expect(quickController.focusSystemIo).toHaveBeenCalledWith({ moduleId: modId });
        expect(cardController.focusCommunication).not.toHaveBeenCalled();
        expect(cardController.openDocument).not.toHaveBeenCalledWith({ kind: 'scheduling' });
      } else {
        const expectedId = `mod-${modId.toLowerCase()}`;
        expect(cardController.setTreeFilter).toHaveBeenCalledWith('');
        expect(cardController.selectObject).toHaveBeenCalledWith(expectedId);
        expect(quickController.setTreeFilter).toHaveBeenCalledWith('');
        expect(quickController.selectObject).toHaveBeenCalledWith(expectedId);
        // CanTrcv & MemAcc never jump to communication NM or scheduling tasks
        expect(cardController.focusCommunication).not.toHaveBeenCalled();
        expect(cardController.openDocument).not.toHaveBeenCalledWith({ kind: 'scheduling' });
      }
    }
  });

  test('Quick Open ranks exact module names before prefixes (Wdg < WdgM, Lin < LinIf), supports ZH/EN aliases, and deduplicates paths', () => {
    const ch0 = makeLinChannel({ shortName: 'LinBody', linChannelId: 0 });
    const linProjection = { workspaceRevision: 5, channels: [ch0] };
    const projection = mockProjection({
      objects: ['Wdg', 'WdgM', 'WdgIf', 'Lin', 'LinIf', 'LinSM', 'LinTrcv'].map((n) =>
        makeModuleObject(n),
      ),
    });

    const items = buildQuickOpenItems(projection, null, [], null, linProjection, 'ready');

    const wdgHits = filterQuickOpenItems(items, 'Wdg');
    expect(wdgHits.modules[0]?.moduleId).toBe('Wdg');
    expect(wdgHits.modules.map((m) => m.moduleId)).toEqual(
      expect.arrayContaining(['Wdg', 'WdgM', 'WdgIf']),
    );

    const linHits = filterQuickOpenItems(items, 'Lin');
    expect(linHits.modules[0]?.moduleId).toBe('Lin');
    expect(linHits.modules.map((m) => m.moduleId)).toEqual(
      expect.arrayContaining(['Lin', 'LinIf', 'LinSM', 'LinTrcv']),
    );

    // Bilingual aliases
    expect(filterQuickOpenItems(items, '看门狗').modules.map((m) => m.moduleId)).toEqual(
      expect.arrayContaining(['WdgM', 'WdgIf', 'Wdg']),
    );
    expect(filterQuickOpenItems(items, 'watchdog').modules.map((m) => m.moduleId)).toEqual(
      expect.arrayContaining(['WdgM', 'WdgIf', 'Wdg']),
    );
    expect(filterQuickOpenItems(items, '调度表').lin.some((i) => i.kind === 'lin-schedule')).toBe(
      true,
    );
    expect(filterQuickOpenItems(items, 'schedule').lin.some((i) => i.kind === 'lin-schedule')).toBe(
      true,
    );

    // English Ctrl+P subtitle for Os/EcuM/BswM/Det/Dem must include System (never bare "Watchdog")
    previewLanguage('en');
    for (const sysMod of ['Os', 'EcuM', 'BswM', 'Det', 'Dem', 'WdgM', 'WdgIf']) {
      const entry = items.find((i) => i.kind === 'module' && i.moduleId === sysMod);
      expect(entry, `Ctrl+P entry for ${sysMod}`).toBeDefined();
      const subtitle = translate(entry.subtitleKey);
      expect(subtitle).toContain('System');
      expect(subtitle).not.toBe('Watchdog');
    }
  });

  test('unconfigured ECUC-root module opens configuration with old selection cleared and shows unconfigured banner (never planned help)', () => {
    const projection = mockProjection({ objects: [makeModuleObject('Os')] });
    const controller = mockController({ workspace: mockWorkspace(), projection });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));

    fireEvent.click(view.container.querySelector('.mod-card[data-mod="MemAcc"]'));
    expect(controller.clearActiveObject).toHaveBeenCalledTimes(1);
    expect(controller.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'MemAcc',
        reason: 'notConfigured',
      },
    });
    expect(controller.setUnconfiguredModuleHint).not.toHaveBeenCalled();
    expect(controller.setPlannedModuleHelp).not.toHaveBeenCalled();
    cleanup();

    // Verify ConfigurationDocument renders the unconfigured banner when activeObjectId is null
    previewLanguage('en');
    const cfgController = mockController({
      workspace: mockWorkspace(),
      projection,
      activeObjectId: null,
      unconfiguredModuleHint: { moduleId: 'MemAcc', reason: 'notConfigured' },
    });
    const cfgView = render(
      React.createElement(ConfigurationDocument, { controller: cfgController }),
    );
    const banner = cfgView.getByTestId('unconfigured-module-banner');
    expect(banner.textContent).toContain('MemAcc');
  });

  test('LIN loading does not treat as empty; stale target shows warning with zero navigation; multi-channel picker requires explicit selection', () => {
    const ch0 = makeLinChannel({
      shortName: 'LinBody',
      linChannelId: 0,
      linIfChannelPath: '/Config/LinIf/LinBody',
      linChannelPath: '/Config/Lin/LinBody',
      linTrcvChannelPath: '/Config/LinTrcv/TrcvBody',
      linSmChannelPath: '/Config/LinSM/SmBody',
    });
    const ch1 = makeLinChannel({
      shortName: 'LinSeat',
      linChannelId: 1,
      linIfChannelPath: '/Config/LinIf/LinSeat',
      linChannelPath: '/Config/Lin/LinSeat',
      linTrcvChannelPath: null, // No LinTrcv on ch1!
      linSmChannelPath: '/Config/LinSM/SmSeat',
    });
    const linProjection = { workspaceRevision: 4, channels: [ch0, ch1] };
    const projection = mockProjection({
      objects: ['Lin', 'LinIf', 'LinTrcv', 'LinSM'].map((n) => makeModuleObject(n)),
    });

    // 1. Loading projection -> zero navigation, info notice
    const loadingTarget = resolveModuleNavigation(
      { moduleId: 'LinIf' },
      { projection, linProjection: null, linProjectionStatus: 'loading' },
    );
    expect(loadingTarget.kind).toBe('loading-notice');

    // 2. Stale LIN schedule path -> stale-notice, zero navigation
    const staleTarget = resolveLinChannelTarget(
      '/Config/LinIf/DeletedChannel',
      '/Config/LinIf/DeletedChannel/Sched',
      'schedules',
      { projection, linProjection, linProjectionStatus: 'ready' },
      'Sched',
    );
    expect(staleTarget.kind).toBe('stale-notice');

    // 3. LinTrcv only matches ch0 (single channel with linTrcvChannelPath) -> direct navigation!
    const trcvTarget = resolveModuleNavigation(
      { moduleId: 'LinTrcv' },
      { projection, linProjection, linProjectionStatus: 'ready' },
    );
    expect(trcvTarget).toEqual({
      kind: 'focus-communication',
      focus: { linChannelPath: ch0.linIfChannelPath, linSubTab: 'frames' },
      useFocusAction: true,
    });

    // 4. LinIf matches 2 channels -> ZERO navigation before selection, searchable picker, single navigation on click
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      linProjection,
      linProjectionStatus: 'ready',
    });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="LinIf"]'));
    expect(controller.focusCommunication).not.toHaveBeenCalled();

    const pickerList = view.getByTestId('lin-channel-picker-list');
    expect(pickerList.querySelectorAll('button')).toHaveLength(2);

    // Cancel picker -> zero navigation
    fireEvent.click(
      within(view.getByRole('dialog')).getByRole('button', { name: translate('action.cancel') }),
    );
    expect(controller.focusCommunication).not.toHaveBeenCalled();

    // Open again, filter for "Seat", click -> navigates ONCE to ch1
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="LinIf"]'));
    fireEvent.change(view.getByTestId('lin-channel-picker-search'), { target: { value: 'Seat' } });
    const filteredBtns = view.getByTestId('lin-channel-picker-list').querySelectorAll('button');
    expect(filteredBtns).toHaveLength(1);
    fireEvent.click(filteredBtns[0]);
    expect(controller.focusCommunication).toHaveBeenCalledTimes(1);
    expect(controller.focusCommunication).toHaveBeenCalledWith({
      linChannelPath: ch1.linIfChannelPath,
      linSubTab: 'frames',
    });
  });

  test('CommunicationView explicit LIN mismatch never falls back to first CAN/LIN channel', () => {
    const ch0 = makeLinChannel({ shortName: 'LinBody', linIfChannelPath: '/Config/LinIf/LinBody' });
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection({ objects: [makeModuleObject('Can'), makeModuleObject('LinIf')] }),
      linProjection: { workspaceRevision: 2, channels: [ch0] },
      linProjectionStatus: 'ready',
      commFocus: {
        requestId: 1,
        linChannelPath: '/Config/LinIf/DoesNotExist',
        linSubTab: 'frames',
      },
    });
    const view = render(React.createElement(CommunicationView, { controller }));
    expect(view.getByTestId('comm-lin-missing')).toBeTruthy();
    expect(view.queryByTestId('lin-channel-pane-LinBody')).toBeNull();
  });

  test('LinChannelPane responds to repeated same-channel focus (frames->schedules, multi-table picker, Table A->B, and unapplied edit guard)', () => {
    const chPath = '/Config/LinIf/LinBody';
    const schedA = makeLinSchedule('SchedA', `${chPath}/SchedA`, 1, false);
    const schedB = makeLinSchedule('SchedB', `${chPath}/SchedB`, 2, false);
    const channel = makeLinChannel({
      shortName: 'LinBody',
      linIfChannelPath: chPath,
      schedules: [makeLinSchedule('NULL_SCHEDULE', `${chPath}/Null`, 0, true), schedA, schedB],
    });
    const controller = mockController({ workspace: mockWorkspace(), projection: mockProjection() });

    // Start on frames
    const view = render(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'frames',
        initialSchedulePath: null,
        focusRequestId: 1,
      }),
    );
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();

    // Re-focus same channel to schedules WITHOUT explicit table -> shows multi-table picker (does not treat first table as matched)
    view.rerender(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'schedules',
        initialSchedulePath: null,
        focusRequestId: 2,
      }),
    );
    expect(view.getByTestId('lin-schedule-picker')).toBeTruthy();

    // Pick Table A explicitly via focus request -> opens Table A
    view.rerender(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'schedules',
        initialSchedulePath: schedA.path,
        focusRequestId: 3,
      }),
    );
    expect(view.queryByTestId('lin-schedule-picker')).toBeNull();
    expect(view.container.textContent).toContain('SchedA');

    // Jump from Table A to Table B on same channel -> switches to Table B!
    view.rerender(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'schedules',
        initialSchedulePath: schedB.path,
        focusRequestId: 4,
      }),
    );
    expect(view.container.textContent).toContain('SchedB');

    // Unapplied changes block switching away and display guard notice
    const dirtyController = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      unapplied: true,
    });
    view.rerender(
      React.createElement(LinChannelPane, {
        controller: dirtyController,
        channel,
        initialSubTab: 'frames',
        initialSchedulePath: null,
        focusRequestId: 5,
      }),
    );
    expect(view.getByTestId('lin-schedule-guard-notice')).toBeTruthy();
    expect(view.queryByTestId('lin-frames-tab')).toBeNull();
  });

  test('resolveLinChannelTarget validates LIN frames and LinChannelPane handles direct frame focus, search reset, same-channel re-focus, and unsaved draft guard', () => {
    const chPath = '/Config/LinIf/LinBody';
    const frameA = {
      path: `${chPath}/BodyCmdFrame`,
      shortName: 'BodyCmdFrame',
      frameId: 0x10,
      pid: 0x50,
      frameType: 'UNCONDITIONAL',
      isDiagnostic: false,
      direction: 'TX',
      length: 4,
      checksumModel: 'ENHANCED',
      pduRef: '/Config/EcuC/Pdu_BodyCmdFrame',
      pduResolved: true,
      txPduId: 0,
      publisherNode: 'BodyMaster',
      referencingSlots: [],
    };
    const frameB = {
      path: `${chPath}/MirrorControlFrame`,
      shortName: 'MirrorControlFrame',
      frameId: 0x12,
      pid: 0x52,
      frameType: 'UNCONDITIONAL',
      isDiagnostic: false,
      direction: 'TX',
      length: 2,
      checksumModel: 'ENHANCED',
      pduRef: '/Config/EcuC/Pdu_MirrorControlFrame',
      pduResolved: true,
      txPduId: 1,
      publisherNode: 'BodyMaster',
      referencingSlots: [],
    };
    const frameC = {
      path: `${chPath}/WindowStatusFrame`,
      shortName: 'WindowStatusFrame',
      frameId: 0x11,
      pid: 0x11,
      frameType: 'UNCONDITIONAL',
      isDiagnostic: false,
      direction: 'RX',
      length: 4,
      checksumModel: 'ENHANCED',
      pduRef: '/Config/EcuC/Pdu_WindowStatusFrame',
      pduResolved: true,
      txPduId: null,
      publisherNode: 'DoorSlaveFL',
      referencingSlots: [],
    };
    const channel = makeLinChannel({
      shortName: 'LinBody',
      linIfChannelPath: chPath,
      frames: [frameA, frameB, frameC],
    });
    const linProjection = { workspaceRevision: 5, channels: [channel] };
    const navCtx = { projection: mockProjection(), linProjection, linProjectionStatus: 'ready' };

    // Valid LIN frame resolves to focus-communication with linFramePath & frames sub-tab
    expect(
      resolveLinChannelTarget(chPath, null, 'frames', navCtx, frameB.shortName, frameB.path),
    ).toEqual({
      kind: 'focus-communication',
      focus: {
        linChannelPath: chPath,
        linSubTab: 'frames',
        linFramePath: frameB.path,
      },
      useFocusAction: true,
    });

    // Missing/stale LIN frame returns stale-notice with zero navigation
    expect(
      resolveLinChannelTarget(chPath, null, 'frames', navCtx, 'DeletedFrame', `${chPath}/Deleted`),
    ).toEqual({
      kind: 'stale-notice',
      targetName: 'DeletedFrame',
    });

    const controller = mockController({ workspace: mockWorkspace(), projection: mockProjection() });

    // 1. Mount directly focused on frameB (not first frameA)
    const view = render(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'frames',
        initialFramePath: frameB.path,
        initialSchedulePath: null,
        focusRequestId: 1,
      }),
    );
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
    expect(
      view.getByTestId('lin-frame-row-MirrorControlFrame').classList.contains('is-selected'),
    ).toBe(true);

    // 2. Apply a frame search hiding frameC, then jump to frameC -> clears filter, selects & scrolls frameC
    fireEvent.change(view.getByTestId('lin-frame-search'), { target: { value: 'BodyCmd' } });
    expect(view.queryByTestId('lin-frame-row-WindowStatusFrame')).toBeNull();

    view.rerender(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'frames',
        initialFramePath: frameC.path,
        initialSchedulePath: null,
        focusRequestId: 2,
      }),
    );
    expect(view.getByTestId('lin-frame-search').value).toBe('');
    const rowC = view.getByTestId('lin-frame-row-WindowStatusFrame');
    expect(rowC.classList.contains('is-selected')).toBe(true);

    // 3. Re-focusing the same frame with a fresh focusRequestId scrolls the row again
    const scrollSpy = vi.fn();
    rowC.scrollIntoView = scrollSpy;
    view.rerender(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'frames',
        initialFramePath: frameC.path,
        initialSchedulePath: null,
        focusRequestId: 3,
      }),
    );
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // 4. Switch to schedules tab, then jump to frameA -> activates frames tab and selects frameA
    fireEvent.click(view.getByTestId('lin-subtab-schedules'));
    expect(view.getByTestId('lin-schedules-tab')).toBeTruthy();
    view.rerender(
      React.createElement(LinChannelPane, {
        controller,
        channel,
        initialSubTab: 'frames',
        initialFramePath: frameA.path,
        initialSchedulePath: null,
        focusRequestId: 4,
      }),
    );
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
    expect(view.getByTestId('lin-frame-row-BodyCmdFrame').classList.contains('is-selected')).toBe(
      true,
    );

    // 5. Unapplied draft blocks switching to another frame and shows guard notice
    const dirtyController = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      unapplied: true,
    });
    view.rerender(
      React.createElement(LinChannelPane, {
        controller: dirtyController,
        channel,
        initialSubTab: 'frames',
        initialFramePath: frameB.path,
        initialSchedulePath: null,
        focusRequestId: 5,
      }),
    );
    expect(view.getByTestId('lin-schedule-guard-notice')).toBeTruthy();
    expect(view.getByTestId('lin-frame-row-BodyCmdFrame').classList.contains('is-selected')).toBe(
      true,
    );
  });
});

describe('#1009 (4): MemAcc projection, bilingual metrics, honest notConfigured state, Ctrl+P navigation, and R24-11 storage paths', () => {
  test('MemAcc shows honest notConfigured state when absent even if NvM/MemIf/Fee/Fls & persistence plan exist, and navigates to unconfigured banner on click or Ctrl+P', () => {
    const projection = mockProjection({
      objects: ['NvM', 'MemIf', 'Fee', 'Fls'].map((name) => makeModuleObject(name)),
    });
    const inspection = {
      profile: 'singlecore-ecu-v1',
      diagnostics: [],
      description: {
        sources: [],
        signals: [],
        schedule: { entities: [] },
        persistence: { blocks: 1 },
      },
    };

    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const controller = mockController({
        workspace: mockWorkspace(),
        projection,
        integrationInspection: inspection,
      });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));
      const memAccCard = view.container.querySelector('.mod-card[data-mod="MemAcc"]');
      expect(memAccCard).not.toBeNull();
      expect(memAccCard?.getAttribute('data-present')).toBe('false');
      expect(memAccCard?.getAttribute('data-config-state')).toBe('unconfigured');
      expect(memAccCard?.classList.contains('planned')).toBe(false);
      expect(memAccCard?.classList.contains('is-unconfigured')).toBe(true);
      expect(memAccCard?.querySelector('.status-dot.muted')).not.toBeNull();
      expect(memAccCard?.querySelector('.status-icon-ok')).toBeNull();
      expect(memAccCard?.textContent).toContain(translate('editor.arch.notConfigured'));

      fireEvent.click(memAccCard);
      expect(controller.clearActiveObject).toHaveBeenCalledTimes(1);
      expect(controller.clearActiveObject).toHaveBeenCalledWith({
        unconfiguredModuleHint: {
          moduleId: 'MemAcc',
          reason: 'notConfigured',
        },
      });
      expect(controller.setUnconfiguredModuleHint).not.toHaveBeenCalled();
      expect(controller.openDocument).not.toHaveBeenCalledWith({ kind: 'diagnostics' });
      cleanup();
    }

    // Ctrl+P finds MemAcc as unconfigured and uses the shared target resolver
    const items = buildQuickOpenItems(projection, inspection, [], null);
    const hits = filterQuickOpenItems(items, 'MemAcc');
    expect(hits.modules[0]?.moduleId).toBe('MemAcc');
    expect(hits.modules[0]?.configState).toBe('unconfigured');
    const resolved = resolveModuleNavigation(
      { moduleId: 'MemAcc' },
      { projection, linProjection: null },
    );
    expect(resolved).toEqual({
      kind: 'unconfigured',
      hint: { moduleId: 'MemAcc', reason: 'notConfigured' },
    });
  });

  test('MemAcc shows configured address area & sub-area counts in both locales and routes card click & Ctrl+P to ECUC object', () => {
    const memAccMod = makeModuleObject('MemAcc');
    const area0 = makeContainer(
      'memacc-area-0',
      memAccMod.objectId,
      '/Config/MemAcc/Area0',
      '/AUTOSAR/EcucDefs/MemAcc/MemAccAddressAreaConfiguration',
      'Area0',
    );
    const area1 = makeContainer(
      'memacc-area-1',
      memAccMod.objectId,
      '/Config/MemAcc/Area1',
      '/AUTOSAR/EcucDefs/MemAcc/MemAccAddressAreaConfiguration',
      'Area1',
    );
    const sub0 = makeContainer(
      'memacc-sub-0',
      area0.objectId,
      '/Config/MemAcc/Area0/Sub0',
      '/AUTOSAR/EcucDefs/MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration',
      'Sub0',
    );
    const sub1 = makeContainer(
      'memacc-sub-1',
      area0.objectId,
      '/Config/MemAcc/Area0/Sub1',
      '/AUTOSAR/EcucDefs/MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration',
      'Sub1',
    );
    const sub2 = makeContainer(
      'memacc-sub-2',
      area1.objectId,
      '/Config/MemAcc/Area1/Sub2',
      '/AUTOSAR/EcucDefs/MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration',
      'Sub2',
    );

    // 1. With areas + sub-areas
    const fullProj = mockProjection({ objects: [memAccMod, area0, area1, sub0, sub1, sub2] });
    for (const [lang, expectedText] of [
      ['zh-CN', '2 区域 · 3 子区域'],
      ['en', '2 area · 3 sub'],
    ]) {
      previewLanguage(lang);
      const controller = mockController({
        workspace: mockWorkspace(),
        projection: fullProj,
        treeFilter: 'old-filter',
      });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));
      const card = view.container.querySelector('.mod-card[data-mod="MemAcc"]');
      expect(card?.getAttribute('data-present')).toBe('true');
      expect(card?.getAttribute('data-role')).toBe('teal');
      expect(card?.querySelector('.status-icon-ok')).not.toBeNull();
      expect(card?.textContent).toContain(expectedText);

      fireEvent.click(card);
      expect(controller.setTreeFilter).toHaveBeenCalledWith('');
      expect(controller.selectObject).toHaveBeenCalledWith(memAccMod.objectId);
      cleanup();
    }

    // 2. With address areas only (0 sub-areas)
    const areaOnlyProj = mockProjection({ objects: [memAccMod, area0] });
    for (const [lang, expectedText] of [
      ['zh-CN', '1 地址区域'],
      ['en', '1 address area'],
    ]) {
      previewLanguage(lang);
      const view = render(
        React.createElement(ArchitectureCanvas, {
          controller: mockController({ workspace: mockWorkspace(), projection: areaOnlyProj }),
        }),
      );
      expect(view.container.querySelector('.mod-card[data-mod="MemAcc"]')?.textContent).toContain(
        expectedText,
      );
      cleanup();
    }

    // 3. Ctrl+P bilingual alias search resolves to MemAcc ECUC object
    const items = buildQuickOpenItems(fullProj, null, [], null);
    for (const query of ['MemAcc', 'memory access', '地址区域']) {
      const hits = filterQuickOpenItems(items, query);
      expect(
        hits.modules.some((m) => m.moduleId === 'MemAcc' && m.configState === 'configured'),
        `Ctrl+P query "${query}"`,
      ).toBe(true);
    }
    expect(
      resolveModuleNavigation(
        { moduleId: 'MemAcc' },
        { projection: fullProj, linProjection: null },
      ),
    ).toEqual({
      kind: 'select-object',
      objectId: memAccMod.objectId,
      clearTreeFilter: true,
    });
  });

  test('R24-11 five-layer storage paths route NvM -> MemIf -> Fee -> MemAcc -> Fls -> VHOST and keep standalone MemAcc honest', () => {
    const base = {
      demPresent: true,
      nvmPresent: true,
      crcPresent: true,
      memIfPresent: true,
      feePresent: true,
      memAccPresent: true,
      flsPresent: true,
      lsdurPresent: false,
      commPresent: false,
      canNmPresent: false,
      nmPresent: false,
      canTrcvPresent: false,
      canPresent: false,
    };

    // Full five-layer R24-11 chain
    const full = buildArchitecturePaths([], base);
    for (const origin of ['NvM', 'MemIf', 'Fee', 'MemAcc', 'Fls']) {
      expect(full[origin]?.edges, `full chain from ${origin}`).toEqual(
        expect.arrayContaining([
          ['NvM', 'MemIf'],
          ['MemIf', 'Fee'],
          ['Fee', 'MemAcc'],
          ['MemAcc', 'Fls'],
          ['Fls', 'VHOST'],
          ['NvM', 'Crc'],
        ]),
      );
    }
    expect(full.MemIf.labelKey).toBe('editor.arch.flow.MemIf');
    expect(full.MemAcc.labelKey).toBe('editor.arch.flow.MemAcc');

    // Without MemAcc -> Fee -> Fls direct edge, no MemAcc path
    const noMemAcc = buildArchitecturePaths([], { ...base, memAccPresent: false });
    expect(noMemAcc.MemAcc).toBeUndefined();
    expect(noMemAcc.Fee.edges).toContainEqual(['Fee', 'Fls']);
    expect(noMemAcc.Fee.nodes).not.toContain('MemAcc');

    // Standalone MemAcc without Fee or Fls -> honest isolated node
    const standalone = buildArchitecturePaths([], {
      ...base,
      demPresent: false,
      nvmPresent: false,
      crcPresent: false,
      memIfPresent: false,
      feePresent: false,
      flsPresent: false,
      memAccPresent: true,
    });
    expect(standalone.MemAcc).toEqual({
      labelKey: 'editor.arch.flow.MemAccStandalone',
      nodes: ['MemAcc'],
      edges: [],
    });

    // MemAcc + Fls without Fee
    const memAccFls = buildArchitecturePaths([], {
      ...base,
      demPresent: false,
      nvmPresent: false,
      crcPresent: false,
      memIfPresent: false,
      feePresent: false,
      memAccPresent: true,
      flsPresent: true,
    });
    expect(memAccFls.MemAcc.edges).toEqual([
      ['MemAcc', 'Fls'],
      ['Fls', 'VHOST'],
    ]);
    expect(memAccFls.Fls.edges).toEqual([
      ['MemAcc', 'Fls'],
      ['Fls', 'VHOST'],
    ]);

    // Fee + MemAcc without Fls
    const feeMemAccNoFls = buildArchitecturePaths([], {
      ...base,
      flsPresent: false,
    });
    expect(feeMemAccNoFls.Fee.edges).toContainEqual(['Fee', 'MemAcc']);
    expect(feeMemAccNoFls.Fee.edges).toContainEqual(['MemAcc', 'VHOST']);

    // NvM + MemIf without Fee
    const nvmMemIfOnly = buildArchitecturePaths([], {
      ...base,
      feePresent: false,
      memAccPresent: false,
      flsPresent: false,
    });
    expect(nvmMemIfOnly.NvM.edges).toContainEqual(['NvM', 'MemIf']);
    expect(nvmMemIfOnly.NvM.edges).toContainEqual(['MemIf', 'VHOST']);
    expect(nvmMemIfOnly.MemIf.edges).toContainEqual(['NvM', 'MemIf']);
    expect(nvmMemIfOnly.MemIf.nodes).not.toContain('Fee');

    // Canvas hover on MemAcc renders Fee->MemAcc and MemAcc->Fls SVG connectors
    const fullProj = mockProjection({
      objects: ['Dem', 'NvM', 'MemIf', 'Fee', 'MemAcc', 'Crc', 'Fls'].map((n) =>
        makeModuleObject(n),
      ),
    });
    const view = render(
      React.createElement(ArchitectureCanvas, {
        controller: mockController({
          workspace: mockWorkspace(),
          projection: fullProj,
          integrationInspection: {
            profile: 'singlecore-ecu-v1',
            diagnostics: [],
            description: {
              sources: [],
              signals: [],
              schedule: { entities: [] },
              persistence: { blocks: 1 },
            },
          },
        }),
      }),
    );
    const memAccCard = view.container.querySelector('.mod-card[data-mod="MemAcc"]');
    fireEvent.mouseEnter(memAccCard);
    expect(view.container.querySelector('[data-edge="Fee->MemAcc"]')).not.toBeNull();
    expect(view.container.querySelector('[data-edge="MemAcc->Fls"]')).not.toBeNull();
    expect(view.container.querySelector('[data-edge="Fls->VHOST"]')).not.toBeNull();
    fireEvent.mouseLeave(memAccCard);
  });
});

describe('#1112: Xcp ArchitectureCanvas all-modules parity, truthful localized metric, and 38-module configured metric sweep', () => {
  test('configured Xcp displays truthful localized metric in both zh-CN and en, stays visible in both scopes, and navigates cleanly', () => {
    for (const lang of ['zh-CN', 'en']) {
      for (const key of [
        'editor.arch.xcpMetric_one',
        'editor.arch.xcpMetric_other',
        'editor.arch.xcpMetricFull_one',
        'editor.arch.xcpMetricFull_other',
      ]) {
        expect(resources[lang].translation[key], `${lang}:${key}`).toBeTruthy();
      }
    }

    const xcpRoot = makeModuleObject('Xcp');
    const xcpCfg = makeContainer(
      'xcp-cfg',
      xcpRoot.objectId,
      '/Config/Xcp/Config',
      '/AUTOSAR/EcucDefs/Xcp/XcpConfig',
    );
    const rxChoice = makeContainer(
      'xcp-rx-ch',
      xcpCfg.objectId,
      '/Config/Xcp/Config/RxChoice',
      '/AUTOSAR/EcucDefs/Xcp/XcpConfig/XcpPdu',
    );
    const rxPdu = makeContainer(
      'xcp-rx',
      rxChoice.objectId,
      '/Config/Xcp/Config/RxChoice/Rx',
      '/AUTOSAR/EcucDefs/Xcp/XcpConfig/XcpPdu/XcpRxPdu',
    );
    const txChoice = makeContainer(
      'xcp-tx-ch',
      xcpCfg.objectId,
      '/Config/Xcp/Config/TxChoice',
      '/AUTOSAR/EcucDefs/Xcp/XcpConfig/XcpPdu',
    );
    const txPdu = makeContainer(
      'xcp-tx',
      txChoice.objectId,
      '/Config/Xcp/Config/TxChoice/Tx',
      '/AUTOSAR/EcucDefs/Xcp/XcpConfig/XcpPdu/XcpTxPdu',
    );
    const ram1 = makeContainer(
      'xcp-ram-1',
      xcpCfg.objectId,
      '/Config/Xcp/Config/Gain',
      '/AUTOSAR/EcucDefs/Xcp/XcpConfig/AutraXcpMemoryRegion',
    );
    const ram2 = makeContainer(
      'xcp-ram-2',
      xcpCfg.objectId,
      '/Config/Xcp/Config/Speed',
      '/AUTOSAR/EcucDefs/Xcp/XcpConfig/AutraXcpMemoryRegion',
    );

    const pduOnlyProjection = mockProjection({
      objects: [makeModuleObject('Os'), xcpRoot, xcpCfg, rxChoice, rxPdu, txChoice, txPdu],
    });
    const fullXcpProjection = mockProjection({
      objects: [
        makeModuleObject('Os'),
        xcpRoot,
        xcpCfg,
        rxChoice,
        rxPdu,
        txChoice,
        txPdu,
        ram1,
        ram2,
      ],
    });

    const expectedCases = [
      { lang: 'zh-CN', projection: pduOnlyProjection, metric: '2 标定 PDU' },
      { lang: 'en', projection: pduOnlyProjection, metric: '2 XCP PDUs' },
      { lang: 'zh-CN', projection: fullXcpProjection, metric: '2 PDU · 2 内存区' },
      { lang: 'en', projection: fullXcpProjection, metric: '2 PDU · 2 regions' },
    ];

    for (const item of expectedCases) {
      localStorage.clear();
      previewLanguage(item.lang);
      const controller = mockController({
        workspace: mockWorkspace(),
        projection: item.projection,
        treeFilter: 'old-filter',
      });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));

      // Visible in arch-scope-all with truthful localized metric
      fireEvent.click(view.getByTestId('arch-scope-all'));
      const cardAll = view.container.querySelector('.mod-card[data-mod="Xcp"]');
      expect(cardAll, `${item.lang} Xcp under all`).not.toBeNull();
      expect(cardAll?.getAttribute('data-present')).toBe('true');
      expect(cardAll?.querySelector('.mod-metric')?.textContent?.trim()).toBe(item.metric);

      // Stays visible in arch-scope-configured with the same truthful metric
      fireEvent.click(view.getByTestId('arch-scope-configured'));
      const cardCfg = view.container.querySelector('.mod-card[data-mod="Xcp"]');
      expect(cardCfg, `${item.lang} Xcp under configured`).not.toBeNull();
      expect(cardCfg?.querySelector('.mod-metric')?.textContent?.trim()).toBe(item.metric);

      // Clicking configured Xcp navigates cleanly to its ECUC root
      fireEvent.click(cardCfg);
      expect(controller.setTreeFilter).toHaveBeenCalledWith('');
      expect(controller.selectObject).toHaveBeenCalledWith('mod-xcp');
      cleanup();
    }
  });

  test('every one of the 38 delivered modules has a non-empty metric in both overview model and rendered DOM when configured', () => {
    const comRoot = makeModuleObject('Com');
    const comIpdu = makeContainer(
      'com-ipdu',
      comRoot.objectId,
      '/Config/Com/ComConfig/Ipdu0',
      '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
    );
    const projection = mockProjection({
      objects: [...DELIVERED_ARCH_MODULES.map((name) => makeModuleObject(name)), comIpdu],
      fields: [makeStringField('f-e2e', comIpdu.objectId, 'ComIPduCallout', 'E2E_P01_Protect')],
    });
    const tree = groupedObjectTree(projection.objects);
    const marks = new Map();
    const comm = buildCommunicationModel(projection, null, [], marks, {});
    const diag = buildDiagnosticsModel(projection, null, []);
    const sched = buildSchedulingModel(projection, null, [], comm, diag);
    const nm = buildNetworkManagementModel(projection, null, [], comm, diag);
    const arch = buildArchitectureModel(projection, tree, marks, null, comm, diag, sched, [], nm);

    for (const id of DELIVERED_ARCH_MODULES) {
      expect(arch.modules[id]?.present, `model present for ${id}`).toBe(true);
      expect(arch.modules[id]?.metric.trim(), `model metric for ${id}`).not.toBe('');
    }

    for (const lang of ['zh-CN', 'en']) {
      localStorage.clear();
      previewLanguage(lang);
      const controller = mockController({ workspace: mockWorkspace(), projection });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));
      fireEvent.click(view.getByTestId('arch-scope-configured'));
      for (const id of DELIVERED_ARCH_MODULES) {
        const card = view.container.querySelector(`.mod-card[data-mod="${id}"]`);
        expect(card, `${lang} rendered card for ${id}`).not.toBeNull();
        expect(
          card?.querySelector('.mod-metric')?.textContent?.trim(),
          `${lang} metric for ${id}`,
        ).not.toBe('');
      }
      cleanup();
    }
  });
});

describe('#1077: OsekNm companion card (38/123 R24-11 invariance, scope visibility, OSEK 2.5.3 tag, and navigation)', () => {
  test('keeps DELIVERED_ARCH_MODULES strictly at 38 R24-11 modules while exposing OsekNm via COMPANION_ARCH_MODULES', () => {
    const coverageDelivered = parseCoverageDeliveredBswModules();
    expect(DELIVERED_ARCH_MODULES).toHaveLength(38);
    expect(DELIVERED_ARCH_MODULES).toHaveLength(coverageDelivered.length);
    expect(DELIVERED_ARCH_MODULES).not.toContain('OsekNm');
    expect(COMPANION_ARCH_MODULES).toEqual(['OsekNm']);
  });

  test('renders OsekNm companion card with OSEK 2.5.3 tag & truthful unconfigured/configured subtitle, hides unconfigured in configured scope, and navigates cleanly', () => {
    const baseProjection = mockProjection({
      objects: [makeModuleObject('Os'), makeModuleObject('Can'), makeModuleObject('CanIf')],
    });

    for (const lang of ['zh-CN', 'en']) {
      localStorage.clear();
      previewLanguage(lang);
      const controller = mockController({ workspace: mockWorkspace(), projection: baseProjection });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));

      // Scope toggle counter stays strictly at 38 R24-11 modules
      expect(view.getByTestId('arch-scope-all').textContent).toContain('38');

      // In arch-scope-all, unconfigured OsekNm renders with OSEK 2.5.3 companion tag and localized notConfigured subtitle
      fireEvent.click(view.getByTestId('arch-scope-all'));
      const cardAll = view.container.querySelector('.mod-card[data-mod="OsekNm"]');
      expect(cardAll, `${lang} OsekNm in all scope`).not.toBeNull();
      expect(cardAll?.getAttribute('data-present')).toBe('false');
      expect(cardAll?.getAttribute('data-companion')).toBe('true');
      expect(cardAll?.querySelector('.companion-tag')?.textContent?.trim()).toBe('OSEK 2.5.3');
      expect(cardAll?.querySelector('.mod-metric')?.textContent?.trim()).toBe(
        translate('editor.arch.notConfigured'),
      );

      // In arch-scope-configured, unconfigured OsekNm is hidden
      fireEvent.click(view.getByTestId('arch-scope-configured'));
      expect(view.container.querySelector('.mod-card[data-mod="OsekNm"]')).toBeNull();
      cleanup();
    }

    // Configured OsekNm under /AUTOSAR_Autra/EcucDefs/OsekNm stays visible in configured scope and navigates to NM view
    const osekRoot = makeModuleObject('OsekNm', {
      definitionId: '/AUTOSAR_Autra/EcucDefs/OsekNm',
    });
    const osekGlobal = makeContainer(
      'osek-global',
      osekRoot.objectId,
      '/Config/OsekNm/OsekNmGlobalConfig',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig',
    );
    const osekCh = makeContainer(
      'osek-ch0',
      osekGlobal.objectId,
      '/Config/OsekNm/OsekNmGlobalConfig/OsekNmCh0',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig',
    );
    const configuredProjection = mockProjection({
      objects: [
        makeModuleObject('Os'),
        makeModuleObject('Can'),
        makeModuleObject('CanIf'),
        makeModuleObject('Nm'),
        makeModuleObject('ComM'),
        osekRoot,
        osekGlobal,
        osekCh,
      ],
    });

    for (const [lang, expectedMetric] of [
      ['zh-CN', '1 通道 · FULL'],
      ['en', '1 ch · FULL'],
    ]) {
      localStorage.clear();
      previewLanguage(lang);
      const controller = mockController({
        workspace: mockWorkspace(),
        projection: configuredProjection,
      });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));

      fireEvent.click(view.getByTestId('arch-scope-configured'));
      const cardCfg = view.container.querySelector('.mod-card[data-mod="OsekNm"]');
      expect(cardCfg, `${lang} configured OsekNm`).not.toBeNull();
      expect(cardCfg?.getAttribute('data-present')).toBe('true');
      expect(cardCfg?.getAttribute('data-role')).toBe('blue');
      expect(cardCfg?.querySelector('.companion-tag')?.textContent?.trim()).toBe('OSEK 2.5.3');
      expect(cardCfg?.querySelector('.mod-metric')?.textContent?.trim()).toBe(expectedMetric);

      fireEvent.click(cardCfg);
      expect(controller.setCommFocus).toHaveBeenCalledWith(
        expect.objectContaining({ subTab: 'nm' }),
      );
      expect(controller.openDocument).toHaveBeenCalledWith({ kind: 'communication' });
      cleanup();
    }
  });

  test('treats empty OsekNm root (0 channels) and lookalike namespaces as unconfigured and navigates dual-channel click to BodyComfortChannel', () => {
    // 1. Empty authentic /AUTOSAR_Autra/EcucDefs/OsekNm root with 0 channels must NOT fabricate "1 通道 · FULL"
    const emptyRoot = makeModuleObject('OsekNm', {
      definitionId: '/AUTOSAR_Autra/EcucDefs/OsekNm',
    });
    const emptyGlobal = makeContainer(
      'osek-empty-global',
      emptyRoot.objectId,
      '/Config/OsekNm/OsekNmGlobalConfig',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig',
    );
    const emptyProjection = mockProjection({
      objects: [makeModuleObject('Os'), makeModuleObject('Can'), emptyRoot, emptyGlobal],
    });

    for (const lang of ['zh-CN', 'en']) {
      localStorage.clear();
      previewLanguage(lang);
      const controller = mockController({
        workspace: mockWorkspace(),
        projection: emptyProjection,
      });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));
      fireEvent.click(view.getByTestId('arch-scope-all'));
      const cardAll = view.container.querySelector('.mod-card[data-mod="OsekNm"]');
      expect(cardAll?.getAttribute('data-present')).toBe('false');
      expect(cardAll?.querySelector('.mod-metric')?.textContent?.trim()).toBe(
        translate('editor.arch.notConfigured'),
      );
      fireEvent.click(view.getByTestId('arch-scope-configured'));
      expect(view.container.querySelector('.mod-card[data-mod="OsekNm"]')).toBeNull();
      cleanup();
    }

    // 2. Lookalike namespaces (/AUTOSAR/EcucDefs/OsekNm, /Custom/EcucDefs/OsekNm) are ignored even with child channels
    for (const fakePrefix of ['/AUTOSAR/EcucDefs/OsekNm', '/Custom/EcucDefs/OsekNm']) {
      const fakeRoot = makeModuleObject('OsekNm', { definitionId: fakePrefix });
      const fakeGlobal = makeContainer(
        'fake-global',
        fakeRoot.objectId,
        '/Config/OsekNm/Global',
        `${fakePrefix}/OsekNmGlobalConfig`,
      );
      const fakeCh = makeContainer(
        'fake-ch',
        fakeGlobal.objectId,
        '/Config/OsekNm/Global/Ch0',
        `${fakePrefix}/OsekNmGlobalConfig/OsekNmChannelConfig`,
      );
      const fakeProjection = mockProjection({
        objects: [makeModuleObject('Os'), makeModuleObject('Can'), fakeRoot, fakeGlobal, fakeCh],
      });
      localStorage.clear();
      previewLanguage('en');
      const controller = mockController({
        workspace: mockWorkspace(),
        projection: fakeProjection,
      });
      const view = render(React.createElement(ArchitectureCanvas, { controller }));
      fireEvent.click(view.getByTestId('arch-scope-all'));
      const cardAll = view.container.querySelector('.mod-card[data-mod="OsekNm"]');
      expect(cardAll?.getAttribute('data-present')).toBe('false');
      expect(cardAll?.querySelector('.mod-metric')?.textContent?.trim()).toBe(
        translate('editor.arch.notConfigured'),
      );
      fireEvent.click(view.getByTestId('arch-scope-configured'));
      expect(view.container.querySelector('.mod-card[data-mod="OsekNm"]')).toBeNull();
      cleanup();
    }

    // 3. Dual-channel workspace (Ch0 CanNm, Ch1 OsekNm / BodyComfortChannel): clicking OsekNm navigates to BodyComfortChannel
    const modCan = makeModuleObject('Can');
    const ctrl0 = makeContainer(
      'ctrl-0',
      modCan.objectId,
      '/Config/Can/PowertrainChannel',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      'PowertrainChannel',
    );
    const ctrl1 = makeContainer(
      'ctrl-1',
      modCan.objectId,
      '/Config/Can/BodyComfortChannel',
      '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
      'BodyComfortChannel',
    );
    const modCanIf = makeModuleObject('CanIf');
    const canIfCtrl0 = makeContainer(
      'canif-c0',
      modCanIf.objectId,
      '/Config/CanIf/Ctrl0',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    );
    const canIfCtrl1 = makeContainer(
      'canif-c1',
      modCanIf.objectId,
      '/Config/CanIf/Ctrl1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg',
    );
    const modComM = makeModuleObject('ComM');
    const comm0 = makeContainer(
      'comm-0',
      modComM.objectId,
      '/Config/ComM/ComMCh0',
      '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
    );
    const comm1 = makeContainer(
      'comm-1',
      modComM.objectId,
      '/Config/ComM/ComMCh1',
      '/AUTOSAR/EcucDefs/ComM/ComMConfigSet/ComMChannel',
    );
    const modCanSm = makeModuleObject('CanSM');
    const net0 = makeContainer(
      'net-0',
      modCanSm.objectId,
      '/Config/CanSM/Net0',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
    );
    const net0Ctrl = makeContainer(
      'net-0-ctrl',
      net0.objectId,
      '/Config/CanSM/Net0/Ctrl',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
    );
    const net1 = makeContainer(
      'net-1',
      modCanSm.objectId,
      '/Config/CanSM/Net1',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork',
    );
    const net1Ctrl = makeContainer(
      'net-1-ctrl',
      net1.objectId,
      '/Config/CanSM/Net1/Ctrl',
      '/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork/CanSMController',
    );
    const modCanNm = makeModuleObject('CanNm');
    const canNmGlobal = makeContainer(
      'cannm-global',
      modCanNm.objectId,
      '/Config/CanNm/Global',
      '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig',
    );
    const canNmCh0 = makeContainer(
      'cannm-ch0',
      canNmGlobal.objectId,
      '/Config/CanNm/Global/Ch0',
      '/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig',
    );
    const modOsekNm = makeModuleObject('OsekNm', {
      definitionId: '/AUTOSAR_Autra/EcucDefs/OsekNm',
    });
    const osekGlobal = makeContainer(
      'osek-global',
      modOsekNm.objectId,
      '/Config/OsekNm/Global',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig',
    );
    const osekCh1 = makeContainer(
      'osek-ch1',
      osekGlobal.objectId,
      '/Config/OsekNm/Global/Ch1',
      '/AUTOSAR_Autra/EcucDefs/OsekNm/OsekNmGlobalConfig/OsekNmChannelConfig',
    );
    const dualFields = [
      makeRefField(
        'r-ci0',
        'canif-c0',
        'CanIfCtrlCanCtrlRef',
        'ctrl-0',
        '/Config/Can/PowertrainChannel',
      ),
      makeRefField(
        'r-ci1',
        'canif-c1',
        'CanIfCtrlCanCtrlRef',
        'ctrl-1',
        '/Config/Can/BodyComfortChannel',
      ),
      makeRefField(
        'r-sm0-cm',
        'net-0',
        'CanSMComMNetworkHandleRef',
        'comm-0',
        '/Config/ComM/ComMCh0',
      ),
      makeRefField('r-sm0-c', 'net-0-ctrl', 'CanSMControllerId', 'canif-c0', '/Config/CanIf/Ctrl0'),
      makeRefField(
        'r-sm1-cm',
        'net-1',
        'CanSMComMNetworkHandleRef',
        'comm-1',
        '/Config/ComM/ComMCh1',
      ),
      makeRefField('r-sm1-c', 'net-1-ctrl', 'CanSMControllerId', 'canif-c1', '/Config/CanIf/Ctrl1'),
      makeRefField(
        'r-cn0',
        'cannm-ch0',
        'CanNmComMNetworkHandleRef',
        'comm-0',
        '/Config/ComM/ComMCh0',
      ),
      makeRefField(
        'r-on1',
        'osek-ch1',
        'OsekNmComMNetworkHandleRef',
        'comm-1',
        '/Config/ComM/ComMCh1',
      ),
    ];
    const dualRefs = dualFields.map((f) => ({
      fieldId: f.fieldId,
      objectId: f.objectId,
      targetId: f.reference.target.objectId,
      rawPath: f.reference.rawPath,
      state: 'explicit',
    }));
    const dualProjection = mockProjection({
      objects: [
        makeModuleObject('Os'),
        modCan,
        ctrl0,
        ctrl1,
        modCanIf,
        canIfCtrl0,
        canIfCtrl1,
        modComM,
        comm0,
        comm1,
        modCanSm,
        net0,
        net0Ctrl,
        net1,
        net1Ctrl,
        makeModuleObject('Nm'),
        modCanNm,
        canNmGlobal,
        canNmCh0,
        modOsekNm,
        osekGlobal,
        osekCh1,
      ],
      fields: dualFields,
      references: dualRefs,
    });
    localStorage.clear();
    previewLanguage('zh-CN');
    const dualController = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
    });
    const dualView = render(
      React.createElement(ArchitectureCanvas, { controller: dualController }),
    );
    fireEvent.click(dualView.getByTestId('arch-scope-configured'));
    const osekCard = dualView.container.querySelector('.mod-card[data-mod="OsekNm"]');
    expect(osekCard).not.toBeNull();
    fireEvent.click(osekCard);
    expect(dualController.setCommFocus).toHaveBeenCalledWith({
      channel: 'BodyComfortChannel',
      subTab: 'nm',
    });
    expect(dualController.openDocument).toHaveBeenCalledWith({ kind: 'communication' });
  });
});

test.each([true, false])(
  'CanIf connects every highlighted module with LSduR=%s',
  (lsdurPresent) => {
    const { nodes, edges } = buildArchitecturePaths([], {
      canPresent: true,
      canSmPresent: true,
      canNmPresent: true,
      osekNmPresent: true,
      canTrcvPresent: true,
      lsdurPresent,
    }).CanIf;
    expect(edges).toContainEqual(['OsekNm', lsdurPresent ? 'LSduR' : 'CanIf']);
    expect(edges).toContainEqual(['CanSM', 'CanIf']);
    const reached = new Set(['CanIf']);
    for (const node of reached) {
      for (const [a, b] of edges) {
        if (a === node) reached.add(b);
        if (b === node) reached.add(a);
      }
    }
    expect(reached).toEqual(new Set(nodes));
  },
);

test('opaque reference ids use the field definition for LIN wakeup edges', () => {
  const ecu = makeModuleObject('EcuM');
  const sources = ['Lin', 'LinTrcv'].map((name) => makeModuleObject(name));
  const fields = sources.map((src, i) => ({
    ...makeRefField(
      'opaque-' + i,
      src.objectId,
      src.shortName + 'WakeupSourceRef',
      ecu.objectId,
      ecu.path,
    ),
    reference: null,
  }));
  const projection = mockProjection({
    objects: [ecu, ...sources],
    fields,
    references: fields.map(({ objectId, fieldId }) => ({
      objectId,
      fieldId,
      targetId: ecu.objectId,
    })),
  });
  const marks = new Map();
  const comm = buildCommunicationModel(projection, null, [], marks, {});
  const diag = buildDiagnosticsModel(projection, null, []);
  const sched = buildSchedulingModel(projection, null, [], comm, diag);
  const arch = buildArchitectureModel(
    projection,
    groupedObjectTree(projection.objects),
    marks,
    null,
    comm,
    diag,
    sched,
  );
  for (const src of sources) expect(arch.paths.EcuM.edges).toContainEqual([src.shortName, 'EcuM']);
});
