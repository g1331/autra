/**
 * Dedicated hard-assertion gate for Wave B10 (#1307):
 *   1. Collapsed toast height <= 160 px (both zh-CN/en and dark/light at 1080x720 & 1440x900).
 *   2. Zero raw 64-char SHA-256 hashes, `command=[...]`, Ninja progress spam, or raw
 *      `org.freedesktop.portal.OpenURI` leaks in visible toast headlines.
 *   3. Zero bounding-rect overlap and verified `elementFromPoint` + real click reachability
 *      on bottom primary action buttons (`.batch-bar` Revert/Preview, Diagnostics
 *      `diag-did-read-testbench`, Delivery `delivery-open-testbench` / `host-verify-open-testbench`)
 *      even when 2 notifications are simultaneously stacked.
 *
 * Kept in a standalone module to stay merge-isolated from concurrent PR #1313 edits.
 */

export const TOAST_MAX_COLLAPSED_HEIGHT_PX = 160;

export const BOTTOM_ACTION_BUTTON_SELECTORS = [
  '.batch-bar button',
  '[data-testid="diag-did-read-testbench"]',
  '[data-testid="diag-did-implement-callback"]',
  '[data-testid="delivery-open-testbench"]',
  '[data-testid="host-verify-open-testbench"]',
  '[data-testid="delivery-result-open-fm"]',
];

/**
 * Pure, self-contained DOM hard-assertion evaluator runnable in both real Chromium
 * (`page.evaluate(auditToastLayoutAssertions, ...)`) and jsdom unit tests.
 */
export function auditToastLayoutAssertions(options = {}) {
  const {
    fixtureId = null,
    maxCollapsedHeightPx = 160,
    bottomSelectors = [
      '.batch-bar button',
      '[data-testid="diag-did-read-testbench"]',
      '[data-testid="diag-did-implement-callback"]',
      '[data-testid="delivery-open-testbench"]',
      '[data-testid="host-verify-open-testbench"]',
      '[data-testid="delivery-result-open-fm"]',
    ],
  } = options;

  const doc = options.doc || document;
  const win = options.win || window;
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  const violations = [];

  const isElementNode = (el) => Boolean(el && el.nodeType === 1);
  const describeEl = (el) => {
    if (!isElementNode(el)) return 'unknown';
    const tag = el.tagName.toLowerCase();
    const testid = el.getAttribute('data-testid');
    if (testid) return `${tag}[data-testid="${testid}"]`;
    const cls =
      typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
        : '';
    return `${tag}${cls}`;
  };

  const isVisible = (el) => {
    if (!isElementNode(el)) return false;
    if (el.closest('[inert], [aria-hidden="true"]')) return false;
    const style = win.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      Number.parseFloat(style.opacity) === 0
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0.5 && rect.height > 0.5;
  };

  const activeDialog = doc.querySelector('[role="dialog"], [role="alertdialog"]');
  const isToastReviewFixture =
    typeof fixtureId === 'string' && fixtureId.startsWith('toast-review/');

  const visibleToasts = [...doc.querySelectorAll('[data-testid="workspace-notice-toast"]')].filter(
    (el) => isVisible(el),
  );

  if (isToastReviewFixture && visibleToasts.length < 2) {
    violations.push({
      category: 'toast-dual-stack-missing',
      selector: '[data-testid="workspace-notice-stack"]',
      message: `Expected at least 2 simultaneously stacked toasts in ${fixtureId}, found ${visibleToasts.length}`,
      detail: { fixtureId, count: visibleToasts.length },
    });
  }

  if (visibleToasts.length === 0) {
    return { violations, toastCount: 0, checkedButtons: 0 };
  }

  const sha256Re = /\b[0-9a-fA-F]{64}\b/;
  const ninjaProgressRe = /\[\d+\/\d+\]\s+(?:Building|Linking|Compiling)/;

  const toastRects = visibleToasts.map((toast) => {
    const rect = toast.getBoundingClientRect();
    const detailsOpen = toast.getAttribute('data-details-open') === 'true';
    const messageEl = toast.querySelector('.notice-toast-message');
    const headlineText = (messageEl?.textContent || '').trim();

    if (!detailsOpen && rect.height > maxCollapsedHeightPx + 0.5) {
      violations.push({
        category: 'toast-collapsed-height',
        selector: describeEl(toast),
        message: `Collapsed toast height (${Math.round(rect.height)}px) exceeds ${maxCollapsedHeightPx}px ceiling`,
        detail: {
          height: Math.round(rect.height),
          maxCollapsedHeightPx,
          vw,
          vh,
          headline: headlineText.slice(0, 120),
        },
      });
    }

    if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) {
      violations.push({
        category: 'toast-viewport-bounds',
        selector: describeEl(toast),
        message: `Toast exceeds viewport (${vw}x${vh}): [${Math.round(rect.left)}, ${Math.round(rect.top)}, ${Math.round(rect.right)}, ${Math.round(rect.bottom)}]`,
      });
    }

    if (sha256Re.test(headlineText)) {
      violations.push({
        category: 'toast-raw-sha256-leak',
        selector: describeEl(toast),
        message: `Visible toast headline leaks raw 64-char SHA-256 hash: "${headlineText.slice(0, 120)}"`,
      });
    }
    if (headlineText.includes('command=[')) {
      violations.push({
        category: 'toast-raw-command-leak',
        selector: describeEl(toast),
        message: `Visible toast headline leaks raw command=[...]: "${headlineText.slice(0, 120)}"`,
      });
    }
    if (ninjaProgressRe.test(headlineText)) {
      violations.push({
        category: 'toast-raw-ninja-leak',
        selector: describeEl(toast),
        message: `Visible toast headline leaks raw Ninja progress output: "${headlineText.slice(0, 120)}"`,
      });
    }
    if (headlineText.includes('org.freedesktop.portal.OpenURI')) {
      violations.push({
        category: 'toast-raw-openuri-leak',
        selector: describeEl(toast),
        message: `Visible toast headline leaks raw OpenURI D-Bus error: "${headlineText.slice(0, 120)}"`,
      });
    }

    return { toast, rect };
  });

  const bottomButtons = [
    ...new Set(bottomSelectors.flatMap((selector) => [...doc.querySelectorAll(selector)])),
  ].filter((btn) => {
    if (!isVisible(btn)) return false;
    if (activeDialog && !activeDialog.contains(btn)) return false;
    const r = btn.getBoundingClientRect();
    return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  });

  if (fixtureId === 'toast-review/comm-bit-overlap-dual') {
    const batchBtns = bottomButtons.filter((btn) => Boolean(btn.closest('.batch-bar')));
    if (batchBtns.length < 2) {
      violations.push({
        category: 'toast-target-button-missing',
        selector: '.batch-bar button',
        message: `Expected at least 2 visible .batch-bar action buttons (Preview & Revert), found ${batchBtns.length}`,
      });
    }
  } else if (fixtureId === 'toast-review/diag-openuri-dual') {
    const readBtn = bottomButtons.find(
      (btn) => btn.getAttribute('data-testid') === 'diag-did-read-testbench',
    );
    if (!readBtn) {
      violations.push({
        category: 'toast-target-button-missing',
        selector: '[data-testid="diag-did-read-testbench"]',
        message: 'Expected visible Read-in-Testbench button in Diagnostics OpenURI dual-toast gate',
      });
    }
  } else if (fixtureId === 'toast-review/delivery-compile-dual') {
    const tbBtn = bottomButtons.find((btn) => {
      const tid = btn.getAttribute('data-testid');
      return tid === 'host-verify-open-testbench' || tid === 'delivery-open-testbench';
    });
    if (!tbBtn) {
      violations.push({
        category: 'toast-target-button-missing',
        selector: '[data-testid="host-verify-open-testbench"]',
        message: 'Expected visible Open-in-Testbench button in Delivery compile dual-toast gate',
      });
    }
  }

  for (const btn of bottomButtons) {
    const btnRect = btn.getBoundingClientRect();
    for (const { toast, rect: toastRect } of toastRects) {
      const ix = Math.min(btnRect.right, toastRect.right) - Math.max(btnRect.left, toastRect.left);
      const iy = Math.min(btnRect.bottom, toastRect.bottom) - Math.max(btnRect.top, toastRect.top);
      if (ix > 0.5 && iy > 0.5) {
        violations.push({
          category: 'toast-obstructs-bottom-action',
          selector: `${describeEl(toast)} <-> ${describeEl(btn)}`,
          message: `Toast overlaps bottom action button by ${Math.round(ix)}x${Math.round(iy)}px`,
          detail: {
            toastRect: {
              left: Math.round(toastRect.left),
              top: Math.round(toastRect.top),
              right: Math.round(toastRect.right),
              bottom: Math.round(toastRect.bottom),
            },
            buttonRect: {
              left: Math.round(btnRect.left),
              top: Math.round(btnRect.top),
              right: Math.round(btnRect.right),
              bottom: Math.round(btnRect.bottom),
            },
          },
        });
      }
    }

    if (typeof doc.elementFromPoint === 'function') {
      const cx = btnRect.left + btnRect.width / 2;
      const cy = btnRect.top + btnRect.height / 2;
      const hit = doc.elementFromPoint(cx, cy);
      const hitOk = Boolean(hit && (hit === btn || btn.contains(hit)));
      if (!hitOk) {
        violations.push({
          category: 'toast-blocks-button-hit',
          selector: describeEl(btn),
          message: `Bottom action button center (${Math.round(cx)}, ${Math.round(cy)}) is intercepted by ${describeEl(hit)} instead of hitting button`,
          detail: {
            x: Math.round(cx),
            y: Math.round(cy),
            hit: describeEl(hit),
          },
        });
      }
    }
  }

  return {
    violations,
    toastCount: visibleToasts.length,
    checkedButtons: bottomButtons.length,
  };
}

/**
 * Runs both the DOM geometry audit (on every fixture with visible toasts) and real
 * Playwright click-hit verification on the Wave B10 dual-toast fixtures while restoring
 * the pre-click screenshot state cleanly afterwards.
 */
export async function runToastInteractiveAssertions(page, { fixtureId = null } = {}) {
  const domResult = await page.evaluate(auditToastLayoutAssertions, {
    fixtureId,
    maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
    bottomSelectors: BOTTOM_ACTION_BUTTON_SELECTORS,
  });
  const violations = [...(domResult?.violations || [])];

  if (fixtureId === 'toast-review/comm-bit-overlap-dual') {
    const revertBtn = page.locator('.batch-bar button').nth(1);
    try {
      await revertBtn.click({ timeout: 3000 });
      await page.waitForSelector('.batch-bar', { state: 'detached', timeout: 3000 });
      // Verify persistent saveErrorNotice stayed mounted after clicking Revert changes
      const persistentCount = await page
        .locator('[data-testid="workspace-notice-toast"][data-persistent="true"]')
        .count();
      if (persistentCount !== 1) {
        violations.push({
          category: 'toast-persistent-contract',
          selector: '[data-testid="workspace-notice-toast"][data-persistent="true"]',
          message: `Expected persistent saveErrorNotice to remain after Revert changes click, found ${persistentCount}`,
        });
      }
    } catch (err) {
      violations.push({
        category: 'toast-real-click-blocked',
        selector: '.batch-bar button:nth-of-type(2)',
        message: `Real click on Revert changes button failed under dual toasts: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      // Restore draft + bit-overlap dual toast so the ui:review screenshot shows both toasts + .batch-bar
      try {
        const startInput = page.locator('.comm-signals-table input.cell-input').first();
        await startInput.click({ timeout: 2000 });
        await startInput.fill('8');
        await startInput.press('Tab');
        await page.waitForSelector('.batch-bar', { timeout: 2000 });
        await page.locator('.batch-bar button').first().click({ timeout: 2000 });
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="workspace-notice-toast"]').length >= 2,
          null,
          { timeout: 3000 },
        );
      } catch {
        // Best-effort state restore for screenshot capture.
      }
    }
  } else if (fixtureId === 'toast-review/diag-openuri-dual') {
    const readBtn = page.locator('[data-testid="diag-did-read-testbench"]');
    try {
      await readBtn.click({ timeout: 3000 });
      // Clicking "Read in Testbench" navigates into Testbench view -> proves zero interception
      await page.waitForSelector('[data-testid="tb-trace-list"], .tb-pane, .tb-stage', {
        timeout: 3000,
      });
    } catch (err) {
      violations.push({
        category: 'toast-real-click-blocked',
        selector: '[data-testid="diag-did-read-testbench"]',
        message: `Real click on Read-in-Testbench button failed under dual toasts: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      // Navigate back to Diagnostics so the ui:review screenshot captures the Diagnostics dual-toast view
      try {
        await page.locator('.tool-rail .nav-rail-item').nth(2).click({ timeout: 2000 });
        await page.waitForSelector('[data-testid="diag-did-read-testbench"]', { timeout: 3000 });
      } catch {
        // Best-effort restore.
      }
    }
  } else if (fixtureId === 'toast-review/delivery-compile-dual') {
    const tbBtn = page
      .locator(
        '[data-testid="host-verify-open-testbench"], [data-testid="delivery-open-testbench"]',
      )
      .first();
    try {
      await tbBtn.click({ timeout: 3000 });
      await page.waitForSelector('[data-testid="tb-trace-list"], .tb-pane, .tb-stage', {
        timeout: 3000,
      });
    } catch (err) {
      violations.push({
        category: 'toast-real-click-blocked',
        selector: '[data-testid="host-verify-open-testbench"]',
        message: `Real click on Open-in-Testbench button failed under dual toasts: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      try {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click({ timeout: 2000 });
        await page.waitForSelector('[data-testid="ecu-delivery"]', { timeout: 3000 });
      } catch {
        // Best-effort restore.
      }
    }
  }

  return violations;
}
