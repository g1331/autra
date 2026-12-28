import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { parseStylesheetRules, resolveCascade } from './support/css-cascade.mjs';
import { LEGACY_UI_PRIMITIVE_ALLOWLIST } from '../eslint.config.mjs';

const read = (path) => readFileSync(resolve(import.meta.dirname, '../src', path), 'utf8');
const sheets = [...read('styles.css').matchAll(/^@import ['"]\.\/([^'"]+)['"];/gm)].map(
  ([, path]) => ({ path, css: read(path) }),
);
const project = sheets.filter(({ path }) => path.startsWith('features/project/'));
const full = parseStylesheetRules(sheets.map(({ css }) => css).join('\n'));
const node = (classes, attrs = {}) => ({ classes: classes.split(' '), attrs });
const button = (classes, ancestors, attrs = {}) => ({
  ...node(
    'autra-btn autra-btn-ghost ' +
      (classes.includes('seg-btn') ? 'autra-btn-sm ' : 'autra-btn-md ') +
      classes,
    attrs,
  ),
  tag: 'button',
  pseudo: 'hover',
  ancestors,
});
const selected = { 'aria-selected': 'true', role: 'tab' };
const background = ['background', 'background-color'];
const cases = [
  [
    'virtual extent',
    { ...node('project-tree-spacer'), ancestors: [node('tree-content')] },
    'height',
    'var(--tree-spacer-height)',
    '.tree-content > .project-tree-spacer',
  ],
  [
    'virtual offset',
    { ...node('tree-row'), ancestors: [node('project-tree-spacer')] },
    'top',
    'var(--tree-row-top)',
    '.project-tree-spacer > .tree-row',
  ],
  [
    'drag offset',
    { ...node('is-reorderable'), ancestors: [node('is-tab-dragging', { role: 'tablist' })] },
    'transform',
    'translate3d(var(--tab-drag-x),0,0)',
    '[role=tablist].is-tab-dragging > .is-reorderable',
  ],
  [
    'tree selection',
    button('tree-row', [node('tree-file-entry')], { 'aria-selected': 'true' }),
    background,
    'var(--selection)',
    '.tree-file-entry button.tree-row.autra-btn.autra-btn-ghost[aria-selected=true]:hover',
  ],
  [
    'file row height',
    button('tree-row', [node('tree-file-entry')]),
    'height',
    'auto',
    '.tree-file-entry > button.autra-btn.tree-row',
  ],
  [
    'panel selection',
    button(
      'project-tab',
      [node('panel-tabs'), node('', { role: 'tablist' }), node('', { role: 'presentation' })],
      selected,
    ),
    background,
    'var(--selection)',
    '.panel-tabs [role=tablist] button.autra-btn.autra-btn-ghost[role=tab][aria-selected=true]:hover',
  ],
  [
    'tab height',
    button(
      'project-tab',
      [node('', { role: 'tablist' }), node('', { role: 'presentation' })],
      selected,
    ),
    'height',
    'auto',
    '[role=tablist] > [role=presentation] > button.autra-btn[role=tab]',
  ],
  [
    'discard',
    button('project-discard', [node('workbench-dialog'), { tag: 'footer' }]),
    'color',
    'var(--error)',
    '.workbench-dialog > footer button.autra-btn.autra-btn-ghost.project-discard:hover',
  ],
  [
    'pressed CAN FD format',
    button('seg-btn active', [node('dbc-delta-dialog'), node('seg-group')], {
      'aria-pressed': 'true',
    }),
    background,
    'var(--selection)',
    '.dbc-delta-dialog .seg-group button.autra-btn.autra-btn-ghost.seg-btn[aria-pressed=true]:hover',
  ],
  [
    'active document',
    button(
      'project-tab',
      [node('document-tabs'), node('active', { role: 'presentation' })],
      selected,
    ),
    background,
    'var(--canvas)',
    '.document-tabs .active > button.autra-btn.autra-btn-ghost.project-tab[aria-selected=true]:hover',
  ],
  [
    'removal hover',
    {
      ...node('autra-btn autra-btn-danger autra-btn-md can-remove-confirm-btn'),
      tag: 'button',
      pseudo: 'hover',
      ancestors: [node('workbench-dialog can-remove-dialog'), { tag: 'footer' }],
    },
    background,
    'var(--danger-hover)',
    '.can-remove-dialog button.autra-btn.autra-btn-danger.can-remove-confirm-btn:not(:disabled):hover',
  ],
  [
    'export file card',
    button(
      'dbc-export-channel-btn',
      [node('project-preview-dialog'), node('preview-layout'), { tag: 'nav' }],
      { 'aria-current': 'true' },
    ),
    'height',
    'auto',
    '.project-preview-dialog .preview-layout nav button.autra-btn.dbc-export-channel-btn',
  ],
  ...['dbc-delta-dialog', 'ldf-import-dialog', 'can-remove-dialog'].map((dialog) => [
    dialog,
    button('seg-btn active', [node(dialog), node('seg-group')], selected),
    background,
    'var(--selection)',
    `.${dialog} .seg-group button.autra-btn.autra-btn-ghost.seg-btn.active:hover`,
  ]),
];
test.each(cases)(
  '%s survives the complete stylesheet order and detects a later collision',
  (_, target, prop, value, selector) => {
    const winner = (rules) => resolveCascade(rules, target, prop)?.value;
    expect(winner(full.rules)).toBe(value);
    const property = Array.isArray(prop) ? 'background-color' : prop;
    const regression =
      {
        height: value === 'auto' ? '28px' : '0px',
        top: '0px',
        transform: 'none',
        color: 'var(--text)',
      }[property] ?? 'var(--hover)';
    const mutation = parseStylesheetRules(selector + '{' + property + ':' + regression + '}')
      .rules[0];
    mutation.order = full.rules.length;
    expect(winner([...full.rules, mutation])).toBe(regression);
  },
);
function mixes(css) {
  return parseStylesheetRules(css)
    .allDeclarations.filter((d) => /color-mix\s*\(/i.test(d.val))
    .map((d) => d.prop);
}
test('project sheets reject nested color mixing and project controls have no legacy exception', () => {
  expect(LEGACY_UI_PRIMITIVE_ALLOWLIST.filter((p) => p.includes('features/project/'))).toEqual([]);
  expect(project.map((s) => s.path)).toEqual(
    expect.arrayContaining(
      [
        'ProjectTree',
        'SourceDocument',
        'LdfImportDialog',
        'CanChannelRemovalDialog',
        'DbcDeltaDialog',
      ].map((n) => 'features/project/' + n + '.css'),
    ),
  );
  for (const { css, path } of project) expect(mixes(css), path).toEqual([]);
  for (const condition of ['@media (width < 900px)', '@container (width < 400px)']) {
    expect(mixes(condition + '{.tree-row{background:color-mix(in srgb,red,blue)}}')).toContain(
      'background',
    );
  }
});
