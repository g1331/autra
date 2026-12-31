import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createSelectorClick } from '../support/workbench.mjs';
import { sampleDomQuery } from '../support/readiness.mjs';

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

test('selector clicks keep special characters in WebDriver args and preserve object target modes', async () => {
  const trickySelector = '[data-testid="a\\"b</script>\u2028"]';
  const makeTarget = (x, y) => ({
    getClientRects: () => [{}],
    scrollIntoView: () => {},
    getBoundingClientRect: () => ({ x, left: x, y, top: y, width: 20, height: 10 }),
  });
  const stringTarget = makeTarget(10, 20);
  const exprTarget = makeTarget(50, 60);
  const resolverTarget = makeTarget(90, 100);
  const document = {
    defaultView: { requestAnimationFrame: (callback) => callback() },
    querySelector: (selector) => (selector === trickySelector ? stringTarget : null),
    querySelectorAll: () => [],
    elementFromPoint: (x) => (x < 40 ? stringTarget : x < 80 ? exprTarget : resolverTarget),
    __exprTarget: exprTarget,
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
  await clickSelector({
    expression: 'document.__exprTarget',
    description: 'custom expression target',
  });
  await clickSelector({
    resolver: '(key) => document[key].getBoundingClientRect()',
    args: ['__resolverTarget'],
    description: 'parameterized resolver target',
  });

  assert.equal(observedCalls.length, 3);
  assert.ok(
    !observedCalls[0].expression.includes('</script>'),
    'string selector must not be interpolated into JS source',
  );
  assert.deepEqual(observedCalls[0].fnArgs, [trickySelector]);
  assert.equal(
    observedCalls[1].description,
    'actual target ready and stable: custom expression target',
  );
  assert.equal(observedCalls[1].fnArgs, undefined);
  assert.deepEqual(observedCalls[2].fnArgs, ['__resolverTarget']);
  assert.deepEqual(clicks, [
    [20, 25],
    [60, 65],
    [90, 100],
  ]);
});
