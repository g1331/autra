import { createContext, useContext } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { Tooltip as Primitive } from 'radix-ui';

const HasTooltipProviderContext = createContext(false);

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
  children,
}: {
  label: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  children: ReactElement;
}) {
  const hasProvider = useContext(HasTooltipProviderContext);
  const trimmedLabel = label.trim();
  const root = (
    <Primitive.Root>
      <Primitive.Trigger asChild data-tooltip-label={trimmedLabel || undefined}>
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
  children,
}: {
  reason?: string | null;
  disabled?: boolean;
  side?: 'top' | 'right' | 'bottom' | 'left';
  children: ReactElement;
}) {
  const label = reason?.trim();
  if (!disabled || !label) return children;
  return (
    <Tooltip label={label} side={side}>
      <span className="disabled-tooltip-wrap" tabIndex={0} data-disabled-reason={label}>
        {children}
      </span>
    </Tooltip>
  );
}
