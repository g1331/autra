export type SignalScalingMeta = {
  factor: string;
  offset: string;
  unit: string;
  min?: string;
  max?: string;
  signalName?: string;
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

/**
 * Extracts DBC scaling metadata (`factor`, `offset`, `unit`, `min`, `max`) preserved in
 * `<I-SIGNAL><ADMIN-DATA><SDGS><SDG GID="DbcSource">` from an ARXML extract document.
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
      let shortName = '';
      for (const child of Array.from(signalEl.children)) {
        if (child.localName === 'SHORT-NAME') {
          shortName = child.textContent?.trim() ?? '';
          break;
        }
      }
      if (!shortName) continue;

      const sdgs = Array.from(signalEl.getElementsByTagName('SDG'));
      const dbcSdg = sdgs.find((el) => el.getAttribute('GID') === 'DbcSource');
      if (!dbcSdg) continue;

      const values = new Map<string, string>();
      for (const sd of Array.from(dbcSdg.getElementsByTagName('SD'))) {
        const gid = sd.getAttribute('GID');
        if (gid) values.set(gid, (sd.textContent ?? '').trim());
      }

      if (!values.has('factor') && !values.has('offset') && !values.has('unit')) continue;
      const meta: SignalScalingMeta = {
        factor: values.get('factor') || '1',
        offset: values.get('offset') || '0',
        unit: values.get('unit') ?? '',
        min: values.get('min'),
        max: values.get('max'),
        signalName: values.get('signalName'),
      };

      // Build full ARXML path by walking enclosing AR-PACKAGE short names.
      const pkgParts: string[] = [];
      let parent = signalEl.parentElement;
      while (parent) {
        if (parent.localName === 'AR-PACKAGE') {
          const pkgName = Array.from(parent.children)
            .find((el) => el.localName === 'SHORT-NAME')
            ?.textContent?.trim();
          if (pkgName) pkgParts.unshift(pkgName);
        }
        parent = parent.parentElement;
      }
      if (pkgParts.length) {
        result.set(`/${pkgParts.join('/')}/${shortName}`, meta);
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
