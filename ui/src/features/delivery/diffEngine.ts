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
  return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;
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
  maxTimeoutMs = 25,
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
  const timeout = Math.max(1, Math.min(25, Math.floor(maxTimeoutMs)));
  const changes = diffWordsWithSpace(oldText, newText, { timeout, maxEditLength: 400 });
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

function attachInlineDiffs(rows: DiffRow[], deadline: number): DiffRow[] {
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
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        return result;
      }
      const delRow = result[delStart + k];
      const addRow = result[addStart + k];
      const inline = computeInlineTokens(delRow.text, addRow.text, remaining);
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

type TokenizedLines = {
  lines: string[];
  trailingNewline: boolean;
};

function tokenizeLines(text: string): TokenizedLines {
  if (!text) return { lines: [], trailingNewline: false };
  const trailingNewline = text.charCodeAt(text.length - 1) === 10;
  const lines = text.split('\n');
  if (trailingNewline) {
    lines.pop();
  }
  return { lines, trailingNewline };
}

function lineMatches(
  oldDoc: TokenizedLines,
  newDoc: TokenizedLines,
  oldIndex: number,
  newIndex: number,
): boolean {
  if (oldDoc.lines[oldIndex] !== newDoc.lines[newIndex]) return false;
  const oldHasNl = oldIndex + 1 < oldDoc.lines.length || oldDoc.trailingNewline;
  const newHasNl = newIndex + 1 < newDoc.lines.length || newDoc.trailingNewline;
  return oldHasNl === newHasNl;
}

function joinLineWindow(doc: TokenizedLines, start: number, end: number): string {
  if (start >= end) return '';
  const body = doc.lines.slice(start, end).join('\n');
  const endWithNl = end < doc.lines.length || doc.trailingNewline;
  return endWithNl ? `${body}\n` : body;
}

type LineSpan = {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
};

const DIRECT_PATCH_LINE_LIMIT = 12_000;
const DEADLINE_CHECK_STRIDE = 4096;

function appendSpans(target: LineSpan[], source: readonly LineSpan[]): void {
  for (let i = 0; i < source.length; i++) {
    target.push(source[i]);
  }
}

function trimSpan(
  oldDoc: TokenizedLines,
  newDoc: TokenizedLines,
  oldStart: number,
  oldEnd: number,
  newStart: number,
  newEnd: number,
): LineSpan {
  let oStart = oldStart;
  let oEnd = oldEnd;
  let nStart = newStart;
  let nEnd = newEnd;
  while (oStart < oEnd && nStart < nEnd && lineMatches(oldDoc, newDoc, oStart, nStart)) {
    oStart++;
    nStart++;
  }
  while (oStart < oEnd && nStart < nEnd && lineMatches(oldDoc, newDoc, oEnd - 1, nEnd - 1)) {
    oEnd--;
    nEnd--;
  }
  return { oldStart: oStart, oldEnd: oEnd, newStart: nStart, newEnd: nEnd };
}

function lineCharLength(doc: TokenizedLines, index: number): number {
  return doc.lines[index].length + (index + 1 < doc.lines.length || doc.trailingNewline ? 1 : 0);
}

function spanCharLength(oldDoc: TokenizedLines, newDoc: TokenizedLines, span: LineSpan): number {
  let total = 0;
  for (let i = span.oldStart; i < span.oldEnd; i++) total += lineCharLength(oldDoc, i);
  for (let i = span.newStart; i < span.newEnd; i++) total += lineCharLength(newDoc, i);
  return total;
}

function isSpanOversized(
  oldDoc: TokenizedLines,
  newDoc: TokenizedLines,
  span: LineSpan,
  maxChars: number,
): boolean {
  const lines = span.oldEnd - span.oldStart + (span.newEnd - span.newStart);
  if (lines > DIRECT_PATCH_LINE_LIMIT) return true;
  return spanCharLength(oldDoc, newDoc, span) > maxChars;
}

/**
 * Finds the Patience-style Longest Increasing Subsequence of lines that occur
 * uniquely in both slices, enabling O(N) anchor-based decomposition of huge files.
 * Returns null if the shared deadline expires.
 */
function findUniqueAnchorPairs(
  oldDoc: TokenizedLines,
  newDoc: TokenizedLines,
  span: LineSpan,
  deadline: number,
): Array<[number, number]> | null {
  const oldLines = oldDoc.lines;
  const newLines = newDoc.lines;
  const oldUnique = new Map<string, number>();
  for (let i = span.oldStart, step = 0; i < span.oldEnd; i++, step++) {
    if ((step & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
    const line = oldLines[i];
    oldUnique.set(line, oldUnique.has(line) ? -1 : i);
  }
  const newUnique = new Map<string, number>();
  for (let j = span.newStart, step = 0; j < span.newEnd; j++, step++) {
    if ((step & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
    const line = newLines[j];
    if (!oldUnique.has(line) || oldUnique.get(line) === -1) continue;
    newUnique.set(line, newUnique.has(line) ? -1 : j);
  }

  const pairs: Array<[number, number]> = [];
  for (let i = span.oldStart, step = 0; i < span.oldEnd; i++, step++) {
    if ((step & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
    const line = oldLines[i];
    if (oldUnique.get(line) !== i) continue;
    const j = newUnique.get(line);
    if (j !== undefined && j >= 0 && lineMatches(oldDoc, newDoc, i, j)) {
      pairs.push([i, j]);
    }
  }
  if (pairs.length === 0) return [];

  // Patience sort for LIS on pair[1] (newIdx).
  const tails: number[] = [];
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let idx = 0; idx < pairs.length; idx++) {
    if ((idx & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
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
 * Strips long runs of identical index-aligned lines inside equal-length spans so
 * repetitive regions (including swapped-boundary inputs like `X R*N Y` <-> `Y R*N X`)
 * collapse cleanly before anchor heuristics or Myers patch computation.
 * Returns null if the shared deadline expires.
 */
function splitEqualLengthRuns(
  oldDoc: TokenizedLines,
  newDoc: TokenizedLines,
  span: LineSpan,
  contextLines: number,
  deadline: number,
): LineSpan[] | null {
  const len = span.oldEnd - span.oldStart;
  if (len !== span.newEnd - span.newStart) return [span];
  const minRun = Math.max(4, contextLines * 2 + 1);
  const result: LineSpan[] = [];
  let segStart = 0;
  let k = 0;
  while (k < len) {
    if ((k & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
    if (lineMatches(oldDoc, newDoc, span.oldStart + k, span.newStart + k)) {
      const runStart = k;
      while (k < len && lineMatches(oldDoc, newDoc, span.oldStart + k, span.newStart + k)) {
        k++;
        if ((k & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
      }
      if (k - runStart >= minRun) {
        if (runStart > segStart) {
          const trimmed = trimSpan(
            oldDoc,
            newDoc,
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
      oldDoc,
      newDoc,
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

function splitByUniqueAnchors(
  oldDoc: TokenizedLines,
  newDoc: TokenizedLines,
  span: LineSpan,
  contextLines: number,
  maxChars: number,
  deadline: number,
): LineSpan[] | null {
  const anchors = findUniqueAnchorPairs(oldDoc, newDoc, span, deadline);
  if (anchors === null) return null;
  if (anchors.length === 0) return [span];

  const rawGaps: LineSpan[] = [];
  let oCursor = span.oldStart;
  let nCursor = span.newStart;
  for (let i = 0; i < anchors.length; i++) {
    if ((i & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
    const [aOld, aNew] = anchors[i];
    const gap = trimSpan(oldDoc, newDoc, oCursor, aOld, nCursor, aNew);
    if (gap.oldStart < gap.oldEnd || gap.newStart < gap.newEnd) {
      rawGaps.push(gap);
    }
    oCursor = aOld + 1;
    nCursor = aNew + 1;
  }
  const tailGap = trimSpan(oldDoc, newDoc, oCursor, span.oldEnd, nCursor, span.newEnd);
  if (tailGap.oldStart < tailGap.oldEnd || tailGap.newStart < tailGap.newEnd) {
    rawGaps.push(tailGap);
  }

  // Recover from a misaligned unique anchor (e.g. swapped boundary lines around a huge
  // repetitive middle inside a larger unequal-length diff) by checking whether bridging
  // two consecutive oversized gaps produces an equal-length span that splits smaller.
  const refinedGaps: LineSpan[] = [];
  for (let i = 0; i < rawGaps.length; i++) {
    if ((i & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) return null;
    const gap = rawGaps[i];
    if (
      i + 1 < rawGaps.length &&
      (isSpanOversized(oldDoc, newDoc, gap, maxChars) ||
        isSpanOversized(oldDoc, newDoc, rawGaps[i + 1], maxChars))
    ) {
      const next = rawGaps[i + 1];
      const bridged: LineSpan = {
        oldStart: gap.oldStart,
        oldEnd: next.oldEnd,
        newStart: gap.newStart,
        newEnd: next.newEnd,
      };
      if (bridged.oldEnd - bridged.oldStart === bridged.newEnd - bridged.newStart) {
        const bridgedSplit = splitEqualLengthRuns(oldDoc, newDoc, bridged, contextLines, deadline);
        if (bridgedSplit === null) return null;
        let bridgedChars = 0;
        for (let k = 0; k < bridgedSplit.length; k++) {
          bridgedChars += spanCharLength(oldDoc, newDoc, bridgedSplit[k]);
        }
        const pairChars =
          spanCharLength(oldDoc, newDoc, gap) + spanCharLength(oldDoc, newDoc, next);
        if (bridgedChars < pairChars) {
          appendSpans(refinedGaps, bridgedSplit);
          i += 1;
          continue;
        }
      }
    }
    if (isSpanOversized(oldDoc, newDoc, gap, maxChars)) {
      const equalSplit = splitEqualLengthRuns(oldDoc, newDoc, gap, contextLines, deadline);
      if (equalSplit === null) return null;
      appendSpans(refinedGaps, equalSplit);
    } else {
      refinedGaps.push(gap);
    }
  }
  return refinedGaps;
}

type DecomposeResult = {
  spans: LineSpan[];
  degraded?: DiffDegradedReason;
};

function decomposeChangedSpans(
  oldDoc: TokenizedLines,
  newDoc: TokenizedLines,
  outer: LineSpan,
  contextLines: number,
  maxChars: number,
  deadline: number,
): DecomposeResult {
  if (Date.now() >= deadline) {
    return { spans: [], degraded: 'timeout' };
  }
  if (!isSpanOversized(oldDoc, newDoc, outer, maxChars)) {
    return { spans: [outer] };
  }

  // Prefer index-aligned equal-length run stripping first so equal-length spans with
  // swapped unique boundary lines (e.g. `X R*50000 Y` <-> `Y R*50000 X`) decompose
  // directly into localized hunks without misaligned unique-line anchors amplifying size.
  let candidateSpans: LineSpan[];
  if (outer.oldEnd - outer.oldStart === outer.newEnd - outer.newStart) {
    const equalRuns = splitEqualLengthRuns(oldDoc, newDoc, outer, contextLines, deadline);
    if (equalRuns === null) return { spans: [], degraded: 'timeout' };
    candidateSpans = equalRuns;
  } else {
    candidateSpans = [outer];
  }

  const resolvedSpans: LineSpan[] = [];
  for (let i = 0; i < candidateSpans.length; i++) {
    if ((i & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) {
      return { spans: [], degraded: 'timeout' };
    }
    const candidate = candidateSpans[i];
    if (isSpanOversized(oldDoc, newDoc, candidate, maxChars)) {
      const anchored = splitByUniqueAnchors(
        oldDoc,
        newDoc,
        candidate,
        contextLines,
        maxChars,
        deadline,
      );
      if (anchored === null) return { spans: [], degraded: 'timeout' };
      appendSpans(resolvedSpans, anchored);
    } else {
      resolvedSpans.push(candidate);
    }
  }

  if (resolvedSpans.length <= 1) {
    return { spans: resolvedSpans };
  }

  // Coalesce adjacent changed spans whose unchanged gap is small enough that their
  // context windows overlap, matching standard unified diff hunk grouping.
  const maxContextGap = contextLines * 2;
  const merged: LineSpan[] = [{ ...resolvedSpans[0] }];
  for (let i = 1; i < resolvedSpans.length; i++) {
    if ((i & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) {
      return { spans: [], degraded: 'timeout' };
    }
    const prev = merged[merged.length - 1];
    const curr = resolvedSpans[i];
    const oldGap = curr.oldStart - prev.oldEnd;
    const newGap = curr.newStart - prev.newEnd;
    if (oldGap <= maxContextGap && newGap <= maxContextGap) {
      prev.oldEnd = curr.oldEnd;
      prev.newEnd = curr.newEnd;
    } else {
      merged.push({ ...curr });
    }
  }
  return { spans: merged };
}

/**
 * Computes Git-style unified and split diff hunks using jsdiff's Myers O(ND) structuredPatch,
 * stripping unchanged prefix/suffix, aligned equal-length runs, and Patience-anchored
 * unchanged regions first so large ARXML files with localized or multi-module edits compute
 * exact diffs within milliseconds while honoring unified size and time budgets.
 */
export function computeFileDiff(
  before: string | null,
  after: string | null,
  contextLines = 3,
  options?: ComputeDiffOptions,
): FileDiffResult {
  const maxChars = options?.maxChars ?? DEFAULT_DIFF_MAX_CHARS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_DIFF_TIMEOUT_MS;
  const maxEditLength = options?.maxEditLength ?? DEFAULT_DIFF_MAX_EDIT_LENGTH;

  const oldStr = normalizeText(before);
  const newStr = normalizeText(after);
  const oldDoc = tokenizeLines(oldStr);
  const newDoc = tokenizeLines(newStr);
  const totalOldLines = oldDoc.lines.length;
  const totalNewLines = newDoc.lines.length;

  if (oldStr === newStr) {
    return { additions: 0, deletions: 0, hunks: [], totalOldLines, totalNewLines };
  }

  const deadline = Date.now() + timeoutMs;
  if (Date.now() >= deadline) {
    return {
      additions: 0,
      deletions: 0,
      hunks: [],
      totalOldLines,
      totalNewLines,
      degraded: 'timeout',
    };
  }

  const outer = trimSpan(oldDoc, newDoc, 0, totalOldLines, 0, totalNewLines);
  const decomposed = decomposeChangedSpans(oldDoc, newDoc, outer, contextLines, maxChars, deadline);
  if (decomposed.degraded) {
    return {
      additions: 0,
      deletions: 0,
      hunks: [],
      totalOldLines,
      totalNewLines,
      degraded: decomposed.degraded,
    };
  }

  // Expand each span by context lines, coalesce touching/overlapping windows on the fly,
  // and enforce the char budget incrementally so high-segment inputs degrade immediately.
  const coalescedWindows: LineSpan[] = [];
  let effectiveChangedChars = 0;
  for (let i = 0; i < decomposed.spans.length; i++) {
    if ((i & (DEADLINE_CHECK_STRIDE - 1)) === 0 && Date.now() >= deadline) {
      return {
        additions: 0,
        deletions: 0,
        hunks: [],
        totalOldLines,
        totalNewLines,
        degraded: 'timeout',
      };
    }
    const span = decomposed.spans[i];
    const win: LineSpan = {
      oldStart: Math.max(0, span.oldStart - contextLines),
      oldEnd: Math.min(totalOldLines, span.oldEnd + contextLines),
      newStart: Math.max(0, span.newStart - contextLines),
      newEnd: Math.min(totalNewLines, span.newEnd + contextLines),
    };
    const prev = coalescedWindows[coalescedWindows.length - 1];
    if (prev && win.oldStart <= prev.oldEnd && win.newStart <= prev.newEnd) {
      const prevOldEnd = prev.oldEnd;
      const prevNewEnd = prev.newEnd;
      prev.oldEnd = Math.max(prev.oldEnd, win.oldEnd);
      prev.newEnd = Math.max(prev.newEnd, win.newEnd);
      for (let j = prevOldEnd; j < prev.oldEnd; j++)
        effectiveChangedChars += lineCharLength(oldDoc, j);
      for (let j = prevNewEnd; j < prev.newEnd; j++)
        effectiveChangedChars += lineCharLength(newDoc, j);
    } else {
      coalescedWindows.push(win);
      effectiveChangedChars += spanCharLength(oldDoc, newDoc, win);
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
  }

  let additions = 0;
  let deletions = 0;
  const hunks: DiffHunk[] = [];

  for (const win of coalescedWindows) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return {
        additions: 0,
        deletions: 0,
        hunks: [],
        totalOldLines,
        totalNewLines,
        degraded: 'timeout',
      };
    }

    const winOldStr = joinLineWindow(oldDoc, win.oldStart, win.oldEnd);
    const winNewStr = joinLineWindow(newDoc, win.newStart, win.newEnd);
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

      const rows = attachInlineDiffs(rawRows, deadline);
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
