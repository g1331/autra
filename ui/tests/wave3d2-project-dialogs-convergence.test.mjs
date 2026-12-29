// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { Tabs } from '../src/features/project/Tabs';
import { renderDbcExportPreview } from '../src/features/project/ProjectDialogs';
import { localize, translate } from '../src/i18n';
import { mockController, mockProjection } from './support/workbench-state.mjs';
import { auditDomHardAssertions } from './ui-review/assertions.mjs';
import { parseStylesheetRules, resolveCascade } from './support/css-cascade.mjs';
import { LEGACY_UI_PRIMITIVE_ALLOWLIST } from '../eslint.config.mjs';

afterEach(cleanup);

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

// Replace only owned rules in their original import slots, leaving competing shared styles intact.
function mutateProject(changes) {
  return parseStylesheetRules(
    sheets
      .map(({ path, css }) => {
        const change = changes[path.replace('features/project/', '')];
        if (!change) return css;
        const changed = change(css);
        expect(changed, path).not.toBe(css);
        return changed;
      })
      .join('\n'),
  ).rules;
}
const value = (target, prop, rules = full.rules) => resolveCascade(rules, target, prop)?.value;
const banner = node('autra-banner can-remove-zero-banner', { 'data-tone': 'info' });
test('owned selector specificity beats ghost hover and the default info banner tone', () => {
  const weakened = mutateProject({
    'ProjectTree.css': (css) =>
      css.replace(
        ".tree-file-entry .tree-row.autra-btn.autra-btn-ghost[aria-selected='true']",
        ".tree-row[aria-selected='true']",
      ),
    'DbcDeltaDialog.css': (css) =>
      css.replace('button.autra-btn.autra-btn-ghost.seg-btn.active', '.seg-btn.active'),
    'CanChannelRemovalDialog.css': (css) =>
      css.replace('.autra-banner.can-remove-zero-banner', '.can-remove-zero-banner'),
  });
  for (const target of [
    button('tree-row', [node('tree-file-entry')], { 'aria-selected': 'true' }),
    button('seg-btn active', [node('dbc-delta-dialog'), node('seg-group')]),
  ]) {
    expect(value(target, background)).toBe('var(--selection)');
    expect(resolveCascade(weakened, target, background)?.selector).toContain(
      '.autra-btn.autra-btn-ghost',
    );
    expect(value(target, background, weakened)).toBe('var(--hover)');
  }
  expect(value(banner, background)).toBe('var(--primary-soft)');
  expect(value(banner, 'color')).toBe('var(--text)');
  expect(value(banner, 'border')).toBe('1px solid var(--primary)');
  expect(value(banner, background, weakened)).toBe('var(--info-bg)');
  expect(value(banner, 'color', weakened)).toBe('var(--info-fg)');
});
test('summary text and borders match frame directions and reject exchanged tokens', () => {
  const swapped = mutateProject({
    'DbcDeltaDialog.css': (css) =>
      css.replace(/--direction-(rx|tx)-fg/g, (_, dir) =>
        dir === 'rx' ? '--direction-tx-fg' : '--direction-rx-fg',
      ),
  });
  for (const dir of ['rx', 'tx']) {
    const summary = node('dbc-add-stat-pill is-' + dir);
    const row = node('dir-badge ' + dir);
    const color = value(row, 'color');
    expect(color).toBe('var(--direction-' + dir + '-fg)');
    for (const prop of ['color', 'border-color']) {
      expect(value(summary, prop)).toBe(color);
      expect(value(summary, prop, swapped)).not.toBe(value(row, 'color', swapped));
    }
  }
});
test('draft guard groups busy actions and restricts destructive hover to enabled buttons', () => {
  const ancestors = [node('workbench-dialog confirm'), { tag: 'footer' }];
  const wrap = { tag: 'span', ...node('disabled-tooltip-wrap') };
  expect(value({ ...wrap, ancestors }, 'margin-right')).toBe('0');
  expect(value(button('project-discard', ancestors), background)).toBe('var(--error-bg)');
  expect(
    value({ ...button('project-discard', [...ancestors, wrap]), disabled: true }, background),
  ).toBe('transparent');
  expect(value(button('project-discard', ancestors, { 'aria-disabled': 'true' }), background)).toBe(
    'transparent',
  );
});
test('only reveal rings a file and nested metadata remains aligned', () => {
  const row = button('tree-row', [node('tree-file-entry')], { 'aria-selected': 'true' });
  expect(value(row, 'box-shadow')).not.toBe('inset 0 0 0 1px var(--accent-fg)');
  expect(value({ ...row, classes: [...row.classes, 'is-revealed'] }, 'box-shadow')).toBe(
    'inset 0 0 0 1px var(--accent-fg)',
  );
  expect(
    value(
      { tag: 'small', ancestors: [row, node('autra-btn-content'), node('autra-btn-label')] },
      'margin-left',
    ),
  ).toBe('auto');
  expect(
    value(
      {
        ...node('ldf-metric-value'),
        ancestors: [node('ldf-import-dialog'), node('ldf-summary-card')],
      },
      'overflow-wrap',
    ),
  ).toBe('anywhere');
});
function atWidth(width) {
  return full.rules
    .filter((rule) =>
      rule.atRules.every((header) => {
        const match = /^@media \((min|max)-width:\s*(\d+)px\)$/.exec(header);
        return (
          match && (match[1] === 'min' ? width >= Number(match[2]) : width <= Number(match[2]))
        );
      }),
    )
    .map((rule) => ({ ...rule, atRules: [] }));
}
test('responsive layout changes at the preview, document and settings breakpoints', () => {
  const preview = { ...node('preview-layout'), ancestors: [node('project-preview-dialog')] };
  const tab = button('project-tab', [node('document-tabs'), node('', { role: 'presentation' })], {
    role: 'tab',
  });
  const content = {
    ...node('autra-btn-content'),
    ancestors: [node('settings-layout'), node('project-tab')],
  };
  const label = { ...node('autra-btn-label'), ancestors: [...content.ancestors, content] };
  expect(value(preview, 'grid-template-columns', atWidth(760))).toBe('minmax(0,1fr)');
  expect(value(preview, 'grid-template-columns', atWidth(761))).toBe('196px minmax(0,1fr)');
  expect(value(tab, 'display', atWidth(840))).toBe('block');
  expect(value(tab, 'display', atWidth(841))).toBe('inline-flex');
  expect(value(content, 'gap', atWidth(740))).toBe('var(--space-1)');
  expect(value(content, 'gap', atWidth(741))).toBe('var(--space-2)');
  for (const target of [content, label]) expect(value(target, 'flex', atWidth(741))).toBe('1');
});
test('disabled tree and export actions expose exactly one tooltip trigger', () => {
  const tree = render(
    createElement(ProjectTree, {
      controller: mockController({
        treeVisible: true,
        treeMode: 'objects',
        projection: mockProjection(),
      }),
    }),
  );
  const preview = (directory) =>
    renderDbcExportPreview(
      mockController({
        native: true,
        dbcExportDirectory: directory,
        dbcExportPreview: { channels: [] },
      }),
      { t: translate, text: localize },
      '',
      () => {},
    );
  const dialog = render(preview(''));
  for (const action of [
    tree.getByTestId('tree-collapse-all'),
    dialog.getByTestId('dbc-export-open-dir'),
  ]) {
    expect(action.disabled).toBe(true);
    expect(action.hasAttribute('data-tooltip-label')).toBe(false);
    const wrap = action.closest('.disabled-tooltip-wrap');
    expect(wrap.dataset.tooltipLabel).toBe(wrap.dataset.disabledReason);
    expect(wrap.dataset.tooltipLabel).toBeTruthy();
  }
  dialog.rerender(preview('/tmp'));
  const open = dialog.getByTestId('dbc-export-open-dir');
  expect(open.closest('.disabled-tooltip-wrap')).toBeNull();
  expect(open.dataset.tooltipLabel).toBe(open.getAttribute('aria-label'));
});
test('disabled tab close preserves a single tab stop and the caller-supplied reason', () => {
  const reason = 'Pinned by the workspace';
  const view = render(
    createElement(Tabs, {
      id: 'example',
      label: 'Documents',
      selected: 'a',
      onSelect: () => {},
      items: [
        {
          key: 'a',
          label: 'A',
          onClose: () => {},
          closeLabel: 'Close',
          closeDisabled: true,
          closeDisabledReason: reason,
          closeIcon: 'x',
        },
        { key: 'b', label: 'B' },
      ],
    }),
  );
  const list = view.getByRole('tablist');
  const active = view.getByRole('tab', { selected: true });
  expect(
    [...list.querySelectorAll('button,[tabindex]')].filter(
      (el) => !el.disabled && el.tabIndex === 0,
    ),
  ).toEqual([active]);
  expect(list.querySelector('.disabled-tooltip-wrap')).toBeNull();
  expect(active.getAttribute('aria-description')).toBe(reason);
  const close = list.querySelector('.tab-close');
  expect(close.tabIndex).toBe(-1);
  expect(close.disabled).toBe(true);
  expect(close.dataset.tooltipLabel).toBe(reason);
});

test.each(['light', 'dark'])(
  'Harbor %s audit identifies both swapped summary directions',
  (theme) => {
    const tokens = full.rules.find(
      (rule) =>
        rule.decls.has('--direction-rx-fg') &&
        rule.selectors.some(({ text }) =>
          theme === 'light' ? text === ':root' : /^:root\[data-theme=["']?dark/.test(text),
        ),
    ).decls;
    const sheet = document.createElement('style');
    sheet.textContent =
      ':root{' +
      [...tokens]
        .filter(([key]) => key.startsWith('--direction-'))
        .map(([key, val]) => key + ':' + val)
        .join(';') +
      '}';
    document.head.append(sheet);
    try {
      const dirs = ['rx', 'tx'];
      const color = (dir, kind = 'fg') => tokens.get('--direction-' + dir + '-' + kind);
      const view = render(
        createElement(
          'div',
          {},
          ...dirs.flatMap((dir) => [
            createElement(
              'span',
              { className: 'dbc-add-stat-pill is-' + dir, style: { color: color(dir) } },
              dir + ' 1',
            ),
            createElement(
              'span',
              {
                className: 'dir-badge ' + dir,
                style: { color: color(dir), backgroundColor: color(dir, 'bg') },
              },
              dir,
            ),
          ]),
        ),
      );
      for (const el of view.container.querySelectorAll('span'))
        el.getBoundingClientRect = () => new DOMRect(10, 10, 60, 24);
      const violations = () =>
        auditDomHardAssertions({ doc: document, win: window }).violations.filter(
          (v) => v.category === 'direction-color-mismatch',
        );
      expect(violations()).toEqual([]);
      view.container.querySelector('.is-rx').style.color = color('tx');
      view.container.querySelector('.is-tx').style.color = color('rx');
      expect(violations().map((v) => v.detail.dir)).toEqual(dirs);
    } finally {
      sheet.remove();
    }
  },
);
