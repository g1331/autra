import { Button } from '../../shared/ui';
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
    const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
    const project = c.guard.kind === 'project';
    const isCloseProject = project && c.guard.intent === 'close';
    const unappliedCount = c.changes.length + (c.integrationUnapplied ? 1 : 0);
    const needsSave = projectNeedsSave(c);
    return (
      <Dialog
        alert
        size="confirm"
        notice={c.notice}
        busy={c.busy}
        onCancelBusy={c.cancelOperation}
        title={isCloseProject ? t('action.closeProject') : text(c.guard.title)}
        onClose={() => void c.resolveGuard('cancel')}
        footer={
          <>
            <Button
              type="button"
              data-initial-focus
              disabled={Boolean(c.busy)}
              disabledReason={busyReason}
              onClick={() => void c.resolveGuard('cancel')}
            >
              {t('action.cancel')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="project-discard"
              disabled={Boolean(c.busy)}
              disabledReason={busyReason}
              onClick={() => void c.resolveGuard('discard')}
            >
              {isCloseProject ? t('action.discardClose') : t('action.discardContinue')}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={Boolean(c.busy)}
              disabledReason={busyReason}
              onClick={() => void c.resolveGuard('apply')}
            >
              {isCloseProject
                ? t('action.saveClose')
                : project
                  ? t('action.saveContinue')
                  : t('action.applyContinue')}
            </Button>
          </>
        }
      >
        {project ? (
          <>
            {unappliedCount ? (
              <p>{t('workflow.guard.unapplied', { count: unappliedCount })}</p>
            ) : null}
            {needsSave ? (
              <p>
                {t(
                  isCloseProject
                    ? 'workflow.guard.closeUnsavedRisk'
                    : 'workflow.guard.switchUnsavedRisk',
                )}
              </p>
            ) : unappliedCount ? (
              <p>
                {t(
                  isCloseProject
                    ? 'workflow.guard.closeUnappliedRisk'
                    : 'workflow.guard.switchUnappliedRisk',
                )}
              </p>
            ) : (
              <p>{t('workflow.guard.projectExplanation')}</p>
            )}
          </>
        ) : (
          <>
            {unappliedCount ? (
              <p>{t('workflow.guard.unapplied', { count: unappliedCount })}</p>
            ) : (
              <p>{t('workflow.guard.contextExplanation')}</p>
            )}
            {needsSave ? <p>{t('workflow.guard.unsaved')}</p> : null}
          </>
        )}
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
            <Button
              type="button"
              data-initial-focus
              onClick={() => c.resolveCatalogConfirmation(false)}
            >
              {t('action.cancel')}
            </Button>
            <Button
              type="button"
              variant={remove ? 'danger' : 'primary'}
              onClick={() => c.resolveCatalogConfirmation(true)}
            >
              {t(remove ? 'action.removeDefinitions' : 'action.confirmAccept')}
            </Button>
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
  const { t, text } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  if (c.projectPreview) {
    const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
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
        className="preview-split-dialog project-preview-dialog"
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
            <Button
              type="button"
              disabled={Boolean(c.busy)}
              disabledReason={busyReason}
              onClick={closePreview}
            >
              {t('action.cancel')}
            </Button>
            <Button
              type="button"
              disabled={Boolean(c.busy)}
              disabledReason={busyReason}
              variant="primary"
              onClick={() => void c.confirmProjectPreview()}
            >
              {isCreate ? t('action.confirmCreate') : t('action.confirmSave')}
            </Button>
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
              <Button
                key={file.path}
                type="button"
                variant="ghost"
                aria-current={selected?.path === file.path ? 'true' : undefined}
                onClick={() => setProjectFile(file.path)}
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
  const { t, text } = locale;
  if (!c.dbcExportPreview) return null;
  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
  const directoryReason = !c.dbcExportDirectory.trim()
    ? t('workflow.dbc.exportRequireDirectory')
    : null;
  const browseReason = busyReason ?? (!c.native ? t('workflow.dbc.browseDesktopOnly') : null);
  const openDirectoryReason = browseReason ?? directoryReason;
  const openDirectoryButton = (
    <Button
      icon={<ExternalLink size={iconSize.control} aria-hidden="true" />}
      type="button"
      variant="ghost"
      size="sm"
      data-testid="dbc-export-open-dir"
      aria-label={t('action.openInFileManager')}
      disabled={Boolean(openDirectoryReason)}
      disabledReason={openDirectoryReason}
      onClick={() => void c.openInFileManager?.(c.dbcExportDirectory)}
    />
  );
  const bundle = c.dbcExportPreview;
  const selected =
    bundle.channels.find((channel) => channel.channelName === selectedChannel) ??
    bundle.channels[0];
  return (
    <Dialog
      size="preview"
      className="preview-split-dialog project-preview-dialog"
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      notice={c.notice}
      title={t('workflow.dbc.exportTitle')}
      onClose={() => c.setDbcExportPreview(null)}
      footer={
        <>
          <span>{t('workflow.dbc.exportChannelCount', { count: bundle.channels.length })}</span>
          <Button
            type="button"
            disabled={Boolean(c.busy)}
            disabledReason={busyReason}
            onClick={() => c.setDbcExportPreview(null)}
          >
            {t('action.cancel')}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={Boolean(c.busy) || !c.dbcExportDirectory.trim()}
            disabledReason={busyReason ?? directoryReason}
            onClick={() => void c.confirmExportDbc()}
          >
            {t('action.confirmExport')}
          </Button>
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
            <Button
              icon={<FolderOpen size={iconSize.control} aria-hidden="true" />}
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
              disabledReason={browseReason}
            >
              {t('action.browse')}
            </Button>
            {openDirectoryReason ? (
              openDirectoryButton
            ) : (
              <Tooltip label={t('action.openInFileManager')}>{openDirectoryButton}</Tooltip>
            )}
          </div>
        </label>
      </div>
      <div className="preview-layout">
        <nav aria-label={t('workflow.dbc.exportChannels')}>
          {bundle.channels.map((channel) => (
            <Button
              key={channel.channelName}
              type="button"
              variant="ghost"
              className="dbc-export-channel-btn"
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
            </Button>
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
