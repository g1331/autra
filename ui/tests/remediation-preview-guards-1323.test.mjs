// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { message, previewLanguage, ProductError, translate } from '../src/i18n';
import App from '../src/app/App';
import { ProblemsTable } from '../src/app/Problems';
import { renderRemediationPreview } from '../src/features/editing/RemediationPreviewDialog';
import {
  classifyRemediationApplyError,
  getRemediationApplyBlockReason,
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

function makeField(fieldId, lexeme, extra = {}) {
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
    current: { state: 'explicit', value: { kind: 'integer', lexeme } },
    reference: null,
    linkedEdit: null,
    provenance: { kind: 'userExplicit' },
    lock: null,
    ...extra,
  };
}

function makeDiagnostics() {
  const autoDiag = {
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

  const guidedDiag = {
    diagnosticId: 'diag-choice-1',
    remediations: [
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

  return { autoDiag, guidedDiag };
}

function makeGuardProjection(overrides = {}) {
  const { autoDiag, guidedDiag } = makeDiagnostics();
  return mockProjection({
    workspaceEpoch: 'epoch-A',
    inputFingerprint: 'inst:1',
    definitionFingerprint: 'defs-A',
    sources: [
      {
        sourceId: 'src-can',
        path: '/workspace/ecu/Can.arxml',
        readonly: false,
        sha256: 'sha-can',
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
    ],
    fields: [
      makeField('CanTimeout', '250'),
      makeField('CanRxProcessing', 'INVALID', {
        kind: 'enumeration',
        enumeration: ['POLLING', 'INTERRUPT'],
        current: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'INVALID' } },
      }),
    ],
    diagnostics: [autoDiag, guidedDiag],
    ...overrides,
  });
}

function makeFixPreview({
  workspaceEpoch = 'epoch-A',
  inputFingerprint = 'inst:1',
  definitionFingerprint = 'defs-A',
  changeRevision = 'rev-1',
} = {}) {
  const { autoDiag } = makeDiagnostics();
  return {
    changeSet: {
      workspaceEpoch,
      inputFingerprint,
      definitionFingerprint,
      changes: [autoDiag.remediations[0].changes[0]],
    },
    changePreview: {
      changeRevision,
      inputFingerprint,
      definitionFingerprint,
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
  };
}

function createBatchHarness(overrides = {}) {
  const store = createWorkbenchStore();
  const projection = overrides.projection ?? makeGuardProjection();
  const workspace = overrides.workspace ?? mockWorkspace({ name: 'ProjectA', dirty: false });
  const capabilities =
    overrides.capabilities ??
    mockCapabilities({
      fingerprint: projection.inputFingerprint,
      definitionFingerprint: projection.definitionFingerprint,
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

  patchState({ workspace, projection, capabilities });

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

  return {
    batch,
    call,
    stateRef,
    capabilitiesRef,
    running,
    epoch,
    patchState,
    projection,
    workspace,
  };
}

describe('Issue #1323 R2 Guards: Delayed promise cross-project isolation & re-entrancy', () => {
  test('late planDiagnosticFixes resolution or rejection from Project A never pollutes Project B after cancel/switch', async () => {
    const { batch, call, stateRef, capabilitiesRef, running, epoch, patchState } =
      createBatchHarness();
    const deferredA = Promise.withResolvers();
    call.mockReturnValueOnce(deferredA.promise);

    // Project A starts planning (in-flight).
    const planA = batch.planDiagnosticFixes(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );
    expect(running.current).toBe(true);
    expect(stateRef.current.busy).toEqual(message('activity.planDiagnosticFixes'));

    // Global cancel + switch to Project B while A is still in-flight.
    epoch.current += 1;
    running.current = true; // Simulate Project B running its own busy task.
    const projectionB = makeGuardProjection({
      workspaceEpoch: 'epoch-B',
      inputFingerprint: 'instB:1',
      definitionFingerprint: 'defs-B',
    });
    const capsB = mockCapabilities({
      fingerprint: 'instB:1',
      definitionFingerprint: 'defs-B',
      hasWorkspace: true,
    });
    capabilitiesRef.current = capsB;
    patchState({
      workspace: mockWorkspace({ name: 'ProjectB' }),
      projection: projectionB,
      capabilities: capsB,
      remediationPreview: null,
      remediationPreviewError: null,
      busy: message('activity.validate'),
      notice: { tone: 'info', text: 'Project B sentinel notice' },
    });

    // Project A resolves late -> must be discarded completely.
    deferredA.resolve(makeFixPreview());
    expect(await planA).toBe(false);
    expect(stateRef.current.remediationPreview).toBeNull();
    expect(stateRef.current.remediationPreviewError).toBeNull();
    expect(stateRef.current.notice?.text).toBe('Project B sentinel notice');
    expect(stateRef.current.busy).toEqual(message('activity.validate'));
    expect(running.current).toBe(true);

    // Also verify late REJECTION from Project B-1 after switching to Project C never pollutes C.
    running.current = false;
    patchState({ busy: null });
    const deferredReject = Promise.withResolvers();
    call.mockReturnValueOnce(deferredReject.promise);
    const planB = batch.planDiagnosticFixes(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );
    epoch.current += 1;
    running.current = true;
    patchState({
      busy: message('activity.save'),
      notice: { tone: 'info', text: 'Project C sentinel notice' },
    });
    deferredReject.reject(new Error('Late Project B failure'));
    expect(await planB).toBe(false);
    expect(stateRef.current.notice?.text).toBe('Project C sentinel notice');
    expect(stateRef.current.busy).toEqual(message('activity.save'));
    expect(running.current).toBe(true);
  });

  test('in-flight planDiagnosticFixes rejects re-entrant calls so only 1 RPC is sent', async () => {
    const { batch, call, stateRef } = createBatchHarness();
    const deferred = Promise.withResolvers();
    call.mockReturnValueOnce(deferred.promise);

    const first = batch.planDiagnosticFixes(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );
    const second = await batch.planDiagnosticFixes(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );

    expect(second).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);

    deferred.resolve(makeFixPreview());
    expect(await first).toBe(true);
    expect(stateRef.current.remediationPreview).not.toBeNull();
    expect(stateRef.current.busy).toBeNull();
  });
});

describe('Issue #1323 R2 Guards: P1-01 unapplied draft conflict protection', () => {
  const manualDraft = {
    op: 'set-value',
    changeId: 'CanTimeout',
    field: { kind: 'existing', fieldId: 'CanTimeout' },
    expected: { state: 'explicit', value: { kind: 'integer', lexeme: '250' } },
    value: { state: 'explicit', value: { kind: 'integer', lexeme: '88' } },
  };

  test.each(['zh-CN', 'en'])(
    'ProblemsTable disables single, guidedChoice, and batch fix controls with bilingual draft reason (%s)',
    (language) => {
      previewLanguage(language);
      const projection = makeGuardProjection();
      const planDiagnosticFixes = vi.fn();
      const controller = withCommands({
        ...initialState(),
        workspace: mockWorkspace(),
        projection,
        diagnostics: projection.diagnostics,
        issues: [],
        integrationIssues: [],
        changes: [manualDraft],
        unapplied: true,
        planDiagnosticFixes,
        actionReason: () => '',
      });

      const view = render(
        createElement(TooltipProvider, null, createElement(ProblemsTable, { controller })),
      );
      const expectedReason = translate('shell.reason.draft');

      const batchBtn = view.getByTestId('problems-batch-safe-fix-btn');
      expect(batchBtn.disabled).toBe(true);
      expect(document.getElementById(batchBtn.getAttribute('aria-describedby')).textContent).toBe(
        expectedReason,
      );

      const singleBtn = view.getByTestId('problem-preview-fix-btn');
      expect(singleBtn.disabled).toBe(true);
      expect(document.getElementById(singleBtn.getAttribute('aria-describedby')).textContent).toBe(
        expectedReason,
      );

      const choiceBtn = view.getByTestId('problem-guided-choice-trigger');
      expect(choiceBtn.disabled).toBe(true);
      expect(document.getElementById(choiceBtn.getAttribute('aria-describedby')).textContent).toBe(
        expectedReason,
      );

      fireEvent.click(batchBtn);
      fireEvent.click(singleBtn);
      fireEvent.click(choiceBtn);
      expect(view.queryByTestId('problem-guided-choice-popover')).toBeNull();
      expect(planDiagnosticFixes).not.toHaveBeenCalled();
    },
  );

  test('planDiagnosticFixes and applyRemediationPreview reject when drafts exist and preserve drafts & fieldErrors', async () => {
    const { batch, call, stateRef, patchState, projection } = createBatchHarness();

    // Stage a draft and an unrelated fieldError.
    batch.stageChange(manualDraft);
    patchState({ fieldErrors: { OtherField: 'range error' } });

    const planned = await batch.planDiagnosticFixes(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );
    expect(planned).toBe(false);
    expect(call).not.toHaveBeenCalled();
    expect(stateRef.current.changes).toEqual([manualDraft]);
    expect(stateRef.current.fieldErrors).toEqual({ OtherField: 'range error' });
    expect(stateRef.current.notice?.text).toEqual(message('shell.reason.draft'));

    // Even if a remediationPreview was already mounted, staging a draft blocks applyRemediationPreview
    // without issuing an RPC or clobbering drafts/fieldErrors.
    const preview = makeFixPreview();
    patchState({
      remediationPreview: {
        preview,
        selections: [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
        diagnostics: projection.diagnostics,
        mode: 'single',
        plannedIdentity: {
          workspaceEpoch: 'epoch-A',
          inputFingerprint: 'inst:1',
          definitionFingerprint: 'defs-A',
        },
        staleReason: null,
        staleKind: null,
      },
    });
    const applied = await batch.applyRemediationPreview();
    expect(applied).toBe(false);
    expect(call).not.toHaveBeenCalled();
    expect(stateRef.current.changes).toEqual([manualDraft]);
    expect(stateRef.current.fieldErrors).toEqual({ OtherField: 'range error' });

    // Dialog also disables Confirm Apply with the unified draft reason and does not show Re-plan.
    const dialog = render(
      createElement(
        TooltipProvider,
        null,
        renderRemediationPreview(
          {
            projection,
            changes: stateRef.current.changes,
            unapplied: true,
            remediationPreview: stateRef.current.remediationPreview,
            remediationPreviewError: null,
            notice: null,
            busy: null,
            cancelOperation: vi.fn(),
            applyRemediationPreview: batch.applyRemediationPreview,
            cancelRemediationPreview: batch.cancelRemediationPreview,
            planDiagnosticFixes: batch.planDiagnosticFixes,
          },
          makeLocaleHelper(),
        ),
      ),
    );
    const applyBtn = dialog.getByTestId('remediation-apply-btn');
    expect(applyBtn.disabled).toBe(true);
    expect(document.getElementById(applyBtn.getAttribute('aria-describedby')).textContent).toBe(
      translate('shell.reason.draft'),
    );
    expect(dialog.queryByTestId('remediation-replan-btn')).toBeNull();
  });
});

describe('Issue #1323 R2 Guards: P1-02 stale preview & permission loss fail-closed', () => {
  test('identity drift (epoch/inputFingerprint/definitionFingerprint) and read-only permission loss fail-closed in pure guard, dialog, and controller', async () => {
    const { batch, call, stateRef, capabilitiesRef, patchState, projection } = createBatchHarness();
    call.mockResolvedValueOnce(makeFixPreview());
    expect(
      await batch.planDiagnosticFixes(
        [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
        'single',
      ),
    ).toBe(true);
    const session = stateRef.current.remediationPreview;
    expect(session.plannedIdentity).toEqual({
      workspaceEpoch: 'epoch-A',
      inputFingerprint: 'inst:1',
      definitionFingerprint: 'defs-A',
    });

    // 1. Fingerprint changed in capabilities -> stale block, 0 RPCs, Re-plan available.
    const driftedCaps = { ...capabilitiesRef.current, fingerprint: 'inst:2' };
    capabilitiesRef.current = driftedCaps;
    patchState({ capabilities: driftedCaps });
    expect(
      getRemediationApplyBlockReason({
        session,
        capabilities: driftedCaps,
        projection,
      })?.kind,
    ).toBe('stale');
    expect(await batch.applyRemediationPreview()).toBe(false);
    expect(call).toHaveBeenCalledTimes(1); // Only the initial plan RPC; 0 apply RPCs.

    const staleDialog = render(
      createElement(
        TooltipProvider,
        null,
        renderRemediationPreview(
          {
            projection,
            capabilities: driftedCaps,
            remediationPreview: session,
            remediationPreviewError: null,
            notice: null,
            busy: null,
            cancelOperation: vi.fn(),
            applyRemediationPreview: batch.applyRemediationPreview,
            cancelRemediationPreview: batch.cancelRemediationPreview,
            planDiagnosticFixes: batch.planDiagnosticFixes,
          },
          makeLocaleHelper(),
        ),
      ),
    );
    expect(staleDialog.getByTestId('remediation-apply-btn').disabled).toBe(true);
    expect(staleDialog.getByTestId('remediation-stale-banner')).toBeTruthy();
    expect(staleDialog.getByTestId('remediation-replan-btn').disabled).toBe(false);
    cleanup();

    // 2. workspaceEpoch and definitionFingerprint mismatches also fail-closed.
    expect(
      getRemediationApplyBlockReason({
        session,
        projection: { ...projection, workspaceEpoch: 'epoch-NEW' },
      })?.kind,
    ).toBe('stale');
    expect(
      getRemediationApplyBlockReason({
        session,
        projection: { ...projection, definitionFingerprint: 'defs-NEW' },
      })?.kind,
    ).toBe('stale');

    // 3. Lost edit permission (read-only) -> permission block, 0 RPCs, Re-plan NOT offered.
    const readonlyCaps = mockCapabilities({
      fingerprint: 'inst:1',
      definitionFingerprint: 'defs-A',
      hasWorkspace: true,
      actions: [{ action: 'edit', available: false, reason: 'Workspace is read-only' }],
    });
    capabilitiesRef.current = readonlyCaps;
    patchState({ capabilities: readonlyCaps });
    expect(await batch.applyRemediationPreview()).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);

    const readonlyDialog = render(
      createElement(
        TooltipProvider,
        null,
        renderRemediationPreview(
          {
            projection,
            capabilities: readonlyCaps,
            actionReason: (action) => (action === 'edit' ? 'Workspace is read-only' : ''),
            remediationPreview: session,
            remediationPreviewError: null,
            notice: null,
            busy: null,
            cancelOperation: vi.fn(),
            applyRemediationPreview: batch.applyRemediationPreview,
            cancelRemediationPreview: batch.cancelRemediationPreview,
            planDiagnosticFixes: batch.planDiagnosticFixes,
          },
          makeLocaleHelper(),
        ),
      ),
    );
    const readonlyApply = readonlyDialog.getByTestId('remediation-apply-btn');
    expect(readonlyApply.disabled).toBe(true);
    expect(
      document.getElementById(readonlyApply.getAttribute('aria-describedby')).textContent,
    ).toContain('Workspace is read-only');
    expect(readonlyDialog.queryByTestId('remediation-replan-btn')).toBeNull();
  });

  test('distinguishes backend stale rejection (fail-closed until re-plan) from transient retryable error', async () => {
    expect(classifyRemediationApplyError(message('backend.workbench.stale_delivery')).stale).toBe(
      true,
    );
    expect(
      classifyRemediationApplyError(message('backend.arxml.changes.stale_change_preview')).stale,
    ).toBe(true);
    expect(classifyRemediationApplyError(message('backend.workbench.edit_unavailable')).kind).toBe(
      'permission',
    );
    expect(classifyRemediationApplyError(new Error('IPC temporarily busy')).stale).toBe(false);

    const { batch, call, stateRef } = createBatchHarness();
    call.mockResolvedValueOnce(makeFixPreview({ changeRevision: 'rev-1' }));
    await batch.planDiagnosticFixes(
      [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
      'single',
    );

    // Transient transport error does NOT mark staleReason -> retry remains allowed.
    call.mockRejectedValueOnce(new Error('IPC channel temporarily busy'));
    expect(await batch.applyRemediationPreview()).toBe(false);
    expect(stateRef.current.remediationPreview?.staleReason).toBeNull();
    expect(stateRef.current.remediationPreviewError).not.toBeNull();

    // Backend stale_change_preview rejection stamps staleReason -> second apply emits 0 RPCs.
    call.mockRejectedValueOnce(message('backend.arxml.changes.stale_change_preview'));
    expect(await batch.applyRemediationPreview()).toBe(false);
    expect(stateRef.current.remediationPreview?.staleReason).not.toBeNull();

    const callsAfterStale = call.mock.calls.length;
    expect(await batch.applyRemediationPreview()).toBe(false);
    expect(call.mock.calls.length).toBe(callsAfterStale);
  });
});

describe('Issue #1323 R2 Guards: Real value & diagnostics round-trip Undo / Redo', () => {
  test('apply -> undo -> redo round-trips CanTimeout field value, diagnostics list, and undo/redo flags', async () => {
    const { batch, call, stateRef, capabilitiesRef, projection, workspace } = createBatchHarness();
    const { guidedDiag } = makeDiagnostics();

    const fixedProjection = makeGuardProjection({
      inputFingerprint: 'inst:2',
      dirty: true,
      fields: [makeField('CanTimeout', '100'), projection.fields[1]],
      diagnostics: [guidedDiag], // diag-auto-1 resolved!
    });
    const undoneProjection = makeGuardProjection({
      inputFingerprint: 'inst:3',
      dirty: false,
    });
    const redoneProjection = makeGuardProjection({
      inputFingerprint: 'inst:4',
      dirty: true,
      fields: [makeField('CanTimeout', '100'), projection.fields[1]],
      diagnostics: [guidedDiag],
    });

    // 1. Plan & Apply
    call.mockResolvedValueOnce(
      makeFixPreview({ inputFingerprint: 'inst:1', changeRevision: 'r1' }),
    );
    expect(
      await batch.planDiagnosticFixes(
        [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
        'single',
      ),
    ).toBe(true);

    call.mockImplementationOnce(async (cmd) => {
      expect(cmd).toBe('apply_configuration_change');
      capabilitiesRef.current = {
        ...capabilitiesRef.current,
        fingerprint: 'inst:2',
        canUndo: true,
        canRedo: false,
        undoLabel: message('activity.apply'),
        redoLabel: null,
      };
      return {
        projection: fixedProjection,
        selectionId: 'obj-can',
        createdIds: [],
        createdFields: [],
      };
    });
    call.mockResolvedValueOnce({ ...workspace, dirty: true });
    expect(await batch.applyRemediationPreview()).toBe(true);

    const fieldAfterApply = stateRef.current.projection.fields.find(
      (f) => f.fieldId === 'CanTimeout',
    );
    expect(fieldAfterApply.current.value.lexeme).toBe('100');
    expect(stateRef.current.projection.diagnostics.map((d) => d.diagnosticId)).toEqual([
      'diag-choice-1',
    ]);
    expect(capabilitiesRef.current.canUndo).toBe(true);
    expect(capabilitiesRef.current.canRedo).toBe(false);

    // 2. Undo restores value 250 and diag-auto-1
    call.mockImplementationOnce(async (cmd) => {
      expect(cmd).toBe('undo_workspace');
      capabilitiesRef.current = {
        ...capabilitiesRef.current,
        fingerprint: 'inst:3',
        canUndo: false,
        canRedo: true,
        undoLabel: null,
        redoLabel: message('activity.apply'),
      };
      return {
        workspace: { ...workspace, dirty: false },
        projection: undoneProjection,
        label: message('activity.apply'),
      };
    });
    expect(await batch.undoWorkspace()).toBe(true);
    const fieldAfterUndo = stateRef.current.projection.fields.find(
      (f) => f.fieldId === 'CanTimeout',
    );
    expect(fieldAfterUndo.current.value.lexeme).toBe('250');
    expect(stateRef.current.projection.diagnostics.map((d) => d.diagnosticId)).toEqual([
      'diag-auto-1',
      'diag-choice-1',
    ]);
    expect(capabilitiesRef.current.canUndo).toBe(false);
    expect(capabilitiesRef.current.canRedo).toBe(true);

    // 3. Redo re-applies value 100 and removes diag-auto-1 again
    call.mockImplementationOnce(async (cmd) => {
      expect(cmd).toBe('redo_workspace');
      capabilitiesRef.current = {
        ...capabilitiesRef.current,
        fingerprint: 'inst:4',
        canUndo: true,
        canRedo: false,
        undoLabel: message('activity.apply'),
        redoLabel: null,
      };
      return {
        workspace: { ...workspace, dirty: true },
        projection: redoneProjection,
        label: message('activity.apply'),
      };
    });
    expect(await batch.redoWorkspace()).toBe(true);
    const fieldAfterRedo = stateRef.current.projection.fields.find(
      (f) => f.fieldId === 'CanTimeout',
    );
    expect(fieldAfterRedo.current.value.lexeme).toBe('100');
    expect(stateRef.current.projection.diagnostics.map((d) => d.diagnosticId)).toEqual([
      'diag-choice-1',
    ]);
    expect(capabilitiesRef.current.canUndo).toBe(true);
    expect(capabilitiesRef.current.canRedo).toBe(false);
  });
});

describe('Issue #1323 R2 Guards: Monaco / editable focus isolation & bilingual Undo/Redo tooltips', () => {
  function setupAppMocks(language) {
    let opened = false;
    let caps = mockCapabilities({
      fingerprint: 'inst:20',
      hasWorkspace: false,
      canUndo: false,
      canRedo: false,
      language,
    });
    const workspace = mockWorkspace({
      name: 'TooltipEcu',
      dirty: true,
      integrationCandidate: false,
    });
    const projection = makeGuardProjection({ inputFingerprint: 'inst:20', dirty: true });
    const reply = (value, fp = caps.fingerprint) => ({
      value,
      capabilities: caps,
      inputFingerprint: fp,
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
            canUndo: true,
            canRedo: true,
            undoLabel: message('activity.apply'),
            redoLabel: message('backend.operation.apply_configuration_change'),
          };
          return reply(workspace);
        case 'workspace_view':
          return reply(opened ? workspace : null);
        case 'project_projection':
          return reply(projection);
        case 'undo_workspace':
          return reply({ workspace, projection, label: message('activity.apply') });
        case 'redo_workspace':
          return reply({ workspace, projection, label: message('activity.apply') });
        default:
          return reply(null);
      }
    });
  }

  test.each(['en', 'zh-CN'])(
    'isolates Monaco / ARIA textbox focus from Ctrl+Z/Y and formats bilingual Undo/Redo tooltips without [object Object] (%s)',
    async (language) => {
      previewLanguage(language);
      setupAppMocks(language);
      const view = render(createElement(App));

      const demoBtn = await waitFor(() => {
        const btn = view.getByTestId('welcome-demo-btn');
        expect(btn.disabled).toBe(false);
        return btn;
      });
      await act(async () => {
        fireEvent.click(demoBtn);
      });

      const historyGroup = await waitFor(() => view.getByTestId('toolbar-history-group'));
      const undoBtn = within(historyGroup).getByTestId('toolbar-undo');
      const redoBtn = within(historyGroup).getByTestId('toolbar-redo');

      const undoTip = undoBtn.getAttribute('data-tooltip-label');
      const redoTip = redoBtn.getAttribute('data-tooltip-label');
      expect(typeof undoTip).toBe('string');
      expect(typeof redoTip).toBe('string');
      expect(undoTip).toContain(translate('action.undo'));
      expect(undoTip).toContain(translate('activity.apply'));
      expect(undoTip).not.toContain('[object Object]');
      expect(redoTip).toContain(translate('action.redo'));
      expect(redoTip).not.toContain('[object Object]');

      // Mount a Monaco-style editor host and an ARIA textbox: global Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y
      // must NOT intercept keys while focus is inside either editable surface.
      const host = document.createElement('div');
      const monacoRoot = document.createElement('div');
      monacoRoot.className = 'monaco-editor';
      monacoRoot.tabIndex = 0;
      const monacoInput = document.createElement('textarea');
      monacoInput.className = 'inputarea';
      monacoRoot.appendChild(monacoInput);
      const ariaTextbox = document.createElement('div');
      ariaTextbox.setAttribute('role', 'textbox');
      ariaTextbox.tabIndex = 0;
      host.append(monacoRoot, ariaTextbox);
      document.body.appendChild(host);

      try {
        for (const el of [monacoRoot, monacoInput, ariaTextbox]) {
          act(() => el.focus());
          fireEvent.keyDown(el, { key: 'z', code: 'KeyZ', ctrlKey: true });
          fireEvent.keyDown(el, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });
          fireEvent.keyDown(el, { key: 'y', code: 'KeyY', ctrlKey: true });
        }
        expect(
          native.invoke.mock.calls.filter(
            ([cmd]) => cmd === 'undo_workspace' || cmd === 'redo_workspace',
          ),
        ).toHaveLength(0);
      } finally {
        host.remove();
      }
    },
    15_000,
  );
});

describe('Issue #1323 R3 Guards: ProductError.text staleDelivery & deleted-source OS errors', () => {
  test.each([['controller.error.staleDelivery'], ['backend.workbench.stale_delivery']])(
    'classifies ProductError(%s) via .text and fails closed with 0 retry RPCs when local identity and permissions stay unchanged',
    async (errorKey) => {
      const staleError = new ProductError(message(errorKey));
      expect(staleError.message).toBe('Product operation failed');
      expect(classifyRemediationApplyError(staleError)).toEqual({
        stale: true,
        kind: 'stale',
        reason: message('workflow.remediation.stalePreviewReason'),
      });

      const { batch, call, stateRef, capabilitiesRef } = createBatchHarness();
      call.mockResolvedValueOnce(makeFixPreview({ changeRevision: 'rev-r3-1' }));
      expect(
        await batch.planDiagnosticFixes(
          [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
          'single',
        ),
      ).toBe(true);

      // Keep local workspaceEpoch / inputFingerprint / definitionFingerprint and edit permission unchanged.
      call.mockRejectedValueOnce(staleError);
      expect(await batch.applyRemediationPreview()).toBe(false);

      const sessionAfterReject = stateRef.current.remediationPreview;
      expect(sessionAfterReject?.staleReason).toEqual(
        message('workflow.remediation.stalePreviewReason'),
      );
      expect(sessionAfterReject?.staleKind).toBe('stale');
      expect(
        getRemediationApplyBlockReason({
          session: sessionAfterReject,
          capabilities: capabilitiesRef.current,
          projection: stateRef.current.projection,
        }),
      ).toEqual({
        kind: 'stale',
        reason: message('workflow.remediation.stalePreviewReason'),
      });

      const rpcCountAfterFirstApply = call.mock.calls.length;
      expect(await batch.applyRemediationPreview()).toBe(false);
      expect(call.mock.calls.length - rpcCountAfterFirstApply).toBe(0);
    },
  );

  test.each([
    [
      'Linux plain Error (os error 2)',
      () => new Error('/workspace/Can.arxml: No such file or directory (os error 2)'),
    ],
    [
      'Linux ProductError (os error 2)',
      () => new ProductError('/workspace/Can.arxml: No such file or directory (os error 2)'),
    ],
    [
      'Windows plain Error (os error 2)',
      () =>
        new Error(
          'C:\\workspace\\Can.arxml: The system cannot find the file specified. (os error 2)',
        ),
    ],
    [
      'Windows ProductError (os error 2)',
      () =>
        new ProductError(
          'C:\\workspace\\Can.arxml: The system cannot find the file specified. (os error 2)',
        ),
    ],
  ])(
    'classifies externally deleted source %s as stale and blocks retry with 0 new RPCs',
    async (_label, buildError) => {
      const missingError = buildError();
      expect(classifyRemediationApplyError(missingError)).toEqual({
        stale: true,
        kind: 'stale',
        reason: message('workflow.remediation.stalePreviewReason'),
      });

      const { batch, call, stateRef, capabilitiesRef } = createBatchHarness();
      call.mockResolvedValueOnce(makeFixPreview({ changeRevision: 'rev-r3-missing' }));
      expect(
        await batch.planDiagnosticFixes(
          [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
          'single',
        ),
      ).toBe(true);

      call.mockRejectedValueOnce(missingError);
      expect(await batch.applyRemediationPreview()).toBe(false);

      const sessionAfterReject = stateRef.current.remediationPreview;
      expect(sessionAfterReject?.staleReason).toEqual(
        message('workflow.remediation.stalePreviewReason'),
      );
      expect(
        getRemediationApplyBlockReason({
          session: sessionAfterReject,
          capabilities: capabilitiesRef.current,
          projection: stateRef.current.projection,
        })?.kind,
      ).toBe('stale');

      const rpcCountAfterFirstApply = call.mock.calls.length;
      expect(await batch.applyRemediationPreview()).toBe(false);
      expect(call.mock.calls.length - rpcCountAfterFirstApply).toBe(0);
    },
  );

  test('also classifies Windows missing-path (os error 3) and ProductError array payload as stale', () => {
    expect(
      classifyRemediationApplyError(
        new Error('C:\\workspace\\ecu: The system cannot find the path specified. (os error 3)'),
      ).stale,
    ).toBe(true);
    expect(
      classifyRemediationApplyError(
        new ProductError([
          message('backend.arxml.source_unreadable', { path: '/workspace/Can.arxml' }),
          '/workspace/Can.arxml: No such file or directory (os error 2)',
        ]),
      ).stale,
    ).toBe(true);
  });

  test('keeps genuine transient IPC / transport errors retryable on the same preview until apply succeeds', async () => {
    for (const transient of [
      new Error('IPC transport temporarily unavailable'),
      new ProductError('IPC transport temporarily unavailable'),
      new Error('Request timed out after 5000ms'),
      new Error('Connection reset by peer (os error 104)'),
      new Error(
        'The process cannot access the file because it is being used by another process. (os error 32)',
      ),
    ]) {
      expect(classifyRemediationApplyError(transient)).toEqual({
        stale: false,
        kind: null,
        reason: null,
      });
    }

    const { batch, call, stateRef, capabilitiesRef, projection, workspace } = createBatchHarness();
    const { guidedDiag } = makeDiagnostics();
    const fixedProjection = makeGuardProjection({
      inputFingerprint: 'inst:2',
      dirty: true,
      fields: [makeField('CanTimeout', '100'), projection.fields[1]],
      diagnostics: [guidedDiag],
    });

    call.mockResolvedValueOnce(makeFixPreview({ changeRevision: 'rev-r3-retry' }));
    expect(
      await batch.planDiagnosticFixes(
        [{ diagnosticId: 'diag-auto-1', actionId: 'act-clamp-timeout' }],
        'single',
      ),
    ).toBe(true);

    // 1. Transient IPC failure does not mark staleReason or block retry.
    call.mockRejectedValueOnce(new Error('IPC transport temporarily unavailable'));
    expect(await batch.applyRemediationPreview()).toBe(false);
    expect(stateRef.current.remediationPreview?.staleReason).toBeNull();
    expect(stateRef.current.remediationPreviewError).not.toBeNull();
    expect(
      getRemediationApplyBlockReason({
        session: stateRef.current.remediationPreview,
        capabilities: capabilitiesRef.current,
        projection: stateRef.current.projection,
      }),
    ).toBeNull();

    // 2. Retry on the exact same preview succeeds without re-planning.
    call.mockResolvedValueOnce({
      projection: fixedProjection,
      selectionId: 'obj-can',
      createdIds: [],
      createdFields: [],
    });
    call.mockResolvedValueOnce({ ...workspace, dirty: true });
    expect(await batch.applyRemediationPreview()).toBe(true);
    expect(stateRef.current.remediationPreview).toBeNull();
    expect(stateRef.current.remediationPreviewError).toBeNull();
    expect(
      stateRef.current.projection.fields.find((f) => f.fieldId === 'CanTimeout')?.current.value
        .lexeme,
    ).toBe('100');
  });
});
