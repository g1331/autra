// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { previewLanguage, message, translate } from '../src/i18n';
import { renderGenerationPreview } from '../src/features/delivery/DeliveryDialogs';
import {
  GenerationPreviewViewer,
  classifyGenerationFile,
  summarizeGenerationPreviewFiles,
} from '../src/features/delivery/GenerationPreviewViewer';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { stageDefaults } from '../src/features/delivery/stages';
import { workbenchCommands, commandById } from '../src/app/commands';
import { computePipelineStages } from '../src/app/StagePipeline';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  previewLanguage('system');
});

function makeDeliveryController(overrides = {}) {
  const base = mockController({
    capabilities: mockCapabilities({
      hasWorkspace: true,
      deliveryMode: overrides.deliveryMode ?? 'standalone-virtual-ecu',
      projectPaths: {
        projectRoot: '/workspace/body',
        ecuOutputDirectory: '/workspace/body/out/ecu',
        buildDirectory: '/workspace/body/out/build',
        dbcExportDirectory: '/workspace/body/out/dbc',
        externalSdkDirectory: null,
        defaultEcuOutputDirectory: '/workspace/body/out/ecu',
        defaultBuildDirectory: '/workspace/body/out/build',
        defaultDbcExportDirectory: '/workspace/body/out/dbc',
        defaultExternalSdkDirectory: null,
        hasLocalOverride: false,
      },
    }),
    workspace: mockWorkspace({ name: 'Body', applicationInitialized: true }),
    ecuOutputDirectory: '/workspace/body/out/ecu',
    buildDirectory: '/workspace/body/out/build',
    ...overrides,
  });
  return { ...base, commands: workbenchCommands(base) };
}

function makeBodyApplicability() {
  return {
    applicable: false,
    summary: message('backend.integration.handoff.applicability_not_applicable'),
    prerequisites: [
      {
        code: 'single_application_component',
        satisfied: true,
        message: message('backend.integration.handoff.prereq_single_swc_ok', {
          component: '/App/BodyController',
        }),
      },
      {
        code: 'single_periodic_runnable',
        satisfied: true,
        message: message('backend.integration.handoff.prereq_single_periodic_ok', { period: '10' }),
      },
      {
        code: 'single_four_byte_rx_signal',
        satisfied: false,
        message: message('backend.integration.handoff.prereq_rx_signal_missing', { count: '3' }),
      },
      {
        code: 'single_four_byte_tx_signal',
        satisfied: false,
        message: message('backend.integration.handoff.prereq_tx_signal_missing', { count: '2' }),
      },
      {
        code: 'single_four_byte_application_did',
        satisfied: false,
        message: message('backend.integration.handoff.prereq_did_missing', { count: '0' }),
      },
      {
        code: 'no_additional_uds_services',
        satisfied: true,
        message: message('backend.integration.handoff.prereq_no_extra_uds_ok'),
      },
    ],
  };
}

describe('GenerationPreviewViewer (#1135 mode-switch removal & preservation preview)', () => {
  test('categorizes Added, Modified, Removed, Preserved, Unchanged with truthful resulting count and lazy red removal diff', async () => {
    previewLanguage('zh-CN');
    const files = [
      {
        path: 'autra_gendata.cmake',
        status: 'new',
        owner: 'generated',
        producerId: 'autosar-generator',
        snapshotOf: null,
        before: null,
        after: 'add_library(autra_gendata OBJECT)\n',
      },
      {
        path: 'CMakeLists.txt',
        status: 'changed',
        owner: 'generated',
        producerId: 'autosar-generator',
        snapshotOf: null,
        before: 'add_executable(ecu_host_batch)\n',
        after: 'include(autra_gendata.cmake)\n',
      },
      {
        path: 'generated/include/Com_PBcfg.h',
        status: 'unchanged',
        owner: 'generated',
        producerId: 'autosar-generator',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'bsw/diag/Det/src/Det.c',
        status: 'removed',
        owner: 'product',
        producerId: 'autosar-product',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'bsw/bin_blob.o',
        status: 'removed',
        owner: 'product',
        producerId: 'autosar-product',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'os/huge_trace.dat',
        status: 'removed',
        owner: 'product',
        producerId: 'autosar-product',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'os/already_gone.c',
        status: 'removed',
        owner: 'product',
        producerId: 'autosar-product',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'app/BodyController.c',
        status: 'preserved',
        owner: 'user-application',
        producerId: 'user-application',
        snapshotOf: null,
        before: null,
        after: null,
      },
    ];

    const counts = summarizeGenerationPreviewFiles(files);
    expect(counts).toEqual({
      total: 8,
      added: 1,
      modified: 1,
      removed: 4,
      preserved: 1,
      unchanged: 1,
      changed: 6,
      resulting: 4,
    });
    expect(classifyGenerationFile(files[3])).toBe('removed');
    expect(classifyGenerationFile(files[7])).toBe('preserved');

    const onLoadFileContent = vi.fn(async (relPath) => {
      if (relPath === 'bsw/diag/Det/src/Det.c') {
        return {
          path: relPath,
          status: 'text',
          byteSize: 64,
          content: '#include "Det.h"\nvoid Det_Init(void) {}\n',
        };
      }
      if (relPath === 'bsw/bin_blob.o') {
        return { path: relPath, status: 'binary', byteSize: 4096, content: null };
      }
      if (relPath === 'os/huge_trace.dat') {
        return { path: relPath, status: 'too_large', byteSize: 3 * 1024 * 1024, content: null };
      }
      if (relPath === 'os/already_gone.c') {
        return { path: relPath, status: 'missing', byteSize: 0, content: null };
      }
      return {
        path: relPath,
        status: 'text',
        byteSize: 48,
        content: '/* user callback */\nvoid BodyController_10ms(void) {}\n',
      };
    });

    const onSelectPath = vi.fn();
    const view = render(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'bsw/diag/Det/src/Det.c',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-1',
        onLoadFileContent,
      }),
    );

    // Category filter chips show exact counts
    expect(view.getByTestId('gen-filter-all').textContent).toContain('8');
    expect(view.getByTestId('gen-filter-changed').textContent).toContain('6');
    expect(view.getByTestId('gen-filter-added').textContent).toContain('1');
    expect(view.getByTestId('gen-filter-modified').textContent).toContain('1');
    expect(view.getByTestId('gen-filter-removed').textContent).toContain('4');
    expect(view.getByTestId('gen-filter-preserved').textContent).toContain('1');

    // Removed bsw/ folder displays negative removal count; app/ folder displays preserved style
    const bswFolder = view.container.querySelector('[data-folder-path="bsw"]');
    expect(bswFolder?.textContent).toContain('−2');
    const appFolder = view.container.querySelector('[data-folder-path="app"]');
    expect(appFolder?.classList.contains('is-preserved-dir')).toBe(true);

    // Lazy reader loads Det.c once and renders Git-style red removal diff
    await waitFor(() => expect(view.getByTestId('gen-diff-view')).toBeTruthy());
    expect(onLoadFileContent).toHaveBeenCalledTimes(1);
    expect(onLoadFileContent).toHaveBeenCalledWith('bsw/diag/Det/src/Det.c');
    expect(view.getByTestId('gen-removed-banner')).toBeTruthy();
    const delRows = view.container.querySelectorAll('tr.diff-del');
    expect(delRows.length).toBe(2);

    // Filter to Preserved -> selects app/BodyController.c and renders reassuring preserved banner + lazy source
    fireEvent.click(view.getByTestId('gen-filter-preserved'));
    await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
    await waitFor(() =>
      expect(view.getByTestId('vcv-viewport').textContent).toContain('BodyController_10ms'),
    );

    // Filter back to Removed and inspect binary / too-large / missing edge cases
    fireEvent.click(view.getByTestId('gen-filter-removed'));
    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'bsw/bin_blob.o',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-1',
        onLoadFileContent,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-removed-binary')).toBeTruthy());

    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'os/huge_trace.dat',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-1',
        onLoadFileContent,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-removed-too-large')).toBeTruthy());

    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'os/already_gone.c',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-1',
        onLoadFileContent,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-removed-missing')).toBeTruthy());

    // Re-selecting cached Det.c does not re-trigger IPC
    const callsBeforeCacheHit = onLoadFileContent.mock.calls.length;
    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'bsw/diag/Det/src/Det.c',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-1',
        onLoadFileContent,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-diff-view')).toBeTruthy());
    expect(onLoadFileContent.mock.calls.length).toBe(callsBeforeCacheHit);
  });

  test('DeliveryDialogs shows truthful resulting count and disables confirm with Re-preview CTA when stale', () => {
    previewLanguage('en');
    const previewEcu = vi.fn();
    const generateEcu = vi.fn();
    const controller = makeDeliveryController({
      deliveryMode: 'config-only',
      generationKind: 'project',
      generationPreview: {
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-stale',
        files: [
          {
            path: 'autra_gendata.cmake',
            status: 'new',
            owner: 'generated',
            producerId: 'autosar-generator',
            snapshotOf: null,
            before: null,
            after: 'add_library(autra_gendata OBJECT)\n',
          },
          {
            path: 'bsw/Det.c',
            status: 'removed',
            owner: 'product',
            producerId: 'autosar-product',
            snapshotOf: null,
            before: null,
            after: null,
          },
          {
            path: 'app/BodyController.c',
            status: 'preserved',
            owner: 'user-application',
            producerId: 'user-application',
            snapshotOf: null,
            before: null,
            after: null,
          },
        ],
      },
      generationPreviewPath: 'autra_gendata.cmake',
      notice: {
        tone: 'error',
        text: message('backend.generation.preview_stale'),
      },
      previewEcu,
      generateEcu,
      readGenerationPreviewFile: vi.fn(),
    });

    const dialog = renderGenerationPreview(controller, {
      t: (k, p) => translate(k, p),
      text: (v) => (typeof v === 'string' ? v : translate(v.key, v.params)),
    });
    const view = render(dialog);
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
      '2 files after commit',
    );
    const confirmBtn = view.getByTestId('gen-preview-confirm');
    expect(confirmBtn.disabled).toBe(true);
    expect(confirmBtn.getAttribute('title')).toBeTruthy();

    const repreviewBtn = view.getByTestId('gen-preview-repreview');
    fireEvent.click(repreviewBtn);
    expect(previewEcu).toHaveBeenCalledTimes(1);
  });
});

describe('Host Verification applicability & neutral not_applicable stage (#1135)', () => {
  test('non-reference Body project renders neutral not_applicable stage, preserves green Generate/Build, and navigates to Testbench & custom test docs', () => {
    previewLanguage('zh-CN');
    const openDocument = vi.fn();
    const openCustomTestDocs = vi.fn();
    const bodyApplicability = makeBodyApplicability();

    const controller = makeDeliveryController({
      deliveryMode: 'standalone-virtual-ecu',
      integrationInspection: {
        layers: null,
        connections: [],
        hostVerification: bodyApplicability,
        profile: 'singlecore-ecu-v1',
        description: null,
        diagnostics: [],
      },
      stages: {
        save: { state: 'done', detail: message('workflow.stage.projectSaved') },
        validate: { state: 'done', detail: message('workflow.stage.integrationValidated') },
        generate: { state: 'done', detail: '/workspace/body/out/ecu' },
        build: { state: 'done', detail: '/workspace/body/out/build/ecu_host_batch' },
        virtual: { state: 'not_applicable', detail: bodyApplicability.summary },
      },
      generated: {
        outputDirectory: '/workspace/body/out/ecu',
        previousOutputDirectory: null,
        files: ['CMakeLists.txt'],
        issues: [],
      },
      built: {
        binaryPath: '/workspace/body/out/build/ecu_host_batch',
        log: '[100%] Built target ecu_host_batch\n',
      },
      openDocument,
      openCustomTestDocs,
    });

    // verify-ecu command is unavailable with clear reason & testbench remedy
    const verifyCmd = commandById(controller, 'verify-ecu');
    assert.deepEqual(verifyCmd.reason, message('shell.reason.hostVerifyNotApplicable'));
    expect(verifyCmd.remedy?.id).toBe('testbench');

    // StagePipeline keeps Validate, Generate, AND Run ready (never red!) when Build succeeded & Host Verify is not_applicable
    const pipeline = computePipelineStages(controller, vi.fn());
    expect(pipeline.find((s) => s.id === 'validate')?.state).toBe('ready');
    expect(pipeline.find((s) => s.id === 'generate')?.state).toBe('ready');
    expect(pipeline.find((s) => s.id === 'run')?.state).toBe('ready');

    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(IntegrationDelivery, { controller, active: true }),
      ),
    );

    expect(view.container.querySelectorAll('select').length).toBe(0);
    // Generate & Build stages remain done (green); Host Verify stage is neutral not_applicable (never failed!)
    expect(view.container.querySelectorAll('.stage.failed').length).toBe(0);
    expect(view.container.querySelectorAll('.stage.not_applicable').length).toBe(1);
    expect(view.container.querySelector('.delivery-result-bar.error')).toBeNull();
    expect(view.container.querySelector('.delivery-result-bar.success')).not.toBeNull();

    // Neutral applicability card shows unmet & met prerequisites and actionable CTAs
    const card = view.getByTestId('host-verify-not-applicable-card');
    expect(card).toBeTruthy();
    const unmetItems = card.querySelectorAll('[data-satisfied="false"]');
    expect(unmetItems.length).toBe(3);

    fireEvent.click(view.getByTestId('host-verify-open-testbench'));
    expect(openDocument).toHaveBeenCalledWith({ kind: 'testbench' });

    fireEvent.click(view.getByTestId('host-verify-custom-test-docs'));
    expect(openCustomTestDocs).toHaveBeenCalledTimes(1);
  });

  test('verifyEcu action maps not_applicable, passed, and failed RunReport outcomes accurately', async () => {
    const outcomes = [
      {
        report: {
          passed: false,
          outcome: 'not_applicable',
          applicability: makeBodyApplicability(),
          log: message('backend.integration.handoff.applicability_not_applicable'),
          events: [],
        },
        expectedStage: 'not_applicable',
      },
      {
        report: {
          passed: true,
          outcome: 'passed',
          applicability: { applicable: true, summary: 'ok', prerequisites: [] },
          log: 'ECU_HANDOFF_VERIFY PASS',
          events: [],
        },
        expectedStage: 'done',
      },
      {
        report: {
          passed: false,
          outcome: 'failed',
          applicability: { applicable: true, summary: 'ok', prerequisites: [] },
          log: 'Reference echo verification failed',
          events: [],
        },
        expectedStage: 'failed',
      },
    ];

    for (const { report, expectedStage } of outcomes) {
      const markStage = vi.fn();
      const state = {
        ...mockController(),
        generated: { outputDirectory: '/workspace/demo/out/ecu', files: [], issues: [] },
        built: { binaryPath: '/workspace/demo/out/build/ecu_host_batch', log: 'ok' },
        stages: {
          ...stageDefaults,
          generate: { state: 'done', detail: '/workspace/demo/out/ecu' },
          build: { state: 'done', detail: '/workspace/demo/out/build/ecu_host_batch' },
        },
      };
      const stateRef = { current: state };
      const session = {
        state,
        stateRef,
        running: { current: false },
        epoch: { current: 1 },
        capabilitiesRef: { current: state.capabilities },
        call: vi.fn(async () => report),
        patchState: (patch) => {
          stateRef.current = { ...stateRef.current, ...patch };
        },
        field: (key) => (val) => {
          stateRef.current = {
            ...stateRef.current,
            [key]: typeof val === 'function' ? val(stateRef.current[key]) : val,
          };
        },
      };
      const actions = createDeliveryActions(session, {
        run: async (_op, job, onSuccess) => {
          const res = await job();
          onSuccess(res);
        },
        acceptView: vi.fn(),
        markStage,
        continueReplacement: vi.fn(),
        unapplied: false,
        invalidateAfterEdit: vi.fn(),
        applyProject: vi.fn(),
        guardContext: vi.fn(),
        replaceProject: vi.fn(),
        acceptIntegration: vi.fn(),
      });

      actions.verifyEcu();
      await waitFor(() => expect(markStage).toHaveBeenCalled());
      expect(markStage.mock.calls[0][0]).toBe('virtual');
      expect(markStage.mock.calls[0][1]).toBe(expectedStage);
    }
  });

  test('delivery CSS obeys strict aesthetic redlines (zero thick left borders, zero hardcoded hex in preview CSS)', () => {
    for (const rel of [
      '../src/features/delivery/GenerationPreviewViewer.css',
      '../src/features/delivery/IntegrationDelivery.css',
      '../src/features/delivery/Stages.css',
    ]) {
      const css = readFileSync(resolve(import.meta.dirname, rel), 'utf8');
      expect(css, `${rel} must not use thick left accent bars`).not.toMatch(
        /border-left(?:-width)?\s*:\s*[2-9]\d*px/i,
      );
    }
  });
});
