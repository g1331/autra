/**
 * 3 Core User Task E2E Scripts in Real Chromium (#1128, target total < 25s).
 *
 * - Script A (`day0-fix-save-diff`):
 *     Welcome -> Demo ECU (with overlapping-bit DBC) -> 4-step Arch guide -> Communication
 *     -> Problems click-to-fix -> inline start-bit edit + Enter -> Ctrl+Shift+S collapsed Diff save.
 * - Script B (`multi-swc-narrow-slot-undo`):
 *     Multi-SWC same-name Runnable Instance B -> Ports & back without drift
 *     -> narrow viewport 581 -> 579 -> 581px round-trip -> Event Binding modal compressed
 *     ascending BSW slots `0–3, 7–12` + zero hscroll -> bind + Ctrl+Z undo.
 * - Script C (`diag-testbench-handoff-preview`):
 *     Diagnostics add DID -> Testbench collapsed advanced panels + monitor above fold
 *     + send 1 CAN + 1 UDS & verify replies -> Delivery Config-Only handoff preview
 *     (Tree/List toggle, collapsed Git Diff, <VirtualCodeViewer> Ctrl+F search, 0 console errors).
 */
import { attachMockIpc } from '../fixtures/ui-states/mock-ipc-bridge.mjs';
import {
  makeCapabilities,
  makeGenerationPreview,
  makeIntegrationInspection,
  makeModuleObject,
  makeObject,
  makeProjection,
  makeSavePreview,
  makeWorkspace,
} from '../fixtures/ui-states/helpers.mjs';
import {
  buildAssemblyHandlers,
  buildCanFdStressScenario,
  buildMultiSwcAssemblyProjection,
  SCHED_MULTI_SWC_CONSTANTS,
} from '../fixtures/ui-states/views-basic.mjs';
import {
  buildDiagnosticsHandlers,
  buildDiagnosticsStressProjection,
  buildTestbenchHandlers,
  buildTestbenchSnapshot,
} from '../fixtures/ui-states/views-advanced.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function withTrackedPage(
  browser,
  baseUrl,
  { viewport, sessionConfig, theme = 'dark', language = 'zh-CN', localStorageEntries = {} },
  fn,
) {
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  try {
    await attachMockIpc(page, sessionConfig, { theme, language, localStorageEntries });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    const summary = await fn(page);
    assert(
      consoleErrors.length === 0,
      `Expected 0 console.error, got ${consoleErrors.length}: ${consoleErrors.join(' | ')}`,
    );
    assert(
      pageErrors.length === 0,
      `Expected 0 pageerror, got ${pageErrors.length}: ${pageErrors.join(' | ')}`,
    );
    return summary;
  } finally {
    await context.close();
  }
}

/**
 * Script A: Day-0 Demo ECU (overlapping-bit DBC) -> 4-step Arch Guide -> Communication
 * -> Problems click-to-fix -> inline bit edit Enter -> Ctrl+Shift+S collapsed Diff save.
 */
async function runScriptA(browser, baseUrl) {
  const overlapScenario = buildCanFdStressScenario({ withOverlap: true });

  const sessionConfig = {
    capabilities: makeCapabilities({ appearance: 'dark', language: 'zh-CN', hasWorkspace: false }),
    demoWorkspace: overlapScenario.workspace,
    demoProjection: overlapScenario.projection,
    demoIntegrationInspection: overlapScenario.integrationInspection,
    demoTestbenchSnapshot: buildTestbenchSnapshot({ running: false }),
    sourcesById: overlapScenario.sourcesById,
    savePreview: makeSavePreview({ bitPositionBefore: 8, bitPositionAfter: 8 }),
    buildSavePreview: overlapScenario.buildSavePreview,
    onProjectionMutated: overlapScenario.onProjectionMutated,
  };

  return await withTrackedPage(
    browser,
    baseUrl,
    {
      viewport: { width: 1280, height: 800 },
      sessionConfig,
      localStorageEntries: {
        'autra.arch.guideExpanded': 'true',
        'autra.arch.moduleScope': 'configured',
      },
    },
    async (page) => {
      // 1. Welcome page -> click one-click Demo ECU
      const demoBtn = page.locator('[data-testid="welcome-demo-btn"]');
      await demoBtn.waitFor({ state: 'visible', timeout: 10000 });
      await demoBtn.click();
      await page.waitForSelector('.tool-rail .nav-rail-item', { timeout: 10000 });

      // 2. Open Architecture -> verify 4-step guide -> click step 1 (Bus/Communication)
      await page.locator('.tool-rail .nav-rail-item').nth(0).click();
      await page.waitForSelector('[data-testid="arch-quick-strip"]', { timeout: 8000 });
      const guideSteps = page.locator('.arch-guide-steps .arch-guide-step');
      const stepCount = await guideSteps.count();
      assert(stepCount === 4, `Expected 4 architecture guide steps, found ${stepCount}`);
      await guideSteps.first().click();
      await page.waitForSelector('[data-testid="comm-detail-pane"]', { timeout: 8000 });

      // 3. Open Problems bottom panel -> click smart-fix / locate on overlapping-bit error row
      const problemsBtn = page
        .locator('.tool-rail button[aria-label="问题"], .tool-rail button[aria-label="Problems"]')
        .first();
      await problemsBtn.click();
      await page.waitForSelector(
        '.problems-table tbody tr, [data-testid="problem-smart-fix-btn"]',
        { timeout: 8000 },
      );
      const smartFixBtn = page.locator('[data-testid="problem-smart-fix-btn"]').first();
      await smartFixBtn.waitFor({ state: 'visible', timeout: 5000 });
      await smartFixBtn.click();
      await page.waitForSelector('[data-testid="comm-signals-pane"]', { timeout: 8000 });

      // 4. Verify Problems click-to-fix focused YawRateOverlapSensor (initial start bit = 8),
      //    then inline-edit start bit from 8 -> 24 and press Enter
      const overlapRow = page
        .locator('[data-testid="comm-signals-pane"] tbody tr')
        .filter({ hasText: 'YawRateOverlapSensor' })
        .first();
      await overlapRow.waitFor({ state: 'visible', timeout: 8000 });
      const startBitInput = overlapRow.locator('input[data-field-id="f-sig-overlap-pos"]').first();
      await startBitInput.waitFor({ state: 'visible', timeout: 5000 });
      const initialBitVal = await startBitInput.inputValue();
      assert(
        initialBitVal === '8',
        `Expected initial YawRateOverlapSensor start bit to be "8", got "${initialBitVal}"`,
      );
      await startBitInput.click();
      await startBitInput.fill('24');
      await startBitInput.press('Enter');

      // Wait for inline Enter applyField transaction to finish (statusbar shows unsaved indicator & idle)
      await page.waitForSelector('[data-testid="statusbar-unsaved-btn"]', { timeout: 8000 });
      await page.waitForFunction(() => !document.querySelector('#operation-status'), {
        timeout: 5000,
      });
      const editedBitVal = await startBitInput.inputValue();
      assert(
        editedBitVal === '24',
        `Expected edited YawRateOverlapSensor start bit to persist as "24", got "${editedBitVal}"`,
      );
      // Verify the overlapping-bit problem was cleared by the edit
      const remainingOverlapProblems = await page
        .locator('.problems-table tbody tr')
        .filter({ hasText: /YawRateOverlapSensor|overlap|重叠/i })
        .count();
      assert(
        remainingOverlapProblems === 0,
        `Expected overlap diagnostic to clear after moving start bit to 24, found ${remainingOverlapProblems} rows`,
      );

      // 5. Press Ctrl+Shift+S to open Save Preview collapsed Diff modal
      await page.keyboard.press('Control+Shift+S');
      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 8000 });

      // Verify real collapsed Git Diff hunks reflect the actual edited value 8 -> 24
      const diffViewer = dialog.locator('[data-testid="git-diff-viewer"]');
      await diffViewer.waitFor({ state: 'visible', timeout: 5000 });
      const hunkCount = await diffViewer.locator('.diff-hunk').count();
      const renderedDiffRows = await diffViewer.locator('table.git-diff-table tbody tr').count();
      assert(
        hunkCount >= 1 && renderedDiffRows < 40,
        `Expected collapsed diff hunks (< 40 rendered rows out of 46 lines), got hunks=${hunkCount}, rows=${renderedDiffRows}`,
      );
      const delText = (await diffViewer.locator('tr.diff-del td.code').allTextContents()).join(
        '\n',
      );
      const addText = (await diffViewer.locator('tr.diff-add td.code').allTextContents()).join(
        '\n',
      );
      assert(
        delText.includes('ComBitPosition') && delText.includes('<VALUE>8</VALUE>'),
        `Expected deleted diff line for ComBitPosition=8, got: "${delText}"`,
      );
      assert(
        addText.includes('ComBitPosition') && addText.includes('<VALUE>24</VALUE>'),
        `Expected added diff line for ComBitPosition=24, got: "${addText}"`,
      );

      // Check zero horizontal overflow on dialog & diff container
      const dialogOverflow = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        if (!dlg) return { ok: false, reason: 'No dialog found' };
        const diffEl = dlg.querySelector('.git-diff-viewer, .diff-viewer, .dialog-body');
        const check = (el) => !el || el.scrollWidth <= el.clientWidth + 1;
        return {
          ok: check(dlg) && check(diffEl),
          dlgDelta: dlg.scrollWidth - dlg.clientWidth,
        };
      });
      assert(
        dialogOverflow.ok,
        `Save Preview dialog horizontal overflow: ${JSON.stringify(dialogOverflow)}`,
      );

      // Confirm save and verify workspace transitions to saved/clean state
      const confirmSaveBtn = dialog.locator('button.primary-button').first();
      await confirmSaveBtn.click();
      await dialog.waitFor({ state: 'hidden', timeout: 8000 });
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="statusbar-unsaved-btn"]'),
        { timeout: 5000 },
      );

      return 'Demo ECU -> 4-step guide -> Problems locate -> inline startBit 8->24 Enter -> Ctrl+Shift+S collapsed Diff (8->24) saved';
    },
  );
}

/**
 * Script B: Multi-SWC same-name Runnable Instance B -> Ports & back without drift
 * -> narrow 581 -> 579 -> 581px round-trip -> Event Binding modal compressed ascending
 * BSW slots `0–3, 7–12` + zero hscroll -> bind + Ctrl+Z undo.
 */
async function runScriptB(browser, baseUrl) {
  const assemblyProjection = buildMultiSwcAssemblyProjection({ readOnly: false });

  const sessionConfig = {
    capabilities: makeCapabilities({ appearance: 'dark', language: 'zh-CN', hasWorkspace: true }),
    workspace: makeWorkspace({ name: 'MultiInstanceSwcEcu' }),
    projection: makeProjection({
      objects: [
        makeModuleObject('Os'),
        makeObject(
          'obj-task-main',
          'mod-os',
          SCHED_MULTI_SWC_CONSTANTS.TASK_MAIN,
          'Task_AppControl_10ms',
          '/AUTOSAR/EcucDefs/Os/OsTask',
        ),
      ],
    }),
    integrationInspection: makeIntegrationInspection(),
    assemblyProjection,
    pendingExternalOpen: {
      kind: 'project',
      paths: ['/workspace/ecu-projects/multi-swc/MultiInstanceSwcEcu.autra'],
    },
    handlers: buildAssemblyHandlers(),
  };

  return await withTrackedPage(
    browser,
    baseUrl,
    { viewport: { width: 1280, height: 800 }, sessionConfig },
    async (page) => {
      await page.waitForSelector('.tool-rail .nav-rail-item', { timeout: 10000 });
      await page.locator('.tool-rail .nav-rail-item').nth(3).click();
      await page.waitForSelector('[data-testid="sched-tasks-panel"]', { timeout: 8000 });

      const rowA = page.locator(
        '[data-testid="sched-seq-row-SensorFrontLeftWheelSpeed_Instance_A-Ev_WheelSpeedDataReceived"]',
      );
      const rowB = page.locator(
        '[data-testid="sched-seq-row-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived"]',
      );

      // 1. Select Instance B same-name Runnable
      await rowB.click();
      assert(
        (await rowB.getAttribute('aria-current')) === 'true',
        'Instance B row must be selected',
      );
      assert(
        (await rowA.getAttribute('aria-current')) !== 'true',
        'Instance A row must not be selected',
      );

      // 2. Jump to Ports (Port Assembly) and return via related Runnable chip -> verify no drift
      await page
        .locator(
          '[data-testid="event-inspect-port-SensorFrontLeftWheelSpeed_Instance_B-Ev_WheelSpeedDataReceived"]',
        )
        .click();
      await page.waitForSelector('[data-testid="port-assembly-panel"]', { timeout: 8000 });
      await page.locator('[data-testid="asm-related-runnable-FilterWheelSpeedRunnable"]').click();
      await page.waitForSelector('[data-testid="sched-tasks-panel"]', { timeout: 8000 });
      assert(
        (await rowB.getAttribute('aria-current')) === 'true',
        'After Ports round-trip, selection must stay pinned on Instance B',
      );
      assert(
        (await rowA.getAttribute('aria-current')) !== 'true',
        'After Ports round-trip, Instance A must not steal selection',
      );

      // 3. Narrow-window breakpoint 581 -> 579 -> 581px round-trip
      for (const width of [581, 579, 581]) {
        await page.setViewportSize({ width, height: 760 });
        await page.waitForTimeout(40);
      }
      assert(
        (await rowB.getAttribute('aria-current')) === 'true',
        'After 581 -> 579 -> 581px resize, selection must stay pinned on Instance B',
      );

      // 4. Restore width and open Event Binding modal -> check compressed ascending BSW slots & zero hscroll
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.locator('[data-testid="sched-bind-event-btn"]').click();
      const reservedBadge = page.locator('[data-testid="event-bind-reserved-slots"]');
      await reservedBadge.waitFor({ state: 'visible', timeout: 8000 });
      const slotsText = (await reservedBadge.textContent()) || '';
      assert(
        /0[–-]3,\s*7[–-]12/.test(slotsText),
        `Expected compressed ascending BSW slots "0–3, 7–12", got: "${slotsText}"`,
      );

      const modalHScroll = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const body = dlg?.querySelector('.dialog-body');
        return {
          dlgDelta: dlg ? dlg.scrollWidth - dlg.clientWidth : 999,
          bodyDelta: body ? body.scrollWidth - body.clientWidth : 999,
        };
      });
      assert(
        modalHScroll.dlgDelta <= 1 && modalHScroll.bodyDelta <= 1,
        `Event Binding modal horizontal overflow: ${JSON.stringify(modalHScroll)}`,
      );

      // 5. Verify target event starts in unbound bucket (not bound to Task_AppControl_10ms),
      //    bind it via modal, verify it leaves unbound & enters Task_AppControl_10ms,
      //    then press Ctrl+Z undo and verify it leaves Task_AppControl_10ms & returns to unbound.
      const unboundBadge = page.locator('[data-testid="task-rail-unbound"] .sched-rail-badge');
      const mainTaskBadge = page.locator(
        '[data-testid="task-rail-Task_AppControl_10ms"] .sched-rail-badge',
      );
      const targetEventRow = page.locator(
        '[data-testid="sched-seq-row-DiagnosticsHealthSupervisor_Instance_A-Ev_DiagHealthMonitor_20ms"]',
      );

      const initialUnboundCount = Number((await unboundBadge.textContent())?.trim() || '0');
      const initialMainTaskCount = Number((await mainTaskBadge.textContent())?.trim() || '0');
      assert(
        initialUnboundCount === 1,
        `Expected 1 unbound event before binding, got ${initialUnboundCount}`,
      );

      await page.locator('[data-testid="event-bind-apply-btn"]').click();
      await page.locator('[role="dialog"]').waitFor({ state: 'hidden', timeout: 8000 });
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-testid="task-rail-unbound"] .sched-rail-badge')
            ?.textContent?.trim() === '0',
        { timeout: 5000 },
      );

      const mainTaskCountAfterBind = Number((await mainTaskBadge.textContent())?.trim() || '0');
      assert(
        mainTaskCountAfterBind === initialMainTaskCount + 1,
        `Expected Task_AppControl_10ms bound count to increase from ${initialMainTaskCount} to ${initialMainTaskCount + 1}, got ${mainTaskCountAfterBind}`,
      );
      // Confirm specific event is present in Task_AppControl_10ms and absent from Unbound bucket
      await page.locator('[data-testid="task-rail-Task_AppControl_10ms"]').click();
      await targetEventRow.waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid="task-rail-unbound"]').click();
      assert(
        (await targetEventRow.count()) === 0,
        'Expected Ev_DiagHealthMonitor_20ms to leave unbound list after binding',
      );

      // Ensure focus is outside inputs and press Ctrl+Z to undo binding
      await page.locator('[data-testid="scheduling-view"]').click({ position: { x: 10, y: 10 } });
      await page.keyboard.press('Control+z');
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-testid="task-rail-unbound"] .sched-rail-badge')
            ?.textContent?.trim() === '1',
        { timeout: 5000 },
      );

      const mainTaskCountAfterUndo = Number((await mainTaskBadge.textContent())?.trim() || '0');
      assert(
        mainTaskCountAfterUndo === initialMainTaskCount,
        `Expected Task_AppControl_10ms bound count to revert to ${initialMainTaskCount} after Ctrl+Z undo, got ${mainTaskCountAfterUndo}`,
      );
      // Confirm specific event returned to Unbound bucket and left Task_AppControl_10ms
      await page.locator('[data-testid="task-rail-unbound"]').click();
      await targetEventRow.waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid="task-rail-Task_AppControl_10ms"]').click();
      assert(
        (await targetEventRow.count()) === 0,
        'Expected Ev_DiagHealthMonitor_20ms to leave Task_AppControl_10ms bound list after Ctrl+Z undo',
      );

      return 'Instance B round-trip + 581->579->581px preserved + slots 0–3, 7–12 (0 hscroll) + bind & Ctrl+Z undo verified';
    },
  );
}

/**
 * Script C: Diagnostics add DID -> Testbench collapsed advanced panels + monitor above fold
 * + send 1 CAN + 1 UDS & verify replies -> Delivery Config-Only handoff preview
 * (Tree/List toggle, collapsed Git Diff, <VirtualCodeViewer> Ctrl+F search, 0 console errors).
 */
async function runScriptC(browser, baseUrl) {
  const diagProjection = buildDiagnosticsStressProjection();
  const runningTb = buildTestbenchSnapshot({ running: true });

  const sessionConfig = {
    capabilities: makeCapabilities({
      appearance: 'dark',
      language: 'zh-CN',
      hasWorkspace: true,
      deliveryMode: 'standalone-virtual-ecu',
    }),
    workspace: makeWorkspace({ name: 'DiagTestbenchDeliveryEcu' }),
    projection: diagProjection,
    integrationInspection: makeIntegrationInspection(),
    testbenchSnapshot: runningTb,
    savePreview: makeSavePreview(),
    generationPreview: makeGenerationPreview({ deliveryMode: 'config-only' }),
    pendingExternalOpen: {
      kind: 'project',
      paths: ['/workspace/ecu-projects/diag-tb/DiagTestbenchDeliveryEcu.autra'],
    },
    handlers: {
      ...buildDiagnosticsHandlers(),
      ...buildTestbenchHandlers(),
    },
  };

  return await withTrackedPage(
    browser,
    baseUrl,
    { viewport: { width: 1440, height: 900 }, sessionConfig },
    async (page) => {
      await page.waitForSelector('.tool-rail .nav-rail-item', { timeout: 10000 });

      // 1. Diagnostics -> Add 1 DID -> verify it appears
      await page.locator('.tool-rail .nav-rail-item').nth(2).click();
      await page.waitForSelector('[data-testid="diag-panel-did"]', { timeout: 8000 });
      const addDidBtn = page
        .locator('[data-testid="diag-add-did"], [data-testid="diag-panel-did"] button')
        .filter({ hasText: /新增|添加|Add|Create/i })
        .first();
      await addDidBtn.click();
      await page.waitForSelector('[data-testid="diag-create-form-did"]', { timeout: 8000 });
      await page.locator('[data-testid="diag-create-did-name"]').fill('DID_F195_SwVersion');
      await page.locator('[data-testid="diag-create-submit-btn"]').click();
      await page
        .locator('[data-testid="diag-create-form-did"]')
        .waitFor({ state: 'hidden', timeout: 8000 });
      const didPanelText =
        (await page.locator('[data-testid="diag-panel-did"]').textContent()) || '';
      assert(
        /F195/i.test(didPanelText),
        'Expected newly created DID 0xF195 to appear in Diagnostics DID panel',
      );
      // Save newly added DID so Virtual ECU testbench interaction & Delivery preview are fresh/enabled
      await page.keyboard.press('Control+s');
      await page.waitForTimeout(100);

      // 2. Testbench -> verify advanced panels collapsed by default + monitor above fold + send CAN & UDS
      await page.locator('[data-testid="nav-rail-testbench"]').click();
      await page.waitForSelector('[data-testid="tb-trace-list"]', { timeout: 8000 });

      const faultCollapsed = await page
        .locator('[data-testid="tb-fault-panel"]')
        .getAttribute('data-collapsed');
      const bridgeCollapsed = await page
        .locator('[data-testid="tb-bridge-replay-panel"]')
        .getAttribute('data-collapsed');
      assert(
        faultCollapsed === 'true',
        'Testbench Fault Injection advanced panel should be collapsed by default',
      );
      assert(
        bridgeCollapsed === 'true',
        'Testbench Bridge/Replay advanced panel should be collapsed by default',
      );

      const monitorTop = await page.evaluate(() => {
        const pane = document.querySelector('[data-testid="tb-trace-list"]')?.closest('.tb-pane');
        if (!pane) return 9999;
        return Math.round(pane.getBoundingClientRect().top);
      });
      assert(
        monitorTop < 900 * 0.72,
        `Testbench main monitor top (${monitorTop}px) must be above fold (< ${Math.round(900 * 0.72)}px)`,
      );

      const pins = page.locator('.tb-pin');
      const delta = page.locator('.tb-readings strong').last();
      await pins.nth(2).press('Enter');
      assert((await delta.textContent()) === '+100 ms', 'Pinned event must yield +100 ms');
      await page.locator('.tb-time').last().press('Space');
      assert((await delta.textContent()) === '-10 ms', 'Earlier event must yield -10 ms');
      await pins.nth(2).press('Space');
      assert((await delta.textContent()) === '—', 'Clearing the pin must remove the delta');

      const initialTraceRows = await page.locator('[data-testid="tb-trace-list"] tbody tr').count();
      await page.locator('[data-testid="tb-send-can-btn"]').click();
      await page.waitForTimeout(80);
      await page.locator('[data-testid="tb-uds-10-03"]').click();
      await page.waitForTimeout(80);
      const afterTraceRows = await page.locator('[data-testid="tb-trace-list"] tbody tr').count();
      assert(
        afterTraceRows >= initialTraceRows + 4,
        `Expected >= 4 new trace rows (CAN req+reply + UDS req+reply), got ${afterTraceRows - initialTraceRows}`,
      );

      // 3. Delivery -> Config-Only -> Handoff preview (Tree/List, collapsed Git Diff, VirtualCodeViewer Ctrl+F)
      const deliveryNav = page
        .locator('.tool-rail .nav-rail-item')
        .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
        .first();
      await deliveryNav.click();
      await page.waitForSelector('[data-testid="delivery-mode-config-only"]', { timeout: 8000 });
      await page.locator('[data-testid="delivery-mode-config-only"]').click();
      await page.waitForTimeout(80);
      const handoffCheckbox = page
        .locator('[data-testid="ecu-delivery"] input[type="checkbox"]')
        .first();
      if (await handoffCheckbox.isVisible().catch(() => false)) {
        await handoffCheckbox.check();
      }
      const previewBtn = page
        .locator('[data-testid="ecu-delivery"] button.primary-button')
        .filter({ hasText: /预览源码|Preview source/i })
        .first();
      await previewBtn.click();
      await page.waitForSelector('[data-testid="generation-preview-viewer"]', { timeout: 8000 });

      // Tree <-> List toggle: assert actual rendered DOM transitions between tree folders and flat list rows
      const viewer = page.locator('[data-testid="generation-preview-viewer"]');
      const initialFolderCount = await viewer.locator('.gen-tree-folder').count();
      const initialListCount = await viewer.locator('.gen-list-row').count();
      assert(
        initialFolderCount >= 1 && initialListCount === 0,
        `Expected initial Tree mode (>=1 .gen-tree-folder, 0 .gen-list-row), got folders=${initialFolderCount}, listRows=${initialListCount}`,
      );

      await page.locator('[data-testid="gen-view-list"]').click();
      await page.waitForSelector('[data-testid="generation-preview-viewer"] .gen-list-row', {
        timeout: 5000,
      });
      const listModeListCount = await viewer.locator('.gen-list-row').count();
      const listModeFolderCount = await viewer.locator('.gen-tree-folder').count();
      assert(
        (await page.locator('[data-testid="gen-view-list"]').getAttribute('aria-pressed')) ===
          'true' &&
          listModeListCount >= 1 &&
          listModeFolderCount === 0,
        `Expected List mode transition (>=1 .gen-list-row, 0 .gen-tree-folder), got listRows=${listModeListCount}, folders=${listModeFolderCount}`,
      );

      await page.locator('[data-testid="gen-view-tree"]').click();
      await page.waitForSelector('[data-testid="generation-preview-viewer"] .gen-tree-folder', {
        timeout: 5000,
      });
      const restoredFolderCount = await viewer.locator('.gen-tree-folder').count();
      const restoredListCount = await viewer.locator('.gen-list-row').count();
      assert(
        (await page.locator('[data-testid="gen-view-tree"]').getAttribute('aria-pressed')) ===
          'true' &&
          restoredFolderCount >= 1 &&
          restoredListCount === 0,
        `Expected Tree mode restoration (>=1 .gen-tree-folder, 0 .gen-list-row), got folders=${restoredFolderCount}, listRows=${restoredListCount}`,
      );

      // Collapsed Git Diff hunks visible
      await page.waitForSelector('[data-testid="gen-diff-view"]', { timeout: 5000 });
      const collapsedGapCount = await page.locator('[data-testid^="expand-gap-"]').count();
      assert(
        collapsedGapCount >= 1,
        `Expected collapsed Git Diff gap button, found ${collapsedGapCount}`,
      );

      // Switch to Source -> VirtualCodeViewer Ctrl+F search (strict keyboard shortcut assertion, no click fallback)
      await page.locator('[data-testid="gen-mode-source"]').click();
      await page.waitForSelector('[data-testid="virtual-code-viewer"]', { timeout: 5000 });
      const vcvViewport = page.locator('[data-testid="vcv-viewport"]');
      await vcvViewport.waitFor({ state: 'visible', timeout: 5000 });
      await vcvViewport.focus();
      await page.keyboard.press('Control+f');

      const searchInput = page.locator('[data-testid="vcv-search-input"]');
      await searchInput.waitFor({ state: 'visible', timeout: 5000 });
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('data-testid') === 'vcv-search-input',
        { timeout: 3000 },
      );
      await page.keyboard.type('AUTRA_MARKER');
      await page.waitForFunction(
        () =>
          /\d+\s*\/\s*\D*[1-9]\d*/.test(
            document.querySelector('[data-testid="vcv-search-count"]')?.textContent || '',
          ),
        { timeout: 5000 },
      );
      const countText =
        (await page.locator('[data-testid="vcv-search-count"]').textContent()) || '';
      const highlightedMatches = await page
        .locator('[data-testid="virtual-code-viewer"] mark.vcv-match')
        .count();
      assert(
        /\d+\s*\/\s*\D*[1-9]\d*/.test(countText) && highlightedMatches >= 1,
        `Expected VirtualCodeViewer Ctrl+F real match count > 0 and highlighted <mark.vcv-match>, got count="${countText}", marks=${highlightedMatches}`,
      );

      return 'Added DID 0xF195 + Testbench above-fold CAN/UDS replies + Config-Only preview Tree/List/Diff/VCV Ctrl+F';
    },
  );
}

/**
 * Runs all 3 Core User Task E2E Scripts concurrently on the shared Chromium instance.
 */
export async function runCoreTaskE2E(browser, baseUrl) {
  const startAll = Date.now();
  const defs = [
    {
      id: 'script-a-day0-fix-save-diff',
      title: 'Script A: Day-0 Demo ECU -> 4-Step Guide -> Problems Fix -> Ctrl+Shift+S Diff Save',
      run: () => runScriptA(browser, baseUrl),
    },
    {
      id: 'script-b-multi-swc-narrow-slot-undo',
      title:
        'Script B: Multi-SWC Instance B Round-Trip -> 581/579/581px -> Slots 0–3, 7–12 -> Undo',
      run: () => runScriptB(browser, baseUrl),
    },
    {
      id: 'script-c-diag-testbench-handoff-preview',
      title: 'Script C: Add DID -> Testbench CAN+UDS Replies -> Config-Only Preview & VCV Ctrl+F',
      run: () => runScriptC(browser, baseUrl),
    },
  ];

  const scripts = await Promise.all(
    defs.map(async (def) => {
      const t0 = Date.now();
      try {
        const summary = await def.run();
        return {
          id: def.id,
          title: def.title,
          passed: true,
          durationMs: Date.now() - t0,
          summary,
          error: null,
        };
      } catch (err) {
        return {
          id: def.id,
          title: def.title,
          passed: false,
          durationMs: Date.now() - t0,
          summary: null,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  const durationMs = Date.now() - startAll;
  const passedCount = scripts.filter((s) => s.passed).length;
  return {
    passed: passedCount === scripts.length,
    passedCount,
    total: scripts.length,
    durationMs,
    scripts,
  };
}
