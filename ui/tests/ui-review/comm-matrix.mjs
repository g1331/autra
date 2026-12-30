import assert from 'node:assert/strict';
import { auditDomHardAssertions, LEFT_ACCENT_AUDIT_SELECTORS } from './assertions.mjs';

// Serialized by Playwright and exercised with synthetic clipped rows in Vitest.
export function auditDraftViewport(doc = document) {
  const table = doc.querySelector('.comm-signals-table-wrap');
  const bar = doc.querySelector('.comm-stage .batch-bar');
  const buttons = [...bar.querySelectorAll('.batch-actions button')];
  const wrap = table.getBoundingClientRect();
  const viewport = doc.querySelector('.document-content').getBoundingClientRect();
  const compact = getComputedStyle(table.querySelector('table')).display === 'block';
  const top = Math.max(
    viewport.top,
    wrap.top,
    compact ? 0 : table.querySelector('th').getBoundingClientRect().bottom,
  );
  const bottom = Math.min(viewport.bottom, wrap.bottom, bar.getBoundingClientRect().top);
  const rows = [...table.querySelectorAll('tbody tr[data-signal-row]')].filter((row) => {
    const rect = row.getBoundingClientRect();
    return rect.height > 0 && rect.top >= top && rect.bottom <= bottom;
  });
  const problems = [];
  if (rows.length < (compact ? 1 : 3))
    problems.push('Only ' + rows.length + ' complete signal rows');
  if (compact) {
    const selected = rows.find((row) => row.classList.contains('selected'));
    for (const selector of [
      '[data-field-id$="-ini"]',
      '.comm-first-timeout-input',
      '.comm-sig-scale-text',
    ]) {
      const rect = selected?.querySelector(selector)?.getBoundingClientRect();
      if (!rect || !rect.height || rect.top < top || rect.bottom > bottom)
        problems.push('Clipped ' + selector);
    }
  }
  if (buttons.length !== 2) problems.push('Expected preview and revert buttons');
  for (const button of buttons) {
    const r = button.getBoundingClientRect();
    const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!r.height || !r.width || button.disabled || !button.contains(hit))
      problems.push(button.textContent + ' hit ' + hit?.tagName);
  }
  return problems;
}

async function verifyHelp(page) {
  const trigger = page.getByTestId('comm-first-timeout-help');
  assert.equal(await trigger.count(), 1);
  for (const key of ['click', 'click', 'Enter', 'Space']) {
    if (key === 'click') await trigger.click();
    else await page.keyboard.press(key);
    const popover = page.locator('.comm-timeout-popover[data-state="open"]');
    await popover.waitFor();
    const layer = await popover.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { zIndex: getComputedStyle(el).zIndex, hit: el.contains(hit) };
    });
    assert.ok(Number(layer.zIndex) >= 40, 'Help z-index: ' + layer.zIndex);
    assert.ok(layer.hit, 'Help center is covered');
    await page.keyboard.press('Escape');
    await page.locator('.comm-timeout-popover').waitFor({ state: 'hidden' });
    assert.equal(await trigger.evaluate((el) => document.activeElement === el), true);
  }
}

export async function verifyMatrix(page, session) {
  const wide = page.viewportSize().width === 1440;
  await verifyHelp(page);
  if (wide) {
    const name = page.locator('.comm-detail-frame-name');
    for (const suffix of ['_01Pdu', '_04Pdu']) {
      if (suffix === '_04Pdu')
        await page
          .locator('.comm-master-row-top > .cell-ellipsis')
          .filter({ hasText: suffix })
          .click();
      assert.ok((await name.textContent()).endsWith(suffix));
      assert.ok(await name.evaluate((el) => el.clientWidth >= el.scrollWidth));
      if (suffix === '_01Pdu') {
        const visible = await page.locator('.bitgrid-body').evaluate((body) => {
          const rect = body.getBoundingClientRect();
          return new Set(
            [...body.querySelectorAll('[data-byte-index]')]
              .map((el) => el.getBoundingClientRect())
              .filter((r) => r.height > 0 && r.top >= rect.top && r.bottom <= rect.bottom)
              .map((r) => r.top),
          ).size;
        });
        assert.ok(visible >= 5, 'Expected five distinct visible byte rows, got ' + visible);
      }
    }
    return;
  }
  await page.locator('.project-tree').waitFor();
  for (const suffix of ['Command', 'Feedback']) {
    const fullName = 'BMS_MainPosContactor' + suffix;
    const label = page.locator('.comm-sig-name-td [data-signal-name="' + fullName + '"]');
    assert.ok((await label.textContent()).endsWith(suffix));
    assert.ok(
      await label.evaluate(
        (el) =>
          el.tabIndex >= 0 &&
          el.scrollWidth <= el.clientWidth &&
          !!el.parentElement.querySelector('.comm-sig-val-tag'),
      ),
    );
    // Start at the help button, then traverse the previous signal's editable cells.
    for (let step = 0; step < 12; step++) {
      await page.keyboard.press('Tab');
      if (await label.evaluate((el) => document.activeElement === el)) break;
    }
    assert.ok(await label.evaluate((el) => document.activeElement === el), fullName);
    const tooltip = page.getByRole('tooltip').filter({ hasText: fullName });
    await tooltip.waitFor();
    assert.equal(await tooltip.textContent(), fullName);
    await page.keyboard.press('Escape');
    await tooltip.waitFor({ state: 'hidden' });
    assert.ok(await label.evaluate((el) => document.activeElement === el), fullName);
  }
  // Rejection notifications must not intercept the one-click revert action.
  const current = page.locator('[data-field-id="f-val-pos"]');
  session.handlers.prepare_configuration_change = () => {
    throw new Error('BMS_PackTotalCurrent overlaps BMS_MainPosContactorCommand');
  };
  await current.fill('7');
  await current.press('Enter');
  await page.locator('.notice-toast.toast-error').waitFor();
  await page.locator('.batch-actions button').last().click();
  assert.equal(await current.inputValue(), '23');
  delete session.handlers.prepare_configuration_change;
  await current.fill('7');
  await page
    .locator('.tool-rail')
    .getByRole('button', { name: /^(操作日志|Operation log)$/ })
    .click();
  await page.locator('.bottom-tools.is-open').waitFor();
  const check = async () => {
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    assert.deepEqual(await page.evaluate(auditDraftViewport), []);
  };
  await check();
  const audit = await page.evaluate(auditDomHardAssertions, {
    onlyG2LeftAccent: true,
    leftAccentSelectors: LEFT_ACCENT_AUDIT_SELECTORS,
  });
  assert.deepEqual(
    audit.violations.filter((v) => v.category === 'left-accent-stripe'),
    [],
  );
  // At intermediate scroll offsets the sticky header used to paint over both actions.
  const intercepted = await page.locator('.document-content').evaluate((viewport) => {
    const original = viewport.scrollTop;
    const buttons = [...viewport.querySelectorAll('.batch-actions button')];
    const offsets = [];
    for (let y = 0; y <= viewport.scrollHeight - viewport.clientHeight; y++) {
      viewport.scrollTop = y;
      if (
        buttons.some((button) => {
          const r = button.getBoundingClientRect();
          return !button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })
      )
        offsets.push(y);
    }
    viewport.scrollTop = original;
    return offsets;
  });
  assert.deepEqual(intercepted, []);
  const actions = page.locator('.batch-actions button');
  await actions.first().click();
  await page.locator('.change-preview-dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.change-preview-dialog').waitFor({ state: 'hidden' });
  await check();
  await actions.last().click();
  assert.equal(await current.inputValue(), '23');
  await current.fill('7');
  await page.locator('.panel-resize-tree').press('Shift+ArrowRight');
  await page.locator('.comm-detail-notes [data-testid="comm-first-timeout-help"]').waitFor();
  await check();
  await verifyHelp(page);
  await current.blur();
  await page.keyboard.press('Control+z');
  assert.equal(await current.inputValue(), '23');
}
