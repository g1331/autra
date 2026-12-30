import { invoke } from '@tauri-apps/api/core';
import { composedMessage, message } from '../../i18n';
import type { Text } from '../../i18n';
import type { Value } from '../../ipc';
import type {
  DeliveryMode,
  GenerationPreview,
  GenerationPreviewFileContent,
  IntegrationInspection,
  ProjectPreferencePatch,
  SavePreview,
  WorkspaceView,
} from '../../ipc/types';
import { errorText } from '../../shared/ui/forms';

type ProjectSaveOutcome = Value<'save_project'>;
import type { Stage, StageState } from './stages';
import { distinct, headline } from '../../shared/ui/forms';
import type { RunOperation } from '../../app/operationRunner';
import {
  getRefreshCoordinator,
  invalidateRefreshLanes,
  isStaleSupersededError,
} from '../../app/refreshQueue';
import { rememberDialogOpener } from '../../shared/ui/Dialog';
import { native } from '../../ipc/native';
import { displayPath } from '../../pathDisplay';
import type { PreferencePersistQueue, WorkbenchSession } from '../../app/session';
import { stageDefaults } from './stages';
import { projectNeedsSave } from '../project/state';
import { hasSaveFileContentChange } from './GitDiffViewer';
import { extractStalePreviewMessage } from './GenerationPreviewViewer';
import type { GenerationPreviewInvalidationReason } from './state';
import {
  buildExternalSdkProbeFailure,
  hasRealConfigBlockingDiagnostics,
  isExternalSdkCancelledError,
  isExternalSdkDirectoryError,
  isExternalSdkOnlyDiagnostic,
  normalizeExternalMcalArMinor,
} from './externalSdkStatus';

interface Dependencies {
  run: RunOperation;
  acceptView: (view: WorkspaceView) => void;
  markStage: (key: Stage, state: StageState, detail: Text) => void;
  continueReplacement: (saved: WorkspaceView, error: Text | null) => Promise<void>;
  unapplied: boolean;
  invalidateAfterEdit: () => void;
  applyProject: (view: WorkspaceView) => void;
  guardContext: (title: Text, action: () => void | Promise<void>) => Promise<void>;
  replaceProject: (title: Text, action: () => void | Promise<void>) => Promise<void>;
  acceptIntegration: (report: IntegrationInspection) => void;
}

const fallbackPreferencePersistQueues = new WeakMap<WorkbenchSession, PreferencePersistQueue>();

function getPreferencePersistQueue(session: WorkbenchSession): PreferencePersistQueue {
  if (session.preferencePersistQueue) {
    return session.preferencePersistQueue.current;
  }
  let queue = fallbackPreferencePersistQueues.get(session);
  if (!queue) {
    queue = { tail: Promise.resolve(), pending: 0 };
    fallbackPreferencePersistQueues.set(session, queue);
  }
  return queue;
}

function enqueuePreferenceMutation<T>(
  session: WorkbenchSession,
  task: () => Promise<T>,
): Promise<T> {
  const queue = getPreferencePersistQueue(session);
  const startTask = (): Promise<T> => {
    try {
      return task();
    } catch (error) {
      return Promise.reject(error);
    }
  };
  const resultPromise = queue.pending === 0 ? startTask() : queue.tail.then(startTask);
  queue.pending += 1;
  queue.tail = resultPromise.then(
    () => {
      queue.pending -= 1;
    },
    () => {
      queue.pending -= 1;
    },
  );
  return resultPromise;
}

export const CUSTOM_TEST_DOCS_URL =
  'https://github.com/g1331/autra/blob/master/docs/development/testing/native.md#custom-app-tests';

export function createDeliveryActions(session: WorkbenchSession, dependencies: Dependencies) {
  const {
    run,
    acceptView,
    markStage,
    continueReplacement,
    unapplied,
    acceptIntegration,
    invalidateAfterEdit,
    applyProject,
    guardContext,
    replaceProject,
  } = dependencies;
  const { call, stateRef, field, state, patchState, running, epoch } = session;
  const fallbackExternalSdkSeq = { current: 0 };
  const externalSdkSeq = session.externalSdkSeq ?? fallbackExternalSdkSeq;
  const { generated, buildDirectory, built } = session.state;
  const setNotice = session.field('notice');
  const setGenerated = session.field('generated');
  const setBuilt = session.field('built');
  const setVirtualResult = session.field('virtualResult');
  const setOperationIssues = session.field('operationIssues');

  function invalidateGenerationPreview(
    preview: GenerationPreview,
    reason: GenerationPreviewInvalidationReason,
    detail?: Text | null,
  ) {
    if (stateRef.current.generationPreview !== preview) return;
    const current = stateRef.current.generationPreviewInvalidation;
    if (current?.preview === preview && (!detail || current.detail)) return;
    patchState({
      generationPreviewInvalidation: {
        preview,
        reason,
        detail: detail ?? current?.detail ?? null,
      },
    });
  }

  function initialVirtualStage(modeOverride?: DeliveryMode) {
    const mode = modeOverride ?? stateRef.current.deliveryMode;
    const applicability = stateRef.current.integrationInspection?.hostVerification ?? null;
    if (mode !== 'config-only' && applicability && !applicability.applicable) {
      return {
        state: 'not_applicable' as const,
        detail: applicability.summary,
      };
    }
    return stageDefaults.virtual;
  }

  function firstChangedPreviewPath(preview: SavePreview): string {
    return preview.files.find(hasSaveFileContentChange)?.path ?? preview.files[0]?.path ?? '';
  }

  function finishProjectSave(preview: SavePreview, result: ProjectSaveOutcome) {
    acceptView(result.workspace);
    if (result.error) {
      markStage('save', 'failed', result.error);
      patchState({
        notice: null,
        saveErrorNotice: { tone: 'error', text: result.error, persistent: true },
      });
    } else if (result.workspace.dirty) {
      markStage('save', 'failed', message('workflow.stage.backendUnsaved'));
      patchState({
        notice: null,
        saveErrorNotice: {
          tone: 'error',
          text: message('workflow.error.saveIncomplete'),
          persistent: true,
        },
      });
    } else {
      patchState({
        saveErrorNotice: null,
        stages: {
          ...stageDefaults,
          save: { state: 'done', detail: message('workflow.stage.projectSaved') },
          virtual: initialVirtualStage(),
        },
        notice: {
          tone: 'success',
          text: message('workflow.save.saved', {
            count: preview.files.filter(hasSaveFileContentChange).length,
          }),
        },
        generated: null,
        built: null,
        virtualResult: null,
      });
    }
    void continueReplacement(result.workspace, result.error);
  }

  function directSaveProject() {
    const previousSaveStage = stateRef.current.stages.save;
    return run(
      { kind: 'action', label: message('activity.save') },
      async () => {
        const preview = await call('preview_save_project');
        if (
          !preview.files.some(hasSaveFileContentChange) &&
          !stateRef.current.savingForReplacement
        ) {
          return { preview, result: null as ProjectSaveOutcome | null };
        }
        const result = await call('save_project', { revision: preview.revision });
        return { preview, result };
      },
      ({ preview, result }) => {
        if (!result) {
          markStage('save', previousSaveStage.state, previousSaveStage.detail);
          setNotice({ tone: 'info', text: message('workflow.save.noChanges') });
          return;
        }
        finishProjectSave(preview, result);
      },
      'save',
    );
  }

  function saveProject() {
    void run(
      { kind: 'savePreview', label: message('activity.previewSave') },
      () => call('preview_save_project'),
      (preview) => {
        if (
          !preview.files.some(hasSaveFileContentChange) &&
          !stateRef.current.savingForReplacement
        ) {
          setNotice({ tone: 'info', text: message('workflow.save.noChanges') });
          return;
        }
        patchState({
          savePreview: preview,
          savePreviewError: null,
          previewPath: firstChangedPreviewPath(preview),
        });
      },
    );
  }

  function confirmSave() {
    const preview = stateRef.current.savePreview;
    if (
      !preview ||
      (!preview.files.some(hasSaveFileContentChange) && !stateRef.current.savingForReplacement)
    )
      return;
    void run(
      { kind: 'action', label: message('activity.save') },
      () => call('save_project', { revision: preview.revision }),
      (result) => finishProjectSave(preview, result),
      'save',
    );
  }

  function validateProject() {
    void run(
      { kind: 'action', label: message('activity.validate') },
      async () => {
        const view = await call('validate_project');
        // Automatic diagnostics are only in the projection; count both sources.
        const projection = await call('project_projection');
        return { view, projection };
      },
      ({ view, projection }) => {
        acceptView(view);
        patchState({ projection });
        setOperationIssues([]);
        const found = [...distinct(projection.diagnostics), ...distinct(view.issues)];
        const count = found.filter((issue) => issue.severity === 'error').length;
        const warnings = found.filter((issue) => issue.severity === 'warning').length;
        markStage(
          'validate',
          count ? 'failed' : 'done',
          count
            ? message('workflow.stage.blockingErrors', { count })
            : message('workflow.stage.validationDone'),
        );
        if (count) {
          markStage('generate', 'stale', message('workflow.stage.validationBlocked'));
          markStage('build', 'stale', message('workflow.stage.validationBlocked'));
          markStage('virtual', 'stale', message('workflow.stage.validationBlocked'));
        }
        setNotice({
          tone: count ? 'error' : warnings ? 'warning' : 'success',
          text: message('workflow.validation.summary', { errors: count, warnings }),
        });
        if (count || warnings) field('toolWindow')('problems');
      },
      'validate',
    );
  }

  function finishIntegrationSave(preview: SavePreview, result: ProjectSaveOutcome) {
    const savedClean = !result.error && !result.workspace.dirty;
    const failureText = result.error ?? message('workflow.error.saveIncomplete');
    acceptView(result.workspace);
    patchState({
      integrationPreview: null,
      ...(savedClean ? { integrationSavePending: false } : {}),
      generated: null,
      built: null,
      virtualResult: null,
      stages: {
        ...stageDefaults,
        save: {
          state: savedClean ? 'done' : 'failed',
          detail:
            result.error ??
            (result.workspace.dirty
              ? message('workflow.stage.projectUnsaved')
              : message('workflow.stage.integrationSaved')),
        },
        virtual: initialVirtualStage(),
      },
      integrationNotice: savedClean
        ? message('workflow.integration.savedNotGenerated')
        : failureText,
      ...(savedClean
        ? {
            saveErrorNotice: null,
            notice: {
              tone: 'success',
              text: message('workflow.save.saved', {
                count: preview.files.filter(hasSaveFileContentChange).length,
              }),
            },
          }
        : {
            notice: null,
            saveErrorNotice: {
              tone: 'error',
              text: failureText,
              persistent: true,
            },
          }),
    });
    void continueReplacement(result.workspace, result.error);
  }

  function directSaveIntegration() {
    const previousSaveStage = stateRef.current.stages.save;
    return run(
      { kind: 'action', label: message('activity.save') },
      async () => {
        const preview = await call('preview_integration_save');
        if (
          !preview.files.some(hasSaveFileContentChange) &&
          !stateRef.current.savingForReplacement &&
          !stateRef.current.integrationSavePending
        ) {
          return { preview, result: null as ProjectSaveOutcome | null };
        }
        const result = await call('save_integration', { revision: preview.revision });
        return { preview, result };
      },
      ({ preview, result }) => {
        if (!result) {
          patchState({ integrationIssues: [] });
          markStage('save', previousSaveStage.state, previousSaveStage.detail);
          setNotice({ tone: 'info', text: message('workflow.save.noChanges') });
          return;
        }
        finishIntegrationSave(preview, result);
      },
      'save',
    );
  }

  function previewIntegrationSave() {
    void run(
      { kind: 'savePreview', label: message('activity.previewSave') },
      () => call('preview_integration_save'),
      (preview) => {
        if (
          !preview.files.some(hasSaveFileContentChange) &&
          !stateRef.current.savingForReplacement &&
          !stateRef.current.integrationSavePending
        ) {
          patchState({ integrationIssues: [] });
          setNotice({ tone: 'info', text: message('workflow.save.noChanges') });
          return;
        }
        patchState({
          integrationPreview: preview,
          savePreviewError: null,
          integrationIssues: [],
          integrationPreviewPath: firstChangedPreviewPath(preview),
        });
      },
    );
  }

  function saveIntegration() {
    const preview = stateRef.current.integrationPreview;
    if (!preview) return;
    void run(
      { kind: 'action', label: message('activity.save') },
      () => call('save_integration', { revision: preview.revision }),
      (result) => finishIntegrationSave(preview, result),
      'save',
    );
  }

  async function persistProjectPaths(patch: ProjectPreferencePatch) {
    if (!native || running.current || !session.capabilitiesRef.current?.projectPaths) return;
    const generation = epoch.current;
    await enqueuePreferenceMutation(session, async () => {
      if (
        !native ||
        generation !== epoch.current ||
        !session.capabilitiesRef.current?.projectPaths
      ) {
        return;
      }
      try {
        await call('update_project_preferences', { patch });
      } catch {
        // Best-effort local preference persistence should never interrupt editing.
      }
    });
  }

  function changeEcuOutput(path: string, persist = false) {
    patchState({
      ecuOutputDirectory: path,
      generationPreview: null,
      generationPreviewInvalidation: null,
      generated: null,
      built: null,
      virtualResult: null,
      stages: {
        ...stateRef.current.stages,
        generate: stageDefaults.generate,
        build: stageDefaults.build,
        virtual: initialVirtualStage(),
      },
    });
    if (persist) {
      void persistProjectPaths({
        ecuOutputDirectory: path,
        buildDirectory: null,
        dbcExportDirectory: null,
        externalSdkDirectory: null,
      });
    }
  }

  function changeEcuBuildDirectory(path: string, persist = false) {
    patchState({
      buildDirectory: path,
      built: null,
      virtualResult: null,
      stages: {
        ...stateRef.current.stages,
        build: stageDefaults.build,
        virtual: initialVirtualStage(),
      },
    });
    if (persist) {
      void persistProjectPaths({
        ecuOutputDirectory: null,
        buildDirectory: path,
        dbcExportDirectory: null,
        externalSdkDirectory: null,
      });
    }
  }

  function normalizeSdkDirectoryForComparison(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const normalized = displayPath(trimmed);
    const isWindowsDrive = /^[A-Za-z]:[\\/]/.test(normalized);
    const isWindowsUnc = /^\\\\/.test(normalized) || /^\/\/[^/\\]+[/\\]/.test(normalized);
    if (isWindowsDrive || isWindowsUnc) {
      const folded = normalized.replaceAll('\\', '/');
      if (/^[A-Za-z]:\/+$/.test(folded)) return `${folded.slice(0, 2)}/`;
      if (/^\/\/+$/.test(folded)) return '//';
      return folded.replace(/\/+$/, '');
    }
    if (/^\/+$/.test(trimmed)) return '/';
    return trimmed.replace(/\/+$/, '');
  }

  function changeExternalSdkDirectory(path: string, persist = false) {
    const prevNormalized = normalizeSdkDirectoryForComparison(
      stateRef.current.externalSdkDirectory,
    );
    const nextNormalized = normalizeSdkDirectoryForComparison(path);
    const directoryChanged = prevNormalized !== nextNormalized;
    externalSdkSeq.current += 1;
    patchState({
      externalSdkDirectory: path,
      ...(directoryChanged ? { externalMcalArMinor: null } : {}),
      externalSdkProbe: null,
      externalSdkProbeError: null,
      externalSdkProbing: false,
      externalSdkBuild: null,
    });
    if (persist) {
      void persistProjectPaths({
        ecuOutputDirectory: null,
        buildDirectory: null,
        dbcExportDirectory: null,
        externalSdkDirectory: path,
      });
    }
  }

  function clearExternalSdkDirectory() {
    externalSdkSeq.current += 1;
    patchState({
      externalSdkDirectory: '',
      externalMcalArMinor: null,
      externalSdkProbe: null,
      externalSdkProbeError: null,
      externalSdkProbing: false,
      externalSdkBuild: null,
    });
    void persistProjectPaths({
      ecuOutputDirectory: null,
      buildDirectory: null,
      dbcExportDirectory: null,
      externalSdkDirectory: '',
    });
  }

  function changeExternalMcalArMinor(minor: number | null) {
    const normalized = normalizeExternalMcalArMinor(minor);
    if (stateRef.current.externalMcalArMinor === normalized) return;
    externalSdkSeq.current += 1;
    patchState({
      externalMcalArMinor: normalized,
      externalSdkProbe: null,
      externalSdkProbeError: null,
      externalSdkProbing: false,
      externalSdkBuild: null,
    });
    const sdkDirectory = stateRef.current.externalSdkDirectory.trim();
    if (native && sdkDirectory && !stateRef.current.changes.length) {
      probeExternalSdk(sdkDirectory, normalized);
    }
  }

  function probeExternalSdk(overridePath?: string, overrideArMinor?: number | null) {
    const sdkDirectory = (overridePath ?? stateRef.current.externalSdkDirectory).trim();
    if (!native || !sdkDirectory) return;
    if (stateRef.current.changes.length) {
      setNotice({ tone: 'error', text: message('controller.error.batchDraft') });
      return;
    }
    const externalMcalArMinor =
      overrideArMinor !== undefined
        ? normalizeExternalMcalArMinor(overrideArMinor)
        : normalizeExternalMcalArMinor(stateRef.current.externalMcalArMinor);
    const seq = ++externalSdkSeq.current;
    const generation = epoch.current;
    patchState({
      externalSdkProbing: true,
      externalSdkProbe: null,
      externalSdkProbeError: null,
      externalSdkBuild: null,
    });
    void (async () => {
      try {
        const report = await call('probe_external_sdk', { sdkDirectory, externalMcalArMinor });
        if (seq !== externalSdkSeq.current || generation !== epoch.current) return;
        patchState({
          externalSdkDirectory: report.sdkRoot,
          externalSdkProbe: report,
          externalSdkProbeError: null,
          externalSdkProbing: false,
          externalSdkBuild: null,
        });
        if (report.readyForConfigOnlyBuild) {
          setNotice({
            tone: 'success',
            text: message('shell.delivery.externalSdkProbeReady', {
              count: report.requiredHeaders.length,
            }),
          });
        } else if (report.missingRequiredHeaders.length > 0) {
          setNotice({
            tone: 'warning',
            text: message('shell.delivery.externalSdkProbeMissing', {
              headers: report.missingRequiredHeaders.join(', '),
            }),
          });
        } else if (report.autosarReleaseDiagnostic) {
          setNotice({
            tone: 'warning',
            text: message('shell.delivery.externalSdkProbeReleaseBlocked'),
            detail: report.autosarReleaseDiagnostic,
          });
        } else {
          setNotice({
            tone: 'warning',
            text: message('shell.delivery.externalSdkStatusFailed'),
          });
        }
      } catch (error) {
        if (seq !== externalSdkSeq.current || generation !== epoch.current) return;
        const failure = buildExternalSdkProbeFailure(sdkDirectory, error);
        const realConfigBlocking = hasRealConfigBlockingDiagnostics(error);
        patchState({
          externalSdkProbe: null,
          externalSdkProbeError: failure,
          externalSdkProbing: false,
          externalSdkBuild: null,
          ...(stateRef.current.workspace?.integrationCandidate && realConfigBlocking
            ? {
                integrationIssues: error.filter((issue) => !isExternalSdkOnlyDiagnostic(issue)),
                integrationNotice: composedMessage('controller.operation.failedLabel', {
                  label: message('activity.probeExternalSdk'),
                }),
              }
            : {}),
        });
        setNotice({
          tone: 'error',
          text: composedMessage('controller.operation.failed', {
            label: message('activity.probeExternalSdk'),
            error: headline(error),
          }),
          detail: failure.detail,
          ...(isExternalSdkDirectoryError(error)
            ? { focusAction: 'external-sdk-input' as const }
            : {}),
        });
      }
    })();
  }

  function verifyExternalSdkBuild(overridePath?: string) {
    const sdkDirectory = (overridePath ?? stateRef.current.externalSdkDirectory).trim();
    if (!native || running.current || !sdkDirectory) return;
    const externalMcalArMinor = normalizeExternalMcalArMinor(stateRef.current.externalMcalArMinor);
    const seq = ++externalSdkSeq.current;
    const generation = epoch.current;
    void run(
      { kind: 'externalSdk', label: message('activity.verifyExternalSdkBuild') },
      async () => {
        patchState({ externalSdkBuild: null });
        try {
          return await call('verify_external_sdk_build', { sdkDirectory, externalMcalArMinor });
        } catch (error) {
          if (
            seq === externalSdkSeq.current &&
            generation === epoch.current &&
            !isExternalSdkCancelledError(error)
          ) {
            patchState({
              externalSdkProbe: null,
              externalSdkProbeError: buildExternalSdkProbeFailure(sdkDirectory, error, 'context'),
              externalSdkBuild: null,
            });
          }
          throw error;
        }
      },
      (report) => {
        if (seq !== externalSdkSeq.current || generation !== epoch.current) return;
        const passed = report.passed || report.stage === 'passed';
        patchState({
          externalSdkDirectory: report.sdkRoot,
          externalSdkProbeError: null,
          ...(passed ? {} : { externalSdkProbe: null }),
          externalSdkBuild: report,
        });
        setNotice({
          tone: passed ? 'success' : 'error',
          text: passed
            ? message('shell.delivery.externalSdkVerifyPassed', {
                units: report.compiledUnits,
                ms: report.durationMs,
              })
            : report.stage === 'probe'
              ? message('shell.delivery.externalSdkVerifyBlockedProbe', {
                  summary: report.summary,
                })
              : report.stage === 'stage'
                ? message('shell.delivery.externalSdkVerifyStageFailed')
                : report.stage === 'configure'
                  ? message('shell.delivery.externalSdkVerifyConfigureFailed')
                  : message('shell.delivery.externalSdkVerifyBuildFailed'),
          ...(!passed && (report.log || report.summary)
            ? { detail: report.log || report.summary }
            : {}),
        });
      },
    );
  }

  function changeDeliveryMode(mode: DeliveryMode) {
    if (!native || running.current || stateRef.current.deliveryMode === mode) return;
    void run(
      { kind: 'action', label: message('activity.changeDeliveryMode') },
      () => call('select_delivery_mode', { mode }),
      () => {
        patchState({
          deliveryMode: mode,
          generationPreview: null,
          generationPreviewInvalidation: null,
          generated: null,
          built: null,
          virtualResult: null,
          preflight: null,
          stages: {
            ...stateRef.current.stages,
            generate: stageDefaults.generate,
            build: stageDefaults.build,
            virtual: initialVirtualStage(mode),
          },
        });
      },
    );
  }

  function changeWithAppTests(enabled: boolean) {
    if (
      !native ||
      running.current ||
      stateRef.current.deliveryMode === 'config-only' ||
      stateRef.current.withAppTests === enabled
    ) {
      return;
    }
    void run(
      { kind: 'action', label: message('activity.changeWithAppTests') },
      () => call('select_with_app_tests', { enabled }),
      () => {
        patchState({
          withAppTests: enabled,
          generationPreview: null,
          generationPreviewInvalidation: null,
          generated: null,
          built: null,
          virtualResult: null,
          preflight: null,
          stages: {
            ...stateRef.current.stages,
            generate: stageDefaults.generate,
            build: stageDefaults.build,
            virtual: initialVirtualStage(),
          },
        });
      },
    );
  }

  function restoreDeliveryDefaults() {
    if (!native || running.current || !session.capabilitiesRef.current?.projectPaths) return;
    const generation = epoch.current;
    void run(
      { kind: 'action', label: message('activity.restoreProjectPaths') },
      () =>
        enqueuePreferenceMutation(session, async () => {
          if (
            !native ||
            generation !== epoch.current ||
            !session.capabilitiesRef.current?.projectPaths
          ) {
            return undefined;
          }
          return call('reset_project_preferences');
        }),
      () => {
        externalSdkSeq.current += 1;
        const caps = session.capabilitiesRef.current;
        const paths = caps?.projectPaths;
        patchState({
          deliveryMode: caps?.deliveryMode ?? 'standalone-virtual-ecu',
          withAppTests: Boolean(caps?.withAppTests),
          ecuOutputDirectory: paths?.defaultEcuOutputDirectory ?? '',
          buildDirectory: paths?.defaultBuildDirectory ?? '',
          dbcExportDirectory: paths?.defaultDbcExportDirectory ?? '',
          externalSdkDirectory: paths?.defaultExternalSdkDirectory ?? '',
          externalMcalArMinor: null,
          externalSdkProbe: null,
          externalSdkProbeError: null,
          externalSdkProbing: false,
          externalSdkBuild: null,
          externalSdkFocusRequestId: null,
          generationPreview: null,
          generationPreviewInvalidation: null,
          generated: null,
          built: null,
          virtualResult: null,
          preflight: null,
          stages: {
            ...stateRef.current.stages,
            generate: stageDefaults.generate,
            build: stageDefaults.build,
            virtual: initialVirtualStage(caps?.deliveryMode ?? 'standalone-virtual-ecu'),
          },
        });
        setNotice({ tone: 'info', text: message('controller.delivery.defaultsRestored') });
      },
    );
  }

  function previewEcu() {
    const current = stateRef.current;
    if (projectNeedsSave(current) || unapplied || !current.ecuOutputDirectory.trim()) return;
    const outputDirectory = current.ecuOutputDirectory;
    const handoff = current.generationKind === 'handoff';
    const generation = epoch.current;
    const coordinator = getRefreshCoordinator(session);
    void run(
      { kind: 'action', label: message('activity.previewSource') },
      async () => {
        // Claim integration-lane ownership when pre-preview validation actually launches so
        // an older in-flight auto-inspection on the same revision cannot overwrite this result (P1-A).
        invalidateRefreshLanes(session, ['integration']);
        const inspectSeq = ++coordinator.seq.integration;
        let inspection: IntegrationInspection;
        try {
          inspection = await call('inspect_integration');
        } catch (error) {
          if (
            generation === epoch.current &&
            coordinator.seq.integration === inspectSeq &&
            !isStaleSupersededError(error)
          ) {
            markStage('validate', 'failed', errorText(error));
          }
          throw error;
        }
        if (generation !== epoch.current || coordinator.seq.integration !== inspectSeq) {
          return undefined;
        }
        acceptIntegration(inspection);
        if (!inspection.description) throw inspection.diagnostics;
        const preview = await call('preview_ecu_project', {
          outputDirectory,
          handoff,
        });
        if (generation !== epoch.current || coordinator.seq.integration !== inspectSeq) {
          return undefined;
        }
        return { preview, inspectSeq };
      },
      (result) => {
        if (!result) return;
        if (generation !== epoch.current || coordinator.seq.integration !== result.inspectSeq) {
          return;
        }
        const { preview } = result;
        const preferred =
          preview.files.find(
            (item) => item.status !== 'unchanged' && item.status !== 'preserved',
          ) ?? preview.files[0];
        patchState({
          generationPreview: preview,
          generationPreviewPath: preferred?.path ?? '',
          generationPreviewInvalidation: null,
        });
      },
    );
  }

  async function readGenerationPreviewFile(
    relativePath: string,
  ): Promise<GenerationPreviewFileContent> {
    const preview = stateRef.current.generationPreview;
    if (!native || !preview) {
      return { path: relativePath, status: 'missing', byteSize: 0, content: null };
    }
    try {
      const result = await call('read_generation_preview_file', {
        outputDirectory: preview.outputDirectory,
        relativePath,
      });
      if (result.status === 'missing') {
        invalidateGenerationPreview(preview, 'missing');
      }
      return result;
    } catch (error) {
      const staleMessage = extractStalePreviewMessage(error);
      if (staleMessage) {
        invalidateGenerationPreview(preview, 'stale', staleMessage);
      }
      throw error;
    }
  }

  async function openCustomTestDocs() {
    if (!native) {
      window.open(CUSTOM_TEST_DOCS_URL, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      await invoke('open_custom_test_docs');
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('shell.delivery.openCustomTestDocsFailed', {
          detail: errorText(error),
        }),
      });
    }
  }

  function generateEcu() {
    // The preview dialog is the only confirmation; it names the files and directory.
    const preview = stateRef.current.generationPreview;
    if (!preview) return;
    if (stateRef.current.generationPreviewInvalidation?.preview === preview) return;
    const outputDirectory = preview.outputDirectory;
    const handoff = stateRef.current.generationKind === 'handoff';
    const revision = preview.revision;
    void run(
      { kind: 'action', label: message('activity.generate') },
      async () => {
        try {
          return await call('generate_ecu_project', {
            outputDirectory,
            handoff,
            revision,
          });
        } catch (error) {
          const staleMessage = extractStalePreviewMessage(error);
          if (staleMessage) {
            invalidateGenerationPreview(preview, 'confirm-stale', staleMessage);
          }
          throw error;
        }
      },
      (value) => {
        setGenerated(value);
        patchState({
          generationPreview: null,
          generationPreviewInvalidation: null,
        });
        setBuilt(null);
        setVirtualResult(null);
        setOperationIssues(value.issues);
        markStage(
          'generate',
          value.issues.some((issue) => issue.severity === 'error') ? 'failed' : 'done',
          value.outputDirectory,
        );
        markStage('build', 'pending', message('workflow.stage.currentNotBuilt'));
        const nextVirtual = initialVirtualStage();
        if (nextVirtual.state === 'not_applicable') {
          markStage('virtual', 'not_applicable', nextVirtual.detail);
        } else {
          markStage('virtual', 'pending', message('workflow.stage.currentNotVerified'));
        }
      },
      'generate',
    );
  }

  function preflightEcu() {
    if (projectNeedsSave(state) || unapplied) return;
    const handoff = stateRef.current.generationKind === 'handoff';
    void run(
      { kind: 'action', label: message('activity.preflight') },
      () => call('preflight_ecu', { handoff }),
      (report) => {
        field('preflight')(report);
        setNotice({
          tone: report.status === 'failed' ? 'error' : 'info',
          text: composedMessage(
            'workflow.preflight.result',
            {
              status: message(
                report.status === 'not_run'
                  ? 'workflow.preflight.notRun'
                  : report.status === 'passed'
                    ? 'workflow.preflight.passed'
                    : 'workflow.preflight.failed',
              ),
              logs: report.logs,
            },
            { fingerprint: report.fingerprint },
          ),
        });
      },
    );
  }

  function buildEcu() {
    if (!generated || stateRef.current.stages.generate.state !== 'done' || !buildDirectory.trim())
      return;
    void run(
      { kind: 'action', label: message('activity.build') },
      () => {
        setBuilt(null);
        setVirtualResult(null);
        const nextVirtual = initialVirtualStage();
        if (nextVirtual.state === 'not_applicable') {
          markStage('virtual', 'not_applicable', nextVirtual.detail);
        } else {
          markStage('virtual', 'stale', message('workflow.stage.rebuilding'));
        }
        return call('build_ecu', {
          outputDirectory: generated.outputDirectory,
          buildDirectory,
        });
      },
      (value) => {
        setBuilt(value);
        setVirtualResult(null);
        markStage('build', 'done', value.binaryPath);
        const nextVirtual = initialVirtualStage();
        if (nextVirtual.state === 'not_applicable') {
          markStage('virtual', 'not_applicable', nextVirtual.detail);
        } else {
          markStage('virtual', 'pending', message('workflow.stage.buildNotVerified'));
        }
      },
      'build',
    );
  }

  function verifyEcu() {
    if (!generated || !built || stateRef.current.stages.build.state !== 'done') return;
    void run(
      { kind: 'action', label: message('activity.verifyHost') },
      () => {
        setVirtualResult(null);
        return call('verify_ecu', { outputDirectory: generated.outputDirectory });
      },
      (value) => {
        setVirtualResult(value);
        const outcome = value.outcome ?? (value.passed ? 'passed' : 'failed');
        if (outcome === 'not_applicable') {
          markStage(
            'virtual',
            'not_applicable',
            value.applicability?.summary ?? message('workflow.stage.hostNotApplicable'),
          );
        } else if (outcome === 'passed') {
          markStage('virtual', 'done', message('workflow.stage.ecuVerified'));
        } else {
          markStage('virtual', 'failed', message('workflow.stage.ecuFailed'));
        }
      },
      'virtual',
    );
  }
  function importHandoff() {
    if (!native || running.current) return;
    rememberDialogOpener();
    setNotice(null);
    patchState({
      handoffImportOpen: true,
      ecuImportDirectory: '',
      handoffImportDestination: '',
    });
  }

  function importHandoffDirectory(directory: string) {
    if (!native || running.current) return;
    rememberDialogOpener();
    setNotice(null);
    patchState({
      handoffImportOpen: true,
      ecuImportDirectory: directory,
      handoffImportDestination: '',
    });
  }

  async function confirmHandoffImport() {
    const current = stateRef.current;
    const directory = current.ecuImportDirectory;
    const newWorkspaceDirectory = current.handoffImportDestination;
    if (!directory || !newWorkspaceDirectory) return;
    await replaceProject(message('activity.replaceWithHandoff'), async () => {
      field('handoffImportOpen')(false);
      await run(
        { kind: 'handoffImport', label: message('activity.importHandoff') },
        () => call('open_handoff_project', { directory, newWorkspaceDirectory }),
        (view) => {
          field('handoffImportDestination')('');
          applyProject(view);
        },
      );
    });
  }

  async function previewApplicationInitialization() {
    await guardContext(message('activity.initializeApplication'), () =>
      run(
        { kind: 'action', label: message('activity.previewApplication') },
        () => call('preview_application_initialization'),
        (applicationPreview) => field('applicationPreview')(applicationPreview),
      ),
    );
  }

  async function initializeApplicationPreviewed() {
    const preview = stateRef.current.applicationPreview;
    if (!preview) return;
    await run(
      { kind: 'action', label: message('activity.initializeApplication') },
      async () => {
        const outcome = await call('initialize_application_previewed', { preview });
        // The member list now names the application; only the workspace view reports that.
        return { outcome, view: await call('workspace_view') };
      },
      ({ outcome, view }) => {
        patchState({
          workspace: view,
          applicationPreview: null,
          projection: outcome.projection,
          applicationWarnings: outcome.warnings,
          applicationRecoveryFiles: outcome.retainedRecoveryFiles,
        });
        invalidateAfterEdit();
        if (!outcome.projection.dirty)
          markStage('save', 'done', message('workflow.stage.applicationWritten'));
        setNotice({
          tone: 'info',
          text: message('workflow.application.initialized', {
            warnings: outcome.warnings.length,
            recoveryFiles: outcome.retainedRecoveryFiles.length,
          }),
        });
      },
    );
  }

  return {
    importHandoff,
    importHandoffDirectory,
    confirmHandoffImport,
    previewApplicationInitialization,
    initializeApplicationPreviewed,
    directSaveProject,
    directSaveIntegration,
    saveProject,
    confirmSave,
    validateProject,
    previewIntegrationSave,
    saveIntegration,
    previewEcu,
    readGenerationPreviewFile,
    invalidateGenerationPreview,
    openCustomTestDocs,
    generateEcu,
    preflightEcu,
    buildEcu,
    verifyEcu,
    changeDeliveryMode,
    changeWithAppTests,
    changeEcuOutput,
    changeEcuBuildDirectory,
    changeExternalSdkDirectory,
    clearExternalSdkDirectory,
    changeExternalMcalArMinor,
    probeExternalSdk,
    verifyExternalSdkBuild,
    persistProjectPaths,
    restoreDeliveryDefaults,
  };
}
