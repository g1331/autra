import { initialDeliveryState } from '../features/delivery/state';
import type { DeliveryState } from '../features/delivery/state';
import { initialEditingState } from '../features/editing/state';
import type { EditingState } from '../features/editing/state';
import { initialProjectState, projectionBaseline } from '../features/project/state';
import type { ProjectState } from '../features/project/state';
import { initialSettingsState } from '../features/settings/state';
import type { SettingsState } from '../features/settings/state';
import { reconcileUnconfiguredModuleHint } from '../features/views/model/moduleNavigation';
import { initialShellState } from './shellState';
import type { ShellState } from './shellState';
import { reconcileInspectorFocusRequest } from './refreshQueue';
import {
  defaultTreeModeForGroup,
  resolveEffectiveTreeVisible,
  resolveTreeProjectKey,
  treeContextGroupForDocument,
} from './layoutPersistence';
import { recordNotification } from './notifications';

export type WorkbenchState = ProjectState &
  EditingState &
  DeliveryState &
  SettingsState &
  ShellState;
export type WorkbenchPatch = Partial<WorkbenchState>;

export function initialDomains() {
  return {
    project: initialProjectState(),
    editing: initialEditingState(),
    delivery: initialDeliveryState(),
    settings: initialSettingsState(),
    shell: initialShellState(),
  };
}

export type WorkbenchDomains = ReturnType<typeof initialDomains>;

export function workbenchSnapshot({
  project,
  editing,
  delivery,
  settings,
  shell,
}: WorkbenchDomains): WorkbenchState {
  return { ...project, ...editing, ...delivery, ...settings, ...shell };
}

function projectKeyFromParts(
  capabilities: ShellState['capabilities'],
  memberProjectPath: ProjectState['memberProjectPath'],
  projection: ProjectState['projection'],
  workspace: ProjectState['workspace'],
): string {
  return resolveTreeProjectKey({
    projectRoot: capabilities?.projectPaths?.projectRoot,
    memberProjectPath,
    projectionProjectPath: projection?.projectPath,
    workspaceFiles: workspace?.files,
    workspaceName: workspace?.name,
  });
}

function acceptedPatch(state: WorkbenchDomains, patch: WorkbenchPatch): WorkbenchPatch {
  const notificationPatch: Partial<ShellState> = {};
  let hasNotificationPatch = false;
  const centerOpen = patch.notificationCenterOpen ?? state.shell.notificationCenterOpen;
  const muted = patch.notificationsMuted ?? state.shell.notificationsMuted;
  let recordedRejectionNoticeId: string | null = null;
  let workingNotifications = state.shell.notifications;
  let workingSeq = state.shell.activeNoticeSeq;

  if (Object.hasOwn(patch, 'notice') && patch.notice !== undefined) {
    if (patch.notice === null) {
      if (!Object.hasOwn(patch, 'activeNoticeId')) {
        notificationPatch.activeNoticeId = null;
        hasNotificationPatch = true;
      }
    } else if (
      !Object.is(state.shell.notice, patch.notice) &&
      !Object.hasOwn(patch, 'notifications')
    ) {
      const recorded = recordNotification(
        { notifications: workingNotifications, activeNoticeSeq: workingSeq },
        patch.notice,
      );
      const suppressFloating = centerOpen || (muted && patch.notice.tone !== 'error');
      workingNotifications = recorded.notifications;
      workingSeq = recorded.activeNoticeSeq;
      notificationPatch.notifications = recorded.notifications;
      notificationPatch.activeNoticeSeq = recorded.activeNoticeSeq;
      notificationPatch.activeNoticeId = suppressFloating ? null : recorded.activeNoticeId;
      if (patch.notice.rejected || (patch.rejection !== undefined && patch.rejection !== null)) {
        recordedRejectionNoticeId = recorded.activeNoticeId;
        notificationPatch.rejectionNoticeId = recorded.activeNoticeId;
      }
      hasNotificationPatch = true;
    }
  }

  if (Object.hasOwn(patch, 'saveErrorNotice') && patch.saveErrorNotice !== undefined) {
    if (patch.saveErrorNotice === null) {
      if (!Object.hasOwn(patch, 'saveErrorNoticeId')) {
        notificationPatch.saveErrorNoticeId = null;
        hasNotificationPatch = true;
      }
    } else if (
      !Object.is(state.shell.saveErrorNotice, patch.saveErrorNotice) &&
      !Object.hasOwn(patch, 'notifications')
    ) {
      const recorded = recordNotification(
        { notifications: workingNotifications, activeNoticeSeq: workingSeq },
        patch.saveErrorNotice,
      );
      workingNotifications = recorded.notifications;
      workingSeq = recorded.activeNoticeSeq;
      notificationPatch.notifications = recorded.notifications;
      notificationPatch.activeNoticeSeq = recorded.activeNoticeSeq;
      notificationPatch.saveErrorNoticeId = recorded.activeNoticeId;
      notificationPatch.saveErrorNoticeSeq = recorded.activeNoticeSeq;
      hasNotificationPatch = true;
    }
  }

  if (
    recordedRejectionNoticeId === null &&
    !Object.hasOwn(patch, 'rejectionNoticeId') &&
    (patch.rejection === null || patch.projection === null)
  ) {
    notificationPatch.rejectionNoticeId = null;
    hasNotificationPatch = true;
  }

  // Three-layer contextual project-tree state reconciliation (Wave 2A-1, #1210).
  const treePatch: Partial<ShellState> = {};
  let hasTreePatch = false;
  const prevDoc = state.project.activeDocument;
  const nextDoc = patch.activeDocument ?? prevDoc;
  const docChanged = nextDoc.kind !== prevDoc.kind || nextDoc.sourceId !== prevDoc.sourceId;
  const prevGroup = treeContextGroupForDocument(prevDoc.kind);
  const nextGroup = treeContextGroupForDocument(nextDoc.kind);
  const groupChanged = nextGroup !== prevGroup;

  const prevWorkspace = state.project.workspace;
  const nextWorkspace = Object.hasOwn(patch, 'workspace')
    ? (patch.workspace ?? null)
    : prevWorkspace;
  const prevCapabilities = state.shell.capabilities;
  const nextCapabilities = Object.hasOwn(patch, 'capabilities')
    ? (patch.capabilities ?? null)
    : prevCapabilities;
  const prevMemberPath = state.project.memberProjectPath;
  const nextMemberPath = Object.hasOwn(patch, 'memberProjectPath')
    ? (patch.memberProjectPath ?? null)
    : prevMemberPath;
  const prevProjection = state.project.projection;
  const nextProjection = Object.hasOwn(patch, 'projection')
    ? (patch.projection ?? null)
    : prevProjection;

  const prevProjectKey = projectKeyFromParts(
    prevCapabilities,
    prevMemberPath,
    prevProjection,
    prevWorkspace,
  );
  const nextProjectKey = projectKeyFromParts(
    nextCapabilities,
    nextMemberPath,
    nextProjection,
    nextWorkspace,
  );
  const workspaceBoundaryChanged =
    Boolean(prevWorkspace) !== Boolean(nextWorkspace) || nextProjectKey !== prevProjectKey;

  const prevKeyKind = prevProjectKey.split(':', 1)[0];
  const nextKeyKind = nextProjectKey.split(':', 1)[0];
  const sameProjectHydration =
    Boolean(prevWorkspace) &&
    Boolean(nextWorkspace) &&
    prevProjection === null &&
    nextProjection !== null &&
    prevKeyKind !== nextKeyKind &&
    prevWorkspace?.name === nextWorkspace?.name;
  const leaveProjectBoundary =
    !nextWorkspace ||
    Boolean(prevWorkspace) !== Boolean(nextWorkspace) ||
    (nextProjectKey !== prevProjectKey && !sameProjectHydration);

  if (
    leaveProjectBoundary &&
    !Object.hasOwn(patch, 'saveErrorNotice') &&
    (state.shell.saveErrorNotice !== null || state.shell.saveErrorNoticeId !== null)
  ) {
    notificationPatch.saveErrorNotice = null;
    notificationPatch.saveErrorNoticeId = null;
    hasNotificationPatch = true;
  }

  const transientPatch: Partial<ShellState> = {};
  let hasTransientPatch = false;
  if (leaveProjectBoundary || patch.projection === null) {
    if (
      !Object.hasOwn(patch, 'unconfiguredModuleHint') &&
      state.shell.unconfiguredModuleHint !== null
    ) {
      transientPatch.unconfiguredModuleHint = null;
      hasTransientPatch = true;
    }
    if (
      !Object.hasOwn(patch, 'inspectorFocusRequest') &&
      state.shell.inspectorFocusRequest !== null
    ) {
      transientPatch.inspectorFocusRequest = null;
      hasTransientPatch = true;
    }
  } else {
    const nextInspection = Object.hasOwn(patch, 'integrationInspection')
      ? (patch.integrationInspection ?? null)
      : state.editing.integrationInspection;
    const nextLinProjection = Object.hasOwn(patch, 'linProjection')
      ? (patch.linProjection ?? null)
      : state.project.linProjection;
    const nextLinStatus = Object.hasOwn(patch, 'linProjectionStatus')
      ? (patch.linProjectionStatus ?? state.project.linProjectionStatus)
      : state.project.linProjectionStatus;
    const hintInputsChanged =
      Object.hasOwn(patch, 'projection') ||
      Object.hasOwn(patch, 'integrationInspection') ||
      Object.hasOwn(patch, 'linProjection') ||
      Object.hasOwn(patch, 'linProjectionStatus');
    if (
      hintInputsChanged &&
      !Object.hasOwn(patch, 'unconfiguredModuleHint') &&
      state.shell.unconfiguredModuleHint !== null
    ) {
      const reconciledHint = reconcileUnconfiguredModuleHint(
        state.shell.unconfiguredModuleHint,
        nextProjection,
        nextInspection,
        nextLinProjection,
        nextLinStatus,
      );
      if (!Object.is(reconciledHint, state.shell.unconfiguredModuleHint)) {
        transientPatch.unconfiguredModuleHint = reconciledHint;
        hasTransientPatch = true;
      }
    }

    const focusInputsChanged =
      Object.hasOwn(patch, 'projection') ||
      Object.hasOwn(patch, 'activeObjectId') ||
      Object.hasOwn(patch, 'changes');
    if (
      focusInputsChanged &&
      !Object.hasOwn(patch, 'inspectorFocusRequest') &&
      state.shell.inspectorFocusRequest !== null
    ) {
      const nextActiveObjectId = Object.hasOwn(patch, 'activeObjectId')
        ? (patch.activeObjectId ?? null)
        : state.project.activeObjectId;
      const nextChanges = Object.hasOwn(patch, 'changes')
        ? (patch.changes ?? state.editing.changes)
        : state.editing.changes;
      const reconciledFocus = reconcileInspectorFocusRequest(
        state.shell.inspectorFocusRequest,
        nextProjection,
        nextActiveObjectId,
        nextChanges,
      );
      if (!Object.is(reconciledFocus, state.shell.inspectorFocusRequest)) {
        transientPatch.inspectorFocusRequest = reconciledFocus;
        hasTransientPatch = true;
      }
    }
  }

  const prevNarrowViewport = state.shell.treeNarrowViewport;
  const nextNarrowViewport = Object.hasOwn(patch, 'treeNarrowViewport')
    ? Boolean(patch.treeNarrowViewport)
    : prevNarrowViewport;
  const narrowViewportChanged = nextNarrowViewport !== prevNarrowViewport;

  const nextManualPrefs = Object.hasOwn(patch, 'treeManualPreferences')
    ? (patch.treeManualPreferences ?? state.shell.treeManualPreferences)
    : state.shell.treeManualPreferences;

  let nextRevealOverride = Object.hasOwn(patch, 'treeRevealOverride')
    ? Boolean(patch.treeRevealOverride)
    : state.shell.treeRevealOverride;
  let nextNarrowOpen = Object.hasOwn(patch, 'treeNarrowOpen')
    ? Boolean(patch.treeNarrowOpen)
    : state.shell.treeNarrowOpen;

  if (docChanged || workspaceBoundaryChanged) {
    if (!Object.hasOwn(patch, 'treeRevealOverride') && nextRevealOverride) {
      nextRevealOverride = false;
      treePatch.treeRevealOverride = false;
      hasTreePatch = true;
    }
    if (!Object.hasOwn(patch, 'treeNarrowOpen') && nextNarrowOpen) {
      nextNarrowOpen = false;
      treePatch.treeNarrowOpen = false;
      hasTreePatch = true;
    }
    if (!Object.hasOwn(patch, 'treeRevealRequest') && state.shell.treeRevealRequest !== null) {
      treePatch.treeRevealRequest = null;
      hasTreePatch = true;
    }
    if (
      ((docChanged && nextDoc.kind !== 'configuration') || workspaceBoundaryChanged) &&
      !Object.hasOwn(patch, 'treeRevealId') &&
      state.shell.treeRevealId !== null
    ) {
      treePatch.treeRevealId = null;
      hasTreePatch = true;
    }
    if ((groupChanged || workspaceBoundaryChanged) && !Object.hasOwn(patch, 'treeMode')) {
      const defaultMode = defaultTreeModeForGroup(nextGroup);
      if (defaultMode !== null && defaultMode !== state.shell.treeMode) {
        treePatch.treeMode = defaultMode;
        hasTreePatch = true;
      }
    }
  }

  if (narrowViewportChanged) {
    if (!Object.hasOwn(patch, 'treeNarrowOpen') && nextNarrowOpen) {
      nextNarrowOpen = false;
      treePatch.treeNarrowOpen = false;
      hasTreePatch = true;
    }
    if (!Object.hasOwn(patch, 'treeRevealOverride') && nextRevealOverride) {
      nextRevealOverride = false;
      treePatch.treeRevealOverride = false;
      hasTreePatch = true;
    }
  }

  if (
    nextNarrowViewport &&
    Object.hasOwn(patch, 'treeNarrowOpen') &&
    !nextNarrowOpen &&
    !Object.hasOwn(patch, 'treeRevealOverride') &&
    nextRevealOverride
  ) {
    nextRevealOverride = false;
    treePatch.treeRevealOverride = false;
    hasTreePatch = true;
  }

  const treeLayerInputsChanged =
    docChanged ||
    workspaceBoundaryChanged ||
    narrowViewportChanged ||
    Object.hasOwn(patch, 'treeManualPreferences') ||
    Object.hasOwn(patch, 'treeRevealOverride') ||
    Object.hasOwn(patch, 'treeNarrowOpen');

  if (treeLayerInputsChanged && !Object.hasOwn(patch, 'treeVisible')) {
    const resolvedVisible = nextNarrowViewport
      ? nextNarrowOpen || nextRevealOverride
      : resolveEffectiveTreeVisible(nextGroup, nextProjectKey, nextManualPrefs, nextRevealOverride);
    if (resolvedVisible !== state.shell.treeVisible) {
      treePatch.treeVisible = resolvedVisible;
      hasTreePatch = true;
    }
  }

  const nextSavePreview = Object.hasOwn(patch, 'savePreview')
    ? (patch.savePreview ?? null)
    : state.delivery.savePreview;
  const nextIntegrationPreview = Object.hasOwn(patch, 'integrationPreview')
    ? (patch.integrationPreview ?? null)
    : state.editing.integrationPreview;
  const clearSavePreviewError =
    !nextSavePreview &&
    !nextIntegrationPreview &&
    state.delivery.savePreviewError !== null &&
    !Object.hasOwn(patch, 'savePreviewError');

  const clearRemediationOnLeave =
    leaveProjectBoundary &&
    !Object.hasOwn(patch, 'remediationPreview') &&
    (state.editing.remediationPreview !== null || state.editing.remediationPreviewError !== null);
  const nextRemediationPreview = Object.hasOwn(patch, 'remediationPreview')
    ? (patch.remediationPreview ?? null)
    : clearRemediationOnLeave
      ? null
      : state.editing.remediationPreview;
  const clearRemediationPreviewError =
    !nextRemediationPreview &&
    state.editing.remediationPreviewError !== null &&
    !Object.hasOwn(patch, 'remediationPreviewError');

  return {
    ...patch,
    ...(hasNotificationPatch ? notificationPatch : {}),
    ...(hasTransientPatch ? transientPatch : {}),
    ...(hasTreePatch ? treePatch : {}),
    ...(clearSavePreviewError ? { savePreviewError: null } : {}),
    ...(clearRemediationOnLeave ? { remediationPreview: null } : {}),
    ...(clearRemediationPreviewError ? { remediationPreviewError: null } : {}),
    ...projectionBaseline(patch.projection),
    ...(patch.projection === null ? { rejection: null } : {}),
    ...(patch.toolWindow !== undefined && patch.toolWindow !== null
      ? { lastToolWindow: patch.lastToolWindow ?? patch.toolWindow }
      : {}),
  };
}

function patchDomain<S extends object>(state: S, patch: Partial<S>): S {
  let next = state;
  for (const key of Object.keys(patch) as (keyof S)[]) {
    if (!Object.hasOwn(state, key) || Object.is(state[key], patch[key])) continue;
    if (next === state) next = { ...state };
    next[key] = patch[key] as S[typeof key];
  }
  return next;
}

/** All domains accept the same transaction before any consumer sees the new snapshot. */
export function reduceWorkbench(state: WorkbenchDomains, patch: WorkbenchPatch): WorkbenchDomains {
  const accepted = acceptedPatch(state, patch);
  return {
    project: patchDomain(state.project, accepted),
    editing: patchDomain(state.editing, accepted),
    delivery: patchDomain(state.delivery, accepted),
    settings: patchDomain(state.settings, accepted),
    shell: patchDomain(state.shell, accepted),
  };
}
