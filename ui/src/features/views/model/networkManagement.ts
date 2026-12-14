import type {
  ConfigurationChange,
  FieldDescriptor,
  IntegrationInspection,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import { moduleName } from '../../project/projectGroups';
import { parseCanIfIdType } from '../../../shared/canIdType';
import { formatHexIdentifier, parseNonNegativeInt } from '../bitLayout';
import type { CommunicationModel } from './communication';
import type { DiagnosticsModel } from './diagnostics';
import {
  effectiveFieldLexeme,
  findStagedChange,
  getField,
  getFieldOnDescendant,
  indexProjection,
  sameArrayOrBothEmpty,
  shortDefName,
} from './shared';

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

type NmCacheEntry = {
  inspection: IntegrationInspection | null;
  changes: readonly ConfigurationChange[];
  comm: CommunicationModel;
  diag: DiagnosticsModel;
  result: NetworkManagementModel;
};

const networkManagementModelCache = new WeakMap<ProjectProjection, NmCacheEntry>();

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
  const cached = networkManagementModelCache.get(projection);
  if (
    cached &&
    cached.inspection === inspection &&
    sameArrayOrBothEmpty(cached.changes, changes) &&
    cached.comm === comm &&
    cached.diag === diag
  ) {
    return cached.result;
  }
  const result = computeNetworkManagementModel(projection, inspection, changes, comm, diag);
  networkManagementModelCache.set(projection, {
    inspection,
    changes,
    comm,
    diag,
    result,
  });
  return result;
}

function computeNetworkManagementModel(
  projection: ProjectProjection,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  comm: CommunicationModel,
  diag: DiagnosticsModel,
): NetworkManagementModel {
  const plan = inspection?.description ?? null;
  const hasPersistence = Boolean(diag.nvm.available || diag.nvm.feeObjectId || plan?.persistence);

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
