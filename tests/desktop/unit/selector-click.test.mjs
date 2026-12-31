import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  containerObjectFocused,
  createSelectorClick,
  fieldClickPoint,
  fieldDisclosureSettled,
  fieldPresent,
  importFormReady,
  objectFocusSettled,
  objectRowClickPoint,
  ownedLogByTail,
  ownedLogDisclosureClickPoint,
  probeInputTarget,
  selectorClickPoint,
  selectOptionClickPoint,
  selectPopoverClosed,
  setInputTargetValue,
  treeObjectVisible,
} from '../support/workbench.mjs';
import { findSelectOption, sampleDomQuery } from '../support/readiness.mjs';

test('desktop journeys leave pointer dispatch to stable workbench helpers', async () => {
  const desktop = new URL('../', import.meta.url);
  const journeys = (await readdir(desktop)).filter((name) => name.endsWith('.test.mjs'));
  assert.ok(journeys.length);
  for (const name of journeys) {
    const source = await readFile(new URL(name, desktop), 'utf8');
    assert.doesNotMatch(source, /\bpointer\s*\(/, `${name}: use click or clickSelector`);
  }
});

test('selector clicks wait for settled panels, stationary bounds and an unobstructed center', async () => {
  let moving = true;
  let covered = true;
  let animating = true;
  let frames = 0;
  let scrolls = 0;
  const target = {
    getClientRects: () => [{}],
    scrollIntoView: () => scrolls++,
    getBoundingClientRect() {
      const x = moving ? frames * 20 : 100;
      return { x, left: x, y: 10, top: 10, width: 40, height: 20 };
    },
  };
  const panel = {
    getClientRects: () => [{}],
    closest: () => null,
    getAnimations: () => (animating ? [{ playState: 'running' }] : []),
    querySelector: () => null,
  };
  const document = {
    defaultView: { requestAnimationFrame: (callback) => callback(++frames) },
    querySelector: (selector) => (selector === '.mod-card' ? target : null),
    querySelectorAll: (selector) => (selector === '.collapsible-grid' ? [panel] : []),
    elementFromPoint: () => (covered ? null : target),
  };
  const sample = runInNewContext(`(${sampleDomQuery})`, { document });
  const clicks = [];
  const until = async (expression, description, _timeout, _probe, fnArgs) => {
    assert.equal(description, 'actual target ready and stable: .mod-card');
    assert.ok(!expression.includes('.mod-card'), 'selector must travel in fnArgs, not JS source');
    assert.deepEqual(fnArgs, ['.mod-card']);
    assert.equal((await sample(expression, fnArgs)).value, false);
    assert.equal(scrolls, 0);
    animating = false;
    assert.equal((await sample(expression, fnArgs)).value, false);
    covered = false;
    assert.equal((await sample(expression, fnArgs)).value, false);
    moving = false;
    return (await sample(expression, fnArgs)).point;
  };
  const clickSelector = createSelectorClick(until, (x, y) => clicks.push([x, y]));
  await clickSelector('.mod-card');
  assert.equal(scrolls, 3);
  assert.equal(frames, 5);
  assert.deepEqual(clicks, [[120, 20]]);
});

test('selector clicks keep data in WebDriver args and reject expression targets', async () => {
  const trickySelector = '[data-testid="a\\"b</script>\u2028"]';
  const makeTarget = (x, y) => ({
    getClientRects: () => [{}],
    scrollIntoView: () => {},
    getBoundingClientRect: () => ({ x, left: x, y, top: y, width: 20, height: 10 }),
  });
  const stringTarget = makeTarget(10, 20);
  const resolverTarget = makeTarget(90, 100);
  const document = {
    defaultView: { requestAnimationFrame: (callback) => callback() },
    querySelector: (selector) => (selector === trickySelector ? stringTarget : null),
    querySelectorAll: () => [],
    elementFromPoint: (x) => (x < 40 ? stringTarget : resolverTarget),
    __resolverTarget: resolverTarget,
  };
  const sample = runInNewContext(`(${sampleDomQuery})`, { document });
  const observedCalls = [];
  const clicks = [];
  const until = async (expression, description, _timeout, _probe, fnArgs) => {
    observedCalls.push({ expression, description, fnArgs });
    return (await sample(expression, fnArgs)).point;
  };
  const clickSelector = createSelectorClick(until, (x, y) => clicks.push([x, y]));

  await clickSelector(trickySelector);
  await assert.rejects(clickSelector({ expression: 'document.__resolverTarget' }), TypeError);
  await assert.rejects(
    clickSelector({ resolver: selectorClickPoint, description: 'missing args' }),
    TypeError,
  );
  await clickSelector({
    resolver: '(key) => document[key].getBoundingClientRect()',
    args: ['__resolverTarget'],
    description: 'parameterized resolver target',
  });

  assert.equal(observedCalls.length, 2);
  assert.ok(
    !observedCalls[0].expression.includes('</script>'),
    'string selector must not be interpolated into JS source',
  );
  assert.deepEqual(observedCalls[0].fnArgs, [trickySelector]);
  assert.equal(
    observedCalls[1].description,
    'actual target ready and stable: parameterized resolver target',
  );
  assert.deepEqual(observedCalls[1].fnArgs, ['__resolverTarget']);
  assert.deepEqual(clicks, [
    [20, 25],
    [90, 100],
  ]);
});

function makeBoxElement({ x, y, width = 40, height = 20, attrs = {}, props = {} }) {
  const element = {
    disabled: false,
    readOnly: false,
    tagName: 'BUTTON',
    dataset: {},
    textContent: '',
    getClientRects: () => [{ width, height }],
    scrollIntoView: () => {},
    getBoundingClientRect: () => ({
      x,
      left: x,
      y,
      top: y,
      right: x + width,
      bottom: y + height,
      width,
      height,
    }),
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    closest: () => null,
    contains: (node) => node === element,
    ...props,
  };
  return element;
}

function makeCollapsiblePanel(state) {
  return {
    dataset: {
      get open() {
        return state.open ? 'true' : 'false';
      },
    },
    getClientRects: () => [{}],
    closest: () => null,
    hasAttribute: (name) => name === 'inert' && state.inert,
    getAnimations: () => (state.animating ? [{ playState: 'running' }] : []),
    querySelector: (selector) =>
      selector === '.collapsible-grid-inner'
        ? {
            scrollHeight: 120,
            getBoundingClientRect: () => ({ height: state.height }),
          }
        : null,
  };
}

test('production fieldClickPoint normalizes label whitespace, strips nested controls, and respects collapsiblesSettled', async () => {
  const panelState = { animating: true, open: true, inert: false, height: 120 };
  const panel = makeCollapsiblePanel(panelState);
  const projectInput = makeBoxElement({
    x: 100,
    y: 40,
    width: 80,
    height: 24,
    props: { tagName: 'INPUT' },
  });
  const langCombo = makeBoxElement({
    x: 200,
    y: 80,
    width: 60,
    height: 30,
    attrs: { role: 'combobox' },
  });
  const suffixInput = makeBoxElement({
    x: 300,
    y: 120,
    width: 50,
    height: 20,
    props: { tagName: 'INPUT' },
  });

  function makeLabel({ ownText, nestedTexts = [], leading = false, control }) {
    return {
      cloneNode() {
        const texts = leading ? [...nestedTexts, ownText] : [ownText, ...nestedTexts];
        const nestedNodes = nestedTexts.map((nested) => ({
          remove() {
            const idx = texts.indexOf(nested);
            if (idx >= 0) texts.splice(idx, 1);
          },
        }));
        return {
          querySelectorAll(selector) {
            return selector === 'input,select,textarea,button,option' ? nestedNodes : [];
          },
          get textContent() {
            return texts.join(' ');
          },
        };
      },
      querySelector(selector) {
        return selector === 'input,select,textarea,button[role="combobox"]' ? control : null;
      },
    };
  }

  const labels = [
    makeLabel({
      ownText: '工程名称',
      nestedTexts: ['帮助'],
      leading: true,
      control: projectInput,
    }),
    makeLabel({
      ownText: '  工程\n\t 名称  ',
      nestedTexts: ['嵌套按钮文本', '隐藏选项'],
      control: projectInput,
    }),
    makeLabel({
      ownText: '界面语言设置',
      nestedTexts: [],
      control: suffixInput,
    }),
    makeLabel({
      ownText: '界面语言 (必填)',
      nestedTexts: ['当前值'],
      control: langCombo,
    }),
  ];

  const targets = [projectInput, langCombo, suffixInput];
  const document = {
    defaultView: { innerWidth: 1280, innerHeight: 800, requestAnimationFrame: (cb) => cb() },
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector === 'label') return labels;
      if (selector === '.collapsible-grid') return [panel];
      return [];
    },
    elementFromPoint: (x, y) =>
      targets.find((el) => {
        const rect = el.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      }) ?? null,
  };
  const sample = runInNewContext(`(${sampleDomQuery})`, { document });

  // Unsettled collapsible panel must block clicks even when the label matches.
  assert.equal((await sample(fieldClickPoint, ['工程 名称'])).value, false);

  panelState.animating = false;
  const exact = await sample(fieldClickPoint, ['工程 名称']);
  assert.equal(exact.value, true);
  assert.deepEqual({ ...exact.point }, { x: 140, y: 52 });

  // Leading-word prefix ("界面语言 ") matches "界面语言 (必填)" rather than "界面语言设置".
  const prefixed = await sample(fieldClickPoint, ['界面语言']);
  assert.equal(prefixed.value, true);
  assert.deepEqual({ ...prefixed.point }, { x: 230, y: 95 });

  // Nested control text is stripped so it cannot match as a label name.
  const project = await sample(fieldClickPoint, ['工程名称']);
  assert.deepEqual({ ...project.point }, { x: 140, y: 52 });
  assert.equal((await sample(fieldClickPoint, ['帮助'])).value, false);
  assert.equal((await sample(fieldClickPoint, ['嵌套按钮文本'])).value, false);
});

test('field waits check the control, import dialog and disclosure separately', async () => {
  const name = 'ARXML 路径（每行一份）';
  const state = { open: false, inert: false, animating: false, height: 0 };
  const panel = makeCollapsiblePanel(state);
  const section = {
    querySelectorAll: (selector) => (selector === '.collapsible-grid' ? [panel] : []),
  };
  panel.closest = (selector) => (selector === '.start-form-section' ? section : null);
  const area = { closest: (selector) => (selector === '.collapsible-grid' ? panel : null) };
  const label = {
    cloneNode: () => ({ textContent: name, querySelectorAll: () => [] }),
    querySelector: () => area,
  };
  let dialogOpen = true;
  const document = {
    querySelector: (selector) => (selector === '[role=dialog]' && dialogOpen ? {} : null),
    querySelectorAll: (selector) => (selector === 'label' ? [label] : []),
  };
  const sample = runInNewContext(`(${sampleDomQuery})`, { document });
  assert.equal((await sample(fieldPresent, ['工程名称'])).value, false);
  assert.equal((await sample(fieldPresent, [name])).value, true);
  assert.equal((await sample(importFormReady, [name])).value, false);
  dialogOpen = false;
  assert.equal((await sample(importFormReady, ['missing'])).value, false);
  assert.equal((await sample(importFormReady, [name])).value, true);

  assert.equal((await sample(fieldDisclosureSettled, [name])).value, false);
  state.open = true;
  state.height = 120;
  state.inert = true;
  assert.equal((await sample(fieldDisclosureSettled, [name])).value, false);
  state.inert = false;
  state.animating = true;
  assert.equal((await sample(fieldDisclosureSettled, [name])).value, false);
  state.animating = false;
  assert.equal((await sample(fieldDisclosureSettled, ['missing'])).value, false);
  assert.equal((await sample(fieldDisclosureSettled, [name])).value, true);
});

test('production selectOptionClickPoint passes (document, value) to findSelectOption and matches options', async () => {
  const panelState = { animating: false, open: true, inert: true, height: 120 };
  const panel = makeCollapsiblePanel(panelState);
  const disabledOpt = makeBoxElement({
    x: 40,
    y: 40,
    width: 120,
    height: 24,
    attrs: { role: 'option', 'aria-disabled': 'true', 'data-select-option-value': 'en' },
    props: { textContent: 'English' },
  });
  const valueOpt = makeBoxElement({
    x: 40,
    y: 70,
    width: 120,
    height: 24,
    attrs: { role: 'option', 'data-select-option-value': 'en' },
    props: { textContent: 'English (US)' },
  });
  const textOpt = makeBoxElement({
    x: 40,
    y: 100,
    width: 120,
    height: 24,
    attrs: { role: 'option' },
    props: { textContent: '  简体中文  ' },
  });
  const offscreenListbox = makeBoxElement({
    x: 0,
    y: -400,
    width: 160,
    height: 120,
    props: {
      querySelectorAll: () => [
        makeBoxElement({
          x: 0,
          y: -380,
          width: 120,
          height: 24,
          attrs: { role: 'option', 'data-select-option-value': 'ghost' },
        }),
      ],
    },
  });
  const visibleListbox = makeBoxElement({
    x: 30,
    y: 30,
    width: 160,
    height: 120,
    props: {
      querySelectorAll: (selector) =>
        selector === '[role=option]' ? [disabledOpt, valueOpt, textOpt] : [],
    },
  });
  const document = {
    defaultView: { innerWidth: 1280, innerHeight: 800, requestAnimationFrame: (cb) => cb() },
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector === '.select-content[role=listbox]') return [offscreenListbox, visibleListbox];
      if (selector === '.collapsible-grid') return [panel];
      return [];
    },
    elementFromPoint: (x, y) =>
      [valueOpt, textOpt].find((el) => {
        const rect = el.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      }) ?? null,
  };

  // Counterexample: swapping (document, value) parameter order fails immediately.
  assert.throws(() => findSelectOption('en', document), TypeError);
  assert.equal(findSelectOption(document, 'en'), valueOpt);

  const sample = runInNewContext(`(${sampleDomQuery})`, { document });

  // Inert open collapsible refuses click until settled.
  assert.equal((await sample(selectOptionClickPoint, ['en'])).value, false);

  panelState.inert = false;
  const byValue = await sample(selectOptionClickPoint, ['en']);
  assert.equal(byValue.value, true);
  assert.deepEqual({ ...byValue.point }, { x: 100, y: 82 });

  const byText = await sample(selectOptionClickPoint, ['简体中文']);
  assert.equal(byText.value, true);
  assert.deepEqual({ ...byText.point }, { x: 100, y: 112 });

  // Off-screen Popper listbox option must not be matched.
  assert.equal((await sample(selectOptionClickPoint, ['ghost'])).value, false);
});

test('production objectRowClickPoint prefers tree nodes, falls back to table rows, and gates on collapsiblesSettled', async () => {
  const panelState = { animating: false, open: true, inert: false, height: 60 };
  const panel = makeCollapsiblePanel(panelState);
  const treeName = makeBoxElement({ x: 20, y: 50, width: 100, height: 20 });
  const bothRowLink = makeBoxElement({ x: 260, y: 50, width: 100, height: 20 });
  const tableOnlyLink = makeBoxElement({ x: 260, y: 90, width: 120, height: 22 });

  const treeNodes = [
    {
      dataset: { objectId: 'obj-both' },
      querySelector: (selector) => (selector === '.tree-name' ? treeName : null),
    },
  ];
  const tableRows = [
    {
      dataset: { objectRow: 'obj-both' },
      querySelector: (selector) => (selector === 'button.table-link' ? bothRowLink : null),
    },
    {
      dataset: { objectRow: 'obj-pkg' },
      querySelector: (selector) => (selector === 'button.table-link' ? tableOnlyLink : null),
    },
  ];

  const targets = [treeName, bothRowLink, tableOnlyLink];
  const document = {
    defaultView: { innerWidth: 1280, innerHeight: 800, requestAnimationFrame: (cb) => cb() },
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector === '[role=tree] [data-object-id]') return treeNodes;
      if (selector === '[data-object-row]') return tableRows;
      if (selector === '.collapsible-grid') return [panel];
      return [];
    },
    elementFromPoint: (x, y) =>
      targets.find((el) => {
        const rect = el.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      }) ?? null,
  };
  const sample = runInNewContext(`(${sampleDomQuery})`, { document });

  // Height mismatch (60 vs scrollHeight 120) means collapsible is still transitioning -> blocked.
  assert.equal((await sample(objectRowClickPoint, ['obj-both'])).value, false);

  panelState.height = 120;
  // Tree node takes precedence over table row when both exist.
  const preferred = await sample(objectRowClickPoint, ['obj-both']);
  assert.equal(preferred.value, true);
  assert.deepEqual({ ...preferred.point }, { x: 70, y: 60 });

  // AR-PACKAGE missing from tree falls back to object table row button.
  const fallback = await sample(objectRowClickPoint, ['obj-pkg']);
  assert.equal(fallback.value, true);
  assert.deepEqual({ ...fallback.point }, { x: 320, y: 101 });

  assert.equal((await sample(objectRowClickPoint, ['obj-missing'])).value, false);
});

test('production selectorClickPoint and extracted input/object/owned-log resolvers run with parameterized fnArgs', async () => {
  const panelState = { animating: true, open: true, inert: false, height: 120 };
  const panel = makeCollapsiblePanel(panelState);
  let popoverVisible = true;
  let comboExpanded = 'true';
  let currentTitle = 'other-id';
  let currentRowActive = false;
  let dialogOpen = false;
  let inputEvents = [];
  let currentInputValue = '';

  const comboButton = makeBoxElement({
    x: 10,
    y: 10,
    width: 80,
    height: 24,
    props: {
      tagName: 'BUTTON',
      getAttribute: (name) => {
        if (name === 'role') return 'combobox';
        if (name === 'aria-expanded') return comboExpanded;
        return null;
      },
    },
  });
  const textInput = makeBoxElement({
    x: 10,
    y: 50,
    width: 100,
    height: 24,
    props: {
      tagName: 'INPUT',
      focused: false,
      focus() {
        this.focused = true;
      },
      dispatchEvent(event) {
        inputEvents.push(event.type);
      },
    },
  });
  const disabledInput = makeBoxElement({
    x: 10,
    y: 90,
    width: 100,
    height: 24,
    props: { tagName: 'INPUT', disabled: true },
  });
  const disclosureTrigger = makeBoxElement({ x: 300, y: 200, width: 60, height: 24 });
  const trickyTail = 'line 1 </script> "quote" \u2028 end';
  const ownedLogNode = {
    querySelector: (selector) => (selector === 'pre' ? { textContent: trickyTail } : null),
    closest: (selector) =>
      selector === '.disclosure'
        ? {
            querySelector: (inner) => (inner === '.disclosure-trigger' ? disclosureTrigger : null),
          }
        : null,
  };
  const treeName = makeBoxElement({ x: 40, y: 140, width: 80, height: 20 });

  const document = {
    defaultView: { innerWidth: 1280, innerHeight: 800, requestAnimationFrame: (cb) => cb() },
    querySelector: (selector) => {
      if (selector === '[aria-label="语言"]') return comboButton;
      if (selector === '[data-field="name"]') return textInput;
      if (selector === '[data-field="locked"]') return disabledInput;
      if (selector === '.select-content[role=listbox]') return popoverVisible ? {} : null;
      if (selector === '[data-object-title]') return { dataset: { objectTitle: currentTitle } };
      if (selector === '[role=dialog],[role=alertdialog]') return dialogOpen ? {} : null;
      return null;
    },
    querySelectorAll: (selector) => {
      if (selector === '.collapsible-grid') return [panel];
      if (selector === '[role=tree] [data-object-id]')
        return [{ dataset: { objectId: 'obj-1' }, querySelector: () => treeName }];
      if (selector === '[data-object-row]')
        return [
          {
            dataset: { objectRow: 'obj-1' },
            getAttribute: (name) =>
              name === 'aria-current' && currentRowActive ? 'true' : 'false',
          },
        ];
      if (selector === '.owned-log') return [ownedLogNode];
      return [];
    },
    elementFromPoint: (x, y) =>
      [comboButton, disclosureTrigger].find((el) => {
        const rect = el.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      }) ?? null,
  };

  class FakeEvent {
    constructor(type, init) {
      this.type = type;
      this.bubbles = Boolean(init?.bubbles);
    }
  }
  const HTMLInputElement = {
    prototype: {},
  };
  Object.defineProperty(HTMLInputElement.prototype, 'value', {
    configurable: true,
    set(val) {
      currentInputValue = val;
    },
  });
  const HTMLTextAreaElement = { prototype: HTMLInputElement.prototype };

  const context = { document, Event: FakeEvent, HTMLInputElement, HTMLTextAreaElement };
  const sample = runInNewContext(`(${sampleDomQuery})`, context);
  const evalFn = (expr, args) => runInNewContext(expr, context)(...args);

  // selectorClickPoint rejects while animating and returns center once settled.
  assert.equal((await sample(selectorClickPoint, ['[aria-label="语言"]'])).value, false);
  panelState.animating = false;
  assert.deepEqual(
    { ...(await sample(selectorClickPoint, ['[aria-label="语言"]'])).point },
    { x: 50, y: 22 },
  );

  // probeInputTarget, setInputTargetValue, and selectPopoverClosed.
  assert.equal(evalFn(probeInputTarget, ['selector', '[aria-label="语言"]', '语言']), true);
  assert.equal(evalFn(probeInputTarget, ['selector', '[data-field="name"]', 'name']), false);
  assert.throws(
    () => evalFn(probeInputTarget, ['selector', '[data-field="locked"]', 'locked']),
    /Actual input not editable: locked/,
  );
  assert.equal(
    evalFn(setInputTargetValue, ['selector', '[data-field="name"]', 'name', 'hello</script>']),
    true,
  );
  assert.equal(textInput.focused, true);
  assert.equal(currentInputValue, 'hello</script>');
  assert.deepEqual(inputEvents, ['input']);

  assert.equal(
    (await sample(selectPopoverClosed, ['selector', '[aria-label="语言"]'])).value,
    false,
  );
  popoverVisible = false;
  assert.equal(
    (await sample(selectPopoverClosed, ['selector', '[aria-label="语言"]'])).value,
    false,
  );
  comboExpanded = 'false';
  assert.equal(
    (await sample(selectPopoverClosed, ['selector', '[aria-label="语言"]'])).value,
    true,
  );

  // selectObject wait conditions.
  assert.equal((await sample(treeObjectVisible, ['obj-1'])).value, true);
  assert.equal((await sample(treeObjectVisible, ['obj-2'])).value, false);
  assert.equal((await sample(objectFocusSettled, ['obj-1'])).value, false);
  currentRowActive = true;
  assert.equal((await sample(objectFocusSettled, ['obj-1'])).value, true);
  currentRowActive = false;
  dialogOpen = true;
  assert.equal((await sample(objectFocusSettled, ['obj-1'])).value, true);
  dialogOpen = false;
  assert.equal((await sample(containerObjectFocused, ['obj-1'])).value, false);
  currentTitle = 'obj-1';
  assert.equal((await sample(containerObjectFocused, ['obj-1'])).value, true);

  // owned-log lookup and disclosure click point with special characters in tail.
  assert.equal(evalFn(ownedLogByTail, [trickyTail]), ownedLogNode);
  const triggerPoint = await sample(ownedLogDisclosureClickPoint, [trickyTail]);
  assert.equal(triggerPoint.value, true);
  assert.deepEqual({ ...triggerPoint.point }, { x: 330, y: 212 });
});
