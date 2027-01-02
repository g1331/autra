import { forwardRef, useId } from 'react';
import type {
  ComponentPropsWithoutRef,
  FocusEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from 'react';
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
};

/**
 * Unified workbench button primitive bound to Direction A semantic tokens.
 * - Defaults `type="button"` to avoid unintended form submission.
 * - Preserves exact width and accessible name during `busy` via `opacity: 0` on flow content.
 * - Surfaces `disabledReason` via both a keyboard-focusable tooltip wrapper and `aria-describedby`.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    type = 'button',
    icon,
    busy = false,
    disabled = false,
    disabledReason,
    className,
    children,
    tabIndex,
    onClick,
    onKeyDown,
    onFocus,
    onBlur,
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
    if ((disabled || isSoftDisabled) && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      return;
    }
    onKeyDown?.(event);
  };

  const handleWrapperKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      return;
    }
    onKeyDown?.(event as unknown as KeyboardEvent<HTMLButtonElement>);
  };

  const control = (
    <button
      ref={ref}
      type={type}
      className={classes}
      disabled={disabled}
      tabIndex={trimmedReason ? undefined : tabIndex}
      data-variant={variant}
      data-size={size}
      data-busy={busy ? 'true' : undefined}
      aria-busy={busy || undefined}
      aria-disabled={isSoftDisabled ? true : ariaDisabled}
      aria-describedby={describedBy || undefined}
      onClick={handleClick}
      onKeyDown={trimmedReason ? undefined : handleKeyDown}
      onFocus={trimmedReason ? undefined : onFocus}
      onBlur={trimmedReason ? undefined : onBlur}
      {...rest}
    >
      <span className="autra-btn-content">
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

  const wrapperTabIndex = typeof tabIndex === 'number' ? tabIndex : 0;

  return (
    <>
      <DisabledTooltip
        disabled
        reason={trimmedReason}
        tabIndex={wrapperTabIndex}
        onKeyDown={handleWrapperKeyDown}
        onFocus={
          onFocus
            ? (event) => onFocus(event as unknown as FocusEvent<HTMLButtonElement>)
            : undefined
        }
        onBlur={
          onBlur ? (event) => onBlur(event as unknown as FocusEvent<HTMLButtonElement>) : undefined
        }
      >
        {control}
      </DisabledTooltip>
      <span id={reasonId} className="visually-hidden">
        {trimmedReason}
      </span>
    </>
  );
});
