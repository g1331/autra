import { createContext, useContext, useSyncExternalStore } from 'react';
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

  return {
    getDomains: () => domains,
    getSnapshot: () => snapshot,
    getSlice: (slice) => domains[slice],
    patch(patch) {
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
      for (const listener of listeners) listener();
      return snapshot;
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

export function useWorkbenchStore(): WorkbenchStore {
  const store = useContext(WorkbenchStoreContext);
  if (!store) throw new Error('useWorkbenchStore requires WorkbenchStoreContext');
  return store;
}

export function useWorkbenchSlice<K extends WorkbenchSliceKey>(
  store: WorkbenchStore,
  slice: K,
): WorkbenchDomains[K] {
  return useSyncExternalStore(
    store.subscribe,
    () => store.getSlice(slice),
    () => store.getSlice(slice),
  );
}

export function useWorkbenchState(store: WorkbenchStore): WorkbenchState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
