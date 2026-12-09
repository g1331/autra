import type { ValueKind, ValueState } from '../../ipc/types';

type ParsedInteger = {
  value: bigint;
  radix: 10 | 16;
};

function parseIntegerWithRadix(raw: string): ParsedInteger | null {
  const match = /^([+-]?)(0x[0-9a-f]+|\d+)$/i.exec(raw.trim());
  if (!match) return null;
  const radix: 10 | 16 = /^0x/i.test(match[2]) ? 16 : 10;
  const magnitude = BigInt(match[2]);
  return {
    value: match[1] === '-' ? -magnitude : magnitude,
    radix,
  };
}

/** Parses a decimal or `0x` hexadecimal integer lexeme into an exact BigInt, or null if invalid. */
export function parseIntegerLexeme(raw: string): bigint | null {
  return parseIntegerWithRadix(raw)?.value ?? null;
}

type NormalizedDecimal = {
  neg: boolean;
  digits: bigint;
  exp: bigint;
};

/**
 * Parses a finite decimal/scientific float lexeme into a canonical exact representation
 * `(neg, digits, exp)` where `value = (-1)^neg * digits * 10^exp` and `digits` has no
 * trailing decimal zeros. Uses BigInt exponents so extreme scientific exponents stay exact.
 * Returns null for empty, NaN, Infinity, or malformed inputs.
 */
export function parseDecimalLexeme(raw: string): NormalizedDecimal | null {
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(raw.trim());
  if (!match) return null;
  const neg = match[1] === '-';
  const intPart = match[2] ?? '';
  const fracPart = match[3] ?? match[4] ?? '';
  const rawExp = match[5] ? BigInt(match[5]) : 0n;
  const combined = (intPart + fracPart).replace(/^0+/, '');
  if (!combined) return { neg: false, digits: 0n, exp: 0n };
  const trimmedRight = combined.replace(/0+$/, '');
  const trailingZeros = BigInt(combined.length - trimmedRight.length);
  return {
    neg,
    digits: BigInt(trimmedRight),
    exp: rawExp - BigInt(fracPart.length) + trailingZeros,
  };
}

/**
 * Checks whether two integer lexemes represent the same numeric value regardless of radix
 * (decimal vs `0x` hex). Used by formatted identifier inputs (CAN ID / DID) where the UI
 * presents hex by default while ARXML may persist decimal.
 */
export function areIntegerLexemesNumericallyEquivalent(left: string, right: string): boolean {
  if (left === right) return true;
  const a = parseIntegerLexeme(left);
  const b = parseIntegerLexeme(right);
  return a !== null && b !== null && a === b;
}

/**
 * Checks whether two field lexemes represent the same semantic value for `kind`.
 * Integer comparison requires matching radix (decimal vs `0x` hex) so switching from
 * hexadecimal to decimal (e.g. `0x0` -> `0` for decimal-only parameters) is preserved.
 * Invalid or unparseable lexemes only match when textually identical so validation still runs.
 */
export function areLexemesEquivalent(kind: ValueKind, left: string, right: string): boolean {
  if (left === right) return true;
  if (kind === 'integer') {
    const a = parseIntegerWithRadix(left);
    const b = parseIntegerWithRadix(right);
    return a !== null && b !== null && a.radix === b.radix && a.value === b.value;
  }
  if (kind === 'float') {
    const a = parseDecimalLexeme(left);
    const b = parseDecimalLexeme(right);
    return a !== null && b !== null && a.neg === b.neg && a.digits === b.digits && a.exp === b.exp;
  }
  return false;
}

/**
 * Checks whether two ValueStates are semantically equivalent without erasing the distinction
 * between an absent parameter and an explicitly written value.
 */
export function areValueStatesEquivalent(
  kind: ValueKind | null | undefined,
  committed: ValueState,
  next: ValueState,
): boolean {
  if (committed.state === 'absent' && next.state === 'absent') return true;
  if (committed.state === 'explicit' && next.state === 'explicit') {
    return areLexemesEquivalent(
      kind ?? committed.value.kind,
      committed.value.lexeme,
      next.value.lexeme,
    );
  }
  return false;
}
