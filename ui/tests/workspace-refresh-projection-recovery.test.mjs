// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { useWorkbench } from '../src/app/useWorkbench';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { formatSignalScaling } from '../src/features/views/model';
import { previewLanguage } from '../src/i18n';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';
import {
  EXTRACT_SCALING_ARXML,
  SERVER_TRANSFORM_BIND_REQ,
  installRefreshQueueWindowShims,
  makeAssemblyProjection,
  makeDbcLikeProjection,
  makeDualChannelGatewayProjection,
  makeGatewayProjection,
  makeInspection,
} from './support/refresh-queue-fixtures.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(undefined),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

installRefreshQueueWindowShims();

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
});

test('BUG-03 honest failures: real gateway, assembly, and validation failures surface visibly with retry recovery and no infinite loop', async () => {
  let gatewayShouldFail = true;
  let assemblyShouldFail = true;
  let inspectShouldFail = true;
  let gatewayCalls = 0;
  let assemblyCalls = 0;
  let pendingExternalConsumed = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-3:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-3:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/fail.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'FailureTestEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-3:1' }));
    }
    if (command === 'read_project_source') return reply(args, EXTRACT_SCALING_ARXML);
    if (command === 'testbench_status') return reply(args, null);
    if (command === 'gateway_projection') {
      gatewayCalls += 1;
      if (gatewayShouldFail) throw new Error('Simulated PduR gateway read I/O failure');
      return reply(args, makeGatewayProjection({ revision: 'inst-3:1' }));
    }
    if (command === 'assembly_projection') {
      assemblyCalls += 1;
      if (assemblyShouldFail) throw new Error('Simulated SWC assembly read I/O failure');
      return reply(args, makeAssemblyProjection({ revision: 'inst-3:1', bound: false }));
    }
    if (command === 'inspect_integration') {
      if (inspectShouldFail) throw new Error('Simulated integration inspection failure');
      return reply(args, makeInspection());
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));

  // Initial auto-validation fails honestly -> statusbar shows failed + red icon
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('failed');
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).not.toBeNull();
  });

  // Navigate to Communication -> Gateway tab -> real failure banner shown without infinite retry loop
  const commNavBtn = view.getByRole('button', { name: '通信与路由' });
  fireEvent.click(commNavBtn);
  await waitFor(() => expect(view.getByTestId('comm-channel-tab-GW')).toBeTruthy());
  expect(view.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  fireEvent.click(view.getByTestId('comm-channel-tab-GW'));
  await waitFor(() => {
    const banner = view.getByTestId('gw-load-error-banner');
    expect(banner.textContent).toContain('Simulated PduR gateway read I/O failure');
  });
  const gatewayCallsAfterError = gatewayCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(gatewayCalls).toBe(gatewayCallsAfterError);

  // Retry gateway read -> recovers cleanly
  gatewayShouldFail = false;
  fireEvent.click(view.getByTestId('gw-retry-projection-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('gw-load-error-banner')).toBeNull();
    expect(view.getByTestId('comm-channel-tab-GW').textContent).toContain('0 条路由');
  });

  // Navigate to Scheduling -> real assembly failure banner shown without infinite loop -> Retry recovers
  const schedNavBtn = view.getByRole('button', { name: '组件与调度' });
  fireEvent.click(schedNavBtn);
  await waitFor(() => {
    const banner = view.getByTestId('sched-assembly-error-banner');
    expect(banner.textContent).toContain('Simulated SWC assembly read I/O failure');
  });
  const assemblyCallsAfterError = assemblyCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(assemblyCalls).toBe(assemblyCallsAfterError);

  assemblyShouldFail = false;
  fireEvent.click(view.getByTestId('sched-assembly-retry-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('sched-assembly-error-banner')).toBeNull();
    expect(view.getByTestId('scheduling-view').textContent).toContain('ServerTransform');
  });

  // Recover validation by opening Problems and clicking re-validate
  inspectShouldFail = false;
  fireEvent.click(view.getByTestId('statusbar-validation'));
  await waitFor(() => expect(view.getByTestId('problems-validate-btn')).toBeTruthy());
  fireEvent.click(view.getByTestId('problems-validate-btn'));
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });
});

test('BUG-17④ zero transient placeholders: never flashes Controller, uint16 · raw, or stale 4 条路由 while extract and gateway load', async () => {
  expect(formatSignalScaling(null)).toBe('1 · raw');
  expect(formatSignalScaling(undefined)).not.toContain('uint16');

  const extractGate = Promise.withResolvers();
  native.invoke.mockImplementation(async (command) => {
    if (command === 'read_project_source') return extractGate.promise;
    return { inputFingerprint: 'inst-4:1', capabilities: mockCapabilities(), value: null };
  });

  const projection = makeDbcLikeProjection({
    fingerprint: 'inst-4:1',
    clusterName: 'rivian_primary_actuator',
    sourceSha: 'sha-unique-bug17-loading-test',
  });
  const loadingController = mockController({
    native: true,
    workspace: mockWorkspace({ name: 'RivianActuator' }),
    capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-4:1' }),
    projection,
    integrationInspection: null,
    gatewayProjection: null,
    gatewayProjectionStatus: 'loading',
    gatewayProjectionFingerprint: null,
  });

  const view = render(React.createElement(CommunicationView, { controller: loadingController }));

  // Frame 0 while extract ARXML + gateway_projection + inspect_integration are still in-flight:
  // 1) Real cluster name is resolved directly from projection — NEVER "Controller"
  expect(view.getByTestId('comm-channel-tab-rivian_primary_actuator')).toBeTruthy();
  expect(view.queryByTestId('comm-channel-tab-Controller')).toBeNull();
  // 2) Signal scaling shows "—" while extract metadata loads — NEVER "uint16 · raw"
  const scaleCell = view.container.querySelector('[data-signal-scale="com-sig-torque"]');
  expect(scaleCell?.textContent).toBe('—');
  expect(view.container.textContent).not.toContain('uint16 · raw');
  // 3) Gateway tab shows loading state — NEVER fallback "4 条路由"
  const gwTab = view.getByTestId('comm-channel-tab-GW');
  expect(gwTab.textContent).not.toContain('4 条路由');
  expect(gwTab.textContent).toContain('正在加载配置');

  // Resolve extract ARXML and gateway projection -> settles cleanly with real scaling and real 0 routes
  await act(async () => {
    extractGate.resolve({
      inputFingerprint: 'inst-4:1',
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-4:1' }),
      value: EXTRACT_SCALING_ARXML,
    });
    await Promise.resolve();
  });

  const readyController = mockController({
    ...loadingController,
    gatewayProjection: makeGatewayProjection({ revision: 'inst-4:1' }),
    gatewayProjectionStatus: 'ready',
    gatewayProjectionFingerprint: 'inst-4:1',
  });
  view.rerender(React.createElement(CommunicationView, { controller: readyController }));

  await waitFor(() => {
    expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
      '×0.125 + 0 Nm · raw',
    );
    expect(view.getByTestId('comm-channel-tab-GW').textContent).toContain('0 条路由');
  });
});

test('P1-1b: write succeeds then main project_projection fails -> honest error state (no fake success), Retry resyncs R+1 main and derived reads without repeating the write', async () => {
  let rev = 1;
  let failNextMainProjection = false;
  let assemblyWriteCalls = 0;
  let gatewayWriteCalls = 0;
  let dbcAddWriteCalls = 0;
  const mainProjectionFingerprints = [];
  const derivedFingerprints = [];

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p1b:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p1b:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'MainProjFailEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      mainProjectionFingerprints.push(args.fingerprint);
      if (failNextMainProjection) {
        failNextMainProjection = false;
        throw new Error('Transient main projection I/O failure');
      }
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p1b:${rev}`, dirty: rev > 1 }));
    }
    if (command === 'assembly_projection') {
      derivedFingerprints.push(`asm:${args.fingerprint}`);
      return reply(args, makeAssemblyProjection({ revision: `inst-p1b:${rev}`, bound: rev >= 2 }));
    }
    if (command === 'gateway_projection') {
      derivedFingerprints.push(`gw:${args.fingerprint}`);
      return reply(args, makeGatewayProjection({ revision: `inst-p1b:${rev}` }));
    }
    if (command === 'inspect_integration') {
      derivedFingerprints.push(`inspect:${args.fingerprint}`);
      return reply(args, makeInspection());
    }
    if (command === 'apply_assembly_change') {
      assemblyWriteCalls += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'MainProjFailEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 1,
        path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
      });
    }
    if (command === 'apply_gateway_change') {
      gatewayWriteCalls += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'MainProjFailEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 2,
        path: '/Ecuc/PduR/Gw_A_to_B',
      });
    }
    if (command === 'preview_dbc_channel_addition') {
      return reply(args, {
        suggestedChannelName: 'AuxCan',
        selectedEcuNode: 'ActuatorEcu',
        effectiveFdEnabled: false,
        effectiveNominalBitrate: 500000,
        effectiveDataBitrate: null,
        revision: `inst-p1b:${rev}`,
        canApply: true,
        files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
      });
    }
    if (command === 'apply_dbc_channel_addition') {
      dbcAddWriteCalls += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'MainProjFailEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        stats: { channelName: 'AuxCan', addedFrames: 2, addedSignals: 4, remappedCount: 0 },
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p1b.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => expect(result.current.assemblyProjection?.revision).toBe('inst-p1b:1'));

  // 1) Assembly write commits (rev 1 -> 2), first project_projection rejects
  failNextMainProjection = true;
  await act(async () => {
    await result.current.applyAssemblyChange(SERVER_TRANSFORM_BIND_REQ, { revision: 'inst-p1b:1' });
  });
  expect(assemblyWriteCalls).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.assemblyProjectionStatus).toBe('error');
  expect(result.current.notice?.tone).not.toBe('success');

  // Clicking Retry (loadAssemblyProjection({ force: true })) MUST first resync main projection at inst-p1b:2,
  // then load assembly_projection at inst-p1b:2 without ever re-invoking apply_assembly_change!
  await act(async () => {
    await result.current.loadAssemblyProjection({ force: true });
  });
  expect(assemblyWriteCalls).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p1b:2');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.assemblyProjection?.revision).toBe('inst-p1b:2');
  expect(result.current.assemblyProjectionStatus).toBe('ready');
  expect(derivedFingerprints).toContain('asm:inst-p1b:2');

  // 2) Gateway write commits (rev 2 -> 3), first project_projection rejects -> Retry recovers without re-writing
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjection?.revision).toBe('inst-p1b:2'));
  failNextMainProjection = true;
  await act(async () => {
    await result.current.applyGatewayChange(
      { deletePduR: { path: '/Ecuc/PduR/Gw_A_to_B' } },
      { revision: 'inst-p1b:2' },
    );
  });
  expect(gatewayWriteCalls).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.gatewayProjectionStatus).toBe('error');
  expect(result.current.notice?.tone).not.toBe('success');

  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(gatewayWriteCalls).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p1b:3');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p1b:3');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(derivedFingerprints).toContain('gw:inst-p1b:3');

  // 3) DBC channel addition commits (rev 3 -> 4), first project_projection rejects -> MUST NOT overwrite error with success toast!
  await act(async () => {
    await result.current.previewDbcChannelAddition({
      dbcPath: '/dbc/aux.dbc',
      channelName: 'AuxCan',
      ecuNode: 'ActuatorEcu',
      fdMode: 'classic',
      nominalBitrate: '500',
      dataBitrate: '',
      encoding: 'auto',
    });
  });
  failNextMainProjection = true;
  await act(async () => {
    await result.current.confirmDbcChannelAddition();
  });
  expect(dbcAddWriteCalls).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.gatewayProjectionStatus).toBe('error');
  expect(result.current.notice?.tone).toBe('error');

  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(dbcAddWriteCalls).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p1b:4');
  expect(result.current.gatewayProjection?.revision).toBe('inst-p1b:4');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(
    mainProjectionFingerprints.filter((fp) => fp === 'inst-p1b:4').length,
  ).toBeGreaterThanOrEqual(2);
});

test('P1-4a: dual-channel gateway shows em-dash, no empty-routes claim, and disabled + Add button while loading or errored, then recovers real routes on Retry', async () => {
  const gwDeferred = Promise.withResolvers();
  let gwPhase = 'pending';
  let pendingExternalConsumed = false;
  const twoChannelGateway = makeDualChannelGatewayProjection({ revision: 'inst-p14a:1' });

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-p14a:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p14a:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/p14a.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DualBusGwEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p14a:1' }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: 'inst-p14a:1', bound: false }));
    }
    if (command === 'inspect_integration') return reply(args, makeInspection());
    if (command === 'read_project_source') return reply(args, EXTRACT_SCALING_ARXML);
    if (command === 'gateway_projection') {
      if (gwPhase === 'pending') return gwDeferred.promise;
      if (gwPhase === 'fail') throw new Error('Simulated dual-bus gateway load error');
      return reply(args, twoChannelGateway);
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByTestId('statusbar-validation')).toBeTruthy());

  // Switch to Communication -> Gateway tab while gateway_projection is still pending
  fireEvent.click(view.getByRole('button', { name: '通信与路由' }));
  await waitFor(() => expect(view.getByTestId('comm-channel-tab-GW')).toBeTruthy());
  expect(view.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  fireEvent.click(view.getByTestId('comm-channel-tab-GW'));

  await waitFor(() => expect(view.getByTestId('gw-loading-banner')).toBeTruthy());
  // Loading state: counts must be em-dash (not 0), no empty-routes card, + Add disabled
  expect(view.getByTestId('gw-mode-pdur').textContent).toContain('—');
  expect(view.getByTestId('gw-mode-com').textContent).toContain('—');
  expect(view.getByTestId('gw-mode-other').textContent).toContain('—');
  expect(view.queryByTestId('gw-pdur-empty')).toBeNull();
  expect(view.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);

  // Reject pending gateway_projection -> error state: STILL em-dash, NO empty-routes card, + Add disabled, error+Retry visible
  gwPhase = 'fail';
  await act(async () => {
    gwDeferred.reject(new Error('Simulated dual-bus gateway load error'));
    await Promise.resolve();
  });
  await waitFor(() => expect(view.getByTestId('gw-load-error-banner')).toBeTruthy());
  expect(view.getByTestId('gw-load-error-banner').textContent).toContain(
    'Simulated dual-bus gateway load error',
  );
  expect(view.getByTestId('gw-mode-pdur').textContent).toContain('—');
  expect(view.queryByTestId('gw-pdur-empty')).toBeNull();
  expect(view.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);

  // Click Retry -> succeeds with 1 real PduR route -> real count + route card + enabled + Add restored!
  gwPhase = 'ready';
  fireEvent.click(view.getByTestId('gw-retry-projection-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('gw-load-error-banner')).toBeNull();
    expect(view.getByTestId('gw-mode-pdur').textContent).toContain('1');
    expect(view.getByTestId('gw-pdur-source-Gw_A_to_B')).toBeTruthy();
    expect(view.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(false);
  });
});

test('P1-4b: closing adjacent scheduling tab (single close and batch close) back to communication after an assembly edit never flashes 4 routes or 0 while gateway_projection is pending', async () => {
  let rev = 1;
  const pendingGwRev2 = Promise.withResolvers();
  const pendingGwRev3 = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p14b:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p14b:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'CloseTabGwEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(
        args,
        makeDbcLikeProjection({ fingerprint: `inst-p14b:${rev}`, dirty: rev > 1 }),
      );
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: `inst-p14b:${rev}`, bound: rev > 1 }));
    }
    if (command === 'inspect_integration') return reply(args, makeInspection());
    if (command === 'gateway_projection') {
      if (rev === 2) return pendingGwRev2.promise;
      if (rev === 3) return pendingGwRev3.promise;
      return reply(args, makeGatewayProjection({ revision: `inst-p14b:${rev}` }));
    }
    if (command === 'apply_assembly_change') {
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'CloseTabGwEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: rev - 1,
        path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p14b.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjectionStatus).toBe('ready'));

  // Open Scheduling tab right next to Communication, then edit assembly (rev 1 -> 2)
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => expect(result.current.assemblyProjection?.revision).toBe('inst-p14b:1'));
  await act(async () => {
    await result.current.applyAssemblyChange(SERVER_TRANSFORM_BIND_REQ, {
      revision: 'inst-p14b:1',
    });
  });
  expect(result.current.gatewayProjectionStatus).toBe('idle');

  // 1) Close single adjacent Scheduling tab -> lands directly back on Communication with status === 'loading' on Frame 0!
  await act(async () => {
    await result.current.closeDocument({ kind: 'scheduling' });
  });
  expect(result.current.activeDocument.kind).toBe('communication');
  expect(result.current.gatewayProjectionStatus).toBe('loading');

  // Render CommunicationView right on Frame 0 while gateway_projection rev 2 is still pending
  const view1 = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(view1.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  expect(view1.getByTestId('comm-channel-tab-GW').textContent).not.toContain('0 条路由');
  expect(view1.getByTestId('comm-channel-tab-GW').textContent).toContain('正在加载配置');
  view1.unmount();

  await act(async () => {
    pendingGwRev2.resolve(
      reply({ fingerprint: 'inst-p14b:2' }, makeGatewayProjection({ revision: 'inst-p14b:2' })),
    );
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.gatewayProjectionStatus).toBe('ready'));

  // 2) Batch close (closeOtherDocuments) back to Communication after another edit (rev 2 -> 3)
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await act(async () => {
    await result.current.applyAssemblyChange(SERVER_TRANSFORM_BIND_REQ, {
      revision: 'inst-p14b:2',
    });
  });
  await act(async () => {
    await result.current.closeOtherDocuments({ kind: 'communication' });
  });
  expect(result.current.activeDocument.kind).toBe('communication');
  expect(result.current.gatewayProjectionStatus).toBe('loading');

  const view2 = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(view2.getByTestId('comm-channel-tab-GW').textContent).not.toContain('4 条路由');
  expect(view2.getByTestId('comm-channel-tab-GW').textContent).toContain('正在加载配置');
  view2.unmount();

  await act(async () => {
    pendingGwRev3.resolve(
      reply({ fingerprint: 'inst-p14b:3' }, makeGatewayProjection({ revision: 'inst-p14b:3' })),
    );
    await Promise.resolve();
  });
});

test('P2-3: extract ARXML read failure keeps scaling as em-dash (never 1 · raw), shows retryable error with no auto-loop, and recovers real scaling on Retry', async () => {
  let failExtractRead = true;
  let readSourceCalls = 0;

  native.invoke.mockImplementation(async (command) => {
    if (command === 'read_project_source') {
      readSourceCalls += 1;
      if (failExtractRead) {
        throw new Error('Simulated extract ARXML read permission error');
      }
      return {
        inputFingerprint: 'inst-p23:1',
        capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-p23:1' }),
        value: EXTRACT_SCALING_ARXML,
      };
    }
    return { inputFingerprint: 'inst-p23:1', capabilities: mockCapabilities(), value: null };
  });

  const projection = makeDbcLikeProjection({
    fingerprint: 'inst-p23:1',
    clusterName: 'rivian_primary_actuator',
    sourceSha: 'sha-unique-p23-extract-fail-test',
  });
  const controller = mockController({
    native: true,
    workspace: mockWorkspace({ name: 'ExtractRetryEcu' }),
    capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: 'inst-p23:1' }),
    projection,
    integrationInspection: makeInspection(),
    gatewayProjection: makeGatewayProjection({ revision: 'inst-p23:1' }),
    gatewayProjectionStatus: 'ready',
    gatewayProjectionFingerprint: 'inst-p23:1',
  });

  const view = render(React.createElement(CommunicationView, { controller }));

  // Extract read fails -> shows error banner + Retry, scale cell STAYS "—" (NEVER "1 · raw"!)
  await waitFor(() => {
    const banner = view.getByTestId('comm-extract-error-banner');
    expect(banner.textContent).toContain('Simulated extract ARXML read permission error');
  });
  const scaleCell = view.container.querySelector('[data-signal-scale="com-sig-torque"]');
  expect(scaleCell?.textContent).toBe('—');
  expect(view.container.textContent).not.toContain('1 · raw');
  expect(view.container.textContent).not.toContain('uint16 · raw');

  // Verify zero auto-retry loop
  const callsAfterFail = readSourceCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(readSourceCalls).toBe(callsAfterFail);

  // Click Retry -> recovers real physical scaling ×0.125 + 0 Nm · raw
  failExtractRead = false;
  fireEvent.click(view.getByTestId('comm-extract-retry-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('comm-extract-error-banner')).toBeNull();
    expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
      '×0.125 + 0 Nm · raw',
    );
  });
});

test('P2-4: malformed assembly_projection payload missing compositions enters error state with zero re-entry loop and recovers on Retry', async () => {
  let returnMalformed = true;
  let assemblyCalls = 0;
  let pendingExternalConsumed = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-p24:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p24:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/p24.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(
        args,
        mockWorkspace({ name: 'MalformedAssemblyEcu', integrationCandidate: true }),
      );
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p24:1' }));
    }
    if (command === 'inspect_integration') return reply(args, makeInspection());
    if (command === 'assembly_projection') {
      assemblyCalls += 1;
      if (returnMalformed) return reply(args, {});
      return reply(args, makeAssemblyProjection({ revision: 'inst-p24:1', bound: false }));
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByTestId('statusbar-validation')).toBeTruthy());

  fireEvent.click(view.getByRole('button', { name: '组件与调度' }));
  await waitFor(() => {
    expect(view.getByTestId('sched-assembly-error-banner')).toBeTruthy();
  });

  // Ensure NO infinite loading -> idle -> loading re-entry loop!
  const callsAfterMalformed = assemblyCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(assemblyCalls).toBe(callsAfterMalformed);

  // Clicking Retry with valid payload recovers cleanly
  returnMalformed = false;
  fireEvent.click(view.getByTestId('sched-assembly-retry-btn'));
  await waitFor(() => {
    expect(view.queryByTestId('sched-assembly-error-banner')).toBeNull();
    expect(view.getByTestId('scheduling-view').textContent).toContain('ServerTransform');
  });
});

test('R3 P2-2 (F4): after DBC add + main projection failure, two consecutive retries (retry 1 main ok/gw fail, retry 2 gw ok) still run R+1 validation with write count = 1 and no loop', async () => {
  let rev = 1;
  let dbcAddWrites = 0;
  let failNextMainProj = false;
  let failNextGateway = false;
  const inspectFingerprints = [];

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p22:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p22:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'TwoRetryEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      if (failNextMainProj) {
        failNextMainProj = false;
        throw new Error('Main projection failed after DBC add');
      }
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p22:${rev}`, dirty: rev > 1 }));
    }
    if (command === 'gateway_projection') {
      if (failNextGateway) {
        failNextGateway = false;
        throw new Error('Transient gateway failure on retry 1');
      }
      return reply(args, makeGatewayProjection({ revision: `inst-p22:${rev}` }));
    }
    if (command === 'inspect_integration') {
      inspectFingerprints.push(args.fingerprint);
      return reply(args, makeInspection());
    }
    if (command === 'preview_dbc_channel_addition') {
      return reply(args, {
        suggestedChannelName: 'AuxBus',
        selectedEcuNode: 'ActuatorEcu',
        effectiveFdEnabled: false,
        effectiveNominalBitrate: 500000,
        effectiveDataBitrate: null,
        revision: `inst-p22:${rev}`,
        canApply: true,
        files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
      });
    }
    if (command === 'apply_dbc_channel_addition') {
      dbcAddWrites += 1;
      rev += 1;
      return reply(args, {
        workspace: mockWorkspace({ name: 'TwoRetryEcu', dirty: true, integrationCandidate: true }),
        stats: { channelName: 'AuxBus', addedFrames: 2, addedSignals: 4, remappedCount: 0 },
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p22.autra');
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));

  await act(async () => {
    await result.current.previewDbcChannelAddition({
      dbcPath: '/dbc/aux.dbc',
      channelName: 'AuxBus',
      ecuNode: 'ActuatorEcu',
      fdMode: 'classic',
      nominalBitrate: '500',
      dataBitrate: '',
      encoding: 'auto',
    });
  });

  // DBC add commits (rev 1 -> 2), main project_projection fails
  failNextMainProj = true;
  await act(async () => {
    await result.current.confirmDbcChannelAddition();
  });
  expect(dbcAddWrites).toBe(1);
  expect(result.current.projectionStatus).toBe('error');
  expect(result.current.stages.validate.state).toBe('failed');

  // Retry #1: main projection succeeds (R+1), gateway_projection fails -> R+1 validation MUST STILL RUN!
  failNextGateway = true;
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(dbcAddWrites).toBe(1);
  expect(result.current.projection?.inputFingerprint).toBe('inst-p22:2');
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.gatewayProjectionStatus).toBe('error');
  await waitFor(() => {
    expect(inspectFingerprints).toContain('inst-p22:2');
    expect(result.current.stages.validate.state).toBe('done');
  });

  // Retry #2: gateway_projection succeeds -> everything ready, write count still 1, no auto-loop!
  await act(async () => {
    await result.current.loadGatewayProjection({ force: true });
  });
  expect(dbcAddWrites).toBe(1);
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  expect(result.current.stages.validate.state).toBe('done');
  const inspectCountAtEnd = inspectFingerprints.filter((fp) => fp === 'inst-p22:2').length;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(inspectFingerprints.filter((fp) => fp === 'inst-p22:2').length).toBe(inspectCountAtEnd);
  expect(inspectCountAtEnd).toBe(1);
});

test('R3 P2-4 (F6): waiting for delayed-succeeding project_projection after normal gateway and assembly edits shows loading state with zero error banner', async () => {
  let rev = 1;
  const heldMainProjRev2 = Promise.withResolvers();
  const heldMainProjRev3 = Promise.withResolvers();

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: `inst-p24f6:${rev}`,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? `inst-p24f6:${rev}`,
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      rev = 1;
      return reply(args, mockWorkspace({ name: 'DelayedMainProjEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      if (args.fingerprint === 'inst-p24f6:2') return heldMainProjRev2.promise;
      if (args.fingerprint === 'inst-p24f6:3') return heldMainProjRev3.promise;
      return reply(args, makeDbcLikeProjection({ fingerprint: `inst-p24f6:${rev}` }));
    }
    if (command === 'gateway_projection') {
      return reply(args, makeGatewayProjection({ revision: `inst-p24f6:${rev}` }));
    }
    if (command === 'assembly_projection') {
      return reply(
        args,
        makeAssemblyProjection({ revision: `inst-p24f6:${rev}`, bound: rev >= 3 }),
      );
    }
    if (command === 'inspect_integration') return reply(args, makeInspection());
    if (command === 'apply_gateway_change') {
      rev = 2;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'DelayedMainProjEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 1,
        path: '/Ecuc/PduR/Gw_A_to_B',
      });
    }
    if (command === 'apply_assembly_change') {
      rev = 3;
      return reply(args, {
        workspace: mockWorkspace({
          name: 'DelayedMainProjEcu',
          dirty: true,
          integrationCandidate: true,
        }),
        historyDepth: 2,
        path: '/Ecuc/Rte/ServerLeft/RteEventToTaskMapping_0',
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p24f6.autra');
  });
  act(() => {
    result.current.openDocument({ kind: 'communication' });
  });
  await waitFor(() => expect(result.current.gatewayProjection?.revision).toBe('inst-p24f6:1'));

  // 1) Gateway edit commits (rev 1 -> 2), project_projection delayed -> CommunicationView MUST show loading, ZERO error banner!
  let gwApplyPromise;
  act(() => {
    gwApplyPromise = result.current.applyGatewayChange(
      { deletePduR: { path: '/Ecuc/PduR/Gw_A_to_B' } },
      { revision: 'inst-p24f6:1' },
    );
  });
  await waitFor(() => expect(result.current.projectionStatus).toBe('loading'));

  const commView = render(React.createElement(CommunicationView, { controller: result.current }));
  expect(commView.queryByTestId('comm-projection-error-banner')).toBeNull();
  fireEvent.click(commView.getByTestId('comm-channel-tab-GW'));
  expect(commView.queryByTestId('gw-load-error-banner')).toBeNull();
  expect(commView.getByTestId('gw-loading-banner')).toBeTruthy();
  expect(commView.getByTestId('gw-add-pdur-btn').hasAttribute('disabled')).toBe(true);

  await act(async () => {
    heldMainProjRev2.resolve(
      reply(
        { fingerprint: 'inst-p24f6:2' },
        makeDbcLikeProjection({ fingerprint: 'inst-p24f6:2', dirty: true }),
      ),
    );
    await gwApplyPromise;
  });
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.gatewayProjectionStatus).toBe('ready');
  commView.unmount();

  // 2) Assembly edit commits (rev 2 -> 3), project_projection delayed -> SchedulingView MUST show loading, ZERO error banner!
  act(() => {
    result.current.openDocument({ kind: 'scheduling' });
  });
  await waitFor(() => expect(result.current.assemblyProjection?.revision).toBe('inst-p24f6:2'));

  let asmApplyPromise;
  act(() => {
    asmApplyPromise = result.current.applyAssemblyChange(SERVER_TRANSFORM_BIND_REQ, {
      revision: 'inst-p24f6:2',
    });
  });
  await waitFor(() => expect(result.current.projectionStatus).toBe('loading'));

  const schedView = render(React.createElement(SchedulingView, { controller: result.current }));
  expect(schedView.queryByTestId('sched-assembly-error-banner')).toBeNull();

  await act(async () => {
    heldMainProjRev3.resolve(
      reply(
        { fingerprint: 'inst-p24f6:3' },
        makeDbcLikeProjection({ fingerprint: 'inst-p24f6:3', dirty: true }),
      ),
    );
    await asmApplyPromise;
  });
  expect(result.current.projectionStatus).toBe('ready');
  expect(result.current.assemblyProjectionStatus).toBe('ready');
  schedView.unmount();
});

test('R3 P2-5 (F7): initial project_projection failure (projection === null) shows reachable error and Retry on both CommunicationView and SchedulingView without reopening project', async () => {
  for (const targetNav of ['communication', 'scheduling']) {
    cleanup();
    native.invoke.mockReset();

    let failFirstMainProj = true;
    let pendingExternalConsumed = false;
    const currentCaps = () =>
      mockCapabilities({
        language: 'zh-CN',
        hasWorkspace: true,
        fingerprint: 'inst-p25f7:1',
        hasPendingExternalOpen: !pendingExternalConsumed,
      });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? 'inst-p25f7:1',
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'take_pending_external_open') {
        if (pendingExternalConsumed) return null;
        pendingExternalConsumed = true;
        return { kind: 'project', paths: ['/workspace/p25f7.autra'] };
      }
      if (command === 'open_member_project') {
        return reply(args, mockWorkspace({ name: 'InitProjFailEcu', integrationCandidate: true }));
      }
      if (command === 'project_projection') {
        if (failFirstMainProj) {
          failFirstMainProj = false;
          throw new Error('Initial main project_projection I/O failure');
        }
        return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p25f7:1' }));
      }
      if (command === 'gateway_projection') {
        return reply(args, makeGatewayProjection({ revision: 'inst-p25f7:1' }));
      }
      if (command === 'assembly_projection') {
        return reply(args, makeAssemblyProjection({ revision: 'inst-p25f7:1', bound: false }));
      }
      if (command === 'inspect_integration') return reply(args, makeInspection());
      if (command === 'read_project_source') return reply(args, EXTRACT_SCALING_ARXML);
      return reply(args, null);
    });

    const view = render(React.createElement(App));
    await waitFor(() =>
      expect(view.getByTestId('workspace-name').textContent).toBe('InitProjFailEcu'),
    );

    if (targetNav === 'communication') {
      fireEvent.click(view.getByRole('button', { name: '通信与路由' }));
      await waitFor(() => {
        const banner = view.getByTestId('comm-projection-error-banner');
        expect(banner.textContent).toContain('Initial main project_projection I/O failure');
      });
      fireEvent.click(view.getByTestId('comm-projection-retry-btn'));
      await waitFor(() => {
        expect(view.queryByTestId('comm-projection-error-banner')).toBeNull();
        expect(view.getByTestId('comm-channel-tab-GW')).toBeTruthy();
      });
    } else {
      fireEvent.click(view.getByRole('button', { name: '组件与调度' }));
      await waitFor(() => {
        const banner = view.getByTestId('sched-assembly-error-banner');
        expect(banner.textContent).toContain('Initial main project_projection I/O failure');
      });
      fireEvent.click(view.getByTestId('sched-assembly-retry-btn'));
      await waitFor(() => {
        expect(view.queryByTestId('sched-assembly-error-banner')).toBeNull();
        expect(view.getByTestId('scheduling-view').textContent).toContain('ServerTransform');
      });
    }
  }
});

test('R3 P2-6 (F8): extract ARXML read failure is scoped by projection fingerprint so same-sha256 R+1 revision auto-recovers real scaling while same-revision failure never loops', async () => {
  let readCallsRev1 = 0;
  let readCallsRev2 = 0;
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'read_project_source') {
      if (args.fingerprint === 'inst-p26f8:1') {
        readCallsRev1 += 1;
        throw new Error('Stale revision R extract read failed');
      }
      readCallsRev2 += 1;
      return {
        inputFingerprint: args.fingerprint,
        capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: args.fingerprint }),
        value: EXTRACT_SCALING_ARXML,
      };
    }
    return null;
  });

  const makeCtrlForRev = (rev) =>
    mockController({
      native: true,
      workspace: mockWorkspace({ name: 'ExtractFpScopeEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true, fingerprint: `inst-p26f8:${rev}` }),
      projection: makeDbcLikeProjection({
        fingerprint: `inst-p26f8:${rev}`,
        sourceSha: 'sha-p26-unchanged-content',
      }),
      projectionStatus: 'ready',
      integrationInspection: makeInspection(),
      gatewayProjection: makeGatewayProjection({ revision: `inst-p26f8:${rev}` }),
      gatewayProjectionStatus: 'ready',
      gatewayProjectionFingerprint: `inst-p26f8:${rev}`,
    });

  const view = render(React.createElement(CommunicationView, { controller: makeCtrlForRev(1) }));

  // Revision R fails -> displays error banner + "—", zero auto-retry loop on same R
  await waitFor(() => expect(view.getByTestId('comm-extract-error-banner')).toBeTruthy());
  expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
    '—',
  );
  const rev1Count = readCallsRev1;
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(readCallsRev1).toBe(rev1Count);

  // Revision R+1 arrives with the EXACT SAME sourceSha -> auto-retries once and recovers real scaling!
  view.rerender(React.createElement(CommunicationView, { controller: makeCtrlForRev(2) }));
  await waitFor(() => {
    expect(view.queryByTestId('comm-extract-error-banner')).toBeNull();
    expect(view.container.querySelector('[data-signal-scale="com-sig-torque"]')?.textContent).toBe(
      '×0.125 + 0 Nm · raw',
    );
  });
  expect(readCallsRev2).toBe(1);
});
