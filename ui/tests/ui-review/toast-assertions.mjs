/**
 * Dedicated hard-assertion gate for Wave B10 (#1307):
 *   1. Exact card count, persistent/summary identity kinds, default-collapsed state
 *      (`data-details-open="false"`), collapsed height <= 160 px, non-empty headline
 *      matching expected diagnostic keywords, and visible non-clipping (`scrollHeight <= clientHeight`).
 *   2. Zero raw 64-char SHA-256 hashes, `command=[...]`, Ninja progress spam, or raw
 *      `org.freedesktop.portal.OpenURI` leaks in visible headlines.
 *   3. Zero bounding-rect overlap, verified `elementFromPoint` center hit, AND non-destructive
 *      Playwright `click({ trial: true })` reachability across ALL header buttons, tabs,
 *      mode cards, filter controls, AND bottom action buttons (both collapsed and expanded!).
 *   4. Post-capture interactive checks (run strictly AFTER `page.screenshot()` via `afterCapture`)
 *      verify expanded-details non-obstruction, real bottom-button clicks, and independent dismissal
 *      without ever mutating the pre-capture screenshot or swallowing restore/interaction errors.
 *
 * Kept in a standalone module to stay merge-isolated from concurrent PR #1313 edits.
 */

export const TOAST_MAX_COLLAPSED_HEIGHT_PX = 160;
export const MIN_DOCUMENT_CONTENT_HEIGHT_PX = 160;

export const TOAST_FIXTURE_SPECS = {
  'toast-review/comm-bit-overlap-dual': {
    expectedCount: 2,
    expectedPersistentCount: 1,
    expectedKinds: ['save-permission', 'bit-overlap'],
    expectedHeadlineByKind: {
      'save-permission': /保存失败.*(?:权限|只读)|Save failed.*(?:permission|read-only)/i,
      'bit-overlap': /ChassisTelemetryFdRx[\s\S]*16–23|16–23[\s\S]*ChassisTelemetryFdRx/,
    },
    requiredControls: [
      {
        role: 'header',
        selector: '[data-testid="comm-dbc-delta-btn"]',
        minCount: 1,
        label: 'Communication Import / Update DBC header button (draft-disabled geometry)',
        trialClick: false,
        geometryOnly: true,
        expectDisabled: true,
      },
      {
        role: 'header',
        selector: '[data-testid="comm-import-ldf-btn"]',
        minCount: 1,
        label: 'Communication Import LDF header button (draft-disabled geometry)',
        trialClick: false,
        geometryOnly: true,
        expectDisabled: true,
      },
      {
        role: 'header',
        selector: '.comm-page-header button:has(svg.lucide-download)',
        minCount: 1,
        label: 'Communication Export channel DBC header button',
        trialClick: true,
      },
      {
        role: 'header',
        selector: '.comm-page-header button:has(svg.lucide-folder-tree)',
        minCount: 1,
        label: 'Communication Fine-tune in module tree header button',
        trialClick: true,
      },
      {
        role: 'tabs',
        selector: '[data-testid="comm-channel-tab-GW"]',
        minCount: 1,
        label: 'Communication Gateway tab',
        trialClick: true,
      },
      {
        role: 'filter',
        selector: '.comm-search-input',
        minCount: 1,
        label: 'Communication filter search input',
        trialClick: true,
      },
      {
        role: 'bottom-bar',
        selector: '.batch-bar button',
        minCount: 2,
        label: 'Communication bottom .batch-bar Preview & Revert buttons',
        trialClick: true,
      },
    ],
    expandKind: 'bit-overlap',
    expectedRawDetailPattern: /[0-9a-fA-F]{64}/,
  },
  'toast-review/diag-openuri-dual': {
    expectedCount: 2,
    expectedPersistentCount: 1,
    expectedKinds: ['save-permission', 'open-uri'],
    expectedHeadlineByKind: {
      'save-permission': /保存失败.*(?:权限|只读)|Save failed.*(?:permission|read-only)/i,
      'open-uri': /EchoApplication\.c/,
    },
    requiredControls: [
      {
        selector: '[data-testid="diag-export-odx"]',
        minCount: 1,
        label: 'Diagnostics Export ODX-D header button',
        trialClick: true,
      },
      {
        selector: '[data-testid="diag-open-testbench"]',
        minCount: 1,
        label: 'Diagnostics Open Virtual ECU Testbench header button',
        trialClick: true,
      },
      {
        selector: '[data-testid="diag-open-ecuc"]',
        minCount: 1,
        label: 'Diagnostics Fine-tune in Standard Module Tree header button',
        trialClick: true,
      },
    ],
    bottomControlsAfterScroll: [
      {
        selector: '[data-testid="diag-did-implement-callback"]',
        minCount: 1,
        label: 'Diagnostics Implement Callback button',
        trialClick: true,
      },
      {
        selector: '[data-testid="diag-did-read-testbench"]',
        minCount: 1,
        label: 'Diagnostics Read in Testbench button',
        trialClick: true,
      },
    ],
    expandKind: 'open-uri',
    expectedRawDetailPattern: /org\.freedesktop\.portal\.OpenURI/,
  },
  'toast-review/delivery-compile-dual': {
    expectedCount: 2,
    expectedPersistentCount: 1,
    expectedKinds: ['save-permission', 'compile'],
    expectedHeadlineByKind: {
      'save-permission': /保存失败.*(?:权限|只读)|Save failed.*(?:permission|read-only)/i,
      compile: /EchoApplication\.c:42:5.*(?:已识别 2 条诊断|2 diagnostics identified)/,
    },
    requiredControls: [
      {
        selector: '[data-testid="delivery-mode-standalone-virtual-ecu"]',
        minCount: 1,
        label: 'Delivery Standalone Virtual ECU mode card',
        trialClick: true,
      },
      {
        selector: '[data-testid="delivery-mode-config-only"]',
        minCount: 1,
        label: 'Delivery Config-Only mode card',
        trialClick: true,
      },
      {
        selector: '[data-testid="delivery-mode-external-sdk"]',
        minCount: 1,
        label: 'Delivery External Chip SDK mode card',
        trialClick: true,
      },
    ],
    bottomControlsAfterScroll: [
      {
        selector:
          '[data-testid="host-verify-open-testbench"], [data-testid="delivery-open-testbench"]',
        minCount: 1,
        label: 'Delivery Open in Testbench CTA',
        trialClick: true,
      },
    ],
    expandKind: 'compile',
    expectedRawDetailPattern: /\[92\/95\]/,
  },
};

export const PROTECTED_CONTROL_SELECTORS = [
  '.comm-page-header button',
  '[data-testid="comm-channel-tab-GW"]',
  '.comm-search-input',
  '.batch-bar button',
  '[data-testid="diag-export-odx"]',
  '[data-testid="diag-open-testbench"]',
  '[data-testid="diag-open-ecuc"]',
  '[data-testid="diag-did-read-testbench"]',
  '[data-testid="diag-did-implement-callback"]',
  '[data-testid="delivery-mode-standalone-virtual-ecu"]',
  '[data-testid="delivery-mode-config-only"]',
  '[data-testid="delivery-mode-external-sdk"]',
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
    allowExpandedDetails = false,
    checkScrolledBottomOnly = false,
    protectedSelectors = [
      '.comm-page-header button',
      '[data-testid="comm-channel-tab-GW"]',
      '.comm-search-input',
      '.batch-bar button',
      '[data-testid="diag-export-odx"]',
      '[data-testid="diag-open-testbench"]',
      '[data-testid="diag-open-ecuc"]',
      '[data-testid="diag-did-read-testbench"]',
      '[data-testid="diag-did-implement-callback"]',
      '[data-testid="delivery-mode-standalone-virtual-ecu"]',
      '[data-testid="delivery-mode-config-only"]',
      '[data-testid="delivery-mode-external-sdk"]',
      '[data-testid="delivery-open-testbench"]',
      '[data-testid="host-verify-open-testbench"]',
      '[data-testid="delivery-result-open-fm"]',
    ],
    fixtureSpec = null,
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

  const docContent = doc.querySelector('.document-content');
  const docContentRect =
    docContent && isVisible(docContent) ? docContent.getBoundingClientRect() : null;

  const isWithinVisibleScrollport = (el) => {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cx < 1 || cx > vw - 1 || cy < 1 || cy > vh - 1) return false;
    if (docContent && docContentRect && docContent.contains(el)) {
      return (
        rect.bottom > docContentRect.top + 1 &&
        rect.top < docContentRect.bottom - 1 &&
        cy >= docContentRect.top + 1 &&
        cy <= docContentRect.bottom - 1
      );
    }
    return rect.bottom > 1 && rect.top < vh - 1 && rect.right > 1 && rect.left < vw - 1;
  };

  // Full bounding-rect containment check for required key controls (not just center point).
  const isFullyWithinVisibleScrollport = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.left < -1 || rect.right > vw + 1 || rect.top < -1 || rect.bottom > vh + 1) {
      return false;
    }
    if (docContent && docContentRect && docContent.contains(el)) {
      return (
        rect.top >= docContentRect.top - 1 &&
        rect.bottom <= docContentRect.bottom + 1 &&
        rect.left >= docContentRect.left - 1 &&
        rect.right <= docContentRect.right + 1
      );
    }
    return true;
  };

  const activeDialog = doc.querySelector('[role="dialog"], [role="alertdialog"]');
  const isToastReviewFixture =
    typeof fixtureId === 'string' && fixtureId.startsWith('toast-review/');

  const visibleToasts = [...doc.querySelectorAll('[data-testid="workspace-notice-toast"]')].filter(
    (el) => isVisible(el),
  );

  if (fixtureSpec) {
    if (visibleToasts.length !== fixtureSpec.expectedCount) {
      violations.push({
        category: 'toast-count-mismatch',
        selector: '[data-testid="workspace-notice-stack"]',
        message: `Expected exactly ${fixtureSpec.expectedCount} visible notices in ${fixtureId}, found ${visibleToasts.length}`,
        detail: { fixtureId, expected: fixtureSpec.expectedCount, actual: visibleToasts.length },
      });
    }
  } else if (isToastReviewFixture && visibleToasts.length !== 2) {
    violations.push({
      category: 'toast-count-mismatch',
      selector: '[data-testid="workspace-notice-stack"]',
      message: `Expected exactly 2 visible notices in ${fixtureId}, found ${visibleToasts.length}`,
      detail: { fixtureId, expected: 2, actual: visibleToasts.length },
    });
  }

  if (visibleToasts.length === 0) {
    return { violations, toastCount: 0, checkedControls: 0 };
  }

  const sha256Re = /\b[0-9a-fA-F]{64}\b/;
  const ninjaProgressRe = /\[\d+\/\d+\]\s+(?:Building|Linking|Compiling)/;
  const observedKinds = [];
  let observedPersistentCount = 0;

  const toastEntries = visibleToasts.map((toast) => {
    const rect = toast.getBoundingClientRect();
    const detailsOpen = toast.getAttribute('data-details-open') === 'true';
    const persistent = toast.getAttribute('data-persistent') === 'true';
    const summaryKind = toast.getAttribute('data-summary-kind') || 'plain';
    observedKinds.push(summaryKind);
    if (persistent) observedPersistentCount += 1;

    const messageEl = toast.querySelector('.notice-toast-message');
    const headlineText = (messageEl?.textContent || '').trim();

    if (!headlineText) {
      violations.push({
        category: 'toast-empty-headline',
        selector: describeEl(toast),
        message: 'Notice toast headline is empty',
        detail: { fixtureId, summaryKind },
      });
    }

    if (!allowExpandedDetails && detailsOpen) {
      violations.push({
        category: 'toast-default-expanded',
        selector: describeEl(toast),
        message: 'Notice toast details must be collapsed by default (data-details-open="false")',
        detail: { fixtureId, summaryKind },
      });
    }

    if (!detailsOpen && rect.height > maxCollapsedHeightPx + 0.5) {
      violations.push({
        category: 'toast-collapsed-height',
        selector: describeEl(toast),
        message: `Collapsed notice height (${Math.round(rect.height)}px) exceeds ${maxCollapsedHeightPx}px ceiling`,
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
        message: `Notice exceeds viewport (${vw}x${vh}): [${Math.round(rect.left)}, ${Math.round(rect.top)}, ${Math.round(rect.right)}, ${Math.round(rect.bottom)}]`,
      });
    }

    // Prove headline text is genuinely visible (not display:none / 0px) AND not visually clipped
    // (line-clamp / overflow truncation hiding bit ranges, paths, or counts).
    if (
      !messageEl ||
      !isVisible(messageEl) ||
      typeof messageEl.clientHeight !== 'number' ||
      messageEl.clientHeight <= 0 ||
      typeof messageEl.clientWidth !== 'number' ||
      messageEl.clientWidth <= 0
    ) {
      violations.push({
        category: 'toast-headline-invisible',
        selector: describeEl(toast),
        message: `Notice headline element is not visibly rendered: "${headlineText.slice(0, 120)}"`,
        detail: {
          hasMessageEl: Boolean(messageEl),
          clientHeight: messageEl?.clientHeight ?? 0,
          clientWidth: messageEl?.clientWidth ?? 0,
        },
      });
    } else if (
      messageEl.scrollHeight > messageEl.clientHeight + 2 ||
      messageEl.scrollWidth > messageEl.clientWidth + 2
    ) {
      violations.push({
        category: 'toast-headline-clipped',
        selector: describeEl(toast),
        message: `Notice headline is visually clipped (${messageEl.scrollHeight}x${messageEl.scrollWidth} > ${messageEl.clientHeight}x${messageEl.clientWidth}): "${headlineText.slice(0, 120)}"`,
        detail: {
          scrollHeight: messageEl.scrollHeight,
          clientHeight: messageEl.clientHeight,
          scrollWidth: messageEl.scrollWidth,
          clientWidth: messageEl.clientWidth,
        },
      });
    }

    if (sha256Re.test(headlineText)) {
      violations.push({
        category: 'toast-raw-sha256-leak',
        selector: describeEl(toast),
        message: `Visible notice headline leaks raw 64-char SHA-256 hash: "${headlineText.slice(0, 120)}"`,
      });
    }
    if (headlineText.includes('command=[')) {
      violations.push({
        category: 'toast-raw-command-leak',
        selector: describeEl(toast),
        message: `Visible notice headline leaks raw command=[...]: "${headlineText.slice(0, 120)}"`,
      });
    }
    if (ninjaProgressRe.test(headlineText)) {
      violations.push({
        category: 'toast-raw-ninja-leak',
        selector: describeEl(toast),
        message: `Visible notice headline leaks raw Ninja progress output: "${headlineText.slice(0, 120)}"`,
      });
    }
    if (headlineText.includes('org.freedesktop.portal.OpenURI')) {
      violations.push({
        category: 'toast-raw-openuri-leak',
        selector: describeEl(toast),
        message: `Visible notice headline leaks raw OpenURI D-Bus error: "${headlineText.slice(0, 120)}"`,
      });
    }

    return { toast, rect, summaryKind, headlineText };
  });

  if (fixtureSpec) {
    if (observedPersistentCount !== fixtureSpec.expectedPersistentCount) {
      violations.push({
        category: 'toast-persistent-mismatch',
        selector: '[data-testid="workspace-notice-stack"]',
        message: `Expected ${fixtureSpec.expectedPersistentCount} persistent save-error notice(s), found ${observedPersistentCount}`,
      });
    }
    const expectedSorted = [...fixtureSpec.expectedKinds].sort();
    const observedSorted = [...observedKinds].sort();
    if (JSON.stringify(expectedSorted) !== JSON.stringify(observedSorted)) {
      violations.push({
        category: 'toast-kind-mismatch',
        selector: '[data-testid="workspace-notice-stack"]',
        message: `Expected notice summary kinds [${expectedSorted.join(', ')}], found [${observedSorted.join(', ')}]`,
      });
    }
    for (const [kind, patternSource] of Object.entries(
      fixtureSpec.expectedHeadlinePatterns || {},
    )) {
      const entry = toastEntries.find((item) => item.summaryKind === kind);
      if (!entry) continue;
      const re = new RegExp(patternSource.source, patternSource.flags);
      if (!re.test(entry.headlineText)) {
        violations.push({
          category: 'toast-expected-keyword-missing',
          selector: describeEl(entry.toast),
          message: `Notice (${kind}) headline did not match expected diagnostic pattern ${re}: "${entry.headlineText}"`,
        });
      }
    }
  }

  // Also include the notice stack container itself in obstruction geometry checks,
  // clipping scrolled cards inside `.notice-toast-stack` to the stack's visible scrollport.
  const noticeStack = doc.querySelector('[data-testid="workspace-notice-stack"]');
  const stackRect =
    noticeStack && isVisible(noticeStack) ? noticeStack.getBoundingClientRect() : null;
  const clipToStack = (r) =>
    stackRect
      ? {
          left: Math.max(r.left, stackRect.left),
          top: Math.max(r.top, stackRect.top),
          right: Math.min(r.right, stackRect.right),
          bottom: Math.min(r.bottom, stackRect.bottom),
        }
      : r;
  const obstructionBoxes = toastEntries
    .map(({ toast, rect }) => ({ el: toast, rect: clipToStack(rect) }))
    .filter(({ rect }) => rect.right > rect.left + 0.5 && rect.bottom > rect.top + 0.5);
  if (noticeStack && stackRect) {
    obstructionBoxes.push({ el: noticeStack, rect: stackRect });
  }

  // Guard against non-maximized bottom tool windows + expanded in-flow notices crushing `.document-content`
  // or overflowing the `.central-workspace` bottom boundary.
  const openNonMaximizedBottomTools = doc.querySelector('.bottom-tools.is-open:not(.is-maximized)');
  if (openNonMaximizedBottomTools && docContent) {
    const docRect = docContent.getBoundingClientRect();
    const minDocHeight = options.minDocumentContentHeightPx ?? 160;
    if (docRect.height < minDocHeight - 0.5) {
      violations.push({
        category: 'toast-document-content-crushed',
        selector: '.document-content',
        message: `Document content height (${Math.round(docRect.height)}px) dropped below ${minDocHeight}px while bottom tools and notices are open`,
        detail: {
          documentHeight: Math.round(docRect.height),
          minDocumentContentHeightPx: minDocHeight,
          stackHeight: stackRect ? Math.round(stackRect.height) : 0,
        },
      });
    }
    const centralWorkspace = doc.querySelector('.central-workspace');
    const toolContent = openNonMaximizedBottomTools.querySelector('.tool-content');
    if (centralWorkspace && toolContent && isVisible(toolContent)) {
      const wsRect = centralWorkspace.getBoundingClientRect();
      const toolsRect = toolContent.getBoundingClientRect();
      const bottomToolsRect = openNonMaximizedBottomTools.getBoundingClientRect();
      const overflowBottom = Math.max(toolsRect.bottom, bottomToolsRect.bottom);
      if (overflowBottom > wsRect.bottom + 1.5) {
        violations.push({
          category: 'toast-tools-overflow-workspace',
          selector: '.bottom-tools .tool-content',
          message: `Bottom tool window extends past .central-workspace bottom (${Math.round(overflowBottom)}px > ${Math.round(wsRect.bottom)}px)`,
          detail: {
            toolContentBottom: Math.round(toolsRect.bottom),
            bottomToolsBottom: Math.round(bottomToolsRect.bottom),
            workspaceBottom: Math.round(wsRect.bottom),
          },
        });
      }
    }
  }

  // Verify fixture-specific required controls exist, their FULL bounding rect fits in viewport/scrollport,
  // and any `expectDisabled: true` control is genuinely disabled.
  const requiredList = checkScrolledBottomOnly
    ? fixtureSpec?.bottomControlsAfterScroll || []
    : fixtureSpec?.requiredControls || [];

  const requiredElements = [];
  for (const req of requiredList) {
    const matched = [...doc.querySelectorAll(req.selector)].filter((el) => {
      if (!isVisible(el)) return false;
      if (activeDialog && !activeDialog.contains(el)) return false;
      return isFullyWithinVisibleScrollport(el);
    });
    if (matched.length < (req.minCount ?? 1)) {
      const sampleEl = doc.querySelector(req.selector);
      const sampleRect = sampleEl ? sampleEl.getBoundingClientRect() : null;
      violations.push({
        category: 'toast-target-control-missing',
        selector: req.selector,
        message: `Expected at least ${req.minCount ?? 1} fully visible control(s) for ${req.label} (${req.selector}), found ${matched.length}`,
        detail: {
          scrollTop: docContent ? Math.round(docContent.scrollTop) : null,
          docContentRect: docContentRect
            ? {
                left: Math.round(docContentRect.left),
                top: Math.round(docContentRect.top),
                right: Math.round(docContentRect.right),
                bottom: Math.round(docContentRect.bottom),
              }
            : null,
          sampleRect: sampleRect
            ? {
                left: Math.round(sampleRect.left),
                top: Math.round(sampleRect.top),
                right: Math.round(sampleRect.right),
                bottom: Math.round(sampleRect.bottom),
              }
            : null,
          vw,
          vh,
        },
      });
    }
    if (req.expectDisabled) {
      for (const el of matched) {
        const isDisabled =
          el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
        if (!isDisabled) {
          violations.push({
            category: 'toast-expected-disabled-control-enabled',
            selector: req.selector,
            message: `Control ${req.label} (${req.selector}) is declared expectDisabled=true but is unexpectedly enabled`,
          });
        }
      }
    }
    requiredElements.push(...matched);
  }

  const candidateControls = [
    ...new Set([
      ...requiredElements,
      ...protectedSelectors.flatMap((selector) => [...doc.querySelectorAll(selector)]),
    ]),
  ].filter((ctrl) => {
    if (!isVisible(ctrl)) return false;
    if (activeDialog && !activeDialog.contains(ctrl)) return false;
    return isWithinVisibleScrollport(ctrl);
  });

  for (const ctrl of candidateControls) {
    const ctrlRect = ctrl.getBoundingClientRect();
    for (const { el: noticeEl, rect: noticeRect } of obstructionBoxes) {
      const ix =
        Math.min(ctrlRect.right, noticeRect.right) - Math.max(ctrlRect.left, noticeRect.left);
      const iy =
        Math.min(ctrlRect.bottom, noticeRect.bottom) - Math.max(ctrlRect.top, noticeRect.top);
      if (ix > 0.5 && iy > 0.5) {
        violations.push({
          category: 'toast-obstructs-control',
          selector: `${describeEl(noticeEl)} <-> ${describeEl(ctrl)}`,
          message: `Notice region overlaps workbench control by ${Math.round(ix)}x${Math.round(iy)}px`,
          detail: {
            noticeRect: {
              left: Math.round(noticeRect.left),
              top: Math.round(noticeRect.top),
              right: Math.round(noticeRect.right),
              bottom: Math.round(noticeRect.bottom),
            },
            controlRect: {
              left: Math.round(ctrlRect.left),
              top: Math.round(ctrlRect.top),
              right: Math.round(ctrlRect.right),
              bottom: Math.round(ctrlRect.bottom),
            },
          },
        });
      }
    }

    if (typeof doc.elementFromPoint === 'function') {
      const cx = ctrlRect.left + ctrlRect.width / 2;
      const cy = ctrlRect.top + ctrlRect.height / 2;
      const hit = doc.elementFromPoint(cx, cy);
      const hitOk = Boolean(hit && (hit === ctrl || ctrl.contains(hit)));
      if (!hitOk) {
        violations.push({
          category: 'toast-blocks-control-hit',
          selector: describeEl(ctrl),
          message: `Workbench control center (${Math.round(cx)}, ${Math.round(cy)}) is intercepted by ${describeEl(hit)} instead of hitting control`,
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
    checkedControls: candidateControls.length,
  };
}

/**
 * Selects ALL drawer-mode required controls by explicit role (`header` + `bottom-bar`),
 * ensuring all 4 Communication header actions (including the 2 testid-selected import buttons)
 * and bottom `.batch-bar` CTAs are audited when the non-maximized drawer is open.
 */
export function selectDrawerControls(spec) {
  return (spec?.requiredControls || []).filter(
    (c) => c.role === 'header' || c.role === 'bottom-bar',
  );
}

/**
 * Pure verifier for the live bottom-drawer height lifecycle while the drawer remains open
 * across: (a) before notices / baseline ceiling -> (b) expanded dual notices clamp ->
 * (c) after notices removed (automatic height restoration without clobbering user preference).
 */
export function verifyDrawerHeightRestoration({
  preferredHeight,
  actualPreferredCssVar,
  expectedNoNoticeHeight,
  expandedDualNoticeHeight,
  restoredNoNoticeHeight,
  workspaceBottom,
  toolContentBottom,
  documentContentHeight,
  minDocumentContentHeightPx = MIN_DOCUMENT_CONTENT_HEIGHT_PX,
}) {
  const violations = [];
  if (
    typeof actualPreferredCssVar === 'string' &&
    actualPreferredCssVar.trim() !== `${preferredHeight}px`
  ) {
    violations.push({
      category: 'toast-tools-pref-clobbered',
      selector: '.app-shell',
      message: `Expected preferred --panel-tools-height to stay ${preferredHeight}px under dynamic clamp, found "${actualPreferredCssVar}"`,
    });
  }
  if (toolContentBottom > workspaceBottom + 1.5) {
    violations.push({
      category: 'toast-tools-overflow-workspace',
      selector: '.bottom-tools .tool-content',
      message: `Bottom tool window extends past .central-workspace bottom after notice removal (${Math.round(toolContentBottom)}px > ${Math.round(workspaceBottom)}px)`,
    });
  }
  if (documentContentHeight < minDocumentContentHeightPx - 0.5) {
    violations.push({
      category: 'toast-document-content-crushed',
      selector: '.document-content',
      message: `Document content height (${Math.round(documentContentHeight)}px) dropped below ${minDocumentContentHeightPx}px after drawer restoration`,
    });
  }
  if (
    restoredNoNoticeHeight < expectedNoNoticeHeight - 6 ||
    restoredNoNoticeHeight <= expandedDualNoticeHeight + 20
  ) {
    violations.push({
      category: 'toast-tools-height-not-restored',
      selector: '.bottom-tools .tool-content',
      message: `Bottom tool content height failed to restore after notices were removed (expanded=${Math.round(expandedDualNoticeHeight)}px, restored=${Math.round(restoredNoNoticeHeight)}px, expected~=${Math.round(expectedNoNoticeHeight)}px)`,
      detail: {
        expandedDualNoticeHeight: Math.round(expandedDualNoticeHeight),
        restoredNoNoticeHeight: Math.round(restoredNoNoticeHeight),
        expectedNoNoticeHeight: Math.round(expectedNoNoticeHeight),
      },
    });
  }
  return violations;
}

function serializeFixtureSpec(fixtureId) {
  const spec = fixtureId ? TOAST_FIXTURE_SPECS[fixtureId] : null;
  if (!spec) return null;
  const expectedHeadlinePatterns = {};
  for (const [kind, re] of Object.entries(spec.expectedHeadlineByKind || {})) {
    expectedHeadlinePatterns[kind] = { source: re.source, flags: re.flags };
  }
  return {
    expectedCount: spec.expectedCount,
    expectedPersistentCount: spec.expectedPersistentCount,
    expectedKinds: spec.expectedKinds,
    expectedHeadlinePatterns,
    requiredControls: spec.requiredControls || [],
    bottomControlsAfterScroll: spec.bottomControlsAfterScroll || [],
  };
}

export async function runTrialClicks(page, controls) {
  const violations = [];
  for (const req of controls) {
    if (!req.trialClick || req.geometryOnly) continue;
    const locator = page.locator(req.selector);
    const count = await locator.count();
    const checked = Math.min(count, Math.max(req.minCount ?? 1, 4));
    let triedVisible = 0;
    for (let i = 0; i < checked; i += 1) {
      const item = locator.nth(i);
      if (!(await item.isVisible().catch(() => false))) continue;
      // Disabled buttons MUST NEVER count as clickable passes for `trialClick: true` controls.
      const disabled = await item
        .evaluate(
          (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true',
        )
        .catch(() => false);
      if (disabled) {
        violations.push({
          category: 'toast-trial-click-disabled',
          selector: `${req.selector} (nth ${i})`,
          message: `Required clickable control ${req.label} is disabled and cannot be clicked`,
        });
        continue;
      }
      try {
        await item.click({ trial: true, timeout: 3000 });
        triedVisible += 1;
      } catch (err) {
        violations.push({
          category: 'toast-trial-click-blocked',
          selector: `${req.selector} (nth ${i})`,
          message: `Non-destructive trial click failed on ${req.label}: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    if (triedVisible < (req.minCount ?? 1)) {
      violations.push({
        category: 'toast-trial-click-missing',
        selector: req.selector,
        message: `Expected at least ${req.minCount ?? 1} clickable control(s) for ${req.label}, verified ${triedVisible}`,
      });
    }
  }
  return violations;
}

/**
 * Non-destructive pre-capture audit invoked inside `runDomHardAssertions` BEFORE
 * `page.screenshot()`. Never clicks navigation or state-mutating buttons.
 */
export async function runToastInteractiveAssertions(page, { fixtureId = null } = {}) {
  const serializedSpec = serializeFixtureSpec(fixtureId);
  const domResult = await page.evaluate(auditToastLayoutAssertions, {
    fixtureId,
    maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
    protectedSelectors: PROTECTED_CONTROL_SELECTORS,
    fixtureSpec: serializedSpec,
  });
  const violations = [...(domResult?.violations || [])];

  if (serializedSpec?.requiredControls?.length) {
    violations.push(...(await runTrialClicks(page, serializedSpec.requiredControls)));
  }

  return violations;
}

/**
 * Runs a state-restoration step and converts any failure into an explicit hard violation
 * (never silently swallowed).
 */
export async function assertStateRestored(stepName, restoreFn) {
  try {
    await restoreFn();
    return null;
  } catch (err) {
    return {
      category: 'toast-restore-failed',
      selector: stepName,
      message: `Post-interaction state restoration failed (${stepName}): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Destructive / interactive post-capture verification invoked strictly AFTER
 * `page.screenshot()` via `fixture.afterCapture`.
 *
 * Covers:
 *   1. Expanding raw details -> verifies raw diagnostic payload AND zero obstruction of all
 *      header/tab/mode-card/bottom controls while details are expanded, then collapses cleanly.
 *   2. Real click on bottom primary action buttons (Revert changes / Read in Testbench /
 *      Open in Testbench) with verification of resulting app transition and persistent card survival.
 *   3. Independent dismissal check without swallowing any failure.
 */
export async function runToastPostCaptureInteractiveAssertions(page, { fixtureId = null } = {}) {
  const spec = fixtureId ? TOAST_FIXTURE_SPECS[fixtureId] : null;
  if (!spec) return [];

  const serializedSpec = serializeFixtureSpec(fixtureId);
  const violations = [];

  // 1. Expand raw details on the primary error notice and verify zero obstruction while expanded.
  const targetToast = page
    .locator(`[data-testid="workspace-notice-toast"][data-summary-kind="${spec.expandKind}"]`)
    .first();
  const detailsTrigger = targetToast.locator('.notice-toast-details .disclosure-trigger').first();

  try {
    await detailsTrigger.click({ timeout: 3000 });
    await page.waitForFunction(
      (kind) =>
        document
          .querySelector(`[data-testid="workspace-notice-toast"][data-summary-kind="${kind}"]`)
          ?.getAttribute('data-details-open') === 'true',
      spec.expandKind,
      { timeout: 3000 },
    );
    const rawDetailText = await targetToast.locator('.notice-toast-details pre').textContent();
    if (!rawDetailText || !spec.expectedRawDetailPattern.test(rawDetailText)) {
      violations.push({
        category: 'toast-expanded-detail-missing',
        selector: `[data-summary-kind="${spec.expandKind}"] .notice-toast-details pre`,
        message: `Expanded details did not contain expected raw evidence ${spec.expectedRawDetailPattern}`,
      });
    }

    // Wait a frame so view-level ResizeObservers (e.g. CommFrameDetailPane's #1315 draft-row
    // scroll keeper) settle after `.document-content` shrinks, then scroll to top so header,
    // tab, filter, and sticky bottom controls are audited from the scrollport's top position.
    await page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const content = document.querySelector('.document-content');
      if (content) content.scrollTop = 0;
    });

    const expandedAudit = await page.evaluate(auditToastLayoutAssertions, {
      fixtureId,
      maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
      allowExpandedDetails: true,
      protectedSelectors: PROTECTED_CONTROL_SELECTORS,
      fixtureSpec: serializedSpec,
    });
    violations.push(...(expandedAudit?.violations || []));
    violations.push(...(await runTrialClicks(page, serializedSpec.requiredControls)));

    // P2-1: Keep details EXPANDED while scrolling to verify Diagnostics & Delivery bottom CTAs!
    if (serializedSpec.bottomControlsAfterScroll?.length) {
      const firstBottomSel = serializedSpec.bottomControlsAfterScroll[0].selector;
      const bottomTarget = page.locator(firstBottomSel).first();
      await bottomTarget.scrollIntoViewIfNeeded({ timeout: 3000 });
      const expandedBottomAudit = await page.evaluate(auditToastLayoutAssertions, {
        fixtureId,
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
        allowExpandedDetails: true,
        checkScrolledBottomOnly: true,
        protectedSelectors: PROTECTED_CONTROL_SELECTORS,
        fixtureSpec: serializedSpec,
      });
      violations.push(...(expandedBottomAudit?.violations || []));
      violations.push(...(await runTrialClicks(page, serializedSpec.bottomControlsAfterScroll)));
      await page.evaluate(() => {
        const content = document.querySelector('.document-content');
        if (content) content.scrollTop = 0;
      });
    }

    // P1-3 + P2-2: Non-maximized Operation Log + expanded dual notices must:
    //   (a) keep `.document-content` >= 160 px & `.tool-content` inside `.central-workspace`,
    //   (b) verify ALL 4 Communication header roles (incl. expectDisabled on import buttons) & `.batch-bar`,
    //   (c) while drawer STAYS OPEN, automatically restore `.tool-content` height back to available user
    //       preference once notices are removed (before separately exercising keyboard `End` resize).
    if (fixtureId === 'toast-review/comm-bit-overlap-dual') {
      const drawerProtectedSelectors = [
        '[data-testid="comm-dbc-delta-btn"]',
        '[data-testid="comm-import-ldf-btn"]',
        '.comm-page-header button',
        '.batch-bar button',
      ];
      const drawerControls = selectDrawerControls(serializedSpec);

      const openLogBtn = targetToast
        .locator('button')
        .filter({ hasText: /查看操作日志|Operation Log/i })
        .first();
      await openLogBtn.click({ timeout: 3000 });
      await page.waitForSelector('.bottom-tools.is-open:not(.is-maximized) .panel-resize-tools', {
        timeout: 3000,
      });

      // Compute exact 60% preferred ceiling for current viewport (e.g. 391px at 1080x720, 495px at 1440x900).
      const baselineBudget = await page.evaluate(async () => {
        const ws = document.querySelector('.central-workspace');
        const tabs =
          document.querySelector('.document-tabs-shell')?.getBoundingClientRect().height ?? 0;
        const toolHeader =
          document.querySelector('.bottom-tools .tool-header')?.getBoundingClientRect().height ||
          30;
        const wsHeight = ws?.clientHeight ?? 650;
        const preferred = Math.floor(Math.min(600, wsHeight * 0.6));
        const minDoc = Math.min(180, Math.round(wsHeight * 0.3));
        const expectedNoNoticeHeight = Math.max(
          64,
          Math.floor(Math.min(preferred, wsHeight - tabs - toolHeader - minDoc)),
        );
        const shell = document.querySelector('.app-shell');
        if (shell) shell.style.setProperty('--panel-tools-height', `${preferred}px`);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const content = document.querySelector('.document-content');
        if (content) content.scrollTop = 0;
        await new Promise((r) => requestAnimationFrame(r));
        const toolsRect = document
          .querySelector('.bottom-tools .tool-content')
          ?.getBoundingClientRect();
        const wsRect = ws?.getBoundingClientRect();
        const docRect = document.querySelector('.document-content')?.getBoundingClientRect();
        return {
          preferred,
          expectedNoNoticeHeight,
          expandedDualNoticeHeight: toolsRect?.height ?? 0,
          expandedToolsBottom: toolsRect?.bottom ?? 0,
          expandedWorkspaceBottom: wsRect?.bottom ?? 0,
          expandedDocHeight: docRect?.height ?? 0,
        };
      });

      const expandedDrawerAudit = await page.evaluate(auditToastLayoutAssertions, {
        fixtureId,
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
        minDocumentContentHeightPx: MIN_DOCUMENT_CONTENT_HEIGHT_PX,
        allowExpandedDetails: true,
        protectedSelectors: drawerProtectedSelectors,
        fixtureSpec: {
          ...serializedSpec,
          requiredControls: drawerControls,
        },
      });
      violations.push(...(expandedDrawerAudit?.violations || []));
      violations.push(...(await runTrialClicks(page, drawerControls)));

      // Collapse details cleanly (drawer remains OPEN)
      const collapseRestoreViolation = await assertStateRestored('collapse-details', async () => {
        await detailsTrigger.click({ timeout: 3000 });
        await page.waitForFunction(
          (kind) =>
            document
              .querySelector(`[data-testid="workspace-notice-toast"][data-summary-kind="${kind}"]`)
              ?.getAttribute('data-details-open') === 'false',
          spec.expandKind,
          { timeout: 3000 },
        );
      });
      if (collapseRestoreViolation) violations.push(collapseRestoreViolation);

      // Real click on Revert changes (drawer remains OPEN): `.batch-bar` detaches, persistent save error stays.
      const revertBtn = page.locator('.batch-bar button').nth(1);
      await revertBtn.click({ timeout: 3000 });
      await page.waitForSelector('.batch-bar', { state: 'detached', timeout: 3000 });
      const persistentAfterRevert = await page
        .locator('[data-testid="workspace-notice-toast"][data-persistent="true"]')
        .count();
      if (persistentAfterRevert !== 1) {
        violations.push({
          category: 'toast-persistent-contract',
          selector: '[data-testid="workspace-notice-toast"][data-persistent="true"]',
          message: `Expected persistent saveErrorNotice to remain after Revert changes click, found ${persistentAfterRevert}`,
        });
      }

      // Dismiss persistent save error first, then any remaining non-persistent notice while drawer
      // STAYS OPEN -> 0 notices remain!
      const closePersistentBtn = page
        .locator(
          '[data-testid="workspace-notice-toast"][data-persistent="true"] .notice-toast-close',
        )
        .first();
      await closePersistentBtn.click({ timeout: 3000 });
      await page.waitForFunction(
        () =>
          document.querySelectorAll(
            '[data-testid="workspace-notice-toast"][data-persistent="true"]',
          ).length === 0,
        null,
        { timeout: 3000 },
      );
      while ((await page.locator('[data-testid="workspace-notice-toast"]').count()) > 0) {
        await page
          .locator('[data-testid="workspace-notice-toast"] .notice-toast-close')
          .first()
          .click({ timeout: 3000 });
        await page.waitForTimeout(80);
      }
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="workspace-notice-toast"]').length === 0,
        null,
        { timeout: 3000 },
      );

      // Measure live restored tool-content height & workspace bottom boundary with 0 notices!
      const restoredMetrics = await page.evaluate(async () => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const wsRect = document.querySelector('.central-workspace')?.getBoundingClientRect();
        const toolsRect = document
          .querySelector('.bottom-tools .tool-content')
          ?.getBoundingClientRect();
        const docRect = document.querySelector('.document-content')?.getBoundingClientRect();
        const prefVar =
          document.querySelector('.app-shell')?.style.getPropertyValue('--panel-tools-height') ||
          '';
        return {
          restoredNoNoticeHeight: toolsRect?.height ?? 0,
          toolContentBottom: toolsRect?.bottom ?? 0,
          workspaceBottom: wsRect?.bottom ?? 0,
          documentContentHeight: docRect?.height ?? 0,
          actualPreferredCssVar: prefVar,
        };
      });
      violations.push(
        ...verifyDrawerHeightRestoration({
          preferredHeight: baselineBudget.preferred,
          actualPreferredCssVar: restoredMetrics.actualPreferredCssVar,
          expectedNoNoticeHeight: baselineBudget.expectedNoNoticeHeight,
          expandedDualNoticeHeight: baselineBudget.expandedDualNoticeHeight,
          restoredNoNoticeHeight: restoredMetrics.restoredNoNoticeHeight,
          workspaceBottom: restoredMetrics.workspaceBottom,
          toolContentBottom: restoredMetrics.toolContentBottom,
          documentContentHeight: restoredMetrics.documentContentHeight,
          minDocumentContentHeightPx: MIN_DOCUMENT_CONTENT_HEIGHT_PX,
        }),
      );

      // Separately test re-mounting a notice while drawer is open + keyboard `End` resize ceiling!
      await page.keyboard.press('Control+s');
      await page.waitForSelector('[data-testid="workspace-notice-toast"][data-persistent="true"]', {
        timeout: 3000,
      });
      const drawerHandle = page.locator('.panel-resize-tools').first();
      await drawerHandle.focus();
      await drawerHandle.press('End');
      const endKeyMetrics = await page.evaluate(async () => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const wsRect = document.querySelector('.central-workspace')?.getBoundingClientRect();
        const toolsRect = document
          .querySelector('.bottom-tools .tool-content')
          ?.getBoundingClientRect();
        const docRect = document.querySelector('.document-content')?.getBoundingClientRect();
        return {
          docHeight: docRect?.height ?? 0,
          toolsBottom: toolsRect?.bottom ?? 0,
          wsBottom: wsRect?.bottom ?? 0,
        };
      });
      if (endKeyMetrics.docHeight < MIN_DOCUMENT_CONTENT_HEIGHT_PX - 0.5) {
        violations.push({
          category: 'toast-document-content-crushed',
          selector: '.document-content',
          message: `After End key resize with notice open, .document-content height (${Math.round(endKeyMetrics.docHeight)}px) dropped below ${MIN_DOCUMENT_CONTENT_HEIGHT_PX}px`,
        });
      }
      if (endKeyMetrics.toolsBottom > endKeyMetrics.wsBottom + 1.5) {
        violations.push({
          category: 'toast-tools-overflow-workspace',
          selector: '.bottom-tools .tool-content',
          message: `After End key resize, .tool-content bottom (${Math.round(endKeyMetrics.toolsBottom)}px) exceeded .central-workspace bottom (${Math.round(endKeyMetrics.wsBottom)}px)`,
        });
      }

      // Cleanly dismiss re-triggered persistent notice and close bottom drawer (never swallowing errors).
      const closeAfterEndViolation = await assertStateRestored(
        'close-notice-and-bottom-drawer',
        async () => {
          await page
            .locator(
              '[data-testid="workspace-notice-toast"][data-persistent="true"] .notice-toast-close',
            )
            .first()
            .click({ timeout: 3000 });
          await page.waitForFunction(
            () => document.querySelectorAll('[data-testid="workspace-notice-toast"]').length === 0,
            null,
            { timeout: 3000 },
          );
          const bottomToggle = page.locator('[data-testid="layout-toggle-bottom"]');
          await bottomToggle.click({ timeout: 3000 });
          await page.waitForFunction(() => !document.querySelector('.bottom-tools.is-open'), null, {
            timeout: 3000,
          });
          await page.evaluate(() => {
            const shell = document.querySelector('.app-shell');
            if (shell) shell.style.removeProperty('--panel-tools-height');
          });
        },
      );
      if (closeAfterEndViolation) violations.push(closeAfterEndViolation);

      // Verify remaining header & tab controls stay unobstructed and clickable after full teardown.
      violations.push(
        ...(await runTrialClicks(
          page,
          serializedSpec.requiredControls.filter((c) => c.role !== 'bottom-bar'),
        )),
      );
      return violations;
    }

    // Collapse details cleanly and assert collapsed state returns
    const collapseRestoreViolation = await assertStateRestored('collapse-details', async () => {
      await detailsTrigger.click({ timeout: 3000 });
      await page.waitForFunction(
        (kind) =>
          document
            .querySelector(`[data-testid="workspace-notice-toast"][data-summary-kind="${kind}"]`)
            ?.getAttribute('data-details-open') === 'false',
        spec.expandKind,
        { timeout: 3000 },
      );
    });
    if (collapseRestoreViolation) violations.push(collapseRestoreViolation);
  } catch (err) {
    violations.push({
      category: 'toast-expand-check-failed',
      selector: `[data-summary-kind="${spec.expandKind}"]`,
      message: `Expanded details non-obstruction check failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  // 2. Real bottom primary CTA click verification for Diagnostics & Delivery (after screenshot, zero risk to capture!)
  if (fixtureId === 'toast-review/diag-openuri-dual') {
    const readBtn = page.locator('[data-testid="diag-did-read-testbench"]');
    try {
      await readBtn.scrollIntoViewIfNeeded({ timeout: 3000 });
      const bottomAudit = await page.evaluate(auditToastLayoutAssertions, {
        fixtureId,
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
        checkScrolledBottomOnly: true,
        protectedSelectors: PROTECTED_CONTROL_SELECTORS,
        fixtureSpec: serializedSpec,
      });
      violations.push(...(bottomAudit?.violations || []));
      violations.push(...(await runTrialClicks(page, serializedSpec.bottomControlsAfterScroll)));
      await readBtn.click({ timeout: 3000 });
      await page.waitForSelector('[data-testid="tb-trace-list"], .tb-pane, .tb-stage', {
        timeout: 3000,
      });
    } catch (err) {
      violations.push({
        category: 'toast-real-click-blocked',
        selector: '[data-testid="diag-did-read-testbench"]',
        message: `Real click on Read-in-Testbench button failed under dual notices: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  } else if (fixtureId === 'toast-review/delivery-compile-dual') {
    const tbBtn = page
      .locator(
        '[data-testid="host-verify-open-testbench"], [data-testid="delivery-open-testbench"]',
      )
      .first();
    try {
      await tbBtn.scrollIntoViewIfNeeded({ timeout: 3000 });
      const bottomAudit = await page.evaluate(auditToastLayoutAssertions, {
        fixtureId,
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
        checkScrolledBottomOnly: true,
        protectedSelectors: PROTECTED_CONTROL_SELECTORS,
        fixtureSpec: serializedSpec,
      });
      violations.push(...(bottomAudit?.violations || []));
      violations.push(...(await runTrialClicks(page, serializedSpec.bottomControlsAfterScroll)));
      await tbBtn.click({ timeout: 3000 });
      await page.waitForSelector('[data-testid="tb-trace-list"], .tb-pane, .tb-stage', {
        timeout: 3000,
      });
    } catch (err) {
      violations.push({
        category: 'toast-real-click-blocked',
        selector: '[data-testid="host-verify-open-testbench"]',
        message: `Real click on Open-in-Testbench button failed under dual notices: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  return violations;
}
