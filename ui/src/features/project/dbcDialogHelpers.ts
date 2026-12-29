import type { I18nKey } from '../../i18n';
import type {
  DbcChannelAdditionRequest,
  DbcDeltaChangeKind,
  DbcFinding,
  DbcReferenceCategory,
  NetworkTextEncoding,
  WorkspaceDbcChannelInfo,
} from '../../ipc/types';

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
