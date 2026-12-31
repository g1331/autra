import { useMemo, useState } from 'react';
import { Check, Copy, RotateCcw, Send, StepForward } from 'lucide-react';
import { Section } from '../../shared/ui/Surfaces';
import { Button } from '../../shared/ui/Button';
import { useLocale } from '../../i18n';
import type {
  TestbenchDiagnosticInfo,
  TestbenchDid,
  TestbenchSessionSnapshot,
  UdsResponseView,
} from '../../ipc/types';
import {
  parseSingleDidReadRequest,
  type TestbenchDidTargetContext,
  type TestbenchHistoricalUdsEntry,
} from '../delivery/state';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { formatHexIdentifier } from './bitLayout';
import { parseHexPayload } from './TestbenchView';
import {
  buildUds1904RequestHex,
  decodePrintableAsciiFromHex,
  isAllZeroHex,
} from './TestbenchDtcDecoder';

export type UdsConsoleTab = 'session' | 'did' | 'routine' | 'dtc' | 'raw';

const QUICK_RAW_PRESETS = ['22 F1 86', '27 01', '19 02 FF', '14 FF FF FF', '85 02'];

function formatCanIdLabel(canId: number, extended: boolean): string {
  return formatHexIdentifier(canId, extended ? 8 : 3);
}

function sessionShortLabel(sessionId: number): string {
  if (sessionId === 0x01) return 'Default (0x01)';
  if (sessionId === 0x02) return 'Programming (0x02)';
  if (sessionId === 0x03) return 'Extended (0x03)';
  return `0x${sessionId.toString(16).toUpperCase().padStart(2, '0')}`;
}

function toHexByte(val: number): string {
  return val.toString(16).toUpperCase().padStart(2, '0');
}

export function formatCommControlModeLabel(
  controlType: number,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (controlType === 0x00) return t('editor.testbench.ccCtrl00');
  if (controlType === 0x01) return t('editor.testbench.ccCtrl01');
  if (controlType === 0x02) return t('editor.testbench.ccCtrl02');
  if (controlType === 0x03) return t('editor.testbench.ccCtrl03');
  return `0x${toHexByte(controlType)}`;
}

export function formatCommControlModeShort(controlType: number): string {
  if (controlType === 0x00) return '0x00 EnableRxAndTx';
  if (controlType === 0x01) return '0x01 EnableRxAndDisableTx';
  if (controlType === 0x02) return '0x02 DisableRxAndEnableTx';
  if (controlType === 0x03) return '0x03 DisableRxAndTx';
  return `0x${toHexByte(controlType)}`;
}

export function formatCommControlTypeLabel(
  commType: number,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (commType === 0x01) return t('editor.testbench.ccType01');
  if (commType === 0x02) return t('editor.testbench.ccType02');
  if (commType === 0x03) return t('editor.testbench.ccType03');
  return `0x${toHexByte(commType)}`;
}

export function formatCommControlTypeShort(commType: number): string {
  if (commType === 0x01) return 'Normal (0x01)';
  if (commType === 0x02) return 'NM (0x02)';
  if (commType === 0x03) return 'Normal+NM (0x03)';
  return `0x${toHexByte(commType)}`;
}

export function formatCommControlSubnetLabel(
  subnet: number,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (subnet === 0x00) return t('editor.testbench.ccSubnetAll');
  if (subnet === 0x0f) return t('editor.testbench.ccSubnetReceiving');
  return t('editor.testbench.ccSubnetSpecific', {
    hex: `0x${toHexByte(subnet)}`,
    num: subnet,
  });
}

export function formatCommControlSubnetShort(subnet: number): string {
  if (subnet === 0x00) return 'All (0x00)';
  if (subnet === 0x0f) return 'Receiving (0x0F)';
  return `Subnet #${subnet} (0x${toHexByte(subnet)})`;
}

export function formatEcuResetName(resetType: number, configuredName?: string | null): string {
  if (configuredName) return configuredName;
  if (resetType === 0x01) return 'HardReset';
  if (resetType === 0x02) return 'KeyOffOnReset';
  if (resetType === 0x03) return 'SoftReset';
  if (resetType === 0x04) return 'EnableRapidPowerShutDown';
  if (resetType === 0x05) return 'DisableRapidPowerShutDown';
  return `Reset_0x${toHexByte(resetType)}`;
}

export function formatPowerDownTimeLabel(
  powerDownTime: number,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (powerDownTime === 0xff) return t('editor.testbench.udsPowerDownTimeNa');
  return t('editor.testbench.udsPowerDownTime', {
    sec: powerDownTime,
    hex: `0x${toHexByte(powerDownTime)}`,
  });
}

function normalizeDidHex(raw: string): string {
  const trimmed = raw.trim();
  const hexPart = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{1,4}$/.test(hexPart)) return trimmed.toUpperCase();
  return `0x${hexPart.toUpperCase().padStart(4, '0')}`;
}

function parseDidHexNumeric(raw: string): number | null {
  const trimmed = raw.trim();
  const hexPart = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{1,4}$/.test(hexPart)) return null;
  return Number.parseInt(hexPart, 16);
}

function isSingleDidReadExchange(item: UdsResponseView, didNum: number): boolean {
  return parseSingleDidReadRequest(item.requestHex) === didNum;
}

function isPositiveSingleDidReadResponse(item: UdsResponseView, didNum: number): boolean {
  return (
    isSingleDidReadExchange(item, didNum) &&
    item.status === 'positive' &&
    item.responseSid === 0x62 &&
    item.did === didNum &&
    item.didDataHex != null
  );
}

type ConsoleDidEntry = TestbenchDid & { pendingRebuild?: boolean };

function formatDidOptionLabel(did: ConsoleDidEntry): string {
  const lenPart = did.byteLength != null ? `${did.byteLength} B` : '? B';
  const accessPart = did.builtIn
    ? 'Built-in RO'
    : did.writable
      ? `R/W${did.writeSecurityLevels.length ? ` (Ext + L${did.writeSecurityLevels.join('/L')})` : ' (Ext)'}`
      : 'RO (22)';
  return `${did.hex} · ${did.name} · ${lenPart} · ${accessPart}`;
}

export function TestbenchUdsConsole({
  diag,
  snapshot,
  udsHistory,
  historicalUdsHistory = [],
  buildGeneration = 0,
  buildVersion = null,
  selectedDidTarget = null,
  onSelectDid,
  canInteract,
  interactDisabledReason,
  activeTab,
  onTabChange,
  onSendUds,
  onStepMs,
}: {
  diag: TestbenchDiagnosticInfo | null;
  snapshot: TestbenchSessionSnapshot | null;
  udsHistory: UdsResponseView[];
  historicalUdsHistory?: TestbenchHistoricalUdsEntry[];
  buildGeneration?: number;
  buildVersion?: string | null;
  selectedDidTarget?: TestbenchDidTargetContext | null;
  onSelectDid?: (next: TestbenchDidTargetContext) => void;
  canInteract: boolean;
  interactDisabledReason?: string;
  activeTab: UdsConsoleTab;
  onTabChange: (tab: UdsConsoleTab) => void;
  onSendUds: (hex: string, label?: string) => void;
  onStepMs: (ms: number) => void;
}) {
  const { t, language } = useLocale();
  const effectiveInteractDisabledReason = canInteract
    ? undefined
    : (interactDisabledReason ?? t('editor.testbench.didReadDisabledNotRunning'));
  const [sprmib, setSprmib] = useState(false);
  const [selectedSecLevel, setSelectedSecLevel] = useState<string>('');
  const [keyHexInput, setKeyHexInput] = useState<string>('');
  const [lastSentKeyHex, setLastSentKeyHex] = useState<string>('');
  const [seedCopied, setSeedCopied] = useState(false);

  const [selectedCcMode, setSelectedCcMode] = useState<string>('');
  const [selectedCcType, setSelectedCcType] = useState<string>('');
  const [selectedCcSubnet, setSelectedCcSubnet] = useState<string>('');
  const [selectedResetType, setSelectedResetType] = useState<string>('');

  const [selectedDidHex, setSelectedDidHex] = useState<string>(() =>
    selectedDidTarget?.didHex ? normalizeDidHex(selectedDidTarget.didHex) : '',
  );
  const [appliedDidTarget, setAppliedDidTarget] = useState<TestbenchDidTargetContext | null>(
    selectedDidTarget,
  );
  const [didWriteHex, setDidWriteHex] = useState<string>('');

  if (selectedDidTarget !== appliedDidTarget) {
    setAppliedDidTarget(selectedDidTarget);
    if (selectedDidTarget?.didHex) {
      const normalized = normalizeDidHex(selectedDidTarget.didHex);
      if (normalized !== selectedDidHex) {
        setSelectedDidHex(normalized);
        setDidWriteHex('');
      }
    }
  }

  const [selectedRoutineHex, setSelectedRoutineHex] = useState<string>('');
  const [routineSubFn, setRoutineSubFn] = useState<'01' | '02' | '03'>('01');
  const [routineOptionHex, setRoutineOptionHex] = useState<string>('');

  const [dtcSubFn, setDtcSubFn] = useState<'02' | '01' | '04'>('02');
  const [dtcMaskHex, setDtcMaskHex] = useState<string>('FF');
  const [dtcGroupHex, setDtcGroupHex] = useState<string>('FF FF FF');
  const [selectedSnapshotDtc, setSelectedSnapshotDtc] = useState<string>('');
  const [selectedSnapshotRecord, setSelectedSnapshotRecord] = useState<string>('');

  const [rawUdsText, setRawUdsText] = useState<string>('');
  const [recentRawUds, setRecentRawUds] = useState<string[]>([]);

  const bufferBytes = diag?.bufferBytes ?? 64;
  const activeSession = snapshot?.activeSession ?? 0x01;
  const activeSecurityLevel = snapshot?.activeSecurityLevel ?? 0;
  const securityAttemptCount = snapshot?.securityAttemptCount ?? 0;
  const securityDelayRemainingMs = snapshot?.securityDelayRemainingMs ?? 0;
  const dtcSettingEnabled = snapshot?.dtcSettingEnabled ?? true;

  // Derived active selections
  const securityLevels = useMemo(() => diag?.securityLevels ?? [], [diag]);
  const activeSec = useMemo(() => {
    if (!securityLevels.length) return null;
    return (
      securityLevels.find((lvl) => String(lvl.level) === selectedSecLevel) ?? securityLevels[0]!
    );
  }, [securityLevels, selectedSecLevel]);

  const rawDids = useMemo(() => diag?.dids ?? [], [diag]);
  const dids = useMemo<ConsoleDidEntry[]>(() => {
    const base: ConsoleDidEntry[] = rawDids.map((item) => {
      if (
        selectedDidTarget &&
        (normalizeDidHex(item.hex) === normalizeDidHex(selectedDidTarget.didHex) ||
          (selectedDidTarget.didNumeric != null && item.did === selectedDidTarget.didNumeric)) &&
        item.byteLength == null &&
        selectedDidTarget.expectedByteLength != null
      ) {
        return { ...item, byteLength: selectedDidTarget.expectedByteLength };
      }
      return item;
    });
    if (selectedDidTarget?.didHex) {
      const targetNorm = normalizeDidHex(selectedDidTarget.didHex);
      const targetNum = selectedDidTarget.didNumeric ?? parseDidHexNumeric(targetNorm);
      const exists = base.some(
        (d) => normalizeDidHex(d.hex) === targetNorm || (targetNum != null && d.did === targetNum),
      );
      if (!exists && targetNum != null) {
        return [
          {
            did: targetNum,
            hex: targetNorm,
            name: selectedDidTarget.didName || `DID_${targetNorm.slice(2)}`,
            builtIn: false,
            readable: true,
            writable: false,
            byteLength: selectedDidTarget.expectedByteLength ?? null,
            sessions: [0x01, 0x03],
            writeSessions: [],
            writeSecurityLevels: [],
            nvmBacked: false,
            pendingRebuild: true,
          },
          ...base,
        ];
      }
    }
    return base;
  }, [rawDids, selectedDidTarget]);
  const activeDid = useMemo<ConsoleDidEntry | null>(() => {
    if (!dids.length) return null;
    if (selectedDidHex) {
      const norm = normalizeDidHex(selectedDidHex);
      const match = dids.find((d) => normalizeDidHex(d.hex) === norm);
      if (match) return match;
    }
    if (selectedDidTarget?.didHex) {
      const targetNorm = normalizeDidHex(selectedDidTarget.didHex);
      const targetNum = selectedDidTarget.didNumeric ?? parseDidHexNumeric(targetNorm);
      const match = dids.find(
        (d) => normalizeDidHex(d.hex) === targetNorm || (targetNum != null && d.did === targetNum),
      );
      if (match) return match;
    }
    return dids[0]!;
  }, [dids, selectedDidHex, selectedDidTarget]);

  const routines = useMemo(() => diag?.routines ?? [], [diag]);
  const activeRoutine = useMemo(() => {
    if (!routines.length) return null;
    return routines.find((r) => r.hex === selectedRoutineHex) ?? routines[0]!;
  }, [routines, selectedRoutineHex]);

  // 0x28 CommunicationControl derived configuration & selections
  const commControl = diag?.communicationControl ?? null;
  const commControlEnabled = Boolean(
    commControl?.enabled &&
    commControl.controlTypes.length > 0 &&
    commControl.communicationTypes.length > 0 &&
    commControl.subnets.length > 0,
  );
  const activeCcMode = useMemo(() => {
    const modes = commControl?.controlTypes ?? [];
    if (!modes.length) return null;
    const picked = modes.find((m) => String(m) === selectedCcMode);
    if (picked != null) return picked;
    return modes.includes(0x03) ? 0x03 : modes[0]!;
  }, [commControl, selectedCcMode]);
  const activeCcType = useMemo(() => {
    const types = commControl?.communicationTypes ?? [];
    if (!types.length) return null;
    const picked = types.find((ty) => String(ty) === selectedCcType);
    if (picked != null) return picked;
    return types.includes(0x03) ? 0x03 : types[0]!;
  }, [commControl, selectedCcType]);
  const activeCcSubnet = useMemo(() => {
    const subnets = commControl?.subnets ?? [];
    if (!subnets.length) return null;
    const picked = subnets.find((s) => String(s) === selectedCcSubnet);
    if (picked != null) return picked;
    return subnets.includes(0x00) ? 0x00 : subnets[0]!;
  }, [commControl, selectedCcSubnet]);

  const commControlReqHex = useMemo(() => {
    if (
      !commControlEnabled ||
      activeCcMode == null ||
      activeCcType == null ||
      activeCcSubnet == null
    ) {
      return null;
    }
    const sub = sprmib ? activeCcMode | 0x80 : activeCcMode;
    const commByte = ((activeCcSubnet & 0x0f) << 4) | (activeCcType & 0x0f);
    return `28 ${toHexByte(sub)} ${toHexByte(commByte)}`;
  }, [commControlEnabled, activeCcMode, activeCcType, activeCcSubnet, sprmib]);

  const ccPrecondUnmet = useMemo(() => {
    if (!commControlEnabled || !commControl || activeCcMode == null) return false;
    const svcSesUnmet =
      commControl.sessions.length > 0 && !commControl.sessions.includes(activeSession);
    const svcSecUnmet =
      commControl.securityLevels.length > 0 &&
      !commControl.securityLevels.includes(activeSecurityLevel);
    const subRule = commControl.subfunctionAccess.find((a) => a.subfunction === activeCcMode);
    const subSesUnmet = Boolean(
      subRule && subRule.sessions.length > 0 && !subRule.sessions.includes(activeSession),
    );
    const subSecUnmet = Boolean(
      subRule &&
      subRule.securityLevels.length > 0 &&
      !subRule.securityLevels.includes(activeSecurityLevel),
    );
    return svcSesUnmet || svcSecUnmet || subSesUnmet || subSecUnmet;
  }, [commControlEnabled, commControl, activeCcMode, activeSession, activeSecurityLevel]);

  const latestCommControlResult = useMemo(() => {
    return udsHistory.find((item) => item.serviceId === 0x28) ?? null;
  }, [udsHistory]);

  // 0x11 ECUReset & 0x10 02 ProgrammingSession derived configuration & selections
  const ecuReset = diag?.ecuReset ?? null;
  const ecuResetEnabled = Boolean(ecuReset?.enabled && ecuReset.resetTypes.length > 0);
  const activeResetCfg = useMemo(() => {
    const types = ecuReset?.resetTypes ?? [];
    if (!types.length) return null;
    return types.find((r) => String(r.resetType) === selectedResetType) ?? types[0]!;
  }, [ecuReset, selectedResetType]);
  const ecuResetReqHex = useMemo(() => {
    if (!ecuResetEnabled || !activeResetCfg) return null;
    const sub = sprmib ? activeResetCfg.resetType | 0x80 : activeResetCfg.resetType;
    return `11 ${toHexByte(sub)}`;
  }, [ecuResetEnabled, activeResetCfg, sprmib]);

  const programmingSession = diag?.programmingSession ?? null;
  const programmingEnabled = Boolean(programmingSession?.enabled);
  const progReqHex = sprmib ? '10 82' : '10 02';

  const bootResetPrecondUnmet = useMemo(() => {
    const resetUnmet = Boolean(
      ecuResetEnabled &&
      ecuReset &&
      activeResetCfg &&
      ((ecuReset.sessions.length > 0 && !ecuReset.sessions.includes(activeSession)) ||
        (ecuReset.securityLevels.length > 0 &&
          !ecuReset.securityLevels.includes(activeSecurityLevel)) ||
        (activeResetCfg.sessions.length > 0 && !activeResetCfg.sessions.includes(activeSession)) ||
        (activeResetCfg.securityLevels.length > 0 &&
          !activeResetCfg.securityLevels.includes(activeSecurityLevel))),
    );
    const progUnmet = Boolean(
      programmingEnabled &&
      programmingSession &&
      ((programmingSession.sessions.length > 0 &&
        !programmingSession.sessions.includes(activeSession)) ||
        (programmingSession.securityLevels.length > 0 &&
          !programmingSession.securityLevels.includes(activeSecurityLevel))),
    );
    return resetUnmet || progUnmet;
  }, [
    ecuResetEnabled,
    ecuReset,
    activeResetCfg,
    programmingEnabled,
    programmingSession,
    activeSession,
    activeSecurityLevel,
  ]);

  const latestBootOrResetResult = useMemo(() => {
    return (
      udsHistory.find((item) => {
        if (item.serviceId === 0x11) return true;
        if (item.serviceId === 0x10) {
          if (item.sessionId === 0x02 || item.bootloaderHandoffReady) return true;
          const req = parseHexPayload(item.requestHex);
          return req.ok && req.bytes.length >= 2 && (req.bytes[1]! & 0x7f) === 0x02;
        }
        return false;
      }) ?? null
    );
  }, [udsHistory]);

  // Per-level security state (avoid bleeding L1 attempts/cooldown/seed into L2)
  const activeSecState = useMemo(() => {
    if (!activeSec) return null;
    return snapshot?.securityLevelStates?.find((item) => item.level === activeSec.level) ?? null;
  }, [snapshot, activeSec]);
  const levelAttemptCount = activeSecState
    ? activeSecState.failedAttempts
    : securityLevels.length <= 1
      ? securityAttemptCount
      : 0;
  const levelCooldownMs = activeSecState
    ? activeSecState.cooldownRemainingMs
    : securityLevels.length <= 1
      ? securityDelayRemainingMs
      : 0;

  // Latest Seed / Read DID / Routine Status from UDS history (boot- & level-scoped)
  const latestSeedHex = useMemo(() => {
    if (!activeSec) return null;
    if (activeSecState?.latestSeedHex) return activeSecState.latestSeedHex;
    const fromHistory = udsHistory.find(
      (item) =>
        item.status === 'positive' &&
        item.responseSid === 0x67 &&
        item.securitySeedHex != null &&
        (item.securitySeedLevel === activeSec.level ||
          (item.securitySeedLevel == null && securityLevels.length <= 1)),
    );
    return fromHistory?.securitySeedHex ?? null;
  }, [activeSec, activeSecState, udsHistory, securityLevels.length]);
  const seedIsAllZero = isAllZeroHex(latestSeedHex);

  // Match the newest result for the exact 3-byte single-DID request (`22 XX YY`) across live
  // turns first (then archived turns) BEFORE checking status, so an NRC or failure clears stale
  // positive readouts instead of hiding behind an earlier 0x62 response.
  const latestDidExchange = useMemo(() => {
    if (!activeDid) return null;
    return udsHistory.find((item) => isSingleDidReadExchange(item, activeDid.did)) ?? null;
  }, [udsHistory, activeDid]);
  const latestHistoricalDidExchange = useMemo(() => {
    if (!activeDid || latestDidExchange) return null;
    return (
      historicalUdsHistory.find((entry) =>
        isSingleDidReadExchange(entry.response, activeDid.did),
      ) ?? null
    );
  }, [historicalUdsHistory, activeDid, latestDidExchange]);
  const displayedDidRead = latestDidExchange
    ? {
        response: latestDidExchange,
        historical: false as const,
        buildGeneration,
        expectedBytes: activeDid?.byteLength ?? null,
      }
    : latestHistoricalDidExchange
      ? {
          response: latestHistoricalDidExchange.response,
          historical: true as const,
          buildGeneration: latestHistoricalDidExchange.buildGeneration,
          expectedBytes: latestHistoricalDidExchange.expectedBytes ?? null,
        }
      : null;

  // Keep a separate positive-response-only lookup strictly for write-value autofill.
  const latestPositiveLiveDidRead = useMemo(() => {
    if (!activeDid) return null;
    return udsHistory.find((item) => isPositiveSingleDidReadResponse(item, activeDid.did)) ?? null;
  }, [udsHistory, activeDid]);
  const canFillLastDidRead = useMemo(() => {
    if (!latestPositiveLiveDidRead?.didDataHex || activeDid?.byteLength == null) return false;
    const parsed = parseHexPayload(latestPositiveLiveDidRead.didDataHex);
    return parsed.ok && parsed.bytes.length === activeDid.byteLength;
  }, [latestPositiveLiveDidRead, activeDid]);

  const latestRoutineResult = useMemo(() => {
    if (!activeRoutine) return null;
    return (
      udsHistory.find(
        (item) =>
          item.status === 'positive' &&
          item.responseSid === 0x71 &&
          item.routineIdHex === activeRoutine.hex,
      ) ?? null
    );
  }, [udsHistory, activeRoutine]);

  // 0x27 Key parsing
  const parsedKey = useMemo(() => parseHexPayload(keyHexInput), [keyHexInput]);
  const keyMaxPayload = Math.max(0, bufferBytes - 2);
  const canSendKey =
    canInteract &&
    Boolean(activeSec) &&
    parsedKey.ok &&
    parsedKey.bytes.length > 0 &&
    parsedKey.bytes.length <= keyMaxPayload;
  const sendKeyDisabledReason = !canInteract
    ? t('editor.testbench.secSendKeyDisabledNotRunning')
    : !activeSec
      ? t('editor.testbench.secNotConfigured')
      : !parsedKey.ok
        ? t('editor.testbench.secSendKeyDisabledInvalidHex')
        : parsedKey.bytes.length === 0
          ? t('editor.testbench.secSendKeyDisabledEmpty')
          : parsedKey.bytes.length > keyMaxPayload
            ? t('editor.testbench.secSendKeyDisabledTooLong', { max: keyMaxPayload })
            : undefined;

  // 0x2E Write DID parsing
  const parsedDidWrite = useMemo(() => parseHexPayload(didWriteHex), [didWriteHex]);
  const writeMaxBytes = Math.max(0, bufferBytes - 3);
  const didWriteExceedsBuffer = parsedDidWrite.ok && parsedDidWrite.bytes.length > writeMaxBytes;
  const didWriteLengthMismatch =
    parsedDidWrite.ok &&
    parsedDidWrite.bytes.length > 0 &&
    activeDid?.byteLength != null &&
    parsedDidWrite.bytes.length !== activeDid.byteLength;
  const canSendWriteDid =
    canInteract &&
    Boolean(activeDid?.writable) &&
    parsedDidWrite.ok &&
    parsedDidWrite.bytes.length > 0 &&
    !didWriteExceedsBuffer;

  const didWritePrecondUnmet = Boolean(
    activeDid?.writable &&
    ((activeDid.writeSessions.length > 0 && !activeDid.writeSessions.includes(activeSession)) ||
      (activeDid.writeSecurityLevels.length > 0 &&
        !activeDid.writeSecurityLevels.includes(activeSecurityLevel))),
  );

  // 0x31 Routine parsing (per-subfunction access & expected input length)
  const parsedRoutineOpt = useMemo(() => parseHexPayload(routineOptionHex), [routineOptionHex]);
  const routineMaxBytes = Math.max(0, bufferBytes - 4);
  const routineExceedsBuffer =
    parsedRoutineOpt.ok && parsedRoutineOpt.bytes.length > routineMaxBytes;
  const routineSubCode = Number.parseInt(routineSubFn, 16);
  const activeRoutineSubCfg = useMemo(() => {
    if (!activeRoutine) return null;
    return activeRoutine.subfunctions?.find((sf) => sf.subfunction === routineSubCode) ?? null;
  }, [activeRoutine, routineSubCode]);
  const routineExpectedInBytes = activeRoutineSubCfg?.inBytes ?? null;
  const routineLengthMismatch =
    parsedRoutineOpt.ok &&
    routineExpectedInBytes != null &&
    routineExpectedInBytes > 0 &&
    parsedRoutineOpt.bytes.length !== routineExpectedInBytes;
  const canSendRoutine =
    canInteract && Boolean(activeRoutine) && parsedRoutineOpt.ok && !routineExceedsBuffer;
  const routineEffectiveSessions = activeRoutineSubCfg
    ? activeRoutineSubCfg.sessions
    : (activeRoutine?.sessions ?? []);
  const routineEffectiveSecurity = activeRoutineSubCfg
    ? activeRoutineSubCfg.securityLevels
    : (activeRoutine?.securityLevels ?? []);
  const routinePrecondUnmet = Boolean(
    activeRoutine &&
    ((routineEffectiveSessions.length > 0 && !routineEffectiveSessions.includes(activeSession)) ||
      (routineEffectiveSecurity.length > 0 &&
        !routineEffectiveSecurity.includes(activeSecurityLevel))),
  );

  // 0x19 / 0x14 parsing
  const parsedMask = useMemo(() => parseHexPayload(dtcMaskHex), [dtcMaskHex]);
  const maskByteHex =
    parsedMask.ok && parsedMask.bytes.length === 1
      ? parsedMask.bytes[0]!.toString(16).toUpperCase().padStart(2, '0')
      : null;
  const parsedGroup = useMemo(() => parseHexPayload(dtcGroupHex), [dtcGroupHex]);
  const groupHexNormalized =
    parsedGroup.ok && parsedGroup.bytes.length === 3 ? parsedGroup.hex : null;

  const supportedServices = diag?.supportedServices ?? [];
  const readDtcSupported = supportedServices.includes(0x19);
  const clearDtcSupported = supportedServices.includes(0x14);
  const snapshotSupported = readDtcSupported && Boolean(diag?.dem?.snapshotSupported);
  const configuredDtcEvents = useMemo(
    () => (diag?.dem?.events ?? []).filter((ev) => ev.dtc > 0),
    [diag],
  );
  const activeSnapshotEvent = useMemo(() => {
    if (!configuredDtcEvents.length) return null;
    if (selectedSnapshotDtc) {
      const explicit = configuredDtcEvents.find((ev) => ev.dtcHex === selectedSnapshotDtc);
      if (explicit) return explicit;
    }
    return (
      configuredDtcEvents.find((ev) => (ev.freezeFrameRecords?.length ?? 0) > 0) ??
      configuredDtcEvents[0]!
    );
  }, [configuredDtcEvents, selectedSnapshotDtc]);

  const snapshotRecordOptions = useMemo(() => {
    const records = activeSnapshotEvent?.freezeFrameRecords ?? [];
    const items = records.map((rec) => {
      const hex = `0x${rec.toString(16).toUpperCase().padStart(2, '0')}`;
      return {
        value: String(rec),
        label: t('editor.testbench.dtcSnapshotRecordItem', { hex, num: rec }),
      };
    });
    items.push({
      value: 'FF',
      label: t('editor.testbench.dtcSnapshotRecordAll'),
    });
    return items;
  }, [activeSnapshotEvent, t]);

  const activeSnapshotRecordValue = useMemo(() => {
    if (selectedSnapshotRecord === 'FF') return 'FF';
    const records = activeSnapshotEvent?.freezeFrameRecords ?? [];
    if (selectedSnapshotRecord && records.includes(Number(selectedSnapshotRecord))) {
      return selectedSnapshotRecord;
    }
    return records.length > 0 ? String(records[0]!) : 'FF';
  }, [activeSnapshotEvent, selectedSnapshotRecord]);

  const activeSnapshotRecordNum =
    activeSnapshotRecordValue === 'FF' ? 0xff : Number(activeSnapshotRecordValue);
  const snapshotRequestHex = activeSnapshotEvent
    ? buildUds1904RequestHex(activeSnapshotEvent.dtc, activeSnapshotRecordNum)
    : null;
  const canSendSnapshot =
    canInteract &&
    readDtcSupported &&
    snapshotSupported &&
    Boolean(activeSnapshotEvent) &&
    Boolean(snapshotRequestHex);
  const canSendReadDtc = canInteract && readDtcSupported && Boolean(maskByteHex);
  const canSendClearDtc = canInteract && clearDtcSupported && Boolean(groupHexNormalized);
  const readDtcDisabledReason = canSendReadDtc
    ? undefined
    : !canInteract
      ? effectiveInteractDisabledReason
      : !readDtcSupported
        ? t('editor.testbench.dtcReadServiceDisabledReason')
        : t('editor.testbench.dtcMaskInvalidReason');
  const snapshotReadDisabledReason = canSendSnapshot
    ? undefined
    : !canInteract
      ? effectiveInteractDisabledReason
      : !readDtcSupported
        ? t('editor.testbench.dtcReadServiceDisabledReason')
        : !snapshotSupported
          ? t('editor.testbench.dtcSnapshotDisabledHint')
          : t('editor.testbench.dtcSnapshotNoConfiguredDtc');
  const clearDtcDisabledReason = canSendClearDtc
    ? undefined
    : !canInteract
      ? effectiveInteractDisabledReason
      : !clearDtcSupported
        ? t('editor.testbench.dtcClearServiceDisabledReason')
        : t('editor.testbench.dtcGroupInvalidReason');

  // Raw UDS parsing
  const parsedRawUds = useMemo(() => parseHexPayload(rawUdsText), [rawUdsText]);
  const rawUdsExceedsBuffer = parsedRawUds.ok && parsedRawUds.bytes.length > bufferBytes;
  const canSendRawUds =
    canInteract && parsedRawUds.ok && parsedRawUds.bytes.length > 0 && !rawUdsExceedsBuffer;

  const sendSessionCmd = (sid: string, baseSub: number, label: string) => {
    const sub = sprmib ? baseSub | 0x80 : baseSub;
    const subHex = sub.toString(16).toUpperCase().padStart(2, '0');
    onSendUds(`${sid} ${subHex}`, label);
  };

  const handleCopySeed = () => {
    if (!latestSeedHex) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(latestSeedHex).catch(() => {});
    }
    setSeedCopied(true);
    window.setTimeout(() => setSeedCopied(false), 1500);
  };

  const handleSendRawUds = () => {
    if (!canSendRawUds || !parsedRawUds.ok) return;
    const normalized = parsedRawUds.hex;
    setRecentRawUds((prev) =>
      [normalized, ...prev.filter((item) => item !== normalized)].slice(0, 6),
    );
    onSendUds(normalized, 'Custom UDS');
  };

  const secStateSummary =
    activeSecurityLevel > 0
      ? t('editor.testbench.statusSecUnlocked', { level: activeSecurityLevel })
      : t('editor.testbench.statusSecLocked');

  return (
    <Section className="tb-pane" aria-label={t('editor.testbench.udsPaneTitle')}>
      <div className="tb-pane-head">
        <span className="tb-pane-title">{t('editor.testbench.udsPaneTitle')}</span>
        {diag ? (
          <span className="tb-pane-meta mono">
            {diag.channelName} · {formatCanIdLabel(diag.requestCanId, diag.requestExtended)} →{' '}
            {formatCanIdLabel(diag.responseCanId, diag.responseExtended)} · {bufferBytes} B
          </span>
        ) : null}
      </div>

      <div className="tb-pane-body">
        {diag ? (
          <>
            {/* 5-Tab UDS Console Segmented Switcher */}
            <div className="tb-uds-tab-row">
              <div
                className="seg-group"
                role="tablist"
                aria-label={t('editor.testbench.udsPaneTitle')}
              >
                {(
                  [
                    ['session', t('editor.testbench.udsTabSession')],
                    ['did', t('editor.testbench.udsTabDid')],
                    ['routine', t('editor.testbench.udsTabRoutine')],
                    ['dtc', t('editor.testbench.udsTabDtc')],
                    ['raw', t('editor.testbench.udsTabRaw')],
                  ] as const
                ).map(([key, label]) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    key={key}
                    role="tab"
                    aria-selected={activeTab === key}
                    className={`seg-btn${activeTab === key ? ' active' : ''}`}
                    data-testid={`tb-uds-tab-${key}`}
                    onClick={() => onTabChange(key)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            {/* TAB 1: Session (0x10/0x3E), CommunicationControl (0x28), ECUReset/Boot (0x11/0x10 02) & Security (0x27) */}
            {activeTab === 'session' ? (
              <div className="tb-col" data-testid="tb-uds-panel-session">
                <div className="tb-uds-grid">
                  <Button
                    className={`tb-uds-btn${activeSession === 0x01 ? ' is-active' : ''}`}
                    disabled={!canInteract}
                    disabledReason={effectiveInteractDisabledReason}
                    onClick={() => sendSessionCmd('10', 0x01, 'Default Session')}
                    data-testid="tb-uds-10-01"
                  >
                    <span className="tb-uds-btn-hex mono">{sprmib ? '10 81' : '10 01'}</span>
                    <span className="tb-uds-btn-desc">
                      {t('editor.testbench.udsDefaultSession')}
                    </span>
                  </Button>
                  <Button
                    className={`tb-uds-btn${activeSession === 0x03 ? ' is-active' : ''}`}
                    disabled={!canInteract}
                    disabledReason={effectiveInteractDisabledReason}
                    onClick={() => sendSessionCmd('10', 0x03, 'Extended Session')}
                    data-testid="tb-uds-10-03"
                  >
                    <span className="tb-uds-btn-hex mono">{sprmib ? '10 83' : '10 03'}</span>
                    <span className="tb-uds-btn-desc">
                      {t('editor.testbench.udsExtendedSession')}
                    </span>
                  </Button>
                  <Button
                    className={`tb-uds-btn${activeSession === 0x02 ? ' is-active' : ''}`}
                    disabled={!canInteract || !programmingEnabled}
                    disabledReason={
                      !programmingEnabled
                        ? t('editor.testbench.progNotConfigured')
                        : effectiveInteractDisabledReason
                    }
                    onClick={() => sendSessionCmd('10', 0x02, 'Programming Session')}
                    data-testid="tb-uds-10-02"
                  >
                    <span className="tb-uds-btn-hex mono">{progReqHex}</span>
                    <span className="tb-uds-btn-desc">
                      {programmingEnabled
                        ? t('editor.testbench.udsProgrammingSession')
                        : t('editor.testbench.udsProgrammingSessionDisabled')}
                    </span>
                  </Button>
                  <Button
                    className="tb-uds-btn"
                    disabled={!canInteract}
                    disabledReason={effectiveInteractDisabledReason}
                    onClick={() => sendSessionCmd('3E', 0x00, 'TesterPresent')}
                    data-testid="tb-uds-3e-00"
                  >
                    <span className="tb-uds-btn-hex mono">{sprmib ? '3E 80' : '3E 00'}</span>
                    <span className="tb-uds-btn-desc">
                      {t('editor.testbench.udsTesterPresent')}
                    </span>
                  </Button>
                </div>

                <div className="tb-uds-row-between">
                  <label className="tb-check-inline">
                    <input
                      type="checkbox"
                      checked={sprmib}
                      onChange={(e) => setSprmib(e.target.checked)}
                      data-testid="tb-uds-sprmib"
                    />
                    <span>{t('editor.testbench.udsSprmib')}</span>
                  </label>
                  <div className="tb-uds-inline">
                    <Button
                      icon={<StepForward size={iconSize.inline} aria-hidden="true" />}
                      className="mono"
                      disabled={!canInteract}
                      disabledReason={effectiveInteractDisabledReason}
                      onClick={() => onStepMs(10)}
                    >
                      +10 ms
                    </Button>
                    <Button
                      className="mono"
                      disabled={!canInteract}
                      disabledReason={effectiveInteractDisabledReason}
                      onClick={() => onStepMs(1000)}
                    >
                      +1000 ms
                    </Button>
                    <Button
                      className="mono"
                      disabled={!canInteract}
                      disabledReason={effectiveInteractDisabledReason}
                      onClick={() => onStepMs(5000)}
                      data-testid="tb-uds-step-5000"
                    >
                      +5000 ms
                    </Button>
                  </div>
                </div>

                {/* UDS 0x28 CommunicationControl Card */}
                <div className="tb-uds-subbox" data-testid="tb-uds-comm-control-card">
                  <div className="tb-uds-row-between">
                    <span className="tb-pane-title">{t('editor.testbench.ccTitle')}</span>
                    <span
                      className={`tb-uds-ctrl-badge mono${
                        !commControlEnabled
                          ? ''
                          : latestCommControlResult?.status === 'positive' ||
                              latestCommControlResult?.status === 'suppressed'
                            ? ' is-ok'
                            : latestCommControlResult?.status === 'negative'
                              ? ' is-err'
                              : ''
                      }`}
                      data-testid="tb-cc-status-text"
                    >
                      {!commControlEnabled
                        ? t('editor.testbench.ccDisabledBadge')
                        : latestCommControlResult?.status === 'positive' &&
                            latestCommControlResult.commControlType != null
                          ? `0x68 · ${formatCommControlModeShort(latestCommControlResult.commControlType)}`
                          : latestCommControlResult?.status === 'suppressed' &&
                              latestCommControlResult.commControlType != null
                            ? `SPRMIB · ${formatCommControlModeShort(latestCommControlResult.commControlType)}`
                            : latestCommControlResult?.status === 'negative' &&
                                latestCommControlResult.nrcCode != null
                              ? `NRC 0x${toHexByte(latestCommControlResult.nrcCode)}`
                              : t('editor.testbench.ccIdleBadge')}
                    </span>
                  </div>

                  {commControlEnabled &&
                  commControl &&
                  activeCcMode != null &&
                  activeCcType != null &&
                  activeCcSubnet != null ? (
                    <>
                      <div className="tb-uds-ctrl-grid">
                        <span className="tb-field-label">{t('editor.testbench.ccModeLabel')}</span>
                        <SelectField
                          className="tb-uds-select-flex"
                          ariaLabel={t('editor.testbench.ccModeLabel')}
                          value={String(activeCcMode)}
                          onValueChange={setSelectedCcMode}
                          options={commControl.controlTypes.map((code) => ({
                            value: String(code),
                            label: formatCommControlModeLabel(code, t),
                          }))}
                        />

                        <span className="tb-field-label">
                          {t('editor.testbench.ccCommTypeLabel')}
                        </span>
                        <SelectField
                          className="tb-uds-select-flex"
                          ariaLabel={t('editor.testbench.ccCommTypeLabel')}
                          value={String(activeCcType)}
                          onValueChange={setSelectedCcType}
                          options={commControl.communicationTypes.map((code) => ({
                            value: String(code),
                            label: formatCommControlTypeLabel(code, t),
                          }))}
                        />

                        <span className="tb-field-label">
                          {t('editor.testbench.ccSubnetLabel')}
                        </span>
                        <SelectField
                          className="tb-uds-select-flex"
                          ariaLabel={t('editor.testbench.ccSubnetLabel')}
                          value={String(activeCcSubnet)}
                          onValueChange={setSelectedCcSubnet}
                          options={commControl.subnets.map((subnet) => ({
                            value: String(subnet),
                            label: formatCommControlSubnetLabel(subnet, t),
                          }))}
                        />
                      </div>

                      <div className="tb-uds-status-echo mono">
                        <span
                          className="tb-uds-status-echo-copy"
                          data-testid="tb-cc-last-result"
                          title={
                            latestCommControlResult?.responseHex ??
                            latestCommControlResult?.requestHex ??
                            undefined
                          }
                        >
                          {t('editor.testbench.ccLastLabel')}{' '}
                          <strong>
                            {latestCommControlResult
                              ? latestCommControlResult.status === 'negative' &&
                                latestCommControlResult.nrcCode != null
                                ? `NRC 0x${toHexByte(latestCommControlResult.nrcCode)} · ${latestCommControlResult.nrcName ?? ''}`
                                : latestCommControlResult.commControlType != null
                                  ? `${latestCommControlResult.status === 'suppressed' ? 'SPRMIB' : '0x68'} · ${formatCommControlModeShort(latestCommControlResult.commControlType)}${
                                      latestCommControlResult.commControlCommType != null
                                        ? ` · ${formatCommControlTypeShort(latestCommControlResult.commControlCommType)}`
                                        : ''
                                    }${
                                      latestCommControlResult.commControlSubnet != null
                                        ? ` · ${formatCommControlSubnetShort(latestCommControlResult.commControlSubnet)}`
                                        : ''
                                    }`
                                  : (latestCommControlResult.responseHex ?? '—')
                              : t('editor.testbench.ccNoResultYet')}
                          </strong>
                        </span>
                        <Button
                          icon={<Send size={iconSize.inline} aria-hidden="true" />}
                          disabled={!canInteract || !commControlReqHex}
                          disabledReason={
                            !canInteract
                              ? effectiveInteractDisabledReason
                              : !commControlReqHex
                                ? t('editor.testbench.ccNotConfigured')
                                : undefined
                          }
                          onClick={() => {
                            if (!commControlReqHex) return;
                            onSendUds(
                              commControlReqHex,
                              `CommunicationControl ${formatCommControlModeShort(activeCcMode)}`,
                            );
                          }}
                          data-testid="tb-uds-28-send"
                        >
                          {t('editor.testbench.ccSendBtn', { hex: commControlReqHex ?? '28 ??' })}
                        </Button>
                      </div>

                      {ccPrecondUnmet ? (
                        <p className="tb-precond-hint" data-testid="tb-cc-precond-hint">
                          {t('editor.testbench.ccPrecondHint', {
                            session: sessionShortLabel(activeSession),
                            security: secStateSummary,
                          })}
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <div className="tb-uds-row-between">
                      <p className="tb-uds-disabled-note" data-testid="tb-cc-not-configured">
                        {t('editor.testbench.ccNotConfigured')}
                      </p>
                      <Button
                        icon={<Send size={iconSize.inline} aria-hidden="true" />}
                        disabled
                        disabledReason={t('editor.testbench.ccNotConfigured')}
                        data-testid="tb-uds-28-send"
                      >
                        {t('editor.testbench.ccSendBtn', { hex: '28' })}
                      </Button>
                    </div>
                  )}
                </div>

                {/* UDS 0x11 ECUReset & 0x10 02 Bootloader Handoff Card */}
                <div className="tb-uds-subbox" data-testid="tb-uds-boot-reset-card">
                  <div className="tb-uds-row-between">
                    <span className="tb-pane-title">{t('editor.testbench.bootResetTitle')}</span>
                    <span
                      className={`tb-uds-ctrl-badge mono${
                        !programmingEnabled && !ecuResetEnabled
                          ? ''
                          : latestBootOrResetResult?.status === 'negative'
                            ? ' is-err'
                            : latestBootOrResetResult?.bootloaderHandoffReady ||
                                activeSession === 0x02 ||
                                latestBootOrResetResult?.status === 'positive'
                              ? ' is-ok'
                              : ''
                      }`}
                      data-testid="tb-boot-status-text"
                    >
                      {!programmingEnabled && !ecuResetEnabled
                        ? t('editor.testbench.bootDisabledBadge')
                        : latestBootOrResetResult?.status === 'negative' &&
                            latestBootOrResetResult.nrcCode != null
                          ? `NRC 0x${toHexByte(latestBootOrResetResult.nrcCode)}`
                          : latestBootOrResetResult?.bootloaderHandoffReady ||
                              activeSession === 0x02
                            ? t('editor.testbench.bootReadyBadge')
                            : latestBootOrResetResult?.ecuResetType != null
                              ? `0x51 · ${formatEcuResetName(latestBootOrResetResult.ecuResetType)}`
                              : programmingEnabled && programmingSession?.bootType
                                ? `${
                                    programmingSession.bootType === 'oem_boot'
                                      ? 'OEM Boot'
                                      : 'Sys Boot'
                                  }`
                                : t('editor.testbench.ccIdleBadge')}
                    </span>
                  </div>

                  {/* 0x10 02 Programming Session / Bootloader Handoff Strip */}
                  {programmingEnabled && programmingSession ? (
                    <div className="tb-uds-boot-row" data-testid="tb-prog-handoff-row">
                      <div className="tb-uds-boot-meta">
                        <span className="tb-field-label">
                          {t('editor.testbench.bootModeLabel')}
                        </span>
                        <span className="role-tag mono">
                          {programmingSession.bootType === 'sys_boot'
                            ? t('editor.testbench.bootTypeSys')
                            : t('editor.testbench.bootTypeOem')}
                        </span>
                        {programmingSession.responseTiming ? (
                          <span className="role-tag mono">
                            {programmingSession.responseTiming === 'after_reset'
                              ? t('editor.testbench.restartTimingAfter')
                              : t('editor.testbench.restartTimingBefore')}
                          </span>
                        ) : null}
                      </div>
                      <Button
                        disabled={!canInteract}
                        disabledReason={effectiveInteractDisabledReason}
                        onClick={() => sendSessionCmd('10', 0x02, 'Programming Session')}
                        data-testid="tb-uds-boot-10-02"
                      >
                        {t('editor.testbench.bootEnterProgBtn', { hex: progReqHex })}
                      </Button>
                    </div>
                  ) : (
                    <div className="tb-uds-row-between">
                      <p className="tb-uds-disabled-note" data-testid="tb-prog-not-configured">
                        {t('editor.testbench.progNotConfigured')}
                      </p>
                      <Button
                        disabled
                        disabledReason={t('editor.testbench.progNotConfigured')}
                        data-testid="tb-uds-boot-10-02"
                      >
                        {t('editor.testbench.bootEnterProgBtn', { hex: '10 02' })}
                      </Button>
                    </div>
                  )}

                  {/* 0x11 ECUReset Controls */}
                  {ecuResetEnabled && ecuReset && activeResetCfg ? (
                    <div className="tb-uds-ctrl-grid">
                      <span className="tb-field-label">{t('editor.testbench.resetTypeLabel')}</span>
                      <div className="tb-uds-inline">
                        <SelectField
                          className="tb-uds-select-flex"
                          ariaLabel={t('editor.testbench.resetTypeLabel')}
                          value={String(activeResetCfg.resetType)}
                          onValueChange={setSelectedResetType}
                          options={ecuReset.resetTypes.map((rst) => {
                            const timingShort =
                              rst.responseTiming === 'after_reset' ? 'AFTER_RESET' : 'BEFORE_RESET';
                            return {
                              value: String(rst.resetType),
                              label: `0x${toHexByte(rst.resetType)} · ${rst.name} (${timingShort})`,
                            };
                          })}
                        />
                        <Button
                          icon={<Send size={iconSize.inline} aria-hidden="true" />}
                          disabled={!canInteract || !ecuResetReqHex}
                          disabledReason={
                            !canInteract
                              ? effectiveInteractDisabledReason
                              : !ecuResetReqHex
                                ? t('editor.testbench.resetNotConfigured')
                                : undefined
                          }
                          onClick={() => {
                            if (!ecuResetReqHex) return;
                            onSendUds(ecuResetReqHex, `ECUReset ${activeResetCfg.name}`);
                          }}
                          data-testid="tb-uds-11-send"
                        >
                          {t('editor.testbench.resetSendBtn', { hex: ecuResetReqHex ?? '11 ??' })}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="tb-uds-row-between">
                      <p className="tb-uds-disabled-note" data-testid="tb-reset-not-configured">
                        {t('editor.testbench.resetNotConfigured')}
                      </p>
                      <Button
                        icon={<Send size={iconSize.inline} aria-hidden="true" />}
                        disabled
                        disabledReason={t('editor.testbench.resetNotConfigured')}
                        data-testid="tb-uds-11-send"
                      >
                        {t('editor.testbench.resetSendBtn', { hex: '11' })}
                      </Button>
                    </div>
                  )}

                  {programmingEnabled || ecuResetEnabled ? (
                    <div className="tb-uds-status-echo mono">
                      <span
                        className="tb-uds-status-echo-copy"
                        data-testid="tb-boot-last-result"
                        title={
                          latestBootOrResetResult?.responseHex ??
                          latestBootOrResetResult?.requestHex ??
                          undefined
                        }
                      >
                        {t('editor.testbench.bootLastLabel')}{' '}
                        <strong>
                          {latestBootOrResetResult
                            ? latestBootOrResetResult.status === 'negative' &&
                              latestBootOrResetResult.nrcCode != null
                              ? `NRC 0x${toHexByte(latestBootOrResetResult.nrcCode)} · ${latestBootOrResetResult.nrcName ?? ''}`
                              : latestBootOrResetResult.serviceId === 0x10 &&
                                  (latestBootOrResetResult.sessionId === 0x02 ||
                                    latestBootOrResetResult.bootloaderHandoffReady)
                                ? `${latestBootOrResetResult.status === 'suppressed' ? 'SPRMIB' : '0x50 02'} · Programming${
                                    latestBootOrResetResult.p2Ms != null
                                      ? ` (P2=${latestBootOrResetResult.p2Ms} ms / P2*=${latestBootOrResetResult.p2StarMs ?? 0} ms)`
                                      : ''
                                  } · ${t('editor.testbench.bootReadyBadge')}`
                                : latestBootOrResetResult.ecuResetType != null
                                  ? `${latestBootOrResetResult.status === 'suppressed' ? 'SPRMIB' : '0x51'} · 0x${toHexByte(latestBootOrResetResult.ecuResetType)} ${formatEcuResetName(latestBootOrResetResult.ecuResetType)}${
                                      latestBootOrResetResult.powerDownTime != null
                                        ? ` · ${formatPowerDownTimeLabel(latestBootOrResetResult.powerDownTime, t)}`
                                        : ''
                                    }`
                                  : (latestBootOrResetResult.responseHex ??
                                    t('editor.testbench.udsStatusNoResponse'))
                            : t('editor.testbench.bootNoResultYet')}
                        </strong>
                      </span>
                    </div>
                  ) : null}

                  {(activeResetCfg?.responseTiming === 'after_reset' ||
                    programmingSession?.responseTiming === 'after_reset') &&
                  (programmingEnabled || ecuResetEnabled) ? (
                    <p className="tb-precond-hint" data-testid="tb-boot-after-reset-hint">
                      {t('editor.testbench.resetAfterHint')}
                    </p>
                  ) : null}

                  {bootResetPrecondUnmet ? (
                    <p className="tb-precond-hint" data-testid="tb-boot-precond-hint">
                      {t('editor.testbench.bootPrecondHint', {
                        session: sessionShortLabel(activeSession),
                        security: secStateSummary,
                      })}
                    </p>
                  ) : null}
                </div>

                <div className="tb-uds-subbox" data-testid="tb-uds-security-card">
                  <div className="tb-uds-row-between">
                    <span className="tb-pane-title">{t('editor.testbench.secTitle')}</span>
                    {activeSec ? (
                      <span
                        className={`mono ${
                          activeSecurityLevel === activeSec.level
                            ? 'tb-meta-ok'
                            : levelCooldownMs > 0
                              ? 'tb-meta-err'
                              : 'secondary'
                        }`}
                        data-testid="tb-sec-status-text"
                      >
                        {activeSecurityLevel === activeSec.level
                          ? t('editor.testbench.statusSecUnlocked', { level: activeSec.level })
                          : levelCooldownMs > 0
                            ? t('editor.testbench.statusSecCooldown', {
                                ms: levelCooldownMs,
                                attempts: levelAttemptCount,
                                max: activeSec.maxAttempts ?? 3,
                              })
                            : `${t('editor.testbench.statusSecLocked')} · ${levelAttemptCount} / ${activeSec.maxAttempts ?? 3}`}
                      </span>
                    ) : null}
                  </div>

                  {activeSec ? (
                    <>
                      <div className="tb-field-row">
                        <span className="tb-field-label">
                          {t('editor.testbench.secLevelLabel')}
                        </span>
                        <SelectField
                          className="tb-uds-select-flex"
                          ariaLabel={t('editor.testbench.secLevelLabel')}
                          value={String(activeSec.level)}
                          onValueChange={setSelectedSecLevel}
                          options={securityLevels.map((lvl) => {
                            const odd = (lvl.level * 2 - 1)
                              .toString(16)
                              .toUpperCase()
                              .padStart(2, '0');
                            const even = (lvl.level * 2)
                              .toString(16)
                              .toUpperCase()
                              .padStart(2, '0');
                            return {
                              value: String(lvl.level),
                              label: `L${lvl.level} · ${lvl.name} (0x${odd}/0x${even} · ${lvl.seedSize}B/${lvl.keySize}B · ${lvl.maxAttempts ?? '—'}×/${Math.round(lvl.delayMs / 1000)}s)`,
                            };
                          })}
                        />
                      </div>

                      {(() => {
                        const seedSub = (activeSec.level * 2 - 1)
                          .toString(16)
                          .toUpperCase()
                          .padStart(2, '0');
                        const keySub = (activeSec.level * 2)
                          .toString(16)
                          .toUpperCase()
                          .padStart(2, '0');
                        const seedReq = `27 ${seedSub}`;
                        const keyByteCount = parsedKey.ok ? parsedKey.bytes.length : null;
                        const keyLenBad =
                          !parsedKey.ok ||
                          (keyByteCount !== null &&
                            keyByteCount > 0 &&
                            keyByteCount !== activeSec.keySize);
                        return (
                          <>
                            <div className="tb-seed-strip mono">
                              <span className="tb-seed-text" title={latestSeedHex ?? undefined}>
                                {t('editor.testbench.secLatestSeed')}{' '}
                                <strong data-testid="tb-sec-seed-value">
                                  {latestSeedHex ?? t('editor.testbench.secNoSeedYet')}
                                </strong>
                              </span>
                              <div className="tb-uds-inline">
                                {latestSeedHex ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    icon={
                                      seedCopied ? (
                                        <Check size={iconSize.inline} aria-hidden="true" />
                                      ) : (
                                        <Copy size={iconSize.inline} aria-hidden="true" />
                                      )
                                    }
                                    className="tb-jump-btn"
                                    aria-label={t('editor.testbench.copySeedAria')}
                                    title={t('editor.testbench.copySeedAria')}
                                    onClick={handleCopySeed}
                                    data-testid="tb-sec-copy-seed"
                                  />
                                ) : null}
                                <Button
                                  disabled={!canInteract}
                                  disabledReason={effectiveInteractDisabledReason}
                                  onClick={() =>
                                    onSendUds(seedReq, `Request Seed L${activeSec.level}`)
                                  }
                                  data-testid="tb-uds-27-seed"
                                >
                                  {t('editor.testbench.secRequestSeed', { hex: seedReq })}
                                </Button>
                              </div>
                            </div>
                            {seedIsAllZero ? (
                              <p className="tb-precond-hint">
                                {t('editor.testbench.secAllZeroSeedHint')}
                              </p>
                            ) : null}

                            <div className="tb-uds-inline">
                              <input
                                type="text"
                                className={`tb-uds-flex-input mono${!parsedKey.ok ? ' is-invalid' : ''}`}
                                aria-label={t('editor.testbench.secSendKey', {
                                  hex: `27 ${keySub}`,
                                })}
                                placeholder={t('editor.testbench.secKeyPlaceholder', {
                                  bytes: activeSec.keySize,
                                })}
                                value={keyHexInput}
                                onChange={(e) => setKeyHexInput(e.target.value)}
                                data-testid="tb-uds-27-key-input"
                              />
                              <span
                                className={`tb-byte-badge mono${!parsedKey.ok ? ' is-error' : keyLenBad ? ' is-warn' : ''}`}
                              >
                                {keyByteCount !== null ? `${keyByteCount}` : '—'} /{' '}
                                {activeSec.keySize} B
                              </span>
                              {lastSentKeyHex ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon={<RotateCcw size={iconSize.inline} aria-hidden="true" />}
                                  className="tb-jump-btn"
                                  aria-label={t('editor.testbench.secRecallKey')}
                                  title={t('editor.testbench.secRecallKey')}
                                  onClick={() => setKeyHexInput(lastSentKeyHex)}
                                />
                              ) : null}
                              <Button
                                disabled={!canSendKey}
                                title={!canSendKey ? sendKeyDisabledReason : undefined}
                                onClick={() => {
                                  if (!parsedKey.ok) return;
                                  setLastSentKeyHex(parsedKey.hex);
                                  onSendUds(
                                    `27 ${keySub} ${parsedKey.hex}`,
                                    `Send Key L${activeSec.level}`,
                                  );
                                }}
                                data-testid="tb-uds-27-send-key"
                              >
                                {t('editor.testbench.secSendKey', { hex: `27 ${keySub}` })}
                              </Button>
                            </div>
                            <p className="tb-precond-hint">
                              {t('editor.testbench.secNoFakeKeygenHint')}
                            </p>
                          </>
                        );
                      })()}
                    </>
                  ) : (
                    <p
                      className="field-help"
                      data-testid="tb-sec-not-configured"
                      data-copy-role="standing"
                      data-copy-key="editor.testbench.secNotConfigured"
                    >
                      {t('editor.testbench.secNotConfigured')}
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            {/* TAB 2: DID Read (0x22) / Write (0x2E) */}
            {activeTab === 'did' ? (
              <div className="tb-col" data-testid="tb-uds-panel-did">
                {activeDid ? (
                  <>
                    <div className="tb-field-row">
                      <span className="tb-field-label">{t('editor.testbench.didSelectLabel')}</span>
                      <SelectField
                        className="tb-uds-select-flex"
                        ariaLabel={t('editor.testbench.didSelectLabel')}
                        value={activeDid.hex}
                        onValueChange={(nextHex) => {
                          setSelectedDidHex(nextHex);
                          setDidWriteHex('');
                          const chosen = dids.find(
                            (item) => normalizeDidHex(item.hex) === normalizeDidHex(nextHex),
                          );
                          if (chosen && onSelectDid) {
                            onSelectDid({
                              didHex: chosen.hex,
                              didNumeric: chosen.did,
                              didName: chosen.name,
                              expectedByteLength: chosen.byteLength,
                              buildVersion,
                            });
                          }
                        }}
                        options={dids.map((d) => ({
                          value: d.hex,
                          label: formatDidOptionLabel(d),
                        }))}
                      />
                    </div>

                    {(() => {
                      const hi = ((activeDid.did >> 8) & 0xff)
                        .toString(16)
                        .toUpperCase()
                        .padStart(2, '0');
                      const lo = (activeDid.did & 0xff).toString(16).toUpperCase().padStart(2, '0');
                      const readReq = `22 ${hi} ${lo}`;
                      const writePrefix = `2E ${hi} ${lo}`;
                      const activeRead = displayedDidRead?.response ?? null;
                      const isHistoricalRead = Boolean(displayedDidRead?.historical);
                      const isPositiveRead = Boolean(
                        activeRead &&
                        activeRead.status === 'positive' &&
                        activeRead.responseSid === 0x62 &&
                        activeRead.didDataHex != null,
                      );
                      const isNegativeRead = Boolean(
                        activeRead && activeRead.status === 'negative',
                      );
                      const sourceBuildGen = displayedDidRead?.buildGeneration ?? 0;
                      const historicalBadgeLabel =
                        sourceBuildGen > 0
                          ? t('editor.testbench.udsHistoricalBuildGenBadge', {
                              gen: sourceBuildGen,
                            })
                          : t('editor.testbench.udsHistoricalBuildBadge');
                      const asciiRead = isPositiveRead
                        ? decodePrintableAsciiFromHex(activeRead?.didDataHex)
                        : null;
                      const parsedReadPayload =
                        isPositiveRead && activeRead?.didDataHex
                          ? parseHexPayload(activeRead.didDataHex)
                          : null;
                      const actualBytes = parsedReadPayload?.ok
                        ? parsedReadPayload.bytes.length
                        : null;
                      const expectedBytes = activeDid.byteLength;
                      const readExpectedBytes = displayedDidRead
                        ? displayedDidRead.expectedBytes
                        : null;
                      const lengthSummary = !activeRead
                        ? t('editor.testbench.didNotReadYet')
                        : isNegativeRead
                          ? t('editor.testbench.didPayloadClearedOnNrc')
                          : !isPositiveRead
                            ? t('editor.testbench.didPayloadNoResponse')
                            : isHistoricalRead
                              ? actualBytes != null && readExpectedBytes != null
                                ? t('editor.testbench.didActualExpectedAtReadLength', {
                                    actual: actualBytes,
                                    expected: readExpectedBytes,
                                  })
                                : actualBytes != null
                                  ? t('editor.testbench.didActualLengthOnly', {
                                      actual: actualBytes,
                                    })
                                  : null
                              : actualBytes != null && expectedBytes != null
                                ? t('editor.testbench.didActualExpectedLength', {
                                    actual: actualBytes,
                                    expected: expectedBytes,
                                  })
                                : actualBytes != null
                                  ? t('editor.testbench.didActualLengthOnly', {
                                      actual: actualBytes,
                                    })
                                  : null;
                      const responseDisplayText = !activeRead
                        ? '—'
                        : (activeRead.responseHex ??
                          (isNegativeRead && activeRead.nrcCode != null
                            ? `7F 22 ${toHexByte(activeRead.nrcCode)}`
                            : activeRead.status === 'no_response'
                              ? t('editor.testbench.udsStatusNoResponse')
                              : activeRead.status === 'suppressed'
                                ? t('editor.testbench.udsStatusSuppressed')
                                : '—'));
                      const nrcDescription =
                        isNegativeRead && activeRead
                          ? language === 'en'
                            ? activeRead.nrcDescriptionEn
                            : activeRead.nrcDescriptionZh
                          : null;
                      const canReadDid = canInteract && !activeDid.pendingRebuild;
                      const readDisabledTitle = activeDid.pendingRebuild
                        ? t('editor.testbench.didReadDisabledNotInBuild')
                        : !canInteract
                          ? t('editor.testbench.didReadDisabledNotRunning')
                          : undefined;
                      const buildTag =
                        buildGeneration > 0
                          ? t('editor.testbench.didBuildContext', { gen: buildGeneration })
                          : buildVersion;
                      return (
                        <>
                          <div
                            className={`tb-did-readout-box${
                              isHistoricalRead
                                ? ' is-historical'
                                : isNegativeRead
                                  ? ' is-negative'
                                  : ''
                            }`}
                            data-testid="tb-did-readout-box"
                            data-historical={isHistoricalRead ? 'true' : undefined}
                            data-negative={isNegativeRead ? 'true' : undefined}
                          >
                            <div className="tb-did-readout-head" data-testid="tb-did-target-meta">
                              <div className="tb-did-readout-badges mono">
                                <span className="tb-did-target-label">
                                  {t('editor.testbench.didCurrentTargetLabel')}
                                </span>
                                <span className="tb-byte-badge" data-testid="tb-did-expected-len">
                                  {expectedBytes != null
                                    ? t('editor.testbench.didExpectedLength', {
                                        bytes: expectedBytes,
                                      })
                                    : t('editor.testbench.didExpectedLengthUnknown')}
                                </span>
                                {buildTag ? (
                                  <span
                                    className="role-tag mono"
                                    data-testid="tb-did-build-context"
                                  >
                                    {buildTag}
                                  </span>
                                ) : null}
                              </div>
                              <Button
                                disabled={!canReadDid}
                                title={readDisabledTitle}
                                onClick={() => onSendUds(readReq, `Read ${activeDid.name}`)}
                                data-testid={`tb-uds-22-${hi}${lo}`}
                              >
                                {t('editor.testbench.didReadBtn', { hex: readReq })}
                              </Button>
                            </div>

                            <div
                              className={`tb-did-readback-panel${
                                isHistoricalRead
                                  ? ' is-historical'
                                  : isNegativeRead
                                    ? ' is-negative'
                                    : ''
                              }`}
                              data-testid="tb-did-readback-panel"
                            >
                              <div className="tb-did-readout-kv mono">
                                <span className="tb-uds-k">
                                  {t('editor.testbench.didRequestLabel')}
                                </span>
                                <span className="tb-uds-v" data-testid="tb-did-read-request">
                                  {activeRead?.requestHex ?? readReq}
                                </span>

                                <span className="tb-uds-k">
                                  {t('editor.testbench.didResponseLabel')}
                                </span>
                                <span
                                  className={`tb-uds-v tb-did-response-line${
                                    isNegativeRead ? ' tb-meta-err' : ''
                                  }`}
                                  data-testid="tb-did-read-response"
                                >
                                  <span>{responseDisplayText}</span>
                                  {isNegativeRead && activeRead?.nrcCode != null ? (
                                    <span className="tb-uds-nrc-pill" data-testid="tb-did-read-nrc">
                                      NRC 0x{toHexByte(activeRead.nrcCode)}
                                      {activeRead.nrcName ? ` · ${activeRead.nrcName}` : ''}
                                    </span>
                                  ) : null}
                                </span>

                                <span className="tb-uds-k">
                                  {t('editor.testbench.didPayloadLabel')}
                                </span>
                                <span className="tb-uds-v tb-did-payload-line">
                                  {isHistoricalRead ? (
                                    <span
                                      className="tb-uds-historical-badge"
                                      data-testid="tb-did-read-historical-badge"
                                    >
                                      {historicalBadgeLabel}
                                    </span>
                                  ) : null}
                                  <strong data-testid="tb-did-last-read">
                                    {isPositiveRead ? activeRead?.didDataHex : '—'}
                                  </strong>
                                  {isPositiveRead && activeRead?.didDecodedU32 != null
                                    ? ` (${activeRead.didDecodedU32})`
                                    : ''}
                                  {asciiRead ? ` "${asciiRead}"` : ''}
                                  {lengthSummary ? (
                                    <span
                                      className={`tb-did-length-inline${
                                        isNegativeRead ? ' tb-meta-err' : ' secondary'
                                      }`}
                                      data-testid="tb-did-payload-length"
                                    >
                                      {' · '}
                                      {lengthSummary}
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                              {nrcDescription ? (
                                <p className="tb-did-nrc-desc" data-testid="tb-did-read-nrc-desc">
                                  {nrcDescription}
                                </p>
                              ) : null}
                            </div>

                            {activeDid.pendingRebuild ? (
                              <p
                                className="tb-field-warn"
                                role="status"
                                data-testid="tb-did-pending-rebuild-hint"
                              >
                                {t('editor.testbench.didPendingRebuildHint', {
                                  did: activeDid.hex,
                                  len: expectedBytes != null ? `${expectedBytes} B` : '? B',
                                })}
                              </p>
                            ) : null}
                          </div>

                          {activeDid.writable ? (
                            <div className="tb-uds-subbox">
                              <div className="tb-uds-row-between">
                                <span className="tb-field-label">
                                  {t('editor.testbench.didWriteLabel')}
                                </span>
                                <div className="tb-uds-inline">
                                  {canFillLastDidRead && latestPositiveLiveDidRead?.didDataHex ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="tb-jump-btn"
                                      onClick={() =>
                                        setDidWriteHex(latestPositiveLiveDidRead.didDataHex ?? '')
                                      }
                                      data-testid="tb-did-fill-last-read"
                                    >
                                      {t('editor.testbench.didFillLastRead')}
                                    </Button>
                                  ) : null}
                                  <span
                                    className={`tb-byte-badge mono${
                                      !parsedDidWrite.ok || didWriteExceedsBuffer
                                        ? ' is-error'
                                        : didWriteLengthMismatch
                                          ? ' is-warn'
                                          : ''
                                    }`}
                                    data-testid="tb-did-write-budget"
                                  >
                                    {t('editor.testbench.didWriteBudget', {
                                      count: parsedDidWrite.ok ? parsedDidWrite.bytes.length : '—',
                                      expected: activeDid.byteLength ?? '?',
                                      max: writeMaxBytes,
                                    })}
                                  </span>
                                </div>
                              </div>

                              <div className="tb-uds-inline">
                                <input
                                  type="text"
                                  className={`tb-uds-flex-input mono${!parsedDidWrite.ok || didWriteExceedsBuffer ? ' is-invalid' : ''}`}
                                  aria-label={t('editor.testbench.didWriteLabel')}
                                  value={didWriteHex}
                                  placeholder="00 00 01 90"
                                  onChange={(e) => setDidWriteHex(e.target.value)}
                                  data-testid="tb-did-write-input"
                                />
                                <Button
                                  icon={<Send size={iconSize.inline} aria-hidden="true" />}
                                  disabled={!canSendWriteDid}
                                  onClick={() => {
                                    if (!parsedDidWrite.ok) return;
                                    onSendUds(
                                      `${writePrefix} ${parsedDidWrite.hex}`,
                                      `Write ${activeDid.name}`,
                                    );
                                  }}
                                  data-testid="tb-did-write-send"
                                >
                                  {t('editor.testbench.didWriteBtn', { hex: writePrefix })}
                                </Button>
                              </div>

                              {didWriteExceedsBuffer && parsedDidWrite.ok ? (
                                <p className="tb-field-error" role="alert">
                                  {t('editor.testbench.rawUdsExceedsBuffer', {
                                    count: parsedDidWrite.bytes.length + 3,
                                    max: bufferBytes,
                                  })}
                                </p>
                              ) : null}
                              {didWriteLengthMismatch &&
                              parsedDidWrite.ok &&
                              activeDid.byteLength != null ? (
                                <p className="tb-field-warn" role="status">
                                  {t('editor.testbench.didWriteLengthWarn', {
                                    count: parsedDidWrite.bytes.length,
                                    expected: activeDid.byteLength,
                                  })}
                                </p>
                              ) : null}
                              {didWritePrecondUnmet ? (
                                <p className="tb-precond-hint" data-testid="tb-did-precond-hint">
                                  {t('editor.testbench.precondHint', {
                                    session: sessionShortLabel(activeSession),
                                    security: secStateSummary,
                                  })}
                                </p>
                              ) : null}
                            </div>
                          ) : (
                            <p className="tb-precond-hint">
                              {t('editor.testbench.didReadOnlyHint')}
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </>
                ) : null}
              </div>
            ) : null}

            {/* TAB 3: Routine Control (0x31) */}
            {activeTab === 'routine' ? (
              <div className="tb-col" data-testid="tb-uds-panel-routine">
                {activeRoutine ? (
                  <>
                    <div className="tb-field-row">
                      <span className="tb-field-label">
                        {t('editor.testbench.routineSelectLabel')}
                      </span>
                      <SelectField
                        className="tb-uds-select-flex"
                        ariaLabel={t('editor.testbench.routineSelectLabel')}
                        value={activeRoutine.hex}
                        onValueChange={setSelectedRoutineHex}
                        options={routines.map((r) => ({
                          value: r.hex,
                          label: `${r.hex} · ${r.name}${r.securityLevels.length ? ` · L${r.securityLevels.join('/L')}` : ''}`,
                        }))}
                      />
                    </div>

                    <div className="tb-field-row">
                      <span className="tb-field-label">
                        {t('editor.testbench.routineSubfnLabel')}
                      </span>
                      <div className="seg-group">
                        {(
                          [
                            ['01', '01 Start', activeRoutine.supportsStart],
                            ['02', '02 Stop', activeRoutine.supportsStop],
                            ['03', '03 Result', activeRoutine.supportsResults],
                          ] as const
                        ).map(([code, lbl, configured]) => (
                          <Button
                            variant="ghost"
                            size="sm"
                            key={code}
                            className={`seg-btn mono${routineSubFn === code ? ' active' : ''}${configured ? '' : ' tb-subfn-unconfigured'}`}
                            title={
                              configured
                                ? undefined
                                : t('editor.testbench.routineUnconfiguredSubTip')
                            }
                            onClick={() => setRoutineSubFn(code)}
                            data-testid={`tb-routine-sub-${code}`}
                          >
                            {lbl}
                          </Button>
                        ))}
                      </div>
                    </div>

                    {(() => {
                      const hi = ((activeRoutine.routineId >> 8) & 0xff)
                        .toString(16)
                        .toUpperCase()
                        .padStart(2, '0');
                      const lo = (activeRoutine.routineId & 0xff)
                        .toString(16)
                        .toUpperCase()
                        .padStart(2, '0');
                      const prefix = `31 ${routineSubFn} ${hi} ${lo}`;
                      return (
                        <>
                          <div className="tb-uds-inline">
                            <input
                              type="text"
                              className={`tb-uds-flex-input mono${!parsedRoutineOpt.ok || routineExceedsBuffer ? ' is-invalid' : ''}`}
                              aria-label={t('editor.testbench.routineOptionPlaceholder', {
                                max: routineMaxBytes,
                              })}
                              placeholder={t('editor.testbench.routineOptionPlaceholder', {
                                max: routineMaxBytes,
                              })}
                              value={routineOptionHex}
                              onChange={(e) => setRoutineOptionHex(e.target.value)}
                              data-testid="tb-routine-opt-input"
                            />
                            <span
                              className={`tb-byte-badge mono${
                                !parsedRoutineOpt.ok || routineExceedsBuffer
                                  ? ' is-error'
                                  : routineLengthMismatch
                                    ? ' is-warn'
                                    : ''
                              }`}
                              data-testid="tb-routine-byte-badge"
                            >
                              {parsedRoutineOpt.ok ? parsedRoutineOpt.bytes.length : '—'} /{' '}
                              {routineExpectedInBytes != null && routineExpectedInBytes > 0
                                ? `${routineExpectedInBytes} B (≤ ${routineMaxBytes} B)`
                                : `${routineMaxBytes} B`}
                            </span>
                            <Button
                              disabled={!canSendRoutine}
                              onClick={() => {
                                if (!parsedRoutineOpt.ok) return;
                                const payload = parsedRoutineOpt.hex
                                  ? `${prefix} ${parsedRoutineOpt.hex}`
                                  : prefix;
                                onSendUds(payload, `Routine ${activeRoutine.name}`);
                              }}
                              data-testid="tb-routine-run-btn"
                            >
                              {t('editor.testbench.routineRunBtn', { hex: prefix })}
                            </Button>
                          </div>

                          {activeRoutineSubCfg ? (
                            <p className="tb-precond-hint" data-testid="tb-routine-in-hint">
                              {routineExpectedInBytes != null && routineExpectedInBytes > 0
                                ? t('editor.testbench.routineExpectedInBytes', {
                                    bytes: routineExpectedInBytes,
                                  })
                                : t('editor.testbench.routineOptionalInBytes')}
                            </p>
                          ) : null}
                          {routineExceedsBuffer && parsedRoutineOpt.ok ? (
                            <p className="tb-field-error" role="alert">
                              {t('editor.testbench.rawUdsExceedsBuffer', {
                                count: parsedRoutineOpt.bytes.length + 4,
                                max: bufferBytes,
                              })}
                            </p>
                          ) : null}
                          {!routineExceedsBuffer &&
                          routineLengthMismatch &&
                          parsedRoutineOpt.ok &&
                          routineExpectedInBytes != null ? (
                            <p
                              className="tb-field-warn"
                              role="status"
                              data-testid="tb-routine-len-warn"
                            >
                              {t('editor.testbench.routineInLengthWarn', {
                                count: parsedRoutineOpt.bytes.length,
                                expected: routineExpectedInBytes,
                              })}
                            </p>
                          ) : null}
                          {routinePrecondUnmet ? (
                            <p className="tb-precond-hint" data-testid="tb-routine-precond-hint">
                              {t('editor.testbench.precondHint', {
                                session: sessionShortLabel(activeSession),
                                security: secStateSummary,
                              })}
                            </p>
                          ) : null}
                          {latestRoutineResult?.routineStatusHex ? (
                            <div className="tb-seed-strip mono">
                              <span>
                                {t('editor.testbench.routineLastStatus')}{' '}
                                <strong>{latestRoutineResult.routineStatusHex}</strong>
                              </span>
                            </div>
                          ) : null}
                        </>
                      );
                    })()}
                  </>
                ) : (
                  <p
                    className="field-help"
                    data-testid="tb-routine-not-configured"
                    data-copy-role="detail"
                  >
                    {t('editor.testbench.routineNotConfigured')}
                  </p>
                )}
              </div>
            ) : null}

            {/* TAB 4: DTC (0x19 / 0x14 / 0x85) */}
            {activeTab === 'dtc' ? (
              <div className="tb-col" data-testid="tb-uds-panel-dtc">
                {!diag.dem ? (
                  <p className="tb-field-warn" role="status" data-testid="tb-dtc-dem-missing">
                    {t('editor.testbench.dtcDemMissingHint')}
                  </p>
                ) : null}

                <div className="tb-field-row">
                  <span className="tb-field-label">{t('editor.testbench.dtcSubfnLabel')}</span>
                  <SelectField
                    className="tb-uds-select-flex"
                    ariaLabel={t('editor.testbench.dtcSubfnLabel')}
                    value={dtcSubFn}
                    onValueChange={(next) => setDtcSubFn(next as '02' | '01' | '04')}
                    options={[
                      { value: '02', label: t('editor.testbench.dtcSub02') },
                      { value: '01', label: t('editor.testbench.dtcSub01') },
                      {
                        value: '04',
                        label: snapshotSupported
                          ? t('editor.testbench.dtcSub04')
                          : t('editor.testbench.dtcSub04Disabled'),
                      },
                    ]}
                  />
                </div>

                {dtcSubFn === '04' ? (
                  <div className="tb-col" data-testid="tb-dtc-snapshot-controls">
                    {!snapshotSupported ? (
                      <p
                        className="tb-field-warn"
                        role="status"
                        data-testid="tb-dtc-snapshot-disabled"
                      >
                        {t('editor.testbench.dtcSnapshotDisabledHint')}
                      </p>
                    ) : null}

                    {activeSnapshotEvent ? (
                      <>
                        <div className="tb-field-row">
                          <span className="tb-field-label">
                            {t('editor.testbench.dtcSnapshotDtcLabel')}
                          </span>
                          <SelectField
                            className="tb-uds-select-flex"
                            ariaLabel={t('editor.testbench.dtcSnapshotDtcLabel')}
                            value={activeSnapshotEvent.dtcHex}
                            onValueChange={(nextDtc) => {
                              setSelectedSnapshotDtc(nextDtc);
                              setSelectedSnapshotRecord('');
                            }}
                            options={configuredDtcEvents.map((ev) => {
                              const recs = ev.freezeFrameRecords ?? [];
                              const recSuffix = recs.length ? ` · Rec #${recs.join('/#')}` : '';
                              return {
                                value: ev.dtcHex,
                                label: `${ev.dtcHex} · ${ev.name}${recSuffix}`,
                              };
                            })}
                          />
                        </div>

                        <div className="tb-field-row">
                          <span className="tb-field-label">
                            {t('editor.testbench.dtcSnapshotRecordLabel')}
                          </span>
                          <SelectField
                            className="tb-uds-select-flex"
                            ariaLabel={t('editor.testbench.dtcSnapshotRecordLabel')}
                            value={activeSnapshotRecordValue}
                            onValueChange={setSelectedSnapshotRecord}
                            options={snapshotRecordOptions}
                          />
                        </div>

                        {(activeSnapshotEvent.freezeFrameDids?.length ?? 0) > 0 ||
                        activeSnapshotEvent.agingThreshold != null ? (
                          <div className="tb-ff-meta-strip" data-testid="tb-dtc-snapshot-meta">
                            <span className="tb-field-label">
                              {t('editor.testbench.dtcSnapshotBoundDidsLabel')}
                            </span>
                            <div className="tb-chip-row">
                              {(activeSnapshotEvent.freezeFrameDids ?? []).map((did) => (
                                <span
                                  key={did.did}
                                  className="svc-chip mono tb-ff-did-pill"
                                  title={`${did.hex} · ${did.name} (${did.byteLength} B)`}
                                >
                                  {did.hex} {did.name} · {did.byteLength}B
                                </span>
                              ))}
                              {activeSnapshotEvent.agingThreshold != null ? (
                                <span className="role-tag mono">
                                  {t('editor.testbench.dtcSnapshotAgingTag', {
                                    count: activeSnapshotEvent.agingThreshold,
                                  })}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : snapshotSupported ? (
                          <div
                            className="tb-precond-hint tb-snapshot-unconfigured"
                            data-testid="tb-dtc-snapshot-no-records-hint"
                          >
                            <span
                              data-copy-role="standing"
                              data-copy-key="editor.testbench.dtcSnapshotNoRecordsConfigured"
                            >
                              {t('editor.testbench.dtcSnapshotNoRecordsConfigured')}
                            </span>
                            <div className="tb-chip-row">
                              <span className="role-tag mono">
                                {t('editor.testbench.dtcSnapshotReadoutAll')}
                              </span>
                              <span className="role-tag mono">
                                {t('editor.testbench.dtcSnapshotReadoutSpecific')}
                              </span>
                            </div>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <p className="tb-precond-hint" data-testid="tb-dtc-snapshot-no-dtc">
                        {t('editor.testbench.dtcSnapshotNoConfiguredDtc')}
                      </p>
                    )}

                    <div className="tb-action-bar">
                      <Button
                        disabled={!canSendSnapshot}
                        disabledReason={snapshotReadDisabledReason}
                        onClick={() => {
                          if (!canSendSnapshot || !snapshotRequestHex || !activeSnapshotEvent)
                            return;
                          onSendUds(
                            snapshotRequestHex,
                            `Read Freeze-Frame ${activeSnapshotEvent.dtcHex}`,
                          );
                        }}
                        data-testid="tb-dtc-snapshot-read-btn"
                      >
                        {t('editor.testbench.dtcSnapshotReadBtn', {
                          hex: snapshotRequestHex ?? '19 04 ??',
                        })}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="tb-uds-inline">
                      <span className="tb-field-label">{t('editor.testbench.dtcMaskLabel')}</span>
                      <input
                        type="text"
                        className={`tb-uds-mask-input mono${!maskByteHex ? ' is-invalid' : ''}`}
                        aria-label={t('editor.testbench.dtcMaskLabel')}
                        value={dtcMaskHex}
                        onChange={(e) => setDtcMaskHex(e.target.value)}
                        data-testid="tb-dtc-mask-input"
                      />
                      <div className="tb-chip-row">
                        {(
                          [
                            ['FF', t('editor.testbench.dtcMaskAll')],
                            ['08', t('editor.testbench.dtcMaskConfirmed')],
                            ['09', t('editor.testbench.dtcMaskFailedConfirmed')],
                            ['04', t('editor.testbench.dtcMaskPending')],
                          ] as const
                        ).map(([code, lbl]) => (
                          <Button
                            size="sm"
                            key={code}
                            className={`tb-mini-chip mono${maskByteHex === code ? ' active' : ''}`}
                            onClick={() => setDtcMaskHex(code)}
                          >
                            {lbl}
                          </Button>
                        ))}
                      </div>
                    </div>

                    <div className="tb-action-bar">
                      <Button
                        disabled={!canSendReadDtc}
                        disabledReason={readDtcDisabledReason}
                        onClick={() => {
                          if (!canSendReadDtc || !maskByteHex) return;
                          onSendUds(`19 ${dtcSubFn} ${maskByteHex}`, `Read DTC 0x${dtcSubFn}`);
                        }}
                        data-testid="tb-dtc-read-btn"
                      >
                        {t('editor.testbench.dtcReadBtn', {
                          hex: `19 ${dtcSubFn} ${maskByteHex ?? '??'}`,
                        })}
                      </Button>
                    </div>
                  </>
                )}

                <div className="tb-uds-subbox">
                  <div className="tb-dtc-ctrl-row">
                    <span className="tb-field-label">{t('editor.testbench.dtcClearLabel')}</span>
                    <div className="tb-uds-inline">
                      <input
                        type="text"
                        className={`tb-uds-group-input mono${!groupHexNormalized ? ' is-invalid' : ''}`}
                        aria-label={t('editor.testbench.dtcClearLabel')}
                        value={dtcGroupHex}
                        onChange={(e) => setDtcGroupHex(e.target.value)}
                        data-testid="tb-dtc-group-input"
                      />
                      <Button
                        disabled={!canSendClearDtc}
                        disabledReason={clearDtcDisabledReason}
                        onClick={() => {
                          if (!canSendClearDtc || !groupHexNormalized) return;
                          onSendUds(`14 ${groupHexNormalized}`, 'Clear DTC');
                        }}
                        data-testid="tb-dtc-clear-btn"
                      >
                        {t('editor.testbench.dtcClearBtn', {
                          hex: `14 ${groupHexNormalized ?? '??'}`,
                        })}
                      </Button>
                    </div>
                  </div>

                  <div className="tb-dtc-ctrl-row">
                    <span className="tb-field-label">{t('editor.testbench.dtcSettingLabel')}</span>
                    <div className="tb-uds-inline">
                      <Button
                        className={`tb-dtc-toggle-btn${dtcSettingEnabled ? ' is-active' : ''}`}
                        disabled={!canInteract}
                        disabledReason={effectiveInteractDisabledReason}
                        onClick={() => onSendUds('85 01', 'ControlDTCSetting ON')}
                        data-testid="tb-dtc-85-01"
                      >
                        {t('editor.testbench.dtcSettingOnBtn')}
                      </Button>
                      <Button
                        className={`tb-dtc-toggle-btn${!dtcSettingEnabled ? ' is-active' : ''}`}
                        disabled={!canInteract}
                        disabledReason={effectiveInteractDisabledReason}
                        onClick={() => onSendUds('85 02', 'ControlDTCSetting OFF')}
                        data-testid="tb-dtc-85-02"
                      >
                        {t('editor.testbench.dtcSettingOffBtn')}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* TAB 5: Raw UDS */}
            {activeTab === 'raw' ? (
              <div className="tb-col" data-testid="tb-uds-panel-raw">
                <div className="tb-uds-row-between">
                  <span className="tb-field-label">{t('editor.testbench.rawUdsLabel')}</span>
                  <span
                    className={`tb-byte-badge mono${!parsedRawUds.ok || rawUdsExceedsBuffer ? ' is-error' : ''}`}
                    data-testid="tb-raw-uds-byte-badge"
                  >
                    {parsedRawUds.ok ? parsedRawUds.bytes.length : '—'} / {bufferBytes} B
                  </span>
                </div>

                <div className="tb-uds-custom">
                  <input
                    type="text"
                    className={`mono${!parsedRawUds.ok || rawUdsExceedsBuffer ? ' is-invalid' : ''}`}
                    aria-label={t('editor.testbench.sendUds')}
                    placeholder={t('editor.testbench.udsCustomPlaceholder')}
                    value={rawUdsText}
                    onChange={(e) => setRawUdsText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSendRawUds();
                    }}
                    data-testid="tb-custom-uds-input"
                  />
                  <Button
                    disabled={!canSendRawUds}
                    disabledReason={!canInteract ? effectiveInteractDisabledReason : undefined}
                    onClick={handleSendRawUds}
                    data-testid="tb-custom-uds-send"
                  >
                    {t('editor.testbench.sendUds')}
                  </Button>
                </div>

                {rawUdsExceedsBuffer && parsedRawUds.ok ? (
                  <p className="tb-field-error" role="alert" data-testid="tb-raw-uds-overflow-err">
                    {t('editor.testbench.rawUdsExceedsBuffer', {
                      count: parsedRawUds.bytes.length,
                      max: bufferBytes,
                    })}
                  </p>
                ) : null}

                <div className="tb-chip-row">
                  <span className="tb-field-label">{t('editor.testbench.rawUdsQuick')}</span>
                  {QUICK_RAW_PRESETS.map((preset) => (
                    <Button
                      size="sm"
                      key={preset}
                      className="tb-mini-chip mono"
                      onClick={() => setRawUdsText(preset)}
                    >
                      {preset}
                    </Button>
                  ))}
                </div>

                {recentRawUds.length > 0 ? (
                  <div className="tb-chip-row" data-testid="tb-raw-uds-recent">
                    <span className="tb-field-label">{t('editor.testbench.rawUdsRecent')}</span>
                    {recentRawUds.map((item) => (
                      <Button
                        size="sm"
                        key={item}
                        className="tb-mini-chip mono"
                        onClick={() => setRawUdsText(item)}
                      >
                        {item}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <p
            className="field-help"
            data-copy-role="standing"
            data-copy-key="editor.testbench.udsNotConfigured"
          >
            {t('editor.testbench.udsNotConfigured')}
          </p>
        )}
      </div>
    </Section>
  );
}
