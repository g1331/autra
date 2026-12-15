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

export type SnapshotDidCatalogEntry = {
  did: number;
  name: string;
  byteLength: number | null;
};

export type SnapshotEventCatalogEntry = {
  dtc: number;
  name: string;
  freezeFrameDids?: readonly {
    did: number;
    name: string;
    byteLength: number;
  }[];
};

export type SnapshotDecodeCatalog = {
  dids?: readonly SnapshotDidCatalogEntry[];
  dem?: {
    events: readonly SnapshotEventCatalogEntry[];
  } | null;
};

export type SnapshotDidItemDecoded = {
  did: number;
  didHex: string;
  name: string | null;
  dataHex: string;
  byteLength: number;
  decodedU32: number | null;
};

export type SnapshotRecordDecoded = {
  recordNumber: number;
  recordHex: string;
  didCount: number;
  dids: SnapshotDidItemDecoded[];
};

export type DtcSnapshotDecoded = {
  dtc: number;
  dtcHex: string;
  statusByte: number;
  eventName: string | null;
  requestedRecordNumber: number | null;
  records: SnapshotRecordDecoded[];
  parseError: string | null;
};

export type FormattedFreezeFrameValue = {
  rawHex: string;
  byteCount: number;
  primary: string;
  secondary: string | null;
  ascii: string | null;
};

function parseHexBytesStrict(hex: string | null | undefined): number[] | null {
  if (!hex) return null;
  const clean = hex.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    out.push(Number.parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

function formatHexBytes(bytes: readonly number[]): string {
  return bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

export function formatDtcBytesHex(dtc: number): string {
  const b0 = (dtc >> 16) & 0xff;
  const b1 = (dtc >> 8) & 0xff;
  const b2 = dtc & 0xff;
  return formatHexBytes([b0, b1, b2]);
}

export function buildUds1904RequestHex(dtc: number, recordNumber: number): string {
  const rec = (recordNumber & 0xff).toString(16).toUpperCase().padStart(2, '0');
  return `19 04 ${formatDtcBytesHex(dtc)} ${rec}`;
}

export function isUds1904Exchange(item: {
  serviceId: number;
  dtcSubfunction?: number | null;
  requestHex?: string | null;
}): boolean {
  if (item.dtcSubfunction === 0x04) return true;
  if (item.serviceId !== 0x19) return false;
  const req = parseHexBytesStrict(item.requestHex);
  return Boolean(req && req.length >= 2 && req[0] === 0x19 && (req[1]! & 0x7f) === 0x04);
}

export function formatFreezeFrameDidValue(dataHex: string): FormattedFreezeFrameValue {
  const bytes = parseHexBytesStrict(dataHex);
  if (!bytes || bytes.length === 0) {
    return {
      rawHex: dataHex.trim(),
      byteCount: 0,
      primary: '—',
      secondary: null,
      ascii: null,
    };
  }
  const rawHex = formatHexBytes(bytes);
  const ascii = decodePrintableAsciiFromHex(rawHex);
  const byteCount = bytes.length;

  if (byteCount === 1) {
    const u8 = bytes[0]!;
    const i8 = u8 >= 0x80 ? u8 - 0x100 : u8;
    const secondary = i8 < 0 ? `uint8 · int8 ${i8}` : 'uint8';
    return { rawHex, byteCount, primary: `${u8}`, secondary, ascii };
  }
  if (byteCount === 2) {
    const u16 = (bytes[0]! << 8) | bytes[1]!;
    const i16 = u16 >= 0x8000 ? u16 - 0x10000 : u16;
    const parts = [`uint16 · 0x${u16.toString(16).toUpperCase().padStart(4, '0')}`];
    if (i16 < 0) parts.push(`int16 ${i16}`);
    if (ascii) parts.push(`"${ascii}"`);
    return { rawHex, byteCount, primary: `${u16}`, secondary: parts.join(' · '), ascii };
  }
  if (byteCount === 3) {
    const u24 = (bytes[0]! << 16) | (bytes[1]! << 8) | bytes[2]!;
    const parts = [`uint24 · 0x${u24.toString(16).toUpperCase().padStart(6, '0')}`];
    if (ascii) parts.push(`"${ascii}"`);
    return { rawHex, byteCount, primary: `${u24}`, secondary: parts.join(' · '), ascii };
  }
  if (byteCount === 4) {
    const u32 = ((bytes[0]! << 24) >>> 0) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!;
    const i32 = u32 | 0;
    const parts = [`uint32 · 0x${u32.toString(16).toUpperCase().padStart(8, '0')}`];
    if (i32 < 0) parts.push(`int32 ${i32}`);
    if (ascii) parts.push(`"${ascii}"`);
    return { rawHex, byteCount, primary: `${u32}`, secondary: parts.join(' · '), ascii };
  }
  if (ascii) {
    return { rawHex, byteCount, primary: `"${ascii}"`, secondary: `ASCII · ${byteCount} B`, ascii };
  }
  return { rawHex, byteCount, primary: `${byteCount} B`, secondary: 'UINT8_N', ascii: null };
}

function lookupSnapshotDidMeta(
  did: number,
  matchedEvent: SnapshotEventCatalogEntry | undefined,
  catalog: SnapshotDecodeCatalog | null | undefined,
): { name: string | null; byteLength: number | null } {
  const fromEvent = matchedEvent?.freezeFrameDids?.find((entry) => entry.did === did);
  if (fromEvent) {
    return { name: fromEvent.name, byteLength: fromEvent.byteLength };
  }
  if (catalog?.dem?.events) {
    for (const ev of catalog.dem.events) {
      const hit = ev.freezeFrameDids?.find((entry) => entry.did === did);
      if (hit) return { name: hit.name, byteLength: hit.byteLength };
    }
  }
  const fromDcm = catalog?.dids?.find((entry) => entry.did === did);
  if (fromDcm) {
    return { name: fromDcm.name, byteLength: fromDcm.byteLength };
  }
  return { name: null, byteLength: null };
}

export function parseUds1904SnapshotResponse(
  responseHex: string | null | undefined,
  requestHex?: string | null,
  catalog?: SnapshotDecodeCatalog | null,
): DtcSnapshotDecoded | null {
  const resp = parseHexBytesStrict(responseHex);
  if (!resp || resp.length < 6 || resp[0] !== 0x59 || resp[1] !== 0x04) {
    return null;
  }
  const dtc = ((resp[2]! << 16) | (resp[3]! << 8) | resp[4]!) >>> 0;
  const dtcHex = `0x${dtc.toString(16).toUpperCase().padStart(6, '0')}`;
  const statusByte = resp[5]!;
  const matchedEvent = catalog?.dem?.events.find((ev) => ev.dtc === dtc);
  const req = parseHexBytesStrict(requestHex);
  const requestedRecordNumber =
    req && req.length >= 6 && req[0] === 0x19 && (req[1]! & 0x7f) === 0x04 ? req[5]! : null;

  const records: SnapshotRecordDecoded[] = [];
  let parseError: string | null = null;
  let cursor = 6;

  while (cursor < resp.length) {
    if (cursor + 2 > resp.length) {
      parseError = 'truncated_record_header';
      break;
    }
    const recordNumber = resp[cursor]!;
    const didCount = resp[cursor + 1]!;
    cursor += 2;

    const dids: SnapshotDidItemDecoded[] = [];
    let failed = false;
    for (let i = 0; i < didCount; i += 1) {
      if (cursor + 2 > resp.length) {
        parseError = 'truncated_did_header';
        failed = true;
        break;
      }
      const did = (resp[cursor]! << 8) | resp[cursor + 1]!;
      const didHex = `0x${did.toString(16).toUpperCase().padStart(4, '0')}`;
      cursor += 2;
      const meta = lookupSnapshotDidMeta(did, matchedEvent, catalog);
      let dataLen: number;
      if (meta.byteLength != null) {
        dataLen = meta.byteLength;
      } else if (i + 1 === didCount) {
        dataLen = Math.max(0, resp.length - cursor);
      } else {
        parseError = `unknown_did_length:${didHex}`;
        failed = true;
        break;
      }
      if (cursor + dataLen > resp.length) {
        parseError = `truncated_did_data:${didHex}`;
        failed = true;
        break;
      }
      const slice = resp.slice(cursor, cursor + dataLen);
      cursor += dataLen;
      let decodedU32: number | null = null;
      if (slice.length === 1) decodedU32 = slice[0]!;
      else if (slice.length === 2) decodedU32 = (slice[0]! << 8) | slice[1]!;
      else if (slice.length === 4) {
        decodedU32 = ((slice[0]! << 24) >>> 0) | (slice[1]! << 16) | (slice[2]! << 8) | slice[3]!;
      }
      dids.push({
        did,
        didHex,
        name: meta.name,
        dataHex: formatHexBytes(slice),
        byteLength: slice.length,
        decodedU32,
      });
    }
    records.push({
      recordNumber,
      recordHex: `0x${recordNumber.toString(16).toUpperCase().padStart(2, '0')}`,
      didCount,
      dids,
    });
    if (failed) break;
  }

  return {
    dtc,
    dtcHex,
    statusByte,
    eventName: matchedEvent?.name ?? null,
    requestedRecordNumber,
    records,
    parseError,
  };
}

export function resolveUdsSnapshotView(
  item: {
    status: string;
    responseSid?: number | null;
    responseHex?: string | null;
    requestHex?: string | null;
    dtcSnapshot?: DtcSnapshotDecoded | null;
  },
  catalog?: SnapshotDecodeCatalog | null,
): DtcSnapshotDecoded | null {
  if (item.dtcSnapshot) {
    if (!catalog) return item.dtcSnapshot;
    const matchedEvent = catalog.dem?.events.find((ev) => ev.dtc === item.dtcSnapshot!.dtc);
    return {
      ...item.dtcSnapshot,
      eventName: item.dtcSnapshot.eventName ?? matchedEvent?.name ?? null,
      records: item.dtcSnapshot.records.map((rec) => ({
        ...rec,
        dids: rec.dids.map((didItem) => ({
          ...didItem,
          name: didItem.name ?? lookupSnapshotDidMeta(didItem.did, matchedEvent, catalog).name,
        })),
      })),
    };
  }
  if (item.status === 'positive' && item.responseSid === 0x59) {
    return parseUds1904SnapshotResponse(item.responseHex, item.requestHex, catalog);
  }
  return null;
}
