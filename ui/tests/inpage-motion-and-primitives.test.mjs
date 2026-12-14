// @vitest-environment jsdom
import React from 'react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CommandPalette } from '../src/app/CommandPalette';
import { Dialog } from '../src/shared/ui/Dialog';
import { CollapsiblePanel, Disclosure } from '../src/shared/ui/Primitives';
import { Tooltip, TooltipProvider } from '../src/shared/ui/Tooltip';
import { workbenchStyles } from './support/workbench-styles.mjs';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.reducedMotion;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function walkSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walkSourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

test('CollapsiblePanel and Disclosure toggle data-open, aria-hidden, inert, and single rotating chevron', () => {
  const { container, rerender } = render(
    React.createElement(
      CollapsiblePanel,
      { open: false, id: 'cp-test' },
      React.createElement('button', { type: 'button' }, 'Inner action'),
    ),
  );
  const grid = container.querySelector('#cp-test');
  expect(grid.classList.contains('collapsible-grid')).toBe(true);
  expect(grid.getAttribute('data-open')).toBe('false');
  expect(grid.getAttribute('aria-hidden')).toBe('true');
  expect(grid.hasAttribute('inert')).toBe(true);

  rerender(
    React.createElement(
      CollapsiblePanel,
      { open: true, id: 'cp-test' },
      React.createElement('button', { type: 'button' }, 'Inner action'),
    ),
  );
  expect(grid.getAttribute('data-open')).toBe('true');
  expect(grid.getAttribute('aria-hidden')).toBeNull();
  expect(grid.hasAttribute('inert')).toBe(false);

  cleanup();

  const view = render(
    React.createElement(
      Disclosure,
      { label: 'Advanced details', variant: 'inline' },
      React.createElement('p', null, 'Expanded body'),
    ),
  );
  const root = view.container.querySelector('.disclosure');
  expect(root.classList.contains('is-inline')).toBe(true);
  expect(root.getAttribute('data-open')).toBe('false');
  const trigger = view.getByRole('button', { name: 'Advanced details' });
  const chevron = trigger.querySelector('.collapsible-chevron');
  expect(chevron).not.toBeNull();
  expect(chevron.getAttribute('data-open')).toBe('false');
  const panel = document.getElementById(trigger.getAttribute('aria-controls'));
  expect(panel.getAttribute('aria-hidden')).toBe('true');
  expect(panel.hasAttribute('inert')).toBe(true);

  fireEvent.click(trigger);
  expect(root.getAttribute('data-open')).toBe('true');
  expect(chevron.getAttribute('data-open')).toBe('true');
  expect(panel.getAttribute('aria-hidden')).toBeNull();
  expect(panel.hasAttribute('inert')).toBe(false);
});

test('Tooltip renders cleanly standalone (fallback Provider) and under shared TooltipProvider', () => {
  const standalone = render(
    React.createElement(
      Tooltip,
      { label: 'Standalone hint' },
      React.createElement('button', { type: 'button' }, 'Solo'),
    ),
  );
  expect(standalone.getByRole('button', { name: 'Solo' })).toBeTruthy();
  standalone.unmount();

  const shared = render(
    React.createElement(
      TooltipProvider,
      null,
      React.createElement(
        Tooltip,
        { label: 'First hint' },
        React.createElement('button', { type: 'button' }, 'One'),
      ),
      React.createElement(
        Tooltip,
        { label: 'Second hint' },
        React.createElement('button', { type: 'button' }, 'Two'),
      ),
    ),
  );
  expect(shared.getByRole('button', { name: 'One' })).toBeTruthy();
  expect(shared.getByRole('button', { name: 'Two' })).toBeTruthy();
});

function mockDialogAnimations() {
  const realGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const base = realGetComputedStyle(el, pseudo);
    if (
      el instanceof HTMLElement &&
      (el.classList.contains('workbench-dialog') || el.classList.contains('modal-backdrop'))
    ) {
      const isDialog = el.classList.contains('workbench-dialog');
      return new Proxy(base, {
        get(target, prop) {
          if (prop === 'animationName') {
            const closed = el.getAttribute('data-state') === 'closed';
            if (isDialog) return closed ? 'autra-dialog-out' : 'autra-dialog-in';
            return closed ? 'autra-backdrop-out' : 'autra-backdrop-in';
          }
          if (prop === 'animationDuration') {
            const closed = el.getAttribute('data-state') === 'closed';
            if (isDialog) return closed ? '0.095s' : '0.14s';
            return closed ? '0.095s' : '0.145s';
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    }
    return base;
  });
}

test('Dialog useAnimatedDismiss closes synchronously in jsdom and animates cleanly when CSS animation is active', () => {
  // 1. Default jsdom (no computed animation): synchronous 0ms close
  const onCloseSync = vi.fn();
  const syncView = render(
    React.createElement(
      Dialog,
      { title: 'Sync dialog', onClose: onCloseSync },
      React.createElement('p', null, 'Body'),
    ),
  );
  const closeBtn = syncView.getByRole('button', { name: /Sync dialog/ });
  fireEvent.click(closeBtn);
  expect(onCloseSync).toHaveBeenCalledTimes(1);
  // A vetoed synchronous close must not lock out a subsequent close attempt.
  fireEvent.click(closeBtn);
  expect(onCloseSync).toHaveBeenCalledTimes(2);
  syncView.unmount();

  // 2. Simulated browser with active CSS animation: sets data-state="closed", inert, and resets if onClose vetoes
  mockDialogAnimations();

  const onCloseAnim = vi.fn();
  const animView = render(
    React.createElement(
      Dialog,
      { title: 'Animated dialog', onClose: onCloseAnim },
      React.createElement('p', null, 'Animated body'),
    ),
  );
  const dialogEl = animView.getByRole('dialog');
  const animCloseBtn = animView.getByRole('button', { name: /Animated dialog/ });
  expect(dialogEl.getAttribute('data-state')).toBe('open');
  expect(dialogEl.hasAttribute('inert')).toBe(false);

  // Double-click close button: idempotent requestClose, keeps dialog mounted+inert during exit animation
  animCloseBtn.focus();
  fireEvent.click(animCloseBtn);
  expect(dialogEl.isConnected).toBe(true);
  expect(dialogEl.getAttribute('data-state')).toBe('closed');
  expect(dialogEl.hasAttribute('inert')).toBe(true);
  expect(document.activeElement).not.toBe(animCloseBtn);
  fireEvent.click(animCloseBtn);
  expect(onCloseAnim).not.toHaveBeenCalled();

  const ev = new Event('animationend', { bubbles: true });
  act(() => {
    dialogEl.dispatchEvent(ev);
  });
  expect(onCloseAnim).toHaveBeenCalledTimes(1);

  // Because onCloseAnim was a no-op that left <Dialog> mounted (vetoed close),
  // <Dialog> must restore open interactive state instead of staying hidden/inert.
  const restoredDialog = animView.getByRole('dialog');
  expect(restoredDialog.getAttribute('data-state')).toBe('open');
  expect(restoredDialog.hasAttribute('inert')).toBe(false);

  // A subsequent close attempt must still work cleanly.
  fireEvent.click(animView.getByRole('button', { name: /Animated dialog/ }));
  expect(restoredDialog.isConnected).toBe(true);
  expect(restoredDialog.getAttribute('data-state')).toBe('closed');
  expect(restoredDialog.hasAttribute('inert')).toBe(true);
  act(() => {
    restoredDialog.dispatchEvent(new Event('animationend', { bubbles: true }));
  });
  expect(onCloseAnim).toHaveBeenCalledTimes(2);
  animView.unmount();

  // 3. Fallback timeout fires if animationend never arrives
  vi.useFakeTimers();
  const onCloseFallback = vi.fn();
  const fallbackView = render(
    React.createElement(
      Dialog,
      { title: 'Fallback dialog', onClose: onCloseFallback },
      React.createElement('p', null, 'Fallback body'),
    ),
  );
  fireEvent.click(fallbackView.getByRole('button', { name: /Fallback dialog/ }));
  expect(onCloseFallback).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(125);
  });
  expect(onCloseFallback).toHaveBeenCalledTimes(1);
  fallbackView.unmount();
  vi.useRealTimers();

  // 4. Reduced motion bypasses animation even when getComputedStyle reports one
  document.documentElement.dataset.reducedMotion = 'true';
  const onCloseReduced = vi.fn();
  const reducedView = render(
    React.createElement(
      Dialog,
      { title: 'Reduced dialog', onClose: onCloseReduced },
      React.createElement('p', null, 'Reduced body'),
    ),
  );
  fireEvent.click(reducedView.getByRole('button', { name: /Reduced dialog/ }));
  expect(onCloseReduced).toHaveBeenCalledTimes(1);
});

test('CommandPalette bypasses animated exit on direct command execution while animating Escape dismiss', () => {
  mockDialogAnimations();

  const onRun = vi.fn();
  const onClose = vi.fn();
  const commands = [
    { id: 'settings', label: 'Open Settings', menu: 'file', reason: '', run: vi.fn() },
  ];

  // Selecting a command calls onRun synchronously (0ms) without waiting for exit animation
  const runView = render(
    React.createElement(CommandPalette, {
      mode: 'commands',
      commands,
      onRun,
      onClose,
    }),
  );
  fireEvent.click(runView.getByText('Open Settings'));
  expect(onRun).toHaveBeenCalledWith('settings');
  expect(onClose).not.toHaveBeenCalled();
  runView.unmount();

  // Pressing Escape enters closing animation, marks palette inert, blocks diagnostic/quick-open selection, and finishes on timeout
  vi.useFakeTimers();
  const onSelectItem = vi.fn();
  const onRunWhileClosing = vi.fn();
  const quickItems = [
    {
      id: 'diag:did-f190',
      kind: 'diag-did',
      title: 'DID 0xF190 VIN',
      subtitle: 'DcmDspDid',
      badge: '0xF190',
      searchText: 'f190 vin',
      target: { kind: 'diagnostics' },
    },
  ];
  const escView = render(
    React.createElement(CommandPalette, {
      mode: 'quick-open',
      commands,
      quickOpenItems: quickItems,
      onRun: onRunWhileClosing,
      onSelectItem,
      onClose,
    }),
  );
  const paletteDialog = escView.getByTestId('command-palette');
  expect(paletteDialog.hasAttribute('inert')).toBe(false);
  fireEvent.keyDown(paletteDialog, { key: 'Escape' });
  expect(paletteDialog.hasAttribute('inert')).toBe(true);
  fireEvent.click(escView.getByText('DID 0xF190 VIN'));
  fireEvent.click(escView.getByText('Open Settings'));
  expect(onSelectItem).not.toHaveBeenCalled();
  expect(onRunWhileClosing).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(125);
  });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Zero native <details> remain in ui/src and motion primitives/governance rules are codified', () => {
  const srcRoot = join(import.meta.dirname, '../src');
  const files = walkSourceFiles(srcRoot);
  const detailsHits = [];
  const rawTooltipProviderHits = [];
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    const normalizedPath = file.replaceAll('\\', '/');
    if (/<details[\s>]/.test(content)) detailsHits.push(normalizedPath);
    if (
      !normalizedPath.endsWith('/shared/ui/Tooltip.tsx') &&
      /Tooltip\.Provider|Primitive\.Provider/.test(content)
    ) {
      rawTooltipProviderHits.push(normalizedPath);
    }
  }
  expect(detailsHits).toEqual([]);
  expect(rawTooltipProviderHits).toEqual([]);

  const styles = workbenchStyles();
  expect(styles).toMatch(/--motion-control:\s*120ms;/);
  expect(styles).toMatch(/--motion-control:\s*0ms;/);
  expect(styles).toMatch(/@keyframes autra-overlay-in[\s\S]*scaleX\(0\.98\)\s*scaleY\(0\.93\)/);
  expect(styles).toMatch(/@keyframes autra-view-fade[\s\S]*opacity:\s*0\.45/);
  expect(styles).toMatch(/\.select-trigger\[data-state='open'\]\s+\.select-trigger-icon/);
  expect(styles).toMatch(/\.tb-doctor-popover\[data-state='open'\]/);
  expect(styles).toMatch(
    /\.collapsible-grid\[data-open='true'\]\s*\{[\s\S]*grid-template-rows:\s*1fr;/,
  );
  expect(styles).toMatch(
    /\.modal-backdrop\[data-state='closed'\][\s\S]*pointer-events:\s*none(?:\s*!important)?;/,
  );
  expect(styles).toMatch(
    /\.workbench-dialog\[data-state='closed'\][\s\S]*pointer-events:\s*none(?:\s*!important)?;/,
  );

  const designDoc = readFileSync(join(import.meta.dirname, '../../DESIGN.zh-CN.md'), 'utf8');
  expect(designDoc).toContain('CollapsiblePanel');
  expect(designDoc).toContain('TooltipProvider');
  expect(designDoc).toContain('autra-overlay-in');
  const uiAgents = readFileSync(join(import.meta.dirname, '../AGENTS.md'), 'utf8');
  expect(uiAgents).toContain('CollapsiblePanel');
  expect(uiAgents).toContain('TooltipProvider');
});
