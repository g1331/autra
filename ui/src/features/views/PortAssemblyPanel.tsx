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
import type {
  AssemblyCandidate,
  AssemblyChange,
  AssemblyPreview,
  ConnectionQuery,
  InstanceEvent,
  PortEndpoint,
  SwcInstance,
} from '../../ipc/types';
import { CollapsiblePanel, Disclosure } from '../../shared/ui/Collapsible';
import { SelectField } from '../../shared/ui/SelectField';
import { DisabledTooltip } from '../../shared/ui/Tooltip';
import { errorText } from '../../shared/ui/forms';
import {
  endpointKey,
  findReplaceableConnector,
  resolveEventBindingMode,
  shortPathName,
  suggestUniqueShortName,
  type AssemblyConnectorView,
  type AssemblyPortView,
  type AssemblyViewModel,
  type SchedulingModel,
  type SwcPortMappingRow,
} from './model';
import {
  AddInstanceDialog,
  AddPortDialog,
  AssemblyRemoveDialog,
  ConnectionPreviewDialog,
  RenameInstanceDialog,
  type AssemblyRemoveTarget,
} from './AssemblyAuthoringDialogs';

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
  initialLockEndpoint: PortEndpoint | null;
  initialHighlightConnector: string | null;
  initialInstanceFilter: string | null;
  onClearLocateFilter: () => void;
  onJumpToRunnable: (event: InstanceEvent) => void;
  onInspectTriggers: (instancePath: string, portEndpoint?: PortEndpoint) => void;
  onLocateLegacyPort: (row: SwcPortMappingRow) => void;
}) {
  const { t, text } = useLocale();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLElement | null>(null);
  const rightBodyRef = useRef<HTMLDivElement | null>(null);

  const [narrowLayout, setNarrowLayout] = useState(false);
  const [railSearch, setRailSearch] = useState('');
  const [rightSearch, setRightSearch] = useState('');
  const [detailSearch, setDetailSearch] = useState('');
  const [connectorScope, setConnectorScope] = useState<'instance' | 'all'>('instance');
  const [onlyConnectable, setOnlyConnectable] = useState(false);
  const [composerOpen, setComposerOpen] = useState<boolean>(() => Boolean(initialLockEndpoint));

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
  const [addInstanceOpen, setAddInstanceOpen] = useState(false);
  const [addPortOpen, setAddPortOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SwcInstance | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AssemblyRemoveTarget | null>(null);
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

  useLayoutEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setNarrowLayout(w < 760);
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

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
  }, [model.instances, selectedInstancePath, initialInstanceFilter, connectorCountByInstance]);

  // Active boundary port in Delegation mode
  const activeBoundaryPort = useMemo(() => {
    if (!delegationMode || model.boundaryPorts.length === 0) return null;
    if (lockedSourceKey) {
      const hit = model.boundaryPorts.find((p) => p.key === lockedSourceKey);
      if (hit) return hit;
    }
    return model.boundaryPorts[0];
  }, [delegationMode, model.boundaryPorts, lockedSourceKey]);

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

  const lockSourcePort = (portView: AssemblyPortView) => {
    setComposerOpen(true);
    setLockedSourceKey(portView.key);
    setSelectedTargetKey(null);
    setReplaceConnector(null);
    setConnectorNameTouched(false);
  };

  const unlockSource = () => {
    setSelectedTargetKey(null);
    setReplaceConnector(null);
    setLockedSourceKey(null);
  };

  const toggleComposer = () => {
    if (composerOpen) {
      setComposerOpen(false);
      setSelectedTargetKey(null);
      setReplaceConnector(null);
      return;
    }
    setComposerOpen(true);
    if (delegationMode) {
      if (activeBoundaryPort) setLockedSourceKey(activeBoundaryPort.key);
    } else if (activeInstance) {
      const origins = activeInstance.ports.filter((p) => p.isAssemblyOrigin);
      if (
        origins.length > 0 &&
        (!lockedSource || lockedSource.port.endpoint.context !== activeInstance.instance.path)
      ) {
        setLockedSourceKey(origins[0].key);
      }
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

  // Esc steps back cleanly: target -> locked source -> close composer
  const handleWorkspaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    if (selectedTargetKey) {
      event.preventDefault();
      event.stopPropagation();
      setSelectedTargetKey(null);
      setReplaceConnector(null);
    } else if (lockedSourceKey && composerOpen) {
      event.preventDefault();
      event.stopPropagation();
      unlockSource();
    } else if (composerOpen) {
      event.preventDefault();
      event.stopPropagation();
      setComposerOpen(false);
    }
  };

  const handleRailKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const container = railRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-rail-item="true"]'));
    const idx = items.indexOf(event.currentTarget);
    if (idx < 0) return;
    const nextIdx = event.key === 'ArrowDown' ? idx + 1 : idx - 1;
    if (nextIdx >= 0 && nextIdx < items.length) {
      event.preventDefault();
      items[nextIdx].focus();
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

  // Target candidates for the composer (actionable statuses sorted first when fresh)
  const sortedCandidatePorts = useMemo(() => {
    const ports: AssemblyPortView[] = [];
    for (const inst of model.instances) {
      for (const p of inst.ports) {
        if (rightQuery) {
          const hay =
            `${inst.shortName} ${inst.typeName} ${p.portName} ${p.interfaceName} ${p.port.interface}`.toLowerCase();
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
    rightQuery,
    onlyConnectable,
    lockedSource,
    candidatesFresh,
    candidatesState.items,
    delegationMode,
  ]);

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
      }
      if (!q) return true;
      const hay = [
        conn.shortName,
        conn.connector.path,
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
    detailSearch,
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
    const status: 'idle' | 'pending' | 'connectable' | 'connected' | 'blocked' = !lockedSource
      ? 'idle'
      : isPending
        ? 'pending'
        : cand
          ? cand.status
          : 'pending';

    const replaceable =
      lockedSource && cand && model.selectedComposition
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

    const reasonText = cand?.reason ? text(cand.reason) : null;
    const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;

    return (
      <div
        key={portView.key}
        role="button"
        tabIndex={0}
        className={`asm-port-row asm-cand-row${isSelected ? ' is-selected' : ''}${status === 'blocked' ? ' is-blocked' : ''}${status === 'connected' ? ' is-connected' : ''}`}
        data-right-port-key={portView.key}
        data-right-port-row="true"
        data-candidate-status={status}
        data-testid={`asm-right-port-${portView.contextName}-${portView.portName}`}
        aria-disabled={status === 'blocked' && !replaceable ? 'true' : undefined}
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
          }
        }}
      >
        <div className="asm-port-row-top">
          <span className="asm-port-name-wrap">
            {status === 'blocked' ? (
              <Ban size={12} className="asm-blocked-icon" aria-hidden="true" />
            ) : status === 'connected' ? (
              <Check size={12} className="asm-connected-icon" aria-hidden="true" />
            ) : null}
            <span className="mono asm-port-name" title={portView.port.endpoint.port}>
              {portView.contextName} / {portView.portName}
            </span>
          </span>
          <div className="asm-port-badges">
            <span className="gw-pill purple">{roleText}</span>
            {status === 'connectable' ? (
              <span className="gw-pill ok">{t('editor.sched.assembly.statusConnectable')}</span>
            ) : status === 'connected' ? (
              <span className="gw-pill blue">{t('editor.sched.assembly.statusConnected')}</span>
            ) : status === 'blocked' ? (
              <span className="gw-pill err">{t('editor.sched.assembly.statusBlocked')}</span>
            ) : status === 'pending' ? (
              <span className="gw-pill warn">{t('editor.sched.assembly.statusPending')}</span>
            ) : null}
          </div>
        </div>

        <div className="asm-port-row-meta mono">
          <span title={portView.port.interface} className="cell-ellipsis">
            {portView.interfaceName || '—'}
          </span>
          {portView.queueLengthSummary ? (
            <span className="asm-port-flow-tag">{portView.queueLengthSummary}</span>
          ) : null}
        </div>

        {/* Always-visible inline rejection reason (zh-CN & en) */}
        {status === 'blocked' && reasonText ? (
          <div
            className="asm-candidate-reason"
            data-testid={`asm-reject-reason-${portView.contextName}-${portView.portName}`}
          >
            <span className="asm-candidate-reason-text">{reasonText}</span>
            <div className="asm-candidate-reason-actions" onClick={(e) => e.stopPropagation()}>
              {replaceable && !writeBlocked ? (
                <button
                  type="button"
                  className="ghost-button gw-mini-btn"
                  data-testid={`asm-replace-btn-${portView.contextName}-${portView.portName}`}
                  onClick={() => selectTargetPort(portView, replaceable)}
                >
                  <RefreshCw size={11} aria-hidden="true" />
                  <span>{t('editor.sched.assembly.replaceAction')}</span>
                </button>
              ) : null}
              <button
                type="button"
                className="ghost-button gw-mini-btn"
                data-testid={`asm-locate-iface-${portView.contextName}-${portView.portName}`}
                onClick={() =>
                  locateByPath(
                    cand?.objectPath || portView.port.interface || portView.port.endpoint.port,
                  )
                }
              >
                <MapPin size={11} aria-hidden="true" />
                <span>
                  {replaceable
                    ? t('editor.sched.assembly.locateConnection')
                    : t('editor.sched.assembly.locateInterface')}
                </span>
              </button>
            </div>
          </div>
        ) : null}

        {status === 'connected' && existingConnected ? (
          <div className="asm-candidate-connected-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="ghost-button gw-mini-btn"
              onClick={() => setHighlightedConnectorPath(existingConnected.connector.path)}
            >
              <MapPin size={11} aria-hidden="true" />
              <span>{t('editor.sched.assembly.locateConnection')}</span>
            </button>
            <DisabledTooltip disabled={writeBlocked} reason={writeBlockedReason}>
              <button
                type="button"
                className="ghost-button gw-mini-btn is-danger"
                disabled={writeBlocked}
                data-testid={`asm-disconnect-cand-${existingConnected.shortName}`}
                onClick={() => setRemoveTarget({ kind: 'connector', connector: existingConnected })}
              >
                <Link2Off size={11} aria-hidden="true" />
                <span>{t('editor.sched.assembly.disconnectAction')}</span>
              </button>
            </DisabledTooltip>
          </div>
        ) : null}
      </div>
    );
  };

  const renderLegacyPortsDisclosure = () => (
    <section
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
                      <span className="cell-ellipsis">{row.swcName}</span>
                    </td>
                    <td className="mono" title={row.portName}>
                      <span className="cell-ellipsis">{row.portName}</span>
                    </td>
                    <td className="cell-nowrap">
                      <span className="role-tag role-purple">{row.direction}</span>
                    </td>
                    <td className="mono secondary" title={row.targetLabel}>
                      {row.targetLabel}
                    </td>
                    <td className="mono secondary" title={row.runnableName}>
                      {row.runnableName}
                    </td>
                    <td className="cell-nowrap">
                      <button
                        type="button"
                        className="ghost-button comm-locate-btn"
                        onClick={() => onLocateLegacyPort(row)}
                      >
                        {t('action.locate')} →
                      </button>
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
    </section>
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

  return (
    <div
      ref={shellRef}
      className={`sched-md-shell asm-md-shell${narrowLayout ? ' is-narrow' : ''}`}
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
          className="segmented-control asm-rail-mode"
          role="tablist"
          aria-label={t('editor.sched.assembly.modeLabel')}
        >
          <button
            type="button"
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
          </button>
          <button
            type="button"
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
          </button>
        </div>

        <div className="sched-rail-scroll">
          <div className="sched-rail-section">
            {delegationMode
              ? t('editor.sched.assembly.boundarySection')
              : t('editor.sched.assembly.instancesSection')}
          </div>

          {delegationMode ? (
            filteredBoundaryPorts.length > 0 ? (
              filteredBoundaryPorts.map((portView) => {
                const isActive = activeBoundaryPort?.key === portView.key;
                const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;
                return (
                  <button
                    key={portView.key}
                    type="button"
                    data-rail-item="true"
                    data-left-port-key={portView.key}
                    data-testid={`asm-left-port-${portView.contextName}-${portView.portName}`}
                    aria-pressed={lockedSourceKey === portView.key}
                    aria-current={isActive ? 'true' : undefined}
                    className={`sched-rail-item${isActive ? ' is-active' : ''}`}
                    onKeyDown={handleRailKeyDown}
                    onClick={() => {
                      setConnectorScope('instance');
                      lockSourcePort(portView);
                      onCloseMobileRail();
                    }}
                  >
                    <span className="sched-rail-icon is-purple">
                      <GitFork size={14} aria-hidden="true" />
                    </span>
                    <span className="sched-rail-copy">
                      <strong className="mono cell-ellipsis" title={portView.port.endpoint.port}>
                        {portView.portName}
                      </strong>
                      <small className="cell-ellipsis">
                        {roleText} · {delegationFlowText(portView)}
                      </small>
                    </span>
                    <span className="sched-rail-badge mono">{portView.connectionCount}</span>
                  </button>
                );
              })
            ) : (
              <div className="sched-empty-state">{t('editor.sched.assembly.noBoundaryPorts')}</div>
            )
          ) : filteredRailInstances.length > 0 ? (
            filteredRailInstances.map((inst) => {
              const isActive = activeInstance?.instance.path === inst.instance.path;
              const connCount = connectorCountByInstance.get(inst.instance.path) ?? 0;
              return (
                <button
                  key={inst.instance.path}
                  type="button"
                  data-rail-item="true"
                  data-instance-group={inst.instance.path}
                  data-testid={`asm-instance-item-${inst.shortName}`}
                  aria-current={isActive ? 'true' : undefined}
                  className={`sched-rail-item${isActive ? ' is-active' : ''}`}
                  onKeyDown={handleRailKeyDown}
                  onClick={() => {
                    onSelectInstancePath(inst.instance.path);
                    setConnectorScope('instance');
                    setSelectedTargetKey(null);
                    setReplaceConnector(null);
                    if (composerOpen && lockedSourceKey) {
                      const firstOrigin = inst.ports.find((p) => p.isAssemblyOrigin);
                      setLockedSourceKey(firstOrigin?.key ?? null);
                    }
                  }}
                >
                  <span className="sched-rail-icon is-purple">
                    <GitFork size={14} aria-hidden="true" />
                  </span>
                  <span className="sched-rail-copy">
                    <strong className="mono cell-ellipsis" title={inst.instance.path}>
                      {inst.shortName}
                    </strong>
                    <small className="cell-ellipsis" title={inst.instance.typePath}>
                      {inst.typeName}
                      {inst.sharedInstanceCount > 1 ? ` · ${inst.sharedInstanceCount}` : ''}
                    </small>
                  </span>
                  <span className="sched-rail-badge mono">{connCount}</span>
                </button>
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
          <div className="asm-top-bar" data-testid="asm-top-bar">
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
                <span className="gw-pill neutral">
                  {t('editor.sched.assembly.statInstances', { count: model.stats.instanceCount })}
                </span>
                <span className="gw-pill blue">
                  {t('editor.sched.assembly.statConnectors', { count: model.stats.connectorCount })}
                </span>
                <span className={`gw-pill ${model.stats.pendingCount > 0 ? 'warn' : 'ok'}`}>
                  {t('editor.sched.assembly.statPending', { count: model.stats.pendingCount })}
                </span>
                {model.stats.directlyInvokedEventCount > 0 ? (
                  <span
                    className="gw-pill neutral"
                    data-testid="asm-stat-directly-invoked"
                    title={t('editor.sched.master.directlyInvokedDesc')}
                  >
                    {t('editor.sched.assembly.statDirectlyInvoked', {
                      count: model.stats.directlyInvokedEventCount,
                    })}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="asm-top-actions">
              <DisabledTooltip disabled={addInstanceDisabled} reason={addInstanceReason}>
                <button
                  type="button"
                  disabled={addInstanceDisabled}
                  onClick={() => setAddInstanceOpen(true)}
                  data-testid="asm-add-instance-btn"
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>{t('editor.sched.assembly.addInstanceAction')}</span>
                </button>
              </DisabledTooltip>
              <DisabledTooltip disabled={addPortDisabled} reason={addPortReason}>
                <button
                  type="button"
                  disabled={addPortDisabled}
                  onClick={() => setAddPortOpen(true)}
                  data-testid="asm-add-port-btn"
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>{t('editor.sched.assembly.addPortAction')}</span>
                </button>
              </DisabledTooltip>
            </div>
          </div>

          {initialInstanceFilter ? (
            <div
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
              <button
                type="button"
                className="ghost-button gw-mini-btn"
                onClick={onClearLocateFilter}
              >
                <X size={12} aria-hidden="true" />
                <span>{t('editor.sched.clearTempFilter')}</span>
              </button>
            </div>
          ) : null}

          {model.readOnlyReason ? (
            <div
              className="gw-notice-strip is-warning sched-inline-alert"
              data-testid="asm-readonly-notice"
            >
              <div className="gw-notice-main">
                <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
                <span>{text(model.readOnlyReason)}</span>
              </div>
            </div>
          ) : null}

          {model.generationDiagnostics.length > 0 ? (
            <div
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
            </div>
          ) : null}

          {model.instances.length === 0 ? (
            <div className="gw-empty-box" data-testid="asm-empty-instances">
              <p data-copy-role="standing" data-copy-key="editor.sched.assembly.noInstancesGuide">
                {t('editor.sched.assembly.noInstancesGuide')}
              </p>
              <DisabledTooltip disabled={addInstanceDisabled} reason={addInstanceReason}>
                <button
                  type="button"
                  className="primary-button"
                  disabled={addInstanceDisabled}
                  onClick={() => setAddInstanceOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{t('editor.sched.assembly.addInstanceAction')}</span>
                </button>
              </DisabledTooltip>
            </div>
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
                      <span className="role-tag role-purple">
                        {t('editor.sched.assembly.sharedTypeCount', {
                          count: activeInstance.sharedInstanceCount,
                        })}
                      </span>
                    ) : null}
                  </div>
                  <p className="sched-detail-subtitle mono" data-copy-role="data">
                    {delegationMode && activeBoundaryPort
                      ? `${selectedComposition} · ${activeBoundaryPort.interfaceName} · ${delegationFlowText(activeBoundaryPort)}`
                      : activeInstance
                        ? `${selectedComposition} · ${activeInstance.typeName} · ${t('editor.sched.assembly.instanceConnCount', { count: activeInstanceConnectorsCount })}`
                        : selectedComposition}
                  </p>
                </div>

                <div className="sched-detail-bar-actions">
                  {!delegationMode && activeInstance ? (
                    <>
                      <button
                        type="button"
                        className="icon-button asm-icon-mini"
                        title={t('action.copyPath')}
                        aria-label={t('action.copyPath')}
                        onClick={() => copyTextQuietly(activeInstance.instance.path)}
                      >
                        <Copy size={12} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ghost-button"
                        data-testid={`asm-view-triggers-${activeInstance.shortName}`}
                        onClick={() => onInspectTriggers(activeInstance.instance.path)}
                      >
                        {t('editor.sched.assembly.viewTriggers')}
                      </button>
                      <DisabledTooltip disabled={writeBlocked} reason={writeBlockedReason}>
                        <button
                          type="button"
                          className="icon-button asm-icon-mini"
                          title={writeBlockedReason ?? t('editor.sched.assembly.renameAction')}
                          aria-label={t('editor.sched.assembly.renameAction')}
                          disabled={writeBlocked}
                          data-testid={`asm-rename-inst-${activeInstance.shortName}`}
                          onClick={() => setRenameTarget(activeInstance.instance)}
                        >
                          <Pencil size={12} aria-hidden="true" />
                        </button>
                      </DisabledTooltip>
                      <DisabledTooltip disabled={writeBlocked} reason={writeBlockedReason}>
                        <button
                          type="button"
                          className="icon-button asm-icon-mini is-danger"
                          title={writeBlockedReason ?? t('editor.sched.assembly.deleteAction')}
                          aria-label={t('editor.sched.assembly.deleteAction')}
                          disabled={writeBlocked}
                          data-testid={`asm-delete-inst-${activeInstance.shortName}`}
                          onClick={() =>
                            setRemoveTarget({ kind: 'instance', instance: activeInstance.instance })
                          }
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </DisabledTooltip>
                    </>
                  ) : null}

                  <button
                    type="button"
                    className={
                      composerOpen
                        ? 'sched-timeline-toggle is-active'
                        : 'primary-button gw-primary-cta'
                    }
                    aria-expanded={composerOpen}
                    data-testid="asm-connect-port-toggle-btn"
                    onClick={toggleComposer}
                  >
                    {composerOpen ? (
                      <X size={13} aria-hidden="true" />
                    ) : (
                      <Plus size={13} aria-hidden="true" />
                    )}
                    <span>
                      {composerOpen
                        ? t('editor.sched.assembly.hideComposerCta')
                        : t('editor.sched.assembly.connectPortCta')}
                    </span>
                  </button>
                </div>
              </div>

              {/* On-Demand Port Connection Composer (hidden by default; expands smoothly on demand) */}
              <CollapsiblePanel open={composerOpen} id="asm-candidates-panel">
                <section className="asm-composer-card" data-testid="asm-candidates-drawer">
                  <div className="asm-composer-head">
                    <div className="asm-composer-title-group">
                      <Link2 size={14} aria-hidden="true" />
                      <strong>{t('editor.sched.assembly.composerHeading')}</strong>
                      {lockedSource ? (
                        <span className="gw-pill blue mono">
                          {lockedSource.contextName}.{lockedSource.portName}
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="ghost-button gw-mini-btn"
                      onClick={() => setComposerOpen(false)}
                    >
                      <X size={12} aria-hidden="true" />
                      <span>{t('action.close')}</span>
                    </button>
                  </div>

                  {/* Narrow viewport locked-source summary */}
                  {narrowLayout && lockedSource ? (
                    <div className="asm-narrow-locked-card" data-testid="asm-narrow-source-summary">
                      <div className="asm-narrow-locked-head">
                        <div className="asm-narrow-locked-title">
                          <Lock size={13} aria-hidden="true" />
                          <span className="mono cell-strong">
                            {lockedSource.contextName}.{lockedSource.portName}
                          </span>
                          <span className="gw-pill purple">
                            {lockedSource.port.direction} · {lockedSource.interfaceKind}
                          </span>
                          <ArrowRight size={13} aria-hidden="true" />
                          <span className="gw-pill neutral">
                            {delegationMode
                              ? delegationFlowText(lockedSource)
                              : lockedSource.interfaceKind === 'CS'
                                ? t('editor.sched.assembly.wireCall')
                                : 'S/R'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="ghost-button gw-mini-btn"
                          data-testid="asm-narrow-change-source-btn"
                          onClick={unlockSource}
                        >
                          <ArrowLeft size={12} aria-hidden="true" />
                          <span>{t('editor.sched.assembly.changeSourceAction')}</span>
                        </button>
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
                            return (
                              <button
                                key={portView.key}
                                type="button"
                                className={`asm-origin-chip${isLocked ? ' is-locked' : ''}`}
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
                                {isLocked ? <Lock size={11} aria-hidden="true" /> : null}
                                <span className="mono">
                                  {portView.contextName !== activeInstance?.shortName
                                    ? `${portView.contextName}.${portView.portName}`
                                    : portView.portName}
                                </span>
                                <span className="gw-pill purple">{roleText}</span>
                                <span className="mono secondary">{portView.interfaceName}</span>
                              </button>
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
                    <div className="asm-candidates-toolbar">
                      <div className="sched-search-wrap">
                        <Search size={13} className="sched-search-icon" aria-hidden="true" />
                        <input
                          type="search"
                          className="sched-search-input"
                          value={rightSearch}
                          onChange={(e) => setRightSearch(e.target.value)}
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
                    </div>

                    <div ref={rightBodyRef} className="asm-candidates-list">
                      {candidatesError ? (
                        <div className="asm-inline-banner is-error">
                          <AlertTriangle size={14} aria-hidden="true" />
                          <span>{candidatesError}</span>
                        </div>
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
                          <span className="gw-pill purple">
                            {delegationMode
                              ? t('editor.sched.assembly.wireDelegation')
                              : lockedSource.interfaceKind === 'CS'
                                ? t('editor.sched.assembly.wireCall')
                                : 'Assembly · S/R'}
                          </span>
                          <span>
                            {lockedSource.contextName}.{lockedSource.portName} →{' '}
                            {selectedTarget.contextName}.{selectedTarget.portName}
                          </span>
                        </div>
                        {replaceConnector ? (
                          <div
                            className="cell-hint-warn mono"
                            data-testid="asm-replace-diff-summary"
                          >
                            {t('editor.sched.assembly.replaceSummary', {
                              old: `${replaceConnector.fromContextName}.${replaceConnector.fromPortName} → ${replaceConnector.toContextName}.${replaceConnector.toPortName}`,
                              next: `${lockedSource.contextName}.${lockedSource.portName} → ${selectedTarget.contextName}.${selectedTarget.portName}`,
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
                          const canConnect =
                            Boolean(buildConnectRequest()) && !writeBlocked && !busyAction;
                          const connectDisabledReason = busyAction
                            ? t('editor.sched.events.reorderingBusy')
                            : (writeBlockedReason ??
                              (!buildConnectRequest()
                                ? t('editor.sched.assembly.invalidConnectorName')
                                : null));
                          return (
                            <>
                              <DisabledTooltip
                                disabled={!canConnect}
                                reason={connectDisabledReason}
                              >
                                <button
                                  type="button"
                                  disabled={!canConnect}
                                  onClick={() => void handlePreviewConnection()}
                                  data-testid="asm-preview-connect-btn"
                                >
                                  <FileDiff size={13} aria-hidden="true" />
                                  <span>{t('editor.sched.assembly.previewDiff')}</span>
                                </button>
                              </DisabledTooltip>
                              <DisabledTooltip
                                disabled={!canConnect}
                                reason={connectDisabledReason}
                              >
                                <button
                                  type="button"
                                  className="primary-button"
                                  disabled={!canConnect}
                                  onClick={() => void handleDirectConnect()}
                                  data-testid="asm-apply-connect-btn"
                                >
                                  <Link2 size={13} aria-hidden="true" />
                                  <span>
                                    {replaceConnector
                                      ? t('editor.sched.assembly.replaceAction')
                                      : t('editor.sched.assembly.connectAction')}
                                  </span>
                                </button>
                              </DisabledTooltip>
                            </>
                          );
                        })()}
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => {
                            setSelectedTargetKey(null);
                            setReplaceConnector(null);
                          }}
                        >
                          {t('action.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </section>
              </CollapsiblePanel>

              {/* Sender -> Receiver Connection Route Cards */}
              <section className="asm-routes-section" data-testid="asm-connectors-detail-section">
                <div className="sched-seq-toolbar">
                  <div className="asm-routes-heading-group">
                    <span className="sched-seq-heading">
                      {t('editor.sched.assembly.routesHeading')}
                    </span>
                    <div className="segmented-control asm-scope-seg" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={connectorScope === 'instance'}
                        className={`seg-btn${connectorScope === 'instance' ? ' active' : ''}`}
                        data-testid="asm-scope-instance"
                        onClick={() => setConnectorScope('instance')}
                      >
                        {t('editor.sched.assembly.scopeInstance')}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={connectorScope === 'all'}
                        className={`seg-btn${connectorScope === 'all' ? ' active' : ''}`}
                        data-testid="asm-scope-all"
                        onClick={() => setConnectorScope('all')}
                      >
                        {t('editor.sched.assembly.scopeAll')} ({model.connectors.length})
                      </button>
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
                </div>

                <div className="sched-table-card">
                  {visibleConnectors.length > 0 ? (
                    visibleConnectors.map((conn) => {
                      const isHighlighted = highlightedConnectorPath === conn.connector.path;
                      const fromPortView = model.portByKey.get(endpointKey(conn.connector.from));
                      const toPortView = model.portByKey.get(endpointKey(conn.connector.to));
                      const queueText =
                        fromPortView?.queueLengthSummary ?? toPortView?.queueLengthSummary ?? null;
                      const wireLabel =
                        conn.kind === 'delegation'
                          ? t('editor.sched.assembly.wireDelegation')
                          : conn.kind === 'assembly-cs'
                            ? `C/S · ${t('editor.sched.assembly.wireCall')}`
                            : 'S/R';
                      const kindPillText =
                        conn.kind === 'delegation'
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

                      return (
                        <div
                          key={conn.connector.path}
                          data-connector-row={conn.connector.path}
                          className={`asm-route-card${isHighlighted ? ' is-highlighted' : ''}`}
                        >
                          <div className="asm-route-main">
                            <div className="asm-route-end">
                              <small className="mono" title={conn.connector.from.context}>
                                {conn.fromContextName}
                                {conn.fromDirection ? ` · ${conn.fromDirection}` : ''}
                              </small>
                              <strong
                                className={`mono${isActiveFrom ? ' is-teal' : ''}`}
                                title={conn.connector.from.port}
                              >
                                {conn.fromPortName}
                              </strong>
                            </div>

                            <div
                              className={`asm-route-wire${conn.connector.delegation ? ' is-delegation' : ''}${conn.flowDirection === 'right-to-left' ? ' is-reverse' : ''}`}
                            >
                              <span className="asm-route-wire-label">{wireLabel}</span>
                              <div className="asm-route-wire-line" aria-hidden="true" />
                            </div>

                            <div className="asm-route-end">
                              <small className="mono" title={conn.connector.to.context}>
                                {conn.toContextName}
                                {conn.toDirection ? ` · ${conn.toDirection}` : ''}
                              </small>
                              <strong
                                className={`mono${isActiveTo ? ' is-teal' : ''}`}
                                title={conn.connector.to.port}
                              >
                                {conn.toPortName}
                              </strong>
                            </div>
                          </div>

                          <div className="asm-route-footer">
                            <div className="asm-route-meta">
                              <span
                                className={`gw-pill ${conn.connector.delegation ? 'teal' : 'purple'}`}
                              >
                                {kindPillText}
                              </span>
                              <code className="asm-route-meta-code" title={conn.connector.path}>
                                {conn.interfaceName || '—'}
                                {queueText ? ` · ${queueText}` : ''}
                                {` · ${conn.shortName}`}
                              </code>
                            </div>

                            <div className="sched-row-actions">
                              <button
                                type="button"
                                className="ghost-button gw-mini-btn"
                                onClick={() => {
                                  onChangeDelegationMode(conn.connector.delegation);
                                  setComposerOpen(true);
                                  setLockedSourceKey(endpointKey(conn.connector.from));
                                  setHighlightedConnectorPath(conn.connector.path);
                                }}
                              >
                                {t('editor.sched.assembly.focusWire')}
                              </button>
                              <DisabledTooltip disabled={writeBlocked} reason={writeBlockedReason}>
                                <button
                                  type="button"
                                  className="ghost-button gw-mini-btn is-danger"
                                  disabled={writeBlocked}
                                  data-testid={`asm-detail-disconnect-${conn.shortName}`}
                                  onClick={() =>
                                    setRemoveTarget({ kind: 'connector', connector: conn })
                                  }
                                >
                                  <Link2Off size={11} aria-hidden="true" />
                                  <span>{t('editor.sched.assembly.disconnectAction')}</span>
                                </button>
                              </DisabledTooltip>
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
              </section>

              {/* Related Execution Sequence Chips (bidirectional jump back to Tasks & Events) */}
              {!delegationMode && activeInstance ? (
                <section className="asm-related-seq-section" data-testid="asm-related-runnables">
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
                        return (
                          <button
                            key={`${ev.instance}::${ev.event}`}
                            type="button"
                            className="asm-related-chip"
                            data-testid={`asm-related-runnable-${runnableShort}`}
                            onClick={() => onJumpToRunnable(ev)}
                          >
                            {ev.state === 'bound' ? (
                              <Clock size={13} aria-hidden="true" />
                            ) : mode === 'directlyInvoked' ? (
                              <Zap size={13} aria-hidden="true" />
                            ) : mode === 'mustBind' && ev.state === 'unbound' ? (
                              <ListChecks size={13} aria-hidden="true" />
                            ) : (
                              <AlertTriangle size={13} aria-hidden="true" />
                            )}
                            <span className="mono">{runnableShort}</span>
                            <span className="asm-related-sep">·</span>
                            <span className="secondary">{bucketLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="asm-related-empty">{t('editor.sched.assembly.noRelatedSeq')}</p>
                  )}
                </section>
              ) : null}
            </>
          )}

          {renderLegacyPortsDisclosure()}
        </div>
      </div>

      {/* Authoring Dialogs */}
      {addInstanceOpen ? (
        <AddInstanceDialog
          controller={c}
          model={model}
          onClose={() => setAddInstanceOpen(false)}
          onApplied={(createdPath) => {
            setAddInstanceOpen(false);
            onSelectInstancePath(createdPath);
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
