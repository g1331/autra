import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  catalogResultReady,
  findButton,
  findSelectOption,
  isSelectTrigger,
  projectObjectsReady,
  sampleDomQuery,
  selectPopoverOpen,
  standardInspectionReady,
} from '../support/readiness.mjs';

function stubDocument(matches = {}, lists = {}) {
  return {
    querySelector: (selector) => matches[selector] ?? null,
    querySelectorAll: (selector) => lists[selector] ?? [],
  };
}

test('projectObjectsReady requires tabs and object rows with start-page absent', () => {
  assert.equal(projectObjectsReady(stubDocument({ '.start-page': {} })), false);
  assert.equal(projectObjectsReady(stubDocument({ '.document-tabs': {} })), false);
  assert.equal(
    projectObjectsReady(
      stubDocument({ '.document-tabs': {}, '.tree-content [data-object-id]': {} }),
    ),
    true,
  );
});

test('standardInspectionReady requires an enabled integration editor input', () => {
  assert.equal(standardInspectionReady(stubDocument()), false);
  assert.equal(
    standardInspectionReady(
      stubDocument({
        '[aria-label="标准输入工作区"] .integration-fields label:first-child input:not(:disabled)':
          {},
      }),
    ),
    true,
  );
});

test('catalogResultReady checks row count and enabled accept button', () => {
  const makeButton = (text, { disabled = false, ariaDisabled = null } = {}) => ({
    textContent: text,
    disabled,
    getAttribute: (name) => (name === 'aria-disabled' ? ariaDisabled : null),
  });
  const makeSection = (rows, buttons) => ({
    querySelectorAll: (selector) => (selector === 'button' ? buttons : rows),
  });

  assert.equal(catalogResultReady(null, 0), false);
  assert.equal(catalogResultReady(makeSection([{}], [makeButton('接纳扩展定义…')]), 0), false);
  assert.equal(
    catalogResultReady(makeSection([], [makeButton('接纳扩展定义…', { ariaDisabled: 'true' })]), 0),
    false,
  );
  assert.equal(
    catalogResultReady(makeSection([], [makeButton('接纳扩展定义…', { disabled: true })]), 0),
    false,
  );
  assert.equal(catalogResultReady(makeSection([], [makeButton('接纳扩展定义…')]), 0), true);
  assert.equal(catalogResultReady(makeSection([{}], [makeButton('接纳扩展定义…')]), 1), true);
});

test('sampleDomQuery evaluates sync and async predicates and snapshots DOM state', async () => {
  const previousDocument = globalThis.document;
  const statusNode = { textContent: 'Inspecting' };
  const inputNode = {
    disabled: true,
    value: '1104',
    closest: () => ({ textContent: 'Receive' }),
  };
  globalThis.document = stubDocument(
    {
      '#operation-status': statusNode,
      '.integration-fields input:not(:disabled)': null,
      input: inputNode,
    },
    {
      '[role=status]': [statusNode],
      '.integration-fields input': [inputNode],
    },
  );
  try {
    const syncSample = await sampleDomQuery(
      'document.querySelector(".integration-fields input:not(:disabled)")',
    );
    assert.equal(syncSample.value, false);
    assert.equal(syncSample.uiOperation, 'Inspecting');
    assert.deepEqual(syncSample.statuses, ['Inspecting']);
    assert.deepEqual(syncSample.editors, [{ label: 'Receive', disabled: true, value: '1104' }]);

    assert.equal((await sampleDomQuery('document.querySelector("input")')).value, true);
    assert.equal((await sampleDomQuery('Promise.resolve(false)')).value, false);
    assert.equal((await sampleDomQuery('Promise.resolve(true)')).value, true);
    assert.equal((await sampleDomQuery('(expected) => expected === "1104"', ['1104'])).value, true);
    assert.equal(
      (await sampleDomQuery('(expected) => expected === "1104"', ['9999'])).value,
      false,
    );
    await assert.rejects(
      sampleDomQuery('Promise.reject(new Error("query failed"))'),
      /query failed/,
    );
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('isSelectTrigger distinguishes Radix Select buttons from cmdk combobox inputs', () => {
  const makeNode = (tagName, role) => ({
    tagName,
    getAttribute: (name) => (name === 'role' ? role : null),
  });
  assert.equal(isSelectTrigger(null), false);
  assert.equal(isSelectTrigger(makeNode('BUTTON', 'combobox')), true);
  assert.equal(isSelectTrigger(makeNode('INPUT', 'combobox')), false);
  assert.equal(isSelectTrigger(makeNode('INPUT', null)), false);
  assert.equal(isSelectTrigger(makeNode('BUTTON', null)), false);
  assert.equal(isSelectTrigger(makeNode('SELECT', null)), false);
});

test('findSelectOption requires a viewport-positioned Radix listbox and enabled matching option', () => {
  const makeOption = ({ value, text, disabled = false, hidden = false, rects = [{}] }) => ({
    textContent: text,
    getClientRects: () => rects,
    closest: (selector) => (selector === '[hidden]' && hidden ? {} : null),
    getAttribute: (name) => {
      if (name === 'data-select-option-value') return value;
      if (name === 'aria-disabled') return disabled ? 'true' : null;
      return null;
    },
  });
  const makeListbox = (rect, options) => ({
    getClientRects: () => [{}],
    closest: () => null,
    getBoundingClientRect: () => rect,
    querySelectorAll: (selector) => (selector === '[role=option]' ? options : []),
  });
  const positionedRect = { top: 120, left: 200, bottom: 240, right: 360, width: 160, height: 120 };
  const offscreenRect = { top: -240, left: 0, bottom: -120, right: 160, width: 160, height: 120 };

  const darkOption = makeOption({ value: 'dark', text: '深色' });
  const disabledOption = makeOption({ value: 'locked', text: '锁定', disabled: true });

  const unpositionedDoc = {
    defaultView: { innerWidth: 1280, innerHeight: 800 },
    querySelectorAll: (selector) =>
      selector === '.select-content[role=listbox]'
        ? [makeListbox(offscreenRect, [darkOption])]
        : [],
  };
  assert.equal(findSelectOption(unpositionedDoc, 'dark'), null);

  const positionedDoc = {
    defaultView: { innerWidth: 1280, innerHeight: 800 },
    querySelector: (selector) => (selector === '.select-content[role=listbox]' ? {} : null),
    querySelectorAll: (selector) =>
      selector === '.select-content[role=listbox]'
        ? [makeListbox(positionedRect, [darkOption, disabledOption])]
        : [],
  };
  assert.equal(findSelectOption(positionedDoc, 'dark'), darkOption);
  assert.equal(findSelectOption(positionedDoc, '深色'), darkOption);
  assert.equal(findSelectOption(positionedDoc, 'locked'), null);
  assert.equal(selectPopoverOpen(positionedDoc), true);
  assert.equal(selectPopoverOpen(stubDocument()), false);
});

test('findButton matches visible button label or aria-label without auxiliary kbd/small text', () => {
  const makeButton = ({ text, ariaLabel = null, hidden = false, rects = [{}] }) => ({
    getClientRects: () => rects,
    closest: (selector) => (selector === '[hidden]' && hidden ? {} : null),
    getAttribute: (name) => (name === 'aria-label' ? ariaLabel : null),
    cloneNode: () => ({
      textContent: text,
      querySelectorAll: () => [],
    }),
  });
  const saveButton = makeButton({ text: '保存', ariaLabel: '保存工程' });
  const hiddenButton = makeButton({ text: '隐藏', hidden: true });
  const root = {
    querySelectorAll: (selector) => (selector === 'button' ? [hiddenButton, saveButton] : []),
  };

  assert.equal(findButton(null, '保存'), null);
  assert.equal(findButton(root, '保存'), saveButton);
  assert.equal(findButton(root, '保存工程'), saveButton);
  assert.equal(findButton(root, '隐藏'), null);
});
