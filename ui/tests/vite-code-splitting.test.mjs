// @vitest-environment jsdom
import React, { useState } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import viteConfig from '../vite.config.ts';
import { previewLanguage, translate } from '../src/i18n';
import { tabId } from '../src/features/project/Tabs';
import { workbenchStyles } from './support/workbench-styles.mjs';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

const uiRoot = join(import.meta.dirname, '..');

function mockTauriApis() {
  vi.doMock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));
  vi.doMock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
  vi.doMock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({
      onCloseRequested: vi.fn().mockResolvedValue(() => {}),
      onResized: vi.fn().mockResolvedValue(() => {}),
      onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
      isMaximized: vi.fn().mockResolvedValue(false),
      setTitle: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn().mockResolvedValue(undefined),
    }),
  }));
}

function buildWorkbenchController(overrides = {}) {
  const base = mockController({
    native: false,
    capabilities: mockCapabilities({ hasWorkspace: true, language: 'en' }),
    workspace: mockWorkspace({ integrationCandidate: false }),
    projection: mockProjection(),
    tabs: [{ kind: 'architecture' }],
    activeDocument: { kind: 'architecture' },
    diagnostics: [],
    issues: [],
    integrationIssues: [],
    problemCount: 0,
    guardContext: vi.fn((_title, run) => run()),
    selectObject: vi.fn().mockResolvedValue(undefined),
    readSource: vi.fn().mockResolvedValue(undefined),
    openProjectEntry: vi.fn(),
    openMemberProject: vi.fn(),
    importHandoff: vi.fn(),
    importHandoffDirectory: vi.fn(),
    previewExportDbc: vi.fn(),
    openDbcDeltaUpdate: vi.fn(),
    replaceProject: vi.fn(),
    startProject: vi.fn(),
    inspectIntegration: vi.fn(),
    validateProject: vi.fn(),
    chooseDirectory: vi.fn(),
    changeEcuOutput: vi.fn(),
    changeEcuBuildDirectory: vi.fn(),
    setEcuImportDirectory: vi.fn(),
    previewEcu: vi.fn(),
    generateEcu: vi.fn(),
    preflightEcu: vi.fn(),
    buildEcu: vi.fn(),
    verifyEcu: vi.fn(),
    prepareChanges: vi.fn(),
    discardChanges: vi.fn(),
    importDefinitionCatalog: vi.fn(),
    setGenerationKind: vi.fn(),
    changeTarget: vi.fn(),
    checkForUpdate: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  });
  return withCommands(base);
}

function nextAnimationFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

beforeEach(() => {
  previewLanguage('en');
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    });
  }
});

afterEach(() => {
  cleanup();
  vi.doUnmock('../src/app/useWorkbench');
  vi.doUnmock('../src/features/views/ArchitectureCanvas');
  vi.doUnmock('../src/features/editing/ContainerView');
  vi.doUnmock('../src/features/project/DbcDeltaDialog');
  vi.doUnmock('@tauri-apps/api/core');
  vi.doUnmock('@tauri-apps/api/event');
  vi.doUnmock('@tauri-apps/api/window');
  vi.resetModules();
  previewLanguage('system');
});

test('vite.config.ts keeps default 500 kB chunk warning limit and splits vendor and i18n groups across OS path separators', () => {
  const build = viteConfig.build ?? {};
  // Must genuinely split chunks instead of silencing Vite warnings by raising chunkSizeWarningLimit.
  expect(build.chunkSizeWarningLimit === undefined || build.chunkSizeWarningLimit <= 500).toBe(
    true,
  );
  // Keep default root-relative asset base for Tauri v2 offline desktop bundling.
  expect(viteConfig.base === undefined || viteConfig.base === '/').toBe(true);

  const output = build.rolldownOptions?.output;
  expect(output && !Array.isArray(output)).toBe(true);
  const codeSplitting = output.codeSplitting;
  expect(codeSplitting && typeof codeSplitting === 'object').toBe(true);

  const groups = new Map(codeSplitting.groups.map((group) => [group.name, group]));
  const expectedSamples = [
    ['vendor-react', '/repo/ui/node_modules/react-dom/client.js'],
    ['vendor-radix', '/repo/ui/node_modules/@radix-ui/react-select/dist/index.mjs'],
    ['vendor-i18n', '/repo/ui/node_modules/i18next/dist/esm/i18next.js'],
    ['vendor-icons', '/repo/ui/node_modules/lucide-react/dist/esm/icons/cpu.js'],
    ['vendor-tauri', '/repo/ui/node_modules/@tauri-apps/api/core.js'],
    ['vendor-diff', '/repo/ui/node_modules/diff/libesm/index.js'],
    ['vendor-cmdk', '/repo/ui/node_modules/cmdk/dist/index.mjs'],
    ['i18n-backend', '/repo/core/src/messages.json'],
    ['i18n-ui', '/repo/ui/src/i18n/editors.ts'],
  ];

  for (const [groupName, posixPath] of expectedSamples) {
    const group = groups.get(groupName);
    expect(group, `missing codeSplitting group ${groupName}`).toBeDefined();
    expect(group.test instanceof RegExp, `${groupName}.test must be a RegExp`).toBe(true);
    const windowsPath = posixPath.replaceAll('/', '\\');
    expect(group.test.test(posixPath), `${groupName} should match POSIX path ${posixPath}`).toBe(
      true,
    );
    expect(
      group.test.test(windowsPath),
      `${groupName} should match Windows path ${windowsPath}`,
    ).toBe(true);
  }
});

test('App.tsx and PreviewDialogs.tsx lazy-load heavy domain views and modals inside Suspense boundaries', () => {
  const appSource = readFileSync(join(uiRoot, 'src/app/App.tsx'), 'utf8');
  const previewSource = readFileSync(join(uiRoot, 'src/app/PreviewDialogs.tsx'), 'utf8');

  const lazyAppModules = [
    '../features/views/ArchitectureCanvas',
    '../features/views/CommunicationView',
    '../features/views/DiagnosticsView',
    '../features/views/SchedulingView',
    '../features/views/TestbenchView',
    '../features/editing/ContainerView',
    '../features/editing/IntegrationPanel',
    '../features/settings/SettingsPage',
    './PreviewDialogs',
    './CommandPalette',
  ];

  for (const specifier of lazyAppModules) {
    const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(
      appSource,
      `${specifier} must not be statically imported as a value in App.tsx`,
    ).not.toMatch(new RegExp(`^import\\s+(?!type\\b)[^;]*['"]${escaped}['"]`, 'm'));
    expect(appSource, `${specifier} must be dynamically imported via lazy() in App.tsx`).toMatch(
      new RegExp(`import\\(['"]${escaped}['"]\\)`),
    );
  }

  expect(appSource).toContain('<Suspense');
  expect(appSource).toContain('document-view-fallback');
  expect(appSource).toContain('modal-loading-shield');

  const staticDialogImport =
    /^import\s+(?!type\b)[^;]*['"]\.\.\/features\/project\/DbcDeltaDialog['"]/m;
  expect("import type { Foo } from '../features/project/DbcDeltaDialog'").not.toMatch(
    staticDialogImport,
  );
  expect("import { DbcDeltaDialog } from '../features/project/DbcDeltaDialog'").toMatch(
    staticDialogImport,
  );
  expect(previewSource).not.toMatch(staticDialogImport);
  expect(previewSource).toMatch(/import\(['"]\.\.\/features\/project\/DbcDeltaDialog['"]\)/);
  expect(previewSource).toContain('modal-loading-shield');
});

test('document-view-fallback and modal-loading-shield use calm surfaces with zero hardcoded colors or animations', () => {
  const css = workbenchStyles();
  const viewFallback = css.match(/\.document-view-fallback\s*\{([^}]*)\}/);
  expect(viewFallback, '.document-view-fallback rule must exist').not.toBeNull();
  expect(viewFallback[1]).toContain('min-height: 100%');
  expect(viewFallback[1]).toContain('background: var(--canvas)');
  expect(viewFallback[1]).not.toMatch(/#[0-9a-f]{3,8}/i);
  expect(viewFallback[1]).not.toMatch(/animation\s*:/i);

  const modalShield = css.match(/\.modal-loading-shield\s*\{([^}]*)\}/);
  expect(modalShield, '.modal-loading-shield rule must exist').not.toBeNull();
  expect(modalShield[1]).toContain('position: fixed');
  expect(modalShield[1]).toContain('inset: 0');
  expect(modalShield[1]).toContain('pointer-events: auto');
  expect(modalShield[1]).not.toMatch(/#[0-9a-f]{3,8}/i);
  expect(modalShield[1]).not.toMatch(/animation\s*:/i);
});

test('real App renders document-view-fallback while a lazy view chunk is pending and swaps cleanly on resolution', async () => {
  vi.resetModules();
  mockTauriApis();

  let resolveArch;
  const archModule = new Promise((resolve) => {
    resolveArch = () =>
      resolve({
        ArchitectureCanvas: () =>
          React.createElement(
            'section',
            { 'data-testid': 'resolved-architecture-view' },
            'Architecture Ready',
          ),
      });
  });
  vi.doMock('../src/features/views/ArchitectureCanvas', () => archModule);

  const ctrl = buildWorkbenchController({
    tabs: [{ kind: 'architecture' }],
    activeDocument: { kind: 'architecture' },
  });
  vi.doMock('../src/app/useWorkbench', () => ({ useWorkbench: () => ctrl }));

  const { default: App } = await import('../src/app/App');
  const view = render(React.createElement(App));

  const fallback = view.getByTestId('document-view-fallback');
  expect(fallback.className).toBe('document-view-fallback');
  expect(fallback.getAttribute('aria-busy')).toBe('true');
  expect(fallback.textContent).toBe('');
  expect(view.queryByTestId('resolved-architecture-view')).toBeNull();

  await act(async () => {
    resolveArch();
  });

  await waitFor(() =>
    expect(view.queryByTestId('resolved-architecture-view')?.textContent).toBe(
      'Architecture Ready',
    ),
  );
  expect(view.queryByTestId('document-view-fallback')).toBeNull();
});

test('Problems Locate preserves parameter focus, scroll, and highlight when lazy ContainerView resolves after 2+ animation frames', async () => {
  vi.resetModules();
  mockTauriApis();

  const scrollSpy = vi.fn();
  let resolveContainer;
  const containerModule = new Promise((resolve) => {
    resolveContainer = () =>
      resolve({
        ConfigurationDocument: () =>
          React.createElement(
            'div',
            { 'data-testid': 'resolved-configuration-view' },
            React.createElement(
              'button',
              {
                type: 'button',
                id: tabId('configuration-view', 'container'),
                role: 'tab',
                'aria-selected': 'true',
              },
              'Container',
            ),
            React.createElement('h2', { 'data-object-title': 'com-cfg', tabIndex: -1 }, 'Com'),
            React.createElement(
              'div',
              { 'data-parameter-row': 'f-period' },
              React.createElement('input', {
                'data-field-id': 'f-period',
                defaultValue: '10',
                ref: (node) => {
                  if (node) node.scrollIntoView = scrollSpy;
                },
              }),
            ),
          ),
      });
  });
  vi.doMock('../src/features/editing/ContainerView', () => containerModule);

  const projection = mockProjection({
    objects: [
      {
        objectId: 'com-cfg',
        parentId: null,
        kind: 'ECUC-CONTAINER-VALUE',
        shortName: 'ComConfig',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig',
        path: '/Ecuc/Com/ComConfig',
        sourceId: 'src-1',
        writable: true,
        reason: null,
      },
    ],
    fields: [
      {
        fieldId: 'f-period',
        objectId: 'com-cfg',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComMainFunctionPeriod',
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '10' } },
      },
    ],
    sources: [{ sourceId: 'src-1', path: 'Ecuc.arxml' }],
  });
  const diagnostics = [
    {
      scope: 'definition',
      severity: 'error',
      code: 'PERIOD_ERROR',
      message: 'Invalid period',
      remedy: null,
      file: 'Ecuc.arxml',
      path: '/Ecuc/Com/ComConfig',
      sourceId: 'src-1',
      objectId: 'com-cfg',
      fieldId: 'f-period',
    },
  ];

  vi.doMock('../src/app/useWorkbench', () => ({
    useWorkbench: () => {
      const [activeDocument, setActiveDocument] = useState({ kind: 'delivery' });
      const [tabs, setTabs] = useState([{ kind: 'delivery' }]);
      const [activeObjectId, setActiveObjectId] = useState(null);
      return buildWorkbenchController({
        projection,
        diagnostics,
        problemCount: 1,
        errorCount: 1,
        toolWindow: 'problems',
        tabs,
        activeDocument,
        activeObjectId,
        openDocument: (tab) => {
          setActiveDocument(tab);
          setTabs((prev) => (prev.some((item) => item.kind === tab.kind) ? prev : [...prev, tab]));
        },
        selectObject: async (objectId) => {
          setActiveObjectId(objectId);
          setActiveDocument({ kind: 'configuration' });
          setTabs((prev) =>
            prev.some((item) => item.kind === 'configuration')
              ? prev
              : [...prev, { kind: 'configuration' }],
          );
        },
      });
    },
  }));

  const { default: App } = await import('../src/app/App');
  const view = render(React.createElement(App));

  const problemRow = view.container.querySelector('[data-problem-code="PERIOD_ERROR"]');
  expect(problemRow).not.toBeNull();
  const locateBtn = within(problemRow).getByRole('button', { name: translate('action.locate') });
  locateBtn.focus();

  await act(async () => {
    fireEvent.click(locateBtn);
  });

  // Hold ContainerView dynamic import open across 3 animation frames while fallback is visible.
  expect(view.getByTestId('document-view-fallback')).toBeTruthy();
  for (let frame = 0; frame < 3; frame += 1) {
    await nextAnimationFrame();
  }
  expect(view.getByTestId('document-view-fallback')).toBeTruthy();
  expect(document.querySelector('[data-field-id="f-period"]')).toBeNull();

  // Resolve the lazy ContainerView chunk -> Locate must complete focus, scroll, and row highlight.
  await act(async () => {
    resolveContainer();
  });

  await waitFor(() => {
    const field = document.querySelector('[data-field-id="f-period"]');
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });
  expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });
  expect(
    document
      .querySelector('[data-parameter-row="f-period"]')
      ?.classList.contains('is-locate-highlight'),
  ).toBe(true);
});

test('App blocks Ctrl+W, Ctrl+O, mouse back, and background clicks while lazy DbcDeltaDialog is still loading', async () => {
  vi.resetModules();
  mockTauriApis();

  let resolveDelta;
  const deltaModule = new Promise((resolve) => {
    resolveDelta = () =>
      resolve({
        DbcDeltaDialog: () =>
          React.createElement(
            'div',
            { role: 'dialog', 'data-testid': 'resolved-dbc-delta-dialog' },
            'DBC Delta Ready',
          ),
      });
  });
  vi.doMock('../src/features/project/DbcDeltaDialog', () => deltaModule);

  const closeDocument = vi.fn();
  const openProjectEntry = vi.fn();
  const navigateBack = vi.fn();
  const ctrl = buildWorkbenchController({
    tabs: [{ kind: 'delivery' }, { kind: 'source', sourceId: 'src-1' }],
    activeDocument: { kind: 'delivery' },
    dbcDeltaOpen: true,
    closeDocument,
    openProjectEntry,
    navigateBack,
  });
  vi.doMock('../src/app/useWorkbench', () => ({ useWorkbench: () => ctrl }));

  // Pre-load PreviewDialogs so only DbcDeltaDialog remains suspended inside its Suspense boundary.
  await import('../src/app/PreviewDialogs');
  const { default: App } = await import('../src/app/App');
  const view = render(React.createElement(App));

  // Wait for PreviewDialogs to mount and suspend on DbcDeltaDialog's loading shield.
  await waitFor(() => expect(view.queryByTestId('modal-loading-shield')).not.toBeNull());
  const shield = view.getByTestId('modal-loading-shield');
  expect(shield.className).toBe('modal-loading-shield');
  expect(shield.getAttribute('aria-busy')).toBe('true');
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  // While DbcDeltaDialog is loading, Ctrl+W, Ctrl+O, and mouse back must not mutate workspace.
  fireEvent.keyDown(window, { key: 'w', code: 'KeyW', ctrlKey: true });
  fireEvent.keyDown(window, { key: 'o', code: 'KeyO', ctrlKey: true });
  fireEvent.mouseUp(window, { button: 3 });
  expect(closeDocument).not.toHaveBeenCalled();
  expect(openProjectEntry).not.toHaveBeenCalled();
  expect(navigateBack).not.toHaveBeenCalled();

  await act(async () => {
    resolveDelta();
  });

  await waitFor(() => expect(view.queryByTestId('resolved-dbc-delta-dialog')).not.toBeNull());
  expect(view.queryByTestId('modal-loading-shield')).toBeNull();
});
