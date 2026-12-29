// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { BreadcrumbBar } from '../src/app/BreadcrumbBar';
import { previewLanguage, translate } from '../src/i18n';
import { initialState } from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  minimize: vi.fn().mockResolvedValue(undefined),
  toggleMaximize: vi.fn().mockResolvedValue(undefined),
  destroy: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: native.minimize,
    toggleMaximize: native.toggleMaximize,
    destroy: native.destroy,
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

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  native.minimize.mockClear();
  native.toggleMaximize.mockClear();
  native.destroy.mockClear();
  previewLanguage('system');
});

function expectNoDragInsideButtons(root) {
  const buttons = root.querySelectorAll('button');
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    expect(button.hasAttribute('data-tauri-drag-region')).toBe(false);
    expect(button.querySelector('[data-tauri-drag-region]')).toBeNull();
  }
}

test('BreadcrumbBar marks blank/display nodes draggable while keeping all jump buttons clickable', () => {
  previewLanguage('en');
  const clearActiveObject = vi.fn();
  const openDocument = vi.fn();
  const selectObject = vi.fn();
  const c = {
    ...initialState(),
    memberProjectPath: '/tmp/GatewayEcu/workbench-project.json',
    workspace: { name: 'GatewayEcu', dirty: true },
    activeDocument: { kind: 'configuration' },
    activeObjectId: 'sig',
    projection: {
      objects: [
        {
          objectId: 'com',
          parentId: null,
          shortName: 'Com',
          kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
          path: '/Ecuc/Com',
        },
        {
          objectId: 'cfg',
          parentId: 'com',
          shortName: 'ComConfig',
          kind: 'ECUC-CONTAINER-VALUE',
          path: '/Ecuc/Com/ComConfig',
        },
        {
          objectId: 'sig',
          parentId: 'cfg',
          shortName: 'VehicleSpeed',
          kind: 'ECUC-CONTAINER-VALUE',
          path: '/Ecuc/Com/ComConfig/VehicleSpeed',
        },
      ],
      sources: [],
    },
    clearActiveObject,
    openDocument,
    selectObject,
  };

  const view = render(React.createElement(BreadcrumbBar, { controller: c }));
  const nav = view.getByTestId('breadcrumb-bar');
  expect(nav.hasAttribute('data-tauri-drag-region')).toBe(true);
  expect(nav.querySelector('.toolbar-separator').hasAttribute('data-tauri-drag-region')).toBe(true);

  const seps = nav.querySelectorAll('.crumb-sep');
  expect(seps.length).toBe(4);
  for (const sep of seps) expect(sep.hasAttribute('data-tauri-drag-region')).toBe(true);

  const active = nav.querySelector('.crumb-active');
  expect(active.hasAttribute('data-tauri-drag-region')).toBe(true);
  expect(active.getAttribute('aria-current')).toBe('location');
  expect(active.getAttribute('title')).toBe('/Ecuc/Com/ComConfig/VehicleSpeed');
  expect(active.querySelector('span').hasAttribute('data-tauri-drag-region')).toBe(true);

  expectNoDragInsideButtons(nav);

  fireEvent.click(nav.querySelector('.project-chip'));
  expect(clearActiveObject).toHaveBeenCalledOnce();

  const crumbButtons = nav.querySelectorAll('.crumb-btn');
  expect(crumbButtons.length).toBe(3);
  expect(crumbButtons[0].textContent).toBe(translate('shell.document.configuration'));
  fireEvent.click(crumbButtons[0]);
  expect(clearActiveObject).toHaveBeenCalledTimes(2);
  fireEvent.click(crumbButtons[1]);
  expect(selectObject).toHaveBeenCalledWith('com');
  fireEvent.click(nav.querySelector('.crumb-ellipsis'));
  expect(selectObject).toHaveBeenCalledWith('cfg');
});

test('BreadcrumbBar syncs active document label on architecture and domain views while keeping drag attrs', () => {
  previewLanguage('en');
  const openDocument = vi.fn();
  const base = {
    ...initialState(),
    memberProjectPath: '/tmp/GatewayEcu/workbench-project.json',
    workspace: { name: 'GatewayEcu', dirty: false },
    activeObjectId: null,
    projection: { objects: [], sources: [] },
    openDocument,
  };

  // Architecture landing displays Architecture as active draggable crumb.
  const archView = render(
    React.createElement(BreadcrumbBar, {
      controller: { ...base, activeDocument: { kind: 'architecture' } },
    }),
  );
  const archNav = archView.getByTestId('breadcrumb-bar');
  expect(archNav.hasAttribute('data-tauri-drag-region')).toBe(true);
  expect(archNav.querySelectorAll('.crumb-sep')).toHaveLength(1);
  expect(archNav.querySelector('.crumb-sep').hasAttribute('data-tauri-drag-region')).toBe(true);
  const archActive = archNav.querySelector('.crumb-active');
  expect(archActive.textContent).toBe(translate('shell.document.architecture'));
  expect(archActive.getAttribute('aria-current')).toBe('location');
  expect(archActive.hasAttribute('data-tauri-drag-region')).toBe(true);
  expectNoDragInsideButtons(archNav);
  archView.unmount();

  // Domain view displays Communication (never stuck on Architecture) as active draggable crumb.
  const commView = render(
    React.createElement(BreadcrumbBar, {
      controller: { ...base, activeDocument: { kind: 'communication' } },
    }),
  );
  const commNav = commView.getByTestId('breadcrumb-bar');
  expect(commNav.querySelectorAll('.crumb-sep')).toHaveLength(1);
  expect(commNav.querySelector('.crumb-sep').hasAttribute('data-tauri-drag-region')).toBe(true);
  const commActive = commNav.querySelector('.crumb-active');
  expect(commActive.textContent).toBe(translate('shell.document.communication'));
  expect(commActive.getAttribute('aria-current')).toBe('location');
  expect(commActive.hasAttribute('data-tauri-drag-region')).toBe(true);
  expect(commNav.querySelectorAll('.crumb-btn')).toHaveLength(0);
  expectNoDragInsideButtons(commNav);
});

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/app/CommandPalette'),
  ]);
});

test('opened project topbar exposes drag regions across all blank containers without breaking buttons', async () => {
  localStorage.setItem('autra.language', 'en');
  previewLanguage('en');
  let opened = false;
  const capabilities = () => ({
    fingerprint: 'fp-drag',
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
    ruleSetIdentity: null,
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: 'definitions',
    appearance: 'light',
    language: 'en',
    appVersion: '0.1.0',
    updateChannel: 'stable',
    updaterConfigured: false,
    actions: ['open', 'create', 'edit', 'save'].map((action) => ({
      action,
      available: true,
      reason: null,
    })),
    verificationMode: false,
  });
  const reply = (value) => ({ value, capabilities: capabilities(), inputFingerprint: 'fp-drag' });
  native.open.mockResolvedValue(['/inputs/application.arxml']);
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return capabilities();
    if (command === 'open_project') {
      opened = true;
      return reply({
        integrationCandidate: true,
        name: 'EchoEcu',
        dirty: false,
        files: [],
        issues: [],
      });
    }
    if (command === 'project_projection') {
      return reply({
        workspaceEpoch: 'epoch-1',
        profile: 'singlecore-ecu-v1',
        release: 'R24-11',
        inputFingerprint: 'fp-drag',
        definitionFingerprint: 'definitions',
        projectPath: null,
        dirty: false,
        sources: [],
        objects: [],
        fields: [],
        references: [],
        diagnostics: [],
        validation: [],
        capabilities: [],
        referenceCandidates: [],
        instanceDefinitions: [],
        extensionDefinitions: [],
      });
    }
    if (command === 'inspect_integration') {
      return reply({
        profile: 'singlecore-ecu-v1',
        diagnostics: [],
        description: {
          sources: [],
          composition: { components: [] },
          schedule: { entities: [] },
          signals: [],
        },
      });
    }
    return reply(null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByText(translate('action.importArxml'))).toBeTruthy());

  // Welcome screen titlebar keeps leftmost app icon and wide drag region without repeating brand text.
  const welcomeHeader = view.container.querySelector('header.menubar');
  expect(welcomeHeader.querySelector('.menubar-logo')).not.toBeNull();
  const welcomeDrag = welcomeHeader.querySelector('.titlebar-drag-region');
  expect(welcomeDrag).not.toBeNull();
  expect(welcomeDrag.hasAttribute('data-tauri-drag-region')).toBe(true);
  expect(welcomeHeader.querySelector('.app-title')).toBeNull();
  expect(welcomeDrag.textContent.trim()).toBe('');

  fireEvent.click(view.getByText(translate('action.importArxml')).closest('button'));
  await act(async () => {
    fireEvent.click(view.getByText(translate('action.chooseArxml')).closest('button'));
  });
  await act(async () => {
    fireEvent.click(view.getByText(translate('action.import')).closest('button'));
  });

  const header = view.container.querySelector('header.menubar');
  await waitFor(() => expect(within(header).getByTestId('breadcrumb-bar')).toBeTruthy());

  // Every blank/wrapper container in the opened-project topbar carries data-tauri-drag-region.
  for (const selector of [
    '.topbar-left',
    '.menubar-logo',
    '[data-testid="breadcrumb-bar"]',
    '.toolbar-separator',
    '[data-testid="topbar-drag-spacer"]',
    '.topbar-right',
    '[data-testid="context-toolbar"]',
    '.topbar-drawer-group',
  ]) {
    const nodes = header.querySelectorAll(selector);
    expect(nodes.length, `expected ${selector} in topbar`).toBeGreaterThan(0);
    for (const node of nodes) {
      expect(node.hasAttribute('data-tauri-drag-region'), `${selector} missing drag attr`).toBe(
        true,
      );
    }
  }
  expect(header.hasAttribute('data-tauri-drag-region')).toBe(true);

  // Deduplicated topbar removes StagePipeline (validation stays in statusbar & Tools menu),
  // hides static Save/Preview buttons when clean, and exposes the single 3-way IDE layout toggle group.
  const contextToolbar = within(within(header).getByTestId('context-toolbar'));
  expect(contextToolbar.queryByRole('button', { name: translate('action.validate') })).toBeNull();
  expect(within(header).queryByTestId('stage-pipeline')).toBeNull();
  expect(header.querySelector('.topbar-center')).toBeNull();
  expect(contextToolbar.queryByTestId('toolbar-dirty-actions')).toBeNull();
  expect(within(header).getByTestId('layout-toggle-left')).toBeTruthy();
  expect(within(header).getByTestId('layout-toggle-bottom')).toBeTruthy();
  expect(within(header).getByTestId('layout-toggle-right')).toBeTruthy();

  // Interactive controls stay free of data-tauri-drag-region and remain clickable.
  expectNoDragInsideButtons(header);

  // Tab bar right-side blank track supports window dragging without marking tabs or + button.
  const tabBar = view.container.querySelector('.document-tabs');
  expect(tabBar).toBeTruthy();
  const dragTrack = within(tabBar).getByTestId('document-tabs-drag-track');
  expect(dragTrack.hasAttribute('data-tauri-drag-region')).toBe(true);
  expectNoDragInsideButtons(tabBar);

  const rightToggleBtn = within(header).getByTestId('layout-toggle-right');
  expect(rightToggleBtn.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(rightToggleBtn);
  expect(rightToggleBtn.getAttribute('aria-pressed')).toBe('true');

  fireEvent.click(header.querySelector('.toolbar-search'));
  const paletteDialog = await waitFor(() => {
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    return dialog;
  });
  fireEvent.keyDown(paletteDialog, { key: 'Escape' });

  fireEvent.click(
    header.querySelector(`button[aria-label="${translate('editor.window.minimize')}"]`),
  );
  expect(native.minimize).toHaveBeenCalledOnce();
}, 10_000);

test('Shell.css keeps decorative topbar separators transparent to hit-testing and spans full topbar height', () => {
  const css = readFileSync('src/app/Shell.css', 'utf8');
  const ruleBody = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
    expect(match, `missing CSS rule ${selector}`).not.toBeNull();
    return match[1];
  };

  expect(ruleBody('.breadcrumb-bar')).toMatch(/flex:\s*1 1 auto;/);
  expect(ruleBody('.breadcrumb-bar')).toMatch(/height:\s*100%;/);
  expect(ruleBody('.topbar-drag-spacer')).toMatch(/flex:\s*1 1 16px;/);
  expect(ruleBody('.topbar-drag-spacer')).toMatch(/height:\s*100%;/);
  expect(css).not.toMatch(/\.topbar-center\s*\{/);
  expect(ruleBody('.menubar-menus')).not.toMatch(/height:\s*100%;/);
  expect(ruleBody('.crumb-sep')).toMatch(/pointer-events:\s*none;/);
  expect(ruleBody('.toolbar-separator')).toMatch(/pointer-events:\s*none;/);

  const workspaceCss = readFileSync('src/app/Workspace.css', 'utf8');
  expect(workspaceCss).toMatch(/\.document-tabs-drag-track\s*\{[^}]*flex:\s*1 1 24px;/);
});
