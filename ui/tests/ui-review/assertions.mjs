/**
 * Hard-fail geometric & runtime DOM assertions executed in real Chromium (#1128).
 *
 * 7 Hard-Fail Categories (exit != 0 on any violation):
 *   1. Horizontal overflow: `scrollWidth <= clientWidth + 1` on root, main stage,
 *      modals, scroll containers, and notice rows (`data-allow-hscroll="true"` exempted).
 *   2. Viewport bounds & button bbox overlap: visible primary buttons, dialog footer
 *      buttons, and statusbar buttons must lie inside viewport (`right <= vw && bottom <= vh`)
 *      with zero unintended bounding-box overlap among primary/action buttons.
 *   3. Runtime & control hygiene: 0 `console.error` / `pageerror`, 0 native `<select>`,
 *      and every visible `button[disabled]` has `title`, `aria-describedby`, `aria-description`,
 *      or a Tooltip / DisabledTooltip explanation.
 *   4. Testbench main monitor above the fold (`rect.top < vh * 0.72`).
 *   5. Standing explanatory copy single-line & slot classification (#1171):
 *      every visible `[data-copy-role="standing"]` leaf renders in at most 1 line
 *      (via `Range.getClientRects()` merged by `top` within 1px tolerance, hard fail if > 1 line),
 *      is unclipped/non-ellipsized (`scrollWidth <= clientWidth`, `scrollHeight <= clientHeight`,
 *      no `text-overflow: ellipsis`, no line-clamp, `fontSize >= 11px`, outer `overflow: hidden/clip`
 *      not clipping even through inner `overflow: auto/scroll`), every `[data-copy-role]` value is
 *      valid and consistent with its registered key, and every visible standing-slot selector
 *      carries an explicit `data-copy-role`.
 *   6. DID table last-column action button full-visibility check.
 *   7. Cross-view RX/TX direction color & dual text encoding consistency (#1235):
 *      every visible RX/TX badge across Communication Matrix, LIN, Gateway, and Testbench
 *      must match `:root` `--direction-rx-{fg,bg}` / `--direction-tx-{fg,bg}` and carry
 *      explicit `RX`/`TX` text (never color-only encoding).
 *   8. Communication Matrix geometry & topbar breadcrumb sync (#1261):
 *      - Editable `.comm-master-id-input` stays compact (`<= 72px` standard, `<= 96px` extended),
 *        and sibling frame name keeps readable width (`>= 100px`) with zero truncation on short names;
 *      - Signal table `.comm-select-endian .select-trigger-value` renders `Motorola (BE)` / `Intel (LE)`
 *        with zero horizontal truncation (`scrollWidth <= clientWidth + 1`);
 *      - Zero redundant `.comm-first-timeout-tag` pills and focusable `?` help button when the
 *        first-timeout column is present;
 *      - Topbar `.breadcrumb-bar` stays synchronized with the active document tab at desktop widths (`> 960px`).
 */

import {
  NON_STANDING_SLOT_CLASSIFICATION,
  STANDING_COPY_KEYS,
  VALID_COPY_ROLES,
} from '../copy-guardrails.mjs';

/**
 * Pure, self-contained DOM hard-assertion evaluator.
 * Runs identically inside Chromium (`page.evaluate(auditDomHardAssertions, ...)`)
 * and inside jsdom unit tests (`auditDomHardAssertions({ doc, win, ... })`).
 */
export function auditDomHardAssertions(options = {}) {
  const {
    checkMonitor = false,
    fixtureId = null,
    requireCommMatrixAudit = false,
    standingKeys = null,
    nonStandingRoles = null,
    validCopyRoles = null,
  } = options;
  const knownStandingKeys = Array.isArray(standingKeys) ? new Set(standingKeys) : null;
  const nonStandingRoleMap =
    nonStandingRoles && typeof nonStandingRoles === 'object' ? nonStandingRoles : null;
  const allowedCopyRoles = new Set(
    Array.isArray(validCopyRoles)
      ? validCopyRoles
      : [
          'standing',
          'detail',
          'help-detail',
          'diagnostic',
          'data',
          'risk-confirmation',
          'tooltip',
          'label',
        ],
  );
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
        '.menubar',
        '.workspace-frame',
        '.statusbar',
        '.bottom-bar-tools .tool-tabs-list',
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

  const footer = doc.querySelector('.statusbar');
  const drawer = doc.querySelector('.bottom-tools');
  if (footer && drawer) {
    const open = drawer.classList.contains('is-open');
    const dock = open ? drawer : footer;
    if (
      doc.querySelectorAll('.tool-tabs').length !== 1 ||
      dock.querySelectorAll('.tool-tabs-list > button').length !== 5 ||
      (!open && (footer.offsetHeight !== 30 || drawer.offsetHeight !== 0))
    ) {
      violations.push({
        category: 'bottom-bar-layout',
        selector: '.statusbar',
        message:
          'Expected a single five-button strip in the drawer header or a 30px collapsed footer',
        detail: { open, footerHeight: footer.offsetHeight, drawerHeight: drawer.offsetHeight },
      });
    }
  }

  // Wave 2A-3 shell deduplication invariants (when an opened workspace is mounted).
  const rail = doc.querySelector('.tool-rail');
  if (rail) {
    const legacyPipeline = doc.querySelector('[data-testid="stage-pipeline"]');
    if (legacyPipeline) {
      violations.push({
        category: 'shell-dedup',
        selector: '[data-testid="stage-pipeline"]',
        message: 'Redundant topbar StagePipeline must not be rendered',
      });
    }
    const leftToggles = doc.querySelectorAll('[data-testid="layout-toggle-left"]');
    if (leftToggles.length !== 1) {
      violations.push({
        category: 'shell-dedup',
        selector: '[data-testid="layout-toggle-left"]',
        message: `Expected exactly 1 project-tree toggle in topbar, found ${leftToggles.length}`,
      });
    }
    const menubar = doc.querySelector('header.menubar');
    if (menubar && Math.abs(menubar.getBoundingClientRect().height - 40) > 1) {
      violations.push({
        category: 'shell-geometry',
        selector: 'header.menubar',
        message: `Expected 40px titlebar height (deferred DPI compression), got ${Math.round(menubar.getBoundingClientRect().height)}px`,
      });
    }
    const tabBar = doc.querySelector('.document-tabs');
    if (tabBar && Math.abs(tabBar.getBoundingClientRect().height - 35) > 1) {
      violations.push({
        category: 'shell-geometry',
        selector: '.document-tabs',
        message: `Expected 35px document tab bar height (deferred DPI compression), got ${Math.round(tabBar.getBoundingClientRect().height)}px`,
      });
    }
  }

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
  const primaryButtons = [...doc.querySelectorAll('button.primary-button, .autra-btn-primary')];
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

  // A scrollable document can place an off-screen action behind the footer in layout
  // coordinates. Only the part painted inside its scrollport can overlap another button.
  const rects = overlapPool.map((btn) => {
    const rect = btn.getBoundingClientRect();
    const scrollport = findVerticalScrollAncestor(btn)?.getBoundingClientRect();
    if (!scrollport) return { btn, rect };
    return {
      btn,
      rect: {
        left: rect.left,
        right: rect.right,
        top: Math.max(rect.top, scrollport.top),
        bottom: Math.min(rect.bottom, scrollport.bottom),
      },
    };
  });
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

  // ------------------------------------------------------------------
  // 5. Standing explanatory copy: <= 1 rendered line, valid registered key,
  //    no self or ancestor clipping/ellipsis/micro-font, valid data-copy-role
  //    values consistent with registry, and zero unclassified standing-slot nodes (#1171)
  // ------------------------------------------------------------------
  const LINE_TOP_MERGE_TOLERANCE_PX = 1;
  const CLIP_TOLERANCE_PX = 1;

  const countRenderedLines = (el) => {
    if (typeof doc.createRange === 'function') {
      const range = doc.createRange();
      range.selectNodeContents(el);
      if (typeof range.getClientRects === 'function') {
        const rawRects = [...range.getClientRects()]
          .filter((r) => r && r.width > 0.5 && r.height > 0.5)
          .sort((a, b) => a.top - b.top);
        if (rawRects.length > 0) {
          const lineTops = [];
          for (const rect of rawRects) {
            if (!lineTops.some((t) => Math.abs(t - rect.top) <= LINE_TOP_MERGE_TOLERANCE_PX)) {
              lineTops.push(rect.top);
            }
          }
          return lineTops.length;
        }
      }
    }
    return 1;
  };

  for (const el of doc.querySelectorAll('[data-copy-role]')) {
    if (!isVisible(el)) continue;
    if (activeDialog && !activeDialog.contains(el)) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;

    const rawRole = el.getAttribute('data-copy-role') ?? '';
    const rawCopyKeyAttr = el.getAttribute('data-copy-key');
    if (!allowedCopyRoles.has(rawRole)) {
      violations.push({
        category: 'invalid-copy-role',
        selector: describeEl(el),
        message: `Unknown or malformed data-copy-role "${rawRole}" on "${text.slice(0, 80)}"`,
        detail: { role: rawRole, copyKey: rawCopyKeyAttr || null },
      });
      continue;
    }
    const role = rawRole;

    if (rawCopyKeyAttr !== null) {
      const trimmedCopyKey = rawCopyKeyAttr.trim();
      if (!trimmedCopyKey || rawCopyKeyAttr !== trimmedCopyKey) {
        violations.push({
          category: 'invalid-copy-role',
          selector: describeEl(el),
          message: `Malformed data-copy-key "${rawCopyKeyAttr}" on role "${role}" ("${text.slice(0, 80)}")`,
          detail: { role, copyKey: rawCopyKeyAttr },
        });
        continue;
      }
      const rawCopyKey = trimmedCopyKey;
      if (
        role === 'standing' &&
        nonStandingRoleMap &&
        Object.prototype.hasOwnProperty.call(nonStandingRoleMap, rawCopyKey)
      ) {
        violations.push({
          category: 'invalid-copy-role',
          selector: describeEl(el),
          message: `Key "${rawCopyKey}" is registered as "${nonStandingRoleMap[rawCopyKey]}", not "standing"`,
          detail: { role, expectedRole: nonStandingRoleMap[rawCopyKey], copyKey: rawCopyKey },
        });
      } else if (role !== 'standing' && knownStandingKeys && knownStandingKeys.has(rawCopyKey)) {
        violations.push({
          category: 'invalid-copy-role',
          selector: describeEl(el),
          message: `Registered standing key "${rawCopyKey}" cannot use non-standing role "${role}"`,
          detail: { role, expectedRole: 'standing', copyKey: rawCopyKey },
        });
      } else if (
        role !== 'standing' &&
        nonStandingRoleMap &&
        Object.prototype.hasOwnProperty.call(nonStandingRoleMap, rawCopyKey) &&
        nonStandingRoleMap[rawCopyKey] !== role
      ) {
        violations.push({
          category: 'invalid-copy-role',
          selector: describeEl(el),
          message: `Key "${rawCopyKey}" expects data-copy-role="${nonStandingRoleMap[rawCopyKey]}", got "${role}"`,
          detail: { role, expectedRole: nonStandingRoleMap[rawCopyKey], copyKey: rawCopyKey },
        });
      }
    }
  }

  for (const el of doc.querySelectorAll('[data-copy-role="standing"]')) {
    if (!isVisible(el)) continue;
    if (activeDialog && !activeDialog.contains(el)) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;

    const rawCopyKey = el.getAttribute('data-copy-key') ?? '';
    if (!rawCopyKey.trim()) {
      violations.push({
        category: 'standing-copy-unregistered-key',
        selector: describeEl(el),
        message: `Standing copy lacks data-copy-key: "${text.slice(0, 80)}"`,
      });
    } else if (
      rawCopyKey !== rawCopyKey.trim() ||
      (knownStandingKeys &&
        !knownStandingKeys.has(rawCopyKey) &&
        !(
          nonStandingRoleMap && Object.prototype.hasOwnProperty.call(nonStandingRoleMap, rawCopyKey)
        ))
    ) {
      violations.push({
        category: 'standing-copy-unregistered-key',
        selector: describeEl(el),
        message: `Standing copy uses unregistered data-copy-key "${rawCopyKey}": "${text.slice(0, 80)}"`,
        detail: { copyKey: rawCopyKey },
      });
    }

    const copyKey = rawCopyKey || describeEl(el);
    const lines = countRenderedLines(el);
    if (lines > 1) {
      violations.push({
        category: 'standing-copy-multiline',
        selector: describeEl(el),
        message: `Standing copy (${copyKey}) wrapped onto ${lines} lines (hard limit: 1 line): "${text.slice(0, 80)}"`,
        detail: { copyKey, lines, text: text.slice(0, 120) },
      });
    }

    const style = win.getComputedStyle(el);
    const fontSizePx = Number.parseFloat(style.fontSize || '12');
    const isEllipsized = style.textOverflow === 'ellipsis';
    const rawLineClamp =
      style.webkitLineClamp || style.getPropertyValue('-webkit-line-clamp') || '';
    const isLineClamped = Boolean(rawLineClamp && rawLineClamp !== 'none' && rawLineClamp !== '0');
    const isClippedX = el.clientWidth > 0 && el.scrollWidth > el.clientWidth;
    const isClippedY = el.clientHeight > 0 && el.scrollHeight > el.clientHeight;
    const isMicroFont = Number.isFinite(fontSizePx) && fontSizePx < 10.95;

    // Ancestor overflow: hidden/clip check. Clamp visible bounds through inner
    // overflow: auto/scroll containers while continuing upward so an outer
    // overflow: hidden/clip still catches clipping of an oversized inner scroll box.
    const ancestorClipReasons = [];
    const elRect = el.getBoundingClientRect();
    if (elRect.width > 0 && elRect.height > 0) {
      const stopRoot = activeDialog || doc.body;
      let visLeft = elRect.left;
      let visRight = elRect.right;
      let visTop = elRect.top;
      let visBottom = elRect.bottom;
      let scrolledOffX = false;
      let scrolledOffY = false;
      let parent = el.parentElement;
      while (parent && parent !== stopRoot && parent !== doc.documentElement) {
        const pStyle = win.getComputedStyle(parent);
        const ovParts = (pStyle.overflow || '').trim().split(/\s+/).filter(Boolean);
        const rawOvX = (pStyle.overflowX || '').trim();
        const rawOvY = (pStyle.overflowY || '').trim();
        const effOvX = rawOvX && rawOvX !== 'visible' ? rawOvX : ovParts[0] || rawOvX;
        const effOvY = rawOvY && rawOvY !== 'visible' ? rawOvY : ovParts[1] || ovParts[0] || rawOvY;
        const scrollsX = effOvX === 'auto' || effOvX === 'scroll';
        const scrollsY = effOvY === 'auto' || effOvY === 'scroll';
        const clipsX = effOvX === 'hidden' || effOvX === 'clip';
        const clipsY = effOvY === 'hidden' || effOvY === 'clip';
        if (scrollsX || scrollsY || clipsX || clipsY) {
          const pRect = parent.getBoundingClientRect();
          if (pRect.width > 0 && pRect.height > 0) {
            if (scrollsX && !scrolledOffX) {
              visLeft = Math.max(visLeft, pRect.left);
              visRight = Math.min(visRight, pRect.right);
              if (visRight <= visLeft) scrolledOffX = true;
            }
            if (scrollsY && !scrolledOffY) {
              visTop = Math.max(visTop, pRect.top);
              visBottom = Math.min(visBottom, pRect.bottom);
              if (visBottom <= visTop) scrolledOffY = true;
            }
            if (
              clipsX &&
              !scrolledOffX &&
              (visRight > pRect.right + CLIP_TOLERANCE_PX ||
                visLeft < pRect.left - CLIP_TOLERANCE_PX)
            ) {
              ancestorClipReasons.push(`clipped horizontally by ancestor ${describeEl(parent)}`);
              break;
            }
            if (
              clipsY &&
              !scrolledOffY &&
              (visBottom > pRect.bottom + CLIP_TOLERANCE_PX ||
                visTop < pRect.top - CLIP_TOLERANCE_PX)
            ) {
              ancestorClipReasons.push(`clipped vertically by ancestor ${describeEl(parent)}`);
              break;
            }
          }
        }
        parent = parent.parentElement;
      }
    }

    if (
      isEllipsized ||
      isLineClamped ||
      isClippedX ||
      isClippedY ||
      isMicroFont ||
      ancestorClipReasons.length > 0
    ) {
      const reasons = [];
      if (isEllipsized) reasons.push('text-overflow: ellipsis');
      if (isLineClamped) reasons.push(`line-clamp: ${rawLineClamp}`);
      if (isClippedX)
        reasons.push(`scrollWidth (${el.scrollWidth}) > clientWidth (${el.clientWidth})`);
      if (isClippedY)
        reasons.push(`scrollHeight (${el.scrollHeight}) > clientHeight (${el.clientHeight})`);
      if (isMicroFont) reasons.push(`fontSize (${fontSizePx}px) < 11px`);
      reasons.push(...ancestorClipReasons);
      violations.push({
        category: 'standing-copy-clipped',
        selector: describeEl(el),
        message: `Standing copy (${copyKey}) failed legibility/clipping check (${reasons.join(', ')}): "${text.slice(0, 80)}"`,
        detail: { copyKey, reasons },
      });
    }
  }

  const standingSlotSelector = [
    '.stage-subtitle',
    '.kv-sub',
    '.entry-card-desc',
    '.delivery-mode-card-line',
    '.sysio-group-subtitle',
    '.sdk-seam-subtitle',
    '.sched-detail-subtitle',
    '.gw-notice-desc',
    '.field-help',
    '.dbc-mode-hint',
    '.comm-nm-passive-note',
    '.preview-banner-note',
  ].join(',');

  for (const el of doc.querySelectorAll(standingSlotSelector)) {
    if (!isVisible(el)) continue;
    if (activeDialog && !activeDialog.contains(el)) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;
    const rawRoleAttr = el.getAttribute('data-copy-role');
    if (rawRoleAttr === null || !rawRoleAttr.trim()) {
      violations.push({
        category: 'unclassified-copy-slot',
        selector: describeEl(el),
        message: `Unclassified standing-slot node lacks data-copy-role: "${text.slice(0, 80)}"`,
      });
    }
  }

  // ------------------------------------------------------------------
  // 6. DID table last-column action button full-visibility hard check (#1171 P1-3)
  //    Never skipped by data-allow-hscroll so narrow 1080×720 zh/en tree-open
  //    regressions cannot clip the Locate / 定位 button.
  // ------------------------------------------------------------------
  for (const table of doc.querySelectorAll('.diag-did-table')) {
    if (!isVisible(table)) continue;
    if (activeDialog && !activeDialog.contains(table)) continue;
    const wrap = table.closest('.eng-table-wrap') || table.parentElement;
    const wrapRect = wrap ? wrap.getBoundingClientRect() : null;
    for (const btn of table.querySelectorAll('tbody tr td:last-child button')) {
      if (!isVisible(btn)) continue;
      const btnRect = btn.getBoundingClientRect();
      const clippedViewport = btnRect.right > vw + CLIP_TOLERANCE_PX || btnRect.left < -1;
      const clippedWrap = Boolean(
        wrapRect &&
        wrapRect.width > 0 &&
        (btnRect.right > wrapRect.right + CLIP_TOLERANCE_PX ||
          btnRect.left < wrapRect.left - CLIP_TOLERANCE_PX),
      );
      const clippedSelf =
        btn.clientWidth > 0 && btn.scrollWidth > btn.clientWidth + CLIP_TOLERANCE_PX;
      if (clippedViewport || clippedWrap || clippedSelf) {
        violations.push({
          category: 'did-action-clipped',
          selector: describeEl(btn),
          message: `DID table last-column action button "${(btn.textContent || '').trim()}" is clipped (btnRight=${Math.round(btnRect.right)}, wrapRight=${wrapRect ? Math.round(wrapRect.right) : 'n/a'}, vw=${vw})`,
          detail: {
            btnRight: Math.round(btnRect.right),
            wrapRight: wrapRect ? Math.round(wrapRect.right) : null,
            vw,
            scrollWidth: btn.scrollWidth,
            clientWidth: btn.clientWidth,
          },
        });
      }
    }
  }

  // ------------------------------------------------------------------
  // 7. Cross-view RX/TX direction color & dual text encoding consistency (#1235)
  //    Covers Communication Matrix (.dir-badge), Gateway (.gw-chip-dir),
  //    LIN (.dir-badge), Testbench (.tb-dir-rx/.tb-dir-tx), and any
  //    [data-direction="rx"|"tx"] badge.
  // ------------------------------------------------------------------
  const normalizeRgbColor = (raw) => {
    if (!raw || typeof raw !== 'string') return '';
    const v = raw.trim().toLowerCase();
    const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
    if (hex3) {
      return `rgb(${parseInt(hex3[1] + hex3[1], 16)}, ${parseInt(hex3[2] + hex3[2], 16)}, ${parseInt(hex3[3] + hex3[3], 16)})`;
    }
    const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(v);
    if (hex6) {
      return `rgb(${parseInt(hex6[1], 16)}, ${parseInt(hex6[2], 16)}, ${parseInt(hex6[3], 16)})`;
    }
    const rgbComma = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(v);
    if (rgbComma) {
      if (rgbComma[4] !== undefined && Number(rgbComma[4]) !== 1) {
        return `rgba(${rgbComma[1]}, ${rgbComma[2]}, ${rgbComma[3]}, ${Number(rgbComma[4])})`;
      }
      return `rgb(${rgbComma[1]}, ${rgbComma[2]}, ${rgbComma[3]})`;
    }
    const rgbSpace = /^rgba?\(\s*(\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/.exec(v);
    if (rgbSpace) {
      if (rgbSpace[4] !== undefined && rgbSpace[4] !== '1' && rgbSpace[4] !== '100%') {
        return `rgba(${rgbSpace[1]}, ${rgbSpace[2]}, ${rgbSpace[3]}, ${rgbSpace[4]})`;
      }
      return `rgb(${rgbSpace[1]}, ${rgbSpace[2]}, ${rgbSpace[3]})`;
    }
    return v;
  };

  const rootStyle = win.getComputedStyle(doc.documentElement);
  const expectedDirTokens = {
    rx: {
      fg: normalizeRgbColor(rootStyle.getPropertyValue('--direction-rx-fg')),
      bg: normalizeRgbColor(rootStyle.getPropertyValue('--direction-rx-bg')),
    },
    tx: {
      fg: normalizeRgbColor(rootStyle.getPropertyValue('--direction-tx-fg')),
      bg: normalizeRgbColor(rootStyle.getPropertyValue('--direction-tx-bg')),
    },
  };

  const dirNodes = [
    ...doc.querySelectorAll(
      [
        '.dir-badge.rx',
        '.dbc-add-stat-pill.is-rx',
        '.dir-badge.tx',
        '.dbc-add-stat-pill.is-tx',
        '.gw-chip-dir.rx',
        '.gw-chip-dir.tx',
        '.tb-dir-rx',
        '.tb-dir-tx',
        '[data-direction="rx"]',
        '[data-direction="tx"]',
      ].join(','),
    ),
  ].filter((el) => isVisible(el) && (!activeDialog || activeDialog.contains(el)));

  const requireDirectionTokens =
    dirNodes.length > 0 || Boolean(doc.querySelector('[data-testid="app-shell"]'));
  if (requireDirectionTokens) {
    const missingTokens = [];
    if (!expectedDirTokens.rx.fg) missingTokens.push('--direction-rx-fg');
    if (!expectedDirTokens.rx.bg) missingTokens.push('--direction-rx-bg');
    if (!expectedDirTokens.tx.fg) missingTokens.push('--direction-tx-fg');
    if (!expectedDirTokens.tx.bg) missingTokens.push('--direction-tx-bg');
    if (missingTokens.length > 0) {
      violations.push({
        category: 'direction-color-mismatch',
        selector: ':root',
        message: `Missing required direction CSS token(s) on :root: ${missingTokens.join(', ')}`,
        detail: { missingTokens },
      });
    }
  }

  for (const el of dirNodes) {
    const attrDir = (el.getAttribute('data-direction') || '').toLowerCase();
    const dir =
      attrDir === 'rx' ||
      el.classList.contains('rx') ||
      el.classList.contains('tb-dir-rx') ||
      el.classList.contains('is-rx')
        ? 'rx'
        : attrDir === 'tx' ||
            el.classList.contains('tx') ||
            el.classList.contains('tb-dir-tx') ||
            el.classList.contains('is-tx')
          ? 'tx'
          : null;
    if (!dir) continue;

    const style = win.getComputedStyle(el);
    const actualFg = normalizeRgbColor(style.color);
    const expectedFg = expectedDirTokens[dir].fg;
    if (expectedFg && actualFg !== expectedFg) {
      violations.push({
        category: 'direction-color-mismatch',
        selector: describeEl(el),
        message: `Direction "${dir.toUpperCase()}" foreground color (${actualFg || 'unset'}) does not match --direction-${dir}-fg (${expectedFg})`,
        detail: { dir, prop: 'color', actual: actualFg, expected: expectedFg },
      });
    }

    const isFilledBadge =
      el.classList.contains('dir-badge') ||
      el.classList.contains('gw-chip-dir') ||
      el.classList.contains('autra-badge');
    const expectedBg = expectedDirTokens[dir].bg;
    if (isFilledBadge && expectedBg) {
      const actualBg = normalizeRgbColor(style.backgroundColor);
      if (actualBg !== expectedBg) {
        violations.push({
          category: 'direction-color-mismatch',
          selector: describeEl(el),
          message: `Direction "${dir.toUpperCase()}" badge background (${actualBg || 'unset'}) does not match --direction-${dir}-bg (${expectedBg})`,
          detail: { dir, prop: 'backgroundColor', actual: actualBg, expected: expectedBg },
        });
      }
    }

    // Communication matrix & gateway direction badges MUST carry a directional arrow <svg>
    // (Testbench plain-text .tb-dir-rx / .tb-dir-tx and legacy non-Badge spans remain exempt)
    const isTestbenchTextDir =
      el.classList.contains('tb-dir-rx') || el.classList.contains('tb-dir-tx');
    const requiresDirectionIcon =
      !isTestbenchTextDir &&
      (el.classList.contains('gw-chip-dir') ||
        el.hasAttribute('data-direction') ||
        (el.classList.contains('dir-badge') &&
          (el.classList.contains('autra-badge') ||
            Boolean(el.closest('[data-testid="communication-view"], .comm-stage, .gw-panel')))));
    const iconSvg = el.querySelector('svg');
    if (requiresDirectionIcon && !iconSvg) {
      violations.push({
        category: 'direction-color-mismatch',
        selector: describeEl(el),
        message: `Direction "${dir.toUpperCase()}" badge is missing its directional arrow <svg> icon`,
        detail: { dir, prop: 'icon', actual: 'missing', expected: 'svg' },
      });
    } else if (iconSvg && expectedFg) {
      const svgStyle = win.getComputedStyle(iconSvg);
      const svgColor = normalizeRgbColor(svgStyle.color);
      const svgStrokeRaw = (svgStyle.stroke || '').trim().toLowerCase();
      const svgStroke =
        svgStrokeRaw && svgStrokeRaw !== 'none' && svgStrokeRaw !== 'currentcolor'
          ? normalizeRgbColor(svgStrokeRaw)
          : '';
      if ((svgColor && svgColor !== expectedFg) || (svgStroke && svgStroke !== expectedFg)) {
        violations.push({
          category: 'direction-color-mismatch',
          selector: describeEl(el),
          message: `Direction "${dir.toUpperCase()}" icon color/stroke (${svgStroke || svgColor}) does not match --direction-${dir}-fg (${expectedFg})`,
          detail: { dir, prop: 'icon', actual: svgStroke || svgColor, expected: expectedFg },
        });
      }
    }

    const labelText = (el.textContent || '').trim();
    if (!new RegExp(`\\b${dir}\\b`, 'i').test(labelText)) {
      violations.push({
        category: 'direction-color-mismatch',
        selector: describeEl(el),
        message: `Direction "${dir.toUpperCase()}" badge lacks explicit "${dir.toUpperCase()}" text encoding (got "${labelText.slice(0, 40)}")`,
        detail: { dir, text: labelText.slice(0, 40) },
      });
    }
  }

  // ------------------------------------------------------------------
  // 8. Communication Matrix geometry & topbar breadcrumb sync (#1261)
  // ------------------------------------------------------------------
  const strictCommAudit =
    requireCommMatrixAudit || fixtureId === 'communication/bms-prefix-first-timeout';
  let visibleStdIdCount = 0;
  let visibleExtIdCount = 0;
  let visibleEndianTriggerCount = 0;
  let visiblePosCellCount = 0;

  for (const row of doc.querySelectorAll('.comm-master-row')) {
    if (!isVisible(row)) continue;
    if (activeDialog && !activeDialog.contains(row)) continue;
    const idInput = row.querySelector('.comm-master-id-input');
    if (idInput && isVisible(idInput)) {
      const isExt = idInput.classList.contains('is-ext');
      if (isExt) visibleExtIdCount += 1;
      else visibleStdIdCount += 1;
      const maxWidth = isExt ? 96 : 72;
      const actualWidth = idInput.getBoundingClientRect().width;
      if (actualWidth > maxWidth) {
        violations.push({
          category: 'comm-frame-id-width',
          selector: describeEl(idInput),
          message: `Editable CAN ID input width (${actualWidth.toFixed(1)}px) exceeds ${isExt ? 'extended' : 'standard'} limit (${maxWidth}px)`,
          detail: { actualWidth, maxWidth, isExt },
        });
      }
      const nameEl = row.querySelector('.comm-master-row-top > .cell-ellipsis');
      if (nameEl && isVisible(nameEl)) {
        const nameText = (nameEl.textContent || '').trim();
        const cw = nameEl.clientWidth || Math.floor(nameEl.getBoundingClientRect().width);
        const sw = nameEl.scrollWidth;
        if (cw < 100) {
          violations.push({
            category: 'comm-frame-name-crushed',
            selector: describeEl(nameEl),
            message: `Frame name "${nameText}" squeezed to ${cw}px (< 100px minimum readable width)`,
            detail: { nameText, clientWidth: cw, scrollWidth: sw },
          });
        } else if (nameText.length <= 12 && sw > cw) {
          violations.push({
            category: 'comm-frame-name-crushed',
            selector: describeEl(nameEl),
            message: `Frame name "${nameText}" truncated (scrollWidth ${sw} > clientWidth ${cw})`,
            detail: { nameText, clientWidth: cw, scrollWidth: sw },
          });
        }
      }
    }
  }

  for (const valEl of doc.querySelectorAll(
    '.comm-signals-table .comm-select-endian .select-trigger-value',
  )) {
    if (!isVisible(valEl)) continue;
    if (activeDialog && !activeDialog.contains(valEl)) continue;
    visibleEndianTriggerCount += 1;
    const cw = valEl.clientWidth || Math.floor(valEl.getBoundingClientRect().width);
    const sw = valEl.scrollWidth;
    if (cw > 0 && sw > cw) {
      violations.push({
        category: 'comm-endian-truncated',
        selector: describeEl(valEl),
        message: `Byte-order select label "${(valEl.textContent || '').trim()}" truncated (scrollWidth ${sw} > clientWidth ${cw})`,
        detail: { text: (valEl.textContent || '').trim(), clientWidth: cw, scrollWidth: sw },
      });
    }
  }

  for (const tag of doc.querySelectorAll('.comm-first-timeout-tag')) {
    if (!isVisible(tag)) continue;
    if (activeDialog && !activeDialog.contains(tag)) continue;
    violations.push({
      category: 'comm-first-timeout-tag-forbidden',
      selector: describeEl(tag),
      message: `Redundant dashed first-timeout tag must not be rendered ("${(tag.textContent || '').trim()}")`,
    });
  }

  const signalsTableWrap = doc.querySelector('.comm-signals-table-wrap');
  const signalsTableWrapVisible = Boolean(
    signalsTableWrap && isVisible(signalsTableWrap) && !activeDialog,
  );
  if (signalsTableWrapVisible) {
    if (
      signalsTableWrap.clientWidth > 0 &&
      signalsTableWrap.scrollWidth > signalsTableWrap.clientWidth
    ) {
      violations.push({
        category: 'comm-table-hscroll',
        selector: describeEl(signalsTableWrap),
        message: `Signal table scroll container overflows horizontally (scrollWidth ${signalsTableWrap.scrollWidth} > clientWidth ${signalsTableWrap.clientWidth})`,
        detail: {
          scrollWidth: signalsTableWrap.scrollWidth,
          clientWidth: signalsTableWrap.clientWidth,
        },
      });
    }
    const wrapRect = signalsTableWrap.getBoundingClientRect();
    for (const posCell of signalsTableWrap.querySelectorAll('.comm-sig-pos-cell')) {
      if (!isVisible(posCell)) continue;
      visiblePosCellCount += 1;
      const cellRect = posCell.getBoundingClientRect();
      const clippedWrap =
        wrapRect.width > 0 &&
        (cellRect.right > wrapRect.right || cellRect.left < wrapRect.left - 0.5);
      const clippedSelf = posCell.clientWidth > 0 && posCell.scrollWidth > posCell.clientWidth;
      if (clippedWrap || clippedSelf) {
        violations.push({
          category: 'comm-pos-cell-clipped',
          selector: describeEl(posCell),
          message: `Signal table position/status cell clipped (cellRight=${cellRect.right.toFixed(1)}, wrapRight=${wrapRect.right.toFixed(1)}, scrollWidth=${posCell.scrollWidth}, clientWidth=${posCell.clientWidth})`,
          detail: {
            cellRight: cellRect.right,
            wrapRight: wrapRect.right,
            scrollWidth: posCell.scrollWidth,
            clientWidth: posCell.clientWidth,
          },
        });
      }
    }
  }

  const firstTimeoutTable = doc.querySelector('.comm-signals-table.has-first-timeout');
  const firstTimeoutTableVisible = Boolean(
    firstTimeoutTable && isVisible(firstTimeoutTable) && !activeDialog,
  );
  if (firstTimeoutTableVisible) {
    const detailRoot = firstTimeoutTable.closest('[data-testid="comm-detail-pane"]') || doc;
    const helpButtons = [...detailRoot.querySelectorAll('[data-testid="comm-first-timeout-help"]')];
    const tableStyle = win.getComputedStyle(firstTimeoutTable);
    const headerHidden = tableStyle.display === 'block';
    if (helpButtons.length !== 1) {
      violations.push({
        category: 'comm-first-timeout-help-missing',
        selector: '.comm-signals-table.has-first-timeout',
        message: `Expected exactly 1 first-timeout "?" help trigger in detail pane, found ${helpButtons.length}`,
        detail: { count: helpButtons.length, compact: headerHidden },
      });
    } else {
      const helpBtn = helpButtons[0];
      const rect = helpBtn.getBoundingClientRect();
      const trappedInHiddenThead = headerHidden && Boolean(helpBtn.closest('thead'));
      if (!isVisible(helpBtn) || trappedInHiddenThead || rect.width < 16 || rect.height < 16) {
        violations.push({
          category: 'comm-first-timeout-help-missing',
          selector: describeEl(helpBtn),
          message: `First-timeout "?" help trigger must be visibly sized (>=16px) outside clipped thead (width=${rect.width.toFixed(1)}, height=${rect.height.toFixed(1)}, compact=${headerHidden})`,
          detail: { width: rect.width, height: rect.height, trappedInHiddenThead },
        });
      } else if (helpBtn.disabled || helpBtn.tabIndex < 0) {
        violations.push({
          category: 'comm-first-timeout-help-missing',
          selector: describeEl(helpBtn),
          message: 'First-timeout "?" help trigger must be enabled and keyboard-focusable',
        });
      }
    }
  }

  if (strictCommAudit && !activeDialog) {
    const masterDetail = doc.querySelector('.comm-master-detail');
    const isNarrowStacked = Boolean(masterDetail?.classList.contains('is-narrow'));
    if (visibleStdIdCount === 0) {
      violations.push({
        category: 'comm-matrix-selector-missing',
        selector: '.comm-master-id-input:not(.is-ext)',
        message: 'Strict BMS audit requires at least 1 visible standard editable CAN ID input',
      });
    }
    if (!isNarrowStacked && visibleExtIdCount === 0) {
      violations.push({
        category: 'comm-matrix-selector-missing',
        selector: '.comm-master-id-input.is-ext',
        message:
          'Strict BMS audit requires at least 1 visible extended editable CAN ID input in side-by-side layout',
      });
    }
    if (!firstTimeoutTableVisible) {
      violations.push({
        category: 'comm-matrix-selector-missing',
        selector: '.comm-signals-table.has-first-timeout',
        message: 'Strict BMS audit requires visible first-timeout signals table',
      });
    }
    if (visibleEndianTriggerCount === 0) {
      violations.push({
        category: 'comm-matrix-selector-missing',
        selector: '.comm-signals-table .comm-select-endian .select-trigger-value',
        message: 'Strict BMS audit requires at least 1 visible editable byte-order select trigger',
      });
    }
    if (!signalsTableWrapVisible || visiblePosCellCount === 0) {
      violations.push({
        category: 'comm-matrix-selector-missing',
        selector: '.comm-signals-table-wrap .comm-sig-pos-cell',
        message: 'Strict BMS audit requires visible signal table wrap and position/status cells',
      });
    }
  }

  if (vw > 960 && !activeDialog) {
    const breadcrumb = doc.querySelector('[data-testid="breadcrumb-bar"]');
    const activeTab = doc.querySelector('.document-tabs [role="tab"][aria-selected="true"]');
    if (breadcrumb && isVisible(breadcrumb) && activeTab && isVisible(activeTab)) {
      const tabText = (activeTab.textContent || '').trim();
      const activeCrumb = breadcrumb.querySelector('.crumb-active');
      const activeCrumbText =
        activeCrumb && isVisible(activeCrumb) ? (activeCrumb.textContent || '').trim() : '';
      const tabDocKind = activeTab.getAttribute('data-doc-kind');
      const isConfigTab =
        tabDocKind === 'configuration' ||
        activeTab.id === 'documents-tab-configuration' ||
        activeTab.id.startsWith('documents-tab-configuration-');
      if (!activeCrumbText) {
        violations.push({
          category: 'breadcrumb-tab-sync',
          selector: '[data-testid="breadcrumb-bar"]',
          message: `Topbar breadcrumb missing visible .crumb-active for active tab "${tabText}"`,
          detail: { tabText },
        });
      } else if (isConfigTab) {
        const crumbBtns = [...breadcrumb.querySelectorAll('.crumb-btn')]
          .filter((el) => isVisible(el))
          .map((el) => (el.textContent || '').trim());
        if (crumbBtns.length === 0) {
          if (activeCrumbText !== tabText) {
            violations.push({
              category: 'breadcrumb-tab-sync',
              selector: '[data-testid="breadcrumb-bar"]',
              message: `Configuration tab without selected object expected active crumb "${tabText}", got "${activeCrumbText}"`,
              detail: { tabText, activeCrumbText },
            });
          }
        } else if (crumbBtns[0] !== tabText || activeCrumbText === tabText) {
          violations.push({
            category: 'breadcrumb-tab-sync',
            selector: '[data-testid="breadcrumb-bar"]',
            message: `Configuration breadcrumb [${[...crumbBtns, activeCrumbText].join(' > ')}] must start with "${tabText}" and end with the selected object`,
            detail: { tabText, crumbBtns, activeCrumbText },
          });
        }
      } else if (activeCrumbText !== tabText) {
        violations.push({
          category: 'breadcrumb-tab-sync',
          selector: '[data-testid="breadcrumb-bar"]',
          message: `Topbar breadcrumb active segment "${activeCrumbText}" out of sync with active tab "${tabText}"`,
          detail: { tabText, activeCrumbText },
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
export async function runDomHardAssertions(
  page,
  { checkTestbenchMonitor = false, fixtureId = null, requireCommMatrixAudit = false } = {},
) {
  return await page.evaluate(auditDomHardAssertions, {
    checkMonitor: checkTestbenchMonitor,
    fixtureId,
    requireCommMatrixAudit,
    standingKeys: STANDING_COPY_KEYS,
    nonStandingRoles: NON_STANDING_SLOT_CLASSIFICATION,
    validCopyRoles: VALID_COPY_ROLES,
  });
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
