import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Ban,
  BookOpen,
  CircleCheck,
  CircleDashed,
  CircleX,
  Cpu,
  ExternalLink,
  FolderOpen,
  History,
  Info,
  Layers,
  LoaderCircle,
  RotateCcw,
  Wrench,
} from 'lucide-react';
import { CopyText, OwnedLog } from '../../shared/ui/Dialog';
import { HelpHint } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { Tooltip } from '../../shared/ui/Tooltip';
import { CommandActions } from '../../app/CommandActions';
import { commandById } from '../../app/commands';
import { useLocale } from '../../i18n';
import type { StageState } from './stages';
import { targetLabel } from '../../shared/ui/labels';
import { displayPath } from '../../pathDisplay';
import type { BuildTarget, DeliveryMode } from '../../ipc/types';
import { iconSize } from '../../shared/ui/icons';
import { projectNeedsSave } from '../project/state';
import type { Workbench } from '../../app/useWorkbench';
import { ExternalSdkSeamSection } from './ExternalSdkSeamSection';
import { deriveExternalSdkStatus } from './externalSdkStatus';

type DeliveryView = Workbench;

export function IntegrationDelivery({
  controller,
  active,
}: {
  controller: DeliveryView;
  active: boolean;
}) {
  const { t, text } = useLocale();
  const [scrollToSdkSeq, setScrollToSdkSeq] = useState(0);
  const deliveryPageRef = useRef<HTMLDivElement | null>(null);
  const sdkModeCardRef = useRef<HTMLButtonElement | null>(null);
  const handledModeCardFocusIdRef = useRef<number | null>(null);
  const {
    workspace,
    native,
    deliveryMode,
    withAppTests,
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
  const configOnly = deliveryMode === 'config-only';
  const externalSdkFocusRequestId = controller.externalSdkFocusRequestId ?? null;
  const consumeExternalSdkFocus = controller.consumeExternalSdkFocus;
  useEffect(() => {
    if (scrollToSdkSeq === 0 || !configOnly) return;
    const node = deliveryPageRef.current?.querySelector<HTMLElement>(
      '[data-testid="delivery-external-sdk-seam"]',
    );
    if (!node || typeof node.scrollIntoView !== 'function') return;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    node.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  }, [scrollToSdkSeq, configOnly]);
  // Non-destructive cross-mode focus: when in Standalone Virtual ECU, focus the External Chip SDK
  // card so the user explicitly chooses whether to switch modes without wiping build/run results.
  useEffect(() => {
    if (
      !active ||
      configOnly ||
      externalSdkFocusRequestId === null ||
      handledModeCardFocusIdRef.current === externalSdkFocusRequestId
    ) {
      return;
    }
    const card = sdkModeCardRef.current;
    if (!card) return;
    handledModeCardFocusIdRef.current = externalSdkFocusRequestId;
    const strip = deliveryPageRef.current?.querySelector<HTMLElement>(
      '[data-testid="delivery-mode-cards"]',
    );
    if (strip && typeof strip.scrollIntoView === 'function') {
      const reduced =
        document.documentElement.dataset.reducedMotion === 'true' ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      strip.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    }
    card.focus();
    consumeExternalSdkFocus?.(externalSdkFocusRequestId);
  }, [active, configOnly, externalSdkFocusRequestId, consumeExternalSdkFocus]);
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
    not_applicable: t('shell.stage.notApplicable'),
  };
  const icons = {
    pending: CircleDashed,
    running: LoaderCircle,
    done: CircleCheck,
    failed: CircleX,
    stale: History,
    not_applicable: Ban,
  };
  const hostApplicability =
    verified?.applicability ?? controller.integrationInspection?.hostVerification ?? null;
  const hostNotApplicable = !configOnly && hostApplicability?.applicable === false;
  const virtualStageState: StageState = hostNotApplicable
    ? 'not_applicable'
    : controller.stages.virtual.state;
  const downstream = (state: StageState): StageState =>
    state === 'not_applicable' ? 'not_applicable' : sourceReady ? state : 'stale';
  const pipelineTail = configOnly
    ? ([['shell.stage.generate', controller.stages.generate.state]] as const)
    : ([
        ['shell.stage.generate', controller.stages.generate.state],
        ['shell.stage.build', controller.stages.build.state],
        ['shell.stage.host', virtualStageState],
      ] as const);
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
    ...pipelineTail.map(([name, state]): [string, StageState, string] => [
      t(name),
      downstream(state),
      labels[downstream(state)],
    ]),
  ];
  // The latest result of this page's own steps; never a hint left over from before.
  const trackedStages = configOnly
    ? (['generate'] as const)
    : hostNotApplicable
      ? (['build', 'generate'] as const)
      : (['virtual', 'build', 'generate'] as const);
  const failed = trackedStages.find((key) => controller.stages[key].state === 'failed');
  const verifiedOutcome = verified
    ? (verified.outcome ?? (verified.passed ? 'passed' : 'failed'))
    : null;
  const guidanceInfo: {
    text: string;
    role: 'standing' | 'diagnostic' | 'data';
    key?: string;
  } = busy
    ? { text: t('shell.busy', { operation: text(controller.busy) }), role: 'data' }
    : failed
      ? {
          text: t('shell.delivery.failedStage', { detail: text(controller.stages[failed].detail) }),
          role: 'diagnostic',
        }
      : !configOnly && verified && verifiedOutcome !== 'not_applicable'
        ? {
            text: verified.passed ? t('shell.delivery.verified') : t('shell.delivery.verifyFailed'),
            role: verified.passed ? 'data' : 'diagnostic',
          }
        : !configOnly && built
          ? {
              text: t(
                hostNotApplicable ? 'shell.delivery.builtCustomProject' : 'shell.delivery.built',
                {
                  path: displayPath(built.binaryPath),
                },
              ),
              role: 'data',
            }
          : generated
            ? {
                text: (() => {
                  const preservedCount = generated.preservedFiles?.length ?? 0;
                  const directory = displayPath(generated.outputDirectory);
                  if (preservedCount > 0) {
                    return t(
                      configOnly
                        ? 'shell.delivery.generatedConfigOnlyWithPreserved'
                        : 'shell.delivery.generatedWithPreserved',
                      {
                        count: generated.files.length,
                        preserved: preservedCount,
                        directory,
                      },
                    );
                  }
                  return t(
                    configOnly ? 'shell.delivery.generatedConfigOnly' : 'shell.delivery.generated',
                    {
                      count: generated.files.length,
                      directory,
                    },
                  );
                })(),
                role: 'data',
              }
            : preview
              ? {
                  text: t('shell.delivery.previewed', { count: preview.files.length }),
                  role: 'data',
                }
              : {
                  text: t(
                    configOnly
                      ? 'shell.delivery.directoryHintConfigOnly'
                      : 'shell.delivery.directoryHint',
                  ),
                  role: 'standing',
                  key: configOnly
                    ? 'shell.delivery.directoryHintConfigOnly'
                    : 'shell.delivery.directoryHint',
                };
  const buildOrVerifySucceeded =
    !configOnly &&
    !busy &&
    !failed &&
    Boolean(
      verified?.passed ||
      built ||
      controller.stages.build.state === 'done' ||
      virtualStageState === 'done',
    );
  const guidanceSuccess =
    !busy && !failed && Boolean((!configOnly && (verified?.passed || built)) || generated);
  const deliveryModeOptions: {
    value: DeliveryMode;
    title: string;
    tag: string;
    oneLiner: string;
    copyKey: string;
  }[] = [
    {
      value: 'standalone-virtual-ecu',
      title: t('shell.delivery.modeStandalone'),
      tag: t('shell.delivery.modeCardHostSilTag'),
      oneLiner: t('shell.delivery.modeCardHostSil'),
      copyKey: 'shell.delivery.modeCardHostSil',
    },
    {
      value: 'config-only',
      title: t('shell.delivery.modeConfigOnly'),
      tag: t('shell.delivery.modeCardConfigOnlyTag'),
      oneLiner: t('shell.delivery.modeCardConfigOnly'),
      copyKey: 'shell.delivery.modeCardConfigOnly',
    },
  ];
  const hasExternalSdkPath = Boolean(controller.externalSdkDirectory?.trim());
  const externalSdkBuild = controller.externalSdkBuild ?? null;
  const externalSdkProbeError = controller.externalSdkProbeError ?? null;
  const effectiveExternalSdkProbe =
    externalSdkProbeError || (externalSdkBuild && !externalSdkBuild.passed)
      ? null
      : (controller.externalSdkProbe ?? null);
  const externalSdkStatus = deriveExternalSdkStatus({
    directory: controller.externalSdkDirectory ?? '',
    probe: effectiveExternalSdkProbe,
    probeError: externalSdkProbeError,
    build: externalSdkBuild,
  });
  const externalSdkCardTag = controller.externalSdkProbing
    ? t('shell.delivery.externalSdkStatusProbing')
    : externalSdkStatus === 'build-passed'
      ? t('shell.delivery.externalSdkStatusBuildPassedCard')
      : externalSdkStatus === 'build-failed'
        ? externalSdkProbeError?.kind === 'context'
          ? t('shell.delivery.externalSdkStatusCheckBlockedCard')
          : externalSdkBuild?.stage === 'stage'
            ? t('shell.delivery.externalSdkStatusStageFailedCard')
            : externalSdkBuild?.stage === 'configure'
              ? t('shell.delivery.externalSdkStatusConfigureFailedCard')
              : t('shell.delivery.externalSdkStatusBuildFailedCard')
        : externalSdkStatus === 'probe-passed'
          ? t('shell.delivery.externalSdkStatusPassed')
          : externalSdkStatus === 'release-confirmation'
            ? t('shell.delivery.externalSdkStatusReleaseCard')
            : externalSdkStatus === 'probe-failed'
              ? t('shell.delivery.externalSdkStatusFailed')
              : externalSdkStatus === 'unprobed'
                ? t('shell.delivery.externalSdkStatusUnprobed')
                : t('shell.delivery.externalSdkStatusUnbound');
  const openExternalSdkSeam = () => {
    if (!configOnly) {
      void controller.changeDeliveryMode?.('config-only');
    }
    setScrollToSdkSeq((seq) => seq + 1);
  };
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
      ref={deliveryPageRef}
      className="workflow-page stage-wide delivery-view"
      hidden={!active}
      data-testid="ecu-delivery"
    >
      <div className="section-header">
        <div>
          <p className="eyebrow">{t('shell.delivery.eyebrow')}</p>
          <h2>{t(configOnly ? 'shell.delivery.configOnlyTitle' : 'shell.delivery.title')}</h2>
        </div>
        {projectPaths ? (
          <div className="section-actions">
            <button
              type="button"
              disabled={busy || !native || !canRestoreDefaults}
              title={
                busy
                  ? t('shell.busy', { operation: text(controller.busy) })
                  : !native
                    ? t('controller.error.desktopRequired')
                    : !canRestoreDefaults
                      ? t('shell.delivery.defaultPathsActive')
                      : undefined
              }
              data-testid="delivery-restore-defaults"
              onClick={() => controller.restoreDeliveryDefaults?.()}
            >
              <RotateCcw size={iconSize.control} aria-hidden="true" />
              {t('action.restoreDefaults')}
            </button>
          </div>
        ) : null}
      </div>
      <div className="delivery-mode-strip" data-testid="delivery-mode-cards">
        <span className="delivery-mode-label" id="delivery-mode-heading">
          {t('shell.delivery.modeLabel')}
        </span>
        <div className="delivery-mode-cards-grid">
          <div
            className="delivery-mode-group"
            role="radiogroup"
            aria-labelledby="delivery-mode-heading"
            data-testid="delivery-mode-selector"
          >
            {deliveryModeOptions.map((option) => {
              const selected = deliveryMode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={busy || !native}
                  className={`delivery-mode-card${selected ? ' is-selected' : ''}`}
                  data-testid={`delivery-mode-${option.value}`}
                  onClick={() => void controller.changeDeliveryMode?.(option.value)}
                >
                  <div className="delivery-mode-card-head">
                    <span className="delivery-mode-card-title">{option.title}</span>
                    <span className="delivery-mode-card-tag is-secondary-tag mono">
                      {option.tag}
                    </span>
                  </div>
                  <span
                    className="delivery-mode-card-line"
                    data-copy-role="standing"
                    data-copy-key={option.copyKey}
                  >
                    {option.oneLiner}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            ref={sdkModeCardRef}
            type="button"
            disabled={busy || !native}
            className={`delivery-mode-card is-sdk-seam is-sdk-${externalSdkStatus}`}
            data-testid="delivery-mode-external-sdk"
            data-sdk-bound={hasExternalSdkPath ? 'true' : 'false'}
            data-sdk-status={externalSdkStatus}
            onClick={openExternalSdkSeam}
          >
            <span className="delivery-mode-card-title">
              <Wrench size={13} aria-hidden="true" />
              <span>{t('shell.delivery.modeCardExternalSdkTitle')}</span>
            </span>
            <span
              className={`delivery-mode-card-tag is-sdk-status is-status-${externalSdkStatus} mono`}
              data-testid="delivery-mode-external-sdk-status"
            >
              {externalSdkCardTag}
            </span>
            <span
              className="delivery-mode-card-line"
              data-copy-role="standing"
              data-copy-key="shell.delivery.modeCardExternalSdk"
            >
              {t('shell.delivery.modeCardExternalSdk')}
            </span>
          </button>
        </div>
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
      <p
        className="field-help"
        data-copy-role="standing"
        data-copy-key="shell.delivery.outsideProduct"
      >
        {t('shell.delivery.outsideProduct')}
      </p>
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
          {!configOnly ? (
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
          ) : null}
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
            <p
              className="field-help"
              data-copy-role="standing"
              data-copy-key="shell.delivery.customPathHint"
            >
              {t('shell.delivery.customPathHint')}
            </p>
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
          {!configOnly ? (
            <div className="delivery-option-block" data-testid="delivery-app-tests-option">
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  data-testid="delivery-with-app-tests"
                  checked={withAppTests}
                  disabled={busy || !native}
                  onChange={(e) => void controller.changeWithAppTests?.(e.target.checked)}
                />
                <span>{t('shell.delivery.withAppTests')}</span>
              </label>
              <p
                className="field-help delivery-option-help"
                data-copy-role="standing"
                data-copy-key="shell.delivery.withAppTestsHint"
              >
                {t('shell.delivery.withAppTestsHint')}
              </p>
            </div>
          ) : null}
        </div>
        {/* Generation itself is confirmed in the preview dialog, once. */}
        <CommandActions
          actions={
            configOnly
              ? [
                  {
                    command: command('preview'),
                    className: 'primary-button',
                  },
                ]
              : [
                  {
                    command: command('preview'),
                    className: 'primary-button',
                  },
                  { command: command('preflight') },
                ]
          }
        />
      </section>
      {configOnly ? (
        <>
          <section
            className="delivery-step delivery-boundary-section"
            data-testid="delivery-config-only-boundary"
          >
            <div className="delivery-section-head-row">
              <h3>{t('shell.delivery.configOnlyBoundaryTitle')}</h3>
              <HelpHint
                label={t('shell.delivery.configOnlyIntegrationHelpLabel')}
                content={t('shell.delivery.configOnlyIntegrationHint')}
                testId="delivery-config-only-integration-help"
              />
            </div>
            <div className="delivery-boundary-grid">
              <div className="delivery-boundary-card is-included">
                <div className="delivery-boundary-head">
                  <Layers size={iconSize.inline} aria-hidden="true" />
                  <strong>{t('shell.delivery.configOnlyIncludedTitle')}</strong>
                </div>
                <p data-copy-role="standing" data-copy-key="shell.delivery.configOnlyIncludedBody">
                  {t('shell.delivery.configOnlyIncludedBody')}
                </p>
              </div>
              <div className="delivery-boundary-card is-excluded">
                <div className="delivery-boundary-head">
                  <Ban size={iconSize.inline} aria-hidden="true" />
                  <strong>{t('shell.delivery.configOnlyExcludedTitle')}</strong>
                </div>
                <p data-copy-role="standing" data-copy-key="shell.delivery.configOnlyExcludedBody">
                  {t('shell.delivery.configOnlyExcludedBody')}
                </p>
              </div>
            </div>
          </section>
          <ExternalSdkSeamSection controller={controller} active={active} />
        </>
      ) : (
        <>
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
          <section className="delivery-step" data-testid="delivery-host-verify-section">
            <div className="host-verify-section-head">
              <h3>{t('shell.stage.host')}</h3>
              {hostNotApplicable ? (
                <span
                  className="host-verify-state-badge is-neutral"
                  data-testid="host-verify-applicability-badge"
                >
                  <Ban size={iconSize.inline} aria-hidden="true" />
                  <span>{t('shell.stage.notApplicable')}</span>
                </span>
              ) : null}
            </div>
            {hostNotApplicable && hostApplicability ? (
              <div
                className="host-verify-applicability-card"
                data-testid="host-verify-not-applicable-card"
              >
                <div className="host-verify-applicability-top">
                  <div className="host-verify-applicability-title-row">
                    <Info size={iconSize.control} aria-hidden="true" />
                    <strong>
                      {t('shell.delivery.hostVerifyPrereqHeading', {
                        met: hostApplicability.prerequisites.filter((item) => item.satisfied)
                          .length,
                        total: hostApplicability.prerequisites.length,
                      })}
                    </strong>
                  </div>
                </div>
                <ul className="host-verify-prereq-list" data-testid="host-verify-prerequisites">
                  {hostApplicability.prerequisites.map((item) => (
                    <li
                      key={item.code}
                      className={`host-verify-prereq-item${item.satisfied ? ' is-met' : ' is-unmet'}`}
                      data-prereq-code={item.code}
                      data-satisfied={item.satisfied ? 'true' : 'false'}
                    >
                      {item.satisfied ? (
                        <CircleCheck size={iconSize.inline} aria-hidden="true" />
                      ) : (
                        <CircleDashed size={iconSize.inline} aria-hidden="true" />
                      )}
                      <span>{text(item.message)}</span>
                    </li>
                  ))}
                </ul>
                <div className="host-verify-applicability-actions">
                  {!buildOrVerifySucceeded ? (
                    <button
                      type="button"
                      className="primary-button delivery-testbench-cta"
                      data-testid="host-verify-open-testbench"
                      onClick={() => controller.openDocument({ kind: 'testbench' })}
                    >
                      <Cpu size={iconSize.inline} aria-hidden="true" />
                      <span>{t('action.openTestbench')}</span>
                      <ArrowRight size={iconSize.inline} aria-hidden="true" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    data-testid="host-verify-custom-test-docs"
                    onClick={() => void controller.openCustomTestDocs?.()}
                  >
                    <BookOpen size={iconSize.inline} aria-hidden="true" />
                    <span>{t('action.openCustomTestDocs')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <CommandActions
                actions={[
                  {
                    command: command('verify-ecu'),
                    className: 'primary-button',
                  },
                ]}
              />
            )}
          </section>
        </>
      )}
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
          <span role="status" data-copy-role={guidanceInfo.role} data-copy-key={guidanceInfo.key}>
            {guidanceInfo.text}
          </span>
        </div>
        <div className="delivery-result-actions">
          {!busy && !failed && ((!configOnly && built) || generated) ? (
            <>
              <button
                type="button"
                disabled={!native}
                data-testid="delivery-result-open-fm"
                onClick={() =>
                  void controller.openInFileManager?.(
                    !configOnly && built ? built.binaryPath : generated!.outputDirectory,
                  )
                }
              >
                <ExternalLink size={iconSize.control} aria-hidden="true" />
                {t('action.openInFileManager')}
              </button>
              <CopyText
                text={displayPath(
                  !configOnly && built ? built.binaryPath : generated!.outputDirectory,
                )}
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
      {!configOnly && built && <OwnedLog text={built.log} label={t('shell.delivery.buildLog')} />}
      {!configOnly && verified && verifiedOutcome !== 'not_applicable' && (
        <OwnedLog text={verified.log} label={t('shell.delivery.behaviorLog')} />
      )}
    </div>
  );
}
