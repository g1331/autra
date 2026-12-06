import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  catalogResultReady,
  projectObjectsReady,
  sampleDomQuery,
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
    await assert.rejects(
      sampleDomQuery('Promise.reject(new Error("query failed"))'),
      /query failed/,
    );
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
