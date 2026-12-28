import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileDiff } from 'lucide-react';
import { message, useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { DiagnosticChange, DiagnosticDefaults, DiagnosticPreview } from '../../ipc/types';
import { Button, Dialog, Section, iconSize } from '../../shared/ui';
import { errorText, type Notice } from '../../shared/ui/forms';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import type { DiagnosticsModel } from './model';
import {
  buildDemEventRequest,
  buildDidRequest,
  buildNvmBlockRequest,
  buildRoutineRequest,
  buildSecurityRequest,
  initialDemDraft,
  initialDidDraft,
  initialNvmDraft,
  initialRoutineDraft,
  initialSecurityDraft,
  type DemEventFormDraft,
  type DiagnosticAuthoringKind,
  type DidFormDraft,
  type NvmBlockFormDraft,
  type RoutineFormDraft,
  type SecurityFormDraft,
  type ValidationFailure,
} from './DiagnosticsAuthoringHelpers';
import {
  DemCreateFields,
  DidCreateFields,
  NvmCreateFields,
  RoutineCreateFields,
  SecurityCreateFields,
} from './DiagnosticsCreateFields';

const TITLE_KEY_BY_KIND: Record<DiagnosticAuthoringKind, string> = {
  did: 'editor.diag.crud.createDidTitle',
  routine: 'editor.diag.crud.createRoutineTitle',
  security: 'editor.diag.crud.createSecurityTitle',
  dem: 'editor.diag.crud.createDemTitle',
  nvm: 'editor.diag.crud.createNvmTitle',
};

export function DiagnosticsCreateDialog({
  kind,
  controller: c,
  diag,
  onClose,
  onCreated,
}: {
  kind: DiagnosticAuthoringKind;
  controller: Workbench;
  diag: DiagnosticsModel;
  onClose: () => void;
  onCreated: (created: { kind: DiagnosticAuthoringKind; path: string }) => void;
}) {
  const { t, text } = useLocale();
  const [defaults, setDefaults] = useState<DiagnosticDefaults | null>(null);
  const [continueAdding, setContinueAdding] = useState(false);
  const [didDraft, setDidDraft] = useState<DidFormDraft>(() => initialDidDraft(diag, null));
  const [routineDraft, setRoutineDraft] = useState<RoutineFormDraft>(() =>
    initialRoutineDraft(diag),
  );
  const [securityDraft, setSecurityDraft] = useState<SecurityFormDraft>(() =>
    initialSecurityDraft(diag, null),
  );
  const [demDraft, setDemDraft] = useState<DemEventFormDraft>(() => initialDemDraft(diag));
  const [nvmDraft, setNvmDraft] = useState<NvmBlockFormDraft>(() => initialNvmDraft(diag, null));
  const [preview, setPreview] = useState<DiagnosticPreview | null>(null);
  const [diffPath, setDiffPath] = useState('');
  const [dialogNotice, setDialogNotice] = useState<Notice>(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const touchedIdRef = useRef(false);

  const bufferBytes = defaults?.bufferBytes ?? diag.bufferBytes ?? 64;
  const datasetSelectionBits =
    defaults?.datasetSelectionBits ?? (diag.nvm.available ? diag.nvm.datasetSelectionBits : 1);
  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;

  const loadDefaultsRef = useRef(c.loadDiagnosticDefaults);
  useLayoutEffect(() => {
    loadDefaultsRef.current = c.loadDiagnosticDefaults;
  }, [c.loadDiagnosticDefaults]);

  useEffect(() => {
    let active = true;
    void loadDefaultsRef.current().then((loaded) => {
      if (!active || !loaded) return;
      setDefaults(loaded);
      if (touchedIdRef.current) return;
      if (kind === 'did' && loaded.did !== null) {
        setDidDraft((prev) => ({
          ...prev,
          id: `0x${loaded.did!.toString(16).toUpperCase().padStart(4, '0')}`,
        }));
      } else if (kind === 'security' && loaded.securityLevel !== null) {
        setSecurityDraft((prev) => ({ ...prev, level: String(loaded.securityLevel) }));
      } else if (kind === 'nvm' && loaded.blockId !== null) {
        setNvmDraft((prev) => ({ ...prev, blockId: String(loaded.blockId) }));
      }
    });
    return () => {
      active = false;
    };
  }, [kind]);

  const clearPreviewOnEdit = () => {
    if (preview) {
      setPreview(null);
      setDiffPath('');
    }
    if (dialogNotice?.tone === 'error') {
      setDialogNotice(null);
    }
  };

  const buildCurrentRequest = ():
    | { request: DiagnosticChange; label: string; numericId: number }
    | { error: ValidationFailure } => {
    if (kind === 'did') {
      const built = buildDidRequest(didDraft, diag, bufferBytes);
      if ('error' in built) return built;
      return { request: built.request, label: didDraft.name.trim(), numericId: built.parsedId };
    }
    if (kind === 'routine') {
      const built = buildRoutineRequest(routineDraft, diag, bufferBytes);
      if ('error' in built) return built;
      return {
        request: built.request,
        label: routineDraft.name.trim(),
        numericId: built.parsedId,
      };
    }
    if (kind === 'security') {
      const built = buildSecurityRequest(securityDraft, diag, bufferBytes);
      if ('error' in built) return built;
      return {
        request: built.request,
        label: securityDraft.name.trim(),
        numericId: built.parsedLevel,
      };
    }
    if (kind === 'dem') {
      const built = buildDemEventRequest(demDraft, diag);
      if ('error' in built) return built;
      return { request: built.request, label: demDraft.name.trim(), numericId: built.parsedDtc };
    }
    const built = buildNvmBlockRequest(nvmDraft, diag, datasetSelectionBits);
    if ('error' in built) return built;
    return { request: built.request, label: nvmDraft.name.trim(), numericId: built.parsedBlockId };
  };

  const handlePreview = async () => {
    if (hasDraftChanges) {
      setDialogNotice({ tone: 'warning', text: message('shell.reason.draft') });
      return;
    }
    const built = buildCurrentRequest();
    if ('error' in built) {
      setDialogNotice({ tone: 'error', text: message(built.error.key, built.error.params) });
      return;
    }
    setPreviewing(true);
    setDialogNotice(null);
    try {
      const result = await c.previewDiagnosticChange(built.request);
      const firstChanged =
        result.files.find((file) => file.changed)?.path ?? result.files[0]?.path ?? '';
      setPreview(result);
      setDiffPath(firstChanged);
    } catch (error) {
      setPreview(null);
      setDialogNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setPreviewing(false);
    }
  };

  const handleSubmit = async () => {
    if (hasDraftChanges) {
      setDialogNotice({ tone: 'warning', text: message('shell.reason.draft') });
      return;
    }
    const built = buildCurrentRequest();
    if ('error' in built) {
      setDialogNotice({ tone: 'error', text: message(built.error.key, built.error.params) });
      return;
    }
    setSubmitting(true);
    setDialogNotice(null);
    try {
      const outcome = await c.applyDiagnosticChange(built.request, {
        revision: preview?.revision ?? null,
        label: built.label,
      });
      if (!outcome) return;
      onCreated({ kind, path: outcome.result.path });
      if (continueAdding) {
        touchedIdRef.current = false;
        setPreview(null);
        setDiffPath('');
        const freshDefaults = await c.loadDiagnosticDefaults();
        if (freshDefaults) setDefaults(freshDefaults);
        if (kind === 'did') {
          setDidDraft(initialDidDraft(diag, freshDefaults ?? defaults, built.numericId));
        } else if (kind === 'routine') {
          setRoutineDraft(initialRoutineDraft(diag, built.numericId));
        } else if (kind === 'security') {
          setSecurityDraft(initialSecurityDraft(diag, freshDefaults ?? defaults, built.numericId));
        } else if (kind === 'dem') {
          setDemDraft(initialDemDraft(diag, built.numericId));
        } else {
          setNvmDraft(initialNvmDraft(diag, freshDefaults ?? defaults, built.numericId));
        }
        setDialogNotice({
          tone: 'success',
          text: message('editor.diag.crud.createdContinueBanner', { name: built.label }),
        });
      } else {
        onClose();
      }
    } catch (error) {
      setDialogNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const disabled = submitting || previewing || Boolean(c.busy);
  const busyReason = submitting
    ? t('activity.applyDiagnosticChange')
    : previewing
      ? t('activity.previewDiagnosticChange')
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
    dialogNotice ??
    (hasDraftChanges ? { tone: 'warning', text: message('shell.reason.draft') } : null);

  return (
    <Dialog
      size={isDiffOpen ? 'preview' : 'form'}
      className={`diag-create-dialog${isDiffOpen ? ' is-diff-open' : ''}`}
      title={t(TITLE_KEY_BY_KIND[kind])}
      notice={effectiveNotice}
      busy={
        submitting
          ? message('activity.applyDiagnosticChange')
          : previewing
            ? message('activity.previewDiagnosticChange')
            : c.busy
      }
      onCancelBusy={c.cancelOperation}
      onClose={onClose}
      footer={
        <>
          <label className="diag-continue-check">
            <input
              type="checkbox"
              checked={continueAdding}
              disabled={disabled}
              data-testid="diag-create-continue-checkbox"
              onChange={(e) => setContinueAdding(e.target.checked)}
            />
            <span>{t('editor.diag.crud.continueAdding')}</span>
          </label>
          <Button
            variant="secondary"
            disabled={disabled}
            disabledReason={disabled ? busyReason : undefined}
            data-testid="diag-create-cancel-btn"
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="secondary"
            icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
            disabled={disabled || hasDraftChanges}
            disabledReason={disabled || hasDraftChanges ? actionDisabledReason : undefined}
            data-testid="diag-create-preview-btn"
            onClick={() => {
              if (isDiffOpen) {
                setPreview(null);
                setDiffPath('');
              } else {
                void handlePreview();
              }
            }}
          >
            {isDiffOpen ? t('editor.diag.crud.hideDiff') : t('editor.diag.crud.previewDiff')}
          </Button>
          <Button
            variant="primary"
            disabled={disabled || hasDraftChanges}
            disabledReason={disabled || hasDraftChanges ? actionDisabledReason : undefined}
            data-testid="diag-create-submit-btn"
            onClick={() => void handleSubmit()}
          >
            {isDiffOpen ? t('action.confirmCreate') : t('editor.diag.crud.createNow')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid={`diag-create-form-${kind}`}>
        {kind === 'did' ? (
          <DidCreateFields
            draft={didDraft}
            onChange={(next) => {
              if (next.id !== didDraft.id) touchedIdRef.current = true;
              setDidDraft(next);
              clearPreviewOnEdit();
            }}
            diag={diag}
            bufferBytes={bufferBytes}
            disabled={disabled}
          />
        ) : kind === 'routine' ? (
          <RoutineCreateFields
            draft={routineDraft}
            onChange={(next) => {
              if (next.id !== routineDraft.id) touchedIdRef.current = true;
              setRoutineDraft(next);
              clearPreviewOnEdit();
            }}
            diag={diag}
            bufferBytes={bufferBytes}
            disabled={disabled}
          />
        ) : kind === 'security' ? (
          <SecurityCreateFields
            draft={securityDraft}
            onChange={(next) => {
              if (next.level !== securityDraft.level) touchedIdRef.current = true;
              setSecurityDraft(next);
              clearPreviewOnEdit();
            }}
            bufferBytes={bufferBytes}
            disabled={disabled}
          />
        ) : kind === 'dem' ? (
          <DemCreateFields
            draft={demDraft}
            onChange={(next) => {
              setDemDraft(next);
              clearPreviewOnEdit();
            }}
            diag={diag}
            suggestedEventId={defaults?.eventId ?? diag.dem.events.length + 1}
            disabled={disabled}
          />
        ) : (
          <NvmCreateFields
            draft={nvmDraft}
            onChange={(next) => {
              if (next.blockId !== nvmDraft.blockId) touchedIdRef.current = true;
              setNvmDraft(next);
              clearPreviewOnEdit();
            }}
            datasetSelectionBits={datasetSelectionBits}
            disabled={disabled}
          />
        )}

        {preview ? (
          <Section className="diag-diff-section" data-testid="diag-create-diff-preview">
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
          </Section>
        ) : null}
      </div>
    </Dialog>
  );
}
