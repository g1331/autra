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
export function formatSignalScaling(
  meta: SignalScalingMeta | null | undefined,
  nativeType?: string,
): string {
  if (meta) {
    const factor = meta.factor.trim() || '1';
    const rawOffset = meta.offset.trim() || '0';
    const offsetPart = rawOffset.startsWith('-') ? `- ${rawOffset.slice(1)}` : `+ ${rawOffset}`;
    const unit = meta.unit.trim();
    return `×${factor} ${offsetPart}${unit ? ` ${unit}` : ''} · raw`;
  }
  return nativeType ? `${nativeType} · raw` : '1 · raw';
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

function collectArxmlPath(el: Element, shortName: string): string | null {
  const pkgParts: string[] = [];
  let parent = el.parentElement;
  while (parent) {
    if (parent.localName === 'AR-PACKAGE') {
      const pkgName = Array.from(parent.children)
        .find((child) => child.localName === 'SHORT-NAME')
        ?.textContent?.trim();
      if (pkgName) pkgParts.unshift(pkgName);
    }
    parent = parent.parentElement;
  }
  return pkgParts.length ? `/${pkgParts.join('/')}/${shortName}` : null;
}

function extractDbcSourceEntries(el: Element): Map<string, string> | null {
  const sdgs = Array.from(el.getElementsByTagName('SDG'));
  const dbcSdg = sdgs.find((node) => node.getAttribute('GID') === 'DbcSource');
  if (!dbcSdg) return null;
  const values = new Map<string, string>();
  for (const sd of Array.from(dbcSdg.getElementsByTagName('SD'))) {
    const gid = sd.getAttribute('GID');
    if (gid) values.set(gid, (sd.textContent ?? '').trim());
  }
  return values;
}

function directShortName(el: Element): string {
  for (const child of Array.from(el.children)) {
    if (child.localName === 'SHORT-NAME') {
      return child.textContent?.trim() ?? '';
    }
  }
  return '';
}

/**
 * Extracts DBC signal metadata (`factor`, `offset`, `unit`, `min`, `max`, `comment`, `valueTable`)
 * preserved in `<I-SIGNAL><ADMIN-DATA><SDGS><SDG GID="DbcSource">` from an ARXML extract document.
 */
export function parseDbcSignalMetadataFromArxml(xml: string): Map<string, SignalScalingMeta> {
  const result = new Map<string, SignalScalingMeta>();
  if (!xml || !xml.includes('DbcSource')) return result;
  if (typeof DOMParser === 'undefined') return result;

  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) return result;

    const iSignals = Array.from(doc.getElementsByTagName('I-SIGNAL'));
    for (const signalEl of iSignals) {
      const shortName = directShortName(signalEl);
      if (!shortName) continue;

      const values = extractDbcSourceEntries(signalEl);
      if (!values) continue;

      const comment = values.get('comment') || undefined;
      const valueDescriptions = parseValueTableJson(values.get('valueTable'));
      const hasScaling = values.has('factor') || values.has('offset') || values.has('unit');
      if (!hasScaling && !comment && valueDescriptions.length === 0) continue;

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

      const fullPath = collectArxmlPath(signalEl, shortName);
      if (fullPath) {
        result.set(fullPath, meta);
      }
      result.set(shortName, meta);
      if (shortName.endsWith('Signal') && shortName.length > 6) {
        result.set(shortName.slice(0, -6), meta);
      }
      if (meta.signalName && !result.has(meta.signalName)) {
        result.set(meta.signalName, meta);
      }
    }
  } catch {
    // Malformed XML is ignored; the communication matrix still renders without scaling metadata.
  }
  return result;
}

/**
 * Extracts DBC frame metadata (`comment`, `messageName`, `sourceId`) preserved in
 * `<CAN-FRAME><ADMIN-DATA><SDGS><SDG GID="DbcSource">` from an ARXML extract document.
 */
export function parseDbcFrameMetadataFromArxml(xml: string): Map<string, FrameDbcMeta> {
  const result = new Map<string, FrameDbcMeta>();
  if (!xml || !xml.includes('DbcSource')) return result;
  if (typeof DOMParser === 'undefined') return result;

  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) return result;

    const canFrames = Array.from(doc.getElementsByTagName('CAN-FRAME'));
    for (const frameEl of canFrames) {
      const shortName = directShortName(frameEl);
      if (!shortName) continue;

      const values = extractDbcSourceEntries(frameEl);
      if (!values) continue;

      const comment = values.get('comment') || undefined;
      const messageName = values.get('messageName') || undefined;
      const sourceId = values.get('sourceId') || undefined;
      if (!comment && !messageName) continue;

      const meta: FrameDbcMeta = { comment, messageName, sourceId };
      const fullPath = collectArxmlPath(frameEl, shortName);
      if (fullPath) {
        result.set(fullPath, meta);
      }
      result.set(shortName, meta);
      if (shortName.endsWith('Frame') && shortName.length > 5) {
        const base = shortName.slice(0, -5);
        result.set(base, meta);
        result.set(`${base}Pdu`, meta);
      }
      if (messageName && !result.has(messageName)) {
        result.set(messageName, meta);
      }
    }
  } catch {
    // Malformed XML is ignored; the communication matrix still renders without frame comments.
  }
  return result;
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
