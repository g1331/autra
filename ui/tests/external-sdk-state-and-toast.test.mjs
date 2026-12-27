// @vitest-environment jsdom
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { deriveExternalSdkStatus } from '../src/features/delivery/externalSdkStatus';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { problemSummary } from '../src/app/feedback';
import { computePipelineStages } from '../src/app/StagePipeline';
import { createOperationRunner } from '../src/app/operationRunner';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { recordNotification } from '../src/app/notifications';
import App from '../src/app/App';

const nativeMock = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: nativeMock.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: nativeMock.open, confirm: vi.fn() }));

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
    import('../src/app/PreviewDialogs'),
    import('../src/features/views/ArchitectureCanvas'),
  ]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  nativeMock.invoke.mockReset();
  nativeMock.open.mockReset();
  previewLanguage('en');
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeProbeReport(sdkRoot, ready = true) {
  return {
    schema: 'autra-external-sdk-probe-v1',
    formatVersion: 1,
    sdkRoot,
    readyForConfigOnlyBuild: ready,
    scannedEntries: 18,
    skippedSymlinks: 0,
    truncated: false,
    enabledModules: ['Platform', 'Can', 'Com', 'Os'],
    requiredHeaders: [
      {
        header: 'Platform_Types.h',
        module: 'Platform',
        required: true,
        found: true,
        relativePaths: ['include/Platform_Types.h'],
      },
      {
        header: 'Can.h',
        module: 'Can',
        required: true,
        found: ready,
        relativePaths: ready ? ['mcal/Can/include/Can.h'] : [],
      },
    ],
    optionalHeaders: [],
    missingRequiredHeaders: ready ? [] : ['Can.h'],
    startupFiles: [],
    linkerScripts: [],
    cmakeFiles: [],
    discoveredIncludeDirs: ['include'],
    toolchains: [],
    cmakeIntegrationSnippet: `set(AUTRA_EXTERNAL_SDK_DIR "${sdkRoot}")`,
    boundaryNotice: 'Software seam probe only.',
  };
}

function makeMissingSdkDiagnostic(path) {
  return [
    {
      category: 'tool',
      code: 'EXTERNAL_SDK_DIRECTORY',
      file: null,
      object: null,
      message: { key: 'backend.external_sdk.directory_missing', params: { path } },
      remedy: { key: 'backend.external_sdk.directory_remedy', params: {} },
    },
  ];
}

function makeRealConfigDiagnostic() {
  return [
    {
      category: 'input',
      code: 'CAN_ID_CONFLICT',
      file: 'DemoEcu.arxml',
      object: '/Config/Can/CanHardwareObject_0',
      message: 'Duplicate CAN identifier 0x320',
      remedy: 'Assign a unique CAN identifier.',
    },
  ];
}

function createHarness(callImpl) {
  const store = createWorkbenchStore();
  const initialState = store.patch({
    workspace: {
      integrationCandidate: true,
      applicationInitialized: true,
      name: 'DemoEcu',
      dirty: false,
      files: [],
      issues: [],
    },
    deliveryMode: 'config-only',
    capabilities: {
      fingerprint: 'fp-1',
      target: 'linux-x64-controlled-v1',
      targets: ['linux-x64-controlled-v1'],
      nativeExecution: true,
      hasWorkspace: true,
      actions: [],
      projectPaths: {
        projectRoot: '/tmp/demo',
        defaultEcuOutputDirectory: '/tmp/demo/generated',
        ecuOutputDirectory: '/tmp/demo/generated',
        defaultBuildDirectory: '/tmp/demo/build',
        buildDirectory: '/tmp/demo/build',
        defaultDbcExportDirectory: '/tmp/demo/dbc',
        dbcExportDirectory: '/tmp/demo/dbc',
        defaultExternalSdkDirectory: '',
        externalSdkDirectory: null,
        hasLocalOverride: false,
      },
    },
  });
  const stateRef = { current: initialState };
  const patchState = (patch) => {
    stateRef.current = store.patch(patch);
  };
  const field = (key) => (next) => {
    const prev = stateRef.current[key];
    const resolved = typeof next === 'function' ? next(prev) : next;
    patchState({ [key]: resolved });
  };
  const operationLog = [];
  const call = vi.fn(async (command, payload) => {
    try {
      const value = await callImpl(command, payload);
      if (command === 'probe_external_sdk' || command === 'verify_external_sdk_build') {
        operationLog.push({ command, outcome: 'done', detail: null });
        patchState({ operationLog: [...operationLog] });
      }
      return value;
    } catch (error) {
      if (command === 'probe_external_sdk' || command === 'verify_external_sdk_build') {
        operationLog.push({ command, outcome: 'failed', detail: error });
        patchState({ operationLog: [...operationLog] });
      }
      throw error;
    }
  });
  const session = {
    get state() {
      return stateRef.current;
    },
    stateRef,
    capabilitiesRef: { current: stateRef.current.capabilities },
    epoch: { current: 1 },
    running: { current: false },
    externalSdkSeq: { current: 0 },
    pendingGuard: { current: null },
    pendingReplacement: { current: null },
    changeConfirmation: { current: null },
    catalogDecision: { current: null },
    field,
    patchState,
    call,
  };
  const markStage = vi.fn();
  const run = createOperationRunner(session, async () => {}, markStage);
  const actions = createDeliveryActions(session, {
    run,
    acceptView: vi.fn(),
    markStage,
    continueReplacement: vi.fn(async () => {}),
    unapplied: false,
    invalidateAfterEdit: vi.fn(),
    applyProject: vi.fn(),
    guardContext: vi.fn(async () => {}),
    replaceProject: vi.fn(async () => {}),
    acceptIntegration: vi.fn(),
  });
  return { store, stateRef, session, actions, call };
}

describe('#1062 External SDK 4-state model, interpolation, isolation & race safety', () => {
  test.each(['zh-CN', 'en'])(
    '%s: distinct invalid paths A -> B render real paths, actionable remedy, and never coalesce into x2',
    async (lang) => {
      previewLanguage(lang);
      const pathA = '/opt/vendor/missing-sdk-alpha';
      const pathB = '/opt/vendor/missing-sdk-beta';
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'probe_external_sdk') {
          throw makeMissingSdkDiagnostic(payload.sdkDirectory);
        }
        return null;
      });

      // Probe invalid path A
      harness.actions.changeExternalSdkDirectory(pathA);
      harness.actions.probeExternalSdk();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const afterA = harness.stateRef.current;
      expect(afterA.notifications).toHaveLength(1);
      expect(afterA.notifications[0].count).toBe(1);
      expect(afterA.notifications[0].fallbackText).toContain(pathA);
      expect(afterA.notifications[0].fallbackText).not.toContain('{path}');
      expect(afterA.notifications[0].fallbackText).not.toMatch(
        /stale-operation conflict|过期操作冲突/,
      );
      expect(afterA.notifications[0].focusAction).toBe('external-sdk-input');

      // Probe distinct invalid path B -> MUST NOT coalesce into x2
      harness.actions.changeExternalSdkDirectory(pathB);
      harness.actions.probeExternalSdk();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const afterB = harness.stateRef.current;
      expect(afterB.notifications).toHaveLength(2);
      expect(afterB.notifications[0].count).toBe(1);
      expect(afterB.notifications[0].fallbackText).toContain(pathB);
      expect(afterB.notifications[0].fallbackText).not.toContain(pathA);
      expect(afterB.notifications[0].fallbackText).not.toContain('{path}');
      expect(afterB.notifications[1].fallbackText).toContain(pathA);
      expect(afterB.externalSdkProbeError?.path).toBe(pathB);

      // Render toast and verify Focus SDK input button replaces Open Problems
      const onFocusSdk = vi.fn();
      const onOpenProblems = vi.fn();
      const onOpenLog = vi.fn();
      const view = render(
        createElement(
          TooltipProvider,
          null,
          createElement(WorkspaceNoticeToast, {
            notice: afterB.notice,
            noticeId: afterB.activeNoticeId,
            noticeSeq: afterB.activeNoticeSeq,
            count: afterB.notifications[0].count,
            hasProblems: true,
            onDismiss: vi.fn(),
            onOpenProblems,
            onOpenLog,
            onFocusExternalSdkInput: onFocusSdk,
          }),
        ),
      );
      const toast = view.getByTestId('workspace-notice-toast');
      expect(toast.textContent).toContain(pathB);
      expect(toast.textContent).not.toContain('{path}');
      expect(view.queryByTestId('notice-toast-count')).toBeNull();
      expect(within(toast).queryByText(translate('shell.toast.openProblems'))).toBeNull();
      const focusBtn = view.getByTestId('notice-toast-focus-sdk');
      expect(focusBtn.textContent).toBe(translate('action.focusExternalSdkInput'));
      fireEvent.click(focusBtn);
      expect(onFocusSdk).toHaveBeenCalledTimes(1);

      // Re-probing exact same path B twice DOES coalesce cleanly to x2
      const repeat = recordNotification(
        { notifications: afterB.notifications, activeNoticeSeq: afterB.activeNoticeSeq },
        afterB.notice,
      );
      expect(repeat.notifications).toHaveLength(2);
      expect(repeat.notifications[0].count).toBe(2);
    },
  );

  test.each(['zh-CN', 'en'])(
    '%s: failed SDK probe does not pollute Problems / Validate / Generate, preserves operationLog, and keeps real config blocking errors intact',
    async (lang) => {
      previewLanguage(lang);
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'probe_external_sdk') {
          throw makeMissingSdkDiagnostic(payload.sdkDirectory);
        }
        return null;
      });

      // 1. Clean config: probe failure must leave Problems & top-bar Validate/Generate clean
      harness.actions.changeExternalSdkDirectory('/opt/vendor/missing-clean');
      harness.actions.probeExternalSdk();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const stateAfterFail = harness.stateRef.current;
      expect(stateAfterFail.integrationIssues).toEqual([]);
      expect(stateAfterFail.operationLog).toHaveLength(1);
      expect(stateAfterFail.operationLog[0].command).toBe('probe_external_sdk');
      expect(stateAfterFail.operationLog[0].outcome).toBe('failed');

      const summary = problemSummary(stateAfterFail);
      expect(summary.problemCount).toBe(0);
      expect(summary.errorCount).toBe(0);

      const pipeline = computePipelineStages(
        {
          ...stateAfterFail,
          unapplied: false,
          errorCount: summary.errorCount,
          problemCount: summary.problemCount,
          openDocument: vi.fn(),
          requestSave: vi.fn(),
          setToolWindow: vi.fn(),
        },
        vi.fn(),
      );
      expect(pipeline.find((s) => s.id === 'validate')?.state).not.toBe('blocked');
      expect(pipeline.find((s) => s.id === 'generate')?.state).not.toBe('blocked');

      // Clear binding leaves everything clean and resets status to unbound
      harness.actions.clearExternalSdkDirectory();
      expect(harness.stateRef.current.externalSdkDirectory).toBe('');
      expect(harness.stateRef.current.externalSdkProbeError).toBeNull();
      expect(harness.stateRef.current.integrationIssues).toEqual([]);
      expect(
        deriveExternalSdkStatus({
          directory: harness.stateRef.current.externalSdkDirectory,
          probe: harness.stateRef.current.externalSdkProbe,
          probeError: harness.stateRef.current.externalSdkProbeError,
        }),
      ).toBe('unbound');

      // 2. Project with REAL config blocking error: SDK probe failure must NEVER clear or hide it
      const realError = makeRealConfigDiagnostic();
      harness.session.patchState({ integrationIssues: realError });
      harness.actions.changeExternalSdkDirectory('/opt/vendor/missing-with-real-err');
      harness.actions.probeExternalSdk();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(harness.stateRef.current.integrationIssues).toEqual(realError);
      const summaryWithReal = problemSummary(harness.stateRef.current);
      expect(summaryWithReal.errorCount).toBe(1);
      const pipelineWithReal = computePipelineStages(
        {
          ...harness.stateRef.current,
          unapplied: false,
          errorCount: summaryWithReal.errorCount,
          problemCount: summaryWithReal.problemCount,
          openDocument: vi.fn(),
          requestSave: vi.fn(),
          setToolWindow: vi.fn(),
        },
        vi.fn(),
      );
      expect(pipelineWithReal.find((s) => s.id === 'validate')?.state).toBe('blocked');
      expect(pipelineWithReal.find((s) => s.id === 'generate')?.state).toBe('blocked');
    },
  );

  test('out-of-order late probe response is ignored after path edit, newer probe, or clear binding', async () => {
    const reqA = deferred();
    const reqB = deferred();
    const harness = createHarness((cmd, payload) => {
      if (cmd === 'probe_external_sdk') {
        if (payload.sdkDirectory === '/opt/vendor/slow-a') return reqA.promise;
        if (payload.sdkDirectory === '/opt/vendor/fast-b') return reqB.promise;
      }
      return Promise.resolve(null);
    });

    // Start slow probe A
    harness.actions.changeExternalSdkDirectory('/opt/vendor/slow-a');
    harness.actions.probeExternalSdk();
    expect(harness.stateRef.current.externalSdkProbing).toBe(true);

    // Edit to fast-b and start probe B before A finishes
    harness.actions.changeExternalSdkDirectory('/opt/vendor/fast-b');
    harness.actions.probeExternalSdk();

    // B finishes first with a real pass
    reqB.resolve(makeProbeReport('/opt/vendor/fast-b', true));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.stateRef.current.externalSdkDirectory).toBe('/opt/vendor/fast-b');
    expect(harness.stateRef.current.externalSdkProbe?.readyForConfigOnlyBuild).toBe(true);
    expect(harness.stateRef.current.externalSdkProbeError).toBeNull();

    // Late rejection from slow A arrives out-of-order -> MUST be ignored
    reqA.reject(makeMissingSdkDiagnostic('/opt/vendor/slow-a'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.stateRef.current.externalSdkDirectory).toBe('/opt/vendor/fast-b');
    expect(harness.stateRef.current.externalSdkProbe?.sdkRoot).toBe('/opt/vendor/fast-b');
    expect(harness.stateRef.current.externalSdkProbeError).toBeNull();
    expect(harness.stateRef.current.notice?.tone).toBe('success');

    // Now test edit-after-real-pass immediately resetting to unprobed
    harness.actions.changeExternalSdkDirectory('/opt/vendor/fast-b-edited');
    expect(harness.stateRef.current.externalSdkProbe).toBeNull();
    expect(harness.stateRef.current.externalSdkProbeError).toBeNull();
    expect(
      deriveExternalSdkStatus({
        directory: harness.stateRef.current.externalSdkDirectory,
        probe: harness.stateRef.current.externalSdkProbe,
        probeError: harness.stateRef.current.externalSdkProbeError,
      }),
    ).toBe('unprobed');

    // Start another slow probe and Clear binding before it settles -> late pass MUST be ignored
    const reqC = deferred();
    harness.call.mockImplementationOnce(() => reqC.promise);
    harness.actions.probeExternalSdk();
    harness.actions.clearExternalSdkDirectory();
    reqC.resolve(makeProbeReport('/opt/vendor/fast-b-edited', true));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.stateRef.current.externalSdkDirectory).toBe('');
    expect(harness.stateRef.current.externalSdkProbe).toBeNull();
    expect(
      deriveExternalSdkStatus({
        directory: harness.stateRef.current.externalSdkDirectory,
        probe: harness.stateRef.current.externalSdkProbe,
        probeError: harness.stateRef.current.externalSdkProbeError,
      }),
    ).toBe('unbound');
  });

  test('re-probe recovers cleanly from failure to probe-passed, and UI renders all 4 honest states + inline focus', async () => {
    previewLanguage('en');
    let attempt = 0;
    const harness = createHarness(async (cmd, payload) => {
      if (cmd === 'probe_external_sdk') {
        attempt += 1;
        if (attempt === 1) throw makeMissingSdkDiagnostic(payload.sdkDirectory);
        if (attempt === 2) return makeProbeReport(payload.sdkDirectory, false);
        return makeProbeReport(payload.sdkDirectory, true);
      }
      return null;
    });

    const renderView = () => {
      const state = harness.stateRef.current;
      const controller = {
        ...state,
        ...harness.actions,
        native: true,
        unapplied: false,
        busy: null,
        commands: ['preview', 'preflight', 'build-ecu', 'verify-ecu'].map((id) => ({
          id,
          label: id,
          available: true,
          reason: '',
          run: vi.fn(),
        })),
        chooseDirectory: vi.fn(),
        openDocument: vi.fn(),
        changeTarget: vi.fn(),
        setGenerationKind: vi.fn(),
      };
      return createElement(
        TooltipProvider,
        null,
        createElement(IntegrationDelivery, { controller, active: true }),
      );
    };

    // 1. Unbound
    const view = render(renderView());
    expect(view.getByTestId('delivery-mode-external-sdk').getAttribute('data-sdk-status')).toBe(
      'unbound',
    );
    expect(view.getByTestId('delivery-mode-external-sdk').className).not.toContain('is-linked');

    // 2. Path entered (unprobed) — never highlighted as ready/linked
    harness.actions.changeExternalSdkDirectory('/opt/vendor/sdk-retry');
    view.rerender(renderView());
    expect(view.getByTestId('delivery-mode-external-sdk').getAttribute('data-sdk-status')).toBe(
      'unprobed',
    );
    expect(view.getByTestId('external-sdk-unprobed-hint')).toBeTruthy();

    // 3. Probe failed (missing dir) -> inline guidance with real path + focus button
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(renderView());
    expect(view.getByTestId('delivery-mode-external-sdk').getAttribute('data-sdk-status')).toBe(
      'probe-failed',
    );
    expect(view.getByTestId('external-sdk-probe-error-path').textContent).toContain(
      '/opt/vendor/sdk-retry',
    );
    const input = view.getByTestId('external-sdk-path-input');
    const focusSpy = vi.spyOn(input, 'focus');
    fireEvent.click(view.getByTestId('external-sdk-error-focus-btn'));
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // 4. Re-probe with missing headers -> still probe-failed (never false success)
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(renderView());
    expect(view.getByTestId('delivery-mode-external-sdk').getAttribute('data-sdk-status')).toBe(
      'probe-failed',
    );
    expect(view.getByTestId('external-sdk-missing-list')).toBeTruthy();

    // 5. Re-probe succeeds -> recovers cleanly to probe-passed
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(renderView());
    expect(view.getByTestId('delivery-mode-external-sdk').getAttribute('data-sdk-status')).toBe(
      'probe-passed',
    );
    expect(view.queryByTestId('external-sdk-probe-error')).toBeNull();
    expect(view.getByTestId('external-sdk-status-badge').textContent).toContain(
      translate('shell.delivery.externalSdkStatusPassedDetail'),
    );

    // 6. Edit after real pass -> immediately resets to unprobed
    fireEvent.change(input, { target: { value: '/opt/vendor/sdk-retry-v2' } });
    view.rerender(renderView());
    expect(view.getByTestId('delivery-mode-external-sdk').getAttribute('data-sdk-status')).toBe(
      'unprobed',
    );
    expect(view.queryByTestId('external-sdk-probe-result')).toBeNull();
  });

  test('CSS removes left accent stripes on Delivery mode cards and shared notice toasts while preserving crisp focus-visible rings', () => {
    const deliveryCss = readFileSync('src/features/delivery/IntegrationDelivery.css', 'utf8');
    const shellCss = readFileSync('src/app/Shell.css', 'utf8');

    expect(deliveryCss).not.toMatch(/\.delivery-mode-card[\s\S]*?inset\s+2px\s+0/);
    expect(deliveryCss).not.toMatch(/\.delivery-mode-card\.is-sdk-seam\.is-linked/);
    expect(deliveryCss).toMatch(
      /\.delivery-mode-card:focus-visible\s*\{[\s\S]*outline:\s*2px\s+solid/,
    );
    expect(deliveryCss).toMatch(
      /@media\s*\(max-width:\s*1280px\)[\s\S]*\.delivery-mode-card-tag\.is-secondary-tag\s*\{\s*display:\s*none;/,
    );

    const toastBlockMatch = shellCss.match(/\.notice-toast\s*\{[^}]*\}/);
    expect(toastBlockMatch).not.toBeNull();
    expect(toastBlockMatch[0]).not.toMatch(/border-left\s*:/);
    expect(toastBlockMatch[0]).toMatch(/border:\s*1px\s+solid/);
  });

  test('Focus SDK input on initial cross-page mount focuses SDK input strictly once and never re-steals focus when revisiting Delivery', () => {
    previewLanguage('en');
    const harness = createHarness(async () => null);
    const consumeExternalSdkFocus = (requestId) => {
      if (harness.stateRef.current.externalSdkFocusRequestId === requestId) {
        harness.session.patchState({ externalSdkFocusRequestId: null });
      }
    };
    const focusExternalSdkInput = () => {
      const nextSeq = harness.stateRef.current.externalSdkFocusSeq + 1;
      harness.session.patchState({
        externalSdkFocusSeq: nextSeq,
        externalSdkFocusRequestId: nextSeq,
      });
    };
    const makeController = () => ({
      ...harness.stateRef.current,
      ...harness.actions,
      native: true,
      unapplied: false,
      busy: null,
      consumeExternalSdkFocus,
      focusExternalSdkInput,
      commands: ['preview', 'preflight', 'build-ecu', 'verify-ecu'].map((id) => ({
        id,
        label: id,
        available: true,
        reason: '',
        run: vi.fn(),
      })),
      chooseDirectory: vi.fn(),
      openDocument: vi.fn(),
      changeTarget: vi.fn(),
      setGenerationKind: vi.fn(),
    });

    // Trigger Focus SDK input BEFORE IntegrationDelivery / ExternalSdkSeamSection is mounted
    // (simulates clicking Focus SDK input from another document tab or after toast closes).
    focusExternalSdkInput();
    expect(harness.stateRef.current.externalSdkFocusRequestId).toBe(1);

    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    // Fresh initial mount of Delivery view with the pending focusRequestId
    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(
          'div',
          null,
          createElement('button', { type: 'button', 'data-testid': 'outside-control' }, 'Outside'),
          createElement(IntegrationDelivery, { controller: makeController(), active: true }),
        ),
      ),
    );
    const sdkInput = view.getByTestId('external-sdk-path-input');
    expect(view.getByTestId('ecu-delivery').hidden).toBe(false);
    expect(document.activeElement).toBe(sdkInput);
    expect(scrollSpy).toHaveBeenCalled();
    // Request was consumed strictly once after mounting and focusing the input
    expect(harness.stateRef.current.externalSdkFocusRequestId).toBeNull();

    // Leave Delivery (unmount it) and focus an outside control
    const outsideBtn = view.getByTestId('outside-control');
    view.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(
          'div',
          null,
          createElement('button', { type: 'button', 'data-testid': 'outside-control' }, 'Outside'),
        ),
      ),
    );
    outsideBtn.focus();
    expect(document.activeElement).toBe(outsideBtn);

    // Revisit Delivery (fresh remount) -> MUST NOT re-steal focus once consumed
    scrollSpy.mockClear();
    view.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(
          'div',
          null,
          createElement('button', { type: 'button', 'data-testid': 'outside-control' }, 'Outside'),
          createElement(IntegrationDelivery, { controller: makeController(), active: true }),
        ),
      ),
    );
    expect(document.activeElement).toBe(outsideBtn);
    expect(scrollSpy).not.toHaveBeenCalled();

    // Triggering Focus SDK input a second time issues a new requestId and focuses again
    focusExternalSdkInput();
    expect(harness.stateRef.current.externalSdkFocusRequestId).toBe(2);
    view.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(
          'div',
          null,
          createElement('button', { type: 'button', 'data-testid': 'outside-control' }, 'Outside'),
          createElement(IntegrationDelivery, { controller: makeController(), active: true }),
        ),
      ),
    );
    expect(document.activeElement).toBe(view.getByTestId('external-sdk-path-input'));
    expect(harness.stateRef.current.externalSdkFocusRequestId).toBeNull();
  });

  test('Cross-mode Focus SDK input in Standalone Virtual ECU preserves mode and existing generation/build/run results', async () => {
    previewLanguage('en');
    localStorage.setItem('autra.language', 'en');
    let opened = false;
    let deliveryMode = 'config-only';
    const capabilities = () => ({
      fingerprint: 'fp-cross-mode',
      target: 'linux-x64-controlled-v1',
      targets: ['linux-x64-controlled-v1'],
      nativeExecution: true,
      hasWorkspace: opened,
      settingsError: null,
      executionTools: {
        cmake: '/usr/bin/cmake',
        ninja: '/usr/bin/ninja',
        compiler: '/usr/bin/gcc',
      },
      configuredExecutionTools: null,
      toolError: null,
      environmentOverrides: [],
      operation: null,
      ruleSetIdentity: null,
      ruleError: null,
      ruleCoverage: [],
      definitionFingerprint: 'def-cross',
      appearance: 'light',
      language: 'en',
      deliveryMode,
      withAppTests: false,
      projectPaths: {
        projectRoot: '/tmp/demo',
        defaultEcuOutputDirectory: '/tmp/demo/generated',
        ecuOutputDirectory: '/tmp/demo/generated',
        defaultBuildDirectory: '/tmp/demo/build',
        buildDirectory: '/tmp/demo/build',
        defaultDbcExportDirectory: '/tmp/demo/dbc',
        dbcExportDirectory: '/tmp/demo/dbc',
        defaultExternalSdkDirectory: '',
        externalSdkDirectory: null,
        hasLocalOverride: false,
      },
      actions: ['open', 'create', 'edit', 'save', 'validate', 'generate', 'build', 'verify'].map(
        (action) => ({ action, available: true, reason: null }),
      ),
      verificationMode: false,
    });
    const reply = (value) => ({
      value,
      capabilities: capabilities(),
      inputFingerprint: 'fp-cross-mode',
    });
    nativeMock.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return capabilities();
      if (command === 'take_pending_external_open') return null;
      if (command === 'list_recent_projects') return [];
      if (command === 'open_demo_ecu_project') {
        opened = true;
        return reply({
          integrationCandidate: true,
          applicationInitialized: true,
          name: 'DemoEcu',
          dirty: false,
          files: [],
          issues: [],
        });
      }
      if (command === 'project_projection') {
        return reply({
          workspaceEpoch: 'epoch-1',
          profile: 'singlecore-ecu-v1',
          release: 'R24-11',
          inputFingerprint: 'fp-cross-mode',
          definitionFingerprint: 'def-cross',
          projectPath: '/tmp/demo',
          dirty: false,
          sources: [],
          objects: [],
          fields: [],
          references: [],
          diagnostics: [],
          validation: [],
          capabilities: [],
          referenceCandidates: [],
          instanceDefinitions: [],
          extensionDefinitions: [],
        });
      }
      if (command === 'inspect_integration') {
        return reply({
          profile: 'singlecore-ecu-v1',
          diagnostics: [],
          description: {
            sources: [],
            composition: { components: [{ component: '/App/Demo', instance: '/App/Comp/Demo' }] },
            schedule: { entities: [{ application: true, periodMs: 10 }] },
            signals: [{ port: '/App/Demo/Rx', canId: 0x320, receive: true, dlc: 8 }],
          },
        });
      }
      if (command === 'testbench_status') {
        return reply({ state: 'stopped', freshness: 'missing', log: '', channels: [] });
      }
      if (command === 'select_delivery_mode') {
        deliveryMode = args.mode;
        return reply(null);
      }
      if (command === 'probe_external_sdk') {
        throw makeMissingSdkDiagnostic(args.sdkDirectory);
      }
      if (command === 'preview_ecu_project') {
        return reply({
          outputDirectory: '/tmp/demo/generated',
          revision: 'rev-1',
          files: [{ path: 'generated/src/Com_PBcfg.c', status: 'added', before: null, after: '' }],
        });
      }
      if (command === 'generate_ecu_project') {
        return reply({
          outputDirectory: '/tmp/demo/generated',
          files: ['generated/src/Com_PBcfg.c'],
          issues: [],
        });
      }
      if (command === 'build_ecu') {
        return reply({
          binaryPath: '/tmp/demo/build/ecu_host',
          log: 'Built ecu_host cleanly',
        });
      }
      if (command === 'verify_ecu') {
        return reply({
          passed: true,
          log: 'Verified virtual ECU cleanly',
        });
      }
      return reply(null);
    });

    Element.prototype.scrollIntoView = vi.fn();
    const view = render(createElement(App));
    const demoBtn = await waitFor(() => view.getByTestId('welcome-demo-btn'));
    fireEvent.click(demoBtn);
    await waitFor(() => expect(view.getByTestId('stage-pipeline')).toBeTruthy());

    // Open Source delivery (starts in config-only)
    fireEvent.click(
      within(view.getByTestId('stage-pipeline')).getByRole('button', {
        name: translate('action.confirmGenerate'),
      }),
    );
    await waitFor(() => expect(view.getByTestId('external-sdk-path-input')).toBeTruthy());

    // Trigger an SDK probe error in Config-Only -> recorded in notifications with focusAction
    fireEvent.change(view.getByTestId('external-sdk-path-input'), {
      target: { value: '/opt/vendor/missing-cross-mode' },
    });
    fireEvent.click(view.getByTestId('external-sdk-probe-btn'));
    await waitFor(() => expect(view.getByTestId('notice-toast-focus-sdk')).toBeTruthy());

    // First verify cross-page Focus SDK input in Config-Only mode: navigate away to Architecture,
    // click Focus SDK input on the toast, and verify initial mount focuses external-sdk-path-input!
    fireEvent.click(
      within(view.container.querySelector('.tool-rail')).getByRole('button', {
        name: translate('shell.document.architecture'),
      }),
    );
    await waitFor(() => expect(view.queryByTestId('ecu-delivery')).toBeNull());
    fireEvent.click(view.getByTestId('notice-toast-focus-sdk'));
    await waitFor(() => {
      const input = view.getByTestId('external-sdk-path-input');
      expect(document.activeElement).toBe(input);
    });

    // Switch to Standalone Virtual ECU and complete generate + build + verify
    fireEvent.click(view.getByTestId('delivery-mode-standalone-virtual-ecu'));
    await waitFor(() =>
      expect(
        view.getByTestId('delivery-mode-standalone-virtual-ecu').getAttribute('aria-checked'),
      ).toBe('true'),
    );
    fireEvent.click(
      within(view.getByTestId('ecu-delivery')).getByRole('button', {
        name: translate('action.previewSource'),
      }),
    );
    const previewDialog = await waitFor(
      () => {
        const dialog = document.querySelector('[role="dialog"]');
        expect(dialog).not.toBeNull();
        return dialog;
      },
      { timeout: 5000 },
    );
    fireEvent.click(
      within(previewDialog).getByRole('button', { name: translate('action.confirmExport') }),
    );
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

    fireEvent.click(
      within(view.getByTestId('ecu-delivery')).getByRole('button', {
        name: translate('action.build'),
      }),
    );
    await waitFor(() =>
      expect(view.getByTestId('ecu-delivery').textContent).toContain('Built ecu_host cleanly'),
    );

    fireEvent.click(
      within(view.getByTestId('ecu-delivery')).getByRole('button', {
        name: translate('action.verifyHost'),
      }),
    );
    await waitFor(() =>
      expect(view.getByTestId('ecu-delivery').textContent).toContain(
        'Verified virtual ECU cleanly',
      ),
    );

    // Navigate away to Architecture so Delivery is unmounted
    fireEvent.click(
      within(view.container.querySelector('.tool-rail')).getByRole('button', {
        name: translate('shell.document.architecture'),
      }),
    );
    await waitFor(() => expect(view.queryByTestId('ecu-delivery')).toBeNull());

    // Open Notification Center and click Focus SDK input on the earlier SDK probe error
    const selectModeCallsBefore = nativeMock.invoke.mock.calls.filter(
      ([cmd]) => cmd === 'select_delivery_mode',
    ).length;
    fireEvent.click(view.getByTestId('statusbar-notifications-trigger'));
    const focusFromCenter = await waitFor(() => view.getByTestId('notification-item-focus-sdk'));
    fireEvent.click(focusFromCenter);

    // Delivery opens WITHOUT switching mode and WITHOUT wiping generate/build/verify results
    await waitFor(() => expect(view.getByTestId('ecu-delivery')).toBeTruthy());
    expect(
      nativeMock.invoke.mock.calls.filter(([cmd]) => cmd === 'select_delivery_mode').length,
    ).toBe(selectModeCallsBefore);
    expect(
      view.getByTestId('delivery-mode-standalone-virtual-ecu').getAttribute('aria-checked'),
    ).toBe('true');
    expect(view.getByTestId('delivery-mode-config-only').getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(view.getByTestId('ecu-delivery').textContent).toContain('Built ecu_host cleanly');
    expect(view.getByTestId('ecu-delivery').textContent).toContain('Verified virtual ECU cleanly');
    expect(document.activeElement).toBe(view.getByTestId('delivery-mode-external-sdk'));
  }, 30_000);
});
