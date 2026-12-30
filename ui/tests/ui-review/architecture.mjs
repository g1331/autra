import assert from 'node:assert/strict';

async function geometry(page) {
  return page.evaluate(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    return {
      application: rect('.arch-layer').top,
      canvas: rect('.arch-canvas-wrap').top,
      strip: rect('.arch-flow-strip').height,
    };
  });
}

export async function verifyArchitecturePaths(page) {
  const cards = page.locator('.arch-canvas-wrap [data-mod]');
  const label = page.locator('.arch-flow-text');
  const idle = await label.innerText();
  let longest = '';
  for (const card of await cards.all()) {
    // Scroll before measuring so scrolling a tall canvas cannot hide a layout shift.
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const before = await geometry(page);
    await card.hover();
    const name = await card.getAttribute('data-mod');
    assert.deepEqual(await geometry(page), before, name + ' hover');
    const text = await label.innerText();
    if (text.length > longest.length) longest = text;
    if (name === 'Det') assert.notEqual(text, idle);
    if (text !== idle) {
      assert.equal(await label.getAttribute('data-tooltip-label'), text);
      assert.equal(
        await label.evaluate((el) => el.scrollHeight === el.clientHeight),
        true,
        name + ' wrapped',
      );
    }
    await page.mouse.move(0, 0);
    assert.deepEqual(await geometry(page), before, name + ' leave');
    assert.equal(await label.innerText(), idle);
  }
  assert.ok(longest.length > idle.length);
}

export async function verifyArchitectureFocus(page) {
  const lin = page.locator('[data-mod="LinTrcv"]');
  assert.equal(await lin.getAttribute('data-present'), 'false');
  // A layout change can place the card under a stationary mouse without a move.
  await lin.dispatchEvent('mouseover');
  assert.equal(
    await lin.evaluate((el) => el.matches(':focus-visible,.path-origin,.path-active')),
    false,
  );
  await page.locator('[data-mod="LinIf"]').focus();
  const before = await geometry(page);
  await page.keyboard.press('Tab');
  assert.equal(
    await lin.evaluate(
      (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none',
    ),
    true,
  );
  assert.deepEqual(await geometry(page), before);
}
