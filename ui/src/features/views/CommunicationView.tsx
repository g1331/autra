import {
  startTransition,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { ContextMenu } from 'radix-ui';
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  FileUp,
  FolderTree,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { composedMessage, message, useLocale } from '../../i18n';
import type { Text } from '../../i18n';
import { invoke } from '../../ipc';
import type { CommFocusRequest } from '../../app/shellState';
import { isStrictlyOlderFingerprint } from '../../app/refreshQueue';
import type { Workbench } from '../../app/useWorkbench';
import {
  useViewNavigationMemory,
  type CommBitByteSelection,
  type CommGatewaySourcePduFilter,
  type CommMatrixSavedFilters,
} from '../../app/viewNavigationMemory';
import { formatCanIdHex } from '../project/dbcDialogHelpers';
import { moduleName, type ObjectMarks } from '../project/projectGroups';
import { BatchBar } from '../editing/ObjectEditor';
import { Badge, Banner, Button, Card, PageHeader, Tooltip } from '../../shared/ui';
import { errorText } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { formatDecIdentifier } from './bitLayout';
import type { IdentifierRadix } from './bitLayout';
import {
  OSEK_NM_DEFINITION_PREFIX,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildGatewayViewModel,
  buildNetworkManagementModel,
  channelBitrateSummary,
  findStagedChange,
  indexProjection,
  parseDbcExtractMetadataFromArxmlAsync,
  shortDefName,
} from './model';
import { CommunicationGatewayPanel, type GatewayLocateContext } from './CommunicationGatewayPanel';
import { CommunicationNmPanel } from './CommunicationNmPanel';
import { LinChannelPane } from './LinChannelPane';
import { CommFrameListPane } from './CommFrameListPane';
import { CommFrameDetailPane } from './CommFrameDetailPane';
import { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';
import type {
  CommChannelInfo,
  CommFrameView,
  CommSignalView,
  FrameDbcMeta,
  GatewaySubMode,
  NetworkManagementModel,
  SignalScalingMeta,
} from './model';
import type { PlanDiagnostic, ProjectProjection } from '../../ipc/types';

const EMPTY_OBJECT_MARKS: ReadonlyMap<string, ObjectMarks> = new Map();

const EMPTY_NM_MODEL: NetworkManagementModel = {
  hasCanNm: false,
  hasOsekNm: false,
  hasCanSm: false,
  hasComM: false,
  hasPersistence: false,
  canNmCount: 0,
  osekNmCount: 0,
  canSmCount: 0,
  comMCount: 0,
  canNmObjectId: null,
  osekNmObjectId: null,
  globalConfigObjectId: null,
  osekGlobalConfigObjectId: null,
  canSmObjectId: null,
  comMObjectId: null,
  globalPassiveMode: false,
  globalPassiveField: null,
  osekGlobalPassiveMode: false,
  osekGlobalPassiveField: null,
  osekGlobalUserDataEnabled: false,
  osekGlobalUserDataField: null,
  channels: [],
  byChannelId: {},
};

function hasNmOrCanSmObjects(projection: ProjectProjection | null): boolean {
  if (!projection) return false;
  for (let i = 0; i < projection.objects.length; i += 1) {
    const obj = projection.objects[i];
    if (obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES') {
      const mod = moduleName(obj) ?? obj.shortName;
      if (mod === 'CanNm' || mod === 'CanSM' || obj.definitionId === OSEK_NM_DEFINITION_PREFIX) {
        return true;
      }
    }
    const defTail = shortDefName(obj.definitionId);
    if (
      defTail === 'CanNmChannelConfig' ||
      defTail === 'OsekNmChannelConfig' ||
      defTail === 'CanSMManagerNetwork'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Lightweight error-count rollup for `buildCommunicationModel` (which only reads `.errors`
 * per object). Fast-paths clean projections in O(1) without constructing `groupedObjectTree`
 * or hashing `fieldState()` across all fields, while preserving exact subtree rollup when
 * projection or integration errors exist.
 */
function buildCommErrorMarks(
  projection: ProjectProjection | null,
  integrationIssues: readonly Pick<PlanDiagnostic, 'object'>[],
): ReadonlyMap<string, ObjectMarks> {
  if (!projection) return EMPTY_OBJECT_MARKS;
  const diagnostics = projection.diagnostics ?? [];
  let hasErrorDiag = false;
  for (let i = 0; i < diagnostics.length; i += 1) {
    if (diagnostics[i].severity === 'error') {
      hasErrorDiag = true;
      break;
    }
  }
  if (!hasErrorDiag && integrationIssues.length === 0) return EMPTY_OBJECT_MARKS;

  const lookup = indexProjection(projection);
  const marks = new Map<string, ObjectMarks>();
  const addErrorUpTree = (startId: string | undefined) => {
    let cur = startId ? lookup.objectById.get(startId) : undefined;
    while (cur && cur.kind !== 'AR-PACKAGE') {
      let entry = marks.get(cur.objectId);
      if (!entry) {
        entry = { errors: 0, warnings: 0, modified: false, unapplied: false };
        marks.set(cur.objectId, entry);
      }
      entry.errors += 1;
      cur = cur.parentId ? lookup.objectById.get(cur.parentId) : undefined;
    }
  };

  let fieldObjectById: Map<string, string> | null = null;
  for (let i = 0; i < diagnostics.length; i += 1) {
    const issue = diagnostics[i];
    if (issue.severity !== 'error') continue;
    let objectId = issue.objectId ?? undefined;
    if (!objectId && issue.fieldId) {
      if (fieldObjectById === null) {
        fieldObjectById = new Map<string, string>();
        for (let j = 0; j < projection.fields.length; j += 1) {
          const field = projection.fields[j];
          fieldObjectById.set(field.fieldId, field.objectId);
        }
      }
      objectId = fieldObjectById.get(issue.fieldId);
    }
    addErrorUpTree(objectId);
  }
  for (let i = 0; i < integrationIssues.length; i += 1) {
    const objPath = integrationIssues[i].object;
    if (!objPath) continue;
    addErrorUpTree(lookup.objectByPath.get(objPath)?.objectId);
  }
  return marks;
}

type ParsedDbcExtractMeta = {
  signals: Map<string, SignalScalingMeta>;
  frames: Map<string, FrameDbcMeta>;
};

type ExtractSourceLoadEntry =
  | { status: 'loaded'; meta: ParsedDbcExtractMeta }
  | { status: 'error'; error: Text; fingerprint: string };

const dbcExtractMetaCache = new Map<string, ParsedDbcExtractMeta>();

const DEFAULT_MASTER_WIDTH = 336;
const MIN_MASTER_WIDTH = 260;
const MAX_MASTER_WIDTH = 520;
const SIDE_BY_SIDE_MIN_STAGE_WIDTH = 1100;
const MASTER_WIDTH_KEY = 'autra.comm.masterWidth';

function readPersistedMasterWidth(): number {
  try {
    if (typeof window === 'undefined') return DEFAULT_MASTER_WIDTH;
    const raw = Number(window.localStorage.getItem(MASTER_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_MASTER_WIDTH && raw <= MAX_MASTER_WIDTH) {
      return Math.round(raw);
    }
  } catch {
    // Ignore storage errors.
  }
  return DEFAULT_MASTER_WIDTH;
}

function writePersistedMasterWidth(width: number): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(MASTER_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Ignore storage errors.
  }
}

function isCandidateExtractSource(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith('.arxml') && (lower.includes('extract') || lower.includes('system'));
}

function resolveFocusChannelTab(focus: CommFocusRequest | null | undefined): string {
  if (!focus) return '';
  if (focus.linChannelPath) return `lin:${focus.linChannelPath}`;
  return focus.channel ?? '';
}

export function CommunicationView({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const { store: navMemory, projectKey: navProjectKey } = useViewNavigationMemory();
  const [initialNav] = useState(() => {
    const saved = navMemory.getCommunication(navProjectKey);
    const hasFreshFocus = Boolean(
      c.commFocus && c.commFocus !== navMemory.getLastConsumedCommFocus(navProjectKey),
    );
    return { saved, hasFreshFocus, focus: hasFreshFocus ? c.commFocus : null };
  });
  const draftOrder = useRef<Workbench['changes']>([]);
  useLayoutEffect(() => {
    draftOrder.current = initialNav.saved?.draftOrder?.flatMap((ref) => ref.deref() ?? []) ?? [];
  }, [initialNav]);
  const [channelTab, setChannelTab] = useState<string>(() =>
    initialNav.focus
      ? resolveFocusChannelTab(initialNav.focus) || (initialNav.saved?.channelTab ?? '')
      : (initialNav.saved?.channelTab ?? ''),
  );
  const [channelSubTab, setChannelSubTab] = useState<'matrix' | 'nm'>(() =>
    initialNav.focus
      ? (initialNav.focus.subTab ??
        (initialNav.focus.frameId || initialNav.focus.signalId
          ? 'matrix'
          : (initialNav.saved?.channelSubTab ?? 'matrix')))
      : (initialNav.saved?.channelSubTab ?? 'matrix'),
  );
  const [appliedCommFocus, setAppliedCommFocus] = useState(c.commFocus);
  const [search, setSearch] = useState(() =>
    initialNav.focus &&
    (initialNav.focus.frameId ||
      initialNav.focus.signalId ||
      (initialNav.focus.channel && !initialNav.focus.frameId))
      ? ''
      : (initialNav.saved?.search ?? ''),
  );
  const [dirFilter, setDirFilter] = useState<'ALL' | 'TX' | 'RX'>(() =>
    initialNav.focus &&
    (initialNav.focus.frameId ||
      initialNav.focus.signalId ||
      (initialNav.focus.channel && !initialNav.focus.frameId))
      ? 'ALL'
      : (initialNav.saved?.dirFilter ?? 'ALL'),
  );
  const [idRadix, setIdRadix] = useState<IdentifierRadix>(() => initialNav.saved?.idRadix ?? 'hex');
  const [framesCollapsed, setFramesCollapsed] = useState(() =>
    initialNav.focus && (initialNav.focus.frameId || initialNav.focus.signalId)
      ? false
      : (initialNav.saved?.framesCollapsed ?? false),
  );
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(() =>
    initialNav.focus
      ? (initialNav.focus.frameId ??
        (initialNav.focus.channel ? null : (initialNav.saved?.selectedFrameId ?? null)))
      : (initialNav.saved?.selectedFrameId ?? null),
  );
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(() =>
    initialNav.focus
      ? (initialNav.focus.signalId ??
        (initialNav.focus.frameId || initialNav.focus.channel
          ? null
          : (initialNav.saved?.selectedSignalId ?? null)))
      : (initialNav.saved?.selectedSignalId ?? null),
  );
  const [detailTab, setDetailTab] = useState<'signals' | 'bitgrid'>(() =>
    initialNav.focus && (initialNav.focus.frameId || initialNav.focus.signalId)
      ? 'signals'
      : (initialNav.saved?.detailTab ?? 'signals'),
  );
  const [selectedBitByte, setSelectedBitByte] = useState<CommBitByteSelection | null>(() =>
    initialNav.focus ? null : (initialNav.saved?.selectedBitByte ?? null),
  );
  const [scrollTargetState, setScrollTargetState] = useState<{
    seq: number;
    request: { frameId: string; seq: number } | null;
  }>(() =>
    initialNav.focus?.frameId
      ? { seq: 1, request: { frameId: initialNav.focus.frameId, seq: 1 } }
      : { seq: 0, request: null },
  );
  const scrollTargetRequest = scrollTargetState.request;
  const requestFrameScroll = useCallback((frameId: string) => {
    setScrollTargetState((prev) => {
      const nextSeq = prev.seq + 1;
      return { seq: nextSeq, request: { frameId, seq: nextSeq } };
    });
  }, []);
  const clearFrameScroll = useCallback(() => {
    setScrollTargetState((prev) => (prev.request ? { seq: prev.seq, request: null } : prev));
  }, []);
  const initialFrameListScrollTop = initialNav.focus
    ? 0
    : (initialNav.saved?.frameListScrollTop ?? 0);
  const frameListScrollTopRef = useRef<number>(initialFrameListScrollTop);
  const [masterWidth, setMasterWidth] = useState<number>(readPersistedMasterWidth);
  const [resizingMaster, setResizingMaster] = useState(false);
  const masterDragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(
    null,
  );
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState<number | null>(null);
  const [stageMeasured, setStageMeasured] = useState(false);
  const [windowWidth, setWindowWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 0,
  );
  const narrowViewport =
    stageWidth !== null && stageWidth > 0
      ? stageWidth < SIDE_BY_SIDE_MIN_STAGE_WIDTH
      : windowWidth > 0
        ? windowWidth < 1200
        : false;
  const [gwMode, setGwMode] = useState<GatewaySubMode>(
    () => initialNav.focus?.gwMode ?? initialNav.saved?.gwMode ?? 'pdur',
  );
  const [gwSourceChannel, setGwSourceChannel] = useState<string>(() =>
    initialNav.focus?.gwRouteId
      ? (initialNav.focus.gwSourceChannel ?? 'ALL')
      : (initialNav.focus?.gwSourceChannel ?? initialNav.saved?.gwSourceChannel ?? 'ALL'),
  );
  const [gwTargetChannel, setGwTargetChannel] = useState<string>(() =>
    initialNav.focus?.gwRouteId
      ? (initialNav.focus.gwTargetChannel ?? 'ALL')
      : (initialNav.focus?.gwTargetChannel ?? initialNav.saved?.gwTargetChannel ?? 'ALL'),
  );
  const [gwSourcePduFilter, setGwSourcePduFilter] = useState<CommGatewaySourcePduFilter | null>(
    () => (initialNav.focus ? null : (initialNav.saved?.gwSourcePduFilter ?? null)),
  );
  const [gwSelectedRouteId, setGwSelectedRouteId] = useState<string | null>(
    () => initialNav.focus?.gwRouteId ?? initialNav.saved?.gwSelectedRouteId ?? null,
  );
  const [gwReturnContext, setGwReturnContext] = useState<GatewayLocateContext | null>(() =>
    initialNav.focus ? null : (initialNav.saved?.gwReturnContext ?? null),
  );
  const [matrixSavedFilters, setMatrixSavedFilters] = useState<CommMatrixSavedFilters | null>(() =>
    initialNav.focus ? null : (initialNav.saved?.matrixSavedFilters ?? null),
  );
  const [pendingRestoreFilterCheck, setPendingRestoreFilterCheck] = useState<{
    frameId: string;
    search: string;
    dirFilter: 'ALL' | 'TX' | 'RX';
  } | null>(() =>
    !initialNav.focus &&
    initialNav.saved?.matchedFrameId &&
    (Boolean(initialNav.saved.search.trim()) || initialNav.saved.dirFilter !== 'ALL')
      ? {
          frameId: initialNav.saved.matchedFrameId,
          search: initialNav.saved.search,
          dirFilter: initialNav.saved.dirFilter,
        }
      : null,
  );
  const equivDrafts = useEquivalentFieldDrafts();
  const hasProjection = Boolean(c.projection);
  const [extractSourceState, setExtractSourceState] = useState<
    Record<string, ExtractSourceLoadEntry>
  >({});
  const extractSourceStateRef = useRef<Record<string, ExtractSourceLoadEntry>>({});
  const [extractRetryNonce, setExtractRetryNonce] = useState(0);

  useEffect(() => {
    const syncViewport = () => {
      if (window.innerWidth > 0) setWindowWidth(window.innerWidth);
    };
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setStageWidth(w);
      setStageMeasured(true);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasProjection]);

  const extractSources = useMemo(() => {
    const sources = c.projection?.sources ?? [];
    if (!sources.length) return [];
    const candidates = sources.filter((src) => isCandidateExtractSource(src.path));
    return candidates.length
      ? candidates
      : sources.filter((src) => src.path.toLowerCase().endsWith('.arxml')).slice(0, 4);
  }, [c.projection?.sources]);

  useEffect(() => {
    const projection = c.projection;
    if (!c.native || !projection || !extractSources.length) return;
    const projectionFp = projection.inputFingerprint;
    const currentState = extractSourceStateRef.current;
    const pendingSources = extractSources.filter((src) => {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      if (dbcExtractMetaCache.has(cacheKey)) return false;
      const existing = currentState[cacheKey];
      if (!existing) return true;
      if (existing.status === 'loaded') return false;
      // Scope failure records to the projection fingerprint so a newer revision (R+1)
      // automatically retries once even if the ARXML sha256 is unchanged, while same-revision
      // genuine failures stay manual-retry-only with no loop (P2-6 / F8).
      return existing.fingerprint !== projectionFp;
    });
    if (!pendingSources.length) return;

    let cancelled = false;
    void (async () => {
      // Yield past the freshly committed frame list and post-commit toast/gateway/inspection
      // paints before fetching and time-sliced parsing of large Extract ARXML files begins.
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 260);
      });
      if (cancelled) return;
      const updates: Record<string, ExtractSourceLoadEntry> = {};
      for (const src of pendingSources) {
        const cacheKey = `${src.sourceId}:${src.sha256}`;
        try {
          const reply = await invoke('read_project_source', {
            fingerprint: projectionFp,
            sourceId: src.sourceId,
          });
          if (cancelled) return;
          // Yield a macrotask after IPC JSON deserialization of large Extract ARXML text
          // so WebKitGTK can deliver pending rAF/timer ticks before starting XML slicing.
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 8);
          });
          if (cancelled) return;
          const xml = reply?.value ?? '';
          const parsed: ParsedDbcExtractMeta = await parseDbcExtractMetadataFromArxmlAsync(xml, {
            budgetMs: 5,
            isCancelled: () => cancelled,
          });
          if (cancelled) return;
          dbcExtractMetaCache.set(cacheKey, parsed);
          updates[cacheKey] = { status: 'loaded', meta: parsed };
        } catch (error) {
          if (cancelled) return;
          updates[cacheKey] = {
            status: 'error',
            error: errorText(error),
            fingerprint: projectionFp,
          };
        }
      }
      if (!cancelled && Object.keys(updates).length) {
        // Yield before committing React transition so the final XML slice never shares a
        // main-thread turn with CommunicationView re-render and model rebuild.
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 8);
        });
        if (cancelled) return;
        startTransition(() => {
          setExtractSourceState((prev) => {
            const next = { ...prev, ...updates };
            extractSourceStateRef.current = next;
            return next;
          });
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [c.native, c.projection, extractSources, extractRetryNonce]);

  const retryExtractMeta = () => {
    const failedKeys = extractSources
      .map((src) => `${src.sourceId}:${src.sha256}`)
      .filter((key) => extractSourceStateRef.current[key]?.status === 'error');
    if (!failedKeys.length) return;
    setExtractSourceState((prev) => {
      const next = { ...prev };
      for (const key of failedKeys) delete next[key];
      extractSourceStateRef.current = next;
      return next;
    });
    setExtractRetryNonce((n) => n + 1);
  };

  const currentProjectionFpForExtract = c.projection?.inputFingerprint ?? '';
  const extractMetaError = useMemo<Text | null>(() => {
    if (!c.native || !c.projection) return null;
    for (const src of extractSources) {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      if (dbcExtractMetaCache.has(cacheKey)) continue;
      const entry = extractSourceState[cacheKey];
      if (entry?.status === 'error' && entry.fingerprint === currentProjectionFpForExtract) {
        return entry.error;
      }
    }
    return null;
  }, [c.native, c.projection, currentProjectionFpForExtract, extractSources, extractSourceState]);

  const extractMetaPending = Boolean(
    c.native &&
    c.projection &&
    extractSources.some((src) => {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      if (dbcExtractMetaCache.has(cacheKey)) return false;
      const entry = extractSourceState[cacheKey];
      if (!entry) return true;
      return entry.status === 'error' && entry.fingerprint !== currentProjectionFpForExtract;
    }),
  );

  const { scalingBySignal, frameMetaByFrame } = useMemo(() => {
    const mergedSignals = new Map<string, SignalScalingMeta>();
    const mergedFrames = new Map<string, FrameDbcMeta>();
    for (const src of extractSources) {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      const entry = extractSourceState[cacheKey];
      const hit =
        (entry?.status === 'loaded' ? entry.meta : undefined) ?? dbcExtractMetaCache.get(cacheKey);
      if (!hit) continue;
      for (const [key, value] of hit.signals.entries()) mergedSignals.set(key, value);
      for (const [key, value] of hit.frames.entries()) mergedFrames.set(key, value);
    }
    return { scalingBySignal: mergedSignals, frameMetaByFrame: mergedFrames };
  }, [extractSources, extractSourceState]);

  const marks = useMemo(
    () => buildCommErrorMarks(c.projection, c.integrationIssues),
    [c.projection, c.integrationIssues],
  );
  const comm = useMemo(
    () =>
      buildCommunicationModel(
        c.projection,
        c.integrationInspection,
        c.changes,
        marks,
        c.savedValues,
        scalingBySignal,
        frameMetaByFrame,
      ),
    [
      c.projection,
      c.integrationInspection,
      c.changes,
      marks,
      c.savedValues,
      scalingBySignal,
      frameMetaByFrame,
    ],
  );
  const hasNmOrCanSm = useMemo(() => hasNmOrCanSmObjects(c.projection), [c.projection]);
  const needFullNm = channelSubTab === 'nm';
  const diag = useMemo(
    () =>
      needFullNm ? buildDiagnosticsModel(c.projection, c.integrationInspection, c.changes) : null,
    [needFullNm, c.projection, c.integrationInspection, c.changes],
  );
  const nm = useMemo(
    () =>
      needFullNm || hasNmOrCanSm
        ? buildNetworkManagementModel(c.projection, c.integrationInspection, c.changes, comm, diag)
        : EMPTY_NM_MODEL,
    [needFullNm, hasNmOrCanSm, c.projection, c.integrationInspection, c.changes, comm, diag],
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
  const staticMockGatewayReady = Boolean(
    c.projectionStatus === 'idle' &&
    c.gatewayProjectionStatus === 'idle' &&
    c.gatewayProjection !== null,
  );
  const gatewayRevisionStale = Boolean(
    (c.gatewayProjectionFingerprint &&
      currentTargetFp &&
      c.gatewayProjectionFingerprint !== currentTargetFp) ||
    mainProjectionMismatch,
  );
  const gatewayLoadFailed =
    mainProjectionFailed || (c.gatewayProjectionStatus === 'error' && !gatewayRevisionStale);
  const gatewayLoading =
    !gatewayLoadFailed &&
    !staticMockGatewayReady &&
    (c.gatewayProjectionStatus === 'loading' ||
      gatewayRevisionStale ||
      (hasLiveNativeWorkspace &&
        (c.gatewayProjectionStatus !== 'ready' || c.gatewayProjection === null)));
  const gatewayNotReady = gatewayLoading || gatewayLoadFailed;
  const gatewayModel = useMemo(
    () =>
      gatewayNotReady
        ? {
            ...buildGatewayViewModel(null, null, null, comm.channels, []),
            projected: false,
            canAuthorPduR: false,
            canAuthorComGw: false,
          }
        : buildGatewayViewModel(
            c.gatewayProjection,
            c.projection,
            c.integrationInspection,
            comm.channels,
            comm.frames,
          ),
    [
      gatewayNotReady,
      c.gatewayProjection,
      c.projection,
      c.integrationInspection,
      comm.channels,
      comm.frames,
    ],
  );
  const objectPathById = useMemo(() => {
    const map = new Map<string, string>();
    for (const obj of c.projection?.objects ?? []) {
      map.set(obj.objectId, obj.path);
    }
    return map;
  }, [c.projection]);

  if (c.commFocus !== appliedCommFocus) {
    setAppliedCommFocus(c.commFocus);
    const focus = c.commFocus;
    if (focus) {
      setPendingRestoreFilterCheck(null);
      setGwReturnContext(null);
      setMatrixSavedFilters(null);
      setGwSourcePduFilter(null);
      const explicitChannel = resolveFocusChannelTab(focus);
      if (explicitChannel) {
        setChannelTab(explicitChannel);
      } else if (focus.frameId) {
        const matched = comm.frames.find((f) => f.id === focus.frameId);
        if (matched) setChannelTab(matched.channelId);
      }
      if (focus.subTab) {
        setChannelSubTab(focus.subTab);
      } else if (focus.frameId || focus.signalId) {
        setChannelSubTab('matrix');
      }
      if (focus.gwMode) {
        setGwMode(focus.gwMode);
      }
      if (focus.gwRouteId) {
        setGwSourceChannel(focus.gwSourceChannel ?? 'ALL');
        setGwTargetChannel(focus.gwTargetChannel ?? 'ALL');
        setGwSelectedRouteId(focus.gwRouteId);
      } else {
        if (focus.gwSourceChannel) {
          setGwSourceChannel(focus.gwSourceChannel);
        }
        if (focus.gwTargetChannel) {
          setGwTargetChannel(focus.gwTargetChannel);
        }
      }
      if (focus.frameId) {
        setSearch('');
        setDirFilter('ALL');
        setFramesCollapsed(false);
        setSelectedFrameId(focus.frameId);
        setSelectedSignalId(focus.signalId ?? null);
        setDetailTab('signals');
        setSelectedBitByte(null);
        requestFrameScroll(focus.frameId);
      } else if (focus.signalId) {
        setSearch('');
        setDirFilter('ALL');
        setFramesCollapsed(false);
        setSelectedSignalId(focus.signalId);
        setDetailTab('signals');
        setSelectedBitByte(null);
        clearFrameScroll();
      } else if (focus.channel) {
        setSearch('');
        setDirFilter('ALL');
        setSelectedFrameId(null);
        setSelectedSignalId(null);
        setSelectedBitByte(null);
        clearFrameScroll();
      }
    }
  }

  const linChannels = useMemo(() => c.linProjection?.channels ?? [], [c.linProjection]);
  const requestedLinPath = channelTab.startsWith('lin:') ? channelTab.slice(4) : null;
  const requestedChannel = channelTab;
  const requestedFrameId = selectedFrameId;
  const requestedSignalId = selectedSignalId;

  const explicitLinRequestPath = requestedLinPath;
  const explicitLinRequest = Boolean(explicitLinRequestPath);

  const resolvedRequestedLinTab = requestedLinPath
    ? (linChannels.find(
        (ch) => ch.linIfChannelPath === requestedLinPath || ch.channelKey === requestedLinPath,
      )?.linIfChannelPath ?? null)
    : requestedChannel.startsWith('lin:')
      ? (linChannels.find((ch) => `lin:${ch.linIfChannelPath}` === requestedChannel)
          ?.linIfChannelPath ?? null)
      : null;

  const explicitLinUnmatched = explicitLinRequest && !resolvedRequestedLinTab;
  const explicitLinLoading = explicitLinUnmatched && c.linProjectionStatus === 'loading';

  const resolvedDirectChannel = explicitLinUnmatched
    ? null
    : resolvedRequestedLinTab
      ? `lin:${resolvedRequestedLinTab}`
      : requestedChannel === 'GW'
        ? 'GW'
        : (comm.channels.find((ch) => ch.id === requestedChannel)?.id ??
          comm.channels.find((ch) => ch.name === requestedChannel)?.id ??
          comm.channels.find((ch) => ch.name.toLowerCase() === requestedChannel.toLowerCase())
            ?.id ??
          null);

  const resolvedRequestedChannel =
    resolvedDirectChannel ??
    (!explicitLinUnmatched && requestedFrameId
      ? (comm.frames.find((f) => f.id === requestedFrameId)?.channelId ?? null)
      : null);

  const activeChannelTab = explicitLinUnmatched
    ? ''
    : (resolvedRequestedChannel ??
      (comm.channels.length > 0
        ? comm.channels[0].id
        : linChannels.length > 0
          ? `lin:${linChannels[0]!.linIfChannelPath}`
          : ''));

  const activeLinChannel = activeChannelTab.startsWith('lin:')
    ? (linChannels.find((ch) => `lin:${ch.linIfChannelPath}` === activeChannelTab) ?? null)
    : null;
  const activeChannel = activeLinChannel
    ? null
    : (comm.channels.find((ch) => ch.id === activeChannelTab) ?? null);
  const activeChannelNm = activeChannel ? (nm.byChannelId[activeChannel.id] ?? null) : null;
  const effectiveSubTab: 'matrix' | 'nm' = channelSubTab;

  const trimmedSearch = search.trim().toLowerCase();
  const hasSearch = trimmedSearch.length > 0;
  const frameSearchIndex = useMemo(() => {
    if (!hasSearch) return null;
    return comm.frames.map((frame) => ({
      frame,
      haystack: [
        frame.name,
        frame.comment ?? '',
        frame.canIdDisplay,
        frame.canIdRaw,
        formatDecIdentifier(frame.canIdRaw),
        ...frame.signals.flatMap((sig) => [
          sig.name,
          sig.signalGroupName ?? '',
          sig.comment ?? '',
          ...sig.valueDescriptions.map((vd) => vd.description),
        ]),
      ]
        .join(' ')
        .toLowerCase(),
    }));
  }, [comm.frames, hasSearch]);

  const filteredFrames = useMemo(() => {
    if (activeChannelTab === 'GW') return [];
    const out: CommFrameView[] = [];
    if (!trimmedSearch || !frameSearchIndex) {
      for (let i = 0; i < comm.frames.length; i += 1) {
        const frame = comm.frames[i];
        if (frame.channelId !== activeChannelTab) continue;
        if (dirFilter !== 'ALL' && frame.direction !== dirFilter) continue;
        out.push(frame);
      }
      return out;
    }
    for (let i = 0; i < frameSearchIndex.length; i += 1) {
      const entry = frameSearchIndex[i];
      const frame = entry.frame;
      if (frame.channelId !== activeChannelTab) continue;
      if (dirFilter !== 'ALL' && frame.direction !== dirFilter) continue;
      if (!entry.haystack.includes(trimmedSearch)) continue;
      out.push(frame);
    }
    return out;
  }, [comm.frames, frameSearchIndex, activeChannelTab, dirFilter, trimmedSearch]);

  if (c.projection && pendingRestoreFilterCheck) {
    setPendingRestoreFilterCheck(null);
    if (
      activeChannelTab !== 'GW' &&
      !activeLinChannel &&
      filteredFrames.length === 0 &&
      !comm.frames.some((f) => f.id === pendingRestoreFilterCheck.frameId) &&
      comm.frames.some((f) => f.channelId === activeChannelTab)
    ) {
      setMatrixSavedFilters({
        search: pendingRestoreFilterCheck.search,
        dirFilter: pendingRestoreFilterCheck.dirFilter,
        targetLabel: pendingRestoreFilterCheck.search.trim() || pendingRestoreFilterCheck.dirFilter,
      });
      setSearch('');
      setDirFilter('ALL');
      setSelectedFrameId(null);
      clearFrameScroll();
    }
  }

  const effectiveGwSourceChannel =
    gwSourceChannel === 'ALL' || comm.channels.some((ch) => ch.id === gwSourceChannel)
      ? gwSourceChannel
      : 'ALL';
  const effectiveGwTargetChannel =
    gwTargetChannel === 'ALL' || comm.channels.some((ch) => ch.id === gwTargetChannel)
      ? gwTargetChannel
      : 'ALL';
  const effectiveGwSourcePduFilter = useMemo(() => {
    if (!gwSourcePduFilter) return null;
    if (!comm.channels.some((ch) => ch.id === gwSourcePduFilter.channelId)) return null;
    const frameExists = comm.frames.some((f) => {
      if (f.channelId !== gwSourcePduFilter.channelId) return false;
      const canIfPath = (f.objectId ? objectPathById.get(f.objectId) : null) ?? f.id;
      return canIfPath === gwSourcePduFilter.canIfPduPath;
    });
    if (frameExists) return gwSourcePduFilter;
    if (gatewayModel.projected) {
      const routeMatches =
        gatewayModel.pdurRoutes.some(
          (r) => r.sourceEndpoint?.canIfPduPath === gwSourcePduFilter.canIfPduPath,
        ) ||
        gatewayModel.comMappings.some(
          (m) => m.sourceSignal?.canIfPduPath === gwSourcePduFilter.canIfPduPath,
        );
      if (routeMatches) return gwSourcePduFilter;
    }
    return null;
  }, [gwSourcePduFilter, comm.channels, comm.frames, objectPathById, gatewayModel]);

  const effectiveGwSelectedRouteId = useMemo(() => {
    if (!gwSelectedRouteId) return null;
    if (!gatewayModel.projected) return gwSelectedRouteId;
    if (gwMode === 'pdur') {
      return gatewayModel.pdurRoutes.some((r) => r.path === gwSelectedRouteId)
        ? gwSelectedRouteId
        : null;
    }
    if (gwMode === 'com') {
      return gatewayModel.comMappings.some((m) => m.path === gwSelectedRouteId)
        ? gwSelectedRouteId
        : null;
    }
    return null;
  }, [gwSelectedRouteId, gatewayModel, gwMode]);

  const effectiveGwReturnContext = useMemo(() => {
    if (!gwReturnContext) return null;
    const srcValid =
      gwReturnContext.sourceChannel === 'ALL' ||
      comm.channels.some((ch) => ch.id === gwReturnContext.sourceChannel);
    const dstValid =
      gwReturnContext.targetChannel === 'ALL' ||
      comm.channels.some((ch) => ch.id === gwReturnContext.targetChannel);
    if (!srcValid || !dstValid) return null;
    if (gwReturnContext.selectedId && gatewayModel.projected) {
      const routeExists =
        gwReturnContext.gwMode === 'pdur'
          ? gatewayModel.pdurRoutes.some((r) => r.path === gwReturnContext.selectedId)
          : gwReturnContext.gwMode === 'com'
            ? gatewayModel.comMappings.some((m) => m.path === gwReturnContext.selectedId)
            : true;
      if (!routeExists) return null;
    }
    return gwReturnContext;
  }, [gwReturnContext, comm.channels, gatewayModel]);

  const pendingDbcAmbiguousRx = c.dbcPostCreateHandoff?.kind === 'ambiguous-rx';

  const activeFrame: CommFrameView | null = pendingDbcAmbiguousRx
    ? null
    : (filteredFrames.find((f) => f.id === requestedFrameId) ??
      (c.commFocus?.frameId ? comm.frames.find((f) => f.id === c.commFocus?.frameId) : undefined) ??
      filteredFrames[0] ??
      null);

  const matchedFrameId = filteredFrames.length > 0 ? (activeFrame?.id ?? null) : null;

  const explicitSignalSelected = Boolean(
    activeFrame && requestedSignalId && activeFrame.signals.some((s) => s.id === requestedSignalId),
  );

  const activeSignal: CommSignalView | null =
    !pendingDbcAmbiguousRx && activeFrame
      ? (activeFrame.signals.find((s) => s.id === requestedSignalId) ??
        activeFrame.signals[0] ??
        null)
      : null;

  useEffect(() => {
    if (!c.projection) return;
    navMemory.markCommFocusConsumed(navProjectKey, c.commFocus);
    navMemory.setCommunication(navProjectKey, {
      draftOrder: draftOrder.current.map((change) => new WeakRef(change)),
      lastRejection:
        c.notice?.rejected && draftOrder.current.length ? new WeakRef(c.notice) : undefined,
      channelTab: activeChannelTab || channelTab,
      channelSubTab,
      selectedFrameId: activeFrame?.id ?? selectedFrameId,
      matchedFrameId,
      selectedSignalId,
      detailTab,
      selectedBitByte,
      frameListScrollTop: frameListScrollTopRef.current,
      search,
      dirFilter,
      idRadix,
      framesCollapsed,
      gwMode,
      gwSourceChannel: effectiveGwSourceChannel,
      gwTargetChannel: effectiveGwTargetChannel,
      gwSourcePduFilter: effectiveGwSourcePduFilter,
      gwSelectedRouteId: effectiveGwSelectedRouteId,
      matrixSavedFilters,
      gwReturnContext: effectiveGwReturnContext,
    });
  }, [
    c.projection,
    c.commFocus,
    c.changes,
    c.notice,
    navMemory,
    navProjectKey,
    activeChannelTab,
    channelTab,
    channelSubTab,
    activeFrame?.id,
    selectedFrameId,
    matchedFrameId,
    selectedSignalId,
    detailTab,
    selectedBitByte,
    search,
    dirFilter,
    idRadix,
    framesCollapsed,
    gwMode,
    effectiveGwSourceChannel,
    effectiveGwTargetChannel,
    effectiveGwSourcePduFilter,
    effectiveGwSelectedRouteId,
    matrixSavedFilters,
    effectiveGwReturnContext,
  ]);

  const getInitialFrameListScrollTop = useCallback(() => frameListScrollTopRef.current, []);

  const handleScrollTargetConsumed = useCallback((seq: number) => {
    setScrollTargetState((prev) =>
      prev.request && prev.request.seq === seq ? { seq: prev.seq, request: null } : prev,
    );
  }, []);

  const handleFrameListScrollTopChange = useCallback(
    (nextScrollTop: number) => {
      frameListScrollTopRef.current = nextScrollTop;
      if (c.projection) {
        navMemory.patchCommunication(navProjectKey, {
          frameListScrollTop: nextScrollTop,
        });
      }
    },
    [c.projection, navMemory, navProjectKey],
  );

  const chooseChannelTab = (tab: string) => {
    if (c.commFocus) c.setCommFocus(null);
    clearFrameScroll();
    if (tab !== activeChannelTab) {
      setSelectedFrameId(null);
      setSelectedSignalId(null);
      setSelectedBitByte(null);
      setGwReturnContext(null);
      setMatrixSavedFilters(null);
      if (tab !== 'GW') {
        frameListScrollTopRef.current = 0;
      }
    }
    setChannelTab(tab);
  };

  const openGatewayForRxFrame = (frame: CommFrameView) => {
    if (c.commFocus) c.setCommFocus(null);
    clearFrameScroll();
    const canIfPath = (frame.objectId ? objectPathById.get(frame.objectId) : null) ?? frame.id;
    const hasPduR = gatewayModel.pdurRoutes.some(
      (r) => r.sourceEndpoint?.canIfPduPath === canIfPath,
    );
    const hasCom = gatewayModel.comMappings.some((m) => m.sourceSignal?.canIfPduPath === canIfPath);
    const preferredMode: GatewaySubMode = hasPduR
      ? 'pdur'
      : hasCom || frame.signals.length > 0
        ? 'com'
        : 'pdur';
    setGwMode(preferredMode);
    setGwSourceChannel(frame.channelId);
    setGwTargetChannel('ALL');
    setGwSourcePduFilter({
      canIfPduPath: canIfPath,
      frameName: frame.name,
      channelId: frame.channelId,
    });
    setGwSelectedRouteId(null);
    setGwReturnContext(null);
    setMatrixSavedFilters(null);
    setChannelTab('GW');
  };

  const locateMatrixFromGateway = (
    target: { channelId: string; canIfPduPath?: string | null; signalPath?: string | null },
    returnCtx: GatewayLocateContext,
  ) => {
    if (c.commFocus) c.setCommFocus(null);
    const matchedFrame = comm.frames.find((frame) => {
      if (frame.channelId !== target.channelId) return false;
      const framePath = frame.objectId ? objectPathById.get(frame.objectId) : null;
      if (
        target.canIfPduPath &&
        (framePath === target.canIfPduPath || frame.id === target.canIfPduPath)
      ) {
        return true;
      }
      if (target.signalPath && frame.signals.some((s) => s.comSignalPath === target.signalPath)) {
        return true;
      }
      return false;
    });

    const hadFilters = Boolean(search.trim()) || dirFilter !== 'ALL';
    if (matchedFrame && hadFilters) {
      setMatrixSavedFilters({
        search,
        dirFilter,
        targetLabel: matchedFrame.name,
      });
      setSearch('');
      setDirFilter('ALL');
    } else {
      setMatrixSavedFilters(null);
    }

    setGwReturnContext(returnCtx);
    setChannelTab(target.channelId);
    setChannelSubTab('matrix');
    setFramesCollapsed(false);
    if (matchedFrame) {
      setSelectedFrameId(matchedFrame.id);
      setDetailTab('signals');
      setSelectedBitByte(null);
      requestFrameScroll(matchedFrame.id);
      if (target.signalPath) {
        const matchedSig = matchedFrame.signals.find((s) => s.comSignalPath === target.signalPath);
        setSelectedSignalId(matchedSig ? matchedSig.id : null);
      } else {
        setSelectedSignalId(null);
      }
    }
  };

  const returnToGatewayFromMatrix = () => {
    if (!effectiveGwReturnContext) return;
    clearFrameScroll();
    if (matrixSavedFilters) {
      setSearch(matrixSavedFilters.search);
      setDirFilter(matrixSavedFilters.dirFilter);
      setMatrixSavedFilters(null);
    }
    setGwMode(effectiveGwReturnContext.gwMode);
    setGwSourceChannel(effectiveGwReturnContext.sourceChannel);
    setGwTargetChannel(effectiveGwReturnContext.targetChannel);
    setGwSelectedRouteId(effectiveGwReturnContext.selectedId);
    setGwReturnContext(null);
    setChannelTab('GW');
  };

  const chooseChannelSubTab = (subTab: 'matrix' | 'nm') => {
    setChannelTab(activeChannelTab);
    setChannelSubTab(subTab);
    if (c.commFocus) c.setCommFocus(null);
  };

  const chooseFrame = (frame: CommFrameView) => {
    clearFrameScroll();
    if (c.dbcPostCreateHandoff?.kind === 'ambiguous-rx') {
      c.setDbcPostCreateHandoff?.(null);
    }
    setChannelTab(activeChannelTab);
    setChannelSubTab(effectiveSubTab);
    setSelectedFrameId(frame.id);
    if (!frame.signals.some((s) => s.id === requestedSignalId)) {
      setSelectedSignalId(null);
    }
    if (c.commFocus) c.setCommFocus(null);
  };

  const chooseSignal = (signalId: string) => {
    if (c.dbcPostCreateHandoff?.kind === 'ambiguous-rx') {
      c.setDbcPostCreateHandoff?.(null);
    }
    setChannelTab(activeChannelTab);
    setChannelSubTab(effectiveSubTab);
    if (activeFrame) setSelectedFrameId(activeFrame.id);
    setSelectedSignalId(signalId);
    if (c.commFocus) c.setCommFocus(null);
  };

  const editBlocked = Boolean(c.actionReason('prepare-change')) && !c.busy;
  const canExportDbc = !c.disabled && Boolean(c.workspace);
  const exportDbcReasonText = !c.workspace
    ? t('editor.comm.exportDbcDisabledNoProject')
    : c.disabled
      ? t('editor.comm.exportDbcDisabledBackend')
      : undefined;
  const hasStagedDrafts = c.unapplied || c.changes.length > 0 || c.integrationUnapplied;
  const dbcActionReason = !c.workspace
    ? message('shell.reason.noProject')
    : c.busy
      ? composedMessage('shell.busy', { operation: c.busy })
      : c.disabled
        ? message('shell.reason.backend')
        : hasStagedDrafts
          ? message('shell.reason.draft')
          : c.integrationInspection?.layers
            ? message('shell.reason.layeredDbc')
            : null;
  const dbcActionReasonText = dbcActionReason ? text(dbcActionReason) : undefined;
  const ldfActionReason = !c.workspace
    ? message('shell.reason.noProject')
    : c.busy
      ? composedMessage('shell.busy', { operation: c.busy })
      : c.disabled
        ? message('shell.reason.backend')
        : hasStagedDrafts
          ? message('shell.reason.draft')
          : null;
  const ldfActionReasonText = ldfActionReason ? text(ldfActionReason) : undefined;
  const activeChannelUnresolved = Boolean(activeChannel?.identityUnresolved);
  const activeChannelDbcReasonText =
    dbcActionReasonText ??
    (activeChannelUnresolved ? t('editor.comm.channelUnresolvedReason') : undefined);
  const openUnifiedDbcDialog = () => {
    if (activeChannel && activeChannelTab !== 'GW') {
      if (activeChannel.identityUnresolved) return;
      void c.openDbcDeltaUpdate(
        activeChannel.clusterPath || activeChannel.name || activeChannel.id,
        'delta',
      );
    } else {
      void c.openDbcDeltaUpdate(undefined, 'add');
    }
  };
  const openAddChannelDialog = () => {
    void c.openDbcDeltaUpdate(undefined, 'add');
  };
  const requestRemoveChannel = (ch: CommChannelInfo, idx: number) => {
    if (dbcActionReason || ch.identityUnresolved) return;
    const adjacent =
      ch.id === activeChannelTab
        ? (comm.channels[idx + 1] ?? comm.channels[idx - 1] ?? null)
        : (activeChannel ?? null);
    void c.openCanChannelRemoval({
      id: ch.id,
      name: ch.name,
      clusterPath: ch.clusterPath,
      physicalChannelPath: ch.physicalChannelPath,
      adjacentChannel: adjacent ? adjacent.name || adjacent.id : null,
      ...(ch.identityUnresolved ? { identityUnresolved: true } : {}),
    });
  };

  const jumpToEcucTree = () => {
    const targetId =
      activeSignal?.objectId ??
      activeFrame?.comPduObjectId ??
      activeFrame?.objectId ??
      c.projection?.objects.find(
        (obj) =>
          obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
          (obj.shortName === 'Com' || obj.definitionId?.endsWith('/Com')),
      )?.objectId ??
      null;
    if (targetId) void c.selectObject(targetId);
    else c.openDocument({ kind: 'configuration' });
  };

  const handleFieldKeyDown = (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => {
    const staged = findStagedChange(c.changes, fieldId);
    const hasDraft = equivDrafts.has(fieldId);
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && (staged || hasDraft)) {
      event.preventDefault();
      event.stopPropagation();
      equivDrafts.clear(fieldId);
      if (staged) c.discardChanges(fieldId);
      return;
    }
    if (event.key === 'Enter' && (staged || hasDraft)) {
      event.preventDefault();
      equivDrafts.clear(fieldId);
      if (staged) void c.applyField(fieldId);
    }
  };

  const clampMasterWidth = (width: number) =>
    Math.max(MIN_MASTER_WIDTH, Math.min(MAX_MASTER_WIDTH, Math.round(width)));

  const showingMatrix = Boolean(
    activeChannelTab !== 'GW' &&
    !explicitLinLoading &&
    !explicitLinUnmatched &&
    !activeLinChannel &&
    activeChannel &&
    effectiveSubTab === 'matrix',
  );

  // stageChange replaces a field in place. Keep unchanged draft objects in edit
  // order and append only new or replaced fields, without reordering the batch.
  useLayoutEffect(() => {
    const pending = new Set(
      c.changes.filter((change) => comm.stagedChangeIds.has(change.changeId)),
    );
    const retained = draftOrder.current.filter((change) => pending.delete(change));
    draftOrder.current = [...retained, ...pending];
  }, [c.changes, comm.stagedChangeIds]);

  // Submitting an older draft can reject it without changing the draft itself.
  useLayoutEffect(() => {
    if (!c.notice?.rejected || !c.notice.fieldId) return;
    // Returning to an existing rejection must not promote it over a more recent edit.
    if (initialNav.saved?.lastRejection?.deref() === c.notice) return;
    const rejected = findStagedChange(draftOrder.current, c.notice.fieldId);
    if (rejected) {
      draftOrder.current = [
        ...draftOrder.current.filter((change) => change !== rejected),
        rejected,
      ];
    }
  }, [c.notice, initialNav]);

  // The shell listens on window. Consume only drafts owned by this matrix,
  // leaving text editing, modal shortcuts and applied history to their owners.
  const undoMatrixDraft = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      event.code !== 'KeyZ' ||
      document.querySelector(
        '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
      )
    )
      return;
    const editing = (target: EventTarget | null) =>
      target instanceof Element &&
      target.closest(
        'input, textarea, select, [role="combobox"], [contenteditable]:not([contenteditable="false"])',
      );
    if (editing(event.target) || editing(document.activeElement)) return;
    const discard = c.commands.find((command) => command.id === 'discard-changes');
    const latest = draftOrder.current.at(-1);
    if (!latest || !discard || discard.reason || c.busy) return;
    event.preventDefault();
    c.discardChanges(latest.changeId);
  });
  const hasMatrixDraft = showingMatrix && comm.stagedChangeIds.size > 0;
  useEffect(() => {
    if (!hasMatrixDraft) return;
    const handleUndo = (event: globalThis.KeyboardEvent) => undoMatrixDraft(event);
    document.addEventListener('keydown', handleUndo);
    return () => document.removeEventListener('keydown', handleUndo);
  }, [hasMatrixDraft]);

  if (!c.projection) {
    if (c.projectionStatus === 'error') {
      return (
        <div className="document-page stage-fluid comm-stage" data-testid="communication-view">
          <PageHeader as="h1" className="comm-page-header" title={t('editor.comm.title')} />
          <Banner
            tone="error"
            className="gw-notice-strip is-error"
            data-testid="comm-projection-error-banner"
          >
            <div className="gw-notice-main">
              <AlertTriangle size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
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
                icon={<RefreshCw size={iconSize.inline - 2} />}
                disabled={Boolean(c.busy)}
                data-testid="comm-projection-retry-btn"
                onClick={() => void c.loadGatewayProjection({ force: true })}
              >
                {t('action.retryRead')}
              </Button>
            </div>
          </Banner>
        </div>
      );
    }
    return (
      <div className="document-page stage-fluid">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  const stackSummary = [
    nm.hasCanNm || nm.hasOsekNm || nm.hasCanSm
      ? [
          'Com',
          nm.hasCanNm ? 'CanNm' : null,
          nm.hasOsekNm ? 'OsekNm' : null,
          'CanSM',
          'PduR',
          'CanIf',
          'Can',
        ]
          .filter(Boolean)
          .join(' · ')
      : 'Com · PduR · CanIf · Can',
    linChannels.length > 0 ? 'LinSM · LinIf · Lin' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      ref={stageRef}
      className={`document-page stage-fluid comm-stage${showingMatrix ? ' is-matrix-layout' : ''}`}
      data-testid="communication-view"
    >
      <PageHeader
        as="h1"
        className="comm-page-header"
        title={t('editor.comm.title')}
        meta={<Badge tone="info">{stackSummary}</Badge>}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              icon={<FileUp size={iconSize.inline} />}
              data-testid="comm-dbc-delta-btn"
              disabled={Boolean(activeChannelDbcReasonText)}
              disabledReason={activeChannelDbcReasonText}
              title={activeChannelDbcReasonText}
              onClick={openUnifiedDbcDialog}
            >
              {t('action.dbcDeltaUpdate')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<FileUp size={iconSize.inline} />}
              data-testid="comm-import-ldf-btn"
              disabled={Boolean(ldfActionReason)}
              disabledReason={ldfActionReasonText}
              title={ldfActionReasonText}
              onClick={() => c.openLdfImport()}
            >
              {t('action.importLdf')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<Download size={iconSize.inline} />}
              disabled={!canExportDbc}
              disabledReason={exportDbcReasonText}
              title={exportDbcReasonText}
              onClick={() => void c.previewExportDbc()}
            >
              {t('editor.comm.exportChannelDbc')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<FolderTree size={iconSize.inline} />}
              onClick={jumpToEcucTree}
            >
              {t('editor.views.openInEcuc')}
            </Button>
          </>
        }
      />

      {mainProjectionFailed && activeChannelTab !== 'GW' ? (
        <Banner
          tone="error"
          className="gw-notice-strip is-error"
          data-testid="comm-projection-error-banner"
        >
          <div className="gw-notice-main">
            <AlertTriangle size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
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
              icon={<RefreshCw size={iconSize.inline - 2} />}
              disabled={Boolean(c.busy)}
              data-testid="comm-projection-retry-btn"
              onClick={() => void c.loadGatewayProjection({ force: true })}
            >
              {t('action.retryRead')}
            </Button>
          </div>
        </Banner>
      ) : null}

      {/* Channel Tabs + Gateway Tab */}
      <div className="comm-tab-strip">
        <div
          className="comm-tab-list"
          role="tablist"
          aria-label={t('editor.comm.channelTabs')}
          data-allow-hscroll="true"
        >
          {comm.channels.map((ch, idx) => {
            const channelActionReasonText =
              dbcActionReasonText ??
              (ch.identityUnresolved ? t('editor.comm.channelUnresolvedReason') : undefined);
            return (
              <ContextMenu.Root key={ch.id}>
                <ContextMenu.Trigger asChild>
                  <Button
                    variant="ghost"
                    size="md"
                    role="tab"
                    aria-selected={activeChannelTab === ch.id}
                    data-testid={`comm-channel-tab-${ch.name}`}
                    data-channel-id={ch.id}
                    data-channel-unresolved={ch.identityUnresolved ? 'true' : undefined}
                    className={`comm-tab-btn${activeChannelTab === ch.id ? ' active' : ''}`}
                    onClick={() => chooseChannelTab(ch.id)}
                  >
                    <span className="comm-tab-name">{ch.name}</span>
                    <span className="comm-tab-meta mono">
                      {ch.fdEnabled ? `FD ${ch.maxDlc}B` : `Classic ${ch.maxDlc}B`} ·{' '}
                      {ch.frameCount}
                    </span>
                    {ch.hasConflict ? (
                      <Badge tone="error" emphasis="inline">
                        {t('editor.comm.conflictBadge')}
                      </Badge>
                    ) : null}
                  </Button>
                </ContextMenu.Trigger>
                <ContextMenu.Portal>
                  <ContextMenu.Content
                    className="menu-popup"
                    loop
                    data-testid={`comm-channel-context-menu-${ch.name}`}
                  >
                    <ContextMenu.Item
                      className="menu-item"
                      disabled={Boolean(channelActionReasonText)}
                      title={channelActionReasonText}
                      data-testid={`comm-channel-menu-delta-${ch.name}`}
                      onSelect={() => {
                        if (!channelActionReasonText) {
                          void c.openDbcDeltaUpdate(ch.clusterPath || ch.name || ch.id, 'delta');
                        }
                      }}
                    >
                      <span>{t('action.dbcDeltaUpdate')}</span>
                    </ContextMenu.Item>
                    <ContextMenu.Separator />
                    <ContextMenu.Item
                      className="menu-item comm-menu-item-danger"
                      disabled={Boolean(channelActionReasonText)}
                      title={channelActionReasonText}
                      data-testid={`comm-channel-menu-remove-${ch.name}`}
                      onSelect={() => {
                        if (!channelActionReasonText) requestRemoveChannel(ch, idx);
                      }}
                    >
                      <span className="comm-menu-item-label">
                        <Trash2 size={iconSize.inline} aria-hidden="true" />
                        <span>{t('action.removeCanChannel')}</span>
                      </span>
                    </ContextMenu.Item>
                    {channelActionReasonText ? (
                      <small data-testid="comm-channel-menu-disabled-reason">
                        {channelActionReasonText}
                      </small>
                    ) : null}
                  </ContextMenu.Content>
                </ContextMenu.Portal>
              </ContextMenu.Root>
            );
          })}
          {linChannels.map((linCh) => {
            const linTabId = `lin:${linCh.linIfChannelPath}`;
            const selected = activeChannelTab === linTabId;
            return (
              <Button
                key={linTabId}
                variant="ghost"
                size="md"
                role="tab"
                aria-selected={selected}
                data-testid={`comm-lin-channel-tab-${linCh.shortName}`}
                className={`comm-tab-btn${selected ? ' active' : ''}`}
                onClick={() => chooseChannelTab(linTabId)}
              >
                <span className="comm-tab-name">{linCh.shortName}</span>
                <span className="comm-tab-meta mono">LIN · {linCh.frames.length}</span>
              </Button>
            );
          })}
          <Button
            variant="ghost"
            size="sm"
            icon={<Plus size={iconSize.inline} />}
            className="comm-add-channel-btn"
            data-testid="comm-add-channel-btn"
            disabled={Boolean(dbcActionReason)}
            disabledReason={dbcActionReasonText}
            title={dbcActionReasonText}
            onClick={openAddChannelDialog}
          >
            {t('editor.comm.addChannel')}
          </Button>
          <span className="comm-tab-divider" aria-hidden="true" />
          <Button
            variant="ghost"
            size="md"
            role="tab"
            aria-selected={activeChannelTab === 'GW'}
            data-testid="comm-channel-tab-GW"
            className={`comm-tab-btn${activeChannelTab === 'GW' ? ' active' : ''}`}
            onClick={() => chooseChannelTab('GW')}
          >
            <span className="comm-tab-name">{t('editor.comm.gatewayTab')}</span>
            <span className="comm-tab-meta mono">
              {gatewayLoadFailed
                ? t('editor.arch.loadErrorState')
                : gatewayLoading
                  ? t('editor.arch.loadingState')
                  : !gatewayModel.projected
                    ? t('editor.comm.gatewayUnprojected')
                    : gatewayModel.pdurCount > 0 || gatewayModel.comMappingCount > 0
                      ? t('editor.comm.gatewaySplitCount', {
                          pdur: gatewayModel.pdurCount,
                          com: gatewayModel.comMappingCount,
                        })
                      : t('editor.comm.routeCount', { count: gatewayModel.otherCount })}
            </span>
          </Button>
        </div>
        <span className="comm-channel-bitrate mono">
          {activeChannel
            ? channelBitrateSummary(activeChannel)
            : activeLinChannel
              ? activeLinChannel.baudrate != null
                ? `LIN · ${activeLinChannel.baudrate} bps`
                : 'LIN'
              : comm.channels.map((ch) => ch.id).join(' ↔ ') || 'PduR'}
        </span>
      </div>

      {activeChannelTab === 'GW' ? (
        <CommunicationGatewayPanel
          controller={c}
          model={gatewayModel}
          loading={gatewayLoading}
          loadFailed={gatewayLoadFailed}
          idRadix={idRadix}
          gwMode={gwMode}
          onChangeGwMode={(next) => {
            setGwMode(next);
            setGwSelectedRouteId(null);
          }}
          sourceChannelFilter={effectiveGwSourceChannel}
          onChangeSourceChannel={(ch) => {
            setGwSourceChannel(ch);
            setGwSelectedRouteId(null);
          }}
          targetChannelFilter={effectiveGwTargetChannel}
          onChangeTargetChannel={(ch) => {
            setGwTargetChannel(ch);
            setGwSelectedRouteId(null);
          }}
          sourcePduFilter={effectiveGwSourcePduFilter}
          onClearSourcePduFilter={() => setGwSourcePduFilter(null)}
          selectedRouteId={effectiveGwSelectedRouteId}
          onSelectRouteId={setGwSelectedRouteId}
          onLocateMatrix={locateMatrixFromGateway}
          onOpenAddChannel={openAddChannelDialog}
          dbcActionReasonText={dbcActionReasonText}
        />
      ) : explicitLinLoading ? (
        <Card className="comm-zero-channels" data-testid="comm-lin-loading" role="status">
          <h2 className="comm-zero-channels-title">{t('editor.comm.linLoadingTitle')}</h2>
        </Card>
      ) : explicitLinUnmatched ? (
        <Card className="comm-zero-channels" data-testid="comm-lin-missing" role="status">
          <h2 className="comm-zero-channels-title">{t('editor.comm.linMissingTitle')}</h2>
          <p className="comm-zero-channels-hint">
            {t('editor.comm.linMissingHint', { path: explicitLinRequestPath ?? '' })}
          </p>
          <div className="comm-zero-actions">
            <Button
              variant="primary"
              className="comm-zero-add-btn"
              data-testid="comm-lin-reset-focus"
              onClick={() => {
                setChannelTab('');
                c.setCommFocus(null);
              }}
            >
              {t('editor.comm.linChooseOther')}
            </Button>
          </div>
        </Card>
      ) : activeLinChannel ? (
        <LinChannelPane
          key={activeLinChannel.linIfChannelPath}
          controller={c}
          channel={activeLinChannel}
          initialSubTab={c.commFocus?.linSubTab}
          initialFramePath={c.commFocus?.linFramePath ?? null}
          initialSchedulePath={c.commFocus?.linSchedulePath ?? null}
          focusRequestId={c.commFocus?.requestId ?? null}
        />
      ) : !activeChannel ? (
        <Card className="comm-zero-channels" data-testid="comm-zero-channels">
          <h2 className="comm-zero-channels-title">{t('editor.comm.zeroChannelsTitle')}</h2>
          <p
            className="comm-zero-channels-hint"
            data-copy-role="standing"
            data-copy-key="editor.comm.zeroChannelsHint"
          >
            {t('editor.comm.zeroChannelsHint')}
          </p>
          <div className="comm-zero-actions">
            <Button
              variant="primary"
              icon={<Plus size={iconSize.inline} />}
              className="comm-zero-add-btn"
              data-testid="comm-zero-add-channel-btn"
              disabled={Boolean(dbcActionReason)}
              disabledReason={dbcActionReasonText}
              title={dbcActionReasonText}
              onClick={openAddChannelDialog}
            >
              {t('editor.comm.zeroChannelsAddAction')}
            </Button>
            <Button
              variant="secondary"
              icon={<FileUp size={iconSize.inline} />}
              className="comm-zero-add-btn"
              data-testid="comm-zero-import-ldf-btn"
              disabled={Boolean(ldfActionReason)}
              disabledReason={ldfActionReasonText}
              title={ldfActionReasonText}
              onClick={() => c.openLdfImport()}
            >
              {t('action.importLdf')}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          {/* Channel Sub-View Switcher: Signal Matrix | Network Management & Bus-Off */}
          <div className="comm-subtab-row">
            <div
              className="seg-group"
              role="tablist"
              aria-label={t('editor.comm.nm.subTabAria')}
              data-testid="comm-subtab-switcher"
            >
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={effectiveSubTab === 'matrix'}
                className={`seg-btn${effectiveSubTab === 'matrix' ? ' active' : ''}`}
                onClick={() => chooseChannelSubTab('matrix')}
                data-testid="comm-subtab-matrix"
              >
                {t('editor.comm.nm.tabMatrix', { count: activeChannel.frameCount })}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={effectiveSubTab === 'nm'}
                className={`seg-btn${effectiveSubTab === 'nm' ? ' active' : ''}`}
                onClick={() => chooseChannelSubTab('nm')}
                data-testid="comm-subtab-nm"
              >
                <span>{t('editor.comm.nm.tabNm')}</span>
                {activeChannelNm?.canNm || activeChannelNm?.osekNm || activeChannelNm?.canSm ? (
                  <span className="comm-subtab-badge mono">
                    {[
                      activeChannelNm?.osekNm ? 'OsekNm' : activeChannelNm?.canNm ? 'CanNm' : null,
                      activeChannelNm?.canSm ? 'CanSM' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                ) : null}
              </Button>
            </div>
            <div className="comm-channel-actions">
              {activeChannelDbcReasonText ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Trash2 size={iconSize.inline} />}
                  className="comm-remove-channel-btn"
                  data-testid="comm-remove-channel-btn"
                  disabled
                  disabledReason={activeChannelDbcReasonText}
                  title={activeChannelDbcReasonText}
                  onClick={() => {
                    const idx = comm.channels.findIndex((item) => item.id === activeChannel.id);
                    requestRemoveChannel(activeChannel, idx);
                  }}
                >
                  {t('action.removeCanChannel')}
                </Button>
              ) : (
                <Tooltip
                  label={t('editor.comm.removeChannelTooltip', { channel: activeChannel.name })}
                >
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Trash2 size={iconSize.inline} />}
                    className="comm-remove-channel-btn"
                    data-testid="comm-remove-channel-btn"
                    onClick={() => {
                      const idx = comm.channels.findIndex((item) => item.id === activeChannel.id);
                      requestRemoveChannel(activeChannel, idx);
                    }}
                  >
                    {t('action.removeCanChannel')}
                  </Button>
                </Tooltip>
              )}
            </div>
          </div>

          {effectiveSubTab === 'nm' ? (
            <CommunicationNmPanel
              controller={c}
              nm={nm}
              channel={activeChannelNm}
              editBlocked={editBlocked}
              handleFieldKeyDown={handleFieldKeyDown}
              equivDrafts={equivDrafts}
            />
          ) : (
            <>
              {/* Post-DBC-creation scoped signal ambiguity picker (never silently guesses first match) */}
              {c.dbcPostCreateHandoff?.kind === 'ambiguous-rx' ? (
                <Banner
                  tone="warning"
                  className="comm-dbc-ambiguous-banner"
                  data-testid="comm-dbc-ambiguous-banner"
                >
                  <div className="comm-dbc-ambiguous-head">
                    <div className="gw-notice-main">
                      <AlertTriangle
                        size={iconSize.inline}
                        className="gw-notice-icon"
                        aria-hidden="true"
                      />
                      <div className="gw-notice-copy">
                        <span className="gw-notice-title">
                          {t('editor.comm.dbcAmbiguousTitle')}
                        </span>
                        <span className="gw-notice-desc" data-copy-role="diagnostic">
                          {t('editor.comm.dbcAmbiguousMeta', {
                            channel: c.dbcPostCreateHandoff.selected.channelName,
                            signal: c.dbcPostCreateHandoff.selected.signalName,
                            canId: formatCanIdHex(
                              c.dbcPostCreateHandoff.selected.canId,
                              c.dbcPostCreateHandoff.selected.extended,
                            ),
                          })}
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<X size={iconSize.inline - 2} aria-hidden="true" />}
                      aria-label={t('action.close')}
                      onClick={() => c.setDbcPostCreateHandoff?.(null)}
                    />
                  </div>
                  {c.dbcPostCreateHandoff.candidates.length > 0 ? (
                    <div
                      className="comm-dbc-ambiguous-candidates"
                      data-testid="comm-dbc-ambiguous-candidates"
                    >
                      {c.dbcPostCreateHandoff.candidates.map((cand) => (
                        <Button
                          key={`${cand.channelId}:${cand.frameId}:${cand.signalId}`}
                          variant="secondary"
                          size="sm"
                          className="comm-dbc-ambiguous-choice"
                          onClick={() => {
                            c.setDbcPostCreateHandoff?.(null);
                            c.focusCommunication({
                              channel: cand.channelId,
                              frameId: cand.frameId,
                              signalId: cand.signalId,
                              subTab: 'matrix',
                            });
                          }}
                        >
                          <span className="mono">{cand.signalName}</span>
                          <span className="comm-dbc-ambiguous-choice-meta mono">
                            {cand.channelName} · {cand.frameName} ({cand.canIdDisplay})
                          </span>
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <p className="comm-dbc-ambiguous-empty" data-copy-role="diagnostic">
                      {t('editor.comm.dbcAmbiguousEmpty')}
                    </p>
                  )}
                </Banner>
              ) : null}

              {/* Temporary Locate Banner / Return to GW Context */}
              {effectiveGwReturnContext || matrixSavedFilters ? (
                <Banner
                  tone="info"
                  className="gw-notice-strip is-info"
                  data-testid="comm-matrix-locate-banner"
                >
                  <div className="gw-notice-main">
                    <MapPin size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
                    <div className="gw-notice-copy">
                      <span className="gw-notice-title">
                        {matrixSavedFilters
                          ? t('editor.comm.gw.tempFilterBanner')
                          : t('editor.comm.gatewayTab')}
                      </span>
                      {activeFrame ? (
                        <span className="gw-notice-desc mono" data-copy-role="data">
                          {activeFrame.name}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="gw-notice-actions">
                    {matrixSavedFilters ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<X size={iconSize.inline - 2} />}
                        className="gw-mini-btn"
                        data-testid="comm-matrix-restore-filter-btn"
                        onClick={() => {
                          clearFrameScroll();
                          setSearch(matrixSavedFilters.search);
                          setDirFilter(matrixSavedFilters.dirFilter);
                          setMatrixSavedFilters(null);
                        }}
                      >
                        {t('editor.comm.gw.clearTempFilter')}
                      </Button>
                    ) : null}
                    {effectiveGwReturnContext ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<ArrowLeft size={iconSize.inline - 2} />}
                        className="gw-mini-btn"
                        data-testid="comm-matrix-return-gw-btn"
                        onClick={returnToGatewayFromMatrix}
                      >
                        {t('editor.comm.gw.returnToGw')}
                      </Button>
                    ) : null}
                  </div>
                </Banner>
              ) : null}

              {/* Master–Detail Split Workspace */}
              <div
                className={`comm-master-detail${framesCollapsed ? ' is-master-collapsed' : ''}${resizingMaster ? ' is-resizing' : ''}${narrowViewport ? ' is-narrow' : ''}`}
                data-testid="comm-master-detail"
                style={{ '--comm-master-width': `${masterWidth}px` } as CSSProperties}
              >
                <CommFrameListPane
                  controller={c}
                  activeChannelTab={activeChannelTab}
                  filteredFrames={filteredFrames}
                  activeFrame={activeFrame}
                  search={search}
                  onSearchChange={(val) => {
                    if (c.commFocus) c.setCommFocus(null);
                    clearFrameScroll();
                    setMatrixSavedFilters(null);
                    setSearch(val);
                  }}
                  dirFilter={dirFilter}
                  onDirFilterChange={(dir) => {
                    if (c.commFocus) c.setCommFocus(null);
                    clearFrameScroll();
                    setMatrixSavedFilters(null);
                    setDirFilter(dir);
                  }}
                  idRadix={idRadix}
                  onIdRadixChange={setIdRadix}
                  framesCollapsed={framesCollapsed}
                  onToggleFramesCollapsed={() => setFramesCollapsed((prev) => !prev)}
                  onChooseFrame={chooseFrame}
                  initialScrollTop={initialFrameListScrollTop}
                  getInitialScrollTop={getInitialFrameListScrollTop}
                  onScrollTopChange={handleFrameListScrollTopChange}
                  scrollTargetRequest={scrollTargetRequest}
                  onScrollTargetConsumed={handleScrollTargetConsumed}
                  layoutReady={stageMeasured}
                  editBlocked={editBlocked}
                  handleFieldKeyDown={handleFieldKeyDown}
                  equivDrafts={equivDrafts}
                />

                {!framesCollapsed && !narrowViewport ? (
                  <div
                    role="separator"
                    tabIndex={0}
                    aria-orientation="vertical"
                    aria-label={t('editor.comm.resizeFrameList')}
                    aria-valuemin={MIN_MASTER_WIDTH}
                    aria-valuemax={MAX_MASTER_WIDTH}
                    aria-valuenow={masterWidth}
                    title={t('editor.comm.resizeFrameList')}
                    data-testid="comm-master-resize-handle"
                    className={`comm-split-handle is-vertical${resizingMaster ? ' is-dragging' : ''}`}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || !event.isPrimary) return;
                      event.preventDefault();
                      event.currentTarget.setPointerCapture(event.pointerId);
                      masterDragRef.current = {
                        pointerId: event.pointerId,
                        startX: event.clientX,
                        startWidth: masterWidth,
                      };
                      setResizingMaster(true);
                    }}
                    onPointerMove={(event) => {
                      const active = masterDragRef.current;
                      if (!active || active.pointerId !== event.pointerId) return;
                      const next = clampMasterWidth(
                        active.startWidth + (event.clientX - active.startX),
                      );
                      setMasterWidth(next);
                      writePersistedMasterWidth(next);
                    }}
                    onPointerUp={(event) => {
                      if (masterDragRef.current?.pointerId === event.pointerId) {
                        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                          event.currentTarget.releasePointerCapture(event.pointerId);
                        }
                        masterDragRef.current = null;
                        setResizingMaster(false);
                      }
                    }}
                    onPointerCancel={(event) => {
                      if (masterDragRef.current?.pointerId === event.pointerId) {
                        setMasterWidth(masterDragRef.current.startWidth);
                        masterDragRef.current = null;
                        setResizingMaster(false);
                      }
                    }}
                    onDoubleClick={() => {
                      setMasterWidth(DEFAULT_MASTER_WIDTH);
                      writePersistedMasterWidth(DEFAULT_MASTER_WIDTH);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowRight') {
                        event.preventDefault();
                        const next = clampMasterWidth(masterWidth + (event.shiftKey ? 32 : 12));
                        setMasterWidth(next);
                        writePersistedMasterWidth(next);
                      } else if (event.key === 'ArrowLeft') {
                        event.preventDefault();
                        const next = clampMasterWidth(masterWidth - (event.shiftKey ? 32 : 12));
                        setMasterWidth(next);
                        writePersistedMasterWidth(next);
                      } else if (event.key === 'Home') {
                        event.preventDefault();
                        setMasterWidth(MIN_MASTER_WIDTH);
                        writePersistedMasterWidth(MIN_MASTER_WIDTH);
                      } else if (event.key === 'End') {
                        event.preventDefault();
                        setMasterWidth(MAX_MASTER_WIDTH);
                        writePersistedMasterWidth(MAX_MASTER_WIDTH);
                      } else if (event.key === 'Enter') {
                        event.preventDefault();
                        setMasterWidth(DEFAULT_MASTER_WIDTH);
                        writePersistedMasterWidth(DEFAULT_MASTER_WIDTH);
                      }
                    }}
                  />
                ) : null}

                {activeFrame ? (
                  <CommFrameDetailPane
                    controller={c}
                    channel={activeChannel}
                    frame={activeFrame}
                    selectedSignal={activeSignal}
                    hasExplicitSignalSelection={explicitSignalSelected}
                    onSelectSignal={chooseSignal}
                    detailTab={detailTab}
                    onDetailTabChange={setDetailTab}
                    selectedBitByte={selectedBitByte}
                    onSelectedBitByteChange={setSelectedBitByte}
                    editBlocked={editBlocked}
                    handleFieldKeyDown={handleFieldKeyDown}
                    equivDrafts={equivDrafts}
                    idRadix={idRadix}
                    narrowDetail={narrowViewport}
                    scalingMetaLoading={extractMetaPending}
                    scalingMetaError={extractMetaError}
                    onRetryScalingMeta={retryExtractMeta}
                    onOpenGatewayForRxFrame={openGatewayForRxFrame}
                  />
                ) : (
                  <Card className="comm-detail-empty" data-testid="comm-detail-empty">
                    <p>
                      {pendingDbcAmbiguousRx
                        ? t('editor.comm.dbcAmbiguousTitle')
                        : t('editor.comm.noFrames')}
                    </p>
                  </Card>
                )}
              </div>
            </>
          )}
        </>
      )}

      <BatchBar controller={c} />
    </div>
  );
}
