// @vitest-environment jsdom
import { createElement, Fragment } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Tabs, tabPanelProps } from '../src/features/project/Tabs';
import { objectRole } from '../src/features/project/objectRole';
import { resources } from '../src/i18n';
import { workbenchStyles } from './support/workbench-styles.mjs';

afterEach(cleanup);

const items = ['one', 'two', 'three'].map((key) => ({ key, label: key.toUpperCase() }));
function renderTabs(props) {
  const onSelect = vi.fn();
  const view = render(
    createElement(
      Fragment,
      null,
      createElement(Tabs, { id: 't', label: 'Views', items, selected: 'two', onSelect, ...props }),
      createElement('div', tabPanelProps('t', 'two'), 'panel'),
    ),
  );
  return { ...view, onSelect, tabs: view.getAllByRole('tab') };
}

test('tabs expose one tab stop and connect tabs to the panel', () => {
  const { tabs, getByRole } = renderTabs();
  expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
  expect(tabs[1].getAttribute('aria-selected')).toBe('true');
  const panel = getByRole('tabpanel');
  expect(tabs.every((tab) => tab.getAttribute('aria-controls') === panel.id)).toBe(true);
  expect(panel.getAttribute('aria-labelledby')).toBe(tabs[1].id);
});

test('arrow, Home and End keys move focus and selection, wrapping at the ends', () => {
  const { tabs, onSelect } = renderTabs();
  tabs[1].focus();
  fireEvent.keyDown(tabs[1], { key: 'ArrowRight' });
  expect(document.activeElement).toBe(tabs[2]);
  fireEvent.keyDown(tabs[2], { key: 'ArrowRight' });
  expect(document.activeElement).toBe(tabs[0]);
  fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(tabs[2]);
  fireEvent.keyDown(tabs[2], { key: 'Home' });
  expect(document.activeElement).toBe(tabs[0]);
  fireEvent.keyDown(tabs[0], { key: 'End' });
  expect(document.activeElement).toBe(tabs[2]);
  expect(onSelect.mock.calls.map(([key]) => key)).toEqual([
    'three',
    'one',
    'three',
    'one',
    'three',
  ]);
  fireEvent.keyDown(tabs[2], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(tabs[2]);
});

test('vertical tabs use up and down arrows', () => {
  const { tabs, onSelect } = renderTabs({ orientation: 'vertical' });
  fireEvent.keyDown(tabs[1], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(tabs[2]);
  fireEvent.keyDown(tabs[2], { key: 'ArrowRight' });
  expect(document.activeElement).toBe(tabs[2]);
  expect(onSelect).toHaveBeenCalledTimes(1);
});

test('manual tabs move focus without activating, and Delete closes a closable tab', () => {
  const onClose = vi.fn();
  const { tabs, onSelect, getAllByRole } = renderTabs({
    manual: true,
    items: items.map((item) => ({
      ...item,
      onClose: () => onClose(item.key),
      closeLabel: 'Close ' + item.key,
    })),
  });
  fireEvent.keyDown(tabs[1], { key: 'ArrowRight' });
  expect(document.activeElement).toBe(tabs[2]);
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(tabs[2]);
  expect(onSelect).toHaveBeenCalledWith('three');
  fireEvent.keyDown(tabs[2], { key: 'Delete' });
  expect(onClose).toHaveBeenCalledWith('three');
  const close = getAllByRole('button', { name: 'Close one' })[0];
  expect(close.tabIndex).toBe(-1);
  expect(close.closest('[role="tab"]')).toBeNull();
});

test('object roles follow the ECUC module or the element kind', () => {
  const ecuc = (module, kind = 'ECUC-CONTAINER-VALUE') => ({
    kind,
    definitionId: `/AUTOSAR/EcucDefs/${module}/X`,
  });
  expect(objectRole(ecuc('CanIf', 'ECUC-MODULE-CONFIGURATION-VALUES'))).toBe('blue');
  expect(objectRole(ecuc('PduR'))).toBe('blue');
  expect(objectRole(ecuc('Dcm'))).toBe('gold');
  expect(objectRole(ecuc('Dem'))).toBe('gold');
  expect(objectRole(ecuc('Os'))).toBe('teal');
  expect(objectRole({ kind: 'ECUC-MODULE-CONFIGURATION-VALUES', definitionId: null })).toBe('teal');
  expect(objectRole({ kind: 'APPLICATION-SW-COMPONENT-TYPE', definitionId: null })).toBe('purple');
  expect(objectRole({ kind: 'IMPLEMENTATION-DATA-TYPE', definitionId: null })).toBe('purple');
  expect(objectRole({ kind: 'I-SIGNAL-I-PDU', definitionId: null })).toBe('blue');
  expect(objectRole({ kind: 'DIAGNOSTIC-DATA-IDENTIFIER', definitionId: null })).toBe('gold');
  expect(objectRole({ kind: 'AR-PACKAGE', definitionId: null })).toBeNull();
});

const css = workbenchStyles();
function cssTokens(selector) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([a-z0-9-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
  );
}
const themes = { light: cssTokens(':root'), dark: cssTokens(":root[data-theme='dark']") };

test('light and dark stylesheets lock Direction A Graphite-Coral colour tokens symmetrically', () => {
  expect(Object.keys(themes.light).length).toBeGreaterThan(40);
  expect(Object.keys(themes.dark).sort()).toEqual(Object.keys(themes.light).sort());

  expect(themes.dark).toMatchObject({
    shell: '#151616',
    well: '#1b1c1c',
    canvas: '#222323',
    raised: '#2c2d2d',
    text: '#f5f2ea',
    secondary: '#b9b9b4',
    line: '#414443',
    'border-strong': '#969b98',
    primary: '#ff896e',
    'primary-text': '#29160e',
    selection: '#45332e',
    focus: '#ffd684',
    'direction-rx-fg': '#8cb6ff',
    'direction-tx-fg': '#70ddda',
    'conflict-fg': '#ffadbc',
    success: '#96dfaf',
    'signal-wheat': '#f1ca7e',
    'signal-lavender': '#ceb7ff',
    'signal-terracotta': '#edb996',
    'signal-slate': '#b8c7d5',
  });

  expect(themes.light).toMatchObject({
    shell: '#e6e3db',
    well: '#f1eee7',
    canvas: '#fcfbf6',
    raised: '#eae7de',
    text: '#222321',
    secondary: '#535750',
    line: '#d3d0c6',
    'border-strong': '#6e726b',
    primary: '#ae3821',
    'primary-text': '#ffffff',
    selection: '#f8e3d8',
    focus: '#5f3ab5',
    'direction-rx-fg': '#164ca9',
    'direction-tx-fg': '#005d59',
    'conflict-fg': '#a71f48',
    success: '#12633f',
    'signal-wheat': '#815300',
    'signal-lavender': '#634397',
    'signal-terracotta': '#80442b',
    'signal-slate': '#48596a',
  });
});

function luminance(hex) {
  const channel = (offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

test('normal text and semantic ink meet WCAG AA (>= 4.5:1) across all surfaces in both themes', () => {
  const surfaces = ['shell', 'well', 'canvas', 'raised', 'selection'];
  const inks = [
    'text',
    'secondary',
    'muted',
    'primary',
    'info-fg',
    'data-teal-fg',
    'direction-rx-fg',
    'direction-tx-fg',
    'success',
    'warning',
    'error',
    'conflict-fg',
    'signal-wheat',
    'signal-lavender',
    'signal-terracotta',
    'signal-slate',
  ];
  for (const [theme, tokens] of Object.entries(themes)) {
    for (const fg of inks) {
      for (const bg of surfaces) {
        const ratio = contrast(tokens[fg], tokens[bg]);
        expect(ratio, `${theme} ${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
    for (const bg of ['primary', 'primary-hover', 'primary-active']) {
      const ratio = contrast(tokens['primary-text'], tokens[bg]);
      expect(
        ratio,
        `${theme} primary-text on ${bg} (${ratio.toFixed(2)}:1)`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of ['danger', 'danger-hover', 'danger-active']) {
      const ratio = contrast(tokens['danger-text'], tokens[bg]);
      expect(ratio, `${theme} danger-text on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
    const pairedSemantics = [
      ['info-fg', 'info-bg'],
      ['data-teal-fg', 'data-teal-bg'],
      ['direction-rx-fg', 'direction-rx-bg'],
      ['direction-tx-fg', 'direction-tx-bg'],
      ['success', 'success-bg'],
      ['warning', 'warning-bg'],
      ['error', 'error-bg'],
      ['conflict-fg', 'conflict-fill'],
      ['conflict-fg', 'conflict-fill-canvas'],
      ['signal-wheat', 'signal-wheat-fill'],
      ['signal-lavender', 'signal-lavender-fill'],
      ['signal-terracotta', 'signal-terracotta-fill'],
      ['signal-slate', 'signal-slate-fill'],
    ];
    for (const [fg, bg] of pairedSemantics) {
      const ratio = contrast(tokens[fg], tokens[bg]);
      expect(ratio, `${theme} ${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test('control boundaries and focus indicators reach 3:1 against every background in both themes (WCAG 1.4.11)', () => {
  for (const [theme, tokens] of Object.entries(themes)) {
    for (const background of ['shell', 'well', 'surface', 'canvas', 'raised', 'overlay']) {
      for (const indicator of ['border-control', 'border-strong', 'focus']) {
        const ratio = contrast(tokens[indicator], tokens[background]);
        expect(
          ratio,
          `${theme} ${indicator} on ${background} (${ratio.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  }
});

test('base.css locks Direction A typography, tabular monospace without ligatures, and 0/4/8 radii', () => {
  expect(css).toContain('--font-size-xs: 11px;');
  expect(css).toContain('--line-height-xs: 14px;');
  expect(css).toContain('--font-size-sm: 12px;');
  expect(css).toContain('--line-height-sm: 16px;');
  expect(css).toContain('--font-size-md: 13px;');
  expect(css).toContain('--line-height-md: 20px;');
  expect(css).toContain('--font-size-lg: 14px;');
  expect(css).toContain('--line-height-lg: 20px;');
  expect(css).toContain('--font-size-title: 20px;');
  expect(css).toContain('--line-height-title: 28px;');
  expect(css).toContain('--font-size-page: 22px;');
  expect(css).toContain('--line-height-page: 30px;');
  expect(css).toContain('--radius-none: 0px;');
  expect(css).toContain('--radius-control: 4px;');
  expect(css).toContain('--radius-overlay: 8px;');
  expect(css).toContain('font-variant-numeric: tabular-nums;');
  expect(css).toContain('font-variant-ligatures: none;');
});

test('communication matrix, gateway, and testbench agree on RX blue (--direction-rx-fg) and TX teal (--direction-tx-fg)', () => {
  expect(css).toMatch(/\.dir-badge\.rx\s*\{[^}]*color:\s*var\(--direction-rx-fg\);/);
  expect(css).toMatch(/\.dir-badge\.tx\s*\{[^}]*color:\s*var\(--direction-tx-fg\);/);
  expect(css).toMatch(/\.gw-chip-dir\.rx\s*\{[^}]*color:\s*var\(--direction-rx-fg\);/);
  expect(css).toMatch(/\.gw-chip-dir\.tx\s*\{[^}]*color:\s*var\(--direction-tx-fg\);/);
  expect(css).toMatch(/\.tb-dir-rx\s*\{[^}]*color:\s*var\(--direction-rx-fg\);/);
  expect(css).toMatch(/\.tb-dir-tx\s*\{[^}]*color:\s*var\(--direction-tx-fg\);/);
});

test('Chinese copy has no ASCII space after full-width punctuation', () => {
  const spaced = Object.entries(resources['zh-CN'].translation).filter(([, value]) =>
    /[，。；：！？、] /.test(String(value)),
  );
  expect(spaced).toEqual([]);
});
