// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  compareSpecificity,
  parseStylesheetRules,
  resolveCascade,
} from './support/css-cascade.mjs';
import { LEGACY_UI_PRIMITIVE_ALLOWLIST } from '../eslint.config.mjs';
import { appearanceStore } from '../src/app/useAppearance';
import { ContainerView } from '../src/features/editing/ContainerView';
import { ObjectEditor, ObjectInspector } from '../src/features/editing/ObjectEditor';
import { renderChangePreview } from '../src/features/editing/ChangePreviewDialog';
import { AppearancePanel } from '../src/features/settings/AppearancePanel';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import { TestbenchDoctorChip } from '../src/features/settings/ToolchainDoctorPanel';
import { message, previewLanguage, translate, useLocale } from '../src/i18n';
import { withCommands } from './support/commands.mjs';
import { mockCapabilities, mockController, mockProjection } from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

afterEach(() => {
  cleanup();
  previewLanguage('system');
  localStorage.clear();
  appearanceStore.refreshFromStorage();
});

const srcRoot = resolve(import.meta.dirname, '../src');
const stylesEntry = readFileSync(resolve(srcRoot, 'styles.css'), 'utf8');
const STYLES_IMPORT_ORDER = [...stylesEntry.matchAll(/^@import\s+['"]\.\/([^'"]+)['"];/gm)].map(
  (match) => match[1],
);
const BASE_STYLESHEETS = new Map(
  STYLES_IMPORT_ORDER.map((relPath) => [relPath, readFileSync(resolve(srcRoot, relPath), 'utf8')]),
);
const WAVE3D1_OWNED_SHEETS = new Set([
  'features/editing/ObjectEditor.css',
  'features/editing/ContainerView.css',
  'features/settings/SettingsPage.css',
  'features/settings/AppearancePanel.css',
  'features/views/TestbenchView.css',
]);

function buildFullStylesheet(overrides = {}) {
  let fullCss = '';
  const ownedRanges = [];
  for (const relPath of STYLES_IMPORT_ORDER) {
    const start = fullCss.length;
    const chunk = Object.hasOwn(overrides, relPath)
      ? overrides[relPath]
      : BASE_STYLESHEETS.get(relPath);
    fullCss += chunk + '\n';
    if (WAVE3D1_OWNED_SHEETS.has(relPath)) {
      ownedRanges.push([start, fullCss.length]);
    }
  }
  return { fullCss, ownedRanges };
}

function atRuleMatchesEnv(header, env) {
  if (/prefers-reduced-motion/i.test(header)) return false;
  const isMedia = /^@media\b/i.test(header);
  const isContainer = /^@container\b/i.test(header);
  if (!isMedia && !isContainer) return false;
  const width = isMedia ? env.viewportWidth : env.containerWidth;
  const constraints = [...header.matchAll(/\(\s*(min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)/gi)];
  if (!constraints.length) return false;
  return constraints.every(([, kind, rawPx]) => {
    const bound = Number.parseFloat(rawPx);
    return kind.toLowerCase() === 'max' ? width <= bound : width >= bound;
  });
}

function rulesForEnv(rules, env) {
  const active = [];
  for (const rule of rules) {
    if (rule.atRules.length === 0) {
      active.push(rule);
    } else if (rule.atRules.every((header) => atRuleMatchesEnv(header, env))) {
      active.push({ ...rule, atRules: [] });
    }
  }
  return active;
}

function verifyFullStylesCascade(overrides = {}) {
  const { fullCss, ownedRanges } = buildFullStylesheet(overrides);
  const { rules, allDeclarations } = parseStylesheetRules(fullCss);

  if (
    allDeclarations.some(
      ({ val, offset }) =>
        ownedRanges.some(([start, end]) => offset >= start && offset < end) &&
        /color-mix\s*\(/i.test(val),
    )
  ) {
    throw new Error('color-mix');
  }

  const desktopRules = rulesForEnv(rules, { viewportWidth: 1440, containerWidth: 1000 });
  const compactRules = rulesForEnv(rules, { viewportWidth: 600, containerWidth: 600 });
  const at740Rules = rulesForEnv(rules, { viewportWidth: 740, containerWidth: 740 });
  const at741Rules = rulesForEnv(rules, { viewportWidth: 741, containerWidth: 741 });

  function verifyNode(ruleSet, label, target, expected) {
    for (const [property, value] of Object.entries(expected)) {
      const props =
        property === 'background'
          ? ['background-color', 'background']
          : property === 'border-color'
            ? ['border', 'border-color']
            : property;
      const win = resolveCascade(ruleSet, target, props);
      if (win?.value !== value) {
        throw new Error(
          `${label} ${property}: ${win?.selector ?? '<none>'} resolved to ${win?.value}, expected ${value}`,
        );
      }
    }
  }

  function verifyButton(
    ruleSet,
    {
      variant,
      size = 'sm',
      ancestors,
      classes,
      attrs = {},
      expected,
      pseudo = '',
      floor = [0, 5, 0],
    },
  ) {
    const target = {
      tag: 'button',
      classes: ['autra-btn', `autra-btn-${variant}`, `autra-btn-${size}`, ...classes],
      attrs: { 'data-size': size, ...attrs },
      pseudo,
      ancestors: ancestors.map((item) =>
        typeof item === 'string' ? { classes: item.split(' ') } : item,
      ),
    };
    for (const [property, value] of Object.entries(expected)) {
      const props =
        property === 'background'
          ? ['background-color', 'background']
          : property === 'border-color'
            ? ['border', 'border-color']
            : property;
      const win = resolveCascade(ruleSet, target, props);
      if (
        win?.value !== value ||
        (property !== 'height' &&
          property !== 'min-height' &&
          property !== 'width' &&
          compareSpecificity(win.specificity, floor) <= 0)
      ) {
        throw new Error(
          `${classes.join('.')} ${pseudo} ${property}: ${win?.selector ?? '<none>'} resolved to ${win?.value}, expected ${value}`,
        );
      }
    }
  }

  // P1-1: Editor virtual spacers MUST win over CommunicationView.css in real styles.css load order.
  verifyNode(
    desktopRules,
    'object-table.editor-virtual-spacer-row',
    {
      tag: 'td',
      ancestors: [
        { tag: 'table', classes: ['object-table'] },
        { tag: 'tbody' },
        { tag: 'tr', classes: ['editor-virtual-spacer-row'] },
      ],
    },
    { height: 'var(--editor-spacer-height,0px)' },
  );
  verifyNode(
    desktopRules,
    'child-table.editor-virtual-spacer-row',
    {
      tag: 'td',
      ancestors: [
        { tag: 'table', classes: ['data-table', 'child-table'] },
        { tag: 'tbody' },
        { tag: 'tr', classes: ['editor-virtual-spacer-row'] },
      ],
    },
    { height: 'var(--editor-spacer-height,0px)' },
  );
  verifyNode(
    desktopRules,
    'comm-master-table.virtual-spacer-row',
    {
      tag: 'td',
      ancestors: [
        { tag: 'table', classes: ['comm-master-table'] },
        { tag: 'tbody' },
        { tag: 'tr', classes: ['virtual-spacer-row'] },
      ],
    },
    { height: 'var(--comm-spacer-height,0px)' },
  );

  // P1-3: SettingsPage responsive tablist orientation breakpoint matches <= 740px vs >= 741px.
  const settingsTablist = {
    tag: 'div',
    attrs: { role: 'tablist' },
    ancestors: [{ classes: ['settings-layout'] }, { classes: ['settings-sidebar'] }],
  };
  verifyNode(compactRules, 'settings-tablist@600', settingsTablist, { 'flex-direction': 'row' });
  verifyNode(at740Rules, 'settings-tablist@740', settingsTablist, { 'flex-direction': 'row' });
  verifyNode(at741Rules, 'settings-tablist@741', settingsTablist, { 'flex-direction': 'column' });
  verifyNode(desktopRules, 'settings-tablist@1440', settingsTablist, {
    'flex-direction': 'column',
  });

  // P1-2: Long status badges inside ParameterCardList wrap cleanly at word boundaries without clipping.
  verifyNode(
    desktopRules,
    'parameter-status-badges.autra-badge',
    {
      tag: 'span',
      classes: ['autra-badge'],
      ancestors: [
        { classes: ['parameter-card-list'] },
        { classes: ['parameter-status'] },
        { classes: ['parameter-status-stack'] },
        { classes: ['parameter-status-badges'] },
      ],
    },
    {
      'white-space': 'normal',
      'word-break': 'keep-all',
      'max-width': '100%',
    },
  );

  // P2-4: TestbenchDoctorChip popover remedies follow tool severity (warning vs missing/blocked).
  verifyNode(
    desktopRules,
    'tb-doctor-popover-remedy.is-warning',
    {
      tag: 'span',
      classes: ['tb-doctor-popover-remedy', 'is-warning'],
      ancestors: [{ classes: ['tb-doctor-popover'] }, { classes: ['tb-doctor-popover-row'] }],
    },
    { color: 'var(--warning)' },
  );
  verifyNode(
    desktopRules,
    'tb-doctor-popover-remedy.is-missing',
    {
      tag: 'span',
      classes: ['tb-doctor-popover-remedy', 'is-missing'],
      ancestors: [{ classes: ['tb-doctor-popover'] }, { classes: ['tb-doctor-popover-row'] }],
    },
    { color: 'var(--error)' },
  );

  const pressed = { 'aria-pressed': 'true' };
  const selected = {
    background: 'var(--selection)',
    color: 'var(--selection-text)',
  };

  for (const ruleSet of [desktopRules, compactRules]) {
    // ObjectEditor table-link (sm) & danger button (sm)
    for (const pseudo of ['', 'hover', 'active']) {
      verifyButton(ruleSet, {
        variant: 'ghost',
        size: 'sm',
        ancestors: ['object-table', { tag: 'td' }],
        classes: ['table-link'],
        expected: {
          color: 'var(--link-fg)',
          height: 'auto',
          'min-height': 'var(--control-height-sm)',
        },
        pseudo,
      });
      verifyButton(ruleSet, {
        variant: 'secondary',
        size: 'sm',
        ancestors: ['object-inspector', 'inspector-actions'],
        classes: ['editor-danger-btn'],
        expected: {
          color: 'var(--error)',
          'border-color': 'var(--error)',
          ...(pseudo ? { background: 'var(--error-bg)' } : {}),
        },
        pseudo,
      });
    }
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'sm',
      ancestors: ['object-table', { tag: 'tr', attrs: { 'aria-current': 'true' } }, { tag: 'td' }],
      classes: ['table-link'],
      expected: { color: 'var(--selection-text)' },
      pseudo: 'hover',
    });

    // ContainerView schematic bus-node (md!), aux-node (sm), inline-filter (sm), help-toggle (sm)
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'md',
      ancestors: ['configuration-document', 'schematic-band', 'bus-line'],
      classes: ['bus-node'],
      expected: { height: 'auto', background: 'var(--surface)' },
    });
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'md',
      ancestors: ['configuration-document', 'schematic-band', 'bus-line'],
      classes: ['bus-node'],
      expected: {
        height: 'auto',
        background: 'var(--hover)',
        'border-color': 'var(--border-strong)',
      },
      pseudo: 'hover',
    });
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'sm',
      ancestors: ['configuration-document', 'schematic-band', 'aux-strip'],
      classes: ['aux-node', 'is-error'],
      expected: { color: 'var(--error)', height: 'auto' },
      pseudo: 'hover',
    });
    for (const pseudo of ['', 'hover', 'active', 'focus-visible']) {
      verifyButton(ruleSet, {
        variant: 'ghost',
        size: 'sm',
        ancestors: ['configuration-document', 'section-bar', 'inline-filters'],
        classes: ['inline-filter', 'active'],
        attrs: pressed,
        expected: { ...selected, 'min-height': 'var(--control-height-sm)' },
        pseudo,
      });
    }
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'sm',
      ancestors: ['configuration-document', 'parameter-card-list', 'param-name-head'],
      classes: ['help-toggle'],
      expected: { 'min-height': 'var(--control-height-sm)', color: 'var(--text)' },
      pseudo: 'hover',
    });

    // SettingsPage releases link (sm) & danger button (sm)
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'sm',
      ancestors: ['settings-content', 'kv-val'],
      classes: ['settings-releases-link'],
      expected: { color: 'var(--link-fg)', 'min-height': 'var(--control-height-sm)' },
    });
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'sm',
      ancestors: ['settings-content', 'kv-val'],
      classes: ['settings-releases-link'],
      expected: { color: 'var(--link-fg-hover)' },
      pseudo: 'hover',
    });
    for (const pseudo of ['', 'hover', 'active']) {
      verifyButton(ruleSet, {
        variant: 'secondary',
        size: 'sm',
        ancestors: ['settings-content', 'catalog-row-actions'],
        classes: ['settings-danger-btn'],
        expected: {
          color: 'var(--error)',
          'border-color': 'var(--error)',
          ...(pseudo ? { background: 'var(--error-bg)' } : {}),
        },
        pseudo,
      });
    }

    // AppearancePanel mode buttons (sm), preset cards (md!), and selected accent swatches (sm + icon-only)
    for (const pseudo of ['', 'hover', 'active', 'focus-visible']) {
      verifyButton(ruleSet, {
        variant: 'secondary',
        size: 'sm',
        ancestors: ['appearance-panel', 'appearance-mode-group'],
        classes: ['appearance-mode-btn'],
        attrs: pressed,
        expected: { ...selected, 'border-color': 'var(--accent-fg)' },
        pseudo,
      });
      verifyButton(ruleSet, {
        variant: 'ghost',
        size: 'md',
        ancestors: ['appearance-panel', 'appearance-preset-grid'],
        classes: ['appearance-preset-card'],
        attrs: pressed,
        expected: { ...selected, 'border-color': 'var(--accent-fg)', height: 'auto' },
        pseudo,
      });
      verifyButton(ruleSet, {
        variant: 'ghost',
        size: 'sm',
        ancestors: ['appearance-panel', 'appearance-swatches'],
        classes: ['is-icon-only', 'appearance-swatch-btn'],
        attrs: pressed,
        expected: {
          ...selected,
          'border-color': 'var(--accent-fg)',
          width: 'var(--control-height-md)',
          height: 'var(--control-height-md)',
        },
        pseudo,
      });
    }
    verifyButton(ruleSet, {
      variant: 'ghost',
      size: 'md',
      ancestors: ['appearance-panel', 'appearance-preset-grid'],
      classes: ['appearance-preset-card'],
      expected: {
        background: 'var(--hover)',
        'border-color': 'var(--border-control)',
        height: 'auto',
      },
      pseudo: 'hover',
    });

    // TestbenchDoctorChip (ghost sm) warning & blocked states beat Button.css ghost hover/active
    for (const pseudo of ['', 'hover', 'active']) {
      verifyButton(ruleSet, {
        variant: 'ghost',
        size: 'sm',
        ancestors: ['testbench-stage'],
        classes: ['tb-doctor-chip', 'is-warning'],
        expected: {
          height: 'var(--control-height-sm)',
          color: 'var(--warning)',
          background: 'var(--warning-bg)',
          'border-color': 'var(--warning)',
        },
        pseudo,
      });
      verifyButton(ruleSet, {
        variant: 'ghost',
        size: 'sm',
        ancestors: ['testbench-stage'],
        classes: ['tb-doctor-chip', 'is-blocked'],
        expected: {
          height: 'var(--control-height-sm)',
          color: 'var(--error)',
          background: 'var(--error-bg)',
          'border-color': 'var(--error)',
        },
        pseudo,
      });
    }
  }
}

describe('Wave 3D-1 full styles.css single-pass merged cascade & mutation proofs', () => {
  test('zero editing/ and settings/ entries remain in ESLint allowlist and full styles.css cascade resolves cleanly', () => {
    expect(
      LEGACY_UI_PRIMITIVE_ALLOWLIST.filter(
        (file) =>
          file.startsWith('src/features/editing/') || file.startsWith('src/features/settings/'),
      ),
    ).toEqual([]);
    const objectEditorIdx = STYLES_IMPORT_ORDER.indexOf('features/editing/ObjectEditor.css');
    const containerViewIdx = STYLES_IMPORT_ORDER.indexOf('features/editing/ContainerView.css');
    const commViewIdx = STYLES_IMPORT_ORDER.indexOf('features/views/CommunicationView.css');
    expect(objectEditorIdx).toBeGreaterThan(-1);
    expect(containerViewIdx).toBeGreaterThan(-1);
    expect(commViewIdx).toBeGreaterThan(objectEditorIdx);
    expect(commViewIdx).toBeGreaterThan(containerViewIdx);

    verifyFullStylesCascade();
  });

  test('proves bare .virtual-spacer-row in ObjectEditor.css would be overwritten by CommunicationView.css in styles.css order', () => {
    const mutatedObjectEditor = BASE_STYLESHEETS.get('features/editing/ObjectEditor.css').replace(
      '.object-table .editor-virtual-spacer-row > td',
      '.virtual-spacer-row > td',
    );
    const { fullCss } = buildFullStylesheet({
      'features/editing/ObjectEditor.css': mutatedObjectEditor,
    });
    const { rules } = parseStylesheetRules(fullCss);
    const win = resolveCascade(
      rules,
      {
        tag: 'td',
        ancestors: [
          { tag: 'table', classes: ['object-table'] },
          { tag: 'tbody' },
          { tag: 'tr', classes: ['virtual-spacer-row'] },
        ],
      },
      'height',
    );
    expect(win?.value).toBe('var(--comm-spacer-height,0px)');
  });

  test.each([
    [
      'ObjectEditor virtual spacer class collides or disappears',
      {
        'features/editing/ObjectEditor.css': BASE_STYLESHEETS.get(
          'features/editing/ObjectEditor.css',
        ).replace('.object-table .editor-virtual-spacer-row > td', '.virtual-spacer-row > td'),
      },
      /object-table\.editor-virtual-spacer-row\s+height/,
    ],
    [
      'ContainerView virtual spacer class collides or disappears',
      {
        'features/editing/ContainerView.css': BASE_STYLESHEETS.get(
          'features/editing/ContainerView.css',
        ).replace('.child-table .editor-virtual-spacer-row > td', '.virtual-spacer-row > td'),
      },
      /child-table\.editor-virtual-spacer-row\s+height/,
    ],
    [
      'hover overrides selected appearance mode',
      {
        'features/settings/AppearancePanel.css':
          BASE_STYLESHEETS.get('features/settings/AppearancePanel.css') +
          '\n.appearance-panel .appearance-mode-group button.autra-btn.autra-btn-secondary.appearance-mode-btn[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"]):hover{background-color:var(--hover)}',
      },
      /appearance-mode-btn\s+hover\s+background/,
    ],
    [
      'selected preset card (md) loses selection-text without touching ObjectEditor.css',
      {
        'features/settings/AppearancePanel.css': BASE_STYLESHEETS.get(
          'features/settings/AppearancePanel.css',
        ).replace(
          'background-color: var(--selection);\n  color: var(--selection-text);\n  border-color: var(--accent-fg);\n  box-shadow: 0 0 0 var(--border-width) var(--accent-fg);',
          'background-color: var(--selection);\n  color: var(--text);\n  border-color: var(--accent-fg);\n  box-shadow: 0 0 0 var(--border-width) var(--accent-fg);',
        ),
      },
      /appearance-preset-card\s+.*color/,
    ],
    [
      'selected preset card (md) regresses to fixed 28px height inside @media (max-width: 720px)',
      {
        'features/settings/AppearancePanel.css':
          BASE_STYLESHEETS.get('features/settings/AppearancePanel.css') +
          '\n@media (max-width: 720px) { .appearance-panel .appearance-preset-grid button.autra-btn.autra-btn-ghost.appearance-preset-card { height: 28px; } }',
      },
      /appearance-preset-card\s+.*height/,
    ],
    [
      'bus-node (md) regresses to fixed 28px height inside @container',
      {
        'features/editing/ContainerView.css':
          BASE_STYLESHEETS.get('features/editing/ContainerView.css') +
          '\n@container configuration-document (max-width: 900px) { .schematic-band .bus-line button.autra-btn.autra-btn-ghost.bus-node { height: 28px; } }',
      },
      /bus-node\s+.*height/,
    ],
    [
      'inline filter loses pressed background on focus-visible',
      {
        'features/editing/ContainerView.css':
          BASE_STYLESHEETS.get('features/editing/ContainerView.css') +
          '\n.section-bar .inline-filters button.autra-btn.autra-btn-ghost.inline-filter[aria-pressed="true"]:focus-visible{background-color:transparent}',
      },
      /inline-filter\.active\s+focus-visible\s+background/,
    ],
    [
      'selected accent swatch loses selection background on hover',
      {
        'features/settings/AppearancePanel.css':
          BASE_STYLESHEETS.get('features/settings/AppearancePanel.css') +
          '\n.appearance-panel .appearance-swatches button.autra-btn.autra-btn-ghost.appearance-swatch-btn[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"]):hover{background-color:var(--hover)}',
      },
      /appearance-swatch-btn\s+hover\s+background/,
    ],
    [
      'tb-doctor-chip (ghost sm) blocked loses error background on hover',
      {
        'features/views/TestbenchView.css':
          BASE_STYLESHEETS.get('features/views/TestbenchView.css') +
          '\n.testbench-stage button.autra-btn.autra-btn-ghost.tb-doctor-chip.is-blocked:not(:disabled):not([aria-disabled="true"]):hover{background-color:var(--hover)}',
      },
      /tb-doctor-chip\.is-blocked\s+hover\s+background/,
    ],
    [
      'tb-doctor-popover warning remedy regresses to hardcoded error color',
      {
        'features/views/TestbenchView.css': BASE_STYLESHEETS.get(
          'features/views/TestbenchView.css',
        ).replace(
          '.tb-doctor-popover-remedy.is-warning {\n  color: var(--warning);\n}',
          '.tb-doctor-popover-remedy.is-warning {\n  color: var(--error);\n}',
        ),
      },
      /tb-doctor-popover-remedy\.is-warning\s+color/,
    ],
    [
      'settings danger button loses error color',
      {
        'features/settings/SettingsPage.css': BASE_STYLESHEETS.get(
          'features/settings/SettingsPage.css',
        ).replace('.settings-danger-btn', '.other-danger-btn'),
      },
      /settings-danger-btn\s+.*color/,
    ],
    [
      'nested @media/@container color-mix injection',
      {
        'features/editing/ContainerView.css':
          BASE_STYLESHEETS.get('features/editing/ContainerView.css') +
          '\n@media (min-width: 600px) { @container configuration-document (max-width: 900px) { .parameter-grid tr.is-locate-highlight { background: color-mix(in srgb, var(--primary) 12%, var(--canvas)); } } }',
      },
      /color-mix/,
    ],
  ])('rejects targeted negative mutant: %s', (_, overrides, pattern) => {
    expect(() => verifyFullStylesCascade(overrides)).toThrow(pattern);
  });
});

describe('Wave 3D-1 DOM convergence, responsive tabs, swatch selection, and severity tokens', () => {
  test('ContainerView & ObjectEditor place help icon in .autra-btn-icon, prioritize Apply in status stack, and expose disabledReason on disabled Apply', () => {
    previewLanguage('en');
    const obj = {
      objectId: 'tx1',
      parentId: null,
      kind: 'ECUC-CONTAINER-VALUE',
      shortName: 'CanIfTxPdu',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
      path: '/Ecuc/CanIf/CanIfTxPdu',
      sourceId: 'src1',
      writable: true,
      reason: null,
    };
    const field = {
      fieldId: 'f1',
      objectId: 'tx1',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
      elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
      kind: 'integer',
      lowerMultiplicity: 1,
      upperMultiplicity: 1,
      unit: null,
      minimum: '0',
      maximum: '2047',
      enumeration: [],
      defaultValue: { kind: 'integer', lexeme: '256' },
      defaultOrigin: 'definition',
      referenceDestinations: [],
      description: message('backend.definitions.description.CanIfTxPduCanId'),
      writable: true,
      reason: null,
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '0x120' } },
      reference: null,
      linkedEdit: {
        kind: 'can-id',
        groupId: '/Ecuc/CanIf/CanIfTxPdu',
        operation: 'set-value',
        locations: [],
      },
    };
    const controller = withCommands(
      mockController({
        busy: message('activity.save'),
        activeObjectId: 'tx1',
        objectSelection: ['tx1'],
        projection: mockProjection({
          objects: [obj],
          fields: [field],
          diagnostics: [
            {
              code: 'CANIF_WARN_1',
              severity: 'warning',
              objectId: 'tx1',
              fieldId: 'f1',
              message: message('editor.severity.warning'),
              remedy: message('editor.severity.warning'),
            },
          ],
        }),
        changes: [
          {
            op: 'set-value',
            changeId: 'f1',
            field: { kind: 'existing', fieldId: 'f1' },
            expected: field.current,
            value: { state: 'explicit', value: { kind: 'integer', lexeme: '0x128' } },
          },
        ],
      }),
    );

    const view = render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(ContainerView, { controller }),
        React.createElement(ObjectEditor, { controller }),
        React.createElement(ObjectInspector, { controller }),
      ),
    );

    expect(view.container.querySelectorAll('.icon-button')).toHaveLength(0);
    const helpBtn = view.container.querySelector('button.help-toggle');
    expect(helpBtn).not.toBeNull();
    expect(helpBtn.querySelector('.autra-btn-icon > svg')).toBeTruthy();
    expect(helpBtn.querySelector('.autra-btn-label svg')).toBeNull();

    // P2-1: linked-edit hint remains honestly classified as standing copy.
    const linkedHint = view.container.querySelector(
      '[data-copy-key="editor.container.linked.can-id"]',
    );
    expect(linkedHint?.getAttribute('data-copy-role')).toBe('standing');

    // P1-2: status stack places Apply button first in primary row, badges cleanly in second row.
    const statusPrimary = view.container.querySelector('.parameter-status-primary');
    const statusBadges = view.container.querySelector('.parameter-status-badges');
    expect(statusPrimary).not.toBeNull();
    expect(statusBadges).not.toBeNull();
    const applyBtn = statusPrimary.querySelector('button.param-apply-btn');
    const unappliedBadge = statusPrimary.querySelector('.status-unapplied');
    expect(applyBtn).not.toBeNull();
    expect(unappliedBadge).not.toBeNull();
    expect(
      applyBtn.compareDocumentPosition(unappliedBadge) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(statusBadges.querySelector('.status-warning')).not.toBeNull();
    expect(statusBadges.textContent).toContain(translate('editor.container.nonDefault'));

    expect(applyBtn.disabled).toBe(true);
    expect(applyBtn.getAttribute('title')).toBeNull();
    expect(applyBtn.closest('.disabled-tooltip-wrap')).not.toBeNull();
    expect(applyBtn.getAttribute('aria-describedby')).toBeTruthy();
  });

  test('SettingsPage syncs tab aria-orientation and Arrow keys across 600/740/741px while preserving active tab and focus', () => {
    previewLanguage('en');
    const originalMatchMedia = window.matchMedia;
    let width = 600;
    const listeners = new Set();
    const mql = {
      media: '(max-width: 740px)',
      get matches() {
        return width <= 740;
      },
      addEventListener: (_type, cb) => listeners.add(cb),
      removeEventListener: (_type, cb) => listeners.delete(cb),
    };
    window.matchMedia = vi.fn().mockImplementation((query) =>
      query === '(max-width: 740px)'
        ? mql
        : {
            media: query,
            matches: false,
            addEventListener: () => {},
            removeEventListener: () => {},
          },
    );

    const setViewportWidth = (nextWidth) => {
      width = nextWidth;
      act(() => {
        for (const cb of listeners) cb({ matches: mql.matches, media: mql.media });
        window.dispatchEvent(new Event('resize'));
      });
    };

    try {
      function Harness() {
        const [category, setCategory] = React.useState('appearance');
        const controller = withCommands(
          mockController({
            native: true,
            settingsOpen: true,
            settingsCategory: category,
            setSettingsCategory: setCategory,
            capabilities: mockCapabilities({ configuredExecutionTools: null }),
          }),
        );
        return React.createElement(SettingsPage, { controller });
      }

      const view = render(React.createElement(Harness));
      const tablist = view.getByRole('tablist');

      // 600px -> horizontal, ArrowRight moves Appearance -> Definitions
      expect(tablist.getAttribute('aria-orientation')).toBe('horizontal');
      const appearanceTab = view.getByRole('tab', { name: /Appearance/i });
      act(() => appearanceTab.focus());
      fireEvent.keyDown(appearanceTab, { key: 'ArrowRight' });
      const definitionsTab = view.getByRole('tab', { name: /Definitions/i });
      expect(definitionsTab.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(definitionsTab);

      // 740px -> still horizontal, ArrowRight moves Definitions -> Tools
      setViewportWidth(740);
      expect(tablist.getAttribute('aria-orientation')).toBe('horizontal');
      expect(document.activeElement).toBe(definitionsTab);
      fireEvent.keyDown(definitionsTab, { key: 'ArrowRight' });
      const toolsTab = view.getByRole('tab', { name: /Execution tools/i });
      expect(toolsTab.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(toolsTab);

      // Cross 740 -> 741px -> flips to vertical while preserving active tab & focus
      setViewportWidth(741);
      expect(tablist.getAttribute('aria-orientation')).toBe('vertical');
      expect(toolsTab.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(toolsTab);

      // At 741px vertical: ArrowRight is ignored; ArrowDown moves Tools -> Updates
      fireEvent.keyDown(toolsTab, { key: 'ArrowRight' });
      expect(toolsTab.getAttribute('aria-selected')).toBe('true');
      fireEvent.keyDown(toolsTab, { key: 'ArrowDown' });
      const updatesTab = view.getByRole('tab', { name: /Updates/i });
      expect(updatesTab.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(updatesTab);

      // Cross 741 -> 740px -> flips back to horizontal while preserving Updates tab & focus
      setViewportWidth(740);
      expect(tablist.getAttribute('aria-orientation')).toBe('horizontal');
      expect(updatesTab.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(updatesTab);
      fireEvent.keyDown(updatesTab, { key: 'ArrowLeft' });
      expect(toolsTab.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(toolsTab);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  test('AppearancePanel displays a crisp checkmark on the active accent swatch in dark and contrast-adjusted light modes', () => {
    previewLanguage('en');
    const view = render(React.createElement(AppearancePanel));

    // Harbor dark default primary is #F6C879 -> gold swatch is checked inside .autra-btn-icon.
    fireEvent.click(view.getByTestId('appearance-preset-harbor'));
    fireEvent.click(view.getByTestId('appearance-mode-dark'));
    const goldSwatch = view.getByTestId('appearance-swatch-gold');
    expect(goldSwatch.getAttribute('aria-pressed')).toBe('true');
    expect(goldSwatch.querySelector('.autra-btn-icon .appearance-swatch-check')).toBeTruthy();
    expect(goldSwatch.querySelector('.autra-btn-label')).toBeNull();

    // Clicking violet in dark mode moves the checkmark to violet.
    const violetSwatch = view.getByTestId('appearance-swatch-violet');
    fireEvent.click(violetSwatch);
    expect(violetSwatch.getAttribute('aria-pressed')).toBe('true');
    expect(violetSwatch.querySelector('.autra-btn-icon .appearance-swatch-check')).toBeTruthy();
    expect(goldSwatch.getAttribute('aria-pressed')).toBe('false');
    expect(goldSwatch.querySelector('.appearance-swatch-check')).toBeNull();

    // Switching to light mode and clicking sky contrast-adjusts the accent yet keeps sky checked.
    fireEvent.click(view.getByTestId('appearance-mode-light'));
    const skySwatch = view.getByTestId('appearance-swatch-sky');
    fireEvent.click(skySwatch);
    expect(skySwatch.getAttribute('aria-pressed')).toBe('true');
    expect(skySwatch.querySelector('.autra-btn-icon .appearance-swatch-check')).toBeTruthy();

    // Entering a non-swatch custom hex clears all swatch checkmarks.
    fireEvent.change(view.getByTestId('appearance-hex-input'), { target: { value: '#123456' } });
    expect(view.container.querySelectorAll('.appearance-swatch-check')).toHaveLength(0);
  });

  test('SettingsPage, ToolchainDoctorPanel, and TestbenchDoctorChip place icons in .autra-btn-icon, wire disabledReason, and apply severity classes to popover remedies', async () => {
    previewLanguage('en');
    const controller = withCommands(
      mockController({
        native: false,
        settingsOpen: true,
        settingsCategory: 'tools',
        capabilities: mockCapabilities({ configuredExecutionTools: null }),
        doctorReport: {
          overallStatus: 'warning',
          checkedAtMs: 1,
          durationMs: 42,
          target: 'linux-x64-controlled-v1',
          nativeTargetSupported: true,
          usingDraftOverrides: false,
          tools: [
            {
              id: 'compiler',
              settingsField: 'compiler',
              envVar: 'AUTOSAR_CC',
              required: true,
              status: 'missing',
              source: 'not_found',
              resolvedPath: null,
              version: null,
              rawVersionLine: null,
              remedy: message('shell.doctor.status.missing'),
              detail: null,
            },
            {
              id: 'git',
              settingsField: 'git',
              envVar: 'AUTOSAR_GIT',
              required: false,
              status: 'warning',
              source: 'not_found',
              resolvedPath: null,
              version: null,
              rawVersionLine: null,
              remedy: message('shell.doctor.status.warning'),
              detail: null,
            },
          ],
        },
      }),
    );

    const view = render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(SettingsPage, { controller }),
        React.createElement(TestbenchDoctorChip, { controller }),
      ),
    );

    const dialog = view.getByRole('dialog');
    expect(dialog.querySelector('.dialog-body')?.querySelectorAll('.icon-button')).toHaveLength(0);
    expect(dialog.querySelector('footer')?.querySelectorAll('.icon-button')).toHaveLength(0);
    expect(view.container.querySelectorAll('.icon-button')).toHaveLength(0);
    const recheckBtn = view.getByTestId('doctor-recheck-btn');
    const smokeBtn = view.getByTestId('doctor-run-smoke-btn');
    for (const btn of [recheckBtn, smokeBtn]) {
      expect(btn.querySelector('.autra-btn-icon > svg')).toBeTruthy();
      expect(btn.querySelector('.autra-btn-label svg')).toBeNull();
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute('title')).toBeNull();
      expect(btn.closest('.disabled-tooltip-wrap')).not.toBeNull();
      expect(btn.getAttribute('aria-describedby')).toBeTruthy();
    }

    const chip = view.getByTestId('tb-doctor-chip');
    expect(chip.querySelector('.autra-btn-icon')).toBeTruthy();
    await act(async () => {
      fireEvent.click(chip);
    });
    await waitFor(() => expect(view.getByTestId('tb-doctor-popover')).toBeTruthy());

    // P2-4: optional-tool warning remedy gets .is-warning; missing required remedy gets .is-missing.
    const gitRemedy = view.getByTestId('tb-doctor-popover-remedy-git');
    const compilerRemedy = view.getByTestId('tb-doctor-popover-remedy-compiler');
    expect(gitRemedy.classList.contains('is-warning')).toBe(true);
    expect(gitRemedy.classList.contains('is-missing')).toBe(false);
    expect(compilerRemedy.classList.contains('is-missing')).toBe(true);
    expect(compilerRemedy.classList.contains('is-warning')).toBe(false);

    for (const id of [
      'tb-doctor-recheck-btn',
      'tb-doctor-smoke-btn',
      'tb-doctor-open-settings-btn',
    ]) {
      const btn = view.getByTestId(id);
      expect(btn.querySelector('.autra-btn-icon > svg')).toBeTruthy();
      expect(btn.querySelector('.autra-btn-label svg')).toBeNull();
    }

    const primaryCtas = dialog.querySelectorAll('.autra-btn-primary, .autra-btn-danger');
    expect(primaryCtas.length).toBeLessThanOrEqual(1);
  });

  test('ChangePreviewDialog renders frozen Button and Badge primitives with disabledReason while busy', () => {
    previewLanguage('en');
    function Harness() {
      const locale = useLocale();
      const c = {
        busy: message('activity.apply'),
        applyChanges: vi.fn(),
        cancelChangePreview: vi.fn(),
        cancelOperation: vi.fn(),
        notice: null,
        projection: mockProjection(),
        preparedChangeSet: {
          workspaceEpoch: 'e',
          inputFingerprint: '1:0',
          definitionFingerprint: 'd',
          changes: [],
        },
        changePreview: {
          inputFingerprint: '1:0',
          definitionFingerprint: 'd',
          changeRevision: 'r1',
          diagnostics: [],
          impacts: [
            {
              changeId: 'c1',
              fieldId: null,
              path: '/Ecuc/CanIf/Pdu',
              before: '1',
              after: '2',
              incoming: true,
            },
          ],
        },
      };
      return renderChangePreview(c, locale);
    }
    const view = render(React.createElement(Harness));
    const dialog = view.getByRole('dialog');
    expect(dialog.querySelector('.autra-badge.change-impact-badge')).toBeTruthy();
    const footerBtns = [...dialog.querySelectorAll('footer button.autra-btn')];
    expect(footerBtns).toHaveLength(2);
    for (const btn of footerBtns) {
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute('title')).toBeNull();
      expect(btn.closest('.disabled-tooltip-wrap')).not.toBeNull();
      expect(btn.getAttribute('aria-describedby')).toBeTruthy();
    }
  });
});
