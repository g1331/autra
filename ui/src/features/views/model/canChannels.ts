import type {
  ConfigurationChange,
  FieldDescriptor,
  ProjectProjection,
  ValueState,
} from '../../../ipc/types';
import { parseNonNegativeInt } from '../bitLayout';
import type { FieldLookup, PlanDescription } from './shared';
import {
  effectiveFieldLexeme,
  findStagedChange,
  getFieldOnDescendant,
  shortDefName,
} from './shared';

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
  controllerId: number | null;
  controllerObjectId: string | null;
  clusterPath: string | null;
  physicalChannelPath: string | null;
  /**
   * True when a generic ECUC controller (e.g. `Controller`, `Controller1`) has not yet
   * been uniquely mapped to an extract cluster via explicit PDU trigger references or
   * authoritative `integrationInspection` runtime channels (P1-3).
   */
  identityUnresolved?: boolean;
};

function explicitFieldLexeme(
  field: FieldDescriptor | null | undefined,
  changes: readonly ConfigurationChange[],
): string | null {
  if (!field) return null;
  const staged = findStagedChange(changes, field.fieldId);
  const value: ValueState = staged?.op === 'set-value' ? staged.value : field.current;
  return value.state === 'explicit' ? value.value.lexeme : null;
}

function normalizeControllerId(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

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
const GENERIC_PHYSICAL_CHANNEL_NAMES = new Set([
  'channel',
  'physicalchannel',
  'canphysicalchannel',
]);

const GENERIC_CONTROLLER_NAME_RE = /^Controller(\d*)$/;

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

export function resolveChannelForCanIfPdu(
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

export function collectCanChannels(
  projection: ProjectProjection,
  plan: PlanDescription | null,
  lookup: FieldLookup,
  changes: readonly ConfigurationChange[],
) {
  const channelMap = new Map<string, CommChannelInfo>();
  const channelIdByPhysicalPath = new Map<string, string>();
  const channelNameByPhysicalPath = new Map<string, string>();
  const tailOccurrences = new Map<string, string[]>();
  const runtimeChannels = plan?.communicationRuntime?.channels?.length
    ? plan.communicationRuntime.channels
    : plan?.communicationRuntime?.can
      ? [plan.communicationRuntime.can]
      : [];

  const canClusters = projection.objects.filter((obj) => obj.kind === 'CAN-CLUSTER');
  const canPhysicalChannels = projection.objects.filter(
    (obj) => obj.kind === 'CAN-PHYSICAL-CHANNEL',
  );
  const findClusterPath = (
    physicalChannel: string | null | undefined,
    network: string | null | undefined,
    displayName: string,
  ): string | null => {
    const exact = canClusters.find(
      (cluster) =>
        (physicalChannel &&
          (physicalChannel === cluster.path || physicalChannel.startsWith(`${cluster.path}/`))) ||
        (network && network === cluster.path),
    );
    if (exact) return exact.path;
    const byName = canClusters.filter(
      (cluster) =>
        cluster.shortName === displayName ||
        cluster.shortName.toLowerCase() === displayName.toLowerCase(),
    );
    return byName.length === 1 ? byName[0].path : null;
  };

  // Resolve controller -> physical channel / cluster ONLY from uniquely provable explicit
  // PDU trigger references (`CanIf*PduCfg` -> `EcuC Pdu` -> all `SysTPduTo*TriggeringRef` values).
  // Never guess by CanControllerId, suffix array index, or controller shortName in multi-cluster (P1-B).
  const TRIGGER_REF_NAMES = new Set(['SysTPduToFrameTriggeringRef', 'SysTPduToPduTriggeringRef']);
  type ResolvedExtractChannel = {
    displayName: string;
    clusterPath: string | null;
    physicalChannelPath: string | null;
  };
  const candidatesByController = new Map<string, Map<string, ResolvedExtractChannel>>();
  const conflictedControllers = new Set<string>();
  if (runtimeChannels.length === 0 && (canClusters.length > 0 || canPhysicalChannels.length > 0)) {
    const matchExtractChannelFromRefPath = (refPath: string): ResolvedExtractChannel | null => {
      const phys = canPhysicalChannels.find(
        (ch) => refPath === ch.path || refPath.startsWith(`${ch.path}/`),
      );
      if (phys) {
        const clusterPath = findClusterPath(phys.path, null, phys.shortName);
        return {
          displayName: physicalChannelDisplayName(phys.path, clusterPath, phys.shortName),
          clusterPath,
          physicalChannelPath: phys.path,
        };
      }
      const cluster = canClusters.find(
        (c) => refPath === c.path || refPath.startsWith(`${c.path}/`),
      );
      if (cluster) {
        const matchingPhys = canPhysicalChannels.filter((ch) =>
          ch.path.startsWith(`${cluster.path}/`),
        );
        const uniquePhys = matchingPhys.length === 1 ? matchingPhys[0] : null;
        return {
          displayName: physicalChannelDisplayName(
            uniquePhys?.path ?? null,
            cluster.path,
            cluster.shortName,
          ),
          clusterPath: cluster.path,
          physicalChannelPath: uniquePhys?.path ?? null,
        };
      }
      return null;
    };

    for (const obj of projection.objects) {
      const defTail = shortDefName(obj.definitionId);
      const isTx = defTail === 'CanIfTxPduCfg';
      const isRx = defTail === 'CanIfRxPduCfg';
      if (!isTx && !isRx) continue;
      const ctrlName = resolveChannelForCanIfPdu(lookup, obj.objectId, isTx);
      if (!ctrlName) continue;
      const globalPduIds =
        lookup.referencesByObject
          .get(obj.objectId)
          ?.get(isTx ? 'CanIfTxPduRef' : 'CanIfRxPduRef') ?? [];
      for (const globalPduId of globalPduIds) {
        // Count explicit trigger references per single PDU by field identity BEFORE
        // cluster matching. Edges for the same fieldId only supplement the path without
        // double-counting; any single PDU with > 1 explicit trigger ref (even if all
        // paths are stale/unmatched) permanently locks the controller as conflicted (R4 #1).
        const fieldPathsById = new Map<string, string>();
        for (const f of lookup.byObjectIdList.get(globalPduId) ?? []) {
          if (!TRIGGER_REF_NAMES.has(shortDefName(f.definitionId))) continue;
          if (f.reference?.state !== 'explicit') continue;
          const resolvedPath =
            f.reference.rawPath ||
            (f.reference.target?.kind === 'existing'
              ? (lookup.objectById.get(f.reference.target.objectId)?.path ?? '')
              : '');
          fieldPathsById.set(f.fieldId, resolvedPath);
        }
        for (const edge of lookup.referencesByNodeId.get(globalPduId) ?? []) {
          if (edge.objectId !== globalPduId) continue;
          const field = lookup.byFieldId.get(edge.fieldId);
          if (!field || !TRIGGER_REF_NAMES.has(shortDefName(field.definitionId))) continue;
          if (field.reference && field.reference.state !== 'explicit') continue;
          const edgePath =
            (edge.targetId ? lookup.objectById.get(edge.targetId)?.path : null) ??
            (field.reference?.state === 'explicit' ? field.reference.rawPath : null) ??
            '';
          if (!fieldPathsById.has(edge.fieldId)) {
            if (edgePath) fieldPathsById.set(edge.fieldId, edgePath);
          } else if (!fieldPathsById.get(edge.fieldId) && edgePath) {
            fieldPathsById.set(edge.fieldId, edgePath);
          }
        }
        if (fieldPathsById.size === 0) continue;
        if (fieldPathsById.size > 1) {
          conflictedControllers.add(ctrlName);
          continue;
        }

        const [onlyPath] = fieldPathsById.values();
        if (!onlyPath) continue;
        const matched = matchExtractChannelFromRefPath(onlyPath);
        if (!matched) continue;
        const identityKey =
          matched.clusterPath ?? matched.physicalChannelPath ?? matched.displayName;
        let bucket = candidatesByController.get(ctrlName);
        if (!bucket) candidatesByController.set(ctrlName, (bucket = new Map()));
        if (!bucket.has(identityKey)) bucket.set(identityKey, matched);
      }
    }
  }

  const inferredByController = new Map<string, ResolvedExtractChannel>();
  for (const [ctrlName, bucket] of candidatesByController.entries()) {
    // Only bind when zero PDUs conflict and explicit references resolve to ONE unique cluster/channel.
    if (conflictedControllers.has(ctrlName)) continue;
    if (bucket.size === 1) {
      const [only] = bucket.values();
      if (only) inferredByController.set(ctrlName, only);
    }
  }

  const ecucControllerIdByObjectId = new Map<string, number>();
  const ecucControllerIdCounts = new Map<number, number>();
  const conflictedControllerObjects = new Set<string>();
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'CanController') continue;
    const explicitIds: number[] = [];
    let invalidExplicit = false;
    for (const field of lookup.byObjectIdList.get(obj.objectId) ?? []) {
      if (shortDefName(field.definitionId) !== 'CanControllerId') continue;
      const raw = explicitFieldLexeme(field, changes);
      if (raw === null) continue;
      const parsed = parseNonNegativeInt(raw);
      if (parsed === null) {
        invalidExplicit = true;
      } else {
        explicitIds.push(parsed);
        ecucControllerIdCounts.set(parsed, (ecucControllerIdCounts.get(parsed) ?? 0) + 1);
      }
    }
    if (invalidExplicit || explicitIds.length !== 1) {
      if (explicitIds.length > 0) conflictedControllerObjects.add(obj.objectId);
      continue;
    }
    ecucControllerIdByObjectId.set(obj.objectId, explicitIds[0]!);
  }
  const uniqueEcucControllerIdByObjectId = new Map<string, number>();
  for (const [objectId, id] of ecucControllerIdByObjectId.entries()) {
    if (conflictedControllerObjects.has(objectId)) continue;
    if (ecucControllerIdCounts.get(id) === 1) {
      uniqueEcucControllerIdByObjectId.set(objectId, id);
    }
  }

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
      controllerId: normalizeControllerId(ch.controllerId),
      controllerObjectId: ctrlObj?.objectId ?? null,
      clusterPath: findClusterPath(ch.physicalChannel, ch.network, displayName),
      physicalChannelPath: ch.physicalChannel || null,
      identityUnresolved: false,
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

  let unresolvedCount = 0;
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
      const inferred = inferredByController.get(obj.shortName) ?? null;
      const isGenericName = GENERIC_CONTROLLER_NAME_RE.test(obj.shortName);
      const hasConflictingCandidates =
        conflictedControllers.has(obj.shortName) ||
        (candidatesByController.get(obj.shortName)?.size ?? 0) > 1;
      const isMultiCluster = canClusters.length > 1 || canPhysicalChannels.length > 1;
      const collidesWithClusterName = canClusters.some(
        (cluster) => cluster.shortName.toLowerCase() === obj.shortName.toLowerCase(),
      );
      const unresolved =
        !inferred &&
        (hasConflictingCandidates || isMultiCluster || (isGenericName && canClusters.length > 0));
      let displayName: string;
      let clusterPath: string | null;
      let physicalChannelPath: string | null;
      if (inferred) {
        displayName = inferred.displayName;
        clusterPath = inferred.clusterPath;
        physicalChannelPath = inferred.physicalChannelPath;
      } else if (unresolved) {
        if (isGenericName || collidesWithClusterName) {
          unresolvedCount += 1;
          displayName = unresolvedCount === 1 ? 'CAN —' : `CAN — #${unresolvedCount}`;
        } else {
          displayName = obj.shortName;
        }
        clusterPath = null;
        physicalChannelPath = null;
      } else {
        displayName = obj.shortName;
        clusterPath = isMultiCluster ? null : findClusterPath(null, null, obj.shortName);
        physicalChannelPath = null;
      }
      channelMap.set(obj.shortName, {
        id: obj.shortName,
        name: displayName,
        fdEnabled,
        nominalBitrate,
        dataBitrate,
        maxDlc: fdEnabled ? 64 : 8,
        frameCount: 0,
        signalCount: 0,
        hasConflict: false,
        controllerId:
          runtimeChannels.length === 0
            ? (uniqueEcucControllerIdByObjectId.get(obj.objectId) ?? null)
            : null,
        controllerObjectId: obj.objectId,
        clusterPath,
        physicalChannelPath,
        identityUnresolved: unresolved,
      });
      if (physicalChannelPath) {
        channelIdByPhysicalPath.set(physicalChannelPath, obj.shortName);
        channelNameByPhysicalPath.set(physicalChannelPath, displayName);
        const tail = physicalChannelPath.split('/').at(-1);
        if (tail) {
          let list = tailOccurrences.get(tail);
          if (!list) tailOccurrences.set(tail, (list = []));
          list.push(obj.shortName);
        }
      }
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

  return { channelMap, channelNameByPhysicalPath, resolvePhysicalChannelId };
}
