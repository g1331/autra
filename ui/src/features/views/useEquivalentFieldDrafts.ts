import { useMemo, useState } from 'react';
import type { ConfigurationChange, FieldDescriptor } from '../../ipc/types';
import type { Workbench } from '../../app/useWorkbench';
import {
  areIntegerLexemesNumericallyEquivalent,
  areLexemesEquivalent,
  parseIntegerLexeme,
} from '../editing/valueEquivalence';
import { formatHexIdentifier, formatIdentifier } from './bitLayout';
import type { IdentifierRadix } from './bitLayout';
import { effectiveFieldLexeme, findStagedChange, stageFieldLexeme } from './model';

export type IdentifierPersistRadix = 'preserve' | 'dec';

type EquivalentDraftEntry = {
  effective: string;
  typed: string;
};

/**
 * Preserves in-progress display text for controlled view inputs when the typed text is
 * semantically equivalent to the committed value (e.g. typing `1.` on the way to `1.5`,
 * or typing decimal/hex CAN IDs and DIDs before blur), so no dirty change is staged and
 * the input never jumps mid-typing.
 */
export function useEquivalentFieldDrafts() {
  const [drafts, setDrafts] = useState<Record<string, EquivalentDraftEntry>>({});

  return useMemo(() => {
    const clear = (fieldId: string) => {
      setDrafts((prev) => {
        if (!(fieldId in prev)) return prev;
        const next = { ...prev };
        delete next[fieldId];
        return next;
      });
    };

    const displayValue = (
      field: FieldDescriptor,
      changes: readonly ConfigurationChange[],
    ): string => {
      const staged = findStagedChange(changes, field.fieldId);
      if (staged) return effectiveFieldLexeme(field, changes);
      const committed = field.current.state === 'explicit' ? field.current.value.lexeme : null;
      const entry = drafts[field.fieldId];
      if (entry && committed !== null && entry.effective === committed) {
        return entry.typed;
      }
      return effectiveFieldLexeme(field, changes);
    };

    const displayIdentifierValue = (
      field: FieldDescriptor,
      changes: readonly ConfigurationChange[],
      radix: IdentifierRadix = 'hex',
      minHexDigits = 3,
    ): string => {
      const effective = effectiveFieldLexeme(field, changes);
      const entry = drafts[field.fieldId];
      if (entry && entry.effective === effective) {
        return entry.typed;
      }
      if (!effective.trim()) return effective;
      return formatIdentifier(effective, radix, minHexDigits);
    };

    const stage = (
      controller: Pick<Workbench, 'busy' | 'stageChange' | 'discardChanges'>,
      field: FieldDescriptor,
      nextLexeme: string,
    ) => {
      if (controller.busy || !field.writable || !field.kind) return;
      if (
        field.current.state === 'explicit' &&
        areLexemesEquivalent(field.kind, field.current.value.lexeme, nextLexeme)
      ) {
        const committed = field.current.value.lexeme;
        if (nextLexeme === committed) {
          clear(field.fieldId);
        } else {
          setDrafts((prev) => ({
            ...prev,
            [field.fieldId]: { effective: committed, typed: nextLexeme },
          }));
        }
        controller.discardChanges(field.fieldId);
        return;
      }
      clear(field.fieldId);
      stageFieldLexeme(controller, field, nextLexeme);
    };

    const stageIdentifier = (
      controller: Pick<Workbench, 'busy' | 'stageChange' | 'discardChanges'>,
      field: FieldDescriptor,
      nextRaw: string,
      minHexDigits = 3,
      persistRadix: IdentifierPersistRadix = 'preserve',
    ) => {
      if (controller.busy || !field.writable || !field.kind) return;
      const committed = field.current.state === 'explicit' ? field.current.value.lexeme : null;
      const committedSatisfiesPolicy =
        committed !== null && (persistRadix === 'preserve' || /^\d+$/.test(committed.trim()));
      if (
        committed !== null &&
        committedSatisfiesPolicy &&
        areIntegerLexemesNumericallyEquivalent(committed, nextRaw)
      ) {
        setDrafts((prev) => ({
          ...prev,
          [field.fieldId]: { effective: committed, typed: nextRaw },
        }));
        controller.discardChanges(field.fieldId);
        return;
      }

      const parsed = parseIntegerLexeme(nextRaw);
      let stagedLexeme = nextRaw;
      if (parsed !== null && parsed >= 0n) {
        if (persistRadix === 'dec') {
          stagedLexeme = parsed.toString(10);
        } else if (committed !== null && /^0x/i.test(committed.trim())) {
          stagedLexeme = formatHexIdentifier(parsed.toString(10), minHexDigits);
        } else {
          stagedLexeme = parsed.toString(10);
        }
      }
      setDrafts((prev) => ({
        ...prev,
        [field.fieldId]: { effective: stagedLexeme, typed: nextRaw },
      }));
      stageFieldLexeme(controller, field, stagedLexeme);
    };

    const has = (fieldId: string): boolean => fieldId in drafts;

    return { displayValue, displayIdentifierValue, stage, stageIdentifier, clear, has };
  }, [drafts]);
}
