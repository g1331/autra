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
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import {
  defaultTreeModeForGroup,
  defaultTreeVisibleForGroup,
  isNarrowTreeViewport,
  readPersistedTreePreferences,
  resolveEffectiveTreeVisible,
  resolveTreeProjectKey,
  setProjectGroupTreePreference,
  TREE_OVERLAY_BREAKPOINT,
  TREE_PREFERENCES_STORAGE_KEY,
  treeContextGroupForDocument,
  writePersistedTreePreferences,
} from '../src/app/layoutPersistence';
import { useWorkbench } from '../src/app/useWorkbench';
import { previewLanguage } from '../src/i18n';
import { mockCapabilities, mockProjection, mockWorkspace } from './support/workbench-state.mjs';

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

const origInnerWidth = window.innerWidth;

function setViewportWidth(width) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/editing/ContainerView'),
    import('../src/app/CommandPalette'),
  ]);
});

beforeEach(() => {
  localStorage.clear();
  previewLanguage('en');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  previewLanguage('system');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function makeProjectBackend(projectsByPath) {
  let activePath = null;
  let rev = 0;

  const currentProject = () => (activePath ? projectsByPath[activePath] : null);
  const currentCaps = () => {
    const proj = currentProject();
    return mockCapabilities({
      fingerprint: `1:${rev}`,
      hasWorkspace: Boolean(proj),
      language: 'en',
      appearance: 'dark',
      projectPaths: proj
        ? {
            projectRoot: proj.root,
            ecuOutputDirectory: `${proj.root}/out/ecu`,
            buildDirectory: `${proj.root}/out/build`,
            dbcExportDirectory: `${proj.root}/out/dbc`,
            externalSdkDirectory: null,
            defaultEcuOutputDirectory: `${proj.root}/out/ecu`,
            defaultBuildDirectory: `${proj.root}/out/build`,
            defaultDbcExportDirectory: `${proj.root}/out/dbc`,
            defaultExternalSdkDirectory: null,
            hasLocalOverride: false,
          }
        : null,
      recentProjects: Object.entries(projectsByPath).map(([path, entry]) => ({
        kind: 'manifest',
        name: entry.name,
        path,
        paths: [],
        exists: true,
      })),
    });
  };
  const reply = (value, inputFp) => ({
    value,
    capabilities: currentCaps(),
    inputFingerprint: inputFp,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    const inputFp = args.fingerprint ?? `1:${rev}`;
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') return null;
    if (command === 'open_member_project') {
      activePath = args.path;
      rev += 1;
      const proj = currentProject();
      return reply(
        mockWorkspace({
          name: proj.name,
          files: [`${proj.root}/ecuc.arxml`],
          integrationCandidate: true,
        }),
        inputFp,
      );
    }
    if (command === 'project_projection') {
      const proj = currentProject();
      return reply(
        mockProjection({
          projectPath: activePath,
          sources: [
            {
              sourceId: 'src-ecuc',
              path: `${proj.root}/ecuc.arxml`,
              readonly: false,
              sha256: 'sha-1',
            },
          ],
          objects: [
            {
              objectId: 'obj-com',
              parentId: null,
              sourceId: 'src-ecuc',
              path: '/Ecuc/Com',
              shortName: 'Com',
              kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
              definitionId: '/AUTOSAR/EcucDefs/Com',
              writable: true,
              reason: null,
            },
            {
              objectId: 'obj-os',
              parentId: null,
              sourceId: 'src-ecuc',
              path: '/Ecuc/Os',
              shortName: 'Os',
              kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
              definitionId: '/AUTOSAR/EcucDefs/Os',
              writable: true,
              reason: null,
            },
          ],
          fields: [],
        }),
        inputFp,
      );
    }
    if (command === 'read_project_source') {
      return reply('<AUTOSAR><SHORT-NAME>Ecuc</SHORT-NAME></AUTOSAR>\n', inputFp);
    }
    if (command === 'inspect_integration') {
      return reply(
        {
          layers: null,
          connections: [],
          profile: 'singlecore-ecu-v1',
          description: null,
          diagnostics: [],
        },
        inputFp,
      );
    }
    if (command === 'close_project') {
      activePath = null;
      rev += 1;
      return reply(null, inputFp);
    }
    return reply(null, inputFp);
  });
}

describe('Wave 2A-1 contextual project tree (3 context groups, 3-layer isolation, narrow overlay)', () => {
  test('1. classifies all 11 document kinds into 3 context groups with exact defaults and auto tree modes', async () => {
    const domainKinds = [
      'architecture',
      'communication',
      'diagnostics',
      'scheduling',
      'system-io',
      'delivery',
      'testbench',
      'project-entry',
    ];
    for (const kind of domainKinds) {
      expect(treeContextGroupForDocument(kind), kind).toBe('domain');
    }
    expect(treeContextGroupForDocument('configuration')).toBe('configuration');
    expect(treeContextGroupForDocument('integration')).toBe('source');
    expect(treeContextGroupForDocument('source')).toBe('source');

    expect(defaultTreeVisibleForGroup('domain')).toBe(false);
    expect(defaultTreeVisibleForGroup('configuration')).toBe(true);
    expect(defaultTreeVisibleForGroup('source')).toBe(true);

    expect(defaultTreeModeForGroup('domain')).toBeNull();
    expect(defaultTreeModeForGroup('configuration')).toBe('objects');
    expect(defaultTreeModeForGroup('source')).toBe('files');

    makeProjectBackend({
      '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
    });
    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.openMemberProjectPath('/projects/alpha/Alpha.autra');
    });
    await waitFor(() => expect(result.current.projection).not.toBeNull());

    // Landing on architecture (domain) collapses tree by default without touching localStorage.
    expect(result.current.activeDocument.kind).toBe('architecture');
    expect(result.current.treeVisible).toBe(false);
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();

    // Every domain view stays collapsed by default.
    for (const kind of [
      'communication',
      'diagnostics',
      'scheduling',
      'system-io',
      'delivery',
      'testbench',
    ]) {
      act(() => result.current.openDocument({ kind }));
      expect(result.current.treeVisible, kind).toBe(false);
    }

    // Configuration group expands the object tree by default.
    act(() => result.current.openDocument({ kind: 'configuration' }));
    expect(result.current.treeVisible).toBe(true);
    expect(result.current.treeMode).toBe('objects');

    // Manual treeMode switch within configuration is preserved until switching group.
    act(() => result.current.setTreeMode('files'));
    expect(result.current.treeMode).toBe('files');

    // Standard input (integration) and source file views expand the file tree by default.
    act(() => result.current.openDocument({ kind: 'integration' }));
    expect(result.current.treeVisible).toBe(true);
    expect(result.current.treeMode).toBe('files');

    // Returning to a domain view collapses again; entering configuration switches back to object tree.
    act(() => result.current.openDocument({ kind: 'communication' }));
    expect(result.current.treeVisible).toBe(false);

    act(() => result.current.openDocument({ kind: 'configuration' }));
    expect(result.current.treeVisible).toBe(true);
    expect(result.current.treeMode).toBe('objects');

    await act(async () => {
      await result.current.readSource('src-ecuc');
    });
    expect(result.current.activeDocument).toEqual({ kind: 'source', sourceId: 'src-ecuc' });
    expect(result.current.treeVisible).toBe(true);
    expect(result.current.treeMode).toBe('files');

    // Pure contextual switches never write manual preferences to localStorage.
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();
  });

  test('2. persists manual preferences per (projectKey, contextGroup) with full cross-project isolation and safe parsing', async () => {
    // Reject malformed, wrong-version, and prototype-polluting storage entries.
    localStorage.setItem(TREE_PREFERENCES_STORAGE_KEY, '{broken');
    expect(Object.keys(readPersistedTreePreferences())).toEqual([]);

    localStorage.setItem(
      TREE_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        projects: {
          __proto__: { domain: true },
          constructor: { domain: true },
          'root:/projects/alpha': { domain: 'yes', configuration: false, unknown: true },
        },
      }),
    );
    const sanitized = readPersistedTreePreferences();
    expect(Object.keys(sanitized)).toEqual(['root:/projects/alpha']);
    expect(sanitized['root:/projects/alpha']).toEqual({ configuration: false });
    expect(
      resolveEffectiveTreeVisible('configuration', 'root:/projects/alpha', sanitized, false),
    ).toBe(false);
    expect(resolveEffectiveTreeVisible('domain', 'root:/projects/alpha', sanitized, false)).toBe(
      false,
    );
    expect(resolveTreeProjectKey({ projectRoot: '\\\\?\\C:\\Work\\EcuA\\' })).toBe(
      'root:C:/Work/EcuA',
    );

    localStorage.clear();
    makeProjectBackend({
      '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
      '/projects/beta/Beta.autra': { name: 'Beta', root: '/projects/beta' },
    });

    const firstSession = renderHook(() => useWorkbench());
    await waitFor(() => expect(firstSession.result.current.capabilities).not.toBeNull());

    // Open Project Alpha -> architecture defaults collapsed.
    await act(async () => {
      await firstSession.result.current.openMemberProjectPath('/projects/alpha/Alpha.autra');
    });
    expect(firstSession.result.current.treeVisible).toBe(false);

    // User explicitly opens tree on architecture (domain group) -> persists for Alpha/domain.
    act(() => firstSession.result.current.setTreeVisible(true));
    expect(firstSession.result.current.treeVisible).toBe(true);
    // Persisted domain preference applies across other domain views of Alpha.
    act(() => firstSession.result.current.openDocument({ kind: 'communication' }));
    expect(firstSession.result.current.treeVisible).toBe(true);

    // User switches to configuration and explicitly collapses it -> persists for Alpha/configuration only.
    act(() => firstSession.result.current.openDocument({ kind: 'configuration' }));
    expect(firstSession.result.current.treeVisible).toBe(true);
    act(() => firstSession.result.current.setTreeVisible(false));
    expect(firstSession.result.current.treeVisible).toBe(false);

    // Source group on Alpha still uses default expanded (true).
    act(() => firstSession.result.current.openDocument({ kind: 'integration' }));
    expect(firstSession.result.current.treeVisible).toBe(true);

    // Returning to Alpha/domain restores manual true; returning to Alpha/configuration restores manual false.
    act(() => firstSession.result.current.openDocument({ kind: 'diagnostics' }));
    expect(firstSession.result.current.treeVisible).toBe(true);
    act(() => firstSession.result.current.openDocument({ kind: 'configuration' }));
    expect(firstSession.result.current.treeVisible).toBe(false);

    // Switching to Project Beta isolates preferences completely: Beta starts on clean defaults.
    await act(async () => {
      await firstSession.result.current.openMemberProjectPath('/projects/beta/Beta.autra');
    });
    expect(firstSession.result.current.activeDocument.kind).toBe('architecture');
    expect(firstSession.result.current.treeVisible).toBe(false);
    act(() => firstSession.result.current.openDocument({ kind: 'configuration' }));
    expect(firstSession.result.current.treeVisible).toBe(true);

    // Fresh workbench session (simulating app restart) restores Alpha's saved per-group choices.
    firstSession.unmount();
    const secondSession = renderHook(() => useWorkbench());
    await waitFor(() => expect(secondSession.result.current.capabilities).not.toBeNull());
    await act(async () => {
      await secondSession.result.current.openMemberProjectPath('/projects/alpha/Alpha.autra');
    });
    expect(secondSession.result.current.treeVisible).toBe(true);
    act(() => secondSession.result.current.openDocument({ kind: 'configuration' }));
    expect(secondSession.result.current.treeVisible).toBe(false);
    act(() => secondSession.result.current.openDocument({ kind: 'integration' }));
    expect(secondSession.result.current.treeVisible).toBe(true);
  });

  test('3. temporary reveal opens tree for target inspection without ever overwriting manual preferences', async () => {
    makeProjectBackend({
      '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
    });
    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.openMemberProjectPath('/projects/alpha/Alpha.autra');
    });
    await waitFor(() => expect(result.current.projection).not.toBeNull());

    // 3a. On architecture (default collapsed, no manual pref), reveal temporarily expands tree
    // without writing localStorage; switching away and back returns to collapsed default.
    expect(result.current.treeVisible).toBe(false);
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();

    act(() => result.current.revealInProjectTree('source', 'src-ecuc'));
    expect(result.current.treeVisible).toBe(true);
    expect(result.current.treeRevealOverride).toBe(true);
    expect(result.current.treeMode).toBe('files');
    expect(result.current.treeRevealRequest).toEqual({ kind: 'source', id: 'src-ecuc', seq: 1 });
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();

    // Switching to another domain view or configuration clears temporary reveal.
    act(() => result.current.openDocument({ kind: 'communication' }));
    expect(result.current.treeRevealOverride).toBe(false);
    expect(result.current.treeVisible).toBe(false);
    act(() => result.current.openDocument({ kind: 'architecture' }));
    expect(result.current.treeVisible).toBe(false);

    // 3b. User manually collapses configuration (`configuration: false`), then jumps via reveal
    // (as Problems Locate / Quick Open does): tree temporarily expands, manual preference stays false!
    act(() => result.current.openDocument({ kind: 'configuration' }));
    act(() => result.current.setTreeVisible(false));
    expect(result.current.treeVisible).toBe(false);
    const savedBeforeReveal = localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY);
    expect(JSON.parse(savedBeforeReveal)).toEqual({
      version: 1,
      projects: {
        'root:/projects/alpha': { configuration: false },
      },
    });

    // Return to architecture, then simulate Problems Locate -> selectObject + revealInProjectTree.
    act(() => result.current.openDocument({ kind: 'architecture' }));
    expect(result.current.treeVisible).toBe(false);
    await act(async () => {
      await result.current.selectObject('obj-com');
      result.current.revealInProjectTree('object', 'obj-com');
    });
    expect(result.current.activeDocument.kind).toBe('configuration');
    expect(result.current.treeVisible).toBe(true);
    expect(result.current.treeRevealOverride).toBe(true);
    expect(result.current.treeMode).toBe('objects');
    expect(result.current.treeRevealId).toBe('obj-com');
    // Persisted manual preferences were NOT modified!
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBe(savedBeforeReveal);

    // Leaving configuration and returning restores user's manual collapsed preference (false).
    act(() => result.current.openDocument({ kind: 'architecture' }));
    expect(result.current.treeVisible).toBe(false);
    expect(result.current.treeRevealOverride).toBe(false);

    act(() => result.current.openDocument({ kind: 'configuration' }));
    expect(result.current.treeVisible).toBe(false);
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBe(savedBeforeReveal);
  });

  test('4. Quick Open object & source jump temporarily reveals without overwriting manual prefs', async () => {
    writePersistedTreePreferences(
      setProjectGroupTreePreference(
        setProjectGroupTreePreference({}, 'root:/projects/alpha', 'configuration', false),
        'root:/projects/alpha',
        'source',
        false,
      ),
    );
    const persistedBefore = localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY);
    makeProjectBackend({
      '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
    });

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByText('Alpha')).toBeTruthy());
    await act(async () => {
      fireEvent.click(view.getByText('Alpha').closest('button'));
    });
    await waitFor(() => expect(view.getByTestId('left-sidebar-island')).toBeTruthy());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // Open Quick Open (Ctrl+P) and jump to source file ecuc.arxml.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    });
    const paletteInput = await waitFor(() =>
      view.getByRole('combobox', { name: /quick open|jump|search/i }),
    );
    fireEvent.change(paletteInput, { target: { value: 'ecuc.arxml' } });
    const sourceOption = await waitFor(() => {
      const options = view.getAllByRole('option');
      const match = options.find((el) => el.textContent?.includes('ecuc.arxml'));
      expect(match).toBeTruthy();
      return match;
    });
    await act(async () => {
      fireEvent.click(sourceOption);
    });

    // Source file opens and tree temporarily reveals without changing persisted `source: false`.
    await waitFor(() =>
      expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('true'),
    );
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBe(persistedBefore);

    // Switching back to Architecture collapses again, and switching to Standard Input respects `source: false`.
    const archTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
      name: /architecture/i,
    });
    fireEvent.click(archTab);
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    const stdTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
      name: /standard input/i,
    });
    fireEvent.click(stdTab);
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBe(persistedBefore);
  });

  test('5. narrow viewport switches project tree into overlay drawer without corrupting desktop preferences', async () => {
    expect(isNarrowTreeViewport(TREE_OVERLAY_BREAKPOINT)).toBe(true);
    expect(isNarrowTreeViewport(TREE_OVERLAY_BREAKPOINT + 1)).toBe(false);

    makeProjectBackend({
      '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
    });
    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByText('Alpha')).toBeTruthy());
    await act(async () => {
      fireEvent.click(view.getByText('Alpha').closest('button'));
    });
    await waitFor(() => expect(view.getByTestId('left-sidebar-island')).toBeTruthy());

    // Switch to Configuration on desktop (1280px): tree is docked open with resize handle.
    const configTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
      name: /configuration/i,
    });
    fireEvent.click(configTab);
    await waitFor(() =>
      expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('true'),
    );
    const frame = view.container.querySelector('.workspace-frame.is-islands');
    expect(frame.dataset.treeOverlay).toBeUndefined();
    expect(frame.querySelector(':scope > .panel-resize-tree')).not.toBeNull();
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();

    // Shrink viewport to narrow width (860px <= 960px): enters overlay mode closed, hides sash,
    // and leaves desktop localStorage untouched.
    act(() => setViewportWidth(860));
    await waitFor(() => expect(frame.dataset.treeOverlay).toBe('true'));
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');
    expect(frame.querySelector(':scope > .panel-resize-tree')).toBeNull();
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();

    // Toggling left panel opens overlay drawer with backdrop and keeps resize sash hidden.
    fireEvent.click(view.getByTestId('layout-toggle-left'));
    await waitFor(() => expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('true');
    expect(view.container.querySelector('.project-tree')?.getAttribute('data-tree-overlay')).toBe(
      'true',
    );
    expect(frame.querySelector(':scope > .panel-resize-tree')).toBeNull();
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();

    // Clicking backdrop dismisses overlay without persisting anything.
    fireEvent.click(view.getByTestId('tree-overlay-backdrop'));
    await waitFor(() => expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();

    // Reopen overlay and press Escape -> dismisses overlay cleanly.
    fireEvent.click(view.getByTestId('layout-toggle-left'));
    await waitFor(() => expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // Reopen overlay and click a tree object -> selects object and auto-dismisses narrow overlay.
    fireEvent.click(view.getByTestId('layout-toggle-left'));
    await waitFor(() => expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy());
    const comItem = await waitFor(() => view.getByRole('treeitem', { name: 'Com' }));
    await act(async () => {
      fireEvent.click(comItem);
    });
    await waitFor(() => expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBeNull();

    // Widen back to desktop (1280px): exits overlay mode and restores Configuration default open + sash.
    act(() => setViewportWidth(1280));
    await waitFor(() => expect(frame.dataset.treeOverlay).toBeUndefined());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('true');
    expect(frame.querySelector(':scope > .panel-resize-tree')).not.toBeNull();
  });
});
