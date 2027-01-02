import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileDiff,
  FolderPlus,
  Layers,
  Pin,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  StepForward,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { Badge, Banner, FilterBar, PageHeader, Section } from '../../shared/ui/Surfaces';
import { TraceInstrument, traceIdentifier, traceDirection } from './TestbenchTraceInstrument';
import { TestbenchTraceDecodeRow } from './TestbenchTraceDecodeRow';
import { Button } from '../../shared/ui/Button';
import { isMessage, message, useLocale } from '../../i18n';
import type { Text } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { TestbenchCanSignalHandoff } from '../../app/shellState';
import { useViewNavigationMemory } from '../../app/viewNavigationMemory';
import type {
  DecodedSignalValue,
  TestbenchChannelMode,
  TestbenchFrame,
  TestbenchSignal,
  TestbenchSignalKind,
  TestbenchSignalValue,
  TestbenchTraceEntry,
  UdsResponseView,
} from '../../ipc/types';
import { projectNeedsSave } from '../project/state';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { targetLabel } from '../../shared/ui/labels';
import { SelectField } from '../../shared/ui/SelectField';
import { Dialog, OwnedLog } from '../../shared/ui/Dialog';
import { CollapsiblePanel, EmptyState } from '../../shared/ui/Primitives';
import { Tooltip } from '../../shared/ui/Tooltip';
import { errorText } from '../../shared/ui/forms';
import { usePersistedCollapse } from '../../shared/ui/usePersistedCollapse';
import { iconSize } from '../../shared/ui/icons';
import { BatchBar } from '../editing/ObjectEditor';
import { GitDiffViewer, type SaveDiffFile } from '../delivery/GitDiffViewer';
import { buildCommunicationModel } from './model';
import {
  isSameTestbenchProject,
  isTraceRowExpandable,
  reconcileExpandedTraceIds,
  resolveTestbenchHandoff,
  resolveTestbenchProjectIdentity,
  resolveUniqueCommDefinitionJump,
  type CommDefinitionJumpTarget,
  type ExpandedTraceState,
  type SameBuildSignalMetadata,
} from './model/testbenchHandoff';
import { formatHexIdentifier } from './bitLayout';
import {
  formatPhysicalValue,
  formatSliderValueText,
  getSafeIntegerBounds,
  getSignalSliderConfig,
  parseSafeIntegerInput,
  resolveSignalScaling,
  signalPhysicalReadoutId,
} from './testbenchSignals';
import { TESTBENCH_CAN_PANEL_EXPANDED_KEY } from './testbenchPanelPersistence';
import { TestbenchDoctorChip } from '../settings/ToolchainDoctorPanel';
import { TestbenchNmConsole } from './TestbenchNmConsole';
import { TestbenchRuntimePanel } from './TestbenchRuntimePanel';
import { TestbenchFaultPanel } from './TestbenchFaultPanel';
import { TestbenchBridgeReplayPanel } from './TestbenchBridgeReplayPanel';
import { TestbenchUdsConsole, type UdsConsoleTab } from './TestbenchUdsConsole';
import { TestbenchUdsMonitor } from './TestbenchUdsMonitor';
import { useDbcExtractMeta } from './useDbcExtractMeta';
import { TestbenchLinStimulus, type LinPrefillRequest } from './TestbenchLinStimulus';
import {
  deriveDtcReadContextFromHistory,
  resolveTestbenchChannelLifecycle,
  type TestbenchDidTargetContext,
} from '../delivery/state';

type MonitorTab = 'traces' | 'signals' | 'uds' | 'logs';
type StimulusMode = 'configured' | 'raw';
type CompactPane = 'stimulus' | 'monitor';

/**
 * Safe minimum `.testbench-stage` content-box width (px) for side-by-side dual-column layout:
 * 336 px (Stimulus + UDS min) + 12 px (column gap) + 372 px (Monitor + Trace min) = 720 px.
 * Strictly mirrors `@container testbench (width < 720px)` in `TestbenchView.css`.
 */
export const TESTBENCH_DUAL_MIN_WIDTH_PX = 720;

function readStageContentWidth(el: HTMLElement): number {
  const cs = window.getComputedStyle(el);
  const padX = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
  const rectWidth = el.getBoundingClientRect().width;
  const boxWidth = rectWidth > 0 ? rectWidth : el.clientWidth;
  const width = boxWidth - padX;
  return Number.isFinite(width) && width > 0 ? width : 0;
}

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
  'backend.testbench.signal_byte_length_mismatch',
  'backend.testbench.signal_invalid_float',
  'backend.testbench.signal_out_of_range',
  'backend.testbench.signal_type_mismatch',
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
  'backend.testbench.response_timeout',
  'backend.testbench.replay_empty',
  'backend.testbench.replay_parse_failed',
  'backend.testbench.bridge_already_running',
  'backend.testbench.bridge_not_running',
  'backend.testbench.bridge_bind_failed',
  'backend.testbench.socketcan_linux_only',
  'backend.testbench.invalid_endpoint',
  'backend.testbench.channel_not_found',
  'backend.testbench.lin_unavailable',
  'backend.testbench.lin_channel_not_found',
  'backend.testbench.lin_invalid_frame_id',
  'backend.testbench.lin_invalid_payload',
  'backend.testbench.lin_payload_length_mismatch',
  'backend.testbench.lin_tx_frame_not_slave_response',
  'backend.testbench.lin_wakeup_unsupported',
  'backend.testbench.lin_wakeup_requires_sleep',
  'backend.testbench.lin_schedule_not_found',
  'backend.testbench.lin_schedule_unsupported',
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

const PROCESS_EXITED_TESTBENCH_ERROR_KEYS = new Set([
  'backend.testbench.process_exited',
  'backend.execution.already_completed',
]);

export function isProcessExitedTestbenchError(err: Text | null): boolean {
  return Boolean(err && isMessage(err) && PROCESS_EXITED_TESTBENCH_ERROR_KEYS.has(err.key));
}

export function isRuntimeTestbenchError(err: Text | null, isRunning: boolean): boolean {
  if (!err) return false;
  if (isProcessExitedTestbenchError(err)) return false;
  if (isMessage(err) && RUNTIME_TESTBENCH_ERROR_KEYS.has(err.key)) return true;
  return isRunning;
}

export function splitExternalPathDisplay(filePath: string): {
  dirPrefix: string;
  leaf: string;
} {
  const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (lastSlash <= 0) {
    return { dirPrefix: '', leaf: filePath };
  }
  const prevSlash = Math.max(
    filePath.lastIndexOf('/', lastSlash - 1),
    filePath.lastIndexOf('\\', lastSlash - 1),
  );
  const includeParent = prevSlash > 0 && filePath.length - prevSlash <= 42;
  const splitIdx = includeParent ? prevSlash : lastSlash;
  return {
    dirPrefix: filePath.slice(0, splitIdx),
    leaf: filePath.slice(splitIdx),
  };
}

function ExternalPathChip({ filePath }: { filePath: string }) {
  const { dirPrefix, leaf } = splitExternalPathDisplay(filePath);
  return (
    <Tooltip label={filePath} side="top">
      <span
        className="tb-external-file-chip mono"
        title={filePath}
        tabIndex={0}
        data-testid="tb-external-file-item"
        data-full-path={filePath}
      >
        {dirPrefix ? <span className="tb-external-file-dir">{dirPrefix}</span> : null}
        <span className="tb-external-file-leaf">{leaf}</span>
      </span>
    </Tooltip>
  );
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

export type ParsedFloat32Input =
  | { ok: true; value: number; bits: number; hex: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'non_finite' };

export type SignalDraftValue = number | string | boolean;
export type SignalOverrideValue = SignalDraftValue | TestbenchSignalValue;

export function effectiveSignalKind(sig: {
  signalKind?: TestbenchSignalKind | null;
  nativeType?: string | null;
}): TestbenchSignalKind {
  if (sig.signalKind && sig.signalKind !== 'integer') {
    return sig.signalKind;
  }
  switch ((sig.nativeType ?? '').toLowerCase()) {
    case 'float32':
      return 'float32';
    case 'uint8_n':
      return 'uint8_n';
    case 'boolean':
      return 'boolean';
    default:
      return 'integer';
  }
}

export function float32ToBits(value: number): number {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setFloat32(0, value, false);
  return view.getUint32(0, false);
}

export function bitsToFloat32(bits: number): number {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint32(0, bits >>> 0, false);
  return view.getFloat32(0, false);
}

export function formatFloat32Display(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value < 0 ? '-Infinity' : 'Infinity';
  const f32 = Math.fround(value);
  if (Object.is(f32, -0)) return '-0.0';
  if (f32 === 0) return '0.0';
  const rendered = String(f32);
  if (!rendered.includes('.') && !rendered.includes('e') && !rendered.includes('E')) {
    return `${rendered}.0`;
  }
  return rendered;
}

export function parseFloat32Input(raw: string): ParsedFloat32Input {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }
  if (/^[+-]?(?:nan|inf(?:inity)?)$/i.test(trimmed)) {
    return { ok: false, reason: 'non_finite' };
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    return { ok: false, reason: 'invalid' };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { ok: false, reason: 'non_finite' };
  }
  const f32 = Math.fround(num);
  if (!Number.isFinite(f32)) {
    return { ok: false, reason: 'non_finite' };
  }
  const bits = float32ToBits(f32);
  const hex = `0x${bits.toString(16).toUpperCase().padStart(8, '0')}`;
  return { ok: true, value: f32, bits, hex };
}

function defaultSignalInitialFloat(sig: TestbenchSignal): number {
  if (typeof sig.initialFloat === 'number' && Number.isFinite(sig.initialFloat)) {
    return Math.fround(sig.initialFloat);
  }
  const unpacked = bitsToFloat32(sig.initialValue);
  return Number.isFinite(unpacked) ? unpacked : 0;
}

function defaultSignalBytesHex(sig: TestbenchSignal): string {
  const expectedBytes = Math.floor(sig.bitLength / 8);
  if (sig.initialBytesHex && sig.initialBytesHex.trim().length > 0) {
    return sig.initialBytesHex.trim();
  }
  return Array.from({ length: expectedBytes }, () => '00').join(' ');
}

function defaultSignalDraft(sig: TestbenchSignal): SignalDraftValue {
  const kind = effectiveSignalKind(sig);
  if (kind === 'float32') return formatFloat32Display(defaultSignalInitialFloat(sig));
  if (kind === 'uint8_n') return defaultSignalBytesHex(sig);
  if (kind === 'boolean') return sig.initialValue !== 0;
  return sig.initialValue;
}

function isTypedSignalValue(value: SignalOverrideValue): value is TestbenchSignalValue {
  return typeof value === 'object' && value !== null && 'kind' in value && 'value' in value;
}

function scalarBitWidth(kind: TestbenchSignalKind, bitLength: number): number {
  if (kind === 'float32') return 32;
  return Math.max(1, Math.min(kind === 'integer' ? 64 : 32, bitLength));
}

export function signalByteIndices(frame: TestbenchFrame, sig: TestbenchSignal): number[] {
  const wireLen = roundUpWireLength(
    frame.fd || frame.dlc > 8,
    Math.max(frame.dlc, frame.frameOffset + frame.pduLength),
  );
  const kind = effectiveSignalKind(sig);
  if (kind === 'uint8_n') {
    const byteStart = frame.frameOffset + Math.floor(sig.startBit / 8);
    const byteLen = Math.floor(sig.bitLength / 8);
    const indices: number[] = [];
    for (let i = 0; i < byteLen; i++) {
      if (byteStart + i < wireLen) indices.push(byteStart + i);
    }
    return indices;
  }
  const width = scalarBitWidth(kind, sig.bitLength);
  const indices = new Set<number>();
  for (let ordinal = 0; ordinal < width; ordinal++) {
    const pduBit = comBitPos(sig.startBit, sig.bigEndian, ordinal);
    const byteOffset = frame.frameOffset + Math.floor(pduBit / 8);
    if (byteOffset < wireLen) indices.add(byteOffset);
  }
  return Array.from(indices).sort((a, b) => a - b);
}

function packScalarBits(
  bytes: Uint8Array,
  frameOffset: number,
  startBit: number,
  bitLength: number,
  bigEndian: boolean,
  encoded: bigint,
) {
  const wireLen = bytes.length;
  for (let ordinal = 0; ordinal < bitLength; ordinal++) {
    const pduBit = comBitPos(startBit, bigEndian, ordinal);
    const byteOffset = frameOffset + Math.floor(pduBit / 8);
    if (byteOffset >= wireLen) continue;
    const bitMask = 1 << (pduBit % 8);
    const shift = BigInt(comBitShift(bitLength, bigEndian, ordinal));
    if (((encoded >> shift) & 1n) !== 0n) {
      bytes[byteOffset] |= bitMask;
    } else {
      bytes[byteOffset] &= ~bitMask;
    }
  }
}

export function computeEncodedPayload(
  frame: TestbenchFrame,
  overrides: Record<string, SignalOverrideValue>,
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
    const kind = effectiveSignalKind(sig);
    const rawOverride = overrides[sig.id] ?? overrides[sig.name];
    if (kind === 'float32') {
      let f32 = defaultSignalInitialFloat(sig);
      if (rawOverride !== undefined) {
        if (isTypedSignalValue(rawOverride) && rawOverride.kind === 'float32') {
          if (
            typeof rawOverride.value === 'number' &&
            Number.isFinite(rawOverride.value) &&
            Number.isFinite(Math.fround(rawOverride.value))
          ) {
            f32 = Math.fround(rawOverride.value);
          }
        } else if (typeof rawOverride === 'string') {
          const parsed = parseFloat32Input(rawOverride);
          if (parsed.ok) f32 = parsed.value;
        } else if (
          typeof rawOverride === 'number' &&
          Number.isFinite(rawOverride) &&
          Number.isFinite(Math.fround(rawOverride))
        ) {
          f32 = Math.fround(rawOverride);
        }
      }
      packScalarBits(
        bytes,
        frame.frameOffset,
        sig.startBit,
        32,
        sig.bigEndian,
        BigInt(float32ToBits(f32)),
      );
      continue;
    }
    if (kind === 'uint8_n') {
      const expectedBytes = Math.floor(sig.bitLength / 8);
      const byteStart = frame.frameOffset + Math.floor(sig.startBit / 8);
      let hexText = defaultSignalBytesHex(sig);
      if (rawOverride !== undefined) {
        if (isTypedSignalValue(rawOverride) && rawOverride.kind === 'uint8_n') {
          hexText = rawOverride.value;
        } else if (typeof rawOverride === 'string') {
          hexText = rawOverride;
        }
      }
      const parsed = parseHexPayload(hexText);
      const fallbackParsed = parseHexPayload(defaultSignalBytesHex(sig));
      const src =
        parsed.ok && parsed.bytes.length === expectedBytes
          ? parsed.bytes
          : fallbackParsed.ok && fallbackParsed.bytes.length === expectedBytes
            ? fallbackParsed.bytes
            : Array.from({ length: expectedBytes }, () => 0);
      for (let i = 0; i < expectedBytes && byteStart + i < wireLen; i++) {
        bytes[byteStart + i] = src[i]! & 0xff;
      }
      continue;
    }
    if (kind === 'boolean') {
      let flag = sig.initialValue !== 0;
      if (rawOverride !== undefined) {
        if (isTypedSignalValue(rawOverride) && rawOverride.kind === 'boolean') {
          flag = rawOverride.value;
        } else if (typeof rawOverride === 'boolean') {
          flag = rawOverride;
        } else if (typeof rawOverride === 'number') {
          flag = rawOverride !== 0;
        }
      }
      const width = scalarBitWidth(kind, sig.bitLength);
      packScalarBits(bytes, frame.frameOffset, sig.startBit, width, sig.bigEndian, flag ? 1n : 0n);
      continue;
    }
    let intVal = Number.isSafeInteger(sig.initialValue) ? sig.initialValue : 0;
    if (rawOverride !== undefined) {
      const candidate =
        isTypedSignalValue(rawOverride) && rawOverride.kind === 'integer'
          ? rawOverride.value
          : typeof rawOverride === 'number' || typeof rawOverride === 'string'
            ? rawOverride
            : null;
      if (candidate !== null) {
        const bounds = getSafeIntegerBounds(sig);
        const parsed = parseSafeIntegerInput(candidate, bounds.min, bounds.max);
        if (parsed.ok) {
          intVal = parsed.value;
        }
      }
    }
    const width = scalarBitWidth(kind, sig.bitLength);
    const mask = width === 64 ? 0xffffffffffffffffn : (1n << BigInt(width)) - 1n;
    const encoded = BigInt.asUintN(64, BigInt(intVal)) & mask;
    packScalarBits(bytes, frame.frameOffset, sig.startBit, width, sig.bigEndian, encoded);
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
  overrides: Record<string, SignalOverrideValue>,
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
  if (sessionId === 0x02) return t('editor.testbench.sessionProgramming');
  if (sessionId === 0x03) return t('editor.testbench.sessionExtended');
  return t('editor.testbench.sessionOther', {
    code: `0x${sessionId.toString(16).toUpperCase().padStart(2, '0')}`,
  });
}

export function TestbenchView({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const { store: navMemory, projectKey: navProjectKey } = useViewNavigationMemory();
  const canPanelId = useId();
  const traceDecodeIdPrefix = useId();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const traceTableWrapRef = useRef<HTMLDivElement | null>(null);
  const projectIdentity = useMemo(
    () =>
      resolveTestbenchProjectIdentity({
        capabilities: c.capabilities,
        memberProjectPath: c.memberProjectPath,
        projection: c.projection,
        workspace: c.workspace,
      }),
    [c.capabilities, c.memberProjectPath, c.projection, c.workspace],
  );
  const snapshot = c.testbenchSnapshot;
  const capture = `${projectIdentity.projectKey}|${projectIdentity.workspaceEpoch ?? ''}|${c.testbenchBuildGeneration ?? 0}|${c.testbenchBuildFingerprint ?? ''}|${snapshot?.sessionId ?? ''}|${c.testbenchClearedBeforeId}`;
  const [initialViewMemory] = useState(() => {
    const saved = navMemory.getTestbench(navProjectKey);
    return saved && saved.captureScope === capture ? saved : null;
  });
  const traceScrollTopRef = useRef<number>(initialViewMemory?.traceScrollTop ?? 0);
  const [stageContentWidth, setStageContentWidth] = useState<number | null>(null);
  const [compactPane, setCompactPane] = useState<CompactPane>(() =>
    !c.testbenchFocus?.canSignal && !c.testbenchFocus?.udsTab && c.testbenchFocus?.monitorTab
      ? 'monitor'
      : 'stimulus',
  );
  const {
    collapsed: canCollapsed,
    setExpanded: setCanExpanded,
    toggle: toggleCanCollapsed,
  } = usePersistedCollapse(TESTBENCH_CAN_PANEL_EXPANDED_KEY, true);
  const linPrefillSeqRef = useRef(0);
  const focusRequestSeqRef = useRef(0);
  const handledFocusSeqRef = useRef(0);
  const focusedHandoffKeyRef = useRef<string | null>(null);
  const [pendingFocusRequest, setPendingFocusRequest] = useState<{
    kind: 'uds-unlock' | 'lin-prefill' | 'monitor-summary';
    udsTab?: UdsConsoleTab;
    monitorTab?: MonitorTab;
    seq: number;
  } | null>(null);
  const [activeCanHandoff, setActiveCanHandoff] = useState<{
    requestId: number;
    handoff: TestbenchCanSignalHandoff;
  } | null>(() =>
    c.testbenchFocus?.canSignal
      ? {
          requestId: c.testbenchFocus.requestId ?? 0,
          handoff: c.testbenchFocus.canSignal,
        }
      : null,
  );
  const [pulsedSignalId, setPulsedSignalId] = useState<string | null>(null);
  const [sentHandoffWatermark, setSentHandoffWatermark] = useState<{
    captureScope: string;
    frameId: string;
    channelId: number;
    canId: number;
    extended: boolean;
    afterTraceId: number;
  } | null>(null);
  const [highlightedTraceId, setHighlightedTraceId] = useState<number | null>(null);
  const [pendingScrollTraceSeq, setPendingScrollTraceSeq] = useState<{
    traceId: number;
    seq: number;
  } | null>(null);
  const [stimulusMode, setStimulusMode] = useState<StimulusMode>('configured');
  const [selectedFrameId, setSelectedFrameId] = useState<string>('');
  const [signalDrafts, setSignalDrafts] = useState<Record<string, SignalDraftValue>>({});
  const [activeSignalId, setActiveSignalId] = useState<string | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState<boolean>(false);
  const [previewCopied, setPreviewCopied] = useState<boolean>(false);
  const [rawChannelId, setRawChannelId] = useState<string>('0');
  const [rawFormat, setRawFormat] = useState<'standard' | 'extended'>('standard');
  const [rawFd, setRawFd] = useState<'classic' | 'fd'>('classic');
  const [rawCanIdText, setRawCanIdText] = useState<string>('0x320');
  const [rawPayloadText, setRawPayloadText] = useState<string>('78 56 34 12');
  const [udsConsoleTab, setUdsConsoleTab] = useState<UdsConsoleTab>(
    () => c.testbenchFocus?.udsTab ?? (c.testbenchSelectedDid ? 'did' : 'session'),
  );
  const [nvResetConfirmOpen, setNvResetConfirmOpen] = useState<boolean>(false);
  const [monitorTab, setMonitorTab] = useState<MonitorTab>(
    () => c.testbenchFocus?.monitorTab ?? initialViewMemory?.monitorTab ?? 'traces',
  );
  const [appliedTestbenchFocus, setAppliedTestbenchFocus] = useState(c.testbenchFocus ?? null);
  const [localDidTarget, setLocalDidTarget] = useState<TestbenchDidTargetContext | null>(() =>
    c.testbenchFocus?.didHex
      ? {
          didHex: c.testbenchFocus.didHex,
          didNumeric: c.testbenchFocus.didNumeric ?? null,
          didName: c.testbenchFocus.didName ?? null,
          expectedByteLength: c.testbenchFocus.expectedByteLength ?? null,
          buildVersion: c.testbenchFocus.buildVersion ?? null,
        }
      : (c.testbenchSelectedDid ?? null),
  );
  const [currentId, setCurrentId] = useState<number | null>(
    () => initialViewMemory?.currentId ?? null,
  );
  const [referenceId, setReferenceId] = useState<number | null>(
    () => initialViewMemory?.referenceId ?? null,
  );
  const [traceFilter, setTraceFilter] = useState<string>(
    () => initialViewMemory?.traceFilter ?? 'ALL',
  );
  const [expandedTraceState, setExpandedTraceState] = useState<ExpandedTraceState>(() => ({
    scope: capture,
    ids: initialViewMemory ? [...initialViewMemory.expandedTraceIds] : [],
  }));
  const [jumpError, setJumpError] = useState<{
    scope: string;
    surface: 'trace-decode' | 'trace-table' | 'signals-table';
    traceId?: number | null;
    message: string;
  } | null>(null);
  const [selectedStimulusBus, setSelectedStimulusBus] = useState<string>('');
  const [linPrefill, setLinPrefill] = useState<LinPrefillRequest | null>(null);
  const [expandedLinTraceIds, setExpandedLinTraceIds] = useState<Record<number, boolean>>({});

  if ((c.testbenchFocus ?? null) !== appliedTestbenchFocus) {
    const incoming = c.testbenchFocus ?? null;
    setAppliedTestbenchFocus(incoming);
    if (incoming) {
      if (incoming.canSignal) {
        setActiveCanHandoff({
          requestId: incoming.requestId ?? 0,
          handoff: incoming.canSignal,
        });
        setMonitorTab(incoming.monitorTab ?? 'traces');
        setCompactPane('stimulus');
        setSelectedStimulusBus('can');
        setStimulusMode('configured');
        setSentHandoffWatermark(null);
        setHighlightedTraceId(null);
      } else {
        if (incoming.udsTab) setUdsConsoleTab(incoming.udsTab);
        if (incoming.monitorTab) setMonitorTab(incoming.monitorTab);
        if (incoming.udsTab) {
          setCompactPane('stimulus');
        } else if (incoming.monitorTab) {
          setCompactPane('monitor');
        }
        if (incoming.didHex) {
          setLocalDidTarget({
            didHex: incoming.didHex,
            didNumeric: incoming.didNumeric ?? null,
            didName: incoming.didName ?? null,
            expectedByteLength: incoming.expectedByteLength ?? null,
            buildVersion: incoming.buildVersion ?? null,
          });
        }
      }
    }
  }

  useEffect(() => {
    if (activeCanHandoff && canCollapsed) {
      setCanExpanded(true);
    }
  }, [activeCanHandoff, canCollapsed, setCanExpanded]);

  const hasWorkspace = Boolean(c.workspace);
  useEffect(() => {
    const el = stageRef.current;
    if (!hasWorkspace || !el) return;
    const applyWidth = (raw: number) => {
      if (!Number.isFinite(raw) || raw <= 0) return;
      const next = Math.floor(raw);
      if (next <= 0) return;
      setStageContentWidth((prev) => (prev === next ? prev : next));
    };
    applyWidth(readStageContentWidth(el));
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const inlineSize =
        Array.isArray(entry.contentBoxSize) && entry.contentBoxSize[0]
          ? entry.contentBoxSize[0].inlineSize
          : entry.contentRect.width;
      applyWidth(inlineSize > 0 ? inlineSize : readStageContentWidth(el));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasWorkspace]);

  const isCompactLayout =
    stageContentWidth !== null && stageContentWidth < TESTBENCH_DUAL_MIN_WIDTH_PX;

  useEffect(() => {
    if (!pendingFocusRequest || pendingFocusRequest.seq === handledFocusSeqRef.current) return;
    const stage = stageRef.current;
    if (!stage) return;
    handledFocusSeqRef.current = pendingFocusRequest.seq;

    const focusAndReveal = (
      focusTarget: HTMLElement | null,
      scrollTarget: HTMLElement | null = focusTarget,
    ) => {
      if (scrollTarget && typeof scrollTarget.scrollIntoView === 'function') {
        scrollTarget.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      }
      if (focusTarget && typeof focusTarget.focus === 'function') {
        focusTarget.focus();
      }
    };

    if (pendingFocusRequest.kind === 'uds-unlock') {
      const targetTab = pendingFocusRequest.udsTab ?? 'session';
      const secCard = stage.querySelector<HTMLElement>('[data-testid="tb-uds-security-card"]');
      const sessionPanel = stage.querySelector<HTMLElement>('[data-testid="tb-uds-panel-session"]');
      const seedBtn = stage.querySelector<HTMLButtonElement>('[data-testid="tb-uds-27-seed"]');
      const keyInput = stage.querySelector<HTMLElement>('[data-testid="tb-uds-27-key-input"]');
      const tabBtn = stage.querySelector<HTMLElement>(`[data-testid="tb-uds-tab-${targetTab}"]`);
      const focusTarget = (seedBtn && !seedBtn.disabled ? seedBtn : null) ?? keyInput ?? tabBtn;
      focusAndReveal(focusTarget, secCard ?? sessionPanel ?? focusTarget);
    } else if (pendingFocusRequest.kind === 'lin-prefill') {
      const responseEditor = stage.querySelector<HTMLElement>(
        '[data-testid="tb-lin-response-editor"]',
      );
      const payloadInput = stage.querySelector<HTMLElement>('[data-testid="tb-lin-payload-input"]');
      const stimulusPanel = stage.querySelector<HTMLElement>(
        '[data-testid="tb-lin-stimulus-panel"]',
      );
      const fallbackToggle = stage.querySelector<HTMLElement>('[data-testid="tb-can-toggle"]');
      focusAndReveal(
        payloadInput ?? fallbackToggle,
        responseEditor ?? stimulusPanel ?? payloadInput,
      );
    } else if (pendingFocusRequest.kind === 'monitor-summary') {
      const targetMonitorTab = pendingFocusRequest.monitorTab ?? 'traces';
      const tabBtn = stage.querySelector<HTMLElement>(`[data-testid="tb-tab-${targetMonitorTab}"]`);
      const compactMonitorTab = stage.querySelector<HTMLElement>(
        '[data-testid="tb-compact-tab-monitor"]',
      );
      const focusTarget = tabBtn ?? compactMonitorTab;
      focusAndReveal(focusTarget, focusTarget);
    }
  }, [pendingFocusRequest]);

  const incomingTestbenchFocus = c.testbenchFocus ?? null;
  const clearTestbenchFocus = c.setTestbenchFocus;
  useEffect(() => {
    if (incomingTestbenchFocus && typeof clearTestbenchFocus === 'function') {
      clearTestbenchFocus(null);
    }
  }, [incomingTestbenchFocus, clearTestbenchFocus]);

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
  const { scalingBySignal, signalsByPath, frameMetaByFrame, iSignalPathByMappingPath } =
    useDbcExtractMeta(c.native, c.projection, { initialDelayMs: 0 });
  const comm = useMemo(
    () =>
      buildCommunicationModel(
        c.projection,
        c.integrationInspection,
        c.changes,
        marks,
        c.savedValues,
        scalingBySignal,
        frameMetaByFrame,
        iSignalPathByMappingPath,
      ),
    [
      c.projection,
      c.integrationInspection,
      c.changes,
      marks,
      c.savedValues,
      scalingBySignal,
      frameMetaByFrame,
      iSignalPathByMappingPath,
    ],
  );

  const catalog = snapshot?.catalog ?? null;
  const channels = useMemo(() => catalog?.channels ?? [], [catalog]);
  const linChannels = useMemo(() => catalog?.linChannels ?? [], [catalog]);
  const linChannelStates = useMemo(() => snapshot?.linChannels ?? [], [snapshot?.linChannels]);
  const activeStimulusBus = useMemo(() => {
    if (selectedStimulusBus === 'can' && (channels.length > 0 || linChannels.length === 0)) {
      return 'can';
    }
    if (
      selectedStimulusBus.startsWith('lin:') &&
      linChannels.some((ch) => `lin:${ch.channelKey}` === selectedStimulusBus)
    ) {
      return selectedStimulusBus;
    }
    if (channels.length > 0) return 'can';
    if (linChannels.length > 0) return `lin:${linChannels[0]!.channelKey}`;
    return 'can';
  }, [selectedStimulusBus, channels, linChannels]);
  const activeLinChannel = useMemo(() => {
    if (!activeStimulusBus.startsWith('lin:')) return null;
    const key = activeStimulusBus.slice(4);
    return linChannels.find((ch) => ch.channelKey === key) ?? null;
  }, [activeStimulusBus, linChannels]);
  const activeLinChannelState = useMemo(() => {
    if (!activeLinChannel) return null;
    return (
      linChannelStates.find(
        (st) =>
          st.channelKey === activeLinChannel.channelKey ||
          st.linChannelId === activeLinChannel.linChannelId,
      ) ?? null
    );
  }, [activeLinChannel, linChannelStates]);
  const rxFrames = useMemo(
    () => (catalog?.frames ?? []).filter((f) => f.direction === 'rx'),
    [catalog],
  );
  const objectPathById = useMemo(() => {
    const map = new Map<string, string>();
    for (const obj of c.projection?.objects ?? []) {
      map.set(obj.objectId, obj.path);
    }
    return map;
  }, [c.projection]);
  const catalogFrameById = useMemo(() => {
    const map = new Map<string, TestbenchFrame>();
    for (const frame of catalog?.frames ?? []) {
      map.set(frame.id, frame);
      if (frame.canIfPdu) map.set(frame.canIfPdu, frame);
    }
    return map;
  }, [catalog]);
  const catalogSignalById = useMemo(() => {
    const map = new Map<string, TestbenchSignal>();
    for (const frame of catalog?.frames ?? []) {
      for (const sig of frame.signals) {
        map.set(sig.id, sig);
        map.set(sig.name, sig);
      }
    }
    return map;
  }, [catalog]);

  const hasUnappliedDrafts = Boolean(c.unapplied || c.changes.length > 0 || c.integrationUnapplied);
  const needsProjectSave = projectNeedsSave(c) || snapshot?.staleReason === 'unsaved_changes';
  const effectiveUnsaved = hasUnappliedDrafts || needsProjectSave;
  const externalChangedFiles = useMemo(
    () => snapshot?.externalChanges ?? [],
    [snapshot?.externalChanges],
  );
  const hasExternalChanges =
    snapshot?.staleReason === 'external_changes' || externalChangedFiles.length > 0;
  const backendStale = snapshot?.freshness === 'stale';
  const isStale = effectiveUnsaved || hasExternalChanges || backendStale;
  const isRunning = snapshot?.state === 'running';
  const isFresh = snapshot?.freshness === 'fresh' && !effectiveUnsaved && !hasExternalChanges;
  const canInteract = isRunning && isFresh && !c.busy;
  const nativeBlocked = Boolean(c.executionReason) || !c.capabilities?.nativeExecution;
  const appNotInitialized = Boolean(c.workspace && !c.workspace.applicationInitialized);

  const handoffResolution = useMemo(() => {
    if (!activeCanHandoff) return null;
    return resolveTestbenchHandoff({
      handoff: activeCanHandoff.handoff,
      currentProject: projectIdentity,
      hasUnappliedDrafts,
      needsSave: needsProjectSave,
      hasExternalChanges,
      appNotInitialized,
      snapshot,
      canInteract,
    });
  }, [
    activeCanHandoff,
    projectIdentity,
    hasUnappliedDrafts,
    needsProjectSave,
    hasExternalChanges,
    appNotInitialized,
    snapshot,
    canInteract,
  ]);

  const resolvedHandoffFrame =
    handoffResolution?.status === 'resolved' ? handoffResolution.frame : null;
  const resolvedHandoffSignal =
    handoffResolution?.status === 'resolved' ? handoffResolution.signal : null;

  const activeFrame = useMemo(() => {
    if (activeCanHandoff) {
      return resolvedHandoffFrame;
    }
    if (!rxFrames.length) return null;
    return rxFrames.find((f) => f.id === selectedFrameId) ?? rxFrames[0]!;
  }, [activeCanHandoff, resolvedHandoffFrame, rxFrames, selectedFrameId]);

  const sameBuildMetadataBySignalId = useMemo(() => {
    const map = new Map<string, SameBuildSignalMetadata>();
    const signalFrameById = new Map<string, TestbenchFrame>();
    for (const frame of catalog?.frames ?? []) {
      for (const sig of frame.signals) {
        const entry: SameBuildSignalMetadata = { catalogSignal: sig };
        map.set(sig.id, entry);
        signalFrameById.set(sig.id, frame);
        if (sig.comSignalPath && sig.comSignalPath !== sig.id) {
          map.set(sig.comSignalPath, entry);
          signalFrameById.set(sig.comSignalPath, frame);
        }
      }
    }
    // Enrich with Extract DBC metadata (`valueDescriptions` + fallback scaling) ONLY when
    // the current projection belongs to the same clean build, maps unambiguously to the exact
    // canonical `comSignalPath`, and proves a canonical `<I-SIGNAL>` path in `signalsByPath`
    // (never falling back to short signal names across channels).
    if (isFresh && comm.frames.length > 0 && signalsByPath.size > 0) {
      const candidatesBySignalKey = new Map<
        string,
        { iSignalPath: string | null; stagedOrModified: boolean }[]
      >();
      for (const frame of comm.frames) {
        const frameCanIfPath = frame.objectId ? objectPathById.get(frame.objectId) : null;
        for (const sig of frame.signals) {
          const sigKey =
            sig.comSignalPath ?? (sig.objectId ? objectPathById.get(sig.objectId) : null);
          if (!sigKey || !map.has(sigKey)) continue;
          const catFrame = signalFrameById.get(sigKey);
          if (
            catFrame &&
            frameCanIfPath &&
            catFrame.canIfPdu &&
            catFrame.canIfPdu !== frameCanIfPath &&
            catFrame.id !== frameCanIfPath
          ) {
            continue;
          }
          let list = candidatesBySignalKey.get(sigKey);
          if (!list) candidatesBySignalKey.set(sigKey, (list = []));
          list.push({
            iSignalPath: sig.iSignalPath,
            stagedOrModified: Boolean(sig.staged || sig.modified),
          });
        }
      }
      for (const [sigKey, candidates] of candidatesBySignalKey.entries()) {
        if (candidates.length !== 1) continue;
        const only = candidates[0]!;
        if (only.stagedOrModified) continue;
        if (!only.iSignalPath || !only.iSignalPath.startsWith('/')) continue;
        const exactMeta = signalsByPath.get(only.iSignalPath);
        if (!exactMeta) continue;
        const existing = map.get(sigKey);
        if (!existing) continue;
        const enriched: SameBuildSignalMetadata = {
          ...existing,
          commScalingMeta: exactMeta,
          valueDescriptions:
            exactMeta.valueDescriptions && exactMeta.valueDescriptions.length > 0
              ? exactMeta.valueDescriptions
              : (existing.valueDescriptions ?? null),
        };
        map.set(sigKey, enriched);
        const catId = existing.catalogSignal?.id;
        if (catId && catId !== sigKey) {
          map.set(catId, enriched);
        }
      }
    }
    return map;
  }, [catalog, isFresh, comm.frames, objectPathById, signalsByPath]);
  // Configuration validation errors stay cleanly separated from transient build/tool failures
  // and external disk modifications so recovery actions are never locked out.
  const configErrorCount = useMemo(() => {
    const diagErrors = (c.diagnostics ?? []).filter((issue) => issue.severity === 'error').length;
    const wsErrors = (c.issues ?? []).filter((issue) => issue.severity === 'error').length;
    const planErrors = (c.integrationIssues ?? []).filter(
      (issue) => issue.category !== 'tool' && issue.code !== 'SOURCE_CHANGED',
    ).length;
    return diagErrors + wsErrors + planErrors;
  }, [c.diagnostics, c.issues, c.integrationIssues]);
  const canBuild =
    !c.busy &&
    !nativeBlocked &&
    !appNotInitialized &&
    configErrorCount === 0 &&
    Boolean(c.workspace?.integrationCandidate) &&
    (hasExternalChanges || !effectiveUnsaved);
  const canStart = !c.busy && isFresh && !isRunning && !nativeBlocked;
  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : undefined;
  const buildDisabledReason = canBuild
    ? undefined
    : c.busy
      ? t('shell.busy', { operation: text(c.busy) })
      : nativeBlocked
        ? t('editor.testbench.envUnavailable', {
            reason: c.executionReason ? text(c.executionReason) : t('shell.app.noNativeExecution'),
          })
        : appNotInitialized
          ? t('editor.testbench.appInitRequired')
          : effectiveUnsaved
            ? t('editor.testbench.bannerUnsaved')
            : configErrorCount > 0
              ? t('editor.testbench.blockingErrors', { count: configErrorCount })
              : t('shell.reason.noSlots');
  const startDisabledReason = canStart
    ? undefined
    : c.busy
      ? t('shell.busy', { operation: text(c.busy) })
      : nativeBlocked
        ? t('editor.testbench.envUnavailable', {
            reason: c.executionReason ? text(c.executionReason) : t('shell.app.noNativeExecution'),
          })
        : hasExternalChanges
          ? t('editor.testbench.externalChangesStartBlocked')
          : effectiveUnsaved
            ? t('editor.testbench.bannerUnsaved')
            : backendStale
              ? t('editor.testbench.bannerStale')
              : !isFresh
                ? t('editor.testbench.bannerNotBuilt')
                : t('editor.testbench.bannerRunning');
  const externalDiffFiles: SaveDiffFile[] = useMemo(
    () =>
      (c.testbenchExternalDiff?.changedFiles ?? []).map((item) => ({
        path: item.path,
        changed: true,
        before: item.before,
        after: item.after,
      })),
    [c.testbenchExternalDiff],
  );
  const processExitedError: Text | null =
    !isRunning && snapshot?.unexpectedExit
      ? errorText(snapshot.unexpectedExit.error)
      : isProcessExitedTestbenchError(c.testbenchError)
        ? c.testbenchError
        : null;
  // Decouple process exit honesty from external-change / unsaved freshness banners so real
  // crash diagnostics are never masked when disk or in-memory edits also occurred.
  const processExitedActive = Boolean(processExitedError && !isRunning);
  const interactDisabledReason = canInteract
    ? undefined
    : c.busy
      ? busyReason
      : processExitedActive
        ? t('editor.testbench.processExitedTitle')
        : !isRunning
          ? t('editor.testbench.didReadDisabledNotRunning')
          : hasExternalChanges
            ? t('editor.testbench.externalChangesStartBlocked')
            : effectiveUnsaved
              ? t('editor.testbench.bannerUnsaved')
              : t('editor.testbench.bannerStale');
  const runtimeErrorActive = isRuntimeTestbenchError(c.testbenchError, isRunning);

  const unfilteredTraces = useMemo(
    () => (snapshot?.traces ?? []).filter((tr) => tr.id > c.testbenchClearedBeforeId),
    [snapshot?.traces, c.testbenchClearedBeforeId],
  );

  const visibleTraces = useMemo(() => {
    const reversed = [...unfilteredTraces].reverse();
    return reversed.filter((tr) => {
      if (traceFilter === 'ALL') return true;
      if (traceFilter === 'LIN') return tr.kind === 'lin';
      if (traceFilter.startsWith('lin:')) {
        const key = traceFilter.slice(4);
        return tr.kind === 'lin' && tr.lin?.channelKey === key;
      }
      if (traceFilter === 'UDS') {
        return (
          tr.kind === 'uds_request' || tr.kind === 'uds_positive' || tr.kind === 'uds_negative'
        );
      }
      if (traceFilter === 'NM') return Boolean(tr.isNm || tr.kind === 'nm');
      if (traceFilter === 'GW') return tr.kind === 'gateway';
      return tr.kind !== 'lin' && tr.channelName === traceFilter;
    });
  }, [unfilteredTraces, traceFilter]);
  // Filtering is reversible. Only a new capture or removal from the underlying buffer expires cursors or expanded rows.
  const [cursorCapture, setCursorCapture] = useState(capture);
  if (cursorCapture !== capture) setCursorCapture(capture);
  if (
    currentId !== null &&
    (cursorCapture !== capture || !unfilteredTraces.some((tr) => tr.id === currentId))
  )
    setCurrentId(null);
  if (
    referenceId !== null &&
    (cursorCapture !== capture || !unfilteredTraces.some((tr) => tr.id === referenceId))
  )
    setReferenceId(null);
  const reconciledExpanded = reconcileExpandedTraceIds(
    expandedTraceState,
    capture,
    unfilteredTraces,
  );
  if (reconciledExpanded !== expandedTraceState) {
    setExpandedTraceState(reconciledExpanded);
  }
  const expandedTraceIdSet = useMemo(
    () => new Set(reconciledExpanded.ids),
    [reconciledExpanded.ids],
  );
  if (jumpError && jumpError.scope !== capture) {
    setJumpError(null);
  }
  if (sentHandoffWatermark && sentHandoffWatermark.captureScope !== capture) {
    setSentHandoffWatermark(null);
  }
  const lastSentHandoffTrace = useMemo(() => {
    if (!sentHandoffWatermark || sentHandoffWatermark.captureScope !== capture) return null;
    for (let i = unfilteredTraces.length - 1; i >= 0; i -= 1) {
      const tr = unfilteredTraces[i]!;
      if (tr.id <= sentHandoffWatermark.afterTraceId) break;
      if (tr.kind !== 'can' && tr.kind !== 'reject') continue;
      if (tr.direction.trim().toUpperCase() !== 'RX') continue;
      const matchesFrame =
        tr.frameId === sentHandoffWatermark.frameId ||
        (tr.canId === sentHandoffWatermark.canId &&
          tr.channelId === sentHandoffWatermark.channelId &&
          tr.extended === sentHandoffWatermark.extended);
      if (matchesFrame) return tr;
    }
    return null;
  }, [sentHandoffWatermark, capture, unfilteredTraces]);

  const resolvedHandoffFocusKey =
    activeCanHandoff && resolvedHandoffFrame && resolvedHandoffSignal
      ? `${activeCanHandoff.requestId}:${resolvedHandoffFrame.id}:${resolvedHandoffSignal.id}:${c.testbenchBuildGeneration ?? 0}`
      : null;

  useEffect(() => {
    if (!resolvedHandoffFocusKey || !resolvedHandoffSignal) return;
    if (focusedHandoffKeyRef.current === resolvedHandoffFocusKey) return;
    focusedHandoffKeyRef.current = resolvedHandoffFocusKey;
    const stage = stageRef.current;
    if (!stage) return;
    const items = Array.from(
      stage.querySelectorAll<HTMLElement>('.tb-signal-item[data-signal-id]'),
    );
    const targetItem = items.find(
      (el) => el.getAttribute('data-signal-id') === resolvedHandoffSignal.id,
    );
    if (!targetItem) return;
    if (typeof targetItem.scrollIntoView === 'function') {
      targetItem.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
    const focusControl =
      targetItem.querySelector<HTMLElement>('input:not([type="range"]), button:not(:disabled)') ??
      targetItem.querySelector<HTMLElement>('input, button');
    if (focusControl && typeof focusControl.focus === 'function') {
      focusControl.focus();
    }
    const timer = window.setTimeout(() => {
      setPulsedSignalId((prev) => (prev === resolvedHandoffSignal.id ? null : prev));
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [resolvedHandoffFocusKey, resolvedHandoffSignal]);

  const [lastPulsedFocusKey, setLastPulsedFocusKey] = useState<string | null>(null);
  if (resolvedHandoffFocusKey && resolvedHandoffFocusKey !== lastPulsedFocusKey) {
    setLastPulsedFocusKey(resolvedHandoffFocusKey);
    if (resolvedHandoffFrame) setSelectedFrameId(resolvedHandoffFrame.id);
    if (resolvedHandoffSignal) {
      setActiveSignalId(resolvedHandoffSignal.id);
      setPulsedSignalId(resolvedHandoffSignal.id);
    }
  } else if (!resolvedHandoffFocusKey && lastPulsedFocusKey !== null) {
    setLastPulsedFocusKey(null);
  }

  useLayoutEffect(() => {
    const wrap = traceTableWrapRef.current;
    if (!wrap || !initialViewMemory || initialViewMemory.traceScrollTop <= 0) return;
    wrap.scrollTop = initialViewMemory.traceScrollTop;
  }, [initialViewMemory]);

  useEffect(() => {
    if (!pendingScrollTraceSeq) return;
    const wrap = traceTableWrapRef.current;
    if (!wrap) return;
    const row = Array.from(wrap.querySelectorAll<HTMLElement>('tbody tr[data-trace-id]')).find(
      (el) => Number(el.getAttribute('data-trace-id')) === pendingScrollTraceSeq.traceId,
    );
    if (row && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }, [pendingScrollTraceSeq, monitorTab, compactPane]);

  useEffect(() => {
    if (!c.workspace) return;
    navMemory.setTestbench(navProjectKey, {
      captureScope: capture,
      expandedTraceIds: reconciledExpanded.ids,
      referenceId,
      currentId,
      traceFilter,
      traceScrollTop: traceScrollTopRef.current,
      monitorTab,
    });
  }, [
    c.workspace,
    navMemory,
    navProjectKey,
    capture,
    reconciledExpanded.ids,
    referenceId,
    currentId,
    traceFilter,
    monitorTab,
  ]);

  const current =
    currentId === null ? visibleTraces[0] : visibleTraces.find((tr) => tr.id === currentId);
  const reference = visibleTraces.find((tr) => tr.id === referenceId);

  const signalRows: DecodedSignalValue[] = useMemo(() => snapshot?.signals ?? [], [snapshot]);

  const encodedPayload = useMemo(() => {
    if (!activeFrame) return { bytes: [] as number[], hex: '-' };
    return computeEncodedPayload(activeFrame, signalDrafts);
  }, [activeFrame, signalDrafts]);
  const encodedPreview = encodedPayload.hex;

  const signalValidation = useMemo(() => {
    const errors: Record<string, string | null> = {};
    const byteCounts: Record<string, number | null> = {};
    const floatHex: Record<string, string | null> = {};
    let hasError = false;
    if (activeFrame) {
      for (const sig of activeFrame.signals) {
        const kind = effectiveSignalKind(sig);
        const draft = signalDrafts[sig.id] ?? defaultSignalDraft(sig);
        if (kind === 'float32') {
          const parsed = parseFloat32Input(String(draft));
          if (!parsed.ok) {
            errors[sig.id] = t('editor.testbench.signalFloatInvalid');
            floatHex[sig.id] = null;
            hasError = true;
          } else {
            errors[sig.id] = null;
            floatHex[sig.id] = parsed.hex;
          }
        } else if (kind === 'uint8_n') {
          const expectedBytes = Math.floor(sig.bitLength / 8);
          const parsed = parseHexPayload(String(draft));
          if (!parsed.ok) {
            byteCounts[sig.id] = null;
            errors[sig.id] =
              parsed.kind === 'odd_digits'
                ? t('editor.testbench.signalBytesOddDigits', { token: parsed.token })
                : t('editor.testbench.signalBytesInvalidHex', { token: parsed.token });
            hasError = true;
          } else {
            byteCounts[sig.id] = parsed.bytes.length;
            if (parsed.bytes.length !== expectedBytes) {
              errors[sig.id] = t('editor.testbench.signalBytesLengthMismatch', {
                expected: expectedBytes,
                actual: parsed.bytes.length,
              });
              hasError = true;
            } else {
              errors[sig.id] = null;
            }
          }
        } else if (kind === 'integer') {
          const bounds = getSafeIntegerBounds(sig);
          const parsed = parseSafeIntegerInput(
            typeof draft === 'boolean' ? (draft ? 1 : 0) : draft,
            bounds.min,
            bounds.max,
          );
          if (!parsed.ok) {
            if (parsed.reason === 'unsafe_integer') {
              errors[sig.id] = t('editor.testbench.signalIntUnsafePrecision', {
                min: parsed.minSafe,
                max: parsed.maxSafe,
              });
            } else if (parsed.reason === 'out_of_range') {
              errors[sig.id] = t('editor.testbench.signalIntOutOfRange', {
                min: parsed.min,
                max: parsed.max,
              });
            } else {
              errors[sig.id] = t('editor.testbench.signalIntInvalid');
            }
            hasError = true;
          } else {
            errors[sig.id] = null;
          }
        } else {
          errors[sig.id] = null;
        }
      }
    }
    return { errors, byteCounts, floatHex, hasError };
  }, [activeFrame, signalDrafts, t]);
  const canSendConfigured =
    canInteract &&
    Boolean(activeFrame) &&
    !signalValidation.hasError &&
    (!activeCanHandoff || handoffResolution?.status === 'resolved');

  const activeSignal = useMemo(() => {
    if (!activeFrame || !activeFrame.signals.length) return null;
    if (activeSignalId) {
      const matched = activeFrame.signals.find((sig) => sig.id === activeSignalId);
      if (matched) return matched;
    }
    if (resolvedHandoffSignal) {
      const matchedHandoff = activeFrame.signals.find((sig) => sig.id === resolvedHandoffSignal.id);
      if (matchedHandoff) return matchedHandoff;
    }
    return activeFrame.signals.length === 1 ? activeFrame.signals[0]! : null;
  }, [activeFrame, activeSignalId, resolvedHandoffSignal]);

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
  const canSendRaw =
    canInteract && selectedRawChannel !== null && parsedRawCanId !== null && !rawPayloadError;

  const handleCopyEncodedPreview = () => {
    if (!encodedPayload.bytes.length) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(encodedPreview).catch(() => {});
    }
    setPreviewCopied(true);
    window.setTimeout(() => setPreviewCopied(false), 1500);
  };

  const toggleTraceExpanded = (traceId: number) => {
    setExpandedTraceState((prev) => {
      const base = prev.scope === capture ? prev : { scope: capture, ids: [] };
      const exists = base.ids.includes(traceId);
      const nextIds = exists ? base.ids.filter((id) => id !== traceId) : [...base.ids, traceId];
      return { scope: capture, ids: nextIds };
    });
  };

  const handleReturnToCommHandoff = () => {
    if (!activeCanHandoff) return;
    const ret = activeCanHandoff.handoff.returnCommFocus;
    if (typeof c.focusCommunication === 'function') {
      c.focusCommunication(ret);
    } else {
      c.setCommFocus(ret);
      c.openDocument({ kind: 'communication' });
    }
  };

  const handleViewSentHandoffTrace = () => {
    if (!lastSentHandoffTrace) return;
    setMonitorTab('traces');
    if (traceFilter !== 'ALL' && !visibleTraces.some((tr) => tr.id === lastSentHandoffTrace.id)) {
      setTraceFilter('ALL');
    }
    setCompactPane('monitor');
    setHighlightedTraceId(lastSentHandoffTrace.id);
    setPendingScrollTraceSeq({
      traceId: lastSentHandoffTrace.id,
      seq: ++focusRequestSeqRef.current,
    });
  };

  const handleCommDefinitionJump = (
    target: CommDefinitionJumpTarget,
    surface: 'trace-decode' | 'trace-table' | 'signals-table',
    traceId?: number | null,
  ) => {
    const catalogChannel =
      (target.channelId != null
        ? channels.find((ch) => ch.controllerId === target.channelId)
        : undefined) ??
      (target.channelName ? channels.find((ch) => ch.name === target.channelName) : undefined) ??
      null;
    const catFrame = target.frameId ? (catalogFrameById.get(target.frameId) ?? null) : null;
    const expectedProject = activeCanHandoff
      ? {
          projectKey: activeCanHandoff.handoff.projectKey,
          projectPath: activeCanHandoff.handoff.projectPath ?? null,
          projectRoot: activeCanHandoff.handoff.projectRoot ?? null,
          workspaceEpoch: activeCanHandoff.handoff.workspaceEpoch ?? null,
          workspaceName: activeCanHandoff.handoff.workspaceName ?? null,
        }
      : null;
    const result = resolveUniqueCommDefinitionJump({
      comm,
      objectPathById,
      currentProject: projectIdentity,
      expectedProject,
      target: {
        ...target,
        framePath: target.framePath ?? catFrame?.framePath ?? null,
        catalogChannel,
      },
    });
    if (!result.ok) {
      setJumpError({
        scope: capture,
        surface,
        traceId: traceId ?? null,
        message: t('editor.testbench.traceDecode.cannotLocateDefinition'),
      });
      return;
    }
    setJumpError(null);
    navMemory.setTestbench(navProjectKey, {
      captureScope: capture,
      expandedTraceIds: reconciledExpanded.ids,
      referenceId,
      currentId,
      traceFilter,
      traceScrollTop: traceScrollTopRef.current,
      monitorTab,
    });
    c.setCommFocus({
      channel: result.channel,
      frameId: result.frameId,
      ...(result.signalId ? { signalId: result.signalId } : {}),
    });
    c.openDocument({ kind: 'communication' });
  };

  const handleSendConfiguredFrame = () => {
    if (!activeFrame || !canSendConfigured) return;
    if (activeCanHandoff) {
      const sameProject = isSameTestbenchProject(
        {
          projectKey: activeCanHandoff.handoff.projectKey,
          projectPath: activeCanHandoff.handoff.projectPath ?? null,
          projectRoot: activeCanHandoff.handoff.projectRoot ?? null,
          workspaceEpoch: activeCanHandoff.handoff.workspaceEpoch ?? null,
        },
        projectIdentity,
      );
      if (
        !sameProject ||
        !isRunning ||
        !isFresh ||
        handoffResolution?.status !== 'resolved' ||
        handoffResolution.frame.id !== activeFrame.id
      ) {
        return;
      }
    }
    const signalValues: Record<string, number> = {};
    const typedSignalValues: Record<string, TestbenchSignalValue> = {};
    for (const sig of activeFrame.signals) {
      const kind = effectiveSignalKind(sig);
      const draft = signalDrafts[sig.id] ?? defaultSignalDraft(sig);
      if (kind === 'float32') {
        const parsed = parseFloat32Input(String(draft));
        if (!parsed.ok) return;
        typedSignalValues[sig.id] = { kind: 'float32', value: parsed.value };
      } else if (kind === 'uint8_n') {
        const parsed = parseHexPayload(String(draft));
        if (!parsed.ok) return;
        typedSignalValues[sig.id] = { kind: 'uint8_n', value: parsed.hex };
      } else if (kind === 'boolean') {
        const flag = Boolean(draft);
        signalValues[sig.id] = flag ? 1 : 0;
        typedSignalValues[sig.id] = { kind: 'boolean', value: flag };
      } else {
        const bounds = getSafeIntegerBounds(sig);
        const parsed = parseSafeIntegerInput(
          typeof draft === 'boolean' ? (draft ? 1 : 0) : draft,
          bounds.min,
          bounds.max,
        );
        if (!parsed.ok) return;
        signalValues[sig.id] = parsed.value;
        typedSignalValues[sig.id] = { kind: 'integer', value: parsed.value };
      }
    }
    if (activeCanHandoff && handoffResolution?.status === 'resolved') {
      setSentHandoffWatermark({
        captureScope: capture,
        frameId: activeFrame.id,
        channelId: activeFrame.channelId,
        canId: activeFrame.canId,
        extended: activeFrame.extended,
        afterTraceId: unfilteredTraces.at(-1)?.id ?? 0,
      });
    }
    c.sendVirtualEcuCan({
      channelId: activeFrame.channelId,
      canId: activeFrame.canId,
      extended: activeFrame.extended,
      fd: activeFrame.fd,
      frameId: activeFrame.id,
      signalValues,
      typedSignalValues,
      rawPayloadHex: null,
      advanceMs: catalog?.defaultStepMs ?? 10,
    });
  };

  const handleSendRawFrame = () => {
    if (!selectedRawChannel || !canSendRaw || parsedRawCanId === null || !parsedRawPayload.ok)
      return;
    c.sendVirtualEcuCan({
      channelId: selectedRawChannel.controllerId,
      canId: parsedRawCanId,
      extended: rawFormat === 'extended',
      fd: rawFd === 'fd',
      frameId: null,
      signalValues: {},
      typedSignalValues: {},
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

  const bannerToneClass = processExitedActive
    ? 'is-error'
    : isStale
      ? 'is-stale'
      : isRunning
        ? 'is-running'
        : c.testbenchError && !runtimeErrorActive && !hasExternalChanges
          ? 'is-error'
          : '';

  const bannerTitle = processExitedActive
    ? hasExternalChanges
      ? t('editor.testbench.bannerExitedExternalChanges')
      : effectiveUnsaved
        ? t('editor.testbench.bannerExitedUnsaved')
        : isStale
          ? t('editor.testbench.bannerExitedStale')
          : t('editor.testbench.bannerExited')
    : hasExternalChanges
      ? isRunning
        ? t('editor.testbench.bannerExternalChangesRunning')
        : t('editor.testbench.bannerExternalChanges')
      : effectiveUnsaved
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
  const historicalUdsHistory = c.testbenchHistoricalUdsHistory ?? [];
  const effectiveDidTarget = localDidTarget ?? c.testbenchSelectedDid ?? null;
  const activeBuildVersion =
    snapshot?.sessionId ?? c.testbenchBuildFingerprint ?? effectiveDidTarget?.buildVersion ?? null;

  const filterChoices = useMemo(() => {
    const base = [{ id: 'ALL', label: t('editor.testbench.filterAll') }];
    for (const ch of channels) {
      base.push({ id: ch.name, label: ch.name });
    }
    const hasLinTraces = unfilteredTraces.some((tr) => tr.kind === 'lin');
    if (linChannels.length > 0 || hasLinTraces) {
      base.push({ id: 'LIN', label: t('editor.testbench.filterLin') });
      for (const linCh of linChannels) {
        base.push({
          id: `lin:${linCh.channelKey}`,
          label: `LIN · ${linCh.name}`,
        });
      }
    }
    if (hasNmConsole || unfilteredTraces.some((tr) => tr.isNm || tr.kind === 'nm')) {
      base.push({ id: 'NM', label: t('editor.testbench.filterNm') });
    }
    base.push({ id: 'UDS', label: t('editor.testbench.filterUds') });
    base.push({ id: 'GW', label: t('editor.testbench.filterGateway') });
    return base;
  }, [channels, linChannels, hasNmConsole, unfilteredTraces, t]);

  const latestBusTrace =
    unfilteredTraces.length > 0 ? unfilteredTraces[unfilteredTraces.length - 1]! : null;
  const latestUdsReply = udsHistory[0] ?? null;
  const latestSummaryUsesUds =
    latestUdsReply !== null &&
    (latestBusTrace === null || latestUdsReply.epochMs > latestBusTrace.epochMs);
  const latestSummaryTone = latestSummaryUsesUds
    ? latestUdsReply.status === 'positive'
      ? 'is-positive'
      : latestUdsReply.status === 'negative'
        ? 'is-negative'
        : ''
    : latestBusTrace?.kind === 'uds_positive'
      ? 'is-positive'
      : latestBusTrace?.kind === 'uds_negative' || latestBusTrace?.kind === 'reject'
        ? 'is-negative'
        : '';

  const openMonitorFromSummary = () => {
    const nextMonitorTab: MonitorTab = latestSummaryUsesUds ? 'uds' : 'traces';
    if (latestSummaryUsesUds) {
      setMonitorTab('uds');
    } else {
      setMonitorTab('traces');
      if (latestBusTrace && !visibleTraces.some((tr) => tr.id === latestBusTrace.id)) {
        setTraceFilter('ALL');
      }
    }
    setCompactPane('monitor');
    setPendingFocusRequest({
      kind: 'monitor-summary',
      monitorTab: nextMonitorTab,
      seq: ++focusRequestSeqRef.current,
    });
  };

  const handleSelectUdsTabFromMonitor = (tab: UdsConsoleTab) => {
    setUdsConsoleTab(tab);
    if (isCompactLayout) {
      setCompactPane('stimulus');
    }
    setPendingFocusRequest({
      kind: 'uds-unlock',
      udsTab: tab,
      seq: ++focusRequestSeqRef.current,
    });
  };

  if (!c.workspace) {
    return (
      <div className="document-page stage-fluid testbench-stage">
        <EmptyState
          title={t('shell.reason.noProject')}
          action={
            c.openProjectEntry
              ? {
                  label: t('action.newProject'),
                  variant: 'primary',
                  onClick: () => c.openProjectEntry('empty'),
                }
              : undefined
          }
        />
      </div>
    );
  }

  return (
    <div
      ref={stageRef}
      className="document-page stage-fluid testbench-stage"
      data-testid="virtual-ecu-testbench"
      data-layout-mode={isCompactLayout ? 'compact' : 'dual'}
      data-compact-pane={isCompactLayout ? compactPane : undefined}
    >
      <PageHeader
        as="h1"
        title={t('editor.testbench.title')}
        meta={
          <Badge tone="teal" className="mono" data-testid="tb-protocol-badge">
            C99 + FreeRTOS SC1
          </Badge>
        }
        actions={
          <>
            <TestbenchDoctorChip controller={c} />
            {c.busy ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<XCircle size={iconSize.inline} aria-hidden="true" />}
                onClick={() => void c.cancelOperation()}
              >
                {t('action.cancelOperation')}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              disabledReason={buildDisabledReason}
              icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
              disabled={!canBuild}
              title={buildDisabledReason}
              onClick={() =>
                hasExternalChanges
                  ? c.requestLoadExternalChangesAndRebuild()
                  : c.buildTestbenchEcu()
              }
              data-testid="tb-rebuild-btn"
            >
              {hasExternalChanges
                ? t('action.loadDiskChangesRebuild')
                : isRunning && isStale
                  ? t('editor.testbench.stopAndRebuild')
                  : t('action.rebuildTestbench')}
            </Button>

            {isRunning && isFresh ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<RotateCcw size={iconSize.inline} aria-hidden="true" />}
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                onClick={() => c.restartVirtualEcu(true)}
                data-testid="tb-restart-btn"
              >
                {persistenceEnabled
                  ? t('action.restartVirtualEcuKeepNv')
                  : t('action.restartVirtualEcu')}
              </Button>
            ) : null}
            {persistenceEnabled && (isRunning || isFresh || nvStoreActive) ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<Trash2 size={iconSize.inline} aria-hidden="true" />}
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                onClick={() => setNvResetConfirmOpen((prev) => !prev)}
                data-testid="tb-reset-nv-btn"
              >
                {t('action.resetNvStore')}
              </Button>
            ) : null}
            {isRunning ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<Square size={iconSize.inline} aria-hidden="true" />}
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                onClick={() => c.stopVirtualEcu()}
                data-testid="tb-stop-btn"
              >
                {t('action.stopVirtualEcu')}
              </Button>
            ) : (
              <Button
                disabledReason={startDisabledReason}
                variant="primary"
                size="sm"
                icon={<Play size={iconSize.inline} aria-hidden="true" />}
                disabled={!canStart}
                title={startDisabledReason}
                onClick={() => c.startVirtualEcu()}
                data-testid="tb-start-btn"
              >
                {t('action.startVirtualEcu')}
              </Button>
            )}
          </>
        }
      />

      {nvResetConfirmOpen ? (
        <Dialog
          alert
          size="confirm"
          title={message('action.resetNvStore')}
          onClose={() => setNvResetConfirmOpen(false)}
          busy={c.busy}
          footer={
            <>
              <Button
                variant="ghost"
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                data-initial-focus=""
                onClick={() => setNvResetConfirmOpen(false)}
                data-testid="tb-reset-nv-cancel"
              >
                {t('action.cancel')}
              </Button>
              <Button
                variant="danger"
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                onClick={() => {
                  setNvResetConfirmOpen(false);
                  c.restartVirtualEcu(false);
                }}
                data-testid="tb-reset-nv-confirm"
              >
                {t('editor.testbench.nvResetConfirmBtn')}
              </Button>
            </>
          }
        >
          <p className="tb-confirm-text" data-testid="tb-reset-nv-confirm-strip">
            {t('editor.testbench.nvResetConfirmText')}
          </p>
        </Dialog>
      ) : null}

      {c.testbenchExternalDiffOpen ? (
        <Dialog
          size="preview"
          title={message('editor.testbench.externalDiffDialogTitle')}
          onClose={() => c.closeExternalSourceDiff()}
          busy={c.busy}
          footer={
            <>
              <Button
                variant="ghost"
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                data-initial-focus=""
                onClick={() => c.closeExternalSourceDiff()}
                data-testid="tb-external-diff-close"
              >
                {t('action.close')}
              </Button>
              {externalDiffFiles.length > 0 ? (
                <Button
                  variant="primary"
                  icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
                  disabled={!canBuild}
                  onClick={() => c.requestLoadExternalChangesAndRebuild()}
                  data-testid="tb-external-diff-reload-btn"
                >
                  {t('action.loadDiskChangesRebuild')}
                </Button>
              ) : null}
            </>
          }
        >
          <div data-testid="tb-external-diff-dialog">
            {externalDiffFiles.length > 0 ? (
              <GitDiffViewer
                files={externalDiffFiles}
                selectedPath={c.testbenchExternalDiffPath || externalDiffFiles[0]!.path}
                onSelectPath={(path) => c.selectExternalSourceDiffPath(path)}
                mode="external-disk-change"
                excludesUnsavedDrafts={Boolean(
                  c.testbenchExternalDiff?.hasUnsavedEdits || effectiveUnsaved,
                )}
              />
            ) : (
              <p className="tb-confirm-text">{t('editor.testbench.externalDiffEmpty')}</p>
            )}
          </div>
        </Dialog>
      ) : null}

      {c.testbenchExternalUnsavedPromptOpen ? (
        <Dialog
          alert
          size="confirm"
          title={message('editor.testbench.externalUnsavedTitle')}
          onClose={() => c.closeExternalUnsavedPrompt()}
          busy={c.busy}
          footer={
            <>
              <Button
                variant="ghost"
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                data-initial-focus=""
                onClick={() => c.closeExternalUnsavedPrompt()}
                data-testid="tb-external-unsaved-cancel"
              >
                {t('action.cancel')}
              </Button>
              <Button
                icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                onClick={() => c.inspectExternalSourceChanges()}
                data-testid="tb-external-unsaved-compare"
              >
                {t('action.compareExternalDiff')}
              </Button>
              <Button
                variant="primary"
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                onClick={() => c.keepInMemoryEditsAndSyncExternalSources()}
                data-testid="tb-external-unsaved-keep"
              >
                {t('action.keepInMemoryEdits')}
              </Button>
            </>
          }
        >
          <div className="tb-external-unsaved-body" data-testid="tb-external-unsaved-dialog">
            <p className="tb-confirm-text">{t('editor.testbench.externalUnsavedBody')}</p>
            {externalChangedFiles.length > 0 ? (
              <div className="tb-external-file-list">
                {externalChangedFiles.map((filePath) => (
                  <ExternalPathChip key={filePath} filePath={filePath} />
                ))}
              </div>
            ) : null}
          </div>
        </Dialog>
      ) : null}

      {/* Honest Freshness & Session Status Banner */}
      <Banner
        tone={
          bannerToneClass === 'is-error'
            ? 'error'
            : bannerToneClass === 'is-stale'
              ? 'warning'
              : 'neutral'
        }
        className={`tb-status-banner ${bannerToneClass}`}
        data-testid="tb-status-banner"
        data-freshness={
          hasExternalChanges
            ? 'external_changes'
            : effectiveUnsaved
              ? 'unsaved'
              : (snapshot?.freshness ?? 'not_built')
        }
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
            <Button onClick={() => c.requestSave()}>{t('action.previewSave')}</Button>
          ) : null}
          {!effectiveUnsaved && appNotInitialized ? (
            <Button
              icon={<FolderPlus size={iconSize.inline} aria-hidden="true" />}
              disabledReason={busyReason}
              disabled={Boolean(c.busy)}
              onClick={() => void c.previewApplicationInitialization()}
            >
              <span>{t('action.initializeApplication')}</span>
            </Button>
          ) : null}
          {configErrorCount > 0 ? (
            <Button onClick={() => c.setToolWindow('problems')}>
              {t('editor.arch.errorsShort', { count: configErrorCount })}
            </Button>
          ) : null}
          {nativeBlocked ? (
            <Button
              icon={<Wrench size={iconSize.inline} aria-hidden="true" />}
              onClick={() => {
                c.setSettingsCategory('tools');
                c.setSettingsOpen(true);
              }}
            >
              <span>{t('action.executionTools')}</span>
            </Button>
          ) : null}
        </div>
      </Banner>

      {/* Single consolidated prerequisite strip (replaces stacked warning/error banners) */}
      {nativeBlocked || appNotInitialized || configErrorCount > 0 ? (
        <div
          className={`tb-prereq-strip${configErrorCount > 0 ? ' is-error' : ''}`}
          role={configErrorCount > 0 ? 'alert' : 'status'}
          data-testid="tb-prereq-strip"
        >
          {nativeBlocked ? (
            <span className="tb-prereq-item" data-testid="tb-env-notice">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              <span>
                {t('editor.testbench.envUnavailable', {
                  reason: text(c.executionReason) || t('shell.app.noNativeExecution'),
                })}
              </span>
            </span>
          ) : null}
          {appNotInitialized ? (
            <span className="tb-prereq-item" data-testid="tb-app-init-notice">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              <span>{t('editor.testbench.appInitRequired')}</span>
            </span>
          ) : null}
          {configErrorCount > 0 ? (
            <span className="tb-prereq-item is-error" data-testid="tb-blocking-errors">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              <span>{t('editor.testbench.blockingErrors', { count: configErrorCount })}</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {/* External Disk Source Changes Recovery Banner */}
      {hasExternalChanges ? (
        <Section
          className="tb-alert-box is-warning tb-external-banner"
          role="alert"
          data-testid="tb-external-changes-banner"
        >
          <div className="tb-alert-head tb-external-head">
            <span className="tb-alert-title">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              {t('editor.testbench.externalChangesTitle')}
            </span>
            <div className="tb-external-actions">
              <Button
                icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
                disabledReason={busyReason}
                disabled={Boolean(c.busy)}
                onClick={() => c.inspectExternalSourceChanges()}
                data-testid="tb-external-diff-btn"
              >
                {t('action.viewExternalDiff')}
              </Button>
              <Button
                icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
                disabled={!canBuild}
                disabledReason={buildDisabledReason}
                onClick={() => c.requestLoadExternalChangesAndRebuild()}
                data-testid="tb-external-reload-rebuild-btn"
              >
                {t('action.loadDiskChangesRebuild')}
              </Button>
            </div>
          </div>
          <p className="tb-alert-text">{t('editor.testbench.externalChangesHint')}</p>
          {externalChangedFiles.length > 0 ? (
            <div className="tb-external-file-list" data-testid="tb-external-file-list">
              {externalChangedFiles.map((filePath) => (
                <ExternalPathChip key={filePath} filePath={filePath} />
              ))}
            </div>
          ) : null}
        </Section>
      ) : null}

      {processExitedActive && processExitedError ? (
        <div className="tb-alert-box" role="alert" data-testid="tb-process-exited-box">
          <div className="tb-alert-head">
            <span className="tb-alert-title">
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              {t('editor.testbench.processExitedTitle')}
            </span>
            <Button
              icon={<RotateCcw size={iconSize.inline} aria-hidden="true" />}
              disabled={!canStart}
              disabledReason={startDisabledReason}
              onClick={() => c.startVirtualEcu()}
              data-testid="tb-process-exited-restart-btn"
            >
              {t('editor.testbench.restartAfterExit')}
            </Button>
          </div>
          <p className="tb-alert-text" data-testid="tb-process-exited-hint">
            {isStale
              ? t('editor.testbench.processExitedStaleHint')
              : t('editor.testbench.processExitedHint')}
          </p>
          <p className="tb-alert-text mono" data-testid="tb-process-exited-detail">
            {text(processExitedError)}
          </p>
        </div>
      ) : null}

      {!hasExternalChanges && !processExitedActive && c.testbenchError ? (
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
              <Button
                icon={<Wrench size={iconSize.inline} aria-hidden="true" />}
                onClick={() => {
                  c.setSettingsCategory('tools');
                  c.setSettingsOpen(true);
                }}
              >
                <span>{t('action.executionTools')}</span>
              </Button>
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

      {/* Ultra-narrow single-column master-detail switcher & live response feedback */}
      {isCompactLayout ? (
        <div className="tb-compact-dock" data-testid="tb-compact-dock">
          <div className="tb-compact-switcher">
            <div
              className="seg-group"
              role="tablist"
              aria-label={t('editor.testbench.compactSwitcherAria')}
            >
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={compactPane === 'stimulus'}
                className={`seg-btn${compactPane === 'stimulus' ? ' active' : ''}`}
                onClick={() => setCompactPane('stimulus')}
                data-testid="tb-compact-tab-stimulus"
              >
                {t('editor.testbench.compactTabStimulus')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={compactPane === 'monitor'}
                className={`seg-btn${compactPane === 'monitor' ? ' active' : ''}`}
                onClick={() => setCompactPane('monitor')}
                data-testid="tb-compact-tab-monitor"
              >
                <span>{t('editor.testbench.compactTabMonitor')}</span>
                {unfilteredTraces.length > 0 ? (
                  <span className="tb-compact-count mono" data-testid="tb-compact-trace-count">
                    {unfilteredTraces.length}
                  </span>
                ) : null}
              </Button>
            </div>
          </div>

          {compactPane === 'stimulus' ? (
            <div
              className={`tb-live-summary-bar${latestSummaryTone ? ` ${latestSummaryTone}` : ''}`}
              role="status"
              data-testid="tb-live-summary-bar"
            >
              <div className="tb-live-summary-main">
                <span className="tb-live-summary-label">
                  {t('editor.testbench.liveSummaryLabel')}
                </span>
                {latestSummaryUsesUds && latestUdsReply ? (
                  (() => {
                    const nrcSummary =
                      latestUdsReply.nrcCode != null
                        ? `NRC 0x${latestUdsReply.nrcCode.toString(16).toUpperCase().padStart(2, '0')}${
                            latestUdsReply.nrcName ? ` ${latestUdsReply.nrcName}` : ''
                          }`
                        : null;
                    const udsDetailText =
                      [latestUdsReply.responseHex, nrcSummary].filter(Boolean).join(' · ') || '—';
                    return (
                      <>
                        <Badge
                          tone={
                            latestUdsReply.status === 'positive'
                              ? 'success'
                              : latestUdsReply.status === 'negative'
                                ? 'error'
                                : 'neutral'
                          }
                          className="mono"
                        >
                          UDS
                        </Badge>
                        <span className="tb-live-summary-id mono">{latestUdsReply.requestHex}</span>
                        <span className="tb-live-summary-epoch mono">
                          {latestUdsReply.epochMs} ms
                        </span>
                        <span
                          className="tb-live-summary-detail mono"
                          title={udsDetailText !== '—' ? udsDetailText : latestUdsReply.requestHex}
                        >
                          {udsDetailText}
                        </span>
                      </>
                    );
                  })()
                ) : latestBusTrace ? (
                  (() => {
                    const dir = traceDirection(latestBusTrace);
                    const idText = `${traceIdentifier(latestBusTrace)}${latestBusTrace.fd ? ' FD' : ''}`;
                    const detailText = [latestBusTrace.payloadHex, latestBusTrace.summary]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <>
                        <Badge
                          tone={dir === 'Tx' ? 'tx' : dir === 'Rx' ? 'rx' : 'neutral'}
                          className="mono"
                        >
                          {dir}
                        </Badge>
                        <span className="tb-live-summary-id mono">{idText}</span>
                        <span className="tb-live-summary-epoch mono">
                          {latestBusTrace.epochMs} ms
                        </span>
                        <span className="tb-live-summary-detail mono" title={detailText}>
                          {detailText}
                        </span>
                      </>
                    );
                  })()
                ) : (
                  <span className="tb-live-summary-empty">
                    {t('editor.testbench.liveSummaryEmpty')}
                  </span>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="tb-jump-btn"
                onClick={openMonitorFromSummary}
                data-testid="tb-live-summary-jump"
              >
                {latestSummaryUsesUds
                  ? t('editor.testbench.liveSummaryOpenUds')
                  : t('editor.testbench.liveSummaryOpenMonitor')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Balanced Left / Right Dual-Column Testbench */}
      <div className="tb-split">
        {/* LEFT: CAN Stimulus + UDS Quick Panel */}
        <div
          className="tb-col tb-col-stimulus"
          hidden={isCompactLayout && compactPane !== 'stimulus'}
        >
          <Section
            className="tb-pane"
            aria-label={t('editor.testbench.canPaneTitle')}
            data-collapsed={canCollapsed ? 'true' : undefined}
          >
            <div className="tb-pane-head">
              <div className="tb-uds-inline">
                <span className="tb-pane-title">{t('editor.testbench.canPaneTitle')}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={
                    <ChevronDown
                      size={iconSize.inline}
                      className="collapsible-chevron is-flip"
                      data-open={!canCollapsed ? 'true' : 'false'}
                      aria-hidden="true"
                    />
                  }
                  className="tb-collapse-btn"
                  aria-expanded={!canCollapsed}
                  aria-controls={canPanelId}
                  onClick={toggleCanCollapsed}
                  data-testid="tb-can-toggle"
                >
                  {canCollapsed
                    ? t('editor.testbench.canExpand')
                    : t('editor.testbench.canCollapse')}
                </Button>
              </div>
              {!canCollapsed && !activeLinChannel ? (
                <div className="seg-group" role="tablist">
                  <Button
                    variant="ghost"
                    size="sm"
                    role="tab"
                    aria-selected={stimulusMode === 'configured'}
                    className={`seg-btn${stimulusMode === 'configured' ? ' active' : ''}`}
                    onClick={() => setStimulusMode('configured')}
                  >
                    {t('editor.testbench.modeConfigured')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    role="tab"
                    aria-selected={stimulusMode === 'raw'}
                    className={`seg-btn${stimulusMode === 'raw' ? ' active' : ''}`}
                    onClick={() => setStimulusMode('raw')}
                  >
                    {t('editor.testbench.modeRaw')}
                  </Button>
                </div>
              ) : null}
            </div>

            <CollapsiblePanel open={!canCollapsed} id={canPanelId}>
              <div className="tb-pane-body">
                {linChannels.length > 0 ? (
                  <div className="tb-bus-selector-row" data-testid="tb-bus-selector">
                    <span className="tb-field-label">{t('editor.testbench.busSelectLabel')}</span>
                    <SelectField
                      ariaLabel={t('editor.testbench.busSelectLabel')}
                      value={activeStimulusBus}
                      onValueChange={setSelectedStimulusBus}
                      options={[
                        ...(channels.length > 0
                          ? [{ value: 'can', label: t('editor.testbench.busCanOption') }]
                          : []),
                        ...linChannels.map((linCh) => ({
                          value: `lin:${linCh.channelKey}`,
                          label: t('editor.testbench.busLinOption', { channel: linCh.name }),
                        })),
                      ]}
                    />
                  </div>
                ) : null}

                {activeLinChannel ? (
                  <TestbenchLinStimulus
                    key={activeLinChannel.channelKey}
                    channel={activeLinChannel}
                    channelState={activeLinChannelState}
                    canInteract={canInteract}
                    isRunning={isRunning}
                    isFresh={isFresh}
                    defaultStepMs={defaultStepMs}
                    prefill={linPrefill}
                    onSetSlaveResponse={(req) => c.setVirtualEcuLinSlaveResponse(req)}
                    onClearSlaveResponse={(req) => c.clearVirtualEcuLinSlaveResponse(req)}
                    onTriggerWakeup={(req) => c.triggerVirtualEcuLinWakeup(req)}
                    onRequestSchedule={(req) => c.requestVirtualEcuLinSchedule(req)}
                    onStepMs={(ms) => c.stepVirtualEcu(ms)}
                  />
                ) : stimulusMode === 'configured' ? (
                  activeCanHandoff && handoffResolution?.status === 'blocked' ? (
                    (() => {
                      const handoff = activeCanHandoff.handoff;
                      const blockReason = handoffResolution.reason;
                      const canReturnOriginalProject = Boolean(
                        blockReason === 'project-mismatch' &&
                        handoff.projectPath &&
                        typeof c.openMemberProjectPath === 'function',
                      );
                      const targetIdLabel =
                        handoff.canId !== null
                          ? formatCanIdLabel(handoff.canId, handoff.extended)
                          : '—';
                      const guardTitle =
                        blockReason === 'project-mismatch'
                          ? t('editor.testbench.handoff.projectMismatchTitle')
                          : blockReason === 'unapplied-changes'
                            ? t('editor.testbench.handoff.unappliedTitle')
                            : blockReason === 'unsaved-project'
                              ? t('editor.testbench.handoff.unsavedTitle')
                              : blockReason === 'external-changes'
                                ? t('editor.testbench.handoff.externalChangesTitle')
                                : blockReason === 'app-not-initialized'
                                  ? t('editor.testbench.handoff.appNotInitTitle')
                                  : blockReason === 'not-built'
                                    ? t('editor.testbench.handoff.notBuiltTitle')
                                    : blockReason === 'build-stale'
                                      ? t('editor.testbench.handoff.buildStaleTitle')
                                      : t('editor.testbench.handoff.targetUnresolvedTitle');
                      const guardDetail =
                        blockReason === 'project-mismatch'
                          ? t('editor.testbench.handoff.projectMismatchDetail', {
                              expected:
                                handoff.workspaceName ?? handoff.projectPath ?? handoff.projectKey,
                              current:
                                projectIdentity.workspaceName ??
                                projectIdentity.projectPath ??
                                projectIdentity.projectKey,
                            })
                          : blockReason === 'unapplied-changes'
                            ? t('editor.testbench.handoff.unappliedDetail')
                            : blockReason === 'unsaved-project'
                              ? t('editor.testbench.handoff.unsavedDetail')
                              : blockReason === 'external-changes'
                                ? t('editor.testbench.handoff.externalChangesDetail')
                                : blockReason === 'app-not-initialized'
                                  ? t('editor.testbench.handoff.appNotInitDetail')
                                  : blockReason === 'not-built'
                                    ? t('editor.testbench.handoff.notBuiltDetail')
                                    : blockReason === 'build-stale'
                                      ? t('editor.testbench.handoff.buildStaleDetail')
                                      : t('editor.testbench.handoff.targetUnresolvedDetail');
                      const primaryLabel =
                        blockReason === 'project-mismatch'
                          ? canReturnOriginalProject
                            ? t('editor.testbench.handoff.actionReturnProject')
                            : t('editor.testbench.handoff.actionReselectSignal')
                          : blockReason === 'unapplied-changes'
                            ? t('editor.testbench.handoff.actionReturnApply')
                            : blockReason === 'unsaved-project'
                              ? t('editor.testbench.handoff.actionSaveProject')
                              : blockReason === 'external-changes'
                                ? t('action.viewExternalDiff')
                                : blockReason === 'app-not-initialized'
                                  ? t('editor.testbench.handoff.actionInitApp')
                                  : blockReason === 'not-built'
                                    ? t('editor.testbench.handoff.actionBuildEcu')
                                    : blockReason === 'build-stale'
                                      ? t('editor.testbench.handoff.actionRebuildEcu')
                                      : t('editor.testbench.handoff.actionBackToSignal');
                      const primaryDisabled =
                        blockReason === 'not-built' || blockReason === 'build-stale'
                          ? !canBuild
                          : Boolean(c.busy);
                      const primaryDisabledReason =
                        blockReason === 'not-built' || blockReason === 'build-stale'
                          ? buildDisabledReason
                          : busyReason;
                      const onPrimaryAction = () => {
                        if (blockReason === 'project-mismatch') {
                          if (canReturnOriginalProject && handoff.projectPath) {
                            void c.openMemberProjectPath(handoff.projectPath);
                          } else {
                            setActiveCanHandoff(null);
                            c.openDocument({ kind: 'communication' });
                          }
                        } else if (blockReason === 'unapplied-changes') {
                          handleReturnToCommHandoff();
                        } else if (blockReason === 'unsaved-project') {
                          c.requestSave();
                        } else if (blockReason === 'external-changes') {
                          c.inspectExternalSourceChanges();
                        } else if (blockReason === 'app-not-initialized') {
                          void c.previewApplicationInitialization();
                        } else if (blockReason === 'not-built' || blockReason === 'build-stale') {
                          c.buildTestbenchEcu();
                        } else {
                          handleReturnToCommHandoff();
                        }
                      };
                      return (
                        <div
                          className={`tb-handoff-guard${blockReason === 'project-mismatch' || blockReason === 'target-unresolved' ? ' is-error' : ' is-warning'}`}
                          role="alert"
                          data-testid="tb-handoff-guard"
                          data-handoff-block-reason={blockReason}
                        >
                          <div className="tb-handoff-guard-head">
                            <span className="tb-handoff-guard-title">
                              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                              <span>{guardTitle}</span>
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="tb-handoff-dismiss-btn"
                              data-testid="tb-handoff-dismiss"
                              onClick={() => {
                                setActiveCanHandoff(null);
                                setSentHandoffWatermark(null);
                              }}
                            >
                              {t('editor.testbench.handoff.dismissPreselection')}
                            </Button>
                          </div>
                          <div className="tb-handoff-target-meta mono">
                            <Badge tone="rx" emphasis="inline">
                              RX
                            </Badge>
                            <span>{handoff.channelName}</span>
                            <span aria-hidden="true">·</span>
                            <span>{handoff.frameName}</span>
                            <span aria-hidden="true">·</span>
                            <strong>{handoff.signalName}</strong>
                            <span aria-hidden="true">·</span>
                            <span>
                              {targetIdLabel} · {handoff.dlc}B{handoff.fd ? ' FD' : ''}
                            </span>
                          </div>
                          <p className="tb-handoff-guard-detail" data-copy-role="diagnostic">
                            {guardDetail}
                          </p>
                          <div className="tb-handoff-guard-actions">
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={primaryDisabled}
                              disabledReason={primaryDisabledReason}
                              title={primaryDisabledReason}
                              data-testid="tb-handoff-primary-action"
                              onClick={onPrimaryAction}
                            >
                              {primaryLabel}
                            </Button>
                            {canReturnOriginalProject ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                data-testid="tb-handoff-reselect-btn"
                                onClick={() => {
                                  setActiveCanHandoff(null);
                                  c.openDocument({ kind: 'communication' });
                                }}
                              >
                                {t('editor.testbench.handoff.actionReselectSignal')}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })()
                  ) : activeFrame ? (
                    <>
                      {activeCanHandoff &&
                      handoffResolution?.status === 'resolved' &&
                      resolvedHandoffSignal ? (
                        <div
                          className={`tb-handoff-ready-strip${
                            handoffResolution.runtimeState === 'running' ? ' is-running' : ''
                          }`}
                          role="status"
                          data-testid="tb-handoff-ready-strip"
                          data-handoff-runtime={handoffResolution.runtimeState}
                        >
                          <div className="tb-handoff-ready-main">
                            <Badge
                              tone={
                                handoffResolution.runtimeState === 'running' ? 'success' : 'neutral'
                              }
                              emphasis="inline"
                            >
                              {handoffResolution.runtimeState === 'running'
                                ? t('editor.testbench.handoff.readyRunningStatus')
                                : t('editor.testbench.handoff.readyStoppedStatus')}
                            </Badge>
                            <span className="tb-handoff-ready-target mono">
                              {activeFrame.channelName} · {activeFrame.name} ·{' '}
                              <strong>{resolvedHandoffSignal.name}</strong>
                            </span>
                          </div>
                          <div className="tb-handoff-ready-actions">
                            {handoffResolution.runtimeState === 'ready-stopped' ? (
                              <Button
                                variant="primary"
                                size="sm"
                                icon={<Play size={iconSize.inline - 1} aria-hidden="true" />}
                                disabled={!canStart}
                                disabledReason={startDisabledReason}
                                title={startDisabledReason}
                                data-testid="tb-handoff-primary-action"
                                onClick={() => c.startVirtualEcu()}
                              >
                                {t('action.startVirtualEcu')}
                              </Button>
                            ) : null}
                            {isCompactLayout && lastSentHandoffTrace ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                data-testid="tb-view-sent-trace-btn"
                                onClick={handleViewSentHandoffTrace}
                              >
                                {t('editor.testbench.handoff.viewThisTrace')}
                              </Button>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<ArrowLeft size={iconSize.inline - 2} aria-hidden="true" />}
                              data-testid="tb-handoff-return-comm"
                              onClick={handleReturnToCommHandoff}
                            >
                              {t('editor.testbench.handoff.actionBackToSignal')}
                            </Button>
                          </div>
                        </div>
                      ) : null}

                      <div className="tb-field-row">
                        <span className="tb-field-label">{t('editor.testbench.selectFrame')}</span>
                        <SelectField
                          className="tb-frame-select"
                          ariaLabel={t('editor.testbench.selectFrame')}
                          value={activeFrame.id}
                          onValueChange={(nextId) => {
                            if (activeCanHandoff && nextId !== activeFrame.id) {
                              setActiveCanHandoff(null);
                              setSentHandoffWatermark(null);
                            }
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
                            const kind = effectiveSignalKind(sig);
                            const draft = signalDrafts[sig.id] ?? defaultSignalDraft(sig);
                            const sigError = signalValidation.errors[sig.id] ?? null;
                            const isActiveSig = activeSignal?.id === sig.id;
                            const expectedBytes = Math.floor(sig.bitLength / 8);
                            const rangeTitle =
                              kind === 'float32'
                                ? t('editor.testbench.signalFloatHint')
                                : kind === 'boolean'
                                  ? t('editor.testbench.signalBoolHint', { bits: sig.bitLength })
                                  : kind === 'uint8_n'
                                    ? t('editor.testbench.signalBytesHint', {
                                        bytes: expectedBytes,
                                      })
                                    : t('editor.testbench.signalRangeHint', {
                                        min: sig.minValue,
                                        max: sig.maxValue,
                                        type: sig.nativeType,
                                        bits: sig.bitLength,
                                      });
                            const safeIntBounds =
                              kind === 'integer' ? getSafeIntegerBounds(sig) : null;
                            const parsedInt =
                              kind === 'integer' && safeIntBounds
                                ? parseSafeIntegerInput(
                                    typeof draft === 'boolean' ? (draft ? 1 : 0) : draft,
                                    safeIntBounds.min,
                                    safeIntBounds.max,
                                  )
                                : null;
                            const val = parsedInt?.ok ? parsedInt.value : null;
                            const intInputValue =
                              typeof draft === 'string' || typeof draft === 'number'
                                ? draft
                                : sig.initialValue;
                            const sliderConfig =
                              kind === 'integer' ? getSignalSliderConfig(sig) : null;
                            const scaling =
                              kind === 'integer'
                                ? resolveSignalScaling(
                                    sig,
                                    sameBuildMetadataBySignalId.get(sig.id)?.commScalingMeta ??
                                      null,
                                  )
                                : null;
                            const physicalDisplay =
                              val !== null ? formatPhysicalValue(val, scaling) : null;
                            const rawUnit = t('editor.testbench.signalRawUnit');
                            const physicalReadoutId =
                              physicalDisplay && val !== null
                                ? signalPhysicalReadoutId(sig.id)
                                : undefined;
                            const sliderValue = sliderConfig?.supported
                              ? Math.max(
                                  sliderConfig.min,
                                  Math.min(sliderConfig.max, val ?? sig.initialValue),
                                )
                              : null;
                            const sliderValueText =
                              sliderValue !== null
                                ? formatSliderValueText(sliderValue, rawUnit, scaling)
                                : undefined;
                            const isHandoffTargetSig = resolvedHandoffSignal?.id === sig.id;
                            const isPulsedSig = pulsedSignalId === sig.id;
                            const rowLayoutClass =
                              kind !== 'integer' || !sliderConfig?.supported ? ' is-typed' : '';
                            return (
                              <div
                                key={sig.id}
                                className={`tb-signal-item${isHandoffTargetSig ? ' is-handoff-target' : ''}${isPulsedSig ? ' is-handoff-pulse' : ''}`}
                                data-testid={`tb-signal-row-${sig.name}`}
                                data-signal-id={sig.id}
                                data-handoff-target={isHandoffTargetSig ? 'true' : undefined}
                                data-signal-kind={kind}
                                data-signal-group={sig.signalGroup ?? undefined}
                              >
                                <div
                                  className={`tb-signal-row${isActiveSig ? ' is-active' : ''}${rowLayoutClass}`}
                                  title={rangeTitle}
                                  onMouseEnter={() => setActiveSignalId(sig.id)}
                                >
                                  <div className="tb-signal-meta">
                                    <span className="tb-signal-name mono" title={sig.name}>
                                      {sig.name}
                                    </span>
                                    {sig.signalGroup ? (
                                      <span
                                        className="tb-sig-group-tag mono"
                                        data-signal-group-badge={sig.signalGroup}
                                        title={t('editor.testbench.signalGroupMemberHint', {
                                          group: sig.signalGroup,
                                        })}
                                      >
                                        <Layers size={10} aria-hidden="true" />
                                        <span className="tb-sig-group-label">
                                          {sig.signalGroup}
                                        </span>
                                      </span>
                                    ) : null}
                                  </div>
                                  {kind === 'float32' ? (
                                    <div className="tb-signal-typed-control">
                                      <input
                                        type="text"
                                        inputMode="decimal"
                                        spellCheck={false}
                                        className={`tb-signal-input tb-signal-float-input mono${sigError ? ' is-invalid' : ''}`}
                                        aria-label={`${sig.name} value`}
                                        aria-invalid={sigError ? true : undefined}
                                        value={String(draft)}
                                        onFocus={() => setActiveSignalId(sig.id)}
                                        onChange={(e) => {
                                          setActiveSignalId(sig.id);
                                          setSignalDrafts((prev) => ({
                                            ...prev,
                                            [sig.id]: e.target.value,
                                          }));
                                        }}
                                      />
                                      <span className="tb-signal-meta-chip mono">
                                        {signalValidation.floatHex[sig.id] ?? 'float32'}
                                      </span>
                                    </div>
                                  ) : kind === 'boolean' ? (
                                    <div className="tb-signal-typed-control">
                                      <div
                                        className="seg-group tb-bool-toggle"
                                        role="group"
                                        aria-label={sig.name}
                                      >
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className={`seg-btn${!draft ? ' active' : ''}`}
                                          aria-pressed={!draft}
                                          data-testid={`tb-bool-false-${sig.name}`}
                                          onFocus={() => setActiveSignalId(sig.id)}
                                          onClick={() => {
                                            setActiveSignalId(sig.id);
                                            setSignalDrafts((prev) => ({
                                              ...prev,
                                              [sig.id]: false,
                                            }));
                                          }}
                                        >
                                          FALSE
                                        </Button>
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className={`seg-btn${draft ? ' active' : ''}`}
                                          aria-pressed={Boolean(draft)}
                                          data-testid={`tb-bool-true-${sig.name}`}
                                          onFocus={() => setActiveSignalId(sig.id)}
                                          onClick={() => {
                                            setActiveSignalId(sig.id);
                                            setSignalDrafts((prev) => ({
                                              ...prev,
                                              [sig.id]: true,
                                            }));
                                          }}
                                        >
                                          TRUE
                                        </Button>
                                      </div>
                                      <span className="tb-signal-meta-chip mono">
                                        {draft ? '0x01' : '0x00'}
                                      </span>
                                    </div>
                                  ) : kind === 'uint8_n' ? (
                                    <div className="tb-signal-typed-control">
                                      <input
                                        type="text"
                                        spellCheck={false}
                                        className={`tb-signal-input tb-signal-bytes-input mono${sigError ? ' is-invalid' : ''}`}
                                        aria-label={`${sig.name} value`}
                                        aria-invalid={sigError ? true : undefined}
                                        placeholder={t('editor.testbench.signalBytesPlaceholder', {
                                          bytes: expectedBytes,
                                        })}
                                        value={String(draft)}
                                        onFocus={() => setActiveSignalId(sig.id)}
                                        onChange={(e) => {
                                          setActiveSignalId(sig.id);
                                          setSignalDrafts((prev) => ({
                                            ...prev,
                                            [sig.id]: e.target.value,
                                          }));
                                        }}
                                      />
                                      <span
                                        className={`tb-byte-badge mono${sigError ? ' is-error' : ''}`}
                                        data-testid={`tb-bytes-count-${sig.name}`}
                                      >
                                        {signalValidation.byteCounts[sig.id] != null
                                          ? `${signalValidation.byteCounts[sig.id]} / ${expectedBytes} B`
                                          : `— / ${expectedBytes} B`}
                                      </span>
                                    </div>
                                  ) : (
                                    <>
                                      {sliderConfig?.supported ? (
                                        <>
                                          <input
                                            type="range"
                                            className="tb-signal-range"
                                            aria-label={t('editor.testbench.signalRawSliderAria', {
                                              signal: sig.name,
                                            })}
                                            aria-valuetext={sliderValueText}
                                            aria-describedby={physicalReadoutId}
                                            min={sliderConfig.min}
                                            max={sliderConfig.max}
                                            step={sliderConfig.step}
                                            value={sliderValue ?? sliderConfig.min}
                                            onFocus={() => setActiveSignalId(sig.id)}
                                            onChange={(e) => {
                                              const next = Number(e.target.value);
                                              setActiveSignalId(sig.id);
                                              setSignalDrafts((prev) => ({
                                                ...prev,
                                                [sig.id]: next,
                                              }));
                                            }}
                                          />
                                          <div className="tb-signal-num-wrap">
                                            <input
                                              type="number"
                                              step={1}
                                              className={`tb-signal-input mono${sigError ? ' is-invalid' : ''}`}
                                              aria-label={t('editor.testbench.signalRawInputAria', {
                                                signal: sig.name,
                                              })}
                                              aria-describedby={physicalReadoutId}
                                              aria-invalid={sigError ? true : undefined}
                                              min={safeIntBounds?.min ?? sig.minValue}
                                              max={safeIntBounds?.max ?? sig.maxValue}
                                              value={intInputValue}
                                              onFocus={() => setActiveSignalId(sig.id)}
                                              onChange={(e) => {
                                                const rawText = e.target.value;
                                                setActiveSignalId(sig.id);
                                                setSignalDrafts((prev) => ({
                                                  ...prev,
                                                  [sig.id]: rawText,
                                                }));
                                              }}
                                            />
                                            <span
                                              className="tb-signal-raw-tag mono"
                                              data-testid={`tb-signal-raw-tag-${sig.name}`}
                                            >
                                              {rawUnit}
                                            </span>
                                          </div>
                                        </>
                                      ) : (
                                        <div
                                          className="tb-signal-typed-control"
                                          title={
                                            safeIntBounds?.clippedToSafeInteger
                                              ? t('editor.testbench.signalWideSafeBoundsHint', {
                                                  min: safeIntBounds.min,
                                                  max: safeIntBounds.max,
                                                })
                                              : t('editor.testbench.signalWideExactHint')
                                          }
                                        >
                                          <input
                                            type="number"
                                            step={1}
                                            className={`tb-signal-input tb-signal-wide-input mono${sigError ? ' is-invalid' : ''}`}
                                            aria-label={t(
                                              'editor.testbench.signalWideRawInputAria',
                                              { signal: sig.name },
                                            )}
                                            aria-describedby={physicalReadoutId}
                                            aria-invalid={sigError ? true : undefined}
                                            min={safeIntBounds?.min ?? sig.minValue}
                                            max={safeIntBounds?.max ?? sig.maxValue}
                                            value={intInputValue}
                                            onFocus={() => setActiveSignalId(sig.id)}
                                            onChange={(e) => {
                                              const rawText = e.target.value;
                                              setActiveSignalId(sig.id);
                                              setSignalDrafts((prev) => ({
                                                ...prev,
                                                [sig.id]: rawText,
                                              }));
                                            }}
                                          />
                                          <span
                                            className="tb-signal-meta-chip mono"
                                            data-testid={`tb-signal-raw-tag-${sig.name}`}
                                          >
                                            {rawUnit} · {sig.bitLength}b
                                          </span>
                                        </div>
                                      )}
                                    </>
                                  )}
                                </div>
                                {physicalDisplay && val !== null ? (
                                  <div
                                    id={physicalReadoutId}
                                    className="tb-signal-scale-readout mono"
                                    data-testid={`tb-signal-physical-${sig.name}`}
                                  >
                                    <span>
                                      {val} {rawUnit} → {physicalDisplay}
                                    </span>
                                  </div>
                                ) : null}
                                {sigError ? (
                                  <p
                                    className="tb-field-error tb-signal-error"
                                    role="alert"
                                    data-testid={`tb-signal-error-${sig.name}`}
                                  >
                                    {sigError}
                                  </p>
                                ) : null}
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
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={
                                  <ChevronDown
                                    size={iconSize.inline}
                                    className="collapsible-chevron is-flip"
                                    data-open={previewExpanded ? 'true' : 'false'}
                                    aria-hidden="true"
                                  />
                                }
                                className="tb-jump-btn"
                                onClick={() => setPreviewExpanded((prev) => !prev)}
                                data-testid="tb-preview-toggle"
                              >
                                {previewExpanded
                                  ? t('editor.testbench.previewCollapse')
                                  : t('editor.testbench.previewExpand', {
                                      count: encodedPayload.bytes.length,
                                    })}
                              </Button>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={
                                previewCopied ? (
                                  <Check size={iconSize.inline} aria-hidden="true" />
                                ) : (
                                  <Copy size={iconSize.inline} aria-hidden="true" />
                                )
                              }
                              className="tb-jump-btn"
                              disabled={!encodedPayload.bytes.length}
                              onClick={handleCopyEncodedPreview}
                              data-testid="tb-preview-copy"
                            >
                              {previewCopied
                                ? t('editor.testbench.copiedHex')
                                : t('editor.testbench.copyHex')}
                            </Button>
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
                        <Button
                          variant={
                            handoffResolution?.status === 'resolved' && canInteract
                              ? 'primary'
                              : 'secondary'
                          }
                          icon={<Send size={iconSize.inline} aria-hidden="true" />}
                          disabled={!canSendConfigured}
                          disabledReason={interactDisabledReason}
                          onClick={handleSendConfiguredFrame}
                          data-testid="tb-send-can-btn"
                        >
                          {t('editor.testbench.sendFrame')}
                        </Button>
                        <Button
                          icon={<StepForward size={iconSize.inline} aria-hidden="true" />}
                          disabled={!canInteract}
                          disabledReason={interactDisabledReason}
                          onClick={() => c.stepVirtualEcu(defaultStepMs)}
                          data-testid="tb-step-btn"
                        >
                          {t('editor.testbench.stepBtn', { ms: defaultStepMs })}
                        </Button>
                        <Button
                          disabled={!canInteract}
                          disabledReason={interactDisabledReason}
                          onClick={() => c.stepVirtualEcu(100)}
                        >
                          {t('editor.testbench.stepBtn', { ms: 100 })}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="field-help" data-copy-role="detail">
                      {t('editor.testbench.noRxFrames')}
                    </p>
                  )
                ) : (
                  <>
                    <div className="tb-raw-grid">
                      <div className="tb-raw-field">
                        <span className="tb-field-label">{t('editor.testbench.rawChannel')}</span>
                        <SelectField
                          className="tb-compact-select"
                          ariaLabel={t('editor.testbench.rawChannel')}
                          value={String(selectedRawChannel?.controllerId ?? 0)}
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
                      <Button
                        icon={<Send size={iconSize.inline} aria-hidden="true" />}
                        disabled={!canSendRaw}
                        disabledReason={interactDisabledReason}
                        onClick={handleSendRawFrame}
                        data-testid="tb-send-raw-btn"
                      >
                        {t('editor.testbench.sendFrame')}
                      </Button>
                    </div>
                  </>
                )}

                {!activeLinChannel && channels.length > 0 ? (
                  <div className="tb-channel-modes">
                    {(() => {
                      const hasHistoricalObservation = Boolean(
                        !isRunning && snapshot?.runtimeObservation,
                      );
                      const channelLifecycle = resolveTestbenchChannelLifecycle(
                        isRunning,
                        hasHistoricalObservation,
                      );
                      const modeOptions =
                        channelLifecycle === 'stopped-historical'
                          ? CHANNEL_MODE_OPTIONS.map((opt) => ({
                              ...opt,
                              triggerLabel: `${t('editor.testbench.rt.lastSnapshotTag')} · ${opt.label}`,
                            }))
                          : CHANNEL_MODE_OPTIONS;
                      return (
                        <>
                          <div className="tb-uds-inline">
                            <span className="tb-field-label">
                              {t('editor.testbench.channelModesTitle')}
                            </span>
                            {channelLifecycle === 'stopped-historical' ? (
                              <span
                                className="tb-rt-tag"
                                data-testid="tb-channel-modes-snapshot-tag"
                              >
                                {t('editor.testbench.rt.lastSnapshotTag')}
                              </span>
                            ) : null}
                          </div>
                          <div className="tb-channel-mode-list">
                            {channels.map((ch) => {
                              const rawMode = snapshot?.channelModes[ch.controllerId];
                              const selectValue =
                                channelLifecycle === 'running'
                                  ? (rawMode ?? 'STARTED')
                                  : channelLifecycle === 'stopped-historical' && rawMode
                                    ? rawMode
                                    : '';
                              const selectPlaceholder =
                                channelLifecycle === 'running'
                                  ? 'STARTED'
                                  : t('editor.testbench.rt.channelNotRunning');
                              const selectTitle =
                                channelLifecycle === 'stopped-historical' && rawMode
                                  ? `${t('editor.testbench.rt.lastSnapshotTag')}: ${rawMode}`
                                  : channelLifecycle !== 'running'
                                    ? t('editor.testbench.rt.channelNotRunning')
                                    : !canInteract
                                      ? interactDisabledReason
                                      : undefined;
                              return (
                                <div key={ch.controllerId} className="tb-channel-mode-item mono">
                                  <span>{ch.name}</span>
                                  <SelectField
                                    variant="cell"
                                    className="tb-compact-select"
                                    ariaLabel={`${ch.name} mode`}
                                    value={selectValue}
                                    placeholder={selectPlaceholder}
                                    title={selectTitle}
                                    disabled={!canInteract}
                                    onValueChange={(next) =>
                                      c.setVirtualEcuChannelMode(
                                        ch.controllerId,
                                        next as TestbenchChannelMode,
                                      )
                                    }
                                    options={modeOptions}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                ) : null}
              </div>
            </CollapsiblePanel>
          </Section>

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
            historicalUdsHistory={historicalUdsHistory}
            buildGeneration={c.testbenchBuildGeneration ?? 0}
            buildVersion={activeBuildVersion}
            selectedDidTarget={effectiveDidTarget}
            onSelectDid={(next) => {
              setLocalDidTarget(next);
              c.setTestbenchSelectedDid?.(next);
            }}
            canInteract={canInteract}
            interactDisabledReason={interactDisabledReason}
            activeTab={udsConsoleTab}
            onTabChange={setUdsConsoleTab}
            onSendUds={handleSendUds}
            onStepMs={(ms) => c.stepVirtualEcu(ms)}
          />
        </div>

        {/* RIGHT: Live Bus Monitor (above fold) + Collapsed Fault Injection & Replay/Bridge */}
        <div
          className="tb-col tb-col-monitor"
          hidden={isCompactLayout && compactPane !== 'monitor'}
        >
          <Section className="tb-pane" aria-label={t('editor.testbench.monitorTitle')}>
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
                  <Button
                    variant="ghost"
                    size="sm"
                    key={key}
                    role="tab"
                    aria-selected={monitorTab === key}
                    className={`seg-btn${monitorTab === key ? ' active' : ''}`}
                    onClick={() => setMonitorTab(key)}
                    data-testid={`tb-tab-${key}`}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <div key={monitorTab} className="view-fade-pane">
              {monitorTab === 'traces' ? (
                <>
                  <FilterBar className="tb-trace-toolbar">
                    <div className="seg-group">
                      {filterChoices.map((choice) => (
                        <Button
                          variant="ghost"
                          size="sm"
                          key={choice.id}
                          className={`seg-btn${traceFilter === choice.id ? ' active' : ''}`}
                          aria-pressed={traceFilter === choice.id}
                          onClick={() => setTraceFilter(choice.id)}
                        >
                          {choice.label}
                        </Button>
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
                      <Button
                        variant="ghost"
                        size="sm"
                        className="tb-jump-btn"
                        onClick={() => {
                          setCurrentId(null);
                          setReferenceId(null);
                          setExpandedTraceState({ scope: capture, ids: [] });
                          setJumpError(null);
                          setSentHandoffWatermark(null);
                          setHighlightedTraceId(null);
                          c.clearTestbenchTraces();
                        }}
                      >
                        {t('editor.testbench.clearTraces')}
                      </Button>
                    </div>
                  </FilterBar>
                  {jumpError && jumpError.surface === 'trace-table' ? (
                    <div
                      className="tb-jump-unresolved-bar"
                      role="status"
                      data-testid="tb-jump-unresolved-notice"
                    >
                      <AlertTriangle size={iconSize.inline - 2} aria-hidden="true" />
                      <span>{jumpError.message}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="tb-trace-decode-dismiss-btn"
                        icon={<X size={iconSize.inline - 2} aria-hidden="true" />}
                        aria-label={t('action.close')}
                        onClick={() => setJumpError(null)}
                      />
                    </div>
                  ) : null}
                  {(current || currentId !== null) && (
                    <TraceInstrument
                      locked={currentId !== null}
                      onResume={() => setCurrentId(null)}
                      traces={visibleTraces}
                      current={current}
                      reference={reference}
                    />
                  )}
                  <div
                    ref={traceTableWrapRef}
                    className="tb-table-wrap"
                    data-testid="tb-trace-list"
                    tabIndex={0}
                    role="region"
                    aria-label={t('editor.testbench.traceTableRegionAria')}
                    onScroll={(event) => {
                      const nextTop = event.currentTarget.scrollTop;
                      traceScrollTopRef.current = nextTop;
                      navMemory.patchTestbench(navProjectKey, { traceScrollTop: nextTop });
                    }}
                  >
                    {visibleTraces.length > 0 ? (
                      (() => {
                        const hasAnyExpandableTrace = visibleTraces.some((item) =>
                          isTraceRowExpandable(item),
                        );
                        return (
                          <table className="tb-trace-table">
                            <thead>
                              <tr>
                                <th className="tb-col-epoch">{t('editor.testbench.colEpoch')}</th>
                                <th className="tb-col-ch">{t('editor.testbench.colChannel')}</th>
                                <th className="tb-col-dir">{t('editor.testbench.colDir')}</th>
                                <th className="tb-col-id">{t('editor.testbench.colCanId')}</th>
                                <th className="tb-col-dlc">{t('editor.testbench.colDlc')}</th>
                                <th className="tb-col-payload">
                                  {t('editor.testbench.colPayload')}
                                </th>
                                <th className="tb-col-action">{t('editor.testbench.colAction')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {visibleTraces.map((tr: TestbenchTraceEntry) => {
                                const rowBaseClass =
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
                                              : '';
                                const rowClass =
                                  [
                                    rowBaseClass,
                                    highlightedTraceId === tr.id ? 'tb-row-handoff-flash' : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ') || undefined;
                                const direction = traceDirection(tr);
                                const dirClass =
                                  direction === 'Tx'
                                    ? 'tb-dir-tx'
                                    : direction === 'Rx'
                                      ? 'tb-dir-rx'
                                      : 'tb-dir-sys';
                                const isLinTrace = tr.kind === 'lin' && Boolean(tr.lin);
                                const linDetails = tr.lin ?? null;
                                const linExpanded = Boolean(expandedLinTraceIds[tr.id]);
                                const expandable = isTraceRowExpandable(tr);
                                const traceExpanded = expandable && expandedTraceIdSet.has(tr.id);
                                const decodePanelId = `${traceDecodeIdPrefix}-trace-${tr.id}`;
                                const linStatusBadge = linDetails
                                  ? linDetails.receptionStatus === 'RX_NO_RESPONSE'
                                    ? {
                                        cls: 'is-warn',
                                        label: t('editor.testbench.lin.statusNoResponse'),
                                      }
                                    : linDetails.receptionStatus === 'RX_ERROR'
                                      ? {
                                          cls: 'is-err',
                                          label: t('editor.testbench.lin.statusChecksumError'),
                                        }
                                      : linDetails.receptionStatus === 'SLEEP_FRAME'
                                        ? {
                                            cls: 'is-muted',
                                            label: t('editor.testbench.lin.statusSleepFrame'),
                                          }
                                        : linDetails.receptionStatus === 'TX_OK' ||
                                            linDetails.receptionStatus === 'RX_OK' ||
                                            linDetails.receptionStatus === 'OPERATIONAL'
                                          ? {
                                              cls: 'is-ok',
                                              label: t('editor.testbench.lin.statusOk'),
                                            }
                                          : {
                                              cls: 'is-muted',
                                              label: t('editor.testbench.lin.statusUnknown'),
                                            }
                                  : null;
                                const linPrefillFrame =
                                  isLinTrace && linDetails
                                    ? (linChannels
                                        .find((ch) => ch.channelKey === linDetails.channelKey)
                                        ?.frames.find(
                                          (f) =>
                                            f.frameId === linDetails.frameId &&
                                            f.slaveResponseSupported,
                                        ) ?? null)
                                    : null;
                                const canJump =
                                  !isLinTrace &&
                                  tr.canId != null &&
                                  (tr.kind === 'can' || tr.kind === 'gateway');
                                return (
                                  <Fragment key={tr.id}>
                                    <tr
                                      className={rowClass}
                                      data-trace-id={tr.id}
                                      data-expanded={traceExpanded ? 'true' : undefined}
                                      data-handoff-flash={
                                        highlightedTraceId === tr.id ? 'true' : undefined
                                      }
                                      data-current={current?.id === tr.id || undefined}
                                      data-reference={reference?.id === tr.id || undefined}
                                      data-testid={isLinTrace ? `tb-lin-trace-${tr.id}` : undefined}
                                      onClick={
                                        isLinTrace
                                          ? () =>
                                              setExpandedLinTraceIds((prev) => ({
                                                ...prev,
                                                [tr.id]: !prev[tr.id],
                                              }))
                                          : undefined
                                      }
                                    >
                                      <td className="mono tb-col-epoch">
                                        <div className="tb-epoch-controls">
                                          {expandable ? (
                                            <Button
                                              variant="ghost"
                                              size="sm"
                                              className="tb-trace-expand-btn"
                                              icon={
                                                <ChevronRight
                                                  size={14}
                                                  className="collapsible-chevron"
                                                  data-open={traceExpanded ? 'true' : 'false'}
                                                  aria-hidden="true"
                                                />
                                              }
                                              aria-expanded={traceExpanded}
                                              aria-controls={decodePanelId}
                                              aria-label={t(
                                                traceExpanded
                                                  ? 'editor.testbench.traceDecode.collapseAria'
                                                  : 'editor.testbench.traceDecode.expandAria',
                                                { id: tr.id },
                                              )}
                                              title={t(
                                                traceExpanded
                                                  ? 'editor.testbench.traceDecode.collapseAria'
                                                  : 'editor.testbench.traceDecode.expandAria',
                                                { id: tr.id },
                                              )}
                                              data-testid={`tb-trace-expand-${tr.id}`}
                                              onClick={(event) => {
                                                event.stopPropagation();
                                                toggleTraceExpanded(tr.id);
                                              }}
                                            />
                                          ) : hasAnyExpandableTrace ? (
                                            <span
                                              className="tb-trace-expand-spacer"
                                              aria-hidden="true"
                                            />
                                          ) : null}
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="tb-pin"
                                            icon={<Pin size={14} />}
                                            aria-pressed={reference?.id === tr.id}
                                            aria-label={t('editor.testbench.reference', {
                                              id: tr.id,
                                            })}
                                            title={t('editor.testbench.reference', { id: tr.id })}
                                            onClick={(event) => {
                                              event.stopPropagation();
                                              setReferenceId(
                                                reference?.id === tr.id ? null : tr.id,
                                              );
                                            }}
                                          />
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="tb-time"
                                            aria-label={`${t('editor.testbench.currentFrame')} #${tr.id} · ${tr.epochMs} ms`}
                                            aria-current={current?.id === tr.id || undefined}
                                            aria-pressed={currentId === tr.id}
                                            onClick={(event) => {
                                              event.stopPropagation();
                                              setCurrentId(currentId === tr.id ? null : tr.id);
                                            }}
                                          >
                                            {tr.epochMs} ms
                                          </Button>
                                        </div>
                                      </td>
                                      <td className="mono tb-col-ch">{tr.channelName}</td>
                                      <td className={`mono tb-col-dir ${dirClass}`}>
                                        {tr.direction}
                                      </td>
                                      <td className="mono tb-col-id">
                                        {traceIdentifier(tr)}
                                        {tr.fd ? ' FD' : ''}
                                      </td>
                                      <td className="mono tb-col-dlc">
                                        {isLinTrace || tr.canId != null ? `${tr.dlc} B` : '—'}
                                      </td>
                                      <td className="tb-col-payload">
                                        {isLinTrace && linDetails ? (
                                          <>
                                            <div className="tb-lin-payload">
                                              {linStatusBadge ? (
                                                <span
                                                  className={`tb-lin-status-badge ${linStatusBadge.cls}`}
                                                  data-testid={`tb-lin-status-${tr.id}`}
                                                >
                                                  {linStatusBadge.label}
                                                </span>
                                              ) : null}
                                              {linDetails.receptionStatus === 'RX_NO_RESPONSE' ? (
                                                <span className="mono secondary">—</span>
                                              ) : !linDetails.payloadValid &&
                                                linDetails.hasWireBytes ? (
                                                <span
                                                  className="mono tb-invalid-wire"
                                                  data-testid={`tb-lin-wire-invalid-${tr.id}`}
                                                >
                                                  {t('editor.testbench.lin.wireBytesNote', {
                                                    bytes: tr.payloadHex,
                                                  })}
                                                </span>
                                              ) : (
                                                <span className="tb-payload-hex mono">
                                                  {tr.payloadHex}
                                                </span>
                                              )}
                                            </div>
                                            <div className="tb-payload-summary">{tr.summary}</div>
                                            {linExpanded ? (
                                              <div
                                                className="tb-lin-trace-expand mono"
                                                data-testid={`tb-lin-expand-${tr.id}`}
                                              >
                                                <span>
                                                  {t('editor.testbench.lin.tracePid')}: 0x
                                                  {linDetails.pid
                                                    .toString(16)
                                                    .toUpperCase()
                                                    .padStart(2, '0')}
                                                </span>
                                                <span>
                                                  {t('editor.testbench.lin.traceChecksum')}:{' '}
                                                  {linDetails.checksumModel} (0x
                                                  {linDetails.wireChecksum
                                                    .toString(16)
                                                    .toUpperCase()
                                                    .padStart(2, '0')}
                                                  )
                                                </span>
                                                {linDetails.scheduleHandle != null ? (
                                                  <span>
                                                    {t('editor.testbench.lin.traceSlot')}:{' '}
                                                    {linDetails.scheduleName ??
                                                      `#${linDetails.scheduleHandle}`}
                                                    {linDetails.entryIndex != null
                                                      ? ` #${linDetails.entryIndex}`
                                                      : ''}
                                                  </span>
                                                ) : null}
                                                <span>
                                                  {t('editor.testbench.lin.traceSeq')}: #
                                                  {linDetails.sequence}
                                                </span>
                                              </div>
                                            ) : null}
                                          </>
                                        ) : (
                                          <>
                                            <div className="tb-payload-hex mono">
                                              {tr.payloadHex}
                                            </div>
                                            <div className="tb-payload-summary">{tr.summary}</div>
                                          </>
                                        )}
                                      </td>
                                      <td className="tb-col-action">
                                        {canJump ? (
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="tb-jump-btn"
                                            onClick={(event) => {
                                              event.stopPropagation();
                                              handleCommDefinitionJump(
                                                {
                                                  frameId: tr.frameId,
                                                  frameName: tr.frameName,
                                                  channelName: tr.channelName,
                                                  channelId: tr.channelId,
                                                  canId: tr.canId,
                                                  extended: tr.extended,
                                                  fd: tr.fd,
                                                  direction: tr.direction,
                                                  preferredSignalId:
                                                    tr.signals.length === 1
                                                      ? tr.signals[0]!.signalId
                                                      : null,
                                                },
                                                'trace-table',
                                                tr.id,
                                              );
                                            }}
                                          >
                                            {t('editor.testbench.jumpBitGrid')}
                                          </Button>
                                        ) : linPrefillFrame && linDetails ? (
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="tb-jump-btn"
                                            data-testid={`tb-lin-prefill-${tr.id}`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setCanExpanded(true);
                                              setSelectedStimulusBus(
                                                `lin:${linDetails.channelKey}`,
                                              );
                                              setLinPrefill({
                                                channelKey: linDetails.channelKey,
                                                frameId: linDetails.frameId,
                                                payloadHex: linDetails.payloadValid
                                                  ? tr.payloadHex
                                                  : '',
                                                seq: ++linPrefillSeqRef.current,
                                              });
                                              if (isCompactLayout) {
                                                setCompactPane('stimulus');
                                              }
                                              setPendingFocusRequest({
                                                kind: 'lin-prefill',
                                                seq: ++focusRequestSeqRef.current,
                                              });
                                            }}
                                          >
                                            {t('editor.testbench.lin.prefillResponse')}
                                          </Button>
                                        ) : (
                                          <span className="secondary">—</span>
                                        )}
                                      </td>
                                    </tr>
                                    {traceExpanded ? (
                                      <TestbenchTraceDecodeRow
                                        trace={tr}
                                        detailId={decodePanelId}
                                        targetSignalId={resolvedHandoffSignal?.id ?? null}
                                        sameBuildMetadataBySignalId={sameBuildMetadataBySignalId}
                                        onJumpToSignalDefinition={(traceEntry, sig) =>
                                          handleCommDefinitionJump(
                                            {
                                              signalId: sig.signalId,
                                              signalName: sig.signalName,
                                              frameId: traceEntry.frameId ?? sig.frameId,
                                              frameName: traceEntry.frameName ?? sig.frameName,
                                              channelName:
                                                traceEntry.channelName || sig.channelName,
                                              channelId: traceEntry.channelId ?? sig.channelId,
                                              canId: traceEntry.canId,
                                              extended: traceEntry.extended,
                                              fd: traceEntry.fd,
                                              direction: traceEntry.direction || sig.direction,
                                            },
                                            'trace-decode',
                                            traceEntry.id,
                                          )
                                        }
                                        jumpErrorMessage={
                                          jumpError?.surface === 'trace-decode' &&
                                          jumpError.traceId === tr.id
                                            ? jumpError.message
                                            : null
                                        }
                                        onDismissJumpError={() => setJumpError(null)}
                                      />
                                    ) : null}
                                  </Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        );
                      })()
                    ) : unfilteredTraces.length > 0 ? (
                      <div className="tb-empty" data-testid="tb-empty-filtered">
                        <p>
                          {t('editor.testbench.emptyTracesFiltered', {
                            filter:
                              filterChoices.find((choice) => choice.id === traceFilter)?.label ??
                              traceFilter,
                          })}
                        </p>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="tb-jump-btn"
                          onClick={() => setTraceFilter('ALL')}
                        >
                          {t('editor.testbench.resetFilter')}
                        </Button>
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
                <>
                  {jumpError && jumpError.surface === 'signals-table' ? (
                    <div
                      className="tb-jump-unresolved-bar"
                      role="status"
                      data-testid="tb-jump-unresolved-notice"
                    >
                      <AlertTriangle size={iconSize.inline - 2} aria-hidden="true" />
                      <span>{jumpError.message}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="tb-trace-decode-dismiss-btn"
                        icon={<X size={iconSize.inline - 2} aria-hidden="true" />}
                        aria-label={t('action.close')}
                        onClick={() => setJumpError(null)}
                      />
                    </div>
                  ) : null}
                  <div
                    className="tb-table-wrap"
                    data-testid="tb-signal-table"
                    tabIndex={0}
                    role="region"
                    aria-label={t('editor.testbench.signalTableRegionAria')}
                  >
                    {signalRows.length > 0 ? (
                      <table className="tb-trace-table tb-signal-watch-table">
                        <thead>
                          <tr>
                            <th className="tb-sig-col-name">
                              {t('editor.testbench.colSignalName')}
                            </th>
                            <th className="tb-sig-col-frame">
                              {t('editor.testbench.colFrameName')}
                            </th>
                            <th className="tb-sig-col-val">{t('editor.testbench.colValue')}</th>
                            <th className="tb-sig-col-type">{t('editor.testbench.colType')}</th>
                            <th className="tb-col-epoch">{t('editor.testbench.colUpdated')}</th>
                            <th className="tb-col-action">{t('editor.testbench.colAction')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {signalRows.map((sig) => {
                            const kind = effectiveSignalKind(sig);
                            const displayFloat =
                              sig.displayValue ||
                              (typeof sig.floatValue === 'number'
                                ? formatFloat32Display(sig.floatValue)
                                : formatFloat32Display(bitsToFloat32(sig.rawValue)));
                            const boolFlag =
                              typeof sig.boolValue === 'boolean'
                                ? sig.boolValue
                                : sig.rawValue !== 0;
                            const bytesHex = sig.bytesHex ?? sig.displayValue ?? sig.hexValue;
                            const parsedBytes =
                              kind === 'uint8_n' ? parseHexPayload(bytesHex) : null;
                            const byteLen = parsedBytes?.ok ? parsedBytes.bytes.length : null;
                            return (
                              <tr
                                key={sig.signalId}
                                data-signal-kind={kind}
                                data-signal-group={sig.signalGroup ?? undefined}
                              >
                                <td className="mono tb-sig-col-name" title={sig.signalName}>
                                  <div className="tb-sig-cell-stack">
                                    <span className="tb-sig-cell-primary">{sig.signalName}</span>
                                    {sig.signalGroup ? (
                                      <span
                                        className="tb-sig-group-tag mono"
                                        data-signal-group-badge={sig.signalGroup}
                                        title={t('editor.testbench.signalGroupMemberHint', {
                                          group: sig.signalGroup,
                                        })}
                                      >
                                        <Layers size={10} aria-hidden="true" />
                                        <span className="tb-sig-group-label">
                                          {sig.signalGroup}
                                        </span>
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                                <td className="mono tb-sig-col-frame" title={sig.frameName}>
                                  <div className="tb-sig-cell-stack">
                                    <span className="tb-sig-cell-primary">{sig.frameName}</span>
                                    <span className="tb-sig-frame-sub">
                                      <span>{sig.channelName}</span>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        className={
                                          sig.direction === 'tx' ? 'tb-dir-tx' : 'tb-dir-rx'
                                        }
                                      >
                                        {sig.direction === 'tx' ? 'Tx' : 'Rx'}
                                      </span>
                                    </span>
                                  </div>
                                </td>
                                <td className="mono tb-sig-col-val">
                                  <div className="tb-sig-val-stack">
                                    {kind === 'float32' ? (
                                      <>
                                        <strong>{displayFloat}</strong>
                                        <span className="secondary tb-sig-val-sub">
                                          {sig.hexValue}
                                        </span>
                                      </>
                                    ) : kind === 'boolean' ? (
                                      <>
                                        <span
                                          className={`tb-bool-pill ${boolFlag ? 'is-true' : 'is-false'}`}
                                        >
                                          {boolFlag ? 'TRUE' : 'FALSE'}
                                        </span>
                                        <span className="secondary tb-sig-val-sub">
                                          {sig.hexValue}
                                        </span>
                                      </>
                                    ) : kind === 'uint8_n' ? (
                                      <>
                                        <strong className="tb-bytes-val">{bytesHex}</strong>
                                        {byteLen != null ? (
                                          <span className="secondary tb-sig-val-sub">
                                            {byteLen} B
                                          </span>
                                        ) : null}
                                      </>
                                    ) : (
                                      (() => {
                                        const catSig =
                                          catalogSignalById.get(sig.signalId) ??
                                          catalogSignalById.get(sig.signalName);
                                        const sigScaling = resolveSignalScaling(
                                          catSig ?? {},
                                          sameBuildMetadataBySignalId.get(sig.signalId)
                                            ?.commScalingMeta ?? null,
                                        );
                                        const phys = formatPhysicalValue(sig.rawValue, sigScaling);
                                        return phys ? (
                                          <>
                                            <strong>{phys}</strong>
                                            <span className="secondary tb-sig-val-sub">
                                              {sig.rawValue} {t('editor.testbench.signalRawUnit')} ·{' '}
                                              {sig.hexValue}
                                            </span>
                                          </>
                                        ) : (
                                          <>
                                            <strong>
                                              {sig.rawValue} {t('editor.testbench.signalRawUnit')}
                                            </strong>
                                            <span className="secondary tb-sig-val-sub">
                                              {sig.hexValue}
                                            </span>
                                          </>
                                        );
                                      })()
                                    )}
                                  </div>
                                </td>
                                <td className="mono tb-sig-col-type">{sig.nativeType}</td>
                                <td className="mono tb-col-epoch">{sig.updatedEpochMs} ms</td>
                                <td className="tb-col-action">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="tb-jump-btn"
                                    onClick={() => {
                                      const catFrame = catalogFrameById.get(sig.frameId) ?? null;
                                      handleCommDefinitionJump(
                                        {
                                          signalId: sig.signalId,
                                          signalName: sig.signalName,
                                          frameId: sig.frameId,
                                          frameName: sig.frameName,
                                          channelName: sig.channelName,
                                          channelId: sig.channelId,
                                          canId: catFrame?.canId ?? null,
                                          extended: catFrame?.extended ?? null,
                                          fd: catFrame?.fd ?? null,
                                          direction: sig.direction,
                                        },
                                        'signals-table',
                                      );
                                    }}
                                  >
                                    {t('editor.testbench.jumpBitGrid')}
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : (
                      <p className="tb-empty">{t('editor.testbench.emptySignals')}</p>
                    )}
                  </div>
                </>
              ) : null}

              {monitorTab === 'uds' ? (
                <TestbenchUdsMonitor
                  diag={diag}
                  udsHistory={udsHistory}
                  historicalUdsHistory={historicalUdsHistory}
                  buildGeneration={c.testbenchBuildGeneration ?? 0}
                  selectedDidTarget={effectiveDidTarget}
                  bufferBytes={diag?.bufferBytes ?? 64}
                  canInteract={canInteract}
                  onSendUds={handleSendUds}
                  onStepMs={(ms) => c.stepVirtualEcu(ms)}
                  onSelectUdsTab={handleSelectUdsTabFromMonitor}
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
                      <p className="tb-field-label">{t('editor.testbench.hostLogSection')}</p>
                      <OwnedLog
                        text={snapshot.rawLogTail.join('\n')}
                        label={t('editor.testbench.hostLogSection')}
                      />
                    </div>
                  ) : null}
                  {!c.testbenchBuildLog && !snapshot?.rawLogTail.length ? (
                    <p className="tb-empty">{t('editor.testbench.emptyLogs')}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Section>

          <TestbenchRuntimePanel
            observation={snapshot?.runtimeObservation ?? null}
            diagnostic={diag}
            isRunning={isRunning}
            catalogAvailable={Boolean(snapshot?.catalog)}
            dtcReadContext={
              c.testbenchDtcReadContext &&
              (!c.testbenchDtcReadContext.sessionId ||
                c.testbenchDtcReadContext.sessionId === (snapshot?.sessionId ?? null))
                ? c.testbenchDtcReadContext
                : deriveDtcReadContextFromHistory(
                    udsHistory,
                    snapshot?.sessionId ?? null,
                    snapshot?.runtimeObservation?.dtcSummary?.queriedEpochMs ?? null,
                  )
            }
            channels={channels}
            channelModes={snapshot?.channelModes ?? {}}
            nmChannels={nmChannelStates}
            canInteract={canInteract}
            interactDisabledReason={interactDisabledReason}
            onRefreshDtcs={() => c.refreshVirtualEcuDtcs()}
            assemblyProjection={c.assemblyProjection}
            linDroppedEvents={snapshot?.linDroppedEvents ?? 0}
            bridgeDroppedFrames={
              snapshot?.bridgeStatus ? snapshot.bridgeStatus.droppedFrames : null
            }
          />

          <TestbenchFaultPanel
            channels={channels}
            channelModes={snapshot?.channelModes ?? {}}
            rxFrames={rxFrames}
            mutedRxFrames={snapshot?.runtimeObservation?.mutedRxFrames ?? []}
            isRunning={isRunning}
            hasHistoricalObservation={Boolean(!isRunning && snapshot?.runtimeObservation)}
            canInteract={canInteract}
            interactDisabledReason={interactDisabledReason}
            onSetRxMute={(req) => c.setVirtualEcuRxMute(req)}
            onSetChannelMode={(chId, mode) => c.setVirtualEcuChannelMode(chId, mode)}
          />

          <TestbenchBridgeReplayPanel
            channels={channels}
            bridgeStatus={snapshot?.bridgeStatus ?? null}
            lastReplaySummary={snapshot?.lastReplaySummary ?? null}
            canInteract={canInteract}
            onReplayTrace={(req) => c.replayVirtualEcuTrace(req)}
            onStartBridge={(req) => c.startVirtualEcuBridge(req)}
            onStopBridge={() => c.stopVirtualEcuBridge()}
          />
        </div>
      </div>

      <BatchBar controller={c} />
    </div>
  );
}
