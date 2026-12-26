import type {
  AssemblyCandidate,
  AssemblyProjection,
  AssemblyTask,
  CompatibleTaskOption,
  ConnectionQuery,
  EventBindingMode,
  InstanceEvent,
  PlanDiagnostic,
  PortEndpoint,
  PortInterface,
  ProjectProjection,
  SwcConnector,
  SwcInstance,
  SwcPort,
  SwcType,
} from '../../../ipc/types';

export function shortPathName(path: string | null | undefined): string {
  if (!path) return '';
  const trimmed = path.trim();
  if (!trimmed) return '';
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export function parentPathOf(path: string | null | undefined): string {
  if (!path) return '';
  const idx = path.lastIndexOf('/');
  return idx > 0 ? path.slice(0, idx) : '';
}

export function endpointKey(ep: PortEndpoint): string {
  return `${ep.context}::${ep.port}`;
}

export function sameEndpoint(a: PortEndpoint, b: PortEndpoint): boolean {
  return a.context === b.context && a.port === b.port;
}

export function formatPeriodSeconds(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return raw;
  const ms = parsed * 1000;
  const msStr = Number.isInteger(ms) ? String(ms) : Number(ms.toFixed(3)).toString();
  return `${msStr} ms (${raw} s)`;
}

export function sanitizeShortName(raw: string, fallback = 'Item'): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, '');
  if (!cleaned) return fallback;
  return /^[A-Za-z]/.test(cleaned) ? cleaned : `${fallback}_${cleaned}`;
}

export function suggestUniqueShortName(
  stem: string,
  existingNames: ReadonlySet<string>,
  fallback = 'Item',
): string {
  const base = sanitizeShortName(stem, fallback);
  if (!existingNames.has(base)) return base;
  for (let i = 2; i < 10000; i += 1) {
    const next = `${base}_${i}`;
    if (!existingNames.has(next)) return next;
  }
  return `${base}_${Date.now()}`;
}

export type InterfaceKindShort = 'SR' | 'CS' | 'UNKNOWN';

export type AssemblyPortView = {
  port: SwcPort;
  key: string;
  isBoundary: boolean;
  contextName: string;
  portName: string;
  interfaceInfo: PortInterface | null;
  interfaceName: string;
  interfaceKind: InterfaceKindShort;
  hasQueuedMember: boolean;
  queueLengthSummary: string | null;
  connectionCount: number;
  objectId: string | null;
  interfaceObjectId: string | null;
  isAssemblyOrigin: boolean;
  isDelegationOrigin: boolean;
};

export type AssemblyInstanceGroup = {
  instance: SwcInstance;
  shortName: string;
  typeName: string;
  typeInfo: SwcType | null;
  sharedInstanceCount: number;
  objectId: string | null;
  typeObjectId: string | null;
  ports: AssemblyPortView[];
  eventCount: number;
  boundEventCount: number;
};

export type AssemblyConnectorView = {
  connector: SwcConnector;
  shortName: string;
  kind: 'assembly-sr' | 'assembly-cs' | 'delegation';
  interfaceKind: InterfaceKindShort;
  interfaceName: string;
  fromContextName: string;
  fromPortName: string;
  fromDirection: 'P' | 'R' | null;
  toContextName: string;
  toPortName: string;
  toDirection: 'P' | 'R' | null;
  /** Semantic data/call direction across Left -> Right visual axis. */
  flowDirection: 'left-to-right' | 'right-to-left';
  objectId: string | null;
};

export type TaskScheduleGroup = {
  task: AssemblyTask;
  shortName: string;
  objectId: string | null;
  boundEvents: InstanceEvent[];
};

export type AssemblyViewModel = {
  available: boolean;
  revision: string;
  readOnlyReason: AssemblyProjection['readOnlyReason'];
  compositions: string[];
  selectedComposition: string | null;
  instances: AssemblyInstanceGroup[];
  boundaryPorts: AssemblyPortView[];
  internalPorts: AssemblyPortView[];
  portByKey: Map<string, AssemblyPortView>;
  connectors: AssemblyConnectorView[];
  connectorByPath: Map<string, AssemblyConnectorView>;
  applicationTypes: SwcType[];
  interfaces: PortInterface[];
  tasks: TaskScheduleGroup[];
  ownerTask: TaskScheduleGroup | null;
  unboundEvents: InstanceEvent[];
  directlyInvokedEvents: InstanceEvent[];
  unknownEvents: InstanceEvent[];
  allEvents: InstanceEvent[];
  timingSources: string[];
  generationDiagnostics: PlanDiagnostic[];
  objectIdByPath: Map<string, string>;
  stats: {
    instanceCount: number;
    connectorCount: number;
    pendingCount: number;
    unboundEventCount: number;
    directlyInvokedEventCount: number;
    unknownEventCount: number;
    boundaryPortCount: number;
  };
};

export function resolveEventBindingMode(
  ev: Pick<InstanceEvent, 'state' | 'kind' | 'mapping'> & {
    bindingMode?: EventBindingMode;
  },
): EventBindingMode {
  if (ev.bindingMode) return ev.bindingMode;
  if (ev.state === 'unknown') return 'needsConfirmation';
  if (ev.state === 'unbound' && ev.kind === 'OPERATION-INVOKED-EVENT' && Boolean(ev.mapping)) {
    return 'directlyInvoked';
  }
  return 'mustBind';
}

export function resolveCompatibleTasks(
  ev:
    | (Pick<InstanceEvent, 'state' | 'kind' | 'mapping'> & {
        bindingMode?: EventBindingMode;
        compatibleTasks?: readonly string[];
        compatibleTaskOptions?: readonly CompatibleTaskOption[];
        canCreateCompatibleTask?: boolean;
      })
    | null,
  tasks: readonly TaskScheduleGroup[],
): TaskScheduleGroup[] {
  if (!ev) return [];
  if (Array.isArray(ev.compatibleTaskOptions)) {
    const allowed = new Set(ev.compatibleTaskOptions.map((opt) => opt.task));
    return tasks.filter((tk) => allowed.has(tk.task.path));
  }
  if (Array.isArray(ev.compatibleTasks)) {
    const allowed = new Set(ev.compatibleTasks);
    return tasks.filter((tk) => allowed.has(tk.task.path));
  }
  const mode = resolveEventBindingMode(ev);
  if (mode === 'needsConfirmation') return [];
  if (ev.kind === 'OPERATION-INVOKED-EVENT') {
    if (mode === 'directlyInvoked' && ev.canCreateCompatibleTask === false) return [];
    return tasks.filter((tk) => !tk.task.isOwner && tk.task.reservedPositions.length === 0);
  }
  return [...tasks];
}

export function resolveCompatibleOsEvents(
  ev:
    | (Pick<InstanceEvent, 'state' | 'kind' | 'mapping'> & {
        compatibleTaskOptions?: readonly CompatibleTaskOption[];
      })
    | null,
  taskGroup: TaskScheduleGroup | null,
): string[] {
  if (!taskGroup || !taskGroup.task.extended) return [];
  if (ev && Array.isArray(ev.compatibleTaskOptions)) {
    const opt = ev.compatibleTaskOptions.find((item) => item.task === taskGroup.task.path);
    return opt ? [...opt.osEvents] : [];
  }
  return [...taskGroup.task.osEvents];
}

export function resolveCompatibleTimingSources(
  ev:
    | (Pick<InstanceEvent, 'state' | 'kind' | 'mapping'> & {
        compatibleTaskOptions?: readonly CompatibleTaskOption[];
      })
    | null,
  taskGroup: TaskScheduleGroup | null,
  selectedOsEvent: string,
  allTimingSources: readonly string[],
): string[] {
  if (!ev || ev.kind !== 'TIMING-EVENT' || !taskGroup) return [];
  if (Array.isArray(ev.compatibleTaskOptions)) {
    const opt = ev.compatibleTaskOptions.find((item) => item.task === taskGroup.task.path);
    if (!opt) return [];
    const seen = new Set<string>();
    const sources: string[] = [];
    for (const trig of opt.timingSources) {
      const matchesBit = taskGroup.task.extended
        ? Boolean(selectedOsEvent) && trig.osEvent === selectedOsEvent
        : trig.osEvent === null;
      if (matchesBit && !seen.has(trig.source)) {
        seen.add(trig.source);
        sources.push(trig.source);
      }
    }
    return sources;
  }
  return [...allTimingSources];
}

export function eventCanCreateCompatibleTask(
  ev:
    | (Pick<InstanceEvent, 'state' | 'kind' | 'mapping'> & {
        bindingMode?: EventBindingMode;
        canCreateCompatibleTask?: boolean;
      })
    | null,
): boolean {
  if (!ev) return false;
  if (typeof ev.canCreateCompatibleTask === 'boolean') return ev.canCreateCompatibleTask;
  const mode = resolveEventBindingMode(ev);
  if (mode === 'needsConfirmation') return false;
  if (mode === 'directlyInvoked') return false;
  return true;
}

export function eventCanConfigureInOs(
  ev:
    | (Pick<InstanceEvent, 'state' | 'kind' | 'mapping'> & {
        bindingMode?: EventBindingMode;
        canCreateCompatibleTask?: boolean;
        canConfigureInOs?: boolean;
      })
    | null,
): boolean {
  if (!ev) return false;
  if (typeof ev.canConfigureInOs === 'boolean') return ev.canConfigureInOs;
  const mode = resolveEventBindingMode(ev);
  if (mode === 'mustBind') return true;
  if (mode === 'directlyInvoked') return ev.canCreateCompatibleTask === true;
  return false;
}

export function eventIsBindable(
  ev: Pick<InstanceEvent, 'state' | 'kind' | 'mapping'> & {
    bindingMode?: EventBindingMode;
    compatibleTasks?: readonly string[];
    compatibleTaskOptions?: readonly CompatibleTaskOption[];
    canCreateCompatibleTask?: boolean;
    canConfigureInOs?: boolean;
  },
  tasks: readonly TaskScheduleGroup[],
): boolean {
  const mode = resolveEventBindingMode(ev);
  if (mode === 'needsConfirmation') return false;
  if (mode === 'mustBind') return true;
  return resolveCompatibleTasks(ev, tasks).length > 0 || eventCanCreateCompatibleTask(ev);
}

function classifyInterfaceKind(kind: string | null | undefined): InterfaceKindShort {
  if (kind === 'SENDER-RECEIVER-INTERFACE') return 'SR';
  if (kind === 'CLIENT-SERVER-INTERFACE') return 'CS';
  return 'UNKNOWN';
}

export function buildAssemblyViewModel(
  assembly: AssemblyProjection | null,
  projection: ProjectProjection | null,
  requestedComposition: string | null,
): AssemblyViewModel {
  const objectIdByPath = new Map<string, string>();
  if (projection) {
    for (const obj of projection.objects) {
      if (obj.path && !objectIdByPath.has(obj.path)) {
        objectIdByPath.set(obj.path, obj.objectId);
      }
    }
  }

  if (!assembly) {
    return {
      available: false,
      revision: '',
      readOnlyReason: null,
      compositions: [],
      selectedComposition: null,
      instances: [],
      boundaryPorts: [],
      internalPorts: [],
      portByKey: new Map(),
      connectors: [],
      connectorByPath: new Map(),
      applicationTypes: [],
      interfaces: [],
      tasks: [],
      ownerTask: null,
      unboundEvents: [],
      directlyInvokedEvents: [],
      unknownEvents: [],
      allEvents: [],
      timingSources: [],
      generationDiagnostics: [],
      objectIdByPath,
      stats: {
        instanceCount: 0,
        connectorCount: 0,
        pendingCount: 0,
        unboundEventCount: 0,
        directlyInvokedEventCount: 0,
        unknownEventCount: 0,
        boundaryPortCount: 0,
      },
    };
  }

  const compositions = [...assembly.compositions].sort((a, b) => a.localeCompare(b));
  const selectedComposition =
    requestedComposition && compositions.includes(requestedComposition)
      ? requestedComposition
      : (compositions.find((comp) => assembly.instances.some((i) => i.composition === comp)) ??
        compositions[0] ??
        null);

  const interfaceByPath = new Map<string, PortInterface>();
  for (const iface of assembly.interfaces) {
    interfaceByPath.set(iface.path, iface);
  }

  const typeByPath = new Map<string, SwcType>();
  for (const ty of assembly.types) {
    typeByPath.set(ty.path, ty);
  }

  const portByKey = new Map<string, AssemblyPortView>();
  const boundaryPorts: AssemblyPortView[] = [];
  const internalPorts: AssemblyPortView[] = [];

  for (const port of assembly.ports) {
    if (selectedComposition && port.composition !== selectedComposition) continue;
    const isBoundary = port.endpoint.context === port.composition;
    const interfaceInfo = interfaceByPath.get(port.interface) ?? null;
    const interfaceKind = classifyInterfaceKind(interfaceInfo?.kind);
    const hasQueuedMember = Boolean(interfaceInfo?.members.some((m) => m.queued));
    const queueLengths = port.specs
      .map((s) => s.queueLength)
      .filter((n): n is number => typeof n === 'number' && n > 0);
    const queueLengthSummary =
      interfaceKind === 'SR'
        ? hasQueuedMember
          ? queueLengths.length > 0
            ? `Q=${queueLengths.join('/')}`
            : 'Queued'
          : 'Non-queued'
        : null;
    const isAssemblyOrigin =
      !isBoundary &&
      ((interfaceKind === 'SR' && port.direction === 'P') ||
        (interfaceKind === 'CS' && port.direction === 'R'));
    const view: AssemblyPortView = {
      port,
      key: endpointKey(port.endpoint),
      isBoundary,
      contextName: shortPathName(port.endpoint.context),
      portName: shortPathName(port.endpoint.port),
      interfaceInfo,
      interfaceName: shortPathName(port.interface),
      interfaceKind,
      hasQueuedMember,
      queueLengthSummary,
      connectionCount: port.connections.length,
      objectId: objectIdByPath.get(port.endpoint.port) ?? null,
      interfaceObjectId: objectIdByPath.get(port.interface) ?? null,
      isAssemblyOrigin,
      isDelegationOrigin: isBoundary,
    };
    portByKey.set(view.key, view);
    if (isBoundary) boundaryPorts.push(view);
    else internalPorts.push(view);
  }

  boundaryPorts.sort((a, b) => a.port.endpoint.port.localeCompare(b.port.endpoint.port));
  internalPorts.sort(
    (a, b) =>
      a.port.endpoint.context.localeCompare(b.port.endpoint.context) ||
      a.port.endpoint.port.localeCompare(b.port.endpoint.port),
  );

  const eventCountByInstance = new Map<string, { total: number; bound: number }>();
  for (const ev of assembly.events) {
    const entry = eventCountByInstance.get(ev.instance) ?? { total: 0, bound: 0 };
    entry.total += 1;
    if (ev.state === 'bound') entry.bound += 1;
    eventCountByInstance.set(ev.instance, entry);
  }

  const instances: AssemblyInstanceGroup[] = assembly.instances
    .filter((inst) => !selectedComposition || inst.composition === selectedComposition)
    .map((inst) => {
      const typeInfo = typeByPath.get(inst.typePath) ?? null;
      const ports = internalPorts.filter((p) => p.port.endpoint.context === inst.path);
      const evStats = eventCountByInstance.get(inst.path) ?? { total: 0, bound: 0 };
      return {
        instance: inst,
        shortName: shortPathName(inst.path),
        typeName: shortPathName(inst.typePath),
        typeInfo,
        sharedInstanceCount: typeInfo?.instances.length ?? 1,
        objectId: objectIdByPath.get(inst.path) ?? null,
        typeObjectId: objectIdByPath.get(inst.typePath) ?? null,
        ports,
        eventCount: evStats.total,
        boundEventCount: evStats.bound,
      };
    })
    .sort((a, b) => a.instance.path.localeCompare(b.instance.path));

  const connectorByPath = new Map<string, AssemblyConnectorView>();
  const connectors: AssemblyConnectorView[] = assembly.connectors
    .filter((conn) => !selectedComposition || conn.composition === selectedComposition)
    .map((conn) => {
      const fromPort = portByKey.get(endpointKey(conn.from)) ?? null;
      const toPort = portByKey.get(endpointKey(conn.to)) ?? null;
      const interfaceKind = classifyInterfaceKind(
        conn.interfaceKind ?? fromPort?.interfaceInfo?.kind ?? toPort?.interfaceInfo?.kind,
      );
      const kind: AssemblyConnectorView['kind'] = conn.delegation
        ? 'delegation'
        : interfaceKind === 'CS'
          ? 'assembly-cs'
          : 'assembly-sr';
      const fromDir = (fromPort?.port.direction as 'P' | 'R' | undefined) ?? null;
      const toDir = (toPort?.port.direction as 'P' | 'R' | undefined) ?? null;
      let flowDirection: 'left-to-right' | 'right-to-left' = 'left-to-right';
      if (conn.delegation) {
        if (interfaceKind === 'SR' && fromDir === 'P') {
          flowDirection = 'right-to-left';
        } else if (interfaceKind === 'CS' && fromDir === 'R') {
          flowDirection = 'right-to-left';
        }
      }
      const view: AssemblyConnectorView = {
        connector: conn,
        shortName: shortPathName(conn.path),
        kind,
        interfaceKind,
        interfaceName: shortPathName(conn.interface ?? fromPort?.port.interface ?? ''),
        fromContextName: shortPathName(conn.from.context),
        fromPortName: shortPathName(conn.from.port),
        fromDirection: fromDir,
        toContextName: shortPathName(conn.to.context),
        toPortName: shortPathName(conn.to.port),
        toDirection: toDir,
        flowDirection,
        objectId: objectIdByPath.get(conn.path) ?? null,
      };
      connectorByPath.set(conn.path, view);
      return view;
    })
    .sort((a, b) => a.connector.path.localeCompare(b.connector.path));

  const boundByTask = new Map<string, InstanceEvent[]>();
  const unboundEvents: InstanceEvent[] = [];
  const directlyInvokedEvents: InstanceEvent[] = [];
  const unknownEvents: InstanceEvent[] = [];

  for (const ev of assembly.events) {
    if (ev.state === 'bound' && ev.task) {
      let list = boundByTask.get(ev.task);
      if (!list) boundByTask.set(ev.task, (list = []));
      list.push(ev);
    } else {
      const mode = resolveEventBindingMode(ev);
      if (mode === 'directlyInvoked') {
        directlyInvokedEvents.push(ev);
      } else if (mode === 'mustBind' && ev.state === 'unbound') {
        unboundEvents.push(ev);
      } else {
        unknownEvents.push(ev);
      }
    }
  }

  for (const list of boundByTask.values()) {
    list.sort(
      (a, b) =>
        (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
        a.instance.localeCompare(b.instance) ||
        a.event.localeCompare(b.event),
    );
  }

  const tasks: TaskScheduleGroup[] = [...assembly.tasks]
    .map((task) => ({
      task,
      shortName: shortPathName(task.path),
      objectId: objectIdByPath.get(task.path) ?? null,
      boundEvents: boundByTask.get(task.path) ?? [],
    }))
    .sort((a, b) => a.task.path.localeCompare(b.task.path));

  const ownerTask =
    tasks.find((tk) => tk.task.isOwner) ??
    tasks.find((tk) => tk.task.reservedPositions.length > 0) ??
    (tasks.length === 1 ? tasks[0] : null);

  const unconnectedPorts = internalPorts.filter((p) => p.connectionCount === 0).length;
  // Directly invoked callbacks are executed synchronously by generated Rte.c and are never pending.
  const pendingCount =
    unconnectedPorts +
    unboundEvents.length +
    unknownEvents.length +
    assembly.generationDiagnostics.length;

  return {
    available: true,
    revision: assembly.revision,
    readOnlyReason: assembly.readOnlyReason,
    compositions,
    selectedComposition,
    instances,
    boundaryPorts,
    internalPorts,
    portByKey,
    connectors,
    connectorByPath,
    applicationTypes: assembly.types
      .filter((t) => t.kind === 'APPLICATION-SW-COMPONENT-TYPE')
      .sort((a, b) => a.path.localeCompare(b.path)),
    interfaces: [...assembly.interfaces].sort((a, b) => a.path.localeCompare(b.path)),
    tasks,
    ownerTask,
    unboundEvents,
    directlyInvokedEvents,
    unknownEvents,
    allEvents: assembly.events,
    timingSources: [...assembly.timingSources].sort((a, b) => a.localeCompare(b)),
    generationDiagnostics: assembly.generationDiagnostics,
    objectIdByPath,
    stats: {
      instanceCount: instances.length,
      connectorCount: connectors.length,
      pendingCount,
      unboundEventCount: unboundEvents.length,
      directlyInvokedEventCount: directlyInvokedEvents.length,
      unknownEventCount: unknownEvents.length,
      boundaryPortCount: boundaryPorts.length,
    },
  };
}

/**
 * Checks whether a blocked candidate represents an occupancy conflict that the backend
 * can atomically replace via `ConnectionQuery.replace`.
 */
export function findReplaceableConnector(
  model: AssemblyViewModel,
  query: ConnectionQuery,
  targetEndpoint: PortEndpoint,
  candidate: AssemblyCandidate,
): AssemblyConnectorView | null {
  if (candidate.status !== 'blocked') return null;
  const existing = model.connectorByPath.get(candidate.objectPath);
  if (!existing) return null;
  const c = existing.connector;
  if (c.composition !== query.composition || c.delegation !== query.delegation) {
    return null;
  }
  if (!sameEndpoint(c.from, query.from) && !sameEndpoint(c.to, targetEndpoint)) {
    return null;
  }
  const fromPort = model.portByKey.get(endpointKey(query.from));
  const toPort = model.portByKey.get(endpointKey(targetEndpoint));
  if (!fromPort || !toPort) return null;
  if (fromPort.port.interface !== toPort.port.interface) return null;
  if (fromPort.port.readOnlyReason || toPort.port.readOnlyReason) return null;
  return existing;
}

export function nextAvailableTaskPosition(
  task: AssemblyTask,
  boundEvents: readonly InstanceEvent[],
): number {
  const reserved = new Set(task.reservedPositions);
  const used = new Set(
    boundEvents.map((e) => e.position).filter((p): p is number => typeof p === 'number'),
  );
  const maxUsed = boundEvents.reduce(
    (max, e) => (typeof e.position === 'number' && e.position > max ? e.position : max),
    -1,
  );
  let candidate = maxUsed + 1;
  while (reserved.has(candidate) || used.has(candidate)) {
    candidate += 1;
  }
  return candidate;
}

export type FormattedReservedPositions = {
  /** Deduplicated finite integer positions sorted ascending. */
  sorted: number[];
  /** Compact range notation (e.g. "0–3, 7–12") using en-dash for contiguous runs. */
  compact: string;
  /** Full comma-separated sorted list (e.g. "0, 1, 2, 3, 7, 8, 9, 10, 11, 12"). */
  full: string;
  /** True when compact notation compressed at least one contiguous run. */
  compressed: boolean;
};

export function formatReservedPositions(positions: readonly number[]): FormattedReservedPositions {
  const sorted = Array.from(
    new Set(positions.filter((n) => Number.isFinite(n) && Number.isInteger(n))),
  ).sort((a, b) => a - b);

  if (sorted.length === 0) {
    return { sorted: [], compact: '', full: '', compressed: false };
  }

  const runs: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i];
    if (cur === end + 1) {
      end = cur;
    } else {
      runs.push(end > start ? `${start}–${end}` : String(start));
      start = cur;
      end = cur;
    }
  }
  runs.push(end > start ? `${start}–${end}` : String(start));

  const compact = runs.join(', ');
  const full = sorted.join(', ');
  return {
    sorted,
    compact,
    full,
    compressed: compact !== full,
  };
}

export function firstFreeSlotFrom(task: AssemblyTask, startAt = 0): number {
  const reserved = new Set(task.reservedPositions);
  let pos = Math.max(0, startAt);
  while (reserved.has(pos)) pos += 1;
  return pos;
}

export function adjacentReorderPosition(
  boundEvents: readonly InstanceEvent[],
  currentIndex: number,
  delta: -1 | 1,
): number | null {
  const targetIndex = currentIndex + delta;
  if (targetIndex < 0 || targetIndex >= boundEvents.length) return null;
  const targetPos = boundEvents[targetIndex]?.position;
  return typeof targetPos === 'number' ? targetPos : null;
}

export function eventKindLabelKey(kind: string): string {
  if (kind === 'TIMING-EVENT') return 'editor.sched.events.kindTiming';
  if (kind === 'DATA-RECEIVED-EVENT') return 'editor.sched.events.kindDataReceived';
  if (kind === 'OPERATION-INVOKED-EVENT') return 'editor.sched.events.kindOperationInvoked';
  return 'editor.sched.events.kindOther';
}
