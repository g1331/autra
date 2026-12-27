// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import { importedSaveStage } from '../src/features/delivery/stages';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { workbenchCommands, commandById } from '../src/app/commands';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';

afterEach(cleanup);

function makeDeliveryController(overrides = {}) {
  const base = mockController({
    capabilities: mockCapabilities({
      hasWorkspace: true,
      deliveryMode: overrides.deliveryMode ?? 'standalone-virtual-ecu',
      projectPaths: {
        projectRoot: '/workspace/demo',
        ecuOutputDirectory: '/workspace/demo/generated',
        buildDirectory: '/workspace/demo/build/linux-x64-controlled-v1',
        dbcExportDirectory: '/workspace/demo/dbc',
        externalSdkDirectory: null,
        defaultEcuOutputDirectory: '/workspace/demo/generated',
        defaultBuildDirectory: '/workspace/demo/build/linux-x64-controlled-v1',
        defaultDbcExportDirectory: '/workspace/demo/dbc',
        defaultExternalSdkDirectory: null,
        hasLocalOverride: false,
      },
    }),
    workspace: mockWorkspace({ applicationInitialized: true }),
    ecuOutputDirectory: '/workspace/demo/generated',
    buildDirectory: '/workspace/demo/build/linux-x64-controlled-v1',
    ...overrides,
  });
  return { ...base, commands: workbenchCommands(base) };
}

test('unsaved configuration remains pending while saved configuration is done', () => {
  const pending = importedSaveStage({ dirty: true, issues: [] });
  const saved = importedSaveStage({ dirty: false, issues: [] });
  assert.equal(pending.state, 'pending');
  assert.deepEqual(pending.detail, { key: 'workflow.stage.notSaved', params: {} });
  assert.equal(saved.state, 'done');
  assert.deepEqual(saved.detail, { key: 'workflow.stage.projectSaved', params: {} });
});

test('config-only mode enables preview without application init and blocks host build/verify commands', () => {
  const uninitializedStandalone = makeDeliveryController({
    deliveryMode: 'standalone-virtual-ecu',
    workspace: mockWorkspace({ applicationInitialized: false }),
  });
  assert.deepEqual(commandById(uninitializedStandalone, 'preview').reason, {
    key: 'backend.prepared.application_initialization_required',
    params: {},
  });

  const uninitializedConfigOnly = makeDeliveryController({
    deliveryMode: 'config-only',
    workspace: mockWorkspace({ applicationInitialized: false }),
  });
  assert.equal(commandById(uninitializedConfigOnly, 'preview').reason, '');
  for (const id of ['preflight', 'build-ecu', 'verify-ecu']) {
    assert.deepEqual(commandById(uninitializedConfigOnly, id).reason, {
      key: 'shell.reason.configOnlyNoHost',
      params: {},
    });
  }
});

test('IntegrationDelivery switches cleanly between standalone and config-only with zero native select', () => {
  const changeDeliveryMode = vi.fn();
  const changeWithAppTests = vi.fn();
  const standaloneController = makeDeliveryController({
    deliveryMode: 'standalone-virtual-ecu',
    withAppTests: false,
    changeDeliveryMode,
    changeWithAppTests,
  });
  const { container, getByTestId, queryByTestId, rerender } = render(
    createElement(
      TooltipProvider,
      null,
      createElement(IntegrationDelivery, { controller: standaloneController, active: true }),
    ),
  );
  assert.equal(container.querySelectorAll('select').length, 0);
  assert.equal(
    getByTestId('delivery-mode-standalone-virtual-ecu').getAttribute('aria-checked'),
    'true',
  );
  assert.equal(getByTestId('delivery-mode-config-only').getAttribute('aria-checked'), 'false');
  assert.equal(queryByTestId('delivery-config-only-boundary'), null);
  const appTestsCheckbox = getByTestId('delivery-with-app-tests');
  assert.equal(appTestsCheckbox.checked, false);
  fireEvent.click(appTestsCheckbox);
  assert.deepEqual(changeWithAppTests.mock.calls, [[true]]);

  fireEvent.click(getByTestId('delivery-mode-config-only'));
  assert.deepEqual(changeDeliveryMode.mock.calls, [['config-only']]);

  const configOnlyController = makeDeliveryController({
    deliveryMode: 'config-only',
    withAppTests: true,
    changeDeliveryMode,
    changeWithAppTests,
  });
  rerender(
    createElement(
      TooltipProvider,
      null,
      createElement(IntegrationDelivery, { controller: configOnlyController, active: true }),
    ),
  );
  assert.equal(container.querySelectorAll('select').length, 0);
  assert.equal(getByTestId('delivery-mode-config-only').getAttribute('aria-checked'), 'true');
  assert.ok(getByTestId('delivery-config-only-boundary'));
  assert.equal(queryByTestId('delivery-app-tests-option'), null);
});

test('ExternalSdkSeamSection renders probe ready, missing headers, cmake snippet, build verification, and boundary notice with zero native select', () => {
  const probeExternalSdk = vi.fn();
  const verifyExternalSdkBuild = vi.fn();
  const clearExternalSdkDirectory = vi.fn();
  const readyController = makeDeliveryController({
    deliveryMode: 'config-only',
    externalSdkDirectory: '/opt/vendor/s32k3-sdk',
    probeExternalSdk,
    verifyExternalSdkBuild,
    clearExternalSdkDirectory,
    externalSdkProbe: {
      schema: 'autra-external-sdk-probe-v1',
      formatVersion: 1,
      sdkRoot: '/opt/vendor/s32k3-sdk',
      readyForConfigOnlyBuild: true,
      scannedEntries: 42,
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
          found: true,
          relativePaths: ['mcal/Can/include/Can.h'],
        },
      ],
      optionalHeaders: [
        {
          header: 'Dio.h',
          module: 'Dio',
          required: false,
          found: true,
          relativePaths: ['mcal/Dio/include/Dio.h'],
        },
      ],
      missingRequiredHeaders: [],
      startupFiles: ['startup/startup_mock.c'],
      linkerScripts: ['linker/linker.ld'],
      cmakeFiles: ['cmake/chip.cmake'],
      discoveredIncludeDirs: ['include', 'mcal/Can/include'],
      toolchains: [
        { name: 'cmake', role: 'build-system', found: true, path: '/usr/bin/cmake' },
        { name: 'arm-none-eabi-gcc', role: 'arm-cross-compiler', found: false, path: null },
      ],
      cmakeIntegrationSnippet: 'set(AUTRA_EXTERNAL_SDK_DIR "/opt/vendor/s32k3-sdk")',
      boundaryNotice: 'Software seam probe only.',
    },
    externalSdkBuild: {
      passed: true,
      sdkRoot: '/opt/vendor/s32k3-sdk',
      stage: 'passed',
      durationMs: 280,
      compiledUnits: 8,
      missingRequiredHeaders: [],
      summary: 'Config-Only GenData CMake seam compiled 8 unit(s) cleanly.',
      log: 'Build succeeded.',
      boundaryNotice: 'Software seam probe only.',
    },
  });

  const { container, getByTestId, queryByTestId, rerender } = render(
    createElement(
      TooltipProvider,
      null,
      createElement(IntegrationDelivery, { controller: readyController, active: true }),
    ),
  );
  assert.equal(container.querySelectorAll('select').length, 0);
  assert.ok(getByTestId('delivery-external-sdk-seam'));
  assert.ok(getByTestId('external-sdk-probe-result'));
  assert.equal(queryByTestId('external-sdk-missing-list'), null);
  assert.ok(getByTestId('external-sdk-cmake-snippet'));
  const buildResult = getByTestId('external-sdk-build-result');
  assert.ok(buildResult);
  const statusText = buildResult.querySelector('[role="status"]')?.textContent ?? '';
  assert.doesNotMatch(statusText, /\bseam\b|Config-Only GenData CMake/i);
  assert.match(statusText, /配置代码编译通过|Configuration build passed/);
  assert.doesNotMatch(statusText, /280 ms/);
  assert.equal(((buildResult.textContent ?? '').match(/280 ms/g) ?? []).length, 1);
  assert.ok(getByTestId('external-sdk-boundary-notice'));
  assert.equal(container.querySelector('.sdk-seam-subtitle'), null);

  fireEvent.click(getByTestId('external-sdk-probe-btn'));
  assert.equal(probeExternalSdk.mock.calls.length, 1);
  fireEvent.click(getByTestId('external-sdk-verify-btn'));
  assert.equal(verifyExternalSdkBuild.mock.calls.length, 1);
  fireEvent.click(getByTestId('external-sdk-clear-btn'));
  assert.equal(clearExternalSdkDirectory.mock.calls.length, 1);

  const missingController = makeDeliveryController({
    deliveryMode: 'config-only',
    externalSdkDirectory: '/opt/vendor/incomplete-sdk',
    externalSdkProbe: {
      ...readyController.externalSdkProbe,
      readyForConfigOnlyBuild: false,
      missingRequiredHeaders: ['Can.h'],
    },
    externalSdkBuild: null,
  });
  rerender(
    createElement(
      TooltipProvider,
      null,
      createElement(IntegrationDelivery, { controller: missingController, active: true }),
    ),
  );
  assert.equal(container.querySelectorAll('select').length, 0);
  assert.ok(getByTestId('external-sdk-missing-list'));
  assert.match(getByTestId('external-sdk-missing-list').textContent ?? '', /Can\.h/);
});
