import type { FieldDescriptor } from '../ipc/types';

export type ProblemSeverity = 'error' | 'warning' | 'info';
export type ProblemScope =
  'source-safety' | 'schema' | 'definition' | 'target-generation' | 'integration';

export type ProblemGuidance = {
  impactKey: string;
  hint: string | null;
  defaultFixValue: { kind: NonNullable<FieldDescriptor['kind']>; lexeme: string } | null;
};

/**
 * Derives clear impact scope, actionable correction hint, and deterministic safe fix
 * (e.g. staging a schema-defined default value) without altering original standard diagnostics.
 */
export function deriveProblemGuidance(input: {
  severity: ProblemSeverity;
  scope?: ProblemScope;
  remedy?: string;
  field?: FieldDescriptor;
  t: (key: string, params?: Record<string, unknown>) => string;
}): ProblemGuidance {
  const { severity, scope, remedy, field, t } = input;

  let impactKey = 'editor.problems.impactInfo';
  if (severity === 'warning') {
    impactKey = 'editor.problems.impactWarning';
  } else if (severity === 'error') {
    if (scope === 'target-generation' || scope === 'integration') {
      impactKey = 'editor.problems.impactGeneration';
    } else if (scope === 'source-safety' || scope === 'schema') {
      impactKey = 'editor.problems.impactParsing';
    } else {
      impactKey = 'editor.problems.impactValidation';
    }
  }

  let hint: string | null = remedy?.trim() ? remedy.trim() : null;
  if (!hint && field) {
    if (field.minimum !== null || field.maximum !== null) {
      hint = t('editor.problems.hintRange', {
        minimum: field.minimum ?? '−∞',
        maximum: field.maximum ?? '+∞',
      });
    } else if (field.enumeration.length > 0) {
      hint = t('editor.problems.hintEnum', {
        choices: field.enumeration.slice(0, 4).join(' / '),
      });
    } else if (field.defaultValue) {
      hint = t('editor.problems.hintDefault', { value: field.defaultValue.lexeme });
    }
  }

  // Only offer a one-click stage fix when the field is writable, has an authoritative
  // definition default value, and currently differs from or lacks that default.
  let defaultFixValue: ProblemGuidance['defaultFixValue'] = null;
  if (field && field.writable && field.kind && field.kind !== 'reference' && field.defaultValue) {
    const currentLexeme = field.current.state === 'explicit' ? field.current.value.lexeme : null;
    if (currentLexeme !== field.defaultValue.lexeme) {
      defaultFixValue = { kind: field.kind, lexeme: field.defaultValue.lexeme };
    }
  }

  return { impactKey, hint, defaultFixValue };
}
