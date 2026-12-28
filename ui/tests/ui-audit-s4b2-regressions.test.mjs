// @vitest-environment jsdom
import { createElement } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { message, previewLanguage } from '../src/i18n';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { createOperationRunner } from '../src/app/operationRunner';
import { stageDefaults } from '../src/features/delivery/stages';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { useSyncTestbenchStatus } from '../src/features/delivery/testbenchActions';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { Tabs } from '../src/features/project/Tabs';
import { createProjectActions } from '../src/features/project/projectActions';
import { createLinActions, emptyLdfImportRequest } from '../src/features/editing/linActions';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import { createSettingsActions } from '../src/features/settings/settingsActions';
import { LinChannelPane } from '../src/features/views/LinChannelPane';
import { SchedulingTasksPanel } from '../src/features/views/SchedulingTasksPanel';
import { EventBindingDialog } from '../src/features/views/TaskEventDialogs';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { withCommands } from './support/commands.mjs';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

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
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

let mockedWorkbenchController = null;
vi.mock('../src/app/useWorkbench', () => ({
  useWorkbench: () => mockedWorkbenchController,
}));

const { default: App } = await import('../src/app/App');

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeAll(async () => {
  await Promise.all([
    import('../src/app/CommandPalette'),
    import('../src/app/PreviewDialogs'),
    import('../src/features/views/ArchitectureCanvas'),
  ]);
});

beforeEach(() => {
  localStorage.clear();
  previewLanguage('en');
  delete document.documentElement.dataset.reducedMotion;
});

afterEach(() => {
  cleanup();
  mockedWorkbenchController = null;
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  delete document.documentElement.dataset.reducedMotion;
  previewLanguage('system');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createSessionHarness(initialPatch = {}, callImpl = async () => null) {
  const store = createWorkbenchStore();
  const baseState = store.patch({
    workspace: mockWorkspace({ integrationCandidate: true, applicationInitialized: true }),
    capabilities: mockCapabilities({
      hasWorkspace: true,
      projectPaths: {
        projectRoot: '/ws/demo',
        defaultEcuOutputDirectory: '/ws/demo/generated',
        ecuOutputDirectory: '/ws/demo/generated',
        defaultBuildDirectory: '/ws/demo/build',
        buildDirectory: '/ws/demo/build',
        defaultDbcExportDirectory: '/ws/demo/dbc',
        dbcExportDirectory: '/ws/demo/dbc',
        defaultExternalSdkDirectory: '',
        externalSdkDirectory: null,
        hasLocalOverride: false,
      },
    }),
    ...initialPatch,
  });
  const stateRef = { current: baseState };
  const patchState = (patch) => {
    stateRef.current = store.patch(patch);
  };
  const field = (key) => (next) => {
    const prev = stateRef.current[key];
    const resolved = typeof next === 'function' ? next(prev) : next;
    patchState({ [key]: resolved });
  };
  const call = vi.fn(async (command, payload) => callImpl(command, payload));
  const session = {
    get state() {
      return stateRef.current;
    },
    stateRef,
    capabilitiesRef: { current: stateRef.current.capabilities },
    epoch: { current: 1 },
    running: { current: false },
    externalSdkSeq: { current: 0 },
    ldfPreviewSeq: { current: 0 },
    ldfPickerSeq: { current: 0 },
    pendingGuard: { current: null },
    pendingReplacement: { current: null },
    changeConfirmation: { current: null },
    catalogDecision: { current: null },
    field,
    patchState,
    call,
  };
  return { store, session, stateRef, patchState, call };
}

function makeLinChannelFixture(shortName, pathPrefix, schedules) {
  return {
    shortName,
    role: 'MASTER',
    editable: true,
    readonlyReason: null,
    baudrate: 19200,
    mainFunctionPeriodMs: 10,
    linChannelId: 0,
    commChannelPath: `${pathPrefix}/ComM`,
    linIfChannelPath: `${pathPrefix}/${shortName}`,
    linChannelPath: `${pathPrefix}/Lin`,
    linTrcvChannelPath: null,
    linSmChannelPath: `${pathPrefix}/LinSM`,
    frames: [
      {
        path: `${pathPrefix}/${shortName}/CmdFrame`,
        shortName: 'CmdFrame',
        frameId: 0x10,
        pid: 0x50,
        frameType: 'UNCONDITIONAL',
        isDiagnostic: false,
        direction: 'TX',
        length: 4,
        checksumModel: 'ENHANCED',
        pduRef: '/Config/EcuC/Pdu_Cmd',
        pduResolved: true,
        txPduId: 0,
        publisherNode: 'MasterNode',
        referencingSlots: [],
      },
      {
        path: `${pathPrefix}/${shortName}/StatusFrame`,
        shortName: 'StatusFrame',
        frameId: 0x11,
        pid: 0x11,
        frameType: 'UNCONDITIONAL',
        isDiagnostic: false,
        direction: 'RX',
        length: 4,
        checksumModel: 'ENHANCED',
        pduRef: '/Config/EcuC/Pdu_Status',
        pduResolved: true,
        txPduId: null,
        publisherNode: 'SlaveNode',
        referencingSlots: [],
      },
    ],
    schedules,
  };
}

describe('Defect 1: App.tsx handleMouseHistory blocks mouse back/forward behind modal dialogs and LinChannelPickerDialog', () => {
  test('ignores mouse buttons 3/4 when [role="dialog"], [role="alertdialog"], or quickOpenLinPicker is open', async () => {
    const navigateBack = vi.fn();
    const navigateForward = vi.fn();
    const linChannelA = makeLinChannelFixture('LinBody', '/Config/LinIf', []);
    const linChannelB = makeLinChannelFixture('LinDoor', '/Config/LinIf', []);
    mockedWorkbenchController = withCommands(
      mockController({
        workspace: mockWorkspace({ name: 'NavDemo' }),
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection: mockProjection({
          objects: [
            {
              objectId: 'mod-linif',
              parentId: null,
              sourceId: 's1',
              path: '/Config/LinIf',
              shortName: 'LinIf',
              kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
              definitionId: '/AUTOSAR/EcucDefs/LinIf',
              writable: true,
              reason: null,
            },
          ],
        }),
        linProjection: { workspaceRevision: 1, channels: [linChannelA, linChannelB] },
        linProjectionStatus: 'ready',
        navigateBack,
        navigateForward,
      }),
    );

    const view = render(createElement(App));

    // Baseline: when no modal is open, buttons 3 and 4 navigate history
    fireEvent(window, new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true }));
    fireEvent(window, new MouseEvent('mouseup', { button: 4, bubbles: true, cancelable: true }));
    expect(navigateBack).toHaveBeenCalledTimes(1);
    expect(navigateForward).toHaveBeenCalledTimes(1);
    navigateBack.mockClear();
    navigateForward.mockClear();

    // Feature-level [role="dialog"] blocks mouse history while still preventing default
    const featureDialog = document.createElement('div');
    featureDialog.setAttribute('role', 'dialog');
    document.body.appendChild(featureDialog);
    try {
      const backEv = new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true });
      const fwdEv = new MouseEvent('mouseup', { button: 4, bubbles: true, cancelable: true });
      window.dispatchEvent(backEv);
      window.dispatchEvent(fwdEv);
      expect(backEv.defaultPrevented).toBe(true);
      expect(fwdEv.defaultPrevented).toBe(true);
      expect(navigateBack).not.toHaveBeenCalled();
      expect(navigateForward).not.toHaveBeenCalled();
    } finally {
      featureDialog.remove();
    }

    // [role="alertdialog"] also blocks mouse history
    const alertDialog = document.createElement('div');
    alertDialog.setAttribute('role', 'alertdialog');
    document.body.appendChild(alertDialog);
    try {
      const backEv = new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true });
      window.dispatchEvent(backEv);
      expect(backEv.defaultPrevented).toBe(true);
      expect(navigateBack).not.toHaveBeenCalled();
    } finally {
      alertDialog.remove();
    }

    // Open quickOpenLinPicker via Quick Open -> selecting LinIf with 2 LIN channels
    fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
    const paletteEl = await view.findByTestId('command-palette');
    const paletteInput = paletteEl.querySelector('[role="combobox"]');
    expect(paletteInput).toBeTruthy();
    fireEvent.change(paletteInput, { target: { value: 'LinIf' } });
    const linOption = await waitFor(() => {
      const match = [...paletteEl.querySelectorAll('[role="option"]')].find((el) =>
        /LinIf/i.test(el.textContent ?? ''),
      );
      expect(match).toBeTruthy();
      return match;
    });
    fireEvent.click(linOption);
    await waitFor(() => expect(view.getByTestId('lin-channel-picker-list')).toBeTruthy());

    const pickerBackEv = new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true });
    const pickerFwdEv = new MouseEvent('mouseup', { button: 4, bubbles: true, cancelable: true });
    window.dispatchEvent(pickerBackEv);
    window.dispatchEvent(pickerFwdEv);
    expect(pickerBackEv.defaultPrevented).toBe(true);
    expect(pickerFwdEv.defaultPrevented).toBe(true);
    expect(navigateBack).not.toHaveBeenCalled();
    expect(navigateForward).not.toHaveBeenCalled();
  });
});

describe('Defect 2: deliveryActions.ts changeEcuOutput and changeEcuBuildDirectory preserve live stateRef.current.stages', () => {
  test('does not clobber updated save/validate/generate stages with stale initial render-time stages', () => {
    const { session, stateRef, patchState } = createSessionHarness({
      stages: { ...stageDefaults },
    });
    const markStage = vi.fn();
    const run = createOperationRunner(session, async () => {}, markStage);
    const actions = createDeliveryActions(session, {
      run,
      acceptView: vi.fn(),
      markStage,
      continueReplacement: vi.fn(async () => {}),
      unapplied: false,
      invalidateAfterEdit: vi.fn(),
      applyProject: vi.fn(),
      guardContext: vi.fn(async () => {}),
      replaceProject: vi.fn(async () => {}),
      acceptIntegration: vi.fn(),
    });

    // Advance live stages AFTER createDeliveryActions captured initial render-time `stages`
    patchState({
      stages: {
        save: { state: 'done', detail: message('workflow.stage.projectSaved') },
        validate: { state: 'done', detail: message('workflow.stage.validationDone') },
        generate: { state: 'done', detail: '/ws/demo/generated' },
        build: { state: 'done', detail: '/ws/demo/build/ecu' },
        virtual: { state: 'done', detail: message('workflow.stage.ecuVerified') },
      },
    });

    actions.changeEcuOutput('/ws/demo/generated-v2');
    expect(stateRef.current.stages.save.state).toBe('done');
    expect(stateRef.current.stages.validate.state).toBe('done');
    expect(stateRef.current.stages.generate).toEqual(stageDefaults.generate);
    expect(stateRef.current.stages.build).toEqual(stageDefaults.build);
    expect(stateRef.current.stages.virtual).toEqual(stageDefaults.virtual);

    // Re-advance generate/build/virtual and change build directory
    patchState({
      stages: {
        ...stateRef.current.stages,
        generate: { state: 'done', detail: '/ws/demo/generated-v2' },
        build: { state: 'done', detail: '/ws/demo/build/ecu' },
        virtual: { state: 'done', detail: message('workflow.stage.ecuVerified') },
      },
    });

    actions.changeEcuBuildDirectory('/ws/demo/build-v2');
    expect(stateRef.current.stages.save.state).toBe('done');
    expect(stateRef.current.stages.validate.state).toBe('done');
    expect(stateRef.current.stages.generate.state).toBe('done');
    expect(stateRef.current.stages.build).toEqual(stageDefaults.build);
    expect(stateRef.current.stages.virtual).toEqual(stageDefaults.virtual);
  });
});

describe('Defect 3: deliveryActions.ts verifyExternalSdkBuild clears stale externalSdkBuild up front', () => {
  test('clears prior externalSdkBuild immediately when verification starts and keeps it null on failure', async () => {
    const pendingVerify = deferred();
    const priorBuild = {
      schema: 'autra-external-sdk-build-v1',
      formatVersion: 1,
      sdkRoot: '/opt/vendor/sdk',
      passed: true,
      compiledUnits: 3,
      durationMs: 420,
      summary: 'All units compiled',
      diagnostics: [],
    };
    const { session, stateRef } = createSessionHarness(
      {
        externalSdkDirectory: '/opt/vendor/sdk',
        externalSdkBuild: priorBuild,
      },
      async (command) => {
        if (command === 'verify_external_sdk_build') return pendingVerify.promise;
        return null;
      },
    );
    const markStage = vi.fn();
    const run = createOperationRunner(session, async () => {}, markStage);
    const actions = createDeliveryActions(session, {
      run,
      acceptView: vi.fn(),
      markStage,
      continueReplacement: vi.fn(async () => {}),
      unapplied: false,
      invalidateAfterEdit: vi.fn(),
      applyProject: vi.fn(),
      guardContext: vi.fn(async () => {}),
      replaceProject: vi.fn(async () => {}),
      acceptIntegration: vi.fn(),
    });

    actions.verifyExternalSdkBuild();
    // Cleared immediately before the IPC resolves or rejects
    expect(stateRef.current.externalSdkBuild).toBeNull();

    await act(async () => {
      pendingVerify.reject(new Error('toolchain compile failed'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(stateRef.current.externalSdkBuild).toBeNull();
    expect(stateRef.current.notice?.tone).toBe('error');
  });
});

describe('Defect 4: testbenchActions.ts useSyncTestbenchStatus keeps stable focus listeners and 600ms interval across renders', () => {
  test('does not tear down focus/visibilitychange listeners or reset 600ms poll interval when refreshTestbenchStatus identity changes', () => {
    vi.useFakeTimers();
    const workspace = mockWorkspace();
    const snapshot = { bridgeStatus: { running: true }, traces: [] };
    const { session } = createSessionHarness({
      workspace,
      activeDocument: { kind: 'testbench' },
      testbenchSnapshot: snapshot,
      busy: null,
    });

    const addWindowSpy = vi.spyOn(window, 'addEventListener');
    const removeWindowSpy = vi.spyOn(window, 'removeEventListener');
    const addDocSpy = vi.spyOn(document, 'addEventListener');
    const removeDocSpy = vi.spyOn(document, 'removeEventListener');
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval');

    const refreshV1 = vi.fn(async () => {});
    const refreshV2 = vi.fn(async () => {});

    const { rerender, unmount } = renderHook(
      ({ refresh }) => useSyncTestbenchStatus(session, refresh),
      { initialProps: { refresh: refreshV1 } },
    );

    const focusAddsBefore = addWindowSpy.mock.calls.filter(([type]) => type === 'focus').length;
    const visAddsBefore = addDocSpy.mock.calls.filter(
      ([type]) => type === 'visibilitychange',
    ).length;
    const intervalCountBefore = setIntervalSpy.mock.calls.length;
    expect(focusAddsBefore).toBe(1);
    expect(visAddsBefore).toBe(1);
    expect(intervalCountBefore).toBe(1);
    refreshV1.mockClear();

    // Advance 400ms, then rerender with a new refreshTestbenchStatus closure (simulating any state render)
    vi.advanceTimersByTime(400);
    rerender({ refresh: refreshV2 });

    expect(removeWindowSpy.mock.calls.filter(([type]) => type === 'focus')).toHaveLength(0);
    expect(removeDocSpy.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(0);
    expect(clearIntervalSpy).not.toHaveBeenCalled();
    expect(setIntervalSpy.mock.calls.length).toBe(intervalCountBefore);

    // Remaining 200ms completes the ORIGINAL 600ms interval and invokes the latest closure refreshV2
    vi.advanceTimersByTime(200);
    expect(refreshV1).not.toHaveBeenCalled();
    expect(refreshV2).toHaveBeenCalledTimes(1);

    // Focus event invokes the latest closure without listener churn
    window.dispatchEvent(new Event('focus'));
    expect(refreshV2).toHaveBeenCalledTimes(2);

    unmount();
  });
});

describe('Defect 5: ProjectTree.tsx clears stale pendingFocus when target cannot be focused', () => {
  function makeTreeObjects(count = 80) {
    const objs = [
      {
        objectId: 'pkg',
        parentId: null,
        sourceId: 'src-1',
        path: '/Config',
        shortName: 'Config',
        kind: 'AR-PACKAGE',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'mod-com',
        parentId: 'pkg',
        sourceId: 'src-1',
        path: '/Config/Com',
        shortName: 'Com',
        kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
        definitionId: '/AUTOSAR/EcucDefs/Com',
        writable: true,
        reason: null,
      },
      {
        objectId: 'com-cfg',
        parentId: 'mod-com',
        sourceId: 'src-1',
        path: '/Config/Com/ComConfig',
        shortName: 'ComConfig',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig',
        writable: true,
        reason: null,
      },
    ];
    for (let i = 0; i < count; i += 1) {
      const pad = String(i).padStart(3, '0');
      objs.push({
        objectId: `sig-${pad}`,
        parentId: 'com-cfg',
        sourceId: 'src-1',
        path: `/Config/Com/ComConfig/Sig_${pad}`,
        shortName: `Sig_${pad}`,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
        writable: true,
        reason: null,
      });
    }
    return objs;
  }

  function makeTreeController(objects, extra = {}) {
    return withCommands(
      mockController({
        workspace: mockWorkspace({ name: 'TreeFocusDemo' }),
        projection: mockProjection({
          objects,
          sources: [{ sourceId: 'src-1', path: '/ws/Com.arxml', readonly: false, sha256: 'a' }],
        }),
        treeVisible: true,
        treeMode: 'objects',
        treeFilter: '',
        selectObject: vi.fn(),
        setTreeVisible: vi.fn(),
        setTreeMode: vi.fn(),
        setTreeFilter: vi.fn(),
        setTreeRevealId: vi.fn(),
        ...extra,
      }),
    );
  }

  test.each(['files', 'filtered', 'removed'])(
    'does not steal focus later after pendingFocus target disappears via %s',
    (mode) => {
      const objects = makeTreeObjects(80);
      let view;
      const onSelect = vi.fn(() => {
        if (mode === 'files') {
          view.rerender(
            createElement(
              TooltipProvider,
              null,
              createElement(ProjectTree, {
                controller: makeTreeController(objects, {
                  treeMode: 'files',
                  selectObject: onSelect,
                }),
              }),
            ),
          );
        } else if (mode === 'filtered') {
          view.rerender(
            createElement(
              TooltipProvider,
              null,
              createElement(ProjectTree, {
                controller: makeTreeController(objects, {
                  treeFilter: 'NOMATCH_ZZZ',
                  selectObject: onSelect,
                }),
              }),
            ),
          );
        } else {
          view.rerender(
            createElement(
              TooltipProvider,
              null,
              createElement(ProjectTree, {
                controller: makeTreeController([objects[0]], { selectObject: onSelect }),
              }),
            ),
          );
        }
      });

      view = render(
        createElement(
          TooltipProvider,
          null,
          createElement(ProjectTree, {
            controller: makeTreeController(objects, { selectObject: onSelect }),
          }),
        ),
      );

      // Scroll down so mod-com becomes a sticky header, then click sticky jump (sets pendingFocus = 'mod-com')
      const tree = view.getByRole('tree');
      fireEvent.scroll(tree, { target: { scrollTop: 30 * 40 } });
      const sticky = view.getByTestId('tree-sticky-headers');
      const comJump = within(within(sticky).getByTestId('tree-sticky-row-mod-com')).getByRole(
        'button',
        { name: 'Com' },
      );
      fireEvent.click(comJump);
      expect(onSelect).toHaveBeenCalledWith('mod-com', false);

      // User moves focus to the search input while target is hidden/unmounted
      const searchInput = view.getByLabelText(/search project tree/i);
      searchInput.focus();
      expect(document.activeElement).toBe(searchInput);

      // Later, the tree returns to objects mode / clears filter / restores objects
      view.rerender(
        createElement(
          TooltipProvider,
          null,
          createElement(ProjectTree, {
            controller: makeTreeController(objects, { selectObject: onSelect }),
          }),
        ),
      );

      // Focus MUST remain on the search input (zero delayed focus theft!)
      expect(document.activeElement).toBe(searchInput);
    },
  );

  test('preserves legitimate off-screen scroll-into-view virtualization focus on End key', () => {
    const objects = makeTreeObjects(120);
    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(ProjectTree, { controller: makeTreeController(objects) }),
      ),
    );
    const first = view.getAllByRole('treeitem')[0];
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'End' });
    const last = view.getByRole('treeitem', { name: 'Sig_119' });
    expect(document.activeElement).toBe(last);
  });
});

describe('Defect 6: Tabs.tsx handleChipPointerDown cleans up unclosed prior drag before starting a new drag', () => {
  function mockTabChipGeometry(container, widths = [100, 100, 100]) {
    const chips = [...container.querySelectorAll('[role="tablist"] > [role="presentation"]')];
    let cursor = 0;
    chips.forEach((chip, index) => {
      const width = widths[index] ?? 100;
      const left = cursor;
      cursor += width;
      chip.getBoundingClientRect = () => ({
        left,
        right: left + width,
        top: 0,
        bottom: 34,
        width,
        height: 34,
        x: left,
        y: 0,
        toJSON: () => ({}),
      });
    });
    return chips;
  }

  function makePointerEvent(type, init = {}) {
    const EventCtor = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
    const ev = new EventCtor(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      isPrimary: true,
      pointerId: 1,
      ...init,
    });
    if (ev.pointerId === undefined) {
      Object.defineProperty(ev, 'pointerId', { configurable: true, value: init.pointerId ?? 1 });
    }
    if (ev.isPrimary === undefined) {
      Object.defineProperty(ev, 'isPrimary', { configurable: true, value: init.isPrimary ?? true });
    }
    return ev;
  }

  test('removes prior window listeners, releases prior pointer capture, and does not swallow next click', () => {
    const onSelect = vi.fn();
    const onReorder = vi.fn();
    const items = ['a', 'b', 'c'].map((key) => ({ key, label: key.toUpperCase() }));

    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(Tabs, {
          id: 'docs',
          label: 'Documents',
          items,
          selected: 'a',
          onSelect,
          onReorder,
          manual: true,
        }),
      ),
    );

    const chips = mockTabChipGeometry(view.container, [100, 100, 100]);
    const releaseCapture = vi.fn();
    chips.forEach((chip) => {
      chip.setPointerCapture = vi.fn();
      chip.hasPointerCapture = () => true;
      chip.releasePointerCapture = releaseCapture;
    });

    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const dragTypes = new Set(['pointermove', 'pointerup', 'pointercancel', 'keydown']);
    const countDragListeners = (spy) =>
      spy.mock.calls.filter(([type]) => dragTypes.has(type)).length;

    // Start drag 1 on chip 0 and move past threshold, but NEVER dispatch pointerup/pointercancel
    fireEvent(chips[0], makePointerEvent('pointerdown', { pointerId: 1, clientX: 40 }));
    fireEvent(window, makePointerEvent('pointermove', { pointerId: 1, clientX: 160 }));
    expect(chips[0].classList.contains('is-dragging')).toBe(true);
    expect(countDragListeners(addSpy)).toBe(4);
    expect(countDragListeners(removeSpy)).toBe(0);

    // Start a NEW pointerdown (pointerId: 2) on chip 2 while drag 1 was unclosed
    fireEvent(chips[2], makePointerEvent('pointerdown', { pointerId: 2, clientX: 250 }));
    expect(releaseCapture).toHaveBeenCalledWith(1);
    expect(countDragListeners(removeSpy)).toBe(4);
    expect(countDragListeners(addSpy)).toBe(8);
    expect(onReorder).not.toHaveBeenCalled();

    // Quick click on chip 2 finishes drag 2 cleanly with 0 leaked window listeners and still selects 'c'
    fireEvent(window, makePointerEvent('pointerup', { pointerId: 2, clientX: 250 }));
    expect(countDragListeners(removeSpy)).toBe(8);
    fireEvent.click(chips[2].querySelector('[role="tab"]'));
    expect(onSelect).toHaveBeenCalledWith('c');
  });
});

describe('Defect 7: projectActions.ts confirmDbcDeltaUpdate prunes stale selection and removed source tabs', () => {
  test('prunes removed activeObjectId, activeFieldId, activeSourceId, objectSelection, and source tabs against outcome.projection', async () => {
    const nextProjection = mockProjection({
      projectPath: '/ws/demo/workbench-project.json',
      objects: [
        {
          objectId: 'obj-kept',
          parentId: null,
          sourceId: 'src-kept',
          path: '/Config/Com/KeptMsg',
          shortName: 'KeptMsg',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
          writable: true,
          reason: null,
        },
      ],
      fields: [
        {
          fieldId: 'fld-kept',
          objectId: 'obj-kept',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduLength',
          kind: 'integer',
          writable: true,
          current: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
          reference: null,
          defaultValue: null,
        },
      ],
      sources: [
        { sourceId: 'src-kept', path: '/ws/demo/kept.arxml', readonly: false, sha256: 'k' },
      ],
    });

    const { session, stateRef } = createSessionHarness(
      {
        activeObjectId: 'obj-removed',
        activeFieldId: 'fld-removed',
        activeSourceId: 'src-removed',
        objectSelection: ['obj-kept', 'obj-removed'],
        tabs: [
          { kind: 'architecture' },
          { kind: 'source', sourceId: 'src-removed' },
          { kind: 'source', sourceId: 'src-kept' },
        ],
        activeDocument: { kind: 'source', sourceId: 'src-removed' },
        dbcDeltaOpen: true,
        dbcDeltaTargetChannel: '/Extract/Can0',
        dbcDeltaPath: '/tmp/v2.dbc',
        dbcDeltaEcuNode: 'Ecu',
        dbcDeltaEncoding: 'auto',
        dbcDeltaPreviewInputs: {
          targetChannel: '/Extract/Can0',
          dbcPath: '/tmp/v2.dbc',
          ecuNode: 'Ecu',
          encoding: 'auto',
        },
        dbcDeltaPreview: {
          revision: 'rev-delta',
          targetChannel: 'Can0',
          clusterPath: '/Extract/Can0',
          dbcPath: '/tmp/v2.dbc',
          ecuNode: 'Ecu',
          canApply: true,
          hasChanges: true,
          files: [],
        },
      },
      async (command) => {
        if (command === 'apply_dbc_delta_update') {
          return {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: false }),
            projection: nextProjection,
            stats: { addedMessages: 0, modifiedMessages: 0, removedMessages: 1 },
            changedFiles: 1,
          };
        }
        if (command === 'project_projection') return nextProjection;
        return null;
      },
    );

    const markStage = vi.fn();
    const run = createOperationRunner(session, async () => {}, markStage);
    const actions = createProjectActions(session, {
      invalidateOperation: vi.fn(),
      acceptView: vi.fn(),
      refreshProjection: vi.fn(async () => {}),
      run,
      invalidateAfterEdit: vi.fn(),
      acceptIntegration: vi.fn(),
      prepareChanges: vi.fn(async () => {}),
      previewIntegrationSave: vi.fn(),
      saveProject: vi.fn(),
      directSaveIntegration: vi.fn(),
      directSaveProject: vi.fn(),
    });

    await actions.confirmDbcDeltaUpdate();

    expect(stateRef.current.activeObjectId).toBeNull();
    expect(stateRef.current.activeFieldId).toBeNull();
    expect(stateRef.current.activeSourceId).toBeNull();
    expect(stateRef.current.objectSelection).toEqual(['obj-kept']);
    expect(stateRef.current.tabs).toEqual([
      { kind: 'architecture' },
      { kind: 'source', sourceId: 'src-kept' },
    ]);
    expect(stateRef.current.activeDocument).toEqual({ kind: 'architecture' });
  });

  test('preserves surviving activeObjectId, activeFieldId, activeSourceId, and reloads surviving active source tab', async () => {
    const nextProjection = mockProjection({
      projectPath: '/ws/demo/workbench-project.json',
      objects: [
        {
          objectId: 'obj-kept',
          parentId: null,
          sourceId: 'src-kept',
          path: '/Config/Com/KeptMsg',
          shortName: 'KeptMsg',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
          writable: true,
          reason: null,
        },
      ],
      fields: [
        {
          fieldId: 'fld-kept',
          objectId: 'obj-kept',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduLength',
          kind: 'integer',
          writable: true,
          current: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
          reference: null,
          defaultValue: null,
        },
      ],
      sources: [
        { sourceId: 'src-kept', path: '/ws/demo/kept.arxml', readonly: false, sha256: 'k' },
      ],
    });

    const { session, stateRef } = createSessionHarness(
      {
        activeObjectId: 'obj-kept',
        activeFieldId: 'fld-kept',
        activeSourceId: 'src-kept',
        objectSelection: ['obj-kept', 'obj-removed'],
        tabs: [{ kind: 'architecture' }, { kind: 'source', sourceId: 'src-kept' }],
        activeDocument: { kind: 'source', sourceId: 'src-kept' },
        dbcDeltaOpen: true,
        dbcDeltaTargetChannel: '/Extract/Can0',
        dbcDeltaPath: '/tmp/v2.dbc',
        dbcDeltaEcuNode: 'Ecu',
        dbcDeltaEncoding: 'auto',
        dbcDeltaPreviewInputs: {
          targetChannel: '/Extract/Can0',
          dbcPath: '/tmp/v2.dbc',
          ecuNode: 'Ecu',
          encoding: 'auto',
        },
        dbcDeltaPreview: {
          revision: 'rev-delta',
          targetChannel: 'Can0',
          clusterPath: '/Extract/Can0',
          dbcPath: '/tmp/v2.dbc',
          ecuNode: 'Ecu',
          canApply: true,
          hasChanges: true,
          files: [],
        },
      },
      async (command) => {
        if (command === 'apply_dbc_delta_update') {
          return {
            workspace: mockWorkspace({ dirty: true, integrationCandidate: false }),
            projection: nextProjection,
            stats: { addedMessages: 0, modifiedMessages: 1, removedMessages: 0 },
            changedFiles: 1,
          };
        }
        if (command === 'read_project_source') return '<AUTOSAR updated="true"/>';
        return null;
      },
    );

    const markStage = vi.fn();
    const run = createOperationRunner(session, async () => {}, markStage);
    const actions = createProjectActions(session, {
      invalidateOperation: vi.fn(),
      acceptView: vi.fn(),
      refreshProjection: vi.fn(async () => {}),
      run,
      invalidateAfterEdit: vi.fn(),
      acceptIntegration: vi.fn(),
      prepareChanges: vi.fn(async () => {}),
      previewIntegrationSave: vi.fn(),
      saveProject: vi.fn(),
      directSaveIntegration: vi.fn(),
      directSaveProject: vi.fn(),
    });

    await actions.confirmDbcDeltaUpdate();

    expect(stateRef.current.activeObjectId).toBe('obj-kept');
    expect(stateRef.current.activeFieldId).toBe('fld-kept');
    expect(stateRef.current.activeSourceId).toBe('src-kept');
    expect(stateRef.current.objectSelection).toEqual(['obj-kept']);
    expect(stateRef.current.activeDocument).toEqual({ kind: 'source', sourceId: 'src-kept' });
    expect(stateRef.current.sourceText).toBe('<AUTOSAR updated="true"/>');
  });
});

describe('Defect 8: projectActions.ts applyProject and startProject reset systemIoFocus, LDF import state, DBC encodings, and invalidate in-flight LDF ops', () => {
  test('resets all cross-project fields on applyProject and startProject and drops stale in-flight LDF preview/picker results', async () => {
    const pendingPreview = deferred();
    const pendingPicker = deferred();
    native.open.mockImplementation(() => pendingPicker.promise);

    const dirtyCrossProjectFields = {
      systemIoFocus: { moduleId: 'NvM', requestId: 7 },
      ldfImportOpen: true,
      ldfImportRequest: {
        ...emptyLdfImportRequest(),
        ldfPath: '/old/body.ldf',
        channelName: 'OldLin',
      },
      ldfImportPreview: {
        revision: 'ldf-rev-1',
        canApply: true,
        hasChanges: true,
        requiresPartialImportConfirmation: false,
        files: [{ path: 'lin.arxml', changed: true, before: null, after: '<A/>' }],
      },
      ldfImportPreviewKey: 'stale-key',
      ldfImportDiffPath: 'lin.arxml',
      ldfImportReloadNeeded: true,
      dbcEncoding: 'gbk',
      dbcDeltaEncoding: 'shift-jis',
      dbcAddEncoding: 'windows-1252',
    };

    const { session, stateRef, patchState } = createSessionHarness(
      dirtyCrossProjectFields,
      async (command) => {
        if (command === 'preview_ldf_import') return pendingPreview.promise;
        if (command === 'close_project') return null;
        return null;
      },
    );

    const markStage = vi.fn();
    const run = createOperationRunner(session, async () => {}, markStage);
    const projectActions = createProjectActions(session, {
      invalidateOperation: vi.fn(),
      acceptView: (view) => patchState({ workspace: view }),
      refreshProjection: vi.fn(async () => {}),
      run,
      invalidateAfterEdit: vi.fn(),
      acceptIntegration: vi.fn(),
      prepareChanges: vi.fn(async () => {}),
      previewIntegrationSave: vi.fn(),
      saveProject: vi.fn(),
      directSaveIntegration: vi.fn(),
      directSaveProject: vi.fn(),
    });
    const linActions = createLinActions(session, {
      invalidateAfterEdit: vi.fn(),
      acceptIntegration: vi.fn(),
      refreshProjection: vi.fn(async () => {}),
      focusCommunication: vi.fn(),
    });

    // Launch in-flight LDF picker & preview before switching project
    const pickerPromise = linActions.chooseLdfFile();
    const previewPromise = linActions.previewLdfImport();
    const prevPreviewSeq = session.ldfPreviewSeq.current;
    const prevPickerSeq = session.ldfPickerSeq.current;

    // 1. applyProject resets all fields and bumps LDF seq counters
    projectActions.applyProject(mockWorkspace({ name: 'NextProject' }));
    expect(stateRef.current.systemIoFocus).toBeNull();
    expect(stateRef.current.ldfImportOpen).toBe(false);
    expect(stateRef.current.ldfImportRequest).toEqual(emptyLdfImportRequest());
    expect(stateRef.current.ldfImportPreview).toBeNull();
    expect(stateRef.current.ldfImportPreviewKey).toBe('');
    expect(stateRef.current.ldfImportDiffPath).toBe('');
    expect(stateRef.current.ldfImportReloadNeeded).toBe(false);
    expect(stateRef.current.dbcEncoding).toBe('auto');
    expect(stateRef.current.dbcDeltaEncoding).toBe('auto');
    expect(stateRef.current.dbcAddEncoding).toBe('auto');
    expect(session.ldfPreviewSeq.current).toBeGreaterThan(prevPreviewSeq);
    expect(session.ldfPickerSeq.current).toBeGreaterThan(prevPickerSeq);

    // Late resolution of old preview/picker MUST NOT re-populate the new project's state
    pendingPreview.resolve({
      revision: 'late',
      canApply: true,
      hasChanges: true,
      files: [{ path: 'late.arxml', changed: true }],
    });
    pendingPicker.resolve('/late/stale.ldf');
    await Promise.all([previewPromise, pickerPromise]);
    expect(stateRef.current.ldfImportPreview).toBeNull();
    expect(stateRef.current.ldfImportRequest.ldfPath).toBe('');

    // 2. startProject also resets all fields cleanly and bumps LDF seq counters
    patchState(dirtyCrossProjectFields);
    const seqBeforeStartPreview = session.ldfPreviewSeq.current;
    const seqBeforeStartPicker = session.ldfPickerSeq.current;
    await projectActions.startProject('empty');
    expect(stateRef.current.systemIoFocus).toBeNull();
    expect(stateRef.current.ldfImportOpen).toBe(false);
    expect(stateRef.current.ldfImportRequest).toEqual(emptyLdfImportRequest());
    expect(stateRef.current.ldfImportPreview).toBeNull();
    expect(stateRef.current.ldfImportPreviewKey).toBe('');
    expect(stateRef.current.ldfImportDiffPath).toBe('');
    expect(stateRef.current.ldfImportReloadNeeded).toBe(false);
    expect(stateRef.current.dbcEncoding).toBe('auto');
    expect(stateRef.current.dbcDeltaEncoding).toBe('auto');
    expect(stateRef.current.dbcAddEncoding).toBe('auto');
    expect(session.ldfPreviewSeq.current).toBeGreaterThan(seqBeforeStartPreview);
    expect(session.ldfPickerSeq.current).toBeGreaterThan(seqBeforeStartPicker);
  });
});

describe('Defect 9: SettingsPage.tsx locateToolField respects reduced motion and guards missing scrollIntoView', () => {
  function renderToolsSettings() {
    const controller = withCommands(
      mockController({
        native: true,
        settingsOpen: true,
        settingsCategory: 'tools',
        capabilities: mockCapabilities({ hasWorkspace: true }),
        doctorReport: {
          overallStatus: 'blocked',
          durationMs: 12,
          usingDraftOverrides: false,
          tools: [
            {
              id: 'compiler',
              settingsField: 'compiler',
              status: 'missing',
              source: 'not_found',
              resolvedPath: null,
              version: null,
              rawVersionLine: null,
              envVar: null,
              remedy: 'Install a C compiler.',
              detail: null,
            },
          ],
        },
        runToolchainDoctor: vi.fn(),
        runToolchainSmoke: vi.fn(),
        setSettingsCategory: vi.fn(),
        setSettingsOpen: vi.fn(),
      }),
    );
    return render(
      createElement(TooltipProvider, null, createElement(SettingsPage, { controller })),
    );
  }

  test('uses auto behavior when data-reduced-motion=true or prefers-reduced-motion matches, smooth otherwise, and survives missing scrollIntoView', () => {
    const view = renderToolsSettings();
    const input = document.getElementById('settings-tool-compiler');
    expect(input).toBeInstanceOf(HTMLInputElement);
    const locateBtn = view.getByTestId('doctor-locate-compiler');

    // 1. data-reduced-motion="true" -> auto
    const scrollSpy = vi.fn();
    input.scrollIntoView = scrollSpy;
    document.documentElement.dataset.reducedMotion = 'true';
    fireEvent.click(locateBtn);
    expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: 'auto', block: 'center' });
    expect(document.activeElement).toBe(input);

    // 2. prefers-reduced-motion: reduce media query -> auto
    delete document.documentElement.dataset.reducedMotion;
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    scrollSpy.mockClear();
    fireEvent.click(locateBtn);
    expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: 'auto', block: 'center' });

    // 3. Motion enabled -> smooth
    matchMediaSpy.mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    scrollSpy.mockClear();
    fireEvent.click(locateBtn);
    expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'center' });

    // 4. Missing scrollIntoView does not throw and still focuses input
    input.scrollIntoView = undefined;
    locateBtn.focus();
    expect(() => fireEvent.click(locateBtn)).not.toThrow();
    expect(document.activeElement).toBe(input);
  });
});

describe('Defect 10: settingsActions.ts changeTarget reads live stateRef.current.stages', () => {
  test('preserves updated save/validate stages instead of spreading stale initial render-time stages', async () => {
    const { session, stateRef, patchState } = createSessionHarness(
      { stages: { ...stageDefaults } },
      async (command) => {
        if (command === 'select_build_target') return null;
        return null;
      },
    );
    const actions = createSettingsActions(session, { invalidateOperation: vi.fn() });

    // Update live stages AFTER createSettingsActions captured initial `stages`
    patchState({
      stages: {
        save: { state: 'done', detail: message('workflow.stage.projectSaved') },
        validate: { state: 'done', detail: message('workflow.stage.validationDone') },
        generate: { state: 'done', detail: '/ws/demo/generated' },
        build: { state: 'done', detail: '/ws/demo/build/ecu' },
        virtual: { state: 'done', detail: message('workflow.stage.ecuVerified') },
      },
    });

    await actions.changeTarget('linux-x64-controlled-v1');

    expect(stateRef.current.stages.save.state).toBe('done');
    expect(stateRef.current.stages.validate.state).toBe('done');
    expect(stateRef.current.stages.generate).toEqual(stageDefaults.generate);
    expect(stateRef.current.stages.build).toEqual(stageDefaults.build);
    expect(stateRef.current.stages.virtual).toEqual(stageDefaults.virtual);
  });
});

describe('Defect 11: LinChannelPane.tsx delayDrafts handles onBlur and cleans up on schedule switch, slot delete, and slot reorder', () => {
  function makeEditableLinChannel() {
    const chPath = '/Config/LinIf/LinBody';
    const schedA = {
      path: `${chPath}/SchedA`,
      shortName: 'SchedA',
      handle: 1,
      isNullSchedule: false,
      runMode: 'RUN_CONTINUOUS',
      resumePosition: 'START_FROM_BEGINNING',
      editable: true,
      readonlyReason: null,
      configuredDurationMs: 30,
      quantizedDurationMs: 30,
      entries: [
        {
          path: `${chPath}/SchedA/Entry_0`,
          shortName: 'Entry_0',
          displayOrder: 0,
          entryIndex: 0,
          frameRef: `${chPath}/CmdFrame`,
          frameName: 'CmdFrame',
          frameId: 0x10,
          delayMs: 10,
          delaySecondsRaw: '0.01',
          effectiveDelayMs: 10,
          isQuantized: false,
          editable: true,
        },
        {
          path: `${chPath}/SchedA/Entry_1`,
          shortName: 'Entry_1',
          displayOrder: 1,
          entryIndex: 1,
          frameRef: `${chPath}/StatusFrame`,
          frameName: 'StatusFrame',
          frameId: 0x11,
          delayMs: 20,
          delaySecondsRaw: '0.02',
          effectiveDelayMs: 20,
          isQuantized: false,
          editable: true,
        },
      ],
    };
    const schedB = {
      path: `${chPath}/SchedB`,
      shortName: 'SchedB',
      handle: 2,
      isNullSchedule: false,
      runMode: 'RUN_CONTINUOUS',
      resumePosition: 'START_FROM_BEGINNING',
      editable: true,
      readonlyReason: null,
      configuredDurationMs: 15,
      quantizedDurationMs: 15,
      entries: [
        {
          path: `${chPath}/SchedB/Entry_0`,
          shortName: 'Entry_0',
          displayOrder: 0,
          entryIndex: 0,
          frameRef: `${chPath}/CmdFrame`,
          frameName: 'CmdFrame',
          frameId: 0x10,
          delayMs: 15,
          delaySecondsRaw: '0.015',
          effectiveDelayMs: 15,
          isQuantized: false,
          editable: true,
        },
      ],
    };
    return makeLinChannelFixture('LinBody', '/Config/LinIf', [schedA, schedB]);
  }

  test('commits valid draft on blur, reverts invalid draft on blur, and never leaves orphaned keys blocking focus navigation', async () => {
    const channel = makeEditableLinChannel();
    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      applyLinScheduleEdit: vi.fn().mockResolvedValue(null),
    });

    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(LinChannelPane, {
          controller,
          channel,
          initialSubTab: 'schedules',
          initialSchedulePath: channel.schedules[0].path,
          focusRequestId: 1,
        }),
      ),
    );

    // 1. Active un-blurred draft still blocks cross-tab focus navigation while in progress
    const delay0 = view.getByTestId('lin-slot-delay-input-0');
    fireEvent.change(delay0, { target: { value: '25' } });
    view.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(LinChannelPane, {
          controller,
          channel,
          initialSubTab: 'frames',
          initialFramePath: channel.frames[0].path,
          focusRequestId: 2,
        }),
      ),
    );
    expect(view.getByTestId('lin-schedule-guard-notice')).toBeTruthy();

    // 2. Blurring commits valid draft via applyLinScheduleEdit and clears local draft
    await act(async () => {
      fireEvent.blur(delay0);
    });
    expect(controller.applyLinScheduleEdit).toHaveBeenCalledWith({
      channelPath: channel.linIfChannelPath,
      scheduleTablePath: channel.schedules[0].path,
      action: {
        kind: 'setSlotDelay',
        entry_path: channel.schedules[0].entries[0].path,
        delay_ms: 25,
      },
    });

    // 3. Invalid edit + Enter (shows error) + blur reverts cleanly and clears error/draft
    controller.applyLinScheduleEdit.mockClear();
    fireEvent.change(delay0, { target: { value: '300' } });
    fireEvent.keyDown(delay0, { key: 'Enter' });
    expect(view.getByTestId('lin-slot-delay-error-0')).toBeTruthy();
    fireEvent.blur(delay0);
    expect(delay0.value).toBe('10');
    expect(view.queryByTestId('lin-slot-delay-error-0')).toBeNull();
    expect(controller.applyLinScheduleEdit).not.toHaveBeenCalled();

    // Focus navigation to frames succeeds (not poisoned by cleared draft)
    view.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(LinChannelPane, {
          controller,
          channel,
          initialSubTab: 'frames',
          initialFramePath: channel.frames[0].path,
          focusRequestId: 3,
        }),
      ),
    );
    expect(view.queryByTestId('lin-schedule-guard-notice')).toBeNull();
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
  });

  test.each(['switch-schedule', 'delete-slot', 'reorder-slot'])(
    'clears orphaned delayDrafts on %s so subsequent focus navigation is not blocked',
    async (actionKind) => {
      const channel = makeEditableLinChannel();
      const controller = mockController({
        workspace: mockWorkspace(),
        projection: mockProjection(),
        applyLinScheduleEdit: vi.fn().mockResolvedValue(null),
      });

      const view = render(
        createElement(
          TooltipProvider,
          null,
          createElement(LinChannelPane, {
            controller,
            channel,
            initialSubTab: 'schedules',
            initialSchedulePath: channel.schedules[0].path,
            focusRequestId: 1,
          }),
        ),
      );

      // Dirty slot 1 delay WITHOUT pressing Enter/Escape or blurring
      const delay1 = view.getByTestId('lin-slot-delay-input-1');
      fireEvent.change(delay1, { target: { value: '99' } });

      if (actionKind === 'switch-schedule') {
        const selectTrigger = view.getByRole('combobox', { name: /schedule table/i });
        fireEvent.click(selectTrigger);
        const optionB = await view.findByRole('option', { name: /SchedB/ });
        fireEvent.click(optionB);
      } else if (actionKind === 'delete-slot') {
        await act(async () => {
          fireEvent.click(view.getByTestId('lin-slot-delete-1'));
        });
      } else {
        await act(async () => {
          fireEvent.click(view.getByTestId('lin-slot-up-1'));
        });
      }

      // Subsequent focus navigation to frames MUST succeed without guard block
      view.rerender(
        createElement(
          TooltipProvider,
          null,
          createElement(LinChannelPane, {
            controller,
            channel,
            initialSubTab: 'frames',
            initialFramePath: channel.frames[0].path,
            focusRequestId: 2,
          }),
        ),
      );
      expect(view.queryByTestId('lin-schedule-guard-notice')).toBeNull();
      expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
    },
  );

  function renderInteractiveLinPane() {
    let channel = makeEditableLinChannel();
    const recordedActions = [];
    const pendingIpcs = [];
    let busy = null;
    let running = false;
    let focusRequestId = 1;
    let subTab = 'schedules';
    let framePath = null;
    let schedulePath = channel.schedules[0].path;
    let view;

    const makeCurrentController = () => ({ ...controller, busy });

    const rerenderPane = () => {
      view.rerender(
        createElement(
          TooltipProvider,
          null,
          createElement(LinChannelPane, {
            controller: makeCurrentController(),
            channel,
            initialSubTab: subTab,
            initialFramePath: framePath,
            initialSchedulePath: schedulePath,
            focusRequestId,
          }),
        ),
      );
    };

    const applyActionToChannel = (req) => {
      const nextSchedules = channel.schedules.map((sch) => {
        if (sch.path !== req.scheduleTablePath) return sch;
        let entries = sch.entries.map((entry) => ({ ...entry }));
        if (req.action.kind === 'setSlotDelay') {
          entries = entries.map((entry) =>
            entry.path === req.action.entry_path
              ? {
                  ...entry,
                  delayMs: req.action.delay_ms,
                  delaySecondsRaw: String(req.action.delay_ms / 1000),
                  effectiveDelayMs: req.action.delay_ms,
                }
              : entry,
          );
        } else if (req.action.kind === 'deleteSlot') {
          entries = entries
            .filter((entry) => entry.path !== req.action.entry_path)
            .map((entry, idx) => ({ ...entry, displayOrder: idx, entryIndex: idx }));
        } else if (req.action.kind === 'moveSlot') {
          const fromIdx = entries.findIndex((entry) => entry.path === req.action.entry_path);
          if (fromIdx >= 0) {
            const [moved] = entries.splice(fromIdx, 1);
            entries.splice(req.action.target_position, 0, moved);
            entries = entries.map((entry, idx) => ({
              ...entry,
              displayOrder: idx,
              entryIndex: idx,
            }));
          }
        }
        return { ...sch, entries };
      });
      channel = { ...channel, schedules: nextSchedules };
    };

    const controller = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      busy: null,
      applyLinScheduleEdit: vi.fn(async (req) => {
        if (running) return null;
        running = true;
        busy = message('activity.applyLinScheduleEdit');
        recordedActions.push(req.action);
        rerenderPane();
        const gate = deferred();
        pendingIpcs.push({ req, gate });
        try {
          await gate.promise;
          applyActionToChannel(req);
          const focusEntryPath =
            req.action.kind === 'setSlotDelay' || req.action.kind === 'moveSlot'
              ? req.action.entry_path
              : (channel.schedules[0].entries[0]?.path ?? null);
          return {
            channelPath: req.channelPath,
            scheduleTablePath: req.scheduleTablePath,
            focusEntryPath,
          };
        } finally {
          running = false;
          busy = null;
          rerenderPane();
        }
      }),
    });

    view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(LinChannelPane, {
          controller: makeCurrentController(),
          channel,
          initialSubTab: subTab,
          initialFramePath: framePath,
          initialSchedulePath: schedulePath,
          focusRequestId,
        }),
      ),
    );

    const resolveNextIpc = async () => {
      const next = pendingIpcs.shift();
      expect(next).toBeTruthy();
      await act(async () => {
        next.gate.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    const navigateToFrames = () => {
      subTab = 'frames';
      framePath = channel.frames[0].path;
      schedulePath = null;
      focusRequestId += 1;
      rerenderPane();
    };

    return {
      view,
      controller,
      recordedActions,
      pendingIpcs,
      getChannel: () => channel,
      resolveNextIpc,
      navigateToFrames,
    };
  }

  test('same-slot Delete supersedes pending delay edit across focus -> change -> pointerDown/mouseDown -> blur -> click without wasted setSlotDelay', async () => {
    const harness = renderInteractiveLinPane();
    const { view, recordedActions, getChannel, resolveNextIpc, navigateToFrames } = harness;
    const delay1 = view.getByTestId('lin-slot-delay-input-1');
    const delete1 = view.getByTestId('lin-slot-delete-1');

    fireEvent.focus(delay1);
    fireEvent.change(delay1, { target: { value: '25' } });
    fireEvent.pointerDown(delete1);
    fireEvent.mouseDown(delete1);
    fireEvent.blur(delay1, { relatedTarget: delete1 });

    // Button must NOT be removed/disabled by a blur-triggered busy state before click runs
    expect(view.getByTestId('lin-slot-delete-1')).toBeTruthy();
    expect(recordedActions).toEqual([]);

    fireEvent.click(view.getByTestId('lin-slot-delete-1'));
    expect(recordedActions).toEqual([
      {
        kind: 'deleteSlot',
        entry_path: '/Config/LinIf/LinBody/SchedA/Entry_1',
      },
    ]);

    await resolveNextIpc();
    expect(getChannel().schedules[0].entries.map((e) => e.shortName)).toEqual(['Entry_0']);

    navigateToFrames();
    expect(view.queryByTestId('lin-schedule-guard-notice')).toBeNull();
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
  });

  test('Move Up after delay edit serializes setSlotDelay then moveSlot across deferred preview IPC without swallowing click', async () => {
    const harness = renderInteractiveLinPane();
    const { view, recordedActions, getChannel, resolveNextIpc, navigateToFrames } = harness;
    const delay1 = view.getByTestId('lin-slot-delay-input-1');
    const up1 = view.getByTestId('lin-slot-up-1');

    fireEvent.focus(delay1);
    fireEvent.change(delay1, { target: { value: '25' } });
    fireEvent.pointerDown(up1);
    fireEvent.mouseDown(up1);
    fireEvent.blur(delay1, { relatedTarget: up1 });

    // Move button stays mounted & clickable while blur defers IPC until click
    expect(view.getByTestId('lin-slot-up-1')).toBeTruthy();
    fireEvent.click(view.getByTestId('lin-slot-up-1'));

    expect(recordedActions).toEqual([
      {
        kind: 'setSlotDelay',
        entry_path: '/Config/LinIf/LinBody/SchedA/Entry_1',
        delay_ms: 25,
      },
    ]);

    await resolveNextIpc();
    expect(recordedActions).toEqual([
      {
        kind: 'setSlotDelay',
        entry_path: '/Config/LinIf/LinBody/SchedA/Entry_1',
        delay_ms: 25,
      },
      {
        kind: 'moveSlot',
        entry_path: '/Config/LinIf/LinBody/SchedA/Entry_1',
        target_position: 0,
      },
    ]);

    await resolveNextIpc();
    expect(
      getChannel().schedules[0].entries.map((e) => ({ name: e.shortName, delayMs: e.delayMs })),
    ).toEqual([
      { name: 'Entry_1', delayMs: 25 },
      { name: 'Entry_0', delayMs: 10 },
    ]);

    navigateToFrames();
    expect(view.queryByTestId('lin-schedule-guard-notice')).toBeNull();
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
  });

  test('Delete on another slot serializes setSlotDelay then deleteSlot across deferred preview IPC', async () => {
    const harness = renderInteractiveLinPane();
    const { view, recordedActions, getChannel, resolveNextIpc, navigateToFrames } = harness;
    const delay0 = view.getByTestId('lin-slot-delay-input-0');
    const delete1 = view.getByTestId('lin-slot-delete-1');

    fireEvent.focus(delay0);
    fireEvent.change(delay0, { target: { value: '25' } });
    fireEvent.pointerDown(delete1);
    fireEvent.mouseDown(delete1);
    fireEvent.blur(delay0, { relatedTarget: delete1 });
    expect(view.getByTestId('lin-slot-delete-1')).toBeTruthy();
    fireEvent.click(view.getByTestId('lin-slot-delete-1'));

    await resolveNextIpc();
    await resolveNextIpc();
    expect(recordedActions.map((a) => a.kind)).toEqual(['setSlotDelay', 'deleteSlot']);
    expect(
      getChannel().schedules[0].entries.map((e) => ({ name: e.shortName, delayMs: e.delayMs })),
    ).toEqual([{ name: 'Entry_0', delayMs: 25 }]);

    navigateToFrames();
    expect(view.queryByTestId('lin-schedule-guard-notice')).toBeNull();
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
  });

  test.each(['escape', 'invalid', 'equivalent'])(
    '%s before Move Up executes only moveSlot with zero setSlotDelay IPC and keeps navigation unblocked',
    async (scenario) => {
      const harness = renderInteractiveLinPane();
      const { view, recordedActions, resolveNextIpc, navigateToFrames } = harness;
      const delay1 = view.getByTestId('lin-slot-delay-input-1');
      const up1 = view.getByTestId('lin-slot-up-1');

      fireEvent.focus(delay1);
      if (scenario === 'escape') {
        fireEvent.change(delay1, { target: { value: '25' } });
        fireEvent.keyDown(delay1, { key: 'Escape' });
        expect(delay1.value).toBe('20');
      } else if (scenario === 'invalid') {
        fireEvent.change(delay1, { target: { value: '300' } });
      } else {
        fireEvent.change(delay1, { target: { value: '20' } });
      }

      fireEvent.pointerDown(up1);
      fireEvent.mouseDown(up1);
      fireEvent.blur(delay1, { relatedTarget: up1 });
      fireEvent.click(view.getByTestId('lin-slot-up-1'));

      expect(recordedActions).toEqual([
        {
          kind: 'moveSlot',
          entry_path: '/Config/LinIf/LinBody/SchedA/Entry_1',
          target_position: 0,
        },
      ]);
      await resolveNextIpc();

      navigateToFrames();
      expect(view.queryByTestId('lin-schedule-guard-notice')).toBeNull();
      expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
    },
  );

  test('cancelling a Move Up pointer press by dragging off still flushes deferred delay commit and unblocks navigation', async () => {
    vi.useFakeTimers();
    const harness = renderInteractiveLinPane();
    const { view, recordedActions, getChannel, resolveNextIpc, navigateToFrames } = harness;
    const delay1 = view.getByTestId('lin-slot-delay-input-1');
    const up1 = view.getByTestId('lin-slot-up-1');

    fireEvent.focus(delay1);
    fireEvent.change(delay1, { target: { value: '25' } });
    fireEvent.pointerDown(up1);
    fireEvent.blur(delay1, { relatedTarget: up1 });

    // User releases pointer elsewhere without firing click on Move Up
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true }));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    expect(recordedActions).toEqual([
      {
        kind: 'setSlotDelay',
        entry_path: '/Config/LinIf/LinBody/SchedA/Entry_1',
        delay_ms: 25,
      },
    ]);
    await resolveNextIpc();
    expect(getChannel().schedules[0].entries[1].delayMs).toBe(25);

    navigateToFrames();
    expect(view.queryByTestId('lin-schedule-guard-notice')).toBeNull();
    expect(view.getByTestId('lin-frames-tab')).toBeTruthy();
  });
});

describe('Defect 12: SchedulingTasksPanel.tsx period inputs support clearing single-digit values, typing new values, and reverting on blur/Escape', () => {
  function makePeriodField() {
    return {
      fieldId: 'fld-task-period',
      objectId: 'obj-alarm',
      definitionId: '/AUTOSAR/EcucDefs/Os/OsAlarm/OsAlarmCycleTime',
      elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
      kind: 'integer',
      writable: true,
      reason: null,
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '5' } },
      reference: null,
      defaultValue: null,
    };
  }

  function makeSchedModel(periodField) {
    return {
      osObjectId: 'obj-os',
      tickMs: 1,
      windowMs: 100,
      tasks: [
        {
          id: 'task-app',
          objectId: 'obj-task-app',
          name: 'Task_App',
          priority: 10,
          periodMs: 5,
          periodUnit: 'ms',
          periodField,
          isApplicationPeriodic: true,
          scheduleType: 'FULL',
          runnables: ['App_Main'],
          staged: false,
        },
      ],
    };
  }

  function makeAssemblyModel(available) {
    if (!available) {
      return {
        available: false,
        selectedComposition: null,
        readOnlyReason: null,
        tasks: [],
        allEvents: [],
        unboundEvents: [],
        directlyInvokedEvents: [],
        unknownEvents: [],
        timingSources: [],
        ownerTask: null,
        objectIdByPath: new Map(),
      };
    }
    return {
      available: true,
      selectedComposition: '/App/Top',
      readOnlyReason: null,
      tasks: [
        {
          shortName: 'Task_App',
          objectId: 'obj-task-app',
          task: {
            path: '/Config/Os/Task_App',
            priority: 10,
            extended: false,
            reservedPositions: [],
            osEvents: [],
          },
          boundEvents: [],
        },
      ],
      allEvents: [],
      unboundEvents: [],
      directlyInvokedEvents: [],
      unknownEvents: [],
      timingSources: [],
      ownerTask: null,
      objectIdByPath: new Map(),
    };
  }

  test.each([
    ['fallback table view', false],
    ['assembly detail bar view', true],
  ])(
    '%s allows clearing single-digit period, typing a new period, and reverts invalid on blur/Escape',
    (_label, assemblyAvailable) => {
      const periodField = makePeriodField();
      const sched = makeSchedModel(periodField);
      const assembly = makeAssemblyModel(assemblyAvailable);
      const stageChange = vi.fn();
      const discardChanges = vi.fn();
      const controller = withCommands(
        mockController({
          workspace: mockWorkspace(),
          projection: mockProjection({ fields: [periodField] }),
          changes: [],
          busy: null,
          actionReason: () => '',
          stageChange,
          discardChanges,
          setActiveFieldId: vi.fn(),
        }),
      );

      const view = render(
        createElement(
          TooltipProvider,
          null,
          createElement(SchedulingTasksPanel, {
            controller,
            sched,
            assembly,
            timelineMode: false,
            onChangeTimelineMode: vi.fn(),
            mobileRailOpen: false,
            onCloseMobileRail: vi.fn(),
            selectedBucket: '/Config/Os/Task_App',
            onSelectBucket: vi.fn(),
            instanceFilter: null,
            highlightedEventPath: null,
            highlightedEventInstance: null,
            onSelectEvent: vi.fn(),
            onClearInstanceFilter: vi.fn(),
            onInspectPort: vi.fn(),
          }),
        ),
      );

      const input = view.getByLabelText(/Task_App/i);
      expect(input.value).toBe('5');

      // Clear single-digit value -> input stays empty, no invalid change staged
      fireEvent.change(input, { target: { value: '' } });
      expect(input.value).toBe('');
      expect(stageChange).not.toHaveBeenCalled();

      // Blur while empty -> cleanly reverts back to committed '5'
      fireEvent.blur(input);
      expect(input.value).toBe('5');

      // Type '0' (<= 0) -> kept during typing, no change staged, Escape reverts back to '5'
      fireEvent.change(input, { target: { value: '0' } });
      expect(input.value).toBe('0');
      expect(stageChange).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(input.value).toBe('5');

      // Clear and type new positive period '25' -> stages change cleanly
      fireEvent.change(input, { target: { value: '' } });
      expect(input.value).toBe('');
      fireEvent.change(input, { target: { value: '25' } });
      expect(input.value).toBe('25');
      expect(stageChange).toHaveBeenCalledWith(
        expect.objectContaining({
          changeId: 'fld-task-period',
          value: { state: 'explicit', value: { kind: 'integer', lexeme: '25' } },
        }),
      );
    },
  );

  test('fallback table isolates transient drafts per row when two tasks share a fieldId and retires draft on blur/discard/undo', () => {
    const sharedField = makePeriodField();
    let changes = [];
    let periodMsA = 5;
    let periodMsB = 5;
    const stageChange = vi.fn((change) => {
      changes = [change];
      const nextMs = Number(change.value.value.lexeme);
      periodMsA = nextMs;
      periodMsB = nextMs;
    });
    const discardChanges = vi.fn(() => {
      changes = [];
      periodMsA = 5;
      periodMsB = 5;
    });

    const buildViewElement = () => {
      const sched = {
        osObjectId: 'obj-os',
        tickMs: 1,
        windowMs: 100,
        tasks: [
          {
            id: 'task-a',
            objectId: 'obj-task-a',
            name: 'Task_A',
            priority: 10,
            periodMs: periodMsA,
            periodUnit: 'ms',
            periodField: sharedField,
            isApplicationPeriodic: true,
            scheduleType: 'FULL',
            runnables: ['Run_A'],
            staged: changes.length > 0,
          },
          {
            id: 'task-b',
            objectId: 'obj-task-b',
            name: 'Task_B',
            priority: 20,
            periodMs: periodMsB,
            periodUnit: 'ms',
            periodField: sharedField,
            isApplicationPeriodic: true,
            scheduleType: 'FULL',
            runnables: ['Run_B'],
            staged: changes.length > 0,
          },
        ],
      };
      const controller = withCommands(
        mockController({
          workspace: mockWorkspace(),
          projection: mockProjection({ fields: [sharedField] }),
          changes,
          busy: null,
          actionReason: () => '',
          stageChange,
          discardChanges,
          setActiveFieldId: vi.fn(),
        }),
      );
      return createElement(
        TooltipProvider,
        null,
        createElement(SchedulingTasksPanel, {
          controller,
          sched,
          assembly: makeAssemblyModel(false),
          timelineMode: false,
          onChangeTimelineMode: vi.fn(),
          mobileRailOpen: false,
          onCloseMobileRail: vi.fn(),
          selectedBucket: null,
          onSelectBucket: vi.fn(),
          instanceFilter: null,
          highlightedEventPath: null,
          highlightedEventInstance: null,
          onSelectEvent: vi.fn(),
          onClearInstanceFilter: vi.fn(),
          onInspectPort: vi.fn(),
        }),
      );
    };

    const view = render(buildViewElement());
    const inputA = view.getByLabelText(/Task_A/i);
    const inputB = view.getByLabelText(/Task_B/i);
    expect(inputA.value).toBe('5');
    expect(inputB.value).toBe('5');

    // Typing empty in Task_A must NEVER bleed into sibling Task_B sharing the same fieldId
    fireEvent.focus(inputA);
    fireEvent.change(inputA, { target: { value: '' } });
    expect(inputA.value).toBe('');
    expect(inputB.value).toBe('5');

    // Stage '25' on Task_A (even before props update, Task_B must stay '5')
    fireEvent.change(inputA, { target: { value: '25' } });
    expect(inputA.value).toBe('25');
    expect(inputB.value).toBe('5');

    // Blur retires transient draft cleanly; when authoritative model stays 5 or discards back to 5,
    // BOTH rows display '5' with zero stale draft survival or resurrection!
    fireEvent.blur(inputA);
    view.rerender(buildViewElement());
    expect(inputA.value).toBe('25');
    expect(inputB.value).toBe('25');

    // External discard returns authoritative values to 5 -> BOTH inputs immediately return to '5'
    changes = [];
    periodMsA = 5;
    periodMsB = 5;
    view.rerender(buildViewElement());
    expect(inputA.value).toBe('5');
    expect(inputB.value).toBe('5');

    // Also test ECUC fallback where Task_A & Task_B share fieldId but alarm periodMs stays 5
    // after blur + external discard: neither input retains stale '25'
    stageChange.mockImplementationOnce((change) => {
      changes = [change];
    });
    fireEvent.focus(inputA);
    fireEvent.change(inputA, { target: { value: '25' } });
    expect(inputA.value).toBe('25');
    expect(inputB.value).toBe('5');
    fireEvent.blur(inputA);
    changes = [];
    view.rerender(buildViewElement());
    expect(inputA.value).toBe('5');
    expect(inputB.value).toBe('5');
  });

  test('assembly detail bar retires period draft on blur, external discard, task switch, and undo/redo', () => {
    const sharedField = makePeriodField();
    let changes = [];
    let periodMsA = 5;
    let periodMsB = 10;
    let selectedBucket = '/Config/Os/Task_A';
    const stageChange = vi.fn((change) => {
      changes = [change];
      const nextMs = Number(change.value.value.lexeme);
      if (selectedBucket === '/Config/Os/Task_A') periodMsA = nextMs;
      else periodMsB = nextMs;
    });

    const buildViewElement = () => {
      const sched = {
        osObjectId: 'obj-os',
        tickMs: 1,
        windowMs: 100,
        tasks: [
          {
            id: 'task-a',
            objectId: 'obj-task-a',
            name: 'Task_A',
            priority: 10,
            periodMs: periodMsA,
            periodUnit: 'ms',
            periodField: sharedField,
            isApplicationPeriodic: true,
            scheduleType: 'FULL',
            runnables: ['Run_A'],
            staged: changes.length > 0,
          },
          {
            id: 'task-b',
            objectId: 'obj-task-b',
            name: 'Task_B',
            priority: 20,
            periodMs: periodMsB,
            periodUnit: 'ms',
            periodField: sharedField,
            isApplicationPeriodic: true,
            scheduleType: 'FULL',
            runnables: ['Run_B'],
            staged: changes.length > 0,
          },
        ],
      };
      const assembly = {
        available: true,
        selectedComposition: '/App/Top',
        readOnlyReason: null,
        tasks: [
          {
            shortName: 'Task_A',
            objectId: 'obj-task-a',
            task: {
              path: '/Config/Os/Task_A',
              priority: 10,
              extended: false,
              reservedPositions: [],
              osEvents: [],
            },
            boundEvents: [],
          },
          {
            shortName: 'Task_B',
            objectId: 'obj-task-b',
            task: {
              path: '/Config/Os/Task_B',
              priority: 20,
              extended: false,
              reservedPositions: [],
              osEvents: [],
            },
            boundEvents: [],
          },
        ],
        allEvents: [],
        unboundEvents: [],
        directlyInvokedEvents: [],
        unknownEvents: [],
        timingSources: [],
        ownerTask: null,
        objectIdByPath: new Map(),
      };
      const controller = withCommands(
        mockController({
          workspace: mockWorkspace(),
          projection: mockProjection({ fields: [sharedField] }),
          changes,
          busy: null,
          actionReason: () => '',
          stageChange,
          discardChanges: vi.fn(),
          setActiveFieldId: vi.fn(),
        }),
      );
      return createElement(
        TooltipProvider,
        null,
        createElement(SchedulingTasksPanel, {
          controller,
          sched,
          assembly,
          timelineMode: false,
          onChangeTimelineMode: vi.fn(),
          mobileRailOpen: false,
          onCloseMobileRail: vi.fn(),
          selectedBucket,
          onSelectBucket: (next) => {
            selectedBucket = next;
          },
          instanceFilter: null,
          highlightedEventPath: null,
          highlightedEventInstance: null,
          onSelectEvent: vi.fn(),
          onClearInstanceFilter: vi.fn(),
          onInspectPort: vi.fn(),
        }),
      );
    };

    const view = render(buildViewElement());
    const inputA = () => view.getByLabelText(/Task_A/i);
    expect(inputA().value).toBe('5');

    // Edit Task_A 5 -> 25, blur, then externally discard/undo back to 5
    fireEvent.focus(inputA());
    fireEvent.change(inputA(), { target: { value: '25' } });
    view.rerender(buildViewElement());
    expect(inputA().value).toBe('25');
    fireEvent.blur(inputA());
    changes = [];
    periodMsA = 5;
    view.rerender(buildViewElement());
    expect(inputA().value).toBe('5');

    // Redo to 25 and Undo back to 5 while focused without blur -> always follows authoritative value
    fireEvent.focus(inputA());
    fireEvent.change(inputA(), { target: { value: '25' } });
    view.rerender(buildViewElement());
    expect(inputA().value).toBe('25');
    changes = [];
    periodMsA = 5;
    view.rerender(buildViewElement());
    expect(inputA().value).toBe('5');

    // Empty transient draft on Task_A must not bleed to Task_B on task switch or resurrect on return
    fireEvent.focus(inputA());
    fireEvent.change(inputA(), { target: { value: '' } });
    expect(inputA().value).toBe('');
    selectedBucket = '/Config/Os/Task_B';
    view.rerender(buildViewElement());
    expect(view.getByLabelText(/Task_B/i).value).toBe('10');
    selectedBucket = '/Config/Os/Task_A';
    view.rerender(buildViewElement());
    expect(inputA().value).toBe('5');
  });
});

describe('Defect 13: TaskEventDialogs.tsx EventBindingDialog strictly validates positionText with /^\\d+$/ and blocks IPC on invalid input', () => {
  test('rejects trailing garbage (12abc), decimals (1.5), scientific notation (1e2), signs (+2/-1), empty/whitespace, and >65535 with zero IPC calls', async () => {
    const ev = {
      instance: '/App/Top/Left',
      event: '/App/Swc/IB/Ev_SpeedRx',
      runnable: '/App/Swc/IB/Run_SpeedRx',
      kind: 'DATA-RECEIVED-EVENT',
      sourcePort: '/App/Swc/R_Speed',
      member: '/App/If/Speed',
      periodSeconds: null,
      state: 'unbound',
      task: null,
      osEvent: null,
      position: null,
      timingSource: null,
      mapping: null,
      bindingMode: 'mustBind',
      compatibilityReason: null,
    };
    const model = {
      available: true,
      selectedComposition: '/App/Top',
      readOnlyReason: null,
      tasks: [
        {
          shortName: 'Task_B',
          objectId: 'obj-task-b',
          task: {
            path: '/Config/Os/Task_B',
            priority: 10,
            extended: false,
            reservedPositions: [],
            osEvents: [],
          },
          boundEvents: [],
        },
      ],
      allEvents: [ev],
      unboundEvents: [ev],
      directlyInvokedEvents: [],
      unknownEvents: [],
      timingSources: [],
      ownerTask: null,
      objectIdByPath: new Map(),
    };
    const previewAssemblyChange = vi.fn().mockResolvedValue({
      revision: 'rev-1',
      path: 'Rte.arxml',
      affected: [],
      before: [],
      after: [],
      generationDiagnostics: [],
      files: [{ path: 'Rte.arxml', changed: true, before: '', after: '<A/>' }],
    });
    const applyAssemblyChange = vi
      .fn()
      .mockResolvedValue({ result: { path: '/Config/Os/Task_B' } });
    const controller = withCommands(
      mockController({
        workspace: mockWorkspace(),
        projection: mockProjection(),
        changes: [],
        integrationUnapplied: false,
        previewAssemblyChange,
        applyAssemblyChange,
      }),
    );

    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(EventBindingDialog, {
          mode: { kind: 'bind', initialEvent: ev },
          controller,
          model,
          onClose: vi.fn(),
          onApplied: vi.fn(),
        }),
      ),
    );

    const posInput = document.getElementById('sched-bind-position-input');
    const getApplyBtn = () => view.getByTestId('event-bind-apply-btn');
    const getPreviewBtn = () => view.getByTestId('event-bind-preview-diff-btn');
    expect(posInput).toBeInstanceOf(HTMLInputElement);

    for (const invalid of ['12abc', '1.5', '1e2', '+2', '-1', '', '   ', '65536']) {
      fireEvent.change(posInput, { target: { value: invalid } });
      expect(posInput.classList.contains('is-invalid')).toBe(true);
      expect(getApplyBtn().disabled).toBe(true);
      expect(getPreviewBtn().disabled).toBe(true);
      fireEvent.click(getPreviewBtn());
      fireEvent.click(getApplyBtn());
    }

    expect(previewAssemblyChange).not.toHaveBeenCalled();
    expect(applyAssemblyChange).not.toHaveBeenCalled();

    // Strict decimal integer '12' is accepted and sends integer 12
    fireEvent.change(posInput, { target: { value: '12' } });
    expect(posInput.classList.contains('is-invalid')).toBe(false);
    expect(getApplyBtn().disabled).toBe(false);
    expect(getPreviewBtn().disabled).toBe(false);
    fireEvent.click(getPreviewBtn());
    await waitFor(() =>
      expect(previewAssemblyChange).toHaveBeenCalledWith({
        bind: expect.objectContaining({ position: 12 }),
      }),
    );
  });
});
