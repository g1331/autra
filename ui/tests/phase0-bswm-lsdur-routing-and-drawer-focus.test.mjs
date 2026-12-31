// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { buildQuickOpenItems, filterQuickOpenItems } from '../src/app/quickOpen';
import { ProblemsTable } from '../src/app/Problems';
import { resolveSmartFixRoute } from '../src/app/problemGuidance';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { SystemIoOverviewView } from '../src/features/views/SystemIoOverviewView';
import { ConfigurationDocument } from '../src/features/editing/ContainerView';
import { ObjectInspector } from '../src/features/editing/ObjectEditor';
import { createProjectActions } from '../src/features/project/projectActions';
import { initialDomains, reduceWorkbench, workbenchSnapshot } from '../src/app/state';
import { reconcileProjectionSelection } from '../src/app/refreshQueue';
import {
  buildArchitectureModel,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildSchedulingModel,
  detectInferredLsduR,
  executeModuleNavigation,
  findModuleRootObjects,
  moduleConfigurationState,
  resolveModuleNavigation,
} from '../src/features/views/model';
import { groupedObjectTree } from '../src/features/project/projectGroups';
import { previewLanguage, translate } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import {
  makeField as makeFixtureField,
  makeObj as makeFixtureObj,
} from './support/projection-fixtures.mjs';
import { chooseSelectOption } from './support/select.mjs';
import {
  initialState,
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

const native = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

let reducedMotionMatches = false;
window.matchMedia = vi.fn((query) => ({
  matches: query === '(prefers-reduced-motion: reduce)' ? reducedMotionMatches : false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
}));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/views/CommunicationView'),
    import('../src/features/views/CommunicationNmPanel'),
    import('../src/features/views/CommunicationGatewayPanel'),
    import('../src/features/editing/ContainerView'),
    import('../src/features/editing/ObjectEditor'),
    import('../src/features/editing/StructureEditor'),
    import('../src/app/CommandPalette'),
    import('../src/app/PreviewDialogs'),
  ]);
});

beforeEach(() => {
  reducedMotionMatches = false;
  delete document.documentElement.dataset.reducedMotion;
  localStorage.clear();
  previewLanguage('zh-CN');
  native.invoke.mockReset();
  native.open.mockReset();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.reducedMotion;
  reducedMotionMatches = false;
  previewLanguage('system');
  vi.clearAllMocks();
});

function makeModule(name, overrides = {}) {
  return {
    ...makeFixtureObj(
      `mod-${name.toLowerCase()}`,
      null,
      `/Configuration/${name}`,
      name,
      `/AUTOSAR/EcucDefs/${name}`,
      true,
    ),
    sourceId: 'src-ecuc',
    ...overrides,
  };
}

function makeContainer(objectId, parentId, path, definitionId, overrides = {}) {
  return {
    ...makeFixtureObj(objectId, parentId, path, path.split('/').at(-1), definitionId, false),
    sourceId: 'src-ecuc',
    ...overrides,
  };
}

function makeField(fieldId, objectId, definitionId, lexeme = '10') {
  return makeFixtureField(fieldId, objectId, definitionId, 'integer', lexeme, {
    minimum: '1',
    maximum: '65535',
  });
}

async function flushOverlaySettlement() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 25));
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  });
}

function typeIntoActiveInput(text) {
  const active = document.activeElement;
  expect(active?.tagName).toBe('INPUT');
  fireEvent.change(active, { target: { value: text } });
  return active;
}

async function selectQuickOpenEntry(view, query, dataValue) {
  fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
  const paletteInput = await view.findByRole('combobox');
  fireEvent.change(paletteInput, { target: { value: query } });
  const hit = await waitFor(() => {
    const item = [...document.querySelectorAll('[cmdk-item]')].find(
      (el) => el.getAttribute('data-value') === dataValue,
    );
    expect(item).toBeTruthy();
    return item;
  });
  fireEvent.click(hit);
}

function makeDefinition(definitionId, lower = 0, upper = null) {
  return {
    definitionId,
    elementKind: 'ECUC-PARAM-CONF-CONTAINER-DEF',
    kind: null,
    lowerMultiplicity: lower,
    upperMultiplicity: upper,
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
  };
}

function setupFullAppBridge({ projection, workspaceName = 'Phase0Ecu' }) {
  let opened = false;
  const caps = () =>
    mockCapabilities({
      fingerprint: '1:0',
      hasWorkspace: opened,
      language: 'zh-CN',
      appearance: 'dark',
      actions: ['open', 'create', 'edit', 'prepare-change', 'save', 'validate'].map((action) => ({
        action,
        available: true,
        reason: null,
      })),
      recentProjects: [
        {
          kind: 'manifest',
          name: workspaceName,
          path: `/workspace/${workspaceName}/workbench-project.json`,
          paths: [],
          exists: true,
        },
      ],
    });
  const reply = (value, inputFingerprint) => ({
    value,
    capabilities: caps(),
    inputFingerprint: inputFingerprint ?? caps().fingerprint,
  });
  native.invoke.mockImplementation(async (command, args = {}) => {
    const reqFp = args?.fingerprint;
    if (command === 'workbench_capabilities') return caps();
    if (command === 'take_pending_external_open') return null;
    if (command === 'open_member_project' || command === 'open_project') {
      opened = true;
      return reply(
        mockWorkspace({
          name: workspaceName,
          files: ['/workspace/Phase0Ecu/EcucValues.arxml'],
        }),
        reqFp,
      );
    }
    if (command === 'project_projection') {
      return reply({ ...projection, inputFingerprint: caps().fingerprint }, reqFp);
    }
    if (command === 'inspect_integration') {
      return reply(
        {
          profile: 'singlecore-ecu-v1',
          description: null,
          diagnostics: [],
        },
        reqFp,
      );
    }
    if (command === 'assembly_projection') {
      return reply(
        {
          revision: 'asm-1',
          readOnlyReason: null,
          compositions: [],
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
        reqFp,
      );
    }
    if (command === 'gateway_projection') {
      return reply(
        {
          revision: 'gw-1',
          channels: [],
          pdurEndpoints: [],
          comSignals: [],
          pdurRoutes: [],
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
        reqFp,
      );
    }
    if (command === 'lin_communication_projection') {
      return reply({ workspaceRevision: 1, channels: [] }, reqFp);
    }
    if (command === 'read_project_source') return reply('<AUTOSAR/>', reqFp);
    return reply(null, reqFp);
  });
}

async function openProjectInApp(projection) {
  setupFullAppBridge({ projection });
  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByText('Phase0Ecu')).toBeTruthy());
  await act(async () => {
    fireEvent.click(view.getByText('Phase0Ecu').closest('button'));
  });
  await waitFor(() => expect(view.getByTestId('architecture-canvas')).toBeTruthy());
  return view;
}

describe('Issue #1321 (1): BswM & LSduR accurate routing across ArchitectureCanvas, Quick Open, and Problems', () => {
  test('explicit BswM root routes to Configuration object across card click and Ctrl+P (never SchedulingView or Os)', () => {
    const osRoot = makeModule('Os');
    const bswmRoot = makeModule('BswM');
    const projection = mockProjection({ objects: [osRoot, bswmRoot] });

    const cardCtrl = mockController({
      workspace: mockWorkspace(),
      projection,
      treeFilter: 'old-filter',
    });
    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller: cardCtrl }),
      ),
    );
    const bswmCard = view.container.querySelector('.mod-card[data-mod="BswM"]');
    expect(bswmCard?.getAttribute('data-present')).toBe('true');
    fireEvent.click(bswmCard);

    expect(cardCtrl.selectObject).toHaveBeenCalledTimes(1);
    expect(cardCtrl.selectObject).toHaveBeenCalledWith('mod-bswm');
    expect(cardCtrl.setTreeFilter).toHaveBeenCalledWith('');
    expect(cardCtrl.openDocument).not.toHaveBeenCalledWith({ kind: 'scheduling' });
    expect(cardCtrl.focusScheduling).not.toHaveBeenCalled();

    // Quick Open resolver matches ArchitectureCanvas identically
    const quickItems = buildQuickOpenItems(projection, null, [], null);
    const quickBswm = quickItems.find((i) => i.kind === 'module' && i.moduleId === 'BswM');
    expect(quickBswm?.configState).toBe('configured');
    const navTarget = resolveModuleNavigation(
      { moduleId: 'BswM' },
      { projection, linProjection: null },
    );
    expect(navTarget).toEqual({
      kind: 'select-object',
      objectId: 'mod-bswm',
      clearTreeFilter: true,
    });
  });

  test('unconfigured BswM shows clear unconfigured guidance in zh-CN & en and NEVER routes to SchedulingView or selects Os', () => {
    const osRoot = makeModule('Os');
    const projection = mockProjection({ objects: [osRoot] });

    const cardCtrl = mockController({ workspace: mockWorkspace(), projection });
    const archView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller: cardCtrl }),
      ),
    );
    const bswmCard = archView.container.querySelector('.mod-card[data-mod="BswM"]');
    expect(bswmCard?.getAttribute('data-present')).toBe('false');
    expect(bswmCard?.getAttribute('data-config-state')).toBe('unconfigured');
    expect(bswmCard?.textContent).toContain(translate('editor.arch.notConfigured'));
    expect(bswmCard?.textContent).not.toContain('0 模式规则');

    fireEvent.click(bswmCard);
    expect(cardCtrl.clearActiveObject).toHaveBeenCalledTimes(1);
    expect(cardCtrl.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'BswM',
        reason: 'notConfigured',
      },
    });
    expect(cardCtrl.setUnconfiguredModuleHint).not.toHaveBeenCalled();
    expect(cardCtrl.selectObject).not.toHaveBeenCalled();
    expect(cardCtrl.openDocument).not.toHaveBeenCalledWith({ kind: 'scheduling' });
    expect(cardCtrl.focusScheduling).not.toHaveBeenCalled();
    cleanup();

    // Verify clear localized banner in both zh-CN and en
    for (const [lang, expectedTitle] of [
      ['zh-CN', '当前工程未配置 BswM'],
      ['en', 'BswM is not configured in this project'],
    ]) {
      previewLanguage(lang);
      const cfgCtrl = mockController({
        workspace: mockWorkspace(),
        projection,
        activeObjectId: null,
        unconfiguredModuleHint: { moduleId: 'BswM', reason: 'notConfigured' },
      });
      const cfgView = render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(ConfigurationDocument, { controller: cfgCtrl }),
        ),
      );
      const banner = cfgView.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('BswM');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('notConfigured');
      expect(banner.textContent).toContain(expectedTitle);
      expect(banner.querySelector('p.field-help')?.getAttribute('data-copy-key')).toBe(
        'editor.arch.unconfiguredBswMBody',
      );
      cleanup();
    }
  });

  test('multi-candidate BswM and LSduR roots open searchable picker with zero silent navigation before user selection', () => {
    const bswmA = makeModule('BswM', {
      objectId: 'bswm-core0',
      shortName: 'BswM_Core0',
      path: '/ConfigCore0/BswM_Core0',
      sourceId: 'src-a',
    });
    const bswmB = makeModule('BswM', {
      objectId: 'bswm-core1',
      shortName: 'BswM_Core1',
      path: '/ConfigCore1/BswM_Core1',
      sourceId: 'src-b',
    });
    const lsdurA = makeModule('LSduR', {
      objectId: 'lsdur-can0',
      shortName: 'LSduR_Can0',
      path: '/ConfigCan0/LSduR_Can0',
      sourceId: 'src-a',
    });
    const lsdurB = makeModule('LSduR', {
      objectId: 'lsdur-can1',
      shortName: 'LSduR_Can1',
      path: '/ConfigCan1/LSduR_Can1',
      sourceId: 'src-b',
    });
    const projection = mockProjection({
      objects: [bswmA, bswmB, lsdurA, lsdurB],
      sources: [
        { sourceId: 'src-a', path: '/workspace/Core0.arxml', readonly: false, sha256: 'a' },
        { sourceId: 'src-b', path: '/workspace/Core1.arxml', readonly: false, sha256: 'b' },
      ],
    });
    expect(findModuleRootObjects(projection, 'BswM').map((o) => o.objectId)).toEqual([
      'bswm-core0',
      'bswm-core1',
    ]);
    expect(findModuleRootObjects(projection, 'LSduR').map((o) => o.objectId)).toEqual([
      'lsdur-can0',
      'lsdur-can1',
    ]);

    const ctrl = mockController({ workspace: mockWorkspace(), projection });
    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller: ctrl }),
      ),
    );

    // 1. Click BswM -> opens picker, zero selectObject before choice
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="BswM"]'));
    expect(ctrl.selectObject).not.toHaveBeenCalled();
    expect(ctrl.openDocument).not.toHaveBeenCalled();
    const list = view.getByTestId('module-object-picker-list');
    expect(list.querySelectorAll('button')).toHaveLength(2);

    // Cancel -> zero navigation
    fireEvent.click(
      within(view.getByRole('dialog')).getByRole('button', { name: translate('action.cancel') }),
    );
    expect(ctrl.selectObject).not.toHaveBeenCalled();

    // Open again, filter for Core1, click -> selects bswm-core1 once
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="BswM"]'));
    fireEvent.change(view.getByTestId('module-object-picker-search'), {
      target: { value: 'Core1' },
    });
    const filtered = view.getByTestId('module-object-picker-list').querySelectorAll('button');
    expect(filtered).toHaveLength(1);
    fireEvent.click(filtered[0]);
    expect(ctrl.selectObject).toHaveBeenCalledTimes(1);
    expect(ctrl.selectObject).toHaveBeenCalledWith('bswm-core1');

    // 2. Click LSduR -> opens picker, pick second candidate lsdur-can1
    ctrl.selectObject.mockClear();
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="LSduR"]'));
    expect(ctrl.selectObject).not.toHaveBeenCalled();
    const lsdurBtns = view.getByTestId('module-object-picker-list').querySelectorAll('button');
    expect(lsdurBtns).toHaveLength(2);
    fireEvent.click(lsdurBtns[1]);
    expect(ctrl.selectObject).toHaveBeenCalledTimes(1);
    expect(ctrl.selectObject).toHaveBeenCalledWith('lsdur-can1');
    expect(ctrl.openDocument).not.toHaveBeenCalledWith({ kind: 'communication' });
  });

  test('inferred LSduR (CAN + PduR without explicit LSduR root) explains inference basis, guides to PduR/CanIf, never claims editable root or creates object', () => {
    const canRoot = makeModule('Can');
    const canIfRoot = makeModule('CanIf');
    const pdurRoot = makeModule('PduR');
    const projection = mockProjection({ objects: [canRoot, canIfRoot, pdurRoot] });

    expect(detectInferredLsduR(projection)).toEqual({
      inferred: true,
      evidence: ['PduR', 'CanIf'],
      upstreams: ['PduR', 'CanIf'],
    });
    expect(moduleConfigurationState('LSduR', projection, null, 'idle')).toBe('inferred');

    // Quick Open marks LSduR as inferred (never configured)
    const quickItems = buildQuickOpenItems(projection, null, [], null);
    const lsdurQuick = filterQuickOpenItems(quickItems, 'LSduR').modules.find(
      (m) => m.moduleId === 'LSduR',
    );
    expect(lsdurQuick?.configState).toBe('inferred');

    // ArchitectureCanvas card reflects inferred configState and muted dot (not verified green checkmark)
    const stageChange = vi.fn();
    const cardCtrl = mockController({
      workspace: mockWorkspace(),
      projection,
      stageChange,
    });
    const archView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller: cardCtrl }),
      ),
    );
    const lsdurCard = archView.container.querySelector('.mod-card[data-mod="LSduR"]');
    expect(lsdurCard?.getAttribute('data-present')).toBe('true');
    expect(lsdurCard?.getAttribute('data-config-state')).toBe('inferred');
    expect(lsdurCard?.querySelector('.status-icon-ok')).toBeNull();
    expect(lsdurCard?.querySelector('.status-dot.muted')).not.toBeNull();

    fireEvent.click(lsdurCard);
    expect(cardCtrl.clearActiveObject).toHaveBeenCalledTimes(1);
    expect(cardCtrl.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'LSduR',
        reason: 'inferred',
        inferredFrom: ['PduR', 'CanIf'],
        suggestedTargets: ['PduR', 'CanIf'],
      },
    });
    expect(cardCtrl.setUnconfiguredModuleHint).not.toHaveBeenCalled();
    expect(cardCtrl.openDocument).not.toHaveBeenCalledWith({ kind: 'communication' });
    expect(stageChange).not.toHaveBeenCalled();
    cleanup();

    // ConfigurationDocument renders honest inferred banner with upstream PduR & CanIf buttons
    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const cfgCtrl = mockController({
        workspace: mockWorkspace(),
        projection,
        activeObjectId: null,
        stageChange: vi.fn(),
        unconfiguredModuleHint: {
          moduleId: 'LSduR',
          reason: 'inferred',
          inferredFrom: ['PduR', 'CanIf'],
        },
      });
      const cfgView = render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(ConfigurationDocument, { controller: cfgCtrl }),
        ),
      );
      const banner = cfgView.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('LSduR');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('inferred');
      expect(banner.textContent).toContain('PduR / CanIf');

      fireEvent.click(cfgView.getByTestId('unconfigured-upstream-PduR'));
      expect(cfgCtrl.selectObject).toHaveBeenCalledWith('mod-pdur');
      expect(cfgCtrl.stageChange).not.toHaveBeenCalled();

      cfgCtrl.selectObject.mockClear();
      fireEvent.click(cfgView.getByTestId('unconfigured-upstream-CanIf'));
      expect(cfgCtrl.selectObject).toHaveBeenCalledWith('mod-canif');
      expect(cfgCtrl.stageChange).not.toHaveBeenCalled();
      cleanup();
    }

    // Pure non-CAN project treats LSduR as cleanly notConfigured (not inferred)
    const pureLinProj = mockProjection({ objects: [makeModule('Lin'), makeModule('LinIf')] });
    expect(detectInferredLsduR(pureLinProj)).toEqual({
      inferred: false,
      evidence: [],
      upstreams: [],
    });
    expect(
      resolveModuleNavigation(
        { moduleId: 'LSduR' },
        { projection: pureLinProj, linProjection: null },
      ),
    ).toEqual({
      kind: 'unconfigured',
      hint: { moduleId: 'LSduR', reason: 'notConfigured' },
    });
  });

  test('staying on CommunicationView NM sub-tab and selecting LSduR via Ctrl+P lands cleanly on explicit LSduR root (never swallowed by NM)', async () => {
    const projection = mockProjection({
      objects: [
        makeModule('Can'),
        makeContainer(
          'ctrl-0',
          'mod-can',
          '/Configuration/Can/CanController_0',
          '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        ),
        makeModule('CanIf'),
        makeModule('PduR'),
        makeModule('CanNm'),
        makeModule('LSduR'),
      ],
      sources: [
        { sourceId: 'src-ecuc', path: '/workspace/EcucValues.arxml', readonly: false, sha256: '1' },
      ],
    });

    const view = await openProjectInApp(projection);

    // 1. Enter CommunicationView NM sub-tab (simulating user parked on NM)
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="CanNm"]'));
    await waitFor(() => expect(view.getByTestId('comm-nm-panel')).toBeTruthy());

    // 2. Open Ctrl+P Quick Open, search LSduR, and select the LSduR module entry
    fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    const paletteInput = await view.findByRole('combobox');
    fireEvent.change(paletteInput, { target: { value: 'LSduR' } });
    const moduleItem = await waitFor(() => {
      const items = [...document.querySelectorAll('[cmdk-item]')];
      const hit = items.find((el) => el.getAttribute('data-value') === 'module:LSduR');
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(moduleItem);

    // 3. Must leave NM sub-tab and select explicit LSduR ECUC root object!
    await waitFor(() => {
      expect(view.queryByTestId('comm-nm-panel')).toBeNull();
      const heading = view.container.querySelector('[data-object-title="mod-lsdur"]');
      expect(heading?.textContent).toBe('LSduR');
    });
  });

  test('staying on CommunicationView NM sub-tab and selecting inferred LSduR leaves NM and shows upstream guidance banner', async () => {
    const projection = mockProjection({
      objects: [
        makeModule('Can'),
        makeContainer(
          'ctrl-0',
          'mod-can',
          '/Configuration/Can/CanController_0',
          '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        ),
        makeModule('CanIf'),
        makeModule('PduR'),
        makeModule('CanNm'),
      ],
      sources: [
        { sourceId: 'src-ecuc', path: '/workspace/EcucValues.arxml', readonly: false, sha256: '1' },
      ],
    });

    const view = await openProjectInApp(projection);

    // Park on NM sub-tab
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="CanNm"]'));
    await waitFor(() => expect(view.getByTestId('comm-nm-panel')).toBeTruthy());

    // Ctrl+P -> LSduR
    fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    const paletteInput = await view.findByRole('combobox');
    fireEvent.change(paletteInput, { target: { value: 'LSduR' } });
    const moduleItem = await waitFor(() => {
      const items = [...document.querySelectorAll('[cmdk-item]')];
      const hit = items.find((el) => el.getAttribute('data-value') === 'module:LSduR');
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(moduleItem);

    await waitFor(() => {
      expect(view.queryByTestId('comm-nm-panel')).toBeNull();
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('LSduR');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('inferred');
      expect(banner.textContent).toContain('PduR / CanIf');
    });
  });

  test('Problems routes BswM and LSduR findings directly to ECUC Locate (never SchedulingView or CommunicationView)', async () => {
    const bswmObj = makeContainer(
      'bswm-rule',
      'mod-bswm',
      '/Configuration/BswM/BswMRule_Startup',
      '/AUTOSAR/EcucDefs/BswM/BswMConfig/BswMArbitration/BswMRule',
    );
    const lsdurObj = makeContainer(
      'lsdur-route',
      'mod-lsdur',
      '/Configuration/LSduR/LSduRRoutingPath_0',
      '/AUTOSAR/EcucDefs/LSduR/LSduRRoutingTables/LSduRRoutingPath',
    );

    expect(
      resolveSmartFixRoute({ module: 'BswM', object: bswmObj, path: bswmObj.path }),
    ).toBeNull();
    expect(
      resolveSmartFixRoute({
        module: 'LSduR',
        object: lsdurObj,
        path: lsdurObj.path,
        comm: { channels: [{ id: 'CAN0', name: 'CAN0' }], frames: [] },
      }),
    ).toBeNull();

    const focusScheduling = vi.fn();
    const focusCommunication = vi.fn();
    const selectObject = vi.fn().mockResolvedValue(true);
    const ctrl = mockController({
      projection: mockProjection({
        objects: [makeModule('BswM'), bswmObj, makeModule('LSduR'), lsdurObj],
        sources: [{ sourceId: 'src-ecuc', path: 'Ecuc.arxml', readonly: false, sha256: '1' }],
      }),
      diagnostics: [
        {
          scope: 'definition',
          severity: 'error',
          code: 'BSWM_RULE_ERR',
          message: 'BswM rule error',
          remedy: null,
          file: 'Ecuc.arxml',
          path: bswmObj.path,
          sourceId: 'src-ecuc',
          objectId: bswmObj.objectId,
          fieldId: null,
        },
        {
          scope: 'definition',
          severity: 'error',
          code: 'LSDUR_ROUTE_ERR',
          message: 'LSduR route error',
          remedy: null,
          file: 'Ecuc.arxml',
          path: lsdurObj.path,
          sourceId: 'src-ecuc',
          objectId: lsdurObj.objectId,
          fieldId: null,
        },
      ],
      issues: [],
      integrationIssues: [],
      guardContext: vi.fn((_title, action) => action()),
      selectObject,
      focusScheduling,
      focusCommunication,
    });

    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ProblemsTable, { controller: ctrl }),
      ),
    );

    const bswmRow = view.container.querySelector('[data-problem-code="BSWM_RULE_ERR"]');
    expect(within(bswmRow).queryByTestId('problem-smart-fix-btn')).toBeNull();
    fireEvent.click(within(bswmRow).getByRole('button', { name: translate('action.locate') }));
    await waitFor(() => expect(selectObject).toHaveBeenCalledWith('bswm-rule'));

    const lsdurRow = view.container.querySelector('[data-problem-code="LSDUR_ROUTE_ERR"]');
    expect(within(lsdurRow).queryByTestId('problem-smart-fix-btn')).toBeNull();
    fireEvent.click(within(lsdurRow).getByRole('button', { name: translate('action.locate') }));
    await waitFor(() => expect(selectObject).toHaveBeenCalledWith('lsdur-route'));

    expect(focusScheduling).not.toHaveBeenCalled();
    expect(focusCommunication).not.toHaveBeenCalled();
  });

  test('executeModuleNavigation invokes stale-notice when picked candidate disappeared', () => {
    const ctrl = mockController({ projection: mockProjection({ objects: [] }) });
    const target = resolveModuleNavigation(
      { moduleId: 'BswM', objectId: 'deleted-bswm' },
      { projection: ctrl.projection, linProjection: null },
    );
    expect(target).toEqual({ kind: 'stale-notice', targetName: 'BswM' });
    executeModuleNavigation(ctrl, target, { translate });
    expect(ctrl.setNotice).toHaveBeenCalledWith(expect.objectContaining({ tone: 'warning' }));
    expect(ctrl.selectObject).not.toHaveBeenCalled();
  });

  test('Ctrl+P Quick Open opens multi-candidate BswM picker and selects chosen root without silent fallback', async () => {
    const bswmA = makeModule('BswM', {
      objectId: 'bswm-a',
      shortName: 'BswM_Alpha',
      path: '/Alpha/BswM_Alpha',
      sourceId: 'src-ecuc',
    });
    const bswmB = makeModule('BswM', {
      objectId: 'bswm-b',
      shortName: 'BswM_Beta',
      path: '/Beta/BswM_Beta',
      sourceId: 'src-ecuc',
    });
    const projection = mockProjection({
      objects: [makeModule('Os'), bswmA, bswmB],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/Phase0Ecu/EcucValues.arxml',
          readonly: false,
          sha256: '1',
        },
      ],
    });
    const view = await openProjectInApp(projection);

    fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    const paletteInput = await view.findByRole('combobox');
    fireEvent.change(paletteInput, { target: { value: 'BswM' } });
    const bswmModItem = await waitFor(() => {
      const hit = [...document.querySelectorAll('[cmdk-item]')].find(
        (el) => el.getAttribute('data-value') === 'module:BswM',
      );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(bswmModItem);

    const pickerList = await view.findByTestId('module-object-picker-list');
    const buttons = pickerList.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);

    await waitFor(() => {
      expect(view.container.querySelector('[data-object-title="bswm-b"]')).toBeTruthy();
    });
  });

  test('P2-4: unified LSduR inference keeps bare CanTp unconfigured and Can+PduR honest without fabricating CanIf', () => {
    // 1. Minimal bare CanTp root: diagnostics default services must NOT make overview infer LSduR
    const canTpOnly = mockProjection({ objects: [makeModule('CanTp')] });
    expect(detectInferredLsduR(canTpOnly)).toEqual({
      inferred: false,
      evidence: [],
      upstreams: [],
    });
    expect(moduleConfigurationState('LSduR', canTpOnly, null, 'idle')).toBe('unconfigured');
    const canTpTree = groupedObjectTree(canTpOnly.objects);
    const canTpMarks = new Map();
    const canTpComm = buildCommunicationModel(canTpOnly, null, [], canTpMarks, null);
    const canTpDiag = buildDiagnosticsModel(canTpOnly, null, []);
    const canTpSched = buildSchedulingModel(canTpOnly, null, [], canTpComm, canTpDiag);
    const canTpArch = buildArchitectureModel(
      canTpOnly,
      canTpTree,
      canTpMarks,
      null,
      canTpComm,
      canTpDiag,
      canTpSched,
    );
    expect(canTpDiag.enabledServiceCount).toBeGreaterThan(0);
    expect(canTpArch.modules.LSduR.present).toBe(false);
    expect(canTpArch.modules.LSduR.configState).toBe('unconfigured');
    expect(
      buildQuickOpenItems(canTpOnly, null, [], null).find(
        (i) => i.kind === 'module' && i.moduleId === 'LSduR',
      )?.configState,
    ).toBe('unconfigured');
    expect(
      resolveModuleNavigation(
        { moduleId: 'LSduR' },
        { projection: canTpOnly, linProjection: null },
      ),
    ).toEqual({
      kind: 'unconfigured',
      hint: { moduleId: 'LSduR', reason: 'notConfigured' },
    });

    const canTpCtrl = mockController({ workspace: mockWorkspace(), projection: canTpOnly });
    const canTpView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller: canTpCtrl }),
      ),
    );
    const canTpLsduRCard = canTpView.container.querySelector('.mod-card[data-mod="LSduR"]');
    expect(canTpLsduRCard?.getAttribute('data-present')).toBe('false');
    expect(canTpLsduRCard?.getAttribute('data-config-state')).toBe('unconfigured');
    expect(canTpLsduRCard?.textContent).toContain(translate('editor.arch.notConfigured'));
    fireEvent.click(canTpLsduRCard);
    expect(canTpCtrl.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'LSduR',
        reason: 'notConfigured',
      },
    });
    expect(canTpCtrl.setUnconfiguredModuleHint).not.toHaveBeenCalled();
    cleanup();

    // 2. Minimal Can + PduR (no CanIf): inferred from PduR / Can only — never lists nonexistent CanIf
    const canPdurOnly = mockProjection({ objects: [makeModule('Can'), makeModule('PduR')] });
    expect(detectInferredLsduR(canPdurOnly)).toEqual({
      inferred: true,
      evidence: ['PduR', 'Can'],
      upstreams: ['PduR', 'Can'],
    });
    expect(moduleConfigurationState('LSduR', canPdurOnly, null, 'idle')).toBe('inferred');
    expect(
      buildQuickOpenItems(canPdurOnly, null, [], null).find(
        (i) => i.kind === 'module' && i.moduleId === 'LSduR',
      )?.configState,
    ).toBe('inferred');
    const canPdurCtrl = mockController({ workspace: mockWorkspace(), projection: canPdurOnly });
    const canPdurView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller: canPdurCtrl }),
      ),
    );
    const canPdurCard = canPdurView.container.querySelector('.mod-card[data-mod="LSduR"]');
    expect(canPdurCard?.getAttribute('data-present')).toBe('true');
    expect(canPdurCard?.getAttribute('data-config-state')).toBe('inferred');
    fireEvent.click(canPdurCard);
    expect(canPdurCtrl.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'LSduR',
        reason: 'inferred',
        inferredFrom: ['PduR', 'Can'],
        suggestedTargets: ['PduR', 'Can'],
      },
    });
    expect(canPdurCtrl.setUnconfiguredModuleHint).not.toHaveBeenCalled();
    cleanup();

    // Banner copy & clickable upstream targets match PduR / Can only (zero CanIf button or text)
    const cfgCtrl = mockController({
      workspace: mockWorkspace(),
      projection: canPdurOnly,
      activeObjectId: null,
      unconfiguredModuleHint: {
        moduleId: 'LSduR',
        reason: 'inferred',
        inferredFrom: ['PduR', 'Can'],
        suggestedTargets: ['PduR', 'Can'],
      },
    });
    const cfgView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ConfigurationDocument, { controller: cfgCtrl }),
      ),
    );
    const banner = cfgView.getByTestId('unconfigured-module-banner');
    expect(banner.textContent).toContain('PduR / Can');
    expect(banner.textContent).not.toContain('CanIf');
    expect(cfgView.queryByTestId('unconfigured-upstream-CanIf')).toBeNull();
    fireEvent.click(cfgView.getByTestId('unconfigured-upstream-PduR'));
    expect(cfgCtrl.selectObject).toHaveBeenCalledWith('mod-pdur');
    cfgCtrl.selectObject.mockClear();
    fireEvent.click(cfgView.getByTestId('unconfigured-upstream-Can'));
    expect(cfgCtrl.selectObject).toHaveBeenCalledWith('mod-can');
  });

  test('P2-5: ArchitectureCanvas Focus Configured excludes inferred LSduR from filter & count while retaining full-view topology', () => {
    const inferredProj = mockProjection({
      objects: [makeModule('Can'), makeModule('CanIf'), makeModule('PduR')],
    });
    const explicitProj = mockProjection({
      objects: [makeModule('Can'), makeModule('CanIf'), makeModule('PduR'), makeModule('LSduR')],
    });

    const infView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, {
          controller: mockController({ workspace: mockWorkspace(), projection: inferredProj }),
        }),
      ),
    );
    const infScopeBtn = infView.getByTestId('arch-scope-configured');
    const infCount = Number(infScopeBtn.textContent.match(/\d+/)?.[0] ?? -1);
    // Full view keeps inferred LSduR card and topology edges
    const infCardAll = infView.container.querySelector('.mod-card[data-mod="LSduR"]');
    expect(infCardAll?.getAttribute('data-present')).toBe('true');
    expect(infCardAll?.getAttribute('data-config-state')).toBe('inferred');
    fireEvent.mouseEnter(infCardAll);
    expect(infView.container.querySelector('[data-edge="PduR->LSduR"]')).toBeTruthy();
    expect(infView.container.querySelector('[data-edge="LSduR->CanIf"]')).toBeTruthy();
    fireEvent.mouseLeave(infCardAll);

    // Focus Configured hides inferred LSduR
    fireEvent.click(infScopeBtn);
    expect(infView.container.querySelector('.mod-card[data-mod="LSduR"]')).toBeNull();
    expect(infView.container.querySelector('.mod-card[data-mod="PduR"]')).not.toBeNull();
    cleanup();

    // Explicit LSduR IS shown under Focus Configured and increments configured count by 1
    const expView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, {
          controller: mockController({ workspace: mockWorkspace(), projection: explicitProj }),
        }),
      ),
    );
    const expScopeBtn = expView.getByTestId('arch-scope-configured');
    const expCount = Number(expScopeBtn.textContent.match(/\d+/)?.[0] ?? -1);
    expect(expCount).toBe(infCount + 1);
    fireEvent.click(expScopeBtn);
    const expCard = expView.container.querySelector('.mod-card[data-mod="LSduR"]');
    expect(expCard).not.toBeNull();
    expect(expCard?.getAttribute('data-config-state')).toBe('configured');
  });

  test('P1-1: module navigation from ConfigurationDocument All Objects sub-tab switches to Container view after guard approval while preserving normal table row selection', async () => {
    const canRoot = makeModule('Can');
    const canIfRoot = makeModule('CanIf');
    const pdurRoot = makeModule('PduR');
    const bswmA = makeModule('BswM', {
      objectId: 'bswm-a',
      shortName: 'BswM_A',
      path: '/A/BswM_A',
    });
    const bswmB = makeModule('BswM', {
      objectId: 'bswm-b',
      shortName: 'BswM_B',
      path: '/B/BswM_B',
    });
    const projection = mockProjection({
      objects: [canRoot, canIfRoot, pdurRoot, bswmA, bswmB],
      fields: [makeField('f-canif', 'mod-canif', '/AUTOSAR/EcucDefs/CanIf/ParamA', '10')],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/Phase0Ecu/EcucValues.arxml',
          readonly: false,
          sha256: '1',
        },
      ],
    });
    const view = await openProjectInApp(projection);

    // Open Configuration document and switch to "全部对象" sub-tab
    fireEvent.click(view.getByRole('button', { name: translate('editor.views.ecucTree') }));
    const allObjectsTab = await view.findByRole('tab', {
      name: translate('editor.container.allObjects'),
    });
    const containerTab = view.getByRole('tab', { name: translate('editor.container.view') });
    fireEvent.click(allObjectsTab);
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');
    expect(view.container.querySelector('.object-table')).toBeTruthy();

    // 1. Ordinary table row click stays on All Objects table
    const canIfRow = view.container.querySelector('.object-table [data-object-row="mod-canif"]');
    fireEvent.click(within(canIfRow).getByRole('button', { name: 'CanIf' }));
    await waitFor(() => expect(canIfRow.getAttribute('aria-current')).toBe('true'));
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');
    expect(view.container.querySelector('.object-table')).toBeTruthy();

    // 2. Unconfigured module (Xcp) via Ctrl+P switches to Container view & renders visible banner
    await selectQuickOpenEntry(view, 'Xcp', 'module:Xcp');
    await waitFor(() => {
      expect(containerTab.getAttribute('aria-selected')).toBe('true');
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('Xcp');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('notConfigured');
    });

    // 3. Return to All Objects -> Inferred LSduR via Ctrl+P switches back to Container view with inferred banner
    fireEvent.click(allObjectsTab);
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');
    await selectQuickOpenEntry(view, 'LSduR', 'module:LSduR');
    await waitFor(() => {
      expect(containerTab.getAttribute('aria-selected')).toBe('true');
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('LSduR');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('inferred');
      expect(banner.textContent).toContain('PduR / CanIf');
    });

    // 4. Return to All Objects -> Single-root CanIf object via Ctrl+P switches to Container view
    fireEvent.click(allObjectsTab);
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');
    await selectQuickOpenEntry(view, 'CanIf', 'object:mod-canif');
    await waitFor(() => {
      expect(containerTab.getAttribute('aria-selected')).toBe('true');
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy();
    });

    // 5. Stage a draft on mod-canif, return to All Objects, Ctrl+P -> Multi-root BswM:
    //    Cancel picker keeps All Objects; choosing candidate hits Draft Guard -> Cancel keeps All Objects;
    //    Discard & continue switches to Container view showing chosen BswM root!
    fireEvent.change(view.container.querySelector('[data-field-id="f-canif"]'), {
      target: { value: '42' },
    });
    fireEvent.click(allObjectsTab);
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');

    await selectQuickOpenEntry(view, 'BswM', 'module:BswM');
    const pickerDialog = await view.findByRole('dialog');
    fireEvent.click(within(pickerDialog).getByRole('button', { name: translate('action.cancel') }));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');

    await selectQuickOpenEntry(view, 'BswM', 'module:BswM');
    const pickerBtns = (await view.findByTestId('module-object-picker-list')).querySelectorAll(
      'button',
    );
    fireEvent.click(pickerBtns[1]);
    const guardCancelDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(guardCancelDialog).getByRole('button', { name: translate('action.cancel') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');
    expect(view.container.querySelector('.object-table')).toBeTruthy();

    await selectQuickOpenEntry(view, 'BswM', 'module:BswM');
    const pickerBtns2 = (await view.findByTestId('module-object-picker-list')).querySelectorAll(
      'button',
    );
    fireEvent.click(pickerBtns2[1]);
    const guardDiscardDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(guardDiscardDialog).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => {
      expect(containerTab.getAttribute('aria-selected')).toBe('true');
      expect(view.container.querySelector('[data-object-title="bswm-b"]')).toBeTruthy();
    });
  });

  test('R3 P1-1: unconfigured BswM and inferred LSduR via Ctrl+P honor Draft Guard from All Objects (Cancel preserves state; Discard continues)', async () => {
    const canRoot = makeModule('Can');
    const canIfRoot = makeModule('CanIf');
    const pdurRoot = makeModule('PduR');
    const projection = mockProjection({
      objects: [canRoot, canIfRoot, pdurRoot],
      fields: [makeField('f-canif', 'mod-canif', '/AUTOSAR/EcucDefs/CanIf/ParamA', '10')],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/Phase0Ecu/EcucValues.arxml',
          readonly: false,
          sha256: '1',
        },
      ],
    });
    const view = await openProjectInApp(projection);

    // Select mod-canif, stage a draft, and switch to All Objects sub-tab
    await selectQuickOpenEntry(view, 'CanIf', 'object:mod-canif');
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy(),
    );
    fireEvent.change(view.container.querySelector('[data-field-id="f-canif"]'), {
      target: { value: '42' },
    });
    const allObjectsTab = await view.findByRole('tab', {
      name: translate('editor.container.allObjects'),
    });
    const containerTab = view.getByRole('tab', { name: translate('editor.container.view') });
    fireEvent.click(allObjectsTab);
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');

    // 1a. Unconfigured BswM -> Draft Guard -> Cancel preserves sub-tab, active object, draft, and absence of banner
    await selectQuickOpenEntry(view, 'BswM', 'module:BswM');
    const bswmCancelDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(bswmCancelDialog).getByRole('button', { name: translate('action.cancel') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');
    expect(
      view.container
        .querySelector('.object-table [data-object-row="mod-canif"]')
        ?.getAttribute('aria-current'),
    ).toBe('true');
    expect(view.queryByTestId('unconfigured-module-banner')).toBeNull();

    // 2a. Inferred LSduR -> Draft Guard -> Cancel preserves sub-tab, active object, draft, and absence of banner
    await selectQuickOpenEntry(view, 'LSduR', 'module:LSduR');
    const lsdurCancelDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(lsdurCancelDialog).getByRole('button', { name: translate('action.cancel') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');
    expect(
      view.container
        .querySelector('.object-table [data-object-row="mod-canif"]')
        ?.getAttribute('aria-current'),
    ).toBe('true');
    expect(view.queryByTestId('unconfigured-module-banner')).toBeNull();

    // Confirm the staged draft value is still intact on mod-canif, then return to All Objects
    fireEvent.click(containerTab);
    await waitFor(() => {
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy();
      expect(view.container.querySelector('[data-field-id="f-canif"]')?.value).toBe('42');
    });
    fireEvent.click(allObjectsTab);
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');

    // 1b. Unconfigured BswM -> Discard & continue switches to Container view with BswM banner
    await selectQuickOpenEntry(view, 'BswM', 'module:BswM');
    const bswmDiscardDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(bswmDiscardDialog).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => {
      expect(containerTab.getAttribute('aria-selected')).toBe('true');
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('BswM');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('notConfigured');
    });

    // 2b. Re-stage draft on mod-canif, return to All Objects -> Inferred LSduR -> Discard & continue
    await selectQuickOpenEntry(view, 'CanIf', 'object:mod-canif');
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy(),
    );
    fireEvent.change(view.container.querySelector('[data-field-id="f-canif"]'), {
      target: { value: '55' },
    });
    fireEvent.click(allObjectsTab);
    expect(allObjectsTab.getAttribute('aria-selected')).toBe('true');

    await selectQuickOpenEntry(view, 'LSduR', 'module:LSduR');
    const lsdurDiscardDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(lsdurDiscardDialog).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => {
      expect(containerTab.getAttribute('aria-selected')).toBe('true');
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('LSduR');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('inferred');
      expect(banner.textContent).toContain('PduR / CanIf');
    });
    // Draft was cleared on continue: returning to CanIf via upstream CTA needs no guard and shows original value
    fireEvent.click(view.getByTestId('unconfigured-upstream-CanIf'));
    await waitFor(() => {
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy();
      expect(view.container.querySelector('[data-field-id="f-canif"]')?.value).toBe('10');
    });
    expect(view.queryByRole('alertdialog')).toBeNull();
  });

  test('R4 P1: ArchitectureCanvas right-click openInEcucTree & SystemIoOverviewView update unconfiguredModuleHint and configurationViewSeq atomically inside Draft Guard', async () => {
    const canRoot = makeModule('Can');
    const canIfRoot = makeModule('CanIf');
    const pdurRoot = makeModule('PduR');
    const projection = mockProjection({
      objects: [canRoot, canIfRoot, pdurRoot],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/Phase0Ecu/EcucValues.arxml',
          readonly: false,
          sha256: '1',
        },
      ],
    });
    const draftChange = {
      op: 'create-instance',
      changeId: 'draft-1',
      parent: { kind: 'existing', objectId: 'mod-canif' },
      sourceId: 'src-ecuc',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
      shortName: 'DraftInit',
    };
    const makeSession = (overrides = {}) => {
      const stateRef = {
        current: {
          ...initialState(),
          workspace: mockWorkspace(),
          projection,
          activeObjectId: 'mod-canif',
          objectSelection: ['mod-canif'],
          changes: [draftChange],
          configurationViewSeq: 5,
          unconfiguredModuleHint: null,
          plannedModuleHelp: { name: 'CDD', description: 'demo' },
          ...overrides,
        },
      };
      const sess = {
        state: stateRef.current,
        stateRef,
        capabilitiesRef: { current: mockCapabilities({ hasWorkspace: true }) },
        epoch: { current: 1 },
        running: { current: false },
        pendingGuard: { current: null },
        pendingReplacement: { current: null },
        changeConfirmation: { current: null },
        call: vi.fn(),
        patchState(patch) {
          stateRef.current = { ...stateRef.current, ...patch };
          sess.state = stateRef.current;
        },
        field(key) {
          return (value) =>
            sess.patchState({
              [key]: typeof value === 'function' ? value(stateRef.current[key]) : value,
            });
        },
      };
      return sess;
    };

    const sess = makeSession();
    const actions = createProjectActions(sess, {});
    const setUnconfiguredModuleHint = vi.fn((next) => {
      const cur = sess.stateRef.current;
      const resolved = typeof next === 'function' ? next(cur.unconfiguredModuleHint) : next;
      sess.patchState({
        unconfiguredModuleHint: resolved,
        ...(resolved !== null ? { configurationViewSeq: (cur.configurationViewSeq ?? 0) + 1 } : {}),
      });
    });
    const ctrl = withCommands(
      mockController({
        ...sess.stateRef.current,
        clearActiveObject: actions.clearActiveObject,
        guardContext: actions.guardContext,
        openDocument: actions.openDocument,
        setUnconfiguredModuleHint,
        setPlannedModuleHelp: sess.field('plannedModuleHelp'),
      }),
    );

    const archView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, { controller: ctrl }),
      ),
    );

    // 1. Right-click unconfigured BswM -> "Open in ECUC tree" -> Draft Guard -> Cancel
    const bswmCard = archView.container.querySelector('.mod-card[data-mod="BswM"]');
    fireEvent.contextMenu(bswmCard);
    const bswmMenu = within(await archView.findByRole('menu'));
    fireEvent.click(
      bswmMenu.getByRole('menuitem', { name: translate('editor.arch.openInEcucTree') }),
    );
    expect(sess.stateRef.current.guard).not.toBeNull();
    expect(sess.stateRef.current.unconfiguredModuleHint).toBeNull();
    expect(sess.stateRef.current.configurationViewSeq).toBe(5);
    expect(sess.stateRef.current.activeObjectId).toBe('mod-canif');
    expect(sess.stateRef.current.changes).toEqual([draftChange]);
    expect(sess.stateRef.current.plannedModuleHelp).toEqual({ name: 'CDD', description: 'demo' });
    expect(setUnconfiguredModuleHint).not.toHaveBeenCalled();

    await actions.resolveGuard('cancel');
    expect(sess.stateRef.current.guard).toBeNull();
    expect(sess.stateRef.current.unconfiguredModuleHint).toBeNull();
    expect(sess.stateRef.current.configurationViewSeq).toBe(5);
    expect(sess.stateRef.current.activeObjectId).toBe('mod-canif');
    expect(sess.stateRef.current.changes).toEqual([draftChange]);
    expect(sess.stateRef.current.plannedModuleHelp).toEqual({ name: 'CDD', description: 'demo' });

    // 2. Right-click inferred LSduR -> "Open in ECUC tree" -> Draft Guard -> Cancel
    const lsdurCard = archView.container.querySelector('.mod-card[data-mod="LSduR"]');
    fireEvent.contextMenu(lsdurCard);
    const lsdurMenu = within(await archView.findByRole('menu'));
    fireEvent.click(
      lsdurMenu.getByRole('menuitem', { name: translate('editor.arch.openInEcucTree') }),
    );
    expect(sess.stateRef.current.guard).not.toBeNull();
    expect(sess.stateRef.current.unconfiguredModuleHint).toBeNull();
    expect(sess.stateRef.current.configurationViewSeq).toBe(5);

    await actions.resolveGuard('cancel');
    expect(sess.stateRef.current.unconfiguredModuleHint).toBeNull();
    expect(sess.stateRef.current.configurationViewSeq).toBe(5);
    expect(sess.stateRef.current.activeObjectId).toBe('mod-canif');
    expect(sess.stateRef.current.changes).toEqual([draftChange]);

    // 3. Repeat inferred LSduR -> Draft Guard -> Discard & continue -> atomic hint & single seq bump
    fireEvent.contextMenu(lsdurCard);
    const lsdurMenu2 = within(await archView.findByRole('menu'));
    fireEvent.click(
      lsdurMenu2.getByRole('menuitem', { name: translate('editor.arch.openInEcucTree') }),
    );
    expect(sess.stateRef.current.guard).not.toBeNull();
    await actions.resolveGuard('discard');
    expect(sess.stateRef.current.activeObjectId).toBeNull();
    expect(sess.stateRef.current.changes).toEqual([]);
    expect(sess.stateRef.current.plannedModuleHelp).toBeNull();
    expect(sess.stateRef.current.unconfiguredModuleHint).toEqual({
      moduleId: 'LSduR',
      reason: 'inferred',
      inferredFrom: ['PduR', 'CanIf'],
      suggestedTargets: ['PduR', 'CanIf'],
    });
    expect(sess.stateRef.current.configurationViewSeq).toBe(6);
    expect(setUnconfiguredModuleHint).not.toHaveBeenCalled();

    // 4. Plain BreadcrumbBar clearActiveObject() resets unconfiguredModuleHint back to null
    await actions.clearActiveObject();
    expect(sess.stateRef.current.unconfiguredModuleHint).toBeNull();
    expect(sess.stateRef.current.configurationViewSeq).toBe(7);
    cleanup();

    // 5. SystemIoOverviewView unconfigured button also routes atomically through Draft Guard
    const sysSess = makeSession({ configurationViewSeq: 10 });
    const sysActions = createProjectActions(sysSess, {});
    const sysCtrl = withCommands(
      mockController({
        ...sysSess.stateRef.current,
        clearActiveObject: sysActions.clearActiveObject,
        guardContext: sysActions.guardContext,
        openDocument: sysActions.openDocument,
        setUnconfiguredModuleHint: vi.fn(),
      }),
    );
    const sysView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(SystemIoOverviewView, { controller: sysCtrl }),
      ),
    );
    fireEvent.click(sysView.getByTestId('sysio-open-ecuc-Pwm'));
    expect(sysSess.stateRef.current.guard).not.toBeNull();
    expect(sysSess.stateRef.current.unconfiguredModuleHint).toBeNull();
    expect(sysSess.stateRef.current.configurationViewSeq).toBe(10);
    await sysActions.resolveGuard('cancel');
    expect(sysSess.stateRef.current.unconfiguredModuleHint).toBeNull();
    expect(sysSess.stateRef.current.configurationViewSeq).toBe(10);
    expect(sysSess.stateRef.current.activeObjectId).toBe('mod-canif');

    fireEvent.click(sysView.getByTestId('sysio-open-ecuc-Pwm'));
    await sysActions.resolveGuard('discard');
    expect(sysSess.stateRef.current.activeObjectId).toBeNull();
    expect(sysSess.stateRef.current.unconfiguredModuleHint).toEqual({
      moduleId: 'Pwm',
      reason: 'notConfigured',
    });
    expect(sysSess.stateRef.current.configurationViewSeq).toBe(11);
    expect(sysCtrl.setUnconfiguredModuleHint).not.toHaveBeenCalled();
    cleanup();

    // 6. Compatibility fallback: mock controller without clearActiveObject still uses openDocument + setUnconfiguredModuleHint (guarded if guardContext exists)
    const fallbackOpen = vi.fn();
    const fallbackHint = vi.fn();
    const fallbackHelp = vi.fn();
    let capturedAction = null;
    const fallbackGuard = vi.fn((_title, fn) => {
      capturedAction = fn;
    });
    executeModuleNavigation(
      {
        setPlannedModuleHelp: fallbackHelp,
        setUnconfiguredModuleHint: fallbackHint,
        setInspectorTab: vi.fn(),
        setInspectorVisible: vi.fn(),
        guardContext: fallbackGuard,
        selectObject: vi.fn(),
        openDocument: fallbackOpen,
        setCommFocus: vi.fn(),
        setDiagFocus: vi.fn(),
      },
      { kind: 'unconfigured', hint: { moduleId: 'BswM', reason: 'notConfigured' } },
      { translate },
    );
    expect(fallbackGuard).toHaveBeenCalledTimes(1);
    expect(fallbackOpen).not.toHaveBeenCalled();
    expect(fallbackHint).not.toHaveBeenCalled();
    capturedAction();
    expect(fallbackHelp).toHaveBeenCalledWith(null);
    expect(fallbackOpen).toHaveBeenCalledWith({ kind: 'configuration' });
    expect(fallbackHint).toHaveBeenCalledWith({ moduleId: 'BswM', reason: 'notConfigured' });
  });

  test('R4 P1 (App E2E): ArchitectureCanvas right-click openInEcucTree on unconfigured BswM & inferred LSduR with unsaved draft leaves zero stale banner on Cancel + BreadcrumbBar return, and shows banner on Discard', async () => {
    const canRoot = makeModule('Can');
    const canIfRoot = makeModule('CanIf');
    const pdurRoot = makeModule('PduR');
    const projection = mockProjection({
      objects: [canRoot, canIfRoot, pdurRoot],
      fields: [makeField('f-canif', 'mod-canif', '/AUTOSAR/EcucDefs/CanIf/ParamA', '10')],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/Phase0Ecu/EcucValues.arxml',
          readonly: false,
          sha256: '1',
        },
      ],
    });
    const view = await openProjectInApp(projection);

    // Stage an unapplied draft on mod-canif
    await selectQuickOpenEntry(view, 'CanIf', 'object:mod-canif');
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy(),
    );
    fireEvent.change(view.container.querySelector('[data-field-id="f-canif"]'), {
      target: { value: '42' },
    });

    const openArchitectureView = async () => {
      fireEvent.click(view.getByRole('button', { name: translate('shell.document.architecture') }));
      await waitFor(() => expect(view.getByTestId('architecture-canvas')).toBeTruthy());
    };

    const triggerContextOpenInTree = async (modId) => {
      const card = view.container.querySelector(`.mod-card[data-mod="${modId}"]`);
      expect(card).toBeTruthy();
      fireEvent.contextMenu(card);
      const menu = within(await view.findByRole('menu'));
      fireEvent.click(
        menu.getByRole('menuitem', { name: translate('editor.arch.openInEcucTree') }),
      );
    };

    // 1. Return to ArchitectureCanvas, right-click unconfigured BswM & inferred LSduR -> Cancel on Draft Guard
    await openArchitectureView();
    await triggerContextOpenInTree('BswM');
    const bswmCancelDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(bswmCancelDialog).getByRole('button', { name: translate('action.cancel') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());

    await triggerContextOpenInTree('LSduR');
    const lsdurCancelDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(lsdurCancelDialog).getByRole('button', { name: translate('action.cancel') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());

    // Active object & staged draft are preserved when returning to Configuration view
    fireEvent.click(view.getByRole('button', { name: translate('editor.views.ecucTree') }));
    await waitFor(() => {
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy();
      expect(view.container.querySelector('[data-field-id="f-canif"]')?.value).toBe('42');
    });

    // Clicking BreadcrumbBar project chip to return to Configuration overview must NOT resurrect any cancelled banner
    const projectChip = view.container.querySelector('.project-chip');
    expect(projectChip).toBeTruthy();
    fireEvent.click(projectChip);
    const breadcrumbGuard = await view.findByRole('alertdialog');
    fireEvent.click(
      within(breadcrumbGuard).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => {
      expect(view.container.querySelector('.configuration-document')).toBeTruthy();
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeNull();
    });
    expect(view.queryByTestId('unconfigured-module-banner')).toBeNull();

    // 2. Re-stage draft -> Architecture right-click BswM -> Discard & continue -> shows BswM banner
    await selectQuickOpenEntry(view, 'CanIf', 'object:mod-canif');
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy(),
    );
    fireEvent.change(view.container.querySelector('[data-field-id="f-canif"]'), {
      target: { value: '55' },
    });
    await openArchitectureView();
    await triggerContextOpenInTree('BswM');
    const bswmDiscardDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(bswmDiscardDialog).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => {
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('BswM');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('notConfigured');
    });

    // 3. Re-stage draft -> Architecture right-click LSduR -> Discard & continue -> shows inferred LSduR banner
    await selectQuickOpenEntry(view, 'CanIf', 'object:mod-canif');
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="mod-canif"]')).toBeTruthy(),
    );
    fireEvent.change(view.container.querySelector('[data-field-id="f-canif"]'), {
      target: { value: '66' },
    });
    await openArchitectureView();
    await triggerContextOpenInTree('LSduR');
    const lsdurDiscardDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(lsdurDiscardDialog).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => {
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('LSduR');
      expect(banner.getAttribute('data-unconfigured-reason')).toBe('inferred');
      expect(banner.textContent).toContain('PduR / CanIf');
    });
  });

  test('P1-2: project switch/leave clears unconfigured hints & focus requests; projection refresh reconciles roots, LSduR evidence, and deleted targets', () => {
    const canRoot = makeModule('Can');
    const canIfRoot = makeModule('CanIf');
    const pdurRoot = makeModule('PduR');
    const bswmRoot = makeModule('BswM');
    const lsdurRoot = makeModule('LSduR');
    const projA = mockProjection({
      projectPath: '/workspace/ProjectA',
      objects: [canRoot, canIfRoot, pdurRoot],
    });
    const projB = mockProjection({
      projectPath: '/workspace/ProjectB',
      objects: [canRoot, bswmRoot, lsdurRoot],
    });

    // 1. Project A -> Project B switch clears both hint and focus request
    let domains = reduceWorkbench(initialDomains(), {
      workspace: mockWorkspace({ name: 'ProjectA', files: ['/workspace/ProjectA/a.arxml'] }),
      projection: projA,
      activeObjectId: 'mod-canif',
      changes: [
        {
          op: 'create-instance',
          changeId: 'chg-1',
          parent: { kind: 'existing', objectId: 'mod-canif' },
          sourceId: 'src-ecuc',
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
          shortName: '',
        },
      ],
      unconfiguredModuleHint: { moduleId: 'BswM', reason: 'notConfigured' },
      inspectorFocusRequest: { kind: 'creation', changeId: 'chg-1', objectId: 'mod-canif', seq: 1 },
    });
    expect(domains.shell.unconfiguredModuleHint).not.toBeNull();
    expect(domains.shell.inspectorFocusRequest).not.toBeNull();

    const switched = reduceWorkbench(domains, {
      workspace: mockWorkspace({ name: 'ProjectB', files: ['/workspace/ProjectB/b.arxml'] }),
      projection: projB,
    });
    expect(switched.shell.unconfiguredModuleHint).toBeNull();
    expect(switched.shell.inspectorFocusRequest).toBeNull();

    // Leaving project (workspace: null) also clears both
    const closed = reduceWorkbench(domains, { workspace: null, projection: null });
    expect(closed.shell.unconfiguredModuleHint).toBeNull();
    expect(closed.shell.inspectorFocusRequest).toBeNull();

    // 2. Same-project refresh adding explicit BswM root clears unconfigured BswM hint
    const withBswmAdded = reconcileProjectionSelection(
      workbenchSnapshot(domains),
      mockProjection({ projectPath: '/workspace/ProjectA', objects: [...projA.objects, bswmRoot] }),
    );
    expect(withBswmAdded.unconfiguredModuleHint).toBeNull();
    expect(withBswmAdded.inspectorFocusRequest).toEqual({
      kind: 'creation',
      changeId: 'chg-1',
      objectId: 'mod-canif',
      seq: 1,
    });

    // 3. Same-project refresh updates LSduR inferred evidence when CanIf is removed, and clears once LSduR root is added
    const lsdurInferredState = workbenchSnapshot(
      reduceWorkbench(initialDomains(), {
        workspace: mockWorkspace({ name: 'ProjectA' }),
        projection: projA,
        unconfiguredModuleHint: {
          moduleId: 'LSduR',
          reason: 'inferred',
          inferredFrom: ['PduR', 'CanIf'],
          suggestedTargets: ['PduR', 'CanIf'],
        },
      }),
    );
    const canPdurRefresh = reconcileProjectionSelection(
      lsdurInferredState,
      mockProjection({ projectPath: '/workspace/ProjectA', objects: [canRoot, pdurRoot] }),
    );
    expect(canPdurRefresh.unconfiguredModuleHint).toEqual({
      moduleId: 'LSduR',
      reason: 'inferred',
      inferredFrom: ['PduR', 'Can'],
      suggestedTargets: ['PduR', 'Can'],
    });
    const lsdurAddedRefresh = reconcileProjectionSelection(
      lsdurInferredState,
      mockProjection({
        projectPath: '/workspace/ProjectA',
        objects: [...projA.objects, lsdurRoot],
      }),
    );
    expect(lsdurAddedRefresh.unconfiguredModuleHint).toBeNull();

    // 4. Same-project refresh deleting target clears BOTH creation and rename inspectorFocusRequest
    const creationDeleted = reconcileProjectionSelection(
      workbenchSnapshot(domains),
      mockProjection({ projectPath: '/workspace/ProjectA', objects: [canRoot, pdurRoot] }),
    );
    expect(creationDeleted.inspectorFocusRequest).toBeNull();

    const renameDomains = reduceWorkbench(initialDomains(), {
      workspace: mockWorkspace({ name: 'ProjectA' }),
      projection: projA,
      activeObjectId: 'mod-canif',
      inspectorFocusRequest: { kind: 'rename', objectId: 'mod-canif', seq: 2 },
    });
    const renameDeleted = reconcileProjectionSelection(
      workbenchSnapshot(renameDomains),
      mockProjection({ projectPath: '/workspace/ProjectA', objects: [canRoot, pdurRoot] }),
    );
    expect(renameDeleted.inspectorFocusRequest).toBeNull();
    const renameReadonly = reduceWorkbench(renameDomains, {
      projection: mockProjection({
        projectPath: '/workspace/ProjectA',
        objects: [canRoot, makeModule('CanIf', { writable: false }), pdurRoot],
      }),
    });
    expect(renameReadonly.shell.inspectorFocusRequest).toBeNull();
  });

  test('R3 P2-1: creation inspectorFocusRequest clears when same-project refresh flips parent writable to false while changeId remains staged, and ObjectInspector consumes without stealing focus', async () => {
    const canRoot = makeModule('Can');
    const canIfWritable = makeModule('CanIf', { writable: true });
    const canIfReadonly = makeModule('CanIf', { writable: false });
    const pdurRoot = makeModule('PduR');
    const stagedCreation = {
      op: 'create-instance',
      changeId: 'chg-readonly-parent',
      parent: { kind: 'existing', objectId: 'mod-canif' },
      sourceId: 'src-ecuc',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
      shortName: '',
    };
    const writableProj = mockProjection({
      projectPath: '/workspace/ProjectA',
      objects: [canRoot, canIfWritable, pdurRoot],
    });
    const readonlyProj = mockProjection({
      projectPath: '/workspace/ProjectA',
      objects: [canRoot, canIfReadonly, pdurRoot],
    });

    const domains = reduceWorkbench(initialDomains(), {
      workspace: mockWorkspace({ name: 'ProjectA', files: ['/workspace/ProjectA/a.arxml'] }),
      projection: writableProj,
      activeObjectId: 'mod-canif',
      changes: [stagedCreation],
      inspectorFocusRequest: {
        kind: 'creation',
        changeId: 'chg-readonly-parent',
        objectId: 'mod-canif',
        seq: 7,
      },
    });
    expect(domains.shell.inspectorFocusRequest).not.toBeNull();

    // Same-project projection refresh flips parent writable -> false while changeId stays in changes
    const reconciled = reconcileProjectionSelection(workbenchSnapshot(domains), readonlyProj);
    expect(reconciled.inspectorFocusRequest).toBeNull();

    const reduced = reduceWorkbench(domains, { projection: readonlyProj });
    expect(reduced.editing.changes).toEqual([stagedCreation]);
    expect(reduced.shell.inspectorFocusRequest).toBeNull();

    // Consumer guard in ObjectInspector also consumes stale creation focus request on read-only parent without stealing focus
    const consumeInspectorFocus = vi.fn();
    const inspectorCtrl = withCommands(
      mockController({
        workspace: mockWorkspace({ name: 'ProjectA' }),
        projection: readonlyProj,
        activeObjectId: 'mod-canif',
        objectSelection: ['mod-canif'],
        inspectorTab: 'help',
        changes: [stagedCreation],
        inspectorFocusRequest: {
          kind: 'creation',
          changeId: 'chg-readonly-parent',
          objectId: 'mod-canif',
          seq: 7,
        },
        consumeInspectorFocus,
      }),
    );
    const externalAnchor = document.createElement('button');
    externalAnchor.textContent = 'External Focus Anchor';
    document.body.appendChild(externalAnchor);
    externalAnchor.focus();
    expect(document.activeElement).toBe(externalAnchor);

    try {
      const view = render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(ObjectInspector, {
            controller: inspectorCtrl,
            inspectorReady: true,
          }),
        ),
      );
      await waitFor(() => expect(consumeInspectorFocus).toHaveBeenCalledWith(7));
      expect(view.queryByTestId('inspector-actions-disclosure')).toBeNull();
      expect(document.activeElement).toBe(externalAnchor);
    } finally {
      externalAnchor.remove();
    }
  });

  test('P1-2 (App E2E): switching from Project A (unconfigured BswM banner) to Project B (configured BswM) leaks zero stale hint', async () => {
    const projA = mockProjection({
      projectPath: '/workspace/ProjectA',
      objects: [makeModule('Os')],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/ProjectA/Ecuc.arxml',
          readonly: false,
          sha256: 'a',
        },
      ],
    });
    const projB = mockProjection({
      projectPath: '/workspace/ProjectB',
      objects: [makeModule('Os'), makeModule('BswM')],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/ProjectB/Ecuc.arxml',
          readonly: false,
          sha256: 'b',
        },
      ],
    });
    let activeProject = null;
    let rev = 0;
    const caps = () =>
      mockCapabilities({
        fingerprint: `1:${rev}`,
        hasWorkspace: Boolean(activeProject),
        language: 'zh-CN',
        appearance: 'dark',
        projectPaths: activeProject ? { projectRoot: `/workspace/${activeProject}` } : null,
        recentProjects: [
          {
            kind: 'manifest',
            name: 'ProjectA',
            path: '/workspace/ProjectA/workbench-project.json',
            paths: [],
            exists: true,
          },
          {
            kind: 'manifest',
            name: 'ProjectB',
            path: '/workspace/ProjectB/workbench-project.json',
            paths: [],
            exists: true,
          },
        ],
      });
    const reply = (value, reqFp) => ({
      value,
      capabilities: caps(),
      inputFingerprint: reqFp ?? caps().fingerprint,
    });
    native.invoke.mockImplementation(async (command, args = {}) => {
      const reqFp = args?.fingerprint;
      if (command === 'workbench_capabilities') return caps();
      if (command === 'take_pending_external_open') return null;
      if (command === 'open_member_project' || command === 'open_project') {
        activeProject = String(args?.path ?? '').includes('ProjectB') ? 'ProjectB' : 'ProjectA';
        rev += 1;
        return reply(
          mockWorkspace({
            name: activeProject,
            files: [`/workspace/${activeProject}/Ecuc.arxml`],
          }),
          reqFp,
        );
      }
      if (command === 'close_project') {
        activeProject = null;
        rev += 1;
        return reply(null, reqFp);
      }
      if (command === 'project_projection') {
        const currentProj = activeProject === 'ProjectB' ? projB : projA;
        return reply({ ...currentProj, inputFingerprint: caps().fingerprint }, reqFp);
      }
      if (command === 'inspect_integration') {
        return reply({ profile: 'singlecore-ecu-v1', description: null, diagnostics: [] }, reqFp);
      }
      if (command === 'assembly_projection') {
        return reply(
          {
            revision: `asm-${rev}`,
            readOnlyReason: null,
            compositions: [],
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
          reqFp,
        );
      }
      if (command === 'lin_communication_projection') {
        return reply({ workspaceRevision: rev, channels: [] }, reqFp);
      }
      return reply(null, reqFp);
    });

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByText('ProjectA')).toBeTruthy());
    fireEvent.click(view.getByText('ProjectA').closest('button'));
    await waitFor(() => expect(view.getByTestId('architecture-canvas')).toBeTruthy());

    // Trigger unconfigured BswM banner in Project A
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="BswM"]'));
    await waitFor(() => {
      const banner = view.getByTestId('unconfigured-module-banner');
      expect(banner.getAttribute('data-unconfigured-module')).toBe('BswM');
    });

    // Close Project A -> open Project B (which HAS explicit BswM root)
    fireEvent.keyDown(window, { key: 'k', code: 'KeyK', ctrlKey: true });
    const cmdInput = await view.findByRole('combobox');
    fireEvent.change(cmdInput, { target: { value: translate('action.closeProject') } });
    const closeItem = await waitFor(() => {
      const item = [...document.querySelectorAll('[cmdk-item]')].find((el) =>
        el.textContent?.includes(translate('action.closeProject')),
      );
      expect(item).toBeTruthy();
      return item;
    });
    fireEvent.click(closeItem);

    await waitFor(() => expect(view.getByText('ProjectB')).toBeTruthy());
    fireEvent.click(view.getByText('ProjectB').closest('button'));
    await waitFor(() => expect(view.getByTestId('architecture-canvas')).toBeTruthy());

    // Enter Configuration view in Project B -> NO stale Project A banner!
    fireEvent.click(view.getByRole('button', { name: translate('editor.views.ecucTree') }));
    await waitFor(() =>
      expect(view.container.querySelector('.configuration-document')).toBeTruthy(),
    );
    expect(view.queryByTestId('unconfigured-module-banner')).toBeNull();
  });
});

describe('Issue #1321 (2): Adding child container auto-expands right drawer & Actions disclosure and focuses name input by changeId', () => {
  function buildEditableContainerProjection() {
    const canIf = makeModule('CanIf');
    const initA = makeContainer(
      'canif-init',
      'mod-canif',
      '/Configuration/CanIf/CanIfInitCfg',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
    );
    const bufA = makeContainer(
      'canif-buf1',
      'canif-init',
      '/Configuration/CanIf/CanIfInitCfg/Buffer_1',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfBufferCfg',
    );
    const initB = makeContainer(
      'canif-init-b',
      'mod-canif',
      '/Configuration/CanIf/CanIfInitCfg_B',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
    );
    return mockProjection({
      objects: [canIf, initA, bufA, initB],
      fields: [
        makeField(
          'f-period-a',
          'canif-init',
          '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfMaxTxPduCfg',
          '16',
        ),
        makeField(
          'f-period-b',
          'canif-init-b',
          '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfMaxTxPduCfg',
          '32',
        ),
      ],
      instanceDefinitions: [
        {
          parentId: 'canif-init',
          definition: makeDefinition(
            '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfBufferCfg',
            1,
            null,
          ),
          fields: [],
          children: [
            makeDefinition(
              '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfBufferCfg/CanIfBufferSlot',
              0,
              4,
            ),
          ],
          referenceOptions: [],
          recursiveDefinitions: [
            {
              definition: makeDefinition(
                '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfBufferCfg/CanIfBufferSlot',
                0,
                4,
              ),
              fields: [],
              children: [],
              referenceOptions: [],
            },
          ],
        },
        {
          parentId: 'canif-init',
          definition: makeDefinition('/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg', 1, 4),
          fields: [],
          children: [],
          referenceOptions: [],
          recursiveDefinitions: [],
        },
        {
          parentId: 'canif-init-b',
          definition: makeDefinition('/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg', 1, 4),
          fields: [],
          children: [],
          referenceOptions: [],
          recursiveDefinitions: [],
        },
      ],
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/Phase0Ecu/EcucValues.arxml',
          readonly: false,
          sha256: '1',
        },
      ],
    });
  }

  async function openCanIfInitInConfig(view) {
    // Open Configuration document via topbar/tree or Ctrl+P -> CanIfInitCfg
    fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    const paletteInput = await view.findByRole('combobox');
    fireEvent.change(paletteInput, { target: { value: 'CanIfInitCfg' } });
    const item = await waitFor(() => {
      const hit = [...document.querySelectorAll('[cmdk-item]')].find(
        (el) => el.getAttribute('data-value') === 'object:canif-init',
      );
      expect(hit).toBeTruthy();
      return hit;
    });
    fireEvent.click(item);
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="canif-init"]')).toBeTruthy(),
    );
  }

  test('ChildContainers + button opens closed right drawer, expands Actions disclosure, and focuses the new creation input by changeId', async () => {
    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    // Drawer starts closed & unmounted
    expect(view.queryByTestId('auxiliary-drawer')).toBeNull();

    // Trigger via child container + button (also verifying keyboard Enter/click activation)
    const addBtn = view.getByRole('button', {
      name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
    });
    addBtn.focus();
    fireEvent.click(addBtn);

    // Drawer mounts & opens, Actions disclosure is expanded, and exact creation input receives focus
    const firstInput = await waitFor(() => {
      const drawer = view.getByTestId('auxiliary-drawer');
      expect(drawer.classList.contains('is-collapsed')).toBe(false);
      expect(drawer.hasAttribute('inert')).toBe(false);
      const disclosure = within(drawer).getByTestId('inspector-actions-disclosure');
      expect(disclosure.getAttribute('data-open')).toBe('true');
      const input = drawer.querySelector('input[data-creation-id]');
      expect(input).toBeTruthy();
      expect(document.activeElement).toBe(input);
      return input;
    });
    const firstChangeId = firstInput.getAttribute('data-creation-id');
    expect(firstChangeId).toBeTruthy();

    // Manually collapse Actions disclosure while drawer stays open, then add a second child ->
    // Actions disclosure must re-expand and focus the SECOND changeId input specifically!
    const disclosure = view.getByTestId('inspector-actions-disclosure');
    fireEvent.click(disclosure.querySelector('.disclosure-trigger'));
    expect(disclosure.getAttribute('data-open')).toBe('false');

    fireEvent.click(
      view.getByRole('button', {
        name: translate('editor.container.add', { name: 'CanIfBufferCfg' }),
      }),
    );

    await waitFor(() => {
      expect(view.getByTestId('inspector-actions-disclosure').getAttribute('data-open')).toBe(
        'true',
      );
      const inputs = [
        ...view.getByTestId('auxiliary-drawer').querySelectorAll('input[data-creation-id]'),
      ];
      expect(inputs).toHaveLength(2);
      const secondInput = inputs.find(
        (el) => el.getAttribute('data-creation-id') !== firstChangeId,
      );
      expect(secondInput).toBeTruthy();
      expect(document.activeElement).toBe(secondInput);
    });
  });

  test('ProjectTree right-click context menu opens closed right drawer and focuses creation input without Radix stealing focus back', async () => {
    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    expect(view.queryByTestId('auxiliary-drawer')).toBeNull();

    const treeItem = await waitFor(() => {
      const el = view.container.querySelector('.project-tree [data-object-id="canif-init"]');
      expect(el).toBeTruthy();
      return el;
    });
    fireEvent.contextMenu(treeItem);
    const menu = within(await view.findByRole('menu'));
    fireEvent.click(
      menu.getByRole('menuitem', {
        name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
      }),
    );

    await waitFor(() => {
      const drawer = view.getByTestId('auxiliary-drawer');
      expect(drawer.classList.contains('is-collapsed')).toBe(false);
      expect(drawer.hasAttribute('inert')).toBe(false);
      const input = drawer.querySelector('input[data-creation-id]');
      expect(input).toBeTruthy();
      expect(document.activeElement).toBe(input);
    });
    await flushOverlaySettlement();
    const settledInput = view
      .getByTestId('auxiliary-drawer')
      .querySelector('input[data-creation-id]');
    expect(document.activeElement).toBe(settledInput);
    typeIntoActiveInput('TreeMenuChild');
    expect(settledInput.value).toBe('TreeMenuChild');
  });

  test('switching object via context menu with unsaved draft and choosing Cancel on Draft Guard leaves zero empty draft, keeps drawer closed, and does not steal focus', async () => {
    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    // Stage an existing parameter edit draft on canif-init while right drawer remains CLOSED
    const fieldInput = view.container.querySelector('[data-field-id="f-period-a"]');
    expect(fieldInput).toBeTruthy();
    fireEvent.change(fieldInput, { target: { value: '24' } });
    expect(view.queryByTestId('auxiliary-drawer')).toBeNull();

    // Right-click a DIFFERENT object (canif-init-b) in the project tree and choose Add CanIfInitHohCfg
    const otherRow = await waitFor(() => {
      const el = view.container.querySelector('.project-tree [data-object-id="canif-init-b"]');
      expect(el).toBeTruthy();
      return el;
    });
    fireEvent.contextMenu(otherRow);
    const menu = within(await view.findByRole('menu'));
    fireEvent.click(
      menu.getByRole('menuitem', {
        name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
      }),
    );

    // Draft Guard dialog appears; drawer is STILL closed and no creation draft exists
    const alertDialog = await view.findByRole('alertdialog');
    expect(view.queryByTestId('auxiliary-drawer')).toBeNull();
    expect(view.container.querySelectorAll('input[data-creation-id]')).toHaveLength(0);

    // Choose Cancel on Draft Guard
    fireEvent.click(within(alertDialog).getByRole('button', { name: translate('action.cancel') }));
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await flushOverlaySettlement();

    // Verify: still on canif-init, only the 1 original draft remains (NO empty creation draft),
    // right drawer stayed CLOSED, and focus returned to otherRow without stealing into a drawer!
    expect(view.container.querySelector('[data-object-title="canif-init"]')).toBeTruthy();
    expect(view.queryByTestId('auxiliary-drawer')).toBeNull();
    expect(view.container.textContent).toContain(
      translate('editor.objects.pendingCount', { count: 1 }),
    );
    expect(document.activeElement).toBe(otherRow);

    // Now repeat and choose Discard & continue -> switches to canif-init-b, expands drawer, and keeps focus on new creation input after settlement!
    fireEvent.contextMenu(otherRow);
    const menu2 = within(await view.findByRole('menu'));
    fireEvent.click(
      menu2.getByRole('menuitem', {
        name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
      }),
    );
    const alertDialog2 = await view.findByRole('alertdialog');
    fireEvent.click(
      within(alertDialog2).getByRole('button', { name: translate('action.discardContinue') }),
    );

    await waitFor(() => {
      expect(view.container.querySelector('[data-object-title="canif-init-b"]')).toBeTruthy();
      const drawer = view.getByTestId('auxiliary-drawer');
      expect(drawer.classList.contains('is-collapsed')).toBe(false);
      expect(drawer.querySelector('input[data-creation-id]')).toBeTruthy();
    });
    await flushOverlaySettlement();
    const settledCreated = view
      .getByTestId('auxiliary-drawer')
      .querySelector('input[data-creation-id]');
    expect(document.activeElement).toBe(settledCreated);
    typeIntoActiveInput('ClosedDrawerDiscardChild');
    expect(settledCreated.value).toBe('ClosedDrawerDiscardChild');
  });

  test('multi-selection context menu add collapses selection, opens right drawer, and focuses creation input; prefers-reduced-motion opens immediately without transition stall', async () => {
    reducedMotionMatches = true;
    document.documentElement.dataset.reducedMotion = 'true';

    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    // Multi-select canif-init + canif-init-b via Ctrl+click in ProjectTree
    const rowA = await waitFor(() => {
      const el = view.container.querySelector('.project-tree [data-object-id="canif-init"]');
      expect(el).toBeTruthy();
      return el;
    });
    const rowB = view.container.querySelector('.project-tree [data-object-id="canif-init-b"]');
    expect(rowB).toBeTruthy();
    fireEvent.click(rowB, { ctrlKey: true });
    expect(rowA.getAttribute('aria-selected')).toBe('true');
    expect(rowB.getAttribute('aria-selected')).toBe('true');
    expect(view.queryByTestId('auxiliary-drawer')).toBeNull();

    // Open context menu on rowA under multi-selection and activate via PURE keyboard Enter (no click)
    const pendingRafs = [];
    const origRaf = window.requestAnimationFrame;
    const origCancelRaf = window.cancelAnimationFrame;
    window.requestAnimationFrame = (cb) => {
      pendingRafs.push(cb);
      return pendingRafs.length;
    };
    window.cancelAnimationFrame = () => {};
    try {
      fireEvent.contextMenu(rowA);
      const menu = within(await view.findByRole('menu'));
      const addItem = menu.getByRole('menuitem', {
        name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
      });
      addItem.focus();
      fireEvent.keyDown(addItem, { key: 'Enter' });

      // First-frame non-collapsed under prefers-reduced-motion BEFORE any rAF fires!
      const drawer = await view.findByTestId('auxiliary-drawer');
      expect(drawer.classList.contains('is-collapsed')).toBe(false);
      expect(drawer.hasAttribute('inert')).toBe(false);
      const creationInputs = drawer.querySelectorAll('input[data-creation-id]');
      expect(creationInputs).toHaveLength(1);
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancelRaf;
    }

    await flushOverlaySettlement();
    const enterInputs = view
      .getByTestId('auxiliary-drawer')
      .querySelectorAll('input[data-creation-id]');
    expect(enterInputs).toHaveLength(1);
    expect(document.activeElement).toBe(enterInputs[0]);
    typeIntoActiveInput('HohFromEnter');
    expect(enterInputs[0].value).toBe('HohFromEnter');
    // Multi-selection collapsed cleanly to rowA only
    expect(rowA.getAttribute('aria-selected')).toBe('true');
    expect(rowB.getAttribute('aria-selected')).toBe('false');
  });

  test('P2-8: pure keyboard Space on context menu creates exactly one draft with stable post-settlement focus', async () => {
    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    const rowA = await waitFor(() => {
      const el = view.container.querySelector('.project-tree [data-object-id="canif-init"]');
      expect(el).toBeTruthy();
      return el;
    });
    fireEvent.contextMenu(rowA);
    const menu = within(await view.findByRole('menu'));
    const addItem = menu.getByRole('menuitem', {
      name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
    });
    addItem.focus();
    fireEvent.keyDown(addItem, { key: ' ' });

    await waitFor(() => {
      const drawer = view.getByTestId('auxiliary-drawer');
      expect(drawer.classList.contains('is-collapsed')).toBe(false);
      expect(drawer.querySelectorAll('input[data-creation-id]')).toHaveLength(1);
    });
    await flushOverlaySettlement();
    const inputs = view.getByTestId('auxiliary-drawer').querySelectorAll('input[data-creation-id]');
    expect(inputs).toHaveLength(1);
    expect(document.activeElement).toBe(inputs[0]);
    typeIntoActiveInput('HohFromSpace');
    expect(inputs[0].value).toBe('HohFromSpace');
  });

  test('P1-3: SelectField top-level & nested creation keep focus on new SHORT-NAME after Radix close settlement, while Escape preserves focus return', async () => {
    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    // Open right drawer and Actions disclosure first (drawer ALREADY OPEN scenario)
    fireEvent.click(view.getByTestId('layout-toggle-right'));
    const drawer = await view.findByTestId('auxiliary-drawer');
    await waitFor(() => expect(drawer.classList.contains('is-collapsed')).toBe(false));
    const actionsDisclosure = within(drawer).getByTestId('inspector-actions-disclosure');
    if (actionsDisclosure.getAttribute('data-open') !== 'true') {
      fireEvent.click(actionsDisclosure.querySelector('.disclosure-trigger'));
    }

    // 1. Open create SelectField and cancel via Escape -> focus returns to Select trigger
    const rootSelectTrigger = within(drawer).getByRole('combobox', {
      name: translate('editor.structure.create'),
    });
    rootSelectTrigger.focus();
    fireEvent.keyDown(rootSelectTrigger, { key: 'ArrowDown' });
    const openListbox = await waitFor(() => {
      const el = document.querySelector('[role="listbox"]');
      expect(el).toBeTruthy();
      return el;
    });
    fireEvent.keyDown(openListbox, { key: 'Escape' });
    await flushOverlaySettlement();
    expect(document.activeElement).toBe(rootSelectTrigger);

    // 2. Choose CanIfBufferCfg from SelectField -> after microtask/macrotask settlement,
    //    focus stays on the new SHORT-NAME input (NOT stolen back to Select trigger)
    chooseSelectOption(rootSelectTrigger, '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfBufferCfg');
    await flushOverlaySettlement();
    const firstInput = drawer.querySelector('input[data-creation-id]');
    expect(firstInput).toBeTruthy();
    const firstId = firstInput.getAttribute('data-creation-id');
    expect(document.activeElement).toBe(firstInput);
    typeIntoActiveInput('BufParent');
    expect(firstInput.value).toBe('BufParent');

    // 3. Nested add from child SelectField -> after settlement, focus lands on NEW nested changeId ONLY
    const childSelectTrigger = within(drawer).getByRole('combobox', {
      name: translate('editor.structure.children'),
    });
    chooseSelectOption(
      childSelectTrigger,
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfBufferCfg/CanIfBufferSlot',
    );
    await flushOverlaySettlement();
    const allInputs = [...drawer.querySelectorAll('input[data-creation-id]')];
    expect(allInputs).toHaveLength(2);
    const nestedInput = allInputs.find((el) => el.getAttribute('data-creation-id') !== firstId);
    expect(nestedInput).toBeTruthy();
    expect(document.activeElement).toBe(nestedInput);
    typeIntoActiveInput('SlotChild');
    expect(nestedInput.value).toBe('SlotChild');
    expect(firstInput.value).toBe('BufParent');
  });

  test('P1-3: cross-object Discard Dialog with drawer already open yields focus to new SHORT-NAME and rename inputs after settlement', async () => {
    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    // Open right drawer first AND stage a draft on canif-init
    fireEvent.click(view.getByTestId('layout-toggle-right'));
    await waitFor(() => {
      const drawer = view.getByTestId('auxiliary-drawer');
      expect(drawer.classList.contains('is-collapsed')).toBe(false);
    });
    fireEvent.change(view.container.querySelector('[data-field-id="f-period-a"]'), {
      target: { value: '24' },
    });

    const otherRow = await waitFor(() => {
      const el = view.container.querySelector('.project-tree [data-object-id="canif-init-b"]');
      expect(el).toBeTruthy();
      return el;
    });

    // 1. Cross-object Add child -> Discard & continue -> focus stays on new SHORT-NAME after Dialog close settlement
    fireEvent.contextMenu(otherRow);
    const menu = within(await view.findByRole('menu'));
    fireEvent.click(
      menu.getByRole('menuitem', {
        name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
      }),
    );
    const alertDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(alertDialog).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await flushOverlaySettlement();

    const drawer = view.getByTestId('auxiliary-drawer');
    const createdInput = drawer.querySelector('input[data-creation-id]');
    expect(createdInput).toBeTruthy();
    expect(document.activeElement).toBe(createdInput);
    typeIntoActiveInput('DiscardedSwitchChild');
    expect(createdInput.value).toBe('DiscardedSwitchChild');

    // 2. Cross-object Rename (now canif-init-b has pending creation draft) -> Discard & continue -> focus stays on rename input
    const rowA = view.container.querySelector('.project-tree [data-object-id="canif-init"]');
    fireEvent.contextMenu(rowA);
    const menu2 = within(await view.findByRole('menu'));
    fireEvent.click(menu2.getByRole('menuitem', { name: translate('editor.container.rename') }));
    const alertDialog2 = await view.findByRole('alertdialog');
    fireEvent.click(
      within(alertDialog2).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await flushOverlaySettlement();

    const renameInput = view.getByTestId('auxiliary-drawer').querySelector('[data-rename-input]');
    expect(renameInput).toBeTruthy();
    expect(document.activeElement).toBe(renameInput);
    typeIntoActiveInput('CanIfInitCfgRenamed');
    expect(renameInput.value).toBe('CanIfInitCfgRenamed');
  });

  test('R3 P2-2: cross-object add with unsaved draft does not poison Escape focus return on subsequent context menu open', async () => {
    const view = await openProjectInApp(buildEditableContainerProjection());
    await openCanIfInitInConfig(view);

    // Stage an unsaved draft on canif-init
    fireEvent.change(view.container.querySelector('[data-field-id="f-period-a"]'), {
      target: { value: '24' },
    });

    const otherRow = await waitFor(() => {
      const el = view.container.querySelector('.project-tree [data-object-id="canif-init-b"]');
      expect(el).toBeTruthy();
      return el;
    });

    // Cross-object add via context menu -> Draft Guard -> Discard & continue
    fireEvent.contextMenu(otherRow);
    const menu = within(await view.findByRole('menu'));
    fireEvent.click(
      menu.getByRole('menuitem', {
        name: translate('editor.container.add', { name: 'CanIfInitHohCfg' }),
      }),
    );
    const alertDialog = await view.findByRole('alertdialog');
    fireEvent.click(
      within(alertDialog).getByRole('button', { name: translate('action.discardContinue') }),
    );
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await flushOverlaySettlement();

    const createdInput = view
      .getByTestId('auxiliary-drawer')
      .querySelector('input[data-creation-id]');
    expect(createdInput).toBeTruthy();
    expect(document.activeElement).toBe(createdInput);

    // Focus the tree row again, reopen the same context menu, and press Escape without acting ->
    // focus MUST return cleanly to otherRow (not be swallowed by a stale close-focus suppression flag)
    otherRow.focus();
    expect(document.activeElement).toBe(otherRow);
    fireEvent.contextMenu(otherRow);
    const reopenedMenu = await view.findByRole('menu');
    fireEvent.keyDown(reopenedMenu, { key: 'Escape' });
    await waitFor(() => expect(view.queryByRole('menu')).toBeNull());
    await flushOverlaySettlement();
    expect(document.activeElement).toBe(otherRow);
  });

  test('addChild does not open drawer or stage empty draft when blocked or stageChange returns false', async () => {
    const { addChild } = await import('../src/features/editing/ObjectMenu');
    const target = makeContainer(
      'canif-init',
      'mod-canif',
      '/Configuration/CanIf/CanIfInitCfg',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
    );
    const blockedCtrl = mockController({
      activeObjectId: 'canif-init',
      objectSelection: ['canif-init'],
      actionReason: vi.fn(() => 'Busy'),
      stageChange: vi.fn(() => true),
      requestInspectorFocus: vi.fn(),
    });
    addChild(blockedCtrl, target, '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg');
    expect(blockedCtrl.stageChange).not.toHaveBeenCalled();
    expect(blockedCtrl.requestInspectorFocus).not.toHaveBeenCalled();
    expect(blockedCtrl.setInspectorVisible).not.toHaveBeenCalled();

    const rejectedStageCtrl = mockController({
      activeObjectId: 'canif-init',
      objectSelection: ['canif-init'],
      actionReason: vi.fn(() => ''),
      stageChange: vi.fn(() => false),
      requestInspectorFocus: vi.fn(),
    });
    addChild(rejectedStageCtrl, target, '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfInitHohCfg');
    expect(rejectedStageCtrl.stageChange).toHaveBeenCalledTimes(1);
    expect(rejectedStageCtrl.requestInspectorFocus).not.toHaveBeenCalled();
    expect(rejectedStageCtrl.setInspectorVisible).not.toHaveBeenCalled();
  });
});
