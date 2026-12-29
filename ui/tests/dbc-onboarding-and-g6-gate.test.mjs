// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { composedMessage, localize, message, previewLanguage, translate } from '../src/i18n';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { STANDING_COPY_KEYS, findUntaggedStandingCopyInTsx } from './copy-guardrails.mjs';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

function makeBms38UnsupportedItems() {
  const scaling = Array.from({ length: 29 }, (_, idx) => ({
    severity: 'warning',
    code: 'linearScalingMetadataOnly',
    channel: 'vehicle_bms_24frames',
    messageName: `BMS_Msg_${idx + 1}`,
    signalName: `BMS_Sig_${idx + 1}`,
    message: {
      key: 'backend.dbc.finding.linear_scaling_metadata_only',
      params: {
        message: `BMS_Msg_${idx + 1}`,
        signal: `BMS_Sig_${idx + 1}`,
        factor: '0.1',
        offset: '0',
      },
    },
  }));
  const timing = Array.from({ length: 7 }, (_, idx) => ({
    severity: 'warning',
    code: 'mixedTxCycleTime',
    channel: 'vehicle_bms_24frames',
    messageName: `BMS_Tx_${idx + 1}`,
    signalName: null,
    message: {
      key: 'backend.dbc.finding.mixed_tx_cycle_time',
      params: { message: `BMS_Tx_${idx + 1}`, declared_ms: 50, effective_ms: 10 },
    },
  }));
  const other = [
    {
      severity: 'warning',
      code: 'mixedRxFrameTimeout',
      channel: 'vehicle_bms_24frames',
      messageName: 'VCU_HighVoltagePowerRequest_02',
      signalName: 'VCU_HvPowerOnReq',
      message: {
        key: 'backend.dbc.finding.mixed_rx_frame_timeout',
        params: {
          message: 'VCU_HighVoltagePowerRequest_02',
          signal: 'VCU_HvPowerOnReq',
          declared_ms: 250,
          effective_ms: 100,
        },
      },
    },
    {
      severity: 'info',
      code: 'multipleTransmitters',
      channel: 'vehicle_bms_24frames',
      messageName: 'VCU_ExtendedFleetModeCtrl_05',
      signalName: null,
      message: {
        key: 'backend.dbc.finding.multiple_transmitters',
        params: { message: 'VCU_ExtendedFleetModeCtrl_05', transmitters: 'CGW' },
      },
    },
  ];
  return [...scaling, ...timing, ...other];
}

function makeBmsInspection(overrides = {}) {
  return {
    nodes: ['BMS', 'VCU', 'MCU', 'DCDC', 'CGW'],
    selectedEcuNode: 'BMS',
    ecuTxPeriodMs: 10,
    channels: [
      {
        channelName: 'vehicle_bms_24frames',
        sourceId: 'dbc:channel:vehicle_bms_24frames',
        fileName: 'vehicle-bms-24frames.dbc',
        detectedEncoding: 'utf-8',
        nominalBitrate: 500000,
        fdEnabled: false,
        dataBitrate: null,
        nodes: ['BMS', 'VCU', 'MCU', 'DCDC', 'CGW'],
        totalMessages: 24,
        rxMessages: 11,
        txMessages: 9,
        rxSignals: 32,
        txSignals: 48,
        messages: [],
      },
    ],
    totalMessages: 24,
    totalSignals: 104,
    importedSignalCount: 80,
    skippedSignalCount: 0,
    rxMessages: 11,
    txMessages: 9,
    rxSignals: 32,
    txSignals: 48,
    unsupportedItems: makeBms38UnsupportedItems(),
    conflicts: [],
    canImport: true,
    ...overrides,
  };
}

function getTabbableElements(root) {
  return [
    ...root.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]',
    ),
  ].filter((el) => {
    if (el.closest('[inert], [aria-hidden="true"]')) return false;
    const raw = el.getAttribute('tabindex');
    if (raw !== null && Number.parseInt(raw, 10) < 0) return false;
    return true;
  });
}

describe('Issue #1281 · BUG-10 & R2 P1: DBC onboarding notices collapse, blockers stay visible, and scroll regions obey W3C ACT 0ssw9k', () => {
  test.each(['zh-CN', 'en'])(
    '%s: 38 non-blocking unsupportedItems collapse by default, stay out of Tab order until expanded, and expose keyboard-focusable scroll region when expanded',
    (language) => {
      previewLanguage(language);
      const controller = withCommands(
        mockController({
          workspace: null,
          source: 'dbc',
          dbcChannels: [
            { channelName: 'vehicle_bms_24frames', path: '/inputs/vehicle-bms-24frames.dbc' },
          ],
          dbcEcuNode: 'BMS',
          dbcInspection: makeBmsInspection(),
        }),
      );

      const view = render(React.createElement(SourceEntry, { controller, logo: '/logo.png' }));
      const disclosure = view.getByTestId('dbc-unsupported-disclosure');
      const trigger = within(disclosure).getByRole('button');
      const collapsible = disclosure.querySelector('.collapsible-grid');
      const scrollRegion = view.getByTestId('dbc-unsupported-scroll');
      const nameInput = view.getByLabelText(translate('editor.source.name'));

      // Default collapsed: single summary row; scroll container excluded from Tab order
      expect(disclosure.getAttribute('data-open')).toBe('false');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.textContent).toContain('38');
      expect(trigger.textContent).toContain(
        language === 'zh-CN' ? 'DBC 提示与未支持项（38）' : 'DBC notices & unsupported items (38)',
      );
      expect(trigger.textContent).toContain(language === 'zh-CN' ? '换算 29' : 'Scaling 29');
      expect(trigger.textContent).toContain(language === 'zh-CN' ? '时序 8' : 'Timing 8');
      expect(trigger.textContent).toContain(language === 'zh-CN' ? '其他 1' : 'Other 1');
      expect(collapsible.getAttribute('data-open')).toBe('false');
      expect(collapsible.getAttribute('aria-hidden')).toBe('true');
      expect(collapsible.hasAttribute('inert')).toBe(true);
      expect(scrollRegion.getAttribute('tabindex')).toBe('-1');
      expect(getTabbableElements(view.container)).not.toContain(scrollRegion);

      // Expand -> scroll region enters Tab order right between Disclosure trigger and Project name
      fireEvent.click(trigger);
      expect(disclosure.getAttribute('data-open')).toBe('true');
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(collapsible.getAttribute('aria-hidden')).toBeNull();
      expect(collapsible.hasAttribute('inert')).toBe(false);
      expect(scrollRegion.getAttribute('role')).toBe('region');
      expect(scrollRegion.getAttribute('tabindex')).toBe('0');
      expect(scrollRegion.getAttribute('aria-label')).toBe(
        translate('editor.dbc.unsupportedHeading', { count: 38 }),
      );

      const tabbablesExpanded = getTabbableElements(view.container);
      const triggerIdx = tabbablesExpanded.indexOf(trigger);
      const scrollIdx = tabbablesExpanded.indexOf(scrollRegion);
      const nameIdx = tabbablesExpanded.indexOf(nameInput);
      expect(triggerIdx).toBeGreaterThan(-1);
      expect(scrollIdx).toBe(triggerIdx + 1);
      expect(nameIdx).toBe(scrollIdx + 1);

      // Focus scroll region directly and verify all 38 items are accessible up to the final item
      scrollRegion.focus();
      expect(document.activeElement).toBe(scrollRegion);
      const list = view.getByTestId('dbc-unsupported-list');
      expect(list.querySelectorAll('li')).toHaveLength(38);
      expect(list.querySelector('li:last-child')?.textContent).toContain(
        'VCU_ExtendedFleetModeCtrl_05',
      );

      // Collapse again -> scroll region leaves Tab order
      fireEvent.click(trigger);
      expect(disclosure.getAttribute('data-open')).toBe('false');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(scrollRegion.getAttribute('tabindex')).toBe('-1');
      expect(getTabbableElements(view.container)).not.toContain(scrollRegion);
    },
  );

  test('blocking conflicts NEVER collapse and expose a keyboard-focusable scroll region between ECU select and disclosure trigger', () => {
    previewLanguage('zh-CN');
    const blockingConflicts = Array.from({ length: 12 }, (_, idx) => ({
      severity: 'error',
      code: 'duplicateCanId',
      channel: 'vehicle_bms_24frames',
      messageName: `BMS_LongDiagnosticConflictMessage_${idx + 1}`,
      signalName: null,
      message: {
        key: 'backend.dbc.finding.duplicate_can_id',
        params: {
          channel: 'vehicle_bms_24frames',
          message: `BMS_LongDiagnosticConflictMessage_${idx + 1}`,
          id: `0x${(0x200 + idx).toString(16).toUpperCase()}`,
        },
      },
    }));
    const controller = withCommands(
      mockController({
        workspace: null,
        source: 'dbc',
        dbcChannels: [
          { channelName: 'vehicle_bms_24frames', path: '/inputs/vehicle-bms-24frames.dbc' },
        ],
        dbcEcuNode: 'BMS',
        dbcInspection: makeBmsInspection({
          conflicts: blockingConflicts,
          canImport: false,
        }),
      }),
    );

    const view = render(React.createElement(SourceEntry, { controller, logo: '/logo.png' }));
    const blockerAlert = view.getByTestId('dbc-blocking-conflicts');
    const conflictScroll = view.getByTestId('dbc-blocking-conflicts-scroll');
    const advisoryTrigger = within(view.getByTestId('dbc-unsupported-disclosure')).getByRole(
      'button',
    );
    const ecuCombobox = view.container.querySelector('[data-select-name="dbcEcuNode"]');

    expect(blockerAlert.getAttribute('role')).toBe('alert');
    expect(blockerAlert.closest('[inert], [aria-hidden="true"]')).toBeNull();
    expect(blockerAlert.closest('.disclosure')).toBeNull();
    expect(conflictScroll.getAttribute('role')).toBe('region');
    expect(conflictScroll.getAttribute('tabindex')).toBe('0');
    expect(conflictScroll.getAttribute('aria-label')).toBe(
      translate('editor.dbc.conflictsHeading', { count: 12 }),
    );
    expect(view.getByTestId('dbc-blocking-conflicts-list').querySelectorAll('li')).toHaveLength(12);
    expect(
      view.getByTestId('dbc-blocking-conflicts-list').querySelector('li:last-child')?.textContent,
    ).toContain('BMS_LongDiagnosticConflictMessage_12');

    // Tab order passes ECU selector -> blocking conflicts scroll region -> collapsed advisory trigger
    const tabbables = getTabbableElements(view.container);
    const ecuIdx = tabbables.indexOf(ecuCombobox);
    const conflictIdx = tabbables.indexOf(conflictScroll);
    const advisoryIdx = tabbables.indexOf(advisoryTrigger);
    expect(ecuIdx).toBeGreaterThan(-1);
    expect(conflictIdx).toBe(ecuIdx + 1);
    expect(advisoryIdx).toBe(conflictIdx + 1);
    conflictScroll.focus();
    expect(document.activeElement).toBe(conflictScroll);

    // Non-blocking 38 warnings stay collapsed independently
    expect(view.getByTestId('dbc-unsupported-disclosure').getAttribute('data-open')).toBe('false');
  });

  test('SourceEntry.css bounds .dbc-findings-scroll to 180px with visible focus ring and obeys G2 zero left-accent-stripe rule', () => {
    const css = readFileSync('src/features/project/SourceEntry.css', 'utf8');
    expect(css).toMatch(/\.dbc-findings-scroll\s*\{[^}]*max-height:\s*180px;/);
    expect(css).toMatch(/\.dbc-findings-scroll\s*\{[^}]*overflow-y:\s*auto;/);
    expect(css).toMatch(
      /\.dbc-findings-scroll:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring-width\)\s+solid\s+var\(--focus\);/,
    );
    expect(css).toMatch(
      /\.path-picker\s*>\s*input\.path-picker-readonly\s*\{[^}]*background:\s*var\(--raised\);/,
    );
    expect(css).toMatch(
      /\.path-picker\s*>\s*input\.path-picker-readonly\s*\{[^}]*caret-color:\s*transparent;/,
    );
    expect(css).not.toMatch(/border-left(?:-width)?\s*:\s*[2-9]\d*px/);
    expect(css).not.toMatch(/box-shadow\s*:[^;]*inset\s+[2-9]\d*px\s+0/);
  });
});

describe('Issue #1281 · R2 P2-1 & P2-4: Empty ECU nodes diagnostic and accurate precheck vs ready hint copy', () => {
  test.each(['zh-CN', 'en'])(
    '%s: empty nodes with only collapsed warnings shows always-visible diagnostic outside Disclosure and reuses it as preview disabledReason',
    (language) => {
      previewLanguage(language);
      const controller = withCommands(
        mockController({
          workspace: null,
          source: 'dbc',
          dbcChannels: [{ channelName: 'placeholder_only', path: '/inputs/placeholder_only.dbc' }],
          dbcEcuNode: '',
          projectName: 'PlaceholderEcu',
          projectDirectory: '/work/PlaceholderEcu',
          dbcInspection: makeBmsInspection({
            nodes: [],
            selectedEcuNode: null,
            rxMessages: 0,
            txMessages: 0,
            rxSignals: 0,
            txSignals: 0,
            conflicts: [],
            unsupportedItems: [
              {
                severity: 'warning',
                code: 'emptyMessage',
                channel: 'placeholder_only',
                messageName: 'VectorPlaceholderMsg',
                signalName: null,
                message: {
                  key: 'backend.dbc.finding.empty_message',
                  params: { message: 'VectorPlaceholderMsg' },
                },
              },
            ],
            canImport: false,
          }),
        }),
      );

      const view = render(React.createElement(SourceEntry, { controller, logo: '/logo.png' }));
      const diag = view.getByTestId('dbc-no-nodes-diagnostic');
      expect(diag.getAttribute('role')).toBe('alert');
      expect(diag.closest('.disclosure')).toBeNull();
      expect(diag.closest('[inert], [aria-hidden="true"]')).toBeNull();
      expect(diag.textContent).toBe(translate('editor.dbc.noEcuNodesDiagnostic'));

      // Warning remains collapsed while empty-node blocker stays explicitly visible
      expect(view.getByTestId('dbc-unsupported-disclosure').getAttribute('data-open')).toBe(
        'false',
      );

      // ECU dropdown shows accurate empty-nodes label instead of asking to pick an unavailable ECU
      const ecuSelect = view.container.querySelector('[data-select-name="dbcEcuNode"]');
      expect(ecuSelect?.textContent).toContain(translate('editor.dbc.noEcuNodesOption'));

      // Preview button disabled reason reuses the empty-nodes diagnostic
      const previewBtn = view.getByRole('button', {
        name: translate('editor.source.previewFiles'),
      });
      expect(previewBtn.disabled).toBe(true);
      const reasonId = previewBtn.getAttribute('aria-describedby');
      expect(reasonId).toBeTruthy();
      expect(document.getElementById(reasonId)?.textContent).toBe(
        translate('editor.dbc.noEcuNodesDiagnostic'),
      );
    },
  );

  test('non-empty unselected ECU nodes does NOT show empty-nodes diagnostic and keeps requireInputs disabledReason', () => {
    previewLanguage('zh-CN');
    const controller = withCommands(
      mockController({
        workspace: null,
        source: 'dbc',
        dbcChannels: [{ channelName: 'vehicle_bms', path: '/inputs/vehicle_bms.dbc' }],
        dbcEcuNode: '',
        dbcInspection: makeBmsInspection({
          nodes: ['BMS', 'VCU'],
          selectedEcuNode: null,
          unsupportedItems: [],
          conflicts: [],
          canImport: false,
        }),
      }),
    );

    const view = render(React.createElement(SourceEntry, { controller, logo: '/logo.png' }));
    expect(view.queryByTestId('dbc-no-nodes-diagnostic')).toBeNull();
    const ecuSelect = view.container.querySelector('[data-select-name="dbcEcuNode"]');
    expect(ecuSelect?.textContent).toContain(translate('editor.dbc.selectEcuNode'));

    const previewBtn = view.getByRole('button', { name: translate('editor.source.previewFiles') });
    expect(previewBtn.disabled).toBe(true);
    const reasonId = previewBtn.getAttribute('aria-describedby');
    expect(document.getElementById(reasonId)?.textContent).toBe(
      translate('workflow.dbc.requireInputs'),
    );
  });

  test.each(['zh-CN', 'en'])(
    '%s: shows DBC precheck passed when name/dir is missing (Preview disabled), and switches to Ready to preview only when Preview is enabled',
    (language) => {
      previewLanguage(language);
      const base = mockController({
        workspace: null,
        source: 'dbc',
        dbcChannels: [
          { channelName: 'vehicle_bms_24frames', path: '/inputs/vehicle-bms-24frames.dbc' },
        ],
        dbcEcuNode: 'BMS',
        projectName: '',
        projectDirectory: '',
        dbcInspection: makeBmsInspection({ canImport: true }),
      });

      const view = render(
        React.createElement(SourceEntry, { controller: withCommands(base), logo: '/logo.png' }),
      );
      const previewBtn = view.getByRole('button', {
        name: translate('editor.source.previewFiles'),
      });
      expect(previewBtn.disabled).toBe(true);
      expect(view.container.textContent).toContain(translate('editor.dbc.precheckPassedHint'));
      expect(view.container.textContent).not.toContain(translate('editor.dbc.readyHint'));
      expect(
        view.container.querySelector('[data-copy-key="editor.dbc.precheckPassedHint"]'),
      ).not.toBeNull();

      // Filling both project name and directory enables Preview and transitions hint to readyHint
      view.rerender(
        React.createElement(SourceEntry, {
          controller: withCommands({
            ...base,
            projectName: 'BmsEcuProject',
            projectDirectory: '/work/BmsEcuProject',
          }),
          logo: '/logo.png',
        }),
      );
      const enabledPreviewBtn = view.getByRole('button', {
        name: translate('editor.source.previewFiles'),
      });
      expect(enabledPreviewBtn.disabled).toBe(false);
      expect(view.container.textContent).toContain(translate('editor.dbc.readyHint'));
      expect(view.container.textContent).not.toContain(translate('editor.dbc.precheckPassedHint'));
      expect(view.container.querySelector('[data-copy-key="editor.dbc.readyHint"]')).not.toBeNull();
    },
  );
});

describe('Issue #1281 · BUG-14 & R2 P2-3: Read-only directory picker re-entrancy guard, disabled semantics, and CJK-ASCII spacing', () => {
  test.each(['dbc', 'empty'])(
    '%s mode: read-only project directory input shows placeholder, triggers chooseDirectory on click/Enter/Space, blocks repeat & concurrent re-entry with deferred Promise, and exposes disabled aria-disabled + reason',
    async (sourceMode) => {
      previewLanguage('zh-CN');
      let resolvePick;
      let rejectPick;
      const chooseDirectory = vi.fn().mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            resolvePick = resolve;
            rejectPick = reject;
          }),
      );
      const setProjectDirectory = vi.fn();
      const baseController = mockController({
        workspace: null,
        source: sourceMode,
        native: true,
        busy: null,
        projectDirectory: '',
        capabilities: mockCapabilities({
          language: 'zh-CN',
          dialogDirectories: { project: null, dbc: null, arxml: null },
        }),
        chooseDirectory,
        setProjectDirectory,
      });

      const view = render(
        React.createElement(SourceEntry, {
          controller: withCommands(baseController),
          logo: '/logo.png',
        }),
      );
      const dirInput = view.getByLabelText(translate('editor.source.directory'));
      const getBrowseBtn = () =>
        within(dirInput.parentElement).getByRole('button', {
          name: translate('action.browse'),
        });
      expect(dirInput.readOnly).toBe(true);
      expect(dirInput.classList.contains('path-picker-readonly')).toBe(true);
      expect(dirInput.getAttribute('placeholder')).toBe('请点击选择新工程目录');
      expect(dirInput.getAttribute('aria-disabled')).toBeNull();

      // 1. Key-repeat Enter alone is ignored before any call
      fireEvent.keyDown(dirInput, { key: 'Enter', repeat: true });
      expect(chooseDirectory).toHaveBeenCalledTimes(0);

      // 2. First Enter starts deferred pick -> repeated Enter, Space, input click & Browse click are ALL blocked while in-flight
      fireEvent.keyDown(dirInput, { key: 'Enter', repeat: false });
      expect(chooseDirectory).toHaveBeenCalledTimes(1);
      expect(dirInput.getAttribute('aria-disabled')).toBe('true');
      const pickingDescId = dirInput.getAttribute('aria-describedby');
      expect(pickingDescId).toBeTruthy();
      expect(document.getElementById(pickingDescId)?.textContent).toBe(
        translate('workflow.dialog.chooseDirectory'),
      );
      expect(getBrowseBtn().disabled).toBe(true);

      fireEvent.keyDown(dirInput, { key: 'Enter', repeat: true });
      fireEvent.keyDown(dirInput, { key: 'Enter', repeat: false });
      fireEvent.keyDown(dirInput, { key: ' ', repeat: false });
      fireEvent.click(dirInput);
      fireEvent.click(getBrowseBtn());
      expect(chooseDirectory).toHaveBeenCalledTimes(1);

      // 3. Resolving/canceling unlocks picker for the next invocation
      await act(async () => {
        resolvePick?.();
        await Promise.resolve();
      });
      expect(dirInput.getAttribute('aria-disabled')).toBeNull();
      expect(getBrowseBtn().disabled).toBe(false);

      fireEvent.click(getBrowseBtn());
      expect(chooseDirectory).toHaveBeenCalledTimes(2);

      // 4. Rejecting the picker Promise also cleanly releases lock in finally
      await act(async () => {
        rejectPick?.(new Error('dialog cancelled'));
        await Promise.resolve();
      });
      expect(dirInput.getAttribute('aria-disabled')).toBeNull();
      fireEvent.keyDown(dirInput, { key: ' ', repeat: false });
      expect(chooseDirectory).toHaveBeenCalledTimes(3);
      await act(async () => {
        resolvePick?.();
        await Promise.resolve();
      });

      // 5. Disabled state (non-native / busy): sets aria-disabled + aria-describedby, removes misleading "click to choose" prompt, and keeps selected path readable
      view.rerender(
        React.createElement(SourceEntry, {
          controller: withCommands({
            ...baseController,
            native: false,
            projectDirectory: '/work/existing-ecu',
          }),
          logo: '/logo.png',
        }),
      );
      expect(dirInput.getAttribute('aria-disabled')).toBe('true');
      expect(dirInput.getAttribute('data-picker-disabled')).toBe('true');
      const disabledReasonId = dirInput.getAttribute('aria-describedby');
      expect(disabledReasonId).toBeTruthy();
      expect(document.getElementById(disabledReasonId)?.textContent).toBe(
        translate('controller.error.desktopRequired'),
      );
      expect(dirInput.value).toBe('/work/existing-ecu');
      expect(dirInput.getAttribute('placeholder')).not.toBe('请点击选择新工程目录');
      fireEvent.click(dirInput);
      fireEvent.keyDown(dirInput, { key: 'Enter' });
      fireEvent.keyDown(dirInput, { key: ' ' });
      expect(chooseDirectory).toHaveBeenCalledTimes(3);
    },
  );

  test('en placeholder renders cleanly and Chinese DBC precheck failure messages include CJK-ASCII spacing', () => {
    previewLanguage('en');
    const controller = withCommands(
      mockController({
        workspace: null,
        source: 'dbc',
        projectDirectory: '',
      }),
    );
    const view = render(React.createElement(SourceEntry, { controller, logo: '/logo.png' }));
    expect(
      view.getByLabelText(translate('editor.source.directory')).getAttribute('placeholder'),
    ).toBe('Click to choose project directory');
    cleanup();

    previewLanguage('zh-CN');
    expect(
      localize(
        composedMessage('controller.operation.failed', {
          label: message('activity.inspectDbc'),
          error: '文件格式无效',
        }),
      ),
    ).toBe('预检 DBC 失败：文件格式无效');
    expect(
      localize(
        composedMessage('controller.operation.failedLabel', {
          label: message('activity.inspectDbc'),
        }),
      ),
    ).toBe('预检 DBC 失败');
    expect(
      localize(
        composedMessage('controller.operation.failed', {
          label: message('activity.exportDbc'),
          error: '拒绝访问',
        }),
      ),
    ).toBe('导出 DBC 失败：拒绝访问');

    expect(
      localize(
        composedMessage('controller.operation.failed', {
          label: message('activity.build'),
          error: '超时',
        }),
      ),
    ).toBe('构建失败：超时');

    previewLanguage('en');
    expect(
      localize(
        composedMessage('controller.operation.failed', {
          label: message('activity.inspectDbc'),
          error: 'invalid syntax',
        }),
      ),
    ).toBe('Inspecting DBC failed: invalid syntax');
  });
});

describe('Issue #1281 · Gate G6: SourceEntry standing copy tagging and negative counterexamples', () => {
  test.each(['zh-CN', 'en'])(
    '%s: in-tab SourceEntry retained note and welcome hero subtitle carry standing role and registered keys',
    (language) => {
      previewLanguage(language);
      const inTabView = render(
        React.createElement(SourceEntry, {
          controller: withCommands(
            mockController({
              workspace: mockWorkspace({ name: 'BmsEcu' }),
              source: 'empty',
            }),
          ),
          logo: '/logo.png',
        }),
      );
      const retained = inTabView.container.querySelector('.start-page > header > p');
      expect(retained).not.toBeNull();
      expect(retained.getAttribute('data-copy-role')).toBe('standing');
      expect(retained.getAttribute('data-copy-key')).toBe('editor.source.retained');
      expect(STANDING_COPY_KEYS).toContain('editor.source.retained');
      cleanup();

      const welcomeView = render(
        React.createElement(SourceEntry, {
          controller: withCommands(
            mockController({
              workspace: null,
              source: 'dbc',
              dbcInspection: makeBmsInspection(),
            }),
          ),
          logo: '/logo.png',
        }),
      );
      const heroSub = welcomeView.container.querySelector('.welcome-hero p');
      expect(heroSub).not.toBeNull();
      expect(heroSub.getAttribute('data-copy-role')).toBe('standing');
      expect(heroSub.getAttribute('data-copy-key')).toBe('editor.source.subtitle');
    },
  );

  test('G6 static gate rejects missing data-copy-role on SourceEntry standing copy', () => {
    const src = readFileSync('src/features/project/SourceEntry.tsx', 'utf8');
    expect(findUntaggedStandingCopyInTsx(src, 'SourceEntry.tsx')).toEqual([]);

    const tampered = src.replace(
      '<p data-copy-role="standing" data-copy-key="editor.source.retained">',
      '<p>',
    );
    expect(tampered).not.toBe(src);
    const violations = findUntaggedStandingCopyInTsx(tampered, 'SourceEntry.tsx');
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      key: 'editor.source.retained',
      tag: 'p',
      missing: ['data-copy-role="standing"', 'data-copy-key="editor.source.retained"'],
    });
  });
});
