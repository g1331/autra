import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ContextMenu } from 'radix-ui';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Download,
  FileUp,
  FolderTree,
  GitFork,
  Grid3x3,
  Info,
  Layers,
  MapPin,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { composedMessage, message, useLocale } from '../../i18n';
import { invoke } from '../../ipc';
import type { Workbench } from '../../app/useWorkbench';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { BatchBar } from '../editing/ObjectEditor';
import { SelectField } from '../../shared/ui/SelectField';
import { Tooltip } from '../../shared/ui/Tooltip';
import { iconSize } from '../../shared/ui/icons';
import {
  buildByteRows,
  findNextFreeStartBit,
  formatDecIdentifier,
  formatIdentifier,
  parseNonNegativeInt,
} from './bitLayout';
import type { IdentifierRadix } from './bitLayout';
import {
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildGatewayViewModel,
  buildNetworkManagementModel,
  channelBitrateSummary,
  clearFieldToAbsent,
  effectiveFieldLexeme,
  findStagedChange,
  parseDbcSignalMetadataFromArxml,
  stageFieldLexeme,
} from './model';
import { CommunicationGatewayPanel, type GatewayLocateContext } from './CommunicationGatewayPanel';
import { CommunicationNmPanel } from './CommunicationNmPanel';
import { LinChannelPane } from './LinChannelPane';
import { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';
import type {
  CommChannelInfo,
  CommFrameView,
  CommSignalView,
  GatewaySubMode,
  SignalScalingMeta,
} from './model';

const dbcScalingCache = new Map<string, Map<string, SignalScalingMeta>>();

function isCandidateExtractSource(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith('.arxml') && (lower.includes('extract') || lower.includes('system'));
}

const CLASSIC_DLC_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8];
const FD_DLC_OPTIONS = [1, 2, 4, 6, 8, 12, 16, 20, 24, 32, 48, 64];
const FRAME_ROW_HEIGHT = 34;
const FRAME_OVERSCAN = 8;
const FRAME_VIRTUALIZE_THRESHOLD = 40;

function endianOptionLabel(lexeme: string): string {
  const upper = lexeme.toUpperCase();
  if (upper === 'OPAQUE') return 'Opaque';
  if (upper.includes('LITTLE') || upper.includes('INTEL')) return 'Intel (LE)';
  if (upper.includes('BIG') || upper.includes('MOTOROLA')) return 'Motorola (BE)';
  return lexeme;
}

function signalTypeOptionLabel(lexeme: string): string {
  const map: Record<string, string> = {
    BOOLEAN: 'Boolean',
    FLOAT32: 'Float32',
    FLOAT64: 'Float64',
    UINT8: 'Uint8',
    UINT16: 'Uint16',
    UINT32: 'Uint32',
    UINT64: 'Uint64',
    UINT8_N: 'Uint8_N',
    UINT8_DYN: 'Uint8_DYN',
    SINT8: 'Sint8',
    SINT16: 'Sint16',
    SINT32: 'Sint32',
    SINT64: 'Sint64',
  };
  return map[lexeme.toUpperCase()] ?? lexeme;
}

export function CommunicationView({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const [channelTab, setChannelTab] = useState<string>('');
  const [channelSubTab, setChannelSubTab] = useState<'matrix' | 'nm'>(
    () => c.commFocus?.subTab ?? 'matrix',
  );
  const [appliedCommFocus, setAppliedCommFocus] = useState(c.commFocus);
  const [search, setSearch] = useState('');
  const [dirFilter, setDirFilter] = useState<'ALL' | 'TX' | 'RX'>('ALL');
  const [idRadix, setIdRadix] = useState<IdentifierRadix>('hex');
  const [framesCollapsed, setFramesCollapsed] = useState(false);
  const [compactEmptyBytes, setCompactEmptyBytes] = useState(true);
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [gwMode, setGwMode] = useState<GatewaySubMode>('pdur');
  const [gwSourceChannel, setGwSourceChannel] = useState<string>('ALL');
  const [gwTargetChannel, setGwTargetChannel] = useState<string>('ALL');
  const [gwSourcePduFilter, setGwSourcePduFilter] = useState<{
    canIfPduPath: string;
    frameName: string;
    channelId: string;
  } | null>(null);
  const [gwSelectedRouteId, setGwSelectedRouteId] = useState<string | null>(null);
  const [gwReturnContext, setGwReturnContext] = useState<GatewayLocateContext | null>(null);
  const [matrixSavedFilters, setMatrixSavedFilters] = useState<{
    search: string;
    dirFilter: 'ALL' | 'TX' | 'RX';
    targetLabel: string;
  } | null>(null);
  const equivDrafts = useEquivalentFieldDrafts();
  const [loadedScaling, setLoadedScaling] = useState<
    Record<string, ReadonlyMap<string, SignalScalingMeta>>
  >({});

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
    const uncached = extractSources.filter(
      (src) => !dbcScalingCache.has(`${src.sourceId}:${src.sha256}`),
    );
    if (!uncached.length) return;

    let cancelled = false;
    void (async () => {
      const updates: Record<string, ReadonlyMap<string, SignalScalingMeta>> = {};
      for (const src of uncached) {
        const cacheKey = `${src.sourceId}:${src.sha256}`;
        try {
          const reply = await invoke('read_project_source', {
            fingerprint: projection.inputFingerprint,
            sourceId: src.sourceId,
          });
          if (cancelled) return;
          const parsed = parseDbcSignalMetadataFromArxml(reply?.value ?? '');
          dbcScalingCache.set(cacheKey, parsed);
          updates[cacheKey] = parsed;
        } catch {
          // Silently skip unreadable sources; matrix stays fully functional with raw types.
        }
      }
      if (!cancelled && Object.keys(updates).length) {
        setLoadedScaling((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [c.native, c.projection, extractSources]);

  const scalingBySignal = useMemo(() => {
    const merged = new Map<string, SignalScalingMeta>();
    for (const src of extractSources) {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      const hit = loadedScaling[cacheKey] ?? dbcScalingCache.get(cacheKey);
      if (!hit) continue;
      for (const [key, value] of hit.entries()) merged.set(key, value);
    }
    return merged;
  }, [extractSources, loadedScaling]);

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
        scalingBySignal,
      ),
    [c.projection, c.integrationInspection, c.changes, marks, c.savedValues, scalingBySignal],
  );
  const diag = useMemo(
    () => buildDiagnosticsModel(c.projection, c.integrationInspection, c.changes),
    [c.projection, c.integrationInspection, c.changes],
  );
  const nm = useMemo(
    () => buildNetworkManagementModel(c.projection, c.integrationInspection, c.changes, comm, diag),
    [c.projection, c.integrationInspection, c.changes, comm, diag],
  );
  const gatewayModel = useMemo(
    () =>
      buildGatewayViewModel(
        c.gatewayProjection,
        c.projection,
        c.integrationInspection,
        comm.channels,
        comm.frames,
      ),
    [c.gatewayProjection, c.projection, c.integrationInspection, comm.channels, comm.frames],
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
    if (c.commFocus?.subTab) {
      setChannelSubTab(c.commFocus.subTab);
    } else if (c.commFocus?.frameId || c.commFocus?.signalId) {
      setChannelSubTab('matrix');
    }
    if (c.commFocus?.gwMode) {
      setGwMode(c.commFocus.gwMode);
    }
    if (c.commFocus?.gwSourceChannel) {
      setGwSourceChannel(c.commFocus.gwSourceChannel);
    }
    if (c.commFocus?.gwTargetChannel) {
      setGwTargetChannel(c.commFocus.gwTargetChannel);
    }
    if (c.commFocus?.gwRouteId) {
      setGwSelectedRouteId(c.commFocus.gwRouteId);
    }
    if (c.commFocus?.channel && !c.commFocus.frameId) {
      setSearch('');
      setDirFilter('ALL');
      setSelectedFrameId(null);
      setSelectedSignalId(null);
    }
  }

  const linChannels = useMemo(() => c.linProjection?.channels ?? [], [c.linProjection]);
  const requestedLinPath = c.commFocus?.linChannelPath ?? null;
  const requestedChannel = c.commFocus?.channel ?? channelTab;
  const requestedFrameId = c.commFocus?.frameId ?? selectedFrameId;
  const requestedSignalId = c.commFocus?.signalId ?? selectedSignalId;

  const explicitLinRequestPath =
    requestedLinPath ??
    (c.commFocus?.channel?.startsWith('lin:') ? c.commFocus.channel.slice(4) : null);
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

  const resolvedRequestedChannel = explicitLinUnmatched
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
  const effectiveSubTab: 'matrix' | 'nm' = c.commFocus?.subTab ?? channelSubTab;

  const frameScrollerRef = useRef<HTMLDivElement>(null);
  const [frameViewport, setFrameViewport] = useState({ top: 0, height: 220 });
  useLayoutEffect(() => {
    const el = frameScrollerRef.current;
    if (!el) return;
    const sync = () => setFrameViewport({ top: el.scrollTop, height: el.clientHeight || 220 });
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeChannelTab, framesCollapsed]);

  const frameSearchIndex = useMemo(
    () =>
      comm.frames.map((frame) => ({
        frame,
        haystack: [
          frame.name,
          frame.canIdDisplay,
          frame.canIdRaw,
          formatDecIdentifier(frame.canIdRaw),
          ...frame.signals.flatMap((sig) => [sig.name, sig.signalGroupName ?? '']),
        ]
          .join(' ')
          .toLowerCase(),
      })),
    [comm.frames],
  );

  const filteredFrames = useMemo(() => {
    if (activeChannelTab === 'GW') return [];
    const q = search.trim().toLowerCase();
    const out: CommFrameView[] = [];
    for (const entry of frameSearchIndex) {
      const frame = entry.frame;
      if (frame.channelId !== activeChannelTab) continue;
      if (dirFilter !== 'ALL' && frame.direction !== dirFilter) continue;
      if (q && !entry.haystack.includes(q)) continue;
      out.push(frame);
    }
    return out;
  }, [frameSearchIndex, activeChannelTab, dirFilter, search]);

  const activeFrame: CommFrameView | null =
    filteredFrames.find((f) => f.id === requestedFrameId) ??
    (c.commFocus?.frameId ? comm.frames.find((f) => f.id === c.commFocus?.frameId) : undefined) ??
    filteredFrames[0] ??
    null;

  const framesVirtualized = filteredFrames.length > FRAME_VIRTUALIZE_THRESHOLD;
  const frameMaxScroll = Math.max(
    0,
    filteredFrames.length * FRAME_ROW_HEIGHT - frameViewport.height,
  );
  const frameScrollTop = Math.min(frameViewport.top, frameMaxScroll);
  const frameStart = framesVirtualized
    ? Math.max(0, Math.floor(frameScrollTop / FRAME_ROW_HEIGHT) - FRAME_OVERSCAN)
    : 0;
  const frameEnd = framesVirtualized
    ? Math.min(
        filteredFrames.length,
        Math.ceil((frameScrollTop + frameViewport.height) / FRAME_ROW_HEIGHT) + FRAME_OVERSCAN,
      )
    : filteredFrames.length;
  const visibleFrames = framesVirtualized
    ? filteredFrames.slice(frameStart, frameEnd)
    : filteredFrames;
  const frameTopSpacer = framesVirtualized ? frameStart * FRAME_ROW_HEIGHT : 0;
  const frameBottomSpacer = framesVirtualized
    ? (filteredFrames.length - frameEnd) * FRAME_ROW_HEIGHT
    : 0;

  const activeSignal: CommSignalView | null = activeFrame
    ? (activeFrame.signals.find((s) => s.id === requestedSignalId) ??
      activeFrame.signals[0] ??
      null)
    : null;

  const chooseChannelTab = (tab: string) => {
    if (c.commFocus) c.setCommFocus(null);
    setChannelTab(tab);
    if (tab === 'GW') {
      setMatrixSavedFilters(null);
    }
  };

  const openGatewayForRxFrame = (frame: CommFrameView) => {
    if (c.commFocus) c.setCommFocus(null);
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
      if (target.signalPath) {
        const matchedSig = matchedFrame.signals.find((s) => s.comSignalPath === target.signalPath);
        if (matchedSig) setSelectedSignalId(matchedSig.id);
      }
    }
  };

  const returnToGatewayFromMatrix = () => {
    if (!gwReturnContext) return;
    if (matrixSavedFilters) {
      setSearch(matrixSavedFilters.search);
      setDirFilter(matrixSavedFilters.dirFilter);
      setMatrixSavedFilters(null);
    }
    setGwMode(gwReturnContext.gwMode);
    setGwSourceChannel(gwReturnContext.sourceChannel);
    setGwTargetChannel(gwReturnContext.targetChannel);
    setGwSelectedRouteId(gwReturnContext.selectedId);
    setGwReturnContext(null);
    setChannelTab('GW');
  };

  const chooseChannelSubTab = (subTab: 'matrix' | 'nm') => {
    setChannelTab(activeChannelTab);
    setChannelSubTab(subTab);
    if (c.commFocus) c.setCommFocus(null);
  };

  const chooseFrame = (frame: CommFrameView) => {
    setChannelTab(activeChannelTab);
    setChannelSubTab(effectiveSubTab);
    setSelectedFrameId(frame.id);
    if (frame.signals.length && !frame.signals.some((s) => s.id === requestedSignalId)) {
      setSelectedSignalId(frame.signals[0].id);
    }
    if (c.commFocus) c.setCommFocus(null);
  };

  const chooseSignal = (signalId: string) => {
    setChannelTab(activeChannelTab);
    setChannelSubTab(effectiveSubTab);
    if (activeFrame) setSelectedFrameId(activeFrame.id);
    setSelectedSignalId(signalId);
    if (c.commFocus) c.setCommFocus(null);
  };

  const editBlocked = Boolean(c.actionReason('prepare-change')) && !c.busy;
  const canExportDbc = !c.disabled && Boolean(c.workspace);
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
  const openUnifiedDbcDialog = () => {
    if (activeChannel && activeChannelTab !== 'GW') {
      void c.openDbcDeltaUpdate(activeChannel.name || activeChannel.id, 'delta');
    } else {
      void c.openDbcDeltaUpdate(undefined, 'add');
    }
  };
  const openAddChannelDialog = () => {
    void c.openDbcDeltaUpdate(undefined, 'add');
  };
  const requestRemoveChannel = (ch: CommChannelInfo, idx: number) => {
    if (dbcActionReason) return;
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

  if (!c.projection) {
    return (
      <div className="document-page stage-fluid">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  return (
    <div className="document-page stage-fluid comm-stage" data-testid="communication-view">
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">{t('editor.comm.title')}</span>
            <span className="role-tag role-blue">
              {[
                nm.hasCanNm || nm.hasCanSm
                  ? 'Com · CanNm · CanSM · PduR · CanIf · Can'
                  : 'Com · PduR · CanIf · Can',
                linChannels.length > 0 ? 'LinSM · LinIf · Lin' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </h1>
          <p className="stage-subtitle">{t('editor.comm.subtitle')}</p>
        </div>
        <div className="stage-actions">
          <button
            type="button"
            data-testid="comm-dbc-delta-btn"
            disabled={Boolean(dbcActionReason)}
            title={dbcActionReasonText}
            onClick={openUnifiedDbcDialog}
          >
            <FileUp size={iconSize.inline} aria-hidden="true" />
            <span>{t('action.dbcDeltaUpdate')}</span>
          </button>
          <button
            type="button"
            data-testid="comm-import-ldf-btn"
            disabled={Boolean(ldfActionReason)}
            title={ldfActionReasonText}
            onClick={() => c.openLdfImport()}
          >
            <FileUp size={iconSize.inline} aria-hidden="true" />
            <span>{t('action.importLdf')}</span>
          </button>
          <button type="button" disabled={!canExportDbc} onClick={() => void c.previewExportDbc()}>
            <Download size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.comm.exportChannelDbc')}</span>
          </button>
          <button type="button" onClick={jumpToEcucTree}>
            <FolderTree size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.views.openInEcuc')}</span>
          </button>
        </div>
      </header>

      {/* Channel Tabs + Gateway Tab */}
      <div className="comm-tab-strip">
        <div className="comm-tab-list" role="tablist" aria-label={t('editor.comm.channelTabs')}>
          {comm.channels.map((ch, idx) => (
            <ContextMenu.Root key={ch.id}>
              <ContextMenu.Trigger asChild>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeChannelTab === ch.id}
                  data-testid={`comm-channel-tab-${ch.name}`}
                  className={`comm-tab-btn${activeChannelTab === ch.id ? ' active' : ''}`}
                  onClick={() => chooseChannelTab(ch.id)}
                >
                  <span className="comm-tab-name">{ch.name}</span>
                  <span className="comm-tab-meta mono">
                    {ch.fdEnabled ? `FD ${ch.maxDlc}B` : `Classic ${ch.maxDlc}B`} · {ch.frameCount}
                  </span>
                  {ch.hasConflict ? (
                    <span className="status-pill-err">{t('editor.comm.conflictBadge')}</span>
                  ) : null}
                </button>
              </ContextMenu.Trigger>
              <ContextMenu.Portal>
                <ContextMenu.Content
                  className="menu-popup"
                  loop
                  data-testid={`comm-channel-context-menu-${ch.name}`}
                >
                  <ContextMenu.Item
                    className="menu-item"
                    disabled={Boolean(dbcActionReason)}
                    title={dbcActionReasonText}
                    data-testid={`comm-channel-menu-delta-${ch.name}`}
                    onSelect={() => {
                      if (!dbcActionReason) {
                        void c.openDbcDeltaUpdate(ch.clusterPath || ch.name || ch.id, 'delta');
                      }
                    }}
                  >
                    <span>{t('action.dbcDeltaUpdate')}</span>
                  </ContextMenu.Item>
                  <ContextMenu.Separator />
                  <ContextMenu.Item
                    className="menu-item comm-menu-item-danger"
                    disabled={Boolean(dbcActionReason)}
                    title={dbcActionReasonText}
                    data-testid={`comm-channel-menu-remove-${ch.name}`}
                    onSelect={() => {
                      if (!dbcActionReason) requestRemoveChannel(ch, idx);
                    }}
                  >
                    <span className="comm-menu-item-label">
                      <Trash2 size={iconSize.inline} aria-hidden="true" />
                      <span>{t('action.removeCanChannel')}</span>
                    </span>
                  </ContextMenu.Item>
                  {dbcActionReasonText ? (
                    <small data-testid="comm-channel-menu-disabled-reason">
                      {dbcActionReasonText}
                    </small>
                  ) : null}
                </ContextMenu.Content>
              </ContextMenu.Portal>
            </ContextMenu.Root>
          ))}
          {linChannels.map((linCh) => {
            const linTabId = `lin:${linCh.linIfChannelPath}`;
            const selected = activeChannelTab === linTabId;
            return (
              <button
                key={linTabId}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`comm-lin-channel-tab-${linCh.shortName}`}
                className={`comm-tab-btn${selected ? ' active' : ''}`}
                onClick={() => chooseChannelTab(linTabId)}
              >
                <span className="comm-tab-name">{linCh.shortName}</span>
                <span className="comm-tab-meta mono">LIN · {linCh.frames.length}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="ghost-button comm-add-channel-btn"
            data-testid="comm-add-channel-btn"
            disabled={Boolean(dbcActionReason)}
            title={dbcActionReasonText}
            onClick={openAddChannelDialog}
          >
            <Plus size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.comm.addChannel')}</span>
          </button>
          <span className="comm-tab-divider" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={activeChannelTab === 'GW'}
            data-testid="comm-channel-tab-GW"
            className={`comm-tab-btn${activeChannelTab === 'GW' ? ' active' : ''}`}
            onClick={() => chooseChannelTab('GW')}
          >
            <span className="comm-tab-name">{t('editor.comm.gatewayTab')}</span>
            <span className="comm-tab-meta mono">
              {!gatewayModel.projected
                ? t('editor.comm.gatewayUnprojected')
                : gatewayModel.pdurCount > 0 || gatewayModel.comMappingCount > 0
                  ? t('editor.comm.gatewaySplitCount', {
                      pdur: gatewayModel.pdurCount,
                      com: gatewayModel.comMappingCount,
                    })
                  : t('editor.comm.routeCount', { count: gatewayModel.otherCount })}
            </span>
          </button>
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
          idRadix={idRadix}
          gwMode={gwMode}
          onChangeGwMode={(next) => {
            setGwMode(next);
            setGwSelectedRouteId(null);
          }}
          sourceChannelFilter={gwSourceChannel}
          onChangeSourceChannel={(ch) => {
            setGwSourceChannel(ch);
            setGwSelectedRouteId(null);
          }}
          targetChannelFilter={gwTargetChannel}
          onChangeTargetChannel={(ch) => {
            setGwTargetChannel(ch);
            setGwSelectedRouteId(null);
          }}
          sourcePduFilter={gwSourcePduFilter}
          onClearSourcePduFilter={() => setGwSourcePduFilter(null)}
          selectedRouteId={gwSelectedRouteId}
          onSelectRouteId={setGwSelectedRouteId}
          onLocateMatrix={locateMatrixFromGateway}
          onOpenAddChannel={openAddChannelDialog}
          dbcActionReasonText={dbcActionReasonText}
        />
      ) : explicitLinLoading ? (
        <section className="comm-zero-channels" data-testid="comm-lin-loading" role="status">
          <h2 className="comm-zero-channels-title">{t('editor.comm.linLoadingTitle')}</h2>
          <p className="comm-zero-channels-hint">{t('editor.comm.linLoadingHint')}</p>
        </section>
      ) : explicitLinUnmatched ? (
        <section className="comm-zero-channels" data-testid="comm-lin-missing" role="status">
          <h2 className="comm-zero-channels-title">{t('editor.comm.linMissingTitle')}</h2>
          <p className="comm-zero-channels-hint">
            {t('editor.comm.linMissingHint', { path: explicitLinRequestPath ?? '' })}
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="primary-button comm-zero-add-btn"
              data-testid="comm-lin-reset-focus"
              onClick={() => c.setCommFocus(null)}
            >
              <span>{t('editor.comm.linChooseOther')}</span>
            </button>
          </div>
        </section>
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
        <section className="comm-zero-channels" data-testid="comm-zero-channels">
          <h2 className="comm-zero-channels-title">{t('editor.comm.zeroChannelsTitle')}</h2>
          <p className="comm-zero-channels-hint">{t('editor.comm.zeroChannelsHint')}</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="primary-button comm-zero-add-btn"
              data-testid="comm-zero-add-channel-btn"
              disabled={Boolean(dbcActionReason)}
              title={dbcActionReasonText}
              onClick={openAddChannelDialog}
            >
              <Plus size={iconSize.inline} aria-hidden="true" />
              <span>{t('editor.comm.zeroChannelsAddAction')}</span>
            </button>
            <button
              type="button"
              className="comm-zero-add-btn"
              data-testid="comm-zero-import-ldf-btn"
              disabled={Boolean(ldfActionReason)}
              title={ldfActionReasonText}
              onClick={() => c.openLdfImport()}
            >
              <FileUp size={iconSize.inline} aria-hidden="true" />
              <span>{t('action.importLdf')}</span>
            </button>
          </div>
        </section>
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
              <button
                type="button"
                role="tab"
                aria-selected={effectiveSubTab === 'matrix'}
                className={`seg-btn${effectiveSubTab === 'matrix' ? ' active' : ''}`}
                onClick={() => chooseChannelSubTab('matrix')}
                data-testid="comm-subtab-matrix"
              >
                {t('editor.comm.nm.tabMatrix', { count: activeChannel.frameCount })}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveSubTab === 'nm'}
                className={`seg-btn${effectiveSubTab === 'nm' ? ' active' : ''}`}
                onClick={() => chooseChannelSubTab('nm')}
                data-testid="comm-subtab-nm"
              >
                <span>{t('editor.comm.nm.tabNm')}</span>
                {activeChannelNm?.canNm || activeChannelNm?.canSm ? (
                  <span className="comm-subtab-badge mono">
                    {activeChannelNm?.canNm && activeChannelNm?.canSm
                      ? 'CanNm · CanSM'
                      : activeChannelNm?.canSm
                        ? 'CanSM'
                        : 'CanNm'}
                  </span>
                ) : null}
              </button>
            </div>
            <div className="comm-channel-actions">
              <Tooltip
                label={
                  dbcActionReasonText ??
                  t('editor.comm.removeChannelTooltip', { channel: activeChannel.name })
                }
              >
                <span
                  className="comm-action-tooltip-wrap"
                  tabIndex={dbcActionReason ? 0 : undefined}
                >
                  <button
                    type="button"
                    className="danger-button comm-remove-channel-btn"
                    data-testid="comm-remove-channel-btn"
                    disabled={Boolean(dbcActionReason)}
                    title={dbcActionReasonText}
                    onClick={() => {
                      const idx = comm.channels.findIndex((item) => item.id === activeChannel.id);
                      requestRemoveChannel(activeChannel, idx);
                    }}
                  >
                    <Trash2 size={iconSize.inline} aria-hidden="true" />
                    <span>{t('action.removeCanChannel')}</span>
                  </button>
                </span>
              </Tooltip>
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
              {/* Temporary Locate Banner / Return to GW Context */}
              {gwReturnContext || matrixSavedFilters ? (
                <div className="gw-notice-strip is-info" data-testid="comm-matrix-locate-banner">
                  <div className="gw-notice-main">
                    <MapPin size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
                    <div className="gw-notice-copy">
                      <span className="gw-notice-title">
                        {matrixSavedFilters
                          ? t('editor.comm.gw.tempFilterBanner')
                          : t('editor.comm.gatewayTab')}
                      </span>
                      {activeFrame ? (
                        <span className="gw-notice-desc mono">{activeFrame.name}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="gw-notice-actions">
                    {matrixSavedFilters ? (
                      <button
                        type="button"
                        className="ghost-button gw-mini-btn"
                        data-testid="comm-matrix-restore-filter-btn"
                        onClick={() => {
                          setSearch(matrixSavedFilters.search);
                          setDirFilter(matrixSavedFilters.dirFilter);
                          setMatrixSavedFilters(null);
                        }}
                      >
                        <X size={iconSize.inline - 2} aria-hidden="true" />
                        <span>{t('editor.comm.gw.clearTempFilter')}</span>
                      </button>
                    ) : null}
                    {gwReturnContext ? (
                      <button
                        type="button"
                        className="ghost-button gw-mini-btn"
                        data-testid="comm-matrix-return-gw-btn"
                        onClick={returnToGatewayFromMatrix}
                      >
                        <ArrowLeft size={iconSize.inline - 2} aria-hidden="true" />
                        <span>{t('editor.comm.gw.returnToGw')}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Filter & Collapse Toolbar */}
              <div className="comm-filter-bar">
                <label className="comm-search-wrap">
                  <Search size={iconSize.inline} aria-hidden="true" />
                  <input
                    type="text"
                    className="comm-search-input"
                    aria-label={t('editor.comm.searchPlaceholder')}
                    value={search}
                    onChange={(event) => {
                      if (c.commFocus) c.setCommFocus(null);
                      setSearch(event.target.value);
                    }}
                    placeholder={t('editor.comm.searchPlaceholder')}
                  />
                </label>
                <div className="seg-group" role="group" aria-label={t('editor.overview.direction')}>
                  {(['ALL', 'TX', 'RX'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      className={`seg-btn${dirFilter === dir ? ' active' : ''}`}
                      aria-pressed={dirFilter === dir}
                      onClick={() => {
                        if (c.commFocus) c.setCommFocus(null);
                        setDirFilter(dir);
                      }}
                    >
                      {dir === 'ALL' ? t('editor.comm.allDirections') : dir}
                    </button>
                  ))}
                </div>
                <div
                  className="seg-group"
                  role="group"
                  aria-label={t('editor.comm.canIdFormat')}
                  data-testid="can-id-radix-toggle"
                >
                  {(['hex', 'dec'] as const).map((radix) => (
                    <button
                      key={radix}
                      type="button"
                      className={`seg-btn mono${idRadix === radix ? ' active' : ''}`}
                      aria-pressed={idRadix === radix}
                      onClick={() => setIdRadix(radix)}
                    >
                      {radix.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="comm-filter-spacer" />
                <button
                  type="button"
                  onClick={() => setFramesCollapsed((prev) => !prev)}
                  data-testid="toggle-frame-list"
                >
                  {framesCollapsed ? (
                    <>
                      <ChevronDown size={iconSize.inline} aria-hidden="true" />
                      {t('editor.comm.expandFrames')}
                    </>
                  ) : (
                    <>
                      <ChevronUp size={iconSize.inline} aria-hidden="true" />
                      {t('editor.comm.collapseFrames')}
                    </>
                  )}
                </button>
              </div>

              {/* Upper Pane 1: Collapsible Compact Message Table */}
              {framesCollapsed && activeFrame ? (
                <div className="collapsed-frame-strip" data-testid="collapsed-frame-strip">
                  <div className="collapsed-frame-info">
                    <span className="secondary">{t('editor.comm.currentFrame')}</span>
                    <span className="mono cell-strong" title={activeFrame.name}>
                      {activeFrame.name}
                    </span>
                    <span className="role-tag mono">
                      {formatIdentifier(
                        activeFrame.canIdRaw,
                        idRadix,
                        activeFrame.idType === '29-bit' ? 8 : 3,
                      )}{' '}
                      · {activeFrame.isFd ? 'FD' : 'Classic'} {activeFrame.dlc} B
                    </span>
                    <span className={`dir-badge ${activeFrame.direction.toLowerCase()}`}>
                      {activeFrame.direction}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ghost-button comm-locate-btn"
                    onClick={() => setFramesCollapsed(false)}
                  >
                    {t('editor.comm.expandAllFrames', { count: filteredFrames.length })}
                  </button>
                </div>
              ) : (
                <div
                  ref={frameScrollerRef}
                  className="eng-table-wrap comm-frame-table-wrap"
                  onScroll={
                    framesVirtualized
                      ? (event) =>
                          setFrameViewport({
                            top: event.currentTarget.scrollTop,
                            height: event.currentTarget.clientHeight || 220,
                          })
                      : undefined
                  }
                >
                  <table className="eng-table">
                    <thead>
                      <tr>
                        <th scope="col" className="col-frame-name">
                          {t('editor.comm.frameName')}
                        </th>
                        <th scope="col" className="col-can-id">
                          CAN ID
                        </th>
                        <th scope="col" className="col-format">
                          {t('editor.comm.format')}
                        </th>
                        <th scope="col" className="col-dlc">
                          DLC
                        </th>
                        <th scope="col" className="col-dir">
                          {t('editor.overview.direction')}
                        </th>
                        <th scope="col" className="col-period">
                          {t('editor.comm.periodTimeout')}
                        </th>
                        <th scope="col" className="col-count">
                          {t('editor.comm.signalCount')}
                        </th>
                        <th scope="col" className="col-layout-status">
                          {t('editor.comm.layoutStatus')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {frameTopSpacer > 0 ? (
                        <tr aria-hidden="true" className="virtual-spacer-row">
                          <td
                            colSpan={8}
                            style={{ height: frameTopSpacer, padding: 0, border: 0 }}
                          />
                        </tr>
                      ) : null}
                      {visibleFrames.length ? (
                        visibleFrames.map((frame) => {
                          const hasOverlap = frame.analysis.overlaps.length > 0;
                          const hasOverflow = frame.analysis.overflows.length > 0;
                          const hasErr = hasOverlap || hasOverflow || frame.ecucErrors > 0;
                          const isSel = activeFrame?.id === frame.id;
                          const canEditId = Boolean(frame.canIdField?.writable && !editBlocked);
                          const canEditDlc = Boolean(frame.dlcField?.writable && !editBlocked);
                          const dlcChoices = (frame.isFd
                            ? FD_DLC_OPTIONS
                            : CLASSIC_DLC_OPTIONS
                          ).includes(frame.dlc)
                            ? frame.isFd
                              ? FD_DLC_OPTIONS
                              : CLASSIC_DLC_OPTIONS
                            : [
                                ...(frame.isFd ? FD_DLC_OPTIONS : CLASSIC_DLC_OPTIONS),
                                frame.dlc,
                              ].sort((a, b) => a - b);

                          return (
                            <tr
                              key={frame.id}
                              data-frame-row={frame.id}
                              className={[
                                isSel ? 'selected' : '',
                                hasErr
                                  ? 'row-error'
                                  : frame.staged || frame.modified
                                    ? 'row-modified'
                                    : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              onClick={() => chooseFrame(frame)}
                            >
                              <td className="mono cell-strong" title={frame.name}>
                                <span className="cell-ellipsis">{frame.name}</span>
                              </td>
                              <td onClick={(event) => event.stopPropagation()}>
                                {(() => {
                                  const minHexDigits = frame.idType === '29-bit' ? 8 : 3;
                                  const altRadix: IdentifierRadix =
                                    idRadix === 'hex' ? 'dec' : 'hex';
                                  const altDisplay = formatIdentifier(
                                    frame.canIdRaw,
                                    altRadix,
                                    minHexDigits,
                                  );
                                  const radixTitle =
                                    altDisplay && altDisplay !== '—'
                                      ? `${altRadix.toUpperCase()}: ${altDisplay}`
                                      : undefined;
                                  return canEditId && frame.canIdField ? (
                                    <input
                                      type="text"
                                      className="cell-input cell-hex"
                                      aria-label={`${frame.name} CAN ID`}
                                      data-field-id={frame.canIdField.fieldId}
                                      title={radixTitle}
                                      value={equivDrafts.displayIdentifierValue(
                                        frame.canIdField,
                                        c.changes,
                                        idRadix,
                                        minHexDigits,
                                      )}
                                      readOnly={Boolean(c.busy)}
                                      onFocus={() => c.setActiveFieldId(frame.canIdField!.fieldId)}
                                      onBlur={() => equivDrafts.clear(frame.canIdField!.fieldId)}
                                      onKeyDown={handleFieldKeyDown(frame.canIdField.fieldId)}
                                      onChange={(event) =>
                                        equivDrafts.stageIdentifier(
                                          c,
                                          frame.canIdField!,
                                          event.target.value,
                                          minHexDigits,
                                        )
                                      }
                                    />
                                  ) : (
                                    <span className="mono" title={radixTitle}>
                                      {formatIdentifier(frame.canIdRaw, idRadix, minHexDigits)}
                                    </span>
                                  );
                                })()}
                              </td>
                              <td>
                                <span
                                  className="role-tag mono"
                                  title={
                                    !frame.isFd && frame.acceptsFd
                                      ? t('editor.comm.rxAcceptsFdHint')
                                      : undefined
                                  }
                                >
                                  {frame.isFd ? 'FD' : 'Classic'} · {frame.idType}
                                </span>
                              </td>
                              <td onClick={(event) => event.stopPropagation()}>
                                {canEditDlc && frame.dlcField ? (
                                  <SelectField
                                    variant="cell"
                                    className="comm-select-dlc"
                                    ariaLabel={`${frame.name} DLC`}
                                    value={String(frame.dlc)}
                                    disabled={Boolean(c.busy)}
                                    onFocus={() => c.setActiveFieldId(frame.dlcField!.fieldId)}
                                    onKeyDown={handleFieldKeyDown(frame.dlcField.fieldId)}
                                    onValueChange={(next) =>
                                      stageFieldLexeme(c, frame.dlcField!, next)
                                    }
                                    options={dlcChoices.map((bytes) => ({
                                      value: String(bytes),
                                      label: `${bytes} B`,
                                    }))}
                                  />
                                ) : (
                                  <span className="mono">{frame.dlc} B</span>
                                )}
                              </td>
                              <td>
                                <span className={`dir-badge ${frame.direction.toLowerCase()}`}>
                                  {frame.direction}
                                </span>
                              </td>
                              <td className="mono secondary">{frame.periodText}</td>
                              <td className="mono">{frame.signals.length}</td>
                              <td>
                                <div className="comm-status-cell-wrap">
                                  {hasOverlap ? (
                                    <span className="status-pill-err">
                                      {t('editor.comm.statusOverlap')}
                                    </span>
                                  ) : hasOverflow ? (
                                    <span className="status-pill-err">
                                      {t('editor.comm.statusOverflow')}
                                    </span>
                                  ) : frame.ecucErrors > 0 ? (
                                    <span className="status-pill-err">
                                      {t('editor.arch.errorsShort', { count: frame.ecucErrors })}
                                    </span>
                                  ) : (
                                    <span className="status-ok-inline">
                                      <CircleCheck size={iconSize.inline - 1} aria-hidden="true" />
                                      <span>{t('editor.comm.statusNormal')}</span>
                                    </span>
                                  )}
                                  {frame.direction === 'RX' ? (
                                    <button
                                      type="button"
                                      className="ghost-button comm-rx-gw-btn"
                                      data-testid={`comm-rx-view-gw-${frame.name}`}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        openGatewayForRxFrame(frame);
                                      }}
                                    >
                                      <GitFork size={iconSize.inline - 2} aria-hidden="true" />
                                      <span>{t('editor.comm.viewGateway')}</span>
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={8} className="empty-table-cell">
                            {t('editor.comm.noFrames')}
                          </td>
                        </tr>
                      )}
                      {frameBottomSpacer > 0 ? (
                        <tr aria-hidden="true" className="virtual-spacer-row">
                          <td
                            colSpan={8}
                            style={{ height: frameBottomSpacer, padding: 0, border: 0 }}
                          />
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Upper Pane 2 + Lower Pane: Signals Table & 8/64-Byte Colored Bit Grid */}
              {activeFrame ? (
                <FrameSignalsAndBitGrid
                  controller={c}
                  frame={activeFrame}
                  selectedSignal={activeSignal}
                  onSelectSignal={chooseSignal}
                  compactEmptyBytes={compactEmptyBytes}
                  onToggleCompactEmpty={() => setCompactEmptyBytes((prev) => !prev)}
                  editBlocked={editBlocked}
                  handleFieldKeyDown={handleFieldKeyDown}
                  equivDrafts={equivDrafts}
                  idRadix={idRadix}
                />
              ) : null}
            </>
          )}
        </>
      )}

      <BatchBar controller={c} />
    </div>
  );
}

function FrameSignalsAndBitGrid({
  controller: c,
  frame,
  selectedSignal,
  onSelectSignal,
  compactEmptyBytes,
  onToggleCompactEmpty,
  editBlocked,
  handleFieldKeyDown,
  equivDrafts,
  idRadix,
}: {
  controller: Workbench;
  frame: CommFrameView;
  selectedSignal: CommSignalView | null;
  onSelectSignal: (signalId: string) => void;
  compactEmptyBytes: boolean;
  onToggleCompactEmpty: () => void;
  editBlocked: boolean;
  handleFieldKeyDown: (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => void;
  equivDrafts: ReturnType<typeof useEquivalentFieldDrafts>;
  idRadix: IdentifierRadix;
}) {
  const { t } = useLocale();
  const analysis = frame.analysis;

  const overlapIds = useMemo(() => {
    const ids = new Set<string>();
    for (const ov of analysis.overlaps) {
      for (const sig of ov.signals) ids.add(sig.id);
    }
    return ids;
  }, [analysis.overlaps]);

  const overflowIds = useMemo(
    () => new Set(analysis.overflows.map((of) => of.signal.id)),
    [analysis.overflows],
  );

  const canCompact = frame.dlc > 16 && analysis.emptyBytes.size >= 4;
  const compactActive = canCompact && compactEmptyBytes;
  const useTwoCols = frame.dlc > 16 && !compactActive;

  const canMoveSelected = Boolean(selectedSignal?.startBitField?.writable && !editBlocked);
  const hasScalingMeta = frame.signals.some((sig) => Boolean(sig.scalingMeta));

  const moveSignalToBit = (signal: CommSignalView, absBit: number) => {
    if (!signal.startBitField || !signal.startBitField.writable || editBlocked) return;
    const targetBit = signal.isByteArray ? Math.floor(absBit / 8) * 8 : absBit;
    stageFieldLexeme(c, signal.startBitField, String(targetBit));
    onSelectSignal(signal.id);
  };

  const handleSignalTypeChange = (sig: CommSignalView, nextType: string) => {
    if (!sig.signalTypeField) return;
    stageFieldLexeme(c, sig.signalTypeField, nextType);
    const nextUpper = nextType.toUpperCase();
    const nextIsByteArray = nextUpper === 'UINT8_N' || nextUpper === 'UINT8_DYN';

    if (nextIsByteArray) {
      if (
        sig.endianField?.writable &&
        sig.endianField.enumeration.some((choice) => choice.toUpperCase() === 'OPAQUE')
      ) {
        stageFieldLexeme(c, sig.endianField, 'OPAQUE');
      }
      if (sig.startBitField?.writable && sig.startBit % 8 !== 0) {
        stageFieldLexeme(c, sig.startBitField, String(Math.floor(sig.startBit / 8) * 8));
      }
      if (
        sig.signalLengthField?.writable &&
        !effectiveFieldLexeme(sig.signalLengthField, c.changes)
      ) {
        stageFieldLexeme(
          c,
          sig.signalLengthField,
          String(Math.max(1, Math.ceil(sig.bitLength / 8))),
        );
      }
      if (sig.bitLengthField?.writable && sig.bitLengthField.lowerMultiplicity === 0) {
        clearFieldToAbsent(c, sig.bitLengthField);
      }
    } else {
      if (
        sig.endianField?.writable &&
        effectiveFieldLexeme(sig.endianField, c.changes).toUpperCase() === 'OPAQUE'
      ) {
        const fallbackEndian =
          sig.endianField.enumeration.find((choice) => choice.toUpperCase() === 'LITTLE_ENDIAN') ??
          sig.endianField.enumeration.find((choice) => choice.toUpperCase() !== 'OPAQUE');
        if (fallbackEndian) stageFieldLexeme(c, sig.endianField, fallbackEndian);
      }
      if (sig.signalLengthField?.writable && sig.signalLengthField.lowerMultiplicity === 0) {
        clearFieldToAbsent(c, sig.signalLengthField);
      }
      if (sig.bitLengthField?.writable) {
        const defaultScalarBits: Record<string, string> = {
          BOOLEAN: '1',
          UINT8: '8',
          SINT8: '8',
          UINT16: '16',
          SINT16: '16',
          UINT32: '32',
          SINT32: '32',
          FLOAT32: '32',
          UINT64: '64',
          SINT64: '64',
          FLOAT64: '64',
        };
        const currentBits = effectiveFieldLexeme(sig.bitLengthField, c.changes);
        if (nextUpper === 'FLOAT32' || nextUpper === 'FLOAT64') {
          const fixedBits = defaultScalarBits[nextUpper];
          if (currentBits !== fixedBits) {
            stageFieldLexeme(c, sig.bitLengthField, fixedBits);
          }
        } else if (!currentBits && defaultScalarBits[nextUpper]) {
          stageFieldLexeme(c, sig.bitLengthField, defaultScalarBits[nextUpper]);
        }
      }
    }
  };

  const renderChunk = (startByte: number, endByte: number, foldEmpty: boolean) => {
    const rows = buildByteRows(startByte, endByte, frame.dlc, analysis.emptyBytes, foldEmpty);
    return (
      <table className="bit-table">
        <thead>
          <tr>
            <th scope="col" className="byte-col">
              Byte
            </th>
            {([7, 6, 5, 4, 3, 2, 1, 0] as const).map((bit) => (
              <th scope="col" key={bit}>
                b{bit}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            if (row.kind === 'fold') {
              return (
                <tr
                  key={`fold-${row.startByte}-${row.endByte}`}
                  className="bit-empty-fold-row"
                  data-testid="bit-empty-fold-row"
                >
                  <td colSpan={9}>
                    <button
                      type="button"
                      className="bit-empty-fold-btn mono"
                      onClick={onToggleCompactEmpty}
                      title={t('editor.comm.expandAllBytes', { dlc: frame.dlc })}
                    >
                      {t(row.isTail ? 'editor.comm.emptyTailFold' : 'editor.comm.emptyRangeFold', {
                        start: row.startByte,
                        end: row.endByte,
                        span: row.span,
                        dlc: frame.dlc,
                      })}
                    </button>
                  </td>
                </tr>
              );
            }
            const b = row.byteIndex;
            return (
              <tr key={`byte-${b}`}>
                <td className="bit-byte-label">B{b}</td>
                {([7, 6, 5, 4, 3, 2, 1, 0] as const).map((bit) => {
                  const absBit = b * 8 + bit;
                  const owners = analysis.bitMap.get(absBit) ?? [];
                  if (owners.length === 0) {
                    return (
                      <td key={absBit} className="bit-td">
                        <button
                          type="button"
                          className="bit-cell empty"
                          data-bit-index={absBit}
                          disabled={!canMoveSelected}
                          title={
                            canMoveSelected && selectedSignal
                              ? t('editor.comm.emptyBitPlaceTitle', {
                                  byte: b,
                                  bit,
                                  absBit: selectedSignal.isByteArray ? b * 8 : absBit,
                                  signal: selectedSignal.name,
                                })
                              : t('editor.comm.emptyBitTitle', { byte: b, bit, absBit })
                          }
                          onClick={() => {
                            if (selectedSignal) moveSignalToBit(selectedSignal, absBit);
                          }}
                        >
                          {absBit}
                        </button>
                      </td>
                    );
                  }
                  if (owners.length > 1) {
                    const names = owners.map((o) => o.signal.name).join(' × ');
                    return (
                      <td key={absBit} className="bit-td">
                        <button
                          type="button"
                          className="bit-cell overlap"
                          data-bit-index={absBit}
                          data-bit-overlap="true"
                          title={t('editor.comm.overlapBitTitle', {
                            byte: b,
                            bit,
                            absBit,
                            names,
                          })}
                          onClick={() => onSelectSignal(owners[1].signal.id)}
                        >
                          ! {absBit}
                        </button>
                      </td>
                    );
                  }
                  const owner = owners[0];
                  const sigView = frame.signals[owner.signalIndex];
                  const paletteIdx = owner.signalIndex % 8;
                  const isSel = selectedSignal?.id === owner.signal.id;
                  const isGroupPeer = Boolean(
                    !isSel &&
                    selectedSignal?.signalGroupId &&
                    sigView?.signalGroupId === selectedSignal.signalGroupId,
                  );
                  const marker = owner.meta.isMsb ? 'M' : owner.meta.isLsb ? 'L' : '';
                  const dirChar =
                    owner.signal.endian === 'Opaque'
                      ? '·'
                      : owner.signal.endian === 'Intel'
                        ? '←'
                        : '→';
                  const widthDesc =
                    sigView?.isByteArray && sigView.byteLength
                      ? `${sigView.byteLength} B / ${owner.signal.bitLength} bit`
                      : `${owner.signal.bitLength} bit`;
                  const groupSuffix = sigView?.signalGroupName
                    ? ` · Group: ${sigView.signalGroupName}`
                    : '';
                  return (
                    <td key={absBit} className="bit-td">
                      <button
                        type="button"
                        className={[
                          'bit-cell',
                          `sig-palette-${paletteIdx}`,
                          isSel ? 'sig-selected' : '',
                          isGroupPeer ? 'sig-group-peer' : '',
                          sigView?.signalGroupId ? 'sig-grouped' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        data-bit-index={absBit}
                        data-bit-signal={owner.signal.id}
                        data-bit-group={sigView?.signalGroupName ?? undefined}
                        title={`${owner.signal.name} (${owner.signal.endian}, ${widthDesc}${groupSuffix}) · Byte ${b} Bit ${bit} (#${absBit})${owner.meta.isMsb ? ' [MSB]' : ''}${owner.meta.isLsb ? ' [LSB]' : ''}`}
                        onClick={() => onSelectSignal(owner.signal.id)}
                      >
                        <span>{absBit}</span>
                        {marker ? (
                          <span className="bit-marker">{marker}</span>
                        ) : (
                          <span className="bit-dir">{dirChar}</span>
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  // First overlap conflict quick-fix computation
  const primaryOverlap = analysis.overlaps[0] ?? null;
  const primaryOverlapTarget = primaryOverlap
    ? (frame.signals.find((s) => s.id === primaryOverlap.signals[1]?.id) ?? null)
    : null;
  const suggestedFreeBit =
    primaryOverlapTarget && primaryOverlapTarget.startBitField?.writable && !editBlocked
      ? findNextFreeStartBit(frame.dlc, frame.signals, primaryOverlapTarget.id)
      : null;

  return (
    <>
      {/* Selected Message Signals Table */}
      <div className="comm-subhead">
        <div className="comm-subhead-left">
          <span className="mono cell-strong">{frame.name}</span>
          <span className="role-tag mono">
            {formatIdentifier(frame.canIdRaw, idRadix, frame.idType === '29-bit' ? 8 : 3)} ·{' '}
            {frame.dlc} B
          </span>
          {frame.signalGroups.length > 0 ? (
            <span
              className="role-tag role-teal comm-group-summary-tag"
              data-testid="comm-frame-groups-badge"
              title={frame.signalGroups.map((g) => g.name).join(', ')}
            >
              <Layers size={11} aria-hidden="true" />
              <span>
                {frame.signalGroups.length === 1
                  ? t('editor.comm.signalGroupSummarySingle', {
                      name: frame.signalGroups[0].name,
                    })
                  : t('editor.comm.signalGroupSummaryMulti', {
                      count: frame.signalGroups.length,
                    })}
              </span>
            </span>
          ) : null}
          <span className="secondary">{t('editor.comm.signalsSubtitle')}</span>
        </div>
        {canMoveSelected ? (
          <span className="comm-subhead-hint">{t('editor.comm.placeBitHint')}</span>
        ) : null}
      </div>

      {hasScalingMeta ? (
        <div className="comm-scale-note" data-testid="comm-scale-readonly-note">
          <Info size={iconSize.inline - 1} aria-hidden="true" />
          <span>{t('editor.comm.scaleReadonlyHint')}</span>
        </div>
      ) : null}

      <div className="eng-table-wrap">
        <table className="eng-table comm-signals-table">
          <thead>
            <tr>
              <th scope="col" className="col-sig-name">
                {t('editor.comm.signalName')}
              </th>
              <th scope="col" className="col-sig-bit">
                {t('editor.comm.startBit')}
              </th>
              <th scope="col" className="col-sig-len">
                {t('editor.comm.bitLength')}
              </th>
              <th scope="col" className="col-sig-endian">
                {t('editor.comm.endianness')}
              </th>
              <th scope="col" className="col-sig-type">
                {t('editor.comm.signalType')}
              </th>
              <th scope="col" className="col-sig-init">
                {t('editor.comm.initValue')}
              </th>
              <th scope="col" className="col-sig-scale" title={t('editor.comm.scaleReadonlyHint')}>
                {t('editor.comm.scaleUnit')}
              </th>
              <th scope="col" className="col-sig-pos">
                {t('editor.comm.posStatus')}
              </th>
            </tr>
          </thead>
          <tbody>
            {frame.signals.length ? (
              frame.signals.map((sig, idx) => {
                const paletteIdx = idx % 8;
                const isOverlap = overlapIds.has(sig.id);
                const isOverflow = overflowIds.has(sig.id);
                const isUnaligned = sig.isByteArray && sig.startBit % 8 !== 0;
                const isEndianMismatch =
                  (sig.isByteArray && sig.endian !== 'Opaque') ||
                  (!sig.isByteArray && sig.endian === 'Opaque');
                const isErr = isOverlap || isOverflow || isUnaligned || isEndianMismatch;
                const isSel = selectedSignal?.id === sig.id;
                const sigTypeUpper = sig.signalTypeLexeme.toUpperCase();
                const isFixedFloat = sigTypeUpper === 'FLOAT32' || sigTypeUpper === 'FLOAT64';

                const canEditStartBit = Boolean(sig.startBitField?.writable && !editBlocked);
                const canEditBitLength = Boolean(sig.bitLengthField?.writable && !editBlocked);
                const canEditByteLength = Boolean(sig.signalLengthField?.writable && !editBlocked);
                const canEditEndian = Boolean(
                  sig.endianField?.writable && sig.endianField.enumeration.length && !editBlocked,
                );
                const canEditType = Boolean(
                  sig.signalTypeField?.writable &&
                  sig.signalTypeField.enumeration.length &&
                  !editBlocked,
                );
                const canEditInit = Boolean(sig.initValueField?.writable && !editBlocked);

                const currentEndianLex = sig.endianField
                  ? effectiveFieldLexeme(sig.endianField, c.changes)
                  : '';
                const endianChoices = sig.endianField
                  ? sig.endianField.enumeration.filter((choice) => {
                      const upper = choice.toUpperCase();
                      if (sig.isByteArray) {
                        return upper === 'OPAQUE' || choice === currentEndianLex;
                      }
                      return upper !== 'OPAQUE' || choice === currentEndianLex;
                    })
                  : [];
                const endianLockedOpaque =
                  sig.isByteArray &&
                  endianChoices.length === 1 &&
                  currentEndianLex.toUpperCase() === 'OPAQUE';

                const hasExplicitBitSize = Boolean(
                  sig.bitLengthField &&
                  (Boolean(findStagedChange(c.changes, sig.bitLengthField.fieldId)) ||
                    sig.bitLengthField.current.state === 'explicit'),
                );
                const byteCount = sig.byteLength ?? Math.max(1, Math.ceil(sig.bitLength / 8));

                return (
                  <tr
                    key={sig.id}
                    data-signal-row={sig.id}
                    data-signal-group={sig.signalGroupName ?? undefined}
                    className={[
                      isSel ? 'selected' : '',
                      isErr ? 'row-error' : sig.staged || sig.modified ? 'row-modified' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => onSelectSignal(sig.id)}
                  >
                    <td
                      title={
                        sig.signalGroupName
                          ? `${sig.comSignalPath ?? sig.name} · ${t('editor.comm.signalGroupMemberHint', { group: sig.signalGroupName })}`
                          : (sig.comSignalPath ?? sig.name)
                      }
                    >
                      <div className="sig-name-cell">
                        <span
                          className={`sig-swatch sig-palette-${paletteIdx}`}
                          aria-hidden="true"
                        />
                        <div className="sig-name-stack">
                          <span className="mono cell-ellipsis">{sig.name}</span>
                          {sig.signalGroupName ? (
                            <span
                              className="comm-sig-group-tag mono"
                              data-signal-group-badge={sig.signalGroupName}
                              title={t('editor.comm.signalGroupMemberHint', {
                                group: sig.signalGroupName,
                              })}
                            >
                              <Layers size={10} aria-hidden="true" />
                              <span className="cell-ellipsis">{sig.signalGroupName}</span>
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td onClick={(event) => event.stopPropagation()}>
                      {canEditStartBit && sig.startBitField ? (
                        <input
                          type="number"
                          min={0}
                          max={
                            sig.isByteArray ? Math.max(0, (frame.dlc - 1) * 8) : frame.dlc * 8 - 1
                          }
                          step={sig.isByteArray ? 8 : 1}
                          className={`cell-input cell-num${isOverlap || isOverflow || isUnaligned ? ' is-error' : ''}`}
                          aria-label={`${sig.name} ${t('editor.comm.startBit')}`}
                          data-field-id={sig.startBitField.fieldId}
                          value={equivDrafts.displayValue(sig.startBitField, c.changes)}
                          readOnly={Boolean(c.busy)}
                          onFocus={() => {
                            onSelectSignal(sig.id);
                            c.setActiveFieldId(sig.startBitField!.fieldId);
                          }}
                          onBlur={() => equivDrafts.clear(sig.startBitField!.fieldId)}
                          onKeyDown={handleFieldKeyDown(sig.startBitField.fieldId)}
                          onChange={(event) => {
                            const val = event.target.value;
                            if (val === '' || parseNonNegativeInt(val) !== null) {
                              equivDrafts.stage(c, sig.startBitField!, val);
                            }
                          }}
                        />
                      ) : (
                        <span
                          className={`mono${isOverlap || isOverflow || isUnaligned ? ' status-error' : ''}`}
                        >
                          {sig.startBit}
                        </span>
                      )}
                    </td>
                    <td onClick={(event) => event.stopPropagation()}>
                      {sig.isByteArray ? (
                        canEditByteLength && sig.signalLengthField ? (
                          <div
                            className="comm-byte-len-cell"
                            title={t('editor.comm.byteLengthHint', {
                              bytes: byteCount,
                              bits: sig.bitLength,
                            })}
                          >
                            <input
                              type="number"
                              min={1}
                              max={64}
                              className={`cell-input cell-num comm-byte-len-input${isOverflow ? ' is-error' : ''}`}
                              aria-label={`${sig.name} ${t('editor.comm.byteLength')}`}
                              data-field-id={sig.signalLengthField.fieldId}
                              value={equivDrafts.displayValue(sig.signalLengthField, c.changes)}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => {
                                onSelectSignal(sig.id);
                                c.setActiveFieldId(sig.signalLengthField!.fieldId);
                              }}
                              onBlur={() => equivDrafts.clear(sig.signalLengthField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(sig.signalLengthField.fieldId)}
                              onChange={(event) => {
                                const val = event.target.value;
                                if (val === '' || parseNonNegativeInt(val) !== null) {
                                  equivDrafts.stage(c, sig.signalLengthField!, val);
                                }
                              }}
                            />
                            <span className="mono secondary comm-byte-len-unit">B</span>
                          </div>
                        ) : (
                          <span
                            className="mono"
                            title={t('editor.comm.byteLengthHint', {
                              bytes: byteCount,
                              bits: sig.bitLength,
                            })}
                          >
                            {byteCount} B
                          </span>
                        )
                      ) : isFixedFloat && !hasExplicitBitSize ? (
                        <span
                          className="mono comm-fixed-num"
                          title={t('editor.comm.floatFixedWidthHint', {
                            type: sigTypeUpper,
                            bits: sig.bitLength,
                          })}
                        >
                          {sig.bitLength}
                        </span>
                      ) : canEditBitLength && sig.bitLengthField ? (
                        <input
                          type="number"
                          min={1}
                          max={64}
                          className={`cell-input cell-num${isOverflow ? ' is-error' : ''}`}
                          aria-label={`${sig.name} ${t('editor.comm.bitLength')}`}
                          data-field-id={sig.bitLengthField.fieldId}
                          value={equivDrafts.displayValue(sig.bitLengthField, c.changes)}
                          readOnly={Boolean(c.busy)}
                          onFocus={() => {
                            onSelectSignal(sig.id);
                            c.setActiveFieldId(sig.bitLengthField!.fieldId);
                          }}
                          onBlur={() => equivDrafts.clear(sig.bitLengthField!.fieldId)}
                          onKeyDown={handleFieldKeyDown(sig.bitLengthField.fieldId)}
                          onChange={(event) => {
                            const val = event.target.value;
                            if (val === '' || parseNonNegativeInt(val) !== null) {
                              equivDrafts.stage(c, sig.bitLengthField!, val);
                            }
                          }}
                        />
                      ) : (
                        <span className="mono">{sig.bitLength}</span>
                      )}
                    </td>
                    <td
                      onClick={(event) => event.stopPropagation()}
                      title={endianLockedOpaque ? t('editor.comm.uint8nOpaqueOnlyHint') : undefined}
                    >
                      {canEditEndian && sig.endianField && endianChoices.length > 0 ? (
                        <SelectField
                          variant="cell"
                          className="comm-select-endian"
                          ariaLabel={`${sig.name} ${t('editor.comm.endianness')}`}
                          dataFieldId={sig.endianField.fieldId}
                          value={currentEndianLex}
                          disabled={Boolean(c.busy) || endianLockedOpaque}
                          onFocus={() => c.setActiveFieldId(sig.endianField!.fieldId)}
                          onKeyDown={handleFieldKeyDown(sig.endianField.fieldId)}
                          onValueChange={(next) => stageFieldLexeme(c, sig.endianField!, next)}
                          options={endianChoices.map((choice) => ({
                            value: choice,
                            label: endianOptionLabel(choice),
                          }))}
                        />
                      ) : (
                        <span className="mono secondary">
                          {sig.endian === 'Opaque'
                            ? 'Opaque'
                            : sig.endian === 'Intel'
                              ? 'Intel (LE)'
                              : 'Motorola (BE)'}
                        </span>
                      )}
                    </td>
                    <td onClick={(event) => event.stopPropagation()}>
                      {canEditType && sig.signalTypeField ? (
                        <SelectField
                          variant="cell"
                          className="comm-select-type"
                          ariaLabel={`${sig.name} ${t('editor.comm.signalType')}`}
                          dataFieldId={sig.signalTypeField.fieldId}
                          value={effectiveFieldLexeme(sig.signalTypeField, c.changes)}
                          disabled={Boolean(c.busy)}
                          onFocus={() => c.setActiveFieldId(sig.signalTypeField!.fieldId)}
                          onKeyDown={handleFieldKeyDown(sig.signalTypeField.fieldId)}
                          onValueChange={(next) => handleSignalTypeChange(sig, next)}
                          options={sig.signalTypeField.enumeration.map((choice) => ({
                            value: choice,
                            label: signalTypeOptionLabel(choice),
                          }))}
                        />
                      ) : (
                        <span className="mono secondary">
                          {signalTypeOptionLabel(sig.signalTypeLexeme)}
                        </span>
                      )}
                    </td>
                    <td onClick={(event) => event.stopPropagation()}>
                      {canEditInit && sig.initValueField ? (
                        <input
                          type="text"
                          className="cell-input cell-num"
                          aria-label={`${sig.name} ${t('editor.comm.initValue')}`}
                          data-field-id={sig.initValueField.fieldId}
                          value={equivDrafts.displayValue(sig.initValueField, c.changes)}
                          readOnly={Boolean(c.busy)}
                          onFocus={() => c.setActiveFieldId(sig.initValueField!.fieldId)}
                          onBlur={() => equivDrafts.clear(sig.initValueField!.fieldId)}
                          onKeyDown={handleFieldKeyDown(sig.initValueField.fieldId)}
                          onChange={(event) =>
                            equivDrafts.stage(c, sig.initValueField!, event.target.value)
                          }
                        />
                      ) : (
                        <span className="mono">{sig.initValue}</span>
                      )}
                    </td>
                    <td
                      className="mono secondary cell-nowrap"
                      data-signal-scale={sig.id}
                      title={
                        sig.scalingMeta
                          ? `${sig.scaleText}${
                              sig.scalingMeta.min || sig.scalingMeta.max
                                ? ` [${sig.scalingMeta.min ?? '—'}..${sig.scalingMeta.max ?? '—'}]`
                                : ''
                            } — ${t('editor.comm.scaleReadonlyHint')}`
                          : t('editor.comm.scaleReadonlyHint')
                      }
                    >
                      {sig.scaleText}
                    </td>
                    <td className="cell-nowrap">
                      {isOverlap ? (
                        <span className="status-pill-err">{t('editor.comm.statusOverlap')}</span>
                      ) : isOverflow ? (
                        <span className="status-pill-err">{t('editor.comm.statusOverflow')}</span>
                      ) : isUnaligned ? (
                        <span className="status-pill-err">{t('editor.comm.statusUnaligned')}</span>
                      ) : isEndianMismatch ? (
                        <span className="status-pill-err">
                          {sig.isByteArray
                            ? t('editor.comm.statusOpaqueRequired')
                            : t('editor.comm.statusEndianConflict')}
                        </span>
                      ) : sig.isByteArray && byteCount > 1 ? (
                        <span className="mono secondary">
                          Byte {Math.floor(sig.startBit / 8)}–
                          {Math.floor(sig.startBit / 8) + byteCount - 1}
                        </span>
                      ) : (
                        <span className="mono secondary">
                          Byte {Math.floor(sig.startBit / 8)}.{sig.startBit % 8}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={8} className="empty-table-cell">
                  {t('editor.comm.noSignals')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Lower Pane: 8 / 64-Byte Colored Signal Bit Grid */}
      <section
        className="bitgrid-section"
        data-testid="signal-bit-grid"
        aria-label={t('editor.comm.bitGridTitle', { dlc: frame.dlc })}
      >
        <div className="bitgrid-header">
          <div className="bitgrid-title">
            <Grid3x3 size={iconSize.inline} className="bitgrid-title-icon" aria-hidden="true" />
            <span>{t('editor.comm.bitGridTitle', { dlc: frame.dlc })}</span>
            <span className="mono secondary bitgrid-meta">
              ({frame.dlc * 8} bits · b7 MSB → b0 LSB)
            </span>
          </div>
          <div className="bitgrid-controls">
            <span className="mono secondary">
              L = LSB · M = MSB · ← Intel · → Motorola · Opaque (·)
            </span>
            {canCompact ? (
              <button
                type="button"
                className="bitgrid-fold-toggle"
                data-testid="toggle-empty-bytes"
                onClick={onToggleCompactEmpty}
              >
                {compactActive
                  ? t('editor.comm.expandAllBytes', { dlc: frame.dlc })
                  : t('editor.comm.foldEmptyBytes')}
              </button>
            ) : null}
          </div>
        </div>

        {primaryOverlap ? (
          <div className="bitgrid-alert" role="alert" data-testid="bitgrid-overlap-alert">
            <span>
              <strong>{t('editor.comm.overlapAlertTitle')}</strong>{' '}
              <span className="mono">{primaryOverlap.signals.map((s) => s.name).join(' × ')}</span>{' '}
              {t('editor.comm.overlapAlertDetail', { count: primaryOverlap.bits.length })}
            </span>
            {suggestedFreeBit !== null && primaryOverlapTarget ? (
              <button
                type="button"
                className="danger-button"
                onClick={() => moveSignalToBit(primaryOverlapTarget, suggestedFreeBit)}
              >
                {t('editor.comm.quickMoveBit', { bit: suggestedFreeBit })}
              </button>
            ) : null}
          </div>
        ) : analysis.overflows.length > 0 ? (
          <div className="bitgrid-alert" role="alert" data-testid="bitgrid-overflow-alert">
            <span>
              <strong>{t('editor.comm.overflowAlertTitle')}</strong>{' '}
              <span className="mono">{analysis.overflows[0].signal.name}</span>{' '}
              {t('editor.comm.overflowAlertDetail', {
                outCount: analysis.overflows[0].outCount,
                dlc: frame.dlc,
              })}
            </span>
          </div>
        ) : null}

        {frame.signals.length > 0 ? (
          <div className="bitgrid-legend">
            {frame.signals.map((sig, idx) => {
              const paletteIdx = idx % 8;
              const isSel = selectedSignal?.id === sig.id;
              const isErr = overlapIds.has(sig.id) || overflowIds.has(sig.id);
              return (
                <button
                  key={sig.id}
                  type="button"
                  className={`legend-item${isSel ? ' selected' : ''}${isErr ? ' has-err' : ''}`}
                  onClick={() => onSelectSignal(sig.id)}
                >
                  <span className={`sig-swatch sig-palette-${paletteIdx}`} aria-hidden="true" />
                  <span className="mono">{sig.name}</span>
                  {sig.signalGroupName ? (
                    <span
                      className="legend-group-tag mono"
                      title={t('editor.comm.signalGroupMemberHint', {
                        group: sig.signalGroupName,
                      })}
                    >
                      {sig.signalGroupName}
                    </span>
                  ) : null}
                  <span className="mono secondary">
                    {sig.startBit}+{sig.bitLength}b{' '}
                    {sig.endian === 'Opaque' ? 'OPAQUE' : sig.endian === 'Intel' ? 'LE' : 'BE'}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="bitgrid-body">
          {useTwoCols ? (
            <div className="bitgrid-columns cols-2">
              {renderChunk(0, Math.ceil(frame.dlc / 2), false)}
              {renderChunk(Math.ceil(frame.dlc / 2), frame.dlc, false)}
            </div>
          ) : (
            <div className="bitgrid-columns">{renderChunk(0, frame.dlc, compactActive)}</div>
          )}
        </div>
      </section>
    </>
  );
}
