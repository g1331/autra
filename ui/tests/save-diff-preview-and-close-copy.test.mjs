// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { message, previewLanguage, translate } from '../src/i18n';
import { computeFileDiff, DEFAULT_DIFF_MAX_CHARS } from '../src/features/delivery/diffEngine';
import { GitDiffViewer } from '../src/features/delivery/GitDiffViewer';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { createOperationRunner } from '../src/app/operationRunner';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { createProjectActions } from '../src/features/project/projectActions';
import { createProjectProjection } from '../src/features/project/projection';
import { createStageActions } from '../src/features/delivery/stageActions';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { initialState } from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  const project = createProjectActions(session, {
    invalidateOperation: vi.fn(),
    acceptView,
    refreshProjection,
    run,
    invalidateAfterEdit,
    acceptIntegration: vi.fn(),
    prepareChanges: vi.fn(),
    previewIntegrationSave: vi.fn(),
    saveProject: vi.fn(),
    directSaveIntegration: vi.fn(),
    directSaveProject: vi.fn(),
  });
  const delivery = createDeliveryActions(session, {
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
  return { session, project, delivery, patchState };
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

describe('Save diff preview real disk-vs-memory diffs and zero-diff filtering (BUG-04)', () => {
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

  test('GitDiffViewer renders honest degraded notice instead of +0 -0 / noDiffChanges when a massive diff exceeds budget', () => {
    previewLanguage('zh-CN');
    const hugeBefore = `${'A'.repeat(2_000_000)}\n`;
    const hugeAfter = `${'B'.repeat(2_000_000)}\n`;

    const view = render(
      React.createElement(GitDiffViewer, {
        files: [{ path: '/proj/huge.arxml', changed: true, before: hugeBefore, after: hugeAfter }],
        selectedPath: '/proj/huge.arxml',
        onSelectPath: vi.fn(),
      }),
    );

    expect(view.getByTestId('git-diff-degraded').textContent).toContain(
      translate('workflow.save.diffDegradedSize'),
    );
    expect(view.container.textContent).not.toContain(translate('workflow.save.noDiffChanges'));
    expect(view.getByTestId('git-diff-nav-degraded').textContent).toBe(
      translate('workflow.save.changed'),
    );
  });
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

describe('Read-only save failure persistent lifecycle and re-save recovery (BUG-20②)', () => {
  test('read-only save failure preserves dirty state and stays visible past auto-collapse timers until manual dismiss or successful re-save', async () => {
    vi.useFakeTimers();
    previewLanguage('zh-CN');

    let writable = false;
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

    const { session, delivery, patchState } = createHarness(async (command) => {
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
      if (command === 'project_projection') {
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
      throw new Error(`Unexpected command: ${command}`);
    });

    patchState({
      workspace: { name: 'RoCopy', dirty: true, integrationCandidate: true, files: [], issues: [] },
    });

    // 1. Trigger Ctrl+S on read-only copy -> fails with Permission denied.
    await act(async () => {
      await delivery.directSaveIntegration();
    });

    expect(session.state.workspace?.dirty).toBe(true);
    expect(session.state.stages.save.state).toBe('failed');
    expect(session.state.notice?.tone).toBe('error');
    expect(session.state.notice?.persistent).toBe(true);
    expect(String(session.state.notice?.text)).toContain('Permission denied');

    // 2. Render WorkspaceNoticeToast and verify it NEVER auto-collapses after 60s.
    const onCollapse = vi.fn();
    const onDismiss = vi.fn();
    const toastView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: session.state.notice,
        noticeId: 'notif-save-fail',
        noticeSeq: 1,
        onCollapse,
        onDismiss,
      }),
    );

    const toast = toastView.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-persistent')).toBe('true');
    expect(toast.textContent).toContain('Permission denied (os error 13)');
    expect(toastView.queryByTestId('notice-toast-progress')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onCollapse).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();

    // 3. Restore write permission and re-save -> clears failure notice and returns to saved state.
    writable = true;
    await act(async () => {
      await delivery.directSaveIntegration();
    });

    expect(session.state.workspace?.dirty).toBe(false);
    expect(session.state.stages.save.state).toBe('done');
    expect(session.state.notice?.tone).toBe('success');
    expect(session.state.notice?.persistent).toBeUndefined();

    // Re-rendering toast with the new success notice restores normal auto-collapse behavior.
    toastView.rerender(
      React.createElement(WorkspaceNoticeToast, {
        notice: session.state.notice,
        noticeId: 'notif-save-ok',
        noticeSeq: 2,
        onCollapse,
        onDismiss,
      }),
    );
    expect(
      toastView.getByTestId('workspace-notice-toast').getAttribute('data-persistent'),
    ).toBeNull();
    expect(toastView.getByTestId('notice-toast-progress')).toBeTruthy();
  });

  test('non-integration project save failure and thrown save errors also set persistent: true until successful re-save', async () => {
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
      if (command === 'preview_save_project') return savePreview;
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
    expect(session.state.notice?.tone).toBe('error');
    expect(session.state.notice?.persistent).toBe(true);

    mode = 'throw';
    await act(async () => {
      await delivery.directSaveProject();
    });
    expect(session.state.notice?.tone).toBe('error');
    expect(session.state.notice?.persistent).toBe(true);

    mode = 'ok';
    await act(async () => {
      await delivery.directSaveProject();
    });
    expect(session.state.workspace?.dirty).toBe(false);
    expect(session.state.notice?.tone).toBe('success');
    expect(session.state.notice?.persistent).toBeUndefined();
  });
});
