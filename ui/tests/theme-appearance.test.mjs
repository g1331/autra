// @vitest-environment jsdom
import React, { useEffect, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACCENT_SWATCH_PRESETS,
  APPEARANCE_STORAGE_KEY,
  BUILT_IN_THEMES,
  CUSTOM_OVERRIDE_CSS_VARS,
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PRESET,
  LEGACY_APPEARANCE_STORAGE_KEY,
  LOCKED_ENGINEERING_COLORS,
  MAX_THEME_JSON_BYTES,
  THEME_PRESET_IDS,
  applyAppearanceToDocument,
  contrastRatio,
  createDefaultAppearancePreferences,
  exportThemeJsonV1,
  initializeAppearanceBeforePaint,
  loadAppearancePreferences,
  migrateLegacyAppearanceMode,
  mixSrgb,
  parseAndValidateThemeJsonBytes,
  parseAndValidateThemeJsonV1,
  readAndValidateThemeJsonFile,
  resolveThemePalette,
} from '../src/app/theme';
import { appearanceStore, createAppearanceStore } from '../src/app/useAppearance';
import { AppearancePanel } from '../src/features/settings/AppearancePanel';
import { previewLanguage, translate } from '../src/i18n';
import { chooseSelectOption } from './support/select.mjs';
import { mockCapabilities } from './support/workbench-state.mjs';

const tauriMock = vi.hoisted(() => ({
  native: false,
  invoke: vi.fn(),
  setTitle: vi.fn().mockResolvedValue(undefined),
  setZoom: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => tauriMock.native,
  invoke: tauriMock.invoke,
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    setZoom: tauriMock.setZoom,
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: tauriMock.setTitle,
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), confirm: vi.fn() }));

function createMockMediaQueryList(initialDark = false) {
  let matches = initialDark;
  const listeners = new Set();
  const mql = {
    media: '(prefers-color-scheme: dark)',
    get matches() {
      return matches;
    },
    addEventListener: vi.fn((event, handler) => {
      if (event === 'change') listeners.add(handler);
    }),
    removeEventListener: vi.fn((event, handler) => {
      if (event === 'change') listeners.delete(handler);
    }),
    dispatch(nextDark) {
      matches = nextDark;
      for (const handler of [...listeners]) {
        handler({ matches: nextDark, media: mql.media });
      }
    },
  };
  return mql;
}

let mockMql;

function clearRootThemeState() {
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.themePreset;
  root.style.colorScheme = '';
  for (const prop of CUSTOM_OVERRIDE_CSS_VARS) {
    root.style.removeProperty(prop);
  }
}

const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

function restoreWindowLocalStorage() {
  if (originalLocalStorageDescriptor) {
    Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
  }
}

function extractPrePaintScript() {
  const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8');
  const page = new DOMParser().parseFromString(html, 'text/html');
  const script = page.querySelector('head script:not([src])')?.textContent ?? '';
  return { html, script };
}

beforeEach(() => {
  restoreWindowLocalStorage();
  tauriMock.native = false;
  tauriMock.invoke.mockReset();
  localStorage.clear();
  clearRootThemeState();
  mockMql = createMockMediaQueryList(false);
  window.matchMedia = vi.fn(() => mockMql);
  previewLanguage('zh-CN');
  appearanceStore.refreshFromStorage();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  restoreWindowLocalStorage();
  tauriMock.native = false;
  tauriMock.invoke.mockReset();
  localStorage.clear();
  clearRootThemeState();
  previewLanguage('system');
});

describe('Theme engine, 5 built-in presets, 780 WCAG AA pairs, and accentFg audit', () => {
  test('defaults to Modern + system and verifies all 10 palettes (780 spec pairs + Modern official values + legacy 8%/16% hover/active)', () => {
    expect(DEFAULT_THEME_PRESET).toBe('modern');
    expect(DEFAULT_THEME_MODE).toBe('system');
    expect(APPEARANCE_STORAGE_KEY).toBe('autra.appearance.v2');
    expect(LEGACY_APPEARANCE_STORAGE_KEY).toBe('autra.appearance.v1');
    expect(THEME_PRESET_IDS).toEqual(['modern', 'harbor', 'slate', 'mono', 'coral']);

    let pairsChecked = 0;
    for (const preset of THEME_PRESET_IDS) {
      for (const mode of ['dark', 'light']) {
        const res = resolveThemePalette(preset, mode, {}, { autoAdjustAccent: false });
        expect(res.ok, `${preset}:${mode}`).toBe(true);
        const p = res.palette;

        if (preset === 'modern') {
          if (mode === 'dark') {
            expect(p.shell).toBe('#181818');
            expect(p.canvas).toBe('#1F1F1F');
            expect(p.raised).toBe('#202020');
            expect(p.input).toBe('#313131');
            expect(p.primary).toBe('#0078D4');
            expect(p.primaryHover).toBe('#026EC1');
            expect(p.primaryActive).toBe('#005FA9');
            expect(p.primaryText).toBe('#FFFFFF');
            expect(p.accentFg).toBe('#4DAAFC');
            expect(p.focusBase).toBe('#0078D4');
            expect(p.focus).toBe('#2488DB');
            expect(p.selection).toBe('#04395E');
            expect(p.selectionText).toBe('#FFFFFF');
            expect(p.selectionInactive).toBe('#37373D');
            expect(p.buttonSecondary).toBe('#00000000');
            expect(p.buttonSecondaryHover).toBe('#2B2B2B');
            expect(p.placeholder).toBe('#989898');
            expect(p.code.keyword).toBe('#569CD6');
            expect(p.code.comment).toBe('#6A9955');
            expect(p.code.string).toBe('#CE9178');
          } else {
            expect(p.shell).toBe('#F8F8F8');
            expect(p.canvas).toBe('#FFFFFF');
            expect(p.raised).toBe('#F8F8F8');
            expect(p.input).toBe('#FFFFFF');
            expect(p.primary).toBe('#005FB8');
            expect(p.primaryHover).toBe('#0258A8');
            expect(p.primaryActive).toBe('#004F99');
            expect(p.primaryText).toBe('#FFFFFF');
            expect(p.accentFg).toBe('#005FB8');
            expect(p.focusBase).toBe('#005FB8');
            expect(p.focus).toBe('#005FB8');
            expect(p.selection).toBe('#E8E8E8');
            expect(p.selectionText).toBe('#000000');
            expect(p.selectionInactive).toBe('#E4E6F1');
            expect(p.buttonSecondary).toBe('#E5E5E5');
            expect(p.buttonSecondaryHover).toBe('#CCCCCC');
            expect(p.placeholder).toBe('#767676');
            expect(p.code.keyword).toBe('#0000FF');
            expect(p.code.tag).toBe('#800000');
            expect(p.code.attr).toBe('#E50000');
            expect(p.code.xmlString).toBe('#0000FF');
          }
          expect(contrastRatio(p.linkFg, p.canvas)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.linkFgHover, p.shell)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.placeholder, p.input)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.selectionText, p.selection)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.text, p.selectionInactive)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.code.selectionText, p.code.selection)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.text, p.code.selectionInactive)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.text, p.buttonSecondaryHover)).toBeGreaterThanOrEqual(4.5);
        } else {
          const target = mode === 'dark' ? '#FFFFFF' : '#000000';
          expect(p.primaryHover).toBe(mixSrgb(p.primary, target, 0.08));
          expect(p.primaryActive).toBe(mixSrgb(p.primary, target, 0.16));
          expect(p.accentFg).toBe(p.primary);
        }

        // Locked engineering foregrounds match exact spec across all 5 presets.
        expect(p.rx).toBe(LOCKED_ENGINEERING_COLORS[mode].rx);
        expect(p.tx).toBe(LOCKED_ENGINEERING_COLORS[mode].tx);
        expect(p.conflict).toBe(LOCKED_ENGINEERING_COLORS[mode].conflict);
        expect(p.success).toBe(LOCKED_ENGINEERING_COLORS[mode].success);
        expect(p.warning).toBe(LOCKED_ENGINEERING_COLORS[mode].warning);
        expect(p.signalWheat).toBe(LOCKED_ENGINEERING_COLORS[mode].signalWheat);
        expect(p.signalLavender).toBe(LOCKED_ENGINEERING_COLORS[mode].signalLavender);
        expect(p.signalTerracotta).toBe(LOCKED_ENGINEERING_COLORS[mode].signalTerracotta);
        expect(p.signalSlate).toBe(LOCKED_ENGINEERING_COLORS[mode].signalSlate);

        const surfaces = [p.shell, p.well, p.canvas, p.raised, p.selection];
        const inks = [
          p.text,
          p.secondary,
          p.accentFg,
          p.rx,
          p.tx,
          p.conflict,
          p.success,
          p.warning,
          p.signalWheat,
          p.signalLavender,
          p.signalTerracotta,
          p.signalSlate,
        ];
        for (const fg of inks) {
          for (const bg of surfaces) {
            expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
            pairsChecked += 1;
          }
        }
        for (const boundary of [p.borderControl, p.focus]) {
          for (const bg of surfaces) {
            expect(contrastRatio(boundary, bg)).toBeGreaterThanOrEqual(3);
            pairsChecked += 1;
          }
        }
        for (const btnBg of [p.primary, p.primaryHover, p.primaryActive]) {
          expect(contrastRatio(btnBg, p.primaryText)).toBeGreaterThanOrEqual(4.5);
          pairsChecked += 1;
        }
        for (const [fg, bg] of [
          [p.signalWheat, p.signalWheatFill],
          [p.signalLavender, p.signalLavenderFill],
          [p.signalTerracotta, p.signalTerracottaFill],
          [p.signalSlate, p.signalSlateFill],
          [p.conflict, p.conflictFill],
        ]) {
          expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
          pairsChecked += 1;
        }
      }
    }
    expect(pairsChecked).toBe(780);
  });

  test('audits all ui/src CSS and TSX files so zero text, icon, caret, or SVG consumers bind --primary directly', () => {
    const srcRoot = join(import.meta.dirname, '../src');
    const badUsages = [];
    const forbiddenRe =
      /(?:^|[^a-z-])(color|caret-color|fill|stroke)\s*[:=]\s*["']?var\(--primary(?:-hover|-active)?\)/i;

    for (const rel of readdirSync(srcRoot, { recursive: true })) {
      const relStr = String(rel);
      if (!relStr.endsWith('.css') && !relStr.endsWith('.tsx')) continue;
      const content = readFileSync(join(srcRoot, relStr), 'utf8');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        if (forbiddenRe.test(lines[i])) {
          badUsages.push(`${relStr}:${i + 1}: ${lines[i].trim()}`);
        }
      }
    }
    expect(badUsages).toEqual([]);
  });

  test('negative contrast guards block raw VS Code dark #0078D4 small text and white-surface #F85149 error text', () => {
    expect(contrastRatio('#0078D4', '#1F1F1F')).toBeLessThan(4.5);
    expect(contrastRatio('#0078D4', '#04395E')).toBeLessThan(4.5);
    expect(contrastRatio('#F85149', '#FFFFFF')).toBeLessThan(4.5);
    // Modern dark accentFg (#4DAAFC) passes cleanly on both canvas and selection.
    expect(contrastRatio('#4DAAFC', '#1F1F1F')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#4DAAFC', '#04395E')).toBeGreaterThanOrEqual(4.5);
    // Locked engineering error (#A71F48) passes cleanly on white canvas.
    expect(
      contrastRatio(LOCKED_ENGINEERING_COLORS.light.conflict, '#FFFFFF'),
    ).toBeGreaterThanOrEqual(4.5);
  });

  test('Dem links and update hover consume the audited link tokens', () => {
    const css = (file) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
    expect(css('features/views/DomainViews.css')).toMatch(
      /\.diag-stage [^{]+\.kv-link\s*\{[^}]*color:\s*var\(--link-fg\)/,
    );
    expect(css('app/Statusbar.css')).toMatch(
      /\.statusbar-update-btn[^{]+:hover\s*\{[^}]*color:\s*var\(--link-fg-hover\)/,
    );
  });

  test('pre-paint init applies persisted v2/v1 preset & mode before React mounts without flashing Harbor gold', () => {
    const { html, script } = extractPrePaintScript();
    expect(html).toContain(APPEARANCE_STORAGE_KEY);
    expect(html).toContain(LEGACY_APPEARANCE_STORAGE_KEY);
    expect(html).toContain('dataset.themePreset');
    expect(html).toContain('modern');
    expect(html).toContain('meta name="theme-color" content="#f8f8f8"');

    const slate = script.slice(script.indexOf('slate: {'), script.indexOf('mono: {'));
    for (const mode of ['dark', 'light']) {
      const { palette } = resolveThemePalette('slate', mode, {}, { autoAdjustAccent: false });
      expect(slate).toContain("muted: '" + palette.muted + "'");
    }
    // Fresh start -> Modern + system (never Harbor)
    clearRootThemeState();
    new Function(script)();
    expect(document.documentElement.dataset.themePreset).toBe('modern');
    expect(document.documentElement.dataset.theme).toBe('light');

    // Persisted v2 with custom overrides -> pre-paint + initializeAppearanceBeforePaint agree
    const stored = createDefaultAppearancePreferences();
    stored.activePreset = 'slate';
    stored.mode = 'dark';
    stored.presetSource = 'explicit';
    stored.presets.slate.dark.accent = '#C5AAFF';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(stored));

    clearRootThemeState();
    new Function(script)();
    expect(document.documentElement.dataset.themePreset).toBe('slate');
    expect(document.documentElement.dataset.theme).toBe('dark');

    const loaded = initializeAppearanceBeforePaint();
    expect(loaded.activePreset).toBe('slate');
    expect(document.documentElement.dataset.themePreset).toBe('slate');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#c5aaff');
    expect(document.documentElement.style.getPropertyValue('--accent-fg')).toBe('#c5aaff');
  });
});

describe('Reversible v1 -> v2 migration state machine (all 5 rules + pre-paint parity)', () => {
  test('v1 hydration rechecks v2 immediately before writing its migration', () => {
    const raw = '{"version":99}';
    localStorage.setItem(
      LEGACY_APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        mode: 'dark',
        activePreset: 'harbor',
        presets: { harbor: { dark: {}, light: {} } },
      }),
    );
    const read = Storage.prototype.getItem;
    let legacyReads = 0;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (key) {
      const value = read.call(this, key);
      if (key === LEGACY_APPEARANCE_STORAGE_KEY && ++legacyReads === 2)
        localStorage.setItem(APPEARANCE_STORAGE_KEY, raw);
      return value;
    });
    const store = createAppearanceStore();
    expect(store.getSnapshot().storageStatus).toBe('corrupt');
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(raw);
    store.dispose();
  });

  test('Rule 1: existing valid v2 record is respected verbatim and never re-applies v1 rules', () => {
    const v1 = {
      version: 1,
      mode: 'light',
      activePreset: 'harbor',
      presets: { harbor: { dark: {}, light: {} } },
    };
    const v2 = createDefaultAppearancePreferences();
    v2.mode = 'dark';
    v2.activePreset = 'harbor';
    v2.presetSource = 'explicit';
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1));
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(v2));

    const { script } = extractPrePaintScript();
    clearRootThemeState();
    new Function(script)();
    expect(document.documentElement.dataset.themePreset).toBe('harbor');
    expect(document.documentElement.dataset.theme).toBe('dark');

    const loaded = loadAppearancePreferences();
    expect(loaded).toEqual({
      prefs: v2,
      hasPersisted: true,
      status: 'persisted',
      needsPersistMigration: false,
      migratedFromLegacyHarbor: false,
    });

    const store = createAppearanceStore();
    expect(store.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(store.getSnapshot().prefs.mode).toBe('dark');
    expect(store.getSnapshot().defaultThemeUpdatedNotice).toBe(false);
    // v1 remains intact
    expect(localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(JSON.stringify(v1));
    store.dispose();
  });

  test('Rule 2: valid v1 with non-harbor preset OR any override (including inactive preset light-only override) preserves v1 intact and adds empty modern', () => {
    const { script } = extractPrePaintScript();

    // Case 2a: v1 activePreset === 'slate' with no overrides -> kept on slate
    const v1Slate = {
      version: 1,
      mode: 'dark',
      activePreset: 'slate',
      presets: {
        harbor: { dark: {}, light: {} },
        slate: { dark: {}, light: {} },
        mono: { dark: {}, light: {} },
        coral: { dark: {}, light: {} },
      },
    };
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1Slate));
    clearRootThemeState();
    new Function(script)();
    expect(document.documentElement.dataset.themePreset).toBe('slate');
    expect(document.documentElement.dataset.theme).toBe('dark');

    const storeSlate = createAppearanceStore();
    expect(storeSlate.getSnapshot().prefs.activePreset).toBe('slate');
    expect(storeSlate.getSnapshot().prefs.mode).toBe('dark');
    expect(storeSlate.getSnapshot().prefs.presets.modern).toEqual({ dark: {}, light: {} });
    expect(storeSlate.getSnapshot().defaultThemeUpdatedNotice).toBe(false);
    expect(localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(JSON.stringify(v1Slate));
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeTruthy();
    storeSlate.dispose();

    // Case 2b: v1 activePreset === 'harbor', dark overrides empty, ONLY inactive preset (`coral`) has a light override
    localStorage.clear();
    const v1InactiveLightOverride = {
      version: 1,
      mode: 'dark',
      activePreset: 'harbor',
      presets: {
        harbor: { dark: {}, light: {} },
        slate: { dark: {}, light: {} },
        mono: { dark: {}, light: {} },
        coral: { dark: {}, light: { accent: '#6234A6' } },
      },
    };
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1InactiveLightOverride));

    clearRootThemeState();
    new Function(script)();
    expect(document.documentElement.dataset.themePreset).toBe('harbor');
    expect(document.documentElement.dataset.theme).toBe('dark');

    const storePreserved = createAppearanceStore();
    expect(storePreserved.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(storePreserved.getSnapshot().prefs.mode).toBe('dark');
    expect(storePreserved.getSnapshot().prefs.presets.coral.light.accent).toBe('#6234A6');
    expect(storePreserved.getSnapshot().prefs.presets.modern).toEqual({ dark: {}, light: {} });
    expect(storePreserved.getSnapshot().defaultThemeUpdatedNotice).toBe(false);
    expect(localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(
      JSON.stringify(v1InactiveLightOverride),
    );
    storePreserved.dispose();
  });

  test.each(['system', 'dark', 'light'])(
    'Rule 3: valid v1 harbor with empty overrides (mode=%s) migrates once to modern, preserves mode & v1, surfaces reversible switch-back notice, and sticks to Harbor after switch-back',
    (legacyMode) => {
      const { script } = extractPrePaintScript();
      const v1Harbor = {
        version: 1,
        mode: legacyMode,
        activePreset: 'harbor',
        presets: {
          harbor: { dark: {}, light: {} },
          slate: { dark: {}, light: {} },
          mono: { dark: {}, light: {} },
          coral: { dark: {}, light: {} },
        },
      };
      localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1Harbor));

      // Pre-paint agrees with migrated preset ('modern') and preserved mode
      clearRootThemeState();
      new Function(script)();
      expect(document.documentElement.dataset.themePreset).toBe('modern');
      expect(document.documentElement.dataset.theme).toBe(
        legacyMode === 'system' ? 'light' : legacyMode,
      );

      // First boot migrates to v2, keeps v1 untouched, sets defaultThemeUpdatedNotice=true
      const firstBoot = createAppearanceStore();
      expect(firstBoot.getSnapshot().prefs.activePreset).toBe('modern');
      expect(firstBoot.getSnapshot().prefs.mode).toBe(legacyMode);
      expect(firstBoot.getSnapshot().prefs.presetSource).toBe('legacy-unknown');
      expect(firstBoot.getSnapshot().defaultThemeUpdatedNotice).toBe(true);
      expect(localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(JSON.stringify(v1Harbor));
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeTruthy();

      // Changing mode does NOT alter presetSource
      firstBoot.setMode(legacyMode === 'dark' ? 'light' : 'dark');
      expect(firstBoot.getSnapshot().prefs.presetSource).toBe('legacy-unknown');
      firstBoot.setMode(legacyMode);

      // Second boot with persisted v2 does NOT re-show migration notice
      firstBoot.dispose();
      const secondBoot = createAppearanceStore();
      expect(secondBoot.getSnapshot().prefs.activePreset).toBe('modern');
      expect(secondBoot.getSnapshot().prefs.mode).toBe(legacyMode);
      expect(secondBoot.getSnapshot().defaultThemeUpdatedNotice).toBe(false);

      // Switching back to Harbor sets explicit Harbor without clearing any overrides and persists across restarts
      secondBoot.switchBackToHarbor();
      expect(secondBoot.getSnapshot().prefs.activePreset).toBe('harbor');
      expect(secondBoot.getSnapshot().prefs.mode).toBe(legacyMode);
      expect(secondBoot.getSnapshot().prefs.presetSource).toBe('explicit');
      secondBoot.dispose();

      const thirdBoot = createAppearanceStore();
      expect(thirdBoot.getSnapshot().prefs.activePreset).toBe('harbor');
      expect(thirdBoot.getSnapshot().prefs.mode).toBe(legacyMode);
      expect(thirdBoot.getSnapshot().defaultThemeUpdatedNotice).toBe(false);
      thirdBoot.dispose();
    },
  );

  test('Rule 3 UI flow: App renders non-modal default-theme-updated toast and one-click Switch back to Harbor restores Harbor cleanly', async () => {
    vi.resetModules();
    localStorage.clear();
    const v1Harbor = {
      version: 1,
      mode: 'dark',
      activePreset: 'harbor',
      presets: { harbor: { dark: {}, light: {} } },
    };
    localStorage.setItem('autra.language', 'zh-CN');
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1Harbor));

    const freshI18n = await import('../src/i18n');
    const freshAppearance = await import('../src/app/useAppearance');
    const freshAppModule = await import('../src/app/App');
    const { I18nextProvider } = await import('react-i18next');
    await freshI18n.i18n.changeLanguage('zh-CN');

    const view = render(
      React.createElement(
        I18nextProvider,
        { i18n: freshI18n.i18n },
        React.createElement(freshAppModule.default),
      ),
    );

    const toast = view.getByTestId('appearance-migration-notice');
    expect(toast.textContent).toContain('默认配色已更新');
    expect(document.documentElement.dataset.themePreset).toBe('modern');
    expect(document.documentElement.dataset.theme).toBe('dark');

    fireEvent.click(within(toast).getByTestId('appearance-switch-back-harbor'));
    expect(document.documentElement.dataset.themePreset).toBe('harbor');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.presetSource).toBe('explicit');
    expect(view.queryByTestId('appearance-migration-notice')).toBeNull();
    // Original v1 record remains untouched for rollback
    expect(localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(JSON.stringify(v1Harbor));
  });

  test('Rule 4 & Rule 5: distinguishes empty, corrupt v1/v2, unknown version, and unreadable storage without overwriting corrupt raw data', () => {
    const { script } = extractPrePaintScript();

    // Empty storage -> fresh Modern + system
    expect(loadAppearancePreferences()).toEqual({
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'empty',
      needsPersistMigration: false,
      migratedFromLegacyHarbor: false,
    });

    // Legacy backend mode migration on empty storage keeps Modern default
    const fresh = createDefaultAppearancePreferences();
    const migratedDark = migrateLegacyAppearanceMode(fresh, 'empty', 'dark');
    expect(migratedDark.migrated).toBe(true);
    expect(migratedDark.prefs.activePreset).toBe('modern');
    expect(migratedDark.prefs.mode).toBe('dark');

    // Corrupt v2 JSON -> status: 'corrupt', falls back to Modern without overwriting raw storage, blocks legacy backend migration
    const corruptV2Raw = '{corrupt-v2-json';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, corruptV2Raw);
    expect(loadAppearancePreferences().status).toBe('corrupt');
    const corruptV2Store = createAppearanceStore();
    expect(corruptV2Store.getSnapshot().storageStatus).toBe('corrupt');
    expect(corruptV2Store.getSnapshot().storageAvailable).toBe(false);
    expect(corruptV2Store.getSnapshot().prefs.activePreset).toBe('modern');
    expect(corruptV2Store.migrateLegacyModeIfNeeded('dark')).toBe(false);
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(corruptV2Raw);
    corruptV2Store.dispose();

    // Unknown future version in v2 -> status: 'corrupt', NOT overwritten!
    const unknownVerRaw = JSON.stringify({
      version: 99,
      mode: 'dark',
      presets: { future: {} },
    });
    localStorage.setItem(APPEARANCE_STORAGE_KEY, unknownVerRaw);
    expect(loadAppearancePreferences().status).toBe('corrupt');
    const unknownVerStore = createAppearanceStore();
    expect(unknownVerStore.getSnapshot().storageStatus).toBe('corrupt');
    expect(unknownVerStore.getSnapshot().storageAvailable).toBe(false);
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(unknownVerRaw);
    unknownVerStore.dispose();

    // Corrupt v1 JSON (when v2 absent) -> status: 'corrupt', v1 NOT overwritten, v2 NOT written!
    localStorage.clear();
    const corruptV1Raw = '{"version":1,"activePreset":"unknown"}';
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, corruptV1Raw);
    clearRootThemeState();
    new Function(script)();
    expect(document.documentElement.dataset.themePreset).toBe('modern');
    const corruptV1Store = createAppearanceStore();
    expect(corruptV1Store.getSnapshot().storageStatus).toBe('corrupt');
    expect(corruptV1Store.getSnapshot().prefs.activePreset).toBe('modern');
    expect(localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(corruptV1Raw);
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeNull();
    expect(corruptV1Store.migrateLegacyModeIfNeeded('dark')).toBe(false);
    corruptV1Store.dispose();

    // Unreadable storage (getItem throws SecurityError) -> status: 'unreadable' & blocks legacy migration
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    const unreadable = loadAppearancePreferences();
    expect(unreadable.status).toBe('unreadable');
    expect(unreadable.prefs.activePreset).toBe('modern');
    expect(migrateLegacyAppearanceMode(unreadable.prefs, unreadable.status, 'dark')).toEqual({
      prefs: unreadable.prefs,
      migrated: false,
    });
    const restrictedStore = createAppearanceStore();
    expect(restrictedStore.getSnapshot().storageStatus).toBe('unreadable');
    expect(restrictedStore.getSnapshot().storageAvailable).toBe(false);
    expect(restrictedStore.migrateLegacyModeIfNeeded('dark')).toBe(false);
    expect(restrictedStore.getSnapshot().prefs.mode).toBe('system');
    restrictedStore.dispose();
  });

  test('P1-1: corrupt JSON and future-version v2 are NEVER silently overwritten by mode/preset/accent/import; only explicit Restore defaults replaces storage', () => {
    const samples = [
      '{corrupt-v2-json',
      JSON.stringify({ version: 99, mode: 'dark', presets: { future: {} } }),
    ];
    for (const rawPayload of samples) {
      localStorage.clear();
      localStorage.setItem(APPEARANCE_STORAGE_KEY, rawPayload);
      appearanceStore.refreshFromStorage();

      expect(appearanceStore.getSnapshot().storageStatus).toBe('corrupt');
      expect(appearanceStore.getSnapshot().storageAvailable).toBe(false);

      const view = render(React.createElement(AppearancePanel));
      expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
        translate('shell.settings.themeStorageCorruptSessionOnly'),
      );

      // 1. Switch mode -> session-only, raw bytes untouched
      appearanceStore.setMode('dark');
      expect(appearanceStore.getSnapshot().prefs.mode).toBe('dark');
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(rawPayload);
      expect(appearanceStore.getSnapshot().storageStatus).toBe('corrupt');
      expect(appearanceStore.getSnapshot().storageAvailable).toBe(false);

      // 2. Switch preset -> session-only, raw bytes untouched
      appearanceStore.setPreset('slate');
      expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(rawPayload);
      expect(appearanceStore.getSnapshot().storageStatus).toBe('corrupt');

      // 3. Set custom accent -> session-only, raw bytes untouched
      const accentRes = appearanceStore.setCustomAccent('#C5AAFF');
      expect(accentRes.ok).toBe(true);
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(rawPayload);

      // 4. Import valid theme -> session-only, raw bytes untouched
      appearanceStore.applyImportedTheme({
        version: 1,
        base: 'harbor',
        dark: { accent: '#C5AAFF' },
        light: { accent: '#6234A6' },
      });
      expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('harbor');
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(rawPayload);
      expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
        translate('shell.settings.themeStorageCorruptSessionOnly'),
      );

      // 5. Reopen / restart -> original raw bytes are still preserved 100% intact
      const reopened = createAppearanceStore();
      expect(reopened.getSnapshot().storageStatus).toBe('corrupt');
      expect(reopened.getSnapshot().prefs.activePreset).toBe('modern');
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(rawPayload);
      reopened.dispose();

      // 6. Explicit Restore defaults confirms replacing corrupt storage cleanly
      appearanceStore.resetToDefaults();
      expect(appearanceStore.getSnapshot().storageStatus).toBe('persisted');
      expect(appearanceStore.getSnapshot().storageAvailable).toBe(true);
      const replaced = JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY) || '{}');
      expect(replaced.version).toBe(2);
      expect(replaced.activePreset).toBe('modern');

      view.unmount();
    }
  });

  test('P2-1: Switch back to Harbor write failure shows session-only warning + Retry save in App, and retry persists Harbor across restart', async () => {
    vi.resetModules();
    tauriMock.native = false;
    const v1Harbor = {
      version: 1,
      mode: 'dark',
      activePreset: 'harbor',
      presets: { harbor: { dark: {}, light: {} } },
    };
    localStorage.setItem('autra.language', 'zh-CN');
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1Harbor));

    const freshI18n = await import('../src/i18n');
    const freshAppearance = await import('../src/app/useAppearance');
    const freshAppModule = await import('../src/app/App');
    const { I18nextProvider } = await import('react-i18next');
    await freshI18n.i18n.changeLanguage('zh-CN');

    const view = render(
      React.createElement(
        I18nextProvider,
        { i18n: freshI18n.i18n },
        React.createElement(freshAppModule.default),
      ),
    );

    const toast = view.getByTestId('appearance-migration-notice');
    expect(toast.getAttribute('data-state')).toBe('migrated');

    // Simulate storage write failure specifically when clicking "Switch back to Harbor"
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    fireEvent.click(within(toast).getByTestId('appearance-switch-back-harbor'));
    // Harbor applies immediately for the current session
    expect(document.documentElement.dataset.themePreset).toBe('harbor');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(freshAppearance.appearanceStore.getSnapshot().switchBackWriteFailed).toBe(true);

    // Warning toast stays visible with Retry save button (not swallowed, not using project saveErrorNotice)
    const failedToast = view.getByTestId('appearance-migration-notice');
    expect(failedToast.getAttribute('data-state')).toBe('write-failed');
    expect(failedToast.textContent).toContain(
      freshI18n.translate('shell.settings.switchBackWriteFailedTitle'),
    );
    expect(failedToast.textContent).toContain('仅本次');
    const retryBtn = within(failedToast).getByTestId('appearance-retry-save');

    // Restore storage and click Retry save -> persists Harbor and closes toast
    setItemSpy.mockRestore();
    fireEvent.click(retryBtn);
    expect(view.queryByTestId('appearance-migration-notice')).toBeNull();
    expect(freshAppearance.appearanceStore.getSnapshot().switchBackWriteFailed).toBe(false);
    expect(freshAppearance.appearanceStore.getSnapshot().storageAvailable).toBe(true);

    // Reopening keeps Harbor permanently
    const reopened = freshAppearance.createAppearanceStore();
    expect(reopened.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(reopened.getSnapshot().prefs.mode).toBe('dark');
    expect(reopened.getSnapshot().prefs.presetSource).toBe('explicit');
    expect(reopened.getSnapshot().defaultThemeUpdatedNotice).toBe(false);
    reopened.dispose();
  });

  test('P2-2: cross-window storage event syncs live and single-field edits merge onto latest valid v2 without clobbering sibling window overrides', () => {
    const storeA = createAppearanceStore();
    const storeB = createAppearanceStore();
    const unsubB = storeB.subscribe(() => {});

    // 1. Window A customizes Modern dark accent -> dispatches storage event -> Window B syncs live
    storeA.setMode('dark');
    storeA.setCustomAccent('#2563EB');
    const savedAfterA1 = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: APPEARANCE_STORAGE_KEY,
        newValue: savedAfterA1,
      }),
    );
    expect(storeB.getSnapshot().prefs.mode).toBe('dark');
    expect(storeB.getSnapshot().prefs.presets.modern.dark.accent).toBe('#2563EB');

    // 2. Window A saves Harbor dark override; Window B mutates mode BEFORE any storage event arrives
    storeA.applyImportedTheme({
      version: 1,
      base: 'harbor',
      dark: { accent: '#C5AAFF' },
      light: { accent: '#6234A6' },
    });
    // Window B still holds pre-import in-memory snapshot until it edits mode
    storeB.setMode('light');
    const mergedStored = JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY) || '{}');
    expect(mergedStored.mode).toBe('light');
    expect(mergedStored.activePreset).toBe('harbor');
    expect(mergedStored.presets.harbor.dark.accent).toBe('#C5AAFF');
    expect(mergedStored.presets.harbor.light.accent).toBe('#6234A6');
    expect(mergedStored.presets.modern.dark.accent).toBe('#2563EB');

    // 3. Storage event on legacy v1 when v2 is absent also triggers sync
    localStorage.removeItem(APPEARANCE_STORAGE_KEY);
    const v1Slate = JSON.stringify({
      version: 1,
      mode: 'dark',
      activePreset: 'slate',
      presets: { slate: { dark: {}, light: {} } },
    });
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, v1Slate);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: LEGACY_APPEARANCE_STORAGE_KEY,
        newValue: v1Slate,
      }),
    );
    expect(storeB.getSnapshot().prefs.activePreset).toBe('slate');
    expect(storeB.getSnapshot().prefs.mode).toBe('dark');

    unsubB();
    storeA.dispose();
    storeB.dispose();
  });

  test('P2-3: pre-paint (index.html) and post-mount (theme.ts) agree 100% on dataset, colorScheme, and meta theme-color for invalid-contrast & prototype-polluted records', () => {
    const { script } = extractPrePaintScript();
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    const cases = [
      {
        name: 'v1 harbor dark with white canvas (fails AA)',
        v1: JSON.stringify({
          version: 1,
          mode: 'dark',
          activePreset: 'harbor',
          presets: { harbor: { dark: { canvas: '#FFFFFF' }, light: {} } },
        }),
      },
      {
        name: 'v2 harbor dark with white canvas (fails AA)',
        v2: JSON.stringify({
          version: 2,
          mode: 'dark',
          activePreset: 'harbor',
          presetSource: 'explicit',
          presets: { harbor: { dark: { canvas: '#FFFFFF' }, light: {} } },
        }),
      },
      {
        name: 'v2 modern dark with sub-3:1 accent #0066CC (fails button surface AA)',
        v2: JSON.stringify({
          version: 2,
          mode: 'dark',
          activePreset: 'modern',
          presetSource: 'explicit',
          presets: { modern: { dark: { accent: '#0066CC' }, light: {} } },
        }),
      },
      {
        name: 'v2 modern light with #F85149 (fails AA)',
        v2: JSON.stringify({
          version: 2,
          mode: 'light',
          activePreset: 'modern',
          presetSource: 'explicit',
          presets: { modern: { dark: {}, light: { accent: '#F85149' } } },
        }),
      },
      {
        name: 'v2 with __proto__ own key',
        v2: '{"version":2,"mode":"dark","activePreset":"harbor","presetSource":"explicit","presets":{"__proto__":{"polluted":true}}}',
      },
      {
        name: 'v2 with unknown future version 99',
        v2: JSON.stringify({ version: 99, mode: 'dark', activePreset: 'harbor', presets: {} }),
      },
      {
        name: 'valid v2 modern dark with valid custom accent & canvas',
        v2: JSON.stringify({
          version: 2,
          mode: 'dark',
          activePreset: 'modern',
          presetSource: 'explicit',
          presets: { modern: { dark: { accent: '#2563EB', canvas: '#1C1C1C' }, light: {} } },
        }),
      },
      {
        name: 'valid v1 slate dark with valid custom accent',
        v1: JSON.stringify({
          version: 1,
          mode: 'dark',
          activePreset: 'slate',
          presets: { slate: { dark: { accent: '#C5AAFF' }, light: {} } },
        }),
      },
    ];

    for (const systemDark of [false, true]) {
      mockMql.dispatch(systemDark);
      for (const tc of cases) {
        localStorage.clear();
        if (tc.v1 !== undefined) localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, tc.v1);
        if (tc.v2 !== undefined) localStorage.setItem(APPEARANCE_STORAGE_KEY, tc.v2);

        clearRootThemeState();
        meta.setAttribute('content', '#000000');
        new Function(script)();
        const prePaint = {
          theme: document.documentElement.dataset.theme,
          preset: document.documentElement.dataset.themePreset,
          colorScheme: document.documentElement.style.colorScheme,
          themeColor: meta.getAttribute('content'),
        };

        clearRootThemeState();
        meta.setAttribute('content', '#000000');
        const loaded = loadAppearancePreferences();
        applyAppearanceToDocument(loaded.prefs, systemDark);
        const postMount = {
          theme: document.documentElement.dataset.theme,
          preset: document.documentElement.dataset.themePreset,
          colorScheme: document.documentElement.style.colorScheme,
          themeColor: meta.getAttribute('content'),
        };

        expect(prePaint, `${tc.name} (systemDark=${systemDark})`).toEqual(postMount);
      }
    }
  });

  test('#1282 coexistence: persistent saveErrorNotice takes priority over appearance migration notice until save error is dismissed', async () => {
    vi.resetModules();
    tauriMock.native = true;
    const v1Harbor = {
      version: 1,
      mode: 'dark',
      activePreset: 'harbor',
      presets: { harbor: { dark: {}, light: {} } },
    };
    localStorage.setItem('autra.language', 'zh-CN');
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1Harbor));

    const { makeProjection, makeWorkspace } = await import('./fixtures/ui-states/helpers.mjs');
    const caps = mockCapabilities({
      appearance: 'system',
      language: 'zh-CN',
      hasWorkspace: false,
      fingerprint: 'coexist-fp',
    });
    const openCaps = { ...caps, hasWorkspace: true };
    const workspace = makeWorkspace({
      name: 'CoexistEcu',
      dirty: true,
      integrationCandidate: false,
    });
    const projection = makeProjection({ dirty: true });
    const reply = (value, nextCaps = openCaps) => ({
      value,
      inputFingerprint: caps.fingerprint,
      capabilities: nextCaps,
    });
    tauriMock.invoke.mockImplementation(async (command) => {
      if (command === 'workbench_capabilities') return caps;
      if (command === 'take_pending_external_open') return null;
      if (command === 'open_demo_ecu_project') {
        return reply(workspace);
      }
      if (command === 'workspace_view') return reply(workspace);
      if (command === 'project_projection') return reply(projection);
      if (command === 'preview_save_project') {
        return reply({
          revision: 'rev-coexist',
          files: [
            {
              path: 'Ecuc.arxml',
              status: 'modified',
              changed: true,
              before: '<VALUE>1</VALUE>\n',
              after: '<VALUE>2</VALUE>\n',
            },
          ],
        });
      }
      if (command === 'save_project') {
        throw new Error('Disk full while saving ARXML');
      }
      if (command === 'integration_inspect' || command === 'assembly_projection') {
        return reply(null);
      }
      return reply(null);
    });

    const freshI18n = await import('../src/i18n');
    const freshAppModule = await import('../src/app/App');
    const { I18nextProvider } = await import('react-i18next');
    await freshI18n.i18n.changeLanguage('zh-CN');

    const view = render(
      React.createElement(
        I18nextProvider,
        { i18n: freshI18n.i18n },
        React.createElement(freshAppModule.default),
      ),
    );

    // Wait for initial migration notice and open the demo workspace
    await waitFor(() => expect(view.getByTestId('appearance-migration-notice')).toBeTruthy());
    const demoBtn = await waitFor(() =>
      view.getByRole('button', { name: /一键体验演示 ECU|Try Demo ECU/i }),
    );
    await act(async () => {
      fireEvent.click(demoBtn);
    });
    await waitFor(() =>
      expect(view.getByTestId('workspace-name').textContent).toContain('CoexistEcu'),
    );

    // Trigger Ctrl+S save failure -> persistent saveErrorNotice renders and takes priority over migration notice
    await act(async () => {
      fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
    });

    await waitFor(() => {
      const saveToast = view.container.querySelector('.notice-toast[data-tone="error"]');
      expect(saveToast).not.toBeNull();
    });
    expect(view.queryByTestId('appearance-migration-notice')).toBeNull();

    // Dismissing the save error notice yields cleanly back to the pending migration notice
    const dismissSaveErr = view.container.querySelector(
      '.notice-toast[data-tone="error"] .notice-toast-close',
    );
    expect(dismissSaveErr).not.toBeNull();
    fireEvent.click(dismissSaveErr);

    await waitFor(() => expect(view.getByTestId('appearance-migration-notice')).toBeTruthy());
  });

  test('Rule 3 + storage write failure: migration notice still works, session-only warning is shown, and v1 remains intact for retry', () => {
    const v1Harbor = {
      version: 1,
      mode: 'dark',
      activePreset: 'harbor',
      presets: { harbor: { dark: {}, light: {} } },
    };
    localStorage.setItem(LEGACY_APPEARANCE_STORAGE_KEY, JSON.stringify(v1Harbor));
    const failSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    const store = createAppearanceStore();
    expect(store.getSnapshot().prefs.activePreset).toBe('modern');
    expect(store.getSnapshot().prefs.mode).toBe('dark');
    expect(store.getSnapshot().defaultThemeUpdatedNotice).toBe(true);
    expect(store.getSnapshot().storageAvailable).toBe(false);
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(JSON.stringify(v1Harbor));

    // When storage recovers, next action succeeds & clears warning
    failSpy.mockRestore();
    store.switchBackToHarbor();
    expect(store.getSnapshot().storageAvailable).toBe(true);
    expect(store.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeTruthy();
    store.dispose();
  });

  test('index.html pre-paint script guards prototype keys and handles throwing localStorage safely with Modern fallback', () => {
    const { script } = extractPrePaintScript();
    expect(script).toContain('hasOwn.call(themes');

    // Poisoned prototype keys in v2 & v1 fall back to Modern + system safely
    for (const poisonedPreset of ['constructor', 'toString', '__proto__']) {
      localStorage.clear();
      localStorage.setItem(
        APPEARANCE_STORAGE_KEY,
        JSON.stringify({
          version: 2,
          activePreset: poisonedPreset,
          mode: 'dark',
          presetSource: 'explicit',
          presets: {},
        }),
      );
      clearRootThemeState();
      expect(() => new Function(script)()).not.toThrow();
      expect(document.documentElement.dataset.themePreset).toBe('modern');
      expect(document.documentElement.dataset.theme).toBe('light');

      localStorage.clear();
      localStorage.setItem(
        LEGACY_APPEARANCE_STORAGE_KEY,
        JSON.stringify({ version: 1, activePreset: poisonedPreset, mode: 'dark', presets: {} }),
      );
      clearRootThemeState();
      expect(() => new Function(script)()).not.toThrow();
      expect(document.documentElement.dataset.themePreset).toBe('modern');
      expect(document.documentElement.dataset.theme).toBe('light');
    }

    // Throwing localStorage getter applies Modern fallback without crashing
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Storage disabled', 'SecurityError');
      },
    });
    clearRootThemeState();
    expect(() => new Function(script)()).not.toThrow();
    expect(document.documentElement.dataset.themePreset).toBe('modern');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  test.each(['getter', 'getItem'])(
    'cold-start with %s throwing SecurityError before importing real entry still mounts App, switches theme, and shows session-only notice',
    async (failureMode) => {
      vi.resetModules();
      if (failureMode === 'getter') {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('Storage disabled', 'SecurityError');
          },
        });
      } else {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new DOMException('Storage read denied', 'SecurityError');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('Storage write denied', 'SecurityError');
        });
      }

      const freshI18n = await import('../src/i18n');
      const freshTheme = await import('../src/app/theme');
      const freshAppModule = await import('../src/app/App');
      const { I18nextProvider } = await import('react-i18next');

      expect(freshI18n.readLanguagePreference()).toBe('system');
      expect(() => freshTheme.initializeAppearanceBeforePaint()).not.toThrow();
      await freshI18n.i18n.changeLanguage('zh-CN');

      const view = render(
        React.createElement(
          I18nextProvider,
          { i18n: freshI18n.i18n },
          React.createElement(freshAppModule.default),
        ),
      );
      expect(view.getByTestId('app-shell')).toBeTruthy();

      const settingsBtn = view.container.querySelector('.toolbar-settings-btn');
      expect(settingsBtn).not.toBeNull();
      await act(async () => {
        fireEvent.click(settingsBtn);
      });

      const panel = await waitFor(() => view.getByTestId('appearance-panel'));
      expect(within(panel).getByTestId('appearance-storage-warning').textContent).toBe(
        freshI18n.translate('shell.settings.themeStorageSessionOnly'),
      );

      fireEvent.click(within(panel).getByTestId('appearance-preset-slate'));
      fireEvent.click(within(panel).getByTestId('appearance-mode-dark'));
      expect(document.documentElement.dataset.themePreset).toBe('slate');
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(within(panel).getByTestId('appearance-storage-warning').textContent).toBe(
        freshI18n.translate('shell.settings.themeStorageSessionOnly'),
      );
    },
  );
});

describe('System media query follow/unfollow, Modern & legacy custom accents, and storage fallback', () => {
  test('system mode actively tracks matchMedia changes and manual pick stops following system', () => {
    mockMql = createMockMediaQueryList(false);
    window.matchMedia = vi.fn(() => mockMql);

    const store = createAppearanceStore();
    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    expect(store.getSnapshot().prefs.mode).toBe('system');
    expect(store.getSnapshot().prefs.activePreset).toBe('modern');
    expect(store.getSnapshot().resolvedMode).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    mockMql.dispatch(true);
    expect(store.getSnapshot().resolvedMode).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    store.setMode('light');
    expect(store.getSnapshot().resolvedMode).toBe('light');
    mockMql.dispatch(false);
    mockMql.dispatch(true);
    expect(store.getSnapshot().resolvedMode).toBe('light');

    store.setMode('system');
    expect(store.getSnapshot().resolvedMode).toBe('dark');

    unsub();
    store.dispose();
  });

  test('Modern custom accent independently derives primaryText, accentFg, focus, focusBase, and hover/active away from primaryText; explicit official hex uses exact table values', () => {
    // Explicit official Modern dark primary (#0078D4) uses exact official table values
    const officialDark = resolveThemePalette(
      'modern',
      'dark',
      { accent: '#0078D4' },
      { autoAdjustAccent: false },
    );
    expect(officialDark.ok).toBe(true);
    if (!officialDark.ok) throw new Error('expected ok');
    expect(officialDark.palette.primaryHover).toBe('#026EC1');
    expect(officialDark.palette.primaryActive).toBe('#005FA9');
    expect(officialDark.palette.accentFg).toBe('#4DAAFC');
    expect(officialDark.palette.focusBase).toBe('#0078D4');
    expect(officialDark.palette.focus).toBe('#2488DB');

    // Custom dark blue (#2563EB) keeps primary intact, derives readable accentFg & focus independently,
    // and shifts hover/active toward #000000 (away from white primaryText)
    const customBlue = resolveThemePalette(
      'modern',
      'dark',
      { accent: '#2563EB' },
      { autoAdjustAccent: false },
    );
    expect(customBlue.ok).toBe(true);
    if (!customBlue.ok) throw new Error('expected ok');
    expect(customBlue.palette.primary).toBe('#2563EB');
    expect(customBlue.palette.adjustedAccent).toBe(false);
    expect(customBlue.palette.primaryText).toBe('#FFFFFF');
    expect(customBlue.palette.primaryHover).toBe(mixSrgb('#2563EB', '#000000', 0.08));
    expect(customBlue.palette.primaryActive).toBe(mixSrgb('#2563EB', '#000000', 0.16));
    expect(customBlue.palette.accentFg).not.toBe('#2563EB');
    expect(customBlue.palette.contrast.primaryButton).toBeGreaterThanOrEqual(4.5);
    expect(customBlue.palette.contrast.accentText).toBeGreaterThanOrEqual(4.5);
    expect(customBlue.palette.contrast.focusRing).toBeGreaterThanOrEqual(3);

    // Sub-3:1 button-vs-surface accent (#0066CC is 2.93:1 on #202020) is rejected in strict mode
    expect(
      resolveThemePalette('modern', 'dark', { accent: '#0066CC' }, { autoAdjustAccent: false }),
    ).toEqual({ ok: false, mode: 'dark' });

    // All 7 quick accent swatches resolve cleanly on Modern dark and light with interactive autoAdjust
    for (const mode of ['dark', 'light']) {
      for (const swatch of ACCENT_SWATCH_PRESETS) {
        const res = resolveThemePalette(
          'modern',
          mode,
          { accent: swatch.hex },
          { autoAdjustAccent: true },
        );
        expect(res.ok, `modern:${mode} swatch ${swatch.id}`).toBe(true);
        if (!res.ok) continue;
        expect(res.palette.contrast.primaryButton).toBeGreaterThanOrEqual(4.5);
        expect(res.palette.contrast.accentText).toBeGreaterThanOrEqual(4.5);
        expect(res.palette.contrast.focusRing).toBeGreaterThanOrEqual(3);
      }
    }

    // Inline CSS variable cleanup clears --accent-fg, --focus-base, --selection-text when switching presets or clearing
    const prefs = createDefaultAppearancePreferences();
    prefs.mode = 'dark';
    prefs.activePreset = 'modern';
    prefs.presets.modern.dark.accent = '#2563EB';
    applyAppearanceToDocument(prefs, true);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#2563eb');
    expect(document.documentElement.style.getPropertyValue('--accent-fg')).toBe(
      customBlue.palette.accentFg.toLowerCase(),
    );
    expect(document.documentElement.style.getPropertyValue('--focus-base')).toBe(
      customBlue.palette.focusBase.toLowerCase(),
    );
    expect(document.documentElement.style.getPropertyValue('--selection-text')).toBe(
      customBlue.palette.selectionText.toLowerCase(),
    );

    prefs.activePreset = 'harbor';
    applyAppearanceToDocument(prefs, true);
    for (const prop of CUSTOM_OVERRIDE_CSS_VARS) {
      expect(document.documentElement.style.getPropertyValue(prop), prop).toBe('');
    }
  });

  test('legacy preset custom accent auto-adjusts in 1% sRGB steps, derives ink/selection/focus, and persists independently per preset x mode', () => {
    const store = createAppearanceStore();
    store.setMode('dark');
    store.setPreset('harbor');

    const darkRes = store.setCustomAccent('#000000');
    expect(darkRes.ok).toBe(true);
    if (!darkRes.ok) throw new Error('expected ok');
    expect(darkRes.adjusted).toBe(true);
    expect(darkRes.appliedHex).not.toBe('#000000');

    const darkPalette = store.getSnapshot().palette;
    expect(darkPalette.contrast.primaryButton).toBeGreaterThanOrEqual(4.5);
    expect(darkPalette.contrast.accentText).toBeGreaterThanOrEqual(4.5);
    expect(darkPalette.contrast.focusRing).toBeGreaterThanOrEqual(3);
    expect(darkPalette.selection).toBe(mixSrgb(darkPalette.canvas, darkPalette.primary, 0.12));
    expect(darkPalette.focus).toBe(mixSrgb(darkPalette.primary, darkPalette.text, 0.42));
    expect(darkPalette.accentFg).toBe(darkPalette.primary);
    expect(darkPalette.rx).toBe(LOCKED_ENGINEERING_COLORS.dark.rx);
    expect(darkPalette.tx).toBe(LOCKED_ENGINEERING_COLORS.dark.tx);

    // Harbor Light stays untouched (preset default)
    store.setMode('light');
    expect(store.getSnapshot().palette.primary).toBe(BUILT_IN_THEMES.harbor.light.primary);

    const lightRes = store.setCustomAccent('#FFFFFF');
    expect(lightRes.ok).toBe(true);
    if (!lightRes.ok) throw new Error('expected ok');
    expect(lightRes.adjusted).toBe(true);
    expect(store.getSnapshot().palette.contrast.accentText).toBeGreaterThanOrEqual(4.5);

    // Switching across presets preserves Harbor overrides independently
    store.setPreset('slate');
    expect(store.getSnapshot().palette.primary).toBe(BUILT_IN_THEMES.slate.light.primary);
    store.setMode('dark');
    expect(store.getSnapshot().palette.primary).toBe(BUILT_IN_THEMES.slate.dark.primary);

    store.setPreset('harbor');
    expect(store.getSnapshot().palette.primary).toBe(darkRes.appliedHex);

    store.clearCustomAccent();
    expect(store.getSnapshot().palette.primary).toBe(BUILT_IN_THEMES.harbor.dark.primary);
    store.setMode('light');
    expect(store.getSnapshot().palette.primary).toBe(lightRes.appliedHex);

    store.dispose();
  });

  test('storage write failure keeps live switch working and keeps session-only warning visible across auto-adjust, import, reset, and undo until write recovers', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    appearanceStore.refreshFromStorage();
    const view = render(React.createElement(AppearancePanel));

    fireEvent.click(view.getByTestId('appearance-preset-mono'));
    expect(document.documentElement.dataset.themePreset).toBe('mono');
    expect(appearanceStore.getSnapshot().storageAvailable).toBe(false);
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );

    fireEvent.click(view.getByTestId('appearance-mode-dark'));
    fireEvent.change(view.getByTestId('appearance-hex-input'), { target: { value: '#000000' } });
    expect(view.getByTestId('appearance-feedback').textContent).toContain(
      appearanceStore.getSnapshot().palette.primary,
    );
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );
    expect(view.getByTestId('appearance-panel').textContent).not.toMatch(/已保存|saved/i);

    const violetBytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        base: 'modern',
        dark: { accent: '#C5AAFF' },
        light: { accent: '#6234A6' },
      }),
    );
    await act(async () => {
      fireEvent.change(view.getByTestId('appearance-import-input'), {
        target: {
          files: [
            {
              name: 'Autra-Modern-Violet.json',
              size: violetBytes.byteLength,
              arrayBuffer: async () => violetBytes.buffer,
            },
          ],
        },
      });
    });
    await waitFor(() => expect(view.getByTestId('appearance-apply-import')).toBeTruthy());
    fireEvent.click(view.getByTestId('appearance-apply-import'));
    expect(view.getByTestId('appearance-feedback').textContent).toBe(
      translate('shell.settings.themeImportApplied'),
    );
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );
    expect(view.getByTestId('appearance-panel').textContent).not.toMatch(/已保存|saved/i);

    fireEvent.click(view.getByTestId('appearance-reset-defaults'));
    expect(view.getByTestId('appearance-feedback').textContent).toBe(
      translate('shell.settings.themeResetDone'),
    );
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );
    expect(view.getByTestId('appearance-panel').textContent).not.toMatch(/已保存|saved/i);

    fireEvent.click(view.getByTestId('appearance-undo-reset'));
    expect(view.getByTestId('appearance-feedback').textContent).toBe(
      translate('shell.settings.themeResetUndone'),
    );
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );
    expect(view.getByTestId('appearance-panel').textContent).not.toMatch(/已保存|saved/i);

    setItemSpy.mockRestore();
    fireEvent.click(view.getByTestId('appearance-preset-slate'));
    expect(appearanceStore.getSnapshot().storageAvailable).toBe(true);
    expect(appearanceStore.getSnapshot().storageStatus).toBe('persisted');
    expect(view.queryByTestId('appearance-storage-warning')).toBeNull();
  });
});

describe('Controlled JSON v1 import/export positive & negative validation (5 presets, zero presetSource leak)', () => {
  test('positive: lossless round-trip export -> import across modern and harbor without leaking presetSource', () => {
    const prefs = createDefaultAppearancePreferences();
    prefs.activePreset = 'modern';
    prefs.mode = 'dark';
    prefs.presetSource = 'explicit';
    prefs.presets.modern.dark = { accent: '#2563EB', canvas: '#1C1C1C' };
    prefs.presets.modern.light = { accent: '#6234A6' };
    prefs.presets.slate.dark = { accent: '#F6C879' };

    const exported = exportThemeJsonV1(prefs);
    const parsedExport = JSON.parse(exported);
    expect(Object.keys(parsedExport).sort()).toEqual(['base', 'dark', 'light', 'version']);
    expect(parsedExport).not.toHaveProperty('presetSource');
    expect(parsedExport).toEqual({
      version: 1,
      base: 'modern',
      dark: { accent: '#2563EB', canvas: '#1C1C1C' },
      light: { accent: '#6234A6' },
    });
    expect(new TextEncoder().encode(exported).byteLength).toBeLessThanOrEqual(MAX_THEME_JSON_BYTES);

    const roundTrip = parseAndValidateThemeJsonV1(exported);
    expect(roundTrip.ok).toBe(true);
    if (!roundTrip.ok) throw new Error('expected roundTrip ok');
    expect(roundTrip.doc).toEqual(parsedExport);

    // Harbor Autra-Violet.json continues lossless round-trip
    const violetJson = JSON.stringify({
      version: 1,
      base: 'harbor',
      dark: { accent: '#c5aaff' },
      light: { accent: '#6234a6' },
    });
    const violetRes = parseAndValidateThemeJsonV1(violetJson);
    expect(violetRes.ok).toBe(true);
    if (!violetRes.ok) throw new Error('expected violet ok');
    expect(violetRes.doc.dark.accent).toBe('#C5AAFF');
    expect(violetRes.doc.light.accent).toBe('#6234A6');
    expect(violetRes.preview.darkAccent).toBe('#C5AAFF');
    expect(violetRes.preview.lightAccent).toBe('#6234A6');
    for (const [mode, ink] of [
      ['dark', '#10141C'],
      ['light', '#FFFFFF'],
    ]) {
      const { palette } = resolveThemePalette('harbor', mode, violetRes.doc[mode], {
        autoAdjustAccent: false,
      });
      expect(palette.primaryText).toBe(ink);
      expect(contrastRatio(palette.primary, ink)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('negative: strictly rejects oversize, invalid UTF-8/JSON, prototype pollution, extra keys (including presetSource), engineering overrides, expressions, and low-contrast Modern/Harbor pairs without silent auto-fix', () => {
    const huge = `{"version":1,"base":"modern","dark":{},"light":{}}${' '.repeat(4100)}`;
    expect(parseAndValidateThemeJsonV1(huge)).toEqual({ ok: false, code: 'too-large' });

    expect(parseAndValidateThemeJsonBytes(new Uint8Array([0xff, 0xfe, 0x00]))).toEqual({
      ok: false,
      code: 'invalid-utf8',
    });

    expect(parseAndValidateThemeJsonV1('{broken')).toEqual({ ok: false, code: 'invalid-json' });

    // Prototype pollution & extra keys (including local-only presetSource)
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"modern","dark":{},"light":{},"__proto__":{"polluted":true}}',
      ),
    ).toEqual({ ok: false, code: 'invalid-root' });
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"modern","dark":{"__proto__":{"polluted":true}},"light":{}}',
      ),
    ).toEqual({ ok: false, code: 'invalid-mode-object' });
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"modern","dark":{"constructor":"#FFFFFF"},"light":{}}',
      ),
    ).toEqual({ ok: false, code: 'invalid-mode-object' });
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"modern","dark":{},"light":{},"presetSource":"explicit"}',
      ),
    ).toEqual({ ok: false, code: 'invalid-root' });
    expect(parseAndValidateThemeJsonV1('{"version":1,"base":"modern","dark":{}}')).toEqual({
      ok: false,
      code: 'invalid-root',
    });

    expect(
      parseAndValidateThemeJsonV1('{"version":2,"base":"modern","dark":{},"light":{}}'),
    ).toEqual({ ok: false, code: 'invalid-version-or-base' });
    expect(
      parseAndValidateThemeJsonV1('{"version":"1","base":"modern","dark":{},"light":{}}'),
    ).toEqual({ ok: false, code: 'invalid-version-or-base' });
    expect(
      parseAndValidateThemeJsonV1('{"version":1,"base":"ocean","dark":{},"light":{}}'),
    ).toEqual({ ok: false, code: 'invalid-version-or-base' });

    for (const forbiddenKey of ['rx', 'tx', 'error', 'warning', 'success', 'font', 'radius']) {
      expect(
        parseAndValidateThemeJsonV1(
          JSON.stringify({
            version: 1,
            base: 'modern',
            dark: { [forbiddenKey]: '#00FF00' },
            light: {},
          }),
        ),
        forbiddenKey,
      ).toEqual({ ok: false, code: 'invalid-override-key' });
    }

    for (const badColor of [
      '#0078D480',
      '#07D',
      'rgb(0, 120, 212)',
      'color-mix(in srgb, red 50%, blue)',
      'url(https://example.invalid/x.svg)',
      'javascript:alert(1)',
      'var(--text)',
    ]) {
      expect(
        parseAndValidateThemeJsonV1(
          JSON.stringify({
            version: 1,
            base: 'modern',
            dark: { accent: badColor },
            light: {},
          }),
        ),
        badColor,
      ).toEqual({ ok: false, code: 'invalid-hex' });
    }

    // Low-contrast Modern dark accents (canvas-matched, black, mid-gray failing 4.5 button ink)
    for (const badDarkAccent of ['#1F1F1F', '#000000', '#777777']) {
      expect(
        parseAndValidateThemeJsonV1(
          JSON.stringify({
            version: 1,
            base: 'modern',
            dark: { accent: badDarkAccent },
            light: {},
          }),
        ),
        `modern dark ${badDarkAccent}`,
      ).toEqual({ ok: false, code: 'low-contrast-dark' });
    }

    // Low-contrast Modern light accent or canvas (white accent, dark canvas, gray canvas breaking code syntax contrast)
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'modern',
          dark: {},
          light: { accent: '#FFFFFF' },
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-light' });
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'modern',
          dark: {},
          light: { canvas: '#000000' },
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-light' });
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'modern',
          dark: { canvas: '#383838' },
          light: {},
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-dark' });
    // Custom light canvas #F0F0F0 breaks Modern code-type (#267F99) & placeholder (#767676) AA contrast
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'modern',
          dark: {},
          light: { canvas: '#F0F0F0' },
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-light' });

    // Legacy harbor low-contrast checks still strictly enforced
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'harbor',
          dark: { accent: '#242B39' },
          light: {},
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-dark' });
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'harbor',
          dark: { canvas: '#474747' },
          light: {},
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-dark' });
  });
});

describe('AppearancePanel UI interactions, 5-preset cyclic switch, two-step import, undo reset, and zero-remount live switching', () => {
  test('renders 5 preset cards, 7 swatch dots, live button/accent-text/focus contrast metrics, invalid hex guard, reset to Modern + undo reset', () => {
    const view = render(React.createElement(AppearancePanel));

    // Defaults: Modern + system
    expect(view.getByTestId('appearance-preset-modern').getAttribute('aria-pressed')).toBe('true');
    expect(view.getByTestId('appearance-mode-system').getAttribute('aria-pressed')).toBe('true');
    expect(ACCENT_SWATCH_PRESETS).toHaveLength(7);
    for (const swatch of ACCENT_SWATCH_PRESETS) {
      expect(view.getByTestId(`appearance-swatch-${swatch.id}`)).toBeTruthy();
    }

    // Modern dark contrast metrics reflect real button (4.53), accentFg (>=4.77), focus (>=3.16)
    fireEvent.click(view.getByTestId('appearance-mode-dark'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(view.getByTestId('contrast-primary-btn').textContent).toContain('4.53');
    expect(
      Number.parseFloat(view.getByTestId('contrast-accent-text').textContent ?? '0'),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      Number.parseFloat(view.getByTestId('contrast-focus-ring').textContent ?? '0'),
    ).toBeGreaterThanOrEqual(3);

    // Cycle through all 5 presets
    for (const presetId of THEME_PRESET_IDS) {
      fireEvent.click(view.getByTestId(`appearance-preset-${presetId}`));
      expect(document.documentElement.dataset.themePreset).toBe(presetId);
      expect(view.getByTestId(`appearance-preset-${presetId}`).getAttribute('aria-pressed')).toBe(
        'true',
      );
    }

    const hexInput = view.getByTestId('appearance-hex-input');
    expect(hexInput.getAttribute('maxlength')).toBeNull();

    const prevPrimary = appearanceStore.getSnapshot().palette.primary;
    const prevStorage = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    for (const badInput of ['#123', '#C5AAFF80', '#C5AAFFxyz']) {
      fireEvent.change(hexInput, { target: { value: badInput } });
      expect(hexInput.value).toBe(badInput);
      expect(appearanceStore.getSnapshot().palette.primary).toBe(prevPrimary);
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(prevStorage);
      expect(view.getByTestId('appearance-feedback').textContent).toBe(
        translate('shell.settings.accentInvalidHex'),
      );
    }

    fireEvent.change(hexInput, { target: { value: '#000000' } });
    const adjustedHex = appearanceStore.getSnapshot().palette.primary;
    expect(adjustedHex).not.toBe('#000000');
    expect(view.getByTestId('appearance-feedback').textContent).toContain(adjustedHex);
    expect(view.getByTestId('appearance-accent-reset').disabled).toBe(false);

    // Reset to defaults -> Modern + system, clears overrides, and exposes Undo reset
    fireEvent.click(view.getByTestId('appearance-reset-defaults'));
    expect(document.documentElement.dataset.themePreset).toBe('modern');
    expect(appearanceStore.getSnapshot().prefs.mode).toBe('system');
    expect(appearanceStore.getSnapshot().prefs.presetSource).toBe('default');
    expect(appearanceStore.getSnapshot().prefs.presets.coral.dark).toEqual({});
    const undoBtn = view.getByTestId('appearance-undo-reset');
    expect(undoBtn).toBeTruthy();

    // Undo reset restores coral + dark + adjusted custom accent snapshot
    fireEvent.click(undoBtn);
    expect(document.documentElement.dataset.themePreset).toBe('coral');
    expect(appearanceStore.getSnapshot().prefs.mode).toBe('dark');
    expect(appearanceStore.getSnapshot().prefs.presetSource).toBe('explicit');
    expect(appearanceStore.getSnapshot().palette.primary).toBe(adjustedHex);
    expect(view.queryByTestId('appearance-undo-reset')).toBeNull();
  });

  test('catches file.arrayBuffer() rejection cleanly and reports honest export download request copy', async () => {
    const view = render(React.createElement(AppearancePanel));
    const fileInput = view.getByTestId('appearance-import-input');

    const validBytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        base: 'harbor',
        dark: { accent: '#C5AAFF' },
        light: { accent: '#6234A6' },
      }),
    );
    await act(async () => {
      fireEvent.change(fileInput, {
        target: {
          files: [
            {
              name: 'valid.json',
              size: validBytes.byteLength,
              arrayBuffer: async () => validBytes.buffer,
            },
          ],
        },
      });
    });
    await waitFor(() => expect(view.getByTestId('appearance-import-preview')).toBeTruthy());

    const brokenFile = {
      name: 'broken.json',
      size: 64,
      arrayBuffer: async () => {
        throw new Error('Disk read error');
      },
    };
    expect(await readAndValidateThemeJsonFile(brokenFile)).toEqual({
      ok: false,
      code: 'read-failed',
    });

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [brokenFile] } });
    });
    await waitFor(() =>
      expect(view.getByTestId('appearance-feedback').textContent).toBe(
        translate('shell.settings.themeImportErr.readFailed'),
      ),
    );
    expect(view.queryByTestId('appearance-import-preview')).toBeNull();
    expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('modern');

    const createObjectURL = vi.fn(() => 'blob:autra-theme');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    fireEvent.click(view.getByTestId('appearance-export-btn'));
    expect(view.getByTestId('appearance-feedback').textContent).toBe('已请求下载主题文件');

    previewLanguage('en');
    fireEvent.click(view.getByTestId('appearance-export-btn'));
    expect(view.getByTestId('appearance-feedback').textContent).toBe('Theme download requested.');
    vi.unstubAllGlobals();
  });

  test('two-step JSON import preview preserves system mode & other presets, rejects low-contrast without mutating state, and cancel leaves theme untouched', async () => {
    appearanceStore.setMode('dark');
    appearanceStore.setPreset('slate');
    const slateCustom = appearanceStore.setCustomAccent('#C5AAFF');
    expect(slateCustom.ok).toBe(true);
    appearanceStore.setMode('system');

    const view = render(React.createElement(AppearancePanel));
    const fileInput = view.getByTestId('appearance-import-input');

    // Low-contrast Modern import fails strictly and leaves Slate + overrides untouched
    const badBytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        base: 'modern',
        dark: { accent: '#1F1F1F' },
        light: {},
      }),
    );
    await act(async () => {
      fireEvent.change(fileInput, {
        target: {
          files: [
            {
              name: 'Bad-LowContrast.json',
              size: badBytes.byteLength,
              arrayBuffer: async () => badBytes.buffer,
            },
          ],
        },
      });
    });
    await waitFor(() =>
      expect(view.getByTestId('appearance-feedback').textContent).toBe(
        translate('shell.settings.themeImportErr.lowContrastDark'),
      ),
    );
    expect(view.queryByTestId('appearance-import-preview')).toBeNull();
    expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');

    const violetText = JSON.stringify({
      version: 1,
      base: 'harbor',
      dark: { accent: '#C5AAFF' },
      light: { accent: '#6234A6' },
    });
    const violetBytes = new TextEncoder().encode(violetText);
    const violetFile = {
      name: 'Autra-Violet.json',
      size: violetBytes.byteLength,
      arrayBuffer: async () => violetBytes.buffer,
    };

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [violetFile] } });
    });

    await waitFor(() => expect(view.getByTestId('appearance-import-preview')).toBeTruthy());
    expect(view.getByTestId('appearance-import-preview').textContent).toContain('#C5AAFF');
    expect(view.getByTestId('appearance-import-preview').textContent).toContain('#6234A6');
    expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');

    fireEvent.click(view.getByTestId('appearance-cancel-import'));
    expect(view.queryByTestId('appearance-import-preview')).toBeNull();
    expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [violetFile] } });
    });
    await waitFor(() => expect(view.getByTestId('appearance-apply-import')).toBeTruthy());
    fireEvent.click(view.getByTestId('appearance-apply-import'));

    const afterApply = appearanceStore.getSnapshot().prefs;
    expect(afterApply.activePreset).toBe('harbor');
    expect(afterApply.mode).toBe('system');
    expect(afterApply.presetSource).toBe('explicit');
    expect(afterApply.presets.harbor.dark.accent).toBe('#C5AAFF');
    expect(afterApply.presets.harbor.light.accent).toBe('#6234A6');
    expect(afterApply.presets.slate.dark.accent).toBe('#C5AAFF');
  });

  test('zero-remount live switching across all 5 presets preserves selection, dirty=true, undo stack, scroll position, byte cursor, and keyboard focus', () => {
    let mountCount = 0;

    function StatefulWorkbenchStage() {
      const [selectedRow, setSelectedRow] = useState(4);
      const [byteCursor, setByteCursor] = useState(34);
      const [dirty] = useState(true);
      const [undoStack] = useState(['edit-frame-id', 'edit-signal-offset']);
      const scrollRef = useRef(null);

      useEffect(() => {
        mountCount += 1;
      }, []);

      return React.createElement(
        'div',
        {
          'data-testid': 'stateful-stage',
          'data-dirty': String(dirty),
          'data-undo-depth': String(undoStack.length),
        },
        React.createElement(
          'div',
          { ref: scrollRef, 'data-testid': 'stage-scroll' },
          React.createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'stage-row',
              'aria-selected': String(selectedRow === 4),
              onClick: () => setSelectedRow(5),
            },
            `Row ${selectedRow}`,
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              'data-testid': 'stage-byte',
              onClick: () => setByteCursor(35),
            },
            `Byte ${byteCursor}`,
          ),
        ),
        React.createElement(AppearancePanel),
      );
    }

    const view = render(React.createElement(StatefulWorkbenchStage));
    const scrollBox = view.getByTestId('stage-scroll');
    const rowBtn = view.getByTestId('stage-row');
    scrollBox.scrollTop = 148;
    rowBtn.focus();
    expect(document.activeElement).toBe(rowBtn);
    expect(mountCount).toBe(1);

    act(() => {
      appearanceStore.setMode('dark');
      appearanceStore.setPreset('modern');
      appearanceStore.setCustomAccent('#0066CC');
      appearanceStore.setPreset('harbor');
      appearanceStore.setPreset('slate');
      appearanceStore.setCustomAccent('#C5AAFF');
      appearanceStore.setPreset('mono');
      appearanceStore.setPreset('coral');
      appearanceStore.setMode('system');
      mockMql.dispatch(true);
      appearanceStore.setMode('light');
    });

    expect(mountCount).toBe(1);
    expect(document.activeElement).toBe(rowBtn);
    expect(scrollBox.scrollTop).toBe(148);
    expect(rowBtn.textContent).toBe('Row 4');
    expect(rowBtn.getAttribute('aria-selected')).toBe('true');
    expect(view.getByTestId('stage-byte').textContent).toBe('Byte 34');
    expect(view.getByTestId('stateful-stage').getAttribute('data-dirty')).toBe('true');
    expect(view.getByTestId('stateful-stage').getAttribute('data-undo-depth')).toBe('2');

    fireEvent.click(view.getByTestId('appearance-mode-dark'));
    fireEvent.click(view.getByTestId('appearance-preset-coral'));
    fireEvent.click(view.getByTestId('appearance-swatch-violet'));
    fireEvent.click(view.getByTestId('appearance-reset-defaults'));

    expect(mountCount).toBe(1);
    expect(scrollBox.scrollTop).toBe(148);
    expect(rowBtn.textContent).toBe('Row 4');
    expect(view.getByTestId('stage-byte').textContent).toBe('Byte 34');
    expect(view.getByTestId('stateful-stage').getAttribute('data-dirty')).toBe('true');
    expect(view.getByTestId('stateful-stage').getAttribute('data-undo-depth')).toBe('2');
  });

  test('SettingsPage footer uses Close for instant appearance, migrates legacy backend light mode onto Modern, and configureAppearance reads live store mode', async () => {
    vi.resetModules();
    tauriMock.native = true;
    const legacyCaps = mockCapabilities({
      appearance: 'light',
      language: 'zh-CN',
      fingerprint: 'legacy-fp',
    });
    tauriMock.invoke.mockImplementation(async (command, args) => {
      if (command === 'workbench_capabilities') return legacyCaps;
      if (command === 'configure_language') {
        return {
          value: null,
          inputFingerprint: args.fingerprint,
          capabilities: { ...legacyCaps, language: args.language },
        };
      }
      if (command === 'configure_appearance') {
        return {
          value: null,
          inputFingerprint: args.fingerprint,
          capabilities: { ...legacyCaps, appearance: args.appearance },
        };
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const freshI18n = await import('../src/i18n');
    const freshAppearance = await import('../src/app/useAppearance');
    const freshWorkbench = await import('../src/app/useWorkbench');
    const freshSettings = await import('../src/features/settings/SettingsPage');
    const { I18nextProvider } = await import('react-i18next');
    await freshI18n.i18n.changeLanguage('zh-CN');

    let current;
    function SettingsHarness() {
      const workbench = freshWorkbench.useWorkbench();
      current = workbench;
      const legacyAppearance = workbench.capabilities?.appearance;
      useEffect(() => {
        if (legacyAppearance) {
          freshAppearance.appearanceStore.migrateLegacyModeIfNeeded(legacyAppearance);
        }
      }, [legacyAppearance]);
      return React.createElement(freshSettings.SettingsPage, { controller: workbench });
    }

    const view = render(
      React.createElement(
        I18nextProvider,
        { i18n: freshI18n.i18n },
        React.createElement(SettingsHarness),
      ),
    );
    await waitFor(() => expect(current.capabilities).not.toBeNull());
    // Legacy desktop light preference migrated cleanly onto Modern
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('modern');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('light');

    act(() => current.setSettingsOpen(true));
    const dialog = await waitFor(() => view.getByRole('dialog'));

    expect(
      within(dialog).getByRole('button', { name: freshI18n.translate('action.close') }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole('button', { name: freshI18n.translate('action.saveAppearance') }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole('button', { name: freshI18n.translate('action.saveLanguage') }),
    ).toBeNull();

    fireEvent.click(within(dialog).getByTestId('appearance-preset-slate'));
    fireEvent.click(within(dialog).getByTestId('appearance-mode-dark'));
    expect(document.documentElement.dataset.themePreset).toBe('slate');
    expect(document.documentElement.dataset.theme).toBe('dark');

    fireEvent.click(
      within(dialog).getByRole('button', { name: freshI18n.translate('action.close') }),
    );
    expect(current.settingsOpen).toBe(false);
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('dark');

    act(() => current.setSettingsOpen(true));
    const reopened = await waitFor(() => view.getByRole('dialog'));
    expect(
      within(reopened).getByTestId('appearance-preset-slate').getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(reopened).getByTestId('appearance-mode-dark').getAttribute('aria-pressed')).toBe(
      'true',
    );

    fireEvent.keyDown(reopened, { key: 'Escape' });
    expect(current.settingsOpen).toBe(false);
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('dark');

    act(() => current.setSettingsOpen(true));
    const reopenedForLang = await waitFor(() => view.getByRole('dialog'));
    chooseSelectOption(
      within(reopenedForLang).getByRole('combobox', {
        name: freshI18n.translate('shell.settings.language'),
      }),
      'en',
    );
    expect(
      within(reopenedForLang).getByRole('button', {
        name: freshI18n.translate('action.saveLanguage'),
      }),
    ).toBeTruthy();
    expect(
      within(reopenedForLang).queryByRole('button', {
        name: freshI18n.translate('action.saveAppearance'),
      }),
    ).toBeNull();

    fireEvent.click(
      within(reopenedForLang).getByRole('button', { name: freshI18n.translate('action.cancel') }),
    );
    expect(current.languageDraft).toBe('zh-CN');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('dark');

    act(() => current.setSettingsOpen(true));
    const reopenedSave = await waitFor(() => view.getByRole('dialog'));
    chooseSelectOption(
      within(reopenedSave).getByRole('combobox', {
        name: freshI18n.translate('shell.settings.language'),
      }),
      'en',
    );
    await act(async () => {
      fireEvent.click(
        within(reopenedSave).getByRole('button', {
          name: freshI18n.translate('action.saveLanguage'),
        }),
      );
    });
    expect(tauriMock.invoke).toHaveBeenCalledWith('configure_language', {
      fingerprint: 'legacy-fp',
      language: 'en',
    });
    expect(tauriMock.invoke).not.toHaveBeenCalledWith('configure_appearance', expect.anything());
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('dark');

    await act(async () => {
      await current.configureAppearance();
    });
    expect(tauriMock.invoke).toHaveBeenCalledWith('configure_appearance', {
      fingerprint: 'legacy-fp',
      appearance: 'dark',
    });
  });

  test.each(['{broken', '{"version":99}'])(
    'delayed migration and Harbor retry preserve newly arrived %s',
    (raw) => {
      const store = createAppearanceStore();
      localStorage.setItem(APPEARANCE_STORAGE_KEY, raw);
      expect(store.migrateLegacyModeIfNeeded('dark')).toBe(false);
      expect(store.getSnapshot().storageStatus).toBe('corrupt');
      expect(store.switchBackToHarbor()).toBe(false);
      expect(store.retrySaveAppearance()).toBe(false);
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe(raw);
      store.dispose();
    },
  );

  test('before storage events, migration yields to persisted v2 and Harbor retry merges its latest overrides', () => {
    const store = createAppearanceStore();
    const latest = createDefaultAppearancePreferences();
    latest.activePreset = 'slate';
    latest.presetSource = 'explicit';
    latest.mode = 'dark';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(latest));
    expect(store.migrateLegacyModeIfNeeded('light')).toBe(false);
    expect(store.getSnapshot().prefs).toEqual(latest);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota');
    });
    expect(store.switchBackToHarbor()).toBe(false);
    latest.mode = 'light';
    latest.presets.slate.dark.accent = '#C5AAFF';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(latest));
    expect(store.retrySaveAppearance()).toBe(true);
    expect(JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY))).toEqual({
      ...latest,
      activePreset: 'harbor',
    });
    store.dispose();
  });

  test.each(['edit', 'clear'])(
    'accent %s targets the displayed preset and mode before a storage event',
    (action) => {
      const store = createAppearanceStore();
      store.setMode('dark');
      store.setCustomAccent('#C5AAFF');
      const latest = JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY));
      latest.mode = 'light';
      latest.activePreset = 'harbor';
      latest.presets.harbor.light.accent = '#6234A6';
      localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(latest));
      if (action === 'edit') store.setCustomAccent('#A591FF');
      else store.clearCustomAccent();
      expect(store.getSnapshot().prefs.presets.modern.dark.accent).toBe(
        action === 'edit' ? '#A591FF' : undefined,
      );
      expect(store.getSnapshot().prefs.presets.harbor).toEqual(latest.presets.harbor);
      store.dispose();
    },
  );

  test('delayed capabilities migration honors first-time upgrade onto Modern, skips after user interaction, and always keeps persisted v2', () => {
    const freshStore = createAppearanceStore();
    expect(freshStore.getSnapshot().storageStatus).toBe('empty');
    expect(freshStore.migrateLegacyModeIfNeeded('dark')).toBe(true);
    expect(freshStore.getSnapshot().prefs.activePreset).toBe('modern');
    expect(freshStore.getSnapshot().prefs.mode).toBe('dark');
    expect(freshStore.getSnapshot().storageStatus).toBe('persisted');
    freshStore.dispose();

    localStorage.clear();
    const racingStore = createAppearanceStore();
    racingStore.setPreset('mono');
    racingStore.setMode('light');
    expect(racingStore.migrateLegacyModeIfNeeded('dark')).toBe(false);
    expect(racingStore.getSnapshot().prefs.activePreset).toBe('mono');
    expect(racingStore.getSnapshot().prefs.mode).toBe('light');
    racingStore.dispose();

    localStorage.clear();
    const failSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    const sessionStore = createAppearanceStore();
    sessionStore.setPreset('coral');
    sessionStore.setMode('light');
    expect(sessionStore.migrateLegacyModeIfNeeded('dark')).toBe(false);
    expect(sessionStore.getSnapshot().prefs.activePreset).toBe('coral');
    expect(sessionStore.getSnapshot().prefs.mode).toBe('light');
    sessionStore.dispose();
    failSpy.mockRestore();

    const saved = createDefaultAppearancePreferences();
    saved.activePreset = 'slate';
    saved.mode = 'light';
    saved.presetSource = 'explicit';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(saved));
    const persistedStore = createAppearanceStore();
    expect(persistedStore.getSnapshot().storageStatus).toBe('persisted');
    expect(persistedStore.migrateLegacyModeIfNeeded('dark')).toBe(false);
    expect(persistedStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(persistedStore.getSnapshot().prefs.mode).toBe('light');
    persistedStore.dispose();
  });

  test('all 5 preset cards are native <button> elements with accessible names and locked engineering color strip', () => {
    const view = render(React.createElement(AppearancePanel));
    const grid = view.getByTestId('appearance-preset-grid');
    const buttons = within(grid).getAllByRole('button');
    expect(buttons).toHaveLength(5);
    for (const btn of buttons) {
      expect(btn.tagName).toBe('BUTTON');
      expect(btn.getAttribute('type')).toBe('button');
      expect(btn.tabIndex).toBe(0);
    }
    expect(view.getByTestId('appearance-locked-eng').textContent).toContain(
      translate('shell.settings.lockedEngLabel'),
    );

    // Clean removal of inline custom CSS vars when switching back to preset without overrides
    const prefs = createDefaultAppearancePreferences();
    prefs.mode = 'dark';
    prefs.presets.modern.dark.accent = '#2563EB';
    applyAppearanceToDocument(prefs, true);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#2563eb');
    expect(document.documentElement.style.getPropertyValue('--accent-fg')).not.toBe('');
    expect(document.documentElement.style.getPropertyValue('--link-fg')).not.toBe('');
    expect(document.documentElement.style.getPropertyValue('--link-fg-hover')).not.toBe('');
    expect(document.documentElement.style.getPropertyValue('--input-focus-border')).not.toBe('');

    // P2-6: Legacy light custom canvas derives --button-secondary === custom canvas and cleans up on switch/clear
    prefs.activePreset = 'harbor';
    prefs.mode = 'light';
    prefs.presets.harbor.light = { canvas: '#F5F7FA', accent: '#6234A6' };
    const harborLightPal = applyAppearanceToDocument(prefs, false);
    expect(harborLightPal.buttonSecondary).toBe('#F5F7FA');
    expect(harborLightPal.linkFg).toBe('#164CA9');
    expect(harborLightPal.linkFgHover).toBe(harborLightPal.primaryHover);
    expect(harborLightPal.inputFocusBorder).toBe('#6234A6');
    expect(document.documentElement.style.getPropertyValue('--button-secondary')).toBe('#f5f7fa');
    expect(document.documentElement.style.getPropertyValue('--link-fg')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--link-fg-hover')).toBe(
      harborLightPal.primaryHover.toLowerCase(),
    );
    expect(document.documentElement.style.getPropertyValue('--input-focus-border')).toBe('#6234a6');

    // Pure legacy Harbor dark preserves original link, link hover, input focus border, and secondary button
    prefs.mode = 'dark';
    prefs.presets.harbor.dark = {};
    const harborDarkPure = applyAppearanceToDocument(prefs, true);
    expect(harborDarkPure.linkFg).toBe('#8CB6FF');
    expect(harborDarkPure.linkFgHover).toBe('#F7CC84');
    expect(harborDarkPure.inputFocusBorder).toBe('#F6C879');
    expect(harborDarkPure.buttonSecondary).toBe('#2C3545');
    for (const prop of CUSTOM_OVERRIDE_CSS_VARS) {
      expect(document.documentElement.style.getPropertyValue(prop), prop).toBe('');
    }
  });
});
