import { diffWordsWithSpace, structuredPatch } from 'diff';

export type InlineToken = {
  text: string;
  changed: boolean;
};

export type DiffRow = {
  kind: 'ctx' | 'del' | 'add';
  oldLine: number | null;
  newLine: number | null;
  text: string;
  tokens?: InlineToken[];
};

export type SplitSide = {
  line: number | null;
  kind: 'ctx' | 'del' | 'add' | 'empty';
  text: string;
  tokens?: InlineToken[];
};

export type SplitDiffRow = {
  left: SplitSide;
  right: SplitSide;
};

export type DiffHunk = {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  rows: DiffRow[];
  splitRows: SplitDiffRow[];
};

export type DiffDegradedReason = 'size-limit' | 'timeout';

export type ComputeDiffOptions = {
  /** Combined before+after char budget before gracefully degrading to full-source viewer. */
  maxChars?: number;
  /** Time budget in ms for Myers structuredPatch to prevent blocking the UI thread. */
  timeoutMs?: number;
  /** Maximum Myers edit distance before aborting. */
  maxEditLength?: number;
};

export type FileDiffResult = {
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  totalOldLines: number;
  totalNewLines: number;
  degraded?: DiffDegradedReason;
};

export type SemanticChange = {
  key: string;
  target: string;
  field: string;
  before: string | null;
  after: string | null;
  kind: 'changed' | 'added' | 'removed';
};

export const DEFAULT_DIFF_MAX_CHARS = 1_500_000;
export const DEFAULT_DIFF_TIMEOUT_MS = 250;
export const DEFAULT_DIFF_MAX_EDIT_LENGTH = 8_000;
const INLINE_DIFF_MAX_LINE_CHARS = 2_000;

function normalizeText(text: string | null): string {
  if (text === null || text === '') return '';
  return text.replace(/\r\n?/g, '\n');
}

export function splitNormalizedLines(text: string | null): string[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const lines = normalized.split('\n');
  // Avoid creating a phantom empty trailing line when file ends with '\n'.
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function splitLines(text: string | null): string[] {
  const normalized = normalizeText(text);
  return normalized ? normalized.split('\n') : [];
}

/**
 * Computes word-level inline diff tokens for a paired removed/added line using jsdiff.
 */
export function computeInlineTokens(
  oldText: string,
  newText: string,
): { left: InlineToken[]; right: InlineToken[] } {
  if (oldText.length + newText.length > INLINE_DIFF_MAX_LINE_CHARS) {
    return {
      left: [{ text: oldText, changed: false }],
      right: [{ text: newText, changed: false }],
    };
  }
  const singleIdentifier = /^[^\s<>="':/]+$/;
  if (singleIdentifier.test(oldText) && singleIdentifier.test(newText)) {
    return {
      left: [{ text: oldText, changed: true }],
      right: [{ text: newText, changed: true }],
    };
  }
  const changes = diffWordsWithSpace(oldText, newText, { timeout: 25, maxEditLength: 400 });
  if (!changes) {
    return {
      left: [{ text: oldText, changed: false }],
      right: [{ text: newText, changed: false }],
    };
  }
  const left: InlineToken[] = [];
  const right: InlineToken[] = [];
  for (const part of changes) {
    if (part.removed) {
      left.push({ text: part.value, changed: true });
    } else if (part.added) {
      right.push({ text: part.value, changed: true });
    } else {
      left.push({ text: part.value, changed: false });
      right.push({ text: part.value, changed: false });
    }
  }
  return { left, right };
}

function attachInlineDiffs(rows: DiffRow[]): DiffRow[] {
  const result = rows.map((row) => ({ ...row }));
  let i = 0;
  while (i < result.length) {
    if (result[i].kind !== 'del') {
      i++;
      continue;
    }
    const delStart = i;
    while (i < result.length && result[i].kind === 'del') i++;
    const addStart = i;
    while (i < result.length && result[i].kind === 'add') i++;
    const pairCount = Math.min(addStart - delStart, i - addStart);
    for (let k = 0; k < pairCount; k++) {
      const delRow = result[delStart + k];
      const addRow = result[addStart + k];
      const inline = computeInlineTokens(delRow.text, addRow.text);
      delRow.tokens = inline.left;
      addRow.tokens = inline.right;
    }
  }
  return result;
}

function buildSplitRows(rows: DiffRow[]): SplitDiffRow[] {
  const split: SplitDiffRow[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row.kind === 'ctx') {
      split.push({
        left: { line: row.oldLine, kind: 'ctx', text: row.text },
        right: { line: row.newLine, kind: 'ctx', text: row.text },
      });
      i++;
      continue;
    }
    const dels: DiffRow[] = [];
    const adds: DiffRow[] = [];
    while (i < rows.length && rows[i].kind === 'del') dels.push(rows[i++]);
    while (i < rows.length && rows[i].kind === 'add') adds.push(rows[i++]);
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      const del = dels[k];
      const add = adds[k];
      split.push({
        left: del
          ? { line: del.oldLine, kind: 'del', text: del.text, tokens: del.tokens }
          : { line: null, kind: 'empty', text: '' },
        right: add
          ? { line: add.newLine, kind: 'add', text: add.text, tokens: add.tokens }
          : { line: null, kind: 'empty', text: '' },
      });
    }
  }
  return split;
}

/**
 * Computes Git-style unified and split diff hunks using jsdiff's Myers O(ND) structuredPatch,
 * guarded by size and time budgets so giant files never block the main UI thread.
 */
export function computeFileDiff(
  before: string | null,
  after: string | null,
  contextLines = 3,
  options?: ComputeDiffOptions,
): FileDiffResult {
  const oldStr = normalizeText(before);
  const newStr = normalizeText(after);
  const totalOldLines = splitNormalizedLines(oldStr).length;
  const totalNewLines = splitNormalizedLines(newStr).length;

  if (oldStr === newStr) {
    return { additions: 0, deletions: 0, hunks: [], totalOldLines, totalNewLines };
  }

  const maxChars = options?.maxChars ?? DEFAULT_DIFF_MAX_CHARS;
  if (oldStr.length + newStr.length > maxChars) {
    return {
      additions: 0,
      deletions: 0,
      hunks: [],
      totalOldLines,
      totalNewLines,
      degraded: 'size-limit',
    };
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_DIFF_TIMEOUT_MS;
  const maxEditLength = options?.maxEditLength ?? DEFAULT_DIFF_MAX_EDIT_LENGTH;

  const patch = structuredPatch('before', 'after', oldStr, newStr, '', '', {
    context: contextLines,
    timeout: timeoutMs,
    maxEditLength,
  });

  if (!patch) {
    return {
      additions: 0,
      deletions: 0,
      hunks: [],
      totalOldLines,
      totalNewLines,
      degraded: 'timeout',
    };
  }

  let additions = 0;
  let deletions = 0;

  const hunks: DiffHunk[] = patch.hunks.map((hunk) => {
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    const rawRows: DiffRow[] = [];

    for (const line of hunk.lines) {
      if (line.startsWith('\\')) continue; // Skip "\ No newline at end of file" marker
      const prefix = line[0];
      const text = line.slice(1);
      if (prefix === '+') {
        additions++;
        rawRows.push({ kind: 'add', oldLine: null, newLine: newLine++, text });
      } else if (prefix === '-') {
        deletions++;
        rawRows.push({ kind: 'del', oldLine: oldLine++, newLine: null, text });
      } else {
        rawRows.push({ kind: 'ctx', oldLine: oldLine++, newLine: newLine++, text });
      }
    }

    const rows = attachInlineDiffs(rawRows);
    return {
      header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      oldStart: hunk.oldStart,
      oldLines: hunk.oldLines,
      newStart: hunk.newStart,
      newLines: hunk.newLines,
      rows,
      splitRows: buildSplitRows(rows),
    };
  });

  return { additions, deletions, hunks, totalOldLines, totalNewLines };
}

function extractXmlTagValue(line: string, tag: string): string | null {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]+)</${tag}>`).exec(line);
  return match ? match[1].trim() : null;
}

function nearestContextLabel(
  lines: string[],
  zeroBasedLine: number,
): { target: string; field: string } {
  let field = '';
  let target = '';
  const start = Math.min(lines.length - 1, Math.max(0, zeroBasedLine));
  for (let i = start; i >= Math.max(0, start - 32); i--) {
    const line = lines[i];
    if (!field) {
      const defRef = extractXmlTagValue(line, 'DEFINITION-REF');
      if (defRef) field = defRef.split('/').at(-1) ?? defRef;
    }
    if (!target) {
      const shortName = extractXmlTagValue(line, 'SHORT-NAME');
      if (shortName) target = shortName;
    }
    if (field && target) break;
  }
  return { target, field };
}

/**
 * Extracts business-semantic ARXML parameter/object changes from structured diff hunks.
 */
export function extractSemanticChanges(
  before: string | null,
  after: string | null,
  diff: FileDiffResult,
): SemanticChange[] {
  if (diff.degraded || diff.hunks.length === 0) return [];
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
  const entries: SemanticChange[] = [];
  const valueTags = [
    'VALUE',
    'VALUE-REF',
    'SHORT-NAME',
    'IDENTIFIER',
    'PERIOD',
    'START-POSITION',
    'BIT-LENGTH',
    'LENGTH',
  ];

  const extractTag = (line: string): { tag: string; value: string } | null => {
    for (const tag of valueTags) {
      const value = extractXmlTagValue(line, tag);
      if (value !== null) return { tag, value };
    }
    return null;
  };

  let idx = 0;
  for (const hunk of diff.hunks) {
    let i = 0;
    while (i < hunk.rows.length) {
      const row = hunk.rows[i];
      if (row.kind === 'ctx') {
        i++;
        continue;
      }
      const dels: DiffRow[] = [];
      const adds: DiffRow[] = [];
      while (i < hunk.rows.length && hunk.rows[i].kind === 'del') dels.push(hunk.rows[i++]);
      while (i < hunk.rows.length && hunk.rows[i].kind === 'add') adds.push(hunk.rows[i++]);

      const pairCount = Math.min(dels.length, adds.length);
      for (let k = 0; k < pairCount; k++) {
        const oldTag = extractTag(dels[k].text);
        const newTag = extractTag(adds[k].text);
        if (oldTag && newTag && oldTag.tag === newTag.tag) {
          const ctx = nearestContextLabel(newLines, (adds[k].newLine ?? 1) - 1);
          entries.push({
            key: `chg-${idx++}`,
            target: ctx.target || 'ARXML',
            field: ctx.field || newTag.tag,
            before: oldTag.value,
            after: newTag.value,
            kind: 'changed',
          });
        }
      }
      for (let k = pairCount; k < dels.length; k++) {
        const oldTag = extractTag(dels[k].text);
        if (oldTag) {
          const ctx = nearestContextLabel(oldLines, (dels[k].oldLine ?? 1) - 1);
          entries.push({
            key: `del-${idx++}`,
            target: ctx.target || 'ARXML',
            field: ctx.field || oldTag.tag,
            before: oldTag.value,
            after: null,
            kind: 'removed',
          });
        }
      }
      for (let k = pairCount; k < adds.length; k++) {
        const newTag = extractTag(adds[k].text);
        if (newTag) {
          const ctx = nearestContextLabel(newLines, (adds[k].newLine ?? 1) - 1);
          entries.push({
            key: `add-${idx++}`,
            target: ctx.target || 'ARXML',
            field: ctx.field || newTag.tag,
            before: null,
            after: newTag.value,
            kind: 'added',
          });
        }
      }
    }
  }
  return entries;
}
