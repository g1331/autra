export type SignalEndianness = 'Intel' | 'Motorola' | 'Opaque';

export type BitSignalInput = {
  id: string;
  name: string;
  startBit: number;
  bitLength: number;
  endian: SignalEndianness;
  byteAligned?: boolean;
};

export type SignalBitCell = {
  absBit: number;
  byte: number;
  bitInByte: number;
  orderIndex: number;
  isLsb: boolean;
  isMsb: boolean;
};

export type BitOwner = {
  signal: BitSignalInput;
  signalIndex: number;
  meta: SignalBitCell;
};

export type BitOverlap = {
  signals: BitSignalInput[];
  bits: number[];
};

export type BitConflictGroup = {
  key: string;
  signals: BitSignalInput[];
  bits: number[];
};

export type BitOverflow = {
  signal: BitSignalInput;
  outCount: number;
  maxBits: number;
};

export type FrameBitAnalysis = {
  bitMap: Map<number, BitOwner[]>;
  overlaps: BitOverlap[];
  overflows: BitOverflow[];
  maxBits: number;
  emptyBytes: Set<number>;
};

/**
 * Computes occupied absolute bit indices for a CAN / CAN FD signal.
 *
 * - Intel (little-endian): startBit is LSB, increments +1 sequentially.
 * - Motorola (DBC MSB-start sawtooth convention): startBit is MSB, decrements
 *   within the byte from bit N down to 0, then continues at (byte + 1, bit 7).
 * - Opaque (AUTOSAR UINT8_N byte array): sequential byte stream starting at startBit
 *   with no integer MSB/LSB markers.
 */
export function computeSignalBitIndices(signal: {
  startBit: number;
  bitLength: number;
  endian: SignalEndianness;
}): SignalBitCell[] {
  const bits: SignalBitCell[] = [];
  const length = Math.max(1, Math.min(512, Math.trunc(signal.bitLength) || 1));
  const startBit =
    Number.isFinite(signal.startBit) && signal.startBit >= 0 ? Math.trunc(signal.startBit) : 0;

  if (signal.endian === 'Opaque') {
    for (let i = 0; i < length; i++) {
      const absBit = startBit + i;
      bits.push({
        absBit,
        byte: Math.floor(absBit / 8),
        bitInByte: absBit % 8,
        orderIndex: i,
        isLsb: false,
        isMsb: false,
      });
    }
  } else if (signal.endian === 'Intel') {
    for (let i = 0; i < length; i++) {
      const absBit = startBit + i;
      bits.push({
        absBit,
        byte: Math.floor(absBit / 8),
        bitInByte: absBit % 8,
        orderIndex: i,
        isLsb: i === 0,
        isMsb: i === length - 1,
      });
    }
  } else {
    let curByte = Math.floor(startBit / 8);
    let curBit = startBit % 8;
    for (let i = 0; i < length; i++) {
      const absBit = curByte * 8 + curBit;
      bits.push({
        absBit,
        byte: curByte,
        bitInByte: curBit,
        orderIndex: i,
        isMsb: i === 0,
        isLsb: i === length - 1,
      });
      if (curBit === 0) {
        curByte += 1;
        curBit = 7;
      } else {
        curBit -= 1;
      }
    }
  }
  return bits;
}

const bitOwnerScratch = new Int16Array(512);

function buildBitMap(maxBits: number, signals: readonly BitSignalInput[]): Map<number, BitOwner[]> {
  const bitMap = new Map<number, BitOwner[]>();
  for (let signalIndex = 0; signalIndex < signals.length; signalIndex += 1) {
    const signal = signals[signalIndex];
    const cells = computeSignalBitIndices(signal);
    for (let j = 0; j < cells.length; j += 1) {
      const meta = cells[j];
      if (meta.absBit >= 0 && meta.absBit < maxBits) {
        let list = bitMap.get(meta.absBit);
        if (!list) {
          list = [];
          bitMap.set(meta.absBit, list);
        }
        list.push({ signal, signalIndex, meta });
      }
    }
  }
  return bitMap;
}

function buildEmptyBytes(safeDlc: number, bitMap: Map<number, BitOwner[]>): Set<number> {
  const emptyBytes = new Set<number>();
  for (let byteIndex = 0; byteIndex < safeDlc; byteIndex += 1) {
    let empty = true;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((bitMap.get(byteIndex * 8 + bit)?.length ?? 0) > 0) {
        empty = false;
        break;
      }
    }
    if (empty) emptyBytes.add(byteIndex);
  }
  return emptyBytes;
}

/**
 * Analyzes all signals in a CAN / CAN FD frame against its byte length (DLC),
 * producing exact per-bit ownership, overlapping pairs, out-of-bounds signals,
 * and unoccupied bytes for 64-byte CAN FD empty-tail folding.
 *
 * Uses a flat scratch array to detect overflows and overlaps with zero heap
 * allocations on clean frames, materializing `bitMap` and `emptyBytes` lazily
 * when a frame is rendered in the bit grid.
 */
export function analyzeFrameBitLayout(
  dlcBytes: number,
  signals: readonly BitSignalInput[],
): FrameBitAnalysis {
  const safeDlc = Math.max(1, Math.min(64, Math.trunc(dlcBytes) || 8));
  const maxBits = safeDlc * 8;
  const overlaps: BitOverlap[] = [];
  const overflows: BitOverflow[] = [];

  bitOwnerScratch.fill(-1, 0, maxBits);
  let hasOverlap = false;

  for (let signalIndex = 0; signalIndex < signals.length; signalIndex += 1) {
    const signal = signals[signalIndex];
    const length = Math.max(1, Math.min(512, Math.trunc(signal.bitLength) || 1));
    const startBit =
      Number.isFinite(signal.startBit) && signal.startBit >= 0 ? Math.trunc(signal.startBit) : 0;
    let outCount = 0;

    if (signal.endian === 'Motorola') {
      let curByte = Math.floor(startBit / 8);
      let curBit = startBit % 8;
      for (let i = 0; i < length; i += 1) {
        const absBit = curByte * 8 + curBit;
        if (absBit < 0 || absBit >= maxBits) {
          outCount += 1;
        } else if (bitOwnerScratch[absBit] !== -1) {
          hasOverlap = true;
        } else {
          bitOwnerScratch[absBit] = signalIndex;
        }
        if (curBit === 0) {
          curByte += 1;
          curBit = 7;
        } else {
          curBit -= 1;
        }
      }
    } else {
      for (let i = 0; i < length; i += 1) {
        const absBit = startBit + i;
        if (absBit < 0 || absBit >= maxBits) {
          outCount += 1;
        } else if (bitOwnerScratch[absBit] !== -1) {
          hasOverlap = true;
        } else {
          bitOwnerScratch[absBit] = signalIndex;
        }
      }
    }

    if (outCount > 0) {
      overflows.push({ signal, outCount, maxBits });
    }
  }

  let cachedBitMap: Map<number, BitOwner[]> | null = null;
  let cachedEmptyBytes: Set<number> | null = null;
  const ensureBitMap = () => {
    if (cachedBitMap === null) {
      cachedBitMap = buildBitMap(maxBits, signals);
    }
    return cachedBitMap;
  };

  if (hasOverlap) {
    const bitMap = ensureBitMap();
    const pairMap = new Map<string, BitOverlap>();
    for (const [absBit, owners] of bitMap.entries()) {
      if (owners.length > 1) {
        const key = owners
          .map((owner) => owner.signal.id)
          .sort()
          .join('|');
        let entry = pairMap.get(key);
        if (!entry) {
          entry = { signals: owners.map((owner) => owner.signal), bits: [] };
          pairMap.set(key, entry);
        }
        entry.bits.push(absBit);
      }
    }
    for (const overlap of pairMap.values()) {
      overlap.bits.sort((a, b) => a - b);
      overlaps.push(overlap);
    }
  }

  return {
    get bitMap() {
      return ensureBitMap();
    },
    overlaps,
    overflows,
    maxBits,
    get emptyBytes() {
      if (cachedEmptyBytes === null) {
        cachedEmptyBytes = buildEmptyBytes(safeDlc, ensureBitMap());
      }
      return cachedEmptyBytes;
    },
  };
}

/**
 * Groups overlapping bits within a single byte strictly by their exact owner-signal set,
 * preventing independent collisions in the same byte (e.g. A×B on b0..b1 and C×D on b6..b7)
 * from being merged into one misleading combined group.
 */
export function groupByteConflicts(
  bitMap: ReadonlyMap<number, readonly BitOwner[]>,
  byteIndex: number,
): BitConflictGroup[] {
  const byOwners = new Map<string, BitConflictGroup>();
  for (let bit = 0; bit < 8; bit += 1) {
    const absBit = byteIndex * 8 + bit;
    const owners = bitMap.get(absBit);
    if (!owners || owners.length < 2) continue;
    const ordered = [...owners].sort((a, b) => a.signalIndex - b.signalIndex);
    const key = ordered.map((owner) => owner.signal.id).join('|');
    let group = byOwners.get(key);
    if (!group) {
      group = {
        key,
        signals: ordered.map((owner) => owner.signal),
        bits: [],
      };
      byOwners.set(key, group);
    }
    group.bits.push(absBit);
  }
  return [...byOwners.values()].sort((a, b) => (a.bits[0] ?? 0) - (b.bits[0] ?? 0));
}

/**
 * Finds the next non-overlapping, in-bounds startBit for `targetSignalId`
 * inside a frame of `dlcBytes`, starting from its current startBit.
 */
export function findNextFreeStartBit(
  dlcBytes: number,
  signals: readonly BitSignalInput[],
  targetSignalId: string,
): number | null {
  const target = signals.find((signal) => signal.id === targetSignalId);
  if (!target) return null;
  const safeDlc = Math.max(1, Math.min(64, Math.trunc(dlcBytes) || 8));
  const maxBits = safeDlc * 8;
  const otherOccupied = new Set<number>();
  for (const signal of signals) {
    if (signal.id === targetSignalId) continue;
    for (const cell of computeSignalBitIndices(signal)) {
      otherOccupied.add(cell.absBit);
    }
  }
  const requireByteAlign = target.endian === 'Opaque' || Boolean(target.byteAligned);
  const startSearch = Math.max(0, Math.min(maxBits - 1, Math.trunc(target.startBit) || 0));
  const alignedStart = requireByteAlign ? Math.floor(startSearch / 8) * 8 : startSearch;
  const step = requireByteAlign ? 8 : 1;
  for (let offset = 0; offset < maxBits; offset += step) {
    const candidate = (alignedStart + offset) % maxBits;
    const cells = computeSignalBitIndices({ ...target, startBit: candidate });
    if (
      cells.every(
        (cell) => cell.absBit >= 0 && cell.absBit < maxBits && !otherOccupied.has(cell.absBit),
      )
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * Formats a set of absolute bit indices into compact sorted engineering bit-range segments,
 * e.g. `[8,9,10,11,12,13,14,15]` -> `"8–15 (B1)"`, `[14,15,16,17]` -> `"14–17 (B1–B2)"`.
 */
export function formatBitRanges(bits: readonly number[]): string {
  const unique = [...new Set(bits.filter((b) => Number.isInteger(b) && b >= 0))].sort(
    (a, b) => a - b,
  );
  if (unique.length === 0) return '—';
  const segments: Array<[number, number]> = [];
  let start = unique[0]!;
  let prev = unique[0]!;
  for (let i = 1; i < unique.length; i += 1) {
    const cur = unique[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      segments.push([start, prev]);
      start = cur;
      prev = cur;
    }
  }
  segments.push([start, prev]);

  const bitText = segments.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
  const firstByte = Math.floor(unique[0]! / 8);
  const lastByte = Math.floor(unique[unique.length - 1]! / 8);
  const byteText = firstByte === lastByte ? `B${firstByte}` : `B${firstByte}–B${lastByte}`;
  return `${bitText} (${byteText})`;
}

export type IdentifierRadix = 'hex' | 'dec';

/** Formats a decimal or `0x` hexadecimal CAN ID / DID identifier consistently as uppercase hex. */
export function formatHexIdentifier(
  value: string | number | null | undefined,
  minDigits = 3,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return `0x${Math.trunc(value).toString(16).toUpperCase().padStart(minDigits, '0')}`;
  }
  const trimmed = String(value).trim();
  if (/^0x[0-9a-f]+$/i.test(trimmed) || /^\d+$/.test(trimmed)) {
    const hex = BigInt(trimmed).toString(16).toUpperCase();
    return `0x${hex.padStart(minDigits, '0')}`;
  }
  return trimmed;
}

/** Formats a decimal or `0x` hexadecimal CAN ID / DID identifier consistently as base-10 decimal. */
export function formatDecIdentifier(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return String(Math.trunc(value));
  }
  const trimmed = String(value).trim();
  if (/^0x[0-9a-f]+$/i.test(trimmed) || /^\d+$/.test(trimmed)) {
    return BigInt(trimmed).toString(10);
  }
  return trimmed;
}

/** Formats a CAN ID / DID identifier in the requested display radix (`hex` or `dec`). */
export function formatIdentifier(
  value: string | number | null | undefined,
  radix: IdentifierRadix,
  minHexDigits = 3,
): string {
  return radix === 'dec' ? formatDecIdentifier(value) : formatHexIdentifier(value, minHexDigits);
}

/** Parses decimal or `0x` hexadecimal input into a non-negative integer, or null if invalid. */
export function parseNonNegativeInt(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^0x[0-9a-f]+$/i.test(trimmed)) {
    const parsed = Number.parseInt(trimmed.slice(2), 16);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

/** Converts an ECUC ComSignalEndianness enum lexeme into Intel/Motorola/Opaque. */
export function endianFromLexeme(
  lexeme: string | null | undefined,
  fallbackBigEndian = false,
): SignalEndianness {
  if (!lexeme) return fallbackBigEndian ? 'Motorola' : 'Intel';
  const upper = lexeme.toUpperCase();
  if (upper === 'OPAQUE') return 'Opaque';
  if (
    upper.includes('BIG') ||
    upper.includes('MOTOROLA') ||
    upper === 'MOST-SIGNIFICANT-BYTE-FIRST'
  ) {
    return 'Motorola';
  }
  if (
    upper.includes('LITTLE') ||
    upper.includes('INTEL') ||
    upper === 'MOST-SIGNIFICANT-BYTE-LAST'
  ) {
    return 'Intel';
  }
  return fallbackBigEndian ? 'Motorola' : 'Intel';
}
