import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, ExternalLink, FileDiff, Plus } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { AssemblyChange, AssemblyPreview, EventBinding, InstanceEvent } from '../../ipc/types';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  Section,
  SelectField,
  iconSize,
} from '../../shared/ui';
import { errorText, type Notice } from '../../shared/ui/forms';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import {
  eventCanConfigureInOs,
  eventCanCreateCompatibleTask,
  eventIsBindable,
  eventKindLabelKey,
  firstFreeSlotFrom,
  formatPeriodSeconds,
  formatReservedPositions,
  nextAvailableTaskPosition,
  resolveCompatibleOsEvents,
  resolveCompatibleTasks,
  resolveCompatibleTimingSources,
  resolveEventBindingMode,
  shortPathName,
  suggestUniqueShortName,
  type AssemblyViewModel,
} from './model/assembly';

type MappingNotice = { reason: string; content: React.ReactNode };

export type EventBindDialogMode =
  { kind: 'bind'; initialEvent?: InstanceEvent | null } | { kind: 'move'; event: InstanceEvent };

function eventIdentityKey(ev: Pick<InstanceEvent, 'instance' | 'event'>): string {
  return `${ev.instance}::${ev.event}`;
}

const VALID_SHORT_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const MAX_SHORT_NAME_BYTES = 128;
const DECIMAL_DIGITS = /^\d+$/;
const U32_MAX = 4294967295n;
const MAX_TASK_POSITION = 65535n;

function parseStrictNonNegativeBigInt(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!DECIMAL_DIGITS.test(trimmed)) return null;
  return BigInt(trimmed);
}

function formatEventTriggerSummary(
  ev: InstanceEvent,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (ev.kind === 'TIMING-EVENT') {
    const period = formatPeriodSeconds(ev.periodSeconds);
    return period
      ? `${t('editor.sched.events.kindTiming')} · ${period}`
      : t('editor.sched.events.kindTiming');
  }
  const port = shortPathName(ev.sourcePort);
  const member = shortPathName(ev.member);
  const detail = [port, member].filter(Boolean).join('.');
  if (ev.kind === 'DATA-RECEIVED-EVENT') {
    return detail
      ? `${t('editor.sched.events.kindDataReceived')} · ${detail}`
      : t('editor.sched.events.kindDataReceived');
  }
  if (ev.kind === 'OPERATION-INVOKED-EVENT') {
    return detail
      ? `${t('editor.sched.events.kindOperationInvoked')} · ${detail}`
      : t('editor.sched.events.kindOperationInvoked');
  }
  return detail || ev.kind;
}

export function EventBindingDialog({
  mode,
  blockedNotice,
  controller: c,
  model,
  osModuleObjectId = null,
  initialSelectedEventKey = null,
  fallbackEvent = null,
  pendingCreatedTaskPath: externalPendingCreatedTaskPath = null,
  onSelectedEventChange,
  onTaskCreated,
  onClearPendingCreatedTask,
  onClose,
  onApplied,
}: {
  mode: EventBindDialogMode;
  blockedNotice?: MappingNotice | null;
  controller: Workbench;
  model: AssemblyViewModel;
  osModuleObjectId?: string | null;
  initialSelectedEventKey?: string | null;
  fallbackEvent?: InstanceEvent | null;
  pendingCreatedTaskPath?: string | null;
  onSelectedEventChange?: (nextKey: string, nextEvent: InstanceEvent | null) => void;
  onTaskCreated?: (createdTaskPath: string) => void;
  onClearPendingCreatedTask?: () => void;
  onClose: () => void;
  onApplied: (targetTaskPath: string, event: InstanceEvent) => void;
}) {
  const { t, text } = useLocale();
  const isMove = mode.kind === 'move';
  const moveEventKey = isMove ? eventIdentityKey(mode.event) : null;

  const editableEvents = useMemo(() => {
    const list = model.allEvents.filter((ev) => eventIsBindable(ev, model.tasks));
    const extras: InstanceEvent[] = [];
    if (!isMove && mode.initialEvent) extras.push(mode.initialEvent);
    if (fallbackEvent) extras.push(fallbackEvent);
    for (const extra of extras) {
      const key = eventIdentityKey(extra);
      if (!list.some((ev) => eventIdentityKey(ev) === key)) {
        const refreshed = model.allEvents.find((ev) => eventIdentityKey(ev) === key);
        list.unshift(refreshed ?? extra);
      }
    }
    return list;
  }, [model.allEvents, model.tasks, isMove, mode, fallbackEvent]);

  const defaultEvent: InstanceEvent | null = isMove
    ? mode.event
    : (fallbackEvent ?? mode.initialEvent ?? model.unboundEvents[0] ?? editableEvents[0] ?? null);

  const [localSelectedEventKey, setLocalSelectedEventKey] = useState<string>(
    () => initialSelectedEventKey ?? (defaultEvent ? eventIdentityKey(defaultEvent) : ''),
  );
  const effectiveSelectedEventKey = isMove
    ? (moveEventKey ?? '')
    : (initialSelectedEventKey ?? localSelectedEventKey);

  // Re-resolve active event against latest refreshed projection by identity key (both Bind & Move).
  const selectedEvent = useMemo(() => {
    if (model.available) {
      const fresh = model.allEvents.find(
        (ev) => eventIdentityKey(ev) === effectiveSelectedEventKey,
      );
      if (fresh) return fresh;
    }
    if (isMove) return mode.event;
    return (
      editableEvents.find((ev) => eventIdentityKey(ev) === effectiveSelectedEventKey) ??
      fallbackEvent ??
      null
    );
  }, [
    model.available,
    model.allEvents,
    effectiveSelectedEventKey,
    isMove,
    mode,
    editableEvents,
    fallbackEvent,
  ]);

  const compatibleTasks = useMemo(
    () => resolveCompatibleTasks(selectedEvent, model.tasks),
    [selectedEvent, model.tasks],
  );
  const selectedMode = selectedEvent ? resolveEventBindingMode(selectedEvent) : null;
  const canCreateTask = eventCanCreateCompatibleTask(selectedEvent);
  const canConfigureInOs = eventCanConfigureInOs(selectedEvent);

  const [localPendingCreatedTaskPath, setLocalPendingCreatedTaskPath] = useState<string | null>(
    null,
  );
  const pendingCreatedTaskPath = externalPendingCreatedTaskPath ?? localPendingCreatedTaskPath;

  const waitingForCreatedTask = Boolean(
    pendingCreatedTaskPath &&
    (!model.available || !model.tasks.some((tk) => tk.task.path === pendingCreatedTaskPath)),
  );

  const preferredTaskPath = useMemo(() => {
    if (
      pendingCreatedTaskPath &&
      compatibleTasks.some((tk) => tk.task.path === pendingCreatedTaskPath)
    ) {
      return pendingCreatedTaskPath;
    }
    if (selectedEvent?.task && compatibleTasks.some((tk) => tk.task.path === selectedEvent.task)) {
      return selectedEvent.task;
    }
    return compatibleTasks[0]?.task.path ?? '';
  }, [pendingCreatedTaskPath, selectedEvent, compatibleTasks]);

  const [targetTaskPath, setTargetTaskPath] = useState<string>(preferredTaskPath);

  // Keep targetTaskPath strictly within compatibleTasks (and auto-select newly created tasks).
  const effectiveTargetTaskPath = useMemo(() => {
    if (
      pendingCreatedTaskPath &&
      compatibleTasks.some((tk) => tk.task.path === pendingCreatedTaskPath)
    ) {
      return pendingCreatedTaskPath;
    }
    if (targetTaskPath && compatibleTasks.some((tk) => tk.task.path === targetTaskPath)) {
      return targetTaskPath;
    }
    return preferredTaskPath;
  }, [pendingCreatedTaskPath, targetTaskPath, compatibleTasks, preferredTaskPath]);

  const targetTaskGroup = useMemo(
    () => compatibleTasks.find((tk) => tk.task.path === effectiveTargetTaskPath) ?? null,
    [compatibleTasks, effectiveTargetTaskPath],
  );
  const reservedSlots = useMemo(
    () => formatReservedPositions(targetTaskGroup?.task.reservedPositions ?? []),
    [targetTaskGroup],
  );

  const compatibleOsEvents = useMemo(
    () => resolveCompatibleOsEvents(selectedEvent, targetTaskGroup),
    [selectedEvent, targetTaskGroup],
  );

  const [osEventPath, setOsEventPath] = useState<string>(() => {
    const initialGroup = compatibleTasks.find((tk) => tk.task.path === preferredTaskPath) ?? null;
    const initialBits = resolveCompatibleOsEvents(selectedEvent, initialGroup);
    if (!initialGroup?.task.extended) return '';
    if (selectedEvent?.osEvent && initialBits.includes(selectedEvent.osEvent)) {
      return selectedEvent.osEvent;
    }
    return initialBits[0] ?? '';
  });
  const [osEventClearedReason, setOsEventClearedReason] = useState<string | null>(null);

  const needsOsEvent = Boolean(targetTaskGroup?.task.extended);
  const resolvedOsEventPath = needsOsEvent
    ? compatibleOsEvents.includes(osEventPath)
      ? osEventPath
      : osEventClearedReason
        ? ''
        : (compatibleOsEvents[0] ?? '')
    : '';

  const needsTimingSource = selectedEvent?.kind === 'TIMING-EVENT';
  const compatibleTimingSources = useMemo(
    () =>
      resolveCompatibleTimingSources(
        selectedEvent,
        targetTaskGroup,
        resolvedOsEventPath,
        model.timingSources,
      ),
    [selectedEvent, targetTaskGroup, resolvedOsEventPath, model.timingSources],
  );

  const [timingSourcePath, setTimingSourcePath] = useState<string>(() => {
    if (selectedEvent?.kind !== 'TIMING-EVENT') return '';
    const initialGroup = compatibleTasks.find((tk) => tk.task.path === preferredTaskPath) ?? null;
    const initialBits = resolveCompatibleOsEvents(selectedEvent, initialGroup);
    const initBit =
      initialGroup?.task.extended &&
      selectedEvent.osEvent &&
      initialBits.includes(selectedEvent.osEvent)
        ? selectedEvent.osEvent
        : (initialBits[0] ?? '');
    const initSources = resolveCompatibleTimingSources(
      selectedEvent,
      initialGroup,
      initBit,
      model.timingSources,
    );
    if (selectedEvent.timingSource && initSources.includes(selectedEvent.timingSource)) {
      return selectedEvent.timingSource;
    }
    return initSources[0] ?? '';
  });

  const resolvedTimingSourcePath = needsTimingSource
    ? compatibleTimingSources.includes(timingSourcePath)
      ? timingSourcePath
      : (compatibleTimingSources[0] ?? '')
    : '';

  const [positionText, setPositionText] = useState<string>(() => {
    if (
      selectedEvent &&
      selectedEvent.task === preferredTaskPath &&
      selectedEvent.position !== null
    ) {
      return String(selectedEvent.position);
    }
    const group = compatibleTasks.find((tk) => tk.task.path === preferredTaskPath);
    if (!group) return '0';
    return String(nextAvailableTaskPosition(group.task, group.boundEvents));
  });

  // Inline guided dedicated-task creation state
  const existingTaskNames = useMemo(
    () => new Set(model.tasks.map((tk) => tk.shortName)),
    [model.tasks],
  );
  const ownerPriority = model.ownerTask?.task.priority ?? null;
  const minNewTaskPriorityBig =
    selectedEvent?.kind === 'OPERATION-INVOKED-EVENT' && ownerPriority !== null
      ? BigInt(ownerPriority) + 1n
      : 1n;
  const minNewTaskPriorityLabel = minNewTaskPriorityBig.toString();
  const suggestedTaskName = useMemo(() => {
    const stem = selectedEvent
      ? `Task_${shortPathName(selectedEvent.runnable) || 'Dedicated'}`
      : 'Task_Dedicated';
    return suggestUniqueShortName(stem, existingTaskNames, 'Task_Dedicated');
  }, [selectedEvent, existingTaskNames]);

  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [newTaskName, setNewTaskName] = useState('');
  const [newTaskPriorityText, setNewTaskPriorityText] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);

  const [preview, setPreview] = useState<AssemblyPreview | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const seqRef = useRef(0);

  const invalidatePreview = () => {
    seqRef.current += 1;
    setPreviewing(false);
    if (preview) {
      setPreview(null);
      setDiffPath('');
      setDiffOpen(false);
    }
    if (notice?.tone === 'error' || notice?.tone === 'warning') {
      setNotice(null);
    }
  };

  const clearPendingTask = () => {
    setLocalPendingCreatedTaskPath(null);
    onClearPendingCreatedTask?.();
  };

  const handleSelectEvent = (nextKey: string) => {
    setLocalSelectedEventKey(nextKey);
    clearPendingTask();
    setCreateTaskOpen(false);
    invalidatePreview();
    const ev = editableEvents.find((item) => eventIdentityKey(item) === nextKey) ?? null;
    onSelectedEventChange?.(nextKey, ev);
    if (!ev) return;
    const nextCompat = resolveCompatibleTasks(ev, model.tasks);
    const nextTask =
      ev.task && nextCompat.some((tk) => tk.task.path === ev.task)
        ? ev.task
        : (nextCompat[0]?.task.path ?? '');
    handleSelectTask(nextTask, ev, nextCompat);
  };

  const handleSelectTask = (
    nextTaskPath: string,
    eventOverride?: InstanceEvent | null,
    compatOverride?: typeof compatibleTasks,
  ) => {
    const activeEvent = eventOverride ?? selectedEvent;
    const activeCompat = compatOverride ?? compatibleTasks;
    const prevOsEvent = resolvedOsEventPath;
    clearPendingTask();
    setTargetTaskPath(nextTaskPath);
    invalidatePreview();
    const nextGroup = activeCompat.find((tk) => tk.task.path === nextTaskPath) ?? null;
    if (!nextGroup) {
      setOsEventPath('');
      setOsEventClearedReason(null);
      setTimingSourcePath('');
      return;
    }
    const nextBits = resolveCompatibleOsEvents(activeEvent, nextGroup);
    let nextBit = '';
    if (!nextGroup.task.extended) {
      setOsEventPath('');
      if (prevOsEvent) {
        setOsEventClearedReason(
          t('editor.sched.events.osEventClearedBasic', { task: nextGroup.shortName }),
        );
      } else {
        setOsEventClearedReason(null);
      }
    } else if (prevOsEvent && nextBits.includes(prevOsEvent)) {
      nextBit = prevOsEvent;
      setOsEventPath(prevOsEvent);
      setOsEventClearedReason(null);
    } else if (eventOverride && activeEvent?.osEvent && nextBits.includes(activeEvent.osEvent)) {
      nextBit = activeEvent.osEvent;
      setOsEventPath(activeEvent.osEvent);
      setOsEventClearedReason(null);
    } else if (prevOsEvent && !eventOverride) {
      setOsEventPath('');
      setOsEventClearedReason(
        t('editor.sched.events.osEventClearedExtended', { task: nextGroup.shortName }),
      );
    } else {
      nextBit = nextBits[0] ?? '';
      setOsEventPath(nextBit);
      setOsEventClearedReason(null);
    }
    if (activeEvent?.kind === 'TIMING-EVENT') {
      const nextSources = resolveCompatibleTimingSources(
        activeEvent,
        nextGroup,
        nextBit,
        model.timingSources,
      );
      setTimingSourcePath(
        activeEvent.timingSource && nextSources.includes(activeEvent.timingSource)
          ? activeEvent.timingSource
          : (nextSources[0] ?? ''),
      );
    } else {
      setTimingSourcePath('');
    }
    if (activeEvent && activeEvent.task === nextTaskPath && activeEvent.position !== null) {
      setPositionText(String(activeEvent.position));
    } else {
      setPositionText(String(nextAvailableTaskPosition(nextGroup.task, nextGroup.boundEvents)));
    }
  };

  const parsedPositionBig = parseStrictNonNegativeBigInt(positionText);
  const parsedPosition =
    parsedPositionBig !== null && parsedPositionBig <= MAX_TASK_POSITION
      ? Number(parsedPositionBig)
      : Number.NaN;
  const positionValid =
    parsedPositionBig !== null &&
    parsedPositionBig >= 0n &&
    parsedPositionBig <= MAX_TASK_POSITION &&
    !(targetTaskGroup?.task.reservedPositions.includes(parsedPosition) ?? false);

  const buildRequest = (): { request: AssemblyChange; binding: EventBinding } | null => {
    if (!model.available || waitingForCreatedTask) return null;
    if (!selectedEvent || !targetTaskGroup) return null;
    if (compatibleTasks.length === 0) return null;
    if (!positionValid) return null;
    if (needsOsEvent && !resolvedOsEventPath) return null;
    if (needsTimingSource && !resolvedTimingSourcePath) return null;
    const binding: EventBinding = {
      instance: selectedEvent.instance,
      event: selectedEvent.event,
      task: targetTaskGroup.task.path,
      osEvent: needsOsEvent ? resolvedOsEventPath : null,
      position: parsedPosition,
      timingSource: needsTimingSource ? resolvedTimingSourcePath : null,
    };
    return { request: { bind: binding }, binding };
  };

  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const formReady =
    !blockedNotice &&
    Boolean(buildRequest()) &&
    model.available &&
    !waitingForCreatedTask &&
    !hasDraftChanges &&
    !model.readOnlyReason;

  // Guided new task validation (strict full-string decimal integer, u32::MAX bound, 128-byte short name)
  const trimmedNewTaskName = newTaskName.trim();
  const newTaskNameValid =
    trimmedNewTaskName.length > 0 &&
    trimmedNewTaskName.length <= MAX_SHORT_NAME_BYTES &&
    VALID_SHORT_NAME.test(trimmedNewTaskName) &&
    !existingTaskNames.has(trimmedNewTaskName);
  const parsedNewTaskPriorityBig = parseStrictNonNegativeBigInt(newTaskPriorityText);
  const newTaskPriorityValid =
    parsedNewTaskPriorityBig !== null &&
    parsedNewTaskPriorityBig >= minNewTaskPriorityBig &&
    parsedNewTaskPriorityBig <= U32_MAX;
  const parsedNewTaskPriority = newTaskPriorityValid
    ? Number(parsedNewTaskPriorityBig)
    : Number.NaN;
  const createTaskReady =
    model.available &&
    newTaskNameValid &&
    newTaskPriorityValid &&
    !hasDraftChanges &&
    !model.readOnlyReason;

  const openCreateTaskPanel = () => {
    setNewTaskName(suggestedTaskName);
    setNewTaskPriorityText(minNewTaskPriorityLabel);
    setCreateTaskOpen(true);
    invalidatePreview();
  };

  const handlePreviewCreateTask = async () => {
    if (!createTaskReady) return;
    const seq = ++seqRef.current;
    setPreviewing(true);
    setNotice(null);
    try {
      const next = await c.previewAssemblyChange({
        addTask: { name: trimmedNewTaskName, priority: parsedNewTaskPriority },
      });
      if (seq !== seqRef.current) return;
      setPreview(next);
      setDiffPath(next.files[0]?.path ?? '');
      setDiffOpen(true);
    } catch (error) {
      if (seq !== seqRef.current) return;
      setPreview(null);
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      if (seq === seqRef.current) setPreviewing(false);
    }
  };

  const handleConfirmCreateTask = async () => {
    if (!createTaskReady) return;
    setCreatingTask(true);
    setNotice(null);
    invalidatePreview();
    try {
      const outcome = await c.applyAssemblyChange(
        {
          addTask: { name: trimmedNewTaskName, priority: parsedNewTaskPriority },
        },
        {
          revision: null,
          label: trimmedNewTaskName,
        },
      );
      if (outcome) {
        const createdPath = outcome.result.path;
        setLocalPendingCreatedTaskPath(createdPath);
        onTaskCreated?.(createdPath);
        setTargetTaskPath(createdPath);
        setOsEventPath('');
        setOsEventClearedReason(null);
        setPositionText('0');
        setCreateTaskOpen(false);
      }
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setCreatingTask(false);
    }
  };

  const handleOpenOsTree = () => {
    if (selectedEvent && typeof c.focusScheduling === 'function') {
      c.focusScheduling({
        tab: 'tasks',
        composition: model.selectedComposition ?? undefined,
        instancePath: selectedEvent.instance,
        eventPath: selectedEvent.event,
        taskPath: selectedEvent.task ?? undefined,
      });
    }
    onClose();
    if (osModuleObjectId) {
      void c.selectObject(osModuleObjectId);
    } else {
      c.openDocument({ kind: 'configuration' });
    }
  };

  const positionPresets = useMemo(() => {
    if (!targetTaskGroup) return [];
    const options: { value: string; label: string }[] = [];
    const seen = new Set<number>();
    const otherEvents = targetTaskGroup.boundEvents.filter(
      (ev) => !selectedEvent || eventIdentityKey(ev) !== eventIdentityKey(selectedEvent),
    );
    for (const ev of otherEvents) {
      if (typeof ev.position === 'number' && !seen.has(ev.position)) {
        seen.add(ev.position);
        options.push({
          value: String(ev.position),
          label: t('editor.sched.events.insertBefore', {
            runnable: `${shortPathName(ev.instance)}.${shortPathName(ev.runnable)}`,
            position: ev.position,
          }),
        });
      }
    }
    const appendPos = nextAvailableTaskPosition(targetTaskGroup.task, targetTaskGroup.boundEvents);
    if (!seen.has(appendPos)) {
      seen.add(appendPos);
      options.push({
        value: String(appendPos),
        label: t('editor.sched.events.insertAtEnd', { position: appendPos }),
      });
    }
    const firstSlot = firstFreeSlotFrom(targetTaskGroup.task, 0);
    if (!seen.has(firstSlot) && otherEvents.length === 0) {
      options.unshift({
        value: String(firstSlot),
        label: t('editor.sched.events.insertAtSlot', { position: firstSlot }),
      });
    }
    return options;
  }, [targetTaskGroup, selectedEvent, t]);

  const runPreview = async (openDiff: boolean) => {
    const built = buildRequest();
    if (!built) return;
    const seq = ++seqRef.current;
    setPreviewing(true);
    setNotice(null);
    try {
      const next = await c.previewAssemblyChange(built.request);
      if (seq !== seqRef.current) return;
      setPreview(next);
      setDiffPath(next.files[0]?.path ?? '');
      if (openDiff) setDiffOpen(true);
    } catch (error) {
      if (seq !== seqRef.current) return;
      setPreview(null);
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      if (seq === seqRef.current) setPreviewing(false);
    }
  };

  const handleApply = async () => {
    const built = buildRequest();
    if (!built || !selectedEvent || !targetTaskGroup) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(built.request, {
        revision: preview?.revision ?? null,
        label: `${shortPathName(selectedEvent.instance)}.${shortPathName(selectedEvent.runnable)} → ${targetTaskGroup.shortName}`,
      });
      if (outcome) {
        onApplied(targetTaskGroup.task.path, selectedEvent);
      }
    } catch (error) {
      // Preserve draft on stale revision or validation error so user never loses inputs.
      setPreview(null);
      setDiffOpen(false);
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const affectedTaskSequences = useMemo(() => {
    if (!preview) return [];
    const taskPaths = preview.affected.length
      ? preview.affected
      : Array.from(
          new Set([
            ...preview.before.map((e) => e.task).filter((v): v is string => Boolean(v)),
            ...preview.after.map((e) => e.task).filter((v): v is string => Boolean(v)),
          ]),
        );
    return taskPaths.map((taskPath) => ({
      taskPath,
      taskName: shortPathName(taskPath),
      before: preview.before
        .filter((e) => e.task === taskPath)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
      after: preview.after
        .filter((e) => e.task === taskPath)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    }));
  }, [preview]);

  const isCrossTask = Boolean(
    selectedEvent?.task &&
    effectiveTargetTaskPath &&
    selectedEvent.task !== effectiveTargetTaskPath,
  );
  const noCompatibleTaskMessage = selectedEvent?.compatibilityReason
    ? text(selectedEvent.compatibilityReason)
    : selectedMode === 'directlyInvoked' && !canCreateTask && !canConfigureInOs
      ? t('editor.sched.events.directlyInvokedBlockedHint')
      : t('editor.sched.events.noCompatibleTasksHint');
  const bindBusyReason =
    submitting || creatingTask
      ? t('activity.applyAssemblyChange')
      : previewing
        ? t('editor.sched.assembly.previewing')
        : !model.available || waitingForCreatedTask
          ? t('editor.sched.events.refreshingProjection')
          : undefined;
  const bindFormDisabledReason =
    bindBusyReason ??
    blockedNotice?.reason ??
    (hasDraftChanges
      ? t('shell.reason.draft')
      : model.readOnlyReason
        ? text(model.readOnlyReason)
        : compatibleTasks.length === 0
          ? noCompatibleTaskMessage
          : !positionValid
            ? t('editor.sched.events.positionInvalid')
            : undefined);
  const createTaskDisabledReason =
    bindBusyReason ??
    (hasDraftChanges
      ? t('shell.reason.draft')
      : model.readOnlyReason
        ? text(model.readOnlyReason)
        : !newTaskNameValid
          ? t('editor.sched.events.createTaskNameInvalid')
          : !newTaskPriorityValid
            ? t('editor.sched.events.createTaskPriorityInvalid', {
                min: minNewTaskPriorityLabel,
              })
            : undefined);
  const hasInlineCreatePrimary = Boolean(
    model.available &&
    !waitingForCreatedTask &&
    selectedEvent &&
    compatibleTasks.length === 0 &&
    canCreateTask,
  );

  return (
    <Dialog
      title={
        isMove ? t('editor.sched.events.moveDialogTitle') : t('editor.sched.events.bindDialogTitle')
      }
      className={`diag-create-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={notice}
      busy={
        submitting || creatingTask
          ? t('activity.applyAssemblyChange')
          : !model.available || waitingForCreatedTask
            ? t('editor.sched.events.refreshingProjection')
            : null
      }
      footer={
        <>
          <Button
            variant="secondary"
            icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
            disabled={!formReady || previewing || submitting || creatingTask}
            disabledReason={
              !formReady || previewing || submitting || creatingTask
                ? bindFormDisabledReason
                : undefined
            }
            onClick={() => void runPreview(true)}
            data-testid="event-bind-preview-diff-btn"
          >
            {previewing
              ? t('editor.sched.assembly.previewing')
              : t('editor.sched.assembly.previewDiff')}
          </Button>
          <Button
            variant="secondary"
            disabled={submitting || creatingTask}
            disabledReason={submitting || creatingTask ? bindBusyReason : undefined}
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant={hasInlineCreatePrimary ? 'secondary' : 'primary'}
            disabled={!formReady || submitting || previewing || creatingTask}
            disabledReason={
              !formReady || submitting || previewing || creatingTask
                ? bindFormDisabledReason
                : undefined
            }
            onClick={() => void handleApply()}
            data-testid="event-bind-apply-btn"
          >
            {isMove ? t('editor.sched.events.confirmMove') : t('editor.sched.events.confirmBind')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="event-bind-dialog-body">
        {hasDraftChanges ? (
          <p className="field-help error-text" data-copy-role="diagnostic">
            {t('shell.reason.draft')}
          </p>
        ) : null}

        {blockedNotice?.content}
        <div className="diag-form-stack">
          {!isMove ? (
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="sched-bind-event">
                <span>{t('editor.sched.events.selectEventLabel')}</span>
              </label>
              <SelectField
                id="sched-bind-event"
                name="sched-bind-event"
                value={effectiveSelectedEventKey}
                disabled={!model.available || creatingTask || submitting}
                options={editableEvents.map((ev) => ({
                  value: eventIdentityKey(ev),
                  label: `${shortPathName(ev.instance)}.${shortPathName(ev.runnable)} · ${shortPathName(ev.event)} (${t(eventKindLabelKey(ev.kind))})`,
                }))}
                onValueChange={handleSelectEvent}
                placeholder={t('editor.common.select')}
              />
            </div>
          ) : null}

          {selectedEvent ? (
            <Card className="asm-summary-card" data-testid="event-bind-source-summary">
              <div className="asm-summary-head">
                <span className="mono asm-summary-title">
                  {shortPathName(selectedEvent.instance)}.{shortPathName(selectedEvent.runnable)}
                </span>
                <Badge tone="neutral">{t(eventKindLabelKey(selectedEvent.kind))}</Badge>
              </div>
              <div className="asm-summary-meta mono">
                <span>{formatEventTriggerSummary(selectedEvent, t)}</span>
                <span title={selectedEvent.event}>{shortPathName(selectedEvent.event)}</span>
              </div>
            </Card>
          ) : null}

          {!model.available || waitingForCreatedTask ? (
            <Banner tone="info" className="asm-inline-banner" data-testid="event-bind-refreshing">
              <span>{t('editor.sched.events.refreshingProjection')}</span>
            </Banner>
          ) : selectedEvent && compatibleTasks.length === 0 ? (
            <>
              <Banner
                tone={canCreateTask || canConfigureInOs ? 'warning' : 'neutral'}
                className={`asm-inline-banner${canCreateTask || canConfigureInOs ? ' is-warning' : ''}`}
                data-testid="event-bind-no-compatible-task"
              >
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{noCompatibleTaskMessage}</span>
                {canCreateTask || canConfigureInOs ? (
                  <div className="asm-inline-banner-actions">
                    {canCreateTask ? (
                      <Button
                        variant={createTaskOpen ? 'secondary' : 'primary'}
                        size="sm"
                        className="gw-mini-btn"
                        icon={<Plus size={12} aria-hidden="true" />}
                        disabled={hasDraftChanges || Boolean(model.readOnlyReason) || creatingTask}
                        disabledReason={
                          hasDraftChanges || Boolean(model.readOnlyReason) || creatingTask
                            ? (bindBusyReason ??
                              (hasDraftChanges
                                ? t('shell.reason.draft')
                                : model.readOnlyReason
                                  ? text(model.readOnlyReason)
                                  : undefined))
                            : undefined
                        }
                        onClick={openCreateTaskPanel}
                        data-testid="event-bind-create-task-toggle"
                      >
                        {t('editor.sched.events.createCompatibleTaskCta')}
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gw-mini-btn"
                      icon={<ExternalLink size={12} aria-hidden="true" />}
                      onClick={handleOpenOsTree}
                      data-testid="event-bind-open-os-tree"
                    >
                      {t('editor.sched.events.openOsTreeLink')}
                    </Button>
                  </div>
                ) : null}
              </Banner>

              {createTaskOpen && canCreateTask ? (
                <Card className="asm-create-task-panel" data-testid="event-bind-create-task-panel">
                  <div className="asm-create-task-head">
                    <strong>{t('editor.sched.events.createTaskHeading')}</strong>
                  </div>
                  <p className="asm-create-task-desc">
                    {t('editor.sched.events.createTaskSummary')}
                  </p>
                  <div className="diag-form-grid">
                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="sched-new-task-name">
                        <span>{t('editor.sched.events.createTaskNameLabel')}</span>
                      </label>
                      <input
                        id="sched-new-task-name"
                        type="text"
                        className={`mono${newTaskNameValid ? '' : ' is-invalid'}`}
                        value={newTaskName}
                        onChange={(e) => {
                          setNewTaskName(e.target.value);
                          invalidatePreview();
                        }}
                        data-testid="event-bind-new-task-name"
                      />
                      {!newTaskNameValid ? (
                        <span className="cell-hint-err">
                          {t('editor.sched.events.createTaskNameInvalid')}
                        </span>
                      ) : null}
                    </div>

                    <div className="diag-field">
                      <label className="diag-field-label" htmlFor="sched-new-task-priority">
                        <span>{t('editor.sched.events.createTaskPriorityLabel')}</span>
                        <span className="diag-field-hint">
                          {selectedEvent.kind === 'OPERATION-INVOKED-EVENT' &&
                          ownerPriority !== null
                            ? t('editor.sched.events.createTaskPriorityMinHint', {
                                min: ownerPriority,
                              })
                            : t('editor.sched.events.createTaskPriorityRangeHint')}
                        </span>
                      </label>
                      <input
                        id="sched-new-task-priority"
                        type="text"
                        inputMode="numeric"
                        className={`mono${newTaskPriorityValid ? '' : ' is-invalid'}`}
                        value={newTaskPriorityText}
                        onChange={(e) => {
                          setNewTaskPriorityText(e.target.value);
                          invalidatePreview();
                        }}
                        data-testid="event-bind-new-task-priority"
                      />
                      {!newTaskPriorityValid ? (
                        <span className="cell-hint-err">
                          {t('editor.sched.events.createTaskPriorityInvalid', {
                            min: minNewTaskPriorityLabel,
                          })}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="asm-create-task-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<FileDiff size={12} aria-hidden="true" />}
                      disabled={!createTaskReady || previewing || creatingTask}
                      disabledReason={
                        !createTaskReady || previewing || creatingTask
                          ? createTaskDisabledReason
                          : undefined
                      }
                      onClick={() => void handlePreviewCreateTask()}
                      data-testid="event-bind-create-task-preview"
                    >
                      {t('editor.sched.assembly.previewDiff')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={creatingTask}
                      disabledReason={creatingTask ? bindBusyReason : undefined}
                      onClick={() => {
                        setCreateTaskOpen(false);
                        invalidatePreview();
                      }}
                      data-testid="event-bind-create-task-cancel"
                    >
                      {t('action.cancel')}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!createTaskReady || creatingTask || previewing}
                      disabledReason={
                        !createTaskReady || creatingTask || previewing
                          ? createTaskDisabledReason
                          : undefined
                      }
                      onClick={() => void handleConfirmCreateTask()}
                      data-testid="event-bind-create-task-confirm"
                    >
                      {t('editor.sched.events.createTaskConfirm')}
                    </Button>
                  </div>
                </Card>
              ) : null}
            </>
          ) : (
            <>
              <div className="diag-form-grid">
                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="sched-bind-task">
                    <span>{t('editor.sched.events.targetTaskLabel')}</span>
                    {targetTaskGroup ? (
                      <span className="diag-field-hint">
                        {targetTaskGroup.task.extended
                          ? t('editor.sched.events.taskExtended')
                          : t('editor.sched.events.taskBasic')}
                      </span>
                    ) : null}
                  </label>
                  <SelectField
                    id="sched-bind-task"
                    name="sched-bind-task"
                    value={effectiveTargetTaskPath}
                    options={compatibleTasks.map((tk) => ({
                      value: tk.task.path,
                      label: `${tk.shortName} (${tk.task.extended ? t('editor.sched.events.taskExtended') : t('editor.sched.events.taskBasic')} · ${tk.boundEvents.length})`,
                    }))}
                    onValueChange={(next) => handleSelectTask(next)}
                    placeholder={t('editor.common.select')}
                  />
                </div>

                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="sched-bind-os-event">
                    <span>{t('editor.sched.events.osEventLabel')}</span>
                    <span className="diag-field-hint">
                      {needsOsEvent
                        ? t('editor.sched.events.required')
                        : t('editor.sched.events.notApplicable')}
                    </span>
                  </label>
                  <SelectField
                    id="sched-bind-os-event"
                    name="sched-bind-os-event"
                    value={resolvedOsEventPath}
                    disabled={!needsOsEvent}
                    options={compatibleOsEvents.map((evPath) => ({
                      value: evPath,
                      label: shortPathName(evPath),
                    }))}
                    onValueChange={(next) => {
                      setOsEventPath(next);
                      setOsEventClearedReason(null);
                      if (selectedEvent?.kind === 'TIMING-EVENT') {
                        const nextSources = resolveCompatibleTimingSources(
                          selectedEvent,
                          targetTaskGroup,
                          next,
                          model.timingSources,
                        );
                        if (!nextSources.includes(resolvedTimingSourcePath)) {
                          setTimingSourcePath(nextSources[0] ?? '');
                        }
                      }
                      invalidatePreview();
                    }}
                    placeholder={
                      needsOsEvent
                        ? t('editor.sched.events.selectOsEventPlaceholder')
                        : t('editor.sched.events.notApplicable')
                    }
                  />
                  {osEventClearedReason ? (
                    <span className="cell-hint-warn" data-testid="os-event-cleared-reason">
                      {osEventClearedReason}
                    </span>
                  ) : null}
                </div>
              </div>

              {needsTimingSource ? (
                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="sched-bind-timing-source">
                    <span>{t('editor.sched.events.timingSourceLabel')}</span>
                    <span className="diag-field-hint">
                      {t('editor.sched.events.noImplicitAlarm')}
                    </span>
                  </label>
                  <SelectField
                    id="sched-bind-timing-source"
                    name="sched-bind-timing-source"
                    value={resolvedTimingSourcePath}
                    options={compatibleTimingSources.map((src) => ({
                      value: src,
                      label: `${shortPathName(src)} (${src})`,
                    }))}
                    onValueChange={(next) => {
                      setTimingSourcePath(next);
                      invalidatePreview();
                    }}
                    placeholder={t('editor.common.select')}
                  />
                </div>
              ) : null}

              <div className="diag-form-grid">
                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="sched-bind-position-preset">
                    <span>{t('editor.sched.events.insertPresetLabel')}</span>
                  </label>
                  <SelectField
                    id="sched-bind-position-preset"
                    name="sched-bind-position-preset"
                    value={
                      positionPresets.some((opt) => opt.value === positionText) ? positionText : ''
                    }
                    options={positionPresets}
                    onValueChange={(next) => {
                      setPositionText(next);
                      invalidatePreview();
                    }}
                    placeholder={t('editor.sched.events.customPositionPlaceholder')}
                  />
                </div>

                <div className="diag-field">
                  <label className="diag-field-label" htmlFor="sched-bind-position-input">
                    <span>{t('editor.sched.events.positionLabel')}</span>
                  </label>
                  <input
                    id="sched-bind-position-input"
                    type="text"
                    inputMode="numeric"
                    className={`mono${positionValid ? '' : ' is-invalid'}`}
                    aria-describedby={
                      reservedSlots.sorted.length > 0 ? 'sched-bind-reserved-slots' : undefined
                    }
                    value={positionText}
                    onChange={(e) => {
                      setPositionText(e.target.value);
                      invalidatePreview();
                    }}
                  />
                  {reservedSlots.sorted.length > 0 ? (
                    <span
                      id="sched-bind-reserved-slots"
                      className="diag-field-subhint mono"
                      data-testid="event-bind-reserved-slots"
                      title={
                        reservedSlots.compressed
                          ? t('editor.sched.events.reservedSlots', { slots: reservedSlots.full })
                          : undefined
                      }
                    >
                      {t('editor.sched.events.reservedSlots', { slots: reservedSlots.compact })}
                    </span>
                  ) : null}
                  {!positionValid ? (
                    <span className="cell-hint-err">
                      {t('editor.sched.events.positionInvalid')}
                    </span>
                  ) : null}
                </div>
              </div>

              {isCrossTask && !preview ? (
                <Banner tone="info" className="asm-inline-banner is-info">
                  <span>{t('editor.sched.events.crossTaskHint')}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gw-mini-btn"
                    disabled={!formReady || previewing}
                    disabledReason={!formReady || previewing ? bindFormDisabledReason : undefined}
                    onClick={() => void runPreview(false)}
                    data-testid="event-bind-preview-seq-btn"
                  >
                    {t('editor.sched.events.previewSequences')}
                  </Button>
                </Banner>
              ) : null}

              {affectedTaskSequences.length > 0 ? (
                <Card className="asm-seq-compare" data-testid="event-bind-sequence-compare">
                  <div className="asm-seq-compare-title">
                    {t('editor.sched.events.sequenceCompareHeading')}
                  </div>
                  {affectedTaskSequences.map((item) => (
                    <div key={item.taskPath} className="asm-seq-task-row">
                      <div className="asm-seq-task-name mono">{item.taskName}</div>
                      <div className="asm-seq-sides">
                        <div className="asm-seq-list">
                          <Badge tone="neutral">{t('editor.sched.events.seqBefore')}</Badge>
                          <span className="mono">
                            {item.before.length
                              ? item.before
                                  .map(
                                    (e) =>
                                      `#${e.position ?? '?'} ${shortPathName(e.instance)}.${shortPathName(e.runnable)}`,
                                  )
                                  .join(' → ')
                              : '—'}
                          </span>
                        </div>
                        <ArrowRight size={13} aria-hidden="true" className="asm-seq-arrow" />
                        <div className="asm-seq-list is-after">
                          <Badge tone="info">{t('editor.sched.events.seqAfter')}</Badge>
                          <span className="mono">
                            {item.after.length
                              ? item.after
                                  .map(
                                    (e) =>
                                      `#${e.position ?? '?'} ${shortPathName(e.instance)}.${shortPathName(e.runnable)}`,
                                  )
                                  .join(' → ')
                              : '—'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </Card>
              ) : null}
            </>
          )}

          {preview && preview.generationDiagnostics.length > 0 ? (
            <Banner tone="warning" className="asm-inline-banner is-warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {preview.generationDiagnostics
                  .map((d) => `${d.code}: ${text(d.message)}`)
                  .join(' · ')}
              </span>
            </Banner>
          ) : null}

          {diffOpen && preview && preview.files.length > 0 ? (
            <Section className="diag-diff-section" data-testid="event-bind-diff-viewer">
              <div className="diag-diff-head">
                <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                <span className="mono">{preview.path}</span>
              </div>
              <GitDiffViewer
                files={preview.files}
                selectedPath={diffPath || preview.files[0].path}
                onSelectPath={setDiffPath}
              />
            </Section>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

export function EventUnbindDialog({
  event,
  blockedNotice,
  resolveBlocker,
  controller: c,
  onClose,
  onApplied,
}: {
  event: InstanceEvent;
  blockedNotice?: MappingNotice | null;
  resolveBlocker?: (path: string) => MappingNotice | null;
  controller: Workbench;
  onClose: () => void;
  onApplied: () => void;
}) {
  const { t } = useLocale();
  const [preview, setPreview] = useState<AssemblyPreview | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const request: AssemblyChange = {
    unbind: {
      instance: event.instance,
      event: event.event,
    },
  };

  const handlePreview = async () => {
    setPreviewing(true);
    setNotice(null);
    try {
      const next = await c.previewAssemblyChange(request);
      setPreview(next);
      setDiffPath(next.files[0]?.path ?? '');
      setDiffOpen(next.blockers.length === 0);
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setPreviewing(false);
    }
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(request, {
        revision: preview?.revision ?? null,
        label: `${shortPathName(event.instance)}.${shortPathName(event.runnable)}`,
      });
      if (outcome) onApplied();
    } catch (error) {
      setPreview(null);
      setDiffOpen(false);
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const blockers = preview?.blockers ?? [];
  const warning = blockedNotice ?? (blockers.length === 1 ? resolveBlocker?.(blockers[0]) : null);
  const blockedReason =
    warning?.reason ??
    (blockers.length
      ? t('backend.assembly.unbind_blocked_by_pending_mapping', { path: blockers.join(', ') })
      : undefined);
  const unbindBusyReason = submitting
    ? t('activity.deleteAssemblyItem')
    : previewing
      ? t('editor.sched.assembly.previewing')
      : undefined;

  return (
    <Dialog
      title={t('editor.sched.events.unbindDialogTitle')}
      className={`diag-delete-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.deleteAssemblyItem') : null}
      footer={
        <>
          <Button
            variant="secondary"
            className="diag-delete-diff-toggle"
            icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
            disabled={previewing || submitting || Boolean(blockedNotice)}
            disabledReason={unbindBusyReason ?? blockedNotice?.reason}
            onClick={() => void handlePreview()}
          >
            {t('editor.sched.assembly.previewDiff')}
          </Button>
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? unbindBusyReason : undefined}
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={submitting || previewing || Boolean(blockedReason)}
            disabledReason={unbindBusyReason ?? blockedReason}
            onClick={() => void handleConfirm()}
            data-testid="event-unbind-confirm-btn"
          >
            {t('editor.sched.events.confirmUnbind')}
          </Button>
        </>
      }
    >
      <div className="diag-delete-body">
        {warning?.content ??
          (blockedReason ? <Banner tone="warning">{blockedReason}</Banner> : null)}
        <Card className="diag-delete-target">
          <Badge tone="neutral">{t(eventKindLabelKey(event.kind))}</Badge>
          <span className="mono diag-delete-target-name">
            {shortPathName(event.instance)}.{shortPathName(event.runnable)}
          </span>
          {event.task ? <Badge tone="teal">{shortPathName(event.task)}</Badge> : null}
        </Card>
        <p className="diag-delete-desc">{t('editor.sched.events.unbindPreservesHint')}</p>
        {diffOpen && preview && preview.files.length > 0 ? (
          <Section className="diag-diff-section">
            <GitDiffViewer
              files={preview.files}
              selectedPath={diffPath || preview.files[0].path}
              onSelectPath={setDiffPath}
            />
          </Section>
        ) : null}
      </div>
    </Dialog>
  );
}
