// @vitest-environment jsdom
import { createElement as h } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { PageHeader, Section, Card, FilterBar, Badge, Banner, Button } from '../src/shared/ui';
afterEach(cleanup);

test('page heading, optional context and action stay distinct from section content', () => {
  const view = render(
    h(PageHeader, {
      title: 'Source delivery',
      subtitle: 'Project A',
      actions: h(Button, { variant: 'primary' }, 'Preview'),
    }),
  );
  expect(view.getByRole('heading', { level: 2 }).textContent).toBe('Source delivery');
  expect(view.getByTitle('Project A').textContent).toBe('Project A');
  expect(view.getByRole('button').dataset.variant).toBe('primary');
  view.rerender(
    h(PageHeader, {
      as: 'h1',
      title: h('span', null, 'Build'),
      meta: h(Badge, null, '3'),
      className: 'overview',
    }),
  );
  expect(
    view
      .getByRole('heading', { level: 1, name: 'Build' })
      .closest('header.overview')
      .contains(view.getByText('3')),
  ).toBe(true);
  expect(view.queryByRole('button')).toBeNull();
  expect(view.queryByTitle('Project A')).toBeNull();
});
test('sections and cards preserve accessible labels and badges expose text without decorative icons', () => {
  const view = render(
    h(
      Section,
      { 'aria-label': 'Artifacts' },
      h(Card, { 'data-testid': 'result' }, h(Badge, { icon: '✓', tone: 'success' }, '12 files')),
    ),
  );
  const card = view.getByTestId('result');
  expect(view.getByRole('region', { name: 'Artifacts' }).contains(card)).toBe(true);
  expect(card.querySelector('[data-tone=success]').textContent).toContain('12 files');
  expect(view.getByText('✓').getAttribute('aria-hidden')).toBe('true');
});
test('banners announce routine status politely and errors as alerts', () => {
  const view = render(h(Banner, null, 'Checking'));
  expect(view.getByRole('status').textContent).toBe('Checking');
  view.rerender(h(Banner, { tone: 'error' }, 'Missing file'));
  expect(view.getByRole('alert').textContent).toBe('Missing file');
});
test('filter bars group controls and rx/tx badges expose locked direction tones', () => {
  const view = render(
    h(
      FilterBar,
      { 'data-testid': 'filters' },
      h(Badge, { tone: 'rx', 'data-direction': 'rx' }, 'RX'),
      h(Badge, { tone: 'tx', 'data-direction': 'tx' }, 'TX'),
    ),
  );
  const bar = view.getByTestId('filters');
  expect(bar.className).toContain('autra-filter-bar');
  expect(bar.querySelector('[data-tone="rx"]')?.textContent).toBe('RX');
  expect(bar.querySelector('[data-tone="tx"]')?.textContent).toBe('TX');
});
