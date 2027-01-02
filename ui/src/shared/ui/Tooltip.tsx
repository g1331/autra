import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type {
  FocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  ReactElement,
  ReactNode,
} from 'react';
import { Tooltip as Primitive } from 'radix-ui';

const HasTooltipProviderContext = createContext(false);

const KEYBOARD_NAV_KEYS = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

let keyboardNavActive = false;
let suppressedFocusTarget: HTMLElement | null = null;
let modalityListenerRefs = 0;

function handleDocumentKeyDown(event: KeyboardEvent) {
  if (!event.ctrlKey && !event.metaKey && !event.altKey && KEYBOARD_NAV_KEYS.has(event.key)) {
    keyboardNavActive = true;
    suppressedFocusTarget = null;
  } else {
    keyboardNavActive = false;
  }
}

function handleDocumentPointerDown() {
  keyboardNavActive = false;
}

function handleWindowBlur() {
  keyboardNavActive = false;
}

function retainModalityTracking() {
  if (typeof window === 'undefined') return () => {};
  if (modalityListenerRefs === 0) {
    window.addEventListener('keydown', handleDocumentKeyDown, true);
    window.addEventListener('pointerdown', handleDocumentPointerDown, true);
    window.addEventListener('mousedown', handleDocumentPointerDown, true);
    window.addEventListener('blur', handleWindowBlur);
  }
  modalityListenerRefs += 1;
  return () => {
    modalityListenerRefs = Math.max(0, modalityListenerRefs - 1);
    if (modalityListenerRefs === 0) {
      window.removeEventListener('keydown', handleDocumentKeyDown, true);
      window.removeEventListener('pointerdown', handleDocumentPointerDown, true);
      window.removeEventListener('mousedown', handleDocumentPointerDown, true);
      window.removeEventListener('blur', handleWindowBlur);
      keyboardNavActive = false;
      suppressedFocusTarget = null;
    }
  };
}

/**
 * Restores focus to a control (e.g., dialog close auto-focus) while preventing Radix
 * Tooltip from auto-opening and sticking open on programmatic focus return.
 * Subsequent active mouse hover or keyboard Tab/arrow navigation still opens the tooltip.
 */
export function focusWithoutTooltip(
  element: HTMLElement | null | undefined,
  options?: FocusOptions,
): void {
  if (!element || !element.isConnected) return;
  suppressedFocusTarget = element;
  keyboardNavActive = false;
  try {
    element.focus(options);
  } finally {
    if (suppressedFocusTarget === element) {
      suppressedFocusTarget = null;
    }
  }
}

/** Shared root tooltip provider so moving across adjacent icon buttons follows with zero lag. */
export function TooltipProvider({
  children,
  delayDuration = 450,
  skipDelayDuration = 300,
}: {
  children: ReactNode;
  delayDuration?: number;
  skipDelayDuration?: number;
}) {
  useEffect(() => retainModalityTracking(), []);

  return (
    <HasTooltipProviderContext.Provider value={true}>
      <Primitive.Provider
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        disableHoverableContent
      >
        {children}
      </Primitive.Provider>
    </HasTooltipProviderContext.Provider>
  );
}

/** The hint of an icon button; the button keeps its own accessible name. */
export function Tooltip({
  label,
  side = 'bottom',
  openOnOverflow = false,
  disabled = false,
  children,
}: {
  label: string;
  /** For transient text driven by hover/focus on another control. */
  openOnOverflow?: boolean;
  /** Suppresses tooltip display without unmounting the trigger element. */
  disabled?: boolean;
  side?: 'top' | 'right' | 'bottom' | 'left';
  children: ReactElement;
}) {
  const hasProvider = useContext(HasTooltipProviderContext);
  const [open, setOpen] = useState(false);
  const suppressFocusOpenRef = useRef(false);
  const trimmedLabel = label.trim();

  useEffect(() => retainModalityTracking(), []);

  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = trigger.current;
    if (!openOnOverflow || !el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setOpen(el.scrollWidth > el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [openOnOverflow, label]);

  const handleTriggerFocus = (event: FocusEvent<HTMLElement>) => {
    const el = event.currentTarget;
    const explicitlySuppressed = Boolean(
      suppressedFocusTarget && (suppressedFocusTarget === el || el.contains(suppressedFocusTarget)),
    );
    if (explicitlySuppressed || !keyboardNavActive) {
      // Prevent Radix TooltipTrigger's composed onFocus from invoking TooltipProvider.onOpen(),
      // which would otherwise clear isOpenDelayedRef and skip the 450ms hover delay on the next hover.
      // Native focus events are non-cancelable, so DOM focus stays intact on the trigger.
      event.preventDefault();
      suppressFocusOpenRef.current = true;
      queueMicrotask(() => {
        suppressFocusOpenRef.current = false;
      });
      return;
    }
    suppressFocusOpenRef.current = false;
  };

  const handleTriggerPointerMove = () => {
    suppressFocusOpenRef.current = false;
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled && nextOpen) {
      setOpen(false);
      return;
    }
    if (nextOpen && suppressFocusOpenRef.current) {
      suppressFocusOpenRef.current = false;
      return;
    }
    suppressFocusOpenRef.current = false;
    setOpen(nextOpen);
  };

  const root = (
    <Primitive.Root open={disabled ? false : open} onOpenChange={handleOpenChange}>
      <Primitive.Trigger
        asChild
        ref={openOnOverflow ? trigger : undefined}
        data-tooltip-label={!disabled && trimmedLabel ? trimmedLabel : undefined}
        onFocus={handleTriggerFocus}
        onPointerMove={handleTriggerPointerMove}
      >
        {children}
      </Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content className="tooltip" side={side} sideOffset={4} collisionPadding={6}>
          {label}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
  if (hasProvider) return root;
  return (
    <Primitive.Provider delayDuration={450} skipDelayDuration={300} disableHoverableContent>
      {root}
    </Primitive.Provider>
  );
}

/**
 * Wraps a button or control with a hoverable/focusable span when disabled so
 * users always receive a clear explanation tooltip instead of a silent disabled control.
 */
export function DisabledTooltip({
  reason,
  disabled,
  side = 'bottom',
  tabIndex = 0,
  onKeyDown,
  onFocus,
  onBlur,
  children,
}: {
  reason?: string | null;
  disabled?: boolean;
  side?: 'top' | 'right' | 'bottom' | 'left';
  tabIndex?: number;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLSpanElement>) => void;
  onFocus?: (event: FocusEvent<HTMLSpanElement>) => void;
  onBlur?: (event: FocusEvent<HTMLSpanElement>) => void;
  children: ReactElement;
}) {
  const label = reason?.trim();
  if (!disabled || !label) return children;
  return (
    <Tooltip label={label} side={side}>
      <span
        className="disabled-tooltip-wrap"
        tabIndex={tabIndex}
        data-disabled-reason={label}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        {children}
      </span>
    </Tooltip>
  );
}
