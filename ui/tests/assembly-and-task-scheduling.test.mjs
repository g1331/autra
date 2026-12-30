// @vitest-environment jsdom
import { chooseSelectOption } from './support/select.mjs';
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const tauriMock = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: tauriMock.invoke }));

import { previewLanguage } from '../src/i18n';
import { createAssemblyActions } from '../src/features/editing/assemblyActions';
import { createBatchEditing } from '../src/features/editing/batchEditing';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { SchedulingView } from '../src/features/views/SchedulingView';
import {
  buildAssemblyViewModel,
  findReplaceableConnector,
  formatReservedPositions,
  nextAvailableTaskPosition,
} from '../src/features/views/model/assembly';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

const COMP = '/Application/Pipeline';
const LEFT = `${COMP}/Left`;
const RIGHT = `${COMP}/Right`;
const INGRESS = `${COMP}/Ingress`;
const SERVER = `${COMP}/CalibServer`;
const IF_SPEED = '/Interfaces/SpeedIf';
const IF_QUEUED = '/Interfaces/QueuedSpeedIf';
const IF_CALIB = '/Interfaces/CalibServiceIf';

function buildMultiInstanceAssemblyProjection(overrides = {}) {
  return {
    revision: 'rev-1',
    readOnlyReason: null,
    compositions: [COMP],
    instances: [
      {
        composition: COMP,
        path: INGRESS,
        file: 'composition.arxml',
        typePath: '/Application/IngressType',
      },
      {
        composition: COMP,
        path: LEFT,
        file: 'composition.arxml',
        typePath: '/Application/Observe',
      },
      {
        composition: COMP,
        path: RIGHT,
        file: 'composition.arxml',
        typePath: '/Application/Observe',
      },
      {
        composition: COMP,
        path: SERVER,
        file: 'composition.arxml',
        typePath: '/Application/CalibType',
      },
    ],
    types: [
      {
        path: '/Application/IngressType',
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: false,
        instances: [INGRESS],
      },
      {
        path: '/Application/Observe',
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: true,
        instances: [LEFT, RIGHT],
      },
      {
        path: '/Application/CalibType',
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: false,
        instances: [SERVER],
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
        path: IF_SPEED,
        kind: 'SENDER-RECEIVER-INTERFACE',
        members: [
          {
            path: `${IF_SPEED}/Speed`,
            dataType: '/DataTypes/uint16',
            queued: false,
            arguments: [],
            errors: [],
          },
        ],
      },
      {
        path: IF_QUEUED,
        kind: 'SENDER-RECEIVER-INTERFACE',
        members: [
          {
            path: `${IF_QUEUED}/Sample`,
            dataType: '/DataTypes/uint16',
            queued: true,
            arguments: [],
            errors: [],
          },
        ],
      },
      {
        path: IF_CALIB,
        kind: 'CLIENT-SERVER-INTERFACE',
        members: [
          {
            path: `${IF_CALIB}/ReadOffset`,
            dataType: null,
            queued: false,
            arguments: [
              {
                path: `${IF_CALIB}/ReadOffset/val`,
                direction: 'OUT',
                dataType: '/DataTypes/uint16',
              },
            ],
            errors: [],
          },
        ],
      },
    ],
    ports: [
      {
        endpoint: { context: COMP, port: `${COMP}/P_ExtSpeed` },
        composition: COMP,
        direction: 'P',
        interface: IF_SPEED,
        specs: [],
        connections: [`${COMP}/DelExtSpeed`],
        readOnlyReason: null,
      },
      {
        endpoint: { context: INGRESS, port: '/Application/IngressType/P_SpeedOut' },
        composition: COMP,
        direction: 'P',
        interface: IF_SPEED,
        specs: [
          { kind: 'NONQUEUED-SENDER-COM-SPEC', member: `${IF_SPEED}/Speed`, queueLength: null },
        ],
        connections: [`${COMP}/IngressToLeft`],
        readOnlyReason: null,
      },
      {
        endpoint: { context: LEFT, port: '/Application/Observe/R_SpeedIn' },
        composition: COMP,
        direction: 'R',
        interface: IF_SPEED,
        specs: [
          { kind: 'NONQUEUED-RECEIVER-COM-SPEC', member: `${IF_SPEED}/Speed`, queueLength: null },
        ],
        connections: [`${COMP}/IngressToLeft`],
        readOnlyReason: null,
      },
      {
        endpoint: { context: LEFT, port: '/Application/Observe/P_SpeedOut' },
        composition: COMP,
        direction: 'P',
        interface: IF_SPEED,
        specs: [
          { kind: 'NONQUEUED-SENDER-COM-SPEC', member: `${IF_SPEED}/Speed`, queueLength: null },
        ],
        connections: [`${COMP}/DelExtSpeed`],
        readOnlyReason: null,
      },
      {
        endpoint: { context: LEFT, port: '/Application/Observe/R_CalibClient' },
        composition: COMP,
        direction: 'R',
        interface: IF_CALIB,
        specs: [{ kind: 'CLIENT-COM-SPEC', member: `${IF_CALIB}/ReadOffset`, queueLength: null }],
        connections: [`${COMP}/LeftCalibCall`],
        readOnlyReason: null,
      },
      {
        endpoint: { context: RIGHT, port: '/Application/Observe/R_SpeedIn' },
        composition: COMP,
        direction: 'R',
        interface: IF_SPEED,
        specs: [
          { kind: 'NONQUEUED-RECEIVER-COM-SPEC', member: `${IF_SPEED}/Speed`, queueLength: null },
        ],
        connections: [],
        readOnlyReason: null,
      },
      {
        endpoint: { context: RIGHT, port: '/Application/Observe/R_QueuedIn' },
        composition: COMP,
        direction: 'R',
        interface: IF_QUEUED,
        specs: [
          { kind: 'QUEUED-RECEIVER-COM-SPEC', member: `${IF_QUEUED}/Sample`, queueLength: 4 },
        ],
        connections: [],
        readOnlyReason: null,
      },
      {
        endpoint: { context: SERVER, port: '/Application/CalibType/P_CalibSrv' },
        composition: COMP,
        direction: 'P',
        interface: IF_CALIB,
        specs: [{ kind: 'SERVER-COM-SPEC', member: `${IF_CALIB}/ReadOffset`, queueLength: 1 }],
        connections: [`${COMP}/LeftCalibCall`],
        readOnlyReason: null,
      },
    ],
    connectors: [
      {
        interface: IF_SPEED,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP}/IngressToLeft`,
        composition: COMP,
        delegation: false,
        from: { context: INGRESS, port: '/Application/IngressType/P_SpeedOut' },
        to: { context: LEFT, port: '/Application/Observe/R_SpeedIn' },
      },
      {
        interface: IF_CALIB,
        interfaceKind: 'CLIENT-SERVER-INTERFACE',
        path: `${COMP}/LeftCalibCall`,
        composition: COMP,
        delegation: false,
        from: { context: LEFT, port: '/Application/Observe/R_CalibClient' },
        to: { context: SERVER, port: '/Application/CalibType/P_CalibSrv' },
      },
      {
        interface: IF_SPEED,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP}/DelExtSpeed`,
        composition: COMP,
        delegation: true,
        from: { context: COMP, port: `${COMP}/P_ExtSpeed` },
        to: { context: LEFT, port: '/Application/Observe/P_SpeedOut' },
      },
    ],
    tasks: [
      {
        path: '/Configuration/Os/Task_A',
        extended: true,
        osEvents: ['/Configuration/Os/Ev_10ms', '/Configuration/Os/Ev_Rx'],
        reservedPositions: [0],
      },
      {
        path: '/Configuration/Os/Task_B',
        extended: false,
        osEvents: [],
        reservedPositions: [],
      },
    ],
    events: [
      {
        instance: LEFT,
        event: '/Application/Observe/IB/Ev_Timing10ms',
        kind: 'TIMING-EVENT',
        runnable: '/Application/Observe/IB/SampleRunnable',
        periodSeconds: '0.01',
        sourcePort: null,
        member: null,
        owner: '/Configuration/Rte/LeftInst',
        mapping: '/Configuration/Rte/LeftInst/Map_Sample',
        state: 'bound',
        task: '/Configuration/Os/Task_A',
        osEvent: '/Configuration/Os/Ev_10ms',
        position: 1,
        timingSource: '/Configuration/Os/Alarm_10ms',
      },
      {
        instance: LEFT,
        event: '/Application/Observe/IB/Ev_SpeedRx',
        kind: 'DATA-RECEIVED-EVENT',
        runnable: '/Application/Observe/IB/FilterRunnable',
        periodSeconds: null,
        sourcePort: '/Application/Observe/R_SpeedIn',
        member: `${IF_SPEED}/Speed`,
        owner: '/Configuration/Rte/LeftInst',
        mapping: '/Configuration/Rte/LeftInst/Map_Filter',
        state: 'bound',
        task: '/Configuration/Os/Task_A',
        osEvent: '/Configuration/Os/Ev_Rx',
        position: 2,
        timingSource: null,
      },
      {
        instance: SERVER,
        event: '/Application/CalibType/IB/Ev_ReadOffset',
        kind: 'OPERATION-INVOKED-EVENT',
        runnable: '/Application/CalibType/IB/CalibServiceRunnable',
        periodSeconds: null,
        sourcePort: '/Application/CalibType/P_CalibSrv',
        member: `${IF_CALIB}/ReadOffset`,
        owner: '/Configuration/Rte/ServerInst',
        mapping: '/Configuration/Rte/ServerInst/Map_Calib',
        state: 'bound',
        task: '/Configuration/Os/Task_B',
        osEvent: null,
        position: 1,
        timingSource: null,
      },
      {
        instance: RIGHT,
        event: '/Application/Observe/IB/Ev_SpeedRx',
        kind: 'DATA-RECEIVED-EVENT',
        runnable: '/Application/Observe/IB/FilterRunnable',
        periodSeconds: null,
        sourcePort: '/Application/Observe/R_SpeedIn',
        member: `${IF_SPEED}/Speed`,
        owner: '/Configuration/Rte/RightInst',
        mapping: null,
        state: 'unbound',
        task: null,
        osEvent: null,
        position: null,
        timingSource: null,
      },
      {
        instance: RIGHT,
        event: '/Application/Observe/IB/Ev_Timing10ms',
        kind: 'TIMING-EVENT',
        runnable: '/Application/Observe/IB/SampleRunnable',
        periodSeconds: '0.01',
        sourcePort: null,
        member: null,
        owner: null,
        mapping: null,
        state: 'unknown',
        task: null,
        osEvent: null,
        position: null,
        timingSource: null,
      },
    ],
    timingSources: ['/Configuration/Os/Alarm_10ms', '/Configuration/Os/SchTbl_20ms'],
    generationDiagnostics: [],
    ...overrides,
  };
}

function makeController(overrides = {}) {
  const assemblyProjection = buildMultiInstanceAssemblyProjection();
  return mockController({
    selectObject: vi.fn().mockResolvedValue(undefined),
    workspace: mockWorkspace({ name: 'MultiSwcEcu' }),
    capabilities: mockCapabilities({ hasWorkspace: true, canUndo: true, canRedo: true }),
    projection: mockProjection({
      objects: [
        {
          objectId: 'obj-os-a',
          path: '/Configuration/Os/Task_A',
          shortName: 'Task_A',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Os/OsTask',
          parentId: null,
          sourceId: 's1',
        },
        {
          objectId: 'obj-if-queued',
          path: IF_QUEUED,
          shortName: 'QueuedSpeedIf',
          kind: 'SENDER-RECEIVER-INTERFACE',
          definitionId: null,
          parentId: null,
          sourceId: 's1',
        },
        {
          objectId: 'obj-conn-1',
          path: `${COMP}/IngressToLeft`,
          shortName: 'IngressToLeft',
          kind: 'ASSEMBLY-SW-CONNECTOR',
          definitionId: null,
          parentId: null,
          sourceId: 's1',
        },
        {
          objectId: 'obj-inst-left',
          path: LEFT,
          shortName: 'Left',
          kind: 'SW-COMPONENT-PROTOTYPE',
          definitionId: null,
          parentId: null,
          sourceId: 's1',
        },
        {
          objectId: 'obj-type-observe',
          path: '/Application/Observe',
          shortName: 'Observe',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          definitionId: null,
          parentId: null,
          sourceId: 's1',
        },
      ],
    }),
    assemblyProjection,
    ...overrides,
  });
}

beforeEach(() => {
  previewLanguage('zh-CN');
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  previewLanguage('system');
  vi.restoreAllMocks();
});

describe('#872 Slice A2: ArchitectureCanvas entry, Port Assembly, and Tasks & Events UI', () => {
  test('ArchitectureCanvas exposes Application Port Assembly entry without nested card buttons and renders distinct cards for shared types', () => {
    const c = makeController({
      assemblyProjection: buildMultiInstanceAssemblyProjection({ instances: [] }),
    });
    // Type-only projection with two instances belonging to /Application/Observe
    c.assemblyProjection.instances = [
      {
        composition: COMP,
        path: LEFT,
        file: 'composition.arxml',
        typePath: '/Application/Observe',
      },
      {
        composition: COMP,
        path: RIGHT,
        file: 'composition.arxml',
        typePath: '/Application/Observe',
      },
    ];
    // Render with real instances first
    const view = render(React.createElement(ArchitectureCanvas, { controller: c }));
    // Application header has Port Assembly action
    const asmBtn = view.getByTestId('arch-app-assembly-btn');
    fireEvent.click(asmBtn);
    expect(c.focusScheduling).toHaveBeenCalledWith(expect.objectContaining({ tab: 'assembly' }));
    // No nested buttons inside any SWC .mod-card
    for (const card of view.container.querySelectorAll('.mod-card')) {
      expect(card.querySelectorAll('button').length).toBe(0);
    }
    // Clicking Left instance card carries exact Left instance context (never merges with Right)
    const leftCard = view.container.querySelector(`[data-swc-instance="${LEFT}"]`);
    expect(leftCard).not.toBeNull();
    fireEvent.click(leftCard);
    expect(c.focusScheduling).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'tasks', instancePath: LEFT, composition: COMP }),
    );
    cleanup();

    // When assemblyProjection has 2 instances of the same type, each instance gets its own card with exact instancePath
    const multiController = makeController({
      assemblyProjection: buildMultiInstanceAssemblyProjection({
        instances: [
          {
            composition: COMP,
            path: LEFT,
            file: 'composition.arxml',
            typePath: '/Application/Observe',
          },
          {
            composition: COMP,
            path: RIGHT,
            file: 'composition.arxml',
            typePath: '/Application/Observe',
          },
        ],
      }),
    });
    const multiView = render(
      React.createElement(ArchitectureCanvas, { controller: multiController }),
    );
    expect(multiView.container.querySelector(`[data-swc-instance="${LEFT}"]`)).not.toBeNull();
    expect(multiView.container.querySelector(`[data-swc-instance="${RIGHT}"]`)).not.toBeNull();
    expect(multiView.container.querySelectorAll('select').length).toBe(0);
  });

  test('Port Assembly locks source, shows connectable + connected + blocked inline rejection reason (zh-CN & en), supports independent Left/Right connections, atomic replace, C/S, Delegation, and 0 native <select>', async () => {
    const candidatesMock = vi.fn().mockResolvedValue([
      {
        endpoint: { context: LEFT, port: '/Application/Observe/R_SpeedIn' },
        status: 'connected',
        objectPath: `${COMP}/IngressToLeft`,
        reason: null,
        generationDiagnostics: [],
      },
      {
        endpoint: { context: RIGHT, port: '/Application/Observe/R_SpeedIn' },
        status: 'connectable',
        objectPath: '/Application/Observe/R_SpeedIn',
        reason: null,
        generationDiagnostics: [],
      },
      {
        endpoint: { context: RIGHT, port: '/Application/Observe/R_QueuedIn' },
        status: 'blocked',
        objectPath: IF_QUEUED,
        reason: { key: 'backend.assembly.queue', params: { path: IF_QUEUED } },
        generationDiagnostics: null,
      },
    ]);
    const previewMock = vi.fn().mockResolvedValue({
      revision: 'preview-rev-42',
      path: `${COMP}/Asm_Ingress_Right_P_SpeedOut`,
      affected: [],
      removed: [],
      blockers: [],
      before: [],
      after: [],
      files: [
        {
          path: 'composition.arxml',
          changed: true,
          before: '<CONNECTORS/>',
          after: '<CONNECTORS><ASSEMBLY-SW-CONNECTOR/></CONNECTORS>',
        },
      ],
      generationDiagnostics: [],
    });
    const applyMock = vi.fn().mockResolvedValue({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path: `${COMP}/Asm_Ingress_Right_P_SpeedOut`,
        historyDepth: 1,
      },
      projection: null,
      assemblyProjection: null,
      refreshFailed: false,
    });

    const c = makeController({
      schedFocus: { tab: 'assembly' },
      loadAssemblyCandidates: candidatesMock,
      previewAssemblyChange: previewMock,
      applyAssemblyChange: applyMock,
    });

    const view = render(React.createElement(SchedulingView, { controller: c }));
    expect(view.getByTestId('port-assembly-panel')).toBeTruthy();
    expect(view.container.querySelectorAll('select').length).toBe(0);

    // Connector detail table clearly lists Assembly S/R, Assembly C/S (调用), and Delegation (委派)
    const detailText = view.getByTestId('asm-connectors-detail-section').textContent ?? '';
    expect(detailText).toContain('Assembly · S/R');
    expect(detailText).toContain('Assembly · C/S');
    expect(detailText).toContain('调用');
    expect(detailText).toContain('Delegation');

    // Lock Ingress.P_SpeedOut on demand via Connect Port composer
    fireEvent.click(view.getByTestId('asm-instance-item-Ingress'));
    fireEvent.click(view.getByTestId('asm-connect-port-toggle-btn'));
    await waitFor(() => expect(candidatesMock).toHaveBeenCalledTimes(1));

    // Left.R_SpeedIn is Connected, Right.R_SpeedIn is Connectable (independent!), Right.R_QueuedIn is Blocked with visible inline reason
    await waitFor(() => {
      expect(
        view.getByTestId('asm-right-port-Left-R_SpeedIn').getAttribute('data-candidate-status'),
      ).toBe('connected');
      expect(
        view.getByTestId('asm-right-port-Right-R_SpeedIn').getAttribute('data-candidate-status'),
      ).toBe('connectable');
      expect(
        view.getByTestId('asm-right-port-Right-R_QueuedIn').getAttribute('data-candidate-status'),
      ).toBe('blocked');
    });

    const reasonEl = view.getByTestId('asm-reject-reason-Right-R_QueuedIn');
    expect(reasonEl.textContent).toContain('队列');
    // Clicking Locate Interface jumps to the interface object in ECUC tree
    fireEvent.click(view.getByTestId('asm-locate-iface-Right-R_QueuedIn'));
    expect(c.selectObject).toHaveBeenCalledWith('obj-if-queued');

    // Select Right.R_SpeedIn -> preview diff -> confirm connect with revision
    fireEvent.click(view.getByTestId('asm-right-port-Right-R_SpeedIn'));
    expect(view.getByTestId('asm-connect-action-bar')).toBeTruthy();
    fireEvent.click(view.getByTestId('asm-preview-connect-btn'));
    await waitFor(() => expect(view.getByTestId('connection-preview-dialog')).toBeTruthy());
    fireEvent.click(view.getByTestId('connection-preview-apply-btn'));
    await waitFor(() =>
      expect(applyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          connect: expect.objectContaining({
            to: { context: RIGHT, port: '/Application/Observe/R_SpeedIn' },
          }),
        }),
        expect.objectContaining({ revision: 'preview-rev-42' }),
      ),
    );

    // Switch to Delegation mode: left rail shows composition boundary port P_ExtSpeed with inner->outer flow
    fireEvent.click(view.getByTestId('asm-mode-delegation'));
    const boundaryPort = view.getByTestId('asm-left-port-Pipeline-P_ExtSpeed');
    expect(boundaryPort.textContent).toContain('数据由内向外');
    expect(view.container.querySelectorAll('select').length).toBe(0);
  });

  test('Delete Instance dialog blocks deletion when referenced by connectors and offers locate action', async () => {
    const previewMock = vi.fn().mockResolvedValue({
      revision: 'del-rev-1',
      path: COMP,
      affected: [],
      removed: [LEFT],
      blockers: [`${COMP}/IngressToLeft`],
      before: [],
      after: [],
      files: [],
      generationDiagnostics: [],
    });
    const c = makeController({
      schedFocus: { tab: 'assembly' },
      previewAssemblyChange: previewMock,
    });
    const view = render(React.createElement(SchedulingView, { controller: c }));
    fireEvent.click(view.getByTestId('asm-delete-inst-Left'));

    await waitFor(() => expect(view.getByTestId('assembly-remove-blocked')).toBeTruthy());
    expect(view.getByTestId('assembly-remove-confirm-btn').disabled).toBe(true);
    expect(view.getByTestId('assembly-remove-dialog').textContent).toContain('保留共享组件类型');
  });

  test('Tasks & Events expands real RtePositionInTask order, displays all 3 event kinds, separates Unbound & Mapping Unknown, disables adjacent moves when filtered, and supports cross-task move preview', async () => {
    const previewMock = vi.fn().mockResolvedValue({
      revision: 'move-rev-7',
      path: '/Configuration/Rte/LeftInst/Map_Filter',
      affected: ['/Configuration/Os/Task_A', '/Configuration/Os/Task_B'],
      removed: [],
      blockers: [],
      before: [
        {
          instance: LEFT,
          event: '/Application/Observe/IB/Ev_Timing10ms',
          kind: 'TIMING-EVENT',
          runnable: '/Application/Observe/IB/SampleRunnable',
          periodSeconds: '0.01',
          sourcePort: null,
          member: null,
          owner: null,
          mapping: null,
          state: 'bound',
          task: '/Configuration/Os/Task_A',
          osEvent: '/Configuration/Os/Ev_10ms',
          position: 1,
          timingSource: '/Configuration/Os/Alarm_10ms',
        },
        {
          instance: LEFT,
          event: '/Application/Observe/IB/Ev_SpeedRx',
          kind: 'DATA-RECEIVED-EVENT',
          runnable: '/Application/Observe/IB/FilterRunnable',
          periodSeconds: null,
          sourcePort: '/Application/Observe/R_SpeedIn',
          member: `${IF_SPEED}/Speed`,
          owner: null,
          mapping: null,
          state: 'bound',
          task: '/Configuration/Os/Task_A',
          osEvent: '/Configuration/Os/Ev_Rx',
          position: 2,
          timingSource: null,
        },
        {
          instance: SERVER,
          event: '/Application/CalibType/IB/Ev_ReadOffset',
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Application/CalibType/IB/CalibServiceRunnable',
          periodSeconds: null,
          sourcePort: '/Application/CalibType/P_CalibSrv',
          member: `${IF_CALIB}/ReadOffset`,
          owner: null,
          mapping: null,
          state: 'bound',
          task: '/Configuration/Os/Task_B',
          osEvent: null,
          position: 1,
          timingSource: null,
        },
      ],
      after: [
        {
          instance: LEFT,
          event: '/Application/Observe/IB/Ev_Timing10ms',
          kind: 'TIMING-EVENT',
          runnable: '/Application/Observe/IB/SampleRunnable',
          periodSeconds: '0.01',
          sourcePort: null,
          member: null,
          owner: null,
          mapping: null,
          state: 'bound',
          task: '/Configuration/Os/Task_A',
          osEvent: '/Configuration/Os/Ev_10ms',
          position: 1,
          timingSource: '/Configuration/Os/Alarm_10ms',
        },
        {
          instance: LEFT,
          event: '/Application/Observe/IB/Ev_SpeedRx',
          kind: 'DATA-RECEIVED-EVENT',
          runnable: '/Application/Observe/IB/FilterRunnable',
          periodSeconds: null,
          sourcePort: '/Application/Observe/R_SpeedIn',
          member: `${IF_SPEED}/Speed`,
          owner: null,
          mapping: null,
          state: 'bound',
          task: '/Configuration/Os/Task_B',
          osEvent: null,
          position: 1,
          timingSource: null,
        },
        {
          instance: SERVER,
          event: '/Application/CalibType/IB/Ev_ReadOffset',
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Application/CalibType/IB/CalibServiceRunnable',
          periodSeconds: null,
          sourcePort: '/Application/CalibType/P_CalibSrv',
          member: `${IF_CALIB}/ReadOffset`,
          owner: null,
          mapping: null,
          state: 'bound',
          task: '/Configuration/Os/Task_B',
          osEvent: null,
          position: 2,
          timingSource: null,
        },
      ],
      files: [
        { path: 'rte.arxml', changed: true, before: '<VALUE>2</VALUE>', after: '<VALUE>1</VALUE>' },
      ],
      generationDiagnostics: [],
    });
    const applyMock = vi.fn().mockResolvedValue({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path: '/Configuration/Rte/LeftInst/Map_Filter',
        historyDepth: 1,
      },
      projection: null,
      assemblyProjection: null,
      refreshFailed: false,
    });

    const c = makeController({
      previewAssemblyChange: previewMock,
      applyAssemblyChange: applyMock,
    });
    const view = render(React.createElement(SchedulingView, { controller: c }));
    expect(view.container.querySelectorAll('select').length).toBe(0);

    // Task_A selected by default shows TimingEvent (10 ms) at #1 and DataReceivedEvent (R_SpeedIn) at #2
    const taskASeq = view.getByTestId('task-seq-Task_A');
    expect(taskASeq.textContent).toContain('TimingEvent');
    expect(taskASeq.textContent).toContain('10 ms');
    expect(taskASeq.textContent).toContain('R_SpeedIn');

    // First row Move Up is disabled while #1 is selected
    expect(view.getByTestId('event-move-up-Left-Ev_Timing10ms').disabled).toBe(true);

    // Selecting #2 shows DataReceivedEvent in detail bar; Move Down is disabled; Move Up reorders to #1
    fireEvent.click(view.getByTestId('sched-seq-row-Left-Ev_SpeedRx'));
    expect(view.getByTestId('sched-selected-event-detail').textContent).toContain(
      'DataReceivedEvent',
    );
    expect(view.getByTestId('event-move-down-Left-Ev_SpeedRx').disabled).toBe(true);

    // Clicking Move Up on #2 invokes atomic reorder to slot #1
    fireEvent.click(view.getByTestId('event-move-up-Left-Ev_SpeedRx'));
    await waitFor(() =>
      expect(applyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          bind: expect.objectContaining({
            instance: LEFT,
            event: '/Application/Observe/IB/Ev_SpeedRx',
            task: '/Configuration/Os/Task_A',
            position: 1,
          }),
        }),
        expect.any(Object),
      ),
    );

    // Filtering disables adjacent moves and provides "Show full order"
    fireEvent.change(view.getByTestId('sched-events-search'), { target: { value: 'Filter' } });
    expect(within(taskASeq).getByTestId('sched-filtered-order-notice')).toBeTruthy();
    expect(view.getByTestId('event-move-up-Left-Ev_SpeedRx').disabled).toBe(true);
    fireEvent.click(within(taskASeq).getByTestId('sched-show-full-order-btn'));
    expect(view.queryByTestId('sched-filtered-order-notice')).toBeNull();

    // Open Move To dialog -> verify 0 native <select>, preview diff & sequence comparison
    fireEvent.click(view.getByTestId('sched-seq-row-Left-Ev_SpeedRx'));
    fireEvent.click(view.getByTestId('event-move-to-Left-Ev_SpeedRx'));
    expect(view.getByTestId('event-bind-dialog-body').querySelectorAll('select').length).toBe(0);
    fireEvent.click(view.getByTestId('event-bind-preview-diff-btn'));
    await waitFor(() => expect(view.getByTestId('event-bind-sequence-compare')).toBeTruthy());
    expect(view.getByTestId('event-bind-sequence-compare').textContent).toContain('Task_A');
    expect(view.getByTestId('event-bind-sequence-compare').textContent).toContain('Task_B');
    expect(view.getByTestId('event-bind-diff-viewer')).toBeTruthy();
    fireEvent.click(within(document.body).getByRole('button', { name: '取消' }));

    // Switching to Task_B in master rail shows OperationInvokedEvent (P_CalibSrv)
    fireEvent.click(view.getByTestId('task-rail-Task_B'));
    const taskBSeq = view.getByTestId('task-seq-Task_B');
    expect(taskBSeq.textContent).toContain('OperationInvokedEvent');
    expect(taskBSeq.textContent).toContain('P_CalibSrv');

    // Unbound (Must bind) and Needs confirmation are strictly separated in master rail
    fireEvent.click(view.getByTestId('task-rail-unbound'));
    expect(view.getByTestId('sched-unbound-events').textContent).toContain('Right');
    fireEvent.click(view.getByTestId('task-rail-unknown'));
    expect(view.getByTestId('sched-unknown-events').textContent).toContain('需确认');
  });

  test('Model helpers enforce reserved BSW slots and atomic replacement eligibility', () => {
    const model = buildAssemblyViewModel(
      buildMultiInstanceAssemblyProjection(),
      mockProjection(),
      COMP,
    );
    const taskA = model.tasks.find((t) => t.shortName === 'Task_A');
    expect(nextAvailableTaskPosition(taskA.task, taskA.boundEvents)).toBe(3);

    // Occupancy conflict in same delegation mode is replaceable
    const occCandidate = {
      endpoint: { context: LEFT, port: '/Application/Observe/R_SpeedIn' },
      status: 'blocked',
      objectPath: `${COMP}/IngressToLeft`,
      reason: { text: 'occupied' },
      generationDiagnostics: null,
    };
    const repl = findReplaceableConnector(
      model,
      {
        composition: COMP,
        delegation: false,
        from: { context: INGRESS, port: '/Application/IngressType/P_SpeedOut' },
        replace: null,
      },
      occCandidate.endpoint,
      occCandidate,
    );
    expect(repl?.shortName).toBe('IngressToLeft');

    // Cross-mode (delegation vs assembly) occupancy is NOT atomically replaceable
    const crossMode = findReplaceableConnector(
      model,
      {
        composition: COMP,
        delegation: true,
        from: { context: COMP, port: `${COMP}/P_ExtSpeed` },
        replace: null,
      },
      occCandidate.endpoint,
      occCandidate,
    );
    expect(crossMode).toBeNull();
  });

  test('Type-only SWC card with multiple prototypes opens instance picker dialog instead of picking first silently', () => {
    const c = makeController({
      assemblyProjection: null,
      projection: mockProjection({
        objects: [
          {
            objectId: 'obj-type-observe',
            path: '/Application/Observe',
            shortName: 'Observe',
            kind: 'APPLICATION-SW-COMPONENT-TYPE',
            definitionId: null,
            parentId: null,
            sourceId: 's1',
          },
          {
            objectId: 'obj-left',
            path: LEFT,
            shortName: 'Left',
            kind: 'SW-COMPONENT-PROTOTYPE',
            definitionId: null,
            parentId: null,
            sourceId: 's1',
          },
          {
            objectId: 'obj-right',
            path: RIGHT,
            shortName: 'Right',
            kind: 'SW-COMPONENT-PROTOTYPE',
            definitionId: null,
            parentId: null,
            sourceId: 's1',
          },
        ],
        references: [
          {
            objectId: 'obj-left',
            targetId: 'obj-type-observe',
            fieldId: 'r1',
            rawPath: '/Application/Observe',
            dest: 'APPLICATION-SW-COMPONENT-TYPE',
            reason: null,
          },
          {
            objectId: 'obj-right',
            targetId: 'obj-type-observe',
            fieldId: 'r2',
            rawPath: '/Application/Observe',
            dest: 'APPLICATION-SW-COMPONENT-TYPE',
            reason: null,
          },
        ],
      }),
    });

    const view = render(React.createElement(ArchitectureCanvas, { controller: c }));
    const typeCard = view.container.querySelector('.mod-card[data-mod="SWC_Observe"]');
    expect(typeCard).not.toBeNull();
    fireEvent.click(typeCard);

    // Must NOT navigate immediately; must present the explicit instance picker dialog
    expect(c.focusScheduling).not.toHaveBeenCalled();
    const picker = view.getByTestId('arch-instance-picker-list');
    expect(picker.textContent).toContain('Left');
    expect(picker.textContent).toContain('Right');

    // User explicitly chooses Right
    fireEvent.click(picker.querySelector(`[data-instance-path="${RIGHT}"]`));
    expect(c.focusScheduling).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'tasks', instancePath: RIGHT }),
    );
  });

  test('English locale shows inline rejection reasons without hover, narrow (<760px) degrades gracefully with Change source, and cross-subtab View Port / View Triggers round-trip cleanly', async () => {
    previewLanguage('en');
    const origGetBoundingClientRect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this instanceof HTMLElement && this.dataset?.testid === 'port-assembly-panel') {
        return {
          width: 680,
          height: 600,
          top: 0,
          left: 0,
          right: 680,
          bottom: 600,
          x: 0,
          y: 0,
          toJSON() {},
        };
      }
      return origGetBoundingClientRect.call(this);
    });

    const candidatesMock = vi.fn().mockResolvedValue([
      {
        endpoint: { context: RIGHT, port: '/Application/Observe/R_QueuedIn' },
        status: 'blocked',
        objectPath: IF_QUEUED,
        reason: { key: 'backend.assembly.queue', params: { path: IF_QUEUED } },
        generationDiagnostics: null,
      },
    ]);
    const c = makeController({
      loadAssemblyCandidates: candidatesMock,
    });
    const view = render(React.createElement(SchedulingView, { controller: c }));

    // From Tasks & Events, select Left DataReceivedEvent and click "View port" -> jumps to Port Assembly
    fireEvent.click(view.getByTestId('sched-seq-row-Left-Ev_SpeedRx'));
    fireEvent.click(view.getByTestId('event-inspect-port-Left-Ev_SpeedRx'));
    await waitFor(() => expect(view.getByTestId('port-assembly-panel')).toBeTruthy());

    // Narrow viewport (<760px) with locked source displays top locked summary + Change source button
    await waitFor(() => expect(view.getByTestId('asm-narrow-source-summary')).toBeTruthy());
    expect(view.getByTestId('asm-narrow-change-source-btn').textContent).toContain('Change source');

    // English rejection reason is visible inline (not hover-only)
    await waitFor(() => {
      const reason = view.getByTestId('asm-reject-reason-Right-R_QueuedIn');
      expect(reason.textContent).toContain('queue');
    });

    // Click "Change source" returns to origin list; click "View triggers" jumps back to Tasks & Events with temp locate filter banner
    fireEvent.click(view.getByTestId('asm-narrow-change-source-btn'));
    fireEvent.click(view.getByTestId('asm-view-triggers-Left'));
    expect(view.getByTestId('sched-locate-filter-banner').textContent).toContain('Locating Left');
    fireEvent.click(view.getByTestId('sched-clear-temp-filter-btn'));
    expect(view.queryByTestId('sched-locate-filter-banner')).toBeNull();
  });

  test('Stale revision rejection on apply preserves dialog draft and shows error notice', async () => {
    const previewMock = vi.fn().mockResolvedValue({
      revision: 'stale-rev-1',
      path: `${COMP}/ObserveThird`,
      affected: [LEFT, RIGHT],
      removed: [],
      blockers: [],
      before: [],
      after: [],
      files: [
        {
          path: 'composition.arxml',
          changed: true,
          before: '<COMPONENTS/>',
          after: '<COMPONENTS><SW-COMPONENT-PROTOTYPE/></COMPONENTS>',
        },
      ],
      generationDiagnostics: [],
    });
    const applyMock = vi
      .fn()
      .mockRejectedValue(new Error('Project or request changed. Preview again'));
    // Put multi-instantiable Observe type first so add-instance is immediately eligible
    const baseProj = buildMultiInstanceAssemblyProjection();
    baseProj.types = [baseProj.types[1], baseProj.types[0], baseProj.types[2], baseProj.types[3]];
    const c = makeController({
      assemblyProjection: baseProj,
      schedFocus: { tab: 'assembly' },
      previewAssemblyChange: previewMock,
      applyAssemblyChange: applyMock,
    });
    const view = render(React.createElement(SchedulingView, { controller: c }));
    fireEvent.click(view.getByTestId('asm-add-instance-btn'));

    const nameInput = view.getByLabelText('实例短名（组合内唯一）');
    fireEvent.change(nameInput, { target: { value: 'ObserveThird' } });
    fireEvent.click(view.getByTestId('add-instance-apply-btn'));

    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Preview again'));
    // Dialog stays open and user's typed short name draft is preserved!
    expect(view.getByLabelText('实例短名（组合内唯一）').value).toBe('ObserveThird');
  });

  test('Direct apply without preview, undo/redo state sync, and lossless reload work via SchedulingView', async () => {
    const applyMock = vi.fn().mockResolvedValue({
      result: {
        workspace: mockWorkspace({ dirty: true }),
        path: `${COMP}/Asm_Ingress_Right_P_SpeedOut`,
        historyDepth: 1,
      },
      projection: mockProjection({ inputFingerprint: 'epoch-1:1', dirty: true }),
      assemblyProjection: buildMultiInstanceAssemblyProjection({ revision: 'rev-2' }),
      refreshFailed: false,
    });
    const candidatesMock = vi.fn().mockResolvedValue([
      {
        endpoint: { context: RIGHT, port: '/Application/Observe/R_SpeedIn' },
        status: 'connectable',
        objectPath: '/Application/Observe/R_SpeedIn',
        reason: null,
        generationDiagnostics: [],
      },
    ]);
    const c = makeController({
      schedFocus: { tab: 'assembly' },
      loadAssemblyCandidates: candidatesMock,
      applyAssemblyChange: applyMock,
    });
    const view = render(React.createElement(SchedulingView, { controller: c }));
    fireEvent.click(view.getByTestId('asm-instance-item-Ingress'));
    fireEvent.click(view.getByTestId('asm-connect-port-toggle-btn'));
    await waitFor(() =>
      expect(
        view.getByTestId('asm-right-port-Right-R_SpeedIn').getAttribute('data-candidate-status'),
      ).toBe('connectable'),
    );
    fireEvent.click(view.getByTestId('asm-right-port-Right-R_SpeedIn'));
    // Direct apply without preview passes revision: null
    fireEvent.click(view.getByTestId('asm-apply-connect-btn'));
    await waitFor(() =>
      expect(applyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          connect: expect.objectContaining({
            to: { context: RIGHT, port: '/Application/Observe/R_SpeedIn' },
          }),
        }),
        expect.objectContaining({ revision: null }),
      ),
    );
  });
});

describe('Multi-instance authoring and task mapping', () => {
  const revision = 'reviewed-change';
  const observe = '/Application/Observe';
  const taskA = '/Configuration/Os/Task_A';
  const taskB = '/Configuration/Os/Task_B';
  function open(tab = 'assembly', overrides = {}) {
    const previewAssemblyChange = vi.fn().mockResolvedValue({
      revision,
      path: RIGHT,
      affected: [],
      removed: [],
      blockers: [],
      before: [],
      after: [],
      generationDiagnostics: [],
      files: [{ path: 'composition.arxml', changed: true, before: '<OLD/>', after: '<NEW/>' }],
    });
    const applyAssemblyChange = vi
      .fn()
      .mockResolvedValue({ result: { path: RIGHT }, refreshFailed: false });
    const controller = makeController({
      schedFocus: { tab },
      previewAssemblyChange,
      applyAssemblyChange,
      ...overrides,
    });
    render(React.createElement(SchedulingView, { controller }));
    return controller;
  }
  const body = within(document.body);
  const byId = (id) => body.getByTestId(id);
  const click = (id) => fireEvent.click(byId(id));
  const change = (input, value) => fireEvent.change(input, { target: { value } });
  const select = (id, value) => chooseSelectOption(document.getElementById(id), value);
  const previewDiff = () => fireEvent.click(body.getByRole('button', { name: /预览 ARXML 差异/ }));
  const cancel = () => fireEvent.click(body.getByRole('button', { name: '取消' }));

  test('adding an instance checks multiplicity and uniqueness, then invalidates preview on rename', async () => {
    const c = open();
    click('asm-add-instance-btn');
    const type = within(byId('add-instance-dialog')).getByRole('combobox');
    chooseSelectOption(type, '/Application/CalibType');
    expect(byId('add-instance-multi-blocked').textContent).toContain('CalibType');
    expect(byId('add-instance-apply-btn').disabled).toBe(true);
    chooseSelectOption(type, observe);
    const input = body.getByLabelText('实例短名（组合内唯一）');
    change(input, 'Right');
    expect(byId('add-instance-preview-btn').disabled).toBe(true);
    change(input, 'Third');
    click('add-instance-preview-btn');
    await body.findByText(/NEW/);
    change(input, 'Fourth');
    expect(body.queryByText(/NEW/)).toBeNull();
    click('add-instance-apply-btn');
    await waitFor(() => expect(body.queryByTestId('add-instance-dialog')).toBeNull());
    expect(c.applyAssemblyChange).toHaveBeenCalledWith(
      { addInstance: { composition: COMP, typePath: observe, name: 'Fourth' } },
      expect.objectContaining({ revision: null }),
    );
  });

  test('rename rejects a sibling name, keeps input on preview error and applies the reviewed change', async () => {
    const c = open();
    click('asm-rename-inst-Left');
    const input = body.getByDisplayValue('Left');
    change(input, 'Right');
    expect(byId('rename-instance-apply-btn').disabled).toBe(true);
    change(input, 'FrontLeft');
    c.previewAssemblyChange.mockRejectedValueOnce(new Error('Preview unavailable'));
    previewDiff();
    await body.findByText('Preview unavailable');
    expect(input.value).toBe('FrontLeft');
    previewDiff();
    await body.findByText(/NEW/);
    click('rename-instance-apply-btn');
    await waitFor(() => expect(body.queryByTestId('rename-instance-apply-btn')).toBeNull());
    expect(c.applyAssemblyChange).toHaveBeenCalledWith(
      { renameInstance: { path: LEFT, name: 'FrontLeft' } },
      expect.objectContaining({ revision }),
    );
  });

  test('queued receiver length applies per member to the shared type and must be 1..65535', async () => {
    const c = open();
    click('asm-add-port-btn');
    expect(byId('add-port-dialog').querySelector('select')).toBeNull();
    const dialog = within(byId('add-port-dialog'));
    const [owner, iface] = dialog.getAllByRole('combobox');
    chooseSelectOption(owner, observe);
    expect(byId('add-port-shared-impact').textContent).toContain('2');
    chooseSelectOption(iface, IF_QUEUED);
    expect(dialog.queryByText('队列长度')).toBeNull();
    fireEvent.click(dialog.getByText(/接收/));
    change(dialog.getByPlaceholderText('R_SpeedIn'), 'R_Buffer');
    const length = dialog.getByDisplayValue('4');
    for (const value of ['0', '65536', '']) {
      change(length, value);
      expect(byId('add-port-apply-btn').disabled).toBe(true);
    }
    change(length, '65535');
    click('add-port-preview-btn');
    await body.findByText(/NEW/);
    change(length, '1');
    expect(body.queryByText(/NEW/)).toBeNull();
    c.applyAssemblyChange.mockRejectedValueOnce(new Error('Type changed'));
    click('add-port-apply-btn');
    await body.findByText('Type changed');
    expect(length.value).toBe('1');
    click('add-port-apply-btn');
    await waitFor(() => expect(body.queryByTestId('add-port-dialog')).toBeNull());
    expect(c.applyAssemblyChange).toHaveBeenLastCalledWith(
      {
        addPort: {
          name: 'R_Buffer',
          provided: false,
          typePath: observe,
          interface: IF_QUEUED,
          queueLengths: { [IF_QUEUED + '/Sample']: 1 },
        },
      },
      expect.objectContaining({ revision: null }),
    );
  });

  test.each([
    ['Right', 'asm-delete-inst-Right', { deleteInstance: { path: RIGHT } }],
    [null, 'asm-detail-disconnect-DelExtSpeed', { disconnect: { path: COMP + '/DelExtSpeed' } }],
    [
      null,
      'asm-detail-disconnect-IngressToLeft',
      { disconnect: { path: COMP + '/IngressToLeft' } },
    ],
  ])(
    '%s %s requires a successful impact scan, then allows cancellation or confirmation',
    async (instanceToSelect, button, request) => {
      const c = open();
      if (instanceToSelect) click('asm-instance-item-' + instanceToSelect);
      c.previewAssemblyChange.mockRejectedValueOnce(new Error('Scan failed'));
      click(button);
      await body.findByText('Scan failed');
      expect(byId('assembly-remove-confirm-btn').disabled).toBe(true);
      cancel();
      expect(c.applyAssemblyChange).not.toHaveBeenCalled();
      click(button);
      await waitFor(() => expect(byId('assembly-remove-confirm-btn').disabled).toBe(false));
      previewDiff();
      expect(body.getByText(/NEW/)).toBeTruthy();
      click('assembly-remove-confirm-btn');
      await waitFor(() => expect(body.queryByTestId('assembly-remove-dialog')).toBeNull());
      expect(c.applyAssemblyChange).toHaveBeenCalledWith(
        request,
        expect.objectContaining({ revision }),
      );
    },
  );

  test.each([
    ['assembly', 'Right', 'Right-P_SpeedOut', 'Left-R_SpeedIn', 0],
    ['delegation', null, 'Pipeline-P_ExtSpeed', 'Ingress-P_SpeedOut', 2],
  ])(
    '%s replacement is a single connect request with the occupied connector path',
    async (mode, instanceName, source, target, index) => {
      const projection = buildMultiInstanceAssemblyProjection();
      const old = projection.connectors[index];
      const endpoint = mode === 'assembly' ? old.to : projection.connectors[0].from;
      const from =
        mode === 'assembly' ? { context: RIGHT, port: observe + '/P_SpeedOut' } : old.from;
      if (mode === 'assembly') {
        const provided = projection.ports.find((p) => p.endpoint.port === from.port);
        projection.ports.push({ ...provided, endpoint: from, connections: [] });
      }
      const loadAssemblyCandidates = vi.fn().mockResolvedValue([
        {
          endpoint,
          status: 'blocked',
          objectPath: old.path,
          reason: { key: 'backend.assembly.occupied', params: { path: old.path } },
          generationDiagnostics: [],
        },
      ]);
      const c = open('assembly', { loadAssemblyCandidates, assemblyProjection: projection });
      if (mode === 'delegation') {
        click('asm-mode-delegation');
        click('asm-left-port-' + source);
      } else {
        click('asm-instance-item-' + instanceName);
        click('asm-connect-port-toggle-btn');
      }
      fireEvent.click(await body.findByTestId('asm-replace-btn-' + target));
      expect(byId('asm-replace-diff-summary').textContent).toContain('Speed');
      change(byId('asm-connector-name-input'), 'Replacement');
      click('asm-apply-connect-btn');
      await waitFor(() => expect(body.queryByTestId('asm-connect-action-bar')).toBeNull());
      expect(c.applyAssemblyChange).toHaveBeenCalledOnce();
      expect(c.applyAssemblyChange).toHaveBeenCalledWith(
        {
          connect: {
            query: {
              composition: COMP,
              delegation: mode === 'delegation',
              from,
              replace: old.path,
            },
            to: endpoint,
            name: 'Replacement',
          },
        },
        expect.objectContaining({ revision: null }),
      );
    },
  );

  test('switching sources at the narrow breakpoint ignores a late response for the previous source', async () => {
    const pending = Promise.withResolvers();
    const loadAssemblyCandidates = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('Cannot load targets'));
    open('assembly', { loadAssemblyCandidates });
    const panel = byId('port-assembly-panel');
    const bounds = vi.spyOn(panel, 'getBoundingClientRect');
    bounds.mockReturnValue({ width: 759 });
    fireEvent.resize(window);
    click('asm-instance-item-Ingress');
    click('asm-connect-port-toggle-btn');
    expect(body.queryByTestId('asm-origin-picker')).toBeNull();
    click('asm-narrow-change-source-btn');
    click('asm-instance-item-Left');
    click('asm-left-port-Left-P_SpeedOut');
    await body.findByText('Cannot load targets');
    await act(async () => pending.resolve([]));
    expect(byId('asm-narrow-source-summary').textContent).toContain('Left');
    expect(body.getByText('Cannot load targets')).toBeTruthy();
    bounds.mockReturnValue({ width: 760 });
    fireEvent.resize(window);
    expect(body.queryByTestId('asm-narrow-source-summary')).toBeNull();
    expect(byId('asm-left-port-Left-P_SpeedOut').getAttribute('aria-pressed')).toBe('true');
  });

  test('moving from extended to basic clears OS event and a rejected apply keeps the edited position', async () => {
    const c = open('tasks');
    click('sched-seq-row-Left-Ev_SpeedRx');
    click('event-move-to-Left-Ev_SpeedRx');
    const position = document.getElementById('sched-bind-position-input');
    for (const value of ['0', '-1', '65536']) {
      change(position, value);
      const applyBtn = byId('event-bind-apply-btn');
      expect(applyBtn.disabled).toBe(true);
      expect(within(byId('event-bind-dialog-body')).getByText(/未被 BSW 占用/)).toBeTruthy();
      expect(applyBtn.closest('.disabled-tooltip-wrap')?.tabIndex).toBe(0);
      expect(
        document.getElementById(applyBtn.getAttribute('aria-describedby'))?.textContent,
      ).toMatch(/未被 BSW 占用/);
      expect(applyBtn.hasAttribute('title')).toBe(false);
    }
    change(position, '1');
    click('event-bind-preview-diff-btn');
    await body.findByTestId('event-bind-diff-viewer');
    expect(c.previewAssemblyChange).toHaveBeenCalledWith({
      bind: expect.objectContaining({
        task: taskA,
        position: 1,
        osEvent: '/Configuration/Os/Ev_Rx',
      }),
    });
    select('sched-bind-task', taskB);
    expect(byId('os-event-cleared-reason').textContent).toContain('Task_B');
    expect(body.queryByTestId('event-bind-diff-viewer')).toBeNull();
    change(position, '2');
    c.previewAssemblyChange.mockRejectedValueOnce(new Error('Sequence unavailable'));
    click('event-bind-preview-seq-btn');
    await body.findByText('Sequence unavailable');
    expect(position.value).toBe('2');
    c.applyAssemblyChange.mockRejectedValueOnce(new Error('Slot occupied'));
    click('event-bind-apply-btn');
    await body.findByText('Slot occupied');
    expect(position.value).toBe('2');
    expect(c.applyAssemblyChange).toHaveBeenCalledWith(
      {
        bind: {
          instance: LEFT,
          event: observe + '/IB/Ev_SpeedRx',
          task: taskB,
          osEvent: null,
          timingSource: null,
          position: 2,
        },
      },
      expect.objectContaining({ revision: null }),
    );
    cancel();
    expect(body.queryByTestId('event-bind-dialog-body')).toBeNull();
  });

  test.each([
    ['Task_A', 'Left', 'Ev_Timing10ms', 0],
    ['Task_A', 'Left', 'Ev_SpeedRx', 1],
    ['Task_B', 'CalibServer', 'Ev_ReadOffset', 2],
  ])(
    'bind and unbind %s %s.%s by instance and event path',
    async (taskShort, instance, name, index) => {
      const projection = buildMultiInstanceAssemblyProjection();
      const event = projection.events[index];
      const c = open('tasks');
      click('task-rail-' + taskShort);
      click('sched-seq-row-' + instance + '-' + name);
      click('event-unbind-' + instance + '-' + name);
      previewDiff();
      await body.findByText(/NEW/);
      click('event-unbind-confirm-btn');
      await waitFor(() => expect(body.queryByTestId('event-unbind-confirm-btn')).toBeNull());
      expect(c.applyAssemblyChange).toHaveBeenCalledWith(
        { unbind: { instance: event.instance, event: event.event } },
        expect.objectContaining({ revision }),
      );
      cleanup();
      const unbound = {
        ...event,
        state: 'unbound',
        task: null,
        osEvent: null,
        position: null,
        timingSource: null,
        mapping: null,
      };
      projection.events[index] = unbound;
      const reopened = open('tasks', { assemblyProjection: projection });
      click('task-rail-unbound');
      click('sched-seq-row-' + instance + '-' + name);
      click('event-bind-' + instance + '-' + name);
      const isServerEvent = event.kind === 'OPERATION-INVOKED-EVENT';
      if (event.kind === 'TIMING-EVENT')
        select('sched-bind-timing-source', projection.timingSources[1]);
      if (!isServerEvent) {
        select('sched-bind-os-event', '/Configuration/Os/Ev_Rx');
      } else {
        // Owner task Task_A (with BSW reserved slots) is excluded for OPERATION-INVOKED-EVENT.
        expect(document.getElementById('sched-bind-task')?.textContent).toContain('Task_B');
      }
      change(document.getElementById('sched-bind-position-input'), '3');
      click('event-bind-preview-diff-btn');
      await waitFor(() => expect(byId('event-bind-apply-btn').disabled).toBe(false));
      click('event-bind-apply-btn');
      await waitFor(() => expect(body.queryByTestId('event-bind-dialog-body')).toBeNull());
      expect(reopened.applyAssemblyChange).toHaveBeenCalledWith(
        {
          bind: {
            instance: event.instance,
            event: event.event,
            task: isServerEvent ? taskB : taskA,
            osEvent: isServerEvent ? null : '/Configuration/Os/Ev_Rx',
            position: 3,
            timingSource: index === 0 ? projection.timingSources[1] : null,
          },
        },
        expect.objectContaining({ revision }),
      );
    },
  );

  test('on-demand Timeline toggle switches to periodic ticks and clicking a task returns to execution sequence', () => {
    open('tasks');
    expect(body.queryByTestId('sched-timeline-view')).toBeNull();
    click('sched-timeline-toggle-btn');
    expect(byId('sched-timeline-view')).toBeTruthy();
    click('sched-tl-row-Task_B');
    expect(body.queryByTestId('sched-timeline-view')).toBeNull();
    expect(byId('task-seq-Task_B')).toBeTruthy();
  });

  test('bidirectional Runnable <-> Instance navigation preserves exact selection and records history', () => {
    const c = open('tasks');
    click('sched-seq-row-Left-Ev_Timing10ms');
    click('event-inspect-port-Left-Ev_Timing10ms');
    expect(byId('port-assembly-panel')).toBeTruthy();
    expect(c.focusScheduling).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'assembly', instancePath: LEFT }),
    );
    // Candidates composer stays closed by default when jumping from a TimingEvent without sourcePort
    expect(byId('asm-connect-port-toggle-btn').getAttribute('aria-expanded')).toBe('false');
    // Related execution sequence chip jumps directly back to FilterRunnable inside Task_A
    click('asm-related-runnable-FilterRunnable');
    expect(byId('task-seq-Task_A')).toBeTruthy();
    expect(byId('sched-selected-event-detail').textContent).toContain('FilterRunnable');
    expect(c.focusScheduling).toHaveBeenCalledWith(
      expect.objectContaining({
        tab: 'tasks',
        instancePath: LEFT,
        taskPath: taskA,
        eventPath: '/Application/Observe/IB/Ev_SpeedRx',
      }),
    );
  });

  test('keyboard navigation moves across execution sequence rows and Escape steps back in Port Assembly composer', () => {
    open('tasks');
    const row1 = byId('sched-seq-row-Left-Ev_Timing10ms');
    const row2 = byId('sched-seq-row-Left-Ev_SpeedRx');
    act(() => row1.focus());
    fireEvent.keyDown(row1, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(row2);
    expect(byId('sched-selected-event-detail').textContent).toContain('FilterRunnable');

    click('sched-tab-assembly');
    click('asm-connect-port-toggle-btn');
    expect(byId('asm-connect-port-toggle-btn').getAttribute('aria-expanded')).toBe('true');
    // First Escape unlocks source, second Escape closes composer
    fireEvent.keyDown(byId('port-assembly-panel'), { key: 'Escape' });
    fireEvent.keyDown(byId('port-assembly-panel'), { key: 'Escape' });
    expect(byId('asm-connect-port-toggle-btn').getAttribute('aria-expanded')).toBe('false');
  });

  test('formatReservedPositions sorts numerically ascending, deduplicates, and compacts contiguous runs', () => {
    expect(formatReservedPositions([])).toEqual({
      sorted: [],
      compact: '',
      full: '',
      compressed: false,
    });
    expect(formatReservedPositions([0])).toEqual({
      sorted: [0],
      compact: '0',
      full: '0',
      compressed: false,
    });
    expect(formatReservedPositions([1, 9, 10, 11, 12, 2, 3, 7, 8, 0])).toEqual({
      sorted: [0, 1, 2, 3, 7, 8, 9, 10, 11, 12],
      compact: '0–3, 7–12',
      full: '0, 1, 2, 3, 7, 8, 9, 10, 11, 12',
      compressed: true,
    });
    // Duplicates and non-finite inputs are cleaned before range formatting
    expect(formatReservedPositions([15, 3, 1, 2, 2, 0, 3, 8, 9, 5, Number.NaN])).toEqual({
      sorted: [0, 1, 2, 3, 5, 8, 9, 15],
      compact: '0–3, 5, 8–9, 15',
      full: '0, 1, 2, 3, 5, 8, 9, 15',
      compressed: true,
    });
    // Non-contiguous slots stay uncompressed with compressed: false
    expect(formatReservedPositions([20, 4, 0, 12, 8])).toEqual({
      sorted: [0, 4, 8, 12, 20],
      compact: '0, 4, 8, 12, 20',
      full: '0, 4, 8, 12, 20',
      compressed: false,
    });
  });

  test('EventBindingDialog renders 10+ unsorted BSW reserved slots cleanly below the position input with compact ranges, full tooltip, and intact label in zh-CN & EN', () => {
    const unsortedSlots = [1, 9, 10, 11, 12, 2, 3, 7, 8, 0];
    const makeProjectionWithSlots = (slots) => {
      const projection = buildMultiInstanceAssemblyProjection();
      projection.tasks[0].reservedPositions = slots;
      return projection;
    };

    // zh-CN with contiguous runs -> compact range + full sorted tooltip
    open('tasks', { assemblyProjection: makeProjectionWithSlots(unsortedSlots) });
    click('sched-bind-event-btn');
    const posInputZh = document.getElementById('sched-bind-position-input');
    const posLabelZh = document.querySelector('label[for="sched-bind-position-input"]');
    const hintZh = byId('event-bind-reserved-slots');
    expect(posLabelZh.textContent).toBe('任务内位置（RtePositionInTask）');
    expect(posLabelZh.contains(hintZh)).toBe(false);
    expect(posInputZh.getAttribute('aria-describedby')).toBe('sched-bind-reserved-slots');
    expect(hintZh.textContent).toBe('BSW 占用槽：0–3, 7–12');
    expect(hintZh.getAttribute('title')).toBe('BSW 占用槽：0, 1, 2, 3, 7, 8, 9, 10, 11, 12');

    // Validation still rejects reserved slots and accepts free slots (e.g., 4)
    change(posInputZh, '10');
    expect(byId('event-bind-apply-btn').disabled).toBe(true);
    change(posInputZh, '4');
    expect(byId('event-bind-apply-btn').disabled).toBe(false);
    cleanup();

    // EN with 16 non-contiguous unsorted slots -> sorted list without redundant tooltip
    previewLanguage('en');
    const nonContig = [30, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28];
    open('tasks', { assemblyProjection: makeProjectionWithSlots(nonContig) });
    click('sched-bind-event-btn');
    const posLabelEn = document.querySelector('label[for="sched-bind-position-input"]');
    const hintEn = byId('event-bind-reserved-slots');
    expect(posLabelEn.textContent).toBe('Position in task (RtePositionInTask)');
    expect(posLabelEn.contains(hintEn)).toBe(false);
    expect(hintEn.textContent).toBe(
      'BSW reserved: 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30',
    );
    expect(hintEn.getAttribute('title')).toBeNull();
  });

  test('Directly invoked DID 0xF195 & ComMService callbacks are excluded from pending counts and cannot submit Task_Ecu, while Must-bind events remain bindable', async () => {
    const TASK_ECU = '/Configuration/Os/Task_Ecu';
    const INST_ECHO = `${COMP}/EchoApplicationInstance`;
    const INST_COMM = `${COMP}/ComMService`;
    const INST_DCM = `${COMP}/DcmService`;
    const INST_SENSOR = `${COMP}/UnmappedSensor`;

    const projection = {
      revision: 'rev-1136-1',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        {
          composition: COMP,
          path: INST_ECHO,
          file: 'composition.arxml',
          typePath: '/Application/EchoApplication',
        },
        {
          composition: COMP,
          path: INST_COMM,
          file: 'composition.arxml',
          typePath: '/Services/ComMService',
        },
        {
          composition: COMP,
          path: INST_DCM,
          file: 'composition.arxml',
          typePath: '/Services/DcmService',
        },
        {
          composition: COMP,
          path: INST_SENSOR,
          file: 'composition.arxml',
          typePath: '/Application/UnmappedSensor',
        },
      ],
      types: [
        {
          path: '/Application/EchoApplication',
          file: 'application.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_ECHO],
        },
        {
          path: '/Application/UnmappedSensor',
          file: 'application.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_SENSOR],
        },
        {
          path: '/Services/ComMService',
          file: 'services.arxml',
          kind: 'SERVICE-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_COMM],
        },
        {
          path: '/Services/DcmService',
          file: 'services.arxml',
          kind: 'SERVICE-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_DCM],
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
          path: '/Types/DataServices_SoftwareVersion',
          kind: 'CLIENT-SERVER-INTERFACE',
          members: [
            {
              path: '/Types/DataServices_SoftwareVersion/ReadData',
              dataType: null,
              queued: false,
              arguments: [],
              errors: [],
            },
          ],
        },
        {
          path: '/Types/ComM_UserRequest',
          kind: 'CLIENT-SERVER-INTERFACE',
          members: [
            {
              path: '/Types/ComM_UserRequest/GetCurrentComMode',
              dataType: null,
              queued: false,
              arguments: [],
              errors: [],
            },
          ],
        },
      ],
      ports: [
        {
          endpoint: {
            context: INST_ECHO,
            port: '/Application/EchoApplication/DataServices_SoftwareVersion',
          },
          composition: COMP,
          direction: 'P',
          interface: '/Types/DataServices_SoftwareVersion',
          specs: [],
          connections: [`${COMP}/DcmSwVer`],
          readOnlyReason: null,
        },
        {
          endpoint: {
            context: INST_DCM,
            port: '/Services/DcmService/DataServices_SoftwareVersion',
          },
          composition: COMP,
          direction: 'R',
          interface: '/Types/DataServices_SoftwareVersion',
          specs: [],
          connections: [`${COMP}/DcmSwVer`],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: '/Types/DataServices_SoftwareVersion',
          interfaceKind: 'CLIENT-SERVER-INTERFACE',
          path: `${COMP}/DcmSwVer`,
          composition: COMP,
          delegation: false,
          from: {
            context: INST_DCM,
            port: '/Services/DcmService/DataServices_SoftwareVersion',
          },
          to: {
            context: INST_ECHO,
            port: '/Application/EchoApplication/DataServices_SoftwareVersion',
          },
        },
      ],
      tasks: [
        {
          path: TASK_ECU,
          extended: true,
          osEvents: ['/Configuration/Os/Ev_App', '/Configuration/Os/Ev_Work'],
          reservedPositions: [0, 1, 2],
          priority: 1,
          isOwner: true,
        },
      ],
      events: [
        {
          instance: INST_ECHO,
          event: '/Application/EchoApplication/Behavior/Periodic20ms',
          kind: 'TIMING-EVENT',
          runnable: '/Application/EchoApplication/Behavior/DiagStep',
          periodSeconds: '0.02',
          sourcePort: null,
          member: null,
          owner: '/Configuration/Rte/EchoApplicationInstance',
          mapping: null,
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: [TASK_ECU],
          canCreateCompatibleTask: true,
          compatibilityReason: null,
        },
        {
          instance: INST_ECHO,
          event:
            '/Application/EchoApplication/Behavior/InvokeDataServices_SoftwareVersion_ReadData',
          kind: 'OPERATION-INVOKED-EVENT',
          runnable:
            '/Application/EchoApplication/Behavior/ServerDataServices_SoftwareVersion_ReadData',
          periodSeconds: null,
          sourcePort: '/Application/EchoApplication/DataServices_SoftwareVersion',
          member: '/Types/DataServices_SoftwareVersion/ReadData',
          owner: '/Configuration/Rte/EchoApplicationInstance',
          mapping:
            '/Configuration/Rte/EchoApplicationInstance/InvokeDataServices_SoftwareVersion_ReadData',
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'directlyInvoked',
          compatibleTasks: [],
          canCreateCompatibleTask: false,
          compatibilityReason: {
            key: 'backend.assembly.event.directly_invoked_no_task',
            params: {},
          },
        },
        {
          instance: INST_COMM,
          event: '/Services/ComMService/Behavior/InvokeGetCurrentComMode',
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Services/ComMService/Behavior/GetCurrentComMode',
          periodSeconds: null,
          sourcePort: '/Services/ComMService/UR_ComMUser',
          member: '/Types/ComM_UserRequest/GetCurrentComMode',
          owner: '/Configuration/Rte/ComMService',
          mapping: '/Configuration/Rte/ComMService/GetCurrentComMode',
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'directlyInvoked',
          compatibleTasks: [],
          canCreateCompatibleTask: false,
          compatibilityReason: {
            key: 'backend.assembly.event.directly_invoked_no_task',
            params: {},
          },
        },
        {
          instance: INST_SENSOR,
          event: '/Application/UnmappedSensor/Behavior/Periodic50ms',
          kind: 'TIMING-EVENT',
          runnable: '/Application/UnmappedSensor/Behavior/SampleSensor',
          periodSeconds: '0.05',
          sourcePort: null,
          member: null,
          owner: null,
          mapping: null,
          state: 'unknown',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'needsConfirmation',
          compatibleTasks: [],
          canCreateCompatibleTask: false,
          compatibilityReason: null,
        },
      ],
      timingSources: ['/Configuration/Os/Alarm_App'],
      generationDiagnostics: [],
    };

    // 1. Model stats exclude the 2 directly invoked callbacks from pendingCount (only 1 mustBind + 1 needsConfirmation = 2)
    const model = buildAssemblyViewModel(projection, mockProjection(), COMP);
    expect(model.unboundEvents).toHaveLength(1);
    expect(model.directlyInvokedEvents).toHaveLength(2);
    expect(model.unknownEvents).toHaveLength(1);
    expect(model.stats.pendingCount).toBe(2);
    expect(model.stats.directlyInvokedEventCount).toBe(2);

    // 2. Render Port Assembly Overview: pending pill shows 2 (not 4), directly invoked pill shows 2
    const applyAssemblyChange = vi.fn().mockResolvedValue({
      result: { path: '/Configuration/Rte/EchoApplicationInstance/Periodic20ms' },
    });
    const view = render(
      React.createElement(SchedulingView, {
        controller: mockController({
          workspace: mockWorkspace({ integrationCandidate: true }),
          capabilities: mockCapabilities({ hasWorkspace: true }),
          projection: mockProjection(),
          assemblyProjection: projection,
          schedFocus: { tab: 'assembly' },
          applyAssemblyChange,
        }),
      }),
    );
    expect(view.getByTestId('asm-stats-pills').textContent).toContain('2 待处理');
    expect(view.getByTestId('asm-stat-directly-invoked').textContent).toContain('2 直接调用');

    // 3. Switch to Tasks & Events: 3 distinct buckets in rail
    fireEvent.click(view.getByTestId('sched-tab-tasks'));
    expect(view.getByTestId('task-rail-unbound').textContent).toContain('必须绑定');
    expect(view.getByTestId('task-rail-unbound').textContent).toContain('1');
    expect(view.getByTestId('task-rail-unknown').textContent).toContain('需确认');
    expect(view.getByTestId('task-rail-unknown').textContent).toContain('1');
    expect(view.getByTestId('task-rail-directly-invoked').textContent).toContain('直接调用');
    expect(view.getByTestId('task-rail-directly-invoked').textContent).toContain('2');

    // 4. Directly invoked bucket shows SoftwareVersion & ComMService.GetCurrentComMode without any Bind CTA
    fireEvent.click(view.getByTestId('task-rail-directly-invoked'));
    expect(view.getByTestId('sched-directly-invoked-events').textContent).toContain(
      'ServerDataServices_SoftwareVersion_ReadData',
    );
    expect(view.getByTestId('sched-directly-invoked-events').textContent).toContain(
      'GetCurrentComMode',
    );
    expect(
      view.queryByTestId(
        'event-bind-EchoApplicationInstance-InvokeDataServices_SoftwareVersion_ReadData',
      ),
    ).toBeNull();
    expect(view.queryByTestId('event-bind-ComMService-InvokeGetCurrentComMode')).toBeNull();
    expect(view.getByTestId('sched-directly-invoked-note')).toBeTruthy();

    // 5. Must-bind event Periodic20ms remains bindable end-to-end onto Task_Ecu
    fireEvent.click(view.getByTestId('task-rail-unbound'));
    fireEvent.click(view.getByTestId('event-bind-EchoApplicationInstance-Periodic20ms'));
    expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(false);
    fireEvent.click(view.getByTestId('event-bind-apply-btn'));
    await waitFor(() =>
      expect(applyAssemblyChange).toHaveBeenCalledWith(
        {
          bind: expect.objectContaining({
            instance: INST_ECHO,
            event: '/Application/EchoApplication/Behavior/Periodic20ms',
            task: TASK_ECU,
          }),
        },
        expect.anything(),
      ),
    );
  });

  test('EventBindingDialog shows constraint and guided create-dedicated-task flow when zero compatible tasks exist, then returns to originating event', async () => {
    const TASK_ECU = '/Configuration/Os/Task_Ecu';
    const INST_CALIB = `${COMP}/CalibServerInstance`;
    const EV_CALIB = '/Application/CalibServer/Behavior/InvokeCalibrate';

    let currentProjection = {
      revision: 'rev-1136-2',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        {
          composition: COMP,
          path: INST_CALIB,
          file: 'composition.arxml',
          typePath: '/Application/CalibServer',
        },
      ],
      types: [
        {
          path: '/Application/CalibServer',
          file: 'application.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_CALIB],
        },
        {
          path: COMP,
          file: 'composition.arxml',
          kind: 'COMPOSITION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: null,
          instances: [],
        },
      ],
      interfaces: [],
      ports: [],
      connectors: [],
      tasks: [
        {
          path: TASK_ECU,
          extended: true,
          osEvents: ['/Configuration/Os/Ev_App'],
          reservedPositions: [0, 1],
          priority: 2,
          isOwner: true,
        },
      ],
      events: [
        {
          instance: INST_CALIB,
          event: EV_CALIB,
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Application/CalibServer/Behavior/Calibrate',
          periodSeconds: null,
          sourcePort: '/Application/CalibServer/CalibService',
          member: '/Types/CalibServiceIf/Calibrate',
          owner: '/Configuration/Rte/CalibServerInstance',
          mapping: null,
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: [],
          canCreateCompatibleTask: true,
          compatibilityReason: {
            key: 'backend.assembly.event.server_task_required',
            params: { ownerTask: 'Task_Ecu', ownerPriority: '2' },
          },
        },
      ],
      timingSources: [],
      generationDiagnostics: [],
    };

    const applyAssemblyChange = vi.fn().mockImplementation(async (req) => {
      if (req.addTask) {
        const createdPath = `/Configuration/Os/${req.addTask.name}`;
        currentProjection = {
          ...currentProjection,
          revision: 'rev-1136-3',
          tasks: [
            ...currentProjection.tasks,
            {
              path: createdPath,
              extended: false,
              osEvents: [],
              reservedPositions: [],
              priority: req.addTask.priority,
              isOwner: false,
            },
          ],
          events: currentProjection.events.map((ev) => ({
            ...ev,
            compatibleTasks: [createdPath],
            compatibilityReason: null,
          })),
        };
        return { result: { path: createdPath } };
      }
      return { result: { path: '/Configuration/Rte/CalibServerInstance/InvokeCalibrate' } };
    });

    const makeCtrl = () =>
      mockController({
        workspace: mockWorkspace({ integrationCandidate: true }),
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection: mockProjection(),
        assemblyProjection: currentProjection,
        schedFocus: { tab: 'tasks' },
        applyAssemblyChange,
      });

    const view = render(React.createElement(SchedulingView, { controller: makeCtrl() }));
    fireEvent.click(view.getByTestId('task-rail-unbound'));
    fireEvent.click(view.getByTestId('event-bind-CalibServerInstance-InvokeCalibrate'));

    // Zero compatible tasks: Task_Ecu is NOT shown, Confirm Bind is disabled, constraint + guided CTA shown
    expect(view.getByTestId('event-bind-no-compatible-task').textContent).toContain('Task_Ecu');
    expect(document.getElementById('sched-bind-task')).toBeNull();
    expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(true);

    // Open inline guided Create Dedicated Compatible Task form
    fireEvent.click(view.getByTestId('event-bind-create-task-toggle'));
    const nameInput = view.getByTestId('event-bind-new-task-name');
    const prioInput = view.getByTestId('event-bind-new-task-priority');
    expect(nameInput.value).toBe('Task_Calibrate');
    expect(prioInput.value).toBe('3'); // ownerPriority (2) + 1

    // Priority <= ownerPriority is rejected by validation
    fireEvent.change(prioInput, { target: { value: '2' } });
    expect(view.getByTestId('event-bind-create-task-confirm').disabled).toBe(true);

    // Valid priority creates the task and returns seamlessly to InvokeCalibrate
    fireEvent.change(prioInput, { target: { value: '5' } });
    expect(view.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);
    fireEvent.click(view.getByTestId('event-bind-create-task-confirm'));

    await waitFor(() =>
      expect(applyAssemblyChange).toHaveBeenCalledWith(
        { addTask: { name: 'Task_Calibrate', priority: 5 } },
        expect.anything(),
      ),
    );

    // Re-render with updated projection (simulating workbench state refresh)
    view.rerender(React.createElement(SchedulingView, { controller: makeCtrl() }));

    // Originating event stays focused, new compatible task is auto-selected, Task_Ecu stays excluded, and Confirm Bind is now ready!
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServerInstance.Calibrate',
    );
    expect(document.getElementById('sched-bind-task')?.textContent).toContain('Task_Calibrate');
    expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(false);

    fireEvent.click(view.getByTestId('event-bind-apply-btn'));
    await waitFor(() =>
      expect(applyAssemblyChange).toHaveBeenCalledWith(
        {
          bind: expect.objectContaining({
            instance: INST_CALIB,
            event: EV_CALIB,
            task: '/Configuration/Os/Task_Calibrate',
            osEvent: null,
            position: 0,
            timingSource: null,
          }),
        },
        expect.anything(),
      ),
    );
  });

  test('Round-1 review regressions: per-task OS event & timing trigger filtering, null-projection refresh preservation, ceilings + Os link, non-contradictory direct copy, strict validation & preview busy reset', async () => {
    const TASK_ECU = '/Configuration/Os/Task_Ecu';
    const TASK_RECV = '/Configuration/Os/Receiver';
    const TASK_SPARE = '/Configuration/Os/Spare';
    const INST_PROC = `${COMP}/Process`;
    const INST_CALIB = `${COMP}/CalibServer`;
    const EV_TIMING = '/Application/Process/Behavior/PulseEvent';
    const EV_DATA = '/Application/Process/Behavior/Consume';
    const EV_SERVER = '/Application/CalibServer/Behavior/InvokeCalibrate';

    // --- 1. Per-task compatible OS event bits & timing sources filtering (Findings 2 & 4) ---
    const filterProj = {
      revision: 'rev-r1-1',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        {
          composition: COMP,
          path: INST_PROC,
          file: 'comp.arxml',
          typePath: '/Application/Process',
        },
      ],
      types: [
        {
          path: '/Application/Process',
          file: 'app.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_PROC],
        },
        {
          path: COMP,
          file: 'comp.arxml',
          kind: 'COMPOSITION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: null,
          instances: [],
        },
      ],
      interfaces: [],
      ports: [],
      connectors: [],
      tasks: [
        {
          path: TASK_RECV,
          extended: true,
          osEvents: ['/Configuration/Os/Ev_Pulse', '/Configuration/Os/Ev_Data'],
          reservedPositions: [],
          priority: 5,
          isOwner: false,
        },
        {
          path: TASK_SPARE,
          extended: false,
          osEvents: [],
          reservedPositions: [],
          priority: 7,
          isOwner: false,
        },
      ],
      events: [
        {
          instance: INST_PROC,
          event: EV_DATA,
          kind: 'DATA-RECEIVED-EVENT',
          runnable: '/Application/Process/Behavior/ConsumeValue',
          periodSeconds: null,
          sourcePort: '/Application/Process/Value',
          member: '/Types/QueueInterface/Value',
          owner: '/Configuration/Rte/Process',
          mapping: null,
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: [TASK_RECV],
          compatibleTaskOptions: [
            { task: TASK_RECV, osEvents: ['/Configuration/Os/Ev_Data'], timingSources: [] },
          ],
          canCreateCompatibleTask: true,
          canConfigureInOs: true,
          compatibilityReason: null,
        },
        {
          instance: INST_PROC,
          event: EV_TIMING,
          kind: 'TIMING-EVENT',
          runnable: '/Application/Process/Behavior/PrepareValue',
          periodSeconds: '0.01',
          sourcePort: null,
          member: null,
          owner: '/Configuration/Rte/Process',
          mapping: null,
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: [TASK_RECV],
          compatibleTaskOptions: [
            {
              task: TASK_RECV,
              osEvents: ['/Configuration/Os/Ev_Pulse'],
              timingSources: [
                { source: '/Configuration/Os/Alarm_Pulse', osEvent: '/Configuration/Os/Ev_Pulse' },
              ],
            },
          ],
          canCreateCompatibleTask: false,
          canConfigureInOs: true,
          compatibilityReason: null,
        },
      ],
      timingSources: ['/Configuration/Os/Alarm_Pulse', '/Configuration/Os/Alarm_App'],
      generationDiagnostics: [],
    };

    const viewFilter = render(
      React.createElement(SchedulingView, {
        controller: mockController({
          workspace: mockWorkspace({ integrationCandidate: true }),
          capabilities: mockCapabilities({ hasWorkspace: true }),
          projection: mockProjection(),
          assemblyProjection: filterProj,
          schedFocus: { tab: 'tasks' },
        }),
      }),
    );
    fireEvent.click(viewFilter.getByTestId('task-rail-unbound'));
    fireEvent.click(viewFilter.getByTestId('event-bind-Process-Consume'));
    // Ev_Data is auto-selected; Ev_Pulse (occupied by PulseEvent) is excluded from OS Event dropdown.
    expect(document.getElementById('sched-bind-os-event')?.textContent).toContain('Ev_Data');
    expect(document.getElementById('sched-bind-os-event')?.textContent).not.toContain('Ev_Pulse');
    fireEvent.click(within(document.body).getByRole('button', { name: '取消' }));

    // Timing event PulseEvent excludes Spare (no matching alarm) and filters timing source to Alarm_Pulse only.
    fireEvent.click(viewFilter.getByTestId('sched-seq-row-Process-PulseEvent'));
    fireEvent.click(viewFilter.getByTestId('event-bind-Process-PulseEvent'));
    expect(document.getElementById('sched-bind-task')?.textContent).toContain('Receiver');
    expect(document.getElementById('sched-bind-task')?.textContent).not.toContain('Spare');
    expect(document.getElementById('sched-bind-timing-source')?.textContent).toContain(
      'Alarm_Pulse',
    );
    expect(document.getElementById('sched-bind-timing-source')?.textContent).not.toContain(
      'Alarm_App',
    );
    cleanup();

    // --- 2. Preserve selected event B & created task across assemblyProjection = null refresh (Finding 3) ---
    // ---    + strict full-string priority / 128-byte short-name / preview busy reset (Finding 7) ---
    const baseProj = {
      revision: 'rev-r1-2',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: INST_PROC, file: 'c.arxml', typePath: '/Application/Process' },
        { composition: COMP, path: INST_CALIB, file: 'c.arxml', typePath: '/Application/Calib' },
      ],
      types: [
        {
          path: '/Application/Process',
          file: 'a.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_PROC],
        },
        {
          path: '/Application/Calib',
          file: 'a.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_CALIB],
        },
        {
          path: COMP,
          file: 'c.arxml',
          kind: 'COMPOSITION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: null,
          instances: [],
        },
      ],
      interfaces: [],
      ports: [],
      connectors: [],
      tasks: [
        {
          path: TASK_ECU,
          extended: true,
          osEvents: ['/Configuration/Os/Ev_App'],
          reservedPositions: [0, 1],
          priority: 30,
          isOwner: true,
        },
      ],
      events: [
        {
          instance: INST_PROC,
          event: EV_TIMING,
          kind: 'TIMING-EVENT',
          runnable: '/Application/Process/Behavior/StepA',
          periodSeconds: '0.01',
          sourcePort: null,
          member: null,
          owner: '/Configuration/Rte/Process',
          mapping: null,
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: [TASK_ECU],
          compatibleTaskOptions: [
            {
              task: TASK_ECU,
              osEvents: ['/Configuration/Os/Ev_App'],
              timingSources: [
                { source: '/Configuration/Os/Alarm_App', osEvent: '/Configuration/Os/Ev_App' },
              ],
            },
          ],
          canCreateCompatibleTask: false,
          canConfigureInOs: true,
          compatibilityReason: null,
        },
        {
          instance: INST_CALIB,
          event: EV_SERVER,
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Application/Calib/Behavior/Calibrate',
          periodSeconds: null,
          sourcePort: '/Application/Calib/CalibService',
          member: '/Types/CalibServiceIf/Calibrate',
          owner: '/Configuration/Rte/CalibServer',
          mapping: null,
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: [],
          compatibleTaskOptions: [],
          canCreateCompatibleTask: true,
          canConfigureInOs: true,
          compatibilityReason: {
            key: 'backend.assembly.event.server_task_required',
            params: { ownerTask: 'Task_Ecu', ownerPriority: '30' },
          },
        },
      ],
      timingSources: ['/Configuration/Os/Alarm_App'],
      generationDiagnostics: [],
    };

    let resolvePendingPreview;
    let rejectPendingPreview;
    const previewAssemblyChange = vi.fn().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          resolvePendingPreview = resolve;
          rejectPendingPreview = reject;
        }),
    );
    const applyCalls = [];
    const applyAssemblyChange = vi.fn().mockImplementation(async (req) => {
      applyCalls.push(req);
      if (req.addTask) {
        return { result: { path: `/Configuration/Os/${req.addTask.name}` } };
      }
      return { result: { path: '/Configuration/Rte/CalibServer/InvokeCalibrate' } };
    });

    const makeDelayedCtrl = (asmProj) =>
      mockController({
        workspace: mockWorkspace({ integrationCandidate: true }),
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection: mockProjection(),
        assemblyProjection: asmProj,
        schedFocus: { tab: 'tasks' },
        previewAssemblyChange,
        applyAssemblyChange,
      });

    // Open generic Bind (no initialEvent -> starts on Event A StepA)
    const viewDelay = render(
      React.createElement(SchedulingView, { controller: makeDelayedCtrl(baseProj) }),
    );
    fireEvent.click(viewDelay.getByTestId('sched-bind-event-btn'));
    expect(viewDelay.getByTestId('event-bind-source-summary').textContent).toContain(
      'Process.StepA',
    );

    // Switch event selector to zero-candidate Server Event B (CalibServer.Calibrate)
    chooseSelectOption(document.getElementById('sched-bind-event'), `${INST_CALIB}::${EV_SERVER}`);
    expect(viewDelay.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-toggle'));

    // Priority 30 -> 31 is pre-filled and allowed (Finding 5)!
    const prioInput = viewDelay.getByTestId('event-bind-new-task-priority');
    const nameInput = viewDelay.getByTestId('event-bind-new-task-name');
    expect(prioInput.value).toBe('31');
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);

    // Strict decimal validation rejects valid-prefix malformed inputs ("31.9", "31x", "31e1")
    // as well as out-of-range values with zero preview/apply IPC calls (Finding 7)
    for (const badPrio of ['31.9', '31x', '31e1', '5.9', '5x', '5xyz', '3e1', '4294967296', '30']) {
      fireEvent.change(prioInput, { target: { value: badPrio } });
      const prevBtn = viewDelay.getByTestId('event-bind-create-task-preview');
      const confBtn = viewDelay.getByTestId('event-bind-create-task-confirm');
      expect(prevBtn.disabled).toBe(true);
      expect(confBtn.disabled).toBe(true);
      fireEvent.click(prevBtn);
      fireEvent.click(confBtn);
    }
    expect(previewAssemblyChange).toHaveBeenCalledTimes(0);
    expect(applyCalls).toHaveLength(0);
    fireEvent.change(prioInput, { target: { value: '31' } });
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);

    // 129-byte short name rejected inline; 128-byte accepted (Finding 7)
    fireEvent.change(nameInput, { target: { value: 'A'.repeat(129) } });
    expect(viewDelay.getByTestId('event-bind-create-task-preview').disabled).toBe(true);
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(true);
    fireEvent.change(nameInput, { target: { value: 'A'.repeat(128) } });
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);
    fireEvent.change(nameInput, { target: { value: 'Task_Calib31' } });

    // 7a. Cancel while async preview is in flight + late resolve -> controls immediately re-enable
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-preview'));
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(true);
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-cancel'));
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-toggle'));
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);
    await act(async () => {
      resolvePendingPreview?.({
        revision: 'stale',
        path: '/Configuration/Os/Task_Calib31',
        affected: [],
        removed: [],
        blockers: [],
        before: [],
        after: [],
        files: [],
        generationDiagnostics: [],
      });
    });

    // 7b. Cancel while async preview is in flight + late REJECTION -> controls stay enabled, no stale error
    fireEvent.change(viewDelay.getByTestId('event-bind-new-task-name'), {
      target: { value: 'Task_Calib31' },
    });
    fireEvent.change(viewDelay.getByTestId('event-bind-new-task-priority'), {
      target: { value: '31' },
    });
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-preview'));
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(true);
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-cancel'));
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-toggle'));
    expect(viewDelay.getByTestId('event-bind-create-task-preview').disabled).toBe(false);
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);
    await act(async () => {
      rejectPendingPreview?.(new Error('stale preview failure'));
    });
    expect(viewDelay.getByTestId('event-bind-create-task-preview').disabled).toBe(false);
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);
    expect(document.body.textContent).not.toContain('stale preview failure');

    // 7c. Editing priority while preview is in flight clears previewing immediately & ignores stale resolve
    fireEvent.change(viewDelay.getByTestId('event-bind-new-task-name'), {
      target: { value: 'Task_Calib31' },
    });
    fireEvent.change(viewDelay.getByTestId('event-bind-new-task-priority'), {
      target: { value: '31' },
    });
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-preview'));
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(true);
    fireEvent.change(viewDelay.getByTestId('event-bind-new-task-priority'), {
      target: { value: '32' },
    });
    expect(viewDelay.getByTestId('event-bind-create-task-preview').disabled).toBe(false);
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(false);
    await act(async () => {
      resolvePendingPreview?.({
        revision: 'stale-prio',
        path: '/Configuration/Os/Task_Calib31',
        affected: [],
        removed: [],
        blockers: [],
        before: [],
        after: [],
        files: [{ path: 'ecuc.arxml', before: 'a', after: 'b' }],
        generationDiagnostics: [],
      });
    });
    expect(document.querySelector('.diag-create-dialog.is-diff-open')).toBeNull();

    // 7d. Switching events while preview is in flight clears previewing immediately & ignores stale resolve
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-preview'));
    expect(viewDelay.getByTestId('event-bind-create-task-confirm').disabled).toBe(true);
    chooseSelectOption(document.getElementById('sched-bind-event'), `${INST_PROC}::${EV_TIMING}`);
    expect(viewDelay.getByTestId('event-bind-preview-diff-btn').disabled).toBe(false);
    expect(viewDelay.getByTestId('event-bind-apply-btn').disabled).toBe(false);
    await act(async () => {
      resolvePendingPreview?.({
        revision: 'stale-switch',
        path: '/Configuration/Os/Task_Calib31',
        affected: [],
        removed: [],
        blockers: [],
        before: [],
        after: [],
        files: [{ path: 'ecuc.arxml', before: 'a', after: 'b' }],
        generationDiagnostics: [],
      });
    });
    expect(document.querySelector('.diag-create-dialog.is-diff-open')).toBeNull();

    // Switch back to Server Event B for AddTask + null-projection check
    chooseSelectOption(document.getElementById('sched-bind-event'), `${INST_CALIB}::${EV_SERVER}`);
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-toggle'));

    // Submit AddTask, then simulate assemblyProjection = null intermediate refresh render!
    fireEvent.change(viewDelay.getByTestId('event-bind-new-task-name'), {
      target: { value: 'Task_Calib31' },
    });
    fireEvent.change(viewDelay.getByTestId('event-bind-new-task-priority'), {
      target: { value: '31' },
    });
    fireEvent.click(viewDelay.getByTestId('event-bind-create-task-confirm'));
    await waitFor(() => expect(applyCalls).toHaveLength(1));
    expect(applyCalls[0]).toEqual({ addTask: { name: 'Task_Calib31', priority: 31 } });

    // Intermediate assemblyProjection = null render must keep dialog mounted on Event B and disable Bind!
    viewDelay.rerender(React.createElement(SchedulingView, { controller: makeDelayedCtrl(null) }));
    expect(viewDelay.getByTestId('event-bind-dialog-body')).toBeTruthy();
    expect(viewDelay.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );
    expect(viewDelay.getByTestId('event-bind-refreshing')).toBeTruthy();
    expect(viewDelay.getByTestId('event-bind-apply-btn').disabled).toBe(true);

    // Refreshed projection arrives with Task_Calib31 -> still targets Event B, auto-selects Task_Calib31!
    const refreshedProj = {
      ...baseProj,
      revision: 'rev-r1-3',
      tasks: [
        ...baseProj.tasks,
        {
          path: '/Configuration/Os/Task_Calib31',
          extended: false,
          osEvents: [],
          reservedPositions: [],
          priority: 31,
          isOwner: false,
        },
      ],
      events: baseProj.events.map((ev) =>
        ev.event === EV_SERVER
          ? {
              ...ev,
              compatibleTasks: ['/Configuration/Os/Task_Calib31'],
              compatibleTaskOptions: [
                { task: '/Configuration/Os/Task_Calib31', osEvents: [], timingSources: [] },
              ],
              compatibilityReason: null,
            }
          : ev,
      ),
    };
    viewDelay.rerender(
      React.createElement(SchedulingView, { controller: makeDelayedCtrl(refreshedProj) }),
    );
    expect(viewDelay.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );
    expect(document.getElementById('sched-bind-task')?.textContent).toContain('Task_Calib31');
    expect(viewDelay.getByTestId('event-bind-apply-btn').disabled).toBe(false);

    fireEvent.click(viewDelay.getByTestId('event-bind-apply-btn'));
    await waitFor(() => expect(applyCalls).toHaveLength(2));
    expect(applyCalls[1]).toEqual({
      bind: expect.objectContaining({
        instance: INST_CALIB,
        event: EV_SERVER,
        task: '/Configuration/Os/Task_Calib31',
        osEvent: null,
        position: 0,
        timingSource: null,
      }),
    });
    cleanup();

    // --- 3. True priority & 16-task ceilings preserve "Open Os module tree" link (Finding 5) ---
    // ---    + Non-contradictory copy on directly-invoked optional app C/S event (Finding 6) ---
    const openDocument = vi.fn();
    const ceilingAndDirectProj = {
      ...baseProj,
      events: [
        {
          ...baseProj.events[1],
          bindingMode: 'mustBind',
          canCreateCompatibleTask: false,
          canConfigureInOs: true,
          compatibilityReason: {
            key: 'backend.assembly.event.server_priority_ceiling',
            params: { ownerTask: 'Task_Ecu', ownerPriority: '4294967295' },
          },
        },
        {
          instance: INST_PROC,
          event: '/Application/Process/Behavior/InvokeOptionalDirect',
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Application/Process/Behavior/OptionalDirectSrv',
          periodSeconds: null,
          sourcePort: '/Application/Process/OptPort',
          member: '/Types/OptIf/Run',
          owner: '/Configuration/Rte/Process',
          mapping: '/Configuration/Rte/Process/InvokeOptionalDirect',
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'directlyInvoked',
          compatibleTasks: [],
          compatibleTaskOptions: [],
          canCreateCompatibleTask: true,
          canConfigureInOs: true,
          compatibilityReason: {
            key: 'backend.assembly.event.server_task_required',
            params: { ownerTask: 'Task_Ecu', ownerPriority: '30' },
          },
        },
      ],
    };

    const viewCeil = render(
      React.createElement(SchedulingView, {
        controller: mockController({
          workspace: mockWorkspace({ integrationCandidate: true }),
          capabilities: mockCapabilities({ hasWorkspace: true }),
          projection: mockProjection(),
          assemblyProjection: ceilingAndDirectProj,
          schedFocus: { tab: 'tasks' },
          openDocument,
        }),
      }),
    );

    // Finding 6: Directly-invoked optional app C/S event shows non-contradictory copy, pending count excludes it
    fireEvent.click(viewCeil.getByTestId('task-rail-directly-invoked'));
    const directNote = viewCeil.getByTestId('sched-directly-invoked-note').textContent;
    expect(directNote).toContain('无需绑定任务');
    expect(directNote).not.toContain('需分配给');

    // Finding 5: Priority ceiling keeps Open Os module tree link visible while hiding inline Create & disabling Bind
    fireEvent.click(viewCeil.getByTestId('task-rail-unbound'));
    fireEvent.click(viewCeil.getByTestId('event-bind-CalibServer-InvokeCalibrate'));
    expect(viewCeil.getByTestId('event-bind-no-compatible-task').textContent).toContain(
      '4294967295',
    );
    expect(viewCeil.queryByTestId('event-bind-create-task-toggle')).toBeNull();
    expect(viewCeil.getByTestId('event-bind-apply-btn').disabled).toBe(true);
    const openOsBtn = viewCeil.getByTestId('event-bind-open-os-tree');
    expect(openOsBtn).toBeTruthy();
    fireEvent.click(openOsBtn);
    expect(openDocument).toHaveBeenCalledWith({ kind: 'configuration' });
    cleanup();

    // Finding 5 (continued): 16-task capacity ceiling displays capacity message & preserves Os link
    const openDocumentCap = vi.fn();
    const capacityProj = {
      ...baseProj,
      events: [
        {
          ...baseProj.events[1],
          bindingMode: 'mustBind',
          canCreateCompatibleTask: false,
          canConfigureInOs: true,
          compatibilityReason: {
            key: 'backend.assembly.event.task_capacity_ceiling',
            params: { limit: '16' },
          },
        },
      ],
    };
    const viewCap = render(
      React.createElement(SchedulingView, {
        controller: mockController({
          workspace: mockWorkspace({ integrationCandidate: true }),
          capabilities: mockCapabilities({ hasWorkspace: true }),
          projection: mockProjection(),
          assemblyProjection: capacityProj,
          schedFocus: { tab: 'tasks' },
          openDocument: openDocumentCap,
        }),
      }),
    );
    fireEvent.click(viewCap.getByTestId('task-rail-unbound'));
    fireEvent.click(viewCap.getByTestId('event-bind-CalibServer-InvokeCalibrate'));
    expect(viewCap.getByTestId('event-bind-no-compatible-task').textContent).toContain('16');
    expect(viewCap.queryByTestId('event-bind-create-task-toggle')).toBeNull();
    expect(viewCap.getByTestId('event-bind-apply-btn').disabled).toBe(true);
    fireEvent.click(viewCap.getByTestId('event-bind-open-os-tree'));
    expect(openDocumentCap).toHaveBeenCalledWith({ kind: 'configuration' });
    cleanup();

    // --- 4. Explicit directlyInvoked C/S event at BOTH ceilings (u32::MAX priority & 16-task capacity) ---
    // Must keep passive copy non-contradictory, keep pending count at 0, open guidance dialog with
    // creation & bind disabled, and select the Os module tree object when clicking the Os link.
    const osModuleObj = {
      objectId: 'obj-os-module',
      parentId: null,
      sourceId: 'src-ecuc',
      path: '/Configuration/Os',
      shortName: 'Os',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Os',
      writable: true,
      reason: null,
    };
    for (const ceilingCase of [
      {
        reason: {
          key: 'backend.assembly.event.server_priority_ceiling',
          params: { ownerTask: 'Task_Ecu', ownerPriority: '4294967295' },
        },
        expectedText: '4294967295',
      },
      {
        reason: {
          key: 'backend.assembly.event.task_capacity_ceiling',
          params: { limit: '16' },
        },
        expectedText: '16',
      },
    ]) {
      const selectObject = vi.fn();
      const focusScheduling = vi.fn();
      const directCeilingProj = {
        ...baseProj,
        events: [
          {
            instance: INST_PROC,
            event: '/Application/Process/Behavior/InvokeOptionalDirect',
            kind: 'OPERATION-INVOKED-EVENT',
            runnable: '/Application/Process/Behavior/OptionalDirectSrv',
            periodSeconds: null,
            sourcePort: '/Application/Process/OptPort',
            member: '/Types/OptIf/Run',
            owner: '/Configuration/Rte/Process',
            mapping: '/Configuration/Rte/Process/InvokeOptionalDirect',
            state: 'unbound',
            task: null,
            osEvent: null,
            position: null,
            timingSource: null,
            bindingMode: 'directlyInvoked',
            compatibleTasks: [],
            compatibleTaskOptions: [],
            canCreateCompatibleTask: false,
            canConfigureInOs: true,
            compatibilityReason: ceilingCase.reason,
          },
        ],
      };
      const viewDirectCeil = render(
        React.createElement(SchedulingView, {
          controller: mockController({
            workspace: mockWorkspace({ integrationCandidate: true }),
            capabilities: mockCapabilities({ hasWorkspace: true }),
            projection: mockProjection({ objects: [osModuleObj] }),
            assemblyProjection: directCeilingProj,
            schedFocus: { tab: 'tasks' },
            selectObject,
            focusScheduling,
          }),
        }),
      );

      // Pending must-bind count stays 0; directly-invoked note remains non-contradictory
      expect(
        viewDirectCeil.getByTestId('task-rail-unbound').querySelector('.sched-rail-badge')
          ?.textContent,
      ).toBe('0');
      fireEvent.click(viewDirectCeil.getByTestId('task-rail-directly-invoked'));
      const noteText = viewDirectCeil.getByTestId('sched-directly-invoked-note').textContent;
      expect(noteText).toContain('无需绑定任务');
      expect(noteText).not.toContain('需分配给');

      // Row action opens guidance dialog showing exact ceiling reason & Os link; create & bind stay disabled
      fireEvent.click(viewDirectCeil.getByTestId('event-bind-Process-InvokeOptionalDirect'));
      expect(viewDirectCeil.getByTestId('event-bind-no-compatible-task').textContent).toContain(
        ceilingCase.expectedText,
      );
      expect(viewDirectCeil.queryByTestId('event-bind-create-task-toggle')).toBeNull();
      expect(viewDirectCeil.getByTestId('event-bind-preview-diff-btn').disabled).toBe(true);
      expect(viewDirectCeil.getByTestId('event-bind-apply-btn').disabled).toBe(true);

      const osTreeLink = viewDirectCeil.getByTestId('event-bind-open-os-tree');
      expect(osTreeLink).toBeTruthy();
      fireEvent.click(osTreeLink);
      expect(focusScheduling).toHaveBeenCalledWith(
        expect.objectContaining({
          tab: 'tasks',
          instancePath: INST_PROC,
          eventPath: '/Application/Process/Behavior/InvokeOptionalDirect',
        }),
      );
      expect(selectObject).toHaveBeenCalledWith('obj-os-module');
      cleanup();
    }
  });

  test('Real createAssemblyActions delayed IPC ordering preserves Event B across null-projection refresh for Bind, Move, and Undo/Redo', async () => {
    const INST_PROC = `${COMP}/Process`;
    const INST_CALIB = `${COMP}/CalibServer`;
    const TASK_ECU = '/Configuration/Os/Task_Ecu';
    const TASK_31 = '/Configuration/Os/Task_Calib31';
    const TASK_32 = '/Configuration/Os/Task_Calib32';
    const EV_A = '/Application/Process/Behavior/StepAEvent';
    const EV_B = '/Application/Calib/Behavior/InvokeCalibrate';

    const makeProjSnapshot = ({ tasks, serverTask, serverPos }) => ({
      revision: `rev-${tasks.length}-${serverTask ?? 'none'}-${serverPos ?? 'x'}`,
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: INST_PROC, file: 'c.arxml', typePath: '/Application/Process' },
        { composition: COMP, path: INST_CALIB, file: 'c.arxml', typePath: '/Application/Calib' },
      ],
      types: [
        {
          path: '/Application/Process',
          file: 'a.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_PROC],
        },
        {
          path: '/Application/Calib',
          file: 'a.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [INST_CALIB],
        },
        {
          path: COMP,
          file: 'c.arxml',
          kind: 'COMPOSITION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: null,
          instances: [],
        },
      ],
      interfaces: [],
      ports: [],
      connectors: [],
      tasks: tasks.map((t) => ({ ...t })),
      events: [
        {
          instance: INST_PROC,
          event: EV_A,
          kind: 'TIMING-EVENT',
          runnable: '/Application/Process/Behavior/StepA',
          periodSeconds: '0.01',
          sourcePort: null,
          member: null,
          owner: '/Configuration/Rte/Process',
          mapping: null,
          state: 'unbound',
          task: null,
          osEvent: null,
          position: null,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: [TASK_ECU],
          compatibleTaskOptions: [
            {
              task: TASK_ECU,
              osEvents: ['/Configuration/Os/Ev_App'],
              timingSources: [
                { source: '/Configuration/Os/Alarm_App', osEvent: '/Configuration/Os/Ev_App' },
              ],
            },
          ],
          canCreateCompatibleTask: false,
          canConfigureInOs: true,
          compatibilityReason: null,
        },
        {
          instance: INST_CALIB,
          event: EV_B,
          kind: 'OPERATION-INVOKED-EVENT',
          runnable: '/Application/Calib/Behavior/Calibrate',
          periodSeconds: null,
          sourcePort: '/Application/Calib/CalibService',
          member: '/Types/CalibServiceIf/Calibrate',
          owner: '/Configuration/Rte/CalibServer',
          mapping: serverTask ? '/Configuration/Rte/CalibServer/InvokeCalibrate' : null,
          state: serverTask ? 'bound' : 'unbound',
          task: serverTask,
          osEvent: null,
          position: serverPos,
          timingSource: null,
          bindingMode: 'mustBind',
          compatibleTasks: tasks.filter((t) => !t.isOwner).map((t) => t.path),
          compatibleTaskOptions: tasks
            .filter((t) => !t.isOwner)
            .map((t) => ({ task: t.path, osEvents: [], timingSources: [] })),
          canCreateCompatibleTask: true,
          canConfigureInOs: true,
          compatibilityReason: tasks.some((t) => !t.isOwner)
            ? null
            : {
                key: 'backend.assembly.event.server_task_required',
                params: { ownerTask: 'Task_Ecu', ownerPriority: '30' },
              },
        },
      ],
      timingSources: ['/Configuration/Os/Alarm_App'],
      generationDiagnostics: [],
    });

    // Live simulated workspace state with real Undo/Redo stack and controllable deferred IPC promises
    let current = {
      tasks: [
        {
          path: TASK_ECU,
          extended: true,
          osEvents: ['/Configuration/Os/Ev_App'],
          reservedPositions: [0, 1],
          priority: 30,
          isOwner: true,
        },
      ],
      serverTask: null,
      serverPos: null,
      rev: 0,
    };
    const undoStack = [];
    const redoStack = [];
    const recordedApplyRequests = [];
    let deferNextRefresh = false;
    let resolveProjectRefresh = null;
    let resolveAssemblyRefresh = null;

    const cloneModel = (m) => ({
      tasks: m.tasks.map((t) => ({ ...t })),
      serverTask: m.serverTask,
      serverPos: m.serverPos,
      rev: m.rev,
    });

    const currentCaps = () =>
      mockCapabilities({
        fingerprint: `1:${current.rev}`,
        hasWorkspace: true,
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0,
      });

    const currentProjectProj = () =>
      mockProjection({
        inputFingerprint: `1:${current.rev}`,
        dirty: undoStack.length > 0,
      });

    let harnessApi = null;

    function RealActionsHarness() {
      const baseCtrl = React.useMemo(
        () =>
          mockController({
            workspace: mockWorkspace({ integrationCandidate: true }),
            capabilities: currentCaps(),
            projection: currentProjectProj(),
            assemblyProjection: makeProjSnapshot(current),
            schedFocus: { tab: 'tasks' },
          }),
        [],
      );
      const [state, setState] = React.useState(baseCtrl);
      const stateRef = React.useRef(state);
      const capabilitiesRef = React.useRef(state.capabilities);
      const epochRef = React.useRef(1);
      const runningRef = React.useRef(false);
      const pendingGuardRef = React.useRef(null);
      const pendingReplacementRef = React.useRef(null);
      const changeConfirmationRef = React.useRef(null);
      const catalogDecisionRef = React.useRef(null);

      const patchState = React.useCallback((patch) => {
        const next = { ...stateRef.current, ...patch };
        stateRef.current = next;
        if ('capabilities' in patch) {
          capabilitiesRef.current = patch.capabilities ?? null;
        }
        setState(next);
      }, []);

      const field = React.useCallback(
        (key) => (value) => {
          const resolved = typeof value === 'function' ? value(stateRef.current[key]) : value;
          patchState({ [key]: resolved });
        },
        [patchState],
      );

      const call = React.useCallback(async (cmd, args) => {
        if (cmd === 'apply_assembly_change') {
          const req = args.request;
          recordedApplyRequests.push(req);
          undoStack.push(cloneModel(current));
          redoStack.length = 0;
          current = cloneModel(current);
          current.rev += 1;
          let path = '';
          if ('addTask' in req) {
            path = `/Configuration/Os/${req.addTask.name}`;
            current.tasks.push({
              path,
              extended: false,
              osEvents: [],
              reservedPositions: [],
              priority: req.addTask.priority,
              isOwner: false,
            });
          } else if ('bind' in req) {
            path = '/Configuration/Rte/CalibServer/InvokeCalibrate';
            current.serverTask = req.bind.task;
            current.serverPos = req.bind.position;
          }
          capabilitiesRef.current = currentCaps();
          return {
            path,
            workspace: mockWorkspace({ integrationCandidate: true, dirty: true }),
          };
        }
        if (cmd === 'project_projection') {
          if (deferNextRefresh) {
            return new Promise((resolve) => {
              resolveProjectRefresh = () => resolve(currentProjectProj());
            });
          }
          return currentProjectProj();
        }
        if (cmd === 'assembly_projection') {
          if (deferNextRefresh) {
            return new Promise((resolve) => {
              resolveAssemblyRefresh = () => resolve(makeProjSnapshot(current));
            });
          }
          return makeProjSnapshot(current);
        }
        if (cmd === 'inspect_integration') {
          return { issues: [], description: null };
        }
        if (cmd === 'undo_workspace') {
          redoStack.push(cloneModel(current));
          current = undoStack.pop();
          const caps = currentCaps();
          capabilitiesRef.current = caps;
          return {
            label: { key: 'backend.operation.apply_configuration_change', params: {} },
            workspace: mockWorkspace({
              integrationCandidate: true,
              dirty: undoStack.length > 0,
            }),
            projection: currentProjectProj(),
            capabilities: caps,
          };
        }
        if (cmd === 'redo_workspace') {
          undoStack.push(cloneModel(current));
          current = redoStack.pop();
          const caps = currentCaps();
          capabilitiesRef.current = caps;
          return {
            label: { key: 'backend.operation.apply_configuration_change', params: {} },
            workspace: mockWorkspace({
              integrationCandidate: true,
              dirty: undoStack.length > 0,
            }),
            projection: currentProjectProj(),
            capabilities: caps,
          };
        }
        if (cmd === 'workbench_capabilities') {
          return currentCaps();
        }
        throw new Error(`Unexpected IPC command: ${cmd}`);
      }, []);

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

      harnessApi = {
        getState: () => stateRef.current,
        patchState,
        loadAssemblyProjection: assemblyActions.loadAssemblyProjection,
        undo: async () => {
          const ok = await batchActions.undoWorkspace();
          await assemblyActions.loadAssemblyProjection();
          return ok;
        },
        redo: async () => {
          const ok = await batchActions.redoWorkspace();
          await assemblyActions.loadAssemblyProjection();
          return ok;
        },
      };

      const controller = React.useMemo(
        () => ({
          ...state,
          applyAssemblyChange: assemblyActions.applyAssemblyChange,
          previewAssemblyChange: assemblyActions.previewAssemblyChange,
          loadAssemblyProjection: assemblyActions.loadAssemblyProjection,
          undoWorkspace: batchActions.undoWorkspace,
          redoWorkspace: batchActions.redoWorkspace,
        }),
        [state, assemblyActions, batchActions],
      );

      return React.createElement(SchedulingView, { controller });
    }

    const view = render(React.createElement(RealActionsHarness));

    // 1. Open generic Bind (starts on Event A), switch to Event B, create Task_Calib31 with REAL deferred IPC!
    fireEvent.click(view.getByTestId('sched-bind-event-btn'));
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain('Process.StepA');
    chooseSelectOption(document.getElementById('sched-bind-event'), `${INST_CALIB}::${EV_B}`);
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );
    fireEvent.click(view.getByTestId('event-bind-create-task-toggle'));
    fireEvent.change(view.getByTestId('event-bind-new-task-name'), {
      target: { value: 'Task_Calib31' },
    });
    fireEvent.change(view.getByTestId('event-bind-new-task-priority'), {
      target: { value: '31' },
    });

    deferNextRefresh = true;
    fireEvent.click(view.getByTestId('event-bind-create-task-confirm'));

    // Real assemblyActions.applyAssemblyChange clears assemblyProjection to null BEFORE project_projection resolves!
    await waitFor(() => expect(resolveProjectRefresh).toBeTypeOf('function'));
    expect(harnessApi.getState().assemblyProjection).toBeNull();
    expect(view.getByTestId('event-bind-dialog-body')).toBeTruthy();
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );
    expect(view.getByTestId('event-bind-refreshing')).toBeTruthy();
    expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(true);

    // Resolve project_projection -> assemblyProjection is STILL null until assembly_projection resolves!
    await act(async () => {
      const fn = resolveProjectRefresh;
      resolveProjectRefresh = null;
      fn();
    });
    await waitFor(() => expect(resolveAssemblyRefresh).toBeTypeOf('function'));
    expect(harnessApi.getState().assemblyProjection).toBeNull();
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );
    expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(true);

    // Resolve assembly_projection -> dialog stays on Event B, selects Task_Calib31, enables Bind!
    await act(async () => {
      const fn = resolveAssemblyRefresh;
      resolveAssemblyRefresh = null;
      fn();
    });
    await waitFor(() => expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(false));
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );
    expect(document.getElementById('sched-bind-task')?.textContent).toContain('Task_Calib31');

    // Submit Bind via real applyAssemblyChange -> must target Event B on Task_Calib31!
    deferNextRefresh = false;
    fireEvent.click(view.getByTestId('event-bind-apply-btn'));
    await waitFor(() => expect(recordedApplyRequests).toHaveLength(2));
    expect(recordedApplyRequests[0]).toEqual({ addTask: { name: 'Task_Calib31', priority: 31 } });
    expect(recordedApplyRequests[1]).toEqual({
      bind: expect.objectContaining({
        instance: INST_CALIB,
        event: EV_B,
        task: TASK_31,
        osEvent: null,
        position: 0,
        timingSource: null,
      }),
    });
    await waitFor(() =>
      expect(
        harnessApi.getState().assemblyProjection?.events.find((e) => e.event === EV_B)?.task,
      ).toBe(TASK_31),
    );

    // 2. Repeat for Move mode across null-projection refresh -> re-resolves Event B with updated task options!
    fireEvent.click(view.getByTestId('event-move-to-CalibServer-InvokeCalibrate'));
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain(
      'CalibServer.Calibrate',
    );

    // Simulate null-projection refresh while Move dialog is open, then refreshed projection adds Task_Calib32!
    await act(async () => {
      harnessApi.patchState({ assemblyProjection: null });
    });
    expect(view.getByTestId('event-bind-dialog-body')).toBeTruthy();
    expect(view.getByTestId('event-bind-refreshing')).toBeTruthy();
    expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(true);

    current.tasks.push({
      path: TASK_32,
      extended: false,
      osEvents: [],
      reservedPositions: [],
      priority: 32,
      isOwner: false,
    });
    await act(async () => {
      await harnessApi.loadAssemblyProjection();
    });
    await waitFor(() => expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(false));
    chooseSelectOption(document.getElementById('sched-bind-task'), TASK_32);

    deferNextRefresh = true;
    fireEvent.click(view.getByTestId('event-bind-apply-btn'));
    await waitFor(() => expect(resolveProjectRefresh).toBeTypeOf('function'));
    expect(harnessApi.getState().assemblyProjection).toBeNull();
    await act(async () => {
      const fn = resolveProjectRefresh;
      resolveProjectRefresh = null;
      fn();
    });
    await waitFor(() => expect(resolveAssemblyRefresh).toBeTypeOf('function'));
    await act(async () => {
      const fn = resolveAssemblyRefresh;
      resolveAssemblyRefresh = null;
      fn();
    });
    await waitFor(() => expect(recordedApplyRequests).toHaveLength(3));
    expect(recordedApplyRequests[2]).toEqual({
      bind: expect.objectContaining({
        instance: INST_CALIB,
        event: EV_B,
        task: TASK_32,
        osEvent: null,
        position: 0,
        timingSource: null,
      }),
    });
    await waitFor(() =>
      expect(
        harnessApi.getState().assemblyProjection?.events.find((e) => e.event === EV_B)?.task,
      ).toBe(TASK_32),
    );

    // 3. Undo & Redo across Move, Bind, and AddTask!
    deferNextRefresh = false;
    await act(async () => {
      expect(await harnessApi.undo()).toBe(true);
    });
    expect(
      harnessApi.getState().assemblyProjection?.events.find((e) => e.event === EV_B)?.task,
    ).toBe(TASK_31);

    await act(async () => {
      expect(await harnessApi.undo()).toBe(true);
    });
    expect(
      harnessApi.getState().assemblyProjection?.events.find((e) => e.event === EV_B)?.state,
    ).toBe('unbound');

    await act(async () => {
      expect(await harnessApi.undo()).toBe(true);
    });
    expect(harnessApi.getState().assemblyProjection?.tasks.some((t) => t.path === TASK_31)).toBe(
      false,
    );

    await act(async () => {
      expect(await harnessApi.redo()).toBe(true);
    });
    expect(harnessApi.getState().assemblyProjection?.tasks.some((t) => t.path === TASK_31)).toBe(
      true,
    );

    await act(async () => {
      expect(await harnessApi.redo()).toBe(true);
    });
    expect(
      harnessApi.getState().assemblyProjection?.events.find((e) => e.event === EV_B)?.task,
    ).toBe(TASK_31);

    await act(async () => {
      expect(await harnessApi.redo()).toBe(true);
    });
    expect(
      harnessApi.getState().assemblyProjection?.events.find((e) => e.event === EV_B)?.task,
    ).toBe(TASK_32);
  });
});
describe('#1306 assembly and architecture', () => {
  test.each([
    [0, 0, 12],
    [0, 0, 11],
    [0, 1, 12],
    [2, 1, 12],
  ])('pending badge for %i required, %i unknown, %i direct', (required, unknown, direct) => {
    const model = buildMultiInstanceAssemblyProjection();
    const [periodic, , server, missing, uncertain] = model.events;
    const copies = (event, count) =>
      Array.from({ length: count }, (_, i) => ({ ...event, event: event.event + i }));
    model.events = [
      ...copies(periodic, 17 - direct),
      ...copies(
        { ...server, state: 'unbound', task: null, bindingMode: 'directlyInvoked' },
        direct,
      ),
      ...copies(missing, required),
      ...copies(uncertain, unknown),
    ];
    model.generationDiagnostics = [{ code: 'INSTANCE_MAPPING', object: missing.instance }];
    const view = render(
      React.createElement(SchedulingView, {
        controller: makeController({ assemblyProjection: model, schedFocus: { tab: 'assembly' } }),
      }),
    );
    const pills = within(view.getByTestId('asm-stats-pills'));
    expect(pills.getByText(`${required + unknown} 待处理`).dataset.tone).toBe(
      required + unknown ? 'warning' : 'success',
    );
    expect(pills.getByTestId('asm-stat-directly-invoked').textContent).toContain(
      `${direct} 直接调用`,
    );
  });

  test('inspection fallback names and targets individual prototypes and counts connector paths once', () => {
    const names = ['Left', 'Right', 'ServerLeft', 'ServerRight', 'Ingress', 'Dcm', 'ComM'];
    const components = names.map((name, i) => ({
      instance: COMP + '/' + name,
      component: '/Application/' + (i < 2 ? 'Observe' : i < 4 ? 'Process' : name),
      dataPorts: [],
      modePorts: [],
      operations: [],
      runnables: [],
    }));
    const composition = {
      components,
      connections: [1, 2, 2, 3, 4].map((n) => ({ path: COMP + '/link' + n })),
      modeConnections: [{ path: COMP + '/mode' }],
    };
    const c = makeController({
      assemblyProjection: null,
      integrationInspection: {
        description: { composition, signals: [], channels: [], endpoints: [], gateways: [] },
        diagnostics: [],
      },
    });
    const view = render(React.createElement(ArchitectureCanvas, { controller: c }));
    expect(view.getByTestId('arch-app-head').textContent).toContain('7 个实例 · 5 条连接');
    for (const { instance } of components.slice(0, 4)) {
      const card = view.container.querySelector(`[data-swc-instance="${instance}"]`);
      expect(card.querySelector('.mod-name').textContent).toBe(instance.split('/').at(-1));
      fireEvent.click(card);
      expect(c.focusScheduling).toHaveBeenLastCalledWith(
        expect.objectContaining({ instancePath: instance, composition: COMP, tab: 'tasks' }),
      );
    }
  });
});

function pendingMappingFixture(code = 'INSTANCE_MAPPING') {
  const model = buildMultiInstanceAssemblyProjection();
  const left = {
    ...model.events[0],
    instance: COMP + '/ServerLeft',
    event: '/Process/Behavior/Periodic10ms',
    runnable: '/Process/Behavior/Periodic',
    position: 7,
  };
  const right = {
    ...left,
    instance: COMP + '/ServerRight',
    mapping: '/Configuration/Rte/ProcessRight/Pulse',
    state: 'unbound',
    task: null,
    position: null,
    timingSource: null,
    osEvent: null,
  };
  model.tasks[0].isOwner = true;
  model.tasks[0].reservedPositions = [0, 1, 2, 3, 4, 5, 6, 9, 10];
  const direct = {
    ...model.events[2],
    instance: left.instance,
    event: '/Process/Behavior/Transform',
    runnable: '/Process/Behavior/ServerTransform',
    state: 'unbound',
    task: null,
    position: null,
    bindingMode: 'directlyInvoked',
    compatibleTasks: [],
    canCreateCompatibleTask: true,
  };
  if (code === 'DATA_RECEIVED_MAPPING') {
    Object.assign(right, {
      kind: 'DATA-RECEIVED-EVENT',
      event: '/Process/Behavior/Consume',
      runnable: '/Process/Behavior/ConsumeValue',
      periodSeconds: null,
    });
  }
  model.events = [left, right, direct];
  model.generationDiagnostics = [{ code, object: right.mapping }];
  const c = makeController({
    assemblyProjection: model,
    schedFocus: { tab: 'tasks', instancePath: left.instance, eventPath: left.event },
    applyAssemblyChange: vi.fn().mockResolvedValue({ result: { path: right.mapping } }),
  });
  return { model, left, right, direct, c };
}

test('INSTANCE_MAPPING repair targets the unbound prototype even when the same event is selected on its peer', async () => {
  const { model, right, c } = pendingMappingFixture();
  const view = render(React.createElement(SchedulingView, { controller: c }));
  fireEvent.click(view.getByTestId('event-move-to-ServerLeft-Periodic10ms'));
  const dialog = within(view.getByTestId('event-bind-dialog-body'));
  expect(dialog.getByText(/ServerRight\.Periodic/)).toBeTruthy();
  expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(true);
  fireEvent.click(dialog.getByTestId('repair-event-mapping'));
  expect(view.getByTestId('event-bind-source-summary').textContent).toContain('ServerRight');
  fireEvent.click(view.getByTestId('event-bind-apply-btn'));
  await waitFor(() =>
    expect(c.applyAssemblyChange).toHaveBeenCalledWith(
      {
        bind: expect.objectContaining({
          instance: right.instance,
          event: right.event,
          position: 8,
          timingSource: model.timingSources[0],
        }),
      },
      expect.anything(),
    ),
  );
});

test.each(['INSTANCE_MAPPING', 'DATA_RECEIVED_MAPPING'])(
  '%s blocks preview and confirmation before a second required unbind',
  (code) => {
    const { right, c } = pendingMappingFixture(code);
    c.previewAssemblyChange = vi.fn();
    const view = render(React.createElement(SchedulingView, { controller: c }));
    fireEvent.click(view.getByTestId('event-unbind-ServerLeft-Periodic10ms'));
    const body = document.querySelector('.diag-delete-body');
    expect(body.textContent).toContain('ServerRight.' + right.runnable.split('/').at(-1));
    expect(body.textContent).toContain('再解绑其他必绑事件');
    const preview = document.querySelector('.diag-delete-diff-toggle');
    const confirm = view.getByTestId('event-unbind-confirm-btn');
    expect(preview.disabled).toBe(true);
    expect(confirm.disabled).toBe(true);
    fireEvent.click(preview);
    fireEvent.click(confirm);
    expect(c.previewAssemblyChange).not.toHaveBeenCalled();
    expect(c.applyAssemblyChange).not.toHaveBeenCalled();
    fireEvent.click(view.getByTestId('repair-event-mapping'));
    expect(view.queryByTestId('event-unbind-confirm-btn')).toBeNull();
    expect(view.getByTestId('event-bind-source-summary').textContent).toContain('ServerRight');
  },
);

test.each(['missing mapping', 'unknown path'])(
  'unbind renders preview blockers with no matching diagnostic (%s)',
  async (kind) => {
    const { model, right, c } = pendingMappingFixture();
    model.generationDiagnostics[0].object = right.instance;
    right.mapping = null;
    const path = kind === 'missing mapping' ? right.event : '/Other/Unknown';
    c.previewAssemblyChange = vi.fn().mockResolvedValue({ blockers: [path], files: [] });
    const view = render(React.createElement(SchedulingView, { controller: c }));
    fireEvent.click(view.getByTestId('event-unbind-ServerLeft-Periodic10ms'));
    const confirm = view.getByTestId('event-unbind-confirm-btn');
    expect(confirm.disabled).toBe(false);
    fireEvent.click(document.querySelector('.diag-delete-diff-toggle'));
    await waitFor(() =>
      expect(document.querySelector('.diag-delete-body').textContent).toContain(
        '再解绑其他必绑事件',
      ),
    );
    expect(view.getByTestId('event-unbind-confirm-btn').disabled).toBe(true);
    expect(document.querySelector('.diag-delete-dialog.is-diff-open')).toBeNull();
    if (kind === 'missing mapping') {
      fireEvent.click(view.getByTestId('repair-event-mapping'));
      expect(view.getByTestId('event-bind-source-summary').textContent).toContain('ServerRight');
    } else {
      expect(document.querySelector('.diag-delete-body').textContent).toContain(path);
      expect(view.queryByTestId('repair-event-mapping')).toBeNull();
    }
  },
);

test('repair after switching to a server event resets the position to the free task slot', () => {
  const { direct, c } = pendingMappingFixture();
  const view = render(React.createElement(SchedulingView, { controller: c }));
  fireEvent.click(view.getByTestId('repair-event-mapping'));
  chooseSelectOption(
    document.getElementById('sched-bind-event'),
    direct.instance + '::' + direct.event,
  );
  expect(view.getByTestId('event-bind-source-summary').textContent).toContain('ServerTransform');
  const apply = view.getByTestId('event-bind-apply-btn');
  expect(apply.disabled).toBe(true);
  expect(document.getElementById(apply.getAttribute('aria-describedby')).textContent).toContain(
    'ServerRight.Periodic',
  );
  fireEvent.click(view.getByTestId('repair-event-mapping'));
  expect(view.getByTestId('event-bind-source-summary').textContent).toContain(
    'ServerRight.Periodic',
  );
  expect(document.getElementById('sched-bind-position-input').value).toBe('8');
  expect(view.getByTestId('event-bind-apply-btn').disabled).toBe(false);
});

test.each(['INSTANCE_MAPPING', 'DATA_RECEIVED_MAPPING'])(
  '%s on a different object does not block a required unbind',
  (code) => {
    const { model, right, c } = pendingMappingFixture(code);
    model.generationDiagnostics[0].object = right.instance;
    const view = render(React.createElement(SchedulingView, { controller: c }));
    expect(view.queryByTestId('repair-event-mapping')).toBeNull();
    fireEvent.click(view.getByTestId('event-unbind-ServerLeft-Periodic10ms'));
    expect(document.querySelector('.diag-delete-diff-toggle').disabled).toBe(false);
    expect(view.getByTestId('event-unbind-confirm-btn').disabled).toBe(false);
  },
);

test('pending mapping allows a bound operation to return to direct invocation', () => {
  const { left, c } = pendingMappingFixture();
  left.kind = 'OPERATION-INVOKED-EVENT';
  const view = render(React.createElement(SchedulingView, { controller: c }));
  expect(view.getByTestId('repair-event-mapping')).toBeTruthy();
  fireEvent.click(view.getByTestId('event-unbind-ServerLeft-Periodic10ms'));
  expect(document.querySelector('.diag-delete-diff-toggle').disabled).toBe(false);
  expect(view.getByTestId('event-unbind-confirm-btn').disabled).toBe(false);
});
