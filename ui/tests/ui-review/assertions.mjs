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
 *   9. Site-wide forbidden left accent stripe gate (G2, #1275):
 *      audits visible cards, list items, notices/banners, and gateway source/target/selected/hover
 *      states to reject:
 *      - asymmetric left borders (`borderLeftWidth >= 2px` and `borderLeftWidth > borderTopWidth`),
 *      - single-side left inset box-shadows (`inset` with positive `offsetX >= 2px`, `offsetY == 0`, `blur == 0`),
 *      - left-edge narrow vertical `::before` / `::after` accent bars (`width` 2..6px, `height >= 50%` of parent).
 */

import {
  NON_STANDING_SLOT_CLASSIFICATION,
  STANDING_COPY_KEYS,
  VALID_COPY_ROLES,
} from '../copy-guardrails.mjs';
import { runToastInteractiveAssertions } from './toast-assertions.mjs';
import { runConfigurationAssertions } from './configuration-assertions.mjs';

/**
 * Shared candidate selectors audited by Gate G2 (left accent stripe prohibition).
 * Used identically by resting DOM auditing and Chromium CDP :hover auditing.
 */
export const LEFT_ACCENT_AUDIT_SELECTORS = [
  '.workbench-dialog',
  '.project-preview-dialog .vcv-row:last-child',
  '.workbench-dialog > footer',
  '.arch-instance-picker-item',
  '.settings-tool-row',
  '.doctor-tool-row',
  '.preview-slot-dl',
  '.change-preview-table tbody tr',
  '.autra-card',
  '[class*="card"]',
  '.autra-banner',
  '[role="alert"]',
  '[role="status"]',
  '.notice',
  '.notice-toast',
  '.scope-notice',
  '.tb-prereq-strip',
  '.tb-alert-box',
  '.comm-master-row, .comm-master-cell, .comm-signals-table tbody tr, .comm-sig-name-td',
  '.gw-item-card',
  '.gw-item-select',
  '.gw-bridge-card',
  '.gw-notice-strip',
  '.gw-issue-item',
  '.gw-candidate-row',
  '.dbc-delta-blocking-banner',
  '.can-remove-zero-banner',
  '.can-remove-finding-item',
  '.diag-delete-blocked',
  '.notif-item',
  '.tree-row',
  '.gen-list-row',
  '.gen-file-row',
  '.gen-tree-folder',
  '.asm-port-row',
  '.sched-rail-item',
  '[aria-pressed="true"]',
  '[aria-current="true"]',
  '[aria-selected="true"]',
  '[role="listitem"]',
  '[role="treeitem"]',
  '[role="option"]',
  'li',
];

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
    requireDbcOnboardingAudit = false,
    standingKeys = null,
    nonStandingRoles = null,
    validCopyRoles = null,
    leftAccentSelectors = null,
    onlyG2LeftAccent = false,
    skipStaticCssomG2 = false,
    markHoverTargets = false,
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

  const activeDialog = doc.querySelector('[role="dialog"], [role="alertdialog"]');
  let testbenchMonitorTop = null;

  if (!onlyG2LeftAccent) {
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
    // 4. Testbench main monitor above-the-fold (true scrollport intersection + rect.top < vh * 0.72)
    // ------------------------------------------------------------------
    if (checkMonitor) {
      const compactStage = doc.querySelector(
        '[data-testid="virtual-ecu-testbench"][data-layout-mode="compact"]',
      );
      const compactSummary = compactStage?.querySelector('[data-testid="tb-live-summary-bar"]');
      const monitorEl =
        doc.querySelector('[data-testid="tb-trace-list"]')?.closest('.tb-pane') ||
        doc.querySelector('.tb-monitor-head')?.closest('.tb-pane');
      const targetEl =
        monitorEl && isVisible(monitorEl)
          ? monitorEl
          : compactSummary && isVisible(compactSummary)
            ? compactSummary
            : null;
      if (!targetEl) {
        violations.push({
          category: 'testbench-monitor-fold',
          selector: compactStage ? '[data-testid="tb-live-summary-bar"]' : '.tb-monitor-head',
          message: compactStage
            ? 'Testbench compact mode must show either Live Monitor or latest-reply summary bar'
            : 'Testbench main monitor panel not found or not visible',
        });
      } else {
        const rect = targetEl.getBoundingClientRect();
        testbenchMonitorTop = Math.round(rect.top);
        let vpTop = 0;
        let vpBottom = vh;
        let cur = targetEl.parentElement;
        while (cur && cur !== doc.documentElement && cur !== doc.body) {
          const st = win.getComputedStyle(cur);
          const ovY = st.overflowY || st.overflow || '';
          if (ovY === 'auto' || ovY === 'scroll' || ovY === 'hidden' || ovY === 'clip') {
            const cr = cur.getBoundingClientRect();
            if (cr.height > 0) {
              vpTop = Math.max(vpTop, cr.top);
              vpBottom = Math.min(vpBottom, cr.bottom);
            }
          }
          cur = cur.parentElement;
        }
        const visibleTop = Math.max(rect.top, vpTop);
        const visibleBottom = Math.min(rect.bottom, vpBottom);
        const visibleHeight = visibleBottom - visibleTop;
        const minVisibleHeight = Math.min(rect.height, 32);
        const maxTop = vh * 0.72;
        if (visibleHeight < minVisibleHeight - 1 || visibleTop >= maxTop) {
          violations.push({
            category: 'testbench-monitor-fold',
            selector: describeEl(targetEl),
            message: `Testbench main monitor not visible above fold (rect=[${Math.round(rect.top)}..${Math.round(rect.bottom)}], scrollport=[${Math.round(vpTop)}..${Math.round(vpBottom)}], visibleH=${Math.round(visibleHeight)}px, foldLimit=${Math.round(maxTop)}px)`,
            detail: {
              top: Math.round(rect.top),
              bottom: Math.round(rect.bottom),
              vpTop: Math.round(vpTop),
              vpBottom: Math.round(vpBottom),
              visibleHeight: Math.round(visibleHeight),
              maxTop: Math.round(maxTop),
              vh,
            },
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
            nonStandingRoleMap &&
            Object.prototype.hasOwnProperty.call(nonStandingRoleMap, rawCopyKey)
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
      const isLineClamped = Boolean(
        rawLineClamp && rawLineClamp !== 'none' && rawLineClamp !== '0',
      );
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
          const effOvY =
            rawOvY && rawOvY !== 'visible' ? rawOvY : ovParts[1] || ovParts[0] || rawOvY;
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
      '.start-page > header > p',
      '.welcome-hero p',
      '.welcome-demo-copy > p',
      '.boundary-sim-note > p',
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
    // 6. DID & Dem DTC table last-column action button full-visibility hard check (#1171, #1283)
    //    Never skipped by data-allow-hscroll so narrow 1080×720 zh/en tree-open
    //    regressions cannot clip Locate / 定位 or Delete / 删除 buttons.
    // ------------------------------------------------------------------
    for (const table of doc.querySelectorAll('.diag-did-table, .diag-dem-table')) {
      if (!isVisible(table)) continue;
      if (activeDialog && !activeDialog.contains(table)) continue;
      const isDemTable = table.classList.contains('diag-dem-table');
      const wrap = table.closest('.eng-table-wrap') || table.parentElement;
      const wrapRect = wrap ? wrap.getBoundingClientRect() : null;
      if (isDemTable && wrap && wrap.clientWidth > 0 && wrap.scrollWidth > wrap.clientWidth) {
        violations.push({
          category: 'dem-table-overflow',
          selector: describeEl(wrap),
          message: `Dem DTC table wrapper overflows horizontally (scrollWidth=${wrap.scrollWidth} > clientWidth=${wrap.clientWidth})`,
          detail: { scrollWidth: wrap.scrollWidth, clientWidth: wrap.clientWidth, vw },
        });
      }
      if (isDemTable) {
        const confHeader = table.querySelector('thead th.col-dem-conf');
        if (confHeader && isVisible(confHeader)) {
          const range = doc.createRange();
          range.selectNodeContents(confHeader);
          const textRects = Array.from(range.getClientRects()).filter(
            (r) => r.width > 0.5 && r.height > 0.5,
          );
          const distinctLines = new Set(textRects.map((r) => Math.round(r.top / 4))).size;
          // Single-line header ("Confirm" / "确认阈值"): never wrap an orphan letter onto line 2.
          if (
            distinctLines > 1 ||
            (confHeader.clientWidth > 0 && confHeader.scrollWidth > confHeader.clientWidth)
          ) {
            violations.push({
              category: 'dem-confirm-header-wrapped',
              selector: describeEl(confHeader),
              message: `Dem DTC Confirm header "${(confHeader.textContent || '').trim()}" wrapped or overflowed (lines=${distinctLines}, sw=${confHeader.scrollWidth}, cw=${confHeader.clientWidth})`,
              detail: {
                lines: distinctLines,
                scrollWidth: confHeader.scrollWidth,
                clientWidth: confHeader.clientWidth,
                vw,
              },
            });
          }
        }
        for (const triggerVal of table.querySelectorAll(
          'tbody tr td .select-trigger.is-cell .select-trigger-value',
        )) {
          if (!isVisible(triggerVal)) continue;
          if (triggerVal.clientWidth > 0 && triggerVal.scrollWidth > triggerVal.clientWidth) {
            violations.push({
              category: 'dem-storage-trigger-truncated',
              selector: describeEl(triggerVal),
              message: `Dem DTC storage policy trigger "${(triggerVal.textContent || '').trim()}" is truncated (scrollWidth=${triggerVal.scrollWidth} > clientWidth=${triggerVal.clientWidth})`,
              detail: {
                scrollWidth: triggerVal.scrollWidth,
                clientWidth: triggerVal.clientWidth,
                vw,
              },
            });
          }
        }
      }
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
            category: isDemTable ? 'dem-action-clipped' : 'did-action-clipped',
            selector: describeEl(btn),
            message: `${isDemTable ? 'Dem DTC' : 'DID'} table last-column action button "${(btn.textContent || '').trim()}" is clipped (btnRight=${Math.round(btnRect.right)}, wrapRight=${wrapRect ? Math.round(wrapRect.right) : 'n/a'}, vw=${vw})`,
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
    // 6b. Testbench abnormal exit honesty, Dem 4-state honesty, & 478px conflict paths (#1283)
    // ------------------------------------------------------------------
    const exitedBox = doc.querySelector('[data-testid="tb-process-exited-box"]');
    if (exitedBox && isVisible(exitedBox)) {
      const boxText = exitedBox.textContent || '';
      if (/虚拟\s*ECU\s*正在运行|virtual\s+ECU\s+session\s+is\s+running/i.test(boxText)) {
        violations.push({
          category: 'testbench-exited-contradiction',
          selector: describeEl(exitedBox),
          message: 'Abnormal exit alert must not claim the virtual ECU is still running',
        });
      }
      const restartBtn = exitedBox.querySelector('[data-testid="tb-process-exited-restart-btn"]');
      if (!restartBtn || !isVisible(restartBtn)) {
        violations.push({
          category: 'testbench-exited-missing-restart',
          selector: describeEl(exitedBox),
          message: 'Abnormal exit alert must render a visible one-click restart button',
        });
      }
      const railItem = doc.querySelector('[data-testid="nav-rail-testbench"]');
      if (railItem && railItem.getAttribute('data-ecu-running') === 'true') {
        violations.push({
          category: 'testbench-exited-stale-rail',
          selector: describeEl(railItem),
          message: 'Nav rail must not report data-ecu-running="true" after abnormal exit',
        });
      }
      for (const chBadge of doc.querySelectorAll('[data-testid^="tb-rt-ch-badge-"]')) {
        if (!isVisible(chBadge)) continue;
        if (chBadge.classList.contains('is-ok')) {
          violations.push({
            category: 'testbench-exited-green-channel',
            selector: describeEl(chBadge),
            message: 'CAN channel badge must not show live green (.is-ok) after abnormal exit',
          });
        }
      }
      const linDropsBadge = doc.querySelector('[data-testid="tb-rt-lin-drops-badge"]');
      if (linDropsBadge && isVisible(linDropsBadge) && linDropsBadge.classList.contains('is-ok')) {
        violations.push({
          category: 'testbench-exited-green-lin-drops',
          selector: describeEl(linDropsBadge),
          message: 'LIN drops counter badge must not show live green (.is-ok) after abnormal exit',
        });
      }
      const faultBadge = doc.querySelector('[data-testid="tb-fault-active-badge"]');
      if (faultBadge && isVisible(faultBadge) && faultBadge.classList.contains('is-err')) {
        violations.push({
          category: 'testbench-exited-active-fault-badge',
          selector: describeEl(faultBadge),
          message: 'Fault injection panel must not count historical faults as active after exit',
        });
      }
    }

    const dtcSummary = doc.querySelector('[data-testid="tb-rt-dtc-summary"]');
    if (dtcSummary && isVisible(dtcSummary)) {
      const demState = dtcSummary.getAttribute('data-dem-state');
      if (demState && demState !== 'not-configured') {
        const cardText =
          (dtcSummary.closest('[data-testid="tb-rt-dtc-card"]') || dtcSummary).textContent || '';
        if (/未启用\s*Dem|Dem\s+not\s+configured|Dem\s+disabled/i.test(cardText)) {
          violations.push({
            category: 'testbench-dem-false-unconfigured',
            selector: describeEl(dtcSummary),
            message: `Dem state "${demState}" must not display "未启用 Dem" / "Dem not configured"`,
            detail: { demState },
          });
        }
      }
    }

    const conflictDialog = doc.querySelector('[data-testid="tb-external-unsaved-dialog"]');
    if (conflictDialog && isVisible(conflictDialog)) {
      const dialogRoot =
        conflictDialog.closest('[role="dialog"], [role="alertdialog"]') || conflictDialog;
      const dialogRect = dialogRoot.getBoundingClientRect();
      if (dialogRoot.clientWidth > 0 && dialogRoot.clientWidth > 480) {
        violations.push({
          category: 'conflict-dialog-width-unexpected',
          selector: describeEl(dialogRoot),
          message: `Unsaved conflict confirm dialog width (${dialogRoot.clientWidth}px) exceeds 480px narrow confirm budget`,
          detail: { clientWidth: dialogRoot.clientWidth },
        });
      }
      if (
        conflictDialog.clientWidth > 0 &&
        conflictDialog.scrollWidth > conflictDialog.clientWidth
      ) {
        violations.push({
          category: 'conflict-dialog-overflow',
          selector: describeEl(conflictDialog),
          message: `Unsaved conflict dialog body overflows horizontally (scrollWidth=${conflictDialog.scrollWidth} > clientWidth=${conflictDialog.clientWidth})`,
          detail: {
            scrollWidth: conflictDialog.scrollWidth,
            clientWidth: conflictDialog.clientWidth,
          },
        });
      }
      for (const chip of conflictDialog.querySelectorAll('.tb-external-file-chip')) {
        if (!isVisible(chip)) continue;
        const leaf = chip.querySelector('.tb-external-file-leaf');
        if (!leaf || !isVisible(leaf)) {
          violations.push({
            category: 'conflict-path-leaf-missing',
            selector: describeEl(chip),
            message:
              'Unsaved conflict path chip must render an unclipped .tb-external-file-leaf tail',
          });
          continue;
        }
        const chipRect = chip.getBoundingClientRect();
        const leafRect = leaf.getBoundingClientRect();
        const clippedChip = leafRect.right > chipRect.right + CLIP_TOLERANCE_PX;
        const clippedDialog = leafRect.right > dialogRect.right + CLIP_TOLERANCE_PX;
        const clippedSelf = leaf.clientWidth > 0 && leaf.scrollWidth > leaf.clientWidth;
        const chipOverflow = chip.clientWidth > 0 && chip.scrollWidth > chip.clientWidth;
        if (clippedChip || clippedDialog || clippedSelf || chipOverflow) {
          violations.push({
            category: 'conflict-path-leaf-clipped',
            selector: describeEl(leaf),
            message: `Unsaved conflict path leaf "${(leaf.textContent || '').trim()}" is clipped`,
            detail: {
              leafRight: Math.round(leafRect.right),
              chipRight: Math.round(chipRect.right),
              dialogRight: Math.round(dialogRect.right),
              scrollWidth: leaf.scrollWidth,
              clientWidth: leaf.clientWidth,
              chipScrollWidth: chip.scrollWidth,
              chipClientWidth: chip.clientWidth,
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
      const rgbComma = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(
        v,
      );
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
    const byteOrderCounts = new Map([
      ['Motorola (BE)', 0],
      ['Intel (LE)', 0],
    ]);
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
      const label = valEl.textContent.trim();
      if (byteOrderCounts.has(label)) byteOrderCounts.set(label, byteOrderCounts.get(label) + 1);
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
      const helpButtons = [
        ...detailRoot.querySelectorAll('[data-testid="comm-first-timeout-help"]'),
      ];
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
      for (const [order, count] of byteOrderCounts) {
        if (count) continue;
        violations.push({
          category: 'comm-matrix-selector-missing',
          selector: '.comm-signals-table .comm-select-endian .select-trigger-value',
          message: `Strict BMS audit requires a visible editable ${order} select trigger`,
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

    // ------------------------------------------------------------------
    // 10. DBC onboarding default collapse, keyboard-scrollable findings (W3C ACT 0ssw9k),
    //     read-only directory picker & G6 retained copy (#1281)
    // ------------------------------------------------------------------
    for (const scrollBox of doc.querySelectorAll('.dbc-findings-scroll')) {
      if (!isVisible(scrollBox)) continue;
      if (activeDialog && !activeDialog.contains(scrollBox)) continue;
      if (scrollBox.getAttribute('tabindex') !== '0') {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: describeEl(scrollBox),
          message:
            'Visible scrollable DBC findings container must carry tabindex="0" for keyboard scrolling (W3C ACT 0ssw9k)',
        });
      }
      if (scrollBox.getAttribute('role') !== 'region') {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: describeEl(scrollBox),
          message: 'Visible scrollable DBC findings container must carry role="region"',
        });
      }
      if (!(scrollBox.getAttribute('aria-label') || '').trim()) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: describeEl(scrollBox),
          message: 'Visible scrollable DBC findings container must carry a non-empty aria-label',
        });
      }
      const boxRect = scrollBox.getBoundingClientRect();
      if (scrollBox.scrollWidth > scrollBox.clientWidth) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: describeEl(scrollBox),
          message: 'DBC findings overflow horizontally',
        });
      }
      if (boxRect.height > 180) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: describeEl(scrollBox),
          message: `Scrollable DBC findings container height (${boxRect.height}px) exceeds 180px cap`,
        });
      }
    }

    const strictDbcOnboardingAudit =
      requireDbcOnboardingAudit || fixtureId === 'source-entry/dbc-bms-warnings';
    if (strictDbcOnboardingAudit && !activeDialog) {
      const card = doc.querySelector('.dbc-inspection-card');
      const disclosure = doc.querySelector('[data-testid="dbc-unsupported-disclosure"]');
      const trigger = disclosure?.querySelector('.disclosure-trigger');
      const collapsible = disclosure?.querySelector('.collapsible-grid');
      const advisoryScroll = doc.querySelector('[data-testid="dbc-unsupported-scroll"]');
      const nameInput = doc.querySelector(
        '.start-form-section .form-fields > label > input[autocomplete="off"]:not([readonly]):not(.dbc-channel-input)',
      );
      const dirInput = doc.querySelector('.path-picker > input.path-picker-readonly');
      const submitBtn = doc.querySelector('.start-form-submit button');

      if (!card || !isVisible(card)) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: '.dbc-inspection-card',
          message: 'Strict DBC onboarding audit requires visible .dbc-inspection-card',
        });
      }
      if (!disclosure || !trigger || !isVisible(trigger)) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-disclosure"]',
          message: 'Non-blocking DBC unsupported items must render inside collapsible Disclosure',
        });
      } else {
        const isOpen =
          disclosure.getAttribute('data-open') === 'true' ||
          trigger.getAttribute('aria-expanded') === 'true';
        if (isOpen) {
          violations.push({
            category: 'dbc-onboarding-layout',
            selector: '[data-testid="dbc-unsupported-disclosure"]',
            message: 'Non-blocking DBC unsupported Disclosure must be collapsed by default',
          });
        }
        if (collapsible) {
          const cRect = collapsible.getBoundingClientRect();
          if (cRect.height > 1) {
            violations.push({
              category: 'dbc-onboarding-layout',
              selector: '[data-testid="dbc-unsupported-disclosure"] .collapsible-grid',
              message: `Collapsed DBC warnings panel height (${Math.round(cRect.height)}px) must converge to <= 1px`,
            });
          }
        }
        if (advisoryScroll) {
          const collapsedTabIndex = Number.parseInt(
            advisoryScroll.getAttribute('tabindex') ?? '',
            10,
          );
          if (!isOpen && (collapsedTabIndex >= 0 || !advisoryScroll.closest('[inert]'))) {
            violations.push({
              category: 'dbc-onboarding-layout',
              selector: '[data-testid="dbc-unsupported-scroll"]',
              message:
                'Collapsed DBC warnings scroll container must stay out of Tab order (tabindex="-1" inside inert panel)',
            });
          }
        }
      }
      if (
        !nameInput ||
        !isVisible(nameInput) ||
        nameInput.matches(':disabled, [aria-disabled="true"]')
      ) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: '.start-form-section',
          message: 'Project name input must be visible and editable',
        });
      }
      if (!dirInput || !isVisible(dirInput) || !dirInput.readOnly) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: '.path-picker > input.path-picker-readonly',
          message:
            'Project directory picker must render visible readOnly .path-picker-readonly input',
        });
      } else if (!(dirInput.getAttribute('placeholder') || '').trim()) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: '.path-picker > input.path-picker-readonly',
          message: 'Project directory read-only picker must carry a clear placeholder prompt',
        });
      }
      if (!submitBtn || !isVisible(submitBtn)) {
        violations.push({
          category: 'dbc-onboarding-layout',
          selector: '.start-form-submit button',
          message: 'DBC preview primary button must be visible',
        });
      } else if (card && isVisible(card)) {
        const cardRect = card.getBoundingClientRect();
        const submitRect = submitBtn.getBoundingClientRect();
        const spanHeight = submitRect.bottom - cardRect.top;
        if (spanHeight > vh) {
          violations.push({
            category: 'dbc-onboarding-layout',
            selector: '.dbc-inspection-card',
            message: `DBC inspection card through preview button spans ${Math.round(spanHeight)}px (> viewport ${vh}px); warnings must stay collapsed`,
            detail: { spanHeight: Math.round(spanHeight), vh },
          });
        }
        const welcomeScroll = card.closest('.welcome-scroll');
        if (welcomeScroll && isVisible(welcomeScroll)) {
          const scRect = welcomeScroll.getBoundingClientRect();
          const nameRect =
            nameInput && isVisible(nameInput) ? nameInput.getBoundingClientRect() : null;
          const dirRect = dirInput && isVisible(dirInput) ? dirInput.getBoundingClientRect() : null;
          const nameScrollDelta = nameRect ? Math.max(0, nameRect.bottom - scRect.bottom) : null;
          const dirScrollDelta = dirRect ? Math.max(0, dirRect.bottom - scRect.bottom) : null;
          const naturalScrollDelta = Math.max(0, submitRect.bottom - scRect.bottom);
          const maxShortScroll = Math.round(scRect.height * 0.85);
          if (
            naturalScrollDelta > maxShortScroll ||
            (nameScrollDelta !== null && nameScrollDelta > maxShortScroll) ||
            (dirScrollDelta !== null && dirScrollDelta > maxShortScroll)
          ) {
            violations.push({
              category: 'dbc-onboarding-layout',
              selector: '.start-form-submit button',
              message: `From natural post-selection scroll position, preview button requires ${Math.round(naturalScrollDelta)}px scroll (> ${maxShortScroll}px single-step budget)`,
              detail: {
                nameScrollDelta: nameScrollDelta !== null ? Math.round(nameScrollDelta) : null,
                dirScrollDelta: dirScrollDelta !== null ? Math.round(dirScrollDelta) : null,
                naturalScrollDelta: Math.round(naturalScrollDelta),
                maxShortScroll,
                scrollerHeight: Math.round(scRect.height),
              },
            });
          }
        } else if (submitRect.bottom > vh + 1 || submitRect.top < -1) {
          violations.push({
            category: 'dbc-onboarding-layout',
            selector: '.start-form-submit button',
            message: `DBC preview button [${Math.round(submitRect.top)}, ${Math.round(submitRect.bottom)}] is pushed outside ${vh}px viewport`,
            detail: { top: Math.round(submitRect.top), bottom: Math.round(submitRect.bottom), vh },
          });
        }
      }
    }

    if (fixtureId === 'source-entry/in-tab' && !activeDialog) {
      const retainedEl = doc.querySelector(
        '.start-page > header > p[data-copy-role="standing"][data-copy-key="editor.source.retained"]',
      );
      if (!retainedEl || !isVisible(retainedEl)) {
        violations.push({
          category: 'unclassified-copy-slot',
          selector: '.start-page > header > p',
          message:
            'In-tab SourceEntry retained note must render visibly with data-copy-role="standing" and data-copy-key="editor.source.retained"',
        });
      }
    }

    // ------------------------------------------------------------------
    // 10. Theme computed-style hygiene (#1296):
    //     - Visible input/textarea ::placeholder must stay opaque (opacity === 1)
    //       so narrowest WCAG AA pairs (#989898/#313131, #767676/#FFFFFF) never fade.
    //     - Modern dark `:root` must keep --accent-fg distinct from --primary and
    //       expose non-empty --border-control.
    //     - Settings -> Appearance preset card labels must never truncate.
    // ------------------------------------------------------------------
    const parseCssColor = (raw) => {
      const value = (raw || '').trim().toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(value)) {
        return [
          Number.parseInt(value.slice(1, 3), 16),
          Number.parseInt(value.slice(3, 5), 16),
          Number.parseInt(value.slice(5, 7), 16),
        ];
      }
      if (/^#[0-9a-f]{3}$/.test(value)) {
        return [
          Number.parseInt(value[1] + value[1], 16),
          Number.parseInt(value[2] + value[2], 16),
          Number.parseInt(value[3] + value[3], 16),
        ];
      }
      const rgbMatch = value.match(/^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)/);
      if (rgbMatch) {
        return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
      }
      return null;
    };
    const contrastRgb = (a, b) => {
      const lum = (rgb) => {
        const c = rgb.map((v) => {
          const s = v / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      };
      const la = lum(a);
      const lb = lum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };

    const themeRootStyle = win.getComputedStyle(doc.documentElement);
    const rootAccentFg = (themeRootStyle.getPropertyValue('--accent-fg') || '')
      .trim()
      .toLowerCase();
    const rootPrimary = (themeRootStyle.getPropertyValue('--primary') || '').trim().toLowerCase();
    const rootBorderControl = (themeRootStyle.getPropertyValue('--border-control') || '').trim();
    const rootCanvas = (themeRootStyle.getPropertyValue('--canvas') || '').trim().toLowerCase();
    const rootSelection = (themeRootStyle.getPropertyValue('--selection') || '')
      .trim()
      .toLowerCase();
    const hasThemeContext = Boolean(
      doc.documentElement.dataset.theme ||
      doc.documentElement.dataset.themePreset ||
      rootAccentFg ||
      rootPrimary ||
      rootBorderControl,
    );
    if (hasThemeContext) {
      const missingTokens = [];
      if (!rootAccentFg) missingTokens.push('--accent-fg');
      if (!rootPrimary) missingTokens.push('--primary');
      if (!rootBorderControl) missingTokens.push('--border-control');
      if (missingTokens.length > 0) {
        violations.push({
          category: 'theme-computed-style',
          selector: ':root',
          message: `Missing computed theme token(s) on :root: ${missingTokens.join(', ')}`,
        });
      } else {
        const activePreset = doc.documentElement.dataset.themePreset || 'modern';
        const activeTheme = doc.documentElement.dataset.theme || 'light';
        if (activePreset === 'modern' && activeTheme === 'dark') {
          const primaryRgb = parseCssColor(rootPrimary);
          const accentRgb = parseCssColor(rootAccentFg);
          const isDefaultBlue =
            primaryRgb && primaryRgb[0] === 0 && primaryRgb[1] === 120 && primaryRgb[2] === 212;
          const isOfficialSky =
            accentRgb && accentRgb[0] === 77 && accentRgb[1] === 170 && accentRgb[2] === 252;
          if (isDefaultBlue) {
            if (!isOfficialSky) {
              violations.push({
                category: 'theme-computed-style',
                selector: ':root',
                message: `Default Modern dark --primary (#0078d4) must pair with official --accent-fg (#4daafc), got ${rootAccentFg}`,
              });
            }
          } else if (accentRgb) {
            const canvasRgb = parseCssColor(rootCanvas) || [31, 31, 31];
            const selectionRgb = parseCssColor(rootSelection) || [4, 57, 94];
            const minAccentContrast = Math.min(
              contrastRgb(accentRgb, canvasRgb),
              contrastRgb(accentRgb, selectionRgb),
            );
            if (minAccentContrast < 4.5) {
              violations.push({
                category: 'theme-computed-style',
                selector: ':root',
                message: `Modern dark custom --accent-fg (${rootAccentFg}) fails WCAG AA contrast (${minAccentContrast.toFixed(2)}:1 < 4.5:1)`,
              });
            }
          }
        }
      }
    }

    for (const inputEl of doc.querySelectorAll('input[placeholder], textarea[placeholder]')) {
      if (!isVisible(inputEl)) continue;
      if (activeDialog && !activeDialog.contains(inputEl)) continue;
      if (inputEl.disabled) continue;
      const phStyle = win.getComputedStyle(inputEl, '::placeholder');
      const phOpacity = Number.parseFloat(phStyle?.opacity || '');
      if (Number.isFinite(phOpacity) && phOpacity < 0.99) {
        violations.push({
          category: 'theme-computed-style',
          selector: `${describeEl(inputEl)}::placeholder`,
          message: `Placeholder opacity (${phOpacity}) must be 1 to preserve WCAG AA contrast`,
          detail: { opacity: phOpacity },
        });
      }
    }

    for (const nameEl of doc.querySelectorAll('.appearance-preset-grid .appearance-preset-name')) {
      if (!isVisible(nameEl)) continue;
      if (activeDialog && !activeDialog.contains(nameEl)) continue;
      if (nameEl.clientWidth > 0 && nameEl.scrollWidth > nameEl.clientWidth + 1) {
        violations.push({
          category: 'theme-computed-style',
          selector: describeEl(nameEl),
          message: `Appearance preset name truncated: "${(nameEl.textContent || '').trim()}" (scrollWidth=${nameEl.scrollWidth} > clientWidth=${nameEl.clientWidth})`,
        });
      }
    }
  }

  // ------------------------------------------------------------------
  // 9. Gate G2: Site-wide forbidden left accent stripe audit (#1275)
  //    Checks visible cards, list items, selection-painting controls,
  //    banners, notices, and gateway source/target/selected/hover states:
  //      (a) asymmetric thick left border (`borderLeftWidth >= 2px > borderTopWidth`),
  //      (b) single-side left `inset` box-shadow (`offsetX >= 2px, offsetY == 0, blur == 0`),
  //      (c) narrow vertical `::before` / `::after` accent bar along the left edge.
  //    In Chromium (`skipStaticCssomG2: true`), adjudication relies solely on
  //    authoritative computed styles (resting + CDP CSS.forcePseudoState(['hover'])).
  //    In jsdom/non-CDP fallback, CSSOM rules are filtered by enabled sheets and
  //    active media queries and merged in cascade order (specificity + source order).
  // ------------------------------------------------------------------
  const isTransparentColor = (raw) => {
    if (!raw || typeof raw !== 'string') return true;
    const v = raw.trim().toLowerCase();
    if (!v || v === 'none' || v === 'transparent') return true;
    const rgbaComma =
      /^rgba\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*([0-9.]+)\s*\)$/.exec(
        v,
      );
    if (rgbaComma && Number.parseFloat(rgbaComma[1]) === 0) return true;
    const slashAlpha = /\/\s*([0-9.]+%?)\s*\)$/.exec(v);
    if (slashAlpha) {
      const alpha = Number.parseFloat(slashAlpha[1]);
      if (Number.isFinite(alpha) && alpha === 0) return true;
    }
    return false;
  };

  const splitCssCommaList = (raw) => {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i];
      if (ch === '(') depth += 1;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(raw.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(raw.slice(start));
    return parts.map((s) => s.trim()).filter(Boolean);
  };

  const parsePxToken = (token) => {
    if (!token || typeof token !== 'string') return null;
    const t = token.trim().toLowerCase();
    if (t === '0') return 0;
    const m = /^(-?\d+(?:\.\d+)?)(px|rem|em)?$/.exec(t);
    if (!m) return null;
    const num = Number.parseFloat(m[1]);
    if (!Number.isFinite(num)) return null;
    if (m[2] === 'rem' || m[2] === 'em') return num * 16;
    if (!m[2] && num !== 0) return null;
    return num;
  };

  const stripBalancedFunctions = (raw) => {
    let out = '';
    let i = 0;
    while (i < raw.length) {
      const fnMatch = /^[a-zA-Z_-]+\(/.exec(raw.slice(i));
      if (fnMatch) {
        let depth = 0;
        let j = i + fnMatch[0].length - 1;
        while (j < raw.length) {
          if (raw[j] === '(') depth += 1;
          else if (raw[j] === ')') {
            depth -= 1;
            if (depth === 0) {
              j += 1;
              break;
            }
          }
          j += 1;
        }
        out += ' ';
        i = j;
      } else {
        out += raw[i];
        i += 1;
      }
    }
    return out;
  };

  const lookupCssCustomProperty = (el, varName) => {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      try {
        const val = (win.getComputedStyle(cur).getPropertyValue(varName) || '').trim();
        if (val) return val;
      } catch {
        // Ignore nodes without computed styles.
      }
      cur = cur.parentElement;
    }
    try {
      const rootVal = (
        win.getComputedStyle(doc.documentElement).getPropertyValue(varName) || ''
      ).trim();
      if (rootVal) return rootVal;
    } catch {
      // Ignore missing root computed styles.
    }
    return '';
  };

  const resolveCssVars = (rawValue, el, maxDepth = 4) => {
    if (!rawValue || typeof rawValue !== 'string' || !rawValue.includes('var(')) {
      return rawValue || '';
    }
    let current = rawValue;
    for (let pass = 0; pass < maxDepth && current.includes('var('); pass += 1) {
      let replaced = false;
      let out = '';
      let i = 0;
      while (i < current.length) {
        if (current.startsWith('var(', i)) {
          let depth = 0;
          let j = i + 3;
          while (j < current.length) {
            if (current[j] === '(') depth += 1;
            else if (current[j] === ')') {
              depth -= 1;
              if (depth === 0) break;
            }
            j += 1;
          }
          if (j < current.length && current[j] === ')') {
            const inner = current.slice(i + 4, j).trim();
            const commaIdx = inner.indexOf(',');
            const name = (commaIdx === -1 ? inner : inner.slice(0, commaIdx)).trim();
            const fallback = commaIdx === -1 ? '' : inner.slice(commaIdx + 1).trim();
            const resolved =
              (name.startsWith('--') ? lookupCssCustomProperty(el, name) : '') || fallback;
            if (resolved) {
              out += resolved;
              replaced = true;
            } else {
              out += current.slice(i, j + 1);
            }
            i = j + 1;
            continue;
          }
        }
        out += current[i];
        i += 1;
      }
      current = out;
      if (!replaced) break;
    }
    return current;
  };

  const detectLeftInsetShadowStripe = (rawBoxShadow, el = null) => {
    if (!rawBoxShadow || typeof rawBoxShadow !== 'string') return null;
    const expanded = el ? resolveCssVars(rawBoxShadow, el) : rawBoxShadow;
    const trimmed = expanded.trim();
    if (!trimmed || trimmed === 'none') return null;
    for (const layer of splitCssCommaList(trimmed)) {
      if (!/\binset\b/i.test(layer)) continue;
      if (
        /\btransparent\b/i.test(layer) ||
        /rgba\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*0(?:\.0+)?\s*\)/i.test(
          layer,
        ) ||
        /\/\s*0(?:\.0+)?%?\s*\)/i.test(layer)
      ) {
        continue;
      }
      const stripped = stripBalancedFunctions(layer).replace(/\binset\b/gi, ' ');
      const lengths = [];
      for (const tok of stripped.split(/\s+/).filter(Boolean)) {
        const px = parsePxToken(tok);
        if (px !== null) lengths.push(px);
      }
      if (lengths.length < 2) continue;
      const offsetX = lengths[0];
      const offsetY = lengths[1];
      const blur = lengths[2] ?? 0;
      if (offsetX >= 1.95 && Math.abs(offsetY) <= 0.5 && blur <= 0.5) {
        return { layer, offsetX, offsetY, blur };
      }
    }
    return null;
  };

  const detectBorderLeftStripe = (style, rect) => {
    if (rect && rect.width <= 8 && rect.height <= 8) return null;
    const leftStyle = (style.borderLeftStyle || '').trim().toLowerCase();
    if (!leftStyle || leftStyle === 'none' || leftStyle === 'hidden') return null;
    if (isTransparentColor(style.borderLeftColor)) return null;
    const bl = Number.parseFloat(style.borderLeftWidth || '0') || 0;
    const bt = Number.parseFloat(style.borderTopWidth || '0') || 0;
    if (bl >= 1.95 && bl > bt + 0.5) {
      return { borderLeftWidth: bl, borderTopWidth: bt };
    }
    return null;
  };

  const isJsdomEnv =
    options.enablePseudoComputedStyle === true
      ? false
      : typeof win?.navigator?.userAgent === 'string' && /jsdom/i.test(win.navigator.userAgent);

  const isExcludedPseudoHost = (el) =>
    el.matches(
      '.panel-resize-handle, .comm-split-handle, .document-tabs-shell, .bus-wire, .sched-seq-stem',
    );

  const evaluatePseudoBox = (pStyle, pseudo, parentHeight) => {
    if (!pStyle) return null;
    const content = (pStyle.content || '').trim();
    if (!content || content === 'none' || content === 'normal') return null;
    if (
      pStyle.display === 'none' ||
      pStyle.visibility === 'hidden' ||
      Number.parseFloat(pStyle.opacity || '1') === 0
    ) {
      return null;
    }
    const hasBg =
      !isTransparentColor(pStyle.backgroundColor) ||
      Boolean(pStyle.backgroundImage && pStyle.backgroundImage !== 'none');
    const pBorderLeft = Number.parseFloat(pStyle.borderLeftWidth || '0') || 0;
    const pBorderStyle = (pStyle.borderLeftStyle || '').trim().toLowerCase();
    const hasLeftBorder =
      pBorderLeft >= 1.95 &&
      pBorderStyle !== 'none' &&
      pBorderStyle !== 'hidden' &&
      !isTransparentColor(pStyle.borderLeftColor);
    if (!hasBg && !hasLeftBorder) return null;

    const rawW = parsePxToken(pStyle.width);
    const effWidth = rawW !== null && rawW > 0 ? rawW : hasLeftBorder ? pBorderLeft : 0;
    if (effWidth < 1.95 || effWidth > 6.5) return null;

    let effHeight = parsePxToken(pStyle.height);
    if (effHeight === null && (pStyle.height || '').trim() === '100%') {
      effHeight = parentHeight;
    }
    if (effHeight === null && (pStyle.position === 'absolute' || pStyle.position === 'fixed')) {
      const topPx = parsePxToken(pStyle.top);
      const bottomPx = parsePxToken(pStyle.bottom);
      if (topPx !== null && bottomPx !== null) {
        effHeight = Math.max(0, parentHeight - topPx - bottomPx);
      }
    }
    if (
      parentHeight <= 0 ||
      effHeight === null ||
      effHeight < parentHeight * 0.5 ||
      effHeight <= effWidth * 1.5
    ) {
      return null;
    }

    if (pStyle.position === 'absolute' || pStyle.position === 'fixed') {
      const leftPx = parsePxToken(pStyle.left);
      const rightPx = parsePxToken(pStyle.right);
      if (leftPx !== null) {
        if (leftPx < -1 || leftPx > 4.5) return null;
      } else if (rightPx !== null) {
        return null;
      } else if (pseudo !== '::before') {
        return null;
      }
    } else if (pseudo !== '::before') {
      return null;
    }

    return {
      pseudo,
      width: Number(effWidth.toFixed(1)),
      height: Number(effHeight.toFixed(1)),
      parentHeight: Math.round(parentHeight),
    };
  };

  const detectPseudoLeftStripe = (el, pseudo, parentRect) => {
    if (isJsdomEnv) return null;
    if (isExcludedPseudoHost(el)) return null;
    let pStyle;
    try {
      pStyle = win.getComputedStyle(el, pseudo);
    } catch {
      return null;
    }
    return evaluatePseudoBox(pStyle, pseudo, parentRect?.height || 0);
  };

  const leftAccentAuditSelector = (
    Array.isArray(leftAccentSelectors) && leftAccentSelectors.length > 0
      ? leftAccentSelectors
      : [
          '.workbench-dialog',
          '.project-preview-dialog .vcv-row:last-child',
          '.workbench-dialog > footer',
          '.arch-instance-picker-item',
          '.settings-tool-row',
          '.doctor-tool-row',
          '.preview-slot-dl',
          '.change-preview-table tbody tr',
          '.autra-card',
          '[class*="card"]',
          '.autra-banner',
          '[role="alert"]',
          '[role="status"]',
          '.notice',
          '.notice-toast',
          '.scope-notice',
          '.tb-prereq-strip',
          '.tb-alert-box',
          '.gw-item-card',
          '.gw-item-select',
          '.gw-bridge-card',
          '.gw-notice-strip',
          '.gw-issue-item',
          '.gw-candidate-row',
          '.dbc-delta-blocking-banner',
          '.can-remove-zero-banner',
          '.can-remove-finding-item',
          '.diag-delete-blocked',
          '.notif-item',
          '.tree-row',
          '.gen-list-row',
          '.gen-file-row',
          '.gen-tree-folder',
          '.asm-port-row',
          '.sched-rail-item',
          '[aria-pressed="true"]',
          '[aria-current="true"]',
          '[aria-selected="true"]',
          '[role="listitem"]',
          '[role="treeitem"]',
          '[role="option"]',
          'li',
        ]
  ).join(',');

  const auditedAccentEls = [...new Set(doc.querySelectorAll(leftAccentAuditSelector))].filter(
    (el) => isVisible(el) && (!activeDialog || activeDialog.contains(el)),
  );

  const hoverGroups = [];
  if (markHoverTargets) {
    for (const stale of doc.querySelectorAll('[data-g2-hover-target]')) {
      stale.removeAttribute('data-g2-hover-target');
    }
    const nextParity = new WeakMap();
    for (const el of auditedAccentEls) {
      let depth = 0;
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        if (parent.hasAttribute('data-g2-hover-target')) depth++;
      }
      // Two batches per audited depth suffice to separate adjacent siblings,
      // including selectors like .row:hover:has(+ .row:not(:hover)).
      const parity = nextParity.get(el.parentNode) ?? 0;
      nextParity.set(el.parentNode, 1 - parity);
      hoverGroups.push(2 * depth + parity);
      el.setAttribute('data-g2-hover-target', '1');
    }
  }

  const restingBorderFlagged = new Set();
  const restingShadowFlagged = new Set();
  const flaggedPseudoKeys = new Set();

  for (const el of auditedAccentEls) {
    const style = win.getComputedStyle(el);
    const rect = el.getBoundingClientRect();

    const borderHit = detectBorderLeftStripe(style, rect);
    if (borderHit) {
      restingBorderFlagged.add(el);
      violations.push({
        category: 'left-accent-stripe',
        selector: describeEl(el),
        message: `Forbidden asymmetric left border stripe (${borderHit.borderLeftWidth}px left vs ${borderHit.borderTopWidth}px top); use soft fill + uniform 1px border`,
        detail: { kind: 'border-left', ...borderHit },
      });
    }

    const shadowHit = detectLeftInsetShadowStripe(style.boxShadow, el);
    if (shadowHit) {
      restingShadowFlagged.add(el);
      violations.push({
        category: 'left-accent-stripe',
        selector: describeEl(el),
        message: `Forbidden left inset box-shadow accent stripe (${shadowHit.layer}); use soft fill + uniform 1px border`,
        detail: { kind: 'box-shadow-inset', ...shadowHit },
      });
    }

    for (const pseudo of ['::before', '::after']) {
      const pseudoHit = detectPseudoLeftStripe(el, pseudo, rect);
      if (pseudoHit) {
        const key = `${describeEl(el)}${pseudo}`;
        flaggedPseudoKeys.add(key);
        violations.push({
          category: 'left-accent-stripe',
          selector: key,
          message: `Forbidden left-edge ${pseudo} vertical accent bar (${pseudoHit.width}px × ${pseudoHit.height}px on ${pseudoHit.parentHeight}px parent)`,
          detail: { kind: 'pseudo-left-bar', ...pseudoHit },
        });
      }
    }
  }

  // Cascade-aware CSSOM fallback for jsdom / non-CDP environments ONLY.
  // Real Chromium (`runDomHardAssertions`) sets `skipStaticCssomG2: true` and evaluates
  // authoritative resting + CDP-forced :hover computed styles directly instead.
  if (!skipStaticCssomG2 && auditedAccentEls.length > 0 && doc.styleSheets) {
    const matchesMediaCondition = (rawMedia) => {
      const text = (rawMedia || '').trim();
      if (!text || text.toLowerCase() === 'all') return true;
      for (const branchRaw of splitCssCommaList(text)) {
        const branch = branchRaw.trim();
        if (!branch) continue;
        const lower = branch.toLowerCase();
        const negated = lower.startsWith('not ');
        const body = negated ? lower.slice(4).trim() : lower.replace(/^only\s+/, '');
        let ok = true;
        if (/\bprint\b/.test(body) && !/\bscreen\b/.test(body)) {
          ok = false;
        }
        const widthMatches = [
          ...body.matchAll(/\(\s*(min|max)-(width|height)\s*:\s*([0-9.]+)px\s*\)/g),
        ];
        for (const wm of widthMatches) {
          const bound = Number.parseFloat(wm[3]);
          const actual = wm[2] === 'width' ? vw : vh;
          if (wm[1] === 'min' ? actual < bound : actual > bound) {
            ok = false;
            break;
          }
        }
        if (
          ok &&
          widthMatches.length === 0 &&
          !/^(?:all|screen|print)$/.test(body) &&
          typeof win.matchMedia === 'function'
        ) {
          try {
            ok = Boolean(win.matchMedia(body).matches);
          } catch {
            ok = false;
          }
        }
        const finalOk = negated ? !ok : ok;
        if (finalOk) return true;
      }
      return false;
    };

    const computeSelectorSpecificity = (selector) => {
      const cleaned = selector
        .replace(/:where\([^)]*\)/gi, '')
        .replace(/::(?:before|after|[a-z-]+)/gi, (m) => ` ${m.slice(2)} `);
      const ids = (cleaned.match(/#[a-zA-Z_-][a-zA-Z0-9_-]*/g) || []).length;
      const classes = (cleaned.match(/\.[a-zA-Z_-][a-zA-Z0-9_-]*/g) || []).length;
      const attrs = (cleaned.match(/\[[^\]]+\]/g) || []).length;
      const pseudos = (cleaned.match(/:(?!not\(|is\(|has\(|where\()[a-zA-Z-]+/g) || []).length;
      const stripped = cleaned
        .replace(/#[a-zA-Z_-][a-zA-Z0-9_-]*/g, ' ')
        .replace(/\.[a-zA-Z_-][a-zA-Z0-9_-]*/g, ' ')
        .replace(/\[[^\]]+\]/g, ' ')
        .replace(/:[a-zA-Z-]+(?:\([^)]*\))?/g, ' ');
      const tags = (stripped.match(/\b[a-zA-Z][a-zA-Z0-9-]*\b/g) || []).length;
      return [ids, classes + attrs + pseudos, tags];
    };

    const compareCascade = (a, b) => {
      if (a.important !== b.important) return a.important ? 1 : -1;
      for (let i = 0; i < 3; i += 1) {
        if (a.spec[i] !== b.spec[i]) return a.spec[i] - b.spec[i];
      }
      return a.order - b.order;
    };

    const activeRules = [];
    let ruleOrder = 0;
    const collectActiveStyleRules = (ruleList) => {
      if (!ruleList) return;
      for (const rule of ruleList) {
        const isMedia = rule.type === 4 || (Boolean(rule.media) && !rule.selectorText);
        if (isMedia) {
          const cond = rule.conditionText || rule.media?.mediaText || '';
          if (!matchesMediaCondition(cond)) continue;
          collectActiveStyleRules(rule.cssRules);
          continue;
        }
        if (rule.type === 12) {
          const supported =
            typeof win.CSS?.supports === 'function'
              ? win.CSS.supports(rule.conditionText || '')
              : true;
          if (!supported) continue;
          collectActiveStyleRules(rule.cssRules);
          continue;
        }
        if (rule.selectorText && rule.style) {
          for (const part of splitCssCommaList(rule.selectorText)) {
            const hasHover = /:hover\b/i.test(part);
            const pseudoMatch = /::?(before|after)\b/i.exec(part);
            const pseudo = pseudoMatch ? `::${pseudoMatch[1].toLowerCase()}` : null;
            if (!hasHover && !pseudo) continue;
            const baseSelector = part
              .replace(/::?(?:before|after)\b/gi, '')
              .replace(/:hover\b/gi, '')
              .trim();
            if (!baseSelector) continue;
            activeRules.push({
              order: ruleOrder++,
              part,
              baseSelector,
              hasHover,
              pseudo,
              spec: computeSelectorSpecificity(part),
              style: rule.style,
            });
          }
          continue;
        }
        if (rule.cssRules) {
          collectActiveStyleRules(rule.cssRules);
        }
      }
    };

    for (const sheet of doc.styleSheets) {
      if (sheet.disabled) continue;
      const sheetMedia = sheet.media?.mediaText || '';
      if (sheetMedia && !matchesMediaCondition(sheetMedia)) continue;
      try {
        collectActiveStyleRules(sheet.cssRules);
      } catch {
        // Ignore cross-origin stylesheets.
      }
    }

    const parseBorderShorthand = (raw, el) => {
      const val = resolveCssVars(raw, el).trim();
      if (!val) return null;
      if (/^(?:none|hidden|0)$/i.test(val)) {
        return { width: 0, style: 'none', color: 'transparent' };
      }
      const tokens = stripBalancedFunctions(val).split(/\s+/).filter(Boolean);
      let width = null;
      let styleWord = null;
      for (const tok of tokens) {
        const px = parsePxToken(tok);
        if (px !== null && width === null) {
          width = px;
        } else if (
          /^(?:none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i.test(tok)
        ) {
          styleWord = tok.toLowerCase();
        }
      }
      let color = null;
      if (/\btransparent\b/i.test(val)) {
        color = 'transparent';
      } else {
        const colorFn = /(?:rgba?|hsla?|oklch|lab|lch|color|var)\([^)]*\)|#[0-9a-f]{3,8}\b/i.exec(
          val,
        );
        if (colorFn) {
          color = colorFn[0];
        } else {
          const leftover = tokens.find(
            (tok) =>
              parsePxToken(tok) === null &&
              !/^(?:none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|thin|medium|thick)$/i.test(
                tok,
              ),
          );
          if (leftover) color = leftover;
        }
      }
      return { width, style: styleWord, color };
    };

    const readRuleProp = (ruleStyle, prop) => {
      const val = (ruleStyle.getPropertyValue(prop) || '').trim();
      const important = (ruleStyle.getPropertyPriority(prop) || '').toLowerCase() === 'important';
      return { val, important };
    };

    const expandInsetShorthand = (rawInset) => {
      const toks = rawInset.trim().split(/\s+/).filter(Boolean);
      if (toks.length === 1)
        return { top: toks[0], right: toks[0], bottom: toks[0], left: toks[0] };
      if (toks.length === 2)
        return { top: toks[0], right: toks[1], bottom: toks[0], left: toks[1] };
      if (toks.length === 3)
        return { top: toks[0], right: toks[1], bottom: toks[2], left: toks[1] };
      if (toks.length >= 4) return { top: toks[0], right: toks[1], bottom: toks[2], left: toks[3] };
      return {};
    };

    const resolvePseudoCascade = (el, pseudo, includeHover) => {
      const matched = activeRules.filter((r) => {
        if (r.pseudo !== pseudo) return false;
        if (!includeHover && r.hasHover) return false;
        try {
          return el.matches(r.baseSelector);
        } catch {
          return false;
        }
      });
      if (matched.length === 0) return null;
      if (includeHover && !matched.some((r) => r.hasHover)) return null;

      const propWinners = new Map();
      const assignProp = (prop, val, important, rule) => {
        if (!val) return;
        const candidate = { val, important, spec: rule.spec, order: rule.order };
        const prev = propWinners.get(prop);
        if (!prev || compareCascade(candidate, prev) >= 0) {
          propWinners.set(prop, candidate);
        }
      };

      for (const rule of matched) {
        const rs = rule.style;
        const insetDecl = readRuleProp(rs, 'inset');
        if (insetDecl.val) {
          const sides = expandInsetShorthand(resolveCssVars(insetDecl.val, el));
          for (const [side, sideVal] of Object.entries(sides)) {
            assignProp(side, sideVal, insetDecl.important, rule);
          }
        }
        const bgDecl = readRuleProp(rs, 'background');
        if (bgDecl.val) {
          const resolvedBg = resolveCssVars(bgDecl.val, el);
          if (/^(?:none|transparent)$/i.test(resolvedBg)) {
            assignProp('background-color', 'transparent', bgDecl.important, rule);
            assignProp('background-image', 'none', bgDecl.important, rule);
          } else if (/\burl\(|\bgradient\(/i.test(resolvedBg)) {
            assignProp('background-image', resolvedBg, bgDecl.important, rule);
          } else {
            assignProp('background-color', resolvedBg, bgDecl.important, rule);
          }
        }
        const blDecl = readRuleProp(rs, 'border-left');
        if (blDecl.val) {
          const parsed = parseBorderShorthand(blDecl.val, el);
          if (parsed) {
            if (parsed.width !== null) {
              assignProp('border-left-width', `${parsed.width}px`, blDecl.important, rule);
            }
            if (parsed.style) assignProp('border-left-style', parsed.style, blDecl.important, rule);
            if (parsed.color) assignProp('border-left-color', parsed.color, blDecl.important, rule);
          }
        }
        for (const prop of [
          'content',
          'display',
          'visibility',
          'opacity',
          'background-color',
          'background-image',
          'border-left-width',
          'border-left-style',
          'border-left-color',
          'width',
          'height',
          'position',
          'left',
          'right',
          'top',
          'bottom',
        ]) {
          const d = readRuleProp(rs, prop);
          if (d.val) {
            assignProp(prop, resolveCssVars(d.val, el), d.important, rule);
          }
        }
      }

      const get = (prop, fallback = '') => propWinners.get(prop)?.val ?? fallback;
      const syntheticStyle = {
        content: get('content', 'none'),
        display: get('display', 'inline'),
        visibility: get('visibility', 'visible'),
        opacity: get('opacity', '1'),
        backgroundColor: get('background-color', 'transparent'),
        backgroundImage: get('background-image', 'none'),
        borderLeftWidth: get('border-left-width', '0px'),
        borderLeftStyle: get('border-left-style', 'none'),
        borderLeftColor: get('border-left-color', 'transparent'),
        width: get('width', 'auto'),
        height: get('height', 'auto'),
        position: get('position', 'static'),
        left: get('left', 'auto'),
        right: get('right', 'auto'),
        top: get('top', 'auto'),
        bottom: get('bottom', 'auto'),
      };
      return evaluatePseudoBox(syntheticStyle, pseudo, el.getBoundingClientRect().height);
    };

    for (const el of auditedAccentEls) {
      const restingStyle = win.getComputedStyle(el);
      const rect = el.getBoundingClientRect();

      // 1) Cascaded pseudo-elements (resting & hover)
      if (!isExcludedPseudoHost(el)) {
        for (const pseudo of ['::before', '::after']) {
          const restingKey = `${describeEl(el)}${pseudo}`;
          if (!flaggedPseudoKeys.has(restingKey)) {
            const restingPseudoHit = resolvePseudoCascade(el, pseudo, false);
            if (restingPseudoHit) {
              flaggedPseudoKeys.add(restingKey);
              violations.push({
                category: 'left-accent-stripe',
                selector: restingKey,
                message: `Forbidden left-edge ${pseudo} vertical accent bar (${restingPseudoHit.width}px × ${restingPseudoHit.height}px on ${restingPseudoHit.parentHeight}px parent)`,
                detail: { kind: 'pseudo-left-bar', ...restingPseudoHit },
              });
            }
          }
          const hoverPseudoHit = resolvePseudoCascade(el, pseudo, true);
          if (hoverPseudoHit) {
            const hoverKey = `${describeEl(el)}:hover${pseudo}`;
            if (!flaggedPseudoKeys.has(hoverKey) && !flaggedPseudoKeys.has(restingKey)) {
              flaggedPseudoKeys.add(hoverKey);
              violations.push({
                category: 'left-accent-stripe',
                selector: hoverKey,
                message: `Forbidden :hover left-edge ${pseudo} vertical accent bar (${hoverPseudoHit.width}px × ${hoverPseudoHit.height}px on ${hoverPseudoHit.parentHeight}px parent)`,
                detail: { kind: 'hover-pseudo-left-bar', ...hoverPseudoHit },
              });
            }
          }
        }
      }

      // 2) Cascaded :hover border & box-shadow on top of actual resting computed style
      const hoverElementRules = activeRules
        .filter((r) => {
          if (!r.hasHover || r.pseudo) return false;
          try {
            return el.matches(r.baseSelector);
          } catch {
            return false;
          }
        })
        .sort((a, b) => compareCascade({ ...a, important: false }, { ...b, important: false }));

      if (hoverElementRules.length > 0) {
        let effShadow = restingStyle.boxShadow || 'none';
        let effTopWidth = Number.parseFloat(restingStyle.borderTopWidth || '0') || 0;
        let effLeftWidth = Number.parseFloat(restingStyle.borderLeftWidth || '0') || 0;
        let effLeftStyle = (restingStyle.borderLeftStyle || 'none').trim().toLowerCase();
        let effLeftColor = restingStyle.borderLeftColor || 'transparent';

        for (const rule of hoverElementRules) {
          const rs = rule.style;
          const shadowVal = (rs.getPropertyValue('box-shadow') || '').trim();
          if (shadowVal) effShadow = resolveCssVars(shadowVal, el);

          const borderVal = (rs.getPropertyValue('border') || '').trim();
          if (borderVal) {
            const parsed = parseBorderShorthand(borderVal, el);
            if (parsed) {
              if (parsed.width !== null) {
                effTopWidth = parsed.width;
                effLeftWidth = parsed.width;
              }
              if (parsed.style) effLeftStyle = parsed.style;
              if (parsed.color) effLeftColor = parsed.color;
            }
          }
          const borderWidthVal = (rs.getPropertyValue('border-width') || '').trim();
          if (borderWidthVal) {
            const toks = resolveCssVars(borderWidthVal, el).split(/\s+/).filter(Boolean);
            const tPx = parsePxToken(toks[0]);
            const lPx = parsePxToken(toks[3] ?? toks[1] ?? toks[0]);
            if (tPx !== null) effTopWidth = tPx;
            if (lPx !== null) effLeftWidth = lPx;
          }
          const borderTopVal = (rs.getPropertyValue('border-top') || '').trim();
          if (borderTopVal) {
            const parsed = parseBorderShorthand(borderTopVal, el);
            if (parsed && parsed.width !== null) effTopWidth = parsed.width;
          }
          const borderTopWidthVal = (rs.getPropertyValue('border-top-width') || '').trim();
          if (borderTopWidthVal) {
            const px = parsePxToken(resolveCssVars(borderTopWidthVal, el));
            if (px !== null) effTopWidth = px;
          }
          const borderLeftVal = (rs.getPropertyValue('border-left') || '').trim();
          if (borderLeftVal) {
            const parsed = parseBorderShorthand(borderLeftVal, el);
            if (parsed) {
              if (parsed.width !== null) effLeftWidth = parsed.width;
              if (parsed.style) effLeftStyle = parsed.style;
              if (parsed.color) effLeftColor = parsed.color;
            }
          }
          const borderLeftWidthVal = (rs.getPropertyValue('border-left-width') || '').trim();
          if (borderLeftWidthVal) {
            const px = parsePxToken(resolveCssVars(borderLeftWidthVal, el));
            if (px !== null) effLeftWidth = px;
          }
          const borderLeftStyleVal = (rs.getPropertyValue('border-left-style') || '').trim();
          if (borderLeftStyleVal) {
            effLeftStyle = resolveCssVars(borderLeftStyleVal, el).trim().toLowerCase();
          }
          const borderLeftColorVal = (rs.getPropertyValue('border-left-color') || '').trim();
          if (borderLeftColorVal) {
            effLeftColor = resolveCssVars(borderLeftColorVal, el).trim();
          }
          const borderColorVal = (rs.getPropertyValue('border-color') || '').trim();
          if (borderColorVal && !borderLeftColorVal) {
            effLeftColor = resolveCssVars(borderColorVal, el).trim();
          }
        }

        if (!restingShadowFlagged.has(el)) {
          const hoverShadowHit = detectLeftInsetShadowStripe(effShadow, el);
          if (hoverShadowHit) {
            violations.push({
              category: 'left-accent-stripe',
              selector: `${describeEl(el)}:hover`,
              message: `Forbidden :hover left inset box-shadow accent stripe (${hoverShadowHit.layer})`,
              detail: { kind: 'hover-box-shadow-inset', ...hoverShadowHit },
            });
          }
        }

        if (!restingBorderFlagged.has(el)) {
          const hoverBorderHit = detectBorderLeftStripe(
            {
              borderLeftWidth: `${effLeftWidth}px`,
              borderTopWidth: `${effTopWidth}px`,
              borderLeftStyle: effLeftStyle,
              borderLeftColor: effLeftColor,
            },
            rect,
          );
          if (hoverBorderHit) {
            violations.push({
              category: 'left-accent-stripe',
              selector: `${describeEl(el)}:hover`,
              message: `Forbidden :hover asymmetric left border stripe (${hoverBorderHit.borderLeftWidth}px left vs ${hoverBorderHit.borderTopWidth}px top)`,
              detail: { kind: 'hover-border-left', ...hoverBorderHit },
            });
          }
        }
      }
    }
  }

  return {
    viewport: { width: vw, height: vh },
    testbenchMonitorTop,
    hoverTargetCount: auditedAccentEls.length,
    hoverGroups,
    missingHoverMarker:
      onlyG2LeftAccent && auditedAccentEls.some((el) => !el.hasAttribute('data-g2-hover-target')),
    violations,
  };
}

/**
 * Evaluates all DOM-based hard assertions inside the browser context.
 * In Chromium, runs a full-coverage CDP :hover computed-style pass across EVERY
 * visible audited G2 target (no sample cap) and reports CDP errors explicitly.
 */
export async function runDomHardAssertions(
  page,
  { checkTestbenchMonitor = false, fixtureId = null, requireCommMatrixAudit = false } = {},
) {
  const ctx = typeof page?.context === 'function' ? page.context() : null;
  const hasCdp = Boolean(ctx && typeof ctx.newCDPSession === 'function');

  const domAudit = await page.evaluate(auditDomHardAssertions, {
    checkMonitor: checkTestbenchMonitor,
    fixtureId,
    requireCommMatrixAudit,
    standingKeys: STANDING_COPY_KEYS,
    nonStandingRoles: NON_STANDING_SLOT_CLASSIFICATION,
    validCopyRoles: VALID_COPY_ROLES,
    leftAccentSelectors: LEFT_ACCENT_AUDIT_SELECTORS,
    skipStaticCssomG2: hasCdp,
    markHoverTargets: hasCdp,
  });

  if (hasCdp && domAudit.hoverTargetCount > 0) {
    let cdp = null;
    const forcedNodeIds = [];
    const isStaleCdpNodeError = (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      return /Could not find node with given id|No node with given id|G2 marker coverage/i.test(
        msg,
      );
    };
    const clearForcedNodes = async () => {
      if (!cdp) return;
      while (forcedNodeIds.length > 0) {
        const nodeId = forcedNodeIds.pop();
        await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {});
      }
    };
    try {
      cdp = await ctx.newCDPSession(page);
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');

      let marked = domAudit;
      const hoverViolations = [];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
          const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
            nodeId: root.nodeId,
            selector: '[data-g2-hover-target="1"]',
          });
          const uniqueNodeIds = [...new Set(nodeIds || [])];
          if (uniqueNodeIds.length !== marked.hoverTargetCount) {
            throw new Error(
              `G2 marker coverage: found ${uniqueNodeIds.length} of ${marked.hoverTargetCount} targets`,
            );
          }
          // DOM.querySelectorAll uses document order, as does the marking pass.
          const groups = new Map();
          for (const [index, nodeId] of uniqueNodeIds.entries()) {
            const group = marked.hoverGroups[index];
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(nodeId);
          }
          for (const group of groups.values()) {
            for (const nodeId of group) {
              await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
              forcedNodeIds.push(nodeId);
            }
            const pass = await page.evaluate(auditDomHardAssertions, {
              onlyG2LeftAccent: true,
              skipStaticCssomG2: true,
              leftAccentSelectors: LEFT_ACCENT_AUDIT_SELECTORS,
            });
            hoverViolations.push(...pass.violations);
            if (pass.missingHoverMarker || pass.hoverTargetCount !== marked.hoverTargetCount)
              throw new Error('G2 marker coverage changed during hover');
            await clearForcedNodes();
          }
          break;
        } catch (err) {
          if (attempt === 0 && isStaleCdpNodeError(err)) {
            // A transient element (such as an auto-dismissing toast) unmounted between
            // DOM.querySelectorAll and CSS.forcePseudoState; clear partial state, re-mark
            // live visible targets once, and re-run cleanly.
            await clearForcedNodes();
            const refreshed = await page.evaluate(auditDomHardAssertions, {
              onlyG2LeftAccent: true,
              skipStaticCssomG2: true,
              markHoverTargets: true,
              leftAccentSelectors: LEFT_ACCENT_AUDIT_SELECTORS,
            });
            marked = refreshed;
            hoverViolations.push(...refreshed.violations);
            if (marked.hoverTargetCount === 0)
              throw new Error('G2 lost all marked candidates during retry');
            continue;
          }
          throw err;
        }
      }

      if (hoverViolations.length) {
        const existingKeys = new Set(
          domAudit.violations.map((v) => `${v.category}|${v.selector}|${v.message}`),
        );
        for (const v of hoverViolations) {
          if (v.category !== 'left-accent-stripe') continue;
          const key = `${v.category}|${v.selector}|${v.message}`;
          if (!existingKeys.has(key)) {
            existingKeys.add(key);
            domAudit.violations.push({
              ...v,
              message: `[hover-computed] ${v.message}`,
            });
          }
        }
      }
    } catch (err) {
      domAudit.violations.push({
        category: 'g2-hover-audit-error',
        selector: 'cdp-hover-audit',
        message: `G2 Chromium CDP hover audit failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      await clearForcedNodes();
      await page
        .evaluate(() => {
          for (const el of document.querySelectorAll('[data-g2-hover-target]')) {
            el.removeAttribute('data-g2-hover-target');
          }
        })
        .catch(() => {});
      if (cdp) {
        await cdp.detach().catch(() => {});
      }
    }
  }

  // Real Chromium interactive check for DBC onboarding expanded geometry + W3C ACT 0ssw9k keyboard scrolling (#1281 R2).
  if (
    fixtureId === 'source-entry/dbc-bms-warnings' &&
    typeof page?.keyboard?.press === 'function'
  ) {
    const savedScrollTop = await page.evaluate(
      () => document.querySelector('.welcome-scroll')?.scrollTop ?? 0,
    );
    const triggerSelector = '[data-testid="dbc-unsupported-disclosure"] > .disclosure-trigger';
    try {
      // 1. Collapsed state must NOT admit the scroll box into Tab order.
      await page.focus(triggerSelector);
      await page.keyboard.press('Tab');
      const collapsedTabTarget = await page.evaluate(() => ({
        testId: document.activeElement?.getAttribute('data-testid') ?? null,
        insideCollapsedPanel: Boolean(
          document.activeElement?.closest(
            '[data-testid="dbc-unsupported-disclosure"] .collapsible-grid',
          ),
        ),
      }));
      if (
        collapsedTabTarget.testId === 'dbc-unsupported-scroll' ||
        collapsedTabTarget.insideCollapsedPanel
      ) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-scroll"]',
          message: 'Tab entered collapsed DBC warnings panel despite inert state',
        });
      }

      // 2. Expand disclosure and assert real DOM geometry (38 items, height <= 180px, scrollable, zero hscroll).
      await page.click(triggerSelector);
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );

      const expandedGeom = await page.evaluate(() => {
        const disc = document.querySelector('[data-testid="dbc-unsupported-disclosure"]');
        const scrollEl = document.querySelector('[data-testid="dbc-unsupported-scroll"]');
        const items = document.querySelectorAll('[data-testid="dbc-unsupported-list"] > li');
        const rect = scrollEl?.getBoundingClientRect();
        return {
          open: disc?.getAttribute('data-open') === 'true',
          itemCount: items.length,
          height: rect ? rect.height : null,
          clientHeight: scrollEl?.clientHeight ?? 0,
          scrollHeight: scrollEl?.scrollHeight ?? 0,
          clientWidth: scrollEl?.clientWidth ?? 0,
          scrollWidth: scrollEl?.scrollWidth ?? 0,
          tabIndex: scrollEl?.getAttribute('tabindex') ?? null,
          role: scrollEl?.getAttribute('role') ?? null,
          ariaLabel: (scrollEl?.getAttribute('aria-label') || '').trim(),
          inertAncestor: Boolean(scrollEl?.closest('[inert]')),
        };
      });

      if (!expandedGeom.open) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-disclosure"]',
          message: 'Clicking DBC warnings disclosure trigger failed to expand panel',
        });
      }
      if (expandedGeom.itemCount !== 38) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-list"]',
          message: `Expected 38 expanded DBC notice items in browser DOM, found ${expandedGeom.itemCount}`,
        });
      }
      if (expandedGeom.height === null || expandedGeom.height > 180) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-scroll"]',
          message: `Expanded DBC warnings scroll box height (${expandedGeom.height}) exceeds 180px cap`,
        });
      }
      if (expandedGeom.scrollHeight <= expandedGeom.clientHeight + 20) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-scroll"]',
          message: `Expanded 38-item DBC warnings box must overflow vertically (scrollHeight=${expandedGeom.scrollHeight}, clientHeight=${expandedGeom.clientHeight})`,
        });
      }
      if (expandedGeom.scrollWidth > expandedGeom.clientWidth) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-scroll"]',
          message: `Expanded DBC warnings box overflows horizontally (scrollWidth=${expandedGeom.scrollWidth}, clientWidth=${expandedGeom.clientWidth})`,
        });
      }
      if (
        expandedGeom.tabIndex !== '0' ||
        expandedGeom.role !== 'region' ||
        !expandedGeom.ariaLabel ||
        expandedGeom.inertAncestor
      ) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-scroll"]',
          message: `Expanded DBC warnings scroll box missing W3C ACT 0ssw9k accessibility contract: ${JSON.stringify(expandedGeom)}`,
        });
      }

      // 3. Keyboard Tab into scroll region -> PageDown & End reveal last item -> Tab out.
      await page.focus(triggerSelector);
      await page.keyboard.press('Tab');
      const focusedScrollTestId = await page.evaluate(
        () => document.activeElement?.getAttribute('data-testid') ?? null,
      );
      if (focusedScrollTestId !== 'dbc-unsupported-scroll') {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-unsupported-scroll"]',
          message: `Expected Tab from expanded disclosure trigger to focus dbc-unsupported-scroll, got "${focusedScrollTestId}"`,
        });
      } else {
        await page.keyboard.press('PageDown');
        await page
          .waitForFunction(
            (sel) => {
              const el = document.querySelector(sel);
              return Boolean(el && el.scrollTop > 0);
            },
            '[data-testid="dbc-unsupported-scroll"]',
            { timeout: 1500 },
          )
          .catch(() => {});
        const afterPageDown = await page.evaluate(
          () => document.querySelector('[data-testid="dbc-unsupported-scroll"]')?.scrollTop ?? 0,
        );
        if (afterPageDown <= 0) {
          domAudit.violations.push({
            category: 'dbc-onboarding-layout',
            selector: '[data-testid="dbc-unsupported-scroll"]',
            message: `Pressing PageDown on focused DBC warnings scroll box did not scroll (scrollTop=${afterPageDown})`,
          });
        }
        await page.keyboard.press('End');
        await page
          .waitForFunction(
            ([scrollSel, lastSel]) => {
              const scrollEl = document.querySelector(scrollSel);
              const lastItem = document.querySelector(lastSel);
              if (!scrollEl || !lastItem) return false;
              const sRect = scrollEl.getBoundingClientRect();
              const lRect = lastItem.getBoundingClientRect();
              return (
                scrollEl.scrollTop > 0 &&
                lRect.bottom <= sRect.bottom + 2 &&
                lRect.top >= sRect.top - 2
              );
            },
            [
              '[data-testid="dbc-unsupported-scroll"]',
              '[data-testid="dbc-unsupported-list"] > li:last-child',
            ],
            { timeout: 1500 },
          )
          .catch(() => {});
        const endState = await page.evaluate(() => {
          const scrollEl = document.querySelector('[data-testid="dbc-unsupported-scroll"]');
          const lastItem = document.querySelector(
            '[data-testid="dbc-unsupported-list"] > li:last-child',
          );
          if (!scrollEl || !lastItem) return null;
          const sRect = scrollEl.getBoundingClientRect();
          const lRect = lastItem.getBoundingClientRect();
          return {
            scrollTop: scrollEl.scrollTop,
            lastVisible: lRect.bottom <= sRect.bottom + 2 && lRect.top >= sRect.top - 2,
          };
        });
        if (!endState || endState.scrollTop <= 0 || !endState.lastVisible) {
          domAudit.violations.push({
            category: 'dbc-onboarding-layout',
            selector: '[data-testid="dbc-unsupported-scroll"]',
            message: `Pressing End on focused DBC warnings scroll box failed to reveal last item: ${JSON.stringify(endState)}`,
          });
        }
        await page.keyboard.press('Tab');
        const exitedScroll = await page.evaluate(
          () =>
            document.activeElement?.getAttribute('data-testid') !== 'dbc-unsupported-scroll' &&
            !document.activeElement?.closest('[data-testid="dbc-unsupported-scroll"]'),
        );
        if (!exitedScroll) {
          domAudit.violations.push({
            category: 'dbc-onboarding-layout',
            selector: '[data-testid="dbc-unsupported-scroll"]',
            message: 'Pressing Tab did not exit dbc-unsupported-scroll',
          });
        }
      }
    } finally {
      // Restore default collapsed state & original natural scroll position before screenshot capture.
      const stillOpen = await page
        .evaluate(
          () =>
            document
              .querySelector('[data-testid="dbc-unsupported-disclosure"]')
              ?.getAttribute('data-open') === 'true',
        )
        .catch(() => false);
      if (stillOpen) {
        await page.click(triggerSelector).catch(() => {});
        await page
          .evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
          .catch(() => {});
      }
      await page
        .evaluate((top) => {
          const scroller = document.querySelector('.welcome-scroll');
          if (scroller) scroller.scrollTop = top;
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }, savedScrollTop)
        .catch(() => {});
    }
  }

  // Real Chromium keyboard scrolling check (W3C ACT 0ssw9k) for overflowing blocking conflicts (#1281 R2).
  if (
    fixtureId === 'source-entry/dbc-blocking-conflicts' &&
    typeof page?.keyboard?.press === 'function'
  ) {
    const savedScrollTop = await page.evaluate(
      () => document.querySelector('.welcome-scroll')?.scrollTop ?? 0,
    );
    try {
      const geom = await page.evaluate(() => {
        const alertEl = document.querySelector('[data-testid="dbc-blocking-conflicts"]');
        const scrollEl = document.querySelector('[data-testid="dbc-blocking-conflicts-scroll"]');
        const items = document.querySelectorAll('[data-testid="dbc-blocking-conflicts-list"] > li');
        const rect = scrollEl?.getBoundingClientRect();
        return {
          roleAlert: alertEl?.getAttribute('role') === 'alert',
          insideDisclosure: Boolean(alertEl?.closest('.disclosure, [inert]')),
          itemCount: items.length,
          height: rect ? rect.height : null,
          clientHeight: scrollEl?.clientHeight ?? 0,
          scrollHeight: scrollEl?.scrollHeight ?? 0,
          clientWidth: scrollEl?.clientWidth ?? 0,
          scrollWidth: scrollEl?.scrollWidth ?? 0,
          tabIndex: scrollEl?.getAttribute('tabindex') ?? null,
          role: scrollEl?.getAttribute('role') ?? null,
          ariaLabel: (scrollEl?.getAttribute('aria-label') || '').trim(),
        };
      });
      if (!geom.roleAlert || geom.insideDisclosure) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-blocking-conflicts"]',
          message:
            'Blocking DBC conflicts must stay visibly rendered in role="alert" outside Disclosure',
        });
      }
      if (geom.height === null || geom.height > 180) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-blocking-conflicts-scroll"]',
          message: `Blocking DBC conflicts scroll box height (${geom.height}) exceeds 180px cap`,
        });
      }
      if (geom.scrollHeight <= geom.clientHeight + 20) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-blocking-conflicts-scroll"]',
          message: `Overflowing blocking conflicts box must scroll vertically (scrollHeight=${geom.scrollHeight}, clientHeight=${geom.clientHeight})`,
        });
      }
      if (geom.scrollWidth > geom.clientWidth) {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-blocking-conflicts-scroll"]',
          message: `Blocking conflicts box overflows horizontally (scrollWidth=${geom.scrollWidth}, clientWidth=${geom.clientWidth})`,
        });
      }
      await page.focus('[data-select-name="dbcEcuNode"]');
      await page.keyboard.press('Tab');
      const entered = await page.evaluate(
        () => document.activeElement?.getAttribute('data-testid') ?? null,
      );
      if (entered !== 'dbc-blocking-conflicts-scroll') {
        domAudit.violations.push({
          category: 'dbc-onboarding-layout',
          selector: '[data-testid="dbc-blocking-conflicts-scroll"]',
          message: `Expected Tab from ECU select to enter dbc-blocking-conflicts-scroll, got "${entered}"`,
        });
      } else {
        await page.keyboard.press('PageDown');
        await page
          .waitForFunction(
            (sel) => {
              const el = document.querySelector(sel);
              return Boolean(el && el.scrollTop > 0);
            },
            '[data-testid="dbc-blocking-conflicts-scroll"]',
            { timeout: 1500 },
          )
          .catch(() => {});
        const afterPageDown = await page.evaluate(
          () =>
            document.querySelector('[data-testid="dbc-blocking-conflicts-scroll"]')?.scrollTop ?? 0,
        );
        if (afterPageDown <= 0) {
          domAudit.violations.push({
            category: 'dbc-onboarding-layout',
            selector: '[data-testid="dbc-blocking-conflicts-scroll"]',
            message: `Pressing PageDown on blocking conflicts scroll box did not scroll (scrollTop=${afterPageDown})`,
          });
        }
        await page.keyboard.press('End');
        await page
          .waitForFunction(
            ([scrollSel, lastSel]) => {
              const scrollEl = document.querySelector(scrollSel);
              const lastItem = document.querySelector(lastSel);
              if (!scrollEl || !lastItem) return false;
              const sRect = scrollEl.getBoundingClientRect();
              const lRect = lastItem.getBoundingClientRect();
              return (
                scrollEl.scrollTop > 0 &&
                lRect.bottom <= sRect.bottom + 2 &&
                lRect.top >= sRect.top - 2
              );
            },
            [
              '[data-testid="dbc-blocking-conflicts-scroll"]',
              '[data-testid="dbc-blocking-conflicts-list"] > li:last-child',
            ],
            { timeout: 1500 },
          )
          .catch(() => {});
        const endState = await page.evaluate(() => {
          const scrollEl = document.querySelector('[data-testid="dbc-blocking-conflicts-scroll"]');
          const lastItem = document.querySelector(
            '[data-testid="dbc-blocking-conflicts-list"] > li:last-child',
          );
          if (!scrollEl || !lastItem) return null;
          const sRect = scrollEl.getBoundingClientRect();
          const lRect = lastItem.getBoundingClientRect();
          return {
            scrollTop: scrollEl.scrollTop,
            lastVisible: lRect.bottom <= sRect.bottom + 2 && lRect.top >= sRect.top - 2,
          };
        });
        if (!endState || endState.scrollTop <= 0 || !endState.lastVisible) {
          domAudit.violations.push({
            category: 'dbc-onboarding-layout',
            selector: '[data-testid="dbc-blocking-conflicts-scroll"]',
            message: `Pressing End on blocking conflicts scroll box failed to reveal last conflict: ${JSON.stringify(endState)}`,
          });
        }
        await page.keyboard.press('Tab');
        const exitedToTrigger = await page.evaluate(() =>
          Boolean(
            document.activeElement?.closest('[data-testid="dbc-unsupported-disclosure"]') &&
            document.activeElement?.classList.contains('disclosure-trigger'),
          ),
        );
        if (!exitedToTrigger) {
          domAudit.violations.push({
            category: 'dbc-onboarding-layout',
            selector: '[data-testid="dbc-blocking-conflicts-scroll"]',
            message:
              'Pressing Tab did not move from blocking conflicts scroll box to advisory disclosure trigger',
          });
        }
      }
    } finally {
      await page
        .evaluate((top) => {
          const conflictScroll = document.querySelector(
            '[data-testid="dbc-blocking-conflicts-scroll"]',
          );
          if (conflictScroll) conflictScroll.scrollTop = 0;
          const scroller = document.querySelector('.welcome-scroll');
          if (scroller) scroller.scrollTop = top;
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }, savedScrollTop)
        .catch(() => {});
    }
  }

  const toastViolations = await runToastInteractiveAssertions(page, { fixtureId });
  if (toastViolations.length > 0) {
    domAudit.violations.push(...toastViolations);
  }

  const configViolations = await runConfigurationAssertions(page, { fixtureId });
  if (configViolations.length > 0) {
    domAudit.violations.push(...configViolations);
  }

  return domAudit;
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
