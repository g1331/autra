import { message, useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import { useId } from 'react';
import type { Appearance, ExecutionTools, UpdateChannel } from '../../ipc/types';
import type { Workbench } from '../../app/useWorkbench';
import { CopyText, Dialog, NoticeBanner } from '../../shared/ui/Dialog';
import { Tabs, tabPanelProps } from '../project/Tabs';
import { CommandButton, CommandReasons } from '../../app/CommandActions';
import { commandById } from '../../app/commands';

export const settingsFields = [
  'appearanceDraft',
  'applicationPreview',
  'busy',
  'cancelOperation',
  'capabilities',
  'catalogConfirmation',
  'changePreview',
  'checkForUpdate',
  'chooseBinary',
  'commands',
  'configureAppearance',
  'configureLanguage',
  'configureTools',
  'configureUpdateChannel',
  'generationPreview',
  'guard',
  'handoffImportOpen',
  'installUpdate',
  'integrationPreview',
  'languageDraft',
  'languageSaving',
  'native',
  'projectPreview',
  'projection',
  'removeDefinitionCatalog',
  'savePreview',
  'savedLanguage',
  'setAppearanceDraft',
  'setLanguageDraft',
  'setSettingsCategory',
  'setSettingsNotice',
  'setSettingsOpen',
  'setToolDraft',
  'setToolErrors',
  'setUpdateChannelDraft',
  'settingsCategory',
  'settingsNotice',
  'settingsOpen',
  'toolDraft',
  'toolErrors',
  'updateChannelDraft',
  'updateCheck',
  'updateChecking',
  'updateInstalling',
  'updateNotice',
] as const satisfies readonly (keyof Workbench)[];
type SettingsView = Pick<Workbench, (typeof settingsFields)[number]>;

const toolLabels: { key: keyof ExecutionTools; label: string }[] = [
  { key: 'compiler', label: 'shell.settings.compiler' },
  { key: 'objdump', label: 'shell.settings.objdump' },
  { key: 'git', label: 'shell.settings.git' },
  { key: 'python', label: 'shell.settings.python' },
];

export function SettingsPage({ controller: c }: { controller: SettingsView }) {
  const { t, text } = useLocale();
  const category = c.settingsCategory;
  const setCategory = c.setSettingsCategory;
  const reasonsId = useId();
  const acceptDefinitions = commandById(c, 'accept-definitions');
  if (
    !c.settingsOpen ||
    c.guard ||
    c.catalogConfirmation ||
    c.changePreview ||
    c.savePreview ||
    c.integrationPreview ||
    c.projectPreview ||
    c.generationPreview ||
    c.applicationPreview ||
    c.handoffImportOpen
  )
    return null;
  const locked = Boolean(c.busy) || c.languageSaving || !c.native;
  function close() {
    c.setAppearanceDraft(c.capabilities?.appearance ?? 'system');
    c.setLanguageDraft(c.savedLanguage);
    c.setUpdateChannelDraft(c.capabilities?.updateChannel ?? 'stable');
    c.setToolDraft(
      c.capabilities?.configuredExecutionTools ?? {
        compiler: '',
        objdump: '',
        git: '',
        python: '',
      },
    );
    c.setSettingsNotice(null);
    c.setToolErrors({});
    c.setSettingsOpen(false);
  }
  const identity = c.projection?.ruleSetIdentity ?? c.capabilities?.ruleSetIdentity;
  return (
    <Dialog
      title={t('shell.settings.title')}
      className="settings-dialog"
      busy={c.busy ?? (c.languageSaving ? message('activity.saveLanguage') : null)}
      onCancelBusy={c.busy ? c.cancelOperation : undefined}
      onClose={close}
      footer={
        <>
          <div className="settings-result">
            {c.settingsNotice ? <NoticeBanner notice={c.settingsNotice} /> : null}
          </div>
          <button type="button" onClick={close} disabled={Boolean(c.busy) || c.languageSaving}>
            {t('action.cancel')}
          </button>
          {/* One primary per category: saving commits only the visible category. */}
          {category === 'appearance' ? (
            <button
              className="primary-button"
              type="button"
              disabled={locked}
              onClick={() => void c.configureAppearance()}
            >
              {t('action.saveAppearance')}
            </button>
          ) : category === 'language' ? (
            <button
              className="primary-button"
              type="button"
              disabled={Boolean(c.busy) || c.languageSaving}
              aria-busy={c.languageSaving}
              onClick={() => void c.configureLanguage()}
            >
              {t('action.saveLanguage')}
            </button>
          ) : category === 'tools' ? (
            <button
              className="primary-button"
              type="button"
              disabled={locked}
              onClick={() => void c.configureTools()}
            >
              {t('action.saveTools')}
            </button>
          ) : category === 'updates' ? (
            <button
              className="primary-button"
              type="button"
              disabled={locked || c.updateInstalling}
              onClick={() => void c.configureUpdateChannel()}
            >
              {t('action.saveUpdateChannel')}
            </button>
          ) : null}
        </>
      }
    >
      <div className="settings-layout">
        <Tabs
          id="settings"
          orientation="vertical"
          label={t('shell.settings.categories')}
          selected={category}
          onSelect={setCategory}
          items={[
            { key: 'appearance', label: t('shell.settings.appearance') },
            { key: 'language', label: t('shell.settings.language') },
            { key: 'definitions', label: t('shell.settings.definitions') },
            { key: 'tools', label: t('shell.settings.tools') },
            { key: 'updates', label: t('shell.settings.updates') },
          ]}
        />
        <div className="settings-content" {...tabPanelProps('settings', category)}>
          {c.capabilities?.settingsError ? (
            <p className="error-text" role="alert">
              {text(c.capabilities.settingsError)}
            </p>
          ) : null}
          {c.capabilities?.settingsNotice ? (
            <p className="warning-text">{text(c.capabilities.settingsNotice)}</p>
          ) : null}
          <section hidden={category !== 'appearance'}>
            <h3>{t('shell.settings.appearance')}</h3>
            <p>{t('shell.settings.previewHelp')}</p>
            <div className="form-fields">
              <label>
                {t('shell.settings.theme')}
                <select
                  aria-label={t('shell.settings.theme')}
                  value={c.appearanceDraft}
                  onChange={(event) => c.setAppearanceDraft(event.target.value as Appearance)}
                >
                  <option value="light">{t('shell.settings.light')}</option>
                  <option value="dark">{t('shell.settings.dark')}</option>
                  <option value="system">{t('shell.settings.system')}</option>
                </select>
              </label>
            </div>
          </section>
          <section hidden={category !== 'language'}>
            <div className="form-fields">
              <label>
                {t('shell.settings.language')}
                <select
                  name="language"
                  aria-label={t('shell.settings.language')}
                  value={c.languageDraft}
                  disabled={Boolean(c.busy) || c.languageSaving}
                  onChange={(event) =>
                    c.setLanguageDraft(event.target.value as typeof c.languageDraft)
                  }
                >
                  <option value="system">{t('shell.settings.system')}</option>
                  <option value="zh-CN">{t('shell.settings.chinese')}</option>
                  <option value="en">{t('shell.settings.english')}</option>
                </select>
              </label>
            </div>
          </section>
          <section hidden={category !== 'definitions'}>
            <h3>{t('shell.settings.rules')}</h3>
            {c.capabilities?.ruleError ? (
              <p className="notice error" role="alert">
                {text(c.capabilities.ruleError)}
                {t('shell.settings.ruleRemedy')}
              </p>
            ) : null}
            {identity ? (
              <dl className="property-list">
                <div>
                  <dt>{t('shell.settings.release')}</dt>
                  <dd>{identity.release}</dd>
                </div>
                <div>
                  <dt>{t('shell.settings.ruleVersion')}</dt>
                  <dd>{identity.rulesVersion}</dd>
                </div>
                <div>
                  <dt>{t('shell.settings.sha')}</dt>
                  <dd className="mono path-text copy-value">
                    <span>{identity.sha256}</span>
                    <CopyText text={identity.sha256} />
                  </dd>
                </div>
              </dl>
            ) : (
              <p>{t('shell.settings.noIdentity')}</p>
            )}
            <details>
              <summary>{t('shell.settings.coverage')}</summary>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('shell.settings.scope')}</th>
                      <th>{t('shell.settings.subject')}</th>
                      <th>{t('shell.settings.coverageColumn')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(c.capabilities?.ruleCoverage ?? []).map((coverage) => (
                      <tr key={coverage.ruleId}>
                        <td>
                          {coverage.scope}
                          <br />
                          {coverage.ruleId}
                        </td>
                        <td>{coverage.subjects.join(t('shell.listSeparator'))}</td>
                        <td>
                          {coverage.supported
                            ? t('shell.settings.supported')
                            : t('shell.settings.unsupported')}
                          <small>{text(coverage.reason)}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <h3>{t('shell.settings.extensions')}</h3>
            <p>{t('shell.settings.extensionHelp')}</p>
            <CommandButton command={acceptDefinitions} reasonId={`${reasonsId}-0`} />
            <CommandReasons commands={[acceptDefinitions]} id={reasonsId} />
            {(c.projection?.acceptedExtensionDefinitions ?? []).map((identity) => (
              <section className="catalog-row" key={identity.catalogId}>
                <strong>{identity.catalogId}</strong>
                <span>
                  {identity.release} · {identity.version}
                </span>
                <p className="mono path-text">{identity.sha256}</p>
                <CopyText text={JSON.stringify(identity, null, 2)} label={t('action.copy')} />
                <button
                  type="button"
                  className="danger-button"
                  disabled={locked}
                  onClick={() => void c.removeDefinitionCatalog(identity.catalogId)}
                >
                  {t('action.removeDefinitions')}
                </button>
              </section>
            ))}
            {c.projection?.extensionDefinitions.map((extension) => (
              <details key={extension.identity.catalogId}>
                <summary>
                  {extension.identity.catalogId} ·{' '}
                  {extension.available
                    ? t('shell.settings.available')
                    : t('shell.settings.unavailable')}
                </summary>
                <p className="mono path-text">
                  {t('shell.settings.source', {
                    source: extension.source ?? t('shell.settings.noSource'),
                  })}
                </p>
                <p>{text(extension.reason)}</p>
                <h3>{t('shell.settings.consumers')}</h3>
                {extension.consumers.length ? (
                  <ul>
                    {extension.consumers.map((consumer) => (
                      <li key={consumer} className="mono path-text">
                        {consumer}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t('shell.settings.noConsumers')}</p>
                )}
                <CopyText text={JSON.stringify(extension, null, 2)} label={t('action.copy')} />
              </details>
            ))}
            {c.projection?.dirty ? (
              <p className="warning-text">{t('shell.settings.unsaved')}</p>
            ) : null}
          </section>
          <section hidden={category !== 'tools'}>
            <h3>{t('shell.settings.savedTools')}</h3>
            <p>{t('shell.settings.toolsHelp')}</p>
            {c.capabilities?.toolError ? (
              // Missing tools only limit build and host verification; this is guidance, not a failure.
              <p className="notice info">
                {t('shell.settings.toolMissing', { detail: text(c.capabilities.toolError) })}
              </p>
            ) : null}
            <div className="form-fields">
              {toolLabels.map(({ key, label }) => (
                <label key={key}>
                  {t(label)}
                  <div className="path-picker">
                    <input
                      aria-label={t(label)}
                      value={displayPath(c.toolDraft[key])}
                      disabled={locked}
                      aria-invalid={Boolean(c.toolErrors[key])}
                      aria-describedby={c.toolErrors[key] ? `tool-error-${key}` : undefined}
                      onChange={(event) => {
                        c.setToolDraft({ ...c.toolDraft, [key]: event.target.value });
                        if (c.toolErrors[key])
                          c.setToolErrors({ ...c.toolErrors, [key]: undefined });
                      }}
                    />
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() =>
                        void c.chooseBinary((path) => {
                          c.setToolDraft((previous) => ({ ...previous, [key]: path }));
                          c.setToolErrors((previous) => ({ ...previous, [key]: undefined }));
                        })
                      }
                    >
                      {t('action.browse')}
                    </button>
                  </div>
                  {c.toolErrors[key] ? (
                    <p id={`tool-error-${key}`} className="field-error">
                      {text(c.toolErrors[key])}
                    </p>
                  ) : null}
                </label>
              ))}
            </div>
            <h3>{t('shell.settings.effectiveTools')}</h3>
            <dl className="property-list">
              {toolLabels.map(({ key, label }) => (
                <div key={key}>
                  <dt>{t(label)}</dt>
                  <dd className="mono path-text">
                    {displayPath(
                      c.capabilities?.executionTools?.[key] ?? t('shell.settings.noTool'),
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <h3>{t('shell.settings.environment')}</h3>
            {c.capabilities?.environmentOverrides.length ? (
              <ul>
                {c.capabilities.environmentOverrides.map((entry) => (
                  <li key={entry} className="mono path-text">
                    {entry}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t('shell.settings.noEnvironment')}</p>
            )}
          </section>
          <section hidden={category !== 'updates'}>
            <h3>{t('shell.settings.updates')}</h3>
            <p>{t('shell.settings.updatesHelp')}</p>
            <dl className="property-list">
              <div>
                <dt>{t('shell.settings.currentVersion')}</dt>
                <dd className="mono">{c.capabilities?.appVersion ?? '0.1.0'}</dd>
              </div>
              <div>
                <dt>{t('shell.settings.updateChannel')}</dt>
                <dd>
                  {(c.capabilities?.updateChannel ?? 'stable') === 'nightly'
                    ? t('shell.settings.channelNightly')
                    : t('shell.settings.channelStable')}
                </dd>
              </div>
            </dl>
            <div className="form-fields">
              <label>
                {t('shell.settings.updateChannel')}
                <select
                  aria-label={t('shell.settings.updateChannel')}
                  value={c.updateChannelDraft}
                  disabled={locked || c.updateInstalling}
                  onChange={(event) => c.setUpdateChannelDraft(event.target.value as UpdateChannel)}
                >
                  <option value="stable">{t('shell.settings.channelStable')}</option>
                  <option value="nightly">{t('shell.settings.channelNightly')}</option>
                </select>
              </label>
            </div>
            <div className="settings-actions">
              <button
                type="button"
                disabled={locked || c.updateChecking || c.updateInstalling}
                aria-busy={c.updateChecking}
                onClick={() => void c.checkForUpdate()}
              >
                {c.updateChecking ? t('activity.checkUpdates') : t('action.checkUpdates')}
              </button>
              {c.updateCheck?.available ? (
                <button
                  type="button"
                  disabled={locked || c.updateInstalling}
                  aria-busy={c.updateInstalling}
                  onClick={() => void c.installUpdate()}
                >
                  {c.updateInstalling ? t('activity.installUpdate') : t('action.installUpdate')}
                </button>
              ) : null}
            </div>
            {c.updateNotice ? <NoticeBanner notice={c.updateNotice} /> : null}
            {c.updateCheck?.available && c.updateCheck.version ? (
              <dl className="property-list">
                <div>
                  <dt>{t('shell.settings.availableVersion')}</dt>
                  <dd className="mono">{c.updateCheck.version}</dd>
                </div>
                {c.updateCheck.notes ? (
                  <div>
                    <dt>{t('shell.settings.releaseNotes')}</dt>
                    <dd>{c.updateCheck.notes}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </section>
        </div>
      </div>
    </Dialog>
  );
}
