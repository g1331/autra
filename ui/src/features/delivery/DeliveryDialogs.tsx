import type { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { displayPath } from '../../pathDisplay';
import { CopyText, Dialog, TextSnapshot } from '../../shared/ui/Dialog';
import { Disclosure } from '../../shared/ui/Primitives';
import { fileStatusLabel, ownerLabel, targetLabel } from '../../shared/ui/labels';
import { GitDiffViewer } from './GitDiffViewer';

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
            <button type="button" disabled={Boolean(c.busy)} onClick={close}>
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(c.busy)}
              onClick={() => void c.initializeApplicationPreviewed()}
            >
              {t('action.confirmInitialize')}
            </button>
          </>
        }
      >
        <div className="preview-slots-panel">
          <div className="preview-slots-head">
            <p className="preview-banner-note">{t('workflow.application.explanation')}</p>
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
              <button
                key={file.path}
                type="button"
                className="ghost-button"
                aria-current={selected?.path === file.path ? 'true' : undefined}
                onClick={() => setApplicationFile(file.path)}
              >
                {file.path}
              </button>
            ))}
          </nav>
          <section>
            {selected ? (
              <TextSnapshot
                key={selected.path}
                title={selected.path}
                titleText={selected.path}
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
                text={preview.manifestBefore}
                label={t('workflow.application.manifestBefore')}
              />
            </section>
            <section>
              <TextSnapshot
                title={t('workflow.application.manifestAfter')}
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
    const selectedPath = standard ? c.integrationPreviewPath : c.previewPath;
    const selected = save.files.find((file) => file.path === selectedPath) ?? save.files[0];
    const close = () => c.cancelSavePreview();
    return (
      <Dialog
        size="preview"
        className="preview-split-dialog"
        {...busy}
        notice={c.notice}
        title={t('workflow.save.title')}
        onClose={close}
        footer={
          <>
            <span>
              {t('workflow.save.changedCount', {
                count: save.files.filter((file) => file.changed).length,
              })}
            </span>
            <button type="button" onClick={close} disabled={Boolean(c.busy)}>
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={standard ? c.saveIntegration : c.confirmSave}
              disabled={
                Boolean(c.busy) ||
                (!save.files.some((file) => file.changed) &&
                  !c.savingForReplacement &&
                  !(standard && c.integrationSavePending))
              }
            >
              {t('action.confirmSave')}
            </button>
          </>
        }
      >
        <div className="preview-banner">
          <p className="preview-banner-note">{t('workflow.save.explanation')}</p>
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

export function renderGenerationPreview(
  c: Pick<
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
    | 'setGenerationPreview'
    | 'setGenerationPreviewPath'
  >,
  locale: ReturnType<typeof useLocale>,
) {
  const { t } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  if (c.generationPreview) {
    const preview = c.generationPreview;
    const file =
      preview.files.find((item) => item.path === c.generationPreviewPath) ?? preview.files[0];
    const close = () => c.setGenerationPreview(null);
    const outputDir = displayPath(preview.outputDirectory);
    const configOnly = c.deliveryMode === 'config-only';
    return (
      <Dialog
        size="preview"
        className="preview-split-dialog"
        {...busy}
        notice={c.notice}
        title={
          c.generationKind === 'handoff'
            ? t('workflow.generation.handoffTitle')
            : configOnly
              ? t('workflow.generation.configOnlyTitle')
              : t('workflow.generation.title')
        }
        onClose={close}
        footer={
          <>
            <span>
              {t('workflow.generation.writeSummary', {
                count: preview.files.length,
                directory: outputDir,
                target: configOnly
                  ? t('shell.delivery.modeConfigOnly')
                  : targetLabel(c.buildTarget),
              })}
            </span>
            <button type="button" disabled={Boolean(c.busy)} onClick={close}>
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(c.busy)}
              onClick={() => void c.generateEcu()}
            >
              {c.generationKind === 'handoff'
                ? t('action.confirmExport')
                : t('action.confirmGenerate')}
            </button>
          </>
        }
      >
        <div className="preview-banner">
          <span className="preview-banner-main mono" title={outputDir}>
            {outputDir}
          </span>
          <p className="preview-banner-note">
            {configOnly
              ? t('workflow.generation.configOnlyExplanation')
              : t('workflow.generation.explanation')}
          </p>
        </div>
        <div className="preview-layout">
          <nav aria-label={t('workflow.generation.files')}>
            {preview.files.map((item) => (
              <button
                type="button"
                key={item.path}
                className="ghost-button"
                aria-current={file?.path === item.path ? 'true' : undefined}
                onClick={() => c.setGenerationPreviewPath(item.path)}
              >
                {item.path}
                <small>
                  {fileStatusLabel(item.status)} ·{' '}
                  {item.owner ? ownerLabel(item.owner) : t('workflow.generation.ownerUnavailable')}
                </small>
              </button>
            ))}
          </nav>
          <section>
            {file ? (
              <>
                <div className="preview-file-meta">
                  <span className="preview-file-meta-path mono" title={file.path}>
                    {file.path}
                  </span>
                  <dl className="preview-file-meta-dl">
                    <div className="preview-file-meta-item">
                      <dt>{t('workflow.generation.owner')}</dt>
                      <dd>
                        {file.owner
                          ? ownerLabel(file.owner)
                          : t('workflow.generation.backendUnavailable')}
                      </dd>
                    </div>
                    <div className="preview-file-meta-item">
                      <dt>{t('workflow.generation.producer')}</dt>
                      <dd className="mono">
                        {file.producerId ?? t('workflow.generation.backendUnavailable')}
                      </dd>
                    </div>
                    {file.snapshotOf ? (
                      <div className="preview-file-meta-item">
                        <dt>{t('workflow.generation.snapshotSource')}</dt>
                        <dd className="mono">{file.snapshotOf}</dd>
                      </div>
                    ) : null}
                  </dl>
                </div>
                <div className="preview-compare">
                  <div>
                    {file.before !== null ? (
                      <TextSnapshot
                        key={file.path + ':before'}
                        title={t('workflow.generation.before')}
                        text={file.before}
                        label={t('workflow.generation.snapshotBefore')}
                      />
                    ) : (
                      <section className="text-snapshot is-empty">
                        <div className="snapshot-header">
                          <span className="snapshot-title">{t('workflow.generation.before')}</span>
                        </div>
                        <p className="snapshot-empty-body">
                          {t('workflow.generation.newOrBinary')}
                        </p>
                      </section>
                    )}
                  </div>
                  <div>
                    {file.after !== null ? (
                      <TextSnapshot
                        key={file.path + ':after'}
                        title={t('workflow.generation.after')}
                        text={file.after}
                        label={t('workflow.generation.snapshotAfter')}
                      />
                    ) : (
                      <section className="text-snapshot is-empty">
                        <div className="snapshot-header">
                          <span className="snapshot-title">{t('workflow.generation.after')}</span>
                        </div>
                        <p className="snapshot-empty-body">
                          {file.status === 'removed'
                            ? t('workflow.generation.removed')
                            : t('workflow.generation.binary')}
                        </p>
                      </section>
                    )}
                  </div>
                </div>
              </>
            ) : null}
          </section>
        </div>
      </Dialog>
    );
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
            <button type="button" disabled={Boolean(c.busy)} onClick={close}>
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(c.busy) || !c.ecuImportDirectory || !c.handoffImportDestination}
              onClick={() => void c.confirmHandoffImport()}
            >
              {t('action.import')}
            </button>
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
              <button
                type="button"
                disabled={Boolean(c.busy)}
                onClick={() => void c.chooseDirectory(c.setEcuImportDirectory)}
              >
                {t('action.browse')}
              </button>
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
              <button
                type="button"
                disabled={Boolean(c.busy)}
                onClick={() => void c.chooseDirectory(c.setHandoffImportDestination)}
              >
                {t('action.browse')}
              </button>
            </div>
          </label>
        </div>
        <p className="field-help">{t('workflow.handoff.sourceHelp')}</p>
      </Dialog>
    );
  }
  return null;
}
