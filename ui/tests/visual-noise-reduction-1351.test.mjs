// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILT_IN_THEMES,
  THEME_PRESET_IDS,
  contrastRatio,
  mixSrgb,
  resolveThemePalette,
} from '../src/app/theme';
import { Badge, TooltipProvider } from '../src/shared/ui';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { CommunicationGatewayPanel } from '../src/features/views/CommunicationGatewayPanel';
import { CommSignalBitGrid } from '../src/features/views/CommSignalBitGrid';
import { PortAssemblyPanel } from '../src/features/views/PortAssemblyPanel';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { fitMiddleEllipsis, lastNonEmptyPathSegment } from '../src/features/views/middleEllipsis';
import {
  buildArchitectureModel,
  buildAssemblyViewModel,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildGatewayViewModel,
  buildSchedulingModel,
} from '../src/features/views/model';
import { groupedObjectTree } from '../src/features/project/projectGroups';
import { previewLanguage } from '../src/i18n';
import { parseStylesheetRules, resolveCascade } from './support/css-cascade.mjs';
import { mockController } from './support/workbench-state.mjs';
import {
  buildCanFdStressScenario,
  buildMultiSwcAssemblyProjection,
} from './fixtures/ui-states/views-basic.mjs';
import { buildDiagnosticsStressProjection } from './fixtures/ui-states/views-advanced.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), confirm: vi.fn() }));

const SRC = join(import.meta.dirname, '../src');
const readCss = (rel) => readFileSync(join(SRC, rel), 'utf8');

const baseCss = readCss('shared/ui/base.css');
const buttonCss = readCss('shared/ui/Button.css');
const surfacesCss = readCss('shared/ui/Surfaces.css');
const archCss = readCss('features/views/ArchitectureCanvas.css');
const commCss = readCss('features/views/CommunicationView.css');
const gwCss = readCss('features/views/CommunicationGateway.css');

const stylesEntry = readCss('styles.css');
const STYLES_IMPORT_ORDER = [...stylesEntry.matchAll(/^@import\s+['"]\.\/([^'"]+)['"];/gm)].map(
  (match) => match[1],
);
const FULL_STYLESHEET_CSS = STYLES_IMPORT_ORDER.map((rel) => readCss(rel)).join('\n');

function extractColorVarToken(value) {
  if (!value) return null;
  const matches = [...value.matchAll(/var\((--[a-z0-9-]+)\)/gi)];
  return matches.length > 0 ? matches[matches.length - 1][1] : null;
}

function resolvePaletteColorToken(token, palette) {
  switch (token) {
    case '--border-control':
    case '--border-strong':
      return palette.borderControl;
    case '--input-focus-border':
      return palette.inputFocusBorder;
    case '--error':
      return palette.conflict;
    case '--widget-line':
      return palette.widgetLine;
    case '--line':
      return palette.line;
    case '--button-secondary-border-hover':
      return mixSrgb(palette.widgetLine, palette.borderControl, 0.25);
    case '--button-secondary-border-active':
      return mixSrgb(palette.widgetLine, palette.borderControl, 0.5);
    default:
      return null;
  }
}

function withMockedElementWidths(getClientWidth, getScrollWidth, fn) {
  const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  const origScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: getClientWidth,
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get: getScrollWidth,
  });
  try {
    return fn();
  } finally {
    if (origClientWidth) {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    }
    if (origScrollWidth) {
      Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origScrollWidth);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
    }
  }
}

beforeEach(() => {
  localStorage.clear();
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  previewLanguage('system');
});

describe('Issue #1351-1: Secondary button low-contrast borders, 10-palette WCAG compliance, and header hierarchy', () => {
  test('defines derived secondary border & arch unconfigured tokens in base.css without expanding theme.ts', () => {
    expect(baseCss).toMatch(
      /--button-secondary-border-hover:\s*color-mix\(\s*in srgb,\s*var\(--widget-line\)\s+75%,\s*var\(--border-control\)\s*\);/,
    );
    expect(baseCss).toMatch(
      /--button-secondary-border-active:\s*color-mix\(\s*in srgb,\s*var\(--widget-line\)\s+50%,\s*var\(--border-control\)\s*\);/,
    );
    expect(baseCss).toMatch(
      /--arch-unconfigured-bg:\s*color-mix\(\s*in srgb,\s*var\(--card\)\s+40%,\s*var\(--canvas\)\s*\);/,
    );
    // Hotspot ratchet: theme.ts must not grow new theme slots for these CSS-derived tokens.
    const themeLines = readFileSync(join(SRC, 'app/theme.ts'), 'utf8').trimEnd().split('\n').length;
    expect(themeLines).toBeLessThanOrEqual(1986);
  });

  test('resolves secondary button resting/hover/active/busy/aria-disabled borders while keeping inputs and focus rings >= 3:1', () => {
    const merged = `${baseCss}\n${buttonCss}`;
    const { rules } = parseStylesheetRules(merged);

    const resolveBorder = (target) =>
      resolveCascade(rules, target, ['border', 'border-color'])?.value;

    const secBase = {
      tag: 'button',
      classes: ['autra-btn', 'autra-btn-secondary', 'autra-btn-sm'],
    };
    expect(resolveBorder(secBase)).toBe('var(--widget-line)');
    expect(resolveBorder({ ...secBase, pseudo: 'hover' })).toBe(
      'var(--button-secondary-border-hover)',
    );
    expect(resolveBorder({ ...secBase, pseudo: 'active' })).toBe(
      'var(--button-secondary-border-active)',
    );
    expect(resolveBorder({ ...secBase, classes: [...secBase.classes, 'is-busy'] })).toBe(
      'var(--widget-line)',
    );
    expect(resolveBorder({ ...secBase, attrs: { 'aria-disabled': 'true' } })).toBe(
      'var(--widget-line)',
    );

    // Bare button default also softens to --widget-line (resting) and derived hover/active borders.
    expect(resolveBorder({ tag: 'button', classes: [] })).toContain('var(--widget-line)');
    expect(resolveBorder({ tag: 'button', classes: [], pseudo: 'hover' })).toBe(
      'var(--button-secondary-border-hover)',
    );
    expect(resolveBorder({ tag: 'button', classes: [], pseudo: 'active' })).toBe(
      'var(--button-secondary-border-active)',
    );

    // Inputs preserve strong 3:1 --border-control and focus ring keeps 2px solid var(--focus).
    expect(resolveBorder({ tag: 'input', classes: [] })).toContain('var(--border-control)');
    expect(resolveCascade(rules, { ...secBase, pseudo: 'focus-visible' }, 'outline')?.value).toBe(
      'var(--focus-ring-width) solid var(--focus)',
    );
    expect(
      resolveCascade(rules, { ...secBase, pseudo: 'focus-visible' }, 'outline-offset')?.value,
    ).toBe('2px');
  });

  test('full styles.css cascade keeps SelectField borders >= 3:1 across all 10 palettes in resting/hover/active/open/invalid/compact states without breaking secondary buttons', () => {
    expect(STYLES_IMPORT_ORDER.indexOf('shared/ui/base.css')).toBe(0);
    expect(STYLES_IMPORT_ORDER.indexOf('shared/ui/Button.css')).toBeGreaterThan(0);
    expect(STYLES_IMPORT_ORDER.indexOf('shared/ui/SelectField.css')).toBeGreaterThan(
      STYLES_IMPORT_ORDER.indexOf('shared/ui/Button.css'),
    );

    const { rules } = parseStylesheetRules(FULL_STYLESHEET_CSS);
    const resolveBorder = (target) =>
      resolveCascade(rules, target, ['border', 'border-color'])?.value;
    const resolveBg = (target) =>
      resolveCascade(rules, target, ['background', 'background-color'])?.value;

    // 1. Secondary & bare buttons retain softened resting/hover/active borders in full styles.css.
    for (const btnSpec of [
      { tag: 'button', classes: [] },
      { tag: 'button', classes: ['autra-btn', 'autra-btn-secondary', 'autra-btn-sm'] },
    ]) {
      expect(extractColorVarToken(resolveBorder(btnSpec))).toBe('--widget-line');
      expect(extractColorVarToken(resolveBorder({ ...btnSpec, pseudo: 'hover' }))).toBe(
        '--button-secondary-border-hover',
      );
      expect(extractColorVarToken(resolveBorder({ ...btnSpec, pseudo: 'active' }))).toBe(
        '--button-secondary-border-active',
      );
    }

    // 2. SelectField renders Radix Select.Trigger as <button class="select-trigger ...">.
    //    Verify resting, hover, and active across normal, compact, open, and invalid states.
    const selectStates = [
      {
        label: 'normal rest',
        spec: { tag: 'button', classes: ['select-trigger'] },
        expectedToken: '--border-control',
      },
      {
        label: 'normal hover',
        spec: { tag: 'button', classes: ['select-trigger'], pseudo: 'hover' },
        expectedToken: '--border-strong',
      },
      {
        label: 'normal active',
        spec: { tag: 'button', classes: ['select-trigger'], pseudo: 'active' },
        expectedToken: '--border-control',
      },
      {
        label: 'compact rest',
        spec: { tag: 'button', classes: ['select-trigger', 'is-compact'] },
        expectedToken: '--border-control',
      },
      {
        label: 'compact hover',
        spec: { tag: 'button', classes: ['select-trigger', 'is-compact'], pseudo: 'hover' },
        expectedToken: '--border-strong',
      },
      {
        label: 'compact active',
        spec: { tag: 'button', classes: ['select-trigger', 'is-compact'], pseudo: 'active' },
        expectedToken: '--border-control',
      },
      {
        label: 'open rest',
        spec: { tag: 'button', classes: ['select-trigger'], attrs: { 'data-state': 'open' } },
        expectedToken: '--input-focus-border',
      },
      {
        label: 'open hover',
        spec: {
          tag: 'button',
          classes: ['select-trigger'],
          attrs: { 'data-state': 'open' },
          pseudo: 'hover',
        },
        expectedToken: '--input-focus-border',
      },
      {
        label: 'open active',
        spec: {
          tag: 'button',
          classes: ['select-trigger'],
          attrs: { 'data-state': 'open' },
          pseudo: 'active',
        },
        expectedToken: '--input-focus-border',
      },
      {
        label: 'invalid rest',
        spec: { tag: 'button', classes: ['select-trigger'], attrs: { 'aria-invalid': 'true' } },
        expectedToken: '--error',
      },
      {
        label: 'invalid hover',
        spec: {
          tag: 'button',
          classes: ['select-trigger'],
          attrs: { 'aria-invalid': 'true' },
          pseudo: 'hover',
        },
        expectedToken: '--error',
      },
      {
        label: 'invalid active',
        spec: {
          tag: 'button',
          classes: ['select-trigger'],
          attrs: { 'aria-invalid': 'true' },
          pseudo: 'active',
        },
        expectedToken: '--error',
      },
    ];

    for (const { label, spec, expectedToken } of selectStates) {
      const borderToken = extractColorVarToken(resolveBorder(spec));
      const bgToken = extractColorVarToken(resolveBg(spec));
      expect(borderToken, `SelectField ${label} border token`).toBe(expectedToken);
      expect(bgToken, `SelectField ${label} background token`).toBe('--input');

      for (const preset of THEME_PRESET_IDS) {
        for (const mode of ['dark', 'light']) {
          const { palette: p } = resolveThemePalette(preset, mode, {}, { autoAdjustAccent: false });
          const borderHex = resolvePaletteColorToken(borderToken, p);
          expect(borderHex, `${preset}:${mode} ${label} hex`).toMatch(/^#[0-9A-F]{6}$/);
          for (const bgHex of [p.input, p.canvas, p.well, p.shell, p.raised]) {
            const ratio = contrastRatio(borderHex, bgHex);
            expect(
              ratio,
              `${preset}:${mode} SelectField ${label} (${borderToken}=${borderHex} vs ${bgHex}) = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });

  test('preserves WCAG AA contrast across all 10 built-in palettes including 40% unconfigured card background and inline conflict ink', () => {
    for (const preset of THEME_PRESET_IDS) {
      for (const mode of ['dark', 'light']) {
        const { ok, palette: p } = resolveThemePalette(
          preset,
          mode,
          {},
          { autoAdjustAccent: false },
        );
        expect(ok).toBe(true);

        // 1. Border-control and focus remain >= 3:1 across canvas, shell, well, raised, selection.
        for (const bg of [p.shell, p.well, p.canvas, p.raised, p.selection]) {
          expect(
            contrastRatio(p.borderControl, bg),
            `${preset}:${mode} borderControl`,
          ).toBeGreaterThanOrEqual(3);
          expect(contrastRatio(p.focus, bg), `${preset}:${mode} focus`).toBeGreaterThanOrEqual(3);
          expect(
            contrastRatio(p.conflict, bg),
            `${preset}:${mode} conflict-fg`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.warning, bg), `${preset}:${mode} warning`).toBeGreaterThanOrEqual(
            4.5,
          );
        }

        // 2. Unconfigured module background: color-mix(in srgb, var(--card) 40%, var(--canvas))
        //    In base.css, --card === --raised across all 10 presets.
        const unconfiguredBg = mixSrgb(p.canvas, p.raised, 0.4);
        const secondaryRatio = contrastRatio(p.secondary, unconfiguredBg);
        const textRatio = contrastRatio(p.text, unconfiguredBg);
        expect(
          secondaryRatio,
          `${preset}:${mode} secondary on arch-unconfigured-bg (${secondaryRatio.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(6.0);
        expect(
          textRatio,
          `${preset}:${mode} text on arch-unconfigured-bg (${textRatio.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(7.0);

        // 3. Derived secondary hover/active borders stay strictly between widgetLine and borderControl.
        const hoverBorder = mixSrgb(p.widgetLine, p.borderControl, 0.25);
        const activeBorder = mixSrgb(p.widgetLine, p.borderControl, 0.5);
        expect(hoverBorder).toMatch(/^#[0-9A-F]{6}$/);
        expect(activeBorder).toMatch(/^#[0-9A-F]{6}$/);
        expect(BUILT_IN_THEMES[preset][mode].borderControl).toBe(p.borderControl);
      }
    }
  });

  test('grades page header actions across Architecture, Communication, Diagnostics, and Testbench', () => {
    const canFd = buildCanFdStressScenario({ withOverlap: true });
    const assembly = buildMultiSwcAssemblyProjection();

    // 1. Architecture header: Import DBC, Export DBC, ECUC Tree are all ghost sm; 0 primary buttons.
    const archView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ArchitectureCanvas, {
          controller: mockController({
            projection: canFd.projection,
            assemblyProjection: assembly,
          }),
        }),
      ),
    );
    const archHeader = archView.container.querySelector('.autra-page-header');
    const archButtons = [...archHeader.querySelectorAll('.autra-page-actions button.autra-btn')];
    expect(archButtons.length).toBe(3);
    for (const btn of archButtons) {
      expect(btn.dataset.variant).toBe('ghost');
      expect(btn.dataset.size).toBe('sm');
    }
    expect(archHeader.querySelectorAll('.autra-btn-primary').length).toBe(0);
    archView.unmount();

    // 2. Communication header: DBC Delta Update is secondary sm; Import LDF / Export DBC / ECUC Tree are ghost sm.
    const commView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommunicationView, {
          controller: mockController({ projection: canFd.projection }),
        }),
      ),
    );
    const commHeader = commView.container.querySelector('.comm-page-header');
    expect(within(commHeader).getByTestId('comm-dbc-delta-btn').dataset.variant).toBe('secondary');
    expect(within(commHeader).getByTestId('comm-dbc-delta-btn').dataset.size).toBe('sm');
    expect(within(commHeader).getByTestId('comm-import-ldf-btn').dataset.variant).toBe('ghost');
    expect(within(commHeader).getByTestId('comm-import-ldf-btn').dataset.size).toBe('sm');
    const commHeaderBtns = [...commHeader.querySelectorAll('.autra-page-actions button.autra-btn')];
    expect(commHeaderBtns.map((b) => `${b.dataset.variant}:${b.dataset.size}`)).toEqual([
      'secondary:sm',
      'ghost:sm',
      'ghost:sm',
      'ghost:sm',
    ]);
    commView.unmount();

    // 3. Diagnostics header: Export ODX / Open Testbench / Open ECUC are ghost sm.
    const diagProj = buildDiagnosticsStressProjection();
    const diagView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(DiagnosticsView, {
          controller: mockController({ projection: diagProj }),
        }),
      ),
    );
    const diagHeader = diagView.container.querySelector('.autra-page-header');
    for (const id of ['diag-export-odx', 'diag-open-testbench', 'diag-open-ecuc']) {
      const btn = within(diagHeader).getByTestId(id);
      expect(btn.dataset.variant).toBe('ghost');
      expect(btn.dataset.size).toBe('sm');
    }
    diagView.unmount();

    // 4. Testbench header: Toolchain chip is ghost sm; Rebuild / Restart / Reset NV / Stop are secondary sm; Start is primary sm.
    const tbRunning = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(TestbenchView, {
          controller: mockController({
            workspace: canFd.workspace,
            projection: diagProj,
            testbenchSnapshot: {
              state: 'running',
              freshness: 'fresh',
              nvStoreActive: true,
              catalog: {
                persistenceEnabled: true,
                channels: [],
                frames: [],
                diagnostic: null,
              },
              epochMs: 1200,
              session: 'default',
              securityLevel: 0,
              dtcSettingOn: true,
              channels: [],
              frames: [],
              udsHistory: [],
              dtcs: [],
              logs: [],
              externalChanges: [],
            },
          }),
        }),
      ),
    );
    const tbHeader = tbRunning.container.querySelector('.autra-page-header');
    expect(within(tbHeader).getByTestId('tb-doctor-chip').dataset.variant).toBe('ghost');
    expect(within(tbHeader).getByTestId('tb-doctor-chip').dataset.size).toBe('sm');
    for (const id of ['tb-rebuild-btn', 'tb-restart-btn', 'tb-reset-nv-btn', 'tb-stop-btn']) {
      const btn = within(tbHeader).getByTestId(id);
      expect(btn.dataset.variant, id).toBe('secondary');
      expect(btn.dataset.size, id).toBe('sm');
    }
    expect(tbHeader.querySelectorAll('.autra-btn-primary').length).toBeLessThanOrEqual(1);
    tbRunning.unmount();
  });
});

describe('Issue #1351-2: Architecture card pixel-accurate middle ellipsis, 2-line SWC paths, unconfigured contrast, and BSW alignment', () => {
  const fixedMonoMeasure =
    (charPx = 7.2) =>
    (s) =>
      Array.from(s).length * charPx;

  test('lastNonEmptyPathSegment extracts structured path tail without parsing parentheses', () => {
    expect(lastNonEmptyPathSegment('/Application/Comp/SensorFrontLeftWheelSpeed_Instance_A')).toBe(
      'SensorFrontLeftWheelSpeed_Instance_A',
    );
    expect(lastNonEmptyPathSegment('/Application/Comp/InstA///')).toBe('InstA');
    expect(lastNonEmptyPathSegment('///')).toBeNull();
    expect(lastNonEmptyPathSegment(null)).toBeNull();
    // Never strips parentheses from an explicit segment name if the segment itself contains them.
    expect(lastNonEmptyPathSegment('/App/Weird(Name)')).toBe('Weird(Name)');
  });

  test('fitMiddleEllipsis triggers strictly above +1px tolerance, keeps short names intact, and preserves tail distinguishability', () => {
    const measure = fixedMonoMeasure(8);

    // Fits within +1px tolerance -> NEVER truncates.
    expect(fitMiddleEllipsis('OsekNm', 48, measure)).toEqual({ text: 'OsekNm', truncated: false });
    expect(fitMiddleEllipsis('OsekNm', 47, measure)).toEqual({ text: 'OsekNm', truncated: false });
    // Exceeds by >1px (48 > 46 + 1) -> truncates with literal '...'
    const narrow = fitMiddleEllipsis('SensorFrontLeftWheelSpeed_Instance_A', 200, measure);
    expect(narrow.truncated).toBe(true);
    expect(narrow.text).toContain('...');
    expect(narrow.text).not.toContain('…');
    expect(measure(narrow.text)).toBeLessThanOrEqual(200);

    // Same-prefix / different-suffix instances stay distinguishable with >= 6 tail chars.
    const a = fitMiddleEllipsis('SensorFrontLeftWheelSpeed_Instance_A', 200, measure);
    const b = fitMiddleEllipsis('SensorFrontLeftWheelSpeed_Instance_B', 200, measure);
    expect(a.text).not.toBe(b.text);
    expect(a.text.split('...')[1].length).toBeGreaterThanOrEqual(6);
    expect(b.text.split('...')[1].length).toBeGreaterThanOrEqual(6);
    expect(a.text.endsWith('stance_A')).toBe(true);
    expect(b.text.endsWith('stance_B')).toBe(true);

    // Qualified path keeps complete final `/` segment when room allows (~60/40 balance).
    const pathRes = fitMiddleEllipsis(
      '/Application/SwComponentTypes/WheelSpeed',
      224, // 28 chars * 8px
      measure,
    );
    expect(pathRes.truncated).toBe(true);
    expect(pathRes.text.endsWith('/WheelSpeed')).toBe(true);
    expect(pathRes.text.startsWith('/Application')).toBe(true);
    expect(measure(pathRes.text)).toBeLessThanOrEqual(224);

    // Narrow & short-name boundary cases: once measured width > maxWidth + 1, NEVER return truncated: false
    // and NEVER exceed maxWidth (eliminates silent overflow:hidden clipping without Tooltip).
    // 1. 0px available width with positive text measurement -> truncated: true & fits 0px.
    const zeroPx = fitMiddleEllipsis('PduR', 0, measure);
    expect(zeroPx).toEqual({ text: '', truncated: true });
    expect(measure(zeroPx.text)).toBeLessThanOrEqual(0);
    // Unmeasured zero-width fallback measurer at 0px stays untouched.
    expect(fitMiddleEllipsis('PduR', 0, () => 0)).toEqual({ text: 'PduR', truncated: false });

    // 2. Below ellipsis width (measure('...') = 24px): must NOT return overflowing '...'.
    for (const width of [4, 8, 12, 16, 20, 23]) {
      const ultra = fitMiddleEllipsis('PduR', width, measure);
      expect(ultra.truncated, `width=${width}`).toBe(true);
      expect(ultra.text, `width=${width}`).not.toBe('...');
      expect(ultra.text, `width=${width}`).not.toContain('…');
      expect(measure(ultra.text), `width=${width}`).toBeLessThanOrEqual(width);
    }

    // 3. Exactly ellipsis width (24px) & 4-char short name overflowing (PduR = 32px @ 24px / 28px).
    expect(fitMiddleEllipsis('PduR', 24, measure)).toEqual({ text: '...', truncated: true });
    expect(fitMiddleEllipsis('PduR', 28, measure)).toEqual({ text: '...', truncated: true });
    expect(fitMiddleEllipsis('PduR', 31, measure)).toEqual({ text: 'PduR', truncated: false });
    expect(fitMiddleEllipsis('SensorFrontLeftWheelSpeed', 24, measure)).toEqual({
      text: '...',
      truncated: true,
    });

    // 4. Short 4-char wide proportional identifier with room for prefix + '...'.
    const propMeasure = (s) => Array.from(s).reduce((sum, ch) => sum + (ch === '.' ? 4 : 14), 0);
    const propShort = fitMiddleEllipsis('WWWW', 42, propMeasure);
    expect(propShort).toEqual({ text: 'WW...', truncated: true });
    expect(propMeasure(propShort.text)).toBeLessThanOrEqual(42);
  });

  test('renders 2-line SWC cards from structured instancePath/typePath, omits type line on BSW cards, and exposes Tooltip + full accessible name on truncation', () => {
    const canFd = buildCanFdStressScenario({ withOverlap: false });
    const assembly = buildMultiSwcAssemblyProjection();

    // Verify model no longer concatenates " (TypeShort)" into swc.name for shared types.
    const tree = groupedObjectTree(canFd.projection.objects);
    const comm = buildCommunicationModel(canFd.projection, null, [], new Map(), new Map());
    const diag = buildDiagnosticsModel(canFd.projection, null, []);
    const sched = buildSchedulingModel(canFd.projection, null, [], comm, diag);
    const arch = buildArchitectureModel(
      canFd.projection,
      tree,
      new Map(),
      null,
      comm,
      diag,
      sched,
      [],
      undefined,
      assembly,
    );
    const instA = arch.swcs.find((s) =>
      s.instancePath?.endsWith('SensorFrontLeftWheelSpeed_Instance_A'),
    );
    expect(instA?.name).toBe('SensorFrontLeftWheelSpeed_Instance_A');
    expect(instA?.typePath).toBe(
      '/Application/SwComponentTypes/SensorFrontLeftWheelSpeedProcessingType',
    );

    const ownClientDescBefore = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    const ownScrollDescBefore = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollWidth',
    );

    withMockedElementWidths(
      function () {
        if (this.classList?.contains('mod-name') || this.classList?.contains('mod-type-path')) {
          return 180;
        }
        return 300;
      },
      function () {
        return Array.from(this.dataset?.fullText || this.textContent || '').length * 8;
      },
      () => {
        const view = render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(ArchitectureCanvas, {
              controller: mockController({
                projection: canFd.projection,
                assemblyProjection: assembly,
              }),
            }),
          ),
        );

        const cardA = view.container.querySelector(
          '[data-swc-instance="/Application/VehicleChassisPowertrainComposition/SensorFrontLeftWheelSpeed_Instance_A"]',
        );
        const cardB = view.container.querySelector(
          '[data-swc-instance="/Application/VehicleChassisPowertrainComposition/SensorFrontLeftWheelSpeed_Instance_B"]',
        );
        expect(cardA).not.toBeNull();
        expect(cardB).not.toBeNull();
        expect(cardA.classList.contains('has-type-line')).toBe(true);

        const nameA = cardA.querySelector('.mod-name');
        const nameB = cardB.querySelector('.mod-name');
        const typeA = cardA.querySelector('.mod-type-path');
        expect(nameA.dataset.truncated).toBe('true');
        expect(nameA.textContent).toContain('...');
        expect(nameA.textContent).not.toBe(nameB.textContent);
        expect(typeA.dataset.truncated).toBe('true');
        expect(typeA.textContent).toContain('...');

        // Full accessible name & shared Tooltip payload preserve complete paths & metrics.
        expect(cardA.getAttribute('aria-label')).toContain('SensorFrontLeftWheelSpeed_Instance_A');
        expect(cardA.getAttribute('aria-label')).toContain(
          '/Application/SwComponentTypes/SensorFrontLeftWheelSpeedProcessingType',
        );
        const tipLabel = cardA.getAttribute('data-tooltip-label');
        expect(tipLabel).toContain(
          '/Application/VehicleChassisPowertrainComposition/SensorFrontLeftWheelSpeed_Instance_A',
        );
        expect(tipLabel).toContain(
          '/Application/SwComponentTypes/SensorFrontLeftWheelSpeedProcessingType',
        );

        // Ordinary BSW cards NEVER fabricate a second type-path line and short names never truncate.
        const osCard = view.container.querySelector('.mod-card[data-mod="Os"]');
        expect(osCard.querySelector('.mod-type-path')).toBeNull();
        expect(osCard.querySelector('.mod-name').textContent).toBe('Os');
        expect(osCard.querySelector('.mod-name').dataset.truncated).toBeUndefined();
        expect(osCard.getAttribute('data-tooltip-label')).toBeNull();
        view.unmount();
      },
    );

    // Zero prototype pollution leaked onto HTMLElement.prototype after cleanup.
    expect(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')).toEqual(
      ownClientDescBefore,
    );
    expect(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth')).toEqual(
      ownScrollDescBefore,
    );
  });

  test('narrow BSW card with short name (PduR) + long error count badge still activates shared Tooltip and reserves minimum title width in CSS', () => {
    const canFd = buildCanFdStressScenario({ withOverlap: false });
    const pdurObj = canFd.projection.objects.find((o) => o.shortName === 'PduR');
    expect(pdurObj).toBeTruthy();
    for (let i = 0; i < 12; i += 1) {
      canFd.projection.diagnostics.push({
        scope: 'definition',
        ruleId: `R-PDUR-${i}`,
        code: `PDUR_ERR_${i}`,
        severity: 'error',
        message: `PduR routing error #${i}`,
        remedy: 'Fix routing path',
        file: 'ecuc.arxml',
        path: pdurObj.path,
        objectId: pdurObj.objectId,
        fieldId: null,
        sourceId: 'src-ecuc',
        witness: null,
      });
    }

    // Test both 24px (exact ellipsis width) and 0px (squeezed visible element) on 4-char PduR.
    for (const [narrowWidth, expectedText] of [
      [24, '...'],
      [0, ''],
    ]) {
      withMockedElementWidths(
        function () {
          if (this.classList?.contains('mod-name')) return narrowWidth;
          return 240;
        },
        function () {
          return Array.from(this.dataset?.fullText || this.textContent || '').length * 8;
        },
        () => {
          const view = render(
            React.createElement(
              TooltipProvider,
              null,
              React.createElement(ArchitectureCanvas, {
                controller: mockController({ projection: canFd.projection }),
              }),
            ),
          );
          const pdurCard = view.container.querySelector('.mod-card[data-mod="PduR"]');
          expect(pdurCard).not.toBeNull();
          const errBadge = pdurCard.querySelector(
            '.mod-head-right .autra-badge[data-tone="error"]',
          );
          expect(errBadge).not.toBeNull();
          expect(errBadge.dataset.emphasis).toBe('inline');
          expect(errBadge.textContent).toContain('12');

          const nameEl = pdurCard.querySelector('.mod-name');
          expect(nameEl.dataset.truncated).toBe('true');
          expect(nameEl.textContent).toBe(expectedText);

          // Shared Tooltip is enabled with full module name + error summary.
          const tip = pdurCard.getAttribute('data-tooltip-label');
          expect(tip).toContain('PduR');
          expect(tip).toContain('12');
          expect(pdurCard.getAttribute('aria-label')).toContain('PduR');
          view.unmount();
        },
      );
    }

    // CSS contract: .mod-head guarantees positive minimum title track & bounded badge column.
    const { rules } = parseStylesheetRules(`${baseCss}\n${buttonCss}\n${archCss}`);
    expect(
      resolveCascade(rules, { tag: 'span', classes: ['mod-head'] }, 'grid-template-columns')?.value,
    ).toBe('minmax(min(100%,40px),1fr) minmax(0,auto)');
    expect(
      resolveCascade(rules, { tag: 'span', classes: ['mod-head-right'] }, 'overflow')?.value,
    ).toBe('hidden');
    expect(
      resolveCascade(rules, { tag: 'span', classes: ['mod-head-right'] }, 'min-width')?.value,
    ).toBe('0');
  });

  test('ArchitectureCanvas.css removes single-letter wrap, enforces opacity:1 on unconfigured cards, preserves LinTrcv hover stability, and aligns BSW columns', () => {
    const merged = `${baseCss}\n${buttonCss}\n${archCss}`;
    const { rules } = parseStylesheetRules(merged);

    // 1. .mod-name and .mod-type-path forbid anywhere-wrap and enforce single-line nowrap.
    for (const cls of ['mod-name', 'mod-type-path']) {
      const target = { tag: 'span', classes: [cls] };
      expect(resolveCascade(rules, target, 'white-space')?.value).toBe('nowrap');
      expect(resolveCascade(rules, target, 'overflow')?.value).toBe('hidden');
      expect(resolveCascade(rules, target, 'min-width')?.value).toBe('0');
      expect(resolveCascade(rules, target, 'overflow-wrap')?.value).toBeUndefined();
    }

    // 2. Unconfigured cards: opacity 1, --arch-unconfigured-bg, --line border, weight 400 --secondary text.
    const unconfTarget = {
      tag: 'button',
      classes: ['autra-btn', 'autra-btn-ghost', 'autra-btn-sm', 'mod-card', 'is-unconfigured'],
      attrs: { 'data-size': 'sm' },
      ancestors: [
        { classes: ['arch-stage'] },
        { classes: ['arch-canvas-wrap'] },
        { classes: ['arch-layer'] },
      ],
    };
    expect(resolveCascade(rules, unconfTarget, 'opacity')?.value).toBe('1');
    expect(resolveCascade(rules, unconfTarget, ['background', 'background-color'])?.value).toBe(
      'var(--arch-unconfigured-bg)',
    );
    expect(resolveCascade(rules, unconfTarget, ['border', 'border-color'])?.value).toBe(
      'var(--line)',
    );
    // Hover preserves card bg/border/opacity (LinTrcv assertion) while elevating .mod-name to --text 600.
    const unconfHover = { ...unconfTarget, pseudo: 'hover' };
    expect(resolveCascade(rules, unconfHover, 'opacity')?.value).toBe('1');
    expect(resolveCascade(rules, unconfHover, ['background', 'background-color'])?.value).toBe(
      'var(--arch-unconfigured-bg)',
    );
    expect(resolveCascade(rules, unconfHover, ['border', 'border-color'])?.value).toBe(
      'var(--line)',
    );
    expect(archCss).toMatch(
      /\.is-unconfigured:hover\s+\.mod-name\s*\{[^}]*color:\s*var\(--text\);[^}]*font-weight:\s*var\(--font-weight-semibold\);/s,
    );

    // Focus-visible restores emphasis on unconfigured card.
    expect(
      resolveCascade(rules, { ...unconfTarget, pseudo: 'focus-visible' }, [
        'background',
        'background-color',
      ])?.value,
    ).toBe('var(--card)');

    // .has-hover never dims cards via opacity < 1.
    const hasHoverCard = {
      tag: 'button',
      classes: ['autra-btn', 'autra-btn-ghost', 'autra-btn-sm', 'mod-card'],
      attrs: { 'data-size': 'sm' },
      ancestors: [{ classes: ['arch-stage'] }, { classes: ['arch-canvas-wrap', 'has-hover'] }],
    };
    expect(resolveCascade(rules, hasHoverCard, 'opacity')?.value).toBe('1');

    // 3. BSW subgrid + fallback & min-heights (40px normal, 54px with type line).
    expect(archCss).toContain('@supports (grid-template-rows: subgrid)');
    expect(archCss).toContain('grid-template-rows: subgrid;');
    expect(resolveCascade(rules, unconfTarget, 'min-height')?.value).toBe('40px');
    expect(
      resolveCascade(
        rules,
        { ...unconfTarget, classes: [...unconfTarget.classes, 'has-type-line'] },
        'min-height',
      )?.value,
    ).toBe('54px');
  });
});

describe('Issue #1351-3: Inline conflict badges (Badge emphasis="inline") and single high-emphasis per conflict', () => {
  test('Badge emphasis="inline" renders transparent borderless inline text with 12px icon while preserving default solid pill', () => {
    const merged = `${baseCss}\n${surfacesCss}`;
    const { rules } = parseStylesheetRules(merged);

    const view = render(
      React.createElement(
        'div',
        null,
        React.createElement(
          Badge,
          { tone: 'error', emphasis: 'inline', 'data-testid': 'err-inline' },
          '位重叠',
        ),
        React.createElement(
          Badge,
          { tone: 'warning', emphasis: 'inline', 'data-testid': 'warn-inline' },
          '待确认',
        ),
        React.createElement(Badge, { tone: 'error', 'data-testid': 'err-solid' }, '阻塞'),
      ),
    );
    const errInline = view.getByTestId('err-inline');
    const warnInline = view.getByTestId('warn-inline');
    const errSolid = view.getByTestId('err-solid');

    expect(errInline.dataset.emphasis).toBe('inline');
    expect(errInline.querySelector('span[aria-hidden="true"] svg')).not.toBeNull();
    expect(warnInline.dataset.emphasis).toBe('inline');
    expect(warnInline.querySelector('span[aria-hidden="true"] svg')).not.toBeNull();
    expect(errSolid.dataset.emphasis).toBeUndefined();

    const inlineErrNode = {
      tag: 'span',
      classes: ['autra-badge'],
      attrs: { 'data-tone': 'error', 'data-emphasis': 'inline' },
    };
    expect(resolveCascade(rules, inlineErrNode, 'color')?.value).toBe('var(--conflict-fg)');
    expect(resolveCascade(rules, inlineErrNode, ['background', 'background-color'])?.value).toBe(
      'transparent',
    );
    expect(resolveCascade(rules, inlineErrNode, 'padding')?.value).toBe('0');
    expect(resolveCascade(rules, inlineErrNode, 'border')?.value).toBe('0');
    expect(resolveCascade(rules, inlineErrNode, 'border-radius')?.value).toBe('var(--radius-none)');
    expect(resolveCascade(rules, inlineErrNode, 'box-shadow')?.value).toBe('none');
    expect(resolveCascade(rules, inlineErrNode, 'font-size')?.value).toBe('var(--font-size-xs)');
    expect(resolveCascade(rules, inlineErrNode, 'line-height')?.value).toBe(
      'var(--line-height-sm)',
    );
    expect(resolveCascade(rules, inlineErrNode, 'font-weight')?.value).toBe(
      'var(--font-weight-medium)',
    );
  });

  test('CommunicationView multi-frame conflict screen keeps zero solid red capsules in tabs/rows, removes red row outlines, and keeps 1 BitGrid banner + secondary quick-move', () => {
    const canFd = buildCanFdStressScenario({ withOverlap: true });
    // Add second conflicting frame (overflow) + third frame ECUC error
    const doorPos = canFd.projection.fields.find((f) => f.fieldId === 'f-sig-door-pos');
    doorPos.current = { state: 'explicit', value: { kind: 'integer', lexeme: '60' } };
    canFd.projection.diagnostics.push({
      scope: 'definition',
      ruleId: 'R-COM-TX',
      code: 'COM_TX_ERR',
      severity: 'error',
      message: 'Tx period missing',
      remedy: 'Set period',
      file: 'ecuc.arxml',
      path: '/Configuration/Com/Config/PowertrainCommandFdTx',
      objectId: 'compdu-fd-tx',
      fieldId: null,
      sourceId: 'src-ecuc',
      witness: null,
    });

    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommunicationView, {
          controller: mockController({ projection: canFd.projection }),
        }),
      ),
    );

    // Every error badge across channel tabs, frame list, detail header, signal table, and bitgrid is inline (0 solid red capsules!).
    const errorBadges = [...view.container.querySelectorAll('.autra-badge[data-tone="error"]')];
    expect(errorBadges.length).toBeGreaterThanOrEqual(5);
    for (const badge of errorBadges) {
      expect(badge.dataset.emphasis).toBe('inline');
    }

    // Exactly 1 conflict alert banner (BitGrid overlap alert), and quick-move button is downgraded to secondary.
    const alerts = view.container.querySelectorAll('[role="alert"]');
    expect(alerts.length).toBe(1);
    expect(alerts[0].getAttribute('data-testid')).toBe('bitgrid-overlap-alert');
    expect(view.getByTestId('bitgrid-quick-move-btn').dataset.variant).toBe('secondary');

    // Rx / Tx direction badges remain solid direction badges untouched.
    const rxBadges = [...view.container.querySelectorAll('.autra-badge[data-direction="rx"]')];
    expect(rxBadges.length).toBeGreaterThan(0);
    for (const rx of rxBadges) {
      expect(rx.dataset.emphasis).toBeUndefined();
    }

    // CSS removes repeated red outline on .row-error rows.
    const { rules } = parseStylesheetRules(commCss);
    expect(
      resolveCascade(rules, { tag: 'tr', classes: ['comm-master-row', 'row-error'] }, 'outline')
        ?.value,
    ).toBeUndefined();
  });

  test('CommunicationGatewayPanel keeps cycle alert banner while rendering conflict counts inline and detail issues as a lightweight list without per-item role="alert"', () => {
    const gwProjection = {
      revision: 'gw-1',
      channels: [
        { id: 'Ch0', name: 'CanCh0', controllerPath: '/C/0' },
        { id: 'Ch1', name: 'CanCh1', controllerPath: '/C/1' },
      ],
      pdurEndpoints: [],
      comSignals: [],
      pdurRoutes: [
        {
          path: '/PduR/RouteA',
          shortName: 'RouteA',
          objectId: 'r-a',
          strategy: 'receive_trigger',
          generationSupported: false,
          sourceEndpoint: {
            channelId: 'Ch0',
            channelName: 'CanCh0',
            canIfPduName: 'PduRxA',
            canIfPduPath: '/CanIf/PduRxA',
            canIfPduObjectId: 'p-rx-a',
            canId: 0x100,
            idFormat: 'standard',
            isFd: false,
            length: 8,
          },
          destEndpoint: {
            channelId: 'Ch1',
            channelName: 'CanCh1',
            canIfPduName: 'PduTxA',
            canIfPduPath: '/CanIf/PduTxA',
            canIfPduObjectId: 'p-tx-a',
            canId: 0x200,
            idFormat: 'standard',
            isFd: false,
            length: 8,
          },
          issues: [
            { code: 'GW_CYCLE', severity: 'error', message: 'Cycle detected on RouteA' },
            { code: 'GW_DLC', severity: 'error', message: 'DLC mismatch 8B vs 16B' },
          ],
        },
      ],
      comMappings: [],
      otherRoutes: [],
      cycles: [{ kind: 'pdur', chain: ['CanCh0:PduRxA', 'CanCh1:PduTxA', 'CanCh0:PduRxA'] }],
      canAuthorPdur: true,
      pdurAuthorBlockedReason: null,
      canAuthorComGw: true,
      comGwAuthorBlockedReason: null,
      comGwGenerationSupported: false,
      comGwGenerationNotice: '',
    };
    const model = buildGatewayViewModel(gwProjection, null, null, [], []);
    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommunicationGatewayPanel, {
          controller: mockController({ gatewayProjection: gwProjection }),
          model,
          gwMode: 'pdur',
          onChangeGwMode: vi.fn(),
          selectedRouteId: '/PduR/RouteA',
          onSelectRouteId: vi.fn(),
          sourceChannelFilter: 'ALL',
          onChangeSourceChannel: vi.fn(),
          targetChannelFilter: 'ALL',
          onChangeTargetChannel: vi.fn(),
          idRadix: 'hex',
          sourcePduFilter: null,
          onClearSourcePduFilter: vi.fn(),
          onLocateMatrix: vi.fn(),
          onOpenAddChannel: vi.fn(),
          dbcActionReasonText: undefined,
          gatewayLoading: false,
          gatewayLoadFailed: false,
          gatewayLoadError: null,
        }),
      ),
    );

    // Top cycle banner remains role="alert" (single high-emphasis alert).
    const alerts = view.container.querySelectorAll('[role="alert"]');
    expect(alerts.length).toBe(1);
    expect(alerts[0].getAttribute('data-testid')).toBe('gw-cycle-banner');

    // Detail issues render as lightweight <li> list items (NO repeated Banner/role="alert").
    const issueItems = [
      ...view.container.querySelectorAll('ul.gw-bridge-issues > li.gw-issue-item'),
    ];
    expect(issueItems.length).toBe(2);
    for (const item of issueItems) {
      expect(item.getAttribute('role')).toBeNull();
    }

    // All error badges (route counts + unsupported status) are inline.
    const errBadges = [...view.container.querySelectorAll('.autra-badge[data-tone="error"]')];
    expect(errBadges.length).toBeGreaterThanOrEqual(3);
    for (const badge of errBadges) {
      expect(badge.dataset.emphasis).toBe('inline');
    }

    // Gateway issue CSS uses borderless transparent background.
    const { rules } = parseStylesheetRules(gwCss);
    expect(
      resolveCascade(rules, { tag: 'li', classes: ['gw-issue-item'] }, 'background')?.value,
    ).toBe('transparent');
  });

  test('PortAssemblyPanel blocked rows render inline error badge without per-row role="alert", and SchedulingView keeps projection load failure Banner', async () => {
    const assembly = buildMultiSwcAssemblyProjection();
    const canFd = buildCanFdStressScenario({ withOverlap: false });

    // 1. SchedulingView projection failure keeps load error Banner + retry CTA.
    const failedSched = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(SchedulingView, {
          controller: mockController({
            projection: null,
            projectionStatus: 'error',
            projectionError: 'Assembly read timeout',
          }),
        }),
      ),
    );
    expect(failedSched.getByTestId('sched-assembly-error-banner').getAttribute('role')).toBe(
      'alert',
    );
    expect(failedSched.getByTestId('sched-assembly-retry-btn')).not.toBeNull();
    failedSched.unmount();

    // 2. PortAssemblyPanel blocked candidate row uses emphasis="inline" and zero per-row role="alert".
    const model = buildAssemblyViewModel(assembly, canFd.projection, null);
    const comm = buildCommunicationModel(canFd.projection, null, [], new Map(), new Map());
    const diag = buildDiagnosticsModel(canFd.projection, null, []);
    const sched = buildSchedulingModel(canFd.projection, null, [], comm, diag);
    const sourcePort = model.internalPorts.find((p) => p.isAssemblyOrigin);
    const blockedPort = model.internalPorts.find(
      (p) =>
        p.key !== sourcePort.key && p.port.endpoint.context !== sourcePort.port.endpoint.context,
    );
    const controller = mockController({
      projection: canFd.projection,
      assemblyProjection: assembly,
      loadAssemblyCandidates: vi.fn().mockResolvedValue([
        {
          endpoint: blockedPort.port.endpoint,
          status: 'blocked',
          reason: 'Interface mismatch',
          existingConnector: null,
          objectPath: blockedPort.port.interface,
        },
      ]),
    });

    const asmView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(PortAssemblyPanel, {
          controller,
          model,
          sched,
          mobileRailOpen: false,
          onCloseMobileRail: vi.fn(),
          delegationMode: false,
          onChangeDelegationMode: vi.fn(),
          selectedComposition: model.selectedComposition ?? '',
          onChangeComposition: vi.fn(),
          selectedInstancePath: sourcePort.port.endpoint.context,
          onSelectInstancePath: vi.fn(),
          initialLockEndpoint: sourcePort.port.endpoint,
          initialHighlightConnector: null,
          initialInstanceFilter: null,
          onClearLocateFilter: vi.fn(),
          onJumpToRunnable: vi.fn(),
          onInspectTriggers: vi.fn(),
          onLocateLegacyPort: vi.fn(),
        }),
      ),
    );

    await waitFor(() => {
      const blockedBadges = [
        ...asmView.container.querySelectorAll('.asm-port-badges .autra-badge[data-tone="error"]'),
      ];
      expect(blockedBadges.length).toBeGreaterThanOrEqual(1);
    });
    const blockedBadges = [
      ...asmView.container.querySelectorAll('.asm-port-badges .autra-badge[data-tone="error"]'),
    ];
    for (const badge of blockedBadges) {
      expect(badge.dataset.emphasis).toBe('inline');
    }
    expect(asmView.container.querySelectorAll('.asm-candidates-list [role="alert"]').length).toBe(
      0,
    );
    asmView.unmount();
  });

  test('CommSignalBitGrid keeps 1 alert banner and inline badges on conflict range and local ruler', () => {
    const canFd = buildCanFdStressScenario({ withOverlap: true });
    const comm = buildCommunicationModel(canFd.projection, null, [], new Map(), new Map());
    const frame = comm.frames.find((f) => f.analysis.overlaps.length > 0);
    const overlapIds = new Set(frame.analysis.overlaps.flatMap((o) => o.signals.map((s) => s.id)));
    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommSignalBitGrid, {
          frame,
          selectedSignal: frame.signals[0],
          onSelectSignal: vi.fn(),
          overlapIds,
          overflowIds: new Set(),
          canMoveSelected: true,
          editBlocked: false,
          onMoveSignalToBit: vi.fn(),
        }),
      ),
    );
    expect(view.getByTestId('bitgrid-overlap-alert').getAttribute('role')).toBe('alert');
    expect(view.getByTestId('bitgrid-overlap-range').dataset.emphasis).toBe('inline');
    expect(view.getByTestId('bitgrid-quick-move-btn').dataset.variant).toBe('secondary');
    const rulerBadges = view.getAllByTestId('bit-ruler-conflict-group');
    expect(rulerBadges.length).toBeGreaterThan(0);
    for (const badge of rulerBadges) {
      expect(badge.dataset.emphasis).toBe('inline');
    }

    // Real merged cascade (Surfaces.css + CommunicationView.css in styles.css order):
    // bitgrid-conflict-range and bit-ruler-conflict-badge preserve inline padding:0 & white-space:nowrap,
    // while outer flex wrappers handle wrapping between badges.
    const { rules } = parseStylesheetRules(`${baseCss}\n${surfacesCss}\n${commCss}`);
    for (const extraClass of ['bitgrid-conflict-range', 'bit-ruler-conflict-badge']) {
      const target = {
        tag: 'span',
        classes: ['autra-badge', 'mono', extraClass],
        attrs: { 'data-tone': 'error', 'data-emphasis': 'inline' },
      };
      expect(resolveCascade(rules, target, 'padding')?.value, `${extraClass} padding`).toBe('0');
      expect(
        resolveCascade(rules, target, 'padding-block')?.value,
        `${extraClass} padding-block`,
      ).toBeUndefined();
      expect(resolveCascade(rules, target, 'white-space')?.value, `${extraClass} white-space`).toBe(
        'nowrap',
      );
      expect(
        resolveCascade(rules, target, 'overflow-wrap')?.value,
        `${extraClass} overflow-wrap`,
      ).toBeUndefined();
      expect(
        resolveCascade(rules, target, 'word-break')?.value,
        `${extraClass} word-break`,
      ).toBeUndefined();
      expect(
        resolveCascade(rules, target, ['background', 'background-color'])?.value,
        `${extraClass} background`,
      ).toBe('transparent');
      expect(resolveCascade(rules, target, 'color')?.value, `${extraClass} color`).toBe(
        'var(--conflict-fg)',
      );
    }
    for (const wrapperClass of ['bitgrid-alert-copy', 'bit-ruler-conflict-list']) {
      const wrapper = { tag: 'div', classes: [wrapperClass] };
      expect(resolveCascade(rules, wrapper, 'display')?.value, `${wrapperClass} display`).toBe(
        'flex',
      );
      expect(resolveCascade(rules, wrapper, 'flex-wrap')?.value, `${wrapperClass} flex-wrap`).toBe(
        'wrap',
      );
    }
  });
});
