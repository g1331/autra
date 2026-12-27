import { forwardRef, useId } from 'react';
import type { ComponentPropsWithoutRef, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { Slot } from 'radix-ui';
import { DisabledTooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export type ButtonProps = Omit<ComponentPropsWithoutRef<'button'>, 'type'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  type?: 'button' | 'submit' | 'reset';
  icon?: ReactNode;
  busy?: boolean;
  /** Accessible explanation surfaced via focusable DisabledTooltip and aria-describedby when disabled. */
  disabledReason?: string | null;
  /** Render props onto the single child element via Radix Slot instead of wrapping with <button>. */
  asChild?: boolean;
};

/**
 * Unified workbench button primitive bound to Direction A semantic tokens.
 * - Defaults `type="button"` to avoid unintended form submission.
 * - Preserves exact width during `busy` by keeping content in layout with `visibility: hidden`.
 * - Surfaces `disabledReason` via both a keyboard-focusable tooltip wrapper and `aria-describedby`.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    type,
    icon,
    busy = false,
    disabled = false,
    disabledReason,
    asChild = false,
    className,
    children,
    onClick,
    onKeyDown,
    'aria-describedby': ariaDescribedBy,
    'aria-disabled': ariaDisabled,
    ...rest
  },
  ref,
) {
  const reasonId = useId();
  const trimmedReason = disabled ? (disabledReason?.trim() ?? '') : '';
  const hasChildren =
    children !== undefined && children !== null && children !== false && children !== '';
  const isIconOnly = Boolean(icon) && !hasChildren;
  const isSoftDisabled = !disabled && (busy || ariaDisabled === true || ariaDisabled === 'true');

  const classes = [
    'autra-btn',
    `autra-btn-${variant}`,
    `autra-btn-${size}`,
    isIconOnly ? 'is-icon-only' : '',
    busy ? 'is-busy' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const describedBy = [ariaDescribedBy, trimmedReason ? reasonId : ''].filter(Boolean).join(' ');

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (disabled || isSoftDisabled) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onClick?.(event);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (isSoftDisabled && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      return;
    }
    onKeyDown?.(event);
  };

  const control = asChild ? (
    <Slot.Root
      ref={ref}
      className={classes}
      data-variant={variant}
      data-size={size}
      data-busy={busy ? 'true' : undefined}
      aria-busy={busy || undefined}
      aria-disabled={disabled || isSoftDisabled ? true : undefined}
      aria-describedby={describedBy || undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      {...(type !== undefined ? { type } : {})}
      {...rest}
    >
      {icon ? (
        <span className="autra-btn-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <Slot.Slottable>{children}</Slot.Slottable>
      {busy ? <span className="autra-btn-spinner" aria-hidden="true" /> : null}
    </Slot.Root>
  ) : (
    <button
      ref={ref}
      type={type ?? 'button'}
      className={classes}
      disabled={disabled}
      data-variant={variant}
      data-size={size}
      data-busy={busy ? 'true' : undefined}
      aria-busy={busy || undefined}
      aria-disabled={isSoftDisabled ? true : ariaDisabled}
      aria-describedby={describedBy || undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      {...rest}
    >
      <span className="autra-btn-content" aria-hidden={busy || undefined}>
        {icon ? (
          <span className="autra-btn-icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        {hasChildren ? <span className="autra-btn-label">{children}</span> : null}
      </span>
      {busy ? <span className="autra-btn-spinner" aria-hidden="true" /> : null}
    </button>
  );

  if (!trimmedReason) return control;

  return (
    <>
      <DisabledTooltip disabled reason={trimmedReason}>
        {control}
      </DisabledTooltip>
      <span id={reasonId} className="visually-hidden">
        {trimmedReason}
      </span>
    </>
  );
});
