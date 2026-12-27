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

  return { store, stateRef, session, actions, projectActions, call, renderDelivery };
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
      expect(view.getByTestId('external-sdk-release-override-note').textContent).toContain(
        CONFLICT_DIAGNOSTIC,
      );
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

  test('IntegrationDelivery.css keeps zero border-left-width >= 2px', () => {
    const css = readFileSync('src/features/delivery/IntegrationDelivery.css', 'utf8');
    expect(css).not.toMatch(/border-left-width\s*:\s*[2-9]\d*px/);
    expect(css).not.toMatch(/border-left\s*:\s*[2-9]\d*px/);
    expect(css).not.toMatch(/inset\s+[2-9]\d*px\s+0/);
  });
});
