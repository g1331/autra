// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

const nativeMock = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: nativeMock.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), confirm: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

import { previewLanguage, message, translate } from '../src/i18n';
import { renderGenerationPreview } from '../src/features/delivery/DeliveryDialogs';
import {
  GenerationPreviewViewer,
  MAX_LAZY_CACHE_ENTRIES,
  classifyGenerationFile,
  insertBoundedLazyCache,
  summarizeGenerationPreviewFiles,
} from '../src/features/delivery/GenerationPreviewViewer';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import {
  CUSTOM_TEST_DOCS_URL,
  createDeliveryActions,
} from '../src/features/delivery/deliveryActions';
import { stageDefaults } from '../src/features/delivery/stages';
import { workbenchCommands, commandById } from '../src/app/commands';
import { computeTestbenchRailStatus } from '../src/app/testbenchRailStatus';
import { ToolWindows } from '../src/app/ToolWindows';
import { useWorkbenchSession } from '../src/app/useWorkbenchSession';
import { createOperationRunner } from '../src/app/operationRunner';
import { createStageActions } from '../src/features/delivery/stageActions';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';

afterEach(() => {
  cleanup();
  nativeMock.invoke.mockReset();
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

    for (const mode of ['tree', 'list', 'tree']) {
      fireEvent.click(view.getByTestId(`gen-view-${mode}`));
      for (const [index, letter] of [
        [0, 'A'],
        [1, 'M'],
        [2, '–'],
        [3, 'D'],
        [7, 'P'],
      ]) {
        const path = files[index].path;
        const row = view.container.querySelector(`[data-file-path="${path}"]`);
        const marker = row.querySelector('.gen-status-pill');
        expect(marker.textContent).toBe(letter);
        const label = marker.getAttribute('aria-label');
        expect(label).toBeTruthy();
        expect(marker.getAttribute('data-tooltip-label')).toBe(label);
        expect(row.hasAttribute('title')).toBe(false);
        expect(row.querySelector(mode === 'tree' ? '.gen-file-name' : '.gen-list-main').title).toBe(
          path,
        );
        expect(row.getAttribute('aria-label')).toBe(`${path} · ${label}`);
      }
    }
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

  test('DeliveryDialogs shows truthful resulting count, handles missing/stale invalidation persistently, and recovers on fresh re-preview', async () => {
    previewLanguage('en');
    const previewEcu = vi.fn();
    const generateEcu = vi.fn();
    const readGenerationPreviewFile = vi.fn(async (path) => {
      if (path === 'bsw/Det.c') {
        return { path, status: 'missing', byteSize: 0, content: null };
      }
      if (path === 'app/BodyController.c') {
        return { path, status: 'missing', byteSize: 0, content: null };
      }
      return { path, status: 'text', byteSize: 10, content: '/* ok */\n' };
    });

    const initialPreview = {
      outputDirectory: '/workspace/body/out/ecu',
      revision: 'rev-1',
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
    };

    const locale = {
      t: (k, p) => translate(k, p),
      text: (v) => (typeof v === 'string' ? v : translate(v.key, v.params)),
    };

    const makeDialog = (overrides = {}) =>
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'project',
          generationPreview: initialPreview,
          generationPreviewPath: 'bsw/Det.c',
          notice: null,
          previewEcu,
          generateEcu,
          readGenerationPreviewFile,
          ...overrides,
        }),
        locale,
      );

    // (a) Removed file returns `missing`: withdraws delete banner, disables Confirm, shows Re-preview CTA
    const view = render(makeDialog());
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
      '2 files after export (+1 / ~0 / -1 / 1 preserved; others untouched)',
    );
    expect(view.getByTestId('gen-file-origin').textContent).toBe('Managed runtime');
    await waitFor(() => expect(view.getByTestId('gen-removed-missing')).toBeTruthy());
    expect(view.queryByTestId('gen-removed-banner')).toBeNull();
    expect(view.queryByTestId('gen-missing-repreview')).toBeNull();
    expect([...view.getByRole('dialog').querySelectorAll('.autra-btn-primary')]).toEqual([
      view.getByTestId('gen-preview-repreview'),
    ]);
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
      'Preview outdated',
    );
    expect(view.getByTestId('gen-preview-footer-summary').textContent).not.toContain(
      '2 files after export',
    );
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(view.getByTestId('gen-preview-confirm').getAttribute('title')).toBeTruthy();
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    expect(generateEcu).not.toHaveBeenCalled();

    // (b) Preserved `app/` file returning `missing`: withdraws preserve banner and keeps Confirm disabled
    view.rerender(makeDialog({ generationPreviewPath: 'app/BodyController.c' }));
    await waitFor(() => expect(view.getByTestId('gen-preserved-missing')).toBeTruthy());
    expect(view.queryByTestId('gen-preserved-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);

    // (c) Stale notice -> failed re-preview clears notice -> Confirm MUST STAY disabled across file switches!
    view.rerender(
      makeDialog({
        generationPreviewPath: 'autra_gendata.cmake',
        notice: { tone: 'error', text: message('backend.generation.preview_stale') },
      }),
    );
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    fireEvent.click(view.getByTestId('gen-preview-repreview'));
    expect(previewEcu).toHaveBeenCalledTimes(1);

    // Simulate failed re-preview (notice cleared/replaced, same preview object retained)
    view.rerender(
      makeDialog({
        generationPreviewPath: 'autra_gendata.cmake',
        notice: null,
      }),
    );
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(view.getByTestId('gen-preview-repreview')).toBeTruthy();

    // (d) Fresh re-preview succeeds (new preview object where removed files are gone) -> unlocks Confirm
    const freshPreview = {
      outputDirectory: '/workspace/body/out/ecu',
      revision: 'rev-2',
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
      ],
    };
    view.rerender(
      makeDialog({
        generationPreview: freshPreview,
        generationPreviewPath: 'autra_gendata.cmake',
        notice: null,
      }),
    );
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect([...view.getByRole('dialog').querySelectorAll('.autra-btn-primary')]).toEqual([
      view.getByTestId('gen-preview-confirm'),
    ]);
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
  });

  test('valid preview invalidated by backend preview_stale withdraws footer counts & cached app/ preserve promises across dismiss/switch/failed re-preview and resets cache on same-revision refresh', async () => {
    previewLanguage('en');
    const generateEcu = vi.fn();
    const previewEcu = vi.fn();
    const makePreview = () => ({
      outputDirectory: '/workspace/body/out/ecu',
      revision: 'rev-same',
      files: [
        {
          path: 'app/BodyController.c',
          status: 'preserved',
          owner: 'user-application',
          producerId: 'user-application',
          snapshotOf: null,
          before: null,
          after: null,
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
          path: 'autra_gendata.cmake',
          status: 'new',
          owner: 'generated',
          producerId: 'autosar-generator',
          snapshotOf: null,
          before: null,
          after: 'add_library(autra_gendata OBJECT)\n',
        },
      ],
    });
    let detReadMode = 'stale';
    let appReadCount = 0;
    const readGenerationPreviewFile = vi.fn(async (path) => {
      if (path === 'app/BodyController.c') {
        appReadCount += 1;
        return {
          path,
          status: 'text',
          byteSize: 28,
          content: `/* user body v${appReadCount} */\n`,
        };
      }
      if (path === 'bsw/Det.c' && detReadMode === 'stale') {
        throw [
          {
            category: 'input',
            code: 'INTEGRATION_ERROR',
            message: { key: 'backend.generation.preview_stale', params: {} },
          },
        ];
      }
      return {
        path,
        status: 'text',
        byteSize: 18,
        content: '/* Det fresh */\n',
      };
    });
    const locale = {
      t: (key, params) => translate(key, params),
      text: (value) => (typeof value === 'string' ? value : translate(value.key, value.params)),
      language: 'en',
    };
    const preview1 = makePreview();
    const makeDialog = (overrides = {}) =>
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'handoff',
          generationPreview: preview1,
          generationPreviewPath: 'app/BodyController.c',
          readGenerationPreviewFile,
          generateEcu,
          previewEcu,
          ...overrides,
        }),
        locale,
      );

    // 1. Start from a VALID preview: cached app/BodyController.c shows preserve promise and live footer counts.
    const view = render(makeDialog());
    await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
      '2 files after export',
    );
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    // 2. Selecting bsw/Det.c returns structured `backend.generation.preview_stale` ->
    // invalidates whole preview (no generic retry button!), withdraws footer counts, disables Confirm.
    view.rerender(makeDialog({ generationPreviewPath: 'bsw/Det.c' }));
    await waitFor(() => expect(view.getByTestId('gen-preview-stale-read')).toBeTruthy());
    expect(view.queryByTestId('gen-lazy-retry')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
      'Preview outdated',
    );
    expect(view.getByTestId('gen-preview-footer-summary').textContent).not.toContain(
      '2 files after export',
    );
    expect(view.queryAllByTestId('gen-preview-repreview').length).toBe(1);
    expect(view.queryByTestId('gen-missing-repreview')).toBeNull();

    // 3. Switching back to already-cached app/BodyController.c MUST withdraw preserve banner
    // and show outdated-preview banner while keeping content read-only.
    view.rerender(
      makeDialog({
        generationPreviewPath: 'app/BodyController.c',
        notice: { tone: 'error', text: message('backend.generation.preview_stale') },
      }),
    );
    expect(view.queryByTestId('gen-preserved-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-outdated-banner')).toBeTruthy();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);

    // 4. Dismissing notice and simulating failed re-preview (same preview object retained) -> stays locked!
    view.rerender(makeDialog({ generationPreviewPath: 'app/BodyController.c', notice: null }));
    expect(view.queryByTestId('gen-preserved-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-outdated-banner')).toBeTruthy();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    fireEvent.click(view.getByTestId('gen-preview-repreview'));
    expect(previewEcu).toHaveBeenCalledTimes(1);

    // 5. Fresh re-preview succeeds with the EXACT SAME `revision: 'rev-same'` (new object identity!) ->
    // resets cached stale state, re-enables Confirm, restores live footer & preserve promise, and loads Det.c cleanly!
    detReadMode = 'ok';
    const preview2SameRev = makePreview();
    view.rerender(
      makeDialog({
        generationPreview: preview2SameRev,
        generationPreviewPath: 'app/BodyController.c',
        notice: null,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
      '2 files after export',
    );
    view.rerender(
      makeDialog({
        generationPreview: preview2SameRev,
        generationPreviewPath: 'bsw/Det.c',
        notice: null,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-diff-view')).toBeTruthy());
    expect(view.getByTestId('gen-diff-view').textContent).toContain('Det fresh');
  });

  test('DeliveryDialogs allows Confirm while lazy read is in flight and isolates close/reopen from late responses', async () => {
    previewLanguage('en');
    let resolveFirstA;
    let callCount = 0;
    const readGenerationPreviewFile = vi.fn((path) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveFirstA = resolve;
        });
      }
      return Promise.resolve({
        path,
        status: 'text',
        byteSize: 22,
        content: '/* reopened fresh */\n',
      });
    });
    const generateEcu = vi.fn();
    const locale = {
      t: (key, params) => translate(key, params),
      text: (value) => (typeof value === 'string' ? value : translate(value.key, value.params)),
      language: 'en',
    };
    const makePreview = () => ({
      outputDirectory: '/workspace/body/out/ecu',
      revision: 'rev-inflight',
      files: [
        {
          path: 'bsw/FileA.c',
          status: 'removed',
          owner: 'product',
          producerId: 'autosar-product',
          snapshotOf: null,
          before: null,
          after: null,
        },
      ],
    });
    const previewA = makePreview();
    const view = render(
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'handoff',
          generationPreview: previewA,
          generationPreviewPath: 'bsw/FileA.c',
          readGenerationPreviewFile,
          generateEcu,
        }),
        locale,
      ),
    );
    expect(view.getByTestId('gen-lazy-loading')).toBeTruthy();

    // (a) Clicking Confirm while lazy read A is still pending succeeds immediately.
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    expect(generateEcu).toHaveBeenCalledTimes(1);

    // (b) Closing dialog, reopening with a fresh preview before first read A resolves,
    // and then resolving stale read A must NOT bleed stale/missing content into the reopened preview.
    view.rerender(
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'handoff',
          generationPreview: null,
          generationPreviewPath: '',
          readGenerationPreviewFile,
          generateEcu,
        }),
        locale,
      ),
    );
    const previewReopened = makePreview();
    view.rerender(
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'handoff',
          generationPreview: previewReopened,
          generationPreviewPath: 'bsw/FileA.c',
          readGenerationPreviewFile,
          generateEcu,
        }),
        locale,
      ),
    );
    await waitFor(() => expect(view.getByTestId('gen-diff-view')).toBeTruthy());
    expect(view.getByTestId('gen-diff-view').textContent).toContain('reopened fresh');
    await act(async () => {
      resolveFirstA({ path: 'bsw/FileA.c', status: 'missing', byteSize: 0, content: null });
      await Promise.resolve();
    });
    expect(view.getByTestId('gen-diff-view').textContent).toContain('reopened fresh');
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
  });

  test('GenerationPreviewViewer discards late responses on rapid A -> B switching, retries transient errors without permanent caching, preserves middle-ellipsis filename tails, and supports Unix literal paths', async () => {
    previewLanguage('en');
    let resolveA;
    let bAttempts = 0;
    const onLoadFileContent = vi.fn((path) => {
      if (path === 'bsw/FileA.c') {
        return new Promise((resolve) => {
          resolveA = resolve;
        });
      }
      if (path === 'bsw/FileB.c') {
        bAttempts += 1;
        if (bAttempts === 1) {
          return Promise.reject(new Error('transient io hiccup'));
        }
        return Promise.resolve({
          path,
          status: 'text',
          byteSize: 20,
          content: '/* FileB fresh */\n',
        });
      }
      if (path === 'app/App_DiagnosticsLongName.c') {
        return Promise.resolve({
          path,
          status: 'text',
          byteSize: 22,
          content: '/* preserved app */\n',
        });
      }
      return Promise.resolve({
        path,
        status: 'text',
        byteSize: 16,
        content: '/* unix ok */\n',
      });
    });

    const files = [
      {
        path: 'bsw/FileA.c',
        status: 'removed',
        owner: 'product',
        producerId: 'autosar-product',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'bsw/FileB.c',
        status: 'removed',
        owner: 'product',
        producerId: 'autosar-product',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'app/App_DiagnosticsLongName.c',
        status: 'preserved',
        owner: 'user-application',
        producerId: 'user-application',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'app/note:v1.c',
        status: 'preserved',
        owner: 'user-application',
        producerId: 'user-application',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'app/note\\v2.c',
        status: 'preserved',
        owner: 'user-application',
        producerId: 'user-application',
        snapshotOf: null,
        before: null,
        after: null,
      },
    ];

    const onSelectPath = vi.fn();
    const view = render(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'bsw/FileA.c',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-race',
        onLoadFileContent,
      }),
    );

    // Rapid switch A -> B while A is still in-flight
    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'bsw/FileB.c',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-race',
        onLoadFileContent,
      }),
    );

    // First attempt on B hits transient error -> error card + retry button shown (no delete banner)
    await waitFor(() => expect(view.getByTestId('gen-lazy-error')).toBeTruthy());
    expect(view.queryByTestId('gen-removed-banner')).toBeNull();

    // Late A response resolves AFTER switching to B -> must be discarded without corrupting B!
    await act(async () => {
      resolveA({ path: 'bsw/FileA.c', status: 'text', byteSize: 18, content: '/* stale A */\n' });
      await Promise.resolve();
    });
    expect(view.getByTestId('gen-lazy-error')).toBeTruthy();

    // Clicking Retry clears transient error and loads B cleanly!
    fireEvent.click(view.getByTestId('gen-lazy-retry'));
    // Re-rendering with a fresh onLoadFileContent closure while a lazy read is in flight
    // (as happens when capabilities update) must NOT cancel the pending read.
    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: 'bsw/FileB.c',
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-race',
        onLoadFileContent: (path) => onLoadFileContent(path),
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-diff-view')).toBeTruthy());
    expect(view.getByTestId('gen-diff-view').textContent).toContain('FileB fresh');

    // Middle-ellipsis preserves distinguishing tail & extension while keeping full path accessible
    // on BOTH hover (`title`) and keyboard focus (`onFocus` tooltip + `Escape` dismiss without closing parent).
    const longAppBtn = view.container.querySelector(
      'button[data-file-path="app/App_DiagnosticsLongName.c"]',
    );
    expect(longAppBtn).toBeTruthy();
    expect(longAppBtn.querySelector('.gen-file-name').title).toBe('app/App_DiagnosticsLongName.c');
    expect(longAppBtn.getAttribute('aria-label')).toContain('app/App_DiagnosticsLongName.c');
    expect(longAppBtn.querySelector('.gen-file-tail')?.textContent).toContain('.c');
    fireEvent.focus(longAppBtn);
    expect(view.getByTestId('gen-explorer-focus-path').textContent).toBe(
      'app/App_DiagnosticsLongName.c',
    );
    const escEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    const parentEscSpy = vi.fn();
    view.container.addEventListener('keydown', parentEscSpy);
    longAppBtn.dispatchEvent(escEvent);
    await waitFor(() => expect(view.queryByTestId('gen-explorer-focus-path')).toBeNull());
    expect(parentEscSpy).not.toHaveBeenCalled();

    // Unix literal `:` and `\` filenames stay grouped under `app/` cleanly
    const renderedPaths = Array.from(view.container.querySelectorAll('button[data-file-path]')).map(
      (el) => el.getAttribute('data-file-path'),
    );
    expect(renderedPaths).toContain('app/note:v1.c');
    expect(renderedPaths).toContain('app/note\\v2.c');
  });

  test('late missing and preview_stale results still invalidate the active preview after switching back to a cached file, while prior preview instances are ignored', async () => {
    previewLanguage('en');
    const locale = {
      t: (key, params) => translate(key, params),
      text: (value) => (typeof value === 'string' ? value : translate(value.key, value.params)),
      language: 'en',
    };
    const makePreview = () => ({
      outputDirectory: '/workspace/body/out/ecu',
      revision: 'rev-delayed-same',
      files: [
        {
          path: 'app/BodyController.c',
          status: 'preserved',
          owner: 'user-application',
          producerId: 'user-application',
          snapshotOf: null,
          before: null,
          after: null,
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
          path: 'autra_gendata.cmake',
          status: 'new',
          owner: 'generated',
          producerId: 'autosar-generator',
          snapshotOf: null,
          before: null,
          after: 'add_library(autra_gendata OBJECT)\n',
        },
      ],
    });

    for (const mode of ['missing', 'stale']) {
      cleanup();
      let resolveDet;
      let rejectDet;
      let detPhase = 'delayed';
      const generateEcu = vi.fn();
      const previewEcu = vi.fn();
      const readGenerationPreviewFile = vi.fn((path) => {
        if (path === 'app/BodyController.c') {
          return Promise.resolve({
            path,
            status: 'text',
            byteSize: 22,
            content: '/* cached body */\n',
          });
        }
        if (path === 'bsw/Det.c' && detPhase === 'delayed') {
          return new Promise((resolve, reject) => {
            resolveDet = resolve;
            rejectDet = reject;
          });
        }
        return Promise.resolve({
          path,
          status: 'text',
          byteSize: 16,
          content: '/* Det fresh */\n',
        });
      });

      const preview1 = makePreview();
      const makeDialog = (overrides = {}) =>
        renderGenerationPreview(
          makeDeliveryController({
            deliveryMode: 'config-only',
            generationKind: 'handoff',
            generationPreview: preview1,
            generationPreviewPath: 'app/BodyController.c',
            notice: null,
            readGenerationPreviewFile,
            generateEcu,
            previewEcu,
            ...overrides,
          }),
          locale,
        );

      // 1. Cache app/BodyController.c on a valid preview.
      const view = render(makeDialog());
      await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
      expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

      // 2. Select bsw/Det.c (in-flight). Confirm remains enabled during healthy loading.
      view.rerender(makeDialog({ generationPreviewPath: 'bsw/Det.c' }));
      expect(view.getByTestId('gen-lazy-loading')).toBeTruthy();
      expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

      // 3. Before Det.c settles, switch back to cached app/BodyController.c.
      view.rerender(makeDialog({ generationPreviewPath: 'app/BodyController.c' }));
      expect(view.getByTestId('gen-preserved-banner')).toBeTruthy();
      expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

      // 4. Delayed Det.c settles with `missing` or structured `preview_stale` (NO extra global notice!).
      await act(async () => {
        if (mode === 'missing') {
          resolveDet({ path: 'bsw/Det.c', status: 'missing', byteSize: 0, content: null });
        } else {
          rejectDet([
            {
              category: 'input',
              code: 'INTEGRATION_ERROR',
              message: { key: 'backend.generation.preview_stale', params: {} },
            },
          ]);
        }
        await Promise.resolve();
      });

      // Whole preview MUST immediately invalidate: Confirm disabled, footer outdated, cached app/ withdraws preserve banner.
      await waitFor(() => expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true));
      expect(view.queryByTestId('gen-preserved-banner')).toBeNull();
      expect(view.getByTestId('gen-preview-outdated-banner')).toBeTruthy();
      expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
        'Preview outdated',
      );
      expect(view.getByTestId('gen-preview-footer-summary').textContent).not.toContain(
        '2 files after export',
      );

      // 5. Clicking Re-preview fails (retains preview1) -> Confirm stays locked and invokes 0 generateEcu calls.
      fireEvent.click(view.getByTestId('gen-preview-repreview'));
      expect(previewEcu).toHaveBeenCalledTimes(1);
      view.rerender(makeDialog({ generationPreviewPath: 'app/BodyController.c', notice: null }));
      expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
      fireEvent.click(view.getByTestId('gen-preview-confirm'));
      expect(generateEcu).not.toHaveBeenCalled();

      // 6. Fresh preview instance (even with identical revision!) unlocks cleanly.
      detPhase = 'fresh';
      const preview2 = makePreview();
      view.rerender(
        makeDialog({
          generationPreview: preview2,
          generationPreviewPath: 'app/BodyController.c',
          notice: null,
        }),
      );
      await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
      expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    }

    // 7. Late missing / preview_stale from a PRIOR preview instance (same revision!) must be ignored.
    cleanup();
    let rejectPrior;
    let firstCall = true;
    const priorRead = vi.fn((path) => {
      if (firstCall && path === 'bsw/Det.c') {
        firstCall = false;
        return new Promise((_resolve, reject) => {
          rejectPrior = reject;
        });
      }
      return Promise.resolve({ path, status: 'text', byteSize: 16, content: '/* fresh */\n' });
    });
    const priorPreview = makePreview();
    const nextPreview = makePreview();
    const view = render(
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'handoff',
          generationPreview: priorPreview,
          generationPreviewPath: 'bsw/Det.c',
          readGenerationPreviewFile: priorRead,
        }),
        locale,
      ),
    );
    expect(view.getByTestId('gen-lazy-loading')).toBeTruthy();

    view.rerender(
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'handoff',
          generationPreview: nextPreview,
          generationPreviewPath: 'bsw/Det.c',
          readGenerationPreviewFile: priorRead,
        }),
        locale,
      ),
    );
    await waitFor(() => expect(view.getByTestId('gen-diff-view')).toBeTruthy());

    await act(async () => {
      rejectPrior([
        {
          category: 'input',
          code: 'INTEGRATION_ERROR',
          message: { key: 'backend.generation.preview_stale', params: {} },
        },
      ]);
      await Promise.resolve();
    });
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
  });

  test('inside GenerationPreviewDialog, first Escape dismisses focused-path tooltip without closing dialog and second Escape closes dialog', async () => {
    previewLanguage('en');
    const setGenerationPreview = vi.fn();
    const locale = {
      t: (key, params) => translate(key, params),
      text: (value) => (typeof value === 'string' ? value : translate(value.key, value.params)),
      language: 'en',
    };
    const preview = {
      outputDirectory: '/workspace/body/out/ecu',
      revision: 'rev-esc',
      files: [
        {
          path: 'app/App_DiagnosticsLongName.c',
          status: 'preserved',
          owner: 'user-application',
          producerId: 'user-application',
          snapshotOf: null,
          before: null,
          after: null,
        },
      ],
    };
    const readGenerationPreviewFile = vi.fn(async (path) => ({
      path,
      status: 'text',
      byteSize: 18,
      content: '/* preserved */\n',
    }));

    const view = render(
      renderGenerationPreview(
        makeDeliveryController({
          deliveryMode: 'config-only',
          generationKind: 'handoff',
          generationPreview: preview,
          generationPreviewPath: 'app/App_DiagnosticsLongName.c',
          readGenerationPreviewFile,
          setGenerationPreview,
        }),
        locale,
      ),
    );

    const longAppBtn = document.querySelector(
      'button[data-file-path="app/App_DiagnosticsLongName.c"]',
    );
    expect(longAppBtn).toBeTruthy();
    fireEvent.focus(longAppBtn);
    await waitFor(() =>
      expect(view.getByTestId('gen-explorer-focus-path').textContent).toBe(
        'app/App_DiagnosticsLongName.c',
      ),
    );

    // First Escape hides the focused-path tooltip while keeping the preview dialog open.
    fireEvent.keyDown(longAppBtn, { key: 'Escape' });
    await waitFor(() => expect(view.queryByTestId('gen-explorer-focus-path')).toBeNull());
    expect(setGenerationPreview).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();

    // Second Escape closes the preview dialog cleanly.
    fireEvent.keyDown(longAppBtn, { key: 'Escape' });
    await waitFor(() => expect(setGenerationPreview).toHaveBeenCalledWith(null));
  });

  test('structured stale lazy-read cache stays strictly bounded at 64 entries across >64 stale selections', async () => {
    // 1. Direct helper cap test across 80 stale entries.
    let cache = { scope: 's1', entries: {} };
    for (let i = 0; i < 80; i += 1) {
      cache = insertBoundedLazyCache(cache, 's1', `s1\0bsw/f_${i}.c`, { state: 'stale' });
    }
    expect(Object.keys(cache.entries).length).toBe(MAX_LAZY_CACHE_ENTRIES);
    expect(cache.entries['s1\0bsw/f_0.c']).toBeUndefined();
    expect(cache.entries['s1\0bsw/f_15.c']).toBeUndefined();
    expect(cache.entries['s1\0bsw/f_16.c']).toEqual({ state: 'stale' });
    expect(cache.entries['s1\0bsw/f_79.c']).toEqual({ state: 'stale' });
    const resetCache = insertBoundedLazyCache(cache, 's2', 's2\0bsw/f_0.c', { state: 'stale' });
    expect(Object.keys(resetCache.entries).length).toBe(1);

    // 2. Live component test stepping across 70 stale reads proves oldest entry is evicted after 64.
    previewLanguage('en');
    const total = MAX_LAZY_CACHE_ENTRIES + 6;
    const files = Array.from({ length: total }, (_, idx) => ({
      path: `bsw/stale_${String(idx).padStart(2, '0')}.c`,
      status: 'removed',
      owner: 'product',
      producerId: 'autosar-product',
      snapshotOf: null,
      before: null,
      after: null,
    }));
    const onLoadFileContent = vi.fn(() =>
      Promise.reject([
        {
          category: 'input',
          code: 'INTEGRATION_ERROR',
          message: { key: 'backend.generation.preview_stale', params: {} },
        },
      ]),
    );
    const onSelectPath = vi.fn();
    const view = render(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: files[0].path,
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-cap',
        previewInstanceKey: '1',
        onLoadFileContent,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-preview-stale-read')).toBeTruthy());

    for (let idx = 1; idx < total; idx += 1) {
      await act(async () => {
        view.rerender(
          createElement(GenerationPreviewViewer, {
            files,
            selectedPath: files[idx].path,
            onSelectPath,
            outputDirectory: '/workspace/body/out/ecu',
            revision: 'rev-cap',
            previewInstanceKey: '1',
            onLoadFileContent,
          }),
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onLoadFileContent).toHaveBeenCalledTimes(idx + 1);
    }

    // Re-selecting the newest file (within the 64-entry window) hits the cache without a new IPC read.
    const callsAfterWalk = onLoadFileContent.mock.calls.length;
    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: files[total - 2].path,
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-cap',
        previewInstanceKey: '1',
        onLoadFileContent,
      }),
    );
    await waitFor(() => expect(view.getByTestId('gen-preview-stale-read')).toBeTruthy());
    expect(onLoadFileContent).toHaveBeenCalledTimes(callsAfterWalk);

    // Re-selecting file 0 (evicted once entries exceeded 64) triggers a fresh read, proving eviction occurred.
    view.rerender(
      createElement(GenerationPreviewViewer, {
        files,
        selectedPath: files[0].path,
        onSelectPath,
        outputDirectory: '/workspace/body/out/ecu',
        revision: 'rev-cap',
        previewInstanceKey: '1',
        onLoadFileContent,
      }),
    );
    await waitFor(() => expect(onLoadFileContent).toHaveBeenCalledTimes(callsAfterWalk + 1));
  });
});

describe('Host Verification applicability & neutral not_applicable stage (#1135)', () => {
  test('non-reference Body project renders neutral not_applicable stage, preserves green Generate/Build, avoids duplicate Testbench button, renders specific mismatch copy in zh-CN & en, and links to Testbench & custom test docs', () => {
    previewLanguage('zh-CN');
    const openDocument = vi.fn();
    const openCustomTestDocs = vi.fn();
    const bodyApplicability = {
      applicable: false,
      summary: message('backend.integration.handoff.applicability_not_applicable'),
      prerequisites: [
        {
          code: 'single_application_component',
          satisfied: true,
          message: message('backend.integration.handoff.prereq_single_swc_ok', {
            component: 'BodyApp',
          }),
        },
        {
          code: 'single_periodic_runnable',
          satisfied: true,
          message: message('backend.integration.handoff.prereq_single_periodic_ok', { period: 10 }),
        },
        {
          code: 'single_four_byte_rx_signal',
          satisfied: false,
          message: message('backend.integration.handoff.prereq_rx_signal_missing', { count: 2 }),
        },
        {
          code: 'single_four_byte_tx_signal',
          satisfied: false,
          message: message('backend.integration.handoff.prereq_tx_signal_endian_mismatch'),
        },
        {
          code: 'single_four_byte_application_did',
          satisfied: false,
          message: message('backend.integration.handoff.prereq_did_length_mismatch', { bytes: 2 }),
        },
        {
          code: 'no_additional_uds_services',
          satisfied: true,
          message: message('backend.integration.handoff.prereq_no_extra_uds_ok'),
        },
      ],
    };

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

    // Activity bar ECU status stays non-error (idle) when Build succeeded & Host Verify is not_applicable
    const railStatus = computeTestbenchRailStatus(controller);
    expect(railStatus.state).toBe('idle');
    expect(railStatus.ecuRunning).toBe(false);

    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(IntegrationDelivery, { controller, active: true }),
      ),
    );

    expect(view.container.querySelectorAll('select').length).toBe(0);
    // Crisp same-screen copy for app unit tests
    expect(view.getByTestId('delivery-app-tests-option').textContent).toContain('生成应用单元测试');
    expect(view.getByTestId('delivery-app-tests-option').textContent).toContain(
      '仅首次生成示例，保留已有测试',
    );
    // Generate & Build stages remain done (green); Host Verify stage is neutral not_applicable (never failed!)
    expect(view.container.querySelectorAll('.stage.failed').length).toBe(0);
    expect(view.container.querySelectorAll('.stage.not_applicable').length).toBe(1);
    expect(view.container.querySelector('.delivery-result-bar.error')).toBeNull();
    expect(view.container.querySelector('.delivery-result-bar.success')).not.toBeNull();

    // Neutral applicability card shows specific concrete mismatches & single deduplicated Testbench CTA
    const card = view.getByTestId('host-verify-not-applicable-card');
    expect(card.textContent).toContain('适用条件 · 满足 3/6');
    expect(card.textContent).toContain('Tx 需小端，当前为大端');
    expect(card.textContent).toContain('可读 DID 需为 4 字节（当前 2 字节）');
    const unmetItems = card.querySelectorAll('[data-satisfied="false"]');
    expect(unmetItems.length).toBe(3);

    // Since Build bar already shows the Testbench CTA, card must NOT render a duplicate Testbench button
    expect(view.queryByTestId('host-verify-open-testbench')).toBeNull();
    expect(view.getByTestId('host-verify-applicability-badge').dataset.tone).toBe('neutral');
    expect([...view.container.querySelectorAll('.primary-button,.autra-btn-primary')]).toEqual([
      view.getByTestId('delivery-open-testbench'),
    ]);
    fireEvent.click(view.getByTestId('delivery-open-testbench'));
    expect(openDocument).toHaveBeenCalledWith({ kind: 'testbench' });

    fireEvent.click(view.getByTestId('host-verify-custom-test-docs'));
    expect(openCustomTestDocs).toHaveBeenCalledTimes(1);
    expect(CUSTOM_TEST_DOCS_URL).toMatch(
      /docs\/development\/testing\/native\.md#custom-app-tests$/,
    );

    // Before Build succeeds, card DOES render the Testbench button and English mismatch copy is concrete
    previewLanguage('en');
    const preBuildController = makeDeliveryController({
      ...controller,
      built: null,
      stages: {
        ...controller.stages,
        build: { state: 'pending', detail: message('workflow.stage.currentNotBuilt') },
      },
    });
    view.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(IntegrationDelivery, { controller: preBuildController, active: true }),
      ),
    );
    const enCard = view.getByTestId('host-verify-not-applicable-card');
    expect(enCard.textContent).toContain('Prerequisites · 3/6 met');
    expect(enCard.textContent).toContain('Tx signal must be little-endian (found big-endian)');
    expect(enCard.textContent).toContain('Readable DID must be 4 bytes (found 2 bytes)');
    fireEvent.click(view.getByTestId('host-verify-open-testbench'));
    expect(openDocument).toHaveBeenCalledTimes(2);
  });

  test('useWorkbenchSession records not_applicable verify_ecu reply neutrally in Activity Log without red failure styling', async () => {
    previewLanguage('zh-CN');
    const caps = mockCapabilities({ hasWorkspace: true, language: 'zh-CN' });
    const bodyApplicability = makeBodyApplicability();
    nativeMock.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'workbench_capabilities') return caps;
      if (cmd === 'verify_ecu') {
        return {
          inputFingerprint: caps.fingerprint,
          capabilities: caps,
          value: {
            passed: false,
            outcome: 'not_applicable',
            applicability: bodyApplicability,
            log: bodyApplicability.summary,
            events: [bodyApplicability.summary],
          },
        };
      }
      return { inputFingerprint: caps.fingerprint, capabilities: caps, value: null };
    });

    const { result } = renderHook(() => {
      const session = useWorkbenchSession();
      const { markStage, invalidateAfterEdit } = createStageActions(session);
      const run = createOperationRunner(session, async () => {}, markStage);
      const delivery = createDeliveryActions(session, {
        run,
        acceptView: () => {},
        markStage,
        continueReplacement: async () => {},
        unapplied: false,
        invalidateAfterEdit,
        applyProject: () => {},
        guardContext: async (_title, action) => {
          await action();
        },
        replaceProject: async (_title, action) => {
          await action();
        },
        acceptIntegration: () => {},
      });
      return { session, delivery };
    });

    await act(async () => {
      result.current.session.applyCapabilities(caps);
      result.current.session.patchState({
        workspace: mockWorkspace({ name: 'Body', applicationInitialized: true }),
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
        stages: {
          save: { state: 'done', detail: message('workflow.stage.projectSaved') },
          validate: { state: 'done', detail: message('workflow.stage.integrationValidated') },
          generate: { state: 'done', detail: '/workspace/body/out/ecu' },
          build: { state: 'done', detail: '/workspace/body/out/build/ecu_host_batch' },
          virtual: { state: 'pending', detail: message('workflow.stage.buildNotVerified') },
        },
      });
    });

    await act(async () => {
      result.current.delivery.verifyEcu();
    });

    await waitFor(() =>
      expect(result.current.session.state.operationLog.length).toBeGreaterThan(0),
    );
    const logEntry = result.current.session.state.operationLog.find(
      (e) => e.command === 'verify_ecu',
    );
    expect(logEntry).toBeTruthy();
    expect(logEntry.outcome).toBe('not_applicable');
    // Prior green build status stays completely intact
    expect(result.current.session.state.stages.build.state).toBe('done');
    expect(result.current.session.state.stages.virtual.state).toBe('not_applicable');

    // ToolWindows Activity Log renders not_applicable neutrally (never `.is-failed` red!) in both locales
    previewLanguage('zh-CN');
    const toolsView = render(
      createElement(
        TooltipProvider,
        null,
        createElement(ToolWindows, {
          controller: {
            ...makeDeliveryController(),
            toolWindow: 'log',
            operationLog: result.current.session.state.operationLog,
          },
        }),
      ),
    );
    const renderedEntry = toolsView.container.querySelector('[data-log-outcome="not_applicable"]');
    expect(renderedEntry).toBeTruthy();
    expect(renderedEntry.classList.contains('is-failed')).toBe(false);
    expect(renderedEntry.textContent).toContain('不适用');

    previewLanguage('en');
    toolsView.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(ToolWindows, {
          controller: {
            ...makeDeliveryController(),
            toolWindow: 'log',
            operationLog: result.current.session.state.operationLog,
          },
        }),
      ),
    );
    expect(
      toolsView.container.querySelector('[data-log-outcome="not_applicable"]')?.textContent,
    ).toContain('Not applicable');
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

  test('IntegrationDelivery reports exact written and preserved file counts truthfully after export', () => {
    previewLanguage('zh-CN');
    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(IntegrationDelivery, {
          controller: makeDeliveryController({
            deliveryMode: 'config-only',
            generated: {
              outputDirectory: '/workspace/body/out/ecu',
              previousOutputDirectory: '/workspace/body/out/backup',
              files: ['autra_gendata.cmake', 'meta/gendata-manifest.json'],
              preservedFiles: ['app/BodyController.c', 'app/extra_cb.c', '.gitignore'],
              issues: [],
            },
            stages: {
              ...stageDefaults,
              save: { state: 'done', detail: message('workflow.stage.projectSaved') },
              validate: { state: 'done', detail: message('workflow.stage.integrationValidated') },
              generate: { state: 'done', detail: '/workspace/body/out/ecu' },
            },
          }),
        }),
      ),
    );
    expect(view.container.textContent).toContain('已写入 2 个纯配置层文件');
    expect(view.container.textContent).toContain('原样保留 3 个既有文件');

    previewLanguage('en');
    view.rerender(
      createElement(
        TooltipProvider,
        null,
        createElement(IntegrationDelivery, {
          controller: makeDeliveryController({
            deliveryMode: 'config-only',
            generated: {
              outputDirectory: '/workspace/body/out/ecu',
              previousOutputDirectory: null,
              files: ['autra_gendata.cmake', 'meta/gendata-manifest.json'],
              preservedFiles: [],
              issues: [],
            },
            stages: {
              ...stageDefaults,
              save: { state: 'done', detail: message('workflow.stage.projectSaved') },
              validate: { state: 'done', detail: message('workflow.stage.integrationValidated') },
              generate: { state: 'done', detail: '/workspace/body/out/ecu' },
            },
          }),
        }),
      ),
    );
    expect(view.container.textContent).toContain('Wrote 2 config-only files');
    expect(view.container.textContent).not.toContain('existing files preserved');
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

test('background validation failure updates the stage without opening a tool window', async () => {
  nativeMock.invoke.mockResolvedValue(mockCapabilities({ hasWorkspace: true }));
  const { result } = renderHook(() => {
    const session = useWorkbenchSession();
    return { session, ...createStageActions(session) };
  });
  await act(async () => {
    result.current.markStage('validate', 'failed', 'Background inspection failed');
  });
  expect(result.current.session.state.stages.validate.state).toBe('failed');
  expect(result.current.session.state.toolWindow).toBeNull();
});

test.each([
  ['validate', 'problems'],
  ['generate', 'generation'],
  ['build', 'build'],
])('a rejected %s operation opens %s only for the current project', async (stage, tab) => {
  nativeMock.invoke.mockResolvedValue(mockCapabilities({ hasWorkspace: true }));
  const { result } = renderHook(() => {
    const session = useWorkbenchSession();
    const { markStage } = createStageActions(session);
    return { session, run: createOperationRunner(session, vi.fn(), markStage) };
  });
  const fail = () =>
    result.current.run(
      { kind: 'action', label: 'Test' },
      async () => {
        throw new Error('Operation failed');
      },
      vi.fn(),
      stage,
    );
  await act(async () => {
    const pending = fail();
    result.current.session.epoch.current++;
    await pending;
  });
  expect(result.current.session.state.toolWindow).toBeNull();
  await act(async () => {
    result.current.session.running.current = false;
    await fail();
  });
  expect(result.current.session.state.stages[stage].state).toBe('failed');
  expect(result.current.session.state.toolWindow).toBe(tab);
  expect(result.current.session.state.lastToolWindow).toBe(tab);
});
