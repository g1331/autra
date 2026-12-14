// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import {
  applyUiZoom,
  canResetZoom,
  canZoomIn,
  canZoomOut,
  DEFAULT_UI_ZOOM_PERCENT,
  matchUiZoomShortcut,
  MAX_UI_ZOOM_PERCENT,
  MIN_UI_ZOOM_PERCENT,
  readPersistedUiZoom,
  sanitizeUiZoomPercent,
  stepUiZoomPercent,
  UI_ZOOM_PRESETS,
  UI_ZOOM_STORAGE_KEY,
  writePersistedUiZoom,
} from '../src/app/uiZoom';
import { previewLanguage, translate } from '../src/i18n';
import { mockCapabilities } from './support/workbench-state.mjs';
import { chooseSelectOption } from './support/select.mjs';

const nativeMock = vi.hoisted(() => ({
  isTauri: true,
  invoke: vi.fn(),
  open: vi.fn(),
  setZoom: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => nativeMock.isTauri,
  invoke: nativeMock.invoke,
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    setZoom: nativeMock.setZoom,
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: nativeMock.open, confirm: vi.fn() }));

const { default: App } = await import('../src/app/App');

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeEach(() => {
  nativeMock.isTauri = true;
  nativeMock.invoke.mockReset();
  nativeMock.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return mockCapabilities({ language: 'zh-CN' });
    if (command === 'take_pending_external_open') return null;
    return null;
  });
  nativeMock.setZoom.mockReset();
  nativeMock.setZoom.mockResolvedValue(undefined);
  localStorage.clear();
  delete document.documentElement.dataset.uiZoom;
  delete document.documentElement.dataset.uiZoomMode;
  document.documentElement.style.zoom = '';
  document.documentElement.style.removeProperty('--ui-zoom-scale');
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.uiZoom;
  delete document.documentElement.dataset.uiZoomMode;
  document.documentElement.style.zoom = '';
  document.documentElement.style.removeProperty('--ui-zoom-scale');
  previewLanguage('system');
});

function openMenu(view, menu) {
  const trigger = within(view.getByRole('menubar')).getByRole('menuitem', {
    name: translate(`shell.menu.${menu}`),
  });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return within(view.getByRole('menu'));
}

test('preset stops, stepping, min/max clamping, and corrupt localStorage fallback to 100%', () => {
  expect(UI_ZOOM_PRESETS).toEqual([80, 90, 100, 110, 125, 135, 150, 175]);
  expect(DEFAULT_UI_ZOOM_PERCENT).toBe(100);
  expect(MIN_UI_ZOOM_PERCENT).toBe(80);
  expect(MAX_UI_ZOOM_PERCENT).toBe(175);

  let current = 80;
  expect(canZoomOut(current)).toBe(false);
  expect(canZoomIn(current)).toBe(true);
  expect(canResetZoom(current)).toBe(true);
  expect(stepUiZoomPercent(current, 'out')).toBe(80);

  const ascending = [current];
  for (let i = 0; i < 10; i++) {
    current = stepUiZoomPercent(current, 'in');
    if (ascending[ascending.length - 1] !== current) ascending.push(current);
  }
  expect(ascending).toEqual([80, 90, 100, 110, 125, 135, 150, 175]);
  expect(current).toBe(175);
  expect(canZoomIn(current)).toBe(false);
  expect(canZoomOut(current)).toBe(true);
  expect(stepUiZoomPercent(current, 'in')).toBe(175);

  expect(canResetZoom(100)).toBe(false);
  expect(stepUiZoomPercent(100, 'out')).toBe(90);
  expect(stepUiZoomPercent(90, 'out')).toBe(80);

  for (const corrupt of [
    null,
    undefined,
    '',
    '   ',
    'NaN',
    'abc',
    '0',
    '-100',
    '75',
    '120',
    '200',
    '9999',
    'Infinity',
  ]) {
    expect(sanitizeUiZoomPercent(corrupt)).toBe(100);
    if (typeof corrupt === 'string') {
      localStorage.setItem(UI_ZOOM_STORAGE_KEY, corrupt);
      expect(readPersistedUiZoom()).toBe(100);
    }
  }

  writePersistedUiZoom(125);
  expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe('125');
  expect(readPersistedUiZoom()).toBe(125);
});

test('desktop capability declares core:webview:allow-set-webview-zoom', () => {
  const capability = JSON.parse(readFileSync('../src-tauri/capabilities/default.json', 'utf8'));
  expect(capability.permissions).toContain('core:webview:allow-set-webview-zoom');
});

test('app-shell and dialogs adapt height bounds to zoomed CSS viewports without clipping statusbar or footer', () => {
  const shellCss = readFileSync('src/app/Shell.css', 'utf8');
  const dialogCss = readFileSync('src/shared/ui/Dialog.css', 'utf8');

  const appShellRule = shellCss.match(/\.app-shell\s*\{[^}]*\}/)?.[0] ?? '';
  expect(appShellRule).not.toMatch(/min-height:\s*560px\s*;/);
  expect(appShellRule).toMatch(/min-height:\s*min\(560px,\s*100dvh\)/);
  expect(appShellRule).toMatch(/min-width:\s*0/);
  expect(shellCss).toMatch(
    /:root\[data-ui-zoom-mode='css'\]\s+\.app-shell\s*\{[^}]*height:\s*calc\(100dvh \/ var\(--ui-zoom-scale,\s*1\)\);/s,
  );

  const toolRailRule = shellCss.match(/\.tool-rail\s*\{[^}]*\}/)?.[0] ?? '';
  expect(toolRailRule).toMatch(/overflow-y:\s*auto/);

  expect(dialogCss).toMatch(/max-height:\s*min\(90dvh,\s*calc\(100dvh - 24px\)\)/);
  expect(dialogCss).toMatch(/height:\s*min\(640px,\s*90dvh,\s*calc\(100dvh - 24px\)\)/);
});

test('non-Tauri browser preview applies CSS zoom fallback across 80%–175% without invoking native setZoom', async () => {
  nativeMock.isTauri = false;
  await expect(applyUiZoom(135)).resolves.toBeUndefined();
  expect(document.documentElement.dataset.uiZoom).toBe('135');
  expect(document.documentElement.dataset.uiZoomMode).toBe('css');
  expect(document.documentElement.style.zoom).toBe('135%');
  expect(document.documentElement.style.getPropertyValue('--ui-zoom-scale')).toBe('1.35');
  expect(nativeMock.setZoom).not.toHaveBeenCalled();
  expect(document.body.style.zoom).toBeFalsy();

  await expect(applyUiZoom(80)).resolves.toBeUndefined();
  expect(document.documentElement.dataset.uiZoom).toBe('80');
  expect(document.documentElement.style.zoom).toBe('80%');
  expect(document.documentElement.style.getPropertyValue('--ui-zoom-scale')).toBe('0.8');

  await expect(applyUiZoom(100)).resolves.toBeUndefined();
  expect(document.documentElement.dataset.uiZoom).toBe('100');
  expect(document.documentElement.dataset.uiZoomMode).toBe('css');
  expect(document.documentElement.style.zoom).toBe('');
  expect(document.documentElement.style.getPropertyValue('--ui-zoom-scale')).toBe('');

  // Switching back to Tauri clears CSS fallback attributes and drives native setZoom exclusively.
  nativeMock.isTauri = true;
  await expect(applyUiZoom(125)).resolves.toBeUndefined();
  expect(document.documentElement.dataset.uiZoom).toBe('125');
  expect(document.documentElement.dataset.uiZoomMode).toBeUndefined();
  expect(document.documentElement.style.zoom).toBe('');
  expect(document.documentElement.style.getPropertyValue('--ui-zoom-scale')).toBe('');
  expect(nativeMock.setZoom).toHaveBeenCalledWith(1.25);
});

test('non-Tauri browser preview handles Ctrl+= / Ctrl+- / Ctrl+0 shortcuts via CSS zoom fallback', async () => {
  nativeMock.isTauri = false;
  render(React.createElement(App));

  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('100');
    expect(document.documentElement.dataset.uiZoomMode).toBe('css');
  });
  expect(document.documentElement.style.zoom).toBe('');

  act(() => {
    fireEvent.keyDown(window, { key: '=', code: 'Equal', ctrlKey: true });
    fireEvent.keyDown(window, { key: '=', code: 'Equal', ctrlKey: true });
  });
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('125');
    expect(document.documentElement.style.zoom).toBe('125%');
    expect(document.documentElement.style.getPropertyValue('--ui-zoom-scale')).toBe('1.25');
  });

  act(() => {
    fireEvent.keyDown(window, { key: '-', code: 'Minus', ctrlKey: true });
  });
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('110');
    expect(document.documentElement.style.zoom).toBe('110%');
  });

  act(() => {
    fireEvent.keyDown(window, { key: '0', code: 'Digit0', ctrlKey: true });
  });
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('100');
    expect(document.documentElement.style.zoom).toBe('');
    expect(document.documentElement.style.getPropertyValue('--ui-zoom-scale')).toBe('');
  });
  expect(nativeMock.setZoom).not.toHaveBeenCalled();
});

test('startup restores persisted zoom factor via Tauri native setZoom without CSS zoom', async () => {
  localStorage.setItem(UI_ZOOM_STORAGE_KEY, '125');
  render(React.createElement(App));

  await waitFor(() => {
    expect(nativeMock.setZoom).toHaveBeenCalledWith(1.25);
  });
  expect(document.documentElement.dataset.uiZoom).toBe('125');
  expect(document.documentElement.style.zoom).toBeFalsy();
  expect(document.body.style.zoom).toBeFalsy();
});

test('shortcut matcher recognizes Ctrl/Cmd zoom combos and ignores plain keys or Alt combos', () => {
  expect(
    matchUiZoomShortcut({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: '=',
      code: 'Equal',
    }),
  ).toBe('in');
  expect(
    matchUiZoomShortcut({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
      key: '+',
      code: 'Equal',
    }),
  ).toBe('in');
  expect(
    matchUiZoomShortcut({
      ctrlKey: false,
      metaKey: true,
      altKey: false,
      shiftKey: false,
      key: '+',
      code: 'NumpadAdd',
    }),
  ).toBe('in');
  expect(
    matchUiZoomShortcut({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: '-',
      code: 'Minus',
    }),
  ).toBe('out');
  expect(
    matchUiZoomShortcut({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
      key: '_',
      code: 'Minus',
    }),
  ).toBe('out');
  expect(
    matchUiZoomShortcut({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: '-',
      code: 'NumpadSubtract',
    }),
  ).toBe('out');
  expect(
    matchUiZoomShortcut({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: '0',
      code: 'Digit0',
    }),
  ).toBe('reset');
  expect(
    matchUiZoomShortcut({
      ctrlKey: false,
      metaKey: true,
      altKey: false,
      shiftKey: false,
      key: '0',
      code: 'Numpad0',
    }),
  ).toBe('reset');

  expect(
    matchUiZoomShortcut({
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: '=',
      code: 'Equal',
    }),
  ).toBeNull();
  expect(
    matchUiZoomShortcut({
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: true,
      key: '+',
      code: 'Equal',
    }),
  ).toBeNull();
  expect(
    matchUiZoomShortcut({
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: '-',
      code: 'Minus',
    }),
  ).toBeNull();
  expect(
    matchUiZoomShortcut({
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: '0',
      code: 'Digit0',
    }),
  ).toBeNull();
  expect(
    matchUiZoomShortcut({
      ctrlKey: false,
      metaKey: false,
      altKey: true,
      shiftKey: false,
      key: '0',
      code: 'Digit0',
    }),
  ).toBeNull();
  expect(
    matchUiZoomShortcut({
      ctrlKey: true,
      metaKey: false,
      altKey: true,
      shiftKey: false,
      key: '=',
      code: 'Equal',
    }),
  ).toBeNull();
});

test('keyboard shortcuts and View menu stay synchronized, respect input focus, and ignore Ctrl+Wheel', async () => {
  const view = render(React.createElement(App));

  await waitFor(() => {
    expect(nativeMock.setZoom).toHaveBeenCalledWith(1);
  });
  nativeMock.setZoom.mockClear();

  // Plain =, +, -, 0 inside an input are never intercepted.
  const input = document.createElement('input');
  document.body.appendChild(input);
  input.focus();
  for (const init of [
    { key: '=', code: 'Equal' },
    { key: '+', code: 'Equal', shiftKey: true },
    { key: '-', code: 'Minus' },
    { key: '0', code: 'Digit0' },
  ]) {
    const plainEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    input.dispatchEvent(plainEvent);
    expect(plainEvent.defaultPrevented).toBe(false);
  }
  expect(document.documentElement.dataset.uiZoom).toBe('100');
  expect(nativeMock.setZoom).not.toHaveBeenCalled();

  // Ctrl+= and Ctrl++ work even when focus is inside an input, preventing default browser zoom.
  const zoomInEvent = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ctrlKey: true,
    key: '=',
    code: 'Equal',
  });
  act(() => {
    input.dispatchEvent(zoomInEvent);
  });
  expect(zoomInEvent.defaultPrevented).toBe(true);
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('110');
    expect(nativeMock.setZoom).toHaveBeenLastCalledWith(1.1);
  });
  expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe('110');

  act(() => {
    fireEvent.keyDown(input, { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true });
  });
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('125');
    expect(nativeMock.setZoom).toHaveBeenLastCalledWith(1.25);
  });

  // Ctrl+Wheel must NEVER change global UI zoom.
  nativeMock.setZoom.mockClear();
  act(() => {
    fireEvent.wheel(document.body, { deltaY: -120, ctrlKey: true });
    fireEvent.wheel(document.body, { deltaY: 120, ctrlKey: true });
  });
  expect(document.documentElement.dataset.uiZoom).toBe('125');
  expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe('125');
  expect(nativeMock.setZoom).not.toHaveBeenCalled();
  input.remove();

  // View menu reflects current zoom (125%) and triggers zoom-out -> 110% and zoom-reset -> 100%.
  let viewMenu = openMenu(view, 'view');
  expect(
    viewMenu.getByRole('menuitem', { name: translate('action.resetZoom', { percent: 125 }) }),
  ).toBeTruthy();
  fireEvent.click(viewMenu.getByRole('menuitem', { name: translate('action.zoomOut') }));
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('110');
    expect(nativeMock.setZoom).toHaveBeenLastCalledWith(1.1);
  });

  viewMenu = openMenu(view, 'view');
  fireEvent.click(
    viewMenu.getByRole('menuitem', { name: translate('action.resetZoom', { percent: 110 }) }),
  );
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('100');
    expect(nativeMock.setZoom).toHaveBeenLastCalledWith(1);
  });

  // At 100%, Reset zoom is disabled in View menu.
  viewMenu = openMenu(view, 'view');
  const resetAt100 = viewMenu.getByRole('menuitem', {
    name: translate('action.resetZoom', { percent: 100 }),
  });
  expect(resetAt100.getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
});

beforeAll(async () => {
  await import('../src/features/settings/SettingsPage');
});

test('SettingsPage Radix SelectField synchronizes with shortcuts and View menu boundary states', async () => {
  const view = render(React.createElement(App));

  await waitFor(() => {
    expect(nativeMock.setZoom).toHaveBeenCalledWith(1);
  });

  // Open Settings -> Appearance and verify Radix SelectField (0 native <select>) with all 8 presets.
  fireEvent.click(
    within(view.getByTestId('context-toolbar')).getByRole('button', {
      name: translate('shell.settings.title'),
    }),
  );
  const settingsDialog = await waitFor(() => {
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    return dialog;
  });
  expect(settingsDialog.querySelectorAll('select')).toHaveLength(0);

  const zoomTrigger = within(settingsDialog).getByRole('combobox', {
    name: translate('shell.settings.uiZoom'),
  });
  expect(zoomTrigger.getAttribute('data-select-value')).toBe('100');
  expect(zoomTrigger.textContent).toContain(
    translate('shell.settings.uiZoomDefault', { percent: 100 }),
  );

  // Selecting 175% in Settings updates zoom immediately and persists across closing Settings.
  chooseSelectOption(zoomTrigger, '175');
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('175');
    expect(nativeMock.setZoom).toHaveBeenLastCalledWith(1.75);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe('175');
  });

  // Pressing Ctrl+- while Settings dialog is open updates the SelectField live.
  act(() => {
    fireEvent.keyDown(window, { key: '-', code: 'Minus', ctrlKey: true });
  });
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('150');
    expect(zoomTrigger.getAttribute('data-select-value')).toBe('150');
  });

  chooseSelectOption(zoomTrigger, '175');
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('175');
  });
  fireEvent.click(within(settingsDialog).getByRole('button', { name: translate('action.cancel') }));
  expect(document.documentElement.dataset.uiZoom).toBe('175');
  expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe('175');

  let viewMenu = openMenu(view, 'view');
  expect(
    viewMenu
      .getByRole('menuitem', { name: translate('action.zoomIn') })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });

  // Step down to 80% via Ctrl+NumpadSubtract and verify Zoom Out disabled at 80%, then Ctrl+0 resets to 100%.
  for (let i = 0; i < 8; i++) {
    act(() => {
      fireEvent.keyDown(window, { key: '-', code: 'NumpadSubtract', ctrlKey: true });
    });
  }
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('80');
    expect(nativeMock.setZoom).toHaveBeenLastCalledWith(0.8);
  });
  viewMenu = openMenu(view, 'view');
  expect(
    viewMenu
      .getByRole('menuitem', { name: translate('action.zoomOut') })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });

  act(() => {
    fireEvent.keyDown(window, { key: '0', code: 'Numpad0', ctrlKey: true });
  });
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('100');
    expect(nativeMock.setZoom).toHaveBeenLastCalledWith(1);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe('100');
  });
});

test('English locale renders Interface zoom default label and View menu reset label cleanly', async () => {
  nativeMock.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return mockCapabilities({ language: 'en' });
    if (command === 'take_pending_external_open') return null;
    return null;
  });
  localStorage.setItem('autra.language', 'en');
  previewLanguage('en');

  const view = render(React.createElement(App));
  await waitFor(() => {
    expect(document.documentElement.dataset.uiZoom).toBe('100');
  });

  const viewMenu = openMenu(view, 'view');
  expect(viewMenu.getByRole('menuitem', { name: 'Zoom in' })).toBeTruthy();
  expect(viewMenu.getByRole('menuitem', { name: 'Zoom out' })).toBeTruthy();
  expect(viewMenu.getByRole('menuitem', { name: 'Reset zoom (100%)' })).toBeTruthy();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });

  fireEvent.click(
    within(view.getByTestId('context-toolbar')).getByRole('button', { name: 'Settings' }),
  );
  const settingsDialog = await waitFor(() => {
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    return dialog;
  });
  const zoomTrigger = within(settingsDialog).getByRole('combobox', { name: 'Interface zoom' });
  expect(zoomTrigger.textContent).toContain('100% (Default)');
});
