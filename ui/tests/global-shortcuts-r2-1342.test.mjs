// @vitest-environment jsdom
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import App, { focusWorkbenchFilterInput } from '../src/app/App';
import {
  CommFrameListPane,
  getEffectiveScrollBounds,
  isRectVisibleWithinBounds,
} from '../src/features/views/CommFrameListPane';
import { previewLanguage, translate } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeAll(async () => {
  await Promise.all([
    import('../src/app/CommandPalette'),
    import('../src/features/settings/SettingsPage'),
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/project/SourceEntry'),
  ]);
});

beforeEach(() => {
  localStorage.clear();
  previewLanguage('en');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
});

function makeMinimalProjection() {
  return {
    workspaceEpoch: 'ep-1342-r2',
    inputFingerprint: 'fp-1342-r2',
    definitionFingerprint: 'def-1342-r2',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/tmp/ShortcutsR2Ecu/workbench-project.json',
    dirty: false,
    sources: [
      {
        sourceId: 'src-ecuc',
        path: '/tmp/ShortcutsR2Ecu/config/EcucValues.arxml',
        readonly: false,
        sha256: 'sha-1',
      },
    ],
    objects: [
      {
        objectId: 'pkg-root',
        parentId: null,
        sourceId: 'src-ecuc',
        path: '/Configuration',
        shortName: 'Configuration',
        kind: 'AR-PACKAGE',
        definitionId: null,
        writable: false,
        reason: null,
      },
    ],
    fields: [],
    references: [],
    referenceCandidates: [],
    instanceDefinitions: [],
    extensionDefinitions: [],
    diagnostics: [],
    validation: [],
    capabilities: [],
    acceptedExtensionDefinitions: [],
  };
}

async function openMockApp() {
  previewLanguage('en');
  const projection = makeMinimalProjection();
  let opened = false;

  const caps = () =>
    mockCapabilities({
      fingerprint: 'fp-1342-r2',
      hasWorkspace: opened,
      language: 'en',
      canUndo: true,
      canRedo: true,
      recentProjects: [
        {
          kind: 'manifest',
          name: 'ShortcutsR2Ecu',
          path: '/tmp/ShortcutsR2Ecu/workbench-project.json',
          paths: [],
        },
      ],
    });

  const reply = (value, inputFingerprint) => ({
    value,
    capabilities: caps(),
    inputFingerprint: inputFingerprint ?? caps().fingerprint,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    const reqFp = args.fingerprint;
    if (command === 'workbench_capabilities') return caps();
    if (command === 'open_member_project' || command === 'open_project') {
      opened = true;
      return reply(
        {
          name: 'ShortcutsR2Ecu',
          dirty: false,
          integrationCandidate: true,
          applicationInitialized: true,
          files: [{ path: '/tmp/ShortcutsR2Ecu/config/EcucValues.arxml' }],
          issues: [],
        },
        reqFp,
      );
    }
    if (command === 'project_projection') return reply(projection, reqFp);
    if (command === 'inspect_integration') return reply(null, reqFp);
    if (command === 'assembly_projection') return reply(null, reqFp);
    if (command === 'lin_communication_projection') return reply(null, reqFp);
    return reply(null, reqFp);
  });

  const view = render(React.createElement(App));
  const recentBtn = await waitFor(() => {
    const btn = [...view.container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('ShortcutsR2Ecu'),
    );
    expect(btn).toBeTruthy();
    return btn;
  });
  fireEvent.click(recentBtn);
  await waitFor(() => expect(view.container.querySelector('.tool-rail')).toBeTruthy());
  return { view };
}

function dispatchKey(target, init) {
  const { keyCode, ...eventInit } = init;
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...eventInit,
    ...(keyCode !== undefined ? { keyCode } : {}),
  });
  if (keyCode !== undefined && event.keyCode !== keyCode) {
    Object.defineProperty(event, 'keyCode', { configurable: true, value: keyCode });
  }
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function makeRect(width, height, top = 0, left = 0) {
  return {
    top,
    left,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => {},
  };
}

describe('Issue #1342 R2: IME keyCode 229 and AltGr (Ctrl+Alt+*) shortcut guards', () => {
  test('IME keydown with isComposing=false, key=Unidentified, keyCode=229 is never intercepted and preserves input focus', async () => {
    const { view } = await openMockApp();

    // Open project tree and focus its search input.
    fireEvent.keyDown(window, { key: 'b', code: 'KeyB', ctrlKey: true });
    const treeInput = await waitFor(() => {
      const el = view.container.querySelector('.project-tree .search-field input');
      expect(el).toBeTruthy();
      expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBeNull();
      return el;
    });
    act(() => treeInput.focus());
    expect(document.activeElement).toBe(treeInput);

    const activeTabBefore = view.container.querySelector(
      '.document-tabs [role="tab"][aria-selected="true"]',
    )?.textContent;
    expect(activeTabBefore).toContain(translate('shell.document.architecture'));
    expect(view.container.querySelector('.tool-content.is-collapsed')).toBeTruthy();
    const invokeCountBefore = native.invoke.mock.calls.length;

    const ime229Combos = [
      { key: 'Unidentified', code: 'KeyO', ctrlKey: true, isComposing: false, keyCode: 229 },
      { key: 'Unidentified', code: 'Comma', ctrlKey: true, isComposing: false, keyCode: 229 },
      { key: 'Unidentified', code: 'KeyN', ctrlKey: true, isComposing: false, keyCode: 229 },
      { key: 'Unidentified', code: 'Digit4', altKey: true, isComposing: false, keyCode: 229 },
    ];

    for (const combo of ime229Combos) {
      const ev = dispatchKey(treeInput, combo);
      expect(ev.keyCode).toBe(229);
      expect(ev.isComposing).toBe(false);
      expect(ev.defaultPrevented, `IME 229 ${combo.code}`).toBe(false);
      expect(document.activeElement, `focus kept after ${combo.code}`).toBe(treeInput);
    }

    // Zero dialogs opened, zero view switches, build tool window still collapsed, zero IPC calls.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(
      view.container.querySelector('.document-tabs [role="tab"][aria-selected="true"]')
        ?.textContent,
    ).toBe(activeTabBefore);
    expect(view.container.querySelector('.tool-content.is-collapsed')).toBeTruthy();
    expect(native.invoke.mock.calls.length).toBe(invokeCountBefore);
    expect(document.activeElement).toBe(treeInput);
  });

  test('AltGr (Ctrl+Alt+*) combinations inside an input never trigger global shortcuts', async () => {
    const { view } = await openMockApp();

    fireEvent.keyDown(window, { key: 'b', code: 'KeyB', ctrlKey: true });
    const treeInput = await waitFor(() => {
      const el = view.container.querySelector('.project-tree .search-field input');
      expect(el).toBeTruthy();
      expect(view.container.querySelector('.project-tree')?.getAttribute('aria-hidden')).toBeNull();
      return el;
    });
    act(() => treeInput.focus());
    expect(document.activeElement).toBe(treeInput);

    const activeTabBefore = view.container.querySelector(
      '.document-tabs [role="tab"][aria-selected="true"]',
    )?.textContent;
    const invokeCountBefore = native.invoke.mock.calls.length;

    const altGrCombos = [
      { key: ',', code: 'Comma', ctrlKey: true, altKey: true },
      { key: 'o', code: 'KeyO', ctrlKey: true, altKey: true },
      { key: 'n', code: 'KeyN', ctrlKey: true, altKey: true },
      { key: '4', code: 'Digit4', ctrlKey: true, altKey: true },
      { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true },
      { key: '=', code: 'Equal', ctrlKey: true, altKey: true },
    ];

    for (const combo of altGrCombos) {
      const ev = dispatchKey(treeInput, combo);
      expect(ev.defaultPrevented, `AltGr ${combo.code}`).toBe(false);
      expect(document.activeElement).toBe(treeInput);
    }

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(
      view.container.querySelector('.document-tabs [role="tab"][aria-selected="true"]')
        ?.textContent,
    ).toBe(activeTabBefore);
    expect(view.container.querySelector('.tool-content.is-collapsed')).toBeTruthy();
    expect(native.invoke.mock.calls.length).toBe(invokeCountBefore);
  });
});

describe('Issue #1342 R2: focusWorkbenchFilterInput clipping-ancestor and focus-verification guards', () => {
  test('skips positive-sized inputs inside zero-sized clipping ancestors and hits subsequent visible stage or fallback inputs', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div class="document-content">
        <div id="clipped-y" style="height: 0px; overflow: hidden;">
          <input id="stage-clipped-y" class="sched-search-input" value="clipped-y" />
        </div>
        <div id="clipped-x" style="width: 0px; overflow-x: clip;">
          <input id="stage-clipped-x" class="sched-search-input" value="clipped-x" />
        </div>
        <div id="visible-scroll-box" style="overflow: hidden;">
          <input id="stage-visible" class="sched-search-input" value="visible-query" />
        </div>
      </div>
      <div class="problem-filters">
        <input id="problem-fallback" value="err-query" />
      </div>
    `;
    document.body.append(root);

    const origBodyGetRect = document.body.getBoundingClientRect;
    document.body.getBoundingClientRect = () => makeRect(1280, 800);

    try {
      const clippedY = root.querySelector('#clipped-y');
      const clippedX = root.querySelector('#clipped-x');
      const visibleBox = root.querySelector('#visible-scroll-box');
      const stageClippedY = root.querySelector('#stage-clipped-y');
      const stageClippedX = root.querySelector('#stage-clipped-x');
      const stageVisible = root.querySelector('#stage-visible');
      const problemFallback = root.querySelector('#problem-fallback');

      // Clipped ancestors have 0 height or 0 width while their inner inputs report positive rects.
      clippedY.getBoundingClientRect = () => makeRect(320, 0);
      clippedX.getBoundingClientRect = () => makeRect(0, 36);
      visibleBox.getBoundingClientRect = () => makeRect(320, 48);
      stageClippedY.getBoundingClientRect = () => makeRect(240, 28);
      stageClippedX.getBoundingClientRect = () => makeRect(240, 28);
      stageVisible.getBoundingClientRect = () => makeRect(240, 28);
      problemFallback.getBoundingClientRect = () => makeRect(220, 28);

      // 1. Both zero-sized clipping ancestors are skipped; visible stage input is focused and selected.
      expect(focusWorkbenchFilterInput()).toBe(true);
      expect(document.activeElement).toBe(stageVisible);
      expect(stageVisible.selectionStart).toBe(0);
      expect(stageVisible.selectionEnd).toBe('visible-query'.length);

      // 2. Remove the visible stage input -> skips remaining clipped stage inputs and falls back to .problem-filters.
      stageVisible.remove();
      expect(focusWorkbenchFilterInput()).toBe(true);
      expect(document.activeElement).toBe(problemFallback);
      expect(problemFallback.selectionStart).toBe(0);
      expect(problemFallback.selectionEnd).toBe('err-query'.length);
    } finally {
      document.body.getBoundingClientRect = origBodyGetRect;
      root.remove();
    }
  });

  test('verifies document.activeElement after focus() and falls back when a candidate fails to take focus', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div class="document-content">
        <input id="stage-unfocusable" class="sched-search-input" value="blocked" />
        <input id="stage-focusable" class="sched-search-input" value="second-stage" />
      </div>
      <div class="problem-filters">
        <input id="problem-fallback" value="fallback-query" />
      </div>
    `;
    document.body.append(root);

    const origBodyGetRect = document.body.getBoundingClientRect;
    document.body.getBoundingClientRect = () => makeRect(1280, 800);

    try {
      const stageUnfocusable = root.querySelector('#stage-unfocusable');
      const stageFocusable = root.querySelector('#stage-focusable');
      const problemFallback = root.querySelector('#problem-fallback');

      stageUnfocusable.getBoundingClientRect = () => makeRect(240, 28);
      stageFocusable.getBoundingClientRect = () => makeRect(240, 28);
      problemFallback.getBoundingClientRect = () => makeRect(220, 28);

      // Simulate focus() failing to move activeElement onto the first stage candidate.
      const unfocusableFocus = vi.fn();
      const unfocusableSelect = vi.fn();
      stageUnfocusable.focus = unfocusableFocus;
      stageUnfocusable.select = unfocusableSelect;

      // 1. Automatically advances to the next stage candidate when focus() does not stick.
      expect(focusWorkbenchFilterInput()).toBe(true);
      expect(unfocusableFocus).toHaveBeenCalledTimes(1);
      expect(unfocusableSelect).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(stageFocusable);
      expect(stageFocusable.selectionStart).toBe(0);
      expect(stageFocusable.selectionEnd).toBe('second-stage'.length);

      // 2. If every stage candidate fails to take focus, falls back to .problem-filters.
      stageFocusable.blur();
      const secondFocus = vi.fn();
      stageFocusable.focus = secondFocus;
      expect(focusWorkbenchFilterInput()).toBe(true);
      expect(secondFocus).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(problemFallback);

      // 3. If fallback candidates also fail to take focus, returns false instead of falsely returning true.
      problemFallback.blur();
      problemFallback.focus = vi.fn();
      expect(focusWorkbenchFilterInput()).toBe(false);
      expect(document.activeElement).not.toBe(problemFallback);
    } finally {
      document.body.getBoundingClientRect = origBodyGetRect;
      root.remove();
    }
  });
});

describe('Issue #1342 R2: CommFrameListPane production short-list (no <thead>) scroll bounds', () => {
  const equivDrafts = {
    displayIdentifierValue: () => '0x100',
    clear: vi.fn(),
    stageIdentifier: vi.fn(),
  };

  function makeCommFrames(count) {
    return Array.from({ length: count }, (_, i) => {
      const pad = String(i).padStart(3, '0');
      return {
        id: `frame-${pad}`,
        name: `ShortFrame_${pad}`,
        comment: '',
        canIdRaw: 0x200 + i,
        canIdField: null,
        idType: '11-bit',
        isFd: false,
        dlc: 8,
        direction: i % 2 === 0 ? 'TX' : 'RX',
        periodText: '10 ms',
        signals: [{ id: `sig-${pad}`, name: `Sig_${pad}` }],
        ecucErrors: 0,
        staged: false,
        modified: false,
        analysis: { overlaps: [], overflows: [] },
      };
    });
  }

  test('3-frame short list with production .comm-master-table (no injected <thead>) keeps scrollTop === 0, never writes negatives, and keeps first/last rows visible', () => {
    const frames = makeCommFrames(3);
    const onScrollTopChange = vi.fn();
    const onScrollTargetConsumed = vi.fn();
    const origScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewSpy;

    const renderProps = (activeFrame, scrollTargetRequest) =>
      createElement(
        TooltipProvider,
        null,
        createElement(CommFrameListPane, {
          controller: mockController({ workspace: mockWorkspace() }),
          activeChannelTab: 'CanCh0',
          filteredFrames: frames,
          activeFrame,
          search: '',
          onSearchChange: vi.fn(),
          dirFilter: 'ALL',
          onDirFilterChange: vi.fn(),
          idRadix: 'hex',
          onIdRadixChange: vi.fn(),
          framesCollapsed: false,
          onToggleFramesCollapsed: vi.fn(),
          onChooseFrame: vi.fn(),
          onScrollTopChange,
          scrollTargetRequest,
          onScrollTargetConsumed,
          layoutReady: true,
          editBlocked: false,
          handleFieldKeyDown: () => () => {},
          equivDrafts,
        }),
      );

    const scrollerTop = 100;
    const clientHeight = 360;
    const rowHeight = 56;
    const assignedScrollTops = [];
    const origTrGetRect = HTMLTableRowElement.prototype.getBoundingClientRect;

    try {
      const view = render(renderProps(frames[0], null));
      const scroller = view.container.querySelector('.comm-frame-table-wrap');
      const table = scroller.querySelector('table.comm-master-table');

      // Verify real production DOM structure: no injected <thead>, 3 frame rows rendered directly.
      expect(table).not.toBeNull();
      expect(table.querySelector('thead')).toBeNull();
      expect(scroller.querySelectorAll('tr[data-frame-row]').length).toBe(3);

      let internalScrollTop = 0;
      const computeScrollHeight = () =>
        scroller.querySelectorAll('tr[data-frame-row]').length * rowHeight;

      Object.defineProperty(scroller, 'clientHeight', {
        configurable: true,
        get: () => clientHeight,
      });
      Object.defineProperty(scroller, 'clientTop', {
        configurable: true,
        get: () => 0,
      });
      Object.defineProperty(scroller, 'scrollHeight', {
        configurable: true,
        get: computeScrollHeight,
      });
      Object.defineProperty(scroller, 'scrollTop', {
        configurable: true,
        get: () => internalScrollTop,
        set: (val) => {
          const numeric = Number(val);
          assignedScrollTops.push(numeric);
          internalScrollTop = numeric;
        },
      });

      scroller.getBoundingClientRect = () => makeRect(320, clientHeight, scrollerTop, 0);

      HTMLTableRowElement.prototype.getBoundingClientRect = function () {
        if (this.closest('.comm-frame-table-wrap') === scroller && this.dataset.frameRow) {
          const rows = [...table.querySelectorAll('tbody > tr[data-frame-row]')];
          const index = rows.indexOf(this);
          if (index >= 0) {
            return makeRect(320, rowHeight, scrollerTop + index * rowHeight - internalScrollTop, 0);
          }
        }
        return origTrGetRect.call(this);
      };

      expect(scroller.scrollHeight).toBe(168);
      expect(scroller.scrollHeight).toBeLessThanOrEqual(scroller.clientHeight);
      expect(getEffectiveScrollBounds(scroller)).toEqual({
        top: scrollerTop,
        bottom: scrollerTop + clientHeight,
        height: clientHeight,
        stickyTopInset: 0,
      });

      // 1. Jump to LAST frame (frame-002).
      view.rerender(renderProps(frames[2], { frameId: 'frame-002', seq: 1 }));
      const lastRow = view.container.querySelector('tr[data-frame-row="frame-002"]');
      expect(lastRow).not.toBeNull();
      const lastRect = lastRow.getBoundingClientRect();
      expect(scroller.scrollTop).toBe(0);
      expect(assignedScrollTops.every((v) => v >= 0)).toBe(true);
      expect(isRectVisibleWithinBounds(getEffectiveScrollBounds(scroller), lastRect)).toBe(true);
      expect(lastRect.top).toBeGreaterThanOrEqual(scrollerTop);
      expect(lastRect.bottom).toBeLessThanOrEqual(scrollerTop + clientHeight);
      expect(onScrollTargetConsumed).toHaveBeenCalledWith(1);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();

      // 2. Jump to FIRST frame (frame-000).
      view.rerender(renderProps(frames[0], { frameId: 'frame-000', seq: 2 }));
      const firstRow = view.container.querySelector('tr[data-frame-row="frame-000"]');
      expect(firstRow).not.toBeNull();
      const firstRect = firstRow.getBoundingClientRect();
      expect(scroller.scrollTop).toBe(0);
      expect(assignedScrollTops.every((v) => v >= 0)).toBe(true);
      expect(isRectVisibleWithinBounds(getEffectiveScrollBounds(scroller), firstRect)).toBe(true);
      expect(firstRect.top).toBeGreaterThanOrEqual(scrollerTop);
      expect(firstRect.bottom).toBeLessThanOrEqual(scrollerTop + clientHeight);
      expect(onScrollTargetConsumed).toHaveBeenCalledWith(2);
      expect(onScrollTopChange.mock.calls.every(([val]) => val === 0)).toBe(true);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    } finally {
      HTMLTableRowElement.prototype.getBoundingClientRect = origTrGetRect;
      Element.prototype.scrollIntoView = origScrollIntoView;
    }
  });
});
