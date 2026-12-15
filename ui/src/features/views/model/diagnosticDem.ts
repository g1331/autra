import type {
  ConfigurationChange,
  FieldDescriptor,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import { formatHexIdentifier, parseNonNegativeInt } from '../bitLayout';
import { effectiveFieldLexeme, findStagedChange, getField, shortDefName } from './shared';
import type { FieldLookup, PlanDescription } from './shared';

export type DiagnosticDemFreezeFrameDid = {
  did: number;
  hex: string;
  name: string;
  byteLength: number | null;
};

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
  agingThreshold: number | null;
  agingCycleLabel: string | null;
  freezeFrameRecords: number[];
  freezeFrameDids: DiagnosticDemFreezeFrameDid[];
  expectedNvmBytes: number;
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
  expectedNvmBytes: number;
  snapshotServiceEnabled: boolean;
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
  const dcmDidNameById = new Map<number, string>();
  const demDataElemSizeById = new Map<string, number>();
  const demDidClassById = new Map<string, DiagnosticDemFreezeFrameDid>();
  const demFfRecordNumById = new Map<string, number>();
  const demFfClassDidsById = new Map<string, DiagnosticDemFreezeFrameDid[]>();
  const demFfRecNumListById = new Map<string, number[]>();
  let snapshotServiceEnabled = false;

  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'DcmDspDid') {
      const id = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspDidIdentifier'), changes),
      );
      if (id !== null && !dcmDidNameById.has(id)) {
        dcmDidNameById.set(id, obj.shortName);
      }
    } else if (defTail === 'DcmDsdService') {
      const sid = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDsdSidTabServiceId'), changes),
      );
      const usedLex = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DcmDsdServiceUsed'),
        changes,
      ).toLowerCase();
      if (sid === 0x19 && usedLex !== 'false' && usedLex !== '0') {
        const subChildren = lookup.childrenByParent.get(obj.objectId) ?? [];
        for (const sub of subChildren) {
          if (shortDefName(sub.definitionId) !== 'DcmDsdSubService') continue;
          const subId = parseNonNegativeInt(
            effectiveFieldLexeme(getField(lookup, sub.objectId, 'DcmDsdSubServiceId'), changes),
          );
          const subUsed = effectiveFieldLexeme(
            getField(lookup, sub.objectId, 'DcmDsdSubServiceUsed'),
            changes,
          ).toLowerCase();
          if (subId === 0x04 && subUsed !== 'false' && subUsed !== '0') {
            snapshotServiceEnabled = true;
          }
        }
      }
    } else if (defTail === 'DemExternalCSDataElementClass') {
      const len = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemDataElementArraySize'), changes),
      );
      if (len !== null && len > 0) {
        demDataElemSizeById.set(obj.objectId, len);
      }
    } else if (defTail === 'DemFreezeFrameRecordClass') {
      const recNum = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemFreezeFrameRecordNumber'), changes),
      );
      if (recNum !== null && recNum >= 1 && recNum <= 254) {
        demFfRecordNumById.set(obj.objectId, recNum);
      }
    } else if (defTail === 'DemConfigSet') {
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
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'DemDidClass') {
      const didId = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemDidIdentifier'), changes),
      );
      if (didId === null) continue;
      const elemRef = lookup.referencesByObject
        .get(obj.objectId)
        ?.get('DemDidDataElementClassRef')?.[0];
      const byteLength = elemRef ? (demDataElemSizeById.get(elemRef) ?? null) : null;
      demDidClassById.set(obj.objectId, {
        did: didId,
        hex: formatHexIdentifier(didId, 4),
        name: dcmDidNameById.get(didId) ?? obj.shortName,
        byteLength,
      });
    } else if (defTail === 'DemFreezeFrameRecNumClass') {
      const recRefs =
        lookup.referencesByObject.get(obj.objectId)?.get('DemFreezeFrameRecordClassRef') ?? [];
      const recNums: number[] = [];
      for (const ref of recRefs) {
        const recNum = demFfRecordNumById.get(ref);
        if (recNum !== undefined && !recNums.includes(recNum)) {
          recNums.push(recNum);
        }
      }
      demFfRecNumListById.set(obj.objectId, recNums);
    }
  }
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DemFreezeFrameClass') continue;
    const didRefs = lookup.referencesByObject.get(obj.objectId)?.get('DemDidClassRef') ?? [];
    const dids: DiagnosticDemFreezeFrameDid[] = [];
    for (const ref of didRefs) {
      const did = demDidClassById.get(ref);
      if (did && !dids.some((item) => item.did === did.did)) {
        dids.push(did);
      }
    }
    demFfClassDidsById.set(obj.objectId, dids);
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

    const dtcAttrsId = dtcRefId
      ? (lookup.referencesByObject.get(dtcRefId)?.get('DemDTCAttributesRef')?.[0] ?? null)
      : null;
    const agingThreshold = dtcAttrsId
      ? parseNonNegativeInt(
          effectiveFieldLexeme(
            getField(lookup, dtcAttrsId, 'DemAgingCycleCounterThreshold'),
            changes,
          ),
        )
      : null;
    const agingCycleRefId = dtcAttrsId
      ? (lookup.referencesByObject.get(dtcAttrsId)?.get('DemAgingCycleRef')?.[0] ?? null)
      : null;
    const agingCycleLabel = agingCycleRefId
      ? (demCycleLabels.get(agingCycleRefId) ??
        lookup.objectById.get(agingCycleRefId)?.shortName ??
        null)
      : null;
    const ffRecNumClassId = dtcAttrsId
      ? (lookup.referencesByObject.get(dtcAttrsId)?.get('DemFreezeFrameRecNumClassRef')?.[0] ??
        null)
      : null;
    const ffClassId = dtcAttrsId
      ? (lookup.referencesByObject.get(dtcAttrsId)?.get('DemFreezeFrameClassRef')?.[0] ?? null)
      : null;
    const freezeFrameRecords = ffRecNumClassId
      ? (demFfRecNumListById.get(ffRecNumClassId) ?? [])
      : [];
    const freezeFrameDids = ffClassId ? (demFfClassDidsById.get(ffClassId) ?? []) : [];
    const frameBytes =
      freezeFrameDids.length > 0 && freezeFrameDids.every((d) => d.byteLength !== null)
        ? 2 + freezeFrameDids.reduce((sum, d) => sum + 2 + (d.byteLength ?? 0), 0)
        : 0;
    const expectedNvmBytes =
      2 +
      (agingThreshold !== null && agingThreshold > 0 ? 1 : 0) +
      freezeFrameRecords.length * frameBytes;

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
      agingThreshold: agingThreshold !== null && agingThreshold > 0 ? agingThreshold : null,
      agingCycleLabel,
      freezeFrameRecords,
      freezeFrameDids,
      expectedNvmBytes,
      staged,
    });
  }
  demEvents.sort((a, b) => (a.eventId ?? 9999) - (b.eventId ?? 9999));

  const demAvailable = Boolean(demModule || plan?.dem || demEvents.length);
  if (demAvailable && demMaskHex === '—' && plan?.dem) {
    demMaskHex = formatHexIdentifier(plan.dem.statusMask, 2);
  }
  const expectedNvmBytes = demEvents.reduce((sum, ev) => sum + ev.expectedNvmBytes, 0);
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
    expectedNvmBytes,
    snapshotServiceEnabled,
    events: demEvents,
  };
}
