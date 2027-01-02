import type {
  ConfigurationChange,
  FieldDescriptor,
  IntegrationInspection,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import { fieldState } from '../../project/projectGroups';
import type { ObjectMarks } from '../../project/projectGroups';
import { getCachedProjectionBaseline } from '../../project/state';
import { parseCanIfIdType } from '../../../shared/canIdType';
import {
  analyzeFrameBitLayout,
  endianFromLexeme,
  formatHexIdentifier,
  parseNonNegativeInt,
} from '../bitLayout';
import type { BitSignalInput, FrameBitAnalysis, SignalEndianness } from '../bitLayout';
import {
  collectCanChannels,
  physicalChannelDisplayName,
  resolveChannelForCanIfPdu,
} from './canChannels';
import type { CommChannelInfo } from './canChannels';
import { formatSignalScaling, lookupFrameDbcMeta, lookupSignalScaling } from './signalScaling';
import type { FrameDbcMeta, SignalScalingMeta, SignalValueDescription } from './signalScaling';
import {
  effectiveFieldLexeme,
  findStagedChange,
  formatSecondsOrMs,
  getField,
  getFieldOnDescendant,
  indexProjection,
  sameArrayOrBothEmpty,
  shortDefName,
} from './shared';

export type CommSignalGroupSummary = {
  id: string;
  name: string;
  path: string;
  memberIds: string[];
};

export type CommSignalView = BitSignalInput & {
  objectId: string | null;
  comSignalPath: string | null;
  iSignalPath: string | null;
  port: string | null;
  signed: boolean;
  isByteArray: boolean;
  byteLength: number | null;
  signalGroupId: string | null;
  signalGroupName: string | null;
  signalGroupPath: string | null;
  signalTypeLexeme: string;
  initValue: string;
  unit: string;
  scaleText: string;
  scalingMeta: SignalScalingMeta | null;
  comment: string | null;
  valueDescriptions: readonly SignalValueDescription[];
  timeoutMs: number | null;
  firstTimeoutMs: number | null;
  startBitField: FieldDescriptor | null;
  bitLengthField: FieldDescriptor | null;
  signalLengthField: FieldDescriptor | null;
  endianField: FieldDescriptor | null;
  signalTypeField: FieldDescriptor | null;
  initValueField: FieldDescriptor | null;
  timeoutField: FieldDescriptor | null;
  firstTimeoutField: FieldDescriptor | null;
  staged: boolean;
  modified: boolean;
};

export type CommFrameView = {
  id: string;
  channelId: string;
  name: string;
  canIdDisplay: string;
  canIdRaw: string;
  idType: '11-bit' | '29-bit';
  isFd: boolean;
  acceptsFd: boolean;
  dlc: number;
  direction: 'TX' | 'RX';
  periodText: string;
  comment: string | null;
  objectId: string | null;
  comPduObjectId: string | null;
  canIdField: FieldDescriptor | null;
  idTypeField: FieldDescriptor | null;
  dlcField: FieldDescriptor | null;
  periodField: FieldDescriptor | null;
  signals: CommSignalView[];
  signalGroups: CommSignalGroupSummary[];
  analysis: FrameBitAnalysis;
  ecucErrors: number;
  staged: boolean;
  modified: boolean;
};

export type GatewayRouteView = {
  id: string;
  path: string;
  pduName: string;
  sourceChannel: string;
  sourceCanId: string;
  targetChannel: string;
  targetCanId: string;
  length: number | null;
  targetLength: number | null;
  mode: 'gateway' | 'local';
  sourceModule: string;
  destinationModule: string;
  objectId: string | null;
};

export type CommunicationModel = {
  stagedChangeIds: ReadonlySet<string>;
  channels: CommChannelInfo[];
  frames: CommFrameView[];
  routes: GatewayRouteView[];
  gatewayCount: number;
  totalFrames: number;
  totalSignals: number;
  totalBitIssues: number;
};

function isSignedType(lexeme: string, nativeType?: string): boolean {
  const combined = `${lexeme} ${nativeType ?? ''}`.toUpperCase();
  return /\bSINT\d*\b|\bINT\d+_T\b|\bSIGNED\b/.test(combined);
}

function isByteArrayType(lexeme: string, nativeType?: string): boolean {
  const combined = `${lexeme} ${nativeType ?? ''}`.toUpperCase();
  return /\bUINT8_N\b|\bUINT8_DYN\b/.test(combined);
}

function defaultBitWidthForType(typeUpper: string): number {
  if (typeUpper === 'FLOAT32') return 32;
  if (typeUpper === 'FLOAT64') return 64;
  if (typeUpper === 'BOOLEAN') return 1;
  return 8;
}

type CommCacheEntry = {
  inspection: IntegrationInspection | null;
  changes: readonly ConfigurationChange[];
  marks: ReadonlyMap<string, ObjectMarks>;
  savedValues: Readonly<Record<string, string>> | null;
  scalingBySignal: ReadonlyMap<string, SignalScalingMeta> | null;
  frameMetaByFrame: ReadonlyMap<string, FrameDbcMeta> | null;
  iSignalPathByMappingPath: ReadonlyMap<string, string> | null;
  result: CommunicationModel;
};

function sameMapOrBothEmpty<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>): boolean {
  return a === b || (a.size === 0 && b.size === 0);
}

const communicationModelCache = new WeakMap<ProjectProjection, CommCacheEntry[]>();

export function buildCommunicationModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  marks: ReadonlyMap<string, ObjectMarks>,
  savedValues: Readonly<Record<string, string>> | null,
  scalingBySignal?: ReadonlyMap<string, SignalScalingMeta> | null,
  frameMetaByFrame?: ReadonlyMap<string, FrameDbcMeta> | null,
  iSignalPathByMappingPath?: ReadonlyMap<string, string> | null,
): CommunicationModel {
  if (!projection) {
    return {
      stagedChangeIds: new Set(),
      channels: [],
      frames: [],
      routes: [],
      gatewayCount: 0,
      totalFrames: 0,
      totalSignals: 0,
      totalBitIssues: 0,
    };
  }
  const normalizedScaling = scalingBySignal && scalingBySignal.size > 0 ? scalingBySignal : null;
  const normalizedFrames = frameMetaByFrame && frameMetaByFrame.size > 0 ? frameMetaByFrame : null;
  const normalizedMappings =
    iSignalPathByMappingPath && iSignalPathByMappingPath.size > 0 ? iSignalPathByMappingPath : null;
  const bucket = communicationModelCache.get(projection);
  const hit = bucket?.find(
    (entry) =>
      entry.inspection === inspection &&
      sameArrayOrBothEmpty(entry.changes, changes) &&
      sameMapOrBothEmpty(entry.marks, marks) &&
      entry.savedValues === savedValues &&
      entry.scalingBySignal === normalizedScaling &&
      entry.frameMetaByFrame === normalizedFrames &&
      entry.iSignalPathByMappingPath === normalizedMappings,
  );
  if (hit) return hit.result;
  const result = computeCommunicationModel(
    projection,
    inspection,
    changes,
    marks,
    savedValues,
    normalizedScaling,
    normalizedFrames,
    normalizedMappings,
  );
  const entry: CommCacheEntry = {
    inspection,
    changes,
    marks,
    savedValues,
    scalingBySignal: normalizedScaling,
    frameMetaByFrame: normalizedFrames,
    iSignalPathByMappingPath: normalizedMappings,
    result,
  };
  if (bucket) {
    if (bucket.length >= 4) bucket.shift();
    bucket.push(entry);
  } else {
    communicationModelCache.set(projection, [entry]);
  }
  return result;
}

type ExplicitRefTarget = {
  targetId: string | null;
  rawPath: string;
  dest: string;
};

function collectExplicitRefTargets(
  lookup: ReturnType<typeof indexProjection>,
  objectId: string,
  refDefShortName: string,
): ExplicitRefTarget[] {
  const byFieldId = new Map<string, ExplicitRefTarget>();
  for (const field of lookup.byObjectIdList.get(objectId) ?? []) {
    if (shortDefName(field.definitionId) !== refDefShortName) continue;
    if (field.reference?.state !== 'explicit') continue;
    const targetId =
      field.reference.target?.kind === 'existing' ? field.reference.target.objectId : null;
    const rawPath =
      field.reference.rawPath || (targetId ? (lookup.objectById.get(targetId)?.path ?? '') : '');
    byFieldId.set(field.fieldId, {
      targetId,
      rawPath,
      dest: field.reference.dest || '',
    });
  }
  for (const edge of lookup.referencesByNodeId.get(objectId) ?? []) {
    if (edge.objectId !== objectId) continue;
    const field = lookup.byFieldId.get(edge.fieldId);
    if (!field || shortDefName(field.definitionId) !== refDefShortName) continue;
    if (field.reference && field.reference.state !== 'explicit') continue;
    const targetId = edge.targetId ?? null;
    const rawPath = edge.rawPath || (targetId ? (lookup.objectById.get(targetId)?.path ?? '') : '');
    const dest = edge.dest || '';
    const existing = byFieldId.get(edge.fieldId);
    if (!existing) {
      if (targetId || rawPath) byFieldId.set(edge.fieldId, { targetId, rawPath, dest });
    } else {
      if (!existing.targetId && targetId) existing.targetId = targetId;
      if (!existing.rawPath && rawPath) existing.rawPath = rawPath;
      if (!existing.dest && dest) existing.dest = dest;
    }
  }
  return [...byFieldId.values()];
}

function resolveCanonicalISignalPath(
  sigObj: ObjectProjection,
  lookup: ReturnType<typeof indexProjection>,
  planSig: { signal?: string } | undefined,
  iSignalPathByMappingPath?: ReadonlyMap<string, string> | null,
): string | null {
  if (planSig?.signal && planSig.signal.startsWith('/')) {
    return planSig.signal;
  }
  const sysRefs = collectExplicitRefTargets(
    lookup,
    sigObj.objectId,
    'ComSystemTemplateSystemSignalRef',
  );
  if (sysRefs.length !== 1) return null;
  const sysRef = sysRefs[0]!;
  const targetObj =
    (sysRef.targetId ? lookup.objectById.get(sysRef.targetId) : null) ??
    (sysRef.rawPath ? lookup.objectByPath.get(sysRef.rawPath) : null) ??
    null;

  if (targetObj) {
    if (targetObj.kind === 'I-SIGNAL') {
      return targetObj.path.startsWith('/') ? targetObj.path : null;
    }
    if (targetObj.kind === 'I-SIGNAL-TO-I-PDU-MAPPING') {
      const iSigRefs = collectExplicitRefTargets(lookup, targetObj.objectId, 'I-SIGNAL-REF');
      const resolvedPaths = new Set<string>();
      for (const ref of iSigRefs) {
        const refPath =
          (ref.targetId ? lookup.objectById.get(ref.targetId)?.path : null) ?? ref.rawPath;
        if (refPath && refPath.startsWith('/')) {
          resolvedPaths.add(refPath);
        }
      }
      if (resolvedPaths.size > 1) return null;
      if (resolvedPaths.size === 1) return [...resolvedPaths][0]!;
      const fromExtract = iSignalPathByMappingPath?.get(targetObj.path);
      return fromExtract && fromExtract.startsWith('/') ? fromExtract : null;
    }
    return null;
  }

  if (sysRef.dest === 'I-SIGNAL' && sysRef.rawPath.startsWith('/')) {
    return sysRef.rawPath;
  }
  if (sysRef.rawPath) {
    const fromExtract = iSignalPathByMappingPath?.get(sysRef.rawPath);
    if (fromExtract && fromExtract.startsWith('/')) return fromExtract;
  }
  return null;
}

function computeCommunicationModel(
  projection: ProjectProjection,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  marks: ReadonlyMap<string, ObjectMarks>,
  savedValues: Readonly<Record<string, string>> | null,
  scalingBySignal?: ReadonlyMap<string, SignalScalingMeta> | null,
  frameMetaByFrame?: ReadonlyMap<string, FrameDbcMeta> | null,
  iSignalPathByMappingPath?: ReadonlyMap<string, string> | null,
): CommunicationModel {
  const lookup = indexProjection(projection);
  const stagedChangeIds = new Set<string>();
  function collectDrafts(fields: FieldDescriptor[]) {
    let staged = false;
    for (const field of fields) {
      const change = findStagedChange(changes, field.fieldId);
      if (!change) continue;
      staged = true;
      if (change.op === 'set-value') stagedChangeIds.add(change.changeId);
    }
    return staged;
  }
  const plan = inspection?.description ?? null;

  const { channelMap, channelNameByPhysicalPath, resolvePhysicalChannelId } = collectCanChannels(
    projection,
    plan,
    lookup,
    changes,
  );

  // Map CanIf PDU path -> real channel ID from composition network endpoints when available.
  const channelByCanIfPdu = new Map<string, string>();
  const signalPlanByComSignal = new Map<string, NonNullable<typeof plan>['signals'][number]>();
  const signalPlanByCanIfPdu = new Map<string, NonNullable<typeof plan>['signals'][number][]>();

  if (plan) {
    const endpointChannel = new Map<string, string>();
    for (const ep of plan.composition?.networkEndpoints ?? []) {
      const resolvedId =
        resolvePhysicalChannelId(ep.channel) ??
        physicalChannelDisplayName(ep.channel, ep.network, ep.channel);
      endpointChannel.set(ep.transport.canIfPdu, resolvedId);
    }
    for (const sig of plan.signals) {
      signalPlanByComSignal.set(sig.comSignal, sig);
      let list = signalPlanByCanIfPdu.get(sig.canIfPdu);
      if (!list) signalPlanByCanIfPdu.set(sig.canIfPdu, (list = []));
      list.push(sig);
      const ch = endpointChannel.get(sig.canIfPdu);
      if (ch) channelByCanIfPdu.set(sig.canIfPdu, ch);
    }
  }

  // Map global EcuC Pdu objectId -> ComIPdu objectId
  const comPduByGlobalPdu = new Map<string, ObjectProjection>();
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'ComIPdu') continue;
    const globalRef = lookup.referencesByObject.get(obj.objectId)?.get('ComPduIdRef')?.[0];
    if (globalRef) comPduByGlobalPdu.set(globalRef, obj);
  }

  // Helper to build a CommSignalView from a real ComSignal object (and optional Plan signal).
  const isCleanSelfBaseline =
    savedValues !== null &&
    !projection.dirty &&
    savedValues === getCachedProjectionBaseline(projection);
  const isFieldModified = (field: FieldDescriptor | null) => {
    if (!field || !savedValues || isCleanSelfBaseline) return false;
    return savedValues[field.fieldId] !== fieldState(field);
  };

  const buildSignalFromEcuc = (
    sigObj: ObjectProjection,
    planSig?: NonNullable<typeof plan>['signals'][number],
    groupObj?: ObjectProjection | null,
  ): CommSignalView => {
    const startBitField = getField(lookup, sigObj.objectId, 'ComBitPosition');
    const bitLengthField = getField(lookup, sigObj.objectId, 'ComBitSize');
    const signalLengthField = getField(lookup, sigObj.objectId, 'ComSignalLength');
    const endianField = getField(lookup, sigObj.objectId, 'ComSignalEndianness');
    const signalTypeField = getField(lookup, sigObj.objectId, 'ComSignalType');
    const initValueField = getField(lookup, sigObj.objectId, 'ComSignalInitValue');
    const timeoutField =
      getField(lookup, sigObj.objectId, 'ComTimeout') ??
      (groupObj ? getField(lookup, groupObj.objectId, 'ComTimeout') : null);
    const firstTimeoutField =
      getField(lookup, sigObj.objectId, 'ComFirstTimeout') ??
      (groupObj ? getField(lookup, groupObj.objectId, 'ComFirstTimeout') : null);

    const startBitLex = effectiveFieldLexeme(startBitField, changes);
    const bitLenLex = effectiveFieldLexeme(bitLengthField, changes);
    const signalLenLex = effectiveFieldLexeme(signalLengthField, changes);
    const endianLex = effectiveFieldLexeme(endianField, changes);
    const sigTypeLex = effectiveFieldLexeme(signalTypeField, changes);
    const initLex = effectiveFieldLexeme(initValueField, changes);
    const timeoutLex = effectiveFieldLexeme(timeoutField, changes);
    const firstTimeoutLex = effectiveFieldLexeme(firstTimeoutField, changes);

    const sigTypeUpper = (sigTypeLex || planSig?.nativeType || '').toUpperCase();
    const isByteArray = isByteArrayType(sigTypeLex, planSig?.nativeType);
    const startBit = parseNonNegativeInt(startBitLex) ?? planSig?.startBit ?? 0;

    let bitLength: number;
    let byteLength: number | null = null;
    if (isByteArray) {
      const parsedBytes = parseNonNegativeInt(signalLenLex);
      if (parsedBytes !== null && parsedBytes > 0) {
        byteLength = parsedBytes;
        bitLength = parsedBytes * 8;
      } else if (planSig?.bitLength && planSig.bitLength > 0) {
        bitLength = planSig.bitLength;
        byteLength = Math.max(1, Math.ceil(planSig.bitLength / 8));
      } else {
        const fallbackBits = parseNonNegativeInt(bitLenLex) ?? 8;
        bitLength = Math.max(8, Math.ceil(fallbackBits / 8) * 8);
        byteLength = bitLength / 8;
      }
    } else {
      bitLength =
        parseNonNegativeInt(bitLenLex) ??
        planSig?.bitLength ??
        defaultBitWidthForType(sigTypeUpper);
    }

    const endian: SignalEndianness = endianLex
      ? endianFromLexeme(endianLex, planSig?.bigEndian ?? false)
      : isByteArray
        ? 'Opaque'
        : planSig?.bigEndian
          ? 'Motorola'
          : 'Intel';
    const signed = isSignedType(sigTypeLex, planSig?.nativeType);

    const fields = [
      startBitField,
      bitLengthField,
      signalLengthField,
      endianField,
      signalTypeField,
      initValueField,
      timeoutField,
      firstTimeoutField,
    ].filter((f): f is FieldDescriptor => f !== null);
    const staged = collectDrafts(fields);
    const modified = fields.some((f) => isFieldModified(f));

    // AUTOSAR ComTimeout & ComFirstTimeout are always expressed in seconds (0 disables monitoring).
    let timeoutMs: number | null = planSig?.deadlineMs ?? null;
    const parsedTimeout = Number.parseFloat(timeoutLex);
    if (Number.isFinite(parsedTimeout)) {
      timeoutMs = parsedTimeout > 0 ? Math.round(parsedTimeout * 1000) : null;
    }
    let firstTimeoutMs: number | null = null;
    const parsedFirstTimeout = Number.parseFloat(firstTimeoutLex);
    if (Number.isFinite(parsedFirstTimeout) && parsedFirstTimeout >= 0) {
      firstTimeoutMs = Math.round(parsedFirstTimeout * 1000);
    }

    const iSignalPath = resolveCanonicalISignalPath(
      sigObj,
      lookup,
      planSig,
      iSignalPathByMappingPath,
    );
    const scalingMeta = iSignalPath
      ? (scalingBySignal?.get(iSignalPath) ?? null)
      : lookupSignalScaling(scalingBySignal, sigObj.shortName, planSig);
    return {
      id: sigObj.objectId,
      objectId: sigObj.objectId,
      comSignalPath: sigObj.path,
      iSignalPath,
      port: planSig?.port ?? null,
      name: sigObj.shortName,
      startBit,
      bitLength,
      endian,
      byteAligned: isByteArray,
      signed,
      isByteArray,
      byteLength,
      signalGroupId: groupObj?.objectId ?? null,
      signalGroupName: groupObj?.shortName ?? null,
      signalGroupPath: groupObj?.path ?? null,
      signalTypeLexeme: sigTypeLex || (planSig?.nativeType ?? (signed ? 'SINT32' : 'UINT32')),
      initValue: initLex || (planSig !== undefined ? String(planSig.initialValue) : '0'),
      unit: scalingMeta?.unit || startBitField?.unit || 'raw',
      scaleText: formatSignalScaling(scalingMeta),
      scalingMeta,
      comment: scalingMeta?.comment?.trim() || null,
      valueDescriptions: scalingMeta?.valueDescriptions ?? [],
      timeoutMs,
      firstTimeoutMs,
      startBitField,
      bitLengthField,
      signalLengthField,
      endianField,
      signalTypeField,
      initValueField,
      timeoutField,
      firstTimeoutField,
      staged,
      modified,
    };
  };

  // Identify diagnostic CanIf PDUs so we don't confuse them or can keep CAN frames focused on communication
  const diagCanIfPaths = new Set<string>();
  if (plan?.diagnosticTransport) {
    // Diagnostic PDUs are still real CanIf PDUs; we keep Com-linked frames and CanIf frames without ComIPdu
    // unless they are CanTp N-PDUs.
    if (plan.diagnosticTransport.rxNpdu) diagCanIfPaths.add(plan.diagnosticTransport.rxNpdu);
    if (plan.diagnosticTransport.txNpdu) diagCanIfPaths.add(plan.diagnosticTransport.txNpdu);
  }

  const frames: CommFrameView[] = [];
  const defaultChannelId = [...channelMap.keys()][0] ?? 'CAN0';
  const ensureChannel = (id: string, isFd: boolean) => {
    if (!channelMap.has(id)) {
      channelMap.set(id, {
        id,
        name: id,
        fdEnabled: isFd,
        nominalBitrate: 500_000,
        dataBitrate: isFd ? 2_000_000 : null,
        maxDlc: isFd ? 64 : 8,
        frameCount: 0,
        signalCount: 0,
        hasConflict: false,
        controllerId: null,
        controllerObjectId: null,
        clusterPath: null,
        physicalChannelPath: null,
      });
    } else if (isFd) {
      const ch = channelMap.get(id)!;
      ch.fdEnabled = true;
      ch.maxDlc = 64;
    }
    return id;
  };

  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    const isTx = defTail === 'CanIfTxPduCfg';
    const isRx = defTail === 'CanIfRxPduCfg';
    if (!isTx && !isRx) continue;

    // Skip pure CanTp diagnostic PDUs and CanNm NM PDUs from the Com signal matrix
    const ulField = getField(
      lookup,
      obj.objectId,
      'CanIfTxPduUserTxConfirmationUL',
      'CanIfRxPduUserRxIndicationUL',
    );
    const ulLex = effectiveFieldLexeme(ulField, changes).toUpperCase();
    if (ulLex === 'CAN_TP' || ulLex === 'CAN_NM' || diagCanIfPaths.has(obj.path)) continue;

    const canIdField = getField(lookup, obj.objectId, 'CanIfTxPduCanId', 'CanIfRxPduCanId');
    const idTypeField = getField(
      lookup,
      obj.objectId,
      'CanIfTxPduCanIdType',
      'CanIfRxPduCanIdType',
    );
    const dlcField = getField(
      lookup,
      obj.objectId,
      'CanIfTxPduDataLength',
      'CanIfRxPduDataLength',
      'CanIfTxPduDlc',
      'CanIfRxPduDlc',
    );

    const globalPduId = lookup.referencesByObject
      .get(obj.objectId)
      ?.get(isTx ? 'CanIfTxPduRef' : 'CanIfRxPduRef')?.[0];
    const comPduObj = globalPduId ? (comPduByGlobalPdu.get(globalPduId) ?? null) : null;
    const globalPduLengthField = globalPduId ? getField(lookup, globalPduId, 'PduLength') : null;
    const effectiveDlcField = dlcField ?? globalPduLengthField;

    const planSigs = signalPlanByCanIfPdu.get(obj.path) ?? [];
    const primaryPlanSig = planSigs[0];

    const idTypeLex = effectiveFieldLexeme(idTypeField, changes);
    const { isFd, isExtended, acceptsFd } = parseCanIfIdType(idTypeLex, isRx, primaryPlanSig);

    const canIdRaw =
      effectiveFieldLexeme(canIdField, changes) ||
      (primaryPlanSig ? String(primaryPlanSig.canId) : '');
    const canIdDisplay = formatHexIdentifier(canIdRaw, isExtended ? 8 : 3);

    const dlcParsed = parseNonNegativeInt(effectiveFieldLexeme(effectiveDlcField, changes));
    const dlc = Math.max(1, Math.min(64, dlcParsed ?? primaryPlanSig?.dlc ?? 8));

    // Resolve channel
    const resolvedChannel =
      channelByCanIfPdu.get(obj.path) ??
      resolveChannelForCanIfPdu(lookup, obj.objectId, isTx) ??
      defaultChannelId;
    const channelId = ensureChannel(resolvedChannel, isFd);

    // Collect signals from ComIPdu -> ComIPduSignalRef & ComIPduSignalGroupRef
    const signals: CommSignalView[] = [];
    const signalGroups: CommSignalGroupSummary[] = [];
    const seenSigIds = new Set<string>();
    const seenGroupIds = new Set<string>();
    const comSigRefIds = comPduObj
      ? (lookup.referencesByObject.get(comPduObj.objectId)?.get('ComIPduSignalRef') ?? [])
      : [];
    for (const sigObjId of comSigRefIds) {
      const sigObj = lookup.objectById.get(sigObjId);
      if (!sigObj || seenSigIds.has(sigObj.objectId)) continue;
      seenSigIds.add(sigObj.objectId);
      signals.push(buildSignalFromEcuc(sigObj, signalPlanByComSignal.get(sigObj.path)));
    }
    const comGroupRefIds = comPduObj
      ? (lookup.referencesByObject.get(comPduObj.objectId)?.get('ComIPduSignalGroupRef') ?? [])
      : [];
    for (const groupObjId of comGroupRefIds) {
      const groupObj = lookup.objectById.get(groupObjId);
      if (!groupObj || seenGroupIds.has(groupObj.objectId)) continue;
      seenGroupIds.add(groupObj.objectId);
      const memberIds: string[] = [];
      for (const child of lookup.childrenByParent.get(groupObj.objectId) ?? []) {
        if (shortDefName(child.definitionId) !== 'ComGroupSignal') continue;
        if (seenSigIds.has(child.objectId)) continue;
        seenSigIds.add(child.objectId);
        memberIds.push(child.objectId);
        signals.push(buildSignalFromEcuc(child, signalPlanByComSignal.get(child.path), groupObj));
      }
      signalGroups.push({
        id: groupObj.objectId,
        name: groupObj.shortName,
        path: groupObj.path,
        memberIds,
      });
    }
    // Include any plan signals linked to this CanIf PDU not already found via ComIPdu refs
    for (const pSig of planSigs) {
      const sigObj = lookup.objectByPath.get(pSig.comSignal);
      if (sigObj && !seenSigIds.has(sigObj.objectId)) {
        seenSigIds.add(sigObj.objectId);
        const parentGroup =
          shortDefName(sigObj.definitionId) === 'ComGroupSignal' && sigObj.parentId
            ? (lookup.objectById.get(sigObj.parentId) ?? null)
            : null;
        if (parentGroup) {
          let summary = signalGroups.find((g) => g.id === parentGroup.objectId);
          if (!summary) {
            summary = {
              id: parentGroup.objectId,
              name: parentGroup.shortName,
              path: parentGroup.path,
              memberIds: [],
            };
            signalGroups.push(summary);
            seenGroupIds.add(parentGroup.objectId);
          }
          summary.memberIds.push(sigObj.objectId);
        }
        signals.push(buildSignalFromEcuc(sigObj, pSig, parentGroup));
      } else if (!sigObj) {
        const pName = pSig.comSignal.split('/').at(-1) ?? pSig.port.split('/').at(-1) ?? pSig.port;
        const pISignalPath = pSig.signal && pSig.signal.startsWith('/') ? pSig.signal : null;
        const scalingMeta = pISignalPath
          ? (scalingBySignal?.get(pISignalPath) ?? null)
          : lookupSignalScaling(scalingBySignal, pName, pSig);
        const pIsByteArray = isByteArrayType('', pSig.nativeType);
        signals.push({
          id: `plan:${pSig.port}`,
          objectId: null,
          comSignalPath: pSig.comSignal,
          iSignalPath: pISignalPath,
          port: pSig.port,
          name: pName,
          startBit: pSig.startBit,
          bitLength: pSig.bitLength,
          endian: pIsByteArray ? 'Opaque' : pSig.bigEndian ? 'Motorola' : 'Intel',
          byteAligned: pIsByteArray,
          signed: isSignedType('', pSig.nativeType),
          isByteArray: pIsByteArray,
          byteLength: pIsByteArray ? Math.max(1, Math.ceil(pSig.bitLength / 8)) : null,
          signalGroupId: null,
          signalGroupName: null,
          signalGroupPath: null,
          signalTypeLexeme: pSig.nativeType,
          initValue: String(pSig.initialValue),
          unit: scalingMeta?.unit || 'raw',
          scaleText: formatSignalScaling(scalingMeta),
          scalingMeta,
          comment: scalingMeta?.comment?.trim() || null,
          valueDescriptions: scalingMeta?.valueDescriptions ?? [],
          timeoutMs: pSig.deadlineMs,
          firstTimeoutMs: null,
          startBitField: null,
          bitLengthField: null,
          signalLengthField: null,
          endianField: null,
          signalTypeField: null,
          initValueField: null,
          timeoutField: null,
          firstTimeoutField: null,
          staged: false,
          modified: false,
        });
      }
    }

    signals.sort((a, b) => a.startBit - b.startBit || a.name.localeCompare(b.name));

    // Period / timeout
    const periodField = comPduObj
      ? getFieldOnDescendant(lookup, comPduObj.objectId, 'ComTxModeTimePeriod')
      : null;
    let periodText = '—';
    if (isTx) {
      const periodLex = effectiveFieldLexeme(periodField, changes);
      if (periodLex) periodText = formatSecondsOrMs(periodLex);
      else if (primaryPlanSig?.transmitPeriodMs)
        periodText = `${primaryPlanSig.transmitPeriodMs} ms`;
    } else {
      const rxTimeout =
        signals.find((s) => s.timeoutMs !== null)?.timeoutMs ?? primaryPlanSig?.deadlineMs ?? null;
      if (rxTimeout) periodText = `T: ${rxTimeout} ms`;
    }

    const analysis = analyzeFrameBitLayout(dlc, signals);
    const frameFields = [canIdField, idTypeField, effectiveDlcField, periodField].filter(
      (f): f is FieldDescriptor => f !== null,
    );
    const frameStaged = collectDrafts(frameFields) || signals.some((s) => s.staged);
    const frameModified =
      frameFields.some((f) => isFieldModified(f)) || signals.some((s) => s.modified);
    const groupErrors = signalGroups.reduce(
      (sum, grp) => sum + (marks.get(grp.id)?.errors ?? 0),
      0,
    );
    const ecucErrors =
      (marks.get(obj.objectId)?.errors ?? 0) +
      (comPduObj ? (marks.get(comPduObj.objectId)?.errors ?? 0) : 0) +
      groupErrors;

    const frameName = comPduObj?.shortName ?? obj.shortName;
    const frameMeta = lookupFrameDbcMeta(frameMetaByFrame, frameName, primaryPlanSig?.frame);
    frames.push({
      id: obj.objectId,
      channelId,
      name: frameName,
      canIdDisplay,
      canIdRaw,
      idType: isExtended ? '29-bit' : '11-bit',
      isFd,
      acceptsFd,
      dlc,
      direction: isTx ? 'TX' : 'RX',
      periodText,
      comment: frameMeta?.comment?.trim() || null,
      objectId: obj.objectId,
      comPduObjectId: comPduObj?.objectId ?? null,
      canIdField,
      idTypeField,
      dlcField: effectiveDlcField,
      periodField,
      signals,
      signalGroups,
      analysis,
      ecucErrors,
      staged: frameStaged,
      modified: frameModified,
    });
  }

  // Fallback for projects with plan signals but no CanIfTxPduCfg/CanIfRxPduCfg containers
  if (!frames.length && plan?.signals?.length) {
    const byFrame = new Map<string, NonNullable<typeof plan>['signals']>();
    for (const sig of plan.signals) {
      const frameKey = sig.frame || sig.canIfPdu || sig.port || `frame:${sig.canId}`;
      let list = byFrame.get(frameKey);
      if (!list) byFrame.set(frameKey, (list = []));
      list.push(sig);
    }
    for (const [framePath, list] of byFrame.entries()) {
      const first = list[0];
      const channelId = ensureChannel(
        (first.canIfPdu ? channelByCanIfPdu.get(first.canIfPdu) : undefined) ?? defaultChannelId,
        Boolean(first.fd),
      );
      const signals: CommSignalView[] = list.map((sig) => {
        const sName =
          sig.comSignal?.split('/').at(-1) ?? sig.port?.split('/').at(-1) ?? sig.port ?? 'Signal';
        const sISignalPath = sig.signal && sig.signal.startsWith('/') ? sig.signal : null;
        const scalingMeta = sISignalPath
          ? (scalingBySignal?.get(sISignalPath) ?? null)
          : lookupSignalScaling(scalingBySignal, sName, sig);
        const sIsByteArray = isByteArrayType('', sig.nativeType);
        const sBitLen = sig.bitLength ?? 8;
        return {
          id: `plan:${sig.port}`,
          objectId: sig.comSignal
            ? (lookup.objectByPath.get(sig.comSignal)?.objectId ?? null)
            : null,
          comSignalPath: sig.comSignal ?? null,
          iSignalPath: sISignalPath,
          port: sig.port ?? null,
          name: sName,
          startBit: sig.startBit ?? 0,
          bitLength: sBitLen,
          endian: sIsByteArray ? 'Opaque' : sig.bigEndian ? 'Motorola' : 'Intel',
          byteAligned: sIsByteArray,
          signed: isSignedType('', sig.nativeType),
          isByteArray: sIsByteArray,
          byteLength: sIsByteArray ? Math.max(1, Math.ceil(sBitLen / 8)) : null,
          signalGroupId: null,
          signalGroupName: null,
          signalGroupPath: null,
          signalTypeLexeme: sig.nativeType ?? 'UINT32',
          initValue: String(sig.initialValue ?? 0),
          unit: scalingMeta?.unit || 'raw',
          scaleText: formatSignalScaling(scalingMeta),
          scalingMeta,
          comment: scalingMeta?.comment?.trim() || null,
          valueDescriptions: scalingMeta?.valueDescriptions ?? [],
          timeoutMs: sig.deadlineMs ?? null,
          firstTimeoutMs: null,
          startBitField: null,
          bitLengthField: null,
          signalLengthField: null,
          endianField: null,
          signalTypeField: null,
          initValueField: null,
          timeoutField: null,
          firstTimeoutField: null,
          staged: false,
          modified: false,
        };
      });
      const dlc = Math.max(1, Math.min(64, first.dlc || 8));
      const analysis = analyzeFrameBitLayout(dlc, signals);
      const fallbackName = framePath.split('/').at(-1) ?? framePath;
      const fallbackMeta = lookupFrameDbcMeta(
        frameMetaByFrame,
        fallbackName,
        first.frame ?? framePath,
      );
      frames.push({
        id: framePath,
        channelId,
        name: fallbackName,
        canIdDisplay: formatHexIdentifier(first.canId, first.extended ? 8 : 3),
        canIdRaw: String(first.canId ?? ''),
        idType: first.extended ? '29-bit' : '11-bit',
        isFd: Boolean(first.fd),
        acceptsFd: Boolean(first.receive && !first.fd && first.acceptsFd),
        dlc,
        direction: first.receive ? 'RX' : 'TX',
        periodText: first.transmitPeriodMs
          ? `${first.transmitPeriodMs} ms`
          : first.deadlineMs
            ? `T: ${first.deadlineMs} ms`
            : '—',
        comment: fallbackMeta?.comment?.trim() || null,
        objectId: first.canIfPdu
          ? (lookup.objectByPath.get(first.canIfPdu)?.objectId ?? null)
          : null,
        comPduObjectId: first.comPdu
          ? (lookup.objectByPath.get(first.comPdu)?.objectId ?? null)
          : null,
        canIdField: null,
        idTypeField: null,
        dlcField: null,
        periodField: null,
        signals,
        signalGroups: [],
        analysis,
        ecucErrors: 0,
        staged: false,
        modified: false,
      });
    }
  }

  // Populate channel counters & conflict indicators
  let totalBitIssues = 0;
  let totalSignals = 0;
  for (const frame of frames) {
    const ch = channelMap.get(frame.channelId);
    const hasBitErr = frame.analysis.overlaps.length > 0 || frame.analysis.overflows.length > 0;
    if (hasBitErr)
      totalBitIssues += frame.analysis.overlaps.length + frame.analysis.overflows.length;
    totalSignals += frame.signals.length;
    if (ch) {
      ch.frameCount += 1;
      ch.signalCount += frame.signals.length;
      if (hasBitErr || frame.ecucErrors > 0) ch.hasConflict = true;
    }
  }

  // Build PduR routes & cross-channel gateway routes
  const routes: GatewayRouteView[] = [];
  if (plan?.routes?.length) {
    for (const route of plan.routes) {
      const routeObj = lookup.objectByPath.get(route.path);
      if (route.gateway) {
        const rxRaw = (route.gateway.receive.canId >>> 0) & 0x1fff_ffff;
        const rxExt = ((route.gateway.receive.canId >>> 0) & 0x8000_0000) !== 0;
        const txRaw = (route.gateway.transmit.canId >>> 0) & 0x1fff_ffff;
        const txExt = ((route.gateway.transmit.canId >>> 0) & 0x8000_0000) !== 0;
        routes.push({
          id: route.path,
          path: route.path,
          pduName: route.pdu.split('/').at(-1) ?? route.pdu,
          sourceChannel:
            channelNameByPhysicalPath.get(route.gateway.receive.channel) ??
            physicalChannelDisplayName(
              route.gateway.receive.channel,
              null,
              route.gateway.receive.channel,
            ),
          sourceCanId: formatHexIdentifier(rxRaw, rxExt ? 8 : 3),
          targetChannel:
            channelNameByPhysicalPath.get(route.gateway.transmit.channel) ??
            physicalChannelDisplayName(
              route.gateway.transmit.channel,
              null,
              route.gateway.transmit.channel,
            ),
          targetCanId: formatHexIdentifier(txRaw, txExt ? 8 : 3),
          length: route.gateway.receive.length,
          targetLength: route.gateway.transmit.length,
          mode: 'gateway',
          sourceModule: route.source,
          destinationModule: route.destination,
          objectId: routeObj?.objectId ?? null,
        });
      } else {
        routes.push({
          id: route.path,
          path: route.path,
          pduName: route.pdu.split('/').at(-1) ?? route.pdu,
          sourceChannel: route.source,
          sourceCanId: '—',
          targetChannel: route.destination,
          targetCanId: '—',
          length: null,
          targetLength: null,
          mode: 'local',
          sourceModule: route.source,
          destinationModule: route.destination,
          objectId: routeObj?.objectId ?? null,
        });
      }
    }
  } else {
    for (const obj of projection.objects) {
      if (shortDefName(obj.definitionId) !== 'PduRRoutingPath') continue;
      routes.push({
        id: obj.objectId,
        path: obj.path,
        pduName: obj.shortName,
        sourceChannel: 'PduR',
        sourceCanId: '—',
        targetChannel: 'PduR',
        targetCanId: '—',
        length: null,
        targetLength: null,
        mode: 'local',
        sourceModule: 'PduR',
        destinationModule: 'PduR',
        objectId: obj.objectId,
      });
    }
  }

  const gatewayCount = routes.filter((route) => route.mode === 'gateway').length;

  return {
    stagedChangeIds,
    channels: [...channelMap.values()],
    frames,
    routes,
    gatewayCount,
    totalFrames: frames.length,
    totalSignals,
    totalBitIssues,
  };
}
