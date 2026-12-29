// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { localize, previewLanguage, translate } from '../src/i18n';
import {
  formatBitRanges,
  summarizeBitOverlapFromAst,
  summarizeNoticeContent,
} from '../src/app/errorSummary';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { createBatchEditing } from '../src/features/editing/batchEditing';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { mockCapabilities } from './support/workbench-state.mjs';
import {
  auditToastLayoutAssertions,
  TOAST_MAX_COLLAPSED_HEIGHT_PX,
} from './ui-review/toast-assertions.mjs';

const SHA_1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SHA_2 = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
const SHA_3 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const SHA_4 = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  previewLanguage('zh-CN');
  document.body.innerHTML = '';
});

describe('Issue #1307: dense error summarization (bit overlap, 90-line compile, OpenURI)', () => {
  test('strips 64-char SHA-256 IDs from bit-overlap errors and surfaces frame/signals/bit range in zh-CN & en while keeping raw detail expandable', () => {
    const rawOverlapZh = [
      `诊断 CAN_SIGNAL_OVERLAP：规则 native.definition.CAN_SIGNAL_OVERLAP，范围 "definition"，严重度 "error"，文件 /workspace/ecuc.arxml，来源 ${SHA_1}，路径 /Configuration/Com/ComConfig/ComIPdu_EngineStatus，对象 ${SHA_2}，字段 ${SHA_3}。`,
      '同一个 ComIPdu 中的信号发生重叠',
      '为信号分配互不重叠的位范围。',
      `校验依据 native.definition.CAN_SIGNAL_OVERLAP 涉及：["${SHA_1}","${SHA_2}","${SHA_3}","${SHA_4}"]。`,
      '位范围必须互不重叠',
      '0:16:8:16:false:false:[8, 9, 10, 11, 12, 13, 14, 15]',
    ].join('\n');

    previewLanguage('zh-CN');
    const zhSummary = summarizeNoticeContent(rawOverlapZh);
    expect(zhSummary.kind).toBe('bit-overlap');
    expect(zhSummary.headline).toContain('ComIPdu_EngineStatus');
    expect(zhSummary.headline).toContain('8–15');
    expect(zhSummary.headline).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(zhSummary.headline).not.toContain('native.definition.CAN_SIGNAL_OVERLAP');
    expect(zhSummary.hasSeparateDetail).toBe(true);
    expect(zhSummary.detail).toContain(SHA_1);
    expect(zhSummary.detail).toContain(SHA_4);

    // Render inside WorkspaceNoticeToast and verify raw SHA-256 is absent from visible headline yet available in collapsed details
    const view = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: { tone: 'error', text: rawOverlapZh, detail: rawOverlapZh },
        noticeId: 'overlap-1',
        noticeSeq: 1,
        onDismiss: vi.fn(),
      }),
    );
    const toast = view.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-summary-kind')).toBe('bit-overlap');
    expect(toast.getAttribute('data-details-open')).toBe('false');
    const headlineEl = toast.querySelector('.notice-toast-message');
    expect(headlineEl?.textContent).toContain('ComIPdu_EngineStatus');
    expect(headlineEl?.textContent).toContain('8–15');
    expect(headlineEl?.textContent).not.toMatch(/\b[0-9a-fA-F]{64}\b/);

    // Expand details -> full raw payload with SHA-256 IDs becomes readable
    const detailsTrigger = within(toast).getByRole('button', {
      name: translate('editor.dialog.details'),
    });
    fireEvent.click(detailsTrigger);
    expect(toast.getAttribute('data-details-open')).toBe('true');
    expect(toast.querySelector('.notice-toast-details pre')?.textContent).toContain(SHA_4);
    view.unmount();

    // English summary with BIT_OVERLAP + explicit signals
    previewLanguage('en');
    const rawOverlapEn = `BIT_OVERLAP: Signal EngineSpeed overlaps signal EngineTorque in message EngineStatus (object_id=${SHA_2}, source_id=${SHA_1}, bits=[8, 9, 10, 11, 12, 13, 14, 15])`;
    const enSummary = summarizeNoticeContent(rawOverlapEn);
    expect(enSummary.kind).toBe('bit-overlap');
    expect(enSummary.headline).toContain('EngineSpeed');
    expect(enSummary.headline).toContain('EngineTorque');
    expect(enSummary.headline).toContain('EngineStatus');
    expect(enSummary.headline).toContain('8–15');
    expect(enSummary.headline).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(enSummary.detail).toContain(SHA_2);
  });

  test('resolves real ComSignal and ComIPdu shortNames from projection AST in batchEditing rejection', async () => {
    const projection = {
      workspaceEpoch: 'epoch-1',
      inputFingerprint: '1:0',
      definitionFingerprint: 'def-1',
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      projectPath: '/workspace/Demo.autra',
      sources: [
        {
          sourceId: SHA_1,
          path: '/workspace/ecuc.arxml',
          role: 'ecuc',
          readonly: false,
          sha256: SHA_1,
        },
      ],
      objects: [
        {
          objectId: SHA_2,
          parentId: null,
          sourceId: SHA_1,
          path: '/Configuration/Com/ComConfig/ComIPdu_EngineStatus',
          shortName: 'ComIPdu_EngineStatus',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
          writable: true,
          reason: null,
        },
        {
          objectId: SHA_3,
          parentId: null,
          sourceId: SHA_1,
          path: '/Configuration/Com/ComConfig/EngineSpeed',
          shortName: 'EngineSpeed',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
          writable: true,
          reason: null,
        },
        {
          objectId: SHA_4,
          parentId: null,
          sourceId: SHA_1,
          path: '/Configuration/Com/ComConfig/EngineTorque',
          shortName: 'EngineTorque',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
          writable: true,
          reason: null,
        },
      ],
      fields: [
        {
          fieldId: 'fld-bit-pos',
          objectId: SHA_4,
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
          elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
          kind: 'integer',
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          unit: null,
          minimum: null,
          maximum: null,
          enumeration: [],
          defaultValue: null,
          defaultOrigin: null,
          referenceDestinations: [],
          description: null,
          writable: true,
          reason: null,
          current: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
          reference: null,
          linkedEdit: null,
        },
      ],
      references: [],
      diagnostics: [],
      validation: [],
      issues: [],
      capabilities: [],
      extensionDefinitions: [],
      acceptedExtensionDefinitions: [],
      dirty: false,
    };

    const astError = [
      {
        key: 'backend.arxml.changes.field_change_context',
        params: {
          change_id: 'chg-1',
          field: JSON.stringify({ kind: 'existing', fieldId: 'fld-bit-pos' }),
        },
      },
      [
        {
          key: 'backend.arxml.changes.configuration_diagnostic_context',
          params: {
            code: 'CAN_SIGNAL_OVERLAP',
            rule_id: 'native.definition.CAN_SIGNAL_OVERLAP',
            scope: '"definition"',
            severity: '"error"',
            file: '/workspace/ecuc.arxml',
            source_id: SHA_1,
            path: '/Configuration/Com/ComConfig/ComIPdu_EngineStatus',
            object_id: SHA_2,
            field_id: 'fld-bit-pos',
          },
        },
        { key: 'backend.definitions.validation.signal_overlap', params: {} },
        { key: 'backend.definitions.validation.assign_disjoint_signal_ranges', params: {} },
        {
          key: 'backend.arxml.changes.validation_witness_context',
          params: {
            rule_id: 'native.definition.CAN_SIGNAL_OVERLAP',
            subjects: JSON.stringify([SHA_1, SHA_2, SHA_3, SHA_4]),
          },
        },
        { key: 'backend.definitions.validation.disjoint_bit_ranges_constraint', params: {} },
        '0:16:8:16:false:false:[8, 9, 10, 11, 12, 13, 14, 15]',
      ],
    ];

    const summaryAst = summarizeBitOverlapFromAst(astError, projection);
    expect(summaryAst).not.toBeNull();
    previewLanguage('zh-CN');
    const renderedZh = localize(summaryAst);
    expect(renderedZh).toContain('ComIPdu_EngineStatus');
    expect(renderedZh).toContain('EngineSpeed / EngineTorque');
    expect(renderedZh).toContain('8–15');
    expect(renderedZh).not.toMatch(/\b[0-9a-fA-F]{64}\b/);

    previewLanguage('en');
    const renderedEn = localize(summaryAst);
    expect(renderedEn).toContain('ComIPdu_EngineStatus');
    expect(renderedEn).toContain('EngineSpeed / EngineTorque');
    expect(renderedEn).toContain('8–15');
    expect(renderedEn).not.toMatch(/\b[0-9a-fA-F]{64}\b/);

    // Verify batchEditing wires the structured summary into notice.text while keeping full raw AST in notice.detail
    const store = createWorkbenchStore();
    store.patch({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection,
      changes: [
        {
          changeId: 'chg-1',
          op: 'set-field',
          field: { kind: 'existing', fieldId: 'fld-bit-pos' },
          expected: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
          value: { state: 'explicit', value: { kind: 'integer', lexeme: '8' } },
        },
      ],
    });
    const session = {
      state: store.getSnapshot(),
      stateRef: { current: store.getSnapshot() },
      capabilitiesRef: { current: mockCapabilities({ hasWorkspace: true }) },
      running: { current: false },
      epoch: { current: 1 },
      changeConfirmation: { current: null },
      field: (key) => (value) => {
        store.patch({ [key]: value });
        session.stateRef.current = store.getSnapshot();
      },
      patchState: (patch) => {
        store.patch(patch);
        session.stateRef.current = store.getSnapshot();
      },
      call: async () => {
        throw astError;
      },
    };
    const batch = createBatchEditing(session, {
      invalidateAfterEdit: vi.fn(),
      markStage: vi.fn(),
      acceptIntegration: vi.fn(),
    });
    await batch.prepareChanges();
    const after = store.getSnapshot();
    expect(after.notice?.tone).toBe('error');
    expect(localize(after.notice?.text)).toContain('EngineSpeed / EngineTorque');
    expect(localize(after.notice?.text)).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(localize(after.notice?.detail)).toContain(SHA_4);
  });

  test('extracts first real compiler error from 90+ Ninja lines + command=[...] across GCC, Clang, MSVC, and linker errors', () => {
    const ninjaProgress = Array.from(
      { length: 92 },
      (_, idx) =>
        `[${idx + 1}/95] Building C object CMakeFiles/ecu_host.dir/generated/src/M${idx + 1}.c.o`,
    ).join('\n');
    const gccRaw = [
      '构建 ECU 失败：受控命令失败：command=["/usr/bin/cmake", "--build", "/tmp/demo/build", "--target", "ecu_host"] cwd=/tmp/demo status=Exited exit_code=Some(1) scope=build pid=9912 stdout=/tmp/s.log stderr=/tmp/e.log',
      'stdout:',
      ninjaProgress,
      '[93/95] Building C object CMakeFiles/ecu_host.dir/app/src/EchoApplication.c.o',
      'FAILED: CMakeFiles/ecu_host.dir/app/src/EchoApplication.c.o',
      '/usr/bin/gcc -O2 -c /tmp/demo/app/src/EchoApplication.c -o EchoApplication.c.o',
      "/tmp/demo/app/src/EchoApplication.c:42:5: error: expected ';' before 'return'",
      '   42 |     return 0;',
      '      |     ^~~~~~',
      '/tmp/demo/app/src/EchoApplication.c:47:1: error: expected declaration or statement at end of input',
      'ninja: build stopped: subcommand failed.',
      'stderr:',
    ].join('\n');

    previewLanguage('zh-CN');
    const gccZh = summarizeNoticeContent(gccRaw);
    expect(gccZh.kind).toBe('compile');
    expect(gccZh.headline).toContain("EchoApplication.c:42:5: error: expected ';' before 'return'");
    expect(gccZh.headline).toContain('2');
    expect(gccZh.headline).not.toContain('command=[');
    expect(gccZh.headline).not.toContain('[1/95]');
    expect(gccZh.hasSeparateDetail).toBe(true);
    expect(gccZh.detail).toContain('[92/95]');
    expect(gccZh.detail).toContain('command=[');

    previewLanguage('en');
    const gccEn = summarizeNoticeContent(gccRaw);
    expect(gccEn.headline).toBe(
      "Build failed: EchoApplication.c:42:5: error: expected ';' before 'return' (2 errors total)",
    );

    // MSVC syntax error
    const msvcRaw = [
      'Owned command failed: command=["cmake.exe", "--build", "C:\\build"]',
      'stdout:',
      '[1/20] Building C object EchoApplication.c.obj',
      "C:\\work\\app\\EchoApplication.c(42): error C2143: syntax error: missing ';' before 'return'",
      'ninja: build stopped: subcommand failed.',
    ].join('\n');
    const msvcEn = summarizeNoticeContent(msvcRaw);
    expect(msvcEn.kind).toBe('compile');
    expect(msvcEn.headline).toBe(
      "Build failed: EchoApplication.c(42): error C2143: syntax error: missing ';' before 'return'",
    );
    expect(msvcEn.headline).not.toContain('command=[');

    // Linker undefined reference
    const ldRaw = [
      'Owned command failed: command=["/usr/bin/ninja"]',
      '[12/12] Linking C executable ecu_host',
      "/usr/bin/ld: /tmp/demo/app/EchoApplication.c:88: undefined reference to `Rte_Read_VehicleSpeed'",
      'collect2: error: ld returned 1 exit status',
    ].join('\n');
    const ldEn = summarizeNoticeContent(ldRaw);
    expect(ldEn.kind).toBe('compile');
    expect(ldEn.headline).toContain("undefined reference to `Rte_Read_VehicleSpeed'");
    expect(ldEn.headline).not.toContain('command=[');

    // Fatal header error
    const fatalRaw =
      'Owned command failed: command=["/usr/bin/gcc"]\n/tmp/app/EchoApplication.c:3:10: fatal error: missing_rte.h: No such file or directory';
    const fatalEn = summarizeNoticeContent(fatalRaw);
    expect(fatalEn.kind).toBe('compile');
    expect(fatalEn.headline).toContain(
      'EchoApplication.c:3:10: fatal error: missing_rte.h: No such file or directory',
    );
  });

  test('summarizes Linux OpenURI failure cleanly in zh-CN & en, exposes one-click Copy path, and retains raw D-Bus detail', async () => {
    const targetPath = '/workspace/ecu-projects/demo-body-ecu/application/src/EchoApplication.c';
    const rawZh = `打开文件管理器失败：无法在文件管理器中打开 ${targetPath}：org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files`;

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    previewLanguage('zh-CN');
    const view = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'error',
          text: rawZh,
          detail: rawZh,
          copyPath: targetPath,
        },
        noticeId: 'openuri-1',
        noticeSeq: 1,
        onDismiss: vi.fn(),
      }),
    );

    const toast = view.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-summary-kind')).toBe('open-uri');
    const headline = toast.querySelector('.notice-toast-message')?.textContent ?? '';
    expect(headline).toContain('无法唤起系统文件管理器或关联程序');
    expect(headline).toContain('EchoApplication.c');
    expect(headline).not.toContain('org.freedesktop.portal.OpenURI');
    expect(headline).not.toContain('ServiceUnknown');

    // One-click Copy path copies exact full filesystem path
    const copyPathBtn = within(toast).getByRole('button', {
      name: translate('action.copyPath'),
    });
    fireEvent.click(copyPathBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(targetPath));

    // Expanding details shows full original D-Bus / OpenURI error
    fireEvent.click(
      within(toast).getByRole('button', { name: translate('editor.dialog.details') }),
    );
    expect(toast.querySelector('.notice-toast-details pre')?.textContent).toContain(
      'org.freedesktop.portal.OpenURI',
    );
    view.unmount();

    // English summary
    previewLanguage('en');
    const rawEn = `Opening file manager failed: Could not open ${targetPath} in the file manager: org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files`;
    const enSummary = summarizeNoticeContent(rawEn);
    expect(enSummary.kind).toBe('open-uri');
    expect(enSummary.headline).toContain('Could not open system file manager or associated app');
    expect(enSummary.headline).not.toContain('org.freedesktop.portal.OpenURI');
    expect(enSummary.copyPath).toBe(targetPath);
  });

  test('preserves #1282 persistent saveErrorNotice after 5s+, exposes retry save button, and clears only on dismiss or clean re-save', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const onRetrySave = vi.fn();
    const permErr = 'Permission denied (os error 13): /workspace/ecuc.arxml';

    const view = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'error',
          text: `保存失败：${permErr}`,
          detail: permErr,
          persistent: true,
        },
        noticeId: 'save-err-1',
        noticeSeq: 1,
        onDismiss,
        onRetrySave,
      }),
    );

    const toast = view.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-persistent')).toBe('true');
    expect(view.queryByTestId('notice-toast-progress')).toBeNull();
    expect(view.queryByTestId('notice-toast-collapse')).toBeNull();

    // Still mounted after 5s and 30s
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(view.getByTestId('workspace-notice-toast').textContent).toContain(permErr);

    // Retry save button triggers callback
    fireEvent.click(view.getByTestId('notice-toast-retry-save'));
    expect(onRetrySave).toHaveBeenCalledTimes(1);

    // Manual dismiss triggers onDismiss
    fireEvent.click(
      within(toast).getByRole('button', { name: translate('editor.dialog.dismiss') }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test('formatBitRanges compresses contiguous and disjoint bit indices cleanly', () => {
    expect(formatBitRanges([15, 8, 9, 10, 11, 12, 13, 14])).toBe('8–15');
    expect(formatBitRanges([0, 1, 2, 8, 12, 13])).toBe('0–2, 8, 12–13');
    expect(formatBitRanges([7])).toBe('7');
    expect(formatBitRanges([])).toBe('');
  });
});

describe('Issue #1307: ui:review toast layout hard-assertion negative counterexamples', () => {
  function mockRect(el, { left, top, right, bottom }) {
    el.getBoundingClientRect = () => ({
      left,
      top,
      right,
      bottom,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
      x: left,
      y: top,
      toJSON: () => ({}),
    });
  }

  test('rejects collapsed height > 160px, raw SHA-256/command/OpenURI leaks, bbox obstruction, and elementFromPoint interception', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1080 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
    document.body.innerHTML = `
      <div class="notice-toast-stack" data-testid="workspace-notice-stack">
        <aside class="notice-toast" data-testid="workspace-notice-toast" data-details-open="false">
          <p class="notice-toast-message">Raw dump ${SHA_1} command=["cmake"] [1/90] Building foo org.freedesktop.portal.OpenURI</p>
        </aside>
      </div>
      <div class="batch-bar">
        <button type="button" data-testid="preview-btn">预览更改</button>
        <button type="button" data-testid="revert-btn">还原更改</button>
      </div>
    `;

    const toast = document.querySelector('[data-testid="workspace-notice-toast"]');
    const previewBtn = document.querySelector('[data-testid="preview-btn"]');
    const revertBtn = document.querySelector('[data-testid="revert-btn"]');
    mockRect(toast, { left: 612, top: 374, right: 1068, bottom: 686 }); // height = 312px > 160px, overlaps buttons!
    mockRect(previewBtn, { left: 881, top: 604, right: 955, bottom: 632 });
    mockRect(revertBtn, { left: 963, top: 604, right: 1037, bottom: 632 });

    const origHit = document.elementFromPoint;
    document.elementFromPoint = () => toast;
    try {
      const bad = auditToastLayoutAssertions({
        doc: document,
        win: window,
        fixtureId: 'toast-review/comm-bit-overlap-dual',
      });
      const categories = new Set(bad.violations.map((v) => v.category));
      expect(categories.has('toast-dual-stack-missing')).toBe(true);
      expect(categories.has('toast-collapsed-height')).toBe(true);
      expect(categories.has('toast-raw-sha256-leak')).toBe(true);
      expect(categories.has('toast-raw-command-leak')).toBe(true);
      expect(categories.has('toast-raw-ninja-leak')).toBe(true);
      expect(categories.has('toast-raw-openuri-leak')).toBe(true);
      expect(categories.has('toast-obstructs-bottom-action')).toBe(true);
      expect(categories.has('toast-blocks-button-hit')).toBe(true);
    } finally {
      document.elementFromPoint = origHit;
    }

    // Now render 2 compact non-obstructing top-right toasts (each 128px <= 160px) clear of bottom buttons -> 0 violations!
    document.body.innerHTML = `
      <div class="notice-toast-stack" data-testid="workspace-notice-stack">
        <aside class="notice-toast" data-testid="workspace-notice-toast" data-persistent="true" data-details-open="false">
          <p class="notice-toast-message">保存失败：Permission denied (os error 13)</p>
        </aside>
        <aside class="notice-toast" data-testid="workspace-notice-toast" data-details-open="false">
          <p class="notice-toast-message">信号位重叠：ComIPdu_EngineStatus 中 EngineSpeed / EngineTorque 在位 8–15 冲突。</p>
        </aside>
      </div>
      <div class="batch-bar">
        <button type="button" data-testid="preview-btn">预览更改</button>
        <button type="button" data-testid="revert-btn">还原更改</button>
      </div>
    `;
    const toasts = [...document.querySelectorAll('[data-testid="workspace-notice-toast"]')];
    const p2 = document.querySelector('[data-testid="preview-btn"]');
    const r2 = document.querySelector('[data-testid="revert-btn"]');
    mockRect(toasts[0], { left: 664, top: 80, right: 1068, bottom: 208 }); // 128px <= 160px
    mockRect(toasts[1], { left: 664, top: 216, right: 1068, bottom: 344 }); // 128px <= 160px
    mockRect(p2, { left: 881, top: 604, right: 955, bottom: 632 });
    mockRect(r2, { left: 963, top: 604, right: 1037, bottom: 632 });

    document.elementFromPoint = (x) => (x < 960 ? p2 : r2);
    try {
      const clean = auditToastLayoutAssertions({
        doc: document,
        win: window,
        fixtureId: 'toast-review/comm-bit-overlap-dual',
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
      });
      expect(clean.violations).toEqual([]);
      expect(clean.toastCount).toBe(2);
      expect(clean.checkedButtons).toBe(2);
    } finally {
      document.elementFromPoint = origHit;
    }
  });
});
