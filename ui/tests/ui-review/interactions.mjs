import assert from 'node:assert/strict';

export async function checkReadable(locator, expected) {
  await locator.waitFor({ state: 'visible' });
  await locator.scrollIntoViewIfNeeded();
  const failure = await locator.evaluate((el, expected) => {
    const text = el.textContent.trim();
    if (expected && !text.includes(expected)) return 'missing ' + expected + ' in ' + text;
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2,
      y = rect.top + rect.height / 2;
    if (!el.contains(document.elementFromPoint(x, y))) return 'center obscured';
    const range = document.createRange();
    range.selectNodeContents(el);
    const end = [...range.getClientRects()].filter((r) => r.width > 0).at(-1) ?? rect;
    for (let node = el; node; node = node.parentElement) {
      if (node.clientWidth && node.scrollWidth > node.clientWidth)
        return (
          'horizontal overflow ' +
          node.className +
          ' ' +
          node.scrollWidth +
          ' > ' +
          node.clientWidth
        );
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      if (
        style.overflowX !== 'visible' &&
        (end.right > Math.ceil(box.right) || end.left < Math.floor(box.left))
      )
        return 'text clipped horizontally by ' + node.className;
      if (
        style.overflowY !== 'visible' &&
        (end.bottom > Math.ceil(box.bottom) || end.top < Math.floor(box.top))
      )
        return 'text clipped vertically by ' + node.className;
    }
    if (end.bottom > innerHeight || end.right > innerWidth || end.top < 0 || end.left < 0)
      return 'outside viewport';
    return null;
  }, expected);
  assert(!failure, locator + ' ' + failure);
}
export async function openDialog(page, trigger) {
  await trigger();
  const dialog = page.locator('.workbench-dialog');
  await dialog.waitFor({ state: 'visible' });
  await checkReadable(dialog.locator('header h2'));
  await dialog.locator('.dialog-close-btn').click({ trial: true });
}
function dialogFocus(dialog) {
  const controls = [
    ...dialog.querySelectorAll(
      'button, input, select, textarea, a[href], [tabindex], [contenteditable]',
    ),
  ].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(':disabled') &&
      !el.closest('[inert]') &&
      el.getClientRects().length &&
      getComputedStyle(el).visibility === 'visible',
  );
  return { count: controls.length, index: controls.indexOf(document.activeElement) };
}

export async function closeDialog(page, { returnTo } = {}) {
  const shell = page.getByTestId('app-shell');
  const workbenchState = () =>
    shell.evaluate((el) => ({
      activeViews: [...el.querySelectorAll('.tool-rail .nav-rail-item[aria-pressed="true"]')].map(
        (item) => item.getAttribute('aria-label'),
      ),
      dirty: Boolean(el.querySelector('[data-testid="toolbar-save-dirty-dot"]')),
      welcome: Boolean(el.querySelector('[data-testid="welcome-window"]')),
    }));
  const before = await workbenchState();
  const dialog = page.locator('.workbench-dialog');
  await dialog.locator('.dialog-close-btn').focus();
  const first = await dialog.evaluate(dialogFocus);
  assert(first.index === 0, 'Close must be the first focusable control');
  const move = async (key, expected) => {
    await page.keyboard.press(key);
    const { index, count } = await dialog.evaluate(dialogFocus);
    assert(index >= 0, key + ' escaped dialog');
    assert(count === first.count && index === expected, key + ' did not reach control ' + expected);
  };
  await move('Tab', first.count === 1 ? 0 : 1);
  await move('Shift+Tab', 0);
  await move('Shift+Tab', first.count - 1);
  // Wrap forward too, leaving tooltips on the last control before Escape.
  await move('Tab', 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  // Radix restores focus asynchronously. Never repair a lost focus in the test.
  const restored = shell.locator(':focus');
  await restored.waitFor({ state: 'visible' });
  assert(await restored.isEnabled(), 'Returned control disabled');
  if (returnTo) {
    assert(
      await returnTo.evaluate((el) => el === document.activeElement),
      'Wrong dialog return target',
    );
  }
  await restored.click({ trial: true });
  assert.deepEqual(await workbenchState(), before, 'Escape changed the underlying workbench');
}

export function assertGatewayRow(boxes) {
  assert(boxes.length === 4 && boxes.every(Boolean), 'Missing gateway footer controls');
  const center = (box) => box.y + box.height / 2;
  const centers = boxes.map(center);
  assert(Math.max(...centers) - Math.min(...centers) <= 1, 'Gateway footer wrapped');
  for (const [i, box] of boxes.entries()) {
    if (i) assert(boxes[i - 1].x + boxes[i - 1].width <= box.x, 'Gateway footer overlap');
  }
}
