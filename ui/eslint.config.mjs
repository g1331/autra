import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

const GUARDRAIL_DISABLE_RE =
  /^\s*eslint-disable(?:-next-line|-line)?(?:\s+([\s\S]*?))?(?:\s+--[\s\S]*)?$/;

/**
 * Inline ESLint plugin forbidding suppression of anti-drift guardrails via
 * `eslint-disable` / `/* eslint ... *\/` directives.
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

// Explicitly registered layout CSS custom properties allowed in inline `style={{ ... }}`.
// Global theme/color tokens (e.g. --primary, --canvas) are strictly rejected.
export const ALLOWED_INLINE_LAYOUT_VARS = [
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
  '--comm-spacer-height',
  '--lin-slot-weight',
  '--sched-tick-left',
];

const ALLOWED_LAYOUT_VAR_PATTERN = `/^(?:${ALLOWED_INLINE_LAYOUT_VARS.join('|')})$/`;

// Global anti-drift syntax rules enforced across ALL ui/src/**/*.{ts,tsx} files (including src/main.tsx).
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

function buildObjectPropsRoleAndStyleRules(containerSelector, contextLabel) {
  const roleKeySelectors = ["[key.name='role']", "[key.value='role']"];
  const styleKeySelectors = ["[key.name='style']", "[key.value='style']"];
  const rules = [];

  for (const roleKey of roleKeySelectors) {
    rules.push(
      {
        selector: `${containerSelector} > Property${roleKey}[value.value='button']`,
        message: `Fake role="button" in ${contextLabel} is forbidden in strict UI scopes. Use <Button> from 'src/shared/ui' instead.`,
      },
      {
        selector: `${containerSelector} > Property${roleKey} > TemplateLiteral.value[expressions.length=0][quasis.0.value.cooked='button']`,
        message: `Fake role="button" in ${contextLabel} is forbidden in strict UI scopes. Use <Button> from 'src/shared/ui' instead.`,
      },
    );
  }

  for (const styleKey of styleKeySelectors) {
    const propSel = `${containerSelector} > Property${styleKey}`;
    const styleObjContainers = [
      `${propSel} > ObjectExpression.value`,
      `${propSel} > TSAsExpression.value > ObjectExpression.expression`,
    ];
    rules.push(
      {
        selector: `${propSel} > :not(ObjectExpression):not(TSAsExpression).value`,
        message: `Dynamic inline style in ${contextLabel} is forbidden in strict UI scopes. Move visual styles to CSS classes (only registered layout CSS custom properties are allowed).`,
      },
      {
        selector: `${propSel} > TSAsExpression.value[expression.type!='ObjectExpression']`,
        message: `Dynamic inline style in ${contextLabel} is forbidden in strict UI scopes. Move visual styles to CSS classes (only registered layout CSS custom properties are allowed).`,
      },
    );
    for (const objSel of styleObjContainers) {
      rules.push(
        {
          selector: `${objSel} > SpreadElement`,
          message: `Spreading props into inline style in ${contextLabel} is forbidden in strict UI scopes. Only registered layout CSS custom properties are allowed.`,
        },
        {
          selector: `${objSel} > Property[computed=true]`,
          message: `Computed keys in inline style in ${contextLabel} are forbidden in strict UI scopes. Only registered layout CSS custom properties are allowed.`,
        },
        {
          selector: `${objSel} > Property[computed=false][key.type='Identifier']`,
          message: `Visual inline style properties in ${contextLabel} are forbidden in strict UI scopes. Move visual styles to CSS semantic classes (only registered layout CSS custom properties are allowed).`,
        },
        {
          selector: `${objSel} > Property[key.type='Literal']:not([key.value=${ALLOWED_LAYOUT_VAR_PATTERN}])`,
          message: `Unregistered or visual inline style key in ${contextLabel} is forbidden in strict UI scopes. Move visual styles to CSS semantic classes; only registered layout custom properties are allowed.`,
        },
      );
    }
  }

  return rules;
}

// Strict syntax rules enforced BY DEFAULT across ui/src/**/*.{ts,tsx} (excluding legacy allowlist).
export const STRICT_STYLE_AND_ROLE_SYNTAX = [
  {
    selector: "JSXAttribute[name.name='role'][value.value='button']",
    message:
      'Fake role="button" is forbidden in strict UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  {
    selector: "JSXAttribute[name.name='role'] > JSXExpressionContainer > Literal[value='button']",
    message:
      'Fake role="button" is forbidden in strict UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  {
    selector:
      "JSXAttribute[name.name='role'] > JSXExpressionContainer > TemplateLiteral[expressions.length=0][quasis.0.value.cooked='button']",
    message:
      'Fake role="button" is forbidden in strict UI scopes. Use <Button> from \'src/shared/ui\' instead.',
  },
  // Direct JSX inline style={{...}}: allow ONLY static object literals setting registered layout CSS custom properties.
  {
    selector:
      "JSXAttribute[name.name='style'] > JSXExpressionContainer > :not(ObjectExpression):not(TSAsExpression)",
    message:
      'Dynamic inline style objects are forbidden in strict UI scopes. Move visual styles to CSS semantic classes (only registered layout CSS custom properties are allowed).',
  },
  {
    selector:
      "JSXAttribute[name.name='style'] > JSXExpressionContainer > TSAsExpression[expression.type!='ObjectExpression']",
    message:
      'Dynamic inline style objects are forbidden in strict UI scopes. Move visual styles to CSS semantic classes (only registered layout CSS custom properties are allowed).',
  },
  {
    selector: "JSXAttribute[name.name='style'] ObjectExpression > SpreadElement",
    message:
      'Spreading props into inline style={{ ... }} is forbidden in strict UI scopes. Only registered layout CSS custom properties are allowed.',
  },
  {
    selector: "JSXAttribute[name.name='style'] ObjectExpression > Property[computed=true]",
    message:
      'Computed keys in inline style={{ ... }} are forbidden in strict UI scopes. Only registered layout CSS custom properties are allowed.',
  },
  {
    selector:
      "JSXAttribute[name.name='style'] ObjectExpression > Property[computed=false][key.type='Identifier']",
    message:
      'Visual inline style properties are forbidden in strict UI scopes. Move visual styles to CSS semantic classes (only registered layout CSS custom properties are allowed).',
  },
  {
    selector: `JSXAttribute[name.name='style'] ObjectExpression > Property[key.type='Literal']:not([key.value=${ALLOWED_LAYOUT_VAR_PATTERN}])`,
    message:
      'Unregistered or visual inline style key is forbidden in strict UI scopes. Move visual styles to CSS semantic classes; only registered layout custom properties are allowed.',
  },
  // Static JSX spread objects: <div {...{ role: 'button', style: { color: 'red' } }} /> and quoted keys.
  ...buildObjectPropsRoleAndStyleRules('JSXSpreadAttribute > ObjectExpression', 'JSX spread props'),
  ...buildObjectPropsRoleAndStyleRules(
    'JSXSpreadAttribute > TSAsExpression > ObjectExpression',
    'JSX spread props',
  ),
  // React.createElement / createElement props object (supports both unquoted and quoted keys).
  ...buildObjectPropsRoleAndStyleRules(
    "CallExpression[callee.name='createElement'] > ObjectExpression.arguments",
    'createElement()',
  ),
  ...buildObjectPropsRoleAndStyleRules(
    "CallExpression[callee.property.name='createElement'] > ObjectExpression.arguments",
    'React.createElement()',
  ),
];

export const STRICT_RAW_BUTTON_SYNTAX = [
  {
    selector: "JSXOpeningElement[name.name='button']",
    message:
      "Raw <button> is forbidden in strict UI scopes. Use <Button> from 'src/shared/ui' instead.",
  },
  {
    selector: "CallExpression[callee.name='createElement'][arguments.0.value='button']",
    message:
      "createElement('button', ...) is forbidden in strict UI scopes. Use <Button> from 'src/shared/ui' instead.",
  },
  {
    selector: "CallExpression[callee.property.name='createElement'][arguments.0.value='button']",
    message:
      "React.createElement('button', ...) is forbidden in strict UI scopes. Use <Button> from 'src/shared/ui' instead.",
  },
];

// Controlled pre-Wave-2/3 legacy exemption list.
// Every brand-new file anywhere under ui/src/** falls under strict guardrails automatically.
// Wave 2/3 shrink this list to [] as each view migrates; tests assert every entry exists on disk.
export const LEGACY_UI_PRIMITIVE_ALLOWLIST = [
  'src/app/App.tsx',
  'src/app/CommandActions.tsx',
  'src/app/CommandPalette.tsx',
  'src/app/NoticeToast.tsx',
  'src/app/NotificationCenter.tsx',
  'src/app/Problems.tsx',
  'src/app/ToolWindows.tsx',
  'src/app/WindowControls.tsx',
  'src/features/editing/ChangePreviewDialog.tsx',
  'src/features/editing/ContainerView.tsx',
  'src/features/editing/IntegrationPanel.tsx',
  'src/features/editing/ObjectEditor.tsx',
  'src/features/editing/StructureEditor.tsx',
  'src/features/editing/VariantEditor.tsx',
  'src/features/project/CanChannelRemovalDialog.tsx',
  'src/features/project/DbcChannelAddPane.tsx',
  'src/features/project/DbcDeltaDialog.tsx',
  'src/features/project/DbcDeltaUpdatePane.tsx',
  'src/features/project/LdfImportDialog.tsx',
  'src/features/project/ProjectDialogs.tsx',
  'src/features/project/ProjectTree.tsx',
  'src/features/project/Tabs.tsx',
  'src/features/settings/SettingsPage.tsx',
  'src/features/settings/ToolchainDoctorPanel.tsx',
  'src/features/views/ArchitectureCanvas.tsx',
  'src/features/views/SystemIoOverviewView.tsx',
  'src/shared/ui/Collapsible.tsx',
  'src/shared/ui/CopyText.tsx',
  'src/shared/ui/Dialog.tsx',
  'src/shared/ui/Primitives.tsx',
  'src/shared/ui/VirtualCodeViewer.tsx',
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
    // Global guardrail across the ENTIRE ui/src/** tree (including src/main.tsx) + shared-ui consumer check.
    files: ['src/**/*.{ts,tsx}', 'tests/shared-ui-exports.test.ts'],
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
    // Default-strict anti-drift rules across ALL ui/src/** files (including any newly created file),
    // exempting only the explicit, test-verified legacy pre-Wave-2/3 file list and Button.tsx.
    files: ['src/**/*.{ts,tsx}', 'tests/shared-ui-exports.test.ts'],
    ignores: [...LEGACY_UI_PRIMITIVE_ALLOWLIST, ...STRICT_BUTTON_IMPL_FILES],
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
  {
    // Button primitive implementation: exempt only from raw <button>; keeps <select>, role, and style strict.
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
      'no-restricted-syntax': [
        'error',
        ...GLOBAL_RESTRICTED_SYNTAX,
        ...STRICT_STYLE_AND_ROLE_SYNTAX,
      ],
    },
  },
);
