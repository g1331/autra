import { isMessage, ProductError } from '../../i18n';
import type {
  AssemblyProjection,
  AssemblyTask,
  InstanceEvent,
  ProjectProjection,
  ReferenceEdge,
  RxChainItemKind,
  RxChainTaskBindingStrategy,
  RxSignalChainRequest,
  SwcInstance,
  SwcPort,
} from '../../ipc/types';
import {
  parentPathOf,
  sanitizeShortName,
  shortPathName,
  suggestUniqueShortName,
} from './model/assembly';
import { computeDisambiguationPaths } from './model/assemblyTopology';

export const RX_CHAIN_SHORT_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
export const RX_CHAIN_C_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const RX_CHAIN_VALID_IDENT_RE = RX_CHAIN_SHORT_NAME_RE;
export const RX_CHAIN_AUTO_VALUE = '__auto__';
export const RX_CHAIN_DEFAULT_PERIOD_SECONDS = '0.01';

const MAX_PERIOD_MS = 4_294_967_295n;
const RTE_SWC_INSTANCE_DEF = '/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance';
const ECUC_PARTITION_DEF = '/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition';

export const RX_CHAIN_ITEM_KIND_LABEL_KEYS: Record<RxChainItemKind, string> = {
  comSignal: 'editor.comm.rxChain.kind.comSignal',
  systemSignal: 'editor.comm.rxChain.kind.systemSignal',
  dataType: 'editor.comm.rxChain.kind.dataType',
  dataTypeMappingSet: 'editor.comm.rxChain.kind.dataTypeMappingSet',
  portInterface: 'editor.comm.rxChain.kind.portInterface',
  swcType: 'editor.comm.rxChain.kind.swcType',
  swcInstance: 'editor.comm.rxChain.kind.swcInstance',
  port: 'editor.comm.rxChain.kind.port',
  variableAccess: 'editor.comm.rxChain.kind.variableAccess',
  runnable: 'editor.comm.rxChain.kind.runnable',
  timingEvent: 'editor.comm.rxChain.kind.timingEvent',
  osTask: 'editor.comm.rxChain.kind.osTask',
  osEvent: 'editor.comm.rxChain.kind.osEvent',
  timingSource: 'editor.comm.rxChain.kind.timingSource',
  ecuMapping: 'editor.comm.rxChain.kind.ecuMapping',
  rteInstance: 'editor.comm.rxChain.kind.rteInstance',
  eventToTaskMapping: 'editor.comm.rxChain.kind.eventToTaskMapping',
  signalMapping: 'editor.comm.rxChain.kind.signalMapping',
  comUserSignal: 'editor.comm.rxChain.kind.comUserSignal',
};

export type RxChainMode = 'createSwc' | 'reuseInstance';
export type RxChainPortMode = 'createPort' | 'reusePort';
export type RxChainRunnableMode = 'reuseRunnable' | 'createRunnable';
export type RxChainTaskMode = 'keepExisting' | 'reuseTask';

export type RxChainRunnableOption = {
  runnablePath: string;
  shortName: string;
  eventKind: string;
  periodSeconds: string | null;
  state: InstanceEvent['state'];
  task: string | null;
  osEvent: string | null;
  timingSource: string | null;
};

export type RxChainFormState = {
  mode: RxChainMode;
  // CreateSwc fields
  composition: string;
  packagePath: string;
  targetFile: string;
  typeName: string;
  instanceName: string;
  createPortName: string;
  createRunnableName: string;
  createSymbol: string;
  createPeriodSeconds: string;
  // ReuseInstance fields
  reuseInstancePath: string;
  reusePortMode: RxChainPortMode;
  reusePortPath: string;
  reuseNewPortName: string;
  reuseRunnableMode: RxChainRunnableMode;
  reuseRunnablePath: string;
  reuseNewRunnableName: string;
  reuseNewSymbol: string;
  reuseNewPeriodSeconds: string;
  // Task binding fields (honest boundary: reuse existing OS tasks or keep existing binding)
  taskMode: RxChainTaskMode;
  taskPath: string;
  osEventPath: string;
  timingSourcePath: string;
};

export type RxChainFormValidation = {
  valid: boolean;
  errors: Record<string, string>;
};

const STALE_ERROR_KEYS = new Set([
  'backend.assembly.rx_chain.stale',
  'backend.assembly.stale',
  'backend.workbench.stale_delivery',
  'controller.error.staleDelivery',
  'backend.arxml.persistence.save_preview_stale',
  'backend.arxml.persistence.external_modification_overwrite_refused',
]);

const STALE_ERROR_TEXT_RE =
  /\b(stale|revision|fingerprint|outdated|superseded|changed\s+since\s+preview|preview\s+again)\b|重新预览|预览后已变化|工程或请求已变化|已过期|指纹不匹配/i;

export const TIMING_OR_TASK_BLOCKER_CODES = new Set([
  'TIMING_SOURCE_MISSING',
  'TIMING_SOURCE_INCOMPATIBLE',
  'TIMING_SOURCE_AMBIGUOUS',
  'TASK_INCOMPATIBLE',
  'EVENT_ALREADY_BOUND_DIFFERENT_TASK',
]);

export const TARGET_LOCATION_BLOCKER_CODES = new Set([
  'TARGET_FILE_AMBIGUOUS',
  'TARGET_PACKAGE_NOT_FOUND',
]);

function collectErrorSignals(
  value: unknown,
  keys: Set<string>,
  texts: string[],
  seen: Set<object> = new Set(),
): void {
  if (value == null) return;
  if (typeof value === 'string') {
    if (value.trim()) texts.push(value);
    return;
  }
  if (typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (value instanceof Error) {
    if (value.message.trim()) texts.push(value.message);
    if (value instanceof ProductError) {
      collectErrorSignals(value.text, keys, texts, seen);
    } else if ('text' in value) {
      collectErrorSignals((value as { text?: unknown }).text, keys, texts, seen);
    }
    if ('cause' in value) {
      collectErrorSignals((value as { cause?: unknown }).cause, keys, texts, seen);
    }
    return;
  }
  if (isMessage(value)) {
    keys.add(value.key);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectErrorSignals(item, keys, texts, seen);
    return;
  }
  const rec = value as Record<string, unknown>;
  if ('text' in rec && rec.text !== value) collectErrorSignals(rec.text, keys, texts, seen);
  if ('message' in rec && rec.message !== value)
    collectErrorSignals(rec.message, keys, texts, seen);
}

export function isRxChainStaleError(error: unknown): boolean {
  const keys = new Set<string>();
  const texts: string[] = [];
  collectErrorSignals(error, keys, texts);
  for (const key of keys) {
    if (STALE_ERROR_KEYS.has(key)) return true;
  }
  const combined = texts.join('\n');
  return Boolean(combined && STALE_ERROR_TEXT_RE.test(combined));
}

export function isAssemblyProjectionFresh(
  assembly: AssemblyProjection | null,
  status: string,
  projectionInputFingerprint: string | null | undefined,
  assemblyProjectionFingerprint: string | null | undefined,
): boolean {
  const assemblyLoading = status === 'loading';
  return Boolean(
    assembly &&
    !assemblyLoading &&
    (!projectionInputFingerprint ||
      !assemblyProjectionFingerprint ||
      assemblyProjectionFingerprint === projectionInputFingerprint),
  );
}

export function parsePeriodMilliseconds(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^\+?(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/.exec(trimmed);
  if (!match) return null;
  const mantissa = match[1]!;
  const expStr = match[2];
  let exponent = 0;
  if (expStr !== undefined) {
    const parsedExp = Number.parseInt(expStr, 10);
    if (!Number.isSafeInteger(parsedExp) || parsedExp < -1000 || parsedExp > 1000) return null;
    exponent = parsedExp;
  }
  const dotIdx = mantissa.indexOf('.');
  const whole = dotIdx >= 0 ? mantissa.slice(0, dotIdx) : mantissa;
  const fraction = dotIdx >= 0 ? mantissa.slice(dotIdx + 1) : '';
  const digits = whole + fraction;
  if (!digits) return null;
  const trimmedTrailing = digits.replace(/0+$/, '');
  if (!trimmedTrailing) return null;
  const significant = trimmedTrailing.replace(/^0+/, '');
  if (!significant) return null;
  const trailingZeros = digits.length - trimmedTrailing.length;
  const scale = exponent + trailingZeros - fraction.length + 3;
  if (scale < 0) return null;
  if (significant.length + scale > 10) return null;
  const ms = BigInt(significant) * 10n ** BigInt(scale);
  if (ms < 1n || ms > MAX_PERIOD_MS) return null;
  return Number(ms);
}

export function isValidPeriodSeconds(raw: string): boolean {
  return parsePeriodMilliseconds(raw) !== null;
}

export function collectSubCompositionPaths(assembly: AssemblyProjection | null): Set<string> {
  const subCompositions = new Set<string>();
  if (!assembly) return subCompositions;
  const compSet = new Set(assembly.compositions);
  for (const inst of assembly.instances) {
    if (compSet.has(inst.typePath)) {
      subCompositions.add(inst.typePath);
    }
  }
  for (const ty of assembly.types) {
    if (ty.kind === 'COMPOSITION-SW-COMPONENT-TYPE' && ty.instances.length > 0) {
      subCompositions.add(ty.path);
    }
  }
  return subCompositions;
}

export function listRootCompositions(assembly: AssemblyProjection | null): string[] {
  if (!assembly) return [];
  const subCompositions = collectSubCompositionPaths(assembly);
  const roots = assembly.compositions.filter((comp) => !subCompositions.has(comp));
  return roots.length > 0 ? roots : [...assembly.compositions];
}

export function isRootApplicationInstance(
  assembly: AssemblyProjection | null,
  inst: SwcInstance,
  subCompositions?: ReadonlySet<string>,
): boolean {
  if (!assembly) return false;
  const subs = subCompositions ?? collectSubCompositionPaths(assembly);
  if (subs.has(inst.composition)) return false;
  const ty = assembly.types.find((t) => t.path === inst.typePath);
  return ty?.kind === 'APPLICATION-SW-COMPONENT-TYPE';
}

export function sortedTasksForRxChain(assembly: AssemblyProjection | null): AssemblyTask[] {
  if (!assembly) return [];
  return [...assembly.tasks].sort((a, b) => {
    if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
    return a.path.localeCompare(b.path);
  });
}

export function inferDefaultPeriodSecondsForTask(
  assembly: AssemblyProjection | null,
  taskPath: string,
): string {
  if (!assembly || !taskPath) return RX_CHAIN_DEFAULT_PERIOD_SECONDS;
  const boundCounts = new Map<string, { raw: string; ms: number; count: number }>();
  let fallbackMatchingTask: string | null = null;
  for (const ev of assembly.events) {
    if (ev.kind !== 'TIMING-EVENT' || ev.task !== taskPath || !ev.periodSeconds) continue;
    const raw = ev.periodSeconds.trim();
    const ms = parsePeriodMilliseconds(raw);
    if (ms === null) continue;
    if (ev.state === 'bound') {
      const key = String(ms);
      const prev = boundCounts.get(key);
      if (prev) prev.count += 1;
      else boundCounts.set(key, { raw, ms, count: 1 });
    } else if (!fallbackMatchingTask) {
      fallbackMatchingTask = raw;
    }
  }
  if (boundCounts.size > 0) {
    const best = [...boundCounts.values()].sort((a, b) =>
      b.count !== a.count ? b.count - a.count : a.ms - b.ms,
    )[0];
    if (best) return best.raw;
  }
  return fallbackMatchingTask ?? RX_CHAIN_DEFAULT_PERIOD_SECONDS;
}

export function listInstanceRPorts(
  assembly: AssemblyProjection | null,
  instancePath: string,
): SwcPort[] {
  if (!assembly || !instancePath) return [];
  return assembly.ports
    .filter((port) => port.endpoint.context === instancePath && port.direction === 'R')
    .sort((a, b) => a.endpoint.port.localeCompare(b.endpoint.port));
}

export function listInstanceRunnableOptions(
  assembly: AssemblyProjection | null,
  instancePath: string,
): RxChainRunnableOption[] {
  if (!assembly || !instancePath) return [];
  const eventsByRunnable = new Map<string, InstanceEvent[]>();
  for (const ev of assembly.events) {
    if (ev.instance !== instancePath || !ev.runnable) continue;
    const bucket = eventsByRunnable.get(ev.runnable);
    if (bucket) bucket.push(ev);
    else eventsByRunnable.set(ev.runnable, [ev]);
  }
  const out: RxChainRunnableOption[] = [];
  for (const [runnablePath, events] of eventsByRunnable) {
    if (events.length !== 1) continue;
    const ev = events[0]!;
    if (ev.kind !== 'TIMING-EVENT') continue;
    out.push({
      runnablePath,
      shortName: shortPathName(runnablePath) || runnablePath,
      eventKind: ev.kind,
      periodSeconds: ev.periodSeconds,
      state: ev.state,
      task: ev.task,
      osEvent: ev.osEvent,
      timingSource: ev.timingSource,
    });
  }
  return out.sort((a, b) => a.runnablePath.localeCompare(b.runnablePath));
}

export function listInstanceOptionsWithDisambiguation(assembly: AssemblyProjection | null): Array<{
  instance: SwcInstance;
  label: string;
  sharedCount: number;
}> {
  if (!assembly) return [];
  const subCompositions = collectSubCompositionPaths(assembly);
  const eligibleInstances = assembly.instances.filter((inst) =>
    isRootApplicationInstance(assembly, inst, subCompositions),
  );
  const disambig = computeDisambiguationPaths(eligibleInstances.map((i) => i.path));
  const typeCount = new Map<string, number>();
  for (const inst of assembly.instances) {
    typeCount.set(inst.typePath, (typeCount.get(inst.typePath) ?? 0) + 1);
  }
  return [...eligibleInstances]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((inst) => {
      const short = shortPathName(inst.path);
      const typeName = shortPathName(inst.typePath);
      const pathHint = disambig.get(inst.path);
      const sharedCount = typeCount.get(inst.typePath) ?? 1;
      const meta = [typeName, pathHint].filter(Boolean).join(' · ');
      return {
        instance: inst,
        label: meta ? `${short} (${meta})` : short,
        sharedCount,
      };
    });
}

export function listArPackagePaths(projection: ProjectProjection | null | undefined): string[] {
  if (!projection || !Array.isArray(projection.objects)) return [];
  const seen = new Set<string>();
  const packages: string[] = [];
  for (const obj of projection.objects) {
    if (obj.kind !== 'AR-PACKAGE') continue;
    const path = typeof obj.path === 'string' ? obj.path.trim() : '';
    if (path && !seen.has(path)) {
      seen.add(path);
      packages.push(path);
    }
  }
  return packages.sort((a, b) => a.localeCompare(b));
}

export function listWritableArxmlFiles(
  projection: ProjectProjection | null | undefined,
  packagePath?: string | null,
): string[] {
  if (!projection || !Array.isArray(projection.sources)) return [];
  const writableBySourceId = new Map<string, string>();
  const allWritable: string[] = [];
  const seen = new Set<string>();
  for (const src of projection.sources) {
    if (src.readonly) continue;
    const path = typeof src.path === 'string' ? src.path.trim() : '';
    if (!path || !/\.arxml$/i.test(path)) continue;
    writableBySourceId.set(src.sourceId, path);
    if (!seen.has(path)) {
      seen.add(path);
      allWritable.push(path);
    }
  }
  allWritable.sort((a, b) => a.localeCompare(b));
  const pkg = packagePath && packagePath !== RX_CHAIN_AUTO_VALUE ? packagePath.trim() : '';
  if (!pkg) return allWritable;

  const pkgFiles: string[] = [];
  const pkgSeen = new Set<string>();
  for (const obj of projection.objects ?? []) {
    if (
      obj.kind !== 'AR-PACKAGE' ||
      (typeof obj.path === 'string' ? obj.path.trim() : '') !== pkg
    ) {
      continue;
    }
    const filePath = writableBySourceId.get(obj.sourceId);
    if (filePath && !pkgSeen.has(filePath)) {
      pkgSeen.add(filePath);
      pkgFiles.push(filePath);
    }
  }
  return pkgFiles.length > 0 ? pkgFiles.sort((a, b) => a.localeCompare(b)) : allWritable;
}

function capitalizeStem(raw: string): string {
  const clean = sanitizeShortName(raw, 'RxSignal');
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function suggestUniquePortNameForInstance(
  signalName: string,
  assembly: AssemblyProjection | null,
  instancePath: string,
): string {
  const stem = capitalizeStem(signalName);
  const inst = assembly?.instances.find((item) => item.path === instancePath) ?? null;
  const existing = new Set<string>();
  if (assembly && inst) {
    for (const port of assembly.ports) {
      if (
        port.endpoint.context === instancePath ||
        parentPathOf(port.endpoint.port) === inst.typePath
      ) {
        existing.add(shortPathName(port.endpoint.port));
      }
    }
  }
  return suggestUniqueShortName(`${stem}In`, existing, 'RxIn');
}

export function suggestUniqueRunnableNameForInstance(
  signalName: string,
  assembly: AssemblyProjection | null,
  instancePath: string,
): string {
  const stem = capitalizeStem(signalName);
  const inst = assembly?.instances.find((item) => item.path === instancePath) ?? null;
  const siblingPaths = new Set<string>();
  if (instancePath) siblingPaths.add(instancePath);
  if (assembly && inst) {
    for (const other of assembly.instances) {
      if (other.typePath === inst.typePath) {
        siblingPaths.add(other.path);
      }
    }
  }
  const existing = new Set<string>();
  if (assembly) {
    for (const ev of assembly.events) {
      if (!ev.runnable) continue;
      if (siblingPaths.has(ev.instance) || (inst && ev.runnable.startsWith(`${inst.typePath}/`))) {
        existing.add(shortPathName(ev.runnable));
      }
    }
  }
  return suggestUniqueShortName(`Read${stem}`, existing, 'ReadRx');
}

export function buildInitialRxChainForm(
  signalName: string,
  assembly: AssemblyProjection | null,
): RxChainFormState {
  const stem = capitalizeStem(signalName);
  const existingTypes = new Set((assembly?.types ?? []).map((t) => shortPathName(t.path)));
  const existingInstances = new Set((assembly?.instances ?? []).map((i) => shortPathName(i.path)));

  const rootCompositions = listRootCompositions(assembly);
  const composition =
    rootCompositions.find((comp) =>
      assembly?.instances.some((inst) => inst.composition === comp),
    ) ??
    rootCompositions[0] ??
    '';

  const typeName = suggestUniqueShortName(`${stem}Reader`, existingTypes, 'RxReader');
  const instanceName = suggestUniqueShortName(
    `${typeName}Instance`,
    existingInstances,
    'RxReaderInstance',
  );
  const createPortName = sanitizeShortName(`${stem}In`, 'RxIn');
  const createRunnableName = sanitizeShortName(`${stem}Step`, 'Step');
  const createSymbol = sanitizeShortName(`${typeName}_${createRunnableName}`, 'RxReader_Step');

  const tasks = sortedTasksForRxChain(assembly);
  const firstTask = tasks[0] ?? null;
  const defaultTaskPath = firstTask?.path ?? '';
  const defaultPeriodSeconds = inferDefaultPeriodSecondsForTask(assembly, defaultTaskPath);

  const instanceOptions = listInstanceOptionsWithDisambiguation(assembly);
  const firstInstance = instanceOptions[0]?.instance ?? null;
  const reuseInstancePath = firstInstance?.path ?? '';
  const rPorts = listInstanceRPorts(assembly, reuseInstancePath);
  const runnables = listInstanceRunnableOptions(assembly, reuseInstancePath);
  const firstRunnable = runnables[0] ?? null;
  const reuseNewPortName = suggestUniquePortNameForInstance(
    signalName,
    assembly,
    reuseInstancePath,
  );
  const reuseTypeName = firstInstance ? shortPathName(firstInstance.typePath) : 'Swc';
  const reuseNewRunnableName = suggestUniqueRunnableNameForInstance(
    signalName,
    assembly,
    reuseInstancePath,
  );
  const reuseNewSymbol = sanitizeShortName(
    `${reuseTypeName}_${reuseNewRunnableName}`,
    'Swc_ReadRx',
  );

  return {
    mode: 'createSwc',
    composition,
    packagePath: RX_CHAIN_AUTO_VALUE,
    targetFile: RX_CHAIN_AUTO_VALUE,
    typeName,
    instanceName,
    createPortName,
    createRunnableName,
    createSymbol,
    createPeriodSeconds: defaultPeriodSeconds,
    reuseInstancePath,
    reusePortMode: 'createPort',
    reusePortPath: rPorts[0]?.endpoint.port ?? '',
    reuseNewPortName,
    reuseRunnableMode: firstRunnable ? 'reuseRunnable' : 'createRunnable',
    reuseRunnablePath: firstRunnable?.runnablePath ?? '',
    reuseNewRunnableName,
    reuseNewSymbol,
    reuseNewPeriodSeconds: defaultPeriodSeconds,
    taskMode: 'reuseTask',
    taskPath: defaultTaskPath,
    osEventPath: RX_CHAIN_AUTO_VALUE,
    timingSourcePath: RX_CHAIN_AUTO_VALUE,
  };
}

export function validateRxChainForm(
  form: RxChainFormState,
  selectedReuseRunnable: RxChainRunnableOption | null,
): RxChainFormValidation {
  const errors: Record<string, string> = {};

  if (form.mode === 'createSwc') {
    if (!form.composition.trim()) errors.composition = 'required';
    if (!RX_CHAIN_SHORT_NAME_RE.test(form.typeName.trim())) errors.typeName = 'ident';
    if (!RX_CHAIN_SHORT_NAME_RE.test(form.instanceName.trim())) errors.instanceName = 'ident';
    if (!RX_CHAIN_SHORT_NAME_RE.test(form.createPortName.trim())) errors.createPortName = 'ident';
    if (!RX_CHAIN_SHORT_NAME_RE.test(form.createRunnableName.trim()))
      errors.createRunnableName = 'ident';
    if (!RX_CHAIN_C_IDENT_RE.test(form.createSymbol.trim())) errors.createSymbol = 'ident';
    if (!isValidPeriodSeconds(form.createPeriodSeconds)) errors.createPeriodSeconds = 'period';
    if (!form.taskPath.trim()) errors.taskPath = 'noTask';
  } else {
    if (!form.reuseInstancePath.trim()) errors.reuseInstancePath = 'required';
    if (form.reusePortMode === 'reusePort') {
      if (!form.reusePortPath.trim()) errors.reusePortPath = 'required';
    } else if (!RX_CHAIN_SHORT_NAME_RE.test(form.reuseNewPortName.trim())) {
      errors.reuseNewPortName = 'ident';
    }
    if (form.reuseRunnableMode === 'reuseRunnable') {
      if (!form.reuseRunnablePath.trim() || !selectedReuseRunnable) {
        errors.reuseRunnablePath = 'required';
      }
    } else {
      if (!RX_CHAIN_SHORT_NAME_RE.test(form.reuseNewRunnableName.trim())) {
        errors.reuseNewRunnableName = 'ident';
      }
      if (!RX_CHAIN_C_IDENT_RE.test(form.reuseNewSymbol.trim())) {
        errors.reuseNewSymbol = 'ident';
      }
      if (!isValidPeriodSeconds(form.reuseNewPeriodSeconds)) {
        errors.reuseNewPeriodSeconds = 'period';
      }
    }
    const canKeepExisting =
      form.reuseRunnableMode === 'reuseRunnable' && selectedReuseRunnable?.state === 'bound';
    const keepsExisting = form.taskMode === 'keepExisting' && canKeepExisting;
    if (!keepsExisting && !form.taskPath.trim()) {
      errors.taskPath = 'noTask';
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

function buildReuseTaskBinding(
  form: RxChainFormState,
  selectedTask: AssemblyTask | null,
): RxChainTaskBindingStrategy | null {
  if (!form.taskPath.trim()) return null;
  const timingSourcePath =
    form.timingSourcePath && form.timingSourcePath !== RX_CHAIN_AUTO_VALUE
      ? form.timingSourcePath
      : null;
  const osEventPath =
    selectedTask?.extended && form.osEventPath && form.osEventPath !== RX_CHAIN_AUTO_VALUE
      ? form.osEventPath
      : null;
  return {
    mode: 'reuseTask',
    taskPath: form.taskPath.trim(),
    osEventPath,
    timingSourcePath,
    position: null,
  };
}

export function buildRxSignalChainRequest(
  comSignalPath: string,
  form: RxChainFormState,
  selectedTask: AssemblyTask | null,
  selectedReuseRunnable: RxChainRunnableOption | null,
): RxSignalChainRequest | null {
  const canonical = comSignalPath.trim();
  if (!canonical) return null;
  const validation = validateRxChainForm(form, selectedReuseRunnable);
  if (!validation.valid) return null;

  if (form.mode === 'createSwc') {
    const taskBinding = buildReuseTaskBinding(form, selectedTask);
    if (!taskBinding) return null;
    const packagePath =
      form.packagePath && form.packagePath !== RX_CHAIN_AUTO_VALUE
        ? form.packagePath.trim() || null
        : null;
    const targetFile =
      form.targetFile && form.targetFile !== RX_CHAIN_AUTO_VALUE
        ? form.targetFile.trim() || null
        : null;
    return {
      comSignalPath: canonical,
      target: {
        mode: 'createSwc',
        packagePath,
        targetFile,
        typeName: form.typeName.trim(),
        composition: form.composition.trim(),
        instanceName: form.instanceName.trim(),
        portName: form.createPortName.trim(),
        runnableName: form.createRunnableName.trim(),
        symbol: form.createSymbol.trim(),
        periodSeconds: form.createPeriodSeconds.trim(),
        taskBinding,
      },
    };
  }

  const canKeepExisting =
    form.reuseRunnableMode === 'reuseRunnable' && selectedReuseRunnable?.state === 'bound';
  const taskBinding =
    form.taskMode === 'keepExisting' && canKeepExisting
      ? null
      : buildReuseTaskBinding(form, selectedTask);
  if (!(form.taskMode === 'keepExisting' && canKeepExisting) && !taskBinding) return null;

  return {
    comSignalPath: canonical,
    target: {
      mode: 'reuseInstance',
      instancePath: form.reuseInstancePath.trim(),
      port:
        form.reusePortMode === 'reusePort'
          ? { mode: 'reusePort', portPath: form.reusePortPath.trim() }
          : { mode: 'createPort', portName: form.reuseNewPortName.trim(), interfacePath: null },
      runnable:
        form.reuseRunnableMode === 'reuseRunnable'
          ? { mode: 'reuseRunnable', runnablePath: form.reuseRunnablePath.trim() }
          : {
              mode: 'createRunnable',
              runnableName: form.reuseNewRunnableName.trim(),
              symbol: form.reuseNewSymbol.trim(),
              periodSeconds: form.reuseNewPeriodSeconds.trim(),
            },
      taskBinding,
    },
  };
}

function refMatchesInstance(
  ref: ReferenceEdge,
  instancePath: string,
  instanceObjectId: string | null,
): boolean {
  const raw = typeof ref.rawPath === 'string' ? ref.rawPath.trim() : '';
  return raw === instancePath || (instanceObjectId !== null && ref.targetId === instanceObjectId);
}

/**
 * Checks whether a root-composition APPLICATION-SW-COMPONENT-TYPE instance is missing
 * ECU (`SWC-TO-ECU-MAPPING`), RTE (`RteSwComponentInstance`), or unique `EcucPartition`
 * instance mapping. Never treats `ev.owner !== null && ev.state === 'unknown'` (event-level
 * task mapping gap) as missing instance mapping.
 */
export function checkInstanceNeedsEcuRteMapping(
  instance: SwcInstance | null | undefined,
  relatedEvents: readonly InstanceEvent[],
  projection: ProjectProjection | null | undefined,
  assembly?: AssemblyProjection | null,
  typeKind?: string | null,
): boolean {
  if (!instance) return false;
  const resolvedTypeKind =
    typeKind ?? assembly?.types.find((t) => t.path === instance.typePath)?.kind ?? null;
  if (resolvedTypeKind && resolvedTypeKind !== 'APPLICATION-SW-COMPONENT-TYPE') {
    return false;
  }
  if (assembly) {
    const subCompositions = collectSubCompositionPaths(assembly);
    if (subCompositions.has(instance.composition)) {
      return false;
    }
  }
  if (relatedEvents.some((ev) => ev.owner === null)) {
    return true;
  }
  if (!projection || !Array.isArray(projection.objects) || projection.objects.length === 0) {
    return false;
  }

  let instanceObjectId: string | null = null;
  const ecuMappingIds = new Set<string>();
  const rteInstanceIds = new Set<string>();
  const ecucPartitionIds: string[] = [];

  for (const obj of projection.objects) {
    if (obj.path === instance.path && obj.kind === 'SW-COMPONENT-PROTOTYPE') {
      instanceObjectId = obj.objectId;
    }
    if (obj.kind === 'SWC-TO-ECU-MAPPING') {
      ecuMappingIds.add(obj.objectId);
    } else if (
      obj.definitionId === RTE_SWC_INSTANCE_DEF ||
      (obj.definitionId?.startsWith('/AUTOSAR/EcucDefs/Rte/') &&
        obj.definitionId.endsWith('/RteSwComponentInstance'))
    ) {
      rteInstanceIds.add(obj.objectId);
    } else if (
      obj.definitionId === ECUC_PARTITION_DEF ||
      (obj.definitionId?.startsWith('/AUTOSAR/EcucDefs/EcuC/') &&
        obj.definitionId.endsWith('/EcucPartition'))
    ) {
      ecucPartitionIds.push(obj.objectId);
    }
  }

  let hasEcuMapping = false;
  let hasRteInstance = false;
  const uniquePartitionId = ecucPartitionIds.length === 1 ? ecucPartitionIds[0]! : null;
  let hasPartitionMapping = uniquePartitionId === null;

  for (const ref of projection.references ?? []) {
    if (!refMatchesInstance(ref, instance.path, instanceObjectId)) continue;
    if (ecuMappingIds.has(ref.objectId)) hasEcuMapping = true;
    if (rteInstanceIds.has(ref.objectId)) hasRteInstance = true;
    if (uniquePartitionId !== null && ref.objectId === uniquePartitionId) {
      hasPartitionMapping = true;
    }
  }

  return !hasEcuMapping || !hasRteInstance || !hasPartitionMapping;
}
