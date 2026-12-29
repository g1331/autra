// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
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

describe('Issue #1281 · BUG-10: DBC onboarding non-blocking notices collapse while blockers stay visible', () => {
  test.each(['zh-CN', 'en'])(
    '%s: 38 non-blocking unsupportedItems collapse by default in Disclosure, expand on click/keyboard, and bound list scroll height',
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

      // Default collapsed: single summary row with 38 count + category breakdown; panel aria-hidden & inert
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

      // All 38 items are rendered inside the bounded scrollable list once expanded via click
      fireEvent.click(trigger);
      expect(disclosure.getAttribute('data-open')).toBe('true');
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(collapsible.getAttribute('aria-hidden')).toBeNull();
      expect(collapsible.hasAttribute('inert')).toBe(false);
      const list = view.getByTestId('dbc-unsupported-list');
      expect(list.querySelectorAll('li')).toHaveLength(38);
      expect(list.textContent).toContain('BMS_Sig_1');
      expect(list.textContent).toContain('BMS_Sig_29');
      expect(list.textContent).toContain('VCU_ExtendedFleetModeCtrl_05');

      // Clicking again collapses back cleanly (native button also handles Enter/Space keyboard activation)
      fireEvent.click(trigger);
      expect(disclosure.getAttribute('data-open')).toBe('false');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.tagName).toBe('BUTTON');
    },
  );

  test('blocking conflicts NEVER collapse into default-closed Disclosure even when >5 blockers exist alongside 38 warnings', () => {
    previewLanguage('zh-CN');
    const blockingConflicts = Array.from({ length: 7 }, (_, idx) => ({
      severity: 'error',
      code: 'duplicateCanId',
      channel: 'vehicle_bms_24frames',
      messageName: `BMS_Dup_${idx + 1}`,
      signalName: null,
      message: {
        key: 'backend.dbc.finding.duplicate_can_id',
        params: {
          channel: 'vehicle_bms_24frames',
          message: `BMS_Dup_${idx + 1}`,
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
    expect(blockerAlert.getAttribute('role')).toBe('alert');
    expect(blockerAlert.closest('[inert], [aria-hidden="true"]')).toBeNull();
    expect(blockerAlert.closest('.disclosure')).toBeNull();
    expect(view.getByTestId('dbc-blocking-conflicts-list').querySelectorAll('li')).toHaveLength(7);
    expect(blockerAlert.textContent).toContain('BMS_Dup_1');
    expect(blockerAlert.textContent).toContain('BMS_Dup_7');

    // Non-blocking 38 warnings stay collapsed independently
    expect(view.getByTestId('dbc-unsupported-disclosure').getAttribute('data-open')).toBe('false');
  });

  test('SourceEntry.css bounds expanded finding list to <=180px scroll box and obeys G2 zero left-accent-stripe rule', () => {
    const css = readFileSync('src/features/project/SourceEntry.css', 'utf8');
    expect(css).toMatch(/\.dbc-findings-list\s*\{[^}]*max-height:\s*180px;/);
    expect(css).toMatch(/\.dbc-findings-list\s*\{[^}]*overflow-y:\s*auto;/);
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

describe('Issue #1281 · BUG-14: Read-only directory picker affordance and CJK-ASCII DBC precheck spacing', () => {
  test.each(['dbc', 'empty'])(
    '%s mode: read-only project directory input shows placeholder, triggers chooseDirectory on click/Enter/Space without swallowing input, and avoids double-firing on browse button',
    (sourceMode) => {
      previewLanguage('zh-CN');
      const chooseDirectory = vi.fn();
      const setProjectDirectory = vi.fn();
      const controller = withCommands(
        mockController({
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
        }),
      );

      const view = render(React.createElement(SourceEntry, { controller, logo: '/logo.png' }));
      const dirInput = view.getByLabelText(translate('editor.source.directory'));
      expect(dirInput.readOnly).toBe(true);
      expect(dirInput.classList.contains('path-picker-readonly')).toBe(true);
      expect(dirInput.getAttribute('placeholder')).toBe('请点击选择新工程目录');

      // Clicking the read-only input opens the directory picker directly
      fireEvent.click(dirInput);
      expect(chooseDirectory).toHaveBeenCalledTimes(1);

      // Pressing Enter and Space on focused read-only input opens the directory picker directly
      fireEvent.keyDown(dirInput, { key: 'Enter' });
      expect(chooseDirectory).toHaveBeenCalledTimes(2);
      fireEvent.keyDown(dirInput, { key: ' ' });
      expect(chooseDirectory).toHaveBeenCalledTimes(3);

      // Unrelated keys do not trigger picker
      fireEvent.keyDown(dirInput, { key: 'Tab' });
      expect(chooseDirectory).toHaveBeenCalledTimes(3);

      // Clicking the adjacent Browse button triggers picker exactly once (no double call)
      const browseBtn = within(dirInput.parentElement).getByRole('button', {
        name: translate('action.browse'),
      });
      fireEvent.click(browseBtn);
      expect(chooseDirectory).toHaveBeenCalledTimes(4);

      // When disabled (non-native or busy), neither click nor Enter/Space invokes chooseDirectory
      view.rerender(
        React.createElement(SourceEntry, {
          controller: { ...controller, native: false },
          logo: '/logo.png',
        }),
      );
      expect(dirInput.getAttribute('data-picker-disabled')).toBe('true');
      fireEvent.click(dirInput);
      fireEvent.keyDown(dirInput, { key: 'Enter' });
      fireEvent.keyDown(dirInput, { key: ' ' });
      expect(chooseDirectory).toHaveBeenCalledTimes(4);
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

    // Chinese operation failure spacing: ASCII-ending activity labels get trailing space before 失败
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

    // CJK-ending labels stay compact without spurious space
    expect(
      localize(
        composedMessage('controller.operation.failed', {
          label: message('activity.build'),
          error: '超时',
        }),
      ),
    ).toBe('构建失败：超时');

    // English remains grammatical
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
      // 1. In-tab SourceEntry (workspace open)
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

      // 2. Welcome SourceEntry (no workspace)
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
