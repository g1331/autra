// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  openNativeDialog: vi.fn(),
}));

vi.mock('../src/ipc/native', () => ({ native: true }));
vi.mock('../src/ipc/dialog', () => ({
  openNativeDialog: mocked.openNativeDialog,
}));

import { previewLanguage } from '../src/i18n';
import {
  createLinActions,
  emptyLdfImportRequest,
  serializeLdfImportRequest,
} from '../src/features/editing/linActions';

function makeSession(initialState = {}) {
  const state = {
    workspace: {
      path: '/ws',
      dirty: false,
      integrationCandidate: true,
      applicationInitialized: true,
    },
    projection: {
      projectPath: '/ws',
      inputFingerprint: 'fp-1',
      sources: [],
      objects: [],
      fields: [],
    },
    linProjection: null,
    changes: [],
    integrationUnapplied: false,
    integrationInspection: null,
    busy: null,
    notice: null,
    ldfImportOpen: false,
    ldfImportRequest: emptyLdfImportRequest(),
    ldfImportPreview: null,
    ldfImportPreviewKey: '',
    ldfImportDiffPath: '',
    ldfImportReloadNeeded: false,
    ...initialState,
  };
  const stateRef = { current: state };
  const patchState = vi.fn((patch) => {
    Object.assign(state, patch);
  });
  const field = (key) => (val) => {
    state[key] = typeof val === 'function' ? val(state[key]) : val;
  };
  const call = vi.fn();
  const session = {
    state,
    stateRef,
    running: { current: false },
    capabilitiesRef: {
      current: { hasWorkspace: true, dialogDirectories: { dbc: '/tmp' }, verificationMode: false },
    },
    epoch: { current: 1 },
    call,
    patchState,
    field,
  };
  return { session, state, call, patchState };
}

beforeEach(() => {
  previewLanguage('zh-CN');
  mocked.openNativeDialog.mockReset();
});

describe('createLinActions transaction, race guard, and recovery paths', () => {
  test('openLdfImport, chooseLdfFile cancel preserves state, chooseLdfFile select previews and apply commits & focuses communication', async () => {
    const { session, state, call } = makeSession();
    const deps = {
      invalidateAfterEdit: vi.fn(),
      acceptIntegration: vi.fn(),
      refreshProjection: vi.fn().mockResolvedValue(undefined),
      focusCommunication: vi.fn(),
      refreshTestbenchStatus: vi.fn().mockResolvedValue(undefined),
    };
    const actions = createLinActions(session, deps);

    actions.openLdfImport();
    expect(state.ldfImportOpen).toBe(true);

    // Cancel file picker preserves prior state
    mocked.openNativeDialog.mockResolvedValueOnce(null);
    await actions.chooseLdfFile();
    expect(call).not.toHaveBeenCalled();

    // Selecting file triggers preview_ldf_import
    const previewPayload = {
      revision: 'rev-1',
      canApply: true,
      hasChanges: true,
      requiresPartialImportConfirmation: false,
      files: [{ path: 'lin_Body.arxml', changed: true, before: null, after: '<A/>' }],
      stats: { effectiveChannelName: 'LinBody' },
    };
    call.mockResolvedValueOnce(previewPayload);
    mocked.openNativeDialog.mockResolvedValueOnce('/tmp/body.ldf');
    await actions.chooseLdfFile();
    expect(call).toHaveBeenCalledWith('preview_ldf_import', expect.any(Object));
    expect(state.ldfImportPreview).toEqual(previewPayload);
    expect(state.ldfImportDiffPath).toBe('lin_Body.arxml');

    // Apply commits, refreshes integration & testbench, closes dialog, focuses CommunicationView
    const applyOutcome = {
      workspace: {
        path: '/ws',
        dirty: true,
        integrationCandidate: true,
        applicationInitialized: true,
      },
      projection: {
        projectPath: '/ws',
        inputFingerprint: 'fp-2',
        sources: [],
        objects: [],
        fields: [],
      },
      linProjection: { workspaceRevision: 2, channels: [] },
      stats: {
        channelName: 'LinBody',
        linIfChannelPath: '/LinBody/LinIf/LinIfGlobalConfig/LinBody',
        changedFiles: ['lin_Body.arxml'],
        frameCount: 3,
        scheduleTableCount: 2,
      },
      historyDepth: 1,
    };
    call.mockResolvedValueOnce(applyOutcome); // apply_ldf_import
    call.mockResolvedValueOnce({ layers: null, issues: [] }); // inspect_integration
    const res = await actions.applyLdfImport();
    expect(res).toEqual(applyOutcome);
    expect(deps.invalidateAfterEdit).toHaveBeenCalledTimes(1);
    expect(deps.focusCommunication).toHaveBeenCalledWith({
      linChannelPath: '/LinBody/LinIf/LinIfGlobalConfig/LinBody',
      linSubTab: 'frames',
    });
    expect(state.ldfImportOpen).toBe(false);
    expect(state.notice?.tone).toBe('success');
  });

  test('applyLdfImport keeps dialog open with reload-only flag when post-write refresh fails', async () => {
    const req = { ...emptyLdfImportRequest(), ldfPath: '/tmp/body.ldf' };
    const { session, state, call } = makeSession({
      ldfImportOpen: true,
      ldfImportRequest: req,
      ldfImportPreview: {
        revision: 'rev-1',
        canApply: true,
        hasChanges: true,
        requiresPartialImportConfirmation: false,
        files: [],
      },
      ldfImportPreviewKey: serializeLdfImportRequest(req),
    });
    const deps = {
      invalidateAfterEdit: vi.fn(),
      acceptIntegration: vi.fn(),
      refreshProjection: vi.fn().mockResolvedValue(undefined),
      focusCommunication: vi.fn(),
      refreshTestbenchStatus: vi.fn().mockRejectedValueOnce(new Error('refresh boom')),
    };
    const actions = createLinActions(session, deps);

    call.mockResolvedValueOnce({
      workspace: {
        path: '/ws',
        dirty: true,
        integrationCandidate: false,
        applicationInitialized: true,
      },
      projection: {
        projectPath: '/ws',
        inputFingerprint: 'fp-2',
        sources: [],
        objects: [],
        fields: [],
      },
      linProjection: { workspaceRevision: 2, channels: [] },
      stats: { channelName: 'LinBody', linIfChannelPath: '/LinBody', changedFiles: ['a.arxml'] },
      historyDepth: 1,
    });
    await actions.applyLdfImport();
    expect(state.ldfImportReloadNeeded).toBe(true);
    expect(state.ldfImportOpen).toBe(true);

    // reloadAfterLdfImport refreshes projection + linProjection and closes without re-applying
    call.mockResolvedValueOnce({ workspaceRevision: 2, channels: [] }); // lin_communication_projection
    deps.refreshTestbenchStatus.mockResolvedValueOnce(undefined);
    await actions.reloadAfterLdfImport();
    expect(state.ldfImportOpen).toBe(false);
    expect(state.ldfImportReloadNeeded).toBe(false);
  });

  test('applyLinScheduleEdit previews when no revision provided, skips on noChanges, and commits when changed', async () => {
    const { session, state, call } = makeSession();
    const deps = {
      invalidateAfterEdit: vi.fn(),
      acceptIntegration: vi.fn(),
      refreshProjection: vi.fn(),
      focusCommunication: vi.fn(),
      refreshTestbenchStatus: vi.fn(),
    };
    const actions = createLinActions(session, deps);

    const req = {
      channelPath: '/LinBody',
      scheduleTablePath: '/LinBody/NormalTable',
      action: { kind: 'setRunMode', run_mode: 'RUN_ONCE' },
    };

    // No changes -> short-circuits cleanly
    call.mockResolvedValueOnce({ revision: 'r0', canApply: true, hasChanges: false });
    const noop = await actions.applyLinScheduleEdit(req);
    expect(noop).toBeNull();

    // Changed -> applies and refreshes
    call.mockResolvedValueOnce({ revision: 'r1', canApply: true, hasChanges: true });
    call.mockResolvedValueOnce({
      workspace: {
        path: '/ws',
        dirty: true,
        integrationCandidate: false,
        applicationInitialized: true,
      },
      projection: {
        projectPath: '/ws',
        inputFingerprint: 'fp-3',
        sources: [],
        objects: [],
        fields: [],
      },
      linProjection: { workspaceRevision: 3, channels: [] },
      channelPath: '/LinBody',
      scheduleTablePath: '/LinBody/NormalTable',
      focusEntryPath: '/LinBody/NormalTable/Entry_0',
      historyDepth: 2,
    });
    const out = await actions.applyLinScheduleEdit(req);
    expect(out?.focusEntryPath).toBe('/LinBody/NormalTable/Entry_0');
    expect(state.notice?.tone).toBe('success');

    // loadLinProjection updates state cleanly
    call.mockResolvedValueOnce({ workspaceRevision: 4, channels: [] });
    const loaded = await actions.loadLinProjection();
    expect(loaded?.workspaceRevision).toBe(4);
  });
});
