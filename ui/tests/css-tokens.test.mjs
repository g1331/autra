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
  '--vcv-spacer-height',
  '--vcv-window-offset-y',
  '--comm-master-width',
  '--comm-signals-ratio',
  '--comm-spacer-height',
  '--editor-spacer-height',
  '--tree-indent',
  '--tree-row-top',
  '--tree-row-height',
  '--tree-scrollbar-width',
  '--tree-spacer-height',
  '--tab-drag-x',
  '--lin-slot-weight',
  '--sched-tick-left',
  '--update-progress-width',
  // Radix sets these on the corresponding popup or its wrapper.
  '--radix-context-menu-content-available-height',
  '--radix-context-menu-content-transform-origin',
  '--radix-menubar-content-available-height',
  '--radix-menubar-content-transform-origin',
  '--radix-popover-content-available-height',
  '--radix-popover-content-transform-origin',
  '--radix-popper-transform-origin',
  '--radix-select-content-available-height',
  '--radix-select-content-transform-origin',
  '--radix-select-trigger-width',
]);

// Temporary fallback allowances from Wave 1A are eliminated now that #1174 has merged.
// Any entry added here must be exhausted to exact count 0; unused or exceeded entries fail.
const deliveryFallbacks = {};

// Default-strict CSS anti-drift policy:
// EVERY stylesheet under ui/src/** (including any newly authored feature/app/shared CSS)
// is strictly checked EXCEPT base.css (token definitions), styles.css (@import manifest),
// and this explicit, test-verified pre-Wave-2/3 legacy file list.
const STRICT_CSS_EXEMPT = new Set(['shared/ui/base.css', 'styles.css']);

// Permanent Zero-Drift Lock (Wave 3D-3, #1251): 100% of ui/src/**/*.css is strictly checked
// (exempting only base.css token definitions and styles.css @import manifest).
export const LEGACY_CSS_STRICT_ALLOWLIST = new Set([]);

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
  'border-start-start-radius',
  'border-start-end-radius',
  'border-end-start-radius',
  'border-end-end-radius',
]);

// Direction A radii: 0 / 4 / 8 px (plus 50% only for true circles & status dots).
const ALLOWED_RADIUS_DIMENSIONS = new Set(['0px', '4px', '8px']);
// Direction A type scale: 11/14, 12/16, 13/20, 14/20, 20/28, 22/30.
const ALLOWED_FONT_SIZES = new Set(['11px', '12px', '13px', '14px', '20px', '22px']);
const FONT_SHORTHAND_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);

const DISABLE_COMMENT_RE =
  /\b(?:stylelint|eslint|css-tokens|token-check|autra-css)-disable(?:-next-line|-line)?\b|@ts-(?:ignore|expect-error|nocheck)\b/i;

export function isStrictCssFile(file, legacyAllowlist = LEGACY_CSS_STRICT_ALLOWLIST) {
  if (STRICT_CSS_EXEMPT.has(file)) return false;
  return !legacyAllowlist.has(file);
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

function isDarkThemeSelector(sel) {
  return /\[data-theme=(['"]?)dark\1\]/.test(sel);
}

const CANONICAL_THEME_SELECTORS = new Map([
  [':root', 'modern:light'],
  [":root[data-theme='dark']", 'modern:dark'],
  [':root[data-theme="dark"]', 'modern:dark'],
  [":root[data-theme-preset='harbor']", 'harbor:light'],
  [':root[data-theme-preset="harbor"]', 'harbor:light'],
  [":root[data-theme-preset='harbor'][data-theme='dark']", 'harbor:dark'],
  [':root[data-theme-preset="harbor"][data-theme="dark"]', 'harbor:dark'],
  [":root[data-theme-preset='slate']", 'slate:light'],
  [':root[data-theme-preset="slate"]', 'slate:light'],
  [":root[data-theme-preset='slate'][data-theme='dark']", 'slate:dark'],
  [':root[data-theme-preset="slate"][data-theme="dark"]', 'slate:dark'],
  [":root[data-theme-preset='mono']", 'mono:light'],
  [':root[data-theme-preset="mono"]', 'mono:light'],
  [":root[data-theme-preset='mono'][data-theme='dark']", 'mono:dark'],
  [':root[data-theme-preset="mono"][data-theme="dark"]', 'mono:dark'],
  [":root[data-theme-preset='coral']", 'coral:light'],
  [':root[data-theme-preset="coral"]', 'coral:light'],
  [":root[data-theme-preset='coral'][data-theme='dark']", 'coral:dark'],
  [':root[data-theme-preset="coral"][data-theme="dark"]', 'coral:dark'],
]);

export const BUILT_IN_THEME_BLOCK_KEYS = [
  'modern:light',
  'modern:dark',
  'harbor:light',
  'harbor:dark',
  'slate:light',
  'slate:dark',
  'mono:light',
  'mono:dark',
  'coral:light',
  'coral:dark',
];

export function inspect(css) {
  const declarations = new Set();
  const declarationList = [];
  const declDeps = { common: new Map(), light: new Map(), dark: new Map(), presets: new Map() };
  const references = [];
  const themeBlocks = new Map();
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
    const matchedThemeKeys = !insideMedia
      ? selectors.map((sel) => CANONICAL_THEME_SELECTORS.get(sel)).filter(Boolean)
      : [];
    const isTopLightRoot = matchedThemeKeys.includes('modern:light');
    const isTopDarkRoot = matchedThemeKeys.includes('modern:dark');
    const allDarkSelectors = selectors.length > 0 && selectors.every(isDarkThemeSelector);
    const scope = isTopDarkRoot || allDarkSelectors ? 'dark' : isTopLightRoot ? 'light' : 'common';

    rule.block.children.forEach((child) => {
      if (child.type !== 'Declaration') return;
      if (child.property.startsWith('--')) {
        declarations.add(child.property);
        const line = child.loc.start.line;
        declarationList.push({ property: child.property, line });
        const refs = extractVarRefs(child.value);
        const depSet = new Set(refs.map((ref) => ref.name));
        // Latest declaration in the same scope overrides earlier declarations in the cascade.
        if (matchedThemeKeys.length > 0) {
          for (const themeKey of matchedThemeKeys) {
            if (!declDeps.presets.has(themeKey)) declDeps.presets.set(themeKey, new Map());
            declDeps.presets.get(themeKey).set(child.property, depSet);
            if (!themeBlocks.has(themeKey)) themeBlocks.set(themeKey, new Map());
            themeBlocks.get(themeKey).set(child.property, {
              line,
              hasThemeLiteral: hasThemeLiteralNode(child.value),
              rawValue: generate(child.value).trim(),
            });
          }
        }
        if (
          matchedThemeKeys.length === 0 ||
          matchedThemeKeys.includes('modern:light') ||
          matchedThemeKeys.includes('modern:dark')
        ) {
          declDeps[scope].set(child.property, depSet);
        }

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

  return { ast, css, declarations, declarationList, declDeps, references, themeDecls, themeBlocks };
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

export function checkThemeSymmetry(baseSheet, { requireAllBuiltInPresets = false } = {}) {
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

  // 3. Multi-preset symmetry: every additional preset block (harbor/slate/mono/coral × light/dark)
  //    must also be a symmetric subset of :root covering every themed literal token.
  const blocks = baseSheet.themeBlocks ?? new Map();
  const extraKeys = BUILT_IN_THEME_BLOCK_KEYS.filter(
    (k) => k !== 'modern:light' && k !== 'modern:dark',
  );
  for (const key of extraKeys) {
    const block = blocks.get(key);
    if (!block) {
      if (requireAllBuiltInPresets) {
        errors.push(`base.css: missing built-in preset block ${key}`);
      }
      continue;
    }
    for (const [token, info] of block) {
      if (!light.has(token)) {
        errors.push(
          `base.css:${info.line} preset ${key} defines ${token} missing from light :root`,
        );
      }
    }
    for (const [token, info] of light) {
      if (info.hasThemeLiteral && !block.has(token)) {
        errors.push(
          `base.css:${info.line} light :root defines themed literal ${token} missing from preset ${key}`,
        );
      }
    }
  }
  return errors;
}

function detectCyclesInGraph(graph) {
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

/**
 * Evaluates custom-property alias cycles separately for the effective Light graph
 * (common + `:root`) and the effective Dark graph (Light overridden by `:root[data-theme='dark']`),
 * preventing false positives on mutually exclusive theme aliases while catching dark-only cycles.
 */
export function findAliasCycles(sheetsMap) {
  const lightGraph = new Map();
  for (const sheet of sheetsMap.values()) {
    for (const [prop, deps] of sheet.declDeps.common) {
      lightGraph.set(prop, new Set(deps));
    }
    for (const [prop, deps] of sheet.declDeps.light) {
      lightGraph.set(prop, new Set(deps));
    }
  }

  const darkGraph = new Map();
  for (const [prop, deps] of lightGraph) {
    darkGraph.set(prop, new Set(deps));
  }
  for (const sheet of sheetsMap.values()) {
    for (const [prop, deps] of sheet.declDeps.dark) {
      darkGraph.set(prop, new Set(deps));
    }
  }

  const results = [];
  for (const cycle of detectCyclesInGraph(lightGraph)) {
    results.push(`light: ${cycle}`);
  }
  for (const cycle of detectCyclesInGraph(darkGraph)) {
    results.push(`dark: ${cycle}`);
  }
  for (const presetKey of BUILT_IN_THEME_BLOCK_KEYS) {
    if (presetKey === 'modern:light' || presetKey === 'modern:dark') continue;
    let hasPresetDecls = false;
    const baseGraph = presetKey.endsWith(':dark') ? darkGraph : lightGraph;
    const presetGraph = new Map();
    for (const [prop, deps] of baseGraph) {
      presetGraph.set(prop, new Set(deps));
    }
    for (const sheet of sheetsMap.values()) {
      const presetMap = sheet.declDeps.presets?.get(presetKey);
      if (!presetMap || presetMap.size === 0) continue;
      hasPresetDecls = true;
      for (const [prop, deps] of presetMap) {
        presetGraph.set(prop, new Set(deps));
      }
    }
    if (!hasPresetDecls) continue;
    for (const cycle of detectCyclesInGraph(presetGraph)) {
      results.push(`${presetKey}: ${cycle}`);
    }
  }
  return results;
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

function buildTokenValueLookup(refBaseSheet) {
  const map = new Map();
  if (!refBaseSheet) return map;
  for (const [token, info] of refBaseSheet.themeDecls.light) {
    map.set(token, info.rawValue);
  }
  return map;
}

function resolveTokenValue(name, tokenValues, depth = 0) {
  if (depth > 8 || !tokenValues.has(name)) return null;
  const raw = tokenValues.get(name).trim();
  const varMatch = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(raw);
  if (varMatch) return resolveTokenValue(varMatch[1], tokenValues, depth + 1);
  return raw;
}

function validateRadiusAtom(rawValue, file, line, sourceLabel, errors) {
  const v = rawValue.trim().toLowerCase();
  if (v === '0' || v === 'inherit' || v === 'initial' || v === 'unset') return;
  if (/^\d+(?:\.\d+)?[a-z]+$/.test(v)) {
    if (!ALLOWED_RADIUS_DIMENSIONS.has(v)) {
      errors.push(
        `${file}:${line} off-scale border-radius ${sourceLabel} (${v}; allowed: 0, 4px, 8px, 50% or var(--radius-*))`,
      );
    }
    return;
  }
  if (/^\d+(?:\.\d+)?%$/.test(v)) {
    if (v !== '50%') {
      errors.push(
        `${file}:${line} off-scale border-radius ${sourceLabel} (${v}; allowed: 0, 4px, 8px, 50% or var(--radius-*))`,
      );
    }
    return;
  }
  if (/^\d+(?:\.\d+)?$/.test(v) && Number(v) !== 0) {
    errors.push(`${file}:${line} invalid border-radius ${sourceLabel}`);
  }
}

function validateFontSizeAtom(rawValue, file, line, sourceLabel, errors) {
  const v = rawValue.trim().toLowerCase();
  if (v === 'inherit' || v === 'initial' || v === 'unset' || v === '100%' || v === '1em') return;
  if (/^\d+(?:\.\d+)?[a-z]+$/.test(v)) {
    if (!ALLOWED_FONT_SIZES.has(v)) {
      errors.push(
        `${file}:${line} off-scale font-size ${sourceLabel} (${v}; allowed: 11/12/13/14/20/22px or var(--font-size-*))`,
      );
    }
    return;
  }
  if (/^\d+(?:\.\d+)?%$/.test(v)) {
    errors.push(
      `${file}:${line} off-scale font-size ${sourceLabel} (${v}; allowed: 11/12/13/14/20/22px or var(--font-size-*))`,
    );
  }
}

export function strictTokenViolations(file, sheet, { tokenValues = baseTokenValues } = {}) {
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
          if (node.type === 'Function' && node.name.toLowerCase() === 'var') {
            const varName = node.children.first?.name;
            if (varName) {
              const resolved = resolveTokenValue(varName, tokenValues);
              if (resolved !== null) {
                validateRadiusAtom(resolved, file, line, `var(${varName})`, errors);
              }
            }
          } else if (node.type === 'Dimension') {
            const dim = `${node.value}${node.unit.toLowerCase()}`;
            validateRadiusAtom(dim, file, line, dim, errors);
          } else if (node.type === 'Percentage') {
            validateRadiusAtom(`${node.value}%`, file, line, `${node.value}%`, errors);
          } else if (node.type === 'Number' && Number(node.value) !== 0) {
            errors.push(`${file}:${line} invalid border-radius ${node.value}`);
          }
        });
      }

      if (prop === 'font-size') {
        walk(decl.value, (node) => {
          if (node.type === 'Function' && node.name.toLowerCase() === 'var') {
            const varName = node.children.first?.name;
            if (varName) {
              const resolved = resolveTokenValue(varName, tokenValues);
              if (resolved !== null) {
                validateFontSizeAtom(resolved, file, line, `var(${varName})`, errors);
              }
            }
          } else if (node.type === 'Dimension') {
            const dim = `${node.value}${node.unit.toLowerCase()}`;
            validateFontSizeAtom(dim, file, line, dim, errors);
          } else if (node.type === 'Percentage') {
            validateFontSizeAtom(`${node.value}%`, file, line, `${node.value}%`, errors);
          }
        });
      }

      if (prop === 'font' && decl.value.type === 'Value') {
        const rawText = generate(decl.value).trim().toLowerCase();
        if (!FONT_SHORTHAND_KEYWORDS.has(rawText)) {
          let afterSlash = false;
          decl.value.children.forEach((child) => {
            if (afterSlash) return;
            if (child.type === 'Operator' && child.value === '/') {
              afterSlash = true;
              return;
            }
            if (child.type === 'Dimension') {
              const dim = `${child.value}${child.unit.toLowerCase()}`;
              validateFontSizeAtom(dim, file, line, `font ${dim}`, errors);
            } else if (child.type === 'Percentage') {
              validateFontSizeAtom(`${child.value}%`, file, line, `font ${child.value}%`, errors);
            } else if (child.type === 'Function' && child.name.toLowerCase() === 'var') {
              const varName = child.children.first?.name;
              if (varName) {
                const resolved = resolveTokenValue(varName, tokenValues);
                if (resolved !== null && /^\d+(?:\.\d+)?(?:[a-z]+|%)$/i.test(resolved)) {
                  validateFontSizeAtom(resolved, file, line, `font var(${varName})`, errors);
                }
              }
            }
          });
        }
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
const baseTokenValues = buildTokenValueLookup(baseSheet);
const declared = new Set([...sheets.values()].flatMap((sheet) => [...sheet.declarations]));

describe('CSS AST token & Direction A anti-drift guardrails', () => {
  test('discovers real stylesheets and validates all var() providers with exhausted fallbacks', () => {
    expect(sheets.size).toBeGreaterThan(20);
    expect(baseSheet).toBeDefined();
    expect(deliveryFallbacks).toEqual({});
    expect(checkFallbackAllowlistFiles(sheets)).toEqual([]);
    expect([...sheets].flatMap(([file, sheet]) => undefinedTokens(file, sheet))).toEqual([]);
  });

  test('all 10 built-in theme blocks (5 presets x light/dark) are symmetric subsets of :root covering all themed literals', () => {
    expect(baseSheet.themeDecls.dark.size).toBeGreaterThan(70);
    for (const key of BUILT_IN_THEME_BLOCK_KEYS) {
      expect(baseSheet.themeBlocks.has(key), `missing ${key} in base.css`).toBe(true);
    }
    expect(checkThemeSymmetry(baseSheet, { requireAllBuiltInPresets: true })).toEqual([]);
  });

  test('forbids binding --primary / --primary-hover / --primary-active directly to text, icon, caret, or SVG foregrounds', () => {
    const fgProps = new Set(['color', 'caret-color', 'fill', 'stroke']);
    const forbiddenPrimaryVars = new Set(['--primary', '--primary-hover', '--primary-active']);
    const violations = [];
    for (const [file, sheet] of sheets) {
      walk(sheet.ast, {
        visit: 'Declaration',
        enter(decl) {
          const prop = decl.property.toLowerCase();
          if (!fgProps.has(prop)) return;
          for (const ref of extractVarRefs(decl.value)) {
            if (forbiddenPrimaryVars.has(ref.name)) {
              violations.push(`${file}:${decl.loc.start.line} ${prop}: var(${ref.name})`);
            }
          }
        },
      });
    }
    expect(violations).toEqual([]);
  });

  test('detects zero custom property alias cycles across light and dark effective theme graphs', () => {
    expect(findAliasCycles(sheets)).toEqual([]);
  });

  test('forbids redefining protected global tokens outside base.css', () => {
    expect(findProtectedRedefinitions(sheets, base)).toEqual([]);
  });

  test('Wave 3C, 3D-1 and 3D-2 stylesheets stay under strict token checks', () => {
    expect(
      [...LEGACY_CSS_STRICT_ALLOWLIST].filter(
        (file) =>
          file.startsWith('features/editing/') ||
          file.startsWith('features/settings/') ||
          file.startsWith('features/project/'),
      ),
    ).toEqual([]);
    for (const file of [
      'features/views/ArchitectureCanvas.css',
      'features/views/SystemIoOverviewView.css',
      'features/editing/ContainerView.css',
      'features/editing/ObjectEditor.css',
      'features/settings/SettingsPage.css',
      'features/settings/AppearancePanel.css',
    ]) {
      expect(sheets.has(file)).toBe(true);
      expect(isStrictCssFile(file)).toBe(true);
    }
  });

  test('Welcome and Testbench enroll all styles and keep normal-state geometry and cursor strokes', () => {
    for (const file of sheets.keys()) {
      if (/^features\/(project\/SourceEntry|views\/Testbench.*)\.css$/.test(file))
        expect(isStrictCssFile(file), file).toBe(true);
    }
    function normal(file, selector, property) {
      const values = [];
      // Check exact selectors in top-level rules only. Hover and media overrides cannot satisfy this.
      sheets.get(file).ast.children.forEach((rule) => {
        if (
          rule.type !== 'Rule' ||
          !rule.prelude.children.some((sel) => generate(sel) === selector)
        )
          return;
        rule.block.children.forEach((decl) => {
          if (decl.type === 'Declaration' && decl.property === property)
            values.push(generate(decl.value));
        });
      });
      return values.at(-1);
    }
    const source = 'features/project/SourceEntry.css',
      bench = 'features/views/TestbenchView.css';
    for (const scope of ['start-actions', 'entry-card-cta']) {
      for (const state of ['', ':hover', ':active']) {
        const selector = `.start-page .${scope} button.autra-btn.autra-btn-secondary[aria-pressed="true"]:not(:disabled)${state}`;
        expect(normal(source, selector, 'background'), selector).toBe('var(--selection)');
        expect(normal(source, selector, 'color'), selector).toBe('var(--selection-text)');
      }
    }
    expect(normal(source, '.recent-row-kind', 'white-space')).toBe('nowrap');
    expect(normal(source, '.recent-row-kind', 'flex')).toBe('none');
    expect(
      normal(
        bench,
        '.testbench-stage button.autra-btn.autra-btn-secondary.tb-mini-chip',
        'min-height',
      ),
    ).toBe('var(--control-height-sm)');
    for (const dir of ['Rx', 'Tx']) {
      const token = `var(--direction-${dir.toLowerCase()}-fg)`;
      expect(normal(bench, `.tb-instrument [data-event="${dir}"]`, 'color')).toBe(token);
      expect(normal(bench, '.tb-dir-' + dir.toLowerCase(), 'color')).toBe(token);
    }
    expect(normal(source, '.recent-item .autra-btn.recent-row', 'height')).toBe('auto');
    expect(normal(source, '.recent-row-main strong', 'overflow-wrap')).toBe('anywhere');
    expect(normal(bench, '.tb-pane .autra-btn.tb-uds-btn', 'height')).toBe('auto');
    expect(normal(bench, '.tb-readings strong', 'font-variant-numeric')).toBe('tabular-nums');
    expect(normal(bench, '.tb-readings strong', 'font-variant-ligatures')).toBe('none');
    expect(normal(bench, '.tb-instrument .tb-current', 'stroke-width')).toBe('1');
    expect(normal(bench, '.tb-instrument .tb-reference', 'stroke-dasharray')).toBe('4 3');
  });

  test('legacy CSS allowlist is permanently locked at 0 entries and 100% of app/shared/feature stylesheets pass strict checks', () => {
    expect(LEGACY_CSS_STRICT_ALLOWLIST.size).toBe(0);
    expect([...LEGACY_CSS_STRICT_ALLOWLIST]).toEqual([]);
    // Brand-new feature/app/shared stylesheets automatically fall under strict checking.
    expect(isStrictCssFile('features/demo/NewFeature.css')).toBe(true);
    expect(isStrictCssFile('shared/ui/NewPrimitive.css')).toBe(true);
    expect(isStrictCssFile('app/NewPanel.css')).toBe(true);
    for (const file of sheets.keys())
      if (file.startsWith('features/delivery/')) expect(isStrictCssFile(file)).toBe(true);
    expect(isStrictCssFile('shared/ui/Surfaces.css')).toBe(true);

    const strictFiles = [...sheets.keys()].filter((file) => isStrictCssFile(file)).sort();
    for (const appSheet of [
      'app/CommandPalette.css',
      'app/Problems.css',
      'app/Responsive.css',
      'app/Shell.css',
      'app/Statusbar.css',
      'app/ToolWindows.css',
      'app/Workspace.css',
    ]) {
      expect(sheets.has(appSheet), appSheet).toBe(true);
      expect(strictFiles).toContain(appSheet);
    }
    expect(strictFiles).toContain('shared/ui/Button.css');
    expect(strictFiles).toContain('shared/ui/Dialog.css');
    expect(strictFiles).toContain('shared/ui/SelectField.css');
    expect(strictFiles).toContain('shared/ui/Primitives.css');
    expect(strictFiles).toContain('shared/ui/VirtualCodeViewer.css');
    expect(strictFiles).toContain('features/settings/AppearancePanel.css');
    expect(strictFiles).toContain('features/views/CommunicationView.css');
    expect(strictFiles).toContain('features/views/CommunicationGateway.css');
    expect(strictFiles).toContain('features/views/LinChannelPane.css');
    expect(strictFiles).toContain('features/views/DomainViews.css');
    expect(strictFiles).toContain('features/views/DiagnosticsAuthoring.css');
    expect(strictFiles).toContain('features/views/AssemblyScheduling.css');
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

  test('positive self-test: accepts direction tokens, Radix vars, valid font shorthands, and strict Direction A tokens', () => {
    const css = inspect(`
      .ok {
        color: var(--direction-rx-fg);
        background: var(--canvas);
        border-radius: var(--radius-control);
        border-start-start-radius: var(--radius-overlay);
        font-size: var(--font-size-sm);
        width: var(--radix-select-trigger-width);
      }
      .shorthand {
        font: 600 12px/16px var(--font-sans);
      }
      .inherited {
        font: inherit;
        font-size: 100%;
      }
      .dot {
        border-radius: 50%;
      }
    `);
    expect(undefinedTokens('features/demo/NewGood.css', css)).toEqual([]);
    expect(strictTokenViolations('features/demo/NewGood.css', css)).toEqual([]);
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

  test('negative self-test: rejects :root[data-theme="dark"] and preset-block asymmetry in both directions', () => {
    const asymmetric = inspect(`
      :root {
        --shell: #e7ecf3;
        --missing-in-dark: #895407;
        --radius-control: 4px;
      }
      :root[data-theme='dark'] {
        --shell: #191f2b;
        --orphan-in-dark: #f6c879;
      }
      :root[data-theme-preset='slate'][data-theme='dark'] {
        --shell: #191b20;
        --orphan-in-slate: #82bdff;
      }
    `);
    expect(checkThemeSymmetry(asymmetric)).toEqual([
      expect.stringContaining('dark theme defines --orphan-in-dark missing from light :root'),
      expect.stringContaining(
        "light :root defines themed literal --missing-in-dark missing from :root[data-theme='dark']",
      ),
      expect.stringContaining(
        'preset slate:dark defines --orphan-in-slate missing from light :root',
      ),
      expect.stringContaining(
        'light :root defines themed literal --missing-in-dark missing from preset slate:dark',
      ),
    ]);
  });

  test('theme-separated alias cycle check allows mutually exclusive theme swaps and catches dark-only and general cycles', () => {
    // Valid mutually exclusive theme swap: acyclic in light (--a -> --b -> --text) and acyclic in dark (--b -> --a -> --text).
    const validSwap = inspect(`
      :root {
        --text: #222321;
        --a: var(--b);
        --b: var(--text);
      }
      :root[data-theme='dark'] {
        --text: #f5f2ea;
        --a: var(--text);
        --b: var(--a);
      }
    `);
    expect(findAliasCycles(new Map([['swap.css', validSwap]]))).toEqual([]);

    // Dark-only cycle: acyclic in light (--a is literal), cyclic in dark (--a -> --b -> --a).
    const darkOnlyCycle = inspect(`
      :root {
        --a: #222321;
        --b: var(--a);
      }
      :root[data-theme='dark'] {
        --a: var(--b);
      }
    `);
    expect(findAliasCycles(new Map([['dark-cycle.css', darkOnlyCycle]]))).toEqual([
      'dark: --a -> --b -> --a',
    ]);

    // Direct, 2-node, and 3-node cycles in default :root.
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
    expect(cycles).toEqual([
      'light: --a -> --b -> --a',
      'light: --self -> --self',
      'light: --x -> --y -> --z -> --x',
      'dark: --a -> --b -> --a',
      'dark: --self -> --self',
      'dark: --x -> --y -> --z -> --x',
    ]);
  });

  test('negative self-test: rejects redefining protected global tokens outside base.css', () => {
    const rogue = inspect('.panel { --primary: #00ff00; --local-ok: 4px; }');
    expect(findProtectedRedefinitions(new Map([['features/demo/Rogue.css', rogue]]), base)).toEqual(
      ['features/demo/Rogue.css:1 redefines protected global token --primary'],
    );
  });

  test('negative self-test: strict scope rejects raw colors, color-mix(), off-scale radius/font-size, font shorthand, percentages, logical radii, var() scale misuse, and disable comments', () => {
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
        border-start-start-radius: 6px;
        border-end-end-radius: var(--space-3);
        font-size: 11.5px;
        font-size: 125%;
        font-size: var(--space-4);
        font: 15px/20px sans-serif;
        font: 600 var(--space-4)/20px var(--font-sans);
      }
    `);
    const violations = strictTokenViolations('features/demo/NewBad.css', bad);
    expect(violations).toEqual([
      expect.stringContaining('forbidden inline lint/check disable comment'),
      expect.stringContaining('forbidden inline lint/check disable comment'),
      expect.stringContaining('raw hex color #ff0000'),
      expect.stringContaining('raw color function rgb()'),
      expect.stringContaining('raw color function hsl()'),
      expect.stringContaining('raw named color crimson'),
      expect.stringContaining('forbidden color-mix() outside base.css'),
      expect.stringContaining('off-scale border-radius 6px'),
      expect.stringContaining('off-scale border-radius 6px'),
      expect.stringContaining('off-scale border-radius var(--space-3) (12px'),
      expect.stringContaining('off-scale font-size 11.5px'),
      expect.stringContaining('off-scale font-size 125%'),
      expect.stringContaining('off-scale font-size var(--space-4) (16px'),
      expect.stringContaining('off-scale font-size font 15px'),
      expect.stringContaining('off-scale font-size font var(--space-4) (16px'),
    ]);
  });
});
