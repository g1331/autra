import type {
  AssemblyProjection,
  ConfigurationChange,
  IntegrationInspection,
  LinCommunicationProjection,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import type { DiagFocusTab } from '../../../app/shellState';
import { moduleLabel, moduleName } from '../../project/projectGroups';
import type { ObjectMarks, TreeNode } from '../../project/projectGroups';
import { buildArchitecturePaths } from './architecturePaths';
import type { ArchPathSpec } from './architecturePaths';
import type { CommunicationModel } from './communication';
import type { DiagnosticsModel } from './diagnostics';
import {
  detectInferredLsduR,
  matchingLinChannelsForModule,
  moduleConfigurationState,
  type LinProjectionStatus,
  type ModuleConfigState,
} from './moduleNavigation';
import {
  OSEK_NM_DEFINITION_PREFIX,
  buildNetworkManagementModel,
  resolveOsekNmTargetChannelId,
} from './networkManagement';
import type { NetworkManagementModel } from './networkManagement';
import type { SchedulingModel } from './scheduling';
import { indexProjection, sameArrayOrBothEmpty, shortDefName } from './shared';

export type ArchRole = 'blue' | 'gold' | 'purple' | 'teal' | 'neutral';

export type ArchModuleNode = {
  id: string;
  label: string;
  role: ArchRole;
  present: boolean;
  configState: ModuleConfigState;
  planned: boolean;
  objectId: string | null;
  errors: number;
  warnings: number;
  modified: boolean;
  metric: string;
  targetView:
    | 'communication'
    | 'diagnostics'
    | 'scheduling'
    | 'testbench'
    | 'configuration'
    | 'delivery'
    | 'planned';
  targetChannel?: string;
  targetCommSubTab?: 'matrix' | 'nm';
  targetDiagTab?: DiagFocusTab;
  plannedDescKey?: string;
  plannedTag?: string | null;
};

export type ArchSwcCard = {
  id: string;
  name: string;
  objectId: string | null;
  portCount: number;
  periodMs: number | null;
  errors: number;
  instancePath?: string | null;
  typePath?: string | null;
  compositionPath?: string | null;
  instancePaths?: string[];
};

export type ArchModuleCounts = {
  xcpPdus: number;
  xcpRegions: number;
  wdgEntities: number;
  wdgDevices: number;
  wdgSettings: number;
  gptChannels: number;
  memAccAreas: number;
  memAccSubAreas: number;
  dioChannels: number;
  adcGroups: number;
  pwmChannels: number;
  ioLinkedDrivers: ('Dio' | 'Adc' | 'Pwm')[];
  ioSignalCount: number;
  linChannels: number;
  linFrames: number;
  linSchedules: number;
  linTrcvChannels: number;
  linSmChannels: number;
  hasLin: boolean;
  hasCan: boolean;
};

export type ArchitectureModel = {
  swcs: ArchSwcCard[];
  modules: Record<string, ArchModuleNode>;
  paths: Record<string, ArchPathSpec>;
  counts: ArchModuleCounts;
  summary: {
    channels: number;
    frames: number;
    signals: number;
    udsServices: number;
    dids: number;
    tasks: number;
    swcs: number;
    connectors: number;
    runnables: number;
    ports: number;
  };
};

type ArchCacheEntry = {
  tree: readonly TreeNode[];
  marks: ReadonlyMap<string, ObjectMarks>;
  inspection: IntegrationInspection | null;
  comm: CommunicationModel;
  diag: DiagnosticsModel;
  sched: SchedulingModel;
  changes: readonly ConfigurationChange[];
  nm: NetworkManagementModel | undefined;
  assembly: AssemblyProjection | null | undefined;
  linProjection: LinCommunicationProjection | null | undefined;
  linProjectionStatus: LinProjectionStatus | undefined;
  result: ArchitectureModel;
};

const architectureModelCache = new WeakMap<ProjectProjection, ArchCacheEntry>();

export function buildArchitectureModel(
  projection: ProjectProjection | null,
  tree: readonly TreeNode[],
  marks: ReadonlyMap<string, ObjectMarks>,
  inspection: IntegrationInspection | null,
  comm: CommunicationModel,
  diag: DiagnosticsModel,
  sched: SchedulingModel,
  changes: readonly ConfigurationChange[] = [],
  nmOverride?: NetworkManagementModel,
  assembly?: AssemblyProjection | null,
  linProjection?: LinCommunicationProjection | null,
  linProjectionStatus?: LinProjectionStatus,
): ArchitectureModel {
  if (projection) {
    const cached = architectureModelCache.get(projection);
    if (
      cached &&
      cached.tree === tree &&
      cached.marks === marks &&
      cached.inspection === inspection &&
      cached.comm === comm &&
      cached.diag === diag &&
      cached.sched === sched &&
      sameArrayOrBothEmpty(cached.changes, changes) &&
      cached.nm === nmOverride &&
      cached.assembly === assembly &&
      cached.linProjection === linProjection &&
      cached.linProjectionStatus === linProjectionStatus
    ) {
      return cached.result;
    }
  }
  const result = computeArchitectureModel(
    projection,
    tree,
    marks,
    inspection,
    comm,
    diag,
    sched,
    changes,
    nmOverride,
    assembly,
    linProjection ?? null,
    linProjectionStatus ?? 'idle',
  );
  if (projection) {
    architectureModelCache.set(projection, {
      tree,
      marks,
      inspection,
      comm,
      diag,
      sched,
      changes,
      nm: nmOverride,
      assembly,
      linProjection,
      linProjectionStatus,
      result,
    });
  }
  return result;
}

function resolveRootModuleName(
  obj: ObjectProjection | undefined,
  objectById: ReadonlyMap<string, ObjectProjection>,
): string | null {
  let cur = obj;
  let guard = 0;
  while (cur && guard < 32) {
    if (cur.kind === 'ECUC-MODULE-CONFIGURATION-VALUES') {
      return moduleLabel(cur);
    }
    const inferred = moduleName(cur);
    if (!cur.parentId) return inferred;
    const parent = objectById.get(cur.parentId);
    if (!parent) return inferred;
    cur = parent;
    guard += 1;
  }
  return null;
}

function computeArchitectureModel(
  projection: ProjectProjection | null,
  tree: readonly TreeNode[],
  marks: ReadonlyMap<string, ObjectMarks>,
  inspection: IntegrationInspection | null,
  comm: CommunicationModel,
  diag: DiagnosticsModel,
  sched: SchedulingModel,
  changes: readonly ConfigurationChange[] = [],
  nmOverride?: NetworkManagementModel,
  assembly?: AssemblyProjection | null,
  linProjection: LinCommunicationProjection | null = null,
  linProjectionStatus: LinProjectionStatus = 'idle',
): ArchitectureModel {
  const moduleNodes = new Map<
    string,
    { objectId: string; mark: ObjectMarks | undefined; count: number }
  >();
  const countDesc = (node: TreeNode): number =>
    node.children.reduce((sum, child) => sum + 1 + countDesc(child), 0);

  const modGroup = tree.find((node) => node.key === 'group:modules')?.children ?? [];
  for (const node of modGroup) {
    if (node.type !== 'object') continue;
    const name = moduleLabel(node.object);
    if (name === 'OsekNm' && node.object.definitionId !== OSEK_NM_DEFINITION_PREFIX) {
      continue;
    }
    if (!moduleNodes.has(name)) {
      moduleNodes.set(name, {
        objectId: node.key,
        mark: marks.get(node.key),
        count: countDesc(node),
      });
    }
  }

  // SWC cards from real project objects + composition contract
  const swcs: ArchSwcCard[] = [];
  const plan = inspection?.description ?? null;
  const lookup = indexProjection(projection);
  let totalRunnables = 0;
  const usedIds = new Set<string>();
  function swcId(name: string, path: string) {
    const base = `SWC_${name}`;
    const id = usedIds.has(base) ? `SWC_${path}` : base;
    usedIds.add(id);
    return id;
  }

  if (assembly && assembly.instances.length > 0) {
    const typeCounts = new Map<string, number>();
    for (const inst of assembly.instances) {
      typeCounts.set(inst.typePath, (typeCounts.get(inst.typePath) ?? 0) + 1);
    }
    const seenRunnables = new Set<string>();
    for (const inst of assembly.instances) {
      const instShort = inst.path.split('/').at(-1) ?? inst.path;
      const typeShort = inst.typePath.split('/').at(-1) ?? inst.typePath;
      const shared = (typeCounts.get(inst.typePath) ?? 0) > 1;
      const instObj = lookup.objectByPath.get(inst.path) ?? lookup.objectByPath.get(inst.typePath);
      const ports = assembly.ports.filter((p) => p.endpoint.context === inst.path);
      const instEvents = assembly.events.filter((e) => e.instance === inst.path);
      for (const ev of instEvents) {
        if (ev.runnable) seenRunnables.add(`${inst.path}:${ev.runnable}`);
      }
      const timing = instEvents.find((e) => e.kind === 'TIMING-EVENT' && e.periodSeconds);
      const periodSec = timing?.periodSeconds
        ? Number.parseFloat(timing.periodSeconds)
        : Number.NaN;
      const periodMs =
        Number.isFinite(periodSec) && periodSec > 0 ? Math.round(periodSec * 1000) : null;
      swcs.push({
        id: swcId(instShort, inst.path),
        name: shared ? `${instShort} (${typeShort})` : instShort,
        objectId: instObj?.objectId ?? null,
        portCount: ports.length,
        periodMs,
        errors: instObj ? (marks.get(instObj.objectId)?.errors ?? 0) : 0,
        instancePath: inst.path,
        typePath: inst.typePath,
        compositionPath: inst.composition,
        instancePaths: [inst.path],
      });
    }
    totalRunnables = seenRunnables.size;
  } else if (plan?.composition?.components?.length) {
    for (const comp of plan.composition.components) {
      const name =
        comp.instance?.split('/').at(-1) ??
        comp.component?.split('/').at(-1) ??
        comp.component ??
        'SWC';
      const obj = lookup.objectByPath.get(comp.instance) ?? lookup.objectByPath.get(comp.component);
      const dataPorts = comp.dataPorts ?? [];
      const operations = comp.operations ?? [];
      const modePorts = comp.modePorts ?? [];
      const runnables = comp.runnables ?? [];
      const portCount = dataPorts.length + operations.length + modePorts.length;
      const periodic = runnables.find((r) => r.periodMs !== null)?.periodMs ?? null;
      totalRunnables += runnables.length;
      const matchingInstances = assembly
        ? assembly.instances.filter((i) => i.typePath === comp.component).map((i) => i.path)
        : comp.instance
          ? [comp.instance]
          : [];
      swcs.push({
        id: swcId(name, comp.instance),
        name,
        objectId: obj?.objectId ?? null,
        portCount,
        periodMs: periodic,
        errors: obj ? (marks.get(obj.objectId)?.errors ?? 0) : 0,
        instancePath:
          comp.instance ?? (matchingInstances.length === 1 ? matchingInstances[0] : null),
        typePath: comp.component ?? null,
        compositionPath:
          comp.instance && comp.instance.includes('/')
            ? comp.instance.slice(0, comp.instance.lastIndexOf('/'))
            : null,
        instancePaths: matchingInstances,
      });
    }
  } else if (projection) {
    for (const obj of projection.objects) {
      if (obj.kind !== 'APPLICATION-SW-COMPONENT-TYPE') continue;
      const kids = lookup.childrenByParent.get(obj.objectId) ?? [];
      const portCount = kids.filter(
        (k) => k.kind === 'P-PORT-PROTOTYPE' || k.kind === 'R-PORT-PROTOTYPE',
      ).length;
      const matchingInstances = assembly
        ? assembly.instances.filter((i) => i.typePath === obj.path).map((i) => i.path)
        : projection.references
            .filter((r) => r.targetId === obj.objectId)
            .map((r) => lookup.objectById.get(r.objectId))
            .filter((src): src is NonNullable<typeof src> =>
              Boolean(src && src.kind === 'SW-COMPONENT-PROTOTYPE'),
            )
            .map((src) => src.path);
      swcs.push({
        id: `SWC_${obj.shortName}`,
        name: obj.shortName,
        objectId: obj.objectId,
        portCount,
        periodMs: null,
        errors: marks.get(obj.objectId)?.errors ?? 0,
        instancePath: matchingInstances.length === 1 ? matchingInstances[0] : null,
        typePath: obj.path,
        compositionPath: null,
        instancePaths: matchingInstances,
      });
    }
  }

  // Extract real ECUC module-to-module references & container counts from projection.
  const moduleRootByObjId = new Map<string, string>();
  const containersByDef = new Map<string, ObjectProjection[]>();
  for (const obj of projection?.objects ?? []) {
    const mod = resolveRootModuleName(obj, lookup.objectById);
    if (mod) moduleRootByObjId.set(obj.objectId, mod);
    const defShort = shortDefName(obj.definitionId);
    if (defShort) {
      let bucket = containersByDef.get(defShort);
      if (!bucket) containersByDef.set(defShort, (bucket = []));
      bucket.push(obj);
    }
  }

  const moduleRefEdges = new Set<string>();
  const refDefsByPair = new Map<string, Set<string>>();
  const pduTargetsByModule = new Map<string, Set<string>>();

  const recordRef = (
    srcObjId: string,
    targetObj: ObjectProjection | undefined,
    defName: string,
  ) => {
    if (!targetObj) return;
    const srcMod = moduleRootByObjId.get(srcObjId);
    const dstMod = moduleRootByObjId.get(targetObj.objectId);
    if (srcMod && dstMod && srcMod !== dstMod) {
      const pairKey = `${srcMod}->${dstMod}`;
      moduleRefEdges.add(pairKey);
      let defs = refDefsByPair.get(pairKey);
      if (!defs) refDefsByPair.set(pairKey, (defs = new Set()));
      if (defName) defs.add(defName);
    }
    if (srcMod && (dstMod === 'EcuC' || targetObj.path.includes('/EcuC/'))) {
      let targets = pduTargetsByModule.get(srcMod);
      if (!targets) pduTargetsByModule.set(srcMod, (targets = new Set()));
      targets.add(targetObj.path);
    }
  };

  for (const ref of projection?.references ?? []) {
    const targetObj = ref.targetId ? lookup.objectById.get(ref.targetId) : undefined;
    const field = lookup.byFieldId.get(ref.fieldId);
    recordRef(ref.objectId, targetObj, shortDefName(field?.definitionId ?? ref.fieldId ?? ''));
  }
  for (const field of projection?.fields ?? []) {
    if (field.reference?.state !== 'explicit') continue;
    const refTargetId =
      field.reference.target?.kind === 'existing' ? field.reference.target.objectId : undefined;
    const targetObj =
      (refTargetId ? lookup.objectById.get(refTargetId) : undefined) ??
      (field.reference.rawPath ? lookup.objectByPath.get(field.reference.rawPath) : undefined);
    recordRef(field.objectId, targetObj, shortDefName(field.definitionId));
  }

  const hasModuleRef = (fromMod: string, toMod: string, defHint?: string): boolean => {
    const key = `${fromMod}->${toMod}`;
    if (!moduleRefEdges.has(key)) return false;
    if (!defHint) return true;
    const defs = refDefsByPair.get(key);
    if (!defs || defs.size === 0) return true;
    for (const def of defs) {
      if (def.includes(defHint)) return true;
    }
    return false;
  };

  const hasSharedPduBetween = (modA: string, modB: string): boolean => {
    const setA = pduTargetsByModule.get(modA);
    const setB = pduTargetsByModule.get(modB);
    if (!setA || !setB) return false;
    for (const pdu of setA) {
      if (setB.has(pdu)) return true;
    }
    return false;
  };

  const info = (name: string) => moduleNodes.get(name);
  const makeModule = (
    id: string,
    role: ArchRole,
    metric: string,
    targetView: ArchModuleNode['targetView'],
    options?: {
      planned?: boolean;
      presentOverride?: boolean;
      configStateOverride?: ModuleConfigState;
      extraErrors?: number;
      targetChannel?: string;
      targetCommSubTab?: 'matrix' | 'nm';
      targetDiagTab?: DiagFocusTab;
      plannedDescKey?: string;
      plannedTag?: string | null;
    },
  ): ArchModuleNode => {
    const found = info(id);
    const present = options?.presentOverride ?? Boolean(found);
    const planned = Boolean(options?.planned) && !present;
    const configState =
      options?.configStateOverride ??
      moduleConfigurationState(id, projection, linProjection, linProjectionStatus, present);
    const plannedTag = planned
      ? options?.plannedTag !== undefined
        ? options.plannedTag
        : 'planned'
      : null;
    return {
      id,
      label: id,
      role,
      present,
      configState,
      planned,
      objectId: found?.objectId ?? null,
      errors: (found?.mark?.errors ?? 0) + (options?.extraErrors ?? 0),
      warnings: found?.mark?.warnings ?? 0,
      modified: Boolean(found?.mark?.modified || found?.mark?.unapplied),
      metric,
      targetView: planned ? 'planned' : targetView,
      targetChannel: options?.targetChannel,
      targetCommSubTab: options?.targetCommSubTab,
      targetDiagTab: options?.targetDiagTab,
      plannedDescKey: options?.plannedDescKey,
      plannedTag,
    };
  };

  const nm = nmOverride ?? buildNetworkManagementModel(projection, inspection, changes, comm, diag);
  const modeRulesCount = plan?.modeRuntime?.rules.length ?? 0;
  const reqIdText = diag.params.find((p) => p.id === 'reqId')?.displayValue ?? '—';
  const respIdText = diag.params.find((p) => p.id === 'respId')?.displayValue ?? '—';
  const nCrText = diag.params.find((p) => p.id === 'nCr')?.displayValue ?? '—';
  const canSummary = comm.channels.length
    ? comm.channels
        .map((ch) => `${ch.id} ${ch.fdEnabled ? 'FD' : 'Classic'} (${ch.maxDlc}B)`)
        .join(' · ')
    : `${info('Can')?.count ?? 0}`;

  const linChannels = linProjection?.channels ?? [];
  const linMatchesForLin = matchingLinChannelsForModule(linProjection, 'Lin');
  const linMatchesForLinIf = matchingLinChannelsForModule(linProjection, 'LinIf');
  const linMatchesForLinTrcv = matchingLinChannelsForModule(linProjection, 'LinTrcv');
  const linMatchesForLinSm = matchingLinChannelsForModule(linProjection, 'LinSM');

  const demPresent = diag.dem.available;
  const nvmPresent = diag.nvm.available;
  const feePresent = Boolean(diag.nvm.feeObjectId || info('Fee') || plan?.persistence);
  const memIfPresent = Boolean(info('MemIf') || feePresent || plan?.persistence);
  // Honest MemAcc presence check: only configured when the project declares a MemAcc module root.
  const memAccPresent = Boolean(info('MemAcc'));
  const flsPresent = Boolean(info('Fls') || feePresent || plan?.persistence);
  const canPresent = Boolean(
    info('Can') || info('CanIf') || info('CanTp') || comm.channels.length > 0,
  );
  const lsdurInference = detectInferredLsduR(projection, inspection, comm.channels[0]?.id);
  const lsdurPresent = Boolean(info('LSduR') || lsdurInference.inferred);
  const commPresent = Boolean(info('ComM') || nm.hasComM);
  const canSmFull = Boolean(info('CanSM') || nm.hasCanSm);
  const canSmPresent = Boolean(canSmFull || (canPresent && plan?.modeRuntime));
  const canNmPresent = Boolean(info('CanNm') || nm.hasCanNm);
  const osekNmPresent = nm.osekNmCount > 0;
  const canTrcvPresent = Boolean(info('CanTrcv'));
  const xcpPresent = Boolean(info('Xcp'));
  const crcPresent = Boolean(info('Crc') || plan?.persistence || diag.nvm.blocks.length);
  const nmPresent = Boolean(info('Nm') || nm.hasCanNm || nm.hasOsekNm);

  // M4 honest presence checks: never infer IoHwAb from Dio / Adc / Pwm!
  const wdgMPresent = Boolean(info('WdgM'));
  const wdgIfPresent = Boolean(info('WdgIf'));
  const wdgPresent = Boolean(info('Wdg'));
  const gptPresent = Boolean(info('Gpt'));
  const ioHwAbPresent = Boolean(info('IoHwAb'));
  const dioPresent = Boolean(info('Dio'));
  const adcPresent = Boolean(info('Adc'));
  const pwmPresent = Boolean(info('Pwm'));

  const linPresent = Boolean(info('Lin') || linMatchesForLin.length > 0);
  const linIfPresent = Boolean(info('LinIf') || linMatchesForLinIf.length > 0);
  const linTrcvPresent = Boolean(info('LinTrcv') || linMatchesForLinTrcv.length > 0);
  const linSmPresent = Boolean(info('LinSM') || linMatchesForLinSm.length > 0);
  const hasLin = Boolean(linPresent || linIfPresent || linTrcvPresent || linSmPresent);

  const ecuMPresent = Boolean(info('EcuM') || plan?.modeRuntime);
  const canNmVariant = nm.globalPassiveMode ? 'PASSIVE' : 'FULL';
  const osekNmVariant = nm.osekGlobalPassiveMode ? 'PASSIVE' : 'FULL';
  const osekNmTargetChannel = resolveOsekNmTargetChannelId(projection, inspection, changes, nm);
  const ecuMHasGoDown = Boolean(demPresent || nvmPresent || canNmPresent || osekNmPresent);

  // Real Watchdog / Timer / IO / LIN evidence
  const wdgMToWdgIf = wdgMPresent && wdgIfPresent && hasModuleRef('WdgM', 'WdgIf');
  const wdgIfToWdg = wdgIfPresent && wdgPresent && hasModuleRef('WdgIf', 'Wdg');
  const osGptLinked = Boolean(info('Os')) && gptPresent && hasModuleRef('Os', 'Gpt');

  const ioHwAbToDio = ioHwAbPresent && dioPresent && hasModuleRef('IoHwAb', 'Dio');
  const ioHwAbToAdc = ioHwAbPresent && adcPresent && hasModuleRef('IoHwAb', 'Adc');
  const ioHwAbToPwm = ioHwAbPresent && pwmPresent && hasModuleRef('IoHwAb', 'Pwm');

  // Identify SWCs mapped specifically to IoHwAb signals (via IoHwAbRtePortName or assembly connectors)
  const ioLinkedDrivers: ('Dio' | 'Adc' | 'Pwm')[] = [
    ...(ioHwAbToDio ? (['Dio'] as const) : []),
    ...(ioHwAbToAdc ? (['Adc'] as const) : []),
    ...(ioHwAbToPwm ? (['Pwm'] as const) : []),
  ];

  const swcByPortName = new Map<string, Set<string>>();
  const addSwcPort = (portName: string, swcId: string) => {
    const trimmed = portName.trim();
    if (!trimmed) return;
    let bucket = swcByPortName.get(trimmed);
    if (!bucket) swcByPortName.set(trimmed, (bucket = new Set()));
    bucket.add(swcId);
  };
  for (const swc of swcs) {
    if (assembly && swc.instancePath) {
      for (const p of assembly.ports) {
        if (p.endpoint.context === swc.instancePath) addSwcPort(p.endpoint.port, swc.id);
      }
    }
    if (plan?.composition?.components && swc.typePath) {
      const comp = plan.composition.components.find((c) => c.component === swc.typePath);
      for (const dp of comp?.dataPorts ?? []) addSwcPort(dp.name, swc.id);
      for (const op of comp?.operations ?? []) addSwcPort(op.port, swc.id);
    }
    if (swc.objectId) {
      for (const child of lookup.childrenByParent.get(swc.objectId) ?? []) {
        if (child.kind === 'P-PORT-PROTOTYPE' || child.kind === 'R-PORT-PROTOTYPE') {
          addSwcPort(child.shortName, swc.id);
        }
      }
    }
  }

  const dioSwcIds = new Set<string>();
  const adcSwcIds = new Set<string>();
  const pwmSwcIds = new Set<string>();
  const ioSwcIds = new Set<string>();

  if (ioHwAbPresent) {
    // 1. Assembly connectors directly wired to an IoHwAb component instance
    if (assembly) {
      const ioHwAbContexts = new Set(
        assembly.instances
          .filter((inst) => inst.typePath.split('/').at(-1) === 'IoHwAb')
          .map((inst) => inst.path),
      );
      for (const conn of assembly.connectors) {
        const fromIsIo = ioHwAbContexts.has(conn.from.context);
        const toIsIo = ioHwAbContexts.has(conn.to.context);
        if (!fromIsIo && !toIsIo) continue;
        const peerCtx = fromIsIo ? conn.to.context : conn.from.context;
        const matchedSwc = swcs.find((s) => s.instancePath === peerCtx);
        if (matchedSwc) ioSwcIds.add(matchedSwc.id);
      }
    }

    // 2. IoHwAbDigitalSignal / IoHwAbAnalogSignal / IoHwAbPwmSignal -> IoHwAbRtePortName
    const fieldsByObjId = new Map<
      string,
      typeof projection extends null ? never : NonNullable<typeof projection>['fields']
    >();
    for (const f of projection?.fields ?? []) {
      if (moduleRootByObjId.get(f.objectId) !== 'IoHwAb') continue;
      let list = fieldsByObjId.get(f.objectId);
      if (!list) fieldsByObjId.set(f.objectId, (list = []));
      list.push(f);
    }
    const collectIoSignalSwcs = (defName: string, targetSet: Set<string>) => {
      for (const sigObj of containersByDef.get(defName) ?? []) {
        const sigFields = fieldsByObjId.get(sigObj.objectId) ?? [];
        const portField = sigFields.find(
          (f) => shortDefName(f.definitionId) === 'IoHwAbRtePortName',
        );
        const portName =
          portField?.current.state === 'explicit' ? portField.current.value.lexeme : null;
        if (!portName) continue;
        for (const swcId of swcByPortName.get(portName) ?? []) {
          targetSet.add(swcId);
          ioSwcIds.add(swcId);
        }
      }
    };
    collectIoSignalSwcs('IoHwAbDigitalSignal', dioSwcIds);
    collectIoSignalSwcs('IoHwAbAnalogSignal', adcSwcIds);
    collectIoSignalSwcs('IoHwAbPwmSignal', pwmSwcIds);
  }

  const linIfToLin =
    linIfPresent &&
    linPresent &&
    (linChannels.some((ch) => Boolean(ch.linIfChannelPath && ch.linChannelPath)) ||
      hasModuleRef('LinIf', 'Lin'));
  const linIfToLinTrcv =
    linIfPresent &&
    linTrcvPresent &&
    (linChannels.some((ch) => Boolean(ch.linIfChannelPath && ch.linTrcvChannelPath)) ||
      hasModuleRef('LinIf', 'LinTrcv'));
  const hasResolvedLinPdu = linChannels.some((ch) =>
    ch.frames.some((frame) => frame.pduResolved && Boolean(frame.pduRef)),
  );
  const pduRToLinIf =
    Boolean(info('PduR')) &&
    linIfPresent &&
    (hasResolvedLinPdu || hasModuleRef('PduR', 'LinIf') || hasSharedPduBetween('PduR', 'LinIf'));
  const comToPduRForLin =
    Boolean(info('Com')) &&
    pduRToLinIf &&
    (hasResolvedLinPdu ||
      hasSharedPduBetween('Com', 'LinIf') ||
      hasModuleRef('Com', 'PduR') ||
      hasModuleRef('PduR', 'Com'));
  const commToLinSm =
    commPresent &&
    linSmPresent &&
    (linChannels.some((ch) => Boolean(ch.commChannelPath && ch.linSmChannelPath)) ||
      hasModuleRef('LinSM', 'ComM'));
  const linSmToLinIf =
    linSmPresent &&
    linIfPresent &&
    (linChannels.some((ch) => Boolean(ch.linSmChannelPath && ch.linIfChannelPath)) ||
      hasModuleRef('LinSM', 'LinIf'));
  const bswMHasLinSmIndication = Boolean(
    containersByDef.get('BswMLinSMIndication')?.length ||
    hasModuleRef('BswM', 'LinSM') ||
    hasModuleRef('LinSM', 'BswM') ||
    plan?.modeRuntime?.rules.some((rule) =>
      `${rule.path} ${rule.channel} ${rule.condition} ${rule.action}`.includes('LinSM'),
    ),
  );
  const linSmToBswM = linSmPresent && Boolean(info('BswM')) && bswMHasLinSmIndication;
  const linWakeupToEcuM = ecuMPresent && linPresent && hasModuleRef('Lin', 'EcuM', 'Wakeup');
  const linTrcvWakeupToEcuM =
    ecuMPresent && linTrcvPresent && hasModuleRef('LinTrcv', 'EcuM', 'Wakeup');

  // Module container / projection counts for honest card subtitles
  const xcpPdus =
    (containersByDef.get('XcpRxPdu')?.length ?? 0) +
      (containersByDef.get('XcpTxPdu')?.length ?? 0) ||
    (containersByDef.get('XcpPdu')?.length ?? 0);
  const xcpRegions = containersByDef.get('AutraXcpMemoryRegion')?.length ?? 0;
  const wdgEntities = containersByDef.get('WdgMSupervisedEntity')?.length ?? 0;
  const wdgDevices = containersByDef.get('WdgIfDevice')?.length ?? 0;
  const wdgSettings = containersByDef.get('WdgSettingsConfig')?.length ?? 0;
  const gptChannels = containersByDef.get('GptChannelConfiguration')?.length ?? 0;
  const memAccAreas = containersByDef.get('MemAccAddressAreaConfiguration')?.length ?? 0;
  const memAccSubAreas = containersByDef.get('MemAccSubAddressAreaConfiguration')?.length ?? 0;
  const dioChannels = containersByDef.get('DioChannel')?.length ?? 0;
  const adcGroups = containersByDef.get('AdcGroup')?.length ?? 0;
  const pwmChannels = containersByDef.get('PwmChannel')?.length ?? 0;
  const ioSignalCount =
    (containersByDef.get('IoHwAbDigitalSignal')?.length ?? 0) +
    (containersByDef.get('IoHwAbAnalogSignal')?.length ?? 0) +
    (containersByDef.get('IoHwAbPwmSignal')?.length ?? 0);
  const linFrameCount = linChannels.reduce((sum, ch) => sum + ch.frames.length, 0);
  const linScheduleCount = linChannels.reduce(
    (sum, ch) => sum + ch.schedules.filter((s) => !s.isNullSchedule).length,
    0,
  );
  const linChannelCount = linMatchesForLin.length || containersByDef.get('LinChannel')?.length || 0;
  const linIfChannelCount =
    linMatchesForLinIf.length || containersByDef.get('LinIfChannel')?.length || 0;
  const linTrcvChannelCount =
    linMatchesForLinTrcv.length || containersByDef.get('LinTrcvChannel')?.length || 0;
  const linSmChannelCount =
    linMatchesForLinSm.length || containersByDef.get('LinSMChannel')?.length || 0;

  const commBusLabel =
    canSmFull && linSmPresent
      ? 'CAN / LIN'
      : linSmPresent && !canSmFull
        ? 'LIN'
        : canSmFull
          ? 'CAN'
          : 'CDD';

  const modules: Record<string, ArchModuleNode> = {
    RTE: makeModule(
      'Rte',
      'teal',
      `${totalRunnables || sched.tasks.length} Runnable · ${sched.ports.length} Port · ${sched.tasks.length} Slot`,
      'scheduling',
    ),
    Os: makeModule('Os', 'teal', `${sched.tasks.length} · SC1`, 'scheduling'),
    EcuM: makeModule(
      'EcuM',
      ecuMPresent ? 'teal' : 'neutral',
      ecuMPresent ? (ecuMHasGoDown ? 'Startup / GoDown' : 'Startup / Run') : '',
      'configuration',
      { presentOverride: ecuMPresent },
    ),
    BswM: makeModule(
      'BswM',
      info('BswM') ? 'teal' : 'neutral',
      modeRulesCount > 0 ? `${modeRulesCount} Mode` : `${info('BswM')?.count ?? 0}`,
      'configuration',
    ),
    Det: makeModule(
      'Det',
      'teal',
      info('Det') ? `${info('Det')!.count}` : 'Host Hook',
      'configuration',
    ),
    Dem: makeModule(
      'Dem',
      demPresent ? 'gold' : 'neutral',
      demPresent ? `${diag.dem.events.length} Ev · ${diag.dem.dtcCount} DTC` : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: demPresent,
        targetDiagTab: 'dem',
      },
    ),
    Xcp: makeModule(
      'Xcp',
      xcpPresent ? 'gold' : 'neutral',
      xcpPresent ? (xcpRegions > 0 ? `${xcpPdus} PDU · ${xcpRegions} RAM` : `${xcpPdus} PDU`) : '',
      'configuration',
      { presentOverride: xcpPresent },
    ),
    FiM: makeModule(
      'FiM',
      info('FiM') ? 'gold' : 'neutral',
      info('FiM') ? `${containersByDef.get('FiMFID')?.length ?? 0} FID` : '',
      'configuration',
    ),
    WdgM: makeModule(
      'WdgM',
      wdgMPresent ? 'teal' : 'neutral',
      wdgMPresent ? `${wdgEntities} SE` : '',
      'configuration',
      { presentOverride: wdgMPresent },
    ),
    WdgIf: makeModule(
      'WdgIf',
      wdgIfPresent ? 'teal' : 'neutral',
      wdgIfPresent ? `${wdgDevices} Dev` : '',
      'configuration',
      { presentOverride: wdgIfPresent },
    ),
    NvM: makeModule(
      'NvM',
      nvmPresent ? 'teal' : 'neutral',
      nvmPresent ? `${diag.nvm.blocks.length} Block · CRC` : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: nvmPresent,
        targetDiagTab: 'nvm',
      },
    ),
    Fee: makeModule(
      'Fee',
      feePresent ? 'teal' : 'neutral',
      feePresent ? 'Dual-Bank · Fls' : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: feePresent,
        targetDiagTab: 'nvm',
      },
    ),
    MemIf: makeModule(
      'MemIf',
      memIfPresent ? 'teal' : 'neutral',
      memIfPresent ? 'Device Routing' : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: memIfPresent,
        targetDiagTab: 'nvm',
      },
    ),
    MemAcc: makeModule(
      'MemAcc',
      memAccPresent ? 'teal' : 'neutral',
      memAccPresent
        ? memAccSubAreas > 0
          ? `${memAccAreas} Area · ${memAccSubAreas} Sub`
          : `${memAccAreas} Area`
        : '',
      'configuration',
      {
        planned: false,
        presentOverride: memAccPresent,
      },
    ),
    Fls: makeModule(
      'Fls',
      flsPresent ? 'teal' : 'neutral',
      flsPresent ? 'Virtual NOR' : '',
      'diagnostics',
      {
        planned: false,
        presentOverride: flsPresent,
        targetDiagTab: 'nvm',
      },
    ),
    Crc: makeModule(
      'Crc',
      crcPresent ? 'teal' : 'neutral',
      crcPresent ? 'CRC' : '',
      'diagnostics',
      {
        // The generated persistence layout uses Crc even without a separate ECUC module.
        presentOverride: crcPresent,
        targetDiagTab: 'nvm',
      },
    ),
    E2E: makeModule('E2E', 'blue', 'P01 / P02 / P05', 'communication', {
      presentOverride: projection?.fields.some(
        (field) =>
          shortDefName(field.definitionId) === 'ComIPduCallout' &&
          field.current.state === 'explicit' &&
          /^E2E_P0[125]_/.test(field.current.value.lexeme),
      ),
    }),
    Com: makeModule('Com', 'blue', `${comm.totalFrames} / ${comm.totalSignals}`, 'communication', {
      extraErrors: comm.totalBitIssues,
    }),
    Dcm: makeModule(
      'Dcm',
      'gold',
      `${diag.enabledServiceCount} UDS · ${diag.dids.length} DID${diag.routines.length ? ` · ${diag.routines.length} Rtn` : ''}`,
      'diagnostics',
      { targetDiagTab: 'did' },
    ),
    CanSM: makeModule(
      'CanSM',
      canSmPresent ? 'blue' : 'neutral',
      canSmFull
        ? `${nm.canSmCount || comm.channels.length || 1} Ch · L1/L2 BOR`
        : canSmPresent
          ? 'CDD'
          : '',
      'communication',
      {
        planned: false,
        presentOverride: canSmPresent,
        targetCommSubTab: 'nm',
      },
    ),
    ComM: makeModule(
      'ComM',
      commPresent ? 'blue' : 'neutral',
      commPresent ? `${nm.comMCount || linSmChannelCount || 1} Ch · ${commBusLabel}` : '',
      'communication',
      {
        planned: false,
        presentOverride: commPresent,
        targetCommSubTab: 'nm',
      },
    ),
    CanNm: makeModule(
      'CanNm',
      canNmPresent ? 'blue' : 'neutral',
      canNmPresent ? `${nm.canNmCount || 1} Ch · ${canNmVariant}` : '',
      'communication',
      {
        planned: false,
        presentOverride: canNmPresent,
        targetCommSubTab: 'nm',
      },
    ),
    OsekNm: makeModule(
      'OsekNm',
      osekNmPresent ? 'blue' : 'neutral',
      osekNmPresent ? `${nm.osekNmCount} Ch · ${osekNmVariant}` : '',
      'communication',
      {
        planned: false,
        presentOverride: osekNmPresent,
        targetChannel: osekNmTargetChannel,
        targetCommSubTab: 'nm',
      },
    ),
    Nm: makeModule(
      'Nm',
      nmPresent ? 'blue' : 'neutral',
      nmPresent ? 'NM Interface' : '',
      'communication',
      {
        // The CAN network-management configuration also generates the Nm facade.
        presentOverride: nmPresent,
        targetCommSubTab: 'nm',
      },
    ),
    PduR: makeModule(
      'PduR',
      'blue',
      `${comm.routes.length} / ${comm.gatewayCount} GW`,
      'communication',
      { targetChannel: 'GW' },
    ),
    CanTp: makeModule(
      'CanTp',
      'gold',
      `${reqIdText}→${respIdText} · N_Cr ${nCrText}`,
      'diagnostics',
    ),
    LSduR: makeModule(
      'LSduR',
      lsdurPresent ? 'blue' : 'neutral',
      lsdurPresent ? 'PduR / CanTp ↔ CanIf' : '',
      'configuration',
      {
        planned: false,
        presentOverride: lsdurPresent,
        configStateOverride: info('LSduR')
          ? 'configured'
          : lsdurInference.inferred
            ? 'inferred'
            : 'unconfigured',
      },
    ),
    CanIf: makeModule(
      'CanIf',
      'blue',
      `${comm.channels.length || 1} ch · ${comm.totalFrames}`,
      'communication',
    ),
    CanTrcv: makeModule(
      'CanTrcv',
      canTrcvPresent ? 'blue' : 'neutral',
      canTrcvPresent ? 'Virtual Host · Normal' : '',
      'configuration',
      {
        planned: false,
        presentOverride: canTrcvPresent,
      },
    ),
    LinSM: makeModule(
      'LinSM',
      linSmPresent ? 'blue' : 'neutral',
      linSmPresent ? `${linSmChannelCount} ch · ${linScheduleCount} tbl` : '',
      'communication',
      {
        presentOverride: linSmPresent,
        configStateOverride: moduleConfigurationState(
          'LinSM',
          projection,
          linProjection,
          linProjectionStatus,
          linSmPresent,
        ),
      },
    ),
    LinIf: makeModule(
      'LinIf',
      linIfPresent ? 'blue' : 'neutral',
      linIfPresent ? `${linIfChannelCount} ch · ${linFrameCount} fr` : '',
      'communication',
      {
        presentOverride: linIfPresent,
        configStateOverride: moduleConfigurationState(
          'LinIf',
          projection,
          linProjection,
          linProjectionStatus,
          linIfPresent,
        ),
      },
    ),
    LinTrcv: makeModule(
      'LinTrcv',
      linTrcvPresent ? 'blue' : 'neutral',
      linTrcvPresent ? `${linTrcvChannelCount} ch` : '',
      'communication',
      {
        presentOverride: linTrcvPresent,
        configStateOverride: moduleConfigurationState(
          'LinTrcv',
          projection,
          linProjection,
          linProjectionStatus,
          linTrcvPresent,
        ),
      },
    ),
    IoHwAb: makeModule(
      'IoHwAb',
      ioHwAbPresent ? 'teal' : 'neutral',
      ioHwAbPresent
        ? ioLinkedDrivers.length > 0
          ? ioLinkedDrivers.join(' · ')
          : ioSignalCount > 0
            ? `${ioSignalCount} Sig`
            : 'Configured'
        : '',
      'configuration',
      {
        planned: false,
        presentOverride: ioHwAbPresent,
      },
    ),
    CDD: {
      id: 'CDD',
      label: 'CDD',
      role: 'teal',
      present: true,
      configState: 'configured',
      planned: false,
      objectId: null,
      errors: 0,
      warnings: 0,
      modified: false,
      metric: 'app/',
      targetView: 'planned',
      plannedDescKey: 'editor.arch.planned.CDD',
    },
    // Shared MCAL bottom row (8)
    Wdg: makeModule(
      'Wdg',
      wdgPresent ? 'teal' : 'neutral',
      wdgPresent ? `${wdgSettings || info('Wdg')?.count || 1}` : '',
      'configuration',
      { presentOverride: wdgPresent },
    ),
    Gpt: makeModule(
      'Gpt',
      gptPresent ? 'teal' : 'neutral',
      gptPresent ? `${gptChannels} ch` : '',
      'configuration',
      { presentOverride: gptPresent },
    ),
    Can: makeModule('Can', 'blue', canSummary, 'communication', {
      targetChannel: comm.channels[0]?.id,
    }),
    Lin: makeModule(
      'Lin',
      linPresent ? 'blue' : 'neutral',
      linPresent ? `${linChannelCount} ch` : '',
      'communication',
      {
        presentOverride: linPresent,
        configStateOverride: moduleConfigurationState(
          'Lin',
          projection,
          linProjection,
          linProjectionStatus,
          linPresent,
        ),
      },
    ),
    Dio: makeModule(
      'Dio',
      dioPresent ? 'teal' : 'neutral',
      dioPresent ? `${dioChannels} ch` : '',
      'configuration',
      { presentOverride: dioPresent },
    ),
    Adc: makeModule(
      'Adc',
      adcPresent ? 'teal' : 'neutral',
      adcPresent ? `${adcGroups} grp` : '',
      'configuration',
      { presentOverride: adcPresent },
    ),
    Pwm: makeModule(
      'Pwm',
      pwmPresent ? 'teal' : 'neutral',
      pwmPresent ? `${pwmChannels} ch` : '',
      'configuration',
      { presentOverride: pwmPresent },
    ),
  };

  const paths = buildArchitecturePaths(
    swcs.map((swc) => swc.id),
    {
      demPresent,
      nvmPresent,
      crcPresent: modules.Crc.present,
      memIfPresent,
      feePresent,
      memAccPresent,
      flsPresent,
      lsdurPresent,
      commPresent,
      canSmPresent,
      canNmPresent,
      osekNmPresent,
      nmPresent: modules.Nm.present,
      canTrcvPresent: modules.CanTrcv.present,
      canPresent,
      wdgMPresent,
      wdgIfPresent,
      wdgPresent,
      wdgMToWdgIf,
      wdgIfToWdg,
      gptPresent,
      osGptLinked,
      ioHwAbPresent,
      dioPresent,
      adcPresent,
      pwmPresent,
      ioHwAbToDio,
      ioHwAbToAdc,
      ioHwAbToPwm,
      ioSwcIds: Array.from(ioSwcIds),
      dioSwcIds: Array.from(dioSwcIds),
      adcSwcIds: Array.from(adcSwcIds),
      pwmSwcIds: Array.from(pwmSwcIds),
      linPresent,
      linIfPresent,
      linTrcvPresent,
      linSmPresent,
      comToPduRForLin,
      pduRToLinIf,
      linIfToLin,
      linIfToLinTrcv,
      commToLinSm,
      linSmToLinIf,
      linSmToBswM,
      linWakeupToEcuM,
      linTrcvWakeupToEcuM,
    },
  );

  return {
    swcs,
    modules,
    paths,
    counts: {
      xcpPdus,
      xcpRegions,
      wdgEntities,
      wdgDevices,
      wdgSettings,
      gptChannels,
      memAccAreas,
      memAccSubAreas,
      dioChannels,
      adcGroups,
      pwmChannels,
      ioLinkedDrivers,
      ioSignalCount,
      linChannels: linChannelCount,
      linFrames: linFrameCount,
      linSchedules: linScheduleCount,
      linTrcvChannels: linTrcvChannelCount,
      linSmChannels: linSmChannelCount,
      hasLin,
      hasCan: canPresent,
    },
    summary: {
      channels: comm.channels.length,
      frames: comm.totalFrames,
      signals: comm.totalSignals,
      udsServices: diag.enabledServiceCount,
      dids: diag.dids.length,
      tasks: sched.tasks.length,
      swcs: swcs.length,
      // Integration expands a connector into one row per operation or data element.
      connectors: assembly?.instances.length
        ? assembly.connectors.length
        : new Set(
            [
              ...(plan?.composition?.connections ?? []),
              ...(plan?.composition?.modeConnections ?? []),
            ].map((connection) => connection.path),
          ).size,
      runnables: totalRunnables,
      ports: sched.ports.length,
    },
  };
}
