import { useState } from 'react';
import type { FocusEventHandler, KeyboardEventHandler } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Select } from 'radix-ui';
import { iconSize } from './icons';

const EMPTY_SENTINEL = '__AUTRA_SELECT_EMPTY__';

export type SelectOption = {
  value: string;
  label: string;
  /** Optional compact label rendered in the trigger while dropdown items display full `label`. */
  triggerLabel?: string;
  disabled?: boolean;
};

export type SelectFieldProps = {
  value: string;
  options: readonly SelectOption[];
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  ariaInvalid?: boolean;
  title?: string;
  className?: string;
  variant?: 'default' | 'cell' | 'compact';
  dataFieldId?: string;
  onFocus?: FocusEventHandler<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  onCloseAutoFocus?: (event: Event) => void;
};

const encodeValue = (value: string) => (value === '' ? EMPTY_SENTINEL : value);
const decodeValue = (value: string) => (value === EMPTY_SENTINEL ? '' : value);

/**
 * Unified custom select popover built on Radix Select with Autra design tokens.
 * Replaces all browser-native <select> elements across light and dark themes.
 */
export function SelectField({
  value,
  options,
  onValueChange,
  placeholder,
  disabled,
  id,
  name,
  ariaLabel,
  ariaDescribedBy,
  ariaInvalid,
  title,
  className,
  variant = 'default',
  dataFieldId,
  onFocus,
  onKeyDown,
  onCloseAutoFocus,
}: SelectFieldProps) {
  const [open, setOpen] = useState(false);
  const currentOption = options.find((option) => option.value === value);
  const encodedValue = currentOption ? encodeValue(value) : undefined;
  const triggerClass = [
    'select-trigger',
    variant === 'cell' ? 'is-cell' : variant === 'compact' ? 'is-compact' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Select.Root
      open={open}
      onOpenChange={setOpen}
      value={encodedValue}
      onValueChange={(next) => onValueChange(decodeValue(next))}
      disabled={disabled}
      name={name}
    >
      <Select.Trigger
        id={id}
        className={triggerClass}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        title={title ?? currentOption?.label ?? placeholder}
        data-field-id={dataFieldId}
        data-select-name={name}
        data-select-value={value}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
      >
        <span className="select-trigger-value">
          {currentOption?.triggerLabel ? (
            <span>{currentOption.triggerLabel}</span>
          ) : open ? (
            <Select.Value placeholder={placeholder ?? currentOption?.label ?? ''} />
          ) : (
            <span>{currentOption?.label ?? placeholder ?? ''}</span>
          )}
        </span>
        <Select.Icon className="select-trigger-icon" aria-hidden="true">
          <ChevronDown size={iconSize.inline} />
        </Select.Icon>
      </Select.Trigger>
      {open ? (
        <Select.Portal>
          <Select.Content
            className="select-content"
            position="popper"
            sideOffset={4}
            collisionPadding={8}
            onCloseAutoFocus={onCloseAutoFocus}
          >
            <Select.Viewport className="select-viewport">
              {options.map((option) => (
                <Select.Item
                  key={encodeValue(option.value)}
                  value={encodeValue(option.value)}
                  disabled={option.disabled}
                  className="select-item"
                  data-select-option-value={option.value}
                  title={option.label}
                >
                  <span className="select-item-text">
                    <Select.ItemText>{option.label}</Select.ItemText>
                  </span>
                  <Select.ItemIndicator className="select-item-check" aria-hidden="true">
                    <Check size={iconSize.inline} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      ) : null}
    </Select.Root>
  );
}
