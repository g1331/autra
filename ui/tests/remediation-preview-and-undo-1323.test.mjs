// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { message, previewLanguage, translate } from '../src/i18n';
import App from '../src/app/App';
import { ProblemsTable } from '../src/app/Problems';
import { renderRemediationPreview } from '../src/features/editing/RemediationPreviewDialog';
import {
  SKIP_REASON_LABEL_KEYS,
  collectBatchAutoSafeSelections,
  summarizeDiagnosticRemediations,
} from '../src/features/editing/remediationPreview';
import { createBatchEditing } from '../src/features/editing/batchEditing';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import {
  initialState,
  mockCapabilities,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  setTitle: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: native.setTitle,
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= vi.fn();

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
});

function makeField(fieldId, extra = {}) {
  return {
    fieldId,
    objectId: 'obj-can',
    definitionId: `/AUTOSAR/EcucDefs/Can/CanGeneral/${fieldId}`,
    description: null,
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
    kind: 'integer',
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    unit: null,
    minimum: '0',
    maximum: '100',
    enumeration: [],
    defaultValue: { kind: 'integer', lexeme: '10' },
    defaultOrigin: 'definition',
    referenceDestinations: [],
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'integer', lexeme: '250' } },
    reference: null,
    linkedEdit: null,
    provenance: { kind: 'userExplicit' },
    lock: null,
    ...extra,
  };
}

function makeDiagnosticFixtures() {
  const autoSafeDiag = {
    diagnosticId: 'diag-auto-1',
    remediations: [
      {
        actionId: 'act-clamp-timeout',
        kind: 'autoSafe',
        preferred: true,
        changes: [
          {
            op: 'set-value',
            changeId: 'chg-auto-1',
            field: { kind: 'existing', fieldId: 'CanTimeout' },
            expected: { state: 'explicit', value: { kind: 'integer', lexeme: '250' } },
            value: { state: 'explicit', value: { kind: 'integer', lexeme: '100' } },
          },
        ],
        rationale: '将超范围超时时间钳制到上限 100',
      },
    ],
    scope: 'definition',
    ruleId: 'AUTOSAR.ECUC.VALUE_RANGE',
    severity: 'error',
    code: 'VALUE_RANGE',
    message: 'CanTimeout 超出范围 0..100',
    remedy: '填写 0..100 范围内的值',
    file: '/workspace/ecu/Can.arxml',
    path: '/Configuration/Can/CanGeneral',
    sourceId: 'src-can',
    objectId: 'obj-can',
    fieldId: 'CanTimeout',
    witness: null,
  };

  const guidedChoiceDiag = {
    diagnosticId: 'diag-choice-1',
    remediations: [
      {
        actionId: 'act-mode-polling',
        kind: 'guidedChoice',
        preferred: false,
        changes: [
          {
            op: 'set-value',
            changeId: 'chg-choice-polling',
            field: { kind: 'existing', fieldId: 'CanRxProcessing' },
            expected: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'INVALID' } },
            value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'POLLING' } },
          },
        ],
        rationale: '切换为 POLLING 轮询模式',
      },
      {
        actionId: 'act-mode-interrupt',
        kind: 'guidedChoice',
        preferred: true,
        changes: [
          {
            op: 'set-value',
            changeId: 'chg-choice-interrupt',
            field: { kind: 'existing', fieldId: 'CanRxProcessing' },
            expected: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'INVALID' } },
            value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'INTERRUPT' } },
          },
        ],
        rationale: '切换为 INTERRUPT 中断模式',
      },
    ],
    scope: 'definition',
    ruleId: 'AUTOSAR.ECUC.ENUM_LITERAL',
    severity: 'error',
    code: 'ENUM_LITERAL',
    message: 'CanRxProcessing 枚举值无效',
    remedy: '从合法枚举项中选择',
    file: '/workspace/ecu/Can.arxml',
    path: '/Configuration/Can/CanGeneral',
    sourceId: 'src-can',
    objectId: 'obj-can',
    fieldId: 'CanRxProcessing',
    witness: null,
  };

  const brokenRefDiag = {
    diagnosticId: 'diag-broken-ref',
    remediations: [],
    scope: 'definition',
    ruleId: 'AUTOSAR.ECUC.UNRESOLVED_REF',
    severity: 'error',
    code: 'UNRESOLVED_REF',
    message: '引用目标 /Missing/Target 不存在',
    remedy: '请在通用配置器中重新选择有效目标',
    file: '/workspace/ecu/Can.arxml',
    path: '/Configuration/Can/CanGeneral',
    sourceId: 'src-can',
    objectId: 'obj-can',
    fieldId: 'CanTargetRef',
    witness: null,
  };

  const autoSafeDiag2 = {
    diagnosticId: 'diag-auto-2',
    remediations: [
      {
        actionId: 'act-enable-det',
        kind: 'autoSafe',
        preferred: true,
        changes: [
          {
            op: 'set-value',
            changeId: 'chg-auto-2',
            field: { kind: 'existing', fieldId: 'ComEnableDet' },
            expected: { state: 'absent' },
            value: { state: 'explicit', value: { kind: 'boolean', lexeme: 'false' } },
          },
        ],
        rationale: '恢复默认布尔值 false',
      },
    ],
    scope: 'definition',
    ruleId: 'AUTOSAR.ECUC.REQUIRED_PARAM',
    severity: 'warning',
    code: 'REQUIRED_PARAM',
    message: '缺少 ComEnableDet 参数',
    remedy: '填入默认值 false',
    file: '/workspace/ecu/Com.arxml',
    path: '/Configuration/Com/ComGeneral',
    sourceId: 'src-com',
    objectId: 'obj-com',
    fieldId: 'ComEnableDet',
    witness: null,
  };

  return { autoSafeDiag, guidedChoiceDiag, brokenRefDiag, autoSafeDiag2 };
}

function makeFixtureProjection() {
  const { autoSafeDiag, guidedChoiceDiag, brokenRefDiag, autoSafeDiag2 } = makeDiagnosticFixtures();
  return mockProjection({
    inputFingerprint: 'inst:1',
    sources: [
      {
        sourceId: 'src-can',
        path: '/workspace/ecu/Can.arxml',
        readonly: false,
        sha256: 'sha-can',
        roleHint: 'source',
      },
      {
        sourceId: 'src-com',
        path: '/workspace/ecu/Com.arxml',
        readonly: false,
        sha256: 'sha-com',
        roleHint: 'source',
      },
    ],
    objects: [
      {
        objectId: 'obj-can',
        parentId: null,
        kind: 'ECUC-CONTAINER-VALUE',
        shortName: 'CanGeneral',
        definitionId: '/AUTOSAR/EcucDefs/Can/CanGeneral',
        path: '/Configuration/Can/CanGeneral',
        sourceId: 'src-can',
        writable: true,
        reason: null,
        lock: null,
      },
      {
        objectId: 'obj-com',
        parentId: null,
        kind: 'ECUC-CONTAINER-VALUE',
        shortName: 'ComGeneral',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComGeneral',
        path: '/Configuration/Com/ComGeneral',
        sourceId: 'src-com',
        writable: true,
        reason: null,
        lock: null,
      },
    ],
    fields: [
      makeField('CanTimeout'),
      makeField('CanRxProcessing', {
        kind: 'enumeration',
        enumeration: ['POLLING', 'INTERRUPT'],
        defaultValue: null,
        current: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'INVALID' } },
      }),
      makeField('CanTargetRef', {
        kind: 'reference',
        defaultValue: null,
        current: { state: 'absent' },
        reference: {
          state: 'explicit',
          rawPath: '/Missing/Target',
          dest: 'ECUC-CONTAINER-VALUE',
          target: null,
        },
      }),
      makeField('ComEnableDet', {
        objectId: 'obj-com',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComGeneral/ComEnableDet',
        kind: 'boolean',
        defaultValue: { kind: 'boolean', lexeme: 'false' },
        current: { state: 'absent' },
      }),
    ],
    diagnostics: [autoSafeDiag, guidedChoiceDiag, brokenRefDiag, autoSafeDiag2],
  });
}

function makeLocaleHelper() {
  return {
    t: (key, params) => translate(key, params),
    text: (value) => {
      if (typeof value === 'string') return value;
      if (value && typeof value === 'object' && 'key' in value) {
        return translate(value.key, value.params);
      }
      return '';
    },
  };
}

describe('Issue #1323 Slice 4: Problems remediation entry & batch selection boundaries', () => {
  test('distinguishes autoSafe, guidedChoice (with preferred), and no-remediation broken references without fabricating fixes', () => {
    const projection = makeFixtureProjection();
    const planDiagnosticFixes = vi.fn().mockResolvedValue(true);
    const controller = withCommands({
      ...initialState(),
      workspace: mockWorkspace(),
      projection,
      diagnostics: projection.diagnostics,
      issues: [],
      integrationIssues: [],
      planDiagnosticFixes,
      actionReason: () => '',
    });

    const view = render(
      createElement(TooltipProvider, null, createElement(ProblemsTable, { controller })),
    );

    // 1. Batch safe-fix button counts ONLY autoSafe diagnostics (2), never guidedChoice or broken ref.
    const batchBtn = view.getByTestId('problems-batch-safe-fix-btn');
    expect(batchBtn.textContent).toContain('(2)');
    fireEvent.click(batchBtn);
    expect(planDiagnosticFixes).toHaveBeenCalledWith(
      [
        { diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' },
        { diagnosticId: 'diag-auto-2', actionId: 'act-enable-det' },
      ],
      'batch',
    );
    planDiagnosticFixes.mockClear();

    // 2. autoSafe row has inline Preview fix button and invokes single-item plan.
    const autoRow = view.container.querySelector('tr[data-problem-code="VALUE_RANGE"]');
    expect(autoRow).not.toBeNull();
    const previewFixBtn = within(autoRow).getByTestId('problem-preview-fix-btn');
    fireEvent.click(previewFixBtn);
    expect(planDiagnosticFixes).toHaveBeenCalledWith(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );
    planDiagnosticFixes.mockClear();

    // 3. guidedChoice row shows choice-required badge, opens option list with preferred first,
    //    and only calls planDiagnosticFixes after explicit user choice.
    const choiceRow = view.container.querySelector('tr[data-problem-code="ENUM_LITERAL"]');
    expect(choiceRow).not.toBeNull();
    expect(within(choiceRow).getByTestId('problem-choice-required-badge').textContent).toContain(
      translate('editor.problems.choiceRequiredBadge'),
    );
    expect(within(choiceRow).queryByTestId('problem-preview-fix-btn')).toBeNull();

    fireEvent.click(within(choiceRow).getByTestId('problem-guided-choice-trigger'));
    expect(planDiagnosticFixes).not.toHaveBeenCalled();

    const popover = view.getByTestId('problem-guided-choice-popover');
    const options = within(popover).getAllByTestId('problem-guided-choice-option');
    expect(options).toHaveLength(2);
    // Preferred option is sorted first and tagged with Recommended badge.
    expect(options[0].getAttribute('data-action-id')).toBe('act-mode-interrupt');
    expect(options[0].getAttribute('data-preferred')).toBe('true');
    expect(within(options[0]).getByTestId('problem-guided-preferred-badge')).toBeTruthy();
    expect(options[0].textContent).toContain('INTERRUPT');
    expect(options[1].getAttribute('data-action-id')).toBe('act-mode-polling');

    fireEvent.click(options[1]);
    expect(planDiagnosticFixes).toHaveBeenCalledWith(
      [{ diagnosticId: 'diag-choice-1', actionId: 'act-mode-polling' }],
      'single',
    );

    // 4. Broken reference without remediations has ZERO fix buttons (no fabricated auto-fix).
    const brokenRow = view.container.querySelector('tr[data-problem-code="UNRESOLVED_REF"]');
    expect(brokenRow).not.toBeNull();
    expect(within(brokenRow).queryByTestId('problem-preview-fix-btn')).toBeNull();
    expect(within(brokenRow).queryByTestId('problem-guided-choice-trigger')).toBeNull();
    expect(within(brokenRow).queryByText(translate('editor.objects.useDefault'))).toBeNull();
  });

  test('disables fix buttons with clear reason when workspace is busy or read-only', () => {
    const projection = makeFixtureProjection();
    const planDiagnosticFixes = vi.fn();
    const controller = withCommands({
      ...initialState(),
      workspace: mockWorkspace(),
      projection,
      diagnostics: projection.diagnostics,
      issues: [],
      integrationIssues: [],
      planDiagnosticFixes,
      actionReason: (action) => (action === 'edit' ? '只读工程禁止修改' : ''),
    });

    const view = render(
      createElement(TooltipProvider, null, createElement(ProblemsTable, { controller })),
    );

    const batchBtn = view.getByTestId('problems-batch-safe-fix-btn');
    expect(batchBtn.disabled).toBe(true);
    const describedBy = batchBtn.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy).textContent).toContain('只读工程禁止修改');
    fireEvent.click(batchBtn);
    expect(planDiagnosticFixes).not.toHaveBeenCalled();

    // Pure helper verifies diagnostics without diagnosticId are excluded from batch safe fixes.
    expect(
      collectBatchAutoSafeSelections([
        { diagnosticId: null, remediations: projection.diagnostics[0].remediations },
        projection.diagnostics[1],
      ]),
    ).toEqual([]);
    expect(
      summarizeDiagnosticRemediations({
        diagnosticId: null,
        remediations: projection.diagnostics[0].remediations,
      }).hasAny,
    ).toBe(false);
  });
});

describe('Issue #1323 Slice 4: RemediationPreviewDialog separated views & 4 SkipReasons', () => {
  test.each(['zh-CN', 'en'])(
    'separates field impacts from file diff, renders all 4 SkipReasons, and keeps scroll containers keyboard-focusable (%s)',
    (language) => {
      previewLanguage(language);
      const projection = makeFixtureProjection();
      const applyRemediationPreview = vi.fn().mockResolvedValue(true);
      const cancelRemediationPreview = vi.fn();

      const session = {
        mode: 'batch',
        selections: [
          { diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' },
          { diagnosticId: 'diag-stale', actionId: 'act-x' },
          { diagnosticId: 'diag-unavail', actionId: 'act-missing' },
          { diagnosticId: 'diag-choice-1', actionId: null },
          { diagnosticId: 'diag-conflict', actionId: 'act-dup' },
        ],
        diagnostics: projection.diagnostics,
        preview: {
          changeSet: {
            workspaceEpoch: 'epoch-1',
            inputFingerprint: 'inst:1',
            definitionFingerprint: 'defs-sha',
            changes: [projection.diagnostics[0].remediations[0].changes[0]],
          },
          changePreview: {
            changeRevision: 'rev-1',
            inputFingerprint: 'inst:1',
            definitionFingerprint: 'defs-sha',
            impacts: [
              {
                changeId: 'chg-auto-1',
                sourceId: 'src-can',
                objectId: 'obj-can',
                fieldId: 'CanTimeout',
                path: '/Configuration/Can/CanGeneral',
                before: JSON.stringify({
                  state: 'explicit',
                  value: { kind: 'integer', lexeme: '250' },
                }),
                after: JSON.stringify({
                  state: 'explicit',
                  value: { kind: 'integer', lexeme: '100' },
                }),
                incoming: false,
              },
            ],
            diagnostics: [],
          },
          skipped: [
            {
              selection: { diagnosticId: 'diag-stale', actionId: 'act-x' },
              reason: 'staleDiagnostic',
              message: 'Diagnostic no longer exists',
            },
            {
              selection: { diagnosticId: 'diag-unavail', actionId: 'act-missing' },
              reason: 'unavailableAction',
              message: 'Remediation action is unavailable',
            },
            {
              selection: { diagnosticId: 'diag-choice-1', actionId: null },
              reason: 'choiceRequired',
              message: 'Choose an explicit option',
            },
            {
              selection: { diagnosticId: 'diag-conflict', actionId: 'act-dup' },
              reason: 'conflictingWrite',
              message: 'Conflicting value write on same field',
            },
          ],
        },
      };

      const dialog = render(
        createElement(
          TooltipProvider,
          null,
          renderRemediationPreview(
            {
              projection,
              remediationPreview: session,
              remediationPreviewError: null,
              notice: null,
              busy: null,
              cancelOperation: vi.fn(),
              applyRemediationPreview,
              cancelRemediationPreview,
            },
            makeLocaleHelper(),
          ),
        ),
      );

      // Skipped section renders all 4 SkipReason labels + messages.
      const skippedSection = dialog.getByTestId('remediation-skipped-section');
      const skippedItems = within(skippedSection).getAllByTestId('remediation-skipped-item');
      expect(skippedItems).toHaveLength(4);
      for (const reason of [
        'staleDiagnostic',
        'unavailableAction',
        'choiceRequired',
        'conflictingWrite',
      ]) {
        const node = skippedSection.querySelector(`[data-skip-reason="${reason}"]`);
        expect(node, `missing skip reason ${reason}`).not.toBeNull();
        expect(node.textContent).toContain(translate(SKIP_REASON_LABEL_KEYS[reason]));
      }
      expect(
        skippedSection.querySelector('.remediation-skipped-list')?.getAttribute('tabindex'),
      ).toBe('0');

      // Field impacts panel is active by default, shows formatted values (no raw JSON) & rationale,
      // and does NOT mix file diff cards into the impacts panel.
      const impactsPanel = dialog.getByTestId('remediation-panel-impacts');
      expect(dialog.queryByTestId('remediation-panel-files')).toBeNull();
      expect(impactsPanel.textContent).toContain('CanTimeout');
      expect(impactsPanel.textContent).toContain('250');
      expect(impactsPanel.textContent).toContain('100');
      expect(impactsPanel.textContent).toContain('将超范围超时时间钳制到上限 100');
      expect(impactsPanel.textContent).not.toContain('"lexeme"');
      expect(
        impactsPanel.querySelector('.remediation-impacts-wrap')?.getAttribute('tabindex'),
      ).toBe('0');

      // Switch to separated Changes-by-File tab (honest copy when raw ARXML text diff is absent).
      const filesTab = dialog.getByTestId('remediation-tab-files');
      expect(filesTab.textContent).toContain(
        translate('workflow.remediation.tabChangesByFile', { count: 1 }),
      );
      fireEvent.click(filesTab);
      expect(dialog.queryByTestId('remediation-panel-impacts')).toBeNull();
      const filesPanel = dialog.getByTestId('remediation-panel-files');
      const fileCards = within(filesPanel).getAllByTestId('remediation-file-diff-card');
      expect(fileCards).toHaveLength(1);
      expect(fileCards[0].textContent).toContain('Can.arxml');
      expect(fileCards[0].querySelector('.is-del')?.textContent).toContain('250');
      expect(fileCards[0].querySelector('.is-add')?.textContent).toContain('100');
      expect(
        filesPanel.querySelector('.remediation-file-diff-list')?.getAttribute('tabindex'),
      ).toBe('0');

      // Confirm apply button is enabled and invokes applyRemediationPreview.
      const applyBtn = dialog.getByTestId('remediation-apply-btn');
      expect(applyBtn.disabled).toBe(false);
      fireEvent.click(applyBtn);
      expect(applyRemediationPreview).toHaveBeenCalledTimes(1);
    },
  );

  test('disables Confirm Apply with reason when all fixes are skipped, and reuses GitDiffViewer when files are present', () => {
    const projection = makeFixtureProjection();
    const allSkippedSession = {
      mode: 'batch',
      selections: [{ diagnosticId: 'diag-choice-1', actionId: null }],
      diagnostics: projection.diagnostics,
      preview: {
        changeSet: {
          workspaceEpoch: 'epoch-1',
          inputFingerprint: 'inst:1',
          definitionFingerprint: 'defs-sha',
          changes: [],
        },
        changePreview: {
          changeRevision: '',
          inputFingerprint: 'inst:1',
          definitionFingerprint: 'defs-sha',
          impacts: [],
          diagnostics: [],
          files: [
            {
              path: '/workspace/ecu/Can.arxml',
              changed: true,
              before: '<VALUE>250</VALUE>\n',
              after: '<VALUE>100</VALUE>\n',
            },
          ],
        },
        skipped: [
          {
            selection: { diagnosticId: 'diag-choice-1', actionId: null },
            reason: 'choiceRequired',
            message: 'Select an action explicitly',
          },
        ],
      },
    };

    const dialog = render(
      createElement(
        TooltipProvider,
        null,
        renderRemediationPreview(
          {
            projection,
            remediationPreview: allSkippedSession,
            remediationPreviewError: null,
            notice: null,
            busy: null,
            cancelOperation: vi.fn(),
            applyRemediationPreview: vi.fn(),
            cancelRemediationPreview: vi.fn(),
          },
          makeLocaleHelper(),
        ),
      ),
    );

    const applyBtn = dialog.getByTestId('remediation-apply-btn');
    expect(applyBtn.disabled).toBe(true);
    const reasonId = applyBtn.getAttribute('aria-describedby');
    expect(reasonId).toBeTruthy();
    expect(document.getElementById(reasonId).textContent).toBe(
      translate('workflow.remediation.allSkippedReason'),
    );

    // Switching to File diff tab mounts the shared GitDiffViewer when backend supplies files
    // and honestly uses the File diff tab label.
    const filesTab = dialog.getByTestId('remediation-tab-files');
    expect(filesTab.textContent).toContain(
      translate('workflow.remediation.tabFiles', { count: 1 }),
    );
    fireEvent.click(filesTab);
    expect(dialog.getByTestId('git-diff-viewer')).toBeTruthy();
  });
});

describe('Issue #1323 Slice 4: Fail-closed apply, single-step undo, and #1282 save error survival', () => {
  function createHarness() {
    const store = createWorkbenchStore();
    const projection = makeFixtureProjection();
    const workspace = mockWorkspace({ dirty: false, integrationCandidate: false });
    const capabilities = mockCapabilities({
      fingerprint: 'inst:1',
      hasWorkspace: true,
      canUndo: false,
      canRedo: false,
    });
    const stateRef = { current: store.getSnapshot() };
    const capabilitiesRef = { current: capabilities };
    const running = { current: false };
    const epoch = { current: 1 };
    const changeConfirmation = { current: null };

    const patchState = (patch) => {
      stateRef.current = store.patch(patch);
    };

    patchState({
      workspace,
      projection,
      capabilities,
      saveErrorNotice: { tone: 'error', text: '磁盘写入失败：权限不足', persistent: true },
    });

    const call = vi.fn();
    const session = {
      store,
      stateRef,
      capabilitiesRef,
      running,
      epoch,
      call,
      patchState,
      changeConfirmation,
      field: (key) => (value) =>
        patchState({
          [key]: typeof value === 'function' ? value(stateRef.current[key]) : value,
        }),
    };
    const batch = createBatchEditing(session, {
      invalidateAfterEdit: vi.fn(),
      markStage: vi.fn(),
      acceptIntegration: vi.fn(),
    });
    return { session, batch, call, stateRef, capabilitiesRef, projection, workspace };
  }

  test('fail-closed apply rejection disables stale preview until re-plan; fresh apply preserves #1282 saveErrorNotice and supports single-step undo', async () => {
    const { batch, call, stateRef, capabilitiesRef, projection, workspace } = createHarness();

    const makeFixPreview = (inputFingerprint, changeRevision) => ({
      changeSet: {
        workspaceEpoch: 'epoch-1',
        inputFingerprint,
        definitionFingerprint: 'defs-sha',
        changes: [projection.diagnostics[0].remediations[0].changes[0]],
      },
      changePreview: {
        changeRevision,
        inputFingerprint,
        definitionFingerprint: 'defs-sha',
        impacts: [
          {
            changeId: 'chg-auto-1',
            sourceId: 'src-can',
            objectId: 'obj-can',
            fieldId: 'CanTimeout',
            path: '/Configuration/Can/CanGeneral',
            before: '250',
            after: '100',
            incoming: false,
          },
        ],
        diagnostics: [],
      },
      skipped: [],
    });

    // Step 1: Plan diagnostic fix
    call.mockResolvedValueOnce(makeFixPreview('inst:1', 'rev-fix-1'));
    const planned = await batch.planDiagnosticFixes(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );
    expect(planned).toBe(true);
    expect(call).toHaveBeenCalledWith('plan_diagnostic_fixes', {
      selections: [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
    });
    expect(stateRef.current.remediationPreview).not.toBeNull();

    // Step 2: Backend fail-closed rejects apply (external source file changed since preview)
    call.mockRejectedValueOnce(new Error('External file Can.arxml changed since preview'));
    const failedApply = await batch.applyRemediationPreview();
    expect(failedApply).toBe(false);
    // Dialog stays open, error is visible, and staleReason is stamped fail-closed!
    expect(stateRef.current.remediationPreview).not.toBeNull();
    expect(stateRef.current.remediationPreview.staleReason).not.toBeNull();
    expect(stateRef.current.remediationPreviewError).not.toBeNull();

    // Re-attempting apply on the same stale preview MUST fail-closed with ZERO backend RPCs.
    const callsBeforeBlockedRetry = call.mock.calls.length;
    const blockedRetry = await batch.applyRemediationPreview();
    expect(blockedRetry).toBe(false);
    expect(call.mock.calls.length).toBe(callsBeforeBlockedRetry);

    const replanSpy = vi
      .fn()
      .mockImplementation((sels, mode) => batch.planDiagnosticFixes(sels, mode));
    const errorDialog = render(
      createElement(
        TooltipProvider,
        null,
        renderRemediationPreview(
          {
            projection,
            capabilities: capabilitiesRef.current,
            remediationPreview: stateRef.current.remediationPreview,
            remediationPreviewError: stateRef.current.remediationPreviewError,
            notice: stateRef.current.notice,
            busy: stateRef.current.busy,
            cancelOperation: vi.fn(),
            applyRemediationPreview: batch.applyRemediationPreview,
            cancelRemediationPreview: batch.cancelRemediationPreview,
            planDiagnosticFixes: replanSpy,
          },
          makeLocaleHelper(),
        ),
      ),
    );
    expect(errorDialog.getByTestId('remediation-preview-error').textContent).toContain(
      'External file Can.arxml changed since preview',
    );
    expect(errorDialog.getByTestId('remediation-apply-btn').disabled).toBe(true);
    const replanBtn = errorDialog.getByTestId('remediation-replan-btn');
    expect(replanBtn.disabled).toBe(false);

    // Step 3: Re-plan produces a fresh preview; applying the fresh preview succeeds,
    // closes dialog, preserves #1282 saveErrorNotice, and supports single-step undo!
    call.mockResolvedValueOnce(makeFixPreview('inst:1', 'rev-fix-2'));
    await act(async () => {
      fireEvent.click(replanBtn);
    });
    await waitFor(() => {
      expect(stateRef.current.remediationPreview?.preview.changePreview.changeRevision).toBe(
        'rev-fix-2',
      );
    });
    expect(stateRef.current.remediationPreview?.staleReason).toBeNull();
    cleanup();

    const updatedProjection = { ...projection, inputFingerprint: 'inst:2', dirty: true };
    const updatedWorkspace = { ...workspace, dirty: true };
    call.mockImplementationOnce(async (cmd, args) => {
      expect(cmd).toBe('apply_configuration_change');
      expect(args.changeRevision).toBe('rev-fix-2');
      capabilitiesRef.current = {
        ...capabilitiesRef.current,
        fingerprint: 'inst:2',
        canUndo: true,
        undoLabel: '应用诊断修复',
      };
      return {
        projection: updatedProjection,
        selectionId: 'obj-can',
        createdIds: [],
        createdFields: [],
      };
    });
    call.mockResolvedValueOnce(updatedWorkspace);

    const applied = await batch.applyRemediationPreview();
    expect(applied).toBe(true);
    expect(stateRef.current.remediationPreview).toBeNull();
    expect(stateRef.current.remediationPreviewError).toBeNull();
    expect(stateRef.current.workspace.dirty).toBe(true);
    // #1282 persistent save error survives remediation apply untouched.
    expect(stateRef.current.saveErrorNotice?.text).toBe('磁盘写入失败：权限不足');

    // Step 4: Single-step Undo restores previous snapshot.
    call.mockImplementationOnce(async (cmd) => {
      expect(cmd).toBe('undo_workspace');
      capabilitiesRef.current = {
        ...capabilitiesRef.current,
        fingerprint: 'inst:3',
        canUndo: false,
        canRedo: true,
        redoLabel: '应用诊断修复',
      };
      return {
        workspace: { ...workspace, dirty: false },
        projection: { ...projection, inputFingerprint: 'inst:3', dirty: false },
        label: '应用诊断修复',
      };
    });
    const undone = await batch.undoWorkspace();
    expect(undone).toBe(true);
    expect(stateRef.current.workspace.dirty).toBe(false);
    expect(stateRef.current.saveErrorNotice?.text).toBe('磁盘写入失败：权限不足');

    // Step 5: Existing single-cell applyField still works cleanly without blur auto-commit.
    const manualChange = {
      op: 'set-value',
      changeId: 'CanTimeout',
      field: { kind: 'existing', fieldId: 'CanTimeout' },
      expected: { state: 'explicit', value: { kind: 'integer', lexeme: '250' } },
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '42' } },
    };
    batch.stageChange(manualChange);
    expect(stateRef.current.changes).toHaveLength(1);
    call.mockResolvedValueOnce({
      changeRevision: 'rev-field-1',
      inputFingerprint: 'inst:3',
      definitionFingerprint: 'defs-sha',
      impacts: [],
      diagnostics: [],
    });
    call.mockResolvedValueOnce({
      projection: { ...projection, inputFingerprint: 'inst:4', dirty: true },
      selectionId: 'obj-can',
      createdIds: [],
      createdFields: [],
    });
    call.mockResolvedValueOnce({ ...workspace, dirty: true });
    const fieldApplied = await batch.applyField('CanTimeout');
    expect(fieldApplied).toBe(true);
    expect(stateRef.current.changes).toHaveLength(0);
  });
});

describe('Issue #1323 Slice 4: Topbar Undo / Redo buttons & disabled reasons', () => {
  function setupTopbarAppMocks({ canUndo = false, canRedo = false } = {}) {
    let opened = false;
    let caps = mockCapabilities({
      fingerprint: 'inst:10',
      hasWorkspace: false,
      canUndo: false,
      canRedo: false,
      undoLabel: null,
      redoLabel: null,
    });
    const workspace = mockWorkspace({
      name: 'BodyEcu',
      dirty: canUndo,
      integrationCandidate: false,
    });
    const projection = makeFixtureProjection();
    const reply = (value, inputFp = caps.fingerprint) => ({
      value,
      capabilities: caps,
      inputFingerprint: inputFp,
    });
    native.invoke.mockImplementation(async (command) => {
      switch (command) {
        case 'workbench_capabilities':
          return caps;
        case 'open_demo_ecu_project':
          opened = true;
          caps = {
            ...caps,
            hasWorkspace: true,
            canUndo,
            canRedo,
            undoLabel: canUndo ? message('activity.apply') : null,
            redoLabel: canRedo ? message('activity.apply') : null,
          };
          return reply(workspace);
        case 'workspace_view':
          return reply(opened ? workspace : null);
        case 'project_projection':
          return reply(projection);
        case 'testbench_status':
          return reply({
            state: 'stopped',
            freshness: 'not_built',
            staleReason: null,
            externalChanges: [],
            protocolVersion: '1',
            binaryPath: null,
            sourceDirectory: null,
            buildDirectory: null,
            epochMs: 0,
            activeSession: 1,
            s3RemainingMs: null,
            activeSecurityLevel: 0,
            securityAttemptCount: 0,
            securityDelayRemainingMs: 0,
            securityLevelStates: [],
            dtcSettingEnabled: true,
            nvStoreActive: false,
            nvStoreLabel: null,
            allChannelsBusSleep: false,
            nvShutdownCommitted: false,
            catalog: null,
            channelModes: {},
            nmChannels: [],
            linChannels: [],
            linDroppedEvents: 0,
            sessionId: null,
            signals: [],
            traces: [],
            lastUds: null,
            rawLogTail: [],
            runtimeObservation: null,
            bridgeStatus: null,
            lastReplaySummary: null,
          });
        case 'undo_workspace': {
          const prevFp = caps.fingerprint;
          caps = {
            ...caps,
            fingerprint: 'inst:11',
            canUndo: false,
            canRedo: true,
            undoLabel: null,
            redoLabel: '应用诊断修复',
          };
          return reply(
            {
              workspace: { ...workspace, dirty: false },
              projection: { ...projection, inputFingerprint: 'inst:11', dirty: false },
              label: '应用诊断修复',
            },
            prevFp,
          );
        }
        case 'redo_workspace': {
          const prevFp = caps.fingerprint;
          caps = {
            ...caps,
            fingerprint: 'inst:12',
            canUndo: true,
            canRedo: false,
            undoLabel: '应用诊断修复',
            redoLabel: null,
          };
          return reply(
            {
              workspace: { ...workspace, dirty: true },
              projection: { ...projection, inputFingerprint: 'inst:12', dirty: true },
              label: '应用诊断修复',
            },
            prevFp,
          );
        }
        default:
          return reply(null);
      }
    });
  }

  async function openDemoInApp(view) {
    const demoBtn = await waitFor(() => {
      const btn = view.getByTestId('welcome-demo-btn');
      expect(btn.disabled).toBe(false);
      return btn;
    });
    await act(async () => {
      fireEvent.click(demoBtn);
    });
  }

  test('renders Undo and Redo in context-toolbar with disabled reasons when empty and invokes undo/redo when available', async () => {
    setupTopbarAppMocks({ canUndo: false, canRedo: false });
    const view = render(createElement(App));
    await openDemoInApp(view);

    const historyGroup = await waitFor(() => view.getByTestId('toolbar-history-group'));
    expect(historyGroup.hasAttribute('data-tauri-drag-region')).toBe(true);

    const undoBtn = within(historyGroup).getByTestId('toolbar-undo');
    const redoBtn = within(historyGroup).getByTestId('toolbar-redo');
    expect(undoBtn.getAttribute('aria-disabled')).toBe('true');
    expect(redoBtn.getAttribute('aria-disabled')).toBe('true');

    // Disabled reasons are exposed via aria-describedby.
    expect(document.getElementById(undoBtn.getAttribute('aria-describedby')).textContent).toBe(
      translate('shell.reason.noUndoHistory'),
    );
    expect(document.getElementById(redoBtn.getAttribute('aria-describedby')).textContent).toBe(
      translate('shell.reason.noRedoHistory'),
    );

    // Clicking disabled Undo/Redo does not call backend IPC.
    fireEvent.click(undoBtn);
    fireEvent.click(redoBtn);
    expect(
      native.invoke.mock.calls.filter(
        ([cmd]) => cmd === 'undo_workspace' || cmd === 'redo_workspace',
      ),
    ).toHaveLength(0);

    cleanup();
    native.invoke.mockReset();

    // Now test enabled Undo -> switches to enabled Redo -> Redo works too.
    setupTopbarAppMocks({ canUndo: true, canRedo: false });
    const enabledView = render(createElement(App));
    await openDemoInApp(enabledView);
    const enabledUndo = await waitFor(() => {
      const btn = enabledView.getByTestId('toolbar-undo');
      expect(btn.hasAttribute('aria-disabled')).toBe(false);
      return btn;
    });
    expect(enabledUndo.getAttribute('data-tooltip-label')).toContain(translate('activity.apply'));
    expect(enabledUndo.getAttribute('data-tooltip-label')).not.toContain('[object Object]');
    expect(enabledView.getByTestId('toolbar-redo').getAttribute('aria-disabled')).toBe('true');

    await act(async () => {
      fireEvent.click(enabledUndo);
    });
    await waitFor(() => {
      expect(native.invoke.mock.calls.some(([cmd]) => cmd === 'undo_workspace')).toBe(true);
    });

    const enabledRedo = await waitFor(() => {
      const btn = enabledView.getByTestId('toolbar-redo');
      expect(btn.hasAttribute('aria-disabled')).toBe(false);
      return btn;
    });
    await act(async () => {
      fireEvent.click(enabledRedo);
    });
    await waitFor(() => {
      expect(native.invoke.mock.calls.some(([cmd]) => cmd === 'redo_workspace')).toBe(true);
    });
  }, 15_000);
});
