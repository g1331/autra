import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  compareSpecificity,
  parseStylesheetRules,
  resolveCascade,
} from './support/css-cascade.mjs';
import { LEGACY_UI_PRIMITIVE_ALLOWLIST } from '../eslint.config.mjs';

const read = (path) => readFileSync(new URL('../src/' + path + '.css', import.meta.url), 'utf8');
const arch = read('features/views/ArchitectureCanvas');
const io = read('features/views/SystemIoOverviewView');
const buttons = read('shared/ui/Button');
const workspace = read('app/Workspace');

function check(css) {
  const { rules, allDeclarations } = parseStylesheetRules(buttons + '\n' + css);
  if (allDeclarations.some(({ val }) => /color-mix\s*\(/i.test(val))) throw new Error('color-mix');
  function verify(ancestors, classes, attrs, property, expected, pseudo = '') {
    const target = {
      tag: 'button',
      classes: ['autra-btn', 'autra-btn-ghost', 'autra-btn-sm', ...classes],
      attrs: { 'data-size': 'sm', ...attrs },
      pseudo,
      ancestors: ancestors.map((name) => ({ classes: [name] })),
    };
    const win = resolveCascade(
      rules,
      target,
      property === 'background' ? ['background-color', 'background'] : property,
    );
    if (
      win?.value !== expected ||
      (property !== 'height' && compareSpecificity(win.specificity, [0, 5, 0]) <= 0)
    )
      throw new Error(classes.join('.') + ' ' + property + ' ' + JSON.stringify(win?.value));
  }
  // The workbench sets a global 560px table minimum, wider than the narrow I/O pane.
  const table = {
    tag: 'table',
    classes: ['sysio-table'],
    ancestors: [{ classes: ['sysio-stage'] }, { classes: ['sysio-table-wrap'] }],
  };
  const tableRules = [...parseStylesheetRules(workspace).rules, ...rules];
  if (
    resolveCascade(tableRules, table, 'min-width')?.value !== '0' ||
    resolveCascade(tableRules, table, 'table-layout')?.value !== 'fixed'
  )
    throw new Error('table geometry');
  const canvas = ['arch-stage', 'arch-canvas-wrap', 'arch-layer'];
  verify(canvas, ['mod-card'], {}, 'height', 'auto');
  verify(canvas, ['mod-card'], {}, 'background', 'var(--hover)', 'hover');
  verify(
    ['sysio-stage', 'sysio-group', 'sysio-card', 'sysio-table'],
    ['sysio-row-link'],
    {},
    'height',
    'auto',
  );
  verify(['arch-guide-steps'], ['arch-guide-step'], {}, 'height', 'auto');
  verify(['arch-instance-picker-list'], ['arch-instance-picker-item'], {}, 'height', 'auto');
  for (const pseudo of ['', 'hover', 'active']) {
    verify(canvas, ['mod-card', 'is-selected'], {}, 'background', 'var(--selection)', pseudo);
    verify(
      ['arch-stage', 'arch-guide-head', 'arch-scope-toggle'],
      [],
      { 'aria-pressed': 'true' },
      'background',
      'var(--selection)',
      pseudo,
    );
    verify(
      ['sysio-stage', 'sysio-group', 'sysio-pill-rail'],
      ['sysio-mod-pill'],
      { 'aria-selected': 'true' },
      'background',
      'var(--selection)',
      pseudo,
    );
    verify(
      ['sysio-stage', 'sysio-card', 'sysio-table'],
      ['sysio-row-link'],
      {},
      'color',
      'var(--blue)',
      pseudo,
    );
  }
}
const css = arch + '\n' + io;
test('Wave 3C covers the two views and resolves multi-line, semantic and selected Button styles', () => {
  for (const view of ['ArchitectureCanvas', 'SystemIoOverviewView'])
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).not.toContain('src/features/views/' + view + '.tsx');
  check(css);
});
test.each([
  ['global table minimum', css + ' .sysio-stage .sysio-table {min-width:560px}', 'table geometry'],
  ['wrong ancestor', css.replaceAll('.arch-guide-head ', '.other '), 'background'],
  ['broken selection', css.replaceAll('aria-selected', 'aria-checked'), 'background'],
  ['late fixed height', css + ' .sysio-stage .sysio-table .sysio-row-link {height:28px}', 'height'],
  [
    'hover overrides selection',
    css +
      ' .arch-stage .arch-canvas-wrap .mod-card.autra-btn.autra-btn-ghost.is-selected:hover{background:var(--hover)}',
    'background',
  ],
  [
    'nested mix',
    css +
      ' @media (min-height:600px){@container arch-stage (max-width:840px){.mod-card{background:color-mix(in srgb,var(--text),transparent)}}}',
    'color-mix',
  ],
])('rejects %s', (_, mutant, reason) => expect(() => check(mutant)).toThrow(reason));
