import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, FileDiff, Trash2 } from 'lucide-react';
import { message, useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { DiagnosticPreview } from '../../ipc/types';
import { Dialog } from '../../shared/ui/Dialog';
import { errorText, type Notice } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import type { DiagnosticDeleteTarget } from './DiagnosticsAuthoringHelpers';

export function DiagnosticsDeleteDialog({
  target,
  controller: c,
  onClose,
}: {
  target: DiagnosticDeleteTarget;
  controller: Workbench;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [preview, setPreview] = useState<DiagnosticPreview | null>(null);
  const [scanning, setScanning] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [dialogNotice, setDialogNotice] = useState<Notice>(null);

  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;

  const previewRef = useRef(c.previewDiagnosticChange);
  useLayoutEffect(() => {
    previewRef.current = c.previewDiagnosticChange;
  }, [c.previewDiagnosticChange]);

  useEffect(() => {
    let active = true;
    void previewRef
      .current({ delete: target.path })
      .then((result) => {
        if (!active) return;
        setPreview(result);
        const firstChanged =
          result.files.find((f) => f.changed)?.path ?? result.files[0]?.path ?? '';
        setDiffPath(firstChanged);
      })
      .catch((error) => {
        if (!active) return;
        setDialogNotice({ tone: 'error', text: errorText(error) });
      })
      .finally(() => {
        if (active) setScanning(false);
      });
    return () => {
      active = false;
    };
  }, [target.path]);

  const blockers = preview?.references ?? [];
  const removedPaths = preview?.removed ?? [];
  const isBlocked = blockers.length > 0;
  const canConfirm = Boolean(
    !scanning && !deleting && !c.busy && !hasDraftChanges && preview && !isBlocked,
  );

  const handleConfirmDelete = async () => {
    if (!preview || isBlocked) return;
    if (hasDraftChanges) {
      setDialogNotice({ tone: 'warning', text: message('shell.reason.draft') });
      return;
    }
    setDeleting(true);
    setDialogNotice(null);
    try {
      const outcome = await c.applyDiagnosticChange(
        { delete: target.path },
        { revision: preview.revision, label: target.name },
      );
      if (outcome) onClose();
    } catch (error) {
      setDialogNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setDeleting(false);
    }
  };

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
      size={showDiff && preview && !isBlocked ? 'preview' : 'confirm'}
      className={`diag-delete-dialog${showDiff && preview && !isBlocked ? ' is-diff-open' : ''}`}
      alert={!showDiff}
      title={t('editor.diag.crud.deleteTitle', { name: target.name })}
      notice={effectiveNotice}
      busy={
        deleting
          ? message('activity.deleteDiagnosticItem')
          : scanning
            ? message('activity.previewDiagnosticChange')
            : c.busy
      }
      onCancelBusy={c.cancelOperation}
      onClose={onClose}
      footer={
        <>
          {preview && !isBlocked && preview.files.length > 0 ? (
            <button
              type="button"
              className="diag-delete-diff-toggle"
              disabled={deleting || scanning}
              data-testid="diag-delete-diff-btn"
              onClick={() => setShowDiff((prev) => !prev)}
            >
              <FileDiff size={iconSize.inline} aria-hidden="true" />
              {showDiff ? t('editor.diag.crud.hideDiff') : t('editor.diag.crud.previewDiff')}
            </button>
          ) : null}
          <button
            type="button"
            disabled={deleting}
            data-testid="diag-delete-cancel-btn"
            onClick={onClose}
          >
            {isBlocked || !preview ? t('action.close') : t('action.cancel')}
          </button>
          {!isBlocked && preview ? (
            <button
              type="button"
              className="danger-button"
              disabled={!canConfirm}
              data-testid="diag-delete-confirm-btn"
              onClick={() => void handleConfirmDelete()}
            >
              <Trash2 size={iconSize.inline} aria-hidden="true" />
              {t('editor.diag.crud.confirmDelete')}
            </button>
          ) : null}
        </>
      }
    >
      <div className="diag-delete-body" data-testid="diag-delete-dialog-body">
        <div className="diag-delete-target">
          <span className="role-tag mono">{target.badge}</span>
          <span className="diag-delete-target-name mono" title={target.path}>
            {target.name}
          </span>
        </div>

        {scanning ? (
          <p className="diag-delete-scanning" role="status">
            {t('editor.diag.crud.scanningRefs')}
          </p>
        ) : isBlocked ? (
          <div className="diag-delete-blocked" role="alert" data-testid="diag-delete-blocked">
            <div className="diag-delete-blocked-head">
              <AlertTriangle size={iconSize.control} aria-hidden="true" />
              <strong>
                {t('editor.diag.crud.deleteBlockedHeading', { count: blockers.length })}
              </strong>
            </div>
            <p className="diag-delete-desc">{t('editor.diag.crud.deleteBlockedDesc')}</p>
            <ul className="diag-path-list is-blocked">
              {blockers.map((refPath) => (
                <li key={refPath} className="mono" title={refPath}>
                  {refPath}
                </li>
              ))}
            </ul>
          </div>
        ) : preview ? (
          <div className="diag-delete-ready" data-testid="diag-delete-ready">
            <p className="diag-delete-desc">
              {t('editor.diag.crud.deleteReadyDesc', { count: removedPaths.length })}
            </p>
            {removedPaths.length > 0 ? (
              <ul className="diag-path-list">
                {removedPaths.map((path) => (
                  <li key={path} className="mono" title={path}>
                    {path}
                  </li>
                ))}
              </ul>
            ) : null}
            {showDiff && preview.files.length > 0 ? (
              <section className="diag-diff-section" data-testid="diag-delete-diff-preview">
                <GitDiffViewer
                  files={preview.files}
                  selectedPath={selectedDiffPath}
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
