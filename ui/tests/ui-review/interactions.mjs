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
export async function closeDialog(page) {
  const dialog = page.locator('.workbench-dialog');
  await dialog.locator('.dialog-close-btn').focus();
  await page.keyboard.press('Tab');
  assert(await dialog.evaluate((el) => el.contains(document.activeElement)), 'Tab escaped dialog');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.getByTestId('app-shell').waitFor();
}
