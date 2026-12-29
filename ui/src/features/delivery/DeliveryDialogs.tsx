import { useState } from 'react';
import { FolderOpen, RefreshCw } from 'lucide-react';
import { Button } from '../../shared/ui/Button';
import { message, type Text, type useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { GenerationPreview } from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { CopyText, Dialog, TextSnapshot } from '../../shared/ui/Dialog';
import { Disclosure } from '../../shared/ui/Primitives';
import { iconSize } from '../../shared/ui/icons';
import { targetLabel } from '../../shared/ui/labels';
import {
  extractStalePreviewMessage,
  GenerationPreviewViewer,
  summarizeGenerationPreviewFiles,
} from './GenerationPreviewViewer';
import { GitDiffViewer, hasSaveFileContentChange } from './GitDiffViewer';
import type { GenerationPreviewInvalidation } from './state';

const previewInstanceIds = new WeakMap<GenerationPreview, number>();
let nextPreviewInstanceId = 1;
const staleNoticeOwners = new WeakMap<object, GenerationPreview>();

function getPreviewInstanceId(preview: GenerationPreview): number {
  let id = previewInstanceIds.get(preview);
  if (id === undefined) {
    id = nextPreviewInstanceId++;
    previewInstanceIds.set(preview, id);
  }
  return id;
}

function classifyStaleNoticeForPreview(
  notice: Workbench['notice'],
  preview: GenerationPreview,
): { matches: boolean; foreign: boolean; detail: Text | null } {
  if (!notice || notice.tone !== 'error') {
    return { matches: false, foreign: false, detail: null };
  }
  const detail =
    extractStalePreviewMessage(notice.detail) ?? extractStalePreviewMessage(notice.text);
  if (!detail) {
    return { matches: false, foreign: false, detail: null };
  }
  const owner = staleNoticeOwners.get(notice);
  if (owner && owner !== preview) {
    return { matches: false, foreign: true, detail: null };
  }
  if (!owner) {
    staleNoticeOwners.set(notice, preview);
  }
  return { matches: true, foreign: false, detail };
}

export function renderApplicationPreview(
  c: Pick<
    Workbench,
    | 'applicationPreview'
    | 'busy'
    | 'cancelOperation'
    | 'initializeApplicationPreviewed'
    | 'notice'
    | 'setApplicationPreview'
  >,
  locale: ReturnType<typeof useLocale>,
  applicationFile: string,
  setApplicationFile: (path: string) => void,
) {
  const { t } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  if (c.applicationPreview) {
    const preview = c.applicationPreview;
    const selected =
      preview.files.find((file) => file.path === applicationFile) ?? preview.files[0];
    const close = () => c.setApplicationPreview(null);
    return (
      <Dialog
        size="preview"
        className="preview-split-dialog"
        {...busy}
        notice={c.notice}
        title={t('workflow.application.title')}
        onClose={close}
        footer={
          <>
            <span>{t('workflow.application.seedCount', { count: preview.files.length })}</span>
            <Button disabled={Boolean(c.busy)} onClick={close}>
              {t('action.cancel')}
            </Button>
            <Button
              variant="primary"
              className="primary-button"
              disabled={Boolean(c.busy)}
              onClick={() => void c.initializeApplicationPreviewed()}
            >
              {t('action.confirmInitialize')}
            </Button>
          </>
        }
      >
        <div className="preview-slots-panel">
          <div className="preview-slots-head">
            <p
              className="preview-banner-note"
              data-copy-role="standing"
              data-copy-key="workflow.application.explanation"
            >
              {t('workflow.application.explanation')}
            </p>
            <div className="preview-banner-actions">
              <CopyText text={JSON.stringify(preview.slots, null, 2)} label={t('action.copy')} />
            </div>
          </div>
          {preview.slots.length ? (
            <div className="preview-slots-list">
              {preview.slots.map((slot) => (
                <dl key={slot.producerSlot} className="preview-slot-dl">
                  <dt>{t('workflow.application.slot')}</dt>
                  <dd className="mono path-text">{slot.producerSlot}</dd>
                  <dt>{t('workflow.application.component')}</dt>
                  <dd className="mono path-text">{slot.componentPath}</dd>
                  <dt>{t('workflow.application.sources')}</dt>
                  <dd>
                    {slot.sourcePaths.map((path) => (
                      <p key={path} className="mono path-text">
                        {displayPath(path)}
                      </p>
                    ))}
                  </dd>
                  <dt>{t('workflow.application.headers')}</dt>
                  <dd>
                    {slot.generatedHeaders.map((path) => (
                      <p key={path} className="mono path-text">
                        {path}
                      </p>
                    ))}
                  </dd>
                  <dt>{t('workflow.application.entries')}</dt>
                  <dd className="mono path-text">{slot.entrySymbols.join('\n')}</dd>
                </dl>
              ))}
            </div>
          ) : null}
        </div>
        <div className="preview-layout">
          <nav aria-label={t('workflow.application.seedFiles')}>
            {preview.files.map((file) => (
              <Button
                key={file.path}
                variant="ghost"
                aria-current={selected?.path === file.path ? 'true' : undefined}
                onClick={() => setApplicationFile(file.path)}
              >
                {file.path}
              </Button>
            ))}
          </nav>
          <section>
            {selected ? (
              <TextSnapshot
                key={selected.path}
                title={selected.path}
                titleText={selected.path}
                filePath={selected.path}
                text={selected.contents}
                label={t('workflow.application.seedSnapshot')}
              />
            ) : null}
          </section>
        </div>
        <Disclosure
          variant="inline"
          className="preview-manifest-details"
          label={t('workflow.application.manifestChanges')}
        >
          <div className="preview-compare">
            <section>
              <TextSnapshot
                title={t('workflow.application.before')}
                filePath="project.autra"
                text={preview.manifestBefore}
                label={t('workflow.application.manifestBefore')}
              />
            </section>
            <section>
              <TextSnapshot
                title={t('workflow.application.manifestAfter')}
                filePath="project.autra"
                text={preview.manifestAfter}
                label={t('workflow.application.manifestAfter')}
              />
            </section>
          </div>
        </Disclosure>
      </Dialog>
    );
  }
  return null;
}

export function renderSavePreview(
  c: Pick<
    Workbench,
    | 'busy'
    | 'cancelOperation'
    | 'cancelSavePreview'
    | 'confirmSave'
    | 'integrationPreview'
    | 'integrationPreviewPath'
    | 'notice'
    | 'previewPath'
    | 'saveIntegration'
    | 'savePreview'
    | 'savePreviewError'
    | 'savingForReplacement'
    | 'integrationSavePending'
    | 'setIntegrationPreviewPath'
    | 'setPreviewPath'
  >,
  locale: ReturnType<typeof useLocale>,
) {
  const { t } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  const save = c.savePreview ?? c.integrationPreview;
  if (save) {
    const standard = Boolean(c.integrationPreview);
    const changedFiles = save.files.filter(hasSaveFileContentChange);
    const selectedPath = standard ? c.integrationPreviewPath : c.previewPath;
    const selected =
      save.files.find((file) => file.path === selectedPath) ?? changedFiles[0] ?? save.files[0];
    const close = () => c.cancelSavePreview();
    return (
      <Dialog
        size="preview"
        className="preview-split-dialog"
        {...busy}
        notice={c.notice ?? c.savePreviewError}
        title={t('workflow.save.title')}
        onClose={close}
        footer={
          <>
            <span>
              {t('workflow.save.changedCount', {
                count: changedFiles.length,
              })}
            </span>
            <Button onClick={close} disabled={Boolean(c.busy)}>
              {t('action.cancel')}
            </Button>
            <Button
              variant="primary"
              className="primary-button"
              onClick={standard ? c.saveIntegration : c.confirmSave}
              disabled={
                Boolean(c.busy) ||
                (!changedFiles.length &&
                  !c.savingForReplacement &&
                  !(standard && c.integrationSavePending))
              }
            >
              {t('action.confirmSave')}
            </Button>
          </>
        }
      >
        <div className="preview-banner">
          <p
            className="preview-banner-note"
            data-copy-role="standing"
            data-copy-key="workflow.save.explanation"
          >
            {t('workflow.save.explanation')}
          </p>
        </div>
        <GitDiffViewer
          files={save.files}
          selectedPath={selected?.path ?? ''}
          onSelectPath={(path) =>
            standard ? c.setIntegrationPreviewPath(path) : c.setPreviewPath(path)
          }
        />
      </Dialog>
    );
  }
  return null;
}

type GenerationPreviewController = Pick<
  Workbench,
  | 'buildTarget'
  | 'busy'
  | 'cancelOperation'
  | 'deliveryMode'
  | 'generateEcu'
  | 'generationKind'
  | 'generationPreview'
  | 'generationPreviewPath'
  | 'notice'
  | 'previewEcu'
  | 'readGenerationPreviewFile'
  | 'setGenerationPreview'
  | 'setGenerationPreviewPath'
> &
  Partial<Pick<Workbench, 'generationPreviewInvalidation' | 'invalidateGenerationPreview'>>;

function GenerationPreviewDialog({
  c,
  preview,
  locale,
}: {
  c: GenerationPreviewController;
  preview: GenerationPreview;
  locale: ReturnType<typeof useLocale>;
}) {
  const { t } = locale;
  const [localInvalidation, setLocalInvalidation] = useState<GenerationPreviewInvalidation | null>(
    null,
  );
  const [focusedState, setFocusedState] = useState<{
    preview: GenerationPreview;
    path: string;
  } | null>(null);
  const controllerInvalidation =
    c.generationPreviewInvalidation?.preview === preview ? c.generationPreviewInvalidation : null;
  const noticeCheck = classifyStaleNoticeForPreview(c.notice, preview);
  if (noticeCheck.matches && localInvalidation?.preview !== preview) {
    setLocalInvalidation({
      preview,
      reason: 'confirm-stale',
      detail: noticeCheck.detail,
    });
  }
  const activeInvalidation =
    controllerInvalidation ?? (localInvalidation?.preview === preview ? localInvalidation : null);
  const previewStale = Boolean(activeInvalidation) || noticeCheck.matches;
  const dialogNotice = noticeCheck.foreign ? null : c.notice;
  // Surface the structured backend expiry reason inside the outdated banner once the
  // error notice is dismissed or replaced (e.g. failed re-preview), avoiding duplicate
  // copy while the matching stale NoticeBanner is already shown inside the dialog.
  const outdatedBannerDetail =
    previewStale && !noticeCheck.matches ? (activeInvalidation?.detail ?? null) : null;
  const focusedFilePath = focusedState?.preview === preview ? focusedState.path : null;
  const previewInstanceKey = String(getPreviewInstanceId(preview));
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  const file =
    preview.files.find((item) => item.path === c.generationPreviewPath) ?? preview.files[0];
  const close = () => c.setGenerationPreview(null);
  const outputDir = displayPath(preview.outputDirectory);
  const configOnly = c.deliveryMode === 'config-only';
  const counts = summarizeGenerationPreviewFiles(preview.files);
  const targetName = configOnly ? t('shell.delivery.modeConfigOnly') : targetLabel(c.buildTarget);
  const hasRemovalsOrPreserved = counts.removed > 0 || counts.preserved > 0;
  return (
    <Dialog
      size="preview"
      className="preview-split-dialog"
      {...busy}
      notice={dialogNotice}
      title={
        c.generationKind === 'handoff'
          ? t('workflow.generation.handoffTitle')
          : configOnly
            ? t('workflow.generation.configOnlyTitle')
            : t('workflow.generation.title')
      }
      onEscapeKeyDown={(event) => {
        if (focusedFilePath) {
          event.preventDefault();
          setFocusedState(null);
        }
      }}
      onClose={close}
      footer={
        <>
          <span
            className={`gen-footer-summary${previewStale ? ' is-stale' : ''}`}
            data-testid="gen-preview-footer-summary"
          >
            {previewStale
              ? t('workflow.generation.previewOutdatedFooter')
              : hasRemovalsOrPreserved
                ? t('workflow.generation.modeSwitchSummary', {
                    resulting: counts.resulting,
                    added: counts.added,
                    modified: counts.modified,
                    removed: counts.removed,
                    preserved: counts.preserved,
                    target: targetName,
                  })
                : t('workflow.generation.writeSummary', {
                    count: preview.files.length,
                    directory: outputDir,
                    target: targetName,
                  })}
          </span>
          <div className="gen-footer-actions">
            <Button disabled={Boolean(c.busy)} onClick={close}>
              {t('action.cancel')}
            </Button>
            {previewStale ? (
              <Button
                variant="primary"
                className="primary-button"
                data-testid="gen-preview-repreview"
                disabled={Boolean(c.busy)}
                onClick={() => void c.previewEcu()}
              >
                <RefreshCw size={iconSize.inline} aria-hidden="true" />
                {t('action.repreviewSource')}
              </Button>
            ) : null}
            <Button
              variant={previewStale ? 'secondary' : 'primary'}
              className={previewStale ? undefined : 'primary-button'}
              data-testid="gen-preview-confirm"
              disabled={Boolean(c.busy) || previewStale}
              title={previewStale ? t('workflow.generation.staleConfirmDisabled') : undefined}
              onClick={() => {
                if (previewStale) return;
                void c.generateEcu();
              }}
            >
              {c.generationKind === 'handoff'
                ? t('action.confirmExport')
                : t('action.confirmGenerate')}
            </Button>
          </div>
        </>
      }
    >
      <div className="preview-banner gen-destination">
        <span className="preview-banner-main mono" title={outputDir}>
          {outputDir}
        </span>
        <p
          className="preview-banner-note"
          data-copy-role="standing"
          data-copy-key={
            configOnly
              ? 'workflow.generation.configOnlyExplanation'
              : 'workflow.generation.explanation'
          }
        >
          {configOnly
            ? t('workflow.generation.configOnlyExplanation')
            : t('workflow.generation.explanation')}
        </p>
      </div>
      <GenerationPreviewViewer
        files={preview.files}
        selectedPath={file?.path ?? ''}
        onSelectPath={c.setGenerationPreviewPath}
        outputDirectory={preview.outputDirectory}
        revision={preview.revision}
        previewInstanceKey={previewInstanceKey}
        previewInvalidated={previewStale}
        previewInvalidationDetail={outdatedBannerDetail}
        focusedFilePath={focusedFilePath}
        onFocusedFilePathChange={(path) => setFocusedState(path ? { preview, path } : null)}
        onLoadFileContent={c.readGenerationPreviewFile}
        onPreviewInvalidated={(reason, _path, staleDetail) => {
          const detail =
            staleDetail ??
            (reason === 'stale' ? message('backend.generation.preview_stale') : null);
          setLocalInvalidation((prev) =>
            prev?.preview === preview
              ? { preview, reason: prev.reason, detail: detail ?? prev.detail ?? null }
              : { preview, reason, detail },
          );
          c.invalidateGenerationPreview?.(preview, reason, detail);
        }}
      />
    </Dialog>
  );
}

export function renderGenerationPreview(
  c: GenerationPreviewController,
  locale: ReturnType<typeof useLocale>,
) {
  if (c.generationPreview) {
    return <GenerationPreviewDialog c={c} preview={c.generationPreview} locale={locale} />;
  }
  return null;
}

export function renderHandoffImport(
  c: Pick<
    Workbench,
    | 'busy'
    | 'cancelOperation'
    | 'chooseDirectory'
    | 'confirmHandoffImport'
    | 'ecuImportDirectory'
    | 'handoffImportDestination'
    | 'handoffImportOpen'
    | 'notice'
    | 'setEcuImportDirectory'
    | 'setHandoffImportDestination'
    | 'setHandoffImportOpen'
  >,
  locale: ReturnType<typeof useLocale>,
) {
  const { t } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  if (c.handoffImportOpen) {
    const close = () => c.setHandoffImportOpen(false);
    return (
      <Dialog
        {...busy}
        notice={c.notice}
        title={t('workflow.handoff.title')}
        onClose={close}
        footer={
          <>
            <Button disabled={Boolean(c.busy)} onClick={close}>
              {t('action.cancel')}
            </Button>
            <Button
              variant="primary"
              className="primary-button"
              disabled={Boolean(c.busy) || !c.ecuImportDirectory || !c.handoffImportDestination}
              onClick={() => void c.confirmHandoffImport()}
            >
              {t('action.import')}
            </Button>
          </>
        }
      >
        <p>{t('workflow.handoff.explanation')}</p>
        <div className="form-fields">
          <label>
            {t('workflow.handoff.directory')}
            <div className="path-picker">
              <input
                aria-label={t('workflow.handoff.directory')}
                value={c.ecuImportDirectory}
                readOnly
              />
              <Button
                disabled={Boolean(c.busy)}
                onClick={() => void c.chooseDirectory(c.setEcuImportDirectory)}
              >
                <FolderOpen size={iconSize.inline} aria-hidden="true" />
                <span>{t('action.browse')}</span>
              </Button>
            </div>
          </label>
          <label>
            {t('editor.source.directory')}
            <div className="path-picker">
              <input
                aria-label={t('editor.source.directory')}
                value={c.handoffImportDestination}
                readOnly
              />
              <Button
                disabled={Boolean(c.busy)}
                onClick={() => void c.chooseDirectory(c.setHandoffImportDestination)}
              >
                <FolderOpen size={iconSize.inline} aria-hidden="true" />
                <span>{t('action.browse')}</span>
              </Button>
            </div>
          </label>
        </div>
        <p
          className="field-help"
          data-copy-role="standing"
          data-copy-key="workflow.handoff.sourceHelp"
        >
          {t('workflow.handoff.sourceHelp')}
        </p>
      </Dialog>
    );
  }
  return null;
}
