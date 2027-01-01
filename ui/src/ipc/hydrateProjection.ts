import type {
  DefinitionDescriptor,
  FieldDescriptor,
  InstanceDefinitionTemplate,
  ObjectProjection,
  ObjectRef,
  ProjectProjection,
  ReferenceEdge,
  ReferenceState,
  ReferenceTarget,
  RuleCoverage,
  ValueProvenance,
  ValueState,
  WorkbenchCapabilities,
} from './types';

const EMPTY_STRING_ARRAY: string[] = Object.freeze([]) as unknown as string[];
const ABSENT_VALUE: ValueState = Object.freeze({ state: 'absent' });
const ABSENT_REF: ReferenceState = Object.freeze({ state: 'absent' });
const DEFAULT_PROVENANCE: ValueProvenance = Object.freeze({ kind: 'userExplicit' });
const ASYNC_HYDRATE_FIELD_THRESHOLD = 500;
const ASYNC_HYDRATE_CHUNK_SIZE = 512;
const DEFAULT_HYDRATE_BUDGET_MS = 8;

export class MissingDefinitionTemplatesError extends Error {
  readonly code = 'MISSING_DEFINITION_TEMPLATES';
  readonly definitionFingerprint: string;

  constructor(definitionFingerprint: string) {
    super(
      `Compact projection omitted definition templates for uncached fingerprint: ${definitionFingerprint}`,
    );
    this.name = 'MissingDefinitionTemplatesError';
    this.definitionFingerprint = definitionFingerprint;
  }
}

export function isMissingDefinitionTemplatesError(
  error: unknown,
): error is MissingDefinitionTemplatesError {
  return (
    error instanceof MissingDefinitionTemplatesError ||
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'MISSING_DEFINITION_TEMPLATES')
  );
}

export interface PinnedDefinitionTemplates {
  readonly fingerprint: string;
  readonly templates: Record<string, InstanceDefinitionTemplate>;
}

export interface HydrationOptions {
  /** Request-scoped definition templates pinned before issuing the IPC call. */
  pinnedTemplates?: PinnedDefinitionTemplates | null;
}

export interface AsyncHydrationOptions extends HydrationOptions {
  /** Max synchronous slice duration in ms before yielding a macrotask (default 8 ms). */
  budgetMs?: number;
  /** Optional cancellation check polled between slices. */
  isCancelled?: () => boolean;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 4);
  });
}

const MAX_CACHED_DEFINITION_TEMPLATES = 8;
const definitionTemplatesCache = new Map<string, Record<string, InstanceDefinitionTemplate>>();
const ruleCoverageCache = new Map<string, RuleCoverage[]>();
let lastCompactDefinitionFingerprint: string | null = null;

/** Commands whose reply embeds a `ProjectProjection` and accepts `knownDefinitionFingerprint`. */
export const COMPACT_PROJECTION_COMMANDS: ReadonlySet<string> = new Set([
  'project_projection',
  'apply_dbc_delta_update',
  'apply_can_channel_removal',
  'apply_configuration_change',
  'import_definition_catalog',
  'remove_definition_catalog',
  'initialize_application_previewed',
  'undo_workspace',
  'redo_workspace',
  'apply_ldf_import',
  'apply_lin_schedule_edit',
  'reload_external_sources',
]);

/**
 * Returns the cached `definitionFingerprint` ONLY when a real compact backend projection
 * has already populated `definitionTemplatesCache`. Pure unit-test mocks never populate
 * this cache, so their `invoke` argument assertions stay untouched.
 */
export function getCachedDefinitionFingerprint(): string | null {
  if (
    lastCompactDefinitionFingerprint &&
    definitionTemplatesCache.has(lastCompactDefinitionFingerprint)
  ) {
    return lastCompactDefinitionFingerprint;
  }
  return null;
}

/**
 * Pins a strong in-memory reference to cached definition templates before an IPC
 * request is dispatched so concurrent LRU evictions while the request is in flight
 * can never cause a missing-template failure during hydration.
 */
export function pinCachedDefinitionTemplates(
  preferredFingerprint?: string | null,
): PinnedDefinitionTemplates | null {
  const candidate =
    preferredFingerprint && definitionTemplatesCache.has(preferredFingerprint)
      ? preferredFingerprint
      : lastCompactDefinitionFingerprint &&
          definitionTemplatesCache.has(lastCompactDefinitionFingerprint)
        ? lastCompactDefinitionFingerprint
        : null;
  if (!candidate) return null;
  const templates = definitionTemplatesCache.get(candidate);
  if (!templates) return null;
  definitionTemplatesCache.delete(candidate);
  definitionTemplatesCache.set(candidate, templates);
  lastCompactDefinitionFingerprint = candidate;
  return { fingerprint: candidate, templates };
}

export function resetIpcHydrationCaches(): void {
  definitionTemplatesCache.clear();
  ruleCoverageCache.clear();
  lastCompactDefinitionFingerprint = null;
}

function cacheDefinitionTemplates(
  fingerprint: string,
  templates: Record<string, InstanceDefinitionTemplate>,
): void {
  if (!fingerprint) return;
  if (definitionTemplatesCache.has(fingerprint)) {
    definitionTemplatesCache.delete(fingerprint);
  } else if (definitionTemplatesCache.size >= MAX_CACHED_DEFINITION_TEMPLATES) {
    const oldest = definitionTemplatesCache.keys().next().value;
    if (oldest !== undefined) definitionTemplatesCache.delete(oldest);
  }
  definitionTemplatesCache.set(fingerprint, templates);
  lastCompactDefinitionFingerprint = fingerprint;
}

export function hydrateCapabilities(capabilities: WorkbenchCapabilities): WorkbenchCapabilities {
  const sha = capabilities.ruleSetIdentity?.sha256;
  if (!sha) return capabilities;
  if (capabilities.ruleCoverage && capabilities.ruleCoverage.length > 0) {
    ruleCoverageCache.set(sha, capabilities.ruleCoverage);
    return capabilities;
  }
  const cached = ruleCoverageCache.get(sha);
  if (cached) {
    capabilities.ruleCoverage = cached;
  }
  return capabilities;
}

type PreparedCompactState = {
  compact: NonNullable<ProjectProjection['compact']>;
  objects: ObjectProjection[];
  defTemplates: DefinitionDescriptor[];
  fields: FieldDescriptor[];
  references: ReferenceEdge[];
  resolvedOmittedTemplates: Record<string, InstanceDefinitionTemplate> | null;
};

function resolveOmittedDefinitionTemplates(
  projection: ProjectProjection,
  options?: HydrationOptions,
): Record<string, InstanceDefinitionTemplate> | null {
  if (!projection.compact?.definitionTemplatesOmitted) return null;
  const pinned = options?.pinnedTemplates;
  const cached =
    definitionTemplatesCache.get(projection.definitionFingerprint) ??
    (pinned && pinned.fingerprint === projection.definitionFingerprint
      ? pinned.templates
      : undefined);
  if (!cached) {
    throw new MissingDefinitionTemplatesError(projection.definitionFingerprint);
  }
  return cached;
}

function prepareCompactHydration(
  projection: ProjectProjection,
  options?: HydrationOptions,
): PreparedCompactState | null {
  const compact = projection.compact;
  if (!compact) return null;

  const resolvedOmittedTemplates = resolveOmittedDefinitionTemplates(projection, options);
  const { kinds, definitionIds, reasons = [], locks = [] } = compact;
  const sources = projection.sources ?? [];

  const compactObjects = compact.objects;
  const objects = new Array<ObjectProjection>(compactObjects.length);
  for (let idx = 0; idx < compactObjects.length; idx += 1) {
    const obj = compactObjects[idx];
    const parentIdx = obj.p;
    const hasParent = parentIdx !== undefined && parentIdx !== null;
    const parentId = hasParent ? compactObjects[parentIdx].i : null;
    const sourceId =
      obj.s !== undefined && obj.s !== null ? (sources[obj.s]?.sourceId ?? '') : (obj.sid ?? '');
    const path =
      obj.pa !== undefined && obj.pa !== null
        ? obj.pa
        : hasParent
          ? `${objects[parentIdx].path}/${obj.n}`
          : `/${obj.n}`;
    objects[idx] = {
      objectId: obj.i,
      parentId,
      sourceId,
      path,
      shortName: obj.n,
      kind: kinds[obj.k],
      definitionId: obj.d !== undefined && obj.d !== null ? definitionIds[obj.d] : null,
      writable: !obj.ro,
      reason: obj.r !== undefined && obj.r !== null ? (reasons[obj.r] ?? null) : null,
      lock: obj.lk !== undefined && obj.lk !== null ? (locks[obj.lk] ?? null) : null,
    };
  }

  const compactDefs = compact.fieldDefinitions;
  const defTemplates = new Array<DefinitionDescriptor>(compactDefs.length);
  for (let idx = 0; idx < compactDefs.length; idx += 1) {
    const def = compactDefs[idx];
    defTemplates[idx] = {
      definitionId: definitionIds[def.d],
      description: def.desc ?? null,
      elementKind: kinds[def.ek],
      kind: def.k ?? null,
      lowerMultiplicity: def.lo ?? 0,
      upperMultiplicity: def.hi ?? null,
      unit: def.u ?? null,
      minimum: def.min ?? null,
      maximum: def.max ?? null,
      enumeration: def.e && def.e.length > 0 ? def.e : EMPTY_STRING_ARRAY,
      defaultValue: def.dv ?? null,
      defaultOrigin: def.dorg ?? null,
      referenceDestinations:
        def.rd && def.rd.length > 0 ? def.rd.map((kIdx) => kinds[kIdx]) : EMPTY_STRING_ARRAY,
      writable: !def.ro,
      reason: def.r !== undefined && def.r !== null ? (reasons[def.r] ?? null) : null,
    };
  }

  return {
    compact,
    objects,
    defTemplates,
    fields: new Array<FieldDescriptor>(compact.fields.length),
    references: [],
    resolvedOmittedTemplates,
  };
}

function hydrateCompactFieldRange(
  state: PreparedCompactState,
  startIdx: number,
  endIdx: number,
): void {
  const { compact, objects, defTemplates, fields, references } = state;
  const { kinds, reasons = [], locks = [] } = compact;
  const compactFields = compact.fields;
  for (let idx = startIdx; idx < endIdx; idx += 1) {
    const cf = compactFields[idx];
    const def = defTemplates[cf.d];
    const owner = objects[cf.o];
    const current: ValueState =
      cf.v !== undefined && cf.v !== null
        ? {
            state: 'explicit',
            value: {
              kind: cf.vk ?? def.kind ?? 'string',
              lexeme: cf.v,
            },
          }
        : ABSENT_VALUE;
    let reference: ReferenceState | null = null;
    if (cf.r) {
      const cr = cf.r;
      if (cr.a) {
        reference = ABSENT_REF;
      } else {
        let target: ObjectRef | null = null;
        let targetId: string | null = null;
        let rawPath: string;
        let dest: string;
        if (cr.t !== undefined && cr.t !== null) {
          const targetObj = objects[cr.t];
          targetId = targetObj.objectId;
          target = { kind: 'existing', objectId: targetId };
          rawPath = cr.p ?? targetObj.path;
          dest = cr.k !== undefined && cr.k !== null ? kinds[cr.k] : targetObj.kind;
        } else if (cr.tid !== undefined && cr.tid !== null) {
          targetId = cr.tid;
          target = { kind: 'existing', objectId: targetId };
          rawPath = cr.p ?? '';
          dest = cr.k !== undefined && cr.k !== null ? kinds[cr.k] : '';
        } else if (cr.c !== undefined && cr.c !== null) {
          target = { kind: 'created', changeId: cr.c };
          rawPath = cr.p ?? '';
          dest = cr.k !== undefined && cr.k !== null ? kinds[cr.k] : '';
        } else {
          rawPath = cr.p ?? '';
          dest = cr.k !== undefined && cr.k !== null ? kinds[cr.k] : '';
        }
        reference = {
          state: 'explicit',
          rawPath,
          dest,
          target,
        };
        if (!cr.ne) {
          references.push({
            objectId: owner.objectId,
            fieldId: cf.i,
            rawPath,
            dest,
            targetId,
            reason: cr.er !== undefined && cr.er !== null ? (reasons[cr.er] ?? null) : null,
          });
        }
      }
    }
    // Plain monomorphic object literal: every FieldDescriptor shares one single JS hidden
    // class (avoiding megamorphic prototype lookups in JSC/WebKitGTK) while sharing immutable
    // arrays and descriptors by reference from `defTemplates[cf.d]`.
    fields[idx] = {
      fieldId: cf.i,
      objectId: owner.objectId,
      definitionId: def.definitionId,
      description: def.description,
      elementKind: def.elementKind,
      kind: def.kind,
      lowerMultiplicity: def.lowerMultiplicity,
      upperMultiplicity: def.upperMultiplicity,
      unit: def.unit,
      minimum: def.minimum,
      maximum: def.maximum,
      enumeration: def.enumeration,
      defaultValue: def.defaultValue,
      defaultOrigin: def.defaultOrigin,
      referenceDestinations: def.referenceDestinations,
      writable: def.writable,
      reason: def.reason,
      current,
      reference,
      linkedEdit: cf.l ?? null,
      provenance: cf.pv ?? DEFAULT_PROVENANCE,
      lock: cf.lk !== undefined && cf.lk !== null ? (locks[cf.lk] ?? null) : null,
    };
  }
}

function finalizeCompactHydration(
  projection: ProjectProjection,
  state: PreparedCompactState,
): ProjectProjection {
  const { compact, objects, fields, references } = state;
  const { definitionIds } = compact;

  if (compact.extraReferences && compact.extraReferences.length > 0) {
    for (const edge of compact.extraReferences) {
      references.push(edge);
    }
  }

  // Lazily materialize `referenceTargetsByDefinition` entries from `objects` on demand
  // to avoid eagerly allocating thousands of duplicate ReferenceTarget objects during import.
  const refTargetIndexByDef = new Map<string, number[]>();
  for (const group of compact.refTargets ?? []) {
    refTargetIndexByDef.set(definitionIds[group.d], group.t);
  }
  const extraTargets = compact.extraRefTargets ?? {};
  const materializedTargets = new Map<string, ReferenceTarget[]>();
  const allTargetKeys = Array.from(
    new Set([...refTargetIndexByDef.keys(), ...Object.keys(extraTargets)]),
  );
  const resolveTargetList = (defId: string): ReferenceTarget[] | undefined => {
    const cached = materializedTargets.get(defId);
    if (cached) return cached;
    if (Object.hasOwn(extraTargets, defId)) {
      const list = extraTargets[defId];
      if (list) materializedTargets.set(defId, list);
      return list;
    }
    const indices = refTargetIndexByDef.get(defId);
    if (!indices) return undefined;
    const built = indices.map((objIdx) => {
      const targetObj = objects[objIdx];
      return {
        targetId: targetObj.objectId,
        path: targetObj.path,
        shortName: targetObj.shortName,
        dest: targetObj.kind,
        definitionId: targetObj.definitionId,
      };
    });
    materializedTargets.set(defId, built);
    return built;
  };
  const referenceTargetsByDefinition = new Proxy<Record<string, ReferenceTarget[]>>(
    Object.create(null) as Record<string, ReferenceTarget[]>,
    {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined;
        return resolveTargetList(prop);
      },
      has(_target, prop) {
        return (
          typeof prop === 'string' &&
          (refTargetIndexByDef.has(prop) || Object.hasOwn(extraTargets, prop))
        );
      },
      ownKeys() {
        return allTargetKeys;
      },
      getOwnPropertyDescriptor(_target, prop) {
        if (typeof prop !== 'string') return undefined;
        const value = resolveTargetList(prop);
        if (value === undefined) return undefined;
        return { enumerable: true, configurable: true, value };
      },
    },
  );

  let parentInstanceDefinitions = projection.parentInstanceDefinitions ?? {};
  if (compact.parentDefs && compact.parentDefs.length > 0) {
    const expandedParentDefs: Record<string, string[]> = {};
    for (const entry of compact.parentDefs) {
      expandedParentDefs[objects[entry.o].objectId] = entry.d.map((dIdx) => definitionIds[dIdx]);
    }
    parentInstanceDefinitions = expandedParentDefs;
  }

  let definitionTemplates = projection.definitionTemplates ?? {};
  if (compact.definitionTemplatesOmitted) {
    if (!state.resolvedOmittedTemplates) {
      throw new MissingDefinitionTemplatesError(projection.definitionFingerprint);
    }
    definitionTemplates = state.resolvedOmittedTemplates;
    if (Object.keys(definitionTemplates).length > 0) {
      cacheDefinitionTemplates(projection.definitionFingerprint, definitionTemplates);
    }
  } else if (Object.keys(definitionTemplates).length > 0) {
    cacheDefinitionTemplates(projection.definitionFingerprint, definitionTemplates);
  }

  projection.objects = objects;
  projection.fields = fields;
  projection.references = references;
  projection.referenceTargetsByDefinition = referenceTargetsByDefinition;
  projection.parentInstanceDefinitions = parentInstanceDefinitions;
  projection.definitionTemplates = definitionTemplates;
  delete projection.compact;
  return projection;
}

export function hydrateProjectProjection(
  projection: ProjectProjection,
  options?: HydrationOptions,
): ProjectProjection {
  const state = prepareCompactHydration(projection, options);
  if (!state) return projection;
  hydrateCompactFieldRange(state, 0, state.compact.fields.length);
  return finalizeCompactHydration(projection, state);
}

/**
 * Time-sliced async hydration for large compact IPC projections (`>= 500` fields).
 * Yields one macrotask before hydrating (separating WebKitGTK IPC JSON.parse from
 * JS hydration) and slices field hydration to stay within `budgetMs` per turn so
 * `requestAnimationFrame` and timers never stall on large DBC imports.
 */
export async function hydrateProjectProjectionAsync(
  projection: ProjectProjection,
  options?: AsyncHydrationOptions,
): Promise<ProjectProjection> {
  const compact = projection.compact;
  if (!compact) return projection;
  if (compact.fields.length < ASYNC_HYDRATE_FIELD_THRESHOLD) {
    return hydrateProjectProjection(projection, options);
  }
  const budgetMs = Math.max(2, options?.budgetMs ?? DEFAULT_HYDRATE_BUDGET_MS);
  const isCancelled = options?.isCancelled;

  await yieldMacrotask();
  if (isCancelled?.()) return projection;

  let sliceStart = nowMs();
  const state = prepareCompactHydration(projection, options);
  if (!state) return projection;

  const totalFields = state.compact.fields.length;
  for (let idx = 0; idx < totalFields; idx += ASYNC_HYDRATE_CHUNK_SIZE) {
    if (idx > 0 && nowMs() - sliceStart >= budgetMs) {
      await yieldMacrotask();
      if (isCancelled?.()) return projection;
      sliceStart = nowMs();
    }
    const end = Math.min(idx + ASYNC_HYDRATE_CHUNK_SIZE, totalFields);
    hydrateCompactFieldRange(state, idx, end);
  }

  if (nowMs() - sliceStart >= budgetMs) {
    await yieldMacrotask();
    if (isCancelled?.()) return projection;
  }

  return finalizeCompactHydration(projection, state);
}

function isProjectProjectionLike(value: unknown): value is ProjectProjection {
  return (
    typeof value === 'object' &&
    value !== null &&
    'compact' in value &&
    (value as { compact?: unknown }).compact != null
  );
}

/**
 * Transparently hydrates any compact `ProjectProjection` and cached `ruleCoverage`
 * inside a Tauri IPC result (`Capabilities`, `Reply<ProjectProjection>`, or
 * `Reply<{ projection: ProjectProjection, ... }>`).
 */
export function hydrateIpcResult<T>(command: string, result: T, options?: HydrationOptions): T {
  if (!result || typeof result !== 'object') return result;
  if (command === 'workbench_capabilities') {
    hydrateCapabilities(result as unknown as WorkbenchCapabilities);
    return result;
  }
  const reply = result as { capabilities?: WorkbenchCapabilities; value?: unknown };
  if (reply.capabilities) {
    hydrateCapabilities(reply.capabilities);
  }
  const value = reply.value;
  if (!value || typeof value !== 'object') return result;
  if (isProjectProjectionLike(value)) {
    hydrateProjectProjection(value, options);
  } else if (
    'projection' in value &&
    isProjectProjectionLike((value as { projection?: unknown }).projection)
  ) {
    hydrateProjectProjection((value as { projection: ProjectProjection }).projection, options);
  }
  return result;
}

/**
 * Extracts a hydrated `ProjectProjection` from an IPC reply, if present.
 */
export function extractReplyProjection(result: unknown): ProjectProjection | null {
  if (!result || typeof result !== 'object') return null;
  const value = (result as { value?: unknown }).value;
  if (!value || typeof value !== 'object') return null;
  if ('objects' in value && 'fields' in value) {
    return value as ProjectProjection;
  }
  if ('projection' in value) {
    const nested = (value as { projection?: unknown }).projection;
    if (nested && typeof nested === 'object' && 'objects' in nested && 'fields' in nested) {
      return nested as ProjectProjection;
    }
  }
  return null;
}

/**
 * Async variant of `hydrateIpcResult` that uses time-sliced hydration for large
 * compact projections (`>= 500` fields) while keeping small replies synchronous.
 */
export async function hydrateIpcResultAsync<T>(
  command: string,
  result: T,
  options?: AsyncHydrationOptions,
): Promise<T> {
  if (!result || typeof result !== 'object') return result;
  if (command === 'workbench_capabilities') {
    hydrateCapabilities(result as unknown as WorkbenchCapabilities);
    return result;
  }
  const reply = result as { capabilities?: WorkbenchCapabilities; value?: unknown };
  if (reply.capabilities) {
    hydrateCapabilities(reply.capabilities);
  }
  const value = reply.value;
  if (!value || typeof value !== 'object') return result;
  if (isProjectProjectionLike(value)) {
    await hydrateProjectProjectionAsync(value, options);
  } else if (
    'projection' in value &&
    isProjectProjectionLike((value as { projection?: unknown }).projection)
  ) {
    await hydrateProjectProjectionAsync(
      (value as { projection: ProjectProjection }).projection,
      options,
    );
  }
  return result;
}
