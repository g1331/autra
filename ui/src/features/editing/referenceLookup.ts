import type { MessageParams } from '../../i18n';
import type {
  ConfigurationChange,
  FieldDescriptor,
  ObjectProjection,
  ProjectProjection,
  ReferenceState,
  ReferenceTarget,
  ValueState,
} from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { labelFromPath } from '../../shared/ui/forms';
import { indexProjection } from '../views/model';
import { fieldName } from './batchEditing';
import {
  formatSourceRoleHint,
  resolveObjectEditLock,
  stagedField,
  type ResolvedEditLock,
} from './fieldMetadata';

type Translator = (key: string, params?: MessageParams) => string;

/** Canonical unique candidate key preserving both target identity and DEST kind. */
export function referenceCandidateKey(
  candidate: Pick<ReferenceTarget, 'targetId' | 'dest'>,
): string {
  return `${candidate.targetId}:${candidate.dest}`;
}

/** True when two reference states represent the exact same committed/staged reference payload. */
export function sameReferenceState(
  a: ReferenceState | null | undefined,
  b: ReferenceState | null | undefined,
): boolean {
  const left = a ?? { state: 'absent' as const };
  const right = b ?? { state: 'absent' as const };
  if (left.state !== right.state) return false;
  if (left.state === 'absent' || right.state === 'absent') return true;
  if (left.rawPath !== right.rawPath || left.dest !== right.dest) return false;
  if (left.target === null && right.target === null) return true;
  if (left.target === null || right.target === null) return false;
  if (left.target.kind !== right.target.kind) return false;
  if (left.target.kind === 'existing' && right.target.kind === 'existing') {
    return left.target.objectId === right.target.objectId;
  }
  if (left.target.kind === 'created' && right.target.kind === 'created') {
    return left.target.changeId === right.target.changeId;
  }
  return false;
}

export type SearchableReferenceTarget = ReferenceTarget & {
  /** Set when this candidate represents a pending `create-instance` change in the current batch. */
  pendingCreationId?: string;
};

export type AnnotatedReferenceCandidate = {
  /** Stable key `${targetId}:${dest}`. */
  key: string;
  candidate: SearchableReferenceTarget;
  /** True when more than one candidate shares `shortName`. */
  hasDuplicateShortName: boolean;
  /** True when the same `targetId` appears with multiple distinct `DEST` values. */
  hasDuplicateDestVariant: boolean;
  /** Shortest distinguishing parent prefix when same-shortName paths collide (e.g. `CanIfCtrlCfg`). */
  disambiguationParent: string | null;
  /** Display name combining disambiguation prefix and shortName when needed (e.g. `CanIfCtrlCfg/Ch0`). */
  disambiguatedLabel: string;
  /** Parent path excluding the trailing segment, or `''` for root-level objects. */
  parentPath: string;
  /** True when this candidate represents a pending created container rather than an existing projection object. */
  isPendingCreation?: boolean;
  /** Precomputed lowercase search keys for large candidate sets. */
  shortNameLower?: string;
  pathLower?: string;
  destLower?: string;
};

function splitParentSegments(path: string): string[] {
  const segments = path.split('/').filter(Boolean);
  return segments.length > 1 ? segments.slice(0, -1) : [];
}

function parentPathOf(path: string): string {
  const parents = splitParentSegments(path);
  return parents.length ? `/${parents.join('/')}` : '';
}

type ReverseSuffixNode = {
  count: number;
  children: Map<string, ReverseSuffixNode>;
};

function computeDisambiguationParents(paths: readonly string[]): Map<string, string> {
  const uniquePaths = [...new Set(paths)];
  const result = new Map<string, string>();
  if (uniquePaths.length < 2) return result;

  const segmentsByPath = new Map<string, string[]>();
  const root: ReverseSuffixNode = { count: 0, children: new Map() };

  for (const path of uniquePaths) {
    const own = splitParentSegments(path);
    segmentsByPath.set(path, own);
    let node = root;
    for (let index = own.length - 1; index >= 0; index -= 1) {
      const segment = own[index];
      let child = node.children.get(segment);
      if (!child) {
        child = { count: 0, children: new Map() };
        node.children.set(segment, child);
      }
      child.count += 1;
      node = child;
    }
  }

  for (const path of uniquePaths) {
    const own = segmentsByPath.get(path) ?? [];
    let node = root;
    let chosen: string | null = null;
    for (let depth = 1; depth <= own.length; depth += 1) {
      const segment = own[own.length - depth];
      const child = node.children.get(segment);
      if (!child) break;
      node = child;
      if (child.count === 1) {
        chosen = own.slice(own.length - depth).join('/');
        break;
      }
    }
    if (chosen === null) {
      chosen = own.length > 0 ? `/${own.join('/')}` : '/';
    }
    result.set(path, chosen);
  }

  return result;
}

/**
 * Annotates reference candidates with stable `${targetId}:${dest}` keys and shortest
 * distinguishing parent path context whenever multiple candidates share the same `shortName`.
 */
export function annotateReferenceCandidates(
  candidates: readonly SearchableReferenceTarget[],
): AnnotatedReferenceCandidate[] {
  const byShortName = new Map<string, SearchableReferenceTarget[]>();
  const targetIdCounts = new Map<string, number>();

  for (const candidate of candidates) {
    let group = byShortName.get(candidate.shortName);
    if (!group) {
      group = [];
      byShortName.set(candidate.shortName, group);
    }
    group.push(candidate);
    targetIdCounts.set(candidate.targetId, (targetIdCounts.get(candidate.targetId) ?? 0) + 1);
  }

  const disambiguationByShortName = new Map<string, Map<string, string>>();
  for (const [shortName, group] of byShortName) {
    if (group.length < 2) continue;
    const prefixMap = computeDisambiguationParents(group.map((item) => item.path));
    if (prefixMap.size > 0) {
      disambiguationByShortName.set(shortName, prefixMap);
    }
  }

  return candidates.map((candidate) => {
    const sameNameGroup = byShortName.get(candidate.shortName) ?? [];
    const hasDuplicateShortName = sameNameGroup.length > 1;
    const hasDuplicateDestVariant = (targetIdCounts.get(candidate.targetId) ?? 0) > 1;
    const disambiguationParent =
      disambiguationByShortName.get(candidate.shortName)?.get(candidate.path) ?? null;
    const disambiguatedLabel = disambiguationParent
      ? `${disambiguationParent === '/' ? '' : disambiguationParent}/${candidate.shortName}`
      : candidate.shortName;

    return {
      key: referenceCandidateKey(candidate),
      candidate,
      hasDuplicateShortName,
      hasDuplicateDestVariant,
      disambiguationParent,
      disambiguatedLabel,
      parentPath: parentPathOf(candidate.path),
      isPendingCreation: Boolean(candidate.pendingCreationId),
      shortNameLower: candidate.shortName.toLocaleLowerCase(),
      pathLower: candidate.path.toLocaleLowerCase(),
      destLower: candidate.dest.toLocaleLowerCase(),
    };
  });
}

function isTokenBoundary(source: string, index: number): boolean {
  if (index <= 0) return true;
  const prev = source[index - 1];
  const cur = source[index];
  if (
    prev === '/' ||
    prev === '_' ||
    prev === '-' ||
    prev === '.' ||
    prev === ' ' ||
    prev === ':'
  ) {
    return true;
  }
  return prev >= 'a' && prev <= 'z' && cur >= 'A' && cur <= 'Z';
}

function scoreSubsequence(token: string, rawTarget: string, targetLower: string): number | null {
  if (token.length === 0) return 0;
  let qi = 0;
  let streak = 0;
  let firstMatch = -1;
  let lastMatch = -1;
  let score = 0;

  for (let ti = 0; ti < targetLower.length && qi < token.length; ti += 1) {
    if (targetLower[ti] === token[qi]) {
      if (firstMatch < 0) firstMatch = ti;
      lastMatch = ti;
      streak += 1;
      score += 6 + Math.min(streak * 3, 15) + (isTokenBoundary(rawTarget, ti) ? 8 : 0);
      qi += 1;
    } else {
      streak = 0;
    }
  }
  if (qi < token.length) return null;

  const span = lastMatch - firstMatch + 1;
  const gap = span - token.length;
  // Reject wildly scattered matches across unrelated long segments.
  if (gap > Math.max(12, token.length * 4)) return null;
  return Math.max(12, Math.min(80, Math.round(score / token.length) - Math.floor(gap / 4)));
}

function scoreShortNameToken(token: string, rawName: string, lowerName: string): number | null {
  if (lowerName === token) return 400;
  if (lowerName.startsWith(token)) return 320;
  const subIdx = lowerName.indexOf(token);
  if (subIdx >= 0) {
    return isTokenBoundary(rawName, subIdx) ? 240 : 180;
  }
  const fuzzy = scoreSubsequence(token, rawName, lowerName);
  return fuzzy !== null ? 40 + fuzzy : null;
}

function scorePathToken(token: string, rawPath: string, lowerPath: string): number | null {
  const subIdx = lowerPath.indexOf(token);
  if (subIdx >= 0) {
    return isTokenBoundary(rawPath, subIdx) ? 140 : 100;
  }
  // Allow segment-level fuzzy matches without matching unrelated letters across distant segments.
  const segments = rawPath.split('/').filter(Boolean);
  let bestSegmentScore: number | null = null;
  for (const segment of segments) {
    const segScore = scoreSubsequence(token, segment, segment.toLocaleLowerCase());
    if (segScore !== null && (bestSegmentScore === null || segScore > bestSegmentScore)) {
      bestSegmentScore = segScore;
    }
  }
  return bestSegmentScore !== null ? Math.round(bestSegmentScore * 0.75) : null;
}

function scoreDestToken(token: string, rawDest: string, lowerDest: string): number | null {
  if (lowerDest === token) return 210;
  if (lowerDest.startsWith(token)) return 165;
  const subIdx = lowerDest.indexOf(token);
  if (subIdx >= 0) {
    return isTokenBoundary(rawDest, subIdx) ? 130 : 95;
  }
  const fuzzy = scoreSubsequence(token, rawDest, lowerDest);
  return fuzzy !== null ? Math.round(fuzzy * 0.65) : null;
}

/**
 * Case-insensitive multi-token search across candidate `shortName`, full `path`, and `dest`.
 * Exact and prefix `shortName` matches always outrank path-only substring matches.
 */
export function filterReferenceCandidates(
  candidates: readonly AnnotatedReferenceCandidate[],
  query: string,
): AnnotatedReferenceCandidate[] {
  const trimmed = query.trim().toLocaleLowerCase();
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  if (tokens.length === 0) return [...candidates];

  const ranked: { item: AnnotatedReferenceCandidate; score: number; index: number }[] = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const item = candidates[index];
    const { shortName, path, dest } = item.candidate;
    const shortLower = item.shortNameLower ?? shortName.toLocaleLowerCase();
    const pathLower = item.pathLower ?? path.toLocaleLowerCase();
    const destLower = item.destLower ?? dest.toLocaleLowerCase();

    let total = 0;
    let matched = true;
    for (const token of tokens) {
      const shortScore = scoreShortNameToken(token, shortName, shortLower);
      const pathScore = scorePathToken(token, path, pathLower);
      const destScore = scoreDestToken(token, dest, destLower);
      const best = Math.max(shortScore ?? -1, pathScore ?? -1, destScore ?? -1);
      if (best < 0) {
        matched = false;
        break;
      }
      total += best;
      // Add secondary tie-breaking credit when multiple dimensions match the same token.
      if (shortScore !== null && pathScore !== null) total += 15;
      if (destScore !== null && shortScore !== null) total += 10;
    }
    if (!matched) continue;

    // Strong boost when the full query directly hits shortName (exact > prefix).
    if (shortLower === trimmed) total += 500;
    else if (shortLower.startsWith(trimmed)) total += 300;
    else if (destLower === trimmed) total += 180;

    ranked.push({ item, score: total, index });
  }

  ranked.sort(
    (left, right) =>
      right.score - left.score ||
      left.item.candidate.shortName.length - right.item.candidate.shortName.length ||
      left.item.candidate.path.length - right.item.candidate.path.length ||
      left.index - right.index,
  );

  return ranked.map((entry) => entry.item);
}

export type ResolvedReferenceStatus =
  | { status: 'absent' }
  | {
      status: 'resolved';
      rawPath: string;
      dest: string;
      targetId: string;
      object: ObjectProjection;
      candidate: AnnotatedReferenceCandidate | null;
    }
  | {
      status: 'resolved-pending';
      rawPath: string;
      dest: string;
      changeId: string;
      shortName: string;
      candidate: AnnotatedReferenceCandidate;
      pathStale: boolean;
    }
  | {
      status: 'unresolved';
      rawPath: string;
      dest: string;
      targetId: string | null;
      reason: 'null-target' | 'missing-object' | 'not-in-candidates' | 'created-target';
    };

export type FieldReferenceCandidatesContext = {
  /** Raw target list for rendering options (empty when unavailable or zero targets). */
  candidates: readonly ReferenceTarget[];
  /** Cached annotated candidates with disambiguation labels and `${targetId}:${dest}` keys. */
  annotatedCandidates: readonly AnnotatedReferenceCandidate[];
  /**
   * Authoritative candidate array for `classifyReferenceState`, or `undefined` when candidate
   * eligibility is unavailable (e.g., read-only reference field without a backend target table).
   */
  eligibleCandidates: readonly AnnotatedReferenceCandidate[] | undefined;
};

type CachedCandidateBundle = {
  candidates: readonly ReferenceTarget[];
  annotated: readonly AnnotatedReferenceCandidate[];
};

const EMPTY_TARGETS: readonly ReferenceTarget[] = [];
const EMPTY_ANNOTATED: readonly AnnotatedReferenceCandidate[] = [];
const fieldCandidatesCache = new WeakMap<ProjectProjection, Map<string, CachedCandidateBundle>>();

/**
 * Resolves a reference field's target candidates and cached disambiguation annotations once per
 * `ProjectProjection`, returning:
 * - an array (including `[]`) in `eligibleCandidates` whenever candidate eligibility is known
 *   (all writable reference fields, legacy per-field candidates, or fields whose definition has
 *   an explicit `referenceTargetsByDefinition` entry);
 * - `undefined` in `eligibleCandidates` only when candidate eligibility is genuinely unavailable
 *   (read-only reference fields with neither per-field candidates nor a definition target table).
 */
export function resolveFieldReferenceCandidates(
  projection: ProjectProjection | null | undefined,
  field: Pick<FieldDescriptor, 'fieldId' | 'definitionId' | 'writable' | 'kind'> | null | undefined,
): FieldReferenceCandidatesContext {
  if (!projection || !field || field.kind !== 'reference') {
    return {
      candidates: EMPTY_TARGETS,
      annotatedCandidates: EMPTY_ANNOTATED,
      eligibleCandidates: undefined,
    };
  }

  let cache = fieldCandidatesCache.get(projection);
  if (!cache) {
    cache = new Map();
    fieldCandidatesCache.set(projection, cache);
  }

  const lookup = indexProjection(projection);
  const legacy = lookup.legacyCandidatesByFieldId.get(field.fieldId);
  if (legacy && legacy.length > 0) {
    const cacheKey = `legacy:${field.fieldId}`;
    let bundle = cache.get(cacheKey);
    if (!bundle) {
      bundle = { candidates: legacy, annotated: annotateReferenceCandidates(legacy) };
      cache.set(cacheKey, bundle);
    }
    return {
      candidates: bundle.candidates,
      annotatedCandidates: bundle.annotated,
      eligibleCandidates: bundle.annotated,
    };
  }

  const defTargets = projection.referenceTargetsByDefinition?.[field.definitionId];
  const hasDefTable = Array.isArray(defTargets);
  if (field.writable || hasDefTable) {
    const cacheKey = `def:${field.definitionId}`;
    let bundle = cache.get(cacheKey);
    if (!bundle) {
      const targets = hasDefTable && defTargets.length > 0 ? defTargets : EMPTY_TARGETS;
      bundle = {
        candidates: targets,
        annotated: targets.length > 0 ? annotateReferenceCandidates(targets) : EMPTY_ANNOTATED,
      };
      cache.set(cacheKey, bundle);
    }
    return {
      candidates: bundle.candidates,
      annotatedCandidates: bundle.annotated,
      eligibleCandidates: bundle.annotated,
    };
  }

  return {
    candidates: EMPTY_TARGETS,
    annotatedCandidates: EMPTY_ANNOTATED,
    eligibleCandidates: undefined,
  };
}

/**
 * Classifies a field's reference state into:
 * - `absent`: unset reference;
 * - `resolved`: explicit reference pointing to an existing object in the projection, and when
 *   `candidates` is provided (including an empty array `[]`), matching a candidate by
 *   `${targetId}:${dest}`;
 * - `unresolved`: explicit reference with `target === null`, created/missing target object, or
 *   target/`DEST` missing from the field's eligible candidate array (`candidates !== undefined`).
 *
 * Pass `candidates === undefined` only when candidate eligibility information is unavailable.
 */
export function classifyReferenceState(
  reference: ReferenceState | null | undefined,
  projection: ProjectProjection | null | undefined,
  candidates?: readonly AnnotatedReferenceCandidate[],
): ResolvedReferenceStatus {
  if (!reference || reference.state === 'absent') {
    return { status: 'absent' };
  }
  if (reference.target === null) {
    return {
      status: 'unresolved',
      rawPath: reference.rawPath,
      dest: reference.dest,
      targetId: null,
      reason: 'null-target',
    };
  }
  if (reference.target.kind !== 'existing') {
    const changeId = reference.target.changeId;
    const matchedPending = candidates?.find(
      (item) =>
        item.candidate.pendingCreationId === changeId && item.candidate.dest === reference.dest,
    );
    if (matchedPending) {
      return {
        status: 'resolved-pending',
        rawPath: reference.rawPath,
        dest: reference.dest,
        changeId,
        shortName: matchedPending.candidate.shortName,
        candidate: matchedPending,
        pathStale: matchedPending.candidate.path !== reference.rawPath,
      };
    }
    return {
      status: 'unresolved',
      rawPath: reference.rawPath,
      dest: reference.dest,
      targetId: null,
      reason: 'created-target',
    };
  }

  const targetId = reference.target.objectId;
  const lookup = indexProjection(projection ?? null);
  const object = lookup.objectById.get(targetId);
  if (!object) {
    return {
      status: 'unresolved',
      rawPath: reference.rawPath,
      dest: reference.dest,
      targetId,
      reason: 'missing-object',
    };
  }

  if (candidates === undefined) {
    return {
      status: 'resolved',
      rawPath: reference.rawPath,
      dest: reference.dest,
      targetId,
      object,
      candidate: null,
    };
  }

  const key = `${targetId}:${reference.dest}`;
  const matchedCandidate = candidates.find((item) => item.key === key) ?? null;
  if (!matchedCandidate) {
    return {
      status: 'unresolved',
      rawPath: reference.rawPath,
      dest: reference.dest,
      targetId,
      reason: 'not-in-candidates',
    };
  }

  return {
    status: 'resolved',
    rawPath: reference.rawPath,
    dest: reference.dest,
    targetId,
    object,
    candidate: matchedCandidate,
  };
}

export type ObjectPeekProperty = {
  fieldId: string;
  name: string;
  valueDisplay: string;
  unit: string | null;
  /** Formatted summary `name = value [unit]`. */
  formatted: string;
  isReference: boolean;
  isNonDefault: boolean;
};

export type ObjectPeekSummary = {
  objectId: string;
  shortName: string;
  kind: string;
  definitionId: string | null;
  path: string;
  writable: boolean;
  sourceFileName: string | null;
  sourcePath: string | null;
  sourceReadonly: boolean;
  sourceRoleHint: string | null;
  sourceRoleLabel: string | null;
  lock: ResolvedEditLock | null;
  keyProperties: ObjectPeekProperty[];
  totalFieldCount: number;
  incomingCount: number;
  outgoingCount: number;
};

function tailPathSegment(rawPath: string): string {
  const parts = rawPath.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : rawPath;
}

function summarizePeekProperty(
  field: FieldDescriptor,
  changes: readonly ConfigurationChange[],
  objectById: ReadonlyMap<string, ObjectProjection>,
): { property: ObjectPeekProperty; tier: number } | null {
  const name = fieldName(field);
  const staged = stagedField(changes, field.fieldId);

  if (field.kind === 'reference') {
    const ref = staged?.op === 'set-reference' ? staged.value : field.reference;
    if (!ref || ref.state !== 'explicit') return null;
    const targetObj =
      ref.target?.kind === 'existing' ? objectById.get(ref.target.objectId) : undefined;
    const targetDisplay = targetObj?.shortName ?? tailPathSegment(ref.rawPath);
    const isDefDefault = field.provenance?.kind === 'definitionDefault';
    const tier = isDefDefault ? 3 : targetObj ? 0 : 1;
    return {
      tier,
      property: {
        fieldId: field.fieldId,
        name,
        valueDisplay: targetDisplay,
        unit: null,
        formatted: `${name} = ${targetDisplay}`,
        isReference: true,
        isNonDefault: !isDefDefault,
      },
    };
  }

  const value: ValueState = staged?.op === 'set-value' ? staged.value : field.current;
  const isDefDefault = field.provenance?.kind === 'definitionDefault';
  let lexeme: string | null = null;
  let isExplicit = false;
  if (value.state === 'explicit') {
    lexeme = value.value.lexeme;
    isExplicit = true;
  } else if (field.defaultValue !== null) {
    lexeme = field.defaultValue.lexeme;
  }
  if (lexeme === null || lexeme.trim() === '') return null;

  const isNonDefault =
    isExplicit && (field.defaultValue === null || lexeme !== field.defaultValue.lexeme);
  let tier: number;
  if (isExplicit && !isDefDefault && isNonDefault) tier = 0;
  else if (isExplicit && !isDefDefault) tier = 1;
  else if (!isDefDefault) tier = 2;
  else tier = 3;

  const unit = field.unit?.trim() || null;
  const valueDisplay = unit ? `${lexeme} ${unit}` : lexeme;
  return {
    tier,
    property: {
      fieldId: field.fieldId,
      name,
      valueDisplay,
      unit,
      formatted: `${name} = ${valueDisplay}`,
      isReference: false,
      isNonDefault,
    },
  };
}

/**
 * Extracts a zero-IPC in-place Peek summary for a target ECUC/AUTOSAR object from the current
 * `ProjectProjection` index, prioritizing core / non-default / explicit parameters and references.
 */
export function extractObjectPeekSummary(
  projection: ProjectProjection | null | undefined,
  objectId: string | null | undefined,
  t: Translator,
  changes: readonly ConfigurationChange[] = [],
  maxProperties = 6,
): ObjectPeekSummary | null {
  if (!projection || !objectId) return null;
  const lookup = indexProjection(projection);
  const object = lookup.objectById.get(objectId);
  if (!object) return null;

  const source = projection.sources?.find((entry) => entry.sourceId === object.sourceId);
  const sourcePath = source?.path ? displayPath(source.path) : null;
  const sourceFileName = sourcePath ? labelFromPath(sourcePath) : null;
  const sourceRoleHint = source?.roleHint?.trim() || null;
  const sourceRoleLabel = formatSourceRoleHint(source?.roleHint, t);
  const lock = resolveObjectEditLock(object, source);

  const fields = lookup.byObjectIdList.get(objectId) ?? [];
  const scored: { property: ObjectPeekProperty; tier: number; index: number }[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const entry = summarizePeekProperty(fields[index], changes, lookup.objectById);
    if (entry) scored.push({ ...entry, index });
  }
  scored.sort((left, right) => left.tier - right.tier || left.index - right.index);

  const edges = lookup.referencesByNodeId.get(objectId) ?? [];
  let incomingCount = 0;
  let outgoingCount = 0;
  for (const edge of edges) {
    if (edge.objectId === objectId) outgoingCount += 1;
    if (edge.targetId === objectId) incomingCount += 1;
  }

  return {
    objectId: object.objectId,
    shortName: object.shortName,
    kind: object.kind,
    definitionId:
      object.definitionId && object.definitionId !== object.kind ? object.definitionId : null,
    path: object.path,
    writable: object.writable,
    sourceFileName,
    sourcePath,
    sourceReadonly: Boolean(source?.readonly),
    sourceRoleHint,
    sourceRoleLabel,
    lock,
    keyProperties: scored.slice(0, Math.max(0, maxProperties)).map((entry) => entry.property),
    totalFieldCount: fields.length,
    incomingCount,
    outgoingCount,
  };
}
