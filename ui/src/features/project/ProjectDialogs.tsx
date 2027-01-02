import { useMemo, useState } from 'react';
import { Badge, Button } from '../../shared/ui';
import { Check, ExternalLink, FolderOpen, Search, X } from 'lucide-react';
import type { useLocale } from '../../i18n';
import { projectNeedsSave } from './state';
import type { Workbench } from '../../app/useWorkbench';
import { displayPath } from '../../pathDisplay';
import { Dialog, TextSnapshot } from '../../shared/ui/Dialog';
import { CopyInline, Disclosure } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { Tooltip } from '../../shared/ui/Tooltip';
import { iconSize } from '../../shared/ui/icons';
import {
  collectDbcBlueprintRxCandidates,
  dbcBlueprintRxSelectionKey,
  filterDbcBlueprintRxCandidates,
  formatDbcChannelBitrate,
} from './dbcDialogHelpers';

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

type ProjectPreviewController = Pick<
  Workbench,
  | 'busy'
  | 'cancelOperation'
  | 'confirmProjectPreview'
  | 'dbcProjectPreview'
  | 'dbcSelectedRxSignal'
  | 'notice'
  | 'projectPreview'
  | 'projectPreviewKind'
  | 'setDbcProjectPreview'
  | 'setDbcSelectedRxSignal'
  | 'setProjectPreview'
>;

function DbcProjectPreviewDialog({
  c,
  locale,
  projectFile,
  setProjectFile,
}: {
  c: ProjectPreviewController;
  locale: ReturnType<typeof useLocale>;
  projectFile: string;
  setProjectFile: (path: string) => void;
}) {
  const { t, text } = locale;
  const [activeTab, setActiveTab] = useState<'overview' | 'files'>('overview');
  const [rxQuery, setRxQuery] = useState('');
  const [channelFilter, setChannelFilter] = useState('__all__');

  const preview = c.projectPreview!;
  const dbcPreview = c.dbcProjectPreview!;
  const inspection = dbcPreview.inspection;
  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
  const selectedFile = preview.files.find((file) => file.path === projectFile) ?? preview.files[0];
  const extensions = preview.acceptedExtensionDefinitions ?? [];
  const ecuNode = inspection.selectedEcuNode || dbcPreview.request.ecuNode;
  const projectTarget = `${preview.name} · ${displayPath(preview.directory)}`;

  const allRxCandidates = useMemo(() => collectDbcBlueprintRxCandidates(inspection), [inspection]);
  const filteredRxCandidates = useMemo(
    () =>
      filterDbcBlueprintRxCandidates(allRxCandidates, {
        query: rxQuery,
        channel: channelFilter,
      }),
    [allRxCandidates, rxQuery, channelFilter],
  );

  const selectedRxKey = c.dbcSelectedRxSignal
    ? dbcBlueprintRxSelectionKey(c.dbcSelectedRxSignal)
    : null;
  const channelOptions = useMemo(
    () => [
      { value: '__all__', label: t('workflow.project.blueprintRxAllChannels') },
      ...inspection.channels.map((ch) => ({ value: ch.channelName, label: ch.channelName })),
    ],
    [inspection.channels, t],
  );

  const closePreview = () => {
    c.setProjectPreview(null);
    c.setDbcProjectPreview?.(null);
    c.setDbcSelectedRxSignal?.(null);
  };

  return (
    <Dialog
      size="preview"
      className="preview-split-dialog project-preview-dialog dbc-blueprint-dialog"
      busy={c.busy}
      onCancelBusy={c.cancelOperation}
      notice={c.notice}
      title={t('workflow.project.dbcCreateTitle')}
      onClose={closePreview}
      footer={
        <>
          <span className="dbc-blueprint-footer-meta">
            <span>{t('workflow.project.fileCount', { count: preview.files.length })}</span>
            {c.dbcSelectedRxSignal ? (
              <span
                className="dbc-blueprint-selected-hint"
                data-testid="dbc-blueprint-selected-hint"
              >
                {t('workflow.project.blueprintRxFocusStatus', {
                  channel: c.dbcSelectedRxSignal.channelName,
                  signal: c.dbcSelectedRxSignal.signalName,
                })}
              </span>
            ) : null}
          </span>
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
            {t('action.confirmCreate')}
          </Button>
        </>
      }
    >
      <div className="dbc-blueprint-topbar">
        <div
          className="seg-group"
          role="tablist"
          aria-label={t('workflow.project.dbcCreateTitle')}
          data-testid="dbc-preview-tabs"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={activeTab === 'overview'}
            className={`seg-btn${activeTab === 'overview' ? ' active' : ''}`}
            data-testid="dbc-preview-tab-overview"
            onClick={() => setActiveTab('overview')}
          >
            {t('workflow.project.tabOverview')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={activeTab === 'files'}
            className={`seg-btn${activeTab === 'files' ? ' active' : ''}`}
            data-testid="dbc-preview-tab-files"
            onClick={() => setActiveTab('files')}
          >
            {t('workflow.project.tabFiles')}
          </Button>
        </div>
        <p
          className="preview-banner-note"
          data-copy-role="standing"
          data-copy-key="workflow.project.previewExplanation"
        >
          {t('workflow.project.previewExplanation')}
        </p>
      </div>

      {activeTab === 'overview' ? (
        <div className="dbc-blueprint-body" data-testid="dbc-blueprint-overview">
          <div className="dbc-blueprint-layout">
            <aside className="dbc-blueprint-summary-col">
              <section className="dbc-blueprint-card" data-testid="dbc-blueprint-project-summary">
                <div className="dbc-blueprint-project-head">
                  <strong className="dbc-blueprint-project-name" title={preview.name}>
                    {preview.name}
                  </strong>
                  <Badge className="mono dbc-blueprint-node-badge" title={ecuNode}>
                    {t('workflow.project.blueprintNode')}: {ecuNode}
                  </Badge>
                </div>
                <p
                  className="dbc-blueprint-dir mono"
                  title={displayPath(preview.directory)}
                  data-testid="dbc-blueprint-directory"
                >
                  {displayPath(preview.directory)}
                </p>
                <p className="dbc-blueprint-scale" data-testid="dbc-blueprint-scale">
                  {t('workflow.project.blueprintScale', {
                    channels: inspection.channels.length,
                    rxMessages: inspection.rxMessages,
                    rxSignals: inspection.rxSignals,
                    txMessages: inspection.txMessages,
                    txSignals: inspection.txSignals,
                  })}
                </p>
              </section>

              <section className="dbc-blueprint-card" data-testid="dbc-blueprint-channels">
                <h3 className="dbc-blueprint-section-title">
                  {t('workflow.project.blueprintChannels')}
                </h3>
                <ul className="dbc-blueprint-channel-list">
                  {inspection.channels.map((ch) => (
                    <li key={ch.sourceId} className="dbc-blueprint-channel-item">
                      <div className="dbc-blueprint-channel-main">
                        <strong className="dbc-blueprint-channel-name" title={ch.channelName}>
                          {ch.channelName}
                        </strong>
                        <span className="dbc-blueprint-channel-proto mono">
                          {ch.fdEnabled ? 'CAN FD' : 'CAN'} · {formatDbcChannelBitrate(ch)}
                        </span>
                      </div>
                      <span className="dbc-blueprint-channel-counts">
                        {t('workflow.project.blueprintChannelMeta', {
                          rx: ch.rxMessages,
                          tx: ch.txMessages,
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </aside>

            <section className="dbc-blueprint-rx-col" data-testid="dbc-blueprint-rx-section">
              <div className="dbc-blueprint-rx-head">
                <div className="dbc-blueprint-rx-title-row">
                  <h3 className="dbc-blueprint-section-title">
                    {t('workflow.project.blueprintRxTitle')}
                  </h3>
                  <span className="dbc-blueprint-rx-count" data-testid="dbc-blueprint-rx-count">
                    {t('workflow.project.blueprintRxCount', {
                      shown: filteredRxCandidates.length,
                      total: allRxCandidates.length,
                    })}
                  </span>
                </div>
                {c.dbcSelectedRxSignal ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={<X size={iconSize.inline - 2} aria-hidden="true" />}
                    data-testid="dbc-blueprint-rx-clear"
                    onClick={() => c.setDbcSelectedRxSignal?.(null)}
                  >
                    {t('workflow.project.blueprintRxClear')}
                  </Button>
                ) : null}
              </div>

              <div className="dbc-blueprint-rx-toolbar">
                <div className="dbc-blueprint-search-wrap">
                  <Search
                    size={iconSize.inline - 1}
                    className="dbc-blueprint-search-icon"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    className="dbc-blueprint-search-input"
                    data-testid="dbc-blueprint-rx-search"
                    aria-label={t('workflow.project.blueprintRxSearch')}
                    placeholder={t('workflow.project.blueprintRxSearch')}
                    value={rxQuery}
                    onChange={(event) => setRxQuery(event.target.value)}
                  />
                </div>
                <div className="dbc-blueprint-channel-select">
                  <SelectField
                    name="dbcBlueprintChannelFilter"
                    ariaLabel={t('workflow.project.blueprintRxChannelFilter')}
                    value={channelFilter}
                    onValueChange={setChannelFilter}
                    options={channelOptions}
                  />
                </div>
              </div>

              <div className="dbc-blueprint-rx-table-shell">
                <div className="dbc-blueprint-rx-cols-head" aria-hidden="true">
                  <span>{t('workflow.project.blueprintRxColSignal')}</span>
                  <span>{t('workflow.project.blueprintRxColChannel')}</span>
                  <span>{t('workflow.project.blueprintRxColFrame')}</span>
                  <span className="is-num">{t('workflow.project.blueprintRxColBits')}</span>
                  <span>{t('workflow.project.blueprintRxColUnit')}</span>
                </div>

                {allRxCandidates.length === 0 ? (
                  <div className="dbc-blueprint-rx-empty" data-testid="dbc-blueprint-rx-empty">
                    {t('workflow.project.blueprintRxEmpty')}
                  </div>
                ) : filteredRxCandidates.length === 0 ? (
                  <div className="dbc-blueprint-rx-empty" data-testid="dbc-blueprint-rx-no-match">
                    {t('workflow.project.blueprintRxNoMatch')}
                  </div>
                ) : (
                  <div
                    className="dbc-blueprint-rx-list"
                    role="listbox"
                    aria-label={t('workflow.project.blueprintRxTitle')}
                    data-testid="dbc-blueprint-rx-list"
                  >
                    {filteredRxCandidates.map((item) => {
                      const isSelected = selectedRxKey === item.key;
                      const bitsText = `${item.startBit} / ${item.bitLength} b`;
                      const frameText = `${item.messageName} · ${item.canIdHex}`;
                      return (
                        <Button
                          key={item.key}
                          type="button"
                          variant="ghost"
                          role="option"
                          aria-selected={isSelected}
                          className={`dbc-blueprint-rx-row${isSelected ? ' is-selected' : ''}`}
                          data-testid="dbc-blueprint-rx-row"
                          data-rx-channel={item.channelName}
                          data-rx-signal={item.signalName}
                          data-rx-can-id={item.canIdHex}
                          onClick={() => {
                            if (isSelected) {
                              c.setDbcSelectedRxSignal?.(null);
                            } else {
                              c.setDbcSelectedRxSignal?.({
                                channelName: item.channelName,
                                channelSourceId: item.channelSourceId,
                                messageName: item.messageName,
                                messageSourceId: item.messageSourceId,
                                canId: item.canId,
                                extended: item.extended,
                                signalName: item.signalName,
                                signalSourceId: item.signalSourceId,
                                startBit: item.startBit,
                                bitLength: item.bitLength,
                              });
                            }
                          }}
                        >
                          <span className="dbc-blueprint-rx-cell-signal" title={item.signalName}>
                            <span className="dbc-blueprint-rx-check" aria-hidden="true">
                              {isSelected ? <Check size={12} /> : null}
                            </span>
                            <span className="mono">{item.signalName}</span>
                          </span>
                          <span className="dbc-blueprint-rx-cell-channel" title={item.channelName}>
                            {item.channelName}
                          </span>
                          <span className="dbc-blueprint-rx-cell-frame mono" title={frameText}>
                            {frameText}
                          </span>
                          <span className="dbc-blueprint-rx-cell-bits mono" title={bitsText}>
                            {bitsText}
                          </span>
                          <span className="dbc-blueprint-rx-cell-unit" title={item.unit || '—'}>
                            {item.unit || '—'}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      ) : (
        <>
          <div className="preview-banner">
            <span className="preview-banner-main mono" title={projectTarget}>
              {projectTarget}
            </span>
          </div>
          <div className="preview-layout">
            <nav aria-label={t('workflow.project.files')}>
              {preview.files.map((file) => (
                <Button
                  key={file.path}
                  type="button"
                  variant="ghost"
                  aria-current={selectedFile?.path === file.path ? 'true' : undefined}
                  onClick={() => setProjectFile(file.path)}
                >
                  {file.path}
                </Button>
              ))}
            </nav>
            <section>
              {selectedFile ? (
                <TextSnapshot
                  key={selectedFile.path}
                  title={selectedFile.path}
                  titleText={selectedFile.path}
                  filePath={selectedFile.path}
                  text={selectedFile.contents}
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
        </>
      )}
    </Dialog>
  );
}

export function renderProjectPreview(
  c: ProjectPreviewController,
  locale: ReturnType<typeof useLocale>,
  projectFile: string,
  setProjectFile: (path: string) => void,
) {
  const { t, text } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  if (c.projectPreview) {
    if (c.projectPreviewKind === 'dbc' && c.dbcProjectPreview) {
      const previewKey = `${c.projectPreview.name}:${c.projectPreview.directory}:${c.dbcProjectPreview.request.ecuNode}`;
      return (
        <DbcProjectPreviewDialog
          key={previewKey}
          c={c}
          locale={locale}
          projectFile={projectFile}
          setProjectFile={setProjectFile}
        />
      );
    }
    const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : null;
    const preview = c.projectPreview;
    const selected = preview.files.find((file) => file.path === projectFile) ?? preview.files[0];
    const closePreview = () => {
      c.setProjectPreview(null);
      c.setDbcProjectPreview?.(null);
      c.setDbcSelectedRxSignal?.(null);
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
