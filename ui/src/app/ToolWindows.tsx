import { useEffect, useState } from 'react';
import { message, useLocale } from '../i18n';
import { displayPath } from '../pathDisplay';
import { editorScopeKeys, editorStatusKeys } from '../i18n/editors';
import type { Message } from '../i18n';
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDashed,
  CircleX,
  History,
  LoaderCircle,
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
import { Disclosure } from '../shared/ui/Primitives';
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

export function ToolWindows({ controller: c }: { controller: ToolWindowsView }) {
  const { t, text } = useLocale();
  const [retainedWindow, setRetainedWindow] = useState<ToolWindow | null>(c.toolWindow);
  if (c.toolWindow !== null && c.toolWindow !== retainedWindow) {
    setRetainedWindow(c.toolWindow);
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
  return (
    <section className="bottom-tools" aria-label={t('editor.tools.heading')}>
      {open ? <PanelResizeHandle kind="tools" /> : null}
      <div
        className={`tool-content${open ? '' : ' is-collapsed'}`}
        role={open ? 'region' : undefined}
        aria-label={visibleWindow ? text(toolLabels[visibleWindow]) : undefined}
        aria-hidden={!open || undefined}
        inert={!open || undefined}
      >
        {visibleWindow ? (
          <>
            <header>
              <strong>{text(toolLabels[visibleWindow])}</strong>
              <div className="tool-header-actions">
                {visibleWindow === 'problems' ? (
                  <>
                    <ProblemsExportReportAction controller={c} />
                    <ProblemsValidateAction controller={c} />
                  </>
                ) : null}
              </div>
            </header>
            {visibleWindow === 'problems' ? (
              <div>
                <div className="validation-scopes">
                  <p className="field-help">{t('editor.tools.automaticChecks')}</p>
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
                  <p className="empty-state">{t('editor.tools.noProblems')}</p>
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
                {c.virtualResult ? (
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
              <div>
                <CopyText
                  text={() =>
                    c.operationLog
                      .map(
                        (entry) =>
                          `${commandLabel(entry.command)} (${entry.command}) · ${t(editorStatusKeys[entry.outcome])}\n${text(entry.detail)}`,
                      )
                      .join('\n\n')
                  }
                  label={t('action.copyLog')}
                />
                <p className="field-help">{t('editor.tools.sessionHelp')}</p>
                {c.operationLog.slice(-100).map((entry, index) => (
                  <Disclosure
                    key={`${entry.command}-${index}`}
                    variant="inline"
                    className="tool-log-entry"
                    label={
                      <span className="tool-log-summary">
                        <ToolStatusIcon status={entry.outcome} />
                        <span>
                          {commandLabel(entry.command)} · {t(editorStatusKeys[entry.outcome])}
                        </span>
                      </span>
                    }
                  >
                    <OwnedLog text={entry.detail} label={t('editor.dialog.details')} />
                  </Disclosure>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      <nav className="tool-tabs" aria-label={t('editor.tools.bottom')}>
        <div className="tool-tabs-list">
          {(Object.keys(toolLabels) as ToolWindow[]).map((key) => (
            <button
              key={key}
              type="button"
              className="ghost-button"
              aria-pressed={c.toolWindow === key}
              onClick={() => c.setToolWindow(c.toolWindow === key ? null : key)}
            >
              {text(toolLabels[key])}
              {key === 'problems' ? <small>{c.problemCount}</small> : null}
            </button>
          ))}
        </div>
        <Tooltip label={t(open ? 'editor.tools.collapse' : 'editor.tools.expand')}>
          <button
            type="button"
            className="ghost-button icon-button tool-tabs-toggle"
            data-testid="bottom-panel-toggle"
            aria-label={t(open ? 'editor.tools.collapse' : 'editor.tools.expand')}
            aria-expanded={open}
            onClick={() => c.setToolWindow(open ? null : (c.lastToolWindow ?? 'problems'))}
          >
            {open ? (
              <ChevronDown size={iconSize.control} aria-hidden="true" />
            ) : (
              <ChevronUp size={iconSize.control} aria-hidden="true" />
            )}
          </button>
        </Tooltip>
      </nav>
    </section>
  );
}
