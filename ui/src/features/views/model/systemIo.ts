import type {
  ConfigurationChange,
  FieldDescriptor,
  IntegrationInspection,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import type { ObjectMarks } from '../../project/projectGroups';
import { findModuleRootObject } from './moduleNavigation';
import {
  effectiveFieldLexeme,
  effectiveFieldReference,
  findStagedChange,
  getField,
  indexProjection,
  shortDefName,
  type FieldLookup,
} from './shared';

export const SYSTEM_IO_MODULE_IDS = [
  'EcuM',
  'WdgM',
  'WdgIf',
  'Wdg',
  'Gpt',
  'IoHwAb',
  'Dio',
  'Adc',
  'Pwm',
  'CanTrcv',
  'LinTrcv',
] as const;

export type SystemIoModuleId = (typeof SYSTEM_IO_MODULE_IDS)[number];

export const SYSTEM_IO_MODULE_SET: ReadonlySet<string> = new Set<string>(SYSTEM_IO_MODULE_IDS);

export type SystemIoGroup = 'system-watchdog' | 'peripheral-io';

export const SYSTEM_WATCHDOG_IDS: readonly SystemIoModuleId[] = [
  'EcuM',
  'WdgM',
  'WdgIf',
  'Wdg',
  'Gpt',
];

export const PERIPHERAL_IO_IDS: readonly SystemIoModuleId[] = [
  'IoHwAb',
  'Dio',
  'Adc',
  'Pwm',
  'CanTrcv',
  'LinTrcv',
];

export type SystemIoKeyParam = {
  label: string;
  value: string;
};

export type SystemIoDetailRow = {
  id: string;
  objectId: string;
  name: string;
  kind: string;
  summary: string;
  targetRef: string | null;
  errors: number;
  warnings: number;
  modified: boolean;
};

export type SystemIoModuleOverview = {
  id: SystemIoModuleId;
  group: SystemIoGroup;
  configured: boolean;
  objectId: string | null;
  errors: number;
  warnings: number;
  modified: boolean;
  headlineMetric: string;
  keyParams: SystemIoKeyParam[];
  rows: SystemIoDetailRow[];
  linkedModules: SystemIoModuleId[];
};

export type SystemIoModel = {
  modules: Record<SystemIoModuleId, SystemIoModuleOverview>;
  systemWatchdog: SystemIoModuleOverview[];
  peripheralIo: SystemIoModuleOverview[];
  configuredCount: number;
  totalCount: number;
};

function shortRefName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.split('/').at(-1) ?? trimmed;
}

function fieldValue(
  lookup: FieldLookup,
  objectId: string,
  changes: readonly ConfigurationChange[],
  ...names: string[]
): string {
  const field = getField(lookup, objectId, ...names);
  return effectiveFieldLexeme(field, changes).trim();
}

function firstRefTarget(
  lookup: FieldLookup,
  objectId: string,
  changes: readonly ConfigurationChange[],
  ...names: string[]
): { targetId: string | null; label: string | null } {
  for (const name of names) {
    const field = getField(lookup, objectId, name);
    if (field) {
      const refState = effectiveFieldReference(field, changes);
      if (refState?.state === 'explicit') {
        const targetId = refState.target?.kind === 'existing' ? refState.target.objectId : null;
        const targetObj = targetId ? lookup.objectById.get(targetId) : undefined;
        return {
          targetId,
          label: targetObj?.shortName ?? shortRefName(refState.rawPath),
        };
      }
    }
    const edgeTargets = lookup.referencesByObject.get(objectId)?.get(name);
    if (edgeTargets && edgeTargets.length > 0) {
      const targetId = edgeTargets[0]!;
      const targetObj = lookup.objectById.get(targetId);
      return {
        targetId,
        label: targetObj?.shortName ?? null,
      };
    }
  }
  return { targetId: null, label: null };
}

function collectDescendants(rootId: string | null, lookup: FieldLookup): ObjectProjection[] {
  if (!rootId) return [];
  const out: ObjectProjection[] = [];
  const queue = [...(lookup.childrenByParent.get(rootId) ?? [])];
  const seen = new Set<string>([rootId]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (seen.has(cur.objectId)) continue;
    seen.add(cur.objectId);
    out.push(cur);
    const kids = lookup.childrenByParent.get(cur.objectId);
    if (kids?.length) queue.push(...kids);
  }
  return out;
}

function formatFloatSeconds(raw: string): string {
  if (!raw) return '';
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num)) return raw;
  if (num > 0 && num < 1) {
    const ms = Number((num * 1000).toFixed(3));
    return `${ms} ms`;
  }
  return `${num} s`;
}

function formatFrequencyHz(raw: string): string {
  if (!raw) return '';
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num)) return raw;
  if (num >= 1_000_000) return `${Number((num / 1_000_000).toFixed(2))} MHz`;
  if (num >= 1_000) return `${Number((num / 1_000).toFixed(2))} kHz`;
  return `${num} Hz`;
}

function compactEnum(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/^GPT_CH_MODE_/, '')
    .replace(/^GPT_PREDEF_TIMER_/, '')
    .replace(/^ADC_ACCESS_MODE_/, '')
    .replace(/^ADC_CONV_MODE_/, '')
    .replace(/^ADC_TRIGG_SRC_/, '')
    .replace(/^ADC_STREAM_BUFFER_/, '')
    .replace(/^WDGIF_/, '')
    .replace(/^WDG_/, '')
    .replace(/^PWM_/, '')
    .replace(/^IOHWAB_/, '')
    .replace(/^EcuMShutdownTarget/, '');
}

function makeRow(
  obj: ObjectProjection,
  kind: string,
  summaryParts: (string | null | undefined | false)[],
  targetRef: string | null,
  marks: ReadonlyMap<string, ObjectMarks>,
  lookup: FieldLookup,
  changes: readonly ConfigurationChange[],
): SystemIoDetailRow {
  const mark = marks.get(obj.objectId);
  const objFields: readonly FieldDescriptor[] = lookup.byObjectIdList.get(obj.objectId) ?? [];
  const hasStaged = objFields.some((f) => Boolean(findStagedChange(changes, f.fieldId)));
  return {
    id: obj.objectId,
    objectId: obj.objectId,
    name: obj.shortName,
    kind,
    summary: summaryParts.filter(Boolean).join(' · ') || '—',
    targetRef,
    errors: mark?.errors ?? 0,
    warnings: mark?.warnings ?? 0,
    modified: Boolean(mark?.modified || mark?.unapplied || hasStaged),
  };
}

function detectLinkedModules(
  descendants: readonly ObjectProjection[],
  lookup: FieldLookup,
  rootModuleByObjId: ReadonlyMap<string, SystemIoModuleId>,
  selfId: SystemIoModuleId,
): SystemIoModuleId[] {
  const found = new Set<SystemIoModuleId>();
  for (const obj of descendants) {
    const refMap = lookup.referencesByObject.get(obj.objectId);
    if (!refMap) continue;
    for (const targetIds of refMap.values()) {
      for (const targetId of targetIds) {
        const targetMod = rootModuleByObjId.get(targetId);
        if (targetMod && targetMod !== selfId) found.add(targetMod);
      }
    }
  }
  return SYSTEM_IO_MODULE_IDS.filter((id) => found.has(id));
}

export function buildSystemIoModel(
  projection: ProjectProjection | null,
  marks: ReadonlyMap<string, ObjectMarks>,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[] = [],
): SystemIoModel {
  const lookup = indexProjection(projection);
  const roots = new Map<SystemIoModuleId, ObjectProjection | null>();
  const descendantsByMod = new Map<SystemIoModuleId, ObjectProjection[]>();
  const rootModuleByObjId = new Map<string, SystemIoModuleId>();

  for (const modId of SYSTEM_IO_MODULE_IDS) {
    const root = findModuleRootObject(projection, modId);
    roots.set(modId, root);
    if (root) {
      rootModuleByObjId.set(root.objectId, modId);
      const desc = collectDescendants(root.objectId, lookup);
      descendantsByMod.set(modId, desc);
      for (const item of desc) rootModuleByObjId.set(item.objectId, modId);
    } else {
      descendantsByMod.set(modId, []);
    }
  }

  const byDef = (desc: readonly ObjectProjection[], defName: string) =>
    desc.filter((obj) => shortDefName(obj.definitionId) === defName);

  const buildEntry = (
    id: SystemIoModuleId,
    group: SystemIoGroup,
    configured: boolean,
    headlineMetric: string,
    keyParams: SystemIoKeyParam[],
    rows: SystemIoDetailRow[],
  ): SystemIoModuleOverview => {
    const root = roots.get(id) ?? null;
    const mark = root ? marks.get(root.objectId) : undefined;
    const desc = descendantsByMod.get(id) ?? [];
    return {
      id,
      group,
      configured,
      objectId: root?.objectId ?? null,
      errors: mark?.errors ?? 0,
      warnings: mark?.warnings ?? 0,
      modified: Boolean(mark?.modified || mark?.unapplied || rows.some((r) => r.modified)),
      headlineMetric,
      keyParams,
      rows,
      linkedModules: detectLinkedModules(desc, lookup, rootModuleByObjId, id),
    };
  };

  // 1. EcuM
  const ecumDesc = descendantsByMod.get('EcuM') ?? [];
  const ecumConfigured = Boolean(roots.get('EcuM') || inspection?.description?.modeRuntime);
  const ecumGeneral = byDef(ecumDesc, 'EcuMGeneral')[0];
  const ecumTarget = byDef(ecumDesc, 'EcuMDefaultShutdownTarget')[0];
  const ecumWakeups = byDef(ecumDesc, 'EcuMWakeupSource');
  const ecumSleeps = byDef(ecumDesc, 'EcuMSleepMode');
  const ecumResets = byDef(ecumDesc, 'EcuMResetMode');
  const ecumCauses = byDef(ecumDesc, 'EcuMShutdownCause');
  const ecumUsers = byDef(ecumDesc, 'EcuMFlexUserConfig');
  const ecumKeyParams: SystemIoKeyParam[] = [];
  if (ecumGeneral) {
    const period = fieldValue(lookup, ecumGeneral.objectId, changes, 'EcuMMainFunctionPeriod');
    if (period) ecumKeyParams.push({ label: 'MainPeriod', value: formatFloatSeconds(period) });
  }
  if (ecumTarget) {
    const target = fieldValue(lookup, ecumTarget.objectId, changes, 'EcuMDefaultShutdownTarget');
    if (target) ecumKeyParams.push({ label: 'DefaultShutdown', value: compactEnum(target) });
  }
  if (ecumUsers.length > 0) {
    ecumKeyParams.push({ label: 'FlexUsers', value: String(ecumUsers.length) });
  }
  const ecumRows: SystemIoDetailRow[] = [
    ...ecumWakeups.map((obj) => {
      const idVal = fieldValue(lookup, obj.objectId, changes, 'EcuMWakeupSourceId');
      const poll = fieldValue(lookup, obj.objectId, changes, 'EcuMWakeupSourcePolling');
      const valTo = fieldValue(lookup, obj.objectId, changes, 'EcuMValidationTimeout');
      const commRef = firstRefTarget(lookup, obj.objectId, changes, 'EcuMComMChannelRef');
      return makeRow(
        obj,
        'WakeupSource',
        [
          idVal ? `ID ${idVal}` : null,
          poll === 'true' ? 'Polling' : poll === 'false' ? 'IRQ' : null,
          valTo ? `Val ${formatFloatSeconds(valTo)}` : null,
        ],
        commRef.label,
        marks,
        lookup,
        changes,
      );
    }),
    ...ecumSleeps.map((obj) => {
      const idVal = fieldValue(lookup, obj.objectId, changes, 'EcuMSleepModeId');
      const susp = fieldValue(lookup, obj.objectId, changes, 'EcuMSleepModeSuspend');
      const mcuRef = firstRefTarget(lookup, obj.objectId, changes, 'EcuMSleepModeMcuModeRef');
      return makeRow(
        obj,
        'SleepMode',
        [
          idVal ? `ID ${idVal}` : null,
          susp === 'true' ? 'Suspend' : susp === 'false' ? 'Halt' : null,
        ],
        mcuRef.label,
        marks,
        lookup,
        changes,
      );
    }),
    ...ecumResets.map((obj) => {
      const idVal = fieldValue(lookup, obj.objectId, changes, 'EcuMResetModeId');
      return makeRow(
        obj,
        'ResetMode',
        [idVal ? `ID ${idVal}` : null],
        null,
        marks,
        lookup,
        changes,
      );
    }),
    ...ecumCauses.map((obj) => {
      const idVal = fieldValue(lookup, obj.objectId, changes, 'EcuMShutdownCauseId');
      return makeRow(
        obj,
        'ShutdownCause',
        [idVal ? `ID ${idVal}` : null],
        null,
        marks,
        lookup,
        changes,
      );
    }),
  ];
  const ecumMetric = ecumConfigured
    ? ecumWakeups.length || ecumSleeps.length
      ? `${ecumWakeups.length} Wakeup · ${ecumSleeps.length} Sleep`
      : 'Startup / Run'
    : '—';

  // 2. WdgM
  const wdgmDesc = descendantsByMod.get('WdgM') ?? [];
  const wdgmConfigured = Boolean(roots.get('WdgM'));
  const wdgmGeneral = byDef(wdgmDesc, 'WdgMGeneral')[0];
  const wdgmEntities = byDef(wdgmDesc, 'WdgMSupervisedEntity');
  const wdgmWatchdogs = byDef(wdgmDesc, 'WdgMWatchdog');
  const wdgmModes = byDef(wdgmDesc, 'WdgMMode');
  const wdgmCheckpoints = byDef(wdgmDesc, 'WdgMCheckpoint');
  const wdgmKeyParams: SystemIoKeyParam[] = [];
  if (wdgmGeneral) {
    const toDet = fieldValue(lookup, wdgmGeneral.objectId, changes, 'WdgMEnableTimeoutDetection');
    const immRst = fieldValue(lookup, wdgmGeneral.objectId, changes, 'WdgMImmediateReset');
    if (toDet)
      wdgmKeyParams.push({ label: 'TimeoutDetect', value: toDet === 'true' ? 'ON' : 'OFF' });
    if (immRst)
      wdgmKeyParams.push({ label: 'ImmediateReset', value: immRst === 'true' ? 'ON' : 'OFF' });
  }
  const wdgmRows: SystemIoDetailRow[] = [
    ...wdgmEntities.map((obj) => {
      const seId = fieldValue(lookup, obj.objectId, changes, 'WdgMSupervisedEntityId');
      const kids = lookup.childrenByParent.get(obj.objectId) ?? [];
      const cpCount = kids.filter((k) => shortDefName(k.definitionId) === 'WdgMCheckpoint').length;
      const trCount = kids.filter(
        (k) => shortDefName(k.definitionId) === 'WdgMInternalTransition',
      ).length;
      const cntRef = firstRefTarget(lookup, obj.objectId, changes, 'WdgMOSCounter');
      return makeRow(
        obj,
        'SupervisedEntity',
        [seId ? `SE #${seId}` : null, `${cpCount} CP`, trCount > 0 ? `${trCount} Trans` : null],
        cntRef.label,
        marks,
        lookup,
        changes,
      );
    }),
    ...wdgmWatchdogs.map((obj) => {
      const nameVal = fieldValue(lookup, obj.objectId, changes, 'WdgMWatchdogName');
      const devRef = firstRefTarget(lookup, obj.objectId, changes, 'WdgMWatchdogDeviceRef');
      return makeRow(
        obj,
        'Watchdog',
        [nameVal && nameVal !== obj.shortName ? nameVal : 'WdgIf link'],
        devRef.label,
        marks,
        lookup,
        changes,
      );
    }),
    ...wdgmModes.map((obj) => {
      const modeId = fieldValue(lookup, obj.objectId, changes, 'WdgMModeId');
      const tol = fieldValue(lookup, obj.objectId, changes, 'WdgMExpiredSupervisionCycleTol');
      return makeRow(
        obj,
        'Mode',
        [modeId ? `Mode #${modeId}` : null, tol ? `Tol ${tol} cyc` : null],
        null,
        marks,
        lookup,
        changes,
      );
    }),
  ];
  const wdgmMetric = wdgmConfigured
    ? `${wdgmEntities.length} SE · ${wdgmCheckpoints.length} CP`
    : '—';

  // 3. WdgIf
  const wdgifDesc = descendantsByMod.get('WdgIf') ?? [];
  const wdgifConfigured = Boolean(roots.get('WdgIf'));
  const wdgifDevices = byDef(wdgifDesc, 'WdgIfDevice');
  const wdgifRows: SystemIoDetailRow[] = wdgifDevices.map((obj) => {
    const idx = fieldValue(lookup, obj.objectId, changes, 'WdgIfDeviceIndex');
    const drvRef = firstRefTarget(lookup, obj.objectId, changes, 'WdgIfDriverRef');
    return makeRow(
      obj,
      'WdgIfDevice',
      [idx ? `Device #${idx}` : 'Device'],
      drvRef.label,
      marks,
      lookup,
      changes,
    );
  });
  const wdgifMetric = wdgifConfigured ? `${wdgifDevices.length} Dev` : '—';

  // 4. Wdg
  const wdgDesc = descendantsByMod.get('Wdg') ?? [];
  const wdgConfigured = Boolean(roots.get('Wdg'));
  const wdgGen = byDef(wdgDesc, 'WdgGeneral')[0];
  const wdgPub = byDef(wdgDesc, 'WdgPublishedInformation')[0];
  const wdgSet = byDef(wdgDesc, 'WdgSettingsConfig');
  const wdgKeyParams: SystemIoKeyParam[] = [];
  if (wdgGen) {
    const initTo = fieldValue(lookup, wdgGen.objectId, changes, 'WdgInitialTimeout');
    const maxTo = fieldValue(lookup, wdgGen.objectId, changes, 'WdgMaxTimeout');
    const area = fieldValue(lookup, wdgGen.objectId, changes, 'WdgRunArea');
    if (initTo) wdgKeyParams.push({ label: 'InitialTimeout', value: formatFloatSeconds(initTo) });
    if (maxTo) wdgKeyParams.push({ label: 'MaxTimeout', value: formatFloatSeconds(maxTo) });
    if (area) wdgKeyParams.push({ label: 'RunArea', value: area });
  }
  if (wdgPub) {
    const trig = fieldValue(lookup, wdgPub.objectId, changes, 'WdgTriggerMode');
    if (trig) wdgKeyParams.push({ label: 'TriggerMode', value: compactEnum(trig) });
  }
  const wdgRows: SystemIoDetailRow[] = [
    ...wdgSet.map((obj) => {
      const defMode = fieldValue(lookup, obj.objectId, changes, 'WdgDefaultMode');
      return makeRow(
        obj,
        'SettingsConfig',
        [defMode ? compactEnum(defMode) : 'Default'],
        null,
        marks,
        lookup,
        changes,
      );
    }),
    ...(wdgGen
      ? [
          makeRow(
            wdgGen,
            'General',
            [
              fieldValue(lookup, wdgGen.objectId, changes, 'WdgIndex')
                ? `Idx ${fieldValue(lookup, wdgGen.objectId, changes, 'WdgIndex')}`
                : null,
              fieldValue(lookup, wdgGen.objectId, changes, 'WdgInitialTimeout')
                ? `Init ${formatFloatSeconds(fieldValue(lookup, wdgGen.objectId, changes, 'WdgInitialTimeout'))}`
                : null,
              fieldValue(lookup, wdgGen.objectId, changes, 'WdgMaxTimeout')
                ? `Max ${formatFloatSeconds(fieldValue(lookup, wdgGen.objectId, changes, 'WdgMaxTimeout'))}`
                : null,
            ],
            null,
            marks,
            lookup,
            changes,
          ),
        ]
      : []),
  ];
  const wdgMetric = wdgConfigured
    ? (wdgKeyParams.find((p) => p.label === 'TriggerMode')?.value ?? `${wdgSet.length || 1} Cfg`)
    : '—';

  // 5. Gpt
  const gptDesc = descendantsByMod.get('Gpt') ?? [];
  const gptConfigured = Boolean(roots.get('Gpt'));
  const gptDriver = byDef(gptDesc, 'GptDriverConfiguration')[0];
  const gptChannels = byDef(gptDesc, 'GptChannelConfiguration');
  const gptKeyParams: SystemIoKeyParam[] = [];
  if (gptDriver) {
    const p1 = fieldValue(lookup, gptDriver.objectId, changes, 'GptPredefTimer1usEnablingGrade');
    const p100 = fieldValue(lookup, gptDriver.objectId, changes, 'GptPredefTimer100us32bitEnable');
    if (p1) gptKeyParams.push({ label: 'Predef 1µs', value: compactEnum(p1) });
    if (p100)
      gptKeyParams.push({ label: 'Predef 100µs', value: p100 === 'true' ? '32-bit ON' : 'OFF' });
  }
  const gptRows: SystemIoDetailRow[] = gptChannels.map((obj) => {
    const chId = fieldValue(lookup, obj.objectId, changes, 'GptChannelId');
    const mode = fieldValue(lookup, obj.objectId, changes, 'GptChannelMode');
    const freq = fieldValue(lookup, obj.objectId, changes, 'GptChannelTickFrequency');
    const wakeup = fieldValue(lookup, obj.objectId, changes, 'GptEnableWakeup');
    const notif = fieldValue(lookup, obj.objectId, changes, 'GptNotification');
    const clkRef = firstRefTarget(lookup, obj.objectId, changes, 'GptChannelClkSrcRef');
    return makeRow(
      obj,
      'GptChannel',
      [
        chId ? `Ch #${chId}` : null,
        mode ? compactEnum(mode) : null,
        freq ? formatFrequencyHz(freq) : null,
        wakeup === 'true' ? 'Wakeup' : null,
        notif || null,
      ],
      clkRef.label,
      marks,
      lookup,
      changes,
    );
  });
  const gptMetric = gptConfigured ? `${gptChannels.length} Ch` : '—';

  // 6. IoHwAb
  const ioDesc = descendantsByMod.get('IoHwAb') ?? [];
  const ioConfigured = Boolean(roots.get('IoHwAb'));
  const ioDig = byDef(ioDesc, 'IoHwAbDigitalSignal');
  const ioAna = byDef(ioDesc, 'IoHwAbAnalogSignal');
  const ioPwm = byDef(ioDesc, 'IoHwAbPwmSignal');
  const ioRows: SystemIoDetailRow[] = [
    ...ioDig.map((obj) => {
      const sigId = fieldValue(lookup, obj.objectId, changes, 'IoHwAbSignalId');
      const dir = fieldValue(lookup, obj.objectId, changes, 'IoHwAbDirection');
      const activeLow = fieldValue(lookup, obj.objectId, changes, 'IoHwAbActiveLow');
      const port = fieldValue(lookup, obj.objectId, changes, 'IoHwAbRtePortName');
      const ref = firstRefTarget(lookup, obj.objectId, changes, 'IoHwAbDioChannelRef');
      return makeRow(
        obj,
        'Digital',
        [
          sigId ? `ID ${sigId}` : null,
          dir ? compactEnum(dir) : null,
          activeLow === 'true' ? 'ActiveLow' : null,
          port ? `RTE:${port}` : null,
        ],
        ref.label,
        marks,
        lookup,
        changes,
      );
    }),
    ...ioAna.map((obj) => {
      const sigId = fieldValue(lookup, obj.objectId, changes, 'IoHwAbSignalId');
      const idx = fieldValue(lookup, obj.objectId, changes, 'IoHwAbAdcChannelIndex');
      const port = fieldValue(lookup, obj.objectId, changes, 'IoHwAbRtePortName');
      const ref = firstRefTarget(lookup, obj.objectId, changes, 'IoHwAbAdcGroupRef');
      return makeRow(
        obj,
        'Analog',
        [sigId ? `ID ${sigId}` : null, idx ? `AdcIdx ${idx}` : null, port ? `RTE:${port}` : null],
        ref.label,
        marks,
        lookup,
        changes,
      );
    }),
    ...ioPwm.map((obj) => {
      const sigId = fieldValue(lookup, obj.objectId, changes, 'IoHwAbSignalId');
      const port = fieldValue(lookup, obj.objectId, changes, 'IoHwAbRtePortName');
      const ref = firstRefTarget(lookup, obj.objectId, changes, 'IoHwAbPwmChannelRef');
      return makeRow(
        obj,
        'Pwm',
        [sigId ? `ID ${sigId}` : null, port ? `RTE:${port}` : null],
        ref.label,
        marks,
        lookup,
        changes,
      );
    }),
  ];
  const ioTotal = ioDig.length + ioAna.length + ioPwm.length;
  const ioMetric = ioConfigured
    ? `${ioTotal} Sig (${ioDig.length}D/${ioAna.length}A/${ioPwm.length}P)`
    : '—';

  // 7. Dio
  const dioDesc = descendantsByMod.get('Dio') ?? [];
  const dioConfigured = Boolean(roots.get('Dio'));
  const dioPorts = byDef(dioDesc, 'DioPort');
  const dioChannels = byDef(dioDesc, 'DioChannel');
  const dioGroups = byDef(dioDesc, 'DioChannelGroup');
  const dioRows: SystemIoDetailRow[] = [
    ...dioChannels.map((obj) => {
      const chId = fieldValue(lookup, obj.objectId, changes, 'DioChannelId');
      const parentPort = obj.parentId ? lookup.objectById.get(obj.parentId) : undefined;
      return makeRow(
        obj,
        'DioChannel',
        [chId ? `Pin #${chId}` : null],
        parentPort?.shortName ?? null,
        marks,
        lookup,
        changes,
      );
    }),
    ...dioGroups.map((obj) => {
      const mask = fieldValue(lookup, obj.objectId, changes, 'DioPortMask');
      const offset = fieldValue(lookup, obj.objectId, changes, 'DioPortOffset');
      const parentPort = obj.parentId ? lookup.objectById.get(obj.parentId) : undefined;
      return makeRow(
        obj,
        'ChannelGroup',
        [mask ? `Mask ${mask}` : null, offset ? `Offset ${offset}` : null],
        parentPort?.shortName ?? null,
        marks,
        lookup,
        changes,
      );
    }),
  ];
  const dioMetric = dioConfigured ? `${dioPorts.length} Port · ${dioChannels.length} Ch` : '—';

  // 8. Adc
  const adcDesc = descendantsByMod.get('Adc') ?? [];
  const adcConfigured = Boolean(roots.get('Adc'));
  const adcUnits = byDef(adcDesc, 'AdcHwUnit');
  const adcGroups = byDef(adcDesc, 'AdcGroup');
  const adcChannels = byDef(adcDesc, 'AdcChannel');
  const adcRows: SystemIoDetailRow[] = [
    ...adcGroups.map((obj) => {
      const grpId = fieldValue(lookup, obj.objectId, changes, 'AdcGroupId');
      const conv = fieldValue(lookup, obj.objectId, changes, 'AdcGroupConversionMode');
      const trig = fieldValue(lookup, obj.objectId, changes, 'AdcGroupTriggSrc');
      const samples = fieldValue(lookup, obj.objectId, changes, 'AdcStreamingNumSamples');
      const chRefs = lookup.referencesByObject.get(obj.objectId)?.get('AdcGroupDefinition') ?? [];
      return makeRow(
        obj,
        'AdcGroup',
        [
          grpId ? `Grp #${grpId}` : null,
          conv ? compactEnum(conv) : null,
          trig ? compactEnum(trig) : null,
          samples ? `${samples} smp` : null,
        ],
        chRefs.length > 0 ? `${chRefs.length} Ch` : null,
        marks,
        lookup,
        changes,
      );
    }),
    ...adcChannels.map((obj) => {
      const chId = fieldValue(lookup, obj.objectId, changes, 'AdcChannelId');
      const res = fieldValue(lookup, obj.objectId, changes, 'AdcChannelResolution');
      const unit = obj.parentId ? lookup.objectById.get(obj.parentId) : undefined;
      return makeRow(
        obj,
        'AdcChannel',
        [chId ? `Ch #${chId}` : null, res ? `${res}-bit` : null],
        unit?.shortName ?? null,
        marks,
        lookup,
        changes,
      );
    }),
  ];
  const adcMetric = adcConfigured
    ? `${adcUnits.length} Unit · ${adcGroups.length} Grp · ${adcChannels.length} Ch`
    : '—';

  // 9. Pwm
  const pwmDesc = descendantsByMod.get('Pwm') ?? [];
  const pwmConfigured = Boolean(roots.get('Pwm'));
  const pwmChannels = byDef(pwmDesc, 'PwmChannel');
  const pwmRows: SystemIoDetailRow[] = pwmChannels.map((obj) => {
    const chId = fieldValue(lookup, obj.objectId, changes, 'PwmChannelId');
    const cls = fieldValue(lookup, obj.objectId, changes, 'PwmChannelClass');
    const per = fieldValue(lookup, obj.objectId, changes, 'PwmPeriodDefault');
    const duty = fieldValue(lookup, obj.objectId, changes, 'PwmDutycycleDefault');
    const pol = fieldValue(lookup, obj.objectId, changes, 'PwmPolarity');
    const dutyPct =
      duty && Number.isFinite(Number(duty)) ? `${Math.round((Number(duty) / 32768) * 100)}%` : null;
    return makeRow(
      obj,
      'PwmChannel',
      [
        chId ? `Ch #${chId}` : null,
        cls ? compactEnum(cls) : null,
        per ? formatFloatSeconds(per) : null,
        dutyPct ? `Duty ${dutyPct}` : null,
        pol ? compactEnum(pol) : null,
      ],
      null,
      marks,
      lookup,
      changes,
    );
  });
  const pwmMetric = pwmConfigured ? `${pwmChannels.length} Ch` : '—';

  // Transceivers also appear here without changing their architecture navigation targets.
  const transceiver = (id: 'CanTrcv' | 'LinTrcv') => {
    const configured = Boolean(roots.get(id));
    const kind = `${id}Channel`;
    const rows = byDef(descendantsByMod.get(id) ?? [], kind).map((obj) => {
      const channel = fieldValue(lookup, obj.objectId, changes, `${id}ChannelId`);
      const used = fieldValue(lookup, obj.objectId, changes, `${id}ChannelUsed`);
      const wakeup = fieldValue(lookup, obj.objectId, changes, `${id}WakeupByBusUsed`);
      const source = firstRefTarget(lookup, obj.objectId, changes, `${id}WakeupSourceRef`);
      return makeRow(
        obj,
        kind,
        [
          channel && `Ch #${channel}`,
          used && `ChannelUsed=${used}`,
          wakeup && `WakeupByBusUsed=${wakeup}`,
        ],
        source.label,
        marks,
        lookup,
        changes,
      );
    });
    return buildEntry(
      id,
      'peripheral-io',
      configured,
      configured ? `${rows.length} Ch` : '—',
      [],
      rows,
    );
  };

  const modules: Record<SystemIoModuleId, SystemIoModuleOverview> = {
    EcuM: buildEntry(
      'EcuM',
      'system-watchdog',
      ecumConfigured,
      ecumMetric,
      ecumKeyParams,
      ecumRows,
    ),
    WdgM: buildEntry(
      'WdgM',
      'system-watchdog',
      wdgmConfigured,
      wdgmMetric,
      wdgmKeyParams,
      wdgmRows,
    ),
    WdgIf: buildEntry('WdgIf', 'system-watchdog', wdgifConfigured, wdgifMetric, [], wdgifRows),
    Wdg: buildEntry('Wdg', 'system-watchdog', wdgConfigured, wdgMetric, wdgKeyParams, wdgRows),
    Gpt: buildEntry('Gpt', 'system-watchdog', gptConfigured, gptMetric, gptKeyParams, gptRows),
    IoHwAb: buildEntry('IoHwAb', 'peripheral-io', ioConfigured, ioMetric, [], ioRows),
    Dio: buildEntry('Dio', 'peripheral-io', dioConfigured, dioMetric, [], dioRows),
    Adc: buildEntry('Adc', 'peripheral-io', adcConfigured, adcMetric, [], adcRows),
    CanTrcv: transceiver('CanTrcv'),
    LinTrcv: transceiver('LinTrcv'),
    Pwm: buildEntry('Pwm', 'peripheral-io', pwmConfigured, pwmMetric, [], pwmRows),
  };

  const systemWatchdog = SYSTEM_WATCHDOG_IDS.map((id) => modules[id]);
  const peripheralIo = PERIPHERAL_IO_IDS.map((id) => modules[id]);
  const configuredCount = SYSTEM_IO_MODULE_IDS.filter((id) => modules[id].configured).length;

  return {
    modules,
    systemWatchdog,
    peripheralIo,
    configuredCount,
    totalCount: SYSTEM_IO_MODULE_IDS.length,
  };
}
