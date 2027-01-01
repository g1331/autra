import { createContext, useSyncExternalStore } from 'react';
import {
  initialDomains,
  reduceWorkbench,
  workbenchSnapshot,
  type WorkbenchDomains,
  type WorkbenchPatch,
  type WorkbenchState,
} from './state';

export type WorkbenchSliceKey = keyof WorkbenchDomains;

export interface WorkbenchStore {
  getDomains(): WorkbenchDomains;
  getSnapshot(): WorkbenchState;
  getSlice<K extends WorkbenchSliceKey>(slice: K): WorkbenchDomains[K];
  patch(patch: WorkbenchPatch): WorkbenchState;
  /** Updates domains & snapshot synchronously without notifying subscribers until `flush()`. */
  patchQuiet(patch: WorkbenchPatch): WorkbenchState;
  /** Coalesces all `patch` calls inside `fn` into a single subscriber notification on exit. */
  batch<T>(fn: () => T): T;
  /** Notifies subscribers if any `patchQuiet` / batched updates changed at least one slice. */
  flush(): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Lightweight external slice store backed by React's `useSyncExternalStore`.
 * Updates all five domain slices atomically and notifies subscribers only when
 * at least one slice reference changes.
 */
export function createWorkbenchStore(initial: WorkbenchDomains = initialDomains()): WorkbenchStore {
  let domains = initial;
  let snapshot = workbenchSnapshot(domains);
  const listeners = new Set<() => void>();
  let batchDepth = 0;
  let dirty = false;

  const notify = () => {
    if (!dirty) return;
    dirty = false;
    for (const listener of listeners) listener();
  };

  const applyPatch = (patch: WorkbenchPatch, quiet: boolean): WorkbenchState => {
    const next = reduceWorkbench(domains, patch);
    if (
      next.project === domains.project &&
      next.editing === domains.editing &&
      next.delivery === domains.delivery &&
      next.settings === domains.settings &&
      next.shell === domains.shell
    ) {
      return snapshot;
    }
    domains = next;
    snapshot = workbenchSnapshot(next);
    dirty = true;
    if (!quiet && batchDepth === 0) {
      notify();
    }
    return snapshot;
  };

  return {
    getDomains: () => domains,
    getSnapshot: () => snapshot,
    getSlice: (slice) => domains[slice],
    patch: (patch) => applyPatch(patch, false),
    patchQuiet: (patch) => applyPatch(patch, true),
    batch(fn) {
      batchDepth += 1;
      try {
        return fn();
      } finally {
        batchDepth -= 1;
        if (batchDepth === 0) notify();
      }
    },
    flush() {
      if (batchDepth === 0) notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const WorkbenchStoreContext = createContext<WorkbenchStore | null>(null);

export function useWorkbenchState(store: WorkbenchStore): WorkbenchState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
