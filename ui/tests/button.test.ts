// @vitest-environment jsdom
import { createRef } from 'react';
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Button, TooltipProvider } from '../src/shared/ui';
import type { ButtonSize, ButtonVariant } from '../src/shared/ui';

afterEach(cleanup);

describe('shared/ui Button primitive', () => {
  test('defaults to type="button", variant="secondary", size="md"', () => {
    const { getByRole } = render(createElement(Button, null, 'Refresh'));
    const btn = getByRole('button', { name: 'Refresh' }) as HTMLButtonElement;
    expect(btn.type).toBe('button');
    expect(btn.dataset.variant).toBe('secondary');
    expect(btn.dataset.size).toBe('md');
    expect(btn.classList.contains('autra-btn')).toBe(true);
    expect(btn.classList.contains('autra-btn-secondary')).toBe(true);
    expect(btn.classList.contains('autra-btn-md')).toBe(true);
  });

  test.each<ButtonVariant>(['primary', 'secondary', 'ghost', 'danger'])(
    'supports variant=%s',
    (variant) => {
      const { getByRole } = render(createElement(Button, { variant }, `Action ${variant}`));
      const btn = getByRole('button', { name: `Action ${variant}` });
      expect(btn.dataset.variant).toBe(variant);
      expect(btn.classList.contains(`autra-btn-${variant}`)).toBe(true);
    },
  );

  test.each<ButtonSize>(['sm', 'md', 'lg'])('supports size=%s', (size) => {
    const { getByRole } = render(createElement(Button, { size }, `Size ${size}`));
    const btn = getByRole('button', { name: `Size ${size}` });
    expect(btn.dataset.size).toBe(size);
    expect(btn.classList.contains(`autra-btn-${size}`)).toBe(true);
  });

  test('renders icon alongside label and marks icon-only buttons cleanly', () => {
    const icon = createElement('svg', { 'data-testid': 'btn-icon', width: 16, height: 16 });
    const withLabel = render(createElement(Button, { icon }, 'Build'));
    expect(withLabel.getByTestId('btn-icon')).toBeTruthy();
    expect(
      withLabel.getByRole('button', { name: 'Build' }).classList.contains('is-icon-only'),
    ).toBe(false);
    cleanup();

    const iconOnly = render(
      createElement(Button, { icon, 'aria-label': 'Close panel', size: 'sm' }),
    );
    const btn = iconOnly.getByRole('button', { name: 'Close panel' });
    expect(btn.classList.contains('is-icon-only')).toBe(true);
    expect(btn.classList.contains('autra-btn-sm')).toBe(true);
  });

  test('busy state keeps content in flow for stable width, sets aria-busy, and blocks activation', () => {
    const onClick = vi.fn();
    const view = render(
      createElement(Button, { variant: 'primary', busy: false, onClick }, 'Generate ECU'),
    );
    const btn = view.getByRole('button', { name: 'Generate ECU' });
    const contentBefore = btn.querySelector('.autra-btn-content');
    expect(contentBefore?.textContent).toBe('Generate ECU');
    expect(btn.querySelector('.autra-btn-spinner')).toBeNull();

    view.rerender(
      createElement(Button, { variant: 'primary', busy: true, onClick }, 'Generate ECU'),
    );
    expect(btn.classList.contains('is-busy')).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    // Content node stays mounted in DOM so CSS visibility:hidden preserves exact rendered width.
    const contentBusy = btn.querySelector('.autra-btn-content');
    expect(contentBusy).toBe(contentBefore);
    expect(contentBusy?.textContent).toBe('Generate ECU');
    expect(btn.querySelector('.autra-btn-spinner')).not.toBeNull();

    // Pointer click and Enter/Space keyboard activation are suppressed while busy.
    fireEvent.click(btn);
    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    btn.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    btn.dispatchEvent(spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  test('disabledReason is readable via aria-describedby and a keyboard-focusable tooltip wrapper', () => {
    const onClick = vi.fn();
    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(
          Button,
          {
            variant: 'primary',
            disabled: true,
            disabledReason: 'Save pending ARXML changes first',
            onClick,
          },
          'Build',
        ),
      ),
    );
    const btn = view.getByRole('button', { name: 'Build' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    const describedById = btn.getAttribute('aria-describedby');
    expect(describedById).toBeTruthy();
    const descEl = document.getElementById(describedById!);
    expect(descEl?.textContent).toBe('Save pending ARXML changes first');

    const wrap = btn.closest('.disabled-tooltip-wrap') as HTMLElement | null;
    expect(wrap).not.toBeNull();
    expect(wrap?.tabIndex).toBe(0);
    expect(wrap?.getAttribute('data-disabled-reason')).toBe('Save pending ARXML changes first');
    wrap?.focus();
    expect(document.activeElement).toBe(wrap);

    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  test('disabledReason is ignored when button is enabled', () => {
    const onClick = vi.fn();
    const view = render(
      createElement(
        Button,
        { disabled: false, disabledReason: 'Not disabled right now', onClick },
        'Run',
      ),
    );
    const btn = view.getByRole('button', { name: 'Run' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-describedby')).toBeNull();
    expect(btn.closest('.disabled-tooltip-wrap')).toBeNull();
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('forwards keyboard events and supports explicit type="submit" when enabled', () => {
    const onKeyDown = vi.fn();
    const { getByRole } = render(
      createElement(Button, { type: 'submit', onKeyDown }, 'Save changes'),
    );
    const btn = getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
    expect(btn.type).toBe('submit');
    fireEvent.keyDown(btn, { key: 'Enter' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  test('forwards ref and supports asChild via Radix Slot', () => {
    const buttonRef = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(createElement(Button, { ref: buttonRef, onClick }, 'Inspect'));
    expect(buttonRef.current).toBeInstanceOf(HTMLButtonElement);
    buttonRef.current?.focus();
    expect(document.activeElement).toBe(buttonRef.current);
    fireEvent.click(buttonRef.current!);
    expect(onClick).toHaveBeenCalledTimes(1);
    cleanup();

    const { getByRole } = render(
      createElement(
        Button,
        { asChild: true, variant: 'ghost', size: 'lg' },
        createElement('a', { href: '#docs' }, 'Open guide'),
      ),
    );
    const link = getByRole('link', { name: 'Open guide' });
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('type')).toBeNull();
    expect(link.classList.contains('autra-btn')).toBe(true);
    expect(link.classList.contains('autra-btn-ghost')).toBe(true);
    expect(link.classList.contains('autra-btn-lg')).toBe(true);
  });
});
