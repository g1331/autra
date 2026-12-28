// @vitest-environment jsdom
import React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { initialShellState } from '../src/app/shellState';
import { computeTestbenchRailStatus } from '../src/app/testbenchRailStatus';
import { BreadcrumbBar } from '../src/app/BreadcrumbBar';
import { SelectField } from '../src/shared/ui/SelectField';
import { computeFileDiff, extractSemanticChanges } from '../src/features/delivery/diffEngine';
import { GitDiffViewer } from '../src/features/delivery/GitDiffViewer';
import { deriveProblemGuidance } from '../src/app/problemGuidance';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';
import { chooseSelectOption } from './support/select.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

test('UI redline #1: zero browser-native <select> elements exist in ui/src', () => {
  const tsxFiles = readdirSync('src', { recursive: true }).filter((file) => /\.tsx$/.test(file));
  const violations = [];
  for (const file of tsxFiles) {
    const content = readFileSync(`src/${file}`, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    if (/<select[\s>]/.test(content)) violations.push(file);
  }
  expect(violations).toEqual([]);
});

test('right auxiliary drawer defaults to hidden for centered dual-column shell', () => {
  expect(initialShellState().inspectorVisible).toBe(false);
});

test('SelectField supports empty values, option selection, and keyboard interaction via Radix Select', () => {
  const onValueChange = vi.fn();
  const view = render(
    React.createElement(SelectField, {
      ariaLabel: 'Module filter',
      value: '',
      onValueChange,
      options: [
        { value: '', label: 'All modules' },
        { value: 'Com', label: 'Com' },
        { value: 'Dcm', label: 'Dcm' },
      ],
    }),
  );
  const trigger = view.getByRole('combobox', { name: 'Module filter' });
  expect(trigger.textContent).toContain('All modules');
  chooseSelectOption(trigger, 'Dcm');
  expect(onValueChange).toHaveBeenCalledWith('Dcm');
});

test('GitDiffViewer computes Git-style hunks, inline word highlights, split view, and semantic summary', () => {
  previewLanguage('en');
  const before = [
    '<ECUC-CONTAINER-VALUE>',
    '  <SHORT-NAME>VehicleSpeed</SHORT-NAME>',
    '  <PARAMETER-VALUES>',
    '    <ECUC-NUMERICAL-PARAM-VALUE>',
    '      <DEFINITION-REF>/AUTOSAR/EcucDefs/Com/ComBitPosition</DEFINITION-REF>',
    '      <VALUE>12</VALUE>',
    '    </ECUC-NUMERICAL-PARAM-VALUE>',
    '  </PARAMETER-VALUES>',
    '</ECUC-CONTAINER-VALUE>',
  ].join('\n');
  const after = before.replace('<VALUE>12</VALUE>', '<VALUE>16</VALUE>');

  const diff = computeFileDiff(before, after);
  expect(diff.additions).toBe(1);
  expect(diff.deletions).toBe(1);
  expect(diff.hunks).toHaveLength(1);
  expect(diff.hunks[0].header).toMatch(/^@@ -\d+,\d+ \+\d+,\d+ @@$/);

  const semantic = extractSemanticChanges(before, after, diff);
  expect(semantic).toEqual([
    expect.objectContaining({
      target: 'VehicleSpeed',
      field: 'ComBitPosition',
      before: '12',
      after: '16',
      kind: 'changed',
    }),
  ]);

  const view = render(
    React.createElement(GitDiffViewer, {
      files: [{ path: '/proj/Ecuc_Com.arxml', changed: true, before, after }],
      selectedPath: '/proj/Ecuc_Com.arxml',
      onSelectPath: vi.fn(),
    }),
  );
  expect(view.container.querySelector('.diff-word-del').textContent).toBe('12');
  expect(view.container.querySelector('.diff-word-add').textContent).toBe('16');

  // Switch to split layout
  fireEvent.click(view.getByRole('button', { name: translate('workflow.save.layoutSplit') }));
  expect(view.container.querySelector('.git-diff-table.is-split')).not.toBeNull();

  // Switch to semantic summary
  fireEvent.click(view.getByRole('button', { name: translate('workflow.save.modeSummary') }));
  expect(view.container.querySelector('.diff-summary-table').textContent).toContain('VehicleSpeed');
  expect(view.container.querySelector('.diff-summary-table').textContent).toContain(
    'ComBitPosition',
  );
});

test('testbench rail status reflects idle, stopped, running, stale, and fault states', () => {
  previewLanguage('en');
  const base = {
    ...initialState(),
    workspace: { name: 'BodyEcu', dirty: false },
    unapplied: false,
    testbenchError: null,
    testbenchSnapshot: null,
    stages: {
      save: { state: 'done', detail: '' },
      validate: { state: 'done', detail: '' },
      generate: { state: 'pending', detail: '' },
      build: { state: 'pending', detail: '' },
      virtual: { state: 'pending', detail: '' },
    },
  };
  expect(computeTestbenchRailStatus(base)).toEqual({
    state: 'idle',
    ecuRunning: false,
    statusKey: null,
  });
  expect(
    computeTestbenchRailStatus({
      ...base,
      testbenchSnapshot: { state: 'running', freshness: 'fresh' },
    }),
  ).toEqual({
    state: 'running',
    ecuRunning: true,
    statusKey: 'shell.app.testbenchEcuRunning',
  });
  expect(
    computeTestbenchRailStatus({
      ...base,
      workspace: { name: 'BodyEcu', dirty: true },
      testbenchSnapshot: { state: 'running', freshness: 'fresh' },
    }),
  ).toEqual({
    state: 'stale',
    ecuRunning: false,
    statusKey: 'shell.app.testbenchEcuStaleRunning',
  });
  expect(
    computeTestbenchRailStatus({
      ...base,
      testbenchSnapshot: { state: 'stopped', freshness: 'fresh' },
    }),
  ).toEqual({
    state: 'stopped',
    ecuRunning: false,
    statusKey: 'shell.app.testbenchEcuStopped',
  });
  expect(
    computeTestbenchRailStatus({
      ...base,
      testbenchError: 'start failed',
    }),
  ).toEqual({
    state: 'error',
    ecuRunning: false,
    statusKey: 'shell.app.testbenchEcuError',
  });
});

test('BreadcrumbBar shows project chip, elides deep middle ancestors, and clears selection on root click', () => {
  previewLanguage('en');
  const clearActiveObject = vi.fn();
  const selectObject = vi.fn();
  const c = {
    ...initialState(),
    memberProjectPath: '/tmp/GatewayEcu/workbench-project.json',
    workspace: { name: 'GatewayEcu', dirty: true },
    activeDocument: { kind: 'configuration' },
    activeObjectId: 'sig',
    projection: {
      objects: [
        {
          objectId: 'com',
          parentId: null,
          shortName: 'Com',
          kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
          path: '/Ecuc/Com',
        },
        {
          objectId: 'cfg',
          parentId: 'com',
          shortName: 'ComConfig',
          kind: 'ECUC-CONTAINER-VALUE',
          path: '/Ecuc/Com/ComConfig',
        },
        {
          objectId: 'sig',
          parentId: 'cfg',
          shortName: 'VehicleSpeed',
          kind: 'ECUC-CONTAINER-VALUE',
          path: '/Ecuc/Com/ComConfig/VehicleSpeed',
        },
      ],
      sources: [],
    },
    clearActiveObject,
    selectObject,
  };
  const view = render(React.createElement(BreadcrumbBar, { controller: c }));
  expect(view.getByTestId('workspace-name').textContent).toBe('GatewayEcu');
  expect(view.container.querySelector('.crumb-ellipsis')).not.toBeNull();
  expect(view.container.querySelector('.crumb-active').textContent).toBe('VehicleSpeed');
  fireEvent.click(view.getByTestId('workspace-name'));
  expect(clearActiveObject).toHaveBeenCalled();
});

test('deriveProblemGuidance reports impact, range hint, and safe default fix', () => {
  previewLanguage('en');
  const guidance = deriveProblemGuidance({
    severity: 'error',
    scope: 'definition',
    field: {
      fieldId: 'f1',
      objectId: 'o1',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComBitPosition',
      elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
      kind: 'integer',
      lowerMultiplicity: 1,
      upperMultiplicity: 1,
      unit: 'bit',
      minimum: '0',
      maximum: '63',
      enumeration: [],
      defaultValue: { kind: 'integer', lexeme: '0' },
      defaultOrigin: 'definition',
      referenceDestinations: [],
      description: null,
      writable: true,
      reason: null,
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '99' } },
      reference: null,
    },
    t: translate,
  });
  expect(guidance.impactKey).toBe('editor.problems.impactValidation');
  expect(guidance.hint).toContain('0..63');
  expect(guidance.defaultFixValue).toEqual({ kind: 'integer', lexeme: '0' });
});

test('Three-entry welcome page deduplicates hero branding, shows Get Started heading, recent list, and updated scope', () => {
  for (const [language, expectedHeading, expectedDelivered, expectedBoundary] of [
    [
      'zh-CN',
      '开始使用',
      [
        '38',
        '0x10–0x85',
        'Dem/FiM/Xcp/E2E',
        'NvM/MemIf/Fee/MemAcc/Fls/Crc',
        'LIN',
        'EcuM/WdgM/CanTrcv/Gpt/IoHwAb/Dio/Adc/Pwm',
        'autra',
      ],
      ['Host SIL', 'MCU'],
    ],
    [
      'en',
      'Get Started',
      [
        '38',
        '0x10–0x85',
        'Dem/FiM/Xcp/E2E',
        'NvM/MemIf/Fee/MemAcc/Fls/Crc',
        'LIN',
        'EcuM/WdgM/CanTrcv/Gpt/IoHwAb/Dio/Adc/Pwm',
        'autra',
      ],
      ['Host SIL', 'MCU'],
    ],
  ]) {
    previewLanguage(language);
    const c = withCommands({
      ...initialState(),
      workspace: null,
      native: true,
      capabilities: {
        appVersion: '0.5.0',
        ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
        ruleError: null,
        recentProjects: [
          {
            kind: 'manifest',
            name: 'DemoEcu',
            path: '/tmp/DemoEcu/workbench-project.json',
            paths: [],
          },
        ],
        actions: ['open', 'create', 'edit', 'save'].map((action) => ({
          action,
          available: true,
          reason: null,
        })),
      },
      actionReason: () => '',
      openProjectEntry: vi.fn(),
      openRecentProject: vi.fn(),
    });
    const view = render(React.createElement(SourceEntry, { controller: c, logo: '/logo.png' }));
    const cards = view.container.querySelectorAll('.entry-card');
    expect(cards).toHaveLength(3);
    expect(view.container.querySelector('.welcome-hero.autra-page-header')).toBeTruthy();
    expect(view.container.querySelector('.welcome-mark path')).toBeTruthy();
    expect(view.container.querySelectorAll('.autra-btn-primary,.autra-btn-danger')).toHaveLength(1);
    expect(view.getByTestId('welcome-demo-btn').dataset.variant).toBe('primary');
    fireEvent.click(view.container.querySelector('.recent-row.autra-btn-ghost'));
    expect(c.openRecentProject).toHaveBeenCalledWith(c.capabilities.recentProjects[0]);

    // Sidebar keeps the single authoritative brand identity; hero switches to task heading without duplicate logo.
    const brand = view.container.querySelector('.welcome-brand');
    expect(brand.textContent).toContain('Autra');
    expect(brand.querySelector('img')).not.toBeNull();

    const hero = view.container.querySelector('.welcome-hero');
    expect(hero.querySelector('img')).toBeNull();
    expect(hero.querySelector('h1').textContent).toBe(expectedHeading);
    expect(hero.querySelector('.welcome-rules-badge').textContent).toContain('R24-11');

    expect(
      within(view.container).getByRole('button', { name: translate('action.importDbc') }),
    ).toBeTruthy();
    expect(
      within(view.container).getByRole('button', { name: translate('action.newProject') }),
    ).toBeTruthy();
    expect(
      within(view.container).getByRole('button', { name: translate('action.importArxml') }),
    ).toBeTruthy();
    expect(view.container.textContent).toContain('DemoEcu');

    const boundary = view.container.querySelector('.welcome-boundary');
    expect(boundary.textContent).toContain(translate('editor.source.boundaryTitle'));
    expect(boundary.textContent).not.toContain('（M1）');
    expect(boundary.textContent).not.toContain('(M1)');
    expect(boundary.textContent).not.toContain('通用多任务抢占式 OS、LIN 协议栈');
    expect(boundary.textContent).not.toContain('general multi-task preemptive OS, LIN');
    for (const token of expectedDelivered) expect(boundary.textContent).toContain(token);
    for (const token of expectedBoundary) expect(boundary.textContent).toContain(token);
    cleanup();
  }
});

test('Welcome screen unavailable entry actions preserve aria-describedby and eliminate native list bullets', () => {
  previewLanguage('zh-CN');
  const reason = translate('controller.capability.missingAction');
  const c = withCommands({
    ...initialState(),
    workspace: null,
    native: true,
    capabilities: {
      appVersion: '0.5.0',
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
      ruleError: null,
      recentProjects: [],
      actions: [{ action: 'create', available: true, reason: null }],
    },
    actionReason: (action) => (action === 'open' ? reason : ''),
    openProjectEntry: vi.fn(),
    openRecentProject: vi.fn(),
  });
  const view = render(React.createElement(SourceEntry, { controller: c, logo: '/logo.png' }));
  const openBtn = within(view.container).getByRole('button', {
    name: translate('action.openProject'),
  });
  const handoffBtn = within(view.container).getByRole('button', {
    name: translate('action.importHandoff'),
  });
  expect(openBtn.getAttribute('aria-disabled')).toBe('true');
  expect(handoffBtn.getAttribute('aria-disabled')).toBe('true');

  const reasonsList = view.container.querySelector('ul.welcome-reasons');
  expect(reasonsList).not.toBeNull();
  expect(reasonsList.classList.contains('command-reasons')).toBe(true);
  expect(reasonsList.closest('.welcome-secondary-actions')).not.toBeNull();

  const openReasonId = openBtn.getAttribute('aria-describedby');
  const handoffReasonId = handoffBtn.getAttribute('aria-describedby');
  expect(openReasonId).toBeTruthy();
  expect(handoffReasonId).toBe(openReasonId);
  expect(document.getElementById(openReasonId)?.textContent).toBe(reason);

  const sourceCss = readFileSync('src/features/project/SourceEntry.css', 'utf8');
  const welcomeReasonsRule = sourceCss.match(/\.welcome-reasons\s*\{([^}]*)\}/);
  expect(welcomeReasonsRule).not.toBeNull();
  expect(welcomeReasonsRule[1]).toMatch(/list-style:\s*none;/);
  expect(welcomeReasonsRule[1]).toMatch(/margin:\s*0;/);
  expect(welcomeReasonsRule[1]).toMatch(/padding:\s*0;/);
});
