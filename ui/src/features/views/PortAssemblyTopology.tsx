import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Crosshair,
  GitFork,
  Link2,
  Link2Off,
  Repeat2,
  Search,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import { Badge, Button, Card, CollapsiblePanel, Tooltip } from '../../shared/ui';
import { MiddleEllipsisText } from './MiddleEllipsisText';
import {
  TOPOLOGY_DEFAULT_PEER_CAP,
  moveTopologyNavFocus,
  resolveTopologyOrientation,
  selectVisiblePeers,
  type AssemblyConnectorView,
  type AssemblyPortView,
  type FocusedTopologyModel,
  type TopologyAggregatedEdge,
  type TopologyOrientation,
  type TopologyPeerGroup,
} from './model';

const MAX_UNFILTERED_PORT_ROWS = 24;

export type PortAssemblyTopologyProps = {
  topology: FocusedTopologyModel;
  portByKey: ReadonlyMap<string, AssemblyPortView>;
  delegationMode: boolean;
  highlightedConnectorPath: string | null;
  selectedPeerContext: string | null;
  expandedEdgeId: string | null;
  expandedUnconnected: boolean;
  focusHistory: readonly { path: string; shortName: string }[];
  writeBlocked: boolean;
  writeBlockedReason: string | null;
  draggingSourceKey: string | null;
  onSelectPeer: (peerContextPath: string | null) => void;
  onFocusPeerInstance: (peerContextPath: string) => void;
  onFocusBack: () => void;
  onToggleExpandEdge: (edgeId: string | null) => void;
  onToggleExpandUnconnected: (open: boolean) => void;
  onSelectConnector: (connector: AssemblyConnectorView) => void;
  onStartDragPort: (portView: AssemblyPortView | null) => void;
  onDropSourceToBlank: (sourcePort: AssemblyPortView) => void;
  onDragConnectToTarget: (sourcePort: AssemblyPortView, targetPort: AssemblyPortView) => void;
  onConnectFromPort: (sourcePort: AssemblyPortView) => void;
  onDisconnectConnector: (connector: AssemblyConnectorView) => void;
};

function edgeSemanticBadgeText(
  edge: TopologyAggregatedEdge,
  t: ReturnType<typeof useLocale>['t'],
): string {
  if (edge.flowSide === 'unresolved') {
    return t('editor.sched.assembly.topoUnresolved');
  }
  const kindLabel =
    edge.interfaceKind === 'CS'
      ? `C/S · ${t('editor.sched.assembly.wireCall')}`
      : edge.interfaceKind === 'SR'
        ? 'S/R'
        : 'Port';
  if (edge.flowSide === 'self-loop') {
    return `${t('editor.sched.assembly.topoSelfLoop')} · ${kindLabel}`;
  }
  if (edge.category === 'delegation') {
    return `${t('editor.sched.assembly.wireDelegation')} · ${kindLabel}`;
  }
  return kindLabel;
}

function peerSecondaryText(peer: TopologyPeerGroup, t: ReturnType<typeof useLocale>['t']): string {
  if (peer.isBoundary) return t('editor.sched.assembly.topoBoundaryLabel');
  if (peer.disambiguationPath) return `${peer.disambiguationPath} · ${peer.typeName}`;
  return peer.typeName;
}

function focusSecondaryText(
  topology: FocusedTopologyModel,
  t: ReturnType<typeof useLocale>['t'],
): string {
  const { focus } = topology;
  if (focus.isBoundary) {
    return `${t('editor.sched.assembly.topoBoundaryLabel')} · ${focus.typeName}`;
  }
  if (focus.disambiguationPath) return `${focus.disambiguationPath} · ${focus.typeName}`;
  return focus.typeName;
}

function WireSvg({
  semanticArrow,
  selected,
  dimmed,
  delegation,
}: {
  semanticArrow: TopologyAggregatedEdge['semanticArrow'];
  selected: boolean;
  dimmed: boolean;
  delegation: boolean;
}) {
  const cls = [
    'asm-topo-wire-svg',
    selected ? 'is-selected' : '',
    dimmed ? 'is-dimmed' : '',
    delegation ? 'is-delegation' : '',
    semanticArrow === 'unresolved' ? 'is-unresolved' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (semanticArrow === 'unresolved') {
    return (
      <svg className={cls} viewBox="0 0 48 16" aria-hidden="true" focusable="false">
        <path className="asm-topo-wire-path is-dashed" d="M 2 8 H 46" />
      </svg>
    );
  }

  return (
    <svg className={cls} viewBox="0 0 48 16" aria-hidden="true" focusable="false">
      <path className="asm-topo-wire-path" d="M 2 8 H 42" />
      <path className="asm-topo-wire-arrow" d="M 37 4 L 44 8 L 37 12" />
    </svg>
  );
}

export function PortAssemblyTopology({
  topology,
  portByKey,
  delegationMode,
  highlightedConnectorPath,
  selectedPeerContext,
  expandedEdgeId,
  expandedUnconnected,
  focusHistory,
  writeBlocked,
  writeBlockedReason,
  draggingSourceKey,
  onSelectPeer,
  onFocusPeerInstance,
  onFocusBack,
  onToggleExpandEdge,
  onToggleExpandUnconnected,
  onSelectConnector,
  onStartDragPort,
  onDropSourceToBlank,
  onDragConnectToTarget,
  onConnectFromPort,
  onDisconnectConnector,
}: PortAssemblyTopologyProps) {
  const { t } = useLocale();
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const graphRegionRef = useRef<HTMLDivElement | null>(null);
  const expandedListRef = useRef<HTMLDivElement | null>(null);

  const [canvasWidth, setCanvasWidth] = useState<number | null>(null);
  const [topoSearch, setTopoSearch] = useState('');
  const [expandedSearch, setExpandedSearch] = useState('');
  const [showAllExpandedRows, setShowAllExpandedRows] = useState(false);
  const [showAllIncoming, setShowAllIncoming] = useState(false);
  const [showAllOutgoing, setShowAllOutgoing] = useState(false);
  const [activeNavId, setActiveNavId] = useState<string>(topology.focus.id);
  const [activeExpandedIndex, setActiveExpandedIndex] = useState(0);
  const [dropActive, setDropActive] = useState(false);

  // Reset per-focus expansion caps when center focus changes
  const [lastFocusId, setLastFocusId] = useState(topology.focus.id);
  if (topology.focus.id !== lastFocusId) {
    setLastFocusId(topology.focus.id);
    setShowAllIncoming(false);
    setShowAllOutgoing(false);
    setShowAllExpandedRows(false);
    setActiveNavId(topology.focus.id);
    setExpandedSearch('');
  }

  const [lastExpandedKey, setLastExpandedKey] = useState<string>('');
  const currentExpandedKey = expandedEdgeId ?? (expandedUnconnected ? '__unconnected__' : '');
  if (currentExpandedKey !== lastExpandedKey) {
    setLastExpandedKey(currentExpandedKey);
    setShowAllExpandedRows(false);
    setActiveExpandedIndex(0);
  }

  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setCanvasWidth(w);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const orientation: TopologyOrientation = resolveTopologyOrientation(canvasWidth);

  const pinnedPeerContexts = useMemo(() => {
    const set = new Set<string>();
    if (selectedPeerContext) set.add(selectedPeerContext);
    if (expandedEdgeId) {
      const edge = topology.edgesById.get(expandedEdgeId);
      if (edge) set.add(edge.peerContextPath);
    }
    if (highlightedConnectorPath) {
      const edgeId = topology.edgeIdByConnectorPath.get(highlightedConnectorPath);
      const edge = edgeId ? topology.edgesById.get(edgeId) : null;
      if (edge) set.add(edge.peerContextPath);
    }
    return set;
  }, [selectedPeerContext, expandedEdgeId, highlightedConnectorPath, topology]);

  const incomingSlice = useMemo(
    () =>
      selectVisiblePeers(topology.incomingPeers, {
        expanded: showAllIncoming,
        limit: TOPOLOGY_DEFAULT_PEER_CAP,
        pinnedPeerContexts,
        searchQuery: topoSearch,
      }),
    [topology.incomingPeers, showAllIncoming, pinnedPeerContexts, topoSearch],
  );

  const outgoingSlice = useMemo(
    () =>
      selectVisiblePeers(topology.outgoingPeers, {
        expanded: showAllOutgoing,
        limit: TOPOLOGY_DEFAULT_PEER_CAP,
        pinnedPeerContexts,
        searchQuery: topoSearch,
      }),
    [topology.outgoingPeers, showAllOutgoing, pinnedPeerContexts, topoSearch],
  );

  // Port-level search matches across the focused instance (supports 100-port instant locate)
  const portSearchQuery = topoSearch.trim().toLowerCase();
  const focusPortSearchMatches = useMemo(() => {
    if (!portSearchQuery) return [];
    return topology.focus.allPorts.filter((p) => {
      const hay =
        `${p.portName} ${p.port.endpoint.port} ${p.interfaceName} ${p.port.interface}`.toLowerCase();
      return hay.includes(portSearchQuery);
    });
  }, [topology.focus.allPorts, portSearchQuery]);

  const navColumns = useMemo(() => {
    const incomingPeerIds = incomingSlice.visible.map((p) => p.id);
    const incomingEdgeIds = incomingSlice.visible.flatMap((p) => p.edges.map((e) => e.id));
    const centerIds = [
      topology.focus.id,
      ...topology.selfLoopEdges.map((e) => e.id),
      ...topology.unresolvedEdges.map((e) => e.id),
    ];
    const outgoingEdgeIds = outgoingSlice.visible.flatMap((p) => p.edges.map((e) => e.id));
    const outgoingPeerIds = outgoingSlice.visible.map((p) => p.id);
    return {
      columns: [incomingPeerIds, incomingEdgeIds, centerIds, outgoingEdgeIds, outgoingPeerIds],
    };
  }, [
    incomingSlice.visible,
    outgoingSlice.visible,
    topology.focus.id,
    topology.selfLoopEdges,
    topology.unresolvedEdges,
  ]);

  const validNavIds = useMemo(() => new Set(navColumns.columns.flat()), [navColumns]);
  const effectiveActiveNavId = validNavIds.has(activeNavId) ? activeNavId : topology.focus.id;

  const focusNavItem = (targetId: string) => {
    setActiveNavId(targetId);
    const container = graphRegionRef.current;
    if (!container) return;
    const targetEl = Array.from(container.querySelectorAll<HTMLElement>('[data-topo-nav-id]')).find(
      (el) => el.dataset.topoNavId === targetId,
    );
    if (targetEl) {
      targetEl.focus();
      targetEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  };

  const handleGraphKeyDown = (event: KeyboardEvent<HTMLElement>, currentId: string) => {
    if (
      event.key !== 'ArrowUp' &&
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const nextId = moveTopologyNavFocus(navColumns, currentId, event.key, orientation);
    if (nextId && nextId !== currentId) {
      focusNavItem(nextId);
    }
  };

  const expandedEdge = expandedEdgeId ? (topology.edgesById.get(expandedEdgeId) ?? null) : null;
  const hasAnyExpanded = Boolean(expandedEdge || expandedUnconnected);
  const draggingSourcePort = draggingSourceKey ? (portByKey.get(draggingSourceKey) ?? null) : null;

  const resolveDraggedSourcePort = (event: DragEvent<HTMLElement>): AssemblyPortView | null => {
    if (draggingSourcePort) return draggingSourcePort;
    const rawKey = event.dataTransfer?.getData('text/plain') || '';
    return rawKey ? (portByKey.get(rawKey) ?? null) : null;
  };

  const isPortOriginForMode = (portView: AssemblyPortView): boolean =>
    delegationMode ? portView.isDelegationOrigin : portView.isAssemblyOrigin;

  const handlePortDragStart = (event: DragEvent<HTMLElement>, portView: AssemblyPortView) => {
    if (writeBlocked || !isPortOriginForMode(portView)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData('text/plain', portView.key);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'link';
    }
    onStartDragPort(portView);
  };

  const handleBlankDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (writeBlocked || !draggingSourcePort) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'link';
    if (!dropActive) setDropActive(true);
  };

  const handleBlankDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropActive(false);
    if (writeBlocked) {
      onStartDragPort(null);
      return;
    }
    const sourcePort = resolveDraggedSourcePort(event);
    onStartDragPort(null);
    if (!sourcePort || !isPortOriginForMode(sourcePort)) return;
    onDropSourceToBlank(sourcePort);
  };

  const handleTargetPortDrop = (event: DragEvent<HTMLElement>, targetPort: AssemblyPortView) => {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    if (writeBlocked) {
      onStartDragPort(null);
      return;
    }
    const sourcePort = resolveDraggedSourcePort(event);
    onStartDragPort(null);
    if (!sourcePort || !isPortOriginForMode(sourcePort)) return;
    if (sourcePort.key === targetPort.key) {
      onDropSourceToBlank(sourcePort);
      return;
    }
    onDragConnectToTarget(sourcePort, targetPort);
  };

  // Filtered rows inside the expanded group panel
  const effectiveExpandedQuery = (expandedSearch || topoSearch).trim().toLowerCase();

  const filteredEdgeItems = useMemo(() => {
    if (!expandedEdge) return [];
    if (!effectiveExpandedQuery) return expandedEdge.connectors;
    return expandedEdge.connectors.filter((item) => {
      const c = item.connector;
      const hay = [
        c.shortName,
        c.connector.path,
        c.fromContextName,
        c.fromPortName,
        c.toContextName,
        c.toPortName,
        c.interfaceName,
        item.focusPort?.port.endpoint.port ?? '',
        item.peerPort?.port.endpoint.port ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(effectiveExpandedQuery);
    });
  }, [expandedEdge, effectiveExpandedQuery]);

  const filteredUnconnectedPorts = useMemo(() => {
    if (!expandedUnconnected) return [];
    const sourceList =
      topology.focus.unconnectedPorts.length > 0 || !portSearchQuery
        ? topology.focus.unconnectedPorts
        : topology.focus.allPorts;
    if (!effectiveExpandedQuery) return sourceList;
    return sourceList.filter((p) => {
      const hay =
        `${p.portName} ${p.port.endpoint.port} ${p.interfaceName} ${p.port.interface}`.toLowerCase();
      return hay.includes(effectiveExpandedQuery);
    });
  }, [
    expandedUnconnected,
    topology.focus.unconnectedPorts,
    topology.focus.allPorts,
    portSearchQuery,
    effectiveExpandedQuery,
  ]);

  const visibleEdgeItems =
    showAllExpandedRows || Boolean(effectiveExpandedQuery)
      ? filteredEdgeItems
      : filteredEdgeItems.slice(0, MAX_UNFILTERED_PORT_ROWS);

  const visibleUnconnectedPorts =
    showAllExpandedRows || Boolean(effectiveExpandedQuery)
      ? filteredUnconnectedPorts
      : filteredUnconnectedPorts.slice(0, MAX_UNFILTERED_PORT_ROWS);

  const handleExpandedListKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    index: number,
    total: number,
  ) => {
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowDown') next = Math.min(total - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = Math.max(0, total - 1);
    setActiveExpandedIndex(next);
    const list = expandedListRef.current;
    if (!list) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-topo-expanded-item="true"]'));
    const target = rows[next];
    if (target) {
      target.focus();
      target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  };

  const renderEdgeButton = (edge: TopologyAggregatedEdge) => {
    const isExpanded = expandedEdgeId === edge.id;
    const isDimmed = Boolean(expandedEdgeId && !isExpanded);
    const isHighlighted = edge.connectors.some(
      (item) => item.connector.connector.path === highlightedConnectorPath,
    );
    const label = edgeSemanticBadgeText(edge, t);
    const edgeAria = `${edge.peerShortName || topology.focus.shortName} · ${label}${edge.count > 1 ? ` ×${edge.count}` : ''}`;

    return (
      <div
        key={edge.id}
        className={`asm-topo-edge-slot${isExpanded ? ' is-expanded' : ''}${isDimmed ? ' is-dimmed' : ''}`}
      >
        <Button
          variant="ghost"
          size="sm"
          tabIndex={effectiveActiveNavId === edge.id ? 0 : -1}
          className={`asm-topo-edge-btn${isExpanded || isHighlighted ? ' is-selected' : ''}${edge.category === 'delegation' ? ' is-delegation' : ''}${edge.flowSide === 'unresolved' ? ' is-unresolved' : ''}${isDimmed ? ' is-dimmed' : ''}`}
          aria-label={edgeAria}
          aria-expanded={isExpanded}
          aria-pressed={isExpanded}
          data-topo-nav-id={edge.id}
          data-edge-id={edge.id}
          data-edge-arrow={edge.semanticArrow}
          data-edge-flow-side={edge.flowSide}
          data-edge-interface-kind={edge.interfaceKind}
          data-edge-category={edge.category}
          data-edge-count={edge.count}
          data-testid={`topo-edge-${edge.flowSide}-${edge.interfaceKind}-${edge.category}-${edge.peerShortName || 'self'}`}
          onFocus={() => setActiveNavId(edge.id)}
          onKeyDown={(e) => handleGraphKeyDown(e, edge.id)}
          onClick={() => onToggleExpandEdge(isExpanded ? null : edge.id)}
        >
          <span className="asm-topo-edge-label-row">
            <span className="asm-topo-edge-text">{label}</span>
            {edge.count > 1 ? (
              <span className="asm-topo-edge-count mono">×{edge.count}</span>
            ) : null}
          </span>
          <WireSvg
            semanticArrow={edge.semanticArrow}
            selected={isExpanded || isHighlighted}
            dimmed={isDimmed}
            delegation={edge.category === 'delegation'}
          />
        </Button>
      </div>
    );
  };

  const renderPeerRow = (peer: TopologyPeerGroup) => {
    const isSelected = selectedPeerContext === peer.contextPath;
    const hasExpandedEdge = peer.edges.some((e) => e.id === expandedEdgeId);
    const isDimmed = Boolean(expandedEdgeId && !hasExpandedEdge);
    const tooltipLabel = peer.typePath
      ? `${peer.contextPath} (${peer.typePath})`
      : peer.contextPath;
    const secondary = peerSecondaryText(peer, t);

    const peerCard = (
      <div
        className={`asm-topo-peer-card-wrap${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`}
      >
        <Tooltip label={tooltipLabel}>
          <Button
            variant="ghost"
            size="sm"
            tabIndex={effectiveActiveNavId === peer.id ? 0 : -1}
            className={`asm-topo-node-btn is-peer${peer.isBoundary ? ' is-boundary' : ''}${isSelected ? ' is-selected' : ''}`}
            aria-label={peer.accessibleName}
            aria-pressed={isSelected}
            data-topo-nav-id={peer.id}
            data-peer-context={peer.contextPath}
            data-peer-side={peer.side}
            data-testid={`topo-peer-${peer.side}-${peer.shortName}`}
            onFocus={() => setActiveNavId(peer.id)}
            onKeyDown={(e) => handleGraphKeyDown(e, peer.id)}
            onClick={() => onSelectPeer(isSelected ? null : peer.contextPath)}
            onDoubleClick={() => {
              if (!peer.isBoundary) onFocusPeerInstance(peer.contextPath);
            }}
          >
            <span className="asm-topo-node-head">
              <MiddleEllipsisText
                text={peer.shortName}
                className="mono asm-topo-node-name"
                remeasureKey={canvasWidth ?? 0}
              />
              <Badge tone="neutral" className="asm-topo-node-count mono">
                {peer.totalConnections}
              </Badge>
            </span>
            <MiddleEllipsisText
              text={secondary}
              className="asm-topo-node-sub mono"
              remeasureKey={canvasWidth ?? 0}
            />
          </Button>
        </Tooltip>
        {!peer.isBoundary ? (
          <Tooltip label={t('editor.sched.assembly.topoFocusInstance')}>
            <Button
              variant="ghost"
              size="sm"
              tabIndex={-1}
              className="asm-topo-focus-jump-btn"
              icon={<Crosshair size={12} aria-hidden="true" />}
              aria-label={`${t('editor.sched.assembly.topoFocusInstance')}: ${peer.accessibleName}`}
              data-focus-peer-context={peer.contextPath}
              data-testid={`topo-focus-peer-${peer.side}-${peer.shortName}`}
              onClick={() => onFocusPeerInstance(peer.contextPath)}
            />
          </Tooltip>
        ) : null}
      </div>
    );

    const edgesStack = (
      <div className="asm-topo-edge-stack">{peer.edges.map(renderEdgeButton)}</div>
    );

    return (
      <div
        key={peer.id}
        className={`asm-topo-peer-row is-${peer.side}`}
        data-peer-row-context={peer.contextPath}
      >
        {peer.side === 'incoming' ? (
          <>
            {peerCard}
            {edgesStack}
          </>
        ) : (
          <>
            {edgesStack}
            {peerCard}
          </>
        )}
      </div>
    );
  };

  const handleJumpToSearchedPort = (portView: AssemblyPortView) => {
    // Check if any aggregated edge references this port; otherwise open unconnected ports panel.
    for (const edge of topology.edgesById.values()) {
      const hit = edge.connectors.find(
        (item) =>
          item.focusPort?.key === portView.key ||
          item.peerPort?.key === portView.key ||
          item.connector.fromPortName === portView.portName ||
          item.connector.toPortName === portView.portName,
      );
      if (hit) {
        onToggleExpandEdge(edge.id);
        onSelectConnector(hit.connector);
        setExpandedSearch(portView.portName);
        return;
      }
    }
    onToggleExpandUnconnected(true);
    setExpandedSearch(portView.portName);
  };

  const lastHistory = focusHistory.length > 0 ? focusHistory[focusHistory.length - 1] : null;
  const focusTooltipLabel = topology.focus.typePath
    ? `${topology.focus.contextPath} (${topology.focus.typePath})`
    : topology.focus.contextPath;

  return (
    <Card
      className="asm-topo-card"
      data-testid="asm-topology-panel"
      data-topology-orientation={orientation}
    >
      {/* Compact Topology Header: Back history + Search + Drag indicator */}
      <div className="asm-topo-header">
        <div className="asm-topo-header-left">
          <span className="asm-topo-title">{t('editor.sched.assembly.topoHeading')}</span>
          {lastHistory ? (
            <Button
              variant="ghost"
              size="sm"
              className="gw-mini-btn asm-topo-back-btn"
              icon={<ArrowLeft size={12} aria-hidden="true" />}
              data-testid="topo-focus-back-btn"
              onClick={onFocusBack}
            >
              {t('editor.sched.assembly.topoBackToFocus', { name: lastHistory.shortName })}
            </Button>
          ) : null}
          {selectedPeerContext ? (
            <Button
              variant="ghost"
              size="sm"
              className="gw-mini-btn"
              icon={<X size={11} aria-hidden="true" />}
              data-testid="topo-clear-peer-filter"
              onClick={() => onSelectPeer(null)}
            >
              {t('editor.sched.assembly.topoClearPeerSelection')}
            </Button>
          ) : null}
        </div>

        <div className="asm-topo-header-right">
          <div className="sched-search-wrap asm-topo-search">
            <Search size={13} className="sched-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="sched-search-input"
              value={topoSearch}
              onChange={(e) => setTopoSearch(e.target.value)}
              placeholder={t('editor.sched.assembly.topoSearchPlaceholder')}
              aria-label={t('editor.sched.assembly.topoSearchPlaceholder')}
              data-testid="topo-search-input"
            />
          </div>
        </div>
      </div>

      {/* Instant port-locate strip when searching a specific port name on a high-port-count instance */}
      {portSearchQuery && focusPortSearchMatches.length > 0 ? (
        <div className="asm-topo-port-hits" data-testid="topo-port-search-hits">
          <span className="asm-topo-port-hits-label">
            {t('editor.sched.assembly.topoPortMatchCount', {
              count: focusPortSearchMatches.length,
            })}
          </span>
          <div className="asm-topo-port-hits-chips">
            {focusPortSearchMatches.slice(0, 6).map((portView) => (
              <Button
                key={portView.key}
                variant="secondary"
                size="sm"
                className="gw-mini-btn mono"
                data-testid={`topo-port-hit-${portView.portName}`}
                onClick={() => handleJumpToSearchedPort(portView)}
              >
                {portView.portName} · {portView.port.direction}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Active temporary drag status bar */}
      {draggingSourcePort ? (
        <div className="asm-topo-drag-banner" data-testid="topo-drag-active">
          <Link2 size={12} aria-hidden="true" />
          <span className="mono">
            {t('editor.sched.assembly.topoDraggingPort', {
              port: `${draggingSourcePort.contextName}.${draggingSourcePort.portName}`,
            })}
          </span>
        </div>
      ) : null}

      {/* Main 1-Hop Focused Topology Canvas (also blank dropzone for safe candidate picking) */}
      <div
        ref={canvasRef}
        className={`asm-topo-canvas is-${orientation}${dropActive ? ' is-drop-active' : ''}`}
        data-testid="topo-blank-dropzone"
        data-topology-orientation={orientation}
        onDragOver={handleBlankDragOver}
        onDragLeave={() => setDropActive(false)}
        onDrop={handleBlankDrop}
      >
        <div
          ref={graphRegionRef}
          className={[
            'asm-topo-grid',
            `is-${orientation}`,
            !topology.hasAnyConnections ? 'is-zero-connections' : '',
            topology.incomingPeers.length > 0 ? 'has-incoming' : '',
            topology.outgoingPeers.length > 0 ? 'has-outgoing' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          role="region"
          aria-label={t('editor.sched.assembly.topoGraphRegionAria')}
          data-testid="topo-graph-region"
        >
          {/* Left / Top Column: Incoming 1-hop peers */}
          {topology.incomingPeers.length > 0 ? (
            <div
              className="asm-topo-column is-incoming"
              data-testid="topo-incoming-column"
              aria-label={t('editor.sched.assembly.topoIncomingHeading')}
            >
              <div className="asm-topo-col-label">
                <span>{t('editor.sched.assembly.topoIncomingHeading')}</span>
                <span className="mono">{topology.incomingPeers.length}</span>
              </div>
              <div className="asm-topo-peer-list">{incomingSlice.visible.map(renderPeerRow)}</div>
              {incomingSlice.hiddenCount > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="asm-topo-more-btn"
                  icon={<ChevronDown size={12} aria-hidden="true" />}
                  data-testid="topo-more-incoming-btn"
                  onClick={() => setShowAllIncoming(true)}
                >
                  {t('editor.sched.assembly.topoMorePeers', {
                    count: incomingSlice.hiddenCount,
                  })}
                </Button>
              ) : showAllIncoming && topology.incomingPeers.length > TOPOLOGY_DEFAULT_PEER_CAP ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="asm-topo-more-btn"
                  icon={<ChevronUp size={12} aria-hidden="true" />}
                  data-testid="topo-collapse-incoming-btn"
                  onClick={() => setShowAllIncoming(false)}
                >
                  {t('editor.sched.assembly.topoShowLessPeers')}
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* Center Column: Focused Instance / Boundary Port */}
          <div className="asm-topo-column is-center" data-testid="topo-center-column">
            <Tooltip label={focusTooltipLabel}>
              <Button
                variant="ghost"
                size="sm"
                tabIndex={effectiveActiveNavId === topology.focus.id ? 0 : -1}
                className={`asm-topo-node-btn is-focus${expandedUnconnected ? ' is-selected' : ''}`}
                aria-label={topology.focus.accessibleName}
                aria-expanded={expandedUnconnected}
                data-topo-nav-id={topology.focus.id}
                data-focus-context={topology.focus.contextPath}
                data-testid="topo-focus-node"
                onFocus={() => setActiveNavId(topology.focus.id)}
                onKeyDown={(e) => handleGraphKeyDown(e, topology.focus.id)}
                onClick={() => onToggleExpandUnconnected(!expandedUnconnected)}
              >
                <span className="asm-topo-node-head">
                  <GitFork size={13} className="asm-topo-focus-icon" aria-hidden="true" />
                  <MiddleEllipsisText
                    text={topology.focus.shortName}
                    className="mono asm-topo-node-name"
                    remeasureKey={canvasWidth ?? 0}
                  />
                </span>
                <MiddleEllipsisText
                  text={focusSecondaryText(topology, t)}
                  className="asm-topo-node-sub mono"
                  remeasureKey={canvasWidth ?? 0}
                />
                <span className="asm-topo-focus-counts mono" data-testid="topo-focus-counts">
                  <span>
                    {t('editor.sched.assembly.topoCountIn', {
                      count: topology.focus.incomingCount,
                    })}
                  </span>
                  <span>·</span>
                  <span>
                    {t('editor.sched.assembly.topoCountOut', {
                      count: topology.focus.outgoingCount,
                    })}
                  </span>
                  <span>·</span>
                  <span>
                    {t('editor.sched.assembly.topoCountUnconnected', {
                      count: topology.focus.unconnectedPorts.length,
                    })}
                  </span>
                </span>
              </Button>
            </Tooltip>

            {/* Self-loop & Unresolved dedicated groups under focus instance */}
            {topology.selfLoopEdges.length > 0 ? (
              <div className="asm-topo-special-group" data-testid="topo-self-loop-group">
                <div className="asm-topo-special-label">
                  <Repeat2 size={11} aria-hidden="true" />
                  <span>{t('editor.sched.assembly.topoSelfLoop')}</span>
                </div>
                {topology.selfLoopEdges.map(renderEdgeButton)}
              </div>
            ) : null}

            {topology.unresolvedEdges.length > 0 ? (
              <div
                className="asm-topo-special-group is-unresolved"
                data-testid="topo-unresolved-group"
              >
                <div className="asm-topo-special-label">
                  <AlertTriangle size={11} aria-hidden="true" />
                  <span>{t('editor.sched.assembly.topoUnresolved')}</span>
                </div>
                {topology.unresolvedEdges.map(renderEdgeButton)}
              </div>
            ) : null}

            {/* Zero-connection empty guidance (no fake peers or fake lines) */}
            {!topology.hasAnyConnections ? (
              <div className="asm-topo-zero-bar" data-testid="topo-zero-connections">
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="topo-view-unconnected-btn"
                  onClick={() => onToggleExpandUnconnected(!expandedUnconnected)}
                >
                  {t('editor.sched.assembly.topoViewUnconnected', {
                    count: topology.focus.unconnectedPorts.length,
                  })}
                </Button>
              </div>
            ) : topology.focus.unconnectedPorts.length > 0 ? (
              <div className="asm-topo-unconnected-trigger">
                <Button
                  variant="ghost"
                  size="sm"
                  className="gw-mini-btn"
                  data-testid="topo-view-unconnected-btn"
                  onClick={() => onToggleExpandUnconnected(!expandedUnconnected)}
                >
                  {t('editor.sched.assembly.topoViewUnconnected', {
                    count: topology.focus.unconnectedPorts.length,
                  })}
                </Button>
              </div>
            ) : null}
          </div>

          {/* Right / Bottom Column: Outgoing 1-hop peers */}
          {topology.outgoingPeers.length > 0 ? (
            <div
              className="asm-topo-column is-outgoing"
              data-testid="topo-outgoing-column"
              aria-label={t('editor.sched.assembly.topoOutgoingHeading')}
            >
              <div className="asm-topo-col-label">
                <span>{t('editor.sched.assembly.topoOutgoingHeading')}</span>
                <span className="mono">{topology.outgoingPeers.length}</span>
              </div>
              <div className="asm-topo-peer-list">{outgoingSlice.visible.map(renderPeerRow)}</div>
              {outgoingSlice.hiddenCount > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="asm-topo-more-btn"
                  icon={<ChevronDown size={12} aria-hidden="true" />}
                  data-testid="topo-more-outgoing-btn"
                  onClick={() => setShowAllOutgoing(true)}
                >
                  {t('editor.sched.assembly.topoMorePeers', {
                    count: outgoingSlice.hiddenCount,
                  })}
                </Button>
              ) : showAllOutgoing && topology.outgoingPeers.length > TOPOLOGY_DEFAULT_PEER_CAP ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="asm-topo-more-btn"
                  icon={<ChevronUp size={12} aria-hidden="true" />}
                  data-testid="topo-collapse-outgoing-btn"
                  onClick={() => setShowAllOutgoing(false)}
                >
                  {t('editor.sched.assembly.topoShowLessPeers')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Single-Slot Expanded Port-Pair / Unconnected Ports Panel (max 6 visible rows, internal scroll + search) */}
      <CollapsiblePanel open={hasAnyExpanded} id="asm-topo-expanded-panel">
        <div className="asm-topo-expanded" data-testid="topo-expanded-panel">
          <div className="asm-topo-expanded-head">
            <div className="asm-topo-expanded-title">
              {expandedEdge ? (
                <>
                  <strong className="mono">
                    {expandedEdge.flowSide === 'incoming'
                      ? `${expandedEdge.peerShortName} → ${topology.focus.shortName}`
                      : expandedEdge.flowSide === 'outgoing'
                        ? `${topology.focus.shortName} → ${expandedEdge.peerShortName}`
                        : expandedEdge.flowSide === 'self-loop'
                          ? `${topology.focus.shortName} ↺`
                          : t('editor.sched.assembly.topoUnresolved')}
                  </strong>
                  <Badge tone={expandedEdge.flowSide === 'unresolved' ? 'warning' : 'info'}>
                    {edgeSemanticBadgeText(expandedEdge, t)} · {expandedEdge.count}
                  </Badge>
                </>
              ) : (
                <>
                  <strong>{t('editor.sched.assembly.topoUnconnectedHeading')}</strong>
                  <Badge tone="neutral" className="mono">
                    {topology.focus.unconnectedPorts.length}
                  </Badge>
                </>
              )}
            </div>

            <div className="asm-topo-expanded-tools">
              <div className="sched-search-wrap asm-topo-expanded-search">
                <Search size={12} className="sched-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="sched-search-input"
                  value={expandedSearch}
                  onChange={(e) => setExpandedSearch(e.target.value)}
                  placeholder={t('editor.sched.assembly.topoExpandedSearchPlaceholder')}
                  aria-label={t('editor.sched.assembly.topoExpandedSearchPlaceholder')}
                  data-testid="topo-expanded-search"
                />
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="gw-mini-btn"
                icon={<X size={12} aria-hidden="true" />}
                aria-label={t('action.close')}
                data-testid="topo-expanded-close-btn"
                onClick={() => {
                  onToggleExpandEdge(null);
                  onToggleExpandUnconnected(false);
                }}
              />
            </div>
          </div>

          <div ref={expandedListRef} className="asm-topo-expanded-list" role="list">
            {expandedEdge ? (
              visibleEdgeItems.length > 0 ? (
                <>
                  {visibleEdgeItems.map((item, idx) => {
                    const conn = item.connector;
                    const isHighlighted = highlightedConnectorPath === conn.connector.path;
                    const srcLabel = `${conn.connector.from.context === item.semanticSource.context ? conn.fromContextName : conn.toContextName}.${item.semanticSource.port.split('/').pop() ?? ''}`;
                    const dstLabel = `${conn.connector.to.context === item.semanticTarget.context ? conn.toContextName : conn.fromContextName}.${item.semanticTarget.port.split('/').pop() ?? ''}`;
                    const originPort =
                      item.focusPort && isPortOriginForMode(item.focusPort) ? item.focusPort : null;
                    const dropPort = item.peerPort ?? item.focusPort;

                    return (
                      <div
                        key={conn.connector.path}
                        role="listitem"
                        className={`asm-topo-pair-row${isHighlighted ? ' is-highlighted' : ''}`}
                        data-connector-path={conn.connector.path}
                        data-drop-target-port-key={dropPort?.key}
                        data-testid={`topo-pair-row-${conn.shortName}`}
                        draggable={Boolean(originPort && !writeBlocked)}
                        onDragStart={(e) => {
                          if (originPort) handlePortDragStart(e, originPort);
                        }}
                        onDragEnd={() => {
                          setDropActive(false);
                          onStartDragPort(null);
                        }}
                        onDragOver={(e) => {
                          if (dropPort && draggingSourcePort && !writeBlocked) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        onDrop={(e) => {
                          if (dropPort) handleTargetPortDrop(e, dropPort);
                        }}
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          tabIndex={
                            idx === Math.min(activeExpandedIndex, visibleEdgeItems.length - 1)
                              ? 0
                              : -1
                          }
                          className="asm-topo-pair-trigger"
                          data-topo-expanded-item="true"
                          onFocus={() => setActiveExpandedIndex(idx)}
                          onKeyDown={(e) =>
                            handleExpandedListKeyDown(e, idx, visibleEdgeItems.length)
                          }
                          onClick={() => onSelectConnector(conn)}
                        >
                          <span className="asm-topo-pair-endpoints mono">
                            {item.resolved ? (
                              <>
                                <span>{srcLabel}</span>
                                <span className="asm-topo-pair-arrow" aria-hidden="true">
                                  →
                                </span>
                                <span>{dstLabel}</span>
                              </>
                            ) : (
                              <span className="asm-topo-unresolved-text">
                                {t('editor.sched.assembly.topoUnresolved')}: {conn.shortName}
                              </span>
                            )}
                          </span>
                          <span className="asm-topo-pair-meta mono">
                            {conn.interfaceName || '—'} · {conn.shortName}
                          </span>
                        </Button>

                        <div className="asm-topo-pair-actions">
                          {originPort ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              tabIndex={-1}
                              className="gw-mini-btn"
                              icon={<Link2 size={11} aria-hidden="true" />}
                              disabled={writeBlocked}
                              disabledReason={writeBlocked ? writeBlockedReason : undefined}
                              data-testid={`topo-connect-from-${originPort.portName}`}
                              onClick={() => onConnectFromPort(originPort)}
                            >
                              {t('editor.sched.assembly.topoConnectFromPort')}
                            </Button>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            tabIndex={-1}
                            className="gw-mini-btn is-danger-ghost"
                            icon={<Link2Off size={11} aria-hidden="true" />}
                            disabled={writeBlocked}
                            disabledReason={writeBlocked ? writeBlockedReason : undefined}
                            onClick={() => onDisconnectConnector(conn)}
                          >
                            {t('editor.sched.assembly.disconnectAction')}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                  {!showAllExpandedRows &&
                  !effectiveExpandedQuery &&
                  filteredEdgeItems.length > visibleEdgeItems.length ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="asm-topo-more-btn"
                      data-testid="topo-expanded-show-all-btn"
                      onClick={() => setShowAllExpandedRows(true)}
                    >
                      {t('editor.sched.assembly.topoShowAllRows', {
                        count: filteredEdgeItems.length,
                      })}
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="asm-topo-empty-rows">
                  {t('editor.sched.assembly.topoNoMatchingRows')}
                </p>
              )
            ) : visibleUnconnectedPorts.length > 0 ? (
              <>
                {visibleUnconnectedPorts.map((portView, idx) => {
                  const canStartConnect = isPortOriginForMode(portView);
                  const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;
                  return (
                    <div
                      key={portView.key}
                      role="listitem"
                      className="asm-topo-pair-row"
                      data-port-key={portView.key}
                      data-drop-target-port-key={portView.key}
                      data-testid={`topo-port-row-${portView.portName}`}
                      draggable={Boolean(canStartConnect && !writeBlocked)}
                      onDragStart={(e) => handlePortDragStart(e, portView)}
                      onDragEnd={() => {
                        setDropActive(false);
                        onStartDragPort(null);
                      }}
                      onDragOver={(e) => {
                        if (draggingSourcePort && !writeBlocked) {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }}
                      onDrop={(e) => handleTargetPortDrop(e, portView)}
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        tabIndex={
                          idx === Math.min(activeExpandedIndex, visibleUnconnectedPorts.length - 1)
                            ? 0
                            : -1
                        }
                        className="asm-topo-pair-trigger"
                        data-topo-expanded-item="true"
                        onFocus={() => setActiveExpandedIndex(idx)}
                        onKeyDown={(e) =>
                          handleExpandedListKeyDown(e, idx, visibleUnconnectedPorts.length)
                        }
                        onClick={() => {
                          if (canStartConnect && !writeBlocked) {
                            onConnectFromPort(portView);
                          }
                        }}
                      >
                        <span className="asm-topo-pair-endpoints mono">
                          <strong>{portView.portName}</strong>
                          <Badge tone="neutral">{roleText}</Badge>
                        </span>
                        <span className="asm-topo-pair-meta mono">
                          {portView.interfaceName || '—'}
                          {portView.queueLengthSummary ? ` · ${portView.queueLengthSummary}` : ''}
                        </span>
                      </Button>

                      {canStartConnect ? (
                        <div className="asm-topo-pair-actions">
                          <Button
                            variant="ghost"
                            size="sm"
                            tabIndex={-1}
                            className="gw-mini-btn"
                            icon={<Link2 size={11} aria-hidden="true" />}
                            disabled={writeBlocked}
                            disabledReason={writeBlocked ? writeBlockedReason : undefined}
                            data-testid={`topo-connect-from-${portView.portName}`}
                            onClick={() => onConnectFromPort(portView)}
                          >
                            {t('editor.sched.assembly.topoConnectFromPort')}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {!showAllExpandedRows &&
                !effectiveExpandedQuery &&
                filteredUnconnectedPorts.length > visibleUnconnectedPorts.length ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="asm-topo-more-btn"
                    data-testid="topo-expanded-show-all-btn"
                    onClick={() => setShowAllExpandedRows(true)}
                  >
                    {t('editor.sched.assembly.topoShowAllRows', {
                      count: filteredUnconnectedPorts.length,
                    })}
                  </Button>
                ) : null}
              </>
            ) : (
              <p className="asm-topo-empty-rows">{t('editor.sched.assembly.topoNoUnconnected')}</p>
            )}
          </div>
        </div>
      </CollapsiblePanel>
    </Card>
  );
}
