// @vitest-environment jsdom
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppErrorBoundary } from '../src/app/AppErrorBoundary';
import { i18n, previewLanguage, translate } from '../src/i18n';
import { findInternalCopyViolations } from './copy-guardrails.mjs';

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  previewLanguage('system');
});

function CrashingChild({ shouldThrow, message }) {
  if (shouldThrow) {
    throw new Error(message);
  }
  return React.createElement('div', { 'data-testid': 'healthy-workbench' }, 'Healthy Workbench');
}

function ThrowRawChild({ throwValue }) {
  if (throwValue !== undefined) {
    throw throwValue;
  }
  return React.createElement('div', { 'data-testid': 'healthy-workbench' }, 'Healthy Workbench');
}

describe('AppErrorBoundary', () => {
  test.each(['zh-CN', 'en'])(
    '%s: document-stage boundary catches errors, labels primary action back-to-architecture, supports disclosure & copy, and reloads directly when clean',
    async (language) => {
      previewLanguage(language);
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      const onReload = vi.fn();

      function Harness() {
        const [broken, setBroken] = useState(true);
        return React.createElement(
          AppErrorBoundary,
          {
            variant: 'panel',
            hasUnsavedChanges: false,
            onReset: () => setBroken(false),
            onReload,
          },
          React.createElement(CrashingChild, {
            shouldThrow: broken,
            message: 'Missing localization key: zh-CN:editor.comm.gw.ownerLabel.canTp',
          }),
        );
      }

      const view = render(React.createElement(Harness));

      // Root container is never empty and renders the accessible alert recovery surface.
      expect(view.container.innerHTML.trim().length).toBeGreaterThan(0);
      const boundary = view.getByTestId('app-error-boundary');
      expect(boundary.getAttribute('role')).toBe('alert');
      expect(boundary.textContent).toContain(translate('shell.errorBoundary.title'));
      expect(boundary.textContent).toContain(translate('shell.errorBoundary.panelSummary'));
      expect(boundary.textContent).not.toContain('安全拦截');
      expect(view.getByTestId('error-boundary-return-btn').textContent).toContain(
        translate('shell.errorBoundary.backToArchitecture'),
      );

      // Check all product copy outside raw stack-trace <pre> frames against vocabulary guardrails.
      const uiCopyOnly = boundary.cloneNode(true);
      uiCopyOnly.querySelectorAll('pre').forEach((node) => node.remove());
      expect(findInternalCopyViolations(uiCopyOnly.textContent ?? '')).toEqual([]);
      expect(uiCopyOnly.textContent).not.toMatch(/React|后端|后台|项目|真实|\bbackend\b/i);

      // Technical summary is collapsed by default and reveals the error message when toggled.
      const disclosure = view.getByTestId('error-boundary-details');
      const toggleBtn = within(disclosure).getByRole('button', {
        name: translate('shell.errorBoundary.detailsTitle'),
      });
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggleBtn);
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
      expect(view.getByTestId('error-boundary-message').textContent).toContain(
        'Missing localization key: zh-CN:editor.comm.gw.ownerLabel.canTp',
      );

      // Copy diagnostics writes structured details and displays confirmation.
      const copyBtn = view.getByTestId('error-boundary-copy-btn');
      await act(async () => {
        fireEvent.click(copyBtn);
      });
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(copyBtn.textContent).toContain(translate('shell.errorBoundary.copied'));
      });
      const copiedPayload = writeText.mock.calls[0][0];
      expect(copiedPayload).toContain('Missing localization key');
      expect(copiedPayload).toContain('Autra Interface Error Diagnostics');

      // Explicitly clean workspace reloads directly without redundant confirmation.
      fireEvent.click(view.getByTestId('error-boundary-reload-btn'));
      expect(onReload).toHaveBeenCalledTimes(1);

      // Primary action resets boundary and restores healthy child rendering.
      fireEvent.click(view.getByTestId('error-boundary-return-btn'));
      expect(view.queryByTestId('app-error-boundary')).toBeNull();
      expect(view.getByTestId('healthy-workbench').textContent).toBe('Healthy Workbench');
      expect(consoleErrorSpy).toHaveBeenCalled();
    },
  );

  test.each([
    ['Object.create(null)', () => Object.create(null)],
    ['Error with non-string numeric message', () => Object.assign(new Error('x'), { message: 42 })],
    [
      'Error with throwing stack getter',
      () => {
        const err = new Error('hostile-stack');
        Object.defineProperty(err, 'stack', {
          get() {
            throw new Error('stack getter exploded');
          },
        });
        return err;
      },
    ],
  ])(
    'P1-1: never crashes a second time without an outer boundary when child throws %s',
    async (_label, buildError) => {
      previewLanguage('zh-CN');
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      const onReload = vi.fn();

      const view = render(
        React.createElement(
          AppErrorBoundary,
          { onReload },
          React.createElement(ThrowRawChild, { throwValue: buildError() }),
        ),
      );

      const alert = view.getByRole('alert');
      expect(alert).toBeTruthy();
      expect(view.getByTestId('error-boundary-return-btn').textContent).toContain(
        translate('shell.errorBoundary.retry'),
      );

      // Copy works safely using the pre-extracted immutable snapshot.
      await act(async () => {
        fireEvent.click(view.getByTestId('error-boundary-copy-btn'));
      });
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(1);
      });

      // Reload confirmation flow still works cleanly.
      fireEvent.click(view.getByTestId('error-boundary-reload-btn'));
      expect(view.getByTestId('error-boundary-reload-confirm')).toBeTruthy();
      fireEvent.click(view.getByTestId('error-boundary-reload-confirm-btn'));
      expect(onReload).toHaveBeenCalledTimes(1);
    },
  );

  test('P1-2: root boundary without onReset retries persistent failures safely while keeping copy and reload available', async () => {
    previewLanguage('zh-CN');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onReload = vi.fn();

    const view = render(
      React.createElement(
        AppErrorBoundary,
        { onReload },
        React.createElement(CrashingChild, { shouldThrow: true, message: 'Persistent fault' }),
      ),
    );

    const retryBtn = view.getByTestId('error-boundary-return-btn');
    expect(retryBtn.textContent).toContain(translate('shell.errorBoundary.retry'));
    expect(view.getByTestId('app-error-boundary').textContent).not.toContain('安全拦截');

    // Clicking Retry when the child continues to throw returns cleanly to the intact error panel.
    fireEvent.click(retryBtn);
    expect(view.getByRole('alert')).toBeTruthy();
    expect(view.getByTestId('error-boundary-copy-btn')).toBeTruthy();
    expect(view.getByTestId('error-boundary-reload-btn')).toBeTruthy();

    await act(async () => {
      fireEvent.click(view.getByTestId('error-boundary-copy-btn'));
    });
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    fireEvent.click(view.getByTestId('error-boundary-reload-btn'));
    fireEvent.click(view.getByTestId('error-boundary-reload-confirm-btn'));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['dirty (true)', true],
    ['unknown (undefined)', undefined],
  ])(
    'P1-2: reload guard when unsaved state is %s cancels with 0 reload calls and confirms with exactly 1 call',
    (_label, hasUnsavedChanges) => {
      previewLanguage('zh-CN');
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const onReload = vi.fn();

      const view = render(
        React.createElement(
          AppErrorBoundary,
          { hasUnsavedChanges, onReload },
          React.createElement(CrashingChild, { shouldThrow: true, message: 'Crash' }),
        ),
      );

      // Clicking reload does NOT invoke onReload immediately.
      fireEvent.click(view.getByTestId('error-boundary-reload-btn'));
      expect(onReload).toHaveBeenCalledTimes(0);
      const confirmBanner = view.getByTestId('error-boundary-reload-confirm');
      expect(confirmBanner.textContent).toContain(translate('shell.errorBoundary.reloadWarning'));

      // Cancelling dismisses confirmation with 0 reload calls.
      fireEvent.click(view.getByTestId('error-boundary-reload-cancel-btn'));
      expect(view.queryByTestId('error-boundary-reload-confirm')).toBeNull();
      expect(onReload).toHaveBeenCalledTimes(0);

      // Confirming invokes onReload exactly once.
      fireEvent.click(view.getByTestId('error-boundary-reload-btn'));
      fireEvent.click(view.getByTestId('error-boundary-reload-confirm-btn'));
      expect(onReload).toHaveBeenCalledTimes(1);
    },
  );

  test('P1-2: document-stage back-to-architecture preserves applied unsaved edits in workbench state', () => {
    previewLanguage('zh-CN');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    function DocumentStageHarness() {
      const [activeDoc, setActiveDoc] = useState('communication');
      const [unsavedAppliedEdits] = useState(['CanIfRxPduCanId=0x321']);
      const [workspaceDirty] = useState(true);

      return React.createElement(
        'div',
        null,
        React.createElement(
          'div',
          { 'data-testid': 'workspace-state' },
          `${activeDoc}|dirty=${workspaceDirty}|edits=${unsavedAppliedEdits.join(',')}`,
        ),
        React.createElement(
          AppErrorBoundary,
          {
            variant: 'panel',
            resetKey: activeDoc,
            hasUnsavedChanges: workspaceDirty,
            onReset: () => setActiveDoc('architecture'),
          },
          activeDoc === 'communication'
            ? React.createElement(CrashingChild, {
                shouldThrow: true,
                message: 'Gateway dialog fault',
              })
            : React.createElement(
                'div',
                { 'data-testid': 'architecture-view' },
                `Architecture (${unsavedAppliedEdits[0]})`,
              ),
        ),
      );
    }

    const view = render(React.createElement(DocumentStageHarness));
    const backBtn = view.getByTestId('error-boundary-return-btn');
    expect(backBtn.textContent).toContain(translate('shell.errorBoundary.backToArchitecture'));

    fireEvent.click(backBtn);
    expect(view.queryByTestId('app-error-boundary')).toBeNull();
    expect(view.getByTestId('architecture-view').textContent).toContain('CanIfRxPduCanId=0x321');
    expect(view.getByTestId('workspace-state').textContent).toBe(
      'architecture|dirty=true|edits=CanIfRxPduCanId=0x321',
    );
  });

  test.each([
    ['zh-CN', false],
    ['zh-CN', true],
    ['en', false],
    ['en', true],
  ])(
    'P2-1 (%s, preExpanded=%s): copy failure auto-expands diagnostic summary and shows accurate manual-copy guidance',
    async (language, preExpanded) => {
      previewLanguage(language);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn().mockRejectedValue(new Error('Clipboard blocked')) },
      });

      const view = render(
        React.createElement(
          AppErrorBoundary,
          null,
          React.createElement(CrashingChild, { shouldThrow: true, message: 'Unexpected crash' }),
        ),
      );

      const disclosure = view.getByTestId('error-boundary-details');
      const toggleBtn = within(disclosure).getByRole('button', {
        name: translate('shell.errorBoundary.detailsTitle'),
      });
      if (preExpanded) {
        fireEvent.click(toggleBtn);
        expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
      } else {
        expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
      }

      await act(async () => {
        fireEvent.click(view.getByTestId('error-boundary-copy-btn'));
      });
      await waitFor(() => {
        expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
        const status = view.getByTestId('error-boundary-copy-status');
        expect(status.textContent).toBe(translate('shell.errorBoundary.copyFailed'));
        expect(status.className).toContain('is-error');
      });
    },
  );

  test('P1-1: throwing navigator.clipboard getter or synchronous writeText throw degrades cleanly to copy-failed state', () => {
    previewLanguage('zh-CN');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      get() {
        throw new Error('SecurityError: clipboard denied');
      },
    });

    const view = render(
      React.createElement(
        AppErrorBoundary,
        null,
        React.createElement(CrashingChild, { shouldThrow: true, message: 'Crash' }),
      ),
    );

    fireEvent.click(view.getByTestId('error-boundary-copy-btn'));
    expect(view.getByTestId('error-boundary-copy-status').textContent).toBe(
      translate('shell.errorBoundary.copyFailed'),
    );
    const toggleBtn = within(view.getByTestId('error-boundary-details')).getByRole('button', {
      name: translate('shell.errorBoundary.detailsTitle'),
    });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
  });

  test('panel variant resets automatically when resetKey changes', () => {
    previewLanguage('en');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const view = render(
      React.createElement(
        AppErrorBoundary,
        { variant: 'panel', resetKey: 'communication' },
        React.createElement(CrashingChild, { shouldThrow: true, message: 'Tab crash' }),
      ),
    );
    expect(view.getByTestId('app-error-boundary').getAttribute('data-variant')).toBe('panel');

    view.rerender(
      React.createElement(
        AppErrorBoundary,
        { variant: 'panel', resetKey: 'architecture' },
        React.createElement(CrashingChild, { shouldThrow: false, message: '' }),
      ),
    );
    expect(view.queryByTestId('app-error-boundary')).toBeNull();
    expect(view.getByTestId('healthy-workbench')).toBeTruthy();
  });

  test('falls back safely when i18n lookup fails during error boundary rendering', () => {
    previewLanguage('zh-CN');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(i18n, 'exists').mockImplementation(() => {
      throw new Error('i18n unavailable');
    });

    const view = render(
      React.createElement(
        AppErrorBoundary,
        null,
        React.createElement(CrashingChild, { shouldThrow: true, message: 'Boom' }),
      ),
    );
    const boundary = view.getByTestId('app-error-boundary');
    expect(boundary.textContent).toContain('当前视图未能正常显示');
    expect(boundary.textContent).toContain('重试');
    expect(boundary.textContent).toContain('复制诊断信息');
    expect(boundary.textContent).toContain('重新加载界面');
    expect(boundary.textContent).not.toContain('安全拦截');
  });
});
