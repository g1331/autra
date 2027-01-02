import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  Lock,
  Repeat2,
  Search,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import { Badge, Button, Card, CollapsiblePanel, Tooltip } from '../../shared/ui';
import { MiddleEllipsisText } from './MiddleEllipsisText';
import {
  TOPOLOGY_DEFAULT_PEER_CAP,
  computeTopologyOrthogonalWires,
  endpointKey,
  formatDisambiguatedContext,
  formatDisambiguatedEndpoint,
  moveTopologyNavFocus,
  resolveTopologyOrientation,
  selectVisiblePeers,
  type AssemblyConnectorView,
  type AssemblyPortView,
  type FocusedTopologyModel,
  type TopologyAggregatedEdge,
  type TopologyBoxRect,
  type TopologyFocusHistoryEntry,
  type TopologyOrientation,
  type TopologyPeerGroup,
  type TopologyRenderedWire,
  type TopologyWireEdgeInput,
  type TopologyWireMoreInput,
} from './model';

const MAX_UNFILTERED_PORT_ROWS = 24;
const FOCUS_PEER_PREFIX = 'focus-peer::';

export type TopologyFocusReturnTarget =
  | { kind: 'port-action'; portKey: string; action: 'connect' | 'row' }
  | { kind: 'connector-action'; connectorPath: string; action: 'connect' | 'row' }
  | { kind: 'nav-id'; navId: string };

export type PortAssemblyTopologyProps = {
  topology: FocusedTopologyModel;
  portByKey: ReadonlyMap<string, AssemblyPortView>;
  delegationMode: boolean;
  highlightedConnectorPath: string | null;
  selectedPeerContext: string | null;
  expandedEdgeId: string | null;
  expandedUnconnected: boolean;
  focusHistory: readonly TopologyFocusHistoryEntry[];
  locateResetSeq?: number;
  writeBlocked: boolean;
  writeBlockedReason: string | null;
  draggingSourceKey: string | null;
  onSelectPeer: (peerContextPath: string | null) => void;
  onFocusPeerInstance: (peerContextPath: string) => void;
  onFocusBack: () => void;
  onToggleExpandEdge: (
    edgeId: string | null,
    returnTarget?: TopologyFocusReturnTarget | null,
  ) => void;
  onToggleExpandUnconnected: (
    open: boolean,
    returnTarget?: TopologyFocusReturnTarget | null,
  ) => void;
  onSelectConnector: (connector: AssemblyConnectorView) => void;
  onStartDragPort: (portView: AssemblyPortView | null) => void;
  onDropSourceToBlank: (
    sourcePort: AssemblyPortView,
    returnTarget?: TopologyFocusReturnTarget | null,
  ) => void;
  onDragConnectToTarget: (sourcePort: AssemblyPortView, targetPort: AssemblyPortView) => void;
  onConnectFromPort: (
    sourcePort: AssemblyPortView,
    returnTarget?: TopologyFocusReturnTarget | null,
  ) => void;
  onDisconnectConnector: (connector: AssemblyConnectorView) => void;
};

function readContentBoxInlineSize(el: HTMLElement, entry?: ResizeObserverEntry): number {
  const boxSize = entry?.contentBoxSize;
  if (boxSize) {
    const first = Array.isArray(boxSize) ? boxSize[0] : boxSize;
    if (first && typeof first.inlineSize === 'number' && Number.isFinite(first.inlineSize)) {
      return first.inlineSize;
    }
  }
  const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
  const padLeft = style ? Number.parseFloat(style.paddingLeft) || 0 : 0;
  const padRight = style ? Number.parseFloat(style.paddingRight) || 0 : 0;
  if (el.clientWidth > 0) {
    return Math.max(0, el.clientWidth - padLeft - padRight);
  }
  const rectWidth = el.getBoundingClientRect().width;
  if (rectWidth > 0) {
    const borderLeft = style ? Number.parseFloat(style.borderLeftWidth) || 0 : 0;
    const borderRight = style ? Number.parseFloat(style.borderRightWidth) || 0 : 0;
    return Math.max(0, rectWidth - padLeft - padRight - borderLeft - borderRight);
  }
  return 0;
}

function toRelativeRect(rect: DOMRect, origin: DOMRect): TopologyBoxRect {
  return {
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    right: rect.right - origin.left,
    bottom: rect.bottom - origin.top,
    width: rect.width,
    height: rect.height,
  };
}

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

function focusPeerNavId(peerId: string): string {
  return `${FOCUS_PEER_PREFIX}${peerId}`;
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
  locateResetSeq = 0,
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
  const { t, text } = useLocale();
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const graphRegionRef = useRef<HTMLDivElement | null>(null);
  const expandedListRef = useRef<HTMLDivElement | null>(null);

  const [canvasWidth, setCanvasWidth] = useState<number | null>(null);
  const [topoSearch, setTopoSearch] = useState('');
  const [expandedSearch, setExpandedSearch] = useState('');
  const [showAllExpandedRows, setShowAllExpandedRows] = useState(false);
  const [showAllIncoming, setShowAllIncoming] = useState(false);
  const [showAllOutgoing, setShowAllOutgoing] = useState(false);
  const [activeNavId, setActiveNavId] = useState<string>(topology.focus.id);
  const [activeExpandedSlot, setActiveExpandedSlot] = useState<{ row: number; col: number }>({
    row: 0,
    col: 0,
  });
  const [dropActive, setDropActive] = useState(false);
  const [portRejectionNotice, setPortRejectionNotice] = useState<string | null>(null);
  const [wireLayout, setWireLayout] = useState<{
    width: number;
    height: number;
    wires: TopologyRenderedWire[];
  }>({ width: 0, height: 0, wires: [] });

  // Reset per-focus expansion caps when center focus changes
  const [lastFocusId, setLastFocusId] = useState(topology.focus.id);
  if (topology.focus.id !== lastFocusId) {
    setLastFocusId(topology.focus.id);
    setShowAllIncoming(false);
    setShowAllOutgoing(false);
    setShowAllExpandedRows(false);
    setActiveNavId(topology.focus.id);
    setExpandedSearch('');
    setPortRejectionNotice(null);
  }

  // Clear local search filters on explicit external/cross-center connector locate
  const [lastLocateResetSeq, setLastLocateResetSeq] = useState(locateResetSeq);
  if (locateResetSeq !== lastLocateResetSeq) {
    setLastLocateResetSeq(locateResetSeq);
    setTopoSearch('');
    setExpandedSearch('');
    setPortRejectionNotice(null);
  }

  const [lastExpandedKey, setLastExpandedKey] = useState<string>('');
  const currentExpandedKey = expandedEdgeId ?? (expandedUnconnected ? '__unconnected__' : '');
  if (currentExpandedKey !== lastExpandedKey) {
    setLastExpandedKey(currentExpandedKey);
    setShowAllExpandedRows(false);
    setActiveExpandedSlot({ row: 0, col: 0 });
    setPortRejectionNotice(null);
  }

  // Measure content-box inline width so JS orientation matches CSS `@container asm-topo (max-width: 519.98px)`
  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = (entry?: ResizeObserverEntry) => {
      const w = readContentBoxInlineSize(el, entry);
      if (w > 0) setCanvasWidth(w);
    };
    measure();
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const match = entries.find((e) => e.target === el) ?? entries[0];
            measure(match);
          })
        : null;
    ro?.observe(el);
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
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

  const hasIncomingMoreBtn =
    incomingSlice.hiddenCount > 0 ||
    (showAllIncoming && topology.incomingPeers.length > TOPOLOGY_DEFAULT_PEER_CAP);
  const hasOutgoingMoreBtn =
    outgoingSlice.hiddenCount > 0 ||
    (showAllOutgoing && topology.outgoingPeers.length > TOPOLOGY_DEFAULT_PEER_CAP);
  const hasUnconnectedBtn =
    !topology.hasAnyConnections || topology.focus.unconnectedPorts.length > 0;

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

  // Peer map for roving focus-peer sub-action navigation
  const peerByNavId = useMemo(() => {
    const map = new Map<string, TopologyPeerGroup>();
    for (const peer of incomingSlice.visible) map.set(peer.id, peer);
    for (const peer of outgoingSlice.visible) map.set(peer.id, peer);
    return map;
  }, [incomingSlice.visible, outgoingSlice.visible]);

  const navColumns = useMemo(() => {
    const incomingPeerIds = [
      ...incomingSlice.visible.map((p) => p.id),
      ...(hasIncomingMoreBtn ? ['__more_incoming__'] : []),
    ];
    const incomingEdgeIds = incomingSlice.visible.flatMap((p) => p.edges.map((e) => e.id));
    const centerIds = [
      topology.focus.id,
      ...topology.selfLoopEdges.map((e) => e.id),
      ...topology.unresolvedEdges.map((e) => e.id),
      ...(hasUnconnectedBtn ? ['__view_unconnected__'] : []),
    ];
    const outgoingEdgeIds = outgoingSlice.visible.flatMap((p) => p.edges.map((e) => e.id));
    const outgoingPeerIds = [
      ...outgoingSlice.visible.map((p) => p.id),
      ...(hasOutgoingMoreBtn ? ['__more_outgoing__'] : []),
    ];
    return {
      columns: [incomingPeerIds, incomingEdgeIds, centerIds, outgoingEdgeIds, outgoingPeerIds],
    };
  }, [
    incomingSlice.visible,
    outgoingSlice.visible,
    hasIncomingMoreBtn,
    hasOutgoingMoreBtn,
    hasUnconnectedBtn,
    topology.focus.id,
    topology.selfLoopEdges,
    topology.unresolvedEdges,
  ]);

  // Linear order for vertical mode including peer focus-jump buttons
  const verticalNavSequence = useMemo(() => {
    const seq: string[] = [];
    for (const peer of incomingSlice.visible) {
      seq.push(peer.id);
      if (!peer.isBoundary) seq.push(focusPeerNavId(peer.id));
      for (const edge of peer.edges) seq.push(edge.id);
    }
    if (hasIncomingMoreBtn) seq.push('__more_incoming__');
    seq.push(topology.focus.id);
    for (const edge of topology.selfLoopEdges) seq.push(edge.id);
    for (const edge of topology.unresolvedEdges) seq.push(edge.id);
    if (hasUnconnectedBtn) seq.push('__view_unconnected__');
    for (const peer of outgoingSlice.visible) {
      for (const edge of peer.edges) seq.push(edge.id);
      seq.push(peer.id);
      if (!peer.isBoundary) seq.push(focusPeerNavId(peer.id));
    }
    if (hasOutgoingMoreBtn) seq.push('__more_outgoing__');
    return seq;
  }, [
    incomingSlice.visible,
    outgoingSlice.visible,
    hasIncomingMoreBtn,
    hasOutgoingMoreBtn,
    hasUnconnectedBtn,
    topology.focus.id,
    topology.selfLoopEdges,
    topology.unresolvedEdges,
  ]);

  const validNavIds = useMemo(() => new Set(verticalNavSequence), [verticalNavSequence]);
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

    if (orientation === 'vertical') {
      const idx = verticalNavSequence.indexOf(currentId);
      if (idx < 0 || verticalNavSequence.length === 0) return;
      let nextId: string | null = currentId;
      if (event.key === 'Home') nextId = verticalNavSequence[0];
      else if (event.key === 'End') nextId = verticalNavSequence[verticalNavSequence.length - 1];
      else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        nextId = verticalNavSequence[Math.min(verticalNavSequence.length - 1, idx + 1)];
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        nextId = verticalNavSequence[Math.max(0, idx - 1)];
      }
      if (nextId && nextId !== currentId) focusNavItem(nextId);
      return;
    }

    // Horizontal mode: integrate per-peer focus-jump sub-action seamlessly into roving navigation
    if (currentId.startsWith(FOCUS_PEER_PREFIX)) {
      const basePeerId = currentId.slice(FOCUS_PEER_PREFIX.length);
      const peer = peerByNavId.get(basePeerId);
      if (event.key === 'ArrowLeft') {
        focusNavItem(basePeerId);
        return;
      }
      if (event.key === 'ArrowRight') {
        if (peer && peer.side === 'incoming' && peer.edges[0]) {
          focusNavItem(peer.edges[0].id);
        }
        return;
      }
      const nextFromBase = moveTopologyNavFocus(navColumns, basePeerId, event.key, orientation);
      if (nextFromBase && nextFromBase !== currentId) {
        focusNavItem(nextFromBase);
      }
      return;
    }

    const peer = peerByNavId.get(currentId);
    if (peer && !peer.isBoundary && event.key === 'ArrowRight') {
      focusNavItem(focusPeerNavId(peer.id));
      return;
    }

    const nextId = moveTopologyNavFocus(navColumns, currentId, event.key, orientation);
    if (nextId && nextId !== currentId) {
      focusNavItem(nextId);
    }
  };

  // Compute shared-coordinate orthogonal SVG wires anchored to real DOM node boundaries
  const recomputeWires = useCallback(() => {
    const stageEl = stageRef.current;
    const graphEl = graphRegionRef.current;
    if (!stageEl || !graphEl) return;

    const stageRect = stageEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    const focusEl = graphEl.querySelector<HTMLElement>('[data-testid="topo-focus-node"]');
    if (!focusEl) return;
    const rawFocusRect = focusEl.getBoundingClientRect();
    if (rawFocusRect.width <= 0 || rawFocusRect.height <= 0) return;

    const focusRect = toRelativeRect(rawFocusRect, stageRect);
    const edgeInputs: TopologyWireEdgeInput[] = [];

    const collectSide = (peers: readonly TopologyPeerGroup[], side: 'incoming' | 'outgoing') => {
      for (const peer of peers) {
        const peerCardEl = Array.from(
          graphEl.querySelectorAll<HTMLElement>('[data-peer-card-context]'),
        ).find(
          (el) =>
            el.dataset.peerCardContext === peer.contextPath && el.dataset.peerCardSide === side,
        );
        const rawPeerRect = peerCardEl?.getBoundingClientRect() ?? null;
        if (!rawPeerRect || rawPeerRect.width <= 0 || rawPeerRect.height <= 0) continue;
        const peerRect = toRelativeRect(rawPeerRect, stageRect);

        for (const edge of peer.edges) {
          const edgeEl = Array.from(graphEl.querySelectorAll<HTMLElement>('[data-edge-id]')).find(
            (el) => el.dataset.edgeId === edge.id,
          );
          const rawEdgeRect = edgeEl?.getBoundingClientRect() ?? null;
          const edgeRect =
            rawEdgeRect && rawEdgeRect.width > 0 && rawEdgeRect.height > 0
              ? toRelativeRect(rawEdgeRect, stageRect)
              : null;
          const isExpanded = expandedEdgeId === edge.id;
          const isDimmed = Boolean(expandedEdgeId && !isExpanded);
          const isHighlighted = edge.connectors.some(
            (item) => item.connector.connector.path === highlightedConnectorPath,
          );
          edgeInputs.push({
            edgeId: edge.id,
            flowSide: edge.flowSide,
            semanticArrow: edge.semanticArrow,
            category: edge.category,
            selected: isExpanded || isHighlighted || selectedPeerContext === peer.contextPath,
            dimmed: isDimmed,
            peerContextPath: peer.contextPath,
            peerRect,
            edgeRect,
          });
        }
      }
    };

    collectSide(incomingSlice.visible, 'incoming');
    collectSide(outgoingSlice.visible, 'outgoing');

    for (const edge of [...topology.selfLoopEdges, ...topology.unresolvedEdges]) {
      const edgeEl = Array.from(graphEl.querySelectorAll<HTMLElement>('[data-edge-id]')).find(
        (el) => el.dataset.edgeId === edge.id,
      );
      const rawEdgeRect = edgeEl?.getBoundingClientRect() ?? null;
      const edgeRect =
        rawEdgeRect && rawEdgeRect.width > 0 && rawEdgeRect.height > 0
          ? toRelativeRect(rawEdgeRect, stageRect)
          : null;
      const isExpanded = expandedEdgeId === edge.id;
      const isDimmed = Boolean(expandedEdgeId && !isExpanded);
      const isHighlighted = edge.connectors.some(
        (item) => item.connector.connector.path === highlightedConnectorPath,
      );
      edgeInputs.push({
        edgeId: edge.id,
        flowSide: edge.flowSide,
        semanticArrow: edge.semanticArrow,
        category: edge.category,
        selected: isExpanded || isHighlighted,
        dimmed: isDimmed,
        peerContextPath: edge.peerContextPath,
        peerRect: null,
        edgeRect,
      });
    }

    const moreAnchors: TopologyWireMoreInput[] = [];
    if (incomingSlice.hiddenCount > 0) {
      const btn = graphEl.querySelector<HTMLElement>('[data-testid="topo-more-incoming-btn"]');
      const r = btn?.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        moreAnchors.push({
          id: '__more_incoming__',
          side: 'incoming',
          buttonRect: toRelativeRect(r, stageRect),
        });
      }
    }
    if (outgoingSlice.hiddenCount > 0) {
      const btn = graphEl.querySelector<HTMLElement>('[data-testid="topo-more-outgoing-btn"]');
      const r = btn?.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        moreAnchors.push({
          id: '__more_outgoing__',
          side: 'outgoing',
          buttonRect: toRelativeRect(r, stageRect),
        });
      }
    }

    const wires = computeTopologyOrthogonalWires({
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      orientation,
      focusContextPath: topology.focus.contextPath,
      focusRect,
      edges: edgeInputs,
      moreAnchors,
    });

    const nextWidth = Math.ceil(stageRect.width);
    const nextHeight = Math.ceil(stageRect.height);
    setWireLayout((prev) => {
      if (
        prev.width === nextWidth &&
        prev.height === nextHeight &&
        prev.wires.length === wires.length &&
        prev.wires.every(
          (w, idx) =>
            w.id === wires[idx].id &&
            w.pathD === wires[idx].pathD &&
            w.arrowD === wires[idx].arrowD &&
            w.selected === wires[idx].selected &&
            w.dimmed === wires[idx].dimmed,
        )
      ) {
        return prev;
      }
      return { width: nextWidth, height: nextHeight, wires };
    });
  }, [
    incomingSlice.visible,
    incomingSlice.hiddenCount,
    outgoingSlice.visible,
    outgoingSlice.hiddenCount,
    topology.focus.contextPath,
    topology.selfLoopEdges,
    topology.unresolvedEdges,
    orientation,
    expandedEdgeId,
    highlightedConnectorPath,
    selectedPeerContext,
  ]);

  useLayoutEffect(() => {
    recomputeWires();
  }, [recomputeWires, canvasWidth, topoSearch, expandedUnconnected]);

  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    const canvasEl = canvasRef.current;
    if (!stageEl) return;
    let rafId: number | null = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        recomputeWires();
      });
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    ro?.observe(stageEl);
    if (canvasEl && canvasEl !== stageEl) ro?.observe(canvasEl);
    const scrollParent = stageEl.closest('.sched-md-main');
    scrollParent?.addEventListener('scroll', schedule, { passive: true });
    canvasEl?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      scrollParent?.removeEventListener('scroll', schedule);
      canvasEl?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [recomputeWires]);

  const expandedEdge = expandedEdgeId ? (topology.edgesById.get(expandedEdgeId) ?? null) : null;
  const hasAnyExpanded = Boolean(expandedEdge || expandedUnconnected);
  const draggingSourcePort = draggingSourceKey ? (portByKey.get(draggingSourceKey) ?? null) : null;

  const getPortBlockReason = (portView: AssemblyPortView | null | undefined): string | null => {
    if (writeBlocked) return writeBlockedReason;
    if (portView?.port.readOnlyReason) return text(portView.port.readOnlyReason);
    return null;
  };

  const resolveDraggedSourcePort = (event: DragEvent<HTMLElement>): AssemblyPortView | null => {
    if (draggingSourcePort) return draggingSourcePort;
    const rawKey = event.dataTransfer?.getData('text/plain') || '';
    return rawKey ? (portByKey.get(rawKey) ?? null) : null;
  };

  const isPortOriginForMode = (portView: AssemblyPortView): boolean =>
    delegationMode ? portView.isDelegationOrigin : portView.isAssemblyOrigin;

  const handlePortDragStart = (event: DragEvent<HTMLElement>, portView: AssemblyPortView) => {
    const blockReason = getPortBlockReason(portView);
    if (blockReason || !isPortOriginForMode(portView)) {
      event.preventDefault();
      if (blockReason) setPortRejectionNotice(blockReason);
      return;
    }
    setPortRejectionNotice(null);
    event.dataTransfer?.setData('text/plain', portView.key);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'link';
    }
    onStartDragPort(portView);
  };

  const handleBlankDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (writeBlocked || !draggingSourcePort || draggingSourcePort.port.readOnlyReason) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'link';
    if (!dropActive) setDropActive(true);
  };

  const handleBlankDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropActive(false);
    const sourcePort = resolveDraggedSourcePort(event);
    onStartDragPort(null);
    if (!sourcePort || !isPortOriginForMode(sourcePort)) return;
    const blockReason = getPortBlockReason(sourcePort);
    if (blockReason) {
      setPortRejectionNotice(blockReason);
      return;
    }
    setPortRejectionNotice(null);
    onDropSourceToBlank(sourcePort, {
      kind: 'port-action',
      portKey: sourcePort.key,
      action: 'connect',
    });
  };

  const handleTargetPortDrop = (event: DragEvent<HTMLElement>, targetPort: AssemblyPortView) => {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    const sourcePort = resolveDraggedSourcePort(event);
    onStartDragPort(null);
    if (!sourcePort || !isPortOriginForMode(sourcePort)) return;
    const srcBlockReason = getPortBlockReason(sourcePort);
    if (srcBlockReason) {
      setPortRejectionNotice(srcBlockReason);
      return;
    }
    if (sourcePort.key === targetPort.key) {
      setPortRejectionNotice(null);
      onDropSourceToBlank(sourcePort, {
        kind: 'port-action',
        portKey: sourcePort.key,
        action: 'connect',
      });
      return;
    }
    const dstBlockReason = getPortBlockReason(targetPort);
    if (dstBlockReason) {
      setPortRejectionNotice(dstBlockReason);
      return;
    }
    setPortRejectionNotice(null);
    onDragConnectToTarget(sourcePort, targetPort);
  };

  const focusDisambigLabel = formatDisambiguatedContext(
    topology.focus.contextPath,
    topology.focus.shortName,
    topology.disambiguationByPath,
  );

  const edgePeerDisambigLabel = (edge: TopologyAggregatedEdge): string => {
    if (!edge.peerShortName) return focusDisambigLabel;
    return edge.peerDisambiguationPath
      ? `${edge.peerDisambiguationPath}/${edge.peerShortName}`
      : edge.peerShortName;
  };

  // Filtered rows inside the expanded group panel
  const effectiveExpandedQuery = (expandedSearch || topoSearch).trim().toLowerCase();

  const filteredEdgeItems = useMemo(() => {
    if (!expandedEdge) return [];
    if (!effectiveExpandedQuery) return expandedEdge.connectors;
    return expandedEdge.connectors.filter((item) => {
      const c = item.connector;
      const srcDisp = formatDisambiguatedEndpoint(
        item.semanticSource,
        topology.disambiguationByPath,
      );
      const dstDisp = formatDisambiguatedEndpoint(
        item.semanticTarget,
        topology.disambiguationByPath,
      );
      const hay = [
        c.shortName,
        c.connector.path,
        c.fromContextName,
        c.fromPortName,
        c.toContextName,
        c.toPortName,
        c.interfaceName,
        item.semanticSource.context,
        item.semanticTarget.context,
        srcDisp,
        dstDisp,
        item.focusPort?.port.endpoint.port ?? '',
        item.peerPort?.port.endpoint.port ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(effectiveExpandedQuery);
    });
  }, [expandedEdge, effectiveExpandedQuery, topology.disambiguationByPath]);

  // P1-05: Unconnected port group MUST strictly use `topology.focus.unconnectedPorts` (never disguise `allPorts`)
  const filteredUnconnectedPorts = useMemo(() => {
    if (!expandedUnconnected) return [];
    const sourceList = topology.focus.unconnectedPorts;
    if (!effectiveExpandedQuery) return sourceList;
    return sourceList.filter((p) => {
      const hay =
        `${p.portName} ${p.port.endpoint.port} ${p.interfaceName} ${p.port.interface}`.toLowerCase();
      return hay.includes(effectiveExpandedQuery);
    });
  }, [expandedUnconnected, topology.focus.unconnectedPorts, effectiveExpandedQuery]);

  // Ensure a highlighted connector beyond row 24 is always visible & scrollable into view
  const highlightedBeyondCap = Boolean(
    expandedEdge &&
    highlightedConnectorPath &&
    filteredEdgeItems.findIndex(
      (item) => item.connector.connector.path === highlightedConnectorPath,
    ) >= MAX_UNFILTERED_PORT_ROWS,
  );

  const visibleEdgeItems =
    showAllExpandedRows || Boolean(effectiveExpandedQuery) || highlightedBeyondCap
      ? filteredEdgeItems
      : filteredEdgeItems.slice(0, MAX_UNFILTERED_PORT_ROWS);

  const visibleUnconnectedPorts =
    showAllExpandedRows || Boolean(effectiveExpandedQuery)
      ? filteredUnconnectedPorts
      : filteredUnconnectedPorts.slice(0, MAX_UNFILTERED_PORT_ROWS);

  // Auto-scroll highlighted port-pair row into view when located externally or from list
  useEffect(() => {
    if (!expandedEdge || !highlightedConnectorPath) return;
    const listEl = expandedListRef.current;
    if (!listEl) return;
    const targetRow = Array.from(
      listEl.querySelectorAll<HTMLElement>('[data-connector-path]'),
    ).find((el) => el.dataset.connectorPath === highlightedConnectorPath);
    targetRow?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [expandedEdge, highlightedConnectorPath, locateResetSeq]);

  const hasExpandedShowAllBtn = Boolean(
    expandedEdge
      ? !showAllExpandedRows &&
          !effectiveExpandedQuery &&
          !highlightedBeyondCap &&
          filteredEdgeItems.length > visibleEdgeItems.length
      : !showAllExpandedRows &&
          !effectiveExpandedQuery &&
          filteredUnconnectedPorts.length > visibleUnconnectedPorts.length,
  );
  const expandedRowCount = expandedEdge ? visibleEdgeItems.length : visibleUnconnectedPorts.length;
  const totalExpandedNavRows = expandedRowCount + (hasExpandedShowAllBtn ? 1 : 0);

  const getExpandedRowColCount = (rowIdx: number): number => {
    if (rowIdx >= expandedRowCount) return 1;
    if (expandedEdge) {
      const item = visibleEdgeItems[rowIdx];
      const hasOrigin = Boolean(item?.focusPort && isPortOriginForMode(item.focusPort));
      return hasOrigin ? 3 : 2;
    }
    const portView = visibleUnconnectedPorts[rowIdx];
    return portView && isPortOriginForMode(portView) ? 2 : 1;
  };

  const clampedExpandedRow =
    totalExpandedNavRows > 0 ? Math.min(activeExpandedSlot.row, totalExpandedNavRows - 1) : 0;
  const clampedExpandedCol =
    totalExpandedNavRows > 0
      ? Math.min(
          activeExpandedSlot.col,
          Math.max(0, getExpandedRowColCount(clampedExpandedRow) - 1),
        )
      : 0;

  const focusExpandedSlot = (row: number, col: number) => {
    setActiveExpandedSlot({ row, col });
    const list = expandedListRef.current;
    if (!list) return;
    const targetBtn = list.querySelector<HTMLElement>(
      `[data-expanded-row="${row}"][data-expanded-col="${col}"]`,
    );
    if (!targetBtn) return;
    const focusable =
      targetBtn instanceof HTMLButtonElement && targetBtn.disabled
        ? (targetBtn.closest<HTMLElement>('.disabled-tooltip-wrap') ?? targetBtn)
        : targetBtn;
    focusable.focus();
    focusable.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const handleExpandedSlotKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    row: number,
    col: number,
    colCount: number,
  ) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusExpandedSlot(Math.min(totalExpandedNavRows - 1, row + 1), 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusExpandedSlot(Math.max(0, row - 1), 0);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusExpandedSlot(0, 0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusExpandedSlot(Math.max(0, totalExpandedNavRows - 1), 0);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusExpandedSlot(row, Math.min(colCount - 1, col + 1));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusExpandedSlot(row, Math.max(0, col - 1));
    }
  };

  const renderEdgeButton = (edge: TopologyAggregatedEdge) => {
    const isExpanded = expandedEdgeId === edge.id;
    const isDimmed = Boolean(expandedEdgeId && !isExpanded);
    const isHighlighted = edge.connectors.some(
      (item) => item.connector.connector.path === highlightedConnectorPath,
    );
    const label = edgeSemanticBadgeText(edge, t);
    const peerLabel = edgePeerDisambigLabel(edge);
    const edgeAria = `${peerLabel} · ${label}${edge.count > 1 ? ` ×${edge.count}` : ''}`;

    const toggleThisEdge = () =>
      onToggleExpandEdge(isExpanded ? null : edge.id, { kind: 'nav-id', navId: edge.id });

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
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleThisEdge();
              return;
            }
            handleGraphKeyDown(e, edge.id);
          }}
          onClick={toggleThisEdge}
        >
          <span className="asm-topo-edge-label-row">
            <span className="asm-topo-edge-text">{label}</span>
            {edge.count > 1 ? (
              <span className="asm-topo-edge-count mono">×{edge.count}</span>
            ) : null}
          </span>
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
    const focusBtnNavId = focusPeerNavId(peer.id);

    const peerCard = (
      <div
        className={`asm-topo-peer-card-wrap${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`}
        data-peer-card-context={peer.contextPath}
        data-peer-card-side={peer.side}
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
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectPeer(isSelected ? null : peer.contextPath);
                return;
              }
              handleGraphKeyDown(e, peer.id);
            }}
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
              tabIndex={effectiveActiveNavId === focusBtnNavId ? 0 : -1}
              className="asm-topo-focus-jump-btn"
              icon={<Crosshair size={12} aria-hidden="true" />}
              aria-label={`${t('editor.sched.assembly.topoFocusInstance')}: ${peer.accessibleName}`}
              data-topo-nav-id={focusBtnNavId}
              data-focus-peer-context={peer.contextPath}
              data-testid={`topo-focus-peer-${peer.side}-${peer.shortName}`}
              onFocus={() => setActiveNavId(focusBtnNavId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onFocusPeerInstance(peer.contextPath);
                  return;
                }
                handleGraphKeyDown(e, focusBtnNavId);
              }}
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
        {peerCard}
        {edgesStack}
      </div>
    );
  };

  // P1-05: Strict full endpointKey matching (NEVER cross-instance short port-name fallback)
  const handleJumpToSearchedPort = (portView: AssemblyPortView) => {
    for (const edge of topology.edgesById.values()) {
      const hit = edge.connectors.find(
        (item) =>
          endpointKey(item.focusEndpoint) === portView.key ||
          endpointKey(item.peerEndpoint) === portView.key ||
          item.focusPort?.key === portView.key ||
          item.peerPort?.key === portView.key,
      );
      if (hit) {
        onToggleExpandEdge(edge.id, { kind: 'nav-id', navId: edge.id });
        onSelectConnector(hit.connector);
        setExpandedSearch(portView.portName);
        return;
      }
    }
    onToggleExpandUnconnected(true, { kind: 'nav-id', navId: topology.focus.id });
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
      {/* Compact Topology Header: Back history + Search */}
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
              port: `${formatDisambiguatedContext(draggingSourcePort.port.endpoint.context, draggingSourcePort.contextName, topology.disambiguationByPath)}.${draggingSourcePort.portName}`,
            })}
          </span>
        </div>
      ) : null}

      {/* Inline read-only port rejection feedback (P1-06) */}
      {portRejectionNotice ? (
        <div
          className="asm-topo-readonly-banner"
          role="alert"
          data-testid="topo-readonly-rejection"
        >
          <Lock size={12} aria-hidden="true" />
          <span className="asm-topo-readonly-banner-text">{portRejectionNotice}</span>
          <Button
            variant="ghost"
            size="sm"
            className="gw-mini-btn"
            icon={<X size={11} aria-hidden="true" />}
            aria-label={t('action.close')}
            onClick={() => setPortRejectionNotice(null)}
          />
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
        <div ref={stageRef} className="asm-topo-stage">
          {/* Shared-Coordinate Orthogonal SVG Wire Layer anchored to real node boundaries */}
          <svg
            className="asm-topo-wires-layer"
            data-testid="topo-wires-svg"
            data-orientation={orientation}
            viewBox={
              wireLayout.width > 0 && wireLayout.height > 0
                ? `0 0 ${wireLayout.width} ${wireLayout.height}`
                : '0 0 1 1'
            }
            width={wireLayout.width > 0 ? wireLayout.width : undefined}
            height={wireLayout.height > 0 ? wireLayout.height : undefined}
            aria-hidden="true"
            focusable="false"
          >
            {wireLayout.wires.map((wire) => {
              const groupClass = [
                'asm-topo-wire-group',
                `is-${wire.kind}`,
                wire.category === 'delegation' ? 'is-delegation' : '',
                wire.selected ? 'is-selected' : '',
                wire.dimmed ? 'is-dimmed' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <g
                  key={wire.id}
                  className={groupClass}
                  data-wire-edge-id={wire.edgeId}
                  data-wire-kind={wire.kind}
                  data-wire-orientation={wire.orientation}
                  data-wire-direction={wire.arrowDirection}
                  data-wire-start={`${wire.x1},${wire.y1}`}
                  data-wire-end={`${wire.x2},${wire.y2}`}
                  data-wire-source-context={wire.sourceContext}
                  data-wire-target-context={wire.targetContext}
                >
                  <path
                    className={`asm-topo-wire-path${wire.dashed ? ' is-dashed' : ''}`}
                    d={wire.pathD}
                  />
                  {wire.arrowD ? <path className="asm-topo-wire-arrow" d={wire.arrowD} /> : null}
                </g>
              );
            })}
          </svg>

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
                    tabIndex={effectiveActiveNavId === '__more_incoming__' ? 0 : -1}
                    className="asm-topo-more-btn"
                    icon={<ChevronDown size={12} aria-hidden="true" />}
                    data-topo-nav-id="__more_incoming__"
                    data-testid="topo-more-incoming-btn"
                    onFocus={() => setActiveNavId('__more_incoming__')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setShowAllIncoming(true);
                        return;
                      }
                      handleGraphKeyDown(e, '__more_incoming__');
                    }}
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
                    tabIndex={effectiveActiveNavId === '__more_incoming__' ? 0 : -1}
                    className="asm-topo-more-btn"
                    icon={<ChevronUp size={12} aria-hidden="true" />}
                    data-topo-nav-id="__more_incoming__"
                    data-testid="topo-collapse-incoming-btn"
                    onFocus={() => setActiveNavId('__more_incoming__')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setShowAllIncoming(false);
                        return;
                      }
                      handleGraphKeyDown(e, '__more_incoming__');
                    }}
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
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onToggleExpandUnconnected(!expandedUnconnected, {
                        kind: 'nav-id',
                        navId: topology.focus.id,
                      });
                      return;
                    }
                    handleGraphKeyDown(e, topology.focus.id);
                  }}
                  onClick={() =>
                    onToggleExpandUnconnected(!expandedUnconnected, {
                      kind: 'nav-id',
                      navId: topology.focus.id,
                    })
                  }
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
                    tabIndex={effectiveActiveNavId === '__view_unconnected__' ? 0 : -1}
                    data-topo-nav-id="__view_unconnected__"
                    data-testid="topo-view-unconnected-btn"
                    onFocus={() => setActiveNavId('__view_unconnected__')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onToggleExpandUnconnected(!expandedUnconnected, {
                          kind: 'nav-id',
                          navId: '__view_unconnected__',
                        });
                        return;
                      }
                      handleGraphKeyDown(e, '__view_unconnected__');
                    }}
                    onClick={() =>
                      onToggleExpandUnconnected(!expandedUnconnected, {
                        kind: 'nav-id',
                        navId: '__view_unconnected__',
                      })
                    }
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
                    tabIndex={effectiveActiveNavId === '__view_unconnected__' ? 0 : -1}
                    className="gw-mini-btn"
                    data-topo-nav-id="__view_unconnected__"
                    data-testid="topo-view-unconnected-btn"
                    onFocus={() => setActiveNavId('__view_unconnected__')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onToggleExpandUnconnected(!expandedUnconnected, {
                          kind: 'nav-id',
                          navId: '__view_unconnected__',
                        });
                        return;
                      }
                      handleGraphKeyDown(e, '__view_unconnected__');
                    }}
                    onClick={() =>
                      onToggleExpandUnconnected(!expandedUnconnected, {
                        kind: 'nav-id',
                        navId: '__view_unconnected__',
                      })
                    }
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
                    tabIndex={effectiveActiveNavId === '__more_outgoing__' ? 0 : -1}
                    className="asm-topo-more-btn"
                    icon={<ChevronDown size={12} aria-hidden="true" />}
                    data-topo-nav-id="__more_outgoing__"
                    data-testid="topo-more-outgoing-btn"
                    onFocus={() => setActiveNavId('__more_outgoing__')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setShowAllOutgoing(true);
                        return;
                      }
                      handleGraphKeyDown(e, '__more_outgoing__');
                    }}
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
                    tabIndex={effectiveActiveNavId === '__more_outgoing__' ? 0 : -1}
                    className="asm-topo-more-btn"
                    icon={<ChevronUp size={12} aria-hidden="true" />}
                    data-topo-nav-id="__more_outgoing__"
                    data-testid="topo-collapse-outgoing-btn"
                    onFocus={() => setActiveNavId('__more_outgoing__')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setShowAllOutgoing(false);
                        return;
                      }
                      handleGraphKeyDown(e, '__more_outgoing__');
                    }}
                    onClick={() => setShowAllOutgoing(false)}
                  >
                    {t('editor.sched.assembly.topoShowLessPeers')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Single-Slot Expanded Port-Pair / Unconnected Ports Panel (max ~6 visible rows, internal scroll + search) */}
      <CollapsiblePanel open={hasAnyExpanded} id="asm-topo-expanded-panel">
        <div className="asm-topo-expanded" data-testid="topo-expanded-panel">
          <div className="asm-topo-expanded-head">
            <div className="asm-topo-expanded-title">
              {expandedEdge ? (
                <>
                  <strong className="mono">
                    {expandedEdge.flowSide === 'incoming'
                      ? `${edgePeerDisambigLabel(expandedEdge)} → ${focusDisambigLabel}`
                      : expandedEdge.flowSide === 'outgoing'
                        ? `${focusDisambigLabel} → ${edgePeerDisambigLabel(expandedEdge)}`
                        : expandedEdge.flowSide === 'self-loop'
                          ? `${focusDisambigLabel} ↺`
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
                  const target: TopologyFocusReturnTarget = {
                    kind: 'nav-id',
                    navId: expandedEdgeId ?? topology.focus.id,
                  };
                  onToggleExpandEdge(null, target);
                  onToggleExpandUnconnected(false, target);
                }}
              />
            </div>
          </div>

          <div
            ref={expandedListRef}
            className="asm-topo-expanded-list"
            role="list"
            data-testid="topo-expanded-list"
          >
            {expandedEdge ? (
              visibleEdgeItems.length > 0 ? (
                <>
                  {visibleEdgeItems.map((item, idx) => {
                    const conn = item.connector;
                    const isHighlighted = highlightedConnectorPath === conn.connector.path;
                    const srcLabel = formatDisambiguatedEndpoint(
                      item.semanticSource,
                      topology.disambiguationByPath,
                    );
                    const dstLabel = formatDisambiguatedEndpoint(
                      item.semanticTarget,
                      topology.disambiguationByPath,
                    );
                    const originPort =
                      item.focusPort && isPortOriginForMode(item.focusPort) ? item.focusPort : null;
                    const originBlockReason = getPortBlockReason(originPort);
                    const originBlocked = Boolean(originBlockReason);
                    const dropPort = item.peerPort ?? item.focusPort;
                    const dropBlockReason = getPortBlockReason(dropPort);
                    const rowColCount = originPort ? 3 : 2;
                    const disconnectCol = originPort ? 2 : 1;

                    return (
                      <div
                        key={conn.connector.path}
                        role="listitem"
                        className={`asm-topo-pair-row${isHighlighted ? ' is-highlighted' : ''}`}
                        data-connector-path={conn.connector.path}
                        data-drop-target-port-key={dropPort?.key}
                        data-testid={`topo-pair-row-${conn.shortName}`}
                        draggable={Boolean(originPort && !originBlocked)}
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
                          tabIndex={clampedExpandedRow === idx && clampedExpandedCol === 0 ? 0 : -1}
                          className="asm-topo-pair-trigger"
                          data-topo-expanded-item="true"
                          data-expanded-row={idx}
                          data-expanded-col={0}
                          onFocus={() => setActiveExpandedSlot({ row: idx, col: 0 })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectConnector(conn);
                              return;
                            }
                            handleExpandedSlotKeyDown(e, idx, 0, rowColCount);
                          }}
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
                            {originPort?.port.readOnlyReason ? (
                              <span
                                className="asm-topo-readonly-inline"
                                data-testid={`topo-port-readonly-${originPort.portName}`}
                              >
                                {' '}
                                · {text(originPort.port.readOnlyReason)}
                              </span>
                            ) : dropBlockReason && dropPort?.port.readOnlyReason ? (
                              <span className="asm-topo-readonly-inline">
                                {' '}
                                · {text(dropPort.port.readOnlyReason)}
                              </span>
                            ) : null}
                          </span>
                        </Button>

                        <div className="asm-topo-pair-actions">
                          {originPort ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              tabIndex={
                                clampedExpandedRow === idx && clampedExpandedCol === 1 ? 0 : -1
                              }
                              className="gw-mini-btn"
                              icon={<Link2 size={11} aria-hidden="true" />}
                              disabled={originBlocked}
                              disabledReason={originBlocked ? originBlockReason : undefined}
                              data-expanded-row={idx}
                              data-expanded-col={1}
                              data-testid={`topo-connect-from-${originPort.portName}`}
                              onFocus={() => setActiveExpandedSlot({ row: idx, col: 1 })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  if (!originBlocked) {
                                    onConnectFromPort(originPort, {
                                      kind: 'connector-action',
                                      connectorPath: conn.connector.path,
                                      action: 'connect',
                                    });
                                  }
                                  return;
                                }
                                handleExpandedSlotKeyDown(e, idx, 1, rowColCount);
                              }}
                              onClick={() => {
                                if (originBlocked) {
                                  if (originBlockReason) setPortRejectionNotice(originBlockReason);
                                  return;
                                }
                                onConnectFromPort(originPort, {
                                  kind: 'connector-action',
                                  connectorPath: conn.connector.path,
                                  action: 'connect',
                                });
                              }}
                            >
                              {t('editor.sched.assembly.topoConnectFromPort')}
                            </Button>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            tabIndex={
                              clampedExpandedRow === idx && clampedExpandedCol === disconnectCol
                                ? 0
                                : -1
                            }
                            className="gw-mini-btn is-danger-ghost"
                            icon={<Link2Off size={11} aria-hidden="true" />}
                            disabled={writeBlocked}
                            disabledReason={writeBlocked ? writeBlockedReason : undefined}
                            data-expanded-row={idx}
                            data-expanded-col={disconnectCol}
                            data-testid={`topo-disconnect-${conn.shortName}`}
                            onFocus={() => setActiveExpandedSlot({ row: idx, col: disconnectCol })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                if (!writeBlocked) onDisconnectConnector(conn);
                                return;
                              }
                              handleExpandedSlotKeyDown(e, idx, disconnectCol, rowColCount);
                            }}
                            onClick={() => onDisconnectConnector(conn)}
                          >
                            {t('editor.sched.assembly.disconnectAction')}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                  {hasExpandedShowAllBtn ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      tabIndex={
                        clampedExpandedRow === expandedRowCount && clampedExpandedCol === 0 ? 0 : -1
                      }
                      className="asm-topo-more-btn"
                      data-expanded-row={expandedRowCount}
                      data-expanded-col={0}
                      data-testid="topo-expanded-show-all-btn"
                      onFocus={() => setActiveExpandedSlot({ row: expandedRowCount, col: 0 })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setShowAllExpandedRows(true);
                          return;
                        }
                        handleExpandedSlotKeyDown(e, expandedRowCount, 0, 1);
                      }}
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
                  const portBlockReason = getPortBlockReason(portView);
                  const portBlocked = Boolean(portBlockReason);
                  const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;
                  const rowColCount = canStartConnect ? 2 : 1;

                  const triggerConnect = (action: 'connect' | 'row') => {
                    if (!canStartConnect) return;
                    if (portBlocked) {
                      if (portBlockReason) setPortRejectionNotice(portBlockReason);
                      return;
                    }
                    setPortRejectionNotice(null);
                    onConnectFromPort(portView, {
                      kind: 'port-action',
                      portKey: portView.key,
                      action,
                    });
                  };

                  return (
                    <div
                      key={portView.key}
                      role="listitem"
                      className="asm-topo-pair-row"
                      data-port-key={portView.key}
                      data-drop-target-port-key={portView.key}
                      data-testid={`topo-port-row-${portView.portName}`}
                      draggable={Boolean(canStartConnect && !portBlocked)}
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
                        tabIndex={clampedExpandedRow === idx && clampedExpandedCol === 0 ? 0 : -1}
                        className="asm-topo-pair-trigger"
                        data-topo-expanded-item="true"
                        data-expanded-row={idx}
                        data-expanded-col={0}
                        onFocus={() => setActiveExpandedSlot({ row: idx, col: 0 })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            triggerConnect('row');
                            return;
                          }
                          handleExpandedSlotKeyDown(e, idx, 0, rowColCount);
                        }}
                        onClick={() => triggerConnect('row')}
                      >
                        <span className="asm-topo-pair-endpoints mono">
                          <strong>{portView.portName}</strong>
                          <Badge tone="neutral">{roleText}</Badge>
                          {portView.port.readOnlyReason ? (
                            <Badge tone="warning">
                              <Lock size={10} aria-hidden="true" />
                            </Badge>
                          ) : null}
                        </span>
                        <span className="asm-topo-pair-meta mono">
                          {portView.interfaceName || '—'}
                          {portView.queueLengthSummary ? ` · ${portView.queueLengthSummary}` : ''}
                          {portView.port.readOnlyReason ? (
                            <span
                              className="asm-topo-readonly-inline"
                              data-testid={`topo-port-readonly-${portView.portName}`}
                            >
                              {' '}
                              · {text(portView.port.readOnlyReason)}
                            </span>
                          ) : null}
                        </span>
                      </Button>

                      {canStartConnect ? (
                        <div className="asm-topo-pair-actions">
                          <Button
                            variant="ghost"
                            size="sm"
                            tabIndex={
                              clampedExpandedRow === idx && clampedExpandedCol === 1 ? 0 : -1
                            }
                            className="gw-mini-btn"
                            icon={<Link2 size={11} aria-hidden="true" />}
                            disabled={portBlocked}
                            disabledReason={portBlocked ? portBlockReason : undefined}
                            data-expanded-row={idx}
                            data-expanded-col={1}
                            data-testid={`topo-connect-from-${portView.portName}`}
                            onFocus={() => setActiveExpandedSlot({ row: idx, col: 1 })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                triggerConnect('connect');
                                return;
                              }
                              handleExpandedSlotKeyDown(e, idx, 1, rowColCount);
                            }}
                            onClick={() => triggerConnect('connect')}
                          >
                            {t('editor.sched.assembly.topoConnectFromPort')}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {hasExpandedShowAllBtn ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    tabIndex={
                      clampedExpandedRow === expandedRowCount && clampedExpandedCol === 0 ? 0 : -1
                    }
                    className="asm-topo-more-btn"
                    data-expanded-row={expandedRowCount}
                    data-expanded-col={0}
                    data-testid="topo-expanded-show-all-btn"
                    onFocus={() => setActiveExpandedSlot({ row: expandedRowCount, col: 0 })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setShowAllExpandedRows(true);
                        return;
                      }
                      handleExpandedSlotKeyDown(e, expandedRowCount, 0, 1);
                    }}
                    onClick={() => setShowAllExpandedRows(true)}
                  >
                    {t('editor.sched.assembly.topoShowAllRows', {
                      count: filteredUnconnectedPorts.length,
                    })}
                  </Button>
                ) : null}
              </>
            ) : (
              <p className="asm-topo-empty-rows" data-testid="topo-no-unconnected-empty">
                {t('editor.sched.assembly.topoNoUnconnected')}
              </p>
            )}
          </div>
        </div>
      </CollapsiblePanel>
    </Card>
  );
}
