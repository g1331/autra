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

async function verifyArchitectureCardGeometry(page) {
  const report = await page.evaluate(() => {
    const errors = [];
    // 1. Single-line non-wrapping identifiers, no horizontal clipping, and short names intact
    for (const el of document.querySelectorAll(
      '.arch-canvas-wrap .mod-name, .arch-canvas-wrap .mod-type-path',
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const cs = getComputedStyle(el);
      const lineHeight = Number.parseFloat(cs.lineHeight) || 16;
      if (rect.height > lineHeight + 2) {
        errors.push(
          `Wrapped identifier ${el.textContent}: height=${rect.height}, lh=${lineHeight}`,
        );
      }
      if (el.scrollWidth > el.clientWidth + 1) {
        errors.push(
          `Overflowed identifier ${el.textContent}: scroll=${el.scrollWidth} > client=${el.clientWidth}`,
        );
      }
    }
    const osek = document.querySelector('.arch-canvas-wrap [data-mod="OsekNm"] .mod-name');
    if (osek && osek.getBoundingClientRect().width > 0 && osek.textContent !== 'OsekNm') {
      errors.push(`Short module name OsekNm unexpectedly truncated to "${osek.textContent}"`);
    }
    // 2. Unconfigured cards keep opacity: 1
    for (const card of document.querySelectorAll('.arch-canvas-wrap .mod-card.is-unconfigured')) {
      const op = getComputedStyle(card).opacity;
      if (op !== '1') {
        errors.push(`Unconfigured card ${card.dataset.mod} has opacity=${op}, expected 1`);
      }
    }
    // 3. BSW bottom-edge alignment (<= 1 CSS px across columns sharing a layout row)
    const cols = [...document.querySelectorAll('.bsw-grid > .bsw-column')]
      .map((col) => {
        const colRect = col.getBoundingClientRect();
        const cards = [...col.querySelectorAll('.mod-card')].filter(
          (c) => c.getBoundingClientRect().height > 0,
        );
        const lastBottom = cards.reduce(
          (max, c) => Math.max(max, c.getBoundingClientRect().bottom),
          0,
        );
        return {
          cls: col.className,
          top: colRect.top,
          bottom: colRect.bottom,
          lastBottom,
          cardCount: cards.length,
        };
      })
      .filter((c) => c.cardCount > 0);
    // Group columns sharing the same bottom edge of their grid track (within 2px)
    const bottomGroups = [];
    for (const col of cols) {
      let group = bottomGroups.find((g) => Math.abs(g[0].bottom - col.bottom) <= 2);
      if (!group) {
        group = [];
        bottomGroups.push(group);
      }
      group.push(col);
    }
    for (const group of bottomGroups) {
      if (group.length < 2) continue;
      const minLast = Math.min(...group.map((g) => g.lastBottom));
      const maxLast = Math.max(...group.map((g) => g.lastBottom));
      if (maxLast - minLast > 1) {
        errors.push(
          `BSW row bottom drift ${(maxLast - minLast).toFixed(2)}px > 1px: ` +
            group.map((g) => `${g.cls}=${g.lastBottom.toFixed(1)}`).join(', '),
        );
      }
    }
    return errors;
  });
  assert.deepEqual(report, []);
}

export async function verifyArchitecturePaths(page) {
  await verifyArchitectureCardGeometry(page);
  const cards = page.locator('.arch-canvas-wrap [data-mod]');
  const label = page.locator('.arch-flow-text');
  const idle = await label.innerText();
  assert.equal(await label.getAttribute('data-tooltip-label'), null);
  assert.equal((await geometry(page)).strip, 24);
  let longest = '';
  let longestCard;
  for (const card of await cards.all()) {
    // Scroll before measuring so scrolling a tall canvas cannot hide a layout shift.
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const before = await geometry(page);
    await card.hover();
    const name = await card.getAttribute('data-mod');
    assert.deepEqual(await geometry(page), before, name + ' hover');
    const text = await label.innerText();
    if (text.length > longest.length) {
      longest = text;
      longestCard = card;
    }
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
  // Force actual clipping even on wide screens. The pointer cannot leave the
  // originating card to read the tooltip without also clearing the path.
  await page.locator('.arch-flow-chain').evaluate((el) => {
    el.style.maxWidth = '160px';
  });
  await longestCard.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const before = await geometry(page);
  const checkOverflow = async () => {
    assert.equal(await label.evaluate((el) => el.scrollWidth > el.clientWidth), true);
    const tip = page.getByRole('tooltip', { name: longest, exact: true });
    await tip.waitFor({ state: 'visible' });
    assert.deepEqual(await geometry(page), before);
  };
  await longestCard.hover();
  await checkOverflow();
  await page.mouse.move(0, 0);
  await longestCard.focus();
  await checkOverflow();
}

export async function verifyArchitectureFocus(page) {
  const lin = page.locator('[data-mod="LinTrcv"]');
  assert.equal(await lin.getAttribute('data-present'), 'false');
  const style = () =>
    lin.evaluate((el) => {
      const { borderColor, backgroundColor, opacity } = getComputedStyle(el);
      return { borderColor, backgroundColor, opacity };
    });
  const idle = await style();
  await lin.hover();
  assert.equal(await lin.evaluate((el) => el.matches(':hover')), true);
  await lin.evaluate(async (el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished)),
  );
  assert.deepEqual(await style(), idle);
  await page.mouse.move(0, 0);
  // A layout change can place the card under a stationary mouse without a move.
  const det = page.locator('[data-mod="Det"]');
  assert.equal(await det.getAttribute('data-present'), 'false');
  await det.dispatchEvent('mouseover');
  assert.equal(await det.evaluate((el) => el.matches('.path-origin')), false);
  await det.hover();
  assert.equal(await det.evaluate((el) => el.matches('.path-origin')), true);
  assert.equal((await geometry(page)).strip, 24);
  await page.mouse.move(0, 0);
  assert.equal(
    await lin.evaluate((el) => el.matches(':focus-visible,.path-origin,.path-active')),
    false,
  );
  await page.locator('[data-mod="LinIf"]').focus();
  const before = await geometry(page);
  assert.equal(before.strip, 24);
  await page.keyboard.press('Tab');
  assert.equal(
    await lin.evaluate(
      (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none',
    ),
    true,
  );
  assert.deepEqual(await geometry(page), before);
}
