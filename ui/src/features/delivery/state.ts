import type { Text } from '../../i18n';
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

export type DeliveryState = {
  stages: Record<Stage, StageRecord>;
  generated: GenerateResult | null;
  generationPreview: GenerationPreview | null;
  generationPreviewPath: string;
  generationKind: 'project' | 'handoff';
  deliveryMode: DeliveryMode;
  withAppTests: boolean;
  buildTarget: BuildTarget;
  buildDirectory: string;
  built: BuildResult | null;
  virtualResult: VirtualResult | null;
  operationIssues: Issue[];
  savePreview: SavePreview | null;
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
    generationKind: 'project',
    deliveryMode: 'standalone-virtual-ecu',
    withAppTests: false,
    buildTarget: 'windows-x64-controlled-v1',
    buildDirectory: '',
    built: null,
    virtualResult: null,
    operationIssues: [],
    savePreview: null,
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
    testbenchSelectedDid: null,
    testbenchClearedBeforeId: 0,
    testbenchExternalDiff: null,
    testbenchExternalDiffPath: '',
    testbenchExternalDiffOpen: false,
    testbenchExternalUnsavedPromptOpen: false,
  };
}
