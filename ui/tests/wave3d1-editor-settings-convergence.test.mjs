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
import { ContainerView } from '../src/features/editing/ContainerView';
import { ObjectEditor, ObjectInspector } from '../src/features/editing/ObjectEditor';
import { renderChangePreview } from '../src/features/editing/ChangePreviewDialog';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import { TestbenchDoctorChip } from '../src/features/settings/ToolchainDoctorPanel';
import { message, previewLanguage, useLocale } from '../src/i18n';
import { withCommands } from './support/commands.mjs';
import { mockCapabilities, mockController, mockProjection } from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

const read = (path) =>
  readFileSync(resolve(import.meta.dirname, '../src/' + path + '.css'), 'utf8');
// Match styles.css import order in a single merged parse including global pressed-button & table defaults.
const shared = ['shared/ui/base', 'shared/ui/Button', 'app/Workspace'].map(read).join('\n') + '\n';
const migratedCss = [
  'features/editing/ObjectEditor',
  'features/editing/ContainerView',
  'features/settings/SettingsPage',
  'features/settings/AppearancePanel',
  'features/views/TestbenchView',
]
  .map(read)
  .join('\n');

function verifyMergedCascade(viewsCss) {
  const { rules, allDeclarations } = parseStylesheetRules(shared + viewsCss);
  if (
    allDeclarations.some(
      ({ val, offset }) => offset >= shared.length && /color-mix\s*\(/i.test(val),
    )
  ) {
    throw new Error('color-mix');
  }

  function verify(variant, ancestors, classes, attrs, expected, pseudo = '', floor = [0, 5, 0]) {
    const target = {
      tag: 'button',
      classes: ['autra-btn', `autra-btn-${variant}`, 'autra-btn-sm', ...classes],
      attrs: { 'data-size': 'sm', ...attrs },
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
      const win = resolveCascade(rules, target, props);
      if (
        win?.value !== value ||
        (property !== 'height' &&
          property !== 'min-height' &&
          compareSpecificity(win.specificity, floor) <= 0)
      ) {
        throw new Error(
          `${classes.join('.')} ${pseudo} ${property}: ${win?.selector} resolved to ${win?.value}, expected ${value}`,
        );
      }
    }
  }

  const pressed = { 'aria-pressed': 'true' };
  const selected = {
    background: 'var(--selection)',
    color: 'var(--selection-text)',
  };

  // ObjectEditor table-link, danger button, and drawer remove
  for (const pseudo of ['', 'hover', 'active']) {
    verify(
      'ghost',
      ['object-table', { tag: 'td' }],
      ['table-link'],
      {},
      { color: 'var(--info-fg)', height: 'auto', 'min-height': 'var(--control-height-sm)' },
      pseudo,
    );
    verify(
      'secondary',
      ['object-inspector', 'inspector-actions'],
      ['editor-danger-btn'],
      {},
      {
        color: 'var(--error)',
        'border-color': 'var(--error)',
        ...(pseudo ? { background: 'var(--error-bg)' } : {}),
      },
      pseudo,
    );
  }
  verify(
    'ghost',
    ['object-table', { tag: 'tr', attrs: { 'aria-current': 'true' } }, { tag: 'td' }],
    ['table-link'],
    {},
    { color: 'var(--selection-text)' },
    'hover',
  );

  // ContainerView schematic bus-node, aux-node, inline-filter, table-link, help-toggle
  verify(
    'ghost',
    ['schematic-band', 'bus-line'],
    ['bus-node'],
    {},
    { height: 'auto', background: 'var(--surface)' },
  );
  verify(
    'ghost',
    ['schematic-band', 'bus-line'],
    ['bus-node'],
    {},
    { background: 'var(--hover)', 'border-color': 'var(--border-strong)' },
    'hover',
  );
  verify(
    'ghost',
    ['schematic-band', 'aux-strip'],
    ['aux-node', 'is-error'],
    {},
    { color: 'var(--error)', height: 'auto' },
    'hover',
  );
  for (const pseudo of ['', 'hover', 'active', 'focus-visible']) {
    verify(
      'ghost',
      ['section-bar', 'inline-filters'],
      ['inline-filter', 'active'],
      pressed,
      { ...selected, 'min-height': 'var(--control-height-sm)' },
      pseudo,
    );
  }
  verify(
    'ghost',
    ['parameter-grid', { tag: 'th' }],
    ['help-toggle'],
    {},
    { 'min-height': 'var(--control-height-sm)', color: 'var(--text)' },
    'hover',
  );

  // SettingsPage releases link & danger button
  verify(
    'ghost',
    ['settings-content', 'kv-val'],
    ['settings-releases-link'],
    {},
    { color: 'var(--info-fg)', 'min-height': 'var(--control-height-sm)' },
  );
  verify(
    'ghost',
    ['settings-content', 'kv-val'],
    ['settings-releases-link'],
    {},
    { color: 'var(--primary-hover)' },
    'hover',
  );
  for (const pseudo of ['', 'hover', 'active']) {
    verify(
      'secondary',
      ['settings-content', 'catalog-row-actions'],
      ['settings-danger-btn'],
      {},
      {
        color: 'var(--error)',
        'border-color': 'var(--error)',
        ...(pseudo ? { background: 'var(--error-bg)' } : {}),
      },
      pseudo,
    );
  }

  // AppearancePanel mode buttons & preset cards beat Button.css (0,5,0) across hover/active/focus-visible
  for (const pseudo of ['', 'hover', 'active', 'focus-visible']) {
    verify(
      'secondary',
      ['appearance-panel', 'appearance-mode-group'],
      ['appearance-mode-btn'],
      pressed,
      { ...selected, 'border-color': 'var(--primary)' },
      pseudo,
    );
    verify(
      'ghost',
      ['appearance-panel', 'appearance-preset-grid'],
      ['appearance-preset-card'],
      pressed,
      { ...selected, 'border-color': 'var(--primary)', height: 'auto' },
      pseudo,
    );
  }
  verify(
    'ghost',
    ['appearance-panel', 'appearance-preset-grid'],
    ['appearance-preset-card'],
    {},
    { background: 'var(--hover)', 'border-color': 'var(--border-control)', height: 'auto' },
    'hover',
  );

  // TestbenchDoctorChip warning & blocked states beat Button.css secondary hover/active
  for (const pseudo of ['', 'hover', 'active']) {
    verify(
      'secondary',
      ['testbench-stage'],
      ['tb-doctor-chip', 'is-warning'],
      {},
      {
        color: 'var(--warning)',
        background: 'var(--warning-bg)',
        'border-color': 'var(--warning)',
      },
      pseudo,
    );
    verify(
      'secondary',
      ['testbench-stage'],
      ['tb-doctor-chip', 'is-blocked'],
      {},
      { color: 'var(--error)', background: 'var(--error-bg)', 'border-color': 'var(--error)' },
      pseudo,
    );
  }
}

describe('Wave 3D-1 CSS single-pass merged cascade & mutation proofs', () => {
  test('zero editing/ and settings/ entries remain in ESLint allowlist and merged cascade resolves cleanly', () => {
    expect(
      LEGACY_UI_PRIMITIVE_ALLOWLIST.filter(
        (file) =>
          file.startsWith('src/features/editing/') || file.startsWith('src/features/settings/'),
      ),
    ).toEqual([]);
    verifyMergedCascade(migratedCss);
  });

  test.each([
    [
      'hover overrides selected appearance mode',
      migratedCss +
        '\n.appearance-panel .appearance-mode-group button.autra-btn.autra-btn-secondary.appearance-mode-btn[aria-pressed="true"]:not(:disabled):not([aria-disabled="true"]):hover{background-color:var(--hover)}',
      'background',
    ],
    [
      'selected preset loses selection-text',
      migratedCss.replaceAll('color: var(--selection-text)', 'color: var(--text)'),
      'color',
    ],
    [
      'inline filter loses pressed background on focus-visible',
      migratedCss +
        '\n.section-bar .inline-filters button.autra-btn.autra-btn-ghost.inline-filter[aria-pressed="true"]:focus-visible{background-color:transparent}',
      'background',
    ],
    [
      'bus-node reverts to fixed height',
      migratedCss +
        '\n.schematic-band .bus-line button.autra-btn.autra-btn-ghost.bus-node{height:28px}',
      'height',
    ],
    [
      'tb-doctor-chip blocked loses error background on hover',
      migratedCss +
        '\n.testbench-stage button.autra-btn.autra-btn-secondary.tb-doctor-chip.is-blocked:not(:disabled):not([aria-disabled="true"]):hover{background-color:var(--hover)}',
      'background',
    ],
    [
      'settings danger button loses error color',
      migratedCss.replace('.settings-danger-btn', '.other-danger-btn'),
      'color',
    ],
    [
      'nested @media/@container color-mix injection',
      migratedCss +
        '\n@media (min-width: 600px) { @container configuration-document (max-width: 900px) { .parameter-grid tr.is-locate-highlight { background: color-mix(in srgb, var(--primary) 12%, var(--canvas)); } } }',
      'color-mix',
    ],
  ])('rejects negative mutant: %s', (_, mutant, reason) => {
    expect(() => verifyMergedCascade(mutant)).toThrow(reason);
  });
});

describe('Wave 3D-1 DOM convergence: icons in .autra-btn-icon, disabledReason without duplicate title, and <= 1 primary CTA', () => {
  test('ContainerView & ObjectEditor place help icon in .autra-btn-icon, omit .icon-button, and expose disabledReason on disabled Apply', () => {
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
      linkedEdit: null,
    };
    const controller = withCommands(
      mockController({
        busy: message('activity.save'),
        activeObjectId: 'tx1',
        objectSelection: ['tx1'],
        projection: mockProjection({
          objects: [obj],
          fields: [field],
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

    const applyBtn = view.container.querySelector('button.param-apply-btn');
    expect(applyBtn).not.toBeNull();
    expect(applyBtn.disabled).toBe(true);
    expect(applyBtn.getAttribute('title')).toBeNull();
    expect(applyBtn.closest('.disabled-tooltip-wrap')).not.toBeNull();
    expect(applyBtn.getAttribute('aria-describedby')).toBeTruthy();
  });

  test('SettingsPage, ToolchainDoctorPanel, and TestbenchDoctorChip place icons in .autra-btn-icon and wire disabledReason without duplicate title', async () => {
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
              status: 'ok',
              source: 'auto_discovered',
              resolvedPath: '/usr/bin/gcc',
              version: '13.3.0',
              rawVersionLine: 'gcc 13.3.0',
              remedy: null,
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
