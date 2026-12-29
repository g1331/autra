import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Button } from './Button';
import { iconSize } from './icons';

/**
 * Pure CSS Grid height transition container (`grid-template-rows: 0fr -> 1fr`).
 * Keeps vertical padding inside children so collapsed height strictly converges to 0px,
 * and applies `aria-hidden` + `inert` when closed so keyboard Tab never enters hidden controls.
 */
export function CollapsiblePanel({
  open,
  id,
  className,
  innerClassName,
  children,
}: {
  open: boolean;
  id?: string;
  className?: string;
  innerClassName?: string;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      className={['collapsible-grid', className].filter(Boolean).join(' ')}
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
    >
      <div className={['collapsible-grid-inner', innerClassName].filter(Boolean).join(' ')}>
        {children}
      </div>
    </div>
  );
}

export function Disclosure({
  label,
  meta,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  variant = 'default',
  className,
  triggerClassName,
  panelClassName,
  testId,
  children,
}: {
  label: ReactNode;
  meta?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  variant?: 'default' | 'inline';
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
  testId?: string;
  children: ReactNode;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
  const panelId = useId();
  const toggle = () => {
    const next = !open;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  return (
    <div
      className={['disclosure', variant === 'inline' ? 'is-inline' : '', className]
        .filter(Boolean)
        .join(' ')}
      data-open={open ? 'true' : 'false'}
      data-testid={testId}
    >
      <Button
        variant="ghost"
        size="sm"
        className={['disclosure-trigger', triggerClassName].filter(Boolean).join(' ')}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
        icon={
          <ChevronRight
            size={iconSize.inline}
            className="collapsible-chevron"
            data-open={open ? 'true' : 'false'}
            aria-hidden="true"
          />
        }
      >
        <span className="disclosure-label">{label}</span>
        {meta ? <span className="disclosure-meta">{meta}</span> : null}
      </Button>
      <CollapsiblePanel open={open} id={panelId}>
        <div className={['disclosure-panel', panelClassName].filter(Boolean).join(' ')}>
          {children}
        </div>
      </CollapsiblePanel>
    </div>
  );
}
