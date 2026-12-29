import type { Text } from '../../i18n';
import type { Notice } from '../../shared/ui/forms';
import type {
  BuildResult,
  BuildTarget,
  DeliveryMode,
  ExternalSdkBuildReport,
  ExternalSdkProbeReport,
  ExternalSourceCheck,
  GenerateResult,
  GenerationPreview,
  Issue,
  PreflightReport,
  SavePreview,
  TestbenchSessionSnapshot,
  UdsResponseView,
  VirtualResult,
} from '../../ipc/types';
import type { Stage, StageRecord } from './stages';
import type { ApplicationInitializationPreview } from '../../ipc/types';
import type { ExternalSdkProbeFailure } from './externalSdkStatus';
import { stageDefaults } from './stages';

export type TestbenchHistoricalUdsEntry = {
  response: UdsResponseView;
  expectedBytes?: number | null;
  buildGeneration: number;
  buildFingerprint: string | null;
};

export function parseSingleDidReadRequest(requestHex: string | null | undefined): number | null {
  if (typeof requestHex !== 'string') return null;
  const trimmed = requestHex.trim();
  if (!trimmed || trimmed === '-') return null;
  const bytes: number[] = [];
  for (const token of trimmed.split(/[\s,\-:;]+/)) {
    if (!token) continue;
    const hexPart = token.startsWith('0x') || token.startsWith('0X') ? token.slice(2) : token;
    if (!hexPart || !/^[0-9a-fA-F]+$/.test(hexPart) || hexPart.length % 2 !== 0) {
      return null;
    }
    for (let i = 0; i < hexPart.length; i += 2) {
      bytes.push(Number.parseInt(hexPart.slice(i, i + 2), 16));
      if (bytes.length > 3) return null;
    }
  }
  if (bytes.length !== 3 || bytes[0] !== 0x22) return null;
  return ((bytes[1]! << 8) | bytes[2]!) & 0xffff;
}

export type TestbenchUnexpectedExitView = {
  generation: number;
  sessionId: string | null;
  error: Text;
};

export type TestbenchChannelLifecycle = 'running' | 'stopped-idle' | 'stopped-historical';

export function resolveTestbenchChannelLifecycle(
  isRunning: boolean,
  hasHistoricalObservation: boolean,
): TestbenchChannelLifecycle {
  if (isRunning) return 'running';
  return hasHistoricalObservation ? 'stopped-historical' : 'stopped-idle';
}

export type TestbenchDtcReadContext =
  | {
      kind: 'full-read';
      maskHex: 'FF';
      epochMs: number | null;
      sessionId: string | null;
    }
  | {
      kind: 'filtered-read';
      maskHex: string;
      epochMs: number | null;
      sessionId: string | null;
    }
  | {
      kind: 'cleared-unverified';
      groupHex: string;
      epochMs: number | null;
      sessionId: string | null;
    };

function parseUdsRequestHexBytes(requestHex: string | null | undefined): number[] | null {
  if (typeof requestHex !== 'string') return null;
  const trimmed = requestHex.trim();
  if (!trimmed || trimmed === '-') return null;
  const bytes: number[] = [];
  for (const token of trimmed.split(/[\s,\-:;]+/)) {
    if (!token) continue;
    const hexPart = token.startsWith('0x') || token.startsWith('0X') ? token.slice(2) : token;
    if (!hexPart || !/^[0-9a-fA-F]+$/.test(hexPart) || hexPart.length % 2 !== 0) {
      return null;
    }
    for (let i = 0; i < hexPart.length; i += 2) {
      bytes.push(Number.parseInt(hexPart.slice(i, i + 2), 16));
    }
  }
  return bytes.length > 0 ? bytes : null;
}

export function classifyDtcUdsResponse(
  requestHex: string | null | undefined,
  response: Pick<UdsResponseView, 'status' | 'requestHex' | 'epochMs'> | null | undefined,
  queriedEpochMs: number | null,
  sessionId: string | null,
): TestbenchDtcReadContext | null {
  if (!response || response.status !== 'positive') return null;
  const bytes = parseUdsRequestHexBytes(requestHex ?? response.requestHex);
  if (!bytes || bytes.length === 0) return null;
  const epochMs = queriedEpochMs ?? response.epochMs ?? null;
  if (bytes[0] === 0x19 && bytes.length >= 3 && bytes[1] === 0x02) {
    const maskHex = bytes[2]!.toString(16).toUpperCase().padStart(2, '0');
    if (maskHex === 'FF') {
      return { kind: 'full-read', maskHex: 'FF', epochMs, sessionId };
    }
    return { kind: 'filtered-read', maskHex, epochMs, sessionId };
  }
  if (bytes[0] === 0x14) {
    const groupBytes = bytes.slice(1, 4);
    const groupHex =
      groupBytes.length > 0
        ? groupBytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
        : 'FF FF FF';
    return { kind: 'cleared-unverified', groupHex, epochMs, sessionId };
  }
  return null;
}

export function deriveDtcReadContextFromHistory(
  udsHistory: readonly UdsResponseView[],
  sessionId: string | null,
  queriedEpochMs: number | null,
): TestbenchDtcReadContext | null {
  for (const item of udsHistory) {
    const ctx = classifyDtcUdsResponse(item.requestHex, item, item.epochMs ?? null, sessionId);
    if (!ctx) continue;
    if (queriedEpochMs != null && ctx.epochMs != null && ctx.epochMs !== queriedEpochMs) {
      return null;
    }
    return ctx;
  }
  return null;
}

export type WorkbenchTestbenchSnapshot = TestbenchSessionSnapshot & {
  sessionGeneration?: number | null;
  unexpectedExit?: TestbenchUnexpectedExitView | null;
};

export type TestbenchDidTargetContext = {
  didHex: string;
  didNumeric: number | null;
  didName: string | null;
  expectedByteLength: number | null;
  buildVersion: string | null;
};

export type GenerationPreviewInvalidationReason = 'missing' | 'stale' | 'confirm-stale';

export type GenerationPreviewInvalidation = {
  /** Exact GenerationPreview instance invalidated; isolates lock strictly to this preview object. */
  preview: GenerationPreview;
  /** Structured trigger source that invalidated this preview. */
  reason: GenerationPreviewInvalidationReason;
  /** Optional structured backend reason text (e.g. backend.generation.preview_stale). */
  detail?: Text | null;
};

export type DeliveryState = {
  stages: Record<Stage, StageRecord>;
  generated: GenerateResult | null;
  generationPreview: GenerationPreview | null;
  generationPreviewPath: string;
  generationPreviewInvalidation: GenerationPreviewInvalidation | null;
  generationKind: 'project' | 'handoff';
  deliveryMode: DeliveryMode;
  withAppTests: boolean;
  buildTarget: BuildTarget;
  buildDirectory: string;
  built: BuildResult | null;
  virtualResult: VirtualResult | null;
  operationIssues: Issue[];
  savePreview: SavePreview | null;
  savePreviewError: NonNullable<Notice> | null;
  previewPath: string;
  ecuOutputDirectory: string;
  ecuImportDirectory: string;
  externalSdkDirectory: string;
  externalMcalArMinor: number | null;
  externalSdkProbe: ExternalSdkProbeReport | null;
  externalSdkProbeError: ExternalSdkProbeFailure | null;
  externalSdkProbing: boolean;
  externalSdkBuild: ExternalSdkBuildReport | null;
  externalSdkFocusSeq: number;
  externalSdkFocusRequestId: number | null;
  handoffImportOpen: boolean;
  handoffImportDestination: string;
  preflight: PreflightReport | null;
  applicationPreview: ApplicationInitializationPreview | null;
  applicationWarnings: Text[];
  applicationRecoveryFiles: string[];
  testbenchSnapshot: WorkbenchTestbenchSnapshot | null;
  testbenchBuildLog: string;
  testbenchBuildGeneration: number;
  testbenchBuildFingerprint: string | null;
  testbenchError: Text | null;
  testbenchRejection: string | null;
  testbenchUdsHistory: UdsResponseView[];
  testbenchHistoricalUdsHistory: TestbenchHistoricalUdsEntry[];
  testbenchDtcReadContext?: TestbenchDtcReadContext | null;
  testbenchSelectedDid: TestbenchDidTargetContext | null;
  testbenchClearedBeforeId: number;
  testbenchExternalDiff: ExternalSourceCheck | null;
  testbenchExternalDiffPath: string;
  testbenchExternalDiffOpen: boolean;
  testbenchExternalUnsavedPromptOpen: boolean;
};

export function initialDeliveryState(): DeliveryState {
  return {
    stages: stageDefaults,
    generated: null,
    generationPreview: null,
    generationPreviewPath: '',
    generationPreviewInvalidation: null,
    generationKind: 'project',
    deliveryMode: 'standalone-virtual-ecu',
    withAppTests: false,
    buildTarget: 'windows-x64-controlled-v1',
    buildDirectory: '',
    built: null,
    virtualResult: null,
    operationIssues: [],
    savePreview: null,
    savePreviewError: null,
    previewPath: '',
    ecuOutputDirectory: '',
    ecuImportDirectory: '',
    externalSdkDirectory: '',
    externalMcalArMinor: null,
    externalSdkProbe: null,
    externalSdkProbeError: null,
    externalSdkProbing: false,
    externalSdkBuild: null,
    externalSdkFocusSeq: 0,
    externalSdkFocusRequestId: null,
    handoffImportOpen: false,
    handoffImportDestination: '',
    preflight: null,
    applicationPreview: null,
    applicationWarnings: [],
    applicationRecoveryFiles: [],
    testbenchSnapshot: null,
    testbenchBuildLog: '',
    testbenchBuildGeneration: 0,
    testbenchBuildFingerprint: null,
    testbenchError: null,
    testbenchRejection: null,
    testbenchUdsHistory: [],
    testbenchHistoricalUdsHistory: [],
    testbenchDtcReadContext: null,
    testbenchSelectedDid: null,
    testbenchClearedBeforeId: 0,
    testbenchExternalDiff: null,
    testbenchExternalDiffPath: '',
    testbenchExternalDiffOpen: false,
    testbenchExternalUnsavedPromptOpen: false,
  };
}
