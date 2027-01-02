import { AlertTriangle, ArrowRight } from 'lucide-react';
import { useLocale, type Text } from '../../i18n';
import type { AssemblyProjection, AssemblyTask, SwcInstance, SwcPort } from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { Banner, Button, Disclosure, SelectField, iconSize } from '../../shared/ui';
import { formatPeriodSeconds, shortPathName } from './model/assembly';
import {
  RX_CHAIN_AUTO_VALUE,
  type RxChainFormState,
  type RxChainFormValidation,
  type RxChainMode,
  type RxChainRunnableOption,
} from './rxSignalChainHelpers';

export function RxSignalChainConfigPane({
  form,
  validation,
  assembly,
  assemblyFresh,
  assemblyError,
  rootCompositions,
  packageOptions,
  fileOptions,
  targetLocationOpen,
  hasTargetLocationBlocker,
  onTargetLocationOpenChange,
  tasks,
  selectedTask,
  instanceOptions,
  reuseRPorts,
  reuseRunnables,
  selectedReuseRunnable,
  canKeepExistingTask,
  needsOsTaskButNoneAvailable,
  onModeSwitch,
  onUpdateForm,
  onPackagePathChange,
  onReuseInstanceChange,
  onReuseRunnableChange,
  onTaskPathChange,
  onOpenOsScheduling,
}: {
  form: RxChainFormState;
  validation: RxChainFormValidation;
  assembly: AssemblyProjection | null;
  assemblyFresh: boolean;
  assemblyError: Text | null;
  rootCompositions: string[];
  packageOptions: string[];
  fileOptions: string[];
  targetLocationOpen: boolean;
  hasTargetLocationBlocker: boolean;
  onTargetLocationOpenChange: (open: boolean) => void;
  tasks: AssemblyTask[];
  selectedTask: AssemblyTask | null;
  instanceOptions: Array<{
    instance: SwcInstance;
    label: string;
    sharedCount: number;
  }>;
  reuseRPorts: SwcPort[];
  reuseRunnables: RxChainRunnableOption[];
  selectedReuseRunnable: RxChainRunnableOption | null;
  canKeepExistingTask: boolean;
  needsOsTaskButNoneAvailable: boolean;
  onModeSwitch: (nextMode: RxChainMode) => void;
  onUpdateForm: (patch: Partial<RxChainFormState>) => void;
  onPackagePathChange: (nextPackagePath: string) => void;
  onReuseInstanceChange: (nextInstancePath: string) => void;
  onReuseRunnableChange: (nextRunnablePath: string) => void;
  onTaskPathChange: (nextTaskPath: string) => void;
  onOpenOsScheduling: () => void;
}) {
  const { t } = useLocale();
  const compositionOptions =
    form.composition && !rootCompositions.includes(form.composition)
      ? [form.composition, ...rootCompositions]
      : rootCompositions;
  const showTargetLocationDisclosure =
    packageOptions.length > 0 || fileOptions.length > 0 || hasTargetLocationBlocker;

  return (
    <aside className="rx-chain-config-pane" data-testid="rx-chain-config-pane">
      <div
        className="diag-seg-inline rx-chain-mode-group"
        role="radiogroup"
        aria-label={t('editor.comm.rxChain.targetModeLabel')}
      >
        <Button
          variant="secondary"
          size="sm"
          role="radio"
          aria-checked={form.mode === 'createSwc'}
          className={`diag-toggle-chip${form.mode === 'createSwc' ? ' is-active' : ''}`}
          data-testid="rx-chain-mode-create"
          onClick={() => onModeSwitch('createSwc')}
        >
          {t('editor.comm.rxChain.modeCreateSwc')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          role="radio"
          aria-checked={form.mode === 'reuseInstance'}
          disabled={instanceOptions.length === 0}
          disabledReason={
            instanceOptions.length === 0 ? t('editor.comm.rxChain.noInstancesAvailable') : undefined
          }
          className={`diag-toggle-chip${form.mode === 'reuseInstance' ? ' is-active' : ''}`}
          data-testid="rx-chain-mode-reuse"
          onClick={() => onModeSwitch('reuseInstance')}
        >
          {t('editor.comm.rxChain.modeReuseInstance')}
        </Button>
      </div>

      {form.mode === 'createSwc' ? (
        <div className="rx-chain-form-stack" data-testid="rx-chain-create-form">
          <div className="diag-field">
            <label className="diag-field-label" htmlFor="rx-chain-composition">
              <span>{t('editor.comm.rxChain.compositionLabel')}</span>
            </label>
            <SelectField
              id="rx-chain-composition"
              name="rx-chain-composition"
              value={form.composition}
              options={compositionOptions.map((comp) => ({
                value: comp,
                label: comp,
              }))}
              onValueChange={(next) => onUpdateForm({ composition: next })}
              placeholder={t('editor.common.select')}
            />
          </div>

          <div className="diag-form-grid">
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-type-name">
                <span>{t('editor.comm.rxChain.typeNameLabel')}</span>
              </label>
              <input
                id="rx-chain-type-name"
                type="text"
                className={`mono${validation.errors.typeName ? ' is-invalid' : ''}`}
                value={form.typeName}
                onChange={(e) => onUpdateForm({ typeName: e.target.value })}
                data-testid="rx-chain-create-type-name"
                data-initial-focus=""
              />
            </div>
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-instance-name">
                <span>{t('editor.comm.rxChain.instanceNameLabel')}</span>
              </label>
              <input
                id="rx-chain-instance-name"
                type="text"
                className={`mono${validation.errors.instanceName ? ' is-invalid' : ''}`}
                value={form.instanceName}
                onChange={(e) => onUpdateForm({ instanceName: e.target.value })}
                data-testid="rx-chain-create-instance-name"
              />
            </div>
          </div>

          <div className="diag-form-grid">
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-port-name">
                <span>{t('editor.comm.rxChain.portNameLabel')}</span>
              </label>
              <input
                id="rx-chain-port-name"
                type="text"
                className={`mono${validation.errors.createPortName ? ' is-invalid' : ''}`}
                value={form.createPortName}
                onChange={(e) => onUpdateForm({ createPortName: e.target.value })}
                data-testid="rx-chain-create-port-name"
              />
            </div>
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-runnable-name">
                <span>{t('editor.comm.rxChain.runnableNameLabel')}</span>
              </label>
              <input
                id="rx-chain-runnable-name"
                type="text"
                className={`mono${validation.errors.createRunnableName ? ' is-invalid' : ''}`}
                value={form.createRunnableName}
                onChange={(e) => onUpdateForm({ createRunnableName: e.target.value })}
                data-testid="rx-chain-create-runnable-name"
              />
            </div>
          </div>

          <div className="diag-form-grid">
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-symbol">
                <span>{t('editor.comm.rxChain.symbolLabel')}</span>
              </label>
              <input
                id="rx-chain-symbol"
                type="text"
                className={`mono${validation.errors.createSymbol ? ' is-invalid' : ''}`}
                value={form.createSymbol}
                onChange={(e) => onUpdateForm({ createSymbol: e.target.value })}
                data-testid="rx-chain-create-symbol"
              />
            </div>
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-period">
                <span>{t('editor.comm.rxChain.periodSecondsLabel')}</span>
              </label>
              <input
                id="rx-chain-period"
                type="text"
                inputMode="decimal"
                className={`mono${validation.errors.createPeriodSeconds ? ' is-invalid' : ''}`}
                value={form.createPeriodSeconds}
                onChange={(e) => onUpdateForm({ createPeriodSeconds: e.target.value })}
                data-testid="rx-chain-create-period"
              />
            </div>
          </div>

          {showTargetLocationDisclosure ? (
            <Disclosure
              variant="inline"
              open={targetLocationOpen}
              onOpenChange={onTargetLocationOpenChange}
              label={t('editor.comm.rxChain.targetLocationToggle')}
              className={`rx-chain-target-location${hasTargetLocationBlocker ? ' is-highlighted' : ''}`}
              testId="rx-chain-target-location-disclosure"
            >
              <div className="rx-chain-target-location-fields">
                {hasTargetLocationBlocker ? (
                  <p
                    className="rx-chain-target-location-guidance"
                    data-copy-role="diagnostic"
                    data-testid="rx-chain-target-location-guidance"
                  >
                    {t('editor.comm.rxChain.targetLocationDisambiguateGuidance')}
                  </p>
                ) : null}
                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="rx-chain-package-path">
                    <span>{t('editor.comm.rxChain.packagePathLabel')}</span>
                  </label>
                  <SelectField
                    id="rx-chain-package-path"
                    name="rx-chain-package-path"
                    value={form.packagePath}
                    options={[
                      {
                        value: RX_CHAIN_AUTO_VALUE,
                        label: t('editor.comm.rxChain.autoMatchOption'),
                      },
                      ...packageOptions.map((pkg) => ({
                        value: pkg,
                        label: pkg,
                      })),
                    ]}
                    onValueChange={onPackagePathChange}
                  />
                </div>
                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="rx-chain-target-file">
                    <span>{t('editor.comm.rxChain.targetFileLabel')}</span>
                  </label>
                  <SelectField
                    id="rx-chain-target-file"
                    name="rx-chain-target-file"
                    value={form.targetFile}
                    options={[
                      {
                        value: RX_CHAIN_AUTO_VALUE,
                        label: t('editor.comm.rxChain.autoMatchOption'),
                      },
                      ...fileOptions.map((file) => ({
                        value: file,
                        label: displayPath(file),
                      })),
                    ]}
                    onValueChange={(next) => onUpdateForm({ targetFile: next })}
                  />
                </div>
              </div>
            </Disclosure>
          ) : null}
        </div>
      ) : (
        <div className="rx-chain-form-stack" data-testid="rx-chain-reuse-form">
          <div className="diag-field">
            <label className="diag-field-label" htmlFor="rx-chain-reuse-instance">
              <span>{t('editor.comm.rxChain.targetInstanceLabel')}</span>
            </label>
            <SelectField
              id="rx-chain-reuse-instance"
              name="rx-chain-reuse-instance"
              value={form.reuseInstancePath}
              options={instanceOptions.map((item) => ({
                value: item.instance.path,
                label: item.label,
              }))}
              onValueChange={onReuseInstanceChange}
              placeholder={t('editor.common.select')}
            />
          </div>

          {/* R-Port Strategy */}
          <div className="rx-chain-subform">
            <span className="diag-field-label">{t('editor.comm.rxChain.portStrategyLabel')}</span>
            <div
              className="diag-seg-inline"
              role="radiogroup"
              aria-label={t('editor.comm.rxChain.portStrategyLabel')}
            >
              <Button
                variant="secondary"
                size="sm"
                role="radio"
                aria-checked={form.reusePortMode === 'createPort'}
                className={`diag-toggle-chip${form.reusePortMode === 'createPort' ? ' is-active' : ''}`}
                data-testid="rx-chain-port-mode-create"
                onClick={() => onUpdateForm({ reusePortMode: 'createPort' })}
              >
                {t('editor.comm.rxChain.createPortOption')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                role="radio"
                aria-checked={form.reusePortMode === 'reusePort'}
                disabled={reuseRPorts.length === 0}
                disabledReason={
                  reuseRPorts.length === 0 ? t('editor.comm.rxChain.noRPortsAvailable') : undefined
                }
                className={`diag-toggle-chip${form.reusePortMode === 'reusePort' ? ' is-active' : ''}`}
                data-testid="rx-chain-port-mode-reuse"
                onClick={() =>
                  onUpdateForm({
                    reusePortMode: 'reusePort',
                    reusePortPath: form.reusePortPath || reuseRPorts[0]?.endpoint.port || '',
                  })
                }
              >
                {t('editor.comm.rxChain.reusePortOption')}
              </Button>
            </div>
            {form.reusePortMode === 'createPort' ? (
              <div className="diag-field">
                <label className="diag-field-label" htmlFor="rx-chain-reuse-new-port">
                  <span>{t('editor.comm.rxChain.portNameLabel')}</span>
                </label>
                <input
                  id="rx-chain-reuse-new-port"
                  type="text"
                  className={`mono${validation.errors.reuseNewPortName ? ' is-invalid' : ''}`}
                  value={form.reuseNewPortName}
                  onChange={(e) => onUpdateForm({ reuseNewPortName: e.target.value })}
                  data-testid="rx-chain-reuse-port-name"
                />
              </div>
            ) : (
              <div className="diag-field">
                <label className="diag-field-label" htmlFor="rx-chain-reuse-port-select">
                  <span>{t('editor.comm.rxChain.existingRPortLabel')}</span>
                </label>
                <SelectField
                  id="rx-chain-reuse-port-select"
                  name="rx-chain-reuse-port-select"
                  value={form.reusePortPath}
                  options={reuseRPorts.map((port) => ({
                    value: port.endpoint.port,
                    label: `${shortPathName(port.endpoint.port)} · ${shortPathName(port.interface)}`,
                  }))}
                  onValueChange={(next) => onUpdateForm({ reusePortPath: next })}
                  placeholder={t('editor.common.select')}
                />
              </div>
            )}
          </div>

          {/* Runnable Strategy */}
          <div className="rx-chain-subform">
            <span className="diag-field-label">
              {t('editor.comm.rxChain.runnableStrategyLabel')}
            </span>
            <div
              className="diag-seg-inline"
              role="radiogroup"
              aria-label={t('editor.comm.rxChain.runnableStrategyLabel')}
            >
              <Button
                variant="secondary"
                size="sm"
                role="radio"
                aria-checked={form.reuseRunnableMode === 'reuseRunnable'}
                disabled={reuseRunnables.length === 0}
                disabledReason={
                  reuseRunnables.length === 0
                    ? t('editor.comm.rxChain.noRunnablesAvailable')
                    : undefined
                }
                className={`diag-toggle-chip${form.reuseRunnableMode === 'reuseRunnable' ? ' is-active' : ''}`}
                data-testid="rx-chain-runnable-mode-reuse"
                onClick={() => {
                  const target =
                    reuseRunnables.find((r) => r.runnablePath === form.reuseRunnablePath) ??
                    reuseRunnables[0] ??
                    null;
                  onUpdateForm({
                    reuseRunnableMode: 'reuseRunnable',
                    reuseRunnablePath: target?.runnablePath ?? '',
                    taskMode: target?.state === 'bound' ? 'keepExisting' : 'reuseTask',
                  });
                }}
              >
                {t('editor.comm.rxChain.reuseRunnableOption')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                role="radio"
                aria-checked={form.reuseRunnableMode === 'createRunnable'}
                className={`diag-toggle-chip${form.reuseRunnableMode === 'createRunnable' ? ' is-active' : ''}`}
                data-testid="rx-chain-runnable-mode-create"
                onClick={() =>
                  onUpdateForm({
                    reuseRunnableMode: 'createRunnable',
                    taskMode: 'reuseTask',
                  })
                }
              >
                {t('editor.comm.rxChain.createRunnableOption')}
              </Button>
            </div>
            {form.reuseRunnableMode === 'reuseRunnable' ? (
              <div className="diag-field">
                <label className="diag-field-label" htmlFor="rx-chain-reuse-runnable-select">
                  <span>{t('editor.comm.rxChain.existingRunnableLabel')}</span>
                </label>
                <SelectField
                  id="rx-chain-reuse-runnable-select"
                  name="rx-chain-reuse-runnable-select"
                  value={form.reuseRunnablePath}
                  options={reuseRunnables.map((item) => {
                    const period = formatPeriodSeconds(item.periodSeconds);
                    const binding =
                      item.state === 'bound' && item.task
                        ? shortPathName(item.task)
                        : t('editor.comm.rxChain.unboundTag');
                    return {
                      value: item.runnablePath,
                      label: [item.shortName, period, binding].filter(Boolean).join(' · '),
                    };
                  })}
                  onValueChange={onReuseRunnableChange}
                  placeholder={t('editor.common.select')}
                />
              </div>
            ) : (
              <>
                <div className="diag-form-grid">
                  <div className="diag-field">
                    <label className="diag-field-label" htmlFor="rx-chain-reuse-new-runnable">
                      <span>{t('editor.comm.rxChain.runnableNameLabel')}</span>
                    </label>
                    <input
                      id="rx-chain-reuse-new-runnable"
                      type="text"
                      className={`mono${validation.errors.reuseNewRunnableName ? ' is-invalid' : ''}`}
                      value={form.reuseNewRunnableName}
                      onChange={(e) => onUpdateForm({ reuseNewRunnableName: e.target.value })}
                      data-testid="rx-chain-reuse-runnable-name"
                    />
                  </div>
                  <div className="diag-field">
                    <label className="diag-field-label" htmlFor="rx-chain-reuse-new-period">
                      <span>{t('editor.comm.rxChain.periodSecondsLabel')}</span>
                    </label>
                    <input
                      id="rx-chain-reuse-new-period"
                      type="text"
                      inputMode="decimal"
                      className={`mono${validation.errors.reuseNewPeriodSeconds ? ' is-invalid' : ''}`}
                      value={form.reuseNewPeriodSeconds}
                      onChange={(e) => onUpdateForm({ reuseNewPeriodSeconds: e.target.value })}
                      data-testid="rx-chain-reuse-period"
                    />
                  </div>
                </div>
                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="rx-chain-reuse-new-symbol">
                    <span>{t('editor.comm.rxChain.symbolLabel')}</span>
                  </label>
                  <input
                    id="rx-chain-reuse-new-symbol"
                    type="text"
                    className={`mono${validation.errors.reuseNewSymbol ? ' is-invalid' : ''}`}
                    value={form.reuseNewSymbol}
                    onChange={(e) => onUpdateForm({ reuseNewSymbol: e.target.value })}
                    data-testid="rx-chain-reuse-symbol"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Task Binding Section (Honest capability boundary: reuse existing OS tasks or keep existing binding) */}
      <div className="rx-chain-subform rx-chain-task-section">
        <span className="diag-field-label">{t('editor.comm.rxChain.taskBindingLabel')}</span>
        {canKeepExistingTask ? (
          <div
            className="diag-seg-inline"
            role="radiogroup"
            aria-label={t('editor.comm.rxChain.taskBindingLabel')}
          >
            <Button
              variant="secondary"
              size="sm"
              role="radio"
              aria-checked={form.taskMode === 'keepExisting'}
              className={`diag-toggle-chip${form.taskMode === 'keepExisting' ? ' is-active' : ''}`}
              data-testid="rx-chain-task-mode-keep"
              onClick={() => onUpdateForm({ taskMode: 'keepExisting' })}
            >
              {t('editor.comm.rxChain.keepTaskOption')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              role="radio"
              aria-checked={form.taskMode === 'reuseTask'}
              disabled={tasks.length === 0}
              disabledReason={
                tasks.length === 0 ? t('editor.comm.rxChain.noTasksAvailable') : undefined
              }
              className={`diag-toggle-chip${form.taskMode === 'reuseTask' ? ' is-active' : ''}`}
              data-testid="rx-chain-task-mode-reuse"
              onClick={() =>
                onUpdateForm({
                  taskMode: 'reuseTask',
                  taskPath: form.taskPath || tasks[0]?.path || '',
                  osEventPath: form.taskPath ? form.osEventPath : RX_CHAIN_AUTO_VALUE,
                })
              }
            >
              {t('editor.comm.rxChain.reuseTaskOption')}
            </Button>
          </div>
        ) : null}

        {form.taskMode === 'keepExisting' && canKeepExistingTask ? (
          <p className="rx-chain-keep-task-meta mono">
            {t('editor.comm.rxChain.keepTaskBoundSummary', {
              task: shortPathName(selectedReuseRunnable?.task ?? ''),
            })}
          </p>
        ) : !assemblyFresh ? (
          assemblyError ? null : (
            <p className="rx-chain-status-muted" data-testid="rx-chain-tasks-loading">
              {t('editor.comm.rxChain.loadingAssemblyStatus')}
            </p>
          )
        ) : tasks.length === 0 ? (
          <Banner
            tone="warning"
            className="rx-chain-alert-banner"
            data-testid="rx-chain-no-tasks-banner"
          >
            <div className="rx-chain-alert-main">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              <div className="rx-chain-alert-copy">
                <strong>{t('editor.comm.rxChain.noTasksAvailable')}</strong>
                <span data-copy-role="diagnostic">{t('editor.comm.rxChain.noTasksGuidance')}</span>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowRight size={iconSize.inline - 2} aria-hidden="true" />}
              data-testid="rx-chain-open-os-scheduling"
              onClick={onOpenOsScheduling}
            >
              {t('editor.comm.rxChain.configureOsTasksAction')}
            </Button>
          </Banner>
        ) : (
          <>
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-task-select">
                <span>{t('editor.comm.rxChain.osTaskLabel')}</span>
              </label>
              <SelectField
                id="rx-chain-task-select"
                name="rx-chain-task-select"
                value={form.taskPath}
                options={tasks.map((task) => ({
                  value: task.path,
                  label: [
                    shortPathName(task.path),
                    task.isOwner ? t('editor.comm.rxChain.ownerTaskTag') : null,
                    task.priority !== null ? `P${task.priority}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                }))}
                onValueChange={onTaskPathChange}
                placeholder={t('editor.common.select')}
              />
            </div>
            {selectedTask?.extended && selectedTask.osEvents.length > 0 ? (
              <div className="diag-field">
                <label className="diag-field-label" htmlFor="rx-chain-os-event-select">
                  <span>{t('editor.comm.rxChain.osEventLabel')}</span>
                </label>
                <SelectField
                  id="rx-chain-os-event-select"
                  name="rx-chain-os-event-select"
                  value={form.osEventPath}
                  options={[
                    {
                      value: RX_CHAIN_AUTO_VALUE,
                      label: t('editor.comm.rxChain.autoMatchOption'),
                    },
                    ...selectedTask.osEvents.map((evPath) => ({
                      value: evPath,
                      label: shortPathName(evPath),
                    })),
                  ]}
                  onValueChange={(next) => onUpdateForm({ osEventPath: next })}
                />
              </div>
            ) : null}
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="rx-chain-timing-source-select">
                <span>{t('editor.comm.rxChain.timingSourceLabel')}</span>
              </label>
              <SelectField
                id="rx-chain-timing-source-select"
                name="rx-chain-timing-source-select"
                value={form.timingSourcePath}
                options={[
                  {
                    value: RX_CHAIN_AUTO_VALUE,
                    label: t('editor.comm.rxChain.autoMatchOption'),
                  },
                  ...(assembly?.timingSources ?? []).map((src) => ({
                    value: src,
                    label: shortPathName(src),
                  })),
                ]}
                onValueChange={(next) => onUpdateForm({ timingSourcePath: next })}
              />
            </div>
          </>
        )}
      </div>

      {assemblyFresh && !validation.valid && !needsOsTaskButNoneAvailable ? (
        <p className="cell-hint-err" data-testid="rx-chain-form-invalid">
          {t('editor.comm.rxChain.invalidFormReason')}
        </p>
      ) : null}
    </aside>
  );
}
