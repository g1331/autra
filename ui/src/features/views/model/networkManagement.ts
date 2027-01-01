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
import { collectCanChannels } from './canChannels';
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

export const OSEK_NM_DEFINITION_PREFIX = '/AUTOSAR_Autra/EcucDefs/OsekNm';

export function isAuthenticOsekNmDefinition(definitionId: string | null | undefined): boolean {
  return (
    definitionId === OSEK_NM_DEFINITION_PREFIX ||
    Boolean(definitionId?.startsWith(`${OSEK_NM_DEFINITION_PREFIX}/`))
  );
}

export function hasConfiguredOsekNm(projection: ProjectProjection | null): boolean {
  if (!projection) return false;
  return projection.objects.some(
    (obj) =>
      shortDefName(obj.definitionId) === 'OsekNmChannelConfig' &&
      isAuthenticOsekNmDefinition(obj.definitionId),
  );
}

export function resolveOsekNmTargetChannelId(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null = null,
  changes: readonly ConfigurationChange[] = [],
  nmOverride?: NetworkManagementModel | null,
): string | undefined {
  if (nmOverride) {
    return nmOverride.channels.find((ch) => Boolean(ch.osekNm))?.channelId;
  }
  if (!projection) return undefined;
  const lookup = indexProjection(projection);
  const osekCh = projection.objects.find(
    (obj) =>
      shortDefName(obj.definitionId) === 'OsekNmChannelConfig' &&
      isAuthenticOsekNmDefinition(obj.definitionId),
  );
  if (!osekCh) return undefined;
  const comMTargetId = lookup.referencesByObject
    .get(osekCh.objectId)
    ?.get('OsekNmComMNetworkHandleRef')?.[0];
  if (!comMTargetId) return undefined;

  for (const net of projection.objects) {
    if (shortDefName(net.definitionId) !== 'CanSMManagerNetwork') continue;
    const refComM = lookup.referencesByObject
      .get(net.objectId)
      ?.get('CanSMComMNetworkHandleRef')?.[0];
    if (refComM !== comMTargetId) continue;
    const kids = lookup.childrenByParent.get(net.objectId) ?? [];
    const ctrlKid = kids.find((k) => shortDefName(k.definitionId) === 'CanSMController');
    const canIfCtrlId = ctrlKid
      ? lookup.referencesByObject.get(ctrlKid.objectId)?.get('CanSMControllerId')?.[0]
      : undefined;
    const canCtrlId = canIfCtrlId
      ? lookup.referencesByObject.get(canIfCtrlId)?.get('CanIfCtrlCanCtrlRef')?.[0]
      : undefined;
    const ctrlShort =
      (canCtrlId ? lookup.objectById.get(canCtrlId)?.shortName : null) ??
      (canIfCtrlId ? lookup.objectById.get(canIfCtrlId)?.shortName : null) ??
      null;
    if (ctrlShort) return ctrlShort;
  }

  const plan = inspection?.description ?? null;
  for (const modeCh of plan?.modeRuntime?.channels ?? []) {
    const comMObj = lookup.objectByPath.get(modeCh.channel);
    if (comMObj?.objectId !== comMTargetId) continue;
    const canIfCtrlObj = lookup.objectByPath.get(modeCh.canIfController);
    const canCtrlId = canIfCtrlObj
      ? lookup.referencesByObject.get(canIfCtrlObj.objectId)?.get('CanIfCtrlCanCtrlRef')?.[0]
      : undefined;
    const ctrlShort =
      (canCtrlId ? lookup.objectById.get(canCtrlId)?.shortName : null) ??
      canIfCtrlObj?.shortName ??
      null;
    if (ctrlShort) return ctrlShort;
  }

  const comMChannels = projection.objects.filter(
    (obj) => shortDefName(obj.definitionId) === 'ComMChannel',
  );
  const comMIdx = comMChannels.findIndex((obj) => obj.objectId === comMTargetId);
  if (comMIdx >= 0) {
    const { channelMap } = collectCanChannels(projection, plan, lookup, changes);
    const ids = [...channelMap.keys()];
    if (ids[comMIdx]) return ids[comMIdx];
  }
  return undefined;
}

export type CommOsekNmRxFilterIssue =
  | 'none'
  | 'missing'
  | 'range_bounds'
  | 'base_mismatch'
  | 'span_exceeded'
  | 'node_offset_exceeded'
  | 'mask_invalid';

export type CommBusNmKind = 'CanNm' | 'OsekNm' | 'None';

export type CommNmBindingStatus =
  'bound_cannm' | 'bound_oseknm' | 'unbound' | 'missing' | 'conflict';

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

export type CommOsekNmChannelView = {
  objectId: string;
  name: string;
  txMaxCanId: number;
  rxMaxCanId: number;
  frameTypeMismatch: boolean;
  baseIdRaw: string;
  baseIdValue: number | null;
  baseIdDisplay: string;
  baseIdField: FieldDescriptor | null;
  baseIdOutOfRange: boolean;
  nodeIdRaw: string;
  nodeIdValue: number | null;
  nodeIdDisplay: string;
  nodeIdField: FieldDescriptor | null;
  nodeIdOutOfRange: boolean;
  computedTxCanId: number | null;
  computedTxCanIdDisplay: string;
  txCanIdOutOfRange: boolean;
  txCanIdRaw: string;
  txCanIdValue: number | null;
  txCanIdDisplay: string;
  txCanIdField: FieldDescriptor | null;
  txExtended: boolean;
  txCanIdMismatch: boolean;
  txPduIdRaw: string;
  rxPduIdRaw: string;
  rxCanIfObjectId: string | null;
  rxRangeObjectId: string | null;
  rxFilterKind: 'range' | 'mask' | 'none';
  rxFilterDisplay: string;
  rxFilterLower: number | null;
  rxFilterUpper: number | null;
  rxFilterMask: number | null;
  rxFilterMaxOffset: number | null;
  rxFilterIssue: CommOsekNmRxFilterIssue;
  rxMetaDataVerified: boolean;
  rxExtended: boolean;
  tTypRaw: string;
  tTypMs: number | null;
  tTypField: FieldDescriptor | null;
  tMaxRaw: string;
  tMaxMs: number | null;
  tMaxField: FieldDescriptor | null;
  tErrorRaw: string;
  tErrorMs: number | null;
  tErrorField: FieldDescriptor | null;
  tWaitBusSleepRaw: string;
  tWaitBusSleepMs: number | null;
  tWaitBusSleepField: FieldDescriptor | null;
  genericShutdownRaw: string;
  genericShutdownMs: number | null;
  genericShutdownField: FieldDescriptor | null;
  shutdownMismatch: boolean;
  rxLimitRaw: string;
  rxLimitValue: number | null;
  rxLimitField: FieldDescriptor | null;
  rxLimitInvalid: boolean;
  txLimitRaw: string;
  txLimitValue: number | null;
  txLimitField: FieldDescriptor | null;
  txLimitInvalid: boolean;
  userDataInitRaw: string;
  userDataInitValue: number | null;
  userDataInitDisplay: string;
  userDataInitField: FieldDescriptor | null;
  userDataInitInvalid: boolean;
  passiveMode: boolean;
  passiveField: FieldDescriptor | null;
  userDataEnabled: boolean;
  userDataField: FieldDescriptor | null;
  comControlEnabled: boolean;
  timingInvalid: boolean;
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
  busNmType: CommBusNmKind;
  nmBindingStatus: CommNmBindingStatus;
  nmVariant: 'FULL' | 'PASSIVE' | 'NONE';
  nmChannelObjectId: string | null;
  nmBusTypeObjectId: string | null;
  nmStandardBusTypeRaw: string | null;
  nmGenericPrefixRaw: string | null;
  nmGenericShutdownRaw: string | null;
  nmGenericShutdownMs: number | null;
  nmGenericShutdownField: FieldDescriptor | null;
  comMChannelId: number | null;
  comMChannelName: string | null;
  comMChannelObjectId: string | null;
  canNm: CommCanNmChannelView | null;
  osekNm: CommOsekNmChannelView | null;
  canSm: CommCanSmChannelView | null;
};

export type NetworkManagementModel = {
  hasCanNm: boolean;
  hasOsekNm: boolean;
  hasCanSm: boolean;
  hasComM: boolean;
  hasPersistence: boolean;
  canNmCount: number;
  osekNmCount: number;
  canSmCount: number;
  comMCount: number;
  canNmObjectId: string | null;
  osekNmObjectId: string | null;
  globalConfigObjectId: string | null;
  osekGlobalConfigObjectId: string | null;
  canSmObjectId: string | null;
  comMObjectId: string | null;
  globalPassiveMode: boolean;
  globalPassiveField: FieldDescriptor | null;
  osekGlobalPassiveMode: boolean;
  osekGlobalPassiveField: FieldDescriptor | null;
  osekGlobalUserDataEnabled: boolean;
  osekGlobalUserDataField: FieldDescriptor | null;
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

function parseSignedIntLexeme(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^-?0x[0-9a-f]+$/i.test(trimmed)) {
    const neg = trimmed.startsWith('-');
    const parsed = Number.parseInt(neg ? trimmed.slice(3) : trimmed.slice(2), 16);
    if (!Number.isSafeInteger(parsed)) return null;
    return neg ? -parsed : parsed;
  }
  if (/^-?\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function collectDescendantsByDef(
  childrenByParent: ReadonlyMap<string, ObjectProjection[]>,
  rootId: string,
  defName: string,
): ObjectProjection[] {
  const result: ObjectProjection[] = [];
  const queue = [...(childrenByParent.get(rootId) ?? [])];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (shortDefName(current.definitionId) === defName) {
      result.push(current);
    }
    const kids = childrenByParent.get(current.objectId);
    if (kids?.length) queue.push(...kids);
  }
  return result;
}

function findDescendantByDef(
  childrenByParent: ReadonlyMap<string, ObjectProjection[]>,
  rootId: string,
  defName: string,
): ObjectProjection | null {
  return collectDescendantsByDef(childrenByParent, rootId, defName)[0] ?? null;
}

type NmCacheEntry = {
  inspection: IntegrationInspection | null;
  changes: readonly ConfigurationChange[];
  comm: CommunicationModel;
  diag: DiagnosticsModel | null;
  result: NetworkManagementModel;
};

const networkManagementModelCache = new WeakMap<ProjectProjection, NmCacheEntry>();

export function buildNetworkManagementModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
  comm: CommunicationModel,
  diag: DiagnosticsModel | null,
): NetworkManagementModel {
  const plan = inspection?.description ?? null;
  const hasPersistence = Boolean(diag?.nvm.available || diag?.nvm.feeObjectId || plan?.persistence);
  if (!projection) {
    return {
      hasCanNm: false,
      hasOsekNm: false,
      hasCanSm: false,
      hasComM: Boolean(plan?.modeRuntime?.channels?.length),
      hasPersistence,
      canNmCount: 0,
      osekNmCount: 0,
      canSmCount: 0,
      comMCount: plan?.modeRuntime?.channels?.length ?? 0,
      canNmObjectId: null,
      osekNmObjectId: null,
      globalConfigObjectId: null,
      osekGlobalConfigObjectId: null,
      canSmObjectId: null,
      comMObjectId: null,
      globalPassiveMode: false,
      globalPassiveField: null,
      osekGlobalPassiveMode: false,
      osekGlobalPassiveField: null,
      osekGlobalUserDataEnabled: false,
      osekGlobalUserDataField: null,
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
  diag: DiagnosticsModel | null,
): NetworkManagementModel {
  const plan = inspection?.description ?? null;
  const hasPersistence = Boolean(diag?.nvm.available || diag?.nvm.feeObjectId || plan?.persistence);

  const lookup = indexProjection(projection);
  const findModule = (name: string) =>
    projection.objects.find(
      (obj) =>
        obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
        (moduleName(obj) === name || obj.shortName === name),
    );
  const canNmModule = findModule('CanNm');
  const osekNmModule = projection.objects.find(
    (obj) =>
      obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
      obj.definitionId === OSEK_NM_DEFINITION_PREFIX,
  );
  const canSmModule = findModule('CanSM');
  const comMModule = findModule('ComM');

  const canIfMetaDataSupport = projection.objects
    .filter((obj) => shortDefName(obj.definitionId) === 'CanIfPublicCfg')
    .some((obj) =>
      parseBoolLexeme(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'CanIfMetaDataSupport'), changes),
      ),
    );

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

  const osekGlobalConfigs = projection.objects.filter(
    (obj) =>
      shortDefName(obj.definitionId) === 'OsekNmGlobalConfig' &&
      isAuthenticOsekNmDefinition(obj.definitionId),
  );
  const osekGlobalObjId = osekGlobalConfigs[0]?.objectId ?? null;
  const osekGlobalPassiveField = osekGlobalObjId
    ? getField(lookup, osekGlobalObjId, 'OsekNmPassiveModeEnabled')
    : null;
  const osekGlobalPassiveMode = osekGlobalPassiveField
    ? parseBoolLexeme(effectiveFieldLexeme(osekGlobalPassiveField, changes))
    : false;
  const osekGlobalUserDataField = osekGlobalObjId
    ? getField(lookup, osekGlobalObjId, 'OsekNmUserDataEnabled')
    : null;
  const osekGlobalUserDataEnabled = osekGlobalUserDataField
    ? parseBoolLexeme(effectiveFieldLexeme(osekGlobalUserDataField, changes))
    : false;
  const osekGlobalComControlField = osekGlobalObjId
    ? getField(lookup, osekGlobalObjId, 'OsekNmComControlEnabled')
    : null;
  const osekGlobalComControlEnabled = osekGlobalComControlField
    ? parseBoolLexeme(effectiveFieldLexeme(osekGlobalComControlField, changes))
    : false;

  // Inspect R24-11 NmChannelConfig -> NmStandardBusNmConfig / NmGenericBusNmConfig
  const nmBindingByComMId = new Map<
    string,
    {
      nmChannelObjectId: string;
      nmBusTypeObjectId: string | null;
      hasAnyBusTypeConfig: boolean;
      hasMultipleBusTypeConfigs: boolean;
      standardBusType: string | null;
      genericPrefix: string | null;
      genericShutdownRaw: string | null;
      genericShutdownMs: number | null;
      genericShutdownField: FieldDescriptor | null;
    }
  >();
  for (const nmCh of projection.objects) {
    if (shortDefName(nmCh.definitionId) !== 'NmChannelConfig') continue;
    const comMTargetId = lookup.referencesByObject.get(nmCh.objectId)?.get('NmComMChannelRef')?.[0];
    if (!comMTargetId) continue;
    const stdCfgs = collectDescendantsByDef(
      lookup.childrenByParent,
      nmCh.objectId,
      'NmStandardBusNmConfig',
    );
    const genCfgs = collectDescendantsByDef(
      lookup.childrenByParent,
      nmCh.objectId,
      'NmGenericBusNmConfig',
    );
    const stdCfg = stdCfgs[0] ?? null;
    const genCfg = genCfgs[0] ?? null;
    const hasAnyBusTypeConfig = stdCfgs.length > 0 || genCfgs.length > 0;
    const hasMultipleBusTypeConfigs = stdCfgs.length + genCfgs.length > 1;
    const standardBusType = stdCfg
      ? effectiveFieldLexeme(
          getField(lookup, stdCfg.objectId, 'NmStandardBusType'),
          changes,
        ).trim() || null
      : null;
    const genericPrefix = genCfg
      ? effectiveFieldLexeme(
          getField(lookup, genCfg.objectId, 'NmGenericBusNmPrefix'),
          changes,
        ).trim() || null
      : null;
    const genericShutdownField = genCfg
      ? getField(lookup, genCfg.objectId, 'NmGenericBusNmShutdownTime')
      : null;
    const genericShutdownRaw = genericShutdownField
      ? effectiveFieldLexeme(genericShutdownField, changes)
      : null;
    nmBindingByComMId.set(comMTargetId, {
      nmChannelObjectId: nmCh.objectId,
      nmBusTypeObjectId: genCfg?.objectId ?? stdCfg?.objectId ?? null,
      hasAnyBusTypeConfig,
      hasMultipleBusTypeConfigs,
      standardBusType,
      genericPrefix,
      genericShutdownRaw,
      genericShutdownMs: parseSecondsToMs(genericShutdownRaw),
      genericShutdownField,
    });
  }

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
      ? diag?.dem.events.find((ev) => ev.objectId === demEventTargetId)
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

  // Inspect OsekNm channels strictly under /AUTOSAR_Autra/EcucDefs/OsekNm
  const osekNmByComMId = new Map<string, CommOsekNmChannelView>();
  const osekNmChannels = projection.objects.filter(
    (obj) =>
      shortDefName(obj.definitionId) === 'OsekNmChannelConfig' &&
      isAuthenticOsekNmDefinition(obj.definitionId),
  );
  for (const osekObj of osekNmChannels) {
    const comMTargetId = lookup.referencesByObject
      .get(osekObj.objectId)
      ?.get('OsekNmComMNetworkHandleRef')?.[0];
    const baseIdField = getField(lookup, osekObj.objectId, 'OsekNmBaseId');
    const nodeIdField = getField(lookup, osekObj.objectId, 'OsekNmNodeId');
    const tTypField = getField(lookup, osekObj.objectId, 'OsekNmTypTime');
    const tMaxField = getField(lookup, osekObj.objectId, 'OsekNmMaxTime');
    const tErrorField = getField(lookup, osekObj.objectId, 'OsekNmErrorTime');
    const tWaitBusSleepField = getField(lookup, osekObj.objectId, 'OsekNmWaitBusSleepTime');
    const rxLimitField = getField(lookup, osekObj.objectId, 'OsekNmRxLimit');
    const txLimitField = getField(lookup, osekObj.objectId, 'OsekNmTxLimit');
    const userDataInitField = getField(lookup, osekObj.objectId, 'OsekNmUserDataInitValue');

    const baseIdRaw = effectiveFieldLexeme(baseIdField, changes);
    const nodeIdRaw = effectiveFieldLexeme(nodeIdField, changes);
    const tTypRaw = effectiveFieldLexeme(tTypField, changes);
    const tMaxRaw = effectiveFieldLexeme(tMaxField, changes);
    const tErrorRaw = effectiveFieldLexeme(tErrorField, changes);
    const tWaitBusSleepRaw = effectiveFieldLexeme(tWaitBusSleepField, changes);
    const rxLimitExplicit = effectiveFieldLexeme(rxLimitField, changes);
    const rxLimitStaged = Boolean(rxLimitField && findStagedChange(changes, rxLimitField.fieldId));
    const rxLimitRaw = rxLimitExplicit || (rxLimitStaged ? '' : '4');
    const txLimitExplicit = effectiveFieldLexeme(txLimitField, changes);
    const txLimitStaged = Boolean(txLimitField && findStagedChange(changes, txLimitField.fieldId));
    const txLimitRaw = txLimitExplicit || (txLimitStaged ? '' : '8');
    const userDataInitExplicit = effectiveFieldLexeme(userDataInitField, changes);
    const userDataInitStaged = Boolean(
      userDataInitField && findStagedChange(changes, userDataInitField.fieldId),
    );
    const userDataInitRaw = userDataInitExplicit || (userDataInitStaged ? '' : '255');

    const kids = lookup.childrenByParent.get(osekObj.objectId) ?? [];
    let txCanIdRaw = '';
    let txCanIdField: FieldDescriptor | null = null;
    let txExtended = false;
    let hasTxCanIf = false;
    let txPduIdRaw = '';
    let rxPduIdRaw = '';
    let rxCanIfObjectId: string | null = null;
    let rxRangeObjectId: string | null = null;
    let rxFilterKind: 'range' | 'mask' | 'none' = 'none';
    let rxFilterDisplay = '—';
    let rxFilterLower: number | null = null;
    let rxFilterUpper: number | null = null;
    let rxFilterMask: number | null = null;
    let rxMetaDataVerified = false;
    let rxExtended = false;
    let hasRxCanIf = false;
    let rxCanIfHasExplicitCanId = false;

    for (const kid of kids) {
      const kidDef = shortDefName(kid.definitionId);
      if (kidDef === 'OsekNmTxPdu') {
        txPduIdRaw = effectiveFieldLexeme(
          getField(lookup, kid.objectId, 'OsekNmTxConfirmationPduId'),
          changes,
        );
        const globalPduId = lookup.referencesByObject.get(kid.objectId)?.get('OsekNmTxPduRef')?.[0];
        const canIfTx = globalPduId ? canIfTxByGlobalPdu.get(globalPduId) : undefined;
        if (canIfTx) {
          hasTxCanIf = true;
          txCanIdField = getField(lookup, canIfTx.objectId, 'CanIfTxPduCanId');
          txCanIdRaw = effectiveFieldLexeme(txCanIdField, changes);
          const idTypeLex = effectiveFieldLexeme(
            getField(lookup, canIfTx.objectId, 'CanIfTxPduCanIdType'),
            changes,
          );
          txExtended = parseCanIfIdType(idTypeLex, false).isExtended;
        }
      } else if (kidDef === 'OsekNmRxPdu') {
        rxPduIdRaw = effectiveFieldLexeme(getField(lookup, kid.objectId, 'OsekNmRxPduId'), changes);
        const globalPduId = lookup.referencesByObject.get(kid.objectId)?.get('OsekNmRxPduRef')?.[0];
        if (globalPduId) {
          const metaDataTypeId = lookup.referencesByObject
            .get(globalPduId)
            ?.get('MetaDataTypeRef')?.[0];
          if (metaDataTypeId && canIfMetaDataSupport) {
            const metaItems = collectDescendantsByDef(
              lookup.childrenByParent,
              metaDataTypeId,
              'MetaDataItem',
            );
            if (metaItems.length === 1) {
              const itemType = effectiveFieldLexeme(
                getField(lookup, metaItems[0]!.objectId, 'MetaDataItemType'),
                changes,
              );
              const itemLen = parseSignedIntLexeme(
                effectiveFieldLexeme(
                  getField(lookup, metaItems[0]!.objectId, 'MetaDataItemLength'),
                  changes,
                ),
              );
              rxMetaDataVerified = itemType === 'CAN_ID_32' && itemLen === 4;
            }
          }
        }
        const canIfRx = globalPduId ? canIfRxByGlobalPdu.get(globalPduId) : undefined;
        if (canIfRx) {
          hasRxCanIf = true;
          rxCanIfObjectId = canIfRx.objectId;
          const idTypeLex = effectiveFieldLexeme(
            getField(lookup, canIfRx.objectId, 'CanIfRxPduCanIdType'),
            changes,
          );
          rxExtended = parseCanIfIdType(idTypeLex, true).isExtended;
          const hexWidth = rxExtended ? 8 : 3;
          const rxIdRaw = effectiveFieldLexeme(
            getField(lookup, canIfRx.objectId, 'CanIfRxPduCanId'),
            changes,
          );
          rxCanIfHasExplicitCanId = rxIdRaw.trim().length > 0;
          const rangeObj = findDescendantByDef(
            lookup.childrenByParent,
            canIfRx.objectId,
            'CanIfRxPduCanIdRange',
          );
          if (rangeObj) {
            rxRangeObjectId = rangeObj.objectId;
            const lowerRaw = effectiveFieldLexeme(
              getField(lookup, rangeObj.objectId, 'CanIfRxPduCanIdRangeLowerCanId'),
              changes,
            );
            const upperRaw = effectiveFieldLexeme(
              getField(lookup, rangeObj.objectId, 'CanIfRxPduCanIdRangeUpperCanId'),
              changes,
            );
            rxFilterLower = parseSignedIntLexeme(lowerRaw);
            rxFilterUpper = parseSignedIntLexeme(upperRaw);
            if (lowerRaw && upperRaw) {
              rxFilterKind = 'range';
              rxFilterDisplay = `${formatHexIdentifier(lowerRaw, hexWidth)}..${formatHexIdentifier(upperRaw, hexWidth)}`;
            }
          } else {
            const maskRaw = effectiveFieldLexeme(
              getField(lookup, canIfRx.objectId, 'CanIfRxPduCanIdMask'),
              changes,
            );
            rxFilterLower = parseSignedIntLexeme(rxIdRaw);
            rxFilterMask = parseSignedIntLexeme(maskRaw);
            if (maskRaw) {
              rxFilterKind = 'mask';
              rxFilterDisplay = `${rxIdRaw ? formatHexIdentifier(rxIdRaw, hexWidth) : '—'} / ${formatHexIdentifier(maskRaw, hexWidth)}`;
            }
          }
        }
      }
    }

    const txMaxCanId = txExtended ? 0x1fffffff : 0x7ff;
    const rxMaxCanId = rxExtended ? 0x1fffffff : 0x7ff;
    const frameTypeMismatch =
      !osekGlobalPassiveMode && hasRxCanIf && hasTxCanIf && rxExtended !== txExtended;
    const baseMaxCanId = hasRxCanIf ? rxMaxCanId : txMaxCanId;
    const baseHexWidth = (hasRxCanIf ? rxExtended : txExtended) ? 8 : 3;
    const txHexWidth = txExtended ? 8 : 3;
    const baseIdValue = parseSignedIntLexeme(baseIdRaw);
    const baseIdOutOfRange =
      baseIdRaw.trim().length > 0 &&
      (baseIdValue === null || baseIdValue < 0 || baseIdValue > baseMaxCanId);
    const nodeIdValue = parseSignedIntLexeme(nodeIdRaw);
    const nodeIdOutOfRange =
      nodeIdRaw.trim().length > 0 && (nodeIdValue === null || nodeIdValue < 0 || nodeIdValue > 255);
    const computedTxCanId =
      baseIdValue !== null && baseIdValue >= 0 && nodeIdValue !== null && !nodeIdOutOfRange
        ? baseIdValue + nodeIdValue
        : null;
    const effectiveTxMaxCanId = hasTxCanIf ? txMaxCanId : rxMaxCanId;
    const txCanIdOutOfRange =
      !osekGlobalPassiveMode && computedTxCanId !== null && computedTxCanId > effectiveTxMaxCanId;
    const txCanIdValue = parseSignedIntLexeme(txCanIdRaw);
    const txCanIdMismatch =
      !osekGlobalPassiveMode &&
      computedTxCanId !== null &&
      txCanIdValue !== null &&
      computedTxCanId !== txCanIdValue;

    let rxFilterMaxOffset: number | null = null;
    let rxFilterIssue: CommOsekNmRxFilterIssue = 'none';
    if (rxFilterKind === 'none') {
      rxFilterIssue = 'missing';
    } else if (rxFilterKind === 'range') {
      if (
        rxCanIfHasExplicitCanId ||
        rxFilterLower === null ||
        rxFilterUpper === null ||
        rxFilterLower < 0 ||
        rxFilterUpper < rxFilterLower ||
        rxFilterUpper > rxMaxCanId
      ) {
        rxFilterIssue = 'range_bounds';
      } else if (baseIdValue !== null && rxFilterLower !== baseIdValue) {
        rxFilterIssue = 'base_mismatch';
      } else {
        const span = rxFilterUpper - rxFilterLower;
        rxFilterMaxOffset = span;
        if (span > 255) {
          rxFilterIssue = 'span_exceeded';
        } else if (nodeIdValue !== null && !nodeIdOutOfRange && nodeIdValue > span) {
          rxFilterIssue = 'node_offset_exceeded';
        }
      }
    } else if (rxFilterKind === 'mask') {
      if (
        rxFilterLower === null ||
        rxFilterLower < 0 ||
        rxFilterLower > rxMaxCanId ||
        rxFilterMask === null ||
        rxFilterMask <= 0 ||
        rxFilterMask > rxMaxCanId
      ) {
        rxFilterIssue = 'mask_invalid';
      } else {
        const wildcard = ~rxFilterMask & rxMaxCanId;
        rxFilterMaxOffset = wildcard;
        if ((wildcard & (wildcard + 1)) !== 0 || wildcard > 255) {
          rxFilterIssue = 'mask_invalid';
        } else if (
          baseIdValue !== null &&
          (rxFilterLower !== baseIdValue || (baseIdValue & wildcard) !== 0)
        ) {
          rxFilterIssue = 'base_mismatch';
        } else if (baseIdValue !== null && rxMaxCanId - baseIdValue < wildcard) {
          rxFilterIssue = 'range_bounds';
        } else if (nodeIdValue !== null && !nodeIdOutOfRange && nodeIdValue > wildcard) {
          rxFilterIssue = 'node_offset_exceeded';
        }
      }
    }

    const rxLimitValue = parseSignedIntLexeme(rxLimitRaw);
    const rxLimitInvalid = rxLimitValue === null || rxLimitValue < 1 || rxLimitValue > 255;
    const txLimitValue = parseSignedIntLexeme(txLimitRaw);
    const txLimitInvalid = txLimitValue === null || txLimitValue < 1 || txLimitValue > 255;
    const userDataInitValue = parseSignedIntLexeme(userDataInitRaw);
    const userDataInitInvalid =
      userDataInitRaw.trim().length > 0 &&
      (userDataInitValue === null || userDataInitValue < 0 || userDataInitValue > 255);

    const tTypMs = parseSecondsToMs(tTypRaw);
    const tMaxMs = parseSecondsToMs(tMaxRaw);
    const tErrorMs = parseSecondsToMs(tErrorRaw);
    const tWaitBusSleepMs = parseSecondsToMs(tWaitBusSleepRaw);
    const nmBinding = comMTargetId ? nmBindingByComMId.get(comMTargetId) : undefined;
    const isBoundOsekNm =
      Boolean(nmBinding) &&
      !nmBinding!.hasMultipleBusTypeConfigs &&
      nmBinding!.genericPrefix === 'OsekNm';
    const genericShutdownRaw = isBoundOsekNm ? (nmBinding?.genericShutdownRaw ?? '') : '';
    const genericShutdownMs = isBoundOsekNm ? (nmBinding?.genericShutdownMs ?? null) : null;
    const genericShutdownField = isBoundOsekNm ? (nmBinding?.genericShutdownField ?? null) : null;
    const shutdownMismatch =
      tWaitBusSleepMs !== null &&
      genericShutdownMs !== null &&
      tWaitBusSleepMs !== genericShutdownMs;

    const timingInvalid =
      (tTypMs !== null && tTypMs <= 0) ||
      (tMaxMs !== null && tMaxMs <= 0) ||
      (tTypMs !== null && tMaxMs !== null && tTypMs >= tMaxMs) ||
      (tErrorMs !== null && tErrorMs <= 0) ||
      (tWaitBusSleepMs !== null && tWaitBusSleepMs <= 0);

    const fields = [
      baseIdField,
      nodeIdField,
      txCanIdField,
      tTypField,
      tMaxField,
      tErrorField,
      tWaitBusSleepField,
      genericShutdownField,
      rxLimitField,
      txLimitField,
      userDataInitField,
      osekGlobalPassiveField,
      osekGlobalUserDataField,
    ].filter((f): f is FieldDescriptor => f !== null);

    const view: CommOsekNmChannelView = {
      objectId: osekObj.objectId,
      name: osekObj.shortName,
      txMaxCanId,
      rxMaxCanId,
      frameTypeMismatch,
      baseIdRaw,
      baseIdValue,
      baseIdDisplay:
        baseIdValue !== null && baseIdValue >= 0
          ? formatHexIdentifier(String(baseIdValue), baseHexWidth)
          : baseIdRaw || '—',
      baseIdField,
      baseIdOutOfRange,
      nodeIdRaw,
      nodeIdValue,
      nodeIdDisplay:
        nodeIdValue !== null && nodeIdValue >= 0
          ? formatHexIdentifier(String(nodeIdValue), 2)
          : nodeIdRaw || '—',
      nodeIdField,
      nodeIdOutOfRange,
      computedTxCanId,
      computedTxCanIdDisplay:
        computedTxCanId !== null ? formatHexIdentifier(String(computedTxCanId), txHexWidth) : '—',
      txCanIdOutOfRange,
      txCanIdRaw,
      txCanIdValue,
      txCanIdDisplay: txCanIdRaw ? formatHexIdentifier(txCanIdRaw, txHexWidth) : '—',
      txCanIdField,
      txExtended,
      txCanIdMismatch,
      txPduIdRaw,
      rxPduIdRaw,
      rxCanIfObjectId,
      rxRangeObjectId,
      rxFilterKind,
      rxFilterDisplay,
      rxFilterLower,
      rxFilterUpper,
      rxFilterMask,
      rxFilterMaxOffset,
      rxFilterIssue,
      rxMetaDataVerified,
      rxExtended,
      tTypRaw,
      tTypMs,
      tTypField,
      tMaxRaw,
      tMaxMs,
      tMaxField,
      tErrorRaw,
      tErrorMs,
      tErrorField,
      tWaitBusSleepRaw,
      tWaitBusSleepMs,
      tWaitBusSleepField,
      genericShutdownRaw,
      genericShutdownMs,
      genericShutdownField,
      shutdownMismatch,
      rxLimitRaw,
      rxLimitValue,
      rxLimitField,
      rxLimitInvalid,
      txLimitRaw,
      txLimitValue,
      txLimitField,
      txLimitInvalid,
      userDataInitRaw,
      userDataInitValue,
      userDataInitDisplay:
        userDataInitValue !== null && userDataInitValue >= 0
          ? formatHexIdentifier(String(userDataInitValue), 2)
          : userDataInitRaw || '0xFF',
      userDataInitField,
      userDataInitInvalid,
      passiveMode: osekGlobalPassiveMode,
      passiveField: osekGlobalPassiveField,
      userDataEnabled: osekGlobalUserDataEnabled,
      userDataField: osekGlobalUserDataField,
      comControlEnabled: osekGlobalComControlEnabled,
      timingInvalid,
      staged: fields.some((f) => Boolean(findStagedChange(changes, f.fieldId))),
    };
    if (comMTargetId) osekNmByComMId.set(comMTargetId, view);
  }

  // Pair each CAN channel in `comm.channels` with its ComMChannel + CanNm/OsekNm + CanSM views.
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
    const nmBinding = matchedComMId ? nmBindingByComMId.get(matchedComMId) : undefined;
    const canSm = matchedComMId ? (canSmByComMId.get(matchedComMId) ?? null) : null;
    const canNm = matchedComMId ? (canNmByComMId.get(matchedComMId) ?? null) : null;
    const osekNm = matchedComMId ? (osekNmByComMId.get(matchedComMId) ?? null) : null;
    let busNmType: CommBusNmKind = 'None';
    let nmBindingInvalid = false;
    if (nmBinding?.hasAnyBusTypeConfig) {
      if (nmBinding.hasMultipleBusTypeConfigs) {
        nmBindingInvalid = true;
      } else if (nmBinding.standardBusType === 'NM_BUSNM_CANNM') {
        busNmType = 'CanNm';
      } else if (nmBinding.genericPrefix === 'OsekNm') {
        busNmType = 'OsekNm';
      } else {
        nmBindingInvalid = true;
      }
    }
    let nmBindingStatus: CommNmBindingStatus;
    if (nmBindingInvalid) {
      nmBindingStatus = 'conflict';
    } else if (busNmType === 'OsekNm') {
      nmBindingStatus = canNm ? 'conflict' : 'bound_oseknm';
    } else if (busNmType === 'CanNm') {
      nmBindingStatus = osekNm ? 'conflict' : 'bound_cannm';
    } else if (osekNm || canNm) {
      nmBindingStatus = 'missing';
    } else {
      nmBindingStatus = 'unbound';
    }
    const entry: CommNmChannelView = {
      channelId: commCh.id,
      channelName: commCh.name,
      busType: comMInfo?.busType ?? (canSm ? 'COMM_BUS_TYPE_CAN' : 'UNKNOWN'),
      busNmType,
      nmBindingStatus,
      nmVariant:
        comMInfo?.nmVariant ??
        (osekNm
          ? osekGlobalPassiveMode
            ? 'PASSIVE'
            : 'FULL'
          : canNm
            ? globalPassiveMode
              ? 'PASSIVE'
              : 'FULL'
            : 'NONE'),
      nmChannelObjectId: nmBinding?.nmChannelObjectId ?? null,
      nmBusTypeObjectId: nmBinding?.nmBusTypeObjectId ?? null,
      nmStandardBusTypeRaw: nmBinding?.standardBusType ?? null,
      nmGenericPrefixRaw: nmBinding?.genericPrefix ?? null,
      nmGenericShutdownRaw: nmBinding?.genericShutdownRaw ?? null,
      nmGenericShutdownMs: nmBinding?.genericShutdownMs ?? null,
      nmGenericShutdownField: nmBinding?.genericShutdownField ?? null,
      comMChannelId: comMInfo?.channelId ?? null,
      comMChannelName: comMInfo?.obj.shortName ?? null,
      comMChannelObjectId: matchedComMId,
      canNm,
      osekNm,
      canSm,
    };
    channels.push(entry);
    byChannelId[commCh.id] = entry;
  });

  const canNmCount = canNmChannels.length;
  const osekNmCount = osekNmChannels.length;
  const canSmCount = canSmNetworks.length;
  const comMCount = comMChannels.length || (plan?.modeRuntime?.channels?.length ?? 0);

  return {
    hasCanNm: Boolean(canNmModule || canNmCount > 0),
    hasOsekNm: osekNmCount > 0,
    hasCanSm: Boolean(canSmModule || canSmCount > 0),
    hasComM: Boolean(comMModule || comMCount > 0),
    hasPersistence,
    canNmCount,
    osekNmCount,
    canSmCount,
    comMCount,
    canNmObjectId: canNmModule?.objectId ?? canNmChannels[0]?.objectId ?? null,
    osekNmObjectId: osekNmModule?.objectId ?? osekNmChannels[0]?.objectId ?? null,
    globalConfigObjectId:
      globalConfigs[0]?.objectId ?? canNmModule?.objectId ?? canNmChannels[0]?.objectId ?? null,
    osekGlobalConfigObjectId:
      osekGlobalObjId ?? osekNmModule?.objectId ?? osekNmChannels[0]?.objectId ?? null,
    canSmObjectId: canSmModule?.objectId ?? canSmNetworks[0]?.objectId ?? null,
    comMObjectId: comMModule?.objectId ?? comMChannels[0]?.objectId ?? null,
    globalPassiveMode,
    globalPassiveField,
    osekGlobalPassiveMode,
    osekGlobalPassiveField,
    osekGlobalUserDataEnabled,
    osekGlobalUserDataField,
    channels,
    byChannelId,
  };
}
