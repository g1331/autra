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
import { ProblemsTable } from '../src/app/Problems';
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

function makeProjectBackend(projectsByPath, options = {}) {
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
      const extraFiles = options.extraSources ? [`${proj.root}/system_extract.arxml`] : [];
      return reply(
        mockWorkspace({
          name: proj.name,
          files: [`${proj.root}/ecuc.arxml`, ...extraFiles],
          integrationCandidate: true,
          ...(options.workspaceIssues ? { issues: options.workspaceIssues(proj) } : {}),
        }),
        inputFp,
      );
    }
    if (command === 'project_projection') {
      const proj = currentProject();
      const sources = [
        {
          sourceId: 'src-ecuc',
          path: `${proj.root}/ecuc.arxml`,
          readonly: false,
          sha256: 'sha-1',
        },
        ...(options.extraSources
          ? [
              {
                sourceId: 'src-extract',
                path: `${proj.root}/system_extract.arxml`,
                readonly: false,
                sha256: 'sha-2',
              },
            ]
          : []),
      ];
      const baseObjects = [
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
      ];
      const extraObjects = options.extraObjects ? options.extraObjects(proj) : [];
      const fields = options.fields ? options.fields(proj) : [];
      const diagnostics = options.diagnostics ? options.diagnostics(proj) : [];
      return reply(
        mockProjection({
          projectPath: activePath,
          sources,
          objects: [...baseObjects, ...extraObjects],
          fields,
          diagnostics,
          capabilities: [
            { action: 'edit', available: true, reason: null },
            { action: 'prepare-change', available: true, reason: null },
            { action: 'save', available: true, reason: null },
          ],
        }),
        inputFp,
      );
    }
    if (command === 'read_project_source') {
      if (options.onReadSource) {
        const content = await options.onReadSource(args.sourceId);
        return reply(content, inputFp);
      }
      if (options.failReadSource) {
        throw new Error('Synthetic source read failure');
      }
      const label = args.sourceId === 'src-extract' ? 'SystemExtract' : 'Ecuc';
      return reply(`<AUTOSAR><SHORT-NAME>${label}</SHORT-NAME></AUTOSAR>\n`, inputFp);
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
        'project:/projects/alpha/Alpha.autra': { configuration: false },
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
        setProjectGroupTreePreference(
          {},
          'project:/projects/alpha/Alpha.autra',
          'configuration',
          false,
        ),
        'project:/projects/alpha/Alpha.autra',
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

    // The narrow tree owns the first Escape even with the bottom drawer open.
    const footer = view.getByTestId('workbench-statusbar');
    expect(footer.querySelectorAll('.tool-tabs-list > button')).toHaveLength(5);
    fireEvent.click(view.getByTestId('bottom-panel-toggle'));
    expect(footer.querySelector('.tool-tabs')).toBeNull();
    fireEvent.click(view.getByTestId('layout-toggle-left'));
    await waitFor(() => expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    expect(view.getByTestId('bottom-panel-toggle').getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    expect(footer.querySelectorAll('.tool-tabs-list > button')).toHaveLength(5);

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

  test('6. P1-2: isolates manual preferences between multiple .autra manifests in the same directory', async () => {
    expect(
      resolveTreeProjectKey({
        projectRoot: '/projects/shared',
        memberProjectPath: '/projects/shared/A.autra',
        projectionProjectPath: '/projects/shared/A.autra',
      }),
    ).toBe('project:/projects/shared/A.autra');
    expect(
      resolveTreeProjectKey({
        projectRoot: '/projects/shared',
        memberProjectPath: '/projects/shared/B.autra',
        projectionProjectPath: '/projects/shared/B.autra',
      }),
    ).toBe('project:/projects/shared/B.autra');
    expect(
      resolveTreeProjectKey({
        projectRoot: '\\\\?\\C:\\Work\\Shared\\',
        memberProjectPath: '\\\\?\\C:\\Work\\Shared\\A.autra',
      }),
    ).toBe('project:C:/Work/Shared/A.autra');
    expect(
      resolveTreeProjectKey({
        projectRoot: '/projects/shared',
        memberProjectPath: null,
        projectionProjectPath: null,
      }),
    ).toBe('root:/projects/shared');

    makeProjectBackend({
      '/projects/shared/A.autra': { name: 'EcuA', root: '/projects/shared' },
      '/projects/shared/B.autra': { name: 'EcuB', root: '/projects/shared' },
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    // Open A.autra -> manually expand domain group.
    await act(async () => {
      await result.current.openMemberProjectPath('/projects/shared/A.autra');
    });
    await waitFor(() => expect(result.current.projection).not.toBeNull());
    expect(result.current.treeVisible).toBe(false);
    act(() => result.current.setTreeVisible(true));
    expect(result.current.treeVisible).toBe(true);

    // Open B.autra in the EXACT SAME directory -> must NOT inherit A.autra's domain=true preference.
    await act(async () => {
      await result.current.openMemberProjectPath('/projects/shared/B.autra');
    });
    await waitFor(() => expect(result.current.projection).not.toBeNull());
    expect(result.current.treeVisible).toBe(false);

    // Manually collapse configuration group on B.autra only.
    act(() => result.current.openDocument({ kind: 'configuration' }));
    expect(result.current.treeVisible).toBe(true);
    act(() => result.current.setTreeVisible(false));
    expect(result.current.treeVisible).toBe(false);

    // Switch back to A.autra -> restores A.autra's domain=true and clean configuration default=true.
    await act(async () => {
      await result.current.openMemberProjectPath('/projects/shared/A.autra');
    });
    await waitFor(() => expect(result.current.projection).not.toBeNull());
    expect(result.current.treeVisible).toBe(true);
    act(() => result.current.openDocument({ kind: 'configuration' }));
    expect(result.current.treeVisible).toBe(true);

    // Switch back to B.autra -> restores B.autra's domain=false (default) and configuration=false.
    await act(async () => {
      await result.current.openMemberProjectPath('/projects/shared/B.autra');
    });
    await waitFor(() => expect(result.current.projection).not.toBeNull());
    expect(result.current.treeVisible).toBe(false);
    act(() => result.current.openDocument({ kind: 'configuration' }));
    expect(result.current.treeVisible).toBe(false);
  });

  test('7. P1-1, P1-3 & P2-4: narrow 860px silent Problems/Quick Open, explicit reveal collapse on selection, and Escape in tree search', async () => {
    makeProjectBackend(
      {
        '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
      },
      {
        extraSources: true,
        diagnostics: () => [
          {
            code: 'WDGM_ERR',
            ruleId: 'DEF-1',
            scope: 'definition',
            severity: 'error',
            file: '/projects/alpha/ecuc.arxml',
            sourceId: 'src-ecuc',
            path: '/Ecuc/Os',
            objectId: 'obj-os',
            fieldId: null,
            message: 'Os configuration error',
            remedy: 'Fix Os container',
          },
        ],
        workspaceIssues: (proj) => [
          {
            code: 'SOURCE_ERR',
            severity: 'error',
            path: null,
            file: `${proj.root}/system_extract.arxml`,
            message: 'Source file syntax issue',
          },
        ],
      },
    );

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByText('Alpha')).toBeTruthy());
    await act(async () => {
      fireEvent.click(view.getByText('Alpha').closest('button'));
    });
    await waitFor(() => expect(view.getByTestId('left-sidebar-island')).toBeTruthy());

    // Enter narrow viewport (860px <= 960px).
    act(() => setViewportWidth(860));
    const frame = view.container.querySelector('.workspace-frame.is-islands');
    await waitFor(() => expect(frame.dataset.treeOverlay).toBe('true'));
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();

    // Open Problems bottom panel to test P1-1 on BOTH object and source locate.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'j', code: 'KeyJ', ctrlKey: true });
    });
    const osProblemRow = await waitFor(() =>
      view.container.querySelector('[data-problem-code="WDGM_ERR"]'),
    );
    expect(osProblemRow).toBeTruthy();

    // P1-1a: Problems Locate (object) opens target editor WITHOUT popping overlay drawer.
    await act(async () => {
      fireEvent.click(within(osProblemRow).getByTestId('problem-ecuc-tree-btn'));
    });
    await waitFor(() => {
      const configTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
        name: /configuration/i,
      });
      expect(configTab.getAttribute('aria-selected')).toBe('true');
    });
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // P1-1b: Problems Locate (source) opens source tab WITHOUT popping overlay drawer.
    const srcProblemRow = view.container.querySelector('[data-problem-code="SOURCE_ERR"]');
    expect(srcProblemRow).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(srcProblemRow).getByRole('button', { name: /view source/i }));
    });
    await waitFor(() => {
      const srcTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
        name: 'system_extract.arxml',
      });
      expect(srcTab.getAttribute('aria-selected')).toBe('true');
    });
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // Close bottom Problems panel before Quick Open checks.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'j', code: 'KeyJ', ctrlKey: true });
    });

    // P1-1c: Quick Open (object) at 860px navigates WITHOUT popping overlay drawer.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    });
    const quickInput1 = await waitFor(() =>
      view.getByRole('combobox', { name: /quick open|jump|search/i }),
    );
    fireEvent.change(quickInput1, { target: { value: '/Ecuc/Com' } });
    const comOption = await waitFor(() => {
      const match = view.getAllByRole('option').find((el) => el.textContent?.includes('/Ecuc/Com'));
      expect(match).toBeTruthy();
      return match;
    });
    await act(async () => {
      fireEvent.click(comOption);
    });
    await waitFor(() => {
      const configTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
        name: /configuration/i,
      });
      expect(configTab.getAttribute('aria-selected')).toBe('true');
    });
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // P1-1d: Quick Open (source) at 860px opens source WITHOUT popping overlay drawer.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    });
    const quickInput2 = await waitFor(() =>
      view.getByRole('combobox', { name: /quick open|jump|search/i }),
    );
    fireEvent.change(quickInput2, { target: { value: 'ecuc.arxml' } });
    const ecucOption = await waitFor(() => {
      const match = view
        .getAllByRole('option')
        .find((el) => el.textContent?.includes('ecuc.arxml'));
      expect(match).toBeTruthy();
      return match;
    });
    await act(async () => {
      fireEvent.click(ecucOption);
    });
    await waitFor(() => {
      const ecucTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
        name: 'ecuc.arxml',
      });
      expect(ecucTab.getAttribute('aria-selected')).toBe('true');
    });
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // P1-3 (object): explicit "Reveal in project tree" pops narrow drawer, then single-clicking B closes it!
    const configTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
      name: /configuration/i,
    });
    fireEvent.click(configTab);
    fireEvent.contextMenu(configTab);
    const tabMenu = await waitFor(() => document.querySelector('[role="menu"]'));
    const revealItem = Array.from(tabMenu.querySelectorAll('[role="menuitem"]')).find((el) =>
      /reveal in project tree/i.test(el.textContent ?? ''),
    );
    expect(revealItem).toBeTruthy();
    await act(async () => {
      fireEvent.click(revealItem);
    });
    await waitFor(() => expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('true');

    // Now single-click object B (Os) while staying on Configuration -> drawer MUST collapse cleanly!
    const osTreeItem = await waitFor(() => view.getByRole('treeitem', { name: 'Os' }));
    await act(async () => {
      fireEvent.click(osTreeItem);
    });
    await waitFor(() => expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // P1-3 (source): explicit reveal on source tab pops narrow drawer, then clicking another source closes it!
    const ecucTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
      name: 'ecuc.arxml',
    });
    fireEvent.click(ecucTab);
    fireEvent.contextMenu(ecucTab);
    const srcMenu = await waitFor(() => document.querySelector('[role="menu"]'));
    const revealSrcItem = Array.from(srcMenu.querySelectorAll('[role="menuitem"]')).find((el) =>
      /reveal in project tree/i.test(el.textContent ?? ''),
    );
    await act(async () => {
      fireEvent.click(revealSrcItem);
    });
    await waitFor(() => expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy());
    const extractRow = await waitFor(() =>
      view.container.querySelector('[data-source-id="src-extract"]'),
    );
    await act(async () => {
      fireEvent.click(extractRow);
    });
    await waitFor(() => expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // P2-4: pressing Escape inside the tree search input closes the narrow overlay drawer,
    // unless a higher-level menu/popup is currently open.
    fireEvent.click(view.getByTestId('layout-toggle-left'));
    await waitFor(() => expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy());
    const treeSearch = view.container.querySelector('.project-tree .search-field input');
    expect(treeSearch).toBeTruthy();
    treeSearch.focus();
    fireEvent.change(treeSearch, { target: { value: 'ecuc' } });

    // Higher-level menu open -> Escape must NOT dismiss the narrow overlay drawer underneath.
    const fakeMenu = document.createElement('div');
    fakeMenu.setAttribute('role', 'menu');
    document.body.appendChild(fakeMenu);
    fireEvent.keyDown(treeSearch, { key: 'Escape', code: 'Escape', bubbles: true });
    expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy();
    fakeMenu.remove();

    // Without any higher-level popup -> Escape inside tree search closes the narrow overlay drawer.
    fireEvent.keyDown(treeSearch, { key: 'Escape', code: 'Escape', bubbles: true });
    await waitFor(() => expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull());
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // P2-4 negative guard: pressing Escape inside a non-tree input (Problems search) does NOT close the bottom panel.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'j', code: 'KeyJ', ctrlKey: true });
    });
    const problemSearch = await waitFor(() =>
      view.getByRole('textbox', { name: /filter problem text/i }),
    );
    problemSearch.focus();
    fireEvent.keyDown(problemSearch, { key: 'Escape', code: 'Escape', bubbles: true });
    expect(view.getByRole('textbox', { name: /filter problem text/i })).toBeTruthy();
  });

  test('8. P2-1: switching views clears stale treeRevealRequest and returning does not scroll back to old target', async () => {
    makeProjectBackend(
      {
        '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
      },
      {
        extraObjects: () =>
          Array.from({ length: 60 }, (_, idx) => ({
            objectId: `obj-task-${idx}`,
            parentId: 'obj-os',
            sourceId: 'src-ecuc',
            path: `/Ecuc/Os/Task_${idx}`,
            shortName: `Task_${idx}`,
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/Os/OsTask',
            writable: true,
            reason: null,
          })),
      },
    );

    // 8a. Store-level check: switching views clears pending treeRevealRequest immediately.
    const hook = renderHook(() => useWorkbench());
    await waitFor(() => expect(hook.result.current.capabilities).not.toBeNull());
    await act(async () => {
      await hook.result.current.openMemberProjectPath('/projects/alpha/Alpha.autra');
    });
    await waitFor(() => expect(hook.result.current.projection).not.toBeNull());
    act(() => hook.result.current.revealInProjectTree('object', 'obj-task-50'));
    expect(hook.result.current.treeRevealRequest).toMatchObject({
      kind: 'object',
      id: 'obj-task-50',
    });
    act(() => hook.result.current.openDocument({ kind: 'communication' }));
    expect(hook.result.current.treeRevealRequest).toBeNull();
    expect(hook.result.current.treeRevealId).toBeNull();
    hook.unmount();

    // 8b. Full App scroll check: reveal target A, scroll to top, switch to Architecture and back -> stays at 0.
    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByText('Alpha')).toBeTruthy());
    await act(async () => {
      fireEvent.click(view.getByText('Alpha').closest('button'));
    });
    await waitFor(() => expect(view.getByTestId('left-sidebar-island')).toBeTruthy());

    // Jump to Task_50 via Quick Open -> opens Configuration and scrolls tree down.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    });
    const paletteInput = await waitFor(() =>
      view.getByRole('combobox', { name: /quick open|jump|search/i }),
    );
    fireEvent.change(paletteInput, { target: { value: 'Task_50' } });
    const taskOption = await waitFor(() => {
      const match = view.getAllByRole('option').find((el) => el.textContent?.includes('Task_50'));
      expect(match).toBeTruthy();
      return match;
    });
    await act(async () => {
      fireEvent.click(taskOption);
    });
    const scroller = await waitFor(() => {
      const el = view.container.querySelector('.project-tree .tree-content');
      expect(el).toBeTruthy();
      expect(el.scrollTop).toBeGreaterThan(0);
      return el;
    });

    // User scrolls back to the top, switches to Architecture (tree collapses), then returns to Configuration.
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(scroller.scrollTop).toBe(0);

    const archTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
      name: /architecture/i,
    });
    fireEvent.click(archTab);
    await waitFor(() =>
      expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false'),
    );

    const configTab = within(view.container.querySelector('.document-tabs')).getByRole('tab', {
      name: /configuration/i,
    });
    fireEvent.click(configTab);
    await waitFor(() =>
      expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('true'),
    );
    expect(scroller.scrollTop).toBe(0);
  });

  test('9. P2-2: Problems locate does not call revealInProjectTree when readSource returns false or active doc moved away', async () => {
    const baseController = (overrides = {}) => ({
      projection: {
        objects: [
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
        sources: [{ sourceId: 'src-ecuc', path: 'ecuc.arxml' }],
      },
      diagnostics: [
        {
          code: 'OS_ERR',
          ruleId: 'DEF-1',
          scope: 'definition',
          severity: 'error',
          file: 'ecuc.arxml',
          sourceId: 'src-ecuc',
          path: '/Ecuc/Os',
          objectId: 'obj-os',
          fieldId: null,
          message: 'Os error',
          remedy: 'Fix Os',
        },
      ],
      issues: [],
      integrationIssues: [
        {
          category: 'input',
          code: 'STANDARD_INPUT',
          file: 'ecuc.arxml',
          object: null,
          message: 'Bad input',
          remedy: 'Check file',
        },
      ],
      rejection: null,
      activeObjectId: null,
      objectSelection: [],
      openDocument: vi.fn(),
      guardContext: vi.fn((_title, action) => action()),
      selectObject: vi.fn().mockResolvedValue(undefined),
      setActiveFieldId: vi.fn(),
      readSource: vi.fn().mockResolvedValue(false),
      setTreeVisible: vi.fn(),
      revealInProjectTree: vi.fn(),
      setInspectorVisible: vi.fn(),
      setInspectorTab: vi.fn(),
      setTreeFilter: vi.fn(),
      setObjectFilter: vi.fn(),
      ...overrides,
    });

    // 9a: readSource returns false -> revealInProjectTree must NOT be called.
    const failedReadCtrl = baseController({ readSource: vi.fn().mockResolvedValue(false) });
    const view1 = render(React.createElement(ProblemsTable, { controller: failedReadCtrl }));
    const srcRow = view1.container.querySelector('[data-problem-code="STANDARD_INPUT · Input"]');
    await act(async () => {
      fireEvent.click(within(srcRow).getByRole('button', { name: 'View source' }));
    });
    expect(failedReadCtrl.readSource).toHaveBeenCalledWith('src-ecuc');
    expect(failedReadCtrl.revealInProjectTree).not.toHaveBeenCalled();
    view1.unmount();

    // 9b: selectObject returns false -> revealInProjectTree must NOT be called.
    const failedSelectCtrl = baseController({
      selectObject: vi.fn().mockResolvedValue(false),
    });
    const view2 = render(React.createElement(ProblemsTable, { controller: failedSelectCtrl }));
    const objRow2 = view2.container.querySelector('[data-problem-code="OS_ERR"]');
    await act(async () => {
      fireEvent.click(within(objRow2).getByRole('button', { name: 'Locate' }));
    });
    expect(failedSelectCtrl.selectObject).toHaveBeenCalledWith('obj-os');
    expect(failedSelectCtrl.revealInProjectTree).not.toHaveBeenCalled();
    view2.unmount();

    // 9c: real App — user navigates away to Architecture while read_project_source is in flight ->
    // readSource resolves false and MUST NOT reveal tree over Architecture!
    let resolveReadSource;
    makeProjectBackend(
      {
        '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
      },
      {
        workspaceIssues: (proj) => [
          {
            code: 'SLOW_SRC_ERR',
            severity: 'error',
            path: null,
            file: `${proj.root}/ecuc.arxml`,
            message: 'Delayed source error',
          },
        ],
        onReadSource: () =>
          new Promise((resolve) => {
            resolveReadSource = resolve;
          }),
      },
    );
    const appView = render(React.createElement(App));
    await waitFor(() => expect(appView.getByText('Alpha')).toBeTruthy());
    await act(async () => {
      fireEvent.click(appView.getByText('Alpha').closest('button'));
    });
    await waitFor(() => expect(appView.getByTestId('left-sidebar-island')).toBeTruthy());
    expect(appView.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      fireEvent.keyDown(window, { key: 'j', code: 'KeyJ', ctrlKey: true });
    });
    const slowRow = await waitFor(() =>
      appView.container.querySelector('[data-problem-code="SLOW_SRC_ERR"]'),
    );
    fireEvent.click(within(slowRow).getByRole('button', { name: /view source/i }));
    await waitFor(() => expect(typeof resolveReadSource).toBe('function'));

    // Navigate back to Architecture before read_project_source finishes.
    const archTab = within(appView.container.querySelector('.document-tabs')).getByRole('tab', {
      name: /architecture/i,
    });
    fireEvent.click(archTab);
    expect(appView.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // Now finish the stale read_project_source -> must NOT reveal tree on Architecture!
    await act(async () => {
      resolveReadSource('<AUTOSAR/>\n');
    });
    expect(appView.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');
  });

  test('10. P2-3: Quick Open with unsaved drafts reveals only after draft guard confirms (wide reveals, narrow stays silent, cancel does not reveal)', async () => {
    writePersistedTreePreferences(
      setProjectGroupTreePreference(
        {},
        'project:/projects/alpha/Alpha.autra',
        'configuration',
        false,
      ),
    );
    const savedPrefs = localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY);
    makeProjectBackend(
      {
        '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
      },
      {
        fields: () => [
          {
            fieldId: 'field-com-period',
            objectId: 'obj-com',
            definitionId: '/AUTOSAR/EcucDefs/Com/ComMainFunctionPeriod',
            elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
            kind: 'integer',
            lowerMultiplicity: 1,
            upperMultiplicity: 1,
            unit: 'ms',
            minimum: '1',
            maximum: '100',
            enumeration: [],
            defaultValue: { kind: 'integer', lexeme: '10' },
            defaultOrigin: 'definition',
            referenceDestinations: [],
            description: null,
            writable: true,
            reason: null,
            current: { state: 'explicit', value: { kind: 'integer', lexeme: '10' } },
            reference: null,
            linkedEdit: null,
          },
        ],
      },
    );

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByText('Alpha')).toBeTruthy());
    await act(async () => {
      fireEvent.click(view.getByText('Alpha').closest('button'));
    });
    await waitFor(() => expect(view.getByTestId('left-sidebar-island')).toBeTruthy());

    // Open Com via Quick Open first, then stage an unsaved draft on ComMainFunctionPeriod.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    });
    const initQuick = await waitFor(() =>
      view.getByRole('combobox', { name: /quick open|jump|search/i }),
    );
    fireEvent.change(initQuick, { target: { value: '/Ecuc/Com' } });
    const comOpt = await waitFor(() => {
      const match = view.getAllByRole('option').find((el) => el.textContent?.includes('/Ecuc/Com'));
      expect(match).toBeTruthy();
      return match;
    });
    await act(async () => {
      fireEvent.click(comOpt);
    });
    const fieldInput = await waitFor(() =>
      view.container.querySelector('[data-field-id="field-com-period"]'),
    );
    expect(fieldInput).toBeTruthy();

    // Re-collapse tree (preserving configuration: false) so reveal after guard confirmation is observable.
    fireEvent.click(view.getByTestId('layout-toggle-left'));
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // Stage a draft edit on Com.
    fireEvent.change(fieldInput, { target: { value: '20' } });

    // Trigger Quick Open to Os -> intercepted by unsaved-draft confirmation dialog!
    const triggerQuickOpenOs = async () => {
      await act(async () => {
        fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
      });
      const input = await waitFor(() =>
        view.getByRole('combobox', { name: /quick open|jump|search/i }),
      );
      fireEvent.change(input, { target: { value: '/Ecuc/Os' } });
      const osOpt = await waitFor(() => {
        const match = view
          .getAllByRole('option')
          .find((el) => el.textContent?.includes('/Ecuc/Os'));
        expect(match).toBeTruthy();
        return match;
      });
      await act(async () => {
        fireEvent.click(osOpt);
      });
    };

    await triggerQuickOpenOs();
    const cancelGuardDialog = await waitFor(() => view.getByRole('alertdialog'));
    // While guard dialog is open, object stays on Com and tree must NOT reveal yet.
    expect(view.container.querySelector('[data-object-title="obj-com"]')).toBeTruthy();
    expect(view.container.querySelector('[data-object-title="obj-os"]')).toBeNull();
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // Cancel guard -> stays on Com with draft intact, does NOT switch or reveal tree.
    await act(async () => {
      fireEvent.click(within(cancelGuardDialog).getByRole('button', { name: /cancel/i }));
    });
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(view.container.querySelector('[data-object-title="obj-com"]')).toBeTruthy();
    expect(view.container.querySelector('[data-object-title="obj-os"]')).toBeNull();
    expect(view.container.querySelector('[data-field-id="field-com-period"]')?.value).toBe('20');
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');

    // Trigger Quick Open to Os again -> Discard draft -> truly switches to Os AND reveals tree on wide!
    await triggerQuickOpenOs();
    const discardGuardDialog = await waitFor(() => view.getByRole('alertdialog'));
    await act(async () => {
      fireEvent.click(within(discardGuardDialog).getByRole('button', { name: /discard/i }));
    });
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="obj-os"]')).toBeTruthy(),
    );
    expect(view.container.querySelector('[data-object-title="obj-com"]')).toBeNull();
    await waitFor(() =>
      expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('true'),
    );
    expect(localStorage.getItem(TREE_PREFERENCES_STORAGE_KEY)).toBe(savedPrefs);

    // Repeat on narrow viewport (860px): stage draft on Com, Quick Open Os -> Discard -> switches to Os and stays silent (no backdrop).
    act(() => setViewportWidth(860));
    const frame = view.container.querySelector('.workspace-frame.is-islands');
    await waitFor(() => expect(frame.dataset.treeOverlay).toBe('true'));

    // Navigate back to Com cleanly without drafts, stage draft, then Quick Open Os -> Discard.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    });
    const narrowQuickCom = await waitFor(() =>
      view.getByRole('combobox', { name: /quick open|jump|search/i }),
    );
    fireEvent.change(narrowQuickCom, { target: { value: '/Ecuc/Com' } });
    const narrowComOpt = await waitFor(() => {
      const match = view.getAllByRole('option').find((el) => el.textContent?.includes('/Ecuc/Com'));
      expect(match).toBeTruthy();
      return match;
    });
    await act(async () => {
      fireEvent.click(narrowComOpt);
    });
    const narrowFieldInput = await waitFor(() =>
      view.container.querySelector('[data-field-id="field-com-period"]'),
    );
    expect(view.container.querySelector('[data-object-title="obj-com"]')).toBeTruthy();
    fireEvent.change(narrowFieldInput, { target: { value: '25' } });

    await triggerQuickOpenOs();
    const narrowDiscardDialog = await waitFor(() => view.getByRole('alertdialog'));
    await act(async () => {
      fireEvent.click(within(narrowDiscardDialog).getByRole('button', { name: /discard/i }));
    });
    await waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(view.container.querySelector('[data-object-title="obj-os"]')).toBeTruthy(),
    );
    expect(view.container.querySelector('[data-object-title="obj-com"]')).toBeNull();
    expect(view.queryByTestId('tree-overlay-backdrop')).toBeNull();
    expect(view.getByTestId('layout-toggle-left').getAttribute('aria-pressed')).toBe('false');
  });

  test('11. P2-1 follow-up: "Reveal current object" after an unmatched tree filter clears filter and re-scrolls back to the same object', async () => {
    makeProjectBackend(
      {
        '/projects/alpha/Alpha.autra': { name: 'Alpha', root: '/projects/alpha' },
      },
      {
        extraObjects: () =>
          Array.from({ length: 60 }, (_, idx) => ({
            objectId: `obj-task-${idx}`,
            parentId: 'obj-os',
            sourceId: 'src-ecuc',
            path: `/Ecuc/Os/Task_${idx}`,
            shortName: `Task_${idx}`,
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/Os/OsTask',
            writable: true,
            reason: null,
          })),
      },
    );

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByText('Alpha')).toBeTruthy());
    await act(async () => {
      fireEvent.click(view.getByText('Alpha').closest('button'));
    });
    await waitFor(() => expect(view.getByTestId('left-sidebar-island')).toBeTruthy());

    // Locate Task_50 via Quick Open -> scrolls long tree down and consumes the reveal request.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', ctrlKey: true });
    });
    const paletteInput = await waitFor(() =>
      view.getByRole('combobox', { name: /quick open|jump|search/i }),
    );
    fireEvent.change(paletteInput, { target: { value: 'Task_50' } });
    const taskOption = await waitFor(() => {
      const match = view.getAllByRole('option').find((el) => el.textContent?.includes('Task_50'));
      expect(match).toBeTruthy();
      return match;
    });
    await act(async () => {
      fireEvent.click(taskOption);
    });
    const scroller = await waitFor(() => {
      const el = view.container.querySelector('.project-tree .tree-content');
      expect(el).toBeTruthy();
      expect(el.scrollTop).toBeGreaterThan(0);
      return el;
    });
    const initialScrollTop = scroller.scrollTop;

    // Enter an unmatched query in the tree search box -> empties rows, clamps scroll to 0, shows "Reveal current object".
    const treeSearch = view.container.querySelector('.project-tree .search-field input');
    expect(treeSearch).toBeTruthy();
    fireEvent.change(treeSearch, { target: { value: 'NoMatchingObjectInTree' } });
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(scroller.scrollTop).toBe(0);

    const retainedBanner = await waitFor(() => view.container.querySelector('.filter-retained'));
    expect(retainedBanner).toBeTruthy();
    const revealCurrentBtn = within(retainedBanner).getByRole('button', {
      name: /reveal current object/i,
    });

    // Click "Reveal current object" -> clears filter AND re-scrolls back to Task_50 instead of staying at 0px!
    await act(async () => {
      fireEvent.click(revealCurrentBtn);
    });
    await waitFor(() => {
      expect(treeSearch.value).toBe('');
      expect(view.container.querySelector('.filter-retained')).toBeNull();
      expect(scroller.scrollTop).toBe(initialScrollTop);
      expect(view.container.querySelector('[data-tree-key="obj-task-50"]')).toBeTruthy();
    });
  });
});
