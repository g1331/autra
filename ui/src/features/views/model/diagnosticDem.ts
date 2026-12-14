import type {
  ConfigurationChange,
  FieldDescriptor,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import { formatHexIdentifier, parseNonNegativeInt } from '../bitLayout';
import { effectiveFieldLexeme, findStagedChange, getField, shortDefName } from './shared';
import type { FieldLookup, PlanDescription } from './shared';

export type DiagnosticDemEventView = {
  id: string;
  objectId: string;
  path: string;
  eventId: number | null;
  name: string;
  dtcHex: string;
  dtcRaw: string;
  dtcField: FieldDescriptor | null;
  dtcObjectId: string | null;
  confirmationThreshold: string;
  confirmationField: FieldDescriptor | null;
  debounceKind: 'counter' | 'monitor' | 'unknown';
  debounceSummary: string;
  storageStrategy: string;
  storageStrategyField: FieldDescriptor | null;
  cycleLabel: string;
  conditionLabel: string;
  staged: boolean;
};

export type DiagnosticDemCycleOption = {
  objectId: string;
  path: string;
  name: string;
  id: number | null;
  label: string;
};

export type DiagnosticDemEnableGroupOption = {
  objectId: string;
  path: string;
  name: string;
  label: string;
};

export type DiagnosticDemModel = {
  available: boolean;
  hasConfigSet: boolean;
  moduleObjectId: string | null;
  statusMaskHex: string;
  maxPrimaryEntries: number | null;
  dtcCount: number;
  cyclesSummary: string;
  conditionsSummary: string;
  cycles: DiagnosticDemCycleOption[];
  enableGroups: DiagnosticDemEnableGroupOption[];
  nvmBlockId: number | null;
  nvmBlockName: string | null;
  nvmBlockObjectId: string | null;
  nvmBlockLength: number | null;
  events: DiagnosticDemEventView[];
};

export function buildDiagnosticDem(
  projection: ProjectProjection,
  lookup: FieldLookup,
  changes: readonly ConfigurationChange[],
  plan: PlanDescription | null,
  demModule: ObjectProjection | undefined,
): DiagnosticDemModel {
  let demPrimaryNvmBlockObjId: string | null = null;
  let demPrimaryNvmBlockId: number | null = null;
  let demPrimaryNvmBlockName: string | null = null;
  let demPrimaryNvmBlockLength: number | null = null;

  let hasConfigSet = false;
  let demMaskHex = '—';
  let demMaxEntries: number | null = null;
  const demCycleLabels = new Map<string, string>();
  const demCycleSummaryList: string[] = [];
  const demCycles: DiagnosticDemCycleOption[] = [];
  const demCondLabels = new Map<string, string>();
  const demCondSummaryList: string[] = [];
  const demCondGroupLabels = new Map<string, string>();
  const demEnableGroups: DiagnosticDemEnableGroupOption[] = [];
  const demDebounceClassSummary = new Map<string, string>();

  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'DemConfigSet') {
      hasConfigSet = true;
    } else if (defTail === 'DemPrimaryMemory') {
      const mask = parseNonNegativeInt(
        effectiveFieldLexeme(
          getField(lookup, obj.objectId, 'DemDtcStatusAvailabilityMask'),
          changes,
        ),
      );
      if (mask !== null) demMaskHex = formatHexIdentifier(mask, 2);
      demMaxEntries = parseNonNegativeInt(
        effectiveFieldLexeme(
          getField(lookup, obj.objectId, 'DemMaxNumberEventEntryPrimary'),
          changes,
        ),
      );
    } else if (defTail === 'DemOperationCycle') {
      const id = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemOperationCycleId'), changes),
      );
      const short = id !== null ? `C#${id}` : obj.shortName;
      const fullLabel = id !== null ? `Cycle #${id} (${obj.shortName})` : obj.shortName;
      demCycleLabels.set(obj.objectId, short);
      demCycleSummaryList.push(fullLabel);
      demCycles.push({
        objectId: obj.objectId,
        path: obj.path,
        name: obj.shortName,
        id,
        label: fullLabel,
      });
    } else if (defTail === 'DemEnableCondition') {
      const id = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemEnableConditionId'), changes),
      );
      const st = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemEnableConditionStatus'),
        changes,
      ).toLowerCase();
      const on = st === 'true' || st === '1';
      demCondLabels.set(obj.objectId, id !== null ? `E#${id}` : obj.shortName);
      demCondSummaryList.push(id !== null ? `Cond #${id} (${on ? 'ON' : 'OFF'})` : obj.shortName);
    } else if (defTail === 'DemNvRamBlockId') {
      const refId = lookup.referencesByObject.get(obj.objectId)?.get('DemNvRamBlockIdRef')?.[0];
      if (refId) {
        demPrimaryNvmBlockObjId = refId;
        const blkObj = lookup.objectById.get(refId);
        demPrimaryNvmBlockName = blkObj?.shortName ?? null;
        demPrimaryNvmBlockId = parseNonNegativeInt(
          effectiveFieldLexeme(getField(lookup, refId, 'NvMNvramBlockIdentifier'), changes),
        );
        demPrimaryNvmBlockLength = parseNonNegativeInt(
          effectiveFieldLexeme(getField(lookup, refId, 'NvMNvBlockLength'), changes),
        );
      }
    } else if (defTail === 'DemDebounceCounterBasedClass') {
      const f = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterFailedThreshold'),
        changes,
      );
      const p = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterPassedThreshold'),
        changes,
      );
      const inc = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterIncrementStepSize'),
        changes,
      );
      const dec = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterDecrementStepSize'),
        changes,
      );
      demDebounceClassSummary.set(
        obj.objectId,
        `Counter F:+${f || '?'} / P:${p || '?'} (+${inc || '1'}/-${dec || '1'})`,
      );
    }
  }
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DemEnableConditionGroup') continue;
    const refs = lookup.referencesByObject.get(obj.objectId)?.get('DemEnableConditionRef') ?? [];
    const labels = refs
      .map((r) => demCondLabels.get(r) ?? lookup.objectById.get(r)?.shortName)
      .filter((x): x is string => Boolean(x));
    const label = labels.length ? labels.join(',') : obj.shortName;
    demCondGroupLabels.set(obj.objectId, label);
    demEnableGroups.push({
      objectId: obj.objectId,
      path: obj.path,
      name: obj.shortName,
      label: labels.length ? `${obj.shortName} (${label})` : obj.shortName,
    });
  }

  const demEvents: DiagnosticDemEventView[] = [];
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DemEventParameter') continue;
    const eventId = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemEventId'), changes),
    );
    const confirmationField = getField(lookup, obj.objectId, 'DemEventConfirmationThreshold');
    const confirmationThreshold = effectiveFieldLexeme(confirmationField, changes) || '1';
    const dtcRefId = lookup.referencesByObject.get(obj.objectId)?.get('DemDTCRef')?.[0] ?? null;
    const dtcField = dtcRefId ? getField(lookup, dtcRefId, 'DemDtcValue') : null;
    const dtcRaw = effectiveFieldLexeme(dtcField, changes);
    const dtcHex = dtcRaw ? formatHexIdentifier(dtcRaw, 6) : '—';
    const storageStrategyField = dtcRefId
      ? getField(lookup, dtcRefId, 'DemNvStorageStrategy')
      : null;
    const storageStrategy = effectiveFieldLexeme(storageStrategyField, changes) || '';

    const cycleRefId = lookup.referencesByObject
      .get(obj.objectId)
      ?.get('DemOperationCycleRef')?.[0];
    const cycleLabel = cycleRefId
      ? (demCycleLabels.get(cycleRefId) ?? lookup.objectById.get(cycleRefId)?.shortName ?? '—')
      : '—';
    const condGroupId = lookup.referencesByObject
      .get(obj.objectId)
      ?.get('DemEnableConditionGroupRef')?.[0];
    const conditionLabel = condGroupId
      ? (demCondGroupLabels.get(condGroupId) ??
        lookup.objectById.get(condGroupId)?.shortName ??
        '—')
      : '';

    // Inspect debounce descendant
    let debounceKind: 'counter' | 'monitor' | 'unknown' = 'unknown';
    let debounceSummary = '—';
    const queue = [...(lookup.childrenByParent.get(obj.objectId) ?? [])];
    while (queue.length) {
      const cur = queue.shift()!;
      const cDef = shortDefName(cur.definitionId);
      if (cDef === 'DemDebounceMonitorInternal') {
        debounceKind = 'monitor';
        debounceSummary = 'MonitorInternal';
        break;
      }
      if (cDef === 'DemDebounceCounterBased') {
        debounceKind = 'counter';
        const clsId = lookup.referencesByObject
          .get(cur.objectId)
          ?.get('DemDebounceCounterBasedClassRef')?.[0];
        debounceSummary = (clsId ? demDebounceClassSummary.get(clsId) : null) ?? 'CounterBased';
        break;
      }
      const kids = lookup.childrenByParent.get(cur.objectId);
      if (kids) queue.push(...kids);
    }

    const staged = [confirmationField, dtcField, storageStrategyField].some((f) =>
      Boolean(f && findStagedChange(changes, f.fieldId)),
    );
    demEvents.push({
      id: obj.objectId,
      objectId: obj.objectId,
      path: obj.path,
      eventId,
      name: obj.shortName,
      dtcHex,
      dtcRaw,
      dtcField,
      dtcObjectId: dtcRefId,
      confirmationThreshold,
      confirmationField,
      debounceKind,
      debounceSummary,
      storageStrategy,
      storageStrategyField,
      cycleLabel,
      conditionLabel,
      staged,
    });
  }
  demEvents.sort((a, b) => (a.eventId ?? 9999) - (b.eventId ?? 9999));

  const demAvailable = Boolean(demModule || plan?.dem || demEvents.length);
  if (demAvailable && demMaskHex === '—' && plan?.dem) {
    demMaskHex = formatHexIdentifier(plan.dem.statusMask, 2);
  }
  return {
    available: demAvailable,
    hasConfigSet,
    moduleObjectId: demModule?.objectId ?? null,
    statusMaskHex: demMaskHex,
    maxPrimaryEntries: demMaxEntries,
    dtcCount: demEvents.filter((e) => e.dtcHex !== '—').length,
    cyclesSummary: demCycleSummaryList.length
      ? demCycleSummaryList.join(', ')
      : plan?.dem?.cycles.map((c) => `Cycle #${c}`).join(', ') || '—',
    conditionsSummary: demCondSummaryList.length
      ? demCondSummaryList.join(', ')
      : plan?.dem?.conditions
          .map((c) => `Cond #${c.id} (${c.initial ? 'ON' : 'OFF'})`)
          .join(', ') || '—',
    cycles: demCycles,
    enableGroups: demEnableGroups,
    nvmBlockId: demPrimaryNvmBlockId ?? plan?.dem?.blockId ?? null,
    nvmBlockName: demPrimaryNvmBlockName,
    nvmBlockObjectId: demPrimaryNvmBlockObjId,
    nvmBlockLength: demPrimaryNvmBlockLength,
    events: demEvents,
  };
}
