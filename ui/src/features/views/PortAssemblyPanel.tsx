import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  ChevronRight,
  Copy,
  FileDiff,
  GitFork,
  Link2,
  Link2Off,
  Lock,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type {
  AssemblyCandidate,
  AssemblyChange,
  AssemblyPreview,
  ConnectionQuery,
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

type WireSegment = {
  id: string;
  d: string;
  kind: 'solid' | 'dashed';
  delegation: boolean;
  flowDirection: 'left-to-right' | 'right-to-left';
  label: string;
  midX: number;
  midY: number;
};

type OffscreenTarget = {
  key: string;
  label: string;
  direction: 'above' | 'below';
};

function sameWires(a: WireSegment[], b: WireSegment[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].id !== b[i].id ||
      a[i].d !== b[i].d ||
      a[i].kind !== b[i].kind ||
      a[i].delegation !== b[i].delegation ||
      a[i].flowDirection !== b[i].flowDirection ||
      a[i].label !== b[i].label
    ) {
      return false;
    }
  }
  return true;
}

function sameOffscreen(a: OffscreenTarget[], b: OffscreenTarget[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].key !== b[i].key || a[i].direction !== b[i].direction) return false;
  }
  return true;
}

export function PortAssemblyPanel({
  controller: c,
  model,
  sched,
  delegationMode,
  onChangeDelegationMode,
  selectedComposition,
  onChangeComposition,
  initialLockEndpoint,
  initialHighlightConnector,
  initialInstanceFilter,
  onClearLocateFilter,
  onInspectTriggers,
  onLocateLegacyPort,
}: {
  controller: Workbench;
  model: AssemblyViewModel;
  sched: SchedulingModel;
  delegationMode: boolean;
  onChangeDelegationMode: (delegation: boolean) => void;
  selectedComposition: string;
  onChangeComposition: (comp: string) => void;
  initialLockEndpoint: PortEndpoint | null;
  initialHighlightConnector: string | null;
  initialInstanceFilter: string | null;
  onClearLocateFilter: () => void;
  onInspectTriggers: (instancePath: string, portEndpoint?: PortEndpoint) => void;
  onLocateLegacyPort: (row: SwcPortMappingRow) => void;
}) {
  const { t, text } = useLocale();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const leftBodyRef = useRef<HTMLDivElement | null>(null);
  const rightBodyRef = useRef<HTMLDivElement | null>(null);

  const [narrowLayout, setNarrowLayout] = useState(false);
  const [leftSearch, setLeftSearch] = useState('');
  const [rightSearch, setRightSearch] = useState('');
  const [detailSearch, setDetailSearch] = useState('');
  const [onlyConnectable, setOnlyConnectable] = useState(false);
  const [collapsedLeftGroups, setCollapsedLeftGroups] = useState<Record<string, boolean>>({});
  const [collapsedRightGroups, setCollapsedRightGroups] = useState<Record<string, boolean>>({});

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

  // Dialogs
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
  const [offscreenOpen, setOffscreenOpen] = useState(false);

  // SVG wire trough state
  const [wires, setWires] = useState<WireSegment[]>([]);
  const [svgBounds, setSvgBounds] = useState<{ width: number; height: number }>({
    width: 96,
    height: 240,
  });
  const [offscreenTargets, setOffscreenTargets] = useState<OffscreenTarget[]>([]);

  // Apply external focus endpoint / connector updates via state (React 19 compiler-safe)
  const [appliedLockProp, setAppliedLockProp] = useState(initialLockEndpoint);
  if (initialLockEndpoint !== appliedLockProp) {
    setAppliedLockProp(initialLockEndpoint);
    if (initialLockEndpoint) {
      setLockedSourceKey(endpointKey(initialLockEndpoint));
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

  // Below 760px of panel width, show the locked source above the candidates instead of beside them.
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

  const lockedSource: AssemblyPortView | null = useMemo(
    () => (lockedSourceKey ? (model.portByKey.get(lockedSourceKey) ?? null) : null),
    [lockedSourceKey, model.portByKey],
  );

  const selectedTarget: AssemblyPortView | null = useMemo(
    () => (selectedTargetKey ? (model.portByKey.get(selectedTargetKey) ?? null) : null),
    [selectedTargetKey, model.portByKey],
  );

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

  const activeCandidateQueryKey =
    lockedSource && model.selectedComposition && model.available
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

  // Fetch backend candidates whenever lockedSource, delegationMode, composition, or revision changes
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
    setLockedSourceKey(portView.key);
    setSelectedTargetKey(null);
    setReplaceConnector(null);
    setConnectorNameTouched(false);
    setOffscreenOpen(false);
  };

  const unlockSource = () => {
    const prevKey = lockedSourceKey;
    setSelectedTargetKey(null);
    setReplaceConnector(null);
    setLockedSourceKey(null);
    setOffscreenOpen(false);
    if (prevKey && leftBodyRef.current) {
      const btn = leftBodyRef.current.querySelector<HTMLElement>(
        `[data-left-port-key="${CSS.escape(prevKey)}"]`,
      );
      btn?.focus();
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

  // Esc clears the target and pending replacement first. With no target, it unlocks the source.
  const handleWorkspaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    if (selectedTargetKey) {
      event.preventDefault();
      event.stopPropagation();
      setSelectedTargetKey(null);
      setReplaceConnector(null);
    } else if (lockedSourceKey) {
      event.preventDefault();
      event.stopPropagation();
      unlockSource();
    }
  };

  // ArrowUp / ArrowDown navigation among candidate buttons in right column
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

  // Filter Left & Right panes
  const leftQuery = leftSearch.trim().toLowerCase();
  const rightQuery = rightSearch.trim().toLowerCase();

  const filteredBoundaryPorts = useMemo(() => {
    if (!leftQuery) return model.boundaryPorts;
    return model.boundaryPorts.filter((p) =>
      `${p.portName} ${p.port.endpoint.port} ${p.interfaceName} ${p.port.interface}`
        .toLowerCase()
        .includes(leftQuery),
    );
  }, [model.boundaryPorts, leftQuery]);

  const filteredLeftInstances = useMemo(() => {
    return model.instances
      .filter((inst) => !initialInstanceFilter || inst.instance.path === initialInstanceFilter)
      .map((inst) => {
        const originPorts = inst.ports.filter((p) => p.isAssemblyOrigin);
        const visiblePorts = leftQuery
          ? originPorts.filter((p) =>
              `${inst.shortName} ${inst.typeName} ${p.portName} ${p.interfaceName} ${p.port.interface}`
                .toLowerCase()
                .includes(leftQuery),
            )
          : originPorts;
        return { ...inst, visiblePorts };
      })
      .filter(
        (inst) =>
          !leftQuery ||
          inst.visiblePorts.length > 0 ||
          inst.shortName.toLowerCase().includes(leftQuery) ||
          inst.typeName.toLowerCase().includes(leftQuery),
      );
  }, [model.instances, initialInstanceFilter, leftQuery]);

  const filteredRightInstances = useMemo(() => {
    return model.instances
      .map((inst) => {
        const visiblePorts = inst.ports.filter((p) => {
          if (rightQuery) {
            const hay =
              `${inst.shortName} ${inst.typeName} ${p.portName} ${p.interfaceName} ${p.port.interface}`.toLowerCase();
            if (!hay.includes(rightQuery)) return false;
          }
          if (onlyConnectable && lockedSource) {
            if (!candidatesFresh) return false;
            const cand = candidatesState.items.get(p.key);
            if (!cand) return false;
            if (cand.status === 'connectable') return true;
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
            return Boolean(repl);
          }
          return true;
        });
        return { ...inst, visiblePorts };
      })
      .filter((inst) => inst.visiblePorts.length > 0 || (!rightQuery && !onlyConnectable));
  }, [
    model,
    rightQuery,
    onlyConnectable,
    lockedSource,
    candidatesFresh,
    candidatesState.items,
    delegationMode,
  ]);

  // Compute orthogonal SVG wires in the center ~96px trough from real DOM row anchors
  const recomputeWires = useCallback(() => {
    const grid = gridRef.current;
    const leftBody = leftBodyRef.current;
    const rightBody = rightBodyRef.current;
    if (!grid || !leftBody || !rightBody || narrowLayout) {
      setWires((prev) => (prev.length === 0 ? prev : []));
      setOffscreenTargets((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const trough = grid.querySelector<HTMLElement>('.asm-wire-trough');
    if (!trough) return;
    const troughRect = trough.getBoundingClientRect();
    const leftRect = leftBody.getBoundingClientRect();
    const rightRect = rightBody.getBoundingClientRect();
    const width = Math.max(72, Math.round(troughRect.width));
    const height = Math.max(180, Math.round(troughRect.height));
    setSvgBounds((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );

    const nextWires: WireSegment[] = [];
    const nextOffscreen: OffscreenTarget[] = [];

    const activeSourceKey = lockedSource?.key ?? null;
    if (!activeSourceKey) {
      setWires((prev) => (prev.length === 0 ? prev : []));
      setOffscreenTargets((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const leftEl = leftBody.querySelector<HTMLElement>(
      `[data-left-port-key="${CSS.escape(activeSourceKey)}"]`,
    );
    if (!leftEl) {
      setWires((prev) => (prev.length === 0 ? prev : []));
      setOffscreenTargets((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const la = leftEl.getBoundingClientRect();
    if (la.bottom < leftRect.top || la.top > leftRect.bottom) {
      setWires((prev) => (prev.length === 0 ? prev : []));
      setOffscreenTargets((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const y1 = la.top + la.height / 2 - troughRect.top;

    const drawPair = (
      id: string,
      targetKey: string,
      targetLabel: string,
      kind: 'solid' | 'dashed',
      isDelegation: boolean,
      flowDirection: 'left-to-right' | 'right-to-left',
      label: string,
      branchIndex: number,
    ) => {
      const rightEl = rightBody.querySelector<HTMLElement>(
        `[data-right-port-key="${CSS.escape(targetKey)}"]`,
      );
      if (!rightEl) {
        nextOffscreen.push({ key: targetKey, label: targetLabel, direction: 'below' });
        return;
      }
      const ra = rightEl.getBoundingClientRect();
      if (ra.bottom < rightRect.top) {
        nextOffscreen.push({ key: targetKey, label: targetLabel, direction: 'above' });
        return;
      }
      if (ra.top > rightRect.bottom) {
        nextOffscreen.push({ key: targetKey, label: targetLabel, direction: 'below' });
        return;
      }
      const y2 = ra.top + ra.height / 2 - troughRect.top;
      const x1 = 4;
      const x2 = width - 4;
      const laneOffset = ((branchIndex % 5) - 2) * 8;
      const midX = Math.max(18, Math.min(width - 18, width / 2 + laneOffset));
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${midX.toFixed(1)} ${y1.toFixed(1)} L ${midX.toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      nextWires.push({
        id,
        d,
        kind,
        delegation: isDelegation,
        flowDirection,
        label,
        midX,
        midY: (y1 + y2) / 2,
      });
    };

    const existingForSource = model.connectors.filter(
      (conn) =>
        conn.connector.delegation === delegationMode &&
        endpointKey(conn.connector.from) === activeSourceKey,
    );
    existingForSource.forEach((conn, idx) => {
      const targetKey = endpointKey(conn.connector.to);
      const label = conn.connector.delegation
        ? t('editor.sched.assembly.wireDelegation')
        : conn.interfaceKind === 'CS'
          ? t('editor.sched.assembly.wireCall')
          : 'S/R';
      drawPair(
        conn.connector.path,
        targetKey,
        `${conn.toContextName}.${conn.toPortName}`,
        'solid',
        conn.connector.delegation,
        conn.flowDirection,
        label,
        idx,
      );
    });

    if (selectedTarget) {
      const flowDir: 'left-to-right' | 'right-to-left' =
        delegationMode &&
        ((lockedSource?.interfaceKind === 'SR' && lockedSource.port.direction === 'P') ||
          (lockedSource?.interfaceKind === 'CS' && lockedSource.port.direction === 'R'))
          ? 'right-to-left'
          : 'left-to-right';
      const label = delegationMode
        ? t('editor.sched.assembly.wireDelegation')
        : lockedSource?.interfaceKind === 'CS'
          ? t('editor.sched.assembly.wireCall')
          : 'S/R';
      drawPair(
        `preview:${selectedTarget.key}`,
        selectedTarget.key,
        `${selectedTarget.contextName}.${selectedTarget.portName}`,
        'dashed',
        delegationMode,
        flowDir,
        label,
        existingForSource.length,
      );
    }

    setWires((prev) => (sameWires(prev, nextWires) ? prev : nextWires));
    setOffscreenTargets((prev) => (sameOffscreen(prev, nextOffscreen) ? prev : nextOffscreen));
  }, [lockedSource, selectedTarget, model.connectors, delegationMode, narrowLayout, t]);

  useLayoutEffect(() => {
    recomputeWires();
    const grid = gridRef.current;
    const leftBody = leftBodyRef.current;
    const rightBody = rightBodyRef.current;
    if (!grid) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recomputeWires) : null;
    ro?.observe(grid);
    leftBody?.addEventListener('scroll', recomputeWires, { passive: true });
    rightBody?.addEventListener('scroll', recomputeWires, { passive: true });
    window.addEventListener('resize', recomputeWires);
    return () => {
      ro?.disconnect();
      leftBody?.removeEventListener('scroll', recomputeWires);
      rightBody?.removeEventListener('scroll', recomputeWires);
      window.removeEventListener('resize', recomputeWires);
    };
  }, [
    recomputeWires,
    collapsedLeftGroups,
    collapsedRightGroups,
    filteredLeftInstances,
    filteredRightInstances,
  ]);

  const scrollToRightEndpoint = (key: string) => {
    const rightBody = rightBodyRef.current;
    if (!rightBody) return;
    const el = rightBody.querySelector<HTMLElement>(`[data-right-port-key="${CSS.escape(key)}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.focus();
    }
    setOffscreenOpen(false);
  };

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

  const filteredConnectors = useMemo(() => {
    const q = detailSearch.trim().toLowerCase();
    return model.connectors.filter((conn) => {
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
  }, [model.connectors, detailSearch]);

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

  const renderLeftPortRow = (portView: AssemblyPortView) => {
    const isLocked = lockedSourceKey === portView.key;
    const roleText = `${portView.port.direction} · ${portView.interfaceKind === 'UNKNOWN' ? '—' : portView.interfaceKind}`;
    return (
      <button
        key={portView.key}
        type="button"
        className={`asm-port-row${isLocked ? ' is-locked' : ''}`}
        data-left-port-key={portView.key}
        data-testid={`asm-left-port-${portView.contextName}-${portView.portName}`}
        aria-pressed={isLocked}
        onClick={() => (isLocked ? unlockSource() : lockSourcePort(portView))}
      >
        <div className="asm-port-row-top">
          <span className="asm-port-name-wrap">
            {isLocked ? <Lock size={12} className="asm-lock-icon" aria-hidden="true" /> : null}
            <span className="mono asm-port-name" title={portView.port.endpoint.port}>
              {portView.portName}
            </span>
          </span>
          <div className="asm-port-badges">
            <span className="gw-pill purple">{roleText}</span>
            {portView.connectionCount > 0 ? (
              <span className="gw-pill blue">
                {t('editor.sched.assembly.connectedCount', { count: portView.connectionCount })}
              </span>
            ) : null}
          </div>
        </div>
        <div className="asm-port-row-meta mono">
          <span title={portView.port.interface} className="cell-ellipsis">
            {portView.interfaceName || '—'}
          </span>
          {delegationMode ? (
            <span className="asm-port-flow-tag">{delegationFlowText(portView)}</span>
          ) : portView.queueLengthSummary ? (
            <span className="asm-port-flow-tag">{portView.queueLengthSummary}</span>
          ) : null}
        </div>
      </button>
    );
  };

  const renderRightCandidateRow = (portView: AssemblyPortView) => {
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
              {portView.portName}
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
            ) : portView.connectionCount > 0 ? (
              <span className="gw-pill neutral">
                {t('editor.sched.assembly.connectedCount', { count: portView.connectionCount })}
              </span>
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

        {/* Always-visible rejection reason (never hover-only, both zh-CN and en) */}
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

  return (
    <div
      ref={shellRef}
      className={`asm-shell${narrowLayout ? ' is-narrow' : ''}`}
      data-testid="port-assembly-panel"
      onKeyDown={handleWorkspaceKeyDown}
    >
      {/* Top Composition Selector, Stats & Primary Actions */}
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
          </div>
        </div>

        <div className="asm-top-actions">
          <div
            className="segmented-control"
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
              className="primary-button gw-primary-cta"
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

      {/* Notices: Locate Filter / Read-only / Generation Diagnostics */}
      {initialInstanceFilter ? (
        <div className="gw-notice-strip is-info" data-testid="asm-locate-filter-banner">
          <div className="gw-notice-main">
            <MapPin size={14} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">
                {t('editor.sched.locateActiveBanner', {
                  target: shortPathName(initialInstanceFilter),
                })}
              </span>
              <span className="gw-notice-desc mono">{initialInstanceFilter}</span>
            </div>
          </div>
          <button type="button" className="ghost-button gw-mini-btn" onClick={onClearLocateFilter}>
            <X size={12} aria-hidden="true" />
            <span>{t('editor.sched.clearTempFilter')}</span>
          </button>
        </div>
      ) : null}

      {model.readOnlyReason ? (
        <div className="gw-notice-strip is-warning" data-testid="asm-readonly-notice">
          <div className="gw-notice-main">
            <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
            <span>{text(model.readOnlyReason)}</span>
          </div>
        </div>
      ) : null}

      {model.generationDiagnostics.length > 0 ? (
        <div className="gw-notice-strip is-warning" data-testid="asm-gen-diag-notice">
          <div className="gw-notice-main">
            <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">
                {t('editor.sched.assembly.genDiagnosticsTitle', {
                  count: model.generationDiagnostics.length,
                })}
              </span>
              <span className="gw-notice-desc">
                {model.generationDiagnostics
                  .slice(0, 3)
                  .map((d) => `${d.code}: ${text(d.message)}`)
                  .join(' · ')}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Dual-Column Lock-Source Assembly Workspace */}
      {!model.available ? (
        <div className="gw-empty-box">
          <p>{t('editor.sched.assembly.projectionUnavailable')}</p>
        </div>
      ) : model.instances.length === 0 ? (
        <div className="gw-empty-box" data-testid="asm-empty-instances">
          <p>{t('editor.sched.assembly.noInstancesGuide')}</p>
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
          {/* Narrow Viewport (<760px) Locked Source Summary Card */}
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

          <div
            ref={gridRef}
            className={`asm-dual-grid${narrowLayout ? ' is-narrow' : ''}`}
            data-testid="asm-dual-grid"
          >
            {/* LEFT COLUMN: Origin / Boundary Ports */}
            {!narrowLayout || !lockedSource ? (
              <section
                className="asm-pane"
                aria-label={
                  delegationMode
                    ? t('editor.sched.assembly.boundaryPortsHeading')
                    : t('editor.sched.assembly.originPortsHeading')
                }
                data-testid="asm-left-pane"
              >
                <div className="asm-pane-head">
                  <span className="gw-pane-title">
                    <GitFork size={13} aria-hidden="true" />
                    <span>
                      {delegationMode
                        ? t('editor.sched.assembly.boundaryPortsHeading')
                        : t('editor.sched.assembly.originPortsHeading')}
                    </span>
                  </span>
                  <span className="gw-pane-count mono">
                    {delegationMode ? filteredBoundaryPorts.length : model.instances.length}
                  </span>
                </div>
                <div className="asm-pane-search">
                  <Search size={13} className="sched-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="sched-search-input"
                    value={leftSearch}
                    onChange={(e) => setLeftSearch(e.target.value)}
                    placeholder={t('editor.sched.assembly.searchLeftPlaceholder')}
                    aria-label={t('editor.sched.assembly.searchLeftPlaceholder')}
                    data-testid="asm-left-search"
                  />
                </div>
                <div ref={leftBodyRef} className="asm-pane-body">
                  {delegationMode ? (
                    filteredBoundaryPorts.length > 0 ? (
                      <div className="asm-port-list">
                        {filteredBoundaryPorts.map(renderLeftPortRow)}
                      </div>
                    ) : (
                      <p className="asm-pane-empty">{t('editor.sched.assembly.noBoundaryPorts')}</p>
                    )
                  ) : (
                    filteredLeftInstances.map((inst) => {
                      const collapsed = Boolean(collapsedLeftGroups[inst.instance.path]);
                      const groupId = `asm-left-grp-${inst.shortName}`;
                      return (
                        <div
                          key={inst.instance.path}
                          className="asm-inst-group"
                          data-instance-group={inst.instance.path}
                        >
                          <div className="asm-inst-head">
                            <button
                              type="button"
                              className="asm-inst-toggle"
                              aria-expanded={!collapsed}
                              aria-controls={groupId}
                              onClick={() =>
                                setCollapsedLeftGroups((prev) => ({
                                  ...prev,
                                  [inst.instance.path]: !collapsed,
                                }))
                              }
                            >
                              <ChevronRight
                                size={13}
                                className="collapsible-chevron"
                                data-open={!collapsed ? 'true' : 'false'}
                                aria-hidden="true"
                              />
                              <span className="mono cell-strong" title={inst.instance.path}>
                                {inst.shortName}
                              </span>
                              <span className="role-tag" title={inst.instance.typePath}>
                                {inst.typeName}
                                {inst.sharedInstanceCount > 1
                                  ? ` · ${inst.sharedInstanceCount}`
                                  : ''}
                              </span>
                            </button>
                            <div className="asm-inst-actions">
                              <button
                                type="button"
                                className="icon-button asm-icon-mini"
                                title={t('action.copyPath')}
                                aria-label={t('action.copyPath')}
                                onClick={() => copyTextQuietly(inst.instance.path)}
                              >
                                <Copy size={11} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="ghost-button gw-mini-btn"
                                data-testid={`asm-view-triggers-${inst.shortName}`}
                                onClick={() => onInspectTriggers(inst.instance.path)}
                              >
                                {t('editor.sched.assembly.viewTriggers')}
                              </button>
                              <DisabledTooltip disabled={writeBlocked} reason={writeBlockedReason}>
                                <button
                                  type="button"
                                  className="icon-button asm-icon-mini"
                                  title={
                                    writeBlockedReason ?? t('editor.sched.assembly.renameAction')
                                  }
                                  aria-label={t('editor.sched.assembly.renameAction')}
                                  disabled={writeBlocked}
                                  data-testid={`asm-rename-inst-${inst.shortName}`}
                                  onClick={() => setRenameTarget(inst.instance)}
                                >
                                  <Pencil size={11} aria-hidden="true" />
                                </button>
                              </DisabledTooltip>
                              <DisabledTooltip disabled={writeBlocked} reason={writeBlockedReason}>
                                <button
                                  type="button"
                                  className="icon-button asm-icon-mini is-danger"
                                  title={
                                    writeBlockedReason ?? t('editor.sched.assembly.deleteAction')
                                  }
                                  aria-label={t('editor.sched.assembly.deleteAction')}
                                  disabled={writeBlocked}
                                  data-testid={`asm-delete-inst-${inst.shortName}`}
                                  onClick={() =>
                                    setRemoveTarget({ kind: 'instance', instance: inst.instance })
                                  }
                                >
                                  <Trash2 size={11} aria-hidden="true" />
                                </button>
                              </DisabledTooltip>
                            </div>
                          </div>
                          <CollapsiblePanel open={!collapsed} id={groupId}>
                            <div className="asm-port-list">
                              {inst.visiblePorts.length > 0 ? (
                                inst.visiblePorts.map(renderLeftPortRow)
                              ) : (
                                <span className="asm-inst-empty">
                                  {t('editor.sched.assembly.noOriginPortsInInstance')}
                                </span>
                              )}
                            </div>
                          </CollapsiblePanel>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            ) : null}

            {/* CENTER ORTHOGONAL SVG WIRE TROUGH (~96px on desktop) */}
            {!narrowLayout ? (
              <div className="asm-wire-trough" data-testid="asm-wire-trough">
                <svg
                  className="asm-wire-svg"
                  width={svgBounds.width}
                  height={svgBounds.height}
                  viewBox={`0 0 ${svgBounds.width} ${svgBounds.height}`}
                  aria-hidden="true"
                >
                  <defs>
                    <marker
                      id="asm-arrow-solid"
                      markerWidth="6"
                      markerHeight="6"
                      refX="5"
                      refY="3"
                      orient="auto"
                    >
                      <path d="M 0 0 L 6 3 L 0 6 z" fill="var(--primary)" />
                    </marker>
                    <marker
                      id="asm-arrow-teal"
                      markerWidth="6"
                      markerHeight="6"
                      refX="5"
                      refY="3"
                      orient="auto"
                    >
                      <path d="M 0 0 L 6 3 L 0 6 z" fill="var(--teal)" />
                    </marker>
                    <marker
                      id="asm-arrow-start-teal"
                      markerWidth="6"
                      markerHeight="6"
                      refX="1"
                      refY="3"
                      orient="auto"
                    >
                      <path d="M 6 0 L 0 3 L 6 6 z" fill="var(--teal)" />
                    </marker>
                  </defs>
                  {wires.map((wire) => (
                    <g key={wire.id}>
                      <path
                        d={wire.d}
                        fill="none"
                        stroke={wire.delegation ? 'var(--teal)' : 'var(--primary)'}
                        strokeWidth={wire.kind === 'solid' ? 2 : 1.75}
                        strokeDasharray={wire.kind === 'dashed' ? '5 4' : undefined}
                        strokeLinejoin="round"
                        markerEnd={
                          wire.flowDirection === 'left-to-right'
                            ? wire.delegation
                              ? 'url(#asm-arrow-teal)'
                              : 'url(#asm-arrow-solid)'
                            : undefined
                        }
                        markerStart={
                          wire.flowDirection === 'right-to-left'
                            ? 'url(#asm-arrow-start-teal)'
                            : undefined
                        }
                      />
                    </g>
                  ))}
                </svg>

                {wires.length > 0 ? (
                  <div className="asm-trough-badge">
                    <span className="gw-pill neutral">{wires[0].label}</span>
                  </div>
                ) : (
                  <div className="asm-trough-hint">
                    <span>
                      {lockedSource
                        ? t('editor.sched.assembly.pickTargetHint')
                        : t('editor.sched.assembly.lockSourceHint')}
                    </span>
                  </div>
                )}

                {offscreenTargets.length > 0 ? (
                  <div className="asm-offscreen-wrap">
                    <button
                      type="button"
                      className="ghost-button gw-mini-btn asm-offscreen-btn"
                      onClick={() => setOffscreenOpen((v) => !v)}
                    >
                      {t('editor.sched.assembly.moreDestinations', {
                        count: offscreenTargets.length,
                      })}
                    </button>
                    {offscreenOpen ? (
                      <div className="asm-offscreen-popover" role="region">
                        {offscreenTargets.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            className="ghost-button gw-mini-btn"
                            onClick={() => scrollToRightEndpoint(item.key)}
                          >
                            <span>{item.direction === 'above' ? '↑' : '↓'}</span>
                            <span className="mono">{item.label}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* RIGHT COLUMN: Target Candidates */}
            <section
              className="asm-pane"
              aria-label={t('editor.sched.assembly.targetCandidatesHeading')}
              data-testid="asm-right-pane"
            >
              <div className="asm-pane-head">
                <span className="gw-pane-title">
                  <span>{t('editor.sched.assembly.targetCandidatesHeading')}</span>
                  {lockedSource ? (
                    <span className="gw-pill blue">
                      {lockedSource.contextName}.{lockedSource.portName}
                    </span>
                  ) : null}
                </span>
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
              <div className="asm-pane-search">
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
              <div ref={rightBodyRef} className="asm-pane-body">
                {candidatesError ? (
                  <div className="asm-inline-banner is-error">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>{candidatesError}</span>
                  </div>
                ) : null}
                {filteredRightInstances.length > 0 ? (
                  filteredRightInstances.map((inst) => {
                    const collapsed = Boolean(collapsedRightGroups[inst.instance.path]);
                    const groupId = `asm-right-grp-${inst.shortName}`;
                    return (
                      <div key={inst.instance.path} className="asm-inst-group">
                        <div className="asm-inst-head">
                          <button
                            type="button"
                            className="asm-inst-toggle"
                            aria-expanded={!collapsed}
                            aria-controls={groupId}
                            onClick={() =>
                              setCollapsedRightGroups((prev) => ({
                                ...prev,
                                [inst.instance.path]: !collapsed,
                              }))
                            }
                          >
                            <ChevronRight
                              size={13}
                              className="collapsible-chevron"
                              data-open={!collapsed ? 'true' : 'false'}
                              aria-hidden="true"
                            />
                            <span className="mono cell-strong" title={inst.instance.path}>
                              {inst.shortName}
                            </span>
                            <span className="role-tag" title={inst.instance.typePath}>
                              {inst.typeName}
                            </span>
                          </button>
                          <span className="gw-pane-count mono">{inst.visiblePorts.length}</span>
                        </div>
                        <CollapsiblePanel open={!collapsed} id={groupId}>
                          <div className="asm-port-list">
                            {inst.visiblePorts.map(renderRightCandidateRow)}
                          </div>
                        </CollapsiblePanel>
                      </div>
                    );
                  })
                ) : (
                  <p className="asm-pane-empty">
                    {t('editor.sched.assembly.noMatchingCandidates')}
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* Selected Candidate Connection / Replacement Action Bar */}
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
                  <div className="cell-hint-warn mono" data-testid="asm-replace-diff-summary">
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
                  const canConnect = Boolean(buildConnectRequest()) && !writeBlocked && !busyAction;
                  const connectDisabledReason = busyAction
                    ? t('editor.sched.events.reorderingBusy')
                    : (writeBlockedReason ??
                      (!buildConnectRequest()
                        ? t('editor.sched.assembly.invalidConnectorName')
                        : null));
                  return (
                    <>
                      <DisabledTooltip disabled={!canConnect} reason={connectDisabledReason}>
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
                      <DisabledTooltip disabled={!canConnect} reason={connectDisabledReason}>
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
        </>
      )}

      {/* Searchable Accessible Relationship Detail Table */}
      <section className="sched-sub-section" data-testid="asm-connectors-detail-section">
        <div className="sched-toolbar">
          <div className="sched-toolbar-left">
            <h3 className="sched-section-title">
              {t('editor.sched.assembly.detailTableHeading')}
              <span className="diag-subtab-count mono">({filteredConnectors.length})</span>
            </h3>
            <div className="sched-search-wrap">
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
        </div>
        <div className="eng-table-wrap">
          <table className="eng-table">
            <thead>
              <tr>
                <th scope="col">{t('editor.sched.assembly.colConnector')}</th>
                <th scope="col">{t('editor.sched.assembly.colKind')}</th>
                <th scope="col">{t('editor.sched.assembly.colFrom')}</th>
                <th scope="col">{t('editor.sched.assembly.colTo')}</th>
                <th scope="col">{t('editor.sched.assembly.colInterface')}</th>
                <th scope="col" className="col-seq-actions">
                  {t('editor.sched.events.colActions')}
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredConnectors.length > 0 ? (
                filteredConnectors.map((conn) => {
                  const isHighlighted = highlightedConnectorPath === conn.connector.path;
                  const kindLabel =
                    conn.kind === 'delegation'
                      ? `${t('editor.sched.assembly.delegationTag')} · ${conn.fromDirection ?? ''}↔${conn.toDirection ?? ''}`
                      : conn.kind === 'assembly-cs'
                        ? `Assembly · C/S (${t('editor.sched.assembly.wireCall')})`
                        : 'Assembly · S/R';
                  return (
                    <tr
                      key={conn.connector.path}
                      data-connector-row={conn.connector.path}
                      className={isHighlighted ? 'diag-row-highlight' : undefined}
                    >
                      <td className="mono cell-strong" title={conn.connector.path}>
                        {conn.shortName}
                      </td>
                      <td className="cell-nowrap">
                        <span
                          className={`gw-pill ${conn.connector.delegation ? 'teal' : 'purple'}`}
                        >
                          {kindLabel}
                        </span>
                      </td>
                      <td
                        className="mono"
                        title={`${conn.connector.from.context} · ${conn.connector.from.port}`}
                      >
                        {conn.fromContextName}.{conn.fromPortName}
                      </td>
                      <td
                        className="mono"
                        title={`${conn.connector.to.context} · ${conn.connector.to.port}`}
                      >
                        {conn.toContextName}.{conn.toPortName}
                      </td>
                      <td className="mono secondary" title={conn.connector.interface ?? undefined}>
                        {conn.interfaceName || '—'}
                      </td>
                      <td className="cell-nowrap">
                        <div className="sched-row-actions">
                          <button
                            type="button"
                            className="ghost-button gw-mini-btn"
                            onClick={() => {
                              onChangeDelegationMode(conn.connector.delegation);
                              setLockedSourceKey(endpointKey(conn.connector.from));
                              setHighlightedConnectorPath(conn.connector.path);
                            }}
                          >
                            {t('editor.sched.assembly.focusWire')}
                          </button>
                          <button
                            type="button"
                            className="ghost-button gw-mini-btn"
                            onClick={() =>
                              onInspectTriggers(conn.connector.to.context, conn.connector.to)
                            }
                          >
                            {t('editor.sched.assembly.viewTriggers')}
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
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="empty-table-cell">
                    {t('editor.sched.assembly.noConnectors')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Keep existing SWC port-to-signal and DID mappings accessible in a lightweight Disclosure when connectors are active. */}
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

      {/* Authoring Dialogs */}
      {addInstanceOpen ? (
        <AddInstanceDialog
          controller={c}
          model={model}
          onClose={() => setAddInstanceOpen(false)}
          onApplied={() => setAddInstanceOpen(false)}
        />
      ) : null}

      {addPortOpen ? (
        <AddPortDialog
          controller={c}
          model={model}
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
          onApplied={() => setRenameTarget(null)}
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
