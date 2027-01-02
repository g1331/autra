import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  Clock,
  Copy,
  FileDiff,
  GitFork,
  Link2,
  Link2Off,
  ListChecks,
  Lock,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { useViewNavigationMemory } from '../../app/viewNavigationMemory';
import type {
  AssemblyCandidate,
  AssemblyChange,
  AssemblyPreview,
  ConnectionQuery,
  InstanceEvent,
  PortEndpoint,
  SwcInstance,
} from '../../ipc/types';
import {
  Badge,
  Banner,
  Button,
  Card,
  CollapsiblePanel,
  Disclosure,
  FilterBar,
  Section,
  SelectField,
} from '../../shared/ui';
import { focusWithoutTooltip } from '../../shared/ui/Tooltip';
import { errorText } from '../../shared/ui/forms';
import {
  buildFocusedTopologyModel,
  computeDisambiguationPaths,
  endpointKey,
  findReplaceableConnector,
  formatDisambiguatedContext,
  formatDisambiguatedEndpoint,
  formatInstanceAccessibleName,
  resolveAssemblyLayoutTier,
  resolveConnectorFocusTarget,
  resolveConnectorSemanticFlow,
  resolveEventBindingMode,
  shortPathName,
  suggestUniqueShortName,
  type AssemblyConnectorView,
  type AssemblyPortView,
  type AssemblyViewModel,
  type SchedulingModel,
  type SwcPortMappingRow,
  type TopologyFocusHistoryEntry,
} from './model';
import { PortAssemblyTopology, type TopologyFocusReturnTarget } from './PortAssemblyTopology';
import {
  AddInstanceDialog,
  AddPortDialog,
  AssemblyRemoveDialog,
  ConnectionPreviewDialog,
  RenameInstanceDialog,
  type AssemblyRemoveTarget,
} from './AssemblyAuthoringDialogs';
import { CompleteInstanceMappingDialog } from './CompleteInstanceMappingDialog';
import { checkInstanceNeedsEcuRteMapping } from './rxSignalChainHelpers';

export function PortAssemblyPanel({
  controller: c,
  model,
  sched,
  mobileRailOpen,
  onCloseMobileRail,
  delegationMode,
  onChangeDelegationMode,
  selectedComposition,
  onChangeComposition,
  selectedInstancePath,
  onSelectInstancePath,
  selectedBoundaryPortKey = null,
  onSelectBoundaryPortKey,
  explicitInstanceScrollRequest = null,
  onExplicitInstanceScrollConsumed,
  explicitConnectorLocateRequest = null,
  onExplicitConnectorLocateConsumed,
  initialLockEndpoint,
  initialHighlightConnector,
  initialInstanceFilter,
  onClearLocateFilter,
  onJumpToRunnable,
  onInspectTriggers,
  onLocateLegacyPort,
}: {
  controller: Workbench;
  model: AssemblyViewModel;
  sched: SchedulingModel;
  mobileRailOpen: boolean;
  onCloseMobileRail: () => void;
  delegationMode: boolean;
  onChangeDelegationMode: (delegation: boolean) => void;
  selectedComposition: string;
  onChangeComposition: (comp: string) => void;
  selectedInstancePath: string | null;
  onSelectInstancePath: (instancePath: string) => void;
  selectedBoundaryPortKey?: string | null;
  onSelectBoundaryPortKey?: (portKey: string | null) => void;
  explicitInstanceScrollRequest?: { instancePath: string; seq: number } | null;
  onExplicitInstanceScrollConsumed?: (seq: number) => void;
  explicitConnectorLocateRequest?: { connectorPath: string; seq: number } | null;
  onExplicitConnectorLocateConsumed?: (seq: number) => void;
  initialLockEndpoint: PortEndpoint | null;
  initialHighlightConnector: string | null;
  initialInstanceFilter: string | null;
  onClearLocateFilter: () => void;
  onJumpToRunnable: (event: InstanceEvent) => void;
  onInspectTriggers: (instancePath: string, portEndpoint?: PortEndpoint) => void;
  onLocateLegacyPort: (row: SwcPortMappingRow) => void;
}) {
  const { t, text } = useLocale();
  const { store: navMemory, projectKey: navProjectKey } = useViewNavigationMemory();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLElement | null>(null);
  const railScrollRef = useRef<HTMLDivElement | null>(null);
  const rightBodyRef = useRef<HTMLDivElement | null>(null);
  const [savedAssemblyNav] = useState(() => navMemory.getScheduling(navProjectKey));
  const [rememberedInstancePath, setRememberedInstancePath] = useState<string | null>(
    () => savedAssemblyNav?.selectedInstancePath ?? null,
  );
  const didRestoreRailScrollRef = useRef(false);
  const lastHandledInstanceScrollSeqRef = useRef(0);
  const onExplicitScrollConsumedRef = useRef(onExplicitInstanceScrollConsumed);
  useLayoutEffect(() => {
    onExplicitScrollConsumedRef.current = onExplicitInstanceScrollConsumed;
  }, [onExplicitInstanceScrollConsumed]);

  const [panelWidth, setPanelWidth] = useState<number | null>(null);
  const narrowLayout = panelWidth !== null && panelWidth > 0 && panelWidth < 760;
  const layoutTier = resolveAssemblyLayoutTier(panelWidth);
  const [activeSurface, setActiveSurface] = useState<'topology' | 'list'>('topology');
  const [railSearch, setRailSearch] = useState('');
  const [rightSearch, setRightSearch] = useState('');
  const [detailSearch, setDetailSearch] = useState('');
  const [connectorScope, setConnectorScope] = useState<'instance' | 'all'>('instance');
  const [onlyConnectable, setOnlyConnectable] = useState(false);
  const [composerOpen, setComposerOpen] = useState<boolean>(() => Boolean(initialLockEndpoint));
  const [composerTargetPickMode, setComposerTargetPickMode] = useState(false);
  const [selectedPeerContext, setSelectedPeerContext] = useState<string | null>(null);
  const [expandedEdgeId, setExpandedEdgeId] = useState<string | null>(null);
  const [expandedUnconnected, setExpandedUnconnected] = useState(false);
  const [draggingSourceKey, setDraggingSourceKey] = useState<string | null>(null);
  const [focusHistory, setFocusHistory] = useState<TopologyFocusHistoryEntry[]>([]);
  const [localBoundaryPortKey, setLocalBoundaryPortKey] = useState<string | null>(
    selectedBoundaryPortKey,
  );
  const [activeRailIndex, setActiveRailIndex] = useState(0);
  const [activeConnectorSlot, setActiveConnectorSlot] = useState<{ row: number; col: number }>({
    row: 0,
    col: 0,
  });
  const [locateResetSeq, setLocateResetSeq] = useState(0);
  const [pendingConnectorLocate, setPendingConnectorLocate] = useState<{
    connectorPath: string;
    externalSeq: number | null;
  } | null>(() =>
    explicitConnectorLocateRequest
      ? {
          connectorPath: explicitConnectorLocateRequest.connectorPath,
          externalSeq: explicitConnectorLocateRequest.seq,
        }
      : null,
  );
  const [composerFocusSeq, setComposerFocusSeq] = useState(0);
  const [pendingFocusRestore, setPendingFocusRestore] = useState<{
    target: TopologyFocusReturnTarget | null;
    seq: number;
  } | null>(null);
  const [connectorScrollEffect, setConnectorScrollEffect] = useState<{
    connectorPath: string;
    externalSeq: number | null;
    nonce: number;
  } | null>(null);
  const connectorsListRef = useRef<HTMLDivElement | null>(null);
  const rightSearchInputRef = useRef<HTMLInputElement | null>(null);
  const lastTopoReturnTargetRef = useRef<TopologyFocusReturnTarget | null>(null);
  const lastConsumedFocusRestoreSeqRef = useRef<number>(0);
  const lastHandledConnectorScrollNonceRef = useRef<number>(0);
  const onExplicitConnectorLocateConsumedRef = useRef(onExplicitConnectorLocateConsumed);
  useLayoutEffect(() => {
    onExplicitConnectorLocateConsumedRef.current = onExplicitConnectorLocateConsumed;
  }, [onExplicitConnectorLocateConsumed]);

  const effectiveBoundaryPortKey = selectedBoundaryPortKey ?? localBoundaryPortKey;
  const setBoundaryFocus = (portKey: string | null) => {
    setLocalBoundaryPortKey(portKey);
    onSelectBoundaryPortKey?.(portKey);
  };

  const [lockedSourceKey, setLockedSourceKey] = useState<string | null>(() =>
    initialLockEndpoint ? endpointKey(initialLockEndpoint) : null,
  );
  const [selectedTargetKey, setSelectedTargetKey] = useState<string | null>(null);
  const [replaceConnector, setReplaceConnector] = useState<AssemblyConnectorView | null>(null);
  const [connectorName, setConnectorName] = useState('');
  const [connectorNameTouched, setConnectorNameTouched] = useState(false);
  const [highlightedConnectorPath, setHighlightedConnectorPath] = useState<string | null>(
    initialHighlightConnector,
  );

  // Backend candidates for the locked source
  const [candidatesState, setCandidatesState] = useState<{
    queryKey: string;
    error: string | null;
    items: Map<string, AssemblyCandidate>;
  }>({
    queryKey: '',
    error: null,
    items: new Map(),
  });
  const candidateSeqRef = useRef(0);

  // Authoring dialogs
  const [addInstanceMode, setAddInstanceMode] = useState<'prototype' | 'mapped' | null>(null);
  const [addPortOpen, setAddPortOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SwcInstance | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AssemblyRemoveTarget | null>(null);
  const [completeMappingTarget, setCompleteMappingTarget] = useState<SwcInstance | null>(null);
  const [connPreview, setConnPreview] = useState<{
    request: AssemblyChange;
    preview: AssemblyPreview;
    from: PortEndpoint;
    to: PortEndpoint;
    replaceConnector: AssemblyConnectorView | null;
  } | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Sync external focus updates (React 19 compiler-safe)
  const [appliedLockProp, setAppliedLockProp] = useState(initialLockEndpoint);
  if (initialLockEndpoint !== appliedLockProp) {
    setAppliedLockProp(initialLockEndpoint);
    if (initialLockEndpoint) {
      setLockedSourceKey(endpointKey(initialLockEndpoint));
      setComposerOpen(true);
      setSelectedTargetKey(null);
      setReplaceConnector(null);
    }
  }
  const [appliedHighlightProp, setAppliedHighlightProp] = useState(initialHighlightConnector);
  if (initialHighlightConnector !== appliedHighlightProp) {
    setAppliedHighlightProp(initialHighlightConnector);
    if (initialHighlightConnector) {
      setHighlightedConnectorPath(initialHighlightConnector);
    }
  }
  const [appliedBoundaryProp, setAppliedBoundaryProp] = useState(selectedBoundaryPortKey);
  if (selectedBoundaryPortKey !== appliedBoundaryProp) {
    setAppliedBoundaryProp(selectedBoundaryPortKey);
    if (selectedBoundaryPortKey !== null) {
      setLocalBoundaryPortKey(selectedBoundaryPortKey);
    }
  }
  const [appliedConnectorLocateSeq, setAppliedConnectorLocateSeq] = useState<number>(
    explicitConnectorLocateRequest?.seq ?? 0,
  );
  if ((explicitConnectorLocateRequest?.seq ?? 0) !== appliedConnectorLocateSeq) {
    const nextSeq = explicitConnectorLocateRequest?.seq ?? 0;
    setAppliedConnectorLocateSeq(nextSeq);
    if (explicitConnectorLocateRequest) {
      setRailSearch('');
      setDetailSearch('');
      setConnectorScope('instance');
      setSelectedPeerContext(null);
      setExpandedEdgeId(null);
      setExpandedUnconnected(false);
      setHighlightedConnectorPath(explicitConnectorLocateRequest.connectorPath);
      setLocateResetSeq((n) => n + 1);
      setPendingConnectorLocate({
        connectorPath: explicitConnectorLocateRequest.connectorPath,
        externalSeq: explicitConnectorLocateRequest.seq,
      });
    }
  }
  const [appliedExplicitScrollSeq, setAppliedExplicitScrollSeq] = useState<number>(
    explicitInstanceScrollRequest?.seq ?? 0,
  );
  if ((explicitInstanceScrollRequest?.seq ?? 0) !== appliedExplicitScrollSeq) {
    const nextSeq = explicitInstanceScrollRequest?.seq ?? 0;
    setAppliedExplicitScrollSeq(nextSeq);
    if (explicitInstanceScrollRequest) {
      setRailSearch('');
      setConnectorScope('instance');
    }
  }
  const [appliedInstanceFilter, setAppliedInstanceFilter] = useState(initialInstanceFilter);
  if (initialInstanceFilter !== appliedInstanceFilter) {
    setAppliedInstanceFilter(initialInstanceFilter);
    if (initialInstanceFilter) {
      setRailSearch('');
      setConnectorScope('instance');
    }
  }

  useLayoutEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    const readContentWidth = (entry?: ResizeObserverEntry) => {
      const boxSize = entry?.contentBoxSize;
      if (boxSize) {
        const first = Array.isArray(boxSize) ? boxSize[0] : boxSize;
        if (first && typeof first.inlineSize === 'number' && Number.isFinite(first.inlineSize)) {
          return first.inlineSize;
        }
      }
      const style = window.getComputedStyle(el);
      const padX =
        (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      if (el.clientWidth > 0) return Math.max(0, el.clientWidth - padX);
      const rectW = el.getBoundingClientRect().width;
      if (rectW > 0) {
        const borderX =
          (Number.parseFloat(style.borderLeftWidth) || 0) +
          (Number.parseFloat(style.borderRightWidth) || 0);
        return Math.max(0, rectW - padX - borderX);
      }
      return 0;
    };
    const update = (entry?: ResizeObserverEntry) => {
      const w = readContentWidth(entry);
      if (w > 0) setPanelWidth(w);
    };
    update();
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const match = entries.find((e) => e.target === el) ?? entries[0];
            update(match);
          })
        : null;
    ro?.observe(el);
    const onResize = () => update();
    window.addEventListener('resize', onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Cancel transient drag state when revision, composition, or mode changes
  const [transientContextKey, setTransientContextKey] = useState(
    `${model.revision}|${selectedComposition}|${delegationMode ? 'D' : 'A'}`,
  );
  const nextTransientKey = `${model.revision}|${selectedComposition}|${delegationMode ? 'D' : 'A'}`;
  if (nextTransientKey !== transientContextKey) {
    setTransientContextKey(nextTransientKey);
    if (draggingSourceKey) setDraggingSourceKey(null);
    if (selectedPeerContext) setSelectedPeerContext(null);
    if (expandedEdgeId) setExpandedEdgeId(null);
    if (expandedUnconnected) setExpandedUnconnected(false);
  }

  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const writeBlocked =
    c.disabled || Boolean(c.busy) || hasDraftChanges || Boolean(model.readOnlyReason);
  const writeBlockedReason = c.busy
    ? t('shell.busy', { operation: text(c.busy) })
    : c.disabled
      ? t('editor.sched.events.writeBlockedBackend')
      : hasDraftChanges
        ? t('editor.sched.events.writeBlockedDrafts')
        : model.readOnlyReason
          ? text(model.readOnlyReason)
          : null;
  const addInstanceDisabled =
    writeBlocked || model.compositions.length === 0 || model.applicationTypes.length === 0;
  const addInstanceReason =
    writeBlockedReason ??
    (model.compositions.length === 0
      ? t('editor.sched.assembly.noCompositionDisabled')
      : model.applicationTypes.length === 0
        ? t('editor.sched.assembly.noAppTypesDisabled')
        : null);
  const addPortDisabled = writeBlocked || model.applicationTypes.length === 0;
  const addPortReason =
    writeBlockedReason ??
    (model.applicationTypes.length === 0 ? t('editor.sched.assembly.noAppTypesDisabled') : null);

  const existingConnectorNames = useMemo(
    () => new Set(model.connectors.map((conn) => conn.shortName)),
    [model.connectors],
  );

  // Connector count per instance
  const connectorCountByInstance = useMemo(() => {
    const map = new Map<string, number>();
    for (const conn of model.connectors) {
      map.set(conn.connector.from.context, (map.get(conn.connector.from.context) ?? 0) + 1);
      if (conn.connector.to.context !== conn.connector.from.context) {
        map.set(conn.connector.to.context, (map.get(conn.connector.to.context) ?? 0) + 1);
      }
    }
    return map;
  }, [model.connectors]);

  // Active SWC instance in Assembly mode
  const activeInstance = useMemo(() => {
    if (model.instances.length === 0) return null;
    if (selectedInstancePath) {
      const hit = model.instances.find((inst) => inst.instance.path === selectedInstancePath);
      if (hit) return hit;
    }
    if (initialInstanceFilter) {
      const hit = model.instances.find((inst) => inst.instance.path === initialInstanceFilter);
      if (hit) return hit;
    }
    if (rememberedInstancePath) {
      const hit = model.instances.find((inst) => inst.instance.path === rememberedInstancePath);
      if (hit) return hit;
    }
    // Prefer the instance with the most connections (tie-break: sorted order)
    let best = model.instances[0];
    let bestCount = connectorCountByInstance.get(best.instance.path) ?? 0;
    for (const inst of model.instances) {
      const count = connectorCountByInstance.get(inst.instance.path) ?? 0;
      if (count > bestCount) {
        best = inst;
        bestCount = count;
      }
    }
    return best;
  }, [
    model.instances,
    selectedInstancePath,
    initialInstanceFilter,
    rememberedInstancePath,
    connectorCountByInstance,
  ]);

  // Active boundary port in Delegation mode
  const activeBoundaryPort = useMemo(() => {
    if (!delegationMode || model.boundaryPorts.length === 0) return null;
    if (effectiveBoundaryPortKey) {
      const hit = model.boundaryPorts.find((p) => p.key === effectiveBoundaryPortKey);
      if (hit) return hit;
    }
    if (lockedSourceKey) {
      const hit = model.boundaryPorts.find((p) => p.key === lockedSourceKey);
      if (hit) return hit;
    }
    return model.boundaryPorts[0];
  }, [delegationMode, model.boundaryPorts, effectiveBoundaryPortKey, lockedSourceKey]);

  const lockedSource: AssemblyPortView | null = useMemo(
    () => (lockedSourceKey ? (model.portByKey.get(lockedSourceKey) ?? null) : null),
    [lockedSourceKey, model.portByKey],
  );

  const selectedTarget: AssemblyPortView | null = useMemo(
    () => (selectedTargetKey ? (model.portByKey.get(selectedTargetKey) ?? null) : null),
    [selectedTargetKey, model.portByKey],
  );

  const activeCandidateQueryKey =
    composerOpen && lockedSource && model.selectedComposition && model.available
      ? `${model.revision}|${model.selectedComposition}|${delegationMode ? 'D' : 'A'}|${lockedSource.key}`
      : '';

  const fetchCandidatesForLockedSource = useEffectEvent((expectedQueryKey: string) => {
    if (!lockedSource || !model.selectedComposition || !model.available) return;
    const query: ConnectionQuery = {
      composition: model.selectedComposition,
      delegation: delegationMode,
      from: lockedSource.port.endpoint,
      replace: null,
    };
    const seq = ++candidateSeqRef.current;
    void c
      .loadAssemblyCandidates(query)
      .then((list) => {
        if (seq !== candidateSeqRef.current) return;
        const map = new Map<string, AssemblyCandidate>();
        for (const item of list) {
          map.set(endpointKey(item.endpoint), item);
        }
        setCandidatesState({
          queryKey: expectedQueryKey,
          error: null,
          items: map,
        });
      })
      .catch((error) => {
        if (seq !== candidateSeqRef.current) return;
        setCandidatesState({
          queryKey: expectedQueryKey,
          error: text(errorText(error)),
          items: new Map(),
        });
      });
  });

  useEffect(() => {
    if (!activeCandidateQueryKey) return;
    fetchCandidatesForLockedSource(activeCandidateQueryKey);
  }, [activeCandidateQueryKey]);

  const candidatesLoading = Boolean(
    activeCandidateQueryKey && candidatesState.queryKey !== activeCandidateQueryKey,
  );
  const candidatesError =
    activeCandidateQueryKey && candidatesState.queryKey === activeCandidateQueryKey
      ? candidatesState.error
      : null;
  const candidatesFresh =
    Boolean(activeCandidateQueryKey) &&
    candidatesState.queryKey === activeCandidateQueryKey &&
    !candidatesState.error;

  const lockSourcePort = (portView: AssemblyPortView, targetPickMode = false) => {
    if (writeBlocked || portView.port.readOnlyReason) {
      const reason = portView.port.readOnlyReason
        ? text(portView.port.readOnlyReason)
        : writeBlockedReason;
      if (reason) c.setNotice({ tone: 'warning', text: reason });
      return;
    }
    setComposerOpen(true);
    setComposerTargetPickMode(targetPickMode);
    setLockedSourceKey(portView.key);
    setSelectedTargetKey(null);
    setReplaceConnector(null);
    setConnectorNameTouched(false);
    setComposerFocusSeq((n) => n + 1);
  };

  const queueTopoFocusRestore = (explicitTarget?: TopologyFocusReturnTarget | null) => {
    const target = explicitTarget ?? lastTopoReturnTargetRef.current ?? null;
    setPendingFocusRestore((prev) => ({ target, seq: (prev?.seq ?? 0) + 1 }));
  };

  // Focus candidate search input (or first candidate) whenever candidate picker opens
  useEffect(() => {
    if (!composerOpen || composerFocusSeq === 0) return;
    const focusSearch = () => {
      const searchEl = rightSearchInputRef.current;
      if (searchEl && !searchEl.disabled && searchEl.isConnected) {
        searchEl.focus();
        return;
      }
      const firstRow = rightBodyRef.current?.querySelector<HTMLElement>(
        '[data-right-port-row="true"]',
      );
      firstRow?.focus();
    };
    focusSearch();
  }, [composerOpen, composerFocusSeq]);

  // Restore focus by stable endpointKey / connectorPath / navId after topology mounts (including < 760px remount)
  useEffect(() => {
    if (!pendingFocusRestore) return;
    if (pendingFocusRestore.seq === lastConsumedFocusRestoreSeqRef.current) return;
    if (narrowLayout && composerOpen) return;
    const shellEl = shellRef.current;
    if (!shellEl) return;

    lastConsumedFocusRestoreSeqRef.current = pendingFocusRestore.seq;
    const { target } = pendingFocusRestore;
    let el: HTMLElement | null = null;
    if (target?.kind === 'port-action') {
      const row = Array.from(shellEl.querySelectorAll<HTMLElement>('[data-port-key]')).find(
        (node) => node.dataset.portKey === target.portKey,
      );
      if (row) {
        el =
          target.action === 'connect'
            ? (row.querySelector<HTMLElement>('[data-expanded-col="1"]') ??
              row.querySelector<HTMLElement>('[data-topo-expanded-item="true"]'))
            : row.querySelector<HTMLElement>('[data-topo-expanded-item="true"]');
      }
    } else if (target?.kind === 'connector-action') {
      const row = Array.from(shellEl.querySelectorAll<HTMLElement>('[data-connector-path]')).find(
        (node) => node.dataset.connectorPath === target.connectorPath,
      );
      if (row) {
        el =
          target.action === 'connect'
            ? (row.querySelector<HTMLElement>('[data-expanded-col="1"]') ??
              row.querySelector<HTMLElement>('[data-topo-expanded-item="true"]'))
            : row.querySelector<HTMLElement>('[data-topo-expanded-item="true"]');
      }
    } else if (target?.kind === 'nav-id') {
      el =
        Array.from(shellEl.querySelectorAll<HTMLElement>('[data-topo-nav-id]')).find(
          (node) => node.dataset.topoNavId === target.navId,
        ) ?? null;
    } else if (!target) {
      el = shellEl.querySelector<HTMLElement>('[data-testid="asm-connect-port-toggle-btn"]');
    }

    if (!el) {
      el =
        shellEl.querySelector<HTMLElement>('[data-testid="topo-focus-node"]') ??
        shellEl.querySelector<HTMLElement>('[data-testid="asm-connect-port-toggle-btn"]');
    }
    if (el) {
      const focusable =
        el instanceof HTMLButtonElement && el.disabled
          ? (el.closest<HTMLElement>('.disabled-tooltip-wrap') ?? el)
          : el;
      focusWithoutTooltip(focusable);
      focusable.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }, [pendingFocusRestore, narrowLayout, composerOpen]);

  const unlockSource = () => {
    setSelectedTargetKey(null);
    setReplaceConnector(null);
    setLockedSourceKey(null);
    setComposerTargetPickMode(false);
  };

  const toggleComposer = () => {
    if (composerOpen) {
      setComposerOpen(false);
      setComposerTargetPickMode(false);
      setSelectedTargetKey(null);
      setReplaceConnector(null);
      return;
    }
    lastTopoReturnTargetRef.current = null;
    setComposerOpen(true);
    setComposerTargetPickMode(false);
    if (!writeBlocked) {
      if (delegationMode) {
        if (activeBoundaryPort && !activeBoundaryPort.port.readOnlyReason) {
          setLockedSourceKey(activeBoundaryPort.key);
        } else {
          setLockedSourceKey(null);
        }
      } else if (activeInstance) {
        const origins = activeInstance.ports.filter((p) => p.isAssemblyOrigin);
        const firstWritableOrigin = origins.find((p) => !p.port.readOnlyReason) ?? null;
        if (
          !lockedSource ||
          lockedSource.port.endpoint.context !== activeInstance.instance.path ||
          Boolean(lockedSource.port.readOnlyReason)
        ) {
          setLockedSourceKey(firstWritableOrigin ? firstWritableOrigin.key : null);
        }
      }
      setComposerFocusSeq((n) => n + 1);
    } else {
      setLockedSourceKey(null);
    }
  };

  const selectTargetPort = (
    targetView: AssemblyPortView,
    replaceConn: AssemblyConnectorView | null = null,
  ) => {
    if (!lockedSource) return;
    setSelectedTargetKey(targetView.key);
    setReplaceConnector(replaceConn);
    if (!connectorNameTouched) {
      const stem = delegationMode
        ? `Del_${lockedSource.portName}_${targetView.contextName}`
        : `Asm_${lockedSource.contextName}_${targetView.contextName}_${lockedSource.portName}`;
      setConnectorName(
        replaceConn
          ? replaceConn.shortName
          : suggestUniqueShortName(stem, existingConnectorNames, 'Connection'),
      );
    }
  };

  // Esc steps back cleanly: active drag -> target -> candidate picker -> expanded topology group -> mobile rail drawer
  const handleWorkspaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    if (draggingSourceKey) {
      event.preventDefault();
      event.stopPropagation();
      setDraggingSourceKey(null);
    } else if (selectedTargetKey) {
      event.preventDefault();
      event.stopPropagation();
      setSelectedTargetKey(null);
      setReplaceConnector(null);
    } else if (composerOpen) {
      event.preventDefault();
      event.stopPropagation();
      if (lockedSourceKey && !composerTargetPickMode) {
        unlockSource();
      } else {
        setComposerOpen(false);
        unlockSource();
        queueTopoFocusRestore();
      }
    } else if (expandedEdgeId || expandedUnconnected) {
      event.preventDefault();
      event.stopPropagation();
      const focusNavFallback = delegationMode
        ? activeBoundaryPort
          ? `focus::${activeBoundaryPort.key}`
          : null
        : activeInstance
          ? `focus::${activeInstance.instance.path}`
          : null;
      const returnNavId = expandedEdgeId ?? focusNavFallback;
      setExpandedEdgeId(null);
      setExpandedUnconnected(false);
      if (returnNavId) {
        queueTopoFocusRestore({ kind: 'nav-id', navId: returnNavId });
      } else {
        queueTopoFocusRestore();
      }
    } else if (mobileRailOpen) {
      event.preventDefault();
      event.stopPropagation();
      onCloseMobileRail();
      document.querySelector<HTMLElement>('[data-testid="sched-mobile-rail-toggle"]')?.focus?.();
    }
  };

  const handleRailKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    const container = railRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-rail-item="true"]'));
    const idx = items.indexOf(event.currentTarget);
    if (idx < 0 || items.length === 0) return;
    let nextIdx = idx;
    if (event.key === 'ArrowDown') nextIdx = Math.min(items.length - 1, idx + 1);
    else if (event.key === 'ArrowUp') nextIdx = Math.max(0, idx - 1);
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = items.length - 1;
    if (nextIdx !== idx) {
      event.preventDefault();
      setActiveRailIndex(nextIdx);
      items[nextIdx].focus();
      items[nextIdx].scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  };

  const focusConnectorSlot = (row: number, col: number) => {
    setActiveConnectorSlot({ row, col });
    const container = connectorsListRef.current;
    if (!container) return;
    const targetBtn = container.querySelector<HTMLElement>(
      `[data-conn-row="${row}"][data-conn-col="${col}"]`,
    );
    if (!targetBtn) return;
    const focusable =
      targetBtn instanceof HTMLButtonElement && targetBtn.disabled
        ? (targetBtn.closest<HTMLElement>('.disabled-tooltip-wrap') ?? targetBtn)
        : targetBtn;
    focusable.focus();
    focusable.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const handleConnectorSlotKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    row: number,
    col: number,
    rowCount: number,
  ) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusConnectorSlot(Math.min(rowCount - 1, row + 1), 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusConnectorSlot(Math.max(0, row - 1), 0);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusConnectorSlot(0, 0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusConnectorSlot(Math.max(0, rowCount - 1), 0);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusConnectorSlot(row, Math.min(2, col + 1));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusConnectorSlot(row, Math.max(0, col - 1));
    }
  };

  const handleCandidateKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const container = rightBodyRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-right-port-row]'));
    const idx = items.indexOf(event.currentTarget);
    if (idx < 0) return;
    const nextIdx = event.key === 'ArrowDown' ? idx + 1 : idx - 1;
    if (nextIdx >= 0 && nextIdx < items.length) {
      event.preventDefault();
      items[nextIdx].focus();
    }
  };

  const railQuery = railSearch.trim().toLowerCase();
  const rightQuery = rightSearch.trim().toLowerCase();

  const filteredRailInstances = useMemo(() => {
    return model.instances.filter((inst) => {
      if (initialInstanceFilter && inst.instance.path !== initialInstanceFilter) return false;
      if (!railQuery) return true;
      const hay = [
        inst.shortName,
        inst.typeName,
        inst.instance.path,
        ...inst.ports.map((p) => `${p.portName} ${p.interfaceName}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(railQuery);
    });
  }, [model.instances, initialInstanceFilter, railQuery]);

  useLayoutEffect(() => {
    const scroller = railScrollRef.current;
    if (!scroller || !model.available) return;
    if (
      explicitInstanceScrollRequest &&
      explicitInstanceScrollRequest.seq !== lastHandledInstanceScrollSeqRef.current
    ) {
      const targetPath = explicitInstanceScrollRequest.instancePath;
      if (!delegationMode) {
        const targetRow = Array.from(
          scroller.querySelectorAll<HTMLElement>('[data-instance-group]'),
        ).find((el) => el.dataset.instanceGroup === targetPath);
        if (targetRow) {
          lastHandledInstanceScrollSeqRef.current = explicitInstanceScrollRequest.seq;
          didRestoreRailScrollRef.current = true;
          const scrollerRect = scroller.getBoundingClientRect();
          const rowRect = targetRow.getBoundingClientRect();
          if (scrollerRect.height > 0 && rowRect.height > 0) {
            if (rowRect.top < scrollerRect.top) {
              scroller.scrollTop = Math.max(
                0,
                scroller.scrollTop - (scrollerRect.top - rowRect.top) - 4,
              );
            } else if (rowRect.bottom > scrollerRect.bottom) {
              scroller.scrollTop += rowRect.bottom - scrollerRect.bottom + 4;
            }
          }
          targetRow.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          navMemory.patchScheduling(navProjectKey, { assemblyRailScrollTop: scroller.scrollTop });
          onExplicitScrollConsumedRef.current?.(explicitInstanceScrollRequest.seq);
          return;
        }
      }
      // Only discard the scroll request without a DOM row if the target truly does not exist
      // in the full assembly projection (stale reference); otherwise wait for composition/filter sync.
      const existsInProjection = Boolean(
        c.assemblyProjection?.instances.some((inst) => inst.path === targetPath),
      );
      if (!existsInProjection) {
        lastHandledInstanceScrollSeqRef.current = explicitInstanceScrollRequest.seq;
        onExplicitScrollConsumedRef.current?.(explicitInstanceScrollRequest.seq);
      }
      return;
    }
    if (!didRestoreRailScrollRef.current) {
      didRestoreRailScrollRef.current = true;
      const latestSavedTop = navMemory.getScheduling(navProjectKey)?.assemblyRailScrollTop ?? 0;
      if (latestSavedTop > 0) {
        scroller.scrollTop = latestSavedTop;
      }
    }
  }, [
    model.available,
    c.assemblyProjection,
    delegationMode,
    explicitInstanceScrollRequest,
    filteredRailInstances,
    navMemory,
    navProjectKey,
  ]);

  const filteredBoundaryPorts = useMemo(() => {
    if (!railQuery) return model.boundaryPorts;
    return model.boundaryPorts.filter((p) =>
      `${p.portName} ${p.port.endpoint.port} ${p.interfaceName} ${p.port.interface}`
        .toLowerCase()
        .includes(railQuery),
    );
  }, [model.boundaryPorts, railQuery]);

  // Origin ports available in the composer for the active instance (or all instances if none on active)
  const composerOriginPorts = useMemo(() => {
    if (delegationMode) return model.boundaryPorts;
    const instOrigins = activeInstance
      ? activeInstance.ports.filter((p) => p.isAssemblyOrigin)
      : [];
    if (instOrigins.length > 0) return instOrigins;
    return model.internalPorts.filter((p) => p.isAssemblyOrigin);
  }, [delegationMode, model.boundaryPorts, model.internalPorts, activeInstance]);

  const disambiguationByPath = useMemo(
    () => computeDisambiguationPaths(model.instances.map((inst) => inst.instance.path)),
    [model.instances],
  );

  const formatContextDisplay = (contextPath: string, fallbackShortName: string) =>
    formatDisambiguatedContext(contextPath, fallbackShortName, disambiguationByPath);

  // Target candidates for the composer (actionable statuses sorted first when fresh)
  const sortedCandidatePorts = useMemo(() => {
    const ports: AssemblyPortView[] = [];
    for (const inst of model.instances) {
      const disambig = disambiguationByPath.get(inst.instance.path) ?? '';
      const ctxDisplay = formatDisambiguatedContext(
        inst.instance.path,
        inst.shortName,
        disambiguationByPath,
      );
      for (const p of inst.ports) {
        if (rightQuery) {
          const hay = [
            inst.shortName,
            inst.typeName,
            inst.instance.path,
            disambig,
            ctxDisplay,
            p.port.endpoint.context,
            p.port.endpoint.port,
            p.portName,
            p.interfaceName,
            p.port.interface,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(rightQuery)) continue;
        }
        if (onlyConnectable && lockedSource) {
          if (!candidatesFresh) continue;
          const cand = candidatesState.items.get(p.key);
          if (!cand) continue;
          if (cand.status !== 'connectable') {
            const repl = model.selectedComposition
              ? findReplaceableConnector(
                  model,
                  {
                    composition: model.selectedComposition,
                    delegation: delegationMode,
                    from: lockedSource.port.endpoint,
                    replace: null,
                  },
                  p.port.endpoint,
                  cand,
                )
              : null;
            if (!repl) continue;
          }
        }
        ports.push(p);
      }
    }
    if (lockedSource && candidatesFresh) {
      const rank = (p: AssemblyPortView) => {
        const cand = candidatesState.items.get(p.key);
        if (!cand) return 3;
        if (cand.status === 'connectable') return 0;
        if (cand.status === 'connected') return 1;
        return 2;
      };
      ports.sort((a, b) => rank(a) - rank(b));
    }
    return ports;
  }, [
    model,
    disambiguationByPath,
    rightQuery,
    onlyConnectable,
    lockedSource,
    candidatesFresh,
    candidatesState.items,
    delegationMode,
  ]);

  const focusInstancePath = activeInstance?.instance.path ?? null;
  const focusBoundaryPortKey = activeBoundaryPort?.key ?? null;
  const topologyModel = useMemo(
    () =>
      buildFocusedTopologyModel(model, {
        delegationMode,
        focusInstancePath,
        focusBoundaryPortKey,
      }),
    [model, delegationMode, focusInstancePath, focusBoundaryPortKey],
  );

  // Resolve pending connector locate synchronously during render once topology reflects target focus
  if (pendingConnectorLocate && topologyModel) {
    const { connectorPath, externalSeq } = pendingConnectorLocate;
    const edgeId = topologyModel.edgeIdByConnectorPath.get(connectorPath) ?? null;
    if (edgeId) {
      setExpandedEdgeId(edgeId);
      setExpandedUnconnected(false);
      setHighlightedConnectorPath(connectorPath);
      setPendingConnectorLocate(null);
      setConnectorScrollEffect((prev) => ({
        connectorPath,
        externalSeq,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    } else {
      const existsInProjection = Boolean(
        c.assemblyProjection?.connectors.some((conn) => conn.path === connectorPath),
      );
      if (!existsInProjection && model.available) {
        setPendingConnectorLocate(null);
        if (externalSeq !== null) {
          setConnectorScrollEffect((prev) => ({
            connectorPath,
            externalSeq,
            nonce: (prev?.nonce ?? 0) + 1,
          }));
        }
      }
    }
  }

  useEffect(() => {
    if (!connectorScrollEffect) return;
    if (connectorScrollEffect.nonce === lastHandledConnectorScrollNonceRef.current) return;
    lastHandledConnectorScrollNonceRef.current = connectorScrollEffect.nonce;
    const { connectorPath, externalSeq } = connectorScrollEffect;
    if (externalSeq !== null) {
      onExplicitConnectorLocateConsumedRef.current?.(externalSeq);
    }
    const listEl = connectorsListRef.current;
    if (listEl) {
      const rowEl = Array.from(listEl.querySelectorAll<HTMLElement>('[data-connector-row]')).find(
        (node) => node.dataset.connectorRow === connectorPath,
      );
      rowEl?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }, [connectorScrollEffect]);

  const expandedTopologyEdge =
    expandedEdgeId && topologyModel ? (topologyModel.edgesById.get(expandedEdgeId) ?? null) : null;

  // Routes visible for the selected instance / boundary port (or all composition connectors)
  const visibleConnectors = useMemo(() => {
    const q = detailSearch.trim().toLowerCase();
    return model.connectors.filter((conn) => {
      if (connectorScope === 'instance') {
        if (delegationMode && activeBoundaryPort) {
          if (endpointKey(conn.connector.from) !== activeBoundaryPort.key) return false;
        } else if (!delegationMode && activeInstance) {
          const touches =
            conn.connector.from.context === activeInstance.instance.path ||
            conn.connector.to.context === activeInstance.instance.path;
          if (!touches) return false;
        }
        if (expandedTopologyEdge) {
          const inExpanded = expandedTopologyEdge.connectors.some(
            (item) => item.connector.connector.path === conn.connector.path,
          );
          if (!inExpanded) return false;
        } else if (selectedPeerContext) {
          const touchesPeer =
            conn.connector.from.context === selectedPeerContext ||
            conn.connector.to.context === selectedPeerContext;
          if (!touchesPeer) return false;
        }
      }
      if (!q) return true;
      const fromCtxLabel = formatDisambiguatedContext(
        conn.connector.from.context,
        conn.fromContextName,
        disambiguationByPath,
      );
      const toCtxLabel = formatDisambiguatedContext(
        conn.connector.to.context,
        conn.toContextName,
        disambiguationByPath,
      );
      const hay = [
        conn.shortName,
        conn.connector.path,
        conn.connector.from.context,
        conn.connector.to.context,
        fromCtxLabel,
        toCtxLabel,
        conn.fromContextName,
        conn.fromPortName,
        conn.toContextName,
        conn.toPortName,
        conn.interfaceName,
        conn.kind,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    model.connectors,
    connectorScope,
    delegationMode,
    activeBoundaryPort,
    activeInstance,
    expandedTopologyEdge,
    selectedPeerContext,
    detailSearch,
    disambiguationByPath,
  ]);

  // Related execution sequence events for the active instance
  const relatedEvents = useMemo(() => {
    if (!activeInstance) return [];
    return model.allEvents.filter((ev) => ev.instance === activeInstance.instance.path);
  }, [model.allEvents, activeInstance]);

  const buildConnectRequest = (): AssemblyChange | null => {
    if (!lockedSource || !selectedTarget || !model.selectedComposition) return null;
    const trimmed = connectorName.trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(trimmed)) return null;
    return {
      connect: {
        query: {
          composition: model.selectedComposition,
          delegation: delegationMode,
          from: lockedSource.port.endpoint,
          replace: replaceConnector?.connector.path ?? null,
        },
        to: selectedTarget.port.endpoint,
        name: trimmed,
      },
    };
  };

  const handlePreviewConnection = async () => {
    const req = buildConnectRequest();
    if (!req || !lockedSource || !selectedTarget) return;
    setBusyAction(true);
    try {
      const preview = await c.previewAssemblyChange(req);
      setConnPreview({
        request: req,
        preview,
        from: lockedSource.port.endpoint,
        to: selectedTarget.port.endpoint,
        replaceConnector,
      });
    } catch (error) {
      c.setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDirectConnect = async () => {
    const req = buildConnectRequest();
    if (!req || !lockedSource || !selectedTarget) return;
    setBusyAction(true);
    try {
      const outcome = await c.applyAssemblyChange(req, {
        revision: null,
        label: connectorName.trim(),
      });
      if (outcome) {
        setHighlightedConnectorPath(outcome.result.path);
        setSelectedTargetKey(null);
        setReplaceConnector(null);
        setConnectorNameTouched(false);
      }
    } catch (error) {
      c.setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDragConnectToTarget = async (
    sourcePort: AssemblyPortView,
    targetPort: AssemblyPortView,
  ) => {
    if (!model.selectedComposition || writeBlocked) return;
    if (sourcePort.port.readOnlyReason || targetPort.port.readOnlyReason) {
      const reason = sourcePort.port.readOnlyReason
        ? text(sourcePort.port.readOnlyReason)
        : targetPort.port.readOnlyReason
          ? text(targetPort.port.readOnlyReason)
          : null;
      if (reason) c.setNotice({ tone: 'warning', text: reason });
      return;
    }
    const stem = delegationMode
      ? `Del_${sourcePort.portName}_${targetPort.contextName}`
      : `Asm_${sourcePort.contextName}_${targetPort.contextName}_${sourcePort.portName}`;
    const suggestedName = suggestUniqueShortName(stem, existingConnectorNames, 'Connection');
    setLockedSourceKey(sourcePort.key);
    setSelectedTargetKey(targetPort.key);
    setReplaceConnector(null);
    setConnectorName(suggestedName);
    setConnectorNameTouched(false);
    const req: AssemblyChange = {
      connect: {
        query: {
          composition: model.selectedComposition,
          delegation: delegationMode,
          from: sourcePort.port.endpoint,
          replace: null,
        },
        to: targetPort.port.endpoint,
        name: suggestedName,
      },
    };
    setBusyAction(true);
    try {
      const preview = await c.previewAssemblyChange(req);
      setConnPreview({
        request: req,
        preview,
        from: sourcePort.port.endpoint,
        to: targetPort.port.endpoint,
        replaceConnector: null,
      });
    } catch (error) {
      c.setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDropSourceToBlank = (
    sourcePort: AssemblyPortView,
    returnTarget?: TopologyFocusReturnTarget | null,
  ) => {
    if (writeBlocked || sourcePort.port.readOnlyReason) {
      const reason = sourcePort.port.readOnlyReason
        ? text(sourcePort.port.readOnlyReason)
        : writeBlockedReason;
      if (reason) c.setNotice({ tone: 'warning', text: reason });
      return;
    }
    lastTopoReturnTargetRef.current = returnTarget ?? {
      kind: 'port-action',
      portKey: sourcePort.key,
      action: 'connect',
    };
    lockSourcePort(sourcePort, true);
  };

  const handleFocusPeerInstance = (peerContextPath: string) => {
    if (delegationMode && activeBoundaryPort) {
      setFocusHistory((prev) => [
        ...prev.slice(-9),
        {
          composition: selectedComposition,
          delegationMode: true,
          instancePath: activeInstance?.instance.path ?? null,
          boundaryPortKey: activeBoundaryPort.key,
          shortName: activeBoundaryPort.portName,
        },
      ]);
      onChangeDelegationMode(false);
      setLockedSourceKey(null);
    } else if (activeInstance && activeInstance.instance.path !== peerContextPath) {
      setFocusHistory((prev) => [
        ...prev.slice(-9),
        {
          composition: selectedComposition,
          delegationMode: false,
          instancePath: activeInstance.instance.path,
          boundaryPortKey: null,
          shortName: activeInstance.shortName,
        },
      ]);
    }
    setRememberedInstancePath(peerContextPath);
    navMemory.patchScheduling(navProjectKey, { selectedInstancePath: peerContextPath });
    onSelectInstancePath(peerContextPath);
    setSelectedPeerContext(null);
    setExpandedEdgeId(null);
    setExpandedUnconnected(false);
    setDraggingSourceKey(null);
    setSelectedTargetKey(null);
    setReplaceConnector(null);
  };

  const handleFocusBack = () => {
    if (focusHistory.length === 0) return;
    const prev = focusHistory[focusHistory.length - 1];
    setFocusHistory((list) => list.slice(0, -1));
    if (prev.composition && prev.composition !== selectedComposition) {
      onChangeComposition(prev.composition);
    }
    if (prev.delegationMode !== delegationMode) {
      onChangeDelegationMode(prev.delegationMode);
    }
    if (prev.delegationMode) {
      setBoundaryFocus(prev.boundaryPortKey);
    } else if (prev.instancePath) {
      setRememberedInstancePath(prev.instancePath);
      navMemory.patchScheduling(navProjectKey, { selectedInstancePath: prev.instancePath });
      onSelectInstancePath(prev.instancePath);
    }
    setSelectedPeerContext(null);
    setExpandedEdgeId(null);
    setExpandedUnconnected(false);
    setDraggingSourceKey(null);
  };

  const handleSelectConnectorFromList = (conn: AssemblyConnectorView) => {
    setHighlightedConnectorPath(conn.connector.path);
    const directEdgeId = topologyModel?.edgeIdByConnectorPath.get(conn.connector.path) ?? null;
    if (directEdgeId) {
      setExpandedEdgeId(directEdgeId);
      setExpandedUnconnected(false);
      return;
    }

    // Cross-center sync ("All connections" clicking a connector outside the current 1-hop graph):
    // deterministically resolve owning composition, delegationMode & focus, clear stale state,
    // switch center, and expand/highlight/scroll the target aggregated edge in the new topology.
    const boundaryKeys = new Set(model.boundaryPorts.map((p) => p.key));
    const target = resolveConnectorFocusTarget(conn.connector, {
      instances: model.instances.map((i) => i.instance),
      boundaryPortKeys: boundaryKeys,
      preferredInstancePath: activeInstance?.instance.path ?? null,
      preferredDelegationMode: delegationMode,
    });

    setRailSearch('');
    setSelectedPeerContext(null);
    setExpandedEdgeId(null);
    setExpandedUnconnected(false);
    setDraggingSourceKey(null);
    setLocateResetSeq((n) => n + 1);

    if (target.composition && target.composition !== selectedComposition) {
      onChangeComposition(target.composition);
    }
    if (target.delegationMode !== delegationMode) {
      onChangeDelegationMode(target.delegationMode);
    }
    if (target.delegationMode) {
      setBoundaryFocus(target.focusBoundaryPortKey);
    } else if (target.focusInstancePath) {
      setRememberedInstancePath(target.focusInstancePath);
      navMemory.patchScheduling(navProjectKey, { selectedInstancePath: target.focusInstancePath });
      onSelectInstancePath(target.focusInstancePath);
    }
    setPendingConnectorLocate({
      connectorPath: conn.connector.path,
      externalSeq: null,
    });
  };

  const locateByPath = (path: string | null | undefined) => {
    if (!path) return;
    const id = model.objectIdByPath.get(path);
    if (id) {
      void c.selectObject(id);
    } else {
      c.openDocument({ kind: 'configuration' });
    }
  };

  const copyTextQuietly = (value: string) => {
    void navigator.clipboard?.writeText(value).catch(() => {});
  };

  const delegationFlowText = (portView: AssemblyPortView) => {
    if (portView.interfaceKind === 'SR') {
      return portView.port.direction === 'P'
        ? t('editor.sched.assembly.flowInnerToOuter')
        : t('editor.sched.assembly.flowOuterToInner');
    }
    if (portView.interfaceKind === 'CS') {
      return portView.port.direction === 'P'
        ? t('editor.sched.assembly.callOuterToInner')
        : t('editor.sched.assembly.callInnerToOuter');
    }
    return t('editor.sched.assembly.wireDelegation');
  };

  const renderCandidateRow = (portView: AssemblyPortView) => {
    const isSelected = selectedTargetKey === portView.key;
    const cand = candidatesFresh ? candidatesState.items.get(portView.key) : null;
    const isPending = Boolean(lockedSource && candidatesLoading);
    const rawStatus: 'idle' | 'pending' | 'connectable' | 'connected' | 'blocked' = !lockedSource
      ? 'idle'
      : isPending
        ? 'pending'
        : cand
          ? cand.status
          : 'pending';
    const portReadOnlyText = portView.port.readOnlyReason
      ? text(portView.port.readOnlyReason)
      : null;
    const status: 'idle' | 'pending' | 'connectable' | 'connected' | 'blocked' =
      rawStatus === 'connectable' && portReadOnlyText ? 'blocked' : rawStatus;

    const replaceable =
      lockedSource && cand && model.selectedComposition && !portReadOnlyText
        ? findReplaceableConnector(
            model,
            {
              composition: model.selectedComposition,
              delegation: delegationMode,
              from: lockedSource.port.endpoint,
              replace: null,
            },
            portView.port.endpoint,
            cand,
          )
        : null;

    const existingConnected =
      status === 'connected' && cand ? (model.connectorByPath.get(cand.objectPath) ?? null) : null;

    const reasonText = (cand?.reason ? text(cand.reason) : null) ?? portReadOnlyText;
    const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;
    const candidateContextDisplay = formatContextDisplay(
      portView.port.endpoint.context,
      portView.contextName,
    );

    return (
      <div
        key={portView.key}
        className={`asm-port-row${isSelected ? ' is-selected' : ''}${status === 'blocked' ? ' is-blocked' : ''}`}
      >
        <Button
          variant="ghost"
          className="asm-port-row-trigger"
          icon={
            status === 'blocked' ? (
              <Ban size={12} className="asm-blocked-icon" aria-hidden="true" />
            ) : status === 'connected' ? (
              <Check size={12} className="asm-connected-icon" aria-hidden="true" />
            ) : undefined
          }
          data-right-port-key={portView.key}
          data-right-port-row="true"
          data-candidate-status={status}
          data-testid={`asm-right-port-${portView.contextName}-${portView.portName}`}
          aria-disabled={status === 'blocked' && !replaceable ? true : undefined}
          onKeyDown={(e) => {
            handleCandidateKeyDown(e);
            if (e.key === 'Enter' || e.key === ' ') {
              if (status === 'connectable') {
                e.preventDefault();
                selectTargetPort(portView, null);
              } else if (replaceable) {
                e.preventDefault();
                selectTargetPort(portView, replaceable);
              }
            }
          }}
          onClick={() => {
            if (status === 'connectable') {
              selectTargetPort(portView, null);
            } else if (status === 'connected' && existingConnected) {
              setHighlightedConnectorPath(existingConnected.connector.path);
            } else if (status === 'blocked' && replaceable) {
              selectTargetPort(portView, replaceable);
            }
          }}
        >
          <span className="asm-port-row-body">
            <span className="asm-port-row-top">
              <span
                className="mono asm-port-name"
                title={`${portView.port.endpoint.context} · ${portView.port.endpoint.port}`}
              >
                {candidateContextDisplay} / {portView.portName}
              </span>
              <span className="asm-port-badges">
                <Badge tone="neutral">{roleText}</Badge>
                {status === 'connectable' ? (
                  <Badge tone="success">{t('editor.sched.assembly.statusConnectable')}</Badge>
                ) : status === 'connected' ? (
                  <Badge tone="info">{t('editor.sched.assembly.statusConnected')}</Badge>
                ) : status === 'blocked' ? (
                  <Badge tone="error" emphasis="inline">
                    {t('editor.sched.assembly.statusBlocked')}
                  </Badge>
                ) : status === 'pending' ? (
                  <Badge tone="warning" emphasis="inline">
                    {t('editor.sched.assembly.statusPending')}
                  </Badge>
                ) : null}
              </span>
            </span>

            <span className="asm-port-row-meta mono">
              <span title={portView.port.interface} className="sched-wrap-text">
                {portView.interfaceName || '—'}
              </span>
              {portView.queueLengthSummary ? (
                <span className="asm-port-flow-tag">{portView.queueLengthSummary}</span>
              ) : null}
            </span>
          </span>
        </Button>

        {/* Always-visible inline rejection reason (zh-CN & en) */}
        {status === 'blocked' && reasonText ? (
          <div
            className="asm-candidate-reason"
            data-testid={`asm-reject-reason-${portView.contextName}-${portView.portName}`}
          >
            <span className="asm-candidate-reason-text">{reasonText}</span>
            <div className="asm-candidate-reason-actions">
              {replaceable && !writeBlocked ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="gw-mini-btn"
                  icon={<RefreshCw size={11} aria-hidden="true" />}
                  data-testid={`asm-replace-btn-${portView.contextName}-${portView.portName}`}
                  onClick={() => selectTargetPort(portView, replaceable)}
                >
                  {t('editor.sched.assembly.replaceAction')}
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="gw-mini-btn"
                icon={<MapPin size={11} aria-hidden="true" />}
                data-testid={`asm-locate-iface-${portView.contextName}-${portView.portName}`}
                onClick={() =>
                  locateByPath(
                    cand?.objectPath || portView.port.interface || portView.port.endpoint.port,
                  )
                }
              >
                {replaceable
                  ? t('editor.sched.assembly.locateConnection')
                  : t('editor.sched.assembly.locateInterface')}
              </Button>
            </div>
          </div>
        ) : null}

        {status === 'connected' && existingConnected ? (
          <div className="asm-candidate-connected-actions">
            <Button
              variant="ghost"
              size="sm"
              className="gw-mini-btn"
              icon={<MapPin size={11} aria-hidden="true" />}
              onClick={() => setHighlightedConnectorPath(existingConnected.connector.path)}
            >
              {t('editor.sched.assembly.locateConnection')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="gw-mini-btn is-danger-ghost"
              icon={<Link2Off size={11} aria-hidden="true" />}
              disabled={writeBlocked}
              disabledReason={writeBlocked ? writeBlockedReason : undefined}
              data-testid={`asm-disconnect-cand-${existingConnected.shortName}`}
              onClick={() => setRemoveTarget({ kind: 'connector', connector: existingConnected })}
            >
              {t('editor.sched.assembly.disconnectAction')}
            </Button>
          </div>
        ) : null}
      </div>
    );
  };

  const renderLegacyPortsDisclosure = () => (
    <Section
      className="sched-sub-section asm-legacy-ports-wrap"
      data-testid="asm-legacy-ports-section"
    >
      <Disclosure
        defaultOpen={model.connectors.length === 0}
        className="asm-legacy-disclosure"
        label={t('editor.sched.assembly.legacyPortsToggle', { count: sched.ports.length })}
      >
        <div className="eng-table-wrap">
          <table className="eng-table">
            <thead>
              <tr>
                <th scope="col" className="col-swc-name">
                  {t('editor.sched.swcColumn')}
                </th>
                <th scope="col" className="col-port-name">
                  {t('editor.sched.portColumn')}
                </th>
                <th scope="col" className="col-port-dir">
                  {t('editor.overview.direction')}
                </th>
                <th scope="col">{t('editor.sched.boundObject')}</th>
                <th scope="col" className="col-port-runnable">
                  Runnable
                </th>
                <th scope="col" className="col-port-jump">
                  {t('editor.comm.routeAction')}
                </th>
              </tr>
            </thead>
            <tbody>
              {sched.ports.length ? (
                sched.ports.map((row) => (
                  <tr key={row.id} data-port-row={row.id}>
                    <td className="mono cell-strong" title={row.swcName}>
                      <span className="sched-wrap-text">{row.swcName}</span>
                    </td>
                    <td className="mono" title={row.portName}>
                      <span className="sched-wrap-text">{row.portName}</span>
                    </td>
                    <td className="cell-nowrap">
                      <Badge tone="neutral">{row.direction}</Badge>
                    </td>
                    <td className="mono secondary" title={row.targetLabel}>
                      {row.targetLabel}
                    </td>
                    <td className="mono secondary" title={row.runnableName}>
                      {row.runnableName}
                    </td>
                    <td className="cell-nowrap">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="comm-locate-btn"
                        onClick={() => onLocateLegacyPort(row)}
                      >
                        {t('action.locate')} →
                      </Button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="empty-table-cell">
                    {t('editor.sched.noPorts')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Disclosure>
    </Section>
  );

  // Fallback when assembly projection is unavailable
  if (!model.available) {
    return (
      <div ref={shellRef} className="sched-fallback-shell" data-testid="port-assembly-panel">
        <div className="sched-md-inner">
          <div className="gw-empty-box">
            <p>{t('editor.sched.assembly.projectionUnavailable')}</p>
          </div>
          {renderLegacyPortsDisclosure()}
        </div>
      </div>
    );
  }

  const activeInstanceConnectorsCount = activeInstance
    ? (connectorCountByInstance.get(activeInstance.instance.path) ?? 0)
    : 0;
  const activeInstanceIsApplication = Boolean(
    activeInstance &&
    (!activeInstance.typeInfo || activeInstance.typeInfo.kind === 'APPLICATION-SW-COMPONENT-TYPE'),
  );
  const activeInstanceNeedsMapping = checkInstanceNeedsEcuRteMapping(
    activeInstance?.instance,
    relatedEvents,
    c.projection,
    c.assemblyProjection,
    activeInstance?.typeInfo?.kind ?? null,
  );

  return (
    <div
      ref={shellRef}
      className={`sched-md-shell asm-md-shell is-tier-${layoutTier === 'wide-split' ? 'wide' : layoutTier === 'medium-tabs' ? 'medium' : 'drawer'}${narrowLayout ? ' is-narrow' : ''}`}
      data-layout-tier={layoutTier}
      data-testid="port-assembly-panel"
      onKeyDown={handleWorkspaceKeyDown}
    >
      {/* Left Master Rail: Search + Assembly/Delegation switch + Instances or Boundary Ports */}
      <aside
        ref={railRef}
        className={`sched-md-aside${mobileRailOpen ? ' is-open' : ''}`}
        aria-label={
          delegationMode
            ? t('editor.sched.assembly.boundarySection')
            : t('editor.sched.assembly.instancesSection')
        }
        data-testid="asm-left-pane"
      >
        <div className="sched-rail-search">
          <Search size={13} className="sched-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="sched-search-input"
            value={railSearch}
            onChange={(e) => setRailSearch(e.target.value)}
            placeholder={t('editor.sched.assembly.searchInstancePlaceholder')}
            aria-label={t('editor.sched.assembly.searchLeftPlaceholder')}
            data-testid="asm-left-search"
          />
        </div>

        <div
          className="seg-group asm-rail-mode"
          role="tablist"
          aria-label={t('editor.sched.assembly.modeLabel')}
        >
          <Button
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={!delegationMode}
            className={`seg-btn${!delegationMode ? ' active' : ''}`}
            data-testid="asm-mode-assembly"
            onClick={() => {
              onChangeDelegationMode(false);
              setLockedSourceKey(null);
              setSelectedTargetKey(null);
              setReplaceConnector(null);
            }}
          >
            {t('editor.sched.assembly.modeAssembly')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={delegationMode}
            className={`seg-btn${delegationMode ? ' active' : ''}`}
            data-testid="asm-mode-delegation"
            onClick={() => {
              onChangeDelegationMode(true);
              setLockedSourceKey(null);
              setSelectedTargetKey(null);
              setReplaceConnector(null);
            }}
          >
            {t('editor.sched.assembly.modeDelegation')}
          </Button>
        </div>

        <div
          ref={railScrollRef}
          className="sched-rail-scroll"
          data-testid="asm-rail-list"
          onScroll={(event) => {
            navMemory.patchScheduling(navProjectKey, {
              assemblyRailScrollTop: event.currentTarget.scrollTop,
            });
          }}
        >
          <div className="sched-rail-section">
            {delegationMode
              ? t('editor.sched.assembly.boundarySection')
              : t('editor.sched.assembly.instancesSection')}
          </div>

          {delegationMode ? (
            filteredBoundaryPorts.length > 0 ? (
              filteredBoundaryPorts.map((portView, idx) => {
                const isActive = activeBoundaryPort?.key === portView.key;
                const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;
                const rovingTabIndex =
                  idx === Math.min(activeRailIndex, filteredBoundaryPorts.length - 1) ? 0 : -1;
                const selectBoundaryItem = () => {
                  setActiveRailIndex(idx);
                  setBoundaryFocus(portView.key);
                  setConnectorScope('instance');
                  setSelectedPeerContext(null);
                  setExpandedEdgeId(null);
                  setExpandedUnconnected(false);
                  setDraggingSourceKey(null);
                  if (!writeBlocked && !portView.port.readOnlyReason) {
                    lockSourcePort(portView);
                  }
                  onCloseMobileRail();
                };
                return (
                  <Button
                    key={portView.key}
                    variant="ghost"
                    tabIndex={rovingTabIndex}
                    icon={<GitFork size={14} aria-hidden="true" />}
                    data-rail-item="true"
                    data-left-port-key={portView.key}
                    data-testid={`asm-left-port-${portView.contextName}-${portView.portName}`}
                    aria-pressed={lockedSourceKey === portView.key}
                    aria-current={isActive ? 'true' : undefined}
                    className={`sched-rail-item is-icon-purple${isActive ? ' is-active' : ''}`}
                    onFocus={() => setActiveRailIndex(idx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        selectBoundaryItem();
                        return;
                      }
                      handleRailKeyDown(e);
                    }}
                    onClick={selectBoundaryItem}
                  >
                    <span className="sched-rail-copy">
                      <strong className="mono sched-wrap-text" title={portView.port.endpoint.port}>
                        {portView.portName}
                      </strong>
                      <small className="sched-wrap-text">
                        {roleText} · {delegationFlowText(portView)}
                      </small>
                    </span>
                    <Badge tone="neutral" className="sched-rail-badge mono">
                      {portView.connectionCount}
                    </Badge>
                  </Button>
                );
              })
            ) : (
              <div className="sched-empty-state">{t('editor.sched.assembly.noBoundaryPorts')}</div>
            )
          ) : filteredRailInstances.length > 0 ? (
            filteredRailInstances.map((inst, idx) => {
              const isActive = activeInstance?.instance.path === inst.instance.path;
              const connCount = connectorCountByInstance.get(inst.instance.path) ?? 0;
              const disambig = disambiguationByPath?.get(inst.instance.path) ?? null;
              const accessibleName = formatInstanceAccessibleName(
                inst.shortName,
                inst.typeName,
                disambig,
              );
              const rovingTabIndex =
                idx === Math.min(activeRailIndex, filteredRailInstances.length - 1) ? 0 : -1;
              const selectInstanceItem = () => {
                setActiveRailIndex(idx);
                setRememberedInstancePath(inst.instance.path);
                navMemory.patchScheduling(navProjectKey, {
                  selectedInstancePath: inst.instance.path,
                });
                onSelectInstancePath(inst.instance.path);
                setConnectorScope('instance');
                setSelectedPeerContext(null);
                setExpandedEdgeId(null);
                setExpandedUnconnected(false);
                setDraggingSourceKey(null);
                setSelectedTargetKey(null);
                setReplaceConnector(null);
                if (composerOpen && lockedSourceKey) {
                  const firstOrigin = inst.ports.find(
                    (p) => p.isAssemblyOrigin && !p.port.readOnlyReason,
                  );
                  setLockedSourceKey(firstOrigin?.key ?? null);
                }
              };
              return (
                <Button
                  key={inst.instance.path}
                  variant="ghost"
                  tabIndex={rovingTabIndex}
                  icon={<GitFork size={14} aria-hidden="true" />}
                  data-rail-item="true"
                  data-instance-group={inst.instance.path}
                  data-testid={`asm-instance-item-${inst.shortName}`}
                  aria-label={accessibleName}
                  aria-current={isActive ? 'true' : undefined}
                  className={`sched-rail-item is-icon-purple${isActive ? ' is-active' : ''}`}
                  onFocus={() => setActiveRailIndex(idx)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectInstanceItem();
                      return;
                    }
                    handleRailKeyDown(e);
                  }}
                  onClick={selectInstanceItem}
                >
                  <span className="sched-rail-copy">
                    <strong className="mono sched-wrap-text" title={inst.instance.path}>
                      {inst.shortName}
                    </strong>
                    <small className="sched-wrap-text" title={inst.instance.typePath}>
                      {disambig ? `${disambig} · ` : ''}
                      {inst.typeName}
                      {inst.sharedInstanceCount > 1 ? ` · ${inst.sharedInstanceCount}` : ''}
                    </small>
                  </span>
                  <Badge tone="neutral" className="sched-rail-badge mono">
                    {connCount}
                  </Badge>
                </Button>
              );
            })
          ) : (
            <div className="sched-empty-state">{t('editor.sched.master.noMatches')}</div>
          )}
        </div>
      </aside>

      {mobileRailOpen ? (
        <div className="sched-mobile-backdrop" aria-hidden="true" onClick={onCloseMobileRail} />
      ) : null}

      {/* Right Detail Canvas */}
      <div className="sched-md-main">
        <div className="sched-md-inner">
          {/* Compact Composition Bar & Authoring CTAs */}
          <FilterBar className="asm-top-bar" data-testid="asm-top-bar">
            <div className="asm-comp-select-group">
              <label className="asm-comp-label" htmlFor="asm-composition-select">
                {t('editor.sched.assembly.compositionLabel')}
              </label>
              {model.compositions.length > 0 ? (
                <SelectField
                  id="asm-composition-select"
                  name="asm-composition-select"
                  value={selectedComposition}
                  options={model.compositions.map((comp) => ({
                    value: comp,
                    label: comp,
                  }))}
                  onValueChange={(next) => {
                    setRememberedInstancePath(null);
                    onChangeComposition(next);
                    setLockedSourceKey(null);
                    setSelectedTargetKey(null);
                    setReplaceConnector(null);
                  }}
                  className="asm-comp-select"
                  placeholder={t('editor.common.select')}
                />
              ) : (
                <span className="mono secondary">{t('editor.sched.assembly.noComposition')}</span>
              )}
              <div className="asm-stat-pills" data-testid="asm-stats-pills">
                <Badge tone="neutral">
                  {t('editor.sched.assembly.statInstances', { count: model.stats.instanceCount })}
                </Badge>
                <Badge tone="info">
                  {t('editor.sched.assembly.statConnectors', { count: model.stats.connectorCount })}
                </Badge>
                <Badge tone={model.stats.pendingCount > 0 ? 'warning' : 'success'}>
                  {t('editor.sched.assembly.statPending', { count: model.stats.pendingCount })}
                </Badge>
                {model.stats.directlyInvokedEventCount > 0 ? (
                  <Badge
                    tone="neutral"
                    data-testid="asm-stat-directly-invoked"
                    title={t('editor.sched.master.directlyInvokedDesc')}
                  >
                    {t('editor.sched.assembly.statDirectlyInvoked', {
                      count: model.stats.directlyInvokedEventCount,
                    })}
                  </Badge>
                ) : null}
              </div>
            </div>

            <div className="asm-top-actions">
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus size={13} aria-hidden="true" />}
                disabled={addInstanceDisabled}
                disabledReason={addInstanceDisabled ? addInstanceReason : undefined}
                onClick={() => setAddInstanceMode('prototype')}
                data-testid="asm-add-instance-btn"
              >
                {t('editor.sched.assembly.addInstanceAction')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={<Link2 size={13} aria-hidden="true" />}
                disabled={addInstanceDisabled}
                disabledReason={addInstanceDisabled ? addInstanceReason : undefined}
                onClick={() => setAddInstanceMode('mapped')}
                data-testid="asm-add-mapped-instance-btn"
              >
                {t('editor.sched.assembly.addMappedInstanceAction')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus size={13} aria-hidden="true" />}
                disabled={addPortDisabled}
                disabledReason={addPortDisabled ? addPortReason : undefined}
                onClick={() => setAddPortOpen(true)}
                data-testid="asm-add-port-btn"
              >
                {t('editor.sched.assembly.addPortAction')}
              </Button>
            </div>
          </FilterBar>

          {initialInstanceFilter ? (
            <Banner
              tone="info"
              className="gw-notice-strip is-info sched-inline-alert"
              data-testid="asm-locate-filter-banner"
            >
              <div className="gw-notice-main">
                <MapPin size={14} className="gw-notice-icon" aria-hidden="true" />
                <div className="gw-notice-copy">
                  <span className="gw-notice-title">
                    {t('editor.sched.locateActiveBanner', {
                      target: shortPathName(initialInstanceFilter),
                    })}
                  </span>
                  <span className="gw-notice-desc mono" data-copy-role="data">
                    {initialInstanceFilter}
                  </span>
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="gw-mini-btn"
                icon={<X size={12} aria-hidden="true" />}
                onClick={onClearLocateFilter}
              >
                {t('editor.sched.clearTempFilter')}
              </Button>
            </Banner>
          ) : null}

          {model.readOnlyReason ? (
            <Banner
              tone="warning"
              className="gw-notice-strip is-warning sched-inline-alert"
              data-testid="asm-readonly-notice"
            >
              <div className="gw-notice-main">
                <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
                <span>{text(model.readOnlyReason)}</span>
              </div>
            </Banner>
          ) : null}

          {model.generationDiagnostics.length > 0 ? (
            <Banner
              tone="warning"
              className="gw-notice-strip is-warning sched-inline-alert"
              data-testid="asm-gen-diag-notice"
            >
              <div className="gw-notice-main">
                <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
                <div className="gw-notice-copy">
                  <span className="gw-notice-title">
                    {t('editor.sched.assembly.genDiagnosticsTitle', {
                      count: model.generationDiagnostics.length,
                    })}
                  </span>
                  <span className="gw-notice-desc" data-copy-role="diagnostic">
                    {model.generationDiagnostics
                      .slice(0, 3)
                      .map((d) => `${d.code}: ${text(d.message)}`)
                      .join(' · ')}
                  </span>
                </div>
              </div>
            </Banner>
          ) : null}

          {model.instances.length === 0 ? (
            <Card className="gw-empty-box" data-testid="asm-empty-instances">
              <p data-copy-role="standing" data-copy-key="editor.sched.assembly.noInstancesGuide">
                {t('editor.sched.assembly.noInstancesGuide')}
              </p>
              <Button
                variant="primary"
                size="sm"
                icon={<Plus size={14} aria-hidden="true" />}
                disabled={addInstanceDisabled}
                disabledReason={addInstanceDisabled ? addInstanceReason : undefined}
                onClick={() => setAddInstanceMode('prototype')}
              >
                {t('editor.sched.assembly.addInstanceAction')}
              </Button>
            </Card>
          ) : (
            <>
              {/* Focused Instance / Boundary Port Detail Header */}
              <div className="sched-detail-bar asm-instance-bar">
                <div className="sched-detail-bar-copy">
                  <div className="sched-detail-title-row">
                    <h2
                      className="sched-detail-title mono"
                      title={
                        delegationMode
                          ? activeBoundaryPort?.port.endpoint.port
                          : activeInstance?.instance.path
                      }
                    >
                      {delegationMode
                        ? (activeBoundaryPort?.portName ??
                          t('editor.sched.assembly.boundarySection'))
                        : (activeInstance?.shortName ?? '')}
                    </h2>
                    {!delegationMode && activeInstance && activeInstance.sharedInstanceCount > 1 ? (
                      <Badge tone="info">
                        {t('editor.sched.assembly.sharedTypeCount', {
                          count: activeInstance.sharedInstanceCount,
                        })}
                      </Badge>
                    ) : null}
                    {!delegationMode && activeInstanceNeedsMapping ? (
                      <Badge tone="warning" data-testid="asm-instance-unmapped-badge">
                        {t('editor.sched.assembly.unmappedBadge')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="sched-detail-subtitle mono" data-copy-role="data">
                    {delegationMode && activeBoundaryPort
                      ? `${selectedComposition} · ${activeBoundaryPort.interfaceName} · ${delegationFlowText(activeBoundaryPort)}`
                      : activeInstance
                        ? `${selectedComposition} · ${disambiguationByPath.get(activeInstance.instance.path) ? `${disambiguationByPath.get(activeInstance.instance.path)} · ` : ''}${activeInstance.typeName} · ${t('editor.sched.assembly.instanceConnCount', { count: activeInstanceConnectorsCount })}`
                        : selectedComposition}
                  </p>
                </div>

                <div className="sched-detail-bar-actions">
                  {!delegationMode && activeInstance ? (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Copy size={12} aria-hidden="true" />}
                        title={t('action.copyPath')}
                        aria-label={t('action.copyPath')}
                        onClick={() => copyTextQuietly(activeInstance.instance.path)}
                      />
                      {activeInstanceIsApplication ? (
                        <Button
                          variant={activeInstanceNeedsMapping ? 'secondary' : 'ghost'}
                          size="sm"
                          icon={<Check size={12} aria-hidden="true" />}
                          disabled={writeBlocked}
                          disabledReason={writeBlocked ? writeBlockedReason : undefined}
                          data-testid="asm-complete-mapping-btn"
                          onClick={() => setCompleteMappingTarget(activeInstance.instance)}
                        >
                          {t('editor.sched.assembly.completeMappingAction')}
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid={`asm-view-triggers-${activeInstance.shortName}`}
                        onClick={() => onInspectTriggers(activeInstance.instance.path)}
                      >
                        {t('editor.sched.assembly.viewTriggers')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Pencil size={12} aria-hidden="true" />}
                        title={!writeBlocked ? t('editor.sched.assembly.renameAction') : undefined}
                        aria-label={t('editor.sched.assembly.renameAction')}
                        disabled={writeBlocked}
                        disabledReason={writeBlocked ? writeBlockedReason : undefined}
                        data-testid={`asm-rename-inst-${activeInstance.shortName}`}
                        onClick={() => setRenameTarget(activeInstance.instance)}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="is-danger-ghost"
                        icon={<Trash2 size={12} aria-hidden="true" />}
                        title={!writeBlocked ? t('editor.sched.assembly.deleteAction') : undefined}
                        aria-label={t('editor.sched.assembly.deleteAction')}
                        disabled={writeBlocked}
                        disabledReason={writeBlocked ? writeBlockedReason : undefined}
                        data-testid={`asm-delete-inst-${activeInstance.shortName}`}
                        onClick={() =>
                          setRemoveTarget({ kind: 'instance', instance: activeInstance.instance })
                        }
                      />
                    </>
                  ) : null}

                  <Button
                    variant={composerOpen ? 'secondary' : 'primary'}
                    size="sm"
                    className={composerOpen ? 'sched-timeline-toggle is-active' : 'gw-primary-cta'}
                    icon={
                      composerOpen ? (
                        <X size={13} aria-hidden="true" />
                      ) : (
                        <Plus size={13} aria-hidden="true" />
                      )
                    }
                    aria-expanded={composerOpen}
                    data-testid="asm-connect-port-toggle-btn"
                    onClick={toggleComposer}
                  >
                    {composerOpen
                      ? t('editor.sched.assembly.hideComposerCta')
                      : t('editor.sched.assembly.connectPortCta')}
                  </Button>
                </div>
              </div>

              {/* On-Demand Port Connection Composer (hidden by default; expands smoothly on demand) */}
              <CollapsiblePanel open={composerOpen} id="asm-candidates-panel">
                <Card className="asm-composer-card" data-testid="asm-candidates-drawer">
                  <div className="asm-composer-head">
                    <div className="asm-composer-title-group">
                      <Link2 size={14} aria-hidden="true" />
                      <strong data-testid="asm-composer-heading">
                        {composerTargetPickMode
                          ? t('editor.sched.assembly.topoSelectTargetHeading')
                          : t('editor.sched.assembly.composerHeading')}
                      </strong>
                      {lockedSource ? (
                        <Badge tone="info" className="mono">
                          {formatContextDisplay(
                            lockedSource.port.endpoint.context,
                            lockedSource.contextName,
                          )}
                          .{lockedSource.portName}
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gw-mini-btn"
                      icon={<X size={12} aria-hidden="true" />}
                      data-testid="asm-composer-close-btn"
                      onClick={() => {
                        setComposerOpen(false);
                        setComposerTargetPickMode(false);
                        setSelectedTargetKey(null);
                        setReplaceConnector(null);
                        if (composerTargetPickMode) setLockedSourceKey(null);
                        queueTopoFocusRestore();
                      }}
                    >
                      {t('action.close')}
                    </Button>
                  </div>

                  {/* Narrow viewport locked-source summary */}
                  {narrowLayout && lockedSource ? (
                    <div className="asm-narrow-locked-card" data-testid="asm-narrow-source-summary">
                      <div className="asm-narrow-locked-head">
                        <div className="asm-narrow-locked-title">
                          <Lock size={13} aria-hidden="true" />
                          <span className="mono cell-strong">
                            {formatContextDisplay(
                              lockedSource.port.endpoint.context,
                              lockedSource.contextName,
                            )}
                            .{lockedSource.portName}
                          </span>
                          <Badge tone="neutral">
                            {lockedSource.port.direction} · {lockedSource.interfaceKind}
                          </Badge>
                          <ArrowRight size={13} aria-hidden="true" />
                          <Badge tone="neutral">
                            {delegationMode
                              ? delegationFlowText(lockedSource)
                              : lockedSource.interfaceKind === 'CS'
                                ? t('editor.sched.assembly.wireCall')
                                : 'S/R'}
                          </Badge>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="gw-mini-btn"
                          icon={<ArrowLeft size={12} aria-hidden="true" />}
                          data-testid="asm-narrow-change-source-btn"
                          onClick={unlockSource}
                        >
                          {t('editor.sched.assembly.changeSourceAction')}
                        </Button>
                      </div>
                      <div className="asm-port-row-meta mono">
                        <span>{lockedSource.port.interface}</span>
                      </div>
                    </div>
                  ) : null}

                  {/* Origin Port Chips */}
                  {!narrowLayout || !lockedSource ? (
                    <div className="asm-origin-strip" data-testid="asm-origin-picker">
                      <span className="asm-origin-label">
                        {t('editor.sched.assembly.selectOriginPrompt')}
                      </span>
                      <div className="asm-origin-chips">
                        {composerOriginPorts.length > 0 ? (
                          composerOriginPorts.map((portView) => {
                            const isLocked = lockedSourceKey === portView.key;
                            const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;
                            const portReadOnly = portView.port.readOnlyReason
                              ? text(portView.port.readOnlyReason)
                              : null;
                            const originDisplay =
                              portView.port.endpoint.context !== activeInstance?.instance.path ||
                              Boolean(disambiguationByPath.get(portView.port.endpoint.context))
                                ? `${formatContextDisplay(portView.port.endpoint.context, portView.contextName)}.${portView.portName}`
                                : portView.portName;
                            return (
                              <Button
                                key={portView.key}
                                variant="secondary"
                                size="sm"
                                icon={isLocked ? <Lock size={11} aria-hidden="true" /> : undefined}
                                className={`asm-origin-chip${isLocked ? ' is-locked' : ''}`}
                                disabled={Boolean(portReadOnly)}
                                disabledReason={portReadOnly ?? undefined}
                                data-left-port-key={portView.key}
                                data-testid={
                                  delegationMode
                                    ? `asm-composer-origin-${portView.contextName}-${portView.portName}`
                                    : `asm-left-port-${portView.contextName}-${portView.portName}`
                                }
                                aria-pressed={isLocked}
                                onClick={() =>
                                  isLocked ? unlockSource() : lockSourcePort(portView)
                                }
                              >
                                <span className="mono sched-wrap-text">{originDisplay}</span>
                                <Badge tone="neutral">{roleText}</Badge>
                                <span className="mono secondary sched-wrap-text">
                                  {portView.interfaceName}
                                </span>
                              </Button>
                            );
                          })
                        ) : (
                          <span className="asm-inst-empty">
                            {t('editor.sched.assembly.noOriginPortsInInstance')}
                          </span>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {/* Backend-Evaluated Target Candidates */}
                  <div className="asm-candidates-pane" data-testid="asm-right-pane">
                    <FilterBar className="asm-candidates-toolbar">
                      <div className="sched-search-wrap">
                        <Search size={13} className="sched-search-icon" aria-hidden="true" />
                        <input
                          ref={rightSearchInputRef}
                          type="search"
                          className="sched-search-input"
                          value={rightSearch}
                          onChange={(e) => setRightSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown') {
                              const firstRow = rightBodyRef.current?.querySelector<HTMLElement>(
                                '[data-right-port-row="true"]',
                              );
                              if (firstRow) {
                                e.preventDefault();
                                firstRow.focus();
                              }
                            }
                          }}
                          placeholder={t('editor.sched.assembly.searchRightPlaceholder')}
                          aria-label={t('editor.sched.assembly.searchRightPlaceholder')}
                          data-testid="asm-right-search"
                        />
                      </div>
                      <label className="asm-filter-toggle">
                        <input
                          type="checkbox"
                          checked={onlyConnectable}
                          disabled={!lockedSource}
                          onChange={(e) => setOnlyConnectable(e.target.checked)}
                          data-testid="asm-only-connectable-toggle"
                        />
                        <span>{t('editor.sched.assembly.onlyConnectable')}</span>
                      </label>
                    </FilterBar>

                    <div ref={rightBodyRef} className="asm-candidates-list">
                      {candidatesError ? (
                        <Banner tone="error" className="asm-inline-banner is-error">
                          <AlertTriangle size={14} aria-hidden="true" />
                          <span>{candidatesError}</span>
                        </Banner>
                      ) : null}
                      {!lockedSource ? (
                        <p className="asm-pane-empty">
                          {t('editor.sched.assembly.lockSourceHint')}
                        </p>
                      ) : sortedCandidatePorts.length > 0 ? (
                        sortedCandidatePorts.map(renderCandidateRow)
                      ) : (
                        <p className="asm-pane-empty">
                          {t('editor.sched.assembly.noMatchingCandidates')}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Connect / Atomic Replace Action Bar */}
                  {lockedSource && selectedTarget ? (
                    <div className="asm-action-bar" data-testid="asm-connect-action-bar">
                      <div className="asm-action-bar-summary">
                        <div className="asm-action-bar-endpoints mono">
                          <Badge tone="neutral">
                            {delegationMode
                              ? t('editor.sched.assembly.wireDelegation')
                              : lockedSource.interfaceKind === 'CS'
                                ? t('editor.sched.assembly.wireCall')
                                : 'Assembly · S/R'}
                          </Badge>
                          <span>
                            {formatDisambiguatedEndpoint(
                              lockedSource.port.endpoint,
                              disambiguationByPath,
                            )}{' '}
                            →{' '}
                            {formatDisambiguatedEndpoint(
                              selectedTarget.port.endpoint,
                              disambiguationByPath,
                            )}
                          </span>
                        </div>
                        {replaceConnector ? (
                          <div
                            className="cell-hint-warn mono"
                            data-testid="asm-replace-diff-summary"
                          >
                            {t('editor.sched.assembly.replaceSummary', {
                              old: `${formatContextDisplay(replaceConnector.connector.from.context, replaceConnector.fromContextName)}.${replaceConnector.fromPortName} → ${formatContextDisplay(replaceConnector.connector.to.context, replaceConnector.toContextName)}.${replaceConnector.toPortName}`,
                              next: `${formatDisambiguatedEndpoint(lockedSource.port.endpoint, disambiguationByPath)} → ${formatDisambiguatedEndpoint(selectedTarget.port.endpoint, disambiguationByPath)}`,
                            })}
                          </div>
                        ) : null}
                      </div>
                      <div className="asm-action-bar-controls">
                        <label className="asm-conn-name-field">
                          <span>{t('editor.sched.assembly.connectorNameLabel')}</span>
                          <input
                            type="text"
                            className="mono"
                            value={connectorName}
                            onChange={(e) => {
                              setConnectorName(e.target.value);
                              setConnectorNameTouched(true);
                            }}
                            data-testid="asm-connector-name-input"
                          />
                        </label>
                        {(() => {
                          const portReadOnlyBlock = lockedSource.port.readOnlyReason
                            ? text(lockedSource.port.readOnlyReason)
                            : selectedTarget.port.readOnlyReason
                              ? text(selectedTarget.port.readOnlyReason)
                              : null;
                          const canConnect =
                            Boolean(buildConnectRequest()) &&
                            !writeBlocked &&
                            !portReadOnlyBlock &&
                            !busyAction;
                          const connectDisabledReason = busyAction
                            ? t('editor.sched.events.reorderingBusy')
                            : (writeBlockedReason ??
                              portReadOnlyBlock ??
                              (!buildConnectRequest()
                                ? t('editor.sched.assembly.invalidConnectorName')
                                : null));
                          return (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                icon={<FileDiff size={13} aria-hidden="true" />}
                                disabled={!canConnect}
                                disabledReason={!canConnect ? connectDisabledReason : undefined}
                                onClick={() => void handlePreviewConnection()}
                                data-testid="asm-preview-connect-btn"
                              >
                                {t('editor.sched.assembly.previewDiff')}
                              </Button>
                              <Button
                                variant="primary"
                                size="sm"
                                icon={<Link2 size={13} aria-hidden="true" />}
                                disabled={!canConnect}
                                disabledReason={!canConnect ? connectDisabledReason : undefined}
                                onClick={() => void handleDirectConnect()}
                                data-testid="asm-apply-connect-btn"
                              >
                                {replaceConnector
                                  ? t('editor.sched.assembly.replaceAction')
                                  : t('editor.sched.assembly.connectAction')}
                              </Button>
                            </>
                          );
                        })()}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setSelectedTargetKey(null);
                            setReplaceConnector(null);
                          }}
                        >
                          {t('action.cancel')}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </Card>
              </CollapsiblePanel>

              {/* Topology / Connections Surface Switcher (shown on W < 1180px) */}
              {layoutTier !== 'wide-split' && !(narrowLayout && composerOpen) ? (
                <div className="asm-surface-bar" data-testid="asm-surface-toggle-bar">
                  <div
                    className="seg-group"
                    role="tablist"
                    aria-label={t('editor.sched.assembly.surfaceSwitchLabel')}
                    data-testid="asm-surface-toggle"
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      role="tab"
                      aria-selected={activeSurface === 'topology'}
                      className={`seg-btn${activeSurface === 'topology' ? ' active' : ''}`}
                      data-testid="asm-surface-topology"
                      onClick={() => setActiveSurface('topology')}
                    >
                      {t('editor.sched.assembly.surfaceTopology')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      role="tab"
                      aria-selected={activeSurface === 'list'}
                      className={`seg-btn${activeSurface === 'list' ? ' active' : ''}`}
                      data-testid="asm-surface-list"
                      onClick={() => setActiveSurface('list')}
                    >
                      {t('editor.sched.assembly.surfaceConnections')} ({visibleConnectors.length})
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Focused 1-Hop Topology + Connection List (Side-by-Side at W >= 1180px; Master/Detail Switch at W < 1180px) */}
              {!(narrowLayout && composerOpen) ? (
                <div
                  className={`asm-workspace-body${layoutTier === 'wide-split' ? ' is-split' : ''}`}
                  data-testid="asm-workspace-body"
                >
                  {topologyModel &&
                  (layoutTier === 'wide-split' || activeSurface === 'topology') ? (
                    <div className="asm-workspace-pane is-topology">
                      <PortAssemblyTopology
                        topology={topologyModel}
                        portByKey={model.portByKey}
                        delegationMode={delegationMode}
                        highlightedConnectorPath={highlightedConnectorPath}
                        selectedPeerContext={selectedPeerContext}
                        expandedEdgeId={expandedEdgeId}
                        expandedUnconnected={expandedUnconnected}
                        focusHistory={focusHistory}
                        locateResetSeq={locateResetSeq}
                        writeBlocked={writeBlocked}
                        writeBlockedReason={writeBlockedReason}
                        draggingSourceKey={draggingSourceKey}
                        onSelectPeer={(peerCtx) => {
                          setSelectedPeerContext(peerCtx);
                          setExpandedEdgeId(null);
                          setConnectorScope('instance');
                        }}
                        onFocusPeerInstance={handleFocusPeerInstance}
                        onFocusBack={handleFocusBack}
                        onToggleExpandEdge={(edgeId, returnTarget) => {
                          if (returnTarget) lastTopoReturnTargetRef.current = returnTarget;
                          setExpandedEdgeId(edgeId);
                          setExpandedUnconnected(false);
                          if (!edgeId && returnTarget) {
                            queueTopoFocusRestore(returnTarget);
                          }
                          if (edgeId) {
                            const edge = topologyModel.edgesById.get(edgeId);
                            if (edge) {
                              setConnectorScope('instance');
                              if (edge.flowSide === 'incoming' || edge.flowSide === 'outgoing') {
                                setSelectedPeerContext(edge.peerContextPath);
                              }
                              const hasCurrent = edge.connectors.some(
                                (item) =>
                                  item.connector.connector.path === highlightedConnectorPath,
                              );
                              if (!hasCurrent && edge.connectors[0]) {
                                setHighlightedConnectorPath(
                                  edge.connectors[0].connector.connector.path,
                                );
                              }
                            }
                          }
                        }}
                        onToggleExpandUnconnected={(open, returnTarget) => {
                          if (returnTarget) lastTopoReturnTargetRef.current = returnTarget;
                          setExpandedUnconnected(open);
                          if (open) setExpandedEdgeId(null);
                          else if (returnTarget) queueTopoFocusRestore(returnTarget);
                        }}
                        onSelectConnector={(conn) => {
                          setHighlightedConnectorPath(conn.connector.path);
                        }}
                        onStartDragPort={(portView) => setDraggingSourceKey(portView?.key ?? null)}
                        onDropSourceToBlank={handleDropSourceToBlank}
                        onDragConnectToTarget={(src, dst) =>
                          void handleDragConnectToTarget(src, dst)
                        }
                        onConnectFromPort={handleDropSourceToBlank}
                        onDisconnectConnector={(conn) =>
                          setRemoveTarget({ kind: 'connector', connector: conn })
                        }
                      />
                    </div>
                  ) : null}

                  {layoutTier === 'wide-split' || activeSurface === 'list' ? (
                    <div className="asm-workspace-pane is-list">
                      {/* Sender -> Receiver Connection Route Cards */}
                      <Section
                        className="asm-routes-section"
                        data-testid="asm-connectors-detail-section"
                      >
                        <FilterBar className="sched-seq-toolbar">
                          <div className="asm-routes-heading-group">
                            <span className="sched-seq-heading">
                              {t('editor.sched.assembly.routesHeading')}
                            </span>
                            <div className="seg-group asm-scope-seg" role="tablist">
                              <Button
                                variant="ghost"
                                size="sm"
                                role="tab"
                                aria-selected={connectorScope === 'instance'}
                                className={`seg-btn${connectorScope === 'instance' ? ' active' : ''}`}
                                data-testid="asm-scope-instance"
                                onClick={() => setConnectorScope('instance')}
                              >
                                {t('editor.sched.assembly.scopeInstance')}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                role="tab"
                                aria-selected={connectorScope === 'all'}
                                className={`seg-btn${connectorScope === 'all' ? ' active' : ''}`}
                                data-testid="asm-scope-all"
                                onClick={() => {
                                  setConnectorScope('all');
                                  setSelectedPeerContext(null);
                                  setExpandedEdgeId(null);
                                }}
                              >
                                {t('editor.sched.assembly.scopeAll')} ({model.connectors.length})
                              </Button>
                            </div>
                          </div>
                          <div className="sched-search-wrap asm-route-search">
                            <Search size={13} className="sched-search-icon" aria-hidden="true" />
                            <input
                              type="search"
                              className="sched-search-input"
                              value={detailSearch}
                              onChange={(e) => setDetailSearch(e.target.value)}
                              placeholder={t('editor.sched.assembly.searchDetailPlaceholder')}
                              aria-label={t('editor.sched.assembly.searchDetailPlaceholder')}
                              data-testid="asm-detail-search"
                            />
                          </div>
                        </FilterBar>

                        <div
                          ref={connectorsListRef}
                          className="sched-table-card"
                          data-testid="asm-connectors-list"
                        >
                          {visibleConnectors.length > 0 ? (
                            visibleConnectors.map((conn, idx) => {
                              const isHighlighted =
                                highlightedConnectorPath === conn.connector.path;
                              const semanticFlow = resolveConnectorSemanticFlow(conn, model);
                              const isUnresolved = !semanticFlow.resolved;
                              const fromPortView = model.portByKey.get(
                                endpointKey(conn.connector.from),
                              );
                              const toPortView = model.portByKey.get(
                                endpointKey(conn.connector.to),
                              );
                              const queueText =
                                fromPortView?.queueLengthSummary ??
                                toPortView?.queueLengthSummary ??
                                null;
                              const wireLabel = isUnresolved
                                ? t('editor.sched.assembly.topoUnresolved')
                                : conn.kind === 'delegation'
                                  ? t('editor.sched.assembly.wireDelegation')
                                  : conn.kind === 'assembly-cs'
                                    ? `C/S · ${t('editor.sched.assembly.wireCall')}`
                                    : 'S/R';
                              const kindPillText = isUnresolved
                                ? t('editor.sched.assembly.topoUnresolved')
                                : conn.kind === 'delegation'
                                  ? `${t('editor.sched.assembly.delegationTag')} · ${conn.fromDirection ?? ''}↔${conn.toDirection ?? ''}`
                                  : conn.kind === 'assembly-cs'
                                    ? `Assembly · C/S (${t('editor.sched.assembly.wireCall')})`
                                    : 'Assembly · S/R';
                              const isActiveFrom =
                                !delegationMode &&
                                activeInstance?.instance.path === conn.connector.from.context;
                              const isActiveTo =
                                !delegationMode &&
                                activeInstance?.instance.path === conn.connector.to.context;
                              const fromCtxLabel = formatContextDisplay(
                                conn.connector.from.context,
                                conn.fromContextName,
                              );
                              const toCtxLabel = formatContextDisplay(
                                conn.connector.to.context,
                                conn.toContextName,
                              );
                              const clampedConnRow = Math.min(
                                activeConnectorSlot.row,
                                visibleConnectors.length - 1,
                              );
                              const clampedConnCol = Math.min(activeConnectorSlot.col, 2);
                              const slotTabIndex = (col: number) =>
                                idx === clampedConnRow && col === clampedConnCol ? 0 : -1;

                              const triggerFocusWire = () => {
                                if (writeBlocked || Boolean(fromPortView?.port.readOnlyReason)) {
                                  handleSelectConnectorFromList(conn);
                                  return;
                                }
                                onChangeDelegationMode(conn.connector.delegation);
                                setComposerOpen(true);
                                setLockedSourceKey(endpointKey(conn.connector.from));
                                setComposerFocusSeq((n) => n + 1);
                                handleSelectConnectorFromList(conn);
                              };

                              return (
                                <div
                                  key={conn.connector.path}
                                  data-connector-row={conn.connector.path}
                                  data-connector-resolved={isUnresolved ? 'false' : 'true'}
                                  className={`asm-route-card${isHighlighted ? ' is-highlighted' : ''}`}
                                >
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    tabIndex={slotTabIndex(0)}
                                    className="asm-route-select-trigger"
                                    data-connector-trigger="true"
                                    data-conn-row={idx}
                                    data-conn-col={0}
                                    data-testid={`asm-route-select-${conn.shortName}`}
                                    aria-pressed={isHighlighted}
                                    onFocus={() => setActiveConnectorSlot({ row: idx, col: 0 })}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        setActiveConnectorSlot({ row: idx, col: 0 });
                                        handleSelectConnectorFromList(conn);
                                        return;
                                      }
                                      handleConnectorSlotKeyDown(
                                        e,
                                        idx,
                                        0,
                                        visibleConnectors.length,
                                      );
                                    }}
                                    onClick={() => {
                                      setActiveConnectorSlot({ row: idx, col: 0 });
                                      handleSelectConnectorFromList(conn);
                                    }}
                                  >
                                    <div className="asm-route-main">
                                      <div className="asm-route-end">
                                        <small className="mono" title={conn.connector.from.context}>
                                          {fromCtxLabel ||
                                            t('editor.sched.assembly.topoUnresolved')}
                                          {conn.fromDirection ? ` · ${conn.fromDirection}` : ''}
                                        </small>
                                        <strong
                                          className={`mono${semanticFlow.missingFrom ? ' asm-topo-unresolved-text' : isActiveFrom ? ' is-teal' : ''}`}
                                          title={conn.connector.from.port}
                                        >
                                          {conn.fromPortName || '—'}
                                        </strong>
                                      </div>

                                      <div
                                        className={`asm-route-wire${isUnresolved ? ' is-unresolved' : ''}${!isUnresolved && conn.connector.delegation ? ' is-delegation' : ''}${!isUnresolved && conn.flowDirection === 'right-to-left' ? ' is-reverse' : ''}`}
                                        data-route-arrow={isUnresolved ? 'none' : 'directional'}
                                      >
                                        <span className="asm-route-wire-label">
                                          {isUnresolved ? (
                                            <AlertTriangle size={11} aria-hidden="true" />
                                          ) : null}
                                          <span>{wireLabel}</span>
                                        </span>
                                        <div
                                          className={`asm-route-wire-line${isUnresolved ? ' is-unresolved' : ''}`}
                                          aria-hidden="true"
                                        />
                                      </div>

                                      <div className="asm-route-end">
                                        <small className="mono" title={conn.connector.to.context}>
                                          {toCtxLabel || t('editor.sched.assembly.topoUnresolved')}
                                          {conn.toDirection ? ` · ${conn.toDirection}` : ''}
                                        </small>
                                        <strong
                                          className={`mono${semanticFlow.missingTo ? ' asm-topo-unresolved-text' : isActiveTo ? ' is-teal' : ''}`}
                                          title={conn.connector.to.port}
                                        >
                                          {conn.toPortName || '—'}
                                        </strong>
                                      </div>
                                    </div>
                                  </Button>

                                  <div className="asm-route-footer">
                                    <div className="asm-route-meta">
                                      <Badge
                                        tone={
                                          isUnresolved
                                            ? 'warning'
                                            : conn.connector.delegation
                                              ? 'teal'
                                              : 'neutral'
                                        }
                                      >
                                        {kindPillText}
                                      </Badge>
                                      <code
                                        className="asm-route-meta-code"
                                        title={conn.connector.path}
                                      >
                                        {conn.interfaceName || '—'}
                                        {queueText ? ` · ${queueText}` : ''}
                                        {` · ${conn.shortName}`}
                                      </code>
                                    </div>

                                    <div className="sched-row-actions">
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        tabIndex={slotTabIndex(1)}
                                        className="gw-mini-btn"
                                        data-conn-row={idx}
                                        data-conn-col={1}
                                        onFocus={() => setActiveConnectorSlot({ row: idx, col: 1 })}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            triggerFocusWire();
                                            return;
                                          }
                                          handleConnectorSlotKeyDown(
                                            e,
                                            idx,
                                            1,
                                            visibleConnectors.length,
                                          );
                                        }}
                                        onClick={triggerFocusWire}
                                      >
                                        {t('editor.sched.assembly.focusWire')}
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        tabIndex={slotTabIndex(2)}
                                        className="gw-mini-btn is-danger-ghost"
                                        icon={<Link2Off size={11} aria-hidden="true" />}
                                        disabled={writeBlocked}
                                        disabledReason={
                                          writeBlocked ? writeBlockedReason : undefined
                                        }
                                        data-conn-row={idx}
                                        data-conn-col={2}
                                        data-testid={`asm-detail-disconnect-${conn.shortName}`}
                                        onFocus={() => setActiveConnectorSlot({ row: idx, col: 2 })}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            if (!writeBlocked) {
                                              setRemoveTarget({
                                                kind: 'connector',
                                                connector: conn,
                                              });
                                            }
                                            return;
                                          }
                                          handleConnectorSlotKeyDown(
                                            e,
                                            idx,
                                            2,
                                            visibleConnectors.length,
                                          );
                                        }}
                                        onClick={() =>
                                          setRemoveTarget({ kind: 'connector', connector: conn })
                                        }
                                      >
                                        {t('editor.sched.assembly.disconnectAction')}
                                      </Button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })
                          ) : (
                            <div className="sched-empty-state">
                              {connectorScope === 'instance' && !detailSearch
                                ? t('editor.sched.assembly.noInstanceConnectors')
                                : t('editor.sched.assembly.noConnectors')}
                            </div>
                          )}
                        </div>
                      </Section>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Related Execution Sequence Chips (bidirectional jump back to Tasks & Events) */}
              {!delegationMode && activeInstance ? (
                <Section className="asm-related-seq-section" data-testid="asm-related-runnables">
                  <div className="sched-seq-heading">
                    {t('editor.sched.assembly.relatedSeqHeading')}
                  </div>
                  {relatedEvents.length > 0 ? (
                    <div className="asm-related-chips">
                      {relatedEvents.map((ev) => {
                        const runnableShort = shortPathName(ev.runnable) || shortPathName(ev.event);
                        const mode = resolveEventBindingMode(ev);
                        const bucketLabel =
                          ev.state === 'bound' && ev.task
                            ? shortPathName(ev.task)
                            : mode === 'directlyInvoked'
                              ? t('editor.sched.master.directlyInvokedLabel')
                              : mode === 'mustBind' && ev.state === 'unbound'
                                ? t('editor.sched.master.unboundLabel')
                                : t('editor.sched.master.unknownLabel');
                        const chipIcon =
                          ev.state === 'bound' ? (
                            <Clock size={13} aria-hidden="true" />
                          ) : mode === 'directlyInvoked' ? (
                            <Zap size={13} aria-hidden="true" />
                          ) : mode === 'mustBind' && ev.state === 'unbound' ? (
                            <ListChecks size={13} aria-hidden="true" />
                          ) : (
                            <AlertTriangle size={13} aria-hidden="true" />
                          );
                        return (
                          <Button
                            key={`${ev.instance}::${ev.event}`}
                            variant="secondary"
                            size="sm"
                            icon={chipIcon}
                            className="asm-related-chip"
                            data-testid={`asm-related-runnable-${runnableShort}`}
                            onClick={() => onJumpToRunnable(ev)}
                          >
                            <span className="mono sched-wrap-text">{runnableShort}</span>
                            <span className="asm-related-sep">·</span>
                            <span className="secondary">{bucketLabel}</span>
                          </Button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="asm-related-empty">{t('editor.sched.assembly.noRelatedSeq')}</p>
                  )}
                </Section>
              ) : null}
            </>
          )}

          {renderLegacyPortsDisclosure()}
        </div>
      </div>

      {/* Authoring Dialogs */}
      {addInstanceMode ? (
        <AddInstanceDialog
          controller={c}
          model={model}
          initialMapped={addInstanceMode === 'mapped'}
          onClose={() => setAddInstanceMode(null)}
          onApplied={(createdPath) => {
            setAddInstanceMode(null);
            onSelectInstancePath(createdPath);
          }}
        />
      ) : null}

      {completeMappingTarget ? (
        <CompleteInstanceMappingDialog
          controller={c}
          instance={completeMappingTarget}
          model={model}
          onClose={() => setCompleteMappingTarget(null)}
          onApplied={(instancePath) => {
            setCompleteMappingTarget(null);
            onSelectInstancePath(instancePath);
          }}
        />
      ) : null}

      {addPortOpen ? (
        <AddPortDialog
          controller={c}
          model={model}
          initialTypePath={activeInstance?.instance.typePath ?? null}
          onClose={() => setAddPortOpen(false)}
          onApplied={() => setAddPortOpen(false)}
        />
      ) : null}

      {renameTarget ? (
        <RenameInstanceDialog
          controller={c}
          instance={renameTarget}
          existingNames={new Set(model.instances.map((i) => i.shortName))}
          onClose={() => setRenameTarget(null)}
          onApplied={(newPath) => {
            setRenameTarget(null);
            onSelectInstancePath(newPath);
          }}
        />
      ) : null}

      {removeTarget ? (
        <AssemblyRemoveDialog
          target={removeTarget}
          controller={c}
          model={model}
          onClose={() => setRemoveTarget(null)}
          onApplied={() => {
            if (
              removeTarget.kind === 'connector' &&
              highlightedConnectorPath === removeTarget.connector.connector.path
            ) {
              setHighlightedConnectorPath(null);
            }
            if (
              removeTarget.kind === 'instance' &&
              lockedSource?.port.endpoint.context === removeTarget.instance.path
            ) {
              setLockedSourceKey(null);
              setSelectedTargetKey(null);
            }
            setRemoveTarget(null);
          }}
        />
      ) : null}

      {connPreview ? (
        <ConnectionPreviewDialog
          controller={c}
          request={connPreview.request}
          preview={connPreview.preview}
          from={connPreview.from}
          to={connPreview.to}
          replaceConnector={connPreview.replaceConnector}
          disambiguationByPath={disambiguationByPath}
          onClose={() => setConnPreview(null)}
          onApplied={(createdPath) => {
            setConnPreview(null);
            setHighlightedConnectorPath(createdPath);
            setSelectedTargetKey(null);
            setReplaceConnector(null);
            setConnectorNameTouched(false);
          }}
        />
      ) : null}
    </div>
  );
}
