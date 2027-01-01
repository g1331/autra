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
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { useWorkbench } from '../src/app/useWorkbench';
import { message, previewLanguage, translate } from '../src/i18n';
import { mockCapabilities } from './support/workbench-state.mjs';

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

function openMenu(view, menu) {
  const trigger = within(view.container.querySelector('[role="menubar"]')).getByRole('menuitem', {
    name: translate(`shell.menu.${menu}`),
  });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return within(document.querySelector('[role="menu"]'));
}

function makeUndoRedoHarness() {
  const parentObj = {
    objectId: 'obj-parent',
    parentId: null,
    sourceId: 'src-ecuc',
    path: '/Configuration/Com',
    shortName: 'Com',
    kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
    definitionId: '/AUTOSAR/EcucDefs/Com',
    writable: true,
    reason: null,
  };
  const createdObj = {
    objectId: 'obj-created',
    parentId: 'obj-parent',
    sourceId: 'src-ecuc',
    path: '/Configuration/Com/NewSignal',
    shortName: 'NewSignal',
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
    writable: true,
    reason: null,
  };
  const createdField = {
    fieldId: 'fld-created',
    objectId: 'obj-created',
    definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
    kind: 'integer',
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    unit: null,
    minimum: '0',
    maximum: '63',
    enumeration: [],
    defaultValue: '0',
    defaultOrigin: null,
    referenceDestinations: [],
    description: null,
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
    reference: null,
    linkedEdit: null,
  };

  let opened = false;
  let revision = 0;
  let dirty = true;
  let canUndo = true;
  let canRedo = false;
  let hasCreated = true;
  let undoCalls = 0;
  let redoCalls = 0;
  let inspectCalls = 0;

  const caps = () =>
    mockCapabilities({
      fingerprint: `1:${revision}`,
      hasWorkspace: opened,
      canUndo: opened ? canUndo : false,
      canRedo: opened ? canRedo : false,
      undoLabel: opened && canUndo ? message('backend.operation.apply_configuration_change') : null,
      redoLabel: opened && canRedo ? message('backend.operation.apply_configuration_change') : null,
      definitionFingerprint: 'defs-sha',
      language: 'en',
    });

  const makeProjection = () => ({
    workspaceEpoch: 'epoch-1',
    inputFingerprint: `1:${revision}`,
    definitionFingerprint: 'defs-sha',
    release: 'R24-11',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'rules-sha' },
    profile: 'singlecore-ecu-v1',
    sources: [{ sourceId: 'src-ecuc', path: '/proj/ecuc.arxml', readonly: false, sha256: 'abc' }],
    projectPath: '/proj/Demo.autra',
    objects: hasCreated ? [parentObj, createdObj] : [parentObj],
    fields: hasCreated ? [createdField] : [],
    references: [],
    referenceCandidates: [],
    instanceDefinitions: [],
    extensionDefinitions: [],
    diagnostics: [],
    validation: [],
    capabilities: [],
    acceptedExtensionDefinitions: [],
    dirty,
  });

  const makeWorkspaceView = () => ({
    integrationCandidate: true,
    applicationInitialized: true,
    name: 'Demo',
    files: [{ path: '/proj/ecuc.arxml', readonly: true, retainedCount: 0 }],
    issues: [],
    dirty,
  });

  const makeInspection = () => ({
    profile: 'singlecore-ecu-v1',
    diagnostics: [],
    description: {
      sources: [],
      composition: { components: [] },
      schedule: { entities: [{ application: true, periodMs: 10 }] },
      signals: [],
    },
  });

  native.open.mockResolvedValue(['/proj/ecuc.arxml']);
  native.invoke.mockImplementation(async (command, args) => {
    const inputFingerprint = args?.fingerprint ?? `1:${revision}`;
    if (command === 'workbench_capabilities') return caps();
    if (command === 'take_pending_external_open') return null;
    if (command === 'open_project') {
      opened = true;
      revision += 1;
      return { value: makeWorkspaceView(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'project_projection') {
      return { value: makeProjection(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'inspect_integration') {
      inspectCalls += 1;
      return { value: makeInspection(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'undo_workspace') {
      undoCalls += 1;
      revision += 1;
      hasCreated = false;
      dirty = false;
      canUndo = false;
      canRedo = true;
      return {
        value: {
          workspace: makeWorkspaceView(),
          projection: makeProjection(),
          label: message('backend.operation.apply_configuration_change'),
        },
        capabilities: caps(),
        inputFingerprint,
      };
    }
    if (command === 'redo_workspace') {
      redoCalls += 1;
      revision += 1;
      hasCreated = true;
      dirty = true;
      canUndo = true;
      canRedo = false;
      return {
        value: {
          workspace: makeWorkspaceView(),
          projection: makeProjection(),
          label: message('backend.operation.apply_configuration_change'),
        },
        capabilities: caps(),
        inputFingerprint,
      };
    }
    return { value: null, capabilities: caps(), inputFingerprint };
  });

  return {
    getStats: () => ({ undoCalls, redoCalls, inspectCalls }),
    setHistory: (next) => {
      if ('canUndo' in next) canUndo = next.canUndo;
      if ('canRedo' in next) canRedo = next.canRedo;
      if ('dirty' in next) dirty = next.dirty;
      if ('hasCreated' in next) hasCreated = next.hasCreated;
    },
  };
}

test('undo safely falls back selection when created object disappears, clears dirty, and redo restores it', async () => {
  const harness = makeUndoRedoHarness();
  const { result } = renderHook(() => useWorkbench());

  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // Open project containing a created object with canUndo=true and dirty=true
  act(() => {
    result.current.setImportPaths(['/proj/ecuc.arxml']);
  });
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.projection?.objects.length).toBe(2));

  // Select the created container and its field
  await act(async () => {
    await result.current.selectObject('obj-created');
  });
  act(() => {
    result.current.setActiveFieldId('fld-created');
  });
  expect(result.current.activeObjectId).toBe('obj-created');
  expect(result.current.activeFieldId).toBe('fld-created');
  expect(result.current.canUndo).toBe(true);
  expect(result.current.canRedo).toBe(false);
  expect(result.current.workspace?.dirty).toBe(true);

  const inspectBefore = harness.getStats().inspectCalls;

  // Undo removes obj-created and returns to saved baseline (dirty=false)
  let ok = false;
  await act(async () => {
    ok = await result.current.undoWorkspace();
  });
  expect(ok).toBe(true);
  expect(harness.getStats().undoCalls).toBe(1);
  // Safe fallback to parent object; stale field cleared; no crash
  expect(result.current.activeObjectId).toBe('obj-parent');
  expect(result.current.objectSelection).toEqual(['obj-parent']);
  expect(result.current.activeFieldId).toBeNull();
  expect(result.current.workspace?.dirty).toBe(false);
  expect(result.current.projection?.dirty).toBe(false);
  expect(result.current.stages.save.state).toBe('done');
  expect(result.current.canUndo).toBe(false);
  expect(result.current.canRedo).toBe(true);
  expect(harness.getStats().inspectCalls).toBeGreaterThan(inspectBefore);

  // Redo restores obj-created and dirty=true
  await act(async () => {
    ok = await result.current.redoWorkspace();
  });
  expect(ok).toBe(true);
  expect(harness.getStats().redoCalls).toBe(1);
  expect(result.current.projection?.objects.map((o) => o.objectId)).toEqual([
    'obj-parent',
    'obj-created',
  ]);
  expect(result.current.workspace?.dirty).toBe(true);
  expect(result.current.stages.save.state).toBe('stale');
  expect(result.current.canUndo).toBe(true);
  expect(result.current.canRedo).toBe(false);
});

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/settings/SettingsPage'),
  ]);
});

test('global Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y leave text inputs, textareas, contenteditable, and modals alone', async () => {
  const harness = makeUndoRedoHarness();
  const view = render(React.createElement(App));
  await waitFor(() =>
    expect(view.getByText(translate('action.importArxml')).closest('button')).toBeTruthy(),
  );

  fireEvent.click(view.getByText(translate('action.importArxml')).closest('button'));
  await act(async () => {
    fireEvent.click(view.getByText(translate('action.chooseArxml')).closest('button'));
  });
  await act(async () => {
    fireEvent.click(view.getByText(translate('action.import')).closest('button'));
  });
  await waitFor(() => expect(view.getByTestId('breadcrumb-bar')).toBeTruthy());

  // Topbar exposes explicit undo/redo controls aligned with Edit menu and shortcuts (#1323).
  const toolbarUndo = view.getByTestId('toolbar-undo');
  const toolbarRedo = view.getByTestId('toolbar-redo');
  expect(toolbarUndo.getAttribute('aria-disabled')).toBeNull();
  expect(toolbarUndo.getAttribute('data-tooltip-label')).not.toContain('[object Object]');
  expect(toolbarRedo.getAttribute('aria-disabled')).toBe('true');

  const checkEditMenu = (expectedUndoDisabled, expectedRedoDisabled) => {
    const editMenu = openMenu(view, 'edit');
    expect(
      editMenu
        .getByRole('menuitem', { name: translate('action.undo') })
        .getAttribute('aria-disabled'),
    ).toBe(expectedUndoDisabled ? 'true' : null);
    expect(
      editMenu
        .getByRole('menuitem', { name: translate('action.redo') })
        .getAttribute('aria-disabled'),
    ).toBe(expectedRedoDisabled ? 'true' : null);
    fireEvent.keyDown(document.querySelector('[role="menu"]'), { key: 'Escape' });
  };

  checkEditMenu(false, true);

  // Mount test input, textarea, and contenteditable elements to verify native undo/redo is never hijacked
  const host = document.createElement('div');
  const input = document.createElement('input');
  input.type = 'text';
  const textarea = document.createElement('textarea');
  const editable = document.createElement('div');
  editable.setAttribute('contenteditable', 'true');
  editable.tabIndex = 0;
  host.append(input, textarea, editable);
  document.body.appendChild(host);

  try {
    for (const element of [input, textarea, editable]) {
      act(() => element.focus());
      expect(fireEvent.keyDown(element, { key: 'z', code: 'KeyZ', ctrlKey: true })).toBe(true);
      expect(
        fireEvent.keyDown(element, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true }),
      ).toBe(true);
      expect(fireEvent.keyDown(element, { key: 'y', code: 'KeyY', ctrlKey: true })).toBe(true);
      expect(fireEvent.keyDown(element, { key: 'z', code: 'KeyZ', metaKey: true })).toBe(true);
    }
    expect(harness.getStats().undoCalls).toBe(0);
    expect(harness.getStats().redoCalls).toBe(0);
    act(() => editable.blur());
  } finally {
    host.remove();
  }

  // Open a blocking modal (Settings): Ctrl+Z must NOT fire workspace undo
  fireEvent.click(
    view.container.querySelector(`button[aria-label="${translate('shell.settings.title')}"]`),
  );
  const settingsDialog = await waitFor(() => {
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    return dialog;
  });
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true });
  expect(harness.getStats().undoCalls).toBe(0);
  fireEvent.keyDown(settingsDialog, { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

  // Non-input state: Ctrl+Z dispatches undo_workspace (including non-Latin key with physical KeyZ)
  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'я', code: 'KeyZ', ctrlKey: true });
  });
  await waitFor(() => expect(harness.getStats().undoCalls).toBe(1));
  checkEditMenu(true, false);

  // Non-input state: Ctrl+Shift+Z dispatches redo_workspace
  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });
  });
  await waitFor(() => expect(harness.getStats().redoCalls).toBe(1));
  checkEditMenu(false, true);

  // Undo via Edit menu click, then redo via Ctrl+Y
  const undoItem = openMenu(view, 'edit').getByRole('menuitem', {
    name: translate('action.undo'),
  });
  await act(async () => {
    fireEvent.click(undoItem);
  });
  await waitFor(() => expect(harness.getStats().undoCalls).toBe(2));

  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'y', code: 'KeyY', ctrlKey: true });
  });
  await waitFor(() => expect(harness.getStats().redoCalls).toBe(2));
}, 15_000);

test('unapplied drafts block undo/redo with a clear notice and never silently drop drafts', async () => {
  const harness = makeUndoRedoHarness();
  const { result } = renderHook(() => useWorkbench());

  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  act(() => {
    result.current.setImportPaths(['/proj/ecuc.arxml']);
  });
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.projection?.objects.length).toBe(2));

  // Stage an unapplied draft
  act(() => {
    result.current.stageChange({
      op: 'set-value',
      changeId: 'draft-1',
      field: { kind: 'existing', fieldId: 'fld-created' },
      expected: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
    });
  });

  expect(result.current.unapplied).toBe(true);
  const undoCmd = result.current.commands.find((entry) => entry.id === 'undo');
  const redoCmd = result.current.commands.find((entry) => entry.id === 'redo');
  expect(undoCmd?.reason).toEqual(message('shell.reason.draft'));
  expect(redoCmd?.reason).toEqual(message('shell.reason.draft'));

  // Calling undoWorkspace while unapplied drafts exist refuses cleanly and keeps drafts intact
  let ok = true;
  await act(async () => {
    ok = await result.current.undoWorkspace();
  });
  expect(ok).toBe(false);
  expect(harness.getStats().undoCalls).toBe(0);
  expect(result.current.changes).toHaveLength(1);
  expect(result.current.notice?.text).toEqual(message('shell.reason.draft'));
});

test('cancel racing an already-committed redo resyncs authoritative dirty workspace and projection', async () => {
  let revision = 0;
  let dirty = false;
  let canUndo = false;
  let canRedo = true;
  const redoDeferred = Promise.withResolvers();
  let viewCalls = 0;
  let projectionCalls = 0;

  const caps = () =>
    mockCapabilities({
      fingerprint: `1:${revision}`,
      hasWorkspace: true,
      canUndo,
      canRedo,
      undoLabel: canUndo ? message('backend.operation.apply_configuration_change') : null,
      redoLabel: canRedo ? message('backend.operation.apply_configuration_change') : null,
      definitionFingerprint: 'defs-sha',
      language: 'en',
    });

  const makeView = () => ({
    integrationCandidate: false,
    applicationInitialized: false,
    name: 'RaceProj',
    files: [{ path: '/proj/ecuc.arxml', readonly: true, retainedCount: 0 }],
    issues: [],
    dirty,
  });

  const makeProjection = () => ({
    workspaceEpoch: 'epoch-race',
    inputFingerprint: `1:${revision}`,
    definitionFingerprint: 'defs-sha',
    release: 'R24-11',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'rules-sha' },
    profile: 'singlecore-ecu-v1',
    sources: [{ sourceId: 'src-ecuc', path: '/proj/ecuc.arxml', readonly: false, sha256: 'abc' }],
    projectPath: '/proj/RaceProj.autra',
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
    dirty,
  });

  native.invoke.mockImplementation(async (command, args) => {
    const inputFingerprint = args?.fingerprint ?? `1:${revision}`;
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_project') {
      revision += 1;
      return { value: makeView(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'project_projection') {
      projectionCalls += 1;
      return { value: makeProjection(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'workspace_view') {
      viewCalls += 1;
      return { value: makeView(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'redo_workspace') {
      // Backend commits redo before cancel arrives, advancing revision and setting dirty=true
      revision += 1;
      dirty = true;
      canUndo = true;
      canRedo = false;
      const reply = {
        value: {
          workspace: makeView(),
          projection: makeProjection(),
          label: message('backend.operation.apply_configuration_change'),
        },
        capabilities: caps(),
        inputFingerprint,
      };
      return redoDeferred.promise.then(() => reply);
    }
    if (command === 'cancel_operation') {
      // Backend rejects cancel because fingerprint changed when redo committed
      throw message('backend.workbench.stale_delivery');
    }
    return { value: null, capabilities: caps(), inputFingerprint };
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  act(() => {
    result.current.setImportPaths(['/proj/ecuc.arxml']);
  });
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.projection).not.toBeNull());
  expect(result.current.workspace?.dirty).toBe(false);
  expect(result.current.projection?.dirty).toBe(false);

  const viewCallsBefore = viewCalls;
  const projectionCallsBefore = projectionCalls;

  // Start redo (commits on backend, reply still pending on frontend)
  let redoPromise;
  act(() => {
    redoPromise = result.current.redoWorkspace();
  });

  // Cancel arrives and fails with stale fingerprint; frontend must resync authoritative dirty state
  await act(async () => {
    await result.current.cancelOperation();
  });

  // Settle the discarded late redo promise
  await act(async () => {
    redoDeferred.resolve();
    await redoPromise;
  });

  expect(viewCalls).toBeGreaterThan(viewCallsBefore);
  expect(projectionCalls).toBeGreaterThan(projectionCallsBefore);
  expect(result.current.workspace?.dirty).toBe(true);
  expect(result.current.projection?.dirty).toBe(true);
  expect(result.current.stages.save.state).toBe('stale');
  expect(result.current.canUndo).toBe(true);
  expect(result.current.canRedo).toBe(false);
});

test('undo preserves tabs opened during in-flight request and clears stale sourceText on read failure', async () => {
  let revision = 0;
  let dirty = true;
  let canUndo = true;
  let canRedo = false;
  const undoDeferred = Promise.withResolvers();
  let failSourceRead = false;

  const caps = () =>
    mockCapabilities({
      fingerprint: `1:${revision}`,
      hasWorkspace: true,
      canUndo,
      canRedo,
      undoLabel: canUndo ? message('backend.operation.apply_configuration_change') : null,
      redoLabel: canRedo ? message('backend.operation.apply_configuration_change') : null,
      definitionFingerprint: 'defs-sha',
      language: 'en',
    });

  const makeView = () => ({
    integrationCandidate: false,
    applicationInitialized: false,
    name: 'TabSourceProj',
    files: [{ path: '/proj/ecuc.arxml', readonly: true, retainedCount: 0 }],
    issues: [],
    dirty,
  });

  const makeProjection = () => ({
    workspaceEpoch: 'epoch-tab',
    inputFingerprint: `1:${revision}`,
    definitionFingerprint: 'defs-sha',
    release: 'R24-11',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'rules-sha' },
    profile: 'singlecore-ecu-v1',
    sources: [{ sourceId: 'src-ecuc', path: '/proj/ecuc.arxml', readonly: false, sha256: 'abc' }],
    projectPath: '/proj/TabSourceProj.autra',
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
    dirty,
  });

  native.invoke.mockImplementation(async (command, args) => {
    const inputFingerprint = args?.fingerprint ?? `1:${revision}`;
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_project') {
      revision += 1;
      return { value: makeView(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'project_projection') {
      return { value: makeProjection(), capabilities: caps(), inputFingerprint };
    }
    if (command === 'read_project_source') {
      if (failSourceRead) throw new Error('disk read failed');
      return { value: '<AUTOSAR>OLD_XML</AUTOSAR>', capabilities: caps(), inputFingerprint };
    }
    if (command === 'undo_workspace') {
      return undoDeferred.promise.then(() => {
        revision += 1;
        dirty = false;
        canUndo = false;
        canRedo = true;
        return {
          value: {
            workspace: makeView(),
            projection: makeProjection(),
            label: message('backend.operation.apply_configuration_change'),
          },
          capabilities: caps(),
          inputFingerprint,
        };
      });
    }
    if (command === 'redo_workspace') {
      revision += 1;
      dirty = true;
      canUndo = true;
      canRedo = false;
      return {
        value: {
          workspace: makeView(),
          projection: makeProjection(),
          label: message('backend.operation.apply_configuration_change'),
        },
        capabilities: caps(),
        inputFingerprint,
      };
    }
    return { value: null, capabilities: caps(), inputFingerprint };
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  act(() => {
    result.current.setImportPaths(['/proj/ecuc.arxml']);
  });
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.projection).not.toBeNull());

  // 1) Start undo; while pending, user opens and switches to Communication tab
  let undoPromise;
  act(() => {
    undoPromise = result.current.undoWorkspace();
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  expect(result.current.activeDocument).toEqual({ kind: 'communication' });

  await act(async () => {
    undoDeferred.resolve();
    await undoPromise;
  });

  // User's newly opened tab during pending undo must be preserved!
  expect(result.current.tabs).toContainEqual({ kind: 'communication' });
  expect(result.current.activeDocument).toEqual({ kind: 'communication' });

  // 2) Open source tab with cached OLD_XML, then redo while read_project_source fails:
  // stale OLD_XML must be cleared to null so the UI never displays pre-redo XML!
  await act(async () => {
    await result.current.readSource('src-ecuc');
  });
  expect(result.current.activeDocument).toEqual({ kind: 'source', sourceId: 'src-ecuc' });
  expect(result.current.sourceText).toBe('<AUTOSAR>OLD_XML</AUTOSAR>');

  failSourceRead = true;
  await act(async () => {
    await result.current.redoWorkspace();
  });
  expect(result.current.sourceText).toBeNull();
  expect(result.current.notice?.tone).toBe('error');
});
