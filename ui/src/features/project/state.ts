import type { WorkspaceView } from '../../ipc/types';
import type { CatalogConfirmation, DocumentTab, DraftGuard } from './projectTypes';
import type {
  AssemblyProjection,
  CanChannelRemovalPreview,
  DbcChannelAdditionPreview,
  DbcChannelAdditionRequest,
  DbcChannelInput,
  DbcDeltaPreview,
  DbcExportBundle,
  DbcInspectionReport,
  DbcProjectCreationPreview,
  GatewayProjection,
  LdfWorkspaceImportPreview,
  LdfWorkspaceImportRequest,
  LinCommunicationProjection,
  NetworkTextEncoding,
  ProjectCreationPreview,
  ProjectProjection,
  WorkspaceDbcChannelInfo,
} from '../../ipc/types';
import type { DbcAddFdMode, DbcAddPreviewInputs, DbcDialogMode } from './dbcDialogHelpers';
import type { Notice } from '../../shared/ui/forms';
import { fieldState } from './projectGroups';

export type CanChannelRemovalTarget = {
  id?: string;
  clusterPath: string;
  channelName: string;
  physicalChannelPath?: string | null;
  adjacentChannel: string | null;
};

export type DbcBlueprintRxSelection = {
  channelName: string;
  channelSourceId: string;
  messageName: string;
  messageSourceId: string;
  canId: number;
  extended: boolean;
  signalName: string;
  signalSourceId: string;
  startBit: number;
  bitLength: number;
};

export type DbcPostCreateRxCandidate = {
  channelId: string;
  channelName: string;
  frameId: string;
  frameName: string;
  canIdDisplay: string;
  signalId: string;
  signalName: string;
  startBit: number;
  bitLength: number;
};

export type DbcPostCreateSignalHandoff =
  | {
      kind: 'no-rx-selected';
      projectName: string;
      hasRxSignals: boolean;
    }
  | {
      kind: 'ambiguous-rx';
      selected: DbcBlueprintRxSelection;
      candidates: DbcPostCreateRxCandidate[];
    };

export type ProjectionLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export type ProjectState = {
  workspace: WorkspaceView | null;
  projection: ProjectProjection | null;
  projectionStatus: ProjectionLoadStatus;
  projectionError: import('../../i18n').Text | null;
  assemblyProjection: AssemblyProjection | null;
  assemblyProjectionStatus: ProjectionLoadStatus;
  assemblyProjectionError: import('../../i18n').Text | null;
  assemblyProjectionFingerprint: string | null;
  gatewayProjection: GatewayProjection | null;
  gatewayProjectionStatus: ProjectionLoadStatus;
  gatewayProjectionError: import('../../i18n').Text | null;
  gatewayProjectionFingerprint: string | null;
  linProjection: LinCommunicationProjection | null;
  linProjectionStatus: ProjectionLoadStatus;
  linProjectionError: import('../../i18n').Text | null;
  linProjectionFingerprint: string | null;
  ldfImportOpen: boolean;
  ldfImportRequest: LdfWorkspaceImportRequest;
  ldfImportPreview: LdfWorkspaceImportPreview | null;
  ldfImportPreviewKey: string;
  ldfImportDiffPath: string;
  ldfImportReloadNeeded: boolean;
  /** An acknowledged integration edit whose save state has not been read yet. */
  integrationSavePending: boolean;
  memberProjectPath: string | null;
  /** Field states of the last clean projection, by field ID. */
  savedValues: Record<string, string> | null;
  source: 'empty' | 'import' | 'dbc' | 'save-as';
  projectName: string;
  projectDirectory: string;
  initAppScaffold: boolean;
  pendingLdfPath: string | null;
  importPaths: string[];
  importPathText: string;
  dbcChannels: DbcChannelInput[];
  dbcPathText: string;
  dbcEcuNode: string;
  dbcEncoding: NetworkTextEncoding;
  dbcInspecting: boolean;
  dbcInspection: DbcInspectionReport | null;
  dbcProjectPreview: DbcProjectCreationPreview | null;
  dbcSelectedRxSignal: DbcBlueprintRxSelection | null;
  dbcPostCreateHandoff: DbcPostCreateSignalHandoff | null;
  dbcExportPreview: DbcExportBundle | null;
  dbcExportDirectory: string;
  dbcDeltaOpen: boolean;
  dbcDialogMode: DbcDialogMode;
  dbcDeltaChannels: WorkspaceDbcChannelInfo[];
  dbcDeltaTargetChannel: string;
  dbcDeltaPath: string;
  dbcDeltaEcuNode: string;
  dbcDeltaEncoding: NetworkTextEncoding;
  dbcDeltaPreview: DbcDeltaPreview | null;
  dbcDeltaPreviewInputs: {
    targetChannel: string;
    dbcPath: string;
    ecuNode: string;
    encoding: NetworkTextEncoding;
  } | null;
  dbcDeltaDiffPath: string;
  dbcAddPath: string;
  dbcAddChannelName: string;
  dbcAddEcuNode: string;
  dbcAddFdMode: DbcAddFdMode;
  dbcAddNominalBitrate: string;
  dbcAddDataBitrate: string;
  dbcAddEncoding: NetworkTextEncoding;
  dbcAddPreview: DbcChannelAdditionPreview | null;
  dbcAddPreviewInputs: DbcAddPreviewInputs | null;
  dbcAddPreviewRequest: DbcChannelAdditionRequest | null;
  dbcAddDiffPath: string;
  canChannelRemovalOpen: boolean;
  canChannelRemovalTarget: CanChannelRemovalTarget | null;
  canChannelRemovalPreview: CanChannelRemovalPreview | null;
  canChannelRemovalError: Notice;
  canChannelRemovalDiffPath: string;
  projectPreview: ProjectCreationPreview | null;
  projectPreviewKind: 'create' | 'save-as' | 'dbc';
  objectSelection: string[];
  activeObjectId: string | null;
  /** Parameter whose grid row has focus; the inspector describes it. */
  activeFieldId: string | null;
  activeSourceId: string | null;
  sourceText: string | null;
  tabs: DocumentTab[];
  activeDocument: DocumentTab;
  guard: DraftGuard | null;
  catalogConfirmation: CatalogConfirmation | null;
  replacementReady: boolean;
  savingForReplacement: boolean;
};

export function initialProjectState(): ProjectState {
  return {
    workspace: null,
    projection: null,
    projectionStatus: 'idle',
    projectionError: null,
    assemblyProjection: null,
    assemblyProjectionStatus: 'idle',
    assemblyProjectionError: null,
    assemblyProjectionFingerprint: null,
    gatewayProjection: null,
    gatewayProjectionStatus: 'idle',
    gatewayProjectionError: null,
    gatewayProjectionFingerprint: null,
    linProjection: null,
    linProjectionStatus: 'idle',
    linProjectionError: null,
    linProjectionFingerprint: null,
    ldfImportOpen: false,
    ldfImportRequest: {
      ldfPath: '',
      channelName: null,
      packageName: null,
      linChannelId: null,
      includeTrcv: false,
      trcvChannelId: null,
      mcuClockRef: null,
      commChannelRef: null,
      ecucPduCollectionPath: null,
      allowPartialImport: false,
    },
    ldfImportPreview: null,
    ldfImportPreviewKey: '',
    ldfImportDiffPath: '',
    ldfImportReloadNeeded: false,
    integrationSavePending: false,
    memberProjectPath: null,
    savedValues: null,
    source: 'empty',
    projectName: '',
    projectDirectory: '',
    initAppScaffold: true,
    pendingLdfPath: null,
    importPaths: [],
    importPathText: '',
    dbcChannels: [],
    dbcPathText: '',
    dbcEcuNode: '',
    dbcEncoding: 'auto',
    dbcInspecting: false,
    dbcInspection: null,
    dbcProjectPreview: null,
    dbcSelectedRxSignal: null,
    dbcPostCreateHandoff: null,
    dbcExportPreview: null,
    dbcExportDirectory: '',
    dbcDeltaOpen: false,
    dbcDialogMode: 'delta',
    dbcDeltaChannels: [],
    dbcDeltaTargetChannel: '',
    dbcDeltaPath: '',
    dbcDeltaEcuNode: '',
    dbcDeltaEncoding: 'auto',
    dbcDeltaPreview: null,
    dbcDeltaPreviewInputs: null,
    dbcDeltaDiffPath: '',
    dbcAddPath: '',
    dbcAddChannelName: '',
    dbcAddEcuNode: '',
    dbcAddFdMode: 'auto',
    dbcAddNominalBitrate: '',
    dbcAddDataBitrate: '',
    dbcAddEncoding: 'auto',
    dbcAddPreview: null,
    dbcAddPreviewInputs: null,
    dbcAddPreviewRequest: null,
    dbcAddDiffPath: '',
    canChannelRemovalOpen: false,
    canChannelRemovalTarget: null,
    canChannelRemovalPreview: null,
    canChannelRemovalError: null,
    canChannelRemovalDiffPath: '',
    projectPreview: null,
    projectPreviewKind: 'create',
    objectSelection: [],
    activeObjectId: null,
    activeFieldId: null,
    activeSourceId: null,
    sourceText: null,
    tabs: [{ kind: 'configuration' }],
    activeDocument: { kind: 'configuration' },
    guard: null,
    catalogConfirmation: null,
    replacementReady: false,
    savingForReplacement: false,
  };
}

export function projectNeedsSave({
  workspace,
  projection,
  integrationSavePending,
}: Pick<ProjectState, 'workspace' | 'projection' | 'integrationSavePending'>): boolean {
  return integrationSavePending || Boolean(workspace?.dirty || projection?.dirty);
}

const projectionBaselineCache = new WeakMap<ProjectProjection, Record<string, string>>();
const ASYNC_BASELINE_FIELD_THRESHOLD = 500;
const ASYNC_BASELINE_CHUNK_SIZE = 512;
const DEFAULT_BASELINE_BUDGET_MS = 8;

function baselineNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function baselineYieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 4);
  });
}

/** Returns the cached clean baseline map built directly from `projection.fields`, if present. */
export function getCachedProjectionBaseline(
  projection: ProjectProjection | null | undefined,
): Record<string, string> | undefined {
  return projection ? projectionBaselineCache.get(projection) : undefined;
}

/** A clean projection becomes the baseline for modified marks in the tree. */
export function projectionBaseline(projection: ProjectProjection | null | undefined) {
  if (projection === null) return { savedValues: null };
  if (projection && !projection.dirty) {
    const cached = projectionBaselineCache.get(projection);
    if (cached) return { savedValues: cached };
    const savedValues: Record<string, string> = {};
    const fields = projection.fields;
    for (let i = 0; i < fields.length; i += 1) {
      const field = fields[i];
      savedValues[field.fieldId] = fieldState(field);
    }
    projectionBaselineCache.set(projection, savedValues);
    return { savedValues };
  }
  return {};
}

/**
 * Time-sliced async pre-computation of `projectionBaseline` for large clean projections
 * (`>= 500` fields) so `reduceWorkbench` hits `projectionBaselineCache` in O(1) without
 * calling `fieldState()` across tens of thousands of fields inside the commit frame.
 */
export async function projectionBaselineAsync(
  projection: ProjectProjection | null | undefined,
  options?: { budgetMs?: number; isCancelled?: () => boolean },
): Promise<Record<string, string> | null> {
  if (!projection || projection.dirty) return null;
  const cached = projectionBaselineCache.get(projection);
  if (cached) return cached;

  const fields = projection.fields;
  if (fields.length < ASYNC_BASELINE_FIELD_THRESHOLD) {
    return projectionBaseline(projection).savedValues ?? null;
  }

  const budgetMs = Math.max(2, options?.budgetMs ?? DEFAULT_BASELINE_BUDGET_MS);
  const isCancelled = options?.isCancelled;
  const savedValues: Record<string, string> = {};
  let sliceStart = baselineNowMs();

  for (let i = 0; i < fields.length; i += ASYNC_BASELINE_CHUNK_SIZE) {
    if (i > 0 && baselineNowMs() - sliceStart >= budgetMs) {
      await baselineYieldMacrotask();
      if (isCancelled?.()) return null;
      sliceStart = baselineNowMs();
    }
    const end = Math.min(i + ASYNC_BASELINE_CHUNK_SIZE, fields.length);
    for (let j = i; j < end; j += 1) {
      const field = fields[j];
      savedValues[field.fieldId] = fieldState(field);
    }
  }

  if (isCancelled?.()) return null;
  projectionBaselineCache.set(projection, savedValues);
  await baselineYieldMacrotask();
  if (isCancelled?.()) return null;
  return savedValues;
}
