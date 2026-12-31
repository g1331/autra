import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownLeft, FileDiff, GitFork, MapPin, ShieldAlert } from 'lucide-react';
import { message, useLocale, type I18nKey } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type {
  GatewayChange,
  GatewayPduEndpoint,
  GatewayPduOwnerKind,
  GatewayPreview,
  GatewaySignalEndpoint,
} from '../../ipc/types';
import { Badge, Banner, Button, Dialog, SelectField, type Tone } from '../../shared/ui';
import { errorText, type Notice } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import {
  evaluateComGwCandidate,
  evaluatePduRCandidate,
  formatBitRange,
  formatGatewayCanId,
  formatIdFormatShort,
  formatSignalScalingText,
  type GatewayCandidateStatus,
  type GatewayViewModel,
} from './model/gateway';

const VALID_SHORT_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

function sanitizeShortName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, '');
  if (!cleaned) return 'GwRoute';
  return /^[A-Za-z]/.test(cleaned) ? cleaned : `Gw_${cleaned}`;
}

function suggestUniqueName(base: string, existingNames: ReadonlySet<string>): string {
  const stem = sanitizeShortName(base);
  if (!existingNames.has(stem)) return stem;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${stem}_${i}`;
    if (!existingNames.has(candidate)) return candidate;
  }
  return `${stem}_${Date.now()}`;
}

export type GatewayCreateDialogMode =
  | { kind: 'pdur'; initialSourceChannel?: string | null; initialSourceCanIfPath?: string | null }
  | {
      kind: 'com';
      initialSourceChannel?: string | null;
      initialSourceSignalPath?: string | null;
    }
  | {
      kind: 'com-branch';
      mappingPath: string;
      mappingName: string;
      sourceSignalPath: string;
    };

export type GatewayDeleteTarget =
  | { kind: 'pdur'; path: string; label: string }
  | {
      kind: 'com';
      mappingPath: string;
      destinationPath?: string | null;
      label: string;
      branchLabel?: string | null;
    };

const GATEWAY_OWNER_LABEL_KEY: Record<GatewayPduOwnerKind, I18nKey> = {
  dedicated: 'editor.comm.gw.ownerLabel.dedicated',
  com: 'editor.comm.gw.ownerLabel.com',
  dcm: 'editor.comm.gw.ownerLabel.dcm',
  canTp: 'editor.comm.gw.ownerLabel.canTp',
  canNm: 'editor.comm.gw.ownerLabel.canNm',
  cdd: 'editor.comm.gw.ownerLabel.cdd',
  gateway: 'editor.comm.gw.ownerLabel.gateway',
  unknown: 'editor.comm.gw.ownerLabel.unknown',
};

function statusLabelKey(status: GatewayCandidateStatus): I18nKey {
  if (status === 'connectable') return 'editor.comm.gw.statusConnectable';
  if (status === 'connected') return 'editor.comm.gw.statusConnected';
  if (status === 'pending') return 'editor.comm.gw.statusPending';
  return 'editor.comm.gw.statusBlocked';
}

function statusBadgeTone(status: GatewayCandidateStatus): Tone {
  if (status === 'connectable') return 'success';
  if (status === 'connected') return 'info';
  if (status === 'pending') return 'warning';
  return 'error';
}

export function GatewayCreateDialog({
  mode,
  controller: c,
  model,
  idRadix,
  onClose,
  onApplied,
  onLocateExisting,
  onSwitchToCom,
}: {
  mode: GatewayCreateDialogMode;
  controller: Workbench;
  model: GatewayViewModel;
  idRadix: 'hex' | 'dec';
  onClose: () => void;
  onApplied: (createdPath: string, targetMode: 'pdur' | 'com') => void;
  onLocateExisting: (routePath: string, targetMode: 'pdur' | 'com') => void;
  onSwitchToCom?: (sourceChannel: string | null) => void;
}) {
  const { t, text } = useLocale();
  const isPduR = mode.kind === 'pdur';
  const isAddBranch = mode.kind === 'com-branch';

  const existingRouteNames = useMemo(() => {
    const names = new Set<string>();
    for (const r of model.pdurRoutes) names.add(r.shortName);
    for (const r of model.otherRoutes) names.add(r.shortName);
    for (const m of model.comMappings) names.add(m.shortName);
    return names;
  }, [model.pdurRoutes, model.otherRoutes, model.comMappings]);

  const rxPduEndpoints = useMemo(
    () => model.pdurEndpoints.filter((ep) => ep.direction === 'rx'),
    [model.pdurEndpoints],
  );
  const txPduEndpoints = useMemo(
    () => model.pdurEndpoints.filter((ep) => ep.direction === 'tx'),
    [model.pdurEndpoints],
  );
  const rxComSignals = useMemo(
    () => model.comSignals.filter((sig) => sig.direction === 'rx'),
    [model.comSignals],
  );
  const txComSignals = useMemo(
    () => model.comSignals.filter((sig) => sig.direction === 'tx'),
    [model.comSignals],
  );

  const initialSourcePdu = useMemo(() => {
    if (mode.kind !== 'pdur') return null;
    if (mode.initialSourceCanIfPath) {
      return rxPduEndpoints.find((ep) => ep.canIfPduPath === mode.initialSourceCanIfPath) ?? null;
    }
    if (mode.initialSourceChannel) {
      return (
        rxPduEndpoints.find(
          (ep) => ep.channelId === mode.initialSourceChannel && ep.ownerKind === 'dedicated',
        ) ??
        rxPduEndpoints.find((ep) => ep.channelId === mode.initialSourceChannel) ??
        null
      );
    }
    return rxPduEndpoints.find((ep) => ep.ownerKind === 'dedicated') ?? rxPduEndpoints[0] ?? null;
  }, [mode, rxPduEndpoints]);

  const initialSourceSig = useMemo(() => {
    if (mode.kind === 'com-branch') {
      return rxComSignals.find((s) => s.signalPath === mode.sourceSignalPath) ?? null;
    }
    if (mode.kind !== 'com') return null;
    if (mode.initialSourceSignalPath) {
      return rxComSignals.find((s) => s.signalPath === mode.initialSourceSignalPath) ?? null;
    }
    if (mode.initialSourceChannel) {
      return rxComSignals.find((s) => s.channelId === mode.initialSourceChannel) ?? null;
    }
    return rxComSignals[0] ?? null;
  }, [mode, rxComSignals]);

  const [sourceChannelFilter, setSourceChannelFilter] = useState<string>(() => {
    if (mode.kind === 'pdur') {
      return mode.initialSourceChannel ?? initialSourcePdu?.channelId ?? 'ALL';
    }
    if (mode.kind === 'com') {
      return mode.initialSourceChannel ?? initialSourceSig?.channelId ?? 'ALL';
    }
    return initialSourceSig?.channelId ?? 'ALL';
  });
  const [destChannelFilter, setDestChannelFilter] = useState<string>('ALL');
  const [selectedSourcePath, setSelectedSourcePath] = useState<string>(() => {
    if (mode.kind === 'pdur') return initialSourcePdu?.canIfPduPath ?? '';
    return initialSourceSig?.signalPath ?? '';
  });
  const [selectedDestPduPath, setSelectedDestPduPath] = useState<string>('');
  const [selectedDestSignals, setSelectedDestSignals] = useState<string[]>([]);
  const [destSearch, setDestSearch] = useState('');
  const [onlyConnectable, setOnlyConnectable] = useState(false);
  const [shortName, setShortName] = useState<string>(() => {
    if (mode.kind === 'pdur') {
      const stem = initialSourcePdu ? `Gw_${initialSourcePdu.canIfPduName}` : 'GwRoute';
      return suggestUniqueName(stem, existingRouteNames);
    }
    if (mode.kind === 'com') {
      const stem = initialSourceSig ? `GwSig_${initialSourceSig.signalName}` : 'GwSignalMap';
      return suggestUniqueName(stem, existingRouteNames);
    }
    return mode.mappingName;
  });
  const [nameTouched, setNameTouched] = useState(false);
  const [continueAdding, setContinueAdding] = useState(false);
  const [preview, setPreview] = useState<GatewayPreview | null>(null);
  const [diffPath, setDiffPath] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const requestSeqRef = useRef(0);

  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;

  const invalidatePreview = () => {
    requestSeqRef.current += 1;
    if (preview) {
      setPreview(null);
      setDiffPath('');
    }
    if (notice?.tone === 'error') {
      setNotice(null);
    }
  };

  const filteredSourcePdus = useMemo(
    () =>
      sourceChannelFilter === 'ALL'
        ? rxPduEndpoints
        : rxPduEndpoints.filter((ep) => ep.channelId === sourceChannelFilter),
    [rxPduEndpoints, sourceChannelFilter],
  );

  const filteredSourceSignals = useMemo(
    () =>
      sourceChannelFilter === 'ALL'
        ? rxComSignals
        : rxComSignals.filter((sig) => sig.channelId === sourceChannelFilter),
    [rxComSignals, sourceChannelFilter],
  );

  const selectedSourcePdu: GatewayPduEndpoint | null = useMemo(
    () => rxPduEndpoints.find((ep) => ep.canIfPduPath === selectedSourcePath) ?? null,
    [rxPduEndpoints, selectedSourcePath],
  );

  const selectedSourceSig: GatewaySignalEndpoint | null = useMemo(
    () => rxComSignals.find((sig) => sig.signalPath === selectedSourcePath) ?? null,
    [rxComSignals, selectedSourcePath],
  );

  const otherChannelOptions = useMemo(() => {
    const srcCh = isPduR ? selectedSourcePdu?.channelId : selectedSourceSig?.channelId;
    return model.channels.filter((ch) => !srcCh || ch.id !== srcCh);
  }, [isPduR, model.channels, selectedSourcePdu?.channelId, selectedSourceSig?.channelId]);

  // Evaluate PduR destination candidates (only other physical channels when source locked)
  const pdurCandidates = useMemo(() => {
    if (!isPduR || !selectedSourcePdu) return [];
    const q = destSearch.trim().toLowerCase();
    return txPduEndpoints
      .filter((ep) => {
        if (selectedSourcePdu.physicalChannelPath && ep.physicalChannelPath) {
          if (selectedSourcePdu.physicalChannelPath === ep.physicalChannelPath) return false;
        } else if (selectedSourcePdu.channelId && ep.channelId === selectedSourcePdu.channelId) {
          return false;
        }
        if (destChannelFilter !== 'ALL' && ep.channelId !== destChannelFilter) return false;
        if (q) {
          const hay = [
            ep.canIfPduName,
            ep.canIfPduPath,
            ep.channelName ?? '',
            formatGatewayCanId(ep.canId, ep.idFormat, idRadix),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((ep) => ({
        endpoint: ep,
        evalResult: evaluatePduRCandidate(model, selectedSourcePdu, ep),
      }))
      .filter((entry) => !onlyConnectable || entry.evalResult.status === 'connectable');
  }, [
    isPduR,
    selectedSourcePdu,
    txPduEndpoints,
    destChannelFilter,
    destSearch,
    idRadix,
    model,
    onlyConnectable,
  ]);

  // Evaluate Com signal destination candidates (only other physical channels when source locked)
  const comCandidates = useMemo(() => {
    if (isPduR || !selectedSourceSig) return [];
    const q = destSearch.trim().toLowerCase();
    return txComSignals
      .filter((sig) => {
        if (selectedSourceSig.physicalChannelPath && sig.physicalChannelPath) {
          if (selectedSourceSig.physicalChannelPath === sig.physicalChannelPath) return false;
        } else if (selectedSourceSig.channelId && sig.channelId === selectedSourceSig.channelId) {
          return false;
        }
        if (destChannelFilter !== 'ALL' && sig.channelId !== destChannelFilter) return false;
        if (q) {
          const hay = [
            sig.signalName,
            sig.signalPath,
            sig.comIpduName ?? '',
            sig.channelName ?? '',
            formatGatewayCanId(sig.canId, sig.idFormat, idRadix),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((sig) => ({
        signal: sig,
        evalResult: evaluateComGwCandidate(model, selectedSourceSig, sig),
      }))
      .filter((entry) => !onlyConnectable || entry.evalResult.status === 'connectable');
  }, [
    isPduR,
    selectedSourceSig,
    txComSignals,
    destChannelFilter,
    destSearch,
    idRadix,
    model,
    onlyConnectable,
  ]);

  const handleSourceChange = (nextPath: string) => {
    setSelectedSourcePath(nextPath);
    setSelectedDestPduPath('');
    setSelectedDestSignals([]);
    setDestChannelFilter('ALL');
    if (!nameTouched && !isAddBranch) {
      if (isPduR) {
        const ep = rxPduEndpoints.find((item) => item.canIfPduPath === nextPath);
        setShortName(
          suggestUniqueName(ep ? `Gw_${ep.canIfPduName}` : 'GwRoute', existingRouteNames),
        );
      } else {
        const sig = rxComSignals.find((item) => item.signalPath === nextPath);
        setShortName(
          suggestUniqueName(sig ? `GwSig_${sig.signalName}` : 'GwSignalMap', existingRouteNames),
        );
      }
    }
    invalidatePreview();
  };

  const buildRequest = (): { request: GatewayChange; label: string } | { error: string } => {
    if (isPduR) {
      const trimmed = shortName.trim();
      if (!VALID_SHORT_NAME_RE.test(trimmed)) {
        return { error: t('editor.comm.gw.invalidShortName') };
      }
      if (!selectedSourcePdu) {
        return { error: t('editor.comm.gw.selectSourceFirst') };
      }
      if (!selectedDestPduPath) {
        return { error: t('editor.comm.gw.selectDestRequired') };
      }
      const chosen = pdurCandidates.find((c) => c.endpoint.canIfPduPath === selectedDestPduPath);
      if (chosen && chosen.evalResult.status !== 'connectable') {
        const first = chosen.evalResult.issues[0];
        return {
          error: first ? t(first.messageKey, first.params) : t('editor.comm.gw.selectDestRequired'),
        };
      }
      return {
        request: {
          createPduR: {
            name: trimmed,
            sourceCanIfPdu: selectedSourcePdu.canIfPduPath,
            destCanIfPdu: selectedDestPduPath,
            dataProvision: 'PDUR_DIRECT',
          },
        },
        label: trimmed,
      };
    }

    if (mode.kind === 'com-branch') {
      if (selectedDestSignals.length !== 1) {
        return { error: t('editor.comm.gw.selectDestRequired') };
      }
      return {
        request: {
          addComGwDestination: {
            mappingPath: mode.mappingPath,
            destSignal: selectedDestSignals[0],
          },
        },
        label: mode.mappingName,
      };
    }

    const trimmed = shortName.trim();
    if (!VALID_SHORT_NAME_RE.test(trimmed)) {
      return { error: t('editor.comm.gw.invalidShortName') };
    }
    if (!selectedSourceSig) {
      return { error: t('editor.comm.gw.selectSourceFirst') };
    }
    if (selectedDestSignals.length === 0) {
      return { error: t('editor.comm.gw.selectDestRequired') };
    }
    return {
      request: {
        createComGw: {
          name: trimmed,
          sourceSignal: selectedSourceSig.signalPath,
          destSignals: selectedDestSignals,
        },
      },
      label: trimmed,
    };
  };

  const handlePreview = async () => {
    if (hasDraftChanges) {
      setNotice({ tone: 'warning', text: message('shell.reason.draft') });
      return;
    }
    const built = buildRequest();
    if ('error' in built) {
      setNotice({ tone: 'error', text: built.error });
      return;
    }
    const seq = ++requestSeqRef.current;
    setPreviewing(true);
    setNotice(null);
    try {
      const result = await c.previewGatewayChange(built.request);
      if (seq !== requestSeqRef.current) return;
      const firstError = result.issues.find((i) => i.severity === 'error');
      if (firstError) {
        setPreview(null);
        setNotice({ tone: 'error', text: firstError.message });
        return;
      }
      const firstChanged = result.files.find((f) => f.changed)?.path ?? result.files[0]?.path ?? '';
      setPreview(result);
      setDiffPath(firstChanged);
    } catch (error) {
      if (seq !== requestSeqRef.current) return;
      setPreview(null);
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      if (seq === requestSeqRef.current) setPreviewing(false);
    }
  };

  const handleSubmit = async () => {
    if (hasDraftChanges) {
      setNotice({ tone: 'warning', text: message('shell.reason.draft') });
      return;
    }
    const built = buildRequest();
    if ('error' in built) {
      setNotice({ tone: 'error', text: built.error });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyGatewayChange(built.request, {
        revision: preview?.revision ?? null,
        label: built.label,
      });
      if (!outcome) return;
      onApplied(outcome.result.path, isPduR ? 'pdur' : 'com');
      if (continueAdding && !isAddBranch) {
        setPreview(null);
        setDiffPath('');
        setSelectedDestPduPath('');
        setSelectedDestSignals([]);
        setNameTouched(false);
        const nextNames = new Set(existingRouteNames);
        nextNames.add(built.label);
        setShortName(
          suggestUniqueName(
            isPduR
              ? selectedSourcePdu
                ? `Gw_${selectedSourcePdu.canIfPduName}`
                : 'GwRoute'
              : selectedSourceSig
                ? `GwSig_${selectedSourceSig.signalName}`
                : 'GwSignalMap',
            nextNames,
          ),
        );
        setNotice({
          tone: 'success',
          text: message(isPduR ? 'editor.comm.gw.createdToast' : 'editor.comm.gw.createdComToast', {
            name: built.label,
          }),
        });
      } else {
        onClose();
      }
    } catch (error) {
      const msg = errorText(error);
      const rendered = text(msg);
      if (rendered.includes('重新预览') || rendered.toLowerCase().includes('preview')) {
        setPreview(null);
        setDiffPath('');
        setNotice({ tone: 'warning', text: message('editor.comm.gw.staleReloadHint') });
      } else {
        setNotice({ tone: 'error', text: msg });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const disabled = previewing || submitting || Boolean(c.busy);
  const busyReason = submitting
    ? t('activity.applyGatewayChange')
    : previewing
      ? t('activity.previewGatewayChange')
      : c.busy
        ? t('shell.busy', { operation: text(c.busy) })
        : undefined;
  const actionDisabledReason =
    busyReason ?? (hasDraftChanges ? t('shell.reason.draft') : undefined);
  const isDiffOpen = Boolean(preview);
  const selectedDiffPath =
    preview?.files.find((f) => f.path === diffPath)?.path ??
    preview?.files.find((f) => f.changed)?.path ??
    preview?.files[0]?.path ??
    '';
  const effectiveNotice: Notice =
    notice ?? (hasDraftChanges ? { tone: 'warning', text: message('shell.reason.draft') } : null);

  const title =
    mode.kind === 'pdur'
      ? t('editor.comm.gw.dialogCreatePduRTitle')
      : mode.kind === 'com-branch'
        ? t('editor.comm.gw.dialogAddBranchTitle', { name: mode.mappingName })
        : t('editor.comm.gw.dialogCreateComTitle');

  return (
    <Dialog
      size={isDiffOpen ? 'preview' : 'form'}
      className={`diag-create-dialog${isDiffOpen ? ' is-diff-open' : ''}`}
      title={title}
      notice={effectiveNotice}
      busy={
        submitting
          ? message('activity.applyGatewayChange')
          : previewing
            ? message('activity.previewGatewayChange')
            : c.busy
      }
      onCancelBusy={c.cancelOperation}
      onClose={onClose}
      footer={
        <>
          {!isPduR ? (
            <div className="gw-footer-scope-note" data-testid="gw-create-com-scope-note">
              <AlertTriangle
                size={iconSize.inline - 2}
                className="gw-footer-scope-icon"
                aria-hidden="true"
              />
              <span data-copy-role="standing" data-copy-key="editor.comm.gw.comArxmlOnlyFooterNote">
                {t('editor.comm.gw.comArxmlOnlyFooterNote')}
              </span>
            </div>
          ) : null}
          {!isAddBranch ? (
            <label className="diag-continue-check">
              <input
                type="checkbox"
                checked={continueAdding}
                disabled={disabled}
                data-testid="gw-create-continue-checkbox"
                onChange={(e) => setContinueAdding(e.target.checked)}
              />
              <span>{t('editor.comm.gw.continueAdding')}</span>
            </label>
          ) : null}
          <Button
            variant="secondary"
            disabled={disabled}
            disabledReason={disabled ? busyReason : undefined}
            data-testid="gw-create-cancel-btn"
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="secondary"
            icon={<FileDiff size={iconSize.inline} />}
            disabled={disabled || hasDraftChanges}
            disabledReason={disabled || hasDraftChanges ? actionDisabledReason : undefined}
            data-testid="gw-create-preview-btn"
            onClick={() => {
              if (isDiffOpen) {
                setPreview(null);
                setDiffPath('');
              } else {
                void handlePreview();
              }
            }}
          >
            {isDiffOpen ? t('editor.comm.gw.hideDiff') : t('editor.comm.gw.previewDiff')}
          </Button>
          <Button
            variant="primary"
            disabled={disabled || hasDraftChanges}
            disabledReason={disabled || hasDraftChanges ? actionDisabledReason : undefined}
            data-testid="gw-create-submit-btn"
            onClick={() => void handleSubmit()}
          >
            {isDiffOpen ? t('editor.comm.gw.confirmApply') : t('editor.comm.gw.applyNow')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid={`gw-create-form-${mode.kind}`}>
        {!isPduR ? (
          <Banner tone="warning" className="gw-notice-strip is-warning">
            <div className="gw-notice-main">
              <AlertTriangle size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
              <div className="gw-notice-copy">
                <span className="gw-notice-title">{t('editor.comm.gw.comGenNoticeTitle')}</span>
                <span
                  className="gw-notice-desc"
                  data-copy-role="standing"
                  data-copy-key="editor.comm.gw.preservedOtherSignalsNote"
                >
                  {t('editor.comm.gw.preservedOtherSignalsNote')}
                </span>
              </div>
            </div>
          </Banner>
        ) : null}

        <div className="diag-form-stack">
          {!isAddBranch ? (
            <div className="diag-form-grid">
              <label className="diag-field">
                <span className="diag-field-label">
                  <span>
                    {isPduR
                      ? t('editor.comm.gw.fieldRouteName')
                      : t('editor.comm.gw.fieldMappingName')}
                  </span>
                </span>
                <input
                  type="text"
                  className="mono"
                  value={shortName}
                  disabled={disabled}
                  data-testid="gw-create-name-input"
                  onChange={(e) => {
                    setNameTouched(true);
                    setShortName(e.target.value);
                    invalidatePreview();
                  }}
                />
              </label>

              <div className="diag-field">
                <span className="diag-field-label">
                  <span>{t('editor.comm.gw.fieldSourceChannel')}</span>
                </span>
                <SelectField
                  ariaLabel={t('editor.comm.gw.fieldSourceChannel')}
                  value={sourceChannelFilter}
                  disabled={disabled}
                  onValueChange={(next) => {
                    setSourceChannelFilter(next);
                    const nextList = isPduR
                      ? next === 'ALL'
                        ? rxPduEndpoints
                        : rxPduEndpoints.filter((ep) => ep.channelId === next)
                      : next === 'ALL'
                        ? rxComSignals
                        : rxComSignals.filter((sig) => sig.channelId === next);
                    const firstPath = isPduR
                      ? ((nextList[0] as GatewayPduEndpoint | undefined)?.canIfPduPath ?? '')
                      : ((nextList[0] as GatewaySignalEndpoint | undefined)?.signalPath ?? '');
                    handleSourceChange(firstPath);
                  }}
                  options={[
                    { value: 'ALL', label: t('editor.comm.gw.allChannels') },
                    ...model.channels.map((ch) => ({
                      value: ch.id,
                      label: `${ch.name} (${ch.fdEnabled ? 'FD' : 'Classic'})`,
                    })),
                  ]}
                />
              </div>
            </div>
          ) : null}

          <div className="diag-field">
            <span className="diag-field-label">
              <span>
                {isPduR
                  ? t('editor.comm.gw.fieldSourcePdu')
                  : t('editor.comm.gw.fieldSourceSignal')}
              </span>
            </span>
            {isAddBranch && selectedSourceSig ? (
              <div className="diag-delete-target">
                <Badge
                  tone="rx"
                  icon={<ArrowDownLeft size={11} />}
                  className="gw-chip-dir rx"
                  data-direction="rx"
                >
                  Rx
                </Badge>
                <span className="mono diag-delete-target-name" title={selectedSourceSig.signalPath}>
                  {selectedSourceSig.channelName} ·{' '}
                  {formatGatewayCanId(selectedSourceSig.canId, selectedSourceSig.idFormat, idRadix)}{' '}
                  · {selectedSourceSig.signalName}{' '}
                  {formatBitRange(selectedSourceSig.startBit, selectedSourceSig.bitLength)}
                </span>
              </div>
            ) : isPduR ? (
              <SelectField
                ariaLabel={t('editor.comm.gw.fieldSourcePdu')}
                value={selectedSourcePath}
                disabled={disabled || filteredSourcePdus.length === 0}
                onValueChange={handleSourceChange}
                options={filteredSourcePdus.map((ep) => ({
                  value: ep.canIfPduPath,
                  label: `${ep.channelName ?? ep.channelId ?? '?'} · ${formatGatewayCanId(ep.canId, ep.idFormat, idRadix)} · ${ep.canIfPduName} · ${ep.length !== null ? `${ep.length}B` : t('editor.comm.gw.notProvided')} · ${t(GATEWAY_OWNER_LABEL_KEY[ep.ownerKind])}`,
                }))}
              />
            ) : (
              <SelectField
                ariaLabel={t('editor.comm.gw.fieldSourceSignal')}
                value={selectedSourcePath}
                disabled={disabled || filteredSourceSignals.length === 0}
                onValueChange={handleSourceChange}
                options={filteredSourceSignals.map((sig) => ({
                  value: sig.signalPath,
                  label: `${sig.channelName ?? sig.channelId ?? '?'} · ${formatGatewayCanId(sig.canId, sig.idFormat, idRadix)} · ${sig.signalName} ${formatBitRange(sig.startBit, sig.bitLength)} · ${sig.signalType ?? '?'}`,
                }))}
              />
            )}
          </div>

          {isPduR && selectedSourcePdu && selectedSourcePdu.ownerKind === 'com' ? (
            <Banner
              tone="warning"
              className="gw-notice-strip is-warning"
              data-testid="gw-source-com-owned-warning"
            >
              <div className="gw-notice-main">
                <ShieldAlert size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
                <div className="gw-notice-copy">
                  <span className="gw-notice-title">
                    {t('editor.comm.gw.issue.ownedByModule', {
                      owner: selectedSourcePdu.ownerPath ?? 'Com',
                    })}
                  </span>
                  <span
                    className="gw-notice-desc"
                    data-copy-role="standing"
                    data-copy-key="editor.comm.gw.switchToComHint"
                  >
                    {t('editor.comm.gw.switchToComHint')}
                  </span>
                </div>
              </div>
              {onSwitchToCom ? (
                <div className="gw-notice-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<GitFork size={iconSize.inline - 2} />}
                    className="gw-mini-btn"
                    onClick={() => onSwitchToCom(selectedSourcePdu.channelId)}
                  >
                    {t('editor.comm.gw.addCom')}
                  </Button>
                </div>
              ) : null}
            </Banner>
          ) : null}

          <div className="diag-field">
            <span className="diag-field-label">
              <span>
                {isPduR ? t('editor.comm.gw.fieldDestPdu') : t('editor.comm.gw.fieldDestSignals')}
              </span>
              <span className="diag-field-hint mono">
                {isPduR ? pdurCandidates.length : comCandidates.length}
              </span>
            </span>

            <div className="gw-candidate-toolbar">
              <input
                type="text"
                className="gw-candidate-search"
                aria-label={t('editor.comm.gw.fieldSearchDest')}
                placeholder={t('editor.comm.gw.fieldSearchDest')}
                value={destSearch}
                disabled={disabled}
                onChange={(e) => setDestSearch(e.target.value)}
              />
              <SelectField
                ariaLabel={t('editor.comm.gw.fieldDestChannel')}
                value={destChannelFilter}
                disabled={disabled}
                onValueChange={(next) => setDestChannelFilter(next)}
                options={[
                  { value: 'ALL', label: t('editor.comm.gw.allChannels') },
                  ...otherChannelOptions.map((ch) => ({
                    value: ch.id,
                    label: `${ch.name} (${ch.fdEnabled ? 'FD' : 'Classic'})`,
                  })),
                ]}
              />
              <label className="diag-continue-check">
                <input
                  type="checkbox"
                  checked={onlyConnectable}
                  onChange={(e) => setOnlyConnectable(e.target.checked)}
                />
                <span>{t('editor.comm.gw.onlyConnectable')}</span>
              </label>
            </div>

            {isPduR ? (
              !selectedSourcePdu ? (
                <p className="diag-inline-note">{t('editor.comm.gw.selectSourceFirst')}</p>
              ) : pdurCandidates.length === 0 ? (
                <p className="diag-inline-note">{t('editor.comm.gw.noDestCandidates')}</p>
              ) : (
                <div className="gw-candidate-list" data-testid="gw-pdur-dest-candidates">
                  {pdurCandidates.map(({ endpoint: ep, evalResult }) => {
                    const isSel = selectedDestPduPath === ep.canIfPduPath;
                    const blocked = evalResult.status !== 'connectable';
                    return (
                      <div
                        key={ep.canIfPduPath}
                        className={`gw-candidate-row${isSel ? ' is-selected' : ''}${blocked ? ' is-blocked' : ''}`}
                        data-testid={`gw-pdur-candidate-${ep.canIfPduName}`}
                      >
                        <div className="gw-candidate-head">
                          <label className="gw-candidate-check">
                            <input
                              type="radio"
                              name="gw-pdur-dest"
                              checked={isSel}
                              disabled={disabled || blocked}
                              onChange={() => {
                                setSelectedDestPduPath(ep.canIfPduPath);
                                invalidatePreview();
                              }}
                            />
                            <span className="mono gw-candidate-name" title={ep.canIfPduPath}>
                              {ep.canIfPduName}
                            </span>
                          </label>
                        </div>
                        <div className="gw-item-badges gw-candidate-badges">
                          <Badge
                            tone="teal"
                            className="gw-candidate-channel-pill"
                            title={ep.channelName ?? ep.channelId ?? undefined}
                          >
                            {ep.channelName ?? ep.channelId}
                          </Badge>
                          <Badge tone={statusBadgeTone(evalResult.status)}>
                            {t(statusLabelKey(evalResult.status))}
                          </Badge>
                        </div>
                        <div className="gw-candidate-meta mono">
                          <span>
                            {formatIdFormatShort(ep.idFormat)}{' '}
                            {formatGatewayCanId(ep.canId, ep.idFormat, idRadix)}
                          </span>
                          <span>{ep.isFd ? 'FD' : 'Classic'}</span>
                          <span>
                            {ep.length !== null
                              ? `${ep.length} B`
                              : t('editor.comm.gw.notProvided')}
                          </span>
                          <span>{t(GATEWAY_OWNER_LABEL_KEY[ep.ownerKind])}</span>
                        </div>
                        {evalResult.issues.map((iss, idx) => (
                          <div
                            key={`${iss.code}-${idx}`}
                            className={`gw-candidate-reason${iss.severity === 'warning' ? ' is-warn' : ''}`}
                          >
                            <span>{t(iss.messageKey, iss.params)}</span>
                            {evalResult.existingRoutePath ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={<MapPin size={iconSize.inline - 2} />}
                                className="gw-mini-btn"
                                onClick={() => {
                                  onLocateExisting(evalResult.existingRoutePath!, 'pdur');
                                  onClose();
                                }}
                              >
                                {t('editor.comm.gw.locateExisting')}
                              </Button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )
            ) : !selectedSourceSig ? (
              <p className="diag-inline-note">{t('editor.comm.gw.selectSourceFirst')}</p>
            ) : comCandidates.length === 0 ? (
              <p className="diag-inline-note">{t('editor.comm.gw.noDestCandidates')}</p>
            ) : (
              <div className="gw-candidate-list" data-testid="gw-com-dest-candidates">
                {comCandidates.map(({ signal: sig, evalResult }) => {
                  const isSel = selectedDestSignals.includes(sig.signalPath);
                  const blocked = evalResult.status !== 'connectable';
                  return (
                    <div
                      key={sig.signalPath}
                      className={`gw-candidate-row${isSel ? ' is-selected' : ''}${blocked ? ' is-blocked' : ''}`}
                      data-testid={`gw-com-candidate-${sig.signalName}`}
                    >
                      <div className="gw-candidate-head">
                        <label className="gw-candidate-check">
                          <input
                            type={isAddBranch ? 'radio' : 'checkbox'}
                            name="gw-com-dest"
                            checked={isSel}
                            disabled={disabled || blocked}
                            onChange={(e) => {
                              if (isAddBranch) {
                                setSelectedDestSignals([sig.signalPath]);
                              } else if (e.target.checked) {
                                setSelectedDestSignals((prev) =>
                                  prev.includes(sig.signalPath) ? prev : [...prev, sig.signalPath],
                                );
                              } else {
                                setSelectedDestSignals((prev) =>
                                  prev.filter((p) => p !== sig.signalPath),
                                );
                              }
                              invalidatePreview();
                            }}
                          />
                          <span className="mono gw-candidate-name" title={sig.signalPath}>
                            {sig.signalName}
                          </span>
                        </label>
                      </div>
                      <div className="gw-item-badges gw-candidate-badges">
                        <Badge
                          tone="teal"
                          className="gw-candidate-channel-pill"
                          title={sig.channelName ?? sig.channelId ?? undefined}
                        >
                          {sig.channelName ?? sig.channelId}
                        </Badge>
                        <Badge tone={statusBadgeTone(evalResult.status)}>
                          {t(statusLabelKey(evalResult.status))}
                        </Badge>
                      </div>
                      <div className="gw-candidate-meta mono">
                        <span>
                          {sig.comIpduName ?? '—'} ·{' '}
                          {formatGatewayCanId(sig.canId, sig.idFormat, idRadix)}
                        </span>
                        <span>{formatBitRange(sig.startBit, sig.bitLength)}</span>
                        <span>{sig.signalType ?? t('editor.comm.gw.notProvided')}</span>
                        <span>{sig.endianness ?? t('editor.comm.gw.notProvided')}</span>
                        <span>{formatSignalScalingText(sig)}</span>
                        <span>
                          {sig.txMode === 'PERIODIC' && sig.txPeriodMs
                            ? `${sig.txPeriodMs} ms`
                            : sig.txMode === 'DIRECT'
                              ? 'DIRECT'
                              : sig.txMode === 'MIXED'
                                ? `MIXED ${sig.txPeriodMs ? `${sig.txPeriodMs} ms` : ''}`
                                : t('editor.comm.gw.notProvided')}
                        </span>
                      </div>
                      {evalResult.issues.map((iss, idx) => (
                        <div
                          key={`${iss.code}-${idx}`}
                          className={`gw-candidate-reason${iss.severity === 'warning' ? ' is-warn' : ''}`}
                        >
                          <span>{t(iss.messageKey, iss.params)}</span>
                          {evalResult.existingRoutePath ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<MapPin size={iconSize.inline - 2} />}
                              className="gw-mini-btn"
                              onClick={() => {
                                onLocateExisting(evalResult.existingRoutePath!, 'com');
                                onClose();
                              }}
                            >
                              {t('editor.comm.gw.locateExisting')}
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {preview ? (
          <section className="diag-diff-section" data-testid="gw-create-diff-preview">
            <div className="diag-diff-head">
              <strong>{t('editor.diag.crud.diffPreviewHeading')}</strong>
              <span className="mono secondary" title={preview.path}>
                {preview.path}
              </span>
            </div>
            <GitDiffViewer
              files={preview.files}
              selectedPath={selectedDiffPath}
              onSelectPath={setDiffPath}
            />
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}

export function GatewayDeleteDialog({
  target,
  controller: c,
  onClose,
  onDeleted,
}: {
  target: GatewayDeleteTarget;
  controller: Workbench;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useLocale();
  const [preview, setPreview] = useState<GatewayPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [notice, setNotice] = useState<Notice>(null);

  const request: GatewayChange = useMemo(
    () =>
      target.kind === 'pdur'
        ? { deletePduR: { path: target.path } }
        : {
            deleteComGw: {
              mappingPath: target.mappingPath,
              destinationPath: target.destinationPath ?? null,
            },
          },
    [target],
  );

  const previewRef = useRef(c.previewGatewayChange);
  useLayoutEffect(() => {
    previewRef.current = c.previewGatewayChange;
  }, [c.previewGatewayChange]);

  useEffect(() => {
    let active = true;
    void previewRef
      .current(request)
      .then((res) => {
        if (!active) return;
        setNotice(null);
        setPreview(res);
        setDiffPath(res.files.find((f) => f.changed)?.path ?? res.files[0]?.path ?? '');
      })
      .catch((error) => {
        if (!active) return;
        setPreview(null);
        setNotice({ tone: 'error', text: errorText(error) });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request]);

  const handleConfirm = async () => {
    if (!preview || preview.references.length > 0) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyGatewayChange(request, {
        revision: preview.revision,
        label: target.label,
      });
      if (!outcome) return;
      onDeleted();
      onClose();
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const blocked = Boolean(preview && preview.references.length > 0);
  const isDiffOpen = showDiff && Boolean(preview?.files.length);
  const title =
    target.kind === 'pdur'
      ? t('editor.comm.gw.dialogDeletePduRTitle')
      : target.destinationPath
        ? t('editor.comm.gw.dialogDeleteBranchTitle')
        : t('editor.comm.gw.dialogDeleteComTitle');

  return (
    <Dialog
      size={isDiffOpen ? 'preview' : 'form'}
      className={`diag-delete-dialog${isDiffOpen ? ' is-diff-open' : ''}`}
      title={title}
      notice={notice}
      busy={submitting ? message('activity.deleteGatewayItem') : c.busy}
      onCancelBusy={c.cancelOperation}
      onClose={onClose}
      footer={
        <>
          {preview && preview.files.length > 0 && !blocked ? (
            <Button
              variant="secondary"
              icon={<FileDiff size={iconSize.inline} />}
              className="diag-delete-diff-toggle"
              disabled={submitting}
              data-testid="gw-delete-diff-toggle"
              onClick={() => setShowDiff((prev) => !prev)}
            >
              {showDiff ? t('editor.comm.gw.hideDiff') : t('editor.comm.gw.previewDiff')}
            </Button>
          ) : null}
          <Button
            variant="secondary"
            disabled={submitting}
            data-testid="gw-delete-cancel-btn"
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={loading || submitting || blocked || !preview}
            data-testid="gw-delete-confirm-btn"
            onClick={() => void handleConfirm()}
          >
            {t('editor.comm.gw.confirmDelete')}
          </Button>
        </>
      }
    >
      <div className="diag-delete-body" data-testid="gw-delete-dialog-body">
        <div className="diag-delete-target">
          <Badge tone="info">{target.kind === 'pdur' ? 'PduR' : 'ComGw'}</Badge>
          <span className="mono diag-delete-target-name" title={target.label}>
            {target.label}
          </span>
        </div>

        {loading ? (
          <p className="diag-delete-scanning">{t('editor.comm.gw.deleteScanning')}</p>
        ) : blocked && preview ? (
          <div className="diag-delete-blocked" data-testid="gw-delete-blocked">
            <div className="diag-delete-blocked-head">
              <ShieldAlert size={iconSize.inline} aria-hidden="true" />
              <strong>{t('editor.comm.gw.deleteBlockedTitle')}</strong>
            </div>
            <ul className="diag-path-list is-blocked mono">
              {preview.references.map((ref) => (
                <li key={ref}>{ref}</li>
              ))}
            </ul>
          </div>
        ) : preview ? (
          <div className="diag-delete-ready">
            <p className="diag-delete-desc">
              {target.kind === 'com' && target.destinationPath
                ? t('editor.comm.gw.deleteScopeBranch', {
                    branch: target.branchLabel ?? target.destinationPath,
                  })
                : t('editor.comm.gw.deleteScopeWhole')}
            </p>
            <ul className="diag-path-list mono">
              {preview.removed.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            {isDiffOpen ? (
              <section className="diag-diff-section" data-testid="gw-delete-diff-preview">
                <GitDiffViewer
                  files={preview.files}
                  selectedPath={diffPath}
                  onSelectPath={setDiffPath}
                />
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
