// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { message, previewLanguage, translate } from '../src/i18n';
import { computeFileDiff, DEFAULT_DIFF_MAX_CHARS } from '../src/features/delivery/diffEngine';
import { GitDiffViewer, hasSaveFileContentChange } from '../src/features/delivery/GitDiffViewer';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { createOperationRunner } from '../src/app/operationRunner';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { createProjectActions } from '../src/features/project/projectActions';
import { createProjectProjection } from '../src/features/project/projection';
import { createStageActions } from '../src/features/delivery/stageActions';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import {
  collapseNotificationItem,
  markNotificationReadById,
  NOTICE_AUTO_COLLAPSE_MS,
} from '../src/app/notifications';
import { initialState, mockCapabilities } from './support/workbench-state.mjs';

const nativeMock = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: nativeMock.invoke }));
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
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: nativeMock.open,
  save: nativeMock.save,
  confirm: vi.fn(),
}));

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/app/PreviewDialogs'),
  ]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  nativeMock.invoke.mockReset();
  nativeMock.open.mockReset();
  nativeMock.save.mockReset();
  previewLanguage('system');
});

function buildLargeEcucXml({ canId, firstTimeout, fillerBlocks = 3500 }) {
  const lines = [
    "<?xml version='1.0' encoding='utf-8'?>",
    '<AUTOSAR xmlns="http://autosar.org/schema/r4.0">',
    '  <AR-PACKAGES>',
    '    <AR-PACKAGE>',
    '      <SHORT-NAME>Configuration</SHORT-NAME>',
    '      <ELEMENTS>',
    '        <ECUC-MODULE-CONFIGURATION-VALUES>',
    '          <SHORT-NAME>Com</SHORT-NAME>',
    '          <CONTAINERS>',
    '            <ECUC-CONTAINER-VALUE>',
    '              <SHORT-NAME>DCDC_OperatingMode</SHORT-NAME>',
    '              <PARAMETER-VALUES>',
    '                <ECUC-NUMERICAL-PARAM-VALUE>',
    '                  <DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComFirstTimeout</DEFINITION-REF>',
    `                  <VALUE>${firstTimeout}</VALUE>`,
    '                </ECUC-NUMERICAL-PARAM-VALUE>',
    '              </PARAMETER-VALUES>',
    '            </ECUC-CONTAINER-VALUE>',
  ];
  for (let i = 0; i < fillerBlocks; i += 1) {
    lines.push(
      '            <ECUC-CONTAINER-VALUE>',
      `              <SHORT-NAME>FillerSignal_${String(i).padStart(5, '0')}</SHORT-NAME>`,
      '              <PARAMETER-VALUES>',
      '                <ECUC-NUMERICAL-PARAM-VALUE>',
      `                  <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition</DEFINITION-REF>`,
      `                  <VALUE>${(i * 8) % 64}</VALUE>`,
      '                </ECUC-NUMERICAL-PARAM-VALUE>',
      '              </PARAMETER-VALUES>',
      '            </ECUC-CONTAINER-VALUE>',
    );
  }
  lines.push(
    '          </CONTAINERS>',
    '        </ECUC-MODULE-CONFIGURATION-VALUES>',
    '        <ECUC-MODULE-CONFIGURATION-VALUES>',
    '          <SHORT-NAME>CanIf</SHORT-NAME>',
    '          <CONTAINERS>',
    '            <ECUC-CONTAINER-VALUE>',
    '              <SHORT-NAME>DcdcStatusRxPdu</SHORT-NAME>',
    '              <PARAMETER-VALUES>',
    '                <ECUC-NUMERICAL-PARAM-VALUE>',
    '                  <DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId</DEFINITION-REF>',
    `                  <VALUE>${canId}</VALUE>`,
    '                </ECUC-NUMERICAL-PARAM-VALUE>',
    '              </PARAMETER-VALUES>',
    '            </ECUC-CONTAINER-VALUE>',
    '          </CONTAINERS>',
    '        </ECUC-MODULE-CONFIGURATION-VALUES>',
    '      </ELEMENTS>',
    '    </AR-PACKAGE>',
    '  </AR-PACKAGES>',
    '</AUTOSAR>',
  );
  return `${lines.join('\n')}\n`;
}

function createHarness(callImpl) {
  const store = createWorkbenchStore();
  const stateRef = { current: store.getSnapshot() };
  const patchState = (patch) => {
    stateRef.current = store.patch(patch);
  };
  const field = (key) => (value) => {
    const resolved = typeof value === 'function' ? value(stateRef.current[key]) : value;
    patchState({ [key]: resolved });
  };
  const session = {
    store,
    get state() {
      return stateRef.current;
    },
    stateRef,
    patchState,
    field,
    call: vi.fn(callImpl),
    capabilitiesRef: { current: { fingerprint: 'fp-1', hasWorkspace: true, actions: [] } },
    capabilitiesVersion: { current: 1 },
    epoch: { current: 1 },
    running: { current: false },
    doctorSeq: { current: 0 },
    smokeSeq: { current: 0 },
    draftDoctorSeq: { current: 0 },
    draftSmokeSeq: { current: 0 },
    externalSdkSeq: { current: 0 },
    commFocusSeq: { current: 0 },
    testbenchFocusSeq: { current: 0 },
    ldfPreviewSeq: { current: 0 },
    ldfPickerSeq: { current: 0 },
    liveUdsMeta: { current: null },
    pendingGuard: { current: null },
    pendingReplacement: { current: null },
    changeConfirmation: { current: null },
    catalogDecision: { current: null },
  };
  const { acceptView, refreshProjection } = createProjectProjection(session);
  const { invalidateAfterEdit, markStage } = createStageActions(session);
  const run = createOperationRunner(session, refreshProjection, markStage);
  let delivery;
  const project = createProjectActions(session, {
    invalidateOperation: vi.fn(),
    acceptView,
    refreshProjection,
    run,
    invalidateAfterEdit,
    acceptIntegration: vi.fn(),
    prepareChanges: vi.fn(),
    previewIntegrationSave: () => delivery.previewIntegrationSave(),
    saveProject: () => delivery.saveProject(),
    directSaveIntegration: () => delivery.directSaveIntegration(),
    directSaveProject: () => delivery.directSaveProject(),
  });
  delivery = createDeliveryActions(session, {
    run,
    acceptView,
    markStage,
    continueReplacement: project.continueReplacement,
    unapplied: false,
    acceptIntegration: vi.fn(),
    invalidateAfterEdit,
    applyProject: project.applyProject,
    guardContext: project.guardContext,
    replaceProject: project.replaceProject,
  });

  // Mirrors App.tsx floating-notice priority and useWorkbench.ts notice handlers.
  function selectFloatingNotice() {
    const s = stateRef.current;
    const showingSaveError = Boolean(s.saveErrorNotice);
    const notice = showingSaveError ? s.saveErrorNotice : s.notice;
    const noticeId = showingSaveError
      ? (s.saveErrorNoticeId ?? 'save-error-active')
      : (s.activeNoticeId ?? null);
    const noticeSeq = showingSaveError ? s.saveErrorNoticeSeq : s.activeNoticeSeq;
    const item = noticeId ? s.notifications.find((n) => n.id === noticeId) : undefined;
    return { notice, noticeId, noticeSeq, count: item?.count ?? 1 };
  }

  function collapseActiveNotice() {
    const current = stateRef.current;
    if (!current.notice && !current.activeNoticeId) return;
    patchState({
      notice: null,
      activeNoticeId: null,
      notifications: collapseNotificationItem(current.notifications, current.activeNoticeId),
    });
  }

  function dismissActiveNotice() {
    const current = stateRef.current;
    if (current.saveErrorNotice || current.saveErrorNoticeId) {
      patchState({
        saveErrorNotice: null,
        saveErrorNoticeId: null,
        notice: null,
        activeNoticeId: null,
        notifications: markNotificationReadById(
          current.notifications,
          current.saveErrorNoticeId ?? current.activeNoticeId,
        ),
      });
      return;
    }
    if (!current.notice && !current.activeNoticeId) return;
    patchState({
      notice: null,
      activeNoticeId: null,
      notifications: markNotificationReadById(current.notifications, current.activeNoticeId),
    });
  }

  return {
    session,
    project,
    delivery,
    patchState,
    selectFloatingNotice,
    collapseActiveNotice,
    dismissActiveNotice,
  };
}

function previewController(overrides = {}) {
  return {
    ...initialState(),
    changes: [],
    fieldErrors: {},
    savedValues: null,
    objectSelection: [],
    activeObjectId: null,
    activeFieldId: null,
    busy: null,
    notice: null,
    actionReason: () => '',
    cancelOperation: vi.fn(),
    resolveGuard: vi.fn(),
    cancelChangePreview: vi.fn(),
    applyChanges: vi.fn(),
    applyField: vi.fn(),
    stageChange: vi.fn(),
    discardChanges: vi.fn(),
    setActiveFieldId: vi.fn(),
    selectObject: vi.fn(),
    openDocument: vi.fn(),
    setCommFocus: vi.fn(),
    setProjectPreview: vi.fn(),
    setDbcProjectPreview: vi.fn(),
    confirmProjectPreview: vi.fn(),
    setDbcExportPreview: vi.fn(),
    setDbcExportDirectory: vi.fn(),
    confirmExportDbc: vi.fn(),
    setGenerationPreview: vi.fn(),
    setGenerationPreviewPath: vi.fn(),
    generateEcu: vi.fn(),
    cancelSavePreview: vi.fn(),
    confirmSave: vi.fn(),
    saveIntegration: vi.fn(),
    setPreviewPath: vi.fn(),
    setIntegrationPreviewPath: vi.fn(),
    setApplicationPreview: vi.fn(),
    initializeApplicationPreviewed: vi.fn(),
    ...overrides,
  };
}

describe('Save diff preview real disk-vs-memory diffs, raw change detection, and degraded totals (BUG-04)', () => {
  test('computes real hunks for >1.5MB combined ARXML files with single CAN ID edit and scattered Com+CanIf dual edits', () => {
    const beforeEcuc = buildLargeEcucXml({ canId: 260, firstTimeout: 0 });
    const afterSingleCanId = buildLargeEcucXml({ canId: 292, firstTimeout: 0 });
    const afterDualEdits = buildLargeEcucXml({ canId: 292, firstTimeout: 0.75 });

    // Confirm the fixture genuinely exceeds the legacy combined 1.5MB cap.
    expect(beforeEcuc.length + afterSingleCanId.length).toBeGreaterThan(DEFAULT_DIFF_MAX_CHARS);
    expect(beforeEcuc.length + afterDualEdits.length).toBeGreaterThan(DEFAULT_DIFF_MAX_CHARS);

    const singleDiff = computeFileDiff(beforeEcuc, afterSingleCanId);
    expect(singleDiff.degraded).toBeUndefined();
    expect(singleDiff.additions).toBeGreaterThan(0);
    expect(singleDiff.deletions).toBeGreaterThan(0);
    expect(singleDiff.hunks.length).toBeGreaterThan(0);
    const singleLines = singleDiff.hunks.flatMap((h) => h.rows.map((r) => `${r.kind}:${r.text}`));
    expect(singleLines.some((l) => l.startsWith('del:') && l.includes('260'))).toBe(true);
    expect(singleLines.some((l) => l.startsWith('add:') && l.includes('292'))).toBe(true);

    const dualDiff = computeFileDiff(beforeEcuc, afterDualEdits);
    expect(dualDiff.degraded).toBeUndefined();
    expect(dualDiff.additions).toBe(2);
    expect(dualDiff.deletions).toBe(2);
    expect(dualDiff.hunks).toHaveLength(2);
    const dualLines = dualDiff.hunks.flatMap((h) => h.rows.map((r) => `${r.kind}:${r.text}`));
    expect(dualLines.some((l) => l.startsWith('del:') && l.includes('<VALUE>0</VALUE>'))).toBe(
      true,
    );
    expect(dualLines.some((l) => l.startsWith('add:') && l.includes('<VALUE>0.75</VALUE>'))).toBe(
      true,
    );
    expect(dualLines.some((l) => l.startsWith('del:') && l.includes('<VALUE>260</VALUE>'))).toBe(
      true,
    );
    expect(dualLines.some((l) => l.startsWith('add:') && l.includes('<VALUE>292</VALUE>'))).toBe(
      true,
    );
  });

  test('diffEngine handles X R*50000 Y <-> Y R*50000 X with exact 2 hunks and handles 200,000-segment input without RangeError', () => {
    // 1. Swapped unique boundaries across 50,000 identical repeated lines (> 1.5 MB combined).
    const repeatedLine = '  <PARAMETER-VALUE>REPEATED_CONTEXT_LINE</PARAMETER-VALUE>';
    const middle = new Array(50_000).fill(repeatedLine);
    const beforeSwapped = ['<UNIQUE-START-X/>', ...middle, '<UNIQUE-END-Y/>'].join('\n') + '\n';
    const afterSwapped = ['<UNIQUE-END-Y/>', ...middle, '<UNIQUE-START-X/>'].join('\n') + '\n';
    expect(beforeSwapped.length + afterSwapped.length).toBeGreaterThan(DEFAULT_DIFF_MAX_CHARS);

    const swappedDiff = computeFileDiff(beforeSwapped, afterSwapped);
    expect(swappedDiff.degraded).toBeUndefined();
    expect(swappedDiff.hunks).toHaveLength(2);
    expect(swappedDiff.additions).toBe(2);
    expect(swappedDiff.deletions).toBe(2);
    expect(swappedDiff.hunks[0].rows.find((r) => r.kind === 'del')).toMatchObject({
      oldLine: 1,
      text: '<UNIQUE-START-X/>',
    });
    expect(swappedDiff.hunks[0].rows.find((r) => r.kind === 'add')).toMatchObject({
      newLine: 1,
      text: '<UNIQUE-END-Y/>',
    });
    expect(swappedDiff.hunks[1].rows.find((r) => r.kind === 'del')).toMatchObject({
      oldLine: 50_002,
      text: '<UNIQUE-END-Y/>',
    });
    expect(swappedDiff.hunks[1].rows.find((r) => r.kind === 'add')).toMatchObject({
      newLine: 50_002,
      text: '<UNIQUE-START-X/>',
    });

    // 2. High-segment input (~200,000 alternating segments) must return controlled degradation, never RangeError.
    const segmentCount = 200_000;
    const oldSegs = new Array(segmentCount * 8);
    const newSegs = new Array(segmentCount * 8);
    for (let i = 0; i < segmentCount; i += 1) {
      const base = i * 8;
      oldSegs[base] = 'A';
      newSegs[base] = 'B';
      for (let k = 1; k < 8; k += 1) {
        oldSegs[base + k] = 'R';
        newSegs[base + k] = 'R';
      }
    }
    const oldHugeSegments = `${oldSegs.join('\n')}\n`;
    const newHugeSegments = `${newSegs.join('\n')}\n`;
    let highSegResult;
    expect(() => {
      highSegResult = computeFileDiff(oldHugeSegments, newHugeSegments, 3, {
        maxChars: 100_000,
        timeoutMs: 500,
      });
    }).not.toThrow();
    expect(['size-limit', 'timeout']).toContain(highSegResult.degraded);

    // 3. Deterministic timeout budget check.
    const timedOut = computeFileDiff('<A>1</A>\n', '<A>2</A>\n', 3, { timeoutMs: 0 });
    expect(timedOut.degraded).toBe('timeout');
    expect(timedOut.hunks).toEqual([]);
  });

  test('renders real red/green diffs for large ARXML and excludes zero-diff application.arxml from Changed only and default selection', () => {
    previewLanguage('zh-CN');
    const appXml = '<AUTOSAR><SHORT-NAME>EchoApplication</SHORT-NAME></AUTOSAR>\n';
    const ecucBefore = buildLargeEcucXml({ canId: 260, firstTimeout: 0 });
    const ecucAfter = buildLargeEcucXml({ canId: 292, firstTimeout: 0.75 });
    const extractBefore =
      '<AUTOSAR>\n  <CAN-FRAME-TRIGGERING>\n    <IDENTIFIER>260</IDENTIFIER>\n  </CAN-FRAME-TRIGGERING>\n</AUTOSAR>\n';
    const extractAfter = extractBefore.replace('260', '292');

    const savePreview = {
      revision: 'rev-real-diff',
      files: [
        // Simulate a zero-diff file placed first in the list even if falsely flagged changed.
        { path: '/proj/application.arxml', changed: true, before: appXml, after: appXml },
        { path: '/proj/ecuc.arxml', changed: true, before: ecucBefore, after: ecucAfter },
        { path: '/proj/extract.arxml', changed: true, before: extractBefore, after: extractAfter },
        { path: '/proj/types.arxml', changed: false, before: null, after: null },
      ],
    };

    const view = render(
      React.createElement(PreviewDialogs, {
        controller: previewController({
          savePreview,
          // Stale or zero-diff path must NOT allow application.arxml to occupy default slot.
          previewPath: '/proj/application.arxml',
        }),
      }),
    );

    const dialog = view.getByRole('dialog');
    // Footer counts only files with real content diffs (ecuc + extract = 2).
    expect(dialog.textContent).toContain(translate('workflow.save.changedCount', { count: 2 }));

    const nav = within(dialog).getByRole('navigation', { name: translate('workflow.save.files') });
    const navButtons = within(nav).getAllByRole('button');
    const navNames = navButtons.map((btn) => btn.textContent);
    expect(navNames.some((t) => t.includes('ecuc.arxml'))).toBe(true);
    expect(navNames.some((t) => t.includes('extract.arxml'))).toBe(true);
    expect(navNames.some((t) => t.includes('application.arxml'))).toBe(false);
    expect(navNames.some((t) => t.includes('types.arxml'))).toBe(false);

    // Active selected file is ecuc.arxml with real +2 -2 diff, never +0 -0 / noDiffChanges.
    const activeNav = navButtons.find((btn) => btn.getAttribute('aria-current') === 'true');
    expect(activeNav?.textContent).toContain('ecuc.arxml');
    expect(activeNav?.textContent).toContain('+2');
    expect(activeNav?.textContent).toContain('−2');
    expect(dialog.textContent).not.toContain(translate('workflow.save.noDiffChanges'));
    expect(dialog.textContent).toContain('260');
    expect(dialog.textContent).toContain('292');
    expect(dialog.textContent).toContain('0.75');

    // Exact toolbar shows normal grand total (+3 -3 across ecuc + extract).
    const toolbarStats = within(dialog).getByTestId('git-diff-toolbar-stats');
    expect(toolbarStats.textContent).toContain('+3');
    expect(toolbarStats.textContent).toContain('−3');
    expect(within(dialog).queryByTestId('git-diff-toolbar-degraded')).toBeNull();
    expect(within(dialog).queryByTestId('git-diff-toolbar-partial')).toBeNull();

    // Switching to "All files" shows application.arxml marked Unchanged (never +0 -0).
    fireEvent.click(
      within(dialog).getByRole('button', { name: translate('workflow.save.showChangedOnly') }),
    );
    const allNavButtons = within(nav).getAllByRole('button');
    const appBtn = allNavButtons.find((btn) => btn.textContent.includes('application.arxml'));
    expect(appBtn).toBeTruthy();
    expect(appBtn.textContent).toContain(translate('workflow.save.unchanged'));
    expect(appBtn.textContent).not.toContain('+0');
  });

  test('raw change detection preserves CRLF-only files, empty file add/delete (null <-> ""), mixed saves, and shows explicit empty state when all files are unchanged', async () => {
    previewLanguage('zh-CN');

    const crlfFile = {
      path: '/proj/crlf.arxml',
      changed: true,
      before: 'A\r\nB\r\n',
      after: 'A\nB\n',
    };
    const normalFile = {
      path: '/proj/ecuc.arxml',
      changed: true,
      before: '<V>1</V>\n',
      after: '<V>2</V>\n',
    };
    const emptyAdded = { path: '/proj/new_empty.arxml', changed: true, before: null, after: '' };
    const emptyDeleted = { path: '/proj/old_empty.arxml', changed: true, before: '', after: null };
    const fakeDirty = {
      path: '/proj/same.arxml',
      changed: true,
      before: '<X/>\n',
      after: '<X/>\n',
    };
    const nullNull = { path: '/proj/null.arxml', changed: true, before: null, after: null };

    expect(hasSaveFileContentChange(crlfFile)).toBe(true);
    expect(hasSaveFileContentChange(emptyAdded)).toBe(true);
    expect(hasSaveFileContentChange(emptyDeleted)).toBe(true);
    expect(hasSaveFileContentChange(fakeDirty)).toBe(false);
    expect(hasSaveFileContentChange(nullNull)).toBe(false);

    // 1. Standalone CRLF-only file MUST NOT be skipped by directSaveProject.
    const saveCalls = [];
    const crlfOnlyHarness = createHarness(async (command, args) => {
      if (command === 'preview_save_project') {
        return { revision: 'rev-crlf', files: [crlfFile, fakeDirty] };
      }
      if (command === 'save_project') {
        saveCalls.push(args);
        return {
          workspace: { name: 'CrlfProj', dirty: false, files: [], issues: [] },
          error: null,
        };
      }
      if (command === 'project_projection') {
        return {
          workspaceEpoch: 'e1',
          inputFingerprint: 'fp-1',
          definitionFingerprint: 'def-1',
          projectPath: '/proj/CrlfProj.autra',
          dirty: false,
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          capabilities: [],
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    crlfOnlyHarness.patchState({
      workspace: { name: 'CrlfProj', dirty: true, files: [], issues: [] },
    });
    await act(async () => {
      await crlfOnlyHarness.delivery.directSaveProject();
    });
    expect(saveCalls).toHaveLength(1);
    expect(crlfOnlyHarness.session.state.notice).toEqual({
      tone: 'success',
      text: message('workflow.save.saved', { count: 1 }),
    });

    // 2. Mixed save preview (CRLF-only + normal edit + empty add + empty delete + false-dirty)
    // counts all 4 real writes, enables Confirm Save, and renders accurate non-hunk explanations.
    const mixedFiles = [fakeDirty, crlfFile, normalFile, emptyAdded, emptyDeleted];
    const mixedView = render(
      React.createElement(PreviewDialogs, {
        controller: previewController({
          savePreview: { revision: 'rev-mixed', files: mixedFiles },
          previewPath: '/proj/crlf.arxml',
        }),
      }),
    );
    const mixedDialog = mixedView.getByRole('dialog');
    expect(mixedDialog.textContent).toContain(
      translate('workflow.save.changedCount', { count: 4 }),
    );
    const confirmBtn = within(mixedDialog).getByRole('button', {
      name: translate('action.confirmSave'),
    });
    expect(confirmBtn.disabled).toBe(false);
    expect(within(mixedDialog).getByTestId('git-diff-non-hunk-change').textContent).toContain(
      translate('workflow.save.lineEndingOnly'),
    );
    expect(mixedDialog.textContent).not.toContain(translate('workflow.save.noDiffChanges'));
    expect(within(mixedDialog).getByTestId('git-diff-nav-line-endings').textContent).toBe(
      'CRLF ↔ LF',
    );
    mixedView.unmount();

    // Verify empty added and empty deleted render explicit notices (never noDiffChanges).
    const emptyAddView = render(
      React.createElement(GitDiffViewer, {
        files: [emptyAdded],
        selectedPath: emptyAdded.path,
        onSelectPath: vi.fn(),
      }),
    );
    expect(emptyAddView.getByTestId('git-diff-non-hunk-change').textContent).toBe(
      translate('workflow.save.emptyFileAdded'),
    );
    expect(emptyAddView.container.textContent).not.toContain(
      translate('workflow.save.noDiffChanges'),
    );
    emptyAddView.unmount();

    const emptyDelView = render(
      React.createElement(GitDiffViewer, {
        files: [emptyDeleted],
        selectedPath: emptyDeleted.path,
        onSelectPath: vi.fn(),
      }),
    );
    expect(emptyDelView.getByTestId('git-diff-non-hunk-change').textContent).toBe(
      translate('workflow.save.emptyFileDeleted'),
    );
    expect(emptyDelView.container.textContent).not.toContain(
      translate('workflow.save.noDiffChanges'),
    );
    emptyDelView.unmount();

    // 3. All files fake-dirty/unchanged with changedOnly ON shows explicit empty state instead of silently showing unchanged files.
    const emptyChangedView = render(
      React.createElement(GitDiffViewer, {
        files: [fakeDirty, nullNull],
        selectedPath: fakeDirty.path,
        onSelectPath: vi.fn(),
      }),
    );
    expect(emptyChangedView.getByTestId('git-diff-empty-changed').textContent).toBe(
      translate('workflow.save.noChangedFiles'),
    );
    const stageEmpty = emptyChangedView.getByTestId('git-diff-no-changed-stage');
    expect(stageEmpty.textContent).toContain(translate('workflow.save.noChangedFilesEmpty'));
    expect(emptyChangedView.container.textContent).not.toContain('same.arxml');

    // Clicking "All files" inside the empty stage reveals all files and updates the filter button.
    fireEvent.click(
      within(stageEmpty).getByRole('button', { name: translate('workflow.save.showAllFiles') }),
    );
    expect(emptyChangedView.queryByTestId('git-diff-empty-changed')).toBeNull();
    expect(emptyChangedView.container.textContent).toContain('same.arxml');
  });

  test('toolbar handles all-degraded (no +0 -0), mixed-degraded (explicit partial subtotal), and all-exact stats accurately', () => {
    previewLanguage('zh-CN');
    const hugeBefore = `${'A'.repeat(2_000_000)}\n`;
    const hugeAfter = `${'B'.repeat(2_000_000)}\n`;
    const smallBefore = '<VALUE>1</VALUE>\n';
    const smallAfter = '<VALUE>2</VALUE>\n';

    // 1. All degraded (size-limit): toolbar MUST NOT render +0 or -0.
    const allDegradedSize = render(
      React.createElement(GitDiffViewer, {
        files: [{ path: '/proj/huge.arxml', changed: true, before: hugeBefore, after: hugeAfter }],
        selectedPath: '/proj/huge.arxml',
        onSelectPath: vi.fn(),
      }),
    );
    expect(allDegradedSize.getByTestId('git-diff-degraded').textContent).toBe(
      translate('workflow.save.diffDegradedSize'),
    );
    expect(allDegradedSize.container.textContent).not.toContain(
      translate('workflow.save.noDiffChanges'),
    );
    expect(allDegradedSize.getByTestId('git-diff-nav-degraded').textContent).toBe(
      translate('workflow.save.changed'),
    );
    const sizeToolbarStats = allDegradedSize.getByTestId('git-diff-toolbar-stats');
    expect(sizeToolbarStats.textContent).toContain(
      translate('workflow.save.statsUnavailable', { count: 1 }),
    );
    expect(sizeToolbarStats.textContent).not.toContain('+0');
    expect(sizeToolbarStats.textContent).not.toContain('−0');
    allDegradedSize.unmount();

    // 1b. All degraded (timeout): toolbar MUST NOT render +0 or -0.
    const allDegradedTimeout = render(
      React.createElement(GitDiffViewer, {
        files: [
          { path: '/proj/slow.arxml', changed: true, before: smallBefore, after: smallAfter },
        ],
        selectedPath: '/proj/slow.arxml',
        onSelectPath: vi.fn(),
        diffOptions: { timeoutMs: 0 },
      }),
    );
    expect(allDegradedTimeout.getByTestId('git-diff-degraded').textContent).toBe(
      translate('workflow.save.diffDegradedTimeout'),
    );
    const timeoutToolbarStats = allDegradedTimeout.getByTestId('git-diff-toolbar-stats');
    expect(timeoutToolbarStats.textContent).toContain(
      translate('workflow.save.statsUnavailable', { count: 1 }),
    );
    expect(timeoutToolbarStats.textContent).not.toContain('+0');
    expect(timeoutToolbarStats.textContent).not.toContain('−0');
    allDegradedTimeout.unmount();

    // 2. Mixed degraded (1 degraded + 1 exact +1 -1): toolbar labels partial count scope clearly.
    const mixedDegraded = render(
      React.createElement(GitDiffViewer, {
        files: [
          { path: '/proj/huge.arxml', changed: true, before: hugeBefore, after: hugeAfter },
          { path: '/proj/small.arxml', changed: true, before: smallBefore, after: smallAfter },
        ],
        selectedPath: '/proj/huge.arxml',
        onSelectPath: vi.fn(),
      }),
    );
    const mixedStats = mixedDegraded.getByTestId('git-diff-toolbar-stats');
    expect(mixedDegraded.getByTestId('git-diff-toolbar-partial').textContent).toBe(
      translate('workflow.save.statsPartial', { counted: 1, total: 2 }),
    );
    expect(mixedStats.textContent).toContain('+1');
    expect(mixedStats.textContent).toContain('−1');
    mixedDegraded.unmount();

    // 3. All exact: normal grand total without degraded/partial markers.
    const allExact = render(
      React.createElement(GitDiffViewer, {
        files: [
          { path: '/proj/small.arxml', changed: true, before: smallBefore, after: smallAfter },
        ],
        selectedPath: '/proj/small.arxml',
        onSelectPath: vi.fn(),
      }),
    );
    const exactStats = allExact.getByTestId('git-diff-toolbar-stats');
    expect(exactStats.textContent).toContain('+1');
    expect(exactStats.textContent).toContain('−1');
    expect(allExact.queryByTestId('git-diff-toolbar-degraded')).toBeNull();
    expect(allExact.queryByTestId('git-diff-toolbar-partial')).toBeNull();
  });

  test.each(['zh-CN', 'en'])(
    '%s: external-disk-change degraded views use disk-modified badges and neutral copy without write promises',
    (language) => {
      previewLanguage(language);
      const hugeBefore = `${'A'.repeat(2_000_000)}\n`;
      const hugeAfter = `${'B'.repeat(2_000_000)}\n`;

      const sizeView = render(
        React.createElement(GitDiffViewer, {
          mode: 'external-disk-change',
          files: [
            { path: '/disk/huge.arxml', changed: true, before: hugeBefore, after: hugeAfter },
          ],
          selectedPath: '/disk/huge.arxml',
          onSelectPath: vi.fn(),
        }),
      );
      expect(sizeView.getByTestId('git-diff-nav-degraded').textContent).toBe(
        translate('workflow.externalDiff.modified'),
      );
      expect(sizeView.getByTestId('git-diff-nav-degraded').textContent).not.toBe(
        translate('workflow.save.changed'),
      );
      const sizeText = sizeView.getByTestId('git-diff-degraded').textContent;
      expect(sizeText).toBe(translate('workflow.save.diffDegradedSize'));
      expect(sizeText).not.toMatch(/单屏|确认保存|写入|confirming save|will still write/i);
      sizeView.unmount();

      const timeoutView = render(
        React.createElement(GitDiffViewer, {
          mode: 'external-disk-change',
          files: [
            { path: '/disk/slow.arxml', changed: true, before: '<A>1</A>\n', after: '<A>2</A>\n' },
          ],
          selectedPath: '/disk/slow.arxml',
          onSelectPath: vi.fn(),
          diffOptions: { timeoutMs: 0 },
        }),
      );
      expect(timeoutView.getByTestId('git-diff-nav-degraded').textContent).toBe(
        translate('workflow.externalDiff.modified'),
      );
      const timeoutText = timeoutView.getByTestId('git-diff-degraded').textContent;
      expect(timeoutText).toBe(translate('workflow.save.diffDegradedTimeout'));
      expect(timeoutText).not.toMatch(/单屏|确认保存|写入|confirming save|will still write/i);
    },
  );
});

describe('Dirty close project vs switch project confirmation copy (BUG-20①)', () => {
  test.each(['zh-CN', 'en'])(
    '%s: close project shows Close project title, close button labels, and single unsaved risk notice while switch project keeps switch copy',
    async (language) => {
      previewLanguage(language);
      const { session, project, patchState } = createHarness(async () => ({}));
      patchState({ workspace: { name: 'EvVcu', dirty: true, files: [], issues: [] } });

      // Trigger close project (startProject) on dirty workspace.
      await act(async () => {
        await project.startProject();
      });
      expect(session.state.guard?.kind).toBe('project');
      expect(session.state.guard?.intent).toBe('close');

      const closeView = render(
        React.createElement(PreviewDialogs, {
          controller: previewController({
            workspace: session.state.workspace,
            guard: session.state.guard,
          }),
        }),
      );
      const closeDialog = closeView.getByRole('alertdialog');
      const closeHeading = within(closeDialog).getByRole('heading');
      expect(closeHeading.textContent).toBe(translate('action.closeProject'));
      expect(closeHeading.textContent).not.toBe(translate('activity.switchProject'));

      // Single risk paragraph with zero repeated unsaved warning.
      const closeParagraphs = [...closeDialog.querySelectorAll('p')].map((p) => p.textContent);
      expect(closeParagraphs).toEqual([translate('workflow.guard.closeUnsavedRisk')]);

      // Close-specific buttons.
      expect(
        within(closeDialog).getByRole('button', { name: translate('action.discardClose') }),
      ).toBeTruthy();
      expect(
        within(closeDialog).getByRole('button', { name: translate('action.saveClose') }),
      ).toBeTruthy();
      closeView.unmount();

      // Compare against switch project dialog.
      const switchView = render(
        React.createElement(PreviewDialogs, {
          controller: previewController({
            workspace: session.state.workspace,
            guard: { kind: 'project', title: message('activity.switchProject') },
          }),
        }),
      );
      const switchDialog = switchView.getByRole('alertdialog');
      expect(within(switchDialog).getByRole('heading').textContent).toBe(
        translate('activity.switchProject'),
      );
      const switchParagraphs = [...switchDialog.querySelectorAll('p')].map((p) => p.textContent);
      expect(switchParagraphs).toEqual([translate('workflow.guard.switchUnsavedRisk')]);
      expect(
        within(switchDialog).getByRole('button', { name: translate('action.discardContinue') }),
      ).toBeTruthy();
      expect(
        within(switchDialog).getByRole('button', { name: translate('action.saveContinue') }),
      ).toBeTruthy();
    },
  );
});

describe('Read-only save failure project-scoped persistent lifecycle, replacement cleanup, and integration consistency (BUG-20②)', () => {
  test('save failure stays visible across projection failures, validation, re-preview, and retries; clears on manual dismiss, clean re-save, or project switch', async () => {
    vi.useFakeTimers();
    previewLanguage('zh-CN');

    let writable = false;
    let projectionShouldFail = true;
    const permissionError = 'Permission denied (os error 13)';
    const savePreview = {
      revision: 'rev-ro-1',
      files: [
        {
          path: '/readonly-copy/ecuc.arxml',
          changed: true,
          before: '<VALUE>260</VALUE>\n',
          after: '<VALUE>292</VALUE>\n',
        },
      ],
    };

    const harness = createHarness(async (command) => {
      if (command === 'preview_save_project' || command === 'preview_integration_save') {
        return savePreview;
      }
      if (command === 'save_project' || command === 'save_integration') {
        return writable
          ? {
              workspace: {
                name: 'RoCopy',
                dirty: false,
                integrationCandidate: true,
                files: [],
                issues: [],
              },
              error: null,
            }
          : {
              workspace: {
                name: 'RoCopy',
                dirty: true,
                integrationCandidate: true,
                files: [],
                issues: [],
              },
              error: permissionError,
            };
      }
      if (command === 'validate_project') {
        return {
          name: 'RoCopy',
          dirty: !writable,
          integrationCandidate: true,
          files: [],
          issues: [],
        };
      }
      if (command === 'project_projection') {
        if (projectionShouldFail) throw new Error('projection refresh failed');
        return {
          workspaceEpoch: 'e1',
          inputFingerprint: 'fp-1',
          definitionFingerprint: 'def-1',
          projectPath: '/readonly-copy/RoCopy.autra',
          dirty: !writable,
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          capabilities: [],
        };
      }
      if (command === 'close_project') {
        return null;
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    const {
      session,
      project,
      delivery,
      patchState,
      selectFloatingNotice,
      collapseActiveNotice,
      dismissActiveNotice,
    } = harness;

    patchState({
      workspace: { name: 'RoCopy', dirty: true, integrationCandidate: true, files: [], issues: [] },
    });

    // 1. Trigger Ctrl+S on read-only copy -> fails with Permission denied AND projection fails immediately after.
    await act(async () => {
      await delivery.directSaveIntegration();
    });

    expect(session.state.workspace?.dirty).toBe(true);
    expect(session.state.stages.save.state).toBe('failed');
    expect(session.state.saveErrorNotice?.tone).toBe('error');
    expect(session.state.saveErrorNotice?.persistent).toBe(true);
    expect(String(session.state.saveErrorNotice?.text)).toContain('Permission denied');
    // Projection error was recorded in transient notice, NEVER overwriting saveErrorNotice.
    expect(session.state.notice?.tone).toBe('error');
    expect(selectFloatingNotice().notice).toBe(session.state.saveErrorNotice);

    // 2. Render toast and verify it NEVER auto-collapses after 60s.
    const renderToast = () => {
      const current = selectFloatingNotice();
      return current.notice
        ? React.createElement(WorkspaceNoticeToast, {
            notice: current.notice,
            noticeId: current.noticeId,
            noticeSeq: current.noticeSeq,
            count: current.count,
            onCollapse: current.notice.persistent ? undefined : collapseActiveNotice,
            onDismiss: dismissActiveNotice,
          })
        : null;
    };

    const toastView = render(renderToast());
    const toast = toastView.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-persistent')).toBe('true');
    expect(toast.textContent).toContain('Permission denied (os error 13)');
    expect(toastView.queryByTestId('notice-toast-progress')).toBeNull();
    expect(toastView.queryByTestId('notice-toast-collapse')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    toastView.rerender(renderToast());
    expect(toastView.getByTestId('workspace-notice-toast').textContent).toContain(
      'Permission denied (os error 13)',
    );

    // 3. Subsequent "Validate" and re-preview must NOT clear or hide the unresolved save failure.
    projectionShouldFail = false;
    await act(async () => {
      delivery.validateProject();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(session.state.saveErrorNotice?.persistent).toBe(true);
    expect(selectFloatingNotice().notice).toBe(session.state.saveErrorNotice);
    toastView.rerender(renderToast());
    expect(toastView.getByTestId('workspace-notice-toast').textContent).toContain(
      'Permission denied (os error 13)',
    );

    await act(async () => {
      delivery.previewIntegrationSave();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(session.state.integrationPreview).not.toBeNull();
    expect(session.state.saveErrorNotice?.persistent).toBe(true);
    act(() => {
      project.cancelSavePreview();
    });
    expect(session.state.saveErrorNotice?.persistent).toBe(true);
    expect(selectFloatingNotice().notice).toBe(session.state.saveErrorNotice);

    // 4. Retrying save while still read-only keeps persistent save error visible.
    await act(async () => {
      await delivery.directSaveIntegration();
    });
    expect(session.state.saveErrorNotice?.persistent).toBe(true);
    toastView.rerender(renderToast());
    expect(toastView.getByTestId('workspace-notice-toast').textContent).toContain(
      'Permission denied (os error 13)',
    );

    // 5. Explicit manual dismiss clears the persistent save failure.
    fireEvent.click(
      within(toastView.getByTestId('workspace-notice-toast')).getByRole('button', {
        name: translate('editor.dialog.dismiss'),
      }),
    );
    expect(session.state.saveErrorNotice).toBeNull();
    toastView.rerender(renderToast());
    expect(toastView.queryByTestId('workspace-notice-toast')).toBeNull();

    // 6. Trigger save failure again -> restore write permission and re-save -> clears failure & restores normal auto-collapse timer.
    await act(async () => {
      await delivery.directSaveIntegration();
    });
    expect(session.state.saveErrorNotice?.persistent).toBe(true);

    writable = true;
    await act(async () => {
      await delivery.directSaveIntegration();
    });
    expect(session.state.workspace?.dirty).toBe(false);
    expect(session.state.stages.save.state).toBe('done');
    expect(session.state.saveErrorNotice).toBeNull();
    expect(session.state.notice?.tone).toBe('success');
    expect(session.state.notice?.persistent).toBeUndefined();

    toastView.rerender(renderToast());
    const okToast = toastView.getByTestId('workspace-notice-toast');
    expect(okToast.getAttribute('data-persistent')).toBeNull();
    expect(toastView.getByTestId('notice-toast-progress')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(NOTICE_AUTO_COLLAPSE_MS.success + 50);
    });
    expect(session.state.notice).toBeNull();
    expect(session.state.activeNoticeId).toBeNull();

    // 7. Switching to another project or closing the project clears any unresolved save error (zero cross-project leak).
    writable = false;
    await act(async () => {
      await delivery.directSaveIntegration();
    });
    expect(session.state.saveErrorNotice?.persistent).toBe(true);

    act(() => {
      patchState({
        workspace: { name: 'OtherProject', dirty: false, files: [], issues: [] },
        projection: {
          workspaceEpoch: 'e2',
          inputFingerprint: 'fp-2',
          definitionFingerprint: 'def-2',
          projectPath: '/other/OtherProject.autra',
          dirty: false,
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          capabilities: [],
        },
      });
    });
    expect(session.state.saveErrorNotice).toBeNull();
    expect(session.state.saveErrorNoticeId).toBeNull();

    // Also verify closing the current project clears saveErrorNotice.
    act(() => {
      patchState({
        workspace: {
          name: 'RoCopy',
          dirty: true,
          integrationCandidate: true,
          files: [],
          issues: [],
        },
        projection: {
          workspaceEpoch: 'e1',
          inputFingerprint: 'fp-1',
          definitionFingerprint: 'def-1',
          projectPath: '/readonly-copy/RoCopy.autra',
          dirty: true,
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          capabilities: [],
        },
      });
    });
    await act(async () => {
      await delivery.directSaveIntegration();
    });
    expect(session.state.saveErrorNotice?.persistent).toBe(true);
    act(() => {
      patchState({ workspace: null });
    });
    expect(session.state.saveErrorNotice).toBeNull();
  });

  test('non-integration save failure, thrown save error, and dirty integration save without error text all keep stage/notice/integrationNotice consistent', async () => {
    previewLanguage('en');
    let mode = 'outcome-error';
    const savePreview = {
      revision: 'rev-ro-2',
      files: [
        {
          path: '/ro/ecuc.arxml',
          changed: true,
          before: '<VALUE>1</VALUE>\n',
          after: '<VALUE>2</VALUE>\n',
        },
      ],
    };

    const { session, delivery, patchState } = createHarness(async (command) => {
      if (command === 'preview_save_project' || command === 'preview_integration_save') {
        return savePreview;
      }
      if (command === 'save_project') {
        if (mode === 'throw') throw new Error('Permission denied (os error 13)');
        if (mode === 'outcome-error') {
          return {
            workspace: {
              name: 'RoPlain',
              dirty: true,
              integrationCandidate: false,
              files: [],
              issues: [],
            },
            error: 'Permission denied (os error 13)',
          };
        }
        return {
          workspace: {
            name: 'RoPlain',
            dirty: false,
            integrationCandidate: false,
            files: [],
            issues: [],
          },
          error: null,
        };
      }
      if (command === 'save_integration') {
        return {
          workspace: {
            name: 'RoPlain',
            dirty: true,
            integrationCandidate: true,
            files: [],
            issues: [],
          },
          error: null,
        };
      }
      if (command === 'project_projection') {
        return {
          workspaceEpoch: 'e1',
          inputFingerprint: 'fp-1',
          definitionFingerprint: 'def-1',
          projectPath: '/ro/RoPlain.autra',
          dirty: mode !== 'ok',
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          capabilities: [],
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    patchState({
      workspace: {
        name: 'RoPlain',
        dirty: true,
        integrationCandidate: false,
        files: [],
        issues: [],
      },
    });

    await act(async () => {
      await delivery.directSaveProject();
    });
    expect(session.state.workspace?.dirty).toBe(true);
    expect(session.state.saveErrorNotice?.tone).toBe('error');
    expect(session.state.saveErrorNotice?.persistent).toBe(true);

    mode = 'throw';
    await act(async () => {
      await delivery.directSaveProject();
    });
    expect(session.state.saveErrorNotice?.tone).toBe('error');
    expect(session.state.saveErrorNotice?.persistent).toBe(true);

    mode = 'ok';
    await act(async () => {
      await delivery.directSaveProject();
    });
    expect(session.state.workspace?.dirty).toBe(false);
    expect(session.state.saveErrorNotice).toBeNull();
    expect(session.state.notice?.tone).toBe('success');
    expect(session.state.notice?.persistent).toBeUndefined();

    // P2-6: integration save returning { error: null, workspace.dirty: true } must fail consistently
    // and NEVER set integrationNotice to savedNotGenerated.
    patchState({
      workspace: {
        name: 'RoPlain',
        dirty: true,
        integrationCandidate: true,
        files: [],
        issues: [],
      },
      integrationSavePending: true,
    });
    await act(async () => {
      await delivery.directSaveIntegration();
    });
    expect(session.state.stages.save.state).toBe('failed');
    expect(session.state.integrationSavePending).toBe(true);
    expect(session.state.integrationNotice).toEqual(message('workflow.error.saveIncomplete'));
    expect(session.state.integrationNotice).not.toEqual(
      message('workflow.integration.savedNotGenerated'),
    );
    expect(session.state.saveErrorNotice).toEqual({
      tone: 'error',
      text: message('workflow.error.saveIncomplete'),
      persistent: true,
    });
  });

  test('failed "Save & Close" clears pendingReplacement and savingForReplacement so a later Ctrl+S does not unexpectedly close the project (P2-4)', async () => {
    previewLanguage('zh-CN');
    let writable = false;
    let closeCalls = 0;
    const savePreview = {
      revision: 'rev-close-fail',
      files: [
        {
          path: '/proj/ecuc.arxml',
          changed: true,
          before: '<VALUE>260</VALUE>\n',
          after: '<VALUE>292</VALUE>\n',
        },
      ],
    };

    const { session, project, delivery, patchState } = createHarness(async (command) => {
      if (command === 'preview_save_project' || command === 'preview_integration_save') {
        return savePreview;
      }
      if (command === 'save_project' || command === 'save_integration') {
        return writable
          ? {
              workspace: {
                name: 'CloseFailProj',
                dirty: false,
                integrationCandidate: true,
                files: [],
                issues: [],
              },
              error: null,
            }
          : {
              workspace: {
                name: 'CloseFailProj',
                dirty: true,
                integrationCandidate: true,
                files: [],
                issues: [],
              },
              error: 'Permission denied (os error 13)',
            };
      }
      if (command === 'close_project') {
        closeCalls += 1;
        return null;
      }
      if (command === 'project_projection') {
        return {
          workspaceEpoch: 'e1',
          inputFingerprint: 'fp-1',
          definitionFingerprint: 'def-1',
          projectPath: '/proj/CloseFailProj.autra',
          dirty: !writable,
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          capabilities: [],
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    patchState({
      workspace: {
        name: 'CloseFailProj',
        dirty: true,
        integrationCandidate: true,
        files: [],
        issues: [],
      },
    });

    // 1. User clicks Close project on dirty workspace -> chooses "Save & Close".
    await act(async () => {
      await project.startProject();
    });
    expect(session.state.guard?.intent).toBe('close');

    await act(async () => {
      await project.resolveGuard('apply');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(session.state.savingForReplacement).toBe(true);
    expect(session.pendingReplacement.current).not.toBeNull();
    expect(session.state.integrationPreview).not.toBeNull();

    // 2. Confirm preview save -> fails with Permission denied (still dirty).
    await act(async () => {
      delivery.saveIntegration();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(session.state.integrationPreview).toBeNull();
    expect(session.state.savingForReplacement).toBe(false);
    expect(session.state.replacementReady).toBe(false);
    expect(session.pendingReplacement.current).toBeNull();
    expect(closeCalls).toBe(0);

    // 3. User restores write permissions and presses ordinary Ctrl+S -> saves cleanly WITHOUT closing the project.
    writable = true;
    await act(async () => {
      await delivery.directSaveIntegration();
    });
    // Simulate useWorkbenchSession's replacementReady effect if it were mistakenly triggered.
    if (session.state.replacementReady && session.pendingReplacement.current) {
      await session.pendingReplacement.current();
    }
    expect(session.state.workspace?.dirty).toBe(false);
    expect(session.state.replacementReady).toBe(false);
    expect(session.pendingReplacement.current).toBeNull();
    expect(closeCalls).toBe(0);
    expect(session.state.workspace?.name).toBe('CloseFailProj');
  });
});

function setupMockWorkbenchApp({ integrationCandidate, onSave }) {
  localStorage.setItem('autra.language', 'zh-CN');
  previewLanguage('zh-CN');

  let hasWorkspace = false;
  let dirty = true;
  let seq = 0;

  const currentCaps = () =>
    mockCapabilities({
      fingerprint: `fp-${seq}`,
      definitionFingerprint: 'def-1',
      language: 'zh-CN',
      hasWorkspace,
      recentProjects: [
        {
          kind: 'manifest',
          name: 'RoEcu',
          path: '/proj/RoEcu/project.autra',
          paths: [],
        },
      ],
    });

  const makeWorkspace = () => ({
    name: 'RoEcu',
    release: 'R24-11',
    dirty,
    integrationCandidate,
    applicationInitialized: true,
    memberProject: true,
    files: ['/proj/RoEcu/ecuc.arxml'],
    objects: [],
    issues: [],
  });

  const reply = (value, reqFp) => ({
    value,
    inputFingerprint: reqFp,
    capabilities: currentCaps(),
  });

  nativeMock.invoke.mockImplementation(async (command, payload = {}) => {
    const reqFp = payload.fingerprint ?? currentCaps().fingerprint;
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project' || command === 'open_project') {
      hasWorkspace = true;
      seq += 1;
      return reply(makeWorkspace(), reqFp);
    }
    if (command === 'project_projection') {
      return reply(
        {
          workspaceEpoch: 'e1',
          inputFingerprint: currentCaps().fingerprint,
          definitionFingerprint: 'def-1',
          projectPath: '/proj/RoEcu/project.autra',
          release: 'R24-11',
          profile: 'singlecore-ecu-v1',
          dirty,
          sources: [
            {
              sourceId: 'src-ecuc',
              path: '/proj/RoEcu/ecuc.arxml',
              kind: 'ecuc',
              editable: true,
            },
          ],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          issues: [],
          capabilities: [],
          extensionDefinitions: [],
          acceptedExtensionDefinitions: [],
        },
        reqFp,
      );
    }
    if (command === 'inspect_integration') {
      return reply(
        {
          description: null,
          diagnostics: [],
          hostVerification: { applicable: false, summary: 'N/A' },
        },
        reqFp,
      );
    }
    if (command === 'testbench_status') {
      return reply(
        {
          state: 'stopped',
          freshness: 'not_built',
          epochMs: 0,
          activeSession: 1,
          canTraces: [],
          udsTraces: [],
        },
        reqFp,
      );
    }
    if (command === 'preview_save_project' || command === 'preview_integration_save') {
      return reply(
        {
          revision: `rev-${seq}`,
          files: [
            {
              path: '/proj/RoEcu/ecuc.arxml',
              changed: dirty,
              before: '<VALUE>260</VALUE>\n',
              after: '<VALUE>292</VALUE>\n',
            },
          ],
        },
        reqFp,
      );
    }
    if (command === 'save_project' || command === 'save_integration') {
      const outcome = await onSave({
        command,
        payload,
        setDirty: (next) => {
          dirty = next;
          seq += 1;
        },
        makeWorkspace,
      });
      return reply(outcome, reqFp);
    }
    return reply(null, reqFp);
  });

  return {
    getDirty: () => dirty,
    setDirty: (next) => {
      dirty = next;
    },
  };
}

async function openMockAppForSaveTests(options) {
  const backend = setupMockWorkbenchApp(options);
  const view = render(React.createElement(App));
  await waitFor(() => expect(view.getByText('RoEcu')).toBeTruthy());
  await act(async () => {
    fireEvent.click(view.getByText('RoEcu').closest('button'));
  });
  await waitFor(() => expect(view.getByTestId('breadcrumb-bar')).toBeTruthy());
  return { view, backend };
}

describe('Save error visibility in open save preview dialogs and project-entry tab (R3)', () => {
  test.each([
    {
      label: 'standard save preview (save_project)',
      integrationCandidate: false,
      expectedCommand: 'save_project',
      rejectMessage: 'Preview revision stale: external edit detected',
    },
    {
      label: 'integration save preview (save_integration)',
      integrationCandidate: true,
      expectedCommand: 'save_integration',
      rejectMessage: 'Integration preview revision expired',
    },
  ])(
    '$label: IPC rejection inside open dialog renders error inside role="dialog", keeps dirty state, persists after close, hides stale error on reopen, and clears on clean re-save',
    async ({ integrationCandidate, expectedCommand, rejectMessage }) => {
      let saveMode = 'direct-error';
      const saveCommands = [];
      const { view, backend } = await openMockAppForSaveTests({
        integrationCandidate,
        onSave: async ({ command, setDirty, makeWorkspace }) => {
          saveCommands.push(command);
          if (saveMode === 'direct-error') {
            return { workspace: makeWorkspace(), error: 'Initial read-only error' };
          }
          if (saveMode === 'reject') {
            throw new Error(rejectMessage);
          }
          setDirty(false);
          return { workspace: makeWorkspace(), error: null };
        },
      });

      // 1. Create a pre-existing project-level saveErrorNotice via Ctrl+S.
      fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
      await waitFor(() => {
        const toast = view.getByTestId('workspace-notice-toast');
        expect(toast.getAttribute('data-persistent')).toBe('true');
        expect(toast.textContent).toContain('Initial read-only error');
      });

      // 2. Opening save preview (Ctrl+Shift+S) MUST NOT show the older saveErrorNotice inside the dialog.
      fireEvent.keyDown(document.body, { key: 'S', code: 'KeyS', ctrlKey: true, shiftKey: true });
      const dialog = await waitFor(() => {
        const el = document.querySelector('[role="dialog"]');
        expect(el).toBeTruthy();
        return el;
      });
      expect(dialog.textContent).toContain(translate('workflow.save.title'));
      expect(dialog.textContent).not.toContain('Initial read-only error');

      // 3. Clicking "Confirm save" inside the open dialog when IPC rejects surfaces the error inside role="dialog"
      // without closing the dialog and preserves dirty state.
      saveMode = 'reject';
      fireEvent.click(
        within(dialog).getByRole('button', { name: translate('action.confirmSave') }),
      );
      await waitFor(() => {
        const openDialog = document.querySelector('[role="dialog"]');
        expect(openDialog).toBeTruthy();
        expect(openDialog.textContent).toContain(rejectMessage);
      });
      expect(backend.getDirty()).toBe(true);
      expect(saveCommands).toContain(expectedCommand);

      // 4. Closing the preview dialog keeps the project-scoped saveErrorNotice persistently visible.
      fireEvent.click(
        within(document.querySelector('[role="dialog"]')).getByRole('button', {
          name: translate('action.cancel'),
        }),
      );
      await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
      const persistedToast = await waitFor(() => view.getByTestId('workspace-notice-toast'));
      expect(persistedToast.getAttribute('data-persistent')).toBe('true');
      expect(persistedToast.textContent).toContain(rejectMessage);

      // 5. Re-opening save preview must NOT mis-display the earlier failure before user clicks Confirm save.
      fireEvent.keyDown(document.body, { key: 'S', code: 'KeyS', ctrlKey: true, shiftKey: true });
      const reopenedDialog = await waitFor(() => {
        const el = document.querySelector('[role="dialog"]');
        expect(el).toBeTruthy();
        return el;
      });
      expect(reopenedDialog.textContent).not.toContain(rejectMessage);

      // 6. Confirming save after resolving the cause clears the error and shows a non-persistent success toast.
      saveMode = 'ok';
      fireEvent.click(
        within(reopenedDialog).getByRole('button', { name: translate('action.confirmSave') }),
      );
      await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
      await waitFor(() => {
        const okToast = view.getByTestId('workspace-notice-toast');
        expect(okToast.getAttribute('data-tone')).toBe('success');
        expect(okToast.getAttribute('data-persistent')).toBeNull();
        expect(okToast.textContent).toContain(translate('workflow.save.saved', { count: 1 }));
      });
      expect(backend.getDirty()).toBe(false);
    },
  );

  test('project-entry tab with an open dirty workspace surfaces Ctrl+S permission failure via persistent floating toast, supports manual dismiss, and clears on clean re-save', async () => {
    let writable = false;
    const permissionError = 'Permission denied (os error 13)';
    const { view, backend } = await openMockAppForSaveTests({
      integrationCandidate: true,
      onSave: async ({ setDirty, makeWorkspace }) => {
        if (!writable) {
          return { workspace: makeWorkspace(), error: permissionError };
        }
        setDirty(false);
        return { workspace: makeWorkspace(), error: null };
      },
    });

    // 1. Open project-entry tab via Ctrl+N while keeping the dirty workspace open (startSurface === true, workspace !== null).
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN', ctrlKey: true });
    await waitFor(() => {
      const selectedTabs = [
        ...view.container.querySelectorAll('[role="tab"][aria-selected="true"]'),
      ];
      expect(
        selectedTabs.some((tab) =>
          tab.textContent?.includes(translate('shell.document.project-entry')),
        ),
      ).toBe(true);
    });

    // 2. Press Ctrl+S on project-entry tab -> read-only save failure renders visible persistent floating toast.
    fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
    const toast = await waitFor(() => view.getByTestId('workspace-notice-toast'));
    expect(toast.getAttribute('data-persistent')).toBe('true');
    expect(toast.textContent).toContain(permissionError);
    expect(backend.getDirty()).toBe(true);

    // 3. Manual dismiss clears the persistent toast on project-entry tab.
    fireEvent.click(
      within(toast).getByRole('button', { name: translate('editor.dialog.dismiss') }),
    );
    await waitFor(() => expect(view.queryByTestId('workspace-notice-toast')).toBeNull());

    // 4. Trigger Ctrl+S failure again, then restore write permission and re-save -> clears persistent error and dirty state.
    fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
    await waitFor(() => {
      expect(view.getByTestId('workspace-notice-toast').textContent).toContain(permissionError);
    });

    writable = true;
    fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
    await waitFor(() => {
      expect(backend.getDirty()).toBe(false);
      expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    });
  });
});
