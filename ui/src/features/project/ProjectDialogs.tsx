import { ExternalLink, FolderOpen } from 'lucide-react';
import type { useLocale } from '../../i18n';
import { projectNeedsSave } from './state';
import type { Workbench } from '../../app/useWorkbench';
import { displayPath } from '../../pathDisplay';
import { Dialog, TextSnapshot } from '../../shared/ui/Dialog';
import { CopyInline, Disclosure } from '../../shared/ui/Primitives';
import { Tooltip } from '../../shared/ui/Tooltip';
import { iconSize } from '../../shared/ui/icons';

export function renderDraftGuard(
  c: Pick<
    Workbench,
    | 'busy'
    | 'cancelOperation'
    | 'changes'
    | 'guard'
    | 'integrationUnapplied'
    | 'integrationSavePending'
    | 'notice'
    | 'projection'
    | 'resolveGuard'
    | 'workspace'
  >,
  locale: ReturnType<typeof useLocale>,
) {
  const { t, text } = locale;
  if (c.guard) {
    const project = c.guard.kind === 'project';
    const unappliedCount = c.changes.length + (c.integrationUnapplied ? 1 : 0);
    return (
      <Dialog
        alert
        size="confirm"
        notice={c.notice}
        busy={c.busy}
        onCancelBusy={c.cancelOperation}
        title={text(c.guard.title)}
        onClose={() => void c.resolveGuard('cancel')}
        footer={
          <>
            <button
              type="button"
              data-initial-focus
              disabled={Boolean(c.busy)}
              onClick={() => void c.resolveGuard('cancel')}
            >
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className="danger-button"
              disabled={Boolean(c.busy)}
              onClick={() => void c.resolveGuard('discard')}
            >
              {project ? t('action.discardContinue') : t('action.discardContinue')}
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(c.busy)}
              onClick={() => void c.resolveGuard('apply')}
            >
              {project ? t('action.saveContinue') : t('action.applyContinue')}
            </button>
          </>
        }
      >
        <p>
          {project
            ? t('workflow.guard.projectExplanation')
            : t('workflow.guard.contextExplanation')}
        </p>
        {unappliedCount ? <p>{t('workflow.guard.unapplied', { count: unappliedCount })}</p> : null}
        {projectNeedsSave(c) ? <p>{t('workflow.guard.unsaved')}</p> : null}
      </Dialog>
    );
  }
  return null;
}

export function renderCatalogConfirmation(
  c: Pick<Workbench, 'catalogConfirmation' | 'resolveCatalogConfirmation'>,
  locale: ReturnType<typeof useLocale>,
) {
  const { t } = locale;
  if (c.catalogConfirmation) {
    const { kind, subject } = c.catalogConfirmation;
    const remove = kind === 'remove';
    return (
      <Dialog
        alert
        size="confirm"
        title={t(remove ? 'activity.removeDefinitions' : 'activity.acceptDefinitions')}
        onClose={() => c.resolveCatalogConfirmation(false)}
        footer={
          <>
            <button
              type="button"
              data-initial-focus
              onClick={() => c.resolveCatalogConfirmation(false)}
            >
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className={remove ? 'danger-button' : 'primary-button'}
              onClick={() => c.resolveCatalogConfirmation(true)}
            >
              {t(remove ? 'action.removeDefinitions' : 'action.confirmAccept')}
            </button>
          </>
        }
      >
        {remove ? (
          <p>{t('workflow.confirm.removeCatalog', { catalogId: subject })}</p>
        ) : (
          <>
            <p>{t('workflow.confirm.acceptCatalog')}</p>
            <p className="mono path-text">{displayPath(subject)}</p>
          </>
        )}
      </Dialog>
    );
  }
  return null;
}

export function renderProjectPreview(
  c: Pick<
    Workbench,
    | 'busy'
    | 'cancelOperation'
    | 'confirmProjectPreview'
    | 'notice'
    | 'projectPreview'
    | 'projectPreviewKind'
    | 'setDbcProjectPreview'
    | 'setProjectPreview'
  >,
  locale: ReturnType<typeof useLocale>,
  projectFile: string,
  setProjectFile: (path: string) => void,
) {
  const { t } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  if (c.projectPreview) {
    const preview = c.projectPreview;
    const selected = preview.files.find((file) => file.path === projectFile) ?? preview.files[0];
    const closePreview = () => {
      c.setProjectPreview(null);
      c.setDbcProjectPreview?.(null);
    };
    const isCreate = c.projectPreviewKind === 'create' || c.projectPreviewKind === 'dbc';
    const extensions = preview.acceptedExtensionDefinitions ?? [];
    const projectTarget = `${preview.name} · ${displayPath(preview.directory)}`;
    return (
      <Dialog
        size="preview"
        className="preview-split-dialog"
        {...busy}
        notice={c.notice}
        title={
          c.projectPreviewKind === 'dbc'
            ? t('workflow.project.dbcCreateTitle')
            : c.projectPreviewKind === 'create'
              ? t('workflow.project.createTitle')
              : t('workflow.project.saveAsTitle')
        }
        onClose={closePreview}
        footer={
          <>
            <span>{t('workflow.project.fileCount', { count: preview.files.length })}</span>
            <button type="button" disabled={Boolean(c.busy)} onClick={closePreview}>
              {t('action.cancel')}
            </button>
            <button
              type="button"
              disabled={Boolean(c.busy)}
              className="primary-button"
              onClick={() => void c.confirmProjectPreview()}
            >
              {isCreate ? t('action.confirmCreate') : t('action.confirmSave')}
            </button>
          </>
        }
      >
        <div className="preview-banner">
          <span className="preview-banner-main mono" title={projectTarget}>
            {projectTarget}
          </span>
          <p
            className="preview-banner-note"
            data-copy-role="standing"
            data-copy-key="workflow.project.previewExplanation"
          >
            {t('workflow.project.previewExplanation')}
          </p>
        </div>
        <div className="preview-layout">
          <nav aria-label={t('workflow.project.files')}>
            {preview.files.map((file) => (
              <button
                key={file.path}
                type="button"
                className="ghost-button"
                aria-current={selected?.path === file.path ? 'true' : undefined}
                onClick={() => setProjectFile(file.path)}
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
                filePath={selected.path}
                text={selected.contents}
                label={t('workflow.project.snapshot')}
              />
            ) : null}
          </section>
        </div>
        <div className="preview-disclosure-footer">
          <Disclosure
            label={t('workflow.project.extensionCount', {
              count: extensions.length,
            })}
          >
            {extensions.length ? (
              <ul className="preview-ext-list">
                {extensions.map((ext) => (
                  <li
                    key={`${ext.catalogId}:${ext.version}:${ext.sha256}`}
                    className="preview-ext-item"
                  >
                    <div className="preview-ext-main">
                      <span className="preview-ext-id mono" title={ext.catalogId}>
                        {ext.catalogId}
                      </span>
                      <span className="preview-ext-meta">
                        {t('workflow.project.extensionRelease', {
                          version: ext.version,
                          release: ext.release,
                        })}
                      </span>
                    </div>
                    <CopyInline value={ext.sha256} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="preview-ext-empty">{t('workflow.project.noExtensions')}</p>
            )}
          </Disclosure>
        </div>
      </Dialog>
    );
  }
  return null;
}

export function renderDbcExportPreview(
  c: Pick<
    Workbench,
    | 'busy'
    | 'cancelOperation'
    | 'capabilities'
    | 'chooseDirectory'
    | 'confirmExportDbc'
    | 'dbcExportDirectory'
    | 'dbcExportPreview'
    | 'native'
    | 'notice'
    | 'openInFileManager'
    | 'persistProjectPaths'
    | 'setDbcExportDirectory'
    | 'setDbcExportPreview'
  >,
  locale: ReturnType<typeof useLocale>,
  selectedChannel: string,
  setSelectedChannel: (name: string) => void,
) {
  const { t } = locale;
  if (!c.dbcExportPreview) return null;
  const bundle = c.dbcExportPreview;
  const selected =
    bundle.channels.find((channel) => channel.channelName === selectedChannel) ??
    bundle.channels[0];
  return (
    <Dialog
      size="preview"
      className="preview-split-dialog"
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      notice={c.notice}
      title={t('workflow.dbc.exportTitle')}
      onClose={() => c.setDbcExportPreview(null)}
      footer={
        <>
          <span>{t('workflow.dbc.exportChannelCount', { count: bundle.channels.length })}</span>
          <button
            type="button"
            disabled={Boolean(c.busy)}
            onClick={() => c.setDbcExportPreview(null)}
          >
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={Boolean(c.busy) || !c.dbcExportDirectory.trim()}
            onClick={() => void c.confirmExportDbc()}
          >
            {t('action.confirmExport')}
          </button>
        </>
      }
    >
      <div className="preview-banner">
        <p
          className="preview-banner-note"
          data-copy-role="standing"
          data-copy-key="workflow.dbc.exportExplanation"
        >
          {t('workflow.dbc.exportExplanation')}
        </p>
      </div>
      <div className="dbc-export-dir">
        <label>
          {t('workflow.dbc.exportDirectory')}
          <div className="path-picker">
            <input
              value={displayPath(c.dbcExportDirectory)}
              onChange={(event) => c.setDbcExportDirectory(event.target.value)}
              onBlur={() =>
                void c.persistProjectPaths?.({
                  ecuOutputDirectory: null,
                  buildDirectory: null,
                  dbcExportDirectory: c.dbcExportDirectory,
                })
              }
              aria-label={t('workflow.dbc.exportDirectory')}
            />
            <button
              type="button"
              onClick={() =>
                void c.chooseDirectory((path) => {
                  c.setDbcExportDirectory(path);
                  void c.persistProjectPaths?.({
                    ecuOutputDirectory: null,
                    buildDirectory: null,
                    dbcExportDirectory: path,
                  });
                }, c.dbcExportDirectory || c.capabilities?.projectPaths?.projectRoot)
              }
              disabled={!c.native || Boolean(c.busy)}
            >
              <FolderOpen size={iconSize.control} aria-hidden="true" />
              {t('action.browse')}
            </button>
            <Tooltip label={t('action.openInFileManager')}>
              <button
                type="button"
                className="icon-button"
                data-testid="dbc-export-open-dir"
                aria-label={t('action.openInFileManager')}
                disabled={!c.native || Boolean(c.busy) || !c.dbcExportDirectory.trim()}
                onClick={() => void c.openInFileManager?.(c.dbcExportDirectory)}
              >
                <ExternalLink size={iconSize.control} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </label>
      </div>
      <div className="preview-layout">
        <nav aria-label={t('workflow.dbc.exportChannels')}>
          {bundle.channels.map((channel) => (
            <button
              key={channel.channelName}
              type="button"
              className="ghost-button dbc-export-channel-btn"
              aria-current={selected?.channelName === channel.channelName ? 'true' : undefined}
              onClick={() => setSelectedChannel(channel.channelName)}
            >
              <span>
                {channel.suggestedFileName}
                {channel.fdEnabled ? ' (CAN FD)' : ''}
              </span>
              <small>
                {t('workflow.dbc.exportChannelMeta', {
                  frames: channel.frameCount,
                  signals: channel.signalCount,
                  bitrate: channel.nominalBitrate,
                })}
              </small>
            </button>
          ))}
        </nav>
        <section>
          {selected ? (
            <TextSnapshot
              key={selected.channelName}
              title={selected.suggestedFileName}
              titleText={selected.suggestedFileName}
              filePath={selected.suggestedFileName}
              text={selected.contents}
              label={t('workflow.dbc.exportSnapshot')}
            />
          ) : null}
        </section>
      </div>
    </Dialog>
  );
}
