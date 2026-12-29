import { projectNeedsSave } from '../features/project/state';
import type { Workbench } from './useWorkbench';

export type TestbenchRailState = 'idle' | 'running' | 'stale' | 'stopped' | 'error';

export type TestbenchRailStatus = {
  state: TestbenchRailState;
  ecuRunning: boolean;
  /** Semantic status summary i18n key; null when idle (never built). */
  statusKey: string | null;
};

export type TestbenchRailInput = Pick<
  Workbench,
  | 'unapplied'
  | 'workspace'
  | 'projection'
  | 'integrationSavePending'
  | 'testbenchSnapshot'
  | 'testbenchError'
>;

/**
 * Derives the live virtual ECU runtime status shown on the left activity bar's
 * Testbench entry. Keeps managed testbench state isolated from unrelated formal
 * Source Delivery stage transitions.
 */
export function computeTestbenchRailStatus(c: TestbenchRailInput): TestbenchRailStatus {
  const dirty = c.unapplied || projectNeedsSave(c);
  const tb = c.testbenchSnapshot;
  const hasExternalChanges = Boolean(
    tb?.staleReason === 'external_changes' || (tb?.externalChanges?.length ?? 0) > 0,
  );
  const effectiveUnsaved = dirty || tb?.staleReason === 'unsaved_changes';
  const tbRunning = tb?.state === 'running';
  const tbBuilt = Boolean(tb && tb.freshness !== 'not_built');
  const tbStale = Boolean(
    tbBuilt &&
    (tb?.freshness === 'stale' ||
      hasExternalChanges ||
      (tb?.freshness === 'fresh' && effectiveUnsaved)),
  );
  const tbFresh = Boolean(tb?.freshness === 'fresh' && !effectiveUnsaved && !hasExternalChanges);
  const hasUnexpectedExit = Boolean(!tbRunning && tb?.unexpectedExit);
  const hasNonExternalError = Boolean(
    hasUnexpectedExit || (c.testbenchError && !hasExternalChanges),
  );

  if (tbRunning && !tbStale) {
    return {
      state: 'running',
      ecuRunning: true,
      statusKey: 'shell.app.testbenchEcuRunning',
    };
  }
  if (tbRunning && tbStale) {
    return {
      state: 'stale',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStaleRunning',
    };
  }
  if (hasNonExternalError) {
    return {
      state: 'error',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuError',
    };
  }
  if (tbStale) {
    return {
      state: 'stale',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStale',
    };
  }
  if (tbFresh) {
    return {
      state: 'stopped',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStopped',
    };
  }
  return {
    state: 'idle',
    ecuRunning: false,
    statusKey: null,
  };
}
