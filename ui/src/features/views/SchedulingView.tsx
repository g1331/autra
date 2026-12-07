import { useMemo } from 'react';
import type { KeyboardEvent } from 'react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { BatchBar } from '../editing/ObjectEditor';
import {
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildSchedulingModel,
  findStagedChange,
  stageFieldLexeme,
} from './model';
import type { SwcPortMappingRow } from './model';

export function SchedulingView({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const tree = useMemo(() => groupedObjectTree(c.projection?.objects ?? []), [c.projection]);
  const marks = useObjectMarks(c, tree);

  const comm = useMemo(
    () =>
      buildCommunicationModel(
        c.projection,
        c.integrationInspection,
        c.changes,
        marks,
        c.savedValues,
      ),
    [c.projection, c.integrationInspection, c.changes, marks, c.savedValues],
  );
  const diag = useMemo(
    () => buildDiagnosticsModel(c.projection, c.integrationInspection, c.changes),
    [c.projection, c.integrationInspection, c.changes],
  );
  const sched = useMemo(
    () => buildSchedulingModel(c.projection, c.integrationInspection, c.changes, comm, diag),
    [c.projection, c.integrationInspection, c.changes, comm, diag],
  );

  const editBlocked = Boolean(c.actionReason('prepare-change')) && !c.busy;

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

  const jumpToOsTree = () => {
    const targetId = sched.osObjectId ?? sched.rteObjectId;
    if (targetId) void c.selectObject(targetId);
    else c.openDocument({ kind: 'configuration' });
  };

  const locatePortTarget = (row: SwcPortMappingRow) => {
    if (row.targetKind === 'ComSignal' && row.targetFrameId) {
      c.setCommFocus({
        channel: row.targetChannelId ?? undefined,
        frameId: row.targetFrameId,
        signalId: row.targetSignalId ?? undefined,
      });
      c.openDocument({ kind: 'communication' });
      return;
    }
    if (row.targetKind === 'DcmDid') {
      c.openDocument({ kind: 'diagnostics' });
      return;
    }
    if (row.targetObjectId) {
      void c.selectObject(row.targetObjectId);
    }
  };

  if (!c.projection) {
    return (
      <div className="document-page stage-centered">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  return (
    <div className="document-page stage-centered sched-stage" data-testid="scheduling-view">
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">{t('editor.sched.title')}</span>
            <span className="role-tag role-purple">SWC · RTE · Os (SC1)</span>
          </h1>
          <p className="stage-subtitle">{t('editor.sched.subtitle')}</p>
        </div>
        <div className="stage-actions">
          <button type="button" onClick={jumpToOsTree}>
            {t('editor.views.openInEcuc')}
          </button>
        </div>
      </header>

      {/* Controlled SC1 Profile Capability Boundary Notice (#198) */}
      <div className="scope-notice" data-testid="sched-boundary-notice">
        <span className="role-tag role-teal">{t('editor.sched.boundaryTag')}</span>
        <span>{t('editor.sched.boundaryText')}</span>
      </div>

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

      {/* OS Task & Periodic Slot Table */}
      <h2 className="sched-section-title">{t('editor.sched.tasksHeading')}</h2>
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
                return (
                  <tr
                    key={task.id}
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
                        <span className="mono secondary" title={t('editor.sched.fixedPeriodHint')}>
                          {task.periodMs
                            ? t('editor.sched.fixedPeriodMs', { periodMs: task.periodMs })
                            : t('editor.sched.eventDriven')}
                        </span>
                      )}
                    </td>
                    <td className="mono secondary" title={t('editor.sched.priorityReadonlyHint')}>
                      {task.priority ?? '—'}
                    </td>
                    <td className="cell-nowrap">
                      <span className="role-tag role-teal">{task.scheduleType}</span>
                    </td>
                    <td className="mono secondary" title={task.runnables.join(', ')}>
                      {task.runnables.length ? task.runnables.join(', ') : '—'}
                    </td>
                  </tr>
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

      {/* SWC Port & RTE Mapping Table */}
      <h2 className="sched-section-title">{t('editor.sched.portsHeading')}</h2>
      <div className="eng-table-wrap">
        <table className="eng-table">
          <thead>
            <tr>
              <th scope="col" className="col-swc-name">
                {t('editor.sched.swcColumn')}
              </th>
              <th scope="col" className="col-port-name">
                {t('editor.sched.portColumn')}
              </th>
              <th scope="col" className="col-port-dir">
                {t('editor.overview.direction')}
              </th>
              <th scope="col">{t('editor.sched.boundObject')}</th>
              <th scope="col" className="col-port-runnable">
                Runnable
              </th>
              <th scope="col" className="col-port-jump">
                {t('editor.comm.routeAction')}
              </th>
            </tr>
          </thead>
          <tbody>
            {sched.ports.length ? (
              sched.ports.map((row) => (
                <tr key={row.id} data-port-row={row.id}>
                  <td className="mono cell-strong" title={row.swcName}>
                    <span className="cell-ellipsis">{row.swcName}</span>
                  </td>
                  <td className="mono" title={row.portName}>
                    <span className="cell-ellipsis">{row.portName}</span>
                  </td>
                  <td className="cell-nowrap">
                    <span className="role-tag role-purple">{row.direction}</span>
                  </td>
                  <td className="mono secondary" title={row.targetLabel}>
                    {row.targetLabel}
                  </td>
                  <td className="mono secondary" title={row.runnableName}>
                    {row.runnableName}
                  </td>
                  <td className="cell-nowrap">
                    <button
                      type="button"
                      className="ghost-button comm-locate-btn"
                      onClick={() => locatePortTarget(row)}
                    >
                      {t('action.locate')} →
                    </button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="empty-table-cell">
                  {t('editor.sched.noPorts')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <BatchBar controller={c} />
    </div>
  );
}
