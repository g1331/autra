import { useState } from 'react';
import type { ConfigurationChange, FieldDescriptor } from '../../ipc/types';
import type { Workbench } from '../../app/useWorkbench';
import { areLexemesEquivalent } from '../editing/valueEquivalence';
import { effectiveFieldLexeme, findStagedChange, stageFieldLexeme } from './model';

type EquivalentDraftEntry = {
  committed: string;
  typed: string;
};

/**
 * Preserves in-progress display text for controlled view inputs when the typed text is
 * semantically equivalent to the committed value (e.g. typing `1.` on the way to `1.5`,
 * or `0x100` on the way to `0x1000`), so no dirty change is staged without snapping back.
 */
export function useEquivalentFieldDrafts() {
  const [drafts, setDrafts] = useState<Record<string, EquivalentDraftEntry>>({});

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
    if (entry && committed !== null && entry.committed === committed) {
      return entry.typed;
    }
    return effectiveFieldLexeme(field, changes);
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
          [field.fieldId]: { committed, typed: nextLexeme },
        }));
      }
      controller.discardChanges(field.fieldId);
      return;
    }
    clear(field.fieldId);
    stageFieldLexeme(controller, field, nextLexeme);
  };

  const has = (fieldId: string): boolean => fieldId in drafts;

  return { displayValue, stage, clear, has };
}
