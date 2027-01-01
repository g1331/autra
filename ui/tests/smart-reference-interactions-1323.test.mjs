// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StrictMode, createElement, useState } from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { ContainerView } from '../src/features/editing/ContainerView';
import { ObjectInspector } from '../src/features/editing/ObjectEditor';
import {
  ReferenceTargetPeek,
  SmartReferenceCombobox,
} from '../src/features/editing/SmartReferenceCombobox';
import {
  annotateReferenceCandidates,
  classifyReferenceState,
  resolveFieldReferenceCandidates,
} from '../src/features/editing/referenceLookup';
import { fieldState } from '../src/features/project/projectGroups';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

const SRC = join(import.meta.dirname, '../src');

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

function buildScenario() {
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
      path: '/workspace/ecu/external/mcal/VeryLongVendorModule_CanController_EcucValues.arxml',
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
  const targetA = makeObject('obj-target-a', {
    shortName: 'CtrlA',
    path: '/Configuration/CanIf/CanIfCtrlCfg/CtrlA',
    sourceId: 'src-rw',
  });
  const targetB = makeObject('obj-target-b', {
    shortName: 'CtrlB',
    path: '/Configuration/LinIf/LinIfChannel/CtrlB',
    sourceId: 'src-mcal',
    writable: false,
    lock: {
      reason: 'readOnlySourceFile',
      editableHint:
        'external/mcal/vendor/s32k144/config/VeryLongVendorModule_CanController_EcucValues.arxml',
    },
  });

  const targetFields = [
    makeField('CtrlABaud', {
      objectId: targetA.objectId,
      definitionId: '/AUTOSAR/EcucDefs/Can/CanController/CtrlABaud',
      unit: 'kbit/s',
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
    }),
    makeField('CtrlBBaud', {
      objectId: targetB.objectId,
      definitionId: '/AUTOSAR/EcucDefs/Lin/LinChannel/CtrlBBaud',
      unit: 'bps',
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '19200' } },
    }),
  ];

  const references = [
    {
      objectId: mainObj.objectId,
      fieldId: 'CtrlRef',
      rawPath: targetA.path,
      dest: 'ECUC-CONTAINER-VALUE',
      targetId: targetA.objectId,
      reason: null,
    },
  ];

  return {
    sources,
    objects: [mainObj, targetA, targetB],
    targetFields,
    references,
    mainObj,
    targetA,
    targetB,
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
      workspaceEpoch: 'ep-1323-r2',
      inputFingerprint: 'fp-1323-r2',
      definitionFingerprint: 'def-1323-r2',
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

describe('P1-1: inline Peek jump button lives outside cmdk Command and Enter navigates without staging', () => {
  test('highlighting target B and pressing Enter or clicking Jump navigates once with zero edit side effects', () => {
    const scenario = buildScenario();
    const refField = makeRefField('CtrlRef', {
      objectId: scenario.mainObj.objectId,
      reference: { state: 'absent' },
    });
    const existingDraft = {
      op: 'set-reference',
      changeId: 'CtrlRef',
      field: { kind: 'existing', fieldId: 'CtrlRef' },
      expected: { state: 'absent' },
      value: {
        state: 'explicit',
        rawPath: scenario.targetA.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.targetA.objectId },
      },
    };
    const candidates = [
      makeCandidate(
        scenario.targetA.objectId,
        scenario.targetA.shortName,
        scenario.targetA.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'CtrlRef' },
      ),
      makeCandidate(
        scenario.targetB.objectId,
        scenario.targetB.shortName,
        scenario.targetB.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'CtrlRef' },
      ),
    ];

    const c = makeController({
      objects: scenario.objects,
      fields: [refField, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
      referenceCandidates: candidates,
      activeObjectId: scenario.mainObj.objectId,
      changes: [existingDraft],
    });

    const view = render(createElement(ContainerView, { controller: c }));
    const trigger = view.container.querySelector('#field-CtrlRef');
    expect(trigger.textContent).toContain('CtrlA');

    // Open combobox and ArrowDown to highlight target B
    fireEvent.click(trigger);
    const popover = document.querySelector('[data-testid="ref-combo-popover-CtrlRef"]');
    expect(popover).not.toBeNull();
    const searchInput = popover.querySelector('input[cmdk-input]');
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });

    const inlinePeek = within(popover).getByTestId('ref-combo-inline-peek');
    const jumpBtn = within(inlinePeek).getByTestId('reference-peek-jump');
    expect(inlinePeek.textContent).toContain('/Configuration/LinIf/LinIfChannel/CtrlB');

    // Structural separation: inline Peek and its Jump button are outside cmdk root, inside Popover.
    expect(inlinePeek.closest('[cmdk-root]')).toBeNull();
    expect(jumpBtn.closest('[cmdk-root]')).toBeNull();
    expect(jumpBtn.closest('[data-reference-popover="CtrlRef"]')).toBe(popover);

    // Move focus to Jump button and dispatch real Enter keydown
    act(() => {
      jumpBtn.focus();
    });
    expect(document.activeElement).toBe(jumpBtn);
    act(() => {
      jumpBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });

    expect(c.selectObject).toHaveBeenCalledTimes(1);
    expect(c.selectObject).toHaveBeenLastCalledWith(scenario.targetB.objectId);
    expect(c.stageChange).not.toHaveBeenCalled();
    expect(c.discardChanges).not.toHaveBeenCalled();
    expect(c.applyField).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="ref-combo-popover-CtrlRef"]')).toBeNull();
    // Existing staged draft pointing to target A remains completely unchanged.
    expect(trigger.textContent).toContain('CtrlA');
    expect(trigger.textContent).not.toContain('CtrlB');

    // Reopen, ArrowDown to target B, and click Jump -> also pure navigation, zero edits.
    fireEvent.click(trigger);
    const reopened = document.querySelector('[data-testid="ref-combo-popover-CtrlRef"]');
    fireEvent.keyDown(reopened.querySelector('input[cmdk-input]'), { key: 'ArrowDown' });
    const reopenedJump = within(within(reopened).getByTestId('ref-combo-inline-peek')).getByTestId(
      'reference-peek-jump',
    );
    fireEvent.click(reopenedJump);

    expect(c.selectObject).toHaveBeenCalledTimes(2);
    expect(c.selectObject).toHaveBeenLastCalledWith(scenario.targetB.objectId);
    expect(c.stageChange).not.toHaveBeenCalled();
    expect(c.discardChanges).not.toHaveBeenCalled();
    expect(c.applyField).not.toHaveBeenCalled();
    expect(trigger.textContent).toContain('CtrlA');
  });
});

describe('P1-2: ReferenceTargetPeek closeReasonRef prevents hover focus theft and honors escape/outside/jump', () => {
  test('hover-open then natural hover-leave timer never steals focus from an external input', () => {
    vi.useFakeTimers();
    const scenario = buildScenario();
    const externalParam = makeField('ExternalParam', {
      objectId: scenario.mainObj.objectId,
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '42' } },
    });
    const refField = makeRefField('CtrlRef', {
      objectId: scenario.mainObj.objectId,
      reference: {
        state: 'explicit',
        rawPath: scenario.targetA.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.targetA.objectId },
      },
    });
    const candidates = [
      makeCandidate(
        scenario.targetA.objectId,
        scenario.targetA.shortName,
        scenario.targetA.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: 'CtrlRef' },
      ),
    ];

    const c = makeController({
      objects: scenario.objects,
      fields: [externalParam, refField, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
      referenceCandidates: candidates,
      activeObjectId: scenario.mainObj.objectId,
    });

    const view = render(createElement(ContainerView, { controller: c }));
    const externalInput = view.container.querySelector('#field-ExternalParam');
    const peekBtn = view.getByTestId('ref-peek-trigger-CtrlRef');

    act(() => {
      externalInput.focus();
    });
    expect(document.activeElement).toBe(externalInput);

    // Hover in -> wait for hover-open timer -> Peek opens while focus stays on externalInput
    fireEvent.mouseEnter(peekBtn);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).not.toBeNull();
    expect(document.activeElement).toBe(externalInput);

    // Hover out -> wait for hover-close timer + Radix FocusScope unmount timer -> no focus theft
    fireEvent.mouseLeave(peekBtn);
    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    // FocusScope schedules close autofocus only after the unmount commits.
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(document.activeElement).toBe(externalInput);
    expect(document.activeElement).not.toBe(peekBtn);

    // Escape on pinned Peek restores focus to peekBtn without reopening Peek (even after 0ms timer)
    fireEvent.click(peekBtn);
    const pinnedPop = document.querySelector('[data-testid="reference-peek-popover"]');
    expect(pinnedPop).not.toBeNull();
    fireEvent.keyDown(pinnedPop, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    expect(document.activeElement).toBe(peekBtn);

    // Outside click/focus while pinned respects the new external focus and does not steal back.
    fireEvent.click(peekBtn);
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).not.toBeNull();
    act(() => {
      externalInput.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, cancelable: true }),
      );
      externalInput.focus();
      vi.advanceTimersByTime(10);
    });
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    expect(document.activeElement).toBe(externalInput);

    // Jump closes Peek and hands focus to navigation without stealing back to peekBtn.
    fireEvent.click(peekBtn);
    const jumpPop = document.querySelector('[data-testid="reference-peek-popover"]');
    fireEvent.click(within(jumpPop).getByTestId('reference-peek-jump'));
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(c.selectObject).toHaveBeenCalledWith(scenario.targetA.objectId);
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    expect(document.activeElement).not.toBe(peekBtn);
  });
});

describe('P1-3: empty candidate array and wrong DEST stay unresolved consistently in ParameterCardList and FieldDetails', () => {
  test('classifyReferenceState distinguishes undefined eligibility from empty candidate array []', () => {
    const scenario = buildScenario();
    const proj = {
      objects: scenario.objects,
      fields: scenario.targetFields,
      sources: scenario.sources,
      references: scenario.references,
    };
    const explicitRef = {
      state: 'explicit',
      rawPath: scenario.targetA.path,
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'existing', objectId: scenario.targetA.objectId },
    };

    // Authoritative empty candidate array [] -> unresolved even when target exists in projection
    expect(classifyReferenceState(explicitRef, proj, [])).toEqual({
      status: 'unresolved',
      rawPath: scenario.targetA.path,
      dest: 'ECUC-CONTAINER-VALUE',
      targetId: scenario.targetA.objectId,
      reason: 'not-in-candidates',
    });

    // Eligibility unavailable (undefined) -> resolves by object existence
    expect(classifyReferenceState(explicitRef, proj, undefined)).toMatchObject({
      status: 'resolved',
      rawPath: scenario.targetA.path,
      dest: 'ECUC-CONTAINER-VALUE',
      targetId: scenario.targetA.objectId,
      candidate: null,
    });
  });

  test('editable empty candidates and wrong DEST render unresolved identically in main card and FieldDetails, while read-only without candidate table resolves cleanly', () => {
    const scenario = buildScenario();

    // 1. Editable field with zero eligible candidates while targetA exists in projection
    const emptyCandField = makeRefField('EmptyCandRef', {
      objectId: scenario.mainObj.objectId,
      definitionId: '/AUTOSAR/EcucDefs/CanIf/EmptyCandRef',
      reference: {
        state: 'explicit',
        rawPath: scenario.targetA.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.targetA.objectId },
      },
    });

    // 2. Editable field with valid candidate (ECUC-CONTAINER-VALUE) but reference uses WRONG-DEST
    const wrongDestField = makeRefField('WrongDestRef', {
      objectId: scenario.mainObj.objectId,
      definitionId: '/AUTOSAR/EcucDefs/CanIf/WrongDestRef',
      reference: {
        state: 'explicit',
        rawPath: scenario.targetA.path,
        dest: 'WRONG-DEST',
        target: { kind: 'existing', objectId: scenario.targetA.objectId },
      },
    });

    // 3. Read-only field with no candidate table (candidate eligibility unavailable) -> resolved + Peek
    const readonlyNoTableField = makeRefField('ReadonlyValidRef', {
      objectId: scenario.mainObj.objectId,
      definitionId: '/AUTOSAR/EcucDefs/CanIf/PublishedRef',
      writable: false,
      lock: { reason: 'publishedInformation', editableHint: null },
      reference: {
        state: 'explicit',
        rawPath: scenario.targetB.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.targetB.objectId },
      },
    });

    // 4. Read-only field whose definition DOES have a backend target table, but wrong DEST -> unresolved
    const readonlyWithTableWrongDest = makeRefField('ReadonlyWrongDestRef', {
      objectId: scenario.mainObj.objectId,
      definitionId: '/AUTOSAR/EcucDefs/CanIf/WrongDestRef',
      writable: false,
      lock: { reason: 'readOnlySourceFile', editableHint: 'readonly.arxml' },
      reference: {
        state: 'explicit',
        rawPath: scenario.targetA.path,
        dest: 'WRONG-DEST',
        target: { kind: 'existing', objectId: scenario.targetA.objectId },
      },
    });

    const referenceTargetsByDefinition = {
      '/AUTOSAR/EcucDefs/CanIf/WrongDestRef': [
        {
          targetId: scenario.targetA.objectId,
          shortName: scenario.targetA.shortName,
          path: scenario.targetA.path,
          dest: 'ECUC-CONTAINER-VALUE',
          definitionId: scenario.targetA.definitionId,
        },
      ],
    };

    const allFields = [
      emptyCandField,
      wrongDestField,
      readonlyNoTableField,
      readonlyWithTableWrongDest,
      ...scenario.targetFields,
    ];

    const c = makeController({
      objects: scenario.objects,
      fields: allFields,
      sources: scenario.sources,
      references: scenario.references,
      referenceTargetsByDefinition,
      activeObjectId: scenario.mainObj.objectId,
      activeFieldId: 'EmptyCandRef',
    });

    // Main ParameterCardList checks
    const cardView = render(createElement(ContainerView, { controller: c }));
    const emptyTrigger = cardView.container.querySelector('#field-EmptyCandRef');
    expect(emptyTrigger.getAttribute('data-reference-status')).toBe('unresolved');
    expect(emptyTrigger.textContent).toContain(scenario.targetA.path);
    expect(emptyTrigger.textContent).toContain('ECUC-CONTAINER-VALUE');
    expect(cardView.queryByTestId('ref-peek-trigger-EmptyCandRef')).toBeNull();

    const wrongDestTrigger = cardView.container.querySelector('#field-WrongDestRef');
    expect(wrongDestTrigger.getAttribute('data-reference-status')).toBe('unresolved');
    expect(wrongDestTrigger.textContent).toContain('WRONG-DEST');
    expect(cardView.queryByTestId('ref-peek-trigger-WrongDestRef')).toBeNull();

    expect(cardView.queryByTestId('ref-peek-trigger-ReadonlyValidRef')).not.toBeNull();
    expect(cardView.queryByTestId('ref-peek-trigger-ReadonlyWrongDestRef')).toBeNull();
    expect(
      cardView.container.querySelector(
        '[data-parameter-row="ReadonlyWrongDestRef"] [data-reference-unresolved="true"]',
      ),
    ).not.toBeNull();
    cleanup();

    // FieldDetails in ObjectInspector MUST match ParameterCardList 100% for every single field!
    for (const [fieldId, expectedUnresolved, expectedRawDest] of [
      ['EmptyCandRef', true, 'ECUC-CONTAINER-VALUE'],
      ['WrongDestRef', true, 'WRONG-DEST'],
      ['ReadonlyValidRef', false, 'ECUC-CONTAINER-VALUE'],
      ['ReadonlyWrongDestRef', true, 'WRONG-DEST'],
    ]) {
      const inspView = render(
        createElement(ObjectInspector, {
          controller: makeController({
            objects: scenario.objects,
            fields: allFields,
            sources: scenario.sources,
            references: scenario.references,
            referenceTargetsByDefinition,
            activeObjectId: scenario.mainObj.objectId,
            activeFieldId: fieldId,
          }),
        }),
      );
      const details = inspView.container.querySelector('.field-details');
      expect(details.textContent).toContain(expectedRawDest);
      if (expectedUnresolved) {
        expect(details.querySelector('[data-reference-unresolved="true"]')).not.toBeNull();
        expect(within(details).queryByTestId('ref-peek-trigger')).toBeNull();
      } else {
        expect(details.querySelector('[data-reference-unresolved="true"]')).toBeNull();
        expect(within(details).queryByTestId('ref-peek-trigger')).not.toBeNull();
      }
      cleanup();
    }
  });
});

describe('P2-1: linear O(k * depth) disambiguation matches baseline oracle and caches per projection', () => {
  function naiveDisambiguationOracle(paths) {
    const uniquePaths = [...new Set(paths)];
    const out = new Map();
    if (uniquePaths.length < 2) return out;
    const segs = new Map(
      uniquePaths.map((path) => {
        const parts = path.split('/').filter(Boolean);
        return [path, parts.length > 1 ? parts.slice(0, -1) : []];
      }),
    );
    for (const path of uniquePaths) {
      const own = segs.get(path);
      const others = uniquePaths.filter((p) => p !== path).map((p) => segs.get(p));
      let chosen = null;
      for (let depth = 1; depth <= own.length; depth += 1) {
        const prefix = own.slice(own.length - depth).join('/');
        const collides = others.some(
          (other) =>
            other.length >= depth && other.slice(other.length - depth).join('/') === prefix,
        );
        if (!collides) {
          chosen = prefix;
          break;
        }
      }
      out.set(path, chosen ?? (own.length > 0 ? `/${own.join('/')}` : '/'));
    }
    return out;
  }

  test('produces identical output to the reference algorithm across deep/shallow overlap, root paths, and duplicate-path DESTs, and annotates 2,000 duplicate shortNames in linear time', () => {
    const edgeCases = [
      makeCandidate('r0', 'Leaf', '/Leaf'),
      makeCandidate('r1', 'Leaf', '/Channel/Leaf'),
      makeCandidate('r2', 'Leaf', '/CanIf/Channel/Leaf'),
      makeCandidate('r3', 'Leaf', '/LinIf/Channel/Leaf'),
      makeCandidate('r4', 'Leaf', '/Cfg/CanIf/Channel/Leaf'),
      makeCandidate('r5', 'Leaf', '/Cfg/CanIf/Channel/Leaf', 'I-SIGNAL-I-PDU'),
      makeCandidate('s0', 'SameOnly', '/Cfg/EcuC/SameOnly', 'ECUC-CONTAINER-VALUE'),
      makeCandidate('s1', 'SameOnly', '/Cfg/EcuC/SameOnly', 'I-SIGNAL-I-PDU'),
      makeCandidate('u0', 'Unique', '/Cfg/CanIf/Unique'),
    ];
    const annotatedEdge = annotateReferenceCandidates(edgeCases);
    const leafOracle = naiveDisambiguationOracle(
      edgeCases.filter((item) => item.shortName === 'Leaf').map((item) => item.path),
    );
    for (const item of annotatedEdge.filter((entry) => entry.candidate.shortName === 'Leaf')) {
      expect(item.disambiguationParent).toBe(leafOracle.get(item.candidate.path));
    }
    // Identical path with different DESTs needs no path disambiguation
    for (const item of annotatedEdge.filter((entry) => entry.candidate.shortName === 'SameOnly')) {
      expect(item.disambiguationParent).toBeNull();
      expect(item.disambiguatedLabel).toBe('SameOnly');
    }

    // 2,000 colliding shortNames across 4-segment hierarchies (previously ~1,140ms O(k^2))
    const bulk = [];
    for (let i = 0; i < 2000; i += 1) {
      const mod = `Mod${Math.floor(i / 200)}`;
      const ctrl = `Ctrl${Math.floor(i / 20) % 10}`;
      const sub = `Sub${i % 20}`;
      bulk.push(
        makeCandidate(
          `obj-${i}`,
          'Ch0',
          `/Configuration/${mod}/${ctrl}/${sub}/Ch0`,
          i % 2 === 0 ? 'ECUC-CONTAINER-VALUE' : 'I-SIGNAL-I-PDU',
        ),
      );
    }
    const start = performance.now();
    const annotatedBulk = annotateReferenceCandidates(bulk);
    const elapsedMs = performance.now() - start;

    expect(annotatedBulk).toHaveLength(2000);
    expect(annotatedBulk[0].disambiguatedLabel).toBe('Mod0/Ctrl0/Sub0/Ch0');
    expect(annotatedBulk[1999].disambiguatedLabel).toBe('Mod9/Ctrl9/Sub19/Ch0');
    expect(elapsedMs).toBeLessThan(100);

    // Caching per projection avoids re-annotating across repeated calls / sibling cards
    const proj = {
      objects: [],
      fields: [],
      sources: [],
      references: [],
      referenceCandidates: [],
      referenceTargetsByDefinition: {
        '/AUTOSAR/EcucDefs/BulkRef': bulk,
      },
    };
    const field1 = makeRefField('F1', { definitionId: '/AUTOSAR/EcucDefs/BulkRef' });
    const field2 = makeRefField('F2', { definitionId: '/AUTOSAR/EcucDefs/BulkRef' });
    const first = resolveFieldReferenceCandidates(proj, field1);
    const second = resolveFieldReferenceCandidates(proj, field2);
    expect(first.annotatedCandidates).toBe(second.annotatedCandidates);
    expect(first.eligibleCandidates).toBe(first.annotatedCandidates);
  });
});

describe('P2-2: Issues filter Peek press guard, React.StrictMode overlay counting, and Remove reference lifecycle', () => {
  test('onOverlayOpenChange stays strictly balanced under React.StrictMode for Peek and Combobox', () => {
    vi.useFakeTimers();
    const scenario = buildScenario();
    const refField = makeRefField('CtrlRef', {
      objectId: scenario.mainObj.objectId,
      reference: {
        state: 'explicit',
        rawPath: scenario.targetA.path,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: scenario.targetA.objectId },
      },
    });
    const proj = {
      objects: scenario.objects,
      fields: [refField, ...scenario.targetFields],
      sources: scenario.sources,
      references: scenario.references,
    };

    let peekCount = 0;
    let peekMax = 0;
    const onPeekOverlay = (open) => {
      peekCount += open ? 1 : -1;
      expect(peekCount).toBeGreaterThanOrEqual(0);
      peekMax = Math.max(peekMax, peekCount);
    };

    const peekView = render(
      createElement(
        StrictMode,
        null,
        createElement(ReferenceTargetPeek, {
          projection: proj,
          targetId: scenario.targetA.objectId,
          fieldId: 'CtrlRef',
          onSelectObject: vi.fn(),
          onOverlayOpenChange: onPeekOverlay,
        }),
      ),
    );
    const peekBtn = peekView.getByTestId('ref-peek-trigger-CtrlRef');
    fireEvent.mouseEnter(peekBtn);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(peekCount).toBe(1);
    expect(peekMax).toBe(1);
    fireEvent.mouseLeave(peekBtn);
    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(peekCount).toBe(0);

    // Unmount while open under StrictMode still balances cleanly to 0
    fireEvent.click(peekBtn);
    expect(peekCount).toBe(1);
    peekView.unmount();
    expect(peekCount).toBe(0);

    // Same invariant for SmartReferenceCombobox under StrictMode
    let comboCount = 0;
    const onComboOverlay = (open) => {
      comboCount += open ? 1 : -1;
      expect(comboCount).toBeGreaterThanOrEqual(0);
    };
    const comboView = render(
      createElement(
        StrictMode,
        null,
        createElement(SmartReferenceCombobox, {
          projection: proj,
          field: refField,
          reference: refField.reference,
          candidates: [
            makeCandidate(
              scenario.targetA.objectId,
              scenario.targetA.shortName,
              scenario.targetA.path,
            ),
          ],
          name: 'CtrlRef',
          id: 'field-CtrlRef',
          invalid: false,
          onSelectCandidate: vi.fn(),
          onRemoveReference: vi.fn(),
          onSelectObject: vi.fn(),
          onOverlayOpenChange: onComboOverlay,
        }),
      ),
    );
    fireEvent.click(comboView.container.querySelector('#field-CtrlRef'));
    expect(comboCount).toBe(1);
    comboView.unmount();
    expect(comboCount).toBe(0);
  });

  test.each(['pointerUp', 'pointerCancel'])(
    'releases the Issues pin after a hovered Peek closes following %s outside',
    (release) => {
      vi.useFakeTimers();
      const scenario = buildScenario();
      const field = makeRefField('HoverPeekRef', { provenance: { kind: 'unconfirmed' } });
      const { targetA } = scenario;
      const candidate = makeCandidate(
        targetA.objectId,
        targetA.shortName,
        targetA.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId: field.fieldId },
      );
      const view = render(
        createElement(
          StrictMode,
          null,
          createElement(StatefulContainer, {
            scenario,
            fields: [field],
            referenceCandidates: [candidate],
          }),
        ),
      );
      fireEvent.click(
        view.getByRole('button', {
          name: new RegExp(`^${translate('editor.container.filterIssues')}`),
        }),
      );
      const row = () => view.container.querySelector('[data-parameter-row="HoverPeekRef"]');
      const trigger = row().querySelector('#field-HoverPeekRef');
      act(() => trigger.focus());
      fireEvent.click(trigger);
      fireEvent.click(document.querySelector('[data-candidate-key]'));
      expect(row().querySelector('.status-missing')).toBeNull();
      const filled = row().querySelector('#field-HoverPeekRef');
      expect(document.activeElement).toBe(filled);

      const peek = view.getByTestId('ref-peek-trigger-HoverPeekRef');
      fireEvent.mouseEnter(peek);
      act(() => {
        vi.advanceTimersByTime(120);
      });
      expect(view.queryByTestId('reference-peek-popover')).not.toBeNull();
      fireEvent.pointerDown(peek, { button: 0 });
      act(() => filled.blur());
      expect(document.activeElement).toBe(document.body);
      fireEvent.mouseLeave(peek);
      fireEvent[release](document.body);
      expect(view.queryByTestId('reference-peek-popover')).not.toBeNull();
      expect(row()).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(view.queryByTestId('reference-peek-popover')).toBeNull();
      expect(row()).toBeNull();
    },
  );

  test('protects quick Peek click against blur(null) on a pinned Issues card, releases on drag-out/cancel/Escape/external blur, and handles Remove reference cleanly', async () => {
    const scenario = buildScenario();
    const makeReqMissing = (fieldId) =>
      makeRefField(fieldId, {
        objectId: scenario.mainObj.objectId,
        lowerMultiplicity: 1,
        reference: { state: 'absent' },
        provenance: { kind: 'unconfirmed' },
      });

    const quickField = makeReqMissing('QuickPeekRef');
    const outsidePeekField = makeReqMissing('OutsidePeekRef');
    const dragField = makeReqMissing('DragCancelPeekRef');
    const cancelField = makeReqMissing('PointerCancelPeekRef');
    const winBlurField = makeReqMissing('WindowBlurPeekRef');
    const removeField = makeReqMissing('RemoveFlowRef');
    const healthyCore = makeField('HealthyCore', { objectId: scenario.mainObj.objectId });

    const candidatesFor = (fieldId) => [
      makeCandidate(
        scenario.targetA.objectId,
        scenario.targetA.shortName,
        scenario.targetA.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId },
      ),
      makeCandidate(
        scenario.targetB.objectId,
        scenario.targetB.shortName,
        scenario.targetB.path,
        'ECUC-CONTAINER-VALUE',
        { fieldId },
      ),
    ];

    const view = render(
      createElement(
        StrictMode,
        null,
        createElement(StatefulContainer, {
          scenario,
          fields: [
            quickField,
            outsidePeekField,
            dragField,
            cancelField,
            winBlurField,
            removeField,
            healthyCore,
          ],
          referenceCandidates: [
            ...candidatesFor('QuickPeekRef'),
            ...candidatesFor('OutsidePeekRef'),
            ...candidatesFor('DragCancelPeekRef'),
            ...candidatesFor('PointerCancelPeekRef'),
            ...candidatesFor('WindowBlurPeekRef'),
            ...candidatesFor('RemoveFlowRef'),
          ],
        }),
      ),
    );

    const filterBtn = (key) => view.getByRole('button', { name: new RegExp(`^${translate(key)}`) });
    fireEvent.click(filterBtn('editor.container.filterIssues'));

    // Helper: fill a required missing reference so hasIssue === false and card survives ONLY via pin.
    const fillAndPin = (fieldId) => {
      const trigger = view.container.querySelector(`#field-${fieldId}`);
      act(() => {
        trigger.focus();
      });
      fireEvent.click(trigger);
      const pop = document.querySelector(`[data-testid="ref-combo-popover-${fieldId}"]`);
      fireEvent.click(
        pop.querySelector(
          `[data-candidate-key="${scenario.targetA.objectId}:ECUC-CONTAINER-VALUE"]`,
        ),
      );
      expect(document.querySelector(`[data-testid="ref-combo-popover-${fieldId}"]`)).toBeNull();
      const card = view.container.querySelector(`[data-parameter-row="${fieldId}"]`);
      expect(card).not.toBeNull();
      expect(card.querySelector('.status-missing')).toBeNull();
      expect(document.activeElement).toBe(view.container.querySelector(`#field-${fieldId}`));
      return {
        trigger: view.container.querySelector(`#field-${fieldId}`),
        peekBtn: view.getByTestId(`ref-peek-trigger-${fieldId}`),
      };
    };

    // 1. Full quick-click chain: pointerDown -> mouseDown -> blur(null) -> pointerUp -> mouseUp -> click -> Escape -> external blur
    const quick = fillAndPin('QuickPeekRef');
    fireEvent.pointerDown(quick.peekBtn, { button: 0 });
    fireEvent.mouseDown(quick.peekBtn, { button: 0 });
    fireEvent.blur(quick.trigger, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="QuickPeekRef"]')).not.toBeNull();
    expect(view.getByTestId('ref-peek-trigger-QuickPeekRef')).toBe(quick.peekBtn);

    fireEvent.pointerUp(quick.peekBtn);
    fireEvent.mouseUp(quick.peekBtn);
    fireEvent.click(quick.peekBtn);
    const peekPop = document.querySelector('[data-testid="reference-peek-popover"]');
    expect(peekPop).not.toBeNull();
    expect(view.container.querySelector('[data-parameter-row="QuickPeekRef"]')).not.toBeNull();

    // Escape closes Peek, returns real focus to peekBtn, and keeps card alive
    fireEvent.keyDown(peekPop, { key: 'Escape' });
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    expect(document.activeElement).toBe(quick.peekBtn);
    expect(view.container.querySelector('[data-parameter-row="QuickPeekRef"]')).not.toBeNull();

    // External blur releases pin cleanly -> exits Issues
    fireEvent.blur(quick.peekBtn, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="QuickPeekRef"]')).toBeNull();

    // 1b. Clicking outside the owning card while pinned Peek is open releases pin cleanly
    const outsidePeek = fillAndPin('OutsidePeekRef');
    fireEvent.pointerDown(outsidePeek.peekBtn, { button: 0 });
    fireEvent.blur(outsidePeek.trigger, { relatedTarget: null });
    fireEvent.pointerUp(outsidePeek.peekBtn);
    fireEvent.click(outsidePeek.peekBtn);
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).not.toBeNull();
    // Wait one tick so Radix DismissableLayer attaches its outside pointerdown listener.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      document.body.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }),
      );
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      // DismissableLayer defers synthetic outside clicks to a microtask.
      await Promise.resolve();
    });
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    expect(view.container.querySelector('[data-parameter-row="OutsidePeekRef"]')).toBeNull();

    // 2. Drag-out cancel on Peek button releases pin immediately without opening Peek
    const drag = fillAndPin('DragCancelPeekRef');
    fireEvent.pointerDown(drag.peekBtn, { button: 0 });
    fireEvent.blur(drag.trigger, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="DragCancelPeekRef"]')).not.toBeNull();
    fireEvent.pointerUp(document.body);
    expect(document.querySelector('[data-testid="reference-peek-popover"]')).toBeNull();
    expect(view.container.querySelector('[data-parameter-row="DragCancelPeekRef"]')).toBeNull();

    // 3. pointercancel on Peek button releases pin immediately
    const canceled = fillAndPin('PointerCancelPeekRef');
    fireEvent.pointerDown(canceled.peekBtn, { button: 0 });
    fireEvent.blur(canceled.trigger, { relatedTarget: null });
    expect(
      view.container.querySelector('[data-parameter-row="PointerCancelPeekRef"]'),
    ).not.toBeNull();
    fireEvent.pointerCancel(document.body);
    expect(view.container.querySelector('[data-parameter-row="PointerCancelPeekRef"]')).toBeNull();

    // 4. window blur while pressing Peek button releases pin immediately
    const winBlur = fillAndPin('WindowBlurPeekRef');
    fireEvent.mouseDown(winBlur.peekBtn, { button: 0 });
    fireEvent.blur(winBlur.trigger, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="WindowBlurPeekRef"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(view.container.querySelector('[data-parameter-row="WindowBlurPeekRef"]')).toBeNull();

    // 5. Remove reference lifecycle on a pinned card: restores missing issue, focus returns to trigger, card stays in Issues after blur
    const rm = fillAndPin('RemoveFlowRef');
    fireEvent.click(rm.trigger);
    const rmPop = document.querySelector('[data-testid="ref-combo-popover-RemoveFlowRef"]');
    const rmBtn = within(rmPop).getByTestId('ref-combo-remove-btn');
    fireEvent.click(rmBtn);

    expect(document.querySelector('[data-testid="ref-combo-popover-RemoveFlowRef"]')).toBeNull();
    const rmTriggerAfter = view.container.querySelector('#field-RemoveFlowRef');
    expect(document.activeElement).toBe(rmTriggerAfter);
    expect(rmTriggerAfter.getAttribute('data-reference-status')).toBe('absent');
    expect(view.queryByTestId('ref-peek-trigger-RemoveFlowRef')).toBeNull();
    expect(
      view.container.querySelector('[data-parameter-row="RemoveFlowRef"] .status-missing'),
    ).not.toBeNull();

    // External blur keeps RemoveFlowRef in Issues because it is required-missing again
    fireEvent.blur(rmTriggerAfter, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="RemoveFlowRef"]')).not.toBeNull();
  });
});

describe('P2-3: narrow-viewport inline Peek isolates scrollable body from fixed bottom footer and clamps available height', () => {
  function renderLongPeek(reference) {
    const scenario = buildScenario();
    const longTarget = makeObject('obj-long-target', {
      shortName: 'LongLockedController_0',
      path: '/Configuration/VendorPackage/CommunicationStack/CanIfSubsystem/CanIfCtrlCfgGroup/SubDomain/VeryLongPathSegment_Alpha_Beta_Gamma/LongLockedController_0',
      sourceId: 'src-mcal',
      writable: false,
      lock: {
        reason: 'readOnlySourceFile',
        editableHint:
          'external/mcal/vendor/s32k144/autosar_r24_11/can_driver/VeryLongVendorModule_CanController_EcucValues.arxml#CanController_0',
      },
    });
    const longProps = Array.from({ length: 6 }, (_, index) =>
      makeField(`LongParam_${index}`, {
        objectId: longTarget.objectId,
        definitionId: `/AUTOSAR/EcucDefs/Can/CanController/LongParam_${index}`,
        unit: 'us',
        current: { state: 'explicit', value: { kind: 'integer', lexeme: String(100 + index) } },
      }),
    );
    const refField = makeRefField('LongPeekRef', {
      objectId: scenario.mainObj.objectId,
      reference,
    });

    const c = makeController({
      objects: [scenario.mainObj, longTarget],
      fields: [refField, ...longProps],
      sources: scenario.sources,
      references: [],
      referenceCandidates: [
        makeCandidate(
          longTarget.objectId,
          longTarget.shortName,
          longTarget.path,
          'ECUC-CONTAINER-VALUE',
          { fieldId: 'LongPeekRef' },
        ),
      ],
      activeObjectId: scenario.mainObj.objectId,
    });

    const view = render(createElement(ContainerView, { controller: c }));
    fireEvent.click(view.container.querySelector('#field-LongPeekRef'));
    return { longTarget, popover: view.getByTestId('ref-combo-popover-LongPeekRef') };
  }

  test('keeps a long unresolved path scrollable above search, inline Peek and Remove at narrow widths', () => {
    const rawPath = '/Configuration/' + 'LongBrokenReferenceSegment/'.repeat(80) + 'Missing';
    const { popover, longTarget } = renderLongPeek({
      state: 'explicit',
      rawPath,
      dest: 'ECUC-CONTAINER-VALUE',
      target: null,
    });
    const bar = within(popover).getByTestId('ref-combo-unresolved-bar');
    expect(bar.querySelector('.ref-combo-unresolved-path').textContent).toBe(rawPath);
    const body = bar.nextElementSibling;
    expect(body.querySelector('.ref-combo-search-input')).toBe(document.activeElement);
    expect(body.querySelector('.ref-peek-path').textContent).toBe(longTarget.path);
    const footer = within(body).getByTestId('reference-peek-footer');
    expect(footer.querySelector('.ref-peek-refs')).not.toBeNull();
    expect(within(footer).getByTestId('reference-peek-jump').disabled).toBe(false);
    expect(within(body.nextElementSibling).getByTestId('ref-combo-remove-btn').disabled).toBe(
      false,
    );

    const css = readFileSync(join(SRC, 'features/editing/SmartReferenceCombobox.css'), 'utf8');
    expect(css).toMatch(
      /\.ref-combo-unresolved-bar\s*\{[^}]*max-height:\s*64px;[^}]*overflow-y:\s*auto;/s,
    );
  });

  test('separates long path, source badges, long lock hint, and params inside scrollable body from pinned footer', () => {
    const { longTarget } = renderLongPeek({ state: 'absent' });

    const inlinePeek = document.querySelector('[data-testid="ref-combo-inline-peek"]');
    expect(inlinePeek).not.toBeNull();
    const peekCard = within(inlinePeek).getByTestId('reference-peek-card');
    const peekBody = within(peekCard).getByTestId('reference-peek-body');
    const peekFooter = within(peekCard).getByTestId('reference-peek-footer');

    // Direct 3-zone structure: head -> scrollable body -> pinned footer
    expect([...peekCard.children].map((el) => el.className)).toEqual([
      'ref-peek-head',
      'ref-peek-body',
      'ref-peek-footer',
    ]);
    // Long path, source strip, multi-line lock hint, and key params all live inside scrollable body
    expect(peekBody.querySelector('.ref-peek-path')?.textContent).toBe(longTarget.path);
    expect(peekBody.querySelector('.ref-peek-source')).not.toBeNull();
    expect(peekBody.querySelector('.ref-peek-lock-hint')?.textContent).toBe(
      longTarget.lock.editableHint,
    );
    expect(peekBody.querySelectorAll('.ref-peek-prop-row')).toHaveLength(6);

    // Reference count & Jump button live strictly in pinned footer outside scrollable body
    expect(peekBody.querySelector('[data-testid="reference-peek-jump"]')).toBeNull();
    expect(peekFooter.querySelector('.ref-peek-refs')).not.toBeNull();
    expect(peekFooter.querySelector('[data-testid="reference-peek-jump"]')).not.toBeNull();

    // CSS contract: available-height clamping + flex-column pane + scrollable body + flex:none footer
    const css = readFileSync(join(SRC, 'features/editing/SmartReferenceCombobox.css'), 'utf8');
    expect(css).toMatch(
      /\.ref-combo-popover\s*\{[^}]*max-height:\s*min\([^;]*var\(--radix-popover-content-available-height\b/s,
    );
    expect(css).toMatch(
      /\.ref-peek-popover\s*\{[^}]*max-height:\s*min\([^;]*var\(--radix-popover-content-available-height\b/s,
    );
    expect(css).toMatch(
      /\.ref-combo-peek-pane\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*overflow:\s*hidden;[^}]*min-height:\s*0;/s,
    );
    expect(css).toMatch(
      /\.ref-peek-body\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/s,
    );
    expect(css).toMatch(/\.ref-peek-footer\s*\{[^}]*flex:\s*none;/s);
    expect(css).toMatch(
      /@media\s*\(max-width:\s*1120px\)\s*\{[\s\S]*?\.ref-combo-popover\.has-peek\s+\.ref-combo-body\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/,
    );
  });
});
