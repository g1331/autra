/**
 * Differential signal-name disambiguation for compact UI surfaces (bit-grid legend
 * and narrow signal-table columns). Preserves verbatim names when space permits,
 * retains true mid-segment or tail differences when truncating, and guarantees
 * unique labels across distinct signal names within the same frame.
 */

const ELLIPSIS = '…';
const MIN_DISAMBIGUATED_CHARS = 7;
type CodePoints = readonly string[];

function commonPrefixLen(a: CodePoints, b: CodePoints): number {
  const limit = Math.min(a.length, b.length);
  let idx = 0;
  while (idx < limit && a[idx] === b[idx]) {
    idx += 1;
  }
  return idx;
}

function commonSuffixLen(a: CodePoints, b: CodePoints, prefixLen: number): number {
  const maxSuffix = Math.min(a.length, b.length) - prefixLen;
  let idx = 0;
  while (idx < maxSuffix && a[a.length - 1 - idx] === b[b.length - 1 - idx]) {
    idx += 1;
  }
  return idx;
}

function twoPartTruncate(name: CodePoints, maxChars: number, tailLen: number): string {
  if (name.length <= maxChars) return name.join('');
  const clampedTail = Math.max(1, Math.min(maxChars - 2, tailLen));
  const headLen = maxChars - 1 - clampedTail;
  if (headLen <= 0) return `${ELLIPSIS}${name.slice(-(maxChars - 1)).join('')}`;
  return `${name.slice(0, headLen).join('')}${ELLIPSIS}${name.slice(-clampedTail).join('')}`;
}

function renderWithMidAndTail(
  name: CodePoints,
  maxChars: number,
  midStart: number,
  midEnd: number,
  tailReserve: number,
): string {
  if (name.length <= maxChars) return name.join('');
  const safeMidStart = Math.max(0, Math.min(name.length - 1, midStart));
  const safeMidEnd = Math.max(safeMidStart + 1, Math.min(name.length, midEnd));

  // Expand by 1 surrounding char on each side when available so "_A_" stays readable.
  const ctxStart = Math.max(0, safeMidStart - 1);
  const ctxEnd = Math.min(name.length, safeMidEnd + 1);
  const midWidth = Math.min(ctxEnd - ctxStart, Math.max(1, maxChars - 4));
  const actualMidStart = ctxStart;
  const actualMidEnd = Math.min(name.length, actualMidStart + midWidth);

  // If the differing span reaches near the end, a clean 2-part head…tail preserves full suffix.
  const tailFromMid = name.length - actualMidStart;
  if (tailFromMid <= maxChars - 4) {
    return twoPartTruncate(name, maxChars, Math.max(tailFromMid, tailReserve));
  }

  // If the differing span sits near the front, keep prefix through actualMidEnd + … + tail.
  if (actualMidEnd <= maxChars - 4 && actualMidEnd + tailReserve + 1 <= maxChars) {
    const tailLen = Math.max(
      tailReserve,
      Math.min(name.length - actualMidEnd - 1, Math.max(4, maxChars - 1 - actualMidEnd)),
    );
    const headEnd = maxChars - 1 - tailLen;
    if (headEnd >= actualMidEnd) {
      return `${name.slice(0, headEnd).join('')}${ELLIPSIS}${name.slice(-tailLen).join('')}`;
    }
  }

  // True 3-part format: head + … + mid + … + tail.
  const midText = name.slice(actualMidStart, actualMidEnd);
  const budgetWithoutEllipses = maxChars - 2;
  const remaining = budgetWithoutEllipses - midText.length;
  if (remaining < 2) {
    // Tight budget: center directly on the differing span.
    const centerAvail = maxChars - 1;
    const start = Math.max(0, Math.min(name.length - centerAvail, actualMidStart));
    if (start === 0) return `${name.slice(0, centerAvail).join('')}${ELLIPSIS}`;
    if (start + centerAvail >= name.length)
      return `${ELLIPSIS}${name.slice(-centerAvail).join('')}`;
    return `${ELLIPSIS}${name.slice(start, start + maxChars - 2).join('')}${ELLIPSIS}`;
  }

  let tailLen = Math.max(
    Math.min(tailReserve, Math.max(1, remaining - 2)),
    Math.floor(remaining / 2),
  );
  let headLen = remaining - tailLen;
  if (headLen < 2 && remaining >= 3) {
    headLen = 2;
    tailLen = remaining - headLen;
  }

  // Collapse redundant ellipses when slices already overlap or touch.
  if (headLen >= actualMidStart) {
    return twoPartTruncate(name, maxChars, Math.max(tailReserve, maxChars - 1 - actualMidEnd));
  }
  if (actualMidEnd >= name.length - tailLen) {
    return twoPartTruncate(name, maxChars, name.length - actualMidStart);
  }

  return `${name.slice(0, headLen).join('')}${ELLIPSIS}${midText.join('')}${ELLIPSIS}${name.slice(-tailLen).join('')}`;
}

function abbreviateAgainstPeers(
  name: CodePoints,
  peers: readonly CodePoints[],
  maxChars: number,
): string {
  if (name.length <= maxChars) return name.join('');

  let bestTailLcp = 0;
  let hasTailDiff = false;
  let minTailStart = name.length;
  let bestMidScore = -1;
  let bestMidStart = -1;
  let bestMidEnd = -1;
  let maxSimilarity = 0;

  for (const other of peers) {
    if (other === name) continue;
    const lcp = commonPrefixLen(name, other);
    const lcs = commonSuffixLen(name, other, lcp);
    const similarity = lcp + lcs;
    if (similarity > maxSimilarity) maxSimilarity = similarity;
    if (similarity < 4) continue;

    const diffStart = lcp;
    const diffEnd = Math.max(diffStart + 1, name.length - lcs);

    if (lcs <= 2) {
      hasTailDiff = true;
      if (diffStart < minTailStart) minTailStart = diffStart;
      if (lcp > bestTailLcp) bestTailLcp = lcp;
    } else if (similarity > bestMidScore) {
      bestMidScore = similarity;
      bestMidStart = diffStart;
      bestMidEnd = diffEnd;
    }
  }

  // No close sibling: balanced head…tail truncation.
  if (maxSimilarity < 4) {
    const tailLen = Math.max(6, Math.min(maxChars - 5, Math.floor(maxChars * 0.45)));
    return twoPartTruncate(name, maxChars, tailLen);
  }

  const tailReserve = hasTailDiff
    ? Math.max(
        Math.min(8, maxChars - 5),
        Math.min(maxChars - 5, name.length - Math.min(minTailStart, bestTailLcp)),
      )
    : 0;

  if (bestMidStart >= 0) {
    return renderWithMidAndTail(
      name,
      maxChars,
      bestMidStart,
      bestMidEnd,
      tailReserve > 0 ? Math.min(tailReserve, Math.max(4, Math.floor(maxChars / 3))) : 0,
    );
  }

  // Tail-only differences (e.g. Value vs Valid, CSCNo vs Position): preserve suffix cleanly.
  const desiredTail = Math.max(
    Math.min(10, maxChars - 5),
    Math.min(maxChars - 5, name.length - minTailStart + 1),
  );
  return twoPartTruncate(name, maxChars, desiredTail);
}

function groupPrefixSuffix(group: readonly CodePoints[]): { lcp: number; lcs: number } {
  let lcp = group[0]!.length;
  for (let i = 1; i < group.length; i += 1) {
    lcp = Math.min(lcp, commonPrefixLen(group[0]!, group[i]!));
  }
  let lcs = Math.max(0, group[0]!.length - lcp);
  for (let i = 1; i < group.length; i += 1) {
    lcs = Math.min(lcs, commonSuffixLen(group[0]!, group[i]!, lcp));
  }
  return { lcp, lcs };
}

/**
 * Produces display labels for every signal name in `names` within `maxChars` characters,
 * guaranteeing that any two distinct input names produce distinct output labels.
 */
export function disambiguateSignalLabels(names: readonly string[], maxChars: number): string[] {
  if (!names.length) return [];
  if (!Number.isFinite(maxChars) || maxChars <= 0) return [...names];
  const budget = Math.max(MIN_DISAMBIGUATED_CHARS, Math.floor(maxChars));

  const uniqueNames = [...new Set(names)].map((name) => Array.from(name));
  const labelByName = new Map<CodePoints, string>();
  for (const name of uniqueNames) {
    labelByName.set(name, abbreviateAgainstPeers(name, uniqueNames, budget));
  }

  // Set-level collision resolution: re-anchor any colliding bucket on its exact differing core.
  for (let pass = 0; pass < 3; pass += 1) {
    const buckets = new Map<string, CodePoints[]>();
    for (const name of uniqueNames) {
      const label = labelByName.get(name)!;
      const list = buckets.get(label);
      if (list) list.push(name);
      else buckets.set(label, [name]);
    }
    let hadCollision = false;
    for (const group of buckets.values()) {
      if (group.length < 2) continue;
      hadCollision = true;
      const { lcp, lcs } = groupPrefixSuffix(group);
      for (const name of group) {
        if (name.length <= budget) {
          labelByName.set(name, name.join(''));
          continue;
        }
        const diffStart = Math.min(lcp, name.length - 1);
        const diffEnd = Math.max(diffStart + 1, name.length - lcs);
        const nextLabel =
          pass === 0
            ? renderWithMidAndTail(name, budget, diffStart, diffEnd, 0)
            : (() => {
                // Direct window anchored on diffStart..diffEnd for ultra-tight budgets.
                const windowAvail = Math.max(2, budget - 2);
                const start = Math.max(0, Math.min(name.length - windowAvail, diffStart));
                const slice = name.slice(start, start + windowAvail);
                const lead = start > 0 ? ELLIPSIS : '';
                const trail = start + windowAvail < name.length ? ELLIPSIS : '';
                return `${lead}${slice.join('')}${trail}`;
              })();
        labelByName.set(name, nextLabel);
      }
    }
    if (!hadCollision) break;
  }

  // Final deterministic fallback if extreme budget still leaves a duplicate.
  const finalBuckets = new Map<string, CodePoints[]>();
  for (const name of uniqueNames) {
    const label = labelByName.get(name)!;
    const list = finalBuckets.get(label);
    if (list) list.push(name);
    else finalBuckets.set(label, [name]);
  }
  for (const group of finalBuckets.values()) {
    if (group.length < 2) continue;
    const taken = new Set(labelByName.values());
    group.forEach((name, idx) => {
      let tag = `#${idx + 1}`;
      let candidate = `${Array.from(labelByName.get(name)!)
        .slice(0, Math.max(1, budget - tag.length))
        .join('')}${tag}`;
      let bump = idx + 1;
      while (taken.has(candidate)) {
        bump += 1;
        tag = `#${bump}`;
        candidate = `${Array.from(labelByName.get(name)!)
          .slice(0, Math.max(1, budget - tag.length))
          .join('')}${tag}`;
      }
      taken.add(candidate);
      labelByName.set(name, candidate);
    });
  }

  const labels = new Map(uniqueNames.map((name) => [name.join(''), labelByName.get(name)!]));
  return names.map((name) => labels.get(name)!);
}

/**
 * Convenience single-name wrapper delegating to set-level `disambiguateSignalLabels`.
 */
export function formatLegendSignalName(
  name: string,
  allNames: readonly string[],
  maxChars = 28,
): string {
  const list = allNames.includes(name) ? allNames : [name, ...allNames];
  const labels = disambiguateSignalLabels(list, maxChars);
  const idx = list.indexOf(name);
  return idx >= 0 ? labels[idx]! : name;
}
