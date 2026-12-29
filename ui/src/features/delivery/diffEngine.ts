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

function tokenizeLinesKeepNewline(text: string): string[] {
  if (!text) return [];
  const parts = text.split('\n');
  const tokens: string[] = [];
  const lastIndex = parts.length - 1;
  for (let i = 0; i < lastIndex; i++) {
    tokens.push(`${parts[i]}\n`);
  }
  if (parts[lastIndex] !== '') {
    tokens.push(parts[lastIndex]);
  }
  return tokens;
}

type LineSpan = {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
};

const DIRECT_PATCH_LINE_LIMIT = 12_000;

function trimSpan(
  oldTokens: readonly string[],
  newTokens: readonly string[],
  oldStart: number,
  oldEnd: number,
  newStart: number,
  newEnd: number,
): LineSpan {
  let oStart = oldStart;
  let oEnd = oldEnd;
  let nStart = newStart;
  let nEnd = newEnd;
  while (oStart < oEnd && nStart < nEnd && oldTokens[oStart] === newTokens[nStart]) {
    oStart++;
    nStart++;
  }
  while (oStart < oEnd && nStart < nEnd && oldTokens[oEnd - 1] === newTokens[nEnd - 1]) {
    oEnd--;
    nEnd--;
  }
  return { oldStart: oStart, oldEnd: oEnd, newStart: nStart, newEnd: nEnd };
}

function spanCharLength(
  oldTokens: readonly string[],
  newTokens: readonly string[],
  span: LineSpan,
): number {
  let total = 0;
  for (let i = span.oldStart; i < span.oldEnd; i++) total += oldTokens[i].length;
  for (let i = span.newStart; i < span.newEnd; i++) total += newTokens[i].length;
  return total;
}

/**
 * Finds the Patience-style Longest Increasing Subsequence of lines that occur
 * uniquely in both slices, enabling O(N) anchor-based decomposition of huge files.
 */
function findUniqueAnchorPairs(
  oldTokens: readonly string[],
  newTokens: readonly string[],
  span: LineSpan,
): Array<[number, number]> {
  const oldUnique = new Map<string, number>();
  for (let i = span.oldStart; i < span.oldEnd; i++) {
    const line = oldTokens[i];
    oldUnique.set(line, oldUnique.has(line) ? -1 : i);
  }
  const newUnique = new Map<string, number>();
  for (let j = span.newStart; j < span.newEnd; j++) {
    const line = newTokens[j];
    if (!oldUnique.has(line) || oldUnique.get(line) === -1) continue;
    newUnique.set(line, newUnique.has(line) ? -1 : j);
  }

  const pairs: Array<[number, number]> = [];
  for (let i = span.oldStart; i < span.oldEnd; i++) {
    const line = oldTokens[i];
    if (oldUnique.get(line) !== i) continue;
    const j = newUnique.get(line);
    if (j !== undefined && j >= 0) {
      pairs.push([i, j]);
    }
  }
  if (pairs.length === 0) return [];

  // Patience sort for LIS on pair[1] (newIdx).
  const tails: number[] = [];
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let idx = 0; idx < pairs.length; idx++) {
    const target = pairs[idx][1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (pairs[tails[mid]][1] < target) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[idx] = tails[lo - 1];
    tails[lo] = idx;
  }

  const anchors: Array<[number, number]> = new Array(tails.length);
  let cur = tails[tails.length - 1];
  for (let k = tails.length - 1; k >= 0; k--) {
    anchors[k] = pairs[cur];
    cur = prev[cur];
  }
  return anchors;
}

/**
 * Fallback splitter for equal-length spans without unique lines (e.g. repetitive XML
 * blocks): splits whenever a long run of identical aligned lines exceeds 2 * context.
 */
function splitEqualLengthRuns(
  oldTokens: readonly string[],
  newTokens: readonly string[],
  span: LineSpan,
  contextLines: number,
): LineSpan[] {
  const len = span.oldEnd - span.oldStart;
  if (len !== span.newEnd - span.newStart) return [span];
  const minRun = Math.max(4, contextLines * 2 + 1);
  const result: LineSpan[] = [];
  let segStart = 0;
  let k = 0;
  while (k < len) {
    if (oldTokens[span.oldStart + k] === newTokens[span.newStart + k]) {
      const runStart = k;
      while (k < len && oldTokens[span.oldStart + k] === newTokens[span.newStart + k]) k++;
      if (k - runStart >= minRun) {
        if (runStart > segStart) {
          const trimmed = trimSpan(
            oldTokens,
            newTokens,
            span.oldStart + segStart,
            span.oldStart + runStart,
            span.newStart + segStart,
            span.newStart + runStart,
          );
          if (trimmed.oldStart < trimmed.oldEnd || trimmed.newStart < trimmed.newEnd) {
            result.push(trimmed);
          }
        }
        segStart = k;
      }
    } else {
      k++;
    }
  }
  if (segStart < len) {
    const trimmed = trimSpan(
      oldTokens,
      newTokens,
      span.oldStart + segStart,
      span.oldEnd,
      span.newStart + segStart,
      span.newEnd,
    );
    if (trimmed.oldStart < trimmed.oldEnd || trimmed.newStart < trimmed.newEnd) {
      result.push(trimmed);
    }
  }
  return result;
}

function decomposeChangedSpans(
  oldTokens: readonly string[],
  newTokens: readonly string[],
  outer: LineSpan,
  contextLines: number,
  maxChars: number,
): LineSpan[] {
  const outerChars = spanCharLength(oldTokens, newTokens, outer);
  const outerLines = outer.oldEnd - outer.oldStart + (outer.newEnd - outer.newStart);
  if (outerChars <= maxChars && outerLines <= DIRECT_PATCH_LINE_LIMIT) {
    return [outer];
  }

  const anchors = findUniqueAnchorPairs(oldTokens, newTokens, outer);
  const rawGaps: LineSpan[] = [];
  let oCursor = outer.oldStart;
  let nCursor = outer.newStart;
  for (const [aOld, aNew] of anchors) {
    const gap = trimSpan(oldTokens, newTokens, oCursor, aOld, nCursor, aNew);
    if (gap.oldStart < gap.oldEnd || gap.newStart < gap.newEnd) {
      rawGaps.push(gap);
    }
    oCursor = aOld + 1;
    nCursor = aNew + 1;
  }
  const tailGap = trimSpan(oldTokens, newTokens, oCursor, outer.oldEnd, nCursor, outer.newEnd);
  if (tailGap.oldStart < tailGap.oldEnd || tailGap.newStart < tailGap.newEnd) {
    rawGaps.push(tailGap);
  }

  const splitGaps: LineSpan[] = [];
  for (const gap of rawGaps) {
    const chars = spanCharLength(oldTokens, newTokens, gap);
    const lines = gap.oldEnd - gap.oldStart + (gap.newEnd - gap.newStart);
    if (chars > maxChars || lines > DIRECT_PATCH_LINE_LIMIT) {
      splitGaps.push(...splitEqualLengthRuns(oldTokens, newTokens, gap, contextLines));
    } else {
      splitGaps.push(gap);
    }
  }

  if (splitGaps.length <= 1) return splitGaps;

  // Coalesce adjacent changed spans whose unchanged gap is small enough that their
  // context windows overlap, matching standard unified diff hunk grouping.
  const maxContextGap = contextLines * 2;
  const merged: LineSpan[] = [splitGaps[0]];
  for (let i = 1; i < splitGaps.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = splitGaps[i];
    const oldGap = curr.oldStart - prev.oldEnd;
    const newGap = curr.newStart - prev.newEnd;
    if (oldGap <= maxContextGap && newGap <= maxContextGap) {
      prev.oldEnd = curr.oldEnd;
      prev.newEnd = curr.newEnd;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/**
 * Computes Git-style unified and split diff hunks using jsdiff's Myers O(ND) structuredPatch,
 * stripping unchanged prefix/suffix and Patience-anchored unchanged regions first so large
 * ARXML files with localized or multi-module edits compute exact diffs within milliseconds
 * while still honoring size and time budgets for genuinely massive rewrites.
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
  const timeoutMs = options?.timeoutMs ?? DEFAULT_DIFF_TIMEOUT_MS;
  const maxEditLength = options?.maxEditLength ?? DEFAULT_DIFF_MAX_EDIT_LENGTH;

  const oldTokens = tokenizeLinesKeepNewline(oldStr);
  const newTokens = tokenizeLinesKeepNewline(newStr);
  const outer = trimSpan(oldTokens, newTokens, 0, oldTokens.length, 0, newTokens.length);
  const spans = decomposeChangedSpans(oldTokens, newTokens, outer, contextLines, maxChars);

  const windows: LineSpan[] = spans.map((span) => ({
    oldStart: Math.max(0, span.oldStart - contextLines),
    oldEnd: Math.min(oldTokens.length, span.oldEnd + contextLines),
    newStart: Math.max(0, span.newStart - contextLines),
    newEnd: Math.min(newTokens.length, span.newEnd + contextLines),
  }));

  // Coalesce expanded windows if context expansion caused neighbors to touch or overlap.
  const coalescedWindows: LineSpan[] = [];
  for (const win of windows) {
    const prev = coalescedWindows[coalescedWindows.length - 1];
    if (prev && win.oldStart <= prev.oldEnd && win.newStart <= prev.newEnd) {
      prev.oldEnd = Math.max(prev.oldEnd, win.oldEnd);
      prev.newEnd = Math.max(prev.newEnd, win.newEnd);
    } else {
      coalescedWindows.push({ ...win });
    }
  }

  let effectiveChangedChars = 0;
  for (const win of coalescedWindows) {
    effectiveChangedChars += spanCharLength(oldTokens, newTokens, win);
  }
  if (effectiveChangedChars > maxChars) {
    return {
      additions: 0,
      deletions: 0,
      hunks: [],
      totalOldLines,
      totalNewLines,
      degraded: 'size-limit',
    };
  }

  let additions = 0;
  let deletions = 0;
  const hunks: DiffHunk[] = [];
  const deadline = Date.now() + timeoutMs;

  for (const win of coalescedWindows) {
    const remainingMs = Math.max(1, deadline - Date.now());
    if (Date.now() > deadline) {
      return {
        additions: 0,
        deletions: 0,
        hunks: [],
        totalOldLines,
        totalNewLines,
        degraded: 'timeout',
      };
    }

    const winOldStr = oldTokens.slice(win.oldStart, win.oldEnd).join('');
    const winNewStr = newTokens.slice(win.newStart, win.newEnd).join('');
    const patch = structuredPatch('before', 'after', winOldStr, winNewStr, '', '', {
      context: contextLines,
      timeout: remainingMs,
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

    for (const hunk of patch.hunks) {
      const shiftedOldStart = hunk.oldStart + win.oldStart;
      const shiftedNewStart = hunk.newStart + win.newStart;
      let oldLine = shiftedOldStart;
      let newLine = shiftedNewStart;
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
      hunks.push({
        header: `@@ -${shiftedOldStart},${hunk.oldLines} +${shiftedNewStart},${hunk.newLines} @@`,
        oldStart: shiftedOldStart,
        oldLines: hunk.oldLines,
        newStart: shiftedNewStart,
        newLines: hunk.newLines,
        rows,
        splitRows: buildSplitRows(rows),
      });
    }
  }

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
