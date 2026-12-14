import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';

export const UI_ZOOM_STORAGE_KEY = 'autra.shell.uiZoom';

export const UI_ZOOM_PRESETS = [80, 90, 100, 110, 125, 135, 150, 175] as const;

export type UiZoomPercent = (typeof UI_ZOOM_PRESETS)[number];

export const DEFAULT_UI_ZOOM_PERCENT: UiZoomPercent = 100;
export const MIN_UI_ZOOM_PERCENT: UiZoomPercent = UI_ZOOM_PRESETS[0];
export const MAX_UI_ZOOM_PERCENT: UiZoomPercent = UI_ZOOM_PRESETS[UI_ZOOM_PRESETS.length - 1];

export type UiZoomShortcutAction = 'in' | 'out' | 'reset';

export function isUiZoomPercent(value: number): value is UiZoomPercent {
  return (UI_ZOOM_PRESETS as readonly number[]).includes(value);
}

/**
 * Sanitizes any persisted or untrusted zoom value into a supported preset percentage.
 * Unknown, non-finite, zero, negative, or out-of-set values fall back safely to 100%.
 */
export function sanitizeUiZoomPercent(raw: unknown): UiZoomPercent {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && isUiZoomPercent(raw) ? raw : DEFAULT_UI_ZOOM_PERCENT;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return DEFAULT_UI_ZOOM_PERCENT;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && isUiZoomPercent(parsed) ? parsed : DEFAULT_UI_ZOOM_PERCENT;
  }
  return DEFAULT_UI_ZOOM_PERCENT;
}

export function stepUiZoomPercent(current: UiZoomPercent, direction: 'in' | 'out'): UiZoomPercent {
  const safe = sanitizeUiZoomPercent(current);
  const index = UI_ZOOM_PRESETS.indexOf(safe);
  const nextIndex =
    direction === 'in' ? Math.min(UI_ZOOM_PRESETS.length - 1, index + 1) : Math.max(0, index - 1);
  return UI_ZOOM_PRESETS[nextIndex];
}

export function canZoomIn(percent: UiZoomPercent): boolean {
  return sanitizeUiZoomPercent(percent) < MAX_UI_ZOOM_PERCENT;
}

export function canZoomOut(percent: UiZoomPercent): boolean {
  return sanitizeUiZoomPercent(percent) > MIN_UI_ZOOM_PERCENT;
}

export function canResetZoom(percent: UiZoomPercent): boolean {
  return sanitizeUiZoomPercent(percent) !== DEFAULT_UI_ZOOM_PERCENT;
}

export function readPersistedUiZoom(): UiZoomPercent {
  try {
    if (typeof window === 'undefined') return DEFAULT_UI_ZOOM_PERCENT;
    return sanitizeUiZoomPercent(window.localStorage.getItem(UI_ZOOM_STORAGE_KEY));
  } catch {
    return DEFAULT_UI_ZOOM_PERCENT;
  }
}

export function writePersistedUiZoom(percent: UiZoomPercent): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(UI_ZOOM_STORAGE_KEY, String(sanitizeUiZoomPercent(percent)));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

/**
 * Classifies a KeyboardEvent into a global UI zoom action when Ctrl/Cmd is held
 * without Alt. Plain keys without Ctrl/Cmd are never intercepted.
 */
export function matchUiZoomShortcut(
  event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key' | 'code'>,
): UiZoomShortcutAction | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  if (
    event.code === 'Equal' ||
    event.code === 'NumpadAdd' ||
    event.key === '=' ||
    event.key === '+'
  ) {
    return 'in';
  }
  if (
    event.code === 'Minus' ||
    event.code === 'NumpadSubtract' ||
    event.key === '-' ||
    event.key === '_'
  ) {
    return 'out';
  }
  if (
    event.key === '0' ||
    (!event.shiftKey && (event.code === 'Digit0' || event.code === 'Numpad0'))
  ) {
    return 'reset';
  }
  return null;
}

/**
 * Updates `document.documentElement.dataset.uiZoom` and, inside the Tauri desktop
 * runtime, drives native WebView2 / WebKitGTK vector zoom via `setZoom(factor)`.
 * Outside Tauri (e.g. `npm run dev` browser preview), applies a CSS `zoom` fallback
 * across 80%–175% while leaving native Tauri WebView zoom untouched.
 */
export async function applyUiZoom(percent: UiZoomPercent): Promise<void> {
  const safe = sanitizeUiZoomPercent(percent);
  const scale = safe / 100;
  const nativeTauri = isTauri();
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.uiZoom = String(safe);
    if (nativeTauri) {
      delete root.dataset.uiZoomMode;
      root.style.zoom = '';
      root.style.removeProperty('--ui-zoom-scale');
    } else if (safe === DEFAULT_UI_ZOOM_PERCENT) {
      root.dataset.uiZoomMode = 'css';
      root.style.zoom = '';
      root.style.removeProperty('--ui-zoom-scale');
    } else {
      root.dataset.uiZoomMode = 'css';
      root.style.zoom = `${safe}%`;
      root.style.setProperty('--ui-zoom-scale', String(scale));
    }
  }
  if (!nativeTauri) return;
  try {
    const webview = getCurrentWebview();
    if (typeof webview?.setZoom === 'function') {
      await webview.setZoom(scale);
    }
  } catch {
    // Fail safe when native webview bridge is unavailable or mocked without setZoom.
  }
}
