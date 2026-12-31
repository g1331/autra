// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { useWorkbench } from '../src/app/useWorkbench';
import { previewLanguage } from '../src/i18n';
import { mockCapabilities, mockWorkspace } from './support/workbench-state.mjs';
import {
  installRefreshQueueWindowShims,
  makeAssemblyProjection,
  makeDbcLikeProjection,
  makeInspection,
  makeProjectPaths,
} from './support/refresh-queue-fixtures.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(undefined),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

installRefreshQueueWindowShims();

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
});

test('BUG-22② validation statusbar decoupling: build or preview failure keeps passed validation green, while validation failure turns red', async () => {
  let inspectFails = false;
  let pendingExternalConsumed = false;
  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-5:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-5:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/delivery.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DeliveryStatusEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-5:1' }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: 'inst-5:1', bound: false }));
    }
    if (command === 'inspect_integration') {
      if (inspectFails) {
        return reply(args, {
          diagnostics: [
            {
              category: 'input',
              code: 'VALIDATION_ERROR',
              file: 'config/Ecuc.arxml',
              object: '/Ecuc/Com',
              message: 'Validation failed on Com signal',
              remedy: 'Fix Com signal mapping',
            },
          ],
          description: null,
        });
      }
      return reply(args, makeInspection());
    }
    if (command === 'preview_ecu_project') {
      throw [
        {
          category: 'tool',
          code: 'DELIVERY_PREVIEW_FAILED',
          file: null,
          object: null,
          message: 'Source delivery preview failed due to target directory error',
          remedy: 'Select a writable output directory',
        },
      ];
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));

  // Initial validation passes -> green checkmark beside "校验 · 完成"
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.textContent).toContain('校验 · 完成');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });

  // Trigger delivery preview failure (populates integrationIssues so errorCount > 0)
  const deliveryNavBtn = view.getByRole('button', { name: '源码交付' });
  fireEvent.click(deliveryNavBtn);
  await waitFor(() => expect(view.getByRole('button', { name: '预览源码' })).toBeTruthy());
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));

  // Even after delivery preview failure with non-zero errorCount, validation statusbar MUST remain green!
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.textContent).toContain('校验 · 完成');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });

  // Now fail validation itself -> statusbar MUST turn red with CircleX!
  inspectFails = true;
  fireEvent.click(view.getByTestId('statusbar-validation'));
  await waitFor(() => expect(view.getByTestId('problems-validate-btn')).toBeTruthy());
  fireEvent.click(view.getByTestId('problems-validate-btn'));

  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.textContent).toContain('校验 · 失败');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('failed');
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).toBeNull();
  });
});

test('P1-2 all 3 delivery branches: pre-preview input failure turns validation red without calling preview; preview failure and build failure keep passed validation green', async () => {
  let inspectMode = 'pass';
  let previewMode = 'fail';
  let previewCalls = 0;
  let buildCalls = 0;
  let pendingExternalConsumed = false;

  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-p12:1',
      hasPendingExternalOpen: !pendingExternalConsumed,
      projectPaths: makeProjectPaths('/workspace/p12'),
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p12:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'take_pending_external_open') {
      if (pendingExternalConsumed) return null;
      pendingExternalConsumed = true;
      return { kind: 'project', paths: ['/workspace/p12/p12.autra'] };
    }
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DeliveryBranchEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p12:1' }));
    }
    if (command === 'assembly_projection') {
      return reply(args, makeAssemblyProjection({ revision: 'inst-p12:1', bound: false }));
    }
    if (command === 'inspect_integration') {
      if (inspectMode === 'source_changed') {
        return reply(args, {
          diagnostics: [
            {
              category: 'input',
              code: 'SOURCE_CHANGED',
              file: 'config/Ecuc.arxml',
              object: null,
              message: 'ARXML file changed externally on disk',
              remedy: 'Reload project before previewing',
            },
          ],
          description: null,
        });
      }
      return reply(args, makeInspection());
    }
    if (command === 'preview_ecu_project') {
      previewCalls += 1;
      if (previewMode === 'fail') {
        throw [
          {
            category: 'tool',
            code: 'WORKBENCH_CONTEXT',
            file: null,
            object: null,
            message: 'Simulated preview_ecu_project failure',
            remedy: 'Check output directory',
          },
        ];
      }
      return reply(args, {
        revision: 'prev-1',
        outputDirectory: '/workspace/p12/generated',
        files: [
          {
            path: 'src/main.c',
            status: 'created',
            before: null,
            after: 'int main(void) { return 0; }\n',
          },
        ],
      });
    }
    if (command === 'generate_ecu_project') {
      return reply(args, {
        outputDirectory: '/workspace/p12/generated',
        previousOutputDirectory: null,
        files: ['src/main.c'],
        preservedFiles: [],
        issues: [],
      });
    }
    if (command === 'build_ecu') {
      buildCalls += 1;
      throw [
        {
          category: 'tool',
          code: 'BUILD_FAILED',
          file: null,
          object: null,
          message: 'Simulated compiler link error during build_ecu',
          remedy: 'Inspect build log',
        },
      ];
    }
    return reply(args, null);
  });

  const view = render(React.createElement(App));
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
  });

  fireEvent.click(view.getByRole('button', { name: '源码交付' }));
  await waitFor(() => expect(view.getByRole('button', { name: '预览源码' })).toBeTruthy());

  // Branch 1: pre-preview inspect_integration fails with SOURCE_CHANGED (description = null) ->
  // validation MUST immediately turn failed (red) AND preview_ecu_project MUST NOT be called!
  inspectMode = 'source_changed';
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));
  await waitFor(() => {
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('failed');
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).not.toBeNull();
  });
  expect(previewCalls).toBe(0);

  // Branch 2: inspect_integration passes, preview_ecu_project rejects ->
  // preview failure occurs while validation statusbar turns back to done (green)!
  inspectMode = 'pass';
  previewMode = 'fail';
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));
  await waitFor(() => {
    expect(previewCalls).toBe(1);
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });
  expect(view.container.textContent).toContain('Simulated preview_ecu_project failure');

  // Branch 3: preview & generate succeed, then build_ecu rejects ->
  // build fails while validation statusbar STAYS done (green)!
  previewMode = 'pass';
  fireEvent.click(view.getByRole('button', { name: '预览源码' }));
  await waitFor(() => expect(view.getByTestId('gen-preview-confirm')).toBeTruthy());
  fireEvent.click(view.getByTestId('gen-preview-confirm'));
  const findPrimaryBuildBtn = () =>
    view
      .getAllByRole('button', { name: /^构建$/ })
      .find((btn) => btn.classList.contains('primary-button'));
  await waitFor(() => {
    const buildBtn = findPrimaryBuildBtn();
    expect(buildBtn).toBeTruthy();
    expect(buildBtn?.hasAttribute('disabled')).toBe(false);
  });
  fireEvent.click(findPrimaryBuildBtn());
  await waitFor(() => {
    expect(buildCalls).toBe(1);
    expect(view.container.textContent).toContain('Simulated compiler link error during build_ecu');
    const statusBtn = view.getByTestId('statusbar-validation');
    expect(statusBtn.getAttribute('data-validation-state')).toBe('done');
    expect(statusBtn.querySelector('.statusbar-icon.is-success')).not.toBeNull();
    expect(statusBtn.querySelector('.statusbar-icon.is-error')).toBeNull();
  });
});

test('P2-2: restoreIntegrationDraft clears draft edits without turning failed validation back to green done', async () => {
  let inspectShouldReject = false;
  const caps = mockCapabilities({
    language: 'zh-CN',
    hasWorkspace: true,
    fingerprint: 'inst-p22:1',
  });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-p22:1',
    capabilities: caps,
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return caps;
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DraftRestoreEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') {
      return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-p22:1' }));
    }
    if (command === 'inspect_integration') {
      if (inspectShouldReject) throw new Error('Manual re-validation failed on backend');
      return reply(args, makeInspection());
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());

  // 1. Validation initially passes -> done
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/p22.autra');
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));

  // 2. Manual inspectIntegration IPC rejects -> failed
  inspectShouldReject = true;
  await act(async () => {
    result.current.inspectIntegration();
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('failed'));

  // 3. Modify signal draft, then discard/restore draft -> draft resets, validation MUST stay failed!
  act(() => {
    result.current.setIntegrationIds({ '/Pipeline/ServerLeft/TorqueTarget': '0x333' });
    result.current.setIntegrationUnapplied(true);
  });
  expect(result.current.integrationUnapplied).toBe(true);

  act(() => {
    result.current.restoreIntegrationDraft();
  });
  expect(result.current.integrationUnapplied).toBe(false);
  expect(result.current.integrationIds['/Pipeline/ServerLeft/TorqueTarget']).toBe('0x100');
  expect(result.current.stages.validate.state).toBe('failed');

  // 4. Only the next successful validation turns stages.validate back to done
  inspectShouldReject = false;
  await act(async () => {
    result.current.inspectIntegration();
  });
  await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));
});

test('R3 P1-A (F1): previewEcu claims integration-lane seq so delayed same-revision auto inspect_integration never overwrites SOURCE_CHANGED red state in either arrival order', async () => {
  for (const arrivalOrder of ['preview-first', 'auto-first']) {
    cleanup();
    native.invoke.mockReset();

    let inspectCallIndex = 0;
    const autoInspectDeferred = Promise.withResolvers();
    const previewInspectDeferred = Promise.withResolvers();
    let previewCalls = 0;

    const currentCaps = () =>
      mockCapabilities({
        language: 'zh-CN',
        hasWorkspace: true,
        fingerprint: 'inst-r3p1a:1',
        projectPaths: makeProjectPaths('/workspace/r3p1a'),
      });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? 'inst-r3p1a:1',
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'open_member_project') {
        return reply(args, mockWorkspace({ name: 'PreviewSeqEcu', integrationCandidate: true }));
      }
      if (command === 'project_projection') {
        return reply(args, makeDbcLikeProjection({ fingerprint: 'inst-r3p1a:1' }));
      }
      if (command === 'inspect_integration') {
        inspectCallIndex += 1;
        if (inspectCallIndex === 1) return autoInspectDeferred.promise;
        return previewInspectDeferred.promise;
      }
      if (command === 'preview_ecu_project') {
        previewCalls += 1;
        return reply(args, {
          revision: 'prev-r3',
          outputDirectory: '/workspace/r3p1a/generated',
          files: [{ path: 'src/main.c', status: 'created', before: null, after: 'int main(){}\n' }],
        });
      }
      return reply(args, null);
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.openMemberProjectPath('/workspace/r3p1a.autra');
    });
    // Wait until auto inspect_integration (A) has been launched and is in flight
    await waitFor(() => expect(inspectCallIndex).toBe(1));
    expect(result.current.stages.validate.state).toBe('running');

    // Launch previewEcu (B) while A is still in flight on the exact same revision
    act(() => {
      result.current.previewEcu();
    });
    await waitFor(() => expect(inspectCallIndex).toBe(2));

    const sourceChangedReport = {
      diagnostics: [
        {
          category: 'input',
          code: 'SOURCE_CHANGED',
          file: 'config/Ecuc.arxml',
          object: null,
          message: 'ARXML changed on disk before preview',
          remedy: 'Reload project',
        },
      ],
      description: null,
    };

    if (arrivalOrder === 'preview-first') {
      // B resolves first with SOURCE_CHANGED failure -> turns validation red, skips preview_ecu_project
      await act(async () => {
        previewInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, sourceChangedReport));
        await Promise.resolve();
      });
      await waitFor(() => expect(result.current.stages.validate.state).toBe('failed'));
      expect(result.current.integrationIssues[0]?.code).toBe('SOURCE_CHANGED');
      expect(previewCalls).toBe(0);

      // Delayed older auto-check A now resolves with green success -> MUST be ignored!
      await act(async () => {
        autoInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, makeInspection()));
        await Promise.resolve();
      });
      expect(result.current.stages.validate.state).toBe('failed');
      expect(result.current.integrationIssues[0]?.code).toBe('SOURCE_CHANGED');
      expect(previewCalls).toBe(0);
    } else {
      // A resolves first while B is still in flight -> A MUST be discarded (superseded by B's seq)!
      await act(async () => {
        autoInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, makeInspection()));
        await Promise.resolve();
      });
      expect(result.current.stages.validate.state).not.toBe('done');

      // B resolves next with SOURCE_CHANGED failure -> turns validation red, keeps B diagnostics, 0 preview calls
      await act(async () => {
        previewInspectDeferred.resolve(reply({ fingerprint: 'inst-r3p1a:1' }, sourceChangedReport));
        await Promise.resolve();
      });
      await waitFor(() => expect(result.current.stages.validate.state).toBe('failed'));
      expect(result.current.integrationIssues[0]?.code).toBe('SOURCE_CHANGED');
      expect(previewCalls).toBe(0);
    }
  }
});

test('R3 P2-3 (F5): DBC add and channel removal commit followed by validation failure (null description OR reject) never show standalone green success toast', async () => {
  for (const failureMode of ['null-description', 'reject']) {
    cleanup();
    native.invoke.mockReset();

    let rev = 1;
    let addWriteCalls = 0;
    let removeWriteCalls = 0;
    let failValidationOnNext = false;

    const currentCaps = () =>
      mockCapabilities({
        language: 'zh-CN',
        hasWorkspace: true,
        fingerprint: `inst-p23f5:${rev}`,
      });
    const reply = (args, value) => ({
      inputFingerprint: args?.fingerprint ?? `inst-p23f5:${rev}`,
      capabilities: currentCaps(),
      value,
    });

    native.invoke.mockImplementation(async (command, args = {}) => {
      if (command === 'workbench_capabilities') return currentCaps();
      if (command === 'open_member_project') {
        rev = 1;
        return reply(args, mockWorkspace({ name: 'DbcValFailEcu', integrationCandidate: true }));
      }
      if (command === 'project_projection') {
        return reply(
          args,
          makeDbcLikeProjection({ fingerprint: `inst-p23f5:${rev}`, dirty: rev > 1 }),
        );
      }
      if (command === 'inspect_integration') {
        if (failValidationOnNext) {
          failValidationOnNext = false;
          if (failureMode === 'reject') {
            throw new Error('Integration check IPC rejected');
          }
          return reply(args, {
            diagnostics: [
              {
                category: 'input',
                code: 'CAN_ID_COLLISION',
                file: 'config/CanIf.arxml',
                object: null,
                message: 'Duplicate CAN ID detected after channel edit',
                remedy: 'Resolve colliding CAN IDs',
              },
            ],
            description: null,
          });
        }
        return reply(args, makeInspection());
      }
      if (command === 'preview_dbc_channel_addition') {
        return reply(args, {
          suggestedChannelName: 'AuxCan',
          selectedEcuNode: 'ActuatorEcu',
          effectiveFdEnabled: false,
          effectiveNominalBitrate: 500000,
          effectiveDataBitrate: null,
          revision: `inst-p23f5:${rev}`,
          canApply: true,
          files: [{ path: 'extract/SystemExtract.arxml', changed: true, before: '', after: '' }],
        });
      }
      if (command === 'apply_dbc_channel_addition') {
        addWriteCalls += 1;
        rev += 1;
        return reply(args, {
          workspace: mockWorkspace({
            name: 'DbcValFailEcu',
            dirty: true,
            integrationCandidate: true,
          }),
          stats: { channelName: 'AuxCan', addedFrames: 2, addedSignals: 4, remappedCount: 0 },
        });
      }
      if (command === 'preview_can_channel_removal') {
        return reply(args, {
          channelName: 'AuxCan',
          clusterPath: '/Extract/AuxCan',
          revision: `rem-${rev}`,
          remainingChannels: 1,
          canApply: true,
          summary: {
            removedFrames: 2,
            removedSignals: 4,
            removedSignalGroups: 0,
            removedObjects: 6,
          },
          preserved: { otherChannels: ['rivian_primary_actuator'], gatewayRoutesRemoved: 0 },
          files: [],
          diagnostics: [],
        });
      }
      if (command === 'apply_can_channel_removal') {
        removeWriteCalls += 1;
        rev += 1;
        return reply(args, {
          workspace: mockWorkspace({
            name: 'DbcValFailEcu',
            dirty: true,
            integrationCandidate: true,
          }),
          projection: makeDbcLikeProjection({ fingerprint: `inst-p23f5:${rev}`, dirty: true }),
          stats: {
            channelName: 'AuxCan',
            clusterPath: '/Extract/AuxCan',
            removedFrames: 2,
            removedSignals: 4,
            removedSignalGroups: 0,
            removedObjects: 6,
            remainingChannels: 1,
            changedFiles: 1,
          },
          historyDepth: 2,
        });
      }
      return reply(args, null);
    });

    const { result } = renderHook(() => useWorkbench());
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());
    await act(async () => {
      await result.current.openMemberProjectPath('/workspace/p23f5.autra');
    });
    await waitFor(() => expect(result.current.stages.validate.state).toBe('done'));

    // 1) DBC channel addition commits, validation fails -> error notice (NOT green success!), validate = failed
    await act(async () => {
      await result.current.previewDbcChannelAddition({
        dbcPath: '/dbc/aux.dbc',
        channelName: 'AuxCan',
        ecuNode: 'ActuatorEcu',
        fdMode: 'classic',
        nominalBitrate: '500',
        dataBitrate: '',
        encoding: 'auto',
      });
    });
    failValidationOnNext = true;
    await act(async () => {
      await result.current.confirmDbcChannelAddition();
    });
    expect(addWriteCalls).toBe(1);
    expect(result.current.stages.validate.state).toBe('failed');
    expect(result.current.notice?.tone).toBe('error');
    expect(result.current.notice?.text?.key).toBe('workflow.dbc.channelAddedValidationFailed');
    if (failureMode === 'null-description') {
      expect(result.current.integrationIssues[0]?.code).toBe('CAN_ID_COLLISION');
    }

    // 2) Channel removal commits, validation fails -> error notice (NOT green success!), validate = failed
    await act(async () => {
      await result.current.openCanChannelRemoval({
        id: 'AuxCan',
        name: 'AuxCan',
        clusterPath: '/Extract/AuxCan',
        physicalChannelPath: '/Extract/AuxCan/Channel',
        adjacentChannel: 'rivian_primary_actuator',
      });
    });
    failValidationOnNext = true;
    await act(async () => {
      await result.current.confirmCanChannelRemoval();
    });
    expect(removeWriteCalls).toBe(1);
    expect(result.current.stages.validate.state).toBe('failed');
    expect(result.current.notice?.tone).toBe('error');
    expect(result.current.notice?.text?.key).toBe('workflow.dbc.channelRemovedValidationFailed');
    if (failureMode === 'null-description') {
      expect(result.current.integrationIssues[0]?.code).toBe('CAN_ID_COLLISION');
    }
  }
});
