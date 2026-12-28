import { message } from '../../i18n';
import type { Text } from '../../i18n';
import type { WorkbenchSession } from '../../app/session';
import type { Stage, StageState } from './stages';

export function createStageActions({ field, patchState, stateRef }: WorkbenchSession) {
  const setStages = field('stages');

  function invalidateAfterEdit() {
    const currentIssues = stateRef?.current?.integrationIssues ?? [];
    const remainingConfigIssues = currentIssues.filter(
      (issue) => issue.category !== 'tool' && issue.code !== 'UNSAVED_CHANGES',
    );
    patchState({
      stages: {
        save: { state: 'stale', detail: message('controller.stage.editedSave') },
        validate: { state: 'stale', detail: message('controller.stage.editedValidate') },
        generate: { state: 'stale', detail: message('controller.stage.editedGenerate') },
        build: { state: 'stale', detail: message('controller.stage.editedBuild') },
        virtual: { state: 'stale', detail: message('controller.stage.editedVirtual') },
      },
      generationPreview: null,
      generated: null,
      built: null,
      virtualResult: null,
      testbenchError: null,
      testbenchRejection: null,
      operationIssues: [],
      ...(remainingConfigIssues.length !== currentIssues.length
        ? {
            integrationIssues: remainingConfigIssues,
            ...(remainingConfigIssues.length === 0 ? { integrationNotice: '' } : {}),
          }
        : {}),
      preflight: null,
      notice: null,
    });
  }

  function markStage(key: Stage, state: StageState, detail: Text) {
    setStages((previous) => ({ ...previous, [key]: { state, detail } }));
    if (state === 'failed' && (key === 'validate' || key === 'generate' || key === 'build')) {
      patchState({
        toolWindow: key === 'validate' ? 'problems' : key === 'generate' ? 'generation' : 'build',
      });
    }
    const deliverySucceeded =
      ((key === 'generate' || key === 'build' || key === 'virtual') && state === 'done') ||
      (key === 'virtual' && state === 'running');
    if (!deliverySucceeded) return;
    const current = stateRef?.current;
    if (!current) return;
    const clearBuildError =
      (key === 'build' || key === 'virtual') && current.testbenchError !== null;
    if (
      current.integrationIssues.length === 0 &&
      current.operationIssues.length === 0 &&
      !clearBuildError
    ) {
      return;
    }
    patchState({
      ...(current.integrationIssues.length > 0
        ? { integrationIssues: [], integrationNotice: '' }
        : {}),
      ...(current.operationIssues.length > 0 ? { operationIssues: [] } : {}),
      ...(clearBuildError ? { testbenchError: null } : {}),
    });
  }

  return { invalidateAfterEdit, markStage };
}
