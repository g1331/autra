import { useLocale } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { clearPersistedPanelSize, writePersistedPanelSize } from '../../app/layoutPersistence';

const panels = {
  tree: {
    variable: '--panel-tree-width',
    maxVariable: '--panel-tree-max-width',
    label: 'editor.resize.tree',
    minimum: 180,
    direction: 1,
  },
  inspector: {
    variable: '--panel-inspector-width',
    maxVariable: '--panel-inspector-max-width',
    label: 'editor.resize.inspector',
    minimum: 220,
    direction: -1,
  },
  tools: {
    variable: '--panel-tools-height',
    maxVariable: '--panel-tools-max-height',
    label: 'editor.resize.tools',
    minimum: 100,
    direction: -1,
  },
} as const;
type Panel = keyof typeof panels;

const MIN_DOCUMENT_CONTENT_HEIGHT_PX = 180;
const MIN_CLAMPED_TOOLS_HEIGHT_PX = 64;

function geometry(handle: HTMLElement, kind: Panel) {
  const container = handle.closest<HTMLElement>(
    kind === 'tools' ? '.central-workspace' : '.workspace-frame',
  );
  const panel =
    kind === 'tools'
      ? (handle.closest('.bottom-tools')?.querySelector<HTMLElement>('.tool-content') ??
        handle.parentElement?.querySelector<HTMLElement>('.tool-content'))
      : kind === 'tree'
        ? (handle.closest<HTMLElement>('.project-tree') ??
          container?.querySelector<HTMLElement>('.project-tree') ??
          handle.parentElement)
        : (handle.closest<HTMLElement>('.inspector-pane') ??
          container?.querySelector<HTMLElement>('.inspector-pane') ??
          handle.parentElement);
  if (!panel || !container || !panel.getClientRects().length) return null;
  if (!container.clientWidth || !container.clientHeight) return null;
  const root = panel.closest<HTMLElement>('.app-shell') ?? container;
  const spec = panels[kind];
  const vertical = kind === 'tools';
  let available = container.clientHeight * 0.6;
  if (vertical) {
    // Always reserve an operable minimum viewport for `.document-content` even when
    // in-flow workbench notices (collapsed or expanded) and non-maximized bottom tools
    // are open simultaneously. User preferred `--panel-tools-height` is preserved untouched.
    const tabsHeight =
      container.querySelector<HTMLElement>('.document-tabs-shell')?.getBoundingClientRect()
        .height ?? 0;
    const noticeHeight =
      container.querySelector<HTMLElement>('.notice-toast-stack')?.getBoundingClientRect().height ??
      0;
    const toolHeaderHeight =
      handle
        .closest('.bottom-tools')
        ?.querySelector<HTMLElement>('.tool-header')
        ?.getBoundingClientRect().height || 30;
    const minDocumentHeight = Math.min(
      MIN_DOCUMENT_CONTENT_HEIGHT_PX,
      Math.round(container.clientHeight * 0.3),
    );
    const remainingForTools =
      container.clientHeight - (tabsHeight + noticeHeight + toolHeaderHeight) - minDocumentHeight;
    available = Math.min(available, remainingForTools);
  } else {
    const overlay = getComputedStyle(panel).position === 'absolute';
    const opposite = container.querySelector<HTMLElement>(
      kind === 'tree' ? '.inspector-pane' : '.project-tree',
    );
    const occupied =
      opposite && getComputedStyle(opposite).position !== 'absolute'
        ? opposite.getBoundingClientRect().width
        : 0;
    const rail = container.querySelector('.tool-rail')?.getBoundingClientRect().width ?? 42;
    available = container.clientWidth - rail - (overlay ? 32 : occupied + 320);
  }
  const floor = vertical ? MIN_CLAMPED_TOOLS_HEIGHT_PX : 100;
  const maximum = Math.max(floor, Math.floor(Math.min(600, available)));
  return {
    root,
    panel,
    container,
    minimum: Math.min(spec.minimum, maximum),
    maximum,
    size: Math.round(panel.getBoundingClientRect()[vertical ? 'height' : 'width']),
  };
}

export function PanelResizeHandle({ kind }: { kind: Panel }) {
  const { t } = useLocale();
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    pointerId: number;
    start: number;
    size: number;
    root: HTMLElement;
  } | null>(null);
  const [range, setRange] = useState({
    minimum: panels[kind].minimum as number,
    maximum: 600,
    size: panels[kind].minimum as number,
  });
  const [dragging, setDragging] = useState(false);
  const spec = panels[kind];
  const vertical = kind === 'tools';

  function resize(size: number) {
    const current = handle.current && geometry(handle.current, kind);
    if (!current) return;
    const bounded = Math.max(current.minimum, Math.min(current.maximum, Math.round(size)));
    current.root.style.setProperty(spec.variable, `${bounded}px`);
    current.root.style.setProperty(spec.maxVariable, `${current.maximum}px`);
    writePersistedPanelSize(kind, bounded);
    setRange({ minimum: current.minimum, maximum: current.maximum, size: bounded });
  }

  function finish() {
    const active = drag.current;
    drag.current = null;
    active?.root.classList.remove('panel-resizing');
    active?.root.style.removeProperty('--panel-resize-cursor');
    if (active && handle.current?.hasPointerCapture(active.pointerId)) {
      handle.current.releasePointerCapture(active.pointerId);
    }
    setDragging(false);
  }

  function reset() {
    const current = handle.current && geometry(handle.current, kind);
    current?.root.style.removeProperty(spec.variable);
    clearPersistedPanelSize(kind);
  }

  useEffect(() => {
    const node = handle.current;
    if (!node) return;
    let frame = 0;
    let lastPanel: HTMLElement | null = null;
    let lastRoot: HTMLElement | null = null;
    const container = node.closest(kind === 'tools' ? '.central-workspace' : '.workspace-frame');
    const fallbackRoot =
      node.closest<HTMLElement>('.app-shell') ??
      (container instanceof HTMLElement ? container : null);
    const sync = () => {
      const current = geometry(node, kind);
      if (!current) return;
      lastPanel = current.panel;
      lastRoot = current.root;
      // Constrain the rendered panel without overwriting the user's preferred
      // size, so shrinking the window or expanding workbench notices preserves
      // `.document-content` and automatically restores the layout afterwards.
      const limit = kind === 'tools' ? 'maxHeight' : 'maxWidth';
      const maximum = `${current.maximum}px`;
      if (current.panel.style[limit] !== maximum) current.panel.style[limit] = maximum;
      if (current.root.style.getPropertyValue(panels[kind].maxVariable) !== maximum) {
        current.root.style.setProperty(panels[kind].maxVariable, maximum);
      }
      const size = Math.round(
        current.panel.getBoundingClientRect()[kind === 'tools' ? 'height' : 'width'],
      );
      setRange({ minimum: current.minimum, maximum: current.maximum, size });
    };
    const scheduleSync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    };
    const observed = new Set<Element>();
    const observer = new ResizeObserver(scheduleSync);
    const syncObservedChildren = () => {
      if (!container) return;
      const nextTargets = new Set<Element>([container]);
      for (const panel of container.querySelectorAll(
        '.project-tree, .inspector-pane, .tool-content, .document-tabs-shell, .notice-toast-stack',
      )) {
        nextTargets.add(panel);
      }
      // Release removed nodes promptly so dynamically mounted/unmounted notice stacks never leak.
      for (const prev of Array.from(observed)) {
        if (!nextTargets.has(prev)) {
          observer.unobserve(prev);
          observed.delete(prev);
        }
      }
      for (const target of nextTargets) {
        if (!observed.has(target)) {
          observer.observe(target);
          observed.add(target);
        }
      }
    };
    syncObservedChildren();
    let mutationObserver: MutationObserver | null = null;
    if (container && kind === 'tools' && typeof MutationObserver === 'function') {
      mutationObserver = new MutationObserver(() => {
        syncObservedChildren();
        scheduleSync();
      });
      mutationObserver.observe(container, { childList: true });
    }
    sync();
    frame = requestAnimationFrame(sync);
    return () => {
      observer.disconnect();
      observed.clear();
      mutationObserver?.disconnect();
      cancelAnimationFrame(frame);
      if (kind === 'tools') {
        lastPanel?.style.removeProperty('max-height');
        // Clear dynamic ceiling variable on unmount while strictly preserving `--panel-tools-height`.
        (lastRoot ?? fallbackRoot)?.style.removeProperty(panels[kind].maxVariable);
      }
      drag.current?.root.classList.remove('panel-resizing');
      drag.current?.root.style.removeProperty('--panel-resize-cursor');
      drag.current = null;
    };
  }, [kind]);

  return (
    <div
      ref={handle}
      className={`panel-resize-handle panel-resize-${kind}${dragging ? ' is-dragging' : ''}`}
      role="separator"
      tabIndex={0}
      aria-label={t('editor.resize.label', { panel: t(spec.label) })}
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      aria-valuemin={range.minimum}
      aria-valuemax={range.maximum}
      aria-valuenow={range.size}
      aria-valuetext={`${range.size}px`}
      title={t('editor.resize.help', { panel: t(spec.label) })}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const current = geometry(event.currentTarget, kind);
        if (!current) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          start: vertical ? event.clientY : event.clientX,
          size: current.size,
          root: current.root,
        };
        current.root.style.setProperty(
          '--panel-resize-cursor',
          vertical ? 'row-resize' : 'col-resize',
        );
        current.root.classList.add('panel-resizing');
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.pointerId !== event.pointerId) return;
        const position = vertical ? event.clientY : event.clientX;
        resize(active.size + (position - active.start) * spec.direction);
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointerId === event.pointerId) finish();
      }}
      onPointerCancel={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        resize(drag.current.size);
        finish();
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId === event.pointerId) finish();
      }}
      onDoubleClick={reset}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && drag.current) {
          resize(drag.current.size);
          finish();
          event.stopPropagation();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          finish();
          reset();
        } else {
          const current = geometry(event.currentTarget, kind);
          if (!current) return;
          let direction = 0;
          if (event.key === (vertical ? 'ArrowDown' : 'ArrowRight')) direction = 1;
          else if (event.key === (vertical ? 'ArrowUp' : 'ArrowLeft')) direction = -1;
          if (!direction && !['Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          let size = current.size + direction * spec.direction * (event.shiftKey ? 40 : 10);
          if (event.key === 'Home') size = current.minimum;
          else if (event.key === 'End') size = current.maximum;
          resize(size);
        }
      }}
    />
  );
}
