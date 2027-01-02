// @vitest-environment jsdom
import { createElement, createRef } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { baseCss, buttonCss } from './support/button-styles.mjs';
import { Button, TooltipProvider } from '../src/shared/ui';
import type { ButtonSize, ButtonVariant } from '../src/shared/ui';

function hexLuminance(hex: string): number {
  const channel = (offset: number) => {
    const v = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [hexLuminance(a), hexLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function parseThemeTokens(selector: string): Record<string, string> {
  const start = baseCss.indexOf(`${selector} {`);
  const block = baseCss.slice(start, baseCss.indexOf('\n}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}

function resolveColorVar(value: string, tokens: Record<string, string>): string {
  const match = /^var\(--([a-z0-9-]+)\)$/.exec(value.trim());
  if (match && tokens[match[1]]) return tokens[match[1]];
  return value.trim();
}

function mountStyles(): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = `${baseCss}\n${buttonCss}`;
  document.head.appendChild(style);
  return style;
}

afterEach(() => {
  cleanup();
  document.head.innerHTML = '';
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.reducedMotion;
});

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

  test('busy state preserves accessible name, keeps flow content with opacity:0 for stable width, and blocks mouse/Enter/Space activation', () => {
    mountStyles();
    const onClick = vi.fn();
    const onKeyDown = vi.fn();
    const view = render(
      createElement(
        Button,
        { variant: 'primary', busy: false, onClick, onKeyDown },
        'Generate ECU',
      ),
    );
    const btn = view.getByRole('button', { name: 'Generate ECU' });
    const contentBefore = btn.querySelector('.autra-btn-content') as HTMLElement;
    expect(contentBefore.textContent).toBe('Generate ECU');
    expect(btn.querySelector('.autra-btn-spinner')).toBeNull();

    view.rerender(
      createElement(Button, { variant: 'primary', busy: true, onClick, onKeyDown }, 'Generate ECU'),
    );
    // Accessible name must remain intact during busy state (query by original accessible name succeeds).
    const busyBtn = view.getByRole('button', { name: 'Generate ECU' });
    expect(busyBtn).toBe(btn);
    expect(busyBtn.classList.contains('is-busy')).toBe(true);
    expect(busyBtn.getAttribute('aria-busy')).toBe('true');
    expect(busyBtn.getAttribute('aria-disabled')).toBe('true');

    const contentBusy = busyBtn.querySelector('.autra-btn-content') as HTMLElement;
    expect(contentBusy).toBe(contentBefore);
    expect(contentBusy.getAttribute('aria-hidden')).toBeNull();
    // Visually hidden via opacity:0 (never visibility:hidden or display:none) so width and a11y name stay stable.
    const contentStyle = window.getComputedStyle(contentBusy);
    expect(contentStyle.opacity).toBe('0');
    expect(contentStyle.visibility).not.toBe('hidden');
    expect(contentStyle.display).toBe('inline-flex');
    expect(busyBtn.querySelector('.autra-btn-spinner')).not.toBeNull();

    // Mouse click, Enter, and Space must not trigger onClick or onKeyDown activation while busy.
    fireEvent.click(busyBtn);
    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    busyBtn.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    busyBtn.dispatchEvent(spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  test('solid primary and danger buttons keep >= 3:1 spinner/text contrast in busy and aria-disabled states across both themes', () => {
    mountStyles();
    const lightTokens = parseThemeTokens(':root');
    const darkTokens = { ...lightTokens, ...parseThemeTokens(":root[data-theme='dark']") };

    for (const [themeName, tokens] of [
      ['light', lightTokens],
      ['dark', darkTokens],
    ] as const) {
      if (themeName === 'dark') document.documentElement.dataset.theme = 'dark';
      else delete document.documentElement.dataset.theme;

      for (const variant of ['primary', 'danger'] as const) {
        for (const mode of ['busy', 'aria-disabled'] as const) {
          const view = render(
            createElement(
              Button,
              mode === 'busy' ? { variant, busy: true } : { variant, 'aria-disabled': true },
              'Confirm action',
            ),
          );
          const btn = view.getByRole('button', { name: 'Confirm action' });
          const computed = window.getComputedStyle(btn);
          const bgHex = resolveColorVar(computed.backgroundColor || computed.background, tokens);
          const fgHex = resolveColorVar(computed.color, tokens);
          expect(bgHex, `${themeName} ${variant} ${mode} bg`).toMatch(/^#[0-9a-f]{6}$/);
          expect(fgHex, `${themeName} ${variant} ${mode} fg`).toMatch(/^#[0-9a-f]{6}$/);
          // Must resolve paired solid foreground (never muted fallback from base.css button[aria-disabled='true']).
          expect(fgHex).not.toBe(tokens.muted);
          expect(computed.opacity).toBe('1');
          const ratio = contrastRatio(fgHex, bgHex);
          expect(
            ratio,
            `${themeName} ${variant} ${mode} spinner/ink contrast (${ratio.toFixed(2)}:1)`,
          ).toBeGreaterThanOrEqual(3);
          expect(ratio).toBeGreaterThanOrEqual(4.5);
          cleanup();
        }
      }
    }
  });

  test('spinner uses --motion-spin token and disables animation under reduced motion', () => {
    mountStyles();
    expect(buttonCss).toContain('var(--motion-spin)');
    expect(buttonCss).not.toMatch(/animation:\s*autra-spin\s+\d/);

    const view = render(createElement(Button, { variant: 'primary', busy: true }, 'Building'));
    const spinner = view.container.querySelector('.autra-btn-spinner') as HTMLElement;
    expect(spinner).not.toBeNull();
    expect(window.getComputedStyle(spinner).animationName).toBe('autra-spin');

    document.documentElement.dataset.reducedMotion = 'true';
    expect(window.getComputedStyle(spinner).animationName).toBe('none');
  });

  test('disabledReason is readable via aria-describedby and a keyboard-focusable tooltip wrapper, and blocks click/Enter/Space', () => {
    const onClick = vi.fn();
    const onKeyDown = vi.fn();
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
            onKeyDown,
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
    fireEvent.keyDown(btn, { key: 'Enter' });
    fireEvent.keyDown(btn, { key: ' ' });
    expect(onClick).not.toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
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

  test('forwards keyboard events, supports explicit type="submit", and forwards ref when enabled', () => {
    const buttonRef = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    const onKeyDown = vi.fn();
    const { getByRole } = render(
      createElement(Button, { ref: buttonRef, type: 'submit', onClick, onKeyDown }, 'Save changes'),
    );
    const btn = getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
    expect(btn.type).toBe('submit');
    expect(buttonRef.current).toBe(btn);
    buttonRef.current?.focus();
    expect(document.activeElement).toBe(btn);
    fireEvent.keyDown(btn, { key: 'Enter' });
    fireEvent.click(btn);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('roving tabIndex with disabledReason omits tabindex on inner button and forwards navigation keys, focus, and blur via DisabledTooltip wrapper', () => {
    const onKeyDown = vi.fn();
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    const view = render(
      createElement(
        TooltipProvider,
        null,
        createElement(
          Button,
          {
            variant: 'ghost',
            disabled: true,
            disabledReason: 'Port type definition is read-only',
            tabIndex: 0,
            onKeyDown,
            onFocus,
            onBlur,
          },
          'Connect from port',
        ),
      ),
    );
    const btn = view.getByRole('button', { name: 'Connect from port' }) as HTMLButtonElement;
    const wrap = btn.closest('.disabled-tooltip-wrap') as HTMLElement;
    expect(wrap).not.toBeNull();
    expect(wrap.tabIndex).toBe(0);
    // Inner disabled button MUST NOT receive an explicit tabindex attribute (strict single tabIndex===0 slot)
    expect(btn.hasAttribute('tabindex')).toBe(false);

    fireEvent.focus(wrap);
    expect(onFocus).toHaveBeenCalledTimes(1);
    fireEvent.blur(wrap);
    expect(onBlur).toHaveBeenCalledTimes(1);

    // Space / Enter on wrapper must prevent default (no page scroll / activation) and never invoke caller onKeyDown
    const spaceEv = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    wrap.dispatchEvent(spaceEv);
    expect(spaceEv.defaultPrevented).toBe(true);
    const enterEv = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    wrap.dispatchEvent(enterEv);
    expect(enterEv.defaultPrevented).toBe(true);
    expect(onKeyDown).not.toHaveBeenCalled();

    // Navigation keys must pass through to caller onKeyDown cleanly
    for (const key of [
      'ArrowRight',
      'ArrowLeft',
      'ArrowDown',
      'ArrowUp',
      'Home',
      'End',
      'Escape',
    ]) {
      fireEvent.keyDown(wrap, { key });
    }
    expect(onKeyDown.mock.calls.map(([e]) => e.key)).toEqual([
      'ArrowRight',
      'ArrowLeft',
      'ArrowDown',
      'ArrowUp',
      'Home',
      'End',
      'Escape',
    ]);
  });
});
