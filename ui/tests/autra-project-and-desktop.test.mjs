// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import {
  classifyDroppedPaths,
  isExternalOpenRequest,
  isProjectManifestPath,
} from '../src/features/project/externalOpen';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { renderDbcExportPreview } from '../src/features/project/ProjectDialogs';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import { previewLanguage, translate, useLocale } from '../src/i18n';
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
  dragDropHandler: null,
  eventListeners: new Map(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event, handler) => {
    native.eventListeners.set(event, handler);
    return () => {
      native.eventListeners.delete(event);
    };
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn(async (handler) => {
      native.dragDropHandler = handler;
      return () => {
        native.dragDropHandler = null;
      };
    }),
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
  previewLanguage('en');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  native.dragDropHandler = null;
  native.eventListeners.clear();
  previewLanguage('system');
});

test('externalOpen classifies .autra, legacy manifests, .dbc, .arxml, and rejects unsupported files', () => {
  expect(isProjectManifestPath('/ws/Gateway/Gateway.autra')).toBe(true);
  expect(isProjectManifestPath('C:\\ws\\Legacy\\workbench-project.json')).toBe(true);
  expect(isProjectManifestPath('/ws/.autra')).toBe(false);
  expect(isProjectManifestPath('/ws/notes.json')).toBe(false);

  expect(classifyDroppedPaths(['/a/bus.dbc', '/a/Chassis.autra'])).toEqual({
    kind: 'project',
    paths: ['/a/Chassis.autra'],
  });
  expect(classifyDroppedPaths(['/a/b1.dbc', '/a/b2.DBC'])).toEqual({
    kind: 'dbc',
    paths: ['/a/b1.dbc', '/a/b2.DBC'],
  });
  expect(classifyDroppedPaths(['/a/base.arxml', '/a/ecuc.ARXML'])).toEqual({
    kind: 'arxml',
    paths: ['/a/base.arxml', '/a/ecuc.ARXML'],
  });
  expect(classifyDroppedPaths(['/a/readme.txt', '/a/setup.exe'])).toBeNull();

  expect(isExternalOpenRequest({ value: null, capabilities: {} })).toBe(false);
  expect(isExternalOpenRequest({ kind: 'project', paths: [] })).toBe(false);
  expect(isExternalOpenRequest({ kind: 'project', paths: ['/a/Demo.autra'] })).toBe(true);
});

test('SourceEntry renders missing badge, prune button, file manager button, and single remove action', () => {
  const validEntry = {
    name: 'ChassisGateway',
    path: '/projects/ChassisGateway/ChassisGateway.autra',
    kind: 'manifest',
    paths: [],
    exists: true,
  };
  const missingEntry = {
    name: 'DeletedLegacy',
    path: '/projects/DeletedLegacy/workbench-project.json',
    kind: 'manifest',
    paths: [],
    exists: false,
  };
  const controller = withCommands(
    mockController({
      capabilities: mockCapabilities({
        language: 'en',
        recentProjects: [validEntry, missingEntry],
      }),
    }),
  );

  const view = render(React.createElement(SourceEntry, { controller, logo: '/logo.png' }));
  expect(view.getByTestId('recent-missing-badge').textContent).toBe('Missing');

  // Missing project open button is disabled; valid project open button works
  const missingRow = view.getByText('DeletedLegacy').closest('button');
  expect(missingRow.disabled).toBe(true);
  const validRow = view.getByText('ChassisGateway').closest('button');
  expect(validRow.disabled).toBe(false);

  // Open in file manager works for valid entry and is disabled for missing entry
  const openValidFolder = view.getByRole('button', {
    name: 'Open ChassisGateway in file manager',
  });
  expect(openValidFolder.disabled).toBe(false);
  fireEvent.click(openValidFolder);
  expect(controller.openInFileManager).toHaveBeenCalledWith(validEntry.path);

  const openMissingFolder = view.getByRole('button', {
    name: 'Open DeletedLegacy in file manager',
  });
  expect(openMissingFolder.disabled).toBe(true);

  // Single remove & prune missing
  fireEvent.click(view.getByRole('button', { name: 'Remove DeletedLegacy from recent projects' }));
  expect(controller.removeRecentProject).toHaveBeenCalledWith(missingEntry);

  fireEvent.click(view.getByTestId('recent-prune-missing'));
  expect(controller.pruneMissingRecentProjects).toHaveBeenCalledTimes(1);
});

test('IntegrationDelivery shows restore defaults and file manager buttons for output, build, and artifact', () => {
  const projectRoot = '/projects/ChassisGateway';
  const controller = withCommands(
    mockController({
      workspace: mockWorkspace({ name: 'ChassisGateway', memberProject: true }),
      capabilities: mockCapabilities({
        language: 'en',
        hasWorkspace: true,
        projectPaths: {
          projectRoot,
          ecuOutputDirectory: '/custom/out',
          buildDirectory: `${projectRoot}/build/linux-x64-controlled-v1`,
          dbcExportDirectory: `${projectRoot}/dbc`,
          defaultEcuOutputDirectory: `${projectRoot}/generated`,
          defaultBuildDirectory: `${projectRoot}/build/linux-x64-controlled-v1`,
          defaultDbcExportDirectory: `${projectRoot}/dbc`,
          hasLocalOverride: true,
        },
      }),
      ecuOutputDirectory: '/custom/out',
      buildDirectory: `${projectRoot}/build/linux-x64-controlled-v1`,
      built: {
        binaryPath: `${projectRoot}/build/linux-x64-controlled-v1/ecu_host`,
        log: 'ok',
      },
    }),
  );

  const view = render(React.createElement(IntegrationDelivery, { controller, active: true }));
  const restoreBtn = view.getByTestId('delivery-restore-defaults');
  expect(restoreBtn.disabled).toBe(false);
  fireEvent.click(restoreBtn);
  expect(controller.restoreDeliveryDefaults).toHaveBeenCalledTimes(1);

  fireEvent.click(view.getByTestId('delivery-open-output-dir'));
  expect(controller.openInFileManager).toHaveBeenCalledWith('/custom/out');

  fireEvent.click(view.getByTestId('delivery-open-build-dir'));
  expect(controller.openInFileManager).toHaveBeenCalledWith(
    `${projectRoot}/build/linux-x64-controlled-v1`,
  );

  fireEvent.click(view.getByTestId('delivery-result-open-fm'));
  expect(controller.openInFileManager).toHaveBeenCalledWith(
    `${projectRoot}/build/linux-x64-controlled-v1/ecu_host`,
  );
});

test('ProjectTree and DBC export preview expose Open in file manager actions', () => {
  const projectRoot = '/projects/ChassisGateway';
  const controller = withCommands(
    mockController({
      workspace: mockWorkspace({ name: 'ChassisGateway' }),
      treeVisible: true,
      treeMode: 'files',
      capabilities: mockCapabilities({
        language: 'en',
        hasWorkspace: true,
        projectPaths: {
          projectRoot,
          ecuOutputDirectory: `${projectRoot}/generated`,
          buildDirectory: `${projectRoot}/build/linux-x64-controlled-v1`,
          dbcExportDirectory: `${projectRoot}/dbc`,
          defaultEcuOutputDirectory: `${projectRoot}/generated`,
          defaultBuildDirectory: `${projectRoot}/build/linux-x64-controlled-v1`,
          defaultDbcExportDirectory: `${projectRoot}/dbc`,
          hasLocalOverride: false,
        },
      }),
      projection: mockProjection({
        sources: [{ sourceId: 'src-1', path: `${projectRoot}/ecuc.arxml`, readonly: false }],
      }),
      dbcExportDirectory: `${projectRoot}/dbc`,
      dbcExportPreview: {
        channels: [
          {
            channelName: 'ChassisCan',
            suggestedFileName: 'ChassisCan.dbc',
            fdEnabled: false,
            frameCount: 1,
            signalCount: 1,
            nominalBitrate: 500000,
            contents: 'VERSION ""\n',
          },
        ],
      },
    }),
  );

  const treeView = render(React.createElement(ProjectTree, { controller }));
  fireEvent.click(treeView.getByTestId('tree-open-project-folder'));
  expect(controller.openInFileManager).toHaveBeenCalledWith(projectRoot);

  // Tree file button preserves its original filename accessible label while sibling button reveals file
  expect(treeView.getByRole('treeitem')).toBeTruthy();
  fireEvent.click(treeView.getByRole('button', { name: 'Show ecuc.arxml in file manager' }));
  expect(controller.openInFileManager).toHaveBeenCalledWith(`${projectRoot}/ecuc.arxml`);

  function DbcExportHost() {
    const locale = useLocale();
    return renderDbcExportPreview(controller, locale, 'ChassisCan', () => {});
  }
  const exportView = render(React.createElement(DbcExportHost));
  fireEvent.click(exportView.getByTestId('dbc-export-open-dir'));
  expect(controller.openInFileManager).toHaveBeenCalledWith(`${projectRoot}/dbc`);
});

test('SettingsPage toggles startup auto-reopen preference', () => {
  const controller = withCommands(
    mockController({
      settingsOpen: true,
      settingsCategory: 'appearance',
      capabilities: mockCapabilities({
        language: 'en',
        autoReopenLastProject: true,
      }),
    }),
  );

  const view = render(React.createElement(SettingsPage, { controller }));
  const checkbox = view.getByRole('checkbox', {
    name: translate('shell.settings.autoReopenLastProject'),
  });
  expect(checkbox.checked).toBe(true);
  fireEvent.click(checkbox);
  expect(controller.configureAutoReopenLastProject).toHaveBeenCalledWith(false);
});

test('App auto-reopens last existing project on startup unless verificationMode or pending launch overrides it', async () => {
  const recent = {
    name: 'ChassisGateway',
    path: '/projects/ChassisGateway/ChassisGateway.autra',
    kind: 'manifest',
    paths: [],
    exists: true,
  };

  function setupAppMocks({ verificationMode, autoReopenLastProject, pendingOpen }) {
    let openedPath = null;
    const makeCaps = () =>
      mockCapabilities({
        language: 'en',
        verificationMode,
        autoReopenLastProject,
        hasWorkspace: Boolean(openedPath),
        recentProjects: [recent],
      });
    native.invoke.mockImplementation(async (cmd, args) => {
      if (cmd === 'workbench_capabilities') return makeCaps();
      if (cmd === 'take_pending_external_open') return pendingOpen;
      if (cmd === 'open_member_project') {
        openedPath = args.path;
        return {
          inputFingerprint: '1:0',
          capabilities: makeCaps(),
          value: mockWorkspace({ name: 'ChassisGateway' }),
        };
      }
      if (cmd === 'project_projection') {
        return {
          inputFingerprint: '1:0',
          capabilities: makeCaps(),
          value: mockProjection(),
        };
      }
      if (cmd === 'inspect_integration') {
        return {
          inputFingerprint: '1:0',
          capabilities: makeCaps(),
          value: { diagnostics: [], description: null },
        };
      }
      return { inputFingerprint: '1:0', capabilities: makeCaps(), value: null };
    });
  }

  // 1. Normal mode with auto-reopen enabled reopens recent[0]
  setupAppMocks({ verificationMode: false, autoReopenLastProject: true, pendingOpen: null });
  render(React.createElement(App));
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith('open_member_project', {
      path: recent.path,
      fingerprint: '1:0',
    }),
  );
  cleanup();
  native.invoke.mockReset();

  // 2. verificationMode skips auto-reopen cleanly
  setupAppMocks({ verificationMode: true, autoReopenLastProject: true, pendingOpen: null });
  render(React.createElement(App));
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('take_pending_external_open'));
  expect(native.invoke).not.toHaveBeenCalledWith('open_member_project', expect.anything());
  cleanup();
  native.invoke.mockReset();

  // 3. Pending external CLI launch takes priority over auto-reopen
  setupAppMocks({
    verificationMode: false,
    autoReopenLastProject: true,
    pendingOpen: { kind: 'project', paths: ['/cli/OpenedFromOs.autra'] },
  });
  const view = render(React.createElement(App));
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith('open_member_project', {
      path: '/cli/OpenedFromOs.autra',
      fingerprint: '1:0',
    }),
  );

  // 4. Native drag-and-drop shows overlay on enter and warns on unsupported drop
  await waitFor(() => expect(native.dragDropHandler).toBeTypeOf('function'));
  await act(async () => {
    native.dragDropHandler({ payload: { type: 'enter', paths: ['/tmp/notes.txt'] } });
  });
  expect(view.getByTestId('drop-overlay')).toBeTruthy();

  await act(async () => {
    native.dragDropHandler({ payload: { type: 'drop', paths: ['/tmp/notes.txt'] } });
  });
  expect(view.queryByTestId('drop-overlay')).toBeNull();
  expect(within(document.body).getByText(translate('shell.drop.unsupported'))).toBeTruthy();
}, 15_000);
