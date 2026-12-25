export const MAX_SLIDER_BITS = 32;
export const MAX_SLIDER_SPAN = 0xffffffff;

export type SignalSliderConfig =
  | { supported: true; min: number; max: number; step: number }
  | { supported: false; reason: 'wide' | 'invalid' };

export type SignalScalingInfo = {
  factor: number;
  offset: number;
  unit: string;
};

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
  const cleaned = Number(value.toPrecision(10));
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
