// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { useWorkbench } from '../src/app/useWorkbench';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { message, previewLanguage, translate } from '../src/i18n';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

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
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
});

function makeMultiChannelInspection(channels) {
  return {
    fingerprint: '1:0',
    valid: true,
    diagnostics: [],
    layers: null,
    description: {
      communicationRuntime: {
        can: channels[0] ?? null,
        channels,
      },
      composition: { networkEndpoints: [], components: [] },
      signals: [],
      gateways: [],
      diagnostics: null,
    },
  };
}

function makeTwoChannelModel() {
  const runtimeChannels = [
    {
      physicalChannel: '/Extract/ChassisCan/Channel',
      network: '/Extract/ChassisCan',
      connector: '/Extract/BodyEcu/ChassisConn',
      canIfController: '/Config/CanIf/CanIfCtrlCfg_0',
      controller: '/Config/Can/CanController_0',
      controllerId: 0,
      canIfControllerId: 0,
      receiveHardware: '/Config/Can/Hrh_0',
      receiveIdType: 'STANDARD',
      receiveHandle: 0,
      transmitHardware: '/Config/Can/Hth_0',
      transmitIdType: 'STANDARD',
      transmitHandle: 1,
      readWritePeriod: '0.01',
      readWritePeriodMs: 10,
      busoffPeriodMs: 10,
      modePeriodMs: 10,
      receivePolling: true,
      transmitPolling: true,
      busoffPolling: true,
      wakeupPolling: false,
      nominalBitrate: 500000,
      dataBitrate: null,
      brs: false,
      fdPadding: 0,
    },
    {
      physicalChannel: '/Extract/PowertrainFd/Channel',
      network: '/Extract/PowertrainFd',
      connector: '/Extract/BodyEcu/PtConn',
      canIfController: '/Config/CanIf/CanIfCtrlCfg_1',
      controller: '/Config/Can/CanController_1',
      controllerId: 1,
      canIfControllerId: 1,
      receiveHardware: '/Config/Can/Hrh_1',
      receiveIdType: 'STANDARD',
      receiveHandle: 2,
      transmitHardware: '/Config/Can/Hth_1',
      transmitIdType: 'STANDARD',
      transmitHandle: 3,
      readWritePeriod: '0.01',
      readWritePeriodMs: 10,
      busoffPeriodMs: 10,
      modePeriodMs: 10,
      receivePolling: true,
      transmitPolling: true,
      busoffPolling: true,
      wakeupPolling: false,
      nominalBitrate: 500000,
      dataBitrate: 2000000,
      brs: true,
      fdPadding: 0,
    },
  ];
  const projection = mockProjection({
    sources: [{ sourceId: 'src-extract', path: '/proj/extract.arxml', sha256: 'sha-1' }],
    objects: [
      {
        objectId: 'cluster-0',
        shortName: 'ChassisCan',
        path: '/Extract/ChassisCan',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'cluster-1',
        shortName: 'PowertrainFd',
        path: '/Extract/PowertrainFd',
        kind: 'CAN-CLUSTER',
        definitionId: null,
        writable: true,
        reason: null,
      },
      {
        objectId: 'ctrl-0',
        shortName: 'CanController_0',
        path: '/Config/Can/CanController_0',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
      {
        objectId: 'ctrl-1',
        shortName: 'CanController_1',
        path: '/Config/Can/CanController_1',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController',
        writable: true,
        reason: null,
      },
    ],
  });
  return { runtimeChannels, projection, inspection: makeMultiChannelInspection(runtimeChannels) };
}

function makeRemovalPreview({
  canApply = true,
  channelName = 'ChassisCan',
  clusterPath = '/Extract/ChassisCan',
  remainingChannels = 1,
  blocking = false,
  handAuthoredNotice = false,
  revision = 'remove-rev-1',
} = {}) {
  return {
    revision,
    canApply: canApply && !blocking,
    channelName,
    clusterShortName: channelName,
    clusterPath,
    remainingChannels,
    stats: {
      channelName,
      clusterPath,
      removedFrames: 3,
      removedSignals: 12,
      removedSignalGroups: 1,
      removedObjects: 28,
      remainingChannels,
      changedFiles: 2,
    },
    removedPaths: [
      clusterPath,
      `${clusterPath}/Channel`,
      '/Config/Can/CanController_0',
      '/Config/CanIf/CanIfCtrlCfg_0',
    ],
    referenceImpacts: blocking
      ? [
          {
            category: 'diagnostic',
            targetName: 'VehSpeedSig',
            targetPath:
              '/Configuration/Com/ComConfig/VeryLongSubsystemNamespace/ChassisCan/VehSpeedSig',
            referencingPath:
              '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspDid_F190_VehicleSpeedSnapshot/DcmDspDidSignal_0',
            referencingFile: 'ecuc_dcm.arxml',
            blocking: true,
            reason: '删除通道将使诊断 DID F190 信号引用悬空。',
          },
          {
            category: 'gatewayRoute',
            targetName: 'GwBrakePdu',
            targetPath: '/Configuration/EcuC/EcucPduCollection/GwBrakePdu',
            referencingPath:
              '/Configuration/PduR/PduRRoutingTables/PduRRoutingTable_0/PduRRoutingPath_ChassisToPt',
            referencingFile: 'ecuc_pdur.arxml',
            blocking: true,
            reason: '跨通道网关路由 PduRRoutingPath_ChassisToPt 引用此通道 PDU。',
          },
        ]
      : [],
    findings: handAuthoredNotice
      ? [
          {
            severity: 'warning',
            code: 'handAuthoredFrame',
            channel: channelName,
            messageName: 'ManualCalibFrame',
            signalName: null,
            message: '检测到 1 帧非 DBC 手写报文 ManualCalibFrame，移除通道时将一并清理。',
          },
        ]
      : [],
    preserved: {
      otherChannels: remainingChannels > 0 ? ['PowertrainFd'] : [],
      preservedModules: ['Dcm', 'Dem', 'Os', 'NvM'],
      diagnosticFrames: remainingChannels > 0 ? ['DiagReq (0x700)', 'DiagResp (0x708)'] : [],
    },
    files: [
      {
        path: '/proj/extract.arxml',
        changed: true,
        before: `<CAN-CLUSTERS>\n  <CAN-CLUSTER><SHORT-NAME>${channelName}</SHORT-NAME></CAN-CLUSTER>\n  <CAN-CLUSTER><SHORT-NAME>PowertrainFd</SHORT-NAME></CAN-CLUSTER>\n</CAN-CLUSTERS>\n`,
        after: `<CAN-CLUSTERS>\n  <CAN-CLUSTER><SHORT-NAME>PowertrainFd</SHORT-NAME></CAN-CLUSTER>\n</CAN-CLUSTERS>\n`,
      },
      {
        path: '/proj/ecuc_can.arxml',
        changed: true,
        before: `<CONTAINERS>\n  <ECUC-CONTAINER-VALUE><SHORT-NAME>CanController_0</SHORT-NAME></ECUC-CONTAINER-VALUE>\n  <ECUC-CONTAINER-VALUE><SHORT-NAME>CanController_1</SHORT-NAME></ECUC-CONTAINER-VALUE>\n</CONTAINERS>\n`,
        after: `<CONTAINERS>\n  <ECUC-CONTAINER-VALUE><SHORT-NAME>CanController_1</SHORT-NAME></ECUC-CONTAINER-VALUE>\n</CONTAINERS>\n`,
      },
    ],
  };
}

test('CommunicationView disables removal button & tab context menu for staged drafts, layered projects, and busy state with clear reasons', () => {
  const { projection, inspection } = makeTwoChannelModel();

  const makeCtrl = (overrides = {}) =>
    withCommands(
      mockController({
        workspace: mockWorkspace(),
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection,
        integrationInspection: inspection,
        ...overrides,
      }),
    );

  // 1. Staged draft changes disable both explicit button and tab right-click menu item
  const draftCtrl = makeCtrl({
    unapplied: true,
    changes: [
      {
        op: 'set-value',
        changeId: 'chg-1',
        field: { kind: 'existing', fieldId: 'f1' },
        value: { kind: 'integer', lexeme: '100' },
      },
    ],
  });
  const draftView = render(React.createElement(CommunicationView, { controller: draftCtrl }));
  const draftBtn = draftView.getByTestId('comm-remove-channel-btn');
  expect(draftBtn.disabled).toBe(true);
  expect(draftBtn.title).toBe(translate('shell.reason.draft'));

  const chTab = draftView.getByTestId('comm-channel-tab-ChassisCan');
  fireEvent.contextMenu(chTab);
  const draftMenuItem = document.querySelector(
    '[data-testid="comm-channel-menu-remove-ChassisCan"]',
  );
  expect(draftMenuItem).not.toBeNull();
  expect(draftMenuItem.getAttribute('aria-disabled')).toBe('true');
  expect(
    document.querySelector('[data-testid="comm-channel-menu-disabled-reason"]')?.textContent,
  ).toBe(translate('shell.reason.draft'));
  draftView.unmount();

  // 2. Layered read-only project disables removal with layered reason
  const layeredCtrl = makeCtrl({
    integrationInspection: {
      ...inspection,
      layers: { baseDirectory: '/base', overlayDirectory: '/overlay', members: [] },
    },
  });
  const layeredView = render(React.createElement(CommunicationView, { controller: layeredCtrl }));
  const layeredBtn = layeredView.getByTestId('comm-remove-channel-btn');
  expect(layeredBtn.disabled).toBe(true);
  expect(layeredBtn.title).toBe(translate('shell.reason.layeredDbc'));
  layeredView.unmount();

  // 3. Busy async operation disables removal with busy reason
  const busyCtrl = makeCtrl({
    disabled: true,
    busy: message('activity.save'),
  });
  const busyView = render(React.createElement(CommunicationView, { controller: busyCtrl }));
  const busyBtn = busyView.getByTestId('comm-remove-channel-btn');
  expect(busyBtn.disabled).toBe(true);
  expect(busyBtn.title).toContain(translate('activity.save'));
  busyView.unmount();
});

test('CommunicationView triggers channel removal preview from both custom tab context menu and explicit active channel action button', () => {
  const { projection, inspection } = makeTwoChannelModel();
  const openCanChannelRemoval = vi.fn();
  const controller = mockController({
    workspace: mockWorkspace(),
    capabilities: mockCapabilities({ hasWorkspace: true }),
    projection,
    integrationInspection: inspection,
    openCanChannelRemoval,
  });

  const view = render(React.createElement(CommunicationView, { controller }));

  // Explicit button triggers removal for active channel (ChassisCan -> adjacent PowertrainFd)
  fireEvent.click(view.getByTestId('comm-remove-channel-btn'));
  expect(openCanChannelRemoval).toHaveBeenCalledTimes(1);
  expect(openCanChannelRemoval).toHaveBeenLastCalledWith({
    id: 'CanController_0',
    name: 'ChassisCan',
    clusterPath: '/Extract/ChassisCan',
    physicalChannelPath: '/Extract/ChassisCan/Channel',
    adjacentChannel: 'PowertrainFd',
  });

  // Custom Radix context menu on second channel tab triggers removal (keeps ChassisCan active)
  const secondTab = view.getByTestId('comm-channel-tab-PowertrainFd');
  const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  fireEvent(secondTab, ctxEvent);
  expect(ctxEvent.defaultPrevented).toBe(true);

  const removeItem = document.querySelector(
    '[data-testid="comm-channel-menu-remove-PowertrainFd"]',
  );
  expect(removeItem).not.toBeNull();
  fireEvent.click(removeItem);
  expect(openCanChannelRemoval).toHaveBeenCalledTimes(2);
  expect(openCanChannelRemoval).toHaveBeenLastCalledWith({
    id: 'CanController_1',
    name: 'PowertrainFd',
    clusterPath: '/Extract/PowertrainFd',
    physicalChannelPath: '/Extract/PowertrainFd/Channel',
    adjacentChannel: 'ChassisCan',
  });
});

test('CanChannelRemovalDialog shows blocking reference impacts, disables confirm, renders hand-authored notices, and switches to ARXML diff with zero native <select>/<details>', async () => {
  const blockedPreview = makeRemovalPreview({
    blocking: true,
    handAuthoredNotice: true,
    remainingChannels: 1,
  });
  const setCanChannelRemovalDiffPath = vi.fn();
  const controller = mockController({
    canChannelRemovalOpen: true,
    canChannelRemovalTarget: {
      clusterPath: '/Extract/ChassisCan',
      channelName: 'ChassisCan',
      adjacentChannel: 'PowertrainFd',
    },
    canChannelRemovalPreview: blockedPreview,
    canChannelRemovalDiffPath: '/proj/extract.arxml',
    setCanChannelRemovalDiffPath,
  });

  render(React.createElement(PreviewDialogs, { controller }));

  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });

  // Redline checks: zero native <select>, zero native <details>
  expect(dialog.querySelectorAll('select').length).toBe(0);
  expect(dialog.querySelectorAll('details').length).toBe(0);

  // Blocking alert & disabled confirm button
  expect(within(dialog).getByTestId('can-remove-blocking-banner').textContent).toContain('2');
  expect(within(dialog).getByTestId('can-remove-confirm-btn').disabled).toBe(true);

  // Impact metrics & preserved scope
  const metrics = within(dialog).getByTestId('can-remove-metrics');
  expect(metrics.textContent).toContain('ChassisCan');
  expect(metrics.textContent).toContain('3');
  expect(metrics.textContent).toContain('12');
  expect(metrics.textContent).toContain('28');

  // External reference impacts table with ARXML paths & blocking markers
  const refSection = within(dialog).getByTestId('can-remove-ref-impacts');
  expect(refSection.textContent).toContain('VehSpeedSig');
  expect(refSection.textContent).toContain(
    '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspDid_F190_VehicleSpeedSnapshot/DcmDspDidSignal_0',
  );
  expect(refSection.textContent).toContain('删除通道将使诊断 DID F190 信号引用悬空');
  expect(refSection.textContent).toContain(translate('workflow.dbc.removeRefBlockingTag'));
  expect(refSection.querySelectorAll('tr[data-blocking="true"]').length).toBe(2);

  // Non-DBC hand-authored frame notice rendered clearly
  const findingsSection = within(dialog).getByTestId('can-remove-findings');
  expect(findingsSection.textContent).toContain('ManualCalibFrame');
  expect(findingsSection.textContent).toContain('非 DBC 手写报文');

  // Preserved channels & modules
  const preserved = within(dialog).getByTestId('can-remove-preserved');
  expect(preserved.textContent).toContain('PowertrainFd');
  expect(preserved.textContent).toContain('Dcm · Dem · Os · NvM');

  // Switch to ARXML diff tab -> renders GitDiffViewer without raw revision/JSON noise
  fireEvent.click(within(dialog).getByTestId('can-remove-tab-diff'));
  const diffViewer = within(dialog).getByTestId('git-diff-viewer');
  expect(diffViewer.textContent).toContain('ChassisCan');
  expect(diffViewer.textContent).toContain('PowertrainFd');
  expect(dialog.textContent).not.toContain('remove-rev-1');

  // Verify English localization retranslates dialog headings & blocking badges cleanly
  fireEvent.click(within(dialog).getByTestId('can-remove-tab-summary'));
  act(() => previewLanguage('en'));
  expect(within(dialog).getByTestId('can-remove-ref-impacts').textContent).toContain('Blocking');
  expect(within(dialog).getByTestId('can-remove-confirm-btn').textContent).toContain(
    translate('action.confirmRemoveCanChannel'),
  );
  act(() => previewLanguage('zh-CN'));

  // Verify CSS redlines on CanChannelRemovalDialog.css & CommunicationView.css
  const dialogCss = readFileSync(
    join(import.meta.dirname, '../src/features/project/CanChannelRemovalDialog.css'),
    'utf8',
  );
  expect(dialogCss).toContain('white-space: nowrap');
  expect(dialogCss).toContain('text-overflow: ellipsis');
  expect(dialogCss).toContain('flex-shrink: 0');
});

test('CanChannelRemovalDialog shows gentle 0-channel guidance when remainingChannels === 0 and canApply === true', async () => {
  const zeroPreview = makeRemovalPreview({
    canApply: true,
    blocking: false,
    remainingChannels: 0,
  });
  const confirmCanChannelRemoval = vi.fn();
  const controller = mockController({
    canChannelRemovalOpen: true,
    canChannelRemovalTarget: {
      clusterPath: '/Extract/ChassisCan',
      channelName: 'ChassisCan',
      adjacentChannel: null,
    },
    canChannelRemovalPreview: zeroPreview,
    canChannelRemovalDiffPath: '/proj/extract.arxml',
    confirmCanChannelRemoval,
  });

  render(React.createElement(PreviewDialogs, { controller }));
  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });

  expect(within(dialog).queryByTestId('can-remove-blocking-banner')).toBeNull();
  expect(within(dialog).getByTestId('can-remove-zero-channel-hint').textContent).toContain(
    '0 CAN 通道',
  );
  expect(within(dialog).getByTestId('can-remove-remaining-badge').textContent).toBe(
    translate('workflow.dbc.removeRemainingZeroBadge'),
  );
  const confirmBtn = within(dialog).getByTestId('can-remove-confirm-btn');
  expect(confirmBtn.disabled).toBe(false);
  fireEvent.click(confirmBtn);
  expect(confirmCanChannelRemoval).toHaveBeenCalledTimes(1);
});

test('useWorkbench CAN channel removal switches to adjacent channel, supports 0-channel transition, and rolls back in 1 step via Ctrl+Z undo', async () => {
  const twoModel = makeTwoChannelModel();
  let remaining = ['ChassisCan', 'PowertrainFd'];
  let dirty = false;
  let undoStack = [];
  let rev = 1;
  const currentFp = () => `1:${rev}`;

  const buildCurrentState = () => {
    const runtimeChannels = twoModel.runtimeChannels.filter((ch) =>
      remaining.some((name) => ch.network.endsWith(`/${name}`)),
    );
    const objects = twoModel.projection.objects.filter((obj) => {
      if (obj.objectId === 'cluster-0' || obj.objectId === 'ctrl-0') {
        return remaining.includes('ChassisCan');
      }
      if (obj.objectId === 'cluster-1' || obj.objectId === 'ctrl-1') {
        return remaining.includes('PowertrainFd');
      }
      return true;
    });
    return {
      workspace: mockWorkspace({ name: 'DualCanEcu', dirty }),
      projection: mockProjection({
        inputFingerprint: currentFp(),
        dirty,
        sources: twoModel.projection.sources,
        objects,
      }),
      inspection: makeMultiChannelInspection(runtimeChannels),
    };
  };

  const caps = () =>
    mockCapabilities({
      fingerprint: currentFp(),
      hasWorkspace: true,
      canUndo: undoStack.length > 0,
      canRedo: false,
      undoLabel: undoStack.at(-1)?.label ?? null,
    });

  const reply = (value, inputFingerprint) => ({
    value,
    inputFingerprint,
    capabilities: caps(),
  });

  const previewCalls = [];
  const applyCalls = [];

  native.invoke.mockImplementation(async (command, args = {}) => {
    const reqFp = args.fingerprint ?? currentFp();
    switch (command) {
      case 'workbench_capabilities':
        return caps();
      case 'open_project': {
        rev++;
        return reply(buildCurrentState().workspace, reqFp);
      }
      case 'project_projection':
        return reply(buildCurrentState().projection, reqFp);
      case 'inspect_integration':
        return reply(buildCurrentState().inspection, reqFp);
      case 'list_dbc_channels':
        return reply(
          remaining.map((name) => ({
            channelName: name,
            clusterShortName: name,
            clusterPath: `/Extract/${name}`,
            nominalBitrate: 500000,
            fdEnabled: name === 'PowertrainFd',
            frameCount: 2,
            signalCount: 6,
            defaultEcuNode: 'BodyEcu',
          })),
          reqFp,
        );
      case 'preview_can_channel_removal': {
        previewCalls.push(args.request);
        const targetName = args.request.clusterPath.split('/').at(-1);
        const remCount = Math.max(0, remaining.length - 1);
        return reply(
          makeRemovalPreview({
            channelName: targetName,
            clusterPath: args.request.clusterPath,
            remainingChannels: remCount,
            revision: `rev-${targetName}-${rev}`,
          }),
          reqFp,
        );
      }
      case 'apply_can_channel_removal': {
        applyCalls.push({ request: args.request, revision: args.revision });
        const targetName = args.request.clusterPath.split('/').at(-1);
        undoStack.push({ snapshot: [...remaining], dirty, label: `移除 CAN 通道 ${targetName}` });
        remaining = remaining.filter((name) => name !== targetName);
        dirty = true;
        rev++;
        const next = buildCurrentState();
        return reply(
          {
            workspace: next.workspace,
            projection: next.projection,
            stats: {
              channelName: targetName,
              clusterPath: args.request.clusterPath,
              removedFrames: 3,
              removedSignals: 12,
              removedSignalGroups: 1,
              removedObjects: 28,
              remainingChannels: remaining.length,
              changedFiles: 2,
            },
            historyDepth: undoStack.length,
          },
          reqFp,
        );
      }
      case 'undo_workspace': {
        const prev = undoStack.pop();
        remaining = prev.snapshot;
        dirty = prev.dirty;
        rev++;
        const next = buildCurrentState();
        return reply(
          {
            workspace: next.workspace,
            projection: next.projection,
            label: prev.label,
          },
          reqFp,
        );
      }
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
  await waitFor(() => expect(result.current.workspace?.name).toBe('DualCanEcu'));
  await waitFor(() => expect(result.current.projection?.objects.length).toBe(4));

  // Step 1: Remove ChassisCan (with clusterPath resolved via fallback list_dbc_channels) -> switches to PowertrainFd
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'CanController_0',
      name: 'ChassisCan',
      clusterPath: null,
      physicalChannelPath: '/Extract/ChassisCan/Channel',
      adjacentChannel: 'PowertrainFd',
    });
  });
  expect(result.current.canChannelRemovalOpen).toBe(true);
  expect(result.current.canChannelRemovalPreview?.channelName).toBe('ChassisCan');
  expect(previewCalls[0]).toEqual({ clusterPath: '/Extract/ChassisCan' });

  await act(async () => {
    await result.current.confirmCanChannelRemoval();
  });
  expect(applyCalls).toHaveLength(1);
  expect(result.current.canChannelRemovalOpen).toBe(false);
  expect(result.current.workspace?.dirty).toBe(true);
  expect(result.current.canUndo).toBe(true);
  expect(result.current.commFocus).toEqual({ channel: 'PowertrainFd', subTab: 'matrix' });
  expect(result.current.notice?.tone).toBe('success');
  expect(translate(result.current.notice.text.key, result.current.notice.text.params)).toContain(
    'Ctrl+Z',
  );

  // Render CommunicationView -> PowertrainFd is active, ChassisCan is gone
  const viewAfterFirst = render(
    React.createElement(CommunicationView, { controller: result.current }),
  );
  expect(viewAfterFirst.queryByRole('tab', { name: /ChassisCan/ })).toBeNull();
  expect(
    viewAfterFirst.getByRole('tab', { name: /PowertrainFd/ }).getAttribute('aria-selected'),
  ).toBe('true');
  viewAfterFirst.unmount();

  // Step 2: Remove last remaining channel PowertrainFd -> transitions smoothly to 0-channel guidance state
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'CanController_1',
      name: 'PowertrainFd',
      clusterPath: '/Extract/PowertrainFd',
      physicalChannelPath: '/Extract/PowertrainFd/Channel',
      adjacentChannel: null,
    });
  });
  expect(result.current.canChannelRemovalPreview?.remainingChannels).toBe(0);

  await act(async () => {
    await result.current.confirmCanChannelRemoval();
  });
  expect(result.current.canChannelRemovalOpen).toBe(false);
  expect(result.current.commFocus).toBeNull();
  expect(translate(result.current.notice.text.key, result.current.notice.text.params)).toContain(
    'Ctrl+Z',
  );

  const zeroView = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(zeroView.getByTestId('comm-zero-channels')).not.toBeNull();
  expect(zeroView.getByTestId('comm-zero-add-channel-btn')).not.toBeNull();
  zeroView.unmount();

  // Step 3: Single-step Ctrl+Z undo restores PowertrainFd from 0-channel state
  await act(async () => {
    await result.current.undoWorkspace();
  });
  const afterFirstUndo = render(
    React.createElement(CommunicationView, { controller: result.current }),
  );
  expect(afterFirstUndo.queryByTestId('comm-zero-channels')).toBeNull();
  expect(
    afterFirstUndo.getByRole('tab', { name: /PowertrainFd/ }).getAttribute('aria-selected'),
  ).toBe('true');
  afterFirstUndo.unmount();

  // Step 4: Second Ctrl+Z undo restores ChassisCan and clean workspace state
  await act(async () => {
    await result.current.undoWorkspace();
  });
  expect(result.current.workspace?.dirty).toBe(false);
  expect(result.current.canUndo).toBe(false);
  const afterSecondUndo = render(
    React.createElement(CommunicationView, { controller: result.current }),
  );
  expect(afterSecondUndo.getByRole('tab', { name: /ChassisCan/ })).not.toBeNull();
  expect(afterSecondUndo.getByRole('tab', { name: /PowertrainFd/ })).not.toBeNull();
  afterSecondUndo.unmount();
});

test('B6 (#1275): CanChannelRemovalDialog keeps inline failure reason and retry/close recovery after external notice is dismissed, with zero mutations on close', async () => {
  const twoModel = makeTwoChannelModel();
  let previewAttempts = 0;
  let applyCalls = 0;
  const caps = () =>
    mockCapabilities({
      fingerprint: '1:1',
      hasWorkspace: true,
    });
  const reply = (value) => ({ value, inputFingerprint: '1:1', capabilities: caps() });

  native.invoke.mockImplementation(async (command) => {
    switch (command) {
      case 'workbench_capabilities':
        return caps();
      case 'open_project':
        return reply(mockWorkspace({ name: 'DualCanEcu', dirty: false }));
      case 'project_projection':
        return reply({ ...twoModel.projection, inputFingerprint: '1:1' });
      case 'inspect_integration':
        return reply(twoModel.inspection);
      case 'preview_can_channel_removal':
        previewAttempts += 1;
        if (previewAttempts === 1) {
          throw new Error('ARXML cluster lock timeout on /Extract/ChassisCan');
        }
        return reply(
          makeRemovalPreview({
            channelName: 'ChassisCan',
            clusterPath: '/Extract/ChassisCan',
            remainingChannels: 1,
          }),
        );
      case 'apply_can_channel_removal':
        applyCalls += 1;
        return reply(null);
      default:
        return reply(null);
    }
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  act(() => result.current.setImportPaths(['/proj/extract.arxml']));
  await act(async () => {
    result.current.importProject();
  });
  await waitFor(() => expect(result.current.workspace?.name).toBe('DualCanEcu'));

  // 1. Preflight fails -> dialog opens in inline error state
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'CanController_0',
      name: 'ChassisCan',
      clusterPath: '/Extract/ChassisCan',
      physicalChannelPath: '/Extract/ChassisCan/Channel',
      adjacentChannel: 'PowertrainFd',
    });
  });
  expect(result.current.canChannelRemovalOpen).toBe(true);
  expect(result.current.canChannelRemovalPreview).toBeNull();
  expect(result.current.canChannelRemovalError).not.toBeNull();

  // 2. User dismisses external/global notification toast -> c.notice becomes null
  act(() => {
    result.current.setNotice(null);
  });
  expect(result.current.notice).toBeNull();

  // 3. Dialog STILL renders the exact failure reason inline with retry & close buttons, never dangling "上方错误详情"
  const view = render(React.createElement(PreviewDialogs, { controller: result.current }));
  const dialog = await waitFor(() => {
    const el = document.querySelector('[role="dialog"]');
    expect(el).not.toBeNull();
    return el;
  });

  const errorBox = within(dialog).getByTestId('can-remove-error-empty');
  expect(errorBox.getAttribute('role')).toBe('alert');
  expect(errorBox.textContent).not.toContain('上方错误详情');
  expect(errorBox.textContent).not.toMatch(/error above/i);
  const reasonEl = within(dialog).getByTestId('can-remove-error-reason');
  expect(reasonEl.textContent).toContain('ARXML cluster lock timeout on /Extract/ChassisCan');
  expect(within(dialog).getByTestId('can-remove-confirm-btn').disabled).toBe(true);
  // Card body owns the single "no channels or routes changed" reassurance; footer stays concise
  expect(errorBox.textContent).toContain(translate('workflow.dbc.removeFailedNoMutation'));
  const footerStatus = within(dialog).getByTestId('can-remove-footer-status').textContent;
  expect(footerStatus).toBe(translate('workflow.dbc.removeFooterFailed'));
  expect(footerStatus).not.toContain('通道与路由未发生变更');

  // Verify English copy also avoids dangling "error above"
  act(() => previewLanguage('en'));
  expect(within(dialog).getByTestId('can-remove-error-empty').textContent).not.toMatch(
    /error above/i,
  );
  expect(within(dialog).getByTestId('can-remove-retry-btn').textContent).toContain(
    translate('workflow.dbc.removeRetry'),
  );
  act(() => previewLanguage('zh-CN'));

  // 4. Clicking Retry re-runs preflight and recovers cleanly when preview succeeds
  await act(async () => {
    fireEvent.click(within(dialog).getByTestId('can-remove-retry-btn'));
  });
  view.rerender(React.createElement(PreviewDialogs, { controller: result.current }));
  expect(previewAttempts).toBe(2);
  expect(result.current.canChannelRemovalError).toBeNull();
  expect(result.current.canChannelRemovalPreview?.channelName).toBe('ChassisCan');
  expect(within(dialog).getByTestId('can-remove-preview')).toBeTruthy();

  // 5. Closing without confirming leaves channels & routes completely unchanged
  act(() => {
    fireEvent.click(within(dialog).getByTestId('can-remove-cancel-btn'));
  });
  expect(result.current.canChannelRemovalOpen).toBe(false);
  expect(applyCalls).toBe(0);
  expect(result.current.workspace?.dirty).toBe(false);
  view.unmount();
});
