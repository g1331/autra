import { initialDeliveryState } from '../features/delivery/state';
import type { DeliveryState } from '../features/delivery/state';
import { initialEditingState } from '../features/editing/state';
import type { EditingState } from '../features/editing/state';
import { initialProjectState, projectionBaseline } from '../features/project/state';
import type { ProjectState } from '../features/project/state';
import { initialSettingsState } from '../features/settings/state';
import type { SettingsState } from '../features/settings/state';
import { initialShellState } from './shellState';
import type { ShellState } from './shellState';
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

function acceptedPatch(state: WorkbenchDomains, patch: WorkbenchPatch): WorkbenchPatch {
  const notificationPatch: Partial<ShellState> = {};
  let hasNotificationPatch = false;
  const centerOpen = patch.notificationCenterOpen ?? state.shell.notificationCenterOpen;
  const muted = patch.notificationsMuted ?? state.shell.notificationsMuted;
  let recordedRejectionNoticeId: string | null = null;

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
      const recorded = recordNotification(state.shell, patch.notice);
      const suppressFloating = centerOpen || (muted && patch.notice.tone !== 'error');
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

  if (
    recordedRejectionNoticeId === null &&
    !Object.hasOwn(patch, 'rejectionNoticeId') &&
    (patch.rejection === null || patch.projection === null)
  ) {
    notificationPatch.rejectionNoticeId = null;
    hasNotificationPatch = true;
  }

  return {
    ...patch,
    ...(hasNotificationPatch ? notificationPatch : {}),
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
