// @vitest-environment jsdom
import { createElement, useState } from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { ContainerView } from '../src/features/editing/ContainerView';
import { fieldState } from '../src/features/project/projectGroups';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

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

function makeMissingRequiredField(fieldId, extra = {}) {
  return makeField(fieldId, {
    lowerMultiplicity: 1,
    current: { state: 'absent' },
    reference: null,
    provenance: { kind: 'unconfirmed' },
    ...extra,
  });
}

function makeController({
  objects = [makeObject('obj-main')],
  fields = [],
  activeObjectId = objects[0]?.objectId ?? null,
  objectSelection = activeObjectId ? [activeObjectId] : [],
  ...extra
} = {}) {
  const savedValues = Object.fromEntries(fields.map((item) => [item.fieldId, fieldState(item)]));
  return withCommands({
    ...initialState(),
    projection: {
      workspaceEpoch: 'ep-1323-pin',
      inputFingerprint: 'fp-1323-pin',
      definitionFingerprint: 'def-1323-pin',
      profile: 'singlecore-ecu-v1',
      release: 'R24-11',
      objects,
      fields,
      diagnostics: [],
      referenceCandidates: [],
      instanceDefinitions: [],
      extensionDefinitions: [],
      validation: [],
      capabilities: [],
      acceptedExtensionDefinitions: [],
      sources: [
        {
          sourceId: 'src-rw',
          path: '/workspace/ecu/canif.arxml',
          readonly: false,
          sha256: 'aa',
          roleHint: 'source',
        },
      ],
      references: [],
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
    selectObject: vi.fn(),
    guardContext: vi.fn(),
    setInspectorTab: vi.fn(),
    openDocument: vi.fn(),
    ...extra,
  });
}

function StatefulContainer({
  objects = [makeObject('obj-main')],
  fields,
  activeObjectId = objects[0]?.objectId ?? null,
  initialChanges = [],
  onApplyField,
  onDiscardChanges,
}) {
  const [changes, setChanges] = useState(initialChanges);
  const [activeFieldId, setActiveFieldId] = useState(null);
  const controller = makeController({
    objects,
    fields,
    activeObjectId,
    objectSelection: activeObjectId ? [activeObjectId] : [],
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
  });
  return createElement(ContainerView, { controller });
}

const filterBtn = (view, key) =>
  view.getByRole('button', { name: new RegExp(`^${translate(key)}`) });
const queryFilterBtn = (view, key) =>
  view.queryByRole('button', { name: new RegExp(`^${translate(key)}`) });

describe('ParameterCardList Issues filter pinning lifecycle', () => {
  test('keeps a focused required-missing field mounted during multi-character typing and releases on ordinary blur, Enter, Escape, and filter switch', () => {
    const reqInt = makeMissingRequiredField('ReqMissingInt');
    const otherReqInt = makeMissingRequiredField('OtherReqMissingInt');
    const thirdReqInt = makeMissingRequiredField('ThirdReqMissingInt');
    const fourthReqInt = makeMissingRequiredField('FourthReqMissingInt');
    const healthyCore = makeField('HealthyCore', { provenance: { kind: 'userExplicit' } });

    // 1. Sole issue field: typing '1' -> '12' -> '128' stays mounted & focused without EmptyState;
    //    ordinary external blur immediately releases the pin so it exits Issues and stays in Changed / All.
    const view = render(createElement(StatefulContainer, { fields: [reqInt, healthyCore] }));
    fireEvent.click(filterBtn(view, 'editor.container.filterIssues'));
    const input = view.container.querySelector('[data-field-id="ReqMissingInt"]');
    expect(input).not.toBeNull();
    act(() => {
      input.focus();
    });
    expect(document.activeElement).toBe(input);

    for (const typed of ['1', '12', '128']) {
      fireEvent.change(input, { target: { value: typed } });
      const liveInput = view.container.querySelector('[data-field-id="ReqMissingInt"]');
      expect(liveInput).toBe(input);
      expect(document.activeElement).toBe(liveInput);
      expect(liveInput.value).toBe(typed);
      expect(view.queryByText(translate('editor.container.noFilterMatch'))).toBeNull();
      expect(queryFilterBtn(view, 'editor.container.filterIssues')).toBeNull();
      expect(
        view.container.querySelector('[data-parameter-row="ReqMissingInt"] .status-missing'),
      ).toBeNull();
    }

    act(() => {
      input.blur();
    });
    expect(view.container.querySelector('[data-parameter-row="ReqMissingInt"]')).toBeNull();
    expect(view.getByText(translate('editor.container.noFilterMatch'))).toBeTruthy();

    fireEvent.click(filterBtn(view, 'editor.container.filterChanged'));
    expect(view.container.querySelector('[data-field-id="ReqMissingInt"]')?.value).toBe('128');
    fireEvent.click(filterBtn(view, 'editor.container.filterAll'));
    expect(view.container.querySelector('[data-field-id="ReqMissingInt"]')?.value).toBe('128');
    cleanup();

    // 2. Enter to apply and relatedTarget-preserving Apply button click both release immediately.
    const onApply = vi.fn();
    const multiView = render(
      createElement(StatefulContainer, {
        fields: [reqInt, otherReqInt, thirdReqInt, healthyCore],
        onApplyField: onApply,
      }),
    );
    fireEvent.click(filterBtn(multiView, 'editor.container.filterIssues'));
    const firstInput = multiView.container.querySelector('[data-field-id="ReqMissingInt"]');
    act(() => {
      firstInput.focus();
    });
    fireEvent.change(firstInput, { target: { value: '1' } });
    fireEvent.change(firstInput, { target: { value: '128' } });
    expect(
      multiView.container.querySelector('[data-parameter-row="ReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.keyDown(firstInput, { key: 'Enter' });
    expect(onApply).toHaveBeenCalledWith('ReqMissingInt');
    expect(multiView.container.querySelector('[data-parameter-row="ReqMissingInt"]')).toBeNull();

    const secondInput = multiView.container.querySelector('[data-field-id="OtherReqMissingInt"]');
    act(() => {
      secondInput.focus();
    });
    fireEvent.change(secondInput, { target: { value: '64' } });
    const applyBtn = multiView.container.querySelector(
      '[data-parameter-row="OtherReqMissingInt"] .param-apply-btn',
    );
    fireEvent.blur(secondInput, { relatedTarget: applyBtn });
    expect(
      multiView.container.querySelector('[data-parameter-row="OtherReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.click(applyBtn);
    expect(onApply).toHaveBeenCalledWith('OtherReqMissingInt');
    expect(
      multiView.container.querySelector('[data-parameter-row="OtherReqMissingInt"]'),
    ).toBeNull();
    cleanup();

    // 3. Explicit filter switch without blur clears the pin so returning to Issues does not keep it.
    const switchView = render(
      createElement(StatefulContainer, { fields: [thirdReqInt, fourthReqInt, healthyCore] }),
    );
    fireEvent.click(filterBtn(switchView, 'editor.container.filterIssues'));
    const thirdInput = switchView.container.querySelector('[data-field-id="ThirdReqMissingInt"]');
    act(() => {
      thirdInput.focus();
    });
    fireEvent.change(thirdInput, { target: { value: '32' } });
    expect(
      switchView.container.querySelector('[data-parameter-row="ThirdReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.click(filterBtn(switchView, 'editor.container.filterAll'));
    fireEvent.click(filterBtn(switchView, 'editor.container.filterIssues'));
    expect(
      switchView.container.querySelector('[data-parameter-row="ThirdReqMissingInt"]'),
    ).toBeNull();
    expect(
      switchView.container.querySelector('[data-parameter-row="FourthReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.click(filterBtn(switchView, 'editor.container.filterChanged'));
    expect(switchView.container.querySelector('[data-field-id="ThirdReqMissingInt"]')?.value).toBe(
      '32',
    );
    cleanup();

    // 4. Escape reverts and releases the pin (both out-of-range draft and re-typed required missing).
    const ranged = makeField('CanBaudRate', {
      minimum: '10',
      maximum: '1000',
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
      provenance: { kind: 'userExplicit' },
    });
    const outOfRangeDraft = {
      op: 'set-value',
      changeId: 'CanBaudRate',
      field: { kind: 'existing', fieldId: 'CanBaudRate' },
      expected: ranged.current,
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '5' } },
    };
    const escView = render(
      createElement(StatefulContainer, {
        fields: [ranged, reqInt],
        initialChanges: [outOfRangeDraft],
      }),
    );
    fireEvent.click(filterBtn(escView, 'editor.container.filterIssues'));
    const baudInput = escView.container.querySelector('[data-field-id="CanBaudRate"]');
    act(() => {
      baudInput.focus();
    });
    fireEvent.change(baudInput, { target: { value: '50' } });
    expect(escView.container.querySelector('[data-parameter-row="CanBaudRate"]')).not.toBeNull();
    fireEvent.keyDown(baudInput, { key: 'Escape' });
    expect(escView.container.querySelector('[data-parameter-row="CanBaudRate"]')).toBeNull();

    const reqInput = escView.container.querySelector('[data-field-id="ReqMissingInt"]');
    act(() => {
      reqInput.focus();
    });
    fireEvent.change(reqInput, { target: { value: '12' } });
    fireEvent.keyDown(reqInput, { key: 'Escape' });
    expect(escView.container.querySelector('[data-field-id="ReqMissingInt"]')?.value).toBe('');
    fireEvent.change(reqInput, { target: { value: '2' } });
    fireEvent.change(reqInput, { target: { value: '256' } });
    expect(escView.container.querySelector('[data-field-id="ReqMissingInt"]')).toBe(reqInput);
    expect(document.activeElement).toBe(reqInput);
    expect(reqInput.value).toBe('256');
  });

  test('protects Apply button click against WebKitGTK blur(relatedTarget === null) across mouseDown and pointerDown sequences while ordinary blur(null) still releases immediately', () => {
    const firstMissing = makeMissingRequiredField('WebkitMouseApply');
    const secondMissing = makeMissingRequiredField('WebkitPointerApply');
    const thirdMissing = makeMissingRequiredField('OrdinaryNullBlur');
    const onApply = vi.fn();

    const view = render(
      createElement(StatefulContainer, {
        fields: [firstMissing, secondMissing, thirdMissing],
        onApplyField: onApply,
      }),
    );
    fireEvent.click(filterBtn(view, 'editor.container.filterIssues'));

    // 1. mouseDown(applyBtn) -> blur(input, { relatedTarget: null }) -> click(applyBtn)
    const firstInput = view.container.querySelector('[data-field-id="WebkitMouseApply"]');
    act(() => {
      firstInput.focus();
    });
    fireEvent.change(firstInput, { target: { value: '1' } });
    fireEvent.change(firstInput, { target: { value: '128' } });
    const firstApplyBtn = view.container.querySelector(
      '[data-parameter-row="WebkitMouseApply"] .param-apply-btn',
    );
    expect(firstApplyBtn).not.toBeNull();

    fireEvent.mouseDown(firstApplyBtn);
    fireEvent.blur(firstInput, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="WebkitMouseApply"]')).not.toBeNull();
    expect(
      view.container.querySelector('[data-parameter-row="WebkitMouseApply"] .param-apply-btn'),
    ).toBe(firstApplyBtn);

    fireEvent.click(firstApplyBtn);
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith('WebkitMouseApply');
    expect(view.container.querySelector('[data-parameter-row="WebkitMouseApply"]')).toBeNull();

    // 2. Full real-browser WebKitGTK sequence: pointerDown -> mouseDown -> blur(null) -> pointerUp(label) -> mouseUp(label) -> click(applyBtn)
    const secondInput = view.container.querySelector('[data-field-id="WebkitPointerApply"]');
    act(() => {
      secondInput.focus();
    });
    fireEvent.change(secondInput, { target: { value: '256' } });
    const secondApplyBtn = view.container.querySelector(
      '[data-parameter-row="WebkitPointerApply"] .param-apply-btn',
    );
    const secondApplyLabel = secondApplyBtn.querySelector('.autra-btn-label') ?? secondApplyBtn;

    fireEvent.pointerDown(secondApplyLabel);
    fireEvent.mouseDown(secondApplyLabel);
    fireEvent.blur(secondInput, { relatedTarget: null });
    expect(
      view.container.querySelector('[data-parameter-row="WebkitPointerApply"]'),
    ).not.toBeNull();
    expect(
      view.container.querySelector('[data-parameter-row="WebkitPointerApply"] .param-apply-btn'),
    ).toBe(secondApplyBtn);

    fireEvent.pointerUp(secondApplyLabel);
    fireEvent.mouseUp(secondApplyLabel);
    expect(
      view.container.querySelector('[data-parameter-row="WebkitPointerApply"]'),
    ).not.toBeNull();

    fireEvent.click(secondApplyBtn);
    expect(onApply).toHaveBeenCalledTimes(2);
    expect(onApply).toHaveBeenLastCalledWith('WebkitPointerApply');
    expect(view.container.querySelector('[data-parameter-row="WebkitPointerApply"]')).toBeNull();

    // 3. Ordinary external blur(null) without pressing the card's Apply button still releases immediately.
    const thirdInput = view.container.querySelector('[data-field-id="OrdinaryNullBlur"]');
    act(() => {
      thirdInput.focus();
    });
    fireEvent.change(thirdInput, { target: { value: '512' } });
    expect(view.container.querySelector('[data-parameter-row="OrdinaryNullBlur"]')).not.toBeNull();
    fireEvent.blur(thirdInput, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="OrdinaryNullBlur"]')).toBeNull();
    expect(onApply).toHaveBeenCalledTimes(2);
  });

  test('releases the pin cleanly when dragging off Apply button to cancel click or when pointercancel/aborted click occurs', () => {
    const dragMouseField = makeMissingRequiredField('DragCancelMouse');
    const pointerCancelField = makeMissingRequiredField('DragPointerCancel');
    const windowReleaseField = makeMissingRequiredField('DragWindowRelease');
    const secondaryBtnField = makeMissingRequiredField('SecondaryBtnBlur');
    const abortedClickField = makeMissingRequiredField('AbortedSameTargetClick');
    const onApply = vi.fn();

    const view = render(
      createElement(StatefulContainer, {
        fields: [
          dragMouseField,
          pointerCancelField,
          windowReleaseField,
          secondaryBtnField,
          abortedClickField,
        ],
        onApplyField: onApply,
      }),
    );
    fireEvent.click(filterBtn(view, 'editor.container.filterIssues'));

    // 1. Drag-out cancel: mouseDown(applyBtn) -> blur(input, null) -> mouseUp(document.body) (no click)
    const dragInput = view.container.querySelector('[data-field-id="DragCancelMouse"]');
    act(() => {
      dragInput.focus();
    });
    fireEvent.change(dragInput, { target: { value: '128' } });
    const dragApplyBtn = view.container.querySelector(
      '[data-parameter-row="DragCancelMouse"] .param-apply-btn',
    );
    fireEvent.mouseDown(dragApplyBtn);
    fireEvent.blur(dragInput, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="DragCancelMouse"]')).not.toBeNull();

    fireEvent.mouseUp(document.body);
    expect(onApply).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-parameter-row="DragCancelMouse"]')).toBeNull();

    // 2. pointercancel fallback: pointerDown(applyBtn) -> blur(input, null) -> pointerCancel(document.body)
    const cancelInput = view.container.querySelector('[data-field-id="DragPointerCancel"]');
    act(() => {
      cancelInput.focus();
    });
    fireEvent.change(cancelInput, { target: { value: '64' } });
    const cancelApplyBtn = view.container.querySelector(
      '[data-parameter-row="DragPointerCancel"] .param-apply-btn',
    );
    fireEvent.pointerDown(cancelApplyBtn);
    fireEvent.blur(cancelInput, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="DragPointerCancel"]')).not.toBeNull();

    fireEvent.pointerCancel(document.body);
    expect(onApply).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-parameter-row="DragPointerCancel"]')).toBeNull();

    // 3. Releasing onto window (non-Node EventTarget) cleans up safely without throwing.
    const winInput = view.container.querySelector('[data-field-id="DragWindowRelease"]');
    act(() => {
      winInput.focus();
    });
    fireEvent.change(winInput, { target: { value: '48' } });
    const winApplyBtn = view.container.querySelector(
      '[data-parameter-row="DragWindowRelease"] .param-apply-btn',
    );
    fireEvent.mouseDown(winApplyBtn);
    fireEvent.blur(winInput, { relatedTarget: null });
    expect(view.container.querySelector('[data-parameter-row="DragWindowRelease"]')).not.toBeNull();
    fireEvent.mouseUp(window);
    expect(onApply).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-parameter-row="DragWindowRelease"]')).toBeNull();

    // 4. Secondary mouse button on Apply does not arm the click guard.
    const secInput = view.container.querySelector('[data-field-id="SecondaryBtnBlur"]');
    act(() => {
      secInput.focus();
    });
    fireEvent.change(secInput, { target: { value: '16' } });
    const secApplyBtn = view.container.querySelector(
      '[data-parameter-row="SecondaryBtnBlur"] .param-apply-btn',
    );
    fireEvent.mouseDown(secApplyBtn, { button: 2 });
    fireEvent.blur(secInput, { relatedTarget: null });
    expect(onApply).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-parameter-row="SecondaryBtnBlur"]')).toBeNull();

    // 5. Same-target mouseUp without subsequent click (e.g., implicit touch capture) releases on next tick.
    vi.useFakeTimers();
    const abortInput = view.container.querySelector('[data-field-id="AbortedSameTargetClick"]');
    act(() => {
      abortInput.focus();
    });
    fireEvent.change(abortInput, { target: { value: '32' } });
    const abortApplyBtn = view.container.querySelector(
      '[data-parameter-row="AbortedSameTargetClick"] .param-apply-btn',
    );
    fireEvent.mouseDown(abortApplyBtn);
    fireEvent.blur(abortInput, { relatedTarget: null });
    fireEvent.mouseUp(abortApplyBtn);
    expect(
      view.container.querySelector('[data-parameter-row="AbortedSameTargetClick"]'),
    ).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(onApply).not.toHaveBeenCalled();
    expect(
      view.container.querySelector('[data-parameter-row="AbortedSameTargetClick"]'),
    ).toBeNull();

    // Complete drafts remain safely preserved in Changed.
    fireEvent.click(filterBtn(view, 'editor.container.filterChanged'));
    expect(view.container.querySelector('[data-field-id="DragCancelMouse"]')?.value).toBe('128');
    expect(view.container.querySelector('[data-field-id="DragPointerCancel"]')?.value).toBe('64');
    expect(view.container.querySelector('[data-field-id="AbortedSameTargetClick"]')?.value).toBe(
      '32',
    );
  });

  test('releases pin and clears draft synchronously when reverting via context menu on a pinned fixed field', () => {
    const ranged = makeField('CanBaudRate', {
      minimum: '10',
      maximum: '1000',
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
      provenance: { kind: 'userExplicit' },
    });
    const otherMissing = makeMissingRequiredField('OtherMissing');
    const outOfRangeDraft = {
      op: 'set-value',
      changeId: 'CanBaudRate',
      field: { kind: 'existing', fieldId: 'CanBaudRate' },
      expected: ranged.current,
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '5' } },
    };
    const onDiscard = vi.fn();

    const view = render(
      createElement(StatefulContainer, {
        fields: [ranged, otherMissing],
        initialChanges: [outOfRangeDraft],
        onDiscardChanges: onDiscard,
      }),
    );

    // Switch to Issues, focus CanBaudRate, fix out-of-range '5' -> valid '50' (pinned while editing).
    fireEvent.click(filterBtn(view, 'editor.container.filterIssues'));
    const baudInput = view.container.querySelector('[data-field-id="CanBaudRate"]');
    act(() => {
      baudInput.focus();
    });
    fireEvent.change(baudInput, { target: { value: '50' } });
    const baudCard = view.container.querySelector('[data-parameter-row="CanBaudRate"]');
    expect(baudCard).not.toBeNull();
    expect(baudInput.value).toBe('50');

    // Open right-click context menu on the pinned card and select Revert.
    fireEvent.contextMenu(baudCard);
    const menu = document.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    const revertItem = within(menu).getByText(translate('editor.container.revert'));
    fireEvent.click(revertItem);

    // Draft and pin clear synchronously: card exits Issues, Changed filter disappears, All shows committed '500'.
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledWith('CanBaudRate');
    expect(view.container.querySelector('[data-parameter-row="CanBaudRate"]')).toBeNull();
    expect(view.container.querySelector('[data-parameter-row="OtherMissing"]')).not.toBeNull();
    expect(queryFilterBtn(view, 'editor.container.filterChanged')).toBeNull();

    fireEvent.click(filterBtn(view, 'editor.container.filterAll'));
    expect(view.container.querySelector('[data-field-id="CanBaudRate"]')?.value).toBe('500');
  });

  test('releases pin when switching away from the owning object so returning does not resurrect the pin while keeping the draft in Changed and All', () => {
    const objA = makeObject('obj-a');
    const objB = makeObject('obj-b');
    const fields = [
      makeMissingRequiredField('ReqMissingA', { objectId: 'obj-a' }),
      makeMissingRequiredField('OtherMissingA', { objectId: 'obj-a' }),
      makeField('HealthyA', { objectId: 'obj-a', provenance: { kind: 'userExplicit' } }),
      makeMissingRequiredField('ReqMissingB', { objectId: 'obj-b' }),
      makeField('HealthyB', { objectId: 'obj-b', provenance: { kind: 'userExplicit' } }),
    ];

    const view = render(
      createElement(StatefulContainer, {
        objects: [objA, objB],
        fields,
        activeObjectId: 'obj-a',
      }),
    );

    // Pin ReqMissingA under Issues on obj-a and type a complete multi-character draft ('1' -> '12' -> '128').
    fireEvent.click(filterBtn(view, 'editor.container.filterIssues'));
    const inputA = view.container.querySelector('[data-field-id="ReqMissingA"]');
    act(() => {
      inputA.focus();
    });
    for (const typed of ['1', '12', '128']) {
      fireEvent.change(inputA, { target: { value: typed } });
    }
    expect(view.container.querySelector('[data-parameter-row="ReqMissingA"]')).not.toBeNull();

    // Switch away to obj-b without explicitly blurring first.
    view.rerender(
      createElement(StatefulContainer, {
        objects: [objA, objB],
        fields,
        activeObjectId: 'obj-b',
      }),
    );
    expect(view.container.querySelector('[data-parameter-row="ReqMissingB"]')).not.toBeNull();
    expect(view.container.querySelector('[data-parameter-row="ReqMissingA"]')).toBeNull();

    // Switch back to obj-a: old pin must NOT resurrect in Issues, while complete draft stays in Changed & All.
    view.rerender(
      createElement(StatefulContainer, {
        objects: [objA, objB],
        fields,
        activeObjectId: 'obj-a',
      }),
    );
    expect(view.container.querySelector('[data-parameter-row="ReqMissingA"]')).toBeNull();
    expect(view.container.querySelector('[data-parameter-row="OtherMissingA"]')).not.toBeNull();

    fireEvent.click(filterBtn(view, 'editor.container.filterChanged'));
    expect(view.container.querySelector('[data-field-id="ReqMissingA"]')?.value).toBe('128');

    fireEvent.click(filterBtn(view, 'editor.container.filterAll'));
    expect(view.container.querySelector('[data-field-id="ReqMissingA"]')?.value).toBe('128');
  });
});
