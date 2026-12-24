// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, useLocale } from '../src/i18n';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { LinChannelPickerDialog } from '../src/features/views/LinChannelPickerDialog';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { LdfImportDialog } from '../src/features/project/LdfImportDialog';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

const COMP = '/Application/VehicleChassisPowertrainComposition';
const TYPE_SENSOR = '/Application/SwComponentTypes/SensorFrontLeftWheelSpeedProcessingType';
const TYPE_CTRL = '/Application/SwComponentTypes/PowertrainTorqueCoordinatorPrimaryType';
const INST_A = `${COMP}/SensorFrontLeftWheelSpeed_Instance_A`;
const INST_B = `${COMP}/SensorFrontLeftWheelSpeed_Instance_B`;
const INST_CTRL = `${COMP}/PowertrainTorqueCoordinator_PrimaryCtrl_Instance_A`;
const IF_SPEED = '/Interfaces/SenderReceiver/VehicleWheelSpeedTelemetryInterface';
const TASK_MAIN = '/Configuration/Os/Task_AppControl_10ms';
const EV_RX = `${TYPE_SENSOR}/IB/Ev_WheelSpeedDataReceived`;
const RUNNABLE_FILTER = `${TYPE_SENSOR}/IB/FilterWheelSpeedRunnable`;

function buildSameNameRunnableProjection() {
  return {
    revision: 'asm-rev-1',
    readOnlyReason: null,
    compositions: [COMP],
    instances: [
      { composition: COMP, path: INST_CTRL, file: 'comp.arxml', typePath: TYPE_CTRL },
      { composition: COMP, path: INST_A, file: 'comp.arxml', typePath: TYPE_SENSOR },
      { composition: COMP, path: INST_B, file: 'comp.arxml', typePath: TYPE_SENSOR },
    ],
    types: [
      {
        path: TYPE_CTRL,
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: false,
        instances: [INST_CTRL],
      },
      {
        path: TYPE_SENSOR,
        file: 'types.arxml',
        kind: 'APPLICATION-SW-COMPONENT-TYPE',
        supportsMultipleInstantiation: true,
        instances: [INST_A, INST_B],
      },
      {
        path: COMP,
        file: 'comp.arxml',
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
            path: `${IF_SPEED}/WheelSpeedKph`,
            dataType: '/DataTypes/uint16',
            queued: false,
            arguments: [],
            errors: [],
          },
        ],
      },
    ],
    ports: [
      {
        endpoint: { context: INST_CTRL, port: `${TYPE_CTRL}/P_WheelSpeedCommandOut` },
        composition: COMP,
        direction: 'P',
        interface: IF_SPEED,
        specs: [
          {
            kind: 'NONQUEUED-SENDER-COM-SPEC',
            member: `${IF_SPEED}/WheelSpeedKph`,
            queueLength: null,
          },
        ],
        connections: [`${COMP}/AsmConn_CtrlToA`, `${COMP}/AsmConn_CtrlToB`],
        readOnlyReason: null,
      },
      {
        endpoint: { context: INST_A, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
        composition: COMP,
        direction: 'R',
        interface: IF_SPEED,
        specs: [
          {
            kind: 'NONQUEUED-RECEIVER-COM-SPEC',
            member: `${IF_SPEED}/WheelSpeedKph`,
            queueLength: null,
          },
        ],
        connections: [`${COMP}/AsmConn_CtrlToA`],
        readOnlyReason: null,
      },
      {
        endpoint: { context: INST_B, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
        composition: COMP,
        direction: 'R',
        interface: IF_SPEED,
        specs: [
          {
            kind: 'NONQUEUED-RECEIVER-COM-SPEC',
            member: `${IF_SPEED}/WheelSpeedKph`,
            queueLength: null,
          },
        ],
        connections: [`${COMP}/AsmConn_CtrlToB`],
        readOnlyReason: null,
      },
    ],
    connectors: [
      {
        interface: IF_SPEED,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP}/AsmConn_CtrlToA`,
        composition: COMP,
        delegation: false,
        from: { context: INST_CTRL, port: `${TYPE_CTRL}/P_WheelSpeedCommandOut` },
        to: { context: INST_A, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
      },
      {
        interface: IF_SPEED,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP}/AsmConn_CtrlToB`,
        composition: COMP,
        delegation: false,
        from: { context: INST_CTRL, port: `${TYPE_CTRL}/P_WheelSpeedCommandOut` },
        to: { context: INST_B, port: `${TYPE_SENSOR}/R_WheelSpeedIn` },
      },
    ],
    tasks: [
      {
        path: TASK_MAIN,
        extended: true,
        osEvents: ['/Configuration/Os/OsEvent_WheelSpeedRx_10ms'],
        reservedPositions: [0, 1],
      },
    ],
    events: [
      {
        instance: INST_A,
        event: EV_RX,
        kind: 'DATA-RECEIVED-EVENT',
        runnable: RUNNABLE_FILTER,
        periodSeconds: null,
        sourcePort: `${TYPE_SENSOR}/R_WheelSpeedIn`,
        member: `${IF_SPEED}/WheelSpeedKph`,
        owner: '/Configuration/Rte/RteInst_A',
        mapping: '/Configuration/Rte/RteInst_A/Map_Filter',
        state: 'bound',
        task: TASK_MAIN,
        osEvent: '/Configuration/Os/OsEvent_WheelSpeedRx_10ms',
        position: 2,
        timingSource: null,
      },
      {
        instance: INST_B,
        event: EV_RX,
        kind: 'DATA-RECEIVED-EVENT',
        runnable: RUNNABLE_FILTER,
        periodSeconds: null,
        sourcePort: `${TYPE_SENSOR}/R_WheelSpeedIn`,
        member: `${IF_SPEED}/WheelSpeedKph`,
        owner: '/Configuration/Rte/RteInst_B',
        mapping: '/Configuration/Rte/RteInst_B/Map_Filter',
        state: 'bound',
        task: TASK_MAIN,
        osEvent: '/Configuration/Os/OsEvent_WheelSpeedRx_10ms',
        position: 3,
        timingSource: null,
      },
    ],
    timingSources: [],
    generationDiagnostics: [],
  };
}

function LdfHarness({ controller }) {
  const locale = useLocale();
  return React.createElement(LdfImportDialog, { controller, locale });
}

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  previewLanguage('system');
  vi.restoreAllMocks();
});

describe('581 -> 579 -> 581 px same-name Runnable round-trip regression', () => {
  test('selecting Instance B same-name Runnable, resizing across 581->579->581 px, jumping to bound port, and returning keeps selection & focus pinned on Instance B', () => {
    const resizeListeners = [];
    let currentStageWidth = 581;
    const origResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb) {
        this.cb = cb;
        resizeListeners.push(cb);
      }
      observe() {}
      disconnect() {}
    };

    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        if (this.classList?.contains('sched-stage') || this.classList?.contains('sched-md-shell')) {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            bottom: 720,
            right: currentStageWidth,
            width: currentStageWidth,
            height: 720,
            toJSON() {
              return {};
            },
          };
        }
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          bottom: 40,
          right: 200,
          width: 200,
          height: 40,
          toJSON() {
            return {};
          },
        };
      });

    const triggerWidth = (px) => {
      currentStageWidth = px;
      act(() => {
        for (const cb of resizeListeners) cb([], {});
        window.dispatchEvent(new Event('resize'));
      });
    };

    try {
      const assemblyProjection = buildSameNameRunnableProjection();
      const focusHistory = [];
      const controller = mockController({
        workspace: mockWorkspace({ name: 'MultiInstanceEcu' }),
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection: mockProjection({
          objects: [
            {
              objectId: 'obj-task-main',
              path: TASK_MAIN,
              shortName: 'Task_AppControl_10ms',
              kind: 'ECUC-CONTAINER-VALUE',
              definitionId: '/AUTOSAR/EcucDefs/Os/OsTask',
              parentId: null,
              sourceId: 's1',
            },
          ],
        }),
        assemblyProjection,
        schedFocus: { tab: 'tasks' },
        focusScheduling: vi.fn((focus) => {
          focusHistory.push(focus);
        }),
      });

      const view = render(React.createElement(SchedulingView, { controller }));
      const rowAId = 'sched-seq-row-SensorFrontLeftWheelSpeed_Instance_A-Ev_WheelSpeedDataReceived';
      const rowBId = 'sched-seq-row-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived';

      // Initial width 581 px: select Instance B's same-name Runnable
      const rowB = view.getByTestId(rowBId);
      fireEvent.click(rowB);
      expect(view.getByTestId(rowBId).getAttribute('aria-current')).toBe('true');
      expect(view.getByTestId(rowAId).getAttribute('aria-current')).toBeNull();
      expect(view.getByTestId('sched-selected-event-detail').textContent).toContain(
        'SensorFrontLeftWheelSpeed_Instance_B',
      );

      // Shrink main editor pane across the 580 px breakpoint: 581 -> 579 -> 581 px
      triggerWidth(579);
      expect(view.getByTestId(rowBId).getAttribute('aria-current')).toBe('true');
      triggerWidth(581);
      expect(view.getByTestId(rowBId).getAttribute('aria-current')).toBe('true');

      // Jump from Instance B's Runnable to its bound Port
      const inspectPortBtn = view.getByTestId(
        'event-inspect-port-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived',
      );
      fireEvent.click(inspectPortBtn);
      expect(view.getByTestId('port-assembly-panel')).toBeTruthy();
      expect(view.getByTestId('port-assembly-panel').textContent).toContain(
        'SensorFrontLeftWheelSpeed_Instance_B',
      );

      // Navigation history recorded BOTH the Tasks anchor (Instance B) and Assembly target (Instance B)
      expect(focusHistory).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            tab: 'tasks',
            instancePath: INST_B,
            taskPath: TASK_MAIN,
            eventPath: EV_RX,
          }),
          expect.objectContaining({
            tab: 'assembly',
            instancePath: INST_B,
          }),
        ]),
      );

      // Return Path 1: click related Runnable chip on Port Assembly (while transitioning 579 -> 581 px)
      triggerWidth(579);
      const chip = view.getByTestId('asm-related-runnable-FilterWheelSpeedRunnable');
      fireEvent.click(chip);
      triggerWidth(581);

      // Selection AND keyboard focus must remain pinned on Instance B (never drifting to Instance A)
      const returnedRowB = view.getByTestId(rowBId);
      expect(returnedRowB.getAttribute('aria-current')).toBe('true');
      expect(view.getByTestId(rowAId).getAttribute('aria-current')).toBeNull();
      expect(document.activeElement).toBe(returnedRowB);

      // Return Path 2: simulate Back navigation restoring schedFocus for Instance B after jumping again
      fireEvent.click(
        view.getByTestId(
          'event-inspect-port-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived',
        ),
      );
      expect(view.getByTestId('port-assembly-panel')).toBeTruthy();

      const backController = {
        ...controller,
        schedFocus: {
          tab: 'tasks',
          composition: COMP,
          instancePath: INST_B,
          taskPath: TASK_MAIN,
          eventPath: EV_RX,
        },
      };
      view.rerender(React.createElement(SchedulingView, { controller: backController }));
      const backRowB = view.getByTestId(rowBId);
      expect(backRowB.getAttribute('aria-current')).toBe('true');
      expect(view.getByTestId(rowAId).getAttribute('aria-current')).toBeNull();
      expect(document.activeElement).toBe(backRowB);
    } finally {
      rectSpy.mockRestore();
      globalThis.ResizeObserver = origResizeObserver;
    }
  });

  test('subsequent Tasks -> Port Assembly -> Tasks tab switch and Inspect Triggers after a round-trip do not steal focus from the tab button', () => {
    const assemblyProjection = buildSameNameRunnableProjection();
    const controller = mockController({
      workspace: mockWorkspace({ name: 'MultiInstanceEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection({
        objects: [
          {
            objectId: 'obj-task-main',
            path: TASK_MAIN,
            shortName: 'Task_AppControl_10ms',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/Os/OsTask',
            parentId: null,
            sourceId: 's1',
          },
        ],
      }),
      assemblyProjection,
      schedFocus: { tab: 'tasks' },
    });

    const view = render(React.createElement(SchedulingView, { controller }));
    const rowBId = 'sched-seq-row-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived';

    // Perform an initial round-trip so focusRestore has previously been armed and consumed
    fireEvent.click(view.getByTestId(rowBId));
    fireEvent.click(
      view.getByTestId(
        'event-inspect-port-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived',
      ),
    );
    fireEvent.click(view.getByTestId('asm-related-runnable-FilterWheelSpeedRunnable'));
    expect(document.activeElement).toBe(view.getByTestId(rowBId));

    // Switch to Port Assembly, then activate the Tasks tab button directly
    const assemblyTab = view.getByTestId('sched-tab-assembly');
    const tasksTab = view.getByTestId('sched-tab-tasks');
    fireEvent.click(assemblyTab);
    expect(view.getByTestId('port-assembly-panel')).toBeTruthy();

    act(() => tasksTab.focus());
    fireEvent.click(tasksTab);
    expect(view.getByTestId('sched-tasks-panel')).toBeTruthy();
    expect(document.activeElement).toBe(tasksTab);

    // Switch to Port Assembly and click Inspect Triggers -> must not steal focus onto a sequence row
    fireEvent.click(assemblyTab);
    const triggersBtn = view.getByTestId('asm-view-triggers-SensorFrontLeftWheelSpeed_Instance_B');
    act(() => triggersBtn.focus());
    fireEvent.click(triggersBtn);
    expect(view.getByTestId('sched-tasks-panel')).toBeTruthy();
    expect(document.activeElement).not.toBe(view.getByTestId(rowBId));
  });

  test('focus restore consumes unconditionally when filtered out and never steals focus from search input or onto an unrelated sibling row when the target instance was deleted', () => {
    const assemblyProjection = buildSameNameRunnableProjection();
    const baseController = mockController({
      workspace: mockWorkspace({ name: 'MultiInstanceEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection({
        objects: [
          {
            objectId: 'obj-task-main',
            path: TASK_MAIN,
            shortName: 'Task_AppControl_10ms',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/Os/OsTask',
            parentId: null,
            sourceId: 's1',
          },
        ],
      }),
      assemblyProjection,
      schedFocus: { tab: 'tasks' },
    });

    const view = render(React.createElement(SchedulingView, { controller: baseController }));
    const searchInput = view.getByTestId('sched-events-search');
    act(() => searchInput.focus());
    fireEvent.change(searchInput, { target: { value: 'NoSuchRunnableMatchesFilter' } });
    expect(document.activeElement).toBe(searchInput);

    // Trigger a schedFocus restore while the search filter hides all rows (selectedRowKey === null)
    view.rerender(
      React.createElement(SchedulingView, {
        controller: {
          ...baseController,
          schedFocus: {
            tab: 'tasks',
            composition: COMP,
            instancePath: INST_B,
            taskPath: TASK_MAIN,
            eventPath: EV_RX,
          },
        },
      }),
    );
    expect(document.activeElement).toBe(searchInput);

    // Clearing the search filter later must NOT allow a stale armed nonce to steal focus from search
    fireEvent.change(searchInput, { target: { value: '' } });
    expect(document.activeElement).toBe(searchInput);

    // Now simulate Instance B deleted while sibling Instance A still shares EV_RX
    const deletedBProjection = {
      ...assemblyProjection,
      instances: assemblyProjection.instances.filter((i) => i.path !== INST_B),
      events: assemblyProjection.events.filter((e) => e.instance !== INST_B),
    };
    const rowAId = 'sched-seq-row-SensorFrontLeftWheelSpeed_Instance_A-Ev_WheelSpeedDataReceived';
    const tasksTab = view.getByTestId('sched-tab-tasks');
    act(() => tasksTab.focus());

    view.rerender(
      React.createElement(SchedulingView, {
        controller: {
          ...baseController,
          assemblyProjection: deletedBProjection,
          schedFocus: {
            tab: 'tasks',
            composition: COMP,
            instancePath: INST_B,
            taskPath: TASK_MAIN,
            eventPath: EV_RX,
          },
        },
      }),
    );
    // Focus must NOT be stolen onto unrelated sibling Instance A
    expect(document.activeElement).toBe(tasksTab);
    expect(document.activeElement).not.toBe(view.getByTestId(rowAId));
  });
});

describe('Modal stress geometry & long same-prefix distinguishability guards', () => {
  test('Architecture Instance Picker & LIN Channel Picker expose full tooltips and stacked non-colliding layout for long same-prefix names', () => {
    const instA = `${COMP}/SensorFrontLeftWheelSpeed_Instance_A`;
    const instB = `${COMP}/SensorFrontLeftWheelSpeed_Instance_B`;
    const projection = mockProjection({
      objects: [
        {
          objectId: 'swc-type',
          parentId: null,
          sourceId: 's1',
          path: TYPE_SENSOR,
          shortName: 'SensorFrontLeftWheelSpeedProcessingType',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          definitionId: null,
          writable: true,
          reason: null,
        },
        {
          objectId: 'proto-a',
          parentId: null,
          sourceId: 's1',
          path: instA,
          shortName: 'SensorFrontLeftWheelSpeed_Instance_A',
          kind: 'SW-COMPONENT-PROTOTYPE',
          definitionId: null,
          writable: true,
          reason: null,
        },
        {
          objectId: 'proto-b',
          parentId: null,
          sourceId: 's1',
          path: instB,
          shortName: 'SensorFrontLeftWheelSpeed_Instance_B',
          kind: 'SW-COMPONENT-PROTOTYPE',
          definitionId: null,
          writable: true,
          reason: null,
        },
      ],
      references: [
        { objectId: 'proto-a', targetId: 'swc-type', fieldId: 'ref-a' },
        { objectId: 'proto-b', targetId: 'swc-type', fieldId: 'ref-b' },
      ],
    });
    const controller = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection,
      assemblyProjection: null,
    });
    const archView = render(React.createElement(ArchitectureCanvas, { controller }));
    const swcCard = archView.container.querySelector(
      '.arch-app-body .mod-card[data-role="purple"]',
    );
    expect(swcCard).toBeTruthy();
    fireEvent.click(swcCard);

    const pickerList = archView.getByTestId('arch-instance-picker-list');
    const names = Array.from(pickerList.querySelectorAll('.arch-instance-picker-name'));
    expect(names.map((el) => el.textContent)).toEqual([
      'SensorFrontLeftWheelSpeed_Instance_A',
      'SensorFrontLeftWheelSpeed_Instance_B',
    ]);
    expect(names.map((el) => el.getAttribute('title'))).toEqual([
      'SensorFrontLeftWheelSpeed_Instance_A',
      'SensorFrontLeftWheelSpeed_Instance_B',
    ]);
    cleanup();

    // LIN Channel Picker
    const linView = render(
      React.createElement(LinChannelPickerDialog, {
        moduleId: 'LinIf',
        channels: [
          {
            channel: {
              shortName: 'BodyComfort_SeatClimateController_LIN_Channel_A',
              linChannelId: 0,
              linIfChannelPath:
                '/Configuration/LinIf/LinIfGlobalConfig/BodyComfort_SeatClimateController_LIN_Channel_A',
            },
            matchedPath:
              '/Configuration/LinIf/LinIfGlobalConfig/BodyComfort_SeatClimateController_LIN_Channel_A',
          },
          {
            channel: {
              shortName: 'BodyComfort_SeatClimateController_LIN_Channel_B',
              linChannelId: 1,
              linIfChannelPath:
                '/Configuration/LinIf/LinIfGlobalConfig/BodyComfort_SeatClimateController_LIN_Channel_B',
            },
            matchedPath:
              '/Configuration/LinIf/LinIfGlobalConfig/BodyComfort_SeatClimateController_LIN_Channel_B',
          },
        ],
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    const linList = linView.getByTestId('lin-channel-picker-list');
    const linNames = Array.from(linList.querySelectorAll('.arch-instance-picker-name'));
    expect(linNames.map((el) => el.getAttribute('title'))).toEqual([
      'BodyComfort_SeatClimateController_LIN_Channel_A',
      'BodyComfort_SeatClimateController_LIN_Channel_B',
    ]);

    // Verify CSS rules prevent single-row prefix truncation
    const archCss = fs.readFileSync(
      path.join(import.meta.dirname, '../src/features/views/ArchitectureCanvas.css'),
      'utf8',
    );
    expect(archCss).toMatch(/\.arch-instance-picker-item\s*\{[^}]*flex-direction:\s*column/s);
    expect(archCss).toMatch(/\.arch-instance-picker-item\s*\{[^}]*height:\s*auto/s);
    expect(archCss).toMatch(/\.arch-instance-picker-item\s*\{[^}]*flex-shrink:\s*0/s);
    expect(archCss).toMatch(/\.arch-instance-picker-name\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(archCss).toMatch(/\.arch-instance-picker-path\s*\{[^}]*overflow-wrap:\s*anywhere/s);
  });

  test('LdfImportDialog wraps long ARXML paths inside summary cards & banners without horizontal overflow and preserves metric tooltips', () => {
    const controller = mockController({
      ldfImportOpen: true,
      ldfImportRequest: {
        ldfPath: '/workspace/databases/BodyComfort_SeatClimate_LIN22_MasterSchedule_v4.ldf',
        channelName: null,
        packageName: null,
        linChannelId: null,
        includeTrcv: false,
        trcvChannelId: null,
        mcuClockRef: null,
        commChannelRef: null,
        ecucPduCollectionPath: null,
        allowPartialImport: false,
      },
      ldfImportPreviewKey: JSON.stringify({
        ldfPath: '/workspace/databases/BodyComfort_SeatClimate_LIN22_MasterSchedule_v4.ldf',
        channelName: null,
        packageName: null,
        linChannelId: null,
        includeTrcv: false,
        trcvChannelId: null,
        mcuClockRef: null,
        commChannelRef: null,
        ecucPduCollectionPath: null,
        allowPartialImport: false,
      }),
      ldfImportPreview: {
        revision: 'ldf-1',
        ldfFileName: 'BodyComfort_SeatClimate_LIN22_MasterSchedule_v4.ldf',
        ldfPath: '/workspace/databases/BodyComfort_SeatClimate_LIN22_MasterSchedule_v4.ldf',
        ldfSha256: 'abc',
        sourceLines: ['LIN_description_file;'],
        canApply: true,
        hasChanges: true,
        requiresPartialImportConfirmation: false,
        stats: {
          protocolVersion: '2.2',
          languageVersion: '2.2',
          speedBps: 19200,
          masterNode: 'BodyComfort_MasterECU_PrimaryNode_LongName',
          masterTimebaseMs: 5,
          masterJitterMs: 0.1,
          inFileSlaveCount: 4,
          inFileSignalCount: 32,
          inFileFrameCount: 8,
          inFileScheduleCount: 2,
          inFileDiagnosticSlotCount: 2,
          willWriteFrameCount: 8,
          willWriteScheduleCount: 2,
          willWriteDiagnosticSlotCount: 2,
          willWritePduCount: 8,
          omittedSlotCount: 0,
          effectiveChannelName: 'BodyComfort_SeatClimate_LIN22_Ch0',
          effectivePackageName: 'LinConfig',
          effectiveLinChannelId: 0,
          effectiveTrcvChannelId: 0,
          includeTrcv: false,
          effectiveTargetFile: 'config/LinIf_BodyComfort_SeatClimate_LIN22_Ch0.arxml',
          effectiveLinIfChannelPath:
            '/Configuration/LinIf/LinIfGlobalConfig/BodyComfort_SeatClimate_LIN22_Ch0',
          effectiveMcuClockRef: null,
          effectiveCommChannelRef:
            '/Configuration/ComM/ComMConfigSet/ComMChannel_LIN_BodyComfort_Ch0',
          commChannelMode: 'autoCreate',
          autoCreatedCommChannelId: 2,
          effectiveEcucPduCollectionPath: null,
        },
        candidates: {
          suggestedChannelName: 'BodyComfort_SeatClimate_LIN22_Ch0',
          suggestedPackageName: 'LinConfig',
          suggestedLinChannelId: 0,
          suggestedTrcvChannelId: 0,
          commLinChannels: [],
          mcuClocks: [],
          ecucPduCollections: [],
        },
        diagnostics: [],
        blockers: [],
        quantizationNotes: [],
        unconsumedSections: [],
        files: [],
      },
    });

    const view = render(React.createElement(LdfHarness, { controller }));
    const grid = view.getByTestId('ldf-summary-grid');
    expect(within(grid).getByTitle('BodyComfort_MasterECU_PrimaryNode_LongName')).toBeTruthy();
    expect(within(grid).getByTitle('BodyComfort_SeatClimate_LIN22_Ch0')).toBeTruthy();
    expect(
      within(grid).getByTitle('config/LinIf_BodyComfort_SeatClimate_LIN22_Ch0.arxml'),
    ).toBeTruthy();
    expect(view.getByTestId('ldf-comm-binding-status').textContent).toContain(
      '/Configuration/ComM/ComMConfigSet/ComMChannel_LIN_BodyComfort_Ch0',
    );

    const ldfCss = fs.readFileSync(
      path.join(import.meta.dirname, '../src/features/project/LdfImportDialog.css'),
      'utf8',
    );
    expect(ldfCss).toMatch(/\.ldf-summary-stack\s*\{[^}]*min-width:\s*0/s);
    expect(ldfCss).toMatch(/\.ldf-summary-grid\s*\{[^}]*min-width:\s*0/s);
    expect(ldfCss).toMatch(/\.ldf-banner\s*\{[^}]*overflow-wrap:\s*anywhere/s);

    const dbcCss = fs.readFileSync(
      path.join(import.meta.dirname, '../src/features/project/DbcDeltaDialog.css'),
      'utf8',
    );
    expect(dbcCss).toMatch(/\.dbc-delta-bar\s*\{[^}]*flex-wrap:\s*wrap/s);
    expect(dbcCss).toMatch(/\.dbc-delta-stats\s*\{[^}]*flex-wrap:\s*wrap/s);
  });
});
