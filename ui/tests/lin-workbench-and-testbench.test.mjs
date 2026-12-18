// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, useLocale } from '../src/i18n';
import { LdfImportDialog } from '../src/features/project/LdfImportDialog';
import {
  LinChannelPane,
  isEquivalentDelaySeconds,
  parseIntegerDelayMs,
} from '../src/features/views/LinChannelPane';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { serializeLdfImportRequest } from '../src/features/editing/linActions';

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  previewLanguage('zh-CN');
});

function LdfDialogHost({ controller }) {
  const locale = useLocale();
  return React.createElement(LdfImportDialog, { controller, locale });
}

function makeSampleLdfPreview(overrides = {}) {
  return {
    revision: 'rev-ldf-1',
    ldfFileName: 'body_network.ldf',
    ldfPath: '/workspace/samples/body_network.ldf',
    ldfSha256: 'abc123',
    sourceLines: [
      'LIN_description_file;',
      'LIN_protocol_version = "2.2";',
      'LIN_speed = 19.2 kbps;',
      'Schedule_tables {',
      '  NormalTable {',
      '    BodyCmdFrame delay 7 ms;',
      '  }',
      '}',
    ],
    canApply: true,
    hasChanges: true,
    requiresPartialImportConfirmation: false,
    stats: {
      protocolVersion: '2.2',
      languageVersion: '2.2',
      speedBps: 19200,
      masterNode: 'BodyMaster',
      masterTimebaseMs: 10,
      masterJitterMs: 0.5,
      inFileSlaveCount: 2,
      inFileSignalCount: 5,
      inFileFrameCount: 3,
      inFileScheduleCount: 2,
      inFileDiagnosticSlotCount: 2,
      willWriteFrameCount: 5,
      willWriteScheduleCount: 3,
      willWriteDiagnosticSlotCount: 2,
      willWritePduCount: 5,
      omittedSlotCount: 0,
      effectiveChannelName: 'LinBody',
      effectivePackageName: 'LinBody',
      effectiveLinChannelId: 0,
      effectiveTrcvChannelId: 0,
      includeTrcv: false,
      effectiveTargetFile: 'lin_LinBody.arxml',
      effectiveLinIfChannelPath: '/LinBody/LinIf/LinIfGlobalConfig/LinBody',
      effectiveMcuClockRef:
        '/Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint',
      effectiveCommChannelRef: '/ComM/ComMConfigSet/LinBody',
      commChannelMode: 'autoCreate',
      autoCreatedCommChannelId: 1,
      effectiveEcucPduCollectionPath: '/EcuC/EcucPduCollection',
    },
    candidates: {
      mcuClocks: ['/Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint'],
      commLinChannels: ['/ComM/ComMConfigSet/LinBody'],
      ecucPduCollections: ['/EcuC/EcucPduCollection'],
      suggestedChannelName: 'LinBody',
      suggestedLinChannelId: 0,
      suggestedTrcvChannelId: 0,
      suggestedPackageName: 'LinBody',
    },
    diagnostics: [
      {
        severity: 'warning',
        code: 'LDF_UNCONSUMED',
        line: 3,
        fileName: 'body_network.ldf',
        object: 'LIN_speed',
        rawMessage: 'LIN speed rounded to 19200',
        message: 'LIN 波特率已按 19200 bps 映射',
        remedy: '核对 MCU 时钟分频即可。',
      },
      {
        severity: 'info',
        code: 'LDF_INFO',
        line: 2,
        fileName: 'body_network.ldf',
        object: null,
        rawMessage: 'Protocol 2.2 detected',
        message: '检测到 LIN 2.2 协议版本',
        remedy: '无需操作。',
      },
    ],
    blockers: [],
    quantizationNotes: [
      {
        scheduleName: 'NormalTable',
        slotIndex: 1,
        line: 6,
        configuredDelayMs: 7,
        mainPeriodMs: 10,
        effectiveTicks: 1,
        effectiveDelayMs: 10,
      },
    ],
    unconsumedSections: [],
    files: [
      {
        path: 'lin_LinBody.arxml',
        changed: true,
        before: null,
        after: '<AUTOSAR><AR-PACKAGES/></AUTOSAR>',
      },
      {
        path: 'comm.arxml',
        changed: true,
        before: '<ComM/>',
        after: '<ComM><ComMChannel>LinBody</ComMChannel></ComM>',
      },
    ],
    ...overrides,
  };
}

function makeBaseLdfController(overrides = {}) {
  const req = {
    ldfPath: '/workspace/samples/body_network.ldf',
    channelName: null,
    packageName: null,
    linChannelId: null,
    includeTrcv: false,
    trcvChannelId: null,
    mcuClockRef: null,
    commChannelRef: null,
    ecucPduCollectionPath: null,
    allowPartialImport: false,
    ...(overrides.ldfImportRequest ?? {}),
  };
  return {
    busy: null,
    notice: null,
    ldfImportOpen: true,
    ldfImportRequest: req,
    ldfImportPreview: makeSampleLdfPreview(),
    ldfImportPreviewKey: serializeLdfImportRequest(req),
    ldfImportDiffPath: 'lin_LinBody.arxml',
    ldfImportReloadNeeded: false,
    cancelOperation: vi.fn(),
    closeLdfImport: vi.fn(),
    chooseLdfFile: vi.fn(),
    updateLdfImportRequest: vi.fn(),
    previewLdfImport: vi.fn(),
    applyLdfImport: vi.fn(),
    reloadAfterLdfImport: vi.fn(),
    setLdfImportDiffPath: vi.fn(),
    ...overrides,
  };
}

function makeSampleLinChannel(overrides = {}) {
  return {
    channelKey: 'lin:0:/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
    shortName: 'BodyBus',
    linIfChannelPath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
    linChannelPath: '/LinBody/Lin/LinGlobalConfig/BodyBus',
    linTrcvChannelPath: null,
    commChannelPath: '/ComM/ComMConfigSet/BodyBus',
    linSmChannelPath: '/LinBody/LinSM/LinSMConfigSet/BodyBus',
    linChannelId: 0,
    commChannelId: 1,
    baudrate: 19200,
    mainFunctionPeriodMs: 10,
    role: 'MASTER',
    wakeupSupport: true,
    editable: true,
    readonlyReason: null,
    issues: [],
    frames: [
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/BodyCmdFrame',
        shortName: 'BodyCmdFrame',
        frameId: 0x10,
        pid: 0x50,
        frameType: 'UNCONDITIONAL',
        isDiagnostic: false,
        direction: 'TX',
        length: 2,
        checksumModel: 'ENHANCED',
        pduRef: '/EcuC/EcucPduCollection/Pdu_BodyCmdFrame',
        pduResolved: true,
        txPduId: 0,
        publisherNode: null,
        referencingSlots: [
          {
            scheduleTablePath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable',
            scheduleName: 'NormalTable',
            entryPath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_0',
            slotNumber: 0,
          },
          {
            scheduleTablePath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable',
            scheduleName: 'NormalTable',
            entryPath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_2',
            slotNumber: 2,
          },
        ],
      },
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/WindowStatusFrame',
        shortName: 'WindowStatusFrame',
        frameId: 0x11,
        pid: 0x11,
        frameType: 'UNCONDITIONAL',
        isDiagnostic: false,
        direction: 'RX',
        length: 2,
        checksumModel: 'ENHANCED',
        pduRef: '/EcuC/EcucPduCollection/Pdu_WindowStatusFrame',
        pduResolved: true,
        txPduId: null,
        publisherNode: null,
        referencingSlots: [
          {
            scheduleTablePath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable',
            scheduleName: 'NormalTable',
            entryPath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_1',
            slotNumber: 1,
          },
        ],
      },
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/MasterReq',
        shortName: 'MasterReq',
        frameId: 0x3c,
        pid: 0x3c,
        frameType: 'MRF',
        isDiagnostic: true,
        direction: 'TX',
        length: 8,
        checksumModel: 'CLASSIC',
        pduRef: null,
        pduResolved: false,
        txPduId: null,
        publisherNode: null,
        referencingSlots: [],
      },
    ],
    schedules: [
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NULL_SCHEDULE',
        shortName: 'NULL_SCHEDULE',
        handle: 0,
        isNullSchedule: true,
        runMode: 'RUN_CONTINUOUS',
        resumePosition: 'START_FROM_BEGINNING',
        editable: false,
        readonlyReason: '句柄 0 为保留空调度表，不可编辑。',
        configuredDurationMs: 0,
        quantizedDurationMs: 0,
        entries: [],
      },
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable',
        shortName: 'NormalTable',
        handle: 1,
        isNullSchedule: false,
        runMode: 'RUN_CONTINUOUS',
        resumePosition: 'START_FROM_BEGINNING',
        editable: true,
        readonlyReason: null,
        configuredDurationMs: 27,
        quantizedDurationMs: 30,
        entries: [
          {
            path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_0',
            shortName: 'Entry_0',
            entryIndex: 0,
            displayOrder: 0,
            frameRef: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/BodyCmdFrame',
            frameName: 'BodyCmdFrame',
            frameId: 0x10,
            frameDirection: 'TX',
            frameIsDiagnostic: false,
            frameResolved: true,
            delaySecondsRaw: '0.01',
            delayMs: 10,
            effectiveTicks: 1,
            effectiveDelayMs: 10,
            isQuantized: false,
            editable: true,
          },
          {
            path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_1',
            shortName: 'Entry_1',
            entryIndex: 1,
            displayOrder: 1,
            frameRef: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/WindowStatusFrame',
            frameName: 'WindowStatusFrame',
            frameId: 0x11,
            frameDirection: 'RX',
            frameIsDiagnostic: false,
            frameResolved: true,
            delaySecondsRaw: '0.007',
            delayMs: 7,
            effectiveTicks: 1,
            effectiveDelayMs: 10,
            isQuantized: true,
            editable: true,
          },
          {
            path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_2',
            shortName: 'Entry_2',
            entryIndex: 2,
            displayOrder: 2,
            frameRef: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/BodyCmdFrame',
            frameName: 'BodyCmdFrame',
            frameId: 0x10,
            frameDirection: 'TX',
            frameIsDiagnostic: false,
            frameResolved: true,
            delaySecondsRaw: '0.01',
            delayMs: 10,
            effectiveTicks: 1,
            effectiveDelayMs: 10,
            isQuantized: false,
            editable: true,
          },
        ],
      },
    ],
    ...overrides,
  };
}

function makeCommController(overrides = {}) {
  return {
    native: true,
    disabled: false,
    busy: null,
    workspace: {
      path: '/workspace/ecu',
      dirty: false,
      integrationCandidate: true,
      applicationInitialized: true,
    },
    projection: {
      projectPath: '/workspace/ecu',
      inputFingerprint: 'fp-1',
      dirty: false,
      sources: [],
      objects: [],
      fields: [],
      references: [],
      diagnostics: [],
      capabilities: [],
    },
    integrationInspection: null,
    integrationIssues: [],
    issues: [],
    diagnostics: [],
    gatewayProjection: null,
    linProjection: {
      workspaceRevision: 1,
      channels: [makeSampleLinChannel()],
    },
    changes: [],
    unapplied: false,
    integrationUnapplied: false,
    savedValues: null,
    commFocus: null,
    setCommFocus: vi.fn(),
    actionReason: vi.fn(() => ''),
    openDbcDeltaUpdate: vi.fn(),
    openLdfImport: vi.fn(),
    previewExportDbc: vi.fn(),
    openCanChannelRemoval: vi.fn(),
    selectObject: vi.fn(),
    openDocument: vi.fn(),
    applyLinScheduleEdit: vi.fn().mockResolvedValue({ focusEntryPath: null }),
    previewLinScheduleEdit: vi.fn(),
    discardChanges: vi.fn(),
    applyField: vi.fn(),
    ...overrides,
  };
}

function makeTestbenchController(overrides = {}) {
  const linChannel = {
    channelKey: 'lin:0:/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
    linIfChannelPath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
    name: 'BodyBus',
    commChannelId: 1,
    linChannelId: 0,
    baudrate: 19200,
    mainPeriodMs: 10,
    wakeupSupport: true,
    hasTrcv: true,
    scheduleRequestSupported: true,
    frames: [
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/BodyCmdFrame',
        name: 'BodyCmdFrame',
        frameId: 0x10,
        pid: 0x50,
        direction: 'TX',
        length: 2,
        checksumModel: 'ENHANCED',
        kind: 'UNCONDITIONAL',
        slaveResponseSupported: false,
      },
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/WindowStatusFrame',
        name: 'WindowStatusFrame',
        frameId: 0x11,
        pid: 0x11,
        direction: 'RX',
        length: 2,
        checksumModel: 'ENHANCED',
        kind: 'UNCONDITIONAL',
        slaveResponseSupported: true,
      },
      {
        path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/MirrorStatusFrame',
        name: 'MirrorStatusFrame',
        frameId: 0x12,
        pid: 0x52,
        direction: 'RX',
        length: 1,
        checksumModel: 'ENHANCED',
        kind: 'UNCONDITIONAL',
        slaveResponseSupported: true,
      },
    ],
    schedules: [
      {
        path: '/LinBody/.../NULL_SCHEDULE',
        name: 'NULL_SCHEDULE',
        handle: 0,
        runOnce: false,
        entryCount: 0,
      },
      {
        path: '/LinBody/.../NormalTable',
        name: 'NormalTable',
        handle: 1,
        runOnce: false,
        entryCount: 3,
      },
    ],
  };

  const snapshot = {
    protocolVersion: 'HostBatchV3',
    state: 'running',
    freshness: 'fresh',
    staleReason: null,
    epochMs: 120,
    channelModes: { 0: 'STARTED' },
    activeSession: 0x01,
    s3RemainingMs: null,
    activeSecurityLevel: 0,
    securityDelayRemainingMs: 0,
    securityAttemptCount: 0,
    securityLevelStates: [],
    dtcSettingEnabled: true,
    nvStoreActive: false,
    nvStoreLabel: null,
    allChannelsBusSleep: false,
    nvShutdownCommitted: false,
    nmChannels: [],
    linChannels: [
      {
        channelKey: linChannel.channelKey,
        name: 'BodyBus',
        commChannelId: 1,
        linChannelId: 0,
        linStatus: 'LIN_OPERATIONAL',
        linifOperational: true,
        linsmMode: 'LINSM_FULL_COM',
        activeScheduleHandle: 1,
        activeScheduleName: 'NormalTable',
        requestedScheduleHandle: 1,
        schedulePending: false,
        hasLastSlot: true,
        lastScheduleHandle: 1,
        lastEntryIndex: 1,
        nextEntryIndex: 2,
        remainingTicks: 1,
        wakeupSupport: true,
        wakeupPending: false,
        wakeupPendingSm: false,
        sleepPendingSm: false,
        commMode: 'FULL_COM',
        droppedFrames: 0,
        observed: true,
        sampledEpochMs: 120,
        stagedResponses: [],
      },
    ],
    catalog: {
      protocolVersion: 'HostBatchV3',
      defaultStepMs: 10,
      persistenceEnabled: false,
      channels: [{ controllerId: 0, name: 'BodyBus', fdEnabled: false, maxDlc: 8 }],
      frames: [],
      diagnostic: {
        dids: [],
        routines: [],
        securityLevels: [],
        dem: null,
        bufferBytes: 64,
        communicationControl: null,
        ecuReset: null,
        programmingSession: null,
      },
      networkManagement: null,
      linChannels: [linChannel],
      osTasks: [],
    },
    traces: [
      {
        id: 1,
        epochMs: 10,
        kind: 'can',
        channelName: 'BodyBus',
        direction: 'Tx',
        canId: 0x200,
        extended: false,
        fd: false,
        dlc: 2,
        payloadHex: 'AA BB',
        frameName: 'CanBodyFrame',
        summary: 'CAN frame on BodyBus',
        signals: [],
        isNm: false,
        lin: null,
      },
      {
        id: 2,
        epochMs: 20,
        kind: 'lin',
        channelName: 'BodyBus',
        direction: 'Rx',
        canId: null,
        extended: false,
        fd: false,
        dlc: 2,
        payloadHex: '',
        frameName: 'WindowStatusFrame',
        summary: 'LIN RX no response',
        signals: [],
        isNm: false,
        lin: {
          channelKey: linChannel.channelKey,
          linChannelId: 0,
          commChannelId: 1,
          frameId: 0x11,
          pid: 0x11,
          checksumModel: 'ENHANCED',
          wireChecksum: 0x00,
          receptionStatus: 'RX_NO_RESPONSE',
          hasWireBytes: false,
          payloadValid: false,
          isSleepFrame: false,
          scheduleHandle: 1,
          scheduleName: 'NormalTable',
          entryIndex: 1,
          sequence: 1,
        },
      },
      {
        id: 3,
        epochMs: 40,
        kind: 'lin',
        channelName: 'BodyBus',
        direction: 'Rx',
        canId: null,
        extended: false,
        fd: false,
        dlc: 2,
        payloadHex: '00 00',
        frameName: 'WindowStatusFrame',
        summary: 'LIN RX valid zero payload',
        signals: [],
        isNm: false,
        lin: {
          channelKey: linChannel.channelKey,
          linChannelId: 0,
          commChannelId: 1,
          frameId: 0x11,
          pid: 0x11,
          checksumModel: 'ENHANCED',
          wireChecksum: 0xee,
          receptionStatus: 'RX_OK',
          hasWireBytes: true,
          payloadValid: true,
          isSleepFrame: false,
          scheduleHandle: 1,
          scheduleName: 'NormalTable',
          entryIndex: 1,
          sequence: 2,
        },
      },
      {
        id: 4,
        epochMs: 60,
        kind: 'lin',
        channelName: 'BodyBus',
        direction: 'Rx',
        canId: null,
        extended: false,
        fd: false,
        dlc: 2,
        payloadHex: '12 34',
        frameName: 'WindowStatusFrame',
        summary: 'LIN RX checksum error',
        signals: [],
        isNm: false,
        lin: {
          channelKey: linChannel.channelKey,
          linChannelId: 0,
          commChannelId: 1,
          frameId: 0x11,
          pid: 0x11,
          checksumModel: 'ENHANCED',
          wireChecksum: 0x55,
          receptionStatus: 'RX_ERROR',
          hasWireBytes: true,
          payloadValid: false,
          isSleepFrame: false,
          scheduleHandle: 1,
          scheduleName: 'NormalTable',
          entryIndex: 1,
          sequence: 3,
        },
      },
    ],
    signals: [],
    lastUds: null,
    runtimeObservation: null,
    bridgeStatus: null,
    lastReplaySummary: null,
    rawLogTail: [],
    ...(overrides.snapshot ?? {}),
  };

  return {
    native: true,
    busy: null,
    buildTarget: 'host',
    executionReason: '',
    capabilities: { nativeExecution: true, hasWorkspace: true, fingerprint: 'fp-1' },
    workspace: {
      path: '/workspace/ecu',
      dirty: false,
      integrationCandidate: true,
      applicationInitialized: true,
    },
    projection: { objects: [], fields: [], sources: [], dirty: false, inputFingerprint: 'fp-1' },
    integrationInspection: null,
    changes: [],
    unapplied: false,
    integrationUnapplied: false,
    savedValues: null,
    diagnostics: [],
    issues: [],
    integrationIssues: [],
    doctorReport: { overall: 'ok', tools: [] },
    doctorChecking: false,
    runToolchainDoctor: vi.fn(),
    testbenchSnapshot: snapshot,
    testbenchError: null,
    testbenchRejection: null,
    testbenchClearedBeforeId: 0,
    testbenchUdsHistory: [],
    testbenchBuildLog: '',
    cancelOperation: vi.fn(),
    buildTestbenchEcu: vi.fn(),
    startVirtualEcu: vi.fn(),
    restartVirtualEcu: vi.fn(),
    stopVirtualEcu: vi.fn(),
    sendVirtualEcuCan: vi.fn(),
    sendVirtualEcuUds: vi.fn(),
    stepVirtualEcu: vi.fn(),
    setVirtualEcuChannelMode: vi.fn(),
    setVirtualEcuComMRequest: vi.fn(),
    injectVirtualEcuNmFrame: vi.fn(),
    injectVirtualEcuBusOff: vi.fn(),
    setVirtualEcuRxMute: vi.fn(),
    refreshVirtualEcuDtcs: vi.fn(),
    replayVirtualEcuTrace: vi.fn(),
    startVirtualEcuBridge: vi.fn(),
    stopVirtualEcuBridge: vi.fn(),
    setVirtualEcuLinSlaveResponse: vi.fn(),
    clearVirtualEcuLinSlaveResponse: vi.fn(),
    triggerVirtualEcuLinWakeup: vi.fn(),
    requestVirtualEcuLinSchedule: vi.fn(),
    clearTestbenchTraces: vi.fn(),
    setCommFocus: vi.fn(),
    openDocument: vi.fn(),
    requestSave: vi.fn(),
    previewApplicationInitialization: vi.fn(),
    setToolWindow: vi.fn(),
    setSettingsCategory: vi.fn(),
    setSettingsOpen: vi.fn(),
    ...overrides,
  };
}

describe('LDF import dialog negative cases & interactive paths', () => {
  test('renders summary, quantization notes, jumps to read-only LDF source line, and has zero native <select>', () => {
    const controller = makeBaseLdfController();
    const view = render(React.createElement(LdfDialogHost, { controller }));

    expect(view.container.querySelectorAll('select').length).toBe(0);
    expect(view.getByTestId('ldf-file-name').textContent).toBe('body_network.ldf');
    expect(view.getByTestId('ldf-comm-binding-status').textContent).toContain('ComMChannel');
    expect(view.getByTestId('ldf-confirm-import-btn').disabled).toBe(false);

    // Expand full path
    fireEvent.click(view.getByTestId('ldf-toggle-fullpath'));
    expect(view.getByTestId('ldf-full-path').textContent).toContain('body_network.ldf');

    // Switch to Diff tab
    fireEvent.click(view.getByTestId('ldf-tab-diff'));
    expect(view.getByTestId('ldf-diff-pane')).toBeTruthy();

    // Switch back to Summary, expand warnings, click jump-to-line -> highlights line 3 in LDF source
    fireEvent.click(view.getByTestId('ldf-tab-summary'));
    fireEvent.click(view.getByText(/1 项警告/));
    fireEvent.click(view.getByTestId('ldf-diag-jump-3'));
    const highlighted = view
      .getByTestId('ldf-source-viewer')
      .querySelector('[data-line-number="3"]');
    expect(highlighted?.getAttribute('data-highlighted')).toBe('true');

    // Confirm import triggers applyLdfImport
    fireEvent.click(view.getByTestId('ldf-confirm-import-btn'));
    expect(controller.applyLdfImport).toHaveBeenCalledTimes(1);
  });

  test('blocks import on unconsumed sections until checkbox checked, on blockers, and shows reload-only when refresh failed', () => {
    const partialPreview = makeSampleLdfPreview({
      canApply: false,
      requiresPartialImportConfirmation: true,
      unconsumedSections: [{ sectionName: 'Sporadic_frames', line: 5, itemCount: 1 }],
    });
    const controller = makeBaseLdfController({ ldfImportPreview: partialPreview });
    const view = render(React.createElement(LdfDialogHost, { controller }));

    expect(view.getByTestId('ldf-confirm-import-btn').disabled).toBe(true);
    const checkbox = within(view.getByTestId('ldf-partial-import-checkbox')).getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(controller.updateLdfImportRequest).toHaveBeenCalledWith({ allowPartialImport: true });
    expect(controller.previewLdfImport).toHaveBeenCalled();

    // Blocker disables apply even when partial import not required
    const blockedPreview = makeSampleLdfPreview({
      canApply: false,
      blockers: [
        {
          code: 'DELAY_OUT_OF_RANGE',
          line: 6,
          object: 'NormalTable',
          filePath: null,
          originalValue: '300 ms',
          targetValue: '255 ms',
          message: '槽延时 300 ms 超出允许范围（1–255 ms）',
          remedy: '请在 LDF 中将延时调整为 1–255 ms。',
        },
      ],
    });
    view.rerender(
      React.createElement(LdfDialogHost, {
        controller: makeBaseLdfController({ ldfImportPreview: blockedPreview }),
      }),
    );
    expect(view.getByTestId('ldf-blockers-box')).toBeTruthy();
    expect(view.getByTestId('ldf-confirm-import-btn').disabled).toBe(true);

    // Reload-only recovery when write succeeded but refresh failed
    const reloadCtrl = makeBaseLdfController({ ldfImportReloadNeeded: true });
    view.rerender(React.createElement(LdfDialogHost, { controller: reloadCtrl }));
    expect(view.queryByTestId('ldf-confirm-import-btn')).toBeNull();
    fireEvent.click(view.getByTestId('ldf-reload-view-btn'));
    expect(reloadCtrl.reloadAfterLdfImport).toHaveBeenCalledTimes(1);
    expect(reloadCtrl.applyLdfImport).not.toHaveBeenCalled();
  });
});

describe('CommunicationView & LinChannelPane isolation, schedule boundaries, and quantization', () => {
  test('pure helpers validate integer 1-255 ms and equivalent seconds without marking dirty', () => {
    expect(parseIntegerDelayMs('1')).toBe(1);
    expect(parseIntegerDelayMs('255')).toBe(255);
    expect(parseIntegerDelayMs('0')).toBeNull();
    expect(parseIntegerDelayMs('256')).toBeNull();
    expect(parseIntegerDelayMs('10.5')).toBeNull();
    expect(parseIntegerDelayMs('abc')).toBeNull();
    expect(isEquivalentDelaySeconds('0.01', 10)).toBe(true);
    expect(isEquivalentDelaySeconds('0.010', 10)).toBe(true);
    expect(isEquivalentDelaySeconds('0.015', 10)).toBe(false);
  });

  test('renders LIN-only project cleanly, shows unrecorded publisher, supports slot jump & return, and enforces schedule boundaries', async () => {
    const controller = makeCommController();
    const view = render(React.createElement(CommunicationView, { controller }));

    expect(view.container.querySelectorAll('select').length).toBe(0);
    // LIN tab renders and is active on LIN-only project
    expect(view.getByTestId('comm-lin-channel-tab-BodyBus')).toBeTruthy();
    expect(view.getByTestId('lin-channel-pane-BodyBus')).toBeTruthy();
    expect(view.getByTestId('lin-publisher-unrecorded')).toBeTruthy();

    // Import LDF button opens dialog
    fireEvent.click(view.getByTestId('comm-import-ldf-btn'));
    expect(controller.openLdfImport).toHaveBeenCalledTimes(1);

    // Jump from frame referencing slot to Schedules tab -> shows return strip & selects exact entry
    fireEvent.click(
      view.getByTestId(
        'lin-jump-slot-/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_2',
      ),
    );
    expect(view.getByTestId('lin-schedules-tab')).toBeTruthy();
    expect(view.getByTestId('lin-return-frame-strip')).toBeTruthy();

    // Same-frame multi-slot independent selection: slot 0 and slot 2 both reference BodyCmdFrame
    const slot0 = view.getByTestId('lin-slot-row-0');
    const slot2 = view.getByTestId('lin-slot-row-2');
    expect(slot2.className).toContain('is-selected');
    expect(slot0.className).not.toContain('is-selected');

    // Boundary button disabling: first slot moveUp disabled, last slot moveDown disabled
    expect(view.getByTestId('lin-slot-up-0').disabled).toBe(true);
    expect(view.getByTestId('lin-slot-down-2').disabled).toBe(true);

    // Quantization hint shown on 7 ms slot at 10 ms period
    expect(view.getByTestId('lin-slot-quant-1').textContent).toContain('7');
    expect(view.getByTestId('lin-slot-quant-1').textContent).toContain('10');

    // Out-of-range delay (300 ms) rejected inline without calling applyLinScheduleEdit
    const delay0 = view.getByTestId('lin-slot-delay-input-0');
    fireEvent.change(delay0, { target: { value: '300' } });
    fireEvent.keyDown(delay0, { key: 'Enter' });
    expect(view.getByTestId('lin-slot-delay-error-0')).toBeTruthy();
    expect(controller.applyLinScheduleEdit).not.toHaveBeenCalled();

    // Equivalent delay (10 ms == 0.01 s) shows note and does NOT call applyLinScheduleEdit
    fireEvent.change(delay0, { target: { value: '10' } });
    fireEvent.keyDown(delay0, { key: 'Enter' });
    expect(view.getByTestId('lin-slot-delay-equiv-0')).toBeTruthy();
    expect(controller.applyLinScheduleEdit).not.toHaveBeenCalled();

    // IME composing Enter does NOT commit
    fireEvent.change(delay0, { target: { value: '25' } });
    fireEvent.keyDown(delay0, { key: 'Enter', isComposing: true });
    expect(controller.applyLinScheduleEdit).not.toHaveBeenCalled();

    // Non-composing Enter commits valid delay
    await act(async () => {
      fireEvent.keyDown(delay0, { key: 'Enter' });
    });
    expect(controller.applyLinScheduleEdit).toHaveBeenCalledWith({
      channelPath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
      scheduleTablePath: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable',
      action: {
        kind: 'setSlotDelay',
        entry_path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable/Entry_0',
        delay_ms: 25,
      },
    });
  });

  test('renders read-only banner for SLAVE channel and empty-channel LDF import action', () => {
    const slaveChannel = makeSampleLinChannel({
      role: 'SLAVE',
      editable: false,
      readonlyReason: '从节点通道不支持编辑调度表。',
      schedules: [
        {
          path: '/LinBody/LinIf/LinIfGlobalConfig/BodyBus/NormalTable',
          shortName: 'NormalTable',
          handle: 1,
          isNullSchedule: false,
          runMode: 'RUN_CONTINUOUS',
          resumePosition: 'START_FROM_BEGINNING',
          editable: false,
          readonlyReason: '从节点通道不支持编辑调度表。',
          configuredDurationMs: 10,
          quantizedDurationMs: 10,
          entries: [],
        },
      ],
    });
    const controller = makeCommController({
      linProjection: { workspaceRevision: 1, channels: [slaveChannel] },
    });
    const view = render(
      React.createElement(LinChannelPane, {
        controller,
        channel: slaveChannel,
        initialSubTab: 'schedules',
      }),
    );
    expect(view.getByTestId('lin-schedule-readonly-banner')).toBeTruthy();
    expect(view.queryByTestId('lin-schedule-add-bar')).toBeNull();

    // Empty-channel CommunicationView exposes zero-channel LDF import button
    cleanup();
    const emptyCtrl = makeCommController({
      linProjection: { workspaceRevision: 1, channels: [] },
    });
    const emptyView = render(React.createElement(CommunicationView, { controller: emptyCtrl }));
    expect(emptyView.getByTestId('comm-zero-import-ldf-btn')).toBeTruthy();
    fireEvent.click(emptyView.getByTestId('comm-zero-import-ldf-btn'));
    expect(emptyCtrl.openLdfImport).toHaveBeenCalledTimes(1);
  });
});

describe('TestbenchView LIN observation, stimulus guards, and strict tab preservation', () => {
  test('preserves strictly 5 UDS tabs and 4 Monitor tabs, isolates same-named CAN/LIN filters, and renders RX_NO_RESPONSE / valid 00 00 / RX_ERROR honestly', () => {
    const controller = makeTestbenchController();
    const view = render(React.createElement(TestbenchView, { controller }));

    expect(view.container.querySelectorAll('select').length).toBe(0);

    // Strictly 4 Monitor tabs
    expect(view.getByTestId('tb-tab-traces')).toBeTruthy();
    expect(view.getByTestId('tb-tab-signals')).toBeTruthy();
    expect(view.getByTestId('tb-tab-uds')).toBeTruthy();
    expect(view.getByTestId('tb-tab-logs')).toBeTruthy();

    // Strictly 5 UDS tabs
    const udsTabButtons = view.container.querySelectorAll('[data-testid^="tb-uds-tab-"]');
    expect(udsTabButtons.length).toBe(5);

    // LIN traces show RX_NO_RESPONSE, valid all-zero RX_OK, and invalid wire bytes RX_ERROR
    expect(view.getByTestId('tb-lin-status-2').textContent).toBe('无响应');
    expect(view.getByTestId('tb-lin-status-3').textContent).toBe('有效');
    expect(view.getByTestId('tb-lin-trace-3').textContent).toContain('00 00');
    expect(view.getByTestId('tb-lin-status-4').textContent).toBe('校验错误');
    expect(view.getByTestId('tb-lin-wire-invalid-4').textContent).toContain('12 34');

    // Expand LIN trace details
    fireEvent.click(view.getByTestId('tb-lin-trace-3'));
    expect(view.getByTestId('tb-lin-expand-3').textContent).toContain('0x11');
    expect(view.getByTestId('tb-lin-expand-3').textContent).toContain('NormalTable');

    // Filter by CAN 'BodyBus' excludes LIN 'BodyBus' traces; filter by 'LIN' shows only LIN traces
    fireEvent.click(view.getByRole('button', { name: 'BodyBus' }));
    expect(view.queryByTestId('tb-lin-trace-3')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'LIN' }));
    expect(view.getByTestId('tb-lin-trace-3')).toBeTruthy();

    // Clicking Prefill switches left stimulus to LIN and prefills payload without auto-sending
    fireEvent.click(view.getByTestId('tb-lin-prefill-3'));
    expect(view.getByTestId('tb-lin-stimulus-panel')).toBeTruthy();
    expect(view.getByTestId('tb-lin-payload-input').value).toBe('00 00');
    expect(controller.setVirtualEcuLinSlaveResponse).not.toHaveBeenCalled();

    // Invalid hex & length mismatch disable Set button
    fireEvent.change(view.getByTestId('tb-lin-payload-input'), { target: { value: '12 34 56' } });
    expect(view.getByTestId('tb-lin-payload-error')).toBeTruthy();
    expect(view.getByTestId('tb-lin-set-response-btn').disabled).toBe(true);

    // Valid payload stages response and shows staged banner
    fireEvent.change(view.getByTestId('tb-lin-payload-input'), { target: { value: '5A A5' } });
    expect(view.getByTestId('tb-lin-set-response-btn').disabled).toBe(false);
    fireEvent.click(view.getByTestId('tb-lin-set-response-btn'));
    expect(controller.setVirtualEcuLinSlaveResponse).toHaveBeenCalledWith({
      channelKey: 'lin:0:/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
      linChannelId: 0,
      frameId: 0x11,
      payloadHex: '5A A5',
      corruptChecksum: false,
      advanceMs: 0,
    });
    expect(view.getByTestId('tb-lin-staged-banner')).toBeTruthy();

    // Clear response targets only this channel + frameId
    fireEvent.click(view.getByTestId('tb-lin-clear-response-btn'));
    expect(controller.clearVirtualEcuLinSlaveResponse).toHaveBeenCalledWith({
      channelKey: 'lin:0:/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
      linChannelId: 0,
      frameId: 0x11,
      advanceMs: 0,
    });

    // Wake-up pulse disabled while operational (not sleeping)
    expect(view.getByTestId('tb-lin-wakeup-btn').disabled).toBe(true);
  });

  test('enables wake-up pulse ONLY when sleeping + running + fresh + wakeupSupport, and shows honest unobserved notice in English', () => {
    previewLanguage('en');
    const sleepingCtrl = makeTestbenchController();
    sleepingCtrl.testbenchSnapshot.catalog.channels = [];
    sleepingCtrl.testbenchSnapshot.linChannels[0].linStatus = 'LIN_CH_SLEEP';
    sleepingCtrl.testbenchSnapshot.linChannels[0].linsmMode = 'LINSM_NO_COM';

    const view = render(React.createElement(TestbenchView, { controller: sleepingCtrl }));
    expect(view.getByTestId('tb-lin-wakeup-btn').disabled).toBe(false);
    fireEvent.click(view.getByTestId('tb-lin-wakeup-btn'));
    expect(sleepingCtrl.triggerVirtualEcuLinWakeup).toHaveBeenCalledWith({
      channelKey: 'lin:0:/LinBody/LinIf/LinIfGlobalConfig/BodyBus',
      linChannelId: 0,
      advanceMs: 10,
    });

    // Unobserved session never fakes schedule state
    const unobsCtrl = makeTestbenchController();
    unobsCtrl.testbenchSnapshot.catalog.channels = [];
    unobsCtrl.testbenchSnapshot.linChannels[0].observed = false;
    view.rerender(React.createElement(TestbenchView, { controller: unobsCtrl }));
    expect(view.getByTestId('tb-lin-unobserved-notice').textContent).toContain(
      'does not provide schedule state',
    );
    expect(view.getByTestId('tb-lin-wakeup-btn').disabled).toBe(true);
  });

  test('covers overwrite diff banner, corrupt checksum toggle, schedule switch, and odd/invalid hex errors', () => {
    const ctrl = makeTestbenchController();
    ctrl.testbenchSnapshot.catalog.channels = [];
    ctrl.testbenchSnapshot.linChannels[0].stagedResponses = [
      {
        linChannelId: 0,
        frameId: 0x11,
        payloadHex: 'AA BB',
        length: 2,
        corruptChecksum: false,
        stagedEpochMs: 100,
      },
    ];
    const view = render(React.createElement(TestbenchView, { controller: ctrl }));

    // Overwrite diff shown because default '00 00' differs from staged 'AA BB'
    expect(view.getByTestId('tb-lin-overwrite-diff').textContent).toContain('AA BB');

    // Odd hex & invalid hex errors
    fireEvent.change(view.getByTestId('tb-lin-payload-input'), { target: { value: '12 3' } });
    expect(view.getByTestId('tb-lin-payload-error')).toBeTruthy();
    fireEvent.change(view.getByTestId('tb-lin-payload-input'), { target: { value: 'ZZ 00' } });
    expect(view.getByTestId('tb-lin-payload-error')).toBeTruthy();

    // Corrupt checksum toggle under Advanced options
    fireEvent.change(view.getByTestId('tb-lin-payload-input'), { target: { value: '11 22' } });
    fireEvent.click(view.getByText('高级注入选项'));
    fireEvent.click(view.getByTestId('tb-lin-corrupt-checksum'));
    fireEvent.click(view.getByTestId('tb-lin-set-response-btn'));
    expect(ctrl.setVirtualEcuLinSlaveResponse).toHaveBeenCalledWith(
      expect.objectContaining({ payloadHex: '11 22', corruptChecksum: true }),
    );

    // Schedule switch under Schedule and mode details
    fireEvent.click(view.getByText('调度与模式详情'));
    fireEvent.click(view.getByTestId('tb-lin-switch-schedule-btn'));
    expect(ctrl.requestVirtualEcuLinSchedule).toHaveBeenCalled();
  });
});
