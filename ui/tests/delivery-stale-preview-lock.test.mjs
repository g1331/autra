// @vitest-environment jsdom
import { createElement, useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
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

import { composedMessage, message, previewLanguage, useLocale } from '../src/i18n';
import { createOperationRunner } from '../src/app/operationRunner';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import { renderGenerationPreview } from '../src/features/delivery/DeliveryDialogs';
import {
  extractStalePreviewMessage,
  isStalePreviewError,
} from '../src/features/delivery/GenerationPreviewViewer';
import { createStageActions } from '../src/features/delivery/stageActions';
import { errorText, headline } from '../src/shared/ui/forms';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { mockCapabilities, mockWorkspace } from './support/workbench-state.mjs';

afterEach(() => {
  cleanup();
  nativeMock.invoke.mockReset();
  vi.restoreAllMocks();
  previewLanguage('system');
});

function makeConfigOnlyPreview(overrides = {}) {
  return {
    outputDirectory: '/workspace/VirtualEcuDidDtc/out/ecu',
    revision: overrides.revision ?? 'rev-config-only-1',
    files: overrides.files ?? [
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
        path: 'generated/include/CanIf_Can.h',
        status: 'unchanged',
        owner: 'generated',
        producerId: 'autosar-generator',
        snapshotOf: null,
        before: '#ifndef CANIF_CAN_H\n#define CANIF_CAN_H\n#endif\n',
        after: '#ifndef CANIF_CAN_H\n#define CANIF_CAN_H\n#endif\n',
      },
      {
        path: 'bsw/comm/CanIf/include/CanIf.h',
        status: 'removed',
        owner: 'product',
        producerId: 'autosar-product',
        snapshotOf: null,
        before: null,
        after: null,
      },
      {
        path: 'app/EchoApplication/EchoApplication.c',
        status: 'preserved',
        owner: 'user-application',
        producerId: 'user-application',
        snapshotOf: null,
        before: null,
        after: null,
      },
    ],
    ...overrides,
  };
}

function makeStaleDiagnostic(
  key = 'backend.generation.preview_stale',
  code = 'GENERATION_PREVIEW_STALE',
) {
  return [
    {
      category: 'tool',
      code,
      file: null,
      object: null,
      message: { key, params: {} },
      remedy: { key: 'backend.workbench.resolve_context', params: {} },
    },
  ];
}

function makeNonStaleDiagnostic(
  msg = 'Permission denied writing /workspace/VirtualEcuDidDtc/out/ecu',
  code = 'WORKBENCH_CONTEXT',
) {
  return [
    {
      category: 'tool',
      code,
      file: null,
      object: null,
      message: msg,
      remedy: { key: 'backend.workbench.resolve_context', params: {} },
    },
  ];
}

function createWiredHarnessSession({
  initialPreview,
  initialPath = 'autra_gendata.cmake',
  deliveryMode = 'config-only',
  generationKind = 'handoff',
}) {
  const store = createWorkbenchStore();
  const capabilities = mockCapabilities({
    hasWorkspace: true,
    deliveryMode,
  });
  store.patch({
    capabilities,
    workspace: mockWorkspace({ name: 'VirtualEcuDidDtc', applicationInitialized: true }),
    deliveryMode,
    generationKind,
    ecuOutputDirectory: initialPreview?.outputDirectory ?? '/workspace/VirtualEcuDidDtc/out/ecu',
    generationPreview: initialPreview,
    generationPreviewPath: initialPath,
  });
  const stateRef = { current: store.getSnapshot() };
  const capabilitiesRef = { current: capabilities };
  const running = { current: false };
  const epoch = { current: 1 };
  const pendingReplacement = { current: null };

  const patchState = (patch) => {
    store.patch(patch);
    stateRef.current = store.getSnapshot();
  };

  const field = (key) => (next) => {
    const current = store.getSnapshot();
    const resolved = typeof next === 'function' ? next(current[key]) : next;
    patchState({ [key]: resolved });
  };

  const call = async (command, args = {}) => {
    const reply = await nativeMock.invoke(command, {
      fingerprint: capabilitiesRef.current.fingerprint,
      ...args,
    });
    return reply?.value ?? reply;
  };

  const session = {
    get state() {
      return store.getSnapshot();
    },
    stateRef,
    capabilitiesRef,
    running,
    epoch,
    pendingReplacement,
    patchState,
    field,
    call,
  };

  const { invalidateAfterEdit, markStage } = createStageActions(session);
  const run = createOperationRunner(session, async () => {}, markStage);
  const actions = createDeliveryActions(session, {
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

  const handle = {
    store,
    getState: () => store.getSnapshot(),
    patchState,
    switchProject: (patch) => {
      epoch.current += 1;
      running.current = false;
      patchState({ busy: null, ...patch });
    },
    setNotice: field('notice'),
    setGenerationPreview: field('generationPreview'),
    setGenerationPreviewPath: field('generationPreviewPath'),
    generateEcu: () => actions.generateEcu(),
    previewEcu: () => actions.previewEcu(),
    buildController: (snapshot) => ({
      ...snapshot,
      ...actions,
      cancelOperation: () => {},
      setNotice: field('notice'),
      setGenerationPreview: field('generationPreview'),
      setGenerationPreviewPath: field('generationPreviewPath'),
    }),
  };

  return handle;
}

/**
 * Real React harness wiring `createWorkbenchStore` + `createOperationRunner` + `createDeliveryActions`
 * + `renderGenerationPreview`, exercising the exact production IPC error envelope & state flow.
 */
function WiredGenerationPreviewHarness({
  initialPreview,
  initialPath = 'autra_gendata.cmake',
  deliveryMode = 'config-only',
  generationKind = 'handoff',
  onReady,
}) {
  const locale = useLocale();
  const [harness] = useState(() =>
    createWiredHarnessSession({
      initialPreview,
      initialPath,
      deliveryMode,
      generationKind,
    }),
  );
  const [snapshot, setSnapshot] = useState(() => harness.getState());

  useEffect(() => {
    onReady?.(harness);
    return harness.store.subscribe(() => {
      setSnapshot(harness.getState());
    });
  }, [harness, onReady]);

  return createElement(
    TooltipProvider,
    null,
    renderGenerationPreview(harness.buildController(snapshot), locale),
  );
}

describe('BUG-13 (#1302) structured stale preview lock on direct confirm rejection', () => {
  test('isStalePreviewError & extractStalePreviewMessage distinguish structured stale errors from ordinary WORKBENCH_CONTEXT errors across composed operationRunner envelopes', () => {
    // 1. Real operationRunner error envelope carrying GENERATION_PREVIEW_STALE + preview_stale
    const staleDiags = makeStaleDiagnostic(
      'backend.generation.preview_stale',
      'GENERATION_PREVIEW_STALE',
    );
    const staleNoticeText = composedMessage('controller.operation.failed', {
      label: message('activity.generate'),
      error: headline(staleDiags),
    });
    const staleNoticeDetail = errorText(staleDiags);
    expect(isStalePreviewError(staleDiags)).toBe(true);
    expect(isStalePreviewError(staleNoticeText)).toBe(true);
    expect(isStalePreviewError(staleNoticeDetail)).toBe(true);
    expect(extractStalePreviewMessage(staleNoticeText)).toEqual(
      message('backend.generation.preview_stale'),
    );

    // 2. Commit-race confirmation_stale key wrapped in composedMessage
    const confirmStaleDiags = makeStaleDiagnostic(
      'backend.generation.confirmation_stale',
      'GENERATION_PREVIEW_STALE',
    );
    const confirmNoticeText = composedMessage('controller.operation.failed', {
      label: message('activity.generate'),
      error: headline(confirmStaleDiags),
    });
    expect(isStalePreviewError(confirmNoticeText)).toBe(true);
    expect(extractStalePreviewMessage(confirmNoticeText)).toEqual(
      message('backend.generation.confirmation_stale'),
    );

    // 3. Backward-compatible detection if a stale key arrives under WORKBENCH_CONTEXT
    //    or inside a JSON-serialized IPC error envelope
    const legacyStale = makeStaleDiagnostic(
      'backend.generation.preview_stale',
      'WORKBENCH_CONTEXT',
    );
    expect(isStalePreviewError(errorText(legacyStale))).toBe(true);
    expect(isStalePreviewError(JSON.stringify(staleDiags))).toBe(true);
    expect(extractStalePreviewMessage(JSON.stringify(confirmStaleDiags))).toEqual(
      message('backend.generation.confirmation_stale'),
    );
    expect(isStalePreviewError(new Error(JSON.stringify(legacyStale)))).toBe(true);

    // 4. Ordinary non-stale errors MUST NOT be misclassified as stale preview,
    //    including raw permission/IO paths containing exact stale message key substrings!
    const nonStaleCases = [
      makeNonStaleDiagnostic('Permission denied writing output directory', 'WORKBENCH_CONTEXT'),
      // Path spoofing containing code or full stale key literals inside raw IO message must NOT trigger stale lock!
      makeNonStaleDiagnostic(
        'Permission denied: /tmp/GENERATION_PREVIEW_STALE/out/autra_gendata.cmake',
        'WORKBENCH_CONTEXT',
      ),
      makeNonStaleDiagnostic(
        'Permission denied: /tmp/backend.generation.preview_stale/out',
        'WORKBENCH_CONTEXT',
      ),
      makeNonStaleDiagnostic(
        'Permission denied: /tmp/backend.generation.confirmation_stale/out',
        'WORKBENCH_CONTEXT',
      ),
      makeNonStaleDiagnostic('{"key":"backend.generation.preview_stale"}', 'WORKBENCH_CONTEXT'),
      makeNonStaleDiagnostic(
        { key: 'backend.generation.output_changed_type', params: { path: '/tmp/out' } },
        'WORKBENCH_CONTEXT',
      ),
      makeNonStaleDiagnostic(
        { key: 'backend.generation.output_install_failed', params: { error: 'EACCES' } },
        'WORKBENCH_CONTEXT',
      ),
      makeNonStaleDiagnostic(
        { key: 'backend.workbench.operation_cancelled', params: {} },
        'WORKBENCH_CONTEXT',
      ),
      makeNonStaleDiagnostic(
        { key: 'backend.workbench.stale_delivery', params: {} },
        'WORKBENCH_CONTEXT',
      ),
      makeNonStaleDiagnostic(
        { key: 'backend.external_sdk.directory_missing', params: { path: '/opt/sdk' } },
        'EXTERNAL_SDK_DIRECTORY',
      ),
    ];

    for (const diags of nonStaleCases) {
      const wrappedText = composedMessage('controller.operation.failed', {
        label: message('activity.generate'),
        error: headline(diags),
      });
      const wrappedDetail = errorText(diags);
      expect(isStalePreviewError(diags)).toBe(false);
      expect(isStalePreviewError(wrappedText)).toBe(false);
      expect(isStalePreviewError(wrappedDetail)).toBe(false);
      expect(extractStalePreviewMessage(wrappedText)).toBeNull();
    }

    // Raw free-text strings and Error instances containing stale key substrings must also return false.
    for (const rawFreeText of [
      'backend.generation.preview_stale',
      'backend.generation.confirmation_stale',
      'Permission denied: /tmp/backend.generation.preview_stale/out',
      'Permission denied: /tmp/backend.generation.confirmation_stale/out',
      new Error('Permission denied: /tmp/backend.generation.preview_stale/out'),
      new Error('Permission denied: /tmp/backend.generation.confirmation_stale/out'),
    ]) {
      expect(isStalePreviewError(rawFreeText)).toBe(false);
      expect(extractStalePreviewMessage(rawFreeText)).toBeNull();
    }
  });

  test('① direct confirm rejection locks whole preview irreversibly across cached file switches, notice dismiss, and failed re-preview with 0 secondary confirm IPC calls, then unlocks on fresh re-preview', async () => {
    previewLanguage('zh-CN');
    let confirmCalls = 0;
    let repreviewAttempts = 0;
    const initialPreview = makeConfigOnlyPreview({ revision: 'rev-same-1' });
    const freshPreview = makeConfigOnlyPreview({
      revision: 'rev-same-1',
      files: initialPreview.files.filter((f) => f.path !== 'bsw/comm/CanIf/include/CanIf.h'),
    });

    nativeMock.invoke.mockImplementation(async (command, args) => {
      if (command === 'generate_ecu_project') {
        confirmCalls += 1;
        if (confirmCalls === 1) {
          throw makeStaleDiagnostic('backend.generation.preview_stale', 'GENERATION_PREVIEW_STALE');
        }
        return {
          value: {
            outputDirectory: args.outputDirectory,
            target: 'linux-x64-controlled-v1',
            deliveryMode: 'config-only',
            files: [],
            issues: [],
          },
        };
      }
      if (command === 'read_generation_preview_file') {
        if (args.relativePath === 'app/EchoApplication/EchoApplication.c') {
          return {
            value: {
              path: args.relativePath,
              status: 'text',
              byteSize: 42,
              content: '/* user EchoApplication.c */\n',
            },
          };
        }
        return {
          value: { path: args.relativePath, status: 'missing', byteSize: 0, content: null },
        };
      }
      if (command === 'inspect_integration') {
        return {
          value: {
            description: { ecuName: 'VirtualEcuDidDtc' },
            diagnostics: [],
            hostVerification: null,
          },
        };
      }
      if (command === 'preview_ecu_project') {
        repreviewAttempts += 1;
        if (repreviewAttempts === 1) {
          throw makeNonStaleDiagnostic('Temporary IO error reading output directory');
        }
        return { value: freshPreview };
      }
      return { value: null };
    });

    let api = null;
    const view = render(
      createElement(WiredGenerationPreviewHarness, {
        initialPreview,
        initialPath: 'autra_gendata.cmake',
        onReady: (handle) => {
          api = handle;
        },
      }),
    );

    // Initial valid state: Confirm enabled, live footer counts visible, Re-preview absent.
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain('导出后共');
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();

    // Direct click Confirm WITHOUT ever clicking CanIf.h!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));

    await waitFor(() => {
      expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
      expect(view.getByTestId('gen-preview-repreview')).toBeTruthy();
      expect(view.getByTestId('gen-preview-outdated-banner')).toBeTruthy();
    });

    // Verify in-dialog expiry reason, withdrawn footer counts, sole primary CTA = Re-preview.
    expect(confirmCalls).toBe(1);
    const dialog = view.getByRole('dialog');
    expect(dialog.querySelector('.notice.error')?.textContent).toContain('生成预览已失效');
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain('预览已过期');
    expect(view.getByTestId('gen-preview-footer-summary').textContent).not.toContain('导出后共');
    expect([...dialog.querySelectorAll('.autra-btn-primary')]).toEqual([
      view.getByTestId('gen-preview-repreview'),
    ]);

    // Switch to cached/preserved EchoApplication.c -> preserve promise withdrawn, Confirm stays locked.
    fireEvent.click(
      dialog.querySelector('button[data-file-path="app/EchoApplication/EchoApplication.c"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-preview-outdated-banner')).toBeTruthy());
    expect(view.queryByTestId('gen-preserved-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);

    // Switch to cached CanIf_Can.h -> outdated banner stays, Confirm stays locked.
    fireEvent.click(dialog.querySelector('button[data-file-path="generated/include/CanIf_Can.h"]'));
    await waitFor(() => expect(view.getByTestId('gen-preview-outdated-banner')).toBeTruthy());
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);

    // Dismiss error notice -> Confirm MUST STAY disabled AND expiry reason remains visible inside dialog!
    act(() => {
      api.setNotice(null);
    });
    expect(dialog.querySelector('.notice.error')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(view.getByTestId('gen-preview-repreview')).toBeTruthy();
    expect(view.getByTestId('gen-preview-outdated-reason').textContent).toContain('生成预览已失效');

    // Click Re-preview when re-preview FAILS -> Confirm MUST STAY disabled!
    fireEvent.click(view.getByTestId('gen-preview-repreview'));
    await waitFor(() => expect(repreviewAttempts).toBe(1));
    await waitFor(() => expect(dialog.querySelector('.notice.error')).toBeTruthy());
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(view.getByTestId('gen-preview-repreview')).toBeTruthy();
    expect(view.getByTestId('gen-preview-outdated-reason').textContent).toContain('生成预览已失效');

    // Attempting to click Confirm OR calling generateEcu() directly MUST invoke 0 secondary IPC calls!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    act(() => {
      api.generateEcu();
    });
    expect(confirmCalls).toBe(1);

    // Click Re-preview again -> SUCCEEDS returning fresh preview (even with identical revision string!) -> unlocks cleanly.
    fireEvent.click(view.getByTestId('gen-preview-repreview'));
    await waitFor(() => expect(repreviewAttempts).toBe(2));
    await waitFor(() => expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false));
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain('导出后共');
    expect([...dialog.querySelectorAll('.autra-btn-primary')]).toEqual([
      view.getByTestId('gen-preview-confirm'),
    ]);

    // Switching to EchoApplication.c on the fresh preview restores preserved promise cleanly.
    fireEvent.click(
      dialog.querySelector('button[data-file-path="app/EchoApplication/EchoApplication.c"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());

    // Confirming the fresh preview now invokes generate_ecu_project and closes dialog cleanly.
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmCalls).toBe(2));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  });

  test('② clicking missing file first still locks whole preview across cached file switches with 0 confirm IPC calls', async () => {
    previewLanguage('zh-CN');
    let confirmCalls = 0;
    const initialPreview = makeConfigOnlyPreview();

    nativeMock.invoke.mockImplementation(async (command, args) => {
      if (command === 'generate_ecu_project') {
        confirmCalls += 1;
        return { value: null };
      }
      if (command === 'read_generation_preview_file') {
        if (args.relativePath === 'app/EchoApplication/EchoApplication.c') {
          return {
            value: {
              path: args.relativePath,
              status: 'text',
              byteSize: 42,
              content: '/* cached user file */\n',
            },
          };
        }
        return {
          value: { path: args.relativePath, status: 'missing', byteSize: 0, content: null },
        };
      }
      return { value: null };
    });

    let api = null;
    const view = render(
      createElement(WiredGenerationPreviewHarness, {
        initialPreview,
        initialPath: 'app/EchoApplication/EchoApplication.c',
        onReady: (handle) => {
          api = handle;
        },
      }),
    );

    const dialog = view.getByRole('dialog');
    await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    // Click missing CanIf.h first.
    fireEvent.click(
      dialog.querySelector('button[data-file-path="bsw/comm/CanIf/include/CanIf.h"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-removed-missing')).toBeTruthy());
    expect(view.queryByTestId('gen-removed-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(view.getByTestId('gen-preview-repreview')).toBeTruthy();

    // Switch back to cached EchoApplication.c -> remains locked, preserve banner withdrawn, 0 confirm IPC calls.
    fireEvent.click(
      dialog.querySelector('button[data-file-path="app/EchoApplication/EchoApplication.c"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-preview-outdated-banner')).toBeTruthy());
    expect(view.queryByTestId('gen-preserved-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);

    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    act(() => {
      api.generateEcu();
    });
    expect(confirmCalls).toBe(0);
  });

  test('③ ordinary non-stale errors (including generic WORKBENCH_CONTEXT) surface error in dialog without mis-locking preview as stale', async () => {
    previewLanguage('en');
    let confirmCalls = 0;
    const initialPreview = makeConfigOnlyPreview();

    nativeMock.invoke.mockImplementation(async (command, args) => {
      if (command === 'generate_ecu_project') {
        confirmCalls += 1;
        if (confirmCalls === 1) {
          throw makeNonStaleDiagnostic(
            'Permission denied writing /workspace/VirtualEcuDidDtc/out/ecu',
            'WORKBENCH_CONTEXT',
          );
        }
        if (confirmCalls === 2) {
          throw makeNonStaleDiagnostic(
            {
              key: 'backend.generation.output_changed_type',
              params: { path: args.outputDirectory },
            },
            'WORKBENCH_CONTEXT',
          );
        }
        return {
          value: {
            outputDirectory: args.outputDirectory,
            target: 'linux-x64-controlled-v1',
            deliveryMode: 'config-only',
            files: [],
            issues: [],
          },
        };
      }
      if (command === 'read_generation_preview_file') {
        return {
          value: {
            path: args.relativePath,
            status: 'text',
            byteSize: 28,
            content: '/* preserved user app */\n',
          },
        };
      }
      return { value: null };
    });

    const view = render(
      createElement(WiredGenerationPreviewHarness, {
        initialPreview,
        initialPath: 'autra_gendata.cmake',
      }),
    );

    const dialog = view.getByRole('dialog');

    // 1. Generic WORKBENCH_CONTEXT permission error -> error shown in dialog, Confirm NOT locked!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmCalls).toBe(1));
    await waitFor(() =>
      expect(dialog.querySelector('.notice.error')?.textContent).toContain('Permission denied'),
    );
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.getByTestId('gen-preview-footer-summary').textContent).toContain(
      'files after export',
    );

    // Preserved app/ promise stays intact because preview is NOT stale.
    fireEvent.click(
      dialog.querySelector('button[data-file-path="app/EchoApplication/EchoApplication.c"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    // 2. Structured non-stale WORKBENCH_CONTEXT key (output_changed_type) -> still NOT locked!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmCalls).toBe(2));
    await waitFor(() => expect(dialog.querySelector('.notice.error')).toBeTruthy());
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();

    // 3. Retry succeeds cleanly once external permission/path issue is fixed.
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmCalls).toBe(3));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  });

  test('④ new preview instances across close/reopen, project switch, and late confirm rejection remain strictly isolated', async () => {
    previewLanguage('en');
    let rejectPreview1Confirm = null;
    let confirmCall = 0;

    nativeMock.invoke.mockImplementation(async (command) => {
      if (command === 'generate_ecu_project') {
        confirmCall += 1;
        if (confirmCall === 1) {
          throw makeStaleDiagnostic('backend.generation.preview_stale', 'GENERATION_PREVIEW_STALE');
        }
        return new Promise((_resolve, reject) => {
          rejectPreview1Confirm = reject;
        });
      }
      return { value: null };
    });

    const projectAPreview1 = makeConfigOnlyPreview({
      outputDirectory: '/workspace/ProjectA/out/ecu',
      revision: 'rev-shared',
    });
    const projectAPreview2 = makeConfigOnlyPreview({
      outputDirectory: '/workspace/ProjectA/out/ecu',
      revision: 'rev-shared',
    });
    const projectBPreview = makeConfigOnlyPreview({
      outputDirectory: '/workspace/ProjectB/out/ecu',
      revision: 'rev-shared',
    });

    let api = null;
    const view = render(
      createElement(WiredGenerationPreviewHarness, {
        initialPreview: projectAPreview1,
        initialPath: 'autra_gendata.cmake',
        onReady: (handle) => {
          api = handle;
        },
      }),
    );

    // 1. Project A preview 1 hits stale confirm rejection -> locked, global notice now holds stale error.
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true));
    expect(api.getState().notice?.tone).toBe('error');

    // 2. Close dialog and open a fresh Project B preview WITHOUT manually clearing the stale notice!
    //    Project B preview MUST NOT inherit Project A's stale lock or stale error notice.
    act(() => {
      api.setGenerationPreview(null);
    });
    expect(view.queryByRole('dialog')).toBeNull();

    act(() => {
      api.patchState({
        workspace: mockWorkspace({ name: 'ProjectB', applicationInitialized: true }),
        ecuOutputDirectory: projectBPreview.outputDirectory,
        generationPreview: projectBPreview,
        generationPreviewPath: 'autra_gendata.cmake',
      });
    });

    await waitFor(() => expect(view.getByTestId('gen-preview-confirm')).toBeTruthy());
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.getByRole('dialog').querySelector('.notice.error')).toBeNull();

    // 3. Start confirm on Project B, then switch to Project A preview 2 BEFORE confirm rejects ->
    //    late stale rejection from Project B must NOT invalidate Project A preview 2!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmCall).toBe(2));

    act(() => {
      api.switchProject({
        workspace: mockWorkspace({ name: 'ProjectA', applicationInitialized: true }),
        ecuOutputDirectory: projectAPreview2.outputDirectory,
        generationPreview: projectAPreview2,
        generationPreviewPath: 'autra_gendata.cmake',
        notice: null,
      });
    });

    await act(async () => {
      rejectPreview1Confirm(
        makeStaleDiagnostic('backend.generation.preview_stale', 'GENERATION_PREVIEW_STALE'),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(api.getState().generationPreviewInvalidation?.preview).not.toBe(projectAPreview2);
    expect(api.getState().generationPreviewInvalidation?.preview).not.toBe(projectBPreview);
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
  });

  test('R2 ① permission errors whose path contains stale key literals never mis-lock preview on readGenerationPreviewFile or direct generateEcu, and recover on retry', async () => {
    previewLanguage('en');
    const previewPathErr = 'Permission denied: /tmp/backend.generation.preview_stale/out';
    const confirmPathErr = 'Permission denied: /tmp/backend.generation.confirmation_stale/out';
    let readAttempts = 0;
    let confirmAttempts = 0;
    const initialPreview = makeConfigOnlyPreview({
      outputDirectory: '/tmp/backend.generation.preview_stale/out',
    });

    nativeMock.invoke.mockImplementation(async (command, args) => {
      if (command === 'read_generation_preview_file') {
        readAttempts += 1;
        if (readAttempts === 1) {
          throw makeNonStaleDiagnostic(previewPathErr, 'WORKBENCH_CONTEXT');
        }
        if (readAttempts === 2) {
          throw new Error(confirmPathErr);
        }
        return {
          value: {
            path: args.relativePath,
            status: 'text',
            byteSize: 28,
            content: '/* preserved user code */\n',
          },
        };
      }
      if (command === 'generate_ecu_project') {
        confirmAttempts += 1;
        if (confirmAttempts === 1) {
          throw makeNonStaleDiagnostic(previewPathErr, 'WORKBENCH_CONTEXT');
        }
        if (confirmAttempts === 2) {
          throw makeNonStaleDiagnostic(confirmPathErr, 'WORKBENCH_CONTEXT');
        }
        if (confirmAttempts === 3) {
          throw new Error(previewPathErr);
        }
        return {
          value: {
            outputDirectory: args.outputDirectory,
            target: 'linux-x64-controlled-v1',
            deliveryMode: 'config-only',
            files: [],
            issues: [],
          },
        };
      }
      return { value: null };
    });

    const view = render(
      createElement(WiredGenerationPreviewHarness, {
        initialPreview,
        initialPath: 'autra_gendata.cmake',
      }),
    );

    const dialog = view.getByRole('dialog');

    // A. readGenerationPreviewFile path: wrapped diagnostic containing `backend.generation.preview_stale`
    //    must surface retryable lazy error without locking preview as stale.
    fireEvent.click(
      dialog.querySelector('button[data-file-path="app/EchoApplication/EchoApplication.c"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-lazy-error')).toBeTruthy());
    expect(view.getByTestId('gen-lazy-error').textContent).toContain(previewPathErr);
    expect(view.queryByTestId('gen-preview-stale-read')).toBeNull();
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    // Retry hits direct Error containing `backend.generation.confirmation_stale` -> still retryable, NOT stale!
    fireEvent.click(view.getByTestId('gen-lazy-retry'));
    await waitFor(() => expect(readAttempts).toBe(2));
    await waitFor(() =>
      expect(view.getByTestId('gen-lazy-error').textContent).toContain(confirmPathErr),
    );
    expect(view.queryByTestId('gen-preview-stale-read')).toBeNull();
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    // Permissions restored -> retry reads preserved file cleanly!
    fireEvent.click(view.getByTestId('gen-lazy-retry'));
    await waitFor(() => expect(readAttempts).toBe(3));
    await waitFor(() => expect(view.getByTestId('gen-preserved-banner')).toBeTruthy());
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    // B. generateEcu direct confirm path: wrapped diagnostic & direct Error with stale key paths
    //    must preserve real permission error in dialog without locking confirm!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmAttempts).toBe(1));
    await waitFor(() =>
      expect(dialog.querySelector('.notice.error')?.textContent).toContain(previewPathErr),
    );
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmAttempts).toBe(2));
    await waitFor(() =>
      expect(dialog.querySelector('.notice.error')?.textContent).toContain(confirmPathErr),
    );
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmAttempts).toBe(3));
    await waitFor(() =>
      expect(dialog.querySelector('.notice.error')?.textContent).toContain(previewPathErr),
    );
    expect(view.queryByTestId('gen-preview-outdated-banner')).toBeNull();
    expect(view.queryByTestId('gen-preview-repreview')).toBeNull();
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(false);

    // Permissions restored -> in-place retry on the same preview succeeds cleanly!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(confirmAttempts).toBe(4));
    await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  });

  test('R2 ② direct confirm stale -> select missing CanIf.h -> failed re-preview keeps BOTH new IO error and original stale reason visible while staying locked at 1 confirm call', async () => {
    previewLanguage('zh-CN');
    let confirmCalls = 0;
    let repreviewAttempts = 0;
    const initialPreview = makeConfigOnlyPreview();

    nativeMock.invoke.mockImplementation(async (command, args) => {
      if (command === 'generate_ecu_project') {
        confirmCalls += 1;
        throw makeStaleDiagnostic('backend.generation.preview_stale', 'GENERATION_PREVIEW_STALE');
      }
      if (command === 'read_generation_preview_file') {
        return {
          value: { path: args.relativePath, status: 'missing', byteSize: 0, content: null },
        };
      }
      if (command === 'inspect_integration') {
        return {
          value: {
            description: { ecuName: 'VirtualEcuDidDtc' },
            diagnostics: [],
            hostVerification: null,
          },
        };
      }
      if (command === 'preview_ecu_project') {
        repreviewAttempts += 1;
        throw makeNonStaleDiagnostic('Temporary IO error reading output directory');
      }
      return { value: null };
    });

    let api = null;
    const view = render(
      createElement(WiredGenerationPreviewHarness, {
        initialPreview,
        initialPath: 'autra_gendata.cmake',
        onReady: (handle) => {
          api = handle;
        },
      }),
    );

    const dialog = view.getByRole('dialog');

    // 1. Direct confirm triggers structured stale rejection.
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    await waitFor(() => expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true));
    expect(confirmCalls).toBe(1);
    expect(dialog.querySelector('.notice.error')?.textContent).toContain('生成预览已失效');

    // 2. Select missing CanIf.h -> wait for lazy read returning `missing`.
    fireEvent.click(
      dialog.querySelector('button[data-file-path="bsw/comm/CanIf/include/CanIf.h"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-removed-missing')).toBeTruthy());
    // While bottom notice still shows the matching stale error, no duplicate reason inside card.
    expect(view.queryByTestId('gen-preview-outdated-reason')).toBeNull();

    // 3. Stay on missing CanIf.h and click Re-preview -> fails with ordinary IO error.
    fireEvent.click(view.getByTestId('gen-preview-repreview'));
    await waitFor(() => expect(repreviewAttempts).toBe(1));
    await waitFor(() =>
      expect(dialog.querySelector('.notice.error')?.textContent).toContain(
        'Temporary IO error reading output directory',
      ),
    );

    // 4. Both the new IO error AND the original whole-preview expiry reason MUST be visible inside the dialog!
    expect(view.getByTestId('gen-removed-missing')).toBeTruthy();
    expect(view.getByTestId('gen-preview-outdated-reason').textContent).toContain('生成预览已失效');
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(view.getByTestId('gen-preview-repreview')).toBeTruthy();

    // Attempting to confirm via UI click or direct action MUST stay at 1 total call!
    fireEvent.click(view.getByTestId('gen-preview-confirm'));
    act(() => {
      api.generateEcu();
    });
    expect(confirmCalls).toBe(1);

    // 5. Also verify preserved/missing branch retains original expiry reason under replaced notice!
    fireEvent.click(
      dialog.querySelector('button[data-file-path="app/EchoApplication/EchoApplication.c"]'),
    );
    await waitFor(() => expect(view.getByTestId('gen-preserved-missing')).toBeTruthy());
    expect(view.getByTestId('gen-preview-outdated-reason').textContent).toContain('生成预览已失效');
    expect(view.getByTestId('gen-preview-confirm').disabled).toBe(true);
    expect(confirmCalls).toBe(1);
  });
});
