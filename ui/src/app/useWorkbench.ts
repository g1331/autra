import { useMemo, useRef } from 'react';
import { composedMessage, message } from '../i18n';
import { native } from '../ipc/native';
import { createBatchEditing } from '../features/editing/batchEditing';
import { createDiagnosticActions } from '../features/editing/diagnosticActions';
import {
  createAssemblyActions,
  useSyncAssemblyProjection,
} from '../features/editing/assemblyActions';
import { createGatewayActions, useSyncGatewayProjection } from '../features/editing/gatewayActions';
import { createLinActions, useSyncLinProjection } from '../features/editing/linActions';
import {
  createIntegrationActions,
  useInspectIntegration,
} from '../features/editing/integrationActions';
import { createDeliveryActions } from '../features/delivery/deliveryActions';
import {
  createTestbenchActions,
  useSyncTestbenchStatus,
} from '../features/delivery/testbenchActions';
import { deliveryPreviews } from '../features/delivery/previews';
import { createStageActions } from '../features/delivery/stageActions';
import type { DbcAddFdMode, DbcDialogMode } from '../features/project/dbcDialogHelpers';
import { createProjectActions } from '../features/project/projectActions';
import {
  canNavigateBack as checkCanNavigateBack,
  canNavigateForward as checkCanNavigateForward,
} from '../features/project/navigationHistory';
import { createProjectProjection } from '../features/project/projection';
import { createSettingsActions } from '../features/settings/settingsActions';
import { workbenchCommands } from './commands';
import { problemSummary } from './feedback';
import {
  resolveTreeProjectKey,
  setProjectGroupTreePreference,
  treeContextGroupForDocument,
  writePersistedTreePreferences,
} from './layoutPersistence';
import {
  collapseNotificationItem,
  markAllNotificationsReadList,
  markNotificationReadById,
  removeNotificationById,
  writePersistedNotificationsMuted,
} from './notifications';
import {
  DEFAULT_UI_ZOOM_PERCENT,
  sanitizeUiZoomPercent,
  stepUiZoomPercent,
  writePersistedUiZoom,
  type UiZoomPercent,
} from './uiZoom';
import { createOperationRunner } from './operationRunner';
import { useWorkbenchSession } from './useWorkbenchSession';

function useWorkbenchController() {
  const session = useWorkbenchSession();
  const { state, field, call, invalidateOperation, cancelOperation } = session;
  const treeRevealSeqRef = useRef(0);

  const { acceptView, refreshProjection } = createProjectProjection(session);
  const { invalidateAfterEdit, markStage } = createStageActions(session);
  const run = createOperationRunner(session, refreshProjection, markStage);
  const { acceptIntegration, ...integration } = createIntegrationActions(session, {
    acceptView,
    invalidateAfterEdit,
    markStage,
    run,
  });
  const batch = createBatchEditing(session, { invalidateAfterEdit, markStage, acceptIntegration });
  const diagnostic = createDiagnosticActions(session, { invalidateAfterEdit, acceptIntegration });
  const assembly = createAssemblyActions(session, { invalidateAfterEdit, acceptIntegration });
  const gateway = createGatewayActions(session, { invalidateAfterEdit, acceptIntegration });
  const { applyDrafts, discardDrafts, continueReplacement, applyProject, ...project } =
    createProjectActions(session, {
      invalidateOperation,
      acceptView,
      refreshProjection,
      run,
      invalidateAfterEdit,
      acceptIntegration,
      prepareChanges: batch.prepareChanges,
      previewIntegrationSave: () => delivery.previewIntegrationSave(),
      saveProject: () => delivery.saveProject(),
      directSaveIntegration: () => delivery.directSaveIntegration(),
      directSaveProject: () => delivery.directSaveProject(),
      openLdfImport: (initialPath?: string) => lin.openLdfImport(initialPath),
    });
  const unapplied = state.integrationUnapplied || state.changes.length > 0;
  const delivery = createDeliveryActions(session, {
    run,
    acceptView,
    markStage,
    continueReplacement,
    unapplied,
    acceptIntegration,
    invalidateAfterEdit,
    applyProject,
    guardContext: project.guardContext,
    replaceProject: project.replaceProject,
  });
  const settings = createSettingsActions(session, { invalidateOperation });
  const testbench = createTestbenchActions(session, { run });
  const lin = createLinActions(session, {
    invalidateAfterEdit,
    acceptIntegration,
    refreshProjection,
    focusCommunication: project.focusCommunication,
    refreshTestbenchStatus: testbench.refreshTestbenchStatus,
  });

  useInspectIntegration(session, integration.inspectIntegrationAuto);
  useSyncAssemblyProjection(session, assembly.loadAssemblyProjection);
  useSyncGatewayProjection(session, gateway.loadGatewayProjection);
  useSyncLinProjection(session, lin.loadLinProjection);
  useSyncTestbenchStatus(session, testbench.refreshTestbenchStatus);

  function actionReason(action: string) {
    if (!native) return message('controller.error.desktopRequired');
    if (!state.capabilities) return message('controller.capability.reading');
    if (state.busy) return composedMessage('controller.operation.busy', { label: state.busy });
    if (state.updateInstalling)
      return composedMessage('controller.operation.busy', {
        label: message('activity.installUpdate'),
      });
    const capability =
      state.projection?.capabilities.find((item) => item.action === action) ??
      state.capabilities.actions.find((item) => item.action === action);
    return !capability
      ? message('controller.capability.missingAction')
      : !capability.available
        ? (capability.reason ?? message('controller.capability.unavailable'))
        : '';
  }

  async function verificationOwnedFailure(delayMs = 0) {
    await project.guardContext(message('activity.verificationFailure'), () =>
      run(
        { kind: 'action', label: message('activity.verificationFailure') },
        () => call('verification_owned_failure', { delayMs }),
        (result) => {
          field('toolWindow')('log');
          field('notice')({
            tone: 'error',
            text: composedMessage(
              'controller.verification.result',
              {
                exitCode:
                  result.exitCode == null
                    ? message('controller.verification.noExitCode')
                    : String(result.exitCode),
              },
              {
                scope: result.scope,
                status: result.status,
                reclaimed: result.descendantsReclaimed,
              },
            ),
          });
        },
      ),
    );
  }

  const { projection, workspace, operationIssues, integrationIssues } = state;
  const problems = useMemo(
    () => problemSummary({ projection, workspace, operationIssues, integrationIssues }),
    [projection, workspace, operationIssues, integrationIssues],
  );
  const { savePreview, previewPath, generationPreview, generationPreviewPath } = state;
  const previews = useMemo(
    () => deliveryPreviews({ savePreview, previewPath, generationPreview, generationPreviewPath }),
    [savePreview, previewPath, generationPreview, generationPreviewPath],
  );
  const disabled =
    !native ||
    !state.capabilities ||
    Boolean(state.capabilities.ruleError) ||
    Boolean(state.busy) ||
    state.updateInstalling;
  const executionReason = state.capabilities?.nativeExecution
    ? (state.capabilities.toolError ?? '')
    : message('controller.execution.unsupported');

  const canNavigateBack =
    Boolean(state.workspace) && checkCanNavigateBack(state.navigationHistory, state.projection);
  const canNavigateForward =
    Boolean(state.workspace) && checkCanNavigateForward(state.navigationHistory, state.projection);
  const canUndo = Boolean(state.workspace && state.capabilities?.canUndo);
  const canRedo = Boolean(state.workspace && state.capabilities?.canRedo);
  const undoLabel = state.workspace ? (state.capabilities?.undoLabel ?? null) : null;
  const redoLabel = state.workspace ? (state.capabilities?.redoLabel ?? null) : null;

  return {
    store: session.store,
    ...state,
    ...project,
    ...batch,
    ...diagnostic,
    ...assembly,
    ...gateway,
    ...lin,
    ...integration,
    ...delivery,
    ...testbench,
    ...settings,
    ...problems,
    ...previews,
    native,
    disabled,
    executionReason,
    unapplied,
    canNavigateBack,
    canNavigateForward,
    canUndo,
    canRedo,
    undoLabel,
    redoLabel,
    actionReason,
    refreshProjection,
    verificationOwnedFailure,
    cancelOperation,
    applyCurrentDrafts: applyDrafts,
    restoreAllDrafts: discardDrafts,
    focusExternalSdkInput: () => {
      const nextSeq = session.stateRef.current.externalSdkFocusSeq + 1;
      project.openDocument({ kind: 'delivery' });
      session.patchState({
        externalSdkFocusSeq: nextSeq,
        externalSdkFocusRequestId: nextSeq,
      });
    },
    consumeExternalSdkFocus: (requestId: number) => {
      if (session.stateRef.current.externalSdkFocusRequestId === requestId) {
        session.patchState({ externalSdkFocusRequestId: null });
      }
    },
    setApplicationPreview: field('applicationPreview'),
    setHandoffImportOpen: field('handoffImportOpen'),
    setHandoffImportDestination: field('handoffImportDestination'),
    setProjectPreview: field('projectPreview'),
    setDbcProjectPreview: field('dbcProjectPreview'),
    setDbcExportPreview: field('dbcExportPreview'),
    setDbcExportDirectory: field('dbcExportDirectory'),
    setDbcDeltaTargetChannel: (next: string | ((previous: string) => string)) => {
      const resolved =
        typeof next === 'function' ? next(session.stateRef.current.dbcDeltaTargetChannel) : next;
      session.patchState({
        dbcDeltaTargetChannel: resolved,
        dbcDeltaPreview: null,
        dbcDeltaPreviewInputs: null,
        dbcDeltaDiffPath: '',
      });
    },
    setDbcDeltaPath: (next: string | ((previous: string) => string)) => {
      const resolved =
        typeof next === 'function' ? next(session.stateRef.current.dbcDeltaPath) : next;
      session.patchState({
        dbcDeltaPath: resolved,
        dbcDeltaPreview: null,
        dbcDeltaPreviewInputs: null,
        dbcDeltaDiffPath: '',
      });
    },
    setDbcDeltaEcuNode: (next: string | ((previous: string) => string)) => {
      const resolved =
        typeof next === 'function' ? next(session.stateRef.current.dbcDeltaEcuNode) : next;
      session.patchState({
        dbcDeltaEcuNode: resolved,
        dbcDeltaPreview: null,
        dbcDeltaPreviewInputs: null,
        dbcDeltaDiffPath: '',
      });
    },
    setDbcDeltaEncoding: (next: import('../ipc/types').NetworkTextEncoding) => {
      session.patchState({
        dbcDeltaEncoding: next,
        dbcDeltaPreview: null,
        dbcDeltaPreviewInputs: null,
        dbcDeltaDiffPath: '',
      });
    },
    setDbcDeltaDiffPath: field('dbcDeltaDiffPath'),
    setDbcDialogMode: (next: DbcDialogMode) => {
      if (next === 'delta' && session.stateRef.current.dbcDeltaChannels.length === 0) return;
      session.patchState({ dbcDialogMode: next, notice: null });
    },
    setDbcAddPath: (next: string | ((previous: string) => string)) => {
      const resolved =
        typeof next === 'function' ? next(session.stateRef.current.dbcAddPath) : next;
      session.patchState({
        dbcAddPath: resolved,
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
      });
    },
    setDbcAddChannelName: (next: string | ((previous: string) => string)) => {
      const resolved =
        typeof next === 'function' ? next(session.stateRef.current.dbcAddChannelName) : next;
      session.patchState({
        dbcAddChannelName: resolved,
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
      });
    },
    setDbcAddEcuNode: (next: string | ((previous: string) => string)) => {
      const resolved =
        typeof next === 'function' ? next(session.stateRef.current.dbcAddEcuNode) : next;
      session.patchState({
        dbcAddEcuNode: resolved,
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
      });
    },
    setDbcAddFdMode: (next: DbcAddFdMode) => {
      session.patchState({
        dbcAddFdMode: next,
        ...(next === 'classic' ? { dbcAddDataBitrate: '' } : {}),
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
      });
    },
    setDbcAddNominalBitrate: (next: string) => {
      session.patchState({
        dbcAddNominalBitrate: next,
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
      });
    },
    setDbcAddDataBitrate: (next: string) => {
      session.patchState({
        dbcAddDataBitrate: next,
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
      });
    },
    setDbcAddEncoding: (next: import('../ipc/types').NetworkTextEncoding) => {
      session.patchState({
        dbcAddEncoding: next,
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
      });
    },
    setDbcAddDiffPath: field('dbcAddDiffPath'),
    setCanChannelRemovalDiffPath: field('canChannelRemovalDiffPath'),
    setToolWindow: field('toolWindow'),
    toggleBottomPanel: () => {
      const current = session.stateRef.current;
      session.patchState({
        toolWindow: current.toolWindow !== null ? null : (current.lastToolWindow ?? 'problems'),
      });
    },
    setTreeVisible: (next: boolean | ((previous: boolean) => boolean)) => {
      const current = session.stateRef.current;
      const resolved = typeof next === 'function' ? next(current.treeVisible) : next;
      if (current.treeNarrowViewport) {
        session.patchState({
          treeNarrowOpen: resolved,
          treeRevealOverride: false,
        });
        return;
      }
      const projectKey = resolveTreeProjectKey({
        projectRoot: current.capabilities?.projectPaths?.projectRoot,
        memberProjectPath: current.memberProjectPath,
        projectionProjectPath: current.projection?.projectPath,
        workspaceFiles: current.workspace?.files,
        workspaceName: current.workspace?.name,
      });
      const group = treeContextGroupForDocument(current.activeDocument.kind);
      const nextPreferences = setProjectGroupTreePreference(
        current.treeManualPreferences,
        projectKey,
        group,
        resolved,
      );
      writePersistedTreePreferences(nextPreferences);
      session.patchState({
        treeManualPreferences: nextPreferences,
        treeRevealOverride: false,
      });
    },
    setNavExpanded: (next: boolean | ((previous: boolean) => boolean)) => {
      const resolved =
        typeof next === 'function' ? next(session.stateRef.current.navExpanded) : next;
      try {
        window.localStorage.setItem('autra.shell.navExpanded', String(resolved));
      } catch {
        // Ignore storage quota / privacy mode errors.
      }
      field('navExpanded')(resolved);
    },
    setUiZoom: (next: UiZoomPercent | ((previous: UiZoomPercent) => UiZoomPercent)) => {
      const current = sanitizeUiZoomPercent(session.stateRef.current.uiZoom);
      const resolved = sanitizeUiZoomPercent(typeof next === 'function' ? next(current) : next);
      writePersistedUiZoom(resolved);
      field('uiZoom')(resolved);
    },
    zoomIn: () => {
      const next = stepUiZoomPercent(session.stateRef.current.uiZoom, 'in');
      writePersistedUiZoom(next);
      field('uiZoom')(next);
    },
    zoomOut: () => {
      const next = stepUiZoomPercent(session.stateRef.current.uiZoom, 'out');
      writePersistedUiZoom(next);
      field('uiZoom')(next);
    },
    resetZoom: () => {
      writePersistedUiZoom(DEFAULT_UI_ZOOM_PERCENT);
      field('uiZoom')(DEFAULT_UI_ZOOM_PERCENT);
    },
    setInspectorVisible: field('inspectorVisible'),
    setInspectorTab: field('inspectorTab'),
    setPlannedModuleHelp: field('plannedModuleHelp'),
    setUnconfiguredModuleHint: field('unconfiguredModuleHint'),
    setCommFocus: field('commFocus'),
    setDiagFocus: field('diagFocus'),
    setTestbenchFocus: field('testbenchFocus'),
    setTestbenchSelectedDid: field('testbenchSelectedDid'),
    setSchedFocus: field('schedFocus'),
    setSystemIoFocus: field('systemIoFocus'),
    setActiveFieldId: field('activeFieldId'),
    setTreeMode: field('treeMode'),
    setTreeFilter: field('treeFilter'),
    setTreeRevealId: (next: string | null) => {
      if (next === null) {
        session.patchState({ treeRevealId: null, treeRevealRequest: null });
        return;
      }
      const current = session.stateRef.current;
      const nextSeq = Math.max(treeRevealSeqRef.current, current.treeRevealRequest?.seq ?? 0) + 1;
      treeRevealSeqRef.current = nextSeq;
      session.patchState({
        treeRevealId: next,
        treeRevealRequest: { kind: 'object', id: next, seq: nextSeq },
      });
    },
    consumeTreeRevealRequest: (seq: number) => {
      if (session.stateRef.current.treeRevealRequest?.seq === seq) {
        session.patchState({ treeRevealRequest: null });
      }
    },
    revealInProjectTree: (
      kind: 'object' | 'source',
      id: string,
      options?: { openNarrowOverlay?: boolean },
    ) => {
      const current = session.stateRef.current;
      const openNarrowOverlay = options?.openNarrowOverlay ?? true;
      const shouldOpenTree = !current.treeNarrowViewport || openNarrowOverlay;
      const query = current.treeFilter.trim().toLocaleLowerCase();
      let clearFilter = false;
      if (query) {
        if (kind === 'source') {
          const source = current.projection?.sources.find((item) => item.sourceId === id);
          clearFilter = !source || !source.path.toLocaleLowerCase().includes(query);
        } else {
          const object = current.projection?.objects.find((item) => item.objectId === id);
          const fields = (current.projection?.fields ?? []).filter(
            (field) => field.objectId === id,
          );
          const haystack = object
            ? [
                object.shortName,
                object.path,
                object.definitionId ?? '',
                ...fields.flatMap((entry) => [
                  entry.definitionId,
                  entry.current.state === 'explicit'
                    ? entry.current.value.lexeme
                    : (entry.defaultValue?.lexeme ?? ''),
                  entry.reference?.state === 'explicit' ? entry.reference.rawPath : '',
                ]),
              ]
                .join(' ')
                .toLocaleLowerCase()
            : '';
          clearFilter = !object || !haystack.includes(query);
        }
      }
      const nextSeq = Math.max(treeRevealSeqRef.current, current.treeRevealRequest?.seq ?? 0) + 1;
      treeRevealSeqRef.current = nextSeq;
      session.patchState({
        ...(shouldOpenTree
          ? {
              treeRevealOverride: true,
              ...(current.treeNarrowViewport ? { treeNarrowOpen: true } : {}),
            }
          : {
              treeRevealOverride: false,
              treeNarrowOpen: false,
            }),
        treeMode: kind === 'source' ? 'files' : 'objects',
        ...(clearFilter ? { treeFilter: '' } : {}),
        treeRevealId: kind === 'object' ? id : current.treeRevealId,
        treeRevealRequest: { kind, id, seq: nextSeq },
      });
    },
    setObjectFilter: field('objectFilter'),
    setLanguageDraft: field('languageDraft'),
    setUpdateChannelDraft: field('updateChannelDraft'),
    setSettingsCategory: field('settingsCategory'),
    setToolErrors: field('toolErrors'),
    setSettingsOpen: field('settingsOpen'),
    setToolDraft: field('toolDraft'),
    setSettingsNotice: field('settingsNotice'),
    setConnectionDrafts: field('connectionDrafts'),
    setVariantSelection: field('variantSelection'),
    setSignalDrafts: field('signalDrafts'),
    setIntegrationIds: field('integrationIds'),
    setIntegrationPeriod: field('integrationPeriod'),
    setIntegrationPreview: field('integrationPreview'),
    setIntegrationPreviewPath: field('integrationPreviewPath'),
    setEcuImportDirectory: field('ecuImportDirectory'),
    setIntegrationUnapplied: field('integrationUnapplied'),
    setProjectName: field('projectName'),
    setProjectDirectory: field('projectDirectory'),
    setInitAppScaffold: field('initAppScaffold'),
    setPendingLdfPath: field('pendingLdfPath'),
    setImportPaths: field('importPaths'),
    setImportPathText: field('importPathText'),
    setGenerationPreview: field('generationPreview'),
    setGenerationPreviewPath: field('generationPreviewPath'),
    setGenerationKind: field('generationKind'),
    setNotice: field('notice'),
    collapseActiveNotice: () => {
      const current = session.stateRef.current;
      if (!current.notice && !current.activeNoticeId) return;
      session.patchState({
        notice: null,
        activeNoticeId: null,
        notifications: collapseNotificationItem(current.notifications, current.activeNoticeId),
      });
    },
    dismissActiveNotice: () => {
      const current = session.stateRef.current;
      if (!current.notice && !current.activeNoticeId) return;
      session.patchState({
        notice: null,
        activeNoticeId: null,
        notifications: markNotificationReadById(current.notifications, current.activeNoticeId),
      });
    },
    setNotificationCenterOpen: (next: boolean | ((previous: boolean) => boolean)) => {
      const current = session.stateRef.current;
      const resolved = typeof next === 'function' ? next(current.notificationCenterOpen) : next;
      const startSurface = !current.workspace || current.activeDocument.kind === 'project-entry';
      session.patchState({
        notificationCenterOpen: resolved,
        ...(!resolved
          ? {
              activeNoticeId: null,
              ...(!startSurface && current.notice ? { notice: null } : {}),
            }
          : {}),
      });
    },
    markNotificationRead: (id: string) => {
      const current = session.stateRef.current;
      const next = markNotificationReadById(current.notifications, id);
      if (next !== current.notifications) session.patchState({ notifications: next });
    },
    markAllNotificationsRead: () => {
      const current = session.stateRef.current;
      const next = markAllNotificationsReadList(current.notifications);
      if (next !== current.notifications) session.patchState({ notifications: next });
    },
    removeNotification: (id: string) => {
      const current = session.stateRef.current;
      const next = removeNotificationById(current.notifications, id);
      session.patchState({
        notifications: next,
        ...(current.activeNoticeId === id ? { notice: null, activeNoticeId: null } : {}),
        ...(current.rejectionNoticeId === id ? { rejectionNoticeId: null } : {}),
      });
    },
    clearNotifications: () => {
      const current = session.stateRef.current;
      if (
        current.notifications.length === 0 &&
        !current.notice &&
        !current.activeNoticeId &&
        !current.rejectionNoticeId
      ) {
        return;
      }
      session.patchState({
        notifications: [],
        notice: null,
        activeNoticeId: null,
        rejectionNoticeId: null,
      });
    },
    setNotificationsMuted: (next: boolean | ((previous: boolean) => boolean)) => {
      const current = session.stateRef.current;
      const resolved = typeof next === 'function' ? next(current.notificationsMuted) : next;
      const startSurface = !current.workspace || current.activeDocument.kind === 'project-entry';
      const clearNonErrorNotice = Boolean(current.notice && current.notice.tone !== 'error');
      writePersistedNotificationsMuted(resolved);
      session.patchState({
        notificationsMuted: resolved,
        ...(clearNonErrorNotice
          ? {
              activeNoticeId: null,
              ...(!startSurface ? { notice: null } : {}),
            }
          : {}),
      });
    },
    toggleNotificationsMuted: () => {
      const current = session.stateRef.current;
      const resolved = !current.notificationsMuted;
      const startSurface = !current.workspace || current.activeDocument.kind === 'project-entry';
      const clearNonErrorNotice = Boolean(current.notice && current.notice.tone !== 'error');
      writePersistedNotificationsMuted(resolved);
      session.patchState({
        notificationsMuted: resolved,
        ...(clearNonErrorNotice
          ? {
              activeNoticeId: null,
              ...(!startSurface ? { notice: null } : {}),
            }
          : {}),
      });
    },
    setPreviewPath: field('previewPath'),
  };
}

export type WorkbenchController = ReturnType<typeof useWorkbenchController>;

export function useWorkbench() {
  const controller = useWorkbenchController();
  return { ...controller, commands: workbenchCommands(controller) };
}

export type Workbench = ReturnType<typeof useWorkbench>;
