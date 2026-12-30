// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { localize, previewLanguage, translate } from '../src/i18n';
import {
  extractBackendErrorKey,
  formatBitRanges,
  isOpenFileManagerCancelled,
  summarizeBitOverlapFromAst,
  summarizeNoticeContent,
} from '../src/app/errorSummary';
import { PanelResizeHandle } from '../src/shared/ui/PanelResizeHandle';
import { WorkspaceNoticeToast } from '../src/app/NoticeToast';
import { NotificationCenter } from '../src/app/NotificationCenter';
import {
  readPersistedNotifications,
  recordNotification,
  writePersistedNotifications,
} from '../src/app/notifications';
import { createBatchEditing } from '../src/features/editing/batchEditing';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { mockCapabilities, mockProjection, mockWorkspace } from './support/workbench-state.mjs';
import {
  assertStateRestored,
  auditToastLayoutAssertions,
  runTrialClicks,
  selectDrawerControls,
  TOAST_FIXTURE_SPECS,
  TOAST_MAX_COLLAPSED_HEIGHT_PX,
  verifyDrawerHeightRestoration,
} from './ui-review/toast-assertions.mjs';

const SHA_1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SHA_2 = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
const SHA_3 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const SHA_4 = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';

let mockTauriInvoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: (...args) => mockTauriInvoke(...args),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async () => () => {},
    onResized: async () => () => {},
    onDragDropEvent: async () => () => {},
    setTitle: vi.fn(async () => {}),
    isMaximized: async () => false,
    destroy: vi.fn(),
  }),
}));

const { default: App } = await import('../src/app/App');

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
  mockTauriInvoke = vi.fn();
  localStorage.clear();
  previewLanguage('zh-CN');
  document.body.innerHTML = '';
});

function makeProjectionWithTwoFrames() {
  return {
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
        objectId: 'pdu-frame-a',
        parentId: null,
        sourceId: SHA_1,
        path: '/Configuration/Com/ComConfig/FrameA_Unrelated',
        shortName: 'FrameA_Unrelated',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
        writable: true,
        reason: null,
      },
      {
        objectId: SHA_2,
        parentId: null,
        sourceId: SHA_1,
        path: '/Configuration/Com/ComConfig/ChassisTelemetryFdRx',
        shortName: 'ChassisTelemetryFdRx',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
        writable: true,
        reason: null,
      },
      {
        objectId: SHA_3,
        parentId: null,
        sourceId: SHA_1,
        path: '/Configuration/Com/ComConfig/VehicleWheelSpeedFL',
        shortName: 'VehicleWheelSpeedFL',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
        writable: true,
        reason: null,
      },
      {
        objectId: SHA_4,
        parentId: null,
        sourceId: SHA_1,
        path: '/Configuration/Com/ComConfig/YawRateOverlapSensor',
        shortName: 'YawRateOverlapSensor',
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
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '24' } },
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
}

describe('Issue #1307 R2: dense error summarization, per-diagnostic isolation, and sanitization', () => {
  test('P1-4: binds bit-overlap context strictly per diagnostic (never blames A for B) and rejects non-overlapping signals', () => {
    const projection = makeProjectionWithTwoFrames();

    // Counterexample 1: Disjoint signals (8..23 and 24..39, each length 16) with non-overlap diagnostic MUST NOT report bit overlap.
    const nonOverlapAst = [
      [
        {
          key: 'backend.arxml.changes.configuration_diagnostic_context',
          params: {
            code: 'SIGNAL_TIMEOUT_WARN',
            rule_id: 'native.definition.SIGNAL_TIMEOUT_WARN',
            scope: '"definition"',
            severity: '"warning"',
            file: '/workspace/ecuc.arxml',
            source_id: SHA_1,
            path: '/Configuration/Com/ComConfig/ChassisTelemetryFdRx',
            object_id: SHA_2,
            field_id: 'fld-bit-pos',
          },
        },
        '8:16:24:16:false:false:[]',
      ],
    ];
    expect(summarizeBitOverlapFromAst(nonOverlapAst, projection)).toBeNull();

    // Counterexample 2: Mixed nested diagnostic array [A non-overlap, B CAN_SIGNAL_OVERLAP] -> reports ONLY B (ChassisTelemetryFdRx 16–23), never A!
    const mixedNestedAst = [
      [
        {
          key: 'backend.arxml.changes.configuration_diagnostic_context',
          params: {
            code: 'LIMIT_ERROR',
            rule_id: 'native.definition.LIMIT_ERROR',
            scope: '"definition"',
            severity: '"error"',
            file: '/workspace/ecuc.arxml',
            source_id: SHA_1,
            path: '/Configuration/Com/ComConfig/FrameA_Unrelated',
            object_id: 'pdu-frame-a',
            field_id: 'fld-other',
          },
        },
        'Value out of range for FrameA_Unrelated',
      ],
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
            path: '/Configuration/Com/ComConfig/ChassisTelemetryFdRx',
            object_id: SHA_2,
            field_id: 'fld-bit-pos',
          },
        },
        { key: 'backend.definitions.validation.signal_overlap', params: {} },
        {
          key: 'backend.arxml.changes.validation_witness_context',
          params: {
            rule_id: 'native.definition.CAN_SIGNAL_OVERLAP',
            subjects: JSON.stringify([SHA_1, SHA_2, SHA_3, SHA_4]),
          },
        },
        '8:16:16:16:false:false:[16, 17, 18, 19, 20, 21, 22, 23]',
      ],
    ];
    previewLanguage('zh-CN');
    const nestedSummary = localize(summarizeBitOverlapFromAst(mixedNestedAst, projection));
    expect(nestedSummary).toContain('ChassisTelemetryFdRx');
    expect(nestedSummary).toContain('VehicleWheelSpeedFL / YawRateOverlapSensor');
    expect(nestedSummary).toContain('16–23');
    expect(nestedSummary).not.toContain('FrameA_Unrelated');
    expect(nestedSummary).not.toMatch(/\b[0-9a-fA-F]{64}\b/);

    // Counterexample 3: Mixed FLAT array [A non-overlap, bare signal_overlap without own context] -> falls back to generic, NEVER blames FrameA!
    const mixedFlatNoContextAst = [
      {
        key: 'backend.arxml.changes.configuration_diagnostic_context',
        params: {
          code: 'LIMIT_ERROR',
          rule_id: 'native.definition.LIMIT_ERROR',
          scope: '"definition"',
          severity: '"error"',
          file: '/workspace/ecuc.arxml',
          source_id: SHA_1,
          path: '/Configuration/Com/ComConfig/FrameA_Unrelated',
          object_id: 'pdu-frame-a',
          field_id: 'fld-other',
        },
      },
      'Unrelated limit error',
      {
        key: 'backend.arxml.changes.configuration_diagnostic_context',
        params: {
          code: 'CAN_SIGNAL_OVERLAP',
          rule_id: 'native.definition.CAN_SIGNAL_OVERLAP',
          scope: '"definition"',
          severity: '"error"',
          file: '/workspace/ecuc.arxml',
          source_id: SHA_1,
          path: '',
          object_id: '',
          field_id: '',
        },
      },
      { key: 'backend.definitions.validation.signal_overlap', params: {} },
    ];
    const genericSummary = localize(summarizeBitOverlapFromAst(mixedFlatNoContextAst, projection));
    expect(genericSummary).not.toContain('FrameA_Unrelated');
    expect(genericSummary).toBe(translate('shell.toast.summary.bitOverlapGeneric'));

    // Counterexample 4: Plain-text multi-diagnostic dump with A first and B overlap second -> extracts ONLY B!
    const mixedPlainText = [
      `诊断 LIMIT_ERROR：规则 native.definition.LIMIT_ERROR，范围 "definition"，严重度 "error"，文件 /workspace/ecuc.arxml，来源 ${SHA_1}，路径 /Configuration/Com/ComConfig/FrameA_Unrelated，对象 ${SHA_1}，字段 ${SHA_3}。数值超限。`,
      `诊断 CAN_SIGNAL_OVERLAP：规则 native.definition.CAN_SIGNAL_OVERLAP，范围 "definition"，严重度 "error"，文件 /workspace/ecuc.arxml，来源 ${SHA_1}，路径 /Configuration/Com/ComConfig/ChassisTelemetryFdRx，对象 ${SHA_2}，字段 ${SHA_3}。同一个 ComIPdu 中的信号发生重叠。8:16:16:16:false:false:[16, 17, 18, 19, 20, 21, 22, 23]`,
    ].join('\n');
    const plainSummary = summarizeNoticeContent(mixedPlainText);
    expect(plainSummary.kind).toBe('bit-overlap');
    expect(plainSummary.headline).toContain('ChassisTelemetryFdRx');
    expect(plainSummary.headline).toContain('16–23');
    expect(plainSummary.headline).not.toContain('FrameA_Unrelated');
  });

  test('resolves real ComSignal and ComIPdu shortNames from projection AST in batchEditing rejection', async () => {
    const projection = makeProjectionWithTwoFrames();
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
            path: '/Configuration/Com/ComConfig/ChassisTelemetryFdRx',
            object_id: SHA_2,
            field_id: 'fld-bit-pos',
          },
        },
        { key: 'backend.definitions.validation.signal_overlap', params: {} },
        {
          key: 'backend.arxml.changes.validation_witness_context',
          params: {
            rule_id: 'native.definition.CAN_SIGNAL_OVERLAP',
            subjects: JSON.stringify([SHA_1, SHA_2, SHA_3, SHA_4]),
          },
        },
        '8:16:16:16:false:false:[16, 17, 18, 19, 20, 21, 22, 23]',
      ],
    ];

    const store = createWorkbenchStore();
    store.patch({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      projection,
      changes: [
        {
          changeId: 'chg-1',
          op: 'set-field',
          field: { kind: 'existing', fieldId: 'fld-bit-pos' },
          expected: { state: 'explicit', value: { kind: 'integer', lexeme: '24' } },
          value: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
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
    expect(after.notice?.operation).toBe('validation');
    expect(localize(after.notice?.text)).toContain('VehicleWheelSpeedFL / YawRateOverlapSensor');
    expect(localize(after.notice?.text)).toContain('16–23');
    expect(localize(after.notice?.text)).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(localize(after.notice?.detail)).toContain(SHA_4);
  });

  test('P2-1: preserves original appearance order, full-path dedupe, linker section offsets, parenthesized/localized MSVC, and honest counts', () => {
    // 1. Original order: `cc1: fatal error` before `B.c:8: error` -> cc1 stays first AND both counted!
    previewLanguage('zh-CN');
    const orderedLog = [
      'Owned command failed: command=["/usr/bin/ninja"]',
      'cc1: fatal error: missing_config.h: No such file or directory',
      '/tmp/demo/B.c:8:5: error: unknown type name foo',
    ].join('\n');
    const orderedZh = summarizeNoticeContent(orderedLog);
    expect(orderedZh.kind).toBe('compile');
    expect(orderedZh.headline).toBe(
      '编译失败：cc1: fatal error: missing_config.h: No such file or directory（已识别 2 条诊断）',
    );
    previewLanguage('en');
    const orderedEn = summarizeNoticeContent(orderedLog);
    expect(orderedEn.headline).toBe(
      'Build failed: cc1: fatal error: missing_config.h: No such file or directory (2 diagnostics identified)',
    );

    // 2. Full-path dedupe: `a/Foo.c:10` and `b/Foo.c:10` with identical error message MUST count as 2 diagnostics!
    const sameBasenameLog = [
      '/repo/a/Foo.c:10:3: error: undeclared identifier x',
      '/repo/b/Foo.c:10:3: error: undeclared identifier x',
    ].join('\n');
    const dedupeEn = summarizeNoticeContent(sameBasenameLog);
    expect(dedupeEn.headline).toContain('Foo.c:10:3: error: undeclared identifier x');
    expect(dedupeEn.headline).toContain('2 diagnostics identified');

    // 3. Linker section offset: `ld: main.o:(.text+0x10): undefined reference to 'foo'`
    const ldSectionLog = [
      'Owned command failed: command=["/usr/bin/ninja"]',
      '[12/12] Linking C executable ecu_host',
      "ld: build/main.o:(.text+0x10): undefined reference to 'Rte_Read_Speed'",
      'collect2: error: ld returned 1 exit status',
    ].join('\n');
    const ldSummary = summarizeNoticeContent(ldSectionLog);
    expect(ldSummary.kind).toBe('compile');
    expect(ldSummary.headline).toBe(
      "Build failed: main.o:(.text+0x10): undefined reference to 'Rte_Read_Speed'",
    );

    // 4. Parenthesized directories + localized Chinese MSVC errors
    const msvcLocalizedLog = [
      'Owned command failed: command=["cmake.exe", "--build", "C:\\build"]',
      '项目(旧)\\A.c(42): error C2143: 语法错误: 缺少";"(在"return"的前面)',
      'C:\\Program Files (x86)\\项目(旧)\\B.c(12,5): 错误 C2065: "bar": 未声明的标识符',
    ].join('\n');
    const msvcSummary = summarizeNoticeContent(msvcLocalizedLog);
    expect(msvcSummary.kind).toBe('compile');
    expect(msvcSummary.headline).toContain('A.c(42): error C2143:');
    expect(msvcSummary.headline).toContain('2 diagnostics identified');
  });

  test('P2-2: strictly separates operation kind, backend desktop validation errors, Windows colons, and zh-CN save permission headline', () => {
    // 1. Unrelated D-Bus error must NEVER be hijacked into OpenURI file-manager message
    previewLanguage('zh-CN');
    const unrelatedDbus = summarizeNoticeContent(
      'IPC 请求失败：org.freedesktop.DBus.Error.NoReply: Message recipient disconnected',
    );
    expect(unrelatedDbus.kind).toBe('plain');
    expect(unrelatedDbus.headline).not.toContain('文件管理器');
    expect(unrelatedDbus.copyPath).toBeUndefined();

    // 2. Compile log mentioning D-Bus / OpenURI string must still classify as compile!
    const compileWithDbus = summarizeNoticeContent(
      [
        'Owned command failed: command=["/usr/bin/ninja"]',
        '/tmp/app/dbus_stub.c:19:4: error: "org.freedesktop.portal.OpenURI" undeclared',
      ].join('\n'),
    );
    expect(compileWithDbus.kind).toBe('compile');
    expect(compileWithDbus.headline).toContain('dbus_stub.c:19:4');

    // 3. `backend.desktop.path_not_found` & `unsafe_path` retain exact reasons; `copyPath` stays decoupled!
    const notFoundText = '目标路径不存在：/workspace/missing/EchoApplication.c';
    const notFound = summarizeNoticeContent(notFoundText, notFoundText, {
      operation: 'open-file-manager',
      errorKey: 'backend.desktop.path_not_found',
      copyPath: '/workspace/missing/EchoApplication.c',
    });
    expect(notFound.kind).toBe('plain');
    expect(notFound.headline).toBe(notFoundText);
    expect(notFound.headline).not.toContain('无法唤起系统文件管理器');
    expect(notFound.copyPath).toBe('/workspace/missing/EchoApplication.c');

    const unsafeText = '不允许通过文件管理器打开此路径：https://example.com';
    const unsafe = summarizeNoticeContent(unsafeText, unsafeText, {
      operation: 'open-file-manager',
      errorKey: 'backend.desktop.unsafe_path',
    });
    expect(unsafe.kind).toBe('plain');
    expect(unsafe.headline).toBe(unsafeText);
    expect(unsafe.copyPath).toBeUndefined();

    // 4. extractBackendErrorKey inspects nested LocalizedText
    expect(
      extractBackendErrorKey({
        key: 'backend.desktop.path_not_found',
        params: { path: '/missing' },
      }),
    ).toBe('backend.desktop.path_not_found');

    // 5. Chinese OpenURI fallback path extraction preserves Windows drive colon `C:\...` (never truncated to `C`)
    const winZhOpenErr =
      '打开文件管理器失败：无法在文件管理器中打开 C:\\work\\out\\EchoApplication.c：Access is denied';
    const winZhSummary = summarizeNoticeContent(winZhOpenErr);
    expect(winZhSummary.kind).toBe('open-uri');
    expect(winZhSummary.copyPath).toBe('C:\\work\\out\\EchoApplication.c');
    expect(winZhSummary.headline).toContain('EchoApplication.c');

    // 6. zh-CN persistent save permission failure surfaces clear Chinese headline + raw OS error in detail
    const rawPerm = 'Permission denied (os error 13): /workspace/ecu-projects/demo/ecuc.arxml';
    const savePermZh = summarizeNoticeContent(rawPerm, rawPerm, {
      operation: 'save',
      persistent: true,
    });
    expect(savePermZh.kind).toBe('save-permission');
    expect(savePermZh.headline).toBe('保存失败，当前目录无写入权限。');
    expect(savePermZh.detail).toBe(rawPerm);
    expect(savePermZh.hasSeparateDetail).toBe(true);
  });

  test('P2-3: strips dotted generic diagnostic context metadata completely and scrubs 64-char hashes across all branches without hurting short CAN IDs', () => {
    // 1. Generic validation context with dotted rule_id & file path leaves ONLY the real diagnostic reason
    const enGenericDump = `Diagnostic LIMIT_ERROR: rule native.definition.LIMIT_ERROR, scope "definition", severity "error", file /workspace/ecuc.arxml, source ${SHA_1}, path /Configuration/Com/Pdu, object ${SHA_2}, field ${SHA_3}. Value 999 exceeds maximum 255.`;
    previewLanguage('en');
    const cleanedEn = summarizeNoticeContent(enGenericDump);
    expect(cleanedEn.kind).toBe('sanitized');
    expect(cleanedEn.headline).toBe('Value 999 exceeds maximum 255.');
    expect(cleanedEn.headline).not.toContain('native.definition.LIMIT_ERROR');
    expect(cleanedEn.headline).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(cleanedEn.detail).toBe(enGenericDump);

    const zhGenericDump = `诊断 LIMIT_ERROR：规则 native.definition.LIMIT_ERROR，范围 "definition"，严重度 "error"，文件 /workspace/ecuc.arxml，来源 ${SHA_1}，路径 /Configuration/Com/Pdu，对象 ${SHA_2}，字段 ${SHA_3}。数值 999 超出上限 255。`;
    previewLanguage('zh-CN');
    const cleanedZh = summarizeNoticeContent(zhGenericDump);
    expect(cleanedZh.kind).toBe('sanitized');
    expect(cleanedZh.headline).toBe('数值 999 超出上限 255。');
    expect(cleanedZh.headline).not.toContain('native.definition.LIMIT_ERROR');
    expect(cleanedZh.detail).toBe(zhGenericDump);

    // 2. Compile error embedding `object_id=<64hex>` AND legitimate short CAN ID `0x1234` + `init()`
    previewLanguage('en');
    const compileWithHash = [
      'Owned command failed: command=["/usr/bin/gcc"]',
      `/tmp/app/EchoApplication.c:12:5: error: invalid object_id=${SHA_4} for CAN ID 0x1234 in init()`,
    ].join('\n');
    const compileScrubbed = summarizeNoticeContent(compileWithHash);
    expect(compileScrubbed.kind).toBe('compile');
    expect(compileScrubbed.headline).not.toMatch(/\b[0-9a-fA-F]{64}\b/);
    expect(compileScrubbed.headline).toContain('0x1234');
    expect(compileScrubbed.headline).toContain('init()');
    expect(compileScrubbed.detail).toContain(SHA_4);
    expect(compileScrubbed.copyPayload).toContain(SHA_4);
  });

  test('P1-3: preserves full in-memory dual-stream logs (>13,200 chars) across toast, copy, and notification center without false dedupe, and marks persistence truncation explicitly', async () => {
    const stdoutChunk = Array.from(
      { length: 120 },
      (_, idx) =>
        `[${idx + 1}/125] Building C object CMakeFiles/ecu_host.dir/gen/Mod_${String(idx).padStart(3, '0')}_PBcfg.c.o`,
    ).join('\n');
    expect(stdoutChunk.length).toBeGreaterThanOrEqual(8192);
    const stderrPrelude = 'stderr diagnostic context line: '.repeat(170);
    expect(stderrPrelude.length).toBeGreaterThanOrEqual(5000);

    const tailErrorA =
      "/workspace/app/src/EchoApplication.c:42:5: error: expected ';' before 'return'";
    const tailErrorB =
      "/workspace/app/src/EchoApplication.c:99:1: error: expected '}' at end of input";

    const fullLogA = `Owned command failed: command=["cmake", "--build", "out"]\nstdout:\n${stdoutChunk}\nstderr:\n${stderrPrelude}\n${tailErrorA}`;
    const fullLogB = `Owned command failed: command=["cmake", "--build", "out"]\nstdout:\n${stdoutChunk}\nstderr:\n${stderrPrelude}\n${tailErrorB}`;
    expect(fullLogA.length).toBeGreaterThan(13_200);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    // 1. Live toast summary, expanded <pre>, and Copy button all retain the exact tail error
    previewLanguage('zh-CN');
    const toastView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: { tone: 'error', text: fullLogA, detail: fullLogA },
        noticeId: 'long-1',
        noticeSeq: 1,
        onDismiss: vi.fn(),
      }),
    );
    const toast = toastView.getByTestId('workspace-notice-toast');
    expect(toast.querySelector('.notice-toast-message')?.textContent).toContain(
      "EchoApplication.c:42:5: error: expected ';' before 'return'",
    );
    fireEvent.click(
      within(toast).getByRole('button', { name: translate('editor.dialog.details') }),
    );
    expect(toast.querySelector('.notice-toast-details pre')?.textContent).toContain(tailErrorA);
    expect(toast.querySelector('[data-testid="notice-detail-scope-note"]')?.textContent).toBe(
      translate('shell.notifications.detailFullReturned'),
    );
    fireEvent.click(within(toast).getByRole('button', { name: translate('action.copy') }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(fullLogA));
    toastView.unmount();

    // 2. Notification history preserves full tail AND refuses to merge two long logs differing only at the tail!
    let shell = { notifications: [], activeNoticeSeq: 0 };
    shell = recordNotification(
      shell,
      { tone: 'error', text: fullLogA, detail: fullLogA },
      1_700_000_001_000,
    );
    shell = recordNotification(
      shell,
      { tone: 'error', text: fullLogB, detail: fullLogB },
      1_700_000_002_000,
    );
    expect(shell.notifications).toHaveLength(2);
    expect(shell.notifications[0].count).toBe(1);
    expect(shell.notifications[1].count).toBe(1);
    expect(shell.notifications[0].fallbackDetail).toContain(tailErrorB);
    expect(shell.notifications[1].fallbackDetail).toContain(tailErrorA);

    // Render live session items in NotificationCenter -> full tail preserved in <pre> & Copy!
    writeText.mockClear();
    const centerView = render(
      React.createElement(NotificationCenter, {
        items: shell.notifications,
        open: true,
        muted: false,
        hasWorkspace: true,
        hasProblems: false,
        activeRejectionId: null,
        onOpenChange: vi.fn(),
        onToggleMuted: vi.fn(),
        onMarkRead: vi.fn(),
        onMarkAllRead: vi.fn(),
        onRemove: vi.fn(),
        onClearAll: vi.fn(),
        onOpenProblems: vi.fn(),
        onOpenLog: vi.fn(),
        onOpenRejectionDetails: vi.fn(),
      }),
    );
    const popover = centerView.getByTestId('notification-center-popover');
    const items = within(popover).getAllByTestId('notification-item');
    expect(items).toHaveLength(2);
    expect(items[0].querySelector('.notification-item-details pre')?.textContent).toContain(
      tailErrorB,
    );
    expect(items[1].querySelector('.notification-item-details pre')?.textContent).toContain(
      tailErrorA,
    );
    fireEvent.click(within(items[1]).getByRole('button', { name: translate('action.copy') }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(fullLogA));
    centerView.unmount();

    // 3. Cross-session localStorage persistence explicitly marks persistedTruncated and surfaces caption
    writePersistedNotifications(shell.notifications);
    const restored = readPersistedNotifications();
    expect(restored[0].persistedTruncated).toBe(true);
    const persistedCenter = render(
      React.createElement(NotificationCenter, {
        items: restored,
        open: true,
        muted: false,
        hasWorkspace: true,
        hasProblems: false,
        activeRejectionId: null,
        onOpenChange: vi.fn(),
        onToggleMuted: vi.fn(),
        onMarkRead: vi.fn(),
        onMarkAllRead: vi.fn(),
        onRemove: vi.fn(),
        onClearAll: vi.fn(),
        onOpenProblems: vi.fn(),
        onOpenLog: vi.fn(),
        onOpenRejectionDetails: vi.fn(),
      }),
    );
    expect(
      persistedCenter
        .getByTestId('notification-center-popover')
        .querySelector('[data-testid="notice-detail-scope-note"]')?.textContent,
    ).toBe(translate('shell.notifications.detailTruncatedPersisted'));
  });

  test('P2-4: safely handles missing clipboard API, rejected/sync-throwing clipboard writes, and preserves >2,500-char copyPath verbatim', async () => {
    // 1. Missing navigator.clipboard -> does not throw, renders copyFailed status
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    const missingView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'error',
          text: 'Open failed',
          detail: 'org.freedesktop.portal.OpenURI',
          operation: 'open-file-manager',
          copyPath: '/workspace/a.c',
        },
        onDismiss: vi.fn(),
      }),
    );
    expect(() =>
      fireEvent.click(missingView.getByRole('button', { name: translate('action.copyPath') })),
    ).not.toThrow();
    await waitFor(() =>
      expect(missingView.container.textContent).toContain(translate('editor.dialog.copyFailed')),
    );
    missingView.unmount();

    // 2. Rejected Promise & synchronous throw from clipboard.writeText -> both caught cleanly
    const rejectingWrite = vi.fn().mockRejectedValue(new Error('Clipboard permission denied'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: rejectingWrite },
    });
    const rejectView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: { tone: 'error', text: 'Build error', detail: 'stderr' },
        onDismiss: vi.fn(),
      }),
    );
    fireEvent.click(rejectView.getByRole('button', { name: translate('action.copy') }));
    await waitFor(() =>
      expect(rejectView.container.textContent).toContain(translate('editor.dialog.copyFailed')),
    );
    rejectView.unmount();

    const syncThrowWrite = vi.fn(() => {
      throw new Error('Sync clipboard error');
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: syncThrowWrite },
    });
    const syncView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: { tone: 'error', text: 'Build error', detail: 'stderr' },
        onDismiss: vi.fn(),
      }),
    );
    expect(() =>
      fireEvent.click(syncView.getByRole('button', { name: translate('action.copy') })),
    ).not.toThrow();
    await waitFor(() =>
      expect(syncView.container.textContent).toContain(translate('editor.dialog.copyFailed')),
    );
    syncView.unmount();

    // 3. Ultra-long copyPath (>2,500 chars) survives recordNotification + localStorage + NotificationCenter verbatim!
    const longCopyPath =
      '/workspace/' +
      Array.from(
        { length: 130 },
        (_, i) => `nested_ecu_segment_${String(i).padStart(3, '0')}`,
      ).join('/') +
      '/EchoApplication.c';
    expect(longCopyPath.length).toBeGreaterThan(2500);

    const okWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: okWrite },
    });

    const recorded = recordNotification(
      { notifications: [], activeNoticeSeq: 0 },
      {
        tone: 'error',
        text: 'Open failed',
        detail: 'org.freedesktop.portal.OpenURI',
        operation: 'open-file-manager',
        copyPath: longCopyPath,
      },
      1_700_000_010_000,
    );
    expect(recorded.notifications[0].copyPath).toBe(longCopyPath);

    writePersistedNotifications(recorded.notifications);
    const rehydrated = readPersistedNotifications();
    expect(rehydrated[0].copyPath).toBe(longCopyPath);

    const center = render(
      React.createElement(NotificationCenter, {
        items: rehydrated,
        open: true,
        muted: false,
        hasWorkspace: true,
        hasProblems: false,
        activeRejectionId: null,
        onOpenChange: vi.fn(),
        onToggleMuted: vi.fn(),
        onMarkRead: vi.fn(),
        onMarkAllRead: vi.fn(),
        onRemove: vi.fn(),
        onClearAll: vi.fn(),
        onOpenProblems: vi.fn(),
        onOpenLog: vi.fn(),
        onOpenRejectionDetails: vi.fn(),
      }),
    );
    fireEvent.click(
      within(center.getByTestId('notification-center-popover')).getByRole('button', {
        name: translate('action.copyPath'),
      }),
    );
    await waitFor(() => expect(okWrite).toHaveBeenCalledWith(longCopyPath));
  });

  test('preserves #1282 persistent saveErrorNotice across 30s fake timers and catches disconnected retry-save callback', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const onRetrySave = vi.fn();
    const permErr = 'Permission denied (os error 13): /workspace/ecuc.arxml';

    // Disconnected retry callback omits the Retry save action so wiring regressions are caught immediately
    const disconnectedView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'error',
          text: permErr,
          detail: permErr,
          persistent: true,
          operation: 'save',
        },
        noticeId: 'save-err-disconnected',
        noticeSeq: 1,
        onDismiss,
      }),
    );
    expect(disconnectedView.queryByTestId('notice-toast-retry-save')).toBeNull();
    disconnectedView.unmount();

    // Wired retry callback stays persistent past 30s, displays clear zh-CN summary, and invokes onRetrySave
    const wiredView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'error',
          text: permErr,
          detail: permErr,
          persistent: true,
          operation: 'save',
        },
        noticeId: 'save-err-wired',
        noticeSeq: 2,
        onDismiss,
        onRetrySave,
      }),
    );
    const toast = wiredView.getByTestId('workspace-notice-toast');
    expect(toast.getAttribute('data-persistent')).toBe('true');
    expect(toast.getAttribute('data-summary-kind')).toBe('save-permission');
    expect(toast.querySelector('.notice-toast-message')?.textContent).toBe(
      '保存失败，当前目录无写入权限。',
    );
    expect(wiredView.queryByTestId('notice-toast-progress')).toBeNull();
    expect(wiredView.queryByTestId('notice-toast-collapse')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(wiredView.getByTestId('workspace-notice-toast').textContent).toContain(permErr);

    fireEvent.click(wiredView.getByTestId('notice-toast-retry-save'));
    expect(onRetrySave).toHaveBeenCalledTimes(1);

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

describe('Issue #1307 R2 P2-5: real App dual-card persistence, independent dismiss, retry-save, and anti-false-green assertions', () => {
  test('real App mounts exact 1 persistent save-error + 1 open-uri card, dismisses independently, retains dirty state on failed retry, and clears on clean re-save', async () => {
    localStorage.setItem('autra.language', 'zh-CN');
    previewLanguage('zh-CN');

    let hasWorkspace = false;
    let dirty = true;
    let writable = false;
    let saveCalls = 0;
    const targetFile = '/workspace/demo/application/src/EchoApplication.c';
    const baseProj = mockProjection();
    baseProj.sources = [
      {
        sourceId: 'src-echo',
        path: targetFile,
        role: 'application',
        readonly: false,
        sha256: SHA_1,
      },
    ];
    const makeCurrentWorkspace = () =>
      mockWorkspace({
        dirty,
        integrationCandidate: true,
        files: [targetFile],
      });
    const makeCurrentCaps = () =>
      mockCapabilities({
        fingerprint: 'fp-1',
        definitionFingerprint: 'def-1',
        language: 'zh-CN',
        hasWorkspace,
      });
    const reply = (value, reqFp = 'fp-1') => ({
      value,
      inputFingerprint: reqFp,
      capabilities: makeCurrentCaps(),
    });

    mockTauriInvoke = vi.fn(async (cmd, payload = {}) => {
      const reqFp = payload?.fingerprint ?? makeCurrentCaps().fingerprint;
      if (cmd === 'workbench_capabilities') return makeCurrentCaps();
      if (cmd === 'take_pending_external_open') {
        return hasWorkspace ? null : { kind: 'project', paths: ['/workspace/demo/Demo.autra'] };
      }
      if (cmd === 'open_member_project' || cmd === 'open_project') {
        hasWorkspace = true;
        return reply(makeCurrentWorkspace(), reqFp);
      }
      if (cmd === 'workspace_view') {
        return reply(makeCurrentWorkspace(), reqFp);
      }
      if (cmd === 'project_projection') {
        return reply({ ...baseProj, dirty }, reqFp);
      }
      if (cmd === 'inspect_integration') {
        return reply(
          {
            description: null,
            diagnostics: [],
            hostVerification: { applicable: false, summary: 'N/A' },
          },
          reqFp,
        );
      }
      if (cmd === 'testbench_status') {
        return reply(
          {
            state: 'stopped',
            freshness: 'not_built',
            epochMs: 0,
            activeSession: 1,
            canTraces: [],
            udsTraces: [],
          },
          reqFp,
        );
      }
      if (cmd === 'preview_integration_save' || cmd === 'preview_save_project') {
        return reply(
          {
            revision: 'rev-1',
            files: [
              {
                path: '/workspace/demo/ecuc.arxml',
                before: '<A/>',
                after: '<B/>',
                changed: true,
                status: 'changed',
              },
            ],
            diagnostics: [],
          },
          reqFp,
        );
      }
      if (cmd === 'save_integration' || cmd === 'save_project') {
        saveCalls += 1;
        if (!writable) {
          return reply(
            {
              workspace: makeCurrentWorkspace(),
              error: 'Permission denied (os error 13): /workspace/demo/ecuc.arxml',
            },
            reqFp,
          );
        }
        dirty = false;
        return reply({ workspace: makeCurrentWorkspace(), error: null }, reqFp);
      }
      if (cmd === 'open_in_file_manager') {
        throw {
          key: 'backend.desktop.open_file_manager_failed',
          params: {
            path: targetFile,
            error:
              'org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files',
          },
        };
      }
      if (cmd === 'read_project_source') {
        return reply('int main(void) { return 0; }', reqFp);
      }
      return reply(null, reqFp);
    });

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.queryByTestId('toolbar-save')).toBeTruthy());

    // 1. Trigger persistent save failure via Ctrl+S -> exact 1 persistent save-permission card in-flow inside central-workspace
    fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
    await waitFor(() => {
      const toasts = view.getAllByTestId('workspace-notice-toast');
      expect(toasts).toHaveLength(1);
      expect(toasts[0].getAttribute('data-persistent')).toBe('true');
      expect(toasts[0].getAttribute('data-summary-kind')).toBe('save-permission');
      expect(toasts[0].querySelector('.notice-toast-message')?.textContent).toBe(
        '保存失败，当前目录无写入权限。',
      );
      expect(toasts[0].closest('[data-testid="central-workspace"]')).toBeTruthy();
    });
    expect(saveCalls).toBe(1);

    // 2. Click "Retry save" while still read-only -> invokes save IPC again, keeps dirty state & persistent save card!
    fireEvent.click(view.getByTestId('notice-toast-retry-save'));
    await waitFor(() => expect(saveCalls).toBe(2));
    expect(dirty).toBe(true);
    expect(
      view.container.querySelectorAll(
        '[data-testid="workspace-notice-toast"][data-persistent="true"]',
      ),
    ).toHaveLength(1);

    // 3. Trigger OpenURI error via source file context menu / openInFileManager -> exact 2 cards coexist!
    // Open source file tab or invoke open_in_file_manager through source viewer? Let's open source via file tree or tab:
    // Switch tree to files and trigger "Open in file manager" context/action — or open source directly by clicking tree toggle.
    // Even simpler: open source tab via Quick Open (Ctrl+P -> Enter on EchoApplication.c) -> VirtualCodeViewer "Open in file manager" button!
    fireEvent.keyDown(document.body, { key: 'p', code: 'KeyP', ctrlKey: true });
    const paletteInput = await waitFor(() => {
      const el = document.querySelector('[data-testid="command-palette"] input');
      expect(el).toBeTruthy();
      return el;
    });
    fireEvent.change(paletteInput, { target: { value: 'EchoApplication.c' } });
    const sourceOption = await waitFor(() => {
      const items = [
        ...document.querySelectorAll('[data-testid="command-palette"] [role="option"]'),
      ];
      const match = items.find((item) => item.textContent?.includes('EchoApplication.c'));
      expect(match).toBeTruthy();
      return match;
    });
    fireEvent.click(sourceOption);
    const openLabel = translate('action.openInFileManager');
    const openExternalBtn = await waitFor(() => {
      const btn = [...document.querySelectorAll('.source-document button')].find(
        (el) => el.textContent?.trim() === openLabel || el.getAttribute('aria-label') === openLabel,
      );
      expect(btn).toBeTruthy();
      return btn;
    });
    fireEvent.click(openExternalBtn);

    await waitFor(() => {
      const toasts = view.getAllByTestId('workspace-notice-toast');
      expect(toasts).toHaveLength(2);
      const kinds = toasts.map((el) => el.getAttribute('data-summary-kind')).sort();
      expect(kinds).toEqual(['open-uri', 'save-permission']);
    });

    // 4. Independent dismiss: closing OpenURI card leaves persistent save-error card untouched!
    const openUriCard = view.container.querySelector(
      '[data-testid="workspace-notice-toast"][data-summary-kind="open-uri"]',
    );
    fireEvent.click(
      within(openUriCard).getByRole('button', { name: translate('editor.dialog.dismiss') }),
    );
    await waitFor(() => {
      const remaining = view.getAllByTestId('workspace-notice-toast');
      expect(remaining).toHaveLength(1);
      expect(remaining[0].getAttribute('data-summary-kind')).toBe('save-permission');
      expect(remaining[0].getAttribute('data-persistent')).toBe('true');
    });

    // 5. Re-trigger OpenURI, then dismiss persistent save-error card -> OpenURI card stays untouched!
    fireEvent.click(openExternalBtn);
    await waitFor(() => expect(view.getAllByTestId('workspace-notice-toast')).toHaveLength(2));
    const saveCard = view.container.querySelector(
      '[data-testid="workspace-notice-toast"][data-summary-kind="save-permission"]',
    );
    fireEvent.click(
      within(saveCard).getByRole('button', { name: translate('editor.dialog.dismiss') }),
    );
    await waitFor(() => {
      const remaining = view.getAllByTestId('workspace-notice-toast');
      expect(remaining).toHaveLength(1);
      expect(remaining[0].getAttribute('data-summary-kind')).toBe('open-uri');
    });

    // 6. Re-trigger save failure, restore write permission, click Retry save -> clears persistent card & dirty state!
    fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true });
    await waitFor(() => expect(view.getByTestId('notice-toast-retry-save')).toBeTruthy());
    writable = true;
    fireEvent.click(view.getByTestId('notice-toast-retry-save'));
    await waitFor(() => {
      expect(dirty).toBe(false);
      expect(
        view.container.querySelector(
          '[data-testid="workspace-notice-toast"][data-persistent="true"]',
        ),
      ).toBeNull();
      const okToast = view.getByTestId('workspace-notice-toast');
      expect(okToast.getAttribute('data-tone')).toBe('success');
    });
  });

  test('falsifiable negative counterexamples: empty headline, default-expanded, clipped headline, header obstruction, and restore failure all fail loudly', async () => {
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

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1080 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });

    const diagSpec = TOAST_FIXTURE_SPECS['toast-review/diag-openuri-dual'];
    const serializedDiagSpec = {
      expectedCount: diagSpec.expectedCount,
      expectedPersistentCount: diagSpec.expectedPersistentCount,
      expectedKinds: diagSpec.expectedKinds,
      expectedHeadlinePatterns: Object.fromEntries(
        Object.entries(diagSpec.expectedHeadlineByKind).map(([k, re]) => [
          k,
          { source: re.source, flags: re.flags },
        ]),
      ),
      requiredControls: diagSpec.requiredControls,
      bottomControlsAfterScroll: [],
    };

    // Negative A: deleted headline, default-expanded toast, clipped message, and header button obstruction
    document.body.innerHTML = `
      <div class="notice-toast-stack" data-testid="workspace-notice-stack">
        <aside class="notice-toast" data-testid="workspace-notice-toast" data-persistent="true" data-summary-kind="save-permission" data-details-open="true">
          <p class="notice-toast-message"></p>
        </aside>
        <aside class="notice-toast" data-testid="workspace-notice-toast" data-summary-kind="open-uri" data-details-open="false">
          <p class="notice-toast-message">Raw leak ${SHA_1} org.freedesktop.portal.OpenURI</p>
        </aside>
      </div>
      <button type="button" data-testid="diag-export-odx">导出 ODX-D</button>
      <button type="button" data-testid="diag-open-testbench">打开虚拟 ECU 测试台</button>
      <button type="button" data-testid="diag-open-ecuc">在标准模块树中精调</button>
      <button type="button" data-testid="diag-did-implement-callback">实现回调</button>
      <button type="button" data-testid="diag-did-read-testbench">在测试台读取</button>
    `;

    const stack = document.querySelector('[data-testid="workspace-notice-stack"]');
    const toasts = [...document.querySelectorAll('[data-testid="workspace-notice-toast"]')];
    const clippedMsg = toasts[1].querySelector('.notice-toast-message');
    mockRect(clippedMsg, { left: 680, top: 180, right: 880, bottom: 220 });
    Object.defineProperty(clippedMsg, 'clientHeight', { configurable: true, value: 40 });
    Object.defineProperty(clippedMsg, 'scrollHeight', { configurable: true, value: 64 });
    Object.defineProperty(clippedMsg, 'clientWidth', { configurable: true, value: 200 });
    Object.defineProperty(clippedMsg, 'scrollWidth', { configurable: true, value: 200 });

    mockRect(stack, { left: 664, top: 80, right: 1068, bottom: 260 });
    mockRect(toasts[0], { left: 664, top: 80, right: 1068, bottom: 165 });
    mockRect(toasts[1], { left: 664, top: 170, right: 1068, bottom: 340 }); // 170px > 160px
    // Header button overlapped by old fixed top-right toast!
    mockRect(document.querySelector('[data-testid="diag-export-odx"]'), {
      left: 560,
      top: 90,
      right: 650,
      bottom: 118,
    });
    mockRect(document.querySelector('[data-testid="diag-open-testbench"]'), {
      left: 670,
      top: 90,
      right: 850,
      bottom: 118,
    });
    mockRect(document.querySelector('[data-testid="diag-open-ecuc"]'), {
      left: 860,
      top: 90,
      right: 1040,
      bottom: 118,
    });
    mockRect(document.querySelector('[data-testid="diag-did-implement-callback"]'), {
      left: 740,
      top: 600,
      right: 860,
      bottom: 628,
    });
    mockRect(document.querySelector('[data-testid="diag-did-read-testbench"]'), {
      left: 880,
      top: 600,
      right: 1040,
      bottom: 628,
    });

    const origHit = document.elementFromPoint;
    document.elementFromPoint = () => toasts[0];
    try {
      const bad = auditToastLayoutAssertions({
        doc: document,
        win: window,
        fixtureId: 'toast-review/diag-openuri-dual',
        fixtureSpec: serializedDiagSpec,
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
      });
      const categories = new Set(bad.violations.map((v) => v.category));
      expect(categories.has('toast-empty-headline')).toBe(true);
      expect(categories.has('toast-default-expanded')).toBe(true);
      expect(categories.has('toast-collapsed-height')).toBe(true);
      expect(categories.has('toast-headline-clipped')).toBe(true);
      expect(categories.has('toast-expected-keyword-missing')).toBe(true);
      expect(categories.has('toast-raw-sha256-leak')).toBe(true);
      expect(categories.has('toast-raw-openuri-leak')).toBe(true);
      expect(categories.has('toast-obstructs-control')).toBe(true);
      expect(categories.has('toast-blocks-control-hit')).toBe(true);
    } finally {
      document.elementFromPoint = origHit;
    }

    // Negative B: Post-interaction restore failure MUST return a hard violation, never be swallowed!
    const restoreFailure = await assertStateRestored('collapse-details', async () => {
      throw new Error('Details panel stuck open');
    });
    expect(restoreFailure).toMatchObject({
      category: 'toast-restore-failed',
      selector: 'collapse-details',
    });
    expect(restoreFailure.message).toContain('Details panel stuck open');

    // Clean pass: in-flow notice region stacked above header buttons (zero overlap, unclipped, exact count/kinds) -> 0 violations!
    document.body.innerHTML = `
      <div class="notice-toast-stack" data-testid="workspace-notice-stack">
        <aside class="notice-toast" data-testid="workspace-notice-toast" data-persistent="true" data-summary-kind="save-permission" data-details-open="false">
          <p class="notice-toast-message">保存失败，当前目录无写入权限。</p>
        </aside>
        <aside class="notice-toast" data-testid="workspace-notice-toast" data-summary-kind="open-uri" data-details-open="false">
          <p class="notice-toast-message">无法唤起系统文件管理器或关联程序，请手动打开：…/src/EchoApplication.c</p>
        </aside>
      </div>
      <button type="button" data-testid="diag-export-odx">导出 ODX-D</button>
      <button type="button" data-testid="diag-open-testbench">打开虚拟 ECU 测试台</button>
      <button type="button" data-testid="diag-open-ecuc">在标准模块树中精调</button>
      <button type="button" data-testid="diag-did-implement-callback">实现回调</button>
      <button type="button" data-testid="diag-did-read-testbench">在测试台读取</button>
    `;
    const okStack = document.querySelector('[data-testid="workspace-notice-stack"]');
    const okToasts = [...document.querySelectorAll('[data-testid="workspace-notice-toast"]')];
    mockRect(okStack, { left: 54, top: 76, right: 1068, bottom: 204 });
    mockRect(okToasts[0], { left: 66, top: 82, right: 1056, bottom: 138 }); // 56px <= 160px
    mockRect(okToasts[1], { left: 66, top: 144, right: 1056, bottom: 198 }); // 54px <= 160px
    for (const toast of okToasts) {
      const msgEl = toast.querySelector('.notice-toast-message');
      mockRect(msgEl, { left: 160, top: 90, right: 860, bottom: 112 });
      Object.defineProperty(msgEl, 'clientHeight', { configurable: true, value: 22 });
      Object.defineProperty(msgEl, 'scrollHeight', { configurable: true, value: 22 });
      Object.defineProperty(msgEl, 'clientWidth', { configurable: true, value: 700 });
      Object.defineProperty(msgEl, 'scrollWidth', { configurable: true, value: 700 });
    }
    const headerBtns = [
      document.querySelector('[data-testid="diag-export-odx"]'),
      document.querySelector('[data-testid="diag-open-testbench"]'),
      document.querySelector('[data-testid="diag-open-ecuc"]'),
      document.querySelector('[data-testid="diag-did-implement-callback"]'),
      document.querySelector('[data-testid="diag-did-read-testbench"]'),
    ];
    mockRect(headerBtns[0], { left: 560, top: 224, right: 650, bottom: 252 });
    mockRect(headerBtns[1], { left: 660, top: 224, right: 840, bottom: 252 });
    mockRect(headerBtns[2], { left: 850, top: 224, right: 1040, bottom: 252 });
    mockRect(headerBtns[3], { left: 740, top: 600, right: 860, bottom: 628 });
    mockRect(headerBtns[4], { left: 880, top: 600, right: 1040, bottom: 628 });

    document.elementFromPoint = (x, y) =>
      headerBtns.find((btn) => {
        const r = btn.getBoundingClientRect();
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      }) || document.body;
    try {
      const clean = auditToastLayoutAssertions({
        doc: document,
        win: window,
        fixtureId: 'toast-review/diag-openuri-dual',
        fixtureSpec: serializedDiagSpec,
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
      });
      expect(clean.violations).toEqual([]);
      expect(clean.toastCount).toBe(2);
      expect(clean.checkedControls).toBe(5);
    } finally {
      document.elementFromPoint = origHit;
    }

    // Negative C (P2-1): Hidden (`display: none` / 0px) headline, partially clipped control outside
    // `.document-content`, and crushed `.document-content` (`0px`) with open bottom drawer MUST fail!
    document.body.innerHTML = `
      <section class="central-workspace">
        <div class="notice-toast-stack" data-testid="workspace-notice-stack">
          <aside class="notice-toast" data-testid="workspace-notice-toast" data-persistent="true" data-summary-kind="save-permission" data-details-open="false">
            <p class="notice-toast-message" style="display: none">保存失败，当前目录无写入权限。</p>
          </aside>
          <aside class="notice-toast" data-testid="workspace-notice-toast" data-summary-kind="open-uri" data-details-open="false">
            <p class="notice-toast-message">无法唤起系统文件管理器或关联程序，请手动打开：…/src/EchoApplication.c</p>
          </aside>
        </div>
        <div class="document-content">
          <button type="button" data-testid="diag-export-odx">导出 ODX-D</button>
          <button type="button" data-testid="diag-open-testbench">打开虚拟 ECU 测试台</button>
          <button type="button" data-testid="diag-open-ecuc">在标准模块树中精调</button>
        </div>
        <section class="bottom-tools is-open"></section>
      </section>
    `;
    const negStack = document.querySelector('[data-testid="workspace-notice-stack"]');
    const negToasts = [...document.querySelectorAll('[data-testid="workspace-notice-toast"]')];
    const negDocContent = document.querySelector('.document-content');
    mockRect(negStack, { left: 54, top: 76, right: 1068, bottom: 204 });
    mockRect(negToasts[0], { left: 66, top: 82, right: 1056, bottom: 138 });
    mockRect(negToasts[1], { left: 66, top: 144, right: 1056, bottom: 198 });
    const visibleMsg = negToasts[1].querySelector('.notice-toast-message');
    mockRect(visibleMsg, { left: 160, top: 150, right: 860, bottom: 172 });
    Object.defineProperty(visibleMsg, 'clientHeight', { configurable: true, value: 22 });
    Object.defineProperty(visibleMsg, 'scrollHeight', { configurable: true, value: 22 });
    Object.defineProperty(visibleMsg, 'clientWidth', { configurable: true, value: 700 });
    Object.defineProperty(visibleMsg, 'scrollWidth', { configurable: true, value: 700 });
    // Crushed `.document-content` (height 40px < 160px) and partially clipped button extending past bottom
    mockRect(negDocContent, { left: 54, top: 204, right: 1068, bottom: 244 });
    const negBtns = [
      document.querySelector('[data-testid="diag-export-odx"]'),
      document.querySelector('[data-testid="diag-open-testbench"]'),
      document.querySelector('[data-testid="diag-open-ecuc"]'),
    ];
    mockRect(negBtns[0], { left: 560, top: 210, right: 650, bottom: 238 });
    mockRect(negBtns[1], { left: 660, top: 210, right: 840, bottom: 268 }); // extends 24px past docContent bottom!
    mockRect(negBtns[2], { left: 850, top: 210, right: 1040, bottom: 238 });
    document.elementFromPoint = () => negBtns[0];
    try {
      const negAudit = auditToastLayoutAssertions({
        doc: document,
        win: window,
        fixtureId: 'toast-review/diag-openuri-dual',
        fixtureSpec: serializedDiagSpec,
        maxCollapsedHeightPx: TOAST_MAX_COLLAPSED_HEIGHT_PX,
      });
      const negCats = new Set(negAudit.violations.map((v) => v.category));
      expect(negCats.has('toast-headline-invisible')).toBe(true);
      expect(negCats.has('toast-document-content-crushed')).toBe(true);
      expect(negCats.has('toast-target-control-missing')).toBe(true);
    } finally {
      document.elementFromPoint = origHit;
    }

    // Negative D (P2-1): Disabled button on a `trialClick: true` control MUST NEVER count as passed!
    const fakeDisabledPage = {
      locator: () => ({
        count: async () => 1,
        nth: () => ({
          isVisible: async () => true,
          evaluate: async () => true, // simulates `disabled` or `aria-disabled="true"`
          click: async () => {},
        }),
      }),
    };
    const disabledViolations = await runTrialClicks(fakeDisabledPage, [
      {
        selector: '[data-testid="diag-export-odx"]',
        minCount: 1,
        label: 'Diagnostics Export ODX-D header button',
        trialClick: true,
      },
    ]);
    expect(disabledViolations.some((v) => v.category === 'toast-trial-click-disabled')).toBe(true);
    expect(disabledViolations.some((v) => v.category === 'toast-trial-click-missing')).toBe(true);
  });

  test('P2-2/P2-3/P2-4/P1-2: flat-array bare signal_overlap isolation, case/space compile dedupe, SaveConfig.c boundary, process scope note, and portal cancel', () => {
    previewLanguage('zh-CN');

    // P2-2: Flat array where a bare `signal_overlap` (no own diagnostic context!) immediately
    // follows an explicit non-overlap `LIMIT_ERROR` diagnostic for FrameA MUST NOT borrow FrameA!
    const projection = mockProjection({
      objects: [
        {
          objectId: 'pdu-a',
          shortName: 'FrameA',
          path: '/Configuration/Com/Config/FrameA',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
        },
      ],
    });
    const flatBareOverlapAst = [
      {
        key: 'backend.arxml.changes.configuration_diagnostic_context',
        params: {
          code: 'LIMIT_ERROR',
          rule_id: 'native.definition.LIMIT_ERROR',
          scope: '"definition"',
          severity: '"error"',
          file: '/workspace/ecuc.arxml',
          source_id: SHA_1,
          path: '/Configuration/Com/Config/FrameA',
          object_id: 'pdu-a',
          field_id: 'f-limit',
        },
      },
      // Diagnostic B has NO configuration_diagnostic_context node at all!
      { key: 'backend.definitions.validation.signal_overlap', params: {} },
      '8:16:16:16:false:false:[16, 17, 18, 19, 20, 21, 22, 23]',
    ];
    const bareSummary = summarizeBitOverlapFromAst(flatBareOverlapAst, projection);
    expect(bareSummary).not.toBeNull();
    const renderedBare = localize(bareSummary);
    expect(renderedBare).not.toContain('FrameA');
    expect(renderedBare).toContain('信号位重叠');

    // P2-3: Compile dedupe preserves exact path case and internal spaces (Linux case-sensitivity)
    const exactDupLog = [
      "/workspace/src/A.c:10:5: error: expected ';'",
      "/workspace/src/A.c:10:5: error: expected ';'",
    ].join('\n');
    const exactDup = summarizeNoticeContent(exactDupLog);
    expect(exactDup.kind).toBe('compile');
    expect(exactDup.headline).not.toContain('已识别 2 条诊断');

    const caseDiffLog = [
      "/workspace/src/A.c:10:5: error: expected ';'",
      "/workspace/src/a.c:10:5: error: expected ';'",
    ].join('\n');
    const caseDiff = summarizeNoticeContent(caseDiffLog);
    expect(caseDiff.kind).toBe('compile');
    expect(caseDiff.headline).toContain('已识别 2 条诊断');

    const spaceDiffLog = [
      "/workspace/my dir/A.c:10:5: error: expected ';'",
      "/workspace/my  dir/A.c:10:5: error: expected ';'",
    ].join('\n');
    const spaceDiff = summarizeNoticeContent(spaceDiffLog);
    expect(spaceDiff.kind).toBe('compile');
    expect(spaceDiff.headline).toContain('已识别 2 条诊断');

    // P2-4: `SaveConfig.c:42:5: fatal error: config.h: Permission denied` MUST stay `compile`,
    // NEVER misclassified as save-permission!
    const saveConfigCompile = summarizeNoticeContent(
      '/workspace/src/SaveConfig.c:42:5: fatal error: config.h: Permission denied',
    );
    expect(saveConfigCompile.kind).toBe('compile');
    expect(saveConfigCompile.isProcessOutput).toBe(true);
    expect(saveConfigCompile.headline).toContain(
      'SaveConfig.c:42:5: fatal error: config.h: Permission denied',
    );
    expect(saveConfigCompile.headline).not.toContain('保存失败');

    // P2-4: `os error 50` must NOT trigger `os error 5` word-boundary permission regex
    const osError50 = summarizeNoticeContent('保存失败：os error 50 unknown status', undefined, {
      operation: 'save',
      persistent: true,
    });
    expect(osError50.kind).not.toBe('save-permission');

    // P2-4: Authentic save permission failure (`os error 5` / `Permission denied`) -> `save-permission`
    const genuineSavePerm = summarizeNoticeContent('Access is denied (os error 5)', undefined, {
      operation: 'save',
      persistent: true,
    });
    expect(genuineSavePerm.kind).toBe('save-permission');
    expect(genuineSavePerm.isProcessOutput).toBe(false);
    expect(genuineSavePerm.headline).toBe('保存失败，当前目录无写入权限。');

    // P2-4: Non-process error toast omits stream-tail caption; compile error toast renders it!
    const nonProcessView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'error',
          text: 'Permission denied (os error 13): /workspace/ecuc.arxml',
          persistent: true,
          operation: 'save',
        },
        onDismiss: () => {},
      }),
    );
    expect(nonProcessView.queryByTestId('notice-detail-scope-note')).toBeNull();
    nonProcessView.unmount();

    const processView = render(
      React.createElement(WorkspaceNoticeToast, {
        notice: {
          tone: 'error',
          text: 'command=["ninja"]\nstdout:\n/workspace/EchoApplication.c:42:5: error: bad',
          operation: 'compile',
        },
        onDismiss: () => {},
      }),
    );
    expect(processView.getByTestId('notice-detail-scope-note').textContent).toBe(
      translate('shell.notifications.detailFullReturned'),
    );
    processView.unmount();

    // P1-2: User-cancelled OpenURI portal response (`response=1`) renders calm cancelled notice
    const cancelErr = {
      key: 'backend.desktop.open_file_manager_failed',
      params: {
        path: '/workspace/src/EchoApplication.c',
        error: 'portal OpenDirectory request cancelled by user (response=1)',
      },
    };
    expect(isOpenFileManagerCancelled(cancelErr)).toBe(true);
    const cancelSummary = summarizeNoticeContent(
      '无法在文件管理器中打开 /workspace/src/EchoApplication.c：portal OpenDirectory request cancelled by user (response=1)',
      undefined,
      {
        operation: 'open-file-manager',
        errorKey: 'backend.desktop.open_file_manager_failed',
        copyPath: '/workspace/src/EchoApplication.c',
      },
    );
    expect(cancelSummary.headline).toContain('已取消在文件管理器中打开');
    expect(cancelSummary.headline).not.toContain('无法唤起系统文件管理器');
    expect(cancelSummary.copyPath).toBe('/workspace/src/EchoApplication.c');
  });

  test('P1-3: PanelResizeHandle dynamically clamps bottom tools max-height for expanded in-flow notices without overwriting user preference', async () => {
    const view = render(
      React.createElement(
        'div',
        { className: 'app-shell', style: { '--panel-tools-height': '387px' } },
        React.createElement(
          'section',
          { className: 'central-workspace' },
          React.createElement('div', { className: 'document-tabs-shell' }),
          React.createElement('div', { className: 'notice-toast-stack' }),
          React.createElement('div', { className: 'document-content' }),
          React.createElement(
            'section',
            { className: 'bottom-tools is-open' },
            React.createElement(PanelResizeHandle, { kind: 'tools' }),
            React.createElement('div', { className: 'tool-header' }),
            React.createElement('div', { className: 'tool-content' }),
          ),
        ),
      ),
    );

    const shell = view.container.querySelector('.app-shell');
    const workspace = view.container.querySelector('.central-workspace');
    const tabs = view.container.querySelector('.document-tabs-shell');
    const noticeStack = view.container.querySelector('.notice-toast-stack');
    const toolHeader = view.container.querySelector('.tool-header');
    const toolContent = view.container.querySelector('.tool-content');

    Object.defineProperty(workspace, 'clientWidth', { configurable: true, value: 1012 });
    Object.defineProperty(workspace, 'clientHeight', { configurable: true, value: 646 });
    const setRect = (el, width, height) => {
      const r = { width, height, top: 0, left: 0, right: width, bottom: height };
      el.getClientRects = () => [r];
      el.getBoundingClientRect = () => r;
    };
    setRect(tabs, 1012, 36);
    setRect(noticeStack, 1012, 220); // expanded dual notice capped at 220px
    setRect(toolHeader, 1012, 30);
    setRect(toolContent, 1012, 387);

    // Trigger recalculation via keyboard resize observation
    const sep = view.getByRole('separator');
    fireEvent.keyDown(sep, { key: 'End' });

    await waitFor(() => {
      // 646 - 36 (tabs) - 220 (notices) - 30 (tool header) - 180 (min doc height) = 180px!
      const clampedMax = Number.parseInt(
        shell.style.getPropertyValue('--panel-tools-max-height'),
        10,
      );
      expect(clampedMax).toBeLessThanOrEqual(180);
      expect(clampedMax).toBeGreaterThanOrEqual(160);
    });

    // Now simulate user preference set to 387px BEFORE notices unmount -> unmounting notice stack
    // restores `--panel-tools-max-height` back to 60% (`387px`) without clobbering user's `--panel-tools-height`!
    shell.style.setProperty('--panel-tools-height', '387px');
    noticeStack.remove();

    await waitFor(() => {
      const restoredMax = Number.parseInt(
        shell.style.getPropertyValue('--panel-tools-max-height'),
        10,
      );
      expect(restoredMax).toBeGreaterThanOrEqual(380);
      expect(shell.style.getPropertyValue('--panel-tools-height')).toBe('387px');
    });
  });

  test('R4 P2-1: PanelResizeHandle unobserves removed notice nodes across mount/remount cycles and clears root --panel-tools-max-height on unmount while preserving --panel-tools-height', async () => {
    const activeObserved = new Set();
    const unobservedLog = [];
    const OriginalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class SpyResizeObserver {
      observe(el) {
        activeObserved.add(el);
      }
      unobserve(el) {
        activeObserved.delete(el);
        unobservedLog.push(el);
      }
      disconnect() {
        activeObserved.clear();
      }
    };

    try {
      const view = render(
        React.createElement(
          'div',
          { className: 'app-shell', style: { '--panel-tools-height': '387px' } },
          React.createElement(
            'section',
            { className: 'central-workspace' },
            React.createElement('div', { className: 'document-tabs-shell' }),
            React.createElement('div', { className: 'document-content' }),
            React.createElement(
              'section',
              { className: 'bottom-tools is-open' },
              React.createElement(PanelResizeHandle, { kind: 'tools' }),
              React.createElement('div', { className: 'tool-header' }),
              React.createElement('div', { className: 'tool-content' }),
            ),
          ),
        ),
      );

      const shell = view.container.querySelector('.app-shell');
      const workspace = view.container.querySelector('.central-workspace');
      const tabs = view.container.querySelector('.document-tabs-shell');
      const docContent = view.container.querySelector('.document-content');
      const toolHeader = view.container.querySelector('.tool-header');
      const toolContent = view.container.querySelector('.tool-content');
      Object.defineProperty(workspace, 'clientWidth', { configurable: true, value: 1012 });
      Object.defineProperty(workspace, 'clientHeight', { configurable: true, value: 646 });
      const setRect = (el, w, h) => {
        const r = { width: w, height: h, top: 0, left: 0, right: w, bottom: h };
        el.getClientRects = () => [r];
        el.getBoundingClientRect = () => r;
      };
      setRect(tabs, 1012, 36);
      setRect(toolHeader, 1012, 30);
      setRect(toolContent, 1012, 230);

      // Cycle 1: mount notice #1 -> observed; remove notice #1 -> unobserved & deleted from active set
      const notice1 = document.createElement('div');
      notice1.className = 'notice-toast-stack';
      setRect(notice1, 1012, 138);
      workspace.insertBefore(notice1, docContent);
      await waitFor(() => expect(activeObserved.has(notice1)).toBe(true));

      notice1.remove();
      await waitFor(() => {
        expect(activeObserved.has(notice1)).toBe(false);
        expect(unobservedLog).toContain(notice1);
      });

      // Cycle 2: mount notice #2 -> ONLY notice #2 is observed (notice #1 stays gone!)
      const notice2 = document.createElement('div');
      notice2.className = 'notice-toast-stack';
      setRect(notice2, 1012, 220);
      workspace.insertBefore(notice2, docContent);
      await waitFor(() => {
        expect(activeObserved.has(notice2)).toBe(true);
        expect(activeObserved.has(notice1)).toBe(false);
      });

      // Trigger sync to publish root `--panel-tools-max-height`, then remove notice #2
      fireEvent.keyDown(view.getByRole('separator'), { key: 'End' });
      await waitFor(() =>
        expect(shell.style.getPropertyValue('--panel-tools-max-height')).toMatch(/^\d+px$/),
      );
      shell.style.setProperty('--panel-tools-height', '387px');
      notice2.remove();
      await waitFor(() => {
        expect(activeObserved.has(notice2)).toBe(false);
        expect(unobservedLog).toContain(notice2);
      });

      // Unmount handle -> root `--panel-tools-max-height` & inline `max-height` are cleared,
      // while user preferred `--panel-tools-height` is strictly preserved!
      view.unmount();
      expect(shell.style.getPropertyValue('--panel-tools-max-height')).toBe('');
      expect(toolContent.style.maxHeight).toBe('');
      expect(shell.style.getPropertyValue('--panel-tools-height')).toBe('387px');
      expect(activeObserved.size).toBe(0);
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
    }
  });

  test('R4 P2-2: falsifiable negative counterexamples for drawer 4 header roles, expectDisabled enforcement, workspace bottom overflow, and height restoration', () => {
    const commSpec = TOAST_FIXTURE_SPECS['toast-review/comm-bit-overlap-dual'];
    const drawerControls = selectDrawerControls(commSpec);

    // Must explicitly select ALL 4 Communication header roles (incl. both testid import buttons) + .batch-bar!
    const drawerSelectors = drawerControls.map((c) => c.selector);
    expect(drawerSelectors).toContain('[data-testid="comm-dbc-delta-btn"]');
    expect(drawerSelectors).toContain('[data-testid="comm-import-ldf-btn"]');
    expect(drawerSelectors.filter((s) => s.includes('.comm-page-header'))).toHaveLength(2);
    expect(drawerSelectors).toContain('.batch-bar button');
    expect(drawerControls.filter((c) => c.role === 'header')).toHaveLength(4);

    const mockRect = (el, { left, top, right, bottom }) => {
      const rect = {
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
      };
      el.getBoundingClientRect = () => rect;
    };

    // Build drawer-mode DOM with 3 falsifiable bugs injected:
    //  ① Missing `[data-testid="comm-import-ldf-btn"]` ONLY in drawer state -> `toast-target-control-missing`
    //  ② `[data-testid="comm-dbc-delta-btn"]` is mistakenly ENABLED despite `expectDisabled: true` -> `toast-expected-disabled-control-enabled`
    //  ③ `.tool-content` extends 40px past `.central-workspace` bottom -> `toast-tools-overflow-workspace`
    document.body.innerHTML = `
      <section class="central-workspace">
        <div class="notice-toast-stack" data-testid="workspace-notice-stack">
          <aside class="notice-toast" data-testid="workspace-notice-toast" data-persistent="true" data-summary-kind="save-permission" data-details-open="false">
            <p class="notice-toast-message">保存失败，当前目录无写入权限。</p>
          </aside>
          <aside class="notice-toast" data-testid="workspace-notice-toast" data-summary-kind="bit-overlap" data-details-open="true">
            <p class="notice-toast-message">信号位重叠：ChassisTelemetryFdRx 中 VehicleWheelSpeedFL / YawRateOverlapSensor 在位 16–23 冲突。</p>
          </aside>
        </div>
        <div class="document-content">
          <div class="comm-page-header">
            <button type="button" data-testid="comm-dbc-delta-btn">导入 / 更新 DBC</button>
            <button type="button" data-testid="comm-export-dbc-btn">按通道导出 DBC</button>
            <button type="button" data-testid="comm-ecuc-btn">在标准模块树中精调</button>
          </div>
          <div class="batch-bar">
            <button type="button">预览更改</button>
            <button type="button">还原更改</button>
          </div>
        </div>
        <section class="bottom-tools is-open">
          <div class="tool-content"></div>
        </section>
      </section>
    `;

    const ws = document.querySelector('.central-workspace');
    const stack = document.querySelector('[data-testid="workspace-notice-stack"]');
    const toasts = [...document.querySelectorAll('[data-testid="workspace-notice-toast"]')];
    const docContent = document.querySelector('.document-content');
    const bottomTools = document.querySelector('.bottom-tools');
    const toolContent = document.querySelector('.tool-content');
    mockRect(ws, { left: 54, top: 40, right: 1066, bottom: 692 });
    mockRect(stack, { left: 54, top: 76, right: 1066, bottom: 296 });
    mockRect(toasts[0], { left: 64, top: 82, right: 1056, bottom: 140 });
    mockRect(toasts[1], { left: 64, top: 145, right: 1056, bottom: 290 });
    for (const toast of toasts) {
      const msg = toast.querySelector('.notice-toast-message');
      mockRect(msg, { left: 160, top: 90, right: 860, bottom: 112 });
      Object.defineProperty(msg, 'clientHeight', { configurable: true, value: 22 });
      Object.defineProperty(msg, 'scrollHeight', { configurable: true, value: 22 });
      Object.defineProperty(msg, 'clientWidth', { configurable: true, value: 700 });
      Object.defineProperty(msg, 'scrollWidth', { configurable: true, value: 700 });
    }
    mockRect(docContent, { left: 54, top: 296, right: 1066, bottom: 476 }); // 180px >= 160px
    // Overflow past workspace bottom (732 > 692)!
    mockRect(bottomTools, { left: 54, top: 476, right: 1066, bottom: 732 });
    mockRect(toolContent, { left: 54, top: 506, right: 1066, bottom: 732 });

    const dbcBtn = document.querySelector('[data-testid="comm-dbc-delta-btn"]');
    const exportBtn = document.querySelector('[data-testid="comm-export-dbc-btn"]');
    const ecucBtn = document.querySelector('[data-testid="comm-ecuc-btn"]');
    const batchBtns = [...document.querySelectorAll('.batch-bar button')];
    mockRect(dbcBtn, { left: 500, top: 304, right: 620, bottom: 332 });
    mockRect(exportBtn, { left: 630, top: 304, right: 760, bottom: 332 });
    mockRect(ecucBtn, { left: 770, top: 304, right: 900, bottom: 332 });
    mockRect(batchBtns[0], { left: 820, top: 430, right: 910, bottom: 458 });
    mockRect(batchBtns[1], { left: 920, top: 430, right: 1010, bottom: 458 });

    const allBtns = [dbcBtn, exportBtn, ecucBtn, ...batchBtns];
    const origHit = document.elementFromPoint;
    document.elementFromPoint = (x, y) =>
      allBtns.find((b) => {
        const r = b.getBoundingClientRect();
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      }) || document.body;

    // jsdom-safe drawer controls mirroring the 4 header roles + .batch-bar
    const jsdomDrawerSpec = {
      expectedCount: 2,
      expectedPersistentCount: 1,
      expectedKinds: ['save-permission', 'bit-overlap'],
      expectedHeadlinePatterns: {},
      requiredControls: [
        drawerControls[0], // [data-testid="comm-dbc-delta-btn"] expectDisabled: true
        drawerControls[1], // [data-testid="comm-import-ldf-btn"] (MISSING from DOM!)
        {
          role: 'header',
          selector: '[data-testid="comm-export-dbc-btn"]',
          minCount: 1,
          label: 'Export DBC',
          trialClick: true,
        },
        {
          role: 'header',
          selector: '[data-testid="comm-ecuc-btn"]',
          minCount: 1,
          label: 'ECUC',
          trialClick: true,
        },
        drawerControls[4], // .batch-bar button
      ],
    };

    try {
      const badDrawer = auditToastLayoutAssertions({
        doc: document,
        win: window,
        fixtureId: 'toast-review/comm-bit-overlap-dual',
        allowExpandedDetails: true,
        fixtureSpec: jsdomDrawerSpec,
        protectedSelectors: ['.comm-page-header button', '.batch-bar button'],
      });
      const cats = new Set(badDrawer.violations.map((v) => v.category));
      expect(cats.has('toast-target-control-missing')).toBe(true);
      expect(cats.has('toast-expected-disabled-control-enabled')).toBe(true);
      expect(cats.has('toast-tools-overflow-workspace')).toBe(true);
    } finally {
      document.elementFromPoint = origHit;
    }

    // ④ Negative counterexample: Drawer height FAILS to restore after notices are removed -> hard failure!
    const stuckViolations = verifyDrawerHeightRestoration({
      preferredHeight: 390,
      actualPreferredCssVar: '390px',
      expectedNoNoticeHeight: 390,
      expandedDualNoticeHeight: 185,
      restoredNoNoticeHeight: 185, // stayed stuck at clamped 185px instead of restoring to ~390px!
      workspaceBottom: 692,
      toolContentBottom: 692,
      documentContentHeight: 400,
    });
    expect(stuckViolations.some((v) => v.category === 'toast-tools-height-not-restored')).toBe(
      true,
    );

    // Clean pass for verifyDrawerHeightRestoration:
    const okRestore = verifyDrawerHeightRestoration({
      preferredHeight: 390,
      actualPreferredCssVar: '390px',
      expectedNoNoticeHeight: 390,
      expandedDualNoticeHeight: 185,
      restoredNoNoticeHeight: 390,
      workspaceBottom: 692,
      toolContentBottom: 692,
      documentContentHeight: 196,
    });
    expect(okRestore).toEqual([]);
  });
});
