// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import ts from 'typescript';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { LEGACY_UI_PRIMITIVE_ALLOWLIST } from '../eslint.config.mjs';
import { parseStylesheetRules, resolveCascade } from './support/css-cascade.mjs';
import { previewLanguage, translate } from '../src/i18n';
import { CommandButton } from '../src/app/CommandActions';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { NotificationCenter } from '../src/app/NotificationCenter';
import { WindowControls } from '../src/app/WindowControls';
import { Disclosure } from '../src/shared/ui/Collapsible';
import { VirtualCodeViewer } from '../src/shared/ui/VirtualCodeViewer';
import { TooltipProvider } from '../src/shared/ui/Tooltip';

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    isMaximized: vi.fn().mockResolvedValue(false),
    onResized: vi.fn().mockResolvedValue(() => {}),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
  }),
}));

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

const SRC_ROOT = resolve(import.meta.dirname, '../src');
const readCss = (relPath) => readFileSync(resolve(SRC_ROOT, relPath), 'utf8');
const STYLES_IMPORT_ORDER = [
  ...readCss('styles.css').matchAll(/^@import\s+['"]\.\/([^'"]+)['"];/gm),
].map(([, relPath]) => relPath);
const ALL_SHEETS = STYLES_IMPORT_ORDER.map((path) => ({ path, css: readCss(path) }));
const WAVE3D3_APP_SHEETS = [
  'app/CommandPalette.css',
  'app/Problems.css',
  'app/Responsive.css',
  'app/Shell.css',
  'app/Statusbar.css',
  'app/ToolWindows.css',
  'app/Workspace.css',
];
const WAVE3D3_OWNED_SHEETS = new Set([
  ...WAVE3D3_APP_SHEETS,
  'shared/ui/Primitives.css',
  'shared/ui/VirtualCodeViewer.css',
  'shared/ui/Dialog.css',
]);

const FULL_PARSED = parseStylesheetRules(ALL_SHEETS.map(({ css }) => css).join('\n'));
const BG_PROPS = ['background', 'background-color'];

function mutateOwnedSheets(mutations) {
  const combined = ALL_SHEETS.map(({ path, css }) => {
    const fn = mutations[path];
    if (!fn) return css;
    const next = fn(css);
    expect(next, `Mutation for ${path} must actually change the stylesheet`).not.toBe(css);
    return next;
  }).join('\n');
  return parseStylesheetRules(combined).rules;
}

function rulesAtMediaWidth(rules, width) {
  return rules
    .filter((rule) =>
      rule.atRules.every((header) => {
        const match = /^@media\s*\((min|max)-width:\s*(\d+)px\)$/.exec(header);
        if (!match) return false;
        return match[1] === 'min' ? width >= Number(match[2]) : width <= Number(match[2]);
      }),
    )
    .map((rule) => ({ ...rule, atRules: [] }));
}

function rulesAtContainerWidth(rules, width) {
  return rules
    .filter((rule) =>
      rule.atRules.every((header) => {
        const match = /^@container\s*\((min|max)-width:\s*(\d+)px\)$/.exec(header);
        if (!match) return false;
        return match[1] === 'min' ? width >= Number(match[2]) : width <= Number(match[2]);
      }),
    )
    .map((rule) => ({ ...rule, atRules: [] }));
}

const el = (classes, attrs = {}, extra = {}) => ({
  classes: classes ? classes.split(/\s+/).filter(Boolean) : [],
  attrs,
  ...extra,
});

const btn = (classes, ancestors = [], attrs = {}, extra = {}) => ({
  tag: 'button',
  classes: ['autra-btn', ...classes.split(/\s+/).filter(Boolean)],
  attrs,
  ancestors,
  ...extra,
});

const resolveVal = (target, prop, rules = FULL_PARSED.rules) =>
  resolveCascade(rules, target, prop)?.value;

function findColorMixDeclarations(cssText) {
  return parseStylesheetRules(cssText)
    .allDeclarations.filter((d) => /color-mix\s*\(/i.test(d.val))
    .map((d) => ({ prop: d.prop, atRules: d.atRules }));
}

function findLeftAccentStripes(cssText) {
  return parseStylesheetRules(cssText).allDeclarations.filter(
    (d) =>
      (d.prop === 'border-left' && /\b(?:2|3|4)px\s+solid\b/i.test(d.val)) ||
      (d.prop === 'border-left-width' && /^(?:2|3|4)px$/i.test(d.val)) ||
      (d.prop === 'box-shadow' && /\binset\s+(?:2|3|4)px\s+0\b/i.test(d.val)),
  );
}

function readExportedCssAllowlistEntries(sourceText) {
  const sf = ts.createSourceFile('css-tokens.test.mjs', sourceText, ts.ScriptTarget.Latest, true);
  let found = null;
  const visit = (node) => {
    if (
      ts.isVariableStatement(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === 'LEGACY_CSS_STRICT_ALLOWLIST') {
          const init = decl.initializer;
          if (init && ts.isNewExpression(init) && init.expression.getText(sf) === 'Set') {
            const arg = init.arguments?.[0];
            if (!arg) {
              found = [];
            } else if (ts.isArrayLiteralExpression(arg)) {
              found = arg.elements.map((e) => e.getText(sf));
            } else {
              found = [arg.getText(sf)];
            }
          } else if (init && ts.isArrayLiteralExpression(init)) {
            found = init.elements.map((e) => e.getText(sf));
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe('Wave 3D-3: Permanent Zero-Drift Lock (0/0 Legacy Allowlists) & Shell Cascade', () => {
  test('BOTH legacy anti-drift allowlists are permanently empty (0 / 0) and full 44-stylesheet manifest includes all Wave 3D-3 CSS', () => {
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).toEqual([]);
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).toHaveLength(0);

    const cssTokensSource = readFileSync(
      resolve(import.meta.dirname, 'css-tokens.test.mjs'),
      'utf8',
    );
    const cssAllowlist = readExportedCssAllowlistEntries(cssTokensSource);
    expect(cssAllowlist).toEqual([]);
    expect(cssAllowlist).toHaveLength(0);
    // Negative mutation proof: re-adding an app stylesheet to LEGACY_CSS_STRICT_ALLOWLIST is caught.
    const mutatedCssAllowlist = readExportedCssAllowlistEntries(
      cssTokensSource.replace(
        'export const LEGACY_CSS_STRICT_ALLOWLIST = new Set([]);',
        "export const LEGACY_CSS_STRICT_ALLOWLIST = new Set(['app/Shell.css']);",
      ),
    );
    expect(mutatedCssAllowlist).toHaveLength(1);

    expect(STYLES_IMPORT_ORDER).toHaveLength(45);
    for (const sheet of WAVE3D3_OWNED_SHEETS) {
      expect(STYLES_IMPORT_ORDER, sheet).toContain(sheet);
    }
  });

  test('all Wave 3D-3 stylesheets have zero color-mix() (including inside @media/@container) and zero 2-4px left accent stripes, with mutation proofs', () => {
    for (const { path, css } of ALL_SHEETS) {
      if (!WAVE3D3_OWNED_SHEETS.has(path)) continue;
      expect(findColorMixDeclarations(css), `${path} color-mix()`).toEqual([]);
      expect(findLeftAccentStripes(css), `${path} left accent stripe`).toEqual([]);
    }

    // Negative mutation proofs: nested @media / @container color-mix() and 3px left accent stripes MUST be caught.
    for (const wrapper of ['@media (max-width: 1250px)', '@container (max-width: 880px)']) {
      const mutated = `${wrapper} { .notice-toast { background: color-mix(in srgb, var(--error) 12%, transparent); } }`;
      expect(findColorMixDeclarations(mutated).map((d) => d.prop)).toContain('background');
    }
    expect(
      findLeftAccentStripes('.notice-toast { border-left: 3px solid var(--error); }'),
    ).toHaveLength(1);
    expect(
      findLeftAccentStripes('.notice-toast { box-shadow: inset 3px 0 0 var(--error); }'),
    ).toHaveLength(1);
  });

  test('Shell, Statusbar, CommandPalette, Problems, ToolWindows, Workspace, and Shared UI survive full 41-sheet cascade and catch owned-rule mutations', () => {
    // 1. Shell geometry & active/pressed/danger/unavailable button specificity
    expect(resolveVal(el('menubar', {}, { tag: 'header' }), 'height')).toBe('40px');
    expect(resolveVal(el('document-tabs'), 'min-height')).toBe('35px');
    expect(
      resolveVal(
        el('', { role: 'presentation' }, { ancestors: [el('document-tabs')] }),
        'border-right',
      ),
    ).toBe('1px solid var(--line)');

    const navActiveHover = btn(
      'autra-btn-ghost autra-btn-lg nav-rail-item',
      [el('tool-rail')],
      { 'aria-pressed': 'true' },
      { pseudo: 'hover' },
    );
    expect(resolveVal(navActiveHover, BG_PROPS)).toBe('var(--selection)');
    expect(resolveVal(navActiveHover, 'color')).toBe('var(--selection-text)');

    const drawerActiveHover = btn(
      'autra-btn-ghost autra-btn-sm drawer-toggle-btn',
      [el('topbar-layout-group')],
      { 'aria-pressed': 'true' },
      { pseudo: 'hover' },
    );
    expect(resolveVal(drawerActiveHover, BG_PROPS)).toBe('var(--selection)');

    const winCloseHover = btn(
      'autra-btn-ghost autra-btn-sm window-control window-close',
      [el('window-controls')],
      {},
      { pseudo: 'hover' },
    );
    const winCloseActive = btn(
      'autra-btn-ghost autra-btn-sm window-control window-close',
      [el('window-controls')],
      {},
      { pseudo: 'active' },
    );
    const winCloseDisabledHover = btn(
      'autra-btn-ghost autra-btn-sm window-control window-close',
      [el('window-controls')],
      {},
      { pseudo: 'hover', disabled: true },
    );
    expect(resolveVal(winCloseHover, BG_PROPS)).toBe('var(--danger)');
    expect(resolveVal(winCloseHover, 'color')).toBe('var(--danger-text)');
    expect(resolveVal(winCloseActive, BG_PROPS)).toBe('var(--danger-active)');
    expect(resolveVal(winCloseHover, '-webkit-app-region')).toBe('no-drag');
    expect(resolveVal(winCloseDisabledHover, BG_PROPS)).toBe('transparent');

    const unavailablePrimaryCmd = btn(
      'autra-btn-primary autra-btn-sm is-command-unavailable',
      [el('toolbar-dirty-actions')],
      { 'aria-disabled': 'true' },
    );
    expect(resolveVal(unavailablePrimaryCmd, BG_PROPS)).toBe('var(--hover)');
    expect(resolveVal(unavailablePrimaryCmd, 'color')).toBe('var(--muted)');
    expect(resolveVal(unavailablePrimaryCmd, 'opacity')).toBe('0.65');

    // Owned-rule mutation on Shell.css proves real specificity protection against Button.css (0,5,0)
    const weakenedShell = mutateOwnedSheets({
      'app/Shell.css': (css) =>
        css
          .replace(
            ".tool-rail button.autra-btn.autra-btn-ghost.nav-rail-item[aria-pressed='true'],\n.tool-rail\n  button.autra-btn.autra-btn-ghost.nav-rail-item[aria-pressed='true']:not(:disabled):not(\n    [aria-disabled='true']\n  ):hover",
            ".nav-rail-item[aria-pressed='true'],\n.nav-rail-item[aria-pressed='true']:hover",
          )
          .replace(
            ".window-controls\n  button.autra-btn.autra-btn-ghost.window-close:not(:disabled):not([aria-disabled='true']):hover",
            '.window-close:hover',
          )
          .replace(
            "button.autra-btn.autra-btn-primary.is-command-unavailable[aria-disabled='true']",
            ".is-command-unavailable[aria-disabled='true']",
          ),
    });
    expect(resolveVal(navActiveHover, BG_PROPS, weakenedShell)).toBe('var(--hover)');
    expect(resolveVal(winCloseHover, BG_PROPS, weakenedShell)).toBe('var(--hover)');
    expect(resolveVal(unavailablePrimaryCmd, BG_PROPS, weakenedShell)).toBe('var(--primary)');

    // 2. Statusbar severity colors survive hover & use premixed semantic tokens
    const notifErrorHover = btn(
      'autra-btn-ghost autra-btn-sm statusbar-notif-trigger is-error',
      [el('statusbar')],
      {},
      { pseudo: 'hover' },
    );
    const notifWarnHover = btn(
      'autra-btn-ghost autra-btn-sm statusbar-notif-trigger is-warning',
      [el('statusbar')],
      {},
      { pseudo: 'hover' },
    );
    expect(resolveVal(notifErrorHover, 'color')).toBe('var(--error)');
    expect(resolveVal(notifWarnHover, 'color')).toBe('var(--warning)');
    expect(
      resolveVal(
        el('statusbar-notif-badge', {}, { ancestors: [el('statusbar-notif-trigger is-error')] }),
        BG_PROPS,
      ),
    ).toBe('var(--error-bg)');

    const weakenedStatusbar = mutateOwnedSheets({
      'app/Statusbar.css': (css) =>
        css.replace(
          ".statusbar button.autra-btn.autra-btn-ghost.statusbar-notif-trigger.is-error,\n.statusbar\n  button.autra-btn.autra-btn-ghost.statusbar-notif-trigger.is-error:not(:disabled):not(\n    [aria-disabled='true']\n  ):hover,\n.statusbar button.autra-btn.autra-btn-ghost.statusbar-notif-trigger.is-error.is-open",
          '.statusbar-notif-trigger.is-error,\n.statusbar-notif-trigger.is-error:hover',
        ),
    });
    expect(resolveVal(notifErrorHover, 'color', weakenedStatusbar)).toBe('var(--text)');

    // 3. CommandPalette mode toggle pressed hover survives Button.css
    const paletteModePressedHover = btn(
      'autra-btn-ghost autra-btn-sm palette-mode-btn',
      [el('palette-mode-bar')],
      { 'aria-pressed': 'true' },
      { pseudo: 'hover' },
    );
    expect(resolveVal(paletteModePressedHover, BG_PROPS)).toBe('var(--selection)');
    const weakenedPalette = mutateOwnedSheets({
      'app/CommandPalette.css': (css) =>
        css.replace(
          ".palette-mode-bar button.autra-btn.autra-btn-ghost.palette-mode-btn[aria-pressed='true'],\n.palette-mode-bar\n  button.autra-btn.autra-btn-ghost.palette-mode-btn[aria-pressed='true']:not(:disabled):not(\n    [aria-disabled='true']\n  ):hover",
          ".palette-mode-btn[aria-pressed='true'],\n.palette-mode-btn[aria-pressed='true']:hover",
        ),
    });
    expect(resolveVal(paletteModePressedHover, BG_PROPS, weakenedPalette)).toBe('var(--hover)');

    // 4. Problems severity toggles & multi-line export options (`height: auto`) + disabled hover guard
    const severityPressedHover = btn(
      'autra-btn-ghost autra-btn-sm problem-severity-btn severity-error',
      [el('problem-filters')],
      { 'aria-pressed': 'true' },
      { pseudo: 'hover' },
    );
    const exportOption = btn('autra-btn-ghost autra-btn-md problems-export-option', [
      el('problems-export-options'),
    ]);
    const exportOptionDisabledHover = btn(
      'autra-btn-ghost autra-btn-md problems-export-option',
      [el('problems-export-options')],
      {},
      { pseudo: 'hover', disabled: true },
    );
    expect(resolveVal(severityPressedHover, BG_PROPS)).toBe('var(--selection)');
    expect(resolveVal(exportOption, 'height')).toBe('auto');
    expect(resolveVal(exportOption, 'white-space')).toBe('normal');
    expect(resolveVal(exportOptionDisabledHover, BG_PROPS)).toBe('transparent');

    const exportHead = el(
      'problems-export-head',
      {},
      { ancestors: [el('problems-export-popover')] },
    );
    const exportVerdict = el(
      'problems-export-verdict is-fail',
      {},
      { ancestors: [el('problems-export-popover'), exportHead] },
    );
    const problemGuidance = el(
      'problem-guidance-line',
      {},
      { ancestors: [el('problems-table'), el('problem-message-cell')] },
    );
    const problemImpact = el(
      'problem-impact severity-error',
      {},
      { ancestors: [el('problems-table'), el('problem-message-cell'), problemGuidance] },
    );
    expect(resolveVal(exportHead, 'flex-wrap')).toBe('wrap');
    expect(resolveVal(exportVerdict, 'white-space')).toBe('normal');
    expect(resolveVal(exportVerdict, 'max-width')).toBe('100%');
    expect(resolveVal(exportVerdict, 'min-width')).toBe('0');
    expect(resolveVal(exportVerdict, 'overflow-wrap')).toBe('anywhere');
    expect(resolveVal(problemGuidance, 'flex-wrap')).toBe('wrap');
    expect(resolveVal(problemImpact, 'white-space')).toBe('normal');
    expect(resolveVal(problemImpact, 'min-width')).toBe('0');
    expect(resolveVal(problemImpact, 'overflow-wrap')).toBe('break-word');

    const weakenedProblems = mutateOwnedSheets({
      'app/Problems.css': (css) =>
        css
          .replace(
            '.problems-export-options button.autra-btn.autra-btn-ghost.problems-export-option {\n  display: flex;\n  align-items: flex-start;\n  justify-content: flex-start;\n  width: 100%;\n  height: auto;',
            '.problems-export-options button.autra-btn.autra-btn-ghost.problems-export-option {\n  display: flex;\n  align-items: flex-start;\n  justify-content: flex-start;\n  width: 100%;\n  height: 28px;',
          )
          .replace(
            '.problems-export-verdict {\n  display: inline-flex;\n  align-items: flex-start;\n  gap: 4px;\n  max-width: 100%;\n  min-width: 0;\n  padding: 2px 7px;\n  border-radius: var(--radius-control);\n  font-size: var(--font-size-xs);\n  line-height: var(--line-height-xs);\n  font-weight: var(--font-weight-semibold);\n  white-space: normal;',
            '.problems-export-verdict {\n  display: inline-flex;\n  align-items: flex-start;\n  gap: 4px;\n  max-width: 100%;\n  min-width: 0;\n  padding: 2px 7px;\n  border-radius: var(--radius-control);\n  font-size: var(--font-size-xs);\n  line-height: var(--line-height-xs);\n  font-weight: var(--font-weight-semibold);\n  white-space: nowrap;',
          )
          .replace(
            '.problem-impact {\n  flex: 0 1 auto;\n  min-width: 0;\n  white-space: normal;',
            '.problem-impact {\n  flex: none;\n  min-width: 0;\n  white-space: nowrap;',
          ),
    });
    expect(resolveVal(exportOption, 'height', weakenedProblems)).toBe('28px');
    expect(resolveVal(exportVerdict, 'white-space', weakenedProblems)).toBe('nowrap');
    expect(resolveVal(problemImpact, 'white-space', weakenedProblems)).toBe('nowrap');

    // 5. ToolWindows active tab survives ghost hover & disclosure metrics stay intact
    const activeToolTabHover = btn(
      'autra-btn-ghost autra-btn-sm',
      [el('tool-tabs-list')],
      { 'aria-pressed': 'true' },
      { pseudo: 'hover' },
    );
    expect(resolveVal(activeToolTabHover, BG_PROPS)).toBe('var(--surface)');
    const weakenedToolWindows = mutateOwnedSheets({
      'app/ToolWindows.css': (css) =>
        css.replace(
          ".tool-tabs-list > button.autra-btn.autra-btn-ghost[aria-pressed='true'],\n.tool-tabs-list\n  > button.autra-btn.autra-btn-ghost[aria-pressed='true']:not(:disabled):not(\n    [aria-disabled='true']\n  ):hover",
          ".tool-tabs-list > button[aria-pressed='true'],\n.tool-tabs-list > button[aria-pressed='true']:hover",
        ),
    });
    expect(resolveVal(activeToolTabHover, BG_PROPS, weakenedToolWindows)).toBe('var(--hover)');

    // 6. VirtualCodeViewer virtual spacer & window offsets survive full 41-sheet cascade (zero collision)
    const vcvSpacer = el('vcv-spacer', {}, { ancestors: [el('vcv-viewport')] });
    const vcvWindow = el('vcv-window', {}, { ancestors: [el('vcv-viewport'), vcvSpacer] });
    expect(resolveVal(vcvSpacer, 'height')).toBe('var(--vcv-spacer-height,0px)');
    expect(resolveVal(vcvWindow, 'transform')).toBe('translateY(var(--vcv-window-offset-y,0px))');

    const brokenVcv = mutateOwnedSheets({
      'shared/ui/VirtualCodeViewer.css': (css) =>
        css.replace('height: var(--vcv-spacer-height, 0px);', 'height: 0px;'),
    });
    expect(resolveVal(vcvSpacer, 'height', brokenVcv)).toBe('0px');

    // 7. Disclosure trigger keeps height: auto and transparent hover
    const disclosureTriggerHover = btn(
      'autra-btn-ghost autra-btn-sm disclosure-trigger',
      [el('disclosure')],
      {},
      { pseudo: 'hover' },
    );
    expect(resolveVal(disclosureTriggerHover, 'height')).toBe('auto');
    expect(resolveVal(disclosureTriggerHover, BG_PROPS)).toBe('transparent');
  });

  test('@media (1250/960/840/820/760/740px) and @container (880/800px) responsive rules survive full 41-sheet order with owned-rule mutation proofs', () => {
    // 1250px: expanded rail shrinks to 46px with corner-badge ECU dot and Problems red dot
    const expandedRail = el('tool-rail is-expanded');
    const expandedDot = el('nav-rail-ecu-dot is-running', {}, { ancestors: [expandedRail] });
    const expandedProblemsBadge = el('nav-rail-badge mono', {}, { ancestors: [expandedRail] });
    const expandedProblemsCount = el(
      'nav-rail-badge-count',
      {},
      { ancestors: [expandedRail, expandedProblemsBadge] },
    );
    expect(resolveVal(expandedRail, 'width', rulesAtMediaWidth(FULL_PARSED.rules, 1251))).toBe(
      '186px',
    );
    expect(resolveVal(expandedRail, 'width', rulesAtMediaWidth(FULL_PARSED.rules, 1250))).toBe(
      '46px',
    );
    expect(resolveVal(expandedDot, 'position', rulesAtMediaWidth(FULL_PARSED.rules, 1251))).toBe(
      'static',
    );
    expect(resolveVal(expandedDot, 'position', rulesAtMediaWidth(FULL_PARSED.rules, 1250))).toBe(
      'absolute',
    );
    expect(
      resolveVal(expandedProblemsBadge, 'position', rulesAtMediaWidth(FULL_PARSED.rules, 1251)),
    ).toBe('static');
    expect(
      resolveVal(expandedProblemsBadge, 'width', rulesAtMediaWidth(FULL_PARSED.rules, 1251)),
    ).toBe('auto');
    expect(
      resolveVal(expandedProblemsCount, 'display', rulesAtMediaWidth(FULL_PARSED.rules, 1251)),
    ).toBeUndefined();
    expect(
      resolveVal(expandedProblemsBadge, 'position', rulesAtMediaWidth(FULL_PARSED.rules, 1250)),
    ).toBe('absolute');
    expect(
      resolveVal(expandedProblemsBadge, 'width', rulesAtMediaWidth(FULL_PARSED.rules, 1250)),
    ).toBe('7px');
    expect(
      resolveVal(expandedProblemsBadge, 'height', rulesAtMediaWidth(FULL_PARSED.rules, 1250)),
    ).toBe('7px');
    expect(
      resolveVal(expandedProblemsBadge, 'padding', rulesAtMediaWidth(FULL_PARSED.rules, 1250)),
    ).toBe('0');
    expect(
      resolveVal(expandedProblemsCount, 'display', rulesAtMediaWidth(FULL_PARSED.rules, 1250)),
    ).toBe('none');

    // 960px: breadcrumb crumbs + separators hide
    const crumbBtn = btn('autra-btn-ghost autra-btn-sm crumb-btn', [el('breadcrumb-bar')]);
    const crumbSep = el('crumb-sep', {}, { ancestors: [el('breadcrumb-bar')] });
    expect(resolveVal(crumbBtn, 'display', rulesAtMediaWidth(FULL_PARSED.rules, 961))).toBe(
      'inline-flex',
    );
    expect(resolveVal(crumbBtn, 'display', rulesAtMediaWidth(FULL_PARSED.rules, 960))).toBe('none');
    expect(resolveVal(crumbSep, 'display', rulesAtMediaWidth(FULL_PARSED.rules, 960))).toBe('none');

    // 840px: inactive document tab compacts to shrinkable block ellipsis without overflowing Button flex-shrink: 0
    const docTabWrap = el('', { role: 'presentation' }, { ancestors: [el('document-tabs')] });
    const docTab = btn(
      'autra-btn-ghost autra-btn-md project-tab',
      [el('document-tabs'), el('', { role: 'presentation' })],
      { role: 'tab' },
    );
    const docTabAncestor = el(
      'autra-btn autra-btn-ghost autra-btn-md project-tab',
      { role: 'tab' },
      { tag: 'button' },
    );
    const docTabContent = el(
      'autra-btn-content',
      {},
      { ancestors: [el('document-tabs'), el('', { role: 'presentation' }), docTabAncestor] },
    );
    const docTabLabel = el(
      'autra-btn-label',
      {},
      {
        ancestors: [
          el('document-tabs'),
          el('', { role: 'presentation' }),
          docTabAncestor,
          el('autra-btn-content'),
        ],
      },
    );
    const rulesAt841 = rulesAtMediaWidth(FULL_PARSED.rules, 841);
    const rulesAt840 = rulesAtMediaWidth(FULL_PARSED.rules, 840);
    expect(resolveVal(docTabWrap, 'overflow', rulesAt841)).toBeUndefined();
    expect(resolveVal(docTabWrap, 'overflow', rulesAt840)).toBe('hidden');
    expect(resolveVal(docTab, 'display', rulesAt841)).toBe('inline-flex');
    expect(resolveVal(docTab, 'display', rulesAt840)).toBe('block');
    expect(resolveVal(docTab, 'flex', rulesAt840)).toBe('1 1 auto');
    expect(resolveVal(docTabContent, 'display', rulesAt841)).toBe('inline-flex');
    expect(resolveVal(docTabContent, 'overflow', rulesAt841)).toBeUndefined();
    expect(resolveVal(docTabContent, 'text-overflow', rulesAt841)).toBeUndefined();
    expect(resolveVal(docTabContent, 'display', rulesAt840)).toBe('block');
    expect(resolveVal(docTabContent, 'overflow', rulesAt840)).toBe('hidden');
    expect(resolveVal(docTabContent, 'text-overflow', rulesAt840)).toBe('ellipsis');
    expect(resolveVal(docTabLabel, 'display', rulesAt841)).toBe('inline-flex');
    expect(resolveVal(docTabLabel, 'display', rulesAt840)).toBe('inline');

    const clippedTabContent = mutateOwnedSheets({
      'app/Workspace.css': (css) =>
        css.replace(
          ".document-tabs [role='presentation']:not(.active) [role='tab'] > .autra-btn-content {\n    display: block;\n    overflow: hidden;\n    text-overflow: ellipsis;",
          ".document-tabs [role='presentation']:not(.active) [role='tab'] > .autra-btn-content {\n    display: block;\n    overflow: hidden;\n    text-overflow: clip;",
        ),
    });
    expect(
      resolveVal(docTabContent, 'text-overflow', rulesAtMediaWidth(clippedTabContent, 840)),
    ).toBe('clip');

    // 820px: window controls shrink from 44px to 34px
    const winBtn = btn('autra-btn-ghost autra-btn-sm window-control', [el('window-controls')]);
    expect(resolveVal(winBtn, 'width', rulesAtMediaWidth(FULL_PARSED.rules, 821))).toBe('44px');
    expect(resolveVal(winBtn, 'width', rulesAtMediaWidth(FULL_PARSED.rules, 820))).toBe('34px');

    // 760px: preview dialog stacks into single column
    const previewLayout = el('preview-layout', {}, { ancestors: [el('project-preview-dialog')] });
    expect(
      resolveVal(previewLayout, 'grid-template-columns', rulesAtMediaWidth(FULL_PARSED.rules, 761)),
    ).toBe('196px minmax(0,1fr)');
    expect(
      resolveVal(previewLayout, 'grid-template-columns', rulesAtMediaWidth(FULL_PARSED.rules, 760)),
    ).toBe('minmax(0,1fr)');

    // 740px: settings layout tab gap compacts
    const settingsTabContent = el(
      'autra-btn-content',
      {},
      {
        ancestors: [el('settings-layout'), el('project-tab')],
      },
    );
    expect(resolveVal(settingsTabContent, 'gap', rulesAtMediaWidth(FULL_PARSED.rules, 741))).toBe(
      'var(--space-2)',
    );
    expect(resolveVal(settingsTabContent, 'gap', rulesAtMediaWidth(FULL_PARSED.rules, 740))).toBe(
      'var(--space-1)',
    );

    // @container 880px / 800px: only text labels hide while <Button> icons stay visible
    const validateLabel = el(
      'tool-header-validate-label',
      {},
      {
        ancestors: [el('tool-header-actions'), el('tool-header-validate')],
      },
    );
    const validateIcon = el(
      'autra-btn-icon',
      {},
      {
        ancestors: [el('tool-header-actions'), el('tool-header-validate')],
      },
    );
    expect(resolveVal(validateLabel, 'width', rulesAtContainerWidth(FULL_PARSED.rules, 880))).toBe(
      '1px',
    );
    expect(resolveVal(validateIcon, 'display', rulesAtContainerWidth(FULL_PARSED.rules, 880))).toBe(
      'inline-flex',
    );

    const updateLabel = el(
      'statusbar-update-label',
      {},
      {
        ancestors: [el('statusbar'), el('statusbar-update-btn')],
      },
    );
    const updateIcon = el(
      'autra-btn-icon',
      {},
      {
        ancestors: [el('statusbar'), el('statusbar-update-btn')],
      },
    );
    expect(resolveVal(updateLabel, 'display', rulesAtContainerWidth(FULL_PARSED.rules, 880))).toBe(
      'none',
    );
    expect(resolveVal(updateIcon, 'display', rulesAtContainerWidth(FULL_PARSED.rules, 880))).toBe(
      'inline-flex',
    );

    // @container 900px: compact tool-tab padding must beat ToolWindows base (0,3,1) and Statusbar (0,2,1)
    const dockedToolTab = btn('autra-btn-ghost autra-btn-sm', [
      el('statusbar'),
      el('bottom-bar-tools'),
      el('tool-tabs'),
      el('tool-tabs-list'),
    ]);
    expect(
      resolveVal(dockedToolTab, 'padding', rulesAtContainerWidth(FULL_PARSED.rules, 901)),
    ).toBe('0 var(--space-2)');
    expect(
      resolveVal(dockedToolTab, 'padding', rulesAtContainerWidth(FULL_PARSED.rules, 900)),
    ).toBe('0 var(--space-1)');
    expect(
      resolveVal(dockedToolTab, 'font-size', rulesAtContainerWidth(FULL_PARSED.rules, 900)),
    ).toBe('var(--font-size-xs)');

    // Mutation proofs on ToolWindows.css @container (max-width: 900px):
    // 1) Changing compact padding to 0 44px MUST surface at 900px (proving compact rule wins cascade).
    // 2) Weakening the @container selector back to `.tool-tabs-list > .autra-btn` MUST lose to base 8px.
    const mutatedCompactPadding = mutateOwnedSheets({
      'app/ToolWindows.css': (css) =>
        css.replace(
          '@container (max-width: 900px) {\n  .tool-tabs-list > button.autra-btn.autra-btn-ghost {\n    padding: 0 var(--space-1);',
          '@container (max-width: 900px) {\n  .tool-tabs-list > button.autra-btn.autra-btn-ghost {\n    padding: 0 44px;',
        ),
    });
    expect(
      resolveVal(dockedToolTab, 'padding', rulesAtContainerWidth(mutatedCompactPadding, 900)),
    ).toBe('0 44px');
    expect(
      resolveVal(dockedToolTab, 'padding', rulesAtContainerWidth(mutatedCompactPadding, 901)),
    ).toBe('0 var(--space-2)');

    const weakenedCompactSelector = mutateOwnedSheets({
      'app/ToolWindows.css': (css) =>
        css.replace(
          '@container (max-width: 900px) {\n  .tool-tabs-list > button.autra-btn.autra-btn-ghost {',
          '@container (max-width: 900px) {\n  .tool-tabs-list > .autra-btn {',
        ),
    });
    expect(
      resolveVal(dockedToolTab, 'padding', rulesAtContainerWidth(weakenedCompactSelector, 900)),
    ).toBe('0 var(--space-2)');

    const toolTabIcon = el('tool-tab-icon', {}, { ancestors: [el('tool-tabs-list')] });
    expect(resolveVal(toolTabIcon, 'display', rulesAtContainerWidth(FULL_PARSED.rules, 801))).toBe(
      'none',
    );
    expect(resolveVal(toolTabIcon, 'display', rulesAtContainerWidth(FULL_PARSED.rules, 800))).toBe(
      'inline-flex',
    );

    // Owned-rule mutations in Responsive.css prove 820px compact window-control and 1250px Problems badge overrides are detected.
    const brokenResponsive = mutateOwnedSheets({
      'app/Responsive.css': (css) =>
        css
          .replace(
            '.window-controls button.autra-btn.autra-btn-ghost.window-control {\n    width: 34px;',
            '.window-control {\n    width: 34px;',
          )
          .replace(
            '  .tool-rail.is-expanded .nav-rail-badge {\n    position: absolute;',
            '  .tool-rail.is-expanded .nav-rail-badge-disabled {\n    position: absolute;',
          ),
    });
    expect(resolveVal(winBtn, 'width', rulesAtMediaWidth(brokenResponsive, 820))).toBe('44px');
    expect(
      resolveVal(expandedProblemsBadge, 'position', rulesAtMediaWidth(brokenResponsive, 1250)),
    ).toBe('static');
  });

  test('VirtualCodeViewer & NotificationCenter enforce single-tooltip disabled discipline, zero .icon-button, and runtime CSS layout vars', () => {
    previewLanguage('en');

    // 1. VirtualCodeViewer: disabled search prev/next own single DisabledTooltip (no nested Tooltip)
    const vcv = render(
      createElement(
        TooltipProvider,
        null,
        createElement(VirtualCodeViewer, {
          text: 'line 1\nline 2\nline 3\n',
          filePath: 'CanIf.c',
          title: 'CanIf.c',
          label: 'Source',
          onOpenExternal: () => {},
        }),
      ),
    );
    expect(vcv.container.querySelectorAll('.icon-button')).toHaveLength(0);
    const spacer = vcv.container.querySelector('.vcv-spacer');
    const winEl = vcv.container.querySelector('.vcv-window');
    expect(spacer.style.getPropertyValue('--vcv-spacer-height')).toBe('60px');
    expect(winEl.style.getPropertyValue('--vcv-window-offset-y')).toBe('0px');

    fireEvent.click(vcv.getByTestId('vcv-search-toggle'));
    for (const tid of ['vcv-search-prev', 'vcv-search-next']) {
      const control = vcv.getByTestId(tid);
      expect(control.disabled).toBe(true);
      expect(control.hasAttribute('data-tooltip-label')).toBe(false);
      const wrap = control.closest('.disabled-tooltip-wrap');
      expect(wrap).not.toBeNull();
      expect(wrap.dataset.tooltipLabel).toBe(wrap.dataset.disabledReason);
      expect(control.querySelector('.autra-btn-icon')).not.toBeNull();
    }

    fireEvent.change(vcv.getByTestId('vcv-search-input'), { target: { value: 'line' } });
    for (const tid of ['vcv-search-prev', 'vcv-search-next']) {
      const control = vcv.getByTestId(tid);
      expect(control.disabled).toBe(false);
      expect(control.closest('.disabled-tooltip-wrap')).toBeNull();
      expect(control.dataset.tooltipLabel).toBeTruthy();
    }
    vcv.unmount();

    // 2. NotificationCenter: disabled mark-all-read & clear-all expose single DisabledTooltip without nesting
    const notifEmpty = render(
      createElement(
        TooltipProvider,
        null,
        createElement(NotificationCenter, {
          items: [],
          open: true,
          muted: false,
          hasWorkspace: true,
          hasProblems: false,
          activeRejectionId: null,
          onOpenChange: () => {},
          onToggleMuted: () => {},
          onMarkRead: () => {},
          onMarkAllRead: () => {},
          onRemove: () => {},
          onClearAll: () => {},
          onOpenProblems: () => {},
          onOpenLog: () => {},
          onOpenRejectionDetails: () => {},
        }),
      ),
    );
    expect(document.querySelectorAll('.icon-button')).toHaveLength(0);
    for (const tid of ['notifications-mark-read', 'notifications-clear-all']) {
      const control = notifEmpty.getByTestId(tid);
      expect(control.disabled).toBe(true);
      expect(control.hasAttribute('data-tooltip-label')).toBe(false);
      const wrap = control.closest('.disabled-tooltip-wrap');
      expect(wrap).not.toBeNull();
      expect(wrap.dataset.tooltipLabel).toBe(wrap.dataset.disabledReason);
    }
    notifEmpty.unmount();
  });

  test('WindowControls, WorkspaceNoticeToast, Disclosure, and CommandButton preserve desktop E2E contracts and zero .icon-button', () => {
    previewLanguage('en');

    const wc = render(
      createElement(
        TooltipProvider,
        null,
        createElement(WindowControls, { onClose: async () => {}, onError: () => {} }),
      ),
    );
    expect(wc.container.querySelectorAll('.icon-button')).toHaveLength(0);
    const wcButtons = wc.container.querySelectorAll('button.autra-btn.window-control');
    expect(wcButtons).toHaveLength(3);
    for (const button of wcButtons) {
      expect(button.querySelector('.autra-btn-icon svg')).not.toBeNull();
    }
    wc.unmount();

    const toast = render(
      createElement(
        TooltipProvider,
        null,
        createElement(WorkspaceNoticeToast, {
          notice: { tone: 'error', text: 'Build failed', detail: 'stderr details' },
          noticeId: 'n1',
          noticeSeq: 1,
          count: 2,
          autoHideMs: 0,
          onCollapse: () => {},
          onDismiss: () => {},
          onOpenProblems: () => {},
          onOpenLog: () => {},
          hasProblems: true,
        }),
      ),
    );
    expect(toast.container.querySelectorAll('.icon-button')).toHaveLength(0);
    expect(toast.container.querySelector('button.autra-btn.notice-toast-close')).not.toBeNull();
    toast.unmount();

    const disc = render(
      createElement(
        Disclosure,
        { label: 'Owned failure', variant: 'inline' },
        createElement('p', null, 'Body'),
      ),
    );
    const trigger = disc.container.querySelector('button.autra-btn.disclosure-trigger');
    expect(trigger).not.toBeNull();
    expect(trigger.querySelector('.autra-btn-icon .collapsible-chevron')).not.toBeNull();
    expect(trigger.querySelector('.disclosure-label')?.textContent).toBe('Owned failure');
    const grid = disc.container.querySelector('.collapsible-grid');
    expect(grid.getAttribute('data-open')).toBe('false');
    expect(grid.hasAttribute('inert')).toBe(true);
    fireEvent.click(trigger);
    expect(grid.getAttribute('data-open')).toBe('true');
    expect(grid.hasAttribute('inert')).toBe(false);
    disc.unmount();

    const onRun = vi.fn();
    const cmdView = render(
      createElement(CommandButton, {
        command: { id: 'save', label: 'Save', reason: 'Busy', run: onRun },
        variant: 'primary',
        size: 'sm',
        reasonId: 'save-reason',
      }),
    );
    const saveBtn = cmdView.getByRole('button', { name: translate('action.save') });
    expect(saveBtn.classList.contains('autra-btn-primary')).toBe(true);
    expect(saveBtn.classList.contains('is-command-unavailable')).toBe(true);
    expect(saveBtn.getAttribute('aria-disabled')).toBe('true');
    expect(saveBtn.getAttribute('aria-describedby')).toBe('save-reason');
    fireEvent.click(saveBtn);
    expect(onRun).not.toHaveBeenCalled();
  });
});
