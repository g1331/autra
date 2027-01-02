import { resolveTreeProjectKey } from '../../../app/layoutPersistence';
import type { TestbenchCanSignalHandoff } from '../../../app/shellState';
import type {
  DecodedSignalValue,
  ProjectProjection,
  TestbenchFrame,
  TestbenchSignal,
  TestbenchSignalKind,
  TestbenchTraceEntry,
} from '../../../ipc/types';
import { formatPhysicalValue, resolveSignalScaling } from '../testbenchSignals';
import type { CommChannelInfo } from './canChannels';
import type { CommFrameView, CommSignalView, CommunicationModel } from './communication';
import type { SignalScalingMeta, SignalValueDescription } from './signalScaling';

export type TestbenchProjectIdentity = {
  projectKey: string;
  projectPath: string | null;
  projectRoot: string | null;
  workspaceEpoch: string | null;
  workspaceName: string | null;
};

export type TestbenchProjectIdentitySource = {
  capabilities?: {
    projectPaths?: { projectRoot?: string | null } | null;
  } | null;
  memberProjectPath?: string | null;
  projection?: Pick<ProjectProjection, 'projectPath' | 'workspaceEpoch'> | null;
  workspace?: {
    name?: string | null;
    files?: readonly (string | { path?: string })[] | null;
  } | null;
};

function normalizeIdentityPath(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '').replace(/\\/g, '/');
  return stripped.length > 1 ? stripped.replace(/\/+$/, '') : stripped;
}

export function resolveTestbenchProjectIdentity(
  source: TestbenchProjectIdentitySource,
): TestbenchProjectIdentity {
  const projectPath =
    normalizeIdentityPath(source.projection?.projectPath) ??
    normalizeIdentityPath(source.memberProjectPath);
  const projectRoot = normalizeIdentityPath(source.capabilities?.projectPaths?.projectRoot);
  const workspaceEpoch = source.projection?.workspaceEpoch?.trim() || null;
  const workspaceName = source.workspace?.name?.trim() || null;
  const projectKey = resolveTreeProjectKey({
    projectRoot,
    memberProjectPath: source.memberProjectPath,
    projectionProjectPath: source.projection?.projectPath,
    workspaceFiles: source.workspace?.files,
    workspaceName,
  });
  return {
    projectKey,
    projectPath,
    projectRoot,
    workspaceEpoch,
    workspaceName,
  };
}

export function isSameTestbenchProject(
  expected: Pick<
    TestbenchProjectIdentity,
    'projectKey' | 'projectPath' | 'projectRoot' | 'workspaceEpoch'
  >,
  current: Pick<
    TestbenchProjectIdentity,
    'projectKey' | 'projectPath' | 'projectRoot' | 'workspaceEpoch'
  >,
): boolean {
  const expPath = normalizeIdentityPath(expected.projectPath);
  const curPath = normalizeIdentityPath(current.projectPath);
  const expRoot = normalizeIdentityPath(expected.projectRoot);
  const curRoot = normalizeIdentityPath(current.projectRoot);
  const expEpoch = expected.workspaceEpoch?.trim() || null;
  const curEpoch = current.workspaceEpoch?.trim() || null;

  if (expEpoch && curEpoch && expEpoch !== curEpoch) return false;
  if (expPath && curPath && expPath !== curPath) return false;
  if (expPath && !curPath) return false;
  if (expRoot && curRoot && expRoot !== curRoot) return false;
  if (expRoot && !curRoot) return false;

  // Allow first-time save within the exact same workspace epoch where path transitions null -> path.
  if (!expPath && curPath && expEpoch && curEpoch && expEpoch === curEpoch) {
    return true;
  }

  return expected.projectKey === current.projectKey;
}

export function parseCommCanId(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isHex = trimmed.startsWith('0x') || trimmed.startsWith('0X');
  const parsed = isHex ? Number.parseInt(trimmed.slice(2), 16) : Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function normalizeControllerId(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function buildCanSignalHandoff(input: {
  source: TestbenchProjectIdentitySource;
  projection: Pick<ProjectProjection, 'objects'> | null | undefined;
  frame: CommFrameView;
  signal: CommSignalView;
  channel?:
    | (Pick<CommChannelInfo, 'id' | 'name' | 'physicalChannelPath'> & {
        controllerId?: number | null;
      })
    | null;
}): TestbenchCanSignalHandoff {
  const { source, projection, frame, signal, channel } = input;
  const identity = resolveTestbenchProjectIdentity(source);
  const frameObj = frame.objectId
    ? projection?.objects.find((obj) => obj.objectId === frame.objectId)
    : null;
  const signalObj = signal.objectId
    ? projection?.objects.find((obj) => obj.objectId === signal.objectId)
    : null;

  const canIfPdu = frameObj?.path ?? frame.objectId ?? frame.id;
  const comSignalPath = signal.comSignalPath ?? signalObj?.path ?? null;

  return {
    projectKey: identity.projectKey,
    projectPath: identity.projectPath,
    projectRoot: identity.projectRoot,
    workspaceEpoch: identity.workspaceEpoch,
    workspaceName: identity.workspaceName,
    channelId: channel?.id ?? frame.channelId,
    channelName: channel?.name ?? frame.channelId,
    controllerId: normalizeControllerId(channel?.controllerId),
    physicalChannelPath: channel?.physicalChannelPath ?? null,
    canIfPdu,
    frameObjectId: frame.objectId ?? frame.id,
    comSignalPath,
    signalObjectId: signal.objectId ?? signal.id,
    frameName: frame.name,
    signalName: signal.name,
    direction: 'RX',
    canId: parseCommCanId(frame.canIdRaw),
    extended: frame.idType === '29-bit',
    fd: frame.isFd,
    acceptsFd: Boolean(frame.acceptsFd),
    dlc: frame.dlc,
    returnCommFocus: {
      channel: frame.channelId,
      frameId: frame.id,
      signalId: signal.id,
      subTab: 'matrix',
    },
  };
}

export type TestbenchHandoffBlockReason =
  | 'project-mismatch'
  | 'unapplied-changes'
  | 'unsaved-project'
  | 'external-changes'
  | 'app-not-initialized'
  | 'not-built'
  | 'build-stale'
  | 'target-unresolved';

export type TestbenchHandoffUnresolvedDetail =
  'missing-frame' | 'ambiguous-frame' | 'missing-signal' | 'ambiguous-signal';

export type TestbenchHandoffResolution =
  | {
      status: 'blocked';
      reason: TestbenchHandoffBlockReason;
      detail?: TestbenchHandoffUnresolvedDetail;
      candidateCount?: number;
    }
  | {
      status: 'resolved';
      frame: TestbenchFrame;
      signal: TestbenchSignal;
      runtimeState: 'running' | 'ready-stopped';
    };

export type CatalogChannelDescriptor = {
  controllerId: number;
  name: string;
  physicalChannel?: string | null;
};

function catalogFrameMatchesChannel(
  frame: TestbenchFrame,
  handoff: Pick<
    TestbenchCanSignalHandoff,
    'channelId' | 'channelName' | 'controllerId' | 'physicalChannelPath'
  >,
  catalogChannels: readonly CatalogChannelDescriptor[],
): boolean {
  const handoffCtrlId = normalizeControllerId(handoff.controllerId);
  const handoffPhys = handoff.physicalChannelPath?.trim() || null;
  if (!handoff.channelId && !handoff.channelName && !handoffPhys && handoffCtrlId === null) {
    return true;
  }
  const catCh = catalogChannels.find((ch) => ch.controllerId === frame.channelId) ?? null;
  const frameCtrlId = normalizeControllerId(frame.channelId ?? catCh?.controllerId);
  const catPhys = catCh?.physicalChannel?.trim() || null;
  const physConflict = Boolean(handoffPhys && catPhys && handoffPhys !== catPhys);
  if (physConflict) return false;

  if (handoffCtrlId !== null && frameCtrlId !== null) {
    return handoffCtrlId === frameCtrlId;
  }

  if (
    frame.channelName === handoff.channelName ||
    frame.channelName === handoff.channelId ||
    String(frame.channelId) === handoff.channelId
  ) {
    return true;
  }
  if (!catCh) return false;
  if (catCh.name === handoff.channelName || catCh.name === handoff.channelId) return true;
  if (handoffPhys && catPhys && catPhys === handoffPhys) {
    return true;
  }
  return false;
}

function catalogFrameMatchesBusProps(
  frame: TestbenchFrame,
  handoff: Pick<TestbenchCanSignalHandoff, 'canId' | 'extended' | 'fd' | 'acceptsFd' | 'dlc'>,
): boolean {
  if (frame.direction !== 'rx') return false;
  if (handoff.canId !== null && frame.canId !== handoff.canId) return false;
  if (frame.extended !== handoff.extended) return false;
  const fdMatches =
    frame.fd === handoff.fd ||
    (!handoff.fd && frame.fd && (Boolean(handoff.acceptsFd) || frame.acceptsFd));
  if (!fdMatches) return false;
  const lengthMatches = frame.dlc === handoff.dlc || frame.pduLength === handoff.dlc;
  if (!lengthMatches) return false;
  return true;
}

export type CatalogTargetMatchResult =
  | { ok: true; frame: TestbenchFrame; signal: TestbenchSignal }
  | { ok: false; detail: TestbenchHandoffUnresolvedDetail; candidateCount: number };

/**
 * Strictly resolves an Rx Communication handoff to a unique `(TestbenchFrame, TestbenchSignal)`
 * pair in the built virtual ECU catalog. Never falls back to `rxFrames[0]` or first short-name match.
 */
export function resolveUniqueCatalogRxTarget(
  handoff: TestbenchCanSignalHandoff,
  rxFrames: readonly TestbenchFrame[],
  catalogChannels: readonly CatalogChannelDescriptor[] = [],
): CatalogTargetMatchResult {
  const busEligible = rxFrames.filter(
    (frame) =>
      catalogFrameMatchesBusProps(frame, handoff) &&
      catalogFrameMatchesChannel(frame, handoff, catalogChannels),
  );

  let matchedFrames: TestbenchFrame[];
  if (handoff.canIfPdu || handoff.frameObjectId) {
    const pduCandidates = new Set<string>();
    if (handoff.canIfPdu) pduCandidates.add(handoff.canIfPdu);
    if (handoff.frameObjectId) pduCandidates.add(handoff.frameObjectId);
    matchedFrames = busEligible.filter(
      (frame) => pduCandidates.has(frame.id) || pduCandidates.has(frame.canIfPdu),
    );
  } else if (handoff.comSignalPath) {
    matchedFrames = busEligible.filter((frame) =>
      frame.signals.some(
        (sig) => sig.id === handoff.comSignalPath || sig.comSignalPath === handoff.comSignalPath,
      ),
    );
  } else {
    matchedFrames = [];
  }

  if (matchedFrames.length === 0) {
    return { ok: false, detail: 'missing-frame', candidateCount: 0 };
  }
  if (matchedFrames.length > 1) {
    return { ok: false, detail: 'ambiguous-frame', candidateCount: matchedFrames.length };
  }

  const targetFrame = matchedFrames[0]!;
  let matchedSignals: TestbenchSignal[];
  if (handoff.comSignalPath) {
    matchedSignals = targetFrame.signals.filter(
      (sig) => sig.id === handoff.comSignalPath || sig.comSignalPath === handoff.comSignalPath,
    );
  } else if (handoff.signalObjectId) {
    matchedSignals = targetFrame.signals.filter((sig) => sig.id === handoff.signalObjectId);
  } else {
    matchedSignals = [];
  }

  if (matchedSignals.length === 0) {
    return { ok: false, detail: 'missing-signal', candidateCount: 0 };
  }
  if (matchedSignals.length > 1) {
    return { ok: false, detail: 'ambiguous-signal', candidateCount: matchedSignals.length };
  }

  return { ok: true, frame: targetFrame, signal: matchedSignals[0]! };
}

export type ResolveTestbenchHandoffInput = {
  handoff: TestbenchCanSignalHandoff;
  currentProject: TestbenchProjectIdentity;
  hasUnappliedDrafts: boolean;
  needsSave: boolean;
  hasExternalChanges: boolean;
  appNotInitialized: boolean;
  snapshot: {
    state: 'running' | 'stopped';
    freshness: string;
    staleReason: string | null;
    binaryPath: string | null;
    catalog: {
      channels: readonly CatalogChannelDescriptor[];
      frames: readonly TestbenchFrame[];
    } | null;
  } | null;
  canInteract: boolean;
};

export function resolveTestbenchHandoff(
  input: ResolveTestbenchHandoffInput,
): TestbenchHandoffResolution {
  const {
    handoff,
    currentProject,
    hasUnappliedDrafts,
    needsSave,
    hasExternalChanges,
    appNotInitialized,
    snapshot,
    canInteract,
  } = input;

  if (
    !isSameTestbenchProject(
      {
        projectKey: handoff.projectKey,
        projectPath: handoff.projectPath ?? null,
        projectRoot: handoff.projectRoot ?? null,
        workspaceEpoch: handoff.workspaceEpoch ?? null,
      },
      currentProject,
    )
  ) {
    return { status: 'blocked', reason: 'project-mismatch' };
  }

  if (hasUnappliedDrafts) {
    return { status: 'blocked', reason: 'unapplied-changes' };
  }

  if (needsSave) {
    return { status: 'blocked', reason: 'unsaved-project' };
  }

  if (hasExternalChanges) {
    return { status: 'blocked', reason: 'external-changes' };
  }

  if (appNotInitialized) {
    return { status: 'blocked', reason: 'app-not-initialized' };
  }

  const isBuildStale =
    Boolean(snapshot) && snapshot!.freshness === 'stale' && snapshot!.staleReason !== 'not_built';
  const isNotBuilt =
    !snapshot ||
    snapshot.staleReason === 'not_built' ||
    snapshot.freshness === 'not_built' ||
    (!isBuildStale && (!snapshot.binaryPath || snapshot.freshness !== 'fresh'));

  if (isNotBuilt) {
    return { status: 'blocked', reason: 'not-built' };
  }

  if (isBuildStale) {
    return { status: 'blocked', reason: 'build-stale' };
  }

  const rxFrames = (snapshot?.catalog?.frames ?? []).filter((frame) => frame.direction === 'rx');
  const match = resolveUniqueCatalogRxTarget(handoff, rxFrames, snapshot?.catalog?.channels ?? []);
  if (!match.ok) {
    return {
      status: 'blocked',
      reason: 'target-unresolved',
      detail: match.detail,
      candidateCount: match.candidateCount,
    };
  }

  return {
    status: 'resolved',
    frame: match.frame,
    signal: match.signal,
    runtimeState: canInteract ? 'running' : 'ready-stopped',
  };
}

export function isTraceRowExpandable(trace: TestbenchTraceEntry): boolean {
  return (
    (trace.kind === 'can' || trace.kind === 'gateway' || trace.kind === 'reject') &&
    Array.isArray(trace.signals) &&
    trace.signals.length > 0
  );
}

export type TraceObservationKind = 'reject' | 'bus-rx' | 'bus-tx' | 'gateway';

export type TraceObservationEvidence = {
  kind: TraceObservationKind;
  isRejected: boolean;
  reasonText: string | null;
};

/**
 * Classifies the honest observation evidence boundary for an expanded trace frame:
 * - Rejected frames (`kind === 'reject'`) NEVER display "Received on bus" even when payload signals decode.
 * - Accepted CAN Rx frames report bus reception only, never claiming SWC/Runnable read or causal Tx output.
 */
export function classifyTraceObservation(trace: TestbenchTraceEntry): TraceObservationEvidence {
  if (trace.kind === 'reject') {
    return {
      kind: 'reject',
      isRejected: true,
      reasonText: trace.summary?.trim() || null,
    };
  }
  if (trace.kind === 'gateway') {
    return {
      kind: 'gateway',
      isRejected: false,
      reasonText: null,
    };
  }
  const dirUpper = trace.direction.trim().toUpperCase();
  return {
    kind: dirUpper === 'TX' ? 'bus-tx' : 'bus-rx',
    isRejected: false,
    reasonText: null,
  };
}

export function orderTraceDecodedSignals(
  signals: readonly DecodedSignalValue[],
  preferredSignalId?: string | null,
): DecodedSignalValue[] {
  if (!preferredSignalId || signals.length <= 1) return [...signals];
  const idx = signals.findIndex((sig) => sig.signalId === preferredSignalId);
  if (idx <= 0) return [...signals];
  return [signals[idx]!, ...signals.slice(0, idx), ...signals.slice(idx + 1)];
}

function effectiveDecodedSignalKind(sig: {
  signalKind?: TestbenchSignalKind | null;
  nativeType?: string | null;
}): TestbenchSignalKind {
  if (sig.signalKind && sig.signalKind !== 'integer') {
    return sig.signalKind;
  }
  switch ((sig.nativeType ?? '').toLowerCase()) {
    case 'float32':
      return 'float32';
    case 'uint8_n':
      return 'uint8_n';
    case 'boolean':
      return 'boolean';
    default:
      return 'integer';
  }
}

function bitsToFloat32Local(bits: number): number {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint32(0, bits >>> 0, false);
  return view.getFloat32(0, false);
}

function formatFloat32Local(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value < 0 ? '-Infinity' : 'Infinity';
  const f32 = Math.fround(value);
  if (Object.is(f32, -0)) return '-0.0';
  if (f32 === 0) return '0.0';
  const rendered = String(f32);
  if (!rendered.includes('.') && !rendered.includes('e') && !rendered.includes('E')) {
    return `${rendered}.0`;
  }
  return rendered;
}

function countHexBytes(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-') return 0;
  let total = 0;
  for (const token of trimmed.split(/[\s,\-:;]+/)) {
    if (!token) continue;
    const hexPart = token.startsWith('0x') || token.startsWith('0X') ? token.slice(2) : token;
    if (!hexPart || !/^[0-9a-fA-F]+$/.test(hexPart) || hexPart.length % 2 !== 0) return null;
    total += hexPart.length / 2;
  }
  return total;
}

export type SameBuildSignalMetadata = {
  catalogSignal?: Pick<
    TestbenchSignal,
    'id' | 'comSignalPath' | 'scaleFactor' | 'scaleOffset' | 'unit'
  > | null;
  commScalingMeta?: Pick<SignalScalingMeta, 'factor' | 'offset' | 'unit'> | null;
  valueDescriptions?: readonly SignalValueDescription[] | null;
};

export type FormattedHistoricalSignal = {
  signalId: string;
  signalName: string;
  signalGroup: string | null;
  kind: TestbenchSignalKind;
  primaryValue: string;
  rawValueText: string;
  hexValue: string;
  enumLabel: string | null;
  isRawOnly: boolean;
  isTarget: boolean;
};

/**
 * Formats a single historical decoded signal STRICTLY from that trace entry's own `DecodedSignalValue`
 * snapshot, enriched only with verified same-build, same-`signalId` metadata.
 */
export function formatHistoricalTraceSignal(
  decoded: DecodedSignalValue,
  options: {
    metadata?: SameBuildSignalMetadata | null;
    rawUnitLabel: string;
    targetSignalId?: string | null;
  },
): FormattedHistoricalSignal {
  const kind = effectiveDecodedSignalKind(decoded);
  const meta = options.metadata ?? null;
  const isTarget = Boolean(options.targetSignalId && decoded.signalId === options.targetSignalId);
  const enumEntry = meta?.valueDescriptions?.find((vd) => vd.value === decoded.rawValue) ?? null;

  if (kind === 'float32') {
    const floatText =
      decoded.displayValue && decoded.displayValue.trim().length > 0
        ? decoded.displayValue.trim()
        : typeof decoded.floatValue === 'number'
          ? formatFloat32Local(decoded.floatValue)
          : formatFloat32Local(bitsToFloat32Local(decoded.rawValue));
    return {
      signalId: decoded.signalId,
      signalName: decoded.signalName,
      signalGroup: decoded.signalGroup ?? null,
      kind,
      primaryValue: floatText,
      rawValueText: `${decoded.hexValue} · float32`,
      hexValue: decoded.hexValue,
      enumLabel: null,
      isRawOnly: false,
      isTarget,
    };
  }

  if (kind === 'boolean') {
    const flag =
      typeof decoded.boolValue === 'boolean' ? decoded.boolValue : decoded.rawValue !== 0;
    const baseText = flag ? 'TRUE' : 'FALSE';
    const rawNumeric = flag ? 1 : 0;
    const boolEnum = meta?.valueDescriptions?.find((vd) => vd.value === rawNumeric) ?? null;
    return {
      signalId: decoded.signalId,
      signalName: decoded.signalName,
      signalGroup: decoded.signalGroup ?? null,
      kind,
      primaryValue: boolEnum ? `${baseText} · ${boolEnum.description}` : baseText,
      rawValueText: `${rawNumeric} ${options.rawUnitLabel} · ${decoded.hexValue}`,
      hexValue: decoded.hexValue,
      enumLabel: boolEnum?.description ?? null,
      isRawOnly: false,
      isTarget,
    };
  }

  if (kind === 'uint8_n') {
    const bytesHex = (decoded.bytesHex ?? decoded.displayValue ?? decoded.hexValue).trim();
    const byteCount = countHexBytes(bytesHex);
    return {
      signalId: decoded.signalId,
      signalName: decoded.signalName,
      signalGroup: decoded.signalGroup ?? null,
      kind,
      primaryValue: bytesHex || '—',
      rawValueText: byteCount != null ? `${byteCount} B · uint8_n` : 'uint8_n',
      hexValue: decoded.hexValue,
      enumLabel: null,
      isRawOnly: false,
      isTarget,
    };
  }

  const scaling = resolveSignalScaling(meta?.catalogSignal ?? {}, meta?.commScalingMeta ?? null);
  const physical = formatPhysicalValue(decoded.rawValue, scaling);
  const rawSummary = `${decoded.rawValue} ${options.rawUnitLabel} · ${decoded.hexValue}`;

  if (physical) {
    return {
      signalId: decoded.signalId,
      signalName: decoded.signalName,
      signalGroup: decoded.signalGroup ?? null,
      kind,
      primaryValue: enumEntry ? `${physical} · ${enumEntry.description}` : physical,
      rawValueText: rawSummary,
      hexValue: decoded.hexValue,
      enumLabel: enumEntry?.description ?? null,
      isRawOnly: false,
      isTarget,
    };
  }

  if (enumEntry) {
    return {
      signalId: decoded.signalId,
      signalName: decoded.signalName,
      signalGroup: decoded.signalGroup ?? null,
      kind,
      primaryValue: `${enumEntry.description} (${decoded.rawValue})`,
      rawValueText: rawSummary,
      hexValue: decoded.hexValue,
      enumLabel: enumEntry.description,
      isRawOnly: false,
      isTarget,
    };
  }

  return {
    signalId: decoded.signalId,
    signalName: decoded.signalName,
    signalGroup: decoded.signalGroup ?? null,
    kind,
    primaryValue: `${decoded.rawValue}`,
    rawValueText: rawSummary,
    hexValue: decoded.hexValue,
    enumLabel: null,
    isRawOnly: true,
    isTarget,
  };
}

export type ExpandedTraceState = {
  scope: string;
  ids: number[];
};

/**
 * Keeps trace expansion strictly scoped to `(project, build, session, clearWatermark)`.
 * Switching scope wipes all IDs immediately; within the same scope, IDs evicted from
 * `unfilteredTraces` (sliding window / clear) are pruned while filter-hidden IDs are preserved.
 */
export function reconcileExpandedTraceIds(
  prev: ExpandedTraceState,
  scope: string,
  unfilteredTraces: readonly Pick<TestbenchTraceEntry, 'id'>[],
): ExpandedTraceState {
  if (prev.scope !== scope) {
    return { scope, ids: [] };
  }
  if (prev.ids.length === 0) return prev;
  const liveIds = new Set<number>();
  for (const tr of unfilteredTraces) liveIds.add(tr.id);
  const retained = prev.ids.filter((id) => liveIds.has(id));
  if (retained.length === prev.ids.length) return prev;
  return { scope, ids: retained };
}

export type CommDefinitionJumpTarget = {
  signalId?: string | null;
  signalName?: string | null;
  frameId?: string | null;
  framePath?: string | null;
  frameName?: string | null;
  channelName?: string | null;
  channelId?: number | null;
  catalogChannel?: CatalogChannelDescriptor | null;
  canId?: number | null;
  extended?: boolean | null;
  fd?: boolean | null;
  direction?: string | null;
  preferredSignalId?: string | null;
};

export type CommDefinitionJumpResult =
  | {
      ok: true;
      channel: string;
      frameId: string;
      signalId?: string;
    }
  | {
      ok: false;
      reason: 'project-mismatch' | 'missing' | 'ambiguous';
      candidateCount: number;
    };

function normalizeDirection(raw: string | null | undefined): 'RX' | 'TX' | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'RX') return 'RX';
  if (upper === 'TX') return 'TX';
  return null;
}

function commFrameMatchesChannel(
  frame: CommFrameView,
  commChannels: readonly CommChannelInfo[],
  target: Pick<CommDefinitionJumpTarget, 'channelId' | 'channelName' | 'catalogChannel'>,
): boolean {
  const targetCtrlId = normalizeControllerId(
    target.channelId ?? target.catalogChannel?.controllerId,
  );
  const chName = target.channelName?.trim() || null;
  const catPhys = target.catalogChannel?.physicalChannel?.trim() || null;
  const catName = target.catalogChannel?.name?.trim() || null;
  if (targetCtrlId === null && !chName && !catPhys && !catName) return true;
  const commCh = commChannels.find((ch) => ch.id === frame.channelId);
  const commCtrlId = normalizeControllerId(commCh?.controllerId);
  const physMatches = Boolean(
    catPhys && commCh && (commCh.physicalChannelPath === catPhys || commCh.clusterPath === catPhys),
  );
  const physConflict = Boolean(catPhys && commCh?.physicalChannelPath && !physMatches);
  if (physConflict) return false;

  if (targetCtrlId !== null && commCtrlId !== null) {
    return targetCtrlId === commCtrlId;
  }

  if (chName && (frame.channelId === chName || commCh?.name === chName || commCh?.id === chName)) {
    return true;
  }
  if (
    catName &&
    (frame.channelId === catName || commCh?.name === catName || commCh?.id === catName)
  ) {
    return true;
  }
  if (physMatches) {
    return true;
  }
  return false;
}

function commFrameMatchesBusAttrs(
  frame: CommFrameView,
  target: Pick<CommDefinitionJumpTarget, 'canId' | 'extended' | 'fd' | 'direction'>,
): boolean {
  const dir = normalizeDirection(target.direction);
  if (dir && frame.direction !== dir) return false;
  if (target.canId != null) {
    const parsedCanId = parseCommCanId(frame.canIdRaw);
    if (parsedCanId !== target.canId) return false;
  }
  if (target.extended != null && (frame.idType === '29-bit') !== target.extended) {
    return false;
  }
  if (target.fd != null) {
    if (target.fd) {
      const fdCompatible = frame.isFd || (frame.direction === 'RX' && frame.acceptsFd);
      if (!fdCompatible) return false;
    } else if (frame.isFd) {
      return false;
    }
  }
  return true;
}

function commFrameMatchesId(
  frame: CommFrameView,
  objectPathById: ReadonlyMap<string, string>,
  targetFrameId: string,
  targetFramePath?: string | null,
): boolean {
  const frameCanIfPath = frame.objectId ? objectPathById.get(frame.objectId) : null;
  if (
    frameCanIfPath === targetFrameId ||
    frame.objectId === targetFrameId ||
    frame.id === targetFrameId
  ) {
    return true;
  }
  if (!frame.objectId && targetFramePath && frame.id === targetFramePath) {
    return true;
  }
  return false;
}

function commSignalMatchesId(
  sig: CommSignalView,
  objectPathById: ReadonlyMap<string, string>,
  targetSignalId: string,
): boolean {
  const sigPath = sig.comSignalPath ?? (sig.objectId ? objectPathById.get(sig.objectId) : null);
  return sigPath === targetSignalId || sig.objectId === targetSignalId || sig.id === targetSignalId;
}

/**
 * Resolves a unique Communication Matrix target (`channel`, `frameId`, optional `signalId`)
 * from a Testbench trace frame or decoded signal.
 *
 * Strictly enforces project consistency, channel identity, canonical `comSignalPath`/`canIfPdu`,
 * and bus attributes (`direction`, `canId`, `extended`, `fd`). Returns `ok: false` whenever
 * missing or ambiguous — NEVER falls back to the first frame or first signal.
 */
export function resolveUniqueCommDefinitionJump(input: {
  comm: Pick<CommunicationModel, 'channels' | 'frames'>;
  objectPathById: ReadonlyMap<string, string>;
  currentProject: TestbenchProjectIdentity;
  expectedProject?: TestbenchProjectIdentity | null;
  target: CommDefinitionJumpTarget;
}): CommDefinitionJumpResult {
  const { comm, objectPathById, currentProject, expectedProject, target } = input;

  if (expectedProject && !isSameTestbenchProject(expectedProject, currentProject)) {
    return { ok: false, reason: 'project-mismatch', candidateCount: 0 };
  }

  const eligibleFrames = comm.frames.filter(
    (frame) =>
      commFrameMatchesChannel(frame, comm.channels, target) &&
      commFrameMatchesBusAttrs(frame, target),
  );

  const isSignalJump = Boolean(target.signalId || target.signalName);

  if (isSignalJump) {
    const candidateFrames = target.frameId
      ? eligibleFrames.filter((frame) =>
          commFrameMatchesId(frame, objectPathById, target.frameId!, target.framePath),
        )
      : eligibleFrames;

    const pairs: { frame: CommFrameView; signal: CommSignalView }[] = [];
    for (const frame of candidateFrames) {
      if (target.signalId) {
        for (const sig of frame.signals) {
          if (commSignalMatchesId(sig, objectPathById, target.signalId)) {
            pairs.push({ frame, signal: sig });
          }
        }
      } else if (target.signalName) {
        if (target.frameName && frame.name !== target.frameName) continue;
        for (const sig of frame.signals) {
          if (sig.name === target.signalName) {
            pairs.push({ frame, signal: sig });
          }
        }
      }
    }

    if (pairs.length === 0) {
      return { ok: false, reason: 'missing', candidateCount: 0 };
    }
    if (pairs.length > 1) {
      return { ok: false, reason: 'ambiguous', candidateCount: pairs.length };
    }
    return {
      ok: true,
      channel: pairs[0]!.frame.channelId,
      frameId: pairs[0]!.frame.id,
      signalId: pairs[0]!.signal.id,
    };
  }

  let matchedFrames: CommFrameView[];
  if (target.frameId) {
    matchedFrames = eligibleFrames.filter((frame) =>
      commFrameMatchesId(frame, objectPathById, target.frameId!, target.framePath),
    );
  } else if (target.frameName) {
    matchedFrames = eligibleFrames.filter((frame) => frame.name === target.frameName);
  } else if (target.canId != null) {
    matchedFrames = eligibleFrames;
  } else {
    matchedFrames = [];
  }

  if (matchedFrames.length === 0) {
    return { ok: false, reason: 'missing', candidateCount: 0 };
  }
  if (matchedFrames.length > 1) {
    return { ok: false, reason: 'ambiguous', candidateCount: matchedFrames.length };
  }

  const matchedFrame = matchedFrames[0]!;
  let resolvedSignalId: string | undefined;
  if (target.preferredSignalId) {
    const matchedSigs = matchedFrame.signals.filter((sig) =>
      commSignalMatchesId(sig, objectPathById, target.preferredSignalId!),
    );
    if (matchedSigs.length === 1) {
      resolvedSignalId = matchedSigs[0]!.id;
    }
  }

  return {
    ok: true,
    channel: matchedFrame.channelId,
    frameId: matchedFrame.id,
    ...(resolvedSignalId ? { signalId: resolvedSignalId } : {}),
  };
}
