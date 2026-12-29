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

describe('AppErrorBoundary', () => {
  test.each(['zh-CN', 'en'])(
    '%s: catches render exceptions without emptying root, supports diagnostics disclosure, clipboard copy, and workbench recovery',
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
      expect(boundary.textContent).toContain(translate('shell.errorBoundary.summary'));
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

      // Reload action triggers provided reload handler cleanly.
      fireEvent.click(view.getByTestId('error-boundary-reload-btn'));
      expect(onReload).toHaveBeenCalledTimes(1);

      // Return to workbench resets boundary and restores healthy child rendering.
      fireEvent.click(view.getByTestId('error-boundary-return-btn'));
      expect(view.queryByTestId('app-error-boundary')).toBeNull();
      expect(view.getByTestId('healthy-workbench').textContent).toBe('Healthy Workbench');
      expect(consoleErrorSpy).toHaveBeenCalled();
    },
  );

  test('reports clipboard failure inline without throwing secondary errors', async () => {
    previewLanguage('zh-CN');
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

    await act(async () => {
      fireEvent.click(view.getByTestId('error-boundary-copy-btn'));
    });
    await waitFor(() => {
      const status = view.getByTestId('error-boundary-copy-status');
      expect(status.textContent).toBe(translate('shell.errorBoundary.copyFailed'));
      expect(status.className).toContain('is-error');
    });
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
    expect(boundary.textContent).toContain('返回工作台');
    expect(boundary.textContent).toContain('复制诊断信息');
    expect(boundary.textContent).toContain('重新加载界面');
  });
});
