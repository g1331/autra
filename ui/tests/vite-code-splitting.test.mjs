// @vitest-environment jsdom
import React, { Suspense, lazy } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import viteConfig from '../vite.config.ts';
import { workbenchStyles } from './support/workbench-styles.mjs';

afterEach(cleanup);

const uiRoot = join(import.meta.dirname, '..');

test('vite.config.ts keeps default 500 kB chunk warning limit and splits vendor and i18n groups across OS path separators', () => {
  const build = viteConfig.build ?? {};
  // Must genuinely split chunks instead of silencing Vite warnings by raising chunkSizeWarningLimit.
  expect(build.chunkSizeWarningLimit === undefined || build.chunkSizeWarningLimit <= 500).toBe(
    true,
  );
  // Keep default root-relative asset base for Tauri v2 offline desktop bundling.
  expect(viteConfig.base === undefined || viteConfig.base === '/').toBe(true);

  const output = build.rolldownOptions?.output;
  expect(output && !Array.isArray(output)).toBe(true);
  const codeSplitting = output.codeSplitting;
  expect(codeSplitting && typeof codeSplitting === 'object').toBe(true);

  const groups = new Map(codeSplitting.groups.map((group) => [group.name, group]));
  const expectedSamples = [
    ['vendor-react', '/repo/ui/node_modules/react-dom/client.js'],
    ['vendor-radix', '/repo/ui/node_modules/@radix-ui/react-select/dist/index.mjs'],
    ['vendor-i18n', '/repo/ui/node_modules/i18next/dist/esm/i18next.js'],
    ['vendor-icons', '/repo/ui/node_modules/lucide-react/dist/esm/icons/cpu.js'],
    ['vendor-tauri', '/repo/ui/node_modules/@tauri-apps/api/core.js'],
    ['vendor-diff', '/repo/ui/node_modules/diff/libesm/index.js'],
    ['vendor-cmdk', '/repo/ui/node_modules/cmdk/dist/index.mjs'],
    ['i18n-backend', '/repo/core/src/messages.json'],
    ['i18n-ui', '/repo/ui/src/i18n/editors.ts'],
  ];

  for (const [groupName, posixPath] of expectedSamples) {
    const group = groups.get(groupName);
    expect(group, `missing codeSplitting group ${groupName}`).toBeDefined();
    expect(group.test instanceof RegExp, `${groupName}.test must be a RegExp`).toBe(true);
    const windowsPath = posixPath.replaceAll('/', '\\');
    expect(group.test.test(posixPath), `${groupName} should match POSIX path ${posixPath}`).toBe(
      true,
    );
    expect(
      group.test.test(windowsPath),
      `${groupName} should match Windows path ${windowsPath}`,
    ).toBe(true);
  }
});

test('App.tsx and PreviewDialogs.tsx lazy-load heavy domain views and modals inside Suspense boundaries', () => {
  const appSource = readFileSync(join(uiRoot, 'src/app/App.tsx'), 'utf8');
  const previewSource = readFileSync(join(uiRoot, 'src/app/PreviewDialogs.tsx'), 'utf8');

  const lazyAppModules = [
    '../features/views/ArchitectureCanvas',
    '../features/views/CommunicationView',
    '../features/views/DiagnosticsView',
    '../features/views/SchedulingView',
    '../features/views/TestbenchView',
    '../features/editing/ContainerView',
    '../features/editing/IntegrationPanel',
    '../features/settings/SettingsPage',
    './PreviewDialogs',
    './CommandPalette',
  ];

  for (const specifier of lazyAppModules) {
    const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(
      appSource,
      `${specifier} must not be statically imported as a value in App.tsx`,
    ).not.toMatch(new RegExp(`^import\\s+(?!type\\b)[^;]*['"]${escaped}['"]`, 'm'));
    expect(appSource, `${specifier} must be dynamically imported via lazy() in App.tsx`).toMatch(
      new RegExp(`import\\(['"]${escaped}['"]\\)`),
    );
  }

  expect(appSource).toContain('<Suspense');
  expect(appSource).toContain('document-view-fallback');

  expect(previewSource).not.toMatch(
    /^import\s+(?!type\b)[^;]*['"]\.\.\/features\/project\/DbcDeltaDialog['"]/m,
  );
  expect(previewSource).toMatch(/import\(['"]\.\.\/features\/project\/DbcDeltaDialog['"]\)/);
  expect(previewSource).toContain('<Suspense fallback={null}>');
});

test('document-view-fallback preserves stage height with calm token surface and zero hardcoded colors or animations', () => {
  const css = workbenchStyles();
  const match = css.match(/\.document-view-fallback\s*\{([^}]*)\}/);
  expect(match, '.document-view-fallback rule must exist').not.toBeNull();
  const body = match[1];
  expect(body).toContain('min-height: 100%');
  expect(body).toContain('background: var(--canvas)');
  expect(body).not.toMatch(/#[0-9a-f]{3,8}/i);
  expect(body).not.toMatch(/animation\s*:/i);
});

test('document-view-fallback renders calmly while a lazy view settles and transitions cleanly to the loaded view', async () => {
  let resolveView;
  const DeferredView = lazy(
    () =>
      new Promise((resolve) => {
        resolveView = () =>
          resolve({
            default: () =>
              React.createElement('section', { 'data-testid': 'resolved-lazy-view' }, 'Ready'),
          });
      }),
  );

  const view = render(
    React.createElement(
      Suspense,
      {
        fallback: React.createElement('div', {
          className: 'document-view-fallback',
          'aria-busy': 'true',
          'data-testid': 'document-view-fallback',
        }),
      },
      React.createElement(DeferredView),
    ),
  );

  const fallback = view.getByTestId('document-view-fallback');
  expect(fallback.className).toBe('document-view-fallback');
  expect(fallback.getAttribute('aria-busy')).toBe('true');
  expect(fallback.textContent).toBe('');

  resolveView();
  await waitFor(() => expect(view.getByTestId('resolved-lazy-view').textContent).toBe('Ready'));
  expect(view.queryByTestId('document-view-fallback')).toBeNull();
});
