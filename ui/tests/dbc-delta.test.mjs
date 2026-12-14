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
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { useWorkbench } from '../src/app/useWorkbench';
import { workbenchCommands } from '../src/app/commands';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { previewLanguage, translate } from '../src/i18n';
import { actionResources } from '../src/i18n/actions';
import { editorResources } from '../src/i18n/editors';
import { workflowResources } from '../src/i18n/workflow';
import { initialState, mockCapabilities } from './support/workbench-state.mjs';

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

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
});

const SAMPLE_CHANNELS = [
  {
    channelName: 'ChassisCan',
    clusterShortName: 'ChassisCan',
    clusterPath: '/Extract/ChassisCan',
    nominalBitrate: 500000,
    fdEnabled: false,
    frameCount: 2,
    signalCount: 4,
    defaultEcuNode: 'BodyEcu',
  },
  {
    channelName: 'PowertrainFd',
    clusterShortName: 'PowertrainFd',
    clusterPath: '/Extract/PowertrainFd',
    nominalBitrate: 500000,
    fdEnabled: true,
    frameCount: 2,
    signalCount: 6,
    defaultEcuNode: 'BodyEcu',
  },
];

function makeDeltaPreview({
  blocking = false,
  hasChanges = true,
  targetChannel = 'ChassisCan',
  clusterPath = '/Extract/ChassisCan',
  dbcPath = '/tmp/chassis_v2.dbc',
  ecuNode = 'BodyEcu',
  revision = 'delta-rev-1',
} = {}) {
  return {
    revision,
    targetChannel,
    clusterShortName: targetChannel,
    clusterPath,
    dbcPath,
    ecuNode,
    availableEcuNodes: ['BodyEcu', 'Gateway', 'SensorNode'],
    dbcFileName: 'chassis_v2.dbc',
    stats: hasChanges
      ? {
          addedMessages: 1,
          modifiedMessages: 1,
          removedMessages: 1,
          addedSignals: 2,
          modifiedSignals: 1,
          removedSignals: 1,
          unchangedMessages: 0,
          unchangedSignals: 1,
        }
      : {
          addedMessages: 0,
          modifiedMessages: 0,
          removedMessages: 0,
          addedSignals: 0,
          modifiedSignals: 0,
          removedSignals: 0,
          unchangedMessages: 2,
          unchangedSignals: 4,
        },
    hasChanges,
    canApply: hasChanges && !blocking,
    messages: hasChanges
      ? [
          {
            kind: 'modified',
            name: 'VehicleSpeed',
            previousName: null,
            canId: 256,
            extended: false,
            fd: false,
            dlc: 8,
            direction: 'rx',
            fields: [],
            signals: [
              {
                kind: 'modified',
                name: 'SpeedKph',
                previousName: null,
                direction: 'rx',
                startBit: 0,
                bitLength: 12,
                fields: [
                  { field: 'bitLength', before: '16', after: '12' },
                  { field: 'factor', before: '0.1', after: '0.05' },
                ],
              },
            ],
          },
          {
            kind: 'added',
            name: 'BrakeStatus',
            previousName: null,
            canId: 288,
            extended: false,
            fd: false,
            dlc: 8,
            direction: 'rx',
            fields: [],
            signals: [
              {
                kind: 'added',
                name: 'BrakePedalPct',
                previousName: null,
                direction: 'rx',
                startBit: 0,
                bitLength: 8,
                fields: [],
              },
            ],
          },
          {
            kind: 'removed',
            name: 'LegacyStatus',
            previousName: null,
            canId: 512,
            extended: true,
            fd: false,
            dlc: 8,
            direction: 'tx',
            fields: [],
            signals: [
              {
                kind: 'removed',
                name: 'LegacyFlag',
                previousName: null,
                direction: 'tx',
                startBit: 0,
                bitLength: 8,
                fields: [],
              },
            ],
          },
        ]
      : [],
    referenceImpacts: blocking
      ? [
          {
            category: 'diagnostic',
            targetName: 'LegacyStatus',
            targetPath: '/Configuration/Com/Config/LegacyFlag',
            referencingPath: '/Configuration/Dcm/DidLegacyFlag',
            referencingFile: 'ecuc.arxml',
            blocking: true,
            reason:
              '删除 LegacyStatus 将使诊断配置 /Configuration/Dcm/DidLegacyFlag 产生悬空引用。',
          },
        ]
      : [],
    conflicts: [],
    unsupportedItems: [],
    preserved: {
      otherChannels: ['PowertrainFd'],
      preservedModules: ['Dcm', 'Dem', 'Os', 'CanTp'],
      diagnosticFrames: ['DiagRequestFrame (0x700)', 'DiagResponseFrame (0x708)'],
    },
    files: [
      {
        path: '/proj/extract.arxml',
        changed: hasChanges,
        before:
          '<I-SIGNAL>\n  <SHORT-NAME>SpeedKphSignal</SHORT-NAME>\n  <LENGTH>16</LENGTH>\n</I-SIGNAL>\n',
        after: hasChanges
          ? '<I-SIGNAL>\n  <SHORT-NAME>SpeedKphSignal</SHORT-NAME>\n  <LENGTH>12</LENGTH>\n</I-SIGNAL>\n'
          : '<I-SIGNAL>\n  <SHORT-NAME>SpeedKphSignal</SHORT-NAME>\n  <LENGTH>16</LENGTH>\n</I-SIGNAL>\n',
      },
      {
        path: '/proj/bsw.arxml',
        changed: false,
        before: '<AUTOSAR/>',
        after: '<AUTOSAR/>',
      },
    ],
  };
}

function makeDialogController(overrides = {}) {
  return {
    ...initialState(),
    native: true,
    busy: null,
    notice: null,
    cancelOperation: vi.fn(),
    resolveGuard: vi.fn(),
    resolveCatalogConfirmation: vi.fn(),
    cancelChangePreview: vi.fn(),
    applyChanges: vi.fn(),
    setProjectPreview: vi.fn(),
    setDbcProjectPreview: vi.fn(),
    confirmProjectPreview: vi.fn(),
    setDbcExportPreview: vi.fn(),
    setDbcExportDirectory: vi.fn(),
    confirmExportDbc: vi.fn(),
    setApplicationPreview: vi.fn(),
    initializeApplicationPreviewed: vi.fn(),
    cancelSavePreview: vi.fn(),
    confirmSave: vi.fn(),
    saveIntegration: vi.fn(),
    setPreviewPath: vi.fn(),
    setIntegrationPreviewPath: vi.fn(),
    setGenerationPreview: vi.fn(),
    setGenerationPreviewPath: vi.fn(),
    generateEcu: vi.fn(),
    setHandoffImportOpen: vi.fn(),
    setHandoffImportDestination: vi.fn(),
    chooseDbcDeltaFile: vi.fn(),
    closeDbcDeltaUpdate: vi.fn(),
    confirmDbcDeltaUpdate: vi.fn(),
    previewDbcDeltaUpdate: vi.fn(),
    chooseDbcAddFile: vi.fn(),
    confirmDbcChannelAddition: vi.fn(),
    previewDbcChannelAddition: vi.fn(),
    setDbcDialogMode: vi.fn(),
    setDbcDeltaDiffPath: vi.fn(),
    setDbcDeltaEcuNode: vi.fn(),
    setDbcDeltaPath: vi.fn(),
    setDbcDeltaTargetChannel: vi.fn(),
    setDbcAddPath: vi.fn(),
    setDbcAddChannelName: vi.fn(),
    setDbcAddEcuNode: vi.fn(),
    setDbcAddFdMode: vi.fn(),
    setDbcAddNominalBitrate: vi.fn(),
    setDbcAddDataBitrate: vi.fn(),
    setDbcAddDiffPath: vi.fn(),
    dbcDeltaOpen: true,
    dbcDialogMode: 'delta',
    dbcDeltaChannels: SAMPLE_CHANNELS,
    dbcDeltaTargetChannel: '/Extract/ChassisCan',
    dbcDeltaPath: '/tmp/chassis_v2.dbc',
    dbcDeltaEcuNode: 'BodyEcu',
    dbcDeltaPreview: makeDeltaPreview(),
    dbcDeltaPreviewInputs: {
      targetChannel: '/Extract/ChassisCan',
      dbcPath: '/tmp/chassis_v2.dbc',
      ecuNode: 'BodyEcu',
    },
    dbcDeltaDiffPath: '/proj/extract.arxml',
    ...overrides,
  };
}

beforeAll(async () => {
  await import('../src/features/project/DbcDeltaDialog');
});

test('DbcDeltaDialog renders structured change summary, preserved items, red/green ARXML diff, and uses zero native <select>', async () => {
  const controller = makeDialogController();
  render(React.createElement(PreviewDialogs, { controller }));

  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });
  expect(dialog.querySelectorAll('select').length).toBe(0);

  expect(within(dialog).getByTestId('dbc-delta-msg-VehicleSpeed').textContent).toContain(
    'SpeedKph',
  );
  expect(within(dialog).getByTestId('dbc-delta-msg-VehicleSpeed').textContent).toContain('16');
  expect(within(dialog).getByTestId('dbc-delta-msg-VehicleSpeed').textContent).toContain('12');
  expect(within(dialog).getByTestId('dbc-delta-msg-BrakeStatus').textContent).toContain(
    'BrakePedalPct',
  );
  expect(within(dialog).getByTestId('dbc-delta-msg-LegacyStatus')).not.toBeNull();
  expect(within(dialog).getByTestId('dbc-delta-preserved').textContent).toContain('Dcm');
  expect(within(dialog).getByTestId('dbc-delta-preserved').textContent).toContain('PowertrainFd');

  // Switch to unified GitDiffViewer red/green ARXML diff tab
  fireEvent.click(within(dialog).getByTestId('dbc-delta-tab-diff'));
  const diffViewer = within(dialog).getByTestId('git-diff-viewer');
  expect(diffViewer.textContent).toContain('extract.arxml');
  expect(diffViewer.textContent).toContain('<LENGTH>16</LENGTH>');
  expect(diffViewer.textContent).toContain('<LENGTH>12</LENGTH>');

  const confirmBtn = within(dialog).getByTestId('dbc-delta-confirm-btn');
  expect(confirmBtn.disabled).toBe(false);
  fireEvent.click(confirmBtn);
  expect(controller.confirmDbcDeltaUpdate).toHaveBeenCalledTimes(1);
});

test('DbcDeltaDialog displays blocking reference impacts and disables confirm merge button', async () => {
  const controller = makeDialogController({
    dbcDeltaPreview: makeDeltaPreview({ blocking: true }),
  });
  render(React.createElement(PreviewDialogs, { controller }));

  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });
  expect(within(dialog).getByTestId('dbc-delta-blocking-banner')).not.toBeNull();
  const impacts = within(dialog).getByTestId('dbc-delta-ref-impacts');
  expect(impacts.textContent).toContain('/Configuration/Dcm/DidLegacyFlag');
  expect(impacts.textContent).toContain('/Configuration/Com/Config/LegacyFlag');

  const confirmBtn = within(dialog).getByTestId('dbc-delta-confirm-btn');
  expect(confirmBtn.disabled).toBe(true);
});

test('DbcDeltaDialog shows no-op state and disables confirm when updated DBC is semantically equivalent', async () => {
  const controller = makeDialogController({
    dbcDeltaPreview: makeDeltaPreview({ hasChanges: false }),
  });
  render(React.createElement(PreviewDialogs, { controller }));

  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });
  expect(within(dialog).getByTestId('dbc-delta-noop')).not.toBeNull();
  expect(within(dialog).getByTestId('dbc-delta-confirm-btn').disabled).toBe(true);
});

test('CommunicationView and File menu command expose Delta Update DBC entry points', () => {
  const openDbcDeltaUpdate = vi.fn();
  const base = {
    ...initialState(),
    native: true,
    disabled: false,
    unapplied: false,
    actionReason: () => '',
    workspace: {
      name: 'BodyEcuApp',
      dirty: false,
      files: [],
      issues: [],
      integrationCandidate: true,
      applicationInitialized: false,
    },
    projection: {
      workspaceEpoch: 'epoch-1',
      inputFingerprint: 'fp-0',
      definitionFingerprint: 'def-1',
      projectPath: '/proj/BodyEcuApp.autra',
      dirty: false,
      sources: [],
      objects: [],
      fields: [],
      references: [],
      validation: [],
      capabilities: [],
      extensionDefinitions: [],
      creationTemplates: [],
    },
    openDbcDeltaUpdate,
    previewExportDbc: vi.fn(),
    openDocument: vi.fn(),
    selectObject: vi.fn(),
    setCommFocus: vi.fn(),
    stageChange: vi.fn(),
    discardChanges: vi.fn(),
    applyField: vi.fn(),
  };

  // 1. File menu command wiring
  const commands = workbenchCommands(base);
  const deltaCmd = commands.find((cmd) => cmd.id === 'dbc-delta-update');
  expect(deltaCmd).toBeDefined();
  expect(deltaCmd.menu).toBe('file');
  expect(deltaCmd.reason).toBe('');
  deltaCmd.run();
  expect(openDbcDeltaUpdate).toHaveBeenCalledTimes(1);

  // 2. CommunicationView header action button
  const view = render(React.createElement(CommunicationView, { controller: base }));
  const btn = view.getByTestId('comm-dbc-delta-btn');
  expect(btn.disabled).toBe(false);
  fireEvent.click(btn);
  expect(openDbcDeltaUpdate).toHaveBeenCalledTimes(2);
});

test('useWorkbench DBC delta merge refreshes workspace/projection and integrates cleanly with undo/redo', async () => {
  let revision = 0;
  let dirty = false;
  let canUndo = false;
  let canRedo = false;
  const preview = makeDeltaPreview();

  const fp = () => `fp-${revision}`;
  const wsView = () => ({
    integrationCandidate: true,
    applicationInitialized: false,
    name: 'BodyEcuApp',
    files: [{ path: '/proj/extract.arxml', readonly: true, retainedCount: 12 }],
    issues: [],
    dirty,
  });
  const proj = () => ({
    workspaceEpoch: 'epoch-1',
    inputFingerprint: fp(),
    definitionFingerprint: 'def-1',
    projectPath: '/proj/BodyEcuApp.autra',
    dirty,
    sources: [{ sourceId: 'src-extract', path: '/proj/extract.arxml', sha256: `h-${revision}` }],
    objects: [],
    fields: [],
    references: [],
    validation: [],
    capabilities: [],
    extensionDefinitions: [],
    creationTemplates: [],
  });
  const caps = () =>
    mockCapabilities({
      fingerprint: fp(),
      hasWorkspace: true,
      canUndo,
      canRedo,
      undoLabel: canUndo ? '应用 DBC 差量更新' : null,
      redoLabel: canRedo ? '应用 DBC 差量更新' : null,
    });
  const reply = (value, requestedFp) => ({
    value,
    capabilities: caps(),
    inputFingerprint: requestedFp ?? fp(),
  });

  native.invoke.mockImplementation(async (command, args) => {
    const reqFp = args?.fingerprint;
    switch (command) {
      case 'workbench_capabilities':
        return caps();
      case 'open_project':
        return reply(wsView(), reqFp);
      case 'project_projection':
        return reply(proj(), reqFp);
      case 'inspect_integration':
        return reply({ description: null, diagnostics: [], layers: null }, reqFp);
      case 'list_dbc_channels':
        return reply(SAMPLE_CHANNELS, reqFp);
      case 'preview_dbc_delta_update':
        return reply(preview, reqFp);
      case 'apply_dbc_delta_update':
        expect(args?.revision).toBe('delta-rev-1');
        revision += 1;
        dirty = true;
        canUndo = true;
        canRedo = false;
        return reply(
          {
            workspace: wsView(),
            projection: proj(),
            stats: preview.stats,
            changedFiles: 1,
          },
          reqFp,
        );
      case 'undo_workspace':
        revision += 1;
        dirty = false;
        canUndo = false;
        canRedo = true;
        return reply(
          {
            workspace: wsView(),
            projection: proj(),
            label: '应用 DBC 差量更新',
          },
          reqFp,
        );
      case 'redo_workspace':
        revision += 1;
        dirty = true;
        canUndo = true;
        canRedo = false;
        return reply(
          {
            workspace: wsView(),
            projection: proj(),
            label: '应用 DBC 差量更新',
          },
          reqFp,
        );
      default:
        return reply(null, reqFp);
    }
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // Open project
  act(() => result.current.setImportPaths(['/proj/extract.arxml']));
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.workspace?.name).toBe('BodyEcuApp'));

  // Open DBC delta modal -> loads channels and binds canonical clusterPath
  await act(async () => {
    await result.current.openDbcDeltaUpdate('ChassisCan');
  });
  expect(result.current.dbcDeltaOpen).toBe(true);
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/ChassisCan');
  expect(result.current.dbcDeltaChannels.length).toBe(2);

  // Preview delta update
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({ dbcPath: '/tmp/chassis_v2.dbc' });
  });
  expect(result.current.dbcDeltaPreview?.revision).toBe('delta-rev-1');

  // Confirm merge -> workspace becomes dirty, canUndo becomes true, modal closes
  await act(async () => {
    await result.current.confirmDbcDeltaUpdate();
  });
  expect(result.current.dbcDeltaOpen).toBe(false);
  expect(result.current.workspace?.dirty).toBe(true);
  expect(result.current.canUndo).toBe(true);
  expect(result.current.canRedo).toBe(false);

  // Undo -> restores clean state
  await act(async () => {
    await result.current.undoWorkspace();
  });
  expect(result.current.workspace?.dirty).toBe(false);
  expect(result.current.canUndo).toBe(false);
  expect(result.current.canRedo).toBe(true);

  // Redo -> restores merged state
  await act(async () => {
    await result.current.redoWorkspace();
  });
  expect(result.current.workspace?.dirty).toBe(true);
  expect(result.current.canUndo).toBe(true);
  expect(result.current.canRedo).toBe(false);
});

test('stale DBC delta preview clears on channel/path/ECU change or failed preview and blocks Confirm on mismatch', async () => {
  const previewA = makeDeltaPreview({
    targetChannel: 'ChassisCan',
    clusterPath: '/Extract/ChassisCan',
    dbcPath: '/tmp/chassis_v2.dbc',
    ecuNode: 'BodyEcu',
    revision: 'rev-A',
  });
  let failNextPreview = false;

  const caps = () =>
    mockCapabilities({
      fingerprint: 'fp-1',
      hasWorkspace: true,
    });
  const reply = (value, requestedFp) => ({
    value,
    capabilities: caps(),
    inputFingerprint: requestedFp ?? 'fp-1',
  });

  const applyCalls = [];
  native.invoke.mockImplementation(async (command, args) => {
    const reqFp = args?.fingerprint;
    switch (command) {
      case 'workbench_capabilities':
        return caps();
      case 'open_project':
        return reply(
          {
            integrationCandidate: true,
            applicationInitialized: false,
            name: 'BodyEcuApp',
            files: [{ path: '/proj/extract.arxml', readonly: true, retainedCount: 12 }],
            issues: [],
            dirty: false,
          },
          reqFp,
        );
      case 'project_projection':
        return reply(
          {
            workspaceEpoch: 'epoch-1',
            inputFingerprint: 'fp-1',
            definitionFingerprint: 'def-1',
            projectPath: '/proj/BodyEcuApp.autra',
            dirty: false,
            sources: [{ sourceId: 'src-extract', path: '/proj/extract.arxml', sha256: 'h-0' }],
            objects: [],
            fields: [],
            references: [],
            validation: [],
            capabilities: [],
            extensionDefinitions: [],
            creationTemplates: [],
          },
          reqFp,
        );
      case 'inspect_integration':
        return reply({ description: null, diagnostics: [], layers: null }, reqFp);
      case 'list_dbc_channels':
        return reply(SAMPLE_CHANNELS, reqFp);
      case 'preview_dbc_delta_update':
        if (failNextPreview) {
          throw new Error('Canceled or failed preview for Channel B');
        }
        return reply(previewA, reqFp);
      case 'apply_dbc_delta_update':
        applyCalls.push(args);
        return reply(null, reqFp);
      default:
        return reply(null, reqFp);
    }
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  act(() => result.current.setImportPaths(['/proj/extract.arxml']));
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.workspace?.name).toBe('BodyEcuApp'));

  await act(async () => {
    await result.current.openDbcDeltaUpdate('/Extract/ChassisCan');
  });
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({ dbcPath: '/tmp/chassis_v2.dbc' });
  });
  expect(result.current.dbcDeltaPreview?.revision).toBe('rev-A');

  // Changing target channel clears stale preview immediately
  act(() => result.current.setDbcDeltaTargetChannel('/Extract/PowertrainFd'));
  expect(result.current.dbcDeltaPreview).toBeNull();
  expect(result.current.dbcDeltaPreviewInputs).toBeNull();

  // Re-preview Channel A, then changing path clears stale preview
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({
      targetChannel: '/Extract/ChassisCan',
      dbcPath: '/tmp/chassis_v2.dbc',
    });
  });
  expect(result.current.dbcDeltaPreview?.revision).toBe('rev-A');
  act(() => result.current.setDbcDeltaPath('/tmp/other.dbc'));
  expect(result.current.dbcDeltaPreview).toBeNull();

  // Re-preview Channel A, then changing ECU node clears stale preview
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({
      targetChannel: '/Extract/ChassisCan',
      dbcPath: '/tmp/chassis_v2.dbc',
    });
  });
  expect(result.current.dbcDeltaPreview?.revision).toBe('rev-A');
  act(() => result.current.setDbcDeltaEcuNode('Gateway'));
  expect(result.current.dbcDeltaPreview).toBeNull();

  // Re-preview Channel A, then trigger a failing/canceled preview for Channel B:
  // stale Channel A preview MUST NOT remain armed and Confirm must be a no-op!
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({
      targetChannel: '/Extract/ChassisCan',
      dbcPath: '/tmp/chassis_v2.dbc',
      ecuNode: 'BodyEcu',
    });
  });
  expect(result.current.dbcDeltaPreview?.revision).toBe('rev-A');
  failNextPreview = true;
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({
      targetChannel: '/Extract/PowertrainFd',
      dbcPath: '/tmp/chassis_v2.dbc',
    });
  });
  expect(result.current.dbcDeltaPreview).toBeNull();
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/PowertrainFd');
  await act(async () => {
    await result.current.confirmDbcDeltaUpdate();
  });
  expect(applyCalls).toHaveLength(0);

  // Dialog component itself also disables Confirm if inputs diverge from preview metadata
  const mismatchedController = makeDialogController({
    dbcDeltaTargetChannel: '/Extract/PowertrainFd',
    dbcDeltaPreview: previewA,
    dbcDeltaPreviewInputs: null,
  });
  const view = render(React.createElement(PreviewDialogs, { controller: mismatchedController }));
  expect((await view.findByTestId('dbc-delta-confirm-btn')).disabled).toBe(true);
});

test('confirmDbcDeltaUpdate reloads active ARXML source tab text after merge', async () => {
  const preview = makeDeltaPreview();
  let revision = 0;
  const fp = () => `fp-${revision}`;
  const readSourceCalls = [];

  const caps = () =>
    mockCapabilities({
      fingerprint: fp(),
      hasWorkspace: true,
    });
  const reply = (value, requestedFp) => ({
    value,
    capabilities: caps(),
    inputFingerprint: requestedFp ?? fp(),
  });
  const wsView = (dirty = false) => ({
    integrationCandidate: true,
    applicationInitialized: false,
    name: 'BodyEcuApp',
    files: [{ path: '/proj/extract.arxml', readonly: true, retainedCount: 12 }],
    issues: [],
    dirty,
  });
  const proj = (dirty = false) => ({
    workspaceEpoch: 'epoch-1',
    inputFingerprint: fp(),
    definitionFingerprint: 'def-1',
    projectPath: '/proj/BodyEcuApp.autra',
    dirty,
    sources: [{ sourceId: 'src-extract', path: '/proj/extract.arxml', sha256: `h-${revision}` }],
    objects: [],
    fields: [],
    references: [],
    validation: [],
    capabilities: [],
    extensionDefinitions: [],
    creationTemplates: [],
  });

  native.invoke.mockImplementation(async (command, args) => {
    const reqFp = args?.fingerprint;
    switch (command) {
      case 'workbench_capabilities':
        return caps();
      case 'open_project':
        return reply(wsView(false), reqFp);
      case 'project_projection':
        return reply(proj(false), reqFp);
      case 'inspect_integration':
        return reply({ description: null, diagnostics: [], layers: null }, reqFp);
      case 'read_project_source':
        readSourceCalls.push(args?.sourceId);
        return reply(
          revision === 0 ? '<AUTOSAR>OLD</AUTOSAR>' : '<AUTOSAR>MERGED</AUTOSAR>',
          reqFp,
        );
      case 'list_dbc_channels':
        return reply(SAMPLE_CHANNELS, reqFp);
      case 'preview_dbc_delta_update':
        return reply(preview, reqFp);
      case 'apply_dbc_delta_update':
        expect(args?.request?.targetChannel).toBe('/Extract/ChassisCan');
        revision += 1;
        return reply(
          {
            workspace: wsView(true),
            projection: proj(true),
            stats: preview.stats,
            changedFiles: 1,
          },
          reqFp,
        );
      default:
        return reply(null, reqFp);
    }
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  act(() => result.current.setImportPaths(['/proj/extract.arxml']));
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.workspace?.name).toBe('BodyEcuApp'));

  // Open an ARXML source tab and confirm initial content loads
  await act(async () => {
    await result.current.readSource('src-extract');
  });
  expect(result.current.activeDocument).toEqual({ kind: 'source', sourceId: 'src-extract' });
  expect(result.current.sourceText).toBe('<AUTOSAR>OLD</AUTOSAR>');

  // Run DBC delta preview & confirm merge
  await act(async () => {
    await result.current.openDbcDeltaUpdate('/Extract/ChassisCan');
  });
  await act(async () => {
    await result.current.previewDbcDeltaUpdate({ dbcPath: '/tmp/chassis_v2.dbc' });
  });
  await act(async () => {
    await result.current.confirmDbcDeltaUpdate();
  });

  // Active ARXML source tab must be re-read with the post-merge text, NOT left blanked
  expect(result.current.sourceText).toBe('<AUTOSAR>MERGED</AUTOSAR>');
  expect(readSourceCalls).toEqual(['src-extract', 'src-extract']);
});

test('DbcDeltaDialog disambiguates duplicate channel names by clusterPath', async () => {
  const duplicateChannels = [
    {
      channelName: 'CanBus',
      clusterShortName: 'CanBus',
      clusterPath: '/PkgA/CanBus',
      nominalBitrate: 500000,
      fdEnabled: false,
      frameCount: 2,
      signalCount: 4,
      defaultEcuNode: 'BodyEcu',
    },
    {
      channelName: 'CanBus',
      clusterShortName: 'CanBus',
      clusterPath: '/PkgB/CanBus',
      nominalBitrate: 500000,
      fdEnabled: true,
      frameCount: 1,
      signalCount: 2,
      defaultEcuNode: 'BodyEcu',
    },
  ];
  const controller = makeDialogController({
    dbcDeltaChannels: duplicateChannels,
    dbcDeltaTargetChannel: '/PkgB/CanBus',
    dbcDeltaPreview: makeDeltaPreview({
      targetChannel: 'CanBus',
      clusterPath: '/PkgB/CanBus',
    }),
    dbcDeltaPreviewInputs: {
      targetChannel: '/PkgB/CanBus',
      dbcPath: '/tmp/chassis_v2.dbc',
      ecuNode: 'BodyEcu',
    },
  });
  const view = render(React.createElement(PreviewDialogs, { controller }));
  const dialog = await view.findByRole('dialog');
  expect(dialog.textContent).toContain('/PkgB/CanBus');
  expect(within(dialog).getByTestId('dbc-delta-confirm-btn').disabled).toBe(false);
});

test('DBC delta i18n resources have full zh-CN and en parity', () => {
  for (const resources of [actionResources, editorResources, workflowResources]) {
    const zhKeys = Object.keys(resources['zh-CN']).filter((k) => k.toLowerCase().includes('dbc'));
    const enKeys = Object.keys(resources.en).filter((k) => k.toLowerCase().includes('dbc'));
    expect(enKeys.sort()).toEqual(zhKeys.sort());
    for (const key of zhKeys) {
      expect(resources['zh-CN'][key].trim().length).toBeGreaterThan(0);
      expect(resources.en[key].trim().length).toBeGreaterThan(0);
      expect(translate(key)).not.toBe(key);
    }
  }
});

function makeChannelAddPreview({
  canApply = true,
  channelName = 'BodyCan',
  suggestedChannelName = 'CAN1',
  fdEnabled = true,
  inferredFd = true,
  matchedWorkspaceEcuNode = true,
  selectedEcuNode = 'BodyEcu',
  remappedNames = [
    {
      kind: 'signal',
      originalName: 'VehicleSpeed',
      generatedName: 'BodyCan_VehicleSpeed',
      conflictChannel: 'ChassisCan',
    },
    {
      kind: 'frame',
      originalName: 'StatusFrame',
      generatedName: 'BodyCan_StatusFrame',
      conflictChannel: 'ChassisCan',
    },
  ],
  findings = [],
  revision = 'add-rev-1',
} = {}) {
  return {
    revision,
    canApply,
    channelName,
    suggestedChannelName,
    assignedControllerId: 1,
    assignedCanIfCtrlId: 1,
    availableNodes: ['BodyEcu', 'DoorModule', 'Gateway'],
    selectedEcuNode,
    matchedWorkspaceEcuNode,
    inferredFd,
    effectiveFdEnabled: fdEnabled,
    effectiveNominalBitrate: 500000,
    effectiveDataBitrate: fdEnabled ? 2000000 : null,
    rxFrameCount: 1,
    txFrameCount: 1,
    mappedSignalCount: 3,
    messages: [
      {
        name: 'DoorStatusFd',
        sourceId: 'BO_400',
        canId: 0x190,
        extended: false,
        fd: true,
        dlc: 16,
        transmitter: 'DoorModule',
        direction: 'rx',
        cycleTimeMs: 20,
        mappedSignalCount: 2,
        totalSignalCount: 2,
        signals: [
          {
            name: 'VehicleSpeed',
            sourceId: 'SG_VehicleSpeed',
            direction: 'rx',
            startBit: 0,
            bitLength: 16,
            bigEndian: false,
            signed: false,
            nativeType: 'uint16',
            factor: 0.1,
            offset: 0,
            unit: 'km/h',
            timeoutMs: 100,
            supported: true,
          },
          {
            name: 'DoorLatch',
            sourceId: 'SG_DoorLatch',
            direction: 'rx',
            startBit: 16,
            bitLength: 8,
            bigEndian: false,
            signed: false,
            nativeType: 'uint8',
            factor: 1,
            offset: 0,
            unit: '',
            timeoutMs: 100,
            supported: true,
          },
        ],
      },
      {
        name: 'BodyHeartbeat',
        sourceId: 'BO_401',
        canId: 0x191,
        extended: false,
        fd: false,
        dlc: 8,
        transmitter: 'BodyEcu',
        direction: 'tx',
        cycleTimeMs: 10,
        mappedSignalCount: 1,
        totalSignalCount: 1,
        signals: [
          {
            name: 'AliveCounter',
            sourceId: 'SG_AliveCounter',
            direction: 'tx',
            startBit: 0,
            bitLength: 8,
            bigEndian: false,
            signed: false,
            nativeType: 'uint8',
            factor: 1,
            offset: 0,
            unit: '',
            timeoutMs: null,
            supported: true,
          },
        ],
      },
    ],
    remappedNames,
    findings,
    preserved: {
      otherChannels: ['ChassisCan'],
      preservedModules: ['Dcm', 'Dem', 'Os', 'CanTp'],
      diagnosticFrames: ['DiagRequestFrame (0x700)'],
    },
    files: [
      {
        path: '/proj/extract.arxml',
        changed: true,
        before: '<CAN-CLUSTERS>\n</CAN-CLUSTERS>\n',
        after:
          '<CAN-CLUSTERS>\n  <CAN-CLUSTER><SHORT-NAME>BodyCan</SHORT-NAME></CAN-CLUSTER>\n</CAN-CLUSTERS>\n',
      },
      {
        path: '/proj/ecuc.arxml',
        changed: true,
        before: '<CONTAINERS>\n</CONTAINERS>\n',
        after:
          '<CONTAINERS>\n  <ECUC-CONTAINER-VALUE><SHORT-NAME>BodyCan</SHORT-NAME></ECUC-CONTAINER-VALUE>\n</CONTAINERS>\n',
      },
    ],
  };
}

test('File menu disambiguates New project from DBC vs Import / Update DBC and CommunicationView routes + Add channel & safety gates', () => {
  const openDbcDeltaUpdate = vi.fn();
  const makeBase = (overrides = {}) => ({
    ...initialState(),
    native: true,
    disabled: false,
    unapplied: false,
    actionReason: () => '',
    workspace: {
      name: 'BodyEcuApp',
      dirty: false,
      files: [],
      issues: [],
      integrationCandidate: true,
      applicationInitialized: false,
    },
    projection: {
      workspaceEpoch: 'epoch-1',
      inputFingerprint: 'fp-0',
      definitionFingerprint: 'def-1',
      projectPath: '/proj/BodyEcuApp.autra',
      dirty: false,
      sources: [],
      objects: [
        {
          objectId: 'ctrl-0',
          path: '/Configuration/Can/Config/ChassisCan',
          shortName: 'ChassisCan',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/Can/CanConfigSet/CanController',
          parentId: null,
          sourceId: 'src-ecuc',
          writable: true,
        },
      ],
      fields: [],
      references: [],
      validation: [],
      capabilities: [],
      extensionDefinitions: [],
      creationTemplates: [],
    },
    openDbcDeltaUpdate,
    previewExportDbc: vi.fn(),
    openDocument: vi.fn(),
    selectObject: vi.fn(),
    setCommFocus: vi.fn(),
    stageChange: vi.fn(),
    discardChanges: vi.fn(),
    applyField: vi.fn(),
    ...overrides,
  });

  // 1. Copy disambiguation in both zh-CN and en
  previewLanguage('zh-CN');
  expect(translate('action.importDbc')).toBe('从 DBC 新建工程…');
  expect(translate('action.dbcDeltaUpdate')).toBe('导入 / 更新 DBC…');
  previewLanguage('en');
  expect(translate('action.importDbc')).toBe('New project from DBC…');
  expect(translate('action.dbcDeltaUpdate')).toBe('Import / Update DBC…');
  previewLanguage('zh-CN');

  // 2. CommunicationView channel tab bar has "+ 新增通道" before Gateway tab and dispatches mode correctly
  const view = render(React.createElement(CommunicationView, { controller: makeBase() }));
  const tabList = view.getByRole('tablist', { name: translate('editor.comm.channelTabs') });
  const addBtn = within(tabList).getByTestId('comm-add-channel-btn');
  const gwTab = within(tabList).getByRole('tab', {
    name: new RegExp(translate('editor.comm.gatewayTab')),
  });
  expect(Boolean(addBtn.compareDocumentPosition(gwTab) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
    true,
  );

  // Header button on concrete channel tab -> opens delta mode for active channel
  fireEvent.click(view.getByTestId('comm-dbc-delta-btn'));
  expect(openDbcDeltaUpdate).toHaveBeenLastCalledWith('ChassisCan', 'delta');

  // "+ 新增通道" ghost button -> opens add mode directly
  fireEvent.click(addBtn);
  expect(openDbcDeltaUpdate).toHaveBeenLastCalledWith(undefined, 'add');

  // Switching to Gateway tab -> header button defaults to add mode
  fireEvent.click(gwTab);
  fireEvent.click(view.getByTestId('comm-dbc-delta-btn'));
  expect(openDbcDeltaUpdate).toHaveBeenLastCalledWith(undefined, 'add');
  cleanup();

  // 3. Safety gates: unapplied drafts and layered projects disable both File menu and CommunicationView buttons with reason
  const layeredCtrl = makeBase({
    integrationInspection: {
      description: null,
      diagnostics: [],
      layers: {
        base: 'Base',
        revision: '1',
        baseDigest: 'sha',
        groups: {},
        differences: [],
        projectFields: [],
        projectMembers: [],
      },
    },
  });
  const layeredCmd = workbenchCommands(layeredCtrl).find((cmd) => cmd.id === 'dbc-delta-update');
  expect(layeredCmd?.reason).toEqual({ key: 'shell.reason.layeredDbc', params: {} });
  const layeredView = render(React.createElement(CommunicationView, { controller: layeredCtrl }));
  expect(layeredView.getByTestId('comm-dbc-delta-btn').disabled).toBe(true);
  expect(layeredView.getByTestId('comm-dbc-delta-btn').title).toBe(
    translate('shell.reason.layeredDbc'),
  );
  expect(layeredView.getByTestId('comm-add-channel-btn').disabled).toBe(true);
  expect(layeredView.getByTestId('comm-add-channel-btn').title).toBe(
    translate('shell.reason.layeredDbc'),
  );
  cleanup();

  const draftCtrl = makeBase({ unapplied: true });
  const draftCmd = workbenchCommands(draftCtrl).find((cmd) => cmd.id === 'dbc-delta-update');
  expect(draftCmd?.reason).toEqual({ key: 'shell.reason.draft', params: {} });
  const draftView = render(React.createElement(CommunicationView, { controller: draftCtrl }));
  expect(draftView.getByTestId('comm-dbc-delta-btn').disabled).toBe(true);
  expect(draftView.getByTestId('comm-add-channel-btn').disabled).toBe(true);
  expect(draftView.getByTestId('comm-add-channel-btn').title).toBe(translate('shell.reason.draft'));
});

test('0-channel workspace opens unified DBC dialog directly in Add CAN Channel mode with delta tab disabled and guided hint', async () => {
  const controller = makeDialogController({
    dbcDeltaOpen: true,
    dbcDialogMode: 'add',
    dbcDeltaChannels: [],
    dbcDeltaTargetChannel: '',
    dbcDeltaPreview: null,
    dbcAddChannelName: 'CAN0',
    dbcAddPath: '',
    dbcAddPreview: null,
  });
  render(React.createElement(PreviewDialogs, { controller }));

  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });
  expect(dialog.querySelectorAll('select').length).toBe(0);

  const deltaModeBtn = within(dialog).getByTestId('dbc-mode-delta');
  const addModeBtn = within(dialog).getByTestId('dbc-mode-add');
  expect(deltaModeBtn.disabled).toBe(true);
  expect(addModeBtn.getAttribute('aria-selected')).toBe('true');
  expect(within(dialog).getByTestId('dbc-mode-hint').textContent).toBe(
    translate('workflow.dbc.modeDeltaDisabledHint'),
  );
  expect(within(dialog).getByTestId('dbc-add-channel-name-input').value).toBe('CAN0');
  expect(within(dialog).getByTestId('dbc-add-confirm-btn').disabled).toBe(true);
});

test('Add CAN Channel mode renders inline SHORT-NAME/duplicate checks, ECU match badge, expandable name remapping table, and ARXML diff with zero native <select>', async () => {
  const addPreview = makeChannelAddPreview();
  const controller = makeDialogController({
    dbcDialogMode: 'add',
    dbcAddPath: '/tmp/body_fd.dbc',
    dbcAddChannelName: 'BodyCan',
    dbcAddEcuNode: 'BodyEcu',
    dbcAddFdMode: 'fd',
    dbcAddNominalBitrate: '500',
    dbcAddDataBitrate: '2000',
    dbcAddPreview: addPreview,
    dbcAddPreviewInputs: {
      dbcPath: '/tmp/body_fd.dbc',
      channelName: 'BodyCan',
      ecuNode: 'BodyEcu',
      fdMode: 'fd',
      nominalBitrate: '500',
      dataBitrate: '2000',
    },
    dbcAddPreviewRequest: {
      dbcPath: '/tmp/body_fd.dbc',
      channelName: 'BodyCan',
      ecuNode: 'BodyEcu',
      fdEnabled: true,
      nominalBitrate: 500000,
      dataBitrate: 2000000,
    },
    dbcAddDiffPath: '/proj/extract.arxml',
  });
  const view = render(React.createElement(PreviewDialogs, { controller }));

  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });
  expect(dialog.querySelectorAll('select').length).toBe(0);
  expect(within(dialog).getByTestId('dbc-add-ecu-matched')).toBeTruthy();
  expect(within(dialog).getByTestId('dbc-add-controller-ids').textContent).toContain(
    'CanControllerId #1',
  );
  expect(within(dialog).getByTestId('dbc-add-controller-ids').textContent).toContain(
    'CanIfCtrlId #1',
  );

  // Remapping disclosure is expanded by default, shows original -> generated + conflict channel, and collapses cleanly
  const remapSection = within(dialog).getByTestId('dbc-add-remapped-names');
  expect(remapSection.textContent).toContain('VehicleSpeed');
  expect(remapSection.textContent).toContain('BodyCan_VehicleSpeed');
  expect(remapSection.textContent).toContain('ChassisCan');
  const disclosureBtn = remapSection.querySelector('button.disclosure-trigger');
  expect(disclosureBtn.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(disclosureBtn);
  expect(disclosureBtn.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(disclosureBtn);
  expect(disclosureBtn.getAttribute('aria-expanded')).toBe('true');

  // Messages and preserved scope rendered
  expect(within(dialog).getByTestId('dbc-add-msg-DoorStatusFd').textContent).toContain('FD 16B');
  expect(within(dialog).getByTestId('dbc-add-preserved').textContent).toContain('Dcm');

  // Switch to ARXML Diff tab
  fireEvent.click(within(dialog).getByTestId('dbc-add-tab-diff'));
  const diffViewer = within(dialog).getByTestId('git-diff-viewer');
  expect(diffViewer.textContent).toContain('BodyCan');

  // Confirm button triggers confirmDbcChannelAddition
  const confirmBtn = within(dialog).getByTestId('dbc-add-confirm-btn');
  expect(confirmBtn.disabled).toBe(false);
  fireEvent.click(confirmBtn);
  expect(controller.confirmDbcChannelAddition).toHaveBeenCalledTimes(1);

  // Inline SHORT-NAME and duplicate name validation
  view.rerender(
    React.createElement(PreviewDialogs, {
      controller: { ...controller, dbcAddChannelName: '123Invalid' },
    }),
  );
  expect(within(dialog).getByTestId('dbc-add-channel-name-error').textContent).toBe(
    translate('workflow.dbc.addChannelNameInvalid'),
  );
  expect(within(dialog).getByTestId('dbc-add-confirm-btn').disabled).toBe(true);

  view.rerender(
    React.createElement(PreviewDialogs, {
      controller: { ...controller, dbcAddChannelName: 'ChassisCan' },
    }),
  );
  expect(within(dialog).getByTestId('dbc-add-channel-name-error').textContent).toBe(
    translate('workflow.dbc.addChannelNameDuplicate', { name: 'ChassisCan' }),
  );
});

test('Add CAN Channel mode blocks Classic CAN when >8B FD frames exist and re-enables on switching to CAN FD', async () => {
  const blockedPreview = makeChannelAddPreview({
    canApply: false,
    fdEnabled: false,
    inferredFd: true,
    findings: [
      {
        severity: 'error',
        code: 'invalidFrameLength',
        channel: 'BodyCan',
        messageName: 'DoorStatusFd',
        signalName: null,
        message: '报文 DoorStatusFd 需要 CAN FD，请启用 CAN FD。',
      },
    ],
  });
  const previewDbcChannelAddition = vi.fn();
  const setDbcAddFdMode = vi.fn();
  const controller = makeDialogController({
    dbcDialogMode: 'add',
    dbcAddPath: '/tmp/body_fd.dbc',
    dbcAddChannelName: 'BodyCan',
    dbcAddEcuNode: 'BodyEcu',
    dbcAddFdMode: 'classic',
    dbcAddNominalBitrate: '500',
    dbcAddDataBitrate: '',
    dbcAddPreview: blockedPreview,
    dbcAddPreviewInputs: {
      dbcPath: '/tmp/body_fd.dbc',
      channelName: 'BodyCan',
      ecuNode: 'BodyEcu',
      fdMode: 'classic',
      nominalBitrate: '500',
      dataBitrate: '',
    },
    dbcAddPreviewRequest: {
      dbcPath: '/tmp/body_fd.dbc',
      channelName: 'BodyCan',
      ecuNode: 'BodyEcu',
      fdEnabled: false,
      nominalBitrate: 500000,
      dataBitrate: null,
    },
    previewDbcChannelAddition,
    setDbcAddFdMode,
  });

  render(React.createElement(PreviewDialogs, { controller }));
  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });

  expect(within(dialog).getByTestId('dbc-add-blocking-banner')).toBeTruthy();
  expect(within(dialog).getByTestId('dbc-add-blocking-findings').textContent).toContain(
    'DoorStatusFd',
  );
  expect(within(dialog).getByTestId('dbc-add-confirm-btn').disabled).toBe(true);

  // Clicking CAN FD triggers immediate re-preview with fdMode='fd'
  fireEvent.click(within(dialog).getByTestId('dbc-add-bus-fd'));
  expect(setDbcAddFdMode).toHaveBeenCalledWith('fd');
  expect(previewDbcChannelAddition).toHaveBeenCalledWith({ fdMode: 'fd' });
});

test('useWorkbench Add CAN Channel commits atomically, activates new channel & first frame in CommunicationView, shows Ctrl+Z notice, and rolls back in 1 step', async () => {
  let revision = 0;
  let dirty = false;
  let canUndo = false;
  let canRedo = false;
  let hasAddedChannel = false;
  const addPreview = makeChannelAddPreview();

  const fp = () => `fp-${revision}`;
  const wsView = () => ({
    integrationCandidate: true,
    applicationInitialized: false,
    name: 'BodyEcuApp',
    files: [{ path: '/proj/extract.arxml', readonly: true, retainedCount: 12 }],
    issues: [],
    dirty,
  });
  const makeProjection = () => ({
    workspaceEpoch: 'epoch-1',
    inputFingerprint: fp(),
    definitionFingerprint: 'def-1',
    projectPath: '/proj/BodyEcuApp.autra',
    dirty,
    sources: [{ sourceId: 'src-extract', path: '/proj/extract.arxml', sha256: `h-${revision}` }],
    objects: hasAddedChannel
      ? [
          {
            objectId: 'ctrl-0',
            path: '/Configuration/Can/Config/ChassisCan',
            shortName: 'ChassisCan',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/Can/CanConfigSet/CanController',
            parentId: null,
            sourceId: 'src-extract',
            writable: true,
          },
          {
            objectId: 'ctrl-1',
            path: '/Configuration/Can/Config/BodyCan',
            shortName: 'BodyCan',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/Can/CanConfigSet/CanController',
            parentId: null,
            sourceId: 'src-extract',
            writable: true,
          },
          {
            objectId: 'rx-pdu-1',
            path: '/Configuration/CanIf/Config/DoorStatusFdRxPdu',
            shortName: 'DoorStatusFd',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/CanIf/CanIfInitCfg/CanIfRxPduCfg',
            parentId: null,
            sourceId: 'src-extract',
            writable: true,
          },
        ]
      : [
          {
            objectId: 'ctrl-0',
            path: '/Configuration/Can/Config/ChassisCan',
            shortName: 'ChassisCan',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/Can/CanConfigSet/CanController',
            parentId: null,
            sourceId: 'src-extract',
            writable: true,
          },
        ],
    fields: hasAddedChannel
      ? [
          {
            fieldId: 'f-id',
            objectId: 'rx-pdu-1',
            definitionId: '/AUTOSAR/CanIf/CanIfRxPduCfg/CanIfRxPduCanId',
            kind: 'integer',
            current: { state: 'explicit', value: { kind: 'integer', lexeme: '400' } },
            defaultValue: null,
            writable: true,
            reference: null,
          },
          {
            fieldId: 'f-dlc',
            objectId: 'rx-pdu-1',
            definitionId: '/AUTOSAR/CanIf/CanIfRxPduCfg/CanIfRxPduDataLength',
            kind: 'integer',
            current: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
            defaultValue: null,
            writable: true,
            reference: null,
          },
        ]
      : [],
    references: hasAddedChannel
      ? [
          {
            fieldId: 'ref-hrh',
            objectId: 'rx-pdu-1',
            definitionId: '/AUTOSAR/CanIf/CanIfRxPduCfg/CanIfRxPduHrhIdRef',
            targetObjectId: 'ctrl-1',
            rawPath: '/Configuration/Can/Config/BodyCan',
          },
        ]
      : [],
    validation: [],
    capabilities: [],
    extensionDefinitions: [],
    creationTemplates: [],
  });
  const makeInspection = () => ({
    description: {
      composition: {
        networkEndpoints: hasAddedChannel
          ? [
              {
                channel: '/Extract/BodyCan/Channel',
                network: '/Extract/BodyCan',
                transport: {
                  canIfPdu: '/Configuration/CanIf/Config/DoorStatusFdRxPdu',
                },
              },
            ]
          : [],
      },
      communicationRuntime: {
        channels: hasAddedChannel
          ? [
              {
                physicalChannel: '/Extract/ChassisCan/Channel',
                network: '/Extract/ChassisCan',
                controller: '/Configuration/Can/Config/ChassisCan',
                nominalBitrate: 500000,
                dataBitrate: null,
              },
              {
                physicalChannel: '/Extract/BodyCan/Channel',
                network: '/Extract/BodyCan',
                controller: '/Configuration/Can/Config/BodyCan',
                nominalBitrate: 500000,
                dataBitrate: 2000000,
              },
            ]
          : [
              {
                physicalChannel: '/Extract/ChassisCan/Channel',
                network: '/Extract/ChassisCan',
                controller: '/Configuration/Can/Config/ChassisCan',
                nominalBitrate: 500000,
                dataBitrate: null,
              },
            ],
      },
      signals: hasAddedChannel
        ? [
            {
              port: '/App/BodyEcu/VehicleSpeed',
              canId: 0x190,
              receive: true,
              dlc: 16,
              fd: true,
              extended: false,
              channel: '/Extract/BodyCan/Channel',
              frameName: 'DoorStatusFd',
              canIfPdu: '/Configuration/CanIf/Config/DoorStatusFdRxPdu',
              comSignal: '/Configuration/Com/Config/BodyCan_VehicleSpeed',
              startBit: 0,
              bitLength: 16,
              bigEndian: false,
              nativeType: 'uint16',
            },
          ]
        : [],
    },
    diagnostics: [],
    layers: null,
  });
  const caps = () =>
    mockCapabilities({
      fingerprint: fp(),
      hasWorkspace: true,
      canUndo,
      canRedo,
      undoLabel: canUndo ? '添加 DBC CAN 通道' : null,
      redoLabel: canRedo ? '添加 DBC CAN 通道' : null,
    });
  const reply = (value, requestedFp) => ({
    value,
    capabilities: caps(),
    inputFingerprint: requestedFp ?? fp(),
  });

  const applyRequests = [];
  native.invoke.mockImplementation(async (command, args) => {
    const reqFp = args?.fingerprint;
    switch (command) {
      case 'workbench_capabilities':
        return caps();
      case 'open_project':
        return reply(wsView(), reqFp);
      case 'project_projection':
        return reply(makeProjection(), reqFp);
      case 'inspect_integration':
        return reply(makeInspection(), reqFp);
      case 'list_dbc_channels':
        return reply(hasAddedChannel ? SAMPLE_CHANNELS : [], reqFp);
      case 'preview_dbc_channel_addition':
        return reply(addPreview, reqFp);
      case 'apply_dbc_channel_addition':
        applyRequests.push(args);
        expect(args?.revision).toBe('add-rev-1');
        revision += 1;
        dirty = true;
        canUndo = true;
        canRedo = false;
        hasAddedChannel = true;
        return reply(
          {
            workspace: wsView(),
            stats: {
              channelName: 'BodyCan',
              clusterPath: '/Extract/BodyCan',
              addedFrames: 2,
              addedSignals: 3,
              remappedCount: 2,
            },
            historyDepth: 1,
          },
          reqFp,
        );
      case 'undo_workspace':
        revision += 1;
        dirty = false;
        canUndo = false;
        canRedo = true;
        hasAddedChannel = false;
        return reply(
          {
            workspace: wsView(),
            projection: makeProjection(),
            label: '添加 DBC CAN 通道',
          },
          reqFp,
        );
      default:
        return reply(null, reqFp);
    }
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  act(() => result.current.setImportPaths(['/proj/extract.arxml']));
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.workspace?.name).toBe('BodyEcuApp'));

  // 0-channel list -> opens dialog automatically in 'add' mode with CAN0 suggestion
  await act(async () => {
    await result.current.openDbcDeltaUpdate();
  });
  expect(result.current.dbcDeltaOpen).toBe(true);
  expect(result.current.dbcDialogMode).toBe('add');
  expect(result.current.dbcAddChannelName).toBe('CAN0');

  // Preview new channel with custom name 'BodyCan'
  await act(async () => {
    await result.current.previewDbcChannelAddition({
      dbcPath: '/tmp/body_fd.dbc',
      channelName: 'BodyCan',
    });
  });
  expect(result.current.dbcAddPreview?.revision).toBe('add-rev-1');

  // Confirm atomic addition -> closes modal, switches to CommunicationView + BodyCan, emits Ctrl+Z notice
  await act(async () => {
    await result.current.confirmDbcChannelAddition();
  });
  expect(applyRequests).toHaveLength(1);
  expect(result.current.dbcDeltaOpen).toBe(false);
  expect(result.current.activeDocument).toEqual({ kind: 'communication' });
  expect(result.current.commFocus).toEqual({ channel: 'BodyCan', subTab: 'matrix' });
  expect(result.current.workspace?.dirty).toBe(true);
  expect(result.current.canUndo).toBe(true);
  expect(result.current.notice?.tone).toBe('success');
  expect(translate(result.current.notice.text.key, result.current.notice.text.params)).toContain(
    'Ctrl+Z',
  );

  // Render CommunicationView -> newly added BodyCan tab is active and first frame DoorStatusFd is selected
  const commView = render(React.createElement(CommunicationView, { controller: result.current }));
  const bodyTab = commView.getByRole('tab', { name: /BodyCan/ });
  expect(bodyTab.getAttribute('aria-selected')).toBe('true');
  const firstFrameRow = commView.container.querySelector('tr.selected');
  expect(firstFrameRow).not.toBeNull();
  expect(firstFrameRow.textContent).toContain('DoorStatusFd');
  commView.unmount();

  // 1-step Ctrl+Z undo rolls back the added channel cleanly
  await act(async () => {
    await result.current.undoWorkspace();
  });
  expect(result.current.workspace?.dirty).toBe(false);
  expect(result.current.canUndo).toBe(false);
  expect(result.current.canRedo).toBe(true);
  const afterUndoView = render(
    React.createElement(CommunicationView, { controller: result.current }),
  );
  expect(afterUndoView.queryByRole('tab', { name: /BodyCan/ })).toBeNull();
  expect(afterUndoView.getByRole('tab', { name: /ChassisCan/ }).getAttribute('aria-selected')).toBe(
    'true',
  );
  afterUndoView.unmount();
});
