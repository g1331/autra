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

export type RemediationPreviewSession = {
  preview: FixBatchPreview;
  selections: DiagnosticFixSelection[];
  diagnostics: ConfigurationDiagnostic[];
  mode: RemediationPreviewMode;
};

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
