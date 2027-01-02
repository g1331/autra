import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  GitFork,
  ListOrdered,
  Menu,
  RefreshCw,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import { isStrictlyOlderFingerprint } from '../../app/refreshQueue';
import type { SchedFocusRequest, SchedFocusTab } from '../../app/shellState';
import type { Workbench } from '../../app/useWorkbench';
import { useViewNavigationMemory } from '../../app/viewNavigationMemory';
import type { InstanceEvent, PortEndpoint } from '../../ipc/types';
import { Badge, Banner, Button, PageHeader } from '../../shared/ui';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { BatchBar } from '../editing/ObjectEditor';
import {
  buildAssemblyViewModel,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildSchedulingModel,
  endpointKey,
  resolveConnectorFocusTarget,
  resolveEventBindingMode,
  shortPathName,
} from './model';
import type { SwcPortMappingRow } from './model';
import { SchedulingTasksPanel } from './SchedulingTasksPanel';
import { PortAssemblyPanel } from './PortAssemblyPanel';

export const UNBOUND_BUCKET_ID = '__unbound__';
export const DIRECTLY_INVOKED_BUCKET_ID = '__directly_invoked__';
export const UNKNOWN_BUCKET_ID = '__unknown__';

function bucketForEvent(ev: InstanceEvent): string {
  if (ev.state === 'bound' && ev.task) return ev.task;
  const mode = resolveEventBindingMode(ev);
  if (mode === 'directlyInvoked') return DIRECTLY_INVOKED_BUCKET_ID;
  if (mode === 'mustBind' && ev.state === 'unbound') return UNBOUND_BUCKET_ID;
  return UNKNOWN_BUCKET_ID;
}

function resolveCompositionForFocus(
  focus: SchedFocusRequest | null | undefined,
  assemblyProjection: Workbench['assemblyProjection'],
): string | null {
  if (!focus) return null;
  if (focus.composition) return focus.composition;
  if (!assemblyProjection) return null;
  if (focus.instancePath) {
    const inst = assemblyProjection.instances.find((item) => item.path === focus.instancePath);
    if (inst?.composition) return inst.composition;
  }
  if (focus.connectorPath) {
    const conn = assemblyProjection.connectors.find((item) => item.path === focus.connectorPath);
    if (conn?.composition) return conn.composition;
  }
  if (focus.portEndpoint) {
    const port = assemblyProjection.ports.find(
      (item) =>
        item.endpoint.context === focus.portEndpoint?.context &&
        item.endpoint.port === focus.portEndpoint?.port,
    );
    if (port?.composition) return port.composition;
  }
  return null;
}

function resolveAssemblyFocusResolution(
  focus: SchedFocusRequest | null | undefined,
  assemblyProjection: Workbench['assemblyProjection'],
): {
  composition: string | null;
  delegationMode: boolean | undefined;
  instancePath: string | null;
  boundaryPortKey: string | null;
  connectorPath: string | null;
  stalePath: string | null;
} {
  if (!focus) {
    return {
      composition: null,
      delegationMode: undefined,
      instancePath: null,
      boundaryPortKey: null,
      connectorPath: null,
      stalePath: null,
    };
  }
  const baseComp = resolveCompositionForFocus(focus, assemblyProjection);
  if (focus.tab === 'assembly' && focus.connectorPath && assemblyProjection) {
    const conn = assemblyProjection.connectors.find((item) => item.path === focus.connectorPath);
    if (conn) {
      const boundaryKeys = new Set(
        assemblyProjection.ports
          .filter((p) => p.endpoint.context === p.composition)
          .map((p) => endpointKey(p.endpoint)),
      );
      const target = resolveConnectorFocusTarget(conn, {
        instances: assemblyProjection.instances,
        boundaryPortKeys: boundaryKeys,
        preferredInstancePath: focus.instancePath ?? null,
        preferredDelegationMode: focus.delegation ?? null,
      });
      return {
        composition: focus.composition ?? target.composition,
        delegationMode: focus.delegation !== undefined ? focus.delegation : target.delegationMode,
        instancePath: focus.instancePath ?? target.focusInstancePath,
        boundaryPortKey: target.focusBoundaryPortKey,
        connectorPath: conn.path,
        stalePath: null,
      };
    }
    return {
      composition: baseComp,
      delegationMode: focus.delegation,
      instancePath: focus.instancePath ?? null,
      boundaryPortKey: null,
      connectorPath: focus.connectorPath,
      stalePath: focus.connectorPath,
    };
  }
  const staleInstance =
    assemblyProjection &&
    focus.instancePath &&
    !assemblyProjection.instances.some((i) => i.path === focus.instancePath)
      ? focus.instancePath
      : null;
  return {
    composition: baseComp,
    delegationMode:
      focus.delegation !== undefined
        ? focus.delegation
        : focus.tab === 'assembly' && focus.instancePath
          ? false
          : undefined,
    instancePath: focus.instancePath ?? null,
    boundaryPortKey:
      focus.delegation && focus.portEndpoint ? endpointKey(focus.portEndpoint) : null,
    connectorPath: focus.connectorPath ?? null,
    stalePath: staleInstance,
  };
}

export function SchedulingView({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const { store: navMemory, projectKey: navProjectKey } = useViewNavigationMemory();
  const [initialNav] = useState(() => {
    const saved = navMemory.getScheduling(navProjectKey);
    const hasFreshFocus = Boolean(
      c.schedFocus && c.schedFocus !== navMemory.getLastConsumedSchedFocus(navProjectKey),
    );
    const focus = hasFreshFocus ? c.schedFocus : null;
    const resolved = resolveAssemblyFocusResolution(focus, c.assemblyProjection);
    const needsDeferredFocus = Boolean(
      focus &&
      !c.assemblyProjection &&
      (focus.instancePath || focus.connectorPath || focus.portEndpoint),
    );
    return { saved, focus, resolved, needsDeferredFocus };
  });
  const [activeTab, setActiveTab] = useState<SchedFocusTab>(
    () => initialNav.focus?.tab ?? initialNav.saved?.activeTab ?? 'tasks',
  );
  const [timelineMode, setTimelineMode] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [selectedComposition, setSelectedComposition] = useState<string>(
    () => initialNav.resolved.composition ?? initialNav.saved?.selectedComposition ?? '',
  );
  const [pendingCompositionFocus, setPendingCompositionFocus] = useState<SchedFocusRequest | null>(
    () => (initialNav.needsDeferredFocus ? initialNav.focus : null),
  );
  const [delegationMode, setDelegationMode] = useState<boolean>(() =>
    initialNav.focus
      ? initialNav.resolved.delegationMode !== undefined
        ? initialNav.resolved.delegationMode
        : Boolean(initialNav.focus.delegation)
      : Boolean(initialNav.saved?.delegationMode),
  );
  const [selectedTaskBucket, setSelectedTaskBucket] = useState<string | null>(
    () => initialNav.focus?.taskPath ?? initialNav.saved?.selectedTaskBucket ?? null,
  );
  const [taskInstanceFilter, setTaskInstanceFilter] = useState<string | null>(() =>
    initialNav.focus?.tab === 'tasks' && !initialNav.focus.taskPath && !initialNav.focus.eventPath
      ? (initialNav.focus.instancePath ?? null)
      : null,
  );
  const [highlightedEventPath, setHighlightedEventPath] = useState<string | null>(
    () => initialNav.focus?.eventPath ?? null,
  );
  const [highlightedEventInstance, setHighlightedEventInstance] = useState<string | null>(() =>
    initialNav.focus?.eventPath ? (initialNav.focus.instancePath ?? null) : null,
  );
  const [focusRestore, setFocusRestore] = useState<{ id: number; active: boolean }>({
    id: 0,
    active: false,
  });
  const disarmFocusRestore = () =>
    setFocusRestore((prev) => (prev.active ? { id: prev.id, active: false } : prev));
  const consumeFocusRestore = useCallback((consumedId: number) => {
    setFocusRestore((prev) =>
      prev.active && prev.id === consumedId ? { id: prev.id, active: false } : prev,
    );
  }, []);
  const [selectedInstancePath, setSelectedInstancePath] = useState<string | null>(() =>
    initialNav.focus
      ? initialNav.focus.tab === 'assembly'
        ? (initialNav.resolved.instancePath ?? null)
        : (initialNav.saved?.selectedInstancePath ?? null)
      : (initialNav.saved?.selectedInstancePath ?? null),
  );
  const [selectedBoundaryPortKey, setSelectedBoundaryPortKey] = useState<string | null>(
    () => initialNav.resolved.boundaryPortKey,
  );
  const [assemblyScrollState, setAssemblyScrollState] = useState<{
    seq: number;
    request: { instancePath: string; seq: number } | null;
  }>(() =>
    initialNav.focus?.tab === 'assembly' && initialNav.resolved.instancePath
      ? { seq: 1, request: { instancePath: initialNav.resolved.instancePath, seq: 1 } }
      : { seq: 0, request: null },
  );
  const assemblyScrollRequest = assemblyScrollState.request;
  const requestAssemblyScroll = useCallback((instancePath: string) => {
    setAssemblyScrollState((prev) => {
      const nextSeq = prev.seq + 1;
      return { seq: nextSeq, request: { instancePath, seq: nextSeq } };
    });
  }, []);
  const clearAssemblyScroll = useCallback(() => {
    setAssemblyScrollState((prev) => (prev.request ? { seq: prev.seq, request: null } : prev));
  }, []);
  const [connectorLocateState, setConnectorLocateState] = useState<{
    seq: number;
    request: { connectorPath: string; seq: number } | null;
  }>(() =>
    initialNav.focus?.tab === 'assembly' && initialNav.focus.connectorPath
      ? { seq: 1, request: { connectorPath: initialNav.focus.connectorPath, seq: 1 } }
      : { seq: 0, request: null },
  );
  const requestConnectorLocate = useCallback((connectorPath: string) => {
    setConnectorLocateState((prev) => {
      const nextSeq = prev.seq + 1;
      return { seq: nextSeq, request: { connectorPath, seq: nextSeq } };
    });
  }, []);
  const handleConnectorLocateConsumed = useCallback((seq: number) => {
    setConnectorLocateState((prev) =>
      prev.request && prev.request.seq === seq ? { seq: prev.seq, request: null } : prev,
    );
  }, []);
  const [assemblyInstanceFilter, setAssemblyInstanceFilter] = useState<string | null>(() =>
    initialNav.focus?.tab === 'assembly' &&
    !initialNav.focus.portEndpoint &&
    !initialNav.focus.connectorPath
      ? (initialNav.focus.instancePath ?? null)
      : null,
  );
  const [lockedPortEndpoint, setLockedPortEndpoint] = useState<PortEndpoint | null>(
    () => initialNav.focus?.portEndpoint ?? null,
  );
  const [highlightedConnectorPath, setHighlightedConnectorPath] = useState<string | null>(
    () => initialNav.focus?.connectorPath ?? null,
  );
  const [staleReferencePath, setStaleReferencePath] = useState<string | null>(
    () => initialNav.resolved.stalePath,
  );
  const [appliedFocus, setAppliedFocus] = useState(c.schedFocus);

  const tree = useMemo(() => groupedObjectTree(c.projection?.objects ?? []), [c.projection]);
  const marks = useObjectMarks(c, tree);

  const comm = useMemo(
    () =>
      buildCommunicationModel(
        c.projection,
        c.integrationInspection,
        c.changes,
        marks,
        c.savedValues,
      ),
    [c.projection, c.integrationInspection, c.changes, marks, c.savedValues],
  );
  const diag = useMemo(
    () => buildDiagnosticsModel(c.projection, c.integrationInspection, c.changes),
    [c.projection, c.integrationInspection, c.changes],
  );
  const sched = useMemo(
    () => buildSchedulingModel(c.projection, c.integrationInspection, c.changes, comm, diag),
    [c.projection, c.integrationInspection, c.changes, comm, diag],
  );
  const hasLiveNativeWorkspace = Boolean(c.native && c.workspace && c.capabilities?.hasWorkspace);
  const capFp = c.capabilities?.fingerprint ?? null;
  const projFp = c.projection?.inputFingerprint ?? null;
  const currentTargetFp =
    capFp && projFp && isStrictlyOlderFingerprint(capFp, projFp) ? projFp : (capFp ?? projFp);
  const mainProjectionMismatch = Boolean(
    hasLiveNativeWorkspace &&
    c.projectionStatus !== 'idle' &&
    capFp &&
    projFp &&
    projFp !== capFp &&
    !isStrictlyOlderFingerprint(capFp, projFp),
  );
  const projectionTransitionInFlight = c.projectionStatus === 'loading' || Boolean(c.busy);
  const mainProjectionFailed =
    c.projectionStatus === 'error' || (mainProjectionMismatch && !projectionTransitionInFlight);
  const assemblyRevisionStale = Boolean(
    (c.assemblyProjectionFingerprint &&
      currentTargetFp &&
      c.assemblyProjectionFingerprint !== currentTargetFp) ||
    mainProjectionMismatch,
  );
  const assemblyLoadFailed =
    mainProjectionFailed || (c.assemblyProjectionStatus === 'error' && !assemblyRevisionStale);
  const assemblyLoadError = c.projectionError ?? c.assemblyProjectionError;
  const effectiveAssemblyProjection =
    c.assemblyProjectionStatus === 'loading' || assemblyRevisionStale || assemblyLoadFailed
      ? null
      : c.assemblyProjection;

  // Resolve incoming cross-page / Problems focus composition & endpoints BEFORE constructing the assembly model.
  let immediateRequestedComposition = selectedComposition;
  if (c.schedFocus !== appliedFocus) {
    setAppliedFocus(c.schedFocus);
    const focus = c.schedFocus;
    if (focus) {
      setActiveTab(focus.tab);
      setTimelineMode(false);
      setMobileRailOpen(false);
      const resolved = resolveAssemblyFocusResolution(focus, c.assemblyProjection);
      if (resolved.composition) {
        immediateRequestedComposition = resolved.composition;
        setSelectedComposition(resolved.composition);
      }
      if (
        !c.assemblyProjection &&
        (focus.instancePath || focus.connectorPath || focus.portEndpoint)
      ) {
        setPendingCompositionFocus(focus);
      } else {
        setPendingCompositionFocus(null);
      }
      if (resolved.delegationMode !== undefined) {
        setDelegationMode(resolved.delegationMode);
      }
      if (focus.tab === 'tasks') {
        clearAssemblyScroll();
        if (focus.taskPath) {
          setSelectedTaskBucket(focus.taskPath);
        } else if (focus.eventPath) {
          const matchedEv = c.assemblyProjection?.events.find(
            (ev) =>
              ev.event === focus.eventPath &&
              (!focus.instancePath || ev.instance === focus.instancePath),
          );
          if (matchedEv) {
            setSelectedTaskBucket(bucketForEvent(matchedEv));
          }
        }
        setHighlightedEventPath(focus.eventPath ?? null);
        setHighlightedEventInstance(focus.eventPath ? (focus.instancePath ?? null) : null);
        if (focus.eventPath) {
          setFocusRestore((prev) => ({ id: prev.id + 1, active: true }));
        } else {
          disarmFocusRestore();
        }
        setTaskInstanceFilter(
          !focus.taskPath && !focus.eventPath ? (focus.instancePath ?? null) : null,
        );
      } else {
        disarmFocusRestore();
        setSelectedInstancePath(resolved.instancePath);
        setSelectedBoundaryPortKey(resolved.boundaryPortKey);
        if (resolved.instancePath && !resolved.delegationMode) {
          requestAssemblyScroll(resolved.instancePath);
        } else {
          clearAssemblyScroll();
        }
        setAssemblyInstanceFilter(
          !focus.portEndpoint && !focus.connectorPath ? (focus.instancePath ?? null) : null,
        );
        setLockedPortEndpoint(focus.portEndpoint ?? null);
        setHighlightedConnectorPath(focus.connectorPath ?? null);
        if (focus.connectorPath) {
          requestConnectorLocate(focus.connectorPath);
        }
      }
      setStaleReferencePath(resolved.stalePath);
    }
  } else if (pendingCompositionFocus && c.assemblyProjection) {
    const deferredFocus = pendingCompositionFocus;
    const resolved = resolveAssemblyFocusResolution(deferredFocus, c.assemblyProjection);
    setPendingCompositionFocus(null);
    if (resolved.composition) {
      immediateRequestedComposition = resolved.composition;
      setSelectedComposition(resolved.composition);
    }
    if (deferredFocus.tab === 'assembly') {
      if (resolved.delegationMode !== undefined) {
        setDelegationMode(resolved.delegationMode);
      }
      if (resolved.instancePath) {
        setSelectedInstancePath(resolved.instancePath);
        if (!resolved.delegationMode) {
          requestAssemblyScroll(resolved.instancePath);
        }
      }
      if (resolved.boundaryPortKey) {
        setSelectedBoundaryPortKey(resolved.boundaryPortKey);
      }
      if (deferredFocus.connectorPath) {
        setHighlightedConnectorPath(deferredFocus.connectorPath);
        requestConnectorLocate(deferredFocus.connectorPath);
      }
      setStaleReferencePath(resolved.stalePath);
    }
  }

  const assembly = useMemo(
    () =>
      buildAssemblyViewModel(
        effectiveAssemblyProjection,
        c.projection,
        immediateRequestedComposition || null,
      ),
    [effectiveAssemblyProjection, c.projection, immediateRequestedComposition],
  );

  // When assembly projection is loaded, always present and remember the model-confirmed composition
  // so deleted/stale remembered composition strings never diverge from the rendered model.
  const effectiveComposition = assembly.available
    ? (assembly.selectedComposition ?? '')
    : immediateRequestedComposition;

  const validSelectedInstancePath =
    assembly.available && selectedInstancePath
      ? assembly.instances.some((inst) => inst.instance.path === selectedInstancePath)
        ? selectedInstancePath
        : null
      : selectedInstancePath;

  useEffect(() => {
    if (!c.projection) return;
    navMemory.markSchedFocusConsumed(navProjectKey, c.schedFocus);
    navMemory.patchScheduling(navProjectKey, {
      activeTab,
      selectedComposition: effectiveComposition,
      delegationMode,
      selectedInstancePath: validSelectedInstancePath,
      selectedTaskBucket,
    });
  }, [
    c.projection,
    c.schedFocus,
    navMemory,
    navProjectKey,
    activeTab,
    effectiveComposition,
    delegationMode,
    validSelectedInstancePath,
    selectedTaskBucket,
  ]);

  const handleAssemblyScrollConsumed = useCallback((seq: number) => {
    setAssemblyScrollState((prev) =>
      prev.request && prev.request.seq === seq ? { seq: prev.seq, request: null } : prev,
    );
  }, []);

  const recordSchedulingNavigation = (focus: SchedFocusRequest) => {
    if (typeof c.focusScheduling === 'function') {
      c.focusScheduling(focus);
    } else if (c.schedFocus) {
      c.setSchedFocus(null);
    }
  };

  const jumpToOsTree = () => {
    const targetId = sched.osObjectId ?? sched.rteObjectId;
    if (targetId) void c.selectObject(targetId);
    else c.openDocument({ kind: 'configuration' });
  };

  const locatePortTarget = (row: SwcPortMappingRow) => {
    if (row.targetKind === 'ComSignal' && row.targetFrameId) {
      c.setCommFocus({
        channel: row.targetChannelId ?? undefined,
        frameId: row.targetFrameId,
        signalId: row.targetSignalId ?? undefined,
      });
      c.openDocument({ kind: 'communication' });
      return;
    }
    if (row.targetKind === 'DcmDid') {
      c.openDocument({ kind: 'diagnostics' });
      return;
    }
    if (row.targetObjectId) {
      void c.selectObject(row.targetObjectId);
    }
  };

  const handleInspectPortFromEvent = (
    instancePath: string,
    portPath: string | null,
    sourceEvent?: InstanceEvent,
  ) => {
    let nextDelegation = false;
    let nextLockedEndpoint: PortEndpoint | null = null;
    let nextConnectorPath: string | null = null;

    if (sourceEvent) {
      setHighlightedEventPath(sourceEvent.event);
      setHighlightedEventInstance(sourceEvent.instance);
      // Anchor the Tasks selection in navigation history before jumping to Assembly so Back returns to the exact same instance.
      recordSchedulingNavigation({
        tab: 'tasks',
        composition: effectiveComposition || undefined,
        instancePath: sourceEvent.instance,
        taskPath: sourceEvent.task ?? undefined,
        eventPath: sourceEvent.event,
      });
    }

    if (portPath) {
      const endpoint: PortEndpoint = { context: instancePath, port: portPath };
      const portView = assembly.portByKey.get(endpointKey(endpoint));
      const feedingConn = assembly.connectors.find(
        (conn) =>
          endpointKey(conn.connector.to) === endpointKey(endpoint) ||
          endpointKey(conn.connector.from) === endpointKey(endpoint),
      );
      if (portView?.isAssemblyOrigin) {
        nextDelegation = false;
        nextLockedEndpoint = endpoint;
        nextConnectorPath = feedingConn?.connector.path ?? null;
      } else if (feedingConn) {
        nextDelegation = feedingConn.connector.delegation;
        nextLockedEndpoint = feedingConn.connector.from;
        nextConnectorPath = feedingConn.connector.path;
      }
    }

    disarmFocusRestore();
    setDelegationMode(nextDelegation);
    setSelectedInstancePath(instancePath);
    setSelectedBoundaryPortKey(
      nextDelegation && nextLockedEndpoint ? endpointKey(nextLockedEndpoint) : null,
    );
    requestAssemblyScroll(instancePath);
    setAssemblyInstanceFilter(null);
    setLockedPortEndpoint(nextLockedEndpoint);
    setHighlightedConnectorPath(nextConnectorPath);
    if (nextConnectorPath) {
      requestConnectorLocate(nextConnectorPath);
    }
    setTimelineMode(false);
    setMobileRailOpen(false);
    setActiveTab('assembly');

    recordSchedulingNavigation({
      tab: 'assembly',
      composition: effectiveComposition || undefined,
      instancePath,
      portEndpoint: nextLockedEndpoint ?? undefined,
      connectorPath: nextConnectorPath ?? undefined,
      delegation: nextDelegation,
    });
  };

  const handleJumpToRunnableFromAssembly = (ev: InstanceEvent) => {
    const targetBucket = bucketForEvent(ev);
    setSelectedTaskBucket(targetBucket);
    setTaskInstanceFilter(null);
    setHighlightedEventPath(ev.event);
    setHighlightedEventInstance(ev.instance);
    setFocusRestore((prev) => ({ id: prev.id + 1, active: true }));
    setTimelineMode(false);
    setMobileRailOpen(false);
    setActiveTab('tasks');

    recordSchedulingNavigation({
      tab: 'tasks',
      composition: effectiveComposition || undefined,
      instancePath: ev.instance,
      taskPath: ev.task ?? undefined,
      eventPath: ev.event,
    });
  };

  const handleInspectTriggersFromAssembly = (instancePath: string) => {
    disarmFocusRestore();
    setTaskInstanceFilter(instancePath);
    setHighlightedEventPath(null);
    setHighlightedEventInstance(null);
    setTimelineMode(false);
    setMobileRailOpen(false);
    setActiveTab('tasks');

    recordSchedulingNavigation({
      tab: 'tasks',
      composition: effectiveComposition || undefined,
      instancePath,
    });
  };

  const switchTab = (nextTab: SchedFocusTab) => {
    disarmFocusRestore();
    setActiveTab(nextTab);
    setTimelineMode(false);
    setMobileRailOpen(false);
    if (c.schedFocus) c.setSchedFocus(null);
  };

  if (!c.projection) {
    if (c.projectionStatus === 'error') {
      return (
        <div className="document-page stage-fluid sched-stage" data-testid="scheduling-view">
          <PageHeader as="h1" className="sched-header-bar" title={t('editor.sched.title')} />
          <div className="sched-top-alert">
            <Banner
              tone="error"
              className="gw-notice-strip is-error"
              data-testid="sched-assembly-error-banner"
            >
              <div className="gw-notice-main">
                <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
                <div className="gw-notice-copy">
                  <span className="gw-notice-title">{t('editor.arch.loadErrorState')}</span>
                  {c.projectionError ? (
                    <span className="gw-notice-desc" data-copy-role="diagnostic">
                      {text(c.projectionError)}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="gw-notice-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RefreshCw size={12} aria-hidden="true" />}
                  disabled={Boolean(c.busy)}
                  data-testid="sched-assembly-retry-btn"
                  onClick={() => void c.loadAssemblyProjection({ force: true })}
                >
                  {t('action.retryRead')}
                </Button>
              </div>
            </Banner>
          </div>
        </div>
      );
    }
    return (
      <div className="document-page stage-fluid">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  return (
    <div className="document-page stage-fluid sched-stage" data-testid="scheduling-view">
      {/* Compact Unified Scheduling Header & Inline Dual Sub-Tab Strip */}
      <PageHeader
        as="h1"
        className="sched-header-bar"
        title={t('editor.sched.title')}
        meta={
          <>
            <Button
              variant="ghost"
              size="sm"
              className="sched-mobile-rail-btn"
              icon={<Menu size={15} aria-hidden="true" />}
              aria-label={t('editor.sched.master.openListAria')}
              aria-expanded={mobileRailOpen}
              onClick={() => setMobileRailOpen((open) => !open)}
              data-testid="sched-mobile-rail-toggle"
            />
            <Badge tone="neutral" className="sched-sc1-pill">
              SWC · RTE · Os (SC1)
            </Badge>
            <div
              className="sched-subtab-bar"
              role="tablist"
              aria-label={t('editor.sched.subTabsLabel')}
            >
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                icon={<Clock size={13} aria-hidden="true" />}
                aria-selected={activeTab === 'tasks'}
                className={`sched-subtab-btn${activeTab === 'tasks' ? ' is-active' : ''}`}
                data-testid="sched-tab-tasks"
                onClick={() => switchTab('tasks')}
              >
                <span>{t('editor.sched.tab.tasks')}</span>
                {assembly.available ? (
                  <span className="sched-subtab-count mono">{assembly.allEvents.length}</span>
                ) : null}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                icon={<GitFork size={13} aria-hidden="true" />}
                aria-selected={activeTab === 'assembly'}
                className={`sched-subtab-btn${activeTab === 'assembly' ? ' is-active' : ''}`}
                data-testid="sched-tab-assembly"
                onClick={() => switchTab('assembly')}
              >
                <span>{t('editor.sched.tab.assembly')}</span>
                {assembly.available ? (
                  <span className="sched-subtab-count mono">{assembly.stats.connectorCount}</span>
                ) : null}
              </Button>
            </div>
          </>
        }
        actions={
          <>
            {activeTab === 'tasks' && (sched.tasks.length > 0 || assembly.tasks.length > 0) ? (
              <Button
                variant="secondary"
                size="sm"
                icon={
                  timelineMode ? (
                    <ListOrdered size={13} aria-hidden="true" />
                  ) : (
                    <BarChart3 size={13} aria-hidden="true" />
                  )
                }
                className={`sched-timeline-toggle${timelineMode ? ' is-active' : ''}`}
                aria-pressed={timelineMode}
                data-testid="sched-timeline-toggle-btn"
                onClick={() => setTimelineMode((v) => !v)}
              >
                {timelineMode ? t('editor.sched.sequenceToggle') : t('editor.sched.timelineToggle')}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" className="sched-ecuc-btn" onClick={jumpToOsTree}>
              {t('editor.views.openInEcuc')}
            </Button>
          </>
        }
      />

      {assemblyLoadFailed ? (
        <div className="sched-top-alert">
          <Banner
            tone="error"
            className="gw-notice-strip is-error"
            data-testid="sched-assembly-error-banner"
          >
            <div className="gw-notice-main">
              <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
              <div className="gw-notice-copy">
                <span className="gw-notice-title">{t('shell.ipc.assembly_projection')}</span>
                {assemblyLoadError ? (
                  <span className="gw-notice-desc" data-copy-role="diagnostic">
                    {text(assemblyLoadError)}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="gw-notice-actions">
              <Button
                variant="secondary"
                size="sm"
                icon={<RefreshCw size={12} aria-hidden="true" />}
                disabled={Boolean(c.busy)}
                data-testid="sched-assembly-retry-btn"
                onClick={() => void c.loadAssemblyProjection({ force: true })}
              >
                {t('action.retryRead')}
              </Button>
            </div>
          </Banner>
        </div>
      ) : null}

      {staleReferencePath ? (
        <div className="sched-top-alert">
          <Banner
            tone="warning"
            className="gw-notice-strip is-warning"
            data-testid="sched-stale-ref-notice"
          >
            <div className="gw-notice-main">
              <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
              <span>
                {t('editor.sched.staleReferenceNotice', {
                  target: shortPathName(staleReferencePath),
                  path: staleReferencePath,
                })}
              </span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              icon={<X size={13} aria-hidden="true" />}
              aria-label={t('editor.dialog.dismiss')}
              onClick={() => setStaleReferencePath(null)}
            />
          </Banner>
        </div>
      ) : null}

      {activeTab === 'tasks' ? (
        <SchedulingTasksPanel
          controller={c}
          sched={sched}
          assembly={assembly}
          timelineMode={timelineMode}
          onChangeTimelineMode={setTimelineMode}
          mobileRailOpen={mobileRailOpen}
          onCloseMobileRail={() => setMobileRailOpen(false)}
          selectedBucket={selectedTaskBucket}
          onSelectBucket={(bucket) => {
            setSelectedTaskBucket(bucket);
            setTimelineMode(false);
            setMobileRailOpen(false);
          }}
          instanceFilter={taskInstanceFilter}
          highlightedEventPath={highlightedEventPath}
          highlightedEventInstance={highlightedEventInstance}
          focusRestoreNonce={focusRestore.active ? focusRestore.id : 0}
          onFocusRestoreConsumed={consumeFocusRestore}
          onSelectEvent={(ev) => {
            setHighlightedEventPath(ev?.event ?? null);
            setHighlightedEventInstance(ev?.instance ?? null);
          }}
          onClearInstanceFilter={() => {
            setTaskInstanceFilter(null);
            setHighlightedEventPath(null);
            setHighlightedEventInstance(null);
          }}
          onInspectPort={handleInspectPortFromEvent}
        />
      ) : (
        <PortAssemblyPanel
          controller={c}
          model={assembly}
          sched={sched}
          mobileRailOpen={mobileRailOpen}
          onCloseMobileRail={() => setMobileRailOpen(false)}
          delegationMode={delegationMode}
          onChangeDelegationMode={setDelegationMode}
          selectedComposition={effectiveComposition}
          onChangeComposition={(nextComp) => {
            setPendingCompositionFocus(null);
            setSelectedComposition(nextComp);
            setAssemblyInstanceFilter(null);
            setSelectedInstancePath(null);
            setSelectedBoundaryPortKey(null);
            clearAssemblyScroll();
          }}
          selectedInstancePath={validSelectedInstancePath}
          onSelectInstancePath={(instPath) => {
            setSelectedInstancePath(instPath);
            clearAssemblyScroll();
            setMobileRailOpen(false);
            if (c.schedFocus) c.setSchedFocus(null);
          }}
          selectedBoundaryPortKey={selectedBoundaryPortKey}
          onSelectBoundaryPortKey={(portKey) => {
            setSelectedBoundaryPortKey(portKey);
            setMobileRailOpen(false);
            if (c.schedFocus) c.setSchedFocus(null);
          }}
          explicitInstanceScrollRequest={assemblyScrollRequest}
          onExplicitInstanceScrollConsumed={handleAssemblyScrollConsumed}
          explicitConnectorLocateRequest={connectorLocateState.request}
          onExplicitConnectorLocateConsumed={handleConnectorLocateConsumed}
          initialLockEndpoint={lockedPortEndpoint}
          initialHighlightConnector={highlightedConnectorPath}
          initialInstanceFilter={assemblyInstanceFilter}
          onClearLocateFilter={() => setAssemblyInstanceFilter(null)}
          onJumpToRunnable={handleJumpToRunnableFromAssembly}
          onInspectTriggers={handleInspectTriggersFromAssembly}
          onLocateLegacyPort={locatePortTarget}
        />
      )}

      <BatchBar controller={c} />
    </div>
  );
}
