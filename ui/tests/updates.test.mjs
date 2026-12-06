// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { useWorkbench } from '../src/app/useWorkbench';
import { message, previewLanguage, translate } from '../src/i18n';

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), confirm: vi.fn() }));

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

function makeCapabilities(overrides = {}) {
  return {
    fingerprint: 'fp-1',
    target: 'linux-x64-controlled-v1',
    targets: ['linux-x64-controlled-v1', 'windows-x64-controlled-v1'],
    nativeExecution: true,
    hasWorkspace: false,
    settingsError: null,
    settingsNotice: null,
    executionTools: null,
    configuredExecutionTools: null,
    toolError: null,
    environmentOverrides: [],
    operation: null,
    ruleSetIdentity: null,
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: null,
    appearance: 'system',
    language: 'zh-CN',
    appVersion: '0.1.0',
    updateChannel: 'stable',
    updaterConfigured: false,
    actions: [],
    verificationMode: false,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  native.invoke.mockReset();
  previewLanguage('system');
});

test('configuring update channel persists selection and manual check reports states', async () => {
  const initial = makeCapabilities();
  const nightlyCaps = makeCapabilities({ updateChannel: 'nightly' });
  native.invoke.mockImplementation(async (command, args) => {
    if (command === 'workbench_capabilities') return initial;
    if (command === 'configure_update_channel') {
      expect(args).toEqual({ channel: 'nightly', fingerprint: 'fp-1' });
      return { value: null, capabilities: nightlyCaps, inputFingerprint: 'fp-1' };
    }
    if (command === 'check_for_update') {
      expect(args).toEqual({ channel: 'nightly' });
      return {
        configured: true,
        channel: 'nightly',
        currentVersion: '0.1.0',
        available: true,
        version: '0.1.1-nightly.20261206.1',
        notes: 'Daily build',
        pubDate: null,
      };
    }
    throw new Error(`Unexpected command: ${command}`);
  });

  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  expect(hook.result.current.updateChannelDraft).toBe('stable');

  act(() => hook.result.current.setUpdateChannelDraft('nightly'));
  await act(async () => hook.result.current.configureUpdateChannel());
  expect(hook.result.current.capabilities.updateChannel).toBe('nightly');
  expect(hook.result.current.settingsNotice).toEqual({
    tone: 'success',
    text: message('controller.settings.updateChannelSaved'),
  });

  await act(async () => hook.result.current.checkForUpdate());
  expect(hook.result.current.updateCheck?.available).toBe(true);
  expect(hook.result.current.updateNotice).toEqual({
    tone: 'info',
    text: message('controller.updates.available', { version: '0.1.1-nightly.20261206.1' }),
  });
});

test('startup check runs silently only when updater is configured and not in verification mode', async () => {
  previewLanguage('en');
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return makeCapabilities({ updaterConfigured: true });
    if (command === 'check_for_update') {
      return {
        configured: true,
        channel: 'stable',
        currentVersion: '0.1.0',
        available: true,
        version: '0.2.0',
        notes: null,
        pubDate: null,
      };
    }
    throw new Error(`Unexpected command: ${command}`);
  });

  render(React.createElement(App));
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith('check_for_update', { channel: null }),
  );
  expect(translate('controller.updates.availableNotice', { version: '0.2.0' })).toContain('0.2.0');
});
