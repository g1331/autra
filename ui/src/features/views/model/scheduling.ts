import type {
  ConfigurationChange,
  FieldDescriptor,
  IntegrationInspection,
  ProjectProjection,
} from '../../../ipc/types';
import { moduleName } from '../../project/projectGroups';
import { parseNonNegativeInt } from '../bitLayout';
import type { CommFrameView, CommunicationModel, CommSignalView } from './communication';
import type { DiagnosticsModel } from './diagnostics';
import {
  effectiveFieldLexeme,
  findStagedChange,
  getField,
  getFieldOnDescendant,
  indexProjection,
  sameArrayOrBothEmpty,
  shortDefName,
} from './shared';

export type ScheduledTaskRow = {
  id: string;
  name: string;
  objectId: string | null;
  periodMs: number | null;
  priority: number | null;
  scheduleType: string;
  runnables: string[];
  isApplicationPeriodic: boolean;
  periodField: FieldDescriptor | null;
  periodUnit: 's' | 'ms';
  staged: boolean;
};

export type SwcPortMappingRow = {
  id: string;
  swcName: string;
  swcObjectId: string | null;
  portName: string;
  direction: 'R-Port' | 'P-Port' | 'Server' | 'Mode';
  targetKind: 'ComSignal' | 'DcmDid' | 'Mode' | 'Object';
  targetLabel: string;
  targetObjectId: string | null;
  targetFrameId: string | null;
  targetSignalId: string | null;
  targetChannelId: string | null;
  runnableName: string;
};

export type SchedulingModel = {
  osObjectId: string | null;
  rteObjectId: string | null;
  tickMs: number;
  windowMs: number;
  tasks: ScheduledTaskRow[];
  ports: SwcPortMappingRow[];
  swcNames: string[];
};

type SchedulingCacheEntry = {
  inspection: IntegrationInspection | null;
  changes: readonly ConfigurationChange[];
  commModel: CommunicationModel;
  diagModel: DiagnosticsModel;
  result: SchedulingModel;
};

const schedulingModelCache = new WeakMap<ProjectProjection, SchedulingCacheEntry>();

export function buildSchedulingModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  commModel: CommunicationModel,
  diagModel: DiagnosticsModel,
): SchedulingModel {
  if (!projection) {
    return {
      osObjectId: null,
      rteObjectId: null,
      tickMs: 1,
      windowMs: 40,
      tasks: [],
      ports: [],
      swcNames: [],
    };
  }
  const cached = schedulingModelCache.get(projection);
  if (
    cached &&
    cached.inspection === inspection &&
    sameArrayOrBothEmpty(cached.changes, changes) &&
    cached.commModel === commModel &&
    cached.diagModel === diagModel
  ) {
    return cached.result;
  }
  const result = computeSchedulingModel(projection, inspection, changes, commModel, diagModel);
  schedulingModelCache.set(projection, {
    inspection,
    changes,
    commModel,
    diagModel,
    result,
  });
  return result;
}

function computeSchedulingModel(
  projection: ProjectProjection,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  commModel: CommunicationModel,
  diagModel: DiagnosticsModel,
): SchedulingModel {
  const lookup = indexProjection(projection);
  const plan = inspection?.description ?? null;
  const schedule = plan?.schedule ?? null;

  const osModule = projection.objects.find(
    (obj) =>
      obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
      (moduleName(obj) === 'Os' || obj.shortName === 'Os'),
  );
  const rteModule = projection.objects.find(
    (obj) =>
      obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
      (moduleName(obj) === 'Rte' || obj.shortName === 'Rte'),
  );

  // Locate the real editable application period field (TIMING-EVENT#PERIOD with linkedEdit, or OsAlarmCycleTime)
  const linkedPeriodField =
    projection.fields.find(
      (f) => f.definitionId === 'TIMING-EVENT#PERIOD' && f.writable && Boolean(f.linkedEdit),
    ) ??
    projection.fields.find((f) => f.definitionId === 'TIMING-EVENT#PERIOD' && f.writable) ??
    null;

  const tasks: ScheduledTaskRow[] = [];

  if (schedule?.entities?.length) {
    // Group scheduled entities by (task + alarm / period) so each distinct periodic slot is clear
    const bySlot = new Map<
      string,
      {
        name: string;
        objectId: string | null;
        periodMs: number;
        priority: number | null;
        application: boolean;
        symbols: string[];
      }
    >();
    const taskShort = schedule.task?.split('/').at(-1) ?? schedule.task ?? 'Task_Ecu';
    for (const entity of schedule.entities) {
      const alarmShort = entity.alarm?.split('/').at(-1) ?? entity.osEvent?.split('/').at(-1) ?? '';
      const slotKey = `${taskShort}:${alarmShort}:${entity.application ? 'app' : 'bsw'}`;
      let slot = bySlot.get(slotKey);
      if (!slot) {
        const alarmObj = entity.alarm ? lookup.objectByPath.get(entity.alarm) : undefined;
        const taskObj = entity.task ? lookup.objectByPath.get(entity.task) : undefined;
        slot = {
          name: alarmShort ? `${taskShort} · ${alarmShort}` : taskShort,
          objectId: alarmObj?.objectId ?? taskObj?.objectId ?? null,
          periodMs: entity.periodMs,
          priority: schedule.taskPriority ?? null,
          application: entity.application,
          symbols: [],
        };
        bySlot.set(slotKey, slot);
      }
      if (entity.symbol && !slot.symbols.includes(entity.symbol)) slot.symbols.push(entity.symbol);
    }

    for (const [slotKey, slot] of bySlot.entries()) {
      const periodField = slot.application ? linkedPeriodField : null;
      let effectivePeriodMs: number | null = slot.periodMs;
      if (periodField) {
        const raw = effectiveFieldLexeme(periodField, changes);
        const parsed = Number.parseFloat(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          effectivePeriodMs = Math.round(parsed * 1000);
        }
      }
      tasks.push({
        id: slotKey,
        name: slot.name,
        objectId: slot.objectId,
        periodMs: effectivePeriodMs,
        priority: slot.priority,
        scheduleType: slot.application ? 'App · SC1' : 'BSW · SC1',
        runnables: slot.symbols,
        isApplicationPeriodic: slot.application,
        periodField,
        periodUnit: 's',
        staged: Boolean(periodField && findStagedChange(changes, periodField.fieldId)),
      });
    }
    tasks.sort(
      (a, b) => (a.periodMs ?? 9999) - (b.periodMs ?? 9999) || a.name.localeCompare(b.name),
    );
  } else {
    // Fallback: extract directly from ECUC OsTask & OsAlarm containers
    const alarmsByTask = new Map<string, { name: string; cycleMs: number | null }[]>();
    for (const obj of projection.objects) {
      if (shortDefName(obj.definitionId) !== 'OsAlarm') continue;
      const cycleField = getFieldOnDescendant(lookup, obj.objectId, 'OsAlarmCycleTime');
      const cycleVal = parseNonNegativeInt(effectiveFieldLexeme(cycleField, changes));
      const setEvChild = (lookup.childrenByParent.get(obj.objectId) ?? [])
        .flatMap((c) => [c, ...(lookup.childrenByParent.get(c.objectId) ?? [])])
        .find((c) => shortDefName(c.definitionId) === 'OsAlarmSetEvent');
      const taskId = setEvChild
        ? lookup.referencesByObject.get(setEvChild.objectId)?.get('OsAlarmSetEventTaskRef')?.[0]
        : null;
      if (taskId) {
        let list = alarmsByTask.get(taskId);
        if (!list) alarmsByTask.set(taskId, (list = []));
        list.push({ name: obj.shortName, cycleMs: cycleVal });
      }
    }
    for (const obj of projection.objects) {
      if (shortDefName(obj.definitionId) !== 'OsTask') continue;
      const prio = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'OsTaskPriority'), changes),
      );
      const sched =
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'OsTaskSchedule'), changes) || 'FULL';
      const alarms = alarmsByTask.get(obj.objectId) ?? [];
      tasks.push({
        id: obj.objectId,
        name: obj.shortName,
        objectId: obj.objectId,
        periodMs: alarms[0]?.cycleMs ?? null,
        priority: prio,
        scheduleType: `${sched} · SC1`,
        runnables: alarms.map((a) => `${a.name}${a.cycleMs ? ` (${a.cycleMs} ms)` : ''}`),
        isApplicationPeriodic: Boolean(linkedPeriodField),
        periodField: linkedPeriodField,
        periodUnit: 's',
        staged: Boolean(linkedPeriodField && findStagedChange(changes, linkedPeriodField.fieldId)),
      });
    }
  }

  // Build SWC port mappings
  const signalLookupByPort = new Map<string, { frame: CommFrameView; signal: CommSignalView }>();
  for (const frame of commModel.frames) {
    for (const sig of frame.signals) {
      if (sig.port) signalLookupByPort.set(sig.port, { frame, signal: sig });
    }
  }

  const ports: SwcPortMappingRow[] = [];
  const swcNames: string[] = [];
  const seenSwc = new Set<string>();

  if (plan?.composition?.components?.length) {
    for (const comp of plan.composition.components) {
      const swcName =
        comp.component?.split('/').at(-1) ??
        comp.instance?.split('/').at(-1) ??
        comp.component ??
        'SWC';
      if (!seenSwc.has(swcName)) {
        seenSwc.add(swcName);
        swcNames.push(swcName);
      }
      const swcObj = comp.component ? lookup.objectByPath.get(comp.component) : undefined;

      for (const dp of comp.dataPorts ?? []) {
        const hit =
          signalLookupByPort.get(dp.path) ??
          signalLookupByPort.get(`${comp.component}/${dp.name}`) ??
          commModel.frames
            .flatMap((frame) => frame.signals.map((signal) => ({ frame, signal })))
            .find((pair) => pair.signal.port?.endsWith(`/${dp.name}`));
        ports.push({
          id: `${comp.instance}:${dp.name}`,
          swcName,
          swcObjectId: swcObj?.objectId ?? null,
          portName: dp.name,
          direction: dp.read ? 'R-Port' : 'P-Port',
          targetKind: hit ? 'ComSignal' : 'Object',
          targetLabel: hit
            ? `${hit.frame.name}.${hit.signal.name} (Bit ${hit.signal.startBit})`
            : `${dp.elementName} (${dp.cType})`,
          targetObjectId: hit?.signal.objectId ?? swcObj?.objectId ?? null,
          targetFrameId: hit?.frame.id ?? null,
          targetSignalId: hit?.signal.id ?? null,
          targetChannelId: hit?.frame.channelId ?? null,
          runnableName: dp.runnable?.split('/').at(-1) ?? dp.runnable ?? '—',
        });
      }

      for (const op of comp.operations ?? []) {
        const isDiagOp =
          (op.interface ?? '').toLowerCase().includes('data') ||
          (op.port ?? '').toLowerCase().includes('did') ||
          Boolean(plan.diagnostic && plan.diagnostic.clientPort?.endsWith(`/${op.port}`));
        const firstDid = diagModel.dids[0] ?? null;
        ports.push({
          id: `${comp.instance}:op:${op.port}:${op.operation}`,
          swcName,
          swcObjectId: swcObj?.objectId ?? null,
          portName: `${op.port}.${op.operation}`,
          direction: 'Server',
          targetKind: isDiagOp && firstDid ? 'DcmDid' : 'Object',
          targetLabel:
            isDiagOp && firstDid
              ? `DID ${firstDid.hexDisplay} (${firstDid.name})`
              : `${op.interface?.split('/').at(-1) ?? op.interface ?? ''}`,
          targetObjectId: isDiagOp && firstDid ? firstDid.objectId : (swcObj?.objectId ?? null),
          targetFrameId: null,
          targetSignalId: null,
          targetChannelId: null,
          runnableName: op.runnable?.split('/').at(-1) ?? op.runnable ?? '—',
        });
      }
    }
  } else {
    for (const obj of projection.objects) {
      if (obj.kind !== 'APPLICATION-SW-COMPONENT-TYPE') continue;
      if (!seenSwc.has(obj.shortName)) {
        seenSwc.add(obj.shortName);
        swcNames.push(obj.shortName);
      }
      const kids = lookup.childrenByParent.get(obj.objectId) ?? [];
      for (const kid of kids) {
        if (kid.kind !== 'P-PORT-PROTOTYPE' && kid.kind !== 'R-PORT-PROTOTYPE') continue;
        ports.push({
          id: kid.objectId,
          swcName: obj.shortName,
          swcObjectId: obj.objectId,
          portName: kid.shortName,
          direction: kid.kind === 'R-PORT-PROTOTYPE' ? 'R-Port' : 'P-Port',
          targetKind: 'Object',
          targetLabel: kid.path,
          targetObjectId: kid.objectId,
          targetFrameId: null,
          targetSignalId: null,
          targetChannelId: null,
          runnableName: '—',
        });
      }
    }
  }

  const maxPeriod = tasks.reduce((max, t) => Math.max(max, t.periodMs ?? 0), 0);
  const windowMs = maxPeriod > 40 ? Math.min(200, Math.ceil(maxPeriod / 10) * 10 * 2) : 40;

  return {
    osObjectId: osModule?.objectId ?? null,
    rteObjectId: rteModule?.objectId ?? null,
    tickMs: schedule?.counterTickMs ?? 1,
    windowMs,
    tasks,
    ports,
    swcNames,
  };
}
