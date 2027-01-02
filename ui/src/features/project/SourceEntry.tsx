import { Fragment, useEffect, useId, useRef, useState } from 'react';
import {
  Cable,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  Network,
  PackageOpen,
  Play,
  Save,
  Settings,
  X,
} from 'lucide-react';
import { Badge, Card, FilterBar, PageHeader, Section } from '../../shared/ui/Surfaces';
import { Button } from '../../shared/ui/Button';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import type { Workbench } from '../../app/useWorkbench';
import { NoticeBanner } from '../../shared/ui/Dialog';
import { Disclosure, FileQueue } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { Tooltip } from '../../shared/ui/Tooltip';
import { iconSize } from '../../shared/ui/icons';
import { CommandReasons, reasonIdFor } from '../../app/CommandActions';
import { commandById } from '../../app/commands';
import { FALLBACK_APP_VERSION } from '../../app/appVersion';
import { buildProjectDirectoryFromParent, DEFAULT_NEW_PROJECT_NAME } from './projectActions';
import { buildDbcEncodingSelectOptions, formatDbcEncodingName } from './dbcDialogHelpers';
import type { Text } from '../../i18n';
import type { DbcFinding, NetworkTextEncoding } from '../../ipc/types';

type SourceEntryView = Workbench;

function formatDbcFindingLine(item: DbcFinding, text: (value: Text) => string): string {
  const prefix = [item.channel, item.messageName, item.signalName].filter(Boolean).join(' / ');
  return `${prefix}${prefix ? ': ' : ''}${text(item.message)}`;
}

function partitionDbcFindings(inspection: NonNullable<Workbench['dbcInspection']>) {
  const blocking: DbcFinding[] = [
    ...inspection.conflicts,
    ...inspection.unsupportedItems.filter((item) => item.severity === 'error'),
  ];
  const advisory: DbcFinding[] = inspection.unsupportedItems.filter(
    (item) => item.severity !== 'error',
  );
  return { blocking, advisory };
}

function formatAdvisoryBreakdown(
  items: readonly DbcFinding[],
  t: ReturnType<typeof useLocale>['t'],
): string | null {
  let scaling = 0;
  let timing = 0;
  let other = 0;
  for (const item of items) {
    if (item.code === 'linearScalingMetadataOnly') {
      scaling += 1;
    } else if (item.code === 'mixedTxCycleTime' || item.code === 'mixedRxFrameTimeout') {
      timing += 1;
    } else {
      other += 1;
    }
  }
  const parts: string[] = [];
  if (scaling > 0) parts.push(t('editor.dbc.noticeBucketScaling', { count: scaling }));
  if (timing > 0) parts.push(t('editor.dbc.noticeBucketTiming', { count: timing }));
  if (other > 0) parts.push(t('editor.dbc.noticeBucketOther', { count: other }));
  return parts.length > 0 ? parts.join(' · ') : null;
}

function DbcAdvisoryFindings({
  items,
  heading,
  meta,
  text,
}: {
  items: readonly DbcFinding[];
  heading: string;
  meta: string | null;
  text: (value: Text) => string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="dbc-findings dbc-findings-warning dbc-findings-collapsible"
      data-testid="dbc-unsupported-findings"
    >
      <Disclosure
        open={open}
        onOpenChange={setOpen}
        testId="dbc-unsupported-disclosure"
        className="dbc-findings-disclosure"
        panelClassName="dbc-findings-disclosure-panel"
        label={heading}
        meta={meta}
      >
        <div
          className="dbc-findings-scroll"
          role="region"
          tabIndex={open ? 0 : -1}
          aria-label={heading}
          data-testid="dbc-unsupported-scroll"
        >
          <ul className="dbc-findings-list" data-testid="dbc-unsupported-list">
            {items.map((item, idx) => (
              <li key={`${item.code}:${item.channel}:${idx}`}>
                {formatDbcFindingLine(item, text)}
              </li>
            ))}
          </ul>
        </div>
      </Disclosure>
    </div>
  );
}

function ReadonlyDirectoryPicker({
  value,
  label,
  placeholder,
  browseLabel,
  disabled,
  disabledReason,
  pickingReason,
  onPick,
}: {
  value: string;
  label: string;
  placeholder: string;
  browseLabel: string;
  disabled: boolean;
  disabledReason?: string;
  pickingReason: string;
  onPick: () => void | Promise<unknown>;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pickingRef = useRef(false);
  const [picking, setPicking] = useState(false);
  const reasonId = useId();
  const effectiveDisabled = disabled || picking;
  const effectiveDisabledReason = disabled ? disabledReason : picking ? pickingReason : undefined;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.scrollLeft = value ? el.scrollWidth : 0;
  }, [value]);

  const triggerPick = () => {
    if (disabled || pickingRef.current) return;
    pickingRef.current = true;
    let pending: void | Promise<unknown>;
    try {
      pending = onPick();
    } catch {
      pickingRef.current = false;
      return;
    }
    if (pending && typeof (pending as Promise<unknown>).then === 'function') {
      setPicking(true);
      void Promise.resolve(pending)
        .catch(() => undefined)
        .finally(() => {
          pickingRef.current = false;
          setPicking(false);
        });
    } else {
      pickingRef.current = false;
    }
  };

  return (
    <div className="directory-picker-field">
      <label>
        {label}
        <div className="path-picker">
          <input
            ref={inputRef}
            className="path-picker-readonly"
            value={value}
            readOnly
            placeholder={effectiveDisabled ? (effectiveDisabledReason ?? '') : placeholder}
            title={value || (effectiveDisabled ? effectiveDisabledReason : placeholder)}
            aria-label={label}
            aria-disabled={effectiveDisabled || undefined}
            aria-describedby={effectiveDisabled && effectiveDisabledReason ? reasonId : undefined}
            data-picker-disabled={effectiveDisabled ? 'true' : undefined}
            onClick={triggerPick}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                if (event.repeat) return;
                triggerPick();
              }
            }}
          />
          <Button
            icon={<FolderOpen size={iconSize.control} aria-hidden="true" />}
            onClick={(event) => {
              event.stopPropagation();
              triggerPick();
            }}
            disabled={effectiveDisabled}
            disabledReason={effectiveDisabledReason}
          >
            {browseLabel}
          </Button>
        </div>
      </label>
      {effectiveDisabled && effectiveDisabledReason ? (
        <span id={reasonId} className="visually-hidden">
          {effectiveDisabledReason}
        </span>
      ) : null}
    </div>
  );
}

export function SourceEntry({
  controller: c,
  logo,
}: {
  controller: SourceEntryView;
  logo: string;
}) {
  const { t, text } = useLocale();
  const [recentFilter, setRecentFilter] = useState('');
  const dbcFormRef = useRef<HTMLDivElement | null>(null);
  const [dbcFormFocusSeq, setDbcFormFocusSeq] = useState(0);

  useEffect(() => {
    if (dbcFormFocusSeq === 0 || c.source !== 'dbc') return;
    const formEl = dbcFormRef.current;
    if (!formEl) return;
    const target =
      formEl.querySelector<HTMLElement>('input.dbc-channel-input:not([disabled])') ??
      formEl.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), button:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([disabled])',
      );
    if (target) {
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'nearest' });
      }
      target.focus();
    } else if (typeof formEl.scrollIntoView === 'function') {
      formEl.scrollIntoView({ block: 'nearest' });
    }
  }, [dbcFormFocusSeq, c.source]);
  const openReason = c.actionReason('open');
  const createReason = c.actionReason('create');
  const emphasizeDemo =
    !c.workspace && c.source === 'empty' && !c.projectName && !c.projectDirectory;
  const saveAs = c.source === 'save-as';
  const reasonsId = useId();
  const entryCommands = [commandById(c, 'member'), commandById(c, 'ecu-package')];
  const reasonId = reasonIdFor(entryCommands, reasonsId, text);
  const recentAll = c.capabilities?.recentProjects ?? [];
  const hasMissingRecent = recentAll.some((entry) => entry.exists === false);
  const projectDialogDefault = c.projectDirectory || c.capabilities?.dialogDirectories?.project;
  const lastProjectParent = c.capabilities?.dialogDirectories?.project ?? '';
  const effectiveProjectName = c.projectName || (saveAs ? '' : DEFAULT_NEW_PROJECT_NAME);
  const effectiveProjectDirectory =
    c.projectDirectory ||
    (saveAs ? '' : buildProjectDirectoryFromParent(lastProjectParent, effectiveProjectName));
  const initAppScaffold = c.initAppScaffold ?? true;
  const pendingLdfName = c.pendingLdfPath
    ? c.pendingLdfPath.trim().split(/[\\/]/).at(-1) || c.pendingLdfPath.trim()
    : '';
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
      <Button
        icon={<FolderPlus size={iconSize.inline} aria-hidden="true" />}
        aria-pressed={c.source === 'empty'}
        onClick={() => c.openProjectEntry('empty')}
      >
        <span>{t('action.newProject')}</span>
      </Button>
      <Button
        icon={<FileCode2 size={iconSize.inline} aria-hidden="true" />}
        aria-pressed={c.source === 'import'}
        onClick={() => c.openProjectEntry('import')}
      >
        <span>{t('action.importArxml')}</span>
      </Button>
      <Button
        icon={<Network size={iconSize.inline} aria-hidden="true" />}
        aria-pressed={c.source === 'dbc'}
        onClick={() => c.openProjectEntry('dbc')}
      >
        <span>{t('action.importDbc')}</span>
      </Button>
      <Button
        icon={<Cable size={iconSize.inline} aria-hidden="true" />}
        disabled={Boolean(c.workspace ? c.disabled || c.unapplied : openReason)}
        onClick={() => void (c.workspace ? c.openLdfImport?.() : c.chooseLdfEntryFile?.())}
      >
        <span>{t('action.importLdf')}</span>
      </Button>
      {c.workspace ? (
        <Button
          icon={<Save size={iconSize.inline} aria-hidden="true" />}
          aria-pressed={saveAs}
          onClick={() => c.openProjectEntry('save-as')}
        >
          <span>{t('action.saveAs')}</span>
        </Button>
      ) : null}
      <span className="toolbar-separator" />
      {(['member', 'ecu-package'] as const).map((id) => {
        const entry = commandById(c, id);
        const CmdIcon = id === 'member' ? FolderOpen : PackageOpen;
        return (
          <Button
            icon={<CmdIcon size={iconSize.inline} aria-hidden="true" />}
            key={id}
            aria-disabled={Boolean(entry.reason)}
            aria-describedby={entry.reason ? reasonId(entry) : undefined}
            onClick={() => void entry.run()}
          >
            <span>{text(entry.label)}</span>
          </Button>
        );
      })}
    </div>
  );

  const dbcInspection = c.dbcInspection;
  const trimmedEcuNode = c.dbcEcuNode.trim();
  const dbcInspecting = Boolean(c.dbcInspecting);
  const dbcFindings = dbcInspection ? partitionDbcFindings(dbcInspection) : null;
  const hasNoEcuNodes = Boolean(
    dbcInspection && !dbcInspecting && dbcInspection.nodes.length === 0,
  );
  const dbcStatsFresh = Boolean(
    dbcInspection &&
    !dbcInspecting &&
    (trimmedEcuNode
      ? dbcInspection.selectedEcuNode === trimmedEcuNode
      : dbcInspection.channels.length > 0 ||
        dbcInspection.conflicts.length > 0 ||
        dbcInspection.unsupportedItems.length > 0),
  );
  const advisoryBreakdown = dbcFindings ? formatAdvisoryBreakdown(dbcFindings.advisory, t) : null;
  const directoryPickerDisabled = !c.native || Boolean(c.busy);
  const directoryPickerDisabledReason = !c.native
    ? t('controller.error.desktopRequired')
    : c.busy
      ? text(c.busy)
      : undefined;
  const canPreviewDbc = Boolean(
    !createReason &&
    !dbcInspecting &&
    dbcStatsFresh &&
    c.dbcChannels.length &&
    trimmedEcuNode &&
    c.projectName.trim() &&
    c.projectDirectory &&
    dbcInspection?.canImport,
  );
  const dbcPreviewDisabledReason = !canPreviewDbc
    ? text(createReason) ||
      (dbcInspecting
        ? t('activity.inspectDbc')
        : hasNoEcuNodes
          ? t('editor.dbc.noEcuNodesDiagnostic')
          : !dbcStatsFresh && trimmedEcuNode
            ? t('editor.dbc.inspectRequired')
            : dbcFindings && dbcFindings.blocking.length
              ? t('editor.dbc.conflictsHeading', { count: dbcFindings.blocking.length })
              : t('workflow.dbc.requireInputs'))
    : undefined;
  const dbcFirstBlockingReason = !canPreviewDbc
    ? text(createReason) ||
      (!c.dbcChannels.length
        ? t('editor.dbc.noFiles')
        : dbcInspecting
          ? t('activity.inspectDbc')
          : !dbcInspection
            ? t('editor.dbc.inspectRequired')
            : hasNoEcuNodes
              ? t('editor.dbc.noEcuNodesDiagnostic')
              : !trimmedEcuNode
                ? t('editor.dbc.selectEcuNode')
                : !dbcStatsFresh
                  ? t('editor.dbc.inspectRequired')
                  : dbcFindings && dbcFindings.blocking.length
                    ? t('editor.dbc.conflictsHeading', { count: dbcFindings.blocking.length })
                    : !dbcInspection.canImport
                      ? t('workflow.dbc.requireInputs')
                      : !c.projectName.trim()
                        ? t('editor.dbc.requireProjectName')
                        : !c.projectDirectory
                          ? t('editor.dbc.requireProjectDirectory')
                          : t('workflow.dbc.requireInputs'))
    : null;

  const formContent = (
    <section className="start-form-section">
      {c.source === 'dbc' ? (
        <div ref={dbcFormRef} className="form-fields dbc-compact-form">
          <div className="dbc-form-section-head">
            <div className="dbc-form-section-title-group">
              <span className="dbc-form-section-title">{t('editor.dbc.sectionFiles')}</span>
              <span className="import-queue-count">
                {t('editor.dbc.channelCount', { count: c.dbcChannels.length })}
              </span>
            </div>
            <Button
              icon={<FolderOpen size={iconSize.inline} aria-hidden="true" />}
              onClick={() => void c.chooseDbcFiles()}
              disabledReason={text(createReason)}
              disabled={Boolean(createReason)}
            >
              <span>{t('action.chooseDbc')}</span>
            </Button>
          </div>
          {c.dbcChannels.length ? (
            <ul
              className="dbc-channel-list"
              data-testid="dbc-channel-list"
              aria-label={t('editor.dbc.sectionFiles')}
            >
              {c.dbcChannels.map((channel, index) => (
                <li key={`${channel.path}:${index}`} className="dbc-channel-row">
                  <input
                    className="dbc-channel-input"
                    value={channel.channelName}
                    title={channel.channelName}
                    aria-label={t('editor.dbc.channelName')}
                    onChange={(event) => c.updateDbcChannelName(index, event.target.value)}
                    autoComplete="off"
                  />
                  <span className="mono dbc-channel-path" title={displayPath(channel.path)}>
                    {displayPath(channel.path)}
                  </span>
                  <Button
                    variant="ghost"
                    icon={<X size={iconSize.control} aria-hidden="true" />}
                    className="dbc-channel-remove"
                    aria-label={t('editor.source.removeFile', {
                      name: displayPath(channel.path),
                    })}
                    onClick={() => c.removeDbcChannel(index)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="field-help" data-copy-role="detail">
              {t('editor.dbc.noFiles')}
            </p>
          )}
          <div className="dbc-import-toolbar">
            <label className="dbc-encoding-field">
              {t('editor.dbc.encoding')}
              <SelectField
                name="dbcImportEncoding"
                ariaLabel={t('editor.dbc.encoding')}
                value={c.dbcEncoding ?? 'auto'}
                disabled={Boolean(createReason) || Boolean(c.busy)}
                onValueChange={(next) => void c.selectDbcEncoding?.(next as NetworkTextEncoding)}
                options={buildDbcEncodingSelectOptions(t('workflow.dbc.encodingAuto'))}
              />
            </label>
            <Button
              disabled={Boolean(createReason) || !c.dbcChannels.length}
              disabledReason={text(createReason) || t('editor.dbc.noFiles')}
              onClick={() => void c.inspectDbcImport()}
            >
              {t('action.inspectDbc')}
            </Button>
          </div>
          <Disclosure label={t('editor.source.pastePaths')}>
            <label>
              {t('editor.dbc.pathLines')}
              <textarea
                value={c.dbcPathText
                  .split(/(\r?\n)/)
                  .map(displayPath)
                  .join('')}
                rows={4}
                onChange={(event) => c.setDbcChannelsFromText(event.target.value)}
              />
            </label>
          </Disclosure>
          {dbcInspection ? (
            <div className="dbc-inspection-card" data-testid="dbc-node-section">
              <div className="dbc-node-row">
                <label className="dbc-node-select-field">
                  {t('editor.dbc.ecuNode')}
                  <SelectField
                    name="dbcEcuNode"
                    ariaLabel={t('editor.dbc.ecuNode')}
                    value={c.dbcEcuNode}
                    disabled={Boolean(c.busy)}
                    onValueChange={(next) => void c.selectDbcEcuNode(next)}
                    options={[
                      {
                        value: '',
                        label: hasNoEcuNodes
                          ? t('editor.dbc.noEcuNodesOption')
                          : t('editor.dbc.selectEcuNode'),
                      },
                      ...dbcInspection.nodes.map((node) => ({ value: node, label: node })),
                    ]}
                  />
                </label>
                {dbcStatsFresh && trimmedEcuNode && !hasNoEcuNodes ? (
                  <div className="dbc-node-stats" data-testid="dbc-node-stats">
                    <span className="dbc-node-stats-text">
                      {t('editor.dbc.nodeStats', {
                        rxMessages: dbcInspection.rxMessages,
                        rxSignals: dbcInspection.rxSignals,
                        txMessages: dbcInspection.txMessages,
                        txSignals: dbcInspection.txSignals,
                      })}
                    </span>
                  </div>
                ) : null}
              </div>
              {dbcStatsFresh ? (
                <>
                  <p className="dbc-summary-text">
                    {t('editor.dbc.summary', {
                      channels: dbcInspection.channels.length,
                      rxMessages: dbcInspection.rxMessages,
                      txMessages: dbcInspection.txMessages,
                      rxSignals: dbcInspection.rxSignals,
                      txSignals: dbcInspection.txSignals,
                      periodMs: dbcInspection.ecuTxPeriodMs,
                    })}
                  </p>
                  <div className="dbc-channel-badges">
                    {dbcInspection.channels.map((ch) => (
                      <span key={ch.sourceId} className="dbc-channel-badge" title={ch.channelName}>
                        <strong className="dbc-channel-badge-name">{ch.channelName}</strong>
                        {ch.fdEnabled ? <span className="dbc-fd-tag">CAN FD</span> : null}
                        {ch.detectedEncoding ? (
                          <span className="role-tag mono" data-testid="dbc-detected-encoding">
                            {formatDbcEncodingName(ch.detectedEncoding)}
                          </span>
                        ) : null}
                        <span className="dbc-channel-badge-meta">
                          {t('editor.dbc.channelMeta', {
                            bitrate: ch.nominalBitrate,
                            rx: ch.rxMessages,
                            tx: ch.txMessages,
                          })}
                        </span>
                      </span>
                    ))}
                  </div>
                  {(() => {
                    const commentSamples = (dbcInspection.channels ?? []).flatMap((ch) =>
                      (ch.messages ?? []).flatMap((msg) => [
                        ...(msg.comment ? [{ label: msg.name, text: msg.comment }] : []),
                        ...(msg.signals ?? [])
                          .filter((sig) => Boolean(sig.comment))
                          .map((sig) => ({ label: `${msg.name}.${sig.name}`, text: sig.comment! })),
                      ]),
                    );
                    if (!commentSamples.length) return null;
                    return (
                      <div
                        className="dbc-comments-preview"
                        data-testid="dbc-import-comments-preview"
                      >
                        <span className="dbc-comments-preview-title">
                          {t('editor.dbc.commentsPreviewHeading')}
                        </span>
                        <ul className="dbc-comments-preview-list">
                          {commentSamples.slice(0, 6).map((item, idx) => (
                            <li key={`${item.label}:${idx}`}>
                              <span className="mono cell-strong">{item.label}</span>
                              <span>{item.text}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}
                </>
              ) : null}
              {hasNoEcuNodes ? (
                <div
                  className="dbc-findings dbc-findings-error"
                  role="alert"
                  data-testid="dbc-no-nodes-diagnostic"
                >
                  <p data-copy-role="diagnostic" data-copy-key="editor.dbc.noEcuNodesDiagnostic">
                    {t('editor.dbc.noEcuNodesDiagnostic')}
                  </p>
                </div>
              ) : null}
              {dbcStatsFresh && dbcFindings && dbcFindings.blocking.length ? (
                <div
                  className="dbc-findings dbc-findings-error"
                  role="alert"
                  data-testid="dbc-blocking-conflicts"
                >
                  <h3>
                    {t('editor.dbc.conflictsHeading', {
                      count: dbcFindings.blocking.length,
                    })}
                  </h3>
                  <div
                    className="dbc-findings-scroll"
                    role="region"
                    tabIndex={0}
                    aria-label={t('editor.dbc.conflictsHeading', {
                      count: dbcFindings.blocking.length,
                    })}
                    data-testid="dbc-blocking-conflicts-scroll"
                  >
                    <ul className="dbc-findings-list" data-testid="dbc-blocking-conflicts-list">
                      {dbcFindings.blocking.map((item, idx) => (
                        <li key={`${item.code}:${item.channel}:${idx}`}>
                          {formatDbcFindingLine(item, text)}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}
              {dbcStatsFresh && dbcFindings && dbcFindings.advisory.length ? (
                <DbcAdvisoryFindings
                  items={dbcFindings.advisory}
                  heading={t('editor.dbc.unsupportedHeading', {
                    count: dbcFindings.advisory.length,
                  })}
                  meta={advisoryBreakdown}
                  text={text}
                />
              ) : null}
              {dbcStatsFresh && dbcInspection.canImport ? (
                canPreviewDbc ? (
                  <p
                    className="field-help"
                    data-copy-role="standing"
                    data-copy-key="editor.dbc.readyHint"
                  >
                    {t('editor.dbc.readyHint')}
                  </p>
                ) : (
                  <p
                    className="field-help"
                    data-copy-role="standing"
                    data-copy-key="editor.dbc.precheckPassedHint"
                  >
                    {t('editor.dbc.precheckPassedHint')}
                  </p>
                )
              ) : null}
            </div>
          ) : null}
          <div className="dbc-form-section-head dbc-form-section-head-subtle">
            <span className="dbc-form-section-title">{t('editor.dbc.sectionLocation')}</span>
          </div>
          <label>
            {t('editor.source.name')}
            <input
              value={c.projectName}
              onChange={(event) => c.setProjectName(event.target.value)}
              autoComplete="off"
            />
          </label>
          <ReadonlyDirectoryPicker
            value={displayPath(c.projectDirectory)}
            label={t('editor.source.directory')}
            placeholder={t('editor.source.directoryPlaceholder')}
            browseLabel={t('action.browse')}
            disabled={directoryPickerDisabled}
            disabledReason={directoryPickerDisabledReason}
            pickingReason={t('workflow.dialog.chooseDirectory')}
            onPick={() => c.chooseDirectory(c.setProjectDirectory, projectDialogDefault)}
          />
          <div className="start-form-submit dbc-form-submit-row">
            <Button
              variant="primary"
              data-testid="dbc-preview-project-btn"
              onClick={() => c.previewDbcProject()}
              disabled={!canPreviewDbc}
              disabledReason={dbcPreviewDisabledReason}
            >
              {t('editor.dbc.previewProject')}
            </Button>
            {dbcFirstBlockingReason ? (
              <span
                className="dbc-submit-reason"
                data-testid="dbc-first-blocking-reason"
                data-copy-role="diagnostic"
              >
                {dbcFirstBlockingReason}
              </span>
            ) : null}
          </div>
          {notice}
        </div>
      ) : c.source !== 'import' ? (
        <div className="form-fields">
          {saveAs ? (
            <p className="field-help" data-copy-role="detail">
              {t('editor.source.saveAsHelp', { name: c.workspace?.name ?? '' })}
            </p>
          ) : (
            <label>
              {t('editor.source.name')}
              <input
                value={effectiveProjectName}
                placeholder={DEFAULT_NEW_PROJECT_NAME}
                onChange={(event) => c.setProjectName(event.target.value)}
                autoComplete="off"
              />
            </label>
          )}
          <ReadonlyDirectoryPicker
            value={displayPath(saveAs ? c.projectDirectory : effectiveProjectDirectory)}
            label={t('editor.source.directory')}
            placeholder={t('editor.source.directoryPlaceholder')}
            browseLabel={t('action.browse')}
            disabled={directoryPickerDisabled}
            disabledReason={directoryPickerDisabledReason}
            pickingReason={t('workflow.dialog.chooseDirectory')}
            onPick={() => c.chooseDirectory(c.setProjectDirectory, projectDialogDefault)}
          />
          {!saveAs ? (
            <div className="new-project-scaffold-option">
              <label>
                <input
                  type="checkbox"
                  data-testid="new-project-init-scaffold"
                  checked={initAppScaffold}
                  onChange={(event) => c.setInitAppScaffold?.(event.target.checked)}
                />
                <span>{t('editor.source.initAppScaffold')}</span>
              </label>
              <p
                className="field-help"
                data-copy-role="standing"
                data-copy-key="editor.source.initAppScaffoldHelp"
              >
                {t('editor.source.initAppScaffoldHelp')}
              </p>
            </div>
          ) : null}
          {!saveAs && pendingLdfName ? (
            <div className="pending-ldf-chip" data-testid="pending-ldf-banner">
              <Cable size={iconSize.inline} aria-hidden="true" />
              <span className="pending-ldf-text" title={displayPath(c.pendingLdfPath ?? '')}>
                {t('editor.source.pendingLdfNotice', { file: pendingLdfName })}
              </span>
              <Button
                variant="ghost"
                icon={<X size={iconSize.inline} aria-hidden="true" />}
                aria-label={t('editor.source.removeFile', { name: pendingLdfName })}
                onClick={() => c.setPendingLdfPath?.(null)}
              />
            </div>
          ) : null}
          <div className="start-form-submit">
            {saveAs ? (
              <Button
                variant="primary"
                onClick={() => void c.previewSaveAs()}
                disabled={Boolean(c.actionReason('save'))}
              >
                {t('editor.source.previewSaveAs')}
              </Button>
            ) : (
              <>
                <Button
                  variant={emphasizeDemo ? 'secondary' : 'primary'}
                  data-testid="new-project-create-btn"
                  onClick={() =>
                    c.createProjectDirect ? c.createProjectDirect() : c.createProject()
                  }
                  disabledReason={text(createReason)}
                  disabled={Boolean(createReason)}
                >
                  {t('editor.source.createNow')}
                </Button>
                <Button
                  data-testid="new-project-preview-btn"
                  onClick={() => c.createProject()}
                  disabledReason={text(createReason)}
                  disabled={Boolean(createReason)}
                >
                  {t('editor.source.previewFiles')}
                </Button>
              </>
            )}
          </div>
          {saveAs ? (
            c.actionReason('save') ? (
              <p className="field-help" data-copy-role="diagnostic">
                {text(c.actionReason('save'))}
              </p>
            ) : null
          ) : createReason ? (
            <p className="field-help" data-copy-role="diagnostic">
              {text(createReason)}
            </p>
          ) : null}
          {notice}
        </div>
      ) : (
        <div className="form-fields">
          <div className="import-queue-head">
            <span className="import-queue-count">
              {t('editor.source.inputCount', { count: c.importPaths.length })}
            </span>
            <Button
              icon={<FolderOpen size={iconSize.inline} aria-hidden="true" />}
              onClick={() => void c.chooseFiles()}
              disabledReason={text(openReason)}
              disabled={Boolean(openReason)}
            >
              <span>{t('action.chooseArxml')}</span>
            </Button>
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
            <Button
              variant="primary"
              disabledReason={text(openReason) || t('editor.source.noFiles')}
              disabled={Boolean(openReason) || !c.importPaths.length}
              onClick={c.importProject}
            >
              {t('action.import')}
            </Button>
          </div>
          {openReason ? (
            <p className="field-help" data-copy-role="diagnostic">
              {text(openReason)}
            </p>
          ) : null}
          {notice}
        </div>
      )}
    </section>
  );

  // Three-entry onboarding Welcome Window when no workspace is open.
  if (!c.workspace) {
    const activateWelcomeEntry = (id: 'dbc' | 'empty' | 'import') => {
      const shouldDirectPickDbc =
        id === 'dbc' && c.dbcChannels.length === 0 && !createReason && c.native;
      c.openProjectEntry(id);
      if (shouldDirectPickDbc) {
        void c.chooseDbcFiles?.();
      } else if (id === 'dbc' && c.dbcChannels.length > 0) {
        setDbcFormFocusSeq((seq) => seq + 1);
      }
    };

    const entryCards = [
      {
        id: 'dbc' as const,
        titleKey: 'editor.source.entryDbcTitle' as const,
        actionKey: 'action.importDbc' as const,
        descKey: 'editor.source.entryDbcDesc' as const,
        meta: '.dbc → ARXML · CAN / FD',
        badge: t('editor.source.recommended'),
        Icon: Network,
      },
      {
        id: 'empty' as const,
        titleKey: null,
        actionKey: 'action.newProject' as const,
        descKey: 'editor.source.entryTemplateDesc' as const,
        meta: 'Standard ECU · SC1',
        badge: null,
        Icon: Layers,
      },
      {
        id: 'import' as const,
        titleKey: null,
        actionKey: 'action.importArxml' as const,
        descKey: 'editor.source.entryArxmlDesc' as const,
        meta: '.arxml · R24-11',
        badge: null,
        Icon: FileCode2,
      },
    ];

    return (
      <div className="welcome-window start-page" data-testid="welcome-window">
        <aside className="welcome-sidebar">
          <div className="welcome-brand">
            <img src={logo} width="30" height="30" alt="" draggable={false} />
            <div className="welcome-brand-copy">
              <strong>{t('controller.app.title')}</strong>
              <span className="mono">{c.capabilities?.appVersion ?? FALLBACK_APP_VERSION}</span>
            </div>
          </div>
          <nav className="welcome-nav" aria-label={t('editor.source.heading')}>
            <Button
              variant="ghost"
              icon={<Folder size={iconSize.inline} aria-hidden="true" />}
              className="welcome-nav-item active"
              aria-current="page"
            >
              <span>{t('editor.source.projects')}</span>
            </Button>
            <Button
              variant="ghost"
              icon={<Settings size={iconSize.inline} aria-hidden="true" />}
              className="welcome-nav-item"
              onClick={() => c.setSettingsOpen(true)}
            >
              <span>{t('shell.settings.title')}</span>
            </Button>
          </nav>
          {release ? <div className="welcome-foot mono">{release}</div> : null}
        </aside>
        <div className="welcome-main">
          <div className="welcome-scroll">
            <div className="welcome-center stage-reading">
              <PageHeader
                as="h1"
                className="welcome-hero"
                title={t('editor.source.welcomeHeading')}
                subtitle={t('editor.source.subtitle')}
                subtitleRole="standing"
                subtitleKey="editor.source.subtitle"
                meta={
                  release && !c.capabilities?.ruleError ? (
                    <Badge
                      className="welcome-rules-badge"
                      icon={<CheckCircle2 size={iconSize.inline} />}
                    >
                      {release} · {t('editor.source.rulesReady')}
                    </Badge>
                  ) : null
                }
              />
              <Card
                role="region"
                className="welcome-demo-banner"
                data-testid="welcome-demo-banner"
                aria-label={t('action.tryDemoEcu')}
              >
                <svg
                  className="welcome-mark"
                  width="80"
                  height="48"
                  viewBox="0 0 80 48"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 27 14 21 21 10Q40 6 59 10L66 21 72 27V39H62V35H18V39H8Z M14 21Q40 17 66 21 M4 18H11L14 21 M76 18H69L66 21" />
                  <path d="M14 26 26 28 28 31H17Z M66 26 54 28 52 31H63Z M34 30H46" />
                </svg>
                <div className="welcome-demo-copy">
                  <div className="welcome-demo-head">
                    <strong>{t('editor.source.demoTitle')}</strong>
                    <Badge className="mono">CAN · UDS · FreeRTOS SC1</Badge>
                  </div>
                  <p data-copy-role="standing" data-copy-key="editor.source.demoDesc">
                    {t('editor.source.demoDesc')}
                  </p>
                </div>
                <Button
                  variant={emphasizeDemo ? 'primary' : 'secondary'}
                  icon={<Play size={iconSize.inline} aria-hidden="true" />}
                  className="welcome-demo-btn"
                  data-testid="welcome-demo-btn"
                  disabledReason={text(createReason)}
                  disabled={Boolean(createReason)}
                  onClick={() => void c.openDemoEcuProject?.()}
                >
                  <span>{t('action.tryDemoEcu')}</span>
                </Button>
              </Card>

              <section className="entry-grid" aria-label={t('editor.source.heading')}>
                {entryCards.map(({ id, titleKey, actionKey, descKey, meta, badge, Icon }) => {
                  const selected = c.source === id;
                  return (
                    <article
                      key={id}
                      className={`entry-card${selected ? ' is-selected' : ''}${id === 'dbc' ? ' is-featured' : ''}`}
                      data-entry-id={id}
                      onClick={() => activateWelcomeEntry(id)}
                    >
                      <div className="entry-card-head">
                        <div className="entry-card-head-top">
                          <span className="entry-card-head-lead">
                            <span className="entry-card-icon" aria-hidden="true">
                              <Icon size={iconSize.control} />
                            </span>
                            {titleKey ? (
                              <strong className="entry-card-title" title={t(titleKey)}>
                                {t(titleKey)}
                              </strong>
                            ) : null}
                          </span>
                          {badge ? (
                            <Badge tone="info" className="entry-card-badge">
                              {badge}
                            </Badge>
                          ) : null}
                        </div>
                        <span className="entry-card-meta mono" title={meta}>
                          {meta}
                        </span>
                      </div>
                      <p
                        className="entry-card-desc"
                        data-copy-role="standing"
                        data-copy-key={descKey}
                      >
                        {t(descKey)}
                      </p>
                      <div className="entry-card-cta">
                        <Button
                          aria-pressed={selected}
                          onClick={(event) => {
                            event.stopPropagation();
                            activateWelcomeEntry(id);
                          }}
                        >
                          {t(actionKey)}
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </section>

              <FilterBar className="welcome-secondary-bar">
                <div className="welcome-secondary-actions">
                  {(['member', 'ecu-package'] as const).map((id) => {
                    const entry = commandById(c, id);
                    const unavailableReason = text(entry.reason);
                    const CmdIcon = id === 'member' ? FolderOpen : PackageOpen;
                    const button = (
                      <Button
                        icon={<CmdIcon size={iconSize.inline} aria-hidden="true" />}
                        aria-disabled={Boolean(entry.reason)}
                        aria-describedby={entry.reason ? reasonId(entry) : undefined}
                        onClick={() => void entry.run()}
                      >
                        <span>{text(entry.label)}</span>
                      </Button>
                    );
                    return unavailableReason ? (
                      <Tooltip key={id} label={unavailableReason}>
                        {button}
                      </Tooltip>
                    ) : (
                      <Fragment key={id}>{button}</Fragment>
                    );
                  })}
                  <Button
                    icon={<Cable size={iconSize.inline} aria-hidden="true" />}
                    data-testid="welcome-import-ldf"
                    disabledReason={text(openReason)}
                    disabled={Boolean(openReason)}
                    onClick={() => void c.chooseLdfEntryFile?.()}
                  >
                    <span>{t('action.importLdf')}</span>
                  </Button>
                  <span className="welcome-drop-hint mono" data-testid="welcome-drop-formats">
                    {t('editor.source.dropHint')}
                  </span>
                  <CommandReasons
                    commands={entryCommands}
                    id={reasonsId}
                    className="welcome-reasons"
                  />
                </div>
                {recentAll.length ? (
                  <input
                    className="welcome-search"
                    aria-label={t('editor.source.filterRecent')}
                    placeholder={t('editor.source.filterRecent')}
                    value={recentFilter}
                    onChange={(event) => setRecentFilter(event.target.value)}
                  />
                ) : null}
              </FilterBar>

              <div className="welcome-body-grid">
                <Section>{formContent}</Section>
                {recent.length ? (
                  <Section>
                    <div className="welcome-recent-head">
                      <h2 className="settings-section-title">{t('editor.source.recent')}</h2>
                      {hasMissingRecent ? (
                        <Button
                          variant="ghost"
                          className="recent-prune-btn"
                          data-testid="recent-prune-missing"
                          disabled={!c.native || Boolean(c.busy)}
                          onClick={() => void c.pruneMissingRecentProjects()}
                        >
                          {t('action.cleanMissingRecent')}
                        </Button>
                      ) : null}
                    </div>
                    <ul className="recent-list">
                      {recent.map((entry) => {
                        const paths = entry.paths ?? [];
                        const missing = entry.exists === false;
                        const targetPath = entry.path || paths[0] || '';
                        const isAutra = entry.path.toLowerCase().endsWith('.autra');
                        return (
                          <li
                            key={`${entry.kind}:${entry.path}:${paths.join('|')}`}
                            className={missing ? 'recent-item is-missing' : 'recent-item'}
                          >
                            <Button
                              variant="ghost"
                              className="recent-row"
                              disabled={Boolean(openReason) || missing}
                              disabledReason={
                                missing ? t('editor.source.missingHint') : text(openReason)
                              }
                              title={missing ? t('editor.source.missingHint') : undefined}
                              onClick={() => void c.openRecentProject(entry)}
                            >
                              <span className="recent-row-main">
                                <strong title={entry.name}>{entry.name}</strong>
                                <small className="mono" title={displayPath(entry.path)}>
                                  {displayPath(entry.path)}
                                </small>
                              </span>
                              {missing ? (
                                <Badge tone="warning" data-testid="recent-missing-badge">
                                  {t('editor.source.missing')}
                                </Badge>
                              ) : (
                                <span className="recent-row-kind mono">
                                  {entry.kind === 'manifest'
                                    ? isAutra
                                      ? '.AUTRA'
                                      : 'PROJECT'
                                    : `${paths.length || 1} ARXML`}
                                </span>
                              )}
                            </Button>
                            <div className="recent-item-actions">
                              <Tooltip
                                label={t('editor.source.openContainingFolder', {
                                  name: entry.name,
                                })}
                              >
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon={<ExternalLink size={iconSize.inline} aria-hidden="true" />}
                                  aria-label={t('editor.source.openContainingFolder', {
                                    name: entry.name,
                                  })}
                                  disabled={!c.native || missing || !targetPath}
                                  onClick={() => void c.openInFileManager(targetPath)}
                                />
                              </Tooltip>
                              <Tooltip
                                label={t('editor.source.removeRecentEntry', {
                                  name: entry.name,
                                })}
                              >
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon={<X size={iconSize.inline} aria-hidden="true" />}
                                  aria-label={t('editor.source.removeRecentEntry', {
                                    name: entry.name,
                                  })}
                                  disabled={!c.native || Boolean(c.busy)}
                                  onClick={() => void c.removeRecentProject(entry)}
                                />
                              </Tooltip>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </Section>
                ) : null}
              </div>

              <section className="welcome-boundary" aria-label={t('editor.source.boundaryTitle')}>
                <div className="welcome-boundary-head">
                  <h2 className="settings-section-title">{t('editor.source.boundaryTitle')}</h2>
                  <div className="boundary-sim-note">
                    <span className="role-tag">{t('editor.source.boundaryReadonlyLabel')}</span>
                    <p data-copy-role="standing" data-copy-key="editor.source.boundaryReadonly">
                      {t('editor.source.boundaryReadonly')}
                    </p>
                  </div>
                </div>
                <Disclosure
                  variant="inline"
                  label={t('editor.source.boundarySupportedToggle')}
                  testId="welcome-supported-disclosure"
                >
                  <dl className="boundary-group-list">
                    <div className="boundary-group-row">
                      <dt>{t('editor.source.boundaryGroupCoreLabel')}</dt>
                      <dd>{t('editor.source.boundaryGroupCore')}</dd>
                    </div>
                    <div className="boundary-group-row">
                      <dt>{t('editor.source.boundaryGroupBusLabel')}</dt>
                      <dd>{t('editor.source.boundaryGroupBus')}</dd>
                    </div>
                    <div className="boundary-group-row">
                      <dt>{t('editor.source.boundaryGroupDiagLabel')}</dt>
                      <dd>{t('editor.source.boundaryGroupDiag')}</dd>
                    </div>
                    <div className="boundary-group-row">
                      <dt>{t('editor.source.boundaryGroupIoLabel')}</dt>
                      <dd>{t('editor.source.boundaryGroupIo')}</dd>
                    </div>
                  </dl>
                </Disclosure>
              </section>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="start-page stage-reading">
      <header>
        <h1>{t('editor.source.heading')}</h1>
        <p data-copy-role="standing" data-copy-key="editor.source.retained">
          {t('editor.source.retained')}
        </p>
      </header>
      <div>
        {actionsBar}
        <CommandReasons commands={entryCommands} id={reasonsId} />
        {formContent}
      </div>
    </div>
  );
}
