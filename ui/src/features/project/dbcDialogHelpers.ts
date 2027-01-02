import type { I18nKey } from '../../i18n';
import type {
  DbcChannelAdditionRequest,
  DbcChannelSummary,
  DbcDeltaChangeKind,
  DbcFinding,
  DbcInspectionReport,
  DbcReferenceCategory,
  IntegrationInspection,
  NetworkTextEncoding,
  ProjectProjection,
  WorkspaceDbcChannelInfo,
} from '../../ipc/types';
import { buildCommunicationModel } from '../views/model/communication';
import { indexProjection } from '../views/model/shared';
import {
  parseDbcSourceIdIndexFromArxml,
  type ParsedDbcSourceIdIndex,
} from '../views/model/signalScaling';
import type { ObjectMarks } from './projectGroups';
import type { DbcBlueprintRxSelection, DbcPostCreateRxCandidate } from './state';

export type DbcDialogMode = 'delta' | 'add';
export type DbcAddFdMode = 'auto' | 'classic' | 'fd';

export type DbcAddPreviewInputs = {
  dbcPath: string;
  channelName: string;
  ecuNode: string;
  fdMode: DbcAddFdMode;
  nominalBitrate: string;
  dataBitrate: string;
  encoding: NetworkTextEncoding;
};

export const DBC_EXPLICIT_ENCODING_OPTIONS: readonly {
  value: Exclude<NetworkTextEncoding, 'auto'>;
  label: string;
}[] = [
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'gb18030', label: 'GB18030 (GBK)' },
  { value: 'utf-16le', label: 'UTF-16 LE' },
  { value: 'utf-16be', label: 'UTF-16 BE' },
  { value: 'windows-1252', label: 'Windows-1252' },
  { value: 'shift_jis', label: 'Shift_JIS' },
  { value: 'big5', label: 'Big5' },
];

export function formatDbcEncodingName(encoding: NetworkTextEncoding | null | undefined): string {
  switch (encoding) {
    case 'utf-8':
      return 'UTF-8';
    case 'gb18030':
      return 'GB18030 (GBK)';
    case 'utf-16le':
      return 'UTF-16 LE';
    case 'utf-16be':
      return 'UTF-16 BE';
    case 'windows-1252':
      return 'Windows-1252';
    case 'shift_jis':
      return 'Shift_JIS';
    case 'big5':
      return 'Big5';
    default:
      return 'Auto';
  }
}

export function buildDbcEncodingSelectOptions(
  autoLabel: string,
): { value: NetworkTextEncoding; label: string }[] {
  return [{ value: 'auto', label: autoLabel }, ...DBC_EXPLICIT_ENCODING_OPTIONS];
}

export const NOMINAL_BITRATE_KBPS_PRESETS = [125, 250, 500, 1000] as const;
export const DATA_BITRATE_KBPS_PRESETS = [500, 1000, 2000, 4000, 5000, 8000] as const;

export function formatCanIdHex(canId: number, extended: boolean): string {
  const width = extended ? 8 : 3;
  return `0x${canId.toString(16).toUpperCase().padStart(width, '0')}`;
}

export function deltaKindClass(kind: DbcDeltaChangeKind): string {
  if (kind === 'added') return 'is-added';
  if (kind === 'removed') return 'is-removed';
  return 'is-modified';
}

export function deltaKindSigil(kind: DbcDeltaChangeKind): string {
  if (kind === 'added') return '+';
  if (kind === 'removed') return '−';
  return '~';
}

const DBC_REFERENCE_CATEGORY_KEY: Record<DbcReferenceCategory, I18nKey> = {
  diagnostic: 'workflow.dbc.deltaRefCat.diagnostic',
  gatewayRoute: 'workflow.dbc.deltaRefCat.gatewayRoute',
  swcRte: 'workflow.dbc.deltaRefCat.swcRte',
  scheduling: 'workflow.dbc.deltaRefCat.scheduling',
  otherReference: 'workflow.dbc.deltaRefCat.otherReference',
};

export function referenceCategoryKey(category: DbcReferenceCategory): I18nKey {
  return DBC_REFERENCE_CATEGORY_KEY[category];
}

export function isValidArxmlShortName(name: string): boolean {
  return name.length > 0 && name.length <= 128 && /^[A-Za-z][A-Za-z0-9_]*$/.test(name);
}

export function isChannelNameTaken(
  name: string,
  channels: readonly WorkspaceDbcChannelInfo[],
): boolean {
  const lower = name.trim().toLowerCase();
  if (!lower) return false;
  return channels.some(
    (ch) => ch.channelName.toLowerCase() === lower || ch.clusterShortName.toLowerCase() === lower,
  );
}

export function suggestNextChannelName(channels: readonly WorkspaceDbcChannelInfo[]): string {
  for (let index = 0; index < 1024; index += 1) {
    const candidate = `CAN${index}`;
    if (!isChannelNameTaken(candidate, channels)) return candidate;
  }
  return 'CAN0';
}

export function bitrateKbpsString(bps: number | null | undefined): string {
  if (!bps || bps <= 0) return '';
  return String(Math.round(bps / 1000));
}

export function parseKbpsToBps(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  const kbps = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(kbps) || kbps <= 0) return null;
  return kbps * 1000;
}

export function buildDbcChannelAdditionRequest(
  inputs: DbcAddPreviewInputs,
): DbcChannelAdditionRequest {
  const fdEnabled = inputs.fdMode === 'auto' ? null : inputs.fdMode === 'fd';
  const nominalBitrate = parseKbpsToBps(inputs.nominalBitrate);
  const dataBitrate = fdEnabled === false ? null : parseKbpsToBps(inputs.dataBitrate);
  return {
    dbcPath: inputs.dbcPath.trim(),
    channelName: inputs.channelName.trim(),
    ecuNode: inputs.ecuNode.trim() || null,
    fdEnabled,
    nominalBitrate,
    dataBitrate,
    encoding: inputs.encoding === 'auto' ? null : inputs.encoding,
  };
}

export function formatBitrateKbpsLabel(kbps: number): string {
  if (kbps >= 1000 && kbps % 1000 === 0) {
    return `${kbps / 1000} Mbps`;
  }
  return `${kbps} kbps`;
}

export type DbcAddBlockerKind = 'workspace' | 'dbc' | 'mixed';

export type DbcAddBlockerClassification = {
  kind: DbcAddBlockerKind;
  workspaceCount: number;
  dbcCount: number;
};

function isDbcInputValidationMessage(message: DbcFinding['message']): boolean {
  if (Array.isArray(message)) {
    return message.length > 0 && message.every(isDbcInputValidationMessage);
  }
  if (typeof message === 'object' && message !== null && 'key' in message) {
    return typeof message.key === 'string' && message.key.startsWith('backend.dbc.');
  }
  return false;
}

/**
 * Distinguishes pre-existing workspace validation blockers (e.g. BswM/composition
 * contracts such as MODE_STATIC_CALLOUT) from incoming DBC channel/input conflicts.
 */
export function isWorkspaceConstraintFinding(finding: DbcFinding): boolean {
  if (finding.code !== 'validationFailed') return false;
  return !isDbcInputValidationMessage(finding.message);
}

export function classifyDbcAddBlockers(
  errorFindings: readonly DbcFinding[],
): DbcAddBlockerClassification {
  let workspaceCount = 0;
  let dbcCount = 0;
  for (const finding of errorFindings) {
    if (isWorkspaceConstraintFinding(finding)) {
      workspaceCount += 1;
    } else {
      dbcCount += 1;
    }
  }
  if (workspaceCount > 0 && dbcCount > 0) {
    return { kind: 'mixed', workspaceCount, dbcCount };
  }
  if (workspaceCount > 0) {
    return { kind: 'workspace', workspaceCount, dbcCount: 0 };
  }
  return { kind: 'dbc', workspaceCount: 0, dbcCount };
}

export type DbcBlueprintRxCandidate = DbcBlueprintRxSelection & {
  key: string;
  canIdHex: string;
  unit: string;
};

export function dbcBlueprintRxSelectionKey(
  item: Pick<DbcBlueprintRxSelection, 'channelSourceId' | 'messageSourceId' | 'signalSourceId'>,
): string {
  return `${item.channelSourceId}::${item.messageSourceId}::${item.signalSourceId}`;
}

/**
 * Collects all selectable Rx signals from a DBC inspection snapshot.
 * Only signals with `direction === 'rx' && supported === true` are eligible.
 */
export function collectDbcBlueprintRxCandidates(
  inspection: DbcInspectionReport | null | undefined,
): DbcBlueprintRxCandidate[] {
  if (!inspection) return [];
  const candidates: DbcBlueprintRxCandidate[] = [];
  for (const ch of inspection.channels ?? []) {
    for (const msg of ch.messages ?? []) {
      for (const sig of msg.signals ?? []) {
        if (sig.direction !== 'rx' || !sig.supported) continue;
        const selection: DbcBlueprintRxSelection = {
          channelName: ch.channelName,
          channelSourceId: ch.sourceId,
          messageName: msg.name,
          messageSourceId: msg.sourceId,
          canId: msg.canId,
          extended: msg.extended,
          signalName: sig.name,
          signalSourceId: sig.sourceId,
          startBit: sig.startBit,
          bitLength: sig.bitLength,
        };
        candidates.push({
          ...selection,
          key: dbcBlueprintRxSelectionKey(selection),
          canIdHex: formatCanIdHex(msg.canId, msg.extended),
          unit: sig.unit?.trim() || '',
        });
      }
    }
  }
  return candidates;
}

export function filterDbcBlueprintRxCandidates(
  candidates: readonly DbcBlueprintRxCandidate[],
  options: { query: string; channel: string },
): DbcBlueprintRxCandidate[] {
  const channelFilter = options.channel.trim();
  const rawQuery = options.query.trim().toLowerCase();
  const bareHexQuery = rawQuery.startsWith('0x') ? rawQuery.slice(2) : rawQuery;
  return candidates.filter((item) => {
    if (channelFilter && channelFilter !== '__all__' && item.channelName !== channelFilter) {
      return false;
    }
    if (!rawQuery) return true;
    const rawHex = item.canId.toString(16).toLowerCase();
    const paddedHex = item.canIdHex.toLowerCase();
    const paddedHexNoPrefix = paddedHex.slice(2);
    const decId = String(item.canId);
    return (
      item.signalName.toLowerCase().includes(rawQuery) ||
      item.messageName.toLowerCase().includes(rawQuery) ||
      item.channelName.toLowerCase().includes(rawQuery) ||
      paddedHex.includes(rawQuery) ||
      (bareHexQuery.length > 0 &&
        (rawHex.includes(bareHexQuery) || paddedHexNoPrefix.includes(bareHexQuery))) ||
      decId.includes(rawQuery)
    );
  });
}

export function formatDbcChannelBitrate(
  ch: Pick<DbcChannelSummary, 'nominalBitrate' | 'fdEnabled' | 'dataBitrate'>,
): string {
  const formatBps = (bps: number | null | undefined) => {
    if (!bps || bps <= 0) return '';
    if (bps >= 1_000_000) {
      const m = bps / 1_000_000;
      return `${Number.isInteger(m) ? m : Number(m.toFixed(2))} Mbps`;
    }
    if (bps >= 1_000) return `${Math.round(bps / 1_000)} kbps`;
    return `${bps} bps`;
  };
  const nominal = formatBps(ch.nominalBitrate);
  const data = ch.fdEnabled ? formatBps(ch.dataBitrate) : '';
  if (nominal && data) return `${nominal} / ${data}`;
  return nominal || (ch.fdEnabled ? 'CAN FD' : 'CAN');
}

export type DbcExtractSourceIdIndex = ParsedDbcSourceIdIndex;

const EMPTY_OBJECT_MARKS: ReadonlyMap<string, ObjectMarks> = new Map();

/**
 * Extracts `<SDG GID="DbcSource"><SD GID="sourceId">` -> `<SHORT-NAME>` mappings from
 * `extract.arxml` for CAN-CLUSTER, CAN-FRAME, and I-SIGNAL elements so post-creation signal
 * resolution can prove exact channel/frame/signal identity even when names collide across channels.
 */
export function extractDbcSourceIdIndex(
  extractXml: string | null | undefined,
): DbcExtractSourceIdIndex {
  return parseDbcSourceIdIndexFromArxml(extractXml);
}

function parseFrameCanId(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = /^0x[0-9a-f]+$/i.test(trimmed)
    ? Number.parseInt(trimmed.slice(2), 16)
    : /^\d+$/.test(trimmed)
      ? Number.parseInt(trimmed, 10)
      : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function sanitizeShortNameBase(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!cleaned) return '';
  return /^[A-Za-z]/.test(cleaned) ? cleaned : `_${cleaned}`;
}

function nameMatchesWithOptionalDisambiguator(
  actual: string,
  expected: string,
  suffixes: readonly string[] = [],
): boolean {
  const a = actual.toLowerCase();
  const candidates = new Set<string>();
  const rawLower = expected.toLowerCase();
  if (rawLower) candidates.add(rawLower);
  const sanitized = sanitizeShortNameBase(expected).toLowerCase();
  if (sanitized) candidates.add(sanitized);
  for (const base of [...candidates]) {
    if (a === base) return true;
    for (const suffix of suffixes) {
      if (a === `${base}${suffix}`) return true;
      if (new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_\\d+${suffix}$`).test(a)) {
        return true;
      }
    }
    if (new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_\\d+$`).test(a)) {
      return true;
    }
  }
  return false;
}

function exactFrameShortNameMatches(actual: string, expectedFrameBase: string): boolean {
  const a = actual.toLowerCase();
  const base = expectedFrameBase.toLowerCase();
  return (
    a === base ||
    a === `${base}pdu` ||
    a === `${base}rxpdu` ||
    a === `${base}rx` ||
    a === `${base}frame`
  );
}

export type DbcRxResolutionOutcome =
  | {
      status: 'unique';
      channelId: string;
      frameId: string;
      signalId: string;
    }
  | {
      status: 'ambiguous';
      channelId: string | null;
      candidates: DbcPostCreateRxCandidate[];
    };

/**
 * Re-resolves a DBC blueprint Rx signal selection into authoritative objects inside the
 * newly created project's projection using `<SDG GID="DbcSource"><SD GID="sourceId">`
 * provenance from `extract.arxml`. Never treats DBC preview `sourceId` as a project
 * objectId and never downgrades missing/unproven provenance to a guessed `unique` match.
 */
export function resolveDbcRxSignalInProjection(
  selected: DbcBlueprintRxSelection,
  projection: ProjectProjection,
  integrationInspection: IntegrationInspection | null,
  extractXml: string | null,
): DbcRxResolutionOutcome {
  const comm = buildCommunicationModel(
    projection,
    integrationInspection,
    [],
    EMPTY_OBJECT_MARKS,
    null,
  );
  const lookup = indexProjection(projection);
  const extractIndex = extractDbcSourceIdIndex(extractXml);
  const channelById = new Map(comm.channels.map((ch) => [ch.id, ch]));

  const expectedClusterShort = extractIndex.clusterShortBySourceId.get(selected.channelSourceId);
  const expectedFrameShort = extractIndex.frameShortBySourceId.get(selected.messageSourceId);
  const expectedISignalShort = extractIndex.signalShortBySourceId.get(selected.signalSourceId);
  const expectedFrameBase =
    expectedFrameShort && expectedFrameShort.endsWith('Frame') && expectedFrameShort.length > 5
      ? expectedFrameShort.slice(0, -5)
      : expectedFrameShort;
  const expectedComSignalShort =
    expectedISignalShort &&
    expectedISignalShort.endsWith('Signal') &&
    expectedISignalShort.length > 6
      ? expectedISignalShort.slice(0, -6)
      : expectedISignalShort;
  const expectedTriggeringPath =
    expectedClusterShort && expectedFrameBase
      ? `/Extract/${expectedClusterShort}/Channel/${expectedFrameBase}Trigger`
      : null;
  const expectedSignalMapPath =
    expectedFrameBase && expectedComSignalShort
      ? `/Extract/${expectedFrameBase}Pdu/${expectedComSignalShort}Map`
      : null;
  const expectedSystemSignalPath = expectedComSignalShort
    ? `/Extract/${expectedComSignalShort}SystemSignal`
    : null;

  const matchesAuthoritativeChannel = (channelId: string): boolean => {
    if (!expectedClusterShort) return false;
    const ch = channelById.get(channelId);
    const clusterTail = ch?.clusterPath?.split('/').filter(Boolean).at(-1) ?? '';
    const physClusterTail =
      ch?.physicalChannelPath?.split('/').filter(Boolean).slice(-2, -1)[0] ?? '';
    const target = expectedClusterShort.toLowerCase();
    return (
      clusterTail.toLowerCase() === target ||
      physClusterTail.toLowerCase() === target ||
      (ch?.name.toLowerCase() === target && !ch.identityUnresolved) ||
      channelId.toLowerCase() === target
    );
  };

  type Entry = {
    candidate: DbcPostCreateRxCandidate;
    canId: number | null;
    extended: boolean;
    channelMatched: boolean;
    frameTriggeringRef: string | null;
    systemSignalRef: string | null;
    canIfShortName: string;
  };

  const allRxEntries: Entry[] = [];
  for (const frame of comm.frames) {
    if (frame.direction !== 'RX') continue;
    const ch = channelById.get(frame.channelId);
    const canId = parseFrameCanId(frame.canIdRaw);
    const extended = frame.idType === '29-bit';
    const channelMatched = matchesAuthoritativeChannel(frame.channelId);
    const canIfShortName =
      (frame.objectId ? lookup.objectById.get(frame.objectId)?.shortName : null) ?? frame.name;
    let frameTriggeringRef: string | null = null;
    if (frame.objectId) {
      const canIfFields = lookup.byObjectIdList.get(frame.objectId) ?? [];
      for (const f of canIfFields) {
        if (
          f.definitionId.endsWith('/CanIfRxPduRef') &&
          f.reference?.state === 'explicit' &&
          f.reference.target?.kind === 'existing'
        ) {
          const ecucFields = lookup.byObjectIdList.get(f.reference.target.objectId) ?? [];
          for (const ef of ecucFields) {
            if (
              ef.definitionId.endsWith('/SysTPduToFrameTriggeringRef') &&
              ef.reference?.state === 'explicit'
            ) {
              frameTriggeringRef = ef.reference.rawPath;
              break;
            }
          }
          break;
        }
      }
    }
    for (const sig of frame.signals) {
      let systemSignalRef: string | null = null;
      if (sig.objectId) {
        const fields = lookup.byObjectIdList.get(sig.objectId) ?? [];
        for (const f of fields) {
          if (
            f.definitionId.endsWith('/ComSystemTemplateSystemSignalRef') &&
            f.reference?.state === 'explicit'
          ) {
            systemSignalRef = f.reference.rawPath;
            break;
          }
        }
      }
      allRxEntries.push({
        candidate: {
          channelId: frame.channelId,
          channelName: ch?.name ?? frame.channelId,
          frameId: frame.id,
          frameName: frame.name,
          canIdDisplay: frame.canIdDisplay,
          signalId: sig.id,
          signalName: sig.name,
          startBit: sig.startBit,
          bitLength: sig.bitLength,
        },
        canId,
        extended,
        channelMatched,
        frameTriggeringRef,
        systemSignalRef,
        canIfShortName,
      });
    }
  }

  const matchedChannels = new Set(
    allRxEntries.filter((e) => e.channelMatched).map((e) => e.candidate.channelId),
  );
  const resolvedChannelId = matchedChannels.size === 1 ? [...matchedChannels][0]! : null;
  const channelEntries = allRxEntries.filter((e) => e.channelMatched);

  // Authoritative proof requires complete DbcSource provenance (cluster + frame + signal)
  // and a single matching channel/frame/signal in the created projection.
  if (
    expectedClusterShort &&
    expectedFrameBase &&
    expectedComSignalShort &&
    matchedChannels.size === 1 &&
    channelEntries.length > 0
  ) {
    const proven = channelEntries.filter((e) => {
      if (e.canId !== selected.canId || e.extended !== selected.extended) return false;
      const frameProven = e.frameTriggeringRef
        ? e.frameTriggeringRef === expectedTriggeringPath
        : exactFrameShortNameMatches(e.candidate.frameName, expectedFrameBase) ||
          exactFrameShortNameMatches(e.canIfShortName, expectedFrameBase);
      if (!frameProven) return false;
      if (e.systemSignalRef) {
        return (
          e.systemSignalRef === expectedSignalMapPath ||
          e.systemSignalRef === expectedSystemSignalPath
        );
      }
      return e.candidate.signalName.toLowerCase() === expectedComSignalShort.toLowerCase();
    });
    if (proven.length === 1) {
      const hit = proven[0]!.candidate;
      return {
        status: 'unique',
        channelId: hit.channelId,
        frameId: hit.frameId,
        signalId: hit.signalId,
      };
    }
    if (proven.length > 1) {
      return {
        status: 'ambiguous',
        channelId: resolvedChannelId,
        candidates: proven.map((e) => e.candidate),
      };
    }
  }

  // Provenance missing or could not uniquely prove channel/frame/signal identity:
  // always surface the ambiguity picker rather than guessing `unique` by short name or bit geometry.
  const canIdMatchedOnChannel = channelEntries.filter(
    (e) => e.canId === selected.canId && e.extended === selected.extended,
  );
  const scopedFallback =
    canIdMatchedOnChannel.length > 0
      ? canIdMatchedOnChannel
      : channelEntries.length > 0
        ? channelEntries
        : allRxEntries.filter(
            (e) =>
              (e.canId === selected.canId && e.extended === selected.extended) ||
              nameMatchesWithOptionalDisambiguator(e.candidate.signalName, selected.signalName),
          );
  return {
    status: 'ambiguous',
    channelId: resolvedChannelId,
    candidates: scopedFallback.map((e) => e.candidate),
  };
}
