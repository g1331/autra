import { Fragment, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  ChevronRight,
  Link2,
  Link2Off,
  MapPin,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { InstanceEvent } from '../../ipc/types';
import { CollapsiblePanel } from '../../shared/ui/Collapsible';
import { DisabledTooltip } from '../../shared/ui/Tooltip';
import { errorText } from '../../shared/ui/forms';
import {
  adjacentReorderPosition,
  eventKindLabelKey,
  findStagedChange,
  formatPeriodSeconds,
  shortPathName,
  stageFieldLexeme,
  type AssemblyViewModel,
  type SchedulingModel,
  type TaskScheduleGroup,
} from './model';
import {
  EventBindingDialog,
  EventUnbindDialog,
  type EventBindDialogMode,
} from './TaskEventDialogs';

export function SchedulingTasksPanel({
  controller: c,
  sched,
  assembly,
  instanceFilter,
  highlightedEventPath,
  onClearInstanceFilter,
  onInspectPort,
}: {
  controller: Workbench;
  sched: SchedulingModel;
  assembly: AssemblyViewModel;
  instanceFilter: string | null;
  highlightedEventPath: string | null;
  onClearInstanceFilter: () => void;
  onInspectPort: (instancePath: string, portPath: string) => void;
}) {
  const { t, text } = useLocale();
  const [searchText, setSearchText] = useState('');
  const [expandedTasks, setExpandedTasks] = useState<Record<string, boolean>>({});
  const [bindDialog, setBindDialog] = useState<EventBindDialogMode | null>(null);
  const [unbindTarget, setUnbindTarget] = useState<InstanceEvent | null>(null);
  const [reorderingKey, setReorderingKey] = useState<string | null>(null);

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
  const bindActionDisabled =
    assemblyWriteBlocked ||
    assembly.tasks.length === 0 ||
    assembly.allEvents.filter((e) => e.state !== 'unknown').length === 0;
  const bindActionDisabledReason =
    assemblyWriteBlockedReason ??
    (assembly.tasks.length === 0
      ? t('editor.sched.events.noTasksDisabled')
      : assembly.allEvents.filter((e) => e.state !== 'unknown').length === 0
        ? t('editor.sched.events.noEventsDisabled')
        : null);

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

  const filteredUnknown = useMemo(
    () => assembly.unknownEvents.filter(matchesEventFilter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assembly.unknownEvents, query, instanceFilter],
  );

  const taskGroupByShortName = useMemo(() => {
    const map = new Map<string, TaskScheduleGroup>();
    for (const group of assembly.tasks) {
      map.set(group.shortName, group);
      map.set(group.task.path, group);
    }
    return map;
  }, [assembly.tasks]);

  const isTaskExpanded = (taskPath: string, group: TaskScheduleGroup) => {
    if (Object.hasOwn(expandedTasks, taskPath)) return expandedTasks[taskPath];
    // Expand tasks that have real bound events by default so execution sequences are immediately visible.
    return group.boundEvents.length > 0;
  };

  const toggleTaskExpanded = (taskPath: string, group: TaskScheduleGroup) => {
    const current = isTaskExpanded(taskPath, group);
    setExpandedTasks((prev) => ({ ...prev, [taskPath]: !current }));
  };

  const handleFieldKeyDown = (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => {
    const staged = findStagedChange(c.changes, fieldId);
    if (!staged || event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      void c.applyField(fieldId);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      c.discardChanges(fieldId);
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
    const rowKey = `${event.instance}::${event.event}`;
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

  const renderEventSourceCell = (ev: InstanceEvent) => {
    if (ev.kind === 'TIMING-EVENT') {
      const period = formatPeriodSeconds(ev.periodSeconds) ?? '—';
      const src = shortPathName(ev.timingSource);
      return (
        <div className="cell-stack">
          <span className="asm-event-inline">
            <span className="role-tag role-teal">{t('editor.sched.events.kindTiming')}</span>
            <span className="mono">{period}</span>
          </span>
          {src ? (
            <span className="cell-hint-sub mono" title={ev.timingSource ?? undefined}>
              {src}
            </span>
          ) : null}
        </div>
      );
    }
    const portShort = shortPathName(ev.sourcePort);
    const memberShort = shortPathName(ev.member);
    const badgeKey = eventKindLabelKey(ev.kind);
    return (
      <div className="cell-stack">
        <span className="asm-event-inline">
          <span className="role-tag role-purple">{t(badgeKey)}</span>
          <span className="mono" title={ev.sourcePort ?? undefined}>
            {portShort || '—'}
          </span>
        </span>
        {memberShort ? (
          <span className="cell-hint-sub mono" title={ev.member ?? undefined}>
            {memberShort}
          </span>
        ) : null}
      </div>
    );
  };

  const renderSequenceTable = (group: TaskScheduleGroup) => {
    const visibleEvents = group.boundEvents.filter(matchesEventFilter);
    return (
      <div className="sched-task-seq-panel" data-testid={`task-seq-${group.shortName}`}>
        {isFiltered && group.boundEvents.length > 0 ? (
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
        {visibleEvents.length > 0 ? (
          <table className="eng-table sched-seq-table">
            <thead>
              <tr>
                <th scope="col">{t('editor.sched.events.colInstanceRunnable')}</th>
                <th scope="col">{t('editor.sched.events.colEventSource')}</th>
                <th scope="col">{t('editor.sched.events.colOsTask')}</th>
                <th scope="col">{t('editor.sched.events.colOsEvent')}</th>
                <th scope="col" className="col-seq-pos">
                  {t('editor.sched.events.colPosition')}
                </th>
                <th scope="col" className="col-seq-actions">
                  {t('editor.sched.events.colActions')}
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleEvents.map((ev) => {
                const fullIndex = group.boundEvents.indexOf(ev);
                const rowKey = `${ev.instance}::${ev.event}`;
                const isFirst = fullIndex <= 0;
                const isLast = fullIndex >= group.boundEvents.length - 1;
                const busyRow = reorderingKey === rowKey;
                const isHighlighted = highlightedEventPath === ev.event;
                return (
                  <tr
                    key={rowKey}
                    data-event-row={rowKey}
                    className={isHighlighted ? 'diag-row-highlight' : undefined}
                  >
                    <td>
                      <div className="cell-stack">
                        <span className="mono cell-strong" title={ev.instance}>
                          {shortPathName(ev.instance)}
                        </span>
                        <span className="mono cell-hint-sub" title={ev.runnable}>
                          {shortPathName(ev.runnable) || '—'}
                        </span>
                      </div>
                    </td>
                    <td>{renderEventSourceCell(ev)}</td>
                    <td className="mono cell-nowrap" title={ev.task ?? undefined}>
                      {shortPathName(ev.task) || '—'}
                    </td>
                    <td className="mono secondary cell-nowrap" title={ev.osEvent ?? undefined}>
                      {shortPathName(ev.osEvent) || '—'}
                    </td>
                    <td className="mono cell-nowrap col-seq-pos">
                      <span className="sched-pos-badge">{ev.position ?? '—'}</span>
                    </td>
                    <td className="cell-nowrap col-seq-actions">
                      <div className="sched-row-actions">
                        {(() => {
                          const moveUpDisabled =
                            isFirst || isFiltered || assemblyWriteBlocked || busyRow;
                          const moveUpReason = busyRow
                            ? t('editor.sched.events.reorderingBusy')
                            : (assemblyWriteBlockedReason ??
                              (isFiltered
                                ? t('editor.sched.events.filteredOrderDisabled')
                                : isFirst
                                  ? t('editor.sched.events.moveUpFirstDisabled')
                                  : null));
                          const moveDownDisabled =
                            isLast || isFiltered || assemblyWriteBlocked || busyRow;
                          const moveDownReason = busyRow
                            ? t('editor.sched.events.reorderingBusy')
                            : (assemblyWriteBlockedReason ??
                              (isFiltered
                                ? t('editor.sched.events.filteredOrderDisabled')
                                : isLast
                                  ? t('editor.sched.events.moveDownLastDisabled')
                                  : null));
                          return (
                            <>
                              <DisabledTooltip disabled={moveUpDisabled} reason={moveUpReason}>
                                <button
                                  type="button"
                                  className="ghost-button gw-mini-btn"
                                  disabled={moveUpDisabled}
                                  aria-label={t('editor.sched.events.moveUpAria', {
                                    name: `${shortPathName(ev.instance)}.${shortPathName(ev.runnable)}`,
                                  })}
                                  title={moveUpReason ?? t('editor.sched.events.moveUp')}
                                  data-testid={`event-move-up-${shortPathName(ev.instance)}-${shortPathName(ev.event)}`}
                                  onClick={() =>
                                    void handleAdjacentReorder(group, ev, fullIndex, -1)
                                  }
                                >
                                  <ArrowUp size={12} aria-hidden="true" />
                                  <span>{t('editor.sched.events.moveUp')}</span>
                                </button>
                              </DisabledTooltip>
                              <DisabledTooltip disabled={moveDownDisabled} reason={moveDownReason}>
                                <button
                                  type="button"
                                  className="ghost-button gw-mini-btn"
                                  disabled={moveDownDisabled}
                                  aria-label={t('editor.sched.events.moveDownAria', {
                                    name: `${shortPathName(ev.instance)}.${shortPathName(ev.runnable)}`,
                                  })}
                                  title={moveDownReason ?? t('editor.sched.events.moveDown')}
                                  data-testid={`event-move-down-${shortPathName(ev.instance)}-${shortPathName(ev.event)}`}
                                  onClick={() =>
                                    void handleAdjacentReorder(group, ev, fullIndex, 1)
                                  }
                                >
                                  <ArrowDown size={12} aria-hidden="true" />
                                  <span>{t('editor.sched.events.moveDown')}</span>
                                </button>
                              </DisabledTooltip>
                              <DisabledTooltip
                                disabled={assemblyWriteBlocked}
                                reason={assemblyWriteBlockedReason}
                              >
                                <button
                                  type="button"
                                  className="ghost-button gw-mini-btn"
                                  disabled={assemblyWriteBlocked}
                                  data-testid={`event-move-to-${shortPathName(ev.instance)}-${shortPathName(ev.event)}`}
                                  onClick={() => setBindDialog({ kind: 'move', event: ev })}
                                >
                                  <ArrowRightLeft size={12} aria-hidden="true" />
                                  <span>{t('editor.sched.events.moveTo')}</span>
                                </button>
                              </DisabledTooltip>
                              <DisabledTooltip
                                disabled={assemblyWriteBlocked}
                                reason={assemblyWriteBlockedReason}
                              >
                                <button
                                  type="button"
                                  className="ghost-button gw-mini-btn is-danger"
                                  disabled={assemblyWriteBlocked}
                                  data-testid={`event-unbind-${shortPathName(ev.instance)}-${shortPathName(ev.event)}`}
                                  onClick={() => setUnbindTarget(ev)}
                                >
                                  <Link2Off size={12} aria-hidden="true" />
                                  <span>{t('editor.sched.events.unbind')}</span>
                                </button>
                              </DisabledTooltip>
                            </>
                          );
                        })()}
                        {ev.sourcePort ? (
                          <button
                            type="button"
                            className="ghost-button gw-mini-btn"
                            data-testid={`event-inspect-port-${shortPathName(ev.instance)}-${shortPathName(ev.event)}`}
                            onClick={() => onInspectPort(ev.instance, ev.sourcePort!)}
                          >
                            <MapPin size={12} aria-hidden="true" />
                            <span>{t('editor.sched.events.viewPort')}</span>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="sched-seq-empty">
            {isFiltered
              ? t('editor.sched.events.noFilteredTaskEvents')
              : t('editor.sched.events.noBoundEventsInTask')}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="sched-tasks-shell" data-testid="sched-tasks-panel">
      {/* Controlled SC1 Profile Capability Boundary Notice */}
      <div className="scope-notice" data-testid="sched-boundary-notice">
        <span className="role-tag role-teal">{t('editor.sched.boundaryTag')}</span>
        <span>{t('editor.sched.boundaryText')}</span>
      </div>

      {assembly.readOnlyReason ? (
        <div className="gw-notice-strip is-warning" data-testid="sched-assembly-readonly-notice">
          <div className="gw-notice-main">
            <AlertTriangle size={14} className="gw-notice-icon" aria-hidden="true" />
            <span>{text(assembly.readOnlyReason)}</span>
          </div>
        </div>
      ) : null}

      {instanceFilter ? (
        <div className="gw-notice-strip is-info" data-testid="sched-locate-filter-banner">
          <div className="gw-notice-main">
            <MapPin size={14} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">
                {t('editor.sched.locateActiveBanner', { target: shortPathName(instanceFilter) })}
              </span>
              <span className="gw-notice-desc mono">{instanceFilter}</span>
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

      {/* Visual SC1 Schedule Beat Ruler */}
      {sched.tasks.length > 0 ? (
        <section className="timeline-bar" aria-label={t('editor.sched.timelineHeading')}>
          <div className="timeline-head">
            <strong>{t('editor.sched.timelineWindow', { windowMs: sched.windowMs })}</strong>
            <span className="mono">{t('editor.sched.tickSummary', { tickMs: sched.tickMs })}</span>
          </div>
          {sched.tasks.map((task) => {
            const pulses: { left: number; width: number }[] = [];
            if (task.periodMs && task.periodMs > 0) {
              const step = Math.max(task.periodMs, 1);
              for (let ms = 0; ms < sched.windowMs; ms += step) {
                const left = (ms / sched.windowMs) * 100;
                const width = Math.max(
                  1.5,
                  (Math.min(task.periodMs * 0.25, 2) / sched.windowMs) * 100,
                );
                pulses.push({ left, width });
                if (pulses.length >= 48) break;
              }
            }
            return (
              <div key={task.id} className="tl-row">
                <span className="mono cell-ellipsis" title={task.name}>
                  {task.name}
                </span>
                <div
                  className="tl-track"
                  title={
                    task.periodMs
                      ? t('editor.sched.periodicTrackTitle', { periodMs: task.periodMs })
                      : t('editor.sched.eventTrackTitle')
                  }
                >
                  {pulses.map((pulse, idx) => (
                    <span
                      key={idx}
                      className={`tl-pulse${task.isApplicationPeriodic ? ' is-app' : ''}`}
                      style={{ left: `${pulse.left}%`, width: `${pulse.width}%` }}
                    />
                  ))}
                </div>
                <span className="mono secondary tl-period">
                  {task.periodMs ? `${task.periodMs} ms` : 'Event'}
                </span>
              </div>
            );
          })}
        </section>
      ) : null}

      {/* Focused Two-Column Workspace: Primary OS Tasks + Secondary Unbound / Unknown Events */}
      <div
        className={assembly.available ? 'sched-tasks-workspace' : 'sched-tasks-single'}
        data-testid="sched-tasks-workspace"
      >
        <div className="sched-tasks-primary">
          {/* Task & Event Toolbar */}
          <div className="sched-toolbar">
            <div className="sched-toolbar-left">
              <h2 className="sched-section-title">{t('editor.sched.tasksHeading')}</h2>
              {assembly.available ? (
                <div className="sched-search-wrap">
                  <Search size={13} className="sched-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="sched-search-input"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder={t('editor.sched.events.searchPlaceholder')}
                    aria-label={t('editor.sched.events.searchPlaceholder')}
                    data-testid="sched-events-search"
                  />
                </div>
              ) : null}
            </div>
            {assembly.available ? (
              <div className="sched-toolbar-actions">
                <DisabledTooltip disabled={bindActionDisabled} reason={bindActionDisabledReason}>
                  <button
                    type="button"
                    className="primary-button gw-primary-cta"
                    disabled={bindActionDisabled}
                    onClick={() => setBindDialog({ kind: 'bind' })}
                    data-testid="sched-bind-event-btn"
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>{t('editor.sched.events.bindAction')}</span>
                  </button>
                </DisabledTooltip>
              </div>
            ) : null}
          </div>

          {/* OS Task Table with In-Place Expanded Execution Sequences */}
          {assembly.available && assembly.tasks.length > 0 ? (
            <div className="sched-task-cards" data-testid="sched-assembly-task-list">
              {assembly.tasks.map((group) => {
                const expanded = isTaskExpanded(group.task.path, group);
                const matchedSched = sched.tasks.find(
                  (st) => st.name === group.shortName || st.name.startsWith(`${group.shortName} `),
                );
                const canEditPeriod = Boolean(
                  matchedSched?.isApplicationPeriodic &&
                  matchedSched.periodField?.writable &&
                  !editBlocked,
                );
                const panelId = `task-seq-panel-${group.shortName}`;
                return (
                  <section
                    key={group.task.path}
                    className={`sched-task-group${matchedSched?.staged ? ' row-modified' : ''}`}
                    data-task-group={group.task.path}
                  >
                    <div className="sched-task-group-head">
                      <button
                        type="button"
                        className="sched-task-expand-btn"
                        aria-expanded={expanded}
                        aria-controls={panelId}
                        onClick={() => toggleTaskExpanded(group.task.path, group)}
                        data-testid={`task-expand-${group.shortName}`}
                      >
                        <ChevronRight
                          size={14}
                          className="collapsible-chevron"
                          data-open={expanded ? 'true' : 'false'}
                          aria-hidden="true"
                        />
                        <span className="mono cell-strong" title={group.task.path}>
                          {group.shortName}
                        </span>
                        <span className="role-tag role-teal">
                          {group.task.extended
                            ? t('editor.sched.events.taskExtended')
                            : t('editor.sched.events.taskBasic')}
                        </span>
                        <span className="sched-task-count mono">
                          {t('editor.sched.events.boundCount', { count: group.boundEvents.length })}
                        </span>
                      </button>
                      <div className="sched-task-head-meta">
                        {matchedSched?.priority != null ? (
                          <span className="mono secondary">Prio {matchedSched.priority}</span>
                        ) : null}
                        {canEditPeriod && matchedSched?.periodField ? (
                          <label className="sched-inline-period">
                            <span className="secondary">{t('editor.sched.periodMs')}</span>
                            <input
                              type="number"
                              min={1}
                              max={60000}
                              className="cell-input cell-num"
                              aria-label={`${group.shortName} ${t('editor.sched.periodMs')}`}
                              data-field-id={matchedSched.periodField.fieldId}
                              value={matchedSched.periodMs ?? ''}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => c.setActiveFieldId(matchedSched.periodField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(matchedSched.periodField.fieldId)}
                              onChange={(event) => {
                                const ms = Number.parseFloat(event.target.value);
                                if (!Number.isFinite(ms) || ms <= 0) return;
                                const lexeme =
                                  matchedSched.periodUnit === 's'
                                    ? (ms / 1000).toFixed(3)
                                    : String(Math.round(ms));
                                stageFieldLexeme(c, matchedSched.periodField!, lexeme);
                              }}
                            />
                          </label>
                        ) : null}
                        {group.task.osEvents.length > 0 ? (
                          <span
                            className="mono secondary sched-os-events-hint"
                            title={group.task.osEvents.join(', ')}
                          >
                            {t('editor.sched.events.osEventCount', {
                              count: group.task.osEvents.length,
                            })}
                          </span>
                        ) : null}
                        {group.objectId ? (
                          <button
                            type="button"
                            className="ghost-button gw-mini-btn"
                            onClick={() => void c.selectObject(group.objectId!)}
                          >
                            {t('action.locate')}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <CollapsiblePanel open={expanded} id={panelId}>
                      {renderSequenceTable(group)}
                    </CollapsiblePanel>
                  </section>
                );
              })}
            </div>
          ) : (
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
                        task.isApplicationPeriodic && task.periodField?.writable && !editBlocked,
                      );
                      const matchedGroup = taskGroupByShortName.get(task.name) ?? null;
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
                                <input
                                  type="number"
                                  min={1}
                                  max={60000}
                                  className="cell-input cell-num"
                                  aria-label={`${task.name} ${t('editor.sched.periodMs')}`}
                                  data-field-id={task.periodField.fieldId}
                                  value={task.periodMs ?? ''}
                                  readOnly={Boolean(c.busy)}
                                  onFocus={() => c.setActiveFieldId(task.periodField!.fieldId)}
                                  onKeyDown={handleFieldKeyDown(task.periodField.fieldId)}
                                  onChange={(event) => {
                                    const ms = Number.parseFloat(event.target.value);
                                    if (!Number.isFinite(ms) || ms <= 0) return;
                                    const lexeme =
                                      task.periodUnit === 's'
                                        ? (ms / 1000).toFixed(3)
                                        : String(Math.round(ms));
                                    stageFieldLexeme(c, task.periodField!, lexeme);
                                  }}
                                />
                              ) : (
                                <span
                                  className="mono secondary"
                                  title={t('editor.sched.fixedPeriodHint')}
                                >
                                  {task.periodMs
                                    ? t('editor.sched.fixedPeriodMs', { periodMs: task.periodMs })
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
                              {matchedGroup
                                ? matchedGroup.boundEvents
                                    .map(
                                      (e) =>
                                        `${shortPathName(e.instance)}.${shortPathName(e.runnable)}`,
                                    )
                                    .join(', ') || '—'
                                : task.runnables.length
                                  ? task.runnables.join(', ')
                                  : '—'}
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
          )}
        </div>

        {/* Secondary Aside: Unbound Events + Mapping Unknown side-by-side on wide screens */}
        {assembly.available ? (
          <aside className="sched-tasks-aside">
            <section className="sched-sub-section" data-testid="sched-unbound-events">
              <div className="sched-sub-head">
                <h3 className="sched-section-title">
                  {t('editor.sched.events.unboundHeading')}
                  <span className="diag-subtab-count mono">({filteredUnbound.length})</span>
                </h3>
              </div>
              <div className="eng-table-wrap">
                <table className="eng-table sched-side-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('editor.sched.events.colEventSource')}</th>
                      <th scope="col" className="col-seq-actions">
                        {t('editor.sched.events.colActions')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUnbound.length > 0 ? (
                      filteredUnbound.map((ev) => {
                        const rowKey = `${ev.instance}::${ev.event}`;
                        const bindRowDisabled = assemblyWriteBlocked || assembly.tasks.length === 0;
                        const bindRowReason =
                          assemblyWriteBlockedReason ??
                          (assembly.tasks.length === 0
                            ? t('editor.sched.events.noTasksDisabled')
                            : null);
                        return (
                          <tr key={rowKey} data-unbound-event-row={rowKey}>
                            <td>
                              <div className="cell-stack">
                                <span
                                  className="mono cell-strong cell-ellipsis"
                                  title={`${ev.instance} · ${ev.runnable}`}
                                >
                                  {shortPathName(ev.instance)}
                                  {shortPathName(ev.runnable)
                                    ? ` · ${shortPathName(ev.runnable)}`
                                    : ''}
                                </span>
                                {renderEventSourceCell(ev)}
                              </div>
                            </td>
                            <td className="cell-nowrap">
                              <div className="sched-side-actions">
                                <DisabledTooltip disabled={bindRowDisabled} reason={bindRowReason}>
                                  <button
                                    type="button"
                                    className="ghost-button gw-mini-btn"
                                    disabled={bindRowDisabled}
                                    data-testid={`event-bind-${shortPathName(ev.instance)}-${shortPathName(ev.event)}`}
                                    onClick={() =>
                                      setBindDialog({ kind: 'bind', initialEvent: ev })
                                    }
                                  >
                                    <Link2 size={12} aria-hidden="true" />
                                    <span>{t('editor.sched.events.bindRowAction')}</span>
                                  </button>
                                </DisabledTooltip>
                                {ev.sourcePort ? (
                                  <button
                                    type="button"
                                    className="ghost-button gw-mini-btn"
                                    onClick={() => onInspectPort(ev.instance, ev.sourcePort!)}
                                  >
                                    <MapPin size={12} aria-hidden="true" />
                                    <span>{t('editor.sched.events.viewPort')}</span>
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={2} className="empty-table-cell">
                          {t('editor.sched.events.noUnboundEvents')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Mapping Unknown Section (strictly separated from Unbound, read-only) */}
            {filteredUnknown.length > 0 ? (
              <section className="sched-sub-section" data-testid="sched-unknown-events">
                <div className="sched-sub-head">
                  <h3 className="sched-section-title">
                    {t('editor.sched.events.unknownHeading')}
                    <span className="role-tag role-gold">
                      {t('editor.sched.events.unknownBadge', { count: filteredUnknown.length })}
                    </span>
                  </h3>
                  <span className="sched-sub-hint">{t('editor.sched.events.unknownHint')}</span>
                </div>
                <div className="eng-table-wrap">
                  <table className="eng-table sched-side-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('editor.sched.events.colInstanceRunnable')}</th>
                        <th scope="col">{t('editor.sched.events.colMappingEvidence')}</th>
                        <th scope="col" className="col-port-jump">
                          {t('editor.sched.events.colActions')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUnknown.map((ev) => {
                        const rowKey = `${ev.instance}::${ev.event}`;
                        const objId =
                          (ev.mapping ? assembly.objectIdByPath.get(ev.mapping) : null) ??
                          (ev.owner ? assembly.objectIdByPath.get(ev.owner) : null) ??
                          assembly.objectIdByPath.get(ev.instance) ??
                          null;
                        return (
                          <tr key={rowKey} data-unknown-event-row={rowKey}>
                            <td>
                              <div className="cell-stack">
                                <span
                                  className="mono cell-strong cell-ellipsis"
                                  title={ev.instance}
                                >
                                  {shortPathName(ev.instance)}
                                </span>
                                <span
                                  className="mono cell-hint-sub cell-ellipsis"
                                  title={ev.runnable}
                                >
                                  {shortPathName(ev.runnable) || '—'}
                                </span>
                              </div>
                            </td>
                            <td>
                              <span className="gw-pill warn">
                                {t('editor.sched.events.mappingUnknown')}
                              </span>
                            </td>
                            <td className="cell-nowrap">
                              {objId ? (
                                <button
                                  type="button"
                                  className="ghost-button gw-mini-btn"
                                  onClick={() => void c.selectObject(objId)}
                                >
                                  {t('action.locate')}
                                </button>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}
          </aside>
        ) : null}
      </div>

      {bindDialog ? (
        <EventBindingDialog
          mode={bindDialog}
          controller={c}
          model={assembly}
          onClose={() => setBindDialog(null)}
          onApplied={(taskPath) => {
            setBindDialog(null);
            setExpandedTasks((prev) => ({ ...prev, [taskPath]: true }));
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
    </div>
  );
}
