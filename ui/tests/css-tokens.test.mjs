import { readFileSync, readdirSync } from 'node:fs';
import { sep } from 'node:path';
import { parse, walk } from 'css-tree';
import { expect, test } from 'vitest';

// Inline styles from the workbench layout, toast, code viewer and communication splitters.
const runtime = new Set([
  '--panel-resize-cursor',
  '--panel-tools-height',
  '--panel-tools-max-height',
  '--panel-tree-width',
  '--panel-tree-max-width',
  '--panel-inspector-width',
  '--panel-inspector-max-width',
  '--ui-zoom-scale',
  '--toast-duration',
  '--vcv-gutter-ch',
  '--comm-master-width',
  '--comm-signals-ratio',
  // Radix sets these on the corresponding popup or its wrapper.
  '--radix-context-menu-content-available-height',
  '--radix-context-menu-content-transform-origin',
  '--radix-menubar-content-available-height',
  '--radix-menubar-content-transform-origin',
  '--radix-popover-content-transform-origin',
  '--radix-popper-transform-origin',
  '--radix-select-content-available-height',
  '--radix-select-content-transform-origin',
  '--radix-select-trigger-width',
]);

// Remove with #1174. Only existing fallback uses in these two files are permitted.
const deliveryFallbacks = {
  'features/delivery/IntegrationDelivery.css': { '--font-label': 1, '--ink': 4, '--ink-muted': 11 },
  'features/delivery/GitDiffViewer.css': { '--warn': 1, '--warn-bg': 1, '--warn-border': 1 },
};

function inspect(css) {
  const declarations = new Set();
  const references = [];
  const ast = parse(css, {
    parseCustomProperty: true, // Walk nested var() fallbacks and token definitions too.
    positions: true,
    onParseError(error) {
      throw error;
    },
  });
  walk(ast, (node) => {
    if (node.type === 'Declaration' && node.property.startsWith('--')) {
      declarations.add(node.property);
    }
    if (node.type === 'Function' && node.name.toLowerCase() === 'var') {
      references.push({
        name: node.children.first.name,
        fallback: node.children.size > 1,
        line: node.loc.start.line,
      });
    }
  });
  return { declarations, references };
}

const src = new URL('../src/', import.meta.url);
const sheets = new Map();
for (const path of readdirSync(src, { recursive: true })) {
  if (!path.endsWith('.css')) continue;
  const file = path.split(sep).join('/');
  sheets.set(file, inspect(readFileSync(new URL(file, src), 'utf8')));
}
const base = sheets.get('shared/ui/base.css').declarations;
const declared = new Set([...sheets.values()].flatMap((sheet) => [...sheet.declarations]));

function undefinedTokens(file, { declarations, references }) {
  const remaining = { ...deliveryFallbacks[file] };
  const errors = [];
  for (const { name, fallback, line } of references) {
    if (base.has(name) || declarations.has(name) || runtime.has(name)) continue;
    // Shared animations and segmented controls accept optional overrides from other sheets.
    if (fallback && declared.has(name)) continue;
    if (fallback && remaining[name] > 0) {
      remaining[name]--;
      continue;
    }
    errors.push(`${file}:${line} ${name}`);
  }
  return errors;
}

test('all stylesheet variables have a provider', () => {
  expect([...sheets].flatMap(([file, sheet]) => undefinedTokens(file, sheet))).toEqual([]);
});

test('rejects missing variables including nested fallbacks', () => {
  const css = inspect(
    '.x { color: var(--nonexistent-token); background: var(--canvas, var(--typo)); }',
  );
  expect(undefinedTokens('sample.css', css)).toEqual([
    'sample.css:1 --nonexistent-token',
    'sample.css:1 --typo',
  ]);
});

test('accepts direction tokens and the Radix select width', () => {
  const css = inspect(
    '.x { color: var(--direction-rx-fg); width: var(--radix-select-trigger-width); }',
  );
  expect(undefinedTokens('sample.css', css)).toEqual([]);
});

test('delivery exceptions require the right file, a fallback and a remaining use', () => {
  const file = 'features/delivery/GitDiffViewer.css';
  const css = inspect(
    '.x { color: var(--warn); fill: var(--warn, red); stroke: var(--warn, red); }',
  );
  expect(undefinedTokens(file, css)).toEqual([`${file}:1 --warn`, `${file}:1 --warn`]);
  expect(undefinedTokens('other.css', css)).toHaveLength(3);
});
