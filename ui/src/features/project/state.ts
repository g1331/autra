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
  dbcInspection: DbcInspectionReport | null;
  dbcProjectPreview: DbcProjectCreationPreview | null;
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
    dbcInspection: null,
    dbcProjectPreview: null,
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

/** A clean projection becomes the baseline for modified marks in the tree. */
export function projectionBaseline(projection: ProjectProjection | null | undefined) {
  if (projection === null) return { savedValues: null };
  if (projection && !projection.dirty)
    return {
      savedValues: Object.fromEntries(
        projection.fields.map((field) => [field.fieldId, fieldState(field)]),
      ),
    };
  return {};
}
