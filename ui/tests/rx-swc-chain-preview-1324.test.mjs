// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const tauriMock = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: tauriMock.invoke }));

import { chooseSelectOption } from './support/select.mjs';
import { makeDualChannelCommProjection } from './support/testbench-fixtures.mjs';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import {
  createViewNavigationMemoryStore,
  ViewNavigationMemoryProvider,
} from '../src/app/viewNavigationMemory';
import { workbenchCommands } from '../src/app/commands';
import { createAssemblyActions } from '../src/features/editing/assemblyActions';
import { createBatchEditing } from '../src/features/editing/batchEditing';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { CommFrameDetailPane } from '../src/features/views/CommFrameDetailPane';
import { analyzeFrameBitLayout } from '../src/features/views/bitLayout';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { Button } from '../src/shared/ui';
import { message, previewLanguage, ProductError } from '../src/i18n';

class MockResizeObserver {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  globalThis.ResizeObserver = MockResizeObserver;
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  previewLanguage('system');
});

const COMP = '/Application/ReferenceComposition';
const TASK_ECU = '/Configuration/Os/Task_Ecu';
const EV_APP = '/Configuration/Os/Ev_App';
const ALARM_APP = '/Configuration/Os/Alarm_App';
const ECHO_INST = `${COMP}/EchoApplicationInstance`;
const LEFT_DOOR = `${COMP}/LeftDoor`;
const RIGHT_DOOR = `${COMP}/RightDoor`;
const LEGACY_INST = `${COMP}/LegacyBodyCtrl`;

function makeTimingEvent(overrides = {}) {
  return {
    instance: ECHO_INST,
    event: '/Application/EchoApplication/Behavior/Periodic20ms',
    kind: 'TIMING-EVENT',
    runnable: '/Application/EchoApplication/Behavior/Periodic',
    periodSeconds: '0.02',
    sourcePort: null,
    member: null,
    owner: '/Configuration/Rte/EchoApplication',
    mapping: '/Configuration/Rte/EchoApplication/Periodic20ms',
    state: 'bound',
    task: TASK_ECU,
    osEvent: EV_APP,
    position: 4,
    timingSource: ALARM_APP,
    bindingMode: 'mustBind',
    compatibleTasks: [TASK_ECU],
    compatibleTaskOptions: [],
    canCreateCompatibleTask: false,
    canConfigureInOs: true,
    compatibilityReason: null,
    ...overrides,
  };
}

function makeAssemblyProjection(overrides = {}) {
  return {
    revision: 'rev-1',
    readOnlyReason: null,
    compositions: [COMP],
    instances: [
      {
        composition: COMP,
        path: ECHO_INST,
        file: 'composition.arxml',
        typePath: '/Application/EchoApplication',
      },
      {
        composition: COMP,
        path: LEFT_DOOR,
        file: 'composition.arxml',
        typePath: '/Application/DoorCtrl',
      },
      {
        composition: COMP,
        path: RIGHT_DOOR,
        file: 'composition.arxml',
        typePath: '/Application/DoorCtrl',
      },
      {
        composition: COMP,
        path: LEGACY_INST,
        file: 'composition.arxml',
        typePath: '/Application/BodyCtrl',
      },
    ],
    types: [
      {
        path: '/Application/EchoApplication',
        file: 'application.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: false,
        instances: [ECHO_INST],
      },
      {
        path: '/Application/DoorCtrl',
        file: 'application.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: true,
        instances: [LEFT_DOOR, RIGHT_DOOR],
      },
      {
        path: '/Application/BodyCtrl',
        file: 'application.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: true,
        instances: [LEGACY_INST],
      },
      {
        path: COMP,
        file: 'composition.arxml',
        kind: 'COMPOSITION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: null,
        instances: [],
      },
    ],
    interfaces: [
      {
        path: '/Types/Uint16Interface',
        kind: 'SENDER-RECEIVER-INTERFACE',
        members: [
          {
            path: '/Types/Uint16Interface/Value',
            dataType: '/Types/uint16',
            queued: false,
            arguments: [],
            errors: [],
          },
        ],
      },
    ],
    ports: [
      {
        endpoint: { context: ECHO_INST, port: '/Application/EchoApplication/SpeedIn' },
        composition: COMP,
        direction: 'R',
        interface: '/Types/Uint16Interface',
        specs: [{ kind: 'NONQUEUED-RECEIVER-COM-SPEC', member: 'Value', queueLength: null }],
        connections: [],
        readOnlyReason: null,
      },
      {
        endpoint: { context: LEGACY_INST, port: '/Application/BodyCtrl/SpeedIn' },
        composition: COMP,
        direction: 'R',
        interface: '/Types/Uint16Interface',
        specs: [{ kind: 'NONQUEUED-RECEIVER-COM-SPEC', member: 'Value', queueLength: null }],
        connections: [],
        readOnlyReason: null,
      },
    ],
    connectors: [],
    tasks: [
      {
        path: TASK_ECU,
        extended: true,
        osEvents: [EV_APP],
        reservedPositions: [0, 1],
        priority: 10,
        isOwner: true,
      },
    ],
    events: [
      makeTimingEvent(),
      makeTimingEvent({
        instance: LEFT_DOOR,
        event: '/Application/DoorCtrl/Behavior/DoorTick',
        runnable: '/Application/DoorCtrl/Behavior/Step',
        owner: '/Configuration/Rte/LeftDoor',
        mapping: '/Configuration/Rte/LeftDoor/DoorTick',
        position: 5,
      }),
      makeTimingEvent({
        instance: RIGHT_DOOR,
        event: '/Application/DoorCtrl/Behavior/DoorTick',
        runnable: '/Application/DoorCtrl/Behavior/Step',
        owner: '/Configuration/Rte/RightDoor',
        mapping: '/Configuration/Rte/RightDoor/DoorTick',
        position: 6,
      }),
      makeTimingEvent({
        instance: LEGACY_INST,
        event: '/Application/BodyCtrl/Behavior/BodyStep',
        runnable: '/Application/BodyCtrl/Behavior/Step',
        owner: null,
        mapping: null,
        state: 'unknown',
        task: null,
        osEvent: null,
        position: null,
        timingSource: null,
        bindingMode: 'needsConfirmation',
        compatibleTasks: [],
        canConfigureInOs: false,
      }),
    ],
    timingSources: [ALARM_APP],
    generationDiagnostics: [],
    ...overrides,
  };
}

function makeReadyPreview(overrides = {}) {
  return {
    revision: 'rev-1',
    canApply: true,
    primaryPath: `${COMP}/VehicleSpeedReaderInstance`,
    signal: {
      comSignalPath: '/Config/Com/Sig_CAN0_VehicleSpeed',
      comPduPath: '/Config/Com/Pdu_CAN0_Chassis',
      systemSignalPath: '/Extract/VehicleSpeedSystemSignal',
      iSignalPath: '/Extract/VehicleSpeedSignal',
      signalMappingPath: '/Extract/ReferenceExtract/Mapping/SpeedMap',
      systemPduPath: '/Extract/ChassisPdu',
      framePath: '/Extract/ChassisFrame',
      frameTriggerPath: '/Extract/CanCluster/CAN0/ChassisTrigger',
      physicalChannelPath: '/Extract/CanCluster/CAN0',
      clusterPath: '/Extract/CanCluster',
      nativeType: 'uint16',
      bitLength: 16,
      timeoutMs: 60,
      initialValue: '0',
      scaleFactor: 0.1,
      scaleOffset: 0,
      unit: 'km/h',
    },
    reused: [
      {
        kind: 'comSignal',
        path: '/Config/Com/Sig_CAN0_VehicleSpeed',
        file: 'ecuc.arxml',
        detail: null,
      },
      {
        kind: 'portInterface',
        path: '/Types/Uint16Interface',
        file: 'types.arxml',
        detail: null,
      },
      {
        kind: 'osTask',
        path: TASK_ECU,
        file: 'ecuc.arxml',
        detail: null,
      },
    ],
    created: [
      {
        kind: 'swcType',
        path: '/Application/VehicleSpeedReader',
        file: 'application.arxml',
        detail: null,
      },
      {
        kind: 'swcInstance',
        path: `${COMP}/VehicleSpeedReaderInstance`,
        file: 'composition.arxml',
        detail: null,
      },
      {
        kind: 'signalMapping',
        path: '/Extract/ReferenceExtract/Mapping/SpeedReaderMap',
        file: 'extract.arxml',
        detail: null,
      },
    ],
    impactsOtherInstances: [
      {
        kind: 'existingSignalReader',
        instancePath: ECHO_INST,
        objectPath: '/Extract/VehicleSpeedSystemSignal',
        reason: '已有组件实例正在读取同一系统信号。',
      },
    ],
    blockers: [],
    files: [
      {
        path: 'application.arxml',
        changed: true,
        before: '<ELEMENTS>\n</ELEMENTS>',
        after:
          '<ELEMENTS>\n  <APPLICATION-SW-COMPONENT-TYPE><SHORT-NAME>VehicleSpeedReader</SHORT-NAME></APPLICATION-SW-COMPONENT-TYPE>\n</ELEMENTS>',
      },
      {
        path: 'extract.arxml',
        changed: true,
        before: '<DATA-MAPPINGS>\n</DATA-MAPPINGS>',
        after: '<DATA-MAPPINGS>\n  <SENDER-RECEIVER-TO-SIGNAL-MAPPING/>\n</DATA-MAPPINGS>',
      },
    ],
    generationDiagnostics: [],
    ...overrides,
  };
}

function renderCommunication(controller) {
  const store = createViewNavigationMemoryStore();
  return render(
    React.createElement(
      ViewNavigationMemoryProvider,
      { store, projectKey: 'test-rx-chain' },
      React.createElement(CommunicationView, { controller }),
    ),
  );
}

describe('Rx signal to SWC chain preview, diff, undo, and cross-view handoff (#1324 Slice 4)', () => {
  test('1. CreateSwc + ReuseInstance classified plan, GitDiffViewer red/green diff, real applyRxSignalChain + single-step toolbar-undo & topology/testbench jumps', async () => {
    const dualProjection = makeDualChannelCommProjection();
    let currentAssembly = makeAssemblyProjection({ revision: 'rev-1' });
    let appliedCount = 0;
    let undoCount = 0;
    const focusScheduling = vi.fn();
    const focusTestbench = vi.fn();

    function RealRxChainUndoHarness() {
      const initialCaps = mockCapabilities({
        hasWorkspace: true,
        fingerprint: 'epoch-1:0',
        canUndo: false,
      });
      const [state, setState] = React.useState(() =>
        mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: initialCaps,
          projection: dualProjection,
          projectionStatus: 'ready',
          assemblyProjection: currentAssembly,
          assemblyProjectionStatus: 'ready',
          assemblyProjectionFingerprint: 'epoch-1:0',
          focusScheduling,
          focusTestbench,
        }),
      );
      const stateRef = React.useRef(state);
      stateRef.current = state;
      const capabilitiesRef = React.useRef(initialCaps);
      const epochRef = React.useRef(1);
      const runningRef = React.useRef(false);
      const pendingGuardRef = React.useRef(null);
      const pendingReplacementRef = React.useRef(null);
      const changeConfirmationRef = React.useRef(null);
      const catalogDecisionRef = React.useRef(null);

      const patchState = React.useCallback((patch) => {
        setState((prev) => {
          const next = { ...prev, ...patch };
          stateRef.current = next;
          return next;
        });
      }, []);

      const field = React.useCallback(
        (key) => (value) => {
          setState((prev) => {
            const resolved = typeof value === 'function' ? value(prev[key]) : value;
            const next = { ...prev, [key]: resolved };
            stateRef.current = next;
            return next;
          });
        },
        [],
      );

      const call = React.useCallback(
        async (cmd, payload = {}) => {
          if (cmd === 'preview_rx_signal_chain') {
            return makeReadyPreview({
              revision: currentAssembly.revision,
              primaryPath:
                payload.request.target.mode === 'createSwc'
                  ? `${payload.request.target.composition}/${payload.request.target.instanceName}`
                  : payload.request.target.instancePath,
            });
          }
          if (cmd === 'apply_rx_signal_chain') {
            appliedCount += 1;
            expect(payload.revision).toBe('rev-1');
            currentAssembly = makeAssemblyProjection({ revision: 'rev-2' });
            const nextCaps = mockCapabilities({
              hasWorkspace: true,
              fingerprint: 'epoch-1:1',
              canUndo: true,
              undoLabel: '建立 Rx 信号到 SWC 读取链路',
            });
            capabilitiesRef.current = nextCaps;
            patchState({ capabilities: nextCaps });
            return {
              workspace: mockWorkspace({ dirty: true }),
              path: `${COMP}/VehicleSpeedReaderInstance`,
              historyDepth: 1,
            };
          }
          if (cmd === 'project_projection') {
            return { ...dualProjection, inputFingerprint: capabilitiesRef.current.fingerprint };
          }
          if (cmd === 'assembly_projection') {
            return currentAssembly;
          }
          if (cmd === 'inspect_integration') {
            return {
              issues: [],
              can: null,
              lin: null,
              layers: null,
              variants: [],
            };
          }
          if (cmd === 'undo_workspace') {
            undoCount += 1;
            currentAssembly = makeAssemblyProjection({ revision: 'rev-1' });
            const nextCaps = mockCapabilities({
              hasWorkspace: true,
              fingerprint: 'epoch-1:0',
              canUndo: false,
              canRedo: true,
            });
            capabilitiesRef.current = nextCaps;
            patchState({ capabilities: nextCaps });
            return {
              label: { key: 'backend.assembly.rx_chain.apply', params: {} },
              workspace: mockWorkspace({ dirty: false }),
              projection: { ...dualProjection, inputFingerprint: 'epoch-1:0' },
              capabilities: nextCaps,
            };
          }
          throw new Error(`Unexpected IPC command: ${cmd}`);
        },
        [patchState],
      );

      const session = React.useMemo(
        () => ({
          state,
          stateRef,
          capabilitiesRef,
          epoch: epochRef,
          running: runningRef,
          pendingGuard: pendingGuardRef,
          pendingReplacement: pendingReplacementRef,
          changeConfirmation: changeConfirmationRef,
          catalogDecision: catalogDecisionRef,
          field,
          patchState,
          call,
        }),
        [state, field, patchState, call],
      );

      const assemblyActions = React.useMemo(
        () =>
          createAssemblyActions(session, {
            invalidateAfterEdit: () => {},
            acceptIntegration: () => {},
          }),
        [session],
      );

      const batchActions = React.useMemo(
        () =>
          createBatchEditing(session, {
            invalidateAfterEdit: () => {},
            markStage: () => {},
            acceptIntegration: () => {},
          }),
        [session],
      );

      const canUndo = Boolean(state.workspace && state.capabilities?.canUndo);
      const controller = React.useMemo(
        () => ({
          ...state,
          canUndo,
          loadAssemblyProjection: assemblyActions.loadAssemblyProjection,
          previewRxSignalChain: assemblyActions.previewRxSignalChain,
          applyRxSignalChain: assemblyActions.applyRxSignalChain,
          undoWorkspace: batchActions.undoWorkspace,
          focusScheduling,
          focusTestbench,
        }),
        [state, canUndo, assemblyActions, batchActions],
      );

      return React.createElement(
        'div',
        null,
        React.createElement(
          Button,
          {
            variant: 'ghost',
            size: 'sm',
            disabled: !canUndo,
            'data-testid': 'toolbar-undo',
            onClick: () => void batchActions.undoWorkspace(),
          },
          '撤销',
        ),
        React.createElement(CommunicationView, { controller }),
      );
    }

    const store = createViewNavigationMemoryStore();
    const view = render(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store, projectKey: 'rx-chain-undo' },
        React.createElement(RealRxChainUndoHarness),
      ),
    );

    expect(view.getByTestId('toolbar-undo').disabled).toBe(true);
    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));

    const body = within(document.body);
    await body.findByTestId('rx-chain-created-section');
    // Honest capability boundary: no createTask option exposed anywhere in UI.
    expect(body.queryByTestId('rx-chain-task-mode-create')).toBeNull();
    expect(body.getByTestId('rx-chain-canonical-path').textContent).toBe(
      '/Config/Com/Sig_CAN0_VehicleSpeed',
    );
    expect(body.getByTestId('rx-chain-impacts-section').textContent).toContain(
      'EchoApplicationInstance',
    );
    expect(body.getAllByTestId('rx-chain-created-item')).toHaveLength(3);
    expect(body.getAllByTestId('rx-chain-reused-item')).toHaveLength(3);

    // Switch to File diff tab and confirm multi-file GitDiffViewer renders red/green ARXML diff.
    fireEvent.click(body.getByTestId('rx-chain-tab-diff'));
    const diffViewer = await body.findByTestId('git-diff-viewer');
    expect(diffViewer.textContent).toContain('application.arxml');
    expect(diffViewer.textContent).toContain('extract.arxml');
    expect(diffViewer.textContent).toContain('VehicleSpeedReader');

    // Switch back to Plan summary and apply!
    fireEvent.click(body.getByTestId('rx-chain-tab-plan'));
    fireEvent.click(body.getByTestId('rx-chain-apply-btn'));

    await waitFor(() => expect(body.queryByTestId('rx-chain-dialog')).toBeNull());
    expect(appliedCount).toBe(1);

    // Post-apply handoff banner renders with direct topology & virtual ECU jumps.
    const appliedBanner = await view.findByTestId('comm-rx-chain-applied-banner');
    expect(appliedBanner.textContent).toContain('VehicleSpeedReaderInstance');

    fireEvent.click(view.getByTestId('comm-rx-chain-view-topology'));
    expect(focusScheduling).toHaveBeenCalledWith(
      expect.objectContaining({
        tab: 'assembly',
        composition: COMP,
        instancePath: `${COMP}/VehicleSpeedReaderInstance`,
        delegation: false,
      }),
    );

    fireEvent.click(view.getByTestId('comm-rx-chain-test-virtual-ecu'));
    expect(focusTestbench).toHaveBeenCalledWith(
      expect.objectContaining({
        monitorTab: 'traces',
        canSignal: expect.objectContaining({
          comSignalPath: '/Config/Com/Sig_CAN0_VehicleSpeed',
          signalName: 'VehicleSpeed',
        }),
      }),
    );

    // Top toolbar Undo becomes enabled and rolls back in 1 single click.
    await waitFor(() => expect(view.getByTestId('toolbar-undo').disabled).toBe(false));
    fireEvent.click(view.getByTestId('toolbar-undo'));
    await waitFor(() => expect(undoCount).toBe(1));
    await waitFor(() => expect(view.getByTestId('toolbar-undo').disabled).toBe(true));
  });

  test('2. Dual-channel same signal name binds strictly to selected channel comSignalPath and disables when drafts exist or handoff is ambiguous', async () => {
    const dualProjection = makeDualChannelCommProjection();
    const previewRxSignalChain = vi.fn().mockResolvedValue(
      makeReadyPreview({
        signal: {
          ...makeReadyPreview().signal,
          comSignalPath: '/Config/Com/Sig_CAN1_VehicleSpeed',
        },
      }),
    );
    const c = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      assemblyProjection: makeAssemblyProjection(),
      assemblyProjectionStatus: 'ready',
      previewRxSignalChain,
    });
    const view = renderCommunication(c);

    // Switch from CAN0 to CAN1 (same signal name VehicleSpeed).
    fireEvent.click(view.getByTestId('comm-channel-tab-CAN1'));
    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));

    await waitFor(() => expect(previewRxSignalChain).toHaveBeenCalledTimes(1));
    expect(previewRxSignalChain).toHaveBeenCalledWith(
      expect.objectContaining({
        comSignalPath: '/Config/Com/Sig_CAN1_VehicleSpeed',
      }),
    );
    expect(within(document.body).getByTestId('rx-chain-canonical-path').textContent).toBe(
      '/Config/Com/Sig_CAN1_VehicleSpeed',
    );
    cleanup();

    // Unapplied drafts strictly disable Connect to SWC with explicit disabledReason.
    const draftBase = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      changes: [
        {
          changeId: 'c1',
          op: 'set-value',
          field: { kind: 'existing', fieldId: 'f1' },
          value: { state: 'explicit', value: { kind: 'integer', lexeme: '10' } },
        },
      ],
      assemblyProjection: makeAssemblyProjection(),
    });
    const draftController = { ...draftBase, commands: workbenchCommands(draftBase) };
    const draftView = renderCommunication(draftController);
    const draftBtn = draftView.getByTestId('comm-rx-connect-to-swc');
    expect(draftBtn.disabled).toBe(true);
    cleanup();

    // Ambiguous post-DBC handoff hides Connect to SWC button until user disambiguates.
    const ambController = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      dbcPostCreateHandoff: {
        kind: 'ambiguous-rx',
        selected: {
          channelName: 'CAN1',
          signalName: 'VehicleSpeed',
          canId: 0x100,
          extended: false,
        },
        candidates: [],
      },
    });
    const ambView = renderCommunication(ambController);
    expect(ambView.queryByTestId('comm-rx-connect-to-swc')).toBeNull();
  });

  test('3. Shared DoorCtrl multi-instance (LeftDoor / RightDoor) shows sibling impact and MULTI_INSTANCE blocker with apply disabled', async () => {
    const dualProjection = makeDualChannelCommProjection();
    const previewRxSignalChain = vi.fn().mockImplementation(async (req) => {
      if (req.target.mode === 'reuseInstance' && req.target.instancePath === RIGHT_DOOR) {
        return makeReadyPreview({
          canApply: false,
          primaryPath: RIGHT_DOOR,
          created: [],
          impactsOtherInstances: [
            {
              kind: 'sharedSwcTypeInstance',
              instancePath: LEFT_DOOR,
              objectPath: '/Application/DoorCtrl',
              reason:
                '同类型兄弟实例 LeftDoor 共享 /Application/DoorCtrl，直连信号映射会影响所有实例。',
            },
          ],
          blockers: [
            {
              code: 'MULTI_INSTANCE_DIRECT_SIGNAL_MAPPING_UNSUPPORTED',
              objectPath: RIGHT_DOOR,
              reason: '多实例共享 SWC 类型暂不支持直接绑定单通道 Rx 信号，请先解耦或使用组合委派。',
            },
          ],
          files: [],
        });
      }
      return makeReadyPreview();
    });

    const c = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      assemblyProjection: makeAssemblyProjection(),
      assemblyProjectionStatus: 'ready',
      previewRxSignalChain,
    });
    const view = renderCommunication(c);
    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));

    const body = within(document.body);
    await body.findByTestId('rx-chain-created-section');

    // Switch to ReuseInstance mode and pick RightDoor.
    fireEvent.click(body.getByTestId('rx-chain-mode-reuse'));
    const instSelect = document.getElementById('rx-chain-reuse-instance');
    expect(instSelect).not.toBeNull();
    chooseSelectOption(instSelect, RIGHT_DOOR);

    const blockersSection = await body.findByTestId('rx-chain-blockers-section');
    expect(blockersSection.textContent).toContain(
      'MULTI_INSTANCE_DIRECT_SIGNAL_MAPPING_UNSUPPORTED',
    );
    const impactsSection = body.getByTestId('rx-chain-impacts-section');
    expect(impactsSection.textContent).toContain('LeftDoor');
    expect(impactsSection.textContent).toContain('/Application/ReferenceComposition/LeftDoor');

    // Confirm apply is strictly disabled and clicking does nothing.
    const applyBtn = body.getByTestId('rx-chain-apply-btn');
    expect(applyBtn.disabled).toBe(true);
    fireEvent.click(applyBtn);
    expect(c.applyRxSignalChain).not.toHaveBeenCalled();

    // Verify ReuseInstance + already-bound runnable sends taskBinding: null when keeping existing binding.
    expect(previewRxSignalChain).toHaveBeenLastCalledWith(
      expect.objectContaining({
        comSignalPath: '/Config/Com/Sig_CAN0_VehicleSpeed',
        target: expect.objectContaining({
          mode: 'reuseInstance',
          instancePath: RIGHT_DOOR,
          taskBinding: null,
        }),
      }),
    );
  });

  test('4. Scaling/unit mismatch, missing timing source + OS jump, readonly & multi-root blockers, and zero-OS-task honest boundary', async () => {
    const dualProjection = makeDualChannelCommProjection();
    const focusScheduling = vi.fn();
    const previewRxSignalChain = vi.fn().mockResolvedValue(
      makeReadyPreview({
        canApply: false,
        files: [],
        blockers: [
          {
            code: 'PORT_SCALING_MISMATCH',
            objectPath: '/Application/EchoApplication/BadScalePort',
            reason: '端口缩放系数与系统信号不一致。',
          },
          {
            code: 'PORT_UNIT_MISMATCH',
            objectPath: '/Application/EchoApplication/BadUnitPort',
            reason: '端口物理单位 rpm 与信号单位 km/h 不一致。',
          },
          {
            code: 'TIMING_SOURCE_MISSING',
            objectPath: TASK_ECU,
            reason: '当前 OS 任务缺少 50 ms 匹配的 Alarm 或 ScheduleTable 触发源。',
          },
          {
            code: 'TARGET_FILE_READONLY',
            objectPath: 'extract.arxml',
            reason: '目标文件 extract.arxml 为只读来源，无法写入。',
          },
          {
            code: 'MULTI_ROOT_AMBIGUOUS',
            objectPath: '/Extract/SecondExtract',
            reason: '工程存在多个 SYSTEM 根节点，无法确定唯一 ECU 上下文。',
          },
        ],
      }),
    );

    const c = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      assemblyProjection: makeAssemblyProjection(),
      assemblyProjectionStatus: 'ready',
      previewRxSignalChain,
      focusScheduling,
    });
    const view = renderCommunication(c);
    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));

    const body = within(document.body);
    const blockers = await body.findByTestId('rx-chain-blockers-section');
    for (const code of [
      'PORT_SCALING_MISMATCH',
      'PORT_UNIT_MISMATCH',
      'TIMING_SOURCE_MISSING',
      'TARGET_FILE_READONLY',
      'MULTI_ROOT_AMBIGUOUS',
    ]) {
      expect(blockers.textContent).toContain(code);
    }
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);

    // Timing blocker provides direct navigation to Scheduling & OS tasks.
    fireEvent.click(body.getByTestId('rx-chain-blocker-open-os-scheduling'));
    expect(focusScheduling).toHaveBeenCalledWith({ tab: 'tasks' });
    await waitFor(() => expect(body.queryByTestId('rx-chain-dialog')).toBeNull());
    cleanup();

    // Zero OS tasks in project: honest boundary shows no-tasks banner + OS jump, zero createTask entry.
    const noTaskFocus = vi.fn();
    const noTaskPreview = vi.fn();
    const noTaskController = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      assemblyProjection: makeAssemblyProjection({ tasks: [], timingSources: [] }),
      assemblyProjectionStatus: 'ready',
      previewRxSignalChain: noTaskPreview,
      focusScheduling: noTaskFocus,
    });
    const noTaskView = renderCommunication(noTaskController);
    fireEvent.click(noTaskView.getByTestId('comm-rx-connect-to-swc'));
    expect(body.queryByTestId('rx-chain-task-mode-create')).toBeNull();
    expect(body.getByTestId('rx-chain-no-tasks-banner')).toBeTruthy();
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);
    fireEvent.click(body.getByTestId('rx-chain-open-os-scheduling'));
    expect(noTaskFocus).toHaveBeenCalledWith({ tab: 'tasks' });
  });

  test('5. Parameter edit invalidates stale revision/late preview & workspace/backend stale error fails closed with Re-preview recovery', async () => {
    const dualProjection = makeDualChannelCommProjection();
    const p1 = Promise.withResolvers();
    const p2 = Promise.withResolvers();
    const p3 = Promise.withResolvers();
    const previewRxSignalChain = vi
      .fn()
      .mockReturnValueOnce(p1.promise)
      .mockReturnValueOnce(p2.promise)
      .mockReturnValueOnce(p3.promise);
    const applyRxSignalChain = vi
      .fn()
      .mockRejectedValueOnce(new ProductError(message('backend.assembly.rx_chain.stale')))
      .mockResolvedValueOnce({
        result: {
          workspace: mockWorkspace({ dirty: true }),
          path: `${COMP}/SpeedNextInstance`,
          historyDepth: 1,
        },
        projection: dualProjection,
        assemblyProjection: makeAssemblyProjection({ revision: 'rev-3' }),
        refreshFailed: false,
      });

    let currentController = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      assemblyProjection: makeAssemblyProjection({ revision: 'rev-1' }),
      assemblyProjectionStatus: 'ready',
      previewRxSignalChain,
      applyRxSignalChain,
    });

    const store = createViewNavigationMemoryStore();
    const view = render(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store, projectKey: 'stale-rx-chain' },
        React.createElement(CommunicationView, { controller: currentController }),
      ),
    );

    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));
    const body = within(document.body);
    await waitFor(() => expect(previewRxSignalChain).toHaveBeenCalledTimes(1));

    // Edit instanceName while p1 is still in flight -> p1 late resolve MUST be discarded!
    const instInput = body.getByTestId('rx-chain-create-instance-name');
    fireEvent.change(instInput, { target: { value: 'SpeedNextInstance' } });
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);

    await act(async () => {
      p1.resolve(makeReadyPreview({ revision: 'rev-old-1' }));
      await Promise.resolve();
    });
    // Still disabled because rev-old-1 belonged to the pre-edit parameters!
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);
    expect(body.queryByTestId('rx-chain-created-section')).toBeNull();

    // Debounced second preview resolves with rev-2 for SpeedNextInstance.
    await waitFor(() => expect(previewRxSignalChain).toHaveBeenCalledTimes(2));
    await act(async () => {
      p2.resolve(
        makeReadyPreview({
          revision: 'rev-2',
          primaryPath: `${COMP}/SpeedNextInstance`,
        }),
      );
      await Promise.resolve();
    });
    await waitFor(() => expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(false));

    // Case B: Workspace revision drifts while dialog is open -> stale banner + disabled Apply.
    currentController = {
      ...currentController,
      assemblyProjection: makeAssemblyProjection({ revision: 'rev-drifted' }),
    };
    view.rerender(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store, projectKey: 'stale-rx-chain' },
        React.createElement(CommunicationView, { controller: currentController }),
      ),
    );
    expect(body.getByTestId('rx-chain-stale-banner')).toBeTruthy();
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);

    // Restore matching revision and test Case C: backend apply rejects with rx_chain.stale.
    currentController = {
      ...currentController,
      assemblyProjection: makeAssemblyProjection({ revision: 'rev-1' }),
    };
    view.rerender(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store, projectKey: 'stale-rx-chain' },
        React.createElement(CommunicationView, { controller: currentController }),
      ),
    );
    await waitFor(() => expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(false));
    fireEvent.click(body.getByTestId('rx-chain-apply-btn'));

    // Dialog MUST stay open, surface stale banner & Re-preview button, and disable Apply.
    await waitFor(() => expect(body.getByTestId('rx-chain-stale-banner')).toBeTruthy());
    expect(body.getByTestId('rx-chain-dialog')).toBeTruthy();
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);

    // Clicking Re-preview fetches fresh revision rev-3 and allows clean apply!
    fireEvent.click(body.getByTestId('rx-chain-repreview-btn'));
    await waitFor(() => expect(previewRxSignalChain).toHaveBeenCalledTimes(3));
    await act(async () => {
      p3.resolve(
        makeReadyPreview({
          revision: 'rev-3',
          primaryPath: `${COMP}/SpeedNextInstance`,
        }),
      );
      await Promise.resolve();
    });
    await waitFor(() => expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(false));

    fireEvent.click(body.getByTestId('rx-chain-apply-btn'));
    await waitFor(() => expect(body.queryByTestId('rx-chain-dialog')).toBeNull());
    expect(applyRxSignalChain).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        target: expect.objectContaining({ instanceName: 'SpeedNextInstance' }),
      }),
      expect.objectContaining({ revision: 'rev-3' }),
    );
  });

  test('6. Assembly panel preserves legacy AddInstance, supports explicit AddMappedInstance & CompleteInstanceMapping (pending + idempotent noop)', async () => {
    const assemblyProj = makeAssemblyProjection();
    const previewAssemblyChange = vi.fn().mockImplementation(async (req) => {
      if ('completeInstanceMapping' in req) {
        if (req.completeInstanceMapping.instancePath === ECHO_INST) {
          return {
            revision: 'rev-1',
            path: ECHO_INST,
            affected: [],
            removed: [],
            blockers: [],
            before: [],
            after: [],
            generationDiagnostics: [],
            files: [],
          };
        }
        return {
          revision: 'rev-1',
          path: LEGACY_INST,
          affected: ['/Extract/ReferenceExtract/Mapping', '/Configuration/Rte/LegacyBodyCtrl'],
          removed: [],
          blockers: [],
          before: assemblyProj.events.filter((e) => e.instance === LEGACY_INST),
          after: [
            {
              ...assemblyProj.events.find((e) => e.instance === LEGACY_INST),
              owner: '/Configuration/Rte/LegacyBodyCtrl',
              state: 'unbound',
            },
          ],
          generationDiagnostics: [],
          files: [
            {
              path: 'extract.arxml',
              changed: true,
              before: '<SW-MAPPINGS/>',
              after: '<SW-MAPPINGS><SWC-TO-ECU-MAPPING/></SW-MAPPINGS>',
            },
            {
              path: 'ecuc.arxml',
              changed: true,
              before: '<CONTAINERS/>',
              after:
                '<CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>LegacyBodyCtrl</SHORT-NAME></ECUC-CONTAINER-VALUE></CONTAINERS>',
            },
          ],
        };
      }
      return {
        revision: 'rev-1',
        path: `${COMP}/MappedBodyCtrl`,
        affected: [],
        removed: [],
        blockers: [],
        before: [],
        after: [],
        generationDiagnostics: [],
        files: [
          {
            path: 'composition.arxml',
            changed: true,
            before: '<COMPONENTS/>',
            after:
              '<COMPONENTS><SW-COMPONENT-PROTOTYPE><SHORT-NAME>MappedBodyCtrl</SHORT-NAME></SW-COMPONENT-PROTOTYPE></COMPONENTS>',
          },
        ],
      };
    });

    const applyAssemblyChange = vi.fn().mockImplementation(async (req) => ({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path:
          'completeInstanceMapping' in req
            ? req.completeInstanceMapping.instancePath
            : `${COMP}/${'addMappedInstance' in req ? req.addMappedInstance.name : req.addInstance.name}`,
        historyDepth: 1,
      },
      projection: mockProjection(),
      assemblyProjection: assemblyProj,
      refreshFailed: false,
    }));

    const c = mockController({
      workspace: mockWorkspace(),
      projection: mockProjection(),
      projectionStatus: 'ready',
      assemblyProjection: assemblyProj,
      assemblyProjectionStatus: 'ready',
      schedFocus: { tab: 'assembly' },
      previewAssemblyChange,
      applyAssemblyChange,
    });
    const view = render(React.createElement(SchedulingView, { controller: c }));
    const body = within(document.body);

    // 6a. Legacy AddInstance button defaults to prototype-only `addInstance` mode.
    fireEvent.click(view.getByTestId('asm-add-instance-btn'));
    expect(body.getByTestId('add-instance-mode-prototype').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(within(body.getByTestId('add-instance-dialog')).getByRole('combobox')).toBeTruthy();
    fireEvent.change(document.getElementById('asm-add-inst-name'), {
      target: { value: 'PlainProto' },
    });
    fireEvent.click(body.getByTestId('add-instance-apply-btn'));
    await waitFor(() => expect(body.queryByTestId('add-instance-dialog')).toBeNull());
    expect(applyAssemblyChange).toHaveBeenCalledWith(
      expect.objectContaining({
        addInstance: expect.objectContaining({ composition: COMP, name: 'PlainProto' }),
      }),
      expect.anything(),
    );

    // 6b. Explicit Create & Map shortcut opens in `addMappedInstance` mode and sends `addMappedInstance`.
    fireEvent.click(view.getByTestId('asm-add-mapped-instance-btn'));
    expect(body.getByTestId('add-instance-mode-mapped').getAttribute('aria-checked')).toBe('true');
    expect(body.getByTestId('add-instance-mapped-scope')).toBeTruthy();
    fireEvent.change(document.getElementById('asm-add-inst-name'), {
      target: { value: 'MappedBodyCtrl' },
    });
    fireEvent.click(body.getByTestId('add-instance-preview-btn'));
    await body.findByTestId('git-diff-viewer');
    expect(previewAssemblyChange).toHaveBeenCalledWith(
      expect.objectContaining({
        addMappedInstance: expect.objectContaining({ composition: COMP, name: 'MappedBodyCtrl' }),
      }),
    );
    fireEvent.click(body.getByTestId('add-instance-apply-btn'));
    await waitFor(() => expect(body.queryByTestId('add-instance-dialog')).toBeNull());
    expect(applyAssemblyChange).toHaveBeenCalledWith(
      expect.objectContaining({
        addMappedInstance: expect.objectContaining({ composition: COMP, name: 'MappedBodyCtrl' }),
      }),
      expect.objectContaining({ revision: 'rev-1' }),
    );

    // 6c. Unmapped instance displays unmapped badge & completes mapping with diff preview.
    fireEvent.click(view.getByTestId('asm-instance-item-LegacyBodyCtrl'));
    expect(view.getByTestId('asm-instance-unmapped-badge')).toBeTruthy();
    fireEvent.click(view.getByTestId('asm-complete-mapping-btn'));
    await body.findByTestId('complete-mapping-dialog');
    await body.findByTestId('git-diff-viewer');
    expect(previewAssemblyChange).toHaveBeenCalledWith({
      completeInstanceMapping: { instancePath: LEGACY_INST },
    });
    fireEvent.click(body.getByTestId('complete-mapping-apply-btn'));
    await waitFor(() => expect(body.queryByTestId('complete-mapping-dialog')).toBeNull());
    expect(applyAssemblyChange).toHaveBeenCalledWith(
      { completeInstanceMapping: { instancePath: LEGACY_INST } },
      expect.objectContaining({ revision: 'rev-1' }),
    );

    // 6d. Already-mapped instance shows idempotent no-op notice and disables apply.
    fireEvent.click(view.getByTestId('asm-instance-item-EchoApplicationInstance'));
    expect(view.queryByTestId('asm-instance-unmapped-badge')).toBeNull();
    fireEvent.click(view.getByTestId('asm-complete-mapping-btn'));
    const noopBanner = await body.findByTestId('complete-mapping-noop');
    expect(noopBanner.textContent).toContain('无需修改');
    expect(body.getByTestId('complete-mapping-apply-btn').disabled).toBe(true);
  });

  test('7. Missing comSignalPath disables Connect to SWC and applyRxSignalChain rejects unapplied drafts before IPC', async () => {
    const fakeSignal = {
      id: 'sig-no-path',
      name: 'UnresolvedSpeed',
      startBit: 0,
      bitLength: 16,
      endian: 'Intel',
      objectId: null,
      comSignalPath: null,
      iSignalPath: null,
      port: null,
      signed: false,
      isByteArray: false,
      byteLength: null,
      signalGroupId: null,
      signalGroupName: null,
      signalGroupPath: null,
      signalTypeLexeme: 'UINT16',
      initValue: '0',
      unit: '',
      scaleText: '—',
      scalingMeta: null,
      comment: null,
      valueDescriptions: [],
      timeoutMs: null,
      firstTimeoutMs: null,
      startBitField: null,
      bitLengthField: null,
      signalLengthField: null,
      endianField: null,
      signalTypeField: null,
      initValueField: null,
      timeoutField: null,
      firstTimeoutField: null,
      staged: false,
      modified: false,
    };
    const fakeFrame = {
      id: 'frame-no-path',
      channelId: 'CAN0',
      name: 'RxUnresolved',
      canIdDisplay: '0x100',
      canIdRaw: '0x100',
      idType: '11-bit',
      isFd: false,
      acceptsFd: false,
      dlc: 8,
      direction: 'RX',
      periodText: '—',
      comment: null,
      objectId: null,
      comPduObjectId: null,
      canIdField: null,
      idTypeField: null,
      dlcField: null,
      periodField: null,
      signals: [fakeSignal],
      signalGroups: [],
      analysis: analyzeFrameBitLayout(8, [fakeSignal]),
      ecucErrors: 0,
      staged: false,
      modified: false,
    };
    const detailView = render(
      React.createElement(CommFrameDetailPane, {
        controller: mockController({ workspace: mockWorkspace() }),
        frame: fakeFrame,
        selectedSignal: fakeSignal,
        onSelectSignal: vi.fn(),
        editBlocked: false,
        handleFieldKeyDown: () => () => {},
        equivDrafts: { displayValue: () => '', stage: vi.fn(), clear: vi.fn() },
        idRadix: 'hex',
        narrowDetail: false,
        onOpenGatewayForRxFrame: vi.fn(),
      }),
    );
    const btn = detailView.getByTestId('comm-rx-connect-to-swc');
    expect(btn.disabled).toBe(true);
    expect(
      btn.closest('.disabled-tooltip-wrap')?.getAttribute('aria-label') ??
        btn.getAttribute('aria-describedby'),
    ).toBeTruthy();

    // Controller applyRxSignalChain blocks when changes exist without calling IPC.
    const ipcCall = vi.fn();
    const state = mockController({
      workspace: mockWorkspace(),
      changes: [{ changeId: 'draft-1', op: 'set-value' }],
    });
    const actions = createAssemblyActions(
      {
        state,
        stateRef: { current: state },
        capabilitiesRef: { current: mockCapabilities({ hasWorkspace: true }) },
        epoch: { current: 1 },
        running: { current: false },
        pendingGuard: { current: null },
        pendingReplacement: { current: null },
        changeConfirmation: { current: null },
        catalogDecision: { current: null },
        field: () => () => {},
        patchState: () => {},
        call: ipcCall,
      },
      { invalidateAfterEdit: () => {}, acceptIntegration: () => {} },
    );
    await expect(
      actions.applyRxSignalChain(
        {
          comSignalPath: '/Config/Com/Sig_CAN0_VehicleSpeed',
          target: {
            mode: 'reuseInstance',
            instancePath: ECHO_INST,
            port: { mode: 'createPort', portName: 'SpeedIn', interfacePath: null },
            runnable: {
              mode: 'reuseRunnable',
              runnablePath: '/Application/EchoApplication/Behavior/Periodic',
            },
            taskBinding: null,
          },
        },
        { revision: 'rev-1' },
      ),
    ).rejects.toThrow(ProductError);
    expect(ipcCall).not.toHaveBeenCalled();
  });
});
