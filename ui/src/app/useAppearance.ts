import { useSyncExternalStore } from 'react';
import type { Appearance } from '../ipc/types';
import {
  APPEARANCE_STORAGE_KEY,
  LEGACY_APPEARANCE_STORAGE_KEY,
  applyAppearanceToDocument,
  cloneAppearancePreferences,
  createDefaultAppearancePreferences,
  isValidHexColor,
  loadAppearancePreferences,
  migrateLegacyAppearanceMode,
  normalizeHex,
  querySystemDark,
  resolveThemeMode,
  resolveThemePalette,
  saveAppearancePreferences,
  type AppearancePreferences,
  type AppearanceStorageStatus,
  type ResolvedThemeMode,
  type ResolvedThemePalette,
  type ThemeJsonV1,
  type ThemeMode,
  type ThemePresetId,
} from './theme';

export type AppearanceSnapshot = {
  readonly prefs: AppearancePreferences;
  readonly hasPersisted: boolean;
  readonly storageStatus: AppearanceStorageStatus;
  readonly storageAvailable: boolean;
  readonly defaultThemeUpdatedNotice: boolean;
  readonly systemDark: boolean;
  readonly resolvedMode: ResolvedThemeMode;
  readonly palette: ResolvedThemePalette;
  readonly undoResetSnapshot: AppearancePreferences | null;
};

export type CustomAccentApplyResult =
  | { ok: true; appliedHex: string; adjusted: boolean }
  | { ok: false; reason: 'invalid-hex' | 'unresolvable' };

export type AppearanceStore = {
  getSnapshot(): AppearanceSnapshot;
  subscribe(listener: () => void): () => void;
  setMode(mode: ThemeMode): void;
  setPreset(preset: ThemePresetId): void;
  switchBackToHarbor(): void;
  dismissDefaultThemeNotice(): void;
  setCustomAccent(hex: string): CustomAccentApplyResult;
  clearCustomAccent(): void;
  applyImportedTheme(doc: ThemeJsonV1): void;
  resetToDefaults(): void;
  undoReset(): boolean;
  migrateLegacyModeIfNeeded(legacyAppearance: Appearance | undefined): boolean;
  syncFromStorageIfChanged(): void;
  refreshFromStorage(): void;
  dispose(): void;
};

function readRawStoragePair(): {
  readable: boolean;
  rawV2: string | null;
  rawV1: string | null;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { readable: false, rawV2: null, rawV1: null };
    }
    const rawV2 = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    const rawV1 = window.localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY);
    return { readable: true, rawV2, rawV1 };
  } catch {
    return { readable: false, rawV2: null, rawV1: null };
  }
}

export function createAppearanceStore(): AppearanceStore {
  const listeners = new Set<() => void>();
  let systemDark = querySystemDark();
  let prefs = createDefaultAppearancePreferences();
  let hasPersisted = false;
  let storageStatus: AppearanceStorageStatus = 'empty';
  let storageAvailable = true;
  let defaultThemeUpdatedNotice = false;
  let userModified = false;
  let undoResetSnapshot: AppearancePreferences | null = null;
  let lastRawV2: string | null = null;
  let lastRawV1: string | null = null;
  let palette = applyAppearanceToDocument(prefs, systemDark);

  function loadAndHydrateFromStorage() {
    const rawPair = readRawStoragePair();
    const loaded = loadAppearancePreferences();
    prefs = loaded.prefs;
    hasPersisted = loaded.hasPersisted;
    storageStatus = loaded.status;
    storageAvailable = loaded.status !== 'unreadable';
    defaultThemeUpdatedNotice = loaded.migratedFromLegacyHarbor;
    userModified = false;
    undoResetSnapshot = null;

    if (loaded.needsPersistMigration) {
      const saved = saveAppearancePreferences(prefs);
      storageAvailable = saved;
      if (saved) {
        hasPersisted = true;
        storageStatus = 'persisted';
      } else {
        hasPersisted = false;
        storageStatus = 'unreadable';
      }
    }

    const postPair = readRawStoragePair();
    lastRawV2 = postPair.readable ? postPair.rawV2 : rawPair.rawV2;
    lastRawV1 = postPair.readable ? postPair.rawV1 : rawPair.rawV1;
    palette = applyAppearanceToDocument(prefs, systemDark);
  }

  loadAndHydrateFromStorage();
  let snapshot: AppearanceSnapshot = buildSnapshot();

  let mediaQuery: MediaQueryList | null = null;
  let handleMediaChange: ((event: MediaQueryListEvent) => void) | null = null;

  function buildSnapshot(): AppearanceSnapshot {
    return {
      prefs,
      hasPersisted,
      storageStatus,
      storageAvailable,
      defaultThemeUpdatedNotice,
      systemDark,
      resolvedMode: resolveThemeMode(prefs.mode, systemDark),
      palette,
      undoResetSnapshot,
    };
  }

  function emit() {
    snapshot = buildSnapshot();
    for (const listener of listeners) listener();
  }

  function commit(
    nextPrefs: AppearancePreferences,
    options: {
      persist?: boolean;
      nextUndo?: AppearancePreferences | null;
      markUserModified?: boolean;
      clearMigrationNotice?: boolean;
    } = {},
  ) {
    prefs = nextPrefs;
    if (options.markUserModified !== false) {
      userModified = true;
    }
    if (options.clearMigrationNotice) {
      defaultThemeUpdatedNotice = false;
    }
    if (options.nextUndo !== undefined) {
      undoResetSnapshot = options.nextUndo;
    } else {
      undoResetSnapshot = null;
    }
    palette = applyAppearanceToDocument(prefs, systemDark);
    if (options.persist !== false) {
      const saved = saveAppearancePreferences(prefs);
      storageAvailable = saved;
      if (saved) {
        hasPersisted = true;
        storageStatus = 'persisted';
        lastRawV2 = JSON.stringify(prefs);
      } else {
        storageStatus = 'unreadable';
      }
    }
    emit();
  }

  function attachSystemMediaListener() {
    if (mediaQuery || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof mq.addEventListener !== 'function') return;
    mediaQuery = mq;
    handleMediaChange = (event: MediaQueryListEvent) => {
      systemDark = Boolean(event.matches);
      if (prefs.mode === 'system') {
        palette = applyAppearanceToDocument(prefs, systemDark);
      }
      emit();
    };
    mq.addEventListener('change', handleMediaChange);
  }

  function detachSystemMediaListener() {
    if (mediaQuery && handleMediaChange && typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', handleMediaChange);
    }
    mediaQuery = null;
    handleMediaChange = null;
  }

  return {
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener) {
      if (listeners.size === 0) attachSystemMediaListener();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) detachSystemMediaListener();
      };
    },
    setMode(mode) {
      const next = cloneAppearancePreferences(prefs);
      next.mode = mode;
      // Changing light/dark/system never alters presetSource.
      commit(next);
    },
    setPreset(preset) {
      const next = cloneAppearancePreferences(prefs);
      next.activePreset = preset;
      next.presetSource = 'explicit';
      commit(next, { clearMigrationNotice: true });
    },
    switchBackToHarbor() {
      const next = cloneAppearancePreferences(prefs);
      next.activePreset = 'harbor';
      next.presetSource = 'explicit';
      commit(next, { clearMigrationNotice: true });
    },
    dismissDefaultThemeNotice() {
      if (!defaultThemeUpdatedNotice) return;
      defaultThemeUpdatedNotice = false;
      emit();
    },
    setCustomAccent(hex) {
      if (!isValidHexColor(hex)) {
        return { ok: false, reason: 'invalid-hex' };
      }
      const resolvedMode = resolveThemeMode(prefs.mode, systemDark);
      const currentOverrides = prefs.presets[prefs.activePreset][resolvedMode];
      const requested = normalizeHex(hex);
      const resolved = resolveThemePalette(
        prefs.activePreset,
        resolvedMode,
        { ...currentOverrides, accent: requested },
        { autoAdjustAccent: true },
      );
      if (!resolved.ok) {
        return { ok: false, reason: 'unresolvable' };
      }
      const next = cloneAppearancePreferences(prefs);
      next.presetSource = 'explicit';
      next.presets[next.activePreset][resolvedMode] = {
        ...next.presets[next.activePreset][resolvedMode],
        accent: resolved.palette.primary,
      };
      commit(next, { clearMigrationNotice: true });
      return {
        ok: true,
        appliedHex: resolved.palette.primary,
        adjusted: resolved.palette.adjustedAccent,
      };
    },
    clearCustomAccent() {
      const resolvedMode = resolveThemeMode(prefs.mode, systemDark);
      const next = cloneAppearancePreferences(prefs);
      const modeOverrides = { ...next.presets[next.activePreset][resolvedMode] };
      delete modeOverrides.accent;
      // Ensure clearing accent never leaves an incompatible custom canvas behind.
      if (
        modeOverrides.canvas &&
        !resolveThemePalette(next.activePreset, resolvedMode, modeOverrides, {
          autoAdjustAccent: false,
        }).ok
      ) {
        delete modeOverrides.canvas;
      }
      next.presets[next.activePreset][resolvedMode] = modeOverrides;
      commit(next);
    },
    applyImportedTheme(doc) {
      const next = cloneAppearancePreferences(prefs);
      next.activePreset = doc.base;
      next.presetSource = 'explicit';
      next.presets[doc.base] = {
        dark: { ...doc.dark },
        light: { ...doc.light },
      };
      commit(next, { clearMigrationNotice: true });
    },
    resetToDefaults() {
      const previous = cloneAppearancePreferences(prefs);
      const defaults = createDefaultAppearancePreferences();
      commit(defaults, { nextUndo: previous, clearMigrationNotice: true });
    },
    undoReset() {
      if (!undoResetSnapshot) return false;
      const restore = cloneAppearancePreferences(undoResetSnapshot);
      commit(restore, { nextUndo: null });
      return true;
    },
    migrateLegacyModeIfNeeded(legacyAppearance) {
      if (userModified || storageStatus !== 'empty') return false;
      const migrated = migrateLegacyAppearanceMode(prefs, storageStatus, legacyAppearance);
      if (!migrated.migrated) return false;
      commit(migrated.prefs, {
        persist: true,
        nextUndo: undoResetSnapshot,
        markUserModified: false,
      });
      return true;
    },
    syncFromStorageIfChanged() {
      const pair = readRawStoragePair();
      if (!pair.readable) {
        if (storageAvailable || storageStatus !== 'unreadable') {
          storageAvailable = false;
          storageStatus = 'unreadable';
          emit();
        }
        return;
      }

      const currentSystemDark = querySystemDark();
      const storageChanged = pair.rawV2 !== lastRawV2 || pair.rawV1 !== lastRawV1;

      if (!storageChanged) {
        if (currentSystemDark !== systemDark) {
          systemDark = currentSystemDark;
          palette = applyAppearanceToDocument(prefs, systemDark);
          emit();
        } else {
          palette = applyAppearanceToDocument(prefs, systemDark);
        }
        return;
      }

      systemDark = currentSystemDark;
      loadAndHydrateFromStorage();
      emit();
    },
    refreshFromStorage() {
      systemDark = querySystemDark();
      loadAndHydrateFromStorage();
      emit();
    },
    dispose() {
      detachSystemMediaListener();
      listeners.clear();
    },
  };
}

export const appearanceStore = createAppearanceStore();

export function useAppearance() {
  const state = useSyncExternalStore(
    appearanceStore.subscribe,
    appearanceStore.getSnapshot,
    appearanceStore.getSnapshot,
  );
  return {
    ...state,
    setMode: appearanceStore.setMode,
    setPreset: appearanceStore.setPreset,
    switchBackToHarbor: appearanceStore.switchBackToHarbor,
    dismissDefaultThemeNotice: appearanceStore.dismissDefaultThemeNotice,
    setCustomAccent: appearanceStore.setCustomAccent,
    clearCustomAccent: appearanceStore.clearCustomAccent,
    applyImportedTheme: appearanceStore.applyImportedTheme,
    resetToDefaults: appearanceStore.resetToDefaults,
    undoReset: appearanceStore.undoReset,
    migrateLegacyModeIfNeeded: appearanceStore.migrateLegacyModeIfNeeded,
  };
}

function selectResolvedMode(): ResolvedThemeMode {
  return appearanceStore.getSnapshot().resolvedMode;
}

export function useResolvedThemeMode(): ResolvedThemeMode {
  return useSyncExternalStore(appearanceStore.subscribe, selectResolvedMode, selectResolvedMode);
}

function selectDefaultThemeUpdatedNotice(): boolean {
  return appearanceStore.getSnapshot().defaultThemeUpdatedNotice;
}

export function useDefaultThemeUpdatedNotice(): boolean {
  return useSyncExternalStore(
    appearanceStore.subscribe,
    selectDefaultThemeUpdatedNotice,
    selectDefaultThemeUpdatedNotice,
  );
}
