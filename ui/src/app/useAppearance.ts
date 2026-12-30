import { useSyncExternalStore } from 'react';
import type { Appearance } from '../ipc/types';
import {
  APPEARANCE_STORAGE_KEY,
  LEGACY_APPEARANCE_STORAGE_KEY,
  applyAppearanceToDocument,
  cloneAppearancePreferences,
  createDefaultAppearancePreferences,
  inspectAppearanceStorageForWrite,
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
  readonly switchBackWriteFailed: boolean;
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
  switchBackToHarbor(): boolean;
  retrySaveAppearance(): boolean;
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
  let switchBackWriteFailed = false;
  let userModified = false;
  let undoResetSnapshot: AppearancePreferences | null = null;
  let lastRawV2: string | null = null;
  let lastRawV1: string | null = null;
  let palette = applyAppearanceToDocument(prefs, systemDark);

  function loadAndHydrateFromStorage() {
    let rawPair = readRawStoragePair();
    let loaded = loadAppearancePreferences();
    let migrate = loaded.needsPersistMigration;
    if (migrate) {
      // Do not publish a stale v1 migration over a concurrent write.
      const latest = readRawStoragePair();
      if (!latest.readable || latest.rawV2 !== null || latest.rawV1 !== rawPair.rawV1) {
        rawPair = latest;
        loaded = loadAppearancePreferences();
        migrate = false;
      }
    }
    prefs = loaded.prefs;
    hasPersisted = loaded.hasPersisted;
    storageStatus = loaded.status;
    storageAvailable = loaded.status === 'persisted' || loaded.status === 'empty';
    defaultThemeUpdatedNotice = loaded.migratedFromLegacyHarbor;
    switchBackWriteFailed = false;
    userModified = false;
    undoResetSnapshot = null;

    if (migrate) {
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

    lastRawV2 = migrate && hasPersisted ? JSON.stringify(prefs) : rawPair.rawV2;
    lastRawV1 = rawPair.rawV1;
    palette = applyAppearanceToDocument(prefs, systemDark);
  }

  loadAndHydrateFromStorage();
  let snapshot: AppearanceSnapshot = buildSnapshot();

  let mediaQuery: MediaQueryList | null = null;
  let handleMediaChange: ((event: MediaQueryListEvent) => void) | null = null;
  let handleStorageEvent: ((event: StorageEvent) => void) | null = null;

  function buildSnapshot(): AppearanceSnapshot {
    return {
      prefs,
      hasPersisted,
      storageStatus,
      storageAvailable,
      defaultThemeUpdatedNotice,
      switchBackWriteFailed,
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

  /**
   * Returns the latest valid stored `v2` record as mutation base when another window
   * has persisted newer appearance preferences, so a single-field edit here (e.g. mode)
   * never clobbers another window's newly saved overrides.
   */
  function basePrefsForMutation(): AppearancePreferences {
    const check = inspectAppearanceStorageForWrite();
    if (check.latestValidV2 && check.rawV2 !== lastRawV2) {
      return cloneAppearancePreferences(check.latestValidV2);
    }
    return cloneAppearancePreferences(prefs);
  }

  function commit(
    nextPrefs: AppearancePreferences,
    options: {
      persist?: boolean;
      allowOverwriteCorrupt?: boolean;
      nextUndo?: AppearancePreferences | null;
      markUserModified?: boolean;
      clearMigrationNotice?: boolean;
      trackSwitchBackFailure?: boolean;
    } = {},
  ): boolean {
    prefs = nextPrefs;
    if (options.markUserModified !== false) {
      userModified = true;
    }
    if (options.clearMigrationNotice) {
      defaultThemeUpdatedNotice = false;
      if (!options.trackSwitchBackFailure) {
        switchBackWriteFailed = false;
      }
    }
    if (options.nextUndo !== undefined) {
      undoResetSnapshot = options.nextUndo;
    } else {
      undoResetSnapshot = null;
    }
    palette = applyAppearanceToDocument(prefs, systemDark);

    let saved = true;
    if (options.persist !== false) {
      const check = inspectAppearanceStorageForWrite();
      if (!check.allowed && !options.allowOverwriteCorrupt) {
        // Protect corrupt / future-version / unreadable raw bytes from silent overwrite.
        saved = false;
        storageAvailable = false;
        storageStatus = check.status;
        if (check.status === 'corrupt') {
          hasPersisted = false;
          lastRawV2 = check.rawV2;
          lastRawV1 = check.rawV1;
        }
      } else {
        saved = saveAppearancePreferences(prefs);
        storageAvailable = saved;
        if (saved) {
          hasPersisted = true;
          storageStatus = 'persisted';
          lastRawV2 = JSON.stringify(prefs);
        } else {
          storageStatus = check.status === 'corrupt' ? 'corrupt' : 'unreadable';
        }
      }
    }

    if (options.trackSwitchBackFailure) {
      switchBackWriteFailed = !saved;
    } else if (saved && options.persist !== false) {
      switchBackWriteFailed = false;
    }

    emit();
    return saved;
  }

  function attachExternalListeners() {
    if (typeof window === 'undefined') return;
    if (!mediaQuery && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (typeof mq.addEventListener === 'function') {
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
    }
    if (!handleStorageEvent && typeof window.addEventListener === 'function') {
      handleStorageEvent = (event: StorageEvent) => {
        if (
          event.key === APPEARANCE_STORAGE_KEY ||
          event.key === null ||
          (event.key === LEGACY_APPEARANCE_STORAGE_KEY && readRawStoragePair().rawV2 === null)
        ) {
          syncFromStorageIfChanged();
        }
      };
      window.addEventListener('storage', handleStorageEvent);
    }
  }

  function detachExternalListeners() {
    if (mediaQuery && handleMediaChange && typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', handleMediaChange);
    }
    mediaQuery = null;
    handleMediaChange = null;
    if (
      handleStorageEvent &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('storage', handleStorageEvent);
    }
    handleStorageEvent = null;
  }

  function syncFromStorageIfChanged() {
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
  }

  function switchBackToHarbor() {
    const next = basePrefsForMutation();
    next.activePreset = 'harbor';
    next.presetSource = 'explicit';
    return commit(next, {
      clearMigrationNotice: true,
      trackSwitchBackFailure: true,
    });
  }

  return {
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener) {
      if (listeners.size === 0) attachExternalListeners();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) detachExternalListeners();
      };
    },
    setMode(mode) {
      const next = basePrefsForMutation();
      next.mode = mode;
      // Changing light/dark/system never alters presetSource.
      commit(next);
    },
    setPreset(preset) {
      const next = basePrefsForMutation();
      next.activePreset = preset;
      next.presetSource = 'explicit';
      commit(next, { clearMigrationNotice: true });
    },
    switchBackToHarbor,
    // Replay just the failed switch, preserving intervening edits in another window.
    retrySaveAppearance: switchBackToHarbor,
    dismissDefaultThemeNotice() {
      if (!defaultThemeUpdatedNotice && !switchBackWriteFailed) return;
      defaultThemeUpdatedNotice = false;
      switchBackWriteFailed = false;
      emit();
    },
    setCustomAccent(hex) {
      if (!isValidHexColor(hex)) {
        return { ok: false, reason: 'invalid-hex' };
      }
      const next = basePrefsForMutation();
      const { resolvedMode } = snapshot;
      const preset = prefs.activePreset;
      const currentOverrides = next.presets[preset][resolvedMode];
      const requested = normalizeHex(hex);
      const resolved = resolveThemePalette(
        preset,
        resolvedMode,
        { ...currentOverrides, accent: requested },
        { autoAdjustAccent: true },
      );
      if (!resolved.ok) {
        return { ok: false, reason: 'unresolvable' };
      }
      if (next.activePreset === preset) next.presetSource = 'explicit';
      next.presets[preset][resolvedMode] = {
        ...next.presets[preset][resolvedMode],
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
      const next = basePrefsForMutation();
      const { resolvedMode } = snapshot;
      const preset = prefs.activePreset;
      const modeOverrides = { ...next.presets[preset][resolvedMode] };
      delete modeOverrides.accent;
      // Ensure clearing accent never leaves an incompatible custom canvas behind.
      if (
        modeOverrides.canvas &&
        !resolveThemePalette(preset, resolvedMode, modeOverrides, {
          autoAdjustAccent: false,
        }).ok
      ) {
        delete modeOverrides.canvas;
      }
      next.presets[preset][resolvedMode] = modeOverrides;
      commit(next);
    },
    applyImportedTheme(doc) {
      const next = basePrefsForMutation();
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
      // Explicit Restore Defaults confirms overwriting corrupt / unrecognized storage.
      commit(defaults, {
        nextUndo: previous,
        clearMigrationNotice: true,
        allowOverwriteCorrupt: true,
      });
    },
    undoReset() {
      if (!undoResetSnapshot) return false;
      const restore = cloneAppearancePreferences(undoResetSnapshot);
      commit(restore, { nextUndo: null });
      return true;
    },
    migrateLegacyModeIfNeeded(legacyAppearance) {
      if (userModified || storageStatus !== 'empty') return false;
      // Desktop capabilities may arrive before the other window's storage event.
      if (inspectAppearanceStorageForWrite().status !== 'empty') {
        syncFromStorageIfChanged();
        return false;
      }
      const migrated = migrateLegacyAppearanceMode(prefs, storageStatus, legacyAppearance);
      if (!migrated.migrated) return false;
      return commit(migrated.prefs, {
        persist: true,
        nextUndo: undoResetSnapshot,
        markUserModified: false,
      });
    },
    syncFromStorageIfChanged,
    refreshFromStorage() {
      systemDark = querySystemDark();
      loadAndHydrateFromStorage();
      emit();
    },
    dispose() {
      detachExternalListeners();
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
    retrySaveAppearance: appearanceStore.retrySaveAppearance,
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

function selectSwitchBackWriteFailed(): boolean {
  return appearanceStore.getSnapshot().switchBackWriteFailed;
}

export function useSwitchBackWriteFailed(): boolean {
  return useSyncExternalStore(
    appearanceStore.subscribe,
    selectSwitchBackWriteFailed,
    selectSwitchBackWriteFailed,
  );
}

function selectStorageStatus(): AppearanceStorageStatus {
  return appearanceStore.getSnapshot().storageStatus;
}

export function useAppearanceStorageStatus(): AppearanceStorageStatus {
  return useSyncExternalStore(appearanceStore.subscribe, selectStorageStatus, selectStorageStatus);
}
