import type {
  ComGwDestinationProjection,
  ComGwMappingProjection,
  GatewayChannelSummary,
  GatewayCycleFinding,
  GatewayDirection,
  GatewayIdFormat,
  GatewayIssueSeverity,
  GatewayPduEndpoint,
  GatewayPduOwnerKind,
  GatewayProjection,
  GatewaySignalEndpoint,
  IntegrationInspection,
  OtherPduRouteProjection,
  PduRGatewayRouteProjection,
  ProjectProjection,
} from '../../../ipc/types';
import { formatHexIdentifier } from '../bitLayout';
import type { CommFrameView } from './communication';
import type { CommChannelInfo } from './canChannels';
import {
  indexProjection,
  effectiveFieldLexeme,
  getField,
  getFieldOnDescendant,
  shortDefName,
} from './shared';
import { physicalChannelDisplayName } from './canChannels';

export type GatewaySubMode = 'pdur' | 'com' | 'other';

export type GatewayCandidateStatus = 'connectable' | 'connected' | 'blocked' | 'pending';

export type GatewayClientIssue = {
  code: string;
  severity: GatewayIssueSeverity;
  messageKey: string;
  params?: Record<string, string | number>;
  relatedPath?: string | null;
  field?: string | null;
};

export type GatewayCandidateEvaluation = {
  status: GatewayCandidateStatus;
  issues: GatewayClientIssue[];
  existingRoutePath: string | null;
  ownerPath: string | null;
  suggestComMode: boolean;
};

export type GatewayViewModel = {
  projected: boolean;
  revision: string;
  channels: GatewayChannelSummary[];
  pdurEndpoints: GatewayPduEndpoint[];
  comSignals: GatewaySignalEndpoint[];
  pdurRoutes: PduRGatewayRouteProjection[];
  comMappings: ComGwMappingProjection[];
  otherRoutes: OtherPduRouteProjection[];
  cycles: GatewayCycleFinding[];
  canAuthorPduR: boolean;
  pdurAuthorBlockedReason: string | null;
  canAuthorComGw: boolean;
  comGwAuthorBlockedReason: string | null;
  comGwGenerationSupported: boolean;
  pdurCount: number;
  comMappingCount: number;
  comBranchCount: number;
  otherCount: number;
};

const EXTENDED_FLAG = 0x8000_0000;
const FD_FLAG = 0x4000_0000;
const RAW_CAN_ID_MASK = 0x1fff_ffff;

export function decodeEncodedGatewayCanId(
  encoded: number,
  fdTrigger?: boolean,
): {
  canId: number;
  idFormat: GatewayIdFormat;
  isFd: boolean;
} {
  const unsigned = encoded >>> 0;
  const extended = (unsigned & EXTENDED_FLAG) !== 0;
  const isFd = (unsigned & FD_FLAG) !== 0 || Boolean(fdTrigger);
  return {
    canId: unsigned & RAW_CAN_ID_MASK,
    idFormat: extended ? 'extended' : 'standard',
    isFd,
  };
}

export function formatGatewayCanId(
  canId: number | null | undefined,
  idFormat: GatewayIdFormat,
  radix: 'hex' | 'dec' = 'hex',
): string {
  if (canId === null || canId === undefined) return '—';
  if (radix === 'dec') return String(canId);
  return formatHexIdentifier(canId, idFormat === 'extended' ? 8 : 3);
}

export function formatIdFormatShort(idFormat: GatewayIdFormat): string {
  if (idFormat === 'extended') return 'EXT';
  if (idFormat === 'standard') return 'STD';
  return '—';
}

export function formatBitRange(
  startBit: number | null | undefined,
  bitLength: number | null | undefined,
): string {
  if (
    startBit === null ||
    startBit === undefined ||
    bitLength === null ||
    bitLength === undefined
  ) {
    return '—';
  }
  const endBit = startBit + Math.max(1, bitLength) - 1;
  return `[${startBit}..${endBit}]`;
}

export function formatSignalScalingText(sig: GatewaySignalEndpoint): string {
  const unit = sig.unit ?? 'raw';
  if (sig.scaleFactor !== null && sig.scaleOffset !== null) {
    return `${unit} (×${sig.scaleFactor}, +${sig.scaleOffset})`;
  }
  if (sig.scaleFactor !== null) return `${unit} (×${sig.scaleFactor})`;
  if (sig.scaleOffset !== null) return `${unit} (+${sig.scaleOffset})`;
  return unit;
}

function signalTypeClass(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper === 'BOOLEAN') return 'BOOLEAN';
  if (upper === 'FLOAT32' || upper === 'FLOAT64') return 'FLOAT';
  if (upper === 'UINT8_N' || upper === 'UINT8_DYN') return 'BYTE_ARRAY';
  if (/^SINT\d+$/.test(upper)) return 'SIGNED';
  if (/^UINT\d+$/.test(upper)) return 'UNSIGNED';
  return null;
}

function samePhysicalChannel(
  aPhys: string | null | undefined,
  aChId: string | null | undefined,
  bPhys: string | null | undefined,
  bChId: string | null | undefined,
): boolean {
  if (aPhys && bPhys) return aPhys === bPhys;
  if (aChId && bChId) return aChId === bChId;
  return false;
}

type BusEdge = {
  fromKey: string;
  fromLabel: string;
  toKey: string;
  toLabel: string;
  routePath: string;
  fromBits: [number, number] | null;
  toBits: [number, number] | null;
};

function busKey(
  chName: string | null | undefined,
  chId: string | null | undefined,
  canId: number | null | undefined,
  idFormat: GatewayIdFormat,
): { key: string; label: string } | null {
  const ch = chName || chId;
  if (!ch || canId === null || canId === undefined) return null;
  const width = idFormat === 'extended' ? 8 : 3;
  const hex = `0x${canId.toString(16).toUpperCase().padStart(width, '0')}`;
  return {
    key: `${ch}|${canId}|${idFormat}`,
    label: `${ch} (${hex})`,
  };
}

function bitsOverlap(a: [number, number] | null, b: [number, number] | null): boolean {
  if (!a || !b) return true;
  return a[0] < b[0] + b[1] && b[0] < a[0] + a[1];
}

export function detectProposedCycle(
  model: Pick<GatewayViewModel, 'pdurRoutes' | 'comMappings'>,
  extraEdge: BusEdge,
): { severity: GatewayIssueSeverity; chain: string } | null {
  const edges: BusEdge[] = [];
  for (const r of model.pdurRoutes) {
    const src = r.sourceEndpoint;
    const dst = r.destEndpoint;
    if (!src || !dst) continue;
    const fk = busKey(src.channelName, src.channelId, src.canId, src.idFormat);
    const tk = busKey(dst.channelName, dst.channelId, dst.canId, dst.idFormat);
    if (fk && tk) {
      edges.push({
        fromKey: fk.key,
        fromLabel: fk.label,
        toKey: tk.key,
        toLabel: tk.label,
        routePath: r.path,
        fromBits: null,
        toBits: null,
      });
    }
  }
  for (const m of model.comMappings) {
    const src = m.sourceSignal;
    if (!src) continue;
    const fk = busKey(src.channelName, src.channelId, src.canId, src.idFormat);
    if (!fk) continue;
    for (const d of m.destinations) {
      const dst = d.signal;
      if (!dst) continue;
      const tk = busKey(dst.channelName, dst.channelId, dst.canId, dst.idFormat);
      if (tk) {
        edges.push({
          fromKey: fk.key,
          fromLabel: fk.label,
          toKey: tk.key,
          toLabel: tk.label,
          routePath: m.path,
          fromBits:
            src.startBit !== null && src.bitLength !== null ? [src.startBit, src.bitLength] : null,
          toBits:
            dst.startBit !== null && dst.bitLength !== null ? [dst.startBit, dst.bitLength] : null,
        });
      }
    }
  }
  const extraIdx = edges.length;
  edges.push(extraEdge);

  const adj = new Map<string, number[]>();
  edges.forEach((edge, idx) => {
    const list = adj.get(edge.fromKey);
    if (list) list.push(idx);
    else adj.set(edge.fromKey, [idx]);
  });

  const startKey = extraEdge.fromKey;
  const stack: Array<{ idx: number; path: number[] }> = [{ idx: extraIdx, path: [extraIdx] }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const currEdge = edges[current.idx];
    if (currEdge.toKey === startKey) {
      const labels = current.path.map((i) => edges[i].fromLabel);
      labels.push(extraEdge.fromLabel);
      const allOverlap = current.path.every((ei, k) => {
        const nextEi = current.path[(k + 1) % current.path.length];
        return bitsOverlap(edges[ei].toBits, edges[nextEi].fromBits);
      });
      return {
        severity: allOverlap ? 'error' : 'warning',
        chain: labels.join(' → '),
      };
    }
    if (current.path.length >= 6) continue;
    for (const nextIdx of adj.get(currEdge.toKey) ?? []) {
      if (current.path.includes(nextIdx)) continue;
      stack.push({ idx: nextIdx, path: [...current.path, nextIdx] });
    }
  }
  return null;
}

export function evaluatePduRCandidate(
  model: GatewayViewModel,
  src: GatewayPduEndpoint,
  dst: GatewayPduEndpoint,
): GatewayCandidateEvaluation {
  const issues: GatewayClientIssue[] = [];
  let existingRoutePath: string | null = null;
  let ownerPath: string | null = null;
  let suggestComMode = false;

  const duplicate = model.pdurRoutes.find(
    (r) =>
      r.sourceEndpoint?.canIfPduPath === src.canIfPduPath &&
      r.destEndpoint?.canIfPduPath === dst.canIfPduPath,
  );
  if (duplicate) {
    existingRoutePath = duplicate.path;
    issues.push({
      code: 'DUPLICATE_MAPPING',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.duplicate',
      params: { existing: duplicate.shortName },
      relatedPath: duplicate.path,
    });
  }

  if (src.direction !== 'rx' || dst.direction !== 'tx') {
    issues.push({
      code: 'DIRECTION_INVALID',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.directionInvalid',
    });
  }

  if (
    samePhysicalChannel(
      src.physicalChannelPath,
      src.channelId,
      dst.physicalChannelPath,
      dst.channelId,
    )
  ) {
    issues.push({
      code: 'SAME_PHYSICAL_CHANNEL',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.sameChannel',
      params: { channel: src.channelName || src.channelId || 'CAN' },
    });
  }

  for (const ep of [src, dst]) {
    if (
      ep.ownerKind === 'com' ||
      ep.ownerKind === 'dcm' ||
      ep.ownerKind === 'canTp' ||
      ep.ownerKind === 'canNm' ||
      ep.ownerKind === 'cdd'
    ) {
      ownerPath = ep.ownerPath ?? ep.canIfPduPath;
      if (ep.ownerKind === 'com') suggestComMode = true;
      issues.push({
        code: 'PDU_OWNED_BY_OTHER_MODULE',
        severity: 'error',
        messageKey: 'editor.comm.gw.issue.ownedByModule',
        params: { owner: ep.ownerPath ?? ep.ownerKind.toUpperCase() },
        relatedPath: ep.ownerPath,
      });
    } else if (ep.ownerKind === 'gateway' && !duplicate) {
      ownerPath = ep.ownerPath ?? ep.canIfPduPath;
      issues.push({
        code: 'PDU_ALREADY_GATEWAY_BOUND',
        severity: 'error',
        messageKey: 'editor.comm.gw.issue.alreadyGatewayBound',
        params: { existing: ep.ownerPath ?? ep.canIfPduName },
        relatedPath: ep.ownerPath,
      });
    }
  }

  if (src.length === null || dst.length === null) {
    issues.push({
      code: 'UNPROJECTED_METADATA',
      severity: 'warning',
      messageKey: 'editor.comm.gw.issue.unprojected',
    });
  } else if (src.length !== dst.length) {
    issues.push({
      code: 'PAYLOAD_LENGTH_MISMATCH',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.lengthMismatch',
      params: { source: src.length, dest: dst.length },
    });
  }

  const dstChannel = model.channels.find((c) => c.id === dst.channelId);
  const dstChannelFd = dstChannel ? dstChannel.fdEnabled : dst.isFd;
  const srcNeedsFd = src.isFd || (src.length !== null && src.length > 8);
  const dstSupportsFd = dst.isFd && dstChannelFd;
  if ((srcNeedsFd && !dstSupportsFd) || (dst.isFd && !dstChannelFd)) {
    issues.push({
      code: 'FD_CAPABILITY_MISMATCH',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.fdMismatch',
      params: {
        source: `${src.isFd ? 'FD' : 'Classic'} (${src.length ?? '?'} B)`,
        dest: `${dst.isFd && dstChannelFd ? 'FD' : 'Classic'} (${dst.length ?? '?'} B)`,
      },
    });
  }

  if (src.rxLengthCheck === false) {
    issues.push({
      code: 'RX_LENGTH_CHECK_REQUIRED',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.rxLengthCheck',
      relatedPath: src.canIfPduPath,
    });
  }

  const fk = busKey(src.channelName, src.channelId, src.canId, src.idFormat);
  const tk = busKey(dst.channelName, dst.channelId, dst.canId, dst.idFormat);
  if (fk && tk && !duplicate) {
    const cycle = detectProposedCycle(model, {
      fromKey: fk.key,
      fromLabel: fk.label,
      toKey: tk.key,
      toLabel: tk.label,
      routePath: '__proposed__',
      fromBits: null,
      toBits: null,
    });
    if (cycle) {
      issues.push({
        code: 'FORWARDING_LOOP',
        severity: cycle.severity,
        messageKey: 'editor.comm.gw.issue.forwardingLoop',
        params: { chain: cycle.chain },
      });
    }
  }

  if (existingRoutePath) {
    return {
      status: 'connected',
      issues,
      existingRoutePath,
      ownerPath,
      suggestComMode,
    };
  }
  const hasError = issues.some((i) => i.severity === 'error');
  if (hasError) {
    return {
      status: 'blocked',
      issues,
      existingRoutePath: null,
      ownerPath,
      suggestComMode,
    };
  }
  if (issues.some((i) => i.code === 'UNPROJECTED_METADATA')) {
    return {
      status: 'pending',
      issues,
      existingRoutePath: null,
      ownerPath,
      suggestComMode,
    };
  }
  return {
    status: 'connectable',
    issues,
    existingRoutePath: null,
    ownerPath,
    suggestComMode,
  };
}

export function evaluateComGwCandidate(
  model: GatewayViewModel,
  src: GatewaySignalEndpoint,
  dst: GatewaySignalEndpoint,
): GatewayCandidateEvaluation {
  const issues: GatewayClientIssue[] = [];
  let existingRoutePath: string | null = null;
  let ownerPath: string | null = null;

  const duplicate = model.comMappings.find(
    (m) =>
      m.sourceSignalPath === src.signalPath &&
      m.destinations.some((d) => d.signalPath === dst.signalPath),
  );
  if (duplicate) {
    existingRoutePath = duplicate.path;
    issues.push({
      code: 'DUPLICATE_MAPPING',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.duplicate',
      params: { existing: duplicate.shortName },
      relatedPath: duplicate.path,
    });
  }

  if (src.direction !== 'rx' || dst.direction !== 'tx') {
    issues.push({
      code: 'DIRECTION_INVALID',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.directionInvalid',
    });
  }

  if (
    samePhysicalChannel(
      src.physicalChannelPath,
      src.channelId,
      dst.physicalChannelPath,
      dst.channelId,
    )
  ) {
    issues.push({
      code: 'SAME_PHYSICAL_CHANNEL',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.sameChannel',
      params: { channel: src.channelName || src.channelId || 'CAN' },
    });
  }

  const srcClass = signalTypeClass(src.signalType);
  const dstClass = signalTypeClass(dst.signalType);
  if (srcClass && dstClass && srcClass !== dstClass) {
    issues.push({
      code: 'SIGNAL_TYPE_MISMATCH',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.signalTypeMismatch',
      params: {
        source: src.signalType ?? '?',
        dest: dst.signalType ?? '?',
      },
    });
  }

  if (src.bitLength === null || dst.bitLength === null) {
    issues.push({
      code: 'UNPROJECTED_METADATA',
      severity: 'warning',
      messageKey: 'editor.comm.gw.issue.unprojected',
    });
  } else if (src.bitLength !== dst.bitLength) {
    issues.push({
      code: 'SIGNAL_LENGTH_MISMATCH',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.signalLengthMismatch',
      params: { source: src.bitLength, dest: dst.bitLength },
    });
  }

  const unitDiff =
    (src.unit ?? '').toLowerCase() !== (dst.unit ?? '').toLowerCase() &&
    (src.unit !== null || dst.unit !== null);
  const factorDiff = Math.abs((src.scaleFactor ?? 1) - (dst.scaleFactor ?? 1)) > 1e-9;
  const offsetDiff = Math.abs((src.scaleOffset ?? 0) - (dst.scaleOffset ?? 0)) > 1e-9;
  if (unitDiff || factorDiff || offsetDiff) {
    issues.push({
      code: 'SIGNAL_UNIT_SCALING_MISMATCH',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.unitScalingMismatch',
      params: {
        source: formatSignalScalingText(src),
        dest: formatSignalScalingText(dst),
      },
    });
  }

  if (!duplicate && dst.existingWriters.length > 0) {
    const firstWriter = dst.existingWriters[0];
    ownerPath = firstWriter.path;
    issues.push({
      code: 'DESTINATION_ALREADY_WRITTEN',
      severity: 'error',
      messageKey: 'editor.comm.gw.issue.destAlreadyWritten',
      params: { writer: `${firstWriter.label} (${firstWriter.path})` },
      relatedPath: firstWriter.path,
    });
  }

  if (dst.globalPduPath) {
    const overlapping = model.pdurRoutes.find(
      (r) => r.destEndpoint?.globalPduPath === dst.globalPduPath,
    );
    if (overlapping) {
      ownerPath = overlapping.path;
      issues.push({
        code: 'PASSTHROUGH_PAYLOAD_OVERLAP',
        severity: 'error',
        messageKey: 'editor.comm.gw.issue.passthroughOverlap',
        params: {
          route: overlapping.shortName,
          bytes: overlapping.destEndpoint?.length ?? 0,
        },
        relatedPath: overlapping.path,
      });
    }
  }

  const fk = busKey(src.channelName, src.channelId, src.canId, src.idFormat);
  const tk = busKey(dst.channelName, dst.channelId, dst.canId, dst.idFormat);
  if (fk && tk && !duplicate) {
    const cycle = detectProposedCycle(model, {
      fromKey: fk.key,
      fromLabel: fk.label,
      toKey: tk.key,
      toLabel: tk.label,
      routePath: '__proposed__',
      fromBits:
        src.startBit !== null && src.bitLength !== null ? [src.startBit, src.bitLength] : null,
      toBits:
        dst.startBit !== null && dst.bitLength !== null ? [dst.startBit, dst.bitLength] : null,
    });
    if (cycle) {
      issues.push({
        code: 'FORWARDING_LOOP',
        severity: cycle.severity,
        messageKey: 'editor.comm.gw.issue.forwardingLoop',
        params: { chain: cycle.chain },
      });
    }
  }

  if (existingRoutePath) {
    return {
      status: 'connected',
      issues,
      existingRoutePath,
      ownerPath,
      suggestComMode: false,
    };
  }
  const hasError = issues.some((i) => i.severity === 'error');
  if (hasError) {
    return {
      status: 'blocked',
      issues,
      existingRoutePath: null,
      ownerPath,
      suggestComMode: false,
    };
  }
  if (issues.some((i) => i.code === 'UNPROJECTED_METADATA')) {
    return {
      status: 'pending',
      issues,
      existingRoutePath: null,
      ownerPath,
      suggestComMode: false,
    };
  }
  return {
    status: 'connectable',
    issues,
    existingRoutePath: null,
    ownerPath,
    suggestComMode: false,
  };
}

/**
 * Builds the authoritative GatewayViewModel from backend GatewayProjection when available,
 * or derives a faithful read-only view from ProjectProjection + IntegrationInspection in
 * non-native/unit-test environments without ever guessing same-name signal mappings.
 */
export function buildGatewayViewModel(
  backend: GatewayProjection | null | undefined,
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  channels: readonly CommChannelInfo[],
  frames: readonly CommFrameView[],
): GatewayViewModel {
  if (backend) {
    const comBranchCount = backend.comMappings.reduce(
      (sum, m) => sum + Math.max(1, m.destinations.length),
      0,
    );
    return {
      projected: true,
      revision: backend.revision,
      channels: backend.channels,
      pdurEndpoints: backend.pdurEndpoints,
      comSignals: backend.comSignals,
      pdurRoutes: backend.pdurRoutes,
      comMappings: backend.comMappings,
      otherRoutes: backend.otherRoutes,
      cycles: backend.cycles,
      canAuthorPduR: backend.canAuthorPdur,
      pdurAuthorBlockedReason:
        typeof backend.pdurAuthorBlockedReason === 'string'
          ? backend.pdurAuthorBlockedReason
          : null,
      canAuthorComGw: backend.canAuthorComGw,
      comGwAuthorBlockedReason:
        typeof backend.comGwAuthorBlockedReason === 'string'
          ? backend.comGwAuthorBlockedReason
          : null,
      comGwGenerationSupported: backend.comGwGenerationSupported,
      pdurCount: backend.pdurRoutes.length,
      comMappingCount: backend.comMappings.length,
      comBranchCount,
      otherCount: backend.otherRoutes.length,
    };
  }

  // Fallback derivation when backend gateway_projection has not yet been fetched (e.g. pure Vitest)
  const lookup = indexProjection(projection);
  const plan = inspection?.description ?? null;
  const chSummaries: GatewayChannelSummary[] = channels.map((ch) => ({
    id: ch.id,
    name: ch.name,
    physicalChannelPath: ch.physicalChannelPath,
    clusterPath: ch.clusterPath,
    controllerPath: null,
    controllerObjectId: ch.controllerObjectId,
    fdEnabled: ch.fdEnabled,
    nominalBitrate: ch.nominalBitrate,
    dataBitrate: ch.dataBitrate,
    maxDlc: ch.maxDlc,
  }));

  const chByPhysical = new Map<string, GatewayChannelSummary>();
  for (const ch of chSummaries) {
    if (ch.physicalChannelPath) chByPhysical.set(ch.physicalChannelPath, ch);
  }

  const pdurRoutes: PduRGatewayRouteProjection[] = [];
  const otherRoutes: OtherPduRouteProjection[] = [];
  const gwByCanIf = new Map<string, string>();

  if (plan?.routes?.length) {
    for (const route of plan.routes) {
      const routeObj = lookup.objectByPath.get(route.path);
      if (route.gateway) {
        const rx = route.gateway.receive;
        const tx = route.gateway.transmit;
        const rxDec = decodeEncodedGatewayCanId(rx.canId, rx.fdTrigger);
        const txDec = decodeEncodedGatewayCanId(tx.canId, tx.fdTrigger);
        const rxCh = chByPhysical.get(rx.channel);
        const txCh = chByPhysical.get(tx.channel);
        const rxObj = lookup.objectByPath.get(rx.canIfPdu);
        const txObj = lookup.objectByPath.get(tx.canIfPdu);
        gwByCanIf.set(rx.canIfPdu, route.path);
        gwByCanIf.set(tx.canIfPdu, route.path);

        const srcEp: GatewayPduEndpoint = {
          canIfPduPath: rx.canIfPdu,
          canIfPduName: rx.canIfPdu.split('/').at(-1) ?? rx.canIfPdu,
          canIfPduObjectId: rxObj?.objectId ?? null,
          globalPduPath: route.pdu,
          globalPduName: route.pdu.split('/').at(-1) ?? route.pdu,
          channelId: rxCh?.id ?? physicalChannelDisplayName(rx.channel, null, rx.channel),
          channelName: rxCh?.name ?? physicalChannelDisplayName(rx.channel, null, rx.channel),
          physicalChannelPath: rx.channel,
          direction: 'rx',
          canId: rxDec.canId,
          idFormat: rxDec.idFormat,
          isFd: rxDec.isFd,
          acceptsFd: rx.acceptsFd,
          length: rx.length,
          rxLengthCheck: true,
          ownerKind: 'gateway',
          ownerPath: route.path,
          comIpduPath: null,
          txMode: null,
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: null,
          frameName: null,
        };
        const dstEp: GatewayPduEndpoint = {
          canIfPduPath: tx.canIfPdu,
          canIfPduName: tx.canIfPdu.split('/').at(-1) ?? tx.canIfPdu,
          canIfPduObjectId: txObj?.objectId ?? null,
          globalPduPath: null,
          globalPduName: null,
          channelId: txCh?.id ?? physicalChannelDisplayName(tx.channel, null, tx.channel),
          channelName: txCh?.name ?? physicalChannelDisplayName(tx.channel, null, tx.channel),
          physicalChannelPath: tx.channel,
          direction: 'tx',
          canId: txDec.canId,
          idFormat: txDec.idFormat,
          isFd: txDec.isFd,
          acceptsFd: tx.acceptsFd,
          length: tx.length,
          rxLengthCheck: null,
          ownerKind: 'gateway',
          ownerPath: route.path,
          comIpduPath: null,
          txMode: null,
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: null,
          frameName: null,
        };
        pdurRoutes.push({
          path: route.path,
          shortName: route.path.split('/').at(-1) ?? route.path,
          objectId: routeObj?.objectId ?? null,
          sourcePduPath: route.source,
          destPduPath: route.destination,
          sourceHandle: route.sourceHandle,
          destHandle: route.destinationHandle,
          dataProvision: 'PDUR_DIRECT',
          strategy: 'receive_trigger',
          sourceEndpoint: srcEp,
          destEndpoint: dstEp,
          generationSupported: true,
          issues: [],
        });
      } else {
        otherRoutes.push({
          path: route.path,
          shortName: route.path.split('/').at(-1) ?? route.path,
          objectId: routeObj?.objectId ?? null,
          pduName: route.pdu.split('/').at(-1) ?? route.pdu,
          globalPduPath: route.pdu,
          sourceModule: route.source.split('/').at(-1) ?? route.source,
          destinationModule: route.destination.split('/').at(-1) ?? route.destination,
          channelId: null,
          channelName: null,
          canId: null,
          idFormat: 'unknown',
          direction: route.receive ? 'rx' : 'tx',
          canIfPduPath: null,
          canIfPduObjectId: null,
        });
      }
    }
  } else if (projection) {
    for (const obj of projection.objects) {
      if (shortDefName(obj.definitionId) !== 'PduRRoutingPath') continue;
      otherRoutes.push({
        path: obj.path,
        shortName: obj.shortName,
        objectId: obj.objectId,
        pduName: obj.shortName,
        globalPduPath: null,
        sourceModule: 'PduR',
        destinationModule: 'PduR',
        channelId: null,
        channelName: null,
        canId: null,
        idFormat: 'unknown',
        direction: null,
        canIfPduPath: null,
        canIfPduObjectId: null,
      });
    }
  }

  // Derive endpoints and Com signals from frames for read-only fallback
  const pdurEndpoints: GatewayPduEndpoint[] = [];
  const comSignals: GatewaySignalEndpoint[] = [];
  const signalByPath = new Map<string, GatewaySignalEndpoint>();
  for (const frame of frames) {
    const ch = chSummaries.find((c) => c.id === frame.channelId);
    const dir: GatewayDirection = frame.direction === 'RX' ? 'rx' : 'tx';
    const canIdNum = Number.parseInt(frame.canIdRaw, 10);
    const canId = Number.isFinite(canIdNum) ? canIdNum : null;
    const idFormat: GatewayIdFormat = frame.idType === '29-bit' ? 'extended' : 'standard';
    const obj = frame.objectId ? lookup.objectById.get(frame.objectId) : null;
    const canIfPath = obj?.path ?? frame.id;
    const comObj = frame.comPduObjectId ? lookup.objectById.get(frame.comPduObjectId) : null;
    const ownerKind: GatewayPduOwnerKind = comObj
      ? 'com'
      : gwByCanIf.has(canIfPath)
        ? 'gateway'
        : 'dedicated';

    const txModeLex = comObj
      ? effectiveFieldLexeme(getFieldOnDescendant(lookup, comObj.objectId, 'ComTxModeMode'), [])
      : '';
    const txPeriodLex = comObj
      ? effectiveFieldLexeme(
          getFieldOnDescendant(lookup, comObj.objectId, 'ComTxModeTimePeriod'),
          [],
        )
      : '';
    const txPeriodSec = Number.parseFloat(txPeriodLex);
    const txPeriodMs =
      (txModeLex === 'PERIODIC' || txModeLex === 'MIXED') &&
      Number.isFinite(txPeriodSec) &&
      txPeriodSec > 0
        ? Math.round(txPeriodSec * 1000)
        : null;
    const rxProc = comObj
      ? effectiveFieldLexeme(getField(lookup, comObj.objectId, 'ComIPduSignalProcessing'), [])
      : '';

    pdurEndpoints.push({
      canIfPduPath: canIfPath,
      canIfPduName: obj?.shortName ?? frame.name,
      canIfPduObjectId: frame.objectId,
      globalPduPath: null,
      globalPduName: null,
      channelId: frame.channelId,
      channelName: ch?.name ?? frame.channelId,
      physicalChannelPath: ch?.physicalChannelPath ?? null,
      direction: dir,
      canId,
      idFormat,
      isFd: frame.isFd,
      acceptsFd: frame.acceptsFd,
      length: frame.dlc,
      rxLengthCheck: dir === 'rx' ? true : null,
      ownerKind,
      ownerPath: comObj?.path ?? gwByCanIf.get(canIfPath) ?? null,
      comIpduPath: comObj?.path ?? null,
      txMode: txModeLex || null,
      txPeriodMs,
      rxTimeoutMs: null,
      framePath: null,
      frameName: frame.name,
    });

    for (const sig of frame.signals) {
      const sigPath = sig.comSignalPath ?? sig.id;
      const sigEp: GatewaySignalEndpoint = {
        signalPath: sigPath,
        signalName: sig.name,
        signalObjectId: sig.objectId,
        isGroupSignal: Boolean(sig.signalGroupId),
        signalGroupPath: sig.signalGroupPath,
        signalGroupName: sig.signalGroupName,
        comIpduPath: comObj?.path ?? null,
        comIpduName: comObj?.shortName ?? frame.name,
        comIpduObjectId: frame.comPduObjectId,
        globalPduPath: null,
        canIfPduPath: canIfPath,
        canIfPduName: obj?.shortName ?? frame.name,
        canIfPduObjectId: frame.objectId,
        channelId: frame.channelId,
        channelName: ch?.name ?? frame.channelId,
        physicalChannelPath: ch?.physicalChannelPath ?? null,
        direction: dir,
        canId,
        idFormat,
        isFd: frame.isFd,
        dlc: frame.dlc,
        startBit: sig.startBit,
        bitLength: sig.bitLength,
        byteLength: sig.byteLength,
        endianness: sig.endian,
        signalType: sig.signalTypeLexeme,
        unit: sig.scalingMeta?.unit ?? (sig.unit !== 'raw' ? sig.unit : null),
        scaleFactor:
          sig.scalingMeta?.factor !== undefined &&
          sig.scalingMeta?.factor !== null &&
          Number.isFinite(Number(sig.scalingMeta.factor))
            ? Number(sig.scalingMeta.factor)
            : null,
        scaleOffset:
          sig.scalingMeta?.offset !== undefined &&
          sig.scalingMeta?.offset !== null &&
          Number.isFinite(Number(sig.scalingMeta.offset))
            ? Number(sig.scalingMeta.offset)
            : null,
        rxProcessing: dir === 'rx' ? rxProc || null : null,
        rxTimeoutMs: sig.timeoutMs,
        txMode: dir === 'tx' ? txModeLex || null : null,
        txPeriodMs: dir === 'tx' ? txPeriodMs : null,
        transferProperty: null,
        existingWriters: [],
      };
      signalByPath.set(sigPath, sigEp);
      comSignals.push(sigEp);
    }
  }

  // Extract any real ComGwMapping containers present in ProjectProjection (never guessed!)
  const comMappings: ComGwMappingProjection[] = [];
  if (projection) {
    for (const obj of projection.objects) {
      if (shortDefName(obj.definitionId) !== 'ComGwMapping') continue;
      const children = lookup.childrenByParent.get(obj.objectId) ?? [];
      const srcContainer = children.find((c) => shortDefName(c.definitionId) === 'ComGwSource');
      const srcSignalContainer = srcContainer
        ? (lookup.childrenByParent.get(srcContainer.objectId) ?? []).find(
            (c) => shortDefName(c.definitionId) === 'ComGwSignal',
          )
        : undefined;
      const srcRefId = srcSignalContainer
        ? lookup.referencesByObject.get(srcSignalContainer.objectId)?.get('ComGwSignalRef')?.[0]
        : undefined;
      const srcObj = srcRefId ? lookup.objectById.get(srcRefId) : undefined;
      const srcSig = srcObj ? (signalByPath.get(srcObj.path) ?? null) : null;

      const destContainers = children.filter(
        (c) => shortDefName(c.definitionId) === 'ComGwDestination',
      );
      const destinations: ComGwDestinationProjection[] = destContainers.map((dc) => {
        const dstSigContainer = (lookup.childrenByParent.get(dc.objectId) ?? []).find(
          (c) => shortDefName(c.definitionId) === 'ComGwSignal',
        );
        const dstRefId = dstSigContainer
          ? lookup.referencesByObject.get(dstSigContainer.objectId)?.get('ComGwSignalRef')?.[0]
          : undefined;
        const dstObj = dstRefId ? lookup.objectById.get(dstRefId) : undefined;
        const dstSig = dstObj ? (signalByPath.get(dstObj.path) ?? null) : null;
        return {
          containerPath: dc.path,
          containerName: dc.shortName,
          objectId: dc.objectId,
          signalPath: dstObj?.path ?? null,
          signal: dstSig,
          issues: [],
        };
      });

      comMappings.push({
        path: obj.path,
        shortName: obj.shortName,
        objectId: obj.objectId,
        sourceSignalPath: srcObj?.path ?? null,
        sourceSignal: srcSig,
        destinations,
        generationSupported: false,
        issues: [],
      });
    }
  }

  const comBranchCount = comMappings.reduce(
    (sum, m) => sum + Math.max(1, m.destinations.length),
    0,
  );

  return {
    projected: Boolean(projection || inspection),
    revision: projection?.inputFingerprint ?? '',
    channels: chSummaries,
    pdurEndpoints,
    comSignals,
    pdurRoutes,
    comMappings,
    otherRoutes,
    cycles: [],
    canAuthorPduR: chSummaries.length >= 2,
    pdurAuthorBlockedReason: null,
    canAuthorComGw: chSummaries.length >= 2,
    comGwAuthorBlockedReason: null,
    comGwGenerationSupported: false,
    pdurCount: pdurRoutes.length,
    comMappingCount: comMappings.length,
    comBranchCount,
    otherCount: otherRoutes.length,
  };
}
