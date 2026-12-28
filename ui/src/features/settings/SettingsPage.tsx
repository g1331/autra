import { isMessage, message, useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Download, ExternalLink, FolderOpen, Shield, Sun, Wrench } from 'lucide-react';
import type { ExecutionTools, UpdateChannel, UpdateProgressEvent } from '../../ipc/types';
import type { Workbench } from '../../app/useWorkbench';
import { CopyText, Dialog, NoticeBanner } from '../../shared/ui/Dialog';
import { CopyInline, Disclosure, KeyValueList, KeyValueRow } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { Banner, Button, Section } from '../../shared/ui';
import { Tabs, tabPanelProps } from '../project/Tabs';
import { projectNeedsSave } from '../project/state';
import { CommandButton, CommandReasons } from '../../app/CommandActions';
import { commandById } from '../../app/commands';
import { FALLBACK_APP_VERSION } from '../../app/appVersion';
import { DEFAULT_UI_ZOOM_PERCENT, sanitizeUiZoomPercent, UI_ZOOM_PRESETS } from '../../app/uiZoom';
import { iconSize } from '../../shared/ui/icons';
import { AppearancePanel } from './AppearancePanel';
import { normalizeToolDraft } from './state';
import { ToolchainDoctorPanel, buildDraftOverrides } from './ToolchainDoctorPanel';
import {
  computeProgressPercent,
  formatReleaseDate,
  formatUpdateTelemetry,
  parseInlineSegments,
  parseReleaseNotes,
  updatePhaseLabelKey,
} from './updateFormat';

type SettingsView = Workbench;

const toolLabels: { key: keyof ExecutionTools; label: string }[] = [
  { key: 'compiler', label: 'shell.settings.compiler' },
  { key: 'objdump', label: 'shell.settings.objdump' },
  { key: 'git', label: 'shell.settings.git' },
  { key: 'python', label: 'shell.settings.python' },
  { key: 'cmake', label: 'shell.settings.cmake' },
  { key: 'ninja', label: 'shell.settings.ninja' },
];

const SETTINGS_BUSY_KEYS = new Set([
  'activity.saveTools',
  'activity.saveAppearance',
  'activity.saveUpdateChannel',
  'activity.saveStartup',
  'activity.acceptDefinitions',
  'activity.removeDefinitions',
  'activity.saveLanguage',
]);

function ReleaseNotesInline({ text }: { text: string }) {
  return (
    <>
      {parseInlineSegments(text).map((segment, index) => {
        if (segment.kind === 'code') return <code key={index}>{segment.text}</code>;
        if (segment.kind === 'strong') return <strong key={index}>{segment.text}</strong>;
        return <Fragment key={index}>{segment.text}</Fragment>;
      })}
    </>
  );
}

function ReleaseNotesContent({ notes }: { notes: string }) {
  const blocks = parseReleaseNotes(notes);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          return (
            <h5 key={index} className="release-notes-heading">
              <ReleaseNotesInline text={block.text} />
            </h5>
          );
        }
        if (block.kind === 'list') {
          return (
            <ul key={index} className="release-notes-list">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <ReleaseNotesInline text={item} />
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="release-notes-paragraph">
            {block.lines.map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 ? <br /> : null}
                <ReleaseNotesInline text={line} />
              </Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}

function UpdateProgressPanel({ progress }: { progress: UpdateProgressEvent }) {
  const { t } = useLocale();
  const phaseLabel = t(updatePhaseLabelKey(progress.phase));
  const percent =
    progress.phase === 'verifyingAndInstalling' || progress.phase === 'restarting'
      ? 100
      : progress.phase === 'downloading'
        ? computeProgressPercent(progress.downloadedBytes, progress.totalBytes)
        : null;
  const telemetry = formatUpdateTelemetry(progress, t);
  const determinate = percent !== null;

  return (
    <div
      className="settings-update-progress"
      data-testid="update-progress"
      data-phase={progress.phase}
    >
      <div className="update-progress-head">
        <span
          className="update-progress-phase"
          data-testid="update-progress-phase"
          role="status"
          aria-live="polite"
        >
          {phaseLabel}
        </span>
        {determinate ? (
          <span className="mono update-progress-percent" data-testid="update-progress-percent">
            {percent}%
          </span>
        ) : null}
      </div>
      <div
        className={`update-progress-track${determinate ? '' : ' is-indeterminate'}`}
        role="progressbar"
        aria-label={phaseLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(determinate ? { 'aria-valuenow': percent } : {})}
      >
        <div
          className={`update-progress-fill${determinate ? '' : ' is-indeterminate'}`}
          style={
            { '--update-progress-width': determinate ? `${percent}%` : '38%' } as CSSProperties
          }
        />
      </div>
      {telemetry ? (
        <div className="mono update-progress-meta" data-testid="update-progress-telemetry">
          {telemetry}
        </div>
      ) : null}
    </div>
  );
}

const SETTINGS_NARROW_BREAKPOINT_PX = 740;
const SETTINGS_NARROW_MEDIA_QUERY = `(max-width: ${SETTINGS_NARROW_BREAKPOINT_PX}px)`;

function readCompactSettingsLayout(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(SETTINGS_NARROW_MEDIA_QUERY).matches;
  }
  return window.innerWidth <= SETTINGS_NARROW_BREAKPOINT_PX;
}

function useSettingsTabOrientation(): 'horizontal' | 'vertical' {
  const [compact, setCompact] = useState(readCompactSettingsLayout);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setCompact(readCompactSettingsLayout());
    sync();
    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(SETTINGS_NARROW_MEDIA_QUERY)
        : null;
    if (mq) {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', sync);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(sync);
      }
    }
    window.addEventListener('resize', sync);
    return () => {
      if (mq) {
        if (typeof mq.removeEventListener === 'function') {
          mq.removeEventListener('change', sync);
        } else if (typeof mq.removeListener === 'function') {
          mq.removeListener(sync);
        }
      }
      window.removeEventListener('resize', sync);
    };
  }, []);

  return compact ? 'horizontal' : 'vertical';
}

export function SettingsPage({ controller: c }: { controller: SettingsView }) {
  const { t, text, language } = useLocale();
  const category = c.settingsCategory;
  const setCategory = c.setSettingsCategory;
  const tabOrientation = useSettingsTabOrientation();
  const reasonsId = useId();
  const [highlightedTool, setHighlightedTool] = useState<keyof ExecutionTools | null>(null);
  const acceptDefinitions = commandById(c, 'accept-definitions');
  const { settingsOpen, native, doctorReport, doctorChecking, runToolchainDoctor } = c;
  const autoCheckedRef = useRef(false);

  useEffect(() => {
    if (!settingsOpen || category !== 'tools') {
      autoCheckedRef.current = false;
      return;
    }
    if (
      native &&
      !doctorReport &&
      !doctorChecking &&
      !autoCheckedRef.current &&
      typeof runToolchainDoctor === 'function'
    ) {
      autoCheckedRef.current = true;
      void runToolchainDoctor(null);
    }
  }, [settingsOpen, category, native, doctorReport, doctorChecking, runToolchainDoctor]);

  const draftOverrides = buildDraftOverrides(c.toolDraft, c.capabilities?.configuredExecutionTools);

  function locateToolField(field: keyof ExecutionTools) {
    setHighlightedTool(field);
    const input = document.getElementById(`settings-tool-${field}`);
    if (input instanceof HTMLInputElement) {
      if (typeof input.scrollIntoView === 'function') {
        const reducedMotion =
          document.documentElement.dataset.reducedMotion === 'true' ||
          Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        input.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
      }
      input.focus();
      input.select();
    }
  }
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
  const isSettingsBusy =
    c.languageSaving || (isMessage(c.busy) && SETTINGS_BUSY_KEYS.has(c.busy.key));
  const externalBusy = Boolean(c.busy) && !isSettingsBusy;
  const languageChanged = c.languageDraft !== c.savedLanguage;
  const persistentLockedReason = !c.native
    ? t('shell.reason.desktop')
    : externalBusy && c.busy
      ? text(c.busy)
      : undefined;
  const updateLockedReason =
    persistentLockedReason ?? (c.updateInstalling ? t('activity.installUpdate') : undefined);
  const settingsBusyText = isSettingsBusy
    ? text(c.busy ?? message('activity.saveLanguage'))
    : undefined;
  const settingsBusyReasonId = isSettingsBusy ? `${reasonsId}-settings-busy` : undefined;

  function close() {
    c.setLanguageDraft(c.savedLanguage);
    c.setUpdateChannelDraft(c.capabilities?.updateChannel ?? 'stable');
    c.setToolDraft(normalizeToolDraft(c.capabilities?.configuredExecutionTools));
    c.setSettingsNotice(null);
    c.setToolErrors({});
    c.resetDraftDiagnostics?.();
    c.setSettingsOpen(false);
  }

  const identity = c.projection?.ruleSetIdentity ?? c.capabilities?.ruleSetIdentity;
  const coverage = c.capabilities?.ruleCoverage ?? [];
  const envOverrides = c.capabilities?.environmentOverrides ?? [];
  const isReadonlyTab = category === 'definitions';
  const showCloseOnly =
    isReadonlyTab || externalBusy || (category === 'appearance' && !languageChanged);
  const saveLanguageDisabled = Boolean(c.busy) || c.languageSaving;

  const hasUnsavedProjectChanges = Boolean(c.workspace && (c.unapplied || projectNeedsSave(c)));
  const checkUpdateBlockedReason = !c.native ? t('shell.reason.desktop') : '';
  const installUpdateBlockedReason = !c.native
    ? t('shell.reason.desktop')
    : hasUnsavedProjectChanges
      ? t('shell.settings.saveProjectToUpdate')
      : Boolean(c.busy) || c.languageSaving
        ? t('shell.settings.busyUpdateHint')
        : '';
  const visibleUpdateBlockedReason =
    checkUpdateBlockedReason || (c.updateCheck?.available ? installUpdateBlockedReason : '');
  const checkUpdateDisabled =
    Boolean(checkUpdateBlockedReason) || c.updateChecking || c.updateInstalling;
  const installUpdateDisabled =
    Boolean(installUpdateBlockedReason) || c.updateChecking || c.updateInstalling;
  const formattedPubDate = formatReleaseDate(c.updateCheck?.pubDate, language);
  const activeUpdateProgress: UpdateProgressEvent | null =
    c.updateProgress && c.updateProgress.phase !== 'failed'
      ? c.updateProgress
      : c.updateInstalling
        ? {
            phase: 'checking',
            version: c.updateCheck?.version ?? null,
            downloadedBytes: 0,
            totalBytes: null,
            bytesPerSecond: null,
            error: null,
          }
        : null;

  return (
    <Dialog
      title={t('shell.settings.title')}
      className="settings-dialog"
      busy={isSettingsBusy ? (c.busy ?? message('activity.saveLanguage')) : null}
      onCancelBusy={isSettingsBusy && c.busy ? c.cancelOperation : undefined}
      onClose={close}
      footer={
        <>
          <div className="settings-result">
            {c.settingsNotice ? (
              <NoticeBanner notice={c.settingsNotice} />
            ) : externalBusy && c.busy ? (
              <span className="settings-busy-readonly" data-testid="settings-external-busy-hint">
                {t('shell.settings.externalBusyHint', { operation: text(c.busy) })}
              </span>
            ) : null}
          </div>
          {settingsBusyText ? (
            <span id={settingsBusyReasonId} className="visually-hidden">
              {settingsBusyText}
            </span>
          ) : null}
          <Button
            variant="secondary"
            onClick={close}
            disabled={isSettingsBusy}
            aria-describedby={settingsBusyReasonId}
          >
            {showCloseOnly ? t('action.close') : t('action.cancel')}
          </Button>
          {/* One primary per editable category: appearance applies immediately; language still confirms. */}
          {category === 'appearance' ? (
            languageChanged ? (
              <Button
                variant="primary"
                className="primary-button"
                disabled={saveLanguageDisabled}
                busy={c.languageSaving}
                aria-describedby={isSettingsBusy ? settingsBusyReasonId : undefined}
                disabledReason={
                  saveLanguageDisabled && !isSettingsBusy && c.busy ? text(c.busy) : undefined
                }
                onClick={() => void c.configureLanguage()}
              >
                {t('action.saveLanguage')}
              </Button>
            ) : null
          ) : category === 'tools' ? (
            <Button
              variant="primary"
              className="primary-button"
              disabled={locked}
              aria-describedby={isSettingsBusy ? settingsBusyReasonId : undefined}
              disabledReason={locked ? persistentLockedReason : undefined}
              onClick={() => void c.configureTools()}
            >
              {t('action.saveTools')}
            </Button>
          ) : category === 'updates' ? (
            <Button
              variant="primary"
              className="primary-button"
              disabled={locked || c.updateInstalling}
              aria-describedby={isSettingsBusy ? settingsBusyReasonId : undefined}
              disabledReason={locked || c.updateInstalling ? updateLockedReason : undefined}
              onClick={() => void c.configureUpdateChannel()}
            >
              {t('action.saveUpdateChannel')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="settings-layout">
        <div className="settings-sidebar">
          <Tabs
            id="settings"
            orientation={tabOrientation}
            label={t('shell.settings.categories')}
            selected={category}
            onSelect={setCategory}
            items={[
              {
                key: 'appearance',
                label: (
                  <>
                    <Sun size={iconSize.inline} aria-hidden="true" />
                    <span>{t('shell.settings.appearance')}</span>
                  </>
                ),
              },
              {
                key: 'definitions',
                label: (
                  <>
                    <Shield size={iconSize.inline} aria-hidden="true" />
                    <span>{t('shell.settings.definitions')}</span>
                  </>
                ),
              },
              {
                key: 'tools',
                label: (
                  <>
                    <Wrench size={iconSize.inline} aria-hidden="true" />
                    <span>{t('shell.settings.tools')}</span>
                  </>
                ),
              },
              {
                key: 'updates',
                label: (
                  <>
                    <Download size={iconSize.inline} aria-hidden="true" />
                    <span>{t('shell.settings.updates')}</span>
                    {c.updateCheck?.available ? (
                      <span className="settings-tab-dot" aria-hidden="true" />
                    ) : null}
                  </>
                ),
              },
            ]}
          />
        </div>
        <div className="settings-content stage-reading" {...tabPanelProps('settings', category)}>
          {c.capabilities?.settingsError ? (
            <Banner tone="error" className="settings-error-banner">
              {text(c.capabilities.settingsError)}
            </Banner>
          ) : null}
          <section hidden={category !== 'appearance'}>
            <h3 className="settings-section-title">{t('shell.settings.appearance')}</h3>
            <AppearancePanel />
            <KeyValueList>
              <KeyValueRow label={t('shell.settings.language')}>
                <SelectField
                  name="language"
                  ariaLabel={t('shell.settings.language')}
                  value={c.languageDraft}
                  disabled={Boolean(c.busy) || c.languageSaving}
                  onValueChange={(next) => c.setLanguageDraft(next as typeof c.languageDraft)}
                  options={[
                    { value: 'system', label: t('shell.settings.system') },
                    { value: 'zh-CN', label: t('shell.settings.chinese') },
                    { value: 'en', label: t('shell.settings.english') },
                  ]}
                />
              </KeyValueRow>
              <KeyValueRow
                label={t('shell.settings.uiZoom')}
                helpLabel={t('shell.settings.uiZoomHelpLabel')}
                helpContent={t('shell.settings.uiZoomHelp')}
                helpTestId="settings-ui-zoom-help"
              >
                <SelectField
                  name="uiZoom"
                  ariaLabel={t('shell.settings.uiZoom')}
                  value={String(sanitizeUiZoomPercent(c.uiZoom))}
                  onValueChange={(next) => c.setUiZoom?.(sanitizeUiZoomPercent(next))}
                  options={UI_ZOOM_PRESETS.map((percent) => ({
                    value: String(percent),
                    label:
                      percent === DEFAULT_UI_ZOOM_PERCENT
                        ? t('shell.settings.uiZoomDefault', { percent })
                        : `${percent}%`,
                  }))}
                />
              </KeyValueRow>
            </KeyValueList>
            <Section className="settings-subsection settings-startup-section">
              <h3 className="settings-section-title">{t('shell.settings.startup')}</h3>
              <KeyValueList>
                <KeyValueRow
                  label={t('shell.settings.startupRestore')}
                  hint={t('shell.settings.autoReopenHelp')}
                  hintKey="shell.settings.autoReopenHelp"
                >
                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      checked={c.capabilities?.autoReopenLastProject ?? true}
                      disabled={locked}
                      onChange={(event) =>
                        void c.configureAutoReopenLastProject(event.target.checked)
                      }
                    />
                    {t('shell.settings.autoReopenLastProject')}
                  </label>
                </KeyValueRow>
              </KeyValueList>
            </Section>
          </section>

          <section hidden={category !== 'definitions'}>
            <h3 className="settings-section-title">{t('shell.settings.rules')}</h3>
            {c.capabilities?.ruleError ? (
              <Banner tone="error" className="settings-rule-banner">
                {text(c.capabilities.ruleError)}
                {t('shell.settings.ruleRemedy')}
              </Banner>
            ) : null}
            {identity ? (
              <KeyValueList>
                <KeyValueRow label={t('shell.settings.release')}>
                  <span className="mono settings-value-strong">{identity.release}</span>
                </KeyValueRow>
                <KeyValueRow label={t('shell.settings.ruleVersion')}>
                  <span className="mono">{identity.rulesVersion}</span>
                </KeyValueRow>
                <KeyValueRow label={t('shell.settings.sha')}>
                  <CopyInline value={identity.sha256} />
                </KeyValueRow>
              </KeyValueList>
            ) : (
              <p
                className="field-help"
                data-copy-role="standing"
                data-copy-key="shell.settings.noIdentity"
              >
                {t('shell.settings.noIdentity')}
              </p>
            )}
            <Disclosure
              label={t('shell.settings.coverage')}
              meta={coverage.length ? String(coverage.length) : undefined}
            >
              <div className="table-wrap">
                <table className="settings-table">
                  <thead>
                    <tr>
                      <th>{t('shell.settings.scope')}</th>
                      <th>{t('shell.settings.subject')}</th>
                      <th>{t('shell.settings.coverageColumn')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coverage.map((entry) => (
                      <tr key={entry.ruleId}>
                        <td className="mono">
                          {entry.scope}
                          <small>{entry.ruleId}</small>
                        </td>
                        <td>{entry.subjects.join(t('shell.listSeparator'))}</td>
                        <td>
                          {entry.supported
                            ? t('shell.settings.supported')
                            : t('shell.settings.unsupported')}
                          <small>{text(entry.reason)}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Disclosure>

            <Section className="settings-subsection">
              <h3 className="settings-section-title">{t('shell.settings.extensions')}</h3>
              <KeyValueList>
                <KeyValueRow
                  label={t('shell.settings.extensions')}
                  hint={t('shell.settings.extensionHelp')}
                  hintKey="shell.settings.extensionHelp"
                >
                  <CommandButton command={acceptDefinitions} reasonId={`${reasonsId}-0`} />
                </KeyValueRow>
              </KeyValueList>
              <CommandReasons commands={[acceptDefinitions]} id={reasonsId} />
              {(c.projection?.acceptedExtensionDefinitions ?? []).map((ext) => (
                <section className="catalog-row" key={ext.catalogId}>
                  <div className="catalog-row-head">
                    <strong>{ext.catalogId}</strong>
                    <span className="mono secondary">
                      {ext.release} · {ext.version}
                    </span>
                  </div>
                  <div className="catalog-row-actions">
                    <CopyInline
                      value={JSON.stringify(ext, null, 2)}
                      display={
                        ext.sha256.length > 24
                          ? `${ext.sha256.slice(0, 10)}…${ext.sha256.slice(-8)}`
                          : ext.sha256
                      }
                      label={t('action.copy')}
                      title={ext.sha256}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      className="settings-danger-btn"
                      disabled={locked || c.updateInstalling}
                      aria-describedby={isSettingsBusy ? settingsBusyReasonId : undefined}
                      disabledReason={locked || c.updateInstalling ? updateLockedReason : undefined}
                      onClick={() => void c.removeDefinitionCatalog(ext.catalogId)}
                    >
                      {t('action.removeDefinitions')}
                    </Button>
                  </div>
                </section>
              ))}
              {c.projection?.extensionDefinitions.map((extension) => (
                <Disclosure
                  key={extension.identity.catalogId}
                  label={extension.identity.catalogId}
                  meta={
                    extension.available
                      ? t('shell.settings.available')
                      : t('shell.settings.unavailable')
                  }
                >
                  <p className="mono path-text">
                    {t('shell.settings.source', {
                      source: extension.source ?? t('shell.settings.noSource'),
                    })}
                  </p>
                  <p className="field-help" data-copy-role="diagnostic">
                    {text(extension.reason)}
                  </p>
                  <h4 className="settings-sub-title">{t('shell.settings.consumers')}</h4>
                  {extension.consumers.length ? (
                    <ul className="settings-list">
                      {extension.consumers.map((consumer) => (
                        <li key={consumer} className="mono path-text">
                          {consumer}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="field-help" data-copy-role="detail">
                      {t('shell.settings.noConsumers')}
                    </p>
                  )}
                  <CopyText text={JSON.stringify(extension, null, 2)} label={t('action.copy')} />
                </Disclosure>
              ))}
              {c.projection?.dirty ? (
                <p className="warning-text">{t('shell.settings.unsaved')}</p>
              ) : null}
            </Section>
          </section>

          <section hidden={category !== 'tools'}>
            <h3 className="settings-section-title">{t('shell.doctor.heading')}</h3>
            <ToolchainDoctorPanel
              controller={c}
              draftOverrides={draftOverrides}
              onLocateField={locateToolField}
            />

            <Section className="settings-subsection">
              <h3 className="settings-section-title">{t('shell.settings.savedTools')}</h3>
              <p
                className="field-help"
                data-copy-role="standing"
                data-copy-key="shell.settings.toolsHelp"
              >
                {t('shell.settings.toolsHelp')}
              </p>
              {c.capabilities?.toolError ? (
                <Banner tone="info" className="settings-tool-banner">
                  {t('shell.settings.toolMissing', { detail: text(c.capabilities.toolError) })}
                </Banner>
              ) : null}
              <div className="settings-tools-form">
                {toolLabels.map(({ key, label }) => (
                  <div
                    key={key}
                    className={`settings-tool-row${highlightedTool === key ? ' is-highlighted' : ''}`}
                  >
                    <label className="settings-tool-label" htmlFor={`settings-tool-${key}`}>
                      {t(label)}
                    </label>
                    <div className="settings-tool-field">
                      <div className="path-picker">
                        <input
                          id={`settings-tool-${key}`}
                          aria-label={t(label)}
                          className="mono"
                          value={displayPath(c.toolDraft[key] ?? '')}
                          disabled={locked}
                          aria-invalid={Boolean(c.toolErrors[key])}
                          aria-describedby={c.toolErrors[key] ? `tool-error-${key}` : undefined}
                          onFocus={() => {
                            if (highlightedTool === key) setHighlightedTool(null);
                          }}
                          onChange={(event) => {
                            c.setToolDraft({ ...c.toolDraft, [key]: event.target.value });
                            if (c.toolErrors[key])
                              c.setToolErrors({ ...c.toolErrors, [key]: undefined });
                          }}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<FolderOpen size={iconSize.inline} />}
                          disabled={locked}
                          aria-describedby={isSettingsBusy ? settingsBusyReasonId : undefined}
                          disabledReason={locked ? persistentLockedReason : undefined}
                          onClick={() =>
                            void c.chooseBinary((path) => {
                              c.setToolDraft((previous) => ({ ...previous, [key]: path }));
                              c.setToolErrors((previous) => ({ ...previous, [key]: undefined }));
                            })
                          }
                        >
                          {t('action.browse')}
                        </Button>
                      </div>
                      {c.toolErrors[key] ? (
                        <p id={`tool-error-${key}`} className="field-error">
                          {text(c.toolErrors[key])}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </Section>
            {!c.doctorReport ? (
              <Section className="settings-subsection">
                <h3 className="settings-section-title">{t('shell.settings.effectiveTools')}</h3>
                <KeyValueList>
                  {toolLabels.map(({ key, label }) => (
                    <KeyValueRow key={key} label={t(label)}>
                      <span className="mono path-text">
                        {displayPath(
                          c.capabilities?.executionTools?.[key] || t('shell.settings.noTool'),
                        )}
                      </span>
                    </KeyValueRow>
                  ))}
                </KeyValueList>
              </Section>
            ) : null}
            <Disclosure
              label={t('shell.settings.environment')}
              meta={envOverrides.length ? String(envOverrides.length) : undefined}
            >
              {envOverrides.length ? (
                <ul className="settings-list">
                  {envOverrides.map((entry) => (
                    <li key={entry} className="mono path-text">
                      {entry}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="field-help" data-copy-role="detail">
                  {t('shell.settings.noEnvironment')}
                </p>
              )}
            </Disclosure>
          </section>

          <section hidden={category !== 'updates'}>
            <h3 className="settings-section-title">{t('shell.settings.updates')}</h3>
            <KeyValueList>
              <KeyValueRow label={t('shell.settings.currentVersion')}>
                <div className="settings-update-controls">
                  <span className="mono settings-value-strong">
                    {c.capabilities?.appVersion ?? FALLBACK_APP_VERSION}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={checkUpdateDisabled}
                    busy={c.updateChecking}
                    aria-describedby={checkUpdateBlockedReason ? `${reasonsId}-update` : undefined}
                    disabledReason={
                      !checkUpdateBlockedReason && (c.updateChecking || c.updateInstalling)
                        ? c.updateChecking
                          ? t('activity.checkUpdates')
                          : t('activity.installUpdate')
                        : undefined
                    }
                    onClick={() => void c.checkForUpdate()}
                  >
                    {c.updateChecking ? t('activity.checkUpdates') : t('action.checkUpdates')}
                  </Button>
                  {c.updateCheck?.available ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={installUpdateDisabled}
                      busy={c.updateInstalling}
                      aria-describedby={
                        installUpdateBlockedReason ? `${reasonsId}-update` : undefined
                      }
                      disabledReason={
                        !installUpdateBlockedReason && (c.updateChecking || c.updateInstalling)
                          ? c.updateInstalling
                            ? t('activity.installUpdate')
                            : t('activity.checkUpdates')
                          : undefined
                      }
                      onClick={() => void c.installUpdate()}
                    >
                      {c.updateInstalling ? t('activity.installUpdate') : t('action.installUpdate')}
                    </Button>
                  ) : null}
                  {visibleUpdateBlockedReason ? (
                    <span
                      id={`${reasonsId}-update`}
                      className="settings-inline-reason"
                      data-testid="update-disabled-reason"
                    >
                      {visibleUpdateBlockedReason}
                    </span>
                  ) : null}
                </div>
              </KeyValueRow>
              <KeyValueRow
                label={t('shell.settings.updateChannel')}
                hint={t('shell.settings.updatesHelp')}
                hintKey="shell.settings.updatesHelp"
              >
                <SelectField
                  name="updateChannel"
                  ariaLabel={t('shell.settings.updateChannel')}
                  value={c.updateChannelDraft}
                  disabled={locked || c.updateInstalling}
                  onValueChange={(next) => c.setUpdateChannelDraft(next as UpdateChannel)}
                  options={[
                    { value: 'stable', label: t('shell.settings.channelStable') },
                    { value: 'nightly', label: t('shell.settings.channelNightly') },
                  ]}
                />
              </KeyValueRow>
              {c.updateCheck?.available && c.updateCheck.version ? (
                <KeyValueRow label={t('shell.settings.availableVersion')}>
                  <span className="mono settings-value-strong">{c.updateCheck.version}</span>
                </KeyValueRow>
              ) : null}
              {c.updateCheck?.available && formattedPubDate ? (
                <KeyValueRow label={t('shell.settings.releaseDate')}>
                  <span
                    className="mono"
                    data-testid="update-pub-date"
                    title={c.updateCheck.pubDate ?? undefined}
                  >
                    {formattedPubDate}
                  </span>
                </KeyValueRow>
              ) : null}
              <KeyValueRow
                label={t('shell.settings.releaseHistory')}
                hint={t('shell.settings.releaseHistoryHelp')}
                hintKey="shell.settings.releaseHistoryHelp"
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="settings-releases-link"
                  icon={<ExternalLink size={iconSize.inline} />}
                  data-testid="open-releases-page"
                  onClick={() => void c.openReleasesPage()}
                >
                  {t('action.viewAllReleases')}
                </Button>
              </KeyValueRow>
            </KeyValueList>
            {activeUpdateProgress ? <UpdateProgressPanel progress={activeUpdateProgress} /> : null}
            {c.updateCheck?.available && c.updateCheck.notes?.trim() ? (
              <div className="settings-release-notes-section">
                <h4 id={`${reasonsId}-release-notes`} className="settings-sub-title">
                  {t('shell.settings.releaseNotes')}
                </h4>
                <div
                  className="settings-release-notes"
                  data-testid="update-release-notes"
                  role="region"
                  aria-labelledby={`${reasonsId}-release-notes`}
                  tabIndex={0}
                >
                  <ReleaseNotesContent notes={c.updateCheck.notes} />
                </div>
              </div>
            ) : null}
            {c.updateNotice ? (
              <div className="settings-update-notice">
                <NoticeBanner notice={c.updateNotice} />
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </Dialog>
  );
}
