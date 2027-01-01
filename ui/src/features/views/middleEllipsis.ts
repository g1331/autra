const ELLIPSIS = '...';
const MIN_TAIL_CHARS = 6;
const OVERFLOW_TOLERANCE_PX = 1;

let measureContext: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext !== undefined) return measureContext;
  if (
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && /\bjsdom\b/i.test(navigator.userAgent))
  ) {
    measureContext = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    measureContext = canvas.getContext('2d');
  } catch {
    measureContext = null;
  }
  return measureContext;
}

/**
 * Returns the last non-empty `/`-delimited segment of a structured AUTOSAR path.
 * Never parses parenthesized display strings.
 */
export function lastNonEmptyPathSegment(path: string | null | undefined): string | null {
  if (!path) return null;
  const parts = path.split('/');
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const seg = parts[i]?.trim() ?? '';
    if (seg.length > 0) return seg;
  }
  return null;
}

export function createElementTextMeasurer(
  el: HTMLElement,
  fullText: string,
): (candidate: string) => number {
  const ctx = getMeasureContext();
  if (ctx) {
    const cs = window.getComputedStyle(el);
    const fontStyle = cs.fontStyle || 'normal';
    const fontWeight = cs.fontWeight || '400';
    const fontSize = cs.fontSize || '12px';
    const fontFamily = cs.fontFamily || 'monospace';
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
    const probe = ctx.measureText('M').width;
    if (Number.isFinite(probe) && probe > 0) {
      const letterSpacing = Number.parseFloat(cs.letterSpacing);
      const spacing = Number.isFinite(letterSpacing) ? letterSpacing : 0;
      return (candidate: string) => {
        if (!candidate) return 0;
        const base = ctx.measureText(candidate).width;
        if (!spacing) return base;
        const len = Array.from(candidate).length;
        return base + Math.max(0, len - 1) * spacing;
      };
    }
  }
  // Fallback for environments without Canvas 2D metrics (e.g., jsdom with mocked scrollWidth).
  const totalChars = Math.max(1, Array.from(fullText).length);
  const measuredFullWidth = el.scrollWidth;
  if (measuredFullWidth > 0) {
    const perChar = measuredFullWidth / totalChars;
    return (candidate: string) => Array.from(candidate).length * perChar;
  }
  return () => 0;
}

function maxPrefixLength(
  chars: readonly string[],
  suffix: string,
  maxWidth: number,
  maxChars: number,
  measure: (s: string) => number,
): number {
  let lo = 0;
  let hi = Math.max(0, maxChars);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${chars.slice(0, mid).join('')}${ELLIPSIS}${suffix}`;
    if (measure(candidate) <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

function maxSuffixLength(
  chars: readonly string[],
  targetWidth: number,
  maxChars: number,
  measure: (s: string) => number,
): number {
  let lo = 0;
  let hi = Math.max(0, maxChars);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const suffix = chars.slice(chars.length - mid).join('');
    if (measure(suffix) <= targetWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

function fitUltraNarrowEllipsis(maxWidth: number, measure: (candidate: string) => number): string {
  if (maxWidth <= 0) return '';
  if (measure('..') <= maxWidth) return '..';
  if (measure('.') <= maxWidth) return '.';
  return '';
}

/**
 * Pixel-accurate middle truncation using literal `...`.
 * - Triggers ONLY when measured full width exceeds `maxWidth + 1px`.
 * - Once overflow is detected, never returns `truncated: false` (including short names <= 4 chars
 *   and ultra-narrow widths below `measure('...')`) so callers always enable full Tooltip disclosure.
 * - Targets ~60% head / 40% tail, preferring the full final `/` path segment when it fits
 *   cleanly alongside a readable prefix, or at least 6 trailing characters when space allows.
 */
export function fitMiddleEllipsis(
  text: string,
  maxWidth: number,
  measure: (candidate: string) => number,
): { text: string; truncated: boolean } {
  if (!text || !Number.isFinite(maxWidth) || maxWidth < 0) {
    return { text, truncated: false };
  }
  const fullWidth = measure(text);
  if (!Number.isFinite(fullWidth) || fullWidth <= maxWidth + OVERFLOW_TOLERANCE_PX) {
    return { text, truncated: false };
  }

  const ellipsisWidth = measure(ELLIPSIS);
  if (!Number.isFinite(ellipsisWidth) || maxWidth < ellipsisWidth) {
    return { text: fitUltraNarrowEllipsis(maxWidth, measure), truncated: true };
  }
  if (maxWidth === ellipsisWidth) {
    return { text: ELLIPSIS, truncated: true };
  }

  const chars = Array.from(text);
  const budget = maxWidth - ellipsisWidth;

  // 1. Prefer preserving the complete final `/` segment when a qualified path is truncated.
  const trimmedTrailingSlash = text.replace(/\/+$/, '');
  const lastSlash = trimmedTrailingSlash.lastIndexOf('/');
  if (lastSlash > 0) {
    const segWithSlash = trimmedTrailingSlash.slice(lastSlash);
    const segChars = Array.from(segWithSlash);
    const segWidth = measure(segWithSlash);
    const maxAllowedHead = chars.length - segChars.length - 1;
    if (segChars.length < chars.length - 1 && segWidth <= budget * 0.65 && maxAllowedHead >= 4) {
      const headLen = maxPrefixLength(chars, segWithSlash, maxWidth, maxAllowedHead, measure);
      if (headLen >= 4 && headLen + segChars.length < chars.length) {
        return {
          text: `${chars.slice(0, headLen).join('')}${ELLIPSIS}${segWithSlash}`,
          truncated: true,
        };
      }
    }
  }

  // 2. General 60% / 40% split, guaranteeing at least 6 trailing chars when budget allows.
  const maxTailChars = Math.max(0, chars.length - 2);
  const minTailCount = Math.min(MIN_TAIL_CHARS, maxTailChars);
  const minTailStr = minTailCount > 0 ? chars.slice(chars.length - minTailCount).join('') : '';
  const minTailWidth = minTailCount > 0 ? measure(minTailStr) : 0;
  const desiredTailWidth =
    minTailCount > 0 && minTailWidth <= budget * 0.65
      ? Math.max(budget * 0.4, minTailWidth)
      : budget * 0.4;

  let tailLen = maxSuffixLength(chars, desiredTailWidth, maxTailChars, measure);
  if (tailLen < minTailCount && minTailWidth <= budget * 0.75) {
    tailLen = minTailCount;
  }

  // Keep a small head when budget is extremely narrow.
  let tailStr = tailLen > 0 ? chars.slice(chars.length - tailLen).join('') : '';
  let headLen = maxPrefixLength(
    chars,
    tailStr,
    maxWidth,
    Math.max(0, chars.length - tailLen - 1),
    measure,
  );

  while (headLen < 1 && tailLen > 1) {
    tailLen -= 1;
    tailStr = chars.slice(chars.length - tailLen).join('');
    headLen = maxPrefixLength(
      chars,
      tailStr,
      maxWidth,
      Math.max(0, chars.length - tailLen - 1),
      measure,
    );
  }

  // Guard against kerning / letter-spacing making `...` + tail exceed maxWidth.
  while (tailLen > 0 && measure(`${ELLIPSIS}${tailStr}`) > maxWidth) {
    tailLen -= 1;
    tailStr = tailLen > 0 ? chars.slice(chars.length - tailLen).join('') : '';
    headLen = maxPrefixLength(
      chars,
      tailStr,
      maxWidth,
      Math.max(0, chars.length - tailLen - 1),
      measure,
    );
  }

  if (headLen === 0 && tailLen === 0) {
    return { text: ELLIPSIS, truncated: true };
  }

  const headStr = chars.slice(0, headLen).join('');
  const candidate = `${headStr}${ELLIPSIS}${tailStr}`;
  if (measure(candidate) > maxWidth) {
    return { text: ELLIPSIS, truncated: true };
  }
  return {
    text: candidate,
    truncated: true,
  };
}
