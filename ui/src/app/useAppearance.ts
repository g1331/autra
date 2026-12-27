import { useSyncExternalStore } from 'react';
import type { Appearance } from '../ipc/types';
import {
  APPEARANCE_STORAGE_KEY,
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

export function createAppearanceStore(): AppearanceStore {
  const listeners = new Set<() => void>();
  let systemDark = querySystemDark();
  const initial = loadAppearancePreferences();
  let prefs = initial.prefs;
  let hasPersisted = initial.hasPersisted;
  let storageStatus: AppearanceStorageStatus = initial.status;
  let storageAvailable = initial.status !== 'unreadable';
  let userModified = false;
  let undoResetSnapshot: AppearancePreferences | null = null;
  let palette = applyAppearanceToDocument(prefs, systemDark);
  let snapshot: AppearanceSnapshot = buildSnapshot();

  let mediaQuery: MediaQueryList | null = null;
  let handleMediaChange: ((event: MediaQueryListEvent) => void) | null = null;

  function buildSnapshot(): AppearanceSnapshot {
    return {
      prefs,
      hasPersisted,
      storageStatus,
      storageAvailable,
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
    } = {},
  ) {
    prefs = nextPrefs;
    if (options.markUserModified !== false) {
      userModified = true;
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
      commit(next);
    },
    setPreset(preset) {
      const next = cloneAppearancePreferences(prefs);
      next.activePreset = preset;
      commit(next);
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
      next.presets[next.activePreset][resolvedMode] = {
        ...next.presets[next.activePreset][resolvedMode],
        accent: resolved.palette.primary,
      };
      commit(next);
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
      next.presets[doc.base] = {
        dark: { ...doc.dark },
        light: { ...doc.light },
      };
      commit(next);
    },
    resetToDefaults() {
      const previous = cloneAppearancePreferences(prefs);
      const defaults = createDefaultAppearancePreferences();
      commit(defaults, { nextUndo: previous });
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
      try {
        if (typeof window === 'undefined' || !window.localStorage) {
          if (storageAvailable || storageStatus !== 'unreadable') {
            storageAvailable = false;
            storageStatus = 'unreadable';
            emit();
          }
          return;
        }
        const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
        const currentSystemDark = querySystemDark();
        if (raw === null) {
          if ((storageAvailable && hasPersisted) || currentSystemDark !== systemDark) {
            systemDark = currentSystemDark;
            if (storageAvailable && hasPersisted) {
              prefs = createDefaultAppearancePreferences();
              hasPersisted = false;
              storageStatus = 'empty';
              userModified = false;
              undoResetSnapshot = null;
            }
            palette = applyAppearanceToDocument(prefs, systemDark);
            emit();
          } else {
            palette = applyAppearanceToDocument(prefs, systemDark);
          }
          return;
        }
        if (raw !== JSON.stringify(prefs) || currentSystemDark !== systemDark) {
          systemDark = currentSystemDark;
          const loaded = loadAppearancePreferences();
          prefs = loaded.prefs;
          hasPersisted = loaded.hasPersisted;
          storageStatus = loaded.status;
          storageAvailable = loaded.status !== 'unreadable';
          userModified = false;
          undoResetSnapshot = null;
          palette = applyAppearanceToDocument(prefs, systemDark);
          emit();
        } else {
          palette = applyAppearanceToDocument(prefs, systemDark);
        }
      } catch {
        if (storageAvailable || storageStatus !== 'unreadable') {
          storageAvailable = false;
          storageStatus = 'unreadable';
          emit();
        }
      }
    },
    refreshFromStorage() {
      systemDark = querySystemDark();
      const loaded = loadAppearancePreferences();
      prefs = loaded.prefs;
      hasPersisted = loaded.hasPersisted;
      storageStatus = loaded.status;
      storageAvailable = loaded.status !== 'unreadable';
      userModified = false;
      undoResetSnapshot = null;
      palette = applyAppearanceToDocument(prefs, systemDark);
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
