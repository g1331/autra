import { useState } from 'react';
import { Popover } from 'radix-ui';
import { AlertTriangle, CheckCircle2, Play, RefreshCw, Wrench, XCircle } from 'lucide-react';
import { useLocale, type I18nKey } from '../../i18n';
import { doctorStatusKeys } from '../../i18n/shell';
import { displayPath } from '../../pathDisplay';
import type {
  ExecutionToolKind,
  ExecutionTools,
  ToolDiscoverySource,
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
import { Badge, Banner, Button, type Tone } from '../../shared/ui';

function statusBadgeTone(status: ToolchainToolStatus): Tone {
  if (status === 'ok') return 'success';
  if (status === 'custom_override') return 'info';
  if (status === 'warning') return 'warning';
  return 'error';
}

const TOOL_LABEL_KEY: Record<ExecutionToolKind, I18nKey> = {
  compiler: 'shell.settings.compiler',
  cmake: 'shell.settings.cmake',
  ninja: 'shell.settings.ninja',
  objdump: 'shell.settings.objdump',
  git: 'shell.settings.git',
  python: 'shell.settings.python',
};

const DOCTOR_STATUS_LABEL_KEY: Record<ToolchainToolStatus, I18nKey> = doctorStatusKeys;

const DOCTOR_SOURCE_LABEL_KEY: Record<ToolDiscoverySource, I18nKey> = {
  auto_discovered: 'shell.doctor.source.auto_discovered',
  custom_override: 'shell.doctor.source.custom_override',
  environment_override: 'shell.doctor.source.environment_override',
  not_found: 'shell.doctor.source.not_found',
};

function statusLabelKey(status: ToolchainToolStatus): I18nKey {
  return DOCTOR_STATUS_LABEL_KEY[status];
}

function sourceLabel(
  tool: ToolchainToolCheck,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (tool.source === 'environment_override') {
    return t(DOCTOR_SOURCE_LABEL_KEY.environment_override, { env: tool.envVar });
  }
  return t(DOCTOR_SOURCE_LABEL_KEY[tool.source]);
}

function overallLabelKey(status: ToolchainOverallStatus | null, checking: boolean): I18nKey {
  if (checking) return 'shell.doctor.checking';
  if (status === 'ready') return 'shell.doctor.overallReady';
  if (status === 'warning') return 'shell.doctor.overallWarning';
  if (status === 'blocked') return 'shell.doctor.overallBlocked';
  return 'shell.doctor.overallIdle';
}

function nonEmptyOverrideValue(raw: string | null | undefined): string | null {
  return raw && raw.trim().length > 0 ? raw : null;
}

export function buildDraftOverrides(
  draft: ExecutionTools,
  saved: ExecutionTools | null | undefined,
): ToolPathOverrides | null {
  const keys: (keyof ExecutionTools)[] = ['compiler', 'objdump', 'git', 'python', 'cmake', 'ninja'];
  const changed = keys.some(
    (key) => nonEmptyOverrideValue(draft[key]) !== nonEmptyOverrideValue(saved?.[key]),
  );
  if (!changed) return null;
  return {
    compiler: nonEmptyOverrideValue(draft.compiler),
    objdump: nonEmptyOverrideValue(draft.objdump),
    git: nonEmptyOverrideValue(draft.git),
    python: nonEmptyOverrideValue(draft.python),
    cmake: nonEmptyOverrideValue(draft.cmake),
    ninja: nonEmptyOverrideValue(draft.ninja),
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
  const usingDraft = draftOverrides !== null;
  const report: ToolchainDoctorReport | null = usingDraft
    ? (c.draftDoctorReport ?? c.doctorReport)
    : c.doctorReport;
  const doctorChecking = usingDraft ? Boolean(c.draftDoctorChecking) : c.doctorChecking;
  const doctorError = usingDraft ? (c.draftDoctorError ?? null) : c.doctorError;
  const smokeRunning = usingDraft ? Boolean(c.draftSmokeRunning) : c.smokeRunning;
  const smokeError = usingDraft ? (c.draftSmokeError ?? null) : c.smokeError;
  const smoke: ToolchainSmokeReport | null = usingDraft
    ? (c.draftSmokeReport ?? (c.doctorReport?.usingDraftOverrides ? c.smokeReport : null))
    : c.smokeReport;
  const overall = report?.overallStatus ?? null;
  const overallTone = doctorChecking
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
            {t(overallLabelKey(overall, doctorChecking))}
          </span>
          {report && !doctorChecking ? (
            <span className="doctor-duration mono">
              {t('shell.doctor.checkedDuration', { ms: report.durationMs })}
            </span>
          ) : null}
        </div>
        <div className="doctor-actions">
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={iconSize.inline} />}
            disabled={!c.native}
            busy={doctorChecking}
            disabledReason={!c.native ? t('shell.reason.desktop') : undefined}
            data-testid="doctor-recheck-btn"
            onClick={() => void c.runToolchainDoctor?.(draftOverrides)}
          >
            {t('action.runToolchainDoctor')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Play size={iconSize.inline} />}
            disabled={!c.native || smokeRunning}
            busy={smokeRunning}
            disabledReason={
              !c.native
                ? t('shell.reason.desktop')
                : smokeRunning
                  ? t('shell.doctor.smokeRunning')
                  : undefined
            }
            data-testid="doctor-run-smoke-btn"
            onClick={() => void c.runToolchainSmoke?.(draftOverrides)}
          >
            {t('action.runToolchainSmoke')}
          </Button>
        </div>
      </div>

      {!c.native ? (
        <p
          className="field-help"
          data-copy-role="standing"
          data-copy-key="shell.doctor.desktopOnly"
        >
          {t('shell.doctor.desktopOnly')}
        </p>
      ) : null}

      {report?.usingDraftOverrides ? (
        <p
          className="doctor-draft-hint"
          data-testid="doctor-draft-notice"
          data-copy-role="standing"
          data-copy-key="shell.doctor.draftNotice"
        >
          {t('shell.doctor.draftNotice')}
        </p>
      ) : usingDraft ? (
        <p
          className="doctor-draft-hint"
          data-testid="doctor-draft-pending-notice"
          data-copy-role="standing"
          data-copy-key="shell.doctor.draftPendingNotice"
        >
          {t('shell.doctor.draftPendingNotice')}
        </p>
      ) : null}

      {doctorError ? (
        <Banner tone="error" data-testid="doctor-error">
          {text(doctorError)}
        </Banner>
      ) : null}

      {report ? (
        <div className="doctor-tool-list" data-testid="doctor-tool-list">
          {report.tools.map((tool) => {
            const pathText = tool.resolvedPath
              ? displayPath(tool.resolvedPath)
              : t('shell.doctor.pathMissing');
            const isAbnormal = tool.status === 'warning' || tool.status === 'missing';
            const isEnvOverride = tool.source === 'environment_override';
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
                  <Badge tone={statusBadgeTone(tool.status)}>
                    {t(statusLabelKey(tool.status))}
                  </Badge>
                </div>
                <div className="doctor-tool-meta">
                  <span className="doctor-tool-path mono">{pathText}</span>
                  {!(tool.status === 'custom_override' && tool.source === 'custom_override') ? (
                    <span className="doctor-tool-source">{sourceLabel(tool, t)}</span>
                  ) : null}
                </div>
                {isAbnormal && tool.remedy ? (
                  <div className="doctor-remedy-row" data-testid={`doctor-remedy-${tool.id}`}>
                    <div className="doctor-remedy-copy">
                      <p className="doctor-remedy-text">{text(tool.remedy)}</p>
                      {isEnvOverride ? (
                        <p className="doctor-env-hint" data-testid={`doctor-env-hint-${tool.id}`}>
                          {t('shell.doctor.envOverrideRestartHint', { env: tool.envVar })}
                        </p>
                      ) : null}
                      {tool.detail ? (
                        <p className="doctor-remedy-detail mono">{tool.detail}</p>
                      ) : null}
                    </div>
                    {!isEnvOverride ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="doctor-locate-btn"
                        data-testid={`doctor-locate-${tool.id}`}
                        onClick={() => onLocateField(tool.settingsField as keyof ExecutionTools)}
                      >
                        {t('action.locateToolSetting')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {smokeRunning ? (
        <Banner
          tone="info"
          className="doctor-smoke-banner is-running"
          data-testid="doctor-smoke-running"
        >
          <span className="doctor-dot is-checking" aria-hidden="true" />
          <span>{t('shell.doctor.smokeRunning')}</span>
        </Banner>
      ) : smokeError ? (
        <Banner
          tone="error"
          className="doctor-smoke-banner is-failed"
          data-testid="doctor-smoke-error"
        >
          <div className="doctor-smoke-head">
            <XCircle size={iconSize.inline} aria-hidden="true" />
            <span className="doctor-smoke-title">{t('shell.doctor.smokeFailed')}</span>
          </div>
          <p className="doctor-smoke-summary">{text(smokeError)}</p>
        </Banner>
      ) : smoke ? (
        <Banner
          tone={smoke.passed ? 'success' : 'error'}
          className={`doctor-smoke-banner ${smoke.passed ? 'is-passed' : 'is-failed'}`}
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
            <p className="doctor-smoke-meta mono">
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
        </Banner>
      ) : null}
    </div>
  );
}

export function TestbenchDoctorChip({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const [open, setOpen] = useState(false);

  // Testbench always reflects saved-configuration diagnostics, never unsaved settings drafts.
  const report = c.doctorReport?.usingDraftOverrides ? null : c.doctorReport;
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
        <Button
          variant="secondary"
          size="md"
          className={`tb-doctor-chip is-${effectiveState}`}
          icon={
            effectiveState === 'blocked' ? (
              <AlertTriangle size={iconSize.inline} />
            ) : (
              <span
                className={`doctor-dot is-${effectiveState === 'ready' ? 'ok' : effectiveState}`}
              />
            )
          }
          data-testid="tb-doctor-chip"
          data-doctor-state={effectiveState}
          onClick={() => {
            if (!report && c.native && !c.doctorChecking) {
              void c.runToolchainDoctor?.(null);
            }
          }}
        >
          {chipLabel}
        </Button>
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
                  <div
                    key={tool.id}
                    className={`tb-doctor-popover-row is-${tool.status}`}
                    data-testid={`tb-doctor-popover-tool-${tool.id}`}
                    data-status={tool.status}
                  >
                    <div className="tb-doctor-popover-row-top">
                      <span className={`doctor-dot is-${tool.status}`} aria-hidden="true" />
                      <span className="tb-doctor-popover-name">{t(TOOL_LABEL_KEY[tool.id])}</span>
                      <span className="tb-doctor-popover-ver mono" title={tool.version ?? ''}>
                        {tool.version ?? '—'}
                      </span>
                      <Badge tone={statusBadgeTone(tool.status)}>
                        {t(statusLabelKey(tool.status))}
                      </Badge>
                    </div>
                    <span className="tb-doctor-popover-path mono">{pathText}</span>
                    {tool.remedy ? (
                      <span
                        className={`tb-doctor-popover-remedy is-${tool.status}`}
                        data-testid={`tb-doctor-popover-remedy-${tool.id}`}
                      >
                        {text(tool.remedy)}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="field-help tb-doctor-popover-msg" data-copy-role="detail">
              {c.doctorChecking ? t('shell.doctor.checking') : t('shell.doctor.overallIdle')}
            </p>
          )}

          {c.smokeRunning ? (
            <div className="tb-doctor-popover-smoke is-running">
              <span className="doctor-dot is-checking" aria-hidden="true" />
              <span>{t('shell.doctor.smokeRunning')}</span>
            </div>
          ) : c.smokeError ? (
            <div
              className="tb-doctor-popover-smoke is-failed"
              role="alert"
              data-testid="tb-doctor-popover-smoke-error"
            >
              <XCircle size={iconSize.inline} aria-hidden="true" />
              <span className="tb-doctor-popover-smoke-text">{text(c.smokeError)}</span>
            </div>
          ) : smoke ? (
            <div
              className={`tb-doctor-popover-smoke ${smoke.passed ? 'is-passed' : 'is-failed'}`}
              data-testid="tb-doctor-popover-smoke-result"
            >
              {smoke.passed ? (
                <CheckCircle2 size={iconSize.inline} aria-hidden="true" />
              ) : (
                <XCircle size={iconSize.inline} aria-hidden="true" />
              )}
              <span className="tb-doctor-popover-smoke-text">{text(smoke.summary)}</span>
            </div>
          ) : null}

          <div className="tb-doctor-popover-actions">
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={iconSize.inline} />}
              disabled={!c.native}
              busy={c.doctorChecking}
              disabledReason={!c.native ? t('shell.reason.desktop') : undefined}
              data-testid="tb-doctor-recheck-btn"
              onClick={() => void c.runToolchainDoctor?.(null)}
            >
              {t('action.runToolchainDoctor')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Play size={iconSize.inline} />}
              disabled={!c.native || c.smokeRunning}
              busy={c.smokeRunning}
              disabledReason={
                !c.native
                  ? t('shell.reason.desktop')
                  : c.smokeRunning
                    ? t('shell.doctor.smokeRunning')
                    : undefined
              }
              data-testid="tb-doctor-smoke-btn"
              onClick={() => void c.runToolchainSmoke?.(null)}
            >
              {t('action.runToolchainSmoke')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Wrench size={iconSize.inline} />}
              data-testid="tb-doctor-open-settings-btn"
              onClick={openToolsSettings}
            >
              {t('action.executionTools')}
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
