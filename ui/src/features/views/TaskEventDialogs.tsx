import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, FileDiff } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { AssemblyChange, AssemblyPreview, EventBinding, InstanceEvent } from '../../ipc/types';
import { Dialog } from '../../shared/ui/Dialog';
import { SelectField } from '../../shared/ui/SelectField';
import { errorText, type Notice } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import {
  eventKindLabelKey,
  firstFreeSlotFrom,
  formatPeriodSeconds,
  formatReservedPositions,
  nextAvailableTaskPosition,
  shortPathName,
  type AssemblyViewModel,
} from './model/assembly';

export type EventBindDialogMode =
  { kind: 'bind'; initialEvent?: InstanceEvent | null } | { kind: 'move'; event: InstanceEvent };

function eventIdentityKey(ev: Pick<InstanceEvent, 'instance' | 'event'>): string {
  return `${ev.instance}::${ev.event}`;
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
  controller: c,
  model,
  onClose,
  onApplied,
}: {
  mode: EventBindDialogMode;
  controller: Workbench;
  model: AssemblyViewModel;
  onClose: () => void;
  onApplied: (targetTaskPath: string, event: InstanceEvent) => void;
}) {
  const { t, text } = useLocale();
  const isMove = mode.kind === 'move';
  const editableEvents = useMemo(
    () => model.allEvents.filter((ev) => ev.state !== 'unknown'),
    [model.allEvents],
  );
  const initialEvent: InstanceEvent | null = isMove
    ? mode.event
    : (mode.initialEvent ?? model.unboundEvents[0] ?? editableEvents[0] ?? null);

  const [selectedEventKey, setSelectedEventKey] = useState<string>(() =>
    initialEvent ? eventIdentityKey(initialEvent) : '',
  );
  const selectedEvent = useMemo(
    () =>
      isMove
        ? mode.event
        : (editableEvents.find((ev) => eventIdentityKey(ev) === selectedEventKey) ?? null),
    [isMove, mode, editableEvents, selectedEventKey],
  );

  const initialTaskPath = useMemo(() => {
    if (selectedEvent?.task && model.tasks.some((tk) => tk.task.path === selectedEvent.task)) {
      return selectedEvent.task;
    }
    return model.tasks[0]?.task.path ?? '';
  }, [selectedEvent, model.tasks]);

  const [targetTaskPath, setTargetTaskPath] = useState<string>(initialTaskPath);
  const targetTaskGroup = useMemo(
    () => model.tasks.find((tk) => tk.task.path === targetTaskPath) ?? null,
    [model.tasks, targetTaskPath],
  );
  const reservedSlots = useMemo(
    () => formatReservedPositions(targetTaskGroup?.task.reservedPositions ?? []),
    [targetTaskGroup],
  );

  const [osEventPath, setOsEventPath] = useState<string>(() => {
    const initialGroup = model.tasks.find((tk) => tk.task.path === initialTaskPath);
    if (!initialGroup?.task.extended) return '';
    if (selectedEvent?.osEvent && initialGroup.task.osEvents.includes(selectedEvent.osEvent)) {
      return selectedEvent.osEvent;
    }
    return initialGroup.task.osEvents[0] ?? '';
  });
  const [osEventClearedReason, setOsEventClearedReason] = useState<string | null>(null);

  const [timingSourcePath, setTimingSourcePath] = useState<string>(() => {
    if (selectedEvent?.kind !== 'TIMING-EVENT') return '';
    if (selectedEvent.timingSource && model.timingSources.includes(selectedEvent.timingSource)) {
      return selectedEvent.timingSource;
    }
    return model.timingSources[0] ?? '';
  });

  const [positionText, setPositionText] = useState<string>(() => {
    if (
      selectedEvent &&
      selectedEvent.task === initialTaskPath &&
      selectedEvent.position !== null
    ) {
      return String(selectedEvent.position);
    }
    const group = model.tasks.find((tk) => tk.task.path === initialTaskPath);
    if (!group) return '0';
    return String(nextAvailableTaskPosition(group.task, group.boundEvents));
  });

  const [preview, setPreview] = useState<AssemblyPreview | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const seqRef = useRef(0);

  const invalidatePreview = () => {
    seqRef.current += 1;
    if (preview) {
      setPreview(null);
      setDiffPath('');
      setDiffOpen(false);
    }
    if (notice?.tone === 'error' || notice?.tone === 'warning') {
      setNotice(null);
    }
  };

  const handleSelectEvent = (nextKey: string) => {
    setSelectedEventKey(nextKey);
    invalidatePreview();
    const ev = editableEvents.find((item) => eventIdentityKey(item) === nextKey) ?? null;
    if (!ev) return;
    if (ev.kind === 'TIMING-EVENT') {
      setTimingSourcePath(
        ev.timingSource && model.timingSources.includes(ev.timingSource)
          ? ev.timingSource
          : (model.timingSources[0] ?? ''),
      );
    } else {
      setTimingSourcePath('');
    }
    if (ev.task && model.tasks.some((tk) => tk.task.path === ev.task)) {
      handleSelectTask(ev.task, ev);
    }
  };

  const handleSelectTask = (nextTaskPath: string, eventOverride?: InstanceEvent | null) => {
    const activeEvent = eventOverride ?? selectedEvent;
    const prevOsEvent = osEventPath;
    setTargetTaskPath(nextTaskPath);
    invalidatePreview();
    const nextGroup = model.tasks.find((tk) => tk.task.path === nextTaskPath) ?? null;
    if (!nextGroup) {
      setOsEventPath('');
      setOsEventClearedReason(null);
      return;
    }
    if (!nextGroup.task.extended) {
      setOsEventPath('');
      if (prevOsEvent) {
        setOsEventClearedReason(
          t('editor.sched.events.osEventClearedBasic', { task: nextGroup.shortName }),
        );
      } else {
        setOsEventClearedReason(null);
      }
    } else if (prevOsEvent && nextGroup.task.osEvents.includes(prevOsEvent)) {
      setOsEventClearedReason(null);
    } else {
      setOsEventPath('');
      if (prevOsEvent) {
        setOsEventClearedReason(
          t('editor.sched.events.osEventClearedExtended', { task: nextGroup.shortName }),
        );
      } else {
        setOsEventClearedReason(null);
      }
    }
    if (activeEvent && activeEvent.task === nextTaskPath && activeEvent.position !== null) {
      setPositionText(String(activeEvent.position));
    } else {
      setPositionText(String(nextAvailableTaskPosition(nextGroup.task, nextGroup.boundEvents)));
    }
  };

  const parsedPosition = Number.parseInt(positionText.trim(), 10);
  const positionValid =
    Number.isInteger(parsedPosition) &&
    parsedPosition >= 0 &&
    parsedPosition <= 65535 &&
    !(targetTaskGroup?.task.reservedPositions.includes(parsedPosition) ?? false);

  const needsTimingSource = selectedEvent?.kind === 'TIMING-EVENT';
  const needsOsEvent = Boolean(targetTaskGroup?.task.extended);

  const buildRequest = (): { request: AssemblyChange; binding: EventBinding } | null => {
    if (!selectedEvent || !targetTaskGroup) return null;
    if (!positionValid) return null;
    if (needsOsEvent && !osEventPath) return null;
    if (needsTimingSource && !timingSourcePath) return null;
    const binding: EventBinding = {
      instance: selectedEvent.instance,
      event: selectedEvent.event,
      task: targetTaskGroup.task.path,
      osEvent: needsOsEvent ? osEventPath : null,
      position: parsedPosition,
      timingSource: needsTimingSource ? timingSourcePath : null,
    };
    return { request: { bind: binding }, binding };
  };

  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const formReady = Boolean(buildRequest()) && !hasDraftChanges && !model.readOnlyReason;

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
    selectedEvent?.task && targetTaskPath && selectedEvent.task !== targetTaskPath,
  );

  return (
    <Dialog
      title={
        isMove ? t('editor.sched.events.moveDialogTitle') : t('editor.sched.events.bindDialogTitle')
      }
      className={`diag-create-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <button
            type="button"
            disabled={!formReady || previewing || submitting}
            onClick={() => void runPreview(true)}
            data-testid="event-bind-preview-diff-btn"
          >
            <FileDiff size={iconSize.inline} aria-hidden="true" />
            <span>
              {previewing
                ? t('editor.sched.assembly.previewing')
                : t('editor.sched.assembly.previewDiff')}
            </span>
          </button>
          <button type="button" disabled={submitting} onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!formReady || submitting || previewing}
            onClick={() => void handleApply()}
            data-testid="event-bind-apply-btn"
          >
            {isMove ? t('editor.sched.events.confirmMove') : t('editor.sched.events.confirmBind')}
          </button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="event-bind-dialog-body">
        {hasDraftChanges ? (
          <p className="field-help error-text">{t('shell.reason.draft')}</p>
        ) : null}

        <div className="diag-form-stack">
          {!isMove ? (
            <div className="diag-field">
              <label className="diag-field-label" htmlFor="sched-bind-event">
                <span>{t('editor.sched.events.selectEventLabel')}</span>
              </label>
              <SelectField
                id="sched-bind-event"
                name="sched-bind-event"
                value={selectedEventKey}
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
            <div className="asm-summary-card" data-testid="event-bind-source-summary">
              <div className="asm-summary-head">
                <span className="mono asm-summary-title">
                  {shortPathName(selectedEvent.instance)}.{shortPathName(selectedEvent.runnable)}
                </span>
                <span className="role-tag role-purple">
                  {t(eventKindLabelKey(selectedEvent.kind))}
                </span>
              </div>
              <div className="asm-summary-meta mono">
                <span>{formatEventTriggerSummary(selectedEvent, t)}</span>
                <span title={selectedEvent.event}>{shortPathName(selectedEvent.event)}</span>
              </div>
            </div>
          ) : null}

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
                value={targetTaskPath}
                options={model.tasks.map((tk) => ({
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
                value={osEventPath}
                disabled={!needsOsEvent}
                options={(targetTaskGroup?.task.osEvents ?? []).map((evPath) => ({
                  value: evPath,
                  label: shortPathName(evPath),
                }))}
                onValueChange={(next) => {
                  setOsEventPath(next);
                  setOsEventClearedReason(null);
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
                <span className="diag-field-hint">{t('editor.sched.events.noImplicitAlarm')}</span>
              </label>
              <SelectField
                id="sched-bind-timing-source"
                name="sched-bind-timing-source"
                value={timingSourcePath}
                options={model.timingSources.map((src) => ({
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
                <span className="cell-hint-err">{t('editor.sched.events.positionInvalid')}</span>
              ) : null}
            </div>
          </div>

          {isCrossTask && !preview ? (
            <div className="asm-inline-banner is-info">
              <span>{t('editor.sched.events.crossTaskHint')}</span>
              <button
                type="button"
                className="ghost-button gw-mini-btn"
                disabled={!formReady || previewing}
                onClick={() => void runPreview(false)}
                data-testid="event-bind-preview-seq-btn"
              >
                {t('editor.sched.events.previewSequences')}
              </button>
            </div>
          ) : null}

          {affectedTaskSequences.length > 0 ? (
            <div className="asm-seq-compare" data-testid="event-bind-sequence-compare">
              <div className="asm-seq-compare-title">
                {t('editor.sched.events.sequenceCompareHeading')}
              </div>
              {affectedTaskSequences.map((item) => (
                <div key={item.taskPath} className="asm-seq-task-row">
                  <div className="asm-seq-task-name mono">{item.taskName}</div>
                  <div className="asm-seq-sides">
                    <div className="asm-seq-list">
                      <span className="asm-seq-tag">{t('editor.sched.events.seqBefore')}</span>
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
                      <span className="asm-seq-tag">{t('editor.sched.events.seqAfter')}</span>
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
            </div>
          ) : null}

          {preview && preview.generationDiagnostics.length > 0 ? (
            <div className="asm-inline-banner is-warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {preview.generationDiagnostics
                  .map((d) => `${d.code}: ${text(d.message)}`)
                  .join(' · ')}
              </span>
            </div>
          ) : null}

          {diffOpen && preview && preview.files.length > 0 ? (
            <div className="diag-diff-section" data-testid="event-bind-diff-viewer">
              <div className="diag-diff-head">
                <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                <span className="mono">{preview.path}</span>
              </div>
              <GitDiffViewer
                files={preview.files}
                selectedPath={diffPath || preview.files[0].path}
                onSelectPath={setDiffPath}
              />
            </div>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

export function EventUnbindDialog({
  event,
  controller: c,
  onClose,
  onApplied,
}: {
  event: InstanceEvent;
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
      setDiffOpen(true);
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

  return (
    <Dialog
      title={t('editor.sched.events.unbindDialogTitle')}
      className={`diag-delete-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.deleteAssemblyItem') : null}
      footer={
        <>
          <button
            type="button"
            className="diag-delete-diff-toggle"
            disabled={previewing || submitting}
            onClick={() => void handlePreview()}
          >
            <FileDiff size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.sched.assembly.previewDiff')}</span>
          </button>
          <button type="button" disabled={submitting} onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="danger-button"
            disabled={submitting || previewing}
            onClick={() => void handleConfirm()}
            data-testid="event-unbind-confirm-btn"
          >
            {t('editor.sched.events.confirmUnbind')}
          </button>
        </>
      }
    >
      <div className="diag-delete-body">
        <div className="diag-delete-target">
          <span className="role-tag role-purple">{t(eventKindLabelKey(event.kind))}</span>
          <span className="mono diag-delete-target-name">
            {shortPathName(event.instance)}.{shortPathName(event.runnable)}
          </span>
          {event.task ? (
            <span className="role-tag role-teal">{shortPathName(event.task)}</span>
          ) : null}
        </div>
        <p className="diag-delete-desc">{t('editor.sched.events.unbindPreservesHint')}</p>
        {diffOpen && preview && preview.files.length > 0 ? (
          <div className="diag-diff-section">
            <GitDiffViewer
              files={preview.files}
              selectedPath={diffPath || preview.files[0].path}
              onSelectPath={setDiffPath}
            />
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
