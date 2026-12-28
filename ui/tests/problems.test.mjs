// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { localize, message, previewLanguage, translate } from '../src/i18n';
import { rejectedDiagnostics } from '../src/features/editing/batchEditing';
import { NoticeBanner } from '../src/shared/ui/Dialog';
import { ToolWindows } from '../src/app/ToolWindows';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';
import { ProblemsTable, RejectionDetails } from '../src/app/Problems';
import { resolveSmartFixRoute } from '../src/app/problemGuidance';
import { SYSTEM_IO_OVERVIEW_MODULES } from '../src/features/views/model/moduleNavigation';
import { workbenchStyles } from './support/workbench-styles.mjs';
import { chooseSelectOption } from './support/select.mjs';

beforeEach(() => previewLanguage('en'));
afterEach(() => {
  cleanup();
  previewLanguage('system');
});

const object = (objectId, shortName, module) => ({
  objectId,
  parentId: null,
  kind: 'ECUC-CONTAINER-VALUE',
  shortName,
  definitionId: `/AUTOSAR/EcucDefs/${module}/${shortName}`,
  path: `/Ecuc/${shortName}`,
  sourceId: 'source',
  writable: true,
  reason: null,
});
const diagnostic = (code, severity, extra = {}) => ({
  scope: 'definition',
  severity,
  code,
  message: `${code} message`,
  remedy: null,
  file: null,
  path: null,
  sourceId: null,
  objectId: null,
  fieldId: null,
  ...extra,
});

function controller(extra = {}) {
  return {
    projection: {
      objects: [object('canif', 'CanIfInitCfg', 'CanIf'), object('com', 'ComConfig', 'Com')],
      fields: [
        {
          fieldId: 'period',
          objectId: 'com',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComMainFunctionPeriod',
        },
      ],
      sources: [{ sourceId: 'source', path: 'Ecuc.arxml' }],
    },
    diagnostics: [
      diagnostic('COM_WARN', 'warning', { objectId: 'com' }),
      diagnostic('CANIF_ERROR', 'error', { objectId: 'canif' }),
      diagnostic('PERIOD_ERROR', 'error', { fieldId: 'period' }),
    ],
    issues: [],
    integrationIssues: [
      {
        category: 'input',
        code: 'STANDARD_INPUT',
        file: 'Ecuc.arxml',
        object: null,
        message: 'Standard message',
        remedy: 'Standard remedy',
      },
    ],
    rejection: null,
    activeObjectId: null,
    objectSelection: [],
    openDocument: vi.fn(),
    guardContext: vi.fn((_title, action) => action()),
    selectObject: vi.fn().mockResolvedValue(undefined),
    setActiveFieldId: vi.fn(),
    readSource: vi.fn(),
    setTreeVisible: vi.fn(),
    revealInProjectTree: vi.fn(),
    setInspectorVisible: vi.fn(),
    setInspectorTab: vi.fn(),
    setTreeFilter: vi.fn(),
    setObjectFilter: vi.fn(),
    ...extra,
  };
}

const codes = (view) =>
  Array.from(view.container.querySelectorAll('tbody tr'), (row) => row.dataset.problemCode);

test('problems from every check are one table, errors first per module, sortable by column', () => {
  const view = render(createElement(ProblemsTable, { controller: controller() }));
  expect(codes(view)).toEqual([
    'STANDARD_INPUT · Input',
    'CANIF_ERROR',
    'PERIOD_ERROR',
    'COM_WARN',
  ]);
  // A parameter problem names its object and parameter and belongs to the object's module.
  const period = view.container.querySelector('[data-problem-code="PERIOD_ERROR"]');
  expect(period.querySelectorAll('td')[1].textContent).toBe('Com');
  expect(period.querySelectorAll('td')[2].textContent).toBe(
    '/Ecuc/ComConfig · ComMainFunctionPeriod',
  );

  const moduleHeader = view.getByRole('columnheader', { name: 'Module' });
  expect(moduleHeader.getAttribute('aria-sort')).toBe('none');
  fireEvent.click(within(moduleHeader).getByRole('button'));
  expect(moduleHeader.getAttribute('aria-sort')).toBe('ascending');
  expect(codes(view)).toEqual([
    'STANDARD_INPUT · Input',
    'CANIF_ERROR',
    'PERIOD_ERROR',
    'COM_WARN',
  ]);
  fireEvent.click(within(moduleHeader).getByRole('button'));
  expect(moduleHeader.getAttribute('aria-sort')).toBe('descending');
  expect(codes(view)).toEqual([
    'PERIOD_ERROR',
    'COM_WARN',
    'CANIF_ERROR',
    'STANDARD_INPUT · Input',
  ]);
});

test('severity, module and text filters narrow the rows', () => {
  const view = render(createElement(ProblemsTable, { controller: controller() }));
  const severity = view.getByRole('button', { name: /Warning/ });
  expect(severity.textContent).toContain('1');
  fireEvent.click(severity);
  expect(severity.getAttribute('aria-pressed')).toBe('false');
  expect(codes(view)).not.toContain('COM_WARN');
  fireEvent.click(severity);

  chooseSelectOption(view.getByRole('combobox', { name: 'Filter by module' }), 'Com');
  expect(codes(view)).toEqual(['PERIOD_ERROR', 'COM_WARN']);
  fireEvent.change(view.getByRole('textbox', { name: 'Filter problem text…' }), {
    target: { value: 'functionperiod' },
  });
  expect(codes(view)).toEqual(['PERIOD_ERROR']);
  fireEvent.change(view.getByRole('textbox', { name: 'Filter problem text…' }), {
    target: { value: 'nothing like this' },
  });
  expect(view.getByText('No problems match the filters.')).toBeTruthy();
});

test('a problem row is marked by click and located by double-click, Enter or its button', async () => {
  const c = controller();
  const view = render(createElement(ProblemsTable, { controller: c }));
  const period = view.container.querySelector('[data-problem-code="PERIOD_ERROR"]');
  fireEvent.click(period);
  expect(period.getAttribute('aria-current')).toBe('true');
  expect(c.selectObject).not.toHaveBeenCalled();
  fireEvent.doubleClick(period);
  await vi.waitFor(() => expect(c.setActiveFieldId).toHaveBeenCalledWith('period'));
  expect(c.selectObject).toHaveBeenCalledWith('com');
  expect(c.revealInProjectTree).toHaveBeenCalledWith('object', 'com', {
    openNarrowOverlay: false,
  });
  expect(c.setTreeVisible).not.toHaveBeenCalled();
  expect(c.setTreeFilter).toHaveBeenCalledWith('');

  fireEvent.keyDown(view.container.querySelector('[data-problem-code="CANIF_ERROR"]'), {
    key: 'Enter',
  });
  await vi.waitFor(() => expect(c.selectObject).toHaveBeenCalledWith('canif'));
  expect(c.revealInProjectTree).toHaveBeenCalledWith('object', 'canif', {
    openNarrowOverlay: false,
  });

  // A standard-input problem without an object opens its file and temporarily reveals it in the tree.
  const standard = view.container.querySelector('[data-problem-code="STANDARD_INPUT · Input"]');
  fireEvent.click(within(standard).getByRole('button', { name: 'View source' }));
  await vi.waitFor(() => expect(c.readSource).toHaveBeenCalledWith('source'));
  expect(c.revealInProjectTree).toHaveBeenCalledWith('source', 'source', {
    openNarrowOverlay: false,
  });
  expect(c.setTreeVisible).not.toHaveBeenCalled();
});

// The shape `prepare_configuration_change` returns when a creation exceeds the upper bound.
const multiplicityRejection = [
  [
    message('backend.arxml.changes.configuration_diagnostic_context', {
      code: 'MULTIPLICITY',
      rule_id: 'DEF-MULTIPLICITY',
      scope: '"definition"',
      severity: '"error"',
      file: 'Ecuc.arxml',
      source_id: 'source',
      path: '/Ecuc/CanIfInitCfg',
      object_id: 'canif',
      field_id: '',
    }),
    'CanIfInitCfg has too many CanIfInitHohCfg entries (allowed 1..1, currently 2)',
    'Remove the extra entry',
  ],
  [
    message('backend.arxml.integration_diagnostic_context', {
      code: 'STANDARD_INPUT',
      category: '"input"',
      file: 'Other.arxml',
      object: '/Ecuc/Missing',
    }),
    'Standard message',
    'Standard remedy',
  ],
];

test('the diagnostics of a rejected change are read field by field from the backend reply', () => {
  const items = rejectedDiagnostics(multiplicityRejection);
  expect(items).toHaveLength(2);
  expect(items[0]).toMatchObject({
    severity: 'error',
    code: 'MULTIPLICITY',
    path: '/Ecuc/CanIfInitCfg',
    file: 'Ecuc.arxml',
    objectId: 'canif',
    fieldId: null,
    sourceId: 'source',
  });
  expect(localize(items[0].message)).toContain('allowed 1..1, currently 2');
  expect(localize(items[0].remedy)).toBe('Remove the extra entry');
  expect(items[1]).toMatchObject({ code: 'STANDARD_INPUT', path: '/Ecuc/Missing', objectId: null });
  // Severity arrives JSON-encoded; a warning stays a warning, anything unreadable an error.
  const withSeverity = (severity) =>
    rejectedDiagnostics([
      message('backend.arxml.changes.configuration_diagnostic_context', {
        ...multiplicityRejection[0][0].params,
        severity,
      }),
      'message',
      'remedy',
    ])[0].severity;
  expect(withSeverity('"warning"')).toBe('warning');
  expect(withSeverity('not json')).toBe('error');
});

test('rejection details split severity, code, message, path and file and locate the object', async () => {
  const c = controller({
    rejection: { items: rejectedDiagnostics(multiplicityRejection), detail: 'raw' },
  });
  const view = render(createElement(RejectionDetails, { controller: c }));
  const section = view.getByRole('region', { name: 'Last rejected change' });
  const [first, second] = section.querySelectorAll('.rejection-item');
  const field = (item, label) =>
    Array.from(item.querySelectorAll('dt')).find((term) => term.textContent === label)
      .nextElementSibling.textContent;
  expect(field(first, 'Severity')).toBe('Error');
  expect(field(first, 'Code')).toBe('MULTIPLICITY');
  expect(field(first, 'Message')).toContain('allowed 1..1, currently 2');
  expect(field(first, 'Object path')).toBe('/Ecuc/CanIfInitCfg');
  expect(field(first, 'Source file')).toBe('Ecuc.arxml');
  fireEvent.click(within(first).getByRole('button', { name: translate('action.locate') }));
  await vi.waitFor(() => expect(c.selectObject).toHaveBeenCalledWith('canif'));
  expect(c.guardContext).toHaveBeenCalled();
  // Neither the object nor the file of the second exists in the workspace.
  expect(within(second).queryByRole('button')).toBeNull();
  cleanup();

  // On the current object, locating keeps the rejected draft: no draft guard, no reselection.
  const onCurrent = controller({
    rejection: c.rejection,
    activeObjectId: 'canif',
    objectSelection: ['canif'],
  });
  const again = render(createElement(RejectionDetails, { controller: onCurrent }));
  fireEvent.click(again.getAllByRole('button', { name: translate('action.locate') })[0]);
  await vi.waitFor(() =>
    expect(onCurrent.openDocument).toHaveBeenCalledWith({ kind: 'configuration' }),
  );
  expect(onCurrent.guardContext).not.toHaveBeenCalled();
  expect(onCurrent.selectObject).not.toHaveBeenCalled();
});

test('a rejected change notice is one summary line with a details action', () => {
  const onDetails = vi.fn();
  const notice = { tone: 'error', text: 'too many entries', rejected: true };
  const view = render(createElement(NoticeBanner, { notice, onDetails, onDismiss: vi.fn() }));
  expect(view.getByRole('alert').textContent).toContain('too many entries');
  fireEvent.click(view.getByRole('button', { name: 'View details' }));
  expect(onDetails).toHaveBeenCalled();
  // Without a details target the full notice is kept.
  view.rerender(createElement(NoticeBanner, { notice }));
  expect(view.queryByRole('button', { name: 'View details' })).toBeNull();
});

test('automatic-check caption and summaries share type and spacing while keeping expandable coverage', () => {
  const style = document.createElement('style');
  style.textContent = workbenchStyles();
  document.head.append(style);
  try {
    const c = withCommands({
      ...initialState(),
      ...controller(),
      toolWindow: 'problems',
      problemCount: 0,
    });
    c.projection.validation = ['source-safety', 'schema', 'definition', 'target-generation'].map(
      (scope) => ({
        scope,
        status: 'passed',
        coverage: [{ ruleId: 'witness', supported: true, reason: 'Coverage detail' }],
      }),
    );
    const view = render(createElement(ToolWindows, { controller: c }));
    const strip = view.container.querySelector('.validation-scopes');
    const caption = strip.querySelector(':scope > p');
    const triggers = [...strip.querySelectorAll('.validation-scope-item > .disclosure-trigger')];
    expect(triggers).toHaveLength(4);
    const metrics = (node) => {
      const css = getComputedStyle(node);
      return [
        css.fontSize,
        css.lineHeight,
        css.paddingTop,
        css.paddingBottom,
        css.marginTop,
        css.marginBottom,
      ];
    };
    for (const trigger of triggers) {
      expect(metrics(trigger)).toEqual(metrics(caption));
      expect(trigger.parentElement.classList.contains('disclosure')).toBe(true);
      expect(getComputedStyle(trigger.parentElement).marginTop).toBe('0px');
      expect(trigger.parentElement.textContent).toContain('Coverage detail');
    }
  } finally {
    style.remove();
  }
});

test('Problems drawer header exposes a compact 1-click Validate button that respects busy and unavailable reasons', () => {
  const validateProject = vi.fn();
  const inspectIntegration = vi.fn();
  const base = controller();
  const activeCtrl = withCommands({
    ...initialState(),
    ...base,
    projection: { ...base.projection, validation: [] },
    workspace: { name: 'Demo', dirty: false, integrationCandidate: false, files: [], issues: [] },
    native: true,
    disabled: false,
    toolWindow: 'problems',
    problemCount: 2,
    validateProject,
    inspectIntegration,
  });

  const view = render(createElement(ToolWindows, { controller: activeCtrl }));
  const header = view.container.querySelector('.tool-tabs');
  expect(view.container.querySelector('.tool-content > header')).toBeNull();
  const validateBtn = within(header).getByRole('button', { name: translate('action.validate') });
  expect(validateBtn.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(validateBtn);
  expect(validateProject).toHaveBeenCalledOnce();
  expect(inspectIntegration).not.toHaveBeenCalled();

  // Integration candidates run inspectIntegration via the same validate command
  view.rerender(
    createElement(ToolWindows, {
      controller: withCommands({
        ...activeCtrl,
        workspace: { ...activeCtrl.workspace, integrationCandidate: true },
      }),
    }),
  );
  fireEvent.click(within(header).getByRole('button', { name: translate('action.validate') }));
  expect(inspectIntegration).toHaveBeenCalledOnce();

  // Busy / unavailable disables the button with aria-disabled and blocks clicks
  validateProject.mockClear();
  inspectIntegration.mockClear();
  view.rerender(
    createElement(ToolWindows, {
      controller: withCommands({
        ...activeCtrl,
        disabled: true,
        busy: message('activity.build'),
      }),
    }),
  );
  const busyBtn = within(header).getByRole('button', { name: translate('action.validate') });
  expect(busyBtn.getAttribute('aria-disabled')).toBe('true');
  const reasonId = busyBtn.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId)?.textContent).toContain(translate('activity.build'));
  fireEvent.click(busyBtn);
  expect(validateProject).not.toHaveBeenCalled();

  // Non-Problems drawers do not render the Problems Validate button
  view.rerender(
    createElement(ToolWindows, {
      controller: withCommands({ ...activeCtrl, toolWindow: 'log' }),
    }),
  );
  expect(view.queryByTestId('problems-validate-btn')).toBeNull();
  expect(view.queryByTestId('problems-export-report-btn')).toBeNull();
});

test('Problems drawer header exposes Export validation report popover for HTML, SARIF 2.1.0, and JSON', () => {
  const exportValidationReport = vi.fn().mockResolvedValue(null);
  const base = controller();
  const activeCtrl = withCommands({
    ...initialState(),
    ...base,
    projection: { ...base.projection, validation: [] },
    workspace: { name: 'Demo', dirty: false, integrationCandidate: false, files: [], issues: [] },
    native: true,
    disabled: false,
    toolWindow: 'problems',
    problemCount: 4,
    exportValidationReport,
  });

  const view = render(createElement(ToolWindows, { controller: activeCtrl }));
  const trigger = view.getByTestId('problems-export-report-btn');
  expect(trigger.getAttribute('aria-disabled')).toBeNull();
  expect(document.querySelectorAll('select')).toHaveLength(0);

  // Open popover and verify fail verdict (3 errors + 1 warning in controller fixture)
  fireEvent.click(trigger);
  const popover = view.getByTestId('problems-export-report-popover');
  expect(popover).toBeTruthy();
  expect(view.getByTestId('problems-export-verdict').textContent).toContain('3 Errors');
  expect(document.querySelectorAll('select')).toHaveLength(0);

  // Clicking HTML invokes exportValidationReport('html') and closes popover
  fireEvent.click(view.getByTestId('problems-export-option-html'));
  expect(exportValidationReport).toHaveBeenCalledWith('html');
  expect(view.queryByTestId('problems-export-report-popover')).toBeNull();

  // Reopen and choose SARIF 2.1.0
  fireEvent.click(trigger);
  fireEvent.click(view.getByTestId('problems-export-option-sarif'));
  expect(exportValidationReport).toHaveBeenCalledWith('sarif');

  // Reopen and choose JSON
  fireEvent.click(trigger);
  fireEvent.click(view.getByTestId('problems-export-option-json'));
  expect(exportValidationReport).toHaveBeenCalledWith('json');

  // Clean workspace shows 0 Errors · Gate passed
  view.rerender(
    createElement(ToolWindows, {
      controller: withCommands({
        ...activeCtrl,
        diagnostics: [],
        issues: [],
        integrationIssues: [],
        problemCount: 0,
      }),
    }),
  );
  fireEvent.click(view.getByTestId('problems-export-report-btn'));
  expect(view.getByTestId('problems-export-verdict').textContent).toContain('0 Errors');

  // Busy / disabled marks trigger aria-disabled and blocks popover
  exportValidationReport.mockClear();
  view.rerender(
    createElement(ToolWindows, {
      controller: withCommands({
        ...activeCtrl,
        disabled: true,
        busy: message('activity.validate'),
      }),
    }),
  );
  const busyTrigger = view.getByTestId('problems-export-report-btn');
  expect(busyTrigger.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(busyTrigger);
  expect(view.queryByTestId('problems-export-report-popover')).toBeNull();
  expect(exportValidationReport).not.toHaveBeenCalled();
});

test('resolveSmartFixRoute routes all 9 System & I/O modules to system-io and keeps ECUC-only M4/v0.5.0 modules on honest Locate fallback', () => {
  const systemIoModules = ['EcuM', 'WdgM', 'WdgIf', 'Wdg', 'Gpt', 'IoHwAb', 'Dio', 'Adc', 'Pwm'];
  expect([...SYSTEM_IO_OVERVIEW_MODULES]).toEqual(systemIoModules);

  for (const mod of systemIoModules) {
    const obj = object(`obj-${mod.toLowerCase()}`, `${mod}Config`, mod);
    expect(resolveSmartFixRoute({ module: mod, object: obj, path: obj.path })).toEqual({
      domain: 'system-io',
      labelKey: 'editor.problems.fixInSystemIo',
      focus: { moduleId: mod },
    });
  }

  // Even with populated comm/diag models, modules without dedicated domain-view projections
  // return null so Problems offers direct 1-click Locate to the exact ECUC container/field.
  const populatedComm = {
    channels: [{ id: 'CAN0', name: 'CAN0' }],
    frames: [{ id: 'f1', name: 'Frame1', channelId: 'CAN0', signals: [] }],
  };
  const populatedDiag = {
    available: true,
    dids: [],
    routines: [],
    securityRows: [],
    dem: { available: true, events: [] },
    nvm: { available: true, blocks: [] },
  };
  for (const ecucOnlyMod of ['MemAcc', 'FiM', 'CanTrcv', 'Xcp']) {
    const obj = object(`obj-${ecucOnlyMod.toLowerCase()}`, `${ecucOnlyMod}Config`, ecucOnlyMod);
    expect(
      resolveSmartFixRoute({
        module: ecucOnlyMod,
        object: obj,
        path: obj.path,
        comm: populatedComm,
        diag: populatedDiag,
      }),
    ).toBeNull();
  }
});

test('ProblemsTable dispatches focusSystemIo for System & I/O modules and uses direct Locate for ECUC-only modules', async () => {
  const focusSystemIo = vi.fn();
  const focusDiagnostics = vi.fn();
  const focusCommunication = vi.fn();
  const focusScheduling = vi.fn();
  const c = controller({
    projection: {
      objects: [
        object('wdgm', 'WdgMGeneral', 'WdgM'),
        object('dio', 'DioPortA', 'Dio'),
        object('memacc', 'MemAccArea0', 'MemAcc'),
        object('fim', 'FiMFID0', 'FiM'),
        object('cantrcv', 'CanTrcvCh0', 'CanTrcv'),
        object('xcp', 'XcpConfig', 'Xcp'),
      ],
      fields: [],
      sources: [{ sourceId: 'source', path: 'Ecuc.arxml' }],
    },
    diagnostics: [
      diagnostic('WDGM_ERR', 'error', { objectId: 'wdgm' }),
      diagnostic('DIO_WARN', 'warning', { objectId: 'dio' }),
      diagnostic('MEMACC_ERR', 'error', { objectId: 'memacc' }),
      diagnostic('FIM_ERR', 'error', { objectId: 'fim' }),
      diagnostic('CANTRCV_ERR', 'error', { objectId: 'cantrcv' }),
      diagnostic('XCP_ERR', 'error', { objectId: 'xcp' }),
    ],
    integrationIssues: [],
    focusSystemIo,
    focusDiagnostics,
    focusCommunication,
    focusScheduling,
  });

  const view = render(createElement(ProblemsTable, { controller: c }));

  // System & I/O rows expose View in System & I/O + secondary ECUC tree button
  const wdgmRow = view.container.querySelector('[data-problem-code="WDGM_ERR"]');
  const smartBtn = within(wdgmRow).getByTestId('problem-smart-fix-btn');
  expect(smartBtn.textContent).toBe('View in System & I/O');
  fireEvent.click(smartBtn);
  await vi.waitFor(() => expect(focusSystemIo).toHaveBeenCalledWith({ moduleId: 'WdgM' }));
  expect(c.guardContext).toHaveBeenCalled();

  fireEvent.click(within(wdgmRow).getByTestId('problem-ecuc-tree-btn'));
  await vi.waitFor(() => expect(c.selectObject).toHaveBeenCalledWith('wdgm'));

  // Double-clicking a Dio row also dispatches focusSystemIo
  const dioRow = view.container.querySelector('[data-problem-code="DIO_WARN"]');
  fireEvent.doubleClick(dioRow);
  await vi.waitFor(() => expect(focusSystemIo).toHaveBeenCalledWith({ moduleId: 'Dio' }));

  // ECUC-only modules (MemAcc, FiM, CanTrcv, Xcp) offer direct Locate without bogus domain-tab smart-fix
  for (const [code, id] of [
    ['MEMACC_ERR', 'memacc'],
    ['FIM_ERR', 'fim'],
    ['CANTRCV_ERR', 'cantrcv'],
    ['XCP_ERR', 'xcp'],
  ]) {
    const row = view.container.querySelector(`[data-problem-code="${code}"]`);
    expect(within(row).queryByTestId('problem-smart-fix-btn')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: translate('action.locate') }));
    await vi.waitFor(() => expect(c.selectObject).toHaveBeenCalledWith(id));
  }
  expect(focusDiagnostics).not.toHaveBeenCalled();
  expect(focusCommunication).not.toHaveBeenCalled();

  // Chinese localization renders 在系统与外设中查看
  cleanup();
  previewLanguage('zh-CN');
  const zhView = render(createElement(ProblemsTable, { controller: c }));
  const zhRow = zhView.container.querySelector('[data-problem-code="WDGM_ERR"]');
  expect(within(zhRow).getByTestId('problem-smart-fix-btn').textContent).toBe('在系统与外设中查看');

  // Without focusSystemIo handler, System & I/O rows fall back cleanly to Locate
  cleanup();
  previewLanguage('en');
  const noSysIoCtrl = controller({
    projection: c.projection,
    diagnostics: [diagnostic('WDGM_ERR', 'error', { objectId: 'wdgm' })],
    integrationIssues: [],
  });
  const fallbackView = render(createElement(ProblemsTable, { controller: noSysIoCtrl }));
  const fallbackRow = fallbackView.container.querySelector('[data-problem-code="WDGM_ERR"]');
  expect(within(fallbackRow).queryByTestId('problem-smart-fix-btn')).toBeNull();
  expect(
    within(fallbackRow).getByRole('button', { name: translate('action.locate') }),
  ).toBeTruthy();
});
