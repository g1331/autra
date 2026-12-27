import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  ChevronRight,
  Clock,
  GitFork,
  Link2,
  Link2Off,
  ListChecks,
  MapPin,
  Plus,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { InstanceEvent } from '../../ipc/types';
import { DisabledTooltip } from '../../shared/ui/Tooltip';
import { errorText } from '../../shared/ui/forms';
import {
  adjacentReorderPosition,
  eventCanConfigureInOs,
  eventCanCreateCompatibleTask,
  eventIsBindable,
  eventKindLabelKey,
  findStagedChange,
  formatPeriodSeconds,
  resolveCompatibleTasks,
  resolveEventBindingMode,
  shortPathName,
  stageFieldLexeme,
  type AssemblyViewModel,
  type ScheduledTaskRow,
  type SchedulingModel,
  type TaskScheduleGroup,
} from './model';
import {
  EventBindingDialog,
  EventUnbindDialog,
  type EventBindDialogMode,
} from './TaskEventDialogs';
import { DIRECTLY_INVOKED_BUCKET_ID, UNBOUND_BUCKET_ID, UNKNOWN_BUCKET_ID } from './SchedulingView';

type ActiveBindDialogState = {
  mode: EventBindDialogMode;
  selectedEventKey: string | null;
  fallbackEvent: InstanceEvent | null;
  pendingCreatedTaskPath: string | null;
};

type ActivePeriodDraft = {
  controlKey: string;
  fieldId: string;
  text: string;
  observedPeriodMs: number | null;
  observedStagedLexeme: string | null;
  pendingStagedMs: number | null;
  pendingStagedLexeme: string | null;
};

function parsePositivePeriodMs(raw: string, periodUnit: 's' | 'ms'): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Number(trimmed);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (periodUnit === 's') {
    const quantized = Number((ms / 1000).toFixed(3));
    if (!Number.isFinite(quantized) || quantized <= 0) return null;
    return ms;
  }
  const rounded = Math.round(ms);
  if (rounded <= 0) return null;
  return rounded;
}

function eventIdentityKey(ev: Pick<InstanceEvent, 'instance' | 'event'>): string {
  return `${ev.instance}::${ev.event}`;
}

function formatCompactPeriodMs(rawSeconds: string | null | undefined): string | null {
  if (!rawSeconds) return null;
  const parsed = Number.parseFloat(rawSeconds);
  if (!Number.isFinite(parsed) || parsed <= 0) return rawSeconds;
  const ms = parsed * 1000;
  const msStr = Number.isInteger(ms) ? String(ms) : Number(ms.toFixed(3)).toString();
  return `${msStr} ms`;
}

function deriveTaskMeta(
  group: TaskScheduleGroup,
  sched: SchedulingModel,
  priorityByTaskObjectId: Map<string, number>,
): {
  matchedSched: ScheduledTaskRow | null;
  periodMs: number | null;
  priority: number | null;
} {
  const matchedSched =
    sched.tasks.find(
      (st) =>
        st.name === group.shortName ||
        st.name.startsWith(`${group.shortName} `) ||
        (group.objectId !== null && st.objectId === group.objectId),
    ) ?? null;

  let periodMs: number | null = matchedSched?.periodMs ?? null;
  if (periodMs === null || periodMs <= 0) {
    const firstTiming = group.boundEvents.find(
      (ev) => ev.kind === 'TIMING-EVENT' && ev.periodSeconds,
    );
    if (firstTiming?.periodSeconds) {
      const parsed = Number.parseFloat(firstTiming.periodSeconds);
      if (Number.isFinite(parsed) && parsed > 0) {
        periodMs = Math.round(parsed * 1000);
      }
    }
  }

  const explicitPriority =
    group.objectId !== null ? priorityByTaskObjectId.get(group.objectId) : undefined;
  const priority = explicitPriority ?? matchedSched?.priority ?? null;

  return { matchedSched, periodMs, priority };
}

export function SchedulingTasksPanel({
  controller: c,
  sched,
  assembly,
  timelineMode,
  onChangeTimelineMode,
  mobileRailOpen,
  onCloseMobileRail,
  selectedBucket,
  onSelectBucket,
  instanceFilter,
  highlightedEventPath,
  highlightedEventInstance,
  focusRestoreNonce = 0,
  onFocusRestoreConsumed,
  onSelectEvent,
  onClearInstanceFilter,
  onInspectPort,
}: {
  controller: Workbench;
  sched: SchedulingModel;
  assembly: AssemblyViewModel;
  timelineMode: boolean;
  onChangeTimelineMode: (open: boolean) => void;
  mobileRailOpen: boolean;
  onCloseMobileRail: () => void;
  selectedBucket: string | null;
  onSelectBucket: (bucket: string) => void;
  instanceFilter: string | null;
  highlightedEventPath: string | null;
  highlightedEventInstance: string | null;
  focusRestoreNonce?: number;
  onFocusRestoreConsumed?: (consumedNonce: number) => void;
  onSelectEvent: (ev: Pick<InstanceEvent, 'instance' | 'event'> | null) => void;
  onClearInstanceFilter: () => void;
  onInspectPort: (
    instancePath: string,
    portPath: string | null,
    sourceEvent?: InstanceEvent,
  ) => void;
}) {
  const { t, text } = useLocale();
  const railRef = useRef<HTMLElement | null>(null);
  const seqListRef = useRef<HTMLDivElement | null>(null);
  const [searchText, setSearchText] = useState('');
  const [selectedEventKey, setSelectedEventKey] = useState<string | null>(null);
  const [bindDialog, setBindDialog] = useState<ActiveBindDialogState | null>(null);
  const [unbindTarget, setUnbindTarget] = useState<InstanceEvent | null>(null);
  const [reorderingKey, setReorderingKey] = useState<string | null>(null);
  const [activePeriodDraft, setActivePeriodDraft] = useState<ActivePeriodDraft | null>(null);

  const editBlocked = Boolean(c.actionReason('prepare-change')) && !c.busy;
  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const assemblyWriteBlocked =
    c.disabled || Boolean(c.busy) || hasDraftChanges || Boolean(assembly.readOnlyReason);
  const assemblyWriteBlockedReason = c.busy
    ? t('shell.busy', { operation: text(c.busy) })
    : c.disabled
      ? t('editor.sched.events.writeBlockedBackend')
      : hasDraftChanges
        ? t('editor.sched.events.writeBlockedDrafts')
        : assembly.readOnlyReason
          ? text(assembly.readOnlyReason)
          : null;
  const bindableEvents = useMemo(
    () => assembly.allEvents.filter((e) => eventIsBindable(e, assembly.tasks)),
    [assembly.allEvents, assembly.tasks],
  );
  const openBindDialog = (mode: EventBindDialogMode) => {
    const initial =
      mode.kind === 'move'
        ? mode.event
        : (mode.initialEvent ?? assembly.unboundEvents[0] ?? bindableEvents[0] ?? null);
    setBindDialog({
      mode,
      selectedEventKey: initial ? eventIdentityKey(initial) : null,
      fallbackEvent: initial,
      pendingCreatedTaskPath: null,
    });
  };
  const bindActionDisabled =
    assemblyWriteBlocked ||
    (assembly.tasks.length === 0 &&
      !bindableEvents.some((e) => eventCanCreateCompatibleTask(e) || eventCanConfigureInOs(e))) ||
    bindableEvents.length === 0;
  const bindActionDisabledReason =
    assemblyWriteBlockedReason ??
    (bindableEvents.length === 0
      ? t('editor.sched.events.noEventsDisabled')
      : assembly.tasks.length === 0 &&
          !bindableEvents.some((e) => eventCanCreateCompatibleTask(e) || eventCanConfigureInOs(e))
        ? t('editor.sched.events.noTasksDisabled')
        : null);

  // Extract explicit OsTaskPriority fields from projection so each task shows accurate priority.
  const priorityByTaskObjectId = useMemo(() => {
    const map = new Map<string, number>();
    if (!c.projection) return map;
    for (const field of c.projection.fields) {
      if (
        field.definitionId !== 'OsTaskPriority' &&
        !field.definitionId.endsWith('/OsTaskPriority')
      )
        continue;
      const lex = field.current.state === 'explicit' ? field.current.value.lexeme : null;
      if (lex) {
        const parsed = Number.parseInt(lex, 10);
        if (Number.isFinite(parsed)) map.set(field.objectId, parsed);
      }
    }
    return map;
  }, [c.projection]);

  const query = searchText.trim().toLowerCase();
  const isFiltered = Boolean(query || instanceFilter);

  const matchesEventFilter = (ev: InstanceEvent) => {
    if (instanceFilter && ev.instance !== instanceFilter) return false;
    if (!query) return true;
    const hay = [
      ev.instance,
      ev.runnable,
      ev.event,
      ev.kind,
      ev.task ?? '',
      ev.osEvent ?? '',
      ev.sourcePort ?? '',
      ev.member ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(query);
  };

  const filteredUnbound = useMemo(
    () => assembly.unboundEvents.filter(matchesEventFilter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assembly.unboundEvents, query, instanceFilter],
  );

  const filteredDirectlyInvoked = useMemo(
    () => assembly.directlyInvokedEvents.filter(matchesEventFilter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assembly.directlyInvokedEvents, query, instanceFilter],
  );

  const filteredUnknown = useMemo(
    () => assembly.unknownEvents.filter(matchesEventFilter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assembly.unknownEvents, query, instanceFilter],
  );

  const taskMetaList = useMemo(
    () =>
      assembly.tasks.map((group) => ({
        group,
        ...deriveTaskMeta(group, sched, priorityByTaskObjectId),
      })),
    [assembly.tasks, sched, priorityByTaskObjectId],
  );

  const visibleRailTasks = useMemo(() => {
    return taskMetaList.filter(({ group }) => {
      const matchingEvents = group.boundEvents.filter(matchesEventFilter);
      if (instanceFilter) return matchingEvents.length > 0;
      if (!query) return true;
      return (
        group.shortName.toLowerCase().includes(query) ||
        group.task.path.toLowerCase().includes(query) ||
        matchingEvents.length > 0
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskMetaList, query, instanceFilter]);

  const showUnboundInRail =
    !query ||
    t('editor.sched.master.unboundLabel').toLowerCase().includes(query) ||
    filteredUnbound.length > 0;
  const showDirectlyInvokedInRail =
    assembly.directlyInvokedEvents.length > 0 &&
    (!query ||
      t('editor.sched.master.directlyInvokedLabel').toLowerCase().includes(query) ||
      filteredDirectlyInvoked.length > 0);
  const showUnknownInRail =
    assembly.unknownEvents.length > 0 &&
    (!query ||
      t('editor.sched.master.unknownLabel').toLowerCase().includes(query) ||
      filteredUnknown.length > 0);

  // Resolve active bucket cleanly
  const defaultTaskPath = useMemo(() => {
    if (highlightedEventPath) {
      const hit =
        (highlightedEventInstance
          ? assembly.allEvents.find(
              (ev) => ev.event === highlightedEventPath && ev.instance === highlightedEventInstance,
            )
          : null) ?? assembly.allEvents.find((ev) => ev.event === highlightedEventPath);
      if (hit) {
        if (hit.state === 'bound' && hit.task) return hit.task;
        const mode = resolveEventBindingMode(hit);
        if (mode === 'directlyInvoked') return DIRECTLY_INVOKED_BUCKET_ID;
        if (mode === 'mustBind' && hit.state === 'unbound') return UNBOUND_BUCKET_ID;
        return UNKNOWN_BUCKET_ID;
      }
    }
    if (instanceFilter) {
      const taskWithInst = assembly.tasks.find((g) =>
        g.boundEvents.some((ev) => ev.instance === instanceFilter),
      );
      if (taskWithInst) return taskWithInst.task.path;
      if (filteredUnbound.length > 0) return UNBOUND_BUCKET_ID;
      if (filteredDirectlyInvoked.length > 0) return DIRECTLY_INVOKED_BUCKET_ID;
      if (filteredUnknown.length > 0) return UNKNOWN_BUCKET_ID;
    }
    if (assembly.tasks.length === 0) return UNBOUND_BUCKET_ID;
    // Pick the primary task with the most bound events (ties keep deterministic sorted order).
    let best = assembly.tasks[0];
    for (const candidate of assembly.tasks) {
      if (candidate.boundEvents.length > best.boundEvents.length) {
        best = candidate;
      }
    }
    return best.task.path;
  }, [
    assembly.tasks,
    assembly.allEvents,
    highlightedEventPath,
    highlightedEventInstance,
    instanceFilter,
    filteredUnbound.length,
    filteredDirectlyInvoked.length,
    filteredUnknown.length,
  ]);

  const activeBucket = useMemo(() => {
    if (
      selectedBucket === UNBOUND_BUCKET_ID ||
      selectedBucket === DIRECTLY_INVOKED_BUCKET_ID ||
      selectedBucket === UNKNOWN_BUCKET_ID
    ) {
      return selectedBucket;
    }
    if (selectedBucket && assembly.tasks.some((g) => g.task.path === selectedBucket)) {
      return selectedBucket;
    }
    return defaultTaskPath;
  }, [selectedBucket, assembly.tasks, defaultTaskPath]);

  const activeTaskEntry = useMemo(
    () => taskMetaList.find((entry) => entry.group.task.path === activeBucket) ?? null,
    [taskMetaList, activeBucket],
  );
  const activeTaskGroup = activeTaskEntry?.group ?? null;

  const displayedEvents: InstanceEvent[] = useMemo(() => {
    if (activeBucket === UNBOUND_BUCKET_ID) return filteredUnbound;
    if (activeBucket === DIRECTLY_INVOKED_BUCKET_ID) return filteredDirectlyInvoked;
    if (activeBucket === UNKNOWN_BUCKET_ID) return filteredUnknown;
    if (!activeTaskGroup) return [];
    return activeTaskGroup.boundEvents.filter(matchesEventFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeBucket,
    activeTaskGroup,
    filteredUnbound,
    filteredDirectlyInvoked,
    filteredUnknown,
    query,
    instanceFilter,
  ]);

  // Resolve currently selected event inside the active list
  const selectedEvent: InstanceEvent | null = useMemo(() => {
    if (displayedEvents.length === 0) return null;
    if (highlightedEventPath) {
      if (highlightedEventInstance) {
        const byExact = displayedEvents.find(
          (ev) => ev.event === highlightedEventPath && ev.instance === highlightedEventInstance,
        );
        if (byExact) return byExact;
      } else {
        const byHighlight = displayedEvents.find((ev) => ev.event === highlightedEventPath);
        if (byHighlight) return byHighlight;
      }
    }
    if (selectedEventKey) {
      const byKey = displayedEvents.find((ev) => eventIdentityKey(ev) === selectedEventKey);
      if (byKey) return byKey;
    }
    return displayedEvents[0];
  }, [displayedEvents, highlightedEventPath, highlightedEventInstance, selectedEventKey]);

  const selectedFullIndex =
    activeTaskGroup && selectedEvent ? activeTaskGroup.boundEvents.indexOf(selectedEvent) : -1;
  const selectedRowKey = selectedEvent ? eventIdentityKey(selectedEvent) : null;
  const selectedBusy = selectedRowKey !== null && reorderingKey === selectedRowKey;

  // Restore keyboard focus to the exact selected Runnable row when returning from Port Assembly or history.
  const lastRestoredNonceRef = useRef(0);
  useEffect(() => {
    if (focusRestoreNonce <= 0 || focusRestoreNonce === lastRestoredNonceRef.current) return;
    // Consume unconditionally on the first effect run so an empty bucket, active search filter,
    // timeline mode, or missing instance never leaves a stale focus trigger armed.
    lastRestoredNonceRef.current = focusRestoreNonce;
    onFocusRestoreConsumed?.(focusRestoreNonce);
    if (!assembly.available || timelineMode || !selectedEvent || !highlightedEventPath) return;
    const matchesTarget =
      selectedEvent.event === highlightedEventPath &&
      (!highlightedEventInstance || selectedEvent.instance === highlightedEventInstance);
    if (!matchesTarget) return;
    const container = seqListRef.current;
    if (!container) return;
    const targetRowKey = eventIdentityKey(selectedEvent);
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-event-row]'));
    const target = rows.find((row) => row.dataset.eventRow === targetRowKey);
    if (target) {
      target.focus({ preventScroll: false });
    }
  }, [
    focusRestoreNonce,
    onFocusRestoreConsumed,
    assembly.available,
    timelineMode,
    selectedEvent,
    highlightedEventPath,
    highlightedEventInstance,
  ]);

  const stagedFieldLexeme = (fieldId: string): string | null => {
    const staged = findStagedChange(c.changes, fieldId);
    if (staged?.op === 'set-value' && staged.value.state === 'explicit') {
      return staged.value.value.lexeme;
    }
    return null;
  };

  const fallbackPeriodControlKey = (taskId: string, fieldId: string) =>
    `fallback:${taskId}:${fieldId}`;
  const detailPeriodControlKey = (taskPath: string, fieldId: string) =>
    `detail:${taskPath}:${fieldId}`;

  const periodContextKey = `${assembly.available ? 'detail' : 'fallback'}:${activeBucket}`;
  const [trackedPeriodContext, setTrackedPeriodContext] = useState<string>(periodContextKey);

  // Reconcile transient period draft against context switches and external authoritative updates
  // (e.g. external discard, undo/redo, or projection refresh) so non-editing or reverted inputs
  // never display stale text or bleed across rows sharing a fallback fieldId.
  let effectiveActiveDraft = activePeriodDraft;
  if (periodContextKey !== trackedPeriodContext) {
    setTrackedPeriodContext(periodContextKey);
    if (activePeriodDraft !== null) {
      setActivePeriodDraft(null);
      effectiveActiveDraft = null;
    }
  } else if (activePeriodDraft !== null) {
    let authoritativePeriodMs: number | null | undefined;
    if (!assembly.available) {
      const matched = sched.tasks.find(
        (task) =>
          task.periodField &&
          fallbackPeriodControlKey(task.id, task.periodField.fieldId) ===
            activePeriodDraft.controlKey,
      );
      authoritativePeriodMs = matched ? matched.periodMs : undefined;
    } else if (
      activeTaskGroup &&
      activeTaskEntry?.matchedSched?.periodField &&
      detailPeriodControlKey(
        activeTaskGroup.task.path,
        activeTaskEntry.matchedSched.periodField.fieldId,
      ) === activePeriodDraft.controlKey
    ) {
      authoritativePeriodMs = activeTaskEntry.matchedSched.periodMs;
    }

    if (authoritativePeriodMs === undefined) {
      setActivePeriodDraft(null);
      effectiveActiveDraft = null;
    } else {
      const currentStagedLexeme = stagedFieldLexeme(activePeriodDraft.fieldId);
      const authoritativeChanged =
        authoritativePeriodMs !== activePeriodDraft.observedPeriodMs ||
        currentStagedLexeme !== activePeriodDraft.observedStagedLexeme;
      if (authoritativeChanged) {
        const matchesOwnStagedWrite =
          (activePeriodDraft.pendingStagedLexeme !== null &&
            currentStagedLexeme === activePeriodDraft.pendingStagedLexeme) ||
          (activePeriodDraft.pendingStagedMs !== null &&
            authoritativePeriodMs === activePeriodDraft.pendingStagedMs);
        if (matchesOwnStagedWrite) {
          const synced: ActivePeriodDraft = {
            ...activePeriodDraft,
            observedPeriodMs: authoritativePeriodMs,
            observedStagedLexeme: currentStagedLexeme,
            pendingStagedMs: null,
            pendingStagedLexeme: null,
          };
          setActivePeriodDraft(synced);
          effectiveActiveDraft = synced;
        } else {
          setActivePeriodDraft(null);
          effectiveActiveDraft = null;
        }
      }
    }
  }

  const displayPeriodValue = (controlKey: string, periodMs: number | null): string => {
    if (effectiveActiveDraft && effectiveActiveDraft.controlKey === controlKey) {
      return effectiveActiveDraft.text;
    }
    return periodMs !== null ? String(periodMs) : '';
  };

  const handlePeriodFocus = (controlKey: string, fieldId: string) => {
    c.setActiveFieldId(fieldId);
    setActivePeriodDraft((prev) => (prev && prev.controlKey !== controlKey ? null : prev));
  };

  const handlePeriodChange = (
    controlKey: string,
    periodField: NonNullable<ScheduledTaskRow['periodField']>,
    periodMs: number | null,
    periodUnit: ScheduledTaskRow['periodUnit'],
    nextRaw: string,
  ) => {
    if (c.busy) return;
    const ms = parsePositivePeriodMs(nextRaw, periodUnit);
    const lexeme =
      ms !== null ? (periodUnit === 's' ? (ms / 1000).toFixed(3) : String(Math.round(ms))) : null;
    const expectedMs =
      ms !== null
        ? periodUnit === 's'
          ? Math.round(Number(lexeme) * 1000)
          : Math.round(ms)
        : null;
    setActivePeriodDraft({
      controlKey,
      fieldId: periodField.fieldId,
      text: nextRaw,
      observedPeriodMs: periodMs,
      observedStagedLexeme: stagedFieldLexeme(periodField.fieldId),
      pendingStagedMs: expectedMs,
      pendingStagedLexeme: lexeme,
    });
    if (lexeme === null) return;
    stageFieldLexeme(c, periodField, lexeme);
  };

  const handlePeriodBlur = (controlKey: string) => {
    setActivePeriodDraft((prev) => (prev?.controlKey === controlKey ? null : prev));
  };

  const handlePeriodKeyDown =
    (controlKey: string, fieldId: string, periodUnit: ScheduledTaskRow['periodUnit']) =>
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Escape') {
        const hasDraft = effectiveActiveDraft?.controlKey === controlKey;
        const staged = findStagedChange(c.changes, fieldId);
        if (!hasDraft && !staged) return;
        event.preventDefault();
        event.stopPropagation();
        setActivePeriodDraft((prev) => (prev?.controlKey === controlKey ? null : prev));
        if (staged) c.discardChanges(fieldId);
        return;
      }
      if (event.key === 'Enter') {
        if (
          effectiveActiveDraft?.controlKey === controlKey &&
          parsePositivePeriodMs(effectiveActiveDraft.text, periodUnit) === null
        ) {
          return;
        }
        const staged = findStagedChange(c.changes, fieldId);
        if (!staged) return;
        event.preventDefault();
        setActivePeriodDraft((prev) => (prev?.controlKey === controlKey ? null : prev));
        void c.applyField(fieldId);
      }
    };

  const handleRailKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const container = railRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-rail-item="true"]'));
    const idx = items.indexOf(event.currentTarget);
    if (idx < 0) return;
    const nextIdx = event.key === 'ArrowDown' ? idx + 1 : idx - 1;
    if (nextIdx >= 0 && nextIdx < items.length) {
      event.preventDefault();
      items[nextIdx].focus();
    }
  };

  const handleSeqRowKeyDown = (event: KeyboardEvent<HTMLButtonElement>, rowIndex: number) => {
    const container = seqListRef.current;
    if (!container) return;
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-event-row]'));
    let nextIdx = -1;
    if (event.key === 'ArrowDown') nextIdx = Math.min(rows.length - 1, rowIndex + 1);
    else if (event.key === 'ArrowUp') nextIdx = Math.max(0, rowIndex - 1);
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = rows.length - 1;
    if (nextIdx >= 0 && nextIdx !== rowIndex && rows[nextIdx]) {
      event.preventDefault();
      const targetEv = displayedEvents[nextIdx];
      if (targetEv) {
        setSelectedEventKey(eventIdentityKey(targetEv));
        onSelectEvent({ instance: targetEv.instance, event: targetEv.event });
      }
      rows[nextIdx].focus();
    }
  };

  const handleAdjacentReorder = async (
    group: TaskScheduleGroup,
    event: InstanceEvent,
    index: number,
    delta: -1 | 1,
  ) => {
    if (isFiltered || assemblyWriteBlocked || !event.task) return;
    const nextPos = adjacentReorderPosition(group.boundEvents, index, delta);
    if (nextPos === null) return;
    const rowKey = eventIdentityKey(event);
    setReorderingKey(rowKey);
    try {
      await c.applyAssemblyChange(
        {
          bind: {
            instance: event.instance,
            event: event.event,
            task: event.task,
            osEvent: event.osEvent,
            position: nextPos,
            timingSource: event.kind === 'TIMING-EVENT' ? event.timingSource : null,
          },
        },
        {
          revision: null,
          label: `${shortPathName(event.instance)}.${shortPathName(event.runnable)} → #${nextPos}`,
        },
      );
    } catch (error) {
      c.setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setReorderingKey(null);
    }
  };

  const renderTriggerBadge = (ev: InstanceEvent) => {
    if (ev.kind === 'TIMING-EVENT') {
      const compactPeriod = formatCompactPeriodMs(ev.periodSeconds) ?? '—';
      return (
        <span
          className="sched-trigger-chip is-timing"
          title={`${t('editor.sched.events.kindTiming')} · ${formatPeriodSeconds(ev.periodSeconds) ?? '—'}${ev.timingSource ? ` · ${ev.timingSource}` : ''}`}
        >
          <Clock size={12} aria-hidden="true" />
          <span className="mono">{compactPeriod}</span>
        </span>
      );
    }
    const label =
      shortPathName(ev.sourcePort) || shortPathName(ev.member) || t(eventKindLabelKey(ev.kind));
    return (
      <span
        className="sched-trigger-chip is-event"
        title={`${t(eventKindLabelKey(ev.kind))} · ${ev.sourcePort ?? ev.event}`}
      >
        <Zap size={12} aria-hidden="true" />
        <span className="mono cell-ellipsis">{label}</span>
      </span>
    );
  };

  const renderTriggerDetailText = (ev: InstanceEvent) => {
    const inst = shortPathName(ev.instance);
    if (ev.kind === 'TIMING-EVENT') {
      const src = shortPathName(ev.timingSource);
      const period = formatPeriodSeconds(ev.periodSeconds);
      const right = [src, period].filter(Boolean).join(' · ') || shortPathName(ev.event);
      return `${inst} / ${right}`;
    }
    const port = shortPathName(ev.sourcePort);
    const member = shortPathName(ev.member);
    const right = [port, member].filter(Boolean).join(' · ') || shortPathName(ev.event);
    return `${inst} / ${right}`;
  };

  // Timeline view (on-demand replacement for right detail pane)
  const timelineWindowMs = useMemo(() => {
    const periods = assembly.available
      ? taskMetaList.map((item) => item.periodMs ?? 0)
      : sched.tasks.map((task) => task.periodMs ?? 0);
    const maxPeriod = periods.reduce((acc, p) => Math.max(acc, p), 0);
    if (maxPeriod >= 100) return Math.min(200, Math.ceil(maxPeriod / 50) * 50);
    if (maxPeriod > 0) return Math.max(sched.windowMs, 100);
    return Math.max(sched.windowMs, 100);
  }, [assembly.available, taskMetaList, sched.tasks, sched.windowMs]);

  const renderTimelineView = () => {
    const rows = assembly.available
      ? taskMetaList.map(({ group, periodMs, priority }) => ({
          id: group.task.path,
          name: group.shortName,
          periodMs: periodMs && periodMs > 0 ? periodMs : null,
          priority,
          isApp: true,
          onSelect: () => {
            onSelectBucket(group.task.path);
            onChangeTimelineMode(false);
          },
        }))
      : sched.tasks.map((task) => ({
          id: task.id,
          name: task.name,
          periodMs: task.periodMs && task.periodMs > 0 ? task.periodMs : null,
          priority: task.priority,
          isApp: task.isApplicationPeriodic,
          onSelect: () => onChangeTimelineMode(false),
        }));

    return (
      <section className="sched-timeline-panel" data-testid="sched-timeline-view">
        <div className="sched-detail-bar">
          <div className="sched-detail-bar-copy">
            <h2 className="sched-detail-title">{t('editor.sched.timeline.title')}</h2>
            <p
              className="sched-detail-subtitle"
              data-copy-role="standing"
              data-copy-key="editor.sched.timeline.subtitle"
            >
              {t('editor.sched.timeline.subtitle', { windowMs: timelineWindowMs })}
            </p>
          </div>
          <span className="mono secondary sched-tick-meta">
            {t('editor.sched.tickSummary', { tickMs: sched.tickMs })}
          </span>
        </div>

        <div className="sched-table-card">
          <div className="sched-tl-row is-head">
            <span>{t('editor.sched.timeline.colTask')}</span>
            <div className="sched-tl-scale mono">
              <span>0</span>
              <span>{Math.round(timelineWindowMs / 2)}</span>
              <span>{timelineWindowMs} ms</span>
            </div>
            <span className="sched-tl-period-head">{t('editor.sched.timeline.colPeriod')}</span>
          </div>
          {rows.length > 0 ? (
            rows.map((row) => {
              const ticks: number[] = [];
              if (row.periodMs) {
                const step = Math.max(row.periodMs, 1);
                for (let ms = 0; ms < timelineWindowMs; ms += step) {
                  ticks.push((ms / timelineWindowMs) * 100);
                  if (ticks.length >= 48) break;
                }
              }
              return (
                <button
                  key={row.id}
                  type="button"
                  className="sched-tl-row is-interactive"
                  data-testid={`sched-tl-row-${row.name}`}
                  onClick={row.onSelect}
                >
                  <span className="sched-tl-task-cell">
                    <strong className="mono cell-ellipsis" title={row.name}>
                      {row.name}
                    </strong>
                    {row.priority !== null ? (
                      <small className="mono">
                        {t('editor.sched.master.priorityShort', { priority: row.priority })}
                      </small>
                    ) : null}
                  </span>
                  <div
                    className="sched-tl-track"
                    title={
                      row.periodMs
                        ? t('editor.sched.periodicTrackTitle', { periodMs: row.periodMs })
                        : t('editor.sched.eventTrackTitle')
                    }
                  >
                    {row.periodMs ? (
                      ticks.map((left, idx) => (
                        <i
                          key={idx}
                          className={`sched-tl-tick${row.isApp ? ' is-app' : ''}`}
                          style={{ left: `${left}%` }}
                        />
                      ))
                    ) : (
                      <span className="sched-tl-event-note">
                        {t('editor.sched.timeline.eventActivated')}
                      </span>
                    )}
                  </div>
                  <code className="sched-tl-period-val">
                    {row.periodMs ? `${row.periodMs} ms` : '—'}
                  </code>
                </button>
              );
            })
          ) : (
            <div className="sched-empty-state">{t('editor.sched.noTasks')}</div>
          )}
        </div>
      </section>
    );
  };

  const dialogs = (
    <>
      {bindDialog ? (
        <EventBindingDialog
          mode={bindDialog.mode}
          controller={c}
          model={assembly}
          osModuleObjectId={sched.osObjectId}
          initialSelectedEventKey={bindDialog.selectedEventKey}
          fallbackEvent={bindDialog.fallbackEvent}
          pendingCreatedTaskPath={bindDialog.pendingCreatedTaskPath}
          onSelectedEventChange={(nextKey, nextEv) =>
            setBindDialog((prev) =>
              prev
                ? {
                    ...prev,
                    selectedEventKey: nextKey,
                    fallbackEvent: nextEv ?? prev.fallbackEvent,
                    pendingCreatedTaskPath: null,
                  }
                : null,
            )
          }
          onTaskCreated={(createdPath) =>
            setBindDialog((prev) =>
              prev ? { ...prev, pendingCreatedTaskPath: createdPath } : null,
            )
          }
          onClearPendingCreatedTask={() =>
            setBindDialog((prev) => (prev ? { ...prev, pendingCreatedTaskPath: null } : null))
          }
          onClose={() => setBindDialog(null)}
          onApplied={(taskPath, appliedEvent) => {
            setBindDialog(null);
            onSelectBucket(taskPath);
            setSelectedEventKey(eventIdentityKey(appliedEvent));
            onSelectEvent({ instance: appliedEvent.instance, event: appliedEvent.event });
          }}
        />
      ) : null}

      {unbindTarget ? (
        <EventUnbindDialog
          event={unbindTarget}
          controller={c}
          onClose={() => setUnbindTarget(null)}
          onApplied={() => setUnbindTarget(null)}
        />
      ) : null}
    </>
  );

  // Fallback when assemblyProjection is not loaded (e.g., pure ECUC / integration inspection view)
  if (!assembly.available) {
    return (
      <>
        <div className="sched-fallback-shell" data-testid="sched-tasks-panel">
          <div className="sched-md-inner">
            {timelineMode ? (
              renderTimelineView()
            ) : (
              <>
                <div className="sched-detail-bar">
                  <div className="sched-detail-bar-copy">
                    <h2 className="sched-detail-title">{t('editor.sched.tasksHeading')}</h2>
                  </div>
                </div>
                <div className="eng-table-wrap sched-table-gap">
                  <table className="eng-table">
                    <thead>
                      <tr>
                        <th scope="col" className="col-sched-task">
                          {t('editor.sched.taskName')}
                        </th>
                        <th scope="col" className="col-sched-period">
                          {t('editor.sched.periodMs')}
                        </th>
                        <th scope="col" className="col-sched-prio">
                          {t('editor.sched.priorityReadonly')}
                        </th>
                        <th scope="col" className="col-sched-type">
                          {t('editor.sched.scheduleType')}
                        </th>
                        <th scope="col">{t('editor.sched.runnables')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sched.tasks.length ? (
                        sched.tasks.map((task) => {
                          const canEditPeriod = Boolean(
                            task.isApplicationPeriodic &&
                            task.periodField?.writable &&
                            !editBlocked,
                          );
                          return (
                            <Fragment key={task.id}>
                              <tr
                                data-task-row={task.id}
                                className={task.staged ? 'row-modified' : undefined}
                              >
                                <td className="mono cell-strong" title={task.name}>
                                  <span className="cell-ellipsis">{task.name}</span>
                                </td>
                                <td onClick={(event) => event.stopPropagation()}>
                                  {canEditPeriod && task.periodField ? (
                                    (() => {
                                      const periodControlKey = fallbackPeriodControlKey(
                                        task.id,
                                        task.periodField.fieldId,
                                      );
                                      return (
                                        <input
                                          type="number"
                                          min={1}
                                          max={60000}
                                          className="cell-input cell-num"
                                          aria-label={`${task.name} ${t('editor.sched.periodMs')}`}
                                          data-field-id={task.periodField.fieldId}
                                          value={displayPeriodValue(
                                            periodControlKey,
                                            task.periodMs,
                                          )}
                                          readOnly={Boolean(c.busy)}
                                          onFocus={() =>
                                            handlePeriodFocus(
                                              periodControlKey,
                                              task.periodField!.fieldId,
                                            )
                                          }
                                          onBlur={() => handlePeriodBlur(periodControlKey)}
                                          onKeyDown={handlePeriodKeyDown(
                                            periodControlKey,
                                            task.periodField.fieldId,
                                            task.periodUnit,
                                          )}
                                          onChange={(event) =>
                                            handlePeriodChange(
                                              periodControlKey,
                                              task.periodField!,
                                              task.periodMs,
                                              task.periodUnit,
                                              event.target.value,
                                            )
                                          }
                                        />
                                      );
                                    })()
                                  ) : (
                                    <span
                                      className="mono secondary"
                                      title={t('editor.sched.fixedPeriodHint')}
                                    >
                                      {task.periodMs
                                        ? t('editor.sched.fixedPeriodMs', {
                                            periodMs: task.periodMs,
                                          })
                                        : t('editor.sched.eventDriven')}
                                    </span>
                                  )}
                                </td>
                                <td
                                  className="mono secondary"
                                  title={t('editor.sched.priorityReadonlyHint')}
                                >
                                  {task.priority ?? '—'}
                                </td>
                                <td className="cell-nowrap">
                                  <span className="role-tag role-teal">{task.scheduleType}</span>
                                </td>
                                <td className="mono secondary" title={task.runnables.join(', ')}>
                                  {task.runnables.length ? task.runnables.join(', ') : '—'}
                                </td>
                              </tr>
                            </Fragment>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={5} className="empty-table-cell">
                            {t('editor.sched.noTasks')}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <div className="scope-notice sched-boundary-footer" data-testid="sched-boundary-notice">
              <span className="role-tag role-teal">{t('editor.sched.boundaryTag')}</span>
              <span data-copy-role="standing" data-copy-key="editor.sched.boundaryText">
                {t('editor.sched.boundaryText')}
              </span>
            </div>
          </div>
        </div>
        {dialogs}
      </>
    );
  }

  // Reorder button availability for currently selected bound event
  const isTaskView = activeTaskGroup !== null;
  const isUnboundView = activeBucket === UNBOUND_BUCKET_ID;
  const isDirectlyInvokedView = activeBucket === DIRECTLY_INVOKED_BUCKET_ID;
  const isUnknownView = activeBucket === UNKNOWN_BUCKET_ID;
  const selectedEventCompatibleTasks = resolveCompatibleTasks(selectedEvent, assembly.tasks);
  const selectedEventCanBindOrCreate = Boolean(
    selectedEvent &&
    (selectedEventCompatibleTasks.length > 0 || eventCanCreateCompatibleTask(selectedEvent)),
  );
  const selectedEventCanOpenBindDialog = Boolean(
    selectedEvent && (selectedEventCanBindOrCreate || eventCanConfigureInOs(selectedEvent)),
  );

  const isFirstSelected = selectedFullIndex <= 0;
  const isLastSelected =
    !activeTaskGroup ||
    selectedFullIndex < 0 ||
    selectedFullIndex >= activeTaskGroup.boundEvents.length - 1;

  const moveUpDisabled =
    !selectedEvent ||
    !activeTaskGroup ||
    isFirstSelected ||
    isFiltered ||
    assemblyWriteBlocked ||
    selectedBusy;
  const moveUpReason = selectedBusy
    ? t('editor.sched.events.reorderingBusy')
    : (assemblyWriteBlockedReason ??
      (isFiltered
        ? t('editor.sched.events.filteredOrderDisabled')
        : isFirstSelected
          ? t('editor.sched.events.moveUpFirstDisabled')
          : null));

  const moveDownDisabled =
    !selectedEvent ||
    !activeTaskGroup ||
    isLastSelected ||
    isFiltered ||
    assemblyWriteBlocked ||
    selectedBusy;
  const moveDownReason = selectedBusy
    ? t('editor.sched.events.reorderingBusy')
    : (assemblyWriteBlockedReason ??
      (isFiltered
        ? t('editor.sched.events.filteredOrderDisabled')
        : isLastSelected
          ? t('editor.sched.events.moveDownLastDisabled')
          : null));

  const moveToDisabled = !selectedEvent || assemblyWriteBlocked;
  const canEditTaskPeriod = Boolean(
    activeTaskEntry?.matchedSched?.isApplicationPeriodic &&
    activeTaskEntry.matchedSched.periodField?.writable &&
    !editBlocked,
  );

  const detailTitle = activeTaskGroup
    ? activeTaskGroup.shortName
    : isUnboundView
      ? t('editor.sched.master.unboundLabel')
      : isDirectlyInvokedView
        ? t('editor.sched.master.directlyInvokedLabel')
        : t('editor.sched.master.unknownLabel');

  const detailSubtitle = activeTaskGroup
    ? [
        activeTaskEntry?.periodMs
          ? t('editor.sched.master.periodShort', { periodMs: activeTaskEntry.periodMs })
          : t('editor.sched.eventDriven'),
        activeTaskEntry?.priority !== null && activeTaskEntry?.priority !== undefined
          ? t('editor.sched.master.priorityShort', { priority: activeTaskEntry.priority })
          : null,
        activeTaskGroup.task.extended
          ? t('editor.sched.events.taskExtended')
          : t('editor.sched.events.taskBasic'),
        t('editor.sched.master.eventCountShort', { count: activeTaskGroup.boundEvents.length }),
      ]
        .filter(Boolean)
        .join('  /  ')
    : isUnboundView
      ? t('editor.sched.master.unboundDesc')
      : isDirectlyInvokedView
        ? t('editor.sched.master.directlyInvokedDesc')
        : t('editor.sched.master.unknownDesc');

  const railHasAnyItem =
    visibleRailTasks.length > 0 ||
    showUnboundInRail ||
    showUnknownInRail ||
    showDirectlyInvokedInRail;

  return (
    <div className="sched-md-shell" data-testid="sched-tasks-panel">
      {/* Left Master Rail: Search + OS Tasks vs Pending (Unbound / Mapping Unknown) */}
      <aside
        ref={railRef}
        className={`sched-md-aside${mobileRailOpen ? ' is-open' : ''}`}
        aria-label={t('editor.sched.master.osTasksSection')}
        data-testid="sched-master-rail"
      >
        <div className="sched-rail-search">
          <Search size={13} className="sched-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="sched-search-input"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={t('editor.sched.master.searchPlaceholder')}
            aria-label={t('editor.sched.events.searchPlaceholder')}
            data-testid="sched-events-search"
          />
        </div>

        <div className="sched-rail-scroll" data-testid="sched-assembly-task-list">
          {visibleRailTasks.length > 0 ? (
            <>
              <div className="sched-rail-section">{t('editor.sched.master.osTasksSection')}</div>
              {visibleRailTasks.map(({ group, periodMs, priority }) => {
                const isActive = !timelineMode && activeBucket === group.task.path;
                const matchingCount = isFiltered
                  ? group.boundEvents.filter(matchesEventFilter).length
                  : group.boundEvents.length;
                const subDesc = [
                  periodMs ? `${periodMs} ms` : t('editor.sched.eventDriven'),
                  priority !== null
                    ? t('editor.sched.master.priorityShort', { priority })
                    : group.task.extended
                      ? t('editor.sched.events.taskExtended')
                      : t('editor.sched.events.taskBasic'),
                ].join(' · ');
                return (
                  <button
                    key={group.task.path}
                    type="button"
                    data-rail-item="true"
                    data-task-group={group.task.path}
                    data-testid={`task-rail-${group.shortName}`}
                    aria-current={isActive ? 'true' : undefined}
                    className={`sched-rail-item${isActive ? ' is-active' : ''}`}
                    onKeyDown={handleRailKeyDown}
                    onClick={() => {
                      setSelectedEventKey(null);
                      onSelectEvent(null);
                      onSelectBucket(group.task.path);
                    }}
                  >
                    <span className={`sched-rail-icon${periodMs ? '' : ' is-event'}`}>
                      {periodMs ? (
                        <Clock size={14} aria-hidden="true" />
                      ) : (
                        <Zap size={14} aria-hidden="true" />
                      )}
                    </span>
                    <span className="sched-rail-copy">
                      <strong className="mono cell-ellipsis" title={group.task.path}>
                        {group.shortName}
                      </strong>
                      <small className="cell-ellipsis">{subDesc}</small>
                    </span>
                    <span className="sched-rail-badge mono">{matchingCount}</span>
                  </button>
                );
              })}
            </>
          ) : null}

          {showUnboundInRail || showUnknownInRail ? (
            <>
              <div className="sched-rail-section">{t('editor.sched.master.pendingSection')}</div>
              {showUnboundInRail ? (
                <button
                  type="button"
                  data-rail-item="true"
                  data-testid="task-rail-unbound"
                  aria-current={!timelineMode && isUnboundView ? 'true' : undefined}
                  className={`sched-rail-item${!timelineMode && isUnboundView ? ' is-active' : ''}`}
                  onKeyDown={handleRailKeyDown}
                  onClick={() => {
                    setSelectedEventKey(null);
                    onSelectEvent(null);
                    onSelectBucket(UNBOUND_BUCKET_ID);
                  }}
                >
                  <span className="sched-rail-icon is-warn">
                    <ListChecks size={14} aria-hidden="true" />
                  </span>
                  <span className="sched-rail-copy">
                    <strong className="cell-ellipsis">
                      {t('editor.sched.master.unboundLabel')}
                    </strong>
                  </span>
                  <span className="sched-rail-badge mono">{filteredUnbound.length}</span>
                </button>
              ) : null}

              {showUnknownInRail ? (
                <button
                  type="button"
                  data-rail-item="true"
                  data-testid="task-rail-unknown"
                  aria-current={!timelineMode && isUnknownView ? 'true' : undefined}
                  className={`sched-rail-item${!timelineMode && isUnknownView ? ' is-active' : ''}`}
                  onKeyDown={handleRailKeyDown}
                  onClick={() => {
                    setSelectedEventKey(null);
                    onSelectEvent(null);
                    onSelectBucket(UNKNOWN_BUCKET_ID);
                  }}
                >
                  <span className="sched-rail-icon is-warn">
                    <AlertTriangle size={14} aria-hidden="true" />
                  </span>
                  <span className="sched-rail-copy">
                    <strong className="cell-ellipsis">
                      {t('editor.sched.master.unknownLabel')}
                    </strong>
                  </span>
                  <span className="sched-rail-badge mono">{filteredUnknown.length}</span>
                </button>
              ) : null}
            </>
          ) : null}

          {showDirectlyInvokedInRail ? (
            <>
              <div className="sched-rail-section">{t('editor.sched.master.directSection')}</div>
              <button
                type="button"
                data-rail-item="true"
                data-testid="task-rail-directly-invoked"
                aria-current={!timelineMode && isDirectlyInvokedView ? 'true' : undefined}
                className={`sched-rail-item${!timelineMode && isDirectlyInvokedView ? ' is-active' : ''}`}
                onKeyDown={handleRailKeyDown}
                onClick={() => {
                  setSelectedEventKey(null);
                  onSelectEvent(null);
                  onSelectBucket(DIRECTLY_INVOKED_BUCKET_ID);
                }}
              >
                <span className="sched-rail-icon is-teal">
                  <Zap size={14} aria-hidden="true" />
                </span>
                <span className="sched-rail-copy">
                  <strong className="cell-ellipsis">
                    {t('editor.sched.master.directlyInvokedLabel')}
                  </strong>
                </span>
                <span className="sched-rail-badge mono">{filteredDirectlyInvoked.length}</span>
              </button>
            </>
          ) : null}

          {!railHasAnyItem ? (
            <div className="sched-empty-state">{t('editor.sched.master.noMatches')}</div>
          ) : null}
        </div>
      </aside>

      {mobileRailOpen ? (
        <div className="sched-mobile-backdrop" aria-hidden="true" onClick={onCloseMobileRail} />
      ) : null}

      {/* Right Detail Canvas */}
      <div className="sched-md-main">
        <div className="sched-md-inner">
          {assembly.readOnlyReason ? (
            <div
              className="gw-notice-strip is-warning sched-inline-alert"
              data-testid="sched-assembly-readonly-notice"
            >
              <div className="gw-notice-main">
                <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
                <span>{text(assembly.readOnlyReason)}</span>
              </div>
            </div>
          ) : null}

          {instanceFilter ? (
            <div
              className="gw-notice-strip is-info sched-inline-alert"
              data-testid="sched-locate-filter-banner"
            >
              <div className="gw-notice-main">
                <MapPin size={14} className="gw-notice-icon" aria-hidden="true" />
                <div className="gw-notice-copy">
                  <span className="gw-notice-title">
                    {t('editor.sched.locateActiveBanner', {
                      target: shortPathName(instanceFilter),
                    })}
                  </span>
                  <span className="gw-notice-desc mono" data-copy-role="data">
                    {instanceFilter}
                  </span>
                </div>
              </div>
              <div className="gw-notice-actions">
                <button
                  type="button"
                  className="ghost-button gw-mini-btn"
                  data-testid="sched-clear-temp-filter-btn"
                  onClick={() => {
                    setSearchText('');
                    onClearInstanceFilter();
                  }}
                >
                  <X size={12} aria-hidden="true" />
                  <span>{t('editor.sched.clearTempFilter')}</span>
                </button>
              </div>
            </div>
          ) : null}

          {timelineMode ? (
            renderTimelineView()
          ) : (
            <div
              className="sched-seq-workspace"
              data-testid={
                activeTaskGroup
                  ? `task-seq-${activeTaskGroup.shortName}`
                  : isUnboundView
                    ? 'sched-unbound-events'
                    : isDirectlyInvokedView
                      ? 'sched-directly-invoked-events'
                      : 'sched-unknown-events'
              }
            >
              {/* Task / Bucket Header Bar */}
              <div className="sched-detail-bar">
                <div className="sched-detail-bar-copy">
                  <div className="sched-detail-title-row">
                    <h2 className="sched-detail-title mono" title={activeTaskGroup?.task.path}>
                      {detailTitle}
                    </h2>
                    {isDirectlyInvokedView ? (
                      <span className="role-tag role-teal">
                        {t('editor.sched.events.directlyInvokedBadge')}
                      </span>
                    ) : null}
                    {isUnknownView ? (
                      <span className="role-tag role-gold">
                        {t('editor.sched.events.unknownBadge', { count: filteredUnknown.length })}
                      </span>
                    ) : null}
                  </div>
                  <p
                    className="sched-detail-subtitle"
                    data-copy-role={activeTaskGroup ? 'data' : 'standing'}
                    data-copy-key={
                      activeTaskGroup
                        ? undefined
                        : isUnboundView
                          ? 'editor.sched.master.unboundDesc'
                          : isDirectlyInvokedView
                            ? 'editor.sched.master.directlyInvokedDesc'
                            : 'editor.sched.master.unknownDesc'
                    }
                  >
                    {detailSubtitle}
                  </p>
                </div>

                <div className="sched-detail-bar-actions">
                  {canEditTaskPeriod && activeTaskEntry?.matchedSched?.periodField
                    ? (() => {
                        const periodControlKey = detailPeriodControlKey(
                          activeTaskGroup!.task.path,
                          activeTaskEntry.matchedSched.periodField.fieldId,
                        );
                        return (
                          <label className="sched-inline-period">
                            <span className="secondary">{t('editor.sched.periodMs')}</span>
                            <input
                              type="number"
                              min={1}
                              max={60000}
                              className="cell-input cell-num"
                              aria-label={`${activeTaskGroup!.shortName} ${t('editor.sched.periodMs')}`}
                              data-field-id={activeTaskEntry.matchedSched.periodField.fieldId}
                              value={displayPeriodValue(
                                periodControlKey,
                                activeTaskEntry.matchedSched.periodMs,
                              )}
                              readOnly={Boolean(c.busy)}
                              onFocus={() =>
                                handlePeriodFocus(
                                  periodControlKey,
                                  activeTaskEntry.matchedSched!.periodField!.fieldId,
                                )
                              }
                              onBlur={() => handlePeriodBlur(periodControlKey)}
                              onKeyDown={handlePeriodKeyDown(
                                periodControlKey,
                                activeTaskEntry.matchedSched.periodField.fieldId,
                                activeTaskEntry.matchedSched.periodUnit,
                              )}
                              onChange={(event) =>
                                handlePeriodChange(
                                  periodControlKey,
                                  activeTaskEntry.matchedSched!.periodField!,
                                  activeTaskEntry.matchedSched!.periodMs,
                                  activeTaskEntry.matchedSched!.periodUnit,
                                  event.target.value,
                                )
                              }
                            />
                          </label>
                        );
                      })()
                    : null}

                  {activeTaskGroup?.objectId ? (
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => void c.selectObject(activeTaskGroup.objectId!)}
                    >
                      {t('action.locate')}
                    </button>
                  ) : null}

                  {!isUnknownView && !isDirectlyInvokedView ? (
                    <DisabledTooltip
                      disabled={bindActionDisabled}
                      reason={bindActionDisabledReason}
                    >
                      <button
                        type="button"
                        className="primary-button gw-primary-cta"
                        disabled={bindActionDisabled}
                        onClick={() =>
                          openBindDialog({
                            kind: 'bind',
                            initialEvent: isUnboundView ? selectedEvent : null,
                          })
                        }
                        data-testid="sched-bind-event-btn"
                      >
                        <Plus size={13} aria-hidden="true" />
                        <span>{t('editor.sched.events.bindAction')}</span>
                      </button>
                    </DisabledTooltip>
                  ) : null}
                </div>
              </div>

              {/* Execution Sequence Section Header & Inline Reorder Tools */}
              <div className="sched-seq-toolbar">
                <span className="sched-seq-heading">
                  {isTaskView
                    ? t('editor.sched.seq.heading')
                    : t('editor.sched.seq.eventListHeading')}
                </span>
                {isTaskView ? (
                  <div className="sched-seq-tools">
                    <DisabledTooltip disabled={moveUpDisabled} reason={moveUpReason}>
                      <button
                        type="button"
                        className="ghost-button sched-tool-btn"
                        disabled={moveUpDisabled}
                        aria-label={
                          selectedEvent
                            ? t('editor.sched.events.moveUpAria', {
                                name: `${shortPathName(selectedEvent.instance)}.${shortPathName(selectedEvent.runnable)}`,
                              })
                            : t('editor.sched.events.moveUp')
                        }
                        data-testid={
                          selectedEvent
                            ? `event-move-up-${shortPathName(selectedEvent.instance)}-${shortPathName(selectedEvent.event)}`
                            : 'sched-toolbar-move-up'
                        }
                        onClick={() => {
                          if (activeTaskGroup && selectedEvent && selectedFullIndex >= 0) {
                            void handleAdjacentReorder(
                              activeTaskGroup,
                              selectedEvent,
                              selectedFullIndex,
                              -1,
                            );
                          }
                        }}
                      >
                        <ArrowUp size={13} aria-hidden="true" />
                        <span>{t('editor.sched.events.moveUp')}</span>
                      </button>
                    </DisabledTooltip>

                    <DisabledTooltip disabled={moveDownDisabled} reason={moveDownReason}>
                      <button
                        type="button"
                        className="ghost-button sched-tool-btn"
                        disabled={moveDownDisabled}
                        aria-label={
                          selectedEvent
                            ? t('editor.sched.events.moveDownAria', {
                                name: `${shortPathName(selectedEvent.instance)}.${shortPathName(selectedEvent.runnable)}`,
                              })
                            : t('editor.sched.events.moveDown')
                        }
                        data-testid={
                          selectedEvent
                            ? `event-move-down-${shortPathName(selectedEvent.instance)}-${shortPathName(selectedEvent.event)}`
                            : 'sched-toolbar-move-down'
                        }
                        onClick={() => {
                          if (activeTaskGroup && selectedEvent && selectedFullIndex >= 0) {
                            void handleAdjacentReorder(
                              activeTaskGroup,
                              selectedEvent,
                              selectedFullIndex,
                              1,
                            );
                          }
                        }}
                      >
                        <ArrowDown size={13} aria-hidden="true" />
                        <span>{t('editor.sched.events.moveDown')}</span>
                      </button>
                    </DisabledTooltip>

                    <DisabledTooltip disabled={moveToDisabled} reason={assemblyWriteBlockedReason}>
                      <button
                        type="button"
                        className="ghost-button sched-tool-btn"
                        disabled={moveToDisabled}
                        data-testid={
                          selectedEvent
                            ? `event-move-to-${shortPathName(selectedEvent.instance)}-${shortPathName(selectedEvent.event)}`
                            : 'sched-toolbar-move-to'
                        }
                        onClick={() => {
                          if (selectedEvent) {
                            openBindDialog({ kind: 'move', event: selectedEvent });
                          }
                        }}
                      >
                        <ArrowRightLeft size={13} aria-hidden="true" />
                        <span>{t('editor.sched.events.moveTo')}</span>
                      </button>
                    </DisabledTooltip>
                  </div>
                ) : null}
              </div>

              {isTaskView && isFiltered && activeTaskGroup.boundEvents.length > 0 ? (
                <div className="sched-filter-order-bar" data-testid="sched-filtered-order-notice">
                  <span>{t('editor.sched.events.filteredOrderDisabled')}</span>
                  <button
                    type="button"
                    className="ghost-button gw-mini-btn"
                    data-testid="sched-show-full-order-btn"
                    onClick={() => {
                      setSearchText('');
                      onClearInstanceFilter();
                    }}
                  >
                    {t('editor.sched.events.showFullOrder')}
                  </button>
                </div>
              ) : null}

              {/* Execution Sequence Table with Numbered Vertical Timeline Stem */}
              <div ref={seqListRef} className="sched-table-card">
                <div className="sched-seq-row is-head">
                  <span className="sched-seq-head-num">{t('editor.sched.seq.colOrder')}</span>
                  <span>{t('editor.sched.seq.colRunnable')}</span>
                  <span>{t('editor.sched.seq.colInstance')}</span>
                  <span>{t('editor.sched.seq.colTrigger')}</span>
                  <span />
                </div>

                {displayedEvents.length > 0 ? (
                  displayedEvents.map((ev, idx) => {
                    const rowKey = eventIdentityKey(ev);
                    const isSelected = selectedRowKey === rowKey;
                    const displayPos =
                      isTaskView && typeof ev.position === 'number' ? ev.position : idx + 1;
                    return (
                      <button
                        key={rowKey}
                        type="button"
                        data-event-row={rowKey}
                        data-testid={`sched-seq-row-${shortPathName(ev.instance)}-${shortPathName(ev.event)}`}
                        aria-current={isSelected ? 'true' : undefined}
                        className={`sched-seq-row is-item${isSelected ? ' is-active' : ''}${displayedEvents.length === 1 ? ' is-single' : ''}`}
                        onKeyDown={(e) => handleSeqRowKeyDown(e, idx)}
                        onClick={() => {
                          setSelectedEventKey(rowKey);
                          onSelectEvent({ instance: ev.instance, event: ev.event });
                        }}
                      >
                        <span className="sched-seq-stem" aria-hidden="true">
                          <b className="mono">{displayPos}</b>
                        </span>
                        <span className="sched-seq-runnable">
                          <strong className="mono cell-ellipsis" title={ev.runnable}>
                            {shortPathName(ev.runnable) || shortPathName(ev.event)}
                          </strong>
                        </span>
                        <span className="sched-seq-inst" title={ev.instance}>
                          <GitFork size={13} className="sched-seq-inst-icon" aria-hidden="true" />
                          <span className="mono cell-ellipsis">{shortPathName(ev.instance)}</span>
                        </span>
                        <span className="sched-seq-trigger">{renderTriggerBadge(ev)}</span>
                        <ChevronRight size={14} className="sched-seq-chevron" aria-hidden="true" />
                      </button>
                    );
                  })
                ) : (
                  <div className="sched-empty-state">
                    {isTaskView
                      ? isFiltered
                        ? t('editor.sched.events.noFilteredTaskEvents')
                        : t('editor.sched.events.noBoundEventsInTask')
                      : isUnboundView
                        ? t('editor.sched.events.noUnboundEvents')
                        : isDirectlyInvokedView
                          ? t('editor.sched.events.noDirectlyInvokedEvents')
                          : t('editor.sched.seq.noEvents')}
                  </div>
                )}
              </div>

              {/* Selected Event Detail Bar directly below the sequence table */}
              {selectedEvent ? (
                <div className="sched-event-detail-card" data-testid="sched-selected-event-detail">
                  <div className="sched-event-detail-info">
                    <div className="sched-event-detail-top">
                      <strong className="mono" title={selectedEvent.runnable}>
                        {shortPathName(selectedEvent.runnable) ||
                          shortPathName(selectedEvent.event)}
                      </strong>
                      <code className="sched-event-kind-code">
                        {t(eventKindLabelKey(selectedEvent.kind))}
                      </code>
                      {selectedEvent.osEvent ? (
                        <span className="gw-pill neutral mono" title={selectedEvent.osEvent}>
                          {shortPathName(selectedEvent.osEvent)}
                        </span>
                      ) : null}
                      {isDirectlyInvokedView ? (
                        <span className="gw-pill neutral">
                          {t('editor.sched.events.directlyInvokedBadge')}
                        </span>
                      ) : null}
                      {isUnknownView ? (
                        <span className="gw-pill warn">
                          {t('editor.sched.events.mappingUnknown')}
                        </span>
                      ) : null}
                    </div>
                    <div className="sched-event-detail-sub">
                      <span>{t('editor.sched.seq.triggerSource')}</span>
                      <span className="mono" title={selectedEvent.event}>
                        {renderTriggerDetailText(selectedEvent)}
                      </span>
                    </div>
                    {isDirectlyInvokedView ? (
                      <div
                        className="sched-event-detail-sub"
                        data-testid="sched-directly-invoked-note"
                      >
                        <span
                          data-copy-role="standing"
                          data-copy-key={
                            selectedEventCanOpenBindDialog
                              ? 'editor.sched.events.directlyInvokedOptionalServerNote'
                              : 'editor.sched.events.directlyInvokedDetailNote'
                          }
                        >
                          {selectedEventCanOpenBindDialog
                            ? t('editor.sched.events.directlyInvokedOptionalServerNote')
                            : t('editor.sched.events.directlyInvokedDetailNote')}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  <div className="sched-event-detail-actions">
                    {!isUnknownView ? (
                      <button
                        type="button"
                        data-testid={`event-inspect-port-${shortPathName(selectedEvent.instance)}-${shortPathName(selectedEvent.event)}`}
                        onClick={() =>
                          onInspectPort(
                            selectedEvent.instance,
                            selectedEvent.sourcePort,
                            selectedEvent,
                          )
                        }
                      >
                        <GitFork size={13} aria-hidden="true" />
                        <span>{t('editor.sched.events.viewPort')}</span>
                      </button>
                    ) : null}

                    {isUnboundView ? (
                      <DisabledTooltip
                        disabled={assemblyWriteBlocked || !selectedEventCanOpenBindDialog}
                        reason={
                          assemblyWriteBlockedReason ??
                          (!selectedEventCanOpenBindDialog
                            ? selectedEvent.compatibilityReason
                              ? text(selectedEvent.compatibilityReason)
                              : t('editor.sched.events.noTasksDisabled')
                            : null)
                        }
                      >
                        <button
                          type="button"
                          className="primary-button"
                          disabled={assemblyWriteBlocked || !selectedEventCanOpenBindDialog}
                          data-testid={`event-bind-${shortPathName(selectedEvent.instance)}-${shortPathName(selectedEvent.event)}`}
                          onClick={() =>
                            openBindDialog({ kind: 'bind', initialEvent: selectedEvent })
                          }
                        >
                          <Link2 size={13} aria-hidden="true" />
                          <span>{t('editor.sched.events.bindRowAction')}</span>
                        </button>
                      </DisabledTooltip>
                    ) : isDirectlyInvokedView ? (
                      selectedEventCanOpenBindDialog ? (
                        <DisabledTooltip
                          disabled={assemblyWriteBlocked}
                          reason={assemblyWriteBlockedReason}
                        >
                          <button
                            type="button"
                            className="ghost-button"
                            disabled={assemblyWriteBlocked}
                            data-testid={`event-bind-${shortPathName(selectedEvent.instance)}-${shortPathName(selectedEvent.event)}`}
                            onClick={() =>
                              openBindDialog({ kind: 'bind', initialEvent: selectedEvent })
                            }
                          >
                            <Link2 size={13} aria-hidden="true" />
                            <span>{t('editor.sched.events.assignServerTaskAction')}</span>
                          </button>
                        </DisabledTooltip>
                      ) : null
                    ) : isTaskView ? (
                      <DisabledTooltip
                        disabled={assemblyWriteBlocked}
                        reason={assemblyWriteBlockedReason}
                      >
                        <button
                          type="button"
                          className="ghost-button is-danger-ghost"
                          disabled={assemblyWriteBlocked}
                          data-testid={`event-unbind-${shortPathName(selectedEvent.instance)}-${shortPathName(selectedEvent.event)}`}
                          onClick={() => setUnbindTarget(selectedEvent)}
                        >
                          <Link2Off size={13} aria-hidden="true" />
                          <span>{t('editor.sched.events.unbind')}</span>
                        </button>
                      </DisabledTooltip>
                    ) : (
                      (() => {
                        const objId =
                          (selectedEvent.mapping
                            ? assembly.objectIdByPath.get(selectedEvent.mapping)
                            : null) ??
                          (selectedEvent.owner
                            ? assembly.objectIdByPath.get(selectedEvent.owner)
                            : null) ??
                          assembly.objectIdByPath.get(selectedEvent.instance) ??
                          null;
                        return objId ? (
                          <button type="button" onClick={() => void c.selectObject(objId)}>
                            <MapPin size={13} aria-hidden="true" />
                            <span>{t('action.locate')}</span>
                          </button>
                        ) : null;
                      })()
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Compact Os Task Settings Notice */}
          <div className="scope-notice sched-boundary-footer" data-testid="sched-boundary-notice">
            <span className="role-tag role-teal">{t('editor.sched.boundaryTag')}</span>
            <span data-copy-role="standing" data-copy-key="editor.sched.boundaryText">
              {t('editor.sched.boundaryText')}
            </span>
          </div>
        </div>
      </div>

      {dialogs}
    </div>
  );
}
