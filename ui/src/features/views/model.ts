import type {
  ConfigurationChange,
  FieldDescriptor,
  IntegrationInspection,
  ObjectProjection,
  ProjectProjection,
  ReferenceCandidate,
  ReferenceState,
  ValueState,
} from '../../ipc/types';
import type { Workbench } from '../../app/useWorkbench';
import type { DiagFocusTab } from '../../app/shellState';
import { moduleLabel, moduleName } from '../project/projectGroups';
import type { ObjectMarks, TreeNode } from '../project/projectGroups';
import { parseCanIfIdType } from '../../shared/canIdType';
import { areLexemesEquivalent } from '../editing/valueEquivalence';
import {
  analyzeFrameBitLayout,
  endianFromLexeme,
  formatHexIdentifier,
  parseNonNegativeInt,
} from './bitLayout';
import type { BitSignalInput, FrameBitAnalysis, SignalEndianness } from './bitLayout';

export type FieldLookup = {
  byObject: Map<string, Map<string, FieldDescriptor>>;
  byObjectIdList: Map<string, FieldDescriptor[]>;
  byFieldId: Map<string, FieldDescriptor>;
  objectById: Map<string, ObjectProjection>;
  objectByPath: Map<string, ObjectProjection>;
  childrenByParent: Map<string, ObjectProjection[]>;
  referencesByObject: Map<string, Map<string, string[]>>;
};

export function shortDefName(definitionId: string | null | undefined): string {
  if (!definitionId) return '';
  return definitionId.split('#').pop()?.split('/').pop() ?? definitionId;
}

/** Builds fast O(1) lookup maps over the current ProjectProjection. */
export function indexProjection(projection: ProjectProjection | null): FieldLookup {
  const byObject = new Map<string, Map<string, FieldDescriptor>>();
  const byObjectIdList = new Map<string, FieldDescriptor[]>();
  const byFieldId = new Map<string, FieldDescriptor>();
  const objectById = new Map<string, ObjectProjection>();
  const objectByPath = new Map<string, ObjectProjection>();
  const childrenByParent = new Map<string, ObjectProjection[]>();
  const referencesByObject = new Map<string, Map<string, string[]>>();

  if (!projection) {
    return {
      byObject,
      byObjectIdList,
      byFieldId,
      objectById,
      objectByPath,
      childrenByParent,
      referencesByObject,
    };
  }

  for (const obj of projection.objects) {
    objectById.set(obj.objectId, obj);
    objectByPath.set(obj.path, obj);
    if (obj.parentId) {
      let list = childrenByParent.get(obj.parentId);
      if (!list) childrenByParent.set(obj.parentId, (list = []));
      list.push(obj);
    }
  }

  for (const field of projection.fields) {
    byFieldId.set(field.fieldId, field);
    let map = byObject.get(field.objectId);
    if (!map) byObject.set(field.objectId, (map = new Map()));
    const key = shortDefName(field.definitionId);
    if (!map.has(key)) map.set(key, field);

    let list = byObjectIdList.get(field.objectId);
    if (!list) byObjectIdList.set(field.objectId, (list = []));
    list.push(field);

    if (field.reference?.state === 'explicit') {
      let refMap = referencesByObject.get(field.objectId);
      if (!refMap) referencesByObject.set(field.objectId, (refMap = new Map()));
      let targets = refMap.get(key);
      if (!targets) refMap.set(key, (targets = []));
      if (field.reference.target?.kind === 'existing') {
        targets.push(field.reference.target.objectId);
      } else if (field.reference.rawPath) {
        const resolved = objectByPath.get(field.reference.rawPath);
        if (resolved) targets.push(resolved.objectId);
      }
    }
  }

  for (const edge of projection.references) {
    if (!edge.targetId) continue;
    const field = byFieldId.get(edge.fieldId);
    if (!field) continue;
    const key = shortDefName(field.definitionId);
    let refMap = referencesByObject.get(edge.objectId);
    if (!refMap) referencesByObject.set(edge.objectId, (refMap = new Map()));
    let targets = refMap.get(key);
    if (!targets) refMap.set(key, (targets = []));
    if (!targets.includes(edge.targetId)) targets.push(edge.targetId);
  }

  return {
    byObject,
    byObjectIdList,
    byFieldId,
    objectById,
    objectByPath,
    childrenByParent,
    referencesByObject,
  };
}

/** Finds a staged set-value/set-reference change for `fieldId` in the shared draft list. */
export function findStagedChange(changes: readonly ConfigurationChange[], fieldId: string) {
  return changes.find(
    (change): change is Extract<ConfigurationChange, { op: 'set-value' | 'set-reference' }> =>
      (change.op === 'set-value' || change.op === 'set-reference') &&
      change.field.kind === 'existing' &&
      change.field.fieldId === fieldId,
  );
}

/** Returns the live effective lexeme of a field, overlaying any uncommitted draft in `changes`. */
export function effectiveFieldLexeme(
  field: FieldDescriptor | null | undefined,
  changes: readonly ConfigurationChange[],
): string {
  if (!field) return '';
  const staged = findStagedChange(changes, field.fieldId);
  const value: ValueState = staged?.op === 'set-value' ? staged.value : field.current;
  if (value.state === 'explicit') return value.value.lexeme;
  return field.defaultValue?.lexeme ?? '';
}

/** Returns the live effective reference state of a field, overlaying uncommitted drafts. */
export function effectiveFieldReference(
  field: FieldDescriptor | null | undefined,
  changes: readonly ConfigurationChange[],
): ReferenceState | null {
  if (!field) return null;
  const staged = findStagedChange(changes, field.fieldId);
  return staged?.op === 'set-reference' ? staged.value : field.reference;
}

/**
 * Stages a value change into the single-source-of-truth workbench change list (`c.changes`).
 * Uses `changeId = field.fieldId`, matching `ContainerView` so edits stay 100% synced.
 */
export function stageFieldLexeme(
  controller: Pick<Workbench, 'busy' | 'stageChange' | 'discardChanges'>,
  field: FieldDescriptor,
  nextLexeme: string,
) {
  if (controller.busy || !field.writable || !field.kind) return;
  if (
    field.current.state === 'explicit' &&
    areLexemesEquivalent(field.kind, field.current.value.lexeme, nextLexeme)
  ) {
    controller.discardChanges(field.fieldId);
    return;
  }
  controller.stageChange({
    op: 'set-value',
    changeId: field.fieldId,
    field: { kind: 'existing', fieldId: field.fieldId },
    expected: field.current,
    value: {
      state: 'explicit',
      value: { kind: field.kind, lexeme: nextLexeme },
    },
  });
}

/** Stages a reference change into `c.changes` using `changeId = field.fieldId`. */
export function stageFieldReference(
  controller: Pick<Workbench, 'busy' | 'stageChange' | 'discardChanges'>,
  field: FieldDescriptor,
  candidate: ReferenceCandidate,
) {
  if (controller.busy || !field.writable) return;
  if (
    field.reference?.state === 'explicit' &&
    field.reference.target?.kind === 'existing' &&
    field.reference.target.objectId === candidate.targetId &&
    field.reference.dest === candidate.dest
  ) {
    controller.discardChanges(field.fieldId);
    return;
  }
  controller.stageChange({
    op: 'set-reference',
    changeId: field.fieldId,
    field: { kind: 'existing', fieldId: field.fieldId },
    expected: field.reference ?? { state: 'absent' },
    value: {
      state: 'explicit',
      rawPath: candidate.path,
      dest: candidate.dest,
      target: { kind: 'existing', objectId: candidate.targetId },
    },
  });
}

function getField(
  lookup: FieldLookup,
  objectId: string | null | undefined,
  ...names: string[]
): FieldDescriptor | null {
  if (!objectId) return null;
  const map = lookup.byObject.get(objectId);
  if (!map) return null;
  for (const name of names) {
    const found = map.get(name);
    if (found) return found;
  }
  return null;
}

function getFieldOnDescendant(
  lookup: FieldLookup,
  objectId: string | null | undefined,
  ...names: string[]
): FieldDescriptor | null {
  if (!objectId) return null;
  const direct = getField(lookup, objectId, ...names);
  if (direct) return direct;
  const queue = [...(lookup.childrenByParent.get(objectId) ?? [])];
  while (queue.length) {
    const cur = queue.shift()!;
    const hit = getField(lookup, cur.objectId, ...names);
    if (hit) return hit;
    const kids = lookup.childrenByParent.get(cur.objectId);
    if (kids) queue.push(...kids);
  }
  return null;
}

function resolveChannelForCanIfPdu(
  lookup: FieldLookup,
  pduObjId: string,
  isTx: boolean,
): string | null {
  const refMap = lookup.referencesByObject.get(pduObjId);
  if (!refMap) return null;
  if (isTx) {
    const bufId = refMap.get('CanIfTxPduBufferRef')?.[0];
    const hthId = bufId
      ? lookup.referencesByObject.get(bufId)?.get('CanIfBufferHthRef')?.[0]
      : null;
    const ctrlCfgId = hthId
      ? lookup.referencesByObject.get(hthId)?.get('CanIfHthCanCtrlIdRef')?.[0]
      : null;
    const canCtrlId = ctrlCfgId
      ? lookup.referencesByObject.get(ctrlCfgId)?.get('CanIfCtrlCanCtrlRef')?.[0]
      : null;
    return (
      (canCtrlId ? lookup.objectById.get(canCtrlId)?.shortName : null) ??
      (ctrlCfgId ? lookup.objectById.get(ctrlCfgId)?.shortName : null) ??
      null
    );
  }
  const hrhId = refMap.get('CanIfRxPduHrhIdRef')?.[0];
  const ctrlCfgId = hrhId
    ? lookup.referencesByObject.get(hrhId)?.get('CanIfHrhCanCtrlIdRef')?.[0]
    : null;
  const canCtrlId = ctrlCfgId
    ? lookup.referencesByObject.get(ctrlCfgId)?.get('CanIfCtrlCanCtrlRef')?.[0]
    : null;
  return (
    (canCtrlId ? lookup.objectById.get(canCtrlId)?.shortName : null) ??
    (ctrlCfgId ? lookup.objectById.get(ctrlCfgId)?.shortName : null) ??
    null
  );
}

/* ==========================================================================
   Communication & Routing Model
   ========================================================================== */

export type CommChannelInfo = {
  id: string;
  name: string;
  fdEnabled: boolean;
  nominalBitrate: number | null;
  dataBitrate: number | null;
  maxDlc: number;
  frameCount: number;
  signalCount: number;
  hasConflict: boolean;
  controllerObjectId: string | null;
};

export type SignalScalingMeta = {
  factor: string;
  offset: string;
  unit: string;
  min?: string;
  max?: string;
  signalName?: string;
};

export type CommSignalView = BitSignalInput & {
  objectId: string | null;
  comSignalPath: string | null;
  port: string | null;
  signed: boolean;
  signalTypeLexeme: string;
  initValue: string;
  unit: string;
  scaleText: string;
  scalingMeta: SignalScalingMeta | null;
  timeoutMs: number | null;
  startBitField: FieldDescriptor | null;
  bitLengthField: FieldDescriptor | null;
  endianField: FieldDescriptor | null;
  signalTypeField: FieldDescriptor | null;
  initValueField: FieldDescriptor | null;
  timeoutField: FieldDescriptor | null;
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
  objectId: string | null;
  comPduObjectId: string | null;
  canIdField: FieldDescriptor | null;
  idTypeField: FieldDescriptor | null;
  dlcField: FieldDescriptor | null;
  periodField: FieldDescriptor | null;
  signals: CommSignalView[];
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
  mode: 'gateway' | 'local';
  sourceModule: string;
  destinationModule: string;
  objectId: string | null;
};

export type CommunicationModel = {
  channels: CommChannelInfo[];
  frames: CommFrameView[];
  routes: GatewayRouteView[];
  gatewayCount: number;
  totalFrames: number;
  totalSignals: number;
  totalBitIssues: number;
};

function formatBitrate(bps: number | null | undefined): string {
  if (!bps || bps <= 0) return '';
  if (bps >= 1_000_000) return `${Number((bps / 1_000_000).toFixed(2))} Mbps`;
  if (bps >= 1_000) return `${Math.round(bps / 1_000)} kbps`;
  return `${bps} bps`;
}

export function channelBitrateSummary(channel: CommChannelInfo): string {
  const nominal = formatBitrate(channel.nominalBitrate);
  const data = channel.fdEnabled ? formatBitrate(channel.dataBitrate) : '';
  if (nominal && data) return `${nominal} / ${data} FD`;
  if (nominal) return `${nominal} ${channel.fdEnabled ? 'FD' : 'Classic'}`;
  return channel.fdEnabled ? 'CAN FD' : 'Classic CAN';
}

function isSignedType(lexeme: string, nativeType?: string): boolean {
  const combined = `${lexeme} ${nativeType ?? ''}`.toUpperCase();
  return /\bSINT\d*\b|\bINT\d+_T\b|\bSIGNED\b/.test(combined);
}

function formatSecondsOrMs(raw: string): string {
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num) || num <= 0) return '—';
  // ECUC ComTxModeTimePeriod / ComTimeout are in seconds (e.g. 0.01 -> 10 ms).
  const ms = num <= 10 ? Math.round(num * 1000) : Math.round(num);
  return `${ms} ms`;
}

const GENERIC_PHYSICAL_CHANNEL_NAMES = new Set([
  'channel',
  'physicalchannel',
  'canphysicalchannel',
]);

/** Derives a human-readable channel label from an AUTOSAR physical channel path. */
export function physicalChannelDisplayName(
  physicalChannel: string | null | undefined,
  network: string | null | undefined,
  fallback: string,
): string {
  const segments = (physicalChannel ?? '').split('/').filter(Boolean);
  if (segments.length > 0) {
    const tail = segments[segments.length - 1];
    if (!GENERIC_PHYSICAL_CHANNEL_NAMES.has(tail.toLowerCase())) {
      return tail;
    }
    if (segments.length >= 2) {
      return segments[segments.length - 2];
    }
  }
  const netTail = (network ?? '').split('/').filter(Boolean).at(-1);
  return netTail || fallback;
}

export { parseCanIfIdType } from '../../shared/canIdType';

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

function lookupSignalScaling(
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

export function buildCommunicationModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  marks: ReadonlyMap<string, ObjectMarks>,
  savedValues: Readonly<Record<string, string>> | null,
  scalingBySignal?: ReadonlyMap<string, SignalScalingMeta> | null,
): CommunicationModel {
  if (!projection) {
    return {
      channels: [],
      frames: [],
      routes: [],
      gatewayCount: 0,
      totalFrames: 0,
      totalSignals: 0,
      totalBitIssues: 0,
    };
  }
  const lookup = indexProjection(projection);
  const plan = inspection?.description ?? null;

  // 1. Collect real CAN channels from integration runtime and/or ECUC CanController containers.
  const channelMap = new Map<string, CommChannelInfo>();
  const channelIdByPhysicalPath = new Map<string, string>();
  const channelNameByPhysicalPath = new Map<string, string>();
  const tailOccurrences = new Map<string, string[]>();
  const runtimeChannels = plan?.communicationRuntime?.channels?.length
    ? plan.communicationRuntime.channels
    : plan?.communicationRuntime?.can
      ? [plan.communicationRuntime.can]
      : [];

  for (const ch of runtimeChannels) {
    const shortName =
      ch.controller.split('/').at(-1) ??
      physicalChannelDisplayName(ch.physicalChannel, ch.network, 'CAN0');
    const displayName = physicalChannelDisplayName(ch.physicalChannel, ch.network, shortName);
    const ctrlObj = lookup.objectByPath.get(ch.controller);
    const fdEnabled = ch.dataBitrate !== null && ch.dataBitrate > 0;
    channelMap.set(shortName, {
      id: shortName,
      name: displayName,
      fdEnabled,
      nominalBitrate: ch.nominalBitrate || null,
      dataBitrate: ch.dataBitrate,
      maxDlc: fdEnabled ? 64 : 8,
      frameCount: 0,
      signalCount: 0,
      hasConflict: false,
      controllerObjectId: ctrlObj?.objectId ?? null,
    });
    if (ch.physicalChannel) {
      channelIdByPhysicalPath.set(ch.physicalChannel, shortName);
      channelNameByPhysicalPath.set(ch.physicalChannel, displayName);
      const tail = ch.physicalChannel.split('/').at(-1);
      if (tail) {
        let list = tailOccurrences.get(tail);
        if (!list) tailOccurrences.set(tail, (list = []));
        list.push(shortName);
      }
    }
  }

  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'CanController') continue;
    const existing = channelMap.get(obj.shortName);
    const baudField = getFieldOnDescendant(lookup, obj.objectId, 'CanControllerBaudRate');
    const fdBaudField = getFieldOnDescendant(lookup, obj.objectId, 'CanControllerFdBaudRate');
    const baudKbps = baudField ? Number.parseFloat(effectiveFieldLexeme(baudField, changes)) : NaN;
    const fdBaudKbps = fdBaudField
      ? Number.parseFloat(effectiveFieldLexeme(fdBaudField, changes))
      : NaN;
    const nominalBitrate = Number.isFinite(baudKbps)
      ? baudKbps > 10000
        ? Math.round(baudKbps)
        : Math.round(baudKbps * 1000)
      : null;
    const dataBitrate = Number.isFinite(fdBaudKbps)
      ? fdBaudKbps > 10000
        ? Math.round(fdBaudKbps)
        : Math.round(fdBaudKbps * 1000)
      : null;
    if (!existing) {
      const fdEnabled = dataBitrate !== null && dataBitrate > 0;
      channelMap.set(obj.shortName, {
        id: obj.shortName,
        name: obj.shortName,
        fdEnabled,
        nominalBitrate,
        dataBitrate,
        maxDlc: fdEnabled ? 64 : 8,
        frameCount: 0,
        signalCount: 0,
        hasConflict: false,
        controllerObjectId: obj.objectId,
      });
    } else if (!existing.controllerObjectId) {
      existing.controllerObjectId = obj.objectId;
    }
  }

  const resolvePhysicalChannelId = (channelPath: string): string | null => {
    const exact = channelIdByPhysicalPath.get(channelPath);
    if (exact) return exact;
    if (channelMap.has(channelPath)) return channelPath;
    const tail = channelPath.split('/').at(-1);
    if (tail) {
      const matching = tailOccurrences.get(tail);
      if (matching?.length === 1) return matching[0];
      if (!GENERIC_PHYSICAL_CHANNEL_NAMES.has(tail.toLowerCase()) && channelMap.has(tail)) {
        return tail;
      }
    }
    return null;
  };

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
  const isFieldModified = (field: FieldDescriptor | null) => {
    if (!field || !savedValues) return false;
    const cur = JSON.stringify([
      field.current,
      field.reference?.state === 'explicit' ? field.reference.rawPath : null,
    ]);
    return savedValues[field.fieldId] !== cur;
  };

  const buildSignalFromEcuc = (
    sigObj: ObjectProjection,
    planSig?: NonNullable<typeof plan>['signals'][number],
  ): CommSignalView => {
    const startBitField = getField(lookup, sigObj.objectId, 'ComBitPosition');
    const bitLengthField = getField(lookup, sigObj.objectId, 'ComBitSize');
    const endianField = getField(lookup, sigObj.objectId, 'ComSignalEndianness');
    const signalTypeField = getField(lookup, sigObj.objectId, 'ComSignalType');
    const initValueField = getField(lookup, sigObj.objectId, 'ComSignalInitValue');
    const timeoutField = getField(lookup, sigObj.objectId, 'ComTimeout');

    const startBitLex = effectiveFieldLexeme(startBitField, changes);
    const bitLenLex = effectiveFieldLexeme(bitLengthField, changes);
    const endianLex = effectiveFieldLexeme(endianField, changes);
    const sigTypeLex = effectiveFieldLexeme(signalTypeField, changes);
    const initLex = effectiveFieldLexeme(initValueField, changes);
    const timeoutLex = effectiveFieldLexeme(timeoutField, changes);

    const startBit = parseNonNegativeInt(startBitLex) ?? planSig?.startBit ?? 0;
    const bitLength = parseNonNegativeInt(bitLenLex) ?? planSig?.bitLength ?? 8;
    const endian: SignalEndianness = endianFromLexeme(endianLex, planSig?.bigEndian ?? false);
    const signed = isSignedType(sigTypeLex, planSig?.nativeType);

    const fields = [
      startBitField,
      bitLengthField,
      endianField,
      signalTypeField,
      initValueField,
      timeoutField,
    ].filter((f): f is FieldDescriptor => f !== null);
    const staged = fields.some((f) => Boolean(findStagedChange(changes, f.fieldId)));
    const modified = fields.some((f) => isFieldModified(f));

    let timeoutMs: number | null = planSig?.deadlineMs ?? null;
    const parsedTimeout = Number.parseFloat(timeoutLex);
    if (Number.isFinite(parsedTimeout) && parsedTimeout > 0) {
      timeoutMs =
        parsedTimeout <= 10 ? Math.round(parsedTimeout * 1000) : Math.round(parsedTimeout);
    }

    const scalingMeta = lookupSignalScaling(scalingBySignal, sigObj.shortName, planSig);
    return {
      id: sigObj.objectId,
      objectId: sigObj.objectId,
      comSignalPath: sigObj.path,
      port: planSig?.port ?? null,
      name: sigObj.shortName,
      startBit,
      bitLength,
      endian,
      signed,
      signalTypeLexeme: sigTypeLex || (planSig?.nativeType ?? (signed ? 'SINT32' : 'UINT32')),
      initValue: initLex || (planSig !== undefined ? String(planSig.initialValue) : '0'),
      unit: scalingMeta?.unit || startBitField?.unit || 'raw',
      scaleText: formatSignalScaling(scalingMeta, planSig?.nativeType),
      scalingMeta,
      timeoutMs,
      startBitField,
      bitLengthField,
      endianField,
      signalTypeField,
      initValueField,
      timeoutField,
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
        controllerObjectId: null,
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

    // Collect signals from ComIPdu -> ComIPduSignalRef
    const signals: CommSignalView[] = [];
    const seenSigIds = new Set<string>();
    const comSigRefIds = comPduObj
      ? (lookup.referencesByObject.get(comPduObj.objectId)?.get('ComIPduSignalRef') ?? [])
      : [];
    for (const sigObjId of comSigRefIds) {
      const sigObj = lookup.objectById.get(sigObjId);
      if (!sigObj || seenSigIds.has(sigObj.objectId)) continue;
      seenSigIds.add(sigObj.objectId);
      signals.push(buildSignalFromEcuc(sigObj, signalPlanByComSignal.get(sigObj.path)));
    }
    // Include any plan signals linked to this CanIf PDU not already found via ComIPduSignalRef
    for (const pSig of planSigs) {
      const sigObj = lookup.objectByPath.get(pSig.comSignal);
      if (sigObj && !seenSigIds.has(sigObj.objectId)) {
        seenSigIds.add(sigObj.objectId);
        signals.push(buildSignalFromEcuc(sigObj, pSig));
      } else if (!sigObj) {
        const pName = pSig.comSignal.split('/').at(-1) ?? pSig.port.split('/').at(-1) ?? pSig.port;
        const scalingMeta = lookupSignalScaling(scalingBySignal, pName, pSig);
        signals.push({
          id: `plan:${pSig.port}`,
          objectId: null,
          comSignalPath: pSig.comSignal,
          port: pSig.port,
          name: pName,
          startBit: pSig.startBit,
          bitLength: pSig.bitLength,
          endian: pSig.bigEndian ? 'Motorola' : 'Intel',
          signed: isSignedType('', pSig.nativeType),
          signalTypeLexeme: pSig.nativeType,
          initValue: String(pSig.initialValue),
          unit: scalingMeta?.unit || 'raw',
          scaleText: formatSignalScaling(scalingMeta, pSig.nativeType),
          scalingMeta,
          timeoutMs: pSig.deadlineMs,
          startBitField: null,
          bitLengthField: null,
          endianField: null,
          signalTypeField: null,
          initValueField: null,
          timeoutField: null,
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
    const frameStaged =
      frameFields.some((f) => Boolean(findStagedChange(changes, f.fieldId))) ||
      signals.some((s) => s.staged);
    const frameModified =
      frameFields.some((f) => isFieldModified(f)) || signals.some((s) => s.modified);
    const ecucErrors =
      (marks.get(obj.objectId)?.errors ?? 0) +
      (comPduObj ? (marks.get(comPduObj.objectId)?.errors ?? 0) : 0);

    frames.push({
      id: obj.objectId,
      channelId,
      name: comPduObj?.shortName ?? obj.shortName,
      canIdDisplay,
      canIdRaw,
      idType: isExtended ? '29-bit' : '11-bit',
      isFd,
      acceptsFd,
      dlc,
      direction: isTx ? 'TX' : 'RX',
      periodText,
      objectId: obj.objectId,
      comPduObjectId: comPduObj?.objectId ?? null,
      canIdField,
      idTypeField,
      dlcField: effectiveDlcField,
      periodField,
      signals,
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
        const scalingMeta = lookupSignalScaling(scalingBySignal, sName, sig);
        return {
          id: `plan:${sig.port}`,
          objectId: sig.comSignal
            ? (lookup.objectByPath.get(sig.comSignal)?.objectId ?? null)
            : null,
          comSignalPath: sig.comSignal ?? null,
          port: sig.port ?? null,
          name: sName,
          startBit: sig.startBit ?? 0,
          bitLength: sig.bitLength ?? 8,
          endian: sig.bigEndian ? 'Motorola' : 'Intel',
          signed: isSignedType('', sig.nativeType),
          signalTypeLexeme: sig.nativeType ?? 'UINT32',
          initValue: String(sig.initialValue ?? 0),
          unit: scalingMeta?.unit || 'raw',
          scaleText: formatSignalScaling(scalingMeta, sig.nativeType),
          scalingMeta,
          timeoutMs: sig.deadlineMs ?? null,
          startBitField: null,
          bitLengthField: null,
          endianField: null,
          signalTypeField: null,
          initValueField: null,
          timeoutField: null,
          staged: false,
          modified: false,
        };
      });
      const dlc = Math.max(1, Math.min(64, first.dlc || 8));
      const analysis = analyzeFrameBitLayout(dlc, signals);
      frames.push({
        id: framePath,
        channelId,
        name: framePath.split('/').at(-1) ?? framePath,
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
          sourceCanId: formatHexIdentifier(route.gateway.receive.canId),
          targetChannel:
            channelNameByPhysicalPath.get(route.gateway.transmit.channel) ??
            physicalChannelDisplayName(
              route.gateway.transmit.channel,
              null,
              route.gateway.transmit.channel,
            ),
          targetCanId: formatHexIdentifier(route.gateway.transmit.canId),
          length: route.gateway.receive.length,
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
        mode: 'local',
        sourceModule: 'PduR',
        destinationModule: 'PduR',
        objectId: obj.objectId,
      });
    }
  }

  const gatewayCount = routes.filter((route) => route.mode === 'gateway').length;

  return {
    channels: [...channelMap.values()],
    frames,
    routes,
    gatewayCount,
    totalFrames: frames.length,
    totalSignals,
    totalBitIssues,
  };
}

/* ==========================================================================
   Diagnostics & DID Model
   ========================================================================== */

export type DiagnosticServiceChip = {
  sid: number;
  hex: string;
  labelKey: string;
  enabled: boolean;
  targetTab: DiagFocusTab;
};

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

export type DiagnosticDidView = {
  id: string;
  objectId: string | null;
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
};

export type DiagnosticSecurityRowView = {
  id: string;
  objectId: string;
  level: number;
  seedSubFnHex: string;
  keySubFnHex: string;
  name: string;
  seedSize: number | null;
  seedSizeField: FieldDescriptor | null;
  keySize: number | null;
  keySizeField: FieldDescriptor | null;
  maxAttempts: number | null;
  maxAttemptsField: FieldDescriptor | null;
  attemptCounterEnabled: boolean;
  delaySeconds: string;
  delayField: FieldDescriptor | null;
  bootDelaySeconds: string;
  bootDelayField: FieldDescriptor | null;
  usePort: string;
  callbackSummary: string;
  staged: boolean;
};

export type DiagnosticRoutineView = {
  id: string;
  objectId: string;
  hexDisplay: string;
  rawIdentifier: string;
  identifierField: FieldDescriptor | null;
  name: string;
  supportsStart: boolean;
  supportsStop: boolean;
  supportsResults: boolean;
  sessionsText: string;
  securityText: string;
  maxRequestBytes: number;
  maxResponseBytes: number;
  exceedsBuffer: boolean;
  staged: boolean;
};

export type DiagnosticDemEventView = {
  id: string;
  objectId: string;
  eventId: number | null;
  name: string;
  dtcHex: string;
  dtcRaw: string;
  dtcField: FieldDescriptor | null;
  dtcObjectId: string | null;
  confirmationThreshold: string;
  confirmationField: FieldDescriptor | null;
  debounceKind: 'counter' | 'monitor' | 'unknown';
  debounceSummary: string;
  storageStrategy: string;
  storageStrategyField: FieldDescriptor | null;
  cycleLabel: string;
  conditionLabel: string;
  staged: boolean;
};

export type DiagnosticDemModel = {
  available: boolean;
  moduleObjectId: string | null;
  statusMaskHex: string;
  maxPrimaryEntries: number | null;
  dtcCount: number;
  cyclesSummary: string;
  conditionsSummary: string;
  nvmBlockId: number | null;
  nvmBlockName: string | null;
  nvmBlockObjectId: string | null;
  nvmBlockLength: number | null;
  events: DiagnosticDemEventView[];
};

export type DiagnosticNvmBlockView = {
  id: string;
  objectId: string;
  blockId: number | null;
  name: string;
  isDemPrimary: boolean;
  consumerLabel: string;
  managementType: string;
  managementTypeField: FieldDescriptor | null;
  nvBlockNumField: FieldDescriptor | null;
  baseNumber: number | null;
  slotA: number | null;
  slotB: number | null;
  redundantConflict: boolean;
  crcType: string;
  crcTypeField: FieldDescriptor | null;
  crcBytes: number;
  length: number | null;
  lengthField: FieldDescriptor | null;
  demLengthMismatch: boolean;
  romDefaultHex: string;
  romDefaultField: FieldDescriptor | null;
  romDefaultError: 'odd_or_invalid' | 'length_mismatch' | 'dem_nonzero' | null;
  staged: boolean;
};

export type DiagnosticNvmModel = {
  available: boolean;
  nvmObjectId: string | null;
  feeObjectId: string | null;
  compiledConfigId: string;
  compiledConfigIdField: FieldDescriptor | null;
  datasetSelectionBits: number;
  datasetSelectionBitsField: FieldDescriptor | null;
  totalBytes: number;
  blocks: DiagnosticNvmBlockView[];
};

export type DiagnosticParamItem = {
  id: string;
  labelKey: string;
  displayValue: string;
  rawValue: string;
  unit?: string;
  isHex?: boolean;
  minHexDigits?: number;
  field: FieldDescriptor | null;
  staged: boolean;
};

export type DiagnosticsModel = {
  available: boolean;
  dcmObjectId: string | null;
  canTpObjectId: string | null;
  params: DiagnosticParamItem[];
  services: DiagnosticServiceChip[];
  enabledServiceCount: number;
  dids: DiagnosticDidView[];
  securityResetOnTimeoutField: FieldDescriptor | null;
  securityResetOnTimeout: boolean;
  securityRows: DiagnosticSecurityRowView[];
  routines: DiagnosticRoutineView[];
  dem: DiagnosticDemModel;
  nvm: DiagnosticNvmModel;
  bufferBytes: number | null;
  addressingSummary: string;
};

const CANONICAL_UDS_SERVICES: {
  sid: number;
  hex: string;
  labelKey: string;
  targetTab: DiagFocusTab;
}[] = [
  { sid: 0x10, hex: '0x10', labelKey: 'editor.diag.svcSession', targetTab: 'did' },
  { sid: 0x3e, hex: '0x3E', labelKey: 'editor.diag.svcTesterPresent', targetTab: 'did' },
  { sid: 0x22, hex: '0x22', labelKey: 'editor.diag.svcReadDid', targetTab: 'did' },
  { sid: 0x2e, hex: '0x2E', labelKey: 'editor.diag.svcWriteDid', targetTab: 'did' },
  { sid: 0x27, hex: '0x27', labelKey: 'editor.diag.svcSecurity', targetTab: 'security' },
  { sid: 0x31, hex: '0x31', labelKey: 'editor.diag.svcRoutine', targetTab: 'security' },
  { sid: 0x19, hex: '0x19', labelKey: 'editor.diag.svcReadDtc', targetTab: 'dem' },
  { sid: 0x14, hex: '0x14', labelKey: 'editor.diag.svcClearDtc', targetTab: 'dem' },
  { sid: 0x85, hex: '0x85', labelKey: 'editor.diag.svcControlDtc', targetTab: 'dem' },
];

export function buildDiagnosticsModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
): DiagnosticsModel {
  const emptyDem: DiagnosticDemModel = {
    available: false,
    moduleObjectId: null,
    statusMaskHex: '—',
    maxPrimaryEntries: null,
    dtcCount: 0,
    cyclesSummary: '—',
    conditionsSummary: '—',
    nvmBlockId: null,
    nvmBlockName: null,
    nvmBlockObjectId: null,
    nvmBlockLength: null,
    events: [],
  };
  const emptyNvm: DiagnosticNvmModel = {
    available: false,
    nvmObjectId: null,
    feeObjectId: null,
    compiledConfigId: '—',
    compiledConfigIdField: null,
    datasetSelectionBits: 0,
    datasetSelectionBitsField: null,
    totalBytes: 0,
    blocks: [],
  };
  if (!projection) {
    return {
      available: false,
      dcmObjectId: null,
      canTpObjectId: null,
      params: [],
      services: CANONICAL_UDS_SERVICES.map((svc) => ({ ...svc, enabled: false })),
      enabledServiceCount: 0,
      dids: [],
      securityResetOnTimeoutField: null,
      securityResetOnTimeout: false,
      securityRows: [],
      routines: [],
      dem: emptyDem,
      nvm: emptyNvm,
      bufferBytes: null,
      addressingSummary: '11-bit Classical DoCAN',
    };
  }

  const lookup = indexProjection(projection);
  const plan = inspection?.description ?? null;
  const transport = plan?.diagnosticTransport ?? null;
  const diag = plan?.diagnostic ?? null;

  const findModule = (name: string) =>
    projection.objects.find(
      (obj) =>
        obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
        (moduleName(obj) === name || obj.shortName === name),
    );
  const dcmModule = findModule('Dcm');
  const canTpModule = findModule('CanTp');
  const demModule = findModule('Dem');
  const nvmModule = findModule('NvM');
  const feeModule = findModule('Fee');

  // Locate real DoCAN ECUC fields and enabled DcmDsdService entries
  let reqIdField: FieldDescriptor | null = null;
  let respIdField: FieldDescriptor | null = null;
  let nAsField: FieldDescriptor | null = null;
  let nBsField: FieldDescriptor | null = null;
  let nCrField: FieldDescriptor | null = null;
  let p2Field: FieldDescriptor | null = null;
  let bufferField: FieldDescriptor | null = null;
  let securityResetOnTimeoutField: FieldDescriptor | null = null;

  const configuredServiceIds = new Set<number>();
  let hasServiceTableEntries = false;

  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'CanIfRxPduCfg') {
      const ul = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'CanIfRxPduUserRxIndicationUL'),
        changes,
      );
      if (ul.toUpperCase() === 'CAN_TP' || (transport && obj.path === transport.rxNpdu)) {
        reqIdField = reqIdField ?? getField(lookup, obj.objectId, 'CanIfRxPduCanId');
      }
    } else if (defTail === 'CanIfTxPduCfg') {
      const ul = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'CanIfTxPduUserTxConfirmationUL'),
        changes,
      );
      if (ul.toUpperCase() === 'CAN_TP' || (transport && obj.path === transport.txNpdu)) {
        respIdField = respIdField ?? getField(lookup, obj.objectId, 'CanIfTxPduCanId');
      }
    } else if (defTail === 'CanTpTxNSdu') {
      nAsField = nAsField ?? getField(lookup, obj.objectId, 'CanTpNas');
      nBsField = nBsField ?? getField(lookup, obj.objectId, 'CanTpNbs');
    } else if (defTail === 'CanTpRxNSdu') {
      nCrField = nCrField ?? getField(lookup, obj.objectId, 'CanTpNcr');
    } else if (defTail === 'DcmDspSessionRow') {
      p2Field = p2Field ?? getField(lookup, obj.objectId, 'DcmDspSessionP2ServerMax');
    } else if (defTail === 'DcmDslBuffer') {
      bufferField = bufferField ?? getField(lookup, obj.objectId, 'DcmDslBufferSize');
    } else if (defTail === 'DcmDsdService') {
      hasServiceTableEntries = true;
      const sid = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDsdSidTabServiceId'), changes),
      );
      const usedLex = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DcmDsdServiceUsed'),
        changes,
      ).toLowerCase();
      if (sid !== null && usedLex !== 'false' && usedLex !== '0') {
        configuredServiceIds.add(sid);
      }
    } else if (defTail === 'DcmDspSecurity') {
      securityResetOnTimeoutField =
        securityResetOnTimeoutField ??
        getField(lookup, obj.objectId, 'DcmDspSecurityResetAttemptCounterOnTimeout');
    }
  }

  const dcmAvailable = Boolean(dcmModule || canTpModule || transport || diag);
  if (!hasServiceTableEntries && dcmAvailable) {
    configuredServiceIds.add(0x10);
    configuredServiceIds.add(0x3e);
    configuredServiceIds.add(0x22);
  }
  const services: DiagnosticServiceChip[] = CANONICAL_UDS_SERVICES.map((svc) => ({
    ...svc,
    enabled: configuredServiceIds.has(svc.sid),
  }));
  const enabledServiceCount = services.filter((s) => s.enabled).length;

  const reqRaw =
    effectiveFieldLexeme(reqIdField, changes) ||
    (transport ? String(transport.requestCanId) : diag ? String(diag.requestCanId) : '');
  const respRaw =
    effectiveFieldLexeme(respIdField, changes) ||
    (transport ? String(transport.responseCanId) : diag ? String(diag.responseCanId) : '');
  const nAsRaw =
    effectiveFieldLexeme(nAsField, changes) ||
    (transport ? String(transport.nAsMs / 1000) : diag ? String(diag.nAsMs / 1000) : '');
  const nBsRaw =
    effectiveFieldLexeme(nBsField, changes) ||
    (transport ? String(transport.nBsMs / 1000) : diag ? String(diag.nBsMs / 1000) : '');
  const nCrRaw =
    effectiveFieldLexeme(nCrField, changes) ||
    (transport ? String(transport.nCrMs / 1000) : diag ? String(diag.nCrMs / 1000) : '');
  const s3Ms = transport?.s3Ms ?? diag?.s3Ms ?? 5000;
  const p2Raw =
    effectiveFieldLexeme(p2Field, changes) ||
    (transport ? String(transport.p2Ms / 1000) : diag ? String(diag.p2Ms / 1000) : '');
  const bufferBytes =
    parseNonNegativeInt(effectiveFieldLexeme(bufferField, changes)) ??
    transport?.bufferBytes ??
    diag?.bufferBytes ??
    null;

  const reqMinHexDigits = transport?.requestExtended ? 8 : 3;
  const respMinHexDigits = transport?.responseExtended ? 8 : 3;

  const params: DiagnosticParamItem[] = [
    {
      id: 'reqId',
      labelKey: 'editor.diag.reqId',
      displayValue: reqRaw ? formatHexIdentifier(reqRaw, reqMinHexDigits) : '—',
      rawValue: reqRaw,
      isHex: true,
      minHexDigits: reqMinHexDigits,
      field: reqIdField,
      staged: Boolean(reqIdField && findStagedChange(changes, reqIdField.fieldId)),
    },
    {
      id: 'respId',
      labelKey: 'editor.diag.respId',
      displayValue: respRaw ? formatHexIdentifier(respRaw, respMinHexDigits) : '—',
      rawValue: respRaw,
      isHex: true,
      minHexDigits: respMinHexDigits,
      field: respIdField,
      staged: Boolean(respIdField && findStagedChange(changes, respIdField.fieldId)),
    },
    {
      id: 's3Ms',
      labelKey: 'editor.diag.s3Timeout',
      displayValue: `${s3Ms} ms`,
      rawValue: String(s3Ms),
      unit: 'ms',
      field: null,
      staged: false,
    },
    {
      id: 'p2Max',
      labelKey: 'editor.diag.p2Max',
      displayValue: p2Raw ? formatSecondsOrMs(p2Raw) : '—',
      rawValue: p2Raw,
      unit: 's',
      field: p2Field,
      staged: Boolean(p2Field && findStagedChange(changes, p2Field.fieldId)),
    },
    {
      id: 'nAs',
      labelKey: 'editor.diag.nAs',
      displayValue: nAsRaw ? formatSecondsOrMs(nAsRaw) : '—',
      rawValue: nAsRaw,
      unit: 's',
      field: nAsField,
      staged: Boolean(nAsField && findStagedChange(changes, nAsField.fieldId)),
    },
    {
      id: 'nBs',
      labelKey: 'editor.diag.nBs',
      displayValue: nBsRaw ? formatSecondsOrMs(nBsRaw) : '—',
      rawValue: nBsRaw,
      unit: 's',
      field: nBsField,
      staged: Boolean(nBsField && findStagedChange(changes, nBsField.fieldId)),
    },
    {
      id: 'nCr',
      labelKey: 'editor.diag.nCr',
      displayValue: nCrRaw ? formatSecondsOrMs(nCrRaw) : '—',
      rawValue: nCrRaw,
      unit: 's',
      field: nCrField,
      staged: Boolean(nCrField && findStagedChange(changes, nCrField.fieldId)),
    },
  ];

  // Collect session & security row labels by objectId
  const sessionLabelById = new Map<string, string>();
  const sessionShortById = new Map<string, string>();
  const securityLabelById = new Map<string, string>();
  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'DcmDspSessionRow') {
      const level = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSessionLevel'), changes),
      );
      const label =
        level === 1
          ? 'Default (0x01)'
          : level === 2
            ? 'Programming (0x02)'
            : level === 3
              ? 'Extended (0x03)'
              : obj.shortName;
      const short =
        level === 1 ? 'Default' : level === 2 ? 'Prog' : level === 3 ? 'Ext (0x03)' : obj.shortName;
      sessionLabelById.set(obj.objectId, label);
      sessionShortById.set(obj.objectId, short);
    } else if (defTail === 'DcmDspSecurityRow') {
      const level = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSecurityLevel'), changes),
      );
      securityLabelById.set(obj.objectId, level !== null ? `L${level}` : obj.shortName);
    }
  }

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
        ? projection.referenceCandidates.filter((c) => c.fieldId === dataRefField.fieldId)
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

    dids.push({
      id: obj.objectId,
      objectId: obj.objectId,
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
    });
  }

  // Fallback if integration description reports a DID not found in ECUC DcmDspDid
  if (!dids.length && diag) {
    dids.push({
      id: diag.didObject,
      objectId: lookup.objectByPath.get(diag.didObject)?.objectId ?? null,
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
          targetName: diag.data.split('/').at(-1) ?? diag.data,
          targetObjectId: lookup.objectByPath.get(diag.data)?.objectId ?? null,
          bitLength: null,
          byteLength: null,
        },
      ],
      totalBytes: null,
      totalBits: null,
      exceedsBuffer: false,
      staged: false,
    });
  }

  // Security Rows (DcmDspSecurityRow)
  const securityResetOnTimeout =
    effectiveFieldLexeme(securityResetOnTimeoutField, changes).toLowerCase() === 'true' ||
    effectiveFieldLexeme(securityResetOnTimeoutField, changes) === '1';

  const securityRows: DiagnosticSecurityRowView[] = [];
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DcmDspSecurityRow') continue;
    const level =
      parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSecurityLevel'), changes),
      ) ?? 1;
    const seedSizeField = getField(lookup, obj.objectId, 'DcmDspSecuritySeedSize');
    const keySizeField = getField(lookup, obj.objectId, 'DcmDspSecurityKeySize');
    const maxAttemptsField = getField(lookup, obj.objectId, 'DcmDspSecurityNumAttDelay');
    const attemptEnabledLex = effectiveFieldLexeme(
      getField(lookup, obj.objectId, 'DcmDspSecurityAttemptCounterEnabled'),
      changes,
    ).toLowerCase();
    const attemptCounterEnabled =
      attemptEnabledLex !== 'false' && attemptEnabledLex !== '0' ? true : Boolean(maxAttemptsField);
    const delayField = getField(lookup, obj.objectId, 'DcmDspSecurityDelayTime');
    const bootDelayField = getField(lookup, obj.objectId, 'DcmDspSecurityDelayTimeOnBoot');
    const usePort =
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSecurityUsePort'), changes) ||
      'USE_ASYNCH_CLIENT_SERVER';
    const seedFnc = effectiveFieldLexeme(
      getField(lookup, obj.objectId, 'DcmDspSecurityGetSeedFnc'),
      changes,
    );
    const keyFnc = effectiveFieldLexeme(
      getField(lookup, obj.objectId, 'DcmDspSecurityCompareKeyFnc'),
      changes,
    );
    const callbackSummary =
      seedFnc || keyFnc
        ? [seedFnc, keyFnc].filter(Boolean).join(' / ')
        : `${usePort} (SecurityAccess_${obj.shortName})`;
    const seedSub = (level * 2 - 1).toString(16).toUpperCase().padStart(2, '0');
    const keySub = (level * 2).toString(16).toUpperCase().padStart(2, '0');
    const staged = [seedSizeField, keySizeField, maxAttemptsField, delayField, bootDelayField].some(
      (f) => Boolean(f && findStagedChange(changes, f.fieldId)),
    );
    securityRows.push({
      id: obj.objectId,
      objectId: obj.objectId,
      level,
      seedSubFnHex: `0x${seedSub}`,
      keySubFnHex: `0x${keySub}`,
      name: obj.shortName,
      seedSize: parseNonNegativeInt(effectiveFieldLexeme(seedSizeField, changes)),
      seedSizeField,
      keySize: parseNonNegativeInt(effectiveFieldLexeme(keySizeField, changes)),
      keySizeField,
      maxAttempts: parseNonNegativeInt(effectiveFieldLexeme(maxAttemptsField, changes)),
      maxAttemptsField,
      attemptCounterEnabled,
      delaySeconds: effectiveFieldLexeme(delayField, changes) || '0',
      delayField,
      bootDelaySeconds: effectiveFieldLexeme(bootDelayField, changes) || '0',
      bootDelayField,
      usePort,
      callbackSummary,
      staged,
    });
  }
  securityRows.sort((a, b) => a.level - b.level);

  // Diagnostic Routines (DcmDspRoutine)
  const routines: DiagnosticRoutineView[] = [];
  const collectAuth = (authId: string, sessionsOut: string[], secOut: string[]) => {
    const authRefs = lookup.referencesByObject.get(authId);
    if (!authRefs) return;
    for (const sid of authRefs.get('DcmDspCommonAuthorizationSessionRef') ?? []) {
      const lbl = sessionShortById.get(sid) ?? lookup.objectById.get(sid)?.shortName;
      if (lbl && !sessionsOut.includes(lbl)) sessionsOut.push(lbl);
    }
    for (const secId of authRefs.get('DcmDspCommonAuthorizationSecurityLevelRef') ?? []) {
      const lbl = securityLabelById.get(secId) ?? lookup.objectById.get(secId)?.shortName;
      if (lbl && !secOut.includes(lbl)) secOut.push(lbl);
    }
  };
  const routineParamBytes = (actionId: string, ioDefName: string, sigDefName: string): number => {
    const ioContainer = (lookup.childrenByParent.get(actionId) ?? []).find(
      (c) => shortDefName(c.definitionId) === ioDefName,
    );
    if (!ioContainer) return 0;
    let total = 0;
    for (const sig of lookup.childrenByParent.get(ioContainer.objectId) ?? []) {
      if (shortDefName(sig.definitionId) !== sigDefName) continue;
      const sz = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, sig.objectId, 'DcmDspRoutineParameterSize'), changes),
      );
      if (sz !== null) total += sz;
    }
    return total;
  };

  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DcmDspRoutine') continue;
    const identifierField = getField(lookup, obj.objectId, 'DcmDspRoutineIdentifier');
    const rawIdentifier = effectiveFieldLexeme(identifierField, changes);
    const hexDisplay = rawIdentifier ? formatHexIdentifier(rawIdentifier, 4) : '—';
    const kids = lookup.childrenByParent.get(obj.objectId) ?? [];
    const startObj = kids.find((k) => shortDefName(k.definitionId) === 'DcmDspStartRoutine');
    const stopObj = kids.find((k) => shortDefName(k.definitionId) === 'DcmDspStopRoutine');
    const resObj = kids.find((k) => shortDefName(k.definitionId) === 'DcmDspRequestRoutineResults');
    const sessionNames: string[] = [];
    const securityNames: string[] = [];
    let maxRequestBytes = 0;
    let maxResponseBytes = 0;

    for (const [actObj, opName] of [
      [startObj, 'StartRoutine'],
      [stopObj, 'StopRoutine'],
      [resObj, 'RequestRoutineResults'],
    ] as const) {
      if (!actObj) continue;
      const authIds =
        lookup.referencesByObject
          .get(actObj.objectId)
          ?.get(`DcmDsp${opName}CommonAuthorizationRef`) ?? [];
      for (const authId of authIds) collectAuth(authId, sessionNames, securityNames);
      const reqB = routineParamBytes(
        actObj.objectId,
        `DcmDsp${opName}In`,
        `DcmDsp${opName}InSignal`,
      );
      const resB = routineParamBytes(
        actObj.objectId,
        `DcmDsp${opName}Out`,
        `DcmDsp${opName}OutSignal`,
      );
      maxRequestBytes = Math.max(maxRequestBytes, reqB);
      maxResponseBytes = Math.max(maxResponseBytes, resB);
    }

    const exceedsBuffer =
      bufferBytes !== null &&
      bufferBytes >= 5 &&
      (maxRequestBytes > bufferBytes - 4 || maxResponseBytes > bufferBytes - 4);
    routines.push({
      id: obj.objectId,
      objectId: obj.objectId,
      hexDisplay,
      rawIdentifier,
      identifierField,
      name: obj.shortName,
      supportsStart: Boolean(startObj),
      supportsStop: Boolean(stopObj),
      supportsResults: Boolean(resObj),
      sessionsText: sessionNames.length ? sessionNames.join(' / ') : 'Default / Ext',
      securityText: securityNames.length ? securityNames.join(' / ') : '',
      maxRequestBytes,
      maxResponseBytes,
      exceedsBuffer,
      staged: Boolean(identifierField && findStagedChange(changes, identifierField.fieldId)),
    });
  }

  // Dem Model
  let demPrimaryNvmBlockObjId: string | null = null;
  let demPrimaryNvmBlockId: number | null = null;
  let demPrimaryNvmBlockName: string | null = null;
  let demPrimaryNvmBlockLength: number | null = null;

  let demMaskHex = '—';
  let demMaxEntries: number | null = null;
  const demCycleLabels = new Map<string, string>();
  const demCycleSummaryList: string[] = [];
  const demCondLabels = new Map<string, string>();
  const demCondSummaryList: string[] = [];
  const demCondGroupLabels = new Map<string, string>();
  const demDebounceClassSummary = new Map<string, string>();

  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'DemPrimaryMemory') {
      const mask = parseNonNegativeInt(
        effectiveFieldLexeme(
          getField(lookup, obj.objectId, 'DemDtcStatusAvailabilityMask'),
          changes,
        ),
      );
      if (mask !== null) demMaskHex = formatHexIdentifier(mask, 2);
      demMaxEntries = parseNonNegativeInt(
        effectiveFieldLexeme(
          getField(lookup, obj.objectId, 'DemMaxNumberEventEntryPrimary'),
          changes,
        ),
      );
    } else if (defTail === 'DemOperationCycle') {
      const id = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemOperationCycleId'), changes),
      );
      const short = id !== null ? `C#${id}` : obj.shortName;
      demCycleLabels.set(obj.objectId, short);
      demCycleSummaryList.push(id !== null ? `Cycle #${id} (${obj.shortName})` : obj.shortName);
    } else if (defTail === 'DemEnableCondition') {
      const id = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemEnableConditionId'), changes),
      );
      const st = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemEnableConditionStatus'),
        changes,
      ).toLowerCase();
      const on = st === 'true' || st === '1';
      demCondLabels.set(obj.objectId, id !== null ? `E#${id}` : obj.shortName);
      demCondSummaryList.push(id !== null ? `Cond #${id} (${on ? 'ON' : 'OFF'})` : obj.shortName);
    } else if (defTail === 'DemNvRamBlockId') {
      const refId = lookup.referencesByObject.get(obj.objectId)?.get('DemNvRamBlockIdRef')?.[0];
      if (refId) {
        demPrimaryNvmBlockObjId = refId;
        const blkObj = lookup.objectById.get(refId);
        demPrimaryNvmBlockName = blkObj?.shortName ?? null;
        demPrimaryNvmBlockId = parseNonNegativeInt(
          effectiveFieldLexeme(getField(lookup, refId, 'NvMNvramBlockIdentifier'), changes),
        );
        demPrimaryNvmBlockLength = parseNonNegativeInt(
          effectiveFieldLexeme(getField(lookup, refId, 'NvMNvBlockLength'), changes),
        );
      }
    } else if (defTail === 'DemDebounceCounterBasedClass') {
      const f = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterFailedThreshold'),
        changes,
      );
      const p = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterPassedThreshold'),
        changes,
      );
      const inc = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterIncrementStepSize'),
        changes,
      );
      const dec = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DemDebounceCounterDecrementStepSize'),
        changes,
      );
      demDebounceClassSummary.set(
        obj.objectId,
        `Counter F:+${f || '?'} / P:${p || '?'} (+${inc || '1'}/-${dec || '1'})`,
      );
    }
  }
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DemEnableConditionGroup') continue;
    const refs = lookup.referencesByObject.get(obj.objectId)?.get('DemEnableConditionRef') ?? [];
    const labels = refs
      .map((r) => demCondLabels.get(r) ?? lookup.objectById.get(r)?.shortName)
      .filter((x): x is string => Boolean(x));
    demCondGroupLabels.set(obj.objectId, labels.length ? labels.join(',') : obj.shortName);
  }

  const demEvents: DiagnosticDemEventView[] = [];
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DemEventParameter') continue;
    const eventId = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'DemEventId'), changes),
    );
    const confirmationField = getField(lookup, obj.objectId, 'DemEventConfirmationThreshold');
    const confirmationThreshold = effectiveFieldLexeme(confirmationField, changes) || '1';
    const dtcRefId = lookup.referencesByObject.get(obj.objectId)?.get('DemDTCRef')?.[0] ?? null;
    const dtcField = dtcRefId ? getField(lookup, dtcRefId, 'DemDtcValue') : null;
    const dtcRaw = effectiveFieldLexeme(dtcField, changes);
    const dtcHex = dtcRaw ? formatHexIdentifier(dtcRaw, 6) : '—';
    const storageStrategyField = dtcRefId
      ? getField(lookup, dtcRefId, 'DemNvStorageStrategy')
      : null;
    const storageStrategy = effectiveFieldLexeme(storageStrategyField, changes) || '';

    const cycleRefId = lookup.referencesByObject
      .get(obj.objectId)
      ?.get('DemOperationCycleRef')?.[0];
    const cycleLabel = cycleRefId
      ? (demCycleLabels.get(cycleRefId) ?? lookup.objectById.get(cycleRefId)?.shortName ?? '—')
      : '—';
    const condGroupId = lookup.referencesByObject
      .get(obj.objectId)
      ?.get('DemEnableConditionGroupRef')?.[0];
    const conditionLabel = condGroupId
      ? (demCondGroupLabels.get(condGroupId) ??
        lookup.objectById.get(condGroupId)?.shortName ??
        '—')
      : '';

    // Inspect debounce descendant
    let debounceKind: 'counter' | 'monitor' | 'unknown' = 'unknown';
    let debounceSummary = '—';
    const queue = [...(lookup.childrenByParent.get(obj.objectId) ?? [])];
    while (queue.length) {
      const cur = queue.shift()!;
      const cDef = shortDefName(cur.definitionId);
      if (cDef === 'DemDebounceMonitorInternal') {
        debounceKind = 'monitor';
        debounceSummary = 'MonitorInternal';
        break;
      }
      if (cDef === 'DemDebounceCounterBased') {
        debounceKind = 'counter';
        const clsId = lookup.referencesByObject
          .get(cur.objectId)
          ?.get('DemDebounceCounterBasedClassRef')?.[0];
        debounceSummary = (clsId ? demDebounceClassSummary.get(clsId) : null) ?? 'CounterBased';
        break;
      }
      const kids = lookup.childrenByParent.get(cur.objectId);
      if (kids) queue.push(...kids);
    }

    const staged = [confirmationField, dtcField, storageStrategyField].some((f) =>
      Boolean(f && findStagedChange(changes, f.fieldId)),
    );
    demEvents.push({
      id: obj.objectId,
      objectId: obj.objectId,
      eventId,
      name: obj.shortName,
      dtcHex,
      dtcRaw,
      dtcField,
      dtcObjectId: dtcRefId,
      confirmationThreshold,
      confirmationField,
      debounceKind,
      debounceSummary,
      storageStrategy,
      storageStrategyField,
      cycleLabel,
      conditionLabel,
      staged,
    });
  }
  demEvents.sort((a, b) => (a.eventId ?? 9999) - (b.eventId ?? 9999));

  const demAvailable = Boolean(demModule || plan?.dem || demEvents.length);
  if (demAvailable && demMaskHex === '—' && plan?.dem) {
    demMaskHex = formatHexIdentifier(plan.dem.statusMask, 2);
  }
  const dem: DiagnosticDemModel = {
    available: demAvailable,
    moduleObjectId: demModule?.objectId ?? null,
    statusMaskHex: demMaskHex,
    maxPrimaryEntries: demMaxEntries,
    dtcCount: demEvents.filter((e) => e.dtcHex !== '—').length,
    cyclesSummary: demCycleSummaryList.length
      ? demCycleSummaryList.join(', ')
      : plan?.dem?.cycles.map((c) => `Cycle #${c}`).join(', ') || '—',
    conditionsSummary: demCondSummaryList.length
      ? demCondSummaryList.join(', ')
      : plan?.dem?.conditions
          .map((c) => `Cond #${c.id} (${c.initial ? 'ON' : 'OFF'})`)
          .join(', ') || '—',
    nvmBlockId: demPrimaryNvmBlockId ?? plan?.dem?.blockId ?? null,
    nvmBlockName: demPrimaryNvmBlockName,
    nvmBlockObjectId: demPrimaryNvmBlockObjId,
    nvmBlockLength: demPrimaryNvmBlockLength,
    events: demEvents,
  };

  // NvM / Fee Model
  let compiledConfigIdField: FieldDescriptor | null = null;
  let datasetSelectionBitsField: FieldDescriptor | null = null;
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'NvMCommon') continue;
    compiledConfigIdField =
      compiledConfigIdField ?? getField(lookup, obj.objectId, 'NvMCompiledConfigId');
    datasetSelectionBitsField =
      datasetSelectionBitsField ?? getField(lookup, obj.objectId, 'NvMDatasetSelectionBits');
  }
  const compiledConfigIdRaw =
    effectiveFieldLexeme(compiledConfigIdField, changes) ||
    (plan?.persistence ? String(plan.persistence.configurationId) : '');
  const datasetSelectionBits =
    parseNonNegativeInt(effectiveFieldLexeme(datasetSelectionBitsField, changes)) ?? 0;

  const nvmBlocks: DiagnosticNvmBlockView[] = [];
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'NvMBlockDescriptor') continue;
    const blockId = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'NvMNvramBlockIdentifier'), changes),
    );
    const baseNumber = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'NvMNvBlockBaseNumber'), changes),
    );
    const managementTypeField = getField(lookup, obj.objectId, 'NvMBlockManagementType');
    const nvBlockNumField = getField(lookup, obj.objectId, 'NvMNvBlockNum');
    const managementType = effectiveFieldLexeme(managementTypeField, changes) || 'NVM_BLOCK_NATIVE';
    const isRedundant = managementType === 'NVM_BLOCK_REDUNDANT';
    const crcTypeField = getField(lookup, obj.objectId, 'NvMBlockCrcType');
    const crcType = effectiveFieldLexeme(crcTypeField, changes) || 'NVM_CRC16';
    const crcBytes = crcType === 'NVM_CRC8' ? 1 : crcType === 'NVM_CRC32' ? 4 : 2;
    const lengthField = getField(lookup, obj.objectId, 'NvMNvBlockLength');
    const length = parseNonNegativeInt(effectiveFieldLexeme(lengthField, changes));
    const romDefaultField = getField(lookup, obj.objectId, 'AutraNvMRomDefaultHex');
    const romDefaultHex = effectiveFieldLexeme(romDefaultField, changes).trim();

    const isDemPrimary =
      obj.objectId === demPrimaryNvmBlockObjId ||
      (blockId !== null && dem.nvmBlockId !== null && blockId === dem.nvmBlockId);
    const demLengthMismatch =
      isDemPrimary && dem.events.length > 0 && length !== null && length !== dem.events.length * 2;

    const slotA = baseNumber !== null ? baseNumber << datasetSelectionBits : null;
    const slotB = isRedundant && slotA !== null ? slotA + 1 : null;
    const redundantConflict = isRedundant && datasetSelectionBits === 0;

    let romDefaultError: DiagnosticNvmBlockView['romDefaultError'] = null;
    if (romDefaultHex) {
      if (romDefaultHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(romDefaultHex)) {
        romDefaultError = 'odd_or_invalid';
      } else if (length !== null && romDefaultHex.length !== length * 2) {
        romDefaultError = 'length_mismatch';
      } else if (isDemPrimary && !/^0+$/.test(romDefaultHex)) {
        romDefaultError = 'dem_nonzero';
      }
    } else if (length !== null && length > 0 && romDefaultField) {
      romDefaultError = 'length_mismatch';
    }

    const staged = [
      managementTypeField,
      nvBlockNumField,
      crcTypeField,
      lengthField,
      romDefaultField,
    ].some((f) => Boolean(f && findStagedChange(changes, f.fieldId)));
    nvmBlocks.push({
      id: obj.objectId,
      objectId: obj.objectId,
      blockId,
      name: obj.shortName,
      isDemPrimary,
      consumerLabel: isDemPrimary ? 'Dem' : 'App / DID',
      managementType,
      managementTypeField,
      nvBlockNumField,
      baseNumber,
      slotA,
      slotB,
      redundantConflict,
      crcType,
      crcTypeField,
      crcBytes,
      length,
      lengthField,
      demLengthMismatch,
      romDefaultHex,
      romDefaultField,
      romDefaultError,
      staged,
    });
  }
  nvmBlocks.sort((a, b) => (a.blockId ?? 9999) - (b.blockId ?? 9999));

  const nvmAvailable = Boolean(nvmModule || feeModule || plan?.persistence || nvmBlocks.length);
  const nvm: DiagnosticNvmModel = {
    available: nvmAvailable,
    nvmObjectId: nvmModule?.objectId ?? null,
    feeObjectId: feeModule?.objectId ?? null,
    compiledConfigId: compiledConfigIdRaw || '—',
    compiledConfigIdField,
    datasetSelectionBits,
    datasetSelectionBitsField,
    totalBytes: nvmBlocks.reduce((sum, blk) => sum + (blk.length ?? 0), 0),
    blocks: nvmBlocks,
  };

  return {
    available: Boolean(dcmAvailable || dids.length),
    dcmObjectId: dcmModule?.objectId ?? null,
    canTpObjectId: canTpModule?.objectId ?? null,
    params,
    services,
    enabledServiceCount,
    dids,
    securityResetOnTimeoutField,
    securityResetOnTimeout,
    securityRows,
    routines,
    dem,
    nvm,
    bufferBytes,
    addressingSummary: transport?.requestExtended
      ? '29-bit Extended DoCAN'
      : '11-bit Classical DoCAN',
  };
}

/* ==========================================================================
   Components & OS Scheduling Model
   ========================================================================== */

export type ScheduledTaskRow = {
  id: string;
  name: string;
  objectId: string | null;
  periodMs: number | null;
  priority: number | null;
  scheduleType: string;
  runnables: string[];
  isApplicationPeriodic: boolean;
  periodField: FieldDescriptor | null;
  periodUnit: 's' | 'ms';
  staged: boolean;
};

export type SwcPortMappingRow = {
  id: string;
  swcName: string;
  swcObjectId: string | null;
  portName: string;
  direction: 'R-Port' | 'P-Port' | 'Server' | 'Mode';
  targetKind: 'ComSignal' | 'DcmDid' | 'Mode' | 'Object';
  targetLabel: string;
  targetObjectId: string | null;
  targetFrameId: string | null;
  targetSignalId: string | null;
  targetChannelId: string | null;
  runnableName: string;
};

export type SchedulingModel = {
  osObjectId: string | null;
  rteObjectId: string | null;
  tickMs: number;
  windowMs: number;
  tasks: ScheduledTaskRow[];
  ports: SwcPortMappingRow[];
  swcNames: string[];
};

export function buildSchedulingModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  commModel: CommunicationModel,
  diagModel: DiagnosticsModel,
): SchedulingModel {
  if (!projection) {
    return {
      osObjectId: null,
      rteObjectId: null,
      tickMs: 1,
      windowMs: 40,
      tasks: [],
      ports: [],
      swcNames: [],
    };
  }

  const lookup = indexProjection(projection);
  const plan = inspection?.description ?? null;
  const schedule = plan?.schedule ?? null;

  const osModule = projection.objects.find(
    (obj) =>
      obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
      (moduleName(obj) === 'Os' || obj.shortName === 'Os'),
  );
  const rteModule = projection.objects.find(
    (obj) =>
      obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
      (moduleName(obj) === 'Rte' || obj.shortName === 'Rte'),
  );

  // Locate the real editable application period field (TIMING-EVENT#PERIOD with linkedEdit, or OsAlarmCycleTime)
  const linkedPeriodField =
    projection.fields.find(
      (f) => f.definitionId === 'TIMING-EVENT#PERIOD' && f.writable && Boolean(f.linkedEdit),
    ) ??
    projection.fields.find((f) => f.definitionId === 'TIMING-EVENT#PERIOD' && f.writable) ??
    null;

  const tasks: ScheduledTaskRow[] = [];

  if (schedule?.entities?.length) {
    // Group scheduled entities by (task + alarm / period) so each distinct periodic slot is clear
    const bySlot = new Map<
      string,
      {
        name: string;
        objectId: string | null;
        periodMs: number;
        priority: number | null;
        application: boolean;
        symbols: string[];
      }
    >();
    const taskShort = schedule.task?.split('/').at(-1) ?? schedule.task ?? 'Task_Ecu';
    for (const entity of schedule.entities) {
      const alarmShort = entity.alarm?.split('/').at(-1) ?? entity.osEvent?.split('/').at(-1) ?? '';
      const slotKey = `${taskShort}:${alarmShort}:${entity.application ? 'app' : 'bsw'}`;
      let slot = bySlot.get(slotKey);
      if (!slot) {
        const alarmObj = entity.alarm ? lookup.objectByPath.get(entity.alarm) : undefined;
        const taskObj = entity.task ? lookup.objectByPath.get(entity.task) : undefined;
        slot = {
          name: alarmShort ? `${taskShort} · ${alarmShort}` : taskShort,
          objectId: alarmObj?.objectId ?? taskObj?.objectId ?? null,
          periodMs: entity.periodMs,
          priority: schedule.taskPriority ?? null,
          application: entity.application,
          symbols: [],
        };
        bySlot.set(slotKey, slot);
      }
      if (entity.symbol && !slot.symbols.includes(entity.symbol)) slot.symbols.push(entity.symbol);
    }

    for (const [slotKey, slot] of bySlot.entries()) {
      const periodField = slot.application ? linkedPeriodField : null;
      let effectivePeriodMs: number | null = slot.periodMs;
      if (periodField) {
        const raw = effectiveFieldLexeme(periodField, changes);
        const parsed = Number.parseFloat(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          effectivePeriodMs = Math.round(parsed * 1000);
        }
      }
      tasks.push({
        id: slotKey,
        name: slot.name,
        objectId: slot.objectId,
        periodMs: effectivePeriodMs,
        priority: slot.priority,
        scheduleType: slot.application ? 'App · SC1' : 'BSW · SC1',
        runnables: slot.symbols,
        isApplicationPeriodic: slot.application,
        periodField,
        periodUnit: 's',
        staged: Boolean(periodField && findStagedChange(changes, periodField.fieldId)),
      });
    }
    tasks.sort(
      (a, b) => (a.periodMs ?? 9999) - (b.periodMs ?? 9999) || a.name.localeCompare(b.name),
    );
  } else {
    // Fallback: extract directly from ECUC OsTask & OsAlarm containers
    const alarmsByTask = new Map<string, { name: string; cycleMs: number | null }[]>();
    for (const obj of projection.objects) {
      if (shortDefName(obj.definitionId) !== 'OsAlarm') continue;
      const cycleField = getFieldOnDescendant(lookup, obj.objectId, 'OsAlarmCycleTime');
      const cycleVal = parseNonNegativeInt(effectiveFieldLexeme(cycleField, changes));
      const setEvChild = (lookup.childrenByParent.get(obj.objectId) ?? [])
        .flatMap((c) => [c, ...(lookup.childrenByParent.get(c.objectId) ?? [])])
        .find((c) => shortDefName(c.definitionId) === 'OsAlarmSetEvent');
      const taskId = setEvChild
        ? lookup.referencesByObject.get(setEvChild.objectId)?.get('OsAlarmSetEventTaskRef')?.[0]
        : null;
      if (taskId) {
        let list = alarmsByTask.get(taskId);
        if (!list) alarmsByTask.set(taskId, (list = []));
        list.push({ name: obj.shortName, cycleMs: cycleVal });
      }
    }
    for (const obj of projection.objects) {
      if (shortDefName(obj.definitionId) !== 'OsTask') continue;
      const prio = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'OsTaskPriority'), changes),
      );
      const sched =
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'OsTaskSchedule'), changes) || 'FULL';
      const alarms = alarmsByTask.get(obj.objectId) ?? [];
      tasks.push({
        id: obj.objectId,
        name: obj.shortName,
        objectId: obj.objectId,
        periodMs: alarms[0]?.cycleMs ?? null,
        priority: prio,
        scheduleType: `${sched} · SC1`,
        runnables: alarms.map((a) => `${a.name}${a.cycleMs ? ` (${a.cycleMs} ms)` : ''}`),
        isApplicationPeriodic: Boolean(linkedPeriodField),
        periodField: linkedPeriodField,
        periodUnit: 's',
        staged: Boolean(linkedPeriodField && findStagedChange(changes, linkedPeriodField.fieldId)),
      });
    }
  }

  // Build SWC port mappings
  const signalLookupByPort = new Map<string, { frame: CommFrameView; signal: CommSignalView }>();
  for (const frame of commModel.frames) {
    for (const sig of frame.signals) {
      if (sig.port) signalLookupByPort.set(sig.port, { frame, signal: sig });
    }
  }

  const ports: SwcPortMappingRow[] = [];
  const swcNames: string[] = [];
  const seenSwc = new Set<string>();

  if (plan?.composition?.components?.length) {
    for (const comp of plan.composition.components) {
      const swcName =
        comp.component?.split('/').at(-1) ??
        comp.instance?.split('/').at(-1) ??
        comp.component ??
        'SWC';
      if (!seenSwc.has(swcName)) {
        seenSwc.add(swcName);
        swcNames.push(swcName);
      }
      const swcObj = comp.component ? lookup.objectByPath.get(comp.component) : undefined;

      for (const dp of comp.dataPorts ?? []) {
        const hit =
          signalLookupByPort.get(dp.path) ??
          signalLookupByPort.get(`${comp.component}/${dp.name}`) ??
          commModel.frames
            .flatMap((frame) => frame.signals.map((signal) => ({ frame, signal })))
            .find((pair) => pair.signal.port?.endsWith(`/${dp.name}`));
        ports.push({
          id: `${comp.instance}:${dp.name}`,
          swcName,
          swcObjectId: swcObj?.objectId ?? null,
          portName: dp.name,
          direction: dp.read ? 'R-Port' : 'P-Port',
          targetKind: hit ? 'ComSignal' : 'Object',
          targetLabel: hit
            ? `${hit.frame.name}.${hit.signal.name} (Bit ${hit.signal.startBit})`
            : `${dp.elementName} (${dp.cType})`,
          targetObjectId: hit?.signal.objectId ?? swcObj?.objectId ?? null,
          targetFrameId: hit?.frame.id ?? null,
          targetSignalId: hit?.signal.id ?? null,
          targetChannelId: hit?.frame.channelId ?? null,
          runnableName: dp.runnable?.split('/').at(-1) ?? dp.runnable ?? '—',
        });
      }

      for (const op of comp.operations ?? []) {
        const isDiagOp =
          (op.interface ?? '').toLowerCase().includes('data') ||
          (op.port ?? '').toLowerCase().includes('did') ||
          Boolean(plan.diagnostic && plan.diagnostic.clientPort?.endsWith(`/${op.port}`));
        const firstDid = diagModel.dids[0] ?? null;
        ports.push({
          id: `${comp.instance}:op:${op.port}:${op.operation}`,
          swcName,
          swcObjectId: swcObj?.objectId ?? null,
          portName: `${op.port}.${op.operation}`,
          direction: 'Server',
          targetKind: isDiagOp && firstDid ? 'DcmDid' : 'Object',
          targetLabel:
            isDiagOp && firstDid
              ? `DID ${firstDid.hexDisplay} (${firstDid.name})`
              : `${op.interface?.split('/').at(-1) ?? op.interface ?? ''}`,
          targetObjectId: isDiagOp && firstDid ? firstDid.objectId : (swcObj?.objectId ?? null),
          targetFrameId: null,
          targetSignalId: null,
          targetChannelId: null,
          runnableName: op.runnable?.split('/').at(-1) ?? op.runnable ?? '—',
        });
      }
    }
  } else {
    for (const obj of projection.objects) {
      if (obj.kind !== 'APPLICATION-SW-COMPONENT-TYPE') continue;
      if (!seenSwc.has(obj.shortName)) {
        seenSwc.add(obj.shortName);
        swcNames.push(obj.shortName);
      }
      const kids = lookup.childrenByParent.get(obj.objectId) ?? [];
      for (const kid of kids) {
        if (kid.kind !== 'P-PORT-PROTOTYPE' && kid.kind !== 'R-PORT-PROTOTYPE') continue;
        ports.push({
          id: kid.objectId,
          swcName: obj.shortName,
          swcObjectId: obj.objectId,
          portName: kid.shortName,
          direction: kid.kind === 'R-PORT-PROTOTYPE' ? 'R-Port' : 'P-Port',
          targetKind: 'Object',
          targetLabel: kid.path,
          targetObjectId: kid.objectId,
          targetFrameId: null,
          targetSignalId: null,
          targetChannelId: null,
          runnableName: '—',
        });
      }
    }
  }

  const maxPeriod = tasks.reduce((max, t) => Math.max(max, t.periodMs ?? 0), 0);
  const windowMs = maxPeriod > 40 ? Math.min(200, Math.ceil(maxPeriod / 10) * 10 * 2) : 40;

  return {
    osObjectId: osModule?.objectId ?? null,
    rteObjectId: rteModule?.objectId ?? null,
    tickMs: schedule?.counterTickMs ?? 1,
    windowMs,
    tasks,
    ports,
    swcNames,
  };
}

/* ==========================================================================
   Network Management (CanNm / CanSM / ComM / Nm) Model
   ========================================================================== */

export type CommCanNmRxEndpoint = {
  id: string;
  raw: string;
  display: string;
  extended: boolean;
  field: FieldDescriptor | null;
};

export type CommCanNmChannelView = {
  objectId: string;
  name: string;
  nodeIdRaw: string;
  nodeIdDisplay: string;
  nodeIdField: FieldDescriptor | null;
  nodeIdEnabled: boolean;
  nidPosition: string;
  cbvPosition: string;
  nodeDetectionEnabled: boolean;
  pduLength: number | null;
  txCanIdRaw: string;
  txCanIdDisplay: string;
  txCanIdField: FieldDescriptor | null;
  txExtended: boolean;
  rxEndpoints: CommCanNmRxEndpoint[];
  msgCycleRaw: string;
  msgCycleMs: number | null;
  msgCycleField: FieldDescriptor | null;
  repeatMsgRaw: string;
  repeatMsgMs: number | null;
  repeatMsgField: FieldDescriptor | null;
  timeoutRaw: string;
  timeoutMs: number | null;
  timeoutField: FieldDescriptor | null;
  waitBusSleepRaw: string;
  waitBusSleepMs: number | null;
  waitBusSleepField: FieldDescriptor | null;
  timingWarning: boolean;
  staged: boolean;
};

export type CommCanSmChannelView = {
  objectId: string;
  name: string;
  l1Raw: string;
  l1Ms: number | null;
  l1Field: FieldDescriptor | null;
  l1ToL2Raw: string;
  l1ToL2Count: number | null;
  l1ToL2Field: FieldDescriptor | null;
  l2Raw: string;
  l2Ms: number | null;
  l2Field: FieldDescriptor | null;
  txEnsuredRaw: string;
  txEnsuredMs: number | null;
  txEnsuredField: FieldDescriptor | null;
  demEventName: string | null;
  demEventObjectId: string | null;
  demDtcHex: string | null;
  staged: boolean;
};

export type CommNmChannelView = {
  channelId: string;
  channelName: string;
  busType: 'COMM_BUS_TYPE_CAN' | 'COMM_BUS_TYPE_CDD' | 'UNKNOWN';
  nmVariant: 'FULL' | 'PASSIVE' | 'NONE';
  comMChannelId: number | null;
  comMChannelName: string | null;
  comMChannelObjectId: string | null;
  canNm: CommCanNmChannelView | null;
  canSm: CommCanSmChannelView | null;
};

export type NetworkManagementModel = {
  hasCanNm: boolean;
  hasCanSm: boolean;
  hasComM: boolean;
  hasPersistence: boolean;
  canNmCount: number;
  canSmCount: number;
  comMCount: number;
  canNmObjectId: string | null;
  globalConfigObjectId: string | null;
  canSmObjectId: string | null;
  comMObjectId: string | null;
  globalPassiveMode: boolean;
  globalPassiveField: FieldDescriptor | null;
  channels: CommNmChannelView[];
  byChannelId: Record<string, CommNmChannelView>;
};

export function parseSecondsToMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const num = Number.parseFloat(raw.trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 1000);
}

function parseBoolLexeme(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return lower === 'true' || lower === '1';
}

export function buildNetworkManagementModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  comm: CommunicationModel,
  diag: DiagnosticsModel,
): NetworkManagementModel {
  const plan = inspection?.description ?? null;
  const hasPersistence = Boolean(diag.nvm.available || diag.nvm.feeObjectId || plan?.persistence);
  if (!projection) {
    return {
      hasCanNm: false,
      hasCanSm: false,
      hasComM: Boolean(plan?.modeRuntime?.channels?.length),
      hasPersistence,
      canNmCount: 0,
      canSmCount: 0,
      comMCount: plan?.modeRuntime?.channels?.length ?? 0,
      canNmObjectId: null,
      globalConfigObjectId: null,
      canSmObjectId: null,
      comMObjectId: null,
      globalPassiveMode: false,
      globalPassiveField: null,
      channels: [],
      byChannelId: {},
    };
  }

  const lookup = indexProjection(projection);
  const findModule = (name: string) =>
    projection.objects.find(
      (obj) =>
        obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
        (moduleName(obj) === name || obj.shortName === name),
    );
  const canNmModule = findModule('CanNm');
  const canSmModule = findModule('CanSM');
  const comMModule = findModule('ComM');

  const canIfTxByGlobalPdu = new Map<string, ObjectProjection>();
  const canIfRxByGlobalPdu = new Map<string, ObjectProjection>();
  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'CanIfTxPduCfg') {
      const globalRef = lookup.referencesByObject.get(obj.objectId)?.get('CanIfTxPduRef')?.[0];
      if (globalRef) canIfTxByGlobalPdu.set(globalRef, obj);
    } else if (defTail === 'CanIfRxPduCfg') {
      const globalRef = lookup.referencesByObject.get(obj.objectId)?.get('CanIfRxPduRef')?.[0];
      if (globalRef) canIfRxByGlobalPdu.set(globalRef, obj);
    }
  }

  const globalConfigs = projection.objects.filter(
    (obj) => shortDefName(obj.definitionId) === 'CanNmGlobalConfig',
  );
  const globalPassiveField =
    globalConfigs.length > 0
      ? getField(lookup, globalConfigs[0]!.objectId, 'CanNmPassiveModeEnabled')
      : null;
  const globalPassiveMode = globalPassiveField
    ? parseBoolLexeme(effectiveFieldLexeme(globalPassiveField, changes))
    : false;

  const comMChannels = projection.objects.filter(
    (obj) => shortDefName(obj.definitionId) === 'ComMChannel',
  );
  const comMInfoByObjId = new Map<
    string,
    {
      obj: ObjectProjection;
      channelId: number | null;
      busType: 'COMM_BUS_TYPE_CAN' | 'COMM_BUS_TYPE_CDD' | 'UNKNOWN';
      nmVariant: 'FULL' | 'PASSIVE' | 'NONE';
    }
  >();
  for (const obj of comMChannels) {
    const busLex = effectiveFieldLexeme(getField(lookup, obj.objectId, 'ComMBusType'), changes);
    const busType =
      busLex === 'COMM_BUS_TYPE_CAN'
        ? 'COMM_BUS_TYPE_CAN'
        : busLex === 'COMM_BUS_TYPE_CDD'
          ? 'COMM_BUS_TYPE_CDD'
          : 'UNKNOWN';
    const idLex = effectiveFieldLexeme(getField(lookup, obj.objectId, 'ComMChannelId'), changes);
    const channelId = parseNonNegativeInt(idLex);
    const nmVariantField = getFieldOnDescendant(lookup, obj.objectId, 'ComMNmVariant');
    const nmVariantLex = effectiveFieldLexeme(nmVariantField, changes).toUpperCase();
    const nmVariant =
      nmVariantLex === 'FULL' ? 'FULL' : nmVariantLex === 'PASSIVE' ? 'PASSIVE' : 'NONE';
    comMInfoByObjId.set(obj.objectId, { obj, channelId, busType, nmVariant });
  }

  const canSmByComMId = new Map<string, CommCanSmChannelView>();
  const canControllerNameByComMId = new Map<string, string>();
  const canSmNetworks = projection.objects.filter(
    (obj) => shortDefName(obj.definitionId) === 'CanSMManagerNetwork',
  );
  for (const net of canSmNetworks) {
    const comMTargetId = lookup.referencesByObject
      .get(net.objectId)
      ?.get('CanSMComMNetworkHandleRef')?.[0];
    const kids = lookup.childrenByParent.get(net.objectId) ?? [];
    const ctrlKid = kids.find((k) => shortDefName(k.definitionId) === 'CanSMController');
    const canIfCtrlId = ctrlKid
      ? lookup.referencesByObject.get(ctrlKid.objectId)?.get('CanSMControllerId')?.[0]
      : undefined;
    const canCtrlId = canIfCtrlId
      ? lookup.referencesByObject.get(canIfCtrlId)?.get('CanIfCtrlCanCtrlRef')?.[0]
      : undefined;
    const ctrlShortName =
      (canCtrlId ? lookup.objectById.get(canCtrlId)?.shortName : null) ??
      (canIfCtrlId ? lookup.objectById.get(canIfCtrlId)?.shortName : null) ??
      null;
    if (comMTargetId && ctrlShortName) {
      canControllerNameByComMId.set(comMTargetId, ctrlShortName);
    }

    const l1Field = getField(lookup, net.objectId, 'CanSMBorTimeL1');
    const l1ToL2Field = getField(lookup, net.objectId, 'CanSMBorCounterL1ToL2');
    const l2Field = getField(lookup, net.objectId, 'CanSMBorTimeL2');
    const txEnsuredField = getField(lookup, net.objectId, 'CanSMBorTimeTxEnsured');
    const l1Raw = effectiveFieldLexeme(l1Field, changes);
    const l1ToL2Raw = effectiveFieldLexeme(l1ToL2Field, changes);
    const l2Raw = effectiveFieldLexeme(l2Field, changes);
    const txEnsuredRaw = effectiveFieldLexeme(txEnsuredField, changes);

    const demRefsKid = kids.find(
      (k) => shortDefName(k.definitionId) === 'CanSMDemEventParameterRefs',
    );
    const demEventTargetId = demRefsKid
      ? lookup.referencesByObject.get(demRefsKid.objectId)?.get('CANSM_E_BUS_OFF')?.[0]
      : undefined;
    const demEventObj = demEventTargetId ? lookup.objectById.get(demEventTargetId) : undefined;
    const demEventView = demEventTargetId
      ? diag.dem.events.find((ev) => ev.objectId === demEventTargetId)
      : undefined;

    const fields = [l1Field, l1ToL2Field, l2Field, txEnsuredField].filter(
      (f): f is FieldDescriptor => f !== null,
    );
    const view: CommCanSmChannelView = {
      objectId: net.objectId,
      name: net.shortName,
      l1Raw,
      l1Ms: parseSecondsToMs(l1Raw),
      l1Field,
      l1ToL2Raw,
      l1ToL2Count: parseNonNegativeInt(l1ToL2Raw),
      l1ToL2Field,
      l2Raw,
      l2Ms: parseSecondsToMs(l2Raw),
      l2Field,
      txEnsuredRaw,
      txEnsuredMs: parseSecondsToMs(txEnsuredRaw),
      txEnsuredField,
      demEventName: demEventView?.name ?? demEventObj?.shortName ?? null,
      demEventObjectId: demEventTargetId ?? null,
      demDtcHex: demEventView?.dtcHex ?? null,
      staged: fields.some((f) => Boolean(findStagedChange(changes, f.fieldId))),
    };
    if (comMTargetId) canSmByComMId.set(comMTargetId, view);
  }

  // Also map ComMChannel -> CanController from plan.modeRuntime when CanSM is absent (CDD projects)
  for (const modeCh of plan?.modeRuntime?.channels ?? []) {
    const comMObj = lookup.objectByPath.get(modeCh.channel);
    const canIfCtrlObj = lookup.objectByPath.get(modeCh.canIfController);
    const canCtrlId = canIfCtrlObj
      ? lookup.referencesByObject.get(canIfCtrlObj.objectId)?.get('CanIfCtrlCanCtrlRef')?.[0]
      : undefined;
    const ctrlShort =
      (canCtrlId ? lookup.objectById.get(canCtrlId)?.shortName : null) ??
      canIfCtrlObj?.shortName ??
      null;
    if (comMObj && ctrlShort && !canControllerNameByComMId.has(comMObj.objectId)) {
      canControllerNameByComMId.set(comMObj.objectId, ctrlShort);
    }
  }

  const canNmByComMId = new Map<string, CommCanNmChannelView>();
  const canNmChannels = projection.objects.filter(
    (obj) => shortDefName(obj.definitionId) === 'CanNmChannelConfig',
  );
  for (const nmObj of canNmChannels) {
    const comMTargetId = lookup.referencesByObject
      .get(nmObj.objectId)
      ?.get('CanNmComMNetworkHandleRef')?.[0];
    const globalObjId = globalConfigs[0]?.objectId;
    const nodeIdField = getField(lookup, nmObj.objectId, 'CanNmNodeId');
    const nodeIdEnabledField =
      getField(lookup, nmObj.objectId, 'CanNmNodeIdEnabled') ??
      (globalObjId ? getField(lookup, globalObjId, 'CanNmNodeIdEnabled') : null);
    const nidPosField = getField(lookup, nmObj.objectId, 'CanNmPduNidPosition');
    const cbvPosField = getField(lookup, nmObj.objectId, 'CanNmPduCbvPosition');
    const nodeDetField =
      getField(lookup, nmObj.objectId, 'CanNmNodeDetectionEnabled') ??
      (globalObjId ? getField(lookup, globalObjId, 'CanNmNodeDetectionEnabled') : null);
    const pduLenField = getField(lookup, nmObj.objectId, 'CanNmPduLength');
    const msgCycleField = getField(lookup, nmObj.objectId, 'CanNmMsgCycleTime');
    const repeatMsgField = getField(lookup, nmObj.objectId, 'CanNmRepeatMessageTime');
    const timeoutField = getField(lookup, nmObj.objectId, 'CanNmTimeoutTime');
    const waitBusSleepField = getField(lookup, nmObj.objectId, 'CanNmWaitBusSleepTime');

    const nodeIdRaw = effectiveFieldLexeme(nodeIdField, changes);
    const nidPosition = effectiveFieldLexeme(nidPosField, changes) || 'CANNM_PDU_BYTE_0';
    const cbvPosition = effectiveFieldLexeme(cbvPosField, changes) || 'CANNM_PDU_BYTE_1';
    const nodeIdEnabled = nodeIdEnabledField
      ? parseBoolLexeme(effectiveFieldLexeme(nodeIdEnabledField, changes))
      : nidPosition !== 'CANNM_PDU_OFF';
    const nodeDetectionEnabled = nodeDetField
      ? parseBoolLexeme(effectiveFieldLexeme(nodeDetField, changes))
      : false;

    const kids = lookup.childrenByParent.get(nmObj.objectId) ?? [];
    let txCanIdRaw = '';
    let txCanIdField: FieldDescriptor | null = null;
    let txExtended = false;
    let pduLength: number | null = pduLenField
      ? parseNonNegativeInt(effectiveFieldLexeme(pduLenField, changes))
      : null;
    const rxEndpoints: CommCanNmRxEndpoint[] = [];

    for (const kid of kids) {
      const kidDef = shortDefName(kid.definitionId);
      if (kidDef === 'CanNmTxPdu') {
        const globalPduId = lookup.referencesByObject.get(kid.objectId)?.get('CanNmTxPduRef')?.[0];
        const canIfTx = globalPduId ? canIfTxByGlobalPdu.get(globalPduId) : undefined;
        if (globalPduId && pduLength === null) {
          const lenLex = effectiveFieldLexeme(getField(lookup, globalPduId, 'PduLength'), changes);
          pduLength = parseNonNegativeInt(lenLex);
        }
        if (canIfTx) {
          txCanIdField = getField(lookup, canIfTx.objectId, 'CanIfTxPduCanId');
          txCanIdRaw = effectiveFieldLexeme(txCanIdField, changes);
          const idTypeLex = effectiveFieldLexeme(
            getField(lookup, canIfTx.objectId, 'CanIfTxPduCanIdType'),
            changes,
          );
          txExtended = parseCanIfIdType(idTypeLex, false).isExtended;
        }
      } else if (kidDef === 'CanNmRxPdu') {
        const globalPduId = lookup.referencesByObject.get(kid.objectId)?.get('CanNmRxPduRef')?.[0];
        const canIfRx = globalPduId ? canIfRxByGlobalPdu.get(globalPduId) : undefined;
        if (globalPduId && pduLength === null) {
          const lenLex = effectiveFieldLexeme(getField(lookup, globalPduId, 'PduLength'), changes);
          pduLength = parseNonNegativeInt(lenLex);
        }
        if (canIfRx) {
          const field = getField(lookup, canIfRx.objectId, 'CanIfRxPduCanId');
          const raw = effectiveFieldLexeme(field, changes);
          const idTypeLex = effectiveFieldLexeme(
            getField(lookup, canIfRx.objectId, 'CanIfRxPduCanIdType'),
            changes,
          );
          const extended = parseCanIfIdType(idTypeLex, true).isExtended;
          rxEndpoints.push({
            id: canIfRx.objectId,
            raw,
            display: raw ? formatHexIdentifier(raw, extended ? 8 : 3) : '—',
            extended,
            field,
          });
        }
      }
    }

    const msgCycleRaw = effectiveFieldLexeme(msgCycleField, changes);
    const repeatMsgRaw = effectiveFieldLexeme(repeatMsgField, changes);
    const timeoutRaw = effectiveFieldLexeme(timeoutField, changes);
    const waitBusSleepRaw = effectiveFieldLexeme(waitBusSleepField, changes);
    const msgCycleMs = parseSecondsToMs(msgCycleRaw);
    const repeatMsgMs = parseSecondsToMs(repeatMsgRaw);
    const timeoutMs = parseSecondsToMs(timeoutRaw);
    const waitBusSleepMs = parseSecondsToMs(waitBusSleepRaw);

    const timingWarning =
      !globalPassiveMode &&
      msgCycleMs !== null &&
      msgCycleMs > 0 &&
      ((timeoutMs !== null && timeoutMs <= msgCycleMs) ||
        (repeatMsgMs !== null && repeatMsgMs < msgCycleMs));

    const fields = [
      nodeIdField,
      txCanIdField,
      msgCycleField,
      repeatMsgField,
      timeoutField,
      waitBusSleepField,
      globalPassiveField,
      ...rxEndpoints.map((ep) => ep.field),
    ].filter((f): f is FieldDescriptor => f !== null);

    const view: CommCanNmChannelView = {
      objectId: nmObj.objectId,
      name: nmObj.shortName,
      nodeIdRaw,
      nodeIdDisplay: nodeIdRaw ? formatHexIdentifier(nodeIdRaw, 2) : '—',
      nodeIdField,
      nodeIdEnabled,
      nidPosition,
      cbvPosition,
      nodeDetectionEnabled,
      pduLength,
      txCanIdRaw,
      txCanIdDisplay: txCanIdRaw ? formatHexIdentifier(txCanIdRaw, txExtended ? 8 : 3) : '—',
      txCanIdField,
      txExtended,
      rxEndpoints,
      msgCycleRaw,
      msgCycleMs,
      msgCycleField,
      repeatMsgRaw,
      repeatMsgMs,
      repeatMsgField,
      timeoutRaw,
      timeoutMs,
      timeoutField,
      waitBusSleepRaw,
      waitBusSleepMs,
      waitBusSleepField,
      timingWarning,
      staged: fields.some((f) => Boolean(findStagedChange(changes, f.fieldId))),
    };
    if (comMTargetId) canNmByComMId.set(comMTargetId, view);
  }

  // Pair each CAN channel in `comm.channels` with its ComMChannel + CanNm + CanSM views.
  // Collect explicit CanSMManagerNetwork / modeRuntime bindings first so an unbound earlier
  // channel never steals an explicitly bound ComMChannel via positional index fallback.
  const explicitMatchByChannelId = new Map<string, string>();
  const reservedComMIds = new Set<string>(canControllerNameByComMId.keys());
  for (const commCh of comm.channels) {
    for (const [comMId, ctrlName] of canControllerNameByComMId.entries()) {
      if (ctrlName === commCh.id || ctrlName === commCh.name) {
        explicitMatchByChannelId.set(commCh.id, comMId);
        reservedComMIds.add(comMId);
        break;
      }
    }
  }

  const channels: CommNmChannelView[] = [];
  const byChannelId: Record<string, CommNmChannelView> = {};
  const matchedComMIds = new Set<string>(reservedComMIds);

  comm.channels.forEach((commCh, idx) => {
    let matchedComMId: string | null = explicitMatchByChannelId.get(commCh.id) ?? null;
    if (!matchedComMId && comMChannels[idx] && !matchedComMIds.has(comMChannels[idx]!.objectId)) {
      matchedComMId = comMChannels[idx]!.objectId;
    }
    if (matchedComMId) matchedComMIds.add(matchedComMId);
    const comMInfo = matchedComMId ? comMInfoByObjId.get(matchedComMId) : undefined;
    const canSm = matchedComMId ? (canSmByComMId.get(matchedComMId) ?? null) : null;
    const canNm = matchedComMId ? (canNmByComMId.get(matchedComMId) ?? null) : null;
    const entry: CommNmChannelView = {
      channelId: commCh.id,
      channelName: commCh.name,
      busType: comMInfo?.busType ?? (canSm ? 'COMM_BUS_TYPE_CAN' : 'UNKNOWN'),
      nmVariant: comMInfo?.nmVariant ?? (canNm ? (globalPassiveMode ? 'PASSIVE' : 'FULL') : 'NONE'),
      comMChannelId: comMInfo?.channelId ?? null,
      comMChannelName: comMInfo?.obj.shortName ?? null,
      comMChannelObjectId: matchedComMId,
      canNm,
      canSm,
    };
    channels.push(entry);
    byChannelId[commCh.id] = entry;
  });

  const canNmCount = canNmChannels.length;
  const canSmCount = canSmNetworks.length;
  const comMCount = comMChannels.length || (plan?.modeRuntime?.channels?.length ?? 0);

  return {
    hasCanNm: Boolean(canNmModule || canNmCount > 0),
    hasCanSm: Boolean(canSmModule || canSmCount > 0),
    hasComM: Boolean(comMModule || comMCount > 0),
    hasPersistence,
    canNmCount,
    canSmCount,
    comMCount,
    canNmObjectId: canNmModule?.objectId ?? canNmChannels[0]?.objectId ?? null,
    globalConfigObjectId:
      globalConfigs[0]?.objectId ?? canNmModule?.objectId ?? canNmChannels[0]?.objectId ?? null,
    canSmObjectId: canSmModule?.objectId ?? canSmNetworks[0]?.objectId ?? null,
    comMObjectId: comMModule?.objectId ?? comMChannels[0]?.objectId ?? null,
    globalPassiveMode,
    globalPassiveField,
    channels,
    byChannelId,
  };
}

/* ==========================================================================
   Living Layered Architecture Canvas Model
   ========================================================================== */

export type ArchRole = 'blue' | 'gold' | 'purple' | 'teal' | 'neutral';

export type ArchModuleNode = {
  id: string;
  label: string;
  role: ArchRole;
  present: boolean;
  planned: boolean;
  objectId: string | null;
  errors: number;
  warnings: number;
  modified: boolean;
  metric: string;
  targetView:
    | 'communication'
    | 'diagnostics'
    | 'scheduling'
    | 'testbench'
    | 'configuration'
    | 'delivery'
    | 'planned';
  targetChannel?: string;
  targetCommSubTab?: 'matrix' | 'nm';
  targetDiagTab?: DiagFocusTab;
  plannedDescKey?: string;
  plannedTag?: string | null;
};

export type ArchSwcCard = {
  id: string;
  name: string;
  objectId: string | null;
  portCount: number;
  periodMs: number | null;
  errors: number;
};

export type ArchPathSpec = {
  labelKey: string;
  nodes: string[];
  edges: [string, string][];
};

export type ArchitectureModel = {
  swcs: ArchSwcCard[];
  modules: Record<string, ArchModuleNode>;
  paths: Record<string, ArchPathSpec>;
  summary: {
    channels: number;
    frames: number;
    signals: number;
    udsServices: number;
    dids: number;
    tasks: number;
    swcs: number;
    runnables: number;
    ports: number;
  };
};

export function buildArchitectureModel(
  projection: ProjectProjection | null,
  tree: readonly TreeNode[],
  marks: ReadonlyMap<string, ObjectMarks>,
  inspection: IntegrationInspection | null,
  comm: CommunicationModel,
  diag: DiagnosticsModel,
  sched: SchedulingModel,
  changes: readonly ConfigurationChange[] = [],
): ArchitectureModel {
  const moduleNodes = new Map<
    string,
    { objectId: string; mark: ObjectMarks | undefined; count: number }
  >();
  const countDesc = (node: TreeNode): number =>
    node.children.reduce((sum, child) => sum + 1 + countDesc(child), 0);

  const modGroup = tree.find((node) => node.key === 'group:modules')?.children ?? [];
  for (const node of modGroup) {
    if (node.type !== 'object') continue;
    const name = moduleLabel(node.object);
    if (!moduleNodes.has(name)) {
      moduleNodes.set(name, {
        objectId: node.key,
        mark: marks.get(node.key),
        count: countDesc(node),
      });
    }
  }

  // SWC cards from real project objects + composition contract
  const swcs: ArchSwcCard[] = [];
  const plan = inspection?.description ?? null;
  const lookup = indexProjection(projection);
  let totalRunnables = 0;

  if (plan?.composition?.components?.length) {
    for (const comp of plan.composition.components) {
      const name =
        comp.component?.split('/').at(-1) ??
        comp.instance?.split('/').at(-1) ??
        comp.component ??
        'SWC';
      const obj = comp.component ? lookup.objectByPath.get(comp.component) : undefined;
      const dataPorts = comp.dataPorts ?? [];
      const operations = comp.operations ?? [];
      const modePorts = comp.modePorts ?? [];
      const runnables = comp.runnables ?? [];
      const portCount = dataPorts.length + operations.length + modePorts.length;
      const periodic = runnables.find((r) => r.periodMs !== null)?.periodMs ?? null;
      totalRunnables += runnables.length;
      swcs.push({
        id: `SWC_${name}`,
        name,
        objectId: obj?.objectId ?? null,
        portCount,
        periodMs: periodic,
        errors: obj ? (marks.get(obj.objectId)?.errors ?? 0) : 0,
      });
    }
  } else if (projection) {
    for (const obj of projection.objects) {
      if (obj.kind !== 'APPLICATION-SW-COMPONENT-TYPE') continue;
      const kids = lookup.childrenByParent.get(obj.objectId) ?? [];
      const portCount = kids.filter(
        (k) => k.kind === 'P-PORT-PROTOTYPE' || k.kind === 'R-PORT-PROTOTYPE',
      ).length;
      swcs.push({
        id: `SWC_${obj.shortName}`,
        name: obj.shortName,
        objectId: obj.objectId,
        portCount,
        periodMs: null,
        errors: marks.get(obj.objectId)?.errors ?? 0,
      });
    }
  }

  const info = (name: string) => moduleNodes.get(name);
  const makeModule = (
    id: string,
    role: ArchRole,
    metric: string,
    targetView: ArchModuleNode['targetView'],
    options?: {
      planned?: boolean;
      presentOverride?: boolean;
      extraErrors?: number;
      targetChannel?: string;
      targetCommSubTab?: 'matrix' | 'nm';
      targetDiagTab?: DiagFocusTab;
      plannedDescKey?: string;
      plannedTag?: string | null;
    },
  ): ArchModuleNode => {
    const found = info(id);
    const present = options?.presentOverride ?? Boolean(found);
    const planned = Boolean(options?.planned) && !present;
    const plannedTag = planned
      ? options?.plannedTag !== undefined
        ? options.plannedTag
        : 'planned'
      : null;
    return {
      id,
      label: id,
      role,
      present,
      planned,
      objectId: found?.objectId ?? null,
      errors: (found?.mark?.errors ?? 0) + (options?.extraErrors ?? 0),
      warnings: found?.mark?.warnings ?? 0,
      modified: Boolean(found?.mark?.modified || found?.mark?.unapplied),
      metric,
      targetView: planned ? 'planned' : targetView,
      targetChannel: options?.targetChannel,
      targetCommSubTab: options?.targetCommSubTab,
      targetDiagTab: options?.targetDiagTab,
      plannedDescKey: options?.plannedDescKey,
      plannedTag,
    };
  };

  const nm = buildNetworkManagementModel(projection, inspection, changes, comm, diag);
  const modeRulesCount = plan?.modeRuntime?.rules.length ?? 0;
  const reqIdText = diag.params.find((p) => p.id === 'reqId')?.displayValue ?? '—';
  const respIdText = diag.params.find((p) => p.id === 'respId')?.displayValue ?? '—';
  const nCrText = diag.params.find((p) => p.id === 'nCr')?.displayValue ?? '—';
  const canSummary = comm.channels.length
    ? comm.channels
        .map((ch) => `${ch.id} ${ch.fdEnabled ? 'FD' : 'Classic'} (${ch.maxDlc}B)`)
        .join(' · ')
    : `${info('Can')?.count ?? 0}`;

  const demPresent = diag.dem.available;
  const nvmPresent = diag.nvm.available;
  const feePresent = Boolean(diag.nvm.feeObjectId || info('Fee') || plan?.persistence);
  const flsPresent = Boolean(info('Fls') || feePresent || plan?.persistence);
  const lsdurPresent = Boolean(
    info('LSduR') || info('PduR') || comm.totalFrames > 0 || diag.enabledServiceCount > 0,
  );
  const commPresent = Boolean(info('ComM') || nm.hasComM);
  const canSmFull = Boolean(info('CanSM') || nm.hasCanSm);
  const canSmPresent = Boolean(canSmFull || plan?.modeRuntime);
  const canNmPresent = Boolean(info('CanNm') || nm.hasCanNm);
  const canNmVariant = nm.globalPassiveMode ? 'PASSIVE' : 'FULL';
  const ecuMHasGoDown = Boolean(demPresent || nvmPresent || canNmPresent);

  const modules: Record<string, ArchModuleNode> = {
    RTE: makeModule(
      'Rte',
      'teal',
      `${totalRunnables || sched.tasks.length} Runnable · ${sched.ports.length} Port · ${sched.tasks.length} Slot`,
      'scheduling',
    ),
    Os: makeModule('Os', 'teal', `${sched.tasks.length} · SC1`, 'scheduling'),
    EcuM: makeModule(
      'EcuM',
      'teal',
      ecuMHasGoDown ? 'Startup / GoDown' : 'Startup / Run',
      'configuration',
      { presentOverride: Boolean(info('EcuM') || plan?.modeRuntime) },
    ),
    BswM: makeModule(
      'BswM',
      'teal',
      modeRulesCount > 0 ? `${modeRulesCount} Mode` : `${info('BswM')?.count ?? 0}`,
      'scheduling',
    ),
    Det: makeModule(
      'Det',
      'teal',
      info('Det') ? `${info('Det')!.count}` : 'Host Hook',
      'configuration',
    ),
    Dem: makeModule(
      'Dem',
      demPresent ? 'gold' : 'neutral',
      demPresent ? `${diag.dem.events.length} Ev · ${diag.dem.dtcCount} DTC` : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: demPresent,
        targetDiagTab: 'dem',
      },
    ),
    NvM: makeModule(
      'NvM',
      nvmPresent ? 'teal' : 'neutral',
      nvmPresent ? `${diag.nvm.blocks.length} Block · CRC` : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: nvmPresent,
        targetDiagTab: 'nvm',
      },
    ),
    Fee: makeModule(
      'Fee',
      feePresent ? 'teal' : 'neutral',
      feePresent ? 'Dual-Bank · Fls' : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: feePresent,
        targetDiagTab: 'nvm',
      },
    ),
    MemIf: makeModule('MemIf', 'neutral', '', 'planned', {
      planned: true,
      plannedDescKey: 'editor.arch.planned.MemIf',
      plannedTag: 'M5',
    }),
    Fls: makeModule(
      'Fls',
      flsPresent ? 'teal' : 'neutral',
      flsPresent ? 'Virtual NOR' : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: flsPresent,
        targetDiagTab: 'nvm',
      },
    ),
    Com: makeModule('Com', 'blue', `${comm.totalFrames} / ${comm.totalSignals}`, 'communication', {
      extraErrors: comm.totalBitIssues,
    }),
    Dcm: makeModule(
      'Dcm',
      'gold',
      `${diag.enabledServiceCount} UDS · ${diag.dids.length} DID${diag.routines.length ? ` · ${diag.routines.length} Rtn` : ''}`,
      'diagnostics',
      { targetDiagTab: 'did' },
    ),
    CanSM: makeModule(
      'CanSM',
      canSmPresent ? 'blue' : 'neutral',
      canSmFull
        ? `${nm.canSmCount || comm.channels.length || 1} Ch · L1/L2 BOR`
        : canSmPresent
          ? 'CDD'
          : '',
      'communication',
      {
        planned: false,
        presentOverride: canSmPresent,
        targetCommSubTab: 'nm',
      },
    ),
    ComM: makeModule(
      'ComM',
      commPresent ? 'blue' : 'neutral',
      commPresent ? `${nm.comMCount || 1} Ch · ${canSmFull ? 'CAN' : 'CDD'}` : '',
      'communication',
      {
        planned: false,
        presentOverride: commPresent,
        targetCommSubTab: 'nm',
      },
    ),
    CanNm: makeModule(
      'CanNm',
      canNmPresent ? 'blue' : 'neutral',
      canNmPresent ? `${nm.canNmCount || 1} Ch · ${canNmVariant}` : '',
      'communication',
      {
        planned: false,
        presentOverride: canNmPresent,
        targetCommSubTab: 'nm',
      },
    ),
    PduR: makeModule(
      'PduR',
      'blue',
      `${comm.routes.length} / ${comm.gatewayCount} GW`,
      'communication',
      { targetChannel: 'GW' },
    ),
    CanTp: makeModule(
      'CanTp',
      'gold',
      `${reqIdText}→${respIdText} · N_Cr ${nCrText}`,
      'diagnostics',
    ),
    LSduR: makeModule(
      'LSduR',
      lsdurPresent ? 'blue' : 'neutral',
      lsdurPresent ? 'PduR / CanTp ↔ CanIf' : '',
      'communication',
      {
        planned: false,
        presentOverride: lsdurPresent,
      },
    ),
    CanIf: makeModule(
      'CanIf',
      'blue',
      `${comm.channels.length || 1} ch · ${comm.totalFrames}`,
      'communication',
    ),
    CanTrcv: makeModule('CanTrcv', 'neutral', '', 'planned', {
      planned: true,
      plannedDescKey: 'editor.arch.planned.CanTrcv',
      plannedTag: 'M4',
    }),
    Can: makeModule('Can', 'blue', canSummary, 'communication', {
      targetChannel: comm.channels[0]?.id,
    }),
    IoHwAb: makeModule('IoHwAb', 'neutral', '', 'planned', {
      planned: true,
      plannedDescKey: 'editor.arch.planned.IoHwAb',
      plannedTag: 'M4',
    }),
    CDD: {
      id: 'CDD',
      label: 'CDD',
      role: 'teal',
      present: true,
      planned: false,
      objectId: null,
      errors: 0,
      warnings: 0,
      modified: false,
      metric: 'app/',
      targetView: 'planned',
      plannedDescKey: 'editor.arch.planned.CDD',
    },
  };

  const swcIds = swcs.map((s) => s.id);
  const canTrcvPresent = modules.CanTrcv.present;
  const paths: Record<string, ArchPathSpec> = {
    RTE: {
      labelKey: 'editor.arch.flow.RTE',
      nodes: [...swcIds, 'RTE', 'Os', 'Com', 'Dcm'],
      edges: [
        ...swcIds.map((id): [string, string] => [id, 'RTE']),
        ['RTE', 'Os'],
        ['RTE', 'Com'],
        ['RTE', 'Dcm'],
      ],
    },
    Os: {
      labelKey: 'editor.arch.flow.Os',
      nodes: [...swcIds, 'RTE', 'Os', 'EcuM', 'BswM', 'VHOST'],
      edges: [
        ['Os', 'RTE'],
        ['Os', 'EcuM'],
        ['Os', 'BswM'],
        ['Os', 'VHOST'],
        ...swcIds.slice(0, 2).map((id): [string, string] => ['RTE', id]),
      ],
    },
    BswM: {
      labelKey: 'editor.arch.flow.BswM',
      nodes: ['EcuM', 'BswM', 'CanSM', 'Com', 'CanIf'],
      edges: [
        ['EcuM', 'BswM'],
        ['BswM', 'CanSM'],
        ['CanSM', 'CanIf'],
      ],
    },
    EcuM: {
      labelKey: 'editor.arch.flow.EcuM',
      nodes: ['VHOST', 'EcuM', 'Os', 'BswM'],
      edges: [
        ['VHOST', 'EcuM'],
        ['EcuM', 'Os'],
        ['EcuM', 'BswM'],
      ],
    },
    Det: {
      labelKey: 'editor.arch.flow.Det',
      nodes: ['Det', 'Com', 'Dcm', 'Os', 'VHOST'],
      edges: [['Det', 'VHOST']],
    },
    Com: {
      labelKey: 'editor.arch.flow.Com',
      nodes: [...swcIds, 'RTE', 'Com', 'PduR', 'CanIf', 'Can', 'VHOST'],
      edges: [
        ...swcIds.map((id): [string, string] => [id, 'RTE']),
        ['RTE', 'Com'],
        ['Com', 'PduR'],
        ['PduR', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    Dcm: {
      labelKey: 'editor.arch.flow.Dcm',
      nodes: [
        ...swcIds.slice(0, 1),
        'RTE',
        'Dcm',
        ...(demPresent ? ['Dem'] : []),
        'PduR',
        'CanTp',
        'CanIf',
        'Can',
        'VHOST',
      ],
      edges: [
        ...(swcIds[0] ? [[swcIds[0], 'RTE'] as [string, string]] : []),
        ['RTE', 'Dcm'],
        ...(demPresent ? [['Dem', 'Dcm'] as [string, string]] : []),
        ['Dcm', 'PduR'],
        ['PduR', 'CanTp'],
        ['CanTp', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    ...(demPresent
      ? {
          Dem: {
            labelKey: 'editor.arch.flow.Dem',
            nodes: [
              ...swcIds.slice(0, 1),
              'RTE',
              'Dem',
              'Dcm',
              ...(nvmPresent ? ['NvM'] : []),
              ...(feePresent ? ['Fee'] : []),
              ...(flsPresent ? ['Fls'] : []),
              'VHOST',
            ],
            edges: [
              ...(swcIds[0] ? [[swcIds[0], 'RTE'] as [string, string]] : []),
              ['RTE', 'Dem'],
              ['Dem', 'Dcm'],
              ...(nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...(nvmPresent && feePresent ? [['NvM', 'Fee'] as [string, string]] : []),
              ...(feePresent && flsPresent
                ? [['Fee', 'Fls'] as [string, string], ['Fls', 'VHOST'] as [string, string]]
                : feePresent
                  ? [['Fee', 'VHOST'] as [string, string]]
                  : []),
            ],
          },
        }
      : {}),
    ...(nvmPresent
      ? {
          NvM: {
            labelKey: 'editor.arch.flow.NvM',
            nodes: [
              ...(demPresent ? ['Dem'] : []),
              'NvM',
              ...(feePresent ? ['Fee'] : []),
              ...(flsPresent ? ['Fls'] : []),
              'VHOST',
            ],
            edges: [
              ...(demPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...(feePresent
                ? [
                    ['NvM', 'Fee'] as [string, string],
                    ...(flsPresent
                      ? [['Fee', 'Fls'] as [string, string], ['Fls', 'VHOST'] as [string, string]]
                      : [['Fee', 'VHOST'] as [string, string]]),
                  ]
                : [['NvM', 'VHOST'] as [string, string]]),
            ],
          },
        }
      : {}),
    ...(feePresent
      ? {
          Fee: {
            labelKey: 'editor.arch.flow.Fee',
            nodes: [
              ...(demPresent ? ['Dem'] : []),
              ...(nvmPresent ? ['NvM'] : []),
              'Fee',
              ...(flsPresent ? ['Fls'] : []),
              'VHOST',
            ],
            edges: [
              ...(demPresent && nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...(nvmPresent ? [['NvM', 'Fee'] as [string, string]] : []),
              ...(flsPresent
                ? [['Fee', 'Fls'] as [string, string], ['Fls', 'VHOST'] as [string, string]]
                : [['Fee', 'VHOST'] as [string, string]]),
            ],
          },
        }
      : {}),
    ...(flsPresent
      ? {
          Fls: {
            labelKey: 'editor.arch.flow.Fls',
            nodes: [
              ...(demPresent ? ['Dem'] : []),
              ...(nvmPresent ? ['NvM'] : []),
              ...(feePresent ? ['Fee'] : []),
              'Fls',
              'VHOST',
            ],
            edges: [
              ...(demPresent && nvmPresent ? [['Dem', 'NvM'] as [string, string]] : []),
              ...(nvmPresent && feePresent ? [['NvM', 'Fee'] as [string, string]] : []),
              ...(feePresent ? [['Fee', 'Fls'] as [string, string]] : []),
              ['Fls', 'VHOST'],
            ],
          },
        }
      : {}),
    PduR: {
      labelKey: 'editor.arch.flow.PduR',
      nodes: ['Com', 'Dcm', 'PduR', 'CanTp', ...(lsdurPresent ? ['LSduR'] : []), 'CanIf', 'Can'],
      edges: [
        ['Com', 'PduR'],
        ['Dcm', 'PduR'],
        ['PduR', 'CanTp'],
        ...(lsdurPresent
          ? [
              ['PduR', 'LSduR'] as [string, string],
              ['CanTp', 'LSduR'] as [string, string],
              ['LSduR', 'CanIf'] as [string, string],
            ]
          : [['PduR', 'CanIf'] as [string, string], ['CanTp', 'CanIf'] as [string, string]]),
        ['CanIf', 'Can'],
      ],
    },
    CanTp: {
      labelKey: 'editor.arch.flow.CanTp',
      nodes: ['Dcm', 'PduR', 'CanTp', ...(lsdurPresent ? ['LSduR'] : []), 'CanIf', 'Can', 'VHOST'],
      edges: [
        ['Dcm', 'PduR'],
        ['PduR', 'CanTp'],
        ...(lsdurPresent
          ? [['CanTp', 'LSduR'] as [string, string], ['LSduR', 'CanIf'] as [string, string]]
          : [['CanTp', 'CanIf'] as [string, string]]),
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    ...(lsdurPresent
      ? {
          LSduR: {
            labelKey: 'editor.arch.flow.LSduR',
            nodes: ['PduR', 'CanTp', 'LSduR', 'CanIf', 'Can'],
            edges: [
              ['PduR', 'LSduR'],
              ['CanTp', 'LSduR'],
              ['LSduR', 'CanIf'],
              ['CanIf', 'Can'],
            ],
          },
        }
      : {}),
    CanSM: {
      labelKey: 'editor.arch.flow.CanSM',
      nodes: [
        ...(commPresent ? ['ComM'] : []),
        'BswM',
        'CanSM',
        'CanIf',
        ...(canTrcvPresent ? ['CanTrcv'] : []),
        'Can',
        ...(demPresent ? ['Dem'] : []),
      ],
      edges: [
        ...(commPresent ? [['ComM', 'CanSM'] as [string, string]] : []),
        ['BswM', 'CanSM'],
        ['CanSM', 'CanIf'],
        ...(canTrcvPresent ? [['CanIf', 'CanTrcv'] as [string, string]] : []),
        ['CanIf', 'Can'],
        ...(demPresent ? [['CanSM', 'Dem'] as [string, string]] : []),
      ],
    },
    ...(commPresent
      ? {
          ComM: {
            labelKey: 'editor.arch.flow.ComM',
            nodes: ['RTE', 'ComM', 'CanSM', ...(canNmPresent ? ['CanNm'] : []), 'BswM', 'EcuM'],
            edges: [
              ['RTE', 'ComM'],
              ['ComM', 'CanSM'],
              ...(canNmPresent ? [['ComM', 'CanNm'] as [string, string]] : []),
              ['ComM', 'BswM'],
              ['BswM', 'EcuM'],
            ],
          },
        }
      : {}),
    ...(canNmPresent
      ? {
          CanNm: {
            labelKey: 'editor.arch.flow.CanNm',
            nodes: ['CanNm', 'CanIf', 'Can', 'VHOST', 'ComM', 'BswM', 'EcuM'],
            edges: [
              ['CanNm', 'CanIf'],
              ['CanIf', 'Can'],
              ['Can', 'VHOST'],
              ['CanNm', 'ComM'],
              ['ComM', 'BswM'],
              ['BswM', 'EcuM'],
            ],
          },
        }
      : {}),
    CanIf: {
      labelKey: 'editor.arch.flow.CanIf',
      nodes: [
        'PduR',
        'CanTp',
        ...(lsdurPresent ? ['LSduR'] : []),
        'CanSM',
        ...(canNmPresent ? ['CanNm'] : []),
        'CanIf',
        ...(canTrcvPresent ? ['CanTrcv'] : []),
        'Can',
        'VHOST',
      ],
      edges: [
        ...(lsdurPresent
          ? [
              ['PduR', 'LSduR'] as [string, string],
              ['CanTp', 'LSduR'] as [string, string],
              ['LSduR', 'CanIf'] as [string, string],
            ]
          : [['PduR', 'CanIf'] as [string, string], ['CanTp', 'CanIf'] as [string, string]]),
        ...(canNmPresent ? [['CanNm', 'CanIf'] as [string, string]] : []),
        ...(canTrcvPresent ? [['CanIf', 'CanTrcv'] as [string, string]] : []),
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    ...(canTrcvPresent
      ? {
          CanTrcv: {
            labelKey: 'editor.arch.flow.CanTrcv',
            nodes: ['CanIf', 'CanTrcv', 'VHOST'],
            edges: [
              ['CanIf', 'CanTrcv'],
              ['CanTrcv', 'VHOST'],
            ],
          },
        }
      : {}),
    Can: {
      labelKey: 'editor.arch.flow.Can',
      nodes: [
        'Com',
        'Dcm',
        'PduR',
        'CanTp',
        ...(lsdurPresent ? ['LSduR'] : []),
        'CanIf',
        'Can',
        'VHOST',
      ],
      edges: [
        ['Com', 'PduR'],
        ['Dcm', 'PduR'],
        ['PduR', 'CanTp'],
        ...(lsdurPresent
          ? [
              ['PduR', 'LSduR'] as [string, string],
              ['CanTp', 'LSduR'] as [string, string],
              ['LSduR', 'CanIf'] as [string, string],
            ]
          : [['PduR', 'CanIf'] as [string, string], ['CanTp', 'CanIf'] as [string, string]]),
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    },
    VHOST: {
      labelKey: 'editor.arch.flow.VHOST',
      nodes: [
        'Os',
        'EcuM',
        'Can',
        ...(canTrcvPresent ? ['CanTrcv'] : []),
        ...(flsPresent ? ['Fls'] : []),
        'VHOST',
      ],
      edges: [
        ['Can', 'VHOST'],
        ...(flsPresent ? [['Fls', 'VHOST'] as [string, string]] : []),
        ['Os', 'VHOST'],
        ['EcuM', 'VHOST'],
      ],
    },
  };

  for (const swc of swcs) {
    paths[swc.id] = {
      labelKey: 'editor.arch.flow.SWC',
      nodes: [swc.id, 'RTE', 'Com', 'PduR', 'CanIf', 'Can', 'VHOST'],
      edges: [
        [swc.id, 'RTE'],
        ['RTE', 'Com'],
        ['Com', 'PduR'],
        ['PduR', 'CanIf'],
        ['CanIf', 'Can'],
        ['Can', 'VHOST'],
      ],
    };
  }

  return {
    swcs,
    modules,
    paths,
    summary: {
      channels: comm.channels.length,
      frames: comm.totalFrames,
      signals: comm.totalSignals,
      udsServices: diag.enabledServiceCount,
      dids: diag.dids.length,
      tasks: sched.tasks.length,
      swcs: swcs.length,
      runnables: totalRunnables,
      ports: sched.ports.length,
    },
  };
}
