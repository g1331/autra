import { readFileSync, readdirSync } from 'node:fs';
import { sep } from 'node:path';
import { generate, parse, walk } from 'css-tree';
import { describe, expect, test } from 'vitest';

// Runtime-injected CSS custom properties from layout handles, toast, code viewer, splitters & Radix.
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

// Temporary fallback allowances from Wave 1A are eliminated now that #1174 has merged.
// Any entry added here must be exhausted to exact count 0; unused or exceeded entries fail.
const deliveryFallbacks = {};

// Migrated & newly authored directories under strict Direction A token discipline.
// Wave 2/3 append migrated feature directories/files here incrementally.
const STRICT_CSS_SCOPE = ['shared/ui/'];
const STRICT_CSS_EXEMPT = new Set(['shared/ui/base.css']);

const RAW_COLOR_FUNCTIONS = new Set([
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
]);

const COLOR_BEARING_PROPERTIES = new Set([
  'color',
  'background',
  'background-color',
  'border',
  'border-color',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline',
  'outline-color',
  'fill',
  'stroke',
  'box-shadow',
  'text-decoration-color',
  'caret-color',
  'accent-color',
]);

const NAMED_COLORS = new Set([
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'black',
  'blanchedalmond',
  'blue',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'cyan',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkslategrey',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'fuchsia',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'green',
  'greenyellow',
  'grey',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightslategrey',
  'lightsteelblue',
  'lightyellow',
  'lime',
  'limegreen',
  'linen',
  'magenta',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'navy',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'red',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'slategrey',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
  'yellowgreen',
]);

const BORDER_RADIUS_PROPERTIES = new Set([
  'border-radius',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
]);

// Direction A radii: 0 / 4 / 8 px (plus 50% only for true circles & status dots).
const ALLOWED_RADIUS_DIMENSIONS = new Set(['0px', '4px', '8px']);
// Direction A type scale: 11/14, 12/16, 13/20, 14/20, 20/28, 22/30.
const ALLOWED_FONT_SIZES = new Set(['11px', '12px', '13px', '14px', '20px', '22px']);

const DISABLE_COMMENT_RE =
  /\b(?:stylelint|eslint|css-tokens|token-check|autra-css)-disable(?:-next-line|-line)?\b|@ts-(?:ignore|expect-error|nocheck)\b/i;

function isStrictCssFile(file) {
  if (STRICT_CSS_EXEMPT.has(file)) return false;
  return STRICT_CSS_SCOPE.some((prefix) => file === prefix || file.startsWith(prefix));
}

function hasThemeLiteralNode(valueNode) {
  let found = false;
  walk(valueNode, (node) => {
    if (found) return;
    if (node.type === 'Hash') {
      found = true;
    } else if (node.type === 'Function' && RAW_COLOR_FUNCTIONS.has(node.name.toLowerCase())) {
      found = true;
    } else if (node.type === 'Url' && /data:image\/svg\+xml/i.test(node.value)) {
      found = true;
    }
  });
  return found;
}

function extractVarRefs(valueNode) {
  const refs = [];
  walk(valueNode, (node) => {
    if (node.type === 'Function' && node.name.toLowerCase() === 'var') {
      const first = node.children.first;
      if (first && first.type === 'Identifier' && first.name.startsWith('--')) {
        refs.push({
          name: first.name,
          fallback: node.children.size > 1,
          line: node.loc.start.line,
        });
      }
    }
  });
  return refs;
}

export function inspect(css) {
  const declarations = new Set();
  const declarationList = [];
  const declDeps = new Map();
  const references = [];
  const themeDecls = { light: new Map(), dark: new Map() };
  const ast = parse(css, {
    parseCustomProperty: true, // Walk nested var() fallbacks and token definitions too.
    positions: true,
    onParseError(error) {
      throw error;
    },
  });

  function visitRule(rule, insideMedia) {
    const selectors = [];
    if (rule.prelude && rule.prelude.type === 'SelectorList') {
      rule.prelude.children.forEach((sel) => {
        selectors.push(generate(sel).replace(/\s+/g, ' ').trim());
      });
    }
    const isTopLightRoot = !insideMedia && selectors.includes(':root');
    const isTopDarkRoot =
      !insideMedia &&
      selectors.some(
        (sel) => sel === ":root[data-theme='dark']" || sel === ':root[data-theme="dark"]',
      );

    rule.block.children.forEach((child) => {
      if (child.type !== 'Declaration') return;
      if (child.property.startsWith('--')) {
        declarations.add(child.property);
        const line = child.loc.start.line;
        declarationList.push({ property: child.property, line });
        const refs = extractVarRefs(child.value);
        if (!declDeps.has(child.property)) declDeps.set(child.property, new Set());
        for (const ref of refs) declDeps.get(child.property).add(ref.name);

        if (isTopLightRoot) {
          themeDecls.light.set(child.property, {
            line,
            hasThemeLiteral: hasThemeLiteralNode(child.value),
            rawValue: generate(child.value).trim(),
          });
        }
        if (isTopDarkRoot) {
          themeDecls.dark.set(child.property, {
            line,
            hasThemeLiteral: hasThemeLiteralNode(child.value),
            rawValue: generate(child.value).trim(),
          });
        }
      }
    });
  }

  walk(ast, {
    visit: 'Rule',
    enter(node) {
      let insideMedia = false;
      if (this.atrule && this.atrule.name.toLowerCase() === 'media') {
        insideMedia = true;
      }
      visitRule(node, insideMedia);
    },
  });

  walk(ast, (node) => {
    if (node.type === 'Function' && node.name.toLowerCase() === 'var') {
      const first = node.children.first;
      if (first && first.type === 'Identifier' && first.name.startsWith('--')) {
        references.push({
          name: first.name,
          fallback: node.children.size > 1,
          line: node.loc.start.line,
        });
      }
    }
  });

  return { ast, css, declarations, declarationList, declDeps, references, themeDecls };
}

export function undefinedTokens(
  file,
  { declarations, references },
  {
    baseTokens = base,
    declaredTokens = declared,
    runtimeTokens = runtime,
    fallbackAllowlist = deliveryFallbacks,
  } = {},
) {
  const remaining = { ...(fallbackAllowlist[file] || {}) };
  const errors = [];
  for (const { name, fallback, line } of references) {
    if (baseTokens.has(name) || declarations.has(name) || runtimeTokens.has(name)) continue;
    // Shared animations and segmented controls accept optional overrides from other sheets.
    if (fallback && declaredTokens.has(name)) continue;
    if (fallback && remaining[name] > 0) {
      remaining[name]--;
      continue;
    }
    errors.push(`${file}:${line} ${name}`);
  }
  for (const [name, left] of Object.entries(remaining)) {
    if (left !== 0) {
      errors.push(`${file}: unused fallback allowance ${name} (remaining ${left})`);
    }
  }
  return errors;
}

export function checkFallbackAllowlistFiles(sheetsMap, fallbackAllowlist = deliveryFallbacks) {
  const errors = [];
  for (const file of Object.keys(fallbackAllowlist)) {
    if (!sheetsMap.has(file)) {
      errors.push(`${file}: fallback allowlist targets missing stylesheet`);
    }
  }
  return errors;
}

export function checkThemeSymmetry(baseSheet) {
  const errors = [];
  const { light, dark } = baseSheet.themeDecls;
  // 1. Subset invariant: every token in :root[data-theme='dark'] must exist in :root.
  for (const [token, info] of dark) {
    if (!light.has(token)) {
      errors.push(`base.css:${info.line} dark theme defines ${token} missing from light :root`);
    }
  }
  // 2. Completeness invariant: every theme-literal token (color/shadow/SVG) in :root must have a dark override.
  for (const [token, info] of light) {
    if (info.hasThemeLiteral && !dark.has(token)) {
      errors.push(
        `base.css:${info.line} light :root defines themed literal ${token} missing from :root[data-theme='dark']`,
      );
    }
  }
  return errors;
}

export function findAliasCycles(sheetsMap) {
  const graph = new Map();
  for (const sheet of sheetsMap.values()) {
    for (const [prop, deps] of sheet.declDeps) {
      if (!graph.has(prop)) graph.set(prop, new Set());
      for (const dep of deps) graph.get(prop).add(dep);
    }
  }

  const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = visited
  const stack = [];
  const cycles = new Set();

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    const deps = graph.get(node);
    if (deps) {
      for (const next of [...deps].sort()) {
        const nextState = state.get(next) || 0;
        if (nextState === 1) {
          const start = stack.indexOf(next);
          const cycle = [...stack.slice(start), next];
          cycles.add(cycle.join(' -> '));
        } else if (nextState === 0 && graph.has(next)) {
          dfs(next);
        }
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const node of [...graph.keys()].sort()) {
    if ((state.get(node) || 0) === 0) dfs(node);
  }
  return [...cycles].sort();
}

export function findProtectedRedefinitions(sheetsMap, protectedTokens) {
  const errors = [];
  for (const [file, sheet] of sheetsMap) {
    if (file === 'shared/ui/base.css') continue;
    for (const { property, line } of sheet.declarationList) {
      if (protectedTokens.has(property)) {
        errors.push(`${file}:${line} redefines protected global token ${property}`);
      }
    }
  }
  return errors;
}

export function strictTokenViolations(file, sheet) {
  const errors = [];

  // 1. Reject inline lint/check disable comments.
  const commentRe = /\/\*[\s\S]*?\*\//g;
  let match;
  while ((match = commentRe.exec(sheet.css)) !== null) {
    if (DISABLE_COMMENT_RE.test(match[0])) {
      const line = sheet.css.slice(0, match.index).split('\n').length;
      errors.push(`${file}:${line} forbidden inline lint/check disable comment`);
    }
  }

  // 2. Walk declarations for raw colors, color-mix(), off-scale radii, and off-scale font sizes.
  walk(sheet.ast, {
    visit: 'Declaration',
    enter(decl) {
      const prop = decl.property.toLowerCase();
      const line = decl.loc.start.line;

      walk(decl.value, (node) => {
        if (node.type === 'Hash') {
          errors.push(`${file}:${node.loc.start.line} raw hex color #${node.value} in ${prop}`);
        } else if (node.type === 'Function') {
          const fn = node.name.toLowerCase();
          if (fn === 'color-mix') {
            errors.push(`${file}:${node.loc.start.line} forbidden color-mix() outside base.css`);
          } else if (RAW_COLOR_FUNCTIONS.has(fn)) {
            errors.push(`${file}:${node.loc.start.line} raw color function ${fn}() in ${prop}`);
          }
        } else if (
          node.type === 'Identifier' &&
          COLOR_BEARING_PROPERTIES.has(prop) &&
          NAMED_COLORS.has(node.name.toLowerCase())
        ) {
          errors.push(`${file}:${node.loc.start.line} raw named color ${node.name} in ${prop}`);
        }
      });

      if (BORDER_RADIUS_PROPERTIES.has(prop)) {
        walk(decl.value, (node) => {
          if (node.type === 'Dimension') {
            const dim = `${node.value}${node.unit.toLowerCase()}`;
            if (!ALLOWED_RADIUS_DIMENSIONS.has(dim)) {
              errors.push(
                `${file}:${line} off-scale border-radius ${dim} (allowed: 0, 4px, 8px, 50% or var(--radius-*))`,
              );
            }
          } else if (node.type === 'Percentage' && node.value !== '50') {
            errors.push(
              `${file}:${line} off-scale border-radius ${node.value}% (allowed: 0, 4px, 8px, 50% or var(--radius-*))`,
            );
          } else if (node.type === 'Number' && Number(node.value) !== 0) {
            errors.push(`${file}:${line} invalid border-radius ${node.value}`);
          }
        });
      }

      if (prop === 'font-size') {
        walk(decl.value, (node) => {
          if (node.type === 'Dimension') {
            const dim = `${node.value}${node.unit.toLowerCase()}`;
            if (!ALLOWED_FONT_SIZES.has(dim)) {
              errors.push(
                `${file}:${line} off-scale font-size ${dim} (allowed: 11/12/13/14/20/22px or var(--font-size-*))`,
              );
            }
          }
        });
      }
    },
  });

  return errors;
}

const src = new URL('../src/', import.meta.url);
const sheets = new Map();
for (const path of readdirSync(src, { recursive: true })) {
  if (!path.endsWith('.css')) continue;
  const file = path.split(sep).join('/');
  sheets.set(file, inspect(readFileSync(new URL(file, src), 'utf8')));
}
const baseSheet = sheets.get('shared/ui/base.css');
const base = baseSheet.declarations;
const declared = new Set([...sheets.values()].flatMap((sheet) => [...sheet.declarations]));

describe('CSS AST token & Direction A anti-drift guardrails', () => {
  test('discovers real stylesheets and validates all var() providers with exhausted fallbacks', () => {
    expect(sheets.size).toBeGreaterThan(20);
    expect(baseSheet).toBeDefined();
    expect(deliveryFallbacks).toEqual({});
    expect(checkFallbackAllowlistFiles(sheets)).toEqual([]);
    expect([...sheets].flatMap(([file, sheet]) => undefinedTokens(file, sheet))).toEqual([]);
  });

  test(':root[data-theme="dark"] is a symmetric subset of :root covering all themed literals', () => {
    expect(baseSheet.themeDecls.dark.size).toBeGreaterThan(40);
    expect(checkThemeSymmetry(baseSheet)).toEqual([]);
  });

  test('detects zero custom property alias cycles across all stylesheets', () => {
    expect(findAliasCycles(sheets)).toEqual([]);
  });

  test('forbids redefining protected global tokens outside base.css', () => {
    expect(findProtectedRedefinitions(sheets, base)).toEqual([]);
  });

  test('enforces strict Direction A token rules on shared/ui/ stylesheets', () => {
    const strictFiles = [...sheets.keys()].filter(isStrictCssFile).sort();
    expect(strictFiles).toContain('shared/ui/Button.css');
    expect(strictFiles).toContain('shared/ui/Dialog.css');
    expect(strictFiles).toContain('shared/ui/SelectField.css');
    const violations = strictFiles.flatMap((file) => strictTokenViolations(file, sheets.get(file)));
    expect(violations).toEqual([]);
  });

  // Positive & negative self-tests calling the real AST checker functions directly.
  test('negative self-test: rejects missing variables including nested fallbacks and parse errors', () => {
    const css = inspect(
      '.x { color: var(--nonexistent-token); background: var(--canvas, var(--typo)); }',
    );
    expect(undefinedTokens('sample.css', css)).toEqual([
      'sample.css:1 --nonexistent-token',
      'sample.css:1 --typo',
    ]);
    expect(() => inspect('.broken { color: var(--a; }')).toThrow();
  });

  test('positive self-test: accepts direction tokens, Radix vars, and strict Direction A tokens', () => {
    const css = inspect(
      '.ok { color: var(--direction-rx-fg); background: var(--canvas); border-radius: var(--radius-control); font-size: var(--font-size-sm); width: var(--radix-select-trigger-width); } .dot { border-radius: 50%; }',
    );
    expect(undefinedTokens('shared/ui/Good.css', css)).toEqual([]);
    expect(strictTokenViolations('shared/ui/Good.css', css)).toEqual([]);
  });

  test('negative self-test: enforces exact exhaustion of fallback allowlists (under-used and over-used)', () => {
    const file = 'features/delivery/Sample.css';
    const allowlist = { [file]: { '--legacy-warn': 2 } };
    const overUsed = inspect(
      '.a { color: var(--legacy-warn, red); fill: var(--legacy-warn, red); stroke: var(--legacy-warn, red); }',
    );
    expect(undefinedTokens(file, overUsed, { fallbackAllowlist: allowlist })).toEqual([
      `${file}:1 --legacy-warn`,
    ]);

    const underUsed = inspect('.a { color: var(--legacy-warn, red); }');
    expect(undefinedTokens(file, underUsed, { fallbackAllowlist: allowlist })).toEqual([
      `${file}: unused fallback allowance --legacy-warn (remaining 1)`,
    ]);

    const exact = inspect('.a { color: var(--legacy-warn, red); fill: var(--legacy-warn, red); }');
    expect(undefinedTokens(file, exact, { fallbackAllowlist: allowlist })).toEqual([]);
    expect(checkFallbackAllowlistFiles(new Map(), allowlist)).toEqual([
      `${file}: fallback allowlist targets missing stylesheet`,
    ]);
  });

  test('negative self-test: rejects :root[data-theme="dark"] asymmetry in both directions', () => {
    const asymmetric = inspect(`
      :root {
        --shell: #e6e3db;
        --missing-in-dark: #ae3821;
        --radius-control: 4px;
      }
      :root[data-theme='dark'] {
        --shell: #151616;
        --orphan-in-dark: #ff896e;
      }
    `);
    expect(checkThemeSymmetry(asymmetric)).toEqual([
      expect.stringContaining('dark theme defines --orphan-in-dark missing from light :root'),
      expect.stringContaining(
        "light :root defines themed literal --missing-in-dark missing from :root[data-theme='dark']",
      ),
    ]);
  });

  test('negative self-test: detects direct, 2-node, and 3-node variable alias cycles', () => {
    const cyclic = inspect(`
      :root {
        --self: var(--self);
        --a: var(--b);
        --b: var(--a);
        --x: var(--y);
        --y: var(--z);
        --z: var(--missing, var(--x));
      }
    `);
    const cycles = findAliasCycles(new Map([['cyclic.css', cyclic]]));
    expect(cycles).toEqual(['--a -> --b -> --a', '--self -> --self', '--x -> --y -> --z -> --x']);
  });

  test('negative self-test: rejects redefining protected global tokens outside base.css', () => {
    const rogue = inspect('.panel { --primary: #00ff00; --local-ok: 4px; }');
    expect(findProtectedRedefinitions(new Map([['features/demo/Rogue.css', rogue]]), base)).toEqual(
      ['features/demo/Rogue.css:1 redefines protected global token --primary'],
    );
  });

  test('negative self-test: strict scope rejects raw colors, color-mix(), off-scale radius/font-size, and disable comments', () => {
    const bad = inspect(`
      /* stylelint-disable color-no-hex */
      /* css-tokens-disable-next-line */
      .bad {
        color: #ff0000;
        background: rgb(10 20 30 / 0.5);
        border-color: hsl(210 50% 40%);
        outline-color: crimson;
        fill: color-mix(in srgb, var(--primary) 20%, transparent);
        border-radius: 6px;
        font-size: 11.5px;
      }
    `);
    const violations = strictTokenViolations('shared/ui/Bad.css', bad);
    expect(violations).toEqual([
      expect.stringContaining('forbidden inline lint/check disable comment'),
      expect.stringContaining('forbidden inline lint/check disable comment'),
      expect.stringContaining('raw hex color #ff0000'),
      expect.stringContaining('raw color function rgb()'),
      expect.stringContaining('raw color function hsl()'),
      expect.stringContaining('raw named color crimson'),
      expect.stringContaining('forbidden color-mix() outside base.css'),
      expect.stringContaining('off-scale border-radius 6px'),
      expect.stringContaining('off-scale font-size 11.5px'),
    ]);
  });
});
