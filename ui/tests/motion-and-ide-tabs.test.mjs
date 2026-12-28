// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { initialDomains, reduceWorkbench } from '../src/app/state';
import { useWorkbench } from '../src/app/useWorkbench';
import { Tabs } from '../src/features/project/Tabs';
import { PanelResizeHandle } from '../src/shared/ui/PanelResizeHandle';
import { previewLanguage, translate } from '../src/i18n';
import { workbenchStyles } from './support/workbench-styles.mjs';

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

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.reducedMotion;
  previewLanguage('system');
  vi.clearAllMocks();
});

function mockTabChipGeometry(container, widths = [100, 120, 100]) {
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

function mockCapabilities(overrides = {}) {
  return {
    fingerprint: 'fp-825',
    target: 'linux-x64-controlled-v1',
    targets: ['linux-x64-controlled-v1'],
    nativeExecution: true,
    hasWorkspace: false,
    settingsError: null,
    executionTools: null,
    configuredExecutionTools: null,
    toolError: null,
    environmentOverrides: [],
    operation: null,
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: 'def-825',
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
        name: 'MotionEcu',
        path: '/tmp/MotionEcu/workbench-project.json',
        paths: [],
        exists: true,
      },
    ],
    ...overrides,
  };
}

function setupMockProjectBridge() {
  let opened = false;
  const caps = () => mockCapabilities({ hasWorkspace: opened });
  const reply = (value) => ({ value, capabilities: caps(), inputFingerprint: 'fp-825' });
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_member_project' || command === 'open_project') {
      opened = true;
      return reply({
        name: 'MotionEcu',
        dirty: false,
        integrationCandidate: false,
        files: [{ path: '/tmp/MotionEcu/config/EcucValues.arxml' }],
        issues: [],
      });
    }
    if (command === 'project_projection') {
      return reply({
        workspaceEpoch: 'ep-825',
        inputFingerprint: 'fp-825',
        definitionFingerprint: 'def-825',
        ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
        release: 'R24-11',
        profile: 'singlecore-ecu-v1',
        projectPath: '/tmp/MotionEcu/workbench-project.json',
        dirty: false,
        sources: [
          {
            sourceId: 'src-1',
            path: '/tmp/MotionEcu/config/EcucValues.arxml',
            readonly: false,
            sha256: 'sha-1',
          },
        ],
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
    if (command === 'read_project_source') return reply('<AUTOSAR/>');
    return reply(null);
  });
}

test('Tabs pointer-captured horizontal drag reorders tabs, enforces 6px threshold, suppresses click, and cancels on Escape', () => {
  const onSelect = vi.fn();
  const onReorder = vi.fn();
  const onClose = vi.fn();
  const items = ['arch', 'comm', 'diag'].map((key) => ({
    key,
    label: key.toUpperCase(),
    onClose: () => onClose(key),
    closeLabel: `Close ${key}`,
  }));

  const view = render(
    React.createElement(Tabs, {
      id: 'documents',
      label: 'Documents',
      items,
      selected: 'arch',
      onSelect,
      onReorder,
      manual: true,
    }),
  );

  const chips = mockTabChipGeometry(view.container, [100, 120, 100]);
  const setCapture = vi.fn();
  const releaseCapture = vi.fn();
  chips.forEach((chip) => {
    chip.setPointerCapture = setCapture;
    chip.hasPointerCapture = () => true;
    chip.releasePointerCapture = releaseCapture;
  });

  // 1. Movement below 6px threshold does NOT start drag or capture pointer; normal click still selects.
  fireEvent(chips[1], makePointerEvent('pointerdown', { pointerId: 1, clientX: 150 }));
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 1, clientX: 154 }));
  expect(setCapture).not.toHaveBeenCalled();
  expect(chips[1].classList.contains('is-dragging')).toBe(false);
  fireEvent(window, makePointerEvent('pointerup', { pointerId: 1, clientX: 154 }));
  fireEvent.click(chips[1].querySelector('[role="tab"]'));
  expect(onReorder).not.toHaveBeenCalled();
  expect(onSelect).toHaveBeenCalledWith('comm');
  onSelect.mockClear();

  // 2. Pressing on .tab-close never starts a drag and fires close cleanly.
  const closeBtn = chips[1].querySelector('.tab-close');
  fireEvent(closeBtn, makePointerEvent('pointerdown', { pointerId: 2, clientX: 205 }));
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 2, clientX: 260 }));
  expect(setCapture).not.toHaveBeenCalled();
  fireEvent.click(closeBtn);
  expect(onClose).toHaveBeenCalledWith('comm');

  // 3. Dragging INACTIVE tab (diag, index 2) left past arch (index 0) commits reorder without calling onSelect!
  fireEvent(chips[2], makePointerEvent('pointerdown', { pointerId: 3, clientX: 270 }));
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 3, clientX: 250 }));
  expect(setCapture).toHaveBeenCalledWith(3);
  expect(chips[2].classList.contains('is-dragging')).toBe(true);
  // Move center from 270 -> 30 (< arch center 50)
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 3, clientX: 30 }));
  // Neighbor chips shift right by dragged width (100px)
  expect(chips[0].style.getPropertyValue('--tab-drag-x')).toBe('100px');
  expect(chips[1].style.getPropertyValue('--tab-drag-x')).toBe('100px');

  fireEvent(window, makePointerEvent('pointerup', { pointerId: 3, clientX: 30 }));
  expect(onReorder).toHaveBeenCalledWith(2, 0);
  expect(releaseCapture).toHaveBeenCalledWith(3);
  // Trailing click on released inactive tab is suppressed so activeDocument never switches!
  fireEvent.click(chips[2].querySelector('[role="tab"]'));
  expect(onSelect).not.toHaveBeenCalled();

  // 4. Escape cancels an active drag and restores original order without committing onReorder.
  onReorder.mockClear();
  fireEvent(chips[0], makePointerEvent('pointerdown', { pointerId: 4, clientX: 50 }));
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 4, clientX: 200 }));
  expect(chips[0].classList.contains('is-dragging')).toBe(true);
  const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => {
    window.dispatchEvent(esc);
  });
  expect(esc.defaultPrevented).toBe(true);
  expect(chips[0].classList.contains('is-dragging')).toBe(false);
  expect(onReorder).not.toHaveBeenCalled();

  // 5. pointercancel aborts drag cleanly without calling onReorder.
  fireEvent(chips[0], makePointerEvent('pointerdown', { pointerId: 5, clientX: 50 }));
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 5, clientX: 200 }));
  expect(chips[0].classList.contains('is-dragging')).toBe(true);
  fireEvent(window, makePointerEvent('pointercancel', { pointerId: 5, clientX: 200 }));
  expect(chips[0].classList.contains('is-dragging')).toBe(false);
  expect(onReorder).not.toHaveBeenCalled();
});

test('Inspector tabs without onReorder are non-draggable and soleHomeTab ignores middle-click close', () => {
  const onClose = vi.fn();
  const inspectorView = render(
    React.createElement(Tabs, {
      id: 'inspector',
      label: 'Inspector views',
      selected: 'references',
      onSelect: vi.fn(),
      items: [
        { key: 'references', label: 'References' },
        { key: 'changes', label: 'Changes' },
        { key: 'help', label: 'Help' },
      ],
    }),
  );
  const chips = mockTabChipGeometry(inspectorView.container, [90, 90, 90]);
  expect(chips.every((chip) => !chip.classList.contains('is-reorderable'))).toBe(true);
  fireEvent(chips[0], makePointerEvent('pointerdown', { pointerId: 9, clientX: 40 }));
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 9, clientX: 160 }));
  expect(chips[0].classList.contains('is-dragging')).toBe(false);
  inspectorView.unmount();

  // soleHomeTab with closeDisabled ignores middle-click and Delete key
  const soleView = render(
    React.createElement(Tabs, {
      id: 'documents',
      label: 'Documents',
      selected: 'architecture-',
      onSelect: vi.fn(),
      items: [
        {
          key: 'architecture-',
          label: 'Architecture',
          onClose,
          closeDisabled: true,
          closeLabel: 'Close Architecture',
        },
      ],
    }),
  );
  const archTab = soleView.getByRole('tab', { name: 'Architecture' });
  fireEvent(archTab, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
  fireEvent.keyDown(archTab, { key: 'Delete' });
  expect(soleView.container.querySelector('.tab-close').disabled).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});

test('projectActions activates right neighbor (or left at end) on active tab close, reorders without switching activeDocument, and guards soleHomeTab', async () => {
  setupMockProjectBridge();
  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  await waitFor(() => expect(hook.result.current.capabilities).not.toBeNull());

  await act(async () => {
    hook.result.current.setImportPaths(['/tmp/MotionEcu/config/EcucValues.arxml']);
  });
  await act(async () => {
    hook.result.current.importProject();
  });
  await waitFor(() => expect(hook.result.current.workspace).not.toBeNull());

  // Open 5 tabs: [architecture, configuration, communication, diagnostics, scheduling]
  act(() => {
    hook.result.current.openDocument({ kind: 'communication' });
    hook.result.current.openDocument({ kind: 'diagnostics' });
    hook.result.current.openDocument({ kind: 'scheduling' });
  });
  expect(hook.result.current.tabs.map((tab) => tab.kind)).toEqual([
    'architecture',
    'configuration',
    'communication',
    'diagnostics',
    'scheduling',
  ]);
  expect(hook.result.current.activeDocument.kind).toBe('scheduling');

  // Reorder an INACTIVE tab (configuration, index 1 -> index 3) while activeDocument stays scheduling!
  act(() => hook.result.current.reorderDocumentTab(1, 3));
  expect(hook.result.current.tabs.map((tab) => tab.kind)).toEqual([
    'architecture',
    'communication',
    'diagnostics',
    'configuration',
    'scheduling',
  ]);
  expect(hook.result.current.activeDocument.kind).toBe('scheduling');

  // Activate diagnostics (index 2) and close it -> activates RIGHT neighbor (configuration), NOT tabs[0]!
  act(() => hook.result.current.openDocument({ kind: 'diagnostics' }));
  await act(async () => hook.result.current.closeDocument({ kind: 'diagnostics' }));
  expect(hook.result.current.tabs.map((tab) => tab.kind)).toEqual([
    'architecture',
    'communication',
    'configuration',
    'scheduling',
  ]);
  expect(hook.result.current.activeDocument.kind).toBe('configuration');

  // Activate rightmost tab (scheduling) and close it -> activates LEFT neighbor (configuration)!
  act(() => hook.result.current.openDocument({ kind: 'scheduling' }));
  await act(async () => hook.result.current.closeDocument({ kind: 'scheduling' }));
  expect(hook.result.current.tabs.map((tab) => tab.kind)).toEqual([
    'architecture',
    'communication',
    'configuration',
  ]);
  expect(hook.result.current.activeDocument.kind).toBe('configuration');

  // Close remaining tabs down to sole architecture home tab -> closing sole home tab is a no-op
  await act(async () => hook.result.current.closeAllDocuments());
  expect(hook.result.current.tabs.map((tab) => tab.kind)).toEqual(['architecture']);
  await act(async () => hook.result.current.closeDocument({ kind: 'architecture' }));
  expect(hook.result.current.tabs.map((tab) => tab.kind)).toEqual(['architecture']);
  expect(hook.result.current.activeDocument.kind).toBe('architecture');
});

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/editing/ContainerView'),
    import('../src/app/PreviewDialogs'),
  ]);
});

test('App wires wheel horizontal scroll on overflowing document-tabs, keeps nav-rail labels mounted cleanly, and applies inert to collapsed panels', async () => {
  previewLanguage('en');
  setupMockProjectBridge();
  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByText('MotionEcu')).toBeTruthy());
  await act(async () => {
    fireEvent.click(view.getByText('MotionEcu').closest('button'));
  });
  await waitFor(() => expect(view.container.querySelector('.document-tabs')).toBeTruthy());

  // 1. Unified left sidebar island wraps both .tool-rail and .project-tree with zero inner seam,
  //    and nav-rail labels stay mounted in DOM with aria-hidden="true" when collapsed.
  const leftIsland = view.getByTestId('left-sidebar-island');
  const rail = leftIsland.querySelector('.tool-rail');
  expect(rail).not.toBeNull();
  expect(leftIsland.querySelector('.project-tree')).not.toBeNull();
  expect(rail.classList.contains('is-expanded')).toBe(false);
  const railLabels = [...rail.querySelectorAll('.nav-rail-label')];
  expect(railLabels.length).toBeGreaterThan(8);
  expect(railLabels.every((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true);

  // 2. Right auxiliary drawer starts UNMOUNTED when closed (preserving desktop E2E assertions),
  //    mounts on open via layout-toggle-right, and unmounts cleanly on close.
  expect(view.queryByTestId('auxiliary-drawer')).toBeNull();
  const rightToggle = view.getByTestId('layout-toggle-right');
  expect(rightToggle.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(rightToggle);
  await waitFor(() => {
    const openedDrawer = view.getByTestId('auxiliary-drawer');
    expect(openedDrawer.classList.contains('is-collapsed')).toBe(false);
    expect(rightToggle.getAttribute('aria-pressed')).toBe('true');
  });
  fireEvent.click(rightToggle);
  await waitFor(() => expect(view.queryByTestId('auxiliary-drawer')).toBeNull());
  expect(rightToggle.getAttribute('aria-pressed')).toBe('false');

  // 3. Bottom tool drawer shell starts collapsed with aria-hidden & inert, and bottom-panel-toggle
  //    stays 100% synchronized with layout-toggle-bottom while remembering lastToolWindow.
  const toolContent = view.container.querySelector('.tool-content');
  const bottomToggle = view.getByTestId('bottom-panel-toggle');
  const topBottomToggle = view.getByTestId('layout-toggle-bottom');
  expect(toolContent.classList.contains('is-collapsed')).toBe(true);
  expect(toolContent.getAttribute('aria-hidden')).toBe('true');
  expect(toolContent.hasAttribute('inert')).toBe(true);
  expect(bottomToggle.getAttribute('aria-expanded')).toBe('false');
  expect(topBottomToggle.getAttribute('aria-pressed')).toBe('false');

  // Open 'build' tool window, then collapse via bottom toggle and re-open via topbar toggle -> remembers 'build'
  const buildTabBtn = view.container.querySelectorAll('.tool-tabs-list > button')[2];
  const footer = view.getByTestId('workbench-statusbar');
  const strip = footer.querySelector('.tool-tabs');
  expect(strip.querySelectorAll('.tool-tabs-list > button')).toHaveLength(5);
  expect(view.container.querySelector('.bottom-tools .tool-tabs')).toBeNull();
  buildTabBtn.focus();
  fireEvent.click(buildTabBtn);
  expect(document.activeElement).toBe(buildTabBtn);
  expect(view.container.querySelector('.bottom-tools .tool-tabs')).toBe(strip);
  expect(footer.querySelector('.tool-tabs')).toBeNull();
  expect(view.container.querySelectorAll('.tool-tabs')).toHaveLength(1);
  fireEvent.click(view.getByTestId('bottom-panel-maximize'));
  expect(strip.closest('.bottom-tools.is-maximized')).toBeTruthy();
  expect(toolContent.classList.contains('is-collapsed')).toBe(false);
  expect(bottomToggle.getAttribute('aria-expanded')).toBe('true');
  expect(topBottomToggle.getAttribute('aria-pressed')).toBe('true');
  expect(buildTabBtn.getAttribute('aria-pressed')).toBe('true');
  // Single collapse chevron: no duplicate collapse button inside .tool-content > header
  expect(
    toolContent.querySelector(`header button[aria-label="${translate('editor.tools.collapse')}"]`),
  ).toBeNull();

  bottomToggle.focus();
  fireEvent.click(bottomToggle);
  expect(document.activeElement).toBe(bottomToggle);
  expect(footer.querySelector('.tool-tabs')).toBe(strip);
  expect(view.container.querySelector('.bottom-tools.is-maximized')).toBeNull();
  expect(toolContent.classList.contains('is-collapsed')).toBe(true);
  expect(bottomToggle.getAttribute('aria-expanded')).toBe('false');
  expect(topBottomToggle.getAttribute('aria-pressed')).toBe('false');

  fireEvent.click(topBottomToggle);
  expect(toolContent.classList.contains('is-collapsed')).toBe(false);
  expect(bottomToggle.getAttribute('aria-expanded')).toBe('true');
  expect(topBottomToggle.getAttribute('aria-pressed')).toBe('true');
  expect(buildTabBtn.getAttribute('aria-pressed')).toBe('true');

  fireEvent.click(topBottomToggle);
  expect(toolContent.classList.contains('is-collapsed')).toBe(true);
  expect(bottomToggle.getAttribute('aria-expanded')).toBe('false');

  fireEvent.keyDown(window, { key: 'j', code: 'KeyJ', ctrlKey: true });
  expect(buildTabBtn.getAttribute('aria-pressed')).toBe('true');
  const popup = document.createElement('div');
  popup.setAttribute('role', 'listbox');
  document.body.append(popup);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(bottomToggle.getAttribute('aria-expanded')).toBe('true');
  popup.remove();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(footer.querySelector('.tool-tabs')).toBe(strip);
  topBottomToggle.focus();
  fireEvent.keyDown(window, { key: '4', code: 'Digit4', altKey: true });
  view.getByTestId('bottom-panel-maximize').focus();
  expect(buildTabBtn.getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(document.activeElement).toBe(topBottomToggle);
  expect(footer.querySelector('.tool-tabs')).toBe(strip);

  // 4. Vertical wheel on overflowing .document-tabs pans scrollLeft and updates fade mask classes
  const tabShell = view.container.querySelector('.document-tabs-shell');
  const tabStrip = view.container.querySelector('.document-tabs');
  Object.defineProperty(tabStrip, 'scrollWidth', { configurable: true, value: 640 });
  Object.defineProperty(tabStrip, 'clientWidth', { configurable: true, value: 300 });
  Object.defineProperty(tabStrip, 'scrollLeft', { configurable: true, writable: true, value: 0 });

  const wheelEv = new WheelEvent('wheel', {
    deltaY: 90,
    deltaX: 0,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    tabStrip.dispatchEvent(wheelEv);
  });
  expect(wheelEv.defaultPrevented).toBe(true);
  expect(tabStrip.scrollLeft).toBe(90);
  expect(tabShell.classList.contains('has-overflow-left')).toBe(true);
  expect(tabShell.classList.contains('has-overflow-right')).toBe(true);

  // 5. Architecture overview collapses project tree by default (#1210); toggling expands,
  // then collapsing applies .is-collapsed + aria-hidden + inert and settles with [hidden].
  const leftToggle = view.getByTestId('layout-toggle-left');
  const tree = view.container.querySelector('.project-tree');
  expect(leftToggle.getAttribute('aria-pressed')).toBe('false');
  expect(tree.hidden).toBe(true);
  fireEvent.click(leftToggle);
  await waitFor(() => expect(tree.hidden).toBe(false));
  expect(leftToggle.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(leftToggle);
  expect(tree.classList.contains('is-collapsed')).toBe(true);
  expect(tree.getAttribute('aria-hidden')).toBe('true');
  expect(tree.hasAttribute('inert')).toBe(true);
  expect(leftToggle.getAttribute('aria-pressed')).toBe('false');
  await waitFor(() => expect(tree.hidden).toBe(true));
  fireEvent.click(leftToggle);
  await waitFor(() => expect(tree.hidden).toBe(false));
  expect(leftToggle.getAttribute('aria-pressed')).toBe('true');
});

test('Tabs aborts active drag immediately when ordered tab keys mutate mid-drag', () => {
  const onReorder = vi.fn();
  const initialItems = ['arch', 'comm', 'diag'].map((key) => ({ key, label: key.toUpperCase() }));
  const view = render(
    React.createElement(Tabs, {
      id: 'documents',
      label: 'Documents',
      items: initialItems,
      selected: 'arch',
      onSelect: vi.fn(),
      onReorder,
      manual: true,
    }),
  );

  const chips = mockTabChipGeometry(view.container, [100, 120, 100]);
  const setCapture = vi.fn();
  const releaseCapture = vi.fn();
  chips.forEach((chip) => {
    chip.setPointerCapture = setCapture;
    chip.hasPointerCapture = () => true;
    chip.releasePointerCapture = releaseCapture;
  });

  // Start dragging chip 0 right past chip 1
  fireEvent(chips[0], makePointerEvent('pointerdown', { pointerId: 11, clientX: 50 }));
  fireEvent(window, makePointerEvent('pointermove', { pointerId: 11, clientX: 200 }));
  expect(setCapture).toHaveBeenCalledWith(11);
  expect(chips[0].classList.contains('is-dragging')).toBe(true);

  // Simulate Ctrl+W closing 'comm' while pointer is still down
  const shrunkItems = ['arch', 'diag'].map((key) => ({ key, label: key.toUpperCase() }));
  view.rerender(
    React.createElement(Tabs, {
      id: 'documents',
      label: 'Documents',
      items: shrunkItems,
      selected: 'arch',
      onSelect: vi.fn(),
      onReorder,
      manual: true,
    }),
  );

  // Drag aborts cleanly: no .is-dragging class, pointer capture released, pointerup commits nothing
  expect(view.container.querySelector('.is-dragging')).toBeNull();
  expect(releaseCapture).toHaveBeenCalledWith(11);
  fireEvent(window, makePointerEvent('pointerup', { pointerId: 11, clientX: 200 }));
  expect(onReorder).not.toHaveBeenCalled();
});

test('PanelResizeHandle publishes clamped max CSS variables when container shrinks below saved panel size', async () => {
  const host = render(
    React.createElement(
      'div',
      { className: 'app-shell' },
      React.createElement(
        'div',
        { className: 'workspace-frame' },
        React.createElement(
          'aside',
          { className: 'project-tree' },
          React.createElement(PanelResizeHandle, { kind: 'tree' }),
        ),
        React.createElement(
          'section',
          { className: 'central-workspace' },
          React.createElement(
            'section',
            { className: 'bottom-tools' },
            React.createElement(PanelResizeHandle, { kind: 'tools' }),
            React.createElement('div', { className: 'tool-content' }),
          ),
        ),
        React.createElement(
          'aside',
          { className: 'inspector-pane' },
          React.createElement(PanelResizeHandle, { kind: 'inspector' }),
        ),
      ),
    ),
  );

  const shell = host.container.querySelector('.app-shell');
  const frame = host.container.querySelector('.workspace-frame');
  const workspace = host.container.querySelector('.central-workspace');
  const tree = host.container.querySelector('.project-tree');
  const inspector = host.container.querySelector('.inspector-pane');
  const tools = host.container.querySelector('.tool-content');

  Object.defineProperty(frame, 'clientWidth', { configurable: true, value: 900 });
  Object.defineProperty(frame, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(workspace, 'clientWidth', { configurable: true, value: 500 });
  Object.defineProperty(workspace, 'clientHeight', { configurable: true, value: 500 });
  for (const [el, rect] of [
    [tree, { width: 260, height: 600 }],
    [inspector, { width: 280, height: 600 }],
    [tools, { width: 500, height: 220 }],
  ]) {
    el.getClientRects = () => [rect];
    el.getBoundingClientRect = () => rect;
  }

  // Trigger keyboard resize / sync on each handle to verify max CSS vars are published on .app-shell
  const separators = host.getAllByRole('separator');
  separators.forEach((sep) => fireEvent.keyDown(sep, { key: 'ArrowRight' }));
  fireEvent.keyDown(separators[1], { key: 'ArrowDown' });

  await waitFor(() => {
    expect(shell.style.getPropertyValue('--panel-tree-max-width')).toMatch(/^\d+px$/);
    expect(shell.style.getPropertyValue('--panel-inspector-max-width')).toMatch(/^\d+px$/);
    expect(shell.style.getPropertyValue('--panel-tools-max-height')).toMatch(/^\d+px$/);
  });
});

test('Motion CSS tokens, zero-lag resize guardrails, reduced-motion 0ms fallbacks, and ui/AGENTS.md video audit rule are codified', () => {
  const styles = workbenchStyles();

  // 1. Global restraint motion tokens
  expect(styles).toMatch(/--motion-instant:\s*95ms;/);
  expect(styles).toMatch(/--motion-overlay:\s*145ms;/);
  expect(styles).toMatch(/--motion-panel:\s*165ms;/);
  expect(styles).toMatch(/--motion-reorder:\s*140ms;/);
  expect(styles).toMatch(/--motion-view:\s*95ms;/);
  expect(styles).toMatch(/--motion-ease-out:\s*cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\);/);
  expect(styles).toMatch(/--motion-ease-exit:\s*cubic-bezier\(0\.4,\s*0,\s*1,\s*1\);/);

  // 2. Reduced motion fallbacks (media query + explicit data-reduced-motion attribute)
  expect(styles).toMatch(
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*--motion-panel:\s*0ms;/,
  );
  expect(styles).toMatch(/:root\[data-reduced-motion='true'\]\s*\{[\s\S]*--motion-panel:\s*0ms;/);

  // 3. Zero-lag resize guardrail during PanelResizeHandle drag
  expect(styles).toMatch(
    /\.panel-resizing\s+\.project-tree,\s*\.panel-resizing\s+\.inspector-pane,\s*\.panel-resizing\s+\.tool-content,\s*\.panel-resizing\s+\.tool-rail\s*\{[^}]*transition:\s*none\s*!important;/,
  );

  // 4. Zero-jump nav-rail + unified left sidebar island + two-layer clamped fixed-width clip
  expect(styles).toMatch(/\.nav-rail-item\s*\{[^}]*justify-content:\s*flex-start;/);
  expect(styles).toMatch(
    /\.left-sidebar-island\s*\{[^}]*border:\s*1px solid var\(--line\);[^}]*border-radius:\s*8px;[^}]*overflow:\s*hidden;/,
  );
  expect(styles).not.toMatch(/\.project-tree\.is-collapsed\s*\{[^}]*margin-left:\s*-6px;/);
  expect(styles).toMatch(
    /\.project-tree-inner\s*\{[^}]*width:\s*min\(var\(--panel-tree-width,\s*var\(--tree-width\)\),\s*var\(--panel-tree-max-width,\s*600px\)\);/,
  );
  expect(styles).toMatch(/\.inspector-pane\.is-collapsed\s*\{[^}]*margin-right:\s*-6px;/);
  expect(styles).toMatch(
    /\.inspector-pane-inner\s*\{[^}]*width:\s*min\(var\(--panel-inspector-width,\s*320px\),\s*var\(--panel-inspector-max-width,\s*600px\)\);/,
  );
  expect(styles).toMatch(/\.tool-content\s*>\s*div\s*\{[^}]*--panel-tools-max-height/);

  // 5. Unified L0 surround statusbar (no border-top), Direction A 4-tier tokens, and seamless tabs with zero accent underlines
  const statusbarCss = readFileSync('src/app/Statusbar.css', 'utf8');
  expect(statusbarCss).not.toMatch(/\.statusbar\s*\{[^}]*border-top:/);
  expect(styles).toMatch(/--shell:\s*#151616;/);
  expect(styles).toMatch(/--well:\s*#1b1c1c;/);
  expect(styles).toMatch(/--canvas:\s*#222323;/);
  expect(styles).toMatch(/--raised:\s*#2c2d2d;/);
  expect(styles).toMatch(/--shell:\s*#e6e3db;/);
  expect(styles).toMatch(/--well:\s*#f1eee7;/);
  expect(styles).toMatch(/--canvas:\s*#fcfbf6;/);
  expect(styles).toMatch(/--raised:\s*#eae7de;/);

  const workspaceCss = readFileSync('src/app/Workspace.css', 'utf8');
  expect(workspaceCss).not.toMatch(/\.document-tabs-shell\s*\{[^}]*border-bottom:/);
  expect(workspaceCss).toMatch(
    /\.document-tabs\s*\{[^}]*background-image:\s*linear-gradient\(var\(--line\),\s*var\(--line\)\);/,
  );
  expect(workspaceCss).not.toMatch(/inset\s+0\s+-2px\s+var\(--primary\)/);
  const toolWindowsCss = readFileSync('src/app/ToolWindows.css', 'utf8');
  expect(toolWindowsCss).not.toMatch(/inset\s+0\s+2px\s+var\(--primary\)/);
  const projectTreeCss = readFileSync('src/features/project/ProjectTree.css', 'utf8');
  expect(projectTreeCss).not.toMatch(/inset\s+0\s+-2px\s+var\(--primary\)/);

  // 6. Document tabs hide native scrollbar, expose 18px fade masks, and reserve horizontal touch gesture on reorderable tabs
  expect(styles).toMatch(/\.document-tabs\s*\{[^}]*scrollbar-width:\s*none;/);
  expect(styles).toMatch(/\.document-tabs::-webkit-scrollbar\s*\{[^}]*height:\s*0;/);
  expect(styles).toMatch(
    /\.document-tabs-shell::before,\s*\.document-tabs-shell::after\s*\{[^}]*width:\s*18px;/,
  );
  expect(styles).toMatch(
    /\.document-tabs\s+\[role='presentation'\]\.is-reorderable\s*\{[^}]*touch-action:\s*pan-y;/,
  );

  // 7. Dynamic interaction video audit rule in ui/AGENTS.md
  const uiAgents = readFileSync('AGENTS.md', 'utf8');
  expect(uiAgents).toMatch(/recordVideo/);
  expect(uiAgents).toMatch(/ffmpeg/);
  expect(uiAgents).toMatch(/\.gif/);
  expect(uiAgents).toMatch(/\.mp4/);
});

test('reduceWorkbench automatically syncs lastToolWindow on internal toolWindow patches and preserves it across collapse', () => {
  let domains = initialDomains();
  expect(domains.shell.toolWindow).toBeNull();
  expect(domains.shell.lastToolWindow).toBe('problems');

  // Opening build via raw patch updates lastToolWindow
  domains = reduceWorkbench(domains, { toolWindow: 'build' });
  expect(domains.shell.toolWindow).toBe('build');
  expect(domains.shell.lastToolWindow).toBe('build');

  // Internal caller (e.g. deliveryActions validation issues) patches { toolWindow: 'problems' } directly
  domains = reduceWorkbench(domains, { toolWindow: 'problems' });
  expect(domains.shell.toolWindow).toBe('problems');
  expect(domains.shell.lastToolWindow).toBe('problems');

  // Collapsing with { toolWindow: null } preserves lastToolWindow so re-expanding restores 'problems'
  domains = reduceWorkbench(domains, { toolWindow: null });
  expect(domains.shell.toolWindow).toBeNull();
  expect(domains.shell.lastToolWindow).toBe('problems');

  // Explicit lastToolWindow override in a patch is respected
  domains = reduceWorkbench(domains, { toolWindow: 'log', lastToolWindow: 'build' });
  expect(domains.shell.toolWindow).toBe('log');
  expect(domains.shell.lastToolWindow).toBe('build');
});
