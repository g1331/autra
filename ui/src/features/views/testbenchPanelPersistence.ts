export const TESTBENCH_FAULT_PANEL_EXPANDED_KEY = 'autra.testbench.faultPanelExpanded';
export const TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY = 'autra.testbench.bridgePanelExpanded';

export function readPersistedTestbenchPanelExpanded(key: string, defaultExpanded = false): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaultExpanded;
    const saved = window.localStorage.getItem(key);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
    return defaultExpanded;
  } catch {
    return defaultExpanded;
  }
}

export function writePersistedTestbenchPanelExpanded(key: string, expanded: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, String(expanded));
  } catch {
    // Ignore storage quota or restricted storage errors.
  }
}
