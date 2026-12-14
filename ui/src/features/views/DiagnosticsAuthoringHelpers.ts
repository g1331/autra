import type {
  DiagnosticChange,
  DiagnosticDefaults,
  DidRequest,
  DemEventRequest,
  NvmBlockRequest,
  RoutineActionRequest,
  RoutineRequest,
  SecurityRequest,
} from '../../ipc/types';
import { formatHexIdentifier, parseNonNegativeInt } from './bitLayout';
import type { DiagnosticsModel } from './model';

export type DiagnosticAuthoringKind = 'did' | 'routine' | 'security' | 'dem' | 'nvm';

export type DiagnosticDeleteTarget = {
  kind: DiagnosticAuthoringKind;
  name: string;
  path: string;
  badge: string;
};

export type DidFormDraft = {
  id: string;
  name: string;
  length: string;
  writable: boolean;
  writeSessions: string[];
  writeSecurity: string;
  dataRef: string;
  readCallback: string;
  writeCallback: string;
};

export type RoutineActionDraft = {
  inputBytes: string;
  outputBytes: string;
  callback: string;
};

export type RoutineFormDraft = {
  id: string;
  name: string;
  includeStop: boolean;
  includeResult: boolean;
  sessions: string[];
  security: string;
  start: RoutineActionDraft;
  stop: RoutineActionDraft;
  result: RoutineActionDraft;
};

export type SecurityFormDraft = {
  level: string;
  name: string;
  seedBytes: string;
  keyBytes: string;
  attempts: string;
  cooldownSeconds: string;
  getSeed: string;
  compareKey: string;
};

export type DemEventFormDraft = {
  name: string;
  dtc: string;
  immediate: boolean;
  confirmation: string;
  debounceMode: 'counter' | 'monitor';
  failed: string;
  passed: string;
  increment: string;
  decrement: string;
  cycle: string;
  enableGroup: string;
  nvmBlock: string;
};

export type NvmBlockFormDraft = {
  name: string;
  blockId: string;
  length: string;
  redundant: boolean;
  crc: 'NVM_CRC8' | 'NVM_CRC16' | 'NVM_CRC32';
  romHex: string;
};

export function isValidShortName(raw: string): boolean {
  const s = raw.trim();
  return s.length > 0 && s.length <= 128 && /^[A-Za-z][A-Za-z0-9_]*$/.test(s);
}

export function isReservedDid(id: number): boolean {
  if (id === 0 || id === 0xf186) return true;
  const hi = id & 0xff00;
  return (hi === 0xf400 || hi === 0xf800) && id % 32 === 0;
}

export function parseU16Id(raw: string): number | null {
  const parsed = parseNonNegativeInt(raw);
  if (parsed === null || parsed > 0xffff) return null;
  return parsed;
}

export function parseDtcHex(raw: string): { value: number; formatted: string } | null {
  const trimmed = raw.trim();
  const hex = trimmed.replace(/^0x/i, '');
  if (hex.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  const value = Number.parseInt(hex, 16);
  if (!Number.isSafeInteger(value) || value < 0x000100 || value > 0xfffffe) return null;
  return { value, formatted: `0x${hex.toUpperCase()}` };
}

export function parseSignedInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function suggestNextDid(
  diag: DiagnosticsModel,
  defaults: DiagnosticDefaults | null,
  afterId?: number | null,
): string {
  const occupied = new Set<number>();
  for (const did of diag.dids) {
    const num = parseU16Id(did.rawIdentifier);
    if (num !== null) occupied.add(num);
  }
  if (afterId !== undefined && afterId !== null) {
    occupied.add(afterId);
    for (let offset = 1; offset <= 0xffff; offset += 1) {
      const candidate = ((afterId + offset - 1) % 0xffff) + 1;
      if (!isReservedDid(candidate) && !occupied.has(candidate)) {
        return formatHexIdentifier(candidate, 4);
      }
    }
  }
  if (defaults?.did !== null && defaults?.did !== undefined && !occupied.has(defaults.did)) {
    return formatHexIdentifier(defaults.did, 4);
  }
  let maxId = 0x1000;
  for (const num of occupied) {
    if (num > maxId && num < 0xffff) maxId = num;
  }
  for (let offset = 1; offset <= 0xffff; offset += 1) {
    const candidate = ((maxId + offset - 1) % 0xffff) + 1;
    if (!isReservedDid(candidate) && !occupied.has(candidate)) {
      return formatHexIdentifier(candidate, 4);
    }
  }
  return '0x1001';
}

export function suggestNextRoutineId(diag: DiagnosticsModel, afterId?: number | null): string {
  const occupied = new Set<number>();
  for (const rtn of diag.routines) {
    const num = parseU16Id(rtn.rawIdentifier);
    if (num !== null) occupied.add(num);
  }
  if (afterId !== undefined && afterId !== null) occupied.add(afterId);
  let seed = afterId ?? 0x0200;
  if (afterId === undefined || afterId === null) {
    let maxExisting = 0;
    for (const num of occupied) {
      if (num > maxExisting && num < 0xffff) maxExisting = num;
    }
    seed = maxExisting > 0 ? maxExisting : 0x0200;
  }
  for (let offset = 1; offset <= 0xffff; offset += 1) {
    const candidate = ((seed + offset - 1) % 0xffff) + 1;
    if (!occupied.has(candidate)) return formatHexIdentifier(candidate, 4);
  }
  return '0x0201';
}

export function suggestNextSecurityLevel(
  diag: DiagnosticsModel,
  defaults: DiagnosticDefaults | null,
  afterLevel?: number | null,
): string {
  const occupied = new Set<number>(diag.securityRows.map((row) => row.level));
  if (afterLevel !== undefined && afterLevel !== null) occupied.add(afterLevel);
  if (
    afterLevel === undefined &&
    defaults?.securityLevel !== null &&
    defaults?.securityLevel !== undefined &&
    !occupied.has(defaults.securityLevel)
  ) {
    return String(defaults.securityLevel);
  }
  const start = afterLevel !== undefined && afterLevel !== null ? afterLevel + 1 : 1;
  for (let lvl = start; lvl <= 63; lvl += 1) {
    if (!occupied.has(lvl)) return String(lvl);
  }
  for (let lvl = 1; lvl < start; lvl += 1) {
    if (!occupied.has(lvl)) return String(lvl);
  }
  return '1';
}

export function suggestNextDtc(diag: DiagnosticsModel, afterDtc?: number | null): string {
  const occupied = new Set<number>();
  for (const ev of diag.dem.events) {
    const parsed = parseDtcHex(ev.dtcHex);
    if (parsed) occupied.add(parsed.value);
  }
  if (afterDtc !== undefined && afterDtc !== null) occupied.add(afterDtc);
  let seed = afterDtc ?? 0x010100 - 1;
  if (afterDtc === undefined || afterDtc === null) {
    let maxExisting = 0;
    for (const num of occupied) {
      if (num > maxExisting && num < 0xfffffe) maxExisting = num;
    }
    seed = maxExisting >= 0x000100 ? maxExisting : 0x0100ff;
  }
  for (let offset = 1; offset <= 0x10000; offset += 1) {
    const candidate = seed + offset;
    if (candidate >= 0x000100 && candidate <= 0xfffffe && !occupied.has(candidate)) {
      return `0x${candidate.toString(16).toUpperCase().padStart(6, '0')}`;
    }
  }
  return '0x010100';
}

export function suggestNextBlockId(
  diag: DiagnosticsModel,
  defaults: DiagnosticDefaults | null,
  afterBlockId?: number | null,
): string {
  const occupied = new Set<number>();
  for (const blk of diag.nvm.blocks) {
    if (blk.blockId !== null) occupied.add(blk.blockId);
  }
  if (afterBlockId !== undefined && afterBlockId !== null) occupied.add(afterBlockId);
  if (
    afterBlockId === undefined &&
    defaults?.blockId !== null &&
    defaults?.blockId !== undefined &&
    defaults.blockId >= 2 &&
    !occupied.has(defaults.blockId)
  ) {
    return String(defaults.blockId);
  }
  let candidate = Math.max(2, (afterBlockId ?? 1) + 1);
  if (afterBlockId === undefined || afterBlockId === null) {
    const maxExisting = Math.max(1, ...occupied);
    candidate = maxExisting + 1;
  }
  while (occupied.has(candidate) && candidate < 0xffff) {
    candidate += 1;
  }
  return String(candidate);
}

export function defaultExtendedSessionPaths(diag: DiagnosticsModel): string[] {
  const extended = diag.sessions.find(
    (s) => s.level === 3 || s.name.toUpperCase().includes('EXTENDED'),
  );
  if (extended) return [extended.path];
  return diag.sessions.length ? [diag.sessions[diag.sessions.length - 1].path] : [];
}

export function initialDidDraft(
  diag: DiagnosticsModel,
  defaults: DiagnosticDefaults | null,
  afterId?: number | null,
): DidFormDraft {
  return {
    id: suggestNextDid(diag, defaults, afterId),
    name: '',
    length: '4',
    writable: false,
    writeSessions: defaultExtendedSessionPaths(diag),
    writeSecurity: '',
    dataRef: '',
    readCallback: '',
    writeCallback: '',
  };
}

export function initialRoutineDraft(
  diag: DiagnosticsModel,
  afterId?: number | null,
): RoutineFormDraft {
  return {
    id: suggestNextRoutineId(diag, afterId),
    name: '',
    includeStop: false,
    includeResult: false,
    sessions: defaultExtendedSessionPaths(diag),
    security: '',
    start: { inputBytes: '0', outputBytes: '0', callback: '' },
    stop: { inputBytes: '0', outputBytes: '0', callback: '' },
    result: { inputBytes: '0', outputBytes: '0', callback: '' },
  };
}

export function initialSecurityDraft(
  diag: DiagnosticsModel,
  defaults: DiagnosticDefaults | null,
  afterLevel?: number | null,
): SecurityFormDraft {
  return {
    level: suggestNextSecurityLevel(diag, defaults, afterLevel),
    name: '',
    seedBytes: '4',
    keyBytes: '4',
    attempts: '3',
    cooldownSeconds: '10',
    getSeed: '',
    compareKey: '',
  };
}

export function initialDemDraft(
  diag: DiagnosticsModel,
  afterDtc?: number | null,
): DemEventFormDraft {
  return {
    name: '',
    dtc: suggestNextDtc(diag, afterDtc),
    immediate: false,
    confirmation: '1',
    debounceMode: 'counter',
    failed: '3',
    passed: '-3',
    increment: '1',
    decrement: '1',
    cycle: '',
    enableGroup: '',
    nvmBlock: '',
  };
}

export function initialNvmDraft(
  diag: DiagnosticsModel,
  defaults: DiagnosticDefaults | null,
  afterBlockId?: number | null,
): NvmBlockFormDraft {
  return {
    name: '',
    blockId: suggestNextBlockId(diag, defaults, afterBlockId),
    length: '8',
    redundant: false,
    crc: 'NVM_CRC16',
    romHex: '',
  };
}

export type ValidationFailure = {
  key: string;
  params?: Record<string, string | number>;
};

export function buildDidRequest(
  draft: DidFormDraft,
  diag: DiagnosticsModel,
  bufferBytes: number,
): { request: DiagnosticChange; parsedId: number } | { error: ValidationFailure } {
  const name = draft.name.trim();
  if (!isValidShortName(name)) return { error: { key: 'editor.diag.crud.errShortName' } };
  const parsedId = parseU16Id(draft.id);
  if (parsedId === null || isReservedDid(parsedId)) {
    return { error: { key: 'editor.diag.crud.errDidId' } };
  }
  const existingDid = diag.dids.some((d) => parseU16Id(d.rawIdentifier) === parsedId);
  if (existingDid) {
    return {
      error: {
        key: 'editor.diag.crud.errDuplicateId',
        params: { id: formatHexIdentifier(parsedId, 4) },
      },
    };
  }
  const maxBytes = Math.max(1, bufferBytes - 3);
  const reusedData = draft.dataRef.trim();
  let length: number | null = null;
  if (!reusedData) {
    const parsedLen = parseNonNegativeInt(draft.length);
    if (parsedLen === null || parsedLen < 1 || parsedLen > maxBytes) {
      return { error: { key: 'editor.diag.crud.errDidLength', params: { max: maxBytes } } };
    }
    length = parsedLen;
  }
  const writable = reusedData ? false : draft.writable;
  if (writable && diag.sessions.length > 0 && draft.writeSessions.length === 0) {
    return { error: { key: 'editor.diag.crud.errSessionsRequired' } };
  }
  const readCb = reusedData ? '' : draft.readCallback.trim();
  const writeCb = writable ? draft.writeCallback.trim() : '';
  if (readCb && !isValidShortName(readCb)) {
    return { error: { key: 'editor.diag.crud.errCallbackName' } };
  }
  if (writeCb && !isValidShortName(writeCb)) {
    return { error: { key: 'editor.diag.crud.errCallbackName' } };
  }

  const did: DidRequest = {
    name,
    id: draft.id.trim(),
    length,
    writable,
    readSessions: null,
    writeSessions: writable && draft.writeSessions.length > 0 ? draft.writeSessions : null,
    writeSecurity: writable && draft.writeSecurity ? draft.writeSecurity : null,
    dataRef: reusedData || null,
    byteOffset: null,
    usePort: null,
    readCallback: readCb || null,
    writeCallback: writeCb || null,
    nvmBlock: null,
  };
  return { request: { did }, parsedId };
}

function buildRoutineAction(
  action: RoutineActionDraft,
  maxBytes: number,
): RoutineActionRequest | { error: ValidationFailure } {
  const inputBytes = parseNonNegativeInt(action.inputBytes || '0');
  const outputBytes = parseNonNegativeInt(action.outputBytes || '0');
  if (
    inputBytes === null ||
    outputBytes === null ||
    inputBytes > maxBytes ||
    outputBytes > maxBytes
  ) {
    return { error: { key: 'editor.diag.crud.errRoutineBytes', params: { max: maxBytes } } };
  }
  const cb = action.callback.trim();
  if (cb && !isValidShortName(cb)) {
    return { error: { key: 'editor.diag.crud.errCallbackName' } };
  }
  return {
    inputBytes: inputBytes > 0 ? inputBytes : null,
    outputBytes: outputBytes > 0 ? outputBytes : null,
    callback: cb || null,
  };
}

export function buildRoutineRequest(
  draft: RoutineFormDraft,
  diag: DiagnosticsModel,
  bufferBytes: number,
): { request: DiagnosticChange; parsedId: number } | { error: ValidationFailure } {
  const name = draft.name.trim();
  if (!isValidShortName(name)) return { error: { key: 'editor.diag.crud.errShortName' } };
  const parsedId = parseU16Id(draft.id);
  if (parsedId === null || parsedId === 0) {
    return { error: { key: 'editor.diag.crud.errRoutineId' } };
  }
  if (diag.routines.some((r) => parseU16Id(r.rawIdentifier) === parsedId)) {
    return {
      error: {
        key: 'editor.diag.crud.errDuplicateId',
        params: { id: formatHexIdentifier(parsedId, 4) },
      },
    };
  }
  if (diag.sessions.length > 0 && draft.sessions.length === 0) {
    return { error: { key: 'editor.diag.crud.errSessionsRequired' } };
  }
  const maxBytes = Math.max(0, bufferBytes - 4);
  const start = buildRoutineAction(draft.start, maxBytes);
  if ('error' in start) return start;
  let stop: RoutineActionRequest | null = null;
  if (draft.includeStop) {
    const built = buildRoutineAction(draft.stop, maxBytes);
    if ('error' in built) return built;
    stop = built;
  }
  let result: RoutineActionRequest | null = null;
  if (draft.includeResult) {
    const built = buildRoutineAction(draft.result, maxBytes);
    if ('error' in built) return built;
    result = built;
  }

  const routine: RoutineRequest = {
    name,
    id: draft.id.trim(),
    start,
    stop,
    result,
    sessions: draft.sessions.length > 0 ? draft.sessions : null,
    security: draft.security || null,
    usePort: null,
  };
  return { request: { routine }, parsedId };
}

export function buildSecurityRequest(
  draft: SecurityFormDraft,
  diag: DiagnosticsModel,
  bufferBytes: number,
): { request: DiagnosticChange; parsedLevel: number } | { error: ValidationFailure } {
  const name = draft.name.trim();
  if (!isValidShortName(name)) return { error: { key: 'editor.diag.crud.errShortName' } };
  const level = parseNonNegativeInt(draft.level);
  if (level === null || level < 1 || level > 63) {
    return { error: { key: 'editor.diag.crud.errSecurityLevel' } };
  }
  if (diag.securityRows.some((row) => row.level === level)) {
    return { error: { key: 'editor.diag.crud.errDuplicateId', params: { id: `L${level}` } } };
  }
  const maxBytes = Math.max(1, bufferBytes - 2);
  const seedBytes = parseNonNegativeInt(draft.seedBytes);
  const keyBytes = parseNonNegativeInt(draft.keyBytes);
  if (
    seedBytes === null ||
    keyBytes === null ||
    seedBytes < 1 ||
    keyBytes < 1 ||
    seedBytes > maxBytes ||
    keyBytes > maxBytes
  ) {
    return { error: { key: 'editor.diag.crud.errSecurityBytes', params: { max: maxBytes } } };
  }
  const attempts = parseNonNegativeInt(draft.attempts);
  if (attempts === null || attempts > 255) {
    return { error: { key: 'editor.diag.crud.errAttempts' } };
  }
  const cooldownSeconds = parseNonNegativeInt(draft.cooldownSeconds);
  if (cooldownSeconds === null || cooldownSeconds > 86400) {
    return { error: { key: 'editor.diag.crud.errCooldown' } };
  }
  const getSeed = draft.getSeed.trim();
  const compareKey = draft.compareKey.trim();
  if (getSeed && !isValidShortName(getSeed)) {
    return { error: { key: 'editor.diag.crud.errCallbackName' } };
  }
  if (compareKey && !isValidShortName(compareKey)) {
    return { error: { key: 'editor.diag.crud.errCallbackName' } };
  }

  const security: SecurityRequest = {
    name,
    level,
    seedBytes,
    keyBytes,
    attempts,
    cooldownSeconds,
    bootDelaySeconds: null,
    usePort: null,
    getSeed: getSeed || null,
    compareKey: compareKey || null,
  };
  return { request: { security }, parsedLevel: level };
}

export function buildDemEventRequest(
  draft: DemEventFormDraft,
  diag: DiagnosticsModel,
): { request: DiagnosticChange; parsedDtc: number } | { error: ValidationFailure } {
  const name = draft.name.trim();
  if (!isValidShortName(name)) return { error: { key: 'editor.diag.crud.errShortName' } };
  const dtc = parseDtcHex(draft.dtc);
  if (!dtc) return { error: { key: 'editor.diag.crud.errDtcCode' } };
  if (diag.dem.events.some((ev) => parseDtcHex(ev.dtcHex)?.value === dtc.value)) {
    return { error: { key: 'editor.diag.crud.errDuplicateId', params: { id: dtc.formatted } } };
  }
  const confirmation = parseNonNegativeInt(draft.confirmation);
  if (confirmation === null || confirmation < 1 || confirmation > 255) {
    return { error: { key: 'editor.diag.crud.errConfirmation' } };
  }
  const monitorInternal = draft.debounceMode === 'monitor';
  let failed: number | null = null;
  let passed: number | null = null;
  let increment: number | null = null;
  let decrement: number | null = null;
  if (!monitorInternal) {
    failed = parseSignedInt(draft.failed);
    passed = parseSignedInt(draft.passed);
    increment = parseNonNegativeInt(draft.increment);
    decrement = parseNonNegativeInt(draft.decrement);
    if (
      failed === null ||
      failed <= 0 ||
      failed > 32767 ||
      passed === null ||
      passed >= 0 ||
      passed < -32768 ||
      increment === null ||
      increment < 1 ||
      increment > 32767 ||
      decrement === null ||
      decrement < 1 ||
      decrement > 32767
    ) {
      return { error: { key: 'editor.diag.crud.errDebounceParams' } };
    }
  }

  const event: DemEventRequest = {
    name,
    dtc: dtc.formatted,
    immediate: draft.immediate,
    confirmation,
    monitorInternal,
    failed,
    passed,
    increment,
    decrement,
    cycle: draft.cycle || null,
    enableGroup: draft.enableGroup || null,
    nvmBlock: !diag.dem.nvmBlockObjectId && draft.nvmBlock ? draft.nvmBlock : null,
  };
  return { request: { event }, parsedDtc: dtc.value };
}

export function buildNvmBlockRequest(
  draft: NvmBlockFormDraft,
  diag: DiagnosticsModel,
  datasetSelectionBits: number,
): { request: DiagnosticChange; parsedBlockId: number } | { error: ValidationFailure } {
  const name = draft.name.trim();
  if (!isValidShortName(name)) return { error: { key: 'editor.diag.crud.errShortName' } };
  const blockId = parseNonNegativeInt(draft.blockId);
  if (blockId === null || blockId < 2 || blockId > 65535) {
    return { error: { key: 'editor.diag.crud.errBlockId' } };
  }
  if (diag.nvm.blocks.some((blk) => blk.blockId === blockId)) {
    return { error: { key: 'editor.diag.crud.errDuplicateId', params: { id: `#${blockId}` } } };
  }
  const length = parseNonNegativeInt(draft.length);
  if (length === null || length < 1 || length > 4096) {
    return { error: { key: 'editor.diag.crud.errBlockLength' } };
  }
  if (draft.redundant && datasetSelectionBits === 0) {
    return { error: { key: 'editor.diag.nvmRedundantConflict' } };
  }
  const cleanRom = draft.romHex.replace(/\s+/g, '').toUpperCase();
  if (cleanRom) {
    if (!/^[0-9A-F]+$/.test(cleanRom) || cleanRom.length !== length * 2) {
      return {
        error: {
          key: 'editor.diag.nvmRomLengthErr',
          params: { bytes: length, digits: length * 2 },
        },
      };
    }
  }

  const block: NvmBlockRequest = {
    name,
    blockId,
    length,
    redundant: draft.redundant,
    crc: draft.crc,
    romHex: cleanRom || null,
    permanentRam: null,
    resistant: null,
  };
  return { request: { block }, parsedBlockId: blockId };
}
