export type SignalValueDescription = {
  value: number;
  description: string;
};

export type SignalScalingMeta = {
  factor: string;
  offset: string;
  unit: string;
  min?: string;
  max?: string;
  signalName?: string;
  comment?: string;
  valueDescriptions?: readonly SignalValueDescription[];
};

export type FrameDbcMeta = {
  comment?: string;
  messageName?: string;
  sourceId?: string;
};

/** Formats read-only physical scaling metadata (e.g. `×0.125 + 0 km/h · raw`). */
export function formatSignalScaling(meta: SignalScalingMeta | null | undefined): string {
  if (meta) {
    const factor = meta.factor.trim() || '1';
    const rawOffset = meta.offset.trim() || '0';
    const offsetPart = rawOffset.startsWith('-') ? `- ${rawOffset.slice(1)}` : `+ ${rawOffset}`;
    const unit = meta.unit.trim();
    return `×${factor} ${offsetPart}${unit ? ` ${unit}` : ''} · raw`;
  }
  return '1 · raw';
}

function parseValueTableJson(raw: string | undefined): SignalValueDescription[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: SignalValueDescription[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as { value?: unknown }).value === 'number' &&
        Number.isFinite((item as { value: number }).value) &&
        typeof (item as { description?: unknown }).description === 'string'
      ) {
        entries.push({
          value: (item as { value: number }).value,
          description: (item as { description: string }).description,
        });
      }
    }
    entries.sort((a, b) => a.value - b.value);
    return entries;
  } catch {
    return [];
  }
}

const XML_NS_URI = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS_URI = 'http://www.w3.org/2000/xmlns/';
const XML_DECL_BODY_RE =
  /^[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(?:"1\.[0-9]+"|'1\.[0-9]+')(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(?:"[A-Za-z][A-Za-z0-9._-]*"|'[A-Za-z][A-Za-z0-9._-]*'))?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \t\r\n]*$/;

// Bit 1 = ASCII NCNameStartChar, Bit 2 = ASCII NCNameChar, Bit 4 = XML whitespace.
const ASCII_CHAR_FLAGS = new Uint8Array(128);
for (let c = 0x41; c <= 0x5a; c += 1) ASCII_CHAR_FLAGS[c] = 3; // A-Z
for (let c = 0x61; c <= 0x7a; c += 1) ASCII_CHAR_FLAGS[c] = 3; // a-z
for (let c = 0x30; c <= 0x39; c += 1) ASCII_CHAR_FLAGS[c] = 2; // 0-9
ASCII_CHAR_FLAGS[0x5f] = 3; // _
ASCII_CHAR_FLAGS[0x2d] = 2; // -
ASCII_CHAR_FLAGS[0x2e] = 2; // .
ASCII_CHAR_FLAGS[0x20] = 4; // ' '
ASCII_CHAR_FLAGS[0x09] = 4; // '\t'
ASCII_CHAR_FLAGS[0x0a] = 4; // '\n'
ASCII_CHAR_FLAGS[0x0d] = 4; // '\r'

function isXmlWhitespace(code: number): boolean {
  return code < 128 && (ASCII_CHAR_FLAGS[code] & 4) !== 0;
}

/** XML 1.0 Fifth Edition §2.2 `Char` production (rejects surrogates, C0 controls, FFFE/FFFF). */
function isXmlChar(cp: number): boolean {
  return (
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0d ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

/** XML Namespaces 1.0 `NCNameStartChar` (`NameStartChar - ':'`) for non-ASCII code points. */
function isNonAsciiNcNameStartChar(cp: number): boolean {
  return (
    (cp >= 0xc0 && cp <= 0xd6) ||
    (cp >= 0xd8 && cp <= 0xf6) ||
    (cp >= 0xf8 && cp <= 0x2ff) ||
    (cp >= 0x370 && cp <= 0x37d) ||
    (cp >= 0x37f && cp <= 0x1fff) ||
    cp === 0x200c ||
    cp === 0x200d ||
    (cp >= 0x2070 && cp <= 0x218f) ||
    (cp >= 0x2c00 && cp <= 0x2fef) ||
    (cp >= 0x3001 && cp <= 0xd7ff) ||
    (cp >= 0xf900 && cp <= 0xfdcf) ||
    (cp >= 0xfdf0 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0xeffff)
  );
}

/** XML Namespaces 1.0 `NCNameChar` (`NameChar - ':'`) for non-ASCII code points. */
function isNonAsciiNcNameChar(cp: number): boolean {
  return (
    cp === 0xb7 ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    cp === 0x203f ||
    cp === 0x2040 ||
    isNonAsciiNcNameStartChar(cp)
  );
}

function scanNcName(xml: string, start: number, len: number): number {
  if (start >= len) return -1;
  const c0 = xml.charCodeAt(start);
  let pos: number;
  if (c0 < 128) {
    if ((ASCII_CHAR_FLAGS[c0] & 1) === 0) return -1;
    pos = start + 1;
  } else {
    const first = xml.codePointAt(start)!;
    if (!isNonAsciiNcNameStartChar(first)) return -1;
    pos = start + (first > 0xffff ? 2 : 1);
  }
  while (pos < len) {
    const c = xml.charCodeAt(pos);
    if (c < 128) {
      if ((ASCII_CHAR_FLAGS[c] & 2) === 0) break;
      pos += 1;
    } else {
      const cp = xml.codePointAt(pos)!;
      if (!isNonAsciiNcNameChar(cp)) break;
      pos += cp > 0xffff ? 2 : 1;
    }
  }
  return pos;
}

/** Written synchronously by `scanQName` to avoid per-tag/per-attribute object allocation. */
let lastQNameColon = -1;

/** Scans an XML Namespaces 1.0 `QName` (`NCName (':' NCName)?`), returning end index or `-1`. */
function scanQName(xml: string, start: number, len: number): number {
  const firstEnd = scanNcName(xml, start, len);
  if (firstEnd < 0) {
    lastQNameColon = -1;
    return -1;
  }
  if (firstEnd < len && xml.charCodeAt(firstEnd) === 58 /* ':' */) {
    const secondEnd = scanNcName(xml, firstEnd + 1, len);
    if (secondEnd < 0 || (secondEnd < len && xml.charCodeAt(secondEnd) === 58) /* ':' */) {
      lastQNameColon = -1;
      return -1;
    }
    lastQNameColon = firstEnd;
    return secondEnd;
  }
  lastQNameColon = -1;
  return firstEnd;
}

function validateXmlChars(xml: string, start: number, end: number): boolean {
  let i = start;
  while (i < end) {
    const code = xml.charCodeAt(i);
    if (code >= 0x20 && code <= 0xd7ff) {
      i += 1;
      continue;
    }
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      i += 1;
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= end) return false;
      const low = xml.charCodeAt(i + 1);
      if (low < 0xdc00 || low > 0xdfff) return false;
      i += 2;
      continue;
    }
    if (code >= 0xe000 && code <= 0xfffd) {
      i += 1;
      continue;
    }
    return false;
  }
  return true;
}

function parseNumericCharRef(xml: string, start: number, end: number): number {
  if (start >= end) return -1;
  if (xml.charCodeAt(start) === 120 /* 'x' */) {
    let i = start + 1;
    if (i >= end) return -1;
    let cp = 0;
    while (i < end) {
      const c = xml.charCodeAt(i);
      let digit: number;
      if (c >= 48 && c <= 57) digit = c - 48;
      else if (c >= 65 && c <= 70) digit = c - 55;
      else if (c >= 97 && c <= 102) digit = c - 87;
      else return -1;
      cp = cp * 16 + digit;
      if (cp > 0x10ffff) return -1;
      i += 1;
    }
    return isXmlChar(cp) ? cp : -1;
  }
  let i = start;
  let cp = 0;
  while (i < end) {
    const c = xml.charCodeAt(i);
    if (c < 48 || c > 57) return -1;
    cp = cp * 10 + (c - 48);
    if (cp > 0x10ffff) return -1;
    i += 1;
  }
  return isXmlChar(cp) ? cp : -1;
}

function decodeXmlEntityAt(
  xml: string,
  ampPos: number,
  limit: number,
): { value: string; next: number } | null {
  const semi = xml.indexOf(';', ampPos + 1);
  if (semi < 0 || semi >= limit) return null;
  const start = ampPos + 1;
  const len = semi - start;
  if (len === 0) return null;
  if (xml.charCodeAt(start) === 35 /* '#' */) {
    const cp = parseNumericCharRef(xml, start + 1, semi);
    if (cp < 0) return null;
    return { value: String.fromCodePoint(cp), next: semi + 1 };
  }
  const name = xml.slice(start, semi);
  if (name === 'amp') return { value: '&', next: semi + 1 };
  if (name === 'lt') return { value: '<', next: semi + 1 };
  if (name === 'gt') return { value: '>', next: semi + 1 };
  if (name === 'quot') return { value: '"', next: semi + 1 };
  if (name === 'apos') return { value: "'", next: semi + 1 };
  return null;
}

/** Fast zero-allocation validator for non-captured XML text / attribute values. */
function validateXmlTextFast(xml: string, start: number, end: number, isAttr: boolean): boolean {
  let i = start;
  while (i < end) {
    const code = xml.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      if (code === 38 /* '&' */) {
        const decoded = decodeXmlEntityAt(xml, i, end);
        if (!decoded) return false;
        i = decoded.next;
        continue;
      }
      if (!isAttr && code === 93 /* ']' */) {
        if (
          i + 2 < end &&
          xml.charCodeAt(i + 1) === 93 /* ']' */ &&
          xml.charCodeAt(i + 2) === 62 /* '>' */
        ) {
          return false;
        }
      }
      i += 1;
      continue;
    }
    if (code === 0x0a || code === 0x09 || code === 0x0d) {
      i += 1;
      continue;
    }
    if (code >= 0x7f && code <= 0xd7ff) {
      i += 1;
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= end) return false;
      const low = xml.charCodeAt(i + 1);
      if (low < 0xdc00 || low > 0xdfff) return false;
      i += 2;
      continue;
    }
    if (code >= 0xe000 && code <= 0xfffd) {
      i += 1;
      continue;
    }
    return false;
  }
  return true;
}

/**
 * Strictly validates XML 1.0 character data or attribute value text, checking:
 * - all characters match XML 1.0 `Char` (no lone surrogates or illegal control chars),
 * - no `]]>` in character data (XML 1.0 §2.4),
 * - every `&...;` is a valid predefined entity or valid XML 1.0 numeric char ref,
 * - line endings normalize (`\r\n` / `\r` -> `\n`), and literal whitespace in attributes
 *   normalizes to `' '` per XML 1.0 §3.3.3.
 *
 * Returns `null` when malformed, `''` when valid and `needOutput === false`, or the
 * decoded string when `needOutput === true`.
 */
function processXmlText(
  xml: string,
  start: number,
  end: number,
  isAttr: boolean,
  needOutput: boolean,
): string | null {
  if (!needOutput) {
    return validateXmlTextFast(xml, start, end, isAttr) ? '' : null;
  }
  let out = '';
  let segStart = start;
  let i = start;
  while (i < end) {
    const code = xml.charCodeAt(i);
    if (code === 38 /* '&' */) {
      const decoded = decodeXmlEntityAt(xml, i, end);
      if (!decoded) return null;
      if (needOutput) {
        if (i > segStart) out += xml.slice(segStart, i);
        out += decoded.value;
      }
      i = decoded.next;
      segStart = i;
      continue;
    }
    if (code === 13 /* '\r' */) {
      if (needOutput) {
        if (i > segStart) out += xml.slice(segStart, i);
        out += isAttr ? ' ' : '\n';
      }
      i += i + 1 < end && xml.charCodeAt(i + 1) === 10 ? 2 : 1;
      segStart = i;
      continue;
    }
    if (isAttr && (code === 10 /* '\n' */ || code === 9) /* '\t' */) {
      if (needOutput) {
        if (i > segStart) out += xml.slice(segStart, i);
        out += ' ';
      }
      i += 1;
      segStart = i;
      continue;
    }
    if (!isAttr && code === 93 /* ']' */) {
      if (
        i + 2 < end &&
        xml.charCodeAt(i + 1) === 93 /* ']' */ &&
        xml.charCodeAt(i + 2) === 62 /* '>' */
      ) {
        return null;
      }
      i += 1;
      continue;
    }
    if (code >= 0x20 && code <= 0xd7ff) {
      i += 1;
      continue;
    }
    if (code === 0x09 || code === 0x0a) {
      i += 1;
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= end) return null;
      const low = xml.charCodeAt(i + 1);
      if (low < 0xdc00 || low > 0xdfff) return null;
      i += 2;
      continue;
    }
    if (code >= 0xe000 && code <= 0xfffd) {
      i += 1;
      continue;
    }
    return null;
  }
  if (!needOutput) return '';
  if (segStart === start) return xml.slice(start, end);
  if (end > segStart) out += xml.slice(segStart, end);
  return out;
}

function normalizeCdataText(
  xml: string,
  start: number,
  end: number,
  needOutput: boolean,
): string | null {
  if (!validateXmlChars(xml, start, end)) return null;
  if (!needOutput) return '';
  const slice = xml.slice(start, end);
  return slice.includes('\r') ? slice.replace(/\r\n?/g, '\n') : slice;
}

function isOnlyXmlWhitespace(xml: string, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    if (!isXmlWhitespace(xml.charCodeAt(i))) return false;
  }
  return true;
}

function skipXmlWhitespace(xml: string, pos: number, len: number): number {
  let cursor = pos;
  while (cursor < len && isXmlWhitespace(xml.charCodeAt(cursor))) cursor += 1;
  return cursor;
}

/** XML 1.0 Fifth Edition §2.3 `PubidChar`. */
function isPubidChar(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x0a ||
    code === 0x0d ||
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x2d || // -
    code === 0x27 || // '
    code === 0x28 || // (
    code === 0x29 || // )
    code === 0x2b || // +
    code === 0x2c || // ,
    code === 0x2e || // .
    code === 0x2f || // /
    code === 0x3a || // :
    code === 0x3d || // =
    code === 0x3f || // ?
    code === 0x3b || // ;
    code === 0x21 || // !
    code === 0x2a || // *
    code === 0x23 || // #
    code === 0x40 || // @
    code === 0x24 || // $
    code === 0x5f || // _
    code === 0x25 // %
  );
}

function scanDoctypeQuotedLiteral(
  xml: string,
  pos: number,
  len: number,
  pubidOnly: boolean,
): number {
  if (pos >= len) return -1;
  const quote = xml.charCodeAt(pos);
  if (quote !== 34 /* '"' */ && quote !== 39 /* "'" */) return -1;
  const close = xml.indexOf(quote === 34 ? '"' : "'", pos + 1);
  if (close < 0) return -1;
  if (pubidOnly) {
    for (let i = pos + 1; i < close; i += 1) {
      if (!isPubidChar(xml.charCodeAt(i))) return -1;
    }
  } else if (!validateXmlChars(xml, pos + 1, close)) {
    return -1;
  }
  return close + 1;
}

function scanDoctypeSubsetComment(xml: string, pos: number, len: number): number {
  const dashDash = xml.indexOf('--', pos + 4);
  if (
    dashDash < 0 ||
    dashDash + 2 >= len ||
    xml.charCodeAt(dashDash + 2) !== 62 /* '>' */ ||
    !validateXmlChars(xml, pos + 4, dashDash)
  ) {
    return -1;
  }
  return dashDash + 3;
}

function scanDoctypeSubsetPi(xml: string, pos: number): number {
  const end = xml.indexOf('?>', pos + 2);
  if (end < 0) return -1;
  const targetEnd = scanNcName(xml, pos + 2, end);
  if (targetEnd < 0) return -1;
  if (targetEnd < end && !isXmlWhitespace(xml.charCodeAt(targetEnd))) return -1;
  if (!validateXmlChars(xml, targetEnd, end)) return -1;
  if (xml.slice(pos + 2, targetEnd).toLowerCase() === 'xml') return -1;
  return end + 2;
}

function scanDoctypeMarkupDecl(xml: string, start: number, len: number): number {
  let kind: 'ELEMENT' | 'ATTLIST' | 'ENTITY' | 'NOTATION';
  let pos: number;
  if (xml.startsWith('<!ELEMENT', start)) {
    kind = 'ELEMENT';
    pos = start + 9;
  } else if (xml.startsWith('<!ATTLIST', start)) {
    kind = 'ATTLIST';
    pos = start + 9;
  } else if (xml.startsWith('<!ENTITY', start)) {
    kind = 'ENTITY';
    pos = start + 8;
  } else if (xml.startsWith('<!NOTATION', start)) {
    kind = 'NOTATION';
    pos = start + 10;
  } else {
    return -1;
  }

  if (pos >= len || !isXmlWhitespace(xml.charCodeAt(pos))) return -1;
  pos = skipXmlWhitespace(xml, pos, len);
  if (kind === 'ENTITY' && pos < len && xml.charCodeAt(pos) === 37 /* '%' */) {
    pos += 1;
    if (pos >= len || !isXmlWhitespace(xml.charCodeAt(pos))) return -1;
    pos = skipXmlWhitespace(xml, pos, len);
  }
  const nameEnd =
    kind === 'ELEMENT' || kind === 'ATTLIST' ? scanQName(xml, pos, len) : scanNcName(xml, pos, len);
  if (nameEnd < 0) return -1;
  pos = nameEnd;

  const afterNameWs = skipXmlWhitespace(xml, pos, len);
  const sawSpaceAfterName = afterNameWs > pos;
  pos = afterNameWs;

  if (kind === 'ATTLIST') {
    if (pos < len && xml.charCodeAt(pos) === 62 /* '>' */) return pos + 1;
    if (!sawSpaceAfterName) return -1;
  } else if (!sawSpaceAfterName) {
    return -1;
  }

  let sawBodyToken = false;
  while (pos < len) {
    const ch = xml.charCodeAt(pos);
    if (ch === 62 /* '>' */) {
      return kind === 'ATTLIST' || sawBodyToken ? pos + 1 : -1;
    }
    if (ch === 34 /* '"' */ || ch === 39 /* "'" */) {
      if (kind === 'ELEMENT') return -1;
      const close = xml.indexOf(ch === 34 ? '"' : "'", pos + 1);
      if (close < 0 || !validateXmlChars(xml, pos + 1, close)) return -1;
      if (kind === 'ATTLIST') {
        const ltInVal = xml.indexOf('<', pos + 1);
        if (ltInVal >= 0 && ltInVal < close) return -1;
      }
      sawBodyToken = true;
      pos = close + 1;
      continue;
    }
    if (ch === 60 /* '<' */ || ch === 91 /* '[' */ || ch === 93 /* ']' */) {
      return -1;
    }
    if (ch >= 0xd800 && ch <= 0xdbff) {
      if (pos + 1 >= len) return -1;
      const low = xml.charCodeAt(pos + 1);
      if (low < 0xdc00 || low > 0xdfff) return -1;
      sawBodyToken = true;
      pos += 2;
      continue;
    }
    if (!isXmlChar(ch)) return -1;
    if (!isXmlWhitespace(ch)) sawBodyToken = true;
    pos += 1;
  }
  return -1;
}

/**
 * Strictly scans an XML 1.0 Fifth Edition §2.8 `doctypedecl` starting at `start` (`<`),
 * validating root `Name`, optional `ExternalID` (`SYSTEM` / `PUBLIC`), and optional
 * `[ intSubset ]` (comments, PIs, `%Name;`, and `<!ELEMENT|ATTLIST|ENTITY|NOTATION>`).
 */
function scanDoctypeEnd(xml: string, start: number, len: number): number {
  let pos = start + 9; // after '<!DOCTYPE'
  if (pos >= len || !isXmlWhitespace(xml.charCodeAt(pos))) return -1;
  pos = skipXmlWhitespace(xml, pos, len);
  const nameEnd = scanQName(xml, pos, len);
  if (nameEnd < 0) return -1;
  pos = nameEnd;

  const afterNameWs = skipXmlWhitespace(xml, pos, len);
  const sawSpaceAfterName = afterNameWs > pos;
  pos = afterNameWs;

  if (sawSpaceAfterName && pos < len) {
    if (xml.startsWith('SYSTEM', pos)) {
      pos += 6;
      if (pos >= len || !isXmlWhitespace(xml.charCodeAt(pos))) return -1;
      pos = skipXmlWhitespace(xml, pos, len);
      pos = scanDoctypeQuotedLiteral(xml, pos, len, false);
      if (pos < 0) return -1;
      pos = skipXmlWhitespace(xml, pos, len);
    } else if (xml.startsWith('PUBLIC', pos)) {
      pos += 6;
      if (pos >= len || !isXmlWhitespace(xml.charCodeAt(pos))) return -1;
      pos = skipXmlWhitespace(xml, pos, len);
      pos = scanDoctypeQuotedLiteral(xml, pos, len, true);
      if (pos < 0) return -1;
      if (pos >= len || !isXmlWhitespace(xml.charCodeAt(pos))) return -1;
      pos = skipXmlWhitespace(xml, pos, len);
      pos = scanDoctypeQuotedLiteral(xml, pos, len, false);
      if (pos < 0) return -1;
      pos = skipXmlWhitespace(xml, pos, len);
    }
  }

  if (pos < len && xml.charCodeAt(pos) === 91 /* '[' */) {
    pos += 1;
    let closedSubset = false;
    while (pos < len) {
      pos = skipXmlWhitespace(xml, pos, len);
      if (pos >= len) return -1;
      const ch = xml.charCodeAt(pos);
      if (ch === 93 /* ']' */) {
        closedSubset = true;
        pos += 1;
        break;
      }
      if (ch === 37 /* '%' */) {
        const peEnd = scanNcName(xml, pos + 1, len);
        if (peEnd < 0 || peEnd >= len || xml.charCodeAt(peEnd) !== 59 /* ';' */) return -1;
        pos = peEnd + 1;
        continue;
      }
      if (ch === 60 /* '<' */) {
        if (xml.startsWith('<!--', pos)) {
          pos = scanDoctypeSubsetComment(xml, pos, len);
        } else if (xml.startsWith('<?', pos)) {
          pos = scanDoctypeSubsetPi(xml, pos);
        } else {
          pos = scanDoctypeMarkupDecl(xml, pos, len);
        }
        if (pos < 0) return -1;
        continue;
      }
      return -1;
    }
    if (!closedSubset) return -1;
    pos = skipXmlWhitespace(xml, pos, len);
  }

  if (pos >= len || xml.charCodeAt(pos) !== 62 /* '>' */) return -1;
  return pos;
}

export type ParsedDbcExtractMetadata = {
  signals: Map<string, SignalScalingMeta>;
  frames: Map<string, FrameDbcMeta>;
  /** Exact canonical `<I-SIGNAL>` AUTOSAR path -> metadata (never short-name aliases). */
  signalsByPath: Map<string, SignalScalingMeta>;
  /** Exact `<I-SIGNAL-I-PDU>/<I-SIGNAL-TO-I-PDU-MAPPING>` path -> unique `<I-SIGNAL>` path. */
  iSignalPathByMappingPath: Map<string, string>;
};

export type ParsedDbcSourceIdIndex = {
  clusterShortBySourceId: Map<string, string>;
  frameShortBySourceId: Map<string, string>;
  signalShortBySourceId: Map<string, string>;
};

type NsScope = {
  depth: number;
  bindings: Map<string, string>;
};

type ScannerState = {
  xml: string;
  len: number;
  docStart: number;
  pos: number;
  rootState: 'before' | 'inside' | 'after';
  sawDoctype: boolean;
  failed: boolean;
  collectSourceIds: boolean;
  tagStack: string[];
  nsStack: NsScope[];
  pkgStack: { depth: number; name: string }[];
  activeItem: {
    kind: 'CAN-CLUSTER' | 'I-SIGNAL' | 'CAN-FRAME';
    depth: number;
    shortName: string;
    dbcSdgDepth: number;
    foundDbcSdg: boolean;
    values: Map<string, string> | null;
  } | null;
  activeIPdu: {
    depth: number;
    shortName: string;
  } | null;
  activeSignalMapping: {
    depth: number;
    shortName: string;
    iSignalRef: string;
    iSignalRefCount: number;
  } | null;
  captureMode:
    'pkg-name' | 'item-name' | 'sd' | 'ipdu-name' | 'mapping-name' | 'mapping-isig-ref' | null;
  captureDepth: number;
  captureSdGid: string;
  captureText: string;
  signals: Map<string, SignalScalingMeta>;
  frames: Map<string, FrameDbcMeta>;
  signalsByPath: Map<string, SignalScalingMeta>;
  iSignalPathByMappingPath: Map<string, string>;
  conflictedMappingPaths: Set<string>;
  clusterShortBySourceId: Map<string, string>;
  frameShortBySourceId: Map<string, string>;
  signalShortBySourceId: Map<string, string>;
};

function emptyParsedDbcExtractMetadata(): ParsedDbcExtractMetadata {
  return {
    signals: new Map(),
    frames: new Map(),
    signalsByPath: new Map(),
    iSignalPathByMappingPath: new Map(),
  };
}

function createScannerState(xml: string, collectSourceIds = false): ScannerState {
  const docStart = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  return {
    xml,
    len: xml.length,
    docStart,
    pos: docStart,
    rootState: 'before',
    sawDoctype: false,
    failed: false,
    collectSourceIds,
    tagStack: [],
    nsStack: [],
    pkgStack: [],
    activeItem: null,
    activeIPdu: null,
    activeSignalMapping: null,
    captureMode: null,
    captureDepth: -1,
    captureSdGid: '',
    captureText: '',
    signals: new Map(),
    frames: new Map(),
    signalsByPath: new Map(),
    iSignalPathByMappingPath: new Map(),
    conflictedMappingPaths: new Set(),
    clusterShortBySourceId: new Map(),
    frameShortBySourceId: new Map(),
    signalShortBySourceId: new Map(),
  };
}

function resolvePrefixUri(state: ScannerState, prefix: string): string | null {
  if (prefix === 'xml') return XML_NS_URI;
  for (let i = state.nsStack.length - 1; i >= 0; i -= 1) {
    const uri = state.nsStack[i].bindings.get(prefix);
    if (uri !== undefined) return uri;
  }
  return null;
}

function localTagName(rawName: string): string {
  const colon = rawName.indexOf(':');
  return colon >= 0 ? rawName.slice(colon + 1) : rawName;
}

function stepScanner(state: ScannerState, maxTags: number): boolean {
  const { xml, len, tagStack, nsStack, pkgStack, signals, frames } = state;
  let tagsProcessed = 0;

  while (state.pos < len && tagsProcessed < maxTags) {
    const lt = xml.indexOf('<', state.pos);
    const textEnd = lt < 0 ? len : lt;

    if (textEnd > state.pos) {
      if (state.rootState !== 'inside') {
        if (!isOnlyXmlWhitespace(xml, state.pos, textEnd)) {
          state.failed = true;
          return true;
        }
      } else {
        const capturing = state.captureMode !== null;
        const processed = processXmlText(xml, state.pos, textEnd, false, capturing);
        if (processed === null) {
          state.failed = true;
          return true;
        }
        if (capturing) state.captureText += processed;
      }
    }

    if (lt < 0) {
      state.pos = len;
      break;
    }
    if (lt + 1 >= len) {
      state.failed = true;
      return true;
    }
    tagsProcessed += 1;

    const nextChar = xml.charCodeAt(lt + 1);
    if (nextChar === 33 /* '!' */) {
      if (xml.startsWith('<!--', lt)) {
        // XML 1.0 §2.5 forbids `--` inside comment body and `--->` termination.
        const dashDash = xml.indexOf('--', lt + 4);
        if (
          dashDash < 0 ||
          dashDash + 2 >= len ||
          xml.charCodeAt(dashDash + 2) !== 62 /* '>' */ ||
          !validateXmlChars(xml, lt + 4, dashDash)
        ) {
          state.failed = true;
          return true;
        }
        state.pos = dashDash + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', lt)) {
        if (state.rootState !== 'inside') {
          state.failed = true;
          return true;
        }
        const end = xml.indexOf(']]>', lt + 9);
        if (end < 0) {
          state.failed = true;
          return true;
        }
        const capturing = state.captureMode !== null;
        // CDATA content is literal character data and MUST NOT decode XML entities.
        const rawCdata = normalizeCdataText(xml, lt + 9, end, capturing);
        if (rawCdata === null) {
          state.failed = true;
          return true;
        }
        if (capturing) state.captureText += rawCdata;
        state.pos = end + 3;
        continue;
      }
      if (xml.startsWith('<!DOCTYPE', lt)) {
        if (state.rootState !== 'before' || state.sawDoctype) {
          state.failed = true;
          return true;
        }
        state.sawDoctype = true;
        const end = scanDoctypeEnd(xml, lt, len);
        if (end < 0) {
          state.failed = true;
          return true;
        }
        state.pos = end + 1;
        continue;
      }
      state.failed = true;
      return true;
    }

    if (nextChar === 63 /* '?' */) {
      const end = xml.indexOf('?>', lt + 2);
      if (end < 0) {
        state.failed = true;
        return true;
      }
      const targetEnd = scanNcName(xml, lt + 2, end);
      if (targetEnd < 0) {
        state.failed = true;
        return true;
      }
      if (targetEnd < end && !isXmlWhitespace(xml.charCodeAt(targetEnd))) {
        state.failed = true;
        return true;
      }
      if (!validateXmlChars(xml, targetEnd, end)) {
        state.failed = true;
        return true;
      }
      const target = xml.slice(lt + 2, targetEnd);
      if (target.toLowerCase() === 'xml') {
        if (
          target !== 'xml' ||
          lt !== state.docStart ||
          !XML_DECL_BODY_RE.test(xml.slice(targetEnd, end))
        ) {
          state.failed = true;
          return true;
        }
      }
      state.pos = end + 2;
      continue;
    }

    if (nextChar === 47 /* '/' */) {
      if (state.rootState !== 'inside') {
        state.failed = true;
        return true;
      }
      const expectedClose = tagStack[tagStack.length - 1];
      const expLen = expectedClose.length;
      let gt: number;
      let rawClose: string;
      if (
        lt + 2 + expLen < len &&
        xml.charCodeAt(lt + 2 + expLen) === 62 /* '>' */ &&
        xml.startsWith(expectedClose, lt + 2)
      ) {
        tagStack.pop();
        gt = lt + 2 + expLen;
        rawClose = expectedClose;
      } else {
        const closeQNameEnd = scanQName(xml, lt + 2, len);
        if (closeQNameEnd < 0) {
          state.failed = true;
          return true;
        }
        gt = closeQNameEnd;
        while (gt < len && isXmlWhitespace(xml.charCodeAt(gt))) gt += 1;
        if (gt >= len || xml.charCodeAt(gt) !== 62 /* '>' */) {
          state.failed = true;
          return true;
        }
        rawClose = xml.slice(lt + 2, closeQNameEnd);
        const popped = tagStack.pop();
        if (popped !== rawClose) {
          state.failed = true;
          return true;
        }
      }
      const closedDepth = tagStack.length + 1;
      if (nsStack.length > 0 && nsStack[nsStack.length - 1].depth === closedDepth) {
        nsStack.pop();
      }
      const closeName = localTagName(rawClose);

      if (state.captureMode !== null && closedDepth === state.captureDepth) {
        const text = state.captureText.trim();
        if (state.captureMode === 'pkg-name') {
          const topPkg = pkgStack.at(-1);
          if (topPkg && !topPkg.name && text) topPkg.name = text;
        } else if (state.captureMode === 'item-name') {
          if (state.activeItem && !state.activeItem.shortName && text) {
            state.activeItem.shortName = text;
          }
        } else if (state.captureMode === 'sd') {
          if (state.activeItem?.values && state.captureSdGid) {
            state.activeItem.values.set(state.captureSdGid, text);
          }
        } else if (state.captureMode === 'ipdu-name') {
          if (state.activeIPdu && !state.activeIPdu.shortName && text) {
            state.activeIPdu.shortName = text;
          }
        } else if (state.captureMode === 'mapping-name') {
          if (state.activeSignalMapping && !state.activeSignalMapping.shortName && text) {
            state.activeSignalMapping.shortName = text;
          }
        } else if (state.captureMode === 'mapping-isig-ref') {
          if (state.activeSignalMapping && text) {
            state.activeSignalMapping.iSignalRef = text;
          }
        }
        state.captureMode = null;
        state.captureDepth = -1;
        state.captureSdGid = '';
        state.captureText = '';
      }

      if (state.activeItem && state.activeItem.dbcSdgDepth === closedDepth && closeName === 'SDG') {
        state.activeItem.dbcSdgDepth = -1;
      }

      if (
        state.activeSignalMapping &&
        state.activeSignalMapping.depth === closedDepth &&
        closeName === 'I-SIGNAL-TO-I-PDU-MAPPING'
      ) {
        const ipduShort = state.activeIPdu?.shortName ?? '';
        const { shortName, iSignalRef, iSignalRefCount } = state.activeSignalMapping;
        if (ipduShort && shortName && iSignalRefCount === 1 && iSignalRef.startsWith('/')) {
          const pkgParts = pkgStack.map((p) => p.name).filter(Boolean);
          if (pkgParts.length > 0) {
            const mappingPath = `/${pkgParts.join('/')}/${ipduShort}/${shortName}`;
            if (!state.conflictedMappingPaths.has(mappingPath)) {
              const prev = state.iSignalPathByMappingPath.get(mappingPath);
              if (prev === undefined) {
                state.iSignalPathByMappingPath.set(mappingPath, iSignalRef);
              } else if (prev !== iSignalRef) {
                state.iSignalPathByMappingPath.delete(mappingPath);
                state.conflictedMappingPaths.add(mappingPath);
              }
            }
          }
        }
        state.activeSignalMapping = null;
      }

      if (
        state.activeIPdu &&
        state.activeIPdu.depth === closedDepth &&
        closeName === 'I-SIGNAL-I-PDU'
      ) {
        state.activeIPdu = null;
        state.activeSignalMapping = null;
      }

      if (
        state.activeItem &&
        state.activeItem.depth === closedDepth &&
        closeName === state.activeItem.kind
      ) {
        const { kind, shortName, values } = state.activeItem;
        if (shortName && values) {
          if (state.collectSourceIds) {
            const sourceId = values.get('sourceId')?.trim();
            if (sourceId) {
              if (kind === 'CAN-CLUSTER') {
                state.clusterShortBySourceId.set(sourceId, shortName);
              } else if (kind === 'CAN-FRAME') {
                state.frameShortBySourceId.set(sourceId, shortName);
              } else if (kind === 'I-SIGNAL') {
                state.signalShortBySourceId.set(sourceId, shortName);
              }
            }
          }
          const pkgParts = pkgStack.map((p) => p.name).filter(Boolean);
          const fullPath = pkgParts.length ? `/${pkgParts.join('/')}/${shortName}` : null;
          if (kind === 'I-SIGNAL') {
            const comment = values.get('comment') || undefined;
            const valueDescriptions = parseValueTableJson(values.get('valueTable'));
            const hasScaling = values.has('factor') || values.has('offset') || values.has('unit');
            if (hasScaling || comment || valueDescriptions.length > 0) {
              const meta: SignalScalingMeta = {
                factor: values.get('factor') || '1',
                offset: values.get('offset') || '0',
                unit: values.get('unit') ?? '',
                min: values.get('min'),
                max: values.get('max'),
                signalName: values.get('signalName'),
                comment,
                valueDescriptions: valueDescriptions.length > 0 ? valueDescriptions : undefined,
              };
              if (fullPath) {
                signals.set(fullPath, meta);
                state.signalsByPath.set(fullPath, meta);
              }
              signals.set(shortName, meta);
              if (shortName.endsWith('Signal') && shortName.length > 6) {
                signals.set(shortName.slice(0, -6), meta);
              }
              if (meta.signalName && !signals.has(meta.signalName)) {
                signals.set(meta.signalName, meta);
              }
            }
          } else if (kind === 'CAN-FRAME') {
            const comment = values.get('comment') || undefined;
            const messageName = values.get('messageName') || undefined;
            const sourceId = values.get('sourceId') || undefined;
            if (comment || messageName) {
              const meta: FrameDbcMeta = { comment, messageName, sourceId };
              if (fullPath) frames.set(fullPath, meta);
              frames.set(shortName, meta);
              if (shortName.endsWith('Frame') && shortName.length > 5) {
                const base = shortName.slice(0, -5);
                frames.set(base, meta);
                frames.set(`${base}Pdu`, meta);
              }
              if (messageName && !frames.has(messageName)) {
                frames.set(messageName, meta);
              }
            }
          }
        }
        state.activeItem = null;
      }

      if (closeName === 'AR-PACKAGE' && pkgStack.at(-1)?.depth === closedDepth) {
        pkgStack.pop();
      }
      if (tagStack.length === 0) {
        state.rootState = 'after';
      }
      state.pos = gt + 1;
      continue;
    }

    // Start tag (or self-closing tag) — reject second root element after root closed.
    if (state.rootState === 'after') {
      state.failed = true;
      return true;
    }
    const openQNameEnd = scanQName(xml, lt + 1, len);
    if (openQNameEnd < 0) {
      state.failed = true;
      return true;
    }
    const openColonIndex = lastQNameColon;
    const rawOpen = xml.slice(lt + 1, openQNameEnd);
    const elemPrefix = openColonIndex >= 0 ? xml.slice(lt + 1, openColonIndex) : null;
    if (elemPrefix === 'xmlns') {
      state.failed = true;
      return true;
    }
    const openName = openColonIndex >= 0 ? xml.slice(openColonIndex + 1, openQNameEnd) : rawOpen;

    // Quote-aware attribute scan (allows `>` inside quoted attribute values, rejects `<`,
    // enforces mandatory whitespace between attributes, rejects duplicate attributes, and
    // validates all XML entities and namespace declarations).
    let cursor = openQNameEnd;
    let selfClosing = false;
    let gidAttr: string | null = null;
    let firstAttrName: string | null = null;
    let seenAttrNames: Set<string> | null = null;
    let localNs: Map<string, string> | null = null;
    let prefixedAttrs: { prefix: string; local: string }[] | null = null;

    while (cursor < len) {
      const wsStart = cursor;
      while (cursor < len && isXmlWhitespace(xml.charCodeAt(cursor))) cursor += 1;
      const sawSpace = cursor > wsStart;
      if (cursor >= len) {
        state.failed = true;
        return true;
      }
      const ch = xml.charCodeAt(cursor);
      if (ch === 62 /* '>' */) {
        break;
      }
      if (ch === 47 /* '/' */) {
        if (cursor + 1 >= len || xml.charCodeAt(cursor + 1) !== 62 /* '>' */) {
          state.failed = true;
          return true;
        }
        selfClosing = true;
        cursor += 1;
        break;
      }
      if (!sawSpace) {
        state.failed = true;
        return true;
      }
      const attrQNameStart = cursor;
      const attrQNameEnd = scanQName(xml, cursor, len);
      if (attrQNameEnd < 0) {
        state.failed = true;
        return true;
      }
      const attrColonIndex = lastQNameColon;
      const attrName = xml.slice(attrQNameStart, attrQNameEnd);
      if (firstAttrName === null) {
        firstAttrName = attrName;
      } else {
        if (seenAttrNames === null) {
          if (attrName === firstAttrName) {
            state.failed = true;
            return true;
          }
          seenAttrNames = new Set([firstAttrName, attrName]);
        } else if (seenAttrNames.has(attrName)) {
          state.failed = true;
          return true;
        } else {
          seenAttrNames.add(attrName);
        }
      }

      cursor = attrQNameEnd;
      while (cursor < len && isXmlWhitespace(xml.charCodeAt(cursor))) cursor += 1;
      if (cursor >= len || xml.charCodeAt(cursor) !== 61 /* '=' */) {
        state.failed = true;
        return true;
      }
      cursor += 1;
      while (cursor < len && isXmlWhitespace(xml.charCodeAt(cursor))) cursor += 1;
      if (cursor >= len) {
        state.failed = true;
        return true;
      }
      const quote = xml.charCodeAt(cursor);
      if (quote !== 34 /* '"' */ && quote !== 39 /* "'" */) {
        state.failed = true;
        return true;
      }
      const valStart = cursor + 1;
      let valEnd = valStart;
      while (valEnd < len) {
        const vc = xml.charCodeAt(valEnd);
        if (vc === quote) break;
        if (vc === 60 /* '<' */) {
          state.failed = true;
          return true;
        }
        valEnd += 1;
      }
      if (valEnd >= len) {
        state.failed = true;
        return true;
      }

      const isGid = attrName === 'GID';
      const isDefaultXmlns = attrName === 'xmlns';
      const attrPrefix = attrColonIndex >= 0 ? xml.slice(attrQNameStart, attrColonIndex) : null;
      const isXmlnsDecl = attrPrefix === 'xmlns';
      const needDecoded = isGid || isDefaultXmlns || isXmlnsDecl;
      const decoded = processXmlText(xml, valStart, valEnd, true, needDecoded);
      if (decoded === null) {
        state.failed = true;
        return true;
      }

      if (isGid) {
        gidAttr = decoded;
      } else if (isDefaultXmlns) {
        if (decoded === XML_NS_URI || decoded === XMLNS_NS_URI) {
          state.failed = true;
          return true;
        }
      } else if (isXmlnsDecl) {
        const declPrefix = xml.slice(attrColonIndex + 1, attrQNameEnd);
        if (
          declPrefix === 'xmlns' ||
          decoded.length === 0 ||
          decoded === XMLNS_NS_URI ||
          (declPrefix === 'xml' ? decoded !== XML_NS_URI : decoded === XML_NS_URI)
        ) {
          state.failed = true;
          return true;
        }
        if (localNs === null) localNs = new Map();
        localNs.set(declPrefix, decoded);
      } else if (attrPrefix !== null) {
        const attrLocal = xml.slice(attrColonIndex + 1, attrQNameEnd);
        if (prefixedAttrs === null) prefixedAttrs = [];
        prefixedAttrs.push({ prefix: attrPrefix, local: attrLocal });
      }

      cursor = valEnd + 1;
    }

    if (cursor >= len || xml.charCodeAt(cursor) !== 62 /* '>' */) {
      state.failed = true;
      return true;
    }

    const nextDepth = tagStack.length + 1;
    if (localNs !== null) {
      nsStack.push({ depth: nextDepth, bindings: localNs });
    }
    if (elemPrefix !== null && resolvePrefixUri(state, elemPrefix) === null) {
      state.failed = true;
      return true;
    }
    if (prefixedAttrs !== null) {
      let expandedSeen: Set<string> | null = null;
      for (let i = 0; i < prefixedAttrs.length; i += 1) {
        const { prefix, local } = prefixedAttrs[i];
        const uri = resolvePrefixUri(state, prefix);
        if (uri === null) {
          state.failed = true;
          return true;
        }
        if (prefixedAttrs.length > 1) {
          const key = `${uri}\0${local}`;
          if (expandedSeen === null) expandedSeen = new Set([key]);
          else if (expandedSeen.has(key)) {
            state.failed = true;
            return true;
          } else expandedSeen.add(key);
        }
      }
    }

    if (!selfClosing) {
      if (state.rootState === 'before') state.rootState = 'inside';
      tagStack.push(rawOpen);
      const depth = tagStack.length;

      if (openName === 'AR-PACKAGE') {
        pkgStack.push({ depth, name: '' });
      } else if (openName === 'SHORT-NAME') {
        const topPkg = pkgStack.at(-1);
        if (
          state.activeItem &&
          depth === state.activeItem.depth + 1 &&
          !state.activeItem.shortName
        ) {
          state.captureMode = 'item-name';
          state.captureDepth = depth;
          state.captureText = '';
        } else if (
          state.activeSignalMapping &&
          depth === state.activeSignalMapping.depth + 1 &&
          !state.activeSignalMapping.shortName
        ) {
          state.captureMode = 'mapping-name';
          state.captureDepth = depth;
          state.captureText = '';
        } else if (
          state.activeIPdu &&
          depth === state.activeIPdu.depth + 1 &&
          !state.activeIPdu.shortName
        ) {
          state.captureMode = 'ipdu-name';
          state.captureDepth = depth;
          state.captureText = '';
        } else if (topPkg && depth === topPkg.depth + 1 && !topPkg.name) {
          state.captureMode = 'pkg-name';
          state.captureDepth = depth;
          state.captureText = '';
        }
      } else if (
        !state.activeItem &&
        (openName === 'I-SIGNAL' ||
          openName === 'CAN-FRAME' ||
          (state.collectSourceIds && openName === 'CAN-CLUSTER'))
      ) {
        state.activeItem = {
          kind: openName,
          depth,
          shortName: '',
          dbcSdgDepth: -1,
          foundDbcSdg: false,
          values: null,
        };
      } else if (!state.activeItem && !state.activeIPdu && openName === 'I-SIGNAL-I-PDU') {
        state.activeIPdu = { depth, shortName: '' };
      } else if (
        state.activeIPdu &&
        !state.activeSignalMapping &&
        openName === 'I-SIGNAL-TO-I-PDU-MAPPING'
      ) {
        state.activeSignalMapping = {
          depth,
          shortName: '',
          iSignalRef: '',
          iSignalRefCount: 0,
        };
      } else if (
        state.activeSignalMapping &&
        openName === 'I-SIGNAL-REF' &&
        depth === state.activeSignalMapping.depth + 1
      ) {
        state.activeSignalMapping.iSignalRefCount += 1;
        state.captureMode = 'mapping-isig-ref';
        state.captureDepth = depth;
        state.captureText = '';
      } else if (state.activeItem) {
        if (openName === 'SDG' && !state.activeItem.foundDbcSdg && gidAttr === 'DbcSource') {
          state.activeItem.foundDbcSdg = true;
          state.activeItem.dbcSdgDepth = depth;
          state.activeItem.values = new Map();
        } else if (
          openName === 'SD' &&
          state.activeItem.dbcSdgDepth >= 0 &&
          depth > state.activeItem.dbcSdgDepth &&
          gidAttr
        ) {
          state.captureMode = 'sd';
          state.captureDepth = depth;
          state.captureSdGid = gidAttr;
          state.captureText = '';
        }
      }
    } else {
      if (localNs !== null) {
        nsStack.pop();
      }
      if (state.rootState === 'before') {
        state.rootState = 'after';
      }
      if (
        state.activeSignalMapping &&
        openName === 'I-SIGNAL-REF' &&
        tagStack.length + 1 === state.activeSignalMapping.depth + 1
      ) {
        state.activeSignalMapping.iSignalRefCount += 1;
      }
      if (state.activeItem) {
        if (openName === 'SDG' && !state.activeItem.foundDbcSdg && gidAttr === 'DbcSource') {
          // A self-closing `<SDG GID="DbcSource"/>` is semantically identical to
          // `<SDG GID="DbcSource"></SDG>`: it claims the first `DbcSource` SDG slot for
          // the enclosing item so any subsequent `<SDG GID="DbcSource">` is ignored.
          state.activeItem.foundDbcSdg = true;
          state.activeItem.values = new Map();
        } else if (
          openName === 'SD' &&
          state.activeItem.dbcSdgDepth >= 0 &&
          gidAttr &&
          state.activeItem.values
        ) {
          state.activeItem.values.set(gidAttr, '');
        }
      }
    }
    state.pos = cursor + 1;
  }

  return state.pos >= len;
}

function finalizeScanner(state: ScannerState): ParsedDbcExtractMetadata {
  if (state.failed || state.rootState !== 'after' || state.tagStack.length !== 0) {
    return emptyParsedDbcExtractMetadata();
  }
  return {
    signals: state.signals,
    frames: state.frames,
    signalsByPath: state.signalsByPath,
    iSignalPathByMappingPath: state.iSignalPathByMappingPath,
  };
}

function mayContainDbcSource(xml: string): boolean {
  return Boolean(xml && (xml.includes('DbcSource') || xml.includes('&#')));
}

function mayContainExtractMetadata(xml: string): boolean {
  return Boolean(
    xml &&
    (xml.includes('DbcSource') || xml.includes('I-SIGNAL-TO-I-PDU-MAPPING') || xml.includes('&#')),
  );
}

/**
 * Single-pass zero-DOM ARXML scanner extracting both `<I-SIGNAL>` and `<CAN-FRAME>`
 * `DbcSource` metadata (`factor`, `offset`, `unit`, `min`, `max`, `comment`, `valueTable`,
 * `messageName`, `sourceId`). Avoids constructing multi-megabyte XML DOM trees on the
 * WebView main thread while enforcing standard XML 1.0 + Namespaces 1.0 well-formedness.
 */
export function parseDbcExtractMetadataFromArxml(xml: string): ParsedDbcExtractMetadata {
  if (!mayContainExtractMetadata(xml)) {
    return emptyParsedDbcExtractMetadata();
  }
  const state = createScannerState(xml);
  stepScanner(state, Number.POSITIVE_INFINITY);
  return finalizeScanner(state);
}

/**
 * Time-sliced async variant of `parseDbcExtractMetadataFromArxml` that yields to the
 * browser event loop between slices so multi-megabyte extract ARXML files never stall
 * `requestAnimationFrame` or `setTimeout` timers on WebKitGTK.
 */
export async function parseDbcExtractMetadataFromArxmlAsync(
  xml: string,
  options?: { budgetMs?: number; isCancelled?: () => boolean },
): Promise<ParsedDbcExtractMetadata> {
  if (!mayContainExtractMetadata(xml)) {
    return emptyParsedDbcExtractMetadata();
  }
  const budgetMs = options?.budgetMs ?? 8;
  const state = createScannerState(xml);
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  while (true) {
    if (options?.isCancelled?.()) {
      return emptyParsedDbcExtractMetadata();
    }
    const sliceStart = now();
    let done = false;
    while (!done) {
      done = stepScanner(state, 128);
      if (done || now() - sliceStart >= budgetMs) break;
    }
    if (done) return finalizeScanner(state);
    // Yield >= 4 ms so pending 16 ms timers and rAF ticks in WebKitGTK are never starved by 0 ms timer chains.
    await new Promise<void>((resolve) => setTimeout(resolve, 4));
  }
}

function finalizeSourceIdIndex(state: ScannerState): ParsedDbcSourceIdIndex {
  if (state.failed || state.rootState !== 'after' || state.tagStack.length !== 0) {
    return {
      clusterShortBySourceId: new Map(),
      frameShortBySourceId: new Map(),
      signalShortBySourceId: new Map(),
    };
  }
  return {
    clusterShortBySourceId: state.clusterShortBySourceId,
    frameShortBySourceId: state.frameShortBySourceId,
    signalShortBySourceId: state.signalShortBySourceId,
  };
}

/**
 * Extracts `<SDG GID="DbcSource"><SD GID="sourceId">` -> `<SHORT-NAME>` mappings for
 * `<CAN-CLUSTER>`, `<CAN-FRAME>`, and `<I-SIGNAL>` elements using the strict XML 1.0
 * scanner so sibling elements such as `<I-SIGNAL-I-PDU>` or `<I-SIGNAL-GROUP>` can
 * never bleed into `<I-SIGNAL>` matching.
 */
export function parseDbcSourceIdIndexFromArxml(
  xml: string | null | undefined,
): ParsedDbcSourceIdIndex {
  if (!xml || !mayContainDbcSource(xml)) {
    return {
      clusterShortBySourceId: new Map(),
      frameShortBySourceId: new Map(),
      signalShortBySourceId: new Map(),
    };
  }
  const state = createScannerState(xml, true);
  stepScanner(state, Number.POSITIVE_INFINITY);
  return finalizeSourceIdIndex(state);
}

/**
 * Extracts DBC signal metadata (`factor`, `offset`, `unit`, `min`, `max`, `comment`, `valueTable`)
 * preserved in `<I-SIGNAL><ADMIN-DATA><SDGS><SDG GID="DbcSource">` from an ARXML extract document.
 */
export function parseDbcSignalMetadataFromArxml(xml: string): Map<string, SignalScalingMeta> {
  return parseDbcExtractMetadataFromArxml(xml).signals;
}

/**
 * Extracts DBC frame metadata (`comment`, `messageName`, `sourceId`) preserved in
 * `<CAN-FRAME><ADMIN-DATA><SDGS><SDG GID="DbcSource">` from an ARXML extract document.
 */
export function parseDbcFrameMetadataFromArxml(xml: string): Map<string, FrameDbcMeta> {
  return parseDbcExtractMetadataFromArxml(xml).frames;
}

export function lookupSignalScaling(
  scalingBySignal: ReadonlyMap<string, SignalScalingMeta> | null | undefined,
  sigName: string,
  planSig?: { signal?: string; comSignal?: string; systemSignal?: string },
): SignalScalingMeta | null {
  if (!scalingBySignal || scalingBySignal.size === 0) return null;
  const candidates = [
    planSig?.signal,
    planSig?.signal?.split('/').at(-1),
    planSig?.comSignal?.split('/').at(-1),
    sigName,
    `${sigName}Signal`,
    sigName.endsWith('Signal') ? sigName.slice(0, -6) : undefined,
  ];
  for (const key of candidates) {
    if (key && scalingBySignal.has(key)) return scalingBySignal.get(key)!;
  }
  return null;
}

export function lookupFrameDbcMeta(
  frameMetaByFrame: ReadonlyMap<string, FrameDbcMeta> | null | undefined,
  frameName: string,
  planFramePath?: string | null,
): FrameDbcMeta | null {
  if (!frameMetaByFrame || frameMetaByFrame.size === 0) return null;
  const strippedPdu =
    frameName.endsWith('Pdu') && frameName.length > 3 ? frameName.slice(0, -3) : undefined;
  const strippedRxTx =
    (frameName.endsWith('Rx') || frameName.endsWith('Tx')) && frameName.length > 2
      ? frameName.slice(0, -2)
      : undefined;
  const candidates = [
    planFramePath ?? undefined,
    planFramePath?.split('/').at(-1),
    frameName,
    `${frameName}Frame`,
    strippedPdu,
    strippedPdu ? `${strippedPdu}Frame` : undefined,
    strippedRxTx,
    strippedRxTx ? `${strippedRxTx}Frame` : undefined,
  ];
  for (const key of candidates) {
    if (key && frameMetaByFrame.has(key)) return frameMetaByFrame.get(key)!;
  }
  return null;
}
