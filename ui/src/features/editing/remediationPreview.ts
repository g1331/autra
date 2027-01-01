import { composedMessage, isMessage, message, ProductError } from '../../i18n';
import type { Text } from '../../i18n';
import type {
  ChangeImpact,
  ChangePreview,
  ConfigurationChange,
  ConfigurationDiagnostic,
  DiagnosticFixSelection,
  DiagnosticRemediation,
  FieldDescriptor,
  FixBatchPreview,
  ProjectProjection,
  SkipReason,
  SkippedFix,
  WorkbenchCapabilities,
} from '../../ipc/types';
import type { SaveDiffFile } from '../delivery/GitDiffViewer';
import { displayPath } from '../../pathDisplay';
import { fieldName } from './batchEditing';
import {
  formatChangeImpactValue,
  type FormattedImpactValue,
  type ImpactTranslate,
} from './changePreviewFormat';

export type RemediationPreviewMode = 'single' | 'batch';

export type RemediationPreviewIdentity = {
  workspaceEpoch: string;
  inputFingerprint: string;
  definitionFingerprint: string;
};

export type RemediationStaleKind = 'stale' | 'permission';

export type RemediationPreviewSession = {
  preview: FixBatchPreview;
  selections: DiagnosticFixSelection[];
  diagnostics: ConfigurationDiagnostic[];
  mode: RemediationPreviewMode;
  plannedIdentity?: RemediationPreviewIdentity;
  staleReason?: Text | null;
  staleKind?: RemediationStaleKind | null;
};

export type RemediationApplyBlockKind = 'busy' | 'permission' | 'drafts' | 'empty' | 'stale';

export type RemediationApplyBlock = {
  kind: RemediationApplyBlockKind;
  reason: Text;
};

export type RemediationApplyGuardInput = {
  session: Pick<
    RemediationPreviewSession,
    'preview' | 'plannedIdentity' | 'staleReason' | 'staleKind'
  > | null;
  busy?: Text | null;
  updateInstalling?: boolean;
  editActionReason?: Text | null;
  capabilities?: Pick<
    WorkbenchCapabilities,
    'fingerprint' | 'definitionFingerprint' | 'actions'
  > | null;
  projection?: Pick<
    ProjectProjection,
    'workspaceEpoch' | 'inputFingerprint' | 'definitionFingerprint' | 'capabilities'
  > | null;
  unappliedCount?: number;
  integrationUnapplied?: boolean;
};

const PERMISSION_LOST_KEYS = new Set([
  'backend.workbench.edit_unavailable',
  'backend.workbench.workspace_required',
  'backend.arxml.projection.readonly_source',
  'backend.arxml.changes.parent_read_only_or_source_mismatch',
  'backend.arxml.changes.new_field_owner_read_only',
  'backend.arxml.changes.mixed_reference_content_read_only',
]);

const STALE_PREVIEW_KEYS = new Set([
  'controller.error.staleDelivery',
  'backend.workbench.stale_delivery',
  'backend.configuration.change_identity_mismatch',
  'backend.arxml.changes.stale_change_set_identity',
  'backend.arxml.changes.stale_change_preview',
  'backend.arxml.changes.stale_field_id',
  'backend.arxml.changes.expected_original_value_changed',
  'backend.arxml.changes.expected_original_reference_changed',
  'backend.arxml.changes.object_not_in_workspace',
  'backend.arxml.changes.removed_object_missing',
  'backend.arxml.changes.rename_invalid_read_only_or_stale',
  'backend.arxml.changes.remove_read_only_or_stale',
  'backend.delivery.saved_source_mismatch',
  'backend.arxml.persistence.external_modification_overwrite_refused',
  'backend.arxml.persistence.project_manifest_externally_modified',
  'backend.arxml.persistence.application_source_externally_modified',
  'backend.arxml.persistence.project_root_missing',
  'backend.arxml.persistence.stale_source_reimport_required',
  'backend.arxml.persistence.save_preview_stale',
  'backend.arxml.fixes.stale',
  'backend.arxml.fixes.unavailable',
  'backend.arxml.fixes.conflict',
]);

const PERMISSION_LOST_TEXT_RE =
  /\b(read[- ]?only|permission\s+denied|not\s+writable|edit(?:ing)?\s+unavailable|cannot\s+edit)\b|只读|禁止修改|无编辑权限/i;

const STALE_PREVIEW_TEXT_RE =
  /\b(stale|outdated|superseded|mismatch|fingerprint|workspace\s*epoch|change\s*revision|external(?:ly)?\s+(?:file|source|modified|changed|edited)|changed\s+since\s+preview|expected_original_value_changed|expected_original_reference_changed)\b|已过期|快照不匹配|指纹不匹配|外部修改/i;

const MISSING_SOURCE_TEXT_RE =
  /\b(?:no\s+such\s+file\s+or\s+directory|cannot\s+find\s+the\s+(?:file|path)\s+specified|enoent)\b|\(\s*os\s+error\s+[23]\s*\)|系统找不到指定的(?:文件|路径)/i;

function hasText(value: Text | null | undefined): value is Text {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function collectErrorSignals(
  value: unknown,
  keys: Set<string>,
  texts: string[],
  seen: Set<object> = new Set(),
): void {
  if (value == null) return;
  if (typeof value === 'string') {
    if (value.trim()) texts.push(value);
    return;
  }
  if (typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (value instanceof Error) {
    if (value.message.trim()) texts.push(value.message);
    if (value instanceof ProductError) {
      collectErrorSignals(value.text, keys, texts, seen);
    } else if ('text' in value) {
      collectErrorSignals((value as { text?: unknown }).text, keys, texts, seen);
    }
    if ('product' in value) {
      collectErrorSignals((value as { product?: unknown }).product, keys, texts, seen);
    }
    if ('cause' in value) {
      collectErrorSignals((value as { cause?: unknown }).cause, keys, texts, seen);
    }
    return;
  }
  if (isMessage(value)) {
    keys.add(value.key);
    const record = value as Record<string, unknown>;
    if ('values' in record && record.values && typeof record.values === 'object') {
      for (const nested of Object.values(record.values as Record<string, unknown>)) {
        collectErrorSignals(nested, keys, texts, seen);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectErrorSignals(item, keys, texts, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  if ('message' in record && record.message !== value) {
    collectErrorSignals(record.message, keys, texts, seen);
  }
  if ('text' in record && record.text !== value) {
    collectErrorSignals(record.text, keys, texts, seen);
  }
  if ('values' in record && record.values && typeof record.values === 'object') {
    for (const nested of Object.values(record.values as Record<string, unknown>)) {
      collectErrorSignals(nested, keys, texts, seen);
    }
  }
}

export function resolvePlannedIdentity(
  session: Pick<RemediationPreviewSession, 'preview' | 'plannedIdentity'>,
): RemediationPreviewIdentity {
  return (
    session.plannedIdentity ?? {
      workspaceEpoch: session.preview.changeSet.workspaceEpoch,
      inputFingerprint: session.preview.changeSet.inputFingerprint,
      definitionFingerprint: session.preview.changeSet.definitionFingerprint,
    }
  );
}

/**
 * Checks authoritative `edit` capability on the current projection or capabilities snapshot.
 * Returns a localized reason when editing is unavailable, or `null` when allowed / unspecified.
 */
export function getEditCapabilityBlockReason(
  projection?: Pick<ProjectProjection, 'capabilities'> | null,
  capabilities?: Pick<WorkbenchCapabilities, 'actions'> | null,
): Text | null {
  const capability =
    projection?.capabilities?.find((item) => item.action === 'edit') ??
    capabilities?.actions?.find((item) => item.action === 'edit');
  if (capability && !capability.available) {
    return capability.reason ?? message('controller.capability.unavailable');
  }
  return null;
}

/**
 * Classifies a backend apply rejection to distinguish stale/snapshot-mismatch/external-change/
 * missing-source and lost-permission failures (which must fail-closed and forbid blind retries)
 * from transient retryable transport errors.
 */
export function classifyRemediationApplyError(error: unknown): {
  stale: boolean;
  kind: RemediationStaleKind | null;
  reason: Text | null;
} {
  const keys = new Set<string>();
  const texts: string[] = [];
  collectErrorSignals(error, keys, texts);

  for (const key of keys) {
    if (PERMISSION_LOST_KEYS.has(key)) {
      return {
        stale: true,
        kind: 'permission',
        reason: message('workflow.remediation.permissionLostReason'),
      };
    }
  }
  for (const key of keys) {
    if (STALE_PREVIEW_KEYS.has(key)) {
      return {
        stale: true,
        kind: 'stale',
        reason: message('workflow.remediation.stalePreviewReason'),
      };
    }
  }
  const combined = texts.join('\n');
  if (combined && PERMISSION_LOST_TEXT_RE.test(combined)) {
    return {
      stale: true,
      kind: 'permission',
      reason: message('workflow.remediation.permissionLostReason'),
    };
  }
  if (combined && (STALE_PREVIEW_TEXT_RE.test(combined) || MISSING_SOURCE_TEXT_RE.test(combined))) {
    return {
      stale: true,
      kind: 'stale',
      reason: message('workflow.remediation.stalePreviewReason'),
    };
  }
  return { stale: false, kind: null, reason: null };
}

/**
 * Single authoritative fail-closed guard shared by `RemediationPreviewDialog` and
 * `batchEditing.applyRemediationPreview`. Returns the blocking reason when applying
 * the preview must be refused, or `null` when safe to apply.
 */
export function getRemediationApplyBlockReason(
  input: RemediationApplyGuardInput,
): RemediationApplyBlock | null {
  if (!input.session) {
    return { kind: 'empty', reason: message('workflow.remediation.allSkippedReason') };
  }
  if (hasText(input.busy)) {
    return { kind: 'busy', reason: composedMessage('shell.busy', { operation: input.busy }) };
  }
  if (input.updateInstalling) {
    return { kind: 'busy', reason: message('shell.app.updateInstallingShort') };
  }
  const editReason = hasText(input.editActionReason)
    ? input.editActionReason
    : getEditCapabilityBlockReason(input.projection, input.capabilities);
  if (hasText(editReason)) {
    return { kind: 'permission', reason: editReason };
  }
  if ((input.unappliedCount ?? 0) > 0 || Boolean(input.integrationUnapplied)) {
    return { kind: 'drafts', reason: message('shell.reason.draft') };
  }
  if (input.session.preview.changeSet.changes.length === 0) {
    return { kind: 'empty', reason: message('workflow.remediation.allSkippedReason') };
  }
  if (hasText(input.session.staleReason)) {
    return {
      kind: input.session.staleKind === 'permission' ? 'permission' : 'stale',
      reason: input.session.staleReason,
    };
  }
  const planned = resolvePlannedIdentity(input.session);
  const epochMismatch = Boolean(
    planned.workspaceEpoch &&
    input.projection?.workspaceEpoch &&
    input.projection.workspaceEpoch !== planned.workspaceEpoch,
  );
  const capFpMismatch = Boolean(
    planned.inputFingerprint &&
    input.capabilities?.fingerprint &&
    input.capabilities.fingerprint !== planned.inputFingerprint,
  );
  const projFpMismatch = Boolean(
    planned.inputFingerprint &&
    input.projection?.inputFingerprint &&
    input.projection.inputFingerprint !== planned.inputFingerprint,
  );
  const capDefMismatch = Boolean(
    planned.definitionFingerprint &&
    input.capabilities?.definitionFingerprint &&
    input.capabilities.definitionFingerprint !== planned.definitionFingerprint,
  );
  const projDefMismatch = Boolean(
    planned.definitionFingerprint &&
    input.projection?.definitionFingerprint &&
    input.projection.definitionFingerprint !== planned.definitionFingerprint,
  );
  if (epochMismatch || capFpMismatch || projFpMismatch || capDefMismatch || projDefMismatch) {
    return { kind: 'stale', reason: message('workflow.remediation.stalePreviewReason') };
  }
  return null;
}

/**
 * Returns true when an invalidated preview can safely offer a one-click Re-plan action:
 * the preview is stale (not permission-lost, not blocked by unapplied drafts, and not busy)
 * and the controller supports planning with non-empty selections.
 */
export function canReplanRemediationPreview(
  input: RemediationApplyGuardInput & {
    canPlan?: boolean;
    selectionsCount?: number;
  },
): boolean {
  if (!input.canPlan || (input.selectionsCount ?? 0) === 0) return false;
  const block = getRemediationApplyBlockReason(input);
  return block?.kind === 'stale';
}

export type DiagnosticRemediationSummary = {
  diagnosticId: string | null;
  autoSafe: DiagnosticRemediation[];
  guidedChoices: DiagnosticRemediation[];
  primaryAutoSafe: DiagnosticRemediation | null;
  all: DiagnosticRemediation[];
  hasAny: boolean;
};

export type RemediationOpKind = ConfigurationChange['op'] | 'change';

export type RemediationImpactRow = {
  key: string;
  changeId: string;
  path: string;
  fieldLabel: string | null;
  paramDefinitionId: string | undefined;
  opKind: RemediationOpKind;
  incoming: boolean;
  before: FormattedImpactValue;
  after: FormattedImpactValue;
  rationale: string;
  diagnosticCode: string | null;
  sourceId: string;
  sourcePath: string;
};

export type RemediationFileDiffGroup = {
  sourceId: string;
  filePath: string;
  displayFilePath: string;
  readonly: boolean;
  roleHint: string | null;
  entries: RemediationImpactRow[];
};

export type RemediationSkippedRow = {
  key: string;
  diagnosticId: string;
  actionId: string | null;
  reason: SkipReason;
  reasonLabelKey: string;
  diagnosticCode: string | null;
  diagnosticTarget: string | null;
  message: string;
};

export const SKIP_REASON_LABEL_KEYS: Record<SkipReason, string> = {
  staleDiagnostic: 'workflow.remediation.skipReason.staleDiagnostic',
  unavailableAction: 'workflow.remediation.skipReason.unavailableAction',
  choiceRequired: 'workflow.remediation.skipReason.choiceRequired',
  conflictingWrite: 'workflow.remediation.skipReason.conflictingWrite',
};

export const REMEDIATION_OP_LABEL_KEYS: Record<RemediationOpKind, string> = {
  'set-value': 'workflow.remediation.op.setValue',
  'set-reference': 'workflow.remediation.op.setReference',
  'create-instance': 'workflow.remediation.op.createInstance',
  'rename-instance': 'workflow.remediation.op.renameInstance',
  'remove-instance': 'workflow.remediation.op.removeInstance',
  change: 'workflow.batch.explicit',
};

/**
 * Classifies backend-authoritative remediations on a diagnostic.
 * Diagnostics without a `diagnosticId` or without backend `remediations`
 * strictly yield `hasAny: false` — never fabricating synthetic fixes.
 */
export function summarizeDiagnosticRemediations(
  diagnostic: Pick<ConfigurationDiagnostic, 'diagnosticId' | 'remediations'>,
): DiagnosticRemediationSummary {
  const diagnosticId =
    typeof diagnostic.diagnosticId === 'string' && diagnostic.diagnosticId.trim().length > 0
      ? diagnostic.diagnosticId
      : null;
  const all = diagnosticId && Array.isArray(diagnostic.remediations) ? diagnostic.remediations : [];
  const autoSafe = all.filter((item) => item.kind === 'autoSafe');
  const guidedChoices = all.filter((item) => item.kind === 'guidedChoice');
  const primaryAutoSafe = autoSafe.find((item) => item.preferred) ?? autoSafe[0] ?? null;
  return {
    diagnosticId,
    autoSafe,
    guidedChoices,
    primaryAutoSafe,
    all,
    hasAny: Boolean(diagnosticId && all.length > 0),
  };
}

/**
 * Collects batch selections exclusively for diagnostics with an `autoSafe` remediation
 * and a valid `diagnosticId`. Never includes `guidedChoice` options.
 */
export function collectBatchAutoSafeSelections(
  diagnostics: readonly Pick<ConfigurationDiagnostic, 'diagnosticId' | 'remediations'>[],
): DiagnosticFixSelection[] {
  const selections: DiagnosticFixSelection[] = [];
  const seenDiagnostics = new Set<string>();
  for (const diagnostic of diagnostics) {
    const summary = summarizeDiagnosticRemediations(diagnostic);
    if (!summary.diagnosticId || !summary.primaryAutoSafe) continue;
    if (seenDiagnostics.has(summary.diagnosticId)) continue;
    seenDiagnostics.add(summary.diagnosticId);
    selections.push({
      diagnosticId: summary.diagnosticId,
      actionId: summary.primaryAutoSafe.actionId,
    });
  }
  return selections;
}

/**
 * Formats a concise human-readable preview of a candidate remediation's target value
 * for guided-choice menus without exposing raw JSON.
 */
export function formatRemediationCandidatePreview(
  remediation: DiagnosticRemediation,
  field: FieldDescriptor | null | undefined,
  t: ImpactTranslate,
): string | null {
  const primaryChange = remediation.changes[0];
  if (!primaryChange) return null;
  if (primaryChange.op === 'set-value') {
    const formatted = formatChangeImpactValue(JSON.stringify(primaryChange.value), field, t, {
      isFieldImpact: true,
      isReferenceField: false,
    });
    return formatted.text;
  }
  if (primaryChange.op === 'set-reference') {
    const formatted = formatChangeImpactValue(JSON.stringify(primaryChange.value), field, t, {
      isFieldImpact: true,
      isReferenceField: true,
    });
    return formatted.text;
  }
  if (primaryChange.op === 'create-instance' || primaryChange.op === 'rename-instance') {
    return primaryChange.shortName;
  }
  if (primaryChange.op === 'remove-instance') {
    return primaryChange.expectedShortName;
  }
  return null;
}

/**
 * Returns backend-provided `SaveDiffFile[]` if present on a preview payload, else `null`.
 */
export function extractPreviewDiffFiles(
  changePreview: ChangePreview & { files?: readonly SaveDiffFile[] },
): SaveDiffFile[] | null {
  if (!Array.isArray(changePreview.files) || changePreview.files.length === 0) return null;
  return changePreview.files.filter(
    (entry): entry is SaveDiffFile =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof entry.path === 'string' &&
      typeof entry.changed === 'boolean',
  );
}

export function buildRemediationImpactRows(
  session: RemediationPreviewSession,
  projection: ProjectProjection | null | undefined,
  t: ImpactTranslate,
  text: (value: Text) => string,
): RemediationImpactRow[] {
  const fieldsById = new Map<string, FieldDescriptor>();
  for (const field of projection?.fields ?? []) {
    fieldsById.set(field.fieldId, field);
  }
  const sourcesById = new Map<string, string>();
  for (const source of projection?.sources ?? []) {
    sourcesById.set(source.sourceId, source.path);
  }
  const changesById = new Map<string, ConfigurationChange>();
  for (const change of session.preview.changeSet.changes) {
    changesById.set(change.changeId, change);
  }

  // Index remediation metadata by changeId and by actionId from the diagnostics snapshot.
  const metaByChangeId = new Map<string, { rationale: string; diagnosticCode: string | null }>();
  const metaByActionId = new Map<string, { rationale: string; diagnosticCode: string | null }>();
  const allDiagnostics = [...session.diagnostics, ...(projection?.diagnostics ?? [])];
  for (const diagnostic of allDiagnostics) {
    for (const remediation of diagnostic.remediations ?? []) {
      const entry = {
        rationale: text(remediation.rationale),
        diagnosticCode: diagnostic.code || null,
      };
      if (!metaByActionId.has(remediation.actionId)) {
        metaByActionId.set(remediation.actionId, entry);
      }
      for (const change of remediation.changes) {
        if (!metaByChangeId.has(change.changeId)) {
          metaByChangeId.set(change.changeId, entry);
        }
      }
    }
  }

  return session.preview.changePreview.impacts.map((impact: ChangeImpact, index: number) => {
    const prepared = changesById.get(impact.changeId);
    let field = impact.fieldId ? fieldsById.get(impact.fieldId) : undefined;
    let paramDefinitionId: string | undefined = field?.definitionId;
    let fieldLabel: string | null = field ? fieldName(field) : null;
    let isFieldImpact = impact.fieldId !== null;
    let isReferenceField = field?.kind === 'reference';

    if (!field && prepared && (prepared.op === 'set-value' || prepared.op === 'set-reference')) {
      isFieldImpact = true;
      isReferenceField = prepared.op === 'set-reference';
      if (prepared.field.kind === 'new') {
        paramDefinitionId = prepared.field.definitionId;
        fieldLabel = fieldName({ definitionId: prepared.field.definitionId });
      } else {
        field = fieldsById.get(prepared.field.fieldId);
        if (field) {
          paramDefinitionId = field.definitionId;
          fieldLabel = fieldName(field);
          isReferenceField = field.kind === 'reference';
        }
      }
    }

    const formatOptions = { isFieldImpact, isReferenceField };
    const before = formatChangeImpactValue(impact.before, field, t, formatOptions);
    const after = formatChangeImpactValue(impact.after, field, t, formatOptions);
    const meta = metaByChangeId.get(impact.changeId) ?? metaByActionId.get(impact.changeId);
    const sourcePath = sourcesById.get(impact.sourceId) ?? impact.sourceId;

    return {
      key: `${impact.changeId}-${index}`,
      changeId: impact.changeId,
      path: impact.path,
      fieldLabel,
      paramDefinitionId,
      opKind: prepared?.op ?? 'change',
      incoming: impact.incoming,
      before,
      after,
      rationale: meta?.rationale ?? '',
      diagnosticCode: meta?.diagnosticCode ?? null,
      sourceId: impact.sourceId,
      sourcePath,
    };
  });
}

export function groupRemediationFileDiffs(
  impactRows: readonly RemediationImpactRow[],
  projection: ProjectProjection | null | undefined,
): RemediationFileDiffGroup[] {
  const sourceById = new Map(
    (projection?.sources ?? []).map((source) => [source.sourceId, source]),
  );
  const groups = new Map<string, RemediationFileDiffGroup>();
  for (const row of impactRows) {
    let group = groups.get(row.sourceId);
    if (!group) {
      const source = sourceById.get(row.sourceId);
      const filePath = source?.path ?? row.sourcePath;
      group = {
        sourceId: row.sourceId,
        filePath,
        displayFilePath: displayPath(filePath),
        readonly: Boolean(source?.readonly),
        roleHint: source?.roleHint ?? null,
        entries: [],
      };
      groups.set(row.sourceId, group);
    }
    group.entries.push(row);
  }
  return [...groups.values()];
}

export function buildSkippedFixRows(
  skipped: readonly SkippedFix[],
  diagnostics: readonly ConfigurationDiagnostic[],
  projection: ProjectProjection | null | undefined,
  text: (value: Text) => string,
): RemediationSkippedRow[] {
  const diagById = new Map<string, ConfigurationDiagnostic>();
  for (const diagnostic of [...diagnostics, ...(projection?.diagnostics ?? [])]) {
    if (diagnostic.diagnosticId && !diagById.has(diagnostic.diagnosticId)) {
      diagById.set(diagnostic.diagnosticId, diagnostic);
    }
  }
  const fieldsById = new Map((projection?.fields ?? []).map((field) => [field.fieldId, field]));

  return skipped.map((item, index) => {
    const diag = diagById.get(item.selection.diagnosticId);
    const field = diag?.fieldId ? fieldsById.get(diag.fieldId) : undefined;
    const targetPath = diag?.path ?? '';
    const diagnosticTarget = field
      ? `${targetPath} · ${fieldName(field)}`
      : targetPath || diag?.file || null;
    return {
      key: `${item.selection.diagnosticId}-${item.selection.actionId ?? 'auto'}-${item.reason}-${index}`,
      diagnosticId: item.selection.diagnosticId,
      actionId: item.selection.actionId,
      reason: item.reason,
      reasonLabelKey: SKIP_REASON_LABEL_KEYS[item.reason],
      diagnosticCode: diag?.code ?? null,
      diagnosticTarget,
      message: text(item.message),
    };
  });
}
