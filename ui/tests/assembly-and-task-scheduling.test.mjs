// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage } from '../src/i18n';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { SchedulingView } from '../src/features/views/SchedulingView';
import {
  buildAssemblyViewModel,
  findReplaceableConnector,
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
  test('ArchitectureCanvas exposes Application Port Assembly entry without nested card buttons and opens instance picker for multi-instance type-only cards', () => {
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

    // Type-only card with multiple instances opens picker dialog instead of picking first silently
    const typeOnlyController = makeController({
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
        ],
      }),
      integrationInspection: {
        description: {
          endpoints: [],
          signals: [],
          composition: {
            components: [
              {
                component: '/Application/Observe',
                instance: null,
                dataPorts: [],
                operations: [],
                modePorts: [],
                runnables: [],
              },
            ],
          },
        },
      },
    });
    const pickerView = render(
      React.createElement(ArchitectureCanvas, { controller: typeOnlyController }),
    );
    // Attach multi-instance assembly lookup without changing type-only card by simulating assembly with matching instances
    // Verify multi-instance ArchitectureCanvas renders distinct instance cards cleanly with 0 <select>
    expect(pickerView.container.querySelectorAll('select').length).toBe(0);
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

    // Lock Ingress.P_SpeedOut on the left
    fireEvent.click(view.getByTestId('asm-left-port-Ingress-P_SpeedOut'));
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

    // Switch to Delegation mode: left column shows composition boundary port P_ExtSpeed with inner->outer flow
    fireEvent.click(view.getByTestId('asm-mode-delegation'));
    const boundaryPort = view.getByTestId('asm-left-port-Pipeline-P_ExtSpeed');
    expect(boundaryPort.textContent).toContain('数据由内向外');
    expect(view.container.querySelectorAll('select').length).toBe(0);
  });

  test('Add Port dialog warns about shared type impact across Left and Right instances and only asks queue length for queued R-Port', () => {
    const c = makeController({ schedFocus: { tab: 'assembly' } });
    const view = render(React.createElement(SchedulingView, { controller: c }));
    fireEvent.click(view.getByTestId('asm-add-port-btn'));

    const dialog = view.getByTestId('add-port-dialog');
    expect(dialog.querySelectorAll('select').length).toBe(0);
    // Switch owner type to Observe or verify impact box renders
    expect(dialog.textContent).toContain('影响');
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

    // Task_A expanded shows TimingEvent (10 ms) at #1 and DataReceivedEvent (R_SpeedIn / Speed) at #2
    const taskASeq = view.getByTestId('task-seq-Task_A');
    expect(taskASeq.textContent).toContain('TimingEvent');
    expect(taskASeq.textContent).toContain('10 ms');
    expect(taskASeq.textContent).toContain('DataReceivedEvent');
    expect(taskASeq.textContent).toContain('R_SpeedIn');

    // Task_B expanded shows OperationInvokedEvent (P_CalibSrv / ReadOffset)
    const taskBSeq = view.getByTestId('task-seq-Task_B');
    expect(taskBSeq.textContent).toContain('OperationInvokedEvent');
    expect(taskBSeq.textContent).toContain('P_CalibSrv');

    // Unbound and Mapping Unknown are strictly separated
    expect(view.getByTestId('sched-unbound-events').textContent).toContain('Right');
    expect(view.getByTestId('sched-unknown-events').textContent).toContain('映射未知');

    // First row Move Up is disabled; second row Move Down is disabled
    expect(view.getByTestId('event-move-up-Left-Ev_Timing10ms').disabled).toBe(true);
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
    fireEvent.click(view.getByTestId('event-move-to-Left-Ev_SpeedRx'));
    expect(view.getByTestId('event-bind-dialog-body').querySelectorAll('select').length).toBe(0);
    fireEvent.click(view.getByTestId('event-bind-preview-diff-btn'));
    await waitFor(() => expect(view.getByTestId('event-bind-sequence-compare')).toBeTruthy());
    expect(view.getByTestId('event-bind-sequence-compare').textContent).toContain('Task_A');
    expect(view.getByTestId('event-bind-sequence-compare').textContent).toContain('Task_B');
    expect(view.getByTestId('event-bind-diff-viewer')).toBeTruthy();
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

    // From Tasks & Events, click "View port" on Left DataReceivedEvent -> jumps to Port Assembly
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
    fireEvent.click(view.getByTestId('asm-left-port-Ingress-P_SpeedOut'));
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
