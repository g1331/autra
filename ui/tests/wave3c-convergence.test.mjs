import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  compareSpecificity,
  parseStylesheetRules,
  resolveCascade,
} from './support/css-cascade.mjs';
import { LEGACY_UI_PRIMITIVE_ALLOWLIST } from '../eslint.config.mjs';

const read = (path) => readFileSync(new URL('../src/' + path + '.css', import.meta.url), 'utf8');
// Match styles.css import order, including the global pressed-button and table defaults.
const shared = ['shared/ui/base', 'shared/ui/Button', 'app/Workspace'].map(read).join('\n') + '\n';
const css =
  read('features/views/ArchitectureCanvas') + '\n' + read('features/views/SystemIoOverviewView');

function check(views) {
  const { rules, allDeclarations } = parseStylesheetRules(shared + views);
  // Workspace has legacy mixes. Only the two migrated sheets must be mix-free.
  if (
    allDeclarations.some(
      ({ val, offset }) => offset >= shared.length && /color-mix\s*\(/i.test(val),
    )
  )
    throw new Error('color-mix');

  function verify(ancestors, classes, attrs, expected, pseudo = '', floor = [0, 5, 0]) {
    const target = {
      tag: 'button',
      classes: ['autra-btn', 'autra-btn-ghost', 'autra-btn-sm', ...classes],
      attrs: { 'data-size': 'sm', ...attrs },
      pseudo,
      ancestors: ancestors.map((name) => ({ classes: name.split(' ') })),
    };
    for (const [property, value] of Object.entries(expected)) {
      const props =
        property === 'background'
          ? ['background-color', 'background']
          : property === 'border-color'
            ? ['border', 'border-color']
            : property;
      const win = resolveCascade(rules, target, props);
      if (
        win?.value !== value ||
        (property !== 'height' && compareSpecificity(win.specificity, floor) <= 0)
      )
        throw new Error(
          `${classes.join('.')} ${pseudo} ${property}: ${win?.selector} resolved to ${win?.value}, expected ${value}`,
        );
    }
  }
  const table = {
    tag: 'table',
    classes: ['sysio-table'],
    ancestors: [{ classes: ['sysio-stage'] }, { classes: ['sysio-table-wrap'] }],
  };
  if (
    resolveCascade(rules, table, 'min-width')?.value !== '0' ||
    resolveCascade(rules, table, 'table-layout')?.value !== 'fixed'
  )
    throw new Error('table geometry');
  for (const item of ['arch-guide-step', 'arch-instance-picker-item']) {
    const label = {
      tag: 'span',
      classes: ['autra-btn-label'],
      ancestors: [
        { tag: 'button', classes: ['autra-btn', item] },
        { tag: 'span', classes: ['autra-btn-content'] },
      ],
    };
    if (resolveCascade(rules, label, 'flex')?.value !== '1 1 auto')
      throw new Error(item + ' label flex');
  }
  const canvas = ['arch-stage', 'arch-canvas-wrap', 'arch-layer'];
  const path = [
    'arch-stage',
    'arch-canvas-wrap has-hover',
    'arch-layer',
    'arch-app-body',
    'arch-row-cards',
  ];
  const guide = ['arch-stage', 'arch-guide-panel', 'arch-guide-steps'];
  const card = ['sysio-stage', 'sysio-group', 'sysio-card'];
  const selected = { background: 'var(--selection)', 'border-color': 'var(--accent-fg)' };
  const toggle = { ...selected, color: 'var(--selection-text)' };
  const pressed = { 'aria-pressed': 'true' };
  const multiline = { height: 'auto' };
  verify(canvas, ['mod-card'], {}, multiline);
  verify(
    canvas,
    ['mod-card'],
    {},
    { background: 'var(--hover)', 'border-color': 'var(--accent-fg)' },
    'hover',
  );
  verify(
    canvas,
    ['mod-card', 'planned'],
    {},
    { background: 'var(--hover)', 'border-color': 'var(--border-strong)' },
    'hover',
    [0, 6, 0],
  );
  verify(guide, ['arch-guide-step'], {}, multiline);
  verify(['arch-instance-picker-list'], ['arch-instance-picker-item'], {}, multiline);
  for (const pseudo of ['', 'hover', 'active', 'focus-visible']) {
    verify(canvas, ['mod-card', 'is-selected'], pressed, selected, pseudo);
    verify(
      path,
      ['mod-card', 'is-selected', 'path-origin'],
      pressed,
      { ...selected, ...multiline },
      pseudo,
    );
    verify(
      ['arch-stage', 'arch-guide-panel', 'arch-guide-head', 'arch-scope-toggle'],
      [],
      pressed,
      toggle,
      pseudo,
    );
    verify(
      guide,
      ['arch-guide-step', 'is-recommended'],
      {},
      { ...multiline, background: 'var(--primary-soft)', 'border-color': 'var(--accent-fg)' },
      pseudo,
    );
    verify(
      ['sysio-stage', 'sysio-group', 'sysio-pill-rail'],
      ['sysio-mod-pill'],
      { 'aria-selected': 'true' },
      { ...toggle, ...multiline },
      pseudo,
    );
    verify(
      [...card, 'sysio-table'],
      ['sysio-row-link'],
      {},
      { ...multiline, color: 'var(--blue)' },
      pseudo,
    );
    verify(
      [...card, 'sysio-meta-strip'],
      ['sysio-link-chip'],
      {},
      { ...multiline, color: 'var(--blue)' },
      pseudo,
    );
  }
}

test('Wave 3C covers the two views and resolves multi-line, semantic and selected Button styles', () => {
  for (const view of ['ArchitectureCanvas', 'SystemIoOverviewView'])
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).not.toContain('src/features/views/' + view + '.tsx');
  check(css);
});
const moduleButton = '.arch-stage .arch-canvas-wrap .mod-card.autra-btn.autra-btn-ghost';
test.each([
  ['global table minimum', css + ' .sysio-stage .sysio-table {min-width:560px}', 'table geometry'],
  ['wrong ancestor', css.replaceAll('.arch-guide-head ', '.other '), 'background'],
  ['broken selection', css.replaceAll('aria-selected', 'aria-checked'), 'background'],
  ['late fixed height', css + ' .sysio-stage .sysio-table .sysio-row-link {height:28px}', 'height'],
  [
    'hover overrides selection',
    css + moduleButton + '.is-selected:hover{background:var(--hover)}',
    'background',
  ],
  [
    'planned hover loses emphasis',
    css.replace('.planned:not(:disabled):hover', '.planned:disabled:hover'),
    'background',
  ],
  [
    'planned hover loses border',
    css + moduleButton + '.planned:not(:disabled):hover{border-color:transparent}',
    'border-color',
  ],
  [
    'path origin overrides selected SWC',
    css.replace('.is-selected.path-origin', '.is-selected.other'),
    'background',
  ],
  [
    'pressed SWC loses selection on focus',
    css +
      moduleButton.replace('.arch-canvas-wrap', '.arch-canvas-wrap.has-hover') +
      '.is-selected.path-origin[aria-pressed=true]:focus-visible{background:var(--card)}',
    'background',
  ],
  [
    'wrong selected text',
    css.replaceAll('color: var(--selection-text)', 'color: var(--text)'),
    'color',
  ],
  [
    'recommended border lost',
    css +
      ' .arch-stage .arch-guide-panel .arch-guide-steps .autra-btn.autra-btn-ghost.is-recommended:hover{border-color:transparent}',
    'border-color',
  ],
  [
    'fixed guide height',
    css + ' .arch-guide-steps .arch-guide-step.is-recommended{height:28px}',
    'height',
  ],
  [
    'picker label shrinks',
    css + ' .arch-instance-picker-item .autra-btn-label{flex:0 0 auto}',
    'label flex',
  ],
  ['fixed pill height', css + ' .sysio-group .sysio-mod-pill{height:28px}', 'height'],
  ['fixed link height', css + ' .sysio-meta-strip .sysio-link-chip{height:28px}', 'height'],
  [
    'link loses semantic color',
    css.replace('.autra-btn-ghost.sysio-link-chip', '.autra-btn-ghost.other'),
    'color',
  ],
  [
    'nested mix',
    css +
      ' @media (min-height:600px){@container arch-stage (max-width:840px){.mod-card{background:color-mix(in srgb,var(--text),transparent)}}}',
    'color-mix',
  ],
])('rejects %s', (_, mutant, reason) => expect(() => check(mutant)).toThrow(reason));
