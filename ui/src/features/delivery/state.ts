import type { Text } from '../../i18n';
import type {
  BuildResult,
  BuildTarget,
  DeliveryMode,
  ExternalSdkBuildReport,
  ExternalSdkProbeReport,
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
import { stageDefaults } from './stages';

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
  externalSdkProbe: ExternalSdkProbeReport | null;
  externalSdkBuild: ExternalSdkBuildReport | null;
  handoffImportOpen: boolean;
  handoffImportDestination: string;
  preflight: PreflightReport | null;
  applicationPreview: ApplicationInitializationPreview | null;
  applicationWarnings: Text[];
  applicationRecoveryFiles: string[];
  testbenchSnapshot: TestbenchSessionSnapshot | null;
  testbenchBuildLog: string;
  testbenchError: Text | null;
  testbenchRejection: string | null;
  testbenchUdsHistory: UdsResponseView[];
  testbenchClearedBeforeId: number;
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
    externalSdkProbe: null,
    externalSdkBuild: null,
    handoffImportOpen: false,
    handoffImportDestination: '',
    preflight: null,
    applicationPreview: null,
    applicationWarnings: [],
    applicationRecoveryFiles: [],
    testbenchSnapshot: null,
    testbenchBuildLog: '',
    testbenchError: null,
    testbenchRejection: null,
    testbenchUdsHistory: [],
    testbenchClearedBeforeId: 0,
  };
}
