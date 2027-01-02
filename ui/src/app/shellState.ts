import type { Text } from '../i18n';
import type { WorkbenchCapabilities } from '../ipc/types';
import type { Notice } from '../shared/ui/forms';
import {
  emptyNavigationHistory,
  type NavigationHistory,
} from '../features/project/navigationHistory';
import {
  DEFAULT_TREE_PROJECT_KEY,
  isNarrowTreeViewport,
  readPersistedTreePreferences,
  resolveEffectiveTreeVisible,
  type PersistedTreePreferencesMap,
} from './layoutPersistence';
import {
  readPersistedNotifications,
  readPersistedNotificationsMuted,
  type NotificationItem,
} from './notifications';
import { readPersistedUiZoom, type UiZoomPercent } from './uiZoom';
import type { OperationLogEntry } from './operationLog';

export type ToolWindow = 'problems' | 'generation' | 'build' | 'host' | 'log';

export type InspectorTab = 'properties' | 'references' | 'changes' | 'help';

export type PlannedModuleHelp = {
  name: string;
  description: string;
};

export type UnconfiguredModuleHint = {
  moduleId: string;
  reason: 'notConfigured' | 'linError' | 'noLinChannels' | 'inferred';
  /** Real upstream modules/evidence present in the current project that triggered inference. */
  inferredFrom?: readonly string[];
  /** Actionable upstream module entries suggested for inspection. */
  suggestedTargets?: readonly string[];
};

export type InspectorFocusRequest =
  | { kind: 'creation'; changeId: string; objectId: string; seq: number }
  | { kind: 'rename'; objectId: string; seq: number };

export type CommFocusRequest = {
  requestId?: number;
  channel?: string;
  subTab?: 'matrix' | 'nm';
  linChannelPath?: string;
  linFramePath?: string;
  linSchedulePath?: string;
  linSubTab?: 'frames' | 'schedules';
  frameId?: string;
  signalId?: string;
  gwMode?: 'pdur' | 'com' | 'other';
  gwSourceChannel?: string;
  gwTargetChannel?: string;
  gwSourceCanIfPath?: string;
  gwRouteId?: string;
};

export type DiagFocusTab = 'did' | 'security' | 'dem' | 'nvm';

export type DiagFocusRequest = {
  tab: DiagFocusTab;
  highlightBlockId?: number;
  nvmBlockId?: string;
  didId?: string;
  demEventId?: string;
  routineId?: string;
  securityRowId?: string;
};

export type SchedFocusTab = 'tasks' | 'assembly';

export type SchedFocusReturnContext = {
  tab: SchedFocusTab;
  composition?: string;
  instancePath?: string;
  portEndpoint?: { context: string; port: string };
  delegation?: boolean;
};

export type SchedFocusRequest = {
  tab: SchedFocusTab;
  revision?: string;
  composition?: string;
  instancePath?: string;
  typePath?: string;
  portPath?: string;
  portEndpoint?: { context: string; port: string };
  connectorPath?: string;
  eventPath?: string;
  taskPath?: string;
  delegation?: boolean;
  legacyPortId?: string;
  returnContext?: SchedFocusReturnContext;
};

export type SystemIoFocusRequest = {
  moduleId: string;
  requestId?: number;
};

export type TestbenchCanSignalHandoff = {
  /** Stable project identity key from the originating Communication view. */
  projectKey: string;
  projectPath?: string | null;
  projectRoot?: string | null;
  workspaceEpoch?: string | null;
  workspaceName?: string | null;
  channelId: string;
  channelName: string;
  /** Unique numeric ECUC CanControllerId when provable (used when runtime inspection is absent). */
  controllerId?: number | null;
  physicalChannelPath?: string | null;
  /** Canonical CanIf Rx PDU path matching `TestbenchFrame.id` / `canIfPdu`. */
  canIfPdu: string | null;
  /** Originating Communication frame objectId for unique matching and return navigation. */
  frameObjectId?: string | null;
  /** Canonical ComSignal / ComGroupSignal path matching `TestbenchSignal.id` / `comSignalPath`. */
  comSignalPath: string | null;
  /** Originating Communication signal objectId for return navigation. */
  signalObjectId?: string | null;
  frameName: string;
  signalName: string;
  direction: 'RX';
  canId: number | null;
  extended: boolean;
  fd: boolean;
  /** True when RX CanIf ID type accepts both Classical CAN and CAN FD wire frames. */
  acceptsFd?: boolean;
  dlc: number;
  returnCommFocus: CommFocusRequest;
};

export type TestbenchFocusRequest = {
  requestId?: number;
  udsTab?: 'session' | 'did' | 'routine' | 'dtc' | 'raw';
  monitorTab?: 'traces' | 'signals' | 'uds' | 'logs';
  didHex?: string;
  didNumeric?: number | null;
  didName?: string;
  expectedByteLength?: number | null;
  buildVersion?: string | null;
  canSignal?: TestbenchCanSignalHandoff | null;
};

export type TreeRevealRequest = {
  kind: 'object' | 'source';
  id: string;
  seq: number;
};

export type ShellState = {
  capabilities: WorkbenchCapabilities | null;
  operationGeneration: number;
  busy: Text | null;
  notice: Notice;
  saveErrorNotice: NonNullable<Notice> | null;
  saveErrorNoticeId: string | null;
  saveErrorNoticeSeq: number;
  notifications: NotificationItem[];
  notificationsMuted: boolean;
  notificationCenterOpen: boolean;
  activeNoticeId: string | null;
  activeNoticeSeq: number;
  rejectionNoticeId: string | null;
  operationLog: OperationLogEntry[];
  toolWindow: ToolWindow | null;
  lastToolWindow: ToolWindow;
  treeVisible: boolean;
  treeManualPreferences: PersistedTreePreferencesMap;
  treeRevealOverride: boolean;
  treeNarrowViewport: boolean;
  treeNarrowOpen: boolean;
  navExpanded: boolean;
  uiZoom: UiZoomPercent;
  inspectorVisible: boolean;
  inspectorTab: InspectorTab;
  inspectorFocusRequest: InspectorFocusRequest | null;
  configurationViewSeq: number;
  plannedModuleHelp: PlannedModuleHelp | null;
  unconfiguredModuleHint: UnconfiguredModuleHint | null;
  commFocus: CommFocusRequest | null;
  diagFocus: DiagFocusRequest | null;
  schedFocus: SchedFocusRequest | null;
  systemIoFocus: SystemIoFocusRequest | null;
  testbenchFocus: TestbenchFocusRequest | null;
  navigationHistory: NavigationHistory;
  treeMode: 'objects' | 'files';
  treeFilter: string;
  treeRevealId: string | null;
  treeRevealRequest: TreeRevealRequest | null;
  objectFilter: string;
};

function initialNavExpanded(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const saved = window.localStorage.getItem('autra.shell.navExpanded');
    if (saved === 'true') return window.innerWidth > 1250;
    return false;
  } catch {
    return false;
  }
}

export function initialShellState(): ShellState {
  const treeManualPreferences = readPersistedTreePreferences();
  const treeNarrowViewport = isNarrowTreeViewport();
  return {
    capabilities: null,
    operationGeneration: 0,
    busy: null,
    notice: null,
    saveErrorNotice: null,
    saveErrorNoticeId: null,
    saveErrorNoticeSeq: 0,
    notifications: readPersistedNotifications(),
    notificationsMuted: readPersistedNotificationsMuted(),
    notificationCenterOpen: false,
    activeNoticeId: null,
    activeNoticeSeq: 0,
    rejectionNoticeId: null,
    operationLog: [],
    toolWindow: null,
    lastToolWindow: 'problems',
    treeVisible: treeNarrowViewport
      ? false
      : resolveEffectiveTreeVisible(
          'configuration',
          DEFAULT_TREE_PROJECT_KEY,
          treeManualPreferences,
          false,
        ),
    treeManualPreferences,
    treeRevealOverride: false,
    treeNarrowViewport,
    treeNarrowOpen: false,
    navExpanded: initialNavExpanded(),
    uiZoom: readPersistedUiZoom(),
    inspectorVisible: false,
    inspectorTab: 'help',
    inspectorFocusRequest: null,
    configurationViewSeq: 0,
    plannedModuleHelp: null,
    unconfiguredModuleHint: null,
    commFocus: null,
    diagFocus: null,
    schedFocus: null,
    systemIoFocus: null,
    testbenchFocus: null,
    navigationHistory: emptyNavigationHistory(),
    treeMode: 'objects',
    treeFilter: '',
    treeRevealId: null,
    treeRevealRequest: null,
    objectFilter: '',
  };
}
