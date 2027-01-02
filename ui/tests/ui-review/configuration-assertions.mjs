/**
 * Dedicated hard-assertion gate for the Generic Configurator (`configuration`) view (#1356):
 *   1. Grouped cards (attention / core / default), ValueProvenance badges, and EditLock strips.
 *   2. Zero badge wrapping (single-line badges) & zero topbar/document-heading wrapping.
 *   3. Zero harsh parameter field-name truncation (no ellipsis / horizontal or vertical clipping).
 *   4. Open SmartReferenceCombobox popover & ReferenceTargetPeek popover strictly inside viewport
 *      (including 1080×720) with capped `[cmdk-item]` DOM count (<= 100), accurate total match
 *      count, visible truncation/show-more bar, inline Peek jump button, and remove button.
 *   5. StructureEditor unified searchable reference combobox with both existing & pending targets.
 */

export const CONFIG_REF_MAX_INITIAL_ITEMS = 100;

/**
 * Pure, self-contained DOM hard-assertion evaluator runnable both inside real Chromium
 * (`page.evaluate(auditConfigurationViewAssertions, ...)`) and jsdom unit tests.
 */
export function auditConfigurationViewAssertions(options = {}) {
  const { fixtureId = null, maxInitialItems = 100 } = options;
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

  const countRenderedLines = (el) => {
    if (typeof doc.createRange === 'function') {
      const range = doc.createRange();
      range.selectNodeContents(el);
      if (typeof range.getClientRects === 'function') {
        const rawRects = [...range.getClientRects()]
          .filter((r) => r && r.width > 0.5 && r.height > 0.5)
          .sort((a, b) => a.top - b.top);
        if (rawRects.length > 0) {
          const bands = [];
          for (const rect of rawRects) {
            const match = bands.find(
              (band) => Math.min(band.bottom, rect.bottom) - Math.max(band.top, rect.top) > 2,
            );
            if (match) {
              match.top = Math.min(match.top, rect.top);
              match.bottom = Math.max(match.bottom, rect.bottom);
            } else {
              bands.push({ top: rect.top, bottom: rect.bottom });
            }
          }
          return bands.length;
        }
      }
    }
    return 1;
  };

  const isConfigFixture = typeof fixtureId === 'string' && fixtureId.startsWith('configuration/');
  const configRoot = doc.querySelector('.configuration-document');
  if (!isConfigFixture && !configRoot) {
    return { violations, checked: false };
  }

  if (isConfigFixture && (!configRoot || !isVisible(configRoot))) {
    violations.push({
      category: 'config-view-missing',
      selector: '.configuration-document',
      message: `Configuration document root is missing or hidden in ${fixtureId}`,
    });
    return { violations, checked: true };
  }

  // 1. Badge single-line / zero-wrapping check inside configuration surface, inspector & popovers
  const badgeScopes = [
    '.configuration-document .autra-badge',
    '.object-inspector .autra-badge',
    '.ref-combo-popover .autra-badge',
    '.ref-peek-popover .autra-badge',
  ].join(',');
  const visibleBadges = [...doc.querySelectorAll(badgeScopes)].filter((el) => isVisible(el));
  for (const badge of visibleBadges) {
    const rect = badge.getBoundingClientRect();
    const lines = countRenderedLines(badge);
    if (rect.height > 28 || lines > 1) {
      violations.push({
        category: 'config-badge-wrapped',
        selector: describeEl(badge),
        message: `Badge wrapped onto multiple lines (height=${Math.round(rect.height)}px, lines=${lines}): "${(badge.textContent || '').trim().slice(0, 50)}"`,
        detail: { height: Math.round(rect.height), lines },
      });
    }
  }

  // 2. Topbar & configuration heading single-line / zero-wrapping check
  const topbarSelector =
    'header.menubar button, .document-tabs [role="tab"], .configuration-document > .document-heading [role="tab"]';
  const visibleTopbarItems = [...doc.querySelectorAll(topbarSelector)].filter((el) =>
    isVisible(el),
  );
  for (const item of visibleTopbarItems) {
    const rect = item.getBoundingClientRect();
    const labelText = (item.textContent || '').trim();
    const lines = labelText ? countRenderedLines(item) : 1;
    if (rect.height > 41 || lines > 1) {
      violations.push({
        category: 'config-topbar-wrapped',
        selector: describeEl(item),
        message: `Topbar / heading item wrapped (height=${Math.round(rect.height)}px, lines=${lines}): "${labelText.slice(0, 40)}"`,
        detail: { height: Math.round(rect.height), lines },
      });
    }
  }

  // 3. Parameter field-name harsh truncation check (no ellipsis / horizontal clipping)
  const paramNameSelector = '.parameter-card .param-name';
  const visibleParamNames = [...doc.querySelectorAll(paramNameSelector)].filter((el) =>
    isVisible(el),
  );
  for (const nameEl of visibleParamNames) {
    const style = win.getComputedStyle(nameEl);
    const hasEllipsis = style.textOverflow === 'ellipsis';
    const clippedX = nameEl.clientWidth > 0 && nameEl.scrollWidth > nameEl.clientWidth + 1;
    const clippedY = nameEl.clientHeight > 0 && nameEl.scrollHeight > nameEl.clientHeight + 1;
    if (hasEllipsis || clippedX || clippedY) {
      violations.push({
        category: 'config-field-name-truncated',
        selector: describeEl(nameEl),
        message: `Parameter field name is truncated ("${(nameEl.textContent || '').trim().slice(0, 60)}"): ellipsis=${hasEllipsis}, sw=${nameEl.scrollWidth}, cw=${nameEl.clientWidth}, sh=${nameEl.scrollHeight}, ch=${nameEl.clientHeight}`,
        detail: {
          hasEllipsis,
          scrollWidth: nameEl.scrollWidth,
          clientWidth: nameEl.clientWidth,
          scrollHeight: nameEl.scrollHeight,
          clientHeight: nameEl.clientHeight,
        },
      });
    }
  }

  const checkPopoverControl = (
    pop,
    popRect,
    sel,
    { required = false, missingCategory = 'config-popover-control-missing', label = sel } = {},
  ) => {
    const child = pop.querySelector(sel);
    if (!child || !isVisible(child)) {
      if (required) {
        violations.push({
          category: missingCategory,
          selector: `${describeEl(pop)} ${sel}`,
          message: `Required popover control "${label}" is missing or hidden${fixtureId ? ` in ${fixtureId}` : ''}`,
        });
      }
      return null;
    }
    const cr = child.getBoundingClientRect();
    if (
      cr.left < popRect.left - 1 ||
      cr.top < popRect.top - 1 ||
      cr.right > popRect.right + 1 ||
      cr.bottom > popRect.bottom + 1 ||
      cr.left < -1 ||
      cr.top < -1 ||
      cr.right > vw + 1 ||
      cr.bottom > vh + 1
    ) {
      violations.push({
        category: 'config-popover-control-clipped',
        selector: `${describeEl(pop)} ${sel}`,
        message: `Critical popover control clipped outside popover/viewport: child=[${Math.round(cr.left)},${Math.round(cr.top)},${Math.round(cr.right)},${Math.round(cr.bottom)}], popover=[${Math.round(popRect.left)},${Math.round(popRect.top)},${Math.round(popRect.right)},${Math.round(popRect.bottom)}], viewport=${vw}x${vh}`,
      });
    }
    return child;
  };

  // 4. Open SmartReferenceCombobox & ReferenceTargetPeek popovers strictly inside viewport
  const requiredComboControls =
    fixtureId === 'configuration/smart-ref-combobox-large-and-peek'
      ? new Map([
          [
            '.ref-combo-search-input',
            { missingCategory: 'config-combobox-search-missing', label: 'search input' },
          ],
          [
            '[data-testid="ref-combo-window-bar"]',
            { missingCategory: 'config-combobox-window-bar-missing', label: 'window bar' },
          ],
          [
            '[data-testid="ref-combo-show-more-btn"]',
            { missingCategory: 'config-combobox-show-more-missing', label: 'show more button' },
          ],
          [
            '[data-testid="ref-combo-remove-btn"]',
            { missingCategory: 'config-combobox-remove-missing', label: 'remove reference button' },
          ],
          [
            '[data-testid="ref-combo-inline-peek"]',
            { missingCategory: 'config-combobox-peek-missing', label: 'inline Peek pane' },
          ],
          [
            '[data-testid="reference-peek-jump"]',
            { missingCategory: 'config-peek-jump-missing', label: 'inline Peek jump button' },
          ],
        ])
      : new Map([
          [
            '.ref-combo-search-input',
            { missingCategory: 'config-combobox-search-missing', label: 'search input' },
          ],
        ]);

  const popovers = [...doc.querySelectorAll('.ref-combo-popover, .ref-peek-popover')].filter((el) =>
    isVisible(el),
  );
  for (const pop of popovers) {
    const rect = pop.getBoundingClientRect();
    if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) {
      violations.push({
        category: 'config-popover-viewport-bounds',
        selector: describeEl(pop),
        message: `Reference popover clips outside viewport (${vw}x${vh}): [${Math.round(rect.left)}, ${Math.round(rect.top)}, ${Math.round(rect.right)}, ${Math.round(rect.bottom)}]`,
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
    if (pop.clientWidth > 0 && pop.scrollWidth > pop.clientWidth + 1) {
      violations.push({
        category: 'config-popover-overflow',
        selector: describeEl(pop),
        message: `Reference popover overflows horizontally: scrollWidth (${pop.scrollWidth}) > clientWidth (${pop.clientWidth})`,
      });
    }

    const isComboPopover = pop.classList.contains('ref-combo-popover');
    const isPeekPopover = pop.classList.contains('ref-peek-popover');
    if (isComboPopover) {
      const comboControlChecks = [
        '.ref-combo-search-input',
        '[data-testid="ref-combo-window-bar"]',
        '[data-testid="ref-combo-show-more-btn"]',
        '[data-testid="ref-combo-remove-btn"]',
        '[data-testid="ref-combo-inline-peek"]',
        '[data-testid="reference-peek-jump"]',
      ];
      for (const sel of comboControlChecks) {
        const req = requiredComboControls.get(sel);
        checkPopoverControl(pop, rect, sel, {
          required: Boolean(req),
          missingCategory: req?.missingCategory,
          label: req?.label ?? sel,
        });
      }
    } else if (isPeekPopover) {
      checkPopoverControl(pop, rect, '[data-testid="reference-peek-jump"]', {
        required: true,
        missingCategory: 'config-peek-jump-missing',
        label: 'Peek jump button',
      });
    }
  }

  // 5. Fixture-specific required elements & contracts (zero silent skips on empty selectors)
  const fixtureSurfaceRequirements = {
    'configuration/grouped-cards-provenance-locks': {
      requireTopbar: true,
      requireParamNames: true,
      requireBadges: true,
    },
    'configuration/smart-ref-combobox-large-and-peek': {
      requireTopbar: true,
      requireParamNames: true,
      requireBadges: true,
    },
    'configuration/structure-editor-searchable-ref': {
      requireTopbar: true,
      requireParamNames: false,
      requireBadges: true,
    },
    'configuration/peek-after-capture': {
      requireTopbar: true,
      requireParamNames: true,
      requireBadges: true,
    },
  };
  const surfaceReq = fixtureId ? fixtureSurfaceRequirements[fixtureId] : null;
  if (surfaceReq?.requireTopbar && visibleTopbarItems.length < 1) {
    violations.push({
      category: 'config-topbar-missing',
      selector: topbarSelector,
      message: `Expected at least 1 visible topbar/heading control in ${fixtureId}, found 0`,
    });
  }
  if (surfaceReq?.requireParamNames && visibleParamNames.length < 1) {
    violations.push({
      category: 'config-param-name-missing',
      selector: paramNameSelector,
      message: `Expected at least 1 visible parameter field name in ${fixtureId}, found 0`,
    });
  }
  if (surfaceReq?.requireBadges && visibleBadges.length < 1) {
    violations.push({
      category: 'config-badge-missing',
      selector: badgeScopes,
      message: `Expected at least 1 visible badge in ${fixtureId}, found 0`,
    });
  }

  if (fixtureId === 'configuration/grouped-cards-provenance-locks') {
    for (const group of ['attention', 'core', 'default']) {
      const groupEl = doc.querySelector(`[data-parameter-group="${group}"]`);
      if (!groupEl || !isVisible(groupEl)) {
        violations.push({
          category: 'config-group-missing',
          selector: `[data-parameter-group="${group}"]`,
          message: `Expected visible "${group}" parameter group in ${fixtureId}`,
        });
      }
    }
    const provCount = [...doc.querySelectorAll('.param-provenance-badge')].filter((el) =>
      isVisible(el),
    ).length;
    if (provCount < 3) {
      violations.push({
        category: 'config-provenance-missing',
        selector: '.param-provenance-badge',
        message: `Expected at least 3 visible ValueProvenance badges in ${fixtureId}, found ${provCount}`,
      });
    }
    const lockCount = [...doc.querySelectorAll('.param-lock-strip')].filter((el) =>
      isVisible(el),
    ).length;
    if (lockCount < 1) {
      violations.push({
        category: 'config-lock-strip-missing',
        selector: '.param-lock-strip',
        message: `Expected at least 1 visible EditLock strip in ${fixtureId}, found ${lockCount}`,
      });
    }
  }

  if (fixtureId === 'configuration/smart-ref-combobox-large-and-peek') {
    const comboPop = doc.querySelector('.ref-combo-popover');
    if (!comboPop || !isVisible(comboPop)) {
      violations.push({
        category: 'config-combobox-missing',
        selector: '.ref-combo-popover',
        message: `Expected open SmartReferenceCombobox popover in ${fixtureId}`,
      });
    } else {
      const mountedItems = comboPop.querySelectorAll('[cmdk-item]');
      if (mountedItems.length === 0 || mountedItems.length > maxInitialItems) {
        violations.push({
          category: 'config-combobox-window-cap',
          selector: '.ref-combo-popover [cmdk-item]',
          message: `Expected mounted [cmdk-item] count in 1..${maxInitialItems}, found ${mountedItems.length}`,
          detail: { mountedCount: mountedItems.length, maxInitialItems },
        });
      }
      const countText = (
        comboPop.querySelector('[data-testid="ref-combo-count"]')?.textContent || ''
      ).trim();
      if (!countText.includes('1200 / 1200')) {
        violations.push({
          category: 'config-combobox-total-count',
          selector: '[data-testid="ref-combo-count"]',
          message: `Expected accurate total match count "1200 / 1200", got "${countText}"`,
        });
      }
    }
  }

  if (fixtureId === 'configuration/structure-editor-searchable-ref') {
    const structTrigger = doc.querySelector('.structure-editor button.ref-combo-trigger');
    if (!structTrigger || !isVisible(structTrigger)) {
      violations.push({
        category: 'config-structure-combobox-missing',
        selector: '.structure-editor button.ref-combo-trigger',
        message:
          'StructureEditor reference field must render unified SmartReferenceCombobox trigger',
      });
    }
    const comboPop = doc.querySelector('.ref-combo-popover');
    if (!comboPop || !isVisible(comboPop)) {
      violations.push({
        category: 'config-structure-popover-missing',
        selector: '.ref-combo-popover',
        message: 'Expected open SmartReferenceCombobox popover in StructureEditor fixture',
      });
    } else {
      const pendingItems = comboPop.querySelectorAll('[cmdk-item][data-pending-target="true"]');
      const existingItems = comboPop.querySelectorAll(
        '[cmdk-item]:not([data-pending-target="true"])',
      );
      if (pendingItems.length < 1 || existingItems.length < 1) {
        violations.push({
          category: 'config-structure-candidates-incomplete',
          selector: '.ref-combo-popover [cmdk-item]',
          message: `Expected both pending (>=1) and existing (>=1) targets in StructureEditor combobox, found pending=${pendingItems.length}, existing=${existingItems.length}`,
        });
      }
    }
  }

  if (fixtureId === 'configuration/peek-after-capture') {
    const peekPop = doc.querySelector('[data-testid="reference-peek-popover"]');
    if (!peekPop || !isVisible(peekPop)) {
      violations.push({
        category: 'config-peek-popover-missing',
        selector: '[data-testid="reference-peek-popover"]',
        message: `Expected visible standalone ReferenceTargetPeek popover in ${fixtureId}`,
      });
    }
  }

  return { violations, checked: true };
}

/**
 * Runs configuration view hard assertions inside Playwright Chromium during `runDomHardAssertions`.
 */
export async function runConfigurationAssertions(page, { fixtureId } = {}) {
  if (!page || typeof page.evaluate !== 'function') return [];
  const result = await page.evaluate(auditConfigurationViewAssertions, {
    fixtureId,
    maxInitialItems: CONFIG_REF_MAX_INITIAL_ITEMS,
  });
  return Array.isArray(result?.violations) ? result.violations : [];
}

/**
 * Post-capture interactive assertion for standalone `ReferenceTargetPeek` popover
 * after closing the open `SmartReferenceCombobox` popover in `smart-ref-combobox-large-and-peek`.
 */
export async function runConfigurationPeekAfterCapture(page, { fixtureId } = {}) {
  const violations = [];
  if (fixtureId !== 'configuration/smart-ref-combobox-large-and-peek') return violations;
  try {
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ref-combo-popover', { state: 'detached', timeout: 4000 });
    const peekTrigger = page.locator('[data-testid="ref-peek-trigger-f-tx-pdu-ref"]').first();
    await peekTrigger.waitFor({ state: 'visible', timeout: 4000 });
    await peekTrigger.click();
    await page.waitForSelector('[data-testid="reference-peek-popover"]', {
      state: 'visible',
      timeout: 4000,
    });
    const audit = await page.evaluate(auditConfigurationViewAssertions, {
      fixtureId: 'configuration/peek-after-capture',
      maxInitialItems: CONFIG_REF_MAX_INITIAL_ITEMS,
    });
    if (Array.isArray(audit?.violations)) {
      violations.push(...audit.violations);
    }
    const peekCheck = await page.evaluate(() => {
      const pop = document.querySelector('[data-testid="reference-peek-popover"]');
      const jump = pop?.querySelector('[data-testid="reference-peek-jump"]');
      if (!pop || !jump) return { ok: false, reason: 'missing peek popover or jump button' };
      const pr = pop.getBoundingClientRect();
      const jr = jump.getBoundingClientRect();
      const ok =
        pr.left >= -1 &&
        pr.top >= -1 &&
        pr.right <= window.innerWidth + 1 &&
        pr.bottom <= window.innerHeight + 1 &&
        jr.bottom <= pr.bottom + 1 &&
        jr.bottom <= window.innerHeight + 1;
      return {
        ok,
        reason: ok
          ? null
          : `peek=[${Math.round(pr.left)},${Math.round(pr.top)},${Math.round(pr.right)},${Math.round(pr.bottom)}], jump=[${Math.round(jr.left)},${Math.round(jr.top)},${Math.round(jr.right)},${Math.round(jr.bottom)}], vw=${window.innerWidth}, vh=${window.innerHeight}`,
      };
    });
    if (!peekCheck.ok) {
      violations.push({
        category: 'config-peek-popover-bounds',
        selector: '[data-testid="reference-peek-popover"]',
        message: `Standalone ReferenceTargetPeek popover failed viewport bounds check: ${peekCheck.reason}`,
      });
    }
  } catch (err) {
    violations.push({
      category: 'config-peek-after-capture-error',
      selector: '[data-testid="ref-peek-trigger-f-tx-pdu-ref"]',
      message: err instanceof Error ? err.message : String(err),
    });
  }
  return violations;
}
