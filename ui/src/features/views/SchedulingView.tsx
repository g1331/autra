import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, Clock, GitFork, ListOrdered, Menu, X } from 'lucide-react';
import { useLocale } from '../../i18n';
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

export function SchedulingView({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const { store: navMemory, projectKey: navProjectKey } = useViewNavigationMemory();
  const [initialNav] = useState(() => {
    const saved = navMemory.getScheduling(navProjectKey);
    const hasFreshFocus = Boolean(
      c.schedFocus && c.schedFocus !== navMemory.getLastConsumedSchedFocus(navProjectKey),
    );
    return { saved, focus: hasFreshFocus ? c.schedFocus : null };
  });
  const [activeTab, setActiveTab] = useState<SchedFocusTab>(
    () => initialNav.focus?.tab ?? initialNav.saved?.activeTab ?? 'tasks',
  );
  const [timelineMode, setTimelineMode] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [selectedComposition, setSelectedComposition] = useState<string>(
    () => initialNav.focus?.composition ?? initialNav.saved?.selectedComposition ?? '',
  );
  const [delegationMode, setDelegationMode] = useState<boolean>(() =>
    initialNav.focus
      ? Boolean(initialNav.focus.delegation)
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
        ? (initialNav.focus.instancePath ?? null)
        : (initialNav.saved?.selectedInstancePath ?? null)
      : (initialNav.saved?.selectedInstancePath ?? null),
  );
  const [assemblyScrollTargetSeq, setAssemblyScrollTargetSeq] = useState<number>(() =>
    initialNav.focus?.tab === 'assembly' && initialNav.focus.instancePath ? 1 : 0,
  );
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
  const [staleReferencePath, setStaleReferencePath] = useState<string | null>(null);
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
  const assembly = useMemo(
    () => buildAssemblyViewModel(c.assemblyProjection, c.projection, selectedComposition || null),
    [c.assemblyProjection, c.projection, selectedComposition],
  );

  // Sync incoming cross-page or history focus requests (without creating dirty state)
  if (c.schedFocus !== appliedFocus) {
    setAppliedFocus(c.schedFocus);
    const focus = c.schedFocus;
    if (focus) {
      setActiveTab(focus.tab);
      setTimelineMode(false);
      setMobileRailOpen(false);
      if (focus.composition) setSelectedComposition(focus.composition);
      if (focus.delegation !== undefined) setDelegationMode(focus.delegation);
      if (focus.tab === 'tasks') {
        if (focus.taskPath) {
          setSelectedTaskBucket(focus.taskPath);
        } else if (focus.eventPath) {
          const matchedEv = assembly.allEvents.find(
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
        setSelectedInstancePath(focus.instancePath ?? null);
        if (focus.instancePath) {
          setAssemblyScrollTargetSeq((seq) => seq + 1);
        }
        setAssemblyInstanceFilter(
          !focus.portEndpoint && !focus.connectorPath ? (focus.instancePath ?? null) : null,
        );
        setLockedPortEndpoint(focus.portEndpoint ?? null);
        setHighlightedConnectorPath(focus.connectorPath ?? null);
      }
      if (
        assembly.available &&
        focus.instancePath &&
        !c.assemblyProjection?.instances.some((i) => i.path === focus.instancePath)
      ) {
        setStaleReferencePath(focus.instancePath);
      } else {
        setStaleReferencePath(null);
      }
    }
  }

  const effectiveComposition = selectedComposition || assembly.selectedComposition || '';

  useEffect(() => {
    if (!c.projection) return;
    navMemory.markSchedFocusConsumed(navProjectKey, c.schedFocus);
    navMemory.patchScheduling(navProjectKey, {
      activeTab,
      selectedComposition: effectiveComposition,
      delegationMode,
      selectedInstancePath,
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
    selectedInstancePath,
    selectedTaskBucket,
  ]);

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
    setAssemblyInstanceFilter(null);
    setLockedPortEndpoint(nextLockedEndpoint);
    setHighlightedConnectorPath(nextConnectorPath);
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
          onChangeComposition={setSelectedComposition}
          selectedInstancePath={selectedInstancePath}
          onSelectInstancePath={(instPath) => {
            setSelectedInstancePath(instPath);
            setMobileRailOpen(false);
            if (c.schedFocus) c.setSchedFocus(null);
          }}
          explicitInstanceScrollSeq={assemblyScrollTargetSeq}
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
