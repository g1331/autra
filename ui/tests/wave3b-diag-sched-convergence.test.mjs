// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generate, parse } from 'css-tree';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage } from '../src/i18n';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { buildDiagnosticsStressProjection } from './fixtures/ui-states/views-advanced.mjs';
import { buildMultiSwcAssemblyProjection } from './fixtures/ui-states/views-basic.mjs';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeEach(() => {
  previewLanguage('en');
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  previewLanguage('system');
});

/**
 * Computes CSS Selectors Level 4 specificity `[id, classAttrPseudo, type]` from a css-tree Selector node.
 * Properly handles `:not(...)`, `:is(...)`, and `:where(...)` argument specificity.
 */
function selectorSpecificity(node) {
  let a = 0;
  let b = 0;
  let c = 0;

  function addMaxFromSelectorList(listNode) {
    let best = [0, 0, 0];
    if (!listNode || !listNode.children) return best;
    listNode.children.forEach((item) => {
      const sp = selectorSpecificity(item);
      if (compareSpecificity(sp, best) > 0) best = sp;
    });
    return best;
  }

  function visit(n) {
    if (!n) return;
    if (n.type === 'IdSelector') {
      a += 1;
      return;
    }
    if (n.type === 'ClassSelector' || n.type === 'AttributeSelector') {
      b += 1;
      return;
    }
    if (n.type === 'TypeSelector') {
      if (n.name !== '*') c += 1;
      return;
    }
    if (n.type === 'PseudoElementSelector') {
      c += 1;
      return;
    }
    if (n.type === 'PseudoClassSelector') {
      const name = n.name.toLowerCase();
      if (name === 'where') return;
      if (name === 'is' || name === 'not' || name === 'has') {
        const inner = n.children?.first;
        if (inner && inner.type === 'SelectorList') {
          const [ia, ib, ic] = addMaxFromSelectorList(inner);
          a += ia;
          b += ib;
          c += ic;
        }
        return;
      }
      b += 1;
      return;
    }
    if (n.children) {
      n.children.forEach(visit);
    }
  }

  visit(node);
  return [a, b, c];
}

function compareSpecificity(left, right) {
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

function parseTopLevelRules(cssText) {
  const ast = parse(cssText, {
    parseCustomProperty: true,
    onParseError(err) {
      throw err;
    },
  });
  const rules = [];
  ast.children.forEach((node) => {
    if (node.type !== 'Rule' || !node.prelude || node.prelude.type !== 'SelectorList') return;
    const decls = new Map();
    node.block.children.forEach((child) => {
      if (child.type === 'Declaration') {
        decls.set(child.property.toLowerCase(), generate(child.value).trim());
      }
    });
    const selectors = [];
    node.prelude.children.forEach((sel) => {
      selectors.push({
        text: generate(sel).replace(/\s+/g, ' ').trim(),
        specificity: selectorSpecificity(sel),
      });
    });
    rules.push({ selectors, decls });
  });
  return rules;
}

const BUTTON_HOVER_FLOOR = [0, 5, 0]; // Button.css `.autra-btn.autra-btn-{variant}:not(:disabled):not([aria-disabled='true']):hover`

/**
 * Verifies resting + active + hover/active specificity and multi-line row invariants
 * for converged Diagnostics & Scheduling stylesheets using real css-tree AST rules.
 */
function assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss }) {
  const domainRules = parseTopLevelRules(domainCss);
  const authoringRules = parseTopLevelRules(authoringCss);
  const schedRules = parseTopLevelRules(schedulingCss);

  function requireMatchingRule(rules, label, selectorTest, declTest, minSpec = null) {
    const matched = rules.some(
      (rule) =>
        declTest(rule.decls) &&
        rule.selectors.some(
          (sel) =>
            selectorTest(sel.text) &&
            (!minSpec || compareSpecificity(sel.specificity, minSpec) > 0),
        ),
    );
    if (!matched) {
      throw new Error(`Missing required CSS AST invariant: ${label}`);
    }
  }

  // 0. Zero forbidden color-mix() in all 3 converged stylesheets
  for (const [name, rules] of [
    ['DomainViews.css', domainRules],
    ['DiagnosticsAuthoring.css', authoringRules],
    ['AssemblyScheduling.css', schedRules],
  ]) {
    for (const rule of rules) {
      for (const [prop, val] of rule.decls) {
        if (/color-mix\s*\(/i.test(val)) {
          throw new Error(`Forbidden color-mix() found in ${name} (${prop}: ${val})`);
        }
      }
    }
  }

  // 1. Diagnostics sub-tab active states (resting, :hover, :active) must beat Button.css (0,5,0)
  for (const state of ['', ':hover', ':active']) {
    const isState = (s) =>
      s.includes('.diag-stage') &&
      s.includes('button.autra-btn.autra-btn-ghost.seg-btn.active') &&
      (state === '' ? !s.includes(':hover') && !s.includes(':active') : s.endsWith(state));
    requireMatchingRule(
      domainRules,
      `Diagnostics active seg-btn (${state || 'resting'}) > (0,5,0)`,
      isState,
      (d) =>
        (d.get('background') === 'var(--selection)' ||
          d.get('background-color') === 'var(--selection)') &&
        d.get('color') === 'var(--selection-text)',
      BUTTON_HOVER_FLOOR,
    );
  }

  // 2. Diagnostics DID table fixed layout + wrapping names (zero column cramping/truncation)
  requireMatchingRule(
    domainRules,
    '.eng-table.diag-did-table table-layout: fixed; width: 100%',
    (s) => s === '.eng-table.diag-did-table',
    (d) => d.get('table-layout') === 'fixed' && d.get('width') === '100%',
  );
  requireMatchingRule(
    domainRules,
    '.diag-wrap-name overflow-wrap: anywhere',
    (s) => s === '.diag-wrap-name',
    (d) => d.get('white-space') === 'normal' && d.get('overflow-wrap') === 'anywhere',
  );

  // 3. Diagnostics authoring delete hover & active toggle chips beat Button.css (0,5,0)
  requireMatchingRule(
    authoringRules,
    'Diagnostics delete hover > (0,5,0)',
    (s) => s.includes('button.autra-btn.autra-btn-ghost.diag-delete-btn') && s.endsWith(':hover'),
    (d) => d.get('color') === 'var(--error)' && d.get('background-color') === 'var(--error-bg)',
    BUTTON_HOVER_FLOOR,
  );
  for (const state of ['', ':hover', ':active']) {
    requireMatchingRule(
      authoringRules,
      `Dialog toggle chip active (${state || 'resting'}) > (0,5,0)`,
      (s) =>
        s.includes('button.autra-btn.autra-btn-secondary.diag-toggle-chip.is-active') &&
        (state === '' ? !s.includes(':hover') && !s.includes(':active') : s.endsWith(state)),
      (d) =>
        d.get('background-color') === 'var(--selection)' &&
        d.get('border-color') === 'var(--primary)' &&
        d.get('color') === 'var(--selection-text)',
      BUTTON_HOVER_FLOOR,
    );
  }

  // 4. Scheduling active/pressed/current overrides on ghost & secondary buttons beat Button.css (0,5,0)
  const schedActiveContracts = [
    {
      name: 'Scheduling subtab active',
      match: 'button.autra-btn.autra-btn-ghost.sched-subtab-btn.is-active',
      check: (d) =>
        d.get('background-color') === 'var(--selection)' &&
        d.get('color') === 'var(--selection-text)',
    },
    {
      name: 'Scheduling timeline toggle pressed',
      match: 'button.autra-btn.autra-btn-secondary.sched-timeline-toggle[aria-pressed="true"]',
      altMatch: "button.autra-btn.autra-btn-secondary.sched-timeline-toggle[aria-pressed='true']",
      check: (d) =>
        d.get('background-color') === 'var(--selection)' &&
        d.get('border-color') === 'var(--primary)' &&
        d.get('color') === 'var(--selection-text)',
    },
    {
      name: 'Scheduling master rail active',
      match: 'button.autra-btn.autra-btn-ghost.sched-rail-item.is-active',
      check: (d) =>
        d.get('background-color') === 'var(--selection)' &&
        d.get('color') === 'var(--selection-text)',
    },
    {
      name: 'Scheduling sequence row active',
      match: 'button.autra-btn.autra-btn-ghost.sched-seq-row.is-item.is-active',
      check: (d) =>
        d.get('background-color') === 'var(--selection)' &&
        d.get('color') === 'var(--selection-text)',
    },
    {
      name: 'Port assembly segmented tab active',
      match: 'button.autra-btn.autra-btn-ghost.seg-btn.active',
      check: (d) =>
        d.get('background-color') === 'var(--selection)' &&
        d.get('color') === 'var(--selection-text)',
    },
    {
      name: 'Port assembly origin chip locked',
      match: 'button.autra-btn.autra-btn-secondary.asm-origin-chip.is-locked',
      check: (d) =>
        d.get('background-color') === 'var(--selection)' &&
        d.get('border-color') === 'var(--primary)' &&
        d.get('color') === 'var(--selection-text)',
    },
  ];

  for (const contract of schedActiveContracts) {
    for (const state of ['', ':hover', ':active']) {
      requireMatchingRule(
        schedRules,
        `${contract.name} (${state || 'resting'}) > (0,5,0)`,
        (s) =>
          (s.includes(contract.match) || (contract.altMatch && s.includes(contract.altMatch))) &&
          (state === '' ? !s.includes(':hover') && !s.includes(':active') : s.endsWith(state)),
        contract.check,
        BUTTON_HOVER_FLOOR,
      );
    }
  }

  // 5. Multi-line interactive list buttons explicitly set height: auto & wrapping text helper
  for (const rowSel of [
    'button.autra-btn.autra-btn-ghost.sched-rail-item',
    'button.autra-btn.autra-btn-ghost.sched-seq-row.is-item',
    'button.autra-btn.autra-btn-ghost.sched-tl-row.is-interactive',
    'button.autra-btn.autra-btn-secondary.asm-origin-chip',
    'button.autra-btn.autra-btn-secondary.asm-related-chip',
    'button.autra-btn.autra-btn-ghost.asm-port-row-trigger',
  ]) {
    requireMatchingRule(
      schedRules,
      `${rowSel} declares height: auto`,
      (s) =>
        s.includes(rowSel) && !s.includes(':hover') && !s.includes(':active') && !s.includes('>'),
      (d) => d.get('height') === 'auto' && d.has('min-height'),
    );
  }
  requireMatchingRule(
    schedRules,
    '.sched-wrap-text overflow-wrap: anywhere',
    (s) => s === '.sched-wrap-text',
    (d) => d.get('white-space') === 'normal' && d.get('overflow-wrap') === 'anywhere',
  );
}

function assertVisiblePrimaryBudget(root, maxAllowed = 1) {
  const primaries = root.querySelectorAll('.autra-btn-primary, .autra-btn-danger, .primary-button');
  expect(primaries.length).toBeLessThanOrEqual(maxAllowed);
}

function assertNoRawButtonsOrFakeRoles(root) {
  expect(root.querySelectorAll('[role="button"]')).toHaveLength(0);
  const strayIconButtons = [...root.querySelectorAll('.icon-button')].filter(
    (btn) => !btn.closest('.workbench-dialog > header'),
  );
  expect(strayIconButtons).toHaveLength(0);
  for (const btn of root.querySelectorAll('button')) {
    // Exclude Disclosure/SelectField/HelpHint/Dialog header close triggers managed by shared/ui internals
    if (
      btn.classList.contains('disclosure-trigger') ||
      btn.classList.contains('select-trigger') ||
      btn.classList.contains('help-hint-btn') ||
      btn.closest('.workbench-dialog > header')
    ) {
      continue;
    }
    expect(btn.classList.contains('autra-btn'), btn.outerHTML.slice(0, 120)).toBe(true);
  }
}

describe('Wave 3B: DiagnosticsView & SchedulingView convergence onto frozen shared primitives', () => {
  test('DiagnosticsView converges onto shared primitives, enforces <= 1 primary CTA per tab, and exposes disabledReason without duplicate title', () => {
    const diagProjection = buildDiagnosticsStressProjection();
    const ctrl = mockController({
      workspace: mockWorkspace({ name: 'Wave3BDiagEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: diagProjection,
    });
    const view = render(React.createElement(DiagnosticsView, { controller: ctrl }));

    // Frozen PageHeader(as="h1"), FilterBar, Section, Card, Badge, Button
    expect(view.container.querySelector('header.autra-page-header h1')).toBeTruthy();
    expect(view.container.querySelector('.autra-filter-bar.service-bar')).toBeTruthy();
    expect(view.container.querySelector('.autra-card.diag-did-detail-card')).toBeTruthy();
    assertNoRawButtonsOrFakeRoles(view.container);

    // DID tab: + Add DID is primary, Read in Testbench is secondary -> strictly 1 primary CTA
    expect(view.getByTestId('diag-add-did-btn').dataset.variant).toBe('primary');
    expect(view.getByTestId('diag-did-read-testbench').dataset.variant).toBe('secondary');
    assertVisiblePrimaryBudget(view.container, 1);

    // Security & Routines tab: + Add Security is primary, + Add Routine is secondary -> strictly 1 primary CTA
    fireEvent.click(view.getByTestId('diag-tab-security'));
    expect(view.getByTestId('diag-add-security-btn').dataset.variant).toBe('primary');
    expect(view.getByTestId('diag-add-routine-btn').dataset.variant).toBe('secondary');
    assertNoRawButtonsOrFakeRoles(view.container);
    assertVisiblePrimaryBudget(view.container, 1);

    // Dem tab -> strictly 1 primary CTA
    fireEvent.click(view.getByTestId('diag-tab-dem'));
    expect(view.getByTestId('diag-add-dem-btn').dataset.variant).toBe('primary');
    assertNoRawButtonsOrFakeRoles(view.container);
    assertVisiblePrimaryBudget(view.container, 1);

    // NvM tab -> strictly 1 primary CTA
    fireEvent.click(view.getByTestId('diag-tab-nvm'));
    expect(view.getByTestId('diag-add-nvm-btn').dataset.variant).toBe('primary');
    assertNoRawButtonsOrFakeRoles(view.container);
    assertVisiblePrimaryBudget(view.container, 1);

    // Open + Add DID dialog: verify single primary CTA budget, no raw buttons, and icon placement
    fireEvent.click(view.getByTestId('diag-tab-did'));
    fireEvent.click(view.getByTestId('diag-add-did-btn'));
    const dialog = view.getByRole('dialog');
    assertNoRawButtonsOrFakeRoles(dialog);
    assertVisiblePrimaryBudget(dialog, 1);
    expect(within(dialog).getByTestId('diag-create-submit-btn').dataset.variant).toBe('primary');
    const previewBtn = within(dialog).getByTestId('diag-create-preview-btn');
    expect(previewBtn.dataset.variant).toBe('secondary');
    expect(previewBtn.querySelector('.autra-btn-icon > svg')).toBeTruthy();
    fireEvent.click(within(dialog).getByTestId('diag-create-cancel-btn'));

    // Disabled authoring buttons expose keyboard-focusable disabledReason with zero duplicate title
    const blockedCtrl = mockController({
      workspace: mockWorkspace({ name: 'Wave3BDiagReadonly' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: diagProjection,
      actionReason: (act) => (act === 'prepare-change' ? 'Readonly' : null),
    });
    view.rerender(React.createElement(DiagnosticsView, { controller: blockedCtrl }));
    fireEvent.click(view.getByTestId('diag-tab-did'));
    const addDidBtn = view.getByTestId('diag-add-did-btn');
    expect(addDidBtn.disabled).toBe(true);
    expect(addDidBtn.closest('.disabled-tooltip-wrap')?.tabIndex).toBe(0);
    expect(
      document.getElementById(addDidBtn.getAttribute('aria-describedby'))?.textContent,
    ).toBeTruthy();
    expect(addDidBtn.hasAttribute('title')).toBe(false);

    // Icons on header action buttons are placed in .autra-btn-icon, never stuffed inside .autra-btn-label
    for (const id of [
      'diag-export-odx',
      'diag-open-testbench',
      'diag-open-ecuc',
      'diag-add-did-btn',
    ]) {
      const btn = view.getByTestId(id);
      expect(btn.querySelector('.autra-btn-icon > svg')).toBeTruthy();
      expect(btn.querySelector('.autra-btn-label svg')).toBeNull();
    }
  });

  test('SchedulingView converges Tasks & Port Assembly onto shared primitives, removes role="button", and enforces <= 1 primary CTA across all tabs & states', () => {
    const assemblyProjection = buildMultiSwcAssemblyProjection({ readOnly: false });
    const ctrl = mockController({
      workspace: mockWorkspace({ name: 'Wave3BSchedEcu' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection({ objects: [], fields: [], references: [] }),
      assemblyProjection,
    });
    const view = render(React.createElement(SchedulingView, { controller: ctrl }));

    // Frozen PageHeader(as="h1"), Section, Card, Banner, Badge, FilterBar, Button
    expect(view.container.querySelector('header.autra-page-header h1')).toBeTruthy();
    expect(view.container.querySelector('.autra-card.sched-event-detail-card')).toBeTruthy();
    expect(view.container.querySelector('.autra-banner.sched-boundary-footer')).toBeTruthy();
    assertNoRawButtonsOrFakeRoles(view.container);
    assertVisiblePrimaryBudget(view.container, 1);

    // Header subtabs and timeline toggle put icons in .autra-btn-icon (never in .autra-btn-label)
    for (const id of ['sched-tab-tasks', 'sched-tab-assembly', 'sched-timeline-toggle-btn']) {
      const btn = view.getByTestId(id);
      expect(btn.querySelector('.autra-btn-icon > svg')).toBeTruthy();
      expect(btn.querySelector('.autra-btn-label svg')).toBeNull();
    }

    // Unbound bucket: header Bind Event is primary, detail card row Bind is secondary -> <= 1 primary CTA
    fireEvent.click(view.getByTestId('task-rail-unbound'));
    assertNoRawButtonsOrFakeRoles(view.container);
    assertVisiblePrimaryBudget(view.container, 1);

    // Switch to Port Assembly tab: closed composer -> Connect Port toggle is primary (1 total)
    fireEvent.click(view.getByTestId('sched-tab-assembly'));
    expect(view.getByTestId('asm-connect-port-toggle-btn').dataset.variant).toBe('primary');
    assertNoRawButtonsOrFakeRoles(view.container);
    assertVisiblePrimaryBudget(view.container, 1);

    // Open composer: Connect Port toggle drops to secondary -> <= 1 primary CTA even with candidate rows mounted
    fireEvent.click(view.getByTestId('asm-connect-port-toggle-btn'));
    expect(view.getByTestId('asm-connect-port-toggle-btn').dataset.variant).toBe('secondary');
    assertNoRawButtonsOrFakeRoles(view.container);
    assertVisiblePrimaryBudget(view.container, 1);

    // Readonly assembly exposes keyboard-focusable disabledReason without duplicate title on icon & action buttons
    const roCtrl = mockController({
      workspace: mockWorkspace({ name: 'Wave3BSchedReadonly' }),
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection: mockProjection({ objects: [], fields: [], references: [] }),
      assemblyProjection: buildMultiSwcAssemblyProjection({ readOnly: true }),
    });
    view.rerender(React.createElement(SchedulingView, { controller: roCtrl }));
    const addInstBtn = view.getByTestId('asm-add-instance-btn');
    expect(addInstBtn.disabled).toBe(true);
    expect(addInstBtn.closest('.disabled-tooltip-wrap')?.tabIndex).toBe(0);
    expect(
      document.getElementById(addInstBtn.getAttribute('aria-describedby'))?.textContent,
    ).toBeTruthy();
    expect(addInstBtn.hasAttribute('title')).toBe(false);
  });

  test('strict CSS enrollment + css-tree resting/active specificity AST contract + negative mutation proofs', () => {
    const uiSrc = resolve(import.meta.dirname, '../src');
    const domainCss = readFileSync(resolve(uiSrc, 'features/views/DomainViews.css'), 'utf8');
    const authoringCss = readFileSync(
      resolve(uiSrc, 'features/views/DiagnosticsAuthoring.css'),
      'utf8',
    );
    const schedulingCss = readFileSync(
      resolve(uiSrc, 'features/views/AssemblyScheduling.css'),
      'utf8',
    );

    // 1. All 3 stylesheets are enrolled in strict CSS checks (absent from LEGACY_CSS_STRICT_ALLOWLIST)
    const cssTokensTestSource = readFileSync(
      resolve(import.meta.dirname, './css-tokens.test.mjs'),
      'utf8',
    );
    const legacyAllowlistMatch = cssTokensTestSource.match(
      /LEGACY_CSS_STRICT_ALLOWLIST\s*=\s*new Set\(\[([\s\S]*?)\]\)/,
    );
    expect(legacyAllowlistMatch).toBeTruthy();
    for (const rel of [
      'features/views/DomainViews.css',
      'features/views/DiagnosticsAuthoring.css',
      'features/views/AssemblyScheduling.css',
    ]) {
      expect(
        legacyAllowlistMatch[1],
        `${rel} must not remain in LEGACY_CSS_STRICT_ALLOWLIST`,
      ).not.toContain(rel);
    }

    // 2. Positive check on real stylesheets
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss }),
    ).not.toThrow();

    // 3. Negative mutation proofs: each regression must fail loudly (no fake green)
    // 3a. Lower Diagnostics active sub-tab specificity below Button.css (0,5,0)
    const weakDiagTab = domainCss.replace(
      /\.diag-stage\s+\.seg-group\s+>\s+button\.autra-btn\.autra-btn-ghost\.seg-btn\.active/g,
      '.seg-btn.active',
    );
    expect(() =>
      assertWave3bCssContracts({ domainCss: weakDiagTab, authoringCss, schedulingCss }),
    ).toThrow(/Diagnostics active seg-btn/);

    // 3b. Remove :hover active preservation on Scheduling rail items
    const missingRailHover = schedulingCss.replace(
      /\.sched-stage\s+button\.autra-btn\.autra-btn-ghost\.sched-rail-item\.is-active:not\(:disabled\):not\(\s*\[aria-disabled='true'\]\s*\):hover/g,
      '.unused-rail-hover',
    );
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: missingRailHover }),
    ).toThrow(/Scheduling master rail active \(:hover\)/);

    // 3c. Replace height: auto with fixed height on multi-line sequence row
    const fixedHeightSeq = schedulingCss.replace(
      /(\.sched-stage button\.autra-btn\.autra-btn-ghost\.sched-seq-row\.is-item\s*\{[^}]*?)height:\s*auto;/,
      '$1height: 44px;',
    );
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: fixedHeightSeq }),
    ).toThrow(/sched-seq-row\.is-item declares height: auto/);

    // 3d. Remove table-layout: fixed from .diag-did-table
    const unfixedDidTable = domainCss.replace('table-layout: fixed;', 'table-layout: auto;');
    expect(() =>
      assertWave3bCssContracts({ domainCss: unfixedDidTable, authoringCss, schedulingCss }),
    ).toThrow(/diag-did-table table-layout: fixed/);

    // 3e. Inject color-mix() into AssemblyScheduling.css -> caught by AST contract
    const withColorMix = `${schedulingCss}\n.bad { background: color-mix(in srgb, var(--primary) 15%, transparent); }`;
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: withColorMix }),
    ).toThrow(/Forbidden color-mix\(\)/);
  });
});
