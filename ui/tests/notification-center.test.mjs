// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { composedMessage, message, previewLanguage, translate } from '../src/i18n';
import {
  MAX_FALLBACK_DETAIL_LENGTH,
  MAX_FALLBACK_TEXT_LENGTH,
  MAX_NOTIFICATIONS,
  MAX_PERSISTED_BYTES,
  NOTICE_AUTO_COLLAPSE_MS,
  NOTIFICATIONS_MUTED_STORAGE_KEY,
  NOTIFICATIONS_STORAGE_KEY,
  readPersistedNotifications,
  readPersistedNotificationsMuted,
  recordNotification,
  resolveNotificationText,
  serializePersistedNotifications,
  writePersistedNotifications,
  writePersistedNotificationsMuted,
} from '../src/app/notifications';
import { initialDomains, reduceWorkbench } from '../src/app/state';
import { workbenchCommands, commandById } from '../src/app/commands';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { NotificationCenter } from '../src/app/NotificationCenter';
import { mockController, mockProjection, mockWorkspace } from './support/workbench-state.mjs';
import { workbenchStyles } from './support/workbench-styles.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async () => () => {},
    onResized: async () => () => {},
    isMaximized: async () => false,
    destroy: vi.fn(),
  }),
}));

let latestController;
let harnessInit = null;
vi.mock('../src/app/useWorkbench', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useWorkbench: () => {
      const real = actual.useWorkbench();
      const initializedRef = React.useRef(false);
      React.useLayoutEffect(() => {
        if (initializedRef.current || !harnessInit) return;
        initializedRef.current = true;
        real.store.patch(harnessInit);
      }, [real.store]);
      latestController = real;
      return real;
    },
  };
});

const { default: App } = await import('../src/app/App');

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
  delete document.documentElement.dataset.reducedMotion;
  latestController = undefined;
  harnessInit = null;
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.reducedMotion;
  latestController = undefined;
  harnessInit = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  previewLanguage('system');
});

function renderStatefulApp({ initialWorkspace = true, initialNotice = null } = {}) {
  harnessInit = {
    ...(initialWorkspace
      ? {
          workspace: mockWorkspace(),
          projection: mockProjection(),
          tabs: [{ kind: 'architecture' }],
          activeDocument: { kind: 'architecture' },
        }
      : {}),
    ...(initialNotice ? { notice: initialNotice } : {}),
  };
  const view = render(React.createElement(App));
  return { view, getCtrl: () => latestController };
}

describe('Notification state, persistence, deduplication & bilingual resolution', () => {
  test('reduceWorkbench single-chokepoint records new notices, ignores same-reference re-patches, and preserves history on notice: null', () => {
    let domains = initialDomains();
    const first = { tone: 'success', text: message('workflow.save.saved', { count: 1 }) };
    domains = reduceWorkbench(domains, { notice: first });
    expect(domains.shell.notifications).toHaveLength(1);
    expect(domains.shell.notifications[0].tone).toBe('success');
    expect(domains.shell.notifications[0].read).toBe(true);
    expect(domains.shell.activeNoticeId).toBe(domains.shell.notifications[0].id);
    expect(domains.shell.activeNoticeSeq).toBe(1);

    // Same reference re-patch does not duplicate or bump count
    domains = reduceWorkbench(domains, { notice: first, busy: null });
    expect(domains.shell.notifications).toHaveLength(1);
    expect(domains.shell.notifications[0].count).toBe(1);
    expect(domains.shell.activeNoticeSeq).toBe(1);

    // Error notice records as unread
    const err = { tone: 'error', text: 'BUILD_FAILED: linker error', detail: 'undefined ref' };
    domains = reduceWorkbench(domains, { notice: err });
    expect(domains.shell.notifications).toHaveLength(2);
    expect(domains.shell.notifications[0].tone).toBe('error');
    expect(domains.shell.notifications[0].read).toBe(false);

    // Clearing floating toast with notice: null never deletes history or changes read flags
    domains = reduceWorkbench(domains, { notice: null });
    expect(domains.shell.notice).toBeNull();
    expect(domains.shell.activeNoticeId).toBeNull();
    expect(domains.shell.notifications).toHaveLength(2);
    expect(domains.shell.notifications[0].read).toBe(false);
  });

  test('consecutive duplicates merge with count cap and seq bump, while non-consecutive repeats stay distinct', () => {
    let shell = { notifications: [], activeNoticeSeq: 0 };
    const noChanges = () => ({ tone: 'info', text: message('workflow.save.noChanges') });
    for (let i = 0; i < 3; i++) {
      shell = recordNotification(shell, noChanges(), 1_700_000_000_000 + i * 1000);
    }
    expect(shell.notifications).toHaveLength(1);
    expect(shell.notifications[0].count).toBe(3);
    expect(shell.activeNoticeSeq).toBe(3);

    // Non-consecutive sequence: A -> B -> A retains 3 distinct timeline items
    let timeline = { notifications: [], activeNoticeSeq: 0 };
    timeline = recordNotification(
      timeline,
      { tone: 'success', text: 'Saved project' },
      1_700_000_001_000,
    );
    timeline = recordNotification(
      timeline,
      { tone: 'error', text: 'Build failed' },
      1_700_000_002_000,
    );
    timeline = recordNotification(
      timeline,
      { tone: 'success', text: 'Saved project' },
      1_700_000_003_000,
    );
    expect(timeline.notifications).toHaveLength(3);
    expect(timeline.notifications.map((n) => `${n.tone}:${n.fallbackText}:${n.count}`)).toEqual([
      'success:Saved project:1',
      'error:Build failed:1',
      'success:Saved project:1',
    ]);
  });

  test('bounded ring buffer caps at 60 items, enforces field/byte limits, and recovers cleanly from corrupt localStorage', () => {
    let shell = { notifications: [], activeNoticeSeq: 0 };
    for (let i = 1; i <= 75; i++) {
      shell = recordNotification(
        shell,
        {
          tone: i % 5 === 0 ? 'error' : 'info',
          text: `Notification #${i} ` + 'x'.repeat(2500),
          detail: `Stderr #${i}\n` + 'y'.repeat(5000),
        },
        1_700_000_000_000 + i * 1000,
      );
    }
    expect(shell.notifications).toHaveLength(MAX_NOTIFICATIONS);
    expect(shell.notifications[0].fallbackText).toContain('Notification #75');
    expect(shell.notifications.at(-1).fallbackText).toContain('Notification #16');

    const encoded = serializePersistedNotifications(shell.notifications);
    expect(new TextEncoder().encode(encoded).length).toBeLessThanOrEqual(MAX_PERSISTED_BYTES);

    writePersistedNotifications(shell.notifications);
    const restored = readPersistedNotifications();
    expect(restored.length).toBeGreaterThan(0);
    expect(restored.length).toBeLessThanOrEqual(MAX_NOTIFICATIONS);
    expect(restored[0].fallbackText.length).toBeLessThanOrEqual(MAX_FALLBACK_TEXT_LENGTH);
    expect(restored[0].fallbackDetail.length).toBeLessThanOrEqual(MAX_FALLBACK_DETAIL_LENGTH);

    // Corrupt JSON and wrong version fall back safely to []
    localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, '{not valid json');
    expect(readPersistedNotifications()).toEqual([]);
    localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify({ version: 99, items: [] }));
    expect(readPersistedNotifications()).toEqual([]);

    // Mixed valid + bad records skips bad entries without dropping valid ones
    localStorage.setItem(
      NOTIFICATIONS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        items: [
          {
            id: 'ok-1',
            tone: 'warning',
            fallbackText: 'Valid warning',
            count: 2,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_001_000,
            read: false,
          },
          {
            id: 'bad-tone',
            tone: 'critical',
            fallbackText: 'Nope',
            count: 1,
            createdAt: 1,
            updatedAt: 1,
            read: false,
          },
          {
            id: 'bad-read',
            tone: 'info',
            fallbackText: 'Missing read',
            count: 1,
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: 'ok-1',
            tone: 'error',
            fallbackText: 'Duplicate id skipped',
            count: 1,
            createdAt: 2,
            updatedAt: 2,
            read: false,
          },
        ],
      }),
    );
    const partial = readPersistedNotifications();
    expect(partial).toHaveLength(1);
    expect(partial[0].id).toBe('ok-1');
    expect(partial[0].count).toBe(2);

    // Muted persistence
    expect(readPersistedNotificationsMuted()).toBe(false);
    writePersistedNotificationsMuted(true);
    expect(localStorage.getItem(NOTIFICATIONS_MUTED_STORAGE_KEY)).toBe('true');
    expect(readPersistedNotificationsMuted()).toBe(true);
  });

  test('structured Text AST live re-translates across zh-CN <-> en and gracefully falls back for unknown legacy keys', () => {
    previewLanguage('zh-CN');
    const structured = composedMessage(
      'shell.delivery.generated',
      {},
      { count: 4, directory: '/tmp/out' },
    );
    const shell = recordNotification(
      { notifications: [], activeNoticeSeq: 0 },
      { tone: 'success', text: structured },
      1_700_000_000_000,
    );
    const item = shell.notifications[0];
    expect(resolveNotificationText(item.textSource, item.fallbackText)).toBe(
      translate('shell.delivery.generated', { count: 4, directory: '/tmp/out' }),
    );

    previewLanguage('en');
    expect(resolveNotificationText(item.textSource, item.fallbackText)).toBe(
      translate('shell.delivery.generated', { count: 4, directory: '/tmp/out' }),
    );

    // Unknown future/legacy key falls back seamlessly to fallbackText without throwing or leaking raw key
    const legacy = resolveNotificationText(
      { key: 'legacy.removed.key', params: {} },
      'Captured fallback snapshot',
    );
    expect(legacy).toBe('Captured fallback snapshot');
  });
});

describe('WorkspaceNoticeToast tiered auto-collapse, anti-hijack timer, and animated exit', () => {
  test('enforces tiered auto-collapse durations (4.5s success/info, 8s warning, 12s error)', () => {
    vi.useFakeTimers();
    for (const [tone, expectedMs] of Object.entries(NOTICE_AUTO_COLLAPSE_MS)) {
      const onCollapse = vi.fn();
      const onDismiss = vi.fn();
      const view = render(
        React.createElement(WorkspaceNoticeToast, {
          notice: { tone, text: `Toast ${tone}` },
          noticeId: `id-${tone}`,
          noticeSeq: 1,
          onCollapse,
          onDismiss,
        }),
      );
      act(() => {
        vi.advanceTimersByTime(expectedMs - 100);
      });
      expect(onCollapse, `${tone} must remain open before ${expectedMs}ms`).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(onCollapse, `${tone} must auto-collapse at ${expectedMs}ms`).toHaveBeenCalledTimes(1);
      expect(onDismiss).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  test('pauses timer on hover, keyboard focus, and expanded details, then resumes with >= 1500ms grace', () => {
    vi.useFakeTimers();
    const onCollapse = vi.fn();
    const onDismiss = vi.fn();
    const view = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'warning',
          text: 'WARN_CODE: Build warning summary',
          detail: 'Full compiler warning stderr line 1\nline 2',
        },
        noticeId: 'warn-1',
        noticeSeq: 1,
        count: 3,
        onCollapse,
        onDismiss,
      }),
    );

    const toast = view.getByTestId('workspace-notice-toast');
    expect(view.getByTestId('notice-toast-count').textContent).toBe('×3');
    expect(view.getByTestId('notice-toast-progress').getAttribute('data-paused')).toBe('false');

    // Advance 7500ms (only 500ms left of 8000ms warning duration), then hover
    act(() => {
      vi.advanceTimersByTime(7500);
    });
    fireEvent.mouseEnter(toast);
    expect(view.getByTestId('notice-toast-progress').getAttribute('data-paused')).toBe('true');

    // Waiting 20s while hovered must NEVER auto-close
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(onCollapse).not.toHaveBeenCalled();

    // Expand details -> even after mouse leaves, expanded details keeps timer frozen indefinitely
    const detailsBtn = within(toast).getByRole('button', {
      name: translate('editor.dialog.details'),
    });
    fireEvent.click(detailsBtn);
    fireEvent.mouseLeave(toast);
    fireEvent.blur(detailsBtn);
    act(() => {
      vi.advanceTimersByTime(60000);
    });
    expect(onCollapse).not.toHaveBeenCalled();

    // Collapse details and move focus outside -> resumes with 1500ms minimum grace (since only 500ms remained)
    fireEvent.click(detailsBtn);
    fireEvent.blur(detailsBtn, { relatedTarget: document.body });
    expect(view.getByTestId('notice-toast-progress').getAttribute('data-paused')).toBe('false');

    act(() => {
      vi.advanceTimersByTime(1400);
    });
    expect(onCollapse).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  test('plays autra-toast-out animation in browser environments and drops to 0ms under reduced-motion', () => {
    const realGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const base = realGetComputedStyle(el, pseudo);
      if (el instanceof HTMLElement && el.classList.contains('notice-toast')) {
        return new Proxy(base, {
          get(target, prop) {
            if (prop === 'animationName') return 'autra-toast-out';
            if (prop === 'animationDuration') return '0.11s';
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      }
      return base;
    });

    const onDismiss = vi.fn();
    const view = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: { tone: 'error', text: 'Animated close test' },
        onDismiss,
      }),
    );
    const toast = view.getByTestId('workspace-notice-toast');
    fireEvent.click(
      within(toast).getByRole('button', { name: translate('editor.dialog.dismiss') }),
    );
    expect(toast.getAttribute('data-state')).toBe('closed');
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      toast.dispatchEvent(new Event('animationend', { bubbles: true }));
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    view.unmount();

    // Reduced motion bypasses animation to 0ms synchronous close
    document.documentElement.dataset.reducedMotion = 'true';
    const onDismissReduced = vi.fn();
    const reducedView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: { tone: 'error', text: 'Reduced close test' },
        onDismiss: onDismissReduced,
      }),
    );
    fireEvent.click(
      within(reducedView.getByTestId('workspace-notice-toast')).getByRole('button', {
        name: translate('editor.dialog.dismiss'),
      }),
    );
    expect(onDismissReduced).toHaveBeenCalledTimes(1);
  });
});

describe('Full App Notification Center integration (counterexamples #1-#8)', () => {
  test('distinguishes collapse (keeps unread) vs dismiss (marks read, keeps history) and auto-marks read on popover close', () => {
    const { view, getCtrl } = renderStatefulApp();

    // 1. Trigger error -> click collapse (⌄) -> toast closes, bell retains unread=1 (error)
    act(() => {
      getCtrl().setNotice({ tone: 'error', text: 'Build error A', detail: 'stderr line A' });
    });
    const bell = view.getByTestId('statusbar-notifications-trigger');
    expect(bell.getAttribute('data-unread-count')).toBe('1');
    expect(bell.getAttribute('data-unread-severity')).toBe('error');

    fireEvent.click(view.getByTestId('notice-toast-collapse'));
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    expect(bell.getAttribute('data-unread-count')).toBe('1');

    // 2. Open notification center via Portal -> mounted on document.body outside .statusbar
    fireEvent.click(bell);
    const popover = view.getByTestId('notification-center-popover');
    expect(popover.closest('.statusbar')).toBeNull();
    expect(
      popover.parentElement?.parentElement === document.body || document.body.contains(popover),
    ).toBe(true);
    expect(within(popover).getAllByTestId('notification-item')).toHaveLength(1);
    expect(within(popover).getByTestId('notification-unread-dot')).toBeTruthy();

    // While popover is open, arriving notice inserts at top WITHOUT double-popping floating toast
    act(() => {
      getCtrl().setNotice({ tone: 'success', text: message('workflow.save.saved', { count: 2 }) });
    });
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    expect(within(popover).getAllByTestId('notification-item')).toHaveLength(2);
    // Filter bar now appears because both alert (error) and non-alert (success) coexist
    expect(within(popover).getByTestId('notifications-filter-bar')).toBeTruthy();
    fireEvent.click(within(popover).getByTestId('notifications-filter-alerts'));
    expect(within(popover).getAllByTestId('notification-item')).toHaveLength(1);
    fireEvent.click(within(popover).getByTestId('notifications-filter-all'));
    expect(within(popover).getAllByTestId('notification-item')).toHaveLength(2);

    // Close popover -> auto-marks viewed unread items read -> bell unread returns to 0, no stale toast pops
    fireEvent.click(within(popover).getByTestId('notifications-close'));
    expect(view.queryByTestId('notification-center-popover')).toBeNull();
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    expect(bell.getAttribute('data-unread-count')).toBe('0');

    // 3. Trigger another error -> click dismiss (×) -> toast closes, unread=0, yet item stays in history
    act(() => {
      getCtrl().setNotice({ tone: 'error', text: 'Build error B', detail: 'stderr line B' });
    });
    expect(bell.getAttribute('data-unread-count')).toBe('1');
    fireEvent.click(
      within(view.getByTestId('workspace-notice-toast')).getByRole('button', {
        name: translate('editor.dialog.dismiss'),
      }),
    );
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    expect(bell.getAttribute('data-unread-count')).toBe('0');

    fireEvent.click(bell);
    const openAgain = view.getByTestId('notification-center-popover');
    expect(within(openAgain).getAllByTestId('notification-item')).toHaveLength(3);
    expect(openAgain.textContent).toContain('Build error B');
  });

  test('enforces DND penetration boundary (silences success/info/warning, keeps warning unread, lets error penetrate, never suppresses Welcome NoticeBanner)', () => {
    const { view, getCtrl } = renderStatefulApp();

    const bell = view.getByTestId('statusbar-notifications-trigger');
    fireEvent.click(bell);
    fireEvent.click(view.getByTestId('notifications-dnd-toggle'));
    fireEvent.click(view.getByTestId('notifications-close'));
    expect(bell.getAttribute('data-muted')).toBe('true');
    expect(localStorage.getItem(NOTIFICATIONS_MUTED_STORAGE_KEY)).toBe('true');

    // success & info under DND -> no toast, 0 unread
    act(() => {
      getCtrl().setNotice({ tone: 'success', text: 'Silent save' });
      getCtrl().setNotice({ tone: 'info', text: 'Silent info' });
    });
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    expect(bell.getAttribute('data-unread-count')).toBe('0');

    // warning under DND -> no toast, archived with read: false -> amber unread=1 on bell
    act(() => {
      getCtrl().setNotice({ tone: 'warning', text: 'Silent warning' });
    });
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    expect(bell.getAttribute('data-unread-count')).toBe('1');
    expect(bell.getAttribute('data-unread-severity')).toBe('warning');

    // Turning DND off must NOT retroactively pop the old muted warning toast
    act(() => {
      getCtrl().setNotificationsMuted(false);
    });
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();

    // Turn DND back on -> error MUST penetrate and pop floating toast
    act(() => {
      getCtrl().setNotificationsMuted(true);
      getCtrl().setNotice({ tone: 'error', text: 'Blocking build error' });
    });
    const errorToast = view.getByTestId('workspace-notice-toast');
    expect(errorToast.getAttribute('data-tone')).toBe('error');
    expect(bell.getAttribute('data-unread-count')).toBe('2');
    expect(bell.getAttribute('data-unread-severity')).toBe('error');
    view.unmount();

    // Welcome screen inline NoticeBanner is NEVER suppressed by DND
    const { view: welcomeView } = renderStatefulApp({
      initialWorkspace: false,
      initialNotice: { tone: 'warning', text: 'Welcome inline form warning' },
    });
    expect(welcomeView.getByText('Welcome inline form warning')).toBeTruthy();
    expect(
      welcomeView.getByTestId('statusbar-notifications-trigger').getAttribute('data-muted'),
    ).toBe('true');
  });

  test('persists history and DND across reload without re-popping old floating toasts, and live re-translates on language switch', () => {
    localStorage.setItem('autra.language', 'zh-CN');
    previewLanguage('zh-CN');
    const { view: firstMount, getCtrl } = renderStatefulApp();
    act(() => {
      getCtrl().setNotificationsMuted(true);
      getCtrl().setNotice({
        tone: 'error',
        text: message('shell.delivery.verifyFailed'),
        detail: 'host verification stderr',
      });
    });
    firstMount.unmount();

    // Simulate reload: fresh mount restores history + DND, but MUST NOT pop old floating toast
    const { view: secondMount } = renderStatefulApp();
    expect(secondMount.queryByTestId('workspace-notice-toast')).toBeNull();
    const bell = secondMount.getByTestId('statusbar-notifications-trigger');
    expect(bell.getAttribute('data-muted')).toBe('true');
    expect(bell.getAttribute('data-unread-count')).toBe('1');

    fireEvent.click(bell);
    const popover = secondMount.getByTestId('notification-center-popover');
    expect(popover.textContent).toContain('主机验证未通过，详见下方日志。');

    // Switch language live zh-CN -> en -> zh-CN -> popover re-translates immediately
    act(() => {
      previewLanguage('en');
    });
    expect(popover.textContent).toContain('Host verification failed; see the log below.');
    act(() => {
      previewLanguage('zh-CN');
    });
    expect(popover.textContent).toContain('主机验证未通过，详见下方日志。');
  });

  test('exposes 3 Ctrl+K notification commands and enforces motion/reduced-motion CSS contracts', () => {
    const emptyBase = mockController({
      notifications: [],
      notificationsMuted: false,
      notificationCenterOpen: false,
    });
    const emptyCommands = workbenchCommands(emptyBase);
    const toggleCmd = commandById({ commands: emptyCommands }, 'notifications-toggle');
    expect(toggleCmd.menu).toBe('view');
    expect(toggleCmd.group).toBe('tool-windows');
    expect(toggleCmd.reason).toBe('');
    toggleCmd.run();
    expect(emptyBase.setNotificationCenterOpen).toHaveBeenCalledWith(true);

    const clearEmptyCmd = commandById({ commands: emptyCommands }, 'notifications-clear');
    expect(clearEmptyCmd.menu).toBeUndefined();
    expect(clearEmptyCmd.reason).toEqual(message('shell.reason.noNotifications'));

    const dndCmd = commandById({ commands: emptyCommands }, 'notifications-toggle-dnd');
    expect(dndCmd.menu).toBeUndefined();
    expect(dndCmd.reason).toBe('');
    dndCmd.run();
    expect(emptyBase.toggleNotificationsMuted).toHaveBeenCalledOnce();

    // With history & DND enabled
    const activeBase = mockController({
      notifications: [
        {
          id: 'n1',
          tone: 'info',
          fallbackText: 'Hello',
          count: 1,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          read: true,
        },
      ],
      notificationsMuted: true,
      notificationCenterOpen: true,
    });
    const activeCommands = workbenchCommands(activeBase);
    expect(commandById({ commands: activeCommands }, 'notifications-clear').reason).toBe('');
    commandById({ commands: activeCommands }, 'notifications-clear').run();
    expect(activeBase.clearNotifications).toHaveBeenCalledOnce();
    expect(commandById({ commands: activeCommands }, 'notifications-toggle').label).toEqual(
      message('shell.command.notificationsClose'),
    );
    expect(commandById({ commands: activeCommands }, 'notifications-toggle-dnd').label).toEqual(
      message('action.disableNotificationsDnd'),
    );

    // CSS contracts: overlay animation, toast exit, reduced motion dual-track, zero statusbar border-top
    const styles = workbenchStyles();
    expect(styles).toMatch(/@keyframes autra-toast-out/);
    expect(styles).toMatch(
      /\.notice-toast-stack\s*\{[\s\S]*position:\s*relative;[\s\S]*flex:\s*none;/,
    );
    expect(styles).toMatch(
      /\.notice-toast\s*\{[\s\S]*position:\s*relative;[\s\S]*width:\s*100%;[\s\S]*border:\s*1px solid/,
    );
    expect(styles).not.toMatch(/\.notice-toast-stack\s*\{[^}]*position:\s*fixed/);
    expect(styles).not.toMatch(/\.notice-toast\s*\{[^}]*position:\s*fixed/);
    expect(styles).toMatch(
      /\.notification-center-popover\[data-state='open'\]\s*\{[\s\S]*autra-overlay-in/,
    );
    expect(styles).toMatch(
      /\.notification-center-popover\[data-state='closed'\]\s*\{[\s\S]*autra-overlay-out/,
    );
    expect(styles).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.notification-center-popover[\s\S]*\.notice-toast-progress\s*\{[\s\S]*display:\s*none\s*!important;/,
    );
    expect(styles).toMatch(
      /:root\[data-reduced-motion='true'\]\s+\.notification-center-popover[\s\S]*:root\[data-reduced-motion='true'\]\s+\.notice-toast-progress\s*\{[\s\S]*display:\s*none\s*!important;/,
    );
  });

  test('NotificationCenter supports single-item removal, clear all, and action jump callbacks', () => {
    const onRemove = vi.fn();
    const onClearAll = vi.fn();
    const onOpenProblems = vi.fn();
    const onOpenLog = vi.fn();
    const onOpenChange = vi.fn();
    const items = [
      {
        id: 'err-1',
        tone: 'error',
        fallbackText: 'Compile error',
        fallbackDetail: 'main.c:12: error',
        count: 120,
        createdAt: Date.now() - 120_000,
        updatedAt: Date.now() - 120_000,
        read: false,
      },
    ];
    const view = render(
      React.createElement(NotificationCenter, {
        items,
        open: true,
        muted: false,
        hasWorkspace: true,
        hasProblems: true,
        activeRejectionId: null,
        onOpenChange,
        onToggleMuted: vi.fn(),
        onMarkRead: vi.fn(),
        onMarkAllRead: vi.fn(),
        onRemove,
        onClearAll,
        onOpenProblems,
        onOpenLog,
        onOpenRejectionDetails: vi.fn(),
      }),
    );

    const popover = view.getByTestId('notification-center-popover');
    // Count capped at ×99+
    expect(within(popover).getByTestId('notification-item-count').textContent).toBe('×99+');
    // Filter bar hidden when only alert items exist
    expect(within(popover).queryByTestId('notifications-filter-bar')).toBeNull();
    // Visually-hidden status announces localized tone title + unread status for screen readers
    expect(popover.querySelector('.notification-item-lead .visually-hidden')?.textContent).toBe(
      `${translate('shell.toast.titleError')} · ${translate('shell.notifications.unreadStatus')}`,
    );

    fireEvent.click(
      within(popover).getByRole('button', { name: translate('shell.toast.openProblems') }),
    );
    expect(onOpenProblems).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);

    fireEvent.click(
      within(popover).getByRole('button', { name: translate('shell.toast.openLog') }),
    );
    expect(onOpenLog).toHaveBeenCalledOnce();

    fireEvent.click(within(popover).getByTestId('notification-item-remove'));
    expect(onRemove).toHaveBeenCalledWith('err-1');

    fireEvent.click(within(popover).getByTestId('notifications-clear-all'));
    expect(onClearAll).toHaveBeenCalledOnce();
  });

  test('skips out-of-range Date timestamps like 1e20 in localStorage and avoids false merging when details share a >200-char prefix', () => {
    localStorage.setItem(
      NOTIFICATIONS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        items: [
          {
            id: 'oob-updated',
            tone: 'error',
            fallbackText: 'Out of range updatedAt',
            count: 1,
            createdAt: 1_700_000_000_000,
            updatedAt: 1e20,
            read: false,
          },
          {
            id: 'oob-created',
            tone: 'warning',
            fallbackText: 'Out of range createdAt',
            count: 1,
            createdAt: 1e20,
            updatedAt: 1_700_000_000_000,
            read: false,
          },
          {
            id: 'valid-ts',
            tone: 'info',
            fallbackText: 'Valid timestamp entry',
            count: 1,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
            read: true,
          },
        ],
      }),
    );
    const restored = readPersistedNotifications();
    expect(restored.map((item) => item.id)).toEqual(['valid-ts']);

    // Rendering restored items in NotificationCenter never throws RangeError
    const view = render(
      React.createElement(NotificationCenter, {
        items: restored,
        open: true,
        muted: false,
        hasWorkspace: true,
        hasProblems: false,
        activeRejectionId: null,
        onOpenChange: vi.fn(),
        onToggleMuted: vi.fn(),
        onMarkRead: vi.fn(),
        onMarkAllRead: vi.fn(),
        onRemove: vi.fn(),
        onClearAll: vi.fn(),
        onOpenProblems: vi.fn(),
        onOpenLog: vi.fn(),
        onOpenRejectionDetails: vi.fn(),
      }),
    );
    expect(view.getByTestId('notification-center-popover').textContent).toContain(
      'Valid timestamp entry',
    );
    view.unmount();

    // Two distinct failures sharing a >220-char prefix must remain separate entries
    const sharedPrefix = 'DIAG_PREFIX_'.repeat(20); // 240 chars > 200
    let shell = { notifications: [], activeNoticeSeq: 0 };
    shell = recordNotification(
      shell,
      {
        tone: 'error',
        text: 'Validation failed',
        detail: `${sharedPrefix} /Configuration/Com/PduA invalid period`,
      },
      1_700_000_001_000,
    );
    shell = recordNotification(
      shell,
      {
        tone: 'error',
        text: 'Validation failed',
        detail: `${sharedPrefix} /Configuration/Com/PduB missing signal`,
      },
      1_700_000_002_000,
    );
    expect(shell.notifications).toHaveLength(2);
    expect(shell.notifications.map((n) => n.count)).toEqual([1, 1]);
  });

  test('refreshes relative timestamps immediately when opened programmatically (Ctrl+K / View menu)', () => {
    vi.useFakeTimers();
    const baseTime = new Date('2026-12-10T10:00:00Z').getTime();
    vi.setSystemTime(baseTime);

    const items = [
      {
        id: 't-1',
        tone: 'info',
        fallbackText: 'Timestamp test notice',
        count: 1,
        createdAt: baseTime,
        updatedAt: baseTime,
        read: true,
      },
    ];
    const props = {
      items,
      open: false,
      muted: false,
      hasWorkspace: true,
      hasProblems: false,
      activeRejectionId: null,
      onOpenChange: vi.fn(),
      onToggleMuted: vi.fn(),
      onMarkRead: vi.fn(),
      onMarkAllRead: vi.fn(),
      onRemove: vi.fn(),
      onClearAll: vi.fn(),
      onOpenProblems: vi.fn(),
      onOpenLog: vi.fn(),
      onOpenRejectionDetails: vi.fn(),
    };
    const view = render(React.createElement(NotificationCenter, props));

    // Advance clock 3 minutes while closed, then open via prop (simulating Ctrl+K or View menu)
    vi.setSystemTime(baseTime + 180_000);
    view.rerender(React.createElement(NotificationCenter, { ...props, open: true }));
    act(() => {
      vi.advanceTimersByTime(0);
    });
    const popover = view.getByTestId('notification-center-popover');
    expect(popover.querySelector('.notification-item-time')?.textContent).toBe(
      translate('shell.notifications.minutesAgo', { minutes: 3 }),
    );
    expect(popover.querySelector('.notification-item-lead .visually-hidden')?.textContent).toBe(
      translate('shell.toast.titleInfo'),
    );
  });

  test('binds rejection details action strictly to the active rejection notification and hides it on older rejected items when newer is deleted', () => {
    const { view, getCtrl } = renderStatefulApp();
    const mockRejection = {
      action: 'apply',
      summary: 'Rejected change',
      diagnostics: [],
    };

    // Record rejected notification A, then rejected notification B
    act(() => {
      getCtrl().store.patch({
        rejection: mockRejection,
        notice: { tone: 'error', text: 'Rejected change A', rejected: true },
      });
    });
    act(() => {
      getCtrl().store.patch({
        rejection: mockRejection,
        notice: { tone: 'error', text: 'Rejected change B', rejected: true },
      });
    });

    fireEvent.click(view.getByTestId('statusbar-notifications-trigger'));
    const popover = view.getByTestId('notification-center-popover');
    const itemsBefore = within(popover).getAllByTestId('notification-item');
    expect(itemsBefore).toHaveLength(2);
    // Only B (newest, index 0) shows "查看详情"; older A (index 1) must NOT show it
    expect(
      within(itemsBefore[0]).queryByRole('button', { name: translate('action.viewDetails') }),
    ).not.toBeNull();
    expect(
      within(itemsBefore[1]).queryByRole('button', { name: translate('action.viewDetails') }),
    ).toBeNull();

    // Deleting B clears rejectionNoticeId so A still must NOT gain "查看详情" pointing to B's rejection
    fireEvent.click(within(itemsBefore[0]).getByTestId('notification-item-remove'));
    const itemsAfter = within(popover).getAllByTestId('notification-item');
    expect(itemsAfter).toHaveLength(1);
    expect(itemsAfter[0].textContent).toContain('Rejected change A');
    expect(
      within(itemsAfter[0]).queryByRole('button', { name: translate('action.viewDetails') }),
    ).toBeNull();
  });

  test('decouples activeNoticeId from inline project-entry NoticeBanner so closing Notification Center or toggling DND never re-pops floating toasts after switching views', () => {
    const { view, getCtrl } = renderStatefulApp();

    // 1. Switch to project-entry (startSurface) with an active warning notice (inline NoticeBanner visible)
    act(() => {
      getCtrl().store.patch({
        activeDocument: { kind: 'project-entry' },
        notice: { tone: 'warning', text: 'Project entry inline warning' },
      });
    });
    expect(view.getByText('Project entry inline warning')).toBeTruthy();
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();

    // Open and close Notification Center while on project-entry:
    // inline NoticeBanner must stay visible (c.notice preserved), while activeNoticeId is cleared!
    fireEvent.click(view.getByTestId('statusbar-notifications-trigger'));
    fireEvent.click(view.getByTestId('notifications-close'));
    expect(view.getByText('Project entry inline warning')).toBeTruthy();
    expect(getCtrl().activeNoticeId).toBeNull();

    // Switching away from project-entry to architecture must NOT retroactively pop the floating toast
    act(() => {
      getCtrl().store.patch({ activeDocument: { kind: 'architecture' } });
    });
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();

    // 2. Notice recorded while Notification Center is open sets activeNoticeId: null directly
    fireEvent.click(view.getByTestId('statusbar-notifications-trigger'));
    act(() => {
      getCtrl().setNotice({ tone: 'error', text: 'Arrived while center open' });
    });
    expect(getCtrl().activeNoticeId).toBeNull();
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
    fireEvent.click(view.getByTestId('notifications-close'));
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();

    // 3. On project-entry, toggling DND keeps inline NoticeBanner while clearing activeNoticeId
    act(() => {
      getCtrl().store.patch({
        activeDocument: { kind: 'project-entry' },
        notice: { tone: 'info', text: 'Inline info before DND' },
      });
    });
    expect(view.getByText('Inline info before DND')).toBeTruthy();
    act(() => {
      getCtrl().toggleNotificationsMuted();
    });
    expect(view.getByText('Inline info before DND')).toBeTruthy();
    expect(getCtrl().activeNoticeId).toBeNull();
    act(() => {
      getCtrl().toggleNotificationsMuted();
      getCtrl().store.patch({ activeDocument: { kind: 'architecture' } });
    });
    expect(view.queryByTestId('workspace-notice-toast')).toBeNull();
  });
});
