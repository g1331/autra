import type { I18nKey, LocalizedText, MessageParams } from '../../i18n';
import type {
  ConfigurationChange,
  DerivedSourceKind,
  EditLock,
  FieldDescriptor,
  LockReason,
  ObjectProjection,
  SourceProjection,
  ValueProvenance,
} from '../../ipc/types';
import type { Tone } from '../../shared/ui/Surfaces';
import { parseIntegerLexeme } from './valueEquivalence';

export type ParameterGroup = 'attention' | 'core' | 'default';

export type ParameterGroupContext = {
  errorsCount: number;
  warningsCount: number;
  hasRejection: boolean;
  outOfRange: boolean;
  hasStaged: boolean;
};

export type ProvenanceDisplayKind = ValueProvenance['kind'] | 'unknown';

export type ProvenanceSummary = {
  kind: ProvenanceDisplayKind;
  derivedSourceKind: DerivedSourceKind | null;
  labelKey: I18nKey;
  label: string;
  detail: string | null;
  tone: Tone;
};

export type LockScope = 'readOnlyFile' | 'lockedObject' | 'lockedField';

export type ResolvedEditLock = {
  scope: LockScope;
  scopeLabelKey: I18nKey;
  reason: LockReason | null;
  reasonLabelKey: I18nKey | null;
  reasonDetailKey: I18nKey | null;
  editableHint: string | null;
  fallbackReason: LocalizedText | null;
  sourceRoleHint: string | null;
};

type Translator = (key: string, params?: MessageParams) => string;

export const DERIVED_SOURCE_LABEL_KEYS: Record<DerivedSourceKind, I18nKey> = {
  dbc: 'editor.provenance.derived.dbc',
  ldf: 'editor.provenance.derived.ldf',
  ecuExtract: 'editor.provenance.derived.ecuExtract',
  linkedGroup: 'editor.provenance.derived.linkedGroup',
};

export const LOCK_SCOPE_LABEL_KEYS: Record<LockScope, I18nKey> = {
  readOnlyFile: 'editor.lock.scope.readOnlyFile',
  lockedObject: 'editor.lock.scope.lockedObject',
  lockedField: 'editor.lock.scope.lockedField',
};

export const LOCK_REASON_META: Record<LockReason, { labelKey: I18nKey; detailKey: I18nKey }> = {
  readOnlySourceFile: {
    labelKey: 'editor.lock.reason.readOnlySourceFile.label',
    detailKey: 'editor.lock.reason.readOnlySourceFile.detail',
  },
  baseLayerImmutable: {
    labelKey: 'editor.lock.reason.baseLayerImmutable.label',
    detailKey: 'editor.lock.reason.baseLayerImmutable.detail',
  },
  publishedInformation: {
    labelKey: 'editor.lock.reason.publishedInformation.label',
    detailKey: 'editor.lock.reason.publishedInformation.detail',
  },
  configPhaseRestricted: {
    labelKey: 'editor.lock.reason.configPhaseRestricted.label',
    detailKey: 'editor.lock.reason.configPhaseRestricted.detail',
  },
  unsafeXmlContext: {
    labelKey: 'editor.lock.reason.unsafeXmlContext.label',
    detailKey: 'editor.lock.reason.unsafeXmlContext.detail',
  },
  unsupportedDefinitionSemantics: {
    labelKey: 'editor.lock.reason.unsupportedDefinitionSemantics.label',
    detailKey: 'editor.lock.reason.unsupportedDefinitionSemantics.detail',
  },
  layerOperationRequired: {
    labelKey: 'editor.lock.reason.layerOperationRequired.label',
    detailKey: 'editor.lock.reason.layerOperationRequired.detail',
  },
  unsupportedVariationPoint: {
    labelKey: 'editor.lock.reason.unsupportedVariationPoint.label',
    detailKey: 'editor.lock.reason.unsupportedVariationPoint.detail',
  },
  unsupportedDefinitionEdition: {
    labelKey: 'editor.lock.reason.unsupportedDefinitionEdition.label',
    detailKey: 'editor.lock.reason.unsupportedDefinitionEdition.detail',
  },
  unknownDefinition: {
    labelKey: 'editor.lock.reason.unknownDefinition.label',
    detailKey: 'editor.lock.reason.unknownDefinition.detail',
  },
  duplicateObjectPath: {
    labelKey: 'editor.lock.reason.duplicateObjectPath.label',
    detailKey: 'editor.lock.reason.duplicateObjectPath.detail',
  },
  ruleInventoryFault: {
    labelKey: 'editor.lock.reason.ruleInventoryFault.label',
    detailKey: 'editor.lock.reason.ruleInventoryFault.detail',
  },
};

const SOURCE_ROLE_HINT_KEYS: ReadonlyMap<string, I18nKey> = new Map<string, I18nKey>([
  ['source', 'editor.sourceRole.source'],
  ['base', 'editor.sourceRole.base'],
  ['standard', 'editor.sourceRole.standard'],
  ['external-mcal', 'editor.sourceRole.externalMcal'],
  ['ecuc_values', 'editor.sourceRole.ecucValues'],
]);

/** Decimal or `0x` hexadecimal integer lexeme, as the backend accepts it; null otherwise. */
export function parseInteger(lexeme: string): bigint | null {
  return parseIntegerLexeme(lexeme);
}

/** The other base of an integer lexeme: hexadecimal for decimal input and the reverse. */
export function alternateBase(lexeme: string): string | null {
  const value = parseInteger(lexeme);
  if (value === null) return null;
  if (/0x/i.test(lexeme)) return value.toString();
  const magnitude = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}0x${magnitude.toString(16).toUpperCase()}`;
}

/** Immediate hint only; validation still runs on apply. Lexemes can exceed Number precision. */
export function outsideRange(
  lexeme: string,
  field: Pick<FieldDescriptor, 'minimum' | 'maximum'>,
): boolean {
  const value = parseInteger(lexeme);
  if (value === null) return false;
  try {
    return (
      (field.minimum !== null && value < BigInt(field.minimum)) ||
      (field.maximum !== null && value > BigInt(field.maximum))
    );
  } catch {
    return false;
  }
}

/** The staged value or reference change of an existing field. */
export function stagedField(changes: readonly ConfigurationChange[], fieldId: string) {
  return changes.find(
    (change): change is Extract<ConfigurationChange, { op: 'set-value' | 'set-reference' }> =>
      (change.op === 'set-value' || change.op === 'set-reference') &&
      change.field.kind === 'existing' &&
      change.field.fieldId === fieldId,
  );
}

/** Formats a source `roleHint` into a localized friendly label, preserving unknown values verbatim. */
export function formatSourceRoleHint(
  roleHint: string | null | undefined,
  t: Translator,
): string | null {
  const trimmed = roleHint?.trim();
  if (!trimmed) return null;
  const knownKey = SOURCE_ROLE_HINT_KEYS.get(trimmed);
  return knownKey ? t(knownKey) : trimmed;
}

/**
 * Projects the authoritative `ValueProvenance` into display label, detail, and tone.
 * Never guesses `definitionDefault` or `userExplicit` when provenance is `unconfirmed`
 * or omitted (`undefined` in legacy fixtures).
 */
export function describeValueProvenance(
  provenance: ValueProvenance | undefined,
  t: Translator,
): ProvenanceSummary {
  if (!provenance) {
    return {
      kind: 'unknown',
      derivedSourceKind: null,
      labelKey: 'editor.provenance.unknown',
      label: t('editor.provenance.unknown'),
      detail: t('editor.provenance.detail.unconfirmed'),
      tone: 'neutral',
    };
  }
  switch (provenance.kind) {
    case 'definitionDefault':
      return {
        kind: 'definitionDefault',
        derivedSourceKind: null,
        labelKey: 'editor.provenance.definitionDefault',
        label: t('editor.provenance.definitionDefault'),
        detail: null,
        tone: 'neutral',
      };
    case 'baseInherited':
      return {
        kind: 'baseInherited',
        derivedSourceKind: null,
        labelKey: 'editor.provenance.baseInherited',
        label: t('editor.provenance.baseInherited'),
        detail: t('editor.provenance.detail.baseInherited', {
          layer: provenance.layer,
          file: provenance.file,
        }),
        tone: 'neutral',
      };
    case 'projectOverride':
      return {
        kind: 'projectOverride',
        derivedSourceKind: null,
        labelKey: 'editor.provenance.projectOverride',
        label: t('editor.provenance.projectOverride'),
        detail: provenance.baseValue
          ? t('editor.provenance.detail.overrideBase', { value: provenance.baseValue.lexeme })
          : null,
        tone: 'info',
      };
    case 'variantOverride':
      return {
        kind: 'variantOverride',
        derivedSourceKind: null,
        labelKey: 'editor.provenance.variantOverride',
        label: t('editor.provenance.variantOverride'),
        detail: provenance.baseValue
          ? t('editor.provenance.detail.variantBase', {
              group: provenance.group,
              option: provenance.option,
              value: provenance.baseValue.lexeme,
            })
          : t('editor.provenance.detail.variant', {
              group: provenance.group,
              option: provenance.option,
            }),
        tone: 'info',
      };
    case 'derived': {
      const labelKey = DERIVED_SOURCE_LABEL_KEYS[provenance.sourceKind];
      const sourceRef = provenance.sourceRef.trim();
      return {
        kind: 'derived',
        derivedSourceKind: provenance.sourceKind,
        labelKey,
        label: t(labelKey),
        detail: sourceRef ? t('editor.provenance.detail.derived', { source: sourceRef }) : null,
        tone: 'teal',
      };
    }
    case 'userExplicit':
      return {
        kind: 'userExplicit',
        derivedSourceKind: null,
        labelKey: 'editor.provenance.userExplicit',
        label: t('editor.provenance.userExplicit'),
        detail: null,
        tone: 'info',
      };
    case 'unconfirmed':
      return {
        kind: 'unconfirmed',
        derivedSourceKind: null,
        labelKey: 'editor.provenance.unconfirmed',
        label: t('editor.provenance.unconfirmed'),
        detail: t('editor.provenance.detail.unconfirmed'),
        tone: 'warning',
      };
  }
}

function sameEditLock(a: EditLock | null | undefined, b: EditLock | null | undefined): boolean {
  if (!a || !b) return false;
  return a.reason === b.reason && (a.editableHint ?? null) === (b.editableHint ?? null);
}

function normalizeHint(hint: string | null | undefined): string | null {
  const trimmed = hint?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Resolves the authoritative lock explanation for an object, distinguishing read-only
 * source files from object-level locks while preserving legacy `object.reason` fallback.
 */
export function resolveObjectEditLock(
  object: Pick<ObjectProjection, 'writable' | 'reason' | 'lock'> | null | undefined,
  source: Pick<SourceProjection, 'path' | 'readonly' | 'roleHint'> | null | undefined,
): ResolvedEditLock | null {
  if (!object) return null;
  const objectLock = object.lock ?? null;
  const isReadonlySource = Boolean(source?.readonly);
  if (object.writable && !objectLock && !isReadonlySource) return null;

  const reason: LockReason | null =
    objectLock?.reason ?? (isReadonlySource ? 'readOnlySourceFile' : null);
  const scope: LockScope =
    reason === 'readOnlySourceFile' || (isReadonlySource && !objectLock)
      ? 'readOnlyFile'
      : 'lockedObject';
  const editableHint =
    normalizeHint(objectLock?.editableHint) ??
    (reason === 'readOnlySourceFile' ? normalizeHint(source?.path) : null);
  const meta = reason ? LOCK_REASON_META[reason] : null;

  return {
    scope,
    scopeLabelKey: LOCK_SCOPE_LABEL_KEYS[scope],
    reason,
    reasonLabelKey: meta?.labelKey ?? null,
    reasonDetailKey: meta?.detailKey ?? null,
    editableHint,
    fallbackReason: object.reason ?? null,
    sourceRoleHint: normalizeHint(source?.roleHint),
  };
}

/**
 * Resolves the authoritative lock explanation for a field.
 * Field-level locks take precedence over object-level locks, which take precedence over
 * source-file readonly markers; distinguishes read-only file, locked object, and locked field.
 */
export function resolveFieldEditLock(
  field: Pick<FieldDescriptor, 'writable' | 'reason' | 'lock'>,
  object: Pick<ObjectProjection, 'writable' | 'reason' | 'lock'> | null | undefined,
  source: Pick<SourceProjection, 'path' | 'readonly' | 'roleHint'> | null | undefined,
): ResolvedEditLock | null {
  const fieldLock = field.lock ?? null;
  const objectLock = object?.lock ?? null;
  const isReadonlySource = Boolean(source?.readonly);
  const isLocked = !field.writable || Boolean(fieldLock) || Boolean(objectLock) || isReadonlySource;
  if (!isLocked) return null;

  const effectiveLock: EditLock | null =
    fieldLock ??
    objectLock ??
    (isReadonlySource
      ? { reason: 'readOnlySourceFile', editableHint: normalizeHint(source?.path) }
      : null);

  const hasDistinctFieldLock = Boolean(fieldLock && !sameEditLock(fieldLock, objectLock));

  let scope: LockScope;
  if (
    effectiveLock?.reason === 'readOnlySourceFile' ||
    (isReadonlySource && !hasDistinctFieldLock && !objectLock)
  ) {
    scope = 'readOnlyFile';
  } else if (hasDistinctFieldLock) {
    scope = 'lockedField';
  } else if (objectLock || object?.writable === false) {
    scope = 'lockedObject';
  } else {
    scope = 'lockedField';
  }

  const reason = effectiveLock?.reason ?? null;
  const editableHint =
    normalizeHint(effectiveLock?.editableHint) ??
    (reason && objectLock?.reason === reason ? normalizeHint(objectLock.editableHint) : null) ??
    (reason === 'readOnlySourceFile' ? normalizeHint(source?.path) : null);
  const meta = reason ? LOCK_REASON_META[reason] : null;

  return {
    scope,
    scopeLabelKey: LOCK_SCOPE_LABEL_KEYS[scope],
    reason,
    reasonLabelKey: meta?.labelKey ?? null,
    reasonDetailKey: meta?.detailKey ?? null,
    editableHint,
    fallbackReason: field.reason ?? object?.reason ?? null,
    sourceRoleHint: normalizeHint(source?.roleHint),
  };
}

/**
 * True when the lock's reason label duplicates its scope label (e.g. `readOnlyFile` +
 * `readOnlySourceFile`), allowing lock strips to omit the repeated label while keeping detail.
 */
export function isLockReasonRedundantWithScope(
  lock: Pick<ResolvedEditLock, 'scope' | 'reason'>,
): boolean {
  return lock.scope === 'readOnlyFile' && lock.reason === 'readOnlySourceFile';
}

/**
 * True when a required field has neither an effective explicit non-empty value nor an explicit
 * reference and is not satisfied by a definition default.
 * A staged non-empty value or explicit reference clears the missing-value issue so unapplied
 * drafts (`changed`) stay distinct from unresolved problems (`issues`).
 */
export function isRequiredFieldMissing(
  field: Pick<FieldDescriptor, 'lowerMultiplicity' | 'current' | 'reference' | 'provenance'>,
  staged?: Extract<ConfigurationChange, { op: 'set-value' | 'set-reference' }>,
): boolean {
  if (field.lowerMultiplicity < 1) return false;
  if (staged?.op === 'set-value') {
    if (staged.value.state === 'explicit') {
      return staged.value.value.lexeme.trim() === '';
    }
    return field.provenance?.kind !== 'definitionDefault';
  }
  if (staged?.op === 'set-reference') {
    return !(staged.value.state === 'explicit' && staged.value.rawPath.trim() !== '');
  }
  return (
    field.current.state === 'absent' &&
    field.reference?.state !== 'explicit' &&
    field.provenance?.kind !== 'definitionDefault'
  );
}

/**
 * Classifies a parameter into the three smart-configurator groups:
 * - `attention`: diagnostics (error/warning), rejection, integer out-of-range, staged draft,
 *   or required-but-missing — including read-only / locked illegal items.
 * - `default`: non-attention fields whose authoritative provenance is `definitionDefault`.
 * - `core`: all other explicit, inherited, overridden (including same-value overrides),
 *   derived, or unconfirmed/unknown fields.
 */
export function classifyParameterGroup(
  field: Pick<FieldDescriptor, 'lowerMultiplicity' | 'current' | 'reference' | 'provenance'>,
  ctx: ParameterGroupContext,
): ParameterGroup {
  if (
    ctx.errorsCount > 0 ||
    ctx.warningsCount > 0 ||
    ctx.hasRejection ||
    ctx.outOfRange ||
    ctx.hasStaged ||
    isRequiredFieldMissing(field)
  ) {
    return 'attention';
  }
  if (field.provenance?.kind === 'definitionDefault') {
    return 'default';
  }
  return 'core';
}

export type GroupedParameters<T> = {
  attention: T[];
  core: T[];
  default: T[];
};

/** Partitions fields into `attention`, `core`, and `default` while preserving declaration order. */
export function groupParameterFields<
  T extends Pick<FieldDescriptor, 'lowerMultiplicity' | 'current' | 'reference' | 'provenance'>,
>(fields: readonly T[], getContext: (field: T) => ParameterGroupContext): GroupedParameters<T> {
  const grouped: GroupedParameters<T> = {
    attention: [],
    core: [],
    default: [],
  };
  for (const field of fields) {
    grouped[classifyParameterGroup(field, getContext(field))].push(field);
  }
  return grouped;
}
