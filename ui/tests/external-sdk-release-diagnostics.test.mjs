// @vitest-environment jsdom
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { createOperationRunner } from '../src/app/operationRunner';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { createProjectActions } from '../src/features/project/projectActions';
import { deriveExternalSdkStatus } from '../src/features/delivery/externalSdkStatus';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { chooseSelectOption } from './support/select.mjs';
import { createMockIpcDispatcher } from './fixtures/ui-states/mock-ipc-bridge.mjs';
import { makeCapabilities } from './fixtures/ui-states/helpers.mjs';
import {
  buildExternalSdkMissingHeadersProbe,
  buildExternalSdkReleaseProbe,
} from './fixtures/ui-states/views-advanced.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn(), confirm: vi.fn() }));

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  previewLanguage('en');
  vi.restoreAllMocks();
});

const CONFLICT_DIAGNOSTIC =
  'Conflicting external SDK AUTOSAR releases detected: 4.4 (include/Platform_Types.h); 4.7 (mcal/Can/include/Can.h). Align external SDK headers to a single supported release: 4.4 (R4.4), 4.7 (R21-11), or 4.10 (R24-11).';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeReleaseProbeReport({
  sdkRoot = '/opt/external-sdks/cortex-m4-mcal-sdk',
  readyForConfigOnlyBuild = true,
  missingRequiredHeaders = [],
  detectedAutosarRelease = null,
  autosarReleaseDiagnostic = null,
  effectiveMinor = null,
} = {}) {
  const minorLine =
    effectiveMinor === 4 || effectiveMinor === 7
      ? `set(AUTRA_EXTERNAL_MCAL_AR_MINOR "${effectiveMinor}" CACHE STRING "" FORCE)\n`
      : '';
  return {
    schema: 'autra-external-sdk-probe-v1',
    formatVersion: 1,
    sdkRoot,
    readyForConfigOnlyBuild,
    scannedEntries: 64,
    skippedSymlinks: 0,
    truncated: false,
    enabledModules: ['Platform', 'Can', 'Com', 'Os'],
    requiredHeaders: [
      {
        header: 'Platform_Types.h',
        module: 'Platform',
        required: true,
        found: !missingRequiredHeaders.includes('Platform_Types.h'),
        relativePaths: missingRequiredHeaders.includes('Platform_Types.h')
          ? []
          : ['include/Platform_Types.h'],
      },
      {
        header: 'Compiler.h',
        module: 'Platform',
        required: true,
        found: !missingRequiredHeaders.includes('Compiler.h'),
        relativePaths: missingRequiredHeaders.includes('Compiler.h') ? [] : ['include/Compiler.h'],
      },
      {
        header: 'Can.h',
        module: 'Can',
        required: true,
        found: !missingRequiredHeaders.includes('Can.h'),
        relativePaths: missingRequiredHeaders.includes('Can.h') ? [] : ['mcal/Can/include/Can.h'],
      },
    ],
    optionalHeaders: [],
    missingRequiredHeaders,
    detectedAutosarRelease,
    autosarReleaseDiagnostic,
    startupFiles: ['startup/startup_m4.s'],
    linkerScripts: ['linker/mcu_flash.ld'],
    cmakeFiles: ['CMakeLists.txt'],
    discoveredIncludeDirs: ['include', 'mcal/Can/include'],
    toolchains: [{ name: 'cmake', role: 'build-system', found: true, path: '/usr/bin/cmake' }],
    cmakeIntegrationSnippet:
      `# Autra Config-Only GenData + External Vendor SDK CMake seam\n` +
      `set(AUTRA_EXTERNAL_SDK_DIR "${sdkRoot}")\n` +
      minorLine +
      `include("\${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake")\n`,
    boundaryNotice: 'Software seam probe only.',
  };
}

function createHarness(callImpl) {
  const store = createWorkbenchStore();
  const initialState = store.patch({
    workspace: {
      integrationCandidate: true,
      applicationInitialized: true,
      name: 'ReleaseSeamEcu',
      dirty: false,
      files: [],
      issues: [],
    },
    deliveryMode: 'config-only',
    capabilities: {
      fingerprint: 'fp-release-1',
      target: 'linux-x64-controlled-v1',
      targets: ['linux-x64-controlled-v1'],
      nativeExecution: true,
      hasWorkspace: true,
      deliveryMode: 'config-only',
      withAppTests: false,
      actions: [],
      projectPaths: {
        projectRoot: '/workspace/release-seam',
        defaultEcuOutputDirectory: '/workspace/release-seam/generated',
        ecuOutputDirectory: '/workspace/release-seam/generated',
        defaultBuildDirectory: '/workspace/release-seam/build',
        buildDirectory: '/workspace/release-seam/build',
        defaultDbcExportDirectory: '/workspace/release-seam/dbc',
        dbcExportDirectory: '/workspace/release-seam/dbc',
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
  const call = vi.fn(async (command, payload) => callImpl(command, payload));
  const session = {
    get state() {
      return stateRef.current;
    },
    stateRef,
    capabilitiesRef: { current: stateRef.current.capabilities },
    epoch: { current: 1 },
    running: { current: false },
    externalSdkSeq: { current: 0 },
    preferencePersistQueue: { current: { tail: Promise.resolve(), pending: 0 } },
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
  const deliveryDeps = {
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
  };
  const createActions = () => createDeliveryActions(session, deliveryDeps);
  const actions = createActions();
  const projectActions = createProjectActions(session, {
    invalidateOperation: () => {
      session.epoch.current += 1;
      session.externalSdkSeq.current += 1;
    },
    acceptView: vi.fn(),
    refreshProjection: vi.fn(async () => {}),
    run,
    invalidateAfterEdit: vi.fn(),
    acceptIntegration: vi.fn(),
    prepareChanges: vi.fn(async () => {}),
    previewIntegrationSave: vi.fn(),
    saveProject: vi.fn(),
    directSaveIntegration: vi.fn(),
    directSaveProject: vi.fn(),
  });

  const chooseDirectory = vi.fn();
  const renderDelivery = () => {
    const controller = {
      ...stateRef.current,
      ...actions,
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
      chooseDirectory,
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

  return {
    store,
    stateRef,
    session,
    actions,
    createActions,
    projectActions,
    call,
    chooseDirectory,
    renderDelivery,
  };
}

describe('#1159 External SDK AUTOSAR release diagnostics & Radix override seam', () => {
  test.each(['zh-CN', 'en'])(
    '%s: required headers present + autosarReleaseDiagnostic shows honest release-confirmation state and never renders 0 missing headers',
    async (lang) => {
      previewLanguage(lang);
      const sdkPath = '/opt/external-sdks/mixed-r44-r47';
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'probe_external_sdk') {
          expect(payload).toEqual({ sdkDirectory: sdkPath, externalMcalArMinor: null });
          return makeReleaseProbeReport({
            sdkRoot: sdkPath,
            readyForConfigOnlyBuild: false,
            missingRequiredHeaders: [],
            detectedAutosarRelease: null,
            autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
          });
        }
        return null;
      });

      harness.actions.changeExternalSdkDirectory(sdkPath);
      harness.actions.probeExternalSdk();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const status = deriveExternalSdkStatus({
        directory: harness.stateRef.current.externalSdkDirectory,
        probe: harness.stateRef.current.externalSdkProbe,
        probeError: harness.stateRef.current.externalSdkProbeError,
      });
      expect(status).toBe('release-confirmation');

      const view = render(harness.renderDelivery());
      expect(view.container.querySelectorAll('select')).toHaveLength(0);

      const badge = view.getByTestId('external-sdk-status-badge');
      expect(badge.getAttribute('data-sdk-status')).toBe('release-confirmation');
      expect(badge.textContent).toContain(
        translate('shell.delivery.externalSdkStatusReleaseNeeded'),
      );
      expect(badge.textContent).not.toMatch(/0\s*required|缺失\s*0|缺少\s*0/);
      expect(view.container.textContent).not.toMatch(
        /0\s*required\s*header|缺失\s*0\s*项|缺少\s*0\s*个/i,
      );
      expect(view.queryByTestId('external-sdk-missing-list')).toBeNull();

      const diagnosticCallout = view.getByTestId('external-sdk-release-diagnostic');
      expect(diagnosticCallout.getAttribute('role')).toBe('alert');
      expect(diagnosticCallout.textContent).toContain(CONFLICT_DIAGNOSTIC);

      const modeCard = view.getByTestId('delivery-mode-external-sdk');
      expect(modeCard.getAttribute('data-sdk-status')).toBe('release-confirmation');
      expect(view.getByTestId('delivery-mode-external-sdk-status').textContent).toBe(
        translate('shell.delivery.externalSdkStatusReleaseCard'),
      );

      // Probe notice must NOT report an empty missing-headers list.
      const noticeText = harness.stateRef.current.notifications[0]?.fallbackText ?? '';
      expect(noticeText).not.toMatch(/缺失必选头文件：。|missing required header\(s\):\s*\./i);
    },
  );

  test.each(['zh-CN', 'en'])(
    '%s: switching Radix SelectField to R21-11 (4.7) auto-reprobes, unblocks readiness, updates CMake snippet, and forwards override to verify build',
    async (lang) => {
      previewLanguage(lang);
      const sdkPath = '/opt/external-sdks/mixed-r44-r47';
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'probe_external_sdk') {
          const minor = payload.externalMcalArMinor;
          if (minor === 7) {
            return makeReleaseProbeReport({
              sdkRoot: sdkPath,
              readyForConfigOnlyBuild: true,
              missingRequiredHeaders: [],
              detectedAutosarRelease: null,
              autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
              effectiveMinor: 7,
            });
          }
          return makeReleaseProbeReport({
            sdkRoot: sdkPath,
            readyForConfigOnlyBuild: false,
            missingRequiredHeaders: [],
            detectedAutosarRelease: null,
            autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
          });
        }
        if (cmd === 'verify_external_sdk_build') {
          return {
            passed: true,
            sdkRoot: sdkPath,
            stage: 'passed',
            durationMs: 145,
            compiledUnits: 6,
            missingRequiredHeaders: [],
            summary: 'Config-Only GenData CMake seam compiled 6 unit(s) cleanly.',
            log: 'OK',
            boundaryNotice: 'Software seam probe only.',
          };
        }
        return null;
      });

      harness.actions.changeExternalSdkDirectory(sdkPath);
      harness.actions.probeExternalSdk();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const view = render(harness.renderDelivery());
      expect(view.getByTestId('external-sdk-status-badge').getAttribute('data-sdk-status')).toBe(
        'release-confirmation',
      );
      expect(view.getByTestId('external-sdk-release-diagnostic')).toBeTruthy();

      // Switch Radix SelectField to R21-11 (4.7)
      const selectTrigger = view.container.querySelector(
        '[data-select-name="externalMcalArMinor"]',
      );
      expect(selectTrigger).not.toBeNull();
      expect(selectTrigger.getAttribute('role')).toBe('combobox');
      expect(document.querySelectorAll('select')).toHaveLength(0);

      chooseSelectOption(selectTrigger, '7');
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      view.rerender(harness.renderDelivery());

      expect(document.querySelectorAll('select')).toHaveLength(0);
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
      expect(harness.call).toHaveBeenCalledWith('probe_external_sdk', {
        sdkDirectory: sdkPath,
        externalMcalArMinor: 7,
      });

      expect(view.getByTestId('external-sdk-status-badge').getAttribute('data-sdk-status')).toBe(
        'probe-passed',
      );
      expect(view.queryByTestId('external-sdk-release-diagnostic')).toBeNull();
      const overrideNote = view.getByTestId('external-sdk-release-override-note');
      expect(overrideNote.textContent).toContain(
        translate('shell.delivery.externalSdkReleaseOverriddenTitle', {
          release: 'R21-11 (4.7)',
        }),
      );
      expect(overrideNote.textContent).toContain(
        translate('shell.delivery.externalSdkReleaseOriginalDiagnosticLabel'),
      );
      expect(overrideNote.textContent).toContain(CONFLICT_DIAGNOSTIC);
      const releaseBadge = view.getByTestId('external-sdk-release-badge');
      expect(releaseBadge.textContent).toContain('R21-11 (4.7)');
      expect(releaseBadge.textContent).toContain(
        lang === 'zh-CN' ? '显式覆盖' : 'Explicit override',
      );
      expect(view.getByTestId('external-sdk-cmake-snippet').textContent).toContain(
        'set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)',
      );

      // Click verify build -> forwards externalMcalArMinor: 7
      await act(async () => {
        fireEvent.click(view.getByTestId('external-sdk-verify-btn'));
        await Promise.resolve();
        await Promise.resolve();
      });
      view.rerender(harness.renderDelivery());
      expect(harness.call).toHaveBeenCalledWith('verify_external_sdk_build', {
        sdkDirectory: sdkPath,
        externalMcalArMinor: 7,
      });
      expect(view.getByTestId('external-sdk-build-result').textContent).toContain('6');
    },
  );

  test.each(['zh-CN', 'en'])(
    '%s: auto-detected 4.7 ready state displays detected AUTOSAR release clearly',
    async (lang) => {
      previewLanguage(lang);
      const sdkPath = '/opt/external-sdks/coherent-r21-11';
      const harness = createHarness(async (cmd) => {
        if (cmd === 'probe_external_sdk') {
          return makeReleaseProbeReport({
            sdkRoot: sdkPath,
            readyForConfigOnlyBuild: true,
            missingRequiredHeaders: [],
            detectedAutosarRelease: '4.7',
            autosarReleaseDiagnostic: null,
            effectiveMinor: 7,
          });
        }
        return null;
      });

      harness.actions.changeExternalSdkDirectory(sdkPath);
      harness.actions.probeExternalSdk();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const view = render(harness.renderDelivery());
      expect(view.getByTestId('external-sdk-status-badge').getAttribute('data-sdk-status')).toBe(
        'probe-passed',
      );
      const releaseBadge = view.getByTestId('external-sdk-release-badge');
      expect(releaseBadge.textContent).toContain('R21-11 (4.7)');
      expect(releaseBadge.textContent).toContain(lang === 'zh-CN' ? '自动探测' : 'Auto-detected');
      expect(view.queryByTestId('external-sdk-release-diagnostic')).toBeNull();
      expect(view.queryByTestId('external-sdk-release-override-note')).toBeNull();
    },
  );

  test('rapid release switching ignores stale out-of-order probe responses', async () => {
    const sdkPath = '/opt/external-sdks/rapid-switch';
    const slowR44 = deferred();
    const fastR21 = deferred();
    const harness = createHarness((cmd, payload) => {
      if (cmd === 'probe_external_sdk') {
        if (payload.externalMcalArMinor === 4) return slowR44.promise;
        if (payload.externalMcalArMinor === 7) return fastR21.promise;
      }
      return Promise.resolve(null);
    });

    harness.actions.changeExternalSdkDirectory(sdkPath);
    harness.actions.changeExternalMcalArMinor(4);
    harness.actions.changeExternalMcalArMinor(7);

    // Newer 4.7 finishes first
    fastR21.resolve(
      makeReleaseProbeReport({
        sdkRoot: sdkPath,
        readyForConfigOnlyBuild: true,
        effectiveMinor: 7,
      }),
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
    expect(harness.stateRef.current.externalSdkProbe?.cmakeIntegrationSnippet).toContain(
      'AUTRA_EXTERNAL_MCAL_AR_MINOR "7"',
    );

    // Stale 4.4 arrives late -> must be ignored
    slowR44.resolve(
      makeReleaseProbeReport({
        sdkRoot: sdkPath,
        readyForConfigOnlyBuild: true,
        effectiveMinor: 4,
      }),
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
    expect(harness.stateRef.current.externalSdkProbe?.cmakeIntegrationSnippet).toContain(
      'AUTRA_EXTERNAL_MCAL_AR_MINOR "7"',
    );
  });

  test('workspace open/switch/close, clear binding, and restore defaults reset externalMcalArMinor to null', async () => {
    const harness = createHarness(async (cmd) => {
      if (cmd === 'close_project' || cmd === 'reset_project_preferences') return null;
      return null;
    });

    // 1. Clear binding resets externalMcalArMinor
    harness.actions.changeExternalMcalArMinor(7);
    expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
    harness.actions.clearExternalSdkDirectory();
    expect(harness.stateRef.current.externalMcalArMinor).toBeNull();

    // 2. Workspace open / switch (applyProject) resets externalMcalArMinor
    harness.actions.changeExternalMcalArMinor(4);
    expect(harness.stateRef.current.externalMcalArMinor).toBe(4);
    harness.projectActions.applyProject({
      integrationCandidate: true,
      applicationInitialized: true,
      name: 'OtherWorkspace',
      dirty: false,
      files: [],
      issues: [],
    });
    expect(harness.stateRef.current.externalMcalArMinor).toBeNull();

    // 3. Close workspace (startProject) resets externalMcalArMinor
    harness.actions.changeExternalMcalArMinor(10);
    expect(harness.stateRef.current.externalMcalArMinor).toBe(10);
    await harness.projectActions.startProject('empty');
    expect(harness.stateRef.current.externalMcalArMinor).toBeNull();

    // 4. Restore delivery defaults resets externalMcalArMinor
    harness.actions.changeExternalMcalArMinor(7);
    expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
    harness.actions.restoreDeliveryDefaults();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.stateRef.current.externalMcalArMinor).toBeNull();
  });

  test('defensive status never renders 0 missing headers even without diagnostic, and release badge covers 4.4 / 4.10 / default', async () => {
    previewLanguage('zh-CN');
    const sdkPath = '/opt/external-sdks/defensive-check';
    let nextReport = makeReleaseProbeReport({
      sdkRoot: sdkPath,
      readyForConfigOnlyBuild: false,
      missingRequiredHeaders: [],
      detectedAutosarRelease: null,
      autosarReleaseDiagnostic: null,
    });
    const harness = createHarness(async (cmd) => {
      if (cmd === 'probe_external_sdk') return nextReport;
      return null;
    });

    // Changing release with empty path updates state without firing probe IPC
    harness.actions.changeExternalMcalArMinor(4);
    expect(harness.stateRef.current.externalMcalArMinor).toBe(4);
    expect(harness.call).not.toHaveBeenCalled();

    // Reset back to Auto, enter path, probe defensive not-ready report with 0 missing headers
    harness.actions.changeExternalMcalArMinor(null);
    harness.actions.changeExternalSdkDirectory(sdkPath);
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const view = render(harness.renderDelivery());
    expect(view.getByTestId('external-sdk-status-badge').textContent).toBe(
      translate('shell.delivery.externalSdkStatusFailed'),
    );
    expect(view.container.textContent).not.toMatch(/缺失\s*0|缺少\s*0|0\s*required/i);

    // Auto-detected 4.4
    nextReport = makeReleaseProbeReport({
      sdkRoot: sdkPath,
      readyForConfigOnlyBuild: true,
      detectedAutosarRelease: '4.4',
      effectiveMinor: 4,
    });
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(harness.renderDelivery());
    expect(view.getByTestId('external-sdk-release-badge').textContent).toContain('R4.4 (4.4)');

    // No detected release macros + no diagnostic -> strict R24-11 (4.10) default badge
    nextReport = makeReleaseProbeReport({
      sdkRoot: sdkPath,
      readyForConfigOnlyBuild: true,
      detectedAutosarRelease: null,
      autosarReleaseDiagnostic: null,
    });
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(harness.renderDelivery());
    expect(view.getByTestId('external-sdk-release-badge').textContent).toContain('R24-11 (4.10)');
  });

  test.each(['direct-input', 'browse-picker'])(
    'switching SDK directory from A (override 7) to B via %s resets externalMcalArMinor to null for probe & verify and surfaces SDK B conflict',
    async (mode) => {
      previewLanguage('zh-CN');
      const sdkA = '/opt/external-sdks/sdk-alpha';
      const sdkB = '/opt/external-sdks/sdk-beta';
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'probe_external_sdk') {
          const minor = payload.externalMcalArMinor;
          return makeReleaseProbeReport({
            sdkRoot: payload.sdkDirectory,
            readyForConfigOnlyBuild: minor === 7,
            missingRequiredHeaders: [],
            detectedAutosarRelease: null,
            autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
            effectiveMinor: minor,
          });
        }
        if (cmd === 'verify_external_sdk_build') {
          return {
            passed: false,
            sdkRoot: payload.sdkDirectory,
            stage: 'probe',
            durationMs: 10,
            compiledUnits: 0,
            missingRequiredHeaders: [],
            summary: CONFLICT_DIAGNOSTIC,
            log: CONFLICT_DIAGNOSTIC,
            boundaryNotice: 'Software seam probe only.',
          };
        }
        return null;
      });

      harness.chooseDirectory.mockImplementation(async (onChoose) => {
        onChoose(sdkB);
      });

      // Configure SDK A with explicit 4.7 override
      harness.actions.changeExternalSdkDirectory(sdkA);
      harness.actions.changeExternalMcalArMinor(7);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);

      // Same directory with trailing slash/space preserves override 7
      harness.actions.changeExternalSdkDirectory(`${sdkA}/ `);
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);

      // Re-normalize to sdkA and render UI
      harness.actions.changeExternalSdkDirectory(sdkA);
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
      const view = render(harness.renderDelivery());
      harness.call.mockClear();

      // Switch to SDK B via direct input edit OR browse directory picker
      if (mode === 'direct-input') {
        fireEvent.change(view.getByTestId('external-sdk-path-input'), {
          target: { value: sdkB },
        });
      } else {
        fireEvent.click(view.getByTestId('external-sdk-browse-btn'));
        await act(async () => {
          await Promise.resolve();
        });
      }
      view.rerender(harness.renderDelivery());

      expect(harness.stateRef.current.externalSdkDirectory).toBe(sdkB);
      expect(harness.stateRef.current.externalMcalArMinor).toBeNull();
      expect(harness.stateRef.current.externalSdkProbe).toBeNull();
      expect(
        view.container
          .querySelector('[data-select-name="externalMcalArMinor"]')
          ?.getAttribute('data-select-value'),
      ).toBe('auto');

      // Direct one-click Verify on unprobed SDK B receives externalMcalArMinor: null
      fireEvent.click(view.getByTestId('external-sdk-verify-btn'));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(harness.call).toHaveBeenCalledWith('verify_external_sdk_build', {
        sdkDirectory: sdkB,
        externalMcalArMinor: null,
      });

      // Probing SDK B receives externalMcalArMinor: null and enters release-confirmation
      fireEvent.click(view.getByTestId('external-sdk-probe-btn'));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      view.rerender(harness.renderDelivery());

      expect(harness.call).toHaveBeenCalledWith('probe_external_sdk', {
        sdkDirectory: sdkB,
        externalMcalArMinor: null,
      });
      expect(view.getByTestId('external-sdk-status-badge').getAttribute('data-sdk-status')).toBe(
        'release-confirmation',
      );
      expect(view.getByTestId('external-sdk-release-diagnostic')).toBeTruthy();
    },
  );

  test.each(['direct-input', 'browse-picker'])(
    'Unix backslash path /opt/sdk\\a is distinct from /opt/sdk/a via %s and resets externalMcalArMinor to null for probe & verify',
    async (mode) => {
      previewLanguage('en');
      const unixSlashPath = '/opt/sdk/a';
      const unixBackslashPath = '/opt/sdk\\a';
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'probe_external_sdk') {
          const minor = payload.externalMcalArMinor;
          return makeReleaseProbeReport({
            sdkRoot: payload.sdkDirectory,
            readyForConfigOnlyBuild: minor === 7,
            missingRequiredHeaders: [],
            detectedAutosarRelease: null,
            autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
            effectiveMinor: minor,
          });
        }
        if (cmd === 'verify_external_sdk_build') {
          return {
            passed: false,
            sdkRoot: payload.sdkDirectory,
            stage: 'probe',
            durationMs: 10,
            compiledUnits: 0,
            missingRequiredHeaders: [],
            summary: CONFLICT_DIAGNOSTIC,
            log: CONFLICT_DIAGNOSTIC,
            boundaryNotice: 'Software seam probe only.',
          };
        }
        return null;
      });

      harness.chooseDirectory.mockImplementation(async (onChoose) => {
        onChoose(unixBackslashPath);
      });

      // Windows-style separator equivalents still preserve override 7, while switching Windows dirs resets it.
      harness.actions.changeExternalSdkDirectory('C:\\opt\\sdk\\a\\');
      harness.actions.changeExternalMcalArMinor(7);
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
      harness.actions.changeExternalSdkDirectory('C:/opt/sdk/a');
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
      harness.actions.changeExternalSdkDirectory('C:\\opt\\sdk\\b');
      expect(harness.stateRef.current.externalMcalArMinor).toBeNull();

      // Configure Unix /opt/sdk/a with explicit 4.7 override.
      harness.actions.changeExternalSdkDirectory(unixSlashPath);
      harness.actions.changeExternalMcalArMinor(7);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);

      const view = render(harness.renderDelivery());
      harness.call.mockClear();

      // Switch to distinct Unix directory /opt/sdk\a via direct text input OR browse picker.
      if (mode === 'direct-input') {
        fireEvent.change(view.getByTestId('external-sdk-path-input'), {
          target: { value: unixBackslashPath },
        });
      } else {
        fireEvent.click(view.getByTestId('external-sdk-browse-btn'));
        await act(async () => {
          await Promise.resolve();
        });
      }
      view.rerender(harness.renderDelivery());

      expect(harness.stateRef.current.externalSdkDirectory).toBe(unixBackslashPath);
      expect(harness.stateRef.current.externalMcalArMinor).toBeNull();
      expect(
        view.container
          .querySelector('[data-select-name="externalMcalArMinor"]')
          ?.getAttribute('data-select-value'),
      ).toBe('auto');

      fireEvent.click(view.getByTestId('external-sdk-verify-btn'));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(harness.call).toHaveBeenCalledWith('verify_external_sdk_build', {
        sdkDirectory: unixBackslashPath,
        externalMcalArMinor: null,
      });

      fireEvent.click(view.getByTestId('external-sdk-probe-btn'));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(harness.call).toHaveBeenCalledWith('probe_external_sdk', {
        sdkDirectory: unixBackslashPath,
        externalMcalArMinor: null,
      });
    },
  );

  test.each([
    {
      name: 'backslash UNC to mixed-slash UNC via direct input',
      initialPath: '\\\\server\\share\\sdk',
      equivalentPath: '//server/share\\sdk',
      control: 'direct-input',
    },
    {
      name: 'mixed-slash UNC to backslash UNC via browse picker',
      initialPath: '//server/share\\sdk',
      equivalentPath: '\\\\server\\share\\sdk',
      control: 'browse-picker',
    },
    {
      name: 'backslash UNC to mixed-slash UNC via browse picker',
      initialPath: '\\\\server\\share\\sdk',
      equivalentPath: '//server/share\\sdk',
      control: 'browse-picker',
    },
    {
      name: 'mixed-slash UNC to backslash UNC via direct input',
      initialPath: '//server/share\\sdk',
      equivalentPath: '\\\\server\\share\\sdk',
      control: 'direct-input',
    },
  ])(
    'mixed Windows UNC separators preserve externalMcalArMinor ($name) while switching to another UNC share resets it',
    async ({ initialPath, equivalentPath, control }) => {
      previewLanguage('en');
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'probe_external_sdk') {
          return makeReleaseProbeReport({
            sdkRoot: payload.sdkDirectory,
            readyForConfigOnlyBuild: payload.externalMcalArMinor === 7,
            missingRequiredHeaders: [],
            detectedAutosarRelease: null,
            autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
            effectiveMinor: payload.externalMcalArMinor,
          });
        }
        return null;
      });
      harness.chooseDirectory.mockImplementation(async (onChoose) => {
        onChoose(equivalentPath);
      });

      harness.actions.changeExternalSdkDirectory(initialPath);
      harness.actions.changeExternalMcalArMinor(7);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);

      const view = render(harness.renderDelivery());
      if (control === 'direct-input') {
        fireEvent.change(view.getByTestId('external-sdk-path-input'), {
          target: { value: equivalentPath },
        });
      } else {
        fireEvent.click(view.getByTestId('external-sdk-browse-btn'));
        await act(async () => {
          await Promise.resolve();
        });
      }
      view.rerender(harness.renderDelivery());

      expect(harness.stateRef.current.externalSdkDirectory).toBe(equivalentPath);
      expect(harness.stateRef.current.externalMcalArMinor).toBe(7);
      expect(
        view.container
          .querySelector('[data-select-name="externalMcalArMinor"]')
          ?.getAttribute('data-select-value'),
      ).toBe('7');

      // Switching to a genuinely different UNC directory still resets override to null.
      fireEvent.change(view.getByTestId('external-sdk-path-input'), {
        target: { value: '\\\\server\\share\\other-sdk' },
      });
      expect(harness.stateRef.current.externalMcalArMinor).toBeNull();
    },
  );

  test('session-owned preference FIFO queue serializes Browse -> Clear and Browse -> Restore Defaults across recreated createDeliveryActions factories and skips stale-epoch writes', async () => {
    // 1. Browse to SDK A on factory 1 -> recreate factory 2 -> Clear on factory 2
    {
      const browseWriteA = deferred();
      const dispatched = [];
      let persistedSdk = null;
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'update_project_preferences') {
          const next = payload.patch.externalSdkDirectory;
          dispatched.push(`update:${next}`);
          if (dispatched.length === 1) {
            await browseWriteA.promise;
          }
          persistedSdk = next ? next : null;
        }
        return null;
      });

      const actionsRender1 = harness.createActions();
      actionsRender1.changeExternalSdkDirectory('/opt/sdk/a', true);
      expect(dispatched).toEqual(['update:/opt/sdk/a']);

      // Simulate React re-render recreating createDeliveryActions with the same session
      const actionsRender2 = harness.createActions();
      actionsRender2.clearExternalSdkDirectory();

      // Clear MUST wait until Browse-to-A settles so A can never overwrite Clear on disk
      expect(dispatched).toEqual(['update:/opt/sdk/a']);

      browseWriteA.resolve(null);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(dispatched).toEqual(['update:/opt/sdk/a', 'update:']);
      expect(persistedSdk).toBeNull();
    }

    // 2. Browse to SDK A on factory 1 -> recreate factory 2 -> Restore Defaults on factory 2
    {
      const browseWriteA = deferred();
      const dispatched = [];
      let persistedSdk = null;
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'update_project_preferences') {
          const next = payload.patch.externalSdkDirectory;
          dispatched.push(`update:${next}`);
          await browseWriteA.promise;
          persistedSdk = next ? next : null;
        } else if (cmd === 'reset_project_preferences') {
          dispatched.push('reset');
          persistedSdk = null;
        }
        return null;
      });

      const actionsRender1 = harness.createActions();
      actionsRender1.changeExternalSdkDirectory('/opt/sdk/a', true);
      expect(dispatched).toEqual(['update:/opt/sdk/a']);

      // Recreate delivery actions across render and trigger Restore Defaults
      const actionsRender2 = harness.createActions();
      actionsRender2.restoreDeliveryDefaults();

      // Reset MUST NOT dispatch before in-flight Browse-to-A finishes
      expect(dispatched).toEqual(['update:/opt/sdk/a']);

      browseWriteA.resolve(null);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(dispatched).toEqual(['update:/opt/sdk/a', 'reset']);
      expect(persistedSdk).toBeNull();
    }

    // 3. Workspace switch (epoch bump) drops queued preference mutations from the older epoch
    {
      const browseWriteA = deferred();
      const dispatched = [];
      const harness = createHarness(async (cmd, payload) => {
        if (cmd === 'update_project_preferences') {
          dispatched.push(`update:${payload.patch.externalSdkDirectory}`);
          if (dispatched.length === 1) {
            await browseWriteA.promise;
          }
        }
        return null;
      });

      const actionsRender1 = harness.createActions();
      actionsRender1.changeExternalSdkDirectory('/opt/sdk/a', true);

      const actionsRender2 = harness.createActions();
      actionsRender2.clearExternalSdkDirectory();
      expect(dispatched).toEqual(['update:/opt/sdk/a']);

      // Workspace switch bumps session.epoch before write A finishes
      harness.session.epoch.current += 1;
      browseWriteA.resolve(null);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(dispatched).toEqual(['update:/opt/sdk/a']);
    }
  });

  test('Verify button stays enabled when unprobed, disables on release-confirmation / missing-headers / probe-error, re-enables on 4.7 override, and disables again when reverted to Auto', async () => {
    previewLanguage('en');
    const sdkPath = '/opt/external-sdks/verify-gate-check';
    let mode = 'conflict';
    const harness = createHarness(async (cmd, payload) => {
      if (cmd === 'probe_external_sdk') {
        if (mode === 'missing-headers') {
          return makeReleaseProbeReport({
            sdkRoot: sdkPath,
            readyForConfigOnlyBuild: false,
            missingRequiredHeaders: ['Can.h'],
            detectedAutosarRelease: '4.4',
            autosarReleaseDiagnostic: null,
          });
        }
        if (mode === 'probe-error') {
          throw [
            {
              category: 'tool',
              code: 'EXTERNAL_SDK_DIRECTORY',
              file: null,
              object: null,
              message: 'Directory missing',
              remedy: 'Choose a valid directory.',
            },
          ];
        }
        const minor = payload.externalMcalArMinor;
        return makeReleaseProbeReport({
          sdkRoot: sdkPath,
          readyForConfigOnlyBuild: minor === 7,
          missingRequiredHeaders: [],
          detectedAutosarRelease: null,
          autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
          effectiveMinor: minor,
        });
      }
      return null;
    });

    // 1. Unprobed with non-empty path -> Verify enabled (first-time one-click verify)
    harness.actions.changeExternalSdkDirectory(sdkPath);
    const view = render(harness.renderDelivery());
    let verifyBtn = view.getByTestId('external-sdk-verify-btn');
    expect(verifyBtn.disabled).toBe(false);

    // 2. Auto probe blocked by release-confirmation -> Verify disabled, clicking triggers 0 IPC calls
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(harness.renderDelivery());
    verifyBtn = view.getByTestId('external-sdk-verify-btn');
    expect(verifyBtn.disabled).toBe(true);
    expect(verifyBtn.getAttribute('title')).toContain('AUTOSAR release');
    harness.call.mockClear();
    fireEvent.click(verifyBtn);
    expect(harness.call).not.toHaveBeenCalled();

    // 3. Pick 4.7 override -> auto re-probe passes -> Verify re-enabled
    const selectTrigger = view.container.querySelector('[data-select-name="externalMcalArMinor"]');
    chooseSelectOption(selectTrigger, '7');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(harness.renderDelivery());
    verifyBtn = view.getByTestId('external-sdk-verify-btn');
    expect(verifyBtn.disabled).toBe(false);

    // 4. Switch back to Auto -> blocked again -> Verify disabled again
    chooseSelectOption(
      view.container.querySelector('[data-select-name="externalMcalArMinor"]'),
      'auto',
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(harness.renderDelivery());
    verifyBtn = view.getByTestId('external-sdk-verify-btn');
    expect(verifyBtn.disabled).toBe(true);

    // 5. Missing required headers -> Verify disabled with header guidance title
    mode = 'missing-headers';
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(harness.renderDelivery());
    verifyBtn = view.getByTestId('external-sdk-verify-btn');
    expect(verifyBtn.disabled).toBe(true);
    expect(verifyBtn.getAttribute('title')).toContain('headers are missing');

    // 6. Probe error -> Verify disabled with probe error guidance title
    mode = 'probe-error';
    harness.actions.probeExternalSdk();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    view.rerender(harness.renderDelivery());
    verifyBtn = view.getByTestId('external-sdk-verify-btn');
    expect(verifyBtn.disabled).toBe(true);
    expect(verifyBtn.getAttribute('title')).toContain('probe failed');
  });

  test('mock-ipc-bridge shares effective probe logic across probe_external_sdk and verify_external_sdk_build', async () => {
    const conflictDispatcher = createMockIpcDispatcher({
      capabilities: makeCapabilities({ hasWorkspace: true, deliveryMode: 'config-only' }),
      externalSdkProbe: buildExternalSdkReleaseProbe({
        detectedAutosarRelease: null,
        autosarReleaseDiagnostic: CONFLICT_DIAGNOSTIC,
        readyForConfigOnlyBuild: false,
        effectiveMinor: null,
      }),
    });

    // Auto (null): blocked on both probe and verify
    const probeAuto = await conflictDispatcher('probe_external_sdk', {
      sdkDirectory: '/opt/sdk',
      externalMcalArMinor: null,
    });
    expect(probeAuto.value.readyForConfigOnlyBuild).toBe(false);
    expect(probeAuto.value.cmakeIntegrationSnippet).not.toContain('AUTRA_EXTERNAL_MCAL_AR_MINOR');

    const verifyAuto = await conflictDispatcher('verify_external_sdk_build', {
      sdkDirectory: '/opt/sdk',
      externalMcalArMinor: null,
    });
    expect(verifyAuto.value.passed).toBe(false);
    expect(verifyAuto.value.stage).toBe('probe');
    expect(verifyAuto.value.compiledUnits).toBe(0);
    expect(verifyAuto.value.summary).toBe(CONFLICT_DIAGNOSTIC);

    // Override 7: unblocks both probe and verify
    const probeR21 = await conflictDispatcher('probe_external_sdk', {
      sdkDirectory: '/opt/sdk',
      externalMcalArMinor: 7,
    });
    expect(probeR21.value.readyForConfigOnlyBuild).toBe(true);
    expect(probeR21.value.cmakeIntegrationSnippet).toContain(
      'set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)',
    );

    const verifyR21 = await conflictDispatcher('verify_external_sdk_build', {
      sdkDirectory: '/opt/sdk',
      externalMcalArMinor: 7,
    });
    expect(verifyR21.value.passed).toBe(true);
    expect(verifyR21.value.stage).toBe('passed');
    expect(verifyR21.value.compiledUnits).toBeGreaterThan(0);

    // Back to Auto (null): blocked again on both probe and verify
    const verifyBackToAuto = await conflictDispatcher('verify_external_sdk_build', {
      sdkDirectory: '/opt/sdk',
      externalMcalArMinor: null,
    });
    expect(verifyBackToAuto.value.passed).toBe(false);
    expect(verifyBackToAuto.value.stage).toBe('probe');
    expect(verifyBackToAuto.value.compiledUnits).toBe(0);

    // Unsupported minor rejected consistently on both commands
    await expect(
      conflictDispatcher('probe_external_sdk', {
        sdkDirectory: '/opt/sdk',
        externalMcalArMinor: 9,
      }),
    ).rejects.toMatchObject([{ code: 'EXTERNAL_SDK_AUTOSAR_RELEASE', category: 'tool' }]);
    await expect(
      conflictDispatcher('verify_external_sdk_build', {
        sdkDirectory: '/opt/sdk',
        externalMcalArMinor: 9,
      }),
    ).rejects.toMatchObject([{ code: 'EXTERNAL_SDK_AUTOSAR_RELEASE', category: 'tool' }]);

    // Missing headers fixture: Probe failure even with override 7
    const missingDispatcher = createMockIpcDispatcher({
      capabilities: makeCapabilities({ hasWorkspace: true, deliveryMode: 'config-only' }),
      externalSdkProbe: buildExternalSdkMissingHeadersProbe(),
    });
    const verifyMissing = await missingDispatcher('verify_external_sdk_build', {
      sdkDirectory: '/opt/sdk-missing',
      externalMcalArMinor: 7,
    });
    expect(verifyMissing.value.passed).toBe(false);
    expect(verifyMissing.value.stage).toBe('probe');
    expect(verifyMissing.value.compiledUnits).toBe(0);
    expect(verifyMissing.value.missingRequiredHeaders).toEqual(['Can_43_FLEXCAN.h', 'Mcu.h']);

    // Capabilities only (NO externalSdkProbe / externalSdkBuild fixture): must NOT fabricate passed: true
    const bareDispatcher = createMockIpcDispatcher({
      capabilities: makeCapabilities({ hasWorkspace: true, deliveryMode: 'config-only' }),
    });
    const verifyUnconfigured = await bareDispatcher('verify_external_sdk_build', {
      sdkDirectory: '/opt/sdk-unconfigured',
      externalMcalArMinor: null,
    });
    expect(verifyUnconfigured.value.passed).toBe(false);
    expect(verifyUnconfigured.value.stage).toBe('probe');
    expect(verifyUnconfigured.value.compiledUnits).toBe(0);

    // Unready probe fixture without missing headers or release diagnostic still fails at Probe stage
    const unreadyProbeDispatcher = createMockIpcDispatcher({
      capabilities: makeCapabilities({ hasWorkspace: true, deliveryMode: 'config-only' }),
      resolveExternalSdkProbe: () =>
        makeReleaseProbeReport({
          sdkRoot: '/opt/sdk-unready',
          readyForConfigOnlyBuild: false,
          missingRequiredHeaders: [],
          detectedAutosarRelease: null,
          autosarReleaseDiagnostic: null,
        }),
    });
    const verifyUnready = await unreadyProbeDispatcher('verify_external_sdk_build', {
      sdkDirectory: '/opt/sdk-unready',
      externalMcalArMinor: 7,
    });
    expect(verifyUnready.value.passed).toBe(false);
    expect(verifyUnready.value.stage).toBe('probe');
    expect(verifyUnready.value.compiledUnits).toBe(0);
  });

  test('IntegrationDelivery.css keeps zero border-left-width >= 2px', () => {
    const css = readFileSync('src/features/delivery/IntegrationDelivery.css', 'utf8');
    expect(css).not.toMatch(/border-left-width\s*:\s*[2-9]\d*px/);
    expect(css).not.toMatch(/border-left\s*:\s*[2-9]\d*px/);
    expect(css).not.toMatch(/inset\s+[2-9]\d*px\s+0/);
  });
});
