// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, resources, translate } from '../src/i18n';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { LinChannelPane } from '../src/features/views/LinChannelPane';
import { ExternalSdkSeamSection } from '../src/features/delivery/ExternalSdkSeamSection';
import { ConfigurationDocument } from '../src/features/editing/ContainerView';
import { buildQuickOpenItems, filterQuickOpenItems } from '../src/app/quickOpen';
import {
  DELIVERED_ARCH_MODULES,
  buildArchitecturePaths,
  executeModuleNavigation,
  resolveLinChannelTarget,
  resolveModuleNavigation,
} from '../src/features/views/model';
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

describe('#995 (1): 34 unique module anchors, honest M4 config states, and copy/punctuation', () => {
  test('renders exactly 34 unique delivered module anchors with Can/Lin/Fls exclusively in MCAL row, activates MemIf, keeps CDD, and has no total count badge', () => {
    expect(DELIVERED_ARCH_MODULES).toHaveLength(34);
    const projection = mockProjection({
      objects: DELIVERED_ARCH_MODULES.map((name) => makeModuleObject(name)),
    });
    const controller = mockController({ workspace: mockWorkspace(), projection });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));

    const allCards = [...view.container.querySelectorAll('.mod-card[data-mod]')];
    const modIds = allCards.map((el) => el.getAttribute('data-mod'));

    // Every data-mod is unique across the entire canvas (zero cross-layer duplication)
    expect(new Set(modIds).size).toBe(modIds.length);
    for (const id of DELIVERED_ARCH_MODULES) {
      const matches = view.container.querySelectorAll(`.mod-card[data-mod="${id}"]`);
      expect(matches, `unique anchor for ${id}`).toHaveLength(1);
    }

    // MCAL shared bottom row holds exactly the 8 drivers including Can, Lin, Fls
    const mcalGrid = view.getByTestId('arch-mcal-grid');
    const mcalIds = [...mcalGrid.querySelectorAll('.mod-card[data-mod]')].map((el) =>
      el.getAttribute('data-mod'),
    );
    expect(mcalIds).toEqual(['Wdg', 'Gpt', 'Fls', 'Can', 'Lin', 'Dio', 'Adc', 'Pwm']);

    // MemIf is delivered (not M5 planned); CDD retains extension entry; no fixed total badge
    const memIf = view.container.querySelector('.mod-card[data-mod="MemIf"]');
    expect(memIf?.classList.contains('planned')).toBe(false);
    expect(memIf?.textContent).not.toContain('M5');
    expect(view.container.querySelector('.mod-card[data-mod="CDD"]')).not.toBeNull();
    expect(view.getByTestId('architecture-canvas').textContent).not.toMatch(/\b34\b/);
  });

  test('Dio alone does NOT infer IoHwAb; unconfigured CanTrcv & IoHwAb use notConfigured with muted dot and zero plannedShort leftovers', () => {
    // Verify plannedShort.CanTrcv and plannedShort.IoHwAb are completely deleted in both locales
    for (const lang of ['zh-CN', 'en']) {
      expect(resources[lang].translation['editor.arch.plannedShort.CanTrcv']).toBeUndefined();
      expect(resources[lang].translation['editor.arch.plannedShort.IoHwAb']).toBeUndefined();
      expect(resources[lang].translation['editor.arch.plannedShort.MemIf']).toBeDefined();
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

  test('ExternalSdkSeamSection uses localized punctuation without Chinese colon in English', () => {
    const controller = mockController({ workspace: mockWorkspace() });

    previewLanguage('zh-CN');
    const zhView = render(React.createElement(ExternalSdkSeamSection, { controller }));
    const zhText = zhView.getByTestId('external-sdk-boundary-notice').textContent ?? '';
    expect(zhText).toMatch(/^诚实验证边界：此处仅完成/);
    expect((zhText.match(/诚实验证边界：/g) ?? []).length).toBe(1);
    expect(zhText).not.toContain('：：');
    cleanup();

    previewLanguage('en');
    const enView = render(React.createElement(ExternalSdkSeamSection, { controller }));
    const enText = enView.getByTestId('external-sdk-boundary-notice').textContent ?? '';
    expect(enText).toMatch(/^Verification scope boundary: Verifies local SDK/);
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

describe('#995 (3): Shared target resolver for all 14 M4 modules, Ctrl+P ranking/revalidation, and LIN fixes', () => {
  const m4Modules = [
    'EcuM',
    'WdgM',
    'WdgIf',
    'Wdg',
    'Gpt',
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

  test('all 14 M4 modules resolve identically between ArchitectureCanvas cards and Ctrl+P quick open', () => {
    const objects = m4Modules.map((name) => makeModuleObject(name));
    const singleLinChannel = makeLinChannel();
    const linProjection = { workspaceRevision: 3, channels: [singleLinChannel] };
    const projection = mockProjection({ objects });

    const quickItems = buildQuickOpenItems(projection, null, [], null, linProjection, 'ready');

    for (const modId of m4Modules) {
      const cardController = mockController({
        workspace: mockWorkspace(),
        projection,
        linProjection,
        linProjectionStatus: 'ready',
        treeFilter: 'stale-filter',
      });
      const view = render(React.createElement(ArchitectureCanvas, { controller: cardController }));
      fireEvent.click(view.container.querySelector(`.mod-card[data-mod="${modId}"]`));
      cleanup();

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
      } else {
        const expectedId = `mod-${modId.toLowerCase()}`;
        expect(cardController.setTreeFilter).toHaveBeenCalledWith('');
        expect(cardController.selectObject).toHaveBeenCalledWith(expectedId);
        expect(quickController.setTreeFilter).toHaveBeenCalledWith('');
        expect(quickController.selectObject).toHaveBeenCalledWith(expectedId);
        // CanTrcv & Gpt never jump to communication NM or scheduling tasks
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

  test('unconfigured module opens configuration with old selection cleared and shows unconfigured banner (never planned help)', () => {
    const projection = mockProjection({ objects: [makeModuleObject('Os')] });
    const controller = mockController({ workspace: mockWorkspace(), projection });
    const view = render(React.createElement(ArchitectureCanvas, { controller }));

    fireEvent.click(view.container.querySelector('.mod-card[data-mod="WdgM"]'));
    expect(controller.clearActiveObject).toHaveBeenCalledTimes(1);
    expect(controller.setUnconfiguredModuleHint).toHaveBeenCalledWith({
      moduleId: 'WdgM',
      reason: 'notConfigured',
    });
    expect(controller.setPlannedModuleHelp).toHaveBeenCalledWith(null);
    cleanup();

    // Verify ConfigurationDocument renders the unconfigured banner when activeObjectId is null
    previewLanguage('en');
    const cfgController = mockController({
      workspace: mockWorkspace(),
      projection,
      activeObjectId: null,
      unconfiguredModuleHint: { moduleId: 'WdgM', reason: 'notConfigured' },
    });
    const cfgView = render(
      React.createElement(ConfigurationDocument, { controller: cfgController }),
    );
    const banner = cfgView.getByTestId('unconfigured-module-banner');
    expect(banner.textContent).toContain('WdgM');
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
});
