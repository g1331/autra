// @vitest-environment jsdom
import React, { useEffect, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACCENT_SWATCH_PRESETS,
  APPEARANCE_STORAGE_KEY,
  BUILT_IN_THEMES,
  CUSTOM_OVERRIDE_CSS_VARS,
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PRESET,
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

describe('Theme engine, 4 built-in presets, and 624 WCAG AA pairs', () => {
  test('defaults to Harbor + system and verifies all 8 palettes (624 contrast pairs + exact 8%/16% hover/active)', () => {
    expect(DEFAULT_THEME_PRESET).toBe('harbor');
    expect(DEFAULT_THEME_MODE).toBe('system');

    let pairsChecked = 0;
    for (const preset of THEME_PRESET_IDS) {
      for (const mode of ['dark', 'light']) {
        const res = resolveThemePalette(preset, mode, {}, { autoAdjustAccent: false });
        expect(res.ok, `${preset}:${mode}`).toBe(true);
        const p = res.palette;
        const target = mode === 'dark' ? '#FFFFFF' : '#000000';
        expect(p.primaryHover).toBe(mixSrgb(p.primary, target, 0.08));
        expect(p.primaryActive).toBe(mixSrgb(p.primary, target, 0.16));

        // Locked engineering foregrounds match exact spec across all 4 presets.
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
          p.primary,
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
    expect(pairsChecked).toBe(624);
  });

  test('pre-paint init applies persisted preset/mode before React mounts and index.html includes pre-paint bootstrap', () => {
    const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8');
    expect(html).toContain(APPEARANCE_STORAGE_KEY);
    expect(html).toContain('dataset.themePreset');
    expect(html).toContain('harbor');

    const stored = createDefaultAppearancePreferences();
    stored.activePreset = 'slate';
    stored.mode = 'dark';
    stored.presets.slate.dark.accent = '#C5AAFF';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(stored));

    const loaded = initializeAppearanceBeforePaint();
    expect(loaded.activePreset).toBe('slate');
    expect(document.documentElement.dataset.themePreset).toBe('slate');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#c5aaff');
  });

  test('migrates existing explicit light/dark preference to Harbor without clobbering saved v1 preferences', () => {
    const fresh = createDefaultAppearancePreferences();
    const migratedDark = migrateLegacyAppearanceMode(fresh, false, 'dark');
    expect(migratedDark.migrated).toBe(true);
    expect(migratedDark.prefs.activePreset).toBe('harbor');
    expect(migratedDark.prefs.mode).toBe('dark');

    const migratedLight = migrateLegacyAppearanceMode(fresh, false, 'light');
    expect(migratedLight.migrated).toBe(true);
    expect(migratedLight.prefs.activePreset).toBe('harbor');
    expect(migratedLight.prefs.mode).toBe('light');

    const migratedSystem = migrateLegacyAppearanceMode(fresh, false, 'system');
    expect(migratedSystem.migrated).toBe(false);
    expect(migratedSystem.prefs.mode).toBe('system');

    // Once persisted in v1 storage, legacy backend value must never overwrite user preference.
    const alreadySaved = createDefaultAppearancePreferences();
    alreadySaved.activePreset = 'mono';
    alreadySaved.mode = 'light';
    const preserved = migrateLegacyAppearanceMode(alreadySaved, true, 'dark');
    expect(preserved.migrated).toBe(false);
    expect(preserved.prefs.activePreset).toBe('mono');
    expect(preserved.prefs.mode).toBe('light');
  });

  test('corrupt, empty, persisted, and unreadable localStorage states are cleanly distinguished', () => {
    // Empty storage
    expect(loadAppearancePreferences()).toEqual({
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'empty',
    });

    // Corrupt payload falls back safely without marking storage unreadable
    localStorage.setItem(APPEARANCE_STORAGE_KEY, '{"version":1,"activePreset":"unknown"}');
    expect(loadAppearancePreferences()).toEqual({
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'empty',
    });

    localStorage.setItem(APPEARANCE_STORAGE_KEY, 'not-json{');
    expect(loadAppearancePreferences().status).toBe('empty');

    // Valid persisted payload
    const saved = createDefaultAppearancePreferences();
    saved.activePreset = 'mono';
    saved.mode = 'dark';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(saved));
    expect(loadAppearancePreferences()).toEqual({
      prefs: saved,
      hasPersisted: true,
      status: 'persisted',
    });

    // Unreadable storage (getItem throws SecurityError) is flagged unreadable & blocks legacy migration
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    const unreadable = loadAppearancePreferences();
    expect(unreadable).toEqual({
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'unreadable',
    });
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

  test('index.html pre-paint script guards prototype keys and handles throwing localStorage safely', () => {
    const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8');
    const page = new DOMParser().parseFromString(html, 'text/html');
    const bootstrapBody = page.querySelector('head script:not([src])')?.textContent;
    expect(bootstrapBody).toContain('Object.prototype.hasOwnProperty.call(shells');

    // Poisoned prototype key (`constructor` / `toString`) falls back to harbor safely
    for (const poisonedPreset of ['constructor', 'toString', '__proto__']) {
      localStorage.setItem(
        APPEARANCE_STORAGE_KEY,
        JSON.stringify({ version: 1, activePreset: poisonedPreset, mode: 'dark' }),
      );
      clearRootThemeState();
      expect(() => new Function(bootstrapBody)()).not.toThrow();
      expect(document.documentElement.dataset.themePreset).toBe('harbor');
      expect(document.documentElement.dataset.theme).toBe('dark');
    }

    // Throwing localStorage getter still applies Harbor fallback without crashing
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Storage disabled', 'SecurityError');
      },
    });
    clearRootThemeState();
    expect(() => new Function(bootstrapBody)()).not.toThrow();
    expect(document.documentElement.dataset.themePreset).toBe('harbor');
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
      freshI18n.previewLanguage('zh-CN');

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

describe('System media query follow/unfollow, custom accent auto-adjust, and storage fallback', () => {
  test('system mode actively tracks matchMedia changes and manual pick stops following system', () => {
    mockMql = createMockMediaQueryList(false);
    window.matchMedia = vi.fn(() => mockMql);

    const store = createAppearanceStore();
    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    expect(store.getSnapshot().prefs.mode).toBe('system');
    expect(store.getSnapshot().resolvedMode).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    // System switches to dark -> follows immediately
    mockMql.dispatch(true);
    expect(store.getSnapshot().resolvedMode).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    // Manual pick 'light' -> stops following system
    store.setMode('light');
    expect(store.getSnapshot().resolvedMode).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    mockMql.dispatch(false);
    mockMql.dispatch(true);
    expect(store.getSnapshot().resolvedMode).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    // Re-enabling 'system' immediately resumes live tracking (now dark)
    store.setMode('system');
    expect(store.getSnapshot().resolvedMode).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    unsub();
    store.dispose();
  });

  test('custom accent auto-adjusts in 1% sRGB steps, derives ink/selection/focus, and persists independently per preset x mode', () => {
    const store = createAppearanceStore();
    store.setMode('dark');
    store.setPreset('harbor');

    // Extreme black accent in dark mode must auto-adjust toward #FFFFFF until WCAG AA passes
    const darkRes = store.setCustomAccent('#000000');
    expect(darkRes.ok).toBe(true);
    if (!darkRes.ok) throw new Error('expected ok');
    expect(darkRes.adjusted).toBe(true);
    expect(darkRes.appliedHex).not.toBe('#000000');

    const darkSnap = store.getSnapshot();
    const darkPalette = darkSnap.palette;
    expect(darkPalette.contrast.primaryButton).toBeGreaterThanOrEqual(4.5);
    expect(darkPalette.contrast.accentText).toBeGreaterThanOrEqual(4.5);
    expect(darkPalette.contrast.focusRing).toBeGreaterThanOrEqual(3);
    expect(darkPalette.selection).toBe(mixSrgb(darkPalette.canvas, darkPalette.primary, 0.12));
    expect(darkPalette.focus).toBe(mixSrgb(darkPalette.primary, darkPalette.text, 0.42));
    expect(darkPalette.primaryText).toBe(
      contrastRatio(darkPalette.primary, '#10141C') > contrastRatio(darkPalette.primary, '#FFFFFF')
        ? '#10141C'
        : '#FFFFFF',
    );
    // Locked engineering colors remain completely unaffected
    expect(darkPalette.rx).toBe(LOCKED_ENGINEERING_COLORS.dark.rx);
    expect(darkPalette.tx).toBe(LOCKED_ENGINEERING_COLORS.dark.tx);

    // Harbor Light stays untouched (preset default)
    store.setMode('light');
    expect(store.getSnapshot().palette.primary).toBe(BUILT_IN_THEMES.harbor.light.primary);

    // Extreme white accent in light mode auto-adjusts toward #000000 until WCAG AA passes
    const lightRes = store.setCustomAccent('#FFFFFF');
    expect(lightRes.ok).toBe(true);
    if (!lightRes.ok) throw new Error('expected ok');
    expect(lightRes.adjusted).toBe(true);
    expect(store.getSnapshot().palette.contrast.accentText).toBeGreaterThanOrEqual(4.5);

    // Switching to Slate preserves Harbor's dark & light overrides independently
    store.setPreset('slate');
    expect(store.getSnapshot().palette.primary).toBe(BUILT_IN_THEMES.slate.light.primary);
    store.setMode('dark');
    expect(store.getSnapshot().palette.primary).toBe(BUILT_IN_THEMES.slate.dark.primary);

    // Returning to Harbor restores Harbor Dark's saved override
    store.setPreset('harbor');
    expect(store.getSnapshot().palette.primary).toBe(darkRes.appliedHex);

    // Clear custom accent returns only Harbor Dark to built-in primary, keeping Harbor Light override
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

    // 1. Switching preset triggers QuotaExceededError -> live switch works + warning shown
    fireEvent.click(view.getByTestId('appearance-preset-mono'));
    expect(document.documentElement.dataset.themePreset).toBe('mono');
    expect(appearanceStore.getSnapshot().storageAvailable).toBe(false);
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );

    // 2. Auto-adjusting accent keeps BOTH adjusted feedback AND persistent session-only warning
    fireEvent.click(view.getByTestId('appearance-mode-dark'));
    fireEvent.change(view.getByTestId('appearance-hex-input'), { target: { value: '#000000' } });
    expect(view.getByTestId('appearance-feedback').textContent).toContain(
      appearanceStore.getSnapshot().palette.primary,
    );
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );
    expect(view.getByTestId('appearance-panel').textContent).not.toMatch(/已保存|saved/i);

    // 3. Applying Autra-Violet.json keeps BOTH import-applied feedback AND persistent session-only warning
    const violetBytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        base: 'harbor',
        dark: { accent: '#C5AAFF' },
        light: { accent: '#6234A6' },
      }),
    );
    await act(async () => {
      fireEvent.change(view.getByTestId('appearance-import-input'), {
        target: {
          files: [
            {
              name: 'Autra-Violet.json',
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

    // 4. Reset defaults keeps BOTH reset feedback AND persistent session-only warning
    fireEvent.click(view.getByTestId('appearance-reset-defaults'));
    expect(view.getByTestId('appearance-feedback').textContent).toBe(
      translate('shell.settings.themeResetDone'),
    );
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );

    // 5. Undo reset keeps BOTH undo feedback AND persistent session-only warning
    fireEvent.click(view.getByTestId('appearance-undo-reset'));
    expect(view.getByTestId('appearance-feedback').textContent).toBe(
      translate('shell.settings.themeResetUndone'),
    );
    expect(view.getByTestId('appearance-storage-warning').textContent).toBe(
      translate('shell.settings.themeStorageSessionOnly'),
    );

    // 6. Once storage write recovers, next confirmed write clears the session-only warning
    setItemSpy.mockRestore();
    fireEvent.click(view.getByTestId('appearance-preset-slate'));
    expect(appearanceStore.getSnapshot().storageAvailable).toBe(true);
    expect(appearanceStore.getSnapshot().storageStatus).toBe('persisted');
    expect(view.queryByTestId('appearance-storage-warning')).toBeNull();
  });
});

describe('Controlled JSON v1 import/export positive & negative validation', () => {
  test('positive: lossless round-trip export -> import and exact Autra-Violet.json payload', () => {
    const prefs = createDefaultAppearancePreferences();
    prefs.activePreset = 'harbor';
    prefs.mode = 'dark';
    prefs.presets.harbor.dark = { accent: '#C5AAFF', canvas: '#242B39' };
    prefs.presets.harbor.light = { accent: '#6234A6' };
    // Unrelated preset overrides must not leak into Harbor export
    prefs.presets.slate.dark = { accent: '#F6C879' };

    const exported = exportThemeJsonV1(prefs);
    const parsedExport = JSON.parse(exported);
    expect(Object.keys(parsedExport).sort()).toEqual(['base', 'dark', 'light', 'version']);
    expect(parsedExport).toEqual({
      version: 1,
      base: 'harbor',
      dark: { accent: '#C5AAFF', canvas: '#242B39' },
      light: { accent: '#6234A6' },
    });
    expect(new TextEncoder().encode(exported).byteLength).toBeLessThanOrEqual(MAX_THEME_JSON_BYTES);

    const roundTrip = parseAndValidateThemeJsonV1(exported);
    expect(roundTrip.ok).toBe(true);
    if (!roundTrip.ok) throw new Error('expected roundTrip ok');
    expect(roundTrip.doc).toEqual(parsedExport);

    // Exact Autra-Violet.json schema (lowercase & mixed-case hex accepted, normalized uppercase)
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
  });

  test('negative: strictly rejects oversize, invalid UTF-8/JSON, prototype pollution, extra keys, engineering overrides, expressions, and low-contrast pairs without silent auto-fix', () => {
    // 1. > 4096 bytes
    const huge = `{"version":1,"base":"harbor","dark":{},"light":{}}${' '.repeat(4100)}`;
    expect(parseAndValidateThemeJsonV1(huge)).toEqual({ ok: false, code: 'too-large' });

    // 2. Invalid UTF-8 bytes
    expect(parseAndValidateThemeJsonBytes(new Uint8Array([0xff, 0xfe, 0x00]))).toEqual({
      ok: false,
      code: 'invalid-utf8',
    });

    // 3. Invalid JSON
    expect(parseAndValidateThemeJsonV1('{broken')).toEqual({ ok: false, code: 'invalid-json' });

    // 4. Prototype-pollution keys in root and nested dark/light objects
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"harbor","dark":{},"light":{},"__proto__":{"polluted":true}}',
      ),
    ).toEqual({ ok: false, code: 'invalid-root' });
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"harbor","dark":{"__proto__":{"polluted":true}},"light":{}}',
      ),
    ).toEqual({ ok: false, code: 'invalid-mode-object' });
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"harbor","dark":{"constructor":"#FFFFFF"},"light":{}}',
      ),
    ).toEqual({ ok: false, code: 'invalid-mode-object' });

    // 5. Missing required root key or extra root key
    expect(parseAndValidateThemeJsonV1('{"version":1,"base":"harbor","dark":{}}')).toEqual({
      ok: false,
      code: 'invalid-root',
    });
    expect(
      parseAndValidateThemeJsonV1(
        '{"version":1,"base":"harbor","dark":{},"light":{},"layout":"compact"}',
      ),
    ).toEqual({ ok: false, code: 'invalid-root' });

    // 6. Invalid version or unknown base
    expect(
      parseAndValidateThemeJsonV1('{"version":2,"base":"harbor","dark":{},"light":{}}'),
    ).toEqual({ ok: false, code: 'invalid-version-or-base' });
    expect(
      parseAndValidateThemeJsonV1('{"version":"1","base":"harbor","dark":{},"light":{}}'),
    ).toEqual({ ok: false, code: 'invalid-version-or-base' });
    expect(
      parseAndValidateThemeJsonV1('{"version":1,"base":"ocean","dark":{},"light":{}}'),
    ).toEqual({ ok: false, code: 'invalid-version-or-base' });

    // 7. Engineering color or layout overrides inside dark/light
    for (const forbiddenKey of ['rx', 'tx', 'error', 'warning', 'success', 'font', 'radius']) {
      expect(
        parseAndValidateThemeJsonV1(
          JSON.stringify({
            version: 1,
            base: 'harbor',
            dark: { [forbiddenKey]: '#00FF00' },
            light: {},
          }),
        ),
        forbiddenKey,
      ).toEqual({ ok: false, code: 'invalid-override-key' });
    }

    // 8. Alpha hex, 3-digit hex, CSS expressions, URLs, scripts
    for (const badColor of [
      '#F6C87980',
      '#F6C',
      'rgb(246, 200, 121)',
      'color-mix(in srgb, red 50%, blue)',
      'url(https://example.invalid/x.svg)',
      'javascript:alert(1)',
      'var(--text)',
    ]) {
      expect(
        parseAndValidateThemeJsonV1(
          JSON.stringify({
            version: 1,
            base: 'harbor',
            dark: { accent: badColor },
            light: {},
          }),
        ),
        badColor,
      ).toEqual({ ok: false, code: 'invalid-hex' });
    }

    // 9. Low-contrast dark accent (canvas-matched or pure black) rejected strictly (never auto-fixed!)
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
          dark: { accent: '#000000' },
          light: {},
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-dark' });

    // 10. Low-contrast light canvas (black canvas in light mode) or white accent rejected strictly
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'harbor',
          dark: {},
          light: { canvas: '#000000' },
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-light' });
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'harbor',
          dark: {},
          light: { accent: '#FFFFFF' },
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-light' });

    // 11. Custom canvas values that pass base text checks yet break derived engineering badge fills (< 4.5:1)
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'harbor',
          dark: { canvas: '#414141' },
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
    expect(
      parseAndValidateThemeJsonV1(
        JSON.stringify({
          version: 1,
          base: 'harbor',
          dark: {},
          light: { canvas: '#DADADA' },
        }),
      ),
    ).toEqual({ ok: false, code: 'low-contrast-light' });
  });
});

describe('AppearancePanel UI interactions, two-step import, undo reset, and zero-remount live switching', () => {
  test('renders 4 preset cards, 7 swatch dots, live contrast metrics, full-length invalid hex guard, reset + undo reset', () => {
    const view = render(React.createElement(AppearancePanel));

    // Defaults: Harbor + system
    expect(view.getByTestId('appearance-preset-harbor').getAttribute('aria-pressed')).toBe('true');
    expect(view.getByTestId('appearance-mode-system').getAttribute('aria-pressed')).toBe('true');
    expect(ACCENT_SWATCH_PRESETS).toHaveLength(7);
    for (const swatch of ACCENT_SWATCH_PRESETS) {
      expect(view.getByTestId(`appearance-swatch-${swatch.id}`)).toBeTruthy();
    }

    // Switch mode to dark and preset to coral
    fireEvent.click(view.getByTestId('appearance-mode-dark'));
    expect(document.documentElement.dataset.theme).toBe('dark');

    fireEvent.click(view.getByTestId('appearance-preset-coral'));
    expect(document.documentElement.dataset.themePreset).toBe('coral');
    expect(view.getByTestId('appearance-preset-coral').getAttribute('aria-pressed')).toBe('true');

    // HEX input must NOT silently truncate pasted 8-digit / trailing-char values via maxLength
    const hexInput = view.getByTestId('appearance-hex-input');
    expect(hexInput.getAttribute('maxlength')).toBeNull();

    // Invalid hex inputs (short, 8-digit alpha, trailing garbage) preserve previous color & localStorage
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

    // Valid dark accent #000000 auto-adjusts and surfaces real adjusted HEX
    fireEvent.change(hexInput, { target: { value: '#000000' } });
    const adjustedHex = appearanceStore.getSnapshot().palette.primary;
    expect(adjustedHex).not.toBe('#000000');
    expect(view.getByTestId('appearance-feedback').textContent).toContain(adjustedHex);
    expect(view.getByTestId('appearance-accent-reset').disabled).toBe(false);

    // Reset to defaults -> Harbor + system, clears overrides, and exposes Undo reset
    fireEvent.click(view.getByTestId('appearance-reset-defaults'));
    expect(document.documentElement.dataset.themePreset).toBe('harbor');
    expect(appearanceStore.getSnapshot().prefs.mode).toBe('system');
    expect(appearanceStore.getSnapshot().prefs.presets.coral.dark).toEqual({});
    const undoBtn = view.getByTestId('appearance-undo-reset');
    expect(undoBtn).toBeTruthy();

    // Undo reset restores coral + dark + adjusted custom accent snapshot
    fireEvent.click(undoBtn);
    expect(document.documentElement.dataset.themePreset).toBe('coral');
    expect(appearanceStore.getSnapshot().prefs.mode).toBe('dark');
    expect(appearanceStore.getSnapshot().palette.primary).toBe(adjustedHex);
    expect(view.queryByTestId('appearance-undo-reset')).toBeNull();
  });

  test('catches file.arrayBuffer() rejection cleanly and reports honest export download request copy', async () => {
    const view = render(React.createElement(AppearancePanel));
    const fileInput = view.getByTestId('appearance-import-input');

    // First stage a valid preview so we can verify rejection clears stale preview & feedback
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

    // Now simulate unreadable file (arrayBuffer rejects)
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
    expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('harbor');

    // Export button reports download request honestly in both zh-CN and en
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

  test('two-step JSON import preview preserves system mode & other presets, and cancel leaves theme untouched', async () => {
    // Seed Slate with a custom accent and set mode = system
    appearanceStore.setMode('dark');
    appearanceStore.setPreset('slate');
    const slateCustom = appearanceStore.setCustomAccent('#C5AAFF');
    expect(slateCustom.ok).toBe(true);
    appearanceStore.setMode('system');

    const view = render(React.createElement(AppearancePanel));
    const fileInput = view.getByTestId('appearance-import-input');

    // Step 1: upload valid Autra-Violet.json -> preview shown, active preset NOT changed yet!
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
    // Still on Slate before clicking Apply!
    expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');

    // Cancel leaves theme untouched
    fireEvent.click(view.getByTestId('appearance-cancel-import'));
    expect(view.queryByTestId('appearance-import-preview')).toBeNull();
    expect(appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');

    // Upload again and click Apply import -> switches Harbor overrides while keeping mode='system' and Slate override
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [violetFile] } });
    });
    await waitFor(() => expect(view.getByTestId('appearance-apply-import')).toBeTruthy());
    fireEvent.click(view.getByTestId('appearance-apply-import'));

    const afterApply = appearanceStore.getSnapshot().prefs;
    expect(afterApply.activePreset).toBe('harbor');
    expect(afterApply.mode).toBe('system');
    expect(afterApply.presets.harbor.dark.accent).toBe('#C5AAFF');
    expect(afterApply.presets.harbor.light.accent).toBe('#6234A6');
    expect(afterApply.presets.slate.dark.accent).toBe('#C5AAFF');
  });

  test('zero-remount live switching preserves non-default selection, dirty=true, undo stack, scroll position, byte cursor, and keyboard focus', () => {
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

    // Live theme/preset/accent switches via store & media query keep exact keyboard focus & workbench state
    act(() => {
      appearanceStore.setMode('dark');
      appearanceStore.setPreset('slate');
      appearanceStore.setCustomAccent('#C5AAFF');
      appearanceStore.setPreset('mono');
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

    // Interactive clicks in AppearancePanel also never remount or reset dirty/selection/undo state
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

  test('SettingsPage footer uses Close for instant appearance, never writes back legacy light mode on Cancel/Esc/language save, and configureAppearance reads live store mode', async () => {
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
    freshI18n.previewLanguage('zh-CN');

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
    // Legacy light preference migrated cleanly onto Harbor
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('light');

    act(() => current.setSettingsOpen(true));
    const dialog = await waitFor(() => view.getByRole('dialog'));

    // Default Appearance tab footer has Close ONLY (no Save appearance button!)
    expect(
      within(dialog).getByRole('button', { name: freshI18n.translate('action.close') }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole('button', { name: freshI18n.translate('action.saveAppearance') }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole('button', { name: freshI18n.translate('action.saveLanguage') }),
    ).toBeNull();

    // Switch to Slate + Dark -> applied immediately; footer STILL shows Close only
    fireEvent.click(within(dialog).getByTestId('appearance-preset-slate'));
    fireEvent.click(within(dialog).getByTestId('appearance-mode-dark'));
    expect(document.documentElement.dataset.themePreset).toBe('slate');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(
      within(dialog).getByRole('button', { name: freshI18n.translate('action.close') }),
    ).toBeTruthy();

    // Close via Close button -> reopen -> STILL Slate + Dark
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

    // Dismiss via Escape -> reopen -> STILL Slate + Dark
    fireEvent.keyDown(reopened, { key: 'Escape' });
    expect(current.settingsOpen).toBe(false);
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('dark');

    // Reopen, edit Language -> footer switches to Cancel + Save language (never Save appearance!)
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

    // Clicking Cancel reverts only Language, keeping Slate + Dark intact
    fireEvent.click(
      within(reopenedForLang).getByRole('button', { name: freshI18n.translate('action.cancel') }),
    );
    expect(current.languageDraft).toBe('zh-CN');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(freshAppearance.appearanceStore.getSnapshot().prefs.mode).toBe('dark');

    // Reopen, edit Language to 'en', click Save language -> ONLY configure_language called, NEVER configure_appearance!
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

    // If native backend sync configureAppearance() is invoked directly, it reads live store mode ('dark'), never stale 'light'
    await act(async () => {
      await current.configureAppearance();
    });
    expect(tauriMock.invoke).toHaveBeenCalledWith('configure_appearance', {
      fingerprint: 'legacy-fp',
      appearance: 'dark',
    });
  });

  test('delayed capabilities migration honors first-time upgrade, skips after user interaction, and always keeps persisted v1', () => {
    // Case 1: Empty storage + no prior user edit -> delayed capabilities migrates cleanly to Harbor + dark
    const freshStore = createAppearanceStore();
    expect(freshStore.getSnapshot().storageStatus).toBe('empty');
    expect(freshStore.migrateLegacyModeIfNeeded('dark')).toBe(true);
    expect(freshStore.getSnapshot().prefs.activePreset).toBe('harbor');
    expect(freshStore.getSnapshot().prefs.mode).toBe('dark');
    expect(freshStore.getSnapshot().storageStatus).toBe('persisted');
    freshStore.dispose();

    // Case 2: Empty storage + user acts BEFORE delayed capabilities arrives -> user choice is NOT overwritten
    localStorage.clear();
    const racingStore = createAppearanceStore();
    racingStore.setPreset('mono');
    racingStore.setMode('light');
    expect(racingStore.migrateLegacyModeIfNeeded('dark')).toBe(false);
    expect(racingStore.getSnapshot().prefs.activePreset).toBe('mono');
    expect(racingStore.getSnapshot().prefs.mode).toBe('light');
    racingStore.dispose();

    // Case 3: Empty storage + user acts while setItem fails -> delayed capabilities STILL does NOT overwrite user choice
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

    // Case 4: Existing persisted v1 always wins over delayed backend legacy preference
    const saved = createDefaultAppearancePreferences();
    saved.activePreset = 'slate';
    saved.mode = 'light';
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(saved));
    const persistedStore = createAppearanceStore();
    expect(persistedStore.getSnapshot().storageStatus).toBe('persisted');
    expect(persistedStore.migrateLegacyModeIfNeeded('dark')).toBe(false);
    expect(persistedStore.getSnapshot().prefs.activePreset).toBe('slate');
    expect(persistedStore.getSnapshot().prefs.mode).toBe('light');
    persistedStore.dispose();
  });

  test('all 4 preset cards are native <button> elements with accessible names and locked engineering color strip', () => {
    const view = render(React.createElement(AppearancePanel));
    const grid = view.getByTestId('appearance-preset-grid');
    const buttons = within(grid).getAllByRole('button');
    expect(buttons).toHaveLength(4);
    for (const btn of buttons) {
      expect(btn.tagName).toBe('BUTTON');
      expect(btn.getAttribute('type')).toBe('button');
      expect(btn.tabIndex).toBe(0);
    }
    expect(view.getByTestId('appearance-locked-eng').textContent).toContain(
      translate('shell.settings.lockedEngLabel'),
    );

    // Verify clean removal of inline custom CSS vars when switching back to preset without overrides
    const prefs = createDefaultAppearancePreferences();
    prefs.mode = 'dark';
    prefs.presets.harbor.dark.accent = '#C5AAFF';
    applyAppearanceToDocument(prefs, true);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#c5aaff');

    prefs.presets.harbor.dark = {};
    applyAppearanceToDocument(prefs, true);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('');
  });
});
