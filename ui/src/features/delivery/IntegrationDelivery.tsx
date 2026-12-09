import {
  ArrowRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  Cpu,
  ExternalLink,
  FolderOpen,
  History,
  LoaderCircle,
  RotateCcw,
} from 'lucide-react';
import { CopyText, OwnedLog } from '../../shared/ui/Dialog';
import { SelectField } from '../../shared/ui/SelectField';
import { Tooltip } from '../../shared/ui/Tooltip';
import { CommandActions } from '../../app/CommandActions';
import { commandById } from '../../app/commands';
import { useLocale } from '../../i18n';
import type { StageState } from './stages';
import { targetLabel } from '../../shared/ui/labels';
import { displayPath } from '../../pathDisplay';
import type { BuildTarget } from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { projectNeedsSave } from '../project/state';
import type { Workbench } from '../../app/useWorkbench';

type DeliveryView = Workbench;

export function IntegrationDelivery({
  controller,
  active,
}: {
  controller: DeliveryView;
  active: boolean;
}) {
  const { t, text } = useLocale();
  const {
    workspace,
    native,
    ecuOutputDirectory: output,
    buildDirectory,
    buildTarget: target,
    generationPreview: preview,
    generated,
    built,
    virtualResult: verified,
    changeEcuOutput: changeOutput,
    changeEcuBuildDirectory: changeBuildDirectory,
    chooseDirectory,
  } = controller;
  if (!workspace) return null;
  const busy = Boolean(controller.busy);
  const sourceReady = !projectNeedsSave(controller) && !controller.unapplied;
  const command = (id: string) => commandById(controller, id);
  const handoff = controller.generationKind === 'handoff';
  const labels: Record<StageState, string> = {
    pending: t('shell.stage.pending'),
    running: t('shell.stage.running'),
    done: t('shell.stage.done'),
    failed: t('shell.stage.failed'),
    stale: t('shell.stage.stale'),
  };
  const icons = {
    pending: CircleDashed,
    running: LoaderCircle,
    done: CircleCheck,
    failed: CircleX,
    stale: History,
  };
  const downstream = (state: StageState): StageState => (sourceReady ? state : 'stale');
  const stages: [string, StageState, string][] = [
    [
      t('shell.stage.save'),
      sourceReady ? 'done' : 'pending',
      sourceReady ? t('shell.stage.saved') : t('shell.stage.unsavedDraft'),
    ],
    [
      t('shell.stage.validate'),
      downstream(controller.stages.validate.state),
      sourceReady ? labels[controller.stages.validate.state] : t('shell.stage.revalidate'),
    ],
    ...(
      [
        ['shell.stage.generate', controller.stages.generate.state],
        ['shell.stage.build', controller.stages.build.state],
        ['shell.stage.host', controller.stages.virtual.state],
      ] as const
    ).map(([name, state]): [string, StageState, string] => [
      t(name),
      downstream(state),
      labels[downstream(state)],
    ]),
  ];
  // The latest result of this page's own steps; never a hint left over from before.
  const failed = (['virtual', 'build', 'generate'] as const).find(
    (key) => controller.stages[key].state === 'failed',
  );
  const guidance = busy
    ? t('shell.busy', { operation: text(controller.busy) })
    : failed
      ? t('shell.delivery.failedStage', { detail: text(controller.stages[failed].detail) })
      : verified
        ? verified.passed
          ? t('shell.delivery.verified')
          : t('shell.delivery.verifyFailed')
        : built
          ? t('shell.delivery.built', { path: displayPath(built.binaryPath) })
          : generated
            ? t('shell.delivery.generated', {
                count: generated.files.length,
                directory: displayPath(generated.outputDirectory),
              })
            : preview
              ? t('shell.delivery.previewed', { count: preview.files.length })
              : t('shell.delivery.directoryHint');
  const buildOrVerifySucceeded =
    !busy &&
    !failed &&
    Boolean(
      verified?.passed ||
      built ||
      controller.stages.build.state === 'done' ||
      controller.stages.virtual.state === 'done',
    );
  const guidanceSuccess = !busy && !failed && Boolean(verified?.passed || built || generated);
  const projectPaths = controller.capabilities?.projectPaths ?? null;
  const canRestoreDefaults = Boolean(
    projectPaths &&
    (projectPaths.hasLocalOverride ||
      output !== projectPaths.defaultEcuOutputDirectory ||
      buildDirectory !== projectPaths.defaultBuildDirectory),
  );
  const choose = (onChoose: (path: string) => void, defaultPath?: string | null) => (
    <button
      type="button"
      disabled={busy || !native}
      onClick={() => void chooseDirectory(onChoose, defaultPath)}
    >
      <FolderOpen size={iconSize.control} aria-hidden="true" />
      {t('action.browse')}
    </button>
  );
  return (
    <div
      className="workflow-page stage-wide delivery-view"
      hidden={!active}
      data-testid="ecu-delivery"
    >
      <div className="section-header">
        <div>
          <p className="eyebrow">{t('shell.delivery.eyebrow')}</p>
          <h2>{t('shell.delivery.title')}</h2>
          <p>{t('shell.delivery.description')}</p>
        </div>
        {projectPaths ? (
          <div className="section-actions">
            <button
              type="button"
              disabled={busy || !native || !canRestoreDefaults}
              data-testid="delivery-restore-defaults"
              onClick={() => controller.restoreDeliveryDefaults?.()}
            >
              <RotateCcw size={iconSize.control} aria-hidden="true" />
              {t('action.restoreDefaults')}
            </button>
          </div>
        ) : null}
      </div>
      <ol className="stage-list">
        {stages.map(([name, state, label], index) => {
          const Icon = icons[state];
          return (
            <li className={`stage ${state}`} key={name} title={`${name} · ${label}`}>
              <span className="stage-number">{index + 1}</span>
              <div className="stage-copy">
                <strong>{name}</strong>
              </div>
              <span className="stage-pill" data-stage={name}>
                <Icon size={iconSize.inline} aria-hidden="true" />
                <span>{label}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="field-help">{t('shell.delivery.outsideProduct')}</p>
      {controller.applicationWarnings.length || controller.applicationRecoveryFiles.length ? (
        <section className="delivery-step">
          <h3>{t('shell.delivery.liveSource')}</h3>
          {controller.applicationWarnings.map((warning, index) => (
            <p key={index} className="notice info">
              {text(warning)}
            </p>
          ))}
          {controller.applicationRecoveryFiles.length ? (
            <>
              <p className="error-text">{t('shell.delivery.recoveryWarning')}</p>
              <ul>
                {controller.applicationRecoveryFiles.map((path) => (
                  <li key={path} className="mono path-text">
                    {displayPath(path)}
                    <CopyText text={displayPath(path)} label={t('action.copyPath')} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}
      <section className="delivery-step">
        <h3>{t('shell.stage.generate')}</h3>
        <div className="form-fields">
          <label>
            {t('shell.delivery.target')}
            <SelectField
              ariaLabel={t('shell.delivery.target')}
              value={target}
              disabled={busy}
              onValueChange={(next) => void controller.changeTarget(next as BuildTarget)}
              options={(['windows-x64-controlled-v1', 'linux-x64-controlled-v1'] as const).map(
                (value) => ({ value, label: targetLabel(value) }),
              )}
            />
          </label>
          <label>
            {t('shell.delivery.output')}
            <div className="path-picker">
              <input
                aria-label={t('shell.delivery.output')}
                value={displayPath(output)}
                disabled={busy}
                onChange={(e) => changeOutput(e.target.value)}
                onBlur={() =>
                  void controller.persistProjectPaths?.({
                    ecuOutputDirectory: output,
                    buildDirectory: null,
                    dbcExportDirectory: null,
                  })
                }
              />
              {choose((path) => changeOutput(path, true), output || projectPaths?.projectRoot)}
              <Tooltip label={t('action.openInFileManager')}>
                <button
                  type="button"
                  className="icon-button"
                  data-testid="delivery-open-output-dir"
                  aria-label={t('action.openInFileManager')}
                  disabled={busy || !native || !output.trim()}
                  onClick={() => void controller.openInFileManager?.(output)}
                >
                  <ExternalLink size={iconSize.control} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </label>
          {projectPaths?.hasLocalOverride ? (
            <p className="field-help">{t('shell.delivery.customPathHint')}</p>
          ) : null}
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={handoff}
              disabled={busy}
              onChange={(e) => {
                controller.setGenerationKind(e.target.checked ? 'handoff' : 'project');
                changeOutput(output);
              }}
            />
            {t('shell.delivery.metadata')}
          </label>
        </div>
        {/* Generation itself is confirmed in the preview dialog, once. */}
        <CommandActions
          actions={[
            {
              command: command('preview'),
              className: 'primary-button',
            },
            { command: command('preflight') },
          ]}
        />
      </section>
      <section className="delivery-step">
        <h3>{t('shell.stage.build')}</h3>
        <div className="form-fields">
          <label>
            {t('shell.delivery.buildDirectory')}
            <div className="path-picker">
              <input
                aria-label={t('shell.delivery.buildDirectory')}
                value={displayPath(buildDirectory)}
                disabled={busy}
                onChange={(e) => changeBuildDirectory(e.target.value)}
                onBlur={() =>
                  void controller.persistProjectPaths?.({
                    ecuOutputDirectory: null,
                    buildDirectory,
                    dbcExportDirectory: null,
                  })
                }
              />
              {choose(
                (path) => changeBuildDirectory(path, true),
                buildDirectory || projectPaths?.projectRoot,
              )}
              <Tooltip label={t('action.openInFileManager')}>
                <button
                  type="button"
                  className="icon-button"
                  data-testid="delivery-open-build-dir"
                  aria-label={t('action.openInFileManager')}
                  disabled={busy || !native || !buildDirectory.trim()}
                  onClick={() => void controller.openInFileManager?.(buildDirectory)}
                >
                  <ExternalLink size={iconSize.control} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </label>
        </div>
        <CommandActions
          actions={[
            {
              command: command('build-ecu'),
              className: 'primary-button',
            },
          ]}
        />
      </section>
      <section className="delivery-step">
        <h3>{t('shell.stage.host')}</h3>
        <CommandActions
          actions={[
            {
              command: command('verify-ecu'),
              className: 'primary-button',
            },
          ]}
        />
      </section>
      <div
        className={`page-guidance delivery-result-bar${failed ? ' error' : guidanceSuccess ? ' success' : ''}`}
      >
        <div className="delivery-result-copy">
          {failed ? (
            <CircleX size={iconSize.control} className="delivery-result-icon" aria-hidden="true" />
          ) : guidanceSuccess ? (
            <CircleCheck
              size={iconSize.control}
              className="delivery-result-icon"
              aria-hidden="true"
            />
          ) : null}
          <span role="status">{guidance}</span>
        </div>
        <div className="delivery-result-actions">
          {!busy && !failed && (built || generated) ? (
            <>
              <button
                type="button"
                disabled={!native}
                data-testid="delivery-result-open-fm"
                onClick={() =>
                  void controller.openInFileManager?.(
                    built ? built.binaryPath : generated!.outputDirectory,
                  )
                }
              >
                <ExternalLink size={iconSize.control} aria-hidden="true" />
                {t('action.openInFileManager')}
              </button>
              <CopyText
                text={displayPath(built ? built.binaryPath : generated!.outputDirectory)}
                label={t('action.copyPath')}
              />
            </>
          ) : null}
          {buildOrVerifySucceeded ? (
            <button
              type="button"
              className="primary-button delivery-testbench-cta"
              data-testid="delivery-open-testbench"
              onClick={() => controller.openDocument({ kind: 'testbench' })}
            >
              <Cpu size={iconSize.inline} aria-hidden="true" />
              <span>{t('action.openTestbench')}</span>
              <ArrowRight size={iconSize.inline} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {built && <OwnedLog text={built.log} label={t('shell.delivery.buildLog')} />}
      {verified && <OwnedLog text={verified.log} label={t('shell.delivery.behaviorLog')} />}
    </div>
  );
}
