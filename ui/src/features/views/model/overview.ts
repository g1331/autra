import type {
  AssemblyProjection,
  ConfigurationChange,
  IntegrationInspection,
  ProjectProjection,
} from '../../../ipc/types';
import type { DiagFocusTab } from '../../../app/shellState';
import { moduleLabel } from '../../project/projectGroups';
import type { ObjectMarks, TreeNode } from '../../project/projectGroups';
import { buildArchitecturePaths } from './architecturePaths';
import type { ArchPathSpec } from './architecturePaths';
import type { CommunicationModel } from './communication';
import type { DiagnosticsModel } from './diagnostics';
import { buildNetworkManagementModel } from './networkManagement';
import type { NetworkManagementModel } from './networkManagement';
import type { SchedulingModel } from './scheduling';
import { indexProjection, sameArrayOrBothEmpty } from './shared';

export type ArchRole = 'blue' | 'gold' | 'purple' | 'teal' | 'neutral';

export type ArchModuleNode = {
  id: string;
  label: string;
  role: ArchRole;
  present: boolean;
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

export type ArchitectureModel = {
  swcs: ArchSwcCard[];
  modules: Record<string, ArchModuleNode>;
  paths: Record<string, ArchPathSpec>;
  summary: {
    channels: number;
    frames: number;
    signals: number;
    udsServices: number;
    dids: number;
    tasks: number;
    swcs: number;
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
      cached.assembly === assembly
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
      result,
    });
  }
  return result;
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

  if (assembly && assembly.instances.length > 0) {
    const typeCounts = new Map<string, number>();
    for (const inst of assembly.instances) {
      typeCounts.set(inst.typePath, (typeCounts.get(inst.typePath) ?? 0) + 1);
    }
    const seenRunnables = new Set<string>();
    const usedIds = new Set<string>();
    for (const inst of assembly.instances) {
      const instShort = inst.path.split('/').at(-1) ?? inst.path;
      const typeShort = inst.typePath.split('/').at(-1) ?? inst.typePath;
      const shared = (typeCounts.get(inst.typePath) ?? 0) > 1;
      const baseId = `SWC_${instShort}`;
      const uniqueId = usedIds.has(baseId) ? `SWC_${inst.path.replace(/\W+/g, '_')}` : baseId;
      usedIds.add(uniqueId);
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
        id: uniqueId,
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
        comp.component?.split('/').at(-1) ??
        comp.instance?.split('/').at(-1) ??
        comp.component ??
        'SWC';
      const obj = comp.component ? lookup.objectByPath.get(comp.component) : undefined;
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
        id: `SWC_${name}`,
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

  const info = (name: string) => moduleNodes.get(name);
  const makeModule = (
    id: string,
    role: ArchRole,
    metric: string,
    targetView: ArchModuleNode['targetView'],
    options?: {
      planned?: boolean;
      presentOverride?: boolean;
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

  const demPresent = diag.dem.available;
  const nvmPresent = diag.nvm.available;
  const feePresent = Boolean(diag.nvm.feeObjectId || info('Fee') || plan?.persistence);
  const flsPresent = Boolean(info('Fls') || feePresent || plan?.persistence);
  const lsdurPresent = Boolean(
    info('LSduR') || info('PduR') || comm.totalFrames > 0 || diag.enabledServiceCount > 0,
  );
  const commPresent = Boolean(info('ComM') || nm.hasComM);
  const canSmFull = Boolean(info('CanSM') || nm.hasCanSm);
  const canSmPresent = Boolean(canSmFull || plan?.modeRuntime);
  const canNmPresent = Boolean(info('CanNm') || nm.hasCanNm);
  const canTrcvPresent = Boolean(info('CanTrcv'));
  const ioHwAbPresent = Boolean(info('IoHwAb') || info('Dio') || info('Adc') || info('Pwm'));
  const canNmVariant = nm.globalPassiveMode ? 'PASSIVE' : 'FULL';
  const ecuMHasGoDown = Boolean(demPresent || nvmPresent || canNmPresent);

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
      'teal',
      ecuMHasGoDown ? 'Startup / GoDown' : 'Startup / Run',
      'configuration',
      { presentOverride: Boolean(info('EcuM') || plan?.modeRuntime) },
    ),
    BswM: makeModule(
      'BswM',
      'teal',
      modeRulesCount > 0 ? `${modeRulesCount} Mode` : `${info('BswM')?.count ?? 0}`,
      'scheduling',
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
    MemIf: makeModule('MemIf', 'neutral', '', 'planned', {
      planned: true,
      plannedDescKey: 'editor.arch.planned.MemIf',
      plannedTag: 'M5',
    }),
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
    Crc: makeModule('Crc', 'teal', '', 'diagnostics', {
      // The generated persistence layout uses Crc even without a separate ECUC module.
      presentOverride: Boolean(info('Crc') || plan?.persistence || diag.nvm.blocks.length),
      targetDiagTab: 'nvm',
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
      commPresent ? `${nm.comMCount || 1} Ch · ${canSmFull ? 'CAN' : 'CDD'}` : '',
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
    Nm: makeModule('Nm', 'blue', '', 'communication', {
      // The CAN network-management configuration also generates the Nm facade.
      presentOverride: Boolean(info('Nm') || nm.hasCanNm),
      targetCommSubTab: 'nm',
    }),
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
      'communication',
      {
        planned: false,
        presentOverride: lsdurPresent,
      },
    ),
    CanIf: makeModule(
      'CanIf',
      'blue',
      `${comm.channels.length || 1} ch · ${comm.totalFrames}`,
      'communication',
    ),
    CanTrcv: makeModule('CanTrcv', canTrcvPresent ? 'blue' : 'neutral', '', 'communication', {
      planned: false,
      presentOverride: canTrcvPresent,
    }),
    Can: makeModule('Can', 'blue', canSummary, 'communication', {
      targetChannel: comm.channels[0]?.id,
    }),
    IoHwAb: makeModule(
      'IoHwAb',
      ioHwAbPresent ? 'teal' : 'neutral',
      ioHwAbPresent ? 'Dio · Adc · Pwm' : '',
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
      planned: false,
      objectId: null,
      errors: 0,
      warnings: 0,
      modified: false,
      metric: 'app/',
      targetView: 'planned',
      plannedDescKey: 'editor.arch.planned.CDD',
    },
  };

  const paths = buildArchitecturePaths(
    swcs.map((swc) => swc.id),
    {
      demPresent,
      nvmPresent,
      crcPresent: modules.Crc.present,
      feePresent,
      flsPresent,
      lsdurPresent,
      commPresent,
      canNmPresent,
      nmPresent: modules.Nm.present,
      canTrcvPresent: modules.CanTrcv.present,
    },
  );

  return {
    swcs,
    modules,
    paths,
    summary: {
      channels: comm.channels.length,
      frames: comm.totalFrames,
      signals: comm.totalSignals,
      udsServices: diag.enabledServiceCount,
      dids: diag.dids.length,
      tasks: sched.tasks.length,
      swcs: swcs.length,
      runnables: totalRunnables,
      ports: sched.ports.length,
    },
  };
}
