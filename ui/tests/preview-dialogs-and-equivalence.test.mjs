// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { PreviewDialogs } from '../src/app/PreviewDialogs';
import { formatChangeImpactValue } from '../src/features/editing/changePreviewFormat';
import {
  areLexemesEquivalent,
  areValueStatesEquivalent,
} from '../src/features/editing/valueEquivalence';
import { ContainerView } from '../src/features/editing/ContainerView';
import { IntegrationPanel } from '../src/features/editing/IntegrationPanel';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { stageFieldLexeme } from '../src/features/views/model';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';
import { workbenchStyles } from './support/workbench-styles.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

function baseController(overrides = {}) {
  return {
    ...initialState(),
    changes: [],
    fieldErrors: {},
    savedValues: null,
    objectSelection: [],
    activeObjectId: null,
    activeFieldId: null,
    busy: null,
    notice: null,
    actionReason: () => '',
    cancelOperation: vi.fn(),
    resolveGuard: vi.fn(),
    cancelChangePreview: vi.fn(),
    applyChanges: vi.fn(),
    applyField: vi.fn(),
    stageChange: vi.fn(),
    discardChanges: vi.fn(),
    setActiveFieldId: vi.fn(),
    selectObject: vi.fn(),
    openDocument: vi.fn(),
    setCommFocus: vi.fn(),
    setProjectPreview: vi.fn(),
    setDbcProjectPreview: vi.fn(),
    confirmProjectPreview: vi.fn(),
    setDbcExportPreview: vi.fn(),
    setDbcExportDirectory: vi.fn(),
    confirmExportDbc: vi.fn(),
    setGenerationPreview: vi.fn(),
    setGenerationPreviewPath: vi.fn(),
    generateEcu: vi.fn(),
    cancelSavePreview: vi.fn(),
    confirmSave: vi.fn(),
    setPreviewPath: vi.fn(),
    setApplicationPreview: vi.fn(),
    initializeApplicationPreviewed: vi.fn(),
    ...overrides,
  };
}

test('formatChangeImpactValue renders human-readable values with zero raw JSON exposure', () => {
  previewLanguage('zh-CN');
  const t = (key, params) => translate(key, params);
  const floatField = {
    fieldId: 'f-period',
    defaultValue: { kind: 'float', lexeme: '0.01' },
  };
  const noDefaultField = {
    fieldId: 'f-plain',
    defaultValue: null,
  };

  expect(
    formatChangeImpactValue(
      JSON.stringify({ state: 'explicit', value: { kind: 'float', lexeme: '0.01' } }),
      floatField,
      t,
    ),
  ).toEqual({ text: '0.01', muted: false });

  expect(formatChangeImpactValue(JSON.stringify({ state: 'absent' }), floatField, t)).toEqual({
    text: '未显式设置（默认 0.01）',
    muted: true,
  });

  expect(formatChangeImpactValue(JSON.stringify({ state: 'absent' }), noDefaultField, t)).toEqual({
    text: '未显式设置',
    muted: true,
  });

  expect(
    formatChangeImpactValue(
      JSON.stringify({
        state: 'explicit',
        rawPath: '/Ecuc/Com/ComConfig/ComSignal_Speed',
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: 'obj-1' },
      }),
      noDefaultField,
      t,
    ),
  ).toMatchObject({
    text: '/Ecuc/Com/ComConfig/ComSignal_Speed (ECUC-CONTAINER-VALUE)',
    muted: false,
  });

  expect(
    formatChangeImpactValue(
      '<ECUC-CONTAINER-VALUE><SHORT-NAME>NewBuf</SHORT-NAME></ECUC-CONTAINER-VALUE>',
      null,
      t,
    ),
  ).toMatchObject({
    text: 'NewBuf (ECUC-CONTAINER-VALUE)',
    muted: false,
  });

  expect(formatChangeImpactValue('', null, t)).toEqual({ text: '—', muted: true });
  expect(formatChangeImpactValue('OldShortName', null, t)).toEqual({
    text: 'OldShortName',
    muted: false,
  });
  // Renaming an instance to valid shortName "null" must keep "null", while serialized null reference shows unset.
  expect(formatChangeImpactValue('null', null, t, { isFieldImpact: false })).toEqual({
    text: 'null',
    muted: false,
  });
  expect(
    formatChangeImpactValue(
      'null',
      { fieldId: 'f-ref', kind: 'reference', defaultValue: null },
      t,
      {
        isFieldImpact: true,
      },
    ),
  ).toEqual({
    text: '未显式设置',
    muted: true,
  });
  expect(
    formatChangeImpactValue(
      JSON.stringify({
        state: 'explicit',
        rawPath: '',
        dest: 'ECUC-CONTAINER-VALUE',
        target: null,
      }),
      { fieldId: 'f-ref', kind: 'reference', defaultValue: null },
      t,
      { isFieldImpact: true },
    ),
  ).toMatchObject({
    text: '空值 (ECUC-CONTAINER-VALUE)',
    muted: true,
  });

  previewLanguage('en');
  expect(formatChangeImpactValue(JSON.stringify({ state: 'absent' }), floatField, t)).toEqual({
    text: 'Not explicitly set (default 0.01)',
    muted: true,
  });
});

test('ChangePreviewDialog hides raw JSON and moves fingerprints/changeId into collapsed disclosure', () => {
  previewLanguage('zh-CN');
  const changeHash = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const inputFp = '111122223333444455556666777788889999aaaabbbbccccddddeeeeffff0000';
  const defFp = 'ffff0000eeee1111dddd2222cccc3333bbbb4444aaaa55559999666688887777';
  const rev = 'rev-abcdef1234567890';

  const c = baseController({
    projection: {
      fields: [
        {
          fieldId: 'f-period',
          objectId: 'o-1',
          definitionId: 'TIMING-EVENT#PERIOD',
          defaultValue: { kind: 'float', lexeme: '0.01' },
        },
        {
          fieldId: 'f-ref',
          objectId: 'o-2',
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfTxPduRef',
          defaultValue: null,
        },
      ],
    },
    preparedChangeSet: { changes: [] },
    changePreview: {
      inputFingerprint: inputFp,
      definitionFingerprint: defFp,
      changeRevision: rev,
      diagnostics: [],
      impacts: [
        {
          changeId: changeHash,
          sourceId: 's-1',
          objectId: 'o-1',
          fieldId: 'f-period',
          path: '/Application/BodyControl/InternalBehavior/TimingEvent_Main',
          before: JSON.stringify({ state: 'absent' }),
          after: JSON.stringify({ state: 'explicit', value: { kind: 'float', lexeme: '0.02' } }),
          incoming: false,
        },
        {
          changeId: changeHash,
          sourceId: 's-1',
          objectId: 'o-2',
          fieldId: 'f-ref',
          path: '/Ecuc/CanIf/CanIfInitCfg/TxPdu_0',
          before: '/Old/Path',
          after: '/New/Path',
          incoming: true,
        },
      ],
    },
  });

  const view = render(React.createElement(PreviewDialogs, { controller: c }));
  const dialog = view.getByRole('dialog');
  const table = dialog.querySelector('table.change-preview-table');
  expect(table).not.toBeNull();

  // Table displays human-readable values with zero raw JSON or 64-char hashes.
  expect(table.textContent).toContain('未显式设置（默认 0.01）');
  expect(table.textContent).toContain('0.02');
  expect(table.textContent).not.toContain('"state"');
  expect(table.textContent).not.toContain('"lexeme"');
  expect(table.textContent).not.toContain(changeHash);

  // Impact badges carry nowrap badge class.
  const badges = [...table.querySelectorAll('.change-impact-badge')];
  expect(badges.map((node) => node.textContent)).toEqual(['直接修改', '随引用更新']);

  // Technical fingerprints disclosure is collapsed by default.
  const fpBox = within(dialog).getByTestId('change-preview-fingerprints');
  const trigger = within(fpBox).getByRole('button', {
    name: translate('workflow.batch.technicalFingerprints'),
  });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  const panel = document.getElementById(trigger.getAttribute('aria-controls'));
  expect(panel.getAttribute('data-open')).toBe('false');
  expect(panel.getAttribute('aria-hidden')).toBe('true');
  expect(panel.hasAttribute('inert')).toBe(true);

  // Expanding reveals inputFingerprint, definitionFingerprint, changeRevision, and changeId.
  fireEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(panel.getAttribute('data-open')).toBe('true');
  expect(panel.getAttribute('aria-hidden')).toBeNull();
  expect(panel.hasAttribute('inert')).toBe(false);
  expect(panel.querySelector(`[title="${inputFp}"]`)).not.toBeNull();
  expect(panel.querySelector(`[title="${defFp}"]`)).not.toBeNull();
  expect(panel.querySelector(`[title="${rev}"]`)).not.toBeNull();
  expect(panel.querySelector(`[title="${changeHash}"]`)).not.toBeNull();
});

test('ProjectPreview uses full-width banner, single-row snapshot header, and readable extension list without JSON.stringify', () => {
  previewLanguage('zh-CN');
  const c = baseController({
    projectPreviewKind: 'create',
    projectPreview: {
      name: 'DemoEcu',
      directory: '/workspace/demo-ecu',
      files: [
        { path: 'extract.arxml', contents: '<AUTOSAR></AUTOSAR>' },
        { path: 'project.autra', contents: '{"name":"DemoEcu"}' },
      ],
      acceptedExtensionDefinitions: [
        {
          catalogId: 'vendor.can.ext',
          release: 'R24-11',
          version: '1.2.0',
          sha256: 'deadbeef0123456789abcdef0123456789abcdef0123456789abcdef01234567',
        },
      ],
    },
  });

  const view = render(React.createElement(PreviewDialogs, { controller: c }));
  const dialog = view.getByRole('dialog');
  expect(dialog.classList.contains('preview-split-dialog')).toBe(true);
  expect(dialog.querySelector('.preview-banner')).not.toBeNull();

  // Single-row snapshot header contains both filename and Copy full content button.
  const snapshotHeader = dialog.querySelector('.text-snapshot .snapshot-header');
  expect(snapshotHeader).not.toBeNull();
  expect(snapshotHeader.querySelector('.snapshot-title').textContent).toBe('extract.arxml');
  expect(
    within(snapshotHeader).getByRole('button', { name: translate('editor.codeViewer.copyFull') }),
  ).toBeTruthy();

  // Accepted extensions render cleanly in a collapsed Disclosure, never raw JSON.stringify.
  const extTrigger = within(dialog).getByRole('button', {
    name: translate('workflow.project.extensionCount', { count: 1 }),
  });
  expect(extTrigger.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(extTrigger);
  const extPanel = document.getElementById(extTrigger.getAttribute('aria-controls'));
  expect(extPanel.textContent).toContain('vendor.can.ext');
  expect(extPanel.textContent).toContain('1.2.0');
  expect(extPanel.textContent).not.toContain('"catalogId"');
  expect(extPanel.querySelector('pre')).toBeNull();
});

test('areLexemesEquivalent and areValueStatesEquivalent handle numeric equivalence without breaking validation or explicit/absent states', () => {
  // Floats (including BigInt extreme scientific exponents)
  expect(areLexemesEquivalent('float', '0.01', '0.010')).toBe(true);
  expect(areLexemesEquivalent('float', '0.01', '1e-2')).toBe(true);
  expect(areLexemesEquivalent('float', '0.01', '+0.0100')).toBe(true);
  expect(areLexemesEquivalent('float', '1', '1.000')).toBe(true);
  expect(areLexemesEquivalent('float', '0', '-0.0')).toBe(true);
  expect(areLexemesEquivalent('float', '0.1e-9007199254740991', '0.01e-9007199254740991')).toBe(
    false,
  );
  expect(areLexemesEquivalent('float', '0.1e-9007199254740991', '1e-9007199254740992')).toBe(true);
  expect(areLexemesEquivalent('float', '0.01', '0.020')).toBe(false);
  expect(areLexemesEquivalent('float', '0.01', '')).toBe(false);
  expect(areLexemesEquivalent('float', '0.01', 'NaN')).toBe(false);
  expect(areLexemesEquivalent('float', '0.01', '10 ms')).toBe(false);

  // Integers: same radix is equivalent; cross-radix (e.g. 0x0 -> 0) MUST stay distinct
  expect(areLexemesEquivalent('integer', '0x0', '0')).toBe(false);
  expect(areLexemesEquivalent('integer', '256', '0x100')).toBe(false);
  expect(areLexemesEquivalent('integer', '0xF190', '61840')).toBe(false);
  expect(areLexemesEquivalent('integer', '0x100', '0X0100')).toBe(true);
  expect(areLexemesEquivalent('integer', '8', '08')).toBe(true);
  expect(areLexemesEquivalent('integer', '0', '-0')).toBe(true);
  expect(areLexemesEquivalent('integer', '0xFFFFFFFFFFFFFFFF', '0xffffffffffffffff')).toBe(true);
  expect(areLexemesEquivalent('integer', '256', '0x101')).toBe(false);
  expect(areLexemesEquivalent('integer', '256', 'invalid')).toBe(false);
  expect(areLexemesEquivalent('integer', '256', '')).toBe(false);

  // Explicit vs Absent must remain distinct
  expect(
    areValueStatesEquivalent(
      'float',
      { state: 'absent' },
      { state: 'explicit', value: { kind: 'float', lexeme: '0.01' } },
    ),
  ).toBe(false);
  expect(
    areValueStatesEquivalent(
      'float',
      { state: 'explicit', value: { kind: 'float', lexeme: '0.01' } },
      { state: 'absent' },
    ),
  ).toBe(false);
  expect(
    areValueStatesEquivalent(
      'float',
      { state: 'explicit', value: { kind: 'float', lexeme: '0.01' } },
      { state: 'explicit', value: { kind: 'float', lexeme: '0.010' } },
    ),
  ).toBe(true);
});

test('SchedulingView editing equivalent period (10 ms vs 0.01) discards instead of creating a fake dirty change', () => {
  previewLanguage('zh-CN');
  const periodField = {
    fieldId: 'f-app-period',
    objectId: 'ev-app',
    definitionId: 'TIMING-EVENT#PERIOD',
    elementKind: 'PERIOD',
    kind: 'float',
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'float', lexeme: '0.01' } },
    defaultValue: null,
    defaultOrigin: null,
    minimum: null,
    maximum: null,
    unit: 's',
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    enumeration: [],
    reference: null,
    description: null,
    linkedEdit: {
      kind: 'application-com-period',
      groupId: 'g',
      operation: 'set-value',
      locations: [],
    },
  };
  const c = baseController({
    projection: {
      objects: [
        {
          objectId: 'ev-app',
          parentId: null,
          sourceId: 's1',
          kind: 'TIMING-EVENT',
          shortName: 'AppTimingEvent',
          path: '/Application/Behavior/AppTimingEvent',
          definitionId: 'TIMING-EVENT',
          writable: true,
          reason: null,
        },
      ],
      fields: [periodField],
      references: [],
      diagnostics: [],
      referenceCandidates: [],
      instanceDefinitions: [],
    },
    integrationInspection: {
      profile: 'singlecore-ecu-v1',
      diagnostics: [],
      description: {
        sources: [],
        schedule: {
          task: '/Ecuc/Os/Task_Ecu',
          taskPriority: 10,
          entities: [
            {
              application: true,
              periodMs: 10,
              alarm: '/Ecuc/Os/Alarm_App',
              symbol: 'App_Main',
            },
          ],
        },
        signals: [],
        composition: { components: [], networkEndpoints: [] },
      },
    },
  });

  const view = render(React.createElement(SchedulingView, { controller: c }));
  const input = view.container.querySelector('[data-field-id="f-app-period"]');
  expect(input).not.toBeNull();
  expect(input.value).toBe('10');

  // Entering 10.0 ms produces "0.010", which is numerically equivalent to committed "0.01": must NOT stage.
  fireEvent.change(input, { target: { value: '10.0' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-app-period');

  // Entering 20 ms produces "0.020", a real change: must stage.
  fireEvent.change(input, { target: { value: '20' } });
  const staged = {
    op: 'set-value',
    changeId: 'f-app-period',
    field: { kind: 'existing', fieldId: 'f-app-period' },
    expected: periodField.current,
    value: { state: 'explicit', value: { kind: 'float', lexeme: '0.020' } },
  };
  expect(c.stageChange).toHaveBeenCalledWith(staged);

  // Reverting from staged 20 ms back to 10 ms discards instead of staging "0.010".
  c.stageChange.mockClear();
  c.discardChanges.mockClear();
  view.rerender(
    React.createElement(SchedulingView, {
      controller: withCommands({ ...c, changes: [staged] }),
    }),
  );
  const stagedInput = view.container.querySelector('[data-field-id="f-app-period"]');
  expect(stagedInput.value).toBe('20');
  fireEvent.change(stagedInput, { target: { value: '10' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-app-period');
});

test('all split preview dialogs (DBC export, generation, save, application) use unified header and split layout', () => {
  previewLanguage('zh-CN');

  // 1. DBC export preview
  const dbcView = render(
    React.createElement(PreviewDialogs, {
      controller: baseController({
        dbcExportDirectory: '/tmp/dbc',
        dbcExportPreview: {
          channels: [
            {
              channelName: 'CAN0',
              suggestedFileName: 'can0.dbc',
              fdEnabled: true,
              frameCount: 2,
              signalCount: 4,
              nominalBitrate: 500000,
              contents: 'VERSION ""\nBO_ 256 Frame: 8 ECU\n',
            },
          ],
        },
      }),
    }),
  );
  const dbcDialog = dbcView.getByRole('dialog');
  expect(dbcDialog.classList.contains('preview-split-dialog')).toBe(true);
  expect(dbcDialog.querySelector('.snapshot-header .snapshot-title').textContent).toBe('can0.dbc');
  cleanup();

  // 2. Generation preview
  const genView = render(
    React.createElement(PreviewDialogs, {
      controller: baseController({
        buildTarget: 'linux-x64-controlled-v1',
        generationKind: 'ecu',
        generationPreviewPath: 'src/Rte.c',
        generationPreview: {
          outputDirectory: '/tmp/out',
          revision: 'rev-1',
          files: [
            {
              path: 'src/Rte.c',
              status: 'modified',
              owner: 'generated',
              producerId: 'rte-emitter',
              snapshotOf: null,
              before: '/* old */',
              after: '/* new */',
            },
          ],
        },
      }),
    }),
  );
  const genDialog = genView.getByRole('dialog');
  expect(genDialog.classList.contains('preview-split-dialog')).toBe(true);
  expect(genDialog.querySelector('.preview-banner')).not.toBeNull();
  expect(genDialog.querySelector('.preview-file-meta-path').textContent).toBe('src/Rte.c');
  expect(genDialog.querySelector('[data-testid="generation-preview-viewer"]')).not.toBeNull();
  expect(genDialog.querySelector('[data-testid="gen-diff-view"]')).not.toBeNull();
  cleanup();

  // 3. Save preview
  const saveView = render(
    React.createElement(PreviewDialogs, {
      controller: baseController({
        previewPath: 'ecuc.arxml',
        savePreview: {
          revision: 'rev-save',
          files: [{ path: 'ecuc.arxml', changed: true, before: '<A>1</A>', after: '<A>2</A>' }],
        },
      }),
    }),
  );
  const saveDialog = saveView.getByRole('dialog');
  expect(saveDialog.classList.contains('preview-split-dialog')).toBe(true);
  expect(saveDialog.querySelector('.preview-banner')).not.toBeNull();
  expect(saveDialog.querySelector('.git-diff-layout')).not.toBeNull();
  cleanup();

  // 4. Application initialization preview
  const appView = render(
    React.createElement(PreviewDialogs, {
      controller: baseController({
        applicationPreview: {
          revision: 'rev-app',
          slots: [
            {
              producerSlot: 'app',
              componentPath: '/App/Main',
              sourcePaths: ['app/Main.c'],
              generatedHeaders: ['include/Rte_Main.h'],
              entrySymbols: ['Main_Periodic'],
            },
          ],
          files: [{ path: 'app/Main.c', contents: 'void Main_Periodic(void) {}\n' }],
          manifestBefore: '{}',
          manifestAfter: '{"files":["app/Main.c"]}',
        },
      }),
    }),
  );
  const appDialog = appView.getByRole('dialog');
  expect(appDialog.classList.contains('preview-split-dialog')).toBe(true);
  expect(appDialog.querySelector('.preview-slots-panel')).not.toBeNull();
  expect(appDialog.querySelector('.preview-layout .snapshot-title').textContent).toBe('app/Main.c');
});

test('stageFieldLexeme preserves cross-radix fixes (0x0 -> 0) while discarding same-radix equivalents', () => {
  const c = baseController();
  const canIndexField = {
    fieldId: 'f-can-index',
    kind: 'integer',
    writable: true,
    current: { state: 'explicit', value: { kind: 'integer', lexeme: '0x0' } },
  };
  // Changing hex 0x0 to decimal 0 must stage a real draft so decimal-only backend params can be fixed.
  stageFieldLexeme(c, canIndexField, '0');
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-can-index',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
    }),
  );

  // Same-radix hex equivalent 0X00 discards instead of staging.
  c.stageChange.mockClear();
  stageFieldLexeme(c, canIndexField, '0X00');
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-can-index');

  // Same-radix decimal equivalent 08 vs 8 discards; real and invalid edits stage.
  const bitSizeField = {
    fieldId: 'f-bit-size',
    kind: 'integer',
    writable: true,
    current: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
  };
  stageFieldLexeme(c, bitSizeField, '08');
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-bit-size');

  stageFieldLexeme(c, bitSizeField, '16');
  expect(c.stageChange).toHaveBeenCalledTimes(1);

  stageFieldLexeme(c, bitSizeField, 'not-a-number');
  expect(c.stageChange).toHaveBeenCalledTimes(2);
});

test('ChangePreviewDialog recovers newly created field name from preparedChangeSet when impact.fieldId is null', () => {
  previewLanguage('zh-CN');
  const newFieldChangeId = 'change-new-pdu-length';
  const defId = '/AUTOSAR/EcucDefs/EcuC/EcucPduCollection/Pdu/PduLength';
  const c = baseController({
    projection: { fields: [] },
    preparedChangeSet: {
      workspaceEpoch: 'e1',
      inputFingerprint: 'in',
      definitionFingerprint: 'def',
      changes: [
        {
          op: 'set-value',
          changeId: newFieldChangeId,
          field: {
            kind: 'new',
            object: { kind: 'created', changeId: 'change-new-pdu' },
            definitionId: defId,
            entryKey: 'entry-1',
          },
          expected: { state: 'absent' },
          value: { state: 'explicit', value: { kind: 'integer', lexeme: '4' } },
        },
      ],
    },
    changePreview: {
      inputFingerprint: '1111222233334444',
      definitionFingerprint: '5555666677778888',
      changeRevision: 'rev-new-field',
      diagnostics: [],
      impacts: [
        {
          changeId: newFieldChangeId,
          sourceId: 's-1',
          objectId: null,
          fieldId: null,
          path: '/Ecuc/EcuC/EcucPduCollection/NewPdu',
          before: JSON.stringify({ state: 'absent' }),
          after: JSON.stringify({ state: 'explicit', value: { kind: 'integer', lexeme: '4' } }),
          incoming: false,
        },
      ],
    },
  });

  const view = render(React.createElement(PreviewDialogs, { controller: c }));
  const dialog = view.getByRole('dialog');
  const fieldNode = dialog.querySelector('.change-impact-field');
  expect(fieldNode).not.toBeNull();
  expect(fieldNode.textContent).toBe('PduLength');
  expect(fieldNode.getAttribute('title')).toBe(defId);
  expect(dialog.querySelector('table.change-preview-table').textContent).toContain('4');

  // Fingerprints disclosure also includes the recovered field name.
  const trigger = within(dialog).getByRole('button', {
    name: translate('workflow.batch.technicalFingerprints'),
  });
  fireEvent.click(trigger);
  const panel = document.getElementById(trigger.getAttribute('aria-controls'));
  expect(panel.textContent).toContain('/Ecuc/EcuC/EcucPduCollection/NewPdu · PduLength');
});

test('ContainerView ignores equivalent float lexeme without snapping mid-typing', () => {
  previewLanguage('zh-CN');
  const floatField = {
    fieldId: 'f-float',
    objectId: 'obj-1',
    definitionId: '/AUTOSAR/EcucDefs/Com/ComTxModeTimePeriod',
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
    kind: 'float',
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'float', lexeme: '0.01' } },
    defaultValue: { kind: 'float', lexeme: '0.01' },
    defaultOrigin: null,
    minimum: null,
    maximum: null,
    unit: 's',
    lowerMultiplicity: 0,
    upperMultiplicity: 1,
    enumeration: [],
    reference: null,
    description: null,
    linkedEdit: null,
  };
  const c = baseController({
    activeObjectId: 'obj-1',
    objectSelection: ['obj-1'],
    projection: {
      objects: [
        {
          objectId: 'obj-1',
          parentId: null,
          sourceId: 's1',
          kind: 'ECUC-CONTAINER-VALUE',
          shortName: 'ComTxMode',
          path: '/Ecuc/Com/ComTxMode',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComTxMode',
          writable: true,
          reason: null,
        },
      ],
      fields: [floatField],
      references: [],
      diagnostics: [],
      referenceCandidates: [],
      instanceDefinitions: [],
    },
  });

  const view = render(React.createElement(ContainerView, { controller: c }));
  const input = view.container.querySelector('[data-field-id="f-float"]');
  expect(input.value).toBe('0.01');

  // Typing "0.010" does not trigger dirty stageChange, yet preserves input text while focused.
  fireEvent.change(input, { target: { value: '0.010' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-float');
  expect(input.value).toBe('0.010');

  // Continuing to "0.0105" stages the real non-equivalent change.
  fireEvent.change(input, { target: { value: '0.0105' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-float',
      value: { state: 'explicit', value: { kind: 'float', lexeme: '0.0105' } },
    }),
  );

  // Pressing Escape while holding an equivalent draft reverts immediately without staging.
  fireEvent.change(input, { target: { value: '0.010' } });
  expect(input.value).toBe('0.010');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(input.value).toBe('0.01');

  // Returning to "0.010" and blurring displays canonical "0.01" with zero staged change.
  fireEvent.change(input, { target: { value: '0.010' } });
  expect(input.value).toBe('0.010');
  fireEvent.blur(input);
  expect(input.value).toBe('0.01');
});

test('ContainerView stages cross-radix integer edit 0x0 -> 0 so decimal-only parameters can be fixed', () => {
  previewLanguage('zh-CN');
  const canIndexField = {
    fieldId: 'f-can-index',
    objectId: 'obj-can',
    definitionId: '/AUTOSAR/EcucDefs/Can/CanIndex',
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
    kind: 'integer',
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'integer', lexeme: '0x0' } },
    defaultValue: null,
    defaultOrigin: null,
    minimum: '0',
    maximum: '255',
    unit: null,
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    enumeration: [],
    reference: null,
    description: null,
    linkedEdit: null,
  };
  const c = baseController({
    activeObjectId: 'obj-can',
    objectSelection: ['obj-can'],
    projection: {
      objects: [
        {
          objectId: 'obj-can',
          parentId: null,
          sourceId: 's1',
          kind: 'ECUC-CONTAINER-VALUE',
          shortName: 'CanGeneral',
          path: '/Ecuc/Can/CanGeneral',
          definitionId: '/AUTOSAR/EcucDefs/Can/CanGeneral',
          writable: true,
          reason: null,
        },
      ],
      fields: [canIndexField],
      references: [],
      diagnostics: [],
      referenceCandidates: [],
      instanceDefinitions: [],
    },
  });

  const view = render(React.createElement(ContainerView, { controller: c }));
  const input = view.container.querySelector('[data-field-id="f-can-index"]');
  expect(input.value).toBe('0x0');

  fireEvent.change(input, { target: { value: '0' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-can-index',
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
    }),
  );
});

test('DiagnosticsView preserves intermediate float text like "1." without snapping before "1.5"', () => {
  previewLanguage('zh-CN');
  const ncrField = {
    fieldId: 'f-ncr',
    objectId: 'o-cantp',
    definitionId: '/AUTOSAR/EcucDefs/CanTp/CanTpNcr',
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
    kind: 'float',
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'float', lexeme: '1' } },
    defaultValue: null,
    defaultOrigin: null,
    minimum: null,
    maximum: null,
    unit: 's',
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    enumeration: [],
    reference: null,
    description: null,
    linkedEdit: null,
  };
  const c = baseController({
    projection: {
      objects: [
        {
          objectId: 'o-cantp',
          parentId: null,
          sourceId: 's1',
          kind: 'ECUC-CONTAINER-VALUE',
          shortName: 'CanTpRxNSdu',
          path: '/Ecuc/CanTp/CanTpConfig/CanTpChannel/CanTpRxNSdu',
          definitionId: '/AUTOSAR/EcucDefs/CanTp/CanTpConfig/CanTpChannel/CanTpRxNSdu',
          writable: true,
          reason: null,
        },
      ],
      fields: [ncrField],
      references: [],
      diagnostics: [],
      referenceCandidates: [],
      instanceDefinitions: [],
    },
    integrationInspection: {
      profile: 'singlecore-ecu-v1',
      diagnostics: [],
      description: {
        sources: [],
        diagnosticTransport: {
          rxId: 0x7e0,
          txId: 0x7e8,
          nCrMs: 1000,
          stMinMs: 0,
          blockSize: 8,
        },
        diagnostic: null,
        signals: [],
        composition: { components: [], networkEndpoints: [] },
      },
    },
  });

  const view = render(React.createElement(DiagnosticsView, { controller: c }));
  const input = view.container.querySelector('[data-field-id="f-ncr"]');
  expect(input).not.toBeNull();
  expect(input.value).toBe('1');

  // Typing "1." must NOT stage a dirty change, yet keeps "1." in the input so "1.5" can be typed.
  fireEvent.change(input, { target: { value: '1.' } });
  expect(c.stageChange).not.toHaveBeenCalled();
  expect(c.discardChanges).toHaveBeenCalledWith('f-ncr');
  expect(input.value).toBe('1.');

  fireEvent.change(input, { target: { value: '1.5' } });
  expect(c.stageChange).toHaveBeenCalledWith(
    expect.objectContaining({
      op: 'set-value',
      changeId: 'f-ncr',
      value: { state: 'explicit', value: { kind: 'float', lexeme: '1.5' } },
    }),
  );

  // Pressing Escape while holding equivalent "1." immediately reverts to "1".
  fireEvent.change(input, { target: { value: '1.' } });
  expect(input.value).toBe('1.');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(input.value).toBe('1');

  // Blurring while holding equivalent "1." restores committed display "1".
  fireEvent.change(input, { target: { value: '1.' } });
  expect(input.value).toBe('1.');
  fireEvent.blur(input);
  expect(input.value).toBe('1');
});

test('IntegrationPanel accepts equivalent hex/decimal CAN IDs, keeps decimal-only signal settings strict, and groups per-signal cards', () => {
  previewLanguage('zh-CN');
  const setIntegrationIds = vi.fn();
  const setIntegrationUnapplied = vi.fn();
  const c = baseController({
    workspace: { name: 'Demo', dirty: false },
    native: true,
    integrationIds: { '/App/Rx': '0x100', '/App/Tx': '0x101' },
    integrationPeriod: '10',
    signalDrafts: {},
    connectionDrafts: [],
    integrationIssues: [],
    integrationNotice: null,
    integrationInspection: {
      profile: 'singlecore-ecu-v1',
      diagnostics: [],
      description: {
        sources: [
          {
            logicalPath: 'arxml/application.arxml',
            rawSha256: 'a'.repeat(64),
            roles: ['application'],
          },
        ],
        schedule: { entities: [{ application: true, periodMs: 10 }] },
        signals: [
          {
            port: '/App/Rx',
            canId: 256,
            receive: true,
            extended: false,
            fd: false,
            acceptsFd: false,
            bitLength: 8,
            startBit: 0,
            bigEndian: false,
            dlc: 8,
            pduLength: 8,
          },
          {
            port: '/App/Tx',
            canId: 257,
            receive: false,
            extended: false,
            fd: true,
            acceptsFd: false,
            bitLength: 16,
            startBit: 0,
            bigEndian: true,
            dlc: 8,
            pduLength: 8,
          },
        ],
        diagnostic: {
          requestCanId: 1792,
          requestExtended: false,
          responseCanId: 1800,
          responseExtended: false,
          did: 0xf190,
        },
      },
      connections: [
        {
          object: '/Ecuc/CanTp/CanTpConfig/CanTpChannel0/CanTpRxNSdu0',
          definition: 'frameFormat',
          current: 'CANTP_STANDARD',
          options: ['CANTP_STANDARD', 'CANTP_CANFD_FUNCTIONAL'],
        },
      ],
    },
    setIntegrationIds,
    setIntegrationPeriod: vi.fn(),
    setIntegrationPreview: vi.fn(),
    setIntegrationUnapplied,
    setSignalDrafts: vi.fn(),
    inspectIntegration: vi.fn(),
    reopenIntegration: vi.fn(),
    applyIntegration: vi.fn(),
    previewIntegrationSave: vi.fn(),
    restoreIntegrationDraft: vi.fn(),
  });

  const view = render(React.createElement(IntegrationPanel, { controller: c }));

  // Zero native <select> elements anywhere in IntegrationPanel.
  expect(view.container.querySelectorAll('select')).toHaveLength(0);

  // Source roles table keeps source + detected roles and removes the raw SHA-256 column.
  const headers = [...view.container.querySelectorAll('th')].map((th) => th.textContent.trim());
  expect(headers).toEqual([
    translate('shell.integration.source'),
    translate('shell.integration.actualRoles'),
  ]);
  expect(view.container.textContent).not.toContain('aaaa');

  // Diagnostic summary formats request/response CAN IDs in hex (0x700 / 0x708), not decimal 1792 / 1800.
  const diagSummary = view.container.querySelector('.integration-diagnostic-summary');
  expect(diagSummary?.textContent).toContain('0x700');
  expect(diagSummary?.textContent).toContain('0x708');
  expect(diagSummary?.textContent).toContain('0xF190');
  expect(diagSummary?.textContent).not.toContain('1792');
  expect(diagSummary?.textContent).not.toContain('1800');

  // Each signal is grouped into its own card with direction badge, short name, full path tooltip, and concise field labels.
  const rxCard = view.getByRole('region', { name: '/App/Rx' });
  const txCard = view.getByRole('region', { name: '/App/Tx' });
  expect(rxCard.querySelector('.dir-badge.rx')?.textContent).toBe('RX');
  expect(txCard.querySelector('.dir-badge.tx')?.textContent).toBe('TX');
  expect(rxCard.querySelector('.integration-signal-name')?.textContent).toBe('Rx');
  expect(rxCard.querySelector('.integration-signal-path')?.getAttribute('title')).toBe('/App/Rx');
  expect(rxCard.querySelectorAll('.integration-field-title')).toHaveLength(9);
  expect(txCard.querySelectorAll('.integration-field-title')).toHaveLength(8);
  for (const title of rxCard.querySelectorAll('.integration-field-title')) {
    expect(title.textContent).not.toContain('/App/Rx');
  }

  // Connections use two-tier primary title + single-line ellipsized ARXML sub-label with full title.
  const connToggle = view.getByRole('button', { name: translate('shell.integration.connections') });
  fireEvent.click(connToggle);
  const connSub = view.container.querySelector(
    '.integration-connection-fields .integration-field-sub',
  );
  expect(connSub?.textContent).toBe('/Ecuc/CanTp/CanTpConfig/CanTpChannel0/CanTpRxNSdu0');
  expect(connSub?.getAttribute('title')).toBe('/Ecuc/CanTp/CanTpConfig/CanTpChannel0/CanTpRxNSdu0');

  const canIdInput = within(rxCard).getByRole('textbox', {
    name: translate('shell.integration.receiveId'),
  });

  // Hex "0x0100" and decimal "256" / "0256" are accepted by canIdInRange and equal 256: not dirty.
  fireEvent.change(canIdInput, { target: { value: '0x0100' } });
  expect(setIntegrationUnapplied).toHaveBeenLastCalledWith(false);
  fireEvent.change(canIdInput, { target: { value: '256' } });
  expect(setIntegrationUnapplied).toHaveBeenLastCalledWith(false);
  fireEvent.change(canIdInput, { target: { value: '0256' } });
  expect(setIntegrationUnapplied).toHaveBeenLastCalledWith(false);

  // Distinct CAN ID or malformed text marks dirty.
  fireEvent.change(canIdInput, { target: { value: '0x102' } });
  expect(setIntegrationUnapplied).toHaveBeenLastCalledWith(true);
  fireEvent.change(canIdInput, { target: { value: '0xZZ' } });
  expect(setIntegrationUnapplied).toHaveBeenLastCalledWith(true);

  // Signal numeric setting (bitLength) stays decimal-only: "0x8" marks dirty, "08" stays clean and normalizes on Escape/blur.
  const bitLengthInput = within(rxCard).getByRole('textbox', {
    name: translate('shell.integration.bitLength'),
  });
  expect(bitLengthInput.value).toBe('8');
  fireEvent.change(bitLengthInput, { target: { value: '0x8' } });
  expect(setIntegrationUnapplied).toHaveBeenLastCalledWith(true);

  fireEvent.change(bitLengthInput, { target: { value: '08' } });
  expect(setIntegrationUnapplied).toHaveBeenLastCalledWith(false);
  expect(bitLengthInput.value).toBe('08');

  fireEvent.keyDown(bitLengthInput, { key: 'Escape' });
  expect(bitLengthInput.value).toBe('8');

  fireEvent.change(bitLengthInput, { target: { value: '08' } });
  expect(bitLengthInput.value).toBe('08');
  fireEvent.blur(bitLengthInput);
  expect(bitLengthInput.value).toBe('8');

  // CSS invariants: no overflow-wrap: anywhere on integration/descriptor labels; bottom-aligned fields;
  // signal names ellipsis-truncate safely while field titles never truncate.
  const css = workbenchStyles();
  expect(css).not.toMatch(/\.integration-fields\s+label\s*\{[^}]*overflow-wrap:\s*anywhere/s);
  expect(css).not.toMatch(/\.descriptor-field\s*>\s*label\s*\{[^}]*overflow-wrap:\s*anywhere/s);
  expect(css).toMatch(/\.integration-fields\s*\{[^}]*align-items:\s*end;/s);
  expect(css).toMatch(/\.form-fields\s*\{[^}]*align-items:\s*end;/s);
  const signalNameRule = css.match(/\.integration-signal-name\s*\{[^}]*\}/)?.[0] ?? '';
  expect(signalNameRule).toContain('min-width: 0');
  expect(signalNameRule).toContain('text-overflow: ellipsis');
  expect(signalNameRule).not.toContain('flex-shrink: 0');
  const fieldTitleRule = css.match(/\.integration-field-title\s*\{[^}]*\}/)?.[0] ?? '';
  expect(fieldTitleRule).not.toContain('text-overflow: ellipsis');
  expect(fieldTitleRule).not.toContain('white-space: nowrap');
  expect(fieldTitleRule).not.toContain('overflow-wrap: anywhere');
});

test('VirtualCodeViewer and SourceDocument CSS provide bounded virtual scroll viewport without 40k pre paging', () => {
  const css = workbenchStyles();
  const viewportBlock = css.match(/\.vcv-viewport\s*\{[^}]*\}/)?.[0] ?? '';
  expect(viewportBlock).toContain('overflow: auto');
  expect(viewportBlock).toContain('flex: 1');
  expect(viewportBlock).toContain('min-height: 0');
  const sourceDocBlock = css.match(/\.source-document\s*\{[^}]*\}/)?.[0] ?? '';
  expect(sourceDocBlock).toContain('display: flex');
  expect(sourceDocBlock).toContain('height: 100%');
});
