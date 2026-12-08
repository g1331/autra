import type { ValueKind, ValueState } from '../../ipc/types';

/** Parses a decimal or `0x` hexadecimal integer lexeme into an exact BigInt, or null if invalid. */
export function parseIntegerLexeme(raw: string): bigint | null {
  const match = /^([+-]?)(0x[0-9a-f]+|\d+)$/i.exec(raw.trim());
  if (!match) return null;
  const magnitude = BigInt(match[2]);
  return match[1] === '-' ? -magnitude : magnitude;
}

type NormalizedDecimal = {
  neg: boolean;
  digits: bigint;
  exp: number;
};

/**
 * Parses a finite decimal/scientific float lexeme into a canonical exact representation
 * `(neg, digits, exp)` where `value = (-1)^neg * digits * 10^exp` and `digits` has no
 * trailing decimal zeros. Returns null for empty, NaN, Infinity, or malformed inputs.
 */
export function parseDecimalLexeme(raw: string): NormalizedDecimal | null {
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(raw.trim());
  if (!match) return null;
  const neg = match[1] === '-';
  const intPart = match[2] ?? '';
  const fracPart = match[3] ?? match[4] ?? '';
  const rawExp = match[5] ? Number.parseInt(match[5], 10) : 0;
  if (!Number.isSafeInteger(rawExp)) return null;
  const combined = (intPart + fracPart).replace(/^0+/, '');
  if (!combined) return { neg: false, digits: 0n, exp: 0 };
  const trimmedRight = combined.replace(/0+$/, '');
  const trailingZeros = combined.length - trimmedRight.length;
  return {
    neg,
    digits: BigInt(trimmedRight),
    exp: rawExp - fracPart.length + trailingZeros,
  };
}

/**
 * Checks whether two field lexemes represent the same semantic value for `kind`.
 * Invalid or unparseable lexemes only match when textually identical so validation still runs.
 */
export function areLexemesEquivalent(kind: ValueKind, left: string, right: string): boolean {
  if (left === right) return true;
  if (kind === 'integer') {
    const a = parseIntegerLexeme(left);
    const b = parseIntegerLexeme(right);
    return a !== null && b !== null && a === b;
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
