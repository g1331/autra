import { message, useLocale, type I18nKey, type Text } from '../i18n';
import { editorStatusKeys } from '../i18n/editors';
import { doctorStatusKeys } from '../i18n/shell';
import { AppErrorBoundary } from './AppErrorBoundary';
import { Button } from '../shared/ui/Button';
import { displayPath } from '../pathDisplay';
import {
  Suspense,
  lazy,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '../ipc';
import type { ExecutionToolKind, ObjectProjection, ToolchainDoctorReport } from '../ipc/types';
import { classifyDroppedPaths, isExternalOpenRequest } from '../features/project/externalOpen';
import {
  Activity,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  Code2,
  Cpu,
  Download,
  FolderTree,
  GitCompareArrows,
  Hammer,
  Info,
  Layers,
  LayoutGrid,
  MonitorPlay,
  Network,
  PanelBottom,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Redo2,
  Save,
  ScrollText,
  Search,
  Settings,
  SlidersHorizontal,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react';
import { projectNeedsSave } from '../features/project/state';
import { useWorkbench } from './useWorkbench';
import { WorkbenchStoreContext } from './workbenchStore';
import { IntegrationDelivery } from '../features/delivery/IntegrationDelivery';
import { computeProgressPercent, updatePhaseLabelKey } from '../features/settings/updateFormat';
import { ProjectTree } from '../features/project/ProjectTree';
import { ObjectInspector } from '../features/editing/ObjectEditor';
import { CopyText, Dialog, rememberDialogOpener } from '../shared/ui/Dialog';
import { VirtualCodeViewer } from '../shared/ui/VirtualCodeViewer';
import { KeyValueList, KeyValueRow } from '../shared/ui/Primitives';
import { NotificationCenter } from './NotificationCenter';
import { WorkspaceNoticeToast } from './NoticeToast';
import type { PaletteMode } from './CommandPalette';
import { buildQuickOpenItems, type QuickOpenItem } from './quickOpen';
import {
  readPersistedToolsHeight,
  readPersistedTreeWidth,
  resolveTreeProjectKey,
} from './layoutPersistence';
import { isNarrowNavRailViewport, ViewNavigationMemoryProvider } from './viewNavigationMemory';
import { matchUiZoomShortcut } from './uiZoom';
import {
  appearanceStore,
  useAppearanceStorageStatus,
  useDefaultThemeUpdatedNotice,
  useResolvedThemeMode,
  useSwitchBackWriteFailed,
} from './useAppearance';
import { ToolWindows } from './ToolWindows';
import { WindowControls } from './WindowControls';
import { PanelResizeHandle } from '../shared/ui/PanelResizeHandle';
import { SourceEntry } from '../features/project/SourceEntry';
import { Tabs, tabId, tabPanelProps } from '../features/project/Tabs';
import { iconSize } from '../shared/ui/icons';
import { labelFromPath } from '../shared/ui/forms';
import { targetLabel } from '../shared/ui/labels';
import { WorkbenchMenubar } from './menu';
import { BreadcrumbBar } from './BreadcrumbBar';
import { computeTestbenchRailStatus } from './testbenchRailStatus';
import type { InspectorTab } from './shellState';
import type { Command } from './commands';
import { CommandButton, CommandReasons, reasonIdFor } from './CommandActions';
import {
  DisabledTooltip,
  focusWithoutTooltip,
  Tooltip,
  TooltipProvider,
} from '../shared/ui/Tooltip';
import type { DocumentTab } from '../features/project/projectTypes';
import { LinChannelPickerDialog } from '../features/views/LinChannelPickerDialog';
import { ModuleObjectPickerDialog } from '../features/views/ModuleObjectPickerDialog';
import {
  executeModuleNavigation,
  resolveLinChannelTarget,
  resolveModuleNavigation,
  type LinChannelChoice,
} from '../features/views/model';

type NativeStatusState = 'unsupported' | 'compiler-missing' | 'environment-blocked' | 'ready';

const DOCTOR_TOOL_LABEL_KEY: Record<ExecutionToolKind, I18nKey> = {
  compiler: 'shell.settings.compiler',
  cmake: 'shell.settings.cmake',
  ninja: 'shell.settings.ninja',
  objdump: 'shell.settings.objdump',
  git: 'shell.settings.git',
  python: 'shell.settings.python',
};

function isCompilerMissingText(value: Text | null | undefined): boolean {
  if (value == null) return false;
  if (typeof value === 'string') {
    return /\b(compiler_required|smoke_compiler_unavailable)\b/i.test(value);
  }
  if (Array.isArray(value)) {
    return value.some(isCompilerMissingText);
  }
  if (typeof value === 'object' && 'key' in value && typeof value.key === 'string') {
    if (
      value.key === 'backend.workbench.compiler_required' ||
      value.key === 'backend.doctor.smoke_compiler_unavailable'
    ) {
      return true;
    }
    if (
      (value.key === 'backend.workbench.tool_path_invalid' ||
        value.key === 'backend.target.normalized_path') &&
      value.params?.name === 'compiler'
    ) {
      return true;
    }
    if (
      value.key === 'backend.target.executable_environment' &&
      (value.params?.name === 'AUTOSAR_CC' || value.params?.name === 'CC')
    ) {
      return true;
    }
    if (
      value.key.startsWith('backend.doctor.remedy_') &&
      typeof value.params?.tool === 'string' &&
      /compiler/i.test(value.params.tool)
    ) {
      return true;
    }
    if ('values' in value && value.values && typeof value.values === 'object') {
      return Object.values(value.values).some(isCompilerMissingText);
    }
  }
  return false;
}

function summarizeBlockedDoctorReport(
  report: ToolchainDoctorReport | null | undefined,
  t: (key: string, params?: Record<string, string | number | boolean | null>) => string,
  text: (value: Text | null | undefined) => string,
): string | undefined {
  if (!report || report.overallStatus !== 'blocked') return undefined;
  const failingTools = report.tools.filter((tool) => tool.status === 'missing');
  const summaries: string[] = [];
  for (const tool of failingTools) {
    const remedy = text(tool.remedy).trim();
    if (remedy) {
      summaries.push(remedy);
      continue;
    }
    const detail = tool.detail?.trim();
    if (detail) {
      summaries.push(detail);
      continue;
    }
    const toolLabel = DOCTOR_TOOL_LABEL_KEY[tool.id] ? t(DOCTOR_TOOL_LABEL_KEY[tool.id]) : tool.id;
    summaries.push(`${toolLabel}: ${t(doctorStatusKeys[tool.status])}`);
  }
  const uniqueSummaries = Array.from(new Set(summaries));
  if (uniqueSummaries.length > 0) {
    return uniqueSummaries.join('\n');
  }
  return t('shell.doctor.overallBlocked');
}

const ArchitectureCanvas = lazy(() =>
  import('../features/views/ArchitectureCanvas').then((m) => ({
    default: m.ArchitectureCanvas,
  })),
);
const CommunicationView = lazy(() =>
  import('../features/views/CommunicationView').then((m) => ({
    default: m.CommunicationView,
  })),
);
const DiagnosticsView = lazy(() =>
  import('../features/views/DiagnosticsView').then((m) => ({
    default: m.DiagnosticsView,
  })),
);
const SchedulingView = lazy(() =>
  import('../features/views/SchedulingView').then((m) => ({
    default: m.SchedulingView,
  })),
);
const SystemIoOverviewView = lazy(() =>
  import('../features/views/SystemIoOverviewView').then((m) => ({
    default: m.SystemIoOverviewView,
  })),
);
const TestbenchView = lazy(() =>
  import('../features/views/TestbenchView').then((m) => ({
    default: m.TestbenchView,
  })),
);
const ConfigurationDocument = lazy(() =>
  import('../features/editing/ContainerView').then((m) => ({
    default: m.ConfigurationDocument,
  })),
);
const IntegrationPanel = lazy(() =>
  import('../features/editing/IntegrationPanel').then((m) => ({
    default: m.IntegrationPanel,
  })),
);
const SettingsPage = lazy(() =>
  import('../features/settings/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
);
const PreviewDialogs = lazy(() =>
  import('./PreviewDialogs').then((m) => ({
    default: m.PreviewDialogs,
  })),
);
const CommandPalette = lazy(() =>
  import('./CommandPalette').then((m) => ({
    default: m.CommandPalette,
  })),
);

// Fields whose keys belong to text entry; global shortcuts leave them alone.
const editableFields =
  'textarea, select, [role="combobox"], [role="listbox"], [role="textbox"], .monaco-editor, [contenteditable="true"], [contenteditable=""], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]):not([type="color"]):not([type="file"])';

const textEntryContextSelector =
  'textarea, [contenteditable="true"], [contenteditable=""], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]):not([type="color"]):not([type="file"])';

/**
 * Detects non-Chromium WebKit overlay scrollbars (e.g. Linux WebKitGTK) whose native
 * scrollbars occupy 0px layout width yet can paint above portalled modal backdrops.
 */
export function detectWebKitOverlayScrollbars(): boolean {
  if (typeof navigator === 'undefined' || typeof document === 'undefined' || !document.body)
    return false;
  const ua = navigator.userAgent;
  if (!/AppleWebKit/i.test(ua) || /Chrome|Chromium|Edg/i.test(ua)) return false;
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;top:-9999px;width:80px;height:80px;overflow:scroll;visibility:hidden;pointer-events:none;';
  document.body.append(probe);
  const scrollbarWidth = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return scrollbarWidth === 0;
}

/**
 * Allows the native browser context menu only inside text inputs or when the user
 * has an active text selection (so logs, diffs, and error details remain copyable).
 */
export function shouldAllowNativeContextMenu(
  target: EventTarget | null,
  selectionText: string,
): boolean {
  if (selectionText.trim().length > 0) return true;
  if (target instanceof Element && target.closest(textEntryContextSelector)) return true;
  return false;
}

function isClippingOverflowValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return trimmed.split(/\s+/).some((token) => token !== 'visible');
}

function hasClippingOverflow(style: CSSStyleDeclaration): boolean {
  return (
    isClippingOverflowValue(style.overflow) ||
    isClippingOverflowValue(style.overflowX) ||
    isClippingOverflowValue(style.overflowY)
  );
}

function isVisibleFilterInput(input: HTMLInputElement | null): input is HTMLInputElement {
  if (!input || input.disabled || input.readOnly) return false;
  if (input.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  const hasComputedStyle =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';
  if (hasComputedStyle) {
    const style = window.getComputedStyle(input);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  const bodyRect = document.body?.getBoundingClientRect?.();
  const hasRealLayout = Boolean(bodyRect && (bodyRect.width > 0 || bodyRect.height > 0));
  if (hasRealLayout) {
    const rect = input.getBoundingClientRect?.();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    if (hasComputedStyle) {
      for (
        let cur: Element | null = input.parentElement;
        cur && cur !== document.body && cur !== document.documentElement;
        cur = cur.parentElement
      ) {
        const curStyle = window.getComputedStyle(cur);
        if (curStyle.display === 'none' || curStyle.visibility === 'hidden') return false;
        if (hasClippingOverflow(curStyle)) {
          const curRect = cur.getBoundingClientRect?.();
          if (!curRect || curRect.width <= 0 || curRect.height <= 0) return false;
        }
      }
    }
  } else if (hasComputedStyle) {
    for (let cur: Element | null = input; cur; cur = cur.parentElement) {
      const curStyle = window.getComputedStyle(cur);
      if (curStyle.display === 'none' || curStyle.visibility === 'hidden') return false;
    }
  }
  return true;
}

function focusFirstVisibleFilterInput(root: ParentNode, selectors: readonly string[]): boolean {
  for (const selector of selectors) {
    const candidates = root.querySelectorAll<HTMLInputElement>(selector);
    for (const input of candidates) {
      if (!isVisibleFilterInput(input)) continue;
      input.focus();
      if (document.activeElement === input) {
        input.select?.();
        return true;
      }
    }
  }
  return false;
}

const ACTIVE_STAGE_FILTER_SELECTORS = [
  '.comm-search-input',
  '.lin-search-box input',
  '[data-testid="lin-schedule-picker-search"]',
  '.sched-search-input',
  '.vcv-search-input',
  '.object-filter-bar input',
  '.search-field input',
  'input[type="search"]',
] as const;

const WORKBENCH_FALLBACK_FILTER_SELECTORS = [
  '.project-tree .search-field input',
  '.tree-search input',
  '.problem-filters input',
] as const;

export function focusWorkbenchFilterInput(): boolean {
  const activeStage = document.querySelector('.document-content');
  if (activeStage) {
    if (focusFirstVisibleFilterInput(activeStage, ACTIVE_STAGE_FILTER_SELECTORS)) {
      return true;
    }
  } else if (
    focusFirstVisibleFilterInput(document, [
      '.comm-search-input',
      '.lin-search-box input',
      '[data-testid="lin-schedule-picker-search"]',
      '.sched-search-input',
    ])
  ) {
    return true;
  }
  return focusFirstVisibleFilterInput(document, WORKBENCH_FALLBACK_FILTER_SELECTORS);
}

function renderShortcutKeys(keys: readonly string[]) {
  return (
    <span className="help-shortcut-keys">
      {keys.map((key, index) => (
        <span key={key} className="help-shortcut-key-group">
          {index > 0 ? (
            <span className="help-shortcut-sep" aria-hidden="true">
              /
            </span>
          ) : null}
          <kbd className="help-shortcut-kbd">{key}</kbd>
        </span>
      ))}
    </span>
  );
}
const documentLabels = {
  architecture: 'shell.document.architecture',
  communication: 'shell.document.communication',
  diagnostics: 'shell.document.diagnostics',
  scheduling: 'shell.document.scheduling',
  'system-io': 'shell.document.system-io',
  testbench: 'shell.document.testbench',
  configuration: 'shell.document.configuration',
  integration: 'shell.document.integration',
  delivery: 'shell.document.delivery',
  source: 'shell.document.source',
  'project-entry': 'shell.document.project-entry',
};
function AppShellProviders({
  projectKey,
  children,
}: {
  projectKey: string | null;
  children: ReactNode;
}) {
  return (
    <ViewNavigationMemoryProvider projectKey={projectKey}>
      <TooltipProvider>{children}</TooltipProvider>
    </ViewNavigationMemoryProvider>
  );
}

export default function App() {
  const { t, text, language } = useLocale();
  const c = useWorkbench();
  const [paletteMode, setPaletteMode] = useState<PaletteMode | null>(null);
  const palette = paletteMode !== null;
  const [quickOpenLinPicker, setQuickOpenLinPicker] = useState<{
    openedFingerprint: string | null;
    moduleId: string;
    targetSubTab: 'frames' | 'schedules';
    channels: LinChannelChoice[];
  } | null>(null);
  const [quickOpenModulePicker, setQuickOpenModulePicker] = useState<{
    openedFingerprint: string | null;
    moduleId: string;
    candidates: ObjectProjection[];
  } | null>(null);
  const [help, setHelp] = useState(false);
  const [dragHovering, setDragHovering] = useState(false);
  const effectiveTheme = useResolvedThemeMode();
  const defaultThemeUpdatedNotice = useDefaultThemeUpdatedNotice();
  const switchBackWriteFailed = useSwitchBackWriteFailed();
  const appearanceStorageStatus = useAppearanceStorageStatus();
  const shellRef = useRef<HTMLDivElement>(null);
  const documentTabsRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const [bottomBar, setBottomBar] = useState<HTMLDivElement | null>(null);
  const toolOpener = useRef<HTMLElement | null>(null);
  const toolsOpen = c.toolWindow !== null;
  useLayoutEffect(() => {
    if (toolsOpen) {
      toolOpener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      return;
    }
    const opener = toolOpener.current;
    toolOpener.current = null;
    if (!opener || !bottomBar) return;
    const active = document.activeElement;
    if (active === document.body || active?.closest('.bottom-tools')) {
      const fallback = bottomBar.querySelector<HTMLElement>('.tool-tabs-toggle');
      focusWithoutTooltip(opener.isConnected && opener !== document.body ? opener : fallback, {
        preventScroll: true,
      });
    }
  }, [toolsOpen, bottomBar]);
  const [tabOverflow, setTabOverflow] = useState({ left: false, right: false });
  const [inspectorPhase, setInspectorPhase] = useState<
    'unmounted' | 'entering' | 'open' | 'closing'
  >(() => (c.inspectorVisible ? 'open' : 'unmounted'));
  const prefersReducedMotion =
    typeof document !== 'undefined' &&
    (document.documentElement.dataset.reducedMotion === 'true' ||
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches));
  if (c.inspectorVisible && inspectorPhase === 'unmounted') {
    setInspectorPhase(prefersReducedMotion ? 'open' : 'entering');
  } else if (c.inspectorVisible && inspectorPhase === 'closing') {
    setInspectorPhase('open');
  } else if (!c.inspectorVisible && (inspectorPhase === 'open' || inspectorPhase === 'entering')) {
    setInspectorPhase('closing');
  }
  useEffect(() => {
    if (inspectorPhase !== 'entering') return;
    const node = inspectorRef.current;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const hasTransition =
      !reduced &&
      Boolean(
        node &&
        window
          .getComputedStyle(node)
          .transitionDuration.split(',')
          .some((value) => Number.parseFloat(value) > 0),
      );
    const raf = requestAnimationFrame(() => {
      if (hasTransition) void node?.offsetWidth;
      setInspectorPhase('open');
    });
    return () => cancelAnimationFrame(raf);
  }, [inspectorPhase]);
  useEffect(() => {
    if (inspectorPhase !== 'closing') return;
    const node = inspectorRef.current;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasTransition =
      !reduced &&
      Boolean(
        node &&
        window
          .getComputedStyle(node)
          .transitionDuration.split(',')
          .some((value) => Number.parseFloat(value) > 0),
      );
    const finish = () => setInspectorPhase('unmounted');
    if (!hasTransition) {
      const timer = window.setTimeout(finish, 0);
      return () => window.clearTimeout(timer);
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target !== node) return;
      if (event.propertyName === 'width' || event.propertyName === 'transform') {
        finish();
      }
    };
    node?.addEventListener('transitionend', onTransitionEnd);
    const timer = window.setTimeout(finish, 180);
    return () => {
      node?.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(timer);
    };
  }, [inspectorPhase]);
  const toolbarReasonId = useId();
  const undoReasonId = useId();
  const redoReasonId = useId();
  const railNarrowReasonId = useId();
  const [railNarrowViewport, setRailNarrowViewport] = useState<boolean>(() =>
    isNarrowNavRailViewport(),
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncRailViewport = () => {
      setRailNarrowViewport(isNarrowNavRailViewport());
    };
    syncRailViewport();
    window.addEventListener('resize', syncRailViewport);
    return () => window.removeEventListener('resize', syncRailViewport);
  }, []);
  const effectiveNavExpanded = c.navExpanded && !railNarrowViewport;
  const navProjectKey = useMemo(() => {
    if (!c.workspace || !c.projection) return null;
    return resolveTreeProjectKey({
      projectRoot: c.capabilities?.projectPaths?.projectRoot,
      memberProjectPath: c.memberProjectPath,
      projectionProjectPath: c.projection.projectPath,
      workspaceFiles: c.workspace.files,
      workspaceName: c.workspace.name,
    });
  }, [c.workspace, c.projection, c.capabilities?.projectPaths?.projectRoot, c.memberProjectPath]);
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const savedTreeWidth = readPersistedTreeWidth(window.innerWidth);
    if (savedTreeWidth !== null) {
      shell.style.setProperty('--panel-tree-width', `${savedTreeWidth}px`);
    }
    const savedToolsHeight = readPersistedToolsHeight(window.innerHeight);
    if (savedToolsHeight !== null) {
      shell.style.setProperty('--panel-tools-height', `${savedToolsHeight}px`);
    }
  }, []);
  const logo = effectiveTheme === 'dark' ? '/logo-workbench-dark.png' : '/logo-workbench.png';
  useLayoutEffect(() => {
    appearanceStore.syncFromStorageIfChanged();
  }, []);
  useEffect(() => {
    const legacyMode = c.capabilities?.appearance;
    if (!legacyMode) return;
    appearanceStore.migrateLegacyModeIfNeeded(legacyMode);
  }, [c.capabilities?.appearance]);
  useEffect(() => {
    if (detectWebKitOverlayScrollbars()) {
      document.documentElement.dataset.webkitOverlayScrollbars = 'true';
    } else {
      delete document.documentElement.dataset.webkitOverlayScrollbars;
    }
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      // Native media events can precede CSS media-rule invalidation.
      document.documentElement.dataset.reducedMotion = String(media.matches);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const startupUpdateChecked = useRef(false);
  const checkStartupUpdate = useEffectEvent(() => {
    void c.checkForUpdate({ silent: true });
  });
  useEffect(() => {
    if (
      startupUpdateChecked.current ||
      !c.native ||
      !c.capabilities ||
      c.capabilities.verificationMode ||
      !c.capabilities.updaterConfigured
    )
      return;
    startupUpdateChecked.current = true;
    checkStartupUpdate();
  }, [c.native, c.capabilities]);
  const startupLaunchHandled = useRef(false);
  const handleStartupLaunch = useEffectEvent(async () => {
    if (!c.native || !c.capabilities) return;
    try {
      const pending = await invoke('take_pending_external_open');
      if (isExternalOpenRequest(pending)) {
        await c.handleExternalOpen(pending);
        return;
      }
    } catch {
      // Ignore if pending launch check is unavailable in test mocks.
    }
    if (
      c.capabilities.verificationMode ||
      c.capabilities.autoReopenLastProject !== true ||
      c.capabilities.hasWorkspace ||
      c.workspace
    ) {
      return;
    }
    const latest = c.capabilities.recentProjects?.[0];
    if (latest && latest.exists === true) {
      await c.openRecentProject(latest);
    }
  });
  useEffect(() => {
    if (startupLaunchHandled.current || !c.native || !c.capabilities) return;
    startupLaunchHandled.current = true;
    void handleStartupLaunch();
  }, [c.native, c.capabilities]);
  const handleExternalOpenEvent = useEffectEvent(async (payload: unknown) => {
    if (!isExternalOpenRequest(payload)) return;
    try {
      await invoke('take_pending_external_open');
    } catch {
      // Best-effort clear of queued launch request.
    }
    await c.handleExternalOpen(payload);
  });
  const handleNativeDrop = useEffectEvent((paths: string[]) => {
    const request = classifyDroppedPaths(paths);
    if (request) {
      void c.handleExternalOpen(request);
    } else if (paths.length) {
      c.setNotice({
        tone: 'warning',
        text: message('shell.drop.unsupported'),
      });
    }
  });
  useEffect(() => {
    if (!c.native) return;
    let live = true;
    let stopExternal: (() => void) | undefined;
    let stopDragDrop: (() => void) | undefined;
    try {
      void Promise.resolve(
        listen('autra://open-external', (event) => {
          void handleExternalOpenEvent(event.payload);
        }),
      )
        .then((unlisten) => {
          if (live) stopExternal = unlisten;
          else unlisten();
        })
        .catch(() => {});
    } catch {
      // Ignore in mocked test environments without Tauri event bridge.
    }
    const win = getCurrentWindow();
    if (typeof win.onDragDropEvent === 'function') {
      void win
        .onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            setDragHovering(true);
          } else if (payload.type === 'leave') {
            setDragHovering(false);
          } else if (payload.type === 'drop') {
            setDragHovering(false);
            handleNativeDrop(payload.paths ?? []);
          }
        })
        .then((unlisten) => {
          if (live) stopDragDrop = unlisten;
          else unlisten();
        })
        .catch(() => {});
    }
    return () => {
      live = false;
      stopExternal?.();
      stopDragDrop?.();
    };
  }, [c.native]);
  const requestExit = async () => {
    await c.replaceProject(message('activity.exit'), () => getCurrentWindow().destroy());
  };
  const exitRequested = useEffectEvent(requestExit);
  useEffect(() => {
    if (!c.native) return;
    let live = true;
    let stop: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        event.preventDefault();
        void exitRequested();
      })
      .then((unlisten) => {
        if (live) stop = unlisten;
        else unlisten();
      });
    return () => {
      live = false;
      stop?.();
    };
  }, [c.native]);
  const commands: Command[] = [
    ...c.commands,
    {
      id: 'quick-open',
      group: 'navigation',
      label: message('action.quickOpen'),
      menu: 'view',
      shortcut: 'Ctrl+P',
      reason: '',
      run: () => setPaletteMode('quick-open'),
    },
    {
      id: 'help',
      label: message('shell.command.help'),
      menu: 'help',
      reason: '',
      run: () => setHelp(true),
    },
  ];
  const command = (id: string) => commands.find((entry) => entry.id === id)!;
  const busyStatus = c.busy ? t('shell.busy', { operation: text(c.busy) }) : '';
  // While busy, the toolbar's own status already states the reason.
  const toolbarCommands = ['save', 'preview-save']
    .map(command)
    .filter((entry) => text(entry.reason) !== busyStatus);
  const toolbarReason = reasonIdFor(toolbarCommands, toolbarReasonId, text);
  const dispatchCommand = (id: string) => {
    const entry = commands.find((item) => item.id === id);
    if (!entry || entry.reason) return;
    rememberDialogOpener();
    setPaletteMode(null);
    void entry.run();
  };
  const quickOpenFingerprint = c.projection?.inputFingerprint ?? null;
  if (quickOpenLinPicker && quickOpenLinPicker.openedFingerprint !== quickOpenFingerprint) {
    setQuickOpenLinPicker(null);
  }
  if (quickOpenModulePicker && quickOpenModulePicker.openedFingerprint !== quickOpenFingerprint) {
    setQuickOpenModulePicker(null);
  }
  const quickOpenSourceNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const src of c.projection?.sources ?? []) {
      map.set(src.sourceId, labelFromPath(src.path));
    }
    return map;
  }, [c.projection]);

  const loadLinForQuickOpen = useEffectEvent(() => {
    void c.loadLinProjection?.();
  });
  useEffect(() => {
    if (
      paletteMode === 'quick-open' &&
      c.workspace &&
      c.linProjection === null &&
      c.linProjectionStatus === 'idle'
    ) {
      loadLinForQuickOpen();
    }
  }, [paletteMode, c.workspace, c.linProjection, c.linProjectionStatus]);

  const linRevision = c.linProjection?.workspaceRevision ?? null;
  const quickOpenItems = useMemo(() => {
    if (paletteMode !== 'quick-open' || !c.workspace) return [];
    const currentLin = linRevision === null ? c.linProjection : c.linProjection;
    return buildQuickOpenItems(
      c.projection,
      c.integrationInspection,
      c.changes,
      c.savedValues,
      currentLin,
      c.linProjectionStatus,
    );
  }, [
    paletteMode,
    c.workspace,
    c.projection,
    c.integrationInspection,
    c.changes,
    c.savedValues,
    c.linProjection,
    linRevision,
    c.linProjectionStatus,
  ]);
  const selectQuickOpenObject = (target: { objectId: string; clearTreeFilter?: boolean }) => {
    void c.selectObject(target.objectId, false, {
      onSelected: () => {
        c.setPlannedModuleHelp(null);
        if (target.clearTreeFilter && c.treeFilter) {
          c.setTreeFilter('');
        }
        const snapshot = c.store.getSnapshot();
        if (
          snapshot.activeDocument.kind === 'configuration' &&
          snapshot.activeObjectId === target.objectId
        ) {
          c.revealInProjectTree('object', target.objectId, { openNarrowOverlay: false });
        }
      },
    });
  };
  const handleQuickOpenSelect = (item: QuickOpenItem) => {
    setPaletteMode(null);
    const navContext = {
      projection: c.projection,
      inspection: c.integrationInspection,
      linProjection: c.linProjection,
      linProjectionStatus: c.linProjectionStatus,
    };
    if (item.kind === 'module') {
      const target = resolveModuleNavigation({ moduleId: item.moduleId }, navContext);
      if (target.kind === 'select-object') {
        selectQuickOpenObject(target);
      } else {
        executeModuleNavigation(c, target, {
          translate: (key) => t(key),
          onPickLinChannel: (picker) => {
            setQuickOpenLinPicker({
              openedFingerprint: c.projection?.inputFingerprint ?? null,
              moduleId: picker.moduleId,
              targetSubTab: picker.targetSubTab,
              channels: picker.channels,
            });
          },
          onPickModuleObject: (picker) => {
            setQuickOpenModulePicker({
              openedFingerprint: c.projection?.inputFingerprint ?? null,
              moduleId: picker.moduleId,
              candidates: picker.candidates,
            });
          },
        });
      }
    } else if (item.kind === 'lin-channel') {
      const target = resolveLinChannelTarget(
        item.linChannelPath,
        null,
        'frames',
        navContext,
        item.title,
      );
      executeModuleNavigation(c, target, { translate: (key) => t(key) });
    } else if (item.kind === 'lin-frame') {
      const target = resolveLinChannelTarget(
        item.linChannelPath,
        null,
        'frames',
        navContext,
        item.title,
        item.linFramePath,
      );
      executeModuleNavigation(c, target, { translate: (key) => t(key) });
    } else if (item.kind === 'lin-schedule') {
      const target = resolveLinChannelTarget(
        item.linChannelPath,
        item.linSchedulePath,
        'schedules',
        navContext,
        item.title,
      );
      executeModuleNavigation(c, target, { translate: (key) => t(key) });
    } else if (item.kind === 'object') {
      const target = resolveModuleNavigation(
        { moduleId: item.title, objectId: item.objectId },
        navContext,
      );
      if (target.kind === 'select-object') {
        selectQuickOpenObject(target);
      } else {
        executeModuleNavigation(c, target, { translate: (key) => t(key) });
      }
    } else if (item.kind === 'can-frame') {
      c.focusCommunication({ channel: item.channelId, frameId: item.frameId });
    } else if (item.kind === 'can-signal') {
      c.focusCommunication({
        channel: item.channelId,
        frameId: item.frameId,
        signalId: item.signalId,
      });
    } else if (item.kind === 'diag-did') {
      c.focusDiagnostics({ tab: 'did', didId: item.didId });
    } else if (item.kind === 'diag-dtc') {
      c.focusDiagnostics({ tab: 'dem', demEventId: item.eventId });
    } else if (item.kind === 'diag-routine') {
      c.focusDiagnostics({ tab: 'security', routineId: item.routineId });
    } else if (item.kind === 'diag-security') {
      c.focusDiagnostics({ tab: 'security', securityRowId: item.securityRowId });
    } else if (item.kind === 'diag-nvm') {
      c.focusDiagnostics({
        tab: 'nvm',
        ...(item.blockId !== null ? { highlightBlockId: item.blockId } : {}),
        nvmBlockId: item.blockObjectId,
      });
    } else if (item.kind === 'source') {
      void Promise.resolve(c.readSource(item.sourceId)).then((opened) => {
        if (opened === false) return;
        const snapshot = c.store.getSnapshot();
        if (
          snapshot.activeDocument.kind === 'source' &&
          snapshot.activeDocument.sourceId === item.sourceId
        ) {
          c.revealInProjectTree('source', item.sourceId, { openNarrowOverlay: false });
        }
      });
    }
  };
  // Preview dialogs show the current notice inside themselves (see PreviewDialogs).
  const previewOpen = Boolean(
    c.guard ||
    c.catalogConfirmation ||
    c.changePreview ||
    c.remediationPreview ||
    c.savePreview ||
    c.integrationPreview ||
    c.generationPreview ||
    c.projectPreview ||
    c.dbcExportPreview ||
    c.dbcDeltaOpen ||
    c.canChannelRemovalOpen ||
    c.ldfImportOpen ||
    c.applicationPreview ||
    c.handoffImportOpen,
  );
  const modalLoadingShield = (
    <div className="modal-loading-shield" aria-busy="true" data-testid="modal-loading-shield" />
  );
  const startSurface = !c.workspace || c.activeDocument.kind === 'project-entry';
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.isComposing ||
      event.keyCode === 229 ||
      event.key === 'Process' ||
      event.defaultPrevented
    ) {
      return;
    }
    // Global UI zoom shortcuts (Ctrl/Cmd + =/+/-/0) apply everywhere including inside inputs
    // and dialogs, preventing WebView2/WebKitGTK from layering an untracked browser zoom.
    const zoomAction = matchUiZoomShortcut(event);
    if (zoomAction) {
      event.preventDefault();
      if (zoomAction === 'in') c.zoomIn();
      else if (zoomAction === 'out') c.zoomOut();
      else c.resetZoom();
      return;
    }
    const dialogOpen = Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
    const modal =
      c.settingsOpen ||
      previewOpen ||
      palette ||
      help ||
      Boolean(quickOpenLinPicker) ||
      Boolean(quickOpenModulePicker) ||
      dialogOpen;
    const isEditableTarget = (target: EventTarget | null) =>
      target instanceof Element &&
      (Boolean(target.closest(editableFields)) ||
        (target instanceof HTMLElement && target.isContentEditable));
    const inEditableField =
      isEditableTarget(event.target) || isEditableTarget(document.activeElement);

    // Allow Ctrl+P / Ctrl+Shift+P / Ctrl+K to switch palette mode seamlessly while open.
    if (palette && (event.ctrlKey || event.metaKey) && !event.altKey) {
      if (event.code === 'KeyP') {
        event.preventDefault();
        setPaletteMode(event.shiftKey ? 'commands' : 'quick-open');
        return;
      }
      if (!event.shiftKey && event.code === 'KeyK') {
        event.preventDefault();
        setPaletteMode('commands');
        return;
      }
    }

    // Global non-text IDE shortcuts and browser-shell leak guards run before the editable-field
    // boundary so users can save, open Quick Open / Command Palette, toggle the tree panel, or
    // switch/close tabs without clicking out of an input first (while standard text editing keys
    // such as Ctrl/Cmd+A/C/V/X/Z/Y/Shift+Z, arrows, Backspace, and Delete stay native in inputs).
    if (event.key === 'F5') {
      event.preventDefault();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      if (event.code === 'KeyR') {
        event.preventDefault();
        return;
      }
      if (event.code === 'KeyS') {
        event.preventDefault();
        if (!modal) {
          if (inEditableField && document.activeElement instanceof HTMLElement) {
            rememberDialogOpener();
            document.activeElement.blur();
          }
          dispatchCommand(event.shiftKey ? 'preview-save' : 'save');
        }
        return;
      }
      if (event.code === 'KeyP') {
        event.preventDefault();
        if (!modal) {
          rememberDialogOpener();
          setPaletteMode(event.shiftKey ? 'commands' : 'quick-open');
        }
        return;
      }
      if (!event.shiftKey && event.code === 'KeyK') {
        event.preventDefault();
        if (!modal) {
          rememberDialogOpener();
          setPaletteMode('commands');
        }
        return;
      }
      if (!event.shiftKey && event.code === 'KeyB') {
        event.preventDefault();
        if (!modal && c.workspace) {
          dispatchCommand('tree');
        }
        return;
      }
      if (!event.shiftKey && event.code === 'KeyJ') {
        event.preventDefault();
        if (!modal && c.workspace) {
          c.toggleBottomPanel();
        }
        return;
      }
      if (!event.shiftKey && event.code === 'KeyU') {
        event.preventDefault();
        return;
      }
      if (!event.shiftKey && event.code === 'KeyW') {
        event.preventDefault();
        if (!modal && c.workspace) {
          dispatchCommand('close-tab');
        }
        return;
      }
      if (!event.shiftKey && event.code === 'KeyN') {
        event.preventDefault();
        if (!modal) {
          dispatchCommand('new');
        }
        return;
      }
      if (!event.shiftKey && event.code === 'KeyO') {
        event.preventDefault();
        if (!modal) {
          dispatchCommand('open');
        }
        return;
      }
      if (!event.shiftKey && event.code === 'Comma') {
        event.preventDefault();
        if (!modal) {
          dispatchCommand('settings');
        }
        return;
      }
      if (event.code === 'Tab') {
        event.preventDefault();
        if (!modal && c.workspace && c.tabs.length > 1) {
          dispatchCommand(event.shiftKey ? 'previous-tab' : 'next-tab');
        }
        return;
      }
      if (!event.shiftKey && event.code === 'KeyF') {
        event.preventDefault();
        if (!modal) focusWorkbenchFilterInput();
        return;
      }
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        if (!modal && c.workspace) {
          if (event.key === 'ArrowLeft') void c.navigateBack();
          else void c.navigateForward();
        }
        return;
      }
      const viewCommandId = (
        {
          Digit0: 'architecture',
          Digit1: 'tree',
          Digit4: 'build',
          Digit5: 'testbench',
          Digit9: 'host',
        } as Record<string, string>
      )[event.code];
      if (viewCommandId) {
        event.preventDefault();
        if (!modal) {
          dispatchCommand(viewCommandId);
        }
        return;
      }
    }

    if (event.key === 'Escape') {
      if (modal) return;
      const isTreeSearchTarget = (target: EventTarget | null) =>
        target instanceof Element && Boolean(target.closest('.project-tree .search-field'));
      const inTreeSearch =
        isTreeSearchTarget(event.target) || isTreeSearchTarget(document.activeElement);
      const hasFloatingPopup = Boolean(
        document.querySelector('[role="menu"], [role="listbox"]') || c.notificationCenterOpen,
      );
      if (hasFloatingPopup) return;
      if (inTreeSearch && c.treeNarrowViewport && c.treeVisible) {
        event.preventDefault();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        c.setTreeVisible(false);
        return;
      }
      if (inEditableField) return;
      if (c.treeNarrowViewport && c.treeVisible) {
        event.preventDefault();
        c.setTreeVisible(false);
        return;
      }
      if (c.inspectorVisible) {
        event.preventDefault();
        c.setInspectorVisible(false);
        return;
      }
      if (c.toolWindow) {
        event.preventDefault();
        c.setToolWindow(null);
      }
      return;
    }

    // Keys typed into a field belong to the field (open menus and dialogs handle their own).
    if (inEditableField) return;
    if (modal) return;
    // `code` is the physical key, so shortcuts also work with non-Latin keyboard layouts.
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      if (event.shiftKey) {
        if (event.code === 'KeyZ') {
          event.preventDefault();
          if (c.workspace && c.unapplied) {
            c.setNotice({ tone: 'info', text: message('shell.reason.draft') });
          } else {
            dispatchCommand('redo');
          }
        }
      } else if (event.code === 'KeyZ') {
        event.preventDefault();
        if (c.workspace && c.unapplied) {
          c.setNotice({ tone: 'info', text: message('shell.reason.draft') });
        } else {
          dispatchCommand('undo');
        }
      } else if (event.code === 'KeyY') {
        event.preventDefault();
        if (c.workspace && c.unapplied) {
          c.setNotice({ tone: 'info', text: message('shell.reason.draft') });
        } else {
          dispatchCommand('redo');
        }
      }
    }
  });
  const handleMouseHistory = useEffectEvent((event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    if (event.type !== 'mouseup') return;
    const dialogOpen = Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
    const modal =
      c.settingsOpen ||
      previewOpen ||
      palette ||
      help ||
      Boolean(quickOpenLinPicker) ||
      Boolean(quickOpenModulePicker) ||
      dialogOpen;
    if (modal || !c.workspace) return;
    if (event.button === 3) void c.navigateBack();
    else void c.navigateForward();
  });
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const selection = window.getSelection?.()?.toString() ?? '';
      if (!shouldAllowNativeContextMenu(event.target, selection)) {
        event.preventDefault();
      }
    };
    const onDragOver = (event: DragEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    const onDrop = (event: DragEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
    };
    window.addEventListener('keydown', shortcut);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('mousedown', handleMouseHistory);
    window.addEventListener('mouseup', handleMouseHistory);
    window.addEventListener('auxclick', handleMouseHistory);
    return () => {
      window.removeEventListener('keydown', shortcut);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('mousedown', handleMouseHistory);
      window.removeEventListener('mouseup', handleMouseHistory);
      window.removeEventListener('auxclick', handleMouseHistory);
    };
  }, []);
  const activeDocument = c.activeDocument;
  const hasWorkspace = Boolean(c.workspace);
  const source = c.projection?.sources.find((item) => item.sourceId === activeDocument.sourceId);
  const tabKey = (tab: DocumentTab) => `${tab.kind}-${tab.sourceId ?? ''}`;
  const activeTabKey = tabKey(activeDocument);
  useEffect(() => {
    const el = documentTabsRef.current;
    if (!el || !hasWorkspace) return;
    const syncOverflow = () => {
      const left = el.scrollLeft > 0;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setTabOverflow((previous) =>
        previous.left === left && previous.right === right ? previous : { left, right },
      );
    };
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        el.scrollLeft += event.deltaY;
        syncOverflow();
      }
    };
    syncOverflow();
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', syncOverflow, { passive: true });
    const observer = new ResizeObserver(syncOverflow);
    observer.observe(el);
    const tablist = el.querySelector<HTMLElement>('[role="tablist"]');
    if (tablist) observer.observe(tablist);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', syncOverflow);
      observer.disconnect();
    };
  }, [hasWorkspace, c.tabs, language]);
  useEffect(() => {
    if (!hasWorkspace) return;
    const activeTabEl = document.getElementById(tabId('documents', activeTabKey));
    if (!activeTabEl) return;
    const reducedMotion =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    activeTabEl.scrollIntoView?.({
      behavior: reducedMotion ? 'auto' : 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [activeTabKey, hasWorkspace]);
  const tabLabel = (tab: DocumentTab) =>
    tab.kind === 'source'
      ? labelFromPath(
          c.projection?.sources.find((item) => item.sourceId === tab.sourceId)?.path ??
            t(documentLabels.source),
        )
      : t(documentLabels[tab.kind]);
  const activeDrawerTab: Exclude<InspectorTab, 'properties'> =
    c.inspectorTab === 'properties' ? 'help' : c.inspectorTab;
  const hasUnsavedOrDrafts = c.unapplied || projectNeedsSave(c);
  const availableUpdateVersion =
    c.updateCheck?.available && c.updateCheck.version ? c.updateCheck.version : null;
  const validationErrorCount =
    (c.projection?.diagnostics ?? []).filter((issue) => issue.severity === 'error').length +
    (c.workspace?.issues ?? []).filter((issue) => issue.severity === 'error').length;
  const validationState = c.stages.validate.state;
  const validationSummary = c.busy
    ? t('shell.stage.running')
    : `${t('shell.stage.validate')} · ${t(editorStatusKeys[validationState])}`;
  const validationLabel = c.busy
    ? t('shell.busy', { operation: text(c.busy) })
    : validationState === 'pending'
      ? t('shell.app.autoCheck', { count: validationErrorCount })
      : text(c.stages.validate.detail);
  const statusbarUpdatePercent =
    c.updateProgress?.phase === 'downloading'
      ? computeProgressPercent(c.updateProgress.downloadedBytes, c.updateProgress.totalBytes)
      : null;
  const statusbarUpdateLabel = c.updateInstalling
    ? statusbarUpdatePercent !== null
      ? t('shell.app.updateDownloadingShort', { percent: statusbarUpdatePercent })
      : t('shell.app.updateInstallingShort')
    : availableUpdateVersion
      ? t('shell.app.updateAvailableShort', { version: availableUpdateVersion })
      : '';
  const updatePhase = c.updateProgress?.phase ?? null;
  const updateStatusAnnouncement = useMemo(() => {
    // Announce phase transitions, completion, and failures politely when Settings is closed,
    // without putting 10 Hz byte/speed/percentage ticks into a live region.
    if (c.settingsOpen) return '';
    if (updatePhase) return t(updatePhaseLabelKey(updatePhase));
    if (c.updateNotice?.tone === 'error' || c.updateNotice?.tone === 'success') {
      return text(c.updateNotice.text);
    }
    return '';
  }, [c.settingsOpen, updatePhase, c.updateNotice, t, text]);
  const settingsTooltip = availableUpdateVersion
    ? `${t('shell.settings.title')} (Ctrl+,) · ${t('shell.app.updateAvailableShort', { version: availableUpdateVersion })}`
    : `${t('shell.settings.title')} (Ctrl+,)`;
  const testbenchRailStatus = computeTestbenchRailStatus(c);
  const testbenchStatusText = testbenchRailStatus.statusKey
    ? t(testbenchRailStatus.statusKey)
    : null;
  const testbenchRailTooltip = testbenchStatusText
    ? `${t('shell.app.testbenchShortcut')} · ${testbenchStatusText}`
    : t('shell.app.testbenchShortcut');
  const testbenchRailAriaLabel = testbenchStatusText
    ? `${t('shell.document.testbench')} · ${testbenchStatusText}`
    : t('shell.document.testbench');
  const notifications = c.notifications ?? [];
  const notificationsMuted = c.notificationsMuted ?? false;
  const notificationCenterOpen = c.notificationCenterOpen ?? false;
  const saveErrorNotice = c.saveErrorNotice ?? null;
  const saveErrorNoticeId = c.saveErrorNoticeId ?? (saveErrorNotice ? 'save-error-active' : null);
  const saveErrorNoticeSeq = c.saveErrorNoticeSeq ?? 0;
  const showSaveErrorToast =
    Boolean(saveErrorNotice) &&
    Boolean(saveErrorNoticeId) &&
    !previewOpen &&
    !c.settingsOpen &&
    (!startSurface || Boolean(c.workspace)) &&
    !notificationCenterOpen;
  const activeNoticeId = c.activeNoticeId ?? null;
  const activeNoticeSeq = c.activeNoticeSeq ?? 0;
  const showTransientToast =
    Boolean(c.notice) &&
    Boolean(activeNoticeId) &&
    (!showSaveErrorToast || activeNoticeId !== saveErrorNoticeId) &&
    !previewOpen &&
    !c.settingsOpen &&
    !startSurface &&
    !notificationCenterOpen &&
    (!notificationsMuted || c.notice?.tone === 'error');
  const saveCommand = commands.find((entry) => entry.id === 'save');
  const floatingToasts: Array<{
    slot: 'save-error' | 'active';
    notice: NonNullable<typeof c.notice>;
    noticeId: string;
    noticeSeq: number;
    count: number;
  }> = [];
  if (showSaveErrorToast && saveErrorNotice && saveErrorNoticeId) {
    const saveItem = notifications.find((item) => item.id === saveErrorNoticeId);
    floatingToasts.push({
      slot: 'save-error',
      notice: saveErrorNotice,
      noticeId: saveErrorNoticeId,
      noticeSeq: saveErrorNoticeSeq,
      count: saveItem?.count ?? 1,
    });
  }
  if (showTransientToast && c.notice && activeNoticeId) {
    const transientItem = notifications.find((item) => item.id === activeNoticeId);
    floatingToasts.push({
      slot: 'active',
      notice: c.notice,
      noticeId: activeNoticeId,
      noticeSeq: activeNoticeSeq,
      count: transientItem?.count ?? 1,
    });
  }
  const openRejectionDetails = () => {
    c.setToolWindow('problems');
    requestAnimationFrame(() =>
      // preventScroll: focusing would also scroll the fixed shell.
      document.getElementById('rejection-details')?.focus({ preventScroll: true }),
    );
  };
  const copyPathWithFeedback = (value: string) => {
    void (async () => {
      try {
        const clipboard = globalThis.navigator?.clipboard;
        if (!clipboard || typeof clipboard.writeText !== 'function') {
          c.setNotice({
            tone: 'error',
            text: message('editor.dialog.copyFailed'),
            detail: value,
          });
          return;
        }
        await clipboard.writeText(value);
        c.setNotice({
          tone: 'success',
          text: message('editor.dialog.copied'),
          detail: value,
        });
      } catch {
        c.setNotice({
          tone: 'error',
          text: message('editor.dialog.copyFailed'),
          detail: value,
        });
      }
    })();
  };

  const workbenchNoticeRegion =
    floatingToasts.length > 0 ? (
      <div
        className={`notice-toast-stack${c.workspace ? '' : ' is-welcome'}`}
        data-testid="workspace-notice-stack"
        role="region"
        aria-label={t('shell.notifications.title')}
      >
        {floatingToasts.map((entry) => (
          <WorkspaceNoticeToast
            key={`${entry.slot}:${entry.noticeId}`}
            notice={entry.notice}
            noticeId={entry.noticeId}
            noticeSeq={entry.noticeSeq}
            count={entry.count}
            hasProblems={c.problemCount > 0}
            onCollapse={
              entry.notice.persistent
                ? undefined
                : () => {
                    if (c.collapseActiveNotice) c.collapseActiveNotice();
                    else c.setNotice(null);
                  }
            }
            onDismiss={() => {
              if (c.dismissActiveNotice) c.dismissActiveNotice(entry.slot);
              else c.setNotice(null);
            }}
            onRetrySave={
              entry.slot === 'save-error' && saveCommand ? () => dispatchCommand('save') : undefined
            }
            retrySaveDisabledReason={
              entry.slot === 'save-error' && saveCommand
                ? text(saveCommand.reason) || undefined
                : undefined
            }
            onOpenProblems={() => c.setToolWindow('problems')}
            onOpenLog={() => c.setToolWindow('log')}
            onFocusExternalSdkInput={c.focusExternalSdkInput}
            onDetails={entry.notice.rejected && c.rejection ? openRejectionDetails : undefined}
          />
        ))}
      </div>
    ) : defaultThemeUpdatedNotice || switchBackWriteFailed ? (
      <div
        className={`notice-toast-stack${c.workspace ? '' : ' is-welcome'}`}
        data-testid="workspace-notice-stack"
        role="region"
        aria-label={t('shell.notifications.title')}
      >
        <aside
          className={`notice-toast ${switchBackWriteFailed ? 'toast-warning' : 'toast-info'}`}
          data-testid="appearance-migration-notice"
          data-tone={switchBackWriteFailed ? 'warning' : 'info'}
          data-state={switchBackWriteFailed ? 'write-failed' : 'migrated'}
          role="status"
          aria-live="polite"
        >
          <div className="notice-toast-main">
            <div className="notice-toast-lead">
              <span className="notice-toast-title">
                {switchBackWriteFailed ? (
                  <TriangleAlert
                    size={iconSize.control}
                    className="notice-toast-icon"
                    aria-hidden="true"
                  />
                ) : (
                  <Info size={iconSize.control} className="notice-toast-icon" aria-hidden="true" />
                )}
                <strong>
                  {switchBackWriteFailed
                    ? t('shell.settings.switchBackWriteFailedTitle')
                    : t('shell.settings.defaultThemeUpdated')}
                </strong>
              </span>
              <div className="notice-toast-body">
                <p className="notice-toast-message">
                  {switchBackWriteFailed
                    ? appearanceStorageStatus === 'corrupt'
                      ? t('shell.settings.themeStorageCorruptSessionOnly')
                      : t('shell.settings.switchBackWriteFailedMessage')
                    : t('shell.settings.defaultThemeUpdatedMessage')}
                </p>
              </div>
            </div>
            <div className="notice-toast-controls">
              <div className="notice-toast-actions">
                {switchBackWriteFailed ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="appearance-retry-save"
                    onClick={() => appearanceStore.retrySaveAppearance()}
                  >
                    {t('shell.settings.switchBackRetrySave')}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="appearance-switch-back-harbor"
                    onClick={() => appearanceStore.switchBackToHarbor()}
                  >
                    {t('shell.settings.switchBackToHarbor')}
                  </Button>
                )}
              </div>
              <span className="notice-toast-head-actions">
                <Tooltip side="top" label={t('editor.dialog.dismiss')}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="notice-toast-close"
                    data-testid="appearance-migration-dismiss"
                    aria-label={t('editor.dialog.dismiss')}
                    icon={<X size={iconSize.inline} aria-hidden="true" />}
                    onClick={() => appearanceStore.dismissDefaultThemeNotice()}
                  />
                </Tooltip>
              </span>
            </div>
          </div>
        </aside>
      </div>
    ) : null;

  return (
    <WorkbenchStoreContext.Provider value={c.store}>
      <AppShellProviders projectKey={navProjectKey}>
        <div className="app-shell" data-testid="app-shell" ref={shellRef}>
          <header className={`menubar${c.busy ? ' is-busy' : ''}`} data-tauri-drag-region>
            <div
              className={`topbar-left${c.workspace ? '' : ' is-welcome'}`}
              data-tauri-drag-region
            >
              <img
                src={logo}
                width="20"
                height="20"
                alt={t('controller.app.title')}
                className="menubar-logo"
                draggable={false}
                data-tauri-drag-region
              />
              <WorkbenchMenubar
                label={t('shell.app.menu')}
                commands={commands}
                run={dispatchCommand}
              />
              {c.workspace ? (
                <BreadcrumbBar controller={c} />
              ) : (
                <>
                  <strong className="workspace-name visually-hidden" data-testid="workspace-name">
                    {t('shell.app.noProject')}
                  </strong>
                  <div className="titlebar-drag-region" data-tauri-drag-region />
                </>
              )}
            </div>
            {c.workspace ? (
              <div
                className="topbar-drag-spacer"
                data-testid="topbar-drag-spacer"
                data-tauri-drag-region
              />
            ) : null}
            <div className="topbar-right" data-tauri-drag-region>
              <div className="context-toolbar" data-testid="context-toolbar" data-tauri-drag-region>
                {c.busy ? (
                  <>
                    <span className="busy-indicator" aria-hidden="true" data-tauri-drag-region />
                    <span
                      role="status"
                      id="operation-status"
                      className="toolbar-busy-text"
                      title={busyStatus}
                      data-tauri-drag-region
                    >
                      {busyStatus}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="toolbar-cancel-btn"
                      onClick={() => dispatchCommand('cancel')}
                    >
                      {t('action.cancelOperation')}
                    </Button>
                  </>
                ) : null}
                {c.workspace && hasUnsavedOrDrafts ? (
                  <div
                    className="toolbar-dirty-actions"
                    data-testid="toolbar-dirty-actions"
                    data-tauri-drag-region
                  >
                    <Tooltip
                      label={`${text(command('save').label)} · ${t('shell.app.unsaved')} (Ctrl+S)`}
                    >
                      <CommandButton
                        command={command('save')}
                        variant="primary"
                        size="sm"
                        run={() => dispatchCommand('save')}
                        className="toolbar-action-primary toolbar-action-save has-unsaved"
                        data-testid="toolbar-save"
                        aria-label={text(command('save').label)}
                        reasonId={
                          text(command('save').reason) === busyStatus
                            ? 'operation-status'
                            : toolbarReason(command('save'))
                        }
                        icon={<Save size={iconSize.inline} aria-hidden="true" />}
                      >
                        <span className="toolbar-save-label">{text(command('save').label)}</span>
                        <span
                          className="save-dirty-dot"
                          data-testid="toolbar-save-dirty-dot"
                          aria-hidden="true"
                        />
                      </CommandButton>
                    </Tooltip>
                    <Tooltip label={`${text(command('preview-save').label)} (Ctrl+Shift+S)`}>
                      <CommandButton
                        command={command('preview-save')}
                        variant="ghost"
                        size="sm"
                        run={() => dispatchCommand('preview-save')}
                        className="toolbar-action toolbar-action-preview-save"
                        data-testid="toolbar-preview-save"
                        aria-label={text(command('preview-save').label)}
                        reasonId={
                          text(command('preview-save').reason) === busyStatus
                            ? 'operation-status'
                            : toolbarReason(command('preview-save'))
                        }
                        icon={<GitCompareArrows size={iconSize.inline} aria-hidden="true" />}
                      >
                        {null}
                      </CommandButton>
                    </Tooltip>
                    <CommandReasons
                      commands={toolbarCommands}
                      id={toolbarReasonId}
                      className="toolbar-reasons"
                    />
                  </div>
                ) : null}
                {c.workspace
                  ? (() => {
                      const undoCommand = command('undo');
                      const redoCommand = command('redo');
                      const undoReason = text(undoCommand.reason);
                      const redoReason = text(redoCommand.reason);
                      const undoLabelText = c.undoLabel ? text(c.undoLabel) : '';
                      const redoLabelText = c.redoLabel ? text(c.redoLabel) : '';
                      const undoTooltip = undoReason
                        ? `${text(undoCommand.label)} (Ctrl+Z) · ${undoReason}`
                        : undoLabelText
                          ? `${text(undoCommand.label)} (Ctrl+Z) · ${undoLabelText}`
                          : `${text(undoCommand.label)} (Ctrl+Z)`;
                      const redoTooltip = redoReason
                        ? `${text(redoCommand.label)} (Ctrl+Y / Ctrl+Shift+Z) · ${redoReason}`
                        : redoLabelText
                          ? `${text(redoCommand.label)} (Ctrl+Y / Ctrl+Shift+Z) · ${redoLabelText}`
                          : `${text(redoCommand.label)} (Ctrl+Y / Ctrl+Shift+Z)`;
                      return (
                        <div
                          className="toolbar-history-group"
                          data-testid="toolbar-history-group"
                          role="group"
                          aria-label={t('shell.app.historyControls')}
                          data-tauri-drag-region
                        >
                          <Tooltip label={undoTooltip}>
                            <CommandButton
                              command={undoCommand}
                              variant="ghost"
                              size="sm"
                              run={() => dispatchCommand('undo')}
                              className="toolbar-history-btn"
                              data-testid="toolbar-undo"
                              aria-label={text(undoCommand.label)}
                              reasonId={
                                undoReason
                                  ? undoReason === busyStatus
                                    ? 'operation-status'
                                    : undoReasonId
                                  : undefined
                              }
                              icon={<Undo2 size={iconSize.inline} aria-hidden="true" />}
                            >
                              {null}
                            </CommandButton>
                          </Tooltip>
                          <Tooltip label={redoTooltip}>
                            <CommandButton
                              command={redoCommand}
                              variant="ghost"
                              size="sm"
                              run={() => dispatchCommand('redo')}
                              className="toolbar-history-btn"
                              data-testid="toolbar-redo"
                              aria-label={text(redoCommand.label)}
                              reasonId={
                                redoReason
                                  ? redoReason === busyStatus
                                    ? 'operation-status'
                                    : redoReasonId
                                  : undefined
                              }
                              icon={<Redo2 size={iconSize.inline} aria-hidden="true" />}
                            >
                              {null}
                            </CommandButton>
                          </Tooltip>
                          {undoReason && undoReason !== busyStatus ? (
                            <span id={undoReasonId} className="visually-hidden">
                              {undoReason}
                            </span>
                          ) : null}
                          {redoReason && redoReason !== busyStatus ? (
                            <span id={redoReasonId} className="visually-hidden">
                              {redoReason}
                            </span>
                          ) : null}
                        </div>
                      );
                    })()
                  : null}
                <Tooltip
                  label={`${t('shell.app.searchPlaceholder')} (Ctrl+K) · ${t('shell.palette.modeQuickOpen')} (Ctrl+P)`}
                >
                  <Button
                    variant="secondary"
                    size="sm"
                    className="toolbar-search"
                    icon={<Search size={iconSize.inline} aria-hidden="true" />}
                    onClick={() => {
                      rememberDialogOpener();
                      setPaletteMode('commands');
                    }}
                  >
                    <span className="toolbar-search-label">{t('shell.app.searchPlaceholder')}</span>
                    <kbd>Ctrl+K</kbd>
                  </Button>
                </Tooltip>
                {c.workspace ? (
                  <div
                    className="topbar-drawer-group topbar-layout-group"
                    role="group"
                    aria-label={t('shell.app.layoutControls')}
                    data-tauri-drag-region
                  >
                    <Tooltip label={t('shell.app.toggleLeftPanel')}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="drawer-toggle-btn"
                        data-testid="layout-toggle-left"
                        aria-label={t('shell.app.toggleLeftPanel')}
                        aria-pressed={c.treeVisible}
                        onClick={() => dispatchCommand('tree')}
                        icon={<PanelLeft size={iconSize.inline} aria-hidden="true" />}
                      />
                    </Tooltip>
                    <Tooltip label={t('shell.app.toggleBottomPanel')}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="drawer-toggle-btn"
                        data-testid="layout-toggle-bottom"
                        aria-label={t('shell.app.toggleBottomPanel')}
                        aria-pressed={c.toolWindow !== null}
                        onClick={() => c.toggleBottomPanel()}
                        icon={<PanelBottom size={iconSize.inline} aria-hidden="true" />}
                      >
                        {c.toolWindow === null && c.errorCount > 0 ? (
                          <span
                            className="layout-error-dot"
                            data-testid="layout-bottom-error-dot"
                            aria-hidden="true"
                          />
                        ) : null}
                      </Button>
                    </Tooltip>
                    <Tooltip label={t('shell.app.toggleRightDrawer')}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="drawer-toggle-btn"
                        data-testid="layout-toggle-right"
                        aria-label={t('shell.app.toggleRightDrawer')}
                        aria-pressed={c.inspectorVisible}
                        onClick={() => c.setInspectorVisible(!c.inspectorVisible)}
                        icon={<PanelRight size={iconSize.inline} aria-hidden="true" />}
                      >
                        {c.changes.length > 0 || hasUnsavedOrDrafts ? (
                          <span className="drawer-dot" aria-hidden="true" />
                        ) : null}
                      </Button>
                    </Tooltip>
                  </div>
                ) : null}
                <Tooltip label={settingsTooltip}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="toolbar-settings-btn"
                    aria-label={t('shell.settings.title')}
                    icon={<Settings size={iconSize.control} aria-hidden="true" />}
                    onClick={() => dispatchCommand('settings')}
                  >
                    {availableUpdateVersion ? (
                      <span
                        className="settings-update-dot"
                        data-testid="settings-update-dot"
                        aria-hidden="true"
                      />
                    ) : null}
                  </Button>
                </Tooltip>
              </div>
            </div>
            {c.native ? (
              <WindowControls
                onClose={requestExit}
                onError={(error) =>
                  c.setNotice({
                    tone: 'error',
                    text: message('shell.windowError', { error: String(error) }),
                  })
                }
              />
            ) : null}
          </header>
          <main
            className={
              c.workspace
                ? `workspace-frame is-islands${c.treeNarrowViewport ? ' is-tree-overlay' : ''}`
                : 'workspace-frame is-welcome'
            }
            data-tree-overlay={c.workspace && c.treeNarrowViewport ? 'true' : undefined}
          >
            {c.workspace ? (
              <div className="left-sidebar-island" data-testid="left-sidebar-island">
                <nav
                  className={`tool-rail${effectiveNavExpanded ? ' is-expanded' : ''}`}
                  aria-label={t('shell.app.rail')}
                >
                  <Tooltip side="right" label={t('shell.app.architectureShortcut')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={
                        effectiveNavExpanded ? undefined : t('shell.document.architecture')
                      }
                      aria-pressed={activeDocument.kind === 'architecture'}
                      icon={
                        <LayoutGrid
                          size={iconSize.rail}
                          className="nav-rail-icon"
                          aria-hidden="true"
                        />
                      }
                      onClick={() => c.openDocument({ kind: 'architecture' })}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.document.architecture')}
                      </span>
                    </Button>
                  </Tooltip>
                  <Tooltip side="right" label={t('shell.document.communication')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={
                        effectiveNavExpanded ? undefined : t('shell.document.communication')
                      }
                      aria-pressed={activeDocument.kind === 'communication'}
                      icon={
                        <Network
                          size={iconSize.rail}
                          className="nav-rail-icon"
                          aria-hidden="true"
                        />
                      }
                      onClick={() => c.openDocument({ kind: 'communication' })}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.document.communication')}
                      </span>
                    </Button>
                  </Tooltip>
                  <Tooltip side="right" label={t('shell.document.diagnostics')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={
                        effectiveNavExpanded ? undefined : t('shell.document.diagnostics')
                      }
                      aria-pressed={activeDocument.kind === 'diagnostics'}
                      icon={
                        <Activity
                          size={iconSize.rail}
                          className="nav-rail-icon"
                          aria-hidden="true"
                        />
                      }
                      onClick={() => c.openDocument({ kind: 'diagnostics' })}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.document.diagnostics')}
                      </span>
                    </Button>
                  </Tooltip>
                  <Tooltip side="right" label={t('shell.document.scheduling')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={effectiveNavExpanded ? undefined : t('shell.document.scheduling')}
                      aria-pressed={activeDocument.kind === 'scheduling'}
                      icon={
                        <Clock size={iconSize.rail} className="nav-rail-icon" aria-hidden="true" />
                      }
                      onClick={() => c.openDocument({ kind: 'scheduling' })}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.document.scheduling')}
                      </span>
                    </Button>
                  </Tooltip>
                  <Tooltip side="right" label={testbenchRailTooltip}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item nav-rail-testbench"
                      aria-label={effectiveNavExpanded ? undefined : testbenchRailAriaLabel}
                      aria-pressed={activeDocument.kind === 'testbench'}
                      icon={
                        <Cpu size={iconSize.rail} className="nav-rail-icon" aria-hidden="true" />
                      }
                      onClick={() => c.openDocument({ kind: 'testbench' })}
                      data-testid="nav-rail-testbench"
                      data-ecu-state={testbenchRailStatus.state}
                      data-ecu-running={testbenchRailStatus.ecuRunning ? 'true' : undefined}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.document.testbench')}
                      </span>
                      {testbenchStatusText ? (
                        <span
                          className={`nav-rail-ecu-dot is-${testbenchRailStatus.state}`}
                          data-testid="nav-rail-ecu-status"
                          data-ecu-state={testbenchRailStatus.state}
                          aria-hidden={!effectiveNavExpanded || undefined}
                        >
                          {effectiveNavExpanded ? (
                            <span className="visually-hidden">{` · ${testbenchStatusText}`}</span>
                          ) : null}
                        </span>
                      ) : null}
                    </Button>
                  </Tooltip>
                  <span className="nav-rail-divider" aria-hidden="true" />
                  <Tooltip side="right" label={t('shell.document.configuration')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={
                        effectiveNavExpanded ? undefined : t('shell.document.configuration')
                      }
                      aria-pressed={activeDocument.kind === 'configuration'}
                      icon={
                        <Layers size={iconSize.rail} className="nav-rail-icon" aria-hidden="true" />
                      }
                      onClick={() => c.openDocument({ kind: 'configuration' })}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.document.configuration')}
                      </span>
                    </Button>
                  </Tooltip>
                  {c.workspace.integrationCandidate ? (
                    <Tooltip side="right" label={t('shell.document.integration')}>
                      <Button
                        variant="ghost"
                        size="lg"
                        className="nav-rail-item"
                        aria-label={
                          effectiveNavExpanded ? undefined : t('shell.document.integration')
                        }
                        aria-pressed={activeDocument.kind === 'integration'}
                        icon={
                          <SlidersHorizontal
                            size={iconSize.rail}
                            className="nav-rail-icon"
                            aria-hidden="true"
                          />
                        }
                        onClick={() => c.openDocument({ kind: 'integration' })}
                      >
                        <span
                          className="nav-rail-label"
                          aria-hidden={!effectiveNavExpanded || undefined}
                        >
                          {t('shell.document.integration')}
                        </span>
                      </Button>
                    </Tooltip>
                  ) : null}
                  <Tooltip side="right" label={t('shell.document.delivery')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={effectiveNavExpanded ? undefined : t('shell.document.delivery')}
                      aria-pressed={activeDocument.kind === 'delivery'}
                      icon={
                        <Code2 size={iconSize.rail} className="nav-rail-icon" aria-hidden="true" />
                      }
                      onClick={() => c.openDocument({ kind: 'delivery' })}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.document.delivery')}
                      </span>
                    </Button>
                  </Tooltip>
                  <span className="nav-rail-divider" aria-hidden="true" />
                  <Tooltip side="right" label={t('shell.app.problems')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      data-testid="nav-rail-problems"
                      aria-label={effectiveNavExpanded ? undefined : t('shell.app.problems')}
                      aria-pressed={c.toolWindow === 'problems'}
                      icon={
                        <CircleAlert
                          size={iconSize.rail}
                          className="nav-rail-icon"
                          aria-hidden="true"
                        />
                      }
                      onClick={() => dispatchCommand('problems')}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('shell.app.problems')}
                      </span>
                      {c.errorCount > 0 ? (
                        <span
                          className="nav-rail-badge mono"
                          data-testid="nav-rail-problems-badge"
                          aria-hidden="true"
                        >
                          {effectiveNavExpanded ? (
                            <span className="nav-rail-badge-count">{c.errorCount}</span>
                          ) : null}
                        </span>
                      ) : null}
                    </Button>
                  </Tooltip>
                  <Tooltip side="right" label={t('shell.app.buildShortcut')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={effectiveNavExpanded ? undefined : t('editor.tools.tab.build')}
                      aria-pressed={c.toolWindow === 'build'}
                      icon={
                        <Hammer size={iconSize.rail} className="nav-rail-icon" aria-hidden="true" />
                      }
                      onClick={() => dispatchCommand('build')}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('editor.tools.tab.build')}
                      </span>
                    </Button>
                  </Tooltip>
                  <Tooltip side="right" label={t('shell.app.hostShortcut')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={effectiveNavExpanded ? undefined : t('editor.tools.tab.host')}
                      aria-pressed={c.toolWindow === 'host'}
                      icon={
                        <MonitorPlay
                          size={iconSize.rail}
                          className="nav-rail-icon"
                          aria-hidden="true"
                        />
                      }
                      onClick={() => dispatchCommand('host')}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('editor.tools.tab.host')}
                      </span>
                    </Button>
                  </Tooltip>
                  <Tooltip side="right" label={t('editor.tools.tab.log')}>
                    <Button
                      variant="ghost"
                      size="lg"
                      className="nav-rail-item"
                      aria-label={effectiveNavExpanded ? undefined : t('editor.tools.tab.log')}
                      aria-pressed={c.toolWindow === 'log'}
                      icon={
                        <ScrollText
                          size={iconSize.rail}
                          className="nav-rail-icon"
                          aria-hidden="true"
                        />
                      }
                      onClick={() => c.setToolWindow(c.toolWindow === 'log' ? null : 'log')}
                    >
                      <span
                        className="nav-rail-label"
                        aria-hidden={!effectiveNavExpanded || undefined}
                      >
                        {t('editor.tools.tab.log')}
                      </span>
                    </Button>
                  </Tooltip>
                  <span className="nav-rail-spacer" />
                  {railNarrowViewport ? (
                    <>
                      <DisabledTooltip
                        side="right"
                        disabled
                        reason={t('shell.app.expandRailNarrowReason')}
                      >
                        <Button
                          variant="ghost"
                          size="lg"
                          className="nav-rail-item nav-rail-expand-toggle"
                          data-testid="nav-rail-expand-toggle"
                          disabled
                          aria-disabled="true"
                          aria-label={t('shell.app.expandRail')}
                          aria-describedby={railNarrowReasonId}
                          icon={
                            <PanelLeftOpen
                              size={iconSize.rail}
                              className="nav-rail-icon"
                              aria-hidden="true"
                            />
                          }
                        >
                          <span className="nav-rail-label" aria-hidden="true">
                            {t('shell.app.expandRail')}
                          </span>
                        </Button>
                      </DisabledTooltip>
                      <span id={railNarrowReasonId} className="visually-hidden">
                        {t('shell.app.expandRailNarrowReason')}
                      </span>
                    </>
                  ) : (
                    <Tooltip
                      side="right"
                      label={t(
                        effectiveNavExpanded ? 'shell.app.collapseRail' : 'shell.app.expandRail',
                      )}
                    >
                      <Button
                        variant="ghost"
                        size="lg"
                        className="nav-rail-item nav-rail-expand-toggle"
                        data-testid="nav-rail-expand-toggle"
                        aria-label={effectiveNavExpanded ? undefined : t('shell.app.expandRail')}
                        icon={
                          effectiveNavExpanded ? (
                            <PanelLeftClose
                              size={iconSize.rail}
                              className="nav-rail-icon"
                              aria-hidden="true"
                            />
                          ) : (
                            <PanelLeftOpen
                              size={iconSize.rail}
                              className="nav-rail-icon"
                              aria-hidden="true"
                            />
                          )
                        }
                        onClick={() => {
                          if (isNarrowNavRailViewport()) return;
                          c.setNavExpanded((previous) => !previous);
                        }}
                      >
                        <span
                          className="nav-rail-label"
                          aria-hidden={!effectiveNavExpanded || undefined}
                        >
                          {t(
                            effectiveNavExpanded
                              ? 'shell.app.collapseRail'
                              : 'shell.app.expandRail',
                          )}
                        </span>
                      </Button>
                    </Tooltip>
                  )}
                </nav>
                <ProjectTree controller={c} />
              </div>
            ) : null}
            {c.workspace && c.treeNarrowViewport && c.treeVisible ? (
              <div
                className="tree-overlay-backdrop"
                data-testid="tree-overlay-backdrop"
                aria-hidden="true"
                onClick={() => c.setTreeVisible(false)}
              />
            ) : null}
            {c.workspace && c.treeVisible && !c.treeNarrowViewport ? (
              <PanelResizeHandle kind="tree" />
            ) : null}
            <section className="central-workspace" data-testid="central-workspace">
              {c.workspace ? (
                <>
                  <div
                    className={[
                      'document-tabs-shell',
                      tabOverflow.left ? 'has-overflow-left' : '',
                      tabOverflow.right ? 'has-overflow-right' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div className="document-tabs" ref={documentTabsRef} data-allow-hscroll="true">
                      {/* Activation reads sources and runs draft guards, so arrows only move focus. */}
                      <Tabs
                        id="documents"
                        manual
                        label={t('shell.app.documents')}
                        selected={activeTabKey}
                        onReorder={c.reorderDocumentTab}
                        onSelect={(key) => {
                          const tab = c.tabs.find((item) => tabKey(item) === key);
                          if (!tab) return;
                          if (tab.kind === 'source' && tab.sourceId)
                            void c.readSource(tab.sourceId);
                          else c.openDocument(tab);
                        }}
                        items={c.tabs.map((tab, index) => {
                          const soleHomeTab = c.tabs.length <= 1 && tab.kind === 'architecture';
                          const tabSource =
                            tab.kind === 'source'
                              ? c.projection?.sources.find((item) => item.sourceId === tab.sourceId)
                              : undefined;
                          const activeObject =
                            tab.kind === 'configuration'
                              ? c.projection?.objects.find(
                                  (item) => item.objectId === c.activeObjectId,
                                )
                              : undefined;
                          const extraItems = tabSource
                            ? [
                                {
                                  key: 'copy-file-path',
                                  group: 'locate',
                                  label: t('shell.tabs.copyFilePath'),
                                  onSelect: () => copyPathWithFeedback(displayPath(tabSource.path)),
                                },
                                {
                                  key: 'reveal-in-tree',
                                  group: 'locate',
                                  label: t('shell.tabs.revealInTree'),
                                  onSelect: () =>
                                    c.revealInProjectTree('source', tabSource.sourceId),
                                },
                                ...(c.native
                                  ? [
                                      {
                                        key: 'open-in-file-manager',
                                        group: 'locate',
                                        label: t('action.openInFileManager'),
                                        onSelect: () => void c.openInFileManager(tabSource.path),
                                      },
                                    ]
                                  : []),
                              ]
                            : activeObject
                              ? [
                                  {
                                    key: 'copy-object-path',
                                    group: 'locate',
                                    label: t('shell.tabs.copyObjectPath'),
                                    onSelect: () => copyPathWithFeedback(activeObject.path),
                                  },
                                  {
                                    key: 'reveal-in-tree',
                                    group: 'locate',
                                    label: t('shell.tabs.revealInTree'),
                                    onSelect: () =>
                                      c.revealInProjectTree('object', activeObject.objectId),
                                  },
                                ]
                              : [];
                          return {
                            key: tabKey(tab),
                            docKind: tab.kind,
                            label: tabLabel(tab),
                            onClose: soleHomeTab ? undefined : () => void c.closeDocument(tab),
                            closeDisabled: soleHomeTab,
                            closeLabel: t('shell.app.closeTab', { tab: tabLabel(tab) }),
                            closeIcon: <X size={iconSize.inline} aria-hidden="true" />,
                            contextMenuItems: [
                              {
                                key: 'close',
                                group: 'close',
                                label: t('action.close'),
                                shortcut: 'Ctrl+W',
                                disabled: soleHomeTab,
                                onSelect: () => void c.closeDocument(tab),
                              },
                              {
                                key: 'close-others',
                                group: 'close',
                                label: t('shell.tabs.closeOthers'),
                                disabled: c.tabs.length <= 1,
                                onSelect: () => void c.closeOtherDocuments(tab),
                              },
                              {
                                key: 'close-right',
                                group: 'close',
                                label: t('shell.tabs.closeToRight'),
                                disabled: index >= c.tabs.length - 1,
                                onSelect: () => void c.closeDocumentsToRight(tab),
                              },
                              {
                                key: 'close-all',
                                group: 'close',
                                label: t('shell.tabs.closeAll'),
                                disabled: soleHomeTab,
                                onSelect: () => void c.closeAllDocuments(),
                              },
                              ...extraItems,
                            ],
                          };
                        })}
                      />
                      <Tooltip label={t('shell.app.openConfiguration')}>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="document-tabs-add"
                          aria-label={t('shell.app.openConfiguration')}
                          icon={<Plus size={iconSize.control} aria-hidden="true" />}
                          onClick={() => c.openDocument({ kind: 'configuration' })}
                        />
                      </Tooltip>
                      <div
                        className="document-tabs-drag-track"
                        data-testid="document-tabs-drag-track"
                        data-tauri-drag-region
                      />
                    </div>
                  </div>
                  {workbenchNoticeRegion}
                  <div
                    className="document-content"
                    {...tabPanelProps('documents', tabKey(activeDocument))}
                  >
                    <AppErrorBoundary
                      variant="panel"
                      resetKey={tabKey(activeDocument)}
                      hasUnsavedChanges={hasUnsavedOrDrafts}
                      onReset={() => c.openDocument({ kind: 'architecture' })}
                    >
                      <Suspense
                        fallback={
                          <div
                            className="document-view-fallback"
                            aria-busy="true"
                            data-testid="document-view-fallback"
                          />
                        }
                      >
                        {activeDocument.kind === 'architecture' ? (
                          <ArchitectureCanvas controller={c} />
                        ) : null}
                        {activeDocument.kind === 'communication' ? (
                          <CommunicationView key={navProjectKey ?? 'loading'} controller={c} />
                        ) : null}
                        {activeDocument.kind === 'diagnostics' ? (
                          <DiagnosticsView controller={c} />
                        ) : null}
                        {activeDocument.kind === 'scheduling' ? (
                          <SchedulingView key={navProjectKey ?? 'loading'} controller={c} />
                        ) : null}
                        {activeDocument.kind === 'system-io' ? (
                          <SystemIoOverviewView controller={c} />
                        ) : null}
                        {activeDocument.kind === 'testbench' ? (
                          <TestbenchView controller={c} />
                        ) : null}
                        {activeDocument.kind === 'project-entry' ? (
                          <SourceEntry controller={c} logo={logo} />
                        ) : null}
                        {activeDocument.kind === 'configuration' ? (
                          <ConfigurationDocument controller={c} />
                        ) : null}
                        {activeDocument.kind === 'integration' ? (
                          <IntegrationPanel controller={c} />
                        ) : null}
                        {activeDocument.kind === 'delivery' ? (
                          <IntegrationDelivery controller={c} active />
                        ) : null}
                        {activeDocument.kind === 'source' ? (
                          <div className="source-document stage-fluid">
                            <header className="source-heading">
                              <h2>{labelFromPath(source?.path ?? '')}</h2>
                              <span className="role-tag">{t('editor.common.readonly')}</span>
                              <span
                                className="mono source-path"
                                title={displayPath(source?.path ?? '')}
                              >
                                {displayPath(source?.path ?? '')}
                              </span>
                              {source ? (
                                <CopyText
                                  text={displayPath(source.path)}
                                  label={t('action.copyPath')}
                                />
                              ) : null}
                            </header>
                            <p
                              className="field-help source-help"
                              data-copy-role="standing"
                              data-copy-key={
                                source?.readonly
                                  ? 'shell.app.sourceReadonly'
                                  : 'shell.app.sourceTransaction'
                              }
                            >
                              {source?.readonly
                                ? t('shell.app.sourceReadonly')
                                : t('shell.app.sourceTransaction')}
                            </p>
                            {source &&
                            c.activeSourceId === source.sourceId &&
                            c.sourceText !== null ? (
                              <VirtualCodeViewer
                                key={source.sourceId}
                                text={c.sourceText}
                                filePath={source.path}
                                label={t('shell.app.fullSource')}
                                onOpenExternal={
                                  c.native && c.openInFileManager
                                    ? () => void c.openInFileManager(source.path)
                                    : undefined
                                }
                              />
                            ) : (
                              <p>{t('shell.app.noSource')}</p>
                            )}
                          </div>
                        ) : null}
                      </Suspense>
                    </AppErrorBoundary>
                  </div>
                </>
              ) : (
                <>
                  {workbenchNoticeRegion}
                  <SourceEntry controller={c} logo={logo} />
                </>
              )}
              {!c.native ? <p className="notice info">{t('shell.app.browser')}</p> : null}
              {c.capabilities?.ruleError ? (
                <p className="notice error" role="alert">
                  {t('shell.app.ruleError', { error: text(c.capabilities.ruleError) })}
                </p>
              ) : null}
              {c.workspace ? <ToolWindows controller={c} bottomBar={bottomBar} /> : null}
            </section>
            {c.workspace && c.inspectorVisible ? <PanelResizeHandle kind="inspector" /> : null}
            {c.workspace && inspectorPhase !== 'unmounted' ? (
              <aside
                ref={inspectorRef}
                className={`inspector-pane${inspectorPhase !== 'open' ? ' is-collapsed' : ''}`}
                data-testid="auxiliary-drawer"
                aria-label={t('shell.app.drawerControls')}
                aria-hidden={!c.inspectorVisible || undefined}
                inert={!c.inspectorVisible || undefined}
              >
                <div className="inspector-pane-inner">
                  <div className="panel-tabs">
                    <Tabs
                      id="inspector"
                      label={t('shell.app.inspectorViews')}
                      selected={activeDrawerTab}
                      onSelect={c.setInspectorTab}
                      items={[
                        { key: 'references', label: t('shell.app.references') },
                        { key: 'changes', label: t('shell.app.changes') },
                        { key: 'help', label: t('shell.app.fieldHelp') },
                      ]}
                    />
                    <Tooltip label={t('shell.app.collapseInspector')}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="inspector-collapse-btn"
                        aria-label={t('shell.app.collapseInspector')}
                        icon={<ChevronRight size={iconSize.control} aria-hidden="true" />}
                        onClick={() => c.setInspectorVisible(false)}
                      />
                    </Tooltip>
                  </div>
                  <div
                    className="inspector-scroll"
                    {...tabPanelProps('inspector', activeDrawerTab)}
                  >
                    <ObjectInspector
                      controller={c}
                      inspectorReady={c.inspectorVisible && inspectorPhase === 'open'}
                    />
                  </div>
                </div>
              </aside>
            ) : null}
          </main>
          <footer className="statusbar" data-testid="workbench-statusbar">
            {c.workspace ? <div ref={setBottomBar} className="bottom-bar-tools" /> : null}
            <span className="statusbar-release">
              {c.projection?.release ??
                c.capabilities?.ruleSetIdentity?.release ??
                t('shell.app.rulesNotReady')}
            </span>
            <span className="statusbar-item">
              {c.unapplied ? (
                <>
                  <TriangleAlert
                    size={12}
                    className="statusbar-icon is-warning"
                    aria-hidden="true"
                  />
                  <span>{t('shell.app.unapplied')}</span>
                </>
              ) : projectNeedsSave(c) ? (
                <Tooltip label={t('shell.app.statusbarUnsavedHint')}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="statusbar-status-btn statusbar-unsaved-btn"
                    data-testid="statusbar-unsaved-btn"
                    icon={
                      <TriangleAlert
                        size={12}
                        className="statusbar-icon is-warning"
                        aria-hidden="true"
                      />
                    }
                    onClick={() => dispatchCommand('preview-save')}
                  >
                    {t('shell.app.unsaved')}
                  </Button>
                </Tooltip>
              ) : c.workspace ? (
                <>
                  <CircleCheck size={12} className="statusbar-icon is-success" aria-hidden="true" />
                  <span>{t('shell.stage.saved')}</span>
                </>
              ) : (
                <span>{t('shell.app.noProject')}</span>
              )}
            </span>
            <span className="toolbar-spacer" />
            {c.workspace ? (
              <Tooltip label={validationLabel} side="top">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  className="statusbar-status-btn statusbar-validation"
                  data-testid="statusbar-validation"
                  data-validation-state={c.busy ? 'busy' : validationState}
                  aria-label={validationSummary}
                  icon={
                    c.busy || validationState === 'running' ? (
                      <span className="busy-indicator" aria-hidden="true" />
                    ) : validationState === 'failed' ||
                      (validationState === 'pending' && validationErrorCount > 0) ? (
                      <CircleX size={12} className="statusbar-icon is-error" aria-hidden="true" />
                    ) : validationState === 'done' ? (
                      <CircleCheck
                        size={12}
                        className="statusbar-icon is-success"
                        aria-hidden="true"
                      />
                    ) : (
                      <CircleDashed size={12} aria-hidden="true" />
                    )
                  }
                  onClick={() => c.setToolWindow(c.busy ? 'log' : 'problems')}
                >
                  <span className="statusbar-validation-label">{validationSummary}</span>
                </Button>
              </Tooltip>
            ) : null}
            <span
              className="visually-hidden"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-testid="statusbar-update-live"
            >
              {updateStatusAnnouncement}
            </span>
            {c.updateInstalling || availableUpdateVersion ? (
              <Tooltip
                label={t('shell.app.openUpdateSettingsHint', {
                  version: c.updateProgress?.version ?? availableUpdateVersion ?? '',
                })}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="statusbar-status-btn statusbar-update-btn"
                  aria-label={statusbarUpdateLabel}
                  data-testid="statusbar-update-entry"
                  icon={
                    <Download size={12} className="statusbar-icon is-update" aria-hidden="true" />
                  }
                  onClick={() => {
                    rememberDialogOpener();
                    c.setSettingsCategory('updates');
                    c.setSettingsOpen(true);
                  }}
                >
                  <span className="statusbar-update-label">{statusbarUpdateLabel}</span>
                </Button>
              </Tooltip>
            ) : null}
            {(() => {
              const savedDoctorReport = c.doctorReport?.usingDraftOverrides ? null : c.doctorReport;
              const nativeSupported = Boolean(c.capabilities?.nativeExecution);
              const toolErrorText = text(c.capabilities?.toolError).trim();
              const executionReasonText = text(c.executionReason).trim();
              const doctorBlocked = savedDoctorReport?.overallStatus === 'blocked';
              const isBlocked =
                nativeSupported &&
                (Boolean(toolErrorText) || Boolean(executionReasonText) || doctorBlocked);
              const compilerMissing =
                isBlocked &&
                (isCompilerMissingText(c.capabilities?.toolError) ||
                  isCompilerMissingText(c.executionReason) ||
                  Boolean(
                    savedDoctorReport?.tools.some(
                      (tool) => tool.id === 'compiler' && tool.status === 'missing',
                    ),
                  ));
              const nativeState: NativeStatusState = !nativeSupported
                ? 'unsupported'
                : compilerMissing
                  ? 'compiler-missing'
                  : isBlocked
                    ? 'environment-blocked'
                    : 'ready';
              const nativeStatusLabel =
                nativeState === 'unsupported'
                  ? t('shell.app.noNativeExecution')
                  : nativeState === 'compiler-missing'
                    ? t('shell.app.compilerMissing')
                    : nativeState === 'environment-blocked'
                      ? t('shell.app.environmentBlocked')
                      : t('shell.app.nativeExecution');
              const nativeStatusTooltip = isBlocked
                ? toolErrorText ||
                  executionReasonText ||
                  summarizeBlockedDoctorReport(savedDoctorReport, t, text)
                : undefined;
              return (
                <span
                  className="statusbar-item"
                  data-testid="statusbar-native-status"
                  data-native-state={nativeState}
                  title={nativeStatusTooltip}
                >
                  {isBlocked ? (
                    <TriangleAlert
                      size={12}
                      className="statusbar-icon is-warning"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span>
                    {targetLabel(c.buildTarget)} · {nativeStatusLabel}
                  </span>
                </span>
              );
            })()}
            <NotificationCenter
              items={notifications}
              open={notificationCenterOpen}
              muted={notificationsMuted}
              hasWorkspace={Boolean(c.workspace)}
              hasProblems={c.problemCount > 0}
              activeRejectionId={c.rejection ? (c.rejectionNoticeId ?? null) : null}
              onOpenChange={(next) => c.setNotificationCenterOpen?.(next)}
              onToggleMuted={() => c.toggleNotificationsMuted?.()}
              onMarkRead={(id) => c.markNotificationRead?.(id)}
              onMarkAllRead={() => c.markAllNotificationsRead?.()}
              onRemove={(id) => c.removeNotification?.(id)}
              onClearAll={() => c.clearNotifications?.()}
              onOpenProblems={() => c.setToolWindow('problems')}
              onOpenLog={() => c.setToolWindow('log')}
              onFocusExternalSdkInput={c.focusExternalSdkInput}
              onOpenRejectionDetails={openRejectionDetails}
            />
          </footer>
          {c.settingsOpen ? (
            <Suspense fallback={modalLoadingShield}>
              <SettingsPage controller={c} />
            </Suspense>
          ) : null}
          {previewOpen ? (
            <Suspense fallback={modalLoadingShield}>
              <PreviewDialogs controller={c} />
            </Suspense>
          ) : null}
          {paletteMode ? (
            <Suspense fallback={modalLoadingShield}>
              <CommandPalette
                mode={paletteMode}
                onModeChange={setPaletteMode}
                commands={commands}
                quickOpenItems={quickOpenItems}
                onRun={dispatchCommand}
                onSelectItem={handleQuickOpenSelect}
                onClose={() => setPaletteMode(null)}
              />
            </Suspense>
          ) : null}
          {quickOpenLinPicker ? (
            <LinChannelPickerDialog
              moduleId={quickOpenLinPicker.moduleId}
              channels={quickOpenLinPicker.channels}
              onClose={() => setQuickOpenLinPicker(null)}
              onSelect={(choice) => {
                const subTab = quickOpenLinPicker.targetSubTab;
                const modId = quickOpenLinPicker.moduleId;
                setQuickOpenLinPicker(null);
                const resolved = resolveLinChannelTarget(
                  choice.channel.linIfChannelPath,
                  null,
                  subTab,
                  {
                    projection: c.projection,
                    linProjection: c.linProjection,
                    linProjectionStatus: c.linProjectionStatus,
                  },
                  modId,
                );
                executeModuleNavigation(c, resolved, { translate: (key) => t(key) });
              }}
            />
          ) : null}
          {quickOpenModulePicker ? (
            <ModuleObjectPickerDialog
              moduleId={quickOpenModulePicker.moduleId}
              candidates={quickOpenModulePicker.candidates}
              sourceNameById={quickOpenSourceNames}
              onClose={() => setQuickOpenModulePicker(null)}
              onSelect={(candidate) => {
                const modId = quickOpenModulePicker.moduleId;
                setQuickOpenModulePicker(null);
                const resolved = resolveModuleNavigation(
                  { moduleId: modId, objectId: candidate.objectId },
                  {
                    projection: c.projection,
                    inspection: c.integrationInspection,
                    linProjection: c.linProjection,
                    linProjectionStatus: c.linProjectionStatus,
                  },
                );
                if (resolved.kind === 'select-object') {
                  selectQuickOpenObject(resolved);
                } else {
                  executeModuleNavigation(c, resolved, { translate: (key) => t(key) });
                }
              }}
            />
          ) : null}
          {help ? (
            <Dialog title={t('shell.command.help')} onClose={() => setHelp(false)}>
              <h3>{t('shell.help.instructions')}</h3>
              <ol>
                <li>
                  <strong>{t('shell.help.openTitle')}</strong>
                  {t('shell.help.open')}
                </li>
                <li>
                  <strong>{t('shell.help.editTitle')}</strong>
                  {t('shell.help.edit')}
                </li>
                <li>
                  <strong>{t('shell.help.saveTitle')}</strong>
                  {t('shell.help.save')}
                </li>
                <li>
                  <strong>{t('shell.help.deliverTitle')}</strong>
                  {t('shell.help.deliver')}
                </li>
              </ol>
              <p>
                <strong>{t('shell.help.layoutTitle')}</strong>
                {t('shell.help.layout')}
              </p>
              <h3>{t('shell.help.shortcuts')}</h3>
              <KeyValueList className="help-shortcuts-list">
                <KeyValueRow label={renderShortcutKeys(['Ctrl+P'])}>
                  <span>{t('shell.help.shortcutQuickOpen')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+Shift+P', 'Ctrl+K'])}>
                  <span>{t('shell.app.commandSearch')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+F'])}>
                  <span>{t('shell.help.shortcutFilter')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+S'])}>
                  <span>{t('action.save')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+Shift+S'])}>
                  <span>{t('action.previewSave')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+Z'])}>
                  <span>{t('action.undo')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+Shift+Z', 'Ctrl+Y'])}>
                  <span>{t('action.redo')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+N'])}>
                  <span>{t('action.newProject')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+O'])}>
                  <span>{t('action.importArxml')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+W'])}>
                  <span>{t('action.closeTab')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+Tab', 'Ctrl+Shift+Tab'])}>
                  <span>{t('shell.help.shortcutSwitchTabs')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+B', 'Alt+1'])}>
                  <span>{t('shell.command.tree')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+J'])}>
                  <span>{t('shell.command.toggleBottomPanel')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Alt+0'])}>
                  <span>{t('shell.document.architecture')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Alt+4'])}>
                  <span>{t('shell.command.build')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Alt+5'])}>
                  <span>{t('shell.document.testbench')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Alt+9'])}>
                  <span>{t('shell.command.host')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+,'])}>
                  <span>{t('action.settings')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Alt+←', 'Alt+→'])}>
                  <span>{t('shell.help.shortcutHistory')}</span>
                </KeyValueRow>
                <KeyValueRow label={renderShortcutKeys(['Ctrl+=', 'Ctrl+-', 'Ctrl+0'])}>
                  <span>{t('shell.help.shortcutZoom')}</span>
                </KeyValueRow>
              </KeyValueList>
              <h3>{t('shell.help.dependencies')}</h3>
              <p>{t('shell.help.dependencyText')}</p>
              <h3>{t('shell.help.support')}</h3>
              <p>{t('shell.help.coverage')}</p>
              <p>{t('shell.help.can')}</p>
              <p>{t('shell.help.inputs')}</p>
              <p>{t('shell.help.extensions')}</p>
              <p>{t('shell.help.application')}</p>
              <p>{t('shell.help.preflight')}</p>
            </Dialog>
          ) : null}
          {dragHovering ? (
            <div
              className="drop-overlay"
              role="status"
              aria-live="polite"
              data-testid="drop-overlay"
            >
              <div className="drop-overlay-card">
                <FolderTree size={28} aria-hidden="true" />
                <strong>{t('shell.drop.title')}</strong>
                <p>{t('shell.drop.subtitle')}</p>
              </div>
            </div>
          ) : null}
        </div>
      </AppShellProviders>
    </WorkbenchStoreContext.Provider>
  );
}
