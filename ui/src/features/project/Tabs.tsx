import { Button } from '../../shared/ui';
import { Fragment, useEffect, useRef, useState } from 'react';
import { ContextMenu } from 'radix-ui';
import type {
  CSSProperties,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import { Tooltip } from '../../shared/ui/Tooltip';

const DRAG_THRESHOLD_PX = 6;
const AUTO_SCROLL_EDGE_PX = 28;
const AUTO_SCROLL_MAX_STEP_PX = 12;

export type TabContextMenuItem = {
  key: string;
  label: string;
  shortcut?: string;
  group?: string;
  disabled?: boolean;
  onSelect: () => void;
};

export type TabItem<K extends string> = {
  key: K;
  label: ReactNode;
  docKind?: string;
  icon?: ReactNode;
  /** Pointer close button beside the tab, out of the tab order; Delete closes from the keyboard. */
  onClose?: () => void;
  /** Disables close button, middle-click close, and Delete close when true. */
  closeDisabled?: boolean;
  closeDisabledReason?: string | null;
  closeLabel?: string;
  closeIcon?: ReactNode;
  /** Optional IDE-style context menu items (Close, Close Others, Close to the Right, Close All). */
  contextMenuItems?: TabContextMenuItem[];
};

type TabRect = {
  left: number;
  width: number;
  center: number;
};

type DragSession = {
  pointerId: number;
  signature: string;
  originIndex: number;
  targetIndex: number;
  startX: number;
  lastClientX: number;
  startScrollLeft: number;
  scrollContainer: HTMLElement | null;
  captureElement: HTMLElement;
  active: boolean;
  rects: TabRect[];
  minTranslateX: number;
  maxTranslateX: number;
  autoScrollRaf: number;
};

type DragVisual = {
  signature: string;
  originIndex: number;
  targetIndex: number;
  deltaX: number;
  originWidth: number;
};

export const tabId = (id: string, key: string) => `${id}-tab-${key}`;
export const tabPanelId = (id: string) => `${id}-panel`;

/** Props for the single panel that shows the selected tab's content. */
export function tabPanelProps(id: string, selected: string) {
  return {
    id: tabPanelId(id),
    role: 'tabpanel',
    'aria-labelledby': tabId(id, selected),
  } as const;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function findHorizontalScroller(element: HTMLElement | null): HTMLElement | null {
  let current = element?.parentElement ?? null;
  while (current) {
    const style = window.getComputedStyle(current);
    if (
      current.classList.contains('document-tabs') ||
      style.overflowX === 'auto' ||
      style.overflowX === 'scroll'
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

/**
 * WAI-ARIA tab list with one tab stop, arrow keys, Home and End. Selection
 * follows focus unless `manual`, where Enter or Space activates the tab; use
 * it when activation does more than swap visible content.
 */
export function Tabs<K extends string>({
  id,
  label,
  items,
  selected,
  onSelect,
  onReorder,
  orientation = 'horizontal',
  manual = false,
  className,
}: {
  id: string;
  label: string;
  items: TabItem<K>[];
  selected: K;
  onSelect: (key: K) => void;
  /** Enables pointer-captured horizontal drag-to-reorder when provided. */
  onReorder?: (fromIndex: number, toIndex: number) => void;
  orientation?: 'horizontal' | 'vertical';
  manual?: boolean;
  className?: string;
}) {
  const [previous, next] =
    orientation === 'vertical' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
  const tablistRef = useRef<HTMLDivElement>(null);
  const chipRefs = useRef<Map<K, HTMLSpanElement>>(new Map());
  const dragRef = useRef<DragSession | null>(null);
  const onReorderRef = useRef(onReorder);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const [dragVisual, setDragVisual] = useState<DragVisual | null>(null);
  const tabOrderSignature = items.map((item) => item.key).join('\0');
  const tabOrderSignatureRef = useRef(tabOrderSignature);
  const activeDragVisual = dragVisual?.signature === tabOrderSignature ? dragVisual : null;

  useEffect(() => {
    onReorderRef.current = onReorder;
  }, [onReorder]);

  useEffect(() => {
    tabOrderSignatureRef.current = tabOrderSignature;
    const active = dragRef.current;
    if (!active || active.signature === tabOrderSignature) return;
    // Abort an in-flight drag immediately when the ordered tab sequence mutates mid-drag (e.g. Ctrl+W / Delete).
    dragRef.current = null;
    cancelAnimationFrame(active.autoScrollRaf);
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    if (active.captureElement.hasPointerCapture?.(active.pointerId)) {
      active.captureElement.releasePointerCapture?.(active.pointerId);
    }
    const timer = window.setTimeout(() => setDragVisual(null), 0);
    return () => window.clearTimeout(timer);
  }, [tabOrderSignature]);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;
      const active = dragRef.current;
      if (active) {
        cancelAnimationFrame(active.autoScrollRaf);
        if (active.captureElement.hasPointerCapture?.(active.pointerId)) {
          active.captureElement.releasePointerCapture?.(active.pointerId);
        }
        dragRef.current = null;
      }
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
    };
  }, []);

  function updateDragPosition(session: DragSession, clientX: number) {
    session.lastClientX = clientX;
    const scrollDelta = session.scrollContainer
      ? session.scrollContainer.scrollLeft - session.startScrollLeft
      : 0;
    const rawDelta = clientX - session.startX + scrollDelta;
    const clampedDelta = clamp(rawDelta, session.minTranslateX, session.maxTranslateX);
    const originRect = session.rects[session.originIndex];
    const draggedLeft = originRect.left + clampedDelta;
    const draggedRight = draggedLeft + originRect.width;

    let nextTarget = session.originIndex;
    if (clampedDelta > 0) {
      for (let index = session.originIndex + 1; index < session.rects.length; index += 1) {
        if (draggedRight >= session.rects[index].center) nextTarget = index;
        else break;
      }
    } else if (clampedDelta < 0) {
      for (let index = session.originIndex - 1; index >= 0; index -= 1) {
        if (draggedLeft <= session.rects[index].center) nextTarget = index;
        else break;
      }
    }

    session.targetIndex = nextTarget;
    setDragVisual({
      signature: session.signature,
      originIndex: session.originIndex,
      targetIndex: nextTarget,
      deltaX: clampedDelta,
      originWidth: originRect.width,
    });
  }

  function finishDrag(commit: boolean, { suppressClick = true } = {}) {
    const session = dragRef.current;
    if (!session) return;
    dragRef.current = null;
    cancelAnimationFrame(session.autoScrollRaf);
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    if (session.captureElement.hasPointerCapture?.(session.pointerId)) {
      session.captureElement.releasePointerCapture?.(session.pointerId);
    }

    const wasActive = session.active;
    const fromIndex = session.originIndex;
    const toIndex = session.targetIndex;

    if (wasActive && suppressClick) {
      suppressClickRef.current = true;
      if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false;
        suppressTimerRef.current = null;
      }, 0);
    } else if (!suppressClick) {
      suppressClickRef.current = false;
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
    }

    setDragVisual(null);
    if (commit && wasActive && fromIndex !== toIndex) {
      onReorderRef.current?.(fromIndex, toIndex);
    }
  }

  function startAutoScrollLoop(session: DragSession) {
    const step = () => {
      if (dragRef.current !== session || !session.active) return;
      const scroller = session.scrollContainer;
      if (scroller && scroller.scrollWidth > scroller.clientWidth) {
        const bounds = scroller.getBoundingClientRect();
        let delta = 0;
        if (session.lastClientX < bounds.left + AUTO_SCROLL_EDGE_PX) {
          const ratio = clamp(
            (bounds.left + AUTO_SCROLL_EDGE_PX - session.lastClientX) / AUTO_SCROLL_EDGE_PX,
            0,
            1,
          );
          delta = -Math.ceil(ratio * AUTO_SCROLL_MAX_STEP_PX);
        } else if (session.lastClientX > bounds.right - AUTO_SCROLL_EDGE_PX) {
          const ratio = clamp(
            (session.lastClientX - (bounds.right - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX,
            0,
            1,
          );
          delta = Math.ceil(ratio * AUTO_SCROLL_MAX_STEP_PX);
        }
        if (delta !== 0) {
          const previousScroll = scroller.scrollLeft;
          scroller.scrollLeft = clamp(
            previousScroll + delta,
            0,
            scroller.scrollWidth - scroller.clientWidth,
          );
          if (scroller.scrollLeft !== previousScroll) {
            updateDragPosition(session, session.lastClientX);
          }
        }
      }
      session.autoScrollRaf = requestAnimationFrame(step);
    };
    session.autoScrollRaf = requestAnimationFrame(step);
  }

  function handleChipPointerDown(index: number, event: ReactPointerEvent<HTMLSpanElement>) {
    if (!onReorder || orientation !== 'horizontal' || items.length <= 1) return;
    if (event.button !== 0 || !event.isPrimary) return;
    if ((event.target as Element | null)?.closest('.tab-close')) return;

    if (dragRef.current) {
      finishDrag(false, { suppressClick: false });
    } else if (cleanupListenersRef.current) {
      cleanupListenersRef.current();
      cleanupListenersRef.current = null;
    }

    const scrollContainer = findHorizontalScroller(tablistRef.current);
    const containerLeft = scrollContainer?.getBoundingClientRect().left ?? 0;
    const startScrollLeft = scrollContainer?.scrollLeft ?? 0;

    const rects: TabRect[] = items.map((entry) => {
      const node = chipRefs.current.get(entry.key);
      const rect = node?.getBoundingClientRect();
      const left = rect ? rect.left - containerLeft + startScrollLeft : 0;
      const width = rect?.width ?? 0;
      return { left, width, center: left + width / 2 };
    });

    const originRect = rects[index];
    const firstRect = rects[0];
    const lastRect = rects[rects.length - 1];
    if (!originRect || !firstRect || !lastRect) return;

    const minTranslateX = firstRect.left - originRect.left;
    const maxTranslateX = lastRect.left + lastRect.width - (originRect.left + originRect.width);

    const session: DragSession = {
      pointerId: event.pointerId,
      signature: tabOrderSignature,
      originIndex: index,
      targetIndex: index,
      startX: event.clientX,
      lastClientX: event.clientX,
      startScrollLeft,
      scrollContainer,
      captureElement: event.currentTarget,
      active: false,
      rects,
      minTranslateX,
      maxTranslateX,
      autoScrollRaf: 0,
    };

    dragRef.current = session;

    const onWindowPointerMove = (moveEvent: PointerEvent) => {
      const current = dragRef.current;
      if (!current || current.pointerId !== moveEvent.pointerId) return;
      if (current.signature !== tabOrderSignatureRef.current) {
        finishDrag(false);
        return;
      }
      if (!current.active) {
        if (Math.abs(moveEvent.clientX - current.startX) < DRAG_THRESHOLD_PX) return;
        current.active = true;
        try {
          current.captureElement.setPointerCapture?.(moveEvent.pointerId);
        } catch {
          // Ignore synthetic PointerEvents without an active pointer in test environments.
        }
        startAutoScrollLoop(current);
      }
      moveEvent.preventDefault();
      updateDragPosition(current, moveEvent.clientX);
    };

    const onWindowPointerUp = (upEvent: PointerEvent) => {
      const current = dragRef.current;
      if (!current || current.pointerId !== upEvent.pointerId) return;
      finishDrag(current.signature === tabOrderSignatureRef.current);
    };

    const onWindowPointerCancel = (cancelEvent: PointerEvent) => {
      if (dragRef.current?.pointerId !== cancelEvent.pointerId) return;
      finishDrag(false);
    };

    const onWindowKeyDown = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== 'Escape' || !dragRef.current) return;
      if (dragRef.current.active) {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
      }
      finishDrag(false);
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('keydown', onWindowKeyDown, { capture: true });
    cleanupListenersRef.current = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      window.removeEventListener('keydown', onWindowKeyDown, { capture: true });
    };
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    );
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    if (event.key === 'Delete' && items[index].onClose && !items[index].closeDisabled) {
      event.preventDefault();
      items[index].onClose();
      return;
    }
    const target =
      event.key === previous
        ? (index - 1 + tabs.length) % tabs.length
        : event.key === next
          ? (index + 1) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1;
    if (target < 0) return;
    event.preventDefault();
    tabs[target].focus();
    if (!manual) onSelect(items[target].key);
  }

  const draggable = Boolean(onReorder) && orientation === 'horizontal' && items.length > 1;
  const tablistClass = [className, activeDragVisual ? 'is-tab-dragging' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={tablistRef}
      role="tablist"
      aria-label={label}
      aria-orientation={orientation}
      className={tablistClass || undefined}
      onKeyDown={keyDown}
      onClickCapture={(event) => {
        if (!suppressClickRef.current) return;
        suppressClickRef.current = false;
        if (suppressTimerRef.current !== null) {
          window.clearTimeout(suppressTimerRef.current);
          suppressTimerRef.current = null;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {items.map((item, index) => {
        const active = item.key === selected;
        const closable = Boolean(item.onClose) && !item.closeDisabled;
        const closeReason = item.closeDisabled ? item.closeDisabledReason : null;
        const isDragged = activeDragVisual?.originIndex === index;
        let shiftX = 0;
        if (activeDragVisual && !isDragged) {
          if (
            activeDragVisual.originIndex < activeDragVisual.targetIndex &&
            index > activeDragVisual.originIndex &&
            index <= activeDragVisual.targetIndex
          ) {
            shiftX = -activeDragVisual.originWidth;
          } else if (
            activeDragVisual.originIndex > activeDragVisual.targetIndex &&
            index >= activeDragVisual.targetIndex &&
            index < activeDragVisual.originIndex
          ) {
            shiftX = activeDragVisual.originWidth;
          }
        }
        const chipClass = [
          active ? 'active' : '',
          draggable ? 'is-reorderable' : '',
          isDragged ? 'is-dragging' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const tabChip = (
          <span
            key={item.key}
            ref={(node) => {
              if (node) chipRefs.current.set(item.key, node);
              else chipRefs.current.delete(item.key);
            }}
            role="presentation"
            className={chipClass || undefined}
            style={
              {
                '--tab-drag-x': activeDragVisual
                  ? `${isDragged ? activeDragVisual.deltaX : shiftX}px`
                  : undefined,
              } as CSSProperties
            }
            onPointerDown={(event) => handleChipPointerDown(index, event)}
            onMouseDown={(event) => {
              // Prevent middle-click autoscroll indicator before auxclick closes the tab.
              if (event.button === 1 && closable) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1 && closable) {
                event.preventDefault();
                item.onClose?.();
              }
            }}
          >
            <Button
              type="button"
              role="tab"
              icon={item.icon}
              className="project-tab"
              variant="ghost"
              id={tabId(id, item.key)}
              data-doc-kind={item.docKind}
              aria-selected={active}
              aria-controls={tabPanelId(id)}
              aria-keyshortcuts={closable ? 'Delete' : undefined}
              aria-description={closeReason ?? undefined}
              tabIndex={active ? 0 : -1}
              onClick={() => onSelect(item.key)}
            >
              {item.label}
            </Button>
            {item.onClose ? (
              <Tooltip label={closeReason ?? item.closeLabel ?? ''}>
                <Button
                  icon={item.closeIcon}
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="tab-close"
                  tabIndex={-1}
                  disabled={item.closeDisabled}
                  aria-label={item.closeLabel}
                  onClick={closable ? item.onClose : undefined}
                />
              </Tooltip>
            ) : null}
          </span>
        );
        if (!item.contextMenuItems?.length) return tabChip;
        return (
          <ContextMenu.Root key={item.key}>
            <ContextMenu.Trigger asChild>{tabChip}</ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content className="menu-popup" loop>
                {item.contextMenuItems.map((entry, entryIndex) => (
                  <Fragment key={entry.key}>
                    {entryIndex > 0 &&
                    item.contextMenuItems![entryIndex - 1].group !== entry.group ? (
                      <ContextMenu.Separator />
                    ) : null}
                    <ContextMenu.Item
                      className="menu-item"
                      aria-disabled={entry.disabled ? true : undefined}
                      aria-keyshortcuts={entry.shortcut}
                      onSelect={(event) => {
                        if (entry.disabled) event.preventDefault();
                        else entry.onSelect();
                      }}
                    >
                      <span>{entry.label}</span>
                      {entry.shortcut ? <kbd aria-hidden="true">{entry.shortcut}</kbd> : null}
                    </ContextMenu.Item>
                  </Fragment>
                ))}
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        );
      })}
    </div>
  );
}
