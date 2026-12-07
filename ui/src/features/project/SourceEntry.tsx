import { useId, useState } from 'react';
import { Folder, FolderOpen, Settings } from 'lucide-react';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import type { Workbench } from '../../app/useWorkbench';
import { NoticeBanner } from '../../shared/ui/Dialog';
import { Disclosure, FileQueue } from '../../shared/ui/Primitives';
import { iconSize } from '../../shared/ui/icons';
import { CommandButton, CommandReasons, reasonIdFor } from '../../app/CommandActions';
import { commandById } from '../../app/commands';

type SourceEntryView = Workbench;

export function SourceEntry({
  controller: c,
  logo,
}: {
  controller: SourceEntryView;
  logo: string;
}) {
  const { t, text } = useLocale();
  const [recentFilter, setRecentFilter] = useState('');
  const openReason = c.actionReason('open');
  const createReason = c.actionReason('create');
  const saveAs = c.source === 'save-as';
  const reasonsId = useId();
  const entryCommands = [commandById(c, 'member'), commandById(c, 'ecu-package')];
  const reasonId = reasonIdFor(entryCommands, reasonsId, text);
  const recentAll = c.capabilities?.recentProjects ?? [];
  const query = recentFilter.trim().toLocaleLowerCase();
  const recent = recentAll.filter(
    (entry) =>
      !query ||
      entry.name.toLocaleLowerCase().includes(query) ||
      entry.path.toLocaleLowerCase().includes(query),
  );
  const release = c.projection?.release ?? c.capabilities?.ruleSetIdentity?.release ?? '';

  function removeImportPath(index: number) {
    const next = c.importPaths.filter((_, i) => i !== index);
    c.setImportPaths(next);
    c.setImportPathText(next.join('\n'));
  }

  const notice = c.notice ? (
    <NoticeBanner notice={c.notice} onDismiss={() => c.setNotice(null)} />
  ) : null;

  const actionsBar = (
    <div className="start-actions" role="toolbar" aria-label={t('editor.source.heading')}>
      <button
        type="button"
        aria-pressed={c.source === 'empty'}
        onClick={() => c.openProjectEntry('empty')}
      >
        {t('action.newProject')}
      </button>
      <button
        type="button"
        aria-pressed={c.source === 'import'}
        onClick={() => c.openProjectEntry('import')}
      >
        {t('action.importArxml')}
      </button>
      {c.workspace ? (
        <button type="button" aria-pressed={saveAs} onClick={() => c.openProjectEntry('save-as')}>
          {t('action.saveAs')}
        </button>
      ) : null}
      <span className="toolbar-separator" />
      {(['member', 'ecu-package'] as const).map((id) => (
        <CommandButton
          key={id}
          command={commandById(c, id)}
          reasonId={reasonId(commandById(c, id))}
        />
      ))}
    </div>
  );

  const formContent = (
    <section className="start-form-section">
      {c.source !== 'import' ? (
        <div className="form-fields">
          {saveAs ? (
            <p className="field-help">
              {t('editor.source.saveAsHelp', { name: c.workspace?.name ?? '' })}
            </p>
          ) : (
            <label>
              {t('editor.source.name')}
              <input
                value={c.projectName}
                onChange={(event) => c.setProjectName(event.target.value)}
                autoComplete="off"
              />
            </label>
          )}
          <label>
            {t('editor.source.directory')}
            <div className="path-picker">
              <input
                value={displayPath(c.projectDirectory)}
                readOnly
                aria-label={t('editor.source.directory')}
              />
              <button
                type="button"
                onClick={() => void c.chooseDirectory(c.setProjectDirectory)}
                disabled={!c.native || Boolean(c.busy)}
              >
                <FolderOpen size={iconSize.control} aria-hidden="true" />
                {t('action.browse')}
              </button>
            </div>
          </label>
          <div className="start-form-submit">
            <button
              className="primary-button"
              type="button"
              onClick={() => (saveAs ? void c.previewSaveAs() : c.createProject())}
              disabled={Boolean(saveAs ? c.actionReason('save') : createReason)}
            >
              {saveAs ? t('editor.source.previewSaveAs') : t('editor.source.previewFiles')}
            </button>
          </div>
          {saveAs ? (
            c.actionReason('save') ? (
              <p className="field-help">{text(c.actionReason('save'))}</p>
            ) : null
          ) : createReason ? (
            <p className="field-help">{text(createReason)}</p>
          ) : null}
          {notice}
        </div>
      ) : (
        <div className="form-fields">
          <div className="import-queue-head">
            <span className="import-queue-count">
              {t('editor.source.inputCount', { count: c.importPaths.length })}
            </span>
            <button
              type="button"
              onClick={() => void c.chooseFiles()}
              disabled={Boolean(openReason)}
            >
              {t('action.chooseArxml')}
            </button>
          </div>
          <FileQueue
            files={c.importPaths}
            formatPath={displayPath}
            removeLabel={(name) => t('editor.source.removeFile', { name })}
            onRemove={removeImportPath}
            emptyText={t('editor.source.noFiles')}
          />
          <Disclosure label={t('editor.source.pastePaths')}>
            <label>
              {t('editor.source.pathLines')}
              <textarea
                value={c.importPathText
                  .split(/(\r?\n)/)
                  .map(displayPath)
                  .join('')}
                rows={5}
                onChange={(event) => {
                  c.setImportPathText(event.target.value);
                  c.setImportPaths(
                    event.target.value
                      .split(/\r?\n/)
                      .map((path) => path.trim())
                      .filter(Boolean),
                  );
                }}
              />
            </label>
          </Disclosure>
          <div className="start-form-submit">
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(openReason) || !c.importPaths.length}
              onClick={c.importProject}
            >
              {t('action.import')}
            </button>
          </div>
          {openReason ? <p className="field-help">{text(openReason)}</p> : null}
          {notice}
        </div>
      )}
    </section>
  );

  // Pure Welcome Window when no workspace is open.
  if (!c.workspace) {
    return (
      <div className="welcome-window start-page" data-testid="welcome-window">
        <aside className="welcome-sidebar">
          <div className="welcome-brand">
            <img src={logo} width="30" height="30" alt="" />
            <div>
              <strong>{t('controller.app.title')}</strong>
              <span className="mono">{c.capabilities?.appVersion ?? '0.1.0'}</span>
            </div>
          </div>
          <nav className="welcome-nav" aria-label={t('editor.source.heading')}>
            <button
              type="button"
              className="ghost-button welcome-nav-item active"
              aria-current="page"
            >
              <Folder size={iconSize.inline} aria-hidden="true" />
              <span>{t('editor.source.projects')}</span>
            </button>
            <button
              type="button"
              className="ghost-button welcome-nav-item"
              onClick={() => c.setSettingsOpen(true)}
            >
              <Settings size={iconSize.inline} aria-hidden="true" />
              <span>{t('shell.settings.title')}</span>
            </button>
          </nav>
          {release ? <div className="welcome-foot mono">{release}</div> : null}
        </aside>
        <div className="welcome-main">
          <div className="welcome-toolbar">
            {recentAll.length ? (
              <input
                className="welcome-search"
                aria-label={t('editor.source.filterRecent')}
                placeholder={t('editor.source.filterRecent')}
                value={recentFilter}
                onChange={(event) => setRecentFilter(event.target.value)}
              />
            ) : (
              <span className="welcome-heading-text">{t('editor.source.intro')}</span>
            )}
            <div className="welcome-toolbar-actions">{actionsBar}</div>
          </div>
          <CommandReasons commands={entryCommands} id={reasonsId} className="welcome-reasons" />
          <div className="welcome-scroll">
            {recent.length ? (
              <section className="welcome-recent">
                <h2 className="settings-section-title">{t('editor.source.recent')}</h2>
                <ul className="recent-list">
                  {recent.map((entry) => {
                    const paths = entry.paths ?? [];
                    return (
                      <li key={`${entry.kind}:${entry.path}:${paths.join('|')}`}>
                        <button
                          type="button"
                          className="recent-row"
                          disabled={Boolean(openReason)}
                          onClick={() => void c.openRecentProject(entry)}
                        >
                          <span className="recent-row-main">
                            <strong>{entry.name}</strong>
                            <small className="mono">{displayPath(entry.path)}</small>
                          </span>
                          <span className="recent-row-kind mono">
                            {entry.kind === 'manifest' ? 'PROJECT' : `${paths.length || 1} ARXML`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
            <div className="welcome-form-wrap">{formContent}</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="start-page">
      <header>
        <h1>{t('editor.source.heading')}</h1>
        <p>{t('editor.source.retained')}</p>
      </header>
      <div className="start-layout">
        {actionsBar}
        <CommandReasons commands={entryCommands} id={reasonsId} />
        {formContent}
      </div>
    </div>
  );
}
