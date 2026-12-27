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
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!match) throw new Error(`Missing CSS token block for selector: ${selector}`);
  const block = match[1];
  return Object.fromEntries(
    [...block.matchAll(/--([a-z0-9-]+): (#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2].toLowerCase()]),
  );
}

const PRESET_SELECTORS = {
  'harbor:light': ':root',
  'harbor:dark': ":root[data-theme='dark']",
  'slate:light': ":root[data-theme-preset='slate']",
  'slate:dark': ":root[data-theme-preset='slate'][data-theme='dark']",
  'mono:light': ":root[data-theme-preset='mono']",
  'mono:dark': ":root[data-theme-preset='mono'][data-theme='dark']",
  'coral:light': ":root[data-theme-preset='coral']",
  'coral:dark': ":root[data-theme-preset='coral'][data-theme='dark']",
};

const themes = Object.fromEntries(
  Object.entries(PRESET_SELECTORS).map(([key, selector]) => [key, cssTokens(selector)]),
);

const EXPECTED_CORE_PALETTES = {
  'harbor:dark': {
    shell: '#191f2b',
    well: '#1e2532',
    canvas: '#242b39',
    raised: '#2c3545',
    text: '#e5ebf5',
    secondary: '#b2bfd3',
    line: '#3b475b',
    'border-control': '#8999b1',
    'border-strong': '#8999b1',
    primary: '#f6c879',
    'primary-text': '#262014',
    selection: '#313f54',
    focus: '#9cd8ff',
  },
  'harbor:light': {
    shell: '#e7ecf3',
    well: '#f1f5fa',
    canvas: '#fdfeff',
    raised: '#e9eff7',
    text: '#182538',
    secondary: '#48596e',
    line: '#cfd8e5',
    'border-control': '#65758b',
    'border-strong': '#65758b',
    primary: '#895407',
    'primary-text': '#ffffff',
    selection: '#deebfb',
    focus: '#195bb5',
  },
  'slate:dark': {
    shell: '#191b20',
    well: '#20232a',
    canvas: '#282c34',
    raised: '#303640',
    text: '#e6eaf0',
    secondary: '#b7c0ce',
    line: '#414956',
    'border-control': '#949faf',
    'border-strong': '#949faf',
    primary: '#82bdff',
    'primary-text': '#112235',
    selection: '#2d4157',
    focus: '#c1adff',
  },
  'slate:light': {
    shell: '#e2e8f0',
    well: '#ebf0f6',
    canvas: '#f7f9fd',
    raised: '#e6edf6',
    text: '#182235',
    secondary: '#46566c',
    line: '#cbd4e1',
    'border-control': '#607188',
    'border-strong': '#607188',
    primary: '#1559bb',
    'primary-text': '#ffffff',
    selection: '#dfeafe',
    focus: '#6b35b1',
  },
  'mono:dark': {
    shell: '#101010',
    well: '#181818',
    canvas: '#202020',
    raised: '#2a2a2a',
    text: '#f4f4f4',
    secondary: '#bcbdbe',
    line: '#3d3d3d',
    'border-control': '#929292',
    'border-strong': '#929292',
    primary: '#eaeaea',
    'primary-text': '#191919',
    selection: '#373737',
    focus: '#abd3ff',
  },
  'mono:light': {
    shell: '#ebebeb',
    well: '#f6f6f6',
    canvas: '#ffffff',
    raised: '#eeeeee',
    text: '#181818',
    secondary: '#525252',
    line: '#dadada',
    'border-control': '#707070',
    'border-strong': '#707070',
    primary: '#252525',
    'primary-text': '#ffffff',
    selection: '#e5e5e5',
    focus: '#245fac',
  },
  'coral:dark': {
    shell: '#151616',
    well: '#1b1c1c',
    canvas: '#222323',
    raised: '#2c2d2d',
    text: '#f5f2ea',
    secondary: '#b9b9b4',
    line: '#414443',
    'border-control': '#969b98',
    'border-strong': '#969b98',
    primary: '#ff896e',
    'primary-text': '#29160e',
    selection: '#45332e',
    focus: '#ffd684',
  },
  'coral:light': {
    shell: '#e6e3db',
    well: '#f1eee7',
    canvas: '#fcfbf6',
    raised: '#eae7de',
    text: '#222321',
    secondary: '#535750',
    line: '#d3d0c6',
    'border-control': '#6e726b',
    'border-strong': '#6e726b',
    primary: '#ae3821',
    'primary-text': '#ffffff',
    selection: '#f8e3d8',
    focus: '#5f3ab5',
  },
};

const LOCKED_ENGINEERING_TOKENS = {
  dark: {
    'direction-rx-fg': '#8cb6ff',
    'info-fg': '#8cb6ff',
    'direction-tx-fg': '#70ddda',
    'data-teal-fg': '#70ddda',
    'conflict-fg': '#ffadbc',
    error: '#ffadbc',
    danger: '#ffadbc',
    success: '#96dfaf',
    warning: '#ffd080',
    'signal-wheat': '#f1ca7e',
    'signal-lavender': '#ceb7ff',
    'signal-terracotta': '#edb996',
    'signal-slate': '#b8c7d5',
  },
  light: {
    'direction-rx-fg': '#164ca9',
    'info-fg': '#164ca9',
    'direction-tx-fg': '#005d59',
    'data-teal-fg': '#005d59',
    'conflict-fg': '#a71f48',
    error: '#a71f48',
    danger: '#a71f48',
    success: '#12633f',
    warning: '#855000',
    'signal-wheat': '#815300',
    'signal-lavender': '#634397',
    'signal-terracotta': '#80442b',
    'signal-slate': '#48596a',
  },
};

function mixHexSrgb(baseHex, targetHex, weight) {
  const parse = (h) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const a = parse(baseHex);
  const b = parse(targetHex);
  return (
    '#' +
    a
      .map((v, i) =>
        Math.round(v * (1 - weight) + b[i] * weight)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

test('single semantic token schema locks Harbor default + all 4 built-in presets symmetrically with fixed engineering colors', () => {
  const canonicalKeys = Object.keys(themes['harbor:light']).sort();
  expect(canonicalKeys.length).toBeGreaterThan(40);

  for (const [key, tokens] of Object.entries(themes)) {
    const [preset, mode] = key.split(':');
    expect(Object.keys(tokens).sort(), `${key} token schema`).toEqual(canonicalKeys);
    expect(tokens, `${key} core palette`).toMatchObject(EXPECTED_CORE_PALETTES[key]);
    expect(tokens, `${key} locked engineering colors`).toMatchObject(
      LOCKED_ENGINEERING_TOKENS[mode],
    );

    const target = mode === 'dark' ? '#ffffff' : '#000000';
    expect(tokens['primary-hover'], `${key} primary-hover (8% sRGB)`).toBe(
      mixHexSrgb(tokens.primary, target, 0.08),
    );
    expect(tokens['primary-active'], `${key} primary-active (16% sRGB)`).toBe(
      mixHexSrgb(tokens.primary, target, 0.16),
    );

    // Scoped miniature preview tokens in base.css must stay strictly identical to the authoritative palette.
    const previewTokens = cssTokens(`[data-theme-scope='${preset}'][data-theme='${mode}']`);
    expect(previewTokens, `${key} preview scope tokens`).toEqual({
      'preview-shell': tokens.shell,
      'preview-well': tokens.well,
      'preview-canvas': tokens.canvas,
      'preview-text': tokens.text,
      'preview-secondary': tokens.secondary,
      'preview-line': tokens.line,
      'preview-border': tokens['border-control'],
      'preview-primary': tokens.primary,
    });
  }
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

test('all 8 built-in palettes (624 spec pairs + derived semantic tokens) meet WCAG AA unrounded contrast thresholds', () => {
  const surfaces = ['shell', 'well', 'canvas', 'raised', 'selection'];
  const specInks = [
    'text',
    'secondary',
    'primary',
    'direction-rx-fg',
    'direction-tx-fg',
    'conflict-fg',
    'success',
    'warning',
    'signal-wheat',
    'signal-lavender',
    'signal-terracotta',
    'signal-slate',
  ];
  const extraInks = ['muted', 'info-fg', 'data-teal-fg', 'error'];

  let specPairsVerified = 0;

  for (const [theme, tokens] of Object.entries(themes)) {
    // 1. 60 text + accent + 9 engineering ink pairs across 5 surfaces (>= 4.5:1)
    for (const fg of specInks) {
      for (const bg of surfaces) {
        const ratio = contrast(tokens[fg], tokens[bg]);
        expect(ratio, `${theme} ${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
          4.5,
        );
        specPairsVerified += 1;
      }
    }
    // 2. 10 control boundary + focus pairs across 5 surfaces (>= 3:1)
    for (const indicator of ['border-control', 'focus']) {
      for (const bg of surfaces) {
        const ratio = contrast(tokens[indicator], tokens[bg]);
        expect(
          ratio,
          `${theme} ${indicator} on ${bg} (${ratio.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(3);
        specPairsVerified += 1;
      }
    }
    // 3. 3 primary button states (>= 4.5:1)
    for (const bg of ['primary', 'primary-hover', 'primary-active']) {
      const ratio = contrast(tokens['primary-text'], tokens[bg]);
      expect(
        ratio,
        `${theme} primary-text on ${bg} (${ratio.toFixed(2)}:1)`,
      ).toBeGreaterThanOrEqual(4.5);
      specPairsVerified += 1;
    }
    // 4. 5 signal data (10% premixed on well) & conflict hatch (14% premixed on well) pairs (>= 4.5:1)
    const specDataFills = [
      ['signal-wheat', 'signal-wheat-fill'],
      ['signal-lavender', 'signal-lavender-fill'],
      ['signal-terracotta', 'signal-terracotta-fill'],
      ['signal-slate', 'signal-slate-fill'],
      ['conflict-fg', 'conflict-fill'],
    ];
    for (const [fg, bg] of specDataFills) {
      const ratio = contrast(tokens[fg], tokens[bg]);
      expect(ratio, `${theme} ${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(4.5);
      specPairsVerified += 1;
    }

    // 5. Additional derived semantic pairs (muted, danger states, 12% canvas tints, 14% canvas conflict)
    for (const fg of extraInks) {
      for (const bg of surfaces) {
        const ratio = contrast(tokens[fg], tokens[bg]);
        expect(ratio, `${theme} ${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
    for (const bg of ['danger', 'danger-hover', 'danger-active']) {
      const ratio = contrast(tokens['danger-text'], tokens[bg]);
      expect(ratio, `${theme} danger-text on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
    const derivedTints = [
      ['info-fg', 'info-bg'],
      ['data-teal-fg', 'data-teal-bg'],
      ['direction-rx-fg', 'direction-rx-bg'],
      ['direction-tx-fg', 'direction-tx-bg'],
      ['success', 'success-bg'],
      ['warning', 'warning-bg'],
      ['error', 'error-bg'],
      ['conflict-fg', 'conflict-fill-canvas'],
    ];
    for (const [fg, bg] of derivedTints) {
      const ratio = contrast(tokens[fg], tokens[bg]);
      expect(ratio, `${theme} ${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(4.5);
    }
  }

  expect(specPairsVerified).toBe(624);
});

test('control boundaries and focus indicators reach 3:1 against every background in all 8 palettes (WCAG 1.4.11)', () => {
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
