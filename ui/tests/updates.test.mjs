// @vitest-environment jsdom
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { useWorkbench } from '../src/app/useWorkbench';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import {
  computeProgressPercent,
  estimateRemainingSeconds,
  formatBytes,
  formatBytesPerSecond,
  formatReleaseDate,
  formatUpdateTelemetry,
  isUpdateProgressEvent,
  parseInlineSegments,
  parseReleaseNotes,
  RELEASES_PAGE_URL,
  UPDATE_PROGRESS_EVENT,
} from '../src/features/settings/updateFormat';
import { composedMessage, message, previewLanguage, translate } from '../src/i18n';
import { withCommands } from './support/commands.mjs';
import {
  initialState,
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: true,
  listeners: new Map(),
  listenImpl: null,
}));
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => native.isTauri,
  invoke: native.invoke,
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((eventName, handler) => {
    if (native.listenImpl) return native.listenImpl(eventName, handler);
    const handlers = native.listeners.get(eventName) ?? new Set();
    handlers.add(handler);
    native.listeners.set(eventName, handlers);
    return Promise.resolve(() => {
      handlers.delete(handler);
    });
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), confirm: vi.fn() }));

function emitMockEvent(eventName, payload) {
  const handlers = native.listeners.get(eventName);
  if (!handlers) return;
  for (const handler of [...handlers]) {
    handler({ event: eventName, id: 1, payload });
  }
}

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
    ...mockCapabilities(),
    updaterConfigured: false,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  native.invoke.mockReset();
  native.listeners.clear();
  native.listenImpl = null;
  native.isTauri = true;
  vi.restoreAllMocks();
  previewLanguage('system');
});

test('configuring update channel persists selection and manual check reports states', async () => {
  const initial = makeCapabilities();
  const nightlyCaps = makeCapabilities({ updateChannel: 'nightly' });
  native.invoke.mockImplementation(async (command, args) => {
    if (command === 'workbench_capabilities') return initial;
    if (command === 'configure_update_channel') {
      expect(args).toEqual({ channel: 'nightly', fingerprint: '1:0' });
      return { value: null, capabilities: nightlyCaps, inputFingerprint: '1:0' };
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

test('startup check runs silently and exposes a gentle statusbar entry and settings dot jumping to updates', async () => {
  previewLanguage('en');
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return makeCapabilities({ updaterConfigured: true });
    if (command === 'take_pending_external_open') return null;
    if (command === 'check_for_update') {
      return {
        configured: true,
        channel: 'stable',
        currentVersion: '0.1.0',
        available: true,
        version: '0.2.0',
        notes: "## What's Changed\n* Improved updater UX",
        pubDate: '2026-12-09T00:25:00Z',
      };
    }
    throw new Error(`Unexpected command: ${command}`);
  });

  const view = render(React.createElement(App));
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith('check_for_update', { channel: null }),
  );
  expect(translate('controller.updates.availableNotice', { version: '0.2.0' })).toContain('0.2.0');

  const statusEntry = await view.findByTestId('statusbar-update-entry');
  expect(statusEntry.textContent).toContain('0.2.0');
  expect(view.getByTestId('settings-update-dot')).toBeTruthy();

  fireEvent.click(statusEntry);
  const dialog = await view.findByRole('dialog');
  const updatesTab = within(dialog).getByRole('tab', {
    name: translate('shell.settings.updates'),
  });
  expect(updatesTab.getAttribute('aria-selected')).toBe('true');
  expect(within(dialog).getByTestId('update-pub-date').textContent).toBeTruthy();
  expect(within(dialog).getByTestId('update-release-notes').textContent).toContain(
    'Improved updater UX',
  );
});

test('installUpdate streams progress events across checking, downloading, verifying, and recovers cleanly on failure', async () => {
  previewLanguage('zh-CN');
  let rejectInstall;
  const installPromise = new Promise((_, reject) => {
    rejectInstall = reject;
  });

  native.invoke.mockImplementation((command) => {
    if (command === 'workbench_capabilities') return Promise.resolve(makeCapabilities());
    if (command === 'check_for_update') {
      return Promise.resolve({
        configured: true,
        channel: 'nightly',
        currentVersion: '0.1.0',
        available: true,
        version: '0.1.1-nightly.20261209.42',
        notes: '## Changelog\n* Fix updater',
        pubDate: '2026-12-09 00:25:00.0 +00:00:00',
      });
    }
    if (command === 'install_update') return installPromise;
    return Promise.resolve(null);
  });

  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  await act(async () => hook.result.current.checkForUpdate());

  let installTask;
  act(() => {
    installTask = hook.result.current.installUpdate();
  });

  await waitFor(() => expect(hook.result.current.updateInstalling).toBe(true));
  expect(hook.result.current.updateProgress?.phase).toBe('checking');

  act(() => {
    emitMockEvent(UPDATE_PROGRESS_EVENT, {
      phase: 'downloading',
      version: '0.1.1-nightly.20261209.42',
      downloadedBytes: 13_002_342,
      totalBytes: 29_989_273,
      bytesPerSecond: 2_202_009,
      error: null,
    });
  });
  expect(hook.result.current.updateProgress?.phase).toBe('downloading');
  expect(hook.result.current.updateProgress?.downloadedBytes).toBe(13_002_342);

  act(() => {
    emitMockEvent(UPDATE_PROGRESS_EVENT, {
      phase: 'verifyingAndInstalling',
      version: '0.1.1-nightly.20261209.42',
      downloadedBytes: 29_989_273,
      totalBytes: 29_989_273,
      bytesPerSecond: null,
      error: null,
    });
  });
  expect(hook.result.current.updateProgress?.phase).toBe('verifyingAndInstalling');

  await act(async () => {
    rejectInstall('signature mismatch');
    await installTask;
  });

  expect(hook.result.current.updateInstalling).toBe(false);
  expect(hook.result.current.updateProgress).toBeNull();
  expect(hook.result.current.updateNotice?.tone).toBe('error');
  expect(native.listeners.get(UPDATE_PROGRESS_EVENT)?.size ?? 0).toBe(0);
});

test('SettingsPage renders determinate progress, indeterminate unknown-total progress, verifying state, and failure retry', () => {
  previewLanguage('zh-CN');
  const installUpdate = vi.fn();
  const baseCheck = {
    configured: true,
    channel: 'nightly',
    currentVersion: '0.1.0',
    available: true,
    version: '0.1.1-nightly.20261209.42',
    notes: [
      'Automated nightly build from `603ecdc` (`0.1.1-nightly.20261209.42`).',
      '',
      "## What's Changed",
      '* feat(release): immutable nightlies',
      '* fix(ui): <script>alert(1)</script> safe text',
      '',
      '**Full Changelog**: https://github.com/g1331/autra/compare/a...b',
    ].join('\n'),
    pubDate: '2026-12-09 00:25:00.0 +00:00:00',
  };

  // 1. Checking phase -> indeterminate progress bar
  const checkingCtrl = withCommands(
    mockController({
      settingsOpen: true,
      settingsCategory: 'updates',
      capabilities: makeCapabilities(),
      updateCheck: baseCheck,
      updateInstalling: true,
      updateProgress: {
        phase: 'checking',
        version: baseCheck.version,
        downloadedBytes: 0,
        totalBytes: null,
        bytesPerSecond: null,
        error: null,
      },
      installUpdate,
    }),
  );
  const view = render(React.createElement(SettingsPage, { controller: checkingCtrl }));
  let bar = view.getByRole('progressbar');
  expect(bar.getAttribute('aria-valuenow')).toBeNull();
  expect(view.getByTestId('update-progress-phase').textContent).toBe(
    translate('shell.settings.updatePhaseChecking'),
  );
  expect(view.getByTestId('update-progress').textContent).not.toContain('NaN');

  // 2. Downloading with known totalBytes -> determinate progress + MB/s + ETA
  view.rerender(
    React.createElement(SettingsPage, {
      controller: withCommands(
        mockController({
          settingsOpen: true,
          settingsCategory: 'updates',
          capabilities: makeCapabilities(),
          updateCheck: baseCheck,
          updateInstalling: true,
          updateProgress: {
            phase: 'downloading',
            version: baseCheck.version,
            downloadedBytes: 13_002_342,
            totalBytes: 29_989_273,
            bytesPerSecond: 2_202_009,
            error: null,
          },
          installUpdate,
        }),
      ),
    }),
  );
  bar = view.getByRole('progressbar');
  expect(bar.getAttribute('aria-valuenow')).toBe('43');
  expect(view.getByTestId('update-progress-percent').textContent).toBe('43%');
  const telemetryKnown = view.getByTestId('update-progress-telemetry').textContent;
  expect(telemetryKnown).toContain('12.4 MB / 28.6 MB (43%)');
  expect(telemetryKnown).toContain('2.1 MB/s');
  expect(telemetryKnown).toContain('剩余约 8 秒');

  // 3. Downloading with unknown totalBytes -> indeterminate, no NaN%, omits ETA
  view.rerender(
    React.createElement(SettingsPage, {
      controller: withCommands(
        mockController({
          settingsOpen: true,
          settingsCategory: 'updates',
          capabilities: makeCapabilities(),
          updateCheck: baseCheck,
          updateInstalling: true,
          updateProgress: {
            phase: 'downloading',
            version: baseCheck.version,
            downloadedBytes: 13_002_342,
            totalBytes: null,
            bytesPerSecond: 2_202_009,
            error: null,
          },
          installUpdate,
        }),
      ),
    }),
  );
  bar = view.getByRole('progressbar');
  expect(bar.getAttribute('aria-valuenow')).toBeNull();
  const telemetryUnknown = view.getByTestId('update-progress-telemetry').textContent;
  expect(telemetryUnknown).toBe('12.4 MB · 2.1 MB/s');
  expect(telemetryUnknown).not.toContain('NaN');

  // 4. Verifying & installing phase -> determinate 100%
  view.rerender(
    React.createElement(SettingsPage, {
      controller: withCommands(
        mockController({
          settingsOpen: true,
          settingsCategory: 'updates',
          capabilities: makeCapabilities(),
          updateCheck: baseCheck,
          updateInstalling: true,
          updateProgress: {
            phase: 'verifyingAndInstalling',
            version: baseCheck.version,
            downloadedBytes: 29_989_273,
            totalBytes: 29_989_273,
            bytesPerSecond: null,
            error: null,
          },
          installUpdate,
        }),
      ),
    }),
  );
  bar = view.getByRole('progressbar');
  expect(bar.getAttribute('aria-valuenow')).toBe('100');
  expect(view.getByTestId('update-progress-phase').textContent).toBe(
    translate('shell.settings.updatePhaseVerifying'),
  );

  // 5. Release date & pure-React Markdown Changelog (strictly no script injection + keyboard accessible)
  expect(view.getByTestId('update-pub-date').textContent).toMatch(/2026/);
  const notesEl = view.getByTestId('update-release-notes');
  expect(notesEl.getAttribute('role')).toBe('region');
  expect(notesEl.tabIndex).toBe(0);
  const labelledBy = notesEl.getAttribute('aria-labelledby');
  expect(labelledBy).toBeTruthy();
  expect(document.getElementById(labelledBy)?.textContent).toBe(
    translate('shell.settings.releaseNotes'),
  );
  expect(notesEl.querySelector('h5')?.textContent).toBe("What's Changed");
  expect(notesEl.querySelectorAll('ul li')).toHaveLength(2);
  expect(notesEl.querySelector('code')?.textContent).toBe('603ecdc');
  expect(notesEl.querySelector('strong')?.textContent).toBe('Full Changelog');
  expect(notesEl.querySelector('script')).toBeNull();
  expect(notesEl.textContent).toContain('<script>alert(1)</script>');

  // Verify live region noise isolation: only phase text is aria-live, not progressbar or 10Hz telemetry.
  const progressBox = view.getByTestId('update-progress');
  expect(progressBox.getAttribute('aria-live')).toBeNull();
  expect(view.getByTestId('update-progress-phase').getAttribute('role')).toBe('status');
  expect(view.getByTestId('update-progress-phase').getAttribute('aria-live')).toBe('polite');
  expect(view.getByRole('progressbar').closest('[aria-live]')).toBeNull();
  expect(view.getByTestId('update-progress-telemetry').closest('[aria-live]')).toBeNull();

  // 6. Failure state hides progress, shows alert banner, and leaves install button immediately clickable
  view.rerender(
    React.createElement(SettingsPage, {
      controller: withCommands(
        mockController({
          settingsOpen: true,
          settingsCategory: 'updates',
          capabilities: makeCapabilities(),
          updateCheck: baseCheck,
          updateInstalling: false,
          updateProgress: null,
          updateNotice: {
            tone: 'error',
            text: message('controller.updates.installFailed', { error: 'connection reset' }),
          },
          installUpdate,
        }),
      ),
    }),
  );
  expect(view.queryByTestId('update-progress')).toBeNull();
  expect(view.getByRole('alert').textContent).toContain('connection reset');
  const retryButton = view.getByRole('button', { name: translate('action.installUpdate') });
  expect(retryButton.disabled).toBe(false);
  fireEvent.click(retryButton);
  expect(installUpdate).toHaveBeenCalledTimes(1);
});

test('historical releases button invokes desktop opener in native mode and window.open in browser mode', async () => {
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return makeCapabilities();
    if (command === 'open_releases_page') return null;
    throw new Error(`Unexpected command: ${command}`);
  });

  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  act(() => {
    hook.result.current.setSettingsCategory('updates');
    hook.result.current.setSettingsOpen(true);
  });

  const view = render(React.createElement(SettingsPage, { controller: hook.result.current }));
  await act(async () => {
    fireEvent.click(view.getByTestId('open-releases-page'));
  });
  expect(native.invoke).toHaveBeenCalledWith('open_releases_page');

  // Verify browser fallback path via createSettingsActions when native is false
  const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
  vi.resetModules();
  native.isTauri = false;
  const { createSettingsActions: browserSettingsActions } =
    await import('../src/features/settings/settingsActions');
  const stateRef = { current: initialState() };
  const session = {
    state: stateRef.current,
    stateRef,
    running: { current: false },
    epoch: { current: 1 },
    call: vi.fn(),
    patchState(patch) {
      stateRef.current = { ...stateRef.current, ...patch };
    },
    field(key) {
      return (value) =>
        session.patchState({
          [key]: typeof value === 'function' ? value(stateRef.current[key]) : value,
        });
    },
  };
  const actions = browserSettingsActions(session, { invalidateOperation: vi.fn() });
  await actions.openReleasesPage();
  expect(openSpy).toHaveBeenCalledWith(RELEASES_PAGE_URL, '_blank', 'noopener,noreferrer');
});

test('updateFormat helpers handle edge cases, bilingual telemetry, dates, and markdown parsing', () => {
  expect(formatBytes(-5)).toBe('0 B');
  expect(formatBytes(512)).toBe('512 B');
  expect(formatBytes(2048)).toBe('2.0 KB');
  expect(formatBytes(13_002_342)).toBe('12.4 MB');
  expect(formatBytesPerSecond(0)).toBeNull();
  expect(formatBytesPerSecond(null)).toBeNull();
  expect(formatBytesPerSecond(2_202_009)).toBe('2.1 MB/s');
  expect(computeProgressPercent(100, null)).toBeNull();
  expect(computeProgressPercent(100, 0)).toBeNull();
  expect(computeProgressPercent(200, 100)).toBe(100);
  expect(estimateRemainingSeconds(100, 100, 50)).toBeNull();
  expect(estimateRemainingSeconds(50, 100, 0)).toBeNull();
  expect(estimateRemainingSeconds(50, 100, 25)).toBe(2);

  previewLanguage('en');
  expect(
    formatUpdateTelemetry(
      {
        phase: 'downloading',
        version: '0.2.0',
        downloadedBytes: 13_002_342,
        totalBytes: 29_989_273,
        bytesPerSecond: 2_202_009,
        error: null,
      },
      translate,
    ),
  ).toBe('12.4 MB / 28.6 MB (43%) · 2.1 MB/s · ~8s remaining');

  // Speed not ready yet -> omits speed and ETA
  expect(
    formatUpdateTelemetry(
      {
        phase: 'downloading',
        version: '0.2.0',
        downloadedBytes: 524_288,
        totalBytes: 10_485_760,
        bytesPerSecond: null,
        error: null,
      },
      translate,
    ),
  ).toBe('512.0 KB / 10.0 MB (5%)');

  const expectedZhSingleHour = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date('2026-12-09T00:25:00.0+00:00'));
  const expectedEnSingleHour = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date('2026-12-09T00:25:00.0+00:00'));
  const singleDigitRustDate = '2026-12-09 0:25:00.0 +00:00:00';
  expect(formatReleaseDate(singleDigitRustDate, 'zh-CN')).toBe(expectedZhSingleHour);
  expect(formatReleaseDate(singleDigitRustDate, 'zh-CN')).not.toBe(singleDigitRustDate);
  expect(formatReleaseDate(singleDigitRustDate, 'en')).toBe(expectedEnSingleHour);
  expect(formatReleaseDate('2026-12-09 00:25:00.0 +00:00:00', 'zh-CN')).toBe(expectedZhSingleHour);
  expect(formatReleaseDate('2026-12-09T00:25:00Z', 'en')).toBe(expectedEnSingleHour);
  expect(formatReleaseDate('not-a-date', 'en')).toBe('not-a-date');
  expect(formatReleaseDate('   ', 'en')).toBeNull();

  expect(
    isUpdateProgressEvent({
      phase: 'downloading',
      version: '0.2.0',
      downloadedBytes: 10,
      totalBytes: 100,
      bytesPerSecond: 5,
      error: null,
    }),
  ).toBe(true);
  expect(isUpdateProgressEvent({ phase: 'bogus', downloadedBytes: 0 })).toBe(false);
  expect(isUpdateProgressEvent({ phase: 'downloading', downloadedBytes: Number.NaN })).toBe(false);

  expect(parseReleaseNotes('Line 1\nLine 2\n\n## Title\n- A\n* B')).toEqual([
    { kind: 'paragraph', lines: ['Line 1', 'Line 2'] },
    { kind: 'heading', level: 2, text: 'Title' },
    { kind: 'list', items: ['A', 'B'] },
  ]);
  expect(parseInlineSegments('From `abc` **Bold** plain')).toEqual([
    { kind: 'text', text: 'From ' },
    { kind: 'code', text: 'abc' },
    { kind: 'text', text: ' ' },
    { kind: 'strong', text: 'Bold' },
    { kind: 'text', text: ' plain' },
  ]);
});

test('installUpdate captures unsaved channel before awaiting listen so closing Settings cannot revert it', async () => {
  let resolveListen;
  native.listenImpl = (eventName, handler) =>
    new Promise((resolve) => {
      resolveListen = () => {
        const handlers = native.listeners.get(eventName) ?? new Set();
        handlers.add(handler);
        native.listeners.set(eventName, handlers);
        resolve(() => {
          handlers.delete(handler);
        });
      };
    });

  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return makeCapabilities({ updateChannel: 'stable' });
    if (command === 'check_for_update') {
      return {
        configured: true,
        channel: 'nightly',
        currentVersion: '0.1.0',
        available: true,
        version: '0.1.1-nightly.20261209.42',
        notes: 'Nightly',
        pubDate: null,
      };
    }
    if (command === 'install_update') return 'restarting';
    return null;
  });

  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  act(() => {
    hook.result.current.setSettingsOpen(true);
    hook.result.current.setSettingsCategory('updates');
    hook.result.current.setUpdateChannelDraft('nightly');
  });
  await act(async () => hook.result.current.checkForUpdate());

  // Start install while draft is unsaved `nightly`, then immediately revert draft (simulating Settings close)
  // before `listen()` resolves.
  let installTask;
  act(() => {
    installTask = hook.result.current.installUpdate();
    hook.result.current.setUpdateChannelDraft('stable');
    hook.result.current.setSettingsOpen(false);
  });

  await act(async () => {
    resolveListen();
    await installTask;
  });

  expect(native.invoke).toHaveBeenCalledWith('install_update', { channel: 'nightly' });
});

test('installUpdate keeps single-flight locked until IPC settles and ignores stale failure events across retries', async () => {
  const rejectors = [];
  let installCallCount = 0;

  native.invoke.mockImplementation((command) => {
    if (command === 'workbench_capabilities') return Promise.resolve(makeCapabilities());
    if (command === 'check_for_update') {
      return Promise.resolve({
        configured: true,
        channel: 'stable',
        currentVersion: '0.1.0',
        available: true,
        version: '0.2.0',
        notes: 'Release 0.2.0',
        pubDate: null,
      });
    }
    if (command === 'install_update') {
      installCallCount += 1;
      return new Promise((_, reject) => {
        rejectors.push(reject);
      });
    }
    return Promise.resolve(null);
  });

  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  await act(async () => hook.result.current.checkForUpdate());

  let firstAttempt;
  act(() => {
    firstAttempt = hook.result.current.installUpdate();
  });
  await waitFor(() => expect(installCallCount).toBe(1));

  // Failed event arrives BEFORE the first IPC promise rejects: single-flight must stay locked.
  act(() => {
    emitMockEvent(UPDATE_PROGRESS_EVENT, {
      phase: 'failed',
      version: '0.2.0',
      downloadedBytes: 1000,
      totalBytes: 2000,
      bytesPerSecond: null,
      error: 'transient network error',
    });
  });
  expect(hook.result.current.updateInstalling).toBe(true);
  expect(hook.result.current.updateNotice?.tone).toBe('error');

  // Overlapping retry attempt while first IPC is still pending must be ignored.
  await act(async () => {
    await hook.result.current.installUpdate();
  });
  expect(installCallCount).toBe(1);

  // Settle first IPC rejection -> single-flight unlocks, updateCheck remains available for retry.
  await act(async () => {
    rejectors[0]('transient network error');
    await firstAttempt;
  });
  expect(hook.result.current.updateInstalling).toBe(false);
  expect(hook.result.current.updateCheck?.available).toBe(true);

  // Start second attempt -> progresses cleanly without interference.
  let secondAttempt;
  act(() => {
    secondAttempt = hook.result.current.installUpdate();
  });
  await waitFor(() => expect(installCallCount).toBe(2));
  act(() => {
    emitMockEvent(UPDATE_PROGRESS_EVENT, {
      phase: 'downloading',
      version: '0.2.0',
      downloadedBytes: 500_000,
      totalBytes: 1_000_000,
      bytesPerSecond: 250_000,
      error: null,
    });
  });
  expect(hook.result.current.updateInstalling).toBe(true);
  expect(hook.result.current.updateProgress?.downloadedBytes).toBe(500_000);

  await act(async () => {
    rejectors[1]('cancelled');
    await secondAttempt;
  });
});

test('installUpdate clears stale updateCheck on noUpdate while preserving fresh checks and failure retry', async () => {
  previewLanguage('en');
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return makeCapabilities({ updaterConfigured: true });
    if (command === 'take_pending_external_open') return null;
    if (command === 'check_for_update') {
      return {
        configured: true,
        channel: 'stable',
        currentVersion: '0.1.0',
        available: true,
        version: '0.2.0',
        notes: 'Withdrawn release',
        pubDate: '2026-12-09T00:25:00Z',
      };
    }
    if (command === 'install_update') return 'noUpdate';
    return null;
  });

  const view = render(React.createElement(App));
  const statusEntry = await view.findByTestId('statusbar-update-entry');
  fireEvent.click(statusEntry);

  const dialog = await view.findByRole('dialog');
  const installBtn = within(dialog).getByRole('button', {
    name: translate('action.installUpdate'),
  });
  await act(async () => {
    fireEvent.click(installBtn);
  });

  await waitFor(() => expect(view.queryByTestId('statusbar-update-entry')).toBeNull());
  expect(view.queryByTestId('settings-update-dot')).toBeNull();
  expect(
    within(dialog).queryByRole('button', { name: translate('action.installUpdate') }),
  ).toBeNull();
  expect(dialog.textContent).toContain('0.1.0');
});

test('statusbar polite live region announces phase transitions and failure after Settings closes without 10Hz chatter', async () => {
  previewLanguage('en');
  let rejectInstall;
  native.invoke.mockImplementation((command) => {
    if (command === 'workbench_capabilities')
      return Promise.resolve(makeCapabilities({ updaterConfigured: true }));
    if (command === 'take_pending_external_open') return Promise.resolve(null);
    if (command === 'check_for_update') {
      return Promise.resolve({
        configured: true,
        channel: 'stable',
        currentVersion: '0.1.0',
        available: true,
        version: '0.2.0',
        notes: 'Notes',
        pubDate: null,
      });
    }
    if (command === 'install_update') {
      return new Promise((_, reject) => {
        rejectInstall = reject;
      });
    }
    return Promise.resolve(null);
  });

  const view = render(React.createElement(App));
  const statusEntry = await view.findByTestId('statusbar-update-entry');
  fireEvent.click(statusEntry);

  const dialog = await view.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: translate('action.installUpdate') }));
  await waitFor(() => expect(within(dialog).getByTestId('update-progress')).toBeTruthy());

  // While Settings is open, statusbar live region stays silent to avoid double announcements.
  const liveRegion = view.getByTestId('statusbar-update-live');
  expect(liveRegion.getAttribute('role')).toBe('status');
  expect(liveRegion.getAttribute('aria-live')).toBe('polite');
  expect(liveRegion.textContent).toBe('');

  // Close Settings -> live region announces phase only, never numeric byte/percent ticks.
  fireEvent.click(within(dialog).getByRole('button', { name: translate('action.cancel') }));
  act(() => {
    emitMockEvent(UPDATE_PROGRESS_EVENT, {
      phase: 'downloading',
      version: '0.2.0',
      downloadedBytes: 5_000_000,
      totalBytes: 20_000_000,
      bytesPerSecond: 1_500_000,
      error: null,
    });
  });
  expect(liveRegion.textContent).toBe(translate('shell.settings.updatePhaseDownloading'));

  // Subsequent byte/speed tick keeps announcement identical (no 10Hz spam).
  act(() => {
    emitMockEvent(UPDATE_PROGRESS_EVENT, {
      phase: 'downloading',
      version: '0.2.0',
      downloadedBytes: 10_000_000,
      totalBytes: 20_000_000,
      bytesPerSecond: 2_500_000,
      error: null,
    });
  });
  expect(liveRegion.textContent).toBe(translate('shell.settings.updatePhaseDownloading'));

  // Phase transition to verifying announces cleanly.
  act(() => {
    emitMockEvent(UPDATE_PROGRESS_EVENT, {
      phase: 'verifyingAndInstalling',
      version: '0.2.0',
      downloadedBytes: 20_000_000,
      totalBytes: 20_000_000,
      bytesPerSecond: null,
      error: null,
    });
  });
  expect(liveRegion.textContent).toBe(translate('shell.settings.updatePhaseVerifying'));

  // Failure announces error cleanly after Settings closed.
  await act(async () => {
    rejectInstall('disk full');
  });
  await waitFor(() => expect(liveRegion.textContent).toContain('disk full'));
});

test('SettingsPage renders the offered update notes as headings and lists', () => {
  previewLanguage('en');
  const controller = withCommands(
    mockController({
      settingsOpen: true,
      settingsCategory: 'updates',
      native: true,
      capabilities: makeCapabilities(),
      updateCheck: {
        configured: true,
        channel: 'nightly',
        currentVersion: '0.1.1-nightly.20261210.20',
        available: true,
        version: '0.1.1-nightly.20261211.23',
        notes: '## What’s changed\n\n- Fixed Windows Quick Open',
        pubDate: '2026-12-11T02:40:33Z',
      },
    }),
  );
  const view = render(React.createElement(SettingsPage, { controller }));
  const releaseNotes = view.getByTestId('update-release-notes');
  expect(releaseNotes.querySelector('h5')?.textContent).toBe('What’s changed');
  expect(releaseNotes.querySelector('li')?.textContent).toBe('Fixed Windows Quick Open');
});

test('SettingsPage allows update check with open projects and gates install only when unsaved, busy, or non-desktop', () => {
  previewLanguage('en');
  const checkForUpdate = vi.fn();
  const installUpdate = vi.fn();
  const availableCheck = {
    configured: true,
    channel: 'stable',
    currentVersion: '0.1.0',
    available: true,
    version: '0.2.0',
    notes: 'Release 0.2.0',
    pubDate: null,
  };

  // 1. Clean open project (workspace != null, dirty: false): both check and install are enabled without hints.
  const cleanCtrl = withCommands(
    mockController({
      settingsOpen: true,
      settingsCategory: 'updates',
      native: true,
      workspace: mockWorkspace({ dirty: false }),
      projection: mockProjection({ dirty: false }),
      capabilities: makeCapabilities(),
      updateCheck: availableCheck,
      checkForUpdate,
      installUpdate,
    }),
  );
  const view = render(React.createElement(SettingsPage, { controller: cleanCtrl }));
  const cleanCheckBtn = view.getByRole('button', { name: translate('action.checkUpdates') });
  const cleanInstallBtn = view.getByRole('button', { name: translate('action.installUpdate') });
  expect(cleanCheckBtn.disabled).toBe(false);
  expect(cleanInstallBtn.disabled).toBe(false);
  expect(cleanCheckBtn.getAttribute('aria-describedby')).toBeNull();
  expect(cleanInstallBtn.getAttribute('aria-describedby')).toBeNull();
  expect(view.queryByTestId('update-disabled-reason')).toBeNull();
  fireEvent.click(cleanCheckBtn);
  fireEvent.click(cleanInstallBtn);
  expect(checkForUpdate).toHaveBeenCalledTimes(1);
  expect(installUpdate).toHaveBeenCalledTimes(1);

  // 2. Dirty open project (workspace != null, dirty: true): check stays clickable; only install is disabled with unsaved hint.
  const dirtyCtrl = withCommands(
    mockController({
      settingsOpen: true,
      settingsCategory: 'updates',
      native: true,
      workspace: mockWorkspace({ dirty: true }),
      projection: mockProjection({ dirty: true }),
      capabilities: makeCapabilities(),
      updateCheck: availableCheck,
      checkForUpdate,
      installUpdate,
    }),
  );
  view.rerender(React.createElement(SettingsPage, { controller: dirtyCtrl }));
  const dirtyCheckBtn = view.getByRole('button', { name: translate('action.checkUpdates') });
  const dirtyInstallBtn = view.getByRole('button', { name: translate('action.installUpdate') });
  expect(dirtyCheckBtn.disabled).toBe(false);
  expect(dirtyCheckBtn.getAttribute('aria-describedby')).toBeNull();
  expect(dirtyInstallBtn.disabled).toBe(true);
  const dirtyReason = view.getByTestId('update-disabled-reason');
  expect(dirtyInstallBtn.getAttribute('aria-describedby')).toBe(dirtyReason.id);
  expect(dirtyReason.textContent).toBe(translate('shell.settings.saveProjectToUpdate'));
  fireEvent.click(dirtyCheckBtn);
  expect(checkForUpdate).toHaveBeenCalledTimes(2);

  // Chinese copy for dirty project install hint.
  previewLanguage('zh-CN');
  view.rerender(React.createElement(SettingsPage, { controller: dirtyCtrl }));
  expect(view.getByTestId('update-disabled-reason').textContent).toBe(
    '请先保存未保存更改后再安装更新',
  );

  // Dirty project with no available update yet: check stays enabled and no spurious install-blocked hint renders.
  previewLanguage('en');
  view.rerender(
    React.createElement(SettingsPage, {
      controller: withCommands(
        mockController({
          settingsOpen: true,
          settingsCategory: 'updates',
          native: true,
          workspace: mockWorkspace({ dirty: true }),
          projection: mockProjection({ dirty: true }),
          capabilities: makeCapabilities(),
          updateCheck: null,
          checkForUpdate,
          installUpdate,
        }),
      ),
    }),
  );
  expect(view.getByRole('button', { name: translate('action.checkUpdates') }).disabled).toBe(false);
  expect(view.queryByTestId('update-disabled-reason')).toBeNull();

  // 3. Non-desktop mode (native: false): check and install are disabled with desktop-required hint.
  const browserCtrl = withCommands(
    mockController({
      settingsOpen: true,
      settingsCategory: 'updates',
      native: false,
      workspace: null,
      projection: null,
      capabilities: makeCapabilities(),
      updateCheck: availableCheck,
      checkForUpdate,
      installUpdate,
    }),
  );
  view.rerender(React.createElement(SettingsPage, { controller: browserCtrl }));
  const browserCheckBtn = view.getByRole('button', { name: translate('action.checkUpdates') });
  const browserInstallBtn = view.getByRole('button', { name: translate('action.installUpdate') });
  const browserReason = view.getByTestId('update-disabled-reason');
  expect(browserCheckBtn.disabled).toBe(true);
  expect(browserInstallBtn.disabled).toBe(true);
  expect(browserCheckBtn.getAttribute('aria-describedby')).toBe(browserReason.id);
  expect(browserInstallBtn.getAttribute('aria-describedby')).toBe(browserReason.id);
  expect(browserReason.textContent).toBe(translate('shell.reason.desktop'));
});

test('installUpdate locks workspace edits while downloading and restores editing after failure or noUpdate', async () => {
  const resolvers = [];
  native.invoke.mockImplementation((command) => {
    if (command === 'workbench_capabilities') {
      return Promise.resolve(
        makeCapabilities({
          actions: [
            ...makeCapabilities().actions,
            { action: 'prepare-change', available: true, reason: null },
          ],
        }),
      );
    }
    if (command === 'check_for_update') {
      return Promise.resolve({
        configured: true,
        channel: 'stable',
        currentVersion: '0.1.0',
        available: true,
        version: '0.2.0',
        notes: 'Release 0.2.0',
        pubDate: null,
      });
    }
    if (command === 'install_update') {
      return new Promise((resolve, reject) => {
        resolvers.push({ resolve, reject });
      });
    }
    return Promise.resolve(null);
  });

  let hook;
  await act(async () => {
    hook = renderHook(() => useWorkbench());
  });
  await act(async () => hook.result.current.checkForUpdate());
  expect(hook.result.current.disabled).toBe(false);
  expect(hook.result.current.actionReason('prepare-change')).toBe('');

  const sampleChange = {
    op: 'set-value',
    changeId: 'field-1',
    field: { kind: 'existing', fieldId: 'field-1' },
    expected: { state: 'explicit', value: { kind: 'integer', lexeme: '1' } },
    value: { state: 'explicit', value: { kind: 'integer', lexeme: '2' } },
  };

  // Start install -> edits must be blocked and direct stageChange ignored.
  let firstInstall;
  act(() => {
    firstInstall = hook.result.current.installUpdate();
  });
  await waitFor(() => expect(hook.result.current.updateInstalling).toBe(true));
  expect(hook.result.current.disabled).toBe(true);
  expect(hook.result.current.actionReason('prepare-change')).toEqual(
    composedMessage('controller.operation.busy', { label: message('activity.installUpdate') }),
  );
  act(() => hook.result.current.stageChange(sampleChange));
  expect(hook.result.current.changes).toEqual([]);

  // Removing a definition catalog is also blocked in action entry while updateInstalling is true.
  await act(async () => {
    await hook.result.current.removeDefinitionCatalog('acceptance-lab');
  });
  expect(hook.result.current.catalogConfirmation).toBeNull();
  expect(native.invoke).not.toHaveBeenCalledWith('remove_definition_catalog', expect.anything());

  // Failure restores editing cleanly.
  await act(async () => {
    resolvers[0].reject('network timeout');
    await firstInstall;
  });
  expect(hook.result.current.updateInstalling).toBe(false);
  expect(hook.result.current.disabled).toBe(false);
  expect(hook.result.current.actionReason('prepare-change')).toBe('');

  // Retry install returning noUpdate also locks during flight and restores editing afterward.
  let secondInstall;
  act(() => {
    secondInstall = hook.result.current.installUpdate();
  });
  await waitFor(() => expect(hook.result.current.updateInstalling).toBe(true));
  expect(hook.result.current.disabled).toBe(true);
  await act(async () => {
    resolvers[1].resolve('noUpdate');
    await secondInstall;
  });
  expect(hook.result.current.updateInstalling).toBe(false);
  expect(hook.result.current.disabled).toBe(false);
  act(() => hook.result.current.stageChange(sampleChange));
  expect(hook.result.current.changes).toEqual([sampleChange]);
});

test('SettingsPage disables Remove definition catalog button while updateInstalling and re-enables it afterward', () => {
  previewLanguage('en');
  const removeDefinitionCatalog = vi.fn();
  const acceptedCatalog = {
    catalogId: 'acceptance-lab',
    release: 'R24-11',
    version: '1.0.0',
    sha256: 'abc123',
  };
  const makeDefCtrl = (updateInstalling) =>
    withCommands(
      mockController({
        settingsOpen: true,
        settingsCategory: 'definitions',
        native: true,
        disabled: updateInstalling,
        updateInstalling,
        workspace: mockWorkspace({ dirty: false }),
        projection: mockProjection({
          dirty: false,
          acceptedExtensionDefinitions: [acceptedCatalog],
        }),
        capabilities: makeCapabilities(),
        removeDefinitionCatalog,
      }),
    );

  const view = render(React.createElement(SettingsPage, { controller: makeDefCtrl(true) }));
  const removeBtn = view.getByRole('button', { name: translate('action.removeDefinitions') });
  expect(removeBtn.disabled).toBe(true);
  fireEvent.click(removeBtn);
  expect(removeDefinitionCatalog).not.toHaveBeenCalled();

  view.rerender(React.createElement(SettingsPage, { controller: makeDefCtrl(false) }));
  const enabledRemoveBtn = view.getByRole('button', {
    name: translate('action.removeDefinitions'),
  });
  expect(enabledRemoveBtn.disabled).toBe(false);
  fireEvent.click(enabledRemoveBtn);
  expect(removeDefinitionCatalog).toHaveBeenCalledWith('acceptance-lab');
});
