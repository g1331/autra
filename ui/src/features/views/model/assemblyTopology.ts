import type { PortEndpoint, SwcConnector } from '../../../ipc/types';
import {
  endpointKey,
  shortPathName,
  type AssemblyConnectorView,
  type AssemblyPortView,
  type AssemblyViewModel,
  type InterfaceKindShort,
} from './assembly';

export const TOPOLOGY_DEFAULT_PEER_CAP = 5;
export const TOPOLOGY_DEFAULT_PORT_ROWS = 6;
export const TOPOLOGY_WIDE_SPLIT_MIN_PX = 1180;
export const TOPOLOGY_DRAWER_MAX_PX = 820;
export const TOPOLOGY_VERTICAL_MAX_PX = 520;

export type AssemblyLayoutTier = 'wide-split' | 'medium-tabs' | 'drawer-tabs';
export type TopologyOrientation = 'horizontal' | 'vertical';
export type TopologyFlowSide = 'incoming' | 'outgoing' | 'self-loop' | 'unresolved';
export type TopologyConnectorCategory = 'assembly' | 'delegation';

export function resolveAssemblyLayoutTier(panelWidth: number | null): AssemblyLayoutTier {
  if (panelWidth === null || !Number.isFinite(panelWidth) || panelWidth <= 0) {
    return 'wide-split';
  }
  if (panelWidth >= TOPOLOGY_WIDE_SPLIT_MIN_PX) return 'wide-split';
  if (panelWidth > TOPOLOGY_DRAWER_MAX_PX) return 'medium-tabs';
  return 'drawer-tabs';
}

export function resolveTopologyOrientation(canvasWidth: number | null): TopologyOrientation {
  if (
    canvasWidth !== null &&
    Number.isFinite(canvasWidth) &&
    canvasWidth > 0 &&
    canvasWidth < TOPOLOGY_VERTICAL_MAX_PX
  ) {
    return 'vertical';
  }
  return 'horizontal';
}

function splitNonEmptySegments(path: string): string[] {
  return path
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0);
}

/**
 * Computes the shortest unique parent path prefix for paths that share the same
 * shortName (e.g. `/Body/LeftDoor/DoorCtrl` -> `LeftDoor`, `/Body/RightDoor/DoorCtrl` -> `RightDoor`).
 * Paths with a unique shortName map to `null`.
 */
export function computeDisambiguationPaths(paths: readonly string[]): Map<string, string | null> {
  const result = new Map<string, string | null>();
  const uniquePaths = Array.from(new Set(paths.filter((p) => Boolean(p && p.trim()))));
  const groupsByShort = new Map<string, string[]>();

  for (const fullPath of uniquePaths) {
    const shortName = shortPathName(fullPath);
    let bucket = groupsByShort.get(shortName);
    if (!bucket) {
      bucket = [];
      groupsByShort.set(shortName, bucket);
    }
    bucket.push(fullPath);
  }

  for (const group of groupsByShort.values()) {
    if (group.length <= 1) {
      for (const fullPath of group) result.set(fullPath, null);
      continue;
    }

    const parentSegmentsByPath = new Map<string, string[]>();
    let maxParentDepth = 0;
    for (const fullPath of group) {
      const segs = splitNonEmptySegments(fullPath);
      const parents = segs.length > 1 ? segs.slice(0, -1) : [];
      parentSegmentsByPath.set(fullPath, parents);
      if (parents.length > maxParentDepth) maxParentDepth = parents.length;
    }

    let resolvedDepth = maxParentDepth;
    for (let depth = 1; depth <= maxParentDepth; depth += 1) {
      const seen = new Set<string>();
      let allUnique = true;
      for (const fullPath of group) {
        const parents = parentSegmentsByPath.get(fullPath) ?? [];
        const suffix = parents.slice(Math.max(0, parents.length - depth)).join('/');
        const key = suffix || fullPath;
        if (seen.has(key)) {
          allUnique = false;
          break;
        }
        seen.add(key);
      }
      if (allUnique) {
        resolvedDepth = depth;
        break;
      }
    }

    for (const fullPath of group) {
      const parents = parentSegmentsByPath.get(fullPath) ?? [];
      const suffix = parents.slice(Math.max(0, parents.length - resolvedDepth)).join('/');
      result.set(fullPath, suffix || fullPath);
    }
  }

  return result;
}

export function formatInstanceAccessibleName(
  shortName: string,
  typeName: string,
  disambiguationPath: string | null,
): string {
  const detailParts = [typeName, disambiguationPath].filter((part): part is string =>
    Boolean(part && part.trim()),
  );
  return detailParts.length > 0 ? `${shortName} (${detailParts.join(' · ')})` : shortName;
}

export function formatDisambiguatedContext(
  contextPath: string,
  fallbackShortName: string,
  disambiguationByPath: ReadonlyMap<string, string | null> | null | undefined,
): string {
  const shortName = fallbackShortName || shortPathName(contextPath);
  const disambig = disambiguationByPath?.get(contextPath) ?? null;
  return disambig ? `${disambig}/${shortName}` : shortName;
}

export function formatDisambiguatedEndpoint(
  endpoint: PortEndpoint,
  disambiguationByPath: ReadonlyMap<string, string | null> | null | undefined,
  separator = '.',
): string {
  const ctx = formatDisambiguatedContext(
    endpoint.context,
    shortPathName(endpoint.context),
    disambiguationByPath,
  );
  const port = shortPathName(endpoint.port);
  return port ? `${ctx}${separator}${port}` : ctx;
}

export type TopologyFocusHistoryEntry = {
  composition: string;
  delegationMode: boolean;
  instancePath: string | null;
  boundaryPortKey: string | null;
  shortName: string;
};

export type ResolvedConnectorFocusTarget = {
  composition: string;
  delegationMode: boolean;
  focusInstancePath: string | null;
  focusBoundaryPortKey: string | null;
  connectorPath: string;
};

/**
 * Deterministically resolves the owning composition, Assembly/Delegation mode,
 * and 1-hop center focus (SWC instance or Delegation boundary port) for a connector.
 * Used identically by external Problems jumps (`connectorPath`-only) and Connection List clicks.
 */
export function resolveConnectorFocusTarget(
  connector: SwcConnector,
  options: {
    instances: readonly { path: string; composition?: string }[];
    boundaryPortKeys?: ReadonlySet<string>;
    preferredInstancePath?: string | null;
    preferredDelegationMode?: boolean | null;
  },
): ResolvedConnectorFocusTarget {
  const instanceSet = new Set(
    options.instances
      .filter((inst) => !inst.composition || inst.composition === connector.composition)
      .map((inst) => inst.path),
  );
  const fromKey = endpointKey(connector.from);
  const toKey = endpointKey(connector.to);
  const fromIsBoundary =
    connector.from.context === connector.composition ||
    Boolean(options.boundaryPortKeys?.has(fromKey));
  const toIsBoundary =
    connector.to.context === connector.composition || Boolean(options.boundaryPortKeys?.has(toKey));

  if (connector.delegation) {
    const boundaryKey = fromIsBoundary ? fromKey : toIsBoundary ? toKey : null;
    const internalInstPath = instanceSet.has(connector.to.context)
      ? connector.to.context
      : instanceSet.has(connector.from.context)
        ? connector.from.context
        : null;

    if (
      options.preferredDelegationMode === false &&
      options.preferredInstancePath &&
      options.preferredInstancePath === internalInstPath
    ) {
      return {
        composition: connector.composition,
        delegationMode: false,
        focusInstancePath: internalInstPath,
        focusBoundaryPortKey: null,
        connectorPath: connector.path,
      };
    }

    if (boundaryKey) {
      return {
        composition: connector.composition,
        delegationMode: true,
        focusInstancePath: internalInstPath,
        focusBoundaryPortKey: boundaryKey,
        connectorPath: connector.path,
      };
    }

    return {
      composition: connector.composition,
      delegationMode: false,
      focusInstancePath: internalInstPath ?? connector.to.context,
      focusBoundaryPortKey: null,
      connectorPath: connector.path,
    };
  }

  const preferred = options.preferredInstancePath ?? null;
  const touchesPreferred =
    Boolean(preferred) &&
    (connector.from.context === preferred || connector.to.context === preferred) &&
    instanceSet.has(preferred!);

  const focusInstancePath = touchesPreferred
    ? preferred!
    : instanceSet.has(connector.from.context)
      ? connector.from.context
      : instanceSet.has(connector.to.context)
        ? connector.to.context
        : connector.from.context;

  return {
    composition: connector.composition,
    delegationMode: false,
    focusInstancePath,
    focusBoundaryPortKey: null,
    connectorPath: connector.path,
  };
}

export type ResolvedConnectorSemanticFlow = {
  resolved: boolean;
  missingFrom: boolean;
  missingTo: boolean;
  semanticSource: PortEndpoint;
  semanticTarget: PortEndpoint;
  sourcePort: AssemblyPortView | null;
  targetPort: AssemblyPortView | null;
};

/**
 * Resolves the real semantic direction (data or call direction) of a connector,
 * strictly reusing `AssemblyConnectorView.flowDirection` and `endpointKey` from `model/assembly.ts`.
 * Never assumes `connector.from -> connector.to` blindly and never treats unresolved endpoints as directional.
 */
export function resolveConnectorSemanticFlow(
  conn: AssemblyConnectorView,
  model: AssemblyViewModel,
): ResolvedConnectorSemanticFlow {
  const fromRaw = conn.connector.from;
  const toRaw = conn.connector.to;
  const fromValid = Boolean(fromRaw?.context?.trim() && fromRaw?.port?.trim());
  const toValid = Boolean(toRaw?.context?.trim() && toRaw?.port?.trim());
  const fromPort = fromValid ? (model.portByKey.get(endpointKey(fromRaw)) ?? null) : null;
  const toPort = toValid ? (model.portByKey.get(endpointKey(toRaw)) ?? null) : null;

  if (!fromPort || !toPort) {
    return {
      resolved: false,
      missingFrom: !fromPort,
      missingTo: !toPort,
      semanticSource: fromRaw,
      semanticTarget: toRaw,
      sourcePort: fromPort,
      targetPort: toPort,
    };
  }

  let sourceIsFrom = conn.flowDirection === 'left-to-right';
  if (!conn.connector.delegation) {
    // Assembly S/R: P-Port -> R-Port; Assembly C/S: R-Port (client) -> P-Port (server).
    if (conn.interfaceKind === 'SR' && conn.fromDirection === 'R' && conn.toDirection === 'P') {
      sourceIsFrom = false;
    } else if (
      conn.interfaceKind === 'CS' &&
      conn.fromDirection === 'P' &&
      conn.toDirection === 'R'
    ) {
      sourceIsFrom = false;
    }
  }

  return {
    resolved: true,
    missingFrom: false,
    missingTo: false,
    semanticSource: sourceIsFrom ? fromRaw : toRaw,
    semanticTarget: sourceIsFrom ? toRaw : fromRaw,
    sourcePort: sourceIsFrom ? fromPort : toPort,
    targetPort: sourceIsFrom ? toPort : fromPort,
  };
}

export type TopologyConnectorItem = {
  connector: AssemblyConnectorView;
  resolved: boolean;
  missingFrom: boolean;
  missingTo: boolean;
  semanticSource: PortEndpoint;
  semanticTarget: PortEndpoint;
  focusPort: AssemblyPortView | null;
  peerPort: AssemblyPortView | null;
  focusEndpoint: PortEndpoint;
  peerEndpoint: PortEndpoint;
};

export type TopologyAggregatedEdge = {
  id: string;
  composition: string;
  focusId: string;
  peerContextPath: string;
  peerShortName: string;
  peerTypeName: string;
  peerDisambiguationPath: string | null;
  peerIsBoundary: boolean;
  flowSide: TopologyFlowSide;
  interfaceKind: InterfaceKindShort;
  category: TopologyConnectorCategory;
  semanticArrow: 'peer-to-focus' | 'focus-to-peer' | 'self-loop' | 'unresolved';
  connectors: TopologyConnectorItem[];
  count: number;
};

export type TopologyPeerGroup = {
  id: string;
  side: 'incoming' | 'outgoing';
  contextPath: string;
  shortName: string;
  typeName: string;
  typePath: string | null;
  disambiguationPath: string | null;
  accessibleName: string;
  isBoundary: boolean;
  edges: TopologyAggregatedEdge[];
  totalConnections: number;
};

export type TopologyFocusNode = {
  id: string;
  contextPath: string;
  shortName: string;
  typeName: string;
  typePath: string | null;
  disambiguationPath: string | null;
  accessibleName: string;
  isBoundary: boolean;
  boundaryPortKey: string | null;
  totalPorts: number;
  incomingCount: number;
  outgoingCount: number;
  selfLoopCount: number;
  unresolvedCount: number;
  unconnectedPorts: AssemblyPortView[];
  allPorts: AssemblyPortView[];
  connectableOriginPorts: AssemblyPortView[];
};

export type FocusedTopologyModel = {
  composition: string;
  mode: 'assembly' | 'delegation';
  focus: TopologyFocusNode;
  incomingPeers: TopologyPeerGroup[];
  outgoingPeers: TopologyPeerGroup[];
  selfLoopEdges: TopologyAggregatedEdge[];
  unresolvedEdges: TopologyAggregatedEdge[];
  edgesById: Map<string, TopologyAggregatedEdge>;
  edgeIdByConnectorPath: Map<string, string>;
  disambiguationByPath: Map<string, string | null>;
  hasAnyConnections: boolean;
};

function makeAggregationEdgeId(
  composition: string,
  focusId: string,
  peerContextPath: string,
  flowSide: TopologyFlowSide,
  interfaceKind: InterfaceKindShort,
  category: TopologyConnectorCategory,
): string {
  return `${composition}|${focusId}|${peerContextPath}|${flowSide}|${interfaceKind}|${category}`;
}

export function buildFocusedTopologyModel(
  model: AssemblyViewModel,
  options: {
    delegationMode: boolean;
    focusInstancePath: string | null;
    focusBoundaryPortKey: string | null;
  },
): FocusedTopologyModel | null {
  if (!model.available) return null;

  const composition = model.selectedComposition ?? '';
  const instanceByPath = new Map(model.instances.map((inst) => [inst.instance.path, inst]));
  const disambiguationByPath = computeDisambiguationPaths(
    model.instances.map((inst) => inst.instance.path),
  );

  let focusNode: TopologyFocusNode | null = null;
  let focusMatchFn: (ep: PortEndpoint) => boolean;

  if (options.delegationMode) {
    const boundaryPort =
      (options.focusBoundaryPortKey
        ? model.boundaryPorts.find((p) => p.key === options.focusBoundaryPortKey)
        : null) ??
      model.boundaryPorts[0] ??
      null;
    if (!boundaryPort) return null;
    const isUnconnected = boundaryPort.connectionCount === 0;
    focusNode = {
      id: `focus::${boundaryPort.key}`,
      contextPath: boundaryPort.port.endpoint.context,
      shortName: boundaryPort.portName,
      typeName: boundaryPort.interfaceName || shortPathName(composition),
      typePath: boundaryPort.port.interface || composition,
      disambiguationPath: null,
      accessibleName: formatInstanceAccessibleName(
        boundaryPort.portName,
        boundaryPort.interfaceName || shortPathName(composition),
        null,
      ),
      isBoundary: true,
      boundaryPortKey: boundaryPort.key,
      totalPorts: 1,
      incomingCount: 0,
      outgoingCount: 0,
      selfLoopCount: 0,
      unresolvedCount: 0,
      unconnectedPorts: isUnconnected ? [boundaryPort] : [],
      allPorts: [boundaryPort],
      connectableOriginPorts: [boundaryPort],
    };
    const targetKey = boundaryPort.key;
    focusMatchFn = (ep) => endpointKey(ep) === targetKey;
  } else {
    const focusInst =
      (options.focusInstancePath ? instanceByPath.get(options.focusInstancePath) : null) ??
      model.instances[0] ??
      null;
    if (!focusInst) return null;
    const disambig = disambiguationByPath.get(focusInst.instance.path) ?? null;
    const unconnectedPorts = focusInst.ports.filter((p) => p.connectionCount === 0);
    const connectableOriginPorts = focusInst.ports.filter((p) => p.isAssemblyOrigin);
    focusNode = {
      id: `focus::${focusInst.instance.path}`,
      contextPath: focusInst.instance.path,
      shortName: focusInst.shortName,
      typeName: focusInst.typeName,
      typePath: focusInst.instance.typePath,
      disambiguationPath: disambig,
      accessibleName: formatInstanceAccessibleName(
        focusInst.shortName,
        focusInst.typeName,
        disambig,
      ),
      isBoundary: false,
      boundaryPortKey: null,
      totalPorts: focusInst.ports.length,
      incomingCount: 0,
      outgoingCount: 0,
      selfLoopCount: 0,
      unresolvedCount: 0,
      unconnectedPorts,
      allPorts: focusInst.ports,
      connectableOriginPorts,
    };
    const targetPath = focusInst.instance.path;
    focusMatchFn = (ep) => ep.context === targetPath;
  }

  const focusIdentity = options.delegationMode
    ? (focusNode.boundaryPortKey ?? focusNode.contextPath)
    : focusNode.contextPath;

  const edgesById = new Map<string, TopologyAggregatedEdge>();
  const edgeIdByConnectorPath = new Map<string, string>();
  const touchedPortKeys = new Set<string>();

  for (const conn of model.connectors) {
    const touchesFrom = focusMatchFn(conn.connector.from);
    const touchesTo = focusMatchFn(conn.connector.to);
    if (!touchesFrom && !touchesTo) continue;

    const category: TopologyConnectorCategory = conn.connector.delegation
      ? 'delegation'
      : 'assembly';
    const flow = resolveConnectorSemanticFlow(conn, model);

    let flowSide: TopologyFlowSide;
    let semanticArrow: TopologyAggregatedEdge['semanticArrow'];
    let peerEndpoint: PortEndpoint;
    let focusEndpoint: PortEndpoint;
    let focusPort: AssemblyPortView | null;
    let peerPort: AssemblyPortView | null;

    if (!flow.resolved) {
      flowSide = 'unresolved';
      semanticArrow = 'unresolved';
      focusEndpoint = touchesFrom ? conn.connector.from : conn.connector.to;
      peerEndpoint = touchesFrom ? conn.connector.to : conn.connector.from;
      focusPort = model.portByKey.get(endpointKey(focusEndpoint)) ?? null;
      peerPort = model.portByKey.get(endpointKey(peerEndpoint)) ?? null;
      focusNode.unresolvedCount += 1;
    } else if (touchesFrom && touchesTo) {
      flowSide = 'self-loop';
      semanticArrow = 'self-loop';
      focusEndpoint = flow.semanticSource;
      peerEndpoint = flow.semanticTarget;
      focusPort = flow.sourcePort;
      peerPort = flow.targetPort;
      focusNode.selfLoopCount += 1;
    } else {
      const focusIsSource = focusMatchFn(flow.semanticSource);
      if (focusIsSource) {
        flowSide = 'outgoing';
        semanticArrow = 'focus-to-peer';
        focusEndpoint = flow.semanticSource;
        peerEndpoint = flow.semanticTarget;
        focusPort = flow.sourcePort;
        peerPort = flow.targetPort;
        focusNode.outgoingCount += 1;
      } else {
        flowSide = 'incoming';
        semanticArrow = 'peer-to-focus';
        focusEndpoint = flow.semanticTarget;
        peerEndpoint = flow.semanticSource;
        focusPort = flow.targetPort;
        peerPort = flow.sourcePort;
        focusNode.incomingCount += 1;
      }
    }

    if (focusPort) touchedPortKeys.add(focusPort.key);

    const peerContextPath =
      flowSide === 'self-loop'
        ? focusNode.contextPath
        : peerEndpoint.context?.trim() || '__unresolved__';
    const peerInst = instanceByPath.get(peerContextPath) ?? null;
    const peerIsBoundary =
      Boolean(composition && peerContextPath === composition) || Boolean(peerPort?.isBoundary);
    const peerShortName =
      peerContextPath === '__unresolved__'
        ? ''
        : peerInst
          ? peerInst.shortName
          : shortPathName(peerContextPath);
    const peerTypeName = peerInst
      ? peerInst.typeName
      : peerIsBoundary
        ? 'Composition'
        : shortPathName(peerPort?.port.interface ?? '');
    const peerDisambig = peerInst
      ? (disambiguationByPath.get(peerInst.instance.path) ?? null)
      : null;

    const edgeId = makeAggregationEdgeId(
      composition,
      focusIdentity,
      peerContextPath,
      flowSide,
      conn.interfaceKind,
      category,
    );

    let edge = edgesById.get(edgeId);
    if (!edge) {
      edge = {
        id: edgeId,
        composition,
        focusId: focusIdentity,
        peerContextPath,
        peerShortName,
        peerTypeName,
        peerDisambiguationPath: peerDisambig,
        peerIsBoundary,
        flowSide,
        interfaceKind: conn.interfaceKind,
        category,
        semanticArrow,
        connectors: [],
        count: 0,
      };
      edgesById.set(edgeId, edge);
    }

    edge.connectors.push({
      connector: conn,
      resolved: flow.resolved,
      missingFrom: flow.missingFrom,
      missingTo: flow.missingTo,
      semanticSource: flow.semanticSource,
      semanticTarget: flow.semanticTarget,
      focusPort,
      peerPort,
      focusEndpoint,
      peerEndpoint,
    });
    edge.count = edge.connectors.length;
    edgeIdByConnectorPath.set(conn.connector.path, edgeId);
  }

  // Reconcile unconnectedPorts in case port.connections wasn't populated in synthetic fixtures
  focusNode.unconnectedPorts = focusNode.allPorts.filter(
    (p) => p.connectionCount === 0 && !touchedPortKeys.has(p.key),
  );

  // Sort connectors inside each edge stably by connector path
  for (const edge of edgesById.values()) {
    edge.connectors.sort((a, b) =>
      a.connector.connector.path.localeCompare(b.connector.connector.path),
    );
  }

  const incomingPeerMap = new Map<string, TopologyPeerGroup>();
  const outgoingPeerMap = new Map<string, TopologyPeerGroup>();
  const selfLoopEdges: TopologyAggregatedEdge[] = [];
  const unresolvedEdges: TopologyAggregatedEdge[] = [];

  const sortedEdges = Array.from(edgesById.values()).sort((a, b) => a.id.localeCompare(b.id));

  for (const edge of sortedEdges) {
    if (edge.flowSide === 'self-loop') {
      selfLoopEdges.push(edge);
      continue;
    }
    if (edge.flowSide === 'unresolved') {
      unresolvedEdges.push(edge);
      continue;
    }

    const side = edge.flowSide;
    const peerMap = side === 'incoming' ? incomingPeerMap : outgoingPeerMap;
    let peerGroup = peerMap.get(edge.peerContextPath);
    if (!peerGroup) {
      const peerInst = instanceByPath.get(edge.peerContextPath) ?? null;
      peerGroup = {
        id: `peer::${side}::${edge.peerContextPath}`,
        side,
        contextPath: edge.peerContextPath,
        shortName: edge.peerShortName,
        typeName: edge.peerTypeName,
        typePath: peerInst?.instance.typePath ?? null,
        disambiguationPath: edge.peerDisambiguationPath,
        accessibleName: formatInstanceAccessibleName(
          edge.peerShortName,
          edge.peerTypeName,
          edge.peerDisambiguationPath,
        ),
        isBoundary: edge.peerIsBoundary,
        edges: [],
        totalConnections: 0,
      };
      peerMap.set(edge.peerContextPath, peerGroup);
    }
    peerGroup.edges.push(edge);
    peerGroup.totalConnections += edge.count;
  }

  const incomingPeers = Array.from(incomingPeerMap.values()).sort((a, b) =>
    a.contextPath.localeCompare(b.contextPath),
  );
  const outgoingPeers = Array.from(outgoingPeerMap.values()).sort((a, b) =>
    a.contextPath.localeCompare(b.contextPath),
  );

  const hasAnyConnections =
    incomingPeers.length > 0 ||
    outgoingPeers.length > 0 ||
    selfLoopEdges.length > 0 ||
    unresolvedEdges.length > 0;

  return {
    composition,
    mode: options.delegationMode ? 'delegation' : 'assembly',
    focus: focusNode,
    incomingPeers,
    outgoingPeers,
    selfLoopEdges,
    unresolvedEdges,
    edgesById,
    edgeIdByConnectorPath,
    disambiguationByPath,
    hasAnyConnections,
  };
}

export function peerMatchesSearch(peer: TopologyPeerGroup, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return false;
  if (
    peer.shortName.toLowerCase().includes(q) ||
    peer.contextPath.toLowerCase().includes(q) ||
    peer.typeName.toLowerCase().includes(q) ||
    (peer.disambiguationPath && peer.disambiguationPath.toLowerCase().includes(q))
  ) {
    return true;
  }
  return peer.edges.some((edge) =>
    edge.connectors.some((item) => {
      const c = item.connector;
      return (
        c.shortName.toLowerCase().includes(q) ||
        c.connector.path.toLowerCase().includes(q) ||
        c.fromPortName.toLowerCase().includes(q) ||
        c.toPortName.toLowerCase().includes(q) ||
        c.interfaceName.toLowerCase().includes(q)
      );
    }),
  );
}

export type VisiblePeersSlice = {
  visible: TopologyPeerGroup[];
  hiddenCount: number;
  totalCount: number;
};

/**
 * Caps a side's peers to `limit` (default 5) in stable path order,
 * while guaranteeing pinned (selected/highlighted) and search-matched peers remain visible.
 */
export function selectVisiblePeers(
  peers: readonly TopologyPeerGroup[],
  options: {
    expanded: boolean;
    limit?: number;
    pinnedPeerContexts?: ReadonlySet<string>;
    searchQuery?: string;
  },
): VisiblePeersSlice {
  const limit = options.limit ?? TOPOLOGY_DEFAULT_PEER_CAP;
  if (options.expanded || peers.length <= limit) {
    return {
      visible: [...peers],
      hiddenCount: 0,
      totalCount: peers.length,
    };
  }

  const pinned = options.pinnedPeerContexts ?? new Set<string>();
  const query = options.searchQuery?.trim() ?? '';
  const visibleIndices = new Set<number>();

  for (let i = 0; i < Math.min(limit, peers.length); i += 1) {
    visibleIndices.add(i);
  }
  for (let i = limit; i < peers.length; i += 1) {
    const peer = peers[i];
    if (pinned.has(peer.contextPath) || (query && peerMatchesSearch(peer, query))) {
      visibleIndices.add(i);
    }
  }

  const visible = peers.filter((_, idx) => visibleIndices.has(idx));
  return {
    visible,
    hiddenCount: Math.max(0, peers.length - visible.length),
    totalCount: peers.length,
  };
}

export type TopologyNavColumns = {
  /** Ordered non-empty layers: incoming-peers, incoming-edges, center, outgoing-edges, outgoing-peers. */
  columns: string[][];
};

export function moveTopologyNavFocus(
  grid: TopologyNavColumns,
  currentId: string | null,
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End',
  orientation: TopologyOrientation,
): string | null {
  const nonEmptyCols = grid.columns.filter((col) => col.length > 0);
  if (nonEmptyCols.length === 0) return null;

  const flat = nonEmptyCols.flat();
  if (!currentId || !flat.includes(currentId)) {
    return key === 'End' ? flat[flat.length - 1] : flat[0];
  }

  let colIdx = 0;
  let rowIdx = 0;
  for (let c = 0; c < nonEmptyCols.length; c += 1) {
    const r = nonEmptyCols[c].indexOf(currentId);
    if (r >= 0) {
      colIdx = c;
      rowIdx = r;
      break;
    }
  }

  if (key === 'Home') return flat[0];
  if (key === 'End') return flat[flat.length - 1];

  if (orientation === 'vertical') {
    if (key === 'ArrowDown' || key === 'ArrowRight') {
      const idx = flat.indexOf(currentId);
      return flat[Math.min(flat.length - 1, idx + 1)];
    }
    if (key === 'ArrowUp' || key === 'ArrowLeft') {
      const idx = flat.indexOf(currentId);
      return flat[Math.max(0, idx - 1)];
    }
    return currentId;
  }

  const col = nonEmptyCols[colIdx];
  if (key === 'ArrowDown') {
    return col[Math.min(col.length - 1, rowIdx + 1)];
  }
  if (key === 'ArrowUp') {
    return col[Math.max(0, rowIdx - 1)];
  }
  if (key === 'ArrowRight') {
    const nextCol = nonEmptyCols[Math.min(nonEmptyCols.length - 1, colIdx + 1)];
    return nextCol[Math.min(nextCol.length - 1, rowIdx)];
  }
  if (key === 'ArrowLeft') {
    const prevCol = nonEmptyCols[Math.max(0, colIdx - 1)];
    return prevCol[Math.min(prevCol.length - 1, rowIdx)];
  }
  return currentId;
}

export type TopologyBoxRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type TopologyWireEdgeInput = {
  edgeId: string;
  flowSide: TopologyFlowSide;
  semanticArrow: TopologyAggregatedEdge['semanticArrow'];
  category: TopologyConnectorCategory;
  selected: boolean;
  dimmed: boolean;
  peerContextPath: string;
  peerRect: TopologyBoxRect | null;
  edgeRect: TopologyBoxRect | null;
};

export type TopologyWireMoreInput = {
  id: '__more_incoming__' | '__more_outgoing__';
  side: 'incoming' | 'outgoing';
  buttonRect: TopologyBoxRect;
};

export type TopologyRenderedWire = {
  id: string;
  edgeId: string;
  kind: TopologyFlowSide | 'more';
  orientation: TopologyOrientation;
  arrowDirection: 'right' | 'left' | 'down' | 'up' | 'none';
  category: TopologyConnectorCategory;
  selected: boolean;
  dimmed: boolean;
  dashed: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  pathD: string;
  arrowD: string | null;
  sourceContext: string;
  targetContext: string;
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampRange(value: number, lo: number, hi: number): number {
  if (lo >= hi) return (lo + hi) / 2;
  return Math.max(lo, Math.min(hi, value));
}

function distributeAlongSpan(
  lo: number,
  hi: number,
  index: number,
  count: number,
  pad = 10,
): number {
  const span = hi - lo;
  const effectivePad = Math.min(pad, Math.max(2, span * 0.22));
  const start = lo + effectivePad;
  const end = hi - effectivePad;
  if (count <= 1 || end <= start) return (lo + hi) / 2;
  return start + ((end - start) * index) / (count - 1);
}

function buildOrthogonalArrow(x: number, y: number, dir: 'right' | 'left' | 'down' | 'up'): string {
  const len = 6;
  const halfW = 3.5;
  const rx = round1(x);
  const ry = round1(y);
  if (dir === 'right') {
    return `M ${round1(rx - len)} ${round1(ry - halfW)} L ${rx} ${ry} L ${round1(rx - len)} ${round1(ry + halfW)}`;
  }
  if (dir === 'left') {
    return `M ${round1(rx + len)} ${round1(ry - halfW)} L ${rx} ${ry} L ${round1(rx + len)} ${round1(ry + halfW)}`;
  }
  if (dir === 'down') {
    return `M ${round1(rx - halfW)} ${round1(ry - len)} L ${rx} ${ry} L ${round1(rx + halfW)} ${round1(ry - len)}`;
  }
  return `M ${round1(rx - halfW)} ${round1(ry + len)} L ${rx} ${ry} L ${round1(rx + halfW)} ${round1(ry + len)}`;
}

/**
 * Computes shared-coordinate orthogonal SVG wire paths anchored strictly to the real
 * bounding-box boundaries of the focus node, visible peer nodes, self-loop/unresolved groups,
 * and collapsed "more peers" triggers. Adapts automatically to horizontal (>= 520px) and
 * vertical (< 520px) orientations; never draws a directional arrow for unresolved edges.
 */
export function computeTopologyOrthogonalWires(input: {
  stageWidth: number;
  stageHeight: number;
  orientation: TopologyOrientation;
  focusContextPath: string;
  focusRect: TopologyBoxRect;
  edges: readonly TopologyWireEdgeInput[];
  moreAnchors?: readonly TopologyWireMoreInput[];
}): TopologyRenderedWire[] {
  const { stageWidth, stageHeight, orientation, focusContextPath, focusRect, edges } = input;
  if (stageWidth <= 0 || stageHeight <= 0 || focusRect.width <= 0 || focusRect.height <= 0) {
    return [];
  }

  const wires: TopologyRenderedWire[] = [];

  const incomingEdges = edges
    .filter(
      (e) =>
        e.flowSide === 'incoming' && e.peerRect && e.peerRect.width > 0 && e.peerRect.height > 0,
    )
    .sort((a, b) => {
      const ay = a.edgeRect ? a.edgeRect.top : a.peerRect!.top;
      const by = b.edgeRect ? b.edgeRect.top : b.peerRect!.top;
      return ay - by || a.edgeId.localeCompare(b.edgeId);
    });

  const outgoingEdges = edges
    .filter(
      (e) =>
        e.flowSide === 'outgoing' && e.peerRect && e.peerRect.width > 0 && e.peerRect.height > 0,
    )
    .sort((a, b) => {
      const ay = a.edgeRect ? a.edgeRect.top : a.peerRect!.top;
      const by = b.edgeRect ? b.edgeRect.top : b.peerRect!.top;
      return ay - by || a.edgeId.localeCompare(b.edgeId);
    });

  const selfLoopEdges = edges
    .filter((e) => e.flowSide === 'self-loop')
    .sort((a, b) => a.edgeId.localeCompare(b.edgeId));

  const unresolvedEdges = edges
    .filter((e) => e.flowSide === 'unresolved')
    .sort((a, b) => a.edgeId.localeCompare(b.edgeId));

  const buildPeerIndexMap = (list: readonly TopologyWireEdgeInput[]) => {
    const groups = new Map<string, TopologyWireEdgeInput[]>();
    for (const item of list) {
      let arr = groups.get(item.peerContextPath);
      if (!arr) {
        arr = [];
        groups.set(item.peerContextPath, arr);
      }
      arr.push(item);
    }
    return groups;
  };

  const incomingByPeer = buildPeerIndexMap(incomingEdges);
  const outgoingByPeer = buildPeerIndexMap(outgoingEdges);

  // 1. Incoming edges: Peer -> Focus
  incomingEdges.forEach((edge, idx) => {
    const peerRect = edge.peerRect!;
    const peerGroup = incomingByPeer.get(edge.peerContextPath) ?? [edge];
    const peerEdgeIdx = peerGroup.indexOf(edge);
    const peerEdgeCount = peerGroup.length;
    const edgeRect = edge.edgeRect;

    if (orientation === 'horizontal') {
      const x1 = round1(peerRect.right);
      const edgeY = edgeRect
        ? (edgeRect.top + edgeRect.bottom) / 2
        : (peerRect.top + peerRect.bottom) / 2;
      const y1 = round1(
        peerEdgeCount > 1
          ? distributeAlongSpan(peerRect.top, peerRect.bottom, peerEdgeIdx, peerEdgeCount, 8)
          : clampRange(edgeY, peerRect.top + 8, peerRect.bottom - 8),
      );
      const x2 = round1(focusRect.left);
      const y2 = round1(
        incomingEdges.length === 1
          ? clampRange(edgeY, focusRect.top + 10, focusRect.bottom - 10)
          : distributeAlongSpan(focusRect.top, focusRect.bottom, idx, incomingEdges.length, 10),
      );

      const edgeBetween = Boolean(
        edgeRect && edgeRect.left >= peerRect.right - 2 && edgeRect.right <= focusRect.left + 2,
      );
      const laneStart = edgeBetween && edgeRect ? edgeRect.right + 4 : x1 + 6;
      const laneEnd = Math.max(laneStart, x2 - 8);
      const bendX = round1(
        incomingEdges.length > 1 && laneEnd > laneStart
          ? laneStart + ((laneEnd - laneStart) * idx) / (incomingEdges.length - 1)
          : (laneStart + laneEnd) / 2,
      );

      let pathD: string;
      if (edgeBetween && edgeRect && Math.abs(y1 - edgeY) > 1.5) {
        const preX = round1(Math.min(edgeRect.left - 2, (x1 + edgeRect.left) / 2));
        pathD = `M ${x1} ${y1} H ${preX} V ${round1(edgeY)} H ${bendX} V ${y2} H ${x2}`;
      } else {
        pathD = `M ${x1} ${y1} H ${bendX} V ${y2} H ${x2}`;
      }

      wires.push({
        id: `wire::${edge.edgeId}`,
        edgeId: edge.edgeId,
        kind: 'incoming',
        orientation,
        arrowDirection: 'right',
        category: edge.category,
        selected: edge.selected,
        dimmed: edge.dimmed,
        dashed: false,
        x1,
        y1,
        x2,
        y2,
        pathD,
        arrowD: buildOrthogonalArrow(x2, y2, 'right'),
        sourceContext: edge.peerContextPath,
        targetContext: focusContextPath,
      });
    } else {
      // Vertical stack (< 520px): Incoming Peer (above) -> Focus (middle), downward arrow
      const x2 = round1(
        distributeAlongSpan(focusRect.left, focusRect.right, idx, incomingEdges.length, 18),
      );
      const x1 = round1(
        peerEdgeCount > 1
          ? distributeAlongSpan(peerRect.left, peerRect.right, peerEdgeIdx, peerEdgeCount, 12)
          : clampRange(x2, peerRect.left + 12, peerRect.right - 12),
      );
      const y1 = round1(peerRect.bottom);
      const y2 = round1(focusRect.top);
      const gapY = y2 - y1;

      let pathD: string;
      if (gapY <= 28) {
        const midY = round1(y1 + Math.max(2, gapY / 2));
        pathD = `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`;
      } else {
        const dropY = round1(y1 + Math.min(6, Math.max(3, gapY * 0.12)));
        const approachY = round1(
          Math.max(dropY + 2, y2 - 8 - (incomingEdges.length - 1 - idx) * 2.5),
        );
        const corridorBase = edgeRect
          ? Math.min(stageWidth - 4, edgeRect.right + 3)
          : Math.min(stageWidth - 4, peerRect.right + 6);
        const laneX = round1(clampRange(corridorBase - idx * 2, peerRect.left + 8, stageWidth - 3));
        pathD = `M ${x1} ${y1} V ${dropY} H ${laneX} V ${approachY} H ${x2} V ${y2}`;
      }

      wires.push({
        id: `wire::${edge.edgeId}`,
        edgeId: edge.edgeId,
        kind: 'incoming',
        orientation,
        arrowDirection: 'down',
        category: edge.category,
        selected: edge.selected,
        dimmed: edge.dimmed,
        dashed: false,
        x1,
        y1,
        x2,
        y2,
        pathD,
        arrowD: buildOrthogonalArrow(x2, y2, 'down'),
        sourceContext: edge.peerContextPath,
        targetContext: focusContextPath,
      });
    }
  });

  // 2. Outgoing edges: Focus -> Peer
  outgoingEdges.forEach((edge, idx) => {
    const peerRect = edge.peerRect!;
    const peerGroup = outgoingByPeer.get(edge.peerContextPath) ?? [edge];
    const peerEdgeIdx = peerGroup.indexOf(edge);
    const peerEdgeCount = peerGroup.length;
    const edgeRect = edge.edgeRect;

    if (orientation === 'horizontal') {
      const x1 = round1(focusRect.right);
      const edgeY = edgeRect
        ? (edgeRect.top + edgeRect.bottom) / 2
        : (peerRect.top + peerRect.bottom) / 2;
      const y1 = round1(
        outgoingEdges.length === 1
          ? clampRange(edgeY, focusRect.top + 10, focusRect.bottom - 10)
          : distributeAlongSpan(focusRect.top, focusRect.bottom, idx, outgoingEdges.length, 10),
      );
      const x2 = round1(peerRect.left);
      const y2 = round1(
        peerEdgeCount > 1
          ? distributeAlongSpan(peerRect.top, peerRect.bottom, peerEdgeIdx, peerEdgeCount, 8)
          : clampRange(edgeY, peerRect.top + 8, peerRect.bottom - 8),
      );

      const edgeBetween = Boolean(
        edgeRect && edgeRect.left >= focusRect.right - 2 && edgeRect.right <= peerRect.left + 2,
      );
      const laneStart = x1 + 6;
      const laneEnd = Math.max(laneStart, edgeBetween && edgeRect ? edgeRect.left - 4 : x2 - 8);
      const bendX = round1(
        outgoingEdges.length > 1 && laneEnd > laneStart
          ? laneStart + ((laneEnd - laneStart) * idx) / (outgoingEdges.length - 1)
          : (laneStart + laneEnd) / 2,
      );

      let pathD: string;
      if (edgeBetween && edgeRect && Math.abs(y2 - edgeY) > 1.5) {
        const postX = round1(Math.max(edgeRect.right + 2, (edgeRect.right + x2) / 2));
        pathD = `M ${x1} ${y1} H ${bendX} V ${round1(edgeY)} H ${postX} V ${y2} H ${x2}`;
      } else {
        pathD = `M ${x1} ${y1} H ${bendX} V ${y2} H ${x2}`;
      }

      wires.push({
        id: `wire::${edge.edgeId}`,
        edgeId: edge.edgeId,
        kind: 'outgoing',
        orientation,
        arrowDirection: 'right',
        category: edge.category,
        selected: edge.selected,
        dimmed: edge.dimmed,
        dashed: false,
        x1,
        y1,
        x2,
        y2,
        pathD,
        arrowD: buildOrthogonalArrow(x2, y2, 'right'),
        sourceContext: focusContextPath,
        targetContext: edge.peerContextPath,
      });
    } else {
      // Vertical stack (< 520px): Focus (middle) -> Outgoing Peer (below), downward arrow
      const x1 = round1(
        distributeAlongSpan(focusRect.left, focusRect.right, idx, outgoingEdges.length, 18),
      );
      const y1 = round1(focusRect.bottom);
      const x2 = round1(
        peerEdgeCount > 1
          ? distributeAlongSpan(peerRect.left, peerRect.right, peerEdgeIdx, peerEdgeCount, 12)
          : clampRange(x1, peerRect.left + 12, peerRect.right - 12),
      );
      const y2 = round1(peerRect.top);
      const gapY = y2 - y1;

      let pathD: string;
      if (gapY <= 28) {
        const midY = round1(y1 + Math.max(2, gapY / 2));
        pathD = `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`;
      } else {
        const dropY = round1(y1 + 6 + idx * 2.5);
        const approachY = round1(Math.max(dropY + 2, y2 - 6));
        const corridorBase = edgeRect
          ? Math.min(stageWidth - 4, edgeRect.right + 3)
          : Math.min(stageWidth - 4, peerRect.right + 6);
        const laneX = round1(clampRange(corridorBase - idx * 2, peerRect.left + 8, stageWidth - 3));
        pathD = `M ${x1} ${y1} V ${dropY} H ${laneX} V ${approachY} H ${x2} V ${y2}`;
      }

      wires.push({
        id: `wire::${edge.edgeId}`,
        edgeId: edge.edgeId,
        kind: 'outgoing',
        orientation,
        arrowDirection: 'down',
        category: edge.category,
        selected: edge.selected,
        dimmed: edge.dimmed,
        dashed: false,
        x1,
        y1,
        x2,
        y2,
        pathD,
        arrowD: buildOrthogonalArrow(x2, y2, 'down'),
        sourceContext: focusContextPath,
        targetContext: edge.peerContextPath,
      });
    }
  });

  // 3. Self-loop edges: Focus bottom -> Self-loop badge -> Focus bottom (upward return arrow)
  selfLoopEdges.forEach((edge, idx) => {
    const spread = Math.min(28, focusRect.width * 0.18);
    const centerX = (focusRect.left + focusRect.right) / 2;
    const x1 = round1(clampRange(centerX - spread - idx * 4, focusRect.left + 10, centerX - 6));
    const x2 = round1(clampRange(centerX + spread + idx * 4, centerX + 6, focusRect.right - 10));
    const y1 = round1(focusRect.bottom);
    const y2 = round1(focusRect.bottom);
    const loopY = round1(
      edge.edgeRect && edge.edgeRect.top > focusRect.bottom
        ? edge.edgeRect.top
        : focusRect.bottom + 14 + idx * 4,
    );
    const pathD = `M ${x1} ${y1} V ${loopY} H ${x2} V ${y2}`;
    wires.push({
      id: `wire::${edge.edgeId}`,
      edgeId: edge.edgeId,
      kind: 'self-loop',
      orientation,
      arrowDirection: 'up',
      category: edge.category,
      selected: edge.selected,
      dimmed: edge.dimmed,
      dashed: false,
      x1,
      y1,
      x2,
      y2,
      pathD,
      arrowD: buildOrthogonalArrow(x2, y2, 'up'),
      sourceContext: focusContextPath,
      targetContext: focusContextPath,
    });
  });

  // 4. Unresolved edges: dashed orthogonal wire, STRICTLY NO directional arrow
  unresolvedEdges.forEach((edge, idx) => {
    const x1 = round1(
      distributeAlongSpan(focusRect.left, focusRect.right, idx, unresolvedEdges.length, 20),
    );
    const y1 = round1(focusRect.bottom);
    const x2 = round1(edge.edgeRect ? (edge.edgeRect.left + edge.edgeRect.right) / 2 : x1);
    const y2 = round1(edge.edgeRect ? edge.edgeRect.top : focusRect.bottom + 16);
    const midY = round1((y1 + y2) / 2);
    const pathD = `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`;
    wires.push({
      id: `wire::${edge.edgeId}`,
      edgeId: edge.edgeId,
      kind: 'unresolved',
      orientation,
      arrowDirection: 'none',
      category: edge.category,
      selected: edge.selected,
      dimmed: edge.dimmed,
      dashed: true,
      x1,
      y1,
      x2,
      y2,
      pathD,
      arrowD: null,
      sourceContext: focusContextPath,
      targetContext: edge.peerContextPath,
    });
  });

  // 5. Collapsed "more peers" anchor stubs (dashed, non-directional)
  for (const anchor of input.moreAnchors ?? []) {
    const rect = anchor.buttonRect;
    if (rect.width <= 0 || rect.height <= 0) continue;
    let x1: number;
    let y1: number;
    let x2: number;
    let y2: number;
    let pathD: string;
    if (orientation === 'horizontal') {
      if (anchor.side === 'incoming') {
        x1 = round1(rect.right);
        y1 = round1((rect.top + rect.bottom) / 2);
        x2 = round1(focusRect.left);
        y2 = round1(focusRect.bottom - Math.min(8, focusRect.height * 0.16));
      } else {
        x1 = round1(focusRect.right);
        y1 = round1(focusRect.bottom - Math.min(8, focusRect.height * 0.16));
        x2 = round1(rect.left);
        y2 = round1((rect.top + rect.bottom) / 2);
      }
      const bendX = round1((x1 + x2) / 2);
      pathD = `M ${x1} ${y1} H ${bendX} V ${y2} H ${x2}`;
    } else {
      if (anchor.side === 'incoming') {
        x1 = round1((rect.left + rect.right) / 2);
        y1 = round1(rect.bottom);
        x2 = round1((focusRect.left + focusRect.right) / 2);
        y2 = round1(focusRect.top);
      } else {
        x1 = round1((focusRect.left + focusRect.right) / 2);
        y1 = round1(focusRect.bottom);
        x2 = round1((rect.left + rect.right) / 2);
        y2 = round1(rect.top);
      }
      const midY = round1((y1 + y2) / 2);
      pathD = `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`;
    }
    wires.push({
      id: `wire::${anchor.id}`,
      edgeId: anchor.id,
      kind: 'more',
      orientation,
      arrowDirection: 'none',
      category: 'assembly',
      selected: false,
      dimmed: true,
      dashed: true,
      x1,
      y1,
      x2,
      y2,
      pathD,
      arrowD: null,
      sourceContext: anchor.side === 'incoming' ? anchor.id : focusContextPath,
      targetContext: anchor.side === 'incoming' ? focusContextPath : anchor.id,
    });
  }

  return wires;
}
