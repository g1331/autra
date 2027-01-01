// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { CommFrameListPane } from '../src/features/views/CommFrameListPane';
import { previewLanguage } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { mockController, mockProjection, mockWorkspace } from './support/workbench-state.mjs';

const wrap = (node) => createElement(TooltipProvider, null, node);

let resizeObservers = [];

class TrackingResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    this.disconnected = false;
    resizeObservers.push(this);
  }
  observe(target) {
    this.targets.add(target);
  }
  unobserve(target) {
    this.targets.delete(target);
  }
  disconnect() {
    this.disconnected = true;
    this.targets.clear();
  }
  trigger() {
    if (!this.disconnected) this.callback([]);
  }
}

beforeEach(() => {
  resizeObservers = [];
  previewLanguage('en');
  vi.stubGlobal('ResizeObserver', TrackingResizeObserver);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  previewLanguage('system');
  vi.unstubAllGlobals();
});

function buildLargeTreeProjection(leafCount = 400) {
  const objects = [
    {
      objectId: 'pkg-root',
      parentId: null,
      sourceId: 'src-0',
      path: '/Large',
      shortName: 'Large',
      kind: 'AR-PACKAGE',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-com',
      parentId: 'pkg-root',
      sourceId: 'src-0',
      path: '/Large/Com',
      shortName: 'Com',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Com',
      writable: true,
      reason: null,
    },
  ];
  for (let i = 0; i < leafCount; i += 1) {
    const idx = String(i).padStart(4, '0');
    objects.push({
      objectId: `sig-${idx}`,
      parentId: 'mod-com',
      sourceId: 'src-0',
      path: `/Large/Com/Sig_${idx}`,
      shortName: `Sig_${idx}`,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComSignal',
      writable: true,
      reason: null,
    });
  }
  return mockProjection({
    sources: [{ sourceId: 'src-0', path: '/large/com.arxml', readonly: false, sha256: 'a' }],
    objects,
    fields: [],
  });
}

function makeCommFrames(count, { longNames = false } = {}) {
  const frames = [];
  for (let i = 0; i < count; i += 1) {
    const pad = String(i).padStart(3, '0');
    const name = longNames
      ? `VehiclePowertrainBatteryThermalActuatorSuperLongMessageNamePrefix_${pad}`
      : `CanFrame_${pad}`;
    frames.push({
      id: `frame-${pad}`,
      name,
      comment: `Comment for ${name}`,
      canIdRaw: 0x100 + i,
      canIdField: null,
      idType: i % 5 === 0 ? '29-bit' : '11-bit',
      isFd: i % 2 === 0,
      dlc: 8,
      direction: i % 2 === 0 ? 'TX' : 'RX',
      periodText: '10 ms',
      signals: [{ id: `sig-${pad}`, name: `Sig_${pad}` }],
      ecucErrors: 0,
      staged: false,
      modified: false,
      analysis: { overlaps: [], overflows: [] },
    });
  }
  return frames;
}

describe('F8: ProjectTree ResizeObserver & viewport scroll sync across treeHidden unmount/remount', () => {
  test('deep-scrolling a large tree, closing to treeHidden, and reopening resets stale scrollTop and rebinds ResizeObserver', () => {
    vi.useFakeTimers();
    const projection = buildLargeTreeProjection(400);
    const makeCtrl = (treeVisible) =>
      mockController({
        workspace: mockWorkspace(),
        projection,
        treeVisible,
        treeMode: 'objects',
        treeFilter: '',
      });

    Object.defineProperty(window, 'innerHeight', { value: 300, configurable: true });
    const view = render(wrap(createElement(ProjectTree, { controller: makeCtrl(true) })));

    const scrollerBefore = view.container.querySelector('.tree-content');
    expect(scrollerBefore).not.toBeNull();
    expect(
      resizeObservers.some((obs) => !obs.disconnected && obs.targets.has(scrollerBefore)),
    ).toBe(true);

    // Deep-scroll the tree far past the initial rows.
    scrollerBefore.scrollTop = 6000;
    fireEvent.scroll(scrollerBefore);
    expect(view.container.querySelector('[data-object-id="sig-0000"]')).toBeNull();
    expect(view.container.querySelector('[data-object-id="sig-0200"]')).not.toBeNull();

    // Hide the tree and flush the closing timer so `treePhase` reaches `'hidden'` (unmounts `.tree-content`).
    view.rerender(wrap(createElement(ProjectTree, { controller: makeCtrl(false) })));
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(view.container.querySelector('.tree-content')).toBeNull();
    // Old ResizeObserver MUST be disconnected when unmounted.
    expect(resizeObservers.every((obs) => obs.disconnected)).toBe(true);

    // Reopen the tree: `.tree-content` remounts at `scrollTop = 0`.
    view.rerender(wrap(createElement(ProjectTree, { controller: makeCtrl(true) })));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    const scrollerAfter = view.container.querySelector('.tree-content');
    expect(scrollerAfter).not.toBeNull();
    expect(scrollerAfter).not.toBe(scrollerBefore);
    // Viewport top MUST resync to `0`, immediately rendering the top rows instead of a blank void!
    expect(view.container.querySelector('[data-object-id="sig-0000"]')).not.toBeNull();
    // A fresh active ResizeObserver MUST observe the newly mounted scroller.
    const activeObs = resizeObservers.find(
      (obs) => !obs.disconnected && obs.targets.has(scrollerAfter),
    );
    expect(activeObs).toBeDefined();
  });

  test('tree mounted initially hidden binds ResizeObserver and syncs viewport on first open', () => {
    vi.useFakeTimers();
    const projection = buildLargeTreeProjection(300);
    const makeCtrl = (treeVisible) =>
      mockController({
        workspace: mockWorkspace(),
        projection,
        treeVisible,
        treeMode: 'objects',
        treeFilter: '',
      });

    Object.defineProperty(window, 'innerHeight', { value: 240, configurable: true });
    const view = render(wrap(createElement(ProjectTree, { controller: makeCtrl(false) })));
    expect(view.container.querySelector('.tree-content')).toBeNull();
    expect(resizeObservers).toHaveLength(0);

    // First open mounts `.tree-content` and attaches ResizeObserver.
    view.rerender(wrap(createElement(ProjectTree, { controller: makeCtrl(true) })));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    const scroller = view.container.querySelector('.tree-content');
    expect(scroller).not.toBeNull();
    const activeObs = resizeObservers.find((obs) => !obs.disconnected && obs.targets.has(scroller));
    expect(activeObs).toBeDefined();
    const initialCount = view.container.querySelectorAll('[data-object-id]').length;

    // Triggering ResizeObserver after container expands must grow the virtualized row window.
    Object.defineProperty(scroller, 'clientHeight', { value: 900, configurable: true });
    act(() => {
      activeObs.trigger();
    });
    const expandedCount = view.container.querySelectorAll('[data-object-id]').length;
    expect(expandedCount).toBeGreaterThan(initialCount);
  });

  test('window resize while tree is hidden is synced immediately upon reopen', () => {
    vi.useFakeTimers();
    const projection = buildLargeTreeProjection(300);
    const makeCtrl = (treeVisible) =>
      mockController({
        workspace: mockWorkspace(),
        projection,
        treeVisible,
        treeMode: 'objects',
        treeFilter: '',
      });

    Object.defineProperty(window, 'innerHeight', { value: 210, configurable: true });
    const view = render(wrap(createElement(ProjectTree, { controller: makeCtrl(true) })));
    const smallCount = view.container.querySelectorAll('[data-object-id]').length;

    // Hide tree, resize window while hidden, then reopen.
    view.rerender(wrap(createElement(ProjectTree, { controller: makeCtrl(false) })));
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(view.container.querySelector('.tree-content')).toBeNull();

    Object.defineProperty(window, 'innerHeight', { value: 960, configurable: true });
    fireEvent(window, new Event('resize'));

    view.rerender(wrap(createElement(ProjectTree, { controller: makeCtrl(true) })));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    const reopenedCount = view.container.querySelectorAll('[data-object-id]').length;
    expect(reopenedCount).toBeGreaterThan(smallCount);
  });
});

describe('F8: CommFrameListPane virtualization threshold (20/21, 24/37), filtering, and long frame name selection', () => {
  const equivDrafts = {
    displayIdentifierValue: () => '0x100',
    clear: vi.fn(),
    stageIdentifier: vi.fn(),
  };

  function renderPane(props) {
    return render(
      wrap(
        createElement(CommFrameListPane, {
          controller: mockController({ workspace: mockWorkspace() }),
          activeChannelTab: 'CanCh0',
          filteredFrames: [],
          activeFrame: null,
          search: '',
          onSearchChange: vi.fn(),
          dirFilter: 'ALL',
          onDirFilterChange: vi.fn(),
          idRadix: 'hex',
          onIdRadixChange: vi.fn(),
          framesCollapsed: false,
          onToggleFramesCollapsed: vi.fn(),
          onChooseFrame: vi.fn(),
          editBlocked: false,
          handleFieldKeyDown: () => () => {},
          equivDrafts,
          ...props,
        }),
      ),
    );
  }

  test('20 vs 21 frames boundary toggles virtualization cleanly without losing rows or selection', () => {
    const frames20 = makeCommFrames(20);
    const view = renderPane({ filteredFrames: frames20, activeFrame: frames20[19] });

    // At 20 frames (<= threshold 20): all 20 rows render directly with zero virtual spacers.
    expect(view.container.querySelectorAll('tr[data-frame-row]')).toHaveLength(20);
    expect(view.container.querySelectorAll('tr.virtual-spacer-row')).toHaveLength(0);
    expect(
      view.container
        .querySelector('tr[data-frame-row="frame-019"]')
        ?.classList.contains('selected'),
    ).toBe(true);

    // At 21 frames (> threshold 20): virtualization activates with a bottom spacer row.
    const frames21 = makeCommFrames(21);
    view.rerender(
      wrap(
        createElement(CommFrameListPane, {
          controller: mockController({ workspace: mockWorkspace() }),
          activeChannelTab: 'CanCh0',
          filteredFrames: frames21,
          activeFrame: frames21[0],
          search: '',
          onSearchChange: vi.fn(),
          dirFilter: 'ALL',
          onDirFilterChange: vi.fn(),
          idRadix: 'hex',
          onIdRadixChange: vi.fn(),
          framesCollapsed: false,
          onToggleFramesCollapsed: vi.fn(),
          onChooseFrame: vi.fn(),
          editBlocked: false,
          handleFieldKeyDown: () => () => {},
          equivDrafts,
        }),
      ),
    );
    const rows21 = view.container.querySelectorAll('tr[data-frame-row]');
    expect(rows21.length).toBeLessThan(21);
    expect(rows21.length).toBeGreaterThan(0);
    expect(view.container.querySelectorAll('tr.virtual-spacer-row').length).toBeGreaterThan(0);

    // Scrolling to the bottom exposes frame-020.
    const scroller = view.container.querySelector('.comm-frame-table-wrap');
    scroller.scrollTop = 600;
    fireEvent.scroll(scroller);
    expect(view.container.querySelector('tr[data-frame-row="frame-020"]')).not.toBeNull();
  });

  test('24 (BMS) and 37 (Rivian VDM) frames filter/clear-filter transitions and long frame name selection', () => {
    const frames24 = makeCommFrames(24);
    const frames37 = makeCommFrames(37, { longNames: true });
    const onChooseFrame = vi.fn();

    // Start on 24 frames (virtualized), then switch to 37 long-name frames.
    const view = renderPane({
      filteredFrames: frames24,
      activeFrame: frames24[0],
      onChooseFrame,
    });
    expect(view.container.querySelectorAll('tr.virtual-spacer-row').length).toBeGreaterThan(0);

    const rerenderWith = (filteredFrames, activeFrame, search = '') =>
      view.rerender(
        wrap(
          createElement(CommFrameListPane, {
            controller: mockController({ workspace: mockWorkspace() }),
            activeChannelTab: 'CanCh0',
            filteredFrames,
            activeFrame,
            search,
            onSearchChange: vi.fn(),
            dirFilter: 'ALL',
            onDirFilterChange: vi.fn(),
            idRadix: 'hex',
            onIdRadixChange: vi.fn(),
            framesCollapsed: false,
            onToggleFramesCollapsed: vi.fn(),
            onChooseFrame,
            editBlocked: false,
            handleFieldKeyDown: () => () => {},
            equivDrafts,
          }),
        ),
      );

    rerenderWith(frames37, frames37[0]);
    const scroller = view.container.querySelector('.comm-frame-table-wrap');
    // Scroll deep to tail frames of the 37-frame list.
    scroller.scrollTop = 1400;
    fireEvent.scroll(scroller);
    const tailRow = view.container.querySelector('tr[data-frame-row="frame-036"]');
    expect(tailRow).not.toBeNull();
    // Long frame name keeps ellipsis class and full tooltip title; clicking selects exact frame.
    const nameSpan = tailRow.querySelector('.cell-ellipsis');
    expect(nameSpan?.textContent).toBe(frames37[36].name);
    expect(nameSpan?.getAttribute('title')).toContain(frames37[36].name);
    fireEvent.click(tailRow);
    expect(onChooseFrame).toHaveBeenLastCalledWith(frames37[36]);

    // Filter down from 37 frames (while deeply scrolled!) to 3 matching frames (non-virtualized).
    const filtered3 = frames37.slice(34, 37);
    rerenderWith(filtered3, frames37[36], '03');
    expect(view.container.querySelectorAll('tr[data-frame-row]')).toHaveLength(3);
    expect(view.container.querySelectorAll('tr.virtual-spacer-row')).toHaveLength(0);
    expect(
      view.container
        .querySelector('tr[data-frame-row="frame-036"]')
        ?.classList.contains('selected'),
    ).toBe(true);

    // Clear filter back to all 37 frames -> virtualization resumes without dropping rendered rows.
    rerenderWith(frames37, frames37[36], '');
    expect(view.container.querySelectorAll('tr[data-frame-row]').length).toBeGreaterThan(0);
    expect(view.container.querySelectorAll('tr.virtual-spacer-row').length).toBeGreaterThan(0);
  });
});
