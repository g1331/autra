import { composedMessage, message, type Text } from '../../../i18n';
import type {
  CommFocusRequest,
  DiagFocusRequest,
  SystemIoFocusRequest,
  UnconfiguredModuleHint,
} from '../../../app/shellState';
import type {
  IntegrationInspection,
  LinChannelProjection,
  LinCommunicationProjection,
  LinScheduleTableProjection,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import { moduleLabel } from '../../project/projectGroups';
import type { DocumentTab } from '../../project/projectTypes';
import {
  OSEK_NM_DEFINITION_PREFIX,
  hasConfiguredOsekNm,
  resolveOsekNmTargetChannelId,
} from './networkManagement';

export type LinProjectionStatus = 'idle' | 'loading' | 'ready' | 'error';

export type ModuleConfigState = 'loading' | 'error' | 'configured' | 'inferred' | 'unconfigured';

export type DeliveredArchModuleId =
  | 'Os'
  | 'EcuM'
  | 'BswM'
  | 'Det'
  | 'Dem'
  | 'FiM'
  | 'Xcp'
  | 'WdgM'
  | 'WdgIf'
  | 'NvM'
  | 'MemIf'
  | 'Fee'
  | 'MemAcc'
  | 'Crc'
  | 'E2E'
  | 'Com'
  | 'Dcm'
  | 'PduR'
  | 'LSduR'
  | 'ComM'
  | 'Nm'
  | 'CanSM'
  | 'CanNm'
  | 'CanTp'
  | 'CanIf'
  | 'CanTrcv'
  | 'LinSM'
  | 'LinIf'
  | 'LinTrcv'
  | 'IoHwAb'
  | 'Wdg'
  | 'Gpt'
  | 'Fls'
  | 'Can'
  | 'Lin'
  | 'Dio'
  | 'Adc'
  | 'Pwm';

export const DELIVERED_ARCH_MODULES: readonly DeliveredArchModuleId[] = [
  // System & Watchdog (7)
  'Os',
  'EcuM',
  'BswM',
  'Det',
  'Dem',
  'FiM',
  'Xcp',
  'WdgM',
  'WdgIf',
  // Memory (5; R24-11 layering NvM -> MemIf -> Fee -> MemAcc + Crc)
  'NvM',
  'MemIf',
  'Fee',
  'MemAcc',
  'Crc',
  // Communication & Diagnostics · Common (6)
  'Com',
  'E2E',
  'Dcm',
  'PduR',
  'LSduR',
  'ComM',
  'Nm',
  // Communication & Diagnostics · CAN (5)
  'CanSM',
  'CanNm',
  'CanTp',
  'CanIf',
  'CanTrcv',
  // Communication & Diagnostics · LIN (3)
  'LinSM',
  'LinIf',
  'LinTrcv',
  // I/O Abstraction (1; CDD excluded as extension entry)
  'IoHwAb',
  // Shared MCAL bottom row (8)
  'Wdg',
  'Gpt',
  'Fls',
  'Can',
  'Lin',
  'Dio',
  'Adc',
  'Pwm',
] as const;

export type CompanionArchModuleId = 'OsekNm';

export const COMPANION_ARCH_MODULES: readonly CompanionArchModuleId[] = ['OsekNm'] as const;

export const COMPANION_ARCH_MODULE_META: Readonly<
  Record<CompanionArchModuleId, ModuleCatalogMeta>
> = {
  OsekNm: {
    id: 'OsekNm',
    layerKey: 'editor.arch.sub.can',
    aliases: [
      'oseknm',
      'osek nm',
      'osek 2.5.3',
      'direct nm',
      'iso 17356-5',
      'logical ring',
      '逻辑环',
      'osek网络管理',
    ],
    roleClass: 'role-blue',
  },
};

export const M4_ARCH_MODULES = new Set<string>([
  'EcuM',
  'WdgM',
  'WdgIf',
  'Wdg',
  'Gpt',
  'MemIf',
  'MemAcc',
  'IoHwAb',
  'Dio',
  'Adc',
  'Pwm',
  'CanTrcv',
  'Lin',
  'LinIf',
  'LinTrcv',
  'LinSM',
]);

export const LIN_ARCH_MODULES = new Set<string>(['Lin', 'LinIf', 'LinTrcv', 'LinSM']);

export const SYSTEM_IO_OVERVIEW_MODULES = new Set<string>([
  'EcuM',
  'WdgM',
  'WdgIf',
  'Wdg',
  'Gpt',
  'IoHwAb',
  'Dio',
  'Adc',
  'Pwm',
]);

export const ECUC_ROOT_M4_MODULES = new Set<string>([
  'EcuM',
  'WdgM',
  'WdgIf',
  'Wdg',
  'Gpt',
  'MemAcc',
  'IoHwAb',
  'Dio',
  'Adc',
  'Pwm',
  'CanTrcv',
]);

export type ModuleCatalogMeta = {
  id: string;
  layerKey: string;
  aliases: readonly string[];
  roleClass: string;
};

export const ARCH_MODULE_META: Readonly<Record<string, ModuleCatalogMeta>> = {
  Os: {
    id: 'Os',
    layerKey: 'editor.arch.col.system',
    aliases: ['os', 'operating system', 'task', 'schedule', '操作系统', '任务', '调度'],
    roleClass: 'role-teal',
  },
  EcuM: {
    id: 'EcuM',
    layerKey: 'editor.arch.col.system',
    aliases: ['ecum', 'ecu state manager', 'startup', 'wakeup', '生命周期', '启动', '唤醒'],
    roleClass: 'role-teal',
  },
  BswM: {
    id: 'BswM',
    layerKey: 'editor.arch.col.system',
    aliases: ['bswm', 'mode manager', '模式管理', '模式规则'],
    roleClass: 'role-teal',
  },
  Det: {
    id: 'Det',
    layerKey: 'editor.arch.col.system',
    aliases: ['det', 'error tracer', '开发错误', '错误上报'],
    roleClass: 'role-teal',
  },
  Dem: {
    id: 'Dem',
    layerKey: 'editor.arch.col.system',
    aliases: ['dem', 'dtc', 'fault', 'diagnostic event', '故障记忆', '诊断事件'],
    roleClass: 'role-gold',
  },
  Xcp: {
    id: 'Xcp',
    layerKey: 'editor.arch.col.system',
    aliases: ['xcp', 'measurement and calibration', '测量与标定'],
    roleClass: 'role-gold',
  },
  FiM: {
    id: 'FiM',
    layerKey: 'editor.arch.col.system',
    aliases: ['fim', 'function inhibition', '功能抑制'],
    roleClass: 'role-gold',
  },
  WdgM: {
    id: 'WdgM',
    layerKey: 'editor.arch.col.system',
    aliases: ['wdgm', 'watchdog', 'watchdog manager', 'supervisor', '看门狗', '看门狗管理'],
    roleClass: 'role-teal',
  },
  WdgIf: {
    id: 'WdgIf',
    layerKey: 'editor.arch.col.system',
    aliases: ['wdgif', 'watchdog', 'watchdog interface', '看门狗', '看门狗接口'],
    roleClass: 'role-teal',
  },
  NvM: {
    id: 'NvM',
    layerKey: 'editor.arch.col.memory',
    aliases: ['nvm', 'nvram', 'non-volatile', 'storage', '掉电存储', '非易失存储'],
    roleClass: 'role-teal',
  },
  MemIf: {
    id: 'MemIf',
    layerKey: 'editor.arch.col.memory',
    aliases: ['memif', 'memory abstraction', 'device routing', '内存抽象接口'],
    roleClass: 'role-teal',
  },
  Fee: {
    id: 'Fee',
    layerKey: 'editor.arch.col.memory',
    aliases: ['fee', 'flash eeprom', 'eeprom emulation', '双bank'],
    roleClass: 'role-teal',
  },
  MemAcc: {
    id: 'MemAcc',
    layerKey: 'editor.arch.col.memory',
    aliases: [
      'memacc',
      'memory access',
      'address area',
      'sub address area',
      'storage',
      '存储访问',
      '地址区域',
    ],
    roleClass: 'role-teal',
  },
  Crc: {
    id: 'Crc',
    layerKey: 'editor.arch.col.memory',
    aliases: ['crc', 'checksum', '校验'],
    roleClass: 'role-teal',
  },
  E2E: {
    id: 'E2E',
    layerKey: 'editor.arch.col.comm',
    aliases: ['e2e', 'end-to-end', '端到端保护'],
    roleClass: 'role-blue',
  },
  Com: {
    id: 'Com',
    layerKey: 'editor.arch.col.comm',
    aliases: ['com', 'communication', 'signal', 'frame', '通信', '信号', '报文'],
    roleClass: 'role-blue',
  },
  Dcm: {
    id: 'Dcm',
    layerKey: 'editor.arch.col.comm',
    aliases: ['dcm', 'uds', 'did', 'diagnostic', '诊断'],
    roleClass: 'role-gold',
  },
  PduR: {
    id: 'PduR',
    layerKey: 'editor.arch.col.comm',
    aliases: ['pdur', 'pdu router', 'gateway', '路由', '网关'],
    roleClass: 'role-blue',
  },
  LSduR: {
    id: 'LSduR',
    layerKey: 'editor.arch.col.comm',
    aliases: ['lsdur', 'lower sdu router', '低层路由'],
    roleClass: 'role-blue',
  },
  ComM: {
    id: 'ComM',
    layerKey: 'editor.arch.col.comm',
    aliases: ['comm', 'communication manager', '通信模式'],
    roleClass: 'role-blue',
  },
  Nm: {
    id: 'Nm',
    layerKey: 'editor.arch.col.comm',
    aliases: ['nm', 'network management', '网络管理'],
    roleClass: 'role-blue',
  },
  CanSM: {
    id: 'CanSM',
    layerKey: 'editor.arch.sub.can',
    aliases: ['cansm', 'can state manager', 'busoff', 'can状态管理'],
    roleClass: 'role-blue',
  },
  CanNm: {
    id: 'CanNm',
    layerKey: 'editor.arch.sub.can',
    aliases: ['cannm', 'can network management', 'can网络管理'],
    roleClass: 'role-blue',
  },
  CanTp: {
    id: 'CanTp',
    layerKey: 'editor.arch.sub.can',
    aliases: ['cantp', 'docan', 'iso-tp', 'transport', '传输层'],
    roleClass: 'role-gold',
  },
  CanIf: {
    id: 'CanIf',
    layerKey: 'editor.arch.sub.can',
    aliases: ['canif', 'can interface', 'can接口'],
    roleClass: 'role-blue',
  },
  CanTrcv: {
    id: 'CanTrcv',
    layerKey: 'editor.arch.sub.can',
    aliases: ['cantrcv', 'can transceiver', 'transceiver', 'can收发器', '收发器'],
    roleClass: 'role-blue',
  },
  LinSM: {
    id: 'LinSM',
    layerKey: 'editor.arch.sub.lin',
    aliases: ['linsm', 'lin state manager', 'schedule', 'lin状态管理', '调度表'],
    roleClass: 'role-blue',
  },
  LinIf: {
    id: 'LinIf',
    layerKey: 'editor.arch.sub.lin',
    aliases: ['linif', 'lin interface', 'schedule', 'lin接口', '调度表'],
    roleClass: 'role-blue',
  },
  LinTrcv: {
    id: 'LinTrcv',
    layerKey: 'editor.arch.sub.lin',
    aliases: ['lintrcv', 'lin transceiver', 'transceiver', 'lin收发器', '收发器'],
    roleClass: 'role-blue',
  },
  IoHwAb: {
    id: 'IoHwAb',
    layerKey: 'editor.arch.col.io',
    aliases: ['iohwab', 'io hardware abstraction', 'hardware abstraction', 'i/o', '硬件抽象'],
    roleClass: 'role-teal',
  },
  Wdg: {
    id: 'Wdg',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['wdg', 'watchdog', 'watchdog driver', 'mcal', '看门狗', '看门狗驱动'],
    roleClass: 'role-teal',
  },
  Gpt: {
    id: 'Gpt',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['gpt', 'timer', 'general purpose timer', 'mcal', '定时器', '硬件定时器'],
    roleClass: 'role-teal',
  },
  Fls: {
    id: 'Fls',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['fls', 'flash', 'nor flash', 'mcal', '闪存驱动'],
    roleClass: 'role-teal',
  },
  Can: {
    id: 'Can',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['can', 'can driver', 'mcal', 'can驱动'],
    roleClass: 'role-blue',
  },
  Lin: {
    id: 'Lin',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['lin', 'lin driver', 'mcal', 'lin驱动'],
    roleClass: 'role-blue',
  },
  Dio: {
    id: 'Dio',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['dio', 'digital io', 'gpio', 'mcal', '数字输入输出'],
    roleClass: 'role-teal',
  },
  Adc: {
    id: 'Adc',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['adc', 'analog', 'mcal', '模数转换'],
    roleClass: 'role-teal',
  },
  Pwm: {
    id: 'Pwm',
    layerKey: 'editor.arch.layer.mcal',
    aliases: ['pwm', 'pulse width', 'mcal', '脉宽调制'],
    roleClass: 'role-teal',
  },
};

export type LinChannelChoice = {
  channel: LinChannelProjection;
  matchedPath: string;
};

export type ModuleNavigationTarget =
  | { kind: 'select-object'; objectId: string; clearTreeFilter: boolean }
  | { kind: 'focus-communication'; focus: CommFocusRequest; useFocusAction: boolean }
  | { kind: 'focus-diagnostics'; focus: DiagFocusRequest | null }
  | { kind: 'focus-system-io'; moduleId: string }
  | { kind: 'open-document'; document: DocumentTab }
  | { kind: 'planned-help'; name: string; descKey: string }
  | { kind: 'unconfigured'; hint: UnconfiguredModuleHint }
  | {
      kind: 'pick-module-object';
      moduleId: string;
      candidates: ObjectProjection[];
    }
  | {
      kind: 'pick-lin-channel';
      moduleId: string;
      targetSubTab: 'frames' | 'schedules';
      channels: LinChannelChoice[];
    }
  | { kind: 'loading-notice'; moduleId: string }
  | { kind: 'stale-notice'; targetName: string };

export type ModuleNavigationContext = {
  projection: ProjectProjection | null;
  inspection?: IntegrationInspection | null;
  linProjection: LinCommunicationProjection | null;
  linProjectionStatus?: LinProjectionStatus;
  firstCanChannelId?: string;
  osekNmTargetChannelId?: string;
};

export type ModuleNavigationRequest = {
  moduleId: string;
  objectId?: string | null;
  linChannelPath?: string | null;
  linFramePath?: string | null;
  linSchedulePath?: string | null;
  linSubTab?: 'frames' | 'schedules';
  targetView?:
    | 'communication'
    | 'diagnostics'
    | 'scheduling'
    | 'testbench'
    | 'configuration'
    | 'delivery'
    | 'planned';
  targetChannel?: string;
  targetCommSubTab?: 'matrix' | 'nm';
  targetDiagTab?: DiagFocusRequest['tab'];
  plannedDescKey?: string;
};

export function findModuleRootObjects(
  projection: ProjectProjection | null,
  moduleId: string,
): ObjectProjection[] {
  if (!projection) return [];
  const matches: ObjectProjection[] = [];
  for (const obj of projection.objects) {
    if (obj.kind !== 'ECUC-MODULE-CONFIGURATION-VALUES') continue;
    if (moduleId === 'OsekNm') {
      if (obj.definitionId === OSEK_NM_DEFINITION_PREFIX) matches.push(obj);
      continue;
    }
    if (moduleLabel(obj) === moduleId) matches.push(obj);
  }
  return matches;
}

export function findModuleRootObject(
  projection: ProjectProjection | null,
  moduleId: string,
): ObjectProjection | null {
  return findModuleRootObjects(projection, moduleId)[0] ?? null;
}

export type InferredLsduRUpstream = 'PduR' | 'CanIf' | 'CanTp' | 'Can' | 'Dcm' | 'Com';

export type LsduRInferenceInfo = {
  inferred: boolean;
  /** Real modules/evidence present in the projection/plan that triggered inference. */
  evidence: InferredLsduRUpstream[];
  /** Actionable upstream entries to inspect (prefers real existing roots). */
  upstreams: InferredLsduRUpstream[];
};

const CAN_IF_PDU_CONTAINER_RE = /\/(CanIfTxPduCfg|CanIfRxPduCfg)$/;
const COM_IPDU_CONTAINER_RE = /\/ComIPdu$/;
const DCM_TRAFFIC_CONTAINER_RE = /\/(DcmDspDid|DcmDsdService)$/;

/**
 * Single shared predicate for whether LSduR lower-layer routing behavior is only inferred
 * from real CAN + upper routing/traffic configuration without an explicit LSduR ECUC root.
 * Strictly distinguishes real existing evidence from suggested navigation entries so
 * bare CanTp roots never infer LSduR and Can+PduR never fabricates nonexistent CanIf.
 */
export function detectInferredLsduR(
  projection: ProjectProjection | null,
  inspection?: IntegrationInspection | null,
  firstCanChannelId?: string,
): LsduRInferenceInfo {
  if (findModuleRootObjects(projection, 'LSduR').length > 0) {
    return { inferred: false, evidence: [], upstreams: [] };
  }
  const hasCan = Boolean(findModuleRootObject(projection, 'Can'));
  const hasCanIf = Boolean(findModuleRootObject(projection, 'CanIf'));
  const hasCanTp = Boolean(findModuleRootObject(projection, 'CanTp'));
  const hasPduR = Boolean(findModuleRootObject(projection, 'PduR'));
  const hasDcm = Boolean(findModuleRootObject(projection, 'Dcm'));
  const hasCom = Boolean(findModuleRootObject(projection, 'Com'));

  let hasCanController = false;
  let hasCanClusterOrChannel = false;
  let hasCanIfPdu = false;
  let hasComIPdu = false;
  let hasDcmTraffic = false;
  let hasCanFrameTriggering = false;
  for (const obj of projection?.objects ?? []) {
    if (obj.kind === 'CAN-FRAME-TRIGGERING') hasCanFrameTriggering = true;
    else if (obj.kind === 'CAN-CLUSTER' || obj.kind === 'CAN-PHYSICAL-CHANNEL') {
      hasCanClusterOrChannel = true;
    }
    const defId = obj.definitionId;
    if (!defId) continue;
    if (defId.endsWith('/CanController')) hasCanController = true;
    else if (CAN_IF_PDU_CONTAINER_RE.test(defId)) hasCanIfPdu = true;
    else if (COM_IPDU_CONTAINER_RE.test(defId)) hasComIPdu = true;
    else if (DCM_TRAFFIC_CONTAINER_RE.test(defId)) hasDcmTraffic = true;
  }

  const hasPlanSignals = (inspection?.description?.signals?.length ?? 0) > 0;
  const hasPlanRoutes = (inspection?.description?.routes?.length ?? 0) > 0;
  const hasPlanDiag = Boolean(inspection?.description?.diagnostic);
  const hasPlanDiagTransport = Boolean(inspection?.description?.diagnosticTransport);
  const hasPlanCanChannel = Boolean(
    inspection?.description?.communicationRuntime?.channels?.length ||
    inspection?.description?.communicationRuntime?.can,
  );

  const canPresent = Boolean(
    hasCan ||
    hasCanIf ||
    hasCanTp ||
    firstCanChannelId ||
    hasCanController ||
    hasCanClusterOrChannel ||
    hasCanIfPdu ||
    hasCanFrameTriggering ||
    hasPlanSignals ||
    hasPlanDiagTransport ||
    hasPlanCanChannel,
  );
  const hasUpperRouting = Boolean(
    hasPduR ||
    hasCanIfPdu ||
    hasComIPdu ||
    hasDcmTraffic ||
    hasCanFrameTriggering ||
    hasDcm ||
    hasPlanSignals ||
    hasPlanRoutes ||
    hasPlanDiag,
  );
  if (!canPresent || !hasUpperRouting) {
    return { inferred: false, evidence: [], upstreams: [] };
  }

  // Real existing evidence ONLY — never list modules absent from the current projection/plan.
  const evidence: InferredLsduRUpstream[] = [];
  if (hasPduR || hasPlanRoutes) evidence.push('PduR');
  if (hasCanIf || hasCanIfPdu) evidence.push('CanIf');
  if (hasCanTp || hasPlanDiagTransport) evidence.push('CanTp');
  if (
    !hasCanIf &&
    !hasCanIfPdu &&
    (hasCan ||
      hasCanController ||
      hasCanClusterOrChannel ||
      hasCanFrameTriggering ||
      hasPlanCanChannel ||
      Boolean(firstCanChannelId))
  ) {
    evidence.push('Can');
  }
  if (!hasPduR && !hasPlanRoutes && (hasDcm || hasDcmTraffic || hasPlanDiag)) {
    evidence.push('Dcm');
  }
  if (!hasPduR && !hasPlanRoutes && (hasCom || hasComIPdu || hasPlanSignals)) {
    evidence.push('Com');
  }
  if (
    evidence.length > 0 &&
    !evidence.some((m) => m === 'CanIf' || m === 'CanTp' || m === 'Can') &&
    hasPlanSignals
  ) {
    evidence.push('Can');
  }

  // Actionable navigation targets: prefer real ECUC roots present in evidence;
  // when evidence is purely non-root (containers/plan), keep view-navigable entries.
  const rootBacked = evidence.filter((mod) => Boolean(findModuleRootObject(projection, mod)));
  const upstreams: InferredLsduRUpstream[] =
    rootBacked.length > 0 ? rootBacked : evidence.length > 0 ? [...evidence] : ['PduR', 'CanIf'];

  return { inferred: true, evidence, upstreams };
}

function sameStringList(a?: readonly string[], b?: readonly string[]): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i += 1) {
    if (listA[i] !== listB[i]) return false;
  }
  return true;
}

/**
 * Revalidates an active unconfigured/inferred module hint against the latest projection
 * and derived projections. Clears hints once an explicit root/channel appears and updates
 * LSduR inference evidence/targets whenever upstream modules change.
 */
export function reconcileUnconfiguredModuleHint(
  hint: UnconfiguredModuleHint | null,
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null = null,
  linProjection: LinCommunicationProjection | null = null,
  linProjectionStatus: LinProjectionStatus = 'idle',
): UnconfiguredModuleHint | null {
  if (!hint || !projection) return null;
  if (LIN_ARCH_MODULES.has(hint.moduleId)) {
    if (
      findModuleRootObjects(projection, hint.moduleId).length > 0 ||
      matchingLinChannelsForModule(linProjection, hint.moduleId).length > 0
    ) {
      return null;
    }
    const nextReason: UnconfiguredModuleHint['reason'] =
      hasAnyLinModuleInProjection(projection) && linProjectionStatus === 'error'
        ? 'linError'
        : 'notConfigured';
    return hint.reason === nextReason ? hint : { moduleId: hint.moduleId, reason: nextReason };
  }
  if (hint.moduleId === 'LSduR') {
    if (findModuleRootObjects(projection, 'LSduR').length > 0) {
      return null;
    }
    const inferred = detectInferredLsduR(projection, inspection);
    if (inferred.inferred) {
      if (
        hint.reason === 'inferred' &&
        sameStringList(hint.inferredFrom, inferred.evidence) &&
        sameStringList(hint.suggestedTargets, inferred.upstreams)
      ) {
        return hint;
      }
      return {
        moduleId: 'LSduR',
        reason: 'inferred',
        inferredFrom: inferred.evidence,
        suggestedTargets: inferred.upstreams,
      };
    }
    return hint.reason === 'notConfigured' && !hint.inferredFrom && !hint.suggestedTargets
      ? hint
      : { moduleId: 'LSduR', reason: 'notConfigured' };
  }
  if (hint.moduleId === 'OsekNm') {
    return hasConfiguredOsekNm(projection) ? null : hint;
  }
  if (findModuleRootObjects(projection, hint.moduleId).length > 0) {
    return null;
  }
  return hint;
}

export function matchingLinChannelsForModule(
  linProjection: LinCommunicationProjection | null,
  moduleId: string,
): LinChannelChoice[] {
  const channels = linProjection?.channels ?? [];
  const matches: LinChannelChoice[] = [];
  for (const channel of channels) {
    if (moduleId === 'Lin' && channel.linChannelPath) {
      matches.push({ channel, matchedPath: channel.linChannelPath });
    } else if (moduleId === 'LinIf' && channel.linIfChannelPath) {
      matches.push({ channel, matchedPath: channel.linIfChannelPath });
    } else if (moduleId === 'LinTrcv' && channel.linTrcvChannelPath) {
      matches.push({ channel, matchedPath: channel.linTrcvChannelPath });
    } else if (moduleId === 'LinSM' && channel.linSmChannelPath) {
      matches.push({ channel, matchedPath: channel.linSmChannelPath });
    }
  }
  return matches;
}

export function hasAnyLinModuleInProjection(projection: ProjectProjection | null): boolean {
  if (!projection?.objects?.length) return false;
  for (const modId of LIN_ARCH_MODULES) {
    if (findModuleRootObject(projection, modId)) return true;
  }
  return false;
}

export function moduleConfigurationState(
  moduleId: string,
  projection: ProjectProjection | null,
  linProjection: LinCommunicationProjection | null,
  linProjectionStatus: LinProjectionStatus = 'idle',
  presentFlag?: boolean,
  inspection?: IntegrationInspection | null,
): ModuleConfigState {
  if (LIN_ARCH_MODULES.has(moduleId)) {
    const hasRoot = Boolean(findModuleRootObject(projection, moduleId));
    const hasChannels = matchingLinChannelsForModule(linProjection, moduleId).length > 0;
    if (hasChannels || hasRoot) return 'configured';
    // Pure CAN projects without any LIN module root are cleanly unconfigured — never show a projection load error.
    if (!hasAnyLinModuleInProjection(projection)) return 'unconfigured';
    if (linProjectionStatus === 'loading') return 'loading';
    if (linProjectionStatus === 'error') return 'error';
    return 'unconfigured';
  }
  if (moduleId === 'LSduR') {
    if (findModuleRootObject(projection, 'LSduR')) return 'configured';
    if (detectInferredLsduR(projection, inspection).inferred) {
      return 'inferred';
    }
    return 'unconfigured';
  }
  if (presentFlag !== undefined) {
    return presentFlag ? 'configured' : 'unconfigured';
  }
  if (moduleId === 'OsekNm') {
    return hasConfiguredOsekNm(projection) ? 'configured' : 'unconfigured';
  }
  return findModuleRootObject(projection, moduleId) ? 'configured' : 'unconfigured';
}

export function resolveLinChannelTarget(
  linChannelPath: string,
  linSchedulePath: string | null | undefined,
  linSubTab: 'frames' | 'schedules',
  context: ModuleNavigationContext,
  fallbackName?: string,
  linFramePath?: string | null,
): ModuleNavigationTarget {
  const status = context.linProjectionStatus ?? 'idle';
  if (status === 'loading' && !context.linProjection) {
    return { kind: 'loading-notice', moduleId: fallbackName ?? 'LIN' };
  }
  const channel =
    context.linProjection?.channels.find((ch) => ch.linIfChannelPath === linChannelPath) ?? null;
  if (!channel) {
    return { kind: 'stale-notice', targetName: fallbackName ?? linChannelPath };
  }
  if (linSchedulePath) {
    const table: LinScheduleTableProjection | undefined = channel.schedules.find(
      (s) => s.path === linSchedulePath,
    );
    if (!table) {
      return { kind: 'stale-notice', targetName: fallbackName ?? linSchedulePath };
    }
    return {
      kind: 'focus-communication',
      focus: {
        linChannelPath: channel.linIfChannelPath,
        linSubTab: 'schedules',
        linSchedulePath: table.path,
      },
      useFocusAction: true,
    };
  }
  if (linFramePath) {
    const frame = channel.frames.find((f) => f.path === linFramePath);
    if (!frame) {
      return { kind: 'stale-notice', targetName: fallbackName ?? linFramePath };
    }
    return {
      kind: 'focus-communication',
      focus: {
        linChannelPath: channel.linIfChannelPath,
        linSubTab: 'frames',
        linFramePath: frame.path,
      },
      useFocusAction: true,
    };
  }
  return {
    kind: 'focus-communication',
    focus: {
      linChannelPath: channel.linIfChannelPath,
      linSubTab,
    },
    useFocusAction: true,
  };
}

/**
 * Single shared target resolver used by BOTH ArchitectureCanvas cards and Ctrl+P Quick Open.
 * Always revalidates targets against the current projection and LIN projection.
 */
export function resolveModuleNavigation(
  request: ModuleNavigationRequest,
  context: ModuleNavigationContext,
): ModuleNavigationTarget {
  const { moduleId } = request;
  const { projection, linProjection } = context;
  const linStatus = context.linProjectionStatus ?? 'idle';

  // 1. Explicit planned / extension cards (CDD).
  if (moduleId === 'CDD') {
    return {
      kind: 'planned-help',
      name: 'CDD',
      descKey: request.plannedDescKey ?? 'editor.arch.planned.CDD',
    };
  }
  if (request.targetView === 'planned') {
    return {
      kind: 'planned-help',
      name: moduleId,
      descKey: request.plannedDescKey ?? 'editor.arch.planned.generic',
    };
  }

  // 2. Explicit LIN channel, frame, or schedule target (from Ctrl+P or picker selection).
  if (request.linChannelPath) {
    return resolveLinChannelTarget(
      request.linChannelPath,
      request.linSchedulePath,
      request.linSubTab ?? (moduleId === 'LinSM' ? 'schedules' : 'frames'),
      context,
      moduleId,
      request.linFramePath,
    );
  }

  // 3. Explicit ECUC object hit (e.g., Dio/Adc/Pwm/IoHwAb channel object).
  if (request.objectId) {
    const exists = projection?.objects.some((obj) => obj.objectId === request.objectId) ?? false;
    if (!exists) {
      return { kind: 'stale-notice', targetName: moduleId };
    }
    return {
      kind: 'select-object',
      objectId: request.objectId,
      clearTreeFilter: true,
    };
  }

  // 4. M4 LIN modules: Lin, LinIf, LinTrcv -> frames; LinSM -> schedules.
  if (LIN_ARCH_MODULES.has(moduleId)) {
    const targetSubTab: 'frames' | 'schedules' = moduleId === 'LinSM' ? 'schedules' : 'frames';
    if (linStatus === 'loading' && !linProjection) {
      return { kind: 'loading-notice', moduleId };
    }
    const matches = matchingLinChannelsForModule(linProjection, moduleId);
    if (matches.length === 1) {
      return {
        kind: 'focus-communication',
        focus: {
          linChannelPath: matches[0].channel.linIfChannelPath,
          linSubTab: targetSubTab,
        },
        useFocusAction: true,
      };
    }
    if (matches.length > 1) {
      return {
        kind: 'pick-lin-channel',
        moduleId,
        targetSubTab,
        channels: matches,
      };
    }
    // Zero matched channels: prefer module ECUC object if it exists in current project.
    const root = findModuleRootObject(projection, moduleId);
    if (root) {
      return {
        kind: 'select-object',
        objectId: root.objectId,
        clearTreeFilter: true,
      };
    }
    const hasAnyLinRoot = hasAnyLinModuleInProjection(projection);
    return {
      kind: 'unconfigured',
      hint: {
        moduleId,
        reason: hasAnyLinRoot && linStatus === 'error' ? 'linError' : 'notConfigured',
      },
    };
  }

  // 4b. M4 System & Peripheral I/O modules route to the lightweight client-side overview.
  if (SYSTEM_IO_OVERVIEW_MODULES.has(moduleId)) {
    return { kind: 'focus-system-io', moduleId };
  }

  // 4c. BswM & LSduR always target real ECUC root objects (never misrouting to SchedulingView or NM sub-tabs).
  if (moduleId === 'BswM') {
    const roots = findModuleRootObjects(projection, 'BswM');
    if (roots.length === 1) {
      return {
        kind: 'select-object',
        objectId: roots[0].objectId,
        clearTreeFilter: true,
      };
    }
    if (roots.length > 1) {
      return {
        kind: 'pick-module-object',
        moduleId: 'BswM',
        candidates: roots,
      };
    }
    return {
      kind: 'unconfigured',
      hint: { moduleId: 'BswM', reason: 'notConfigured' },
    };
  }

  if (moduleId === 'LSduR') {
    const roots = findModuleRootObjects(projection, 'LSduR');
    if (roots.length === 1) {
      return {
        kind: 'select-object',
        objectId: roots[0].objectId,
        clearTreeFilter: true,
      };
    }
    if (roots.length > 1) {
      return {
        kind: 'pick-module-object',
        moduleId: 'LSduR',
        candidates: roots,
      };
    }
    const inferred = detectInferredLsduR(
      projection,
      context.inspection ?? null,
      context.firstCanChannelId,
    );
    if (inferred.inferred) {
      return {
        kind: 'unconfigured',
        hint: {
          moduleId: 'LSduR',
          reason: 'inferred',
          inferredFrom: inferred.evidence,
          suggestedTargets: inferred.upstreams,
        },
      };
    }
    return {
      kind: 'unconfigured',
      hint: { moduleId: 'LSduR', reason: 'notConfigured' },
    };
  }

  // 5. Remaining M4 ECUC-root modules (MemAcc, CanTrcv).
  if (ECUC_ROOT_M4_MODULES.has(moduleId)) {
    const roots = findModuleRootObjects(projection, moduleId);
    if (roots.length === 1) {
      return {
        kind: 'select-object',
        objectId: roots[0].objectId,
        clearTreeFilter: true,
      };
    }
    if (roots.length > 1) {
      return {
        kind: 'pick-module-object',
        moduleId,
        candidates: roots,
      };
    }
    return {
      kind: 'unconfigured',
      hint: { moduleId, reason: 'notConfigured' },
    };
  }

  // 6. Existing domain modules (SWC/RTE/Os/Det/Dem/NvM/Fee/Fls/Crc/Com/Dcm/PduR/Can*).
  const defaultView = request.targetView ?? defaultViewForModule(moduleId);
  if (defaultView === 'communication') {
    const channel =
      request.targetChannel ??
      (moduleId === 'PduR'
        ? 'GW'
        : moduleId === 'Can'
          ? context.firstCanChannelId
          : moduleId === 'OsekNm'
            ? (context.osekNmTargetChannelId ??
              resolveOsekNmTargetChannelId(projection, context.inspection ?? null))
            : undefined);
    const subTab =
      request.targetCommSubTab ??
      (moduleId === 'CanSM' ||
      moduleId === 'ComM' ||
      moduleId === 'CanNm' ||
      moduleId === 'OsekNm' ||
      moduleId === 'Nm'
        ? 'nm'
        : undefined);
    if (channel || subTab) {
      return {
        kind: 'focus-communication',
        focus: { channel, subTab },
        useFocusAction: false,
      };
    }
    return { kind: 'open-document', document: { kind: 'communication' } };
  }
  if (defaultView === 'diagnostics') {
    const diagTab =
      request.targetDiagTab ??
      (moduleId === 'Dem'
        ? 'dem'
        : moduleId === 'NvM' ||
            moduleId === 'MemIf' ||
            moduleId === 'Fee' ||
            moduleId === 'Fls' ||
            moduleId === 'Crc'
          ? 'nvm'
          : moduleId === 'Dcm'
            ? 'did'
            : undefined);
    return {
      kind: 'focus-diagnostics',
      focus: diagTab ? { tab: diagTab } : null,
    };
  }
  if (defaultView === 'scheduling') {
    return { kind: 'open-document', document: { kind: 'scheduling' } };
  }
  if (defaultView === 'testbench') {
    return { kind: 'open-document', document: { kind: 'testbench' } };
  }
  if (defaultView === 'delivery') {
    return { kind: 'open-document', document: { kind: 'delivery' } };
  }

  const roots = findModuleRootObjects(projection, moduleId);
  if (roots.length === 1) {
    return { kind: 'select-object', objectId: roots[0].objectId, clearTreeFilter: true };
  }
  if (roots.length > 1) {
    return { kind: 'pick-module-object', moduleId, candidates: roots };
  }
  return {
    kind: 'unconfigured',
    hint: { moduleId, reason: 'notConfigured' },
  };
}

function defaultViewForModule(
  moduleId: string,
): NonNullable<ModuleNavigationRequest['targetView']> {
  if (moduleId === 'RTE' || moduleId === 'Os') return 'scheduling';
  if (
    moduleId === 'Dem' ||
    moduleId === 'NvM' ||
    moduleId === 'MemIf' ||
    moduleId === 'Fee' ||
    moduleId === 'Fls' ||
    moduleId === 'Crc' ||
    moduleId === 'Dcm' ||
    moduleId === 'CanTp'
  ) {
    return 'diagnostics';
  }
  if (
    moduleId === 'E2E' ||
    moduleId === 'Com' ||
    moduleId === 'PduR' ||
    moduleId === 'CanSM' ||
    moduleId === 'ComM' ||
    moduleId === 'CanNm' ||
    moduleId === 'OsekNm' ||
    moduleId === 'Nm' ||
    moduleId === 'CanIf' ||
    moduleId === 'Can'
  ) {
    return 'communication';
  }
  return 'configuration';
}

export type ModuleNavigationController = {
  treeFilter?: string;
  setTreeFilter?: (value: string) => void;
  setPlannedModuleHelp: (value: { name: string; description: string } | null) => void;
  setUnconfiguredModuleHint?: (hint: UnconfiguredModuleHint | null) => void;
  setInspectorTab: (tab: 'properties' | 'references' | 'changes' | 'help') => void;
  setInspectorVisible: (visible: boolean) => void;
  guardContext?: (title: Text, action: () => void | Promise<void>) => void | Promise<void>;
  selectObject: (objectId: string) => void | Promise<unknown>;
  clearActiveObject?: (options?: {
    unconfiguredModuleHint?: UnconfiguredModuleHint | null;
  }) => void | Promise<unknown>;
  openDocument: (tab: DocumentTab) => void;
  setCommFocus: (focus: CommFocusRequest | null) => void;
  focusCommunication?: (focus: CommFocusRequest) => void;
  setDiagFocus: (focus: DiagFocusRequest | null) => void;
  setSystemIoFocus?: (focus: SystemIoFocusRequest | null) => void;
  focusSystemIo?: (focus: SystemIoFocusRequest) => void;
  setNotice?: (notice: { tone: 'info' | 'warning' | 'error'; text: Text } | null) => void;
};

export function executeModuleNavigation(
  controller: ModuleNavigationController,
  target: ModuleNavigationTarget,
  options: {
    translate: (key: string) => string;
    onPickLinChannel?: (
      picker: Extract<ModuleNavigationTarget, { kind: 'pick-lin-channel' }>,
    ) => void;
    onPickModuleObject?: (
      picker: Extract<ModuleNavigationTarget, { kind: 'pick-module-object' }>,
    ) => void;
  },
): void {
  if (target.kind === 'pick-lin-channel') {
    options.onPickLinChannel?.(target);
    return;
  }
  if (target.kind === 'pick-module-object') {
    options.onPickModuleObject?.(target);
    return;
  }
  if (target.kind === 'loading-notice') {
    controller.setNotice?.({
      tone: 'info',
      text: composedMessage(
        'editor.arch.linProjectionLoadingNotice',
        {},
        { module: target.moduleId },
      ),
    });
    return;
  }
  if (target.kind === 'stale-notice') {
    controller.setNotice?.({
      tone: 'warning',
      text: composedMessage('editor.arch.staleTargetNotice', {}, { target: target.targetName }),
    });
    return;
  }
  if (target.kind === 'planned-help') {
    controller.setUnconfiguredModuleHint?.(null);
    controller.setPlannedModuleHelp({
      name: target.name,
      description: options.translate(target.descKey),
    });
    controller.setInspectorTab('help');
    controller.setInspectorVisible(true);
    return;
  }

  if (target.kind === 'unconfigured') {
    if (typeof controller.clearActiveObject === 'function') {
      void controller.clearActiveObject({ unconfiguredModuleHint: target.hint });
      return;
    }
    const enterUnconfigured = () => {
      controller.setPlannedModuleHelp(null);
      controller.openDocument({ kind: 'configuration' });
      controller.setUnconfiguredModuleHint?.(target.hint);
    };
    if (typeof controller.guardContext === 'function') {
      void controller.guardContext(message('activity.chooseConfiguration'), enterUnconfigured);
    } else {
      enterUnconfigured();
    }
    return;
  }

  controller.setPlannedModuleHelp(null);

  if (target.kind === 'select-object') {
    controller.setUnconfiguredModuleHint?.(null);
    if (target.clearTreeFilter && controller.treeFilter && controller.setTreeFilter) {
      controller.setTreeFilter('');
    }
    void controller.selectObject(target.objectId);
    return;
  }

  controller.setUnconfiguredModuleHint?.(null);

  if (target.kind === 'focus-communication') {
    if (target.useFocusAction && typeof controller.focusCommunication === 'function') {
      controller.focusCommunication(target.focus);
    } else {
      controller.setCommFocus(target.focus);
      controller.openDocument({ kind: 'communication' });
    }
    return;
  }

  if (target.kind === 'focus-diagnostics') {
    controller.setDiagFocus(target.focus);
    controller.openDocument({ kind: 'diagnostics' });
    return;
  }

  if (target.kind === 'focus-system-io') {
    if (typeof controller.focusSystemIo === 'function') {
      controller.focusSystemIo({ moduleId: target.moduleId });
    } else {
      controller.setSystemIoFocus?.({ moduleId: target.moduleId });
      controller.openDocument({ kind: 'system-io' });
    }
    return;
  }

  controller.openDocument(target.document);
}
