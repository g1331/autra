/**
 * Hard-fail geometric & runtime DOM assertions executed in real Chromium (#1128).
 *
 * 4 Hard-Fail Categories (exit != 0 on any violation):
 *   1. Horizontal overflow: `scrollWidth <= clientWidth + 1` on root, main stage,
 *      modals, scroll containers, and notice rows (`data-allow-hscroll="true"` exempted).
 *   2. Viewport bounds & button bbox overlap: visible primary buttons, dialog footer
 *      buttons, and statusbar buttons must lie inside viewport (`right <= vw && bottom <= vh`)
 *      with zero unintended bounding-box overlap among primary/action buttons.
 *   3. Runtime & control hygiene: 0 `console.error` / `pageerror`, 0 native `<select>`,
 *      and every visible `button[disabled]` has `title`, `aria-describedby`, `aria-description`,
 *      or a Tooltip / DisabledTooltip explanation.
 *   4. Testbench main monitor above the fold (`rect.top < vh * 0.72`).
 */

/**
 * Pure, self-contained DOM hard-assertion evaluator.
 * Runs identically inside Chromium (`page.evaluate(auditDomHardAssertions, { checkMonitor })`)
 * and inside jsdom unit tests (`auditDomHardAssertions({ doc, win })`).
 */
export function auditDomHardAssertions(options = {}) {
  const { checkMonitor = false } = options;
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
    const id = el.id ? `#${el.id}` : '';
    const cls =
      typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
        : '';
    const aria = el.getAttribute('aria-label');
    return `${tag}${id}${cls}${aria ? `[aria-label="${aria.slice(0, 40)}"]` : ''}`;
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

  const isExemptHScroll = (el) => {
    if (!isElementNode(el)) return false;
    if (el.getAttribute('data-allow-hscroll') === 'true') return true;
    if (el.closest('[data-allow-hscroll="true"]')) return true;
    return false;
  };

  // ------------------------------------------------------------------
  // 1. Zero unexpected horizontal overflow
  // ------------------------------------------------------------------
  const hscrollCandidates = new Set([
    doc.documentElement,
    doc.body,
    ...doc.querySelectorAll(
      [
        '.app-shell',
        '.workspace-frame',
        '.central-workspace',
        '.document-content',
        '.document-page',
        '[role="dialog"]',
        '[role="alertdialog"]',
        '.dialog-body',
        '.dialog-footer',
        '.inspector-scroll',
        '.tree-content',
        '.notice',
        '.notice-toast',
        '.tb-prereq-strip',
        '.tb-alert-box',
        '.scope-notice',
        '.gw-notice-strip',
      ].join(','),
    ),
  ]);

  // Also include any visible element whose computed overflowX or overflowY is auto/scroll
  for (const el of doc.querySelectorAll('div, section, main, aside, nav, ul')) {
    if (!isVisible(el)) continue;
    const style = win.getComputedStyle(el);
    if (
      style.overflowX === 'auto' ||
      style.overflowX === 'scroll' ||
      style.overflowY === 'auto' ||
      style.overflowY === 'scroll'
    ) {
      hscrollCandidates.add(el);
    }
  }

  for (const el of hscrollCandidates) {
    if (!el || !isVisible(el)) continue;
    if (isExemptHScroll(el)) continue;
    const cw = el.clientWidth;
    const sw = el.scrollWidth;
    if (cw > 0 && sw > cw + 1) {
      violations.push({
        category: 'horizontal-overflow',
        selector: describeEl(el),
        message: `Horizontal overflow detected: scrollWidth (${sw}) > clientWidth (${cw}) + 1`,
        detail: { scrollWidth: sw, clientWidth: cw, delta: sw - cw },
      });
    }
  }

  // ------------------------------------------------------------------
  // 2. Viewport clipping & unintended primary/action button bbox overlap
  // ------------------------------------------------------------------
  const activeDialog = doc.querySelector('[role="dialog"], [role="alertdialog"]');
  const strictViewportButtons = new Set(
    doc.querySelectorAll(
      '.dialog-footer button, [role="dialog"] footer button, [role="alertdialog"] footer button, .statusbar button, .titlebar button, .toolbar button',
    ),
  );
  const primaryButtons = [...doc.querySelectorAll('button.primary-button')];
  const checkedViewportButtons = new Set([...strictViewportButtons, ...primaryButtons]);

  const findVerticalScrollAncestor = (el) => {
    let cur = el.parentElement;
    while (cur && cur !== doc.documentElement && cur !== doc.body) {
      const st = win.getComputedStyle(cur);
      const isScrollableY =
        (st.overflowY === 'auto' || st.overflowY === 'scroll') &&
        cur.scrollHeight > cur.clientHeight + 1;
      if (isScrollableY) return cur;
      cur = cur.parentElement;
    }
    return null;
  };

  for (const btn of checkedViewportButtons) {
    if (!isVisible(btn)) continue;
    if (activeDialog && !activeDialog.contains(btn)) continue;
    const rect = btn.getBoundingClientRect();
    const isStrict = strictViewportButtons.has(btn);
    const clippedRight = rect.right > vw + 1;
    const clippedLeft = rect.left < -1;
    let clippedBottom = rect.bottom > vh + 1;
    let clippedTop = rect.top < -1;

    // For non-chrome primary buttons inside a genuinely vertically scrollable container,
    // allow buttons scrolled above/below the current fold ONLY if they are fully reachable
    // within the scroll container's visible viewport band.
    if (!isStrict && (clippedBottom || clippedTop)) {
      const sc = findVerticalScrollAncestor(btn);
      if (sc) {
        const scRect = sc.getBoundingClientRect();
        const visTop = Math.max(0, scRect.top);
        const visBottom = Math.min(vh, scRect.bottom);
        const maxScrollDown = Math.max(0, sc.scrollHeight - sc.clientHeight - sc.scrollTop);
        const maxScrollUp = Math.max(0, sc.scrollTop);
        clippedBottom = rect.bottom - maxScrollDown > visBottom + 1;
        clippedTop = rect.top + maxScrollUp < visTop - 1;
      }
    }

    if (clippedRight || clippedLeft || clippedBottom || clippedTop) {
      violations.push({
        category: 'viewport-clipping',
        selector: describeEl(btn),
        message: `Button clips outside viewport (${vw}x${vh}): [${Math.round(rect.left)}, ${Math.round(rect.top)}, ${Math.round(rect.right)}, ${Math.round(rect.bottom)}]`,
        detail: {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          right: Math.round(rect.right),
          bottom: Math.round(rect.bottom),
          vw,
          vh,
        },
      });
    }
  }

  // Check pairwise overlap among visible primary/footer/toolbar action buttons in the active surface
  const overlapPool = [
    ...new Set([
      ...primaryButtons,
      ...doc.querySelectorAll(
        '.dialog-footer button, [role="dialog"] footer button, .statusbar button, .section-actions button, .start-actions button',
      ),
    ]),
  ].filter((btn) => {
    if (!isVisible(btn)) return false;
    if (activeDialog && !activeDialog.contains(btn)) return false;
    const r = btn.getBoundingClientRect();
    return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  });

  const rects = overlapPool.map((btn) => ({ btn, rect: btn.getBoundingClientRect() }));
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      if (a.btn.contains(b.btn) || b.btn.contains(a.btn)) continue;
      // Skip if one belongs to an open floating popover/toast/dropdown layer over the main canvas
      const aPopover = a.btn.closest(
        '.notif-popover, .notice-toast, [data-radix-popper-content-wrapper]',
      );
      const bPopover = b.btn.closest(
        '.notif-popover, .notice-toast, [data-radix-popper-content-wrapper]',
      );
      if (aPopover !== bPopover) continue;

      const ix = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const iy = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (ix > 2 && iy > 2 && ix * iy > 4) {
        violations.push({
          category: 'button-overlap',
          selector: `${describeEl(a.btn)} <-> ${describeEl(b.btn)}`,
          message: `Unintended button bbox overlap (${Math.round(ix)}x${Math.round(iy)}px)`,
          detail: { overlapW: Math.round(ix), overlapH: Math.round(iy) },
        });
      }
    }
  }

  // ------------------------------------------------------------------
  // 3. Zero native <select> & every visible button[disabled] documented
  // ------------------------------------------------------------------
  for (const sel of doc.querySelectorAll('select')) {
    violations.push({
      category: 'native-select',
      selector: describeEl(sel),
      message: 'Forbidden native <select> element detected (must use SelectField)',
    });
  }

  for (const btn of doc.querySelectorAll('button[disabled]')) {
    if (!isVisible(btn)) continue;
    if (activeDialog && !activeDialog.contains(btn)) continue;
    const title = (btn.getAttribute('title') || '').trim();
    const ariaDesc = (btn.getAttribute('aria-description') || '').trim();
    const describedByIds = (btn.getAttribute('aria-describedby') || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const describedByText = describedByIds
      .map((id) => doc.getElementById(id)?.textContent?.trim() || '')
      .filter(Boolean)
      .join(' ');
    const wrap = btn.closest('.disabled-tooltip-wrap');
    const wrapReason = (wrap?.getAttribute('data-disabled-reason') || '').trim();
    const wrapTitle = (wrap?.getAttribute('title') || '').trim();
    const tooltipLabel = (
      btn.getAttribute('data-tooltip-label') ||
      btn.parentElement?.getAttribute('data-tooltip-label') ||
      ''
    ).trim();
    const parentTitle = (btn.parentElement?.getAttribute('title') || '').trim();

    if (
      !title &&
      !ariaDesc &&
      !describedByText &&
      !wrapReason &&
      !wrapTitle &&
      !tooltipLabel &&
      !parentTitle
    ) {
      violations.push({
        category: 'undocumented-disabled-button',
        selector: describeEl(btn),
        message: `Visible disabled button lacks title / aria-describedby / Tooltip explanation: "${(btn.textContent || btn.getAttribute('aria-label') || '').trim().slice(0, 60)}"`,
      });
    }
  }

  // ------------------------------------------------------------------
  // 4. Testbench main monitor above-the-fold (rect.top < vh * 0.72)
  // ------------------------------------------------------------------
  let testbenchMonitorTop = null;
  if (checkMonitor) {
    const monitorEl =
      doc.querySelector('[data-testid="tb-trace-list"]')?.closest('.tb-pane') ||
      doc.querySelector('.tb-monitor-head')?.closest('.tb-pane');
    if (!monitorEl || !isVisible(monitorEl)) {
      violations.push({
        category: 'testbench-monitor-fold',
        selector: '.tb-monitor-head',
        message: 'Testbench main monitor panel not found or not visible',
      });
    } else {
      const rect = monitorEl.getBoundingClientRect();
      testbenchMonitorTop = Math.round(rect.top);
      const maxTop = vh * 0.72;
      if (rect.top >= maxTop) {
        violations.push({
          category: 'testbench-monitor-fold',
          selector: describeEl(monitorEl),
          message: `Testbench main monitor top (${Math.round(rect.top)}px) exceeds above-the-fold limit (${Math.round(maxTop)}px = 72% of ${vh}px)`,
          detail: { top: Math.round(rect.top), maxTop: Math.round(maxTop), vh },
        });
      }
    }
  }

  return {
    viewport: { width: vw, height: vh },
    testbenchMonitorTop,
    violations,
  };
}

/**
 * Evaluates all DOM-based hard assertions inside the browser context.
 */
export async function runDomHardAssertions(page, { checkTestbenchMonitor = false } = {}) {
  return await page.evaluate(auditDomHardAssertions, { checkMonitor: checkTestbenchMonitor });
}

/**
 * Merges runtime console/page errors with DOM hard assertions into one unified verdict.
 */
export function buildAssertionVerdict(domAudit, { consoleErrors = [], pageErrors = [] } = {}) {
  const violations = [...(domAudit?.violations || [])];
  for (const msg of consoleErrors) {
    violations.push({
      category: 'console-error',
      selector: 'console.error',
      message: msg,
    });
  }
  for (const msg of pageErrors) {
    violations.push({
      category: 'page-error',
      selector: 'window.onerror',
      message: msg,
    });
  }
  return {
    passed: violations.length === 0,
    violationCount: violations.length,
    testbenchMonitorTop: domAudit?.testbenchMonitorTop ?? null,
    violations,
  };
}
