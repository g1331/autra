import type { FieldDescriptor } from '../../ipc/types';

export type ImpactTranslate = (key: string, params?: Record<string, string | number>) => string;

export type FormattedImpactValue = {
  text: string;
  muted: boolean;
  title?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatAbsentValue(
  field: FieldDescriptor | null | undefined,
  t: ImpactTranslate,
): FormattedImpactValue {
  const fallback = field?.defaultValue?.lexeme;
  if (fallback !== undefined && fallback !== '') {
    return {
      text: t('workflow.batch.unsetWithDefault', { value: fallback }),
      muted: true,
    };
  }
  return {
    text: t('workflow.batch.unset'),
    muted: true,
  };
}

function summarizeUnknownObject(value: Record<string, unknown>, t: ImpactTranslate): string {
  const parts: string[] = [];
  for (const [key, entry] of Object.entries(value)) {
    if (entry === null || entry === undefined) continue;
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      parts.push(`${key}: ${String(entry)}`);
    } else if (isRecord(entry)) {
      if (typeof entry.lexeme === 'string') {
        parts.push(entry.lexeme);
      } else if (typeof entry.rawPath === 'string') {
        parts.push(entry.rawPath);
      } else {
        const nested = summarizeUnknownObject(entry, t);
        if (nested) parts.push(nested);
      }
    }
  }
  return parts.length ? parts.join(' · ') : t('workflow.batch.unset');
}

function formatXmlFragment(raw: string): FormattedImpactValue | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('<') || !trimmed.endsWith('>')) return null;
  const rootMatch = /^<([A-Za-z0-9_:-]+)/.exec(trimmed);
  if (!rootMatch) return null;
  const tagName = rootMatch[1].split(':').at(-1) ?? rootMatch[1];
  const shortNameMatch =
    /<(?:[A-Za-z0-9_-]+:)?SHORT-NAME>([^<]+)<\/(?:[A-Za-z0-9_-]+:)?SHORT-NAME>/.exec(trimmed);
  const shortName = shortNameMatch?.[1]?.trim();
  return {
    text: shortName ? `${shortName} (${tagName})` : tagName,
    muted: false,
    title: trimmed,
  };
}

export type FormatImpactOptions = {
  /** True when the impact targets a field (`impact.fieldId !== null` or resolved from preparedChangeSet). */
  isFieldImpact?: boolean;
  /** Explicitly specifies whether the target field is a reference field when `field` descriptor is absent. */
  isReferenceField?: boolean;
};

/**
 * Formats a `ChangeImpact.before` / `ChangeImpact.after` payload into concise human-readable text.
 * Never exposes serialized `ValueState` / `ReferenceState` JSON objects in the preview table.
 */
export function formatChangeImpactValue(
  raw: string,
  field: FieldDescriptor | null | undefined,
  t: ImpactTranslate,
  options?: FormatImpactOptions,
): FormattedImpactValue {
  if (raw === '') {
    return { text: '—', muted: true };
  }

  const trimmed = raw.trim();
  const expectsSerializedNullReference =
    field?.kind === 'reference' ||
    (field == null &&
      (options?.isReferenceField !== undefined
        ? options.isReferenceField
        : Boolean(options?.isFieldImpact)));
  if (trimmed === 'null' && expectsSerializedNullReference) {
    return formatAbsentValue(field, t);
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed === null) {
        return formatAbsentValue(field, t);
      }
      if (isRecord(parsed)) {
        if (parsed.state === 'absent') {
          return formatAbsentValue(field, t);
        }
        if (parsed.state === 'explicit') {
          // ValueState: { state: 'explicit', value: { kind, lexeme } }
          if (isRecord(parsed.value) && typeof parsed.value.lexeme === 'string') {
            const lexeme = parsed.value.lexeme;
            if (lexeme === '') {
              return { text: t('workflow.batch.emptyValue'), muted: true };
            }
            return { text: lexeme, muted: false };
          }
          // ReferenceState: { state: 'explicit', rawPath, dest, target }
          if (typeof parsed.rawPath === 'string') {
            const path = parsed.rawPath.trim();
            const dest = typeof parsed.dest === 'string' ? parsed.dest.trim() : '';
            if (!path) {
              const emptyLabel = t('workflow.batch.emptyValue');
              const display = dest ? `${emptyLabel} (${dest})` : emptyLabel;
              return { text: display, muted: true, title: display };
            }
            const display = dest ? `${path} (${dest})` : path;
            return { text: display, muted: false, title: display };
          }
        }
        return { text: summarizeUnknownObject(parsed, t), muted: false };
      }
      if (Array.isArray(parsed)) {
        if (parsed.length === 0) return { text: '—', muted: true };
        return {
          text: parsed
            .map((item) => (isRecord(item) ? summarizeUnknownObject(item, t) : String(item)))
            .join(', '),
          muted: false,
        };
      }
    } catch {
      // Not valid JSON: fall through to XML or plain-text formatting.
    }
  }

  const xml = formatXmlFragment(raw);
  if (xml) return xml;

  return { text: raw, muted: false };
}
