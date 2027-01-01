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

export async function verifyArchitectureCardGeometry(page) {
  const report = await page.evaluate(() => {
    const errors = [];
    const visibleCards = [...document.querySelectorAll('.arch-canvas-wrap .mod-card')].filter(
      (card) => {
        const cs = getComputedStyle(card);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        const r = card.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      },
    );
    if (visibleCards.length === 0) {
      errors.push('No visible .mod-card elements found in .arch-canvas-wrap');
    }

    // 1. Visible cards must have non-zero identifier width, single-line nowrap, zero overflow,
    //    and badges staying strictly within card bounds without overlapping the title.
    for (const card of visibleCards) {
      const cardRect = card.getBoundingClientRect();
      const cardId = card.dataset.mod || card.textContent?.trim().slice(0, 32) || 'unknown';
      const nameEl = card.querySelector('.mod-name');
      if (!nameEl) {
        errors.push(`Visible card ${cardId} is missing .mod-name`);
        continue;
      }
      const idEls = [nameEl, ...card.querySelectorAll('.mod-type-path')];
      for (const el of idEls) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || el.clientWidth <= 0 || rect.height <= 0) {
          errors.push(
            `Collapsed identifier in visible card ${cardId}: width=${rect.width.toFixed(1)}, clientWidth=${el.clientWidth}, height=${rect.height.toFixed(1)}`,
          );
          continue;
        }
        const cs = getComputedStyle(el);
        const lineHeight = Number.parseFloat(cs.lineHeight) || 16;
        if (rect.height > lineHeight + 2) {
          errors.push(
            `Wrapped identifier ${cardId} (${el.textContent}): height=${rect.height.toFixed(1)}, lh=${lineHeight}`,
          );
        }
        if (el.scrollWidth > el.clientWidth + 1) {
          errors.push(
            `Overflowed identifier ${cardId} (${el.textContent}): scroll=${el.scrollWidth} > client=${el.clientWidth}`,
          );
        }
        if (rect.left < cardRect.left - 1 || rect.right > cardRect.right + 1) {
          errors.push(
            `Identifier outside card bounds in ${cardId}: [${rect.left.toFixed(1)}, ${rect.right.toFixed(1)}] vs card [${cardRect.left.toFixed(1)}, ${cardRect.right.toFixed(1)}]`,
          );
        }
      }
      const nameRect = nameEl.getBoundingClientRect();
      const headRight = card.querySelector('.mod-head-right');
      if (headRight) {
        const rightRect = headRight.getBoundingClientRect();
        if (rightRect.width > 0 && rightRect.height > 0) {
          if (rightRect.right > cardRect.right + 1 || rightRect.left < cardRect.left - 1) {
            errors.push(
              `Header badge/status overflows card ${cardId}: right=${rightRect.right.toFixed(1)} > cardRight=${cardRect.right.toFixed(1)}`,
            );
          }
          if (nameRect.width > 0 && rightRect.left < nameRect.right - 1) {
            errors.push(
              `Header badge/status overlaps title in ${cardId}: badgeLeft=${rightRect.left.toFixed(1)} < nameRight=${nameRect.right.toFixed(1)}`,
            );
          }
        }
      }
      for (const badge of card.querySelectorAll('.autra-badge')) {
        const bRect = badge.getBoundingClientRect();
        if (bRect.width <= 0 || bRect.height <= 0) continue;
        if (
          bRect.left < cardRect.left - 1 ||
          bRect.right > cardRect.right + 1 ||
          bRect.top < cardRect.top - 1 ||
          bRect.bottom > cardRect.bottom + 1
        ) {
          errors.push(
            `Badge overflows card ${cardId}: [${bRect.left.toFixed(1)}, ${bRect.right.toFixed(1)}] vs card [${cardRect.left.toFixed(1)}, ${cardRect.right.toFixed(1)}]`,
          );
        }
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

    // 3. BSW bottom-edge alignment (<= 1 CSS px) driven by container width & expected layout bands,
    //    never by clustering columns by their own col.bottom (which would mask unaligned columns).
    const stageEl = document.querySelector('.arch-stage');
    const stageWidth = stageEl ? stageEl.getBoundingClientRect().width : 0;
    const roleForCol = (col) => {
      if (col.classList.contains('bsw-col-system')) return 'system';
      if (col.classList.contains('bsw-col-memory')) return 'memory';
      if (col.classList.contains('bsw-col-comm')) return 'comm';
      if (col.classList.contains('bsw-col-io')) return 'io';
      return col.className;
    };
    const colsByRole = new Map();
    for (const col of document.querySelectorAll('.bsw-grid > .bsw-column')) {
      const colRect = col.getBoundingClientRect();
      const cards = [...col.querySelectorAll('.mod-card')].filter(
        (c) => c.getBoundingClientRect().height > 0,
      );
      if (cards.length === 0) continue;
      const lastBottom = cards.reduce(
        (max, c) => Math.max(max, c.getBoundingClientRect().bottom),
        0,
      );
      const role = roleForCol(col);
      colsByRole.set(role, {
        role,
        cls: col.className,
        top: colRect.top,
        bottom: colRect.bottom,
        lastBottom,
        cardCount: cards.length,
      });
    }

    // Expected multi-column alignment bands matching @container arch-stage rules in ArchitectureCanvas.css:
    //   - > 1040px: 4-col single row ('system memory comm io') -> all visible columns align top & bottom
    //   - 841..1040px: 3-col 2-row ('system memory comm' / 'system io comm') -> system, io, comm align bottom
    //   - 441..840px: 2-col ('system memory' / 'comm comm' / 'io io') -> system & memory align row 1 top & bottom
    //   - <= 440px: single-column stack
    const expectedBands = [];
    if (stageWidth > 1040) {
      expectedBands.push({
        label: '4-col BSW row',
        roles: ['system', 'memory', 'comm', 'io'],
        requireSameTop: true,
      });
    } else if (stageWidth > 840) {
      expectedBands.push({
        label: '3-col BSW bottom band',
        roles: ['system', 'io', 'comm'],
        requireSameTop: false,
      });
    } else if (stageWidth > 440) {
      expectedBands.push({
        label: '2-col BSW top band',
        roles: ['system', 'memory'],
        requireSameTop: true,
      });
    }

    let comparedMultiColBands = 0;
    for (const band of expectedBands) {
      const present = band.roles.map((r) => colsByRole.get(r)).filter(Boolean);
      if (present.length < 2) continue;
      comparedMultiColBands += 1;
      if (band.requireSameTop) {
        const minTop = Math.min(...present.map((g) => g.top));
        const maxTop = Math.max(...present.map((g) => g.top));
        if (maxTop - minTop > 2) {
          errors.push(
            `${band.label} top misalignment ${(maxTop - minTop).toFixed(2)}px > 2px: ` +
              present.map((g) => `${g.role}=${g.top.toFixed(1)}`).join(', '),
          );
        }
      }
      const minLast = Math.min(...present.map((g) => g.lastBottom));
      const maxLast = Math.max(...present.map((g) => g.lastBottom));
      if (maxLast - minLast > 1) {
        errors.push(
          `${band.label} bottom drift ${(maxLast - minLast).toFixed(2)}px > 1px: ` +
            present.map((g) => `${g.role}=${g.lastBottom.toFixed(1)}`).join(', '),
        );
      }
    }

    if (stageWidth > 840 && colsByRole.size >= 2 && comparedMultiColBands === 0) {
      errors.push(
        `Expected >= 1 multi-column BSW alignment band at stageWidth=${stageWidth.toFixed(1)}px ` +
          `(present columns: ${[...colsByRole.keys()].join(', ')})`,
      );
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
  await verifyArchitectureCardGeometry(page);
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
