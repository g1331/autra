// @vitest-environment jsdom
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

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
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

import { previewLanguage, translate } from '../src/i18n';
import { classifyDroppedPaths, isExternalOpenRequest } from '../src/features/project/externalOpen';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { ConfigurationDocument } from '../src/features/editing/ContainerView';
import { ProblemsTable } from '../src/app/Problems';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { EmptyState } from '../src/shared/ui/Primitives';
import { usePersistedCollapse } from '../src/shared/ui/usePersistedCollapse';
import { useWorkbench } from '../src/app/useWorkbench';
import { DELIVERED_ARCH_MODULES, moduleConfigurationState } from '../src/features/views/model';
import { hasAnyLinModuleRoot } from '../src/features/editing/linActions';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

beforeEach(() => {
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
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

describe('Issue #1045: Day-0 Demo ECU, 2-step New Project, and .ldf drag-drop', () => {
  test('Welcome page renders prominent one-click Demo ECU CTA, 2-step pre-filled new project with initAppScaffold checked, and 4-format input strip', () => {
    const c = withCommands(
      mockController({
        workspace: null,
        source: 'empty',
        projectName: '',
        projectDirectory: '',
        initAppScaffold: true,
        capabilities: mockCapabilities({
          language: 'zh-CN',
          dialogDirectories: { project: '/work/autra-projects', dbc: null, arxml: null },
        }),
      }),
    );

    const view = render(React.createElement(SourceEntry, { controller: c, logo: '/logo.png' }));

    view.rerender(
      React.createElement(SourceEntry, {
        controller: { ...c, capabilities: null, actionReason: () => 'Reading capabilities' },
        logo: '/logo.png',
      }),
    );
    const pending = view.getByTestId('welcome-demo-btn');
    expect(pending.closest('.disabled-tooltip-wrap').tabIndex).toBe(0);
    expect(document.getElementById(pending.getAttribute('aria-describedby')).textContent).toBe(
      'Reading capabilities',
    );
    expect(pending.hasAttribute('title')).toBe(false);
    fireEvent.click(pending);
    expect(c.openDemoEcuProject).not.toHaveBeenCalled();
    view.rerender(React.createElement(SourceEntry, { controller: c, logo: '/logo.png' }));

    // 1. Prominent Demo ECU banner & CTA
    expect(view.getByTestId('welcome-demo-banner')).toBeTruthy();
    const demoBtn = view.getByTestId('welcome-demo-btn');
    fireEvent.click(demoBtn);
    expect(c.openDemoEcuProject).toHaveBeenCalledTimes(1);

    // 2. 2-step new project: pre-filled default name & last parent directory + initAppScaffold checked
    const nameInput = view.getByLabelText(translate('editor.source.name'));
    expect(nameInput.value).toBe('StandardEcu');
    const dirInput = view.getByLabelText(translate('editor.source.directory'));
    expect(dirInput.value).toBe('/work/autra-projects/StandardEcu');
    const scaffoldBox = view.getByTestId('new-project-init-scaffold');
    expect(scaffoldBox.checked).toBe(true);
    fireEvent.click(scaffoldBox);
    expect(c.setInitAppScaffold).toHaveBeenCalledWith(false);

    // Demo owns the initial primary slot. Editing the project moves it to direct creation.
    const createBtn = view.getByTestId('new-project-create-btn');
    expect(createBtn.dataset.variant).toBe('secondary');
    view.rerender(
      React.createElement(SourceEntry, {
        controller: { ...c, projectName: 'BodyEcu' },
        logo: '/logo.png',
      }),
    );
    expect(demoBtn.dataset.variant).toBe('secondary');
    expect(createBtn.dataset.variant).toBe('primary');
    expect(view.container.querySelectorAll('.autra-btn-primary')).toHaveLength(1);
    fireEvent.click(createBtn);
    expect(c.createProjectDirect).toHaveBeenCalledTimes(1);

    const previewBtn = view.getByTestId('new-project-preview-btn');
    expect(previewBtn.dataset.variant).toBe('secondary');
    fireEvent.click(previewBtn);
    expect(c.createProject).toHaveBeenCalledTimes(1);

    // 3. Unified .autra / .dbc / .ldf / .arxml entry & drop hint
    const ldfBtn = view.getByTestId('welcome-import-ldf');
    fireEvent.click(ldfBtn);
    expect(c.chooseLdfEntryFile).toHaveBeenCalledTimes(1);
    const dropFormats = view.getByTestId('welcome-drop-formats').textContent;
    expect(dropFormats).toContain('.autra');
    expect(dropFormats).toContain('.dbc');
    expect(dropFormats).toContain('.ldf');
    expect(dropFormats).toContain('.arxml');
  });

  test('openDemoEcuProject invokes open_demo_ecu_project and lands on virtual ECU testbench; createProjectDirect passes initAppScaffold', async () => {
    const caps0 = mockCapabilities({
      hasWorkspace: false,
      dialogDirectories: { project: '/projects', dbc: null, arxml: null },
    });
    const caps1 = mockCapabilities({
      fingerprint: '1:1',
      hasWorkspace: true,
      dialogDirectories: { project: '/projects', dbc: null, arxml: null },
    });
    const demoWorkspace = mockWorkspace({
      name: 'DemoEcu',
      integrationCandidate: true,
      applicationInitialized: true,
    });
    const proj = mockProjection({
      inputFingerprint: '1:1',
      objects: [makeModuleObject('Can'), makeModuleObject('Com')],
    });

    native.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'workbench_capabilities') return caps0;
      if (cmd === 'open_demo_ecu_project') {
        return { inputFingerprint: '1:0', capabilities: caps1, value: demoWorkspace };
      }
      if (cmd === 'create_project') {
        return {
          inputFingerprint: '1:1',
          capabilities: caps1,
          value: mockWorkspace({ name: 'StandardEcu', applicationInitialized: true }),
        };
      }
      if (cmd === 'project_projection') {
        return { inputFingerprint: '1:1', capabilities: caps1, value: proj };
      }
      if (cmd === 'testbench_status') {
        return { inputFingerprint: '1:1', capabilities: caps1, value: null };
      }
      if (cmd === 'inspect_integration') {
        return {
          inputFingerprint: '1:1',
          capabilities: caps1,
          value: { diagnostics: [], description: null },
        };
      }
      return { inputFingerprint: '1:1', capabilities: caps1, value: null };
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.openDemoEcuProject();
    });

    expect(native.invoke).toHaveBeenCalledWith('open_demo_ecu_project', {
      fingerprint: '1:0',
    });
    expect(result.current.activeDocument).toEqual({ kind: 'testbench' });
    expect(result.current.tabs.some((tab) => tab.kind === 'architecture')).toBe(true);
    expect(result.current.tabs.some((tab) => tab.kind === 'testbench')).toBe(true);

    // 2-step direct project creation passes initAppScaffold: true and pre-filled defaults
    await act(async () => {
      result.current.createProjectDirect();
    });
    await waitFor(() =>
      expect(native.invoke).toHaveBeenCalledWith('create_project', {
        fingerprint: '1:1',
        directory: '/projects/StandardEcu',
        name: 'StandardEcu',
        initAppScaffold: true,
      }),
    );
  });

  test('classifyDroppedPaths supports .ldf alongside .autra/.dbc/.arxml, and dropping .ldf opens LDF dialog or queues for next project', async () => {
    expect(classifyDroppedPaths(['/ws/body.ldf'])).toEqual({
      kind: 'ldf',
      paths: ['/ws/body.ldf'],
    });
    expect(isExternalOpenRequest({ kind: 'ldf', paths: ['/ws/body.ldf'] })).toBe(true);
    // Priority: .autra > .dbc > .ldf > .arxml
    expect(classifyDroppedPaths(['/ws/a.arxml', '/ws/b.ldf'])?.kind).toBe('ldf');
    expect(classifyDroppedPaths(['/ws/b.ldf', '/ws/c.dbc'])?.kind).toBe('dbc');

    // Dropping .ldf when no workspace is open queues pendingLdfPath
    const capsNoWs = mockCapabilities({ hasWorkspace: false });
    native.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'workbench_capabilities') return capsNoWs;
      return { inputFingerprint: '1:0', capabilities: capsNoWs, value: null };
    });
    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.handleExternalOpen({ kind: 'ldf', paths: ['/tmp/door.ldf'] });
    });
    expect(result.current.pendingLdfPath).toBe('/tmp/door.ldf');
    expect(result.current.source).toBe('empty');
  });
});

describe('Issue #1045: ArchitectureCanvas 4-step dynamic guide, configured focus toggle (38 modules), and Bug B pure-CAN LIN fix', () => {
  test('4-step workflow guide highlights the single dynamic next step, remembers collapse state, and toggles configured vs all 38 modules', () => {
    expect(DELIVERED_ARCH_MODULES.length).toBe(38);

    const projection = mockProjection({
      objects: [makeModuleObject('Os'), makeModuleObject('Com'), makeModuleObject('Can')],
    });
    const controller = mockController({
      workspace: mockWorkspace(),
      projection,
      // Even if linProjectionStatus were somehow 'error', pure CAN has zero LIN roots -> unconfigured!
      linProjection: null,
      linProjectionStatus: 'error',
    });

    const view = render(React.createElement(ArchitectureCanvas, { controller }));

    // 4 steps present, exactly ONE recommended next step (bus is first incomplete step since 0 CAN channels)
    const steps = [...view.container.querySelectorAll('.arch-guide-step')];
    expect(steps).toHaveLength(4);
    const recommended = steps.filter((el) => el.dataset.recommended === 'true');
    expect(recommended).toHaveLength(1);
    expect(recommended[0].dataset.stepId).toBe('bus');

    // Dynamic total count uses DELIVERED_ARCH_MODULES.length (38), never hardcoded 35
    const allToggle = view.getByTestId('arch-scope-all');
    expect(allToggle.textContent).toContain('38');
    expect(allToggle.textContent).not.toContain('35');

    // Issue #1112: All 38 entries of DELIVERED_ARCH_MODULES render in DOM under arch-scope-all
    // even on a default workspace without Xcp.
    for (const modId of DELIVERED_ARCH_MODULES) {
      const modCard = view.container.querySelector(`.mod-card[data-mod="${modId}"]`);
      expect(modCard, `delivered module ${modId} rendered under arch-scope-all`).not.toBeNull();
    }
    const xcpCard = view.container.querySelector('.mod-card[data-mod="Xcp"]');
    expect(xcpCard?.getAttribute('data-present')).toBe('false');
    expect(xcpCard?.getAttribute('data-config-state')).toBe('unconfigured');
    expect(xcpCard?.textContent).toContain(translate('editor.arch.notConfigured'));
    expect(xcpCard?.querySelector('.status-dot.muted')).not.toBeNull();

    // Bug B: Pure CAN project NEVER shows "投影读取失败" on LinIf/LinSM/LinTrcv/Lin
    for (const linId of ['LinSM', 'LinIf', 'LinTrcv', 'Lin']) {
      const card = view.container.querySelector(`.mod-card[data-mod="${linId}"]`);
      expect(card, `card ${linId}`).not.toBeNull();
      expect(card.getAttribute('data-config-state')).toBe('unconfigured');
      expect(card.textContent).toContain(translate('editor.arch.notConfigured'));
      expect(card.textContent).not.toContain(translate('editor.arch.loadErrorState'));
      expect(card.querySelector('.status-dot.warning')).toBeNull();
      expect(card.querySelector('.status-dot.muted')).not.toBeNull();
    }

    // Switching to Focused mode hides unconfigured modules (including Xcp and LIN cards) and persists choice
    fireEvent.click(view.getByTestId('arch-scope-configured'));
    expect(view.container.querySelector('.mod-card[data-mod="Xcp"]')).toBeNull();
    expect(view.container.querySelector('.mod-card[data-mod="LinIf"]')).toBeNull();
    expect(view.container.querySelector('.mod-card[data-mod="Os"]')).not.toBeNull();
    expect(localStorage.getItem('autra.arch.moduleScope')).toBe('configured');

    // Collapsing the 4-step guide persists via localStorage
    fireEvent.click(view.getByTestId('arch-guide-toggle'));
    expect(localStorage.getItem('autra.arch.guideExpanded')).toBe('false');
    expect(view.getByTestId('arch-quick-strip').dataset.collapsed).toBe('true');

    // Clicking unconfigured Xcp & LinIf under arch-scope-all navigates with friendly notConfigured hint
    fireEvent.click(allToggle);
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="Xcp"]'));
    expect(controller.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'Xcp',
        reason: 'notConfigured',
      },
    });
    fireEvent.click(view.container.querySelector('.mod-card[data-mod="LinIf"]'));
    expect(controller.clearActiveObject).toHaveBeenCalledWith({
      unconfiguredModuleHint: {
        moduleId: 'LinIf',
        reason: 'notConfigured',
      },
    });
    expect(controller.setUnconfiguredModuleHint).not.toHaveBeenCalled();
  });

  test('Pure CAN unconfigured LIN banner shows friendly LDF import CTA instead of missing root error, and useSyncLinProjection skips blind LIN IPC', async () => {
    const pureCanProjection = mockProjection({
      objects: [makeModuleObject('Can'), makeModuleObject('Com')],
    });
    expect(hasAnyLinModuleRoot(pureCanProjection)).toBe(false);
    expect(moduleConfigurationState('LinIf', pureCanProjection, null, 'error', false)).toBe(
      'unconfigured',
    );

    // Friendly LIN banner in ConfigurationDocument offers primary Import LDF button
    const cfgController = mockController({
      workspace: mockWorkspace(),
      projection: pureCanProjection,
      activeObjectId: null,
      unconfiguredModuleHint: { moduleId: 'LinIf', reason: 'notConfigured' },
    });
    const cfgView = render(
      React.createElement(ConfigurationDocument, { controller: cfgController }),
    );
    const banner = cfgView.getByTestId('unconfigured-module-banner');
    expect(banner.textContent).toContain('LinIf');
    expect(banner.textContent).not.toContain('投影读取失败');
    const importLdfBtn = cfgView.getByTestId('unconfigured-lin-import-ldf');
    fireEvent.click(importLdfBtn);
    expect(cfgController.openLdfImport).toHaveBeenCalledTimes(1);

    // Verify useSyncLinProjection does NOT blindly invoke lin_communication_projection on pure CAN project
    const caps = mockCapabilities({ hasWorkspace: true });
    native.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'workbench_capabilities') return caps;
      if (cmd === 'open_member_project') {
        return { inputFingerprint: '1:0', capabilities: caps, value: mockWorkspace() };
      }
      if (cmd === 'project_projection') {
        return { inputFingerprint: '1:0', capabilities: caps, value: pureCanProjection };
      }
      if (cmd === 'inspect_integration') {
        return {
          inputFingerprint: '1:0',
          capabilities: caps,
          value: { diagnostics: [], description: null },
        };
      }
      if (cmd === 'assembly_projection') {
        return { inputFingerprint: '1:0', capabilities: caps, value: null };
      }
      return { inputFingerprint: '1:0', capabilities: caps, value: null };
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());
    await act(async () => {
      await result.current.openMemberProjectPath('/ws/PureCan.autra');
    });
    await waitFor(() => expect(result.current.projection).not.toBeNull());
    expect(native.invoke).not.toHaveBeenCalledWith(
      'lin_communication_projection',
      expect.anything(),
    );
  });

  test('useWorkbenchSession preserves active changePreview when a silent read-only IPC fails without fingerprint change', async () => {
    const caps = mockCapabilities({ hasWorkspace: true });
    native.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'workbench_capabilities') return caps;
      if (cmd === 'prepare_configuration_change') {
        return {
          inputFingerprint: '1:0',
          capabilities: caps,
          value: {
            changeRevision: 'rev-1',
            inputFingerprint: '1:0',
            definitionFingerprint: 'defs-sha',
            entries: [],
            files: [],
          },
        };
      }
      if (cmd === 'lin_communication_projection') {
        throw new Error('transient read error');
      }
      return { inputFingerprint: '1:0', capabilities: caps, value: null };
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    // Manually stage a change preview via store, then trigger a failing read-only projection call
    act(() => {
      result.current.store.patch({
        workspace: mockWorkspace(),
        changePreview: { changeRevision: 'rev-1', entries: [], files: [] },
        preparedChangeSet: { changes: [] },
      });
    });
    expect(result.current.changePreview).not.toBeNull();

    await act(async () => {
      await result.current.loadLinProjection();
    });

    // Fingerprint did not change and lin_communication_projection is silent read-only -> preview preserved!
    expect(result.current.changePreview).toEqual({
      changeRevision: 'rev-1',
      entries: [],
      files: [],
    });
  });

  test('useWorkbenchSession ignores stale mid-operation capabilities on same fingerprint when already idle', async () => {
    const idleCaps = mockCapabilities({
      hasWorkspace: true,
      fingerprint: '1:1',
      operation: null,
      actions: [
        { action: 'open', available: true, reason: null },
        { action: 'create', available: true, reason: null },
        { action: 'edit', available: true, reason: null },
      ],
    });
    const transientBusyCaps = mockCapabilities({
      hasWorkspace: true,
      fingerprint: '1:1',
      operation: { id: 7, stage: { key: 'backend.assembly.edit', params: {} }, cancellable: false },
      actions: [
        {
          action: 'open',
          available: false,
          reason: { key: 'backend.workbench.cancel_first', params: {} },
        },
        {
          action: 'create',
          available: false,
          reason: { key: 'backend.workbench.rules_or_operation_unavailable', params: {} },
        },
        {
          action: 'edit',
          available: false,
          reason: { key: 'backend.workbench.edit_unavailable', params: {} },
        },
      ],
    });
    let resolveProjection;
    native.invoke.mockImplementation((cmd) => {
      if (cmd === 'workbench_capabilities') return Promise.resolve(idleCaps);
      if (cmd === 'project_projection') {
        return new Promise((resolve) => {
          resolveProjection = resolve;
        });
      }
      return Promise.resolve({ inputFingerprint: '1:1', capabilities: idleCaps, value: null });
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities?.fingerprint).toBe('1:1'));
    expect(result.current.actionReason('edit')).toBe('');

    const pendingProjection = result.current.refreshProjection();
    await waitFor(() => expect(typeof resolveProjection).toBe('function'));
    await act(async () => {
      resolveProjection({
        inputFingerprint: '1:1',
        capabilities: transientBusyCaps,
        value: mockProjection({ inputFingerprint: '1:1' }),
      });
      await pendingProjection;
    });

    // Out-of-order mid-operation capabilities from project_projection must not poison idle edit availability.
    expect(result.current.capabilities?.operation).toBeNull();
    expect(result.current.actionReason('edit')).toBe('');
  });
});

describe('Issue #1045: Problems Smart Fix Routing, shared EmptyState CTA, and usePersistedCollapse Testbench', () => {
  test('ProblemsTable routes Com/Dcm/Dem/Os/SWC problems to domain views first while keeping secondary ECUC tree jump', async () => {
    previewLanguage('zh-CN');
    const projection = mockProjection({
      objects: [
        {
          objectId: 'com-sig',
          parentId: null,
          sourceId: 's1',
          path: '/Config/Com/ComConfig/VehicleSpeed',
          shortName: 'VehicleSpeed',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
          writable: true,
          reason: null,
        },
        {
          objectId: 'dcm-did',
          parentId: null,
          sourceId: 's1',
          path: '/Config/Dcm/DcmConfigSet/DcmDsp/Did_F190',
          shortName: 'Did_F190',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Dcm/DcmDspDid',
          writable: true,
          reason: null,
        },
        {
          objectId: 'swc-inst',
          parentId: null,
          sourceId: 's1',
          path: '/Comp/Top/CtrlInst',
          shortName: 'CtrlInst',
          kind: 'SW-COMPONENT-PROTOTYPE',
          definitionId: null,
          writable: true,
          reason: null,
        },
        {
          objectId: 'wdg-root',
          parentId: null,
          sourceId: 's1',
          path: '/Config/WdgM',
          shortName: 'WdgM',
          kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
          definitionId: '/AUTOSAR/EcucDefs/WdgM',
          writable: true,
          reason: null,
        },
        {
          objectId: 'det-root',
          parentId: null,
          sourceId: 's1',
          path: '/Config/Det',
          shortName: 'Det',
          kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
          definitionId: '/AUTOSAR/EcucDefs/Det',
          writable: true,
          reason: null,
        },
      ],
      sources: [{ sourceId: 's1', path: 'Ecuc.arxml', readonly: false }],
    });

    const c = mockController({
      workspace: mockWorkspace(),
      projection,
      guardContext: vi.fn((_title, action) => action()),
      diagnostics: [
        {
          scope: 'definition',
          severity: 'error',
          code: 'COM_BIT_ERR',
          message: 'Com signal overlap',
          remedy: null,
          file: 'Ecuc.arxml',
          path: '/Config/Com/ComConfig/VehicleSpeed',
          sourceId: 's1',
          objectId: 'com-sig',
          fieldId: null,
        },
        {
          scope: 'definition',
          severity: 'error',
          code: 'DCM_DID_ERR',
          message: 'Dcm DID issue',
          remedy: null,
          file: 'Ecuc.arxml',
          path: '/Config/Dcm/DcmConfigSet/DcmDsp/Did_F190',
          sourceId: 's1',
          objectId: 'dcm-did',
          fieldId: null,
        },
        {
          scope: 'definition',
          severity: 'error',
          code: 'SWC_CONN_ERR',
          message: 'Unconnected port',
          remedy: null,
          file: 'Ecuc.arxml',
          path: '/Comp/Top/CtrlInst',
          sourceId: 's1',
          objectId: 'swc-inst',
          fieldId: null,
        },
        {
          scope: 'definition',
          severity: 'warning',
          code: 'WDGM_WARN',
          message: 'WdgM advisory',
          remedy: null,
          file: 'Ecuc.arxml',
          path: '/Config/WdgM',
          sourceId: 's1',
          objectId: 'wdg-root',
          fieldId: null,
        },
        {
          scope: 'definition',
          severity: 'warning',
          code: 'DET_WARN',
          message: 'Det advisory',
          remedy: null,
          file: 'Ecuc.arxml',
          path: '/Config/Det',
          sourceId: 's1',
          objectId: 'det-root',
          fieldId: null,
        },
      ],
      issues: [],
      integrationIssues: [],
    });

    const view = render(React.createElement(ProblemsTable, { controller: c }));

    // 1. Com error -> primary routes to Communication view, secondary routes to ECUC tree
    const comRow = view.container.querySelector('[data-problem-code="COM_BIT_ERR"]');
    fireEvent.click(within(comRow).getByTestId('problem-smart-fix-btn'));
    expect(c.focusCommunication).toHaveBeenCalledWith(
      expect.objectContaining({ subTab: 'matrix' }),
    );
    fireEvent.click(within(comRow).getByTestId('problem-ecuc-tree-btn'));
    await waitFor(() => expect(c.selectObject).toHaveBeenCalledWith('com-sig'));

    // 2. Dcm error -> primary routes to Diagnostics view
    const dcmRow = view.container.querySelector('[data-problem-code="DCM_DID_ERR"]');
    fireEvent.click(within(dcmRow).getByTestId('problem-smart-fix-btn'));
    expect(c.focusDiagnostics).toHaveBeenCalledWith(expect.objectContaining({ tab: 'did' }));

    // 3. SWC prototype error -> primary routes to Scheduling assembly tab
    const swcRow = view.container.querySelector('[data-problem-code="SWC_CONN_ERR"]');
    fireEvent.click(within(swcRow).getByTestId('problem-smart-fix-btn'));
    expect(c.focusScheduling).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'assembly', instancePath: '/Comp/Top/CtrlInst' }),
    );

    // 4. WdgM (System & I/O module) routes to System & I/O overview while keeping ECUC tree fallback
    const wdgRow = view.container.querySelector('[data-problem-code="WDGM_WARN"]');
    fireEvent.click(within(wdgRow).getByTestId('problem-smart-fix-btn'));
    expect(c.focusSystemIo).toHaveBeenCalledWith({ moduleId: 'WdgM' });
    fireEvent.click(within(wdgRow).getByTestId('problem-ecuc-tree-btn'));
    await waitFor(() => expect(c.selectObject).toHaveBeenCalledWith('wdg-root'));

    // 5. Det (ECUC-only module) keeps standard Locate button without domain smart-fix button
    const detRow = view.container.querySelector('[data-problem-code="DET_WARN"]');
    expect(within(detRow).queryByTestId('problem-smart-fix-btn')).toBeNull();
    fireEvent.click(within(detRow).getByRole('button', { name: translate('action.locate') }));
    await waitFor(() => expect(c.selectObject).toHaveBeenCalledWith('det-root'));
  });

  test('shared EmptyState renders actionable CTA and usePersistedCollapse persists Testbench panel state + consolidates prerequisite strip', () => {
    const onAction = vi.fn();
    const emptyView = render(
      React.createElement(EmptyState, {
        title: 'Nothing here yet',
        action: { label: 'Create now', onClick: onAction, variant: 'primary', testId: 'empty-cta' },
      }),
    );
    fireEvent.click(emptyView.getByTestId('empty-cta'));
    expect(onAction).toHaveBeenCalledTimes(1);
    cleanup();

    // Hook persistence check
    const { result, unmount } = renderHook(() => usePersistedCollapse('autra.test.panel', false));
    expect(result.current.collapsed).toBe(true);
    act(() => result.current.toggle());
    expect(result.current.expanded).toBe(true);
    expect(localStorage.getItem('autra.test.panel')).toBe('true');
    unmount();

    const { result: reloaded } = renderHook(() => usePersistedCollapse('autra.test.panel', false));
    expect(reloaded.current.expanded).toBe(true);

    // TestbenchView consolidates multiple prerequisite notices into 1 compact strip and persists runtime collapse
    const tbController = mockController({
      workspace: mockWorkspace({ applicationInitialized: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: false }),
      executionReason: 'Compiler missing',
      projection: mockProjection(),
      diagnostics: [
        {
          scope: 'definition',
          severity: 'error',
          code: 'E1',
          message: 'err',
          remedy: null,
          file: null,
          path: null,
          sourceId: null,
          objectId: null,
          fieldId: null,
        },
      ],
    });
    const tbView = render(React.createElement(TestbenchView, { controller: tbController }));
    expect(tbView.getByTestId('tb-prereq-strip')).toBeTruthy();
    expect(tbView.getByTestId('tb-env-notice')).toBeTruthy();
    expect(tbView.getByTestId('tb-app-init-notice')).toBeTruthy();
    expect(tbView.getByTestId('tb-blocking-errors')).toBeTruthy();
    // Zero redundant stacked .tb-alert-box cards for prerequisites
    expect(tbView.container.querySelectorAll('.tb-alert-box')).toHaveLength(0);

    // Collapsing runtime panel persists to localStorage
    fireEvent.click(tbView.getByTestId('tb-runtime-toggle'));
    expect(localStorage.getItem('autra.testbench.runtimePanelExpanded')).toBe('false');
  });
});
