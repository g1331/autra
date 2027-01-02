import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CircleCheck, RefreshCw, ShieldAlert } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { AssemblyChange, AssemblyPreview, SwcInstance } from '../../ipc/types';
import { Banner, Button, Card, Dialog, Section, iconSize } from '../../shared/ui';
import { errorText, type Notice } from '../../shared/ui/forms';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import { shortPathName, type AssemblyViewModel } from './model/assembly';
import { isRxChainStaleError } from './rxSignalChainHelpers';

export function CompleteInstanceMappingDialog({
  controller: c,
  instance,
  model,
  onClose,
  onApplied,
}: {
  controller: Workbench;
  instance: SwcInstance;
  model: AssemblyViewModel;
  onClose: () => void;
  onApplied: (instancePath: string) => void;
}) {
  const { t, text } = useLocale();
  const [previewSeq, setPreviewSeq] = useState(1);
  const [previewState, setPreviewState] = useState<{
    seq: number;
    preview: AssemblyPreview | null;
    capturedRevision: string;
    error: Notice;
  } | null>(null);
  const [diffPath, setDiffPath] = useState('');
  const [submitNotice, setSubmitNotice] = useState<Notice>(null);
  const [applyMarkedStale, setApplyMarkedStale] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const mountedRef = useRef(true);
  const modelRevisionRef = useRef(model.revision);
  useEffect(() => {
    modelRevisionRef.current = model.revision;
  }, [model.revision]);

  const request: AssemblyChange = useMemo(
    () => ({
      completeInstanceMapping: {
        instancePath: instance.path,
      },
    }),
    [instance.path],
  );

  const loadMappingPreview = useEffectEvent(
    (seq: number, req: AssemblyChange, isActive: () => boolean) => {
      const startRev = modelRevisionRef.current;
      void c
        .previewAssemblyChange(req)
        .then((next) => {
          if (!isActive() || !mountedRef.current) return;
          setPreviewState({ seq, preview: next, capturedRevision: startRev, error: null });
          setDiffPath(next.files[0]?.path ?? '');
        })
        .catch((error) => {
          if (!isActive() || !mountedRef.current) return;
          setPreviewState({
            seq,
            preview: null,
            capturedRevision: startRev,
            error: { tone: 'error', text: errorText(error) },
          });
        });
    },
  );

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    loadMappingPreview(previewSeq, request, () => active);
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [previewSeq, request]);

  const loading = previewState?.seq !== previewSeq;
  const preview = previewState?.seq === previewSeq ? previewState.preview : null;
  const previewError = previewState?.seq === previewSeq ? previewState.error : null;
  const notice = submitNotice ?? previewError;
  const workspaceChanged = Boolean(
    previewState &&
    previewState.seq === previewSeq &&
    previewState.preview &&
    previewState.capturedRevision &&
    model.revision &&
    model.revision !== previewState.capturedRevision,
  );
  const isStale = applyMarkedStale || workspaceChanged;
  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const editCapabilityReason = c.actionReason?.('edit');
  const blockers = preview?.blockers ?? [];
  const hasFiles = Boolean(preview && preview.files.length > 0);
  const isAlreadyComplete = Boolean(preview && blockers.length === 0 && preview.files.length === 0);
  const newlyOwnedEvents = useMemo(
    () =>
      preview
        ? preview.after.filter((ev) => ev.instance === instance.path && ev.owner !== null)
        : [],
    [preview, instance.path],
  );

  const triggerRepreview = () => {
    setSubmitNotice(null);
    setApplyMarkedStale(false);
    setPreviewSeq((n) => n + 1);
  };

  const applyDisabledReason = submitting
    ? t('activity.applyAssemblyChange')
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
                : model.readOnlyReason
                  ? text(model.readOnlyReason)
                  : loading
                    ? t('editor.sched.assembly.previewing')
                    : hasDraftChanges
                      ? t('editor.sched.events.writeBlockedDrafts')
                      : isStale
                        ? t('editor.sched.assembly.completeMappingStaleTitle')
                        : !preview
                          ? t('editor.sched.assembly.previewing')
                          : blockers.length > 0
                            ? t('editor.sched.assembly.completeMappingBlockedTitle', {
                                count: blockers.length,
                              })
                            : isAlreadyComplete
                              ? t('editor.sched.assembly.completeMappingNoopReason')
                              : undefined;

  const canApply = Boolean(preview && hasFiles && !applyDisabledReason);

  const handleConfirm = async () => {
    if (!canApply || !preview) return;
    setSubmitting(true);
    setSubmitNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(request, {
        revision: preview.revision,
        label: shortPathName(instance.path),
      });
      if (outcome && mountedRef.current) onApplied(outcome.result.path);
    } catch (error) {
      if (!mountedRef.current) return;
      if (isRxChainStaleError(error)) {
        setApplyMarkedStale(true);
        setSubmitNotice({ tone: 'warning', text: errorText(error) });
      } else {
        setSubmitNotice({ tone: 'error', text: errorText(error) });
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  return (
    <Dialog
      title={t('editor.sched.assembly.completeMappingTitle')}
      className={`diag-create-dialog${hasFiles ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={isStale ? null : notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyAssemblyChange') : undefined}
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          {isStale || (!loading && !preview) ? (
            <Button
              variant="secondary"
              icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
              disabled={loading || submitting || hasDraftChanges}
              disabledReason={
                hasDraftChanges ? t('editor.sched.events.writeBlockedDrafts') : undefined
              }
              data-testid="complete-mapping-repreview-btn"
              onClick={triggerRepreview}
            >
              {t('editor.comm.rxChain.repreviewAction')}
            </Button>
          ) : null}
          <Button
            variant="primary"
            disabled={!canApply}
            disabledReason={!canApply ? applyDisabledReason : undefined}
            onClick={() => void handleConfirm()}
            data-testid="complete-mapping-apply-btn"
          >
            {t('editor.sched.assembly.confirmCompleteMapping')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="complete-mapping-dialog">
        <Card className="asm-summary-card">
          <span className="diag-field-hint">{t('editor.sched.assembly.currentPathLabel')}</span>
          <span className="mono asm-summary-title">{instance.path}</span>
        </Card>

        {isStale ? (
          <Banner
            tone="warning"
            className="asm-inline-banner is-warning"
            data-testid="complete-mapping-stale-banner"
          >
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {notice ? text(notice.text) : t('editor.sched.assembly.completeMappingStaleTitle')}
            </span>
          </Banner>
        ) : null}

        {loading ? (
          <p className="diag-delete-scanning">{t('editor.sched.assembly.previewing')}</p>
        ) : preview ? (
          <>
            {blockers.length > 0 ? (
              <Banner
                tone="error"
                className="diag-delete-blocked"
                data-testid="complete-mapping-blockers"
              >
                <div className="diag-delete-blocked-head">
                  <ShieldAlert size={15} aria-hidden="true" />
                  <strong>
                    {t('editor.sched.assembly.completeMappingBlockedTitle', {
                      count: blockers.length,
                    })}
                  </strong>
                </div>
                <ul className="diag-path-list is-blocked mono">
                  {blockers.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Banner>
            ) : isAlreadyComplete ? (
              <Banner
                tone="info"
                className="asm-inline-banner is-info"
                data-testid="complete-mapping-noop"
              >
                <CircleCheck size={14} aria-hidden="true" />
                <span>{t('editor.sched.assembly.completeMappingAlreadyComplete')}</span>
              </Banner>
            ) : (
              <>
                {preview.affected.length > 0 ? (
                  <div className="diag-delete-ready">
                    <p className="diag-delete-desc">
                      {t('editor.sched.assembly.completeMappingAffectedScope', {
                        count: preview.affected.length,
                      })}
                    </p>
                    <ul className="diag-path-list mono">
                      {preview.affected.map((itemPath) => (
                        <li key={itemPath}>{itemPath}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {newlyOwnedEvents.length > 0 ? (
                  <Banner tone="info" className="asm-inline-banner is-info">
                    <CircleCheck size={14} aria-hidden="true" />
                    <span>
                      {t('editor.sched.assembly.completeMappingEventsReady', {
                        count: newlyOwnedEvents.length,
                      })}
                    </span>
                  </Banner>
                ) : null}

                {preview.generationDiagnostics.length > 0 ? (
                  <Banner tone="warning" className="asm-inline-banner is-warning">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>
                      {preview.generationDiagnostics
                        .map((d) => `${d.code}: ${text(d.message)}`)
                        .join(' · ')}
                    </span>
                  </Banner>
                ) : null}

                <Section className="diag-diff-section">
                  <div className="diag-diff-head">
                    <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                    <span className="mono">{preview.path}</span>
                  </div>
                  <GitDiffViewer
                    files={preview.files}
                    selectedPath={diffPath || preview.files[0].path}
                    onSelectPath={setDiffPath}
                  />
                </Section>
              </>
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
