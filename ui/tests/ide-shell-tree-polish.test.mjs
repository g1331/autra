// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { generate, parse, walk } from 'css-tree';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { problemSummary } from '../src/app/feedback';
import { ToolWindows } from '../src/app/ToolWindows';
import { isSilentOperationCommand, shouldRecordOperationLog } from '../src/app/operationLog';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { actionResources } from '../src/i18n/actions';
import { shellResources } from '../src/i18n/shell';
import { editorResources } from '../src/i18n/editors';
import { previewLanguage, translate } from '../src/i18n';
import { initialState } from './support/workbench-state.mjs';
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

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

beforeEach(() => {
  previewLanguage('en');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  previewLanguage('system');
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

beforeAll(async () => {
  await import('../src/features/views/ArchitectureCanvas');
});

const makeObj = (objectId, parentId, kind, shortName, definitionId = null) => ({
  objectId,
  parentId,
  kind,
  shortName,
  definitionId,
  path: `/${objectId}`,
  sourceId: 'src-1',
  writable: true,
  reason: null,
});

function makeLargeTreeObjects() {
  const objects = [
    makeObj('pkg', null, 'AR-PACKAGE', 'Config'),
    makeObj('mod-com', 'pkg', 'ECUC-MODULE-CONFIGURATION-VALUES', 'Com', '/AUTOSAR/EcucDefs/Com'),
    makeObj(
      'com-cfg',
      'mod-com',
      'ECUC-CONTAINER-VALUE',
      'ComConfig',
      '/AUTOSAR/EcucDefs/Com/ComConfig',
    ),
    makeObj(
      'mod-canif',
      'pkg',
      'ECUC-MODULE-CONFIGURATION-VALUES',
      'CanIf',
      '/AUTOSAR/EcucDefs/CanIf',
    ),
    makeObj(
      'canif-init',
      'mod-canif',
      'ECUC-CONTAINER-VALUE',
      'CanIfInitCfg',
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
    ),
  ];
  for (let i = 1; i <= 210; i += 1) {
    const pad = String(i).padStart(3, '0');
    objects.push(
      makeObj(
        `ipdu-${pad}`,
        'com-cfg',
        'ECUC-CONTAINER-VALUE',
        `ComIPdu_${pad}`,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      ),
    );
  }
  for (let i = 1; i <= 20; i += 1) {
    const pad = String(i).padStart(2, '0');
    objects.push(
      makeObj(
        `canif-rx-${pad}`,
        'canif-init',
        'ECUC-CONTAINER-VALUE',
        `CanIfRx_${pad}`,
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      ),
    );
  }
  return objects;
}

function makeTreeController(objects, extra = {}) {
  return {
    ...initialState(),
    workspace: { name: 'PowertrainEcu' },
    projection: {
      objects,
      fields: [],
      sources: [],
      diagnostics: [],
    },
    selectObject: vi.fn(),
    setTreeVisible: vi.fn(),
    setTreeMode: vi.fn(),
    setTreeFilter: vi.fn(),
    setTreeRevealId: vi.fn(),
    actionReason: () => null,
    stageChange: vi.fn(),
    setInspectorTab: vi.fn(),
    guardContext: (_message, action) => action(),
    ...extra,
  };
}

test('F2: ProjectTree renders 1-3 sticky ancestor headers on scroll and clicking jumps back or collapses', () => {
  const objects = makeLargeTreeObjects();
  const controller = makeTreeController(objects);
  const view = render(React.createElement(ProjectTree, { controller }));
  const tree = view.getByRole('tree');

  // At scrollTop 0, no sticky headers appear.
  expect(view.queryByTestId('tree-sticky-headers')).toBeNull();

  // Scroll deep into Com -> ComConfig -> ComIPdu_* (after CanIf's 22 rows + Com + ComConfig).
  // Sorted modules: CanIf (idx 1), CanIfInitCfg (idx 2), CanIfRx_01..20 (idx 3..22),
  // Com (idx 23), ComConfig (idx 24), ComIPdu_001..210 (idx 25..234).
  fireEvent.scroll(tree, { target: { scrollTop: 30 * 40 } });

  const sticky = view.getByTestId('tree-sticky-headers');
  const stickyRows = sticky.querySelectorAll('.tree-sticky-row');
  expect(stickyRows.length).toBeGreaterThanOrEqual(1);
  expect(stickyRows.length).toBeLessThanOrEqual(3);
  expect(within(sticky).getByTestId('tree-sticky-row-group:modules')).toBeTruthy();
  expect(within(sticky).getByTestId('tree-sticky-row-mod-com')).toBeTruthy();
  expect(within(sticky).getByTestId('tree-sticky-row-com-cfg')).toBeTruthy();

  // Clicking the Com sticky header jumps back to Com and selects it.
  const comJump = within(within(sticky).getByTestId('tree-sticky-row-mod-com')).getByRole(
    'button',
    { name: 'Com' },
  );
  fireEvent.click(comJump);
  expect(controller.selectObject).toHaveBeenCalledWith('mod-com', false);
  expect(tree.scrollTop).toBeLessThan(30 * 40);

  // Scroll back deep into ComConfig and click its sticky collapse button.
  fireEvent.scroll(tree, { target: { scrollTop: 30 * 45 } });
  const stickyAgain = view.getByTestId('tree-sticky-headers');
  const collapseComCfg = within(stickyAgain)
    .getByTestId('tree-sticky-row-com-cfg')
    .querySelector('.tree-sticky-chevron-btn');
  fireEvent.click(collapseComCfg);
  expect(view.queryByRole('treeitem', { name: 'ComIPdu_001' })).toBeNull();
});

test('F8: ProjectTree supports hover micro subtree toggles, Alt+click chevron recursive toggle, and context-menu branch actions', async () => {
  const objects = makeLargeTreeObjects().slice(0, 12);
  const controller = makeTreeController(objects);
  const view = render(React.createElement(ProjectTree, { controller }));

  expect(view.getByRole('treeitem', { name: 'CanIfInitCfg' })).toBeTruthy();
  expect(view.getByRole('treeitem', { name: 'ComConfig' })).toBeTruthy();

  // 1. Hover micro collapse button on group:modules collapses group + nested modules recursively.
  fireEvent.click(view.getByTestId('tree-collapse-subtree-group:modules'));
  expect(view.queryByRole('treeitem', { name: 'CanIf' })).toBeNull();
  expect(view.queryByRole('treeitem', { name: 'Com' })).toBeNull();

  // Normal click on group:modules chevron only expands group:modules (nested CanIf/Com stay collapsed!).
  const groupChevron = view
    .getByRole('treeitem', { name: 'BSW modules' })
    .querySelector('.tree-toggle-btn');
  fireEvent.click(groupChevron);
  expect(view.getByRole('treeitem', { name: 'CanIf' })).toBeTruthy();
  expect(view.queryByRole('treeitem', { name: 'CanIfInitCfg' })).toBeNull();

  // 2. Hover micro expand button on group:modules expands the entire subtree recursively.
  fireEvent.click(view.getByTestId('tree-expand-subtree-group:modules'));
  expect(view.getByRole('treeitem', { name: 'CanIfInitCfg' })).toBeTruthy();
  expect(view.getByRole('treeitem', { name: 'ComConfig' })).toBeTruthy();

  // 3. Alt + Click on chevron recursively collapses and expands the subtree.
  fireEvent.click(groupChevron, { altKey: true });
  expect(view.queryByRole('treeitem', { name: 'CanIf' })).toBeNull();
  fireEvent.click(groupChevron, { altKey: true });
  expect(view.getByRole('treeitem', { name: 'CanIfInitCfg' })).toBeTruthy();
  expect(view.getByRole('treeitem', { name: 'ComConfig' })).toBeTruthy();

  // 4. Context menu on parent node provides recursive branch collapse / expand.
  fireEvent.contextMenu(view.getByRole('treeitem', { name: 'Com' }));
  const collapseMenu = await view.findByRole('menu');
  fireEvent.click(within(collapseMenu).getByTestId('tree-menu-collapse-branch'));
  expect(view.queryByRole('treeitem', { name: 'ComConfig' })).toBeNull();

  fireEvent.contextMenu(view.getByRole('treeitem', { name: 'Com' }));
  const expandMenu = await view.findByRole('menu');
  fireEvent.click(within(expandMenu).getByTestId('tree-menu-expand-branch'));
  expect(view.getByRole('treeitem', { name: 'ComConfig' })).toBeTruthy();
});

test('F4: left and right panel resize handles live in the L0 island gutter outside overflow:hidden islands', async () => {
  let opened = false;
  const caps = () => ({
    fingerprint: 'fp-f4',
    target: 'linux-x64-controlled-v1',
    targets: ['linux-x64-controlled-v1'],
    nativeExecution: true,
    hasWorkspace: opened,
    settingsError: null,
    executionTools: null,
    configuredExecutionTools: null,
    toolError: null,
    environmentOverrides: [],
    operation: null,
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: 'def-f4',
    appearance: 'dark',
    language: 'en',
    actions: ['open', 'create', 'edit', 'save', 'validate'].map((action) => ({
      action,
      available: true,
      reason: null,
    })),
    verificationMode: false,
    recentProjects: [
      {
        kind: 'manifest',
        name: 'GutterEcu',
        path: '/tmp/GutterEcu/workbench-project.json',
        paths: [],
        exists: true,
      },
    ],
  });
  const reply = (value) => ({ value, capabilities: caps(), inputFingerprint: 'fp-f4' });
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_member_project') {
      opened = true;
      return reply({
        name: 'GutterEcu',
        dirty: false,
        integrationCandidate: false,
        files: [],
        issues: [],
      });
    }
    if (command === 'project_projection') {
      return reply({
        workspaceEpoch: 'ep',
        inputFingerprint: 'fp-f4',
        definitionFingerprint: 'def-f4',
        ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
        release: 'R24-11',
        profile: 'singlecore-ecu-v1',
        projectPath: '/tmp/GutterEcu/workbench-project.json',
        dirty: false,
        sources: [],
        objects: [],
        fields: [],
        references: [],
        referenceCandidates: [],
        instanceDefinitions: [],
        extensionDefinitions: [],
        diagnostics: [],
        validation: [],
        capabilities: [],
        acceptedExtensionDefinitions: [],
      });
    }
    return reply(null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByText('GutterEcu')).toBeTruthy());
  await act(async () => {
    fireEvent.click(view.getByText('GutterEcu').closest('button'));
  });
  await waitFor(() => expect(view.getByTestId('left-sidebar-island')).toBeTruthy());

  const frame = view.container.querySelector('.workspace-frame.is-islands');
  const leftIsland = view.getByTestId('left-sidebar-island');
  const central = view.getByTestId('central-workspace');

  // Architecture overview (domain group) collapses the project tree by default (#1210),
  // so no tree resize handle is mounted until the user expands the tree.
  expect(frame.querySelector(':scope > .panel-resize-tree')).toBeNull();

  fireEvent.click(view.getByTestId('layout-toggle-left'));
  const treeHandle = await waitFor(() => {
    const handle = frame.querySelector(':scope > .panel-resize-tree');
    expect(handle).not.toBeNull();
    return handle;
  });

  expect(leftIsland.querySelector('.panel-resize-tree')).toBeNull();
  expect(leftIsland.nextElementSibling).toBe(treeHandle);
  expect(treeHandle.nextElementSibling).toBe(central);

  // Open right auxiliary drawer and confirm inspector resize handle sits in the right L0 gutter.
  fireEvent.click(view.getByTestId('layout-toggle-right'));
  await waitFor(() => expect(view.getByTestId('auxiliary-drawer')).toBeTruthy());
  const drawer = view.getByTestId('auxiliary-drawer');
  const inspectorHandle = frame.querySelector(':scope > .panel-resize-inspector');
  expect(inspectorHandle).not.toBeNull();
  expect(drawer.querySelector('.panel-resize-inspector')).toBeNull();
  expect(central.nextElementSibling).toBe(inspectorHandle);
  expect(inspectorHandle.nextElementSibling).toBe(drawer);
});

test('F5 & Hex cleanup: Shell.css distinguishes active primary pill stepper semantically with zero hardcoded hex colors', () => {
  const shellCss = readFileSync('src/app/Shell.css', 'utf8');
  expect(shellCss).not.toMatch(/inset\s+0\s+-1\.5px\s+0\s+var\(--border-strong\)/);
  expect(shellCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

  const readRuleProps = (cssText, targetSelector) => {
    const props = {};
    const ast = parse(cssText, { parseCustomProperty: true });
    walk(ast, {
      visit: 'Rule',
      enter(rule) {
        if (!rule.prelude || rule.prelude.type !== 'SelectorList') return;
        const matched = rule.prelude.children.some(
          (sel) => generate(sel).replace(/\s+/g, ' ').trim() === targetSelector,
        );
        if (!matched) return;
        rule.block.children.forEach((decl) => {
          if (decl.type === 'Declaration') {
            props[decl.property.toLowerCase()] = generate(decl.value).trim();
          }
        });
      },
    });
    return props;
  };

  const evaluateStepperActiveState = (cssText) => {
    const inactive = readRuleProps(cssText, '.pipe-step');
    const active = readRuleProps(cssText, '.pipe-step.is-active');
    const bg = active.background || active['background-color'] || '';
    const hasSemanticActiveSurface =
      bg !== '' &&
      bg !== 'transparent' &&
      bg !== inactive.background &&
      /var\(--(?:primary|primary-soft|selection)\b/.test(bg);
    const hasDistinctText =
      active.color === 'var(--text)' &&
      active.color !== inactive.color &&
      active['font-weight'] === '600';
    return {
      ok: hasSemanticActiveSurface && hasDistinctText,
      inactive,
      active,
    };
  };

  expect(evaluateStepperActiveState(shellCss).ok).toBe(true);
  // Equivalent premixed semantic token substitution passes; dropping active surface styling fails.
  const premixedSub = shellCss.replace(
    /\.pipe-step\.is-active\s*\{[^}]*\}/,
    '.pipe-step.is-active { background: var(--primary-soft); border-color: var(--primary); color: var(--text); font-weight: 600; }',
  );
  expect(evaluateStepperActiveState(premixedSub).ok).toBe(true);
  const droppedActive = shellCss.replace(/\.pipe-step\.is-active\s*\{[^}]*\}/, '');
  expect(evaluateStepperActiveState(droppedActive).ok).toBe(false);
});

test('F7: action button labels strip trailing ellipses while input placeholders keep ellipses, and view buttons include linear icons', () => {
  for (const lang of ['zh-CN', 'en']) {
    for (const [key, value] of Object.entries(actionResources[lang])) {
      if (!key.startsWith('action.')) continue;
      expect(value, `${lang}:${key}`).not.toMatch(/(…|\.\.\.)$/);
    }
    expect(editorResources[lang]['editor.sched.events.moveTo']).not.toMatch(/(…|\.\.\.)$/);
    expect(editorResources[lang]['editor.comm.addChannelCan']).not.toMatch(/(…|\.\.\.)$/);
    expect(editorResources[lang]['editor.comm.addChannelLin']).not.toMatch(/(…|\.\.\.)$/);
    // Input placeholders keep their trailing ellipsis.
    expect(editorResources[lang]['editor.problems.search']).toMatch(/…$/);
    expect(editorResources[lang]['editor.comm.searchPlaceholder']).toMatch(/…$/);
  }

  const baseController = withCommands({
    ...initialState(),
    workspace: { name: 'Demo', dirty: false, integrationCandidate: false, files: [], issues: [] },
    projection: {
      release: 'R24-11',
      objects: [],
      fields: [],
      sources: [],
      diagnostics: [],
      validation: [],
    },
    openProjectEntry: vi.fn(),
    previewExportDbc: vi.fn(),
    openDocument: vi.fn(),
    openDbcDeltaUpdate: vi.fn(),
    openLdfImport: vi.fn(),
    exportOdxD: vi.fn(),
  });

  const archView = render(React.createElement(ArchitectureCanvas, { controller: baseController }));
  for (const btn of archView.container.querySelectorAll('.stage-actions > button')) {
    expect(btn.querySelector('svg')).not.toBeNull();
    expect(btn.textContent).not.toMatch(/(…|\.\.\.)$/);
  }
  archView.unmount();

  const commView = render(React.createElement(CommunicationView, { controller: baseController }));
  for (const btn of commView.container.querySelectorAll('.stage-actions > button')) {
    expect(btn.querySelector('svg')).not.toBeNull();
    expect(btn.textContent).not.toMatch(/(…|\.\.\.)$/);
  }
  commView.unmount();

  const diagView = render(React.createElement(DiagnosticsView, { controller: baseController }));
  for (const btn of diagView.container.querySelectorAll('.stage-actions > button')) {
    expect(btn.querySelector('svg')).not.toBeNull();
    expect(btn.textContent).not.toMatch(/(…|\.\.\.)$/);
  }
});

test('F9: Activity log filters silent read-only IPCs, covers all bindings in zh-CN & en, and provides error detail copy without exposing raw IPC names', () => {
  // 1. Silent queries & projections are suppressed on done, but always recorded on failed.
  const silentCommands = [
    'prune_missing_recent_projects',
    'assembly_projection',
    'assembly_candidates',
    'lin_communication_projection',
    'project_projection',
    'gateway_projection',
    'list_dbc_channels',
    'read_project_source',
    'preview_save_project',
    'testbench_status',
    'workspace_view',
  ];
  for (const cmd of silentCommands) {
    expect(isSilentOperationCommand(cmd), cmd).toBe(true);
    expect(shouldRecordOperationLog(cmd, 'done'), `${cmd}:done`).toBe(false);
    expect(shouldRecordOperationLog(cmd, 'failed'), `${cmd}:failed`).toBe(true);
  }

  // 2. User side-effect actions are recorded.
  const recordedCommands = [
    'open_member_project',
    'create_project_previewed',
    'save_project',
    'apply_configuration_change',
    'validate_project',
    'generate_ecu_project',
    'build_ecu',
    'export_odx_d',
    'start_virtual_ecu',
    'stop_virtual_ecu',
  ];
  for (const cmd of recordedCommands) {
    expect(shouldRecordOperationLog(cmd, 'done'), `${cmd}:done`).toBe(true);
  }

  // 3. Every IPC command in bindings.ts has bilingual shell.ipc.* copy.
  const bindingsSrc = readFileSync('src/ipc/bindings.ts', 'utf8').split('/* Types */')[0];
  const allCommands = [...bindingsSrc.matchAll(/__TAURI_INVOKE[\s\S]*?\(\s*'([^']+)'/g)].map(
    (m) => m[1],
  );
  expect(allCommands.length).toBeGreaterThan(80);
  for (const cmd of allCommands) {
    expect(shellResources['zh-CN'][`shell.ipc.${cmd}`], `zh-CN:${cmd}`).toBeTruthy();
    expect(shellResources.en[`shell.ipc.${cmd}`], `en:${cmd}`).toBeTruthy();
  }

  // 4. Rendered Activity Log shows human-readable copy, never leaks raw command names, and offers error copy.
  previewLanguage('zh-CN');
  const logCtrl = withCommands({
    ...initialState(),
    toolWindow: 'log',
    operationLog: [
      { command: 'save_project', outcome: 'done', detail: null },
      { command: 'build_ecu', outcome: 'failed', detail: 'gcc: missing Std_Types.h' },
    ],
  });
  const view = render(React.createElement(ToolWindows, { controller: logCtrl }));
  expect(view.container.textContent).toContain('保存配置');
  expect(view.container.textContent).toContain('构建 ECU');
  expect(view.container.textContent).not.toContain('save_project');
  expect(view.container.textContent).not.toContain('build_ecu');
  expect(view.getByRole('button', { name: translate('action.copyDetails') })).toBeTruthy();
});

test('F10: bottom drawer lifts .tool-tabs to top edge, removes redundant inner header, and toggles maximize/restore', () => {
  const baseCtrl = withCommands({
    ...initialState(),
    toolWindow: null,
    lastToolWindow: 'problems',
    problemCount: 0,
    setToolWindow: vi.fn(),
  });
  const view = render(React.createElement(ToolWindows, { controller: baseCtrl }));
  const nav = view.container.querySelector('.tool-tabs');
  const content = view.container.querySelector('.tool-content');

  // .tool-tabs precedes .tool-content in DOM order (sits on top edge of drawer).
  expect(Boolean(nav.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true,
  );
  // Collapsed state hides maximize button and keeps expand chevron.
  expect(view.queryByTestId('bottom-panel-maximize')).toBeNull();
  expect(view.getByTestId('bottom-panel-toggle').getAttribute('aria-expanded')).toBe('false');

  // Expanded state shows maximize + collapse on .tool-tabs and has no redundant .tool-content > header.
  view.rerender(
    React.createElement(ToolWindows, {
      controller: withCommands({ ...baseCtrl, toolWindow: 'build' }),
    }),
  );
  expect(view.container.querySelector('.tool-content > header')).toBeNull();
  const maxBtn = view.getByTestId('bottom-panel-maximize');
  expect(maxBtn.getAttribute('aria-pressed')).toBe('false');
  expect(view.container.querySelector('.panel-resize-tools')).not.toBeNull();

  fireEvent.click(maxBtn);
  expect(maxBtn.getAttribute('aria-pressed')).toBe('true');
  expect(view.container.querySelector('.bottom-tools').classList.contains('is-maximized')).toBe(
    true,
  );
  expect(view.container.querySelector('.panel-resize-tools')).toBeNull();

  fireEvent.click(maxBtn);
  expect(maxBtn.getAttribute('aria-pressed')).toBe('false');
  expect(view.container.querySelector('.bottom-tools').classList.contains('is-maximized')).toBe(
    false,
  );
});

test('bottom strip keeps total, errors and warnings distinct as diagnostics change', () => {
  const base = initialState();
  const warning = { severity: 'warning', message: 'Check link' };
  const summary = problemSummary({
    ...base,
    projection: { diagnostics: [warning, warning, { severity: 'info' }] },
    operationIssues: [{ severity: 'error' }],
    integrationIssues: [{ code: 'INVALID' }],
  });
  const controller = withCommands({ ...base, ...summary, toolWindow: null });
  const view = render(React.createElement(ToolWindows, { controller }));
  const problems = view.container.querySelector('.tool-tabs-list button');
  expect(problems.querySelector('small').textContent).toBe('4');
  expect(problems.querySelector('.is-error').textContent).toBe('2');
  expect(problems.querySelector('.is-warning').textContent).toBe('1');
  view.rerender(
    React.createElement(ToolWindows, { controller: { ...controller, ...problemSummary(base) } }),
  );
  expect(problems.querySelector('small').textContent).toBe('0');
  expect(problems.querySelector('.tool-count')).toBeNull();
});
