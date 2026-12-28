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
  const until = async (expression) => {
    assert.equal((await sample(expression)).value, false);
    assert.equal(scrolls, 0);
    animating = false;
    assert.equal((await sample(expression)).value, false);
    covered = false;
    assert.equal((await sample(expression)).value, false);
    moving = false;
    return (await sample(expression)).point;
  };
  const clickSelector = createSelectorClick(until, (x, y) => clicks.push([x, y]));
  await clickSelector('.mod-card');
  assert.equal(scrolls, 3);
  assert.equal(frames, 5);
  assert.deepEqual(clicks, [[120, 20]]);
});
