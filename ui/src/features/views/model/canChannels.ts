import type { ConfigurationChange, ProjectProjection } from '../../../ipc/types';
import type { FieldLookup, PlanDescription } from './shared';
import { effectiveFieldLexeme, getFieldOnDescendant, shortDefName } from './shared';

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
  clusterPath: string | null;
  physicalChannelPath: string | null;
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
      clusterPath: findClusterPath(ch.physicalChannel, ch.network, displayName),
      physicalChannelPath: ch.physicalChannel || null,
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
        clusterPath: findClusterPath(null, null, obj.shortName),
        physicalChannelPath: null,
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

  return { channelMap, channelNameByPhysicalPath, resolvePhysicalChannelId };
}
