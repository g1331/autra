// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, useState } from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { THEME_PRESET_IDS, contrastRatio, resolveThemePalette } from '../src/app/theme';
import { previewLanguage, translate } from '../src/i18n';
import { ContainerView } from '../src/features/editing/ContainerView';
import { ObjectInspector } from '../src/features/editing/ObjectEditor';
import {
  annotateReferenceCandidates,
  classifyReferenceState,
  extractObjectPeekSummary,
  filterReferenceCandidates,
  referenceCandidateKey,
} from '../src/features/editing/referenceLookup';
import { fieldState } from '../src/features/project/projectGroups';
import { parseStylesheetRules, resolveCascade } from './support/css-cascade.mjs';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

const SRC = join(import.meta.dirname, '../src');
const readCss = (rel) => readFileSync(join(SRC, rel), 'utf8');

beforeEach(() => previewLanguage('zh-CN'));
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  previewLanguage('system');
});

function makeObject(objectId, extra = {}) {
  return {
    objectId,
    parentId: null,
    kind: 'ECUC-CONTAINER-VALUE',
    shortName: objectId,
    definitionId: `/AUTOSAR/EcucDefs/CanIf/${objectId}`,
    path: `/Configuration/CanIf/${objectId}`,
    sourceId: 'src-rw',
    writable: true,
    reason: null,
    lock: null,
    ...extra,
  };
}

function makeField(fieldId, extra = {}) {
  return {
    fieldId,
    objectId: 'obj-main',
    definitionId: `/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/${fieldId}`,
    description: null,
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
    kind: 'integer',
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    unit: null,
    minimum: null,
    maximum: null,
    enumeration: [],
    defaultValue: null,
    defaultOrigin: null,
    referenceDestinations: [],
    writable: true,
    reason: null,
    current: { state: 'explicit', value: { kind: 'integer', lexeme: '10' } },
    reference: null,
    linkedEdit: null,
    provenance: { kind: 'userExplicit' },
    lock: null,
    ...extra,
  };
}

function makeRefField(fieldId, extra = {}) {
  return makeField(fieldId, {
    elementKind: 'ECUC-REFERENCE-VALUE',
    kind: 'reference',
    current: { state: 'absent' },
    reference: { state: 'absent' },
    referenceDestinations: ['ECUC-CONTAINER-VALUE'],
    ...extra,
  });
}

function makeCandidate(targetId, shortName, path, dest = 'ECUC-CONTAINER-VALUE', extra = {}) {
  return {
    fieldId: 'RefField',
    targetId,
    shortName,
    path,
    dest,
    definitionId: `/AUTOSAR/EcucDefs/Target/${shortName}`,
    ...extra,
  };
}

function buildRichScenario() {
  const sources = [
    {
      sourceId: 'src-rw',
      path: '/workspace/ecu/config/canif.arxml',
      readonly: false,
      sha256: 'rw1',
      roleHint: 'source',
    },
    {
      sourceId: 'src-mcal',
      path: '/workspace/ecu/external/mcal/Can_EcucValues.arxml',
      readonly: true,
      sha256: 'ro1',
      roleHint: 'external-mcal',
    },
  ];

  const mainObj = makeObject('obj-main', {
    shortName: 'CanIfTxPduCfg_0',
    path: '/Configuration/CanIf/CanIfInitCfg/CanIfTxPduCfg_0',
    sourceId: 'src-rw',
  });

  const canCh0 = makeObject('obj-can-ch0', {
    shortName: 'Ch0',
    kind: 'ECUC-CONTAINER-VALUE',
    path: '/Configuration/CanIf/CanIfCtrlCfg/Ch0',
    sourceId: 'src-mcal',
    writable: false,
    lock: {
      reason: 'readOnlySourceFile',
      editableHint: 'external/mcal/Can_EcucValues.arxml',
    },
  });

  const linCh0 = makeObject('obj-lin-ch0', {
    shortName: 'Ch0',
    kind: 'ECUC-CONTAINER-VALUE',
    path: '/Configuration/LinIf/LinIfChannel/Ch0',
    sourceId: 'src-rw',
    writable: true,
    lock: null,
  });

  const sharedPdu = makeObject('obj-shared-pdu', {
    shortName: 'SharedPdu',
    kind: 'I-SIGNAL-I-PDU',
    path: '/Configuration/EcuC/SharedPdu',
    sourceId: 'src-rw',
    writable: true,
  });

  const altBuffer = makeObject('obj-buf-tx', {
    shortName: 'TxBuffer_0',
    kind: 'ECUC-CONTAINER-VALUE',
    path: '/Configuration/CanIf/CanIfInitCfg/TxBuffer_0',
    sourceId: 'src-rw',
  });

  // Parameters on target objects for Peek verification (mix of non-default, core, ref, and default).
  const targetFields = [
    makeField('CanCtrlBaudRate', {
      objectId: 'obj-can-ch0',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanController/CanCtrlBaudRate',
      kind: 'integer',
      unit: 'kbit/s',
      defaultValue: { kind: 'integer', lexeme: '250' },
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
      provenance: { kind: 'projectOverride', baseValue: { kind: 'integer', lexeme: '250' } },
    }),
    makeField('CanCtrlId', {
      objectId: 'obj-can-ch0',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanController/CanCtrlId',
      kind: 'integer',
      defaultValue: { kind: 'integer', lexeme: '0' },
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '0' } },
      provenance: { kind: 'userExplicit' },
    }),
    makeRefField('CanCtrlBufferRef', {
      objectId: 'obj-can-ch0',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanController/CanCtrlBufferRef',
      reference: {
        state: 'explicit',
        rawPath: altBuffer.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: altBuffer.objectId },
      },
      provenance: { kind: 'userExplicit' },
    }),
    makeField('CanCtrlDefaultParam', {
      objectId: 'obj-can-ch0',
      definitionId: '/AUTOSAR/EcucDefs/Can/CanController/CanCtrlDefaultParam',
      kind: 'integer',
      defaultValue: { kind: 'integer', lexeme: '8' },
      current: { state: 'absent' },
      provenance: { kind: 'definitionDefault' },
    }),
    makeField('LinBaudRate', {
      objectId: 'obj-lin-ch0',
      definitionId: '/AUTOSAR/EcucDefs/LinIf/LinIfChannel/LinBaudRate',
      kind: 'integer',
      unit: 'bps',
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '19200' } },
      provenance: { kind: 'userExplicit' },
    }),
    makeField('PduLength', {
      objectId: 'obj-shared-pdu',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/Pdu/PduLength',
      kind: 'integer',
      unit: 'bytes',
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '64' } },
      provenance: { kind: 'userExplicit' },
    }),
  ];

  const references = [
    {
      objectId: mainObj.objectId,
      fieldId: 'CanCtrlRef',
      rawPath: canCh0.path,
      dest: 'ECUC-CONTAINER-VALUE',
      targetId: canCh0.objectId,
      reason: null,
    },
    {
      objectId: altBuffer.objectId,
      fieldId: 'BufOwnerRef',
      rawPath: canCh0.path,
      dest: 'ECUC-CONTAINER-VALUE',
      targetId: canCh0.objectId,
      reason: null,
    },
    {
      objectId: canCh0.objectId,
      fieldId: 'CanCtrlBufferRef',
      rawPath: altBuffer.path,
      dest: 'ECUC-CONTAINER-VALUE',
      targetId: altBuffer.objectId,
      reason: null,
    },
  ];

  return {
    sources,
    objects: [mainObj, canCh0, linCh0, sharedPdu, altBuffer],
    targetFields,
    references,
    mainObj,
    canCh0,
    linCh0,
    sharedPdu,
    altBuffer,
  };
}

function makeController({
  objects,
  fields,
  sources,
  references = [],
  referenceCandidates = [],
  referenceTargetsByDefinition = {},
  diagnostics = [],
  activeObjectId = objects[0]?.objectId ?? null,
  objectSelection = activeObjectId ? [activeObjectId] : [],
  ...extra
}) {
  const savedValues = Object.fromEntries(fields.map((item) => [item.fieldId, fieldState(item)]));
  return withCommands({
    ...initialState(),
    projection: {
      workspaceEpoch: 'ep-1323-s3',
      inputFingerprint: 'fp-1323-s3',
      definitionFingerprint: 'def-1323-s3',
      profile: 'singlecore-ecu-v1',
      release: 'R24-11',
      objects,
      fields,
      diagnostics,
      referenceCandidates,
      referenceTargetsByDefinition,
      instanceDefinitions: [],
      extensionDefinitions: [],
      validation: [],
      capabilities: [],
      acceptedExtensionDefinitions: [],
      sources,
      references,
      dirty: false,
    },
    activeObjectId,
    objectSelection,
    savedValues,
    stageChange: vi.fn(),
    applyField: vi.fn(),
    prepareChanges: vi.fn(),
    discardChanges: vi.fn(),
    setActiveFieldId: vi.fn(),
    selectObject: vi.fn().mockResolvedValue(true),
    guardContext: vi.fn(),
    setInspectorTab: vi.fn(),
    openDocument: vi.fn(),
    ...extra,
  });
}

function StatefulContainer({
  scenario,
  fields,
  referenceCandidates = [],
  referenceTargetsByDefinition = {},
  initialChanges = [],
  onApplyField,
  onDiscardChanges,
  onSelectObject,
}) {
  const [changes, setChanges] = useState(initialChanges);
  const [activeFieldId, setActiveFieldId] = useState(null);
  const controller = makeController({
    objects: scenario.objects,
    fields: [...fields, ...scenario.targetFields],
    sources: scenario.sources,
    references: scenario.references,
    referenceCandidates,
    referenceTargetsByDefinition,
    activeObjectId: scenario.mainObj.objectId,
    changes,
    activeFieldId,
    setActiveFieldId,
    stageChange: (change) =>
      setChanges((prev) => [...prev.filter((item) => item.changeId !== change.changeId), change]),
    discardChanges: (changeId) => {
      onDiscardChanges?.(changeId);
      setChanges((prev) => prev.filter((item) => item.changeId !== changeId));
    },
    applyField: (fieldId) => {
      onApplyField?.(fieldId);
    },
    selectObject: (objectId) => {
      onSelectObject?.(objectId);
      return Promise.resolve(true);
    },
  });
  return createElement(ContainerView, { controller });
}

describe('referenceLookup: search ranking, disambiguation, DEST keys, broken-ref classification, and Peek extraction', () => {
  test('supports case-insensitive fuzzy and multi-word search across shortName, path, and DEST with exact/prefix shortName priority', () => {
    const raw = [
      makeCandidate(
        'o-path-hit',
        'BufferAlpha',
        '/Configuration/Ch0/BufferAlpha',
        'ECUC-CONTAINER-VALUE',
      ),
      makeCandidate(
        'o-prefix-hit',
        'Ch0_Extended',
        '/Configuration/CanIf/Ch0_Extended',
        'ECUC-CONTAINER-VALUE',
      ),
      makeCandidate('o-exact-hit', 'Ch0', '/Configuration/LinIf/LinIfChannel/Ch0', 'LIN-CHANNEL'),
      makeCandidate(
        'o-can-tx',
        'CanIfTxPdu_0',
        '/Configuration/CanIf/Tx/CanIfTxPdu_0',
        'I-SIGNAL-I-PDU',
      ),
    ];
    const annotated = annotateReferenceCandidates(raw);

    // Exact shortName > prefix shortName > path-only substring
    const ch0Hits = filterReferenceCandidates(annotated, 'ch0');
    expect(ch0Hits.map((item) => item.candidate.targetId)).toEqual([
      'o-exact-hit',
      'o-prefix-hit',
      'o-path-hit',
    ]);

    // Multi-word search across path + DEST
    const multiHits = filterReferenceCandidates(annotated, 'canif i-signal');
    expect(multiHits.map((item) => item.candidate.targetId)).toEqual(['o-can-tx']);

    // Fuzzy subsequence search on shortName
    const fuzzyHits = filterReferenceCandidates(annotated, 'ctpd0');
    expect(fuzzyHits.map((item) => item.candidate.targetId)).toEqual(['o-can-tx']);

    // Unrelated query yields empty list
    expect(filterReferenceCandidates(annotated, 'zzz_nonexistent_999')).toEqual([]);
  });

  test('computes shortest distinguishing parent path prefix for colliding shortNames across shallow, deep, and suffix paths', () => {
    const annotated = annotateReferenceCandidates([
      makeCandidate('a', 'Ch0', '/Configuration/CanIf/CanIfCtrlCfg/Ch0'),
      makeCandidate('b', 'Ch0', '/Configuration/LinIf/LinIfChannel/Ch0'),
      makeCandidate('c', 'Node', '/Cfg/CanIf/CtrlA/Channel/Node'),
      makeCandidate('d', 'Node', '/Cfg/CanIf/CtrlB/Channel/Node'),
      makeCandidate('e', 'Node', '/Cfg/LinIf/LinCh/Node'),
      makeCandidate('f', 'Leaf', '/Channel/Leaf'),
      makeCandidate('g', 'Leaf', '/CanIf/Channel/Leaf'),
      makeCandidate('u', 'UniqueOnly', '/Configuration/CanIf/UniqueOnly'),
    ]);

    const byId = new Map(annotated.map((item) => [item.candidate.targetId, item]));
    expect(byId.get('a').disambiguatedLabel).toBe('CanIfCtrlCfg/Ch0');
    expect(byId.get('b').disambiguatedLabel).toBe('LinIfChannel/Ch0');
    expect(byId.get('c').disambiguatedLabel).toBe('CtrlA/Channel/Node');
    expect(byId.get('d').disambiguatedLabel).toBe('CtrlB/Channel/Node');
    expect(byId.get('e').disambiguatedLabel).toBe('LinCh/Node');
    expect(byId.get('f').disambiguatedLabel).toBe('/Channel/Leaf');
    expect(byId.get('g').disambiguatedLabel).toBe('CanIf/Channel/Leaf');
    expect(byId.get('u').disambiguationParent).toBeNull();
    expect(byId.get('u').disambiguatedLabel).toBe('UniqueOnly');
  });

  test('preserves `${targetId}:${dest}` keys and classifies absent, resolved, and unresolved references accurately', () => {
    const scenario = buildRichScenario();
    const candidates = annotateReferenceCandidates([
      makeCandidate(
        scenario.sharedPdu.objectId,
        scenario.sharedPdu.shortName,
        scenario.sharedPdu.path,
        'ECUC-CONTAINER-VALUE',
      ),
      makeCandidate(
        scenario.sharedPdu.objectId,
        scenario.sharedPdu.shortName,
        scenario.sharedPdu.path,
        'I-SIGNAL-I-PDU',
      ),
    ]);
    expect(candidates.map((c) => c.key)).toEqual([
      'obj-shared-pdu:ECUC-CONTAINER-VALUE',
      'obj-shared-pdu:I-SIGNAL-I-PDU',
    ]);
    expect(candidates.every((c) => c.hasDuplicateDestVariant)).toBe(true);
    expect(referenceCandidateKey(candidates[1].candidate)).toBe('obj-shared-pdu:I-SIGNAL-I-PDU');

    const proj = {
      objects: scenario.objects,
      fields: scenario.targetFields,
      sources: scenario.sources,
      references: scenario.references,
    };

    expect(classifyReferenceState({ state: 'absent' }, proj, candidates)).toEqual({
      status: 'absent',
    });
    expect(
      classifyReferenceState(
        {
          state: 'explicit',
          rawPath: scenario.sharedPdu.path,
          dest: 'I-SIGNAL-I-PDU',
          target: { kind: 'existing', objectId: scenario.sharedPdu.objectId },
        },
        proj,
        candidates,
      ),
    ).toMatchObject({
      status: 'resolved',
      targetId: scenario.sharedPdu.objectId,
      dest: 'I-SIGNAL-I-PDU',
    });
    // Broken: target === null
    expect(
      classifyReferenceState(
        {
          state: 'explicit',
          rawPath: '/Configuration/Legacy/MissingTarget',
          dest: 'ECUC-CONTAINER-VALUE',
          target: null,
        },
        proj,
        candidates,
      ),
    ).toMatchObject({ status: 'unresolved', reason: 'null-target' });
    // Broken: target object missing from projection
    expect(
      classifyReferenceState(
        {
          state: 'explicit',
          rawPath: '/Configuration/Legacy/DeletedObj',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'obj-deleted' },
        },
        proj,
        candidates,
      ),
    ).toMatchObject({ status: 'unresolved', reason: 'missing-object' });
    // Broken: object exists in projection, but DEST is not in eligible candidates
    expect(
      classifyReferenceState(
        {
          state: 'explicit',
          rawPath: scenario.sharedPdu.path,
          dest: 'WRONG-DEST',
          target: { kind: 'existing', objectId: scenario.sharedPdu.objectId },
        },
        proj,
        candidates,
      ),
    ).toMatchObject({ status: 'unresolved', reason: 'not-in-candidates' });
  });

  test('extractObjectPeekSummary pulls source roleHint, lock, prioritized key params with units, and incoming/outgoing counts', () => {
    const scenario = buildRichScenario();
    const proj = {
      objects: scenario.objects,
      fields: scenario.targetFields,
      sources: scenario.sources,
      references: scenario.references,
    };

    const summary = extractObjectPeekSummary(proj, scenario.canCh0.objectId, translate);
    expect(summary).not.toBeNull();
    expect(summary.shortName).toBe('Ch0');
    expect(summary.kind).toBe('ECUC-CONTAINER-VALUE');
    expect(summary.path).toBe('/Configuration/CanIf/CanIfCtrlCfg/Ch0');
    expect(summary.sourceFileName).toBe('Can_EcucValues.arxml');
    expect(summary.sourceReadonly).toBe(true);
    expect(summary.sourceRoleHint).toBe('external-mcal');
    expect(summary.sourceRoleLabel).toBe('外部 MCAL');
    expect(summary.lock).toMatchObject({
      scope: 'readOnlyFile',
      reason: 'readOnlySourceFile',
      editableHint: 'external/mcal/Can_EcucValues.arxml',
    });
    expect(summary.incomingCount).toBe(2);
    expect(summary.outgoingCount).toBe(1);
    // Non-default & explicit core fields appear BEFORE definitionDefault field.
    expect(summary.keyProperties.map((p) => p.formatted)).toEqual([
      'CanCtrlBaudRate = 500 kbit/s',
      'CanCtrlBufferRef = TxBuffer_0',
      'CanCtrlId = 0',
      'CanCtrlDefaultParam = 8',
    ]);
  });
});

describe('SmartReferenceCombobox & ReferenceTargetPeek: interaction, disambiguation, DEST, broken refs, Peek, Portal focus & keyboard semantics', () => {
  test('disambiguates duplicate shortNames, distinguishes same targetId across DESTs, and submits exact set-reference payloads', () => {
    const scenario = buildRichScenario();
    const pduRefField = makeRefField('PduRef', {
      objectId: scenario.mainObj.objectId,
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfTxPduCfg/PduRef',
      reference: { state: 'absent' },
    });
    const candidates = [
      makeCandidate(
        scenario.canCh0.objectId,
        scenario.canCh0.shortName,
        scenario.canCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'PduRef' },
      ),
      makeCandidate(
        scenario.linCh0.objectId,
        scenario.linCh0.shortName,
        scenario.linCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'PduRef' },
      ),
      makeCandidate(
        scenario.sharedPdu.objectId,
        scenario.sharedPdu.shortName,
        scenario.sharedPdu.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'PduRef' },
      ),
      makeCandidate(
        scenario.sharedPdu.objectId,
        scenario.sharedPdu.shortName,
        scenario.sharedPdu.path,
        'I-SIGNAL-I-PDU',
        { fieldId: 'PduRef' },
      ),
    ];

    const c = makeController({
      objects: scenario.objects,
      fields: [pduRefField, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
      referenceCandidates: candidates,
      activeObjectId: scenario.mainObj.objectId,
    });

    const view = render(createElement(ContainerView, { controller: c }));
    const trigger = view.container.querySelector('#field-PduRef');
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute('role')).toBe('combobox');
    expect(trigger.getAttribute('data-field-id')).toBe('PduRef');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeTruthy();

    // Open combobox popover
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const popover = document.querySelector('[data-testid="ref-combo-popover-PduRef"]');
    expect(popover).not.toBeNull();
    expect(popover.id).toBe(trigger.getAttribute('aria-controls'));

    // Duplicate shortNames render disambiguating parent prefixes + DEST
    const canItem = popover.querySelector(
      '[data-candidate-key="obj-can-ch0:ECUC-CONTAINER-VALUE"]',
    );
    const linItem = popover.querySelector(
      '[data-candidate-key="obj-lin-ch0:ECUC-CONTAINER-VALUE"]',
    );
    expect(canItem.textContent).toContain('CanIfCtrlCfg/');
    expect(canItem.textContent).toContain('Ch0');
    expect(canItem.textContent).toContain('ECUC-CONTAINER-VALUE');
    expect(linItem.textContent).toContain('LinIfChannel/');
    expect(linItem.textContent).toContain('Ch0');

    // Same targetId with two different DESTs are both listed cleanly
    const pduEcuc = popover.querySelector(
      '[data-candidate-key="obj-shared-pdu:ECUC-CONTAINER-VALUE"]',
    );
    const pduIsig = popover.querySelector('[data-candidate-key="obj-shared-pdu:I-SIGNAL-I-PDU"]');
    expect(pduEcuc).not.toBeNull();
    expect(pduIsig).not.toBeNull();

    // Search by DEST filters directly to the I-SIGNAL-I-PDU candidate and Enter selects it
    const searchInput = popover.querySelector('input[cmdk-input]');
    expect(document.activeElement).toBe(searchInput);
    fireEvent.change(searchInput, { target: { value: 'SharedPdu I-SIGNAL' } });
    expect(popover.querySelectorAll('[cmdk-item]')).toHaveLength(1);
    expect(
      popover.querySelector('[data-candidate-key="obj-shared-pdu:I-SIGNAL-I-PDU"]'),
    ).not.toBeNull();

    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(c.stageChange).toHaveBeenCalledTimes(1);
    expect(c.stageChange).toHaveBeenCalledWith({
      op: 'set-reference',
      changeId: 'PduRef',
      field: { kind: 'existing', fieldId: 'PduRef' },
      expected: { state: 'absent' },
      value: {
        state: 'explicit',
        rawPath: '/Configuration/EcuC/SharedPdu',
        dest: 'I-SIGNAL-I-PDU',
        target: { kind: 'existing', objectId: 'obj-shared-pdu' },
      },
    });
    expect(document.querySelector('[data-testid="ref-combo-popover-PduRef"]')).toBeNull();

    // Re-render with the staged I-SIGNAL-I-PDU selection: only that DEST shows current checkmark
    const selectedChange = c.stageChange.mock.calls[0][0];
    view.rerender(
      createElement(ContainerView, {
        controller: makeController({
          objects: scenario.objects,
          fields: [pduRefField, ...scenario.targetFields],
          sources: scenario.sources,
          references: scenario.references,
          referenceCandidates: candidates,
          activeObjectId: scenario.mainObj.objectId,
          changes: [selectedChange],
        }),
      }),
    );
    const updatedTrigger = view.container.querySelector('#field-PduRef');
    expect(updatedTrigger.textContent).toContain('SharedPdu');
    expect(updatedTrigger.textContent).toContain('I-SIGNAL-I-PDU');
    fireEvent.click(updatedTrigger);
    const reopened = document.querySelector('[data-testid="ref-combo-popover-PduRef"]');
    expect(
      reopened
        .querySelector('[data-candidate-key="obj-shared-pdu:I-SIGNAL-I-PDU"]')
        ?.getAttribute('data-current-selection'),
    ).toBe('true');
    expect(
      reopened
        .querySelector('[data-candidate-key="obj-shared-pdu:ECUC-CONTAINER-VALUE"]')
        ?.getAttribute('data-current-selection'),
    ).toBeNull();
  });

  test('preserves unresolved raw references intact on trigger, popover banner, and Escape cancel, and allows replacing or removing', () => {
    const scenario = buildRichScenario();
    const brokenRef = {
      state: 'explicit',
      rawPath: '/Configuration/Legacy/DeletedCtrl',
      dest: 'ECUC-CONTAINER-VALUE',
      target: null,
    };
    const brokenField = makeRefField('BrokenCtrlRef', {
      objectId: scenario.mainObj.objectId,
      reference: brokenRef,
    });
    const candidates = [
      makeCandidate(
        scenario.canCh0.objectId,
        scenario.canCh0.shortName,
        scenario.canCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'BrokenCtrlRef' },
      ),
    ];

    const c = makeController({
      objects: scenario.objects,
      fields: [brokenField, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
      referenceCandidates: candidates,
      activeObjectId: scenario.mainObj.objectId,
    });

    const view = render(createElement(ContainerView, { controller: c }));
    const trigger = view.container.querySelector('#field-BrokenCtrlRef');
    expect(trigger.getAttribute('data-reference-status')).toBe('unresolved');
    expect(trigger.textContent).not.toContain(translate('editor.objects.chooseTarget'));
    expect(trigger.textContent).toContain('/Configuration/Legacy/DeletedCtrl');
    expect(trigger.textContent).toContain('ECUC-CONTAINER-VALUE');
    const unresolvedBadge = trigger.querySelector('[data-emphasis="inline"]');
    expect(unresolvedBadge).not.toBeNull();
    expect(unresolvedBadge.textContent).toBe(translate('editor.reference.unresolvedBadge'));
    // Unresolved reference must NOT show a broken inline Peek button
    expect(
      view.container.querySelector('[data-testid="ref-peek-trigger-BrokenCtrlRef"]'),
    ).toBeNull();

    // Open popover -> shows unresolved status bar; Escape keeps original value untouched
    fireEvent.click(trigger);
    const popover = document.querySelector('[data-testid="ref-combo-popover-BrokenCtrlRef"]');
    const bar = within(popover).getByTestId('ref-combo-unresolved-bar');
    expect(bar.textContent).toContain('/Configuration/Legacy/DeletedCtrl');
    expect(bar.textContent).toContain('ECUC-CONTAINER-VALUE');

    const searchInput = popover.querySelector('input[cmdk-input]');
    fireEvent.keyDown(searchInput, { key: 'Escape' });
    expect(document.querySelector('[data-testid="ref-combo-popover-BrokenCtrlRef"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(c.stageChange).not.toHaveBeenCalled();
    expect(c.discardChanges).not.toHaveBeenCalled();
    expect(trigger.textContent).toContain('/Configuration/Legacy/DeletedCtrl');

    // Re-open and click Remove reference -> stages absent
    fireEvent.click(trigger);
    const removeBtn = document.querySelector('[data-testid="ref-combo-remove-btn"]');
    expect(removeBtn).not.toBeNull();
    fireEvent.click(removeBtn);
    expect(c.stageChange).toHaveBeenLastCalledWith({
      op: 'set-reference',
      changeId: 'BrokenCtrlRef',
      field: { kind: 'existing', fieldId: 'BrokenCtrlRef' },
      expected: brokenRef,
      value: { state: 'absent' },
    });

    // Re-open and pick a valid candidate -> stages replacement
    fireEvent.click(trigger);
    const validItem = document.querySelector(
      '[data-candidate-key="obj-can-ch0:ECUC-CONTAINER-VALUE"]',
    );
    fireEvent.click(validItem);
    expect(c.stageChange).toHaveBeenLastCalledWith({
      op: 'set-reference',
      changeId: 'BrokenCtrlRef',
      field: { kind: 'existing', fieldId: 'BrokenCtrlRef' },
      expected: brokenRef,
      value: {
        state: 'explicit',
        rawPath: scenario.canCh0.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.canCh0.objectId },
      },
    });
  });

  test('renders live in-place Peek for combobox highlighted candidates, editable selected targets, read-only cells, and FieldDetails inspector row', () => {
    const scenario = buildRichScenario();
    const editableRef = makeRefField('EditableRef', {
      objectId: scenario.mainObj.objectId,
      reference: {
        state: 'explicit',
        rawPath: scenario.canCh0.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.canCh0.objectId },
      },
    });
    const readonlyRef = makeRefField('ReadonlyRef', {
      objectId: scenario.mainObj.objectId,
      writable: false,
      lock: { reason: 'publishedInformation', editableHint: null },
      reference: {
        state: 'explicit',
        rawPath: scenario.linCh0.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.linCh0.objectId },
      },
    });
    const candidates = [
      makeCandidate(
        scenario.canCh0.objectId,
        scenario.canCh0.shortName,
        scenario.canCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'EditableRef' },
      ),
      makeCandidate(
        scenario.linCh0.objectId,
        scenario.linCh0.shortName,
        scenario.linCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'EditableRef' },
      ),
    ];

    const c = makeController({
      objects: scenario.objects,
      fields: [editableRef, readonlyRef, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
      referenceCandidates: candidates,
      activeObjectId: scenario.mainObj.objectId,
      activeFieldId: 'EditableRef',
    });

    const view = render(createElement(ContainerView, { controller: c }));

    // 1. Combobox inline Peek follows keyboard ArrowDown & hover and jumps via selectObject
    const trigger = view.container.querySelector('#field-EditableRef');
    fireEvent.click(trigger);
    const popover = document.querySelector('[data-testid="ref-combo-popover-EditableRef"]');
    const inlinePeek = within(popover).getByTestId('ref-combo-inline-peek');
    expect(inlinePeek.textContent).toContain('Can_EcucValues.arxml');
    expect(inlinePeek.textContent).toContain('CanCtrlBaudRate = 500 kbit/s');
    expect(inlinePeek.textContent).toContain('ECUC-CONTAINER-VALUE');

    const searchInput = popover.querySelector('input[cmdk-input]');
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    expect(inlinePeek.textContent).toContain('/Configuration/LinIf/LinIfChannel/Ch0');
    expect(inlinePeek.textContent).toContain('LinBaudRate = 19200 bps');

    // Hovering first item switches inline Peek back to CanIf Ch0
    const canItem = popover.querySelector(
      '[data-candidate-key="obj-can-ch0:ECUC-CONTAINER-VALUE"]',
    );
    fireEvent.mouseEnter(canItem);
    expect(inlinePeek.textContent).toContain('/Configuration/CanIf/CanIfCtrlCfg/Ch0');

    fireEvent.click(within(inlinePeek).getByTestId('reference-peek-jump'));
    expect(c.selectObject).toHaveBeenCalledWith('obj-can-ch0');
    expect(document.querySelector('[data-testid="ref-combo-popover-EditableRef"]')).toBeNull();

    // 2. Editable field standalone Peek trigger (ghost sm) beside trigger
    const editablePeekBtn = view.getByTestId('ref-peek-trigger-EditableRef');
    expect(editablePeekBtn.dataset.variant).toBe('ghost');
    expect(editablePeekBtn.dataset.size).toBe('sm');
    fireEvent.click(editablePeekBtn);
    const editablePeekPop = document.querySelector('[data-testid="reference-peek-popover"]');
    expect(editablePeekPop).not.toBeNull();
    expect(editablePeekPop.textContent).toContain('/Configuration/CanIf/CanIfCtrlCfg/Ch0');
    expect(editablePeekPop.textContent).toContain('CanCtrlBaudRate = 500 kbit/s');
    fireEvent.click(within(editablePeekPop).getByTestId('reference-peek-jump'));
    expect(c.selectObject).toHaveBeenLastCalledWith('obj-can-ch0');

    // 3. Read-only reference cell preserves readonly text & renders Peek trigger (also supports hover)
    vi.useFakeTimers();
    const readonlyPeekBtn = view.getByTestId('ref-peek-trigger-ReadonlyRef');
    expect(readonlyPeekBtn.dataset.variant).toBe('ghost');
    expect(readonlyPeekBtn.dataset.size).toBe('sm');
    fireEvent.mouseEnter(readonlyPeekBtn);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    const roPeekPop = document.querySelector('[data-testid="reference-peek-popover"]');
    expect(roPeekPop).not.toBeNull();
    expect(roPeekPop.textContent).toContain('/Configuration/LinIf/LinIfChannel/Ch0');
    expect(roPeekPop.textContent).toContain('LinBaudRate = 19200 bps');
    fireEvent.click(within(roPeekPop).getByTestId('reference-peek-jump'));
    expect(c.selectObject).toHaveBeenLastCalledWith('obj-lin-ch0');
    vi.useRealTimers();
    cleanup();

    // 4. FieldDetails reference target row inside ObjectInspector also offers in-place Peek & jump
    const inspView = render(createElement(ObjectInspector, { controller: c }));
    const details = inspView.container.querySelector('.field-details');
    const inspPeekBtn = within(details).getByTestId('ref-peek-trigger');
    expect(inspPeekBtn.dataset.variant).toBe('ghost');
    expect(inspPeekBtn.dataset.size).toBe('sm');
    fireEvent.click(inspPeekBtn);
    const inspPeekPop = document.querySelector('[data-testid="reference-peek-popover"]');
    expect(inspPeekPop).not.toBeNull();
    expect(inspPeekPop.textContent).toContain('/Configuration/CanIf/CanIfCtrlCfg/Ch0');
    fireEvent.click(within(inspPeekPop).getByTestId('reference-peek-jump'));
    expect(c.selectObject).toHaveBeenLastCalledWith('obj-can-ch0');
  });

  test('protects Combobox and Peek Portals from premature unmount under Issues filter and exits cleanly on external blur', () => {
    const scenario = buildRichScenario();
    const reqMissingRef = makeRefField('ReqMissingRef', {
      objectId: scenario.mainObj.objectId,
      lowerMultiplicity: 1,
      reference: { state: 'absent' },
      provenance: { kind: 'unconfirmed' },
    });
    const healthyCore = makeField('HealthyCore', {
      objectId: scenario.mainObj.objectId,
      provenance: { kind: 'userExplicit' },
    });
    const candidates = [
      makeCandidate(
        scenario.canCh0.objectId,
        scenario.canCh0.shortName,
        scenario.canCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'ReqMissingRef' },
      ),
      makeCandidate(
        scenario.linCh0.objectId,
        scenario.linCh0.shortName,
        scenario.linCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'ReqMissingRef' },
      ),
    ];

    const view = render(
      createElement(StatefulContainer, {
        scenario,
        fields: [reqMissingRef, healthyCore],
        referenceCandidates: candidates,
      }),
    );

    const filterBtn = (key) => view.getByRole('button', { name: new RegExp(`^${translate(key)}`) });

    fireEvent.click(filterBtn('editor.container.filterIssues'));
    const trigger = view.container.querySelector('#field-ReqMissingRef');
    expect(trigger).not.toBeNull();

    // Opening combobox moves focus into Portal search input; card MUST stay mounted.
    act(() => {
      trigger.focus();
    });
    fireEvent.click(trigger);
    const popover = document.querySelector('[data-reference-popover="ReqMissingRef"]');
    expect(popover).not.toBeNull();
    const searchInput = popover.querySelector('input[cmdk-input]');
    fireEvent.blur(trigger, { relatedTarget: searchInput });
    expect(view.container.querySelector('[data-parameter-row="ReqMissingRef"]')).not.toBeNull();

    // Even a WebKitGTK-style null relatedTarget blur while popover is open must NOT unmount the card.
    fireEvent.blur(trigger, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="ReqMissingRef"]')).not.toBeNull();

    // Typing search query keeps card & popover mounted.
    fireEvent.change(searchInput, { target: { value: 'CanIf' } });
    expect(view.container.querySelector('[data-parameter-row="ReqMissingRef"]')).not.toBeNull();
    expect(document.querySelector('[data-reference-popover="ReqMissingRef"]')).not.toBeNull();
    expect(popover.querySelectorAll('[cmdk-item]')).toHaveLength(1);

    // Selecting candidate clears requiredMissing, closes popover, restores trigger focus, and keeps card pinned until blur.
    fireEvent.click(
      popover.querySelector('[data-candidate-key="obj-can-ch0:ECUC-CONTAINER-VALUE"]'),
    );
    expect(document.querySelector('[data-reference-popover="ReqMissingRef"]')).toBeNull();
    const pinnedCard = view.container.querySelector('[data-parameter-row="ReqMissingRef"]');
    expect(pinnedCard).not.toBeNull();
    expect(pinnedCard.querySelector('.status-missing')).toBeNull();
    expect(document.activeElement).toBe(view.container.querySelector('#field-ReqMissingRef'));

    // Opening inline Peek on the pinned card also protects the card across Portal focus transfer.
    const peekBtn = view.getByTestId('ref-peek-trigger-ReqMissingRef');
    fireEvent.click(peekBtn);
    const peekPop = document.querySelector('[data-testid="reference-peek-popover"]');
    expect(peekPop?.getAttribute('data-reference-popover')).toBe('ReqMissingRef');
    fireEvent.blur(view.container.querySelector('#field-ReqMissingRef'), {
      relatedTarget: peekPop,
    });
    expect(view.container.querySelector('[data-parameter-row="ReqMissingRef"]')).not.toBeNull();
    // Dismiss Peek with Escape -> returns focus to trigger without releasing pin prematurely
    fireEvent.keyDown(peekPop, { key: 'Escape' });
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    expect(view.container.querySelector('[data-parameter-row="ReqMissingRef"]')).not.toBeNull();

    // External blur releases pin cleanly -> exits Issues, remains staged in Changed!
    fireEvent.blur(view.container.querySelector('#field-ReqMissingRef'), { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="ReqMissingRef"]')).toBeNull();
    expect(view.getByText(translate('editor.container.noFilterMatch'))).toBeTruthy();

    fireEvent.click(filterBtn('editor.container.filterChanged'));
    const changedTrigger = view.container.querySelector('#field-ReqMissingRef');
    expect(changedTrigger).not.toBeNull();
    expect(changedTrigger.textContent).toContain('CanIfCtrlCfg/');
    expect(changedTrigger.textContent).toContain('Ch0');
  });

  test('enforces non-conflicting keyboard semantics: open Escape closes popover only; closed Enter applies and Escape reverts cell only', () => {
    const scenario = buildRichScenario();
    const refField = makeRefField('CanCtrlRef', {
      objectId: scenario.mainObj.objectId,
      reference: { state: 'absent' },
    });
    const stagedChange = {
      op: 'set-reference',
      changeId: 'CanCtrlRef',
      field: { kind: 'existing', fieldId: 'CanCtrlRef' },
      expected: { state: 'absent' },
      value: {
        state: 'explicit',
        rawPath: scenario.canCh0.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.canCh0.objectId },
      },
    };
    const candidates = [
      makeCandidate(
        scenario.canCh0.objectId,
        scenario.canCh0.shortName,
        scenario.canCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'CanCtrlRef' },
      ),
    ];

    const c = makeController({
      objects: scenario.objects,
      fields: [refField, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
      referenceCandidates: candidates,
      activeObjectId: scenario.mainObj.objectId,
      changes: [stagedChange],
    });

    const view = render(createElement(ContainerView, { controller: c }));
    const trigger = view.container.querySelector('#field-CanCtrlRef');

    // Open popover while a staged draft exists
    fireEvent.click(trigger);
    const popover = document.querySelector('[data-testid="ref-combo-popover-CanCtrlRef"]');
    expect(popover).not.toBeNull();
    const searchInput = popover.querySelector('input[cmdk-input]');

    // Pressing Escape inside open popover MUST close ONLY the popover — never discard draft or bubble to tool window
    const outsideEscape = vi.fn();
    const onDocEscape = (event) => {
      if (event.key === 'Escape') outsideEscape(event);
    };
    document.addEventListener('keydown', onDocEscape);
    act(() => {
      searchInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(document.querySelector('[data-testid="ref-combo-popover-CanCtrlRef"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(c.discardChanges).not.toHaveBeenCalled();
    expect(c.applyField).not.toHaveBeenCalled();
    expect(outsideEscape).not.toHaveBeenCalled();

    // Now popover is CLOSED with trigger focused: Enter applies staged draft without opening popover
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(c.applyField).toHaveBeenCalledWith('CanCtrlRef');
    expect(document.querySelector('[data-testid="ref-combo-popover-CanCtrlRef"]')).toBeNull();

    // Closed + trigger focused: Escape reverts only this cell and does NOT bubble out to tool window
    act(() => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    document.removeEventListener('keydown', onDocEscape);
    expect(c.discardChanges).toHaveBeenCalledWith('CanCtrlRef');
    expect(outsideEscape).not.toHaveBeenCalled();
  });

  test('busy state keeps trigger focusable and ignores candidate selection without staging', () => {
    const scenario = buildRichScenario();
    const refField = makeRefField('BusyRef', {
      objectId: scenario.mainObj.objectId,
      reference: { state: 'absent' },
    });
    const candidates = [
      makeCandidate(
        scenario.canCh0.objectId,
        scenario.canCh0.shortName,
        scenario.canCh0.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'BusyRef' },
      ),
    ];
    const c = makeController({
      objects: scenario.objects,
      fields: [refField, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
      referenceCandidates: candidates,
      activeObjectId: scenario.mainObj.objectId,
      busy: 'Applying',
    });

    const view = render(createElement(ContainerView, { controller: c }));
    const trigger = view.container.querySelector('#field-BusyRef');
    expect(trigger.disabled).toBe(false);
    fireEvent.click(trigger);
    const item = document.querySelector('[data-candidate-key="obj-can-ch0:ECUC-CONTAINER-VALUE"]');
    expect(item).not.toBeNull();
    fireEvent.click(item);
    expect(c.stageChange).not.toHaveBeenCalled();
  });
});

describe('SmartReferenceCombobox CSS cascade contrast (>= 3:1 across all 10 palettes) and #1351 visual rules', () => {
  const stylesEntry = readCss('styles.css');
  const importOrder = [...stylesEntry.matchAll(/^@import\s+['"]\.\/([^'"]+)['"];/gm)].map(
    (match) => match[1],
  );
  const fullCss = importOrder.map((rel) => readCss(rel)).join('\n');
  const comboCss = readCss('features/editing/SmartReferenceCombobox.css');

  function extractColorVarToken(value) {
    if (!value) return null;
    const matches = [...value.matchAll(/var\((--[a-z0-9-]+)\)/gi)];
    return matches.length > 0 ? matches[matches.length - 1][1] : null;
  }

  function resolvePaletteToken(token, palette) {
    switch (token) {
      case '--border-control':
      case '--border-strong':
        return palette.borderControl;
      case '--input-focus-border':
        return palette.inputFocusBorder;
      case '--error':
        return palette.conflict;
      default:
        return null;
    }
  }

  test('full styles.css cascade maintains >= 3:1 contrast on combobox trigger in resting, hover, active, open, and invalid states across all 10 built-in palettes', () => {
    expect(importOrder).toContain('features/editing/SmartReferenceCombobox.css');
    expect(importOrder.indexOf('features/editing/SmartReferenceCombobox.css')).toBeGreaterThan(
      importOrder.indexOf('features/editing/ContainerView.css'),
    );
    expect(comboCss).not.toMatch(/color-mix\s*\(/i);
    expect(comboCss).toMatch(/animation:\s*autra-overlay-in\b/);
    expect(comboCss).toMatch(/animation:\s*autra-overlay-out\b/);
    // Hotspot ratchet: theme.ts remains untouched.
    const themeLines = readFileSync(join(SRC, 'app/theme.ts'), 'utf8').trimEnd().split('\n').length;
    expect(themeLines).toBeLessThanOrEqual(1986);

    const { rules } = parseStylesheetRules(fullCss);
    const resolveBorder = (target) =>
      resolveCascade(rules, target, ['border', 'border-color'])?.value;
    const resolveBg = (target) =>
      resolveCascade(rules, target, ['background', 'background-color'])?.value;

    const states = [
      {
        label: 'resting',
        spec: { tag: 'button', classes: ['ref-combo-trigger'] },
        expectedToken: '--border-control',
      },
      {
        label: 'hover',
        spec: { tag: 'button', classes: ['ref-combo-trigger'], pseudo: 'hover' },
        expectedToken: '--border-strong',
      },
      {
        label: 'active',
        spec: { tag: 'button', classes: ['ref-combo-trigger'], pseudo: 'active' },
        expectedToken: '--border-control',
      },
      {
        label: 'open',
        spec: {
          tag: 'button',
          classes: ['ref-combo-trigger'],
          attrs: { 'data-state': 'open' },
        },
        expectedToken: '--input-focus-border',
      },
      {
        label: 'open hover',
        spec: {
          tag: 'button',
          classes: ['ref-combo-trigger'],
          attrs: { 'data-state': 'open' },
          pseudo: 'hover',
        },
        expectedToken: '--input-focus-border',
      },
      {
        label: 'invalid',
        spec: {
          tag: 'button',
          classes: ['ref-combo-trigger'],
          attrs: { 'aria-invalid': 'true' },
        },
        expectedToken: '--error',
      },
      {
        label: 'invalid hover',
        spec: {
          tag: 'button',
          classes: ['ref-combo-trigger'],
          attrs: { 'aria-invalid': 'true' },
          pseudo: 'hover',
        },
        expectedToken: '--error',
      },
    ];

    for (const { label, spec, expectedToken } of states) {
      const borderToken = extractColorVarToken(resolveBorder(spec));
      const bgToken = extractColorVarToken(resolveBg(spec));
      expect(borderToken, `combobox ${label} border`).toBe(expectedToken);
      expect(bgToken, `combobox ${label} bg`).toBe('--input');

      for (const preset of THEME_PRESET_IDS) {
        for (const mode of ['dark', 'light']) {
          const { palette: p } = resolveThemePalette(preset, mode, {}, { autoAdjustAccent: false });
          const borderHex = resolvePaletteToken(borderToken, p);
          expect(borderHex, `${preset}:${mode} ${label}`).toMatch(/^#[0-9A-F]{6}$/);
          for (const bgHex of [p.input, p.canvas, p.well, p.shell, p.raised]) {
            const ratio = contrastRatio(borderHex, bgHex);
            expect(
              ratio,
              `${preset}:${mode} combobox ${label} (${borderToken}=${borderHex} vs ${bgHex}) = ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });

  test('bilingual reference combobox & peek copy keys exist in zh-CN and en', () => {
    const keys = [
      'editor.reference.searchLabel',
      'editor.reference.searchPlaceholder',
      'editor.reference.noMatches',
      'editor.reference.noCandidates',
      'editor.reference.unresolvedBadge',
      'editor.reference.unresolvedBarHint',
      'editor.reference.peekTarget',
      'editor.reference.peekHeading',
      'editor.reference.peekKeyParams',
      'editor.reference.peekNoParams',
      'editor.reference.peekReferences',
      'editor.reference.jumpToTarget',
      'editor.reference.candidateCount',
    ];
    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      for (const key of keys) {
        const value = translate(key, {
          name: 'CanCtrlRef',
          incoming: 2,
          outgoing: 1,
          shown: 1,
          total: 4,
        });
        expect(value, `${lang}:${key}`).not.toBe(key);
        expect(value.trim().length, `${lang}:${key}`).toBeGreaterThan(0);
      }
    }
  });
});
