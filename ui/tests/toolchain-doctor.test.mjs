// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

const nativeMock = vi.hoisted(() => ({
  invoke: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: nativeMock.invoke }));

import { SettingsPage } from '../src/features/settings/SettingsPage';
import { createSettingsActions } from '../src/features/settings/settingsActions';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { message, previewLanguage, translate } from '../src/i18n';
import { withCommands } from './support/commands.mjs';
import {
  initialState,
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  previewLanguage('system');
});

function sampleDoctorReport(overrides = {}) {
  return {
    overallStatus: 'ready',
    checkedAtMs: 1700000000000,
    durationMs: 120,
    target: 'linux-x64-controlled-v1',
    nativeTargetSupported: true,
    usingDraftOverrides: false,
    tools: [
      {
        id: 'compiler',
        settingsField: 'compiler',
        envVar: 'AUTOSAR_CC',
        required: true,
        status: 'ok',
        source: 'auto_discovered',
        resolvedPath: '/usr/bin/gcc',
        version: 'GCC 13.3.0',
        rawVersionLine: 'gcc (Ubuntu 13.3.0) 13.3.0',
        remedy: null,
        detail: null,
      },
      {
        id: 'cmake',
        settingsField: 'cmake',
        envVar: 'CMAKE',
        required: true,
        status: 'custom_override',
        source: 'custom_override',
        resolvedPath: '/opt/cmake/bin/cmake',
        version: '3.31.6',
        rawVersionLine: 'cmake version 3.31.6',
        remedy: null,
        detail: null,
      },
      {
        id: 'ninja',
        settingsField: 'ninja',
        envVar: 'NINJA',
        required: false,
        status: 'warning',
        source: 'not_found',
        resolvedPath: null,
        version: null,
        rawVersionLine: null,
        remedy: message('backend.doctor.remedy_optional_ninja'),
        detail: null,
      },
      {
        id: 'objdump',
        settingsField: 'objdump',
        envVar: 'AUTOSAR_OBJDUMP',
        required: true,
        status: 'ok',
        source: 'auto_discovered',
        resolvedPath: '/usr/bin/objdump',
        version: 'GNU 2.42',
        rawVersionLine: 'GNU objdump 2.42',
        remedy: null,
        detail: null,
      },
      {
        id: 'git',
        settingsField: 'git',
        envVar: 'AUTOSAR_GIT',
        required: true,
        status: 'ok',
        source: 'auto_discovered',
        resolvedPath: '/usr/bin/git',
        version: '2.43.0',
        rawVersionLine: 'git version 2.43.0',
        remedy: null,
        detail: null,
      },
      {
        id: 'python',
        settingsField: 'python',
        envVar: 'AUTOSAR_PYTHON',
        required: true,
        status: 'ok',
        source: 'auto_discovered',
        resolvedPath: '/usr/bin/python3',
        version: '3.12.3',
        rawVersionLine: 'Python 3.12.3',
        remedy: null,
        detail: null,
      },
    ],
    ...overrides,
  };
}

describe('Toolchain Doctor & 5s C99 Compile Smoke', () => {
  test('renders 4-state health badges, locates abnormal compiler setting, and passes draft overrides to smoke test', () => {
    previewLanguage('zh-CN');
    const brokenReport = sampleDoctorReport({
      overallStatus: 'blocked',
      usingDraftOverrides: true,
      tools: sampleDoctorReport().tools.map((tool) =>
        tool.id === 'compiler'
          ? {
              ...tool,
              status: 'missing',
              source: 'custom_override',
              resolvedPath: '/nonexistent/gcc',
              version: null,
              remedy: message('backend.doctor.remedy_path_not_found', {
                tool: 'C Compiler (GCC / Clang)',
                path: '/nonexistent/gcc',
              }),
              detail: 'File not found: /nonexistent/gcc',
            }
          : tool,
      ),
    });
    const failedSmoke = {
      passed: false,
      stage: 'preflight',
      durationMs: 12,
      compilerPath: '/nonexistent/gcc',
      cmakePath: '/opt/cmake/bin/cmake',
      ninjaPath: null,
      summary: message('backend.doctor.smoke_compiler_unavailable'),
      stdoutTail: '',
      stderrTail: 'Compiler path does not exist or is not executable: /nonexistent/gcc',
    };

    const runToolchainDoctor = vi.fn();
    const runToolchainSmoke = vi.fn();
    const controller = withCommands(
      mockController({
        settingsOpen: true,
        settingsCategory: 'tools',
        capabilities: mockCapabilities({ configuredExecutionTools: null }),
        toolDraft: {
          compiler: '/nonexistent/gcc',
          objdump: '',
          git: '',
          python: '',
          cmake: '',
          ninja: '',
        },
        doctorReport: brokenReport,
        smokeReport: failedSmoke,
        runToolchainDoctor,
        runToolchainSmoke,
      }),
    );

    const { container, getByTestId } = render(React.createElement(SettingsPage, { controller }));

    // Zero native <select> elements
    expect(container.querySelectorAll('select').length).toBe(0);

    // All 4 statuses are represented
    expect(getByTestId('doctor-tool-compiler').getAttribute('data-status')).toBe('missing');
    expect(getByTestId('doctor-tool-cmake').getAttribute('data-status')).toBe('custom_override');
    expect(getByTestId('doctor-tool-ninja').getAttribute('data-status')).toBe('warning');
    expect(getByTestId('doctor-tool-git').getAttribute('data-status')).toBe('ok');

    // Remedy points to Settings -> Execution tools and Locate focuses #settings-tool-compiler
    expect(getByTestId('doctor-remedy-compiler').textContent).toContain('/nonexistent/gcc');
    const compilerInput = document.getElementById('settings-tool-compiler');
    expect(compilerInput).not.toBeNull();
    compilerInput.scrollIntoView = vi.fn();
    fireEvent.click(getByTestId('doctor-locate-compiler'));
    expect(document.activeElement).toBe(compilerInput);

    // Smoke failure is displayed with stderr tail without crashing
    const smokeBanner = getByTestId('doctor-smoke-result');
    expect(smokeBanner.getAttribute('data-passed')).toBe('false');
    expect(smokeBanner.textContent).toContain('Compiler path does not exist or is not executable');

    // Re-check and Run Smoke pass unsaved draft overrides
    fireEvent.click(getByTestId('doctor-recheck-btn'));
    expect(runToolchainDoctor).toHaveBeenCalledWith({
      compiler: '/nonexistent/gcc',
      objdump: null,
      git: null,
      python: null,
      cmake: null,
      ninja: null,
    });
    fireEvent.click(getByTestId('doctor-run-smoke-btn'));
    expect(runToolchainSmoke).toHaveBeenCalledWith({
      compiler: '/nonexistent/gcc',
      objdump: null,
      git: null,
      python: null,
      cmake: null,
      ninja: null,
    });
  });

  test('counterexample 3: rapid re-check and smoke calls discard stale out-of-order responses without uncaught errors', async () => {
    const state = initialState();
    const stateRef = { current: state };
    const doctorSeq = { current: 0 };
    const smokeSeq = { current: 0 };
    const capabilitiesRef = { current: mockCapabilities() };
    const session = {
      state,
      stateRef,
      capabilitiesRef,
      epoch: { current: 0 },
      running: { current: false },
      doctorSeq,
      smokeSeq,
      patchState(patch) {
        Object.assign(state, patch);
      },
      field(key) {
        return (value) => {
          state[key] = typeof value === 'function' ? value(state[key]) : value;
        };
      },
      call: vi.fn(),
    };

    let resolveFirstDoctor;
    let resolveSecondDoctor;
    let rejectFirstSmoke;
    let resolveSecondSmoke;
    let doctorCall = 0;
    let smokeCall = 0;

    nativeMock.invoke.mockImplementation((command) => {
      if (command === 'run_toolchain_doctor') {
        doctorCall += 1;
        return new Promise((resolve) => {
          if (doctorCall === 1) resolveFirstDoctor = resolve;
          else resolveSecondDoctor = resolve;
        });
      }
      if (command === 'run_toolchain_smoke') {
        smokeCall += 1;
        return new Promise((resolve, reject) => {
          if (smokeCall === 1) rejectFirstSmoke = reject;
          else resolveSecondSmoke = resolve;
        });
      }
      if (command === 'workbench_capabilities') {
        return Promise.resolve(mockCapabilities());
      }
      return Promise.resolve(null);
    });

    const actions = createSettingsActions(session, { invalidateOperation: vi.fn() });

    const firstDoctor = actions.runToolchainDoctor(null);
    const secondDoctor = actions.runToolchainDoctor(null);

    const newerReport = sampleDoctorReport({ overallStatus: 'ready', durationMs: 88 });
    const staleReport = sampleDoctorReport({ overallStatus: 'blocked', durationMs: 999 });

    // Second request finishes first, then first (stale) request finishes later
    resolveSecondDoctor(newerReport);
    await secondDoctor;
    expect(state.doctorReport).toBe(newerReport);
    expect(state.doctorChecking).toBe(false);

    resolveFirstDoctor(staleReport);
    await firstDoctor;
    // Stale response MUST NOT overwrite newer state
    expect(state.doctorReport).toBe(newerReport);
    expect(state.doctorChecking).toBe(false);

    // Same guarantee for rapid smoke test where stale call rejects
    const firstSmoke = actions.runToolchainSmoke(null);
    const secondSmoke = actions.runToolchainSmoke(null);
    const newerSmoke = {
      passed: true,
      stage: 'passed',
      durationMs: 950,
      compilerPath: '/usr/bin/gcc',
      cmakePath: '/usr/bin/cmake',
      ninjaPath: '/usr/bin/ninja',
      summary: message('backend.doctor.smoke_passed', { durationMs: '950' }),
      stdoutTail: 'AUTRA_TOOLCHAIN_SMOKE_OK',
      stderrTail: '',
    };
    resolveSecondSmoke(newerSmoke);
    await secondSmoke;
    expect(state.smokeReport).toBe(newerSmoke);
    expect(state.smokeError).toBeNull();

    rejectFirstSmoke(new Error('stale cancelled process'));
    await firstSmoke;
    // Stale rejection MUST NOT clobber newer success or throw uncaught rejection
    expect(state.smokeReport).toBe(newerSmoke);
    expect(state.smokeError).toBeNull();
    expect(state.smokeRunning).toBe(false);
  });

  test('Testbench topbar renders lightweight doctor chip and opens popover with recheck, smoke, and settings jump', async () => {
    previewLanguage('en');
    const setSettingsCategory = vi.fn();
    const setSettingsOpen = vi.fn();
    const runToolchainDoctor = vi.fn();
    const runToolchainSmoke = vi.fn();

    const controller = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      doctorReport: sampleDoctorReport({ overallStatus: 'warning' }),
      setSettingsCategory,
      setSettingsOpen,
      runToolchainDoctor,
      runToolchainSmoke,
    });

    const { getByTestId } = render(React.createElement(TestbenchView, { controller }));
    const chip = getByTestId('tb-doctor-chip');
    expect(chip.getAttribute('data-doctor-state')).toBe('warning');
    expect(chip.textContent).toContain(translate('editor.testbench.doctorChipWarning'));

    await act(async () => {
      fireEvent.click(chip);
    });
    await waitFor(() => expect(getByTestId('tb-doctor-popover')).toBeTruthy());

    fireEvent.click(getByTestId('tb-doctor-recheck-btn'));
    expect(runToolchainDoctor).toHaveBeenCalledWith(null);

    fireEvent.click(getByTestId('tb-doctor-smoke-btn'));
    expect(runToolchainSmoke).toHaveBeenCalledWith(null);

    fireEvent.click(getByTestId('tb-doctor-open-settings-btn'));
    expect(setSettingsCategory).toHaveBeenCalledWith('tools');
    expect(setSettingsOpen).toHaveBeenCalledWith(true);
  });

  test('doctor capabilities refresh discards stale snapshot when capabilitiesVersion advances concurrently', async () => {
    const state = initialState();
    const stateRef = { current: state };
    const newerCaps = mockCapabilities({
      fingerprint: '1:5',
      target: 'windows-x64-controlled-v1',
    });
    const staleCaps = mockCapabilities({
      fingerprint: '1:2',
      target: 'linux-x64-controlled-v1',
    });
    state.capabilities = staleCaps;
    state.buildTarget = staleCaps.target;
    const capabilitiesRef = { current: staleCaps };
    const capabilitiesVersion = { current: 1 };
    const session = {
      state,
      stateRef,
      capabilitiesRef,
      capabilitiesVersion,
      applyCapabilities(next, options) {
        if (
          options?.expectedVersion !== undefined &&
          capabilitiesVersion.current !== options.expectedVersion
        ) {
          return false;
        }
        capabilitiesVersion.current += 1;
        capabilitiesRef.current = next;
        Object.assign(state, { capabilities: next, buildTarget: next.target });
        return true;
      },
      epoch: { current: 0 },
      running: { current: false },
      doctorSeq: { current: 0 },
      smokeSeq: { current: 0 },
      draftDoctorSeq: { current: 0 },
      draftSmokeSeq: { current: 0 },
      patchState(patch) {
        Object.assign(state, patch);
      },
      field(key) {
        return (value) => {
          state[key] = typeof value === 'function' ? value(state[key]) : value;
        };
      },
      call: vi.fn(),
    };

    let resolveCapabilities;
    nativeMock.invoke.mockImplementation((command) => {
      if (command === 'run_toolchain_doctor') {
        return Promise.resolve(sampleDoctorReport({ overallStatus: 'ready' }));
      }
      if (command === 'workbench_capabilities') {
        return new Promise((resolve) => {
          resolveCapabilities = resolve;
        });
      }
      return Promise.resolve(null);
    });

    const actions = createSettingsActions(session, { invalidateOperation: vi.fn() });
    const doctorPromise = actions.runToolchainDoctor(null);
    await waitFor(() => expect(typeof resolveCapabilities).toBe('function'));

    // Concurrent target switch commits newer capabilities before doctor's refresh returns.
    session.applyCapabilities(newerCaps);
    expect(state.capabilities.fingerprint).toBe('1:5');
    expect(state.buildTarget).toBe('windows-x64-controlled-v1');

    // Stale capabilities refresh resolves later and must be discarded.
    resolveCapabilities(staleCaps);
    await doctorPromise;
    expect(state.capabilities.fingerprint).toBe('1:5');
    expect(state.buildTarget).toBe('windows-x64-controlled-v1');
    expect(capabilitiesRef.current.fingerprint).toBe('1:5');
  });

  test('draft diagnostics stay isolated from saved state and saving tools invalidates in-flight smoke', async () => {
    const state = initialState();
    const stateRef = { current: state };
    const savedReport = sampleDoctorReport({ overallStatus: 'ready', usingDraftOverrides: false });
    const draftReport = sampleDoctorReport({
      overallStatus: 'blocked',
      usingDraftOverrides: true,
    });
    state.doctorReport = savedReport;
    state.toolDraft = {
      compiler: '/opt/gcc-b',
      objdump: '/usr/bin/objdump',
      git: '/usr/bin/git',
      python: '/usr/bin/python3',
      cmake: '',
      ninja: '',
    };
    const capabilitiesRef = { current: mockCapabilities() };
    const session = {
      state,
      stateRef,
      capabilitiesRef,
      capabilitiesVersion: { current: 1 },
      epoch: { current: 0 },
      running: { current: false },
      doctorSeq: { current: 0 },
      smokeSeq: { current: 0 },
      draftDoctorSeq: { current: 0 },
      draftSmokeSeq: { current: 0 },
      patchState(patch) {
        Object.assign(state, patch);
      },
      field(key) {
        return (value) => {
          state[key] = typeof value === 'function' ? value(state[key]) : value;
        };
      },
      call: vi.fn().mockResolvedValue(undefined),
    };

    let resolveInFlightSmoke;
    nativeMock.invoke.mockImplementation((command, args) => {
      if (command === 'run_toolchain_doctor') {
        return Promise.resolve(args?.overrides ? draftReport : savedReport);
      }
      if (command === 'run_toolchain_smoke') {
        return new Promise((resolve) => {
          resolveInFlightSmoke = resolve;
        });
      }
      if (command === 'workbench_capabilities') {
        return Promise.resolve(mockCapabilities());
      }
      return Promise.resolve(null);
    });

    const actions = createSettingsActions(session, { invalidateOperation: vi.fn() });

    // Draft check updates draftDoctorReport only and never mutates saved doctorReport.
    await actions.runToolchainDoctor({
      compiler: '/bad/draft-gcc',
      objdump: null,
      git: null,
      python: null,
      cmake: null,
      ninja: null,
    });
    expect(state.draftDoctorReport).toBe(draftReport);
    expect(state.doctorReport).toBe(savedReport);

    // Cancel clears draft state without affecting saved doctorReport.
    actions.resetDraftDiagnostics();
    expect(state.draftDoctorReport).toBeNull();
    expect(state.doctorReport).toBe(savedReport);

    // Start an in-flight smoke on config A, then save config B before smoke returns.
    const oldSmokePromise = actions.runToolchainSmoke(null);
    expect(state.smokeRunning).toBe(true);
    await actions.configureTools();
    expect(state.smokeRunning).toBe(false);
    expect(state.smokeReport).toBeNull();

    // Old smoke response arrives after save and must be dropped.
    resolveInFlightSmoke({
      passed: false,
      stage: 'build',
      durationMs: 300,
      compilerPath: '/opt/gcc-a',
      cmakePath: '/usr/bin/cmake',
      ninjaPath: null,
      summary: message('backend.doctor.smoke_build_failed'),
      stdoutTail: '',
      stderrTail: 'stale config A error',
    });
    await oldSmokePromise;
    expect(state.smokeReport).toBeNull();
    expect(state.smokeRunning).toBe(false);
  });

  test('environment override faults instruct restarting app instead of locate button, and Testbench prioritizes smokeError over cached smoke', async () => {
    previewLanguage('zh-CN');
    const envBlocked = sampleDoctorReport({
      overallStatus: 'blocked',
      tools: sampleDoctorReport().tools.map((tool) =>
        tool.id === 'compiler'
          ? {
              ...tool,
              status: 'missing',
              source: 'environment_override',
              resolvedPath: '/env/missing-gcc',
              version: null,
              remedy: message('backend.doctor.remedy_env_override_not_found', {
                env: 'AUTOSAR_CC',
                tool: 'C Compiler (GCC / Clang)',
                path: '/env/missing-gcc',
              }),
              detail: 'File not found: /env/missing-gcc',
            }
          : tool,
      ),
    });

    const settingsController = withCommands(
      mockController({
        settingsOpen: true,
        settingsCategory: 'tools',
        capabilities: mockCapabilities({ configuredExecutionTools: null }),
        doctorReport: envBlocked,
      }),
    );
    const settingsRender = render(
      React.createElement(SettingsPage, { controller: settingsController }),
    );
    expect(settingsRender.queryByTestId('doctor-locate-compiler')).toBeNull();
    expect(settingsRender.getByTestId('doctor-env-hint-compiler').textContent).toContain(
      'AUTOSAR_CC',
    );
    settingsRender.unmount();

    const cachedPassedSmoke = {
      passed: true,
      stage: 'passed',
      durationMs: 420,
      compilerPath: '/usr/bin/gcc',
      cmakePath: '/usr/bin/cmake',
      ninjaPath: '/usr/bin/ninja',
      summary: message('backend.doctor.smoke_passed', { durationMs: '420' }),
      stdoutTail: 'AUTRA_TOOLCHAIN_SMOKE_OK',
      stderrTail: '',
    };
    const tbController = mockController({
      workspace: mockWorkspace({ dirty: false }),
      capabilities: mockCapabilities({ hasWorkspace: true, nativeExecution: true }),
      projection: mockProjection(),
      doctorReport: sampleDoctorReport({ overallStatus: 'ready' }),
      smokeReport: cachedPassedSmoke,
      smokeError: 'IPC smoke invocation failed',
    });
    const tbRender = render(React.createElement(TestbenchView, { controller: tbController }));
    await act(async () => {
      fireEvent.click(tbRender.getByTestId('tb-doctor-chip'));
    });
    await waitFor(() => expect(tbRender.getByTestId('tb-doctor-popover')).toBeTruthy());
    expect(tbRender.getByTestId('tb-doctor-popover-smoke-error').textContent).toContain(
      'IPC smoke invocation failed',
    );
    expect(tbRender.queryByTestId('tb-doctor-popover-smoke-result')).toBeNull();
  });
});
