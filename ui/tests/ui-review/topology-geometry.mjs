/**
 * Real Headless Chromium Geometry & Keyboard Assertions for Focused 1-Hop SWC Topology (#1324 R2).
 *
 * Executed inside `scheduling/stress-ports` `afterCapture` across `1440×900`, `1080×720`,
 * `720px` drawer tier, and `< 520px` vertical orientation (`519 / 520 / 521px` content-box boundary).
 */

async function auditCurrentTopologyGeometry(page, label, expectedOrientation = null) {
  return page.evaluate(
    ({ phaseLabel, expectedOrient }) => {
      const violations = [];
      const panel = document.querySelector('[data-testid="port-assembly-panel"]');
      const topoCard = document.querySelector('[data-testid="asm-topology-panel"]');
      const canvas = document.querySelector('[data-testid="topo-blank-dropzone"]');
      const stage = canvas?.querySelector('.asm-topo-stage');
      const svg = document.querySelector('[data-testid="topo-wires-svg"]');
      const focusNode = document.querySelector('[data-testid="topo-focus-node"]');

      if (!panel || !topoCard || !canvas || !stage || !svg || !focusNode) {
        return [
          {
            category: 'topology-geometry',
            selector: phaseLabel,
            message: 'Missing required topology elements (panel/canvas/stage/svg/focusNode)',
          },
        ];
      }

      const orientation = topoCard.getAttribute('data-topology-orientation');
      if (expectedOrient && orientation !== expectedOrient) {
        violations.push({
          category: 'topology-orientation',
          selector: `${phaseLabel} [data-testid="asm-topology-panel"]`,
          message: `Expected orientation="${expectedOrient}", got "${orientation}"`,
        });
      }

      // Check CSS @container grid layout matches JS orientation
      const grid = document.querySelector('.asm-topo-grid');
      if (grid) {
        const cols = getComputedStyle(grid)
          .gridTemplateColumns.trim()
          .split(/\s+/)
          .filter(Boolean).length;
        const hasPeers = document.querySelectorAll('[data-peer-card-context]').length > 0;
        if (hasPeers) {
          if (orientation === 'vertical' && cols !== 1) {
            violations.push({
              category: 'topology-orientation-css-sync',
              selector: `${phaseLabel} .asm-topo-grid`,
              message: `JS orientation is vertical but CSS grid rendered ${cols} columns`,
            });
          }
          if (orientation === 'horizontal' && cols < 2) {
            violations.push({
              category: 'topology-orientation-css-sync',
              selector: `${phaseLabel} .asm-topo-grid`,
              message: `JS orientation is horizontal but CSS grid rendered ${cols} column`,
            });
          }
        }
      }

      // Check zero horizontal overflow at current viewport
      const stageEl = document.querySelector('.sched-stage');
      if (stageEl && stageEl.scrollWidth > stageEl.clientWidth + 1) {
        violations.push({
          category: 'topology-hscroll',
          selector: `${phaseLabel} .sched-stage`,
          message: `Horizontal overflow: scrollWidth=${stageEl.scrollWidth} > clientWidth=${stageEl.clientWidth}`,
        });
      }

      const stageRect = stage.getBoundingClientRect();
      const focusRect = focusNode.getBoundingClientRect();
      if (stageRect.width <= 0 || stageRect.height <= 0 || focusRect.width <= 0) {
        violations.push({
          category: 'topology-geometry',
          selector: `${phaseLabel} .asm-topo-stage`,
          message: `Collapsed stage/focus box: stage=${stageRect.width}x${stageRect.height}`,
        });
        return violations;
      }

      const rel = (r) => ({
        left: r.left - stageRect.left,
        top: r.top - stageRect.top,
        right: r.right - stageRect.left,
        bottom: r.bottom - stageRect.top,
      });
      const fRel = rel(focusRect);

      const distanceToRectBorder = (x, y, box) => {
        const clampedX = Math.max(box.left, Math.min(box.right, x));
        const clampedY = Math.max(box.top, Math.min(box.bottom, y));
        if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
          return Math.min(
            Math.abs(x - box.left),
            Math.abs(x - box.right),
            Math.abs(y - box.top),
            Math.abs(y - box.bottom),
          );
        }
        return Math.hypot(x - clampedX, y - clampedY);
      };

      const parseOrthogonalEndpoints = (d) => {
        const tokens = String(d || '').match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) || [];
        let cx = 0;
        let cy = 0;
        let start = null;
        let orthogonal = true;
        let i = 0;
        while (i < tokens.length) {
          const cmd = tokens[i++];
          if (cmd === 'M') {
            cx = Number(tokens[i++]);
            cy = Number(tokens[i++]);
            if (!start) start = { x: cx, y: cy };
          } else if (cmd === 'H') {
            cx = Number(tokens[i++]);
          } else if (cmd === 'V') {
            cy = Number(tokens[i++]);
          } else if (cmd === 'L') {
            const nx = Number(tokens[i++]);
            const ny = Number(tokens[i++]);
            if (Math.abs(nx - cx) > 0.5 && Math.abs(ny - cy) > 0.5) orthogonal = false;
            cx = nx;
            cy = ny;
          }
        }
        return { start, end: { x: cx, y: cy }, orthogonal };
      };

      const wireGroups = Array.from(svg.querySelectorAll('g[data-wire-edge-id]')).filter(
        (g) => g.dataset.wireKind === 'incoming' || g.dataset.wireKind === 'outgoing',
      );
      if (wireGroups.length === 0) {
        violations.push({
          category: 'topology-wires-missing',
          selector: `${phaseLabel} [data-testid="topo-wires-svg"]`,
          message: 'Expected >= 1 rendered incoming/outgoing orthogonal SVG wire',
        });
      }

      for (const group of wireGroups) {
        const kind = group.dataset.wireKind;
        const wireOrient = group.dataset.wireOrientation;
        const arrowDir = group.dataset.wireDirection;
        const pathEl = group.querySelector('path.asm-topo-wire-path');
        const arrowEl = group.querySelector('path.asm-topo-wire-arrow');
        if (!pathEl || !arrowEl) {
          violations.push({
            category: 'topology-wire-elements',
            selector: `${phaseLabel} ${group.dataset.wireEdgeId}`,
            message: 'Wire group missing path or arrowhead',
          });
          continue;
        }
        if (wireOrient !== orientation) {
          violations.push({
            category: 'topology-wire-orientation',
            selector: `${phaseLabel} ${group.dataset.wireEdgeId}`,
            message: `Wire orientation "${wireOrient}" disagrees with canvas orientation "${orientation}"`,
          });
        }
        const expectedArrow = orientation === 'vertical' ? 'down' : 'right';
        if (arrowDir !== expectedArrow) {
          violations.push({
            category: 'topology-wire-arrow-direction',
            selector: `${phaseLabel} ${group.dataset.wireEdgeId}`,
            message: `Expected arrowDirection="${expectedArrow}" in ${orientation} mode, got "${arrowDir}"`,
          });
        }

        const parsed = parseOrthogonalEndpoints(pathEl.getAttribute('d'));
        if (!parsed.start || !parsed.orthogonal) {
          violations.push({
            category: 'topology-wire-orthogonal',
            selector: `${phaseLabel} ${group.dataset.wireEdgeId}`,
            message: `Wire path is not strictly orthogonal: "${pathEl.getAttribute('d')}"`,
          });
          continue;
        }

        const peerCtx =
          kind === 'incoming' ? group.dataset.wireSourceContext : group.dataset.wireTargetContext;
        const peerCard = Array.from(document.querySelectorAll('[data-peer-card-context]')).find(
          (el) => el.dataset.peerCardContext === peerCtx && el.dataset.peerCardSide === kind,
        );
        if (!peerCard) {
          violations.push({
            category: 'topology-wire-peer-missing',
            selector: `${phaseLabel} ${peerCtx}`,
            message: `Cannot find peer card DOM element for wire ${group.dataset.wireEdgeId}`,
          });
          continue;
        }
        const pRel = rel(peerCard.getBoundingClientRect());
        const startBox = kind === 'incoming' ? pRel : fRel;
        const endBox = kind === 'incoming' ? fRel : pRel;
        const startDist = distanceToRectBorder(parsed.start.x, parsed.start.y, startBox);
        const endDist = distanceToRectBorder(parsed.end.x, parsed.end.y, endBox);
        if (startDist > 4) {
          violations.push({
            category: 'topology-wire-anchor-distance',
            selector: `${phaseLabel} ${group.dataset.wireEdgeId}`,
            message: `Wire start (${parsed.start.x},${parsed.start.y}) is ${startDist.toFixed(1)}px > 4px from source node boundary`,
          });
        }
        if (endDist > 4) {
          violations.push({
            category: 'topology-wire-anchor-distance',
            selector: `${phaseLabel} ${group.dataset.wireEdgeId}`,
            message: `Wire end (${parsed.end.x},${parsed.end.y}) is ${endDist.toFixed(1)}px > 4px from target node boundary`,
          });
        }
      }

      // Strict single el.tabIndex === 0 check in visible regions
      const tabbableSelector =
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]';
      const checkSingleTabStop = (testId) => {
        const container = document.querySelector(`[data-testid="${testId}"]`);
        if (!container) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const stops = Array.from(container.querySelectorAll(tabbableSelector)).filter(
          (el) => el.tabIndex === 0,
        );
        if (stops.length !== 1) {
          violations.push({
            category: 'topology-single-tab-stop',
            selector: `${phaseLabel} [data-testid="${testId}"]`,
            message: `Expected strictly 1 element with tabIndex===0, found ${stops.length}`,
          });
        }
      };
      checkSingleTabStop('topo-graph-region');
      checkSingleTabStop('asm-rail-list');
      checkSingleTabStop('asm-connectors-list');

      return violations;
    },
    { phaseLabel: label, expectedOrient: expectedOrientation },
  );
}

/**
 * Verifies real Chromium SVG orthogonal wire boundary attachment across:
 *   1. Native scenario viewport (1440×900 or 1080×720)
 *   2. Real keyboard reachability of "Focus instance" + Back
 *   3. 720×720 drawer-tabs layout
 *   4. < 520px vertical layout + exact 519 / 520 / 521px content-box boundary alignment
 */
export async function verifyFocusedTopologyGeometry(page) {
  const violations = [];
  const initialVp = page.viewportSize() || { width: 1440, height: 900 };

  const settle = async () => {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  };

  await settle();
  violations.push(
    ...(await auditCurrentTopologyGeometry(
      page,
      `${initialVp.width}x${initialVp.height}`,
      'horizontal',
    )),
  );

  // Verify real Chromium keyboard reachability (Focus -> ArrowRight -> Edge -> ArrowRight -> Peer -> ArrowRight -> FocusPeer -> Enter)
  const initialFocusCtx = await page
    .locator('[data-testid="topo-focus-node"]')
    .getAttribute('data-focus-context');
  await page.locator('[data-testid="topo-focus-node"]').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const activePeerFocusAttr = await page.evaluate(
    () => document.activeElement?.getAttribute('data-focus-peer-context') || '',
  );
  if (!activePeerFocusAttr) {
    violations.push({
      category: 'topology-keyboard-reachability',
      selector: `${initialVp.width}x${initialVp.height} topo-focus-peer`,
      message: 'Could not reach peer "Focus instance" button via ArrowRight keyboard navigation',
    });
  } else {
    await page.keyboard.press('Enter');
    await settle();
    const newFocusCtx = await page
      .locator('[data-testid="topo-focus-node"]')
      .getAttribute('data-focus-context');
    if (newFocusCtx !== activePeerFocusAttr) {
      violations.push({
        category: 'topology-keyboard-reachability',
        selector: `${initialVp.width}x${initialVp.height} topo-focus-peer`,
        message: `Enter on focus-peer button expected center=${activePeerFocusAttr}, got ${newFocusCtx}`,
      });
    } else {
      await page.locator('[data-testid="topo-focus-back-btn"]').click();
      await settle();
      const restoredCtx = await page
        .locator('[data-testid="topo-focus-node"]')
        .getAttribute('data-focus-context');
      if (restoredCtx !== initialFocusCtx) {
        violations.push({
          category: 'topology-focus-back',
          selector: `${initialVp.width}x${initialVp.height} topo-focus-back-btn`,
          message: `Back expected ${initialFocusCtx}, got ${restoredCtx}`,
        });
      }
    }
  }

  // 720px drawer-tabs tier
  await page.setViewportSize({ width: 720, height: 720 });
  await settle();
  const tier720 = await page
    .locator('[data-testid="port-assembly-panel"]')
    .getAttribute('data-layout-tier');
  if (tier720 !== 'drawer-tabs') {
    violations.push({
      category: 'topology-tier-720',
      selector: '720x720 [data-testid="port-assembly-panel"]',
      message: `Expected drawer-tabs at 720px, got "${tier720}"`,
    });
  }
  violations.push(...(await auditCurrentTopologyGeometry(page, '720x720')));

  // < 520px vertical layout (narrow viewport)
  await page.setViewportSize({ width: 520, height: 760 });
  await settle();
  violations.push(...(await auditCurrentTopologyGeometry(page, '520x760-vertical', 'vertical')));

  // Exact 519 / 520 / 521px content-box alignment between CSS @container asm-topo & JS ResizeObserver
  await page.setViewportSize({ width: 900, height: 760 });
  await settle();
  for (const [contentW, expected] of [
    [519, 'vertical'],
    [520, 'horizontal'],
    [521, 'horizontal'],
  ]) {
    await page.evaluate((w) => {
      const canvas = document.querySelector('[data-testid="topo-blank-dropzone"]');
      if (!canvas) return;
      const cs = getComputedStyle(canvas);
      const padX =
        (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
      canvas.style.boxSizing = 'border-box';
      canvas.style.width = `${w + padX}px`;
    }, contentW);
    await settle();
    violations.push(
      ...(await auditCurrentTopologyGeometry(page, `content-${contentW}px`, expected)),
    );
  }

  return violations;
}
