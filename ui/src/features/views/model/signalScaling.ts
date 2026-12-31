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

function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

function localTagName(rawName: string): string {
  const colon = rawName.indexOf(':');
  return colon >= 0 ? rawName.slice(colon + 1) : rawName;
}

function extractGidAttribute(tagContent: string): string | null {
  const len = tagContent.length;
  let i = 0;
  // Skip tag name.
  while (i < len && tagContent.charCodeAt(i) > 32) i += 1;
  while (i < len) {
    while (i < len && tagContent.charCodeAt(i) <= 32) i += 1;
    if (i >= len || tagContent[i] === '/') break;
    const nameStart = i;
    while (
      i < len &&
      tagContent.charCodeAt(i) > 32 &&
      tagContent[i] !== '=' &&
      tagContent[i] !== '/'
    ) {
      i += 1;
    }
    const attrName = tagContent.slice(nameStart, i);
    while (i < len && tagContent.charCodeAt(i) <= 32) i += 1;
    if (i >= len || tagContent[i] !== '=') continue;
    i += 1;
    while (i < len && tagContent.charCodeAt(i) <= 32) i += 1;
    if (i >= len) break;
    const quote = tagContent[i];
    if (quote !== '"' && quote !== "'") break;
    i += 1;
    const valStart = i;
    const valEnd = tagContent.indexOf(quote, valStart);
    if (valEnd < 0) return null;
    if (attrName === 'GID') {
      return decodeXmlEntities(tagContent.slice(valStart, valEnd));
    }
    i = valEnd + 1;
  }
  return null;
}

export type ParsedDbcExtractMetadata = {
  signals: Map<string, SignalScalingMeta>;
  frames: Map<string, FrameDbcMeta>;
};

type ScannerState = {
  xml: string;
  len: number;
  pos: number;
  sawRootElement: boolean;
  failed: boolean;
  tagStack: string[];
  pkgStack: { depth: number; name: string }[];
  activeItem: {
    kind: 'I-SIGNAL' | 'CAN-FRAME';
    depth: number;
    shortName: string;
    dbcSdgDepth: number;
    foundDbcSdg: boolean;
    values: Map<string, string> | null;
  } | null;
  captureMode: 'pkg-name' | 'item-name' | 'sd' | null;
  captureDepth: number;
  captureSdGid: string;
  captureText: string;
  signals: Map<string, SignalScalingMeta>;
  frames: Map<string, FrameDbcMeta>;
};

function createScannerState(xml: string): ScannerState {
  return {
    xml,
    len: xml.length,
    pos: 0,
    sawRootElement: false,
    failed: false,
    tagStack: [],
    pkgStack: [],
    activeItem: null,
    captureMode: null,
    captureDepth: -1,
    captureSdGid: '',
    captureText: '',
    signals: new Map(),
    frames: new Map(),
  };
}

function stepScanner(state: ScannerState, maxTags: number): boolean {
  const { xml, len, tagStack, pkgStack, signals, frames } = state;
  let tagsProcessed = 0;

  while (state.pos < len && tagsProcessed < maxTags) {
    const lt = xml.indexOf('<', state.pos);
    if (lt < 0) {
      if (state.captureMode !== null) state.captureText += xml.slice(state.pos);
      state.pos = len;
      break;
    }
    if (lt > state.pos && state.captureMode !== null) {
      state.captureText += xml.slice(state.pos, lt);
    }
    if (lt + 1 >= len) {
      state.failed = true;
      return true;
    }
    tagsProcessed += 1;

    const nextChar = xml.charCodeAt(lt + 1);
    if (nextChar === 33 /* '!' */) {
      if (xml.startsWith('<!--', lt)) {
        const end = xml.indexOf('-->', lt + 4);
        if (end < 0) {
          state.failed = true;
          return true;
        }
        state.pos = end + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', lt)) {
        const end = xml.indexOf(']]>', lt + 9);
        if (end < 0) {
          state.failed = true;
          return true;
        }
        if (state.captureMode !== null) state.captureText += xml.slice(lt + 9, end);
        state.pos = end + 3;
        continue;
      }
      const end = xml.indexOf('>', lt + 2);
      if (end < 0) {
        state.failed = true;
        return true;
      }
      state.pos = end + 1;
      continue;
    }
    if (nextChar === 63 /* '?' */) {
      const end = xml.indexOf('?>', lt + 2);
      if (end < 0) {
        state.failed = true;
        return true;
      }
      state.pos = end + 2;
      continue;
    }

    const gt = xml.indexOf('>', lt + 1);
    if (gt < 0) {
      state.failed = true;
      return true;
    }

    if (nextChar === 47 /* '/' */) {
      let cStart = lt + 2;
      let cEnd = gt;
      while (cStart < cEnd && xml.charCodeAt(cStart) <= 32) cStart += 1;
      while (cEnd > cStart && xml.charCodeAt(cEnd - 1) <= 32) cEnd -= 1;
      const rawClose = xml.slice(cStart, cEnd);
      const closeName = localTagName(rawClose);
      const popped = tagStack.pop();
      if (popped !== closeName) {
        state.failed = true;
        return true;
      }
      const closedDepth = tagStack.length + 1;

      if (state.captureMode !== null && closedDepth === state.captureDepth) {
        const text = decodeXmlEntities(state.captureText).trim();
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
        state.activeItem &&
        state.activeItem.depth === closedDepth &&
        closeName === state.activeItem.kind
      ) {
        const { kind, shortName, values } = state.activeItem;
        if (shortName && values) {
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
              if (fullPath) signals.set(fullPath, meta);
              signals.set(shortName, meta);
              if (shortName.endsWith('Signal') && shortName.length > 6) {
                signals.set(shortName.slice(0, -6), meta);
              }
              if (meta.signalName && !signals.has(meta.signalName)) {
                signals.set(meta.signalName, meta);
              }
            }
          } else {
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
      state.pos = gt + 1;
      continue;
    }

    const selfClosing = xml.charCodeAt(gt - 1) === 47; /* '/' */
    const innerEnd = selfClosing ? gt - 1 : gt;
    let nameEnd = lt + 1;
    while (nameEnd < innerEnd && xml.charCodeAt(nameEnd) > 32) nameEnd += 1;
    const rawOpen = xml.slice(lt + 1, nameEnd);
    if (!rawOpen) {
      state.failed = true;
      return true;
    }
    const openName = localTagName(rawOpen);
    state.sawRootElement = true;

    if (!selfClosing) {
      tagStack.push(openName);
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
        } else if (topPkg && depth === topPkg.depth + 1 && !topPkg.name) {
          state.captureMode = 'pkg-name';
          state.captureDepth = depth;
          state.captureText = '';
        }
      } else if (!state.activeItem && (openName === 'I-SIGNAL' || openName === 'CAN-FRAME')) {
        state.activeItem = {
          kind: openName,
          depth,
          shortName: '',
          dbcSdgDepth: -1,
          foundDbcSdg: false,
          values: null,
        };
      } else if (state.activeItem) {
        if (openName === 'SDG' && !state.activeItem.foundDbcSdg && innerEnd > nameEnd) {
          const gid = extractGidAttribute(xml.slice(lt + 1, innerEnd));
          if (gid === 'DbcSource') {
            state.activeItem.foundDbcSdg = true;
            state.activeItem.dbcSdgDepth = depth;
            state.activeItem.values = new Map();
          }
        } else if (
          openName === 'SD' &&
          state.activeItem.dbcSdgDepth >= 0 &&
          depth > state.activeItem.dbcSdgDepth &&
          innerEnd > nameEnd
        ) {
          const gid = extractGidAttribute(xml.slice(lt + 1, innerEnd));
          if (gid) {
            state.captureMode = 'sd';
            state.captureDepth = depth;
            state.captureSdGid = gid;
            state.captureText = '';
          }
        }
      }
    } else if (
      state.activeItem &&
      openName === 'SD' &&
      state.activeItem.dbcSdgDepth >= 0 &&
      innerEnd > nameEnd
    ) {
      const gid = extractGidAttribute(xml.slice(lt + 1, innerEnd));
      if (gid && state.activeItem.values) {
        state.activeItem.values.set(gid, '');
      }
    }
    state.pos = gt + 1;
  }

  return state.pos >= len;
}

function finalizeScanner(state: ScannerState): ParsedDbcExtractMetadata {
  if (state.failed || !state.sawRootElement || state.tagStack.length !== 0) {
    return { signals: new Map(), frames: new Map() };
  }
  return { signals: state.signals, frames: state.frames };
}

/**
 * Single-pass zero-DOM ARXML scanner extracting both `<I-SIGNAL>` and `<CAN-FRAME>`
 * `DbcSource` metadata (`factor`, `offset`, `unit`, `min`, `max`, `comment`, `valueTable`,
 * `messageName`, `sourceId`). Avoids constructing multi-megabyte XML DOM trees on the
 * WebView main thread while rejecting malformed XML safely.
 */
export function parseDbcExtractMetadataFromArxml(xml: string): ParsedDbcExtractMetadata {
  if (!xml || !xml.includes('DbcSource')) {
    return { signals: new Map(), frames: new Map() };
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
  if (!xml || !xml.includes('DbcSource')) {
    return { signals: new Map(), frames: new Map() };
  }
  const budgetMs = options?.budgetMs ?? 8;
  const state = createScannerState(xml);
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  while (true) {
    if (options?.isCancelled?.()) {
      return { signals: new Map(), frames: new Map() };
    }
    const sliceStart = now();
    let done = false;
    while (!done) {
      done = stepScanner(state, 512);
      if (done || now() - sliceStart >= budgetMs) break;
    }
    if (done) return finalizeScanner(state);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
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
