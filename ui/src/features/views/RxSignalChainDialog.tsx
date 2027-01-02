import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileDiff, ListChecks, RefreshCw, ShieldAlert } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { RxSignalChainPreview, RxSignalChainRequest } from '../../ipc/types';
import { Badge, Banner, Button, Dialog, EmptyState, iconSize } from '../../shared/ui';
import { errorText, type Notice } from '../../shared/ui/forms';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import { sanitizeShortName, shortPathName } from './model/assembly';
import type { CommChannelInfo, CommFrameView, CommSignalView } from './model';
import { RxSignalChainConfigPane } from './RxSignalChainConfigPane';
import { RxSignalChainPlanPane } from './RxSignalChainPlanPane';
import {
  buildInitialRxChainForm,
  buildRxSignalChainRequest,
  isAssemblyProjectionFresh,
  isRxChainStaleError,
  listArPackagePaths,
  listInstanceOptionsWithDisambiguation,
  listInstanceRPorts,
  listInstanceRunnableOptions,
  listRootCompositions,
  listWritableArxmlFiles,
  RX_CHAIN_AUTO_VALUE,
  sortedTasksForRxChain,
  suggestUniquePortNameForInstance,
  suggestUniqueRunnableNameForInstance,
  TARGET_LOCATION_BLOCKER_CODES,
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
  onApplied: (outcome: {
    instancePath: string;
    composition?: string;
    workspaceEpoch: string | null;
    inputFingerprint: string | null;
  }) => void;
}) {
  const { t, text } = useLocale();
  const tabsBaseId = useId();
  const assembly = c.assemblyProjection;
  const assemblyError = c.assemblyProjectionStatus === 'error' ? c.assemblyProjectionError : null;
  const assemblyFresh = isAssemblyProjectionFresh(
    assembly,
    c.assemblyProjectionStatus,
    c.projection?.inputFingerprint,
    c.assemblyProjectionFingerprint,
  );
  const activeAssembly = assemblyFresh ? assembly : null;
  const assemblyWaiting = !assemblyFresh && !assemblyError;

  const [form, setForm] = useState<RxChainFormState>(() =>
    buildInitialRxChainForm(signal.name, activeAssembly),
  );
  const [formTouched, setFormTouched] = useState(false);
  const [touchedFields, setTouchedFields] = useState<ReadonlySet<keyof RxChainFormState>>(
    () => new Set(),
  );
  const [hydratedFromAssembly, setHydratedFromAssembly] = useState(() => assemblyFresh);
  const [targetLocationOpen, setTargetLocationOpen] = useState(false);
  const [lastAutoExpandedBlockerKey, setLastAutoExpandedBlockerKey] = useState('');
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

  // Hydrate once when a fresh matching assembly projection first becomes available.
  // Never run against stale-fingerprint snapshots; if the user already edited text fields,
  // preserve their edits and non-destructively fill empty structural selectors only.
  if (activeAssembly && !hydratedFromAssembly) {
    setHydratedFromAssembly(true);
    const freshDefaults = buildInitialRxChainForm(signal.name, activeAssembly);
    if (!formTouched) {
      setForm(freshDefaults);
    } else {
      setForm((prev) => {
        const nextReuseInstancePath = prev.reuseInstancePath || freshDefaults.reuseInstancePath;
        const nextRPorts = listInstanceRPorts(activeAssembly, nextReuseInstancePath);
        const nextRunnables = listInstanceRunnableOptions(activeAssembly, nextReuseInstancePath);
        const nextReusePortPath = prev.reusePortPath || nextRPorts[0]?.endpoint.port || '';
        const nextReuseRunnablePath =
          prev.reuseRunnablePath || nextRunnables[0]?.runnablePath || '';
        const nextReuseRunnableMode =
          prev.reuseRunnableMode === 'reuseRunnable' && !nextReuseRunnablePath
            ? 'createRunnable'
            : prev.reuseRunnableMode;
        return {
          ...prev,
          composition: prev.composition || freshDefaults.composition,
          taskPath: prev.taskPath || freshDefaults.taskPath,
          createPeriodSeconds: touchedFields.has('createPeriodSeconds')
            ? prev.createPeriodSeconds
            : freshDefaults.createPeriodSeconds,
          reuseNewPeriodSeconds: touchedFields.has('reuseNewPeriodSeconds')
            ? prev.reuseNewPeriodSeconds
            : freshDefaults.reuseNewPeriodSeconds,
          reuseInstancePath: nextReuseInstancePath,
          reusePortPath: nextReusePortPath,
          reuseRunnablePath: nextReuseRunnablePath,
          reuseRunnableMode: nextReuseRunnableMode,
        };
      });
    }
  }

  const rootCompositions = useMemo(() => listRootCompositions(activeAssembly), [activeAssembly]);
  const tasks = useMemo(() => sortedTasksForRxChain(activeAssembly), [activeAssembly]);
  const instanceOptions = useMemo(
    () => listInstanceOptionsWithDisambiguation(activeAssembly),
    [activeAssembly],
  );
  const reuseRPorts = useMemo(
    () => listInstanceRPorts(activeAssembly, form.reuseInstancePath),
    [activeAssembly, form.reuseInstancePath],
  );
  const reuseRunnables = useMemo(
    () => listInstanceRunnableOptions(activeAssembly, form.reuseInstancePath),
    [activeAssembly, form.reuseInstancePath],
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

  const markFieldsTouched = (keys: Array<keyof RxChainFormState>) => {
    setFormTouched(true);
    setTouchedFields((prev) => {
      let changed = false;
      for (const k of keys) {
        if (!prev.has(k)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set(prev);
      for (const k of keys) next.add(k);
      return next;
    });
  };

  const updateForm = (patch: Partial<RxChainFormState>) => {
    markFieldsTouched(Object.keys(patch) as Array<keyof RxChainFormState>);
    invalidatePreview();
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const handlePackagePathChange = (nextPackagePath: string) => {
    markFieldsTouched(['packagePath', 'targetFile']);
    invalidatePreview();
    const nextFiles = listWritableArxmlFiles(c.projection, nextPackagePath);
    setForm((prev) => ({
      ...prev,
      packagePath: nextPackagePath,
      targetFile:
        prev.targetFile !== RX_CHAIN_AUTO_VALUE && nextFiles.includes(prev.targetFile)
          ? prev.targetFile
          : RX_CHAIN_AUTO_VALUE,
    }));
  };

  const handleModeSwitch = (nextMode: RxChainMode) => {
    if (nextMode === form.mode) return;
    markFieldsTouched(['mode']);
    invalidatePreview();
    setForm((prev) => {
      if (nextMode === 'createSwc') {
        return { ...prev, mode: 'createSwc', taskMode: 'reuseTask' };
      }
      const nextInstPath = prev.reuseInstancePath || instanceOptions[0]?.instance.path || '';
      const nextPorts = listInstanceRPorts(activeAssembly, nextInstPath);
      const nextRunnables = listInstanceRunnableOptions(activeAssembly, nextInstPath);
      const firstRunnable = nextRunnables[0] ?? null;
      const nextInst = activeAssembly?.instances.find((item) => item.path === nextInstPath) ?? null;
      const typeShort = nextInst ? shortPathName(nextInst.typePath) : 'Swc';
      const nextRunnableName = suggestUniqueRunnableNameForInstance(
        signal.name,
        activeAssembly,
        nextInstPath,
      );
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
        reuseNewPortName: suggestUniquePortNameForInstance(
          signal.name,
          activeAssembly,
          nextInstPath,
        ),
        reuseRunnableMode: nextRunnableMode,
        reuseRunnablePath: firstRunnable?.runnablePath ?? '',
        reuseNewRunnableName: nextRunnableName,
        reuseNewSymbol: sanitizeShortName(`${typeShort}_${nextRunnableName}`, 'Swc_ReadRx'),
        taskMode: nextTaskMode,
      };
    });
  };

  const handleReuseInstanceChange = (nextInstancePath: string) => {
    markFieldsTouched(['reuseInstancePath']);
    invalidatePreview();
    const nextPorts = listInstanceRPorts(activeAssembly, nextInstancePath);
    const nextRunnables = listInstanceRunnableOptions(activeAssembly, nextInstancePath);
    const firstRunnable = nextRunnables[0] ?? null;
    const nextInst =
      activeAssembly?.instances.find((item) => item.path === nextInstancePath) ?? null;
    const typeShort = nextInst ? shortPathName(nextInst.typePath) : 'Swc';
    const nextRunnableName = suggestUniqueRunnableNameForInstance(
      signal.name,
      activeAssembly,
      nextInstancePath,
    );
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
      reuseNewPortName: suggestUniquePortNameForInstance(
        signal.name,
        activeAssembly,
        nextInstancePath,
      ),
      reuseRunnableMode: nextRunnableMode,
      reuseRunnablePath: firstRunnable?.runnablePath ?? '',
      reuseNewRunnableName: nextRunnableName,
      reuseNewSymbol: sanitizeShortName(`${typeShort}_${nextRunnableName}`, 'Swc_ReadRx'),
      taskMode: nextTaskMode,
    }));
  };

  const handleReuseRunnableChange = (nextRunnablePath: string) => {
    markFieldsTouched(['reuseRunnablePath']);
    invalidatePreview();
    const target = reuseRunnables.find((item) => item.runnablePath === nextRunnablePath) ?? null;
    setForm((prev) => ({
      ...prev,
      reuseRunnablePath: nextRunnablePath,
      taskMode: target?.state === 'bound' ? 'keepExisting' : 'reuseTask',
    }));
  };

  const handleTaskPathChange = (nextTaskPath: string) => {
    markFieldsTouched(['taskPath', 'osEventPath']);
    invalidatePreview();
    setForm((prev) => ({
      ...prev,
      taskPath: nextTaskPath,
      osEventPath: RX_CHAIN_AUTO_VALUE,
    }));
  };

  const assemblyRevRef = useRef<string | null>(activeAssembly?.revision ?? null);
  const inputFpRef = useRef<string | null>(c.projection?.inputFingerprint ?? null);
  const capFpRef = useRef<string | null>(c.capabilities?.fingerprint ?? null);
  const epochRef = useRef<string | null>(c.projection?.workspaceEpoch ?? null);
  useEffect(() => {
    assemblyRevRef.current = activeAssembly?.revision ?? null;
    inputFpRef.current = c.projection?.inputFingerprint ?? null;
    capFpRef.current = c.capabilities?.fingerprint ?? null;
    epochRef.current = c.projection?.workspaceEpoch ?? null;
  }, [
    activeAssembly?.revision,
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

  // Automatic debounced preview only when the request is valid and a fresh assembly snapshot is loaded.
  const hasAutoPreviewedRef = useRef(false);
  useEffect(() => {
    if (!request || !requestKey || !assemblyFresh) return;
    if (previewSnapshot && previewSnapshot.requestKey === requestKey) return;
    const delayMs = hasAutoPreviewedRef.current ? 120 : 0;
    const timer = window.setTimeout(() => {
      hasAutoPreviewedRef.current = true;
      void runPreview(request, requestKey);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [request, requestKey, assemblyFresh, previewSnapshot, runPreview]);

  const activePreview =
    previewSnapshot && previewSnapshot.requestKey === requestKey ? previewSnapshot.preview : null;

  const workspaceChangedSincePreview = Boolean(
    previewSnapshot &&
    ((previewSnapshot.assemblyRevision &&
      activeAssembly?.revision &&
      activeAssembly.revision !== previewSnapshot.assemblyRevision) ||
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
  const targetLocationBlockers = blockers.filter((item) =>
    TARGET_LOCATION_BLOCKER_CODES.has(item.code),
  );
  const hasTargetLocationBlocker = targetLocationBlockers.length > 0;
  const targetLocationBlockerKey = hasTargetLocationBlocker
    ? `${previewSnapshot?.requestKey ?? ''}:${targetLocationBlockers.map((b) => `${b.code}:${b.objectPath}`).join('|')}`
    : '';

  if (targetLocationBlockerKey && lastAutoExpandedBlockerKey !== targetLocationBlockerKey) {
    setLastAutoExpandedBlockerKey(targetLocationBlockerKey);
    setTargetLocationOpen(true);
  }

  const packageOptions = useMemo(() => {
    const list = listArPackagePaths(c.projection);
    const seen = new Set(list);
    for (const b of targetLocationBlockers) {
      if (b.objectPath.startsWith('/') && !seen.has(b.objectPath)) {
        seen.add(b.objectPath);
        list.push(b.objectPath);
      }
    }
    if (
      form.packagePath &&
      form.packagePath !== RX_CHAIN_AUTO_VALUE &&
      !seen.has(form.packagePath)
    ) {
      list.push(form.packagePath);
    }
    return list.sort((a, b) => a.localeCompare(b));
  }, [c.projection, targetLocationBlockers, form.packagePath]);

  const fileOptions = useMemo(() => {
    const list = listWritableArxmlFiles(c.projection, form.packagePath);
    if (
      form.targetFile &&
      form.targetFile !== RX_CHAIN_AUTO_VALUE &&
      !list.includes(form.targetFile)
    ) {
      return [...list, form.targetFile].sort((a, b) => a.localeCompare(b));
    }
    return list;
  }, [c.projection, form.packagePath, form.targetFile]);

  const needsOsTaskButNoneAvailable =
    assemblyFresh &&
    !assemblyError &&
    tasks.length === 0 &&
    !(canKeepExistingTask && form.taskMode === 'keepExisting');

  const handleOpenOsScheduling = () => {
    onClose();
    if (typeof c.focusScheduling === 'function') {
      c.focusScheduling({ tab: 'tasks' });
    } else {
      c.openDocument({ kind: 'scheduling' });
    }
  };

  const editCapabilityReason = c.actionReason?.('edit');
  const assemblyReadOnlyReason = activeAssembly?.readOnlyReason ?? assembly?.readOnlyReason ?? null;

  const applyDisabledReason = submitting
    ? t('activity.applyRxSignalChain')
    : !c.native
      ? t('controller.error.desktopRequired')
      : !c.workspace
        ? t('shell.reason.noProject')
        : c.updateInstalling
          ? t('shell.busy', { operation: t('activity.installUpdate') })
          : c.busy
            ? t('shell.busy', { operation: text(c.busy) })
            : c.disabled
              ? t('editor.sched.events.writeBlockedBackend')
              : editCapabilityReason
                ? text(editCapabilityReason)
                : assemblyReadOnlyReason
                  ? text(assemblyReadOnlyReason)
                  : hasDraftChanges
                    ? t('editor.sched.events.writeBlockedDrafts')
                    : assemblyWaiting
                      ? t('editor.comm.rxChain.loadingAssemblyStatus')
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
    if (!request || !requestKey || !assemblyFresh) return;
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
            : activeAssembly?.instances.find((i) => i.path === outcome.result.path)?.composition;
        onApplied({
          instancePath: outcome.result.path,
          composition,
          workspaceEpoch:
            outcome.projection?.workspaceEpoch ?? c.projection?.workspaceEpoch ?? null,
          inputFingerprint:
            outcome.projection?.inputFingerprint ?? c.projection?.inputFingerprint ?? null,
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
    : assemblyWaiting
      ? t('editor.comm.rxChain.loadingAssemblyStatus')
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
              disabled={!request || !assemblyFresh || previewing || submitting || hasDraftChanges}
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
                disabled={!request || !assemblyFresh || previewing || submitting}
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
                {assemblyWaiting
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
              disabled={!request || !assemblyFresh || previewing || submitting}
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
            <RxSignalChainConfigPane
              form={form}
              validation={validation}
              assembly={activeAssembly}
              assemblyFresh={assemblyFresh}
              assemblyError={assemblyError}
              rootCompositions={rootCompositions}
              packageOptions={packageOptions}
              fileOptions={fileOptions}
              targetLocationOpen={targetLocationOpen}
              hasTargetLocationBlocker={hasTargetLocationBlocker}
              onTargetLocationOpenChange={setTargetLocationOpen}
              tasks={tasks}
              selectedTask={selectedTask}
              instanceOptions={instanceOptions}
              reuseRPorts={reuseRPorts}
              reuseRunnables={reuseRunnables}
              selectedReuseRunnable={selectedReuseRunnable}
              canKeepExistingTask={canKeepExistingTask}
              needsOsTaskButNoneAvailable={needsOsTaskButNoneAvailable}
              onModeSwitch={handleModeSwitch}
              onUpdateForm={updateForm}
              onPackagePathChange={handlePackagePathChange}
              onReuseInstanceChange={handleReuseInstanceChange}
              onReuseRunnableChange={handleReuseRunnableChange}
              onTaskPathChange={handleTaskPathChange}
              onOpenOsScheduling={handleOpenOsScheduling}
            />
            <RxSignalChainPlanPane
              activePreview={activePreview}
              previewError={previewError}
              assemblyWaiting={assemblyWaiting}
              previewing={previewing}
              hasValidRequest={Boolean(request)}
              hasBlockers={hasBlockers}
              hasTimingOrTaskBlocker={hasTimingOrTaskBlocker}
              onOpenOsScheduling={handleOpenOsScheduling}
            />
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
