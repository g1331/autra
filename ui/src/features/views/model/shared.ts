import type {
  ConfigurationChange,
  ConfigurationDiagnostic,
  FieldDescriptor,
  InstanceDefinitionOption,
  InstanceDefinitionTemplate,
  IntegrationInspection,
  ObjectProjection,
  ProjectProjection,
  ReferenceCandidate,
  ReferenceEdge,
  ReferenceState,
  ReferenceTarget,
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
  referencesByNodeId: Map<string, ReferenceEdge[]>;
  diagnosticsByFieldId: Map<string, ConfigurationDiagnostic[]>;
  legacyCandidatesByFieldId: Map<string, ReferenceCandidate[]>;
  legacyInstanceDefsByParentId: Map<string, InstanceDefinitionOption[]>;
};

const shortDefNameCache = new Map<string, string>();
const MAX_SHORT_DEF_CACHE = 4096;

export function shortDefName(definitionId: string | null | undefined): string {
  if (!definitionId) return '';
  const cached = shortDefNameCache.get(definitionId);
  if (cached !== undefined) return cached;
  const hash = definitionId.lastIndexOf('#');
  const slash = definitionId.lastIndexOf('/');
  const cut = hash > slash ? hash : slash;
  const short = cut >= 0 ? definitionId.slice(cut + 1) : definitionId;
  if (shortDefNameCache.size >= MAX_SHORT_DEF_CACHE) {
    shortDefNameCache.clear();
  }
  shortDefNameCache.set(definitionId, short);
  return short;
}

export function sameArrayOrBothEmpty<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === 0 && b.length === 0);
}

const projectionIndexCache = new WeakMap<ProjectProjection, FieldLookup>();

function emptyFieldLookup(): FieldLookup {
  return {
    byObject: new Map(),
    byObjectIdList: new Map(),
    byFieldId: new Map(),
    objectById: new Map(),
    objectByPath: new Map(),
    childrenByParent: new Map(),
    referencesByObject: new Map(),
    referencesByNodeId: new Map(),
    diagnosticsByFieldId: new Map(),
    legacyCandidatesByFieldId: new Map(),
    legacyInstanceDefsByParentId: new Map(),
  };
}

const ASYNC_INDEX_FIELD_THRESHOLD = 500;
const ASYNC_INDEX_CHUNK_SIZE = 512;
const DEFAULT_INDEX_BUDGET_MS = 8;

export interface AsyncIndexOptions {
  /** Max synchronous slice duration in ms before yielding a macrotask (default 12 ms). */
  budgetMs?: number;
  /** Optional cancellation check polled between slices. */
  isCancelled?: () => boolean;
}

function indexNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function indexYieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

type IndexAccumulator = {
  byObject: Map<string, Map<string, FieldDescriptor>>;
  byObjectIdList: Map<string, FieldDescriptor[]>;
  byFieldId: Map<string, FieldDescriptor>;
  objectById: Map<string, ObjectProjection>;
  objectByPath: Map<string, ObjectProjection>;
  childrenByParent: Map<string, ObjectProjection[]>;
  referencesByObject: Map<string, Map<string, string[]>>;
};

function createIndexAccumulator(projection: ProjectProjection): IndexAccumulator {
  const objectById = new Map<string, ObjectProjection>();
  const objectByPath = new Map<string, ObjectProjection>();
  const childrenByParent = new Map<string, ObjectProjection[]>();

  const objects = projection.objects ?? [];
  for (let i = 0; i < objects.length; i += 1) {
    const obj = objects[i];
    objectById.set(obj.objectId, obj);
    objectByPath.set(obj.path, obj);
    if (obj.parentId) {
      let list = childrenByParent.get(obj.parentId);
      if (!list) {
        list = [];
        childrenByParent.set(obj.parentId, list);
      }
      list.push(obj);
    }
  }

  return {
    byObject: new Map(),
    byObjectIdList: new Map(),
    byFieldId: new Map(),
    objectById,
    objectByPath,
    childrenByParent,
    referencesByObject: new Map(),
  };
}

function indexFieldRange(
  acc: IndexAccumulator,
  fields: readonly FieldDescriptor[],
  startIdx: number,
  endIdx: number,
): void {
  const { byObject, byObjectIdList, byFieldId, objectByPath, referencesByObject } = acc;
  for (let i = startIdx; i < endIdx; i += 1) {
    const field = fields[i];
    byFieldId.set(field.fieldId, field);
    let map = byObject.get(field.objectId);
    if (!map) {
      map = new Map();
      byObject.set(field.objectId, map);
    }
    const key = shortDefName(field.definitionId);
    if (!map.has(key)) map.set(key, field);

    let list = byObjectIdList.get(field.objectId);
    if (!list) {
      list = [];
      byObjectIdList.set(field.objectId, list);
    }
    list.push(field);

    const ref = field.reference;
    if (ref?.state === 'explicit') {
      let targetId: string | undefined;
      if (ref.target?.kind === 'existing') {
        targetId = ref.target.objectId;
      } else if (ref.rawPath) {
        targetId = objectByPath.get(ref.rawPath)?.objectId;
      }
      let refMap = referencesByObject.get(field.objectId);
      if (!refMap) {
        refMap = new Map();
        referencesByObject.set(field.objectId, refMap);
      }
      let targets = refMap.get(key);
      if (!targets) {
        targets = [];
        refMap.set(key, targets);
      }
      if (targetId) targets.push(targetId);
    }
  }
}

function finalizeProjectionIndex(
  projection: ProjectProjection,
  acc: IndexAccumulator,
): FieldLookup {
  const {
    byObject,
    byObjectIdList,
    byFieldId,
    objectById,
    objectByPath,
    childrenByParent,
    referencesByObject,
  } = acc;
  const diagnosticsByFieldId = new Map<string, ConfigurationDiagnostic[]>();
  const legacyCandidatesByFieldId = new Map<string, ReferenceCandidate[]>();
  const legacyInstanceDefsByParentId = new Map<string, InstanceDefinitionOption[]>();

  // Only supplement `referencesByObject` from `projection.references` when an edge carries
  // a `targetId` not already resolved by `field.reference` (avoids scanning thousands of
  // 1-to-1 field-derived edges during initial load).
  const edges = projection.references ?? [];
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (!edge.targetId) continue;
    const field = byFieldId.get(edge.fieldId);
    if (!field) continue;
    const ref = field.reference;
    if (
      ref?.state === 'explicit' &&
      ref.target?.kind === 'existing' &&
      ref.target.objectId === edge.targetId
    ) {
      continue;
    }
    const key = shortDefName(field.definitionId);
    let refMap = referencesByObject.get(edge.objectId);
    if (!refMap) {
      refMap = new Map();
      referencesByObject.set(edge.objectId, refMap);
    }
    let targets = refMap.get(key);
    if (!targets) {
      targets = [];
      refMap.set(key, targets);
    }
    if (!targets.includes(edge.targetId)) targets.push(edge.targetId);
  }

  for (const issue of projection.diagnostics ?? []) {
    if (!issue.fieldId) continue;
    let list = diagnosticsByFieldId.get(issue.fieldId);
    if (!list) diagnosticsByFieldId.set(issue.fieldId, (list = []));
    list.push(issue);
  }

  for (const candidate of projection.referenceCandidates ?? []) {
    let list = legacyCandidatesByFieldId.get(candidate.fieldId);
    if (!list) legacyCandidatesByFieldId.set(candidate.fieldId, (list = []));
    list.push(candidate);
  }

  for (const option of projection.instanceDefinitions ?? []) {
    let list = legacyInstanceDefsByParentId.get(option.parentId);
    if (!list) legacyInstanceDefsByParentId.set(option.parentId, (list = []));
    list.push(option);
  }

  // Lazily materialize `referencesByNodeId` on first access (used by References inspector
  // and fallback extract-channel resolution when integration plan is absent).
  let cachedReferencesByNodeId: Map<string, ReferenceEdge[]> | null = null;
  const result: FieldLookup = {
    byObject,
    byObjectIdList,
    byFieldId,
    objectById,
    objectByPath,
    childrenByParent,
    referencesByObject,
    get referencesByNodeId() {
      if (cachedReferencesByNodeId === null) {
        const byNode = new Map<string, ReferenceEdge[]>();
        for (let i = 0; i < edges.length; i += 1) {
          const edge = edges[i];
          let outList = byNode.get(edge.objectId);
          if (!outList) {
            outList = [];
            byNode.set(edge.objectId, outList);
          }
          outList.push(edge);
          if (edge.targetId && edge.targetId !== edge.objectId) {
            let inList = byNode.get(edge.targetId);
            if (!inList) {
              inList = [];
              byNode.set(edge.targetId, inList);
            }
            inList.push(edge);
          }
        }
        cachedReferencesByNodeId = byNode;
      }
      return cachedReferencesByNodeId;
    },
    diagnosticsByFieldId,
    legacyCandidatesByFieldId,
    legacyInstanceDefsByParentId,
  };
  projectionIndexCache.set(projection, result);
  return result;
}

/** Builds fast O(1) lookup maps over the current ProjectProjection (cached per projection ref). */
export function indexProjection(projection: ProjectProjection | null): FieldLookup {
  if (!projection) return emptyFieldLookup();
  const cached = projectionIndexCache.get(projection);
  if (cached) return cached;

  const acc = createIndexAccumulator(projection);
  const fields = projection.fields ?? [];
  indexFieldRange(acc, fields, 0, fields.length);
  return finalizeProjectionIndex(projection, acc);
}

/**
 * Time-sliced async pre-indexing for large projections (`>= 500` fields).
 * Populates `projectionIndexCache` before React commits so `buildCommunicationModel`
 * and `pruneSelectionForProjection` hit the cached `FieldLookup` in O(1).
 */
export async function indexProjectionAsync(
  projection: ProjectProjection | null,
  options?: AsyncIndexOptions,
): Promise<FieldLookup> {
  if (!projection) return emptyFieldLookup();
  const cached = projectionIndexCache.get(projection);
  if (cached) return cached;

  const fields = projection.fields ?? [];
  if (fields.length < ASYNC_INDEX_FIELD_THRESHOLD) {
    return indexProjection(projection);
  }

  const budgetMs = Math.max(2, options?.budgetMs ?? DEFAULT_INDEX_BUDGET_MS);
  const isCancelled = options?.isCancelled;

  let sliceStart = indexNowMs();
  const acc = createIndexAccumulator(projection);

  for (let i = 0; i < fields.length; i += ASYNC_INDEX_CHUNK_SIZE) {
    if (i > 0 && indexNowMs() - sliceStart >= budgetMs) {
      await indexYieldMacrotask();
      if (isCancelled?.()) return emptyFieldLookup();
      sliceStart = indexNowMs();
    }
    const end = Math.min(i + ASYNC_INDEX_CHUNK_SIZE, fields.length);
    indexFieldRange(acc, fields, i, end);
  }

  if (indexNowMs() - sliceStart >= budgetMs) {
    await indexYieldMacrotask();
    if (isCancelled?.()) return emptyFieldLookup();
  }

  const result = finalizeProjectionIndex(projection, acc);
  await indexYieldMacrotask();
  return result;
}

const emptyCandidates: readonly ReferenceCandidate[] = [];
const emptyInstanceOptions: readonly InstanceDefinitionOption[] = [];
const emptyRefTargets: readonly ReferenceTarget[] = [];

/**
 * Resolves valid reference candidates for a field in O(1), preferring the normalized
 * `referenceTargetsByDefinition` map and falling back to legacy `referenceCandidates`.
 */
export function fieldReferenceCandidates(
  projection: ProjectProjection | null | undefined,
  field: Pick<FieldDescriptor, 'fieldId' | 'definitionId' | 'writable' | 'kind'> | null | undefined,
): readonly ReferenceCandidate[] {
  if (!projection || !field) return emptyCandidates;
  const lookup = indexProjection(projection);
  const legacy = lookup.legacyCandidatesByFieldId.get(field.fieldId);
  if (legacy && legacy.length > 0) return legacy;
  if (!field.writable || field.kind !== 'reference') return emptyCandidates;
  const targets = projection.referenceTargetsByDefinition?.[field.definitionId];
  if (!targets?.length) return emptyCandidates;
  return targets.map((target) => ({
    fieldId: field.fieldId,
    targetId: target.targetId,
    path: target.path,
    shortName: target.shortName,
    dest: target.dest,
    definitionId: target.definitionId,
  }));
}

/**
 * Resolves allowed child creation definitions for `parentId` in O(1), preferring the normalized
 * `parentInstanceDefinitions` + `definitionTemplates` tables with legacy fallback.
 */
export function parentInstanceDefinitionOptions(
  projection: ProjectProjection | null | undefined,
  parentId: string,
): readonly InstanceDefinitionOption[] {
  if (!projection) return emptyInstanceOptions;
  const lookup = indexProjection(projection);
  const legacy = lookup.legacyInstanceDefsByParentId.get(parentId);
  if (legacy && legacy.length > 0) return legacy;
  const defIds = projection.parentInstanceDefinitions?.[parentId];
  const templates = projection.definitionTemplates;
  if (!defIds?.length || !templates) return emptyInstanceOptions;
  const options: InstanceDefinitionOption[] = [];
  for (const defId of defIds) {
    const template = templates[defId];
    if (!template) continue;
    options.push({
      parentId,
      definition: template.definition,
      fields: template.fields,
      children: template.children,
      referenceOptions: template.referenceOptions,
      recursiveDefinitions: [],
    });
  }
  return options;
}

/** Resolves a creation template for any root or nested created definition in O(1). */
export function resolveCreationTemplate(
  projection: ProjectProjection | null | undefined,
  definitionId: string,
  rootOption?: InstanceDefinitionOption,
): InstanceDefinitionTemplate | undefined {
  if (rootOption?.definition.definitionId === definitionId) return rootOption;
  const normalized = projection?.definitionTemplates?.[definitionId];
  if (normalized) return normalized;
  return rootOption?.recursiveDefinitions.find(
    (item) => item.definition.definitionId === definitionId,
  );
}

/** Resolves existing reference targets for a field inside a newly created instance template. */
export function creationExistingTargets(
  projection: ProjectProjection | null | undefined,
  option: InstanceDefinitionTemplate | undefined,
  fieldDefinitionId: string,
): readonly ReferenceTarget[] {
  const refOpt = option?.referenceOptions.find(
    (item) => item.fieldDefinitionId === fieldDefinitionId,
  );
  if (refOpt && refOpt.existingTargets.length > 0) return refOpt.existingTargets;
  return projection?.referenceTargetsByDefinition?.[fieldDefinitionId] ?? emptyRefTargets;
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
