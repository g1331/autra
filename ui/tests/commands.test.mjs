// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { message, previewLanguage, translate } from '../src/i18n';
import { initialState } from './support/workbench-state.mjs';
import { WorkbenchMenubar } from '../src/app/menu';
import { withCommands } from './support/commands.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async () => () => {},
    onResized: async () => () => {},
    isMaximized: async () => false,
    destroy: vi.fn(),
  }),
}));
let controller;
vi.mock('../src/app/useWorkbench', () => ({ useWorkbench: () => controller }));
const { default: App } = await import('../src/app/App');

beforeAll(async () => {
  await import('../src/app/CommandPalette');
});

const actions = [
  'setNotice',
  'replaceProject',
  'openProjectEntry',
  'openMemberProject',
  'importHandoff',
  'importHandoffDirectory',
  'previewExportDbc',
  'exportOdxD',
  'openDbcDeltaUpdate',
  'requestSave',
  'saveDirect',
  'startProject',
  'setSettingsOpen',
  'setSettingsCategory',
  'applyCurrentDrafts',
  'restoreAllDrafts',
  'undoWorkspace',
  'redoWorkspace',
  'setTreeVisible',
  'setUiZoom',
  'zoomIn',
  'zoomOut',
  'resetZoom',
  'setInspectorVisible',
  'setInspectorTab',
  'openDocument',
  'closeDocument',
  'focusCommunication',
  'focusDiagnostics',
  'cycleDocumentTab',
  'readSource',
  'setToolWindow',
  'toggleBottomPanel',
  'inspectIntegration',
  'validateProject',
  'exportValidationReport',
  'previewApplicationInitialization',
  'chooseDirectory',
  'changeEcuOutput',
  'changeEcuBuildDirectory',
  'setEcuImportDirectory',
  'previewEcu',
  'generateEcu',
  'preflightEcu',
  'buildEcu',
  'verifyEcu',
  'cancelOperation',
  'prepareChanges',
  'discardChanges',
  'importDefinitionCatalog',
  'verificationOwnedFailure',
  'setTreeMode',
  'setTreeFilter',
  'setTreeRevealId',
  'setGenerationKind',
  'changeTarget',
];
const compilerMissing = message('backend.workbench.compiler_required');

/** The controller `useWorkbench` would return: a saved standard ECU project on the delivery page. */
function workbench(overrides = {}) {
  const { workspace, capabilities, ...rest } = overrides;
  controller = withCommands({
    ...initialState(),
    ...Object.fromEntries(actions.map((name) => [name, vi.fn()])),
    guardContext: vi.fn((_title, run) => run()),
    native: true,
    disabled: false,
    unapplied: false,
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,
    diagnostics: [],
    issues: [],
    problemCount: 0,
    errorCount: 0,
    capabilities: {
      nativeExecution: true,
      toolError: compilerMissing,
      ruleError: null,
      actions: [],
      environmentOverrides: [],
      verificationMode: false,
      ...capabilities,
    },
    executionReason:
      capabilities && 'toolError' in capabilities
        ? (capabilities.toolError ?? '')
        : compilerMissing,
    workspace: {
      name: 'Ecu',
      dirty: false,
      files: [],
      issues: [],
      integrationCandidate: true,
      applicationInitialized: true,
      ...workspace,
    },
    tabs: [{ kind: 'delivery' }],
    activeDocument: { kind: 'delivery' },
    treeVisible: false,
    inspectorVisible: false,
    ...rest,
  });
  return controller;
}

beforeEach(() => {
  previewLanguage('zh-CN');
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  previewLanguage('system');
});

const describedText = (element) =>
  element
    .getAttribute('aria-describedby')
    ?.split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
const page = () => within(document.querySelector('[data-testid="ecu-delivery"]'));
const toolWindow = () => within(document.querySelector('.tool-content'));
const trigger = (name) =>
  document.querySelector(`[role="menubar"]`).querySelectorAll('button')[
    ['file', 'edit', 'view', 'tools', 'help'].indexOf(name)
  ];
function openMenu(name) {
  const button = trigger(name);
  act(() => button.focus());
  fireEvent.keyDown(button, { key: 'ArrowDown' });
  return within(document.querySelector('[role="menu"]'));
}

test('page, tool window and menu show one reason for an unavailable command, and its remedy (A3, A4, A10)', () => {
  workbench({
    toolWindow: 'build',
    generated: { outputDirectory: '/out', files: [] },
    stages: { ...initialState().stages, generate: { state: 'done', detail: '' } },
    buildDirectory: '/build',
  });
  render(React.createElement(App));
  const reason = translate('backend.workbench.compiler_required');
  expect(reason).toBe('未配置编译器');
  const entries = [
    page().getByRole('button', { name: translate('action.build') }),
    toolWindow().getByRole('button', { name: translate('action.build') }),
    openMenu('tools').getByRole('menuitem', { name: translate('action.build') }),
  ];
  for (const entry of entries) {
    expect(entry.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(entry)).toBe(reason);
  }
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  fireEvent.click(entries[0]);
  expect(controller.buildEcu).not.toHaveBeenCalled();
  // The reason is visible beside the group with the entry that resolves it.
  const row = document.getElementById(entries[0].getAttribute('aria-describedby')).closest('li');
  fireEvent.click(within(row).getByRole('button', { name: translate('action.executionTools') }));
  expect(controller.setSettingsCategory).toHaveBeenCalledWith('tools');
  expect(controller.setSettingsOpen).toHaveBeenCalledWith(true);
});

test('an available command runs from the page and the tool window alike', () => {
  workbench({
    capabilities: { toolError: null },
    toolWindow: 'host',
    built: { binaryPath: '/build/ecu', log: '' },
    stages: { ...initialState().stages, build: { state: 'done', detail: '' } },
  });
  render(React.createElement(App));
  for (const button of [
    page().getByRole('button', { name: translate('action.verifyHost') }),
    toolWindow().getByRole('button', { name: translate('action.verifyHost') }),
  ]) {
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(button);
  }
  expect(controller.verifyEcu).toHaveBeenCalledTimes(2);
});

test('the toolbar save button appears only when dirty, carries the workspace reason when disabled, and validate is not duplicated', () => {
  workbench({ disabled: true, capabilities: { ruleError: 'rules unavailable' } });
  render(React.createElement(App));
  const cleanToolbar = within(document.querySelector('.context-toolbar'));
  expect(cleanToolbar.queryByRole('button', { name: translate('action.validate') })).toBeNull();
  expect(cleanToolbar.queryByRole('button', { name: translate('action.save') })).toBeNull();
  cleanup();

  workbench({
    disabled: true,
    unapplied: true,
    capabilities: { ruleError: 'rules unavailable' },
  });
  render(React.createElement(App));
  const toolbar = within(document.querySelector('.context-toolbar'));
  expect(toolbar.queryByRole('button', { name: translate('action.validate') })).toBeNull();
  const save = toolbar.getByRole('button', { name: translate('action.save') });
  expect(save.getAttribute('aria-disabled')).toBe('true');
  expect(describedText(save)).toBe('rules unavailable');
  fireEvent.click(save);
  expect(controller.saveDirect).not.toHaveBeenCalled();
  cleanup();
  // While busy in dirty state, the toolbar's own operation status is the reason.
  workbench({ disabled: true, unapplied: true, busy: message('activity.build') });
  render(React.createElement(App));
  const busy = within(document.querySelector('.context-toolbar')).getByRole('button', {
    name: translate('action.save'),
  });
  expect(describedText(busy)).toBe(
    translate('shell.busy', { operation: translate('activity.build') }),
  );
});

test.each(['zh-CN', 'en'])(
  'ECU delivery explains an uninitialized application with the APPLICATION_UNINITIALIZED remedy (#111, %s)',
  (language) => {
    previewLanguage(language);
    workbench({ workspace: { applicationInitialized: false }, ecuOutputDirectory: '/out' });
    render(React.createElement(App));
    const remedy = translate('backend.prepared.application_initialization_required');
    const preview = page().getByRole('button', { name: translate('action.previewSource') });
    expect(preview.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(preview)).toBe(remedy);
    fireEvent.click(preview);
    expect(controller.previewEcu).not.toHaveBeenCalled();
    const item = openMenu('tools').getByRole('menuitem', {
      name: translate('action.previewSource'),
    });
    expect(describedText(item)).toBe(remedy);
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    const row = page().getByText(remedy).closest('li');
    fireEvent.click(
      within(row).getByRole('button', { name: translate('action.initializeApplication') }),
    );
    expect(controller.previewApplicationInitialization).toHaveBeenCalled();
  },
);

test('an initialized application can be previewed', () => {
  workbench({ ecuOutputDirectory: '/out' });
  render(React.createElement(App));
  const preview = page().getByRole('button', { name: translate('action.previewSource') });
  expect(preview.hasAttribute('aria-disabled')).toBe(false);
  fireEvent.click(preview);
  expect(controller.previewEcu).toHaveBeenCalled();
});

test('global IDE shortcuts work inside text fields while preserving native text editing and physical keys', async () => {
  workbench({
    toolWindow: 'build',
    tabs: [{ kind: 'architecture' }, { kind: 'delivery' }],
    activeDocument: { kind: 'delivery' },
  });
  render(React.createElement(App));
  const field = page().getByLabelText(translate('shell.delivery.output'));
  act(() => field.focus());

  // Standard text-editing shortcuts and Escape remain completely untouched inside inputs.
  for (const init of [
    { key: 'a', code: 'KeyA', ctrlKey: true },
    { key: 'c', code: 'KeyC', ctrlKey: true },
    { key: 'v', code: 'KeyV', ctrlKey: true },
    { key: 'x', code: 'KeyX', ctrlKey: true },
    { key: 'z', code: 'KeyZ', ctrlKey: true },
    { key: 'y', code: 'KeyY', ctrlKey: true },
    { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true },
    { key: 'Backspace', code: 'Backspace' },
    { key: 'Delete', code: 'Delete' },
    { key: 'ArrowLeft', code: 'ArrowLeft' },
    { key: 'Escape', code: 'Escape' },
  ]) {
    expect(fireEvent.keyDown(field, init), `expected native key ${JSON.stringify(init)}`).toBe(
      true,
    );
  }
  expect(controller.undoWorkspace).not.toHaveBeenCalled();
  expect(controller.redoWorkspace).not.toHaveBeenCalled();
  expect(controller.openProjectEntry).not.toHaveBeenCalled();
  expect(controller.setToolWindow).not.toHaveBeenCalled();

  // Global non-text IDE shortcuts (Ctrl+O, Ctrl+N, Ctrl+,, Alt+4) work inside editable fields (#1342).
  expect(fireEvent.keyDown(field, { key: 'o', code: 'KeyO', ctrlKey: true })).toBe(false);
  expect(controller.openProjectEntry).toHaveBeenCalledWith('import');
  expect(fireEvent.keyDown(field, { key: 'n', code: 'KeyN', ctrlKey: true })).toBe(false);
  expect(controller.openProjectEntry).toHaveBeenCalledWith('empty');
  expect(fireEvent.keyDown(field, { key: ',', code: 'Comma', ctrlKey: true })).toBe(false);
  expect(controller.setSettingsOpen).toHaveBeenCalledWith(true);
  expect(fireEvent.keyDown(field, { key: '4', code: 'Digit4', altKey: true })).toBe(false);
  expect(controller.setToolWindow).toHaveBeenCalledWith('build');

  // IME composing suppresses global shortcuts cleanly.
  const composingSave = new KeyboardEvent('keydown', {
    key: 's',
    code: 'KeyS',
    ctrlKey: true,
    isComposing: true,
    bubbles: true,
    cancelable: true,
  });
  field.dispatchEvent(composingSave);
  expect(composingSave.defaultPrevented).toBe(false);
  expect(controller.saveDirect).not.toHaveBeenCalled();

  // Non-text IDE shortcuts (Ctrl+S, Ctrl+Shift+S, Ctrl+B, Ctrl+Tab, Ctrl+W, Ctrl+P, Ctrl+K, Ctrl+Shift+P)
  // work seamlessly while focused inside an editable field, and Ctrl+S blurs to flush pending edits.
  const onBlurSpy = vi.fn();
  field.addEventListener('blur', onBlurSpy);
  fireEvent.keyDown(field, { key: 'ы', code: 'KeyS', ctrlKey: true });
  expect(onBlurSpy).toHaveBeenCalledTimes(1);
  expect(controller.saveDirect).toHaveBeenCalledTimes(1);

  act(() => field.focus());
  fireEvent.keyDown(field, { key: 'Ы', code: 'KeyS', ctrlKey: true, shiftKey: true });
  expect(controller.requestSave).toHaveBeenCalledTimes(1);

  act(() => field.focus());
  fireEvent.keyDown(field, { key: 'b', code: 'KeyB', ctrlKey: true });
  expect(controller.setTreeVisible).toHaveBeenCalledTimes(1);

  act(() => field.focus());
  fireEvent.keyDown(field, { key: 'Tab', code: 'Tab', ctrlKey: true });
  expect(controller.cycleDocumentTab).toHaveBeenCalledWith(1);
  fireEvent.keyDown(field, { key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true });
  expect(controller.cycleDocumentTab).toHaveBeenCalledWith(-1);

  act(() => field.focus());
  fireEvent.keyDown(field, { key: 'w', code: 'KeyW', ctrlKey: true });
  expect(controller.closeDocument).toHaveBeenCalledTimes(1);

  act(() => field.focus());
  fireEvent.keyDown(field, { key: 'p', code: 'KeyP', ctrlKey: true });
  await waitFor(() =>
    expect(document.querySelector('[data-testid="command-palette"]')?.dataset.paletteMode).toBe(
      'quick-open',
    ),
  );
  fireEvent.keyDown(document.activeElement, {
    key: 'P',
    code: 'KeyP',
    ctrlKey: true,
    shiftKey: true,
  });
  expect(document.querySelector('[data-testid="command-palette"]')?.dataset.paletteMode).toBe(
    'commands',
  );
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(document.querySelector('[data-testid="command-palette"]')).toBeNull();

  act(() => field.focus());
  fireEvent.keyDown(field, { key: 'л', code: 'KeyK', ctrlKey: true });
  expect(document.querySelector('[data-testid="command-palette"]')?.dataset.paletteMode).toBe(
    'commands',
  );
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });

  act(() => field.blur());
  fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
  expect(controller.setToolWindow).toHaveBeenCalledWith(null);
});

test('bare Escape never kicks the user off active main workbench tabs to architecture', () => {
  for (const kind of ['communication', 'diagnostics', 'scheduling', 'testbench']) {
    cleanup();
    workbench({
      inspectorVisible: false,
      toolWindow: null,
      tabs: [{ kind: 'architecture' }, { kind }],
      activeDocument: { kind },
    });
    render(React.createElement(App));
    fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
    expect(
      controller.openDocument,
      `Escape on ${kind} must not jump to architecture`,
    ).not.toHaveBeenCalled();
  }
});

test('menus open with ↓, move with ←→, close with Tab, and focus unavailable items with their reason (I7)', async () => {
  workbench();
  render(React.createElement(App));
  const file = openMenu('file');
  expect(document.querySelector('[role="menu"]').getAttribute('aria-labelledby')).toBe(
    trigger('file').id,
  );
  expect(file.getByRole('menuitem', { name: translate('action.newProject') })).toBeTruthy();
  fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
  const menu = document.querySelector('[role="menu"]');
  expect(menu.getAttribute('aria-labelledby')).toBe(trigger('edit').id);
  // Every Edit item is unavailable without history or drafts, yet ↓ moves focus onto them and their reason.
  fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
  const edit = within(menu);
  const undo = edit.getByRole('menuitem', { name: translate('action.undo') });
  expect(document.activeElement).toBe(undo);
  expect(undo.getAttribute('aria-disabled')).toBe('true');
  expect(describedText(undo)).toBe(translate('shell.reason.noUndoHistory'));
  fireEvent.keyDown(undo, { key: 'ArrowDown' });
  // Radix moves roving focus on the next task.
  await act(() => new Promise((resolve) => setTimeout(resolve)));
  expect(document.activeElement.textContent).toContain(translate('action.redo'));
  fireEvent.keyDown(document.activeElement, { key: 'Enter' });
  expect(controller.redoWorkspace).not.toHaveBeenCalled();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  const apply = edit.getByRole('menuitem', { name: translate('action.apply') });
  expect(apply.getAttribute('aria-disabled')).toBe('true');
  expect(describedText(apply)).toBe(translate('shell.reason.noChanges'));
  fireEvent.keyDown(document.activeElement, { key: 'Tab' });
  expect(document.querySelector('[role="menu"]')).toBeNull();

  openMenu('file');
  fireEvent.keyDown(document.activeElement, { key: 'End' });
  await act(() => new Promise((resolve) => setTimeout(resolve)));
  fireEvent.keyDown(document.activeElement, { key: 'Enter' });
  expect(controller.setSettingsOpen).toHaveBeenCalledWith(true);
});

test('menus separate groups and show a reason shared within a group once at its end', () => {
  const command = (id, group, reason = '') => ({ id, label: id, group, reason, run: () => {} });
  render(
    React.createElement(WorkbenchMenubar, {
      label: 'Menu',
      run: vi.fn(),
      commands: [
        command('new', 'open'),
        command('save', 'save', 'Open a project first'),
        command('save-as', 'save', 'Open a project first'),
        command('close', 'close', 'Open a project first'),
        command('settings', 'settings'),
      ].map((entry) => ({ ...entry, menu: 'file' })),
    }),
  );
  openMenu('file');
  const rows = [...document.querySelector('[role="menu"]').children].map((node) =>
    node.getAttribute('role') === 'separator'
      ? '---'
      : node.tagName === 'SMALL'
        ? `(${node.textContent})`
        : node.textContent,
  );
  expect(rows).toEqual([
    'new',
    '---',
    'save',
    'save-as',
    '(Open a project first)',
    '---',
    'close',
    '(Open a project first)',
    '---',
    'settings',
  ]);
});

test('update installation keeps read-only navigation commands enabled while gating workspace writes', () => {
  workbench({
    disabled: true,
    updateInstalling: true,
    busy: null,
    canNavigateBack: true,
    canNavigateForward: true,
    canUndo: true,
    canRedo: true,
    tabs: [{ kind: 'delivery' }, { kind: 'architecture' }],
    activeDocument: { kind: 'delivery' },
  });
  const byId = (id) => controller.commands.find((entry) => entry.id === id);

  // Read-only navigation and tab commands stay available during update download/install.
  for (const id of [
    'architecture',
    'communication',
    'diagnostics',
    'scheduling',
    'testbench',
    'objects',
    'standard',
    'delivery',
    'navigate-back',
    'navigate-forward',
    'next-tab',
    'previous-tab',
    'close-tab',
  ]) {
    expect(byId(id).reason, id).toBe('');
  }

  // Write and mutation commands are gated with the update installation busy reason.
  const expectedInstallBusy = translate('shell.busy', {
    operation: translate('activity.installUpdate'),
  });
  for (const id of [
    'save',
    'preview-save',
    'save-as',
    'export-dbc',
    'export-odx',
    'undo',
    'redo',
    'validate',
    'accept-definitions',
  ]) {
    expect(byId(id).reason, id).toBeTruthy();
  }

  render(React.createElement(App));
  // View menu document item stays clickable while File -> Save is disabled with install reason.
  const viewMenu = openMenu('view');
  const archItem = viewMenu.getByRole('menuitem', {
    name: translate('shell.document.architecture'),
  });
  expect(archItem.hasAttribute('aria-disabled')).toBe(false);
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });

  const fileMenu = openMenu('file');
  const saveItem = fileMenu.getByRole('menuitem', { name: translate('action.save') });
  expect(saveItem.getAttribute('aria-disabled')).toBe('true');
  expect(describedText(saveItem)).toBe(expectedInstallBusy);
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });

  // Alt+0 read-only shortcut dispatches architecture view while Ctrl+S stays blocked.
  fireEvent.keyDown(document.body, { key: '0', code: 'Digit0', altKey: true });
  expect(controller.openDocument).toHaveBeenCalledWith({ kind: 'architecture' });
  fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
  expect(controller.saveDirect).not.toHaveBeenCalled();
});
