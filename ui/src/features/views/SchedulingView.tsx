import { useMemo, useState } from 'react';
import { AlertTriangle, GitFork, ListOrdered, X } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { SchedFocusTab } from '../../app/shellState';
import type { Workbench } from '../../app/useWorkbench';
import type { PortEndpoint } from '../../ipc/types';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { BatchBar } from '../editing/ObjectEditor';
import {
  buildAssemblyViewModel,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildSchedulingModel,
  endpointKey,
  shortPathName,
} from './model';
import type { SwcPortMappingRow } from './model';
import { SchedulingTasksPanel } from './SchedulingTasksPanel';
import { PortAssemblyPanel } from './PortAssemblyPanel';

export function SchedulingView({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const [activeTab, setActiveTab] = useState<SchedFocusTab>(() => c.schedFocus?.tab ?? 'tasks');
  const [selectedComposition, setSelectedComposition] = useState<string>(
    () => c.schedFocus?.composition ?? '',
  );
  const [delegationMode, setDelegationMode] = useState<boolean>(() =>
    Boolean(c.schedFocus?.delegation),
  );
  const [taskInstanceFilter, setTaskInstanceFilter] = useState<string | null>(() =>
    c.schedFocus?.tab === 'tasks' ? (c.schedFocus.instancePath ?? null) : null,
  );
  const [highlightedEventPath, setHighlightedEventPath] = useState<string | null>(
    () => c.schedFocus?.eventPath ?? null,
  );
  const [assemblyInstanceFilter, setAssemblyInstanceFilter] = useState<string | null>(() =>
    c.schedFocus?.tab === 'assembly' ? (c.schedFocus.instancePath ?? null) : null,
  );
  const [lockedPortEndpoint, setLockedPortEndpoint] = useState<PortEndpoint | null>(
    () => c.schedFocus?.portEndpoint ?? null,
  );
  const [highlightedConnectorPath, setHighlightedConnectorPath] = useState<string | null>(
    () => c.schedFocus?.connectorPath ?? null,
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

  // Sync incoming cross-page focus requests (without creating dirty state)
  if (c.schedFocus !== appliedFocus) {
    setAppliedFocus(c.schedFocus);
    const focus = c.schedFocus;
    if (focus) {
      setActiveTab(focus.tab);
      if (focus.composition) setSelectedComposition(focus.composition);
      if (focus.delegation !== undefined) setDelegationMode(focus.delegation);
      if (focus.tab === 'tasks') {
        setTaskInstanceFilter(focus.instancePath ?? null);
        setHighlightedEventPath(focus.eventPath ?? null);
      } else {
        setAssemblyInstanceFilter(focus.instancePath ?? null);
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

  const handleInspectPortFromEvent = (instancePath: string, portPath: string) => {
    const endpoint: PortEndpoint = { context: instancePath, port: portPath };
    const portView = assembly.portByKey.get(endpointKey(endpoint));
    const feedingConn = assembly.connectors.find(
      (conn) =>
        endpointKey(conn.connector.to) === endpointKey(endpoint) ||
        endpointKey(conn.connector.from) === endpointKey(endpoint),
    );
    if (portView?.isAssemblyOrigin) {
      setDelegationMode(false);
      setLockedPortEndpoint(endpoint);
      setHighlightedConnectorPath(feedingConn?.connector.path ?? null);
      setAssemblyInstanceFilter(null);
    } else if (feedingConn) {
      setDelegationMode(feedingConn.connector.delegation);
      setLockedPortEndpoint(feedingConn.connector.from);
      setHighlightedConnectorPath(feedingConn.connector.path);
      setAssemblyInstanceFilter(null);
    } else {
      setAssemblyInstanceFilter(instancePath);
      setLockedPortEndpoint(null);
      setHighlightedConnectorPath(null);
    }
    setActiveTab('assembly');
    if (c.schedFocus) c.setSchedFocus(null);
  };

  const handleInspectTriggersFromAssembly = (instancePath: string) => {
    setTaskInstanceFilter(instancePath);
    setHighlightedEventPath(null);
    setActiveTab('tasks');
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
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">{t('editor.sched.title')}</span>
            <span className="role-tag role-purple">SWC · RTE · Os (SC1)</span>
          </h1>
          <p className="stage-subtitle">{t('editor.sched.subtitle')}</p>
        </div>
        <div className="stage-actions">
          <button type="button" onClick={jumpToOsTree}>
            {t('editor.views.openInEcuc')}
          </button>
        </div>
      </header>

      {/* Dual Sub-Tab Strip: Tasks & Events (default) | Port Assembly */}
      <div className="sched-subtab-bar" role="tablist" aria-label={t('editor.sched.subTabsLabel')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tasks'}
          className={`sched-subtab-btn${activeTab === 'tasks' ? ' is-active' : ''}`}
          data-testid="sched-tab-tasks"
          onClick={() => {
            setActiveTab('tasks');
            if (c.schedFocus) c.setSchedFocus(null);
          }}
        >
          <ListOrdered size={14} aria-hidden="true" />
          <span>{t('editor.sched.tab.tasks')}</span>
          {assembly.available ? (
            <span className="sched-subtab-count mono">{assembly.allEvents.length}</span>
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'assembly'}
          className={`sched-subtab-btn${activeTab === 'assembly' ? ' is-active' : ''}`}
          data-testid="sched-tab-assembly"
          onClick={() => {
            setActiveTab('assembly');
            if (c.schedFocus) c.setSchedFocus(null);
          }}
        >
          <GitFork size={14} aria-hidden="true" />
          <span>{t('editor.sched.tab.assembly')}</span>
          {assembly.available ? (
            <span className="sched-subtab-count mono">{assembly.stats.connectorCount}</span>
          ) : null}
        </button>
      </div>

      {staleReferencePath ? (
        <div className="gw-notice-strip is-warning" data-testid="sched-stale-ref-notice">
          <div className="gw-notice-main">
            <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
            <span>
              {t('editor.sched.staleReferenceNotice', {
                target: shortPathName(staleReferencePath),
                path: staleReferencePath,
              })}
            </span>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label={t('editor.dialog.dismiss')}
            onClick={() => setStaleReferencePath(null)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {activeTab === 'tasks' ? (
        <SchedulingTasksPanel
          controller={c}
          sched={sched}
          assembly={assembly}
          instanceFilter={taskInstanceFilter}
          highlightedEventPath={highlightedEventPath}
          onClearInstanceFilter={() => {
            setTaskInstanceFilter(null);
            setHighlightedEventPath(null);
          }}
          onInspectPort={handleInspectPortFromEvent}
        />
      ) : (
        <PortAssemblyPanel
          controller={c}
          model={assembly}
          sched={sched}
          delegationMode={delegationMode}
          onChangeDelegationMode={setDelegationMode}
          selectedComposition={effectiveComposition}
          onChangeComposition={setSelectedComposition}
          initialLockEndpoint={lockedPortEndpoint}
          initialHighlightConnector={highlightedConnectorPath}
          initialInstanceFilter={assemblyInstanceFilter}
          onClearLocateFilter={() => setAssemblyInstanceFilter(null)}
          onInspectTriggers={handleInspectTriggersFromAssembly}
          onLocateLegacyPort={locatePortTarget}
        />
      )}

      <BatchBar controller={c} />
    </div>
  );
}
