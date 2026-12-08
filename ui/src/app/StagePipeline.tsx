import { ChevronRight } from 'lucide-react';
import { useLocale } from '../i18n';
import { projectNeedsSave } from '../features/project/state';
import type { Workbench } from './useWorkbench';
import { iconSize } from '../shared/ui/icons';

export type PipelineStageId = 'configure' | 'validate' | 'generate' | 'run';
export type PipelineStageVisualState = 'pending' | 'ready' | 'blocked' | 'stale' | 'running';

export type PipelineStageItem = {
  id: PipelineStageId;
  labelKey: string;
  state: PipelineStageVisualState;
  ecuRunning?: boolean;
  badgeCount?: number;
  statusHintKey: string;
  onActivate: () => void;
};

export function computePipelineStages(
  c: Pick<
    Workbench,
    | 'unapplied'
    | 'workspace'
    | 'projection'
    | 'integrationSavePending'
    | 'stages'
    | 'testbenchSnapshot'
    | 'errorCount'
    | 'problemCount'
    | 'openDocument'
    | 'requestSave'
    | 'setToolWindow'
  >,
  runValidate: () => void,
): PipelineStageItem[] {
  const dirty = c.unapplied || projectNeedsSave(c);

  const configureState: PipelineStageVisualState = dirty ? 'stale' : 'ready';
  const configureHint = dirty ? 'shell.stage.pipelineUnsaved' : 'shell.stage.pipelineReady';

  let validateState: PipelineStageVisualState = 'pending';
  let validateHint = 'shell.stage.pipelinePending';
  if (c.stages.validate.state === 'running') {
    validateState = 'running';
    validateHint = 'shell.stage.pipelineRunning';
  } else if (c.errorCount > 0 || c.stages.validate.state === 'failed') {
    validateState = 'blocked';
    validateHint = 'shell.stage.pipelineBlocked';
  } else if (c.stages.validate.state === 'done') {
    validateState = 'ready';
    validateHint = 'shell.stage.pipelineReady';
  } else if (c.stages.validate.state === 'stale' || dirty) {
    validateState = 'stale';
    validateHint = 'shell.stage.pipelineStale';
  }

  let generateState: PipelineStageVisualState = 'pending';
  let generateHint = 'shell.stage.pipelinePending';
  if (c.stages.generate.state === 'running') {
    generateState = 'running';
    generateHint = 'shell.stage.pipelineRunning';
  } else if (c.errorCount > 0 || c.stages.generate.state === 'failed') {
    generateState = 'blocked';
    generateHint = 'shell.stage.pipelineBlocked';
  } else if (c.stages.generate.state === 'done' && !dirty) {
    generateState = 'ready';
    generateHint = 'shell.stage.pipelineReady';
  } else if (c.stages.generate.state === 'stale') {
    generateState = 'stale';
    generateHint = 'shell.stage.pipelineStale';
  }

  let runState: PipelineStageVisualState = 'pending';
  let runHint = 'shell.stage.pipelinePending';
  const tb = c.testbenchSnapshot;
  const tbRunning = tb?.state === 'running';
  const tbStale = tb?.freshness === 'stale' || (tb?.freshness === 'fresh' && dirty);
  const tbFresh = tb?.freshness === 'fresh' && !dirty;
  const ecuLive = Boolean(tbRunning && !tbStale);
  if (ecuLive) {
    runState = 'running';
    runHint = 'shell.stage.pipelineEcuRunning';
  } else if (c.stages.build.state === 'running' || c.stages.virtual.state === 'running') {
    runState = 'running';
    runHint = 'shell.stage.pipelineRunning';
  } else if (tbStale) {
    runState = 'stale';
    runHint = 'shell.stage.pipelineStale';
  } else if (tbFresh) {
    runState = 'ready';
    runHint = 'shell.stage.pipelineReady';
  } else if (c.stages.build.state === 'failed' || c.stages.virtual.state === 'failed') {
    runState = 'blocked';
    runHint = 'shell.stage.pipelineBlocked';
  } else if (c.stages.build.state === 'stale' || c.stages.virtual.state === 'stale') {
    runState = 'stale';
    runHint = 'shell.stage.pipelineStale';
  } else if ((c.stages.virtual.state === 'done' || c.stages.build.state === 'done') && !dirty) {
    runState = 'ready';
    runHint = 'shell.stage.pipelineReady';
  }

  return [
    {
      id: 'configure',
      labelKey: 'shell.stage.configure',
      state: configureState,
      statusHintKey: configureHint,
      onActivate: () => {
        if (dirty) void c.requestSave();
        else c.openDocument({ kind: 'configuration' });
      },
    },
    {
      id: 'validate',
      labelKey: 'shell.stage.validate',
      state: validateState,
      badgeCount: c.errorCount > 0 ? c.errorCount : undefined,
      statusHintKey: validateHint,
      onActivate: () => {
        if (c.errorCount > 0 || c.problemCount > 0) c.setToolWindow('problems');
        else runValidate();
      },
    },
    {
      id: 'generate',
      labelKey: 'shell.stage.generate',
      state: generateState,
      statusHintKey: generateHint,
      onActivate: () => {
        if (c.errorCount > 0) c.setToolWindow('problems');
        else c.openDocument({ kind: 'delivery' });
      },
    },
    {
      id: 'run',
      labelKey: 'shell.stage.run',
      state: runState,
      ecuRunning: ecuLive,
      statusHintKey: runHint,
      onActivate: () => {
        c.openDocument({ kind: 'testbench' });
      },
    },
  ];
}

export function StagePipeline({
  controller: c,
  onRunValidate,
}: {
  controller: Workbench;
  onRunValidate: () => void;
}) {
  const { t } = useLocale();
  const items = computePipelineStages(c, onRunValidate);
  const activeId: PipelineStageId =
    c.activeDocument.kind === 'testbench'
      ? 'run'
      : c.activeDocument.kind === 'delivery'
        ? 'generate'
        : c.toolWindow === 'problems'
          ? 'validate'
          : c.toolWindow === 'host'
            ? 'run'
            : c.toolWindow === 'build' || c.toolWindow === 'generation'
              ? 'generate'
              : 'configure';

  return (
    <nav
      className="pipeline-bar"
      aria-label={t('shell.stage.pipeline')}
      data-testid="stage-pipeline"
    >
      {items.map((item, index) => {
        const hint = t(item.statusHintKey, { count: item.badgeCount ?? c.errorCount });
        const label = t(item.labelKey);
        return (
          <div key={item.id} className="pipeline-segment">
            {index > 0 ? (
              <ChevronRight
                size={iconSize.inline - 2}
                className="pipe-chevron"
                aria-hidden="true"
              />
            ) : null}
            <button
              type="button"
              className={`pipe-step${activeId === item.id ? ' is-active' : ''}${item.ecuRunning ? ' is-ecu-live' : ''}`}
              aria-current={activeId === item.id ? 'page' : undefined}
              data-stage-id={item.id}
              data-stage-state={item.state}
              data-ecu-running={item.ecuRunning ? 'true' : undefined}
              title={`${label} · ${hint}`}
              onClick={item.onActivate}
            >
              <span className="pipe-dot" aria-hidden="true" />
              <span className="pipe-label">{label}</span>
              {item.badgeCount ? (
                <span className="pipe-count mono" aria-hidden="true">
                  {item.badgeCount}
                </span>
              ) : null}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
