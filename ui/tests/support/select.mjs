import { fireEvent } from '@testing-library/react';

/**
 * Selects an option in a Radix SelectField (role="combobox") in jsdom tests.
 */
export function chooseSelectOption(trigger, value) {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const options = Array.from(document.querySelectorAll('[role="option"]'));
  const target =
    options.find((node) => node.getAttribute('data-select-option-value') === value) ??
    options.find((node) => node.textContent?.trim() === value);
  if (!target) {
    throw new Error(
      `Select option "${value}" not found. Available: ${options
        .map((n) => `${n.getAttribute('data-select-option-value')}(${n.textContent?.trim()})`)
        .join(', ')}`,
    );
  }
  fireEvent.click(target);
}
