import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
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
import type { Workbench } from '../../app/useWorkbench';
import type {
  ComGwDestinationProjection,
  ComGwMappingProjection,
  GatewayPduEndpoint,
  GatewaySignalEndpoint,
  PduRGatewayRouteProjection,
} from '../../ipc/types';
import { EmptyState } from '../../shared/ui/Primitives';
import { DisabledTooltip } from '../../shared/ui/Tooltip';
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
  const singleChannelMode = model.channels.length < 2;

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
    !c.disabled &&
    !c.busy &&
    !hasStagedDrafts &&
    (gwMode === 'pdur' ? model.canAuthorPduR : model.canAuthorComGw);

  const createBlockedTitle = hasStagedDrafts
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

    return (
      <div
        key={`${route.path}:${role}`}
        role="button"
        tabIndex={0}
        className={`gw-item-card${isSelected ? (role === 'source' ? ' is-selected' : ' is-selected-target') : ''}${hasErr ? ' has-error' : ''}`}
        data-testid={`gw-pdur-${role}-${route.shortName}`}
        onClick={() => onSelectRouteId(route.path)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectRouteId(route.path);
          }
        }}
      >
        <div className="gw-item-top">
          <div className="gw-item-title-wrap">
            <span className={`gw-chip-dir ${role === 'source' ? 'rx' : 'tx'}`}>
              {role === 'source' ? 'Rx' : 'Tx'}
            </span>
            <span className="mono gw-item-name" title={ep?.canIfPduPath ?? route.path}>
              {ep?.canIfPduName ?? route.shortName}
            </span>
          </div>
          <div className="gw-item-badges">
            <span className={`gw-pill ${role === 'source' ? 'blue' : 'teal'}`}>{chLabel}</span>
            {hasErr ? (
              <span className="gw-pill err">
                {t('editor.comm.gw.conflictCount', { count: route.issues.length })}
              </span>
            ) : null}
          </div>
        </div>
        <div className="gw-item-meta mono">
          <span className="gw-meta-token">
            {idFmt} {canIdStr}
          </span>
          <span className="gw-meta-token">{ep ? (ep.isFd ? 'CAN FD' : 'Classic') : '—'}</span>
          <span className="gw-meta-token">{lenStr}</span>
          <span className="gw-meta-token">{route.shortName}</span>
        </div>
        <div className="gw-item-path mono" title={ep?.canIfPduPath ?? route.path}>
          {ep?.canIfPduPath ?? route.path}
        </div>
        <div className="gw-item-actions" onClick={(e) => e.stopPropagation()}>
          {ep?.channelId ? (
            <button
              type="button"
              className="ghost-button gw-mini-btn"
              data-testid={`gw-locate-matrix-${role}-${route.shortName}`}
              onClick={() =>
                onLocateMatrix(
                  { channelId: ep.channelId!, canIfPduPath: ep.canIfPduPath },
                  currentReturnCtx(),
                )
              }
            >
              <MapPin size={iconSize.inline - 2} aria-hidden="true" />
              <span>{t('editor.comm.gw.locateMatrix')}</span>
            </button>
          ) : null}
          {ep?.canIfPduObjectId || route.objectId ? (
            <button
              type="button"
              className="ghost-button gw-mini-btn"
              onClick={() => void c.selectObject((ep?.canIfPduObjectId ?? route.objectId)!)}
            >
              <span>{t('editor.comm.gw.locateTree')}</span>
            </button>
          ) : null}
        </div>
      </div>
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
      <div
        key={dest.containerPath}
        className={`gw-item-card is-selected-target${hasErr ? ' has-error' : ''}`}
        data-testid={`gw-com-dest-${dest.containerName}`}
      >
        <div className="gw-item-top">
          <div className="gw-item-title-wrap">
            <span className="gw-chip-dir tx">Tx</span>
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
            <span className="gw-pill teal">{chLabel}</span>
            {hasErr ? (
              <span className="gw-pill err">
                {t('editor.comm.gw.conflictCount', { count: dest.issues.length })}
              </span>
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
          <div className="gw-bridge-issues">
            {dest.issues.map((issue, idx) => (
              <div
                key={`${issue.code}-${idx}`}
                className={`gw-issue-item ${issue.severity === 'error' ? 'is-error' : 'is-warning'}`}
              >
                <ShieldAlert
                  size={iconSize.inline - 2}
                  className="gw-notice-icon"
                  aria-hidden="true"
                />
                <span>{text(issue.message)}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="gw-item-actions">
          {sig?.channelId ? (
            <button
              type="button"
              className="ghost-button gw-mini-btn"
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
              <MapPin size={iconSize.inline - 2} aria-hidden="true" />
              <span>{t('editor.comm.gw.locateMatrix')}</span>
            </button>
          ) : null}
          {sig?.signalObjectId || dest.objectId ? (
            <button
              type="button"
              className="ghost-button gw-mini-btn"
              onClick={() => void c.selectObject((sig?.signalObjectId ?? dest.objectId)!)}
            >
              <span>{t('editor.comm.gw.locateTree')}</span>
            </button>
          ) : null}
          {!c.disabled && !hasStagedDrafts ? (
            <button
              type="button"
              className="ghost-button gw-mini-btn is-danger"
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
              <Trash2 size={iconSize.inline - 2} aria-hidden="true" />
              <span>{t('editor.comm.gw.deleteAction')}</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <section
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
          <button
            type="button"
            role="tab"
            aria-selected={gwMode === 'pdur'}
            className={`seg-btn${gwMode === 'pdur' ? ' active' : ''}`}
            data-testid="gw-mode-pdur"
            onClick={() => onChangeGwMode('pdur')}
          >
            {t('editor.comm.gw.tabPduR', { count: model.pdurCount })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={gwMode === 'com'}
            className={`seg-btn${gwMode === 'com' ? ' active' : ''}`}
            data-testid="gw-mode-com"
            onClick={() => onChangeGwMode('com')}
          >
            {t('editor.comm.gw.tabCom', { count: model.comMappingCount })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={gwMode === 'other'}
            className={`seg-btn${gwMode === 'other' ? ' active' : ''}`}
            data-testid="gw-mode-other"
            onClick={() => onChangeGwMode('other')}
          >
            {t('editor.comm.gw.tabOther', { count: model.otherCount })}
          </button>
        </div>

        <div className="gw-mode-actions">
          {c.native ? (
            <DisabledTooltip
              disabled={reloading || Boolean(c.busy)}
              reason={
                c.busy
                  ? t('shell.busy', { operation: text(c.busy) })
                  : t('editor.comm.gw.reloadingHint')
              }
            >
              <button
                type="button"
                className="ghost-button gw-mini-btn"
                disabled={reloading || Boolean(c.busy)}
                data-testid="gw-reload-projection-btn"
                onClick={() => {
                  setReloading(true);
                  void c.loadGatewayProjection().finally(() => setReloading(false));
                }}
              >
                <RefreshCw size={iconSize.inline - 2} aria-hidden="true" />
                <span>{t('editor.comm.gw.reloadView')}</span>
              </button>
            </DisabledTooltip>
          ) : null}
          {gwMode !== 'other' ? (
            <DisabledTooltip disabled={!canCreateCurrent} reason={createBlockedTitle}>
              <button
                type="button"
                className="primary-button gw-primary-cta"
                disabled={!canCreateCurrent}
                title={createBlockedTitle}
                data-testid={gwMode === 'pdur' ? 'gw-add-pdur-btn' : 'gw-add-com-btn'}
                onClick={openCreateFromCurrent}
              >
                <Plus size={iconSize.inline} aria-hidden="true" />
                <span>
                  {gwMode === 'pdur' ? t('editor.comm.gw.addPduR') : t('editor.comm.gw.addCom')}
                </span>
              </button>
            </DisabledTooltip>
          ) : null}
        </div>
      </div>

      {/* Explicit Com Signal Generation Boundary Notice (1A) */}
      {gwMode === 'com' ? (
        <div className="gw-notice-strip is-warning" data-testid="gw-com-generation-notice">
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
              <span className="gw-pill ok">{t('editor.comm.gw.configWrittenBadge')}</span>
            ) : null}
            <span className="gw-pill warn">{t('editor.comm.gw.genUnavailableBadge')}</span>
          </div>
        </div>
      ) : null}

      {/* Single-channel (<2 CAN) Read-Only Notice */}
      {singleChannelMode && gwMode !== 'other' ? (
        <div className="gw-notice-strip is-info" data-testid="gw-single-channel-notice">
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
            <DisabledTooltip disabled={Boolean(dbcActionReasonText)} reason={dbcActionReasonText}>
              <button
                type="button"
                className="ghost-button gw-mini-btn"
                disabled={Boolean(dbcActionReasonText)}
                title={dbcActionReasonText}
                data-testid="gw-single-channel-add-btn"
                onClick={onOpenAddChannel}
              >
                <Plus size={iconSize.inline - 2} aria-hidden="true" />
                <span>{t('editor.comm.addChannel')}</span>
              </button>
            </DisabledTooltip>
          </div>
        </div>
      ) : null}

      {/* Forwarding Cycle Alert Banner */}
      {model.cycles.length > 0 && gwMode !== 'other' ? (
        <div className="gw-notice-strip is-error" data-testid="gw-cycle-banner">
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
        </div>
      ) : null}

      {/* Temporary Filter Banner when jumped from Matrix Rx row */}
      {sourcePduFilter && gwMode !== 'other' ? (
        <div className="gw-notice-strip is-info" data-testid="gw-temp-filter-banner">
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
              <button
                type="button"
                className="primary-button gw-mini-btn"
                data-testid="gw-create-from-source-btn"
                onClick={openCreateFromCurrent}
              >
                <Plus size={iconSize.inline - 2} aria-hidden="true" />
                <span>{t('editor.comm.gw.createFromSource')}</span>
              </button>
            ) : null}
            <button
              type="button"
              className="ghost-button gw-mini-btn"
              data-testid="gw-clear-temp-filter-btn"
              onClick={onClearSourcePduFilter}
            >
              <X size={iconSize.inline - 2} aria-hidden="true" />
              <span>{t('editor.comm.gw.clearTempFilter')}</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Pinned Dual Physical Channel Filter Bar */}
      {gwMode !== 'other' ? (
        <div className="gw-channel-filter-bar" data-testid="gw-channel-filter-bar">
          <div
            className="gw-channel-group"
            role="group"
            aria-label={t('editor.comm.gw.sourceRxFilter')}
          >
            <span className="gw-channel-group-label">
              <span className="gw-chip-dir rx">Rx</span>
              <span>{t('editor.comm.gw.sourceRxFilter')}</span>
            </span>
            <button
              type="button"
              className={`gw-channel-chip${sourceChannelFilter === 'ALL' ? ' is-active' : ''}`}
              aria-pressed={sourceChannelFilter === 'ALL'}
              data-testid="gw-src-channel-ALL"
              onClick={() => onChangeSourceChannel('ALL')}
            >
              {t('editor.comm.gw.allChannels')}
            </button>
            {model.channels.map((ch) => {
              const linked = activeLinkedSourceChannel === ch.id;
              return (
                <button
                  key={`src-${ch.id}`}
                  type="button"
                  className={`gw-channel-chip${sourceChannelFilter === ch.id ? ' is-active' : ''}${linked ? ' is-linked-source' : ''}`}
                  aria-pressed={sourceChannelFilter === ch.id}
                  data-testid={`gw-src-channel-${ch.name}`}
                  data-linked={linked ? 'true' : 'false'}
                  onClick={() => onChangeSourceChannel(ch.id)}
                >
                  <span>{ch.name}</span>
                  <span className="gw-chip-dir rx">Rx</span>
                </button>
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
              <span className="gw-chip-dir tx">Tx</span>
              <span>{t('editor.comm.gw.targetTxFilter')}</span>
            </span>
            <button
              type="button"
              className={`gw-channel-chip${targetChannelFilter === 'ALL' ? ' is-active' : ''}`}
              aria-pressed={targetChannelFilter === 'ALL'}
              data-testid="gw-dst-channel-ALL"
              onClick={() => onChangeTargetChannel('ALL')}
            >
              {t('editor.comm.gw.allChannels')}
            </button>
            {model.channels.map((ch) => {
              const linked = activeLinkedTargetChannels.has(ch.id);
              return (
                <button
                  key={`dst-${ch.id}`}
                  type="button"
                  className={`gw-channel-chip${targetChannelFilter === ch.id ? ' is-active' : ''}${linked ? ' is-linked-target' : ''}`}
                  aria-pressed={targetChannelFilter === ch.id}
                  data-testid={`gw-dst-channel-${ch.name}`}
                  data-linked={linked ? 'true' : 'false'}
                  onClick={() => onChangeTargetChannel(ch.id)}
                >
                  <span>{ch.name}</span>
                  <span className="gw-chip-dir tx">Tx</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Main Content Area by Mode */}
      {gwMode === 'pdur' ? (
        filteredPduRRoutes.length === 0 ? (
          <div className="gw-empty-box" data-testid="gw-pdur-empty">
            <p>
              {sourcePduFilter
                ? t('editor.comm.gw.emptyFromSource')
                : t('editor.comm.gw.emptyPduR')}
            </p>
            {canCreateCurrent ? (
              <button
                type="button"
                className="primary-button gw-primary-cta"
                onClick={openCreateFromCurrent}
              >
                <Plus size={iconSize.inline} aria-hidden="true" />
                <span>
                  {sourcePduFilter
                    ? t('editor.comm.gw.createFromSource')
                    : t('editor.comm.gw.addPduR')}
                </span>
              </button>
            ) : null}
          </div>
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
              <div className="gw-bridge-card" data-testid="gw-pdur-strategy-bridge">
                <div className="gw-bridge-head">
                  <span className="gw-bridge-title mono" title={activePduRRoute.path}>
                    {activePduRRoute.shortName}
                  </span>
                  <span className="gw-pill blue">{t('editor.comm.gw.wholeFrameForward')}</span>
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
                  <dd className="mono">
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
                  <span className="gw-pill neutral">{t('editor.comm.gw.configWrittenBadge')}</span>
                  <span
                    className={activePduRRoute.generationSupported ? 'gw-pill ok' : 'gw-pill err'}
                  >
                    {activePduRRoute.generationSupported
                      ? t('editor.comm.gw.genReadyBadge')
                      : t('editor.comm.gw.genUnavailableBadge')}
                  </span>
                </div>

                {activePduRRoute.issues.length > 0 ? (
                  <div className="gw-bridge-issues">
                    {activePduRRoute.issues.map((issue, idx) => (
                      <div
                        key={`${issue.code}-${idx}`}
                        className={`gw-issue-item ${issue.severity === 'error' ? 'is-error' : 'is-warning'}`}
                      >
                        <ShieldAlert
                          size={iconSize.inline - 2}
                          className="gw-notice-icon"
                          aria-hidden="true"
                        />
                        <span>{text(issue.message)}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="gw-bridge-footer">
                  {activePduRRoute.objectId ? (
                    <button
                      type="button"
                      className="ghost-button gw-mini-btn"
                      onClick={() => void c.selectObject(activePduRRoute.objectId!)}
                    >
                      <span>{t('editor.comm.gw.locateTree')}</span>
                    </button>
                  ) : null}
                  {!c.disabled && !hasStagedDrafts ? (
                    <button
                      type="button"
                      className="ghost-button gw-mini-btn is-danger"
                      data-testid={`gw-delete-pdur-${activePduRRoute.shortName}`}
                      onClick={() =>
                        setDeleteTarget({
                          kind: 'pdur',
                          path: activePduRRoute.path,
                          label: activePduRRoute.shortName,
                        })
                      }
                    >
                      <Trash2 size={iconSize.inline - 2} aria-hidden="true" />
                      <span>{t('editor.comm.gw.deleteAction')}</span>
                    </button>
                  ) : null}
                </div>
              </div>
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
          <div className="gw-empty-box" data-testid="gw-com-empty">
            <p>
              {sourcePduFilter ? t('editor.comm.gw.emptyFromSource') : t('editor.comm.gw.emptyCom')}
            </p>
            {canCreateCurrent ? (
              <button
                type="button"
                className="primary-button gw-primary-cta"
                onClick={openCreateFromCurrent}
              >
                <Plus size={iconSize.inline} aria-hidden="true" />
                <span>
                  {sourcePduFilter
                    ? t('editor.comm.gw.createFromSource')
                    : t('editor.comm.gw.addCom')}
                </span>
              </button>
            ) : null}
          </div>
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
                    <div
                      key={mapping.path}
                      role="button"
                      tabIndex={0}
                      className={`gw-item-card${isSel ? ' is-selected' : ''}${totalIssues > 0 ? ' has-error' : ''}`}
                      data-testid={`gw-com-source-${mapping.shortName}`}
                      onClick={() => onSelectRouteId(mapping.path)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectRouteId(mapping.path);
                        }
                      }}
                    >
                      <div className="gw-item-top">
                        <div className="gw-item-title-wrap">
                          <span className="gw-chip-dir rx">Rx</span>
                          <span
                            className="mono gw-item-name"
                            title={src?.signalPath ?? mapping.sourceSignalPath ?? mapping.path}
                          >
                            {src?.signalName ?? mapping.shortName}
                          </span>
                        </div>
                        <div className="gw-item-badges">
                          <span className="gw-pill blue">{chLabel}</span>
                          {mapping.destinations.length > 1 ? (
                            <span className="gw-pill neutral">
                              {t('editor.comm.gw.branchCount', {
                                count: mapping.destinations.length,
                              })}
                            </span>
                          ) : null}
                          {totalIssues > 0 ? (
                            <span className="gw-pill err">
                              {t('editor.comm.gw.conflictCount', { count: totalIssues })}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="gw-item-meta mono">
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
                      </div>
                      <div className="gw-item-actions" onClick={(e) => e.stopPropagation()}>
                        {src?.channelId ? (
                          <button
                            type="button"
                            className="ghost-button gw-mini-btn"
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
                            <MapPin size={iconSize.inline - 2} aria-hidden="true" />
                            <span>{t('editor.comm.gw.locateMatrix')}</span>
                          </button>
                        ) : null}
                        {src?.signalObjectId || mapping.objectId ? (
                          <button
                            type="button"
                            className="ghost-button gw-mini-btn"
                            onClick={() =>
                              void c.selectObject((src?.signalObjectId ?? mapping.objectId)!)
                            }
                          >
                            <span>{t('editor.comm.gw.locateTree')}</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Center Bridge: Com Signal Strategy Summary */}
            {activeComMapping ? (
              <div className="gw-bridge-card" data-testid="gw-com-strategy-bridge">
                <div className="gw-bridge-head">
                  <span className="gw-bridge-title mono" title={activeComMapping.path}>
                    {activeComMapping.shortName}
                  </span>
                  <span className="gw-pill blue">{t('editor.comm.gw.signalMappingBadge')}</span>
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
                      ? `${activeComMapping.destinations[0].signal?.channelName ?? t('editor.comm.gw.notProvided')} Tx`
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
                  <span className="gw-pill ok">{t('editor.comm.gw.configWrittenBadge')}</span>
                  <span className="gw-pill warn">{t('editor.comm.gw.genUnavailableBadge')}</span>
                </div>

                {activeComMapping.issues.length > 0 ? (
                  <div className="gw-bridge-issues">
                    {activeComMapping.issues.map((issue, idx) => (
                      <div
                        key={`${issue.code}-${idx}`}
                        className={`gw-issue-item ${issue.severity === 'error' ? 'is-error' : 'is-warning'}`}
                      >
                        <ShieldAlert
                          size={iconSize.inline - 2}
                          className="gw-notice-icon"
                          aria-hidden="true"
                        />
                        <span>{text(issue.message)}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="gw-bridge-footer">
                  {canCreateCurrent && activeComMapping.sourceSignal ? (
                    <button
                      type="button"
                      className="ghost-button gw-mini-btn"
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
                      <GitFork size={iconSize.inline - 2} aria-hidden="true" />
                      <span>{t('editor.comm.gw.addBranch')}</span>
                    </button>
                  ) : null}
                  {!c.disabled && !hasStagedDrafts ? (
                    <button
                      type="button"
                      className="ghost-button gw-mini-btn is-danger"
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
                      <Trash2 size={iconSize.inline - 2} aria-hidden="true" />
                      <span>{t('editor.comm.gw.deleteAction')}</span>
                    </button>
                  ) : null}
                </div>
              </div>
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
          <table className="eng-table">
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
                    <span className="role-tag role-blue">{route.sourceModule}</span>
                  </td>
                  <td>
                    <span className="role-tag role-teal">{route.destinationModule}</span>
                  </td>
                  <td className="mono secondary">
                    {route.channelName
                      ? `${route.channelName} · ${formatGatewayCanId(route.canId, route.idFormat, idRadix)}`
                      : '—'}
                  </td>
                  <td>
                    <div className="diag-row-actions">
                      {route.channelId && route.canIfPduPath ? (
                        <button
                          type="button"
                          className="ghost-button gw-mini-btn"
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
                          <MapPin size={iconSize.inline - 2} aria-hidden="true" />
                          <span>{t('editor.comm.gw.locateMatrix')}</span>
                        </button>
                      ) : null}
                      {route.objectId ? (
                        <button
                          type="button"
                          className="ghost-button gw-mini-btn"
                          onClick={() => void c.selectObject(route.objectId!)}
                        >
                          <span>{t('editor.comm.gw.locateTree')}</span>
                        </button>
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
    </section>
  );
}
