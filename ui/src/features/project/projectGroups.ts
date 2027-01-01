import type {
  ConfigurationChange,
  ConfigurationDiagnostic,
  FieldDescriptor,
  ObjectProjection,
} from '../../ipc/types';
import type { PlanDiagnostic } from '../../ipc/types';

/** First-level object view groups, in display order (ADR 0020). */
export const objectGroups = [
  'modules',
  'application',
  'communication',
  'types',
  'bsw',
  'other',
] as const;
export type ObjectGroup = (typeof objectGroups)[number];

type GroupedObject = Pick<
  ObjectProjection,
  'objectId' | 'parentId' | 'kind' | 'definitionId' | 'shortName'
>;

/** The ECUC module a configuration object belongs to, from its definition. */
export function moduleName(object: { definitionId: string | null }): string | null {
  return object.definitionId?.match(/\/EcucDefs\/([^/]+)/)?.[1] ?? null;
}

/** Tree label: a module configuration shows its module name, any other object its short name. */
export function moduleLabel(object: Pick<GroupedObject, 'kind' | 'definitionId' | 'shortName'>) {
  return object.kind === 'ECUC-MODULE-CONFIGURATION-VALUES'
    ? (moduleName(object) ?? object.shortName)
    : object.shortName;
}

/** Group of a top-level element, read from its kind like the object role colour. */
export function objectGroup(object: Pick<GroupedObject, 'kind'>): ObjectGroup {
  const kind = object.kind;
  if (kind === 'ECUC-MODULE-CONFIGURATION-VALUES') return 'modules';
  if (kind.startsWith('BSW-')) return 'bsw';
  if (
    /(DATA-TYPE|BASE-TYPE|MODE-DECLARATION-GROUP$|^SW-ADDR-METHOD$|^COMPU-METHOD$|^UNIT$)/.test(
      kind,
    )
  )
    return 'types';
  if (/(COMPONENT|PORT-PROTOTYPE|INTERFACE|RUNNABLE|CONNECTOR)/.test(kind)) return 'application';
  if (/(^SYSTEM|^ECU-INSTANCE$|^CAN-|FRAME|PDU|I-SIGNAL|CLUSTER)/.test(kind))
    return 'communication';
  return 'other';
}

export type TreeNode =
  | { type: 'group'; key: string; group: ObjectGroup; children: TreeNode[] }
  | { type: 'object'; key: string; object: GroupedObject; children: TreeNode[] };

const groupedTreeCache = new WeakMap<readonly GroupedObject[], TreeNode[]>();

/**
 * Builds the grouped object view: packages are not nodes; each element directly
 * under a package (or at the root) joins its group, and keeps its own nesting.
 * BSW modules sort by module name, other members by name.
 */
export function groupedObjectTree(objects: readonly GroupedObject[]): TreeNode[] {
  const cached = groupedTreeCache.get(objects);
  if (cached) return cached;
  const byId = new Map<string, GroupedObject>();
  for (const object of objects) byId.set(object.objectId, object);
  const children = new Map<string, GroupedObject[]>();
  const members = new Map<ObjectGroup, GroupedObject[]>();
  const isPackage = (object: GroupedObject) => object.kind === 'AR-PACKAGE';
  for (const object of objects) {
    if (isPackage(object)) continue;
    const parent = object.parentId ? byId.get(object.parentId) : undefined;
    if (parent && !isPackage(parent)) {
      let list = children.get(parent.objectId);
      if (!list) children.set(parent.objectId, (list = []));
      list.push(object);
      continue;
    }
    const group = objectGroup(object);
    let list = members.get(group);
    if (!list) members.set(group, (list = []));
    list.push(object);
  }
  const node = (object: GroupedObject): TreeNode => ({
    type: 'object',
    key: object.objectId,
    object,
    children: (children.get(object.objectId) ?? []).map(node),
  });
  const result = objectGroups.flatMap((group) => {
    const list = members.get(group);
    if (!list?.length) return [];
    const sorted = [...list].sort(
      (left, right) =>
        moduleLabel(left).localeCompare(moduleLabel(right)) ||
        left.shortName.localeCompare(right.shortName),
    );
    return [{ type: 'group' as const, key: `group:${group}`, group, children: sorted.map(node) }];
  });
  groupedTreeCache.set(objects, result);
  return result;
}

export type ObjectMarks = {
  errors: number;
  warnings: number;
  modified: boolean;
  unapplied: boolean;
};

/** Multiplicity as `lower..upper`, `*` for unbounded. */
export function multiplicity(lower: number, upper: number | null) {
  return `${lower}..${upper ?? '*'}`;
}

/** Serialized current state of a field; equal strings mean an unchanged field. */
export function fieldState(field: Pick<FieldDescriptor, 'current' | 'reference'>): string {
  const val =
    field.current.state === 'explicit'
      ? `E:${field.current.value.kind.length}:${field.current.value.kind}:${field.current.value.lexeme.length}:${field.current.value.lexeme}`
      : 'A';
  const ref =
    field.reference == null
      ? 'N'
      : field.reference.state === 'absent'
        ? 'R'
        : `X:${field.reference.rawPath.length}:${field.reference.rawPath}`;
  return `${val}|${ref}`;
}

type BaseMarksCacheEntry = {
  objects: readonly Pick<ObjectProjection, 'objectId' | 'path'>[];
  fields: readonly Pick<FieldDescriptor, 'fieldId' | 'objectId' | 'current' | 'reference'>[];
  diagnostics: readonly Pick<ConfigurationDiagnostic, 'objectId' | 'fieldId' | 'severity'>[];
  integrationIssues: readonly Pick<PlanDiagnostic, 'object'>[];
  saved: Readonly<Record<string, string>> | null;
  fieldObject: Map<string, string> | null;
  parents: Map<string, string>;
  baseMarks: Map<string, ObjectMarks>;
  lastChanges: readonly ConfigurationChange[];
  lastResult: Map<string, ObjectMarks>;
};

const objectMarksCache = new WeakMap<readonly TreeNode[], BaseMarksCacheEntry>();

function buildBaseMarks(
  tree: readonly TreeNode[],
  input: {
    objects: readonly Pick<ObjectProjection, 'objectId' | 'path'>[];
    fields: readonly Pick<FieldDescriptor, 'fieldId' | 'objectId' | 'current' | 'reference'>[];
    diagnostics: readonly Pick<ConfigurationDiagnostic, 'objectId' | 'fieldId' | 'severity'>[];
    integrationIssues: readonly Pick<PlanDiagnostic, 'object'>[];
    saved: Readonly<Record<string, string>> | null;
  },
) {
  const own = new Map<string, ObjectMarks>();
  const mark = (objectId: string) => {
    let entry = own.get(objectId);
    if (!entry)
      own.set(objectId, (entry = { errors: 0, warnings: 0, modified: false, unapplied: false }));
    return entry;
  };
  let fieldObject: Map<string, string> | null = null;
  const ensureFieldObject = () => {
    if (fieldObject === null) {
      fieldObject = new Map<string, string>();
      for (const field of input.fields) fieldObject.set(field.fieldId, field.objectId);
    }
    return fieldObject;
  };
  for (const issue of input.diagnostics) {
    const objectId =
      issue.objectId ?? (issue.fieldId ? ensureFieldObject().get(issue.fieldId) : undefined);
    if (!objectId) continue;
    if (issue.severity === 'error') mark(objectId).errors++;
    else if (issue.severity === 'warning') mark(objectId).warnings++;
  }
  if (input.integrationIssues.length > 0) {
    const byPath = new Map<string, string>();
    for (const object of input.objects) byPath.set(object.path, object.objectId);
    for (const issue of input.integrationIssues) {
      const objectId = issue.object ? byPath.get(issue.object) : undefined;
      if (objectId) mark(objectId).errors++;
    }
  }
  if (input.saved) {
    const saved = input.saved;
    for (let i = 0; i < input.fields.length; i += 1) {
      const field = input.fields[i];
      if (own.get(field.objectId)?.modified) continue;
      const savedVal = saved[field.fieldId];
      if (savedVal === undefined || savedVal !== fieldState(field)) {
        mark(field.objectId).modified = true;
      }
    }
  }
  const parents = new Map<string, string>();
  const baseMarks = new Map<string, ObjectMarks>();
  const visit = (node: TreeNode): ObjectMarks => {
    const total = { errors: 0, warnings: 0, modified: false, unapplied: false };
    const add = (marks: ObjectMarks | undefined) => {
      if (!marks) return;
      total.errors += marks.errors;
      total.warnings += marks.warnings;
      total.modified ||= marks.modified;
      total.unapplied ||= marks.unapplied;
    };
    if (node.type === 'object') add(own.get(node.object.objectId));
    for (const child of node.children) {
      parents.set(child.key, node.key);
      add(visit(child));
    }
    baseMarks.set(node.key, total);
    return total;
  };
  for (const root of tree) visit(root);
  return { fieldObject, parents, baseMarks };
}

function sameArrayOrEmpty<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === 0 && b.length === 0);
}

/**
 * Marks per tree node, summed over its subtree: diagnostics (by object, or by
 * object path for standard input findings), fields that differ from the saved
 * baseline, and staged drafts.
 */
export function objectMarks(
  tree: readonly TreeNode[],
  input: {
    objects: readonly Pick<ObjectProjection, 'objectId' | 'path'>[];
    fields: readonly Pick<FieldDescriptor, 'fieldId' | 'objectId' | 'current' | 'reference'>[];
    diagnostics: readonly Pick<ConfigurationDiagnostic, 'objectId' | 'fieldId' | 'severity'>[];
    integrationIssues: readonly Pick<PlanDiagnostic, 'object'>[];
    saved: Readonly<Record<string, string>> | null;
    changes: readonly ConfigurationChange[];
  },
): Map<string, ObjectMarks> {
  let cached = objectMarksCache.get(tree);
  if (
    !cached ||
    !sameArrayOrEmpty(cached.objects, input.objects) ||
    !sameArrayOrEmpty(cached.fields, input.fields) ||
    !sameArrayOrEmpty(cached.diagnostics, input.diagnostics) ||
    !sameArrayOrEmpty(cached.integrationIssues, input.integrationIssues) ||
    cached.saved !== input.saved
  ) {
    const built = buildBaseMarks(tree, input);
    cached = {
      objects: input.objects,
      fields: input.fields,
      diagnostics: input.diagnostics,
      integrationIssues: input.integrationIssues,
      saved: input.saved,
      ...built,
      lastChanges: [],
      lastResult: built.baseMarks,
    };
    objectMarksCache.set(tree, cached);
  }
  if (input.changes.length === 0) return cached.baseMarks;
  if (cached.lastChanges === input.changes) return cached.lastResult;

  if (cached.fieldObject === null) {
    const map = new Map<string, string>();
    for (const field of input.fields) map.set(field.fieldId, field.objectId);
    cached.fieldObject = map;
  }

  // Overlay only the small set of staged changes onto a shallow copy of the cached base marks.
  const result = new Map(cached.baseMarks);
  const touched = new Set<string>();
  for (const change of input.changes) {
    const objectId =
      'field' in change
        ? change.field.kind === 'existing'
          ? cached.fieldObject.get(change.field.fieldId)
          : change.field.object.kind === 'existing'
            ? change.field.object.objectId
            : undefined
        : 'parent' in change
          ? change.parent.kind === 'existing'
            ? change.parent.objectId
            : undefined
          : change.object.kind === 'existing'
            ? change.object.objectId
            : undefined;
    let cur = objectId;
    while (cur && !touched.has(cur)) {
      touched.add(cur);
      const existing = result.get(cur);
      if (existing && !existing.unapplied) {
        result.set(cur, { ...existing, unapplied: true });
      }
      cur = cached.parents.get(cur);
    }
  }
  cached.lastChanges = input.changes;
  cached.lastResult = result;
  return result;
}
