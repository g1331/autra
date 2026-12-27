import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

const GUARDRAIL_DISABLE_RE =
  /^\s*eslint-disable(?:-next-line|-line)?(?:\s+([\s\S]*?))?(?:\s+--[\s\S]*)?$/;

/**
 * Inline ESLint plugin forbidding suppression of anti-drift guardrails via
 * `eslint-disable` comments (blanket disables or targeting `no-restricted-syntax`).
 */
const autraGuardrailsPlugin = {
  rules: {
    'no-guardrail-disable': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Disallow eslint-disable directives that suppress UI anti-drift guardrails.',
        },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const match = GUARDRAIL_DISABLE_RE.exec(comment.value);
              if (!match) continue;
              const rawRules = (match[1] ?? '').trim();
              const targetsGuardrail =
                rawRules.length === 0 ||
                rawRules
                  .split(',')
                  .map((r) => r.trim())
                  .some(
                    (rule) =>
                      rule === 'no-restricted-syntax' || rule === 'autra/no-guardrail-disable',
                  );
              if (targetsGuardrail) {
                context.report({
                  loc: comment.loc,
                  message:
                    'Disabling UI anti-drift guardrails (no-restricted-syntax or blanket eslint-disable) is forbidden. Use shared/ui primitives and semantic CSS classes instead.',
                });
              }
            }
          },
        };
      },
    },
  },
};

// Global anti-drift syntax rules enforced across all app/feature/shared UI files.
export const GLOBAL_RESTRICTED_SYNTAX = [
  {
    selector: "JSXOpeningElement[name.name='select']",
    message:
      "Raw <select> is forbidden in workbench UI. Use <SelectField> from 'src/shared/ui' instead.",
  },
  {
    selector: "CallExpression[callee.name='createElement'][arguments.0.value='select']",
    message:
      "createElement('select', ...) is forbidden in workbench UI. Use <SelectField> from 'src/shared/ui' instead.",
  },
  {
    selector: "CallExpression[callee.property.name='createElement'][arguments.0.value='select']",
    message:
      "React.createElement('select', ...) is forbidden in workbench UI. Use <SelectField> from 'src/shared/ui' instead.",
  },
];

// Strict syntax rules enforced in migrated directories & newly authored UI files
// (excluding the raw <button> ban for Button.tsx itself).
export const STRICT_STYLE_AND_ROLE_SYNTAX = [
  {
    selector: "JSXAttribute[name.name='role'][value.value='button']",
    message:
      'Fake role="button" is forbidden in migrated UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  {
    selector: "JSXAttribute[name.name='role'] > JSXExpressionContainer > Literal[value='button']",
    message:
      'Fake role="button" is forbidden in migrated UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  {
    selector:
      "JSXAttribute[name.name='role'] > JSXExpressionContainer > TemplateLiteral[expressions.length=0][quasis.0.value.cooked='button']",
    message:
      'Fake role="button" is forbidden in migrated UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  {
    selector:
      "CallExpression[callee.name='createElement'] > ObjectExpression.arguments > Property[key.name='role'][value.value='button']",
    message:
      'Fake role="button" in createElement() is forbidden in migrated UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  {
    selector:
      "CallExpression[callee.property.name='createElement'] > ObjectExpression.arguments > Property[key.name='role'][value.value='button']",
    message:
      'Fake role="button" in React.createElement() is forbidden in migrated UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  // Inline style={{...}}: allow ONLY static object literals setting '--*' CSS layout custom properties.
  {
    selector:
      "JSXAttribute[name.name='style'] > JSXExpressionContainer > :not(ObjectExpression):not(TSAsExpression)",
    message:
      "Dynamic inline style objects are forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only static { '--var': value } layout custom properties are allowed).",
  },
  {
    selector:
      "JSXAttribute[name.name='style'] > JSXExpressionContainer > TSAsExpression[expression.type!='ObjectExpression']",
    message:
      "Dynamic inline style objects are forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only static { '--var': value } layout custom properties are allowed).",
  },
  {
    selector: "JSXAttribute[name.name='style'] ObjectExpression > SpreadElement",
    message:
      "Spreading props into inline style={{ ... }} is forbidden in migrated UI scopes. Only explicit '--*' CSS layout custom properties are allowed.",
  },
  {
    selector: "JSXAttribute[name.name='style'] ObjectExpression > Property[computed=true]",
    message:
      "Computed keys in inline style={{ ... }} are forbidden in migrated UI scopes. Only explicit '--*' CSS layout custom properties are allowed.",
  },
  {
    selector:
      "JSXAttribute[name.name='style'] ObjectExpression > Property[computed=false][key.type='Identifier']",
    message:
      "Visual inline style properties are forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only '--*' layout custom properties are allowed).",
  },
  {
    selector:
      "JSXAttribute[name.name='style'] ObjectExpression > Property[key.type='Literal']:not([key.value=/^--/])",
    message:
      "Visual inline style properties are forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only '--*' layout custom properties are allowed).",
  },
  {
    selector:
      "CallExpression[callee.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] > :not(ObjectExpression):not(TSAsExpression)",
    message:
      "Dynamic inline style in createElement() is forbidden in migrated UI scopes. Only static { '--var': value } layout custom properties are allowed.",
  },
  {
    selector:
      "CallExpression[callee.property.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] > :not(ObjectExpression):not(TSAsExpression)",
    message:
      "Dynamic inline style in React.createElement() is forbidden in migrated UI scopes. Only static { '--var': value } layout custom properties are allowed.",
  },
  {
    selector:
      "CallExpression[callee.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] ObjectExpression > SpreadElement",
    message:
      "Spreading props into inline style in createElement() is forbidden in migrated UI scopes. Only explicit '--*' layout custom properties are allowed.",
  },
  {
    selector:
      "CallExpression[callee.property.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] ObjectExpression > SpreadElement",
    message:
      "Spreading props into inline style in React.createElement() is forbidden in migrated UI scopes. Only explicit '--*' layout custom properties are allowed.",
  },
  {
    selector:
      "CallExpression[callee.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] ObjectExpression > Property[computed=false][key.type='Identifier']",
    message:
      "Visual inline style in createElement() is forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only '--*' layout custom properties are allowed).",
  },
  {
    selector:
      "CallExpression[callee.property.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] ObjectExpression > Property[computed=false][key.type='Identifier']",
    message:
      "Visual inline style in React.createElement() is forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only '--*' layout custom properties are allowed).",
  },
  {
    selector:
      "CallExpression[callee.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] ObjectExpression > Property[key.type='Literal']:not([key.value=/^--/])",
    message:
      "Visual inline style in createElement() is forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only '--*' layout custom properties are allowed).",
  },
  {
    selector:
      "CallExpression[callee.property.name='createElement'] > ObjectExpression.arguments > Property[key.name='style'] ObjectExpression > Property[key.type='Literal']:not([key.value=/^--/])",
    message:
      "Visual inline style in React.createElement() is forbidden in migrated UI scopes. Move visual styles to CSS semantic classes (only '--*' layout custom properties are allowed).",
  },
];

export const STRICT_RAW_BUTTON_SYNTAX = [
  {
    selector: "JSXOpeningElement[name.name='button']",
    message:
      "Raw <button> is forbidden in migrated UI scopes. Use <Button> from 'src/shared/ui' instead.",
  },
  {
    selector: "CallExpression[callee.name='createElement'][arguments.0.value='button']",
    message:
      "createElement('button', ...) is forbidden in migrated UI scopes. Use <Button> from 'src/shared/ui' instead.",
  },
  {
    selector: "CallExpression[callee.property.name='createElement'][arguments.0.value='button']",
    message:
      "React.createElement('button', ...) is forbidden in migrated UI scopes. Use <Button> from 'src/shared/ui' instead.",
  },
];

// Explicit migrated/strict enrollment list — Wave 2/3 append migrated directories here incrementally.
export const STRICT_UI_PRIMITIVE_FILES = [
  'src/shared/ui/SelectField.tsx',
  'src/shared/ui/Tooltip.tsx',
  'src/shared/ui/PanelResizeHandle.tsx',
  'src/shared/ui/index.ts',
  'tests/shared-ui-exports.test.ts',
];

// The Button primitive implementation itself is exempt only from raw <button>.
export const STRICT_BUTTON_IMPL_FILES = ['src/shared/ui/Button.tsx'];

export default tseslint.config(
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'vite.config.ts'],
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      // TypeScript already checks names against browser and Node declarations.
      'no-undef': 'off',
    },
  },
  {
    files: ['src/app/**/*.{ts,tsx}', 'src/features/**/*.{ts,tsx}', 'src/shared/**/*.{ts,tsx}'],
    plugins: {
      autra: autraGuardrailsPlugin,
    },
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      'autra/no-guardrail-disable': 'error',
      'no-restricted-syntax': ['error', ...GLOBAL_RESTRICTED_SYNTAX],
    },
  },
  {
    // Legacy exhaustive-deps inline annotations retained in SchedulingTasksPanel until Wave 3.
    // Guardrail disables (no-restricted-syntax / blanket) remain forbidden via autra/no-guardrail-disable.
    files: ['src/features/views/SchedulingTasksPanel.tsx'],
    linterOptions: {
      noInlineConfig: false,
      reportUnusedDisableDirectives: 'error',
    },
  },
  {
    files: STRICT_BUTTON_IMPL_FILES,
    plugins: {
      autra: autraGuardrailsPlugin,
    },
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      'autra/no-guardrail-disable': 'error',
      // Flat config replaces earlier rule options — explicitly preserve GLOBAL_RESTRICTED_SYNTAX.
      'no-restricted-syntax': [
        'error',
        ...GLOBAL_RESTRICTED_SYNTAX,
        ...STRICT_STYLE_AND_ROLE_SYNTAX,
      ],
    },
  },
  {
    files: STRICT_UI_PRIMITIVE_FILES,
    plugins: {
      autra: autraGuardrailsPlugin,
    },
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      'autra/no-guardrail-disable': 'error',
      // Flat config replaces earlier rule options — explicitly preserve GLOBAL_RESTRICTED_SYNTAX.
      'no-restricted-syntax': [
        'error',
        ...GLOBAL_RESTRICTED_SYNTAX,
        ...STRICT_STYLE_AND_ROLE_SYNTAX,
        ...STRICT_RAW_BUTTON_SYNTAX,
      ],
    },
  },
);
