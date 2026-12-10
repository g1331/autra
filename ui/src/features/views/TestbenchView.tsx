import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  StepForward,
  Trash2,
  XCircle,
} from 'lucide-react';
import { isMessage, message, useLocale } from '../../i18n';
import type { Text } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type {
  DecodedSignalValue,
  TestbenchChannelMode,
  TestbenchFrame,
  TestbenchSignal,
  TestbenchTraceEntry,
  UdsResponseView,
} from '../../ipc/types';
import { projectNeedsSave } from '../project/state';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { targetLabel } from '../../shared/ui/labels';
import { SelectField } from '../../shared/ui/SelectField';
import { Dialog, OwnedLog } from '../../shared/ui/Dialog';
import { CollapsiblePanel } from '../../shared/ui/Primitives';
import { iconSize } from '../../shared/ui/icons';
import { BatchBar } from '../editing/ObjectEditor';
import { buildCommunicationModel } from './model';
import { formatHexIdentifier } from './bitLayout';
import { TestbenchDoctorChip } from '../settings/ToolchainDoctorPanel';
import { TestbenchNmConsole } from './TestbenchNmConsole';
import { TestbenchUdsConsole, type UdsConsoleTab } from './TestbenchUdsConsole';
import { TestbenchUdsMonitor } from './TestbenchUdsMonitor';

type MonitorTab = 'traces' | 'signals' | 'uds' | 'logs';
type StimulusMode = 'configured' | 'raw';

const CHANNEL_MODE_OPTIONS: { value: TestbenchChannelMode; label: string }[] = [
  { value: 'STARTED', label: 'STARTED' },
  { value: 'STOPPED', label: 'STOPPED' },
  { value: 'OFFLINE', label: 'OFFLINE' },
  { value: 'BUS_OFF', label: 'BUS_OFF' },
];

const CAN_FD_WIRE_LENGTHS = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64]);

const RUNTIME_TESTBENCH_ERROR_KEYS = new Set([
  'backend.testbench.invalid_dlc',
  'backend.testbench.invalid_hex',
  'backend.testbench.invalid_can_id',
  'backend.testbench.signal_out_of_range',
  'backend.testbench.uds_empty',
  'backend.testbench.uds_too_long',
  'backend.testbench.graceful_shutdown_failed',
  'backend.testbench.diagnostic_unavailable',
  'backend.testbench.nm_unavailable',
  'backend.testbench.nm_channel_not_found',
  'backend.testbench.nm_passive_no_request',
  'backend.testbench.nm_no_dedicated_user',
  'backend.testbench.nm_rx_unavailable',
  'backend.testbench.nm_rmr_unsupported',
  'backend.testbench.nm_sustained_bus_off_unsupported',
  'backend.testbench.frame_not_found',
  'backend.testbench.process_exited',
  'backend.testbench.response_timeout',
]);

export type ParsedHexPayload =
  | { ok: true; bytes: number[]; hex: string }
  | { ok: false; kind: 'invalid_token' | 'odd_digits'; token: string };

/**
 * Canonical hexadecimal payload parser matching Rust `parse_hex_bytes` in
 * `core/src/integration/testbench.rs`. Drives live byte counts, validation,
 * preview, and frame dispatch from one shared implementation.
 */
export function parseHexPayload(input: string): ParsedHexPayload {
  const trimmed = input.trim();
  if (!trimmed || trimmed === '-') {
    return { ok: true, bytes: [], hex: '' };
  }
  const bytes: number[] = [];
  for (const token of trimmed.split(/[\s,\-:;]+/)) {
    if (!token) continue;
    const hexPart = token.startsWith('0x') || token.startsWith('0X') ? token.slice(2) : token;
    if (!hexPart || !/^[0-9a-fA-F]+$/.test(hexPart)) {
      return { ok: false, kind: 'invalid_token', token };
    }
    if (hexPart.length % 2 !== 0) {
      return { ok: false, kind: 'odd_digits', token };
    }
    for (let i = 0; i < hexPart.length; i += 2) {
      bytes.push(Number.parseInt(hexPart.slice(i, i + 2), 16));
    }
  }
  const hex = bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  return { ok: true, bytes, hex };
}

export function isValidWireLength(fd: boolean, length: number): boolean {
  if (length < 0) return false;
  return fd ? CAN_FD_WIRE_LENGTHS.has(length) : length <= 8;
}

export function parseCanIdHex(raw: string, extended: boolean): number | null {
  const trimmed = raw.trim();
  const hexPart = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!hexPart || !/^[0-9a-fA-F]+$/.test(hexPart)) return null;
  const parsed = Number.parseInt(hexPart, 16);
  const max = extended ? 0x1fffffff : 0x7ff;
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) return null;
  return parsed;
}

export function isRuntimeTestbenchError(err: Text | null, isRunning: boolean): boolean {
  if (!err) return false;
  if (isMessage(err) && RUNTIME_TESTBENCH_ERROR_KEYS.has(err.key)) return true;
  return isRunning;
}

function comBitPos(startBit: number, bigEndian: boolean, ordinal: number): number {
  return bigEndian ? ((startBit ^ 7) + ordinal) ^ 7 : startBit + ordinal;
}

function comBitShift(bitLength: number, bigEndian: boolean, ordinal: number): number {
  return bigEndian ? bitLength - 1 - ordinal : ordinal;
}

function roundUpWireLength(fd: boolean, length: number): number {
  if (!fd) return Math.min(8, Math.max(0, length));
  for (const valid of [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64]) {
    if (valid >= length) return valid;
  }
  return 64;
}

export function signalByteIndices(frame: TestbenchFrame, sig: TestbenchSignal): number[] {
  const wireLen = roundUpWireLength(
    frame.fd || frame.dlc > 8,
    Math.max(frame.dlc, frame.frameOffset + frame.pduLength),
  );
  const width = Math.max(1, Math.min(32, sig.bitLength));
  const indices = new Set<number>();
  for (let ordinal = 0; ordinal < width; ordinal++) {
    const pduBit = comBitPos(sig.startBit, sig.bigEndian, ordinal);
    const byteOffset = frame.frameOffset + Math.floor(pduBit / 8);
    if (byteOffset < wireLen) indices.add(byteOffset);
  }
  return Array.from(indices).sort((a, b) => a - b);
}

export function computeEncodedPayload(
  frame: TestbenchFrame,
  overrides: Record<string, number>,
): { bytes: number[]; hex: string } {
  const wireLen = roundUpWireLength(
    frame.fd || frame.dlc > 8,
    Math.max(frame.dlc, frame.frameOffset + frame.pduLength),
  );
  const bytes = new Uint8Array(wireLen);
  const pduEnd = Math.min(wireLen, frame.frameOffset + frame.pduLength);
  for (let i = frame.frameOffset; i < pduEnd; i++) {
    bytes[i] = frame.unusedByte & 0xff;
  }
  for (const sig of frame.signals) {
    const rawVal = overrides[sig.id] ?? sig.initialValue;
    const width = Math.max(1, Math.min(32, sig.bitLength));
    const mask = width === 32 ? 0xffffffffn : (1n << BigInt(width)) - 1n;
    const encoded = BigInt.asUintN(64, BigInt(Math.trunc(rawVal))) & mask;
    for (let ordinal = 0; ordinal < width; ordinal++) {
      const pduBit = comBitPos(sig.startBit, sig.bigEndian, ordinal);
      const byteOffset = frame.frameOffset + Math.floor(pduBit / 8);
      if (byteOffset >= wireLen) continue;
      const bitMask = 1 << (pduBit % 8);
      const shift = BigInt(comBitShift(width, sig.bigEndian, ordinal));
      if (((encoded >> shift) & 1n) !== 0n) {
        bytes[byteOffset] |= bitMask;
      } else {
        bytes[byteOffset] &= ~bitMask;
      }
    }
  }
  const list = Array.from(bytes);
  const hex = list.length
    ? list.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
    : '-';
  return { bytes: list, hex };
}

/** Client-side live preview matching `Com.c` and Rust `core::integration::testbench`. */
export function previewEncodedPayloadHex(
  frame: TestbenchFrame,
  overrides: Record<string, number>,
): string {
  return computeEncodedPayload(frame, overrides).hex;
}

function formatByteRange(indices: number[]): string {
  if (!indices.length) return '';
  const first = indices[0]!;
  const last = indices[indices.length - 1]!;
  return first === last ? `${first}` : `${first}–${last}`;
}

function formatCanIdLabel(canId: number, extended: boolean): string {
  return formatHexIdentifier(canId, extended ? 8 : 3);
}

function sessionLabel(
  sessionId: number,
  t: (key: string, params?: Record<string, unknown>) => string,
) {
  if (sessionId === 0x01) return t('editor.testbench.sessionDefault');
  if (sessionId === 0x03) return t('editor.testbench.sessionExtended');
  return t('editor.testbench.sessionOther', {
    code: `0x${sessionId.toString(16).toUpperCase().padStart(2, '0')}`,
  });
}

export function TestbenchView({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const canPanelId = useId();
  const [canCollapsed, setCanCollapsed] = useState<boolean>(false);
  const [stimulusMode, setStimulusMode] = useState<StimulusMode>('configured');
  const [selectedFrameId, setSelectedFrameId] = useState<string>('');
  const [signalDrafts, setSignalDrafts] = useState<Record<string, number>>({});
  const [activeSignalId, setActiveSignalId] = useState<string | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState<boolean>(false);
  const [previewCopied, setPreviewCopied] = useState<boolean>(false);
  const [rawChannelId, setRawChannelId] = useState<string>('0');
  const [rawFormat, setRawFormat] = useState<'standard' | 'extended'>('standard');
  const [rawFd, setRawFd] = useState<'classic' | 'fd'>('classic');
  const [rawCanIdText, setRawCanIdText] = useState<string>('0x320');
  const [rawPayloadText, setRawPayloadText] = useState<string>('78 56 34 12');
  const [udsConsoleTab, setUdsConsoleTab] = useState<UdsConsoleTab>('session');
  const [nvResetConfirmOpen, setNvResetConfirmOpen] = useState<boolean>(false);
  const [monitorTab, setMonitorTab] = useState<MonitorTab>('traces');
  const [traceFilter, setTraceFilter] = useState<string>('ALL');

  const { native, doctorReport, doctorChecking, runToolchainDoctor } = c;
  const autoCheckedRef = useRef(false);
  useEffect(() => {
    if (
      native &&
      !doctorReport &&
      !doctorChecking &&
      !autoCheckedRef.current &&
      typeof runToolchainDoctor === 'function'
    ) {
      autoCheckedRef.current = true;
      void runToolchainDoctor(null);
    }
  }, [native, doctorReport, doctorChecking, runToolchainDoctor]);

  const tree = useMemo(() => groupedObjectTree(c.projection?.objects ?? []), [c.projection]);
  const marks = useObjectMarks(c, tree);
  const comm = useMemo(
    () =>
      buildCommunicationModel(
        c.projection,
        c.integrationInspection,
        c.changes,
        marks,
        c.savedValues,
      ),
    [c.projection, c.integrationInspection, c.changes, marks, c.savedValues],
  );

  const snapshot = c.testbenchSnapshot;
  const catalog = snapshot?.catalog ?? null;
  const channels = useMemo(() => catalog?.channels ?? [], [catalog]);
  const rxFrames = useMemo(
    () => (catalog?.frames ?? []).filter((f) => f.direction === 'rx'),
    [catalog],
  );
  const activeFrame = useMemo(() => {
    if (!rxFrames.length) return null;
    return rxFrames.find((f) => f.id === selectedFrameId) ?? rxFrames[0]!;
  }, [rxFrames, selectedFrameId]);

  const effectiveUnsaved =
    c.unapplied || projectNeedsSave(c) || snapshot?.staleReason === 'unsaved_changes';
  const backendStale = snapshot?.freshness === 'stale';
  const isStale = effectiveUnsaved || backendStale;
  const isRunning = snapshot?.state === 'running';
  const isFresh = snapshot?.freshness === 'fresh' && !effectiveUnsaved;
  const canInteract = isRunning && isFresh && !c.busy;
  const nativeBlocked = Boolean(c.executionReason) || !c.capabilities?.nativeExecution;
  const appNotInitialized = Boolean(c.workspace && !c.workspace.applicationInitialized);
  // Configuration validation errors stay cleanly separated from transient build/tool failures
  // so a failed build never mislabels itself as a validation error or locks out retry.
  const configErrorCount = useMemo(() => {
    const diagErrors = (c.diagnostics ?? []).filter((issue) => issue.severity === 'error').length;
    const wsErrors = (c.issues ?? []).filter((issue) => issue.severity === 'error').length;
    const planErrors = (c.integrationIssues ?? []).filter(
      (issue) => issue.category !== 'tool',
    ).length;
    return diagErrors + wsErrors + planErrors;
  }, [c.diagnostics, c.issues, c.integrationIssues]);
  const canBuild =
    !c.busy &&
    !effectiveUnsaved &&
    !nativeBlocked &&
    !appNotInitialized &&
    configErrorCount === 0 &&
    Boolean(c.workspace?.integrationCandidate);
  const canStart = !c.busy && isFresh && !isRunning && !nativeBlocked;
  const runtimeErrorActive = isRuntimeTestbenchError(c.testbenchError, isRunning);

  const unfilteredTraces = useMemo(
    () => (snapshot?.traces ?? []).filter((tr) => tr.id > c.testbenchClearedBeforeId),
    [snapshot?.traces, c.testbenchClearedBeforeId],
  );

  const visibleTraces = useMemo(() => {
    const reversed = [...unfilteredTraces].reverse();
    return reversed.filter((tr) => {
      if (traceFilter === 'ALL') return true;
      if (traceFilter === 'UDS') {
        return (
          tr.kind === 'uds_request' || tr.kind === 'uds_positive' || tr.kind === 'uds_negative'
        );
      }
      if (traceFilter === 'NM') return Boolean(tr.isNm || tr.kind === 'nm');
      if (traceFilter === 'GW') return tr.kind === 'gateway';
      return tr.channelName === traceFilter;
    });
  }, [unfilteredTraces, traceFilter]);

  const signalRows: DecodedSignalValue[] = useMemo(() => snapshot?.signals ?? [], [snapshot]);

  const encodedPayload = useMemo(() => {
    if (!activeFrame) return { bytes: [] as number[], hex: '-' };
    return computeEncodedPayload(activeFrame, signalDrafts);
  }, [activeFrame, signalDrafts]);
  const encodedPreview = encodedPayload.hex;

  const activeSignal = useMemo(() => {
    if (!activeFrame || !activeFrame.signals.length) return null;
    if (activeSignalId) {
      const matched = activeFrame.signals.find((sig) => sig.id === activeSignalId);
      if (matched) return matched;
    }
    return activeFrame.signals.length === 1 ? activeFrame.signals[0]! : null;
  }, [activeFrame, activeSignalId]);

  const highlightedByteList = useMemo(() => {
    if (!activeFrame || !activeSignal) return [];
    return signalByteIndices(activeFrame, activeSignal);
  }, [activeFrame, activeSignal]);

  const highlightedByteSet = useMemo(() => new Set(highlightedByteList), [highlightedByteList]);

  const rawMaxBytes = rawFd === 'fd' ? 64 : 8;
  const parsedRawCanId = useMemo(
    () => parseCanIdHex(rawCanIdText, rawFormat === 'extended'),
    [rawCanIdText, rawFormat],
  );
  const parsedRawPayload = useMemo(() => parseHexPayload(rawPayloadText), [rawPayloadText]);
  const rawPayloadError = useMemo(() => {
    if (!parsedRawPayload.ok) {
      return parsedRawPayload.kind === 'odd_digits'
        ? t('editor.testbench.rawPayloadOddDigits', { token: parsedRawPayload.token })
        : t('editor.testbench.rawPayloadInvalidHex', { token: parsedRawPayload.token });
    }
    const len = parsedRawPayload.bytes.length;
    if (!isValidWireLength(rawFd === 'fd', len)) {
      if (rawFd !== 'fd') {
        return t('editor.testbench.rawPayloadTooLongClassic', { count: len });
      }
      if (len > 64) {
        return t('editor.testbench.rawPayloadTooLongFd', { count: len });
      }
      return t('editor.testbench.rawPayloadInvalidFdDlc', { count: len });
    }
    return null;
  }, [parsedRawPayload, rawFd, t]);

  const selectedRawChannel = useMemo(
    () => channels.find((ch) => String(ch.controllerId) === rawChannelId) ?? channels[0] ?? null,
    [channels, rawChannelId],
  );
  const rawChannelNoFdWarning = Boolean(
    rawFd === 'fd' && selectedRawChannel && !selectedRawChannel.fdEnabled,
  );
  const canSendRaw = canInteract && parsedRawCanId !== null && !rawPayloadError;

  const handleCopyEncodedPreview = () => {
    if (!encodedPayload.bytes.length) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(encodedPreview).catch(() => {});
    }
    setPreviewCopied(true);
    window.setTimeout(() => setPreviewCopied(false), 1500);
  };

  const resolveCommJump = (
    channelName: string,
    frameName?: string | null,
    canId?: number | null,
    signalName?: string | null,
  ) => {
    const matchedFrame = comm.frames.find((frame) => {
      if (frameName && frame.name === frameName) return true;
      if (canId != null) {
        const parsed = frame.canIdRaw.trim().toLowerCase().startsWith('0x')
          ? Number.parseInt(frame.canIdRaw, 16)
          : Number.parseInt(frame.canIdRaw, 10);
        if (parsed === canId) return true;
      }
      return false;
    });
    const matchedSignal =
      matchedFrame && signalName
        ? matchedFrame.signals.find((sig) => sig.name === signalName)
        : matchedFrame?.signals[0];
    const targetChannel = matchedFrame?.channelId ?? comm.channels[0]?.id ?? channelName;
    c.setCommFocus({
      channel: targetChannel,
      frameId: matchedFrame?.id,
      signalId: matchedSignal?.id,
    });
    c.openDocument({ kind: 'communication' });
  };

  const handleSendConfiguredFrame = () => {
    if (!activeFrame || !canInteract) return;
    const signalValues: Record<string, number> = {};
    for (const sig of activeFrame.signals) {
      signalValues[sig.id] = signalDrafts[sig.id] ?? sig.initialValue;
    }
    c.sendVirtualEcuCan({
      channelId: activeFrame.channelId,
      canId: activeFrame.canId,
      extended: activeFrame.extended,
      fd: activeFrame.fd,
      frameId: activeFrame.id,
      signalValues,
      rawPayloadHex: null,
      advanceMs: catalog?.defaultStepMs ?? 10,
    });
  };

  const handleSendRawFrame = () => {
    if (!canSendRaw || parsedRawCanId === null || !parsedRawPayload.ok) return;
    c.sendVirtualEcuCan({
      channelId: Number(rawChannelId) || 0,
      canId: parsedRawCanId,
      extended: rawFormat === 'extended',
      fd: rawFd === 'fd',
      frameId: null,
      signalValues: {},
      rawPayloadHex: parsedRawPayload.hex,
      advanceMs: catalog?.defaultStepMs ?? 10,
    });
  };

  const handleSendUds = (hex: string, label?: string) => {
    if (!canInteract || !hex.trim()) return;
    c.sendVirtualEcuUds({
      requestHex: hex.trim(),
      label: label ?? null,
    });
  };

  const bannerToneClass = isStale
    ? 'is-stale'
    : isRunning
      ? 'is-running'
      : c.testbenchError && !runtimeErrorActive
        ? 'is-error'
        : '';

  const bannerTitle = effectiveUnsaved
    ? t('editor.testbench.bannerUnsaved')
    : isRunning && isStale
      ? t('editor.testbench.bannerStaleRunning')
      : isStale
        ? t('editor.testbench.bannerStale')
        : isRunning
          ? t('editor.testbench.bannerRunning')
          : isFresh
            ? t('editor.testbench.bannerReady')
            : t('editor.testbench.bannerNotBuilt');

  const defaultStepMs = catalog?.defaultStepMs ?? 10;
  const protocolVersion = snapshot?.protocolVersion || catalog?.protocolVersion || 'HostBatchV2';
  const nmCatalog = catalog?.networkManagement ?? null;
  const hasNmConsole = Boolean(nmCatalog && nmCatalog.channels.length > 0);
  const nmChannelStates = useMemo(() => snapshot?.nmChannels ?? [], [snapshot?.nmChannels]);
  const nmBannerSummary = useMemo(() => {
    if (!hasNmConsole || !nmCatalog) return null;
    let hasBusOff = false;
    const parts = nmCatalog.channels.map((ch) => {
      const st = nmChannelStates.find((s) => s.commChannelId === ch.commChannelId);
      const nmLabel = st?.nmState ?? (ch.canNmEnabled ? 'BUS_SLEEP' : 'NONE');
      const cansm = st?.cansmState ?? 'NO_COM';
      const bor = st?.borCounter ?? 0;
      if (cansm === 'BUS_OFF') {
        hasBusOff = true;
        const lvl = bor >= Math.max(1, ch.borCounterL1ToL2) ? 'L2' : 'L1';
        return `${ch.channelName}: BUS-OFF ${lvl} (#${bor})`;
      }
      return `${ch.channelName}: ${nmLabel}`;
    });
    return { text: `NM ${parts.join(' · ')}`, hasBusOff };
  }, [hasNmConsole, nmCatalog, nmChannelStates]);
  const diag = catalog?.diagnostic ?? null;
  const persistenceEnabled = Boolean(catalog?.persistenceEnabled);
  const activeSession = snapshot?.activeSession ?? 0x01;
  const s3RemainingMs = snapshot?.s3RemainingMs ?? null;
  const activeSecurityLevel = snapshot?.activeSecurityLevel ?? 0;
  const securityDelayRemainingMs = snapshot?.securityDelayRemainingMs ?? 0;
  const securityAttemptCount = snapshot?.securityAttemptCount ?? 0;
  const activeCooldownLevel =
    snapshot?.securityLevelStates?.find((s) => s.cooldownRemainingMs > 0)?.level ??
    diag?.securityLevels[0]?.level ??
    null;
  const maxSecurityAttempts =
    diag?.securityLevels.find((l) => l.level === activeCooldownLevel)?.maxAttempts ??
    diag?.securityLevels[0]?.maxAttempts ??
    3;
  const dtcSettingEnabled = snapshot?.dtcSettingEnabled ?? true;
  const nvStoreActive = Boolean(snapshot?.nvStoreActive);
  const hasDem = Boolean(diag?.dem);
  const hasSecurity = Boolean(diag && diag.securityLevels.length > 0);
  const udsHistory: UdsResponseView[] = c.testbenchUdsHistory.length
    ? c.testbenchUdsHistory
    : snapshot?.lastUds
      ? [snapshot.lastUds]
      : [];

  const filterChoices = useMemo(() => {
    const base = [{ id: 'ALL', label: t('editor.testbench.filterAll') }];
    for (const ch of channels) {
      base.push({ id: ch.name, label: ch.name });
    }
    if (hasNmConsole || unfilteredTraces.some((tr) => tr.isNm || tr.kind === 'nm')) {
      base.push({ id: 'NM', label: t('editor.testbench.filterNm') });
    }
    base.push({ id: 'UDS', label: t('editor.testbench.filterUds') });
    base.push({ id: 'GW', label: t('editor.testbench.filterGateway') });
    return base;
  }, [channels, hasNmConsole, unfilteredTraces, t]);

  if (!c.workspace) {
    return (
      <div className="document-page stage-fluid testbench-stage">
        <p className="empty-state">{t('shell.reason.noProject')}</p>
      </div>
    );
  }

  return (
    <div className="document-page stage-fluid testbench-stage" data-testid="virtual-ecu-testbench">
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">{t('editor.testbench.title')}</span>
            <span className="role-tag role-teal mono" data-testid="tb-protocol-badge">
              {protocolVersion} · C99 + FreeRTOS SC1
            </span>
          </h1>
          <p className="stage-subtitle">
            {t('editor.testbench.subtitle', { protocol: protocolVersion })}
          </p>
        </div>
        <div className="stage-actions">
          <TestbenchDoctorChip controller={c} />
          {c.busy ? (
            <button
              type="button"
              className="danger-button"
              onClick={() => void c.cancelOperation()}
            >
              <XCircle size={iconSize.inline} aria-hidden="true" />
              {t('action.cancelOperation')}
            </button>
          ) : null}
          <button
            type="button"
            disabled={!canBuild}
            onClick={() => c.buildTestbenchEcu()}
            data-testid="tb-rebuild-btn"
          >
            <RefreshCw size={iconSize.inline} aria-hidden="true" />
            {isRunning && isStale
              ? t('editor.testbench.stopAndRebuild')
              : t('action.rebuildTestbench')}
          </button>
          {isRunning && isFresh ? (
            <button
              type="button"
              disabled={Boolean(c.busy)}
              onClick={() => c.restartVirtualEcu(true)}
              data-testid="tb-restart-btn"
            >
              <RotateCcw size={iconSize.inline} aria-hidden="true" />
              {persistenceEnabled
                ? t('action.restartVirtualEcuKeepNv')
                : t('action.restartVirtualEcu')}
            </button>
          ) : null}
          {persistenceEnabled && (isRunning || isFresh || nvStoreActive) ? (
            <button
              type="button"
              disabled={Boolean(c.busy)}
              onClick={() => setNvResetConfirmOpen((prev) => !prev)}
              data-testid="tb-reset-nv-btn"
            >
              <Trash2 size={iconSize.inline} aria-hidden="true" />
              {t('action.resetNvStore')}
            </button>
          ) : null}
          {isRunning ? (
            <button
              type="button"
              className="danger-button"
              disabled={Boolean(c.busy)}
              onClick={() => c.stopVirtualEcu()}
              data-testid="tb-stop-btn"
            >
              <Square size={iconSize.inline} aria-hidden="true" />
              {t('action.stopVirtualEcu')}
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={!canStart}
              onClick={() => c.startVirtualEcu()}
              data-testid="tb-start-btn"
            >
              <Play size={iconSize.inline} aria-hidden="true" />
              {t('action.startVirtualEcu')}
            </button>
          )}
        </div>
      </header>

      {nvResetConfirmOpen ? (
        <Dialog
          alert
          size="confirm"
          title={message('action.resetNvStore')}
          onClose={() => setNvResetConfirmOpen(false)}
          busy={c.busy}
          footer={
            <>
              <button
                type="button"
                className="ghost-button"
                disabled={Boolean(c.busy)}
                data-initial-focus=""
                onClick={() => setNvResetConfirmOpen(false)}
                data-testid="tb-reset-nv-cancel"
              >
                {t('action.cancel')}
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={Boolean(c.busy)}
                onClick={() => {
                  setNvResetConfirmOpen(false);
                  c.restartVirtualEcu(false);
                }}
                data-testid="tb-reset-nv-confirm"
              >
                {t('editor.testbench.nvResetConfirmBtn')}
              </button>
            </>
          }
        >
          <p className="tb-confirm-text" data-testid="tb-reset-nv-confirm-strip">
            {t('editor.testbench.nvResetConfirmText')}
          </p>
        </Dialog>
      ) : null}

      {/* Honest Freshness & Session Status Banner */}
      <section
        className={`tb-status-banner ${bannerToneClass}`}
        data-testid="tb-status-banner"
        data-freshness={effectiveUnsaved ? 'unsaved' : (snapshot?.freshness ?? 'not_built')}
      >
        <div className="tb-status-left">
          <span className={`tb-status-dot ${bannerToneClass}`} aria-hidden="true" />
          <div className="tb-status-copy">
            <span className="tb-status-title" title={bannerTitle}>
              {bannerTitle}
            </span>
            <div className="tb-status-meta-row mono">
              <span className="tb-status-meta">{targetLabel(c.buildTarget)}</span>
              <span className="tb-status-pill" data-testid="tb-status-epoch">
                {t('editor.testbench.statusEpoch', { ms: snapshot?.epochMs ?? 0 })}
              </span>
              <span className="tb-status-pill" data-testid="tb-status-session">
                {t('editor.testbench.statusSession', {
                  session: sessionLabel(activeSession, t),
                })}
              </span>
              {activeSession !== 0x01 && s3RemainingMs != null ? (
                <span
                  className={`tb-status-pill${s3RemainingMs <= 1000 ? ' is-warn' : ''}`}
                  data-testid="tb-status-s3"
                >
                  {t('editor.testbench.statusS3Remaining', { ms: s3RemainingMs })}
                </span>
              ) : null}
              {hasSecurity || activeSecurityLevel > 0 || securityDelayRemainingMs > 0 ? (
                <span
                  className={`tb-status-pill${
                    securityDelayRemainingMs > 0
                      ? ' is-warn'
                      : activeSecurityLevel > 0
                        ? ' is-ok'
                        : ''
                  }`}
                  data-testid="tb-status-security"
                >
                  {securityDelayRemainingMs > 0
                    ? t('editor.testbench.statusSecCooldown', {
                        ms: securityDelayRemainingMs,
                        attempts: securityAttemptCount,
                        max: maxSecurityAttempts,
                      })
                    : activeSecurityLevel > 0
                      ? t('editor.testbench.statusSecUnlocked', { level: activeSecurityLevel })
                      : t('editor.testbench.statusSecLocked')}
                </span>
              ) : null}
              {hasDem || !dtcSettingEnabled ? (
                <span
                  className={`tb-status-pill${!dtcSettingEnabled ? ' is-warn' : ''}`}
                  data-testid="tb-status-dtc-setting"
                >
                  {dtcSettingEnabled
                    ? t('editor.testbench.statusDtcOn')
                    : t('editor.testbench.statusDtcOff')}
                </span>
              ) : null}
              {nvStoreActive ? (
                <span
                  className="tb-status-pill is-ok"
                  title={snapshot?.nvStoreLabel ?? undefined}
                  data-testid="tb-status-nv"
                >
                  {t('editor.testbench.statusNvMounted')}
                </span>
              ) : null}
              {nmBannerSummary ? (
                <span
                  className={`tb-status-pill${nmBannerSummary.hasBusOff ? ' is-err' : ''}`}
                  data-testid="tb-status-nm-summary"
                >
                  {nmBannerSummary.text}
                </span>
              ) : null}
              {snapshot?.allChannelsBusSleep ? (
                <span
                  className="tb-status-pill is-warn"
                  title={t('editor.testbench.statusBusSleepReadyTitle')}
                  data-testid="tb-status-bus-sleep"
                >
                  {t('editor.testbench.statusBusSleepReady')}
                </span>
              ) : null}
              {snapshot?.nvShutdownCommitted ? (
                <span className="tb-status-pill is-ok" data-testid="tb-status-nv-committed">
                  {t('editor.testbench.statusNvShutdownCommitted')}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <div className="tb-status-actions">
          {effectiveUnsaved ? (
            <button type="button" className="primary-button" onClick={() => c.requestSave()}>
              {t('action.previewSave')}
            </button>
          ) : null}
          {!effectiveUnsaved && appNotInitialized ? (
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(c.busy)}
              onClick={() => void c.previewApplicationInitialization()}
            >
              {t('action.initializeApplication')}
            </button>
          ) : null}
          {configErrorCount > 0 ? (
            <button
              type="button"
              className="danger-button"
              onClick={() => c.setToolWindow('problems')}
            >
              {t('editor.arch.errorsShort', { count: configErrorCount })}
            </button>
          ) : null}
          {nativeBlocked ? (
            <button
              type="button"
              onClick={() => {
                c.setSettingsCategory('tools');
                c.setSettingsOpen(true);
              }}
            >
              {t('action.executionTools')}
            </button>
          ) : null}
        </div>
      </section>

      {/* Transparent Environment / Prerequisite / Build Error Notices */}
      {nativeBlocked ? (
        <div className="tb-alert-box is-warning" role="status" data-testid="tb-env-notice">
          <div className="tb-alert-head">
            <span className="tb-alert-title">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              {t('editor.testbench.envUnavailable', {
                reason: text(c.executionReason) || t('shell.app.noNativeExecution'),
              })}
            </span>
          </div>
        </div>
      ) : null}

      {appNotInitialized ? (
        <div className="tb-alert-box is-warning" role="status">
          <p className="tb-alert-text">{t('editor.testbench.appInitRequired')}</p>
        </div>
      ) : null}

      {configErrorCount > 0 ? (
        <div className="tb-alert-box" role="alert" data-testid="tb-blocking-errors">
          <p className="tb-alert-text">
            {t('editor.testbench.blockingErrors', { count: configErrorCount })}
          </p>
        </div>
      ) : null}

      {c.testbenchError ? (
        runtimeErrorActive ? (
          <div className="tb-alert-box is-warning" role="alert" data-testid="tb-runtime-error-box">
            <div className="tb-alert-head">
              <span className="tb-alert-title">
                <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                {t('editor.testbench.runtimeErrorTitle')}
              </span>
            </div>
            <p className="tb-alert-text">{text(c.testbenchError)}</p>
            <p className="tb-alert-hint">{t('editor.testbench.runtimeErrorHint')}</p>
          </div>
        ) : (
          <div className="tb-alert-box" role="alert" data-testid="tb-error-box">
            <div className="tb-alert-head">
              <span className="tb-alert-title">
                <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                {t('editor.testbench.buildFailureTitle')}
              </span>
              <button
                type="button"
                onClick={() => {
                  c.setSettingsCategory('tools');
                  c.setSettingsOpen(true);
                }}
              >
                {t('action.executionTools')}
              </button>
            </div>
            <p className="tb-alert-text">{t('editor.testbench.buildFailureHint')}</p>
            <OwnedLog text={text(c.testbenchError)} label={t('editor.dialog.details')} />
          </div>
        )
      ) : null}

      {c.testbenchRejection ? (
        <div className="tb-alert-box is-warning" role="status" data-testid="tb-rejection-box">
          <span className="tb-alert-title">{t('editor.testbench.rejectionTitle')}</span>
          <p className="tb-alert-text mono">{c.testbenchRejection}</p>
        </div>
      ) : null}

      {/* Balanced Left / Right Dual-Column Testbench */}
      <div className="tb-split">
        {/* LEFT: CAN Stimulus + UDS Quick Panel */}
        <div className="tb-col">
          <section
            className="tb-pane"
            aria-label={t('editor.testbench.canPaneTitle')}
            data-collapsed={canCollapsed ? 'true' : undefined}
          >
            <div className="tb-pane-head">
              <div className="tb-uds-inline">
                <span className="tb-pane-title">{t('editor.testbench.canPaneTitle')}</span>
                <button
                  type="button"
                  className="ghost-button tb-collapse-btn"
                  aria-expanded={!canCollapsed}
                  aria-controls={canPanelId}
                  onClick={() => setCanCollapsed((prev) => !prev)}
                  data-testid="tb-can-toggle"
                >
                  <ChevronDown
                    size={iconSize.inline}
                    className="collapsible-chevron is-flip"
                    data-open={!canCollapsed ? 'true' : 'false'}
                    aria-hidden="true"
                  />
                  {canCollapsed
                    ? t('editor.testbench.canExpand')
                    : t('editor.testbench.canCollapse')}
                </button>
              </div>
              {!canCollapsed ? (
                <div className="seg-group" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={stimulusMode === 'configured'}
                    className={`seg-btn${stimulusMode === 'configured' ? ' active' : ''}`}
                    onClick={() => setStimulusMode('configured')}
                  >
                    {t('editor.testbench.modeConfigured')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={stimulusMode === 'raw'}
                    className={`seg-btn${stimulusMode === 'raw' ? ' active' : ''}`}
                    onClick={() => setStimulusMode('raw')}
                  >
                    {t('editor.testbench.modeRaw')}
                  </button>
                </div>
              ) : null}
            </div>

            <CollapsiblePanel open={!canCollapsed} id={canPanelId}>
              <div className="tb-pane-body">
                {stimulusMode === 'configured' ? (
                  activeFrame ? (
                    <>
                      <div className="tb-field-row">
                        <span className="tb-field-label">{t('editor.testbench.selectFrame')}</span>
                        <SelectField
                          className="tb-frame-select"
                          ariaLabel={t('editor.testbench.selectFrame')}
                          value={activeFrame.id}
                          onValueChange={(nextId) => {
                            setSelectedFrameId(nextId);
                            setActiveSignalId(null);
                            setPreviewExpanded(false);
                          }}
                          options={rxFrames.map((frame) => ({
                            value: frame.id,
                            label: `[${frame.channelName}] ${frame.name} (${formatCanIdLabel(frame.canId, frame.extended)} · ${frame.dlc}B${frame.fd ? ' FD' : ''})`,
                          }))}
                        />
                      </div>

                      {activeFrame.gatewayTargetChannel != null &&
                      activeFrame.gatewayTargetCanId != null ? (
                        <div className="tb-gw-hint mono">
                          {t('editor.testbench.gatewayForwardHint', {
                            channel: activeFrame.gatewayTargetChannel,
                            id: formatCanIdLabel(
                              activeFrame.gatewayTargetCanId,
                              activeFrame.extended,
                            ),
                          })}
                        </div>
                      ) : null}

                      {activeFrame.signals.length > 0 ? (
                        <div className="tb-signal-list">
                          {activeFrame.signals.map((sig) => {
                            const val = signalDrafts[sig.id] ?? sig.initialValue;
                            const sliderMax = Math.min(sig.maxValue, sig.minValue + 4095);
                            const rangeTitle = t('editor.testbench.signalRangeHint', {
                              min: sig.minValue,
                              max: sig.maxValue,
                              type: sig.nativeType,
                              bits: sig.bitLength,
                            });
                            const isActiveSig = activeSignal?.id === sig.id;
                            return (
                              <div
                                key={sig.id}
                                className={`tb-signal-row${isActiveSig ? ' is-active' : ''}`}
                                title={rangeTitle}
                                onMouseEnter={() => setActiveSignalId(sig.id)}
                              >
                                <span className="tb-signal-name mono" title={sig.name}>
                                  {sig.name}
                                </span>
                                <input
                                  type="range"
                                  className="tb-signal-range"
                                  aria-label={sig.name}
                                  min={sig.minValue}
                                  max={sliderMax}
                                  value={Math.max(sig.minValue, Math.min(sliderMax, val))}
                                  onFocus={() => setActiveSignalId(sig.id)}
                                  onChange={(e) => {
                                    const next = Number(e.target.value);
                                    setActiveSignalId(sig.id);
                                    setSignalDrafts((prev) => ({ ...prev, [sig.id]: next }));
                                  }}
                                />
                                <input
                                  type="number"
                                  className="tb-signal-input mono"
                                  aria-label={`${sig.name} value`}
                                  min={sig.minValue}
                                  max={sig.maxValue}
                                  value={val}
                                  onFocus={() => setActiveSignalId(sig.id)}
                                  onChange={(e) => {
                                    const next = Number(e.target.value);
                                    setActiveSignalId(sig.id);
                                    if (Number.isFinite(next)) {
                                      setSignalDrafts((prev) => ({
                                        ...prev,
                                        [sig.id]: Math.trunc(next),
                                      }));
                                    }
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                      ) : null}

                      <div className="tb-hex-preview mono" data-testid="tb-encoded-preview">
                        <div className="tb-hex-preview-head">
                          <div className="tb-hex-preview-meta">
                            <span className="tb-field-label">
                              {t('editor.testbench.encodedPreview')}
                            </span>
                            <span className="tb-byte-badge" data-testid="tb-preview-byte-count">
                              {t('editor.testbench.previewByteCount', {
                                count: encodedPayload.bytes.length,
                              })}
                            </span>
                            {activeSignal && highlightedByteList.length > 0 ? (
                              <span
                                className="tb-signal-byte-tag"
                                data-testid="tb-preview-signal-tag"
                              >
                                {t('editor.testbench.previewSignalBytes', {
                                  signal: activeSignal.name,
                                  range: formatByteRange(highlightedByteList),
                                })}
                              </span>
                            ) : null}
                          </div>
                          <div className="tb-hex-preview-actions">
                            {encodedPayload.bytes.length > 8 ? (
                              <button
                                type="button"
                                className="ghost-button tb-jump-btn"
                                onClick={() => setPreviewExpanded((prev) => !prev)}
                                data-testid="tb-preview-toggle"
                              >
                                <ChevronDown
                                  size={iconSize.inline}
                                  className="collapsible-chevron is-flip"
                                  data-open={previewExpanded ? 'true' : 'false'}
                                  aria-hidden="true"
                                />
                                {previewExpanded
                                  ? t('editor.testbench.previewCollapse')
                                  : t('editor.testbench.previewExpand', {
                                      count: encodedPayload.bytes.length,
                                    })}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="ghost-button tb-jump-btn"
                              disabled={!encodedPayload.bytes.length}
                              onClick={handleCopyEncodedPreview}
                              data-testid="tb-preview-copy"
                            >
                              {previewCopied ? (
                                <>
                                  <Check size={iconSize.inline} aria-hidden="true" />
                                  {t('editor.testbench.copiedHex')}
                                </>
                              ) : (
                                <>
                                  <Copy size={iconSize.inline} aria-hidden="true" />
                                  {t('editor.testbench.copyHex')}
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                        {encodedPayload.bytes.length === 0 ? (
                          <span className="tb-hex-bytes">-</span>
                        ) : previewExpanded && encodedPayload.bytes.length > 8 ? (
                          <div className="tb-hex-grid" data-testid="tb-preview-expanded-grid">
                            {Array.from(
                              { length: Math.ceil(encodedPayload.bytes.length / 8) },
                              (_, rowIdx) => {
                                const rowStart = rowIdx * 8;
                                const slice = encodedPayload.bytes.slice(rowStart, rowStart + 8);
                                return (
                                  <div key={rowStart} className="tb-hex-grid-row">
                                    <span className="tb-hex-row-offset">
                                      {rowStart.toString(10).padStart(2, '0')}:
                                    </span>
                                    <div className="tb-hex-chip-group">
                                      {slice.map((byteVal, colIdx) => {
                                        const byteIdx = rowStart + colIdx;
                                        const hexByte = byteVal
                                          .toString(16)
                                          .toUpperCase()
                                          .padStart(2, '0');
                                        const isHighlighted = highlightedByteSet.has(byteIdx);
                                        return (
                                          <span
                                            key={byteIdx}
                                            className={`tb-byte-chip${isHighlighted ? ' is-highlighted' : ''}`}
                                            data-byte-index={byteIdx}
                                            data-highlighted={isHighlighted ? 'true' : undefined}
                                            title={`B${byteIdx}: 0x${hexByte}`}
                                          >
                                            {hexByte}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              },
                            )}
                          </div>
                        ) : (
                          <div className="tb-hex-chip-row" title={encodedPreview}>
                            {encodedPayload.bytes
                              .slice(0, encodedPayload.bytes.length > 16 ? 16 : undefined)
                              .map((byteVal, byteIdx) => {
                                const hexByte = byteVal.toString(16).toUpperCase().padStart(2, '0');
                                const isHighlighted = highlightedByteSet.has(byteIdx);
                                return (
                                  <span
                                    key={byteIdx}
                                    className={`tb-byte-chip${isHighlighted ? ' is-highlighted' : ''}`}
                                    data-byte-index={byteIdx}
                                    data-highlighted={isHighlighted ? 'true' : undefined}
                                    title={`B${byteIdx}: 0x${hexByte}`}
                                  >
                                    {hexByte}
                                  </span>
                                );
                              })}
                            {encodedPayload.bytes.length > 16 ? (
                              <span className="tb-byte-more">
                                … +{encodedPayload.bytes.length - 16} B
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>

                      <div className="tb-action-bar">
                        <button
                          type="button"
                          className="primary-button"
                          disabled={!canInteract}
                          onClick={handleSendConfiguredFrame}
                          data-testid="tb-send-can-btn"
                        >
                          <Send size={iconSize.inline} aria-hidden="true" />
                          {t('editor.testbench.sendFrame')}
                        </button>
                        <button
                          type="button"
                          disabled={!canInteract}
                          onClick={() => c.stepVirtualEcu(defaultStepMs)}
                          data-testid="tb-step-btn"
                        >
                          <StepForward size={iconSize.inline} aria-hidden="true" />
                          {t('editor.testbench.stepBtn', { ms: defaultStepMs })}
                        </button>
                        <button
                          type="button"
                          disabled={!canInteract}
                          onClick={() => c.stepVirtualEcu(100)}
                        >
                          {t('editor.testbench.stepBtn', { ms: 100 })}
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="field-help">{t('editor.testbench.noRxFrames')}</p>
                  )
                ) : (
                  <>
                    <div className="tb-raw-grid">
                      <div className="tb-raw-field">
                        <span className="tb-field-label">{t('editor.testbench.rawChannel')}</span>
                        <SelectField
                          className="tb-compact-select"
                          ariaLabel={t('editor.testbench.rawChannel')}
                          value={rawChannelId}
                          onValueChange={setRawChannelId}
                          options={(channels.length
                            ? channels
                            : [{ controllerId: 0, name: 'CAN0' }]
                          ).map((ch) => ({
                            value: String(ch.controllerId),
                            label: ch.name,
                          }))}
                        />
                      </div>
                      <div className="tb-raw-field">
                        <span className="tb-field-label">{t('editor.testbench.rawFormat')}</span>
                        <SelectField
                          className="tb-compact-select"
                          ariaLabel={t('editor.testbench.rawFormat')}
                          value={rawFormat}
                          onValueChange={(next) => setRawFormat(next as 'standard' | 'extended')}
                          options={[
                            { value: 'standard', label: t('editor.testbench.formatStandard') },
                            { value: 'extended', label: t('editor.testbench.formatExtended') },
                          ]}
                        />
                      </div>
                      <div className="tb-raw-field">
                        <span className="tb-field-label">Classical / FD</span>
                        <SelectField
                          className="tb-compact-select"
                          ariaLabel="Classical / CAN FD"
                          value={rawFd}
                          onValueChange={(next) => setRawFd(next as 'classic' | 'fd')}
                          options={[
                            { value: 'classic', label: t('editor.testbench.frameClassical') },
                            { value: 'fd', label: t('editor.testbench.frameFd') },
                          ]}
                        />
                      </div>
                      <div className="tb-raw-field">
                        <label className="tb-field-label" htmlFor="tb-raw-can-id">
                          {t('editor.testbench.rawCanId')}
                        </label>
                        <input
                          id="tb-raw-can-id"
                          className={`tb-raw-input mono${parsedRawCanId === null ? ' is-invalid' : ''}`}
                          value={rawCanIdText}
                          onChange={(e) => setRawCanIdText(e.target.value)}
                        />
                        {parsedRawCanId === null ? (
                          <p className="tb-field-error" role="alert" data-testid="tb-raw-id-error">
                            {t('editor.testbench.rawCanIdInvalid')}
                          </p>
                        ) : null}
                      </div>
                      <div className="tb-raw-field tb-raw-field-full">
                        <div className="tb-raw-label-row">
                          <label className="tb-field-label" htmlFor="tb-raw-payload">
                            {t('editor.testbench.rawPayload')}
                          </label>
                          <span
                            className={`tb-byte-badge mono${rawPayloadError ? ' is-error' : ''}`}
                            data-testid="tb-raw-byte-count"
                          >
                            {parsedRawPayload.ok
                              ? t('editor.testbench.rawByteCounter', {
                                  count: parsedRawPayload.bytes.length,
                                  max: rawMaxBytes,
                                })
                              : `— / ${rawMaxBytes} B`}
                          </span>
                        </div>
                        <input
                          id="tb-raw-payload"
                          className={`tb-raw-input mono${rawPayloadError ? ' is-invalid' : ''}`}
                          value={rawPayloadText}
                          placeholder={t('editor.testbench.rawPayloadPlaceholder')}
                          onChange={(e) => setRawPayloadText(e.target.value)}
                        />
                        {rawPayloadError ? (
                          <p
                            className="tb-field-error"
                            role="alert"
                            data-testid="tb-raw-payload-error"
                          >
                            {rawPayloadError}
                          </p>
                        ) : null}
                        {rawChannelNoFdWarning && selectedRawChannel ? (
                          <p
                            className="tb-field-warn"
                            role="status"
                            data-testid="tb-raw-channel-warn"
                          >
                            {t('editor.testbench.rawChannelNoFd', {
                              channel: selectedRawChannel.name,
                            })}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="tb-action-bar">
                      <button
                        type="button"
                        className="primary-button"
                        disabled={!canSendRaw}
                        onClick={handleSendRawFrame}
                        data-testid="tb-send-raw-btn"
                      >
                        <Send size={iconSize.inline} aria-hidden="true" />
                        {t('editor.testbench.sendFrame')}
                      </button>
                    </div>
                  </>
                )}

                {channels.length > 0 ? (
                  <div className="tb-channel-modes">
                    <span className="tb-field-label">
                      {t('editor.testbench.channelModesTitle', { protocol: protocolVersion })}
                    </span>
                    <div className="tb-channel-mode-list">
                      {channels.map((ch) => {
                        const mode: TestbenchChannelMode =
                          snapshot?.channelModes[ch.controllerId] ?? 'STARTED';
                        return (
                          <div key={ch.controllerId} className="tb-channel-mode-item mono">
                            <span>{ch.name}</span>
                            <SelectField
                              variant="cell"
                              className="tb-compact-select"
                              ariaLabel={`${ch.name} mode`}
                              value={mode}
                              disabled={!canInteract}
                              onValueChange={(next) =>
                                c.setVirtualEcuChannelMode(
                                  ch.controllerId,
                                  next as TestbenchChannelMode,
                                )
                              }
                              options={CHANNEL_MODE_OPTIONS}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </CollapsiblePanel>
          </section>

          {/* Collapsible Network Management & Bus-Off Console (HostBatchV3 / CanSM+CanNm only) */}
          {hasNmConsole && nmCatalog ? (
            <TestbenchNmConsole
              nmCatalog={nmCatalog}
              nmStates={nmChannelStates}
              canInteract={canInteract}
              onSetComMRequest={(req) => c.setVirtualEcuComMRequest(req)}
              onInjectNmFrame={(req) => c.injectVirtualEcuNmFrame(req)}
              onInjectBusOff={(req) => c.injectVirtualEcuBusOff(req)}
              onStepMs={(ms) => c.stepVirtualEcu(ms)}
            />
          ) : null}

          {/* 5-Tab UDS Diagnostic Console */}
          <TestbenchUdsConsole
            diag={diag}
            snapshot={snapshot}
            udsHistory={udsHistory}
            canInteract={canInteract}
            activeTab={udsConsoleTab}
            onTabChange={setUdsConsoleTab}
            onSendUds={handleSendUds}
            onStepMs={(ms) => c.stepVirtualEcu(ms)}
          />
        </div>

        {/* RIGHT: Live Traces, Decoded Signals, UDS Detail, Raw Logs */}
        <div className="tb-col">
          <section className="tb-pane" aria-label={t('editor.testbench.monitorTitle')}>
            <div className="tb-pane-head tb-monitor-head">
              <span className="tb-pane-title">{t('editor.testbench.monitorTitle')}</span>
              <div className="seg-group" role="tablist">
                {(
                  [
                    ['traces', t('editor.testbench.tabTraces')],
                    ['signals', t('editor.testbench.tabSignals')],
                    ['uds', t('editor.testbench.tabUds')],
                    ['logs', t('editor.testbench.tabLogs')],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={monitorTab === key}
                    className={`seg-btn${monitorTab === key ? ' active' : ''}`}
                    onClick={() => setMonitorTab(key)}
                    data-testid={`tb-tab-${key}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div key={monitorTab} className="view-fade-pane">
              {monitorTab === 'traces' ? (
                <>
                  <div className="tb-trace-toolbar">
                    <div className="seg-group">
                      {filterChoices.map((choice) => (
                        <button
                          key={choice.id}
                          type="button"
                          className={`seg-btn${traceFilter === choice.id ? ' active' : ''}`}
                          onClick={() => setTraceFilter(choice.id)}
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                    <div className="tb-trace-toolbar-right">
                      {!isRunning && unfilteredTraces.length > 0 ? (
                        <span className="tb-retained-badge" data-testid="tb-retained-badge">
                          {t('editor.testbench.retainedTraceBadge', {
                            count: unfilteredTraces.length,
                          })}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        className="ghost-button tb-jump-btn"
                        onClick={() => c.clearTestbenchTraces()}
                      >
                        {t('editor.testbench.clearTraces')}
                      </button>
                    </div>
                  </div>
                  <div className="tb-table-wrap" data-testid="tb-trace-list">
                    {visibleTraces.length > 0 ? (
                      <table className="tb-trace-table">
                        <thead>
                          <tr>
                            <th className="tb-col-epoch">{t('editor.testbench.colEpoch')}</th>
                            <th className="tb-col-ch">{t('editor.testbench.colChannel')}</th>
                            <th className="tb-col-dir">{t('editor.testbench.colDir')}</th>
                            <th className="tb-col-id">{t('editor.testbench.colCanId')}</th>
                            <th className="tb-col-dlc">{t('editor.testbench.colDlc')}</th>
                            <th className="tb-col-payload">{t('editor.testbench.colPayload')}</th>
                            <th className="tb-col-action">{t('editor.testbench.colAction')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleTraces.map((tr: TestbenchTraceEntry) => {
                            const rowClass =
                              tr.kind === 'uds_positive'
                                ? 'tb-row-uds-pos'
                                : tr.kind === 'uds_negative'
                                  ? 'tb-row-uds-neg'
                                  : tr.kind === 'reject'
                                    ? 'tb-row-reject'
                                    : tr.kind === 'nm'
                                      ? 'tb-row-nm'
                                      : tr.kind === 'gateway'
                                        ? 'tb-row-gw'
                                        : tr.kind === 'system'
                                          ? 'tb-row-sys'
                                          : undefined;
                            const dirClass =
                              tr.direction === 'Tx'
                                ? 'tb-dir-tx'
                                : tr.direction === 'Rx'
                                  ? 'tb-dir-rx'
                                  : 'tb-dir-sys';
                            const canJump =
                              tr.canId != null && (tr.kind === 'can' || tr.kind === 'gateway');
                            return (
                              <tr key={tr.id} className={rowClass}>
                                <td className="mono tb-col-epoch">{tr.epochMs} ms</td>
                                <td className="mono tb-col-ch">{tr.channelName}</td>
                                <td className={`mono tb-col-dir ${dirClass}`}>{tr.direction}</td>
                                <td className="mono tb-col-id">
                                  {tr.canId != null
                                    ? `${formatCanIdLabel(tr.canId, tr.extended)}${tr.fd ? ' FD' : ''}`
                                    : '—'}
                                </td>
                                <td className="mono tb-col-dlc">
                                  {tr.canId != null ? `${tr.dlc} B` : '—'}
                                </td>
                                <td className="tb-col-payload">
                                  <div className="tb-payload-hex mono">{tr.payloadHex}</div>
                                  <div className="tb-payload-summary">{tr.summary}</div>
                                </td>
                                <td className="tb-col-action">
                                  {canJump ? (
                                    <button
                                      type="button"
                                      className="ghost-button tb-jump-btn"
                                      onClick={() =>
                                        resolveCommJump(
                                          tr.channelName,
                                          tr.frameName,
                                          tr.canId,
                                          tr.signals[0]?.signalName,
                                        )
                                      }
                                    >
                                      {t('editor.testbench.jumpBitGrid')}
                                    </button>
                                  ) : (
                                    <span className="secondary">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : unfilteredTraces.length > 0 ? (
                      <div className="tb-empty" data-testid="tb-empty-filtered">
                        <p>
                          {t('editor.testbench.emptyTracesFiltered', {
                            filter:
                              filterChoices.find((choice) => choice.id === traceFilter)?.label ??
                              traceFilter,
                          })}
                        </p>
                        <button
                          type="button"
                          className="ghost-button tb-jump-btn"
                          onClick={() => setTraceFilter('ALL')}
                        >
                          {t('editor.testbench.resetFilter')}
                        </button>
                      </div>
                    ) : (
                      <p
                        className="tb-empty"
                        data-testid={isRunning ? 'tb-empty-running' : 'tb-empty-stopped'}
                      >
                        {isRunning
                          ? t('editor.testbench.emptyTracesRunning')
                          : t('editor.testbench.emptyTracesStopped')}
                      </p>
                    )}
                  </div>
                </>
              ) : null}

              {monitorTab === 'signals' ? (
                <div className="tb-table-wrap" data-testid="tb-signal-table">
                  {signalRows.length > 0 ? (
                    <table className="tb-trace-table">
                      <thead>
                        <tr>
                          <th className="tb-sig-col-name">{t('editor.testbench.colSignalName')}</th>
                          <th className="tb-sig-col-frame">{t('editor.testbench.colFrameName')}</th>
                          <th className="tb-col-ch">{t('editor.testbench.colChannel')}</th>
                          <th className="tb-col-dir">{t('editor.testbench.colDir')}</th>
                          <th className="tb-sig-col-val">{t('editor.testbench.colValue')}</th>
                          <th className="tb-sig-col-type">{t('editor.testbench.colType')}</th>
                          <th className="tb-col-epoch">{t('editor.testbench.colUpdated')}</th>
                          <th className="tb-col-action">{t('editor.testbench.colAction')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {signalRows.map((sig) => (
                          <tr key={sig.signalId}>
                            <td className="mono tb-sig-col-name" title={sig.signalName}>
                              {sig.signalName}
                            </td>
                            <td className="mono tb-sig-col-frame" title={sig.frameName}>
                              {sig.frameName}
                            </td>
                            <td className="mono tb-col-ch">{sig.channelName}</td>
                            <td
                              className={`mono tb-col-dir ${sig.direction === 'tx' ? 'tb-dir-tx' : 'tb-dir-rx'}`}
                            >
                              {sig.direction === 'tx' ? 'Tx' : 'Rx'}
                            </td>
                            <td className="mono tb-sig-col-val">
                              <strong>{sig.rawValue}</strong>{' '}
                              <span className="secondary">({sig.hexValue})</span>
                            </td>
                            <td className="mono tb-sig-col-type">{sig.nativeType}</td>
                            <td className="mono tb-col-epoch">{sig.updatedEpochMs} ms</td>
                            <td className="tb-col-action">
                              <button
                                type="button"
                                className="ghost-button tb-jump-btn"
                                onClick={() =>
                                  resolveCommJump(
                                    sig.channelName,
                                    sig.frameName,
                                    null,
                                    sig.signalName,
                                  )
                                }
                              >
                                {t('editor.testbench.jumpBitGrid')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="tb-empty">{t('editor.testbench.emptySignals')}</p>
                  )}
                </div>
              ) : null}

              {monitorTab === 'uds' ? (
                <TestbenchUdsMonitor
                  udsHistory={udsHistory}
                  bufferBytes={diag?.bufferBytes ?? 64}
                  canInteract={canInteract}
                  onSendUds={handleSendUds}
                  onStepMs={(ms) => c.stepVirtualEcu(ms)}
                  onSelectUdsTab={setUdsConsoleTab}
                />
              ) : null}

              {monitorTab === 'logs' ? (
                <div className="tb-logs-body" data-testid="tb-logs-view">
                  {c.testbenchBuildLog ? (
                    <div>
                      <p className="tb-field-label">{t('editor.testbench.buildLogSection')}</p>
                      <OwnedLog
                        text={c.testbenchBuildLog}
                        label={t('editor.testbench.buildLogSection')}
                      />
                    </div>
                  ) : null}
                  {snapshot?.rawLogTail.length ? (
                    <div>
                      <p className="tb-field-label">
                        {t('editor.testbench.hostLogSection', { protocol: protocolVersion })}
                      </p>
                      <OwnedLog
                        text={snapshot.rawLogTail.join('\n')}
                        label={t('editor.testbench.hostLogSection', { protocol: protocolVersion })}
                      />
                    </div>
                  ) : null}
                  {!c.testbenchBuildLog && !snapshot?.rawLogTail.length ? (
                    <p className="tb-empty">{t('editor.testbench.emptyLogs')}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      <BatchBar controller={c} />
    </div>
  );
}
