import {
  readPersistedCollapse,
  writePersistedCollapse,
} from '../../shared/ui/usePersistedCollapse';

export const TESTBENCH_FAULT_PANEL_EXPANDED_KEY = 'autra.testbench.faultPanelExpanded';
export const TESTBENCH_BRIDGE_PANEL_EXPANDED_KEY = 'autra.testbench.bridgePanelExpanded';
export const TESTBENCH_RUNTIME_PANEL_EXPANDED_KEY = 'autra.testbench.runtimePanelExpanded';
export const TESTBENCH_NM_PANEL_EXPANDED_KEY = 'autra.testbench.nmPanelExpanded';
export const TESTBENCH_CAN_PANEL_EXPANDED_KEY = 'autra.testbench.canPanelExpanded';

export function readPersistedTestbenchPanelExpanded(key: string, defaultExpanded = false): boolean {
  return readPersistedCollapse(key, defaultExpanded);
}

export function writePersistedTestbenchPanelExpanded(key: string, expanded: boolean): void {
  writePersistedCollapse(key, expanded);
}
