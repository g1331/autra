// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generate, parse, walk } from 'css-tree';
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

function parseStylesheetRules(cssText) {
  const ast = parse(cssText, {
    parseCustomProperty: true,
    onParseError(err) {
      throw err;
    },
  });
  const rules = [];
  const allDeclarations = [];
  let order = 0;

  function visitBlock(children, atRules) {
    children.forEach((node) => {
      if (node.type === 'Atrule') {
        const prelude = node.prelude ? generate(node.prelude).trim() : '';
        const header = `@${node.name}${prelude ? ` ${prelude}` : ''}`;
        if (node.block?.children) {
          visitBlock(node.block.children, [...atRules, header]);
        }
        return;
      }
      if (node.type !== 'Rule' || !node.prelude || node.prelude.type !== 'SelectorList') return;
      const decls = new Map();
      node.block.children.forEach((child) => {
        if (child.type === 'Declaration') {
          const prop = child.property.toLowerCase();
          const val = generate(child.value).trim();
          decls.set(prop, val);
          allDeclarations.push({ prop, val, atRules });
        }
      });
      const selectors = [];
      node.prelude.children.forEach((sel) => {
        selectors.push({
          node: sel,
          text: generate(sel).replace(/\s+/g, ' ').trim(),
          specificity: selectorSpecificity(sel),
        });
      });
      rules.push({ selectors, decls, atRules, order });
      order += 1;
    });
  }

  visitBlock(ast.children, []);

  // Belt-and-suspenders full AST walk to catch any declaration nested in unexpected nodes
  walk(ast, (node) => {
    if (node.type === 'Declaration') {
      const val = generate(node.value).trim();
      if (/color-mix\s*\(/i.test(val)) {
        allDeclarations.push({ prop: node.property.toLowerCase(), val, atRules: ['<walk>'] });
      }
    }
  });

  return { rules, allDeclarations };
}

function splitSelectorChain(selNode) {
  const segments = [[]];
  const combinators = [];
  selNode.children.forEach((child) => {
    if (child.type === 'Combinator') {
      combinators.push(child.name.trim() || ' ');
      segments.push([]);
    } else if (child.type === 'WhiteSpace') {
      if (segments[segments.length - 1].length > 0) {
        combinators.push(' ');
        segments.push([]);
      }
    } else {
      segments[segments.length - 1].push(child);
    }
  });
  return { segments, combinators };
}

function compoundMatchesNode(simpleNodes, elSpec, isTarget) {
  const classes = elSpec.classes ?? [];
  const attrs = elSpec.attrs ?? {};
  for (const n of simpleNodes) {
    if (n.type === 'TypeSelector') {
      if (n.name !== '*' && n.name.toLowerCase() !== (elSpec.tag ?? '').toLowerCase()) return false;
      continue;
    }
    if (n.type === 'ClassSelector') {
      if (!classes.includes(n.name)) return false;
      continue;
    }
    if (n.type === 'IdSelector') {
      if (elSpec.id !== n.name) return false;
      continue;
    }
    if (n.type === 'AttributeSelector') {
      const attrName = n.name.name.toLowerCase();
      if (!(attrName in attrs)) return false;
      if (n.matcher) {
        if (n.matcher !== '=') return false;
        const expected =
          n.value?.type === 'String'
            ? n.value.value
            : n.value?.type === 'Identifier'
              ? n.value.name
              : null;
        if (attrs[attrName] !== expected) return false;
      }
      continue;
    }
    if (n.type === 'PseudoElementSelector') {
      return false;
    }
    if (n.type === 'PseudoClassSelector') {
      const name = n.name.toLowerCase();
      if (name === 'hover' || name === 'active') {
        if (!isTarget || elSpec.pseudo !== name) return false;
        continue;
      }
      if (name === 'disabled') {
        if (!elSpec.disabled) return false;
        continue;
      }
      if (name === 'not') {
        const list = n.children?.first;
        if (!list || list.type !== 'SelectorList') return false;
        let matchedInner = false;
        list.children.forEach((innerSel) => {
          const { segments } = splitSelectorChain(innerSel);
          if (segments.length === 1 && compoundMatchesNode(segments[0], elSpec, isTarget)) {
            matchedInner = true;
          }
        });
        if (matchedInner) return false;
        continue;
      }
      if (name === 'is' || name === 'where') {
        const list = n.children?.first;
        if (!list || list.type !== 'SelectorList') return false;
        let matchedInner = false;
        list.children.forEach((innerSel) => {
          const { segments } = splitSelectorChain(innerSel);
          if (segments.length === 1 && compoundMatchesNode(segments[0], elSpec, isTarget)) {
            matchedInner = true;
          }
        });
        if (!matchedInner) return false;
        continue;
      }
      return false;
    }
    return false;
  }
  return true;
}

function selectorMatchesSpec(selNode, targetSpec) {
  const { segments, combinators } = splitSelectorChain(selNode);
  if (segments.some((seg) => seg.length === 0)) return false;
  if (combinators.some((c) => c !== ' ' && c !== '>')) return false;

  const lastIdx = segments.length - 1;
  if (!compoundMatchesNode(segments[lastIdx], targetSpec, true)) return false;
  if (lastIdx === 0) return true;

  const ancestors = targetSpec.ancestors ?? [];

  function matchLeft(segIdx, ancIdx) {
    if (segIdx < 0) return true;
    if (ancIdx < 0) return false;
    const comb = combinators[segIdx];
    if (comb === '>') {
      if (!compoundMatchesNode(segments[segIdx], ancestors[ancIdx], false)) return false;
      return matchLeft(segIdx - 1, ancIdx - 1);
    }
    for (let i = ancIdx; i >= 0; i -= 1) {
      if (
        compoundMatchesNode(segments[segIdx], ancestors[i], false) &&
        matchLeft(segIdx - 1, i - 1)
      ) {
        return true;
      }
    }
    return false;
  }

  return matchLeft(lastIdx - 1, ancestors.length - 1);
}

function resolveCascade(rules, targetSpec, props) {
  const propList = Array.isArray(props) ? props : [props];
  let best = null;
  for (const rule of rules) {
    if (rule.atRules.length > 0) continue;
    let val = null;
    for (const p of propList) {
      if (rule.decls.has(p)) val = rule.decls.get(p);
    }
    if (val === null) continue;
    for (const sel of rule.selectors) {
      if (!selectorMatchesSpec(sel.node, targetSpec)) continue;
      if (
        !best ||
        compareSpecificity(sel.specificity, best.specificity) > 0 ||
        (compareSpecificity(sel.specificity, best.specificity) === 0 && rule.order >= best.order)
      ) {
        best = {
          value: val,
          specificity: sel.specificity,
          order: rule.order,
          selector: sel.text,
          node: sel.node,
        };
      }
    }
  }
  return best;
}

const BUTTON_HOVER_FLOOR = [0, 5, 0]; // Button.css `.autra-btn.autra-btn-{variant}:not(:disabled):not([aria-disabled='true']):hover`
const SELECT_CELL_FLOOR = [0, 2, 0]; // SelectField.css `.select-trigger.is-cell`

/**
 * Verifies cascade-resolved resting + active + hover/active specificity, exact ancestor chains,
 * multi-line row height: auto invariants, and recursive zero color-mix() across all 3 stylesheets.
 */
function assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss }) {
  const domain = parseStylesheetRules(domainCss);
  const authoring = parseStylesheetRules(authoringCss);
  const sched = parseStylesheetRules(schedulingCss);

  function expectCascadeWin(
    rules,
    label,
    targetSpec,
    props,
    expectedVal,
    minSpec = null,
    requirePseudo = false,
  ) {
    const win = resolveCascade(rules, targetSpec, props);
    if (!win) {
      throw new Error(`Missing required CSS AST invariant: ${label} (no matching rule)`);
    }
    if (expectedVal !== null && win.value !== expectedVal) {
      throw new Error(
        `CSS cascade invariant failed for ${label}: expected ${expectedVal}, got ${win.value} (from ${win.selector})`,
      );
    }
    if (minSpec && compareSpecificity(win.specificity, minSpec) <= 0) {
      throw new Error(
        `CSS specificity invariant failed for ${label}: ${JSON.stringify(win.specificity)} <= ${JSON.stringify(minSpec)} (from ${win.selector})`,
      );
    }
    if (requirePseudo && targetSpec.pseudo) {
      const { segments } = splitSelectorChain(win.node);
      const targetSeg = segments[segments.length - 1] ?? [];
      const hasExplicitPseudo = targetSeg.some(
        (n) => n.type === 'PseudoClassSelector' && n.name.toLowerCase() === targetSpec.pseudo,
      );
      if (!hasExplicitPseudo) {
        throw new Error(
          `CSS pseudo-state invariant failed for ${label}: winning selector ${win.selector} lacks explicit :${targetSpec.pseudo}`,
        );
      }
    }
  }

  // 0. Zero forbidden color-mix() anywhere in all 3 converged stylesheets (including @container/@media)
  for (const [name, parsed] of [
    ['DomainViews.css', domain],
    ['DiagnosticsAuthoring.css', authoring],
    ['AssemblyScheduling.css', sched],
  ]) {
    for (const decl of parsed.allDeclarations) {
      if (/color-mix\s*\(/i.test(decl.val)) {
        const scope = decl.atRules.length ? ` inside ${decl.atRules.join(' > ')}` : '';
        throw new Error(
          `Forbidden color-mix() found in ${name}${scope} (${decl.prop}: ${decl.val})`,
        );
      }
    }
  }

  // 1. Diagnostics sub-tab active states (resting, :hover, :active) beat Button.css (0,5,0) with exact ancestors
  const diagStageSegAncestors = [
    { tag: 'div', classes: ['document-page', 'stage-fluid', 'diag-stage'] },
    { tag: 'div', classes: ['autra-filter-bar', 'diag-subtab-row'] },
    { tag: 'div', classes: ['seg-group'] },
  ];
  for (const pseudo of [null, 'hover', 'active']) {
    const spec = {
      tag: 'button',
      classes: ['autra-btn', 'autra-btn-ghost', 'seg-btn', 'active'],
      ancestors: diagStageSegAncestors,
      pseudo,
    };
    expectCascadeWin(
      domain.rules,
      `Diagnostics active seg-btn (${pseudo ? `:${pseudo}` : 'resting'}) bg > (0,5,0)`,
      spec,
      ['background', 'background-color'],
      'var(--selection)',
      BUTTON_HOVER_FLOOR,
      Boolean(pseudo),
    );
    expectCascadeWin(
      domain.rules,
      `Diagnostics active seg-btn (${pseudo ? `:${pseudo}` : 'resting'}) color > (0,5,0)`,
      spec,
      'color',
      'var(--selection-text)',
      BUTTON_HOVER_FLOOR,
      Boolean(pseudo),
    );
  }

  // 2. Diagnostics DID table fixed layout, wrapping names, and narrow writable SelectField override
  expectCascadeWin(
    domain.rules,
    '.eng-table.diag-did-table table-layout: fixed',
    {
      tag: 'table',
      classes: ['eng-table', 'diag-did-table'],
      ancestors: [{ tag: 'div', classes: ['diag-stage'] }],
    },
    'table-layout',
    'fixed',
  );
  expectCascadeWin(
    domain.rules,
    '.eng-table.diag-did-table width: 100%',
    {
      tag: 'table',
      classes: ['eng-table', 'diag-did-table'],
      ancestors: [{ tag: 'div', classes: ['diag-stage'] }],
    },
    'width',
    '100%',
  );
  expectCascadeWin(
    domain.rules,
    '.diag-wrap-name white-space: normal',
    {
      tag: 'span',
      classes: ['diag-wrap-name'],
      ancestors: [{ tag: 'div', classes: ['diag-stage'] }],
    },
    'white-space',
    'normal',
  );
  expectCascadeWin(
    domain.rules,
    '.diag-wrap-name overflow-wrap: anywhere',
    {
      tag: 'span',
      classes: ['diag-wrap-name'],
      ancestors: [{ tag: 'div', classes: ['diag-stage'] }],
    },
    'overflow-wrap',
    'anywhere',
  );
  const didSelectSpec = {
    tag: 'button',
    classes: ['select-trigger', 'is-cell', 'did-ref-select'],
    ancestors: [
      { tag: 'div', classes: ['diag-stage'] },
      { tag: 'div', classes: ['did-binding-editor'] },
    ],
  };
  expectCascadeWin(
    domain.rules,
    'DID writable select min-width: 0 > .select-trigger.is-cell (0,2,0)',
    didSelectSpec,
    'min-width',
    '0',
    SELECT_CELL_FLOOR,
  );
  expectCascadeWin(
    domain.rules,
    'DID writable select max-width: 100% > .select-trigger.is-cell (0,2,0)',
    didSelectSpec,
    'max-width',
    '100%',
    SELECT_CELL_FLOOR,
  );

  // 3. Diagnostics authoring delete hover & active toggle chips beat Button.css (0,5,0)
  const diagDeleteHoverSpec = {
    tag: 'button',
    classes: ['autra-btn', 'autra-btn-ghost', 'diag-delete-btn'],
    ancestors: [{ tag: 'div', classes: ['diag-stage'] }],
    pseudo: 'hover',
  };
  expectCascadeWin(
    authoring.rules,
    'Diagnostics delete hover color > (0,5,0)',
    diagDeleteHoverSpec,
    'color',
    'var(--error)',
    BUTTON_HOVER_FLOOR,
  );
  expectCascadeWin(
    authoring.rules,
    'Diagnostics delete hover bg > (0,5,0)',
    diagDeleteHoverSpec,
    ['background', 'background-color'],
    'var(--error-bg)',
    BUTTON_HOVER_FLOOR,
  );
  for (const pseudo of [null, 'hover', 'active']) {
    const chipSpec = {
      tag: 'button',
      classes: ['autra-btn', 'autra-btn-secondary', 'diag-toggle-chip', 'is-active'],
      ancestors: [{ tag: 'div', classes: ['workbench-dialog', 'diag-create-dialog'] }],
      pseudo,
    };
    expectCascadeWin(
      authoring.rules,
      `Dialog toggle chip active (${pseudo ? `:${pseudo}` : 'resting'}) bg > (0,5,0)`,
      chipSpec,
      ['background', 'background-color'],
      'var(--selection)',
      BUTTON_HOVER_FLOOR,
      Boolean(pseudo),
    );
    expectCascadeWin(
      authoring.rules,
      `Dialog toggle chip active (${pseudo ? `:${pseudo}` : 'resting'}) border > (0,5,0)`,
      chipSpec,
      'border-color',
      'var(--primary)',
      BUTTON_HOVER_FLOOR,
      Boolean(pseudo),
    );
    expectCascadeWin(
      authoring.rules,
      `Dialog toggle chip active (${pseudo ? `:${pseudo}` : 'resting'}) color > (0,5,0)`,
      chipSpec,
      'color',
      'var(--selection-text)',
      BUTTON_HOVER_FLOOR,
      Boolean(pseudo),
    );
  }

  // 4. Scheduling active / aria-current / aria-pressed overrides beat Button.css (0,5,0) with exact ancestors
  const schedStageAnc = [{ tag: 'div', classes: ['document-page', 'stage-fluid', 'sched-stage'] }];
  const schedActiveContracts = [
    {
      name: 'Scheduling subtab active',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-subtab-btn', 'is-active'],
        ancestors: [...schedStageAnc, { tag: 'div', classes: ['sched-subtab-bar'] }],
      },
      expectedBorder: null,
    },
    {
      name: 'Scheduling timeline toggle pressed',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-secondary', 'sched-timeline-toggle'],
        attrs: { 'aria-pressed': 'true' },
        ancestors: schedStageAnc,
      },
      expectedBorder: 'var(--primary)',
    },
    {
      name: 'Scheduling master rail active (.is-active)',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-rail-item', 'is-active'],
        ancestors: schedStageAnc,
      },
      expectedBorder: null,
    },
    {
      name: 'Scheduling master rail active ([aria-current="true"])',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-rail-item'],
        attrs: { 'aria-current': 'true' },
        ancestors: schedStageAnc,
      },
      expectedBorder: null,
    },
    {
      name: 'Scheduling sequence row active (.is-active)',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-seq-row', 'is-item', 'is-active'],
        ancestors: schedStageAnc,
      },
      expectedBorder: null,
    },
    {
      name: 'Scheduling sequence row active ([aria-current="true"])',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-seq-row', 'is-item'],
        attrs: { 'aria-current': 'true' },
        ancestors: schedStageAnc,
      },
      expectedBorder: null,
    },
    {
      name: 'Port assembly segmented tab active',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'seg-btn', 'active'],
        ancestors: [...schedStageAnc, { tag: 'div', classes: ['seg-group'] }],
      },
      expectedBorder: null,
    },
    {
      name: 'Port assembly origin chip locked',
      base: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-secondary', 'asm-origin-chip', 'is-locked'],
        ancestors: schedStageAnc,
      },
      expectedBorder: 'var(--primary)',
    },
  ];

  for (const contract of schedActiveContracts) {
    for (const pseudo of [null, 'hover', 'active']) {
      const spec = { ...contract.base, pseudo };
      const label = `${contract.name} (${pseudo ? `:${pseudo}` : 'resting'})`;
      expectCascadeWin(
        sched.rules,
        `${label} bg > (0,5,0)`,
        spec,
        ['background', 'background-color'],
        'var(--selection)',
        BUTTON_HOVER_FLOOR,
        Boolean(pseudo),
      );
      expectCascadeWin(
        sched.rules,
        `${label} color > (0,5,0)`,
        spec,
        'color',
        'var(--selection-text)',
        BUTTON_HOVER_FLOOR,
        Boolean(pseudo),
      );
      if (contract.expectedBorder) {
        expectCascadeWin(
          sched.rules,
          `${label} border > (0,5,0)`,
          spec,
          'border-color',
          contract.expectedBorder,
          BUTTON_HOVER_FLOOR,
          Boolean(pseudo),
        );
      }
    }
  }

  // 5. Cascade-resolved multi-line interactive rows keep height: auto & min-height, plus OS badge & blocked-selected priority
  const multiLineButtonSpecs = [
    {
      label: 'sched-rail-item',
      spec: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-rail-item'],
        ancestors: schedStageAnc,
      },
    },
    {
      label: 'sched-seq-row.is-item',
      spec: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-seq-row', 'is-item'],
        ancestors: schedStageAnc,
      },
    },
    {
      label: 'sched-tl-row.is-interactive',
      spec: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'sched-tl-row', 'is-interactive'],
        ancestors: schedStageAnc,
      },
    },
    {
      label: 'asm-origin-chip',
      spec: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-secondary', 'asm-origin-chip'],
        ancestors: schedStageAnc,
      },
    },
    {
      label: 'asm-related-chip',
      spec: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-secondary', 'asm-related-chip'],
        ancestors: schedStageAnc,
      },
    },
    {
      label: 'asm-port-row-trigger',
      spec: {
        tag: 'button',
        classes: ['autra-btn', 'autra-btn-ghost', 'asm-port-row-trigger'],
        ancestors: [...schedStageAnc, { tag: 'div', classes: ['asm-port-row'] }],
      },
    },
  ];
  for (const { label, spec } of multiLineButtonSpecs) {
    expectCascadeWin(sched.rules, `${label} winning height: auto`, spec, 'height', 'auto');
    expectCascadeWin(sched.rules, `${label} winning min-height`, spec, 'min-height', null);
  }
  expectCascadeWin(
    sched.rules,
    '.sched-wrap-text white-space: normal',
    { tag: 'span', classes: ['sched-wrap-text'], ancestors: schedStageAnc },
    'white-space',
    'normal',
  );
  expectCascadeWin(
    sched.rules,
    '.sched-wrap-text overflow-wrap: anywhere',
    { tag: 'span', classes: ['sched-wrap-text'], ancestors: schedStageAnc },
    'overflow-wrap',
    'anywhere',
  );
  expectCascadeWin(
    sched.rules,
    '.autra-badge.sched-event-os-badge wraps safely',
    {
      tag: 'span',
      classes: ['autra-badge', 'mono', 'sched-event-os-badge'],
      ancestors: schedStageAnc,
    },
    'white-space',
    'normal',
  );
  expectCascadeWin(
    sched.rules,
    '.autra-badge.sched-event-os-badge overflow-wrap: anywhere',
    {
      tag: 'span',
      classes: ['autra-badge', 'mono', 'sched-event-os-badge'],
      ancestors: schedStageAnc,
    },
    'overflow-wrap',
    'anywhere',
  );
  expectCascadeWin(
    sched.rules,
    'Blocked + selected candidate port row keeps selection background over .is-blocked',
    {
      tag: 'div',
      classes: ['asm-port-row', 'is-blocked', 'is-selected'],
      ancestors: schedStageAnc,
    },
    ['background', 'background-color'],
    'var(--selection)',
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
    ).toThrow(/Scheduling master rail active \(\.is-active\) \(:hover\)/);

    // 3c. Replace height: auto with fixed height on multi-line sequence row
    const fixedHeightSeq = schedulingCss.replace(
      /(\.sched-stage button\.autra-btn\.autra-btn-ghost\.sched-seq-row\.is-item\s*\{[^}]*?)height:\s*auto;/,
      '$1height: 44px;',
    );
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: fixedHeightSeq }),
    ).toThrow(/sched-seq-row\.is-item winning height: auto/);

    // 3d. Remove table-layout: fixed from .diag-did-table
    const unfixedDidTable = domainCss.replace('table-layout: fixed;', 'table-layout: auto;');
    expect(() =>
      assertWave3bCssContracts({ domainCss: unfixedDidTable, authoringCss, schedulingCss }),
    ).toThrow(/diag-did-table table-layout: fixed/);

    // 3e. Inject color-mix() at top-level into AssemblyScheduling.css -> caught by AST contract
    const withColorMix = `${schedulingCss}\n.bad { background: color-mix(in srgb, var(--primary) 15%, transparent); }`;
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: withColorMix }),
    ).toThrow(/Forbidden color-mix\(\)/);

    // 3f. Wrong ancestor on Diagnostics active sub-tab -> fails exact ancestor AST match
    const wrongAncestor = domainCss.replace(
      /\.diag-stage\s+\.seg-group\s+>\s+button\.autra-btn\.autra-btn-ghost\.seg-btn\.active/g,
      '.diag-stage .wrong-group > button.autra-btn.autra-btn-ghost.seg-btn.active',
    );
    expect(() =>
      assertWave3bCssContracts({ domainCss: wrongAncestor, authoringCss, schedulingCss }),
    ).toThrow(/Diagnostics active seg-btn/);

    // 3g. Broken [aria-current='true'] on Scheduling rail items -> fails independently of .is-active
    const brokenAriaCurrent = schedulingCss.replace(
      /\[aria-current='true'\]/g,
      "[data-stale='true']",
    );
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: brokenAriaCurrent }),
    ).toThrow(/\[aria-current="true"\]/);

    // 3h. Later overriding height: 28px after height: auto -> caught by cascade resolution
    const laterHeightOverride = `${schedulingCss}\n.sched-stage button.autra-btn.autra-btn-ghost.sched-seq-row.is-item { height: 28px; }`;
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: laterHeightOverride }),
    ).toThrow(/sched-seq-row\.is-item winning height: auto.*got 28px/);

    // 3i. color-mix() hidden inside @container / @media nested block -> caught by recursive AST walk
    const nestedColorMix = `${domainCss}\n@container diag-stage (max-width: 920px) {\n  .nested-bad { background: color-mix(in srgb, var(--primary) 15%, transparent); }\n}`;
    expect(() =>
      assertWave3bCssContracts({ domainCss: nestedColorMix, authoringCss, schedulingCss }),
    ).toThrow(/Forbidden color-mix\(\) found in DomainViews\.css inside @container/);

    // 3j. .is-blocked overriding .is-selected on replaceable occupied port -> caught by cascade resolution
    const blockedWipesSelected = `${schedulingCss}\n.sched-stage .asm-port-row.is-blocked.is-selected { background: var(--well); }`;
    expect(() =>
      assertWave3bCssContracts({ domainCss, authoringCss, schedulingCss: blockedWipesSelected }),
    ).toThrow(/Blocked \+ selected candidate port row/);
  });
});
