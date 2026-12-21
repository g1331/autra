import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  catalogResultReady,
  collapsiblesSettled,
  findButton,
  findSelectOption,
  isSelectTrigger,
  projectObjectsReady,
  readVirtualCodeWindow,
  sampleDomQuery,
  selectPopoverOpen,
  splitSourceLines,
  stableClickPoint,
  standardInspectionReady,
  virtualCodeWindowMatches,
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
  assert.equal(catalogResultReady(makeSection([{}], [makeButton('接纳扩展定义')]), 0), false);
  assert.equal(
    catalogResultReady(makeSection([], [makeButton('接纳扩展定义', { ariaDisabled: 'true' })]), 0),
    false,
  );
  assert.equal(
    catalogResultReady(makeSection([], [makeButton('接纳扩展定义', { disabled: true })]), 0),
    false,
  );
  assert.equal(catalogResultReady(makeSection([], [makeButton('接纳扩展定义')]), 0), true);
  assert.equal(catalogResultReady(makeSection([{}], [makeButton('接纳扩展定义')]), 1), true);
});

test('splitSourceLines and virtualCodeWindowMatches verify VirtualCodeViewer rows and line count', () => {
  assert.deepEqual(splitSourceLines(''), ['']);
  assert.deepEqual(splitSourceLines('<AR/>\r\n\r\n<END/>\r\n'), ['<AR/>', '', '<END/>']);

  const makeRow = (line, codeText) => ({
    dataset: { line: String(line) },
    getAttribute: (name) => (name === 'data-line' ? String(line) : null),
    querySelector: (selector) => (selector === '.vcv-code' ? { textContent: codeText } : null),
  });
  const makeViewerDoc = ({ meta = '3 行', rows = [] } = {}) => {
    const viewer = {
      querySelector: (selector) => (selector === '.vcv-meta' ? { textContent: meta } : null),
    };
    const viewport = {
      closest: (selector) => (selector === '[data-testid="virtual-code-viewer"]' ? viewer : null),
      querySelectorAll: (selector) => (selector === '.vcv-row' ? rows : []),
    };
    return {
      querySelector: (selector) => (selector === '[aria-label="完整源原文"]' ? viewport : null),
    };
  };

  const expected = ['<AR/>', '', '<END/>'];
  const goodDoc = makeViewerDoc({
    meta: '3 行',
    rows: [makeRow(1, '<AR/>'), makeRow(2, '\u00a0'), makeRow(3, '<END/>')],
  });
  assert.deepEqual(readVirtualCodeWindow(goodDoc), {
    meta: '3 行',
    rows: [
      { line: 1, text: '<AR/>' },
      { line: 2, text: '' },
      { line: 3, text: '<END/>' },
    ],
  });
  assert.equal(virtualCodeWindowMatches(goodDoc, expected), true);
  assert.equal(
    virtualCodeWindowMatches(
      makeViewerDoc({
        meta: '3 行',
        rows: [makeRow(1, '<AR/>'), makeRow(2, '\u00a0')],
      }),
      expected,
    ),
    true,
  );
  assert.equal(
    virtualCodeWindowMatches(
      makeViewerDoc({ meta: '2 行', rows: [makeRow(1, '<AR/>'), makeRow(2, '\u00a0')] }),
      expected,
    ),
    false,
  );
  assert.equal(
    virtualCodeWindowMatches(
      makeViewerDoc({ meta: '3 行', rows: [makeRow(1, '<WRONG/>')] }),
      expected,
    ),
    false,
  );
  assert.equal(
    virtualCodeWindowMatches(
      makeViewerDoc({ meta: '3 行', rows: [makeRow(2, '\u00a0')] }),
      expected,
    ),
    false,
  );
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

test('collapsiblesSettled rejects mid-transition, inert, or animated collapsible panels', () => {
  const makePanel = ({
    open = 'true',
    inert = false,
    height = 120,
    scrollHeight = 120,
    runningAnimation = false,
    hidden = false,
    closedAncestor = false,
  } = {}) => ({
    dataset: { open },
    getClientRects: () => [{}],
    closest: (selector) => (selector === '[hidden]' && hidden ? {} : null),
    parentElement: {
      closest: (selector) =>
        selector === '.collapsible-grid[data-open="false"]' && closedAncestor ? {} : null,
    },
    hasAttribute: (name) => name === 'inert' && inert,
    getAnimations: () => (runningAnimation ? [{ playState: 'running' }] : []),
    querySelector: (selector) =>
      selector === '.collapsible-grid-inner'
        ? { scrollHeight, getBoundingClientRect: () => ({ height }) }
        : null,
  });
  const container = (panels, enclosing = null) => ({
    querySelectorAll: (selector) => (selector === '.collapsible-grid' ? panels : []),
    closest: (selector) => (selector === '.collapsible-grid' ? enclosing : null),
  });

  assert.equal(collapsiblesSettled(null), true);
  assert.equal(collapsiblesSettled(container([makePanel()])), true);
  assert.equal(
    collapsiblesSettled(container([makePanel({ open: 'false', height: 0, scrollHeight: 120 })])),
    true,
  );
  assert.equal(
    collapsiblesSettled(container([makePanel({ open: 'true', height: 48, scrollHeight: 160 })])),
    false,
  );
  assert.equal(
    collapsiblesSettled(container([makePanel({ open: 'false', height: 40, scrollHeight: 160 })])),
    false,
  );
  assert.equal(collapsiblesSettled(container([makePanel({ inert: true })])), false);
  assert.equal(collapsiblesSettled(container([makePanel({ runningAnimation: true })])), false);
  assert.equal(
    collapsiblesSettled(
      container([makePanel({ open: 'true', height: 0, scrollHeight: 120, closedAncestor: true })]),
    ),
    true,
  );
  assert.equal(
    collapsiblesSettled(container([], makePanel({ open: 'true', height: 40, scrollHeight: 120 }))),
    false,
  );
});

test('stableClickPoint requires stationary geometry across frames, hit-testing, and settled collapsibles', async () => {
  const makeDoc = ({ hit = null, width = 1280, height = 800 } = {}) => ({
    defaultView: {
      innerWidth: width,
      innerHeight: height,
      requestAnimationFrame: (callback) => {
        callback();
        return 1;
      },
    },
    elementFromPoint: () => hit,
  });
  const makeButton = (rects, { disabled = false, inert = false } = {}) => {
    let index = 0;
    const button = {
      disabled,
      scrolled: false,
      getAttribute: () => null,
      getClientRects: () => [{}],
      closest: (selector) => (selector.includes('[inert]') && inert ? {} : null),
      scrollIntoView: () => {
        button.scrolled = true;
      },
      contains: (node) => node === button,
      getBoundingClientRect: () => rects[Math.min(index++, rects.length - 1)],
    };
    return button;
  };

  const stationaryRect = { x: 100, y: 200, left: 100, top: 200, width: 80, height: 32 };
  const stableButton = makeButton([stationaryRect, stationaryRect]);
  const point = await stableClickPoint(
    () => stableButton,
    makeDoc({ hit: stableButton }),
    () => true,
  );
  assert.equal(stableButton.scrolled, true);
  assert.deepEqual(point, { x: 140, y: 216 });

  const movingButton = makeButton([
    { x: 100, y: 200, left: 100, top: 200, width: 80, height: 32 },
    { x: 100, y: 224, left: 100, top: 224, width: 80, height: 32 },
  ]);
  assert.equal(
    await stableClickPoint(
      () => movingButton,
      makeDoc({ hit: movingButton }),
      () => true,
    ),
    null,
  );

  const obscuredButton = makeButton([stationaryRect, stationaryRect]);
  assert.equal(
    await stableClickPoint(
      () => obscuredButton,
      makeDoc({ hit: { tagName: 'DIV' } }),
      () => true,
    ),
    null,
  );

  const unsettledButton = makeButton([stationaryRect, stationaryRect]);
  assert.equal(
    await stableClickPoint(
      () => unsettledButton,
      makeDoc({ hit: unsettledButton }),
      () => false,
    ),
    null,
  );

  const inertButton = makeButton([stationaryRect, stationaryRect], { inert: true });
  assert.equal(
    await stableClickPoint(
      () => inertButton,
      makeDoc({ hit: inertButton }),
      () => true,
    ),
    null,
  );

  const previousDocument = globalThis.document;
  globalThis.document = stubDocument();
  try {
    const sample = await sampleDomQuery('Promise.resolve({ x: 140, y: 216 })');
    assert.equal(sample.value, true);
    assert.deepEqual(sample.point, { x: 140, y: 216 });
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
