import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../shared/ui/Button';
import { message, useLocale } from '../i18n';
import { displayPath } from '../pathDisplay';
import { editorScopeKeys, editorStatusKeys } from '../i18n/editors';
import type { Message } from '../i18n';
import {
  Ban,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDashed,
  CircleX,
  History,
  Hammer,
  FileCode,
  MonitorCheck,
  ListChecks,
  LoaderCircle,
  Maximize2,
  Minimize2,
  TriangleAlert,
} from 'lucide-react';
import type { Workbench } from './useWorkbench';
import type { ToolWindow } from './shellState';
import {
  ProblemsExportReportAction,
  ProblemsTable,
  ProblemsValidateAction,
  RejectionDetails,
} from './Problems';
import { CopyText, OwnedLog } from '../shared/ui/Dialog';
import { Disclosure, EmptyState } from '../shared/ui/Primitives';
import { PanelResizeHandle } from '../shared/ui/PanelResizeHandle';
import { commandLabel } from '../shared/ui/labels';
import { iconSize } from '../shared/ui/icons';
import { CommandActions } from './CommandActions';
import { commandById } from './commands';
import { Tooltip } from '../shared/ui/Tooltip';

type ToolWindowsView = Workbench;

export const toolLabels: Record<ToolWindow, Message> = {
  problems: message('editor.tools.tab.problems'),
  generation: message('editor.tools.tab.generation'),
  build: message('editor.tools.tab.build'),
  host: message('editor.tools.tab.host'),
  log: message('editor.tools.tab.log'),
};

const toolIcons = {
  problems: ListChecks,
  generation: FileCode,
  build: Hammer,
  host: MonitorCheck,
  log: History,
};
const toolStages = { generation: 'generate', build: 'build', host: 'virtual' } as const;

function ToolStatusIcon({ status }: { status: string }) {
  if (status === 'done' || status === 'passed') {
    return (
      <CircleCheck
        size={iconSize.inline}
        className="tool-status-icon is-success"
        aria-hidden="true"
      />
    );
  }
  if (status === 'failed') {
    return (
      <CircleX size={iconSize.inline} className="tool-status-icon is-error" aria-hidden="true" />
    );
  }
  if (status === 'running') {
    return (
      <LoaderCircle
        size={iconSize.inline}
        className="tool-status-icon is-running"
        aria-hidden="true"
      />
    );
  }
  if (status === 'stale' || status === 'unsupported') {
    return (
      <TriangleAlert
        size={iconSize.inline}
        className="tool-status-icon is-warning"
        aria-hidden="true"
      />
    );
  }
  if (status === 'not_applicable') {
    return <Ban size={iconSize.inline} className="tool-status-icon is-muted" aria-hidden="true" />;
  }
  if (status === 'not_run' || status === 'pending') {
    return (
      <CircleDashed
        size={iconSize.inline}
        className="tool-status-icon is-muted"
        aria-hidden="true"
      />
    );
  }
  return (
    <History size={iconSize.inline} className="tool-status-icon is-muted" aria-hidden="true" />
  );
}

export function ToolWindows({
  controller: c,
  bottomBar,
}: {
  controller: ToolWindowsView;
  bottomBar?: HTMLDivElement | null;
}) {
  const header = useRef<HTMLDivElement>(null);
  // Keep the same controls (and their focus) when docking the tab strip in the footer.
  const [strip] = useState(() => document.createElement('div'));
  const { t, text } = useLocale();
  const [retainedWindow, setRetainedWindow] = useState<ToolWindow | null>(c.toolWindow);
  const [maximized, setMaximized] = useState(false);
  if (c.toolWindow !== null && c.toolWindow !== retainedWindow) {
    setRetainedWindow(c.toolWindow);
  }
  if (c.toolWindow === null && maximized) {
    setMaximized(false);
  }
  useEffect(() => {
    if (c.toolWindow !== null || retainedWindow === null) return;
    const reducedMotion =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setRetainedWindow(null), reducedMotion ? 0 : 180);
    return () => window.clearTimeout(timer);
  }, [c.toolWindow, retainedWindow]);
  const visibleWindow = c.toolWindow ?? retainedWindow;
  const open = c.toolWindow !== null;
  // Detach only on unmount. During a move the next layout effect still needs the focused button.
  useLayoutEffect(() => () => strip.remove(), [strip]);
  useLayoutEffect(() => {
    const dock = open ? header.current : (bottomBar ?? header.current);
    const focused = document.activeElement;
    dock?.appendChild(strip);
    if (focused instanceof HTMLElement && strip.contains(focused))
      focused.focus({ preventScroll: true });
  }, [bottomBar, open, strip]);
  const isMaximized = open && maximized;
  const recentLogs = (c.operationLog ?? []).slice(-100);
  const validateCommand = c.commands?.find((entry) => entry.id === 'validate');
  const canRunValidate = Boolean(validateCommand && !validateCommand.reason);
  return (
    <section
      className={`bottom-tools${open ? ' is-open' : ''}${isMaximized ? ' is-maximized' : ''}`}
      aria-label={t('editor.tools.heading')}
    >
      {open && !isMaximized ? <PanelResizeHandle kind="tools" /> : null}
      <div ref={header} className="tool-header" />
      {createPortal(
        <nav className="tool-tabs" aria-label={t('editor.tools.bottom')}>
          <div className="tool-tabs-list">
            {(Object.keys(toolLabels) as ToolWindow[]).map((key) => {
              const Icon = toolIcons[key];
              const label = text(toolLabels[key]);
              const stage = key === 'problems' || key === 'log' ? null : c.stages[toolStages[key]];
              return (
                <Tooltip
                  key={key}
                  label={stage ? label + ' · ' + t(editorStatusKeys[stage.state]) : label}
                  side="top"
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    aria-pressed={c.toolWindow === key}
                    icon={
                      <span className="tool-tab-icon" aria-hidden="true">
                        <Icon size={iconSize.inline} />
                      </span>
                    }
                    onClick={() => c.setToolWindow(c.toolWindow === key ? null : key)}
                  >
                    <span className="tool-tab-label">{label}</span>

                    {key === 'problems' ? (
                      <>
                        <small>{c.problemCount}</small>
                        {c.errorCount > 0 ? (
                          <span
                            className="tool-count is-error"
                            aria-label={t('editor.tree.errors', { count: c.errorCount })}
                          >
                            <CircleX size={12} aria-hidden="true" />
                            {c.errorCount}
                          </span>
                        ) : null}
                        {c.warningCount > 0 ? (
                          <span
                            className="tool-count is-warning"
                            aria-label={t('editor.tree.warnings', { count: c.warningCount })}
                          >
                            <TriangleAlert size={12} aria-hidden="true" />
                            {c.warningCount}
                          </span>
                        ) : null}
                      </>
                    ) : stage ? (
                      <ToolStatusIcon status={stage.state} />
                    ) : null}
                  </Button>
                </Tooltip>
              );
            })}
          </div>
          <div className="tool-tabs-actions">
            {open && visibleWindow === 'problems' ? (
              <div className="tool-header-actions">
                <ProblemsExportReportAction controller={c} />
                <ProblemsValidateAction controller={c} />
              </div>
            ) : null}
            {open ? (
              <Tooltip
                label={t(isMaximized ? 'editor.tools.restoreHeight' : 'editor.tools.maximize')}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  className="tool-tabs-maximize"
                  data-testid="bottom-panel-maximize"
                  aria-label={t(
                    isMaximized ? 'editor.tools.restoreHeight' : 'editor.tools.maximize',
                  )}
                  aria-pressed={isMaximized}
                  onClick={() => setMaximized((previous) => !previous)}
                  icon={
                    isMaximized ? (
                      <Minimize2 size={iconSize.inline} aria-hidden="true" />
                    ) : (
                      <Maximize2 size={iconSize.inline} aria-hidden="true" />
                    )
                  }
                />
              </Tooltip>
            ) : null}
            <Tooltip label={t(open ? 'editor.tools.collapse' : 'editor.tools.expand')}>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                className="tool-tabs-toggle"
                data-testid="bottom-panel-toggle"
                aria-label={t(open ? 'editor.tools.collapse' : 'editor.tools.expand')}
                aria-expanded={open}
                onClick={() => c.setToolWindow(open ? null : (c.lastToolWindow ?? 'problems'))}
                icon={
                  open ? (
                    <ChevronDown size={iconSize.control} aria-hidden="true" />
                  ) : (
                    <ChevronUp size={iconSize.control} aria-hidden="true" />
                  )
                }
              />
            </Tooltip>
          </div>
        </nav>,
        strip,
      )}
      <div
        className={`tool-content${open ? '' : ' is-collapsed'}`}
        role={open ? 'region' : undefined}
        aria-label={visibleWindow ? text(toolLabels[visibleWindow]) : undefined}
        aria-hidden={!open || undefined}
        inert={!open || undefined}
      >
        {visibleWindow ? (
          <>
            {visibleWindow === 'problems' ? (
              <div>
                <div className="validation-scopes">
                  <p className="field-help" data-copy-role="detail">
                    {t('editor.tools.automaticChecks')}
                  </p>
                  {c.projection?.validation.map((scope) => (
                    <Disclosure
                      key={scope.scope}
                      variant="inline"
                      className="validation-scope-item"
                      label={
                        <span className="validation-scope-label">
                          <ToolStatusIcon status={scope.status} />
                          <span>
                            {t(editorScopeKeys[scope.scope])} · {t(editorStatusKeys[scope.status])}
                          </span>
                        </span>
                      }
                    >
                      {scope.coverage.map((coverage) => (
                        <p key={coverage.ruleId}>
                          {coverage.ruleId} ·{' '}
                          {coverage.supported
                            ? t('editor.tools.supported')
                            : t('editor.tools.unsupported')}{' '}
                          · {text(coverage.reason ?? '')}
                        </p>
                      ))}
                    </Disclosure>
                  ))}
                </div>
                <RejectionDetails controller={c} />
                <ProblemsTable controller={c} />
                {!c.problemCount ? (
                  <EmptyState
                    compact
                    title={t('editor.tools.noProblems')}
                    action={
                      canRunValidate && validateCommand
                        ? {
                            label: text(validateCommand.label),
                            variant: 'ghost',
                            onClick: () => void validateCommand.run(),
                          }
                        : undefined
                    }
                  />
                ) : null}
              </div>
            ) : null}
            {visibleWindow === 'generation' ? (
              <div>
                <p role="status" className="tool-status-line">
                  <ToolStatusIcon status={c.stages.generate.state} />
                  <span>
                    {t(editorStatusKeys[c.stages.generate.state])} ·{' '}
                    {displayPath(text(c.stages.generate.detail))}
                  </span>
                </p>
                {c.generated ? (
                  <>
                    <p className="mono path-text">{displayPath(c.generated.outputDirectory)}</p>
                    <CopyText
                      text={displayPath(c.generated.outputDirectory)}
                      label={t('action.copyPath')}
                    />
                    <ul>
                      {c.generated.files.map((file) => (
                        <li key={file} className="mono">
                          {file}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>{t('editor.tools.noGeneration')}</p>
                )}
              </div>
            ) : null}
            {visibleWindow === 'build' ? (
              <div>
                <p role="status" className="tool-status-line">
                  <ToolStatusIcon status={c.stages.build.state} />
                  <span>
                    {t(editorStatusKeys[c.stages.build.state])} ·{' '}
                    {displayPath(text(c.stages.build.detail))}
                  </span>
                </p>
                <CommandActions
                  actions={[
                    ...(c.workspace?.integrationCandidate
                      ? [{ command: commandById(c, 'preflight') }]
                      : []),
                    { command: commandById(c, 'build-ecu') },
                  ]}
                />
                {c.preflight ? (
                  <OwnedLog
                    text={c.preflight.logs.map(text).join('\n')}
                    label={t('editor.tools.preflightLabel', {
                      status: t(editorStatusKeys[c.preflight.status]),
                    })}
                  />
                ) : null}
                {c.built ? (
                  <>
                    <p className="mono path-text">{displayPath(c.built.binaryPath)}</p>
                    <CopyText text={displayPath(c.built.binaryPath)} label={t('action.copyPath')} />
                    <OwnedLog text={c.built.log} label={t('shell.delivery.buildLog')} />
                  </>
                ) : null}
              </div>
            ) : null}
            {visibleWindow === 'host' ? (
              <div>
                <p role="status" className="tool-status-line">
                  <ToolStatusIcon status={c.stages.virtual.state} />
                  <span>
                    {t(editorStatusKeys[c.stages.virtual.state])} · {text(c.stages.virtual.detail)}
                  </span>
                </p>
                <CommandActions actions={[{ command: commandById(c, 'verify-ecu') }]} />
                {c.virtualResult && c.virtualResult.outcome !== 'not_applicable' ? (
                  <OwnedLog
                    text={c.virtualResult.log}
                    label={
                      c.virtualResult.passed
                        ? t('editor.tools.hostPassed')
                        : t('editor.tools.hostFailed')
                    }
                  />
                ) : null}
              </div>
            ) : null}
            {visibleWindow === 'log' ? (
              <div className="tool-log-panel">
                <div className="tool-log-bar">
                  <p
                    className="field-help"
                    data-copy-role="standing"
                    data-copy-key="editor.tools.sessionHelp"
                  >
                    {t('editor.tools.sessionHelp')}
                  </p>
                  {recentLogs.length > 0 ? (
                    <CopyText
                      text={() =>
                        c.operationLog
                          .map((entry) => {
                            const head = `${commandLabel(entry.command)} · ${t(editorStatusKeys[entry.outcome])}`;
                            const body = entry.detail ? text(entry.detail).trim() : '';
                            return body ? `${head}\n${body}` : head;
                          })
                          .join('\n\n')
                      }
                      label={t('action.copyLog')}
                    />
                  ) : null}
                </div>
                {recentLogs.length === 0 ? (
                  <EmptyState
                    compact
                    title={t('editor.tools.logEmpty')}
                    action={
                      canRunValidate && validateCommand
                        ? {
                            label: text(validateCommand.label),
                            variant: 'ghost',
                            onClick: () => void validateCommand.run(),
                          }
                        : undefined
                    }
                  />
                ) : (
                  recentLogs.map((entry, index) => {
                    const detailText = entry.detail ? text(entry.detail).trim() : '';
                    const entryLabel = `${commandLabel(entry.command)} · ${t(editorStatusKeys[entry.outcome])}`;
                    const entryToneClass =
                      entry.outcome === 'failed'
                        ? ' is-failed'
                        : entry.outcome === 'not_applicable'
                          ? ' is-not-applicable'
                          : '';
                    if (!detailText) {
                      return (
                        <div
                          key={`${entry.command}-${index}`}
                          data-log-outcome={entry.outcome}
                          className={`tool-log-entry tool-log-plain${entryToneClass}`}
                        >
                          <span className="tool-log-summary">
                            <ToolStatusIcon status={entry.outcome} />
                            <span>{entryLabel}</span>
                          </span>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={`${entry.command}-${index}`}
                        data-log-outcome={entry.outcome}
                        className={`tool-log-entry${entryToneClass}`}
                      >
                        <div className="tool-log-disclosure-row">
                          <Disclosure
                            variant="inline"
                            className="tool-log-disclosure"
                            label={
                              <span className="tool-log-summary">
                                <ToolStatusIcon status={entry.outcome} />
                                <span>{entryLabel}</span>
                              </span>
                            }
                          >
                            <OwnedLog text={entry.detail!} label={t('editor.dialog.details')} />
                          </Disclosure>
                          {entry.outcome === 'failed' ? (
                            <div className="tool-log-error-copy">
                              <CopyText text={detailText} label={t('action.copyDetails')} />
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
