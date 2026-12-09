import { useState } from 'react';
import { Popover } from 'radix-ui';
import { AlertTriangle, CheckCircle2, Play, RefreshCw, Wrench, XCircle } from 'lucide-react';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import type {
  ExecutionToolKind,
  ExecutionTools,
  ToolPathOverrides,
  ToolchainDoctorReport,
  ToolchainOverallStatus,
  ToolchainSmokeReport,
  ToolchainToolCheck,
  ToolchainToolStatus,
} from '../../ipc/types';
import type { Workbench } from '../../app/useWorkbench';
import { OwnedLog } from '../../shared/ui/Dialog';
import { iconSize } from '../../shared/ui/icons';

const TOOL_LABEL_KEY: Record<ExecutionToolKind, string> = {
  compiler: 'shell.settings.compiler',
  cmake: 'shell.settings.cmake',
  ninja: 'shell.settings.ninja',
  objdump: 'shell.settings.objdump',
  git: 'shell.settings.git',
  python: 'shell.settings.python',
};

function statusLabelKey(status: ToolchainToolStatus): string {
  return `shell.doctor.status.${status}`;
}

function sourceLabel(
  tool: ToolchainToolCheck,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (tool.source === 'environment_override') {
    return t('shell.doctor.source.environment_override', { env: tool.envVar });
  }
  return t(`shell.doctor.source.${tool.source}`);
}

function overallLabelKey(status: ToolchainOverallStatus | null, checking: boolean): string {
  if (checking) return 'shell.doctor.checking';
  if (status === 'ready') return 'shell.doctor.overallReady';
  if (status === 'warning') return 'shell.doctor.overallWarning';
  if (status === 'blocked') return 'shell.doctor.overallBlocked';
  return 'shell.doctor.overallIdle';
}

export function buildDraftOverrides(
  draft: ExecutionTools,
  saved: ExecutionTools | null | undefined,
): ToolPathOverrides | null {
  const keys: (keyof ExecutionTools)[] = ['compiler', 'objdump', 'git', 'python', 'cmake', 'ninja'];
  const changed = keys.some((key) => (draft[key] ?? '').trim() !== (saved?.[key] ?? '').trim());
  if (!changed) return null;
  return {
    compiler: draft.compiler.trim() || null,
    objdump: draft.objdump.trim() || null,
    git: draft.git.trim() || null,
    python: draft.python.trim() || null,
    cmake: draft.cmake?.trim() || null,
    ninja: draft.ninja?.trim() || null,
  };
}

interface DoctorPanelProps {
  controller: Workbench;
  draftOverrides: ToolPathOverrides | null;
  onLocateField: (field: keyof ExecutionTools) => void;
}

export function ToolchainDoctorPanel({
  controller: c,
  draftOverrides,
  onLocateField,
}: DoctorPanelProps) {
  const { t, text } = useLocale();
  const report: ToolchainDoctorReport | null = c.doctorReport;
  const smoke: ToolchainSmokeReport | null = c.smokeReport;
  const overall = report?.overallStatus ?? null;
  const overallTone = c.doctorChecking
    ? 'is-checking'
    : overall === 'blocked'
      ? 'is-missing'
      : overall === 'warning'
        ? 'is-warning'
        : overall === 'ready'
          ? 'is-ok'
          : '';

  return (
    <div className="doctor-panel" data-testid="toolchain-doctor-panel">
      <div className="doctor-header">
        <div className="doctor-summary-left">
          <span className={`doctor-dot ${overallTone}`} aria-hidden="true" />
          <span className="doctor-summary-title" data-testid="doctor-overall-status">
            {t(overallLabelKey(overall, c.doctorChecking))}
          </span>
          {report && !c.doctorChecking ? (
            <span className="doctor-duration mono">
              {t('shell.doctor.checkedDuration', { ms: report.durationMs })}
            </span>
          ) : null}
        </div>
        <div className="doctor-actions">
          <button
            type="button"
            disabled={!c.native}
            aria-busy={c.doctorChecking}
            data-testid="doctor-recheck-btn"
            onClick={() => void c.runToolchainDoctor?.(draftOverrides)}
          >
            <RefreshCw size={iconSize.inline} aria-hidden="true" />
            {t('action.runToolchainDoctor')}
          </button>
          <button
            type="button"
            disabled={!c.native || c.smokeRunning}
            aria-busy={c.smokeRunning}
            data-testid="doctor-run-smoke-btn"
            onClick={() => void c.runToolchainSmoke?.(draftOverrides)}
          >
            <Play size={iconSize.inline} aria-hidden="true" />
            {t('action.runToolchainSmoke')}
          </button>
        </div>
      </div>

      {!c.native ? <p className="field-help">{t('shell.doctor.desktopOnly')}</p> : null}

      {report?.usingDraftOverrides ? (
        <p className="doctor-draft-hint" data-testid="doctor-draft-notice">
          {t('shell.doctor.draftNotice')}
        </p>
      ) : null}

      {c.doctorError ? (
        <p className="error-text" role="alert" data-testid="doctor-error">
          {text(c.doctorError)}
        </p>
      ) : null}

      {report ? (
        <div className="doctor-tool-list" data-testid="doctor-tool-list">
          {report.tools.map((tool) => {
            const pathText = tool.resolvedPath
              ? displayPath(tool.resolvedPath)
              : t('shell.doctor.pathMissing');
            const isAbnormal = tool.status === 'warning' || tool.status === 'missing';
            return (
              <div
                key={tool.id}
                className={`doctor-tool-row is-${tool.status}`}
                data-testid={`doctor-tool-${tool.id}`}
                data-status={tool.status}
              >
                <div className="doctor-tool-top">
                  <div className="doctor-tool-identity">
                    <span className={`doctor-dot is-${tool.status}`} aria-hidden="true" />
                    <span className="doctor-tool-name">{t(TOOL_LABEL_KEY[tool.id])}</span>
                    {tool.version ? (
                      <span
                        className="doctor-tool-version mono"
                        title={tool.rawVersionLine ?? tool.version}
                      >
                        {tool.version}
                      </span>
                    ) : tool.resolvedPath ? (
                      <span className="doctor-tool-version muted">
                        {t('shell.doctor.versionUnknown')}
                      </span>
                    ) : null}
                  </div>
                  <span className={`doctor-status-badge is-${tool.status}`}>
                    {t(statusLabelKey(tool.status))}
                  </span>
                </div>
                <div className="doctor-tool-meta">
                  <span className="doctor-tool-path mono" title={pathText}>
                    {pathText}
                  </span>
                  {!(tool.status === 'custom_override' && tool.source === 'custom_override') ? (
                    <span className="doctor-tool-source">{sourceLabel(tool, t)}</span>
                  ) : null}
                </div>
                {isAbnormal && tool.remedy ? (
                  <div className="doctor-remedy-row" data-testid={`doctor-remedy-${tool.id}`}>
                    <div className="doctor-remedy-copy">
                      <p className="doctor-remedy-text">{text(tool.remedy)}</p>
                      {tool.detail ? (
                        <p className="doctor-remedy-detail mono" title={tool.detail}>
                          {tool.detail}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="doctor-locate-btn"
                      data-testid={`doctor-locate-${tool.id}`}
                      onClick={() => onLocateField(tool.settingsField as keyof ExecutionTools)}
                    >
                      {t('action.locateToolSetting')}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {c.smokeRunning ? (
        <div
          className="doctor-smoke-banner is-running"
          role="status"
          data-testid="doctor-smoke-running"
        >
          <span className="doctor-dot is-checking" aria-hidden="true" />
          <span>{t('shell.doctor.smokeRunning')}</span>
        </div>
      ) : c.smokeError ? (
        <div
          className="doctor-smoke-banner is-failed"
          role="alert"
          data-testid="doctor-smoke-error"
        >
          <div className="doctor-smoke-head">
            <XCircle size={iconSize.inline} aria-hidden="true" />
            <span className="doctor-smoke-title">{t('shell.doctor.smokeFailed')}</span>
          </div>
          <p className="doctor-smoke-summary">{text(c.smokeError)}</p>
        </div>
      ) : smoke ? (
        <div
          className={`doctor-smoke-banner ${smoke.passed ? 'is-passed' : 'is-failed'}`}
          role={smoke.passed ? 'status' : 'alert'}
          data-testid="doctor-smoke-result"
          data-passed={smoke.passed ? 'true' : 'false'}
        >
          <div className="doctor-smoke-head">
            {smoke.passed ? (
              <CheckCircle2 size={iconSize.inline} aria-hidden="true" />
            ) : (
              <XCircle size={iconSize.inline} aria-hidden="true" />
            )}
            <span className="doctor-smoke-title">
              {smoke.passed ? t('shell.doctor.smokePassed') : t('shell.doctor.smokeFailed')}
            </span>
            <span className="doctor-smoke-duration mono">
              {t('shell.doctor.checkedDuration', { ms: smoke.durationMs })}
            </span>
          </div>
          <p className="doctor-smoke-summary">{text(smoke.summary)}</p>
          {smoke.compilerPath ? (
            <p className="doctor-smoke-meta mono" title={displayPath(smoke.compilerPath)}>
              {t('shell.doctor.smokeMeta', {
                compiler: displayPath(smoke.compilerPath),
              })}
            </p>
          ) : null}
          {!smoke.passed && (smoke.stderrTail || smoke.stdoutTail) ? (
            <OwnedLog
              text={[smoke.stderrTail, smoke.stdoutTail].filter(Boolean).join('\n')}
              label={t('shell.doctor.smokeStderr')}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function TestbenchDoctorChip({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const [open, setOpen] = useState(false);

  const report = c.doctorReport;
  const smoke = c.smokeReport;
  const nativeBlocked = Boolean(c.executionReason) || !c.capabilities?.nativeExecution;

  const effectiveState: 'checking' | 'blocked' | 'warning' | 'ready' = c.doctorChecking
    ? 'checking'
    : report?.overallStatus === 'blocked' || (!report && nativeBlocked)
      ? 'blocked'
      : report?.overallStatus === 'warning'
        ? 'warning'
        : 'ready';

  const chipLabel =
    effectiveState === 'checking'
      ? t('editor.testbench.doctorChipChecking')
      : effectiveState === 'blocked'
        ? t('editor.testbench.doctorChipBlocked')
        : effectiveState === 'warning'
          ? t('editor.testbench.doctorChipWarning')
          : t('editor.testbench.doctorChipReady');

  const openToolsSettings = () => {
    setOpen(false);
    c.setSettingsCategory('tools');
    c.setSettingsOpen(true);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={`tb-doctor-chip is-${effectiveState}`}
          data-testid="tb-doctor-chip"
          data-doctor-state={effectiveState}
          onClick={() => {
            if (!report && c.native && !c.doctorChecking) {
              void c.runToolchainDoctor?.(null);
            }
          }}
        >
          {effectiveState === 'blocked' ? (
            <AlertTriangle size={iconSize.inline} aria-hidden="true" />
          ) : (
            <span
              className={`doctor-dot is-${effectiveState === 'ready' ? 'ok' : effectiveState}`}
              aria-hidden="true"
            />
          )}
          <span>{chipLabel}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="tb-doctor-popover"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          data-testid="tb-doctor-popover"
        >
          <div className="tb-doctor-popover-head">
            <div className="tb-doctor-popover-title-row">
              <span
                className={`doctor-dot is-${effectiveState === 'ready' ? 'ok' : effectiveState}`}
                aria-hidden="true"
              />
              <span className="tb-doctor-popover-title">
                {t('editor.testbench.doctorPopoverTitle')}
              </span>
            </div>
            {report ? (
              <span className="doctor-duration mono">
                {t('shell.doctor.checkedDuration', { ms: report.durationMs })}
              </span>
            ) : null}
          </div>

          {c.doctorError ? (
            <p className="error-text tb-doctor-popover-msg" role="alert">
              {text(c.doctorError)}
            </p>
          ) : null}

          {report ? (
            <div className="tb-doctor-popover-list">
              {report.tools.map((tool) => {
                const pathText = tool.resolvedPath
                  ? displayPath(tool.resolvedPath)
                  : t('shell.doctor.pathMissing');
                return (
                  <div key={tool.id} className="tb-doctor-popover-row">
                    <div className="tb-doctor-popover-row-top">
                      <span className={`doctor-dot is-${tool.status}`} aria-hidden="true" />
                      <span className="tb-doctor-popover-name">{t(TOOL_LABEL_KEY[tool.id])}</span>
                      <span className="tb-doctor-popover-ver mono" title={tool.version ?? ''}>
                        {tool.version ?? '—'}
                      </span>
                      <span className={`doctor-status-badge is-${tool.status}`}>
                        {t(statusLabelKey(tool.status))}
                      </span>
                    </div>
                    <span className="tb-doctor-popover-path mono" title={pathText}>
                      {pathText}
                    </span>
                    {tool.remedy ? (
                      <span className="tb-doctor-popover-remedy">{text(tool.remedy)}</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="field-help tb-doctor-popover-msg">
              {c.doctorChecking ? t('shell.doctor.checking') : t('shell.doctor.overallIdle')}
            </p>
          )}

          {c.smokeRunning ? (
            <div className="tb-doctor-popover-smoke is-running">
              <span className="doctor-dot is-checking" aria-hidden="true" />
              <span>{t('shell.doctor.smokeRunning')}</span>
            </div>
          ) : smoke ? (
            <div className={`tb-doctor-popover-smoke ${smoke.passed ? 'is-passed' : 'is-failed'}`}>
              {smoke.passed ? (
                <CheckCircle2 size={iconSize.inline} aria-hidden="true" />
              ) : (
                <XCircle size={iconSize.inline} aria-hidden="true" />
              )}
              <span className="tb-doctor-popover-smoke-text" title={text(smoke.summary)}>
                {text(smoke.summary)}
              </span>
            </div>
          ) : null}

          <div className="tb-doctor-popover-actions">
            <button
              type="button"
              disabled={!c.native}
              aria-busy={c.doctorChecking}
              data-testid="tb-doctor-recheck-btn"
              onClick={() => void c.runToolchainDoctor?.(null)}
            >
              <RefreshCw size={iconSize.inline} aria-hidden="true" />
              {t('action.runToolchainDoctor')}
            </button>
            <button
              type="button"
              disabled={!c.native || c.smokeRunning}
              aria-busy={c.smokeRunning}
              data-testid="tb-doctor-smoke-btn"
              onClick={() => void c.runToolchainSmoke?.(null)}
            >
              <Play size={iconSize.inline} aria-hidden="true" />
              {t('action.runToolchainSmoke')}
            </button>
            <button
              type="button"
              data-testid="tb-doctor-open-settings-btn"
              onClick={openToolsSettings}
            >
              <Wrench size={iconSize.inline} aria-hidden="true" />
              {t('action.executionTools')}
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
