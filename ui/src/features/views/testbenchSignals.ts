export const MAX_SLIDER_BITS = 32;
export const MAX_SLIDER_SPAN = 0xffffffff;
export const MAX_SAFE_INTEGER_BITS = 53;

export type SignalSliderConfig =
  | { supported: true; min: number; max: number; step: number }
  | { supported: false; reason: 'wide' | 'invalid' };

export type SafeIntegerBounds = {
  min: number;
  max: number;
  clippedToSafeInteger: boolean;
};

export type ParsedSafeInteger =
  | { ok: true; value: number }
  | { ok: false; reason: 'empty' | 'invalid' }
  | { ok: false; reason: 'unsafe_integer'; minSafe: number; maxSafe: number }
  | { ok: false; reason: 'out_of_range'; min: number; max: number };

export type SignalScalingInfo = {
  factor: number;
  offset: number;
  unit: string;
};

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Computes the lossless JavaScript 53-bit safe integer bounds for a signal.
 * Signals wider than 53 bits cannot round-trip arbitrary values through JSON
 * numbers without IEEE-754 precision loss, so bounds are reported honestly.
 */
export function getSafeIntegerBounds(sig: {
  bitLength: number;
  minValue: number;
  maxValue: number;
}): SafeIntegerBounds {
  const minSafe = Number.isSafeInteger(sig.minValue)
    ? sig.minValue
    : sig.minValue < 0
      ? Number.MIN_SAFE_INTEGER
      : 0;
  const maxSafe = Number.isSafeInteger(sig.maxValue)
    ? sig.maxValue
    : sig.maxValue < 0
      ? 0
      : Number.MAX_SAFE_INTEGER;
  const clippedToSafeInteger =
    sig.bitLength > MAX_SAFE_INTEGER_BITS ||
    !Number.isSafeInteger(sig.minValue) ||
    !Number.isSafeInteger(sig.maxValue);
  return {
    min: Math.max(Number.MIN_SAFE_INTEGER, minSafe),
    max: Math.min(Number.MAX_SAFE_INTEGER, maxSafe),
    clippedToSafeInteger,
  };
}

/**
 * Parses an integer input using BigInt before narrowing to a JavaScript number,
 * preventing silent IEEE-754 rounding outside `[Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]`.
 */
export function parseSafeIntegerInput(
  raw: string | number,
  min: number,
  max: number,
): ParsedSafeInteger {
  let parsedBig: bigint;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
      return { ok: false, reason: 'invalid' };
    }
    if (!Number.isSafeInteger(raw)) {
      return {
        ok: false,
        reason: 'unsafe_integer',
        minSafe: Number.MIN_SAFE_INTEGER,
        maxSafe: Number.MAX_SAFE_INTEGER,
      };
    }
    parsedBig = BigInt(raw);
  } else {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { ok: false, reason: 'empty' };
    }
    if (!/^[+-]?\d+$/.test(trimmed)) {
      return { ok: false, reason: 'invalid' };
    }
    parsedBig = BigInt(trimmed);
    if (parsedBig < MIN_SAFE_BIGINT || parsedBig > MAX_SAFE_BIGINT) {
      return {
        ok: false,
        reason: 'unsafe_integer',
        minSafe: Number.MIN_SAFE_INTEGER,
        maxSafe: Number.MAX_SAFE_INTEGER,
      };
    }
  }
  const value = Number(parsedBig);
  if (value < min || value > max) {
    return { ok: false, reason: 'out_of_range', min, max };
  }
  return { ok: true, value };
}

/**
 * Determines whether an integer signal can be represented honestly by an HTML
 * range slider across its full `[minValue, maxValue]` range without clamping or
 * floating-point precision loss. Wide signals (>32-bit or non-safe integers)
 * render exact numeric input only.
 */
export function getSignalSliderConfig(sig: {
  bitLength: number;
  minValue: number;
  maxValue: number;
}): SignalSliderConfig {
  if (!Number.isSafeInteger(sig.minValue) || !Number.isSafeInteger(sig.maxValue)) {
    return { supported: false, reason: 'wide' };
  }
  const span = sig.maxValue - sig.minValue;
  if (sig.bitLength > MAX_SLIDER_BITS || span > MAX_SLIDER_SPAN) {
    return { supported: false, reason: 'wide' };
  }
  if (sig.bitLength < 1 || span <= 0) {
    return { supported: false, reason: 'invalid' };
  }
  return {
    supported: true,
    min: sig.minValue,
    max: sig.maxValue,
    step: 1,
  };
}

function parseFiniteNumber(value: number | string | null | undefined): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Resolves linear physical scaling `(factor, offset, unit)` from either the
 * backend `TestbenchSignal` metadata or communication-view fallback metadata.
 * Returns `null` when scaling is absent or a unitless identity `(1, 0, "")`.
 */
export function resolveSignalScaling(
  sig: {
    scaleFactor?: number | null;
    scaleOffset?: number | null;
    unit?: string | null;
  },
  fallback?: {
    factor?: string | null;
    offset?: string | null;
    unit?: string | null;
  } | null,
): SignalScalingInfo | null {
  const rawFactor = parseFiniteNumber(sig.scaleFactor) ?? parseFiniteNumber(fallback?.factor);
  const rawOffset = parseFiniteNumber(sig.scaleOffset) ?? parseFiniteNumber(fallback?.offset);
  const unit = (sig.unit ?? fallback?.unit ?? '').trim();

  if (rawFactor === null && rawOffset === null && !unit) {
    return null;
  }
  const factor = rawFactor ?? 1;
  const offset = rawOffset ?? 0;
  if (!unit && Math.abs(factor - 1) <= Number.EPSILON && Math.abs(offset) <= Number.EPSILON) {
    return null;
  }
  return { factor, offset, unit };
}

export function formatPhysicalNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const cleaned = Number(value.toPrecision(12));
  return Object.is(cleaned, -0) || cleaned === 0 ? '0' : String(cleaned);
}

export function formatPhysicalValue(
  rawValue: number,
  scaling: SignalScalingInfo | null,
): string | null {
  if (!scaling || !Number.isFinite(rawValue)) return null;
  const phys = rawValue * scaling.factor + scaling.offset;
  if (!Number.isFinite(phys)) return null;
  const rendered = formatPhysicalNumber(phys);
  return scaling.unit ? `${rendered} ${scaling.unit}` : rendered;
}

export function formatRawWithPhysical(rawValue: number, scaling: SignalScalingInfo | null): string {
  const physical = formatPhysicalValue(rawValue, scaling);
  return physical ? `${rawValue} raw → ${physical}` : `${rawValue} raw`;
}

export function formatSliderValueText(
  rawValue: number,
  rawUnit: string,
  scaling: SignalScalingInfo | null,
): string {
  const physical = formatPhysicalValue(rawValue, scaling);
  return physical ? `${rawValue} ${rawUnit} (${physical})` : `${rawValue} ${rawUnit}`;
}

export function signalPhysicalReadoutId(signalId: string): string {
  return `tb-signal-physical-${signalId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}
