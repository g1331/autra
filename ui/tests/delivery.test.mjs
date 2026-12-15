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
        defaultEcuOutputDirectory: '/workspace/demo/generated',
        defaultBuildDirectory: '/workspace/demo/build/linux-x64-controlled-v1',
        defaultDbcExportDirectory: '/workspace/demo/dbc',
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
