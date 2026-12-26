// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { CODE_LINE_HEIGHT, VirtualCodeViewer } from '../src/shared/ui/VirtualCodeViewer';
import { detectCodeLanguage, tokenizeCodeLine } from '../src/shared/ui/codeHighlight';
import { computeFileDiff } from '../src/features/delivery/diffEngine';
import { GenerationPreviewViewer } from '../src/features/delivery/GenerationPreviewViewer';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  previewLanguage('system');
});

test('VirtualCodeViewer virtual-slices 50,000 lines (>1M chars) without 40k paging and updates window on scroll', () => {
  previewLanguage('zh-CN');
  const lines = Array.from(
    { length: 50_000 },
    (_, idx) => `  <VALUE id="${idx + 1}">SignalPayload_${idx + 1}</VALUE>`,
  );
  const bigText = lines.join('\n');
  expect(bigText.length).toBeGreaterThan(1_000_000);

  const view = render(
    React.createElement(VirtualCodeViewer, {
      text: bigText,
      filePath: '/workspace/services.arxml',
      title: 'services.arxml',
      label: '完整原文',
    }),
  );

  // Zero 40k chunked paging UI
  expect(view.container.textContent).not.toContain('上一段');
  expect(view.container.textContent).not.toContain('下一段');
  expect(view.container.textContent).not.toContain('40000');

  // Only a small virtualized slice of rows is rendered in the DOM
  const renderedRows = view.container.querySelectorAll('.vcv-row');
  expect(renderedRows.length).toBeGreaterThan(10);
  expect(renderedRows.length).toBeLessThan(120);
  expect(renderedRows[0].getAttribute('data-line')).toBe('1');
  expect(view.getByTestId('virtual-code-viewer').getAttribute('data-language')).toBe('xml');
  expect(view.container.querySelector('.vcv-tok-tag')).not.toBeNull();

  // Scrolling far down renders lines around the new scroll position
  const viewport = view.getByTestId('vcv-viewport');
  viewport.scrollTop = 25_000 * CODE_LINE_HEIGHT;
  fireEvent.scroll(viewport);

  const scrolledRows = view.container.querySelectorAll('.vcv-row');
  expect(scrolledRows.length).toBeLessThan(120);
  const lineNumbers = [...scrolledRows].map((row) => Number(row.getAttribute('data-line')));
  expect(lineNumbers.some((ln) => ln >= 24_995 && ln <= 25_015)).toBe(true);
});

test('VirtualCodeViewer supports Ctrl+F search, match counter, Next/Prev jump, Escape close, and full-text copy', () => {
  previewLanguage('zh-CN');
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  const lines = Array.from({ length: 400 }, (_, i) => {
    if (i === 5) return 'const uint32 CAN_TARGET_ID = 0x320u;';
    if (i === 180) return 'const uint32 CAN_TARGET_ID = 0x321u;';
    if (i === 350) return 'const uint32 CAN_TARGET_ID = 0x7DFu;';
    return `/* line ${i + 1} */ uint8 placeholder_${i + 1} = 0u;`;
  });
  const source = lines.join('\n');

  const view = render(
    React.createElement(VirtualCodeViewer, {
      text: source,
      filePath: 'generated/src/CanIf_PBcfg.c',
      title: 'CanIf_PBcfg.c',
      label: '源码',
    }),
  );

  // Search panel starts collapsed with aria-hidden & inert (CollapsiblePanel invariant)
  const searchPanel = view.container.querySelector('.vcv-search-panel');
  expect(searchPanel.getAttribute('data-open')).toBe('false');
  expect(searchPanel.getAttribute('aria-hidden')).toBe('true');
  expect(searchPanel.hasAttribute('inert')).toBe(true);

  // Ctrl+F opens search panel
  fireEvent.keyDown(view.getByTestId('vcv-viewport'), { key: 'f', ctrlKey: true });
  expect(searchPanel.getAttribute('data-open')).toBe('true');
  expect(searchPanel.hasAttribute('inert')).toBe(false);

  const input = view.getByTestId('vcv-search-input');
  fireEvent.change(input, { target: { value: 'CAN_TARGET_ID' } });
  expect(view.getByTestId('vcv-search-count').textContent).toBe('当前第 1 / 共 3 处匹配');

  // Jump to next match (line 181) and verify scroll positioning & active match highlight
  fireEvent.click(view.getByTestId('vcv-search-next'));
  expect(view.getByTestId('vcv-search-count').textContent).toBe('当前第 2 / 共 3 处匹配');
  expect(view.container.querySelector('.vcv-row[data-line="181"]')).not.toBeNull();
  expect(view.container.querySelector('.vcv-match.is-active')?.textContent).toBe('CAN_TARGET_ID');

  // Enter jumps to 3rd match (line 351), Shift+Enter jumps back to 2nd match
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(view.getByTestId('vcv-search-count').textContent).toBe('当前第 3 / 共 3 处匹配');
  expect(view.container.querySelector('.vcv-row[data-line="351"]')).not.toBeNull();

  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  expect(view.getByTestId('vcv-search-count').textContent).toBe('当前第 2 / 共 3 处匹配');

  // Escape closes search panel
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(searchPanel.getAttribute('data-open')).toBe('false');

  // Copy full content copies complete text
  fireEvent.click(view.getByRole('button', { name: translate('editor.codeViewer.copyFull') }));
  expect(writeText).toHaveBeenCalledWith(source);
});

test('VirtualCodeViewer gracefully degrades extreme large files (> threshold) with notice, full copy, and Load All', () => {
  previewLanguage('en');
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  const hugeLines = Array.from({ length: 1200 }, (_, i) => `Line ${i + 1}: ${'A'.repeat(40)}`);
  const hugeText = hugeLines.join('\n');

  const view = render(
    React.createElement(VirtualCodeViewer, {
      text: hugeText,
      filePath: 'huge.arxml',
      label: 'Huge source',
      largeFileThreshold: 10_000,
      largeFilePreviewChars: 2_000,
    }),
  );

  // Shows gentle one-time large file notice and slices cleanly on line boundaries
  expect(view.getByTestId('vcv-large-file-banner')).toBeTruthy();
  const initialLineMeta = view.container.querySelector('.vcv-meta').textContent;
  expect(initialLineMeta).not.toBe('1200 lines');

  // Copy still copies the entire un-sliced content
  fireEvent.click(view.getByRole('button', { name: translate('editor.codeViewer.copyFull') }));
  expect(writeText).toHaveBeenCalledWith(hugeText);

  // Clicking Load all loads all 1200 lines into the virtual scroll viewport
  fireEvent.click(view.getByTestId('vcv-load-all'));
  expect(view.queryByTestId('vcv-large-file-banner')).toBeNull();
  expect(view.container.querySelector('.vcv-meta').textContent).toBe('1200 lines');
});

test('codeHighlight detects languages and tokenizes XML, C, CMake, and JSON safely', () => {
  expect(detectCodeLanguage('services.arxml')).toBe('xml');
  expect(detectCodeLanguage('generated/src/Com_PBcfg.c')).toBe('c');
  expect(detectCodeLanguage('CMakeLists.txt')).toBe('cmake');
  expect(detectCodeLanguage('handoff-manifest.json')).toBe('json');

  const xmlTokens = tokenizeCodeLine('  <SHORT-NAME DEST="X">Os</SHORT-NAME>', 'xml');
  expect(xmlTokens.some((t) => t.kind === 'tag' && t.text === 'SHORT-NAME')).toBe(true);
  expect(xmlTokens.some((t) => t.kind === 'attr' && t.text === 'DEST')).toBe(true);
  expect(xmlTokens.some((t) => t.kind === 'string' && t.text === '"X"')).toBe(true);

  const cTokens = tokenizeCodeLine('const uint32 id = 0x320u; // tx', 'c');
  expect(cTokens.some((t) => t.kind === 'keyword' && t.text === 'const')).toBe(true);
  expect(cTokens.some((t) => t.kind === 'type' && t.text === 'uint32')).toBe(true);
  expect(cTokens.some((t) => t.kind === 'number' && t.text === '0x320u')).toBe(true);
  expect(cTokens.some((t) => t.kind === 'comment')).toBe(true);

  const cmakeTokens = tokenizeCodeLine('cmake_minimum_required(VERSION 3.24)', 'cmake');
  expect(cmakeTokens.some((t) => t.kind === 'keyword')).toBe(true);

  const jsonTokens = tokenizeCodeLine('  "revision": 42', 'json');
  expect(jsonTokens.some((t) => t.kind === 'attr' && t.text === '"revision"')).toBe(true);
  expect(jsonTokens.some((t) => t.kind === 'number' && t.text === '42')).toBe(true);
});

test('GenerationPreviewViewer supports Tree/List toggle, folder collapse, All/Changed filter, collapsed Git diff expansion, and Full Source switch', () => {
  previewLanguage('zh-CN');
  const beforeLines = Array.from({ length: 45 }, (_, i) => `int item_${i + 1} = ${i + 1};`);
  const afterLines = [...beforeLines];
  afterLines[2] = 'int item_3 = 300;';
  afterLines[40] = 'int item_41 = 4100;';

  const files = [
    {
      path: 'generated/include/Os_Arti.arxml',
      status: 'changed',
      owner: 'generated',
      producerId: 'os-arti',
      snapshotOf: null,
      before: beforeLines.join('\n') + '\n',
      after: afterLines.join('\n') + '\n',
    },
    {
      path: 'generated/include/CanIf_MemMap.h',
      status: 'unchanged',
      owner: 'generated',
      producerId: 'canif',
      snapshotOf: null,
      before: '#define CANIF_MEMMAP\n',
      after: '#define CANIF_MEMMAP\n',
    },
    {
      path: 'CMakeLists.txt',
      status: 'new',
      owner: 'generated',
      producerId: 'cmake',
      snapshotOf: null,
      before: null,
      after: 'cmake_minimum_required(VERSION 3.24)\n',
    },
  ];

  const onSelectPath = vi.fn();
  const view = render(
    React.createElement(GenerationPreviewViewer, {
      files,
      selectedPath: 'generated/include/Os_Arti.arxml',
      onSelectPath,
    }),
  );

  // Defaults to Tree view + All files + Diff mode
  expect(view.getByTestId('gen-view-tree').getAttribute('aria-pressed')).toBe('true');
  expect(view.getByTestId('gen-filter-all').getAttribute('aria-pressed')).toBe('true');
  expect(view.getByTestId('gen-mode-diff').getAttribute('aria-pressed')).toBe('true');

  // Tree displays folders and non-wrapping file basenames
  const genFolderBtn = view.container.querySelector('[data-folder-path="generated"]');
  expect(genFolderBtn).not.toBeNull();
  expect(genFolderBtn.getAttribute('aria-expanded')).toBe('true');
  expect(
    view.container.querySelector(
      '[data-file-path="generated/include/Os_Arti.arxml"] .gen-file-name',
    ).textContent,
  ).toBe('Os_Arti.arxml');

  // Collapsing folder marks CollapsiblePanel inert & aria-hidden
  fireEvent.click(genFolderBtn);
  expect(genFolderBtn.getAttribute('aria-expanded')).toBe('false');
  const childrenPanel = genFolderBtn.parentElement.querySelector('.gen-tree-children');
  expect(childrenPanel.getAttribute('data-open')).toBe('false');
  expect(childrenPanel.hasAttribute('inert')).toBe(true);
  fireEvent.click(genFolderBtn);
  expect(childrenPanel.hasAttribute('inert')).toBe(false);

  // Filter to Changed only hides unchanged CanIf_MemMap.h
  fireEvent.click(view.getByTestId('gen-filter-changed'));
  expect(
    view.container.querySelector('[data-file-path="generated/include/CanIf_MemMap.h"]'),
  ).toBeNull();
  expect(
    view.container.querySelector('[data-file-path="generated/include/Os_Arti.arxml"]'),
  ).not.toBeNull();
  expect(view.container.querySelector('[data-file-path="CMakeLists.txt"]')).not.toBeNull();

  // Switch to List view
  fireEvent.click(view.getByTestId('gen-view-list'));
  expect(view.getByTestId('gen-view-list').getAttribute('aria-pressed')).toBe('true');
  const listRow = view.container.querySelector(
    '[data-file-path="generated/include/Os_Arti.arxml"]',
  );
  expect(listRow.querySelector('.gen-file-name').textContent).toBe('Os_Arti.arxml');
  expect(listRow.querySelector('.gen-list-dir').textContent).toBe('generated/include');

  // Diff view shows collapsed context gap between hunk 0 and hunk 1 and expands inline on click
  const diffView = view.getByTestId('gen-diff-view');
  expect(diffView.textContent).toContain('300');
  expect(diffView.textContent).toContain('4100');
  const expandGapBtn = within(diffView).getByTestId('expand-gap-gap-between-0-1');
  expect(expandGapBtn.textContent).toContain('未变更上下文');
  expect(diffView.textContent).not.toContain('int item_20 = 20;');

  fireEvent.click(expandGapBtn);
  expect(view.getByTestId('expanded-gap-gap-between-0-1').textContent).toContain(
    'int item_20 = 20;',
  );

  // Switch to Full Source (VirtualCodeViewer)
  fireEvent.click(view.getByTestId('gen-mode-source'));
  expect(view.getByTestId('virtual-code-viewer')).toBeTruthy();
  expect(view.getByTestId('vcv-viewport').textContent).toContain('int item_3 = 300;');
});

test('computeFileDiff and GenerationPreviewViewer degrade gracefully when size or time budget is exceeded', () => {
  previewLanguage('zh-CN');
  const before = 'A'.repeat(2000) + '\n';
  const after = 'B'.repeat(2000) + '\n';

  const degraded = computeFileDiff(before, after, 3, { maxChars: 1000 });
  expect(degraded.degraded).toBe('size-limit');
  expect(degraded.hunks).toEqual([]);

  const view = render(
    React.createElement(GenerationPreviewViewer, {
      files: [
        {
          path: 'generated/src/Huge.c',
          status: 'changed',
          owner: 'generated',
          producerId: 'emitter',
          snapshotOf: null,
          before,
          after,
        },
      ],
      selectedPath: 'generated/src/Huge.c',
      onSelectPath: vi.fn(),
      diffOptions: { maxChars: 1000 },
    }),
  );

  expect(view.getByTestId('gen-diff-degraded')).toBeTruthy();
  fireEvent.click(view.getByTestId('gen-degraded-switch-source'));
  expect(view.getByTestId('virtual-code-viewer')).toBeTruthy();
});

const vcvCss = readFileSync(
  resolve(import.meta.dirname, '../src/shared/ui/VirtualCodeViewer.css'),
  'utf8',
);
const genCss = readFileSync(
  resolve(import.meta.dirname, '../src/features/delivery/GenerationPreviewViewer.css'),
  'utf8',
);

function assertViewerColors(viewer, preview) {
  const vcvStart = viewer.indexOf('/* Lightweight fixed-row-height virtual scroll code viewer');
  const genStart = preview.indexOf('/* Export Handoff / Generation Preview Viewer');
  expect(vcvStart).toBeGreaterThan(-1);
  expect(genStart).toBeGreaterThan(-1);
  for (const css of [viewer, preview]) expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
}

test('viewer styles prevent broken extensions and use zero hardcoded hex colors', () => {
  const fileNameRule = genCss.match(/\.gen-file-name\s*\{[^}]*\}/)?.[0] ?? '';
  expect(fileNameRule).toContain('white-space: nowrap');
  expect(fileNameRule).toContain('text-overflow: ellipsis');
  expect(fileNameRule).toContain('word-break: normal');
  assertViewerColors(vcvCss, genCss);
});

test('the color guard rejects raw colors at the end of either stylesheet', () => {
  const rule = '.test { color: #abc; }';
  expect(() => assertViewerColors(vcvCss + rule, genCss)).toThrow();
  expect(() => assertViewerColors(vcvCss, genCss + rule)).toThrow();
});

test.each([
  '*out = 0;',
  '*p++ = *q++;',
  '*(uint32_t *)reg = val;',
  '  * out = 1;',
  '  * ctx->slots[i] |= mask;',
  '  * ptr++;',
])('C dereference statements remain code: %s', (line) => {
  const tokens = tokenizeCodeLine(line, 'c');
  expect(tokens.map((token) => token.text).join('')).toBe(line);
  expect(tokens.some((token) => token.kind === 'comment')).toBe(false);
});

test.each([
  '/* start',
  ' * doc comment',
  ' */',
  ' * ============================================================================',
  ' * ============================================================================ */',
  ' * @details CANIF_STATE protects controller modes; retries = 3. */',
  ' * Preconditions: SchM initialized; stopped RTE returns RTE_E_COM_STOPPED.',
])('C block comments preserve the entire line: %s', (line) => {
  expect(tokenizeCodeLine(line, 'c')).toEqual([{ kind: 'comment', text: line }]);
});
