import { isMessage, ProductError } from '../../i18n';
import type {
  AssemblyProjection,
  AssemblyTask,
  InstanceEvent,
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

export const RX_CHAIN_VALID_IDENT_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
export const RX_CHAIN_AUTO_VALUE = '__auto__';
export const RX_CHAIN_DEFAULT_PERIOD_SECONDS = '0.01';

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

export function sortedTasksForRxChain(assembly: AssemblyProjection | null): AssemblyTask[] {
  if (!assembly) return [];
  return [...assembly.tasks].sort((a, b) => {
    if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
    return a.path.localeCompare(b.path);
  });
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
  const byRunnable = new Map<string, RxChainRunnableOption>();
  for (const ev of assembly.events) {
    if (ev.instance !== instancePath || !ev.runnable) continue;
    const prev = byRunnable.get(ev.runnable);
    if (!prev || (prev.eventKind !== 'TIMING-EVENT' && ev.kind === 'TIMING-EVENT')) {
      byRunnable.set(ev.runnable, {
        runnablePath: ev.runnable,
        shortName: shortPathName(ev.runnable) || ev.runnable,
        eventKind: ev.kind,
        periodSeconds: ev.periodSeconds,
        state: ev.state,
        task: ev.task,
        osEvent: ev.osEvent,
        timingSource: ev.timingSource,
      });
    }
  }
  return [...byRunnable.values()].sort((a, b) => {
    const aTiming = a.eventKind === 'TIMING-EVENT' ? 0 : 1;
    const bTiming = b.eventKind === 'TIMING-EVENT' ? 0 : 1;
    if (aTiming !== bTiming) return aTiming - bTiming;
    return a.runnablePath.localeCompare(b.runnablePath);
  });
}

export function listInstanceOptionsWithDisambiguation(assembly: AssemblyProjection | null): Array<{
  instance: SwcInstance;
  label: string;
  sharedCount: number;
}> {
  if (!assembly) return [];
  const disambig = computeDisambiguationPaths(assembly.instances.map((i) => i.path));
  const typeCount = new Map<string, number>();
  for (const inst of assembly.instances) {
    typeCount.set(inst.typePath, (typeCount.get(inst.typePath) ?? 0) + 1);
  }
  return [...assembly.instances]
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

export function buildInitialRxChainForm(
  signalName: string,
  assembly: AssemblyProjection | null,
): RxChainFormState {
  const stem = capitalizeStem(signalName);
  const existingTypes = new Set((assembly?.types ?? []).map((t) => shortPathName(t.path)));
  const existingInstances = new Set((assembly?.instances ?? []).map((i) => shortPathName(i.path)));

  const composition =
    assembly?.compositions.find((comp) =>
      assembly.instances.some((inst) => inst.composition === comp),
    ) ??
    assembly?.compositions[0] ??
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
  const defaultOsEventPath =
    firstTask?.extended && firstTask.osEvents.length > 0
      ? firstTask.osEvents[0]!
      : RX_CHAIN_AUTO_VALUE;

  const firstInstance = assembly?.instances[0] ?? null;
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
  const reuseNewRunnableName = sanitizeShortName(`Read${stem}`, 'ReadRx');
  const reuseNewSymbol = sanitizeShortName(
    `${reuseTypeName}_${reuseNewRunnableName}`,
    'Swc_ReadRx',
  );

  return {
    mode: 'createSwc',
    composition,
    typeName,
    instanceName,
    createPortName,
    createRunnableName,
    createSymbol,
    createPeriodSeconds: RX_CHAIN_DEFAULT_PERIOD_SECONDS,
    reuseInstancePath,
    reusePortMode: 'createPort',
    reusePortPath: rPorts[0]?.endpoint.port ?? '',
    reuseNewPortName,
    reuseRunnableMode: firstRunnable ? 'reuseRunnable' : 'createRunnable',
    reuseRunnablePath: firstRunnable?.runnablePath ?? '',
    reuseNewRunnableName,
    reuseNewSymbol,
    reuseNewPeriodSeconds: RX_CHAIN_DEFAULT_PERIOD_SECONDS,
    taskMode: 'reuseTask',
    taskPath: defaultTaskPath,
    osEventPath: defaultOsEventPath,
    timingSourcePath: RX_CHAIN_AUTO_VALUE,
  };
}

export function isValidPeriodSeconds(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) return false;
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) && num > 0;
}

export function validateRxChainForm(
  form: RxChainFormState,
  selectedReuseRunnable: RxChainRunnableOption | null,
): RxChainFormValidation {
  const errors: Record<string, string> = {};

  if (form.mode === 'createSwc') {
    if (!form.composition.trim()) errors.composition = 'required';
    if (!RX_CHAIN_VALID_IDENT_RE.test(form.typeName.trim())) errors.typeName = 'ident';
    if (!RX_CHAIN_VALID_IDENT_RE.test(form.instanceName.trim())) errors.instanceName = 'ident';
    if (!RX_CHAIN_VALID_IDENT_RE.test(form.createPortName.trim())) errors.createPortName = 'ident';
    if (!RX_CHAIN_VALID_IDENT_RE.test(form.createRunnableName.trim()))
      errors.createRunnableName = 'ident';
    if (!RX_CHAIN_VALID_IDENT_RE.test(form.createSymbol.trim())) errors.createSymbol = 'ident';
    if (!isValidPeriodSeconds(form.createPeriodSeconds)) errors.createPeriodSeconds = 'period';
    if (!form.taskPath.trim()) errors.taskPath = 'noTask';
  } else {
    if (!form.reuseInstancePath.trim()) errors.reuseInstancePath = 'required';
    if (form.reusePortMode === 'reusePort') {
      if (!form.reusePortPath.trim()) errors.reusePortPath = 'required';
    } else if (!RX_CHAIN_VALID_IDENT_RE.test(form.reuseNewPortName.trim())) {
      errors.reuseNewPortName = 'ident';
    }
    if (form.reuseRunnableMode === 'reuseRunnable') {
      if (!form.reuseRunnablePath.trim()) errors.reuseRunnablePath = 'required';
    } else {
      if (!RX_CHAIN_VALID_IDENT_RE.test(form.reuseNewRunnableName.trim())) {
        errors.reuseNewRunnableName = 'ident';
      }
      if (!RX_CHAIN_VALID_IDENT_RE.test(form.reuseNewSymbol.trim())) {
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
    return {
      comSignalPath: canonical,
      target: {
        mode: 'createSwc',
        packagePath: null,
        targetFile: null,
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
