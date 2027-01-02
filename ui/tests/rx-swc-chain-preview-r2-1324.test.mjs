// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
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
import { createAssemblyActions } from '../src/features/editing/assemblyActions';
import { createBatchEditing } from '../src/features/editing/batchEditing';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { AddInstanceDialog } from '../src/features/views/AssemblyAuthoringDialogs';
import { buildAssemblyViewModel } from '../src/features/views/model/assembly';
import {
  buildInitialRxChainForm,
  checkInstanceNeedsEcuRteMapping,
  isValidPeriodSeconds,
  listInstanceOptionsWithDisambiguation,
  listInstanceRunnableOptions,
  parsePeriodMilliseconds,
  RX_CHAIN_C_IDENT_RE,
  RX_CHAIN_SHORT_NAME_RE,
  suggestUniqueRunnableNameForInstance,
  validateRxChainForm,
} from '../src/features/views/rxSignalChainHelpers';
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

const ROOT_COMP = '/Application/RootComposition';
const SUB_COMP = '/Application/SubComposition';
const TASK_ECU = '/Configuration/Os/Task_Ecu';
const TASK_AUX = '/Configuration/Os/Task_Aux';
const EV_INPUT = '/Configuration/Os/EV_INPUT';
const EV_10MS = '/Configuration/Os/EV_10MS';
const EV_20MS = '/Configuration/Os/EV_20MS';
const EV_AUX_INPUT = '/Configuration/Os/EV_AUX_INPUT';
const EV_AUX_50MS = '/Configuration/Os/EV_AUX_50MS';
const ALARM_10MS = '/Configuration/Os/Alarm_10ms';
const ALARM_20MS = '/Configuration/Os/Alarm_20ms';
const ECHO_INST = `${ROOT_COMP}/EchoAppInstance`;

const makeInst = (composition, path, typePath, file = 'composition.arxml') => ({
  composition,
  path,
  file,
  typePath,
});

const makeType = (
  path,
  kind,
  instances,
  supportsMultipleInstantiation = false,
  file = 'app.arxml',
) => ({
  path,
  file,
  kind,
  supportsMultipleInstantiation,
  instances,
});

const makeProjObj = (objectId, path, kind, definitionId = null, sourceId = 's1') => ({
  objectId,
  parentId: null,
  sourceId,
  path,
  shortName: path.split('/').at(-1) || path,
  kind,
  definitionId,
  writable: true,
  reason: null,
});

const makeProjRef = (objectId, fieldId, rawPath, targetId) => ({
  objectId,
  fieldId,
  rawPath,
  dest: 'SW-COMPONENT-PROTOTYPE',
  targetId,
  reason: null,
});

const makeAsmPreview = (revision, path, afterXml) => ({
  revision,
  path,
  affected: [],
  removed: [],
  blockers: [],
  before: [],
  after: [],
  generationDiagnostics: [],
  files: [{ path: 'composition.arxml', changed: true, before: '<A/>', after: afterXml }],
});

function makeTimingEvent(overrides = {}) {
  return {
    instance: ECHO_INST,
    event: '/Application/EchoApp/Behavior/Periodic20ms',
    kind: 'TIMING-EVENT',
    runnable: '/Application/EchoApp/Behavior/Periodic',
    periodSeconds: '0.02',
    sourcePort: null,
    member: null,
    owner: '/Configuration/Rte/EchoApp',
    mapping: '/Configuration/Rte/EchoApp/Periodic20ms',
    state: 'bound',
    task: TASK_ECU,
    osEvent: EV_20MS,
    position: 4,
    timingSource: ALARM_20MS,
    bindingMode: 'mustBind',
    compatibleTasks: [TASK_ECU],
    compatibleTaskOptions: [],
    canCreateCompatibleTask: false,
    canConfigureInOs: true,
    compatibilityReason: null,
    ...overrides,
  };
}

function makeMultiEventAssembly(overrides = {}) {
  return {
    revision: 'rev-1',
    readOnlyReason: null,
    compositions: [ROOT_COMP],
    instances: [makeInst(ROOT_COMP, ECHO_INST, '/Application/EchoApp')],
    types: [
      makeType('/Application/EchoApp', 'APPLICATION-SW-COMPONENT-TYPE', [ECHO_INST]),
      makeType(ROOT_COMP, 'COMPOSITION-SW-COMPONENT-TYPE', [], null, 'composition.arxml'),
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
        endpoint: { context: ECHO_INST, port: '/Application/EchoApp/SpeedIn' },
        composition: ROOT_COMP,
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
        osEvents: [EV_INPUT, EV_10MS, EV_20MS],
        reservedPositions: [0, 1],
        priority: 10,
        isOwner: true,
      },
      {
        path: TASK_AUX,
        extended: true,
        osEvents: [EV_AUX_INPUT, EV_AUX_50MS],
        reservedPositions: [],
        priority: 5,
        isOwner: false,
      },
    ],
    events: [makeTimingEvent()],
    timingSources: [ALARM_10MS, ALARM_20MS],
    generationDiagnostics: [],
    ...overrides,
  };
}

function makeReadyPreview(overrides = {}) {
  return {
    revision: 'rev-1',
    canApply: true,
    primaryPath: `${ROOT_COMP}/VehicleSpeedReaderInstance`,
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
    ],
    created: [
      {
        kind: 'swcInstance',
        path: `${ROOT_COMP}/VehicleSpeedReaderInstance`,
        file: 'composition.arxml',
        detail: null,
      },
    ],
    impactsOtherInstances: [],
    blockers: [],
    files: [
      {
        path: 'application.arxml',
        changed: true,
        before: '<ELEMENTS/>',
        after: '<ELEMENTS><APPLICATION-SW-COMPONENT-TYPE/></ELEMENTS>',
      },
    ],
    generationDiagnostics: [],
    ...overrides,
  };
}

function renderCommunication(controller, projectKey = 'test-rx-chain-r2') {
  const store = createViewNavigationMemoryStore();
  return {
    store,
    ...render(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store, projectKey },
        React.createElement(CommunicationView, { controller }),
      ),
    ),
  };
}

describe('Rx signal to SWC chain R2 regressions (#1324 / PR #1371)', () => {
  test('1. Multi-event extended owner task [EV_INPUT, EV_10MS, EV_20MS] defaults osEventPath=null and adapts periodSeconds to task bound period', async () => {
    const dualProjection = makeDualChannelCommProjection();
    const previewRxSignalChain = vi.fn().mockImplementation(async (req) => {
      const tb = req.target.taskBinding;
      // Enforce real schedule.rs contract: EV_INPUT is reserved for input_event -> TIMING_SOURCE_MISSING
      if (tb?.osEventPath === EV_INPUT || tb?.osEventPath === EV_AUX_INPUT) {
        return makeReadyPreview({
          canApply: false,
          files: [],
          blockers: [
            {
              code: 'TIMING_SOURCE_MISSING',
              objectPath: tb.taskPath,
              reason: `OsEvent ${tb.osEventPath} is reserved for input_event.`,
            },
          ],
        });
      }
      return makeReadyPreview({
        primaryPath:
          req.target.mode === 'createSwc'
            ? `${req.target.composition}/${req.target.instanceName}`
            : req.target.instancePath,
      });
    });

    const c = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      assemblyProjection: makeMultiEventAssembly(),
      assemblyProjectionStatus: 'ready',
      assemblyProjectionFingerprint: dualProjection.inputFingerprint,
      previewRxSignalChain,
    });
    const view = renderCommunication(c);
    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));

    const body = within(document.body);
    await body.findByTestId('rx-chain-created-section');

    // Default auto-preview MUST send osEventPath: null and adapted periodSeconds: '0.02'
    expect(previewRxSignalChain).toHaveBeenCalledTimes(1);
    expect(previewRxSignalChain).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: 'createSwc',
          periodSeconds: '0.02',
          taskBinding: expect.objectContaining({
            mode: 'reuseTask',
            taskPath: TASK_ECU,
            osEventPath: null,
          }),
        }),
      }),
    );
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(false);

    // Explicitly choosing reserved EV_INPUT triggers TIMING_SOURCE_MISSING blocker
    chooseSelectOption(document.getElementById('rx-chain-os-event-select'), EV_INPUT);
    const blockers = await body.findByTestId('rx-chain-blockers-section');
    expect(blockers.textContent).toContain('TIMING_SOURCE_MISSING');
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);

    // Switching to TASK_AUX resets osEventPath to auto (null), never EV_AUX_INPUT
    chooseSelectOption(document.getElementById('rx-chain-task-select'), TASK_AUX);
    await waitFor(() =>
      expect(previewRxSignalChain).toHaveBeenLastCalledWith(
        expect.objectContaining({
          target: expect.objectContaining({
            taskBinding: expect.objectContaining({ taskPath: TASK_AUX, osEventPath: null }),
          }),
        }),
      ),
    );
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(false);
  });

  test('2. Async assemblyProjection:null and stale-fingerprint load avoid false no-tasks/stale banners and preserve user text edits', async () => {
    const dualProjection = makeDualChannelCommProjection();
    const loadAssemblyProjection = vi.fn().mockResolvedValue(null);
    const previewRxSignalChain = vi.fn().mockImplementation(async (req) =>
      makeReadyPreview({
        revision: 'rev-fresh',
        primaryPath: `${req.target.composition}/${req.target.instanceName}`,
      }),
    );

    // 2a: assemblyProjection: null, status: 'idle'
    let controller = mockController({
      workspace: mockWorkspace(),
      projection: { ...dualProjection, inputFingerprint: 'epoch-1:0' },
      projectionStatus: 'ready',
      assemblyProjection: null,
      assemblyProjectionStatus: 'idle',
      assemblyProjectionFingerprint: null,
      loadAssemblyProjection,
      previewRxSignalChain,
    });
    const view = renderCommunication(controller, 'r2-async-null');

    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));
    expect(loadAssemblyProjection).toHaveBeenCalledTimes(1);

    const body = within(document.body);
    expect(body.queryByTestId('rx-chain-no-tasks-banner')).toBeNull();
    expect(body.getByTestId('rx-chain-tasks-loading')).toBeTruthy();
    expect(previewRxSignalChain).not.toHaveBeenCalled();

    // Edit typeName while async assemblyProjection load is still pending
    fireEvent.change(body.getByTestId('rx-chain-create-type-name'), {
      target: { value: 'CustomSpeedReader' },
    });

    controller = {
      ...controller,
      assemblyProjection: makeMultiEventAssembly({ revision: 'rev-fresh' }),
      assemblyProjectionStatus: 'ready',
      assemblyProjectionFingerprint: 'epoch-1:0',
    };
    view.rerender(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store: view.store, projectKey: 'r2-async-null' },
        React.createElement(CommunicationView, { controller }),
      ),
    );

    await body.findByTestId('rx-chain-created-section');
    expect(body.getByTestId('rx-chain-create-type-name').value).toBe('CustomSpeedReader');
    expect(previewRxSignalChain).toHaveBeenCalledTimes(1);
    expect(previewRxSignalChain).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: 'createSwc',
          typeName: 'CustomSpeedReader',
          composition: ROOT_COMP,
          periodSeconds: '0.02',
          taskBinding: expect.objectContaining({ taskPath: TASK_ECU, osEventPath: null }),
        }),
      }),
    );
    expect(body.queryByTestId('rx-chain-stale-banner')).toBeNull();
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(false);
    cleanup();

    // 2b: Initial stale-fingerprint assemblyProjection waits for fresh snapshot without self-triggering stale banner
    const staleLoad = vi.fn().mockResolvedValue(null);
    const stalePreview = vi.fn().mockResolvedValue(makeReadyPreview({ revision: 'rev-new' }));
    let staleController = mockController({
      workspace: mockWorkspace(),
      projection: { ...dualProjection, inputFingerprint: 'epoch-1:2' },
      projectionStatus: 'ready',
      assemblyProjection: makeMultiEventAssembly({ revision: 'rev-old', tasks: [] }),
      assemblyProjectionStatus: 'ready',
      assemblyProjectionFingerprint: 'epoch-1:0',
      loadAssemblyProjection: staleLoad,
      previewRxSignalChain: stalePreview,
    });
    const staleView = renderCommunication(staleController, 'r2-stale-fp');

    fireEvent.click(staleView.getByTestId('comm-rx-connect-to-swc'));
    expect(staleLoad).toHaveBeenCalledTimes(1);
    expect(stalePreview).not.toHaveBeenCalled();
    expect(within(document.body).queryByTestId('rx-chain-no-tasks-banner')).toBeNull();
    expect(within(document.body).queryByTestId('rx-chain-stale-banner')).toBeNull();

    staleController = {
      ...staleController,
      assemblyProjection: makeMultiEventAssembly({ revision: 'rev-new' }),
      assemblyProjectionStatus: 'ready',
      assemblyProjectionFingerprint: 'epoch-1:2',
    };
    staleView.rerender(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store: staleView.store, projectKey: 'r2-stale-fp' },
        React.createElement(CommunicationView, { controller: staleController }),
      ),
    );

    await within(document.body).findByTestId('rx-chain-created-section');
    expect(stalePreview).toHaveBeenCalledTimes(1);
    expect(within(document.body).queryByTestId('rx-chain-stale-banner')).toBeNull();
    expect(within(document.body).getByTestId('rx-chain-apply-btn').disabled).toBe(false);
  });

  test('3. Applied chain banner triple-guard: exact signal handoff after row switch, zero cross-channel leak, and instant hide on Undo', async () => {
    const dualProjection = makeDualChannelCommProjection();
    let currentAssembly = makeMultiEventAssembly({ revision: 'rev-1' });
    const focusTestbench = vi.fn();

    function BannerTripleGuardHarness() {
      const initialCaps = mockCapabilities({
        hasWorkspace: true,
        fingerprint: 'epoch-1:0',
        canUndo: false,
      });
      const [state, setState] = React.useState(() =>
        mockController({
          workspace: mockWorkspace({ dirty: false }),
          capabilities: initialCaps,
          projection: {
            ...dualProjection,
            workspaceEpoch: 'epoch-1',
            inputFingerprint: 'epoch-1:0',
          },
          projectionStatus: 'ready',
          assemblyProjection: currentAssembly,
          assemblyProjectionStatus: 'ready',
          assemblyProjectionFingerprint: 'epoch-1:0',
          focusTestbench,
        }),
      );
      const stateRef = React.useRef(state);
      stateRef.current = state;
      const capabilitiesRef = React.useRef(initialCaps);
      const epochRef = React.useRef(1);
      const runningRef = React.useRef(false);
      const nullRef = React.useRef(null);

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
              signal: {
                ...makeReadyPreview().signal,
                comSignalPath: payload.request.comSignalPath,
              },
            });
          }
          if (cmd === 'apply_rx_signal_chain') {
            currentAssembly = makeMultiEventAssembly({ revision: 'rev-2' });
            const nextCaps = mockCapabilities({
              hasWorkspace: true,
              fingerprint: 'epoch-1:1',
              canUndo: true,
            });
            capabilitiesRef.current = nextCaps;
            patchState({ capabilities: nextCaps });
            return {
              workspace: mockWorkspace({ dirty: true }),
              path: `${ROOT_COMP}/VehicleSpeedReaderInstance`,
              historyDepth: 1,
            };
          }
          if (cmd === 'project_projection') {
            return {
              ...dualProjection,
              workspaceEpoch: 'epoch-1',
              inputFingerprint: capabilitiesRef.current.fingerprint,
            };
          }
          if (cmd === 'assembly_projection') return currentAssembly;
          if (cmd === 'inspect_integration') {
            return { issues: [], can: null, lin: null, layers: null, variants: [] };
          }
          if (cmd === 'undo_workspace') {
            currentAssembly = makeMultiEventAssembly({ revision: 'rev-1' });
            const nextCaps = mockCapabilities({
              hasWorkspace: true,
              fingerprint: 'epoch-1:0',
              canUndo: false,
            });
            capabilitiesRef.current = nextCaps;
            patchState({ capabilities: nextCaps });
            return {
              label: { key: 'backend.assembly.rx_chain.apply', params: {} },
              workspace: mockWorkspace({ dirty: false }),
              projection: {
                ...dualProjection,
                workspaceEpoch: 'epoch-1',
                inputFingerprint: 'epoch-1:0',
              },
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
          pendingGuard: nullRef,
          pendingReplacement: nullRef,
          changeConfirmation: nullRef,
          catalogDecision: nullRef,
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
        { store, projectKey: 'r2-banner-guard' },
        React.createElement(BannerTripleGuardHarness),
      ),
    );

    // CAN1 ChassisRx has both VehicleSpeed and DriveMode
    fireEvent.click(view.getByTestId('comm-channel-tab-CAN1'));
    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));
    const body = within(document.body);
    await body.findByTestId('rx-chain-created-section');
    fireEvent.click(body.getByTestId('rx-chain-apply-btn'));
    await waitFor(() => expect(body.queryByTestId('rx-chain-dialog')).toBeNull());
    await view.findByTestId('comm-rx-chain-applied-banner');

    // Guard 1: Switch active signal row to DriveMode; banner MUST still hand off VehicleSpeed
    const driveModeRow = view.container.querySelector('tr[data-signal-row="obj-can1-sig-mode"]');
    expect(driveModeRow).not.toBeNull();
    fireEvent.click(driveModeRow);
    expect(driveModeRow.classList.contains('selected')).toBe(true);

    fireEvent.click(view.getByTestId('comm-rx-chain-test-virtual-ecu'));
    expect(focusTestbench).toHaveBeenCalledWith(
      expect.objectContaining({
        monitorTab: 'traces',
        canSignal: expect.objectContaining({
          comSignalPath: '/Config/Com/Sig_CAN1_VehicleSpeed',
          signalName: 'VehicleSpeed',
        }),
      }),
    );

    // Guard 2: Switching to CAN0 (same frame name ChassisRx) hides the CAN1 banner
    fireEvent.click(view.getByTestId('comm-channel-tab-CAN0'));
    expect(view.queryByTestId('comm-rx-chain-applied-banner')).toBeNull();
    fireEvent.click(view.getByTestId('comm-channel-tab-CAN1'));
    expect(view.getByTestId('comm-rx-chain-applied-banner')).toBeTruthy();

    // Guard 3: Top toolbar Undo changes inputFingerprint -> banner disappears immediately
    await waitFor(() => expect(view.getByTestId('toolbar-undo').disabled).toBe(false));
    fireEvent.click(view.getByTestId('toolbar-undo'));
    await waitFor(() => expect(view.queryByTestId('comm-rx-chain-applied-banner')).toBeNull());
  });

  test('4. Candidate filtering, root composition preference, C symbol/period rules, and TARGET_FILE_AMBIGUOUS recovery', async () => {
    const appOnlyOpInst = `${ROOT_COMP}/AppOnlyOpInst`;
    const appValidInst = `${ROOT_COMP}/AppValidInst`;
    const serviceInst = `${ROOT_COMP}/DiagServiceInst`;
    const sensorInst = `${ROOT_COMP}/SensorActuatorInst`;
    const subCompInst = `${ROOT_COMP}/SubCompInst`;
    const nestedAppInst = `${SUB_COMP}/NestedAppInst`;

    const complexAssembly = makeMultiEventAssembly({
      compositions: [SUB_COMP, ROOT_COMP],
      instances: [
        makeInst(ROOT_COMP, subCompInst, SUB_COMP),
        makeInst(SUB_COMP, nestedAppInst, '/Application/NestedApp', 'sub.arxml'),
        makeInst(ROOT_COMP, serviceInst, '/Services/DiagService'),
        makeInst(ROOT_COMP, sensorInst, '/Io/SensorActuator'),
        makeInst(ROOT_COMP, appOnlyOpInst, '/Application/OpOnlyApp'),
        makeInst(ROOT_COMP, appValidInst, '/Application/ValidApp'),
      ],
      types: [
        makeType(ROOT_COMP, 'COMPOSITION-SW-COMPONENT-TYPE', [], null, 'composition.arxml'),
        makeType(SUB_COMP, 'COMPOSITION-SW-COMPONENT-TYPE', [subCompInst], null, 'sub.arxml'),
        makeType('/Application/NestedApp', 'APPLICATION-SW-COMPONENT-TYPE', [nestedAppInst]),
        makeType('/Services/DiagService', 'SERVICE-SW-COMPONENT-TYPE', [serviceInst]),
        makeType('/Io/SensorActuator', 'SENSOR-ACTUATOR-SW-COMPONENT-TYPE', [sensorInst]),
        makeType('/Application/OpOnlyApp', 'APPLICATION-SW-COMPONENT-TYPE', [appOnlyOpInst]),
        makeType('/Application/ValidApp', 'APPLICATION-SW-COMPONENT-TYPE', [appValidInst]),
      ],
      events: [
        makeTimingEvent({
          instance: appOnlyOpInst,
          event: '/Application/OpOnlyApp/Behavior/OnOp',
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Application/OpOnlyApp/Behavior/ReadVehicleSpeed',
          periodSeconds: null,
        }),
        makeTimingEvent({
          instance: appOnlyOpInst,
          event: '/Application/OpOnlyApp/Behavior/OnData',
          kind: 'DATA-RECEIVED-EVENT',
          runnable: '/Application/OpOnlyApp/Behavior/OnDataRun',
          periodSeconds: null,
        }),
        makeTimingEvent({
          instance: appOnlyOpInst,
          event: '/Application/OpOnlyApp/Behavior/MixedTick',
          kind: 'TIMING-EVENT',
          runnable: '/Application/OpOnlyApp/Behavior/MixedRun',
          periodSeconds: '0.02',
        }),
        makeTimingEvent({
          instance: appOnlyOpInst,
          event: '/Application/OpOnlyApp/Behavior/MixedData',
          kind: 'DATA-RECEIVED-EVENT',
          runnable: '/Application/OpOnlyApp/Behavior/MixedRun',
          periodSeconds: null,
        }),
        makeTimingEvent({
          instance: appValidInst,
          event: '/Application/ValidApp/Behavior/Tick20ms',
          kind: 'TIMING-EVENT',
          runnable: '/Application/ValidApp/Behavior/Step20ms',
          periodSeconds: '0.02',
        }),
      ],
    });

    // Helper contract checks: only root APPLICATION-SW-COMPONENT-TYPE instances & single-TIMING-EVENT runnables
    expect(
      listInstanceOptionsWithDisambiguation(complexAssembly).map((item) => item.instance.path),
    ).toEqual([appOnlyOpInst, appValidInst]);
    expect(listInstanceRunnableOptions(complexAssembly, appOnlyOpInst)).toEqual([]);
    expect(
      listInstanceRunnableOptions(complexAssembly, appValidInst).map((r) => r.runnablePath),
    ).toEqual(['/Application/ValidApp/Behavior/Step20ms']);
    expect(
      suggestUniqueRunnableNameForInstance('VehicleSpeed', complexAssembly, appOnlyOpInst),
    ).toBe('ReadVehicleSpeed_2');

    // SHORT-NAME (1..=128, alpha start) vs C99 SYMBOL (leading _ allowed) & integer-ms period
    expect(RX_CHAIN_SHORT_NAME_RE.test('A'.repeat(128))).toBe(true);
    expect(RX_CHAIN_SHORT_NAME_RE.test('A'.repeat(129))).toBe(false);
    expect(RX_CHAIN_SHORT_NAME_RE.test('_LeadingUnderscore')).toBe(false);
    expect(RX_CHAIN_C_IDENT_RE.test('_LeadingUnderscore_Symbol')).toBe(true);
    expect(parsePeriodMilliseconds('0.01')).toBe(10);
    expect(parsePeriodMilliseconds('1e-2')).toBe(10);
    expect(parsePeriodMilliseconds('5E-3')).toBe(5);
    expect(parsePeriodMilliseconds('4294967.295')).toBe(4_294_967_295);
    expect(isValidPeriodSeconds('0.0005')).toBe(false);
    expect(isValidPeriodSeconds('0.0125')).toBe(false);
    expect(isValidPeriodSeconds('4294967.296')).toBe(false);

    const initForm = buildInitialRxChainForm('VehicleSpeed', complexAssembly);
    expect(initForm.composition).toBe(ROOT_COMP);
    expect(
      validateRxChainForm(
        { ...initForm, createSymbol: '_Speed_Step', createPeriodSeconds: '1e-2' },
        null,
      ).valid,
    ).toBe(true);
    expect(
      validateRxChainForm({ ...initForm, createPeriodSeconds: '0.0125' }, null).errors
        .createPeriodSeconds,
    ).toBe('period');

    // Assembly with zero eligible root application instances disables ReuseInstance mode
    const onlyServiceAssembly = makeMultiEventAssembly({
      instances: [makeInst(ROOT_COMP, serviceInst, '/Services/DiagService')],
      types: [
        makeType(ROOT_COMP, 'COMPOSITION-SW-COMPONENT-TYPE', [], null, 'composition.arxml'),
        makeType('/Services/DiagService', 'SERVICE-SW-COMPONENT-TYPE', [serviceInst]),
      ],
      events: [],
    });
    const noAppView = renderCommunication(
      mockController({
        workspace: mockWorkspace(),
        projection: makeDualChannelCommProjection(),
        projectionStatus: 'ready',
        assemblyProjection: onlyServiceAssembly,
        assemblyProjectionStatus: 'ready',
        previewRxSignalChain: vi.fn().mockResolvedValue(makeReadyPreview()),
      }),
      'r2-no-app-inst',
    );
    fireEvent.click(noAppView.getByTestId('comm-rx-connect-to-swc'));
    expect(within(document.body).getByTestId('rx-chain-mode-reuse').disabled).toBe(true);
    cleanup();

    // Multi-file TARGET_FILE_AMBIGUOUS mount-level recovery in CreateSwc
    const baseProjection = makeDualChannelCommProjection();
    const multiFileProjection = {
      ...baseProjection,
      sources: [
        { sourceId: 'src-a', path: 'arxml/swc_a.arxml', readonly: false, sha256: 'sha-a' },
        { sourceId: 'src-b', path: 'arxml/swc_b.arxml', readonly: false, sha256: 'sha-b' },
        { sourceId: 'src-ro', path: 'arxml/readonly.arxml', readonly: true, sha256: 'sha-ro' },
      ],
      objects: [
        ...baseProjection.objects,
        makeProjObj('pkg-app-a', '/Application', 'AR-PACKAGE', null, 'src-a'),
        makeProjObj('pkg-app-b', '/Application', 'AR-PACKAGE', null, 'src-b'),
      ],
    };
    const previewRxSignalChain = vi.fn().mockImplementation(async (req) => {
      if (req.target.mode === 'createSwc' && !req.target.targetFile) {
        return makeReadyPreview({
          canApply: false,
          files: [],
          blockers: [
            {
              code: 'TARGET_FILE_AMBIGUOUS',
              objectPath: '/Application',
              reason: '多个可写 ARXML 文件共享 /Application 包。',
            },
          ],
        });
      }
      return makeReadyPreview({
        canApply: true,
        primaryPath:
          req.target.mode === 'createSwc'
            ? `${req.target.composition}/${req.target.instanceName}`
            : req.target.instancePath,
      });
    });

    const view = renderCommunication(
      mockController({
        workspace: mockWorkspace(),
        projection: multiFileProjection,
        projectionStatus: 'ready',
        assemblyProjection: complexAssembly,
        assemblyProjectionStatus: 'ready',
        assemblyProjectionFingerprint: multiFileProjection.inputFingerprint,
        previewRxSignalChain,
      }),
      'r2-multifile',
    );

    fireEvent.click(view.getByTestId('comm-rx-connect-to-swc'));
    const body = within(document.body);
    const blockers = await body.findByTestId('rx-chain-blockers-section');
    expect(blockers.textContent).toContain('TARGET_FILE_AMBIGUOUS');

    const disclosure = body.getByTestId('rx-chain-target-location-disclosure');
    expect(disclosure.getAttribute('data-open')).toBe('true');
    expect(disclosure.classList.contains('is-highlighted')).toBe(true);
    expect(body.getByTestId('rx-chain-target-location-guidance')).toBeTruthy();

    chooseSelectOption(document.getElementById('rx-chain-package-path'), '/Application');
    chooseSelectOption(document.getElementById('rx-chain-target-file'), 'arxml/swc_b.arxml');
    await waitFor(() =>
      expect(previewRxSignalChain).toHaveBeenLastCalledWith(
        expect.objectContaining({
          target: expect.objectContaining({
            mode: 'createSwc',
            composition: ROOT_COMP,
            packagePath: '/Application',
            targetFile: 'arxml/swc_b.arxml',
          }),
        }),
      ),
    );
    await waitFor(() => expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(false));

    // ReuseInstance auto-selects createRunnable with deduplicated ReadVehicleSpeed_2
    fireEvent.click(body.getByTestId('rx-chain-mode-reuse'));
    expect(body.getByTestId('rx-chain-runnable-mode-reuse').disabled).toBe(true);
    expect(body.getByTestId('rx-chain-runnable-mode-create').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(body.getByTestId('rx-chain-reuse-runnable-name').value).toBe('ReadVehicleSpeed_2');

    // Accepts leading '_' C symbol and scientific integer-ms period, rejects 0.0125 sub-ms period
    fireEvent.change(body.getByTestId('rx-chain-reuse-symbol'), {
      target: { value: '_OpOnlyApp_ReadVehicleSpeed_2' },
    });
    fireEvent.change(body.getByTestId('rx-chain-reuse-period'), { target: { value: '5E-3' } });
    expect(body.queryByTestId('rx-chain-form-invalid')).toBeNull();
    fireEvent.change(body.getByTestId('rx-chain-reuse-period'), { target: { value: '0.0125' } });
    expect(body.getByTestId('rx-chain-form-invalid')).toBeTruthy();
    expect(body.getByTestId('rx-chain-apply-btn').disabled).toBe(true);
  });

  test('5. PortAssemblyPanel mapping badge precision, workbench readonly gates, and AddInstanceDialog stale recovery', async () => {
    const mappedUnknownEvInst = `${ROOT_COMP}/MappedWithUnknownEv`;
    const zeroEventUnmappedInst = `${ROOT_COMP}/ZeroEventProto`;
    const missingPartitionInst = `${ROOT_COMP}/MissingPartitionProto`;
    const serviceInst = `${ROOT_COMP}/ServiceCompInst`;

    const assemblyProj = makeMultiEventAssembly({
      instances: [
        makeInst(ROOT_COMP, mappedUnknownEvInst, '/Application/MappedApp'),
        makeInst(ROOT_COMP, zeroEventUnmappedInst, '/Application/ZeroEventApp'),
        makeInst(ROOT_COMP, missingPartitionInst, '/Application/PartGapApp'),
        makeInst(ROOT_COMP, serviceInst, '/Services/BswService'),
      ],
      types: [
        makeType(ROOT_COMP, 'COMPOSITION-SW-COMPONENT-TYPE', [], null, 'composition.arxml'),
        makeType('/Application/MappedApp', 'APPLICATION-SW-COMPONENT-TYPE', [mappedUnknownEvInst]),
        makeType(
          '/Application/ZeroEventApp',
          'APPLICATION-SW-COMPONENT-TYPE',
          [zeroEventUnmappedInst],
          true,
        ),
        makeType('/Application/PartGapApp', 'APPLICATION-SW-COMPONENT-TYPE', [
          missingPartitionInst,
        ]),
        makeType('/Services/BswService', 'SERVICE-SW-COMPONENT-TYPE', [serviceInst]),
      ],
      events: [
        // owner !== null && state === 'unknown': event-level task gap, NOT missing ECU/RTE instance mapping
        makeTimingEvent({
          instance: mappedUnknownEvInst,
          event: '/Application/MappedApp/Behavior/Tick',
          runnable: '/Application/MappedApp/Behavior/Step',
          owner: '/Configuration/Rte/MappedWithUnknownEv',
          mapping: '/Configuration/Rte/MappedWithUnknownEv/Tick',
          state: 'unknown',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
        }),
      ],
    });

    const projectionWithMappings = mockProjection({
      objects: [
        makeProjObj('obj-inst-mapped', mappedUnknownEvInst, 'SW-COMPONENT-PROTOTYPE'),
        makeProjObj('obj-inst-zero', zeroEventUnmappedInst, 'SW-COMPONENT-PROTOTYPE'),
        makeProjObj('obj-inst-partgap', missingPartitionInst, 'SW-COMPONENT-PROTOTYPE'),
        makeProjObj('obj-ecu-map', '/Extract/Mapping/EcuMap', 'SWC-TO-ECU-MAPPING', null, 's2'),
        makeProjObj(
          'obj-rte-mapped',
          '/Configuration/Rte/MappedWithUnknownEv',
          'ECUC-CONTAINER-VALUE',
          '/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance',
          's3',
        ),
        makeProjObj(
          'obj-rte-partgap',
          '/Configuration/Rte/MissingPartitionProto',
          'ECUC-CONTAINER-VALUE',
          '/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance',
          's3',
        ),
        makeProjObj(
          'obj-ecuc-part',
          '/Configuration/EcuC/EcucPartitionCollection/MainPartition',
          'ECUC-CONTAINER-VALUE',
          '/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition',
          's3',
        ),
      ],
      references: [
        makeProjRef('obj-ecu-map', 'f1', mappedUnknownEvInst, 'obj-inst-mapped'),
        makeProjRef('obj-rte-mapped', 'f2', mappedUnknownEvInst, 'obj-inst-mapped'),
        makeProjRef('obj-ecuc-part', 'f3', mappedUnknownEvInst, 'obj-inst-mapped'),
        makeProjRef('obj-ecu-map', 'f4', missingPartitionInst, 'obj-inst-partgap'),
        makeProjRef('obj-rte-partgap', 'f5', missingPartitionInst, 'obj-inst-partgap'),
      ],
    });

    expect(
      checkInstanceNeedsEcuRteMapping(
        assemblyProj.instances[3],
        [],
        projectionWithMappings,
        assemblyProj,
      ),
    ).toBe(false);

    const schedView = render(
      React.createElement(SchedulingView, {
        controller: mockController({
          workspace: mockWorkspace(),
          projection: projectionWithMappings,
          projectionStatus: 'ready',
          assemblyProjection: assemblyProj,
          assemblyProjectionStatus: 'ready',
          schedFocus: { tab: 'assembly' },
        }),
      }),
    );

    // 1) owner !== null && state === 'unknown' MUST NOT show unmapped badge
    fireEvent.click(schedView.getByTestId('asm-instance-item-MappedWithUnknownEv'));
    expect(schedView.queryByTestId('asm-instance-unmapped-badge')).toBeNull();
    // 2) 0-event unmapped application prototype MUST show unmapped badge
    fireEvent.click(schedView.getByTestId('asm-instance-item-ZeroEventProto'));
    expect(schedView.getByTestId('asm-instance-unmapped-badge')).toBeTruthy();
    // 3) Missing unique EcucPartition ref MUST show unmapped badge
    fireEvent.click(schedView.getByTestId('asm-instance-item-MissingPartitionProto'));
    expect(schedView.getByTestId('asm-instance-unmapped-badge')).toBeTruthy();
    cleanup();

    // 5b: Workbench readonly / updateInstalling gates re-checked in dialog & applyRxSignalChain
    const dualProjection = makeDualChannelCommProjection();
    let gateController = mockController({
      workspace: mockWorkspace(),
      projection: dualProjection,
      projectionStatus: 'ready',
      assemblyProjection: makeMultiEventAssembly(),
      assemblyProjectionStatus: 'ready',
      assemblyProjectionFingerprint: dualProjection.inputFingerprint,
      previewRxSignalChain: vi.fn().mockResolvedValue(makeReadyPreview()),
    });
    const gateView = renderCommunication(gateController, 'r2-gates');
    fireEvent.click(gateView.getByTestId('comm-rx-connect-to-swc'));
    await within(document.body).findByTestId('rx-chain-created-section');
    expect(within(document.body).getByTestId('rx-chain-apply-btn').disabled).toBe(false);

    gateController = { ...gateController, updateInstalling: true };
    gateView.rerender(
      React.createElement(
        ViewNavigationMemoryProvider,
        { store: gateView.store, projectKey: 'r2-gates' },
        React.createElement(CommunicationView, { controller: gateController }),
      ),
    );
    expect(within(document.body).getByTestId('rx-chain-apply-btn').disabled).toBe(true);
    cleanup();

    const ipcCall = vi.fn();
    const readonlyState = mockController({
      workspace: mockWorkspace(),
      assemblyProjection: makeMultiEventAssembly({
        readOnlyReason: 'Layered project is read-only',
      }),
    });
    const readonlyActions = createAssemblyActions(
      {
        state: readonlyState,
        stateRef: { current: readonlyState },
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
      readonlyActions.applyRxSignalChain(
        {
          comSignalPath: '/Config/Com/Sig_CAN0_VehicleSpeed',
          target: {
            mode: 'reuseInstance',
            instancePath: ECHO_INST,
            port: { mode: 'createPort', portName: 'SpeedIn', interfacePath: null },
            runnable: {
              mode: 'reuseRunnable',
              runnablePath: '/Application/EchoApp/Behavior/Periodic',
            },
            taskBinding: null,
          },
        },
        { revision: 'rev-1' },
      ),
    ).rejects.toThrow(ProductError);
    expect(ipcCall).not.toHaveBeenCalled();

    // 5c: AddInstanceDialog detects model.revision drift & backend stale rejection with Re-preview recovery
    const previewAssemblyChange = vi
      .fn()
      .mockResolvedValueOnce(makeAsmPreview('rev-1', `${ROOT_COMP}/FreshMappedInst`, '<B/>'))
      .mockResolvedValueOnce(makeAsmPreview('rev-2', `${ROOT_COMP}/FreshMappedInst`, '<C/>'))
      .mockResolvedValueOnce(makeAsmPreview('rev-3', `${ROOT_COMP}/FreshMappedInst`, '<D/>'));
    const applyAssemblyChange = vi
      .fn()
      .mockRejectedValueOnce(new ProductError(message('backend.assembly.stale')))
      .mockResolvedValueOnce({
        result: {
          workspace: mockWorkspace({ dirty: true }),
          path: `${ROOT_COMP}/FreshMappedInst`,
          historyDepth: 1,
        },
        projection: mockProjection(),
        assemblyProjection: assemblyProj,
        refreshFailed: false,
      });

    const addController = mockController({
      workspace: mockWorkspace(),
      previewAssemblyChange,
      applyAssemblyChange,
    });
    const modelRev1 = buildAssemblyViewModel(
      makeMultiEventAssembly({
        revision: 'rev-1',
        types: [
          ...makeMultiEventAssembly().types,
          makeType('/Application/MultiApp', 'APPLICATION-SW-COMPONENT-TYPE', [], true),
        ],
      }),
      mockProjection(),
      ROOT_COMP,
    );
    const onApplied = vi.fn();
    const addView = render(
      React.createElement(AddInstanceDialog, {
        controller: addController,
        model: modelRev1,
        initialTypePath: '/Application/MultiApp',
        initialMapped: true,
        onClose: vi.fn(),
        onApplied,
      }),
    );

    const body = within(document.body);
    fireEvent.change(document.getElementById('asm-add-inst-name'), {
      target: { value: 'FreshMappedInst' },
    });
    fireEvent.click(body.getByTestId('add-instance-preview-btn'));
    await body.findByTestId('git-diff-viewer');
    expect(body.getByTestId('add-instance-apply-btn').disabled).toBe(false);

    // Drift model.revision from rev-1 -> rev-2
    addView.rerender(
      React.createElement(AddInstanceDialog, {
        controller: addController,
        model: { ...modelRev1, revision: 'rev-2' },
        initialTypePath: '/Application/MultiApp',
        initialMapped: true,
        onClose: vi.fn(),
        onApplied,
      }),
    );
    expect(body.getByTestId('add-instance-stale-banner')).toBeTruthy();
    expect(body.getByTestId('add-instance-apply-btn').disabled).toBe(true);

    // Re-preview recovers at rev-2
    fireEvent.click(body.getByTestId('add-instance-preview-btn'));
    await waitFor(() => expect(body.getByTestId('add-instance-apply-btn').disabled).toBe(false));

    // Backend stale rejection on Apply marks dialog stale & blocks Apply until Re-preview
    fireEvent.click(body.getByTestId('add-instance-apply-btn'));
    await body.findByTestId('add-instance-stale-banner');
    expect(body.getByTestId('add-instance-apply-btn').disabled).toBe(true);

    fireEvent.click(body.getByTestId('add-instance-preview-btn'));
    await waitFor(() => expect(body.getByTestId('add-instance-apply-btn').disabled).toBe(false));
    fireEvent.click(body.getByTestId('add-instance-apply-btn'));
    await waitFor(() => expect(onApplied).toHaveBeenCalledWith(`${ROOT_COMP}/FreshMappedInst`));
  });
});
