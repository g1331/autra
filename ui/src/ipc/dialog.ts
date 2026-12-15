import {
  open,
  save,
  type OpenDialogOptions,
  type SaveDialogOptions,
} from '@tauri-apps/plugin-dialog';

declare global {
  interface Window {
    __AUTSARO_TEST_DIALOG_QUEUE__?: Array<string | string[] | null>;
  }
}

/**
 * Open a native file/directory dialog. When running a `native-webdriver` build,
 * queued paths on `window.__AUTSARO_TEST_DIALOG_QUEUE__` bypass OS modal scraping
 * without affecting production binaries (`verificationMode` is compiled false).
 */
export async function openNativeDialog(
  options: OpenDialogOptions,
  verificationMode = false,
): Promise<string | string[] | null> {
  if (verificationMode && typeof window !== 'undefined') {
    const queue = window.__AUTSARO_TEST_DIALOG_QUEUE__;
    if (Array.isArray(queue) && queue.length > 0) {
      return queue.shift() ?? null;
    }
  }
  return open(options);
}

/**
 * Open a native save-file dialog, with the same `verificationMode` test queue bridge.
 */
export async function saveNativeDialog(
  options: SaveDialogOptions,
  verificationMode = false,
): Promise<string | null> {
  if (verificationMode && typeof window !== 'undefined') {
    const queue = window.__AUTSARO_TEST_DIALOG_QUEUE__;
    if (Array.isArray(queue) && queue.length > 0) {
      const next = queue.shift() ?? null;
      return typeof next === 'string' ? next : null;
    }
  }
  return save(options);
}
