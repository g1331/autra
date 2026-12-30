import type { Text } from '../i18n';
import type {
  ConfigurationChange,
  IntegrationInspection,
  LinCommunicationProjection,
  ProjectProjection,
} from '../ipc/types';
import { displayPath } from '../pathDisplay';
import { labelFromPath } from '../shared/ui/forms';
import { objectRoleClass } from '../features/project/objectRole';
import { moduleLabel, moduleName } from '../features/project/projectGroups';
import type { ObjectMarks } from '../features/project/projectGroups';
import { formatDecIdentifier } from '../features/views/bitLayout';
import {
  ARCH_MODULE_META,
  COMPANION_ARCH_MODULES,
  COMPANION_ARCH_MODULE_META,
  DELIVERED_ARCH_MODULES,
  buildCommunicationModel,
  buildDiagnosticsModel,
  moduleConfigurationState,
  type LinProjectionStatus,
  type ModuleConfigState,
} from '../features/views/model';
import type { Command } from './commands';

export type QuickOpenItem =
  | {
      kind: 'module';
      id: string;
      moduleId: string;
      title: string;
      subtitleKey: string;
      configState: ModuleConfigState;
      badge: string;
      roleClass: string;
      searchText: string;
    }
  | {
      kind: 'lin-channel';
      id: string;
      linChannelPath: string;
      channelId: number | null;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'lin-frame';
      id: string;
      linChannelPath: string;
      linFramePath: string;
      channelName: string;
      title: string;
      subtitle: string;
      badge: string;
      direction: string;
      searchText: string;
    }
  | {
      kind: 'lin-schedule';
      id: string;
      linChannelPath: string;
      linSchedulePath: string;
      channelName: string;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'object';
      id: string;
      objectId: string;
      title: string;
      subtitle: string;
      badge: string;
      roleClass: string;
      searchText: string;
    }
  | {
      kind: 'can-frame';
      id: string;
      channelId: string;
      channelName: string;
      frameId: string;
      title: string;
      subtitle: string;
      badge: string;
      direction: 'TX' | 'RX';
      searchText: string;
    }
  | {
      kind: 'can-signal';
      id: string;
      channelId: string;
      channelName: string;
      frameId: string;
      signalId: string;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'diag-did';
      id: string;
      didId: string;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'diag-dtc';
      id: string;
      eventId: string;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'diag-routine';
      id: string;
      routineId: string;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'diag-security';
      id: string;
      securityRowId: string;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'diag-nvm';
      id: string;
      blockObjectId: string;
      blockId: number | null;
      title: string;
      subtitle: string;
      badge: string;
      searchText: string;
    }
  | {
      kind: 'source';
      id: string;
      sourceId: string;
      title: string;
      subtitle: string;
      readonly: boolean;
      searchText: string;
    };

export type QuickOpenDiagnosticItem = Extract<
  QuickOpenItem,
  { kind: 'diag-did' | 'diag-dtc' | 'diag-routine' | 'diag-security' | 'diag-nvm' }
>;

export type GroupedQuickOpenResults = {
  modules: Extract<QuickOpenItem, { kind: 'module' }>[];
  lin: Extract<QuickOpenItem, { kind: 'lin-channel' | 'lin-frame' | 'lin-schedule' }>[];
  can: Extract<QuickOpenItem, { kind: 'can-frame' | 'can-signal' }>[];
  diagnostics: QuickOpenDiagnosticItem[];
  objects: Extract<QuickOpenItem, { kind: 'object' }>[];
  sources: Extract<QuickOpenItem, { kind: 'source' }>[];
};

function formatLinHexByte(value: number): string {
  return `0x${value.toString(16).toUpperCase().padStart(2, '0')}`;
}

const emptyMarks: ReadonlyMap<string, ObjectMarks> = new Map();

function isBoundary(source: string, index: number): boolean {
  if (index <= 0) return true;
  const prev = source[index - 1];
  const cur = source[index];
  if (prev === '/' || prev === '_' || prev === '-' || prev === '.' || prev === ' ' || prev === ':')
    return true;
  return prev >= 'a' && prev <= 'z' && cur >= 'A' && cur <= 'Z';
}

function fuzzyTokenScoreLower(token: string, rawTarget: string, target: string): number | null {
  if (!token) return 0;
  if (!target) return null;

  if (target === token) return 120;
  if (target.startsWith(token)) return 96;

  const subIndex = target.indexOf(token);
  if (subIndex >= 0) {
    return isBoundary(rawTarget, subIndex) ? 82 : 62;
  }

  // Ordered subsequence match with streak & word-boundary bonuses.
  let qi = 0;
  let score = 0;
  let streak = 0;
  let firstMatch = -1;
  let lastMatch = -1;
  for (let ti = 0; ti < target.length && qi < token.length; ti += 1) {
    if (target[ti] === token[qi]) {
      if (firstMatch < 0) firstMatch = ti;
      lastMatch = ti;
      streak += 1;
      score += 6 + Math.min(streak * 3, 15) + (isBoundary(rawTarget, ti) ? 8 : 0);
      qi += 1;
    } else {
      streak = 0;
    }
  }
  if (qi < token.length) return null;
  const spanPenalty = Math.max(0, lastMatch - firstMatch + 1 - token.length);
  return Math.max(10, Math.min(56, Math.round(score / token.length) - Math.floor(spanPenalty / 6)));
}

/**
 * Computes a deterministic relevance score for a single lowercase query token against `rawTarget`.
 * Returns `null` when the token does not match as a substring or ordered subsequence.
 */
export function fuzzyTokenScore(rawToken: string, rawTarget: string): number | null {
  const token = rawToken.toLocaleLowerCase();
  if (!token) return 0;
  return fuzzyTokenScoreLower(token, rawTarget, rawTarget.toLocaleLowerCase());
}

/** Scores a multi-token query against an item's title and full search text. */
export function fuzzyScore(query: string, title: string, searchText: string): number | null {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return 0;
  const titleLower = title.toLocaleLowerCase();
  const searchLower = searchText.toLocaleLowerCase();

  let total = 0;
  for (const token of tokens) {
    const titleHit = fuzzyTokenScoreLower(token, title, titleLower);
    const fullHit = fuzzyTokenScoreLower(token, searchText, searchLower);
    if (titleHit === null && fullHit === null) return null;
    total += (titleHit ?? 0) * 2 + (fullHit ?? 0);
  }
  return total;
}

const loweredItemCache = new WeakMap<QuickOpenItem, { titleLower: string; searchLower: string }>();

function loweredQuickOpen(item: QuickOpenItem) {
  let cached = loweredItemCache.get(item);
  if (!cached) {
    cached = {
      titleLower: item.title.toLocaleLowerCase(),
      searchLower: item.searchText.toLocaleLowerCase(),
    };
    loweredItemCache.set(item, cached);
  }
  return cached;
}

/** Builds searchable Quick Open entries for modules, LIN channels/frames/schedules, CAN frames/signals, diagnostics, ECUC objects, and source files. */
export function buildQuickOpenItems(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  savedValues: Readonly<Record<string, string>> | null,
  linProjection: LinCommunicationProjection | null = null,
  linProjectionStatus: LinProjectionStatus = 'idle',
): QuickOpenItem[] {
  if (!projection) return [];
  const items: QuickOpenItem[] = [];
  const seenIds = new Set<string>();
  const pushUnique = (item: QuickOpenItem) => {
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    items.push(item);
  };

  // 0. Delivered architecture modules + companion modules (deduplicated by moduleId).
  for (const moduleId of DELIVERED_ARCH_MODULES) {
    const meta = ARCH_MODULE_META[moduleId];
    const configState = moduleConfigurationState(
      moduleId,
      projection,
      linProjection,
      linProjectionStatus,
      undefined,
      inspection,
    );
    pushUnique({
      kind: 'module',
      id: `module:${moduleId}`,
      moduleId,
      title: moduleId,
      subtitleKey: meta?.layerKey ?? 'editor.arch.layer.bsw',
      configState,
      badge: moduleId,
      roleClass: meta?.roleClass ?? '',
      searchText: [moduleId, ...(meta?.aliases ?? [])].filter(Boolean).join(' '),
    });
  }
  for (const moduleId of COMPANION_ARCH_MODULES) {
    const meta = COMPANION_ARCH_MODULE_META[moduleId];
    const configState = moduleConfigurationState(
      moduleId,
      projection,
      linProjection,
      linProjectionStatus,
      undefined,
      inspection,
    );
    pushUnique({
      kind: 'module',
      id: `module:${moduleId}`,
      moduleId,
      title: moduleId,
      subtitleKey: meta.layerKey,
      configState,
      badge: moduleId,
      roleClass: meta.roleClass,
      searchText: [moduleId, ...meta.aliases].filter(Boolean).join(' '),
    });
  }

  // 0b. LIN channels, schedule tables & frames (deduplicated by full channel/item path).
  for (const ch of linProjection?.channels ?? []) {
    const chBadge = ch.linChannelId !== null ? `LIN #${ch.linChannelId}` : 'LIN';
    const baudText = ch.baudrate ? `${ch.baudrate} bps` : null;
    const chSubParts = [
      ch.role !== 'UNKNOWN' ? ch.role : null,
      baudText,
      ch.linIfChannelPath,
    ].filter(Boolean);
    pushUnique({
      kind: 'lin-channel',
      id: `lin-channel:${ch.linIfChannelPath}`,
      linChannelPath: ch.linIfChannelPath,
      channelId: ch.linChannelId,
      title: ch.shortName,
      subtitle: chSubParts.join(' · '),
      badge: chBadge,
      searchText: [
        ch.shortName,
        ch.channelKey,
        ch.linIfChannelPath,
        ch.linChannelPath ?? '',
        ch.linSmChannelPath ?? '',
        ch.linTrcvChannelPath ?? '',
        ch.linChannelId !== null ? `#${ch.linChannelId} ${ch.linChannelId}` : '',
        'LIN',
        'LinIf',
        'channel',
        '通道',
      ]
        .filter(Boolean)
        .join(' '),
    });
    for (const table of ch.schedules) {
      pushUnique({
        kind: 'lin-schedule',
        id: `lin-schedule:${ch.linIfChannelPath}:${table.path}`,
        linChannelPath: ch.linIfChannelPath,
        linSchedulePath: table.path,
        channelName: ch.shortName,
        title: table.shortName,
        subtitle: `${ch.shortName} · ${table.path}`,
        badge: table.handle !== null ? `#${table.handle}` : 'Schedule',
        searchText: [
          table.shortName,
          table.path,
          ch.shortName,
          ch.linIfChannelPath,
          table.handle !== null ? `#${table.handle} ${table.handle}` : '',
          'LIN',
          'LinSM',
          'schedule',
          '调度表',
        ]
          .filter(Boolean)
          .join(' '),
      });
    }
  }
  for (const ch of linProjection?.channels ?? []) {
    for (const frame of ch.frames) {
      const frameIdHex = frame.frameId !== null ? formatLinHexByte(frame.frameId) : null;
      const pidHex = frame.pid !== null ? formatLinHexByte(frame.pid) : null;
      const badge =
        frameIdHex && pidHex
          ? `${frameIdHex} · PID ${pidHex}`
          : frameIdHex
            ? frameIdHex
            : pidHex
              ? `PID ${pidHex}`
              : 'LIN';
      const publisher = frame.publisherNode?.trim() || null;
      const frameSubParts = [
        ch.shortName,
        frame.direction || null,
        frame.length !== null ? `${frame.length}B` : null,
        publisher,
      ].filter(Boolean);
      pushUnique({
        kind: 'lin-frame',
        id: `lin-frame:${ch.linIfChannelPath}:${frame.path}`,
        linChannelPath: ch.linIfChannelPath,
        linFramePath: frame.path,
        channelName: ch.shortName,
        title: frame.shortName,
        subtitle: frameSubParts.join(' · '),
        badge,
        direction: frame.direction,
        searchText: [
          frame.shortName,
          frame.path,
          ch.shortName,
          ch.linIfChannelPath,
          frameIdHex ?? '',
          frameIdHex ? frameIdHex.slice(2) : '',
          frame.frameId !== null ? frame.frameId.toString(16) : '',
          frame.frameId !== null ? String(frame.frameId) : '',
          pidHex ? `PID ${pidHex} ${pidHex} ${pidHex.slice(2)}` : '',
          frame.pid !== null ? frame.pid.toString(16) : '',
          frame.pid !== null ? String(frame.pid) : '',
          frame.direction,
          publisher ?? '',
          frame.pduRef ?? '',
          frame.frameType,
          'LIN',
          'LinIf',
          'frame',
          '帧',
        ]
          .filter(Boolean)
          .join(' '),
      });
    }
  }

  // 1. CAN frames & signals (jump to CommunicationView with exact commFocus).
  const comm = buildCommunicationModel(projection, inspection, changes, emptyMarks, savedValues);
  const channelNames = new Map(comm.channels.map((ch) => [ch.id, ch.name]));
  for (const frame of comm.frames) {
    const channelName = channelNames.get(frame.channelId) ?? frame.channelId;
    const hexBare = frame.canIdDisplay.replace(/^0x/i, '');
    pushUnique({
      kind: 'can-frame',
      id: `can-frame:${frame.channelId}:${frame.id}`,
      channelId: frame.channelId,
      channelName,
      frameId: frame.id,
      title: frame.name,
      subtitle: `${channelName} · ${frame.direction} · ${frame.isFd ? 'CAN FD' : 'CAN'} ${frame.dlc}B`,
      badge: frame.canIdDisplay,
      direction: frame.direction,
      searchText: [
        frame.name,
        channelName,
        frame.channelId,
        frame.canIdDisplay,
        hexBare,
        frame.canIdRaw,
        frame.direction,
        frame.isFd ? 'CAN FD' : 'CAN Classic',
      ]
        .filter(Boolean)
        .join(' '),
    });
    for (const signal of frame.signals) {
      pushUnique({
        kind: 'can-signal',
        id: `can-signal:${frame.channelId}:${frame.id}:${signal.id}`,
        channelId: frame.channelId,
        channelName,
        frameId: frame.id,
        signalId: signal.id,
        title: signal.name,
        subtitle: `${channelName} · ${frame.name} · bit ${signal.startBit} (${signal.bitLength}b)`,
        badge: frame.canIdDisplay,
        searchText: [
          signal.name,
          frame.name,
          channelName,
          frame.channelId,
          frame.canIdDisplay,
          hexBare,
          frame.canIdRaw,
          signal.port ?? '',
          signal.comSignalPath ?? '',
        ]
          .filter(Boolean)
          .join(' '),
      });
    }
  }

  // 2. Configured diagnostic entities (DIDs, DTC/Dem events, 0x31 routines, 0x27 security levels).
  const diag = buildDiagnosticsModel(projection, inspection, changes);
  for (const did of diag.dids) {
    const hexBare = did.hexDisplay.replace(/^0x/i, '');
    const dec = did.rawIdentifier ? formatDecIdentifier(did.rawIdentifier) : '';
    const decClean = dec && dec !== '—' ? dec : '';
    const dataLabels: string[] = [];
    for (const binding of did.bindings) {
      if (
        binding.targetName &&
        binding.targetName !== '—' &&
        !dataLabels.includes(binding.targetName)
      ) {
        dataLabels.push(binding.targetName);
      }
      if (binding.name && binding.name !== '—' && !dataLabels.includes(binding.name)) {
        dataLabels.push(binding.name);
      }
    }
    const accessShort =
      did.readable && did.writable ? '0x22 / 0x2E' : did.writable ? '0x2E' : '0x22';
    const subtitleParts = [
      accessShort,
      did.totalBytes !== null ? `${did.totalBytes} B` : null,
      dataLabels.length ? dataLabels.slice(0, 2).join(', ') : null,
    ].filter(Boolean);
    items.push({
      kind: 'diag-did',
      id: `diag-did:${did.id}`,
      didId: did.id,
      title: did.name,
      subtitle: subtitleParts.join(' · '),
      badge: did.hexDisplay,
      searchText: [
        did.name,
        did.hexDisplay,
        hexBare,
        did.rawIdentifier,
        decClean,
        'DID',
        '0x22',
        did.writable ? '0x2E' : '',
        ...dataLabels,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }
  for (const ev of diag.dem.events) {
    const hasDtc = Boolean(ev.dtcHex && ev.dtcHex !== '—');
    const dtcBare = hasDtc ? ev.dtcHex.replace(/^0x/i, '') : '';
    const dec = ev.dtcRaw ? formatDecIdentifier(ev.dtcRaw) : '';
    const decClean = dec && dec !== '—' ? dec : '';
    const subtitleParts = [
      '0x19 / Dem',
      ev.eventId !== null ? `#${ev.eventId}` : null,
      ev.cycleLabel && ev.cycleLabel !== '—' ? ev.cycleLabel : null,
    ].filter(Boolean);
    items.push({
      kind: 'diag-dtc',
      id: `diag-dtc:${ev.id}`,
      eventId: ev.id,
      title: ev.name,
      subtitle: subtitleParts.join(' · '),
      badge: hasDtc ? ev.dtcHex : ev.eventId !== null ? `#${ev.eventId}` : 'Dem',
      searchText: [
        ev.name,
        hasDtc ? ev.dtcHex : '',
        dtcBare,
        ev.dtcRaw,
        decClean,
        ev.eventId !== null ? `#${ev.eventId} Event ${ev.eventId}` : '',
        'DTC',
        'Dem',
        '0x19',
      ]
        .filter(Boolean)
        .join(' '),
    });
  }
  for (const rtn of diag.routines) {
    const hexBare = rtn.hexDisplay.replace(/^0x/i, '');
    const dec = rtn.rawIdentifier ? formatDecIdentifier(rtn.rawIdentifier) : '';
    const decClean = dec && dec !== '—' ? dec : '';
    const subList = [
      rtn.supportsStart ? 'Start' : null,
      rtn.supportsStop ? 'Stop' : null,
      rtn.supportsResults ? 'Result' : null,
    ].filter(Boolean);
    const subtitleParts = [
      '0x31',
      subList.length ? subList.join(' / ') : null,
      rtn.sessionsText || null,
    ].filter(Boolean);
    items.push({
      kind: 'diag-routine',
      id: `diag-routine:${rtn.id}`,
      routineId: rtn.id,
      title: rtn.name,
      subtitle: subtitleParts.join(' · '),
      badge: rtn.hexDisplay,
      searchText: [
        rtn.name,
        rtn.hexDisplay,
        hexBare,
        rtn.rawIdentifier,
        decClean,
        'Routine',
        'RID',
        '0x31',
        ...subList,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }
  for (const row of diag.securityRows) {
    const subtitleParts = [
      '0x27',
      `${row.seedSubFnHex}/${row.keySubFnHex}`,
      row.seedSize !== null && row.keySize !== null ? `${row.seedSize}B/${row.keySize}B` : null,
    ].filter(Boolean);
    items.push({
      kind: 'diag-security',
      id: `diag-security:${row.id}`,
      securityRowId: row.id,
      title: row.name,
      subtitle: subtitleParts.join(' · '),
      badge: `L${row.level}`,
      searchText: [
        row.name,
        `L${row.level}`,
        `Level ${row.level}`,
        `Level${row.level}`,
        row.seedSubFnHex,
        row.keySubFnHex,
        'Security',
        '0x27',
        row.callbackSummary,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }
  for (const blk of diag.nvm.blocks) {
    const mgmtShort = blk.managementType === 'NVM_BLOCK_REDUNDANT' ? 'REDUNDANT' : 'NATIVE';
    const subtitleParts = [
      'NvM / Fee',
      mgmtShort,
      blk.length !== null ? `${blk.length} B` : null,
      blk.crcType || null,
    ].filter(Boolean);
    items.push({
      kind: 'diag-nvm',
      id: `diag-nvm:${blk.id}`,
      blockObjectId: blk.objectId,
      blockId: blk.blockId,
      title: blk.name,
      subtitle: subtitleParts.join(' · '),
      badge: blk.blockId !== null ? `#${blk.blockId}` : 'NvM',
      searchText: [
        blk.name,
        blk.blockId !== null ? `#${blk.blockId} Block ${blk.blockId} ${blk.blockId}` : '',
        'NvM',
        'Fee',
        'Block',
        mgmtShort,
        blk.managementType,
        blk.crcType,
        blk.consumerLabel,
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 3. ECUC & AUTOSAR objects (skip AR-PACKAGE since grouped tree does not render packages).
  for (const obj of projection.objects) {
    if (obj.kind === 'AR-PACKAGE') continue;
    const title = moduleLabel(obj);
    const mod = moduleName(obj);
    const badge = mod ?? (obj.kind === 'ECUC-CONTAINER-VALUE' ? 'ECUC' : obj.kind);
    pushUnique({
      kind: 'object',
      id: `object:${obj.objectId}`,
      objectId: obj.objectId,
      title,
      subtitle: obj.path,
      badge,
      roleClass: objectRoleClass(obj) ?? '',
      searchText: [title, obj.shortName, mod ?? '', obj.path, obj.kind, obj.definitionId ?? '']
        .filter(Boolean)
        .join(' '),
    });
  }

  // 4. Project ARXML/source files.
  for (const src of projection.sources) {
    const fileName = labelFromPath(src.path);
    const cleanPath = displayPath(src.path);
    pushUnique({
      kind: 'source',
      id: `source:${src.sourceId}`,
      sourceId: src.sourceId,
      title: fileName,
      subtitle: cleanPath,
      readonly: src.readonly,
      searchText: [fileName, cleanPath, src.path].filter(Boolean).join(' '),
    });
  }

  return items;
}

/** Filters and ranks Quick Open items into module, LIN, CAN, diagnostic, ECUC object, and source file groups. */
export function filterQuickOpenItems(
  items: readonly QuickOpenItem[],
  query: string,
  limitPerGroup = 18,
): GroupedQuickOpenResults {
  const moduleHits: {
    item: Extract<QuickOpenItem, { kind: 'module' }>;
    score: number;
    exactTitle: boolean;
  }[] = [];
  const linHits: {
    item: Extract<QuickOpenItem, { kind: 'lin-channel' | 'lin-frame' | 'lin-schedule' }>;
    score: number;
    exactTitle: boolean;
  }[] = [];
  const canHits: {
    item: Extract<QuickOpenItem, { kind: 'can-frame' | 'can-signal' }>;
    score: number;
    exactTitle: boolean;
  }[] = [];
  const diagHits: { item: QuickOpenDiagnosticItem; score: number; exactTitle: boolean }[] = [];
  const objectHits: {
    item: Extract<QuickOpenItem, { kind: 'object' }>;
    score: number;
    exactTitle: boolean;
  }[] = [];
  const sourceHits: {
    item: Extract<QuickOpenItem, { kind: 'source' }>;
    score: number;
    exactTitle: boolean;
  }[] = [];

  const trimmed = query.trim();
  const normalizedQuery = trimmed.toLocaleLowerCase();
  const tokens = trimmed ? normalizedQuery.split(/\s+/).filter(Boolean) : [];
  const hasQuery = tokens.length > 0;

  for (const item of items) {
    let score = 0;
    let exactTitle = false;
    if (hasQuery) {
      const { titleLower, searchLower } = loweredQuickOpen(item);
      exactTitle = titleLower === normalizedQuery;
      let matched = true;
      for (const token of tokens) {
        const titleHit = fuzzyTokenScoreLower(token, item.title, titleLower);
        const fullHit = fuzzyTokenScoreLower(token, item.searchText, searchLower);
        if (titleHit === null && fullHit === null) {
          matched = false;
          break;
        }
        score += (titleHit ?? 0) * 2 + (fullHit ?? 0);
      }
      if (!matched) continue;
    } else if (item.kind === 'module' && moduleHits.length >= limitPerGroup) {
      continue;
    } else if (
      (item.kind === 'lin-channel' || item.kind === 'lin-frame' || item.kind === 'lin-schedule') &&
      linHits.length >= limitPerGroup
    ) {
      continue;
    } else if (
      (item.kind === 'can-frame' || item.kind === 'can-signal') &&
      canHits.length >= limitPerGroup
    ) {
      continue;
    } else if (item.kind === 'object' && objectHits.length >= limitPerGroup) {
      continue;
    } else if (item.kind === 'source' && sourceHits.length >= limitPerGroup) {
      continue;
    }

    if (item.kind === 'module') {
      moduleHits.push({ item, score, exactTitle });
    } else if (
      item.kind === 'lin-channel' ||
      item.kind === 'lin-frame' ||
      item.kind === 'lin-schedule'
    ) {
      linHits.push({ item, score, exactTitle });
    } else if (item.kind === 'can-frame' || item.kind === 'can-signal') {
      canHits.push({ item, score, exactTitle });
    } else if (
      item.kind === 'diag-did' ||
      item.kind === 'diag-dtc' ||
      item.kind === 'diag-routine' ||
      item.kind === 'diag-security' ||
      item.kind === 'diag-nvm'
    ) {
      diagHits.push({ item, score, exactTitle });
    } else if (item.kind === 'object') {
      objectHits.push({ item, score, exactTitle });
    } else {
      sourceHits.push({ item, score, exactTitle });
    }
  }

  const byRank = <T extends QuickOpenItem>(
    left: { item: T; score: number; exactTitle: boolean },
    right: { item: T; score: number; exactTitle: boolean },
  ) =>
    Number(right.exactTitle) - Number(left.exactTitle) ||
    right.score - left.score ||
    left.item.title.length - right.item.title.length ||
    left.item.title.localeCompare(right.item.title);

  if (hasQuery) {
    moduleHits.sort(byRank);
    linHits.sort(byRank);
    canHits.sort(byRank);
    diagHits.sort(byRank);
    objectHits.sort(byRank);
    sourceHits.sort(byRank);
  }

  return {
    modules: moduleHits.slice(0, limitPerGroup).map((hit) => hit.item),
    lin: linHits.slice(0, limitPerGroup).map((hit) => hit.item),
    can: canHits.slice(0, limitPerGroup).map((hit) => hit.item),
    diagnostics: diagHits.slice(0, limitPerGroup).map((hit) => hit.item),
    objects: objectHits.slice(0, limitPerGroup).map((hit) => hit.item),
    sources: sourceHits.slice(0, limitPerGroup).map((hit) => hit.item),
  };
}

/** Filters workbench commands with the same fuzzy scorer (preserving order when empty). */
export function filterCommands(
  commands: readonly Command[],
  query: string,
  resolveText: (value: Text) => string,
): Command[] {
  const trimmed = query.trim();
  if (!trimmed) return [...commands];
  const scored: { command: Command; score: number; index: number }[] = [];
  commands.forEach((command, index) => {
    const label = resolveText(command.label);
    const search = [label, command.shortcut ?? '', command.id].join(' ');
    const score = fuzzyScore(trimmed, label, search);
    if (score !== null) scored.push({ command, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.command);
}
