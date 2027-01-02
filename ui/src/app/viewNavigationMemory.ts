import {
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { ConfigurationChange } from '../ipc/types';
import type { Notice } from '../shared/ui/forms';
import type { CommFocusRequest, SchedFocusRequest, SchedFocusTab } from './shellState';
import type { IdentifierRadix } from '../features/views/bitLayout';
import type { GatewaySubMode } from '../features/views/model';

/**
 * Viewport width (px) at or below which `.tool-rail` stays compact (46px) per Responsive.css
 * (`@media (max-width: 1250px)`) and `shellState.ts` (`window.innerWidth > 1250`).
 */
export const NAV_RAIL_COLLAPSE_BREAKPOINT = 1250;

export function isNarrowNavRailViewport(viewportWidth?: number): boolean {
  const width =
    viewportWidth !== undefined
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : Number.POSITIVE_INFINITY;
  return Number.isFinite(width) && width > 0 && width <= NAV_RAIL_COLLAPSE_BREAKPOINT;
}

export type CommBitByteSelection = {
  frameId: string;
  signalId: string | null;
  explicitSignal: boolean;
  byteIndex: number;
};

export type CommGatewaySourcePduFilter = {
  canIfPduPath: string;
  frameName: string;
  channelId: string;
};

export type CommMatrixSavedFilters = {
  search: string;
  dirFilter: 'ALL' | 'TX' | 'RX';
  targetLabel: string;
};

export type CommGatewayReturnContext = {
  gwMode: GatewaySubMode;
  sourceChannel: string;
  targetChannel: string;
  selectedId: string | null;
};

export type CommunicationViewMemory = {
  // Navigation must not keep discarded drafts or dismissed notices alive.
  draftOrder?: WeakRef<ConfigurationChange>[];
  lastRejection?: WeakRef<NonNullable<Notice>>;
  channelTab: string;
  channelSubTab: 'matrix' | 'nm';
  selectedFrameId: string | null;
  matchedFrameId: string | null;
  selectedSignalId: string | null;
  detailTab: 'signals' | 'bitgrid';
  selectedBitByte: CommBitByteSelection | null;
  frameListScrollTop: number;
  search: string;
  dirFilter: 'ALL' | 'TX' | 'RX';
  idRadix: IdentifierRadix;
  framesCollapsed: boolean;
  gwMode: GatewaySubMode;
  gwSourceChannel: string;
  gwTargetChannel: string;
  gwSourcePduFilter: CommGatewaySourcePduFilter | null;
  gwSelectedRouteId: string | null;
  matrixSavedFilters: CommMatrixSavedFilters | null;
  gwReturnContext: CommGatewayReturnContext | null;
};

export type SchedulingViewMemory = {
  activeTab: SchedFocusTab;
  selectedComposition: string;
  delegationMode: boolean;
  selectedInstancePath: string | null;
  selectedTaskBucket: string | null;
  assemblyRailScrollTop: number;
};

export type TestbenchViewMemory = {
  captureScope: string;
  expandedTraceIds: number[];
  referenceId: number | null;
  currentId: number | null;
  traceFilter: string;
  traceScrollTop: number;
  monitorTab: 'traces' | 'signals' | 'uds' | 'logs';
};

const DEFAULT_SCHEDULING_MEMORY: SchedulingViewMemory = {
  activeTab: 'tasks',
  selectedComposition: '',
  delegationMode: false,
  selectedInstancePath: null,
  selectedTaskBucket: null,
  assemblyRailScrollTop: 0,
};

export type ViewNavigationMemoryStore = {
  getProjectKey(): string | null;
  syncProjectKey(projectKey: string | null): void;
  clear(): void;
  getCommunication(projectKey: string | null): CommunicationViewMemory | null;
  setCommunication(projectKey: string | null, snapshot: CommunicationViewMemory): void;
  patchCommunication(projectKey: string | null, patch: Partial<CommunicationViewMemory>): void;
  getLastConsumedCommFocus(projectKey: string | null): CommFocusRequest | null;
  markCommFocusConsumed(projectKey: string | null, focus: CommFocusRequest | null): void;
  getScheduling(projectKey: string | null): SchedulingViewMemory | null;
  setScheduling(projectKey: string | null, snapshot: SchedulingViewMemory): void;
  patchScheduling(projectKey: string | null, patch: Partial<SchedulingViewMemory>): void;
  getLastConsumedSchedFocus(projectKey: string | null): SchedFocusRequest | null;
  markSchedFocusConsumed(projectKey: string | null, focus: SchedFocusRequest | null): void;
  getTestbench(projectKey: string | null): TestbenchViewMemory | null;
  setTestbench(projectKey: string | null, snapshot: TestbenchViewMemory): void;
  patchTestbench(projectKey: string | null, patch: Partial<TestbenchViewMemory>): void;
};

/**
 * In-memory per-session workspace view memory scoped strictly to the single active project.
 * Closing a project or switching to another project clears all remembered view state so
 * selections, sub-tabs, selected bytes, and scroll positions never leak across projects.
 */
export function createViewNavigationMemoryStore(): ViewNavigationMemoryStore {
  let activeProjectKey: string | null = null;
  let communication: CommunicationViewMemory | null = null;
  let scheduling: SchedulingViewMemory | null = null;
  let testbench: TestbenchViewMemory | null = null;
  let lastConsumedCommFocus: CommFocusRequest | null = null;
  let lastConsumedSchedFocus: SchedFocusRequest | null = null;

  const clear = () => {
    activeProjectKey = null;
    communication = null;
    scheduling = null;
    testbench = null;
    lastConsumedCommFocus = null;
    lastConsumedSchedFocus = null;
  };

  const syncProjectKey = (projectKey: string | null) => {
    if (!projectKey) {
      clear();
      return;
    }
    if (projectKey !== activeProjectKey) {
      clear();
      activeProjectKey = projectKey;
    }
  };

  const matchesActive = (projectKey: string | null): projectKey is string =>
    Boolean(projectKey) && projectKey === activeProjectKey;

  const ensureActive = (projectKey: string | null): projectKey is string => {
    if (!projectKey) return false;
    if (projectKey !== activeProjectKey) {
      clear();
      activeProjectKey = projectKey;
    }
    return true;
  };

  return {
    getProjectKey: () => activeProjectKey,
    syncProjectKey,
    clear,
    getCommunication: (projectKey) => (matchesActive(projectKey) ? communication : null),
    setCommunication: (projectKey, snapshot) => {
      if (!ensureActive(projectKey)) return;
      communication = {
        ...snapshot,
        selectedBitByte: snapshot.selectedBitByte ? { ...snapshot.selectedBitByte } : null,
        gwSourcePduFilter: snapshot.gwSourcePduFilter ? { ...snapshot.gwSourcePduFilter } : null,
        matrixSavedFilters: snapshot.matrixSavedFilters ? { ...snapshot.matrixSavedFilters } : null,
        gwReturnContext: snapshot.gwReturnContext ? { ...snapshot.gwReturnContext } : null,
        frameListScrollTop:
          Number.isFinite(snapshot.frameListScrollTop) && snapshot.frameListScrollTop > 0
            ? snapshot.frameListScrollTop
            : 0,
      };
    },
    patchCommunication: (projectKey, patch) => {
      if (!matchesActive(projectKey) || !communication) return;
      const nextScrollTop =
        patch.frameListScrollTop !== undefined
          ? Number.isFinite(patch.frameListScrollTop) && patch.frameListScrollTop > 0
            ? patch.frameListScrollTop
            : 0
          : communication.frameListScrollTop;
      communication = {
        ...communication,
        ...patch,
        frameListScrollTop: nextScrollTop,
        selectedBitByte:
          patch.selectedBitByte !== undefined
            ? patch.selectedBitByte
              ? { ...patch.selectedBitByte }
              : null
            : communication.selectedBitByte,
        gwSourcePduFilter:
          patch.gwSourcePduFilter !== undefined
            ? patch.gwSourcePduFilter
              ? { ...patch.gwSourcePduFilter }
              : null
            : communication.gwSourcePduFilter,
        matrixSavedFilters:
          patch.matrixSavedFilters !== undefined
            ? patch.matrixSavedFilters
              ? { ...patch.matrixSavedFilters }
              : null
            : communication.matrixSavedFilters,
        gwReturnContext:
          patch.gwReturnContext !== undefined
            ? patch.gwReturnContext
              ? { ...patch.gwReturnContext }
              : null
            : communication.gwReturnContext,
      };
    },
    getLastConsumedCommFocus: (projectKey) =>
      matchesActive(projectKey) ? lastConsumedCommFocus : null,
    markCommFocusConsumed: (projectKey, focus) => {
      if (!ensureActive(projectKey)) return;
      lastConsumedCommFocus = focus;
    },
    getScheduling: (projectKey) => (matchesActive(projectKey) ? scheduling : null),
    setScheduling: (projectKey, snapshot) => {
      if (!ensureActive(projectKey)) return;
      scheduling = {
        ...snapshot,
        assemblyRailScrollTop:
          Number.isFinite(snapshot.assemblyRailScrollTop) && snapshot.assemblyRailScrollTop > 0
            ? snapshot.assemblyRailScrollTop
            : 0,
      };
    },
    patchScheduling: (projectKey, patch) => {
      if (!ensureActive(projectKey)) return;
      const base = scheduling ?? DEFAULT_SCHEDULING_MEMORY;
      const nextScrollTop =
        patch.assemblyRailScrollTop !== undefined
          ? Number.isFinite(patch.assemblyRailScrollTop) && patch.assemblyRailScrollTop > 0
            ? patch.assemblyRailScrollTop
            : 0
          : base.assemblyRailScrollTop;
      scheduling = {
        ...base,
        ...patch,
        assemblyRailScrollTop: nextScrollTop,
      };
    },
    getLastConsumedSchedFocus: (projectKey) =>
      matchesActive(projectKey) ? lastConsumedSchedFocus : null,
    markSchedFocusConsumed: (projectKey, focus) => {
      if (!ensureActive(projectKey)) return;
      lastConsumedSchedFocus = focus;
    },
    getTestbench: (projectKey) => (matchesActive(projectKey) ? testbench : null),
    setTestbench: (projectKey, snapshot) => {
      if (!ensureActive(projectKey)) return;
      testbench = {
        ...snapshot,
        expandedTraceIds: [...snapshot.expandedTraceIds],
        traceScrollTop:
          Number.isFinite(snapshot.traceScrollTop) && snapshot.traceScrollTop > 0
            ? snapshot.traceScrollTop
            : 0,
      };
    },
    patchTestbench: (projectKey, patch) => {
      if (!matchesActive(projectKey) || !testbench) return;
      const nextScrollTop =
        patch.traceScrollTop !== undefined
          ? Number.isFinite(patch.traceScrollTop) && patch.traceScrollTop > 0
            ? patch.traceScrollTop
            : 0
          : testbench.traceScrollTop;
      testbench = {
        ...testbench,
        ...patch,
        expandedTraceIds:
          patch.expandedTraceIds !== undefined
            ? [...patch.expandedTraceIds]
            : testbench.expandedTraceIds,
        traceScrollTop: nextScrollTop,
      };
    },
  };
}

type ViewNavigationMemoryContextValue = {
  store: ViewNavigationMemoryStore;
  projectKey: string | null;
};

const fallbackNoopStore: ViewNavigationMemoryStore = {
  getProjectKey: () => null,
  syncProjectKey: () => {},
  clear: () => {},
  getCommunication: () => null,
  setCommunication: () => {},
  patchCommunication: () => {},
  getLastConsumedCommFocus: () => null,
  markCommFocusConsumed: () => {},
  getScheduling: () => null,
  setScheduling: () => {},
  patchScheduling: () => {},
  getLastConsumedSchedFocus: () => null,
  markSchedFocusConsumed: () => {},
  getTestbench: () => null,
  setTestbench: () => {},
  patchTestbench: () => {},
};

const ViewNavigationMemoryContext = createContext<ViewNavigationMemoryContextValue>({
  store: fallbackNoopStore,
  projectKey: null,
});

export function ViewNavigationMemoryProvider({
  projectKey,
  store: externalStore,
  children,
}: {
  projectKey: string | null;
  store?: ViewNavigationMemoryStore;
  children: ReactNode;
}) {
  const [internalStore] = useState<ViewNavigationMemoryStore>(createViewNavigationMemoryStore);
  const store = externalStore ?? internalStore;

  useLayoutEffect(() => {
    store.syncProjectKey(projectKey);
  }, [store, projectKey]);

  const value = useMemo<ViewNavigationMemoryContextValue>(
    () => ({ store, projectKey }),
    [store, projectKey],
  );

  return createElement(ViewNavigationMemoryContext.Provider, { value }, children);
}

export function useViewNavigationMemory(): ViewNavigationMemoryContextValue {
  return useContext(ViewNavigationMemoryContext);
}
