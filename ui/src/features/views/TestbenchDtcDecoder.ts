export type DtcStatusBit = {
  bit: number;
  mask: number;
  code: string;
  tone: 'error' | 'warning' | 'neutral';
  zh: string;
  en: string;
};

/** ISO 14229-1 Table D.14 — 8-bit DTC status availability mask bit definitions. */
export const ISO_14229_DTC_STATUS_BITS: readonly DtcStatusBit[] = [
  {
    bit: 0,
    mask: 0x01,
    code: 'TF',
    tone: 'error',
    zh: 'bit0 (0x01) testFailed：当前测试失败',
    en: 'bit0 (0x01) testFailed: test failed at current check',
  },
  {
    bit: 1,
    mask: 0x02,
    code: 'TFTOC',
    tone: 'warning',
    zh: 'bit1 (0x02) testFailedThisOperationCycle：本操作循环曾失败',
    en: 'bit1 (0x02) testFailedThisOperationCycle: failed in this cycle',
  },
  {
    bit: 2,
    mask: 0x04,
    code: 'PDTC',
    tone: 'warning',
    zh: 'bit2 (0x04) pendingDTC：待定故障',
    en: 'bit2 (0x04) pendingDTC: pending DTC',
  },
  {
    bit: 3,
    mask: 0x08,
    code: 'CDTC',
    tone: 'error',
    zh: 'bit3 (0x08) confirmedDTC：已确认故障（落盘）',
    en: 'bit3 (0x08) confirmedDTC: confirmed DTC stored in memory',
  },
  {
    bit: 4,
    mask: 0x10,
    code: 'TNCSLC',
    tone: 'neutral',
    zh: 'bit4 (0x10) testNotCompletedSinceLastClear：自上次清除后尚未完成测试',
    en: 'bit4 (0x10) testNotCompletedSinceLastClear: not completed since last clear',
  },
  {
    bit: 5,
    mask: 0x20,
    code: 'TFSLC',
    tone: 'neutral',
    zh: 'bit5 (0x20) testFailedSinceLastClear：自上次清除后曾失败',
    en: 'bit5 (0x20) testFailedSinceLastClear: failed since last clear',
  },
  {
    bit: 6,
    mask: 0x40,
    code: 'TNCTOC',
    tone: 'neutral',
    zh: 'bit6 (0x40) testNotCompletedThisOperationCycle：本循环尚未完成测试',
    en: 'bit6 (0x40) testNotCompletedThisOperationCycle: not completed this cycle',
  },
  {
    bit: 7,
    mask: 0x80,
    code: 'WIR',
    tone: 'warning',
    zh: 'bit7 (0x80) warningIndicatorRequested：请求点亮故障告警灯',
    en: 'bit7 (0x80) warningIndicatorRequested: warning indicator requested',
  },
];

export function decodeIso14229DtcStatusBits(statusByte: number): DtcStatusBit[] {
  return ISO_14229_DTC_STATUS_BITS.filter((def) => (statusByte & def.mask) !== 0);
}

export function decodePrintableAsciiFromHex(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const clean = hex.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  let out = '';
  for (let i = 0; i < clean.length; i += 2) {
    const code = Number.parseInt(clean.slice(i, i + 2), 16);
    if (code < 0x20 || code > 0x7e) return null;
    out += String.fromCharCode(code);
  }
  return out.length >= 2 ? out : null;
}

export function isAllZeroHex(hex: string | null | undefined): boolean {
  if (!hex) return false;
  const clean = hex.replace(/\s+/g, '');
  return clean.length > 0 && /^0+$/.test(clean);
}
