// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  APPEARANCE_STORAGE_KEY,
  BUILT_IN_THEMES,
  LOCKED_ENGINEERING_COLORS,
  THEME_PRESET_IDS,
  applyAppearanceToDocument,
  loadAppearancePreferences,
} from '../src/app/theme';

function extractPrePaintTables() {
  const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8');
  const page = new DOMParser().parseFromString(html, 'text/html');
  const script = page.querySelector('head script:not([src])')?.textContent ?? '';
  const match = script.match(
    /var themes = (\{[\s\S]*?\n {8}\});\s*var locked = (\{[\s\S]*?\n {8}\});/,
  );
  if (!match) throw new Error('Could not parse themes/locked tables from ui/index.html');
  const { themes, locked } = new Function(`return { themes: ${match[1]}, locked: ${match[2]} };`)();
  return { script, themes, locked };
}

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themePreset;
  document.documentElement.style.colorScheme = '';
});

describe('index.html pre-paint table single-source-of-truth parity with theme.ts', () => {
  test('every built-in preset, mode, code syntax token, and locked engineering color matches theme.ts', () => {
    const { themes, locked } = extractPrePaintTables();
    expect(Object.keys(themes)).toEqual([...THEME_PRESET_IDS]);

    for (const preset of THEME_PRESET_IDS) {
      for (const mode of ['dark', 'light']) {
        const expected = BUILT_IN_THEMES[preset][mode];
        const actual = themes[preset][mode];
        const sharedKeys = [
          'shell',
          'well',
          'canvas',
          'raised',
          'text',
          'secondary',
          'muted',
          'borderControl',
          'primary',
          'primaryText',
          'selection',
          'focus',
        ];
        for (const key of sharedKeys) {
          expect(actual[key], `${preset}.${mode}.${key}`).toBe(expected[key]);
        }
        if (preset === 'modern') {
          for (const key of [
            'input',
            'hover',
            'description',
            'placeholder',
            'primaryHover',
            'primaryActive',
            'accentFg',
            'selectionText',
            'selectionInactive',
            'focusBase',
          ]) {
            expect(actual[key], `modern.${mode}.${key}`).toBe(expected[key]);
          }
          const expectedCodeColors = [...new Set(Object.values(expected.code).slice(0, 15))].sort();
          expect([...actual.code].sort(), `modern.${mode}.code`).toEqual(expectedCodeColors);
        }
      }
    }

    for (const mode of ['dark', 'light']) {
      const l = LOCKED_ENGINEERING_COLORS[mode];
      expect(locked[mode], `locked.${mode}`).toEqual([
        l.rx,
        l.tx,
        l.conflict,
        l.success,
        l.warning,
        l.signalWheat,
        l.signalLavender,
        l.signalTerracotta,
        l.signalSlate,
      ]);
    }
  });

  test('pre-paint and post-mount agree across all 5 presets for valid and low-contrast overrides', () => {
    const { script } = extractPrePaintTables();
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }

    for (const systemDark of [false, true]) {
      window.matchMedia = () => ({ matches: systemDark });
      for (const preset of THEME_PRESET_IDS) {
        for (const mode of ['dark', 'light']) {
          const cases = [
            { accent: mode === 'dark' ? '#C5AAFF' : '#6234A6' },
            { canvas: mode === 'dark' ? '#FFFFFF' : '#000000' },
            { accent: mode === 'dark' ? '#1F1F1F' : '#FFFFFF' },
          ];
          for (const overrides of cases) {
            localStorage.clear();
            localStorage.setItem(
              APPEARANCE_STORAGE_KEY,
              JSON.stringify({
                version: 2,
                mode,
                activePreset: preset,
                presetSource: 'explicit',
                presets: { [preset]: { [mode]: overrides } },
              }),
            );
            new Function(script)();
            const pre = {
              theme: document.documentElement.dataset.theme,
              preset: document.documentElement.dataset.themePreset,
              colorScheme: document.documentElement.style.colorScheme,
              themeColor: meta.getAttribute('content'),
            };
            const loaded = loadAppearancePreferences();
            applyAppearanceToDocument(loaded.prefs, systemDark);
            const post = {
              theme: document.documentElement.dataset.theme,
              preset: document.documentElement.dataset.themePreset,
              colorScheme: document.documentElement.style.colorScheme,
              themeColor: meta.getAttribute('content'),
            };
            expect(
              pre,
              `${preset}:${mode}:${JSON.stringify(overrides)} (systemDark=${systemDark})`,
            ).toEqual(post);
          }
        }
      }
    }
  });
});
