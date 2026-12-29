import { composedMessage } from '../../i18n';
import type { Text } from '../../i18n';
import type { ProjectProjection, WorkspaceView } from '../../ipc/types';
import { errorText } from '../../shared/ui/forms';
import {
  isStaleSupersededError,
  reconcileProjectionSelection,
  runLaneRefresh,
} from '../../app/refreshQueue';
import type { WorkbenchSession } from '../../app/session';

export type RefreshProjectionOutcome =
  | { status: 'ok'; projection: ProjectProjection }
  | { status: 'superseded' }
  | { status: 'error'; error: Text }
  | { status: 'skipped' };

export function createProjectProjection(session: WorkbenchSession) {
  const { capabilitiesRef, stateRef, call, patchState } = session;

  function acceptView(view: WorkspaceView) {
    patchState({ savePreview: null, generationPreview: null, workspace: view });
  }

  async function refreshProjection(options?: {
    force?: boolean;
    silentNotice?: boolean;
  }): Promise<RefreshProjectionOutcome> {
    if (!capabilitiesRef.current?.hasWorkspace) return { status: 'skipped' };
    const outcome = await runLaneRefresh<RefreshProjectionOutcome | null>(
      session,
      'projection',
      async (ctx) => {
        patchState({ projectionStatus: 'loading', projectionError: null });
        try {
          const projection = await call('project_projection');
          if (!ctx.isCurrent()) return { status: 'superseded' };
          patchState(reconcileProjectionSelection(stateRef.current, projection));
          return { status: 'ok', projection };
        } catch (error) {
          if (isStaleSupersededError(error) || !ctx.isCurrent()) {
            return { status: 'superseded' };
          }
          const errText = errorText(error);
          patchState({
            projectionStatus: 'error',
            projectionError: errText,
            ...(options?.silentNotice
              ? {}
              : {
                  notice: {
                    tone: 'error',
                    text: composedMessage('controller.project.projectionFailed', {
                      error: errText,
                    }),
                  },
                }),
          });
          return { status: 'error', error: errText };
        }
      },
      { force: options?.force },
    );
    return outcome ?? { status: 'superseded' };
  }

  return { acceptView, refreshProjection };
}
