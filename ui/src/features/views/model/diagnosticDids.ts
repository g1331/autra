import type {
  ConfigurationChange,
  FieldDescriptor,
  ObjectProjection,
  ProjectProjection,
  ReferenceCandidate,
} from '../../../ipc/types';
import { formatHexIdentifier, parseNonNegativeInt } from '../bitLayout';
import {
  effectiveFieldLexeme,
  effectiveFieldReference,
  fieldReferenceCandidates,
  findStagedChange,
  getField,
  shortDefName,
} from './shared';
import type { FieldLookup, PlanDescription } from './shared';

export type DiagnosticDidSignalBinding = {
  id: string;
  objectId: string;
  name: string;
  byteOffset: number;
  byteOffsetField: FieldDescriptor | null;
  dataRefField: FieldDescriptor | null;
  dataRefCandidates: ReferenceCandidate[];
  targetName: string;
  targetObjectId: string | null;
  bitLength: number | null;
  byteLength: number | null;
};

export type DiagnosticDidCallbackStatus = 'resolved' | 'ambiguous' | 'unresolved';

export type DiagnosticDidView = {
  id: string;
  objectId: string | null;
  path: string | null;
  hexDisplay: string;
  rawIdentifier: string;
  name: string;
  used: boolean;
  readable: boolean;
  writable: boolean;
  sessionsText: string;
  readSessionsText: string;
  writeSessionsText: string;
  writeSecurityText: string;
  didIdentifierField: FieldDescriptor | null;
  didUsedField: FieldDescriptor | null;
  bindings: DiagnosticDidSignalBinding[];
  totalBytes: number | null;
  totalBits: number | null;
  exceedsBuffer: boolean;
  staged: boolean;
  readCallbackSymbol: string | null;
  writeCallbackSymbol: string | null;
  callbackSourcePath: string | null;
  callbackResolutionStatus: DiagnosticDidCallbackStatus;
};

type PlanSymbol = PlanDescription['symbols'][number];

function consumerMatchesExactServiceSegment(consumer: string, serviceSegment: string): boolean {
  const trimmed = consumer.trim();
  if (!trimmed) return false;
  const segments = trimmed.split(/[\\/:]+/).filter(Boolean);
  return segments.includes(serviceSegment);
}

function resolveDidCallbacks(
  dataNames: readonly string[],
  ecucReadFnc: string | null,
  ecucWriteFnc: string | null,
  symbols: readonly PlanSymbol[],
): {
  readCallbackSymbol: string | null;
  writeCallbackSymbol: string | null;
  callbackSourcePath: string | null;
  callbackResolutionStatus: DiagnosticDidCallbackStatus;
} {
  const appSymbols = symbols.filter((sym) => sym.definitionOwner.startsWith('application/'));
  const explicitRead = ecucReadFnc?.trim() || null;
  const explicitWrite = ecucWriteFnc?.trim() || null;

  // Priority 1: Exact match on explicit ECUC callback symbol names (readCallback / writeCallback).
  if (explicitRead || explicitWrite) {
    const explicitMatches = appSymbols.filter(
      (sym) => sym.symbol === explicitRead || sym.symbol === explicitWrite,
    );
    const explicitOwners = Array.from(new Set(explicitMatches.map((sym) => sym.definitionOwner)));
    if (explicitOwners.length === 1) {
      return {
        readCallbackSymbol: explicitRead,
        writeCallbackSymbol: explicitWrite,
        callbackSourcePath: explicitOwners[0]!,
        callbackResolutionStatus: 'resolved',
      };
    }
    if (explicitOwners.length > 1) {
      return {
        readCallbackSymbol: explicitRead,
        writeCallbackSymbol: explicitWrite,
        callbackSourcePath: null,
        callbackResolutionStatus: 'ambiguous',
      };
    }
    return {
      readCallbackSymbol: explicitRead,
      writeCallbackSymbol: explicitWrite,
      callbackSourcePath: null,
      callbackResolutionStatus: 'unresolved',
    };
  }

  // Priority 2: Exact delimiter-bounded full service/port path segment or exact argument type match.
  let readCallbackSymbol: string | null = null;
  let writeCallbackSymbol: string | null = null;
  const matchedOwners = new Set<string>();

  for (const dataName of dataNames) {
    if (!dataName || dataName === '—') continue;
    const serviceSegment = `DataServices_${dataName}`;
    const typeCandidates = new Set([
      `Dcm_DataElement_${dataName}Type`,
      `Dcm_DataElement_${dataName}_ArrayType`,
      `Dcm_DataArrayTypeUint8_${dataName}Type`,
    ]);
    for (const sym of appSymbols) {
      const matchesConsumer = sym.consumers.some((consumer) =>
        consumerMatchesExactServiceSegment(consumer, serviceSegment),
      );
      const matchedArg = sym.arguments.find((arg) =>
        typeCandidates.has(arg.nativeType.replace(/^const\s+/, '').trim()),
      );
      if (!matchesConsumer && !matchedArg) continue;
      const isWrite =
        matchedArg?.direction === 'IN' ||
        sym.arguments.some((arg) => arg.nativeType.includes('NegativeResponseCode'));
      if (isWrite) {
        writeCallbackSymbol ??= sym.symbol;
      } else {
        readCallbackSymbol ??= sym.symbol;
      }
      matchedOwners.add(sym.definitionOwner);
    }
  }

  if (matchedOwners.size === 1) {
    return {
      readCallbackSymbol,
      writeCallbackSymbol,
      callbackSourcePath: Array.from(matchedOwners)[0]!,
      callbackResolutionStatus: 'resolved',
    };
  }
  if (matchedOwners.size > 1) {
    return {
      readCallbackSymbol,
      writeCallbackSymbol,
      callbackSourcePath: null,
      callbackResolutionStatus: 'ambiguous',
    };
  }

  return {
    readCallbackSymbol,
    writeCallbackSymbol,
    callbackSourcePath: null,
    callbackResolutionStatus: 'unresolved',
  };
}

export function buildDiagnosticDids(
  projection: ProjectProjection,
  lookup: FieldLookup,
  changes: readonly ConfigurationChange[],
  diag: PlanDescription['diagnostic'] | null,
  bufferBytes: number | null,
  sessionLabels: {
    sessionLabelById: ReadonlyMap<string, string>;
    sessionShortById: ReadonlyMap<string, string>;
    securityLabelById: ReadonlyMap<string, string>;
  },
  symbols: readonly PlanSymbol[] = [],
): DiagnosticDidView[] {
  const { sessionLabelById, sessionShortById, securityLabelById } = sessionLabels;

  // Map DcmDspData objectId -> { bytes, bits }
  const dcmDataSizeById = new Map<string, { bytes: number; bits: number }>();
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DcmDspData') continue;
    const byteSize = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspDataByteSize'), changes),
    );
    const bitSize = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspDataSize'), changes),
    );
    if (byteSize !== null) {
      dcmDataSizeById.set(obj.objectId, { bytes: byteSize, bits: byteSize * 8 });
    } else if (bitSize !== null) {
      dcmDataSizeById.set(obj.objectId, { bytes: Math.ceil(bitSize / 8), bits: bitSize });
    }
  }

  // Extract all real DcmDspDid containers
  const dids: DiagnosticDidView[] = [];
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DcmDspDid') continue;
    const didIdentifierField = getField(lookup, obj.objectId, 'DcmDspDidIdentifier');
    const didUsedField = getField(lookup, obj.objectId, 'DcmDspDidUsed');
    const didSizeField = getField(lookup, obj.objectId, 'DcmDspDidSize');
    const rawIdentifier = effectiveFieldLexeme(didIdentifierField, changes);
    const hexDisplay = rawIdentifier ? formatHexIdentifier(rawIdentifier, 4) : '—';
    const usedLex = effectiveFieldLexeme(didUsedField, changes);
    const used = usedLex ? usedLex.toLowerCase() !== 'false' : true;

    const readSessionNames: string[] = [];
    const readSessionFullNames: string[] = [];
    const writeSessionNames: string[] = [];
    const writeSecurityNames: string[] = [];
    let readable = false;
    let writable = false;

    const didInfoId = lookup.referencesByObject.get(obj.objectId)?.get('DcmDspDidInfoRef')?.[0];
    if (didInfoId) {
      const infoChildren = lookup.childrenByParent.get(didInfoId) ?? [];
      for (const child of infoChildren) {
        const cDef = shortDefName(child.definitionId);
        if (cDef === 'DcmDspDidRead') {
          readable = true;
          const sessionIds =
            lookup.referencesByObject.get(child.objectId)?.get('DcmDspDidReadSessionRef') ?? [];
          for (const sid of sessionIds) {
            const full = sessionLabelById.get(sid) ?? lookup.objectById.get(sid)?.shortName;
            const short = sessionShortById.get(sid) ?? lookup.objectById.get(sid)?.shortName;
            if (full && !readSessionFullNames.includes(full)) readSessionFullNames.push(full);
            if (short && !readSessionNames.includes(short)) readSessionNames.push(short);
          }
        } else if (cDef === 'DcmDspDidWrite') {
          writable = true;
          const sessionIds =
            lookup.referencesByObject.get(child.objectId)?.get('DcmDspDidWriteSessionRef') ?? [];
          for (const sid of sessionIds) {
            const short = sessionShortById.get(sid) ?? lookup.objectById.get(sid)?.shortName;
            if (short && !writeSessionNames.includes(short)) writeSessionNames.push(short);
          }
          const secIds =
            lookup.referencesByObject.get(child.objectId)?.get('DcmDspDidWriteSecurityLevelRef') ??
            [];
          for (const secId of secIds) {
            const lbl = securityLabelById.get(secId) ?? lookup.objectById.get(secId)?.shortName;
            if (lbl && !writeSecurityNames.includes(lbl)) writeSecurityNames.push(lbl);
          }
        }
      }
    }
    if (!readable && !writable) readable = true;
    if (
      !readSessionFullNames.length &&
      diag &&
      diag.didObject === obj.path &&
      diag.sessions.length
    ) {
      for (const lvl of diag.sessions) {
        const full =
          lvl === 1
            ? 'Default (0x01)'
            : lvl === 3
              ? 'Extended (0x03)'
              : `0x${lvl.toString(16).toUpperCase()}`;
        const short = lvl === 1 ? 'Default' : lvl === 3 ? 'Ext (0x03)' : full;
        readSessionFullNames.push(full);
        readSessionNames.push(short);
      }
    }

    // Extract DcmDspDidSignal children
    const bindings: DiagnosticDidSignalBinding[] = [];
    const didSignals = (lookup.childrenByParent.get(obj.objectId) ?? []).filter(
      (child) => shortDefName(child.definitionId) === 'DcmDspDidSignal',
    );
    let sumBytes = 0;
    let sumBits = 0;
    let hasSize = false;
    for (const sigChild of didSignals) {
      const byteOffsetField = getField(lookup, sigChild.objectId, 'DcmDspDidByteOffset');
      const dataRefField = getField(lookup, sigChild.objectId, 'DcmDspDidDataRef');
      const refState = effectiveFieldReference(dataRefField, changes);
      let targetObj: ObjectProjection | null = null;
      if (refState?.state === 'explicit') {
        if (refState.target?.kind === 'existing') {
          targetObj = lookup.objectById.get(refState.target.objectId) ?? null;
        } else if (refState.rawPath) {
          targetObj = lookup.objectByPath.get(refState.rawPath) ?? null;
        }
      }
      const sizeInfo = targetObj ? (dcmDataSizeById.get(targetObj.objectId) ?? null) : null;
      if (sizeInfo !== null) {
        sumBytes += sizeInfo.bytes;
        sumBits += sizeInfo.bits;
        hasSize = true;
      }
      const candidates = dataRefField
        ? [...fieldReferenceCandidates(projection, dataRefField)]
        : [];
      bindings.push({
        id: sigChild.objectId,
        objectId: sigChild.objectId,
        name: sigChild.shortName,
        byteOffset: parseNonNegativeInt(effectiveFieldLexeme(byteOffsetField, changes)) ?? 0,
        byteOffsetField,
        dataRefField,
        dataRefCandidates: candidates,
        targetName:
          targetObj?.shortName ??
          (refState?.state === 'explicit'
            ? (refState.rawPath.split('/').at(-1) ?? refState.rawPath)
            : '—'),
        targetObjectId: targetObj?.objectId ?? null,
        bitLength: sizeInfo?.bits ?? null,
        byteLength: sizeInfo?.bytes ?? null,
      });
    }
    bindings.sort((a, b) => a.byteOffset - b.byteOffset || a.name.localeCompare(b.name));

    const explicitDidSize = parseNonNegativeInt(effectiveFieldLexeme(didSizeField, changes));
    const totalBytes = hasSize ? sumBytes : explicitDidSize;
    const totalBits = hasSize ? sumBits : explicitDidSize !== null ? explicitDidSize * 8 : null;
    const exceedsBuffer =
      totalBytes !== null &&
      bufferBytes !== null &&
      bufferBytes >= 4 &&
      totalBytes > bufferBytes - 3;

    const staged =
      Boolean(didIdentifierField && findStagedChange(changes, didIdentifierField.fieldId)) ||
      Boolean(didUsedField && findStagedChange(changes, didUsedField.fieldId)) ||
      bindings.some(
        (b) =>
          Boolean(b.byteOffsetField && findStagedChange(changes, b.byteOffsetField.fieldId)) ||
          Boolean(b.dataRefField && findStagedChange(changes, b.dataRefField.fieldId)),
      );

    let ecucReadFnc: string | null = null;
    let ecucWriteFnc: string | null = null;
    for (const binding of bindings) {
      if (!binding.targetObjectId) continue;
      ecucReadFnc ??=
        effectiveFieldLexeme(
          getField(lookup, binding.targetObjectId, 'DcmDspDataReadFnc'),
          changes,
        ) || null;
      ecucWriteFnc ??=
        effectiveFieldLexeme(
          getField(lookup, binding.targetObjectId, 'DcmDspDataWriteFnc'),
          changes,
        ) || null;
    }
    const resolvedCallbacks = resolveDidCallbacks(
      bindings.map((binding) => binding.targetName),
      ecucReadFnc,
      ecucWriteFnc,
      symbols,
    );

    dids.push({
      id: obj.objectId,
      objectId: obj.objectId,
      path: obj.path,
      hexDisplay,
      rawIdentifier,
      name: obj.shortName,
      used,
      readable,
      writable,
      sessionsText: readSessionFullNames.length
        ? readSessionFullNames.join(' / ')
        : 'Default (0x01)',
      readSessionsText: readSessionNames.length ? readSessionNames.join(' / ') : 'Default / Ext',
      writeSessionsText: writeSessionNames.length ? writeSessionNames.join(' / ') : 'Default / Ext',
      writeSecurityText: writeSecurityNames.length ? writeSecurityNames.join(' / ') : '',
      didIdentifierField,
      didUsedField,
      bindings,
      totalBytes,
      totalBits,
      exceedsBuffer,
      staged,
      readCallbackSymbol: resolvedCallbacks.readCallbackSymbol,
      writeCallbackSymbol: resolvedCallbacks.writeCallbackSymbol,
      callbackSourcePath: resolvedCallbacks.callbackSourcePath,
      callbackResolutionStatus: resolvedCallbacks.callbackResolutionStatus,
    });
  }

  // Fallback if integration description reports a DID not found in ECUC DcmDspDid
  if (!dids.length && diag) {
    const fallbackDataName = diag.data.split('/').at(-1) ?? diag.data;
    const fallbackCallbacks = resolveDidCallbacks([fallbackDataName], null, null, symbols);
    dids.push({
      id: diag.didObject,
      objectId: lookup.objectByPath.get(diag.didObject)?.objectId ?? null,
      path: diag.didObject,
      hexDisplay: formatHexIdentifier(diag.did, 4),
      rawIdentifier: String(diag.did),
      name: diag.didObject.split('/').at(-1) ?? diag.data.split('/').at(-1) ?? 'DID',
      used: true,
      readable: true,
      writable: false,
      sessionsText: diag.sessions
        .map((lvl) =>
          lvl === 1 ? 'Default (0x01)' : lvl === 3 ? 'Extended (0x03)' : `0x${lvl.toString(16)}`,
        )
        .join(' / '),
      readSessionsText: diag.sessions
        .map((lvl) => (lvl === 1 ? 'Default' : lvl === 3 ? 'Ext (0x03)' : `0x${lvl.toString(16)}`))
        .join(' / '),
      writeSessionsText: '',
      writeSecurityText: '',
      didIdentifierField: null,
      didUsedField: null,
      bindings: [
        {
          id: diag.data,
          objectId: lookup.objectByPath.get(diag.data)?.objectId ?? '',
          name: diag.data.split('/').at(-1) ?? diag.data,
          byteOffset: 0,
          byteOffsetField: null,
          dataRefField: null,
          dataRefCandidates: [],
          targetName: fallbackDataName,
          targetObjectId: lookup.objectByPath.get(diag.data)?.objectId ?? null,
          bitLength: null,
          byteLength: null,
        },
      ],
      totalBytes: null,
      totalBits: null,
      exceedsBuffer: false,
      staged: false,
      readCallbackSymbol: fallbackCallbacks.readCallbackSymbol,
      writeCallbackSymbol: fallbackCallbacks.writeCallbackSymbol,
      callbackSourcePath: fallbackCallbacks.callbackSourcePath,
      callbackResolutionStatus: fallbackCallbacks.callbackResolutionStatus,
    });
  }

  return dids;
}
