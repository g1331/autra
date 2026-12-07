// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { useWorkbench } from '../src/app/useWorkbench';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  confirm: vi.fn(),
  setTitle: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setTitle: native.setTitle }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: native.confirm }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  previewLanguage('system');
});

const rawDbc = String.raw`\\?\C:\dbc\chassis.dbc`;
const rawProjectDir = String.raw`\\?\C:\work\BodyEcuProject`;
const rawExportDir = String.raw`\\?\C:\work\dbc_out`;

const baseCapabilities = {
  fingerprint: 'fp-1',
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
  ruleSetIdentity: null,
  ruleError: null,
  ruleCoverage: [],
  definitionFingerprint: 'defs-1',
  appearance: 'system',
  language: 'en',
  actions: ['open', 'create', 'edit', 'save'].map((action) => ({
    action,
    available: true,
    reason: null,
  })),
  verificationMode: false,
};

const inspectionWithUnsupported = {
  nodes: ['BodyEcu', 'Gateway'],
  selectedEcuNode: 'BodyEcu',
  ecuTxPeriodMs: 20,
  channels: [
    {
      channelName: 'chassis',
      sourceId: 'dbc:channel:chassis',
      fileName: 'chassis.dbc',
      nominalBitrate: 500000,
      fdEnabled: true,
      dataBitrate: 2000000,
      nodes: ['BodyEcu', 'Gateway'],
      totalMessages: 2,
      rxMessages: 1,
      txMessages: 1,
      rxSignals: 1,
      txSignals: 1,
      messages: [],
    },
  ],
  totalMessages: 2,
  totalSignals: 3,
  rxMessages: 1,
  txMessages: 1,
  rxSignals: 1,
  txSignals: 1,
  unsupportedItems: [
    {
      severity: 'warning',
      code: 'floatSignal',
      channel: 'chassis',
      messageName: 'SensorFrame',
      signalName: 'TempFloat',
      message: {
        key: 'backend.dbc.finding.float_signal',
        params: { message: 'SensorFrame', signal: 'TempFloat' },
      },
    },
  ],
  conflicts: [],
  canImport: true,
};

const dbcProjectPreview = {
  request: {
    directory: rawProjectDir,
    name: 'BodyEcuApp',
    ecuNode: 'BodyEcu',
    channels: [{ channelName: 'chassis', path: rawDbc }],
  },
  inspection: inspectionWithUnsupported,
  project: {
    directory: rawProjectDir,
    name: 'BodyEcuApp',
    templateId: 'dbc-import',
    files: [
      { path: 'extract.arxml', contents: '<AUTOSAR />' },
      { path: 'workbench-project.json', contents: '{}' },
    ],
    acceptedExtensionDefinitions: [],
  },
};

const createdWorkspace = {
  integrationCandidate: true,
  applicationInitialized: false,
  name: 'BodyEcuApp',
  dirty: false,
  files: [],
  issues: [],
};

const exportBundle = {
  ecuName: 'BodyEcuApp',
  channels: [
    {
      channelName: 'chassis',
      suggestedFileName: 'chassis.dbc',
      nominalBitrate: 500000,
      fdEnabled: true,
      frameCount: 2,
      signalCount: 2,
      contents: 'VERSION ""\nBU_: BodyEcu Gateway\n',
    },
  ],
};

test('DBC import flow inspects files, shows unsupported notices, previews ARXML, and creates project', async () => {
  previewLanguage('en');
  let opened = false;
  const reply = (value) => ({
    value,
    capabilities: { ...baseCapabilities, hasWorkspace: opened },
    inputFingerprint: 'fp-1',
  });

  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return { ...baseCapabilities, hasWorkspace: opened };
    if (command === 'inspect_dbc_import') return reply(inspectionWithUnsupported);
    if (command === 'preview_dbc_project_creation') return reply(dbcProjectPreview);
    if (command === 'create_dbc_project_previewed') {
      opened = true;
      return reply(createdWorkspace);
    }
    if (command === 'project_projection') {
      return reply({
        workspaceEpoch: 'e1',
        inputFingerprint: 'fp-1',
        definitionFingerprint: 'defs-1',
        projectPath: rawProjectDir,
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
        description: { component: { periodMs: 20 }, signals: [] },
      });
    }
    if (command === 'preview_export_dbc') return reply(exportBundle);
    if (command === 'export_dbc_to_directory') {
      return reply({
        directory: rawExportDir,
        files: [
          {
            channelName: 'chassis',
            path: String.raw`${rawExportDir}\chassis.dbc`,
            frameCount: 2,
            signalCount: 2,
          },
        ],
      });
    }
    throw new Error(`Unexpected command: ${command}`);
  });

  let controller;
  function Harness() {
    controller = useWorkbench();
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(SourceEntry, { controller, logo: '' }),
      React.createElement(PreviewDialogs, { controller }),
    );
  }

  const view = render(React.createElement(Harness));
  await waitFor(() => expect(controller.capabilities).not.toBeNull());

  // Switch to Import DBC tab
  fireEvent.click(view.getByRole('button', { name: translate('action.importDbc') }));

  // Choose DBC file -> auto-inspects and displays path without \\?\ prefix
  native.open.mockResolvedValueOnce([rawDbc]);
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: translate('action.chooseDbc') }));
  });
  await waitFor(() => expect(controller.dbcInspection).not.toBeNull());
  expect(view.getAllByText(String.raw`C:\dbc\chassis.dbc`).length).toBeGreaterThan(0);
  expect(view.getByText('CAN FD')).toBeTruthy();
  expect(view.getByText(/TempFloat/)).toBeTruthy();

  // Fill project name and directory
  fireEvent.change(view.getByLabelText(translate('editor.source.name')), {
    target: { value: 'BodyEcuApp' },
  });
  native.open.mockResolvedValueOnce(rawProjectDir);
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: translate('action.browse') }));
  });

  // Preview DBC project creation
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: translate('editor.source.previewFiles') }));
  });
  await waitFor(() => expect(controller.projectPreview).not.toBeNull());

  const previewDialog = within(view.getByRole('dialog'));
  expect(previewDialog.getByText(translate('workflow.project.dbcCreateTitle'))).toBeTruthy();

  // Confirm creation
  await act(async () => {
    fireEvent.click(previewDialog.getByRole('button', { name: translate('action.confirmCreate') }));
  });
  await waitFor(() => expect(controller.workspace?.name).toBe('BodyEcuApp'));
  expect(native.invoke).toHaveBeenCalledWith('create_dbc_project_previewed', {
    preview: dbcProjectPreview,
    fingerprint: 'fp-1',
  });

  // Trigger Export DBC command and verify preview + raw directory pass-through
  const exportCmd = controller.commands.find((cmd) => cmd.id === 'export-dbc');
  expect(exportCmd.reason).toBe('');
  await act(async () => {
    await exportCmd.run();
  });
  await waitFor(() => expect(controller.dbcExportPreview).not.toBeNull());

  const exportDialog = within(view.getByRole('dialog'));
  expect(exportDialog.getByText('chassis.dbc (CAN FD)')).toBeTruthy();
  expect(
    exportDialog.getByLabelText(translate('workflow.dbc.exportSnapshot')).textContent,
  ).toContain('BU_: BodyEcu Gateway');

  native.open.mockResolvedValueOnce(rawExportDir);
  await act(async () => {
    fireEvent.click(exportDialog.getByRole('button', { name: translate('action.browse') }));
  });
  expect(exportDialog.getByLabelText(translate('workflow.dbc.exportDirectory')).value).toBe(
    String.raw`C:\work\dbc_out`,
  );

  await act(async () => {
    fireEvent.click(exportDialog.getByRole('button', { name: translate('action.confirmExport') }));
  });
  await waitFor(() => expect(controller.dbcExportPreview).toBeNull());
  expect(native.invoke).toHaveBeenCalledWith('export_dbc_to_directory', {
    directory: rawExportDir,
    fingerprint: 'fp-1',
  });
});
