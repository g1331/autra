import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  GitFork,
  Info,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import { isStrictlyOlderFingerprint } from '../../app/refreshQueue';
import type { Workbench } from '../../app/useWorkbench';
import type {
  ComGwDestinationProjection,
  ComGwMappingProjection,
  GatewayPduEndpoint,
  GatewaySignalEndpoint,
  PduRGatewayRouteProjection,
} from '../../ipc/types';
import { Badge, Banner, Button, Card, EmptyState, FilterBar, Section } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import {
  formatBitRange,
  formatGatewayCanId,
  formatIdFormatShort,
  formatSignalScalingText,
  type GatewaySubMode,
  type GatewayViewModel,
} from './model/gateway';
import {
  GatewayCreateDialog,
  GatewayDeleteDialog,
  type GatewayCreateDialogMode,
  type GatewayDeleteTarget,
} from './GatewayAuthoringDialogs';

export type GatewayLocateContext = {
  gwMode: GatewaySubMode;
  sourceChannel: string;
  targetChannel: string;
  selectedId: string | null;
};

function formatTxModeSummary(
  t: (key: string, params?: Record<string, string | number>) => string,
  txMode: string | null | undefined,
  txPeriodMs: number | null | undefined,
): { modeText: string; periodText: string } {
  const upper = txMode?.toUpperCase() ?? '';
  if (upper === 'PERIODIC') {
    return {
      modeText: t('editor.comm.gw.txPeriodic'),
      periodText: txPeriodMs ? `${txPeriodMs} ms` : t('editor.comm.gw.notProvided'),
    };
  }
  if (upper === 'DIRECT') {
    return {
      modeText: t('editor.comm.gw.txDirect'),
      periodText: t('editor.comm.gw.notApplicable'),
    };
  }
  if (upper === 'MIXED') {
    const period = txPeriodMs ? `${txPeriodMs} ms` : t('editor.comm.gw.notProvided');
    return {
      modeText: t('editor.comm.gw.txMixed', { period }),
      periodText: period,
    };
  }
  if (upper === 'NONE') {
    return {
      modeText: t('editor.comm.gw.txNone'),
      periodText: t('editor.comm.gw.notApplicable'),
    };
  }
  return {
    modeText: t('editor.comm.gw.notProvided'),
    periodText: t('editor.comm.gw.notProvided'),
  };
}

function formatRxCondition(
  t: (key: string, params?: Record<string, string | number>) => string,
  sig: GatewaySignalEndpoint | null | undefined,
): string {
  if (!sig) return t('editor.comm.gw.notProvided');
  const proc = sig.rxProcessing?.toUpperCase();
  const base =
    proc === 'IMMEDIATE'
      ? t('editor.comm.gw.rxImmediate')
      : proc === 'DEFERRED'
        ? t('editor.comm.gw.rxDeferred')
        : t('editor.comm.gw.rxOnReceive');
  if (sig.rxTimeoutMs && sig.rxTimeoutMs > 0) {
    return `${base} · T:${sig.rxTimeoutMs} ms`;
  }
  return base;
}

export function CommunicationGatewayPanel({
  controller: c,
  model,
  loading = false,
  loadFailed = false,
  idRadix,
  gwMode,
  onChangeGwMode,
  sourceChannelFilter,
  onChangeSourceChannel,
  targetChannelFilter,
  onChangeTargetChannel,
  sourcePduFilter,
  onClearSourcePduFilter,
  selectedRouteId,
  onSelectRouteId,
  onLocateMatrix,
  onOpenAddChannel,
  dbcActionReasonText,
}: {
  controller: Workbench;
  model: GatewayViewModel;
  loading?: boolean;
  loadFailed?: boolean;
  idRadix: 'hex' | 'dec';
  gwMode: GatewaySubMode;
  onChangeGwMode: (mode: GatewaySubMode) => void;
  sourceChannelFilter: string;
  onChangeSourceChannel: (ch: string) => void;
  targetChannelFilter: string;
  onChangeTargetChannel: (ch: string) => void;
  sourcePduFilter: {
    canIfPduPath: string;
    frameName: string;
    channelId: string;
  } | null;
  onClearSourcePduFilter: () => void;
  selectedRouteId: string | null;
  onSelectRouteId: (id: string | null) => void;
  onLocateMatrix: (
    target: { channelId: string; canIfPduPath?: string | null; signalPath?: string | null },
    returnCtx: GatewayLocateContext,
  ) => void;
  onOpenAddChannel: () => void;
  dbcActionReasonText?: string;
}) {
  const { t, text } = useLocale();
  const [createDialog, setCreateDialog] = useState<GatewayCreateDialogMode | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GatewayDeleteTarget | null>(null);
  const [reloading, setReloading] = useState(false);

  const hasStagedDrafts = c.unapplied || c.changes.length > 0 || c.integrationUnapplied;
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
  const staticMockGatewayReady = Boolean(
    c.projectionStatus === 'idle' &&
    c.gatewayProjectionStatus === 'idle' &&
    c.gatewayProjection !== null,
  );
  const selfMismatch = Boolean(
    mainProjectionMismatch ||
    (hasLiveNativeWorkspace &&
      c.gatewayProjectionFingerprint &&
      currentTargetFp &&
      c.gatewayProjectionFingerprint !== currentTargetFp),
  );
  const projectionTransitionInFlight = c.projectionStatus === 'loading' || Boolean(c.busy);
  const effectiveLoadFailed = Boolean(
    c.projectionStatus === 'error' ||
    (loadFailed && !projectionTransitionInFlight) ||
    (c.gatewayProjectionStatus === 'error' && !selfMismatch),
  );
  const effectiveLoading = Boolean(
    !effectiveLoadFailed &&
    !staticMockGatewayReady &&
    (loading ||
      c.gatewayProjectionStatus === 'loading' ||
      selfMismatch ||
      (hasLiveNativeWorkspace &&
        (c.gatewayProjectionStatus !== 'ready' || c.gatewayProjection === null))),
  );
  const panelNotReady = effectiveLoading || effectiveLoadFailed;
  const effectiveError = c.projectionError ?? c.gatewayProjectionError;
  const singleChannelMode = !panelNotReady && model.channels.length < 2;

  const filteredPduRRoutes = useMemo(() => {
    return model.pdurRoutes.filter((route) => {
      const srcCh = route.sourceEndpoint?.channelId ?? null;
      const dstCh = route.destEndpoint?.channelId ?? null;
      if (sourceChannelFilter !== 'ALL' && srcCh !== sourceChannelFilter) return false;
      if (targetChannelFilter !== 'ALL' && dstCh !== targetChannelFilter) return false;
      if (sourcePduFilter && route.sourceEndpoint?.canIfPduPath !== sourcePduFilter.canIfPduPath) {
        return false;
      }
      return true;
    });
  }, [model.pdurRoutes, sourceChannelFilter, targetChannelFilter, sourcePduFilter]);

  const filteredComMappings = useMemo(() => {
    return model.comMappings.filter((mapping) => {
      const srcCh = mapping.sourceSignal?.channelId ?? null;
      if (sourceChannelFilter !== 'ALL' && srcCh !== sourceChannelFilter) return false;
      if (
        targetChannelFilter !== 'ALL' &&
        !mapping.destinations.some((d) => d.signal?.channelId === targetChannelFilter)
      ) {
        return false;
      }
      if (sourcePduFilter && mapping.sourceSignal?.canIfPduPath !== sourcePduFilter.canIfPduPath) {
        return false;
      }
      return true;
    });
  }, [model.comMappings, sourceChannelFilter, targetChannelFilter, sourcePduFilter]);

  const activePduRRoute: PduRGatewayRouteProjection | null = useMemo(() => {
    if (gwMode !== 'pdur') return null;
    return (
      filteredPduRRoutes.find((r) => r.path === selectedRouteId) ?? filteredPduRRoutes[0] ?? null
    );
  }, [gwMode, filteredPduRRoutes, selectedRouteId]);

  const activeComMapping: ComGwMappingProjection | null = useMemo(() => {
    if (gwMode !== 'com') return null;
    return (
      filteredComMappings.find((m) => m.path === selectedRouteId) ?? filteredComMappings[0] ?? null
    );
  }, [gwMode, filteredComMappings, selectedRouteId]);

  const activeLinkedSourceChannel =
    gwMode === 'pdur'
      ? (activePduRRoute?.sourceEndpoint?.channelId ?? null)
      : gwMode === 'com'
        ? (activeComMapping?.sourceSignal?.channelId ?? null)
        : null;

  const activeLinkedTargetChannels = useMemo(() => {
    const set = new Set<string>();
    if (gwMode === 'pdur' && activePduRRoute?.destEndpoint?.channelId) {
      set.add(activePduRRoute.destEndpoint.channelId);
    } else if (gwMode === 'com' && activeComMapping) {
      for (const dest of activeComMapping.destinations) {
        if (dest.signal?.channelId) set.add(dest.signal.channelId);
      }
    }
    return set;
  }, [gwMode, activePduRRoute, activeComMapping]);

  const currentReturnCtx = (): GatewayLocateContext => ({
    gwMode,
    sourceChannel: sourceChannelFilter,
    targetChannel: targetChannelFilter,
    selectedId:
      gwMode === 'pdur'
        ? (activePduRRoute?.path ?? null)
        : gwMode === 'com'
          ? (activeComMapping?.path ?? null)
          : null,
  });

  const canCreateCurrent =
    !panelNotReady &&
    !c.disabled &&
    !c.busy &&
    !hasStagedDrafts &&
    (gwMode === 'pdur' ? model.canAuthorPduR : model.canAuthorComGw);

  const createBlockedTitle = effectiveLoadFailed
    ? t('editor.arch.loadErrorState')
    : effectiveLoading
      ? t('editor.arch.loadingState')
      : hasStagedDrafts
        ? t('shell.reason.draft')
        : gwMode === 'pdur'
          ? (model.pdurAuthorBlockedReason ?? undefined)
          : (model.comGwAuthorBlockedReason ?? undefined);

  const openCreateFromCurrent = () => {
    if (gwMode === 'com') {
      const firstSig = sourcePduFilter
        ? model.comSignals.find(
            (s) => s.direction === 'rx' && s.canIfPduPath === sourcePduFilter.canIfPduPath,
          )?.signalPath
        : undefined;
      setCreateDialog({
        kind: 'com',
        initialSourceChannel:
          sourcePduFilter?.channelId ??
          (sourceChannelFilter !== 'ALL' ? sourceChannelFilter : null),
        initialSourceSignalPath: firstSig ?? null,
      });
    } else {
      setCreateDialog({
        kind: 'pdur',
        initialSourceChannel:
          sourcePduFilter?.channelId ??
          (sourceChannelFilter !== 'ALL' ? sourceChannelFilter : null),
        initialSourceCanIfPath: sourcePduFilter?.canIfPduPath ?? null,
      });
    }
  };

  const renderPduEndpointCard = (
    ep: GatewayPduEndpoint | null,
    role: 'source' | 'target',
    route: PduRGatewayRouteProjection,
    isSelected: boolean,
  ) => {
    const chLabel = ep?.channelName ?? ep?.channelId ?? t('editor.comm.gw.notProvided');
    const canIdStr = ep
      ? formatGatewayCanId(ep.canId, ep.idFormat, idRadix)
      : t('editor.comm.gw.notProvided');
    const idFmt = ep ? formatIdFormatShort(ep.idFormat) : '—';
    const lenStr = ep && ep.length !== null ? `${ep.length} B` : t('editor.comm.gw.notProvided');
    const hasErr = route.issues.some((i) => i.severity === 'error');
    const dirTone = role === 'source' ? 'rx' : 'tx';
    const dirIcon = role === 'source' ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />;

    return (
      <Card
        key={`${route.path}:${role}`}
        className={`gw-item-card${isSelected ? (role === 'source' ? ' is-selected' : ' is-selected-target') : ''}${hasErr ? ' has-error' : ''}`}
        data-testid={`gw-pdur-${role}-${route.shortName}`}
      >
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={isSelected}
          className="gw-item-select"
          onClick={() => onSelectRouteId(route.path)}
        >
          <span className="gw-item-top">
            <span className="gw-item-title-wrap">
              <Badge
                tone={dirTone}
                icon={dirIcon}
                className={`gw-chip-dir ${dirTone}`}
                data-direction={dirTone}
              >
                {role === 'source' ? 'Rx' : 'Tx'}
              </Badge>
              <span className="mono gw-item-name" title={ep?.canIfPduPath ?? route.path}>
                {ep?.canIfPduName ?? route.shortName}
              </span>
              {isSelected ? (
                <Check
                  size={12}
                  className={`gw-item-selected-icon ${role === 'source' ? 'is-source' : 'is-target'}`}
                  aria-hidden="true"
                  data-testid={`gw-pdur-${role}-selected-cue-${route.shortName}`}
                />
              ) : null}
            </span>
            <span className="gw-item-badges">
              <Badge tone={role === 'source' ? 'info' : 'teal'}>{chLabel}</Badge>
              {hasErr ? (
                <Badge tone="error" emphasis="inline">
                  {t('editor.comm.gw.conflictCount', { count: route.issues.length })}
                </Badge>
              ) : null}
            </span>
          </span>
          <span className="gw-item-meta mono">
            <span className="gw-meta-token">
              {idFmt} {canIdStr}
            </span>
            <span className="gw-meta-token">{ep ? (ep.isFd ? 'CAN FD' : 'Classic') : '—'}</span>
            <span className="gw-meta-token">{lenStr}</span>
            <span className="gw-meta-token">{route.shortName}</span>
          </span>
          <span className="gw-item-path mono" title={ep?.canIfPduPath ?? route.path}>
            {ep?.canIfPduPath ?? route.path}
          </span>
        </Button>
        <div className="gw-item-actions">
          {ep?.channelId ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<MapPin size={iconSize.inline - 2} />}
              className="gw-mini-btn"
              data-testid={`gw-locate-matrix-${role}-${route.shortName}`}
              onClick={() =>
                onLocateMatrix(
                  { channelId: ep.channelId!, canIfPduPath: ep.canIfPduPath },
                  currentReturnCtx(),
                )
              }
            >
              {t('editor.comm.gw.locateMatrix')}
            </Button>
          ) : null}
          {ep?.canIfPduObjectId || route.objectId ? (
            <Button
              variant="ghost"
              size="sm"
              className="gw-mini-btn"
              onClick={() => void c.selectObject((ep?.canIfPduObjectId ?? route.objectId)!)}
            >
              {t('editor.comm.gw.locateTree')}
            </Button>
          ) : null}
        </div>
      </Card>
    );
  };

  const renderComDestCard = (mapping: ComGwMappingProjection, dest: ComGwDestinationProjection) => {
    const sig = dest.signal;
    const chLabel = sig?.channelName ?? sig?.channelId ?? t('editor.comm.gw.notProvided');
    const canIdStr = sig
      ? formatGatewayCanId(sig.canId, sig.idFormat, idRadix)
      : t('editor.comm.gw.notProvided');
    const txInfo = formatTxModeSummary(t, sig?.txMode, sig?.txPeriodMs);
    const hasErr = dest.issues.some((i) => i.severity === 'error');

    return (
      <Card
        key={dest.containerPath}
        className={`gw-item-card is-selected-target${hasErr ? ' has-error' : ''}`}
        data-testid={`gw-com-dest-${dest.containerName}`}
      >
        <div className="gw-item-top">
          <div className="gw-item-title-wrap">
            <Badge
              tone="tx"
              icon={<ArrowUpRight size={11} />}
              className="gw-chip-dir tx"
              data-direction="tx"
            >
              Tx
            </Badge>
            <span
              className="mono gw-item-name"
              title={sig?.signalPath ?? dest.signalPath ?? dest.containerPath}
            >
              {sig?.signalName ??
                dest.signalPath?.split('/').at(-1) ??
                t('editor.comm.gw.notProvided')}
            </span>
          </div>
          <div className="gw-item-badges">
            <Badge tone="teal">{chLabel}</Badge>
            {hasErr ? (
              <Badge tone="error" emphasis="inline">
                {t('editor.comm.gw.conflictCount', { count: dest.issues.length })}
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="gw-item-meta mono">
          <span className="gw-meta-token">
            {sig?.comIpduName ?? t('editor.comm.gw.notProvided')} · {canIdStr}
          </span>
          <span className="gw-meta-token">{formatBitRange(sig?.startBit, sig?.bitLength)}</span>
          <span className="gw-meta-token">
            {sig?.signalType ?? t('editor.comm.gw.notProvided')}
          </span>
          <span className="gw-meta-token">
            {sig?.endianness ?? t('editor.comm.gw.notProvided')}
          </span>
          <span className="gw-meta-token">
            {sig ? formatSignalScalingText(sig) : t('editor.comm.gw.notProvided')}
          </span>
        </div>
        <div className="gw-item-meta">
          <span className="gw-meta-token">
            {t('editor.comm.gw.txModeLabel')}: {txInfo.modeText}
          </span>
          <span className="gw-meta-token mono">
            {t('editor.comm.gw.txPeriodLabel')}: {txInfo.periodText}
          </span>
        </div>
        {dest.issues.length > 0 ? (
          <ul className="gw-bridge-issues">
            {dest.issues.map((issue, idx) => (
              <li
                key={`${issue.code}-${idx}`}
                className={`gw-issue-item ${issue.severity === 'error' ? 'is-error' : 'is-warning'}`}
              >
                {issue.severity === 'error' ? (
                  <CircleAlert size={12} className="gw-issue-icon" aria-hidden="true" />
                ) : (
                  <AlertTriangle size={12} className="gw-issue-icon" aria-hidden="true" />
                )}
                <span>{text(issue.message)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="gw-item-actions">
          {sig?.channelId ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<MapPin size={iconSize.inline - 2} />}
              className="gw-mini-btn"
              data-testid={`gw-locate-matrix-com-dest-${sig.signalName}`}
              onClick={() =>
                onLocateMatrix(
                  {
                    channelId: sig.channelId!,
                    canIfPduPath: sig.canIfPduPath,
                    signalPath: sig.signalPath,
                  },
                  currentReturnCtx(),
                )
              }
            >
              {t('editor.comm.gw.locateMatrix')}
            </Button>
          ) : null}
          {sig?.signalObjectId || dest.objectId ? (
            <Button
              variant="ghost"
              size="sm"
              className="gw-mini-btn"
              onClick={() => void c.selectObject((sig?.signalObjectId ?? dest.objectId)!)}
            >
              {t('editor.comm.gw.locateTree')}
            </Button>
          ) : null}
          {!c.disabled && !hasStagedDrafts ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<Trash2 size={iconSize.inline - 2} />}
              className="gw-mini-btn is-danger"
              data-testid={`gw-delete-com-branch-${dest.containerName}`}
              onClick={() =>
                setDeleteTarget({
                  kind: 'com',
                  mappingPath: mapping.path,
                  destinationPath: mapping.destinations.length > 1 ? dest.containerPath : null,
                  label: mapping.shortName,
                  branchLabel: sig?.signalName ?? dest.containerName,
                })
              }
            >
              {t('editor.comm.gw.deleteAction')}
            </Button>
          ) : null}
        </div>
      </Card>
    );
  };

  return (
    <Section
      className="comm-gateway-section comm-gw-shell"
      aria-label={t('editor.comm.gatewayTab')}
      data-testid="comm-gateway-panel"
    >
      {/* Top Mode Switcher + Unique Primary Authoring Action */}
      <div className="gw-mode-bar">
        <div
          className="seg-group"
          role="tablist"
          aria-label={t('editor.comm.gw.modeAria')}
          data-testid="gw-mode-switcher"
        >
          <Button
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={gwMode === 'pdur'}
            className={`seg-btn${gwMode === 'pdur' ? ' active' : ''}`}
            data-testid="gw-mode-pdur"
            onClick={() => onChangeGwMode('pdur')}
          >
            {t('editor.comm.gw.tabPduR', { count: panelNotReady ? '—' : model.pdurCount })}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={gwMode === 'com'}
            className={`seg-btn${gwMode === 'com' ? ' active' : ''}`}
            data-testid="gw-mode-com"
            onClick={() => onChangeGwMode('com')}
          >
            {t('editor.comm.gw.tabCom', { count: panelNotReady ? '—' : model.comMappingCount })}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={gwMode === 'other'}
            className={`seg-btn${gwMode === 'other' ? ' active' : ''}`}
            data-testid="gw-mode-other"
            onClick={() => onChangeGwMode('other')}
          >
            {t('editor.comm.gw.tabOther', { count: panelNotReady ? '—' : model.otherCount })}
          </Button>
        </div>

        <div className="gw-mode-actions">
          {c.native ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<RefreshCw size={iconSize.inline - 2} />}
              className="gw-mini-btn"
              disabled={reloading || Boolean(c.busy)}
              disabledReason={
                c.busy
                  ? t('shell.busy', { operation: text(c.busy) })
                  : t('editor.comm.gw.reloadingHint')
              }
              data-testid="gw-reload-projection-btn"
              onClick={() => {
                setReloading(true);
                void c.loadGatewayProjection({ force: true }).finally(() => setReloading(false));
              }}
            >
              {t('editor.comm.gw.reloadView')}
            </Button>
          ) : null}
          {gwMode !== 'other' ? (
            <Button
              variant="primary"
              size="md"
              icon={<Plus size={iconSize.inline} />}
              className="gw-primary-cta"
              disabled={!canCreateCurrent}
              disabledReason={createBlockedTitle}
              data-testid={gwMode === 'pdur' ? 'gw-add-pdur-btn' : 'gw-add-com-btn'}
              onClick={openCreateFromCurrent}
            >
              {gwMode === 'pdur' ? t('editor.comm.gw.addPduR') : t('editor.comm.gw.addCom')}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Gateway Projection Load Error / Loading Banners */}
      {effectiveLoadFailed ? (
        <Banner
          tone="error"
          className="gw-notice-strip is-error"
          data-testid="gw-load-error-banner"
        >
          <div className="gw-notice-main">
            <ShieldAlert size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">{t('shell.ipc.gateway_projection')}</span>
              {effectiveError ? (
                <span className="gw-notice-desc" data-copy-role="diagnostic">
                  {text(effectiveError)}
                </span>
              ) : null}
            </div>
          </div>
          <div className="gw-notice-actions">
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={iconSize.inline - 2} />}
              className="gw-mini-btn"
              disabled={reloading || Boolean(c.busy)}
              data-testid="gw-retry-projection-btn"
              onClick={() => {
                setReloading(true);
                void c.loadGatewayProjection({ force: true }).finally(() => setReloading(false));
              }}
            >
              {t('action.retryRead')}
            </Button>
          </div>
        </Banner>
      ) : effectiveLoading ? (
        <Banner
          tone="info"
          className="gw-notice-strip is-info"
          data-testid="gw-loading-banner"
          role="status"
        >
          <div className="gw-notice-main">
            <Info size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">{t('editor.arch.loadingState')}</span>
            </div>
          </div>
        </Banner>
      ) : null}

      {/* Explicit Com Signal Generation Boundary Notice (1A) */}
      {gwMode === 'com' ? (
        <Banner
          tone="warning"
          className="gw-notice-strip is-warning"
          data-testid="gw-com-generation-notice"
        >
          <div className="gw-notice-main">
            <AlertTriangle size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">{t('editor.comm.gw.comGenNoticeTitle')}</span>
              <span
                className="gw-notice-desc"
                data-copy-role="standing"
                data-copy-key="editor.comm.gw.comGenNoticeBody"
              >
                {t('editor.comm.gw.comGenNoticeBody')}
              </span>
            </div>
          </div>
          <div className="gw-notice-actions">
            {model.comMappings.length > 0 ? (
              <Badge tone="success">{t('editor.comm.gw.configWrittenBadge')}</Badge>
            ) : null}
            <Badge tone="warning">{t('editor.comm.gw.genUnavailableBadge')}</Badge>
          </div>
        </Banner>
      ) : null}

      {/* Single-channel (<2 CAN) Read-Only Notice */}
      {singleChannelMode && gwMode !== 'other' ? (
        <Banner
          tone="info"
          className="gw-notice-strip is-info"
          data-testid="gw-single-channel-notice"
        >
          <div className="gw-notice-main">
            <Info size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">
                {t('editor.comm.gw.singleChannelTitle', { count: model.channels.length })}
              </span>
              <span
                className="gw-notice-desc"
                data-copy-role="standing"
                data-copy-key="editor.comm.gw.singleChannelHint"
              >
                {t('editor.comm.gw.singleChannelHint')}
              </span>
            </div>
          </div>
          <div className="gw-notice-actions">
            <Button
              variant="ghost"
              size="sm"
              icon={<Plus size={iconSize.inline - 2} />}
              className="gw-mini-btn"
              disabled={Boolean(dbcActionReasonText)}
              disabledReason={dbcActionReasonText}
              data-testid="gw-single-channel-add-btn"
              onClick={onOpenAddChannel}
            >
              {t('editor.comm.addChannel')}
            </Button>
          </div>
        </Banner>
      ) : null}

      {/* Forwarding Cycle Alert Banner */}
      {model.cycles.length > 0 && gwMode !== 'other' ? (
        <Banner tone="error" className="gw-notice-strip is-error" data-testid="gw-cycle-banner">
          <div className="gw-notice-main">
            <ShieldAlert size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">
                {t('editor.comm.gw.cycleBannerTitle', { count: model.cycles.length })}
              </span>
              {model.cycles.map((cycle, idx) => (
                <span
                  key={`${cycle.kind}-${idx}`}
                  className="gw-notice-desc mono"
                  data-copy-role="diagnostic"
                >
                  {cycle.chain.join(' → ')}
                </span>
              ))}
            </div>
          </div>
        </Banner>
      ) : null}

      {/* Temporary Filter Banner when jumped from Matrix Rx row */}
      {sourcePduFilter && gwMode !== 'other' ? (
        <Banner tone="info" className="gw-notice-strip is-info" data-testid="gw-temp-filter-banner">
          <div className="gw-notice-main">
            <MapPin size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">{t('editor.comm.gw.tempFilterBanner')}</span>
              <span className="gw-notice-desc mono" data-copy-role="data">
                {sourcePduFilter.frameName}
              </span>
            </div>
          </div>
          <div className="gw-notice-actions">
            {canCreateCurrent ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus size={iconSize.inline - 2} />}
                className="gw-mini-btn"
                data-testid="gw-create-from-source-btn"
                onClick={openCreateFromCurrent}
              >
                {t('editor.comm.gw.createFromSource')}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              icon={<X size={iconSize.inline - 2} />}
              className="gw-mini-btn"
              data-testid="gw-clear-temp-filter-btn"
              onClick={onClearSourcePduFilter}
            >
              {t('editor.comm.gw.clearTempFilter')}
            </Button>
          </div>
        </Banner>
      ) : null}

      {/* Pinned Dual Physical Channel Filter Bar */}
      {gwMode !== 'other' ? (
        <FilterBar className="gw-channel-filter-bar" data-testid="gw-channel-filter-bar">
          <div
            className="gw-channel-group"
            role="group"
            aria-label={t('editor.comm.gw.sourceRxFilter')}
          >
            <span className="gw-channel-group-label">
              <Badge
                tone="rx"
                icon={<ArrowDownLeft size={11} />}
                className="gw-chip-dir rx"
                data-direction="rx"
              >
                Rx
              </Badge>
              <span>{t('editor.comm.gw.sourceRxFilter')}</span>
            </span>
            <Button
              variant="secondary"
              size="sm"
              className={`gw-channel-chip${sourceChannelFilter === 'ALL' ? ' is-active' : ''}`}
              aria-pressed={sourceChannelFilter === 'ALL'}
              data-testid="gw-src-channel-ALL"
              onClick={() => onChangeSourceChannel('ALL')}
            >
              {t('editor.comm.gw.allChannels')}
            </Button>
            {model.channels.map((ch) => {
              const linked = activeLinkedSourceChannel === ch.id;
              return (
                <Button
                  key={`src-${ch.id}`}
                  variant="secondary"
                  size="sm"
                  className={`gw-channel-chip${sourceChannelFilter === ch.id ? ' is-active' : ''}${linked ? ' is-linked-source' : ''}`}
                  aria-pressed={sourceChannelFilter === ch.id}
                  data-testid={`gw-src-channel-${ch.name}`}
                  data-linked={linked ? 'true' : 'false'}
                  onClick={() => onChangeSourceChannel(ch.id)}
                >
                  <span>{ch.name}</span>
                  <Badge
                    tone="rx"
                    icon={<ArrowDownLeft size={10} />}
                    className="gw-chip-dir rx"
                    data-direction="rx"
                  >
                    Rx
                  </Badge>
                </Button>
              );
            })}
          </div>

          <span className="gw-channel-arrow" aria-hidden="true">
            <ArrowRight size={iconSize.control} />
          </span>

          <div
            className="gw-channel-group"
            role="group"
            aria-label={t('editor.comm.gw.targetTxFilter')}
          >
            <span className="gw-channel-group-label">
              <Badge
                tone="tx"
                icon={<ArrowUpRight size={11} />}
                className="gw-chip-dir tx"
                data-direction="tx"
              >
                Tx
              </Badge>
              <span>{t('editor.comm.gw.targetTxFilter')}</span>
            </span>
            <Button
              variant="secondary"
              size="sm"
              className={`gw-channel-chip${targetChannelFilter === 'ALL' ? ' is-active' : ''}`}
              aria-pressed={targetChannelFilter === 'ALL'}
              data-testid="gw-dst-channel-ALL"
              onClick={() => onChangeTargetChannel('ALL')}
            >
              {t('editor.comm.gw.allChannels')}
            </Button>
            {model.channels.map((ch) => {
              const linked = activeLinkedTargetChannels.has(ch.id);
              return (
                <Button
                  key={`dst-${ch.id}`}
                  variant="secondary"
                  size="sm"
                  className={`gw-channel-chip${targetChannelFilter === ch.id ? ' is-active' : ''}${linked ? ' is-linked-target' : ''}`}
                  aria-pressed={targetChannelFilter === ch.id}
                  data-testid={`gw-dst-channel-${ch.name}`}
                  data-linked={linked ? 'true' : 'false'}
                  onClick={() => onChangeTargetChannel(ch.id)}
                >
                  <span>{ch.name}</span>
                  <Badge
                    tone="tx"
                    icon={<ArrowUpRight size={10} />}
                    className="gw-chip-dir tx"
                    data-direction="tx"
                  >
                    Tx
                  </Badge>
                </Button>
              );
            })}
          </div>
        </FilterBar>
      ) : null}

      {/* Main Content Area by Mode */}
      {panelNotReady ? null : gwMode === 'pdur' ? (
        filteredPduRRoutes.length === 0 ? (
          <Card className="gw-empty-box" data-testid="gw-pdur-empty">
            <p>
              {sourcePduFilter
                ? t('editor.comm.gw.emptyFromSource')
                : t('editor.comm.gw.emptyPduR')}
            </p>
            {canCreateCurrent ? (
              <Button
                variant="secondary"
                size="md"
                icon={<Plus size={iconSize.inline} />}
                className="gw-primary-cta"
                onClick={openCreateFromCurrent}
              >
                {sourcePduFilter
                  ? t('editor.comm.gw.createFromSource')
                  : t('editor.comm.gw.addPduR')}
              </Button>
            ) : null}
          </Card>
        ) : (
          <div className="gw-workspace-grid" data-testid="gw-pdur-workspace">
            {/* Left Pane: Source Rx */}
            <div className="gw-pane">
              <div className="gw-pane-head">
                <span className="gw-pane-title">{t('editor.comm.gw.sourceColumnTitle')}</span>
                <span className="gw-pane-count mono">{filteredPduRRoutes.length}</span>
              </div>
              <div className="gw-pane-list">
                {filteredPduRRoutes.map((route) =>
                  renderPduEndpointCard(
                    route.sourceEndpoint,
                    'source',
                    route,
                    activePduRRoute?.path === route.path,
                  ),
                )}
              </div>
            </div>

            {/* Center Bridge: Strategy Summary */}
            {activePduRRoute ? (
              <Card className="gw-bridge-card" data-testid="gw-pdur-strategy-bridge">
                <div className="gw-bridge-head">
                  <span className="gw-bridge-title mono" title={activePduRRoute.path}>
                    {activePduRRoute.shortName}
                  </span>
                  <Badge tone="info">{t('editor.comm.gw.wholeFrameForward')}</Badge>
                </div>

                <div
                  className={`gw-bridge-rail${activePduRRoute.issues.some((i) => i.severity === 'error') ? ' has-error' : ''}`}
                >
                  <span className="gw-rail-channel">
                    {activePduRRoute.sourceEndpoint?.channelName ?? t('editor.comm.gw.notProvided')}{' '}
                    Rx
                  </span>
                  <ArrowRight size={iconSize.inline} aria-hidden="true" />
                  <span className="gw-rail-channel">
                    {activePduRRoute.destEndpoint?.channelName ?? t('editor.comm.gw.notProvided')}{' '}
                    Tx
                  </span>
                </div>

                <dl className="gw-bridge-kv">
                  <dt>{t('editor.comm.routeCanIds')}</dt>
                  <dd className="mono" data-testid="gw-bridge-can-ids">
                    {formatGatewayCanId(
                      activePduRRoute.sourceEndpoint?.canId,
                      activePduRRoute.sourceEndpoint?.idFormat ?? 'unknown',
                      idRadix,
                    )}{' '}
                    →{' '}
                    {formatGatewayCanId(
                      activePduRRoute.destEndpoint?.canId,
                      activePduRRoute.destEndpoint?.idFormat ?? 'unknown',
                      idRadix,
                    )}
                  </dd>
                  <dt>{t('editor.comm.gw.rxConditionLabel')}</dt>
                  <dd>{t('editor.comm.gw.rxOnReceive')}</dd>
                  <dt>{t('editor.comm.gw.routeConditionLabel')}</dt>
                  <dd>
                    {activePduRRoute.strategy === 'receive_trigger'
                      ? t('editor.comm.gw.strategyReceiveTrigger')
                      : activePduRRoute.strategy === 'trigger_transmit'
                        ? t('editor.comm.gw.strategyTriggerTransmit')
                        : t('editor.comm.gw.notProvided')}
                  </dd>
                  <dt>{t('editor.comm.gw.txModeLabel')}</dt>
                  <dd>{t('editor.comm.gw.strategyReceiveTrigger')}</dd>
                  <dt>{t('editor.comm.gw.txPeriodLabel')}</dt>
                  <dd>{t('editor.comm.gw.notApplicable')}</dd>
                </dl>

                <div className="gw-bridge-status-row">
                  <Badge tone="neutral">{t('editor.comm.gw.configWrittenBadge')}</Badge>
                  <Badge
                    tone={activePduRRoute.generationSupported ? 'success' : 'error'}
                    emphasis={activePduRRoute.generationSupported ? 'solid' : 'inline'}
                  >
                    {activePduRRoute.generationSupported
                      ? t('editor.comm.gw.genReadyBadge')
                      : t('editor.comm.gw.genUnavailableBadge')}
                  </Badge>
                </div>

                {activePduRRoute.issues.length > 0 ? (
                  <ul className="gw-bridge-issues">
                    {activePduRRoute.issues.map((issue, idx) => (
                      <li
                        key={`${issue.code}-${idx}`}
                        className={`gw-issue-item ${issue.severity === 'error' ? 'is-error' : 'is-warning'}`}
                      >
                        {issue.severity === 'error' ? (
                          <CircleAlert size={12} className="gw-issue-icon" aria-hidden="true" />
                        ) : (
                          <AlertTriangle size={12} className="gw-issue-icon" aria-hidden="true" />
                        )}
                        <span>{text(issue.message)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="gw-bridge-footer">
                  {activePduRRoute.objectId ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gw-mini-btn"
                      onClick={() => void c.selectObject(activePduRRoute.objectId!)}
                    >
                      {t('editor.comm.gw.locateTree')}
                    </Button>
                  ) : null}
                  {!c.disabled && !hasStagedDrafts ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Trash2 size={iconSize.inline - 2} />}
                      className="gw-mini-btn is-danger"
                      data-testid={`gw-delete-pdur-${activePduRRoute.shortName}`}
                      onClick={() =>
                        setDeleteTarget({
                          kind: 'pdur',
                          path: activePduRRoute.path,
                          label: activePduRRoute.shortName,
                        })
                      }
                    >
                      {t('editor.comm.gw.deleteAction')}
                    </Button>
                  ) : null}
                </div>
              </Card>
            ) : null}

            {/* Right Pane: Target Tx */}
            <div className="gw-pane">
              <div className="gw-pane-head">
                <span className="gw-pane-title">{t('editor.comm.gw.targetColumnTitle')}</span>
                <span className="gw-pane-count mono">{filteredPduRRoutes.length}</span>
              </div>
              <div className="gw-pane-list">
                {filteredPduRRoutes.map((route) =>
                  renderPduEndpointCard(
                    route.destEndpoint,
                    'target',
                    route,
                    activePduRRoute?.path === route.path,
                  ),
                )}
              </div>
            </div>
          </div>
        )
      ) : gwMode === 'com' ? (
        filteredComMappings.length === 0 ? (
          <Card className="gw-empty-box" data-testid="gw-com-empty">
            <p>
              {sourcePduFilter ? t('editor.comm.gw.emptyFromSource') : t('editor.comm.gw.emptyCom')}
            </p>
            {canCreateCurrent ? (
              <Button
                variant="secondary"
                size="md"
                icon={<Plus size={iconSize.inline} />}
                className="gw-primary-cta"
                onClick={openCreateFromCurrent}
              >
                {sourcePduFilter
                  ? t('editor.comm.gw.createFromSource')
                  : t('editor.comm.gw.addCom')}
              </Button>
            ) : null}
          </Card>
        ) : (
          <div className="gw-workspace-grid" data-testid="gw-com-workspace">
            {/* Left Pane: Source Rx Com Signals */}
            <div className="gw-pane">
              <div className="gw-pane-head">
                <span className="gw-pane-title">{t('editor.comm.gw.sourceColumnTitle')}</span>
                <span className="gw-pane-count mono">{filteredComMappings.length}</span>
              </div>
              <div className="gw-pane-list">
                {filteredComMappings.map((mapping) => {
                  const src = mapping.sourceSignal;
                  const isSel = activeComMapping?.path === mapping.path;
                  const totalIssues =
                    mapping.issues.length +
                    mapping.destinations.reduce((acc, d) => acc + d.issues.length, 0);
                  const chLabel =
                    src?.channelName ?? src?.channelId ?? t('editor.comm.gw.notProvided');

                  return (
                    <Card
                      key={mapping.path}
                      className={`gw-item-card${isSel ? ' is-selected' : ''}${totalIssues > 0 ? ' has-error' : ''}`}
                      data-testid={`gw-com-source-${mapping.shortName}`}
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-pressed={isSel}
                        className="gw-item-select"
                        onClick={() => onSelectRouteId(mapping.path)}
                      >
                        <span className="gw-item-top">
                          <span className="gw-item-title-wrap">
                            <Badge
                              tone="rx"
                              icon={<ArrowDownLeft size={11} />}
                              className="gw-chip-dir rx"
                              data-direction="rx"
                            >
                              Rx
                            </Badge>
                            <span
                              className="mono gw-item-name"
                              title={src?.signalPath ?? mapping.sourceSignalPath ?? mapping.path}
                            >
                              {src?.signalName ?? mapping.shortName}
                            </span>
                            {isSel ? (
                              <Check
                                size={12}
                                className="gw-item-selected-icon is-source"
                                aria-hidden="true"
                                data-testid={`gw-com-source-selected-cue-${mapping.shortName}`}
                              />
                            ) : null}
                          </span>
                          <span className="gw-item-badges">
                            <Badge tone="info">{chLabel}</Badge>
                            {mapping.destinations.length > 1 ? (
                              <Badge tone="neutral">
                                {t('editor.comm.gw.branchCount', {
                                  count: mapping.destinations.length,
                                })}
                              </Badge>
                            ) : null}
                            {totalIssues > 0 ? (
                              <Badge tone="error" emphasis="inline">
                                {t('editor.comm.gw.conflictCount', { count: totalIssues })}
                              </Badge>
                            ) : null}
                          </span>
                        </span>
                        <span className="gw-item-meta mono">
                          <span className="gw-meta-token">
                            {src?.comIpduName ?? t('editor.comm.gw.notProvided')} ·{' '}
                            {src
                              ? formatGatewayCanId(src.canId, src.idFormat, idRadix)
                              : t('editor.comm.gw.notProvided')}
                          </span>
                          <span className="gw-meta-token">
                            {formatBitRange(src?.startBit, src?.bitLength)}
                          </span>
                          <span className="gw-meta-token">
                            {src?.signalType ?? t('editor.comm.gw.notProvided')}
                          </span>
                          <span className="gw-meta-token">
                            {src?.endianness ?? t('editor.comm.gw.notProvided')}
                          </span>
                          <span className="gw-meta-token">
                            {src ? formatSignalScalingText(src) : t('editor.comm.gw.notProvided')}
                          </span>
                        </span>
                      </Button>
                      <div className="gw-item-actions">
                        {src?.channelId ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={<MapPin size={iconSize.inline - 2} />}
                            className="gw-mini-btn"
                            data-testid={`gw-locate-matrix-com-src-${mapping.shortName}`}
                            onClick={() =>
                              onLocateMatrix(
                                {
                                  channelId: src.channelId!,
                                  canIfPduPath: src.canIfPduPath,
                                  signalPath: src.signalPath,
                                },
                                currentReturnCtx(),
                              )
                            }
                          >
                            {t('editor.comm.gw.locateMatrix')}
                          </Button>
                        ) : null}
                        {src?.signalObjectId || mapping.objectId ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="gw-mini-btn"
                            onClick={() =>
                              void c.selectObject((src?.signalObjectId ?? mapping.objectId)!)
                            }
                          >
                            {t('editor.comm.gw.locateTree')}
                          </Button>
                        ) : null}
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>

            {/* Center Bridge: Com Signal Strategy Summary */}
            {activeComMapping ? (
              <Card className="gw-bridge-card" data-testid="gw-com-strategy-bridge">
                <div className="gw-bridge-head">
                  <span className="gw-bridge-title mono" title={activeComMapping.path}>
                    {activeComMapping.shortName}
                  </span>
                  <Badge tone="info">{t('editor.comm.gw.signalMappingBadge')}</Badge>
                </div>

                <div
                  className={`gw-bridge-rail${activeComMapping.issues.length > 0 ? ' has-error' : ''}`}
                >
                  <span className="gw-rail-channel">
                    {activeComMapping.sourceSignal?.channelName ?? t('editor.comm.gw.notProvided')}{' '}
                    Rx
                  </span>
                  <ArrowRight size={iconSize.inline} aria-hidden="true" />
                  <span className="gw-rail-channel">
                    {activeComMapping.destinations.length === 1
                      ? `${activeComMapping.destinations[0]!.signal?.channelName ?? t('editor.comm.gw.notProvided')} Tx`
                      : t('editor.comm.gw.branchCount', {
                          count: activeComMapping.destinations.length,
                        })}
                  </span>
                </div>

                {(() => {
                  const firstDest = activeComMapping.destinations[0]?.signal;
                  const txInfo = formatTxModeSummary(t, firstDest?.txMode, firstDest?.txPeriodMs);
                  return (
                    <dl className="gw-bridge-kv">
                      <dt>{t('editor.comm.gw.rxConditionLabel')}</dt>
                      <dd>{formatRxCondition(t, activeComMapping.sourceSignal)}</dd>
                      <dt>{t('editor.comm.gw.routeConditionLabel')}</dt>
                      <dd>ComGwMapping</dd>
                      <dt>{t('editor.comm.gw.txModeLabel')}</dt>
                      <dd>{txInfo.modeText}</dd>
                      <dt>{t('editor.comm.gw.txPeriodLabel')}</dt>
                      <dd className="mono">{txInfo.periodText}</dd>
                    </dl>
                  );
                })()}

                <div className="gw-bridge-status-row">
                  <Badge tone="success">{t('editor.comm.gw.configWrittenBadge')}</Badge>
                  <Badge tone="warning">{t('editor.comm.gw.genUnavailableBadge')}</Badge>
                </div>

                {activeComMapping.issues.length > 0 ? (
                  <ul className="gw-bridge-issues">
                    {activeComMapping.issues.map((issue, idx) => (
                      <li
                        key={`${issue.code}-${idx}`}
                        className={`gw-issue-item ${issue.severity === 'error' ? 'is-error' : 'is-warning'}`}
                      >
                        {issue.severity === 'error' ? (
                          <CircleAlert size={12} className="gw-issue-icon" aria-hidden="true" />
                        ) : (
                          <AlertTriangle size={12} className="gw-issue-icon" aria-hidden="true" />
                        )}
                        <span>{text(issue.message)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="gw-bridge-footer">
                  {canCreateCurrent && activeComMapping.sourceSignal ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<GitFork size={iconSize.inline - 2} />}
                      className="gw-mini-btn"
                      data-testid={`gw-add-com-branch-${activeComMapping.shortName}`}
                      onClick={() =>
                        setCreateDialog({
                          kind: 'com-branch',
                          mappingPath: activeComMapping.path,
                          mappingName: activeComMapping.shortName,
                          sourceSignalPath: activeComMapping.sourceSignal!.signalPath,
                        })
                      }
                    >
                      {t('editor.comm.gw.addBranch')}
                    </Button>
                  ) : null}
                  {!c.disabled && !hasStagedDrafts ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Trash2 size={iconSize.inline - 2} />}
                      className="gw-mini-btn is-danger"
                      data-testid={`gw-delete-com-${activeComMapping.shortName}`}
                      onClick={() =>
                        setDeleteTarget({
                          kind: 'com',
                          mappingPath: activeComMapping.path,
                          destinationPath: null,
                          label: activeComMapping.shortName,
                        })
                      }
                    >
                      {t('editor.comm.gw.deleteAction')}
                    </Button>
                  ) : null}
                </div>
              </Card>
            ) : null}

            {/* Right Pane: Target Tx Destination Signal Branches */}
            <div className="gw-pane">
              <div className="gw-pane-head">
                <span className="gw-pane-title">{t('editor.comm.gw.targetColumnTitle')}</span>
                <span className="gw-pane-count mono">
                  {activeComMapping?.destinations.length ?? 0}
                </span>
              </div>
              <div className="gw-pane-list">
                {activeComMapping
                  ? activeComMapping.destinations.map((dest) =>
                      renderComDestCard(activeComMapping, dest),
                    )
                  : null}
              </div>
            </div>
          </div>
        )
      ) : model.otherRoutes.length === 0 ? (
        <EmptyState
          compact
          title={t('editor.comm.gw.emptyOther')}
          action={{
            label: t('editor.comm.gw.addPduR'),
            variant: 'ghost',
            onClick: () => onChangeGwMode('pdur'),
          }}
        />
      ) : (
        <div className="eng-table-wrap" data-testid="gw-other-routes-table">
          <table className="eng-table gw-other-table">
            <thead>
              <tr>
                <th scope="col">{t('editor.comm.routePdu')}</th>
                <th scope="col">{t('editor.comm.gw.otherSourceMod')}</th>
                <th scope="col">{t('editor.comm.gw.otherTargetMod')}</th>
                <th scope="col">{t('editor.comm.gw.otherChannelCanId')}</th>
                <th scope="col">{t('editor.comm.routeAction')}</th>
              </tr>
            </thead>
            <tbody>
              {model.otherRoutes.map((route) => (
                <tr key={route.path}>
                  <td className="mono cell-strong" title={route.path}>
                    <span className="cell-ellipsis">{route.pduName}</span>
                  </td>
                  <td>
                    <Badge tone="info">{route.sourceModule}</Badge>
                  </td>
                  <td>
                    <Badge tone="teal">{route.destinationModule}</Badge>
                  </td>
                  <td className="mono secondary">
                    {route.channelName
                      ? `${route.channelName} · ${formatGatewayCanId(route.canId, route.idFormat, idRadix)}`
                      : '—'}
                  </td>
                  <td>
                    <div className="diag-row-actions">
                      {route.channelId && route.canIfPduPath ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<MapPin size={iconSize.inline - 2} />}
                          className="gw-mini-btn"
                          onClick={() =>
                            onLocateMatrix(
                              {
                                channelId: route.channelId!,
                                canIfPduPath: route.canIfPduPath,
                              },
                              currentReturnCtx(),
                            )
                          }
                        >
                          {t('editor.comm.gw.locateMatrix')}
                        </Button>
                      ) : null}
                      {route.objectId ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="gw-mini-btn"
                          onClick={() => void c.selectObject(route.objectId!)}
                        >
                          {t('editor.comm.gw.locateTree')}
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Authoring Create / Add Branch Dialog */}
      {createDialog ? (
        <GatewayCreateDialog
          mode={createDialog}
          controller={c}
          model={model}
          idRadix={idRadix}
          onClose={() => setCreateDialog(null)}
          onApplied={(createdPath, targetMode) => {
            onChangeGwMode(targetMode);
            onSelectRouteId(createdPath);
          }}
          onLocateExisting={(routePath, targetMode) => {
            onChangeGwMode(targetMode);
            onChangeSourceChannel('ALL');
            onChangeTargetChannel('ALL');
            onClearSourcePduFilter();
            onSelectRouteId(routePath);
          }}
          onSwitchToCom={(srcCh) => {
            setCreateDialog({
              kind: 'com',
              initialSourceChannel: srcCh,
            });
          }}
        />
      ) : null}

      {/* Safe Delete Dialog */}
      {deleteTarget ? (
        <GatewayDeleteDialog
          target={deleteTarget}
          controller={c}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            onSelectRouteId(null);
          }}
        />
      ) : null}
    </Section>
  );
}
