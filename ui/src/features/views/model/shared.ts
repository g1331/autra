import type {
  ConfigurationChange,
  FieldDescriptor,
  IntegrationInspection,
  ObjectProjection,
  ProjectProjection,
  ReferenceCandidate,
  ReferenceState,
  ValueState,
} from '../../../ipc/types';
import type { Workbench } from '../../../app/useWorkbench';
import { areLexemesEquivalent } from '../../editing/valueEquivalence';

export type PlanDescription = NonNullable<IntegrationInspection['description']>;
export type FieldLookup = {
  byObject: Map<string, Map<string, FieldDescriptor>>;
  byObjectIdList: Map<string, FieldDescriptor[]>;
  byFieldId: Map<string, FieldDescriptor>;
  objectById: Map<string, ObjectProjection>;
  objectByPath: Map<string, ObjectProjection>;
  childrenByParent: Map<string, ObjectProjection[]>;
  referencesByObject: Map<string, Map<string, string[]>>;
};

export function shortDefName(definitionId: string | null | undefined): string {
  if (!definitionId) return '';
  return definitionId.split('#').pop()?.split('/').pop() ?? definitionId;
}

/** Builds fast O(1) lookup maps over the current ProjectProjection. */
export function indexProjection(projection: ProjectProjection | null): FieldLookup {
  const byObject = new Map<string, Map<string, FieldDescriptor>>();
  const byObjectIdList = new Map<string, FieldDescriptor[]>();
  const byFieldId = new Map<string, FieldDescriptor>();
  const objectById = new Map<string, ObjectProjection>();
  const objectByPath = new Map<string, ObjectProjection>();
  const childrenByParent = new Map<string, ObjectProjection[]>();
  const referencesByObject = new Map<string, Map<string, string[]>>();

  if (!projection) {
    return {
      byObject,
      byObjectIdList,
      byFieldId,
      objectById,
      objectByPath,
      childrenByParent,
      referencesByObject,
    };
  }

  for (const obj of projection.objects) {
    objectById.set(obj.objectId, obj);
    objectByPath.set(obj.path, obj);
    if (obj.parentId) {
      let list = childrenByParent.get(obj.parentId);
      if (!list) childrenByParent.set(obj.parentId, (list = []));
      list.push(obj);
    }
  }

  for (const field of projection.fields) {
    byFieldId.set(field.fieldId, field);
    let map = byObject.get(field.objectId);
    if (!map) byObject.set(field.objectId, (map = new Map()));
    const key = shortDefName(field.definitionId);
    if (!map.has(key)) map.set(key, field);

    let list = byObjectIdList.get(field.objectId);
    if (!list) byObjectIdList.set(field.objectId, (list = []));
    list.push(field);

    if (field.reference?.state === 'explicit') {
      let refMap = referencesByObject.get(field.objectId);
      if (!refMap) referencesByObject.set(field.objectId, (refMap = new Map()));
      let targets = refMap.get(key);
      if (!targets) refMap.set(key, (targets = []));
      if (field.reference.target?.kind === 'existing') {
        targets.push(field.reference.target.objectId);
      } else if (field.reference.rawPath) {
        const resolved = objectByPath.get(field.reference.rawPath);
        if (resolved) targets.push(resolved.objectId);
      }
    }
  }

  for (const edge of projection.references) {
    if (!edge.targetId) continue;
    const field = byFieldId.get(edge.fieldId);
    if (!field) continue;
    const key = shortDefName(field.definitionId);
    let refMap = referencesByObject.get(edge.objectId);
    if (!refMap) referencesByObject.set(edge.objectId, (refMap = new Map()));
    let targets = refMap.get(key);
    if (!targets) refMap.set(key, (targets = []));
    if (!targets.includes(edge.targetId)) targets.push(edge.targetId);
  }

  return {
    byObject,
    byObjectIdList,
    byFieldId,
    objectById,
    objectByPath,
    childrenByParent,
    referencesByObject,
  };
}

/** Finds a staged set-value/set-reference change for `fieldId` in the shared draft list. */
export function findStagedChange(changes: readonly ConfigurationChange[], fieldId: string) {
  return changes.find(
    (change): change is Extract<ConfigurationChange, { op: 'set-value' | 'set-reference' }> =>
      (change.op === 'set-value' || change.op === 'set-reference') &&
      change.field.kind === 'existing' &&
      change.field.fieldId === fieldId,
  );
}

/** Returns the live effective lexeme of a field, overlaying any uncommitted draft in `changes`. */
export function effectiveFieldLexeme(
  field: FieldDescriptor | null | undefined,
  changes: readonly ConfigurationChange[],
): string {
  if (!field) return '';
  const staged = findStagedChange(changes, field.fieldId);
  const value: ValueState = staged?.op === 'set-value' ? staged.value : field.current;
  if (value.state === 'explicit') return value.value.lexeme;
  return field.defaultValue?.lexeme ?? '';
}

/** Returns the live effective reference state of a field, overlaying uncommitted drafts. */
export function effectiveFieldReference(
  field: FieldDescriptor | null | undefined,
  changes: readonly ConfigurationChange[],
): ReferenceState | null {
  if (!field) return null;
  const staged = findStagedChange(changes, field.fieldId);
  return staged?.op === 'set-reference' ? staged.value : field.reference;
}

/**
 * Stages a value change into the single-source-of-truth workbench change list (`c.changes`).
 * Uses `changeId = field.fieldId`, matching `ContainerView` so edits stay 100% synced.
 */
export function stageFieldLexeme(
  controller: Pick<Workbench, 'busy' | 'stageChange' | 'discardChanges'>,
  field: FieldDescriptor,
  nextLexeme: string,
) {
  if (controller.busy || !field.writable || !field.kind) return;
  if (
    field.current.state === 'explicit' &&
    areLexemesEquivalent(field.kind, field.current.value.lexeme, nextLexeme)
  ) {
    controller.discardChanges(field.fieldId);
    return;
  }
  controller.stageChange({
    op: 'set-value',
    changeId: field.fieldId,
    field: { kind: 'existing', fieldId: field.fieldId },
    expected: field.current,
    value: {
      state: 'explicit',
      value: { kind: field.kind, lexeme: nextLexeme },
    },
  });
}

/**
 * Clears an optional field back to `{ state: 'absent' }` (or discards any staged value
 * when the committed state is already absent).
 */
export function clearFieldToAbsent(
  controller: Pick<Workbench, 'busy' | 'stageChange' | 'discardChanges'>,
  field: FieldDescriptor,
) {
  if (controller.busy || !field.writable || field.lowerMultiplicity > 0) return;
  if (field.current.state === 'absent') {
    controller.discardChanges(field.fieldId);
    return;
  }
  controller.stageChange({
    op: 'set-value',
    changeId: field.fieldId,
    field: { kind: 'existing', fieldId: field.fieldId },
    expected: field.current,
    value: { state: 'absent' },
  });
}

/** Stages a reference change into `c.changes` using `changeId = field.fieldId`. */
export function stageFieldReference(
  controller: Pick<Workbench, 'busy' | 'stageChange' | 'discardChanges'>,
  field: FieldDescriptor,
  candidate: ReferenceCandidate,
) {
  if (controller.busy || !field.writable) return;
  if (
    field.reference?.state === 'explicit' &&
    field.reference.target?.kind === 'existing' &&
    field.reference.target.objectId === candidate.targetId &&
    field.reference.dest === candidate.dest
  ) {
    controller.discardChanges(field.fieldId);
    return;
  }
  controller.stageChange({
    op: 'set-reference',
    changeId: field.fieldId,
    field: { kind: 'existing', fieldId: field.fieldId },
    expected: field.reference ?? { state: 'absent' },
    value: {
      state: 'explicit',
      rawPath: candidate.path,
      dest: candidate.dest,
      target: { kind: 'existing', objectId: candidate.targetId },
    },
  });
}

export function getField(
  lookup: FieldLookup,
  objectId: string | null | undefined,
  ...names: string[]
): FieldDescriptor | null {
  if (!objectId) return null;
  const map = lookup.byObject.get(objectId);
  if (!map) return null;
  for (const name of names) {
    const found = map.get(name);
    if (found) return found;
  }
  return null;
}

export function getFieldOnDescendant(
  lookup: FieldLookup,
  objectId: string | null | undefined,
  ...names: string[]
): FieldDescriptor | null {
  if (!objectId) return null;
  const direct = getField(lookup, objectId, ...names);
  if (direct) return direct;
  const queue = [...(lookup.childrenByParent.get(objectId) ?? [])];
  while (queue.length) {
    const cur = queue.shift()!;
    const hit = getField(lookup, cur.objectId, ...names);
    if (hit) return hit;
    const kids = lookup.childrenByParent.get(cur.objectId);
    if (kids) queue.push(...kids);
  }
  return null;
}

export function formatSecondsOrMs(raw: string): string {
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num) || num <= 0) return '—';
  // AUTOSAR ECUC timing parameters (ComTxModeTimePeriod, ComTimeout, CanTpN*, P2ServerMax) are always in seconds.
  const ms = Math.round(num * 1000);
  return `${ms} ms`;
}
