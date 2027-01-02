import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  FileDiff,
  Layers,
  ListChecks,
  Plus,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { RxSignalChainPreview, RxSignalChainRequest } from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { Badge, Banner, Button, Dialog, EmptyState, SelectField, iconSize } from '../../shared/ui';
import { errorText, type Notice } from '../../shared/ui/forms';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import { formatPeriodSeconds, sanitizeShortName, shortPathName } from './model/assembly';
import type { CommChannelInfo, CommFrameView, CommSignalView } from './model';
import {
  buildInitialRxChainForm,
  buildRxSignalChainRequest,
  isRxChainStaleError,
  listInstanceOptionsWithDisambiguation,
  listInstanceRPorts,
  listInstanceRunnableOptions,
  RX_CHAIN_AUTO_VALUE,
  RX_CHAIN_ITEM_KIND_LABEL_KEYS,
  sortedTasksForRxChain,
  suggestUniquePortNameForInstance,
  TIMING_OR_TASK_BLOCKER_CODES,
  validateRxChainForm,
  type RxChainFormState,
  type RxChainMode,
  type RxChainTaskMode,
} from './rxSignalChainHelpers';

type PreviewTab = 'plan' | 'diff';

type PreviewSnapshot = {
  requestKey: string;
  request: RxSignalChainRequest;
  preview: RxSignalChainPreview;
  assemblyRevision: string | null;
  inputFingerprint: string | null;
  capabilitiesFingerprint: string | null;
  workspaceEpoch: string | null;
};

function renderBreakablePath(value: string) {
  if (!value.includes('/')) return value;
  const parts = value.split('/');
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? (
        <>
          /<wbr />
        </>
      ) : null}
      {part}
    </Fragment>
  ));
}

export function RxSignalChainDialog({
  controller: c,
  signal,
  frame,
  channel = null,
  comSignalPath,
  onClose,
  onApplied,
}: {
  controller: Workbench;
  signal: CommSignalView;
  frame: CommFrameView;
  channel?: Pick<CommChannelInfo, 'id' | 'name' | 'physicalChannelPath'> | null;
  comSignalPath: string;
  onClose: () => void;
  onApplied: (outcome: { instancePath: string; composition?: string }) => void;
}) {
  const { t, text } = useLocale();
  const tabsBaseId = useId();
  const assembly = c.assemblyProjection;
  const assemblyLoading = c.assemblyProjectionStatus === 'loading';
  const assemblyError = c.assemblyProjectionStatus === 'error' ? c.assemblyProjectionError : null;

  const [form, setForm] = useState<RxChainFormState>(() =>
    buildInitialRxChainForm(signal.name, assembly),
  );
  const [formTouched, setFormTouched] = useState(false);
  const [hydratedFromAssembly, setHydratedFromAssembly] = useState(() => Boolean(assembly));
  const [activeTab, setActiveTab] = useState<PreviewTab>('plan');
  const [selectedDiffPath, setSelectedDiffPath] = useState('');
  const [previewSnapshot, setPreviewSnapshot] = useState<PreviewSnapshot | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<Notice>(null);
  const [applyError, setApplyError] = useState<Notice>(null);
  const [applyMarkedStale, setApplyMarkedStale] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const previewSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewSeqRef.current += 1;
    };
  }, []);

  // If assembly projection finished loading after the dialog opened, hydrate defaults once unless user already edited.
  if (assembly && !hydratedFromAssembly) {
    setHydratedFromAssembly(true);
    if (!formTouched) {
      setForm(buildInitialRxChainForm(signal.name, assembly));
    }
  }

  const tasks = useMemo(() => sortedTasksForRxChain(assembly), [assembly]);
  const instanceOptions = useMemo(
    () => listInstanceOptionsWithDisambiguation(assembly),
    [assembly],
  );
  const reuseRPorts = useMemo(
    () => listInstanceRPorts(assembly, form.reuseInstancePath),
    [assembly, form.reuseInstancePath],
  );
  const reuseRunnables = useMemo(
    () => listInstanceRunnableOptions(assembly, form.reuseInstancePath),
    [assembly, form.reuseInstancePath],
  );
  const selectedReuseRunnable = useMemo(
    () => reuseRunnables.find((item) => item.runnablePath === form.reuseRunnablePath) ?? null,
    [reuseRunnables, form.reuseRunnablePath],
  );
  const selectedTask = useMemo(
    () => tasks.find((item) => item.path === form.taskPath) ?? null,
    [tasks, form.taskPath],
  );
  const canKeepExistingTask =
    form.mode === 'reuseInstance' &&
    form.reuseRunnableMode === 'reuseRunnable' &&
    selectedReuseRunnable?.state === 'bound';

  const validation = useMemo(
    () => validateRxChainForm(form, selectedReuseRunnable),
    [form, selectedReuseRunnable],
  );
  const request = useMemo(
    () => buildRxSignalChainRequest(comSignalPath, form, selectedTask, selectedReuseRunnable),
    [comSignalPath, form, selectedTask, selectedReuseRunnable],
  );
  const requestKey = useMemo(() => (request ? JSON.stringify(request) : ''), [request]);

  const invalidatePreview = useCallback(() => {
    previewSeqRef.current += 1;
    setPreviewing(false);
    setPreviewSnapshot(null);
    setPreviewError(null);
    setApplyError(null);
    setApplyMarkedStale(false);
  }, []);

  const updateForm = (patch: Partial<RxChainFormState>) => {
    setFormTouched(true);
    invalidatePreview();
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const handleModeSwitch = (nextMode: RxChainMode) => {
    if (nextMode === form.mode) return;
    setFormTouched(true);
    invalidatePreview();
    setForm((prev) => {
      if (nextMode === 'createSwc') {
        return { ...prev, mode: 'createSwc', taskMode: 'reuseTask' };
      }
      const nextInstPath = prev.reuseInstancePath || instanceOptions[0]?.instance.path || '';
      const nextPorts = listInstanceRPorts(assembly, nextInstPath);
      const nextRunnables = listInstanceRunnableOptions(assembly, nextInstPath);
      const firstRunnable = nextRunnables[0] ?? null;
      const nextRunnableMode = firstRunnable ? 'reuseRunnable' : 'createRunnable';
      const nextTaskMode: RxChainTaskMode =
        nextRunnableMode === 'reuseRunnable' && firstRunnable?.state === 'bound'
          ? 'keepExisting'
          : 'reuseTask';
      return {
        ...prev,
        mode: 'reuseInstance',
        reuseInstancePath: nextInstPath,
        reusePortPath: nextPorts[0]?.endpoint.port ?? '',
        reusePortMode:
          prev.reusePortMode === 'reusePort' && nextPorts.length > 0 ? 'reusePort' : 'createPort',
        reuseNewPortName: suggestUniquePortNameForInstance(signal.name, assembly, nextInstPath),
        reuseRunnableMode: nextRunnableMode,
        reuseRunnablePath: firstRunnable?.runnablePath ?? '',
        taskMode: nextTaskMode,
      };
    });
  };

  const handleReuseInstanceChange = (nextInstancePath: string) => {
    setFormTouched(true);
    invalidatePreview();
    const nextPorts = listInstanceRPorts(assembly, nextInstancePath);
    const nextRunnables = listInstanceRunnableOptions(assembly, nextInstancePath);
    const firstRunnable = nextRunnables[0] ?? null;
    const nextInst = assembly?.instances.find((item) => item.path === nextInstancePath) ?? null;
    const typeShort = nextInst ? shortPathName(nextInst.typePath) : 'Swc';
    const nextRunnableMode = firstRunnable ? 'reuseRunnable' : 'createRunnable';
    const nextTaskMode: RxChainTaskMode =
      nextRunnableMode === 'reuseRunnable' && firstRunnable?.state === 'bound'
        ? 'keepExisting'
        : 'reuseTask';
    setForm((prev) => ({
      ...prev,
      reuseInstancePath: nextInstancePath,
      reusePortMode:
        prev.reusePortMode === 'reusePort' && nextPorts.length > 0 ? 'reusePort' : 'createPort',
      reusePortPath: nextPorts[0]?.endpoint.port ?? '',
      reuseNewPortName: suggestUniquePortNameForInstance(signal.name, assembly, nextInstancePath),
      reuseRunnableMode: nextRunnableMode,
      reuseRunnablePath: firstRunnable?.runnablePath ?? '',
      reuseNewSymbol: sanitizeShortName(`${typeShort}_${prev.reuseNewRunnableName}`, 'Swc_ReadRx'),
      taskMode: nextTaskMode,
    }));
  };

  const handleReuseRunnableChange = (nextRunnablePath: string) => {
    setFormTouched(true);
    invalidatePreview();
    const target = reuseRunnables.find((item) => item.runnablePath === nextRunnablePath) ?? null;
    setForm((prev) => ({
      ...prev,
      reuseRunnablePath: nextRunnablePath,
      taskMode: target?.state === 'bound' ? 'keepExisting' : 'reuseTask',
    }));
  };

  const handleTaskPathChange = (nextTaskPath: string) => {
    setFormTouched(true);
    invalidatePreview();
    const target = tasks.find((item) => item.path === nextTaskPath) ?? null;
    setForm((prev) => ({
      ...prev,
      taskPath: nextTaskPath,
      osEventPath:
        target?.extended && target.osEvents.length > 0 ? target.osEvents[0]! : RX_CHAIN_AUTO_VALUE,
    }));
  };

  const assemblyRevRef = useRef<string | null>(assembly?.revision ?? null);
  const inputFpRef = useRef<string | null>(c.projection?.inputFingerprint ?? null);
  const capFpRef = useRef<string | null>(c.capabilities?.fingerprint ?? null);
  const epochRef = useRef<string | null>(c.projection?.workspaceEpoch ?? null);
  useEffect(() => {
    assemblyRevRef.current = assembly?.revision ?? null;
    inputFpRef.current = c.projection?.inputFingerprint ?? null;
    capFpRef.current = c.capabilities?.fingerprint ?? null;
    epochRef.current = c.projection?.workspaceEpoch ?? null;
  }, [
    assembly?.revision,
    c.projection?.inputFingerprint,
    c.capabilities?.fingerprint,
    c.projection?.workspaceEpoch,
  ]);

  const runPreview = useCallback(
    async (req: RxSignalChainRequest, key: string) => {
      if (typeof c.previewRxSignalChain !== 'function') return;
      const seq = ++previewSeqRef.current;
      const startAssemblyRev = assemblyRevRef.current;
      const startInputFp = inputFpRef.current;
      const startCapFp = capFpRef.current;
      const startEpoch = epochRef.current;
      setPreviewing(true);
      setPreviewError(null);
      setApplyError(null);
      setApplyMarkedStale(false);
      try {
        const nextPreview = await c.previewRxSignalChain(req);
        if (!mountedRef.current || seq !== previewSeqRef.current) return;
        setPreviewSnapshot({
          requestKey: key,
          request: req,
          preview: nextPreview,
          assemblyRevision: startAssemblyRev,
          inputFingerprint: startInputFp,
          capabilitiesFingerprint: startCapFp,
          workspaceEpoch: startEpoch,
        });
        setSelectedDiffPath((prev) =>
          nextPreview.files.some((f) => f.path === prev)
            ? prev
            : (nextPreview.files[0]?.path ?? ''),
        );
      } catch (error) {
        if (!mountedRef.current || seq !== previewSeqRef.current) return;
        setPreviewSnapshot(null);
        setPreviewError({ tone: 'error', text: errorText(error) });
      } finally {
        if (mountedRef.current && seq === previewSeqRef.current) {
          setPreviewing(false);
        }
      }
    },
    [c],
  );

  // Automatic debounced preview when the request is valid and assembly projection is ready.
  const hasAutoPreviewedRef = useRef(false);
  useEffect(() => {
    if (!request || !requestKey || assemblyLoading) return;
    if (previewSnapshot && previewSnapshot.requestKey === requestKey) return;
    const delayMs = hasAutoPreviewedRef.current ? 120 : 0;
    const timer = window.setTimeout(() => {
      hasAutoPreviewedRef.current = true;
      void runPreview(request, requestKey);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [request, requestKey, assemblyLoading, previewSnapshot, runPreview]);

  const activePreview =
    previewSnapshot && previewSnapshot.requestKey === requestKey ? previewSnapshot.preview : null;

  const workspaceChangedSincePreview = Boolean(
    previewSnapshot &&
    ((previewSnapshot.assemblyRevision &&
      assembly?.revision &&
      assembly.revision !== previewSnapshot.assemblyRevision) ||
      (previewSnapshot.inputFingerprint &&
        c.projection?.inputFingerprint &&
        c.projection.inputFingerprint !== previewSnapshot.inputFingerprint) ||
      (previewSnapshot.capabilitiesFingerprint &&
        c.capabilities?.fingerprint &&
        c.capabilities.fingerprint !== previewSnapshot.capabilitiesFingerprint) ||
      (previewSnapshot.workspaceEpoch &&
        c.projection?.workspaceEpoch &&
        c.projection.workspaceEpoch !== previewSnapshot.workspaceEpoch)),
  );

  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const isStale = applyMarkedStale || workspaceChangedSincePreview;
  const blockers = activePreview?.blockers ?? [];
  const generationDiagnostics = activePreview?.generationDiagnostics ?? [];
  const impacts = activePreview?.impactsOtherInstances ?? [];
  const createdItems = activePreview?.created ?? [];
  const reusedItems = activePreview?.reused ?? [];
  const diffFiles = activePreview?.files ?? [];

  const hasBlockers = Boolean(
    activePreview &&
    (!activePreview.canApply || blockers.length > 0 || generationDiagnostics.length > 0),
  );

  const hasTimingOrTaskBlocker = blockers.some((item) =>
    TIMING_OR_TASK_BLOCKER_CODES.has(item.code),
  );
  const needsOsTaskButNoneAvailable =
    tasks.length === 0 && !(canKeepExistingTask && form.taskMode === 'keepExisting');

  const handleOpenOsScheduling = () => {
    onClose();
    if (typeof c.focusScheduling === 'function') {
      c.focusScheduling({ tab: 'tasks' });
    } else {
      c.openDocument({ kind: 'scheduling' });
    }
  };

  const applyDisabledReason = submitting
    ? t('activity.applyRxSignalChain')
    : c.busy
      ? t('shell.busy', { operation: text(c.busy) })
      : hasDraftChanges
        ? t('editor.sched.events.writeBlockedDrafts')
        : isStale
          ? t('editor.comm.rxChain.staleApplyReason')
          : previewing
            ? t('editor.comm.rxChain.previewingStatus')
            : needsOsTaskButNoneAvailable
              ? t('editor.comm.rxChain.noTasksAvailable')
              : !request
                ? t('editor.comm.rxChain.invalidFormReason')
                : !activePreview
                  ? t('editor.comm.rxChain.previewRequiredReason')
                  : hasBlockers
                    ? t('editor.comm.rxChain.blockedApplyReason', {
                        count: blockers.length + generationDiagnostics.length || 1,
                      })
                    : undefined;

  const canApply = Boolean(activePreview && !applyDisabledReason);

  const handleRepreview = () => {
    if (!request || !requestKey) return;
    setApplyMarkedStale(false);
    setApplyError(null);
    void runPreview(request, requestKey);
  };

  const handleApply = async () => {
    if (!canApply || !previewSnapshot || !request || previewSnapshot.requestKey !== requestKey) {
      return;
    }
    setSubmitting(true);
    setApplyError(null);
    try {
      const displayLabel =
        request.target.mode === 'createSwc'
          ? request.target.instanceName
          : shortPathName(request.target.instancePath);
      const outcome = await c.applyRxSignalChain(request, {
        revision: previewSnapshot.preview.revision,
        label: displayLabel,
      });
      if (outcome && mountedRef.current) {
        const composition =
          request.target.mode === 'createSwc'
            ? request.target.composition
            : assembly?.instances.find((i) => i.path === outcome.result.path)?.composition;
        onApplied({
          instancePath: outcome.result.path,
          composition,
        });
      }
    } catch (error) {
      if (!mountedRef.current) return;
      if (isRxChainStaleError(error)) {
        setApplyMarkedStale(true);
        setApplyError({ tone: 'warning', text: errorText(error) });
      } else {
        setApplyError({ tone: 'error', text: errorText(error) });
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const resolvedSignalSummary = activePreview?.signal ?? null;
  const summaryTypeText = resolvedSignalSummary
    ? `${resolvedSignalSummary.nativeType} · ${resolvedSignalSummary.bitLength} bit`
    : `${signal.signalTypeLexeme} · ${signal.bitLength} bit`;
  const summaryTimeoutText = resolvedSignalSummary
    ? resolvedSignalSummary.timeoutMs > 0
      ? `${resolvedSignalSummary.timeoutMs} ms`
      : '—'
    : signal.timeoutMs !== null && signal.timeoutMs > 0
      ? `${signal.timeoutMs} ms`
      : frame.periodText !== '—'
        ? frame.periodText
        : '—';
  const summaryScaleText = resolvedSignalSummary
    ? [
        resolvedSignalSummary.scaleFactor !== null
          ? `×${resolvedSignalSummary.scaleFactor}${resolvedSignalSummary.scaleOffset ? ` + ${resolvedSignalSummary.scaleOffset}` : ''}`
          : null,
        resolvedSignalSummary.unit,
      ]
        .filter(Boolean)
        .join(' ') || '—'
    : signal.scaleText || '—';

  const footerSummary = hasDraftChanges
    ? t('editor.sched.events.writeBlockedDrafts')
    : isStale
      ? t('editor.comm.rxChain.staleFooterStatus')
      : previewing
        ? t('editor.comm.rxChain.previewingStatus')
        : !request
          ? t('editor.comm.rxChain.invalidFormReason')
          : !activePreview
            ? t('editor.comm.rxChain.previewPendingStatus')
            : hasBlockers
              ? t('editor.comm.rxChain.blockedFooterStatus', {
                  count: blockers.length + generationDiagnostics.length || 1,
                })
              : t('editor.comm.rxChain.readyFooterStatus', {
                  created: createdItems.length,
                  reused: reusedItems.length,
                  files: diffFiles.length,
                });

  const planTabId = `${tabsBaseId}-plan-tab`;
  const diffTabId = `${tabsBaseId}-diff-tab`;
  const planPanelId = `${tabsBaseId}-plan-panel`;
  const diffPanelId = `${tabsBaseId}-diff-panel`;

  const resolvedDiffPath =
    diffFiles.find((file) => file.path === selectedDiffPath)?.path ?? diffFiles[0]?.path ?? '';

  return (
    <Dialog
      size="preview"
      className="rx-chain-dialog"
      title={t('editor.comm.rxChain.dialogTitle')}
      onClose={onClose}
      busy={submitting ? t('activity.applyRxSignalChain') : null}
      footer={
        <>
          <span className="rx-chain-footer-summary" data-testid="rx-chain-footer-summary">
            {footerSummary}
          </span>
          <Button
            variant="secondary"
            data-testid="rx-chain-cancel-btn"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyRxSignalChain') : undefined}
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          {isStale ? (
            <Button
              variant="secondary"
              data-testid="rx-chain-footer-repreview-btn"
              icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
              disabled={!request || previewing || submitting || hasDraftChanges}
              disabledReason={
                hasDraftChanges
                  ? t('editor.sched.events.writeBlockedDrafts')
                  : !request
                    ? t('editor.comm.rxChain.invalidFormReason')
                    : undefined
              }
              onClick={handleRepreview}
            >
              {t('editor.comm.rxChain.repreviewAction')}
            </Button>
          ) : null}
          <Button
            variant="primary"
            data-testid="rx-chain-apply-btn"
            disabled={!canApply}
            disabledReason={!canApply ? applyDisabledReason : undefined}
            onClick={() => void handleApply()}
          >
            {t('editor.comm.rxChain.applyAction')}
          </Button>
        </>
      }
    >
      <div className="rx-chain-body" data-testid="rx-chain-dialog">
        {/* Top Compact Authoritative Signal Summary Strip */}
        <div className="rx-chain-signal-strip" data-testid="rx-chain-signal-summary">
          <div className="rx-chain-signal-main">
            <Badge tone="rx" className="dir-badge rx">
              RX
            </Badge>
            <strong className="mono rx-chain-signal-name" title={signal.name}>
              {signal.name}
            </strong>
            <span
              className="mono rx-chain-signal-path"
              data-testid="rx-chain-canonical-path"
              title={comSignalPath}
            >
              {comSignalPath}
            </span>
          </div>
          <div className="rx-chain-signal-meta mono">
            <span>{[channel?.name, frame.name].filter(Boolean).join(' · ')}</span>
            <span>{summaryTypeText}</span>
            <span>
              {t('editor.comm.rxChain.timeoutLabel')}: {summaryTimeoutText}
            </span>
            <span>
              {t('editor.comm.rxChain.scaleUnitLabel')}: {summaryScaleText}
            </span>
          </div>
        </div>

        {/* Fail-Closed Stale / Draft / Error Banners */}
        {isStale || hasDraftChanges ? (
          <Banner
            tone="warning"
            className="rx-chain-alert-banner"
            data-testid="rx-chain-stale-banner"
          >
            <div className="rx-chain-alert-main">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              <div className="rx-chain-alert-copy">
                <strong>
                  {hasDraftChanges
                    ? t('editor.sched.events.writeBlockedDrafts')
                    : t('editor.comm.rxChain.staleBannerTitle')}
                </strong>
                {applyError && isStale ? (
                  <span data-copy-role="diagnostic">{text(applyError.text)}</span>
                ) : null}
              </div>
            </div>
            {!hasDraftChanges ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<RefreshCw size={iconSize.inline - 2} aria-hidden="true" />}
                disabled={!request || previewing || submitting}
                disabledReason={!request ? t('editor.comm.rxChain.invalidFormReason') : undefined}
                data-testid="rx-chain-repreview-btn"
                onClick={handleRepreview}
              >
                {t('editor.comm.rxChain.repreviewAction')}
              </Button>
            ) : null}
          </Banner>
        ) : null}

        {applyError && !isStale ? (
          <Banner tone="error" className="rx-chain-alert-banner" data-testid="rx-chain-apply-error">
            <div className="rx-chain-alert-main">
              <ShieldAlert size={iconSize.inline} aria-hidden="true" />
              <span data-copy-role="diagnostic">{text(applyError.text)}</span>
            </div>
          </Banner>
        ) : null}

        {assemblyError ? (
          <Banner
            tone="error"
            className="rx-chain-alert-banner"
            data-testid="rx-chain-assembly-error"
          >
            <div className="rx-chain-alert-main">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              <span data-copy-role="diagnostic">{text(assemblyError)}</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={iconSize.inline - 2} aria-hidden="true" />}
              onClick={() => void c.loadAssemblyProjection({ force: true })}
            >
              {t('action.retryRead')}
            </Button>
          </Banner>
        ) : null}

        {/* Summary Counters & Plan / Diff View Switcher */}
        <div className="rx-chain-view-bar">
          <div className="rx-chain-summary-badges" data-testid="rx-chain-summary-badges">
            {activePreview ? (
              <>
                {hasBlockers ? (
                  <Badge tone="error" data-testid="rx-chain-blocker-count">
                    {t('editor.comm.rxChain.badgeBlockers', {
                      count: blockers.length + generationDiagnostics.length || 1,
                    })}
                  </Badge>
                ) : null}
                {impacts.length > 0 ? (
                  <Badge tone="warning" data-testid="rx-chain-impact-count">
                    {t('editor.comm.rxChain.badgeImpacts', { count: impacts.length })}
                  </Badge>
                ) : null}
                <Badge tone="info" data-testid="rx-chain-created-count">
                  {t('editor.comm.rxChain.badgeCreated', { count: createdItems.length })}
                </Badge>
                <Badge tone="neutral" data-testid="rx-chain-reused-count">
                  {t('editor.comm.rxChain.badgeReused', { count: reusedItems.length })}
                </Badge>
              </>
            ) : (
              <span className="rx-chain-status-muted">
                {assemblyLoading
                  ? t('editor.comm.rxChain.loadingAssemblyStatus')
                  : previewing
                    ? t('editor.comm.rxChain.previewingStatus')
                    : t('editor.comm.rxChain.previewPendingStatus')}
              </span>
            )}
          </div>

          <div className="rx-chain-view-controls">
            <Button
              variant="ghost"
              size="sm"
              icon={<RefreshCw size={iconSize.inline - 1} aria-hidden="true" />}
              disabled={!request || previewing || submitting}
              disabledReason={!request ? t('editor.comm.rxChain.invalidFormReason') : undefined}
              data-testid="rx-chain-refresh-preview-btn"
              onClick={handleRepreview}
            >
              {t('editor.comm.rxChain.refreshPreviewAction')}
            </Button>
            <div
              className="remediation-view-tabs"
              role="tablist"
              aria-label={t('editor.comm.rxChain.tabsAria')}
              data-testid="rx-chain-tabs"
            >
              <Button
                id={planTabId}
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={activeTab === 'plan'}
                aria-controls={planPanelId}
                className="remediation-tab-btn"
                data-testid="rx-chain-tab-plan"
                icon={<ListChecks size={iconSize.inline} aria-hidden="true" />}
                onClick={() => setActiveTab('plan')}
              >
                {t('editor.comm.rxChain.tabPlan')}
              </Button>
              <Button
                id={diffTabId}
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={activeTab === 'diff'}
                aria-controls={diffPanelId}
                className="remediation-tab-btn"
                data-testid="rx-chain-tab-diff"
                icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
                onClick={() => setActiveTab('diff')}
              >
                {t('editor.comm.rxChain.tabDiff', { count: diffFiles.length })}
              </Button>
            </div>
          </div>
        </div>

        {/* Main Content: Tab 1 = Split Config + 4-Section Plan; Tab 2 = Full-width GitDiffViewer */}
        {activeTab === 'plan' ? (
          <div
            id={planPanelId}
            role="tabpanel"
            aria-labelledby={planTabId}
            className="rx-chain-plan-split"
            data-testid="rx-chain-panel-plan"
          >
            {/* Left Column: Target Configuration Form */}
            <aside className="rx-chain-config-pane" data-testid="rx-chain-config-pane">
              <div
                className="diag-seg-inline rx-chain-mode-group"
                role="radiogroup"
                aria-label={t('editor.comm.rxChain.targetModeLabel')}
              >
                <Button
                  variant="secondary"
                  size="sm"
                  role="radio"
                  aria-checked={form.mode === 'createSwc'}
                  className={`diag-toggle-chip${form.mode === 'createSwc' ? ' is-active' : ''}`}
                  data-testid="rx-chain-mode-create"
                  onClick={() => handleModeSwitch('createSwc')}
                >
                  {t('editor.comm.rxChain.modeCreateSwc')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  role="radio"
                  aria-checked={form.mode === 'reuseInstance'}
                  disabled={instanceOptions.length === 0}
                  disabledReason={
                    instanceOptions.length === 0
                      ? t('editor.comm.rxChain.noInstancesAvailable')
                      : undefined
                  }
                  className={`diag-toggle-chip${form.mode === 'reuseInstance' ? ' is-active' : ''}`}
                  data-testid="rx-chain-mode-reuse"
                  onClick={() => handleModeSwitch('reuseInstance')}
                >
                  {t('editor.comm.rxChain.modeReuseInstance')}
                </Button>
              </div>

              {form.mode === 'createSwc' ? (
                <div className="rx-chain-form-stack" data-testid="rx-chain-create-form">
                  <div className="diag-field">
                    <label className="diag-field-label" htmlFor="rx-chain-composition">
                      <span>{t('editor.comm.rxChain.compositionLabel')}</span>
                    </label>
                    <SelectField
                      id="rx-chain-composition"
                      name="rx-chain-composition"
                      value={form.composition}
                      options={(assembly?.compositions ?? []).map((comp) => ({
                        value: comp,
                        label: comp,
                      }))}
                      onValueChange={(next) => updateForm({ composition: next })}
                      placeholder={t('editor.common.select')}
                    />
                  </div>

                  <div className="diag-form-grid">
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-type-name">
                        <span>{t('editor.comm.rxChain.typeNameLabel')}</span>
                      </label>
                      <input
                        id="rx-chain-type-name"
                        type="text"
                        className={`mono${validation.errors.typeName ? ' is-invalid' : ''}`}
                        value={form.typeName}
                        onChange={(e) => updateForm({ typeName: e.target.value })}
                        data-testid="rx-chain-create-type-name"
                        data-initial-focus=""
                      />
                    </div>
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-instance-name">
                        <span>{t('editor.comm.rxChain.instanceNameLabel')}</span>
                      </label>
                      <input
                        id="rx-chain-instance-name"
                        type="text"
                        className={`mono${validation.errors.instanceName ? ' is-invalid' : ''}`}
                        value={form.instanceName}
                        onChange={(e) => updateForm({ instanceName: e.target.value })}
                        data-testid="rx-chain-create-instance-name"
                      />
                    </div>
                  </div>

                  <div className="diag-form-grid">
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-port-name">
                        <span>{t('editor.comm.rxChain.portNameLabel')}</span>
                      </label>
                      <input
                        id="rx-chain-port-name"
                        type="text"
                        className={`mono${validation.errors.createPortName ? ' is-invalid' : ''}`}
                        value={form.createPortName}
                        onChange={(e) => updateForm({ createPortName: e.target.value })}
                        data-testid="rx-chain-create-port-name"
                      />
                    </div>
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-runnable-name">
                        <span>{t('editor.comm.rxChain.runnableNameLabel')}</span>
                      </label>
                      <input
                        id="rx-chain-runnable-name"
                        type="text"
                        className={`mono${validation.errors.createRunnableName ? ' is-invalid' : ''}`}
                        value={form.createRunnableName}
                        onChange={(e) => updateForm({ createRunnableName: e.target.value })}
                        data-testid="rx-chain-create-runnable-name"
                      />
                    </div>
                  </div>

                  <div className="diag-form-grid">
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-symbol">
                        <span>{t('editor.comm.rxChain.symbolLabel')}</span>
                      </label>
                      <input
                        id="rx-chain-symbol"
                        type="text"
                        className={`mono${validation.errors.createSymbol ? ' is-invalid' : ''}`}
                        value={form.createSymbol}
                        onChange={(e) => updateForm({ createSymbol: e.target.value })}
                        data-testid="rx-chain-create-symbol"
                      />
                    </div>
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-period">
                        <span>{t('editor.comm.rxChain.periodSecondsLabel')}</span>
                      </label>
                      <input
                        id="rx-chain-period"
                        type="text"
                        inputMode="decimal"
                        className={`mono${validation.errors.createPeriodSeconds ? ' is-invalid' : ''}`}
                        value={form.createPeriodSeconds}
                        onChange={(e) => updateForm({ createPeriodSeconds: e.target.value })}
                        data-testid="rx-chain-create-period"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rx-chain-form-stack" data-testid="rx-chain-reuse-form">
                  <div className="diag-field">
                    <label className="diag-field-label" htmlFor="rx-chain-reuse-instance">
                      <span>{t('editor.comm.rxChain.targetInstanceLabel')}</span>
                    </label>
                    <SelectField
                      id="rx-chain-reuse-instance"
                      name="rx-chain-reuse-instance"
                      value={form.reuseInstancePath}
                      options={instanceOptions.map((item) => ({
                        value: item.instance.path,
                        label: item.label,
                      }))}
                      onValueChange={handleReuseInstanceChange}
                      placeholder={t('editor.common.select')}
                    />
                  </div>

                  {/* R-Port Strategy */}
                  <div className="rx-chain-subform">
                    <span className="diag-field-label">
                      {t('editor.comm.rxChain.portStrategyLabel')}
                    </span>
                    <div
                      className="diag-seg-inline"
                      role="radiogroup"
                      aria-label={t('editor.comm.rxChain.portStrategyLabel')}
                    >
                      <Button
                        variant="secondary"
                        size="sm"
                        role="radio"
                        aria-checked={form.reusePortMode === 'createPort'}
                        className={`diag-toggle-chip${form.reusePortMode === 'createPort' ? ' is-active' : ''}`}
                        data-testid="rx-chain-port-mode-create"
                        onClick={() => updateForm({ reusePortMode: 'createPort' })}
                      >
                        {t('editor.comm.rxChain.createPortOption')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        role="radio"
                        aria-checked={form.reusePortMode === 'reusePort'}
                        disabled={reuseRPorts.length === 0}
                        disabledReason={
                          reuseRPorts.length === 0
                            ? t('editor.comm.rxChain.noRPortsAvailable')
                            : undefined
                        }
                        className={`diag-toggle-chip${form.reusePortMode === 'reusePort' ? ' is-active' : ''}`}
                        data-testid="rx-chain-port-mode-reuse"
                        onClick={() =>
                          updateForm({
                            reusePortMode: 'reusePort',
                            reusePortPath:
                              form.reusePortPath || reuseRPorts[0]?.endpoint.port || '',
                          })
                        }
                      >
                        {t('editor.comm.rxChain.reusePortOption')}
                      </Button>
                    </div>
                    {form.reusePortMode === 'createPort' ? (
                      <div className="diag-field">
                        <label className="diag-field-label" htmlFor="rx-chain-reuse-new-port">
                          <span>{t('editor.comm.rxChain.portNameLabel')}</span>
                        </label>
                        <input
                          id="rx-chain-reuse-new-port"
                          type="text"
                          className={`mono${validation.errors.reuseNewPortName ? ' is-invalid' : ''}`}
                          value={form.reuseNewPortName}
                          onChange={(e) => updateForm({ reuseNewPortName: e.target.value })}
                          data-testid="rx-chain-reuse-port-name"
                        />
                      </div>
                    ) : (
                      <div className="diag-field">
                        <label className="diag-field-label" htmlFor="rx-chain-reuse-port-select">
                          <span>{t('editor.comm.rxChain.existingRPortLabel')}</span>
                        </label>
                        <SelectField
                          id="rx-chain-reuse-port-select"
                          name="rx-chain-reuse-port-select"
                          value={form.reusePortPath}
                          options={reuseRPorts.map((port) => ({
                            value: port.endpoint.port,
                            label: `${shortPathName(port.endpoint.port)} · ${shortPathName(port.interface)}`,
                          }))}
                          onValueChange={(next) => updateForm({ reusePortPath: next })}
                          placeholder={t('editor.common.select')}
                        />
                      </div>
                    )}
                  </div>

                  {/* Runnable Strategy */}
                  <div className="rx-chain-subform">
                    <span className="diag-field-label">
                      {t('editor.comm.rxChain.runnableStrategyLabel')}
                    </span>
                    <div
                      className="diag-seg-inline"
                      role="radiogroup"
                      aria-label={t('editor.comm.rxChain.runnableStrategyLabel')}
                    >
                      <Button
                        variant="secondary"
                        size="sm"
                        role="radio"
                        aria-checked={form.reuseRunnableMode === 'reuseRunnable'}
                        disabled={reuseRunnables.length === 0}
                        disabledReason={
                          reuseRunnables.length === 0
                            ? t('editor.comm.rxChain.noRunnablesAvailable')
                            : undefined
                        }
                        className={`diag-toggle-chip${form.reuseRunnableMode === 'reuseRunnable' ? ' is-active' : ''}`}
                        data-testid="rx-chain-runnable-mode-reuse"
                        onClick={() => {
                          const target =
                            reuseRunnables.find((r) => r.runnablePath === form.reuseRunnablePath) ??
                            reuseRunnables[0] ??
                            null;
                          updateForm({
                            reuseRunnableMode: 'reuseRunnable',
                            reuseRunnablePath: target?.runnablePath ?? '',
                            taskMode: target?.state === 'bound' ? 'keepExisting' : 'reuseTask',
                          });
                        }}
                      >
                        {t('editor.comm.rxChain.reuseRunnableOption')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        role="radio"
                        aria-checked={form.reuseRunnableMode === 'createRunnable'}
                        className={`diag-toggle-chip${form.reuseRunnableMode === 'createRunnable' ? ' is-active' : ''}`}
                        data-testid="rx-chain-runnable-mode-create"
                        onClick={() =>
                          updateForm({
                            reuseRunnableMode: 'createRunnable',
                            taskMode: 'reuseTask',
                          })
                        }
                      >
                        {t('editor.comm.rxChain.createRunnableOption')}
                      </Button>
                    </div>
                    {form.reuseRunnableMode === 'reuseRunnable' ? (
                      <div className="diag-field">
                        <label
                          className="diag-field-label"
                          htmlFor="rx-chain-reuse-runnable-select"
                        >
                          <span>{t('editor.comm.rxChain.existingRunnableLabel')}</span>
                        </label>
                        <SelectField
                          id="rx-chain-reuse-runnable-select"
                          name="rx-chain-reuse-runnable-select"
                          value={form.reuseRunnablePath}
                          options={reuseRunnables.map((item) => {
                            const period = formatPeriodSeconds(item.periodSeconds);
                            const binding =
                              item.state === 'bound' && item.task
                                ? shortPathName(item.task)
                                : t('editor.comm.rxChain.unboundTag');
                            return {
                              value: item.runnablePath,
                              label: [item.shortName, period, binding].filter(Boolean).join(' · '),
                            };
                          })}
                          onValueChange={handleReuseRunnableChange}
                          placeholder={t('editor.common.select')}
                        />
                      </div>
                    ) : (
                      <>
                        <div className="diag-form-grid">
                          <div className="diag-field">
                            <label
                              className="diag-field-label"
                              htmlFor="rx-chain-reuse-new-runnable"
                            >
                              <span>{t('editor.comm.rxChain.runnableNameLabel')}</span>
                            </label>
                            <input
                              id="rx-chain-reuse-new-runnable"
                              type="text"
                              className={`mono${validation.errors.reuseNewRunnableName ? ' is-invalid' : ''}`}
                              value={form.reuseNewRunnableName}
                              onChange={(e) => updateForm({ reuseNewRunnableName: e.target.value })}
                              data-testid="rx-chain-reuse-runnable-name"
                            />
                          </div>
                          <div className="diag-field">
                            <label className="diag-field-label" htmlFor="rx-chain-reuse-new-period">
                              <span>{t('editor.comm.rxChain.periodSecondsLabel')}</span>
                            </label>
                            <input
                              id="rx-chain-reuse-new-period"
                              type="text"
                              inputMode="decimal"
                              className={`mono${validation.errors.reuseNewPeriodSeconds ? ' is-invalid' : ''}`}
                              value={form.reuseNewPeriodSeconds}
                              onChange={(e) =>
                                updateForm({ reuseNewPeriodSeconds: e.target.value })
                              }
                              data-testid="rx-chain-reuse-period"
                            />
                          </div>
                        </div>
                        <div className="diag-field">
                          <label className="diag-field-label" htmlFor="rx-chain-reuse-new-symbol">
                            <span>{t('editor.comm.rxChain.symbolLabel')}</span>
                          </label>
                          <input
                            id="rx-chain-reuse-new-symbol"
                            type="text"
                            className={`mono${validation.errors.reuseNewSymbol ? ' is-invalid' : ''}`}
                            value={form.reuseNewSymbol}
                            onChange={(e) => updateForm({ reuseNewSymbol: e.target.value })}
                            data-testid="rx-chain-reuse-symbol"
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Task Binding Section (Honest capability boundary: reuse existing OS tasks or keep existing binding) */}
              <div className="rx-chain-subform rx-chain-task-section">
                <span className="diag-field-label">
                  {t('editor.comm.rxChain.taskBindingLabel')}
                </span>
                {canKeepExistingTask ? (
                  <div
                    className="diag-seg-inline"
                    role="radiogroup"
                    aria-label={t('editor.comm.rxChain.taskBindingLabel')}
                  >
                    <Button
                      variant="secondary"
                      size="sm"
                      role="radio"
                      aria-checked={form.taskMode === 'keepExisting'}
                      className={`diag-toggle-chip${form.taskMode === 'keepExisting' ? ' is-active' : ''}`}
                      data-testid="rx-chain-task-mode-keep"
                      onClick={() => updateForm({ taskMode: 'keepExisting' })}
                    >
                      {t('editor.comm.rxChain.keepTaskOption')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      role="radio"
                      aria-checked={form.taskMode === 'reuseTask'}
                      disabled={tasks.length === 0}
                      disabledReason={
                        tasks.length === 0 ? t('editor.comm.rxChain.noTasksAvailable') : undefined
                      }
                      className={`diag-toggle-chip${form.taskMode === 'reuseTask' ? ' is-active' : ''}`}
                      data-testid="rx-chain-task-mode-reuse"
                      onClick={() =>
                        updateForm({
                          taskMode: 'reuseTask',
                          taskPath: form.taskPath || tasks[0]?.path || '',
                        })
                      }
                    >
                      {t('editor.comm.rxChain.reuseTaskOption')}
                    </Button>
                  </div>
                ) : null}

                {form.taskMode === 'keepExisting' && canKeepExistingTask ? (
                  <p className="rx-chain-keep-task-meta mono">
                    {t('editor.comm.rxChain.keepTaskBoundSummary', {
                      task: shortPathName(selectedReuseRunnable?.task ?? ''),
                    })}
                  </p>
                ) : tasks.length === 0 ? (
                  <Banner
                    tone="warning"
                    className="rx-chain-alert-banner"
                    data-testid="rx-chain-no-tasks-banner"
                  >
                    <div className="rx-chain-alert-main">
                      <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                      <div className="rx-chain-alert-copy">
                        <strong>{t('editor.comm.rxChain.noTasksAvailable')}</strong>
                        <span data-copy-role="diagnostic">
                          {t('editor.comm.rxChain.noTasksGuidance')}
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<ArrowRight size={iconSize.inline - 2} aria-hidden="true" />}
                      data-testid="rx-chain-open-os-scheduling"
                      onClick={handleOpenOsScheduling}
                    >
                      {t('editor.comm.rxChain.configureOsTasksAction')}
                    </Button>
                  </Banner>
                ) : (
                  <>
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-task-select">
                        <span>{t('editor.comm.rxChain.osTaskLabel')}</span>
                      </label>
                      <SelectField
                        id="rx-chain-task-select"
                        name="rx-chain-task-select"
                        value={form.taskPath}
                        options={tasks.map((task) => ({
                          value: task.path,
                          label: [
                            shortPathName(task.path),
                            task.isOwner ? t('editor.comm.rxChain.ownerTaskTag') : null,
                            task.priority !== null ? `P${task.priority}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · '),
                        }))}
                        onValueChange={handleTaskPathChange}
                        placeholder={t('editor.common.select')}
                      />
                    </div>
                    {selectedTask?.extended && selectedTask.osEvents.length > 0 ? (
                      <div className="diag-field">
                        <label className="diag-field-label" htmlFor="rx-chain-os-event-select">
                          <span>{t('editor.comm.rxChain.osEventLabel')}</span>
                        </label>
                        <SelectField
                          id="rx-chain-os-event-select"
                          name="rx-chain-os-event-select"
                          value={form.osEventPath}
                          options={[
                            {
                              value: RX_CHAIN_AUTO_VALUE,
                              label: t('editor.comm.rxChain.autoMatchOption'),
                            },
                            ...selectedTask.osEvents.map((evPath) => ({
                              value: evPath,
                              label: shortPathName(evPath),
                            })),
                          ]}
                          onValueChange={(next) => updateForm({ osEventPath: next })}
                        />
                      </div>
                    ) : null}
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="rx-chain-timing-source-select">
                        <span>{t('editor.comm.rxChain.timingSourceLabel')}</span>
                      </label>
                      <SelectField
                        id="rx-chain-timing-source-select"
                        name="rx-chain-timing-source-select"
                        value={form.timingSourcePath}
                        options={[
                          {
                            value: RX_CHAIN_AUTO_VALUE,
                            label: t('editor.comm.rxChain.autoMatchOption'),
                          },
                          ...(assembly?.timingSources ?? []).map((src) => ({
                            value: src,
                            label: shortPathName(src),
                          })),
                        ]}
                        onValueChange={(next) => updateForm({ timingSourcePath: next })}
                      />
                    </div>
                  </>
                )}
              </div>

              {!validation.valid && !needsOsTaskButNoneAvailable ? (
                <p className="cell-hint-err" data-testid="rx-chain-form-invalid">
                  {t('editor.comm.rxChain.invalidFormReason')}
                </p>
              ) : null}
            </aside>

            {/* Right Column: Four-Section Classified Plan View */}
            <section
              className="rx-chain-preview-pane"
              aria-label={t('editor.comm.rxChain.tabPlan')}
              data-testid="rx-chain-preview-pane"
            >
              {previewError ? (
                <Banner
                  tone="error"
                  className="rx-chain-alert-banner"
                  data-testid="rx-chain-preview-error"
                >
                  <div className="rx-chain-alert-main">
                    <ShieldAlert size={iconSize.inline} aria-hidden="true" />
                    <span data-copy-role="diagnostic">{text(previewError.text)}</span>
                  </div>
                </Banner>
              ) : null}

              {!activePreview ? (
                <EmptyState
                  compact
                  title={
                    assemblyLoading
                      ? t('editor.comm.rxChain.loadingAssemblyStatus')
                      : previewing
                        ? t('editor.comm.rxChain.previewingStatus')
                        : !request
                          ? t('editor.comm.rxChain.invalidFormReason')
                          : t('editor.comm.rxChain.previewPendingStatus')
                  }
                />
              ) : (
                <div className="rx-chain-plan-sections">
                  {/* 1. Blockers & Generation Diagnostics */}
                  {hasBlockers ? (
                    <section
                      className="rx-chain-section is-blockers"
                      data-testid="rx-chain-blockers-section"
                    >
                      <header className="rx-chain-section-head">
                        <ShieldAlert size={iconSize.inline} aria-hidden="true" />
                        <h3>
                          {t('editor.comm.rxChain.sectionBlockers', {
                            count: blockers.length + generationDiagnostics.length || 1,
                          })}
                        </h3>
                        {hasTimingOrTaskBlocker ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="rx-chain-section-action"
                            icon={<ArrowRight size={iconSize.inline - 2} aria-hidden="true" />}
                            data-testid="rx-chain-blocker-open-os-scheduling"
                            onClick={handleOpenOsScheduling}
                          >
                            {t('editor.comm.rxChain.configureOsTasksAction')}
                          </Button>
                        ) : null}
                      </header>
                      <ul className="rx-chain-item-list">
                        {blockers.map((item, idx) => (
                          <li
                            key={`${item.code}-${item.objectPath}-${idx}`}
                            className="rx-chain-blocker-row"
                            data-testid="rx-chain-blocker-item"
                            data-blocker-code={item.code}
                          >
                            <div className="rx-chain-row-top">
                              <Badge tone="error" className="mono">
                                {item.code}
                              </Badge>
                              {item.objectPath ? (
                                <span className="mono rx-chain-path" title={item.objectPath}>
                                  {renderBreakablePath(item.objectPath)}
                                </span>
                              ) : null}
                            </div>
                            <p className="rx-chain-row-detail" data-copy-role="diagnostic">
                              {text(item.reason)}
                            </p>
                          </li>
                        ))}
                        {generationDiagnostics.map((diag, idx) => (
                          <li
                            key={`diag-${diag.code}-${idx}`}
                            className="rx-chain-blocker-row"
                            data-testid="rx-chain-gen-diag-item"
                            data-blocker-code={diag.code}
                          >
                            <div className="rx-chain-row-top">
                              <Badge tone="error" className="mono">
                                {diag.code}
                              </Badge>
                              {diag.object ? (
                                <span className="mono rx-chain-path" title={diag.object}>
                                  {renderBreakablePath(diag.object)}
                                </span>
                              ) : null}
                            </div>
                            <p className="rx-chain-row-detail" data-copy-role="diagnostic">
                              {text(diag.message)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}

                  {/* 2. Impacts Other Instances */}
                  {impacts.length > 0 ? (
                    <section
                      className="rx-chain-section is-impacts"
                      data-testid="rx-chain-impacts-section"
                    >
                      <header className="rx-chain-section-head">
                        <Users size={iconSize.inline} aria-hidden="true" />
                        <h3>
                          {t('editor.comm.rxChain.sectionImpacts', { count: impacts.length })}
                        </h3>
                      </header>
                      <ul className="rx-chain-item-list">
                        {impacts.map((imp, idx) => (
                          <li
                            key={`${imp.kind}-${imp.instancePath}-${idx}`}
                            className="rx-chain-impact-row"
                            data-testid="rx-chain-impact-item"
                            data-impact-kind={imp.kind}
                          >
                            <div className="rx-chain-row-top">
                              <Badge tone="warning">
                                {imp.kind === 'sharedSwcTypeInstance'
                                  ? t('editor.comm.rxChain.impactSharedSwcType')
                                  : t('editor.comm.rxChain.impactExistingReader')}
                              </Badge>
                              <strong className="mono" title={imp.instancePath}>
                                {shortPathName(imp.instancePath)}
                              </strong>
                              <span className="mono rx-chain-path" title={imp.instancePath}>
                                {renderBreakablePath(imp.instancePath)}
                              </span>
                            </div>
                            <p className="rx-chain-row-detail" data-copy-role="diagnostic">
                              {text(imp.reason)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}

                  {/* 3. Created Items */}
                  <section className="rx-chain-section" data-testid="rx-chain-created-section">
                    <header className="rx-chain-section-head">
                      <Plus size={iconSize.inline} aria-hidden="true" />
                      <h3>
                        {t('editor.comm.rxChain.sectionCreated', { count: createdItems.length })}
                      </h3>
                    </header>
                    {createdItems.length > 0 ? (
                      <ul className="rx-chain-item-list">
                        {createdItems.map((item, idx) => (
                          <li
                            key={`created-${item.kind}-${item.path}-${idx}`}
                            className="rx-chain-plan-row"
                            data-testid="rx-chain-created-item"
                            data-item-kind={item.kind}
                          >
                            <div className="rx-chain-row-top">
                              <Badge tone="info">
                                {t(RX_CHAIN_ITEM_KIND_LABEL_KEYS[item.kind])}
                              </Badge>
                              <span className="mono rx-chain-path" title={item.path}>
                                {renderBreakablePath(item.path)}
                              </span>
                              {item.file ? (
                                <span className="mono rx-chain-file" title={displayPath(item.file)}>
                                  {displayPath(item.file)}
                                </span>
                              ) : null}
                            </div>
                            {item.detail ? (
                              <p className="rx-chain-row-detail" data-copy-role="detail">
                                {text(item.detail)}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="rx-chain-empty-note">{t('editor.comm.rxChain.noneCreated')}</p>
                    )}
                  </section>

                  {/* 4. Reused Items */}
                  <section className="rx-chain-section" data-testid="rx-chain-reused-section">
                    <header className="rx-chain-section-head">
                      <Layers size={iconSize.inline} aria-hidden="true" />
                      <h3>
                        {t('editor.comm.rxChain.sectionReused', { count: reusedItems.length })}
                      </h3>
                    </header>
                    {reusedItems.length > 0 ? (
                      <ul className="rx-chain-item-list">
                        {reusedItems.map((item, idx) => (
                          <li
                            key={`reused-${item.kind}-${item.path}-${idx}`}
                            className="rx-chain-plan-row is-reused"
                            data-testid="rx-chain-reused-item"
                            data-item-kind={item.kind}
                          >
                            <div className="rx-chain-row-top">
                              <Badge tone="neutral">
                                {t(RX_CHAIN_ITEM_KIND_LABEL_KEYS[item.kind])}
                              </Badge>
                              <span className="mono rx-chain-path" title={item.path}>
                                {renderBreakablePath(item.path)}
                              </span>
                              {item.file ? (
                                <span className="mono rx-chain-file" title={displayPath(item.file)}>
                                  {displayPath(item.file)}
                                </span>
                              ) : null}
                            </div>
                            {item.detail ? (
                              <p className="rx-chain-row-detail" data-copy-role="detail">
                                {text(item.detail)}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="rx-chain-empty-note">{t('editor.comm.rxChain.noneReused')}</p>
                    )}
                  </section>
                </div>
              )}
            </section>
          </div>
        ) : (
          <section
            id={diffPanelId}
            role="tabpanel"
            aria-labelledby={diffTabId}
            className="rx-chain-diff-panel"
            data-testid="rx-chain-panel-diff"
          >
            {diffFiles.length > 0 ? (
              <GitDiffViewer
                files={diffFiles}
                selectedPath={resolvedDiffPath}
                onSelectPath={setSelectedDiffPath}
              />
            ) : (
              <EmptyState compact title={t('editor.comm.rxChain.noDiffFiles')} />
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}
