import { integrationPayload } from '../editing/signalSettings';
import { composedMessage, message, ProductError, translate } from '../../i18n';
import type { Text } from '../../i18n';
import { invoke } from '../../ipc';
import { openNativeDialog, saveNativeDialog } from '../../ipc/dialog';
import type {
  DbcChannelInput,
  IntegrationInspection,
  OdxExportOutcome,
  ProjectProjection,
  RecentProject,
  ReportExportOutcome,
  ReportFormat,
  WorkspaceView,
} from '../../ipc/types';
import {
  bitrateKbpsString,
  buildDbcChannelAdditionRequest,
  resolveDbcRxSignalInProjection,
  suggestNextChannelName,
  type DbcAddPreviewInputs,
  type DbcDialogMode,
} from './dbcDialogHelpers';
import { isProjectManifestPath, type DroppedOpenRequest } from './externalOpen';
import { rememberDialogOpener } from '../../shared/ui/Dialog';
import { errorText, headline, type Notice } from '../../shared/ui/forms';
import { extractBackendErrorKey, isOpenFileManagerCancelled } from '../../app/errorSummary';
import { applicationPeriodDraft } from '../editing/applicationPeriod';
import { emptyLdfImportRequest } from '../editing/linActions';
import { formatHexIdentifier } from '../views/bitLayout';
import { collectCanChannels } from '../views/model/canChannels';
import { buildCommunicationModel } from '../views/model/communication';
import { indexProjection } from '../views/model/shared';
import type { ObjectMarks } from './projectGroups';
import { isPlanDiagnostics, type RunOperation } from '../../app/operationRunner';
import {
  activeSessionFingerprint,
  getRefreshCoordinator,
  invalidateRefreshLanes,
  isStaleSupersededError,
  StaleDeliverySupersededError,
} from '../../app/refreshQueue';
import type { RefreshProjectionOutcome } from './projection';
import type { DocumentTab, DraftGuardIntent } from './projectTypes';
import { getCachedProjectionBaseline, projectNeedsSave } from './state';
import type { WorkbenchSession } from '../../app/session';
import type {
  CommFocusRequest,
  DiagFocusRequest,
  SchedFocusRequest,
  SystemIoFocusRequest,
  UnconfiguredModuleHint,
} from '../../app/shellState';
import type { WorkbenchState } from '../../app/state';
import { importedSaveStage, stageDefaults } from '../delivery/stages';
import { native } from '../../ipc/native';
import {
  emptyNavigationHistory,
  findNavigationTarget,
  pushNavigationHistory,
} from './navigationHistory';

interface Dependencies {
  invalidateOperation: () => void;
  acceptView: (view: WorkspaceView) => void;
  refreshProjection: (options?: {
    force?: boolean;
    silentNotice?: boolean;
  }) => Promise<RefreshProjectionOutcome>;
  run: RunOperation;
  invalidateAfterEdit: () => void;
  acceptIntegration: (report: IntegrationInspection) => void;
  prepareChanges: () => Promise<void>;
  previewIntegrationSave: () => void;
  saveProject: () => void;
  directSaveIntegration: () => Promise<void> | void;
  directSaveProject: () => Promise<void> | void;
  openLdfImport?: (initialPath?: string) => void;
}

export const DEFAULT_NEW_PROJECT_NAME = 'StandardEcu';

export function buildProjectDirectoryFromParent(parentDir: string, name: string): string {
  const trimmedParent = parentDir.trim().replace(/[\\/]+$/, '');
  if (!trimmedParent) return '';
  const leaf =
    name
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/^\.+|\.+$/g, '') || DEFAULT_NEW_PROJECT_NAME;
  const sep = trimmedParent.includes('\\') && !trimmedParent.includes('/') ? '\\' : '/';
  return `${trimmedParent}${sep}${leaf}`;
}

const EMPTY_MARKS: ReadonlyMap<string, ObjectMarks> = new Map();
const fallbackSourceReadSeqs = new WeakMap<WorkbenchSession, { current: number }>();
const fallbackDbcInspectSeqs = new WeakMap<object, { current: number }>();
const fallbackDbcPreviewSeqs = new WeakMap<object, { current: number }>();

function getSourceReadSeq(session: WorkbenchSession): { current: number } {
  if (session.sourceReadSeq) return session.sourceReadSeq;
  let seq = fallbackSourceReadSeqs.get(session);
  if (!seq) {
    seq = { current: 0 };
    fallbackSourceReadSeqs.set(session, seq);
  }
  return seq;
}

function getDbcInspectSeq(session: WorkbenchSession): { current: number } {
  if (session.dbcInspectSeq) return session.dbcInspectSeq;
  const key = session.stateRef ?? session;
  let seq = fallbackDbcInspectSeqs.get(key);
  if (!seq) {
    seq = { current: 0 };
    fallbackDbcInspectSeqs.set(key, seq);
  }
  return seq;
}

function getDbcPreviewSeq(session: WorkbenchSession): { current: number } {
  if (session.dbcPreviewSeq) return session.dbcPreviewSeq;
  const key = session.stateRef ?? session;
  let seq = fallbackDbcPreviewSeqs.get(key);
  if (!seq) {
    seq = { current: 0 };
    fallbackDbcPreviewSeqs.set(key, seq);
  }
  return seq;
}

export function waitNextPaintFrame(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let rafId: number | null = null;
    let afterRafTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (
        rafId !== null &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (afterRafTimer !== null) {
        clearTimeout(afterRafTimer);
        afterRafTimer = null;
      }
      clearTimeout(fallbackTimer);
      resolve();
    };
    // Fallback guarantees progress when the window is minimized/hidden (where rAF is paused)
    // or in headless DOM environments where rAF is suspended.
    const fallbackTimer = setTimeout(finish, 32);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        clearTimeout(fallbackTimer);
        // Yield 4 ms after the paint frame so pending 16 ms timers and input events are
        // never starved ahead of the next heavy stage on WebKitGTK's software pipeline.
        afterRafTimer = setTimeout(finish, 4);
      });
    }
  });
}

function pruneSelectionForProjection(prevState: WorkbenchState, nextProjection: ProjectProjection) {
  const lookup = indexProjection(nextProjection);
  const sourceIds = new Set((nextProjection.sources ?? []).map((item) => item.sourceId));
  const activeObjectId =
    prevState.activeObjectId && lookup.objectById.has(prevState.activeObjectId)
      ? prevState.activeObjectId
      : null;
  const activeFieldId =
    prevState.activeFieldId && lookup.byFieldId.has(prevState.activeFieldId)
      ? prevState.activeFieldId
      : null;
  const activeSourceId =
    prevState.activeSourceId && sourceIds.has(prevState.activeSourceId)
      ? prevState.activeSourceId
      : null;
  let selectionChanged = false;
  const filteredSelection: string[] = [];
  for (let i = 0; i < prevState.objectSelection.length; i += 1) {
    const id = prevState.objectSelection[i];
    if (lookup.objectById.has(id)) filteredSelection.push(id);
    else selectionChanged = true;
  }
  if (activeObjectId && !filteredSelection.includes(activeObjectId)) {
    filteredSelection.push(activeObjectId);
    selectionChanged = true;
  }
  const objectSelection = selectionChanged ? filteredSelection : prevState.objectSelection;

  let tabsChanged = false;
  const filteredTabs: DocumentTab[] = [];
  for (let i = 0; i < prevState.tabs.length; i += 1) {
    const tab = prevState.tabs[i];
    if (tab.kind !== 'source' || (tab.sourceId !== undefined && sourceIds.has(tab.sourceId))) {
      filteredTabs.push(tab);
    } else {
      tabsChanged = true;
    }
  }
  const nextTabs =
    filteredTabs.length > 0
      ? tabsChanged
        ? filteredTabs
        : prevState.tabs
      : [{ kind: 'architecture' as const }];
  const activeStillOpen = nextTabs.some(
    (tab) =>
      tab.kind === prevState.activeDocument.kind &&
      tab.sourceId === prevState.activeDocument.sourceId,
  );
  const nextActiveDocument = activeStillOpen ? prevState.activeDocument : nextTabs[0];
  return {
    activeObjectId,
    activeFieldId,
    activeSourceId,
    objectSelection,
    tabs: nextTabs,
    activeDocument: nextActiveDocument,
  };
}

export function createProjectActions(session: WorkbenchSession, dependencies: Dependencies) {
  const {
    invalidateOperation,
    acceptView,
    refreshProjection,
    run,
    invalidateAfterEdit,
    acceptIntegration,
    prepareChanges,
    previewIntegrationSave,
    saveProject,
    directSaveIntegration,
    directSaveProject,
    openLdfImport,
  } = dependencies;
  const {
    stateRef,
    patchState,
    call,
    running,
    pendingGuard,
    epoch,
    changeConfirmation,
    catalogDecision,
    pendingReplacement,
  } = session;
  const { busy, integrationProcessing, importPaths } = session.state;
  const setNotice = session.field('notice');
  const setImportPaths = session.field('importPaths');
  const setImportPathText = session.field('importPathText');
  const setBusy = session.field('busy');
  const setIntegrationUnapplied = session.field('integrationUnapplied');
  const setIntegrationProcessing = session.field('integrationProcessing');
  const setStages = session.field('stages');
  const setGenerated = session.field('generated');
  const setBuilt = session.field('built');
  const setVirtualResult = session.field('virtualResult');
  const setOperationIssues = session.field('operationIssues');
  const setBuildDirectory = session.field('buildDirectory');
  const setSource = session.field('source');
  const setProjectName = session.field('projectName');
  const setProjectDirectory = session.field('projectDirectory');
  const setSettingsNotice = session.field('settingsNotice');

  async function chooseDirectory(onChoose: (path: string) => void, defaultPath?: string | null) {
    if (!native || busy) return;
    try {
      const path = await openNativeDialog(
        {
          directory: true,
          multiple: false,
          ...(defaultPath ? { defaultPath } : {}),
          title: translate('workflow.dialog.chooseDirectory'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (typeof path === 'string') onChoose(path);
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.error.chooseDirectory', { error: errorText(error) }),
      });
    }
  }

  async function chooseBinary(onChoose: (path: string) => void) {
    if (!native || busy) return;
    try {
      const path = await openNativeDialog(
        {
          multiple: false,
          title: translate('workflow.dialog.chooseBinary'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (typeof path === 'string') onChoose(path);
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.error.chooseBinary', { error: errorText(error) }),
      });
    }
  }

  async function chooseFiles() {
    if (!native || busy) return;
    try {
      const defaultPath = session.capabilitiesRef.current?.dialogDirectories?.arxml ?? undefined;
      const paths = await openNativeDialog(
        {
          multiple: true,
          ...(defaultPath ? { defaultPath } : {}),
          filters: [{ name: 'AUTOSAR ARXML', extensions: ['arxml'] }],
          title: translate('workflow.dialog.chooseArxml'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (paths) {
        const selected = Array.isArray(paths) ? paths : [paths];
        setImportPaths(selected);
        setImportPathText(selected.join('\n'));
      }
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.error.chooseFiles', { error: errorText(error) }),
      });
    }
  }

  function defaultChannelName(filePath: string, used: Set<string>, index: number): string {
    const fileName = filePath.split(/[\\/]/).pop() ?? '';
    const stem = fileName
      .replace(/\.dbc$/i, '')
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const base = stem || `Can${index}`;
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${base}_${suffix}`;
      suffix += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  }

  function buildDbcChannels(paths: string[], previous: DbcChannelInput[] = []): DbcChannelInput[] {
    const previousByPath = new Map(previous.map((item) => [item.path, item.channelName]));
    const used = new Set<string>();
    return paths.map((path, index) => {
      const existing = previousByPath.get(path)?.trim();
      if (existing && !used.has(existing.toLowerCase())) {
        used.add(existing.toLowerCase());
        return { channelName: existing, path };
      }
      return { channelName: defaultChannelName(path, used, index), path };
    });
  }

  function invalidateDbcPreviewSeq() {
    getDbcPreviewSeq(session).current += 1;
  }

  function dbcBlueprintInvalidationPatch(current = stateRef.current): Partial<WorkbenchState> {
    return {
      dbcProjectPreview: null,
      dbcSelectedRxSignal: null,
      ...(current.projectPreviewKind === 'dbc' ? { projectPreview: null } : {}),
    };
  }

  async function inspectDbcImport(
    overrideChannels?: DbcChannelInput[],
    overrideEcuNode?: string | null,
    overrideEncoding?: import('../../ipc/types').NetworkTextEncoding,
  ) {
    if (!native) return;
    const inspectSeqRef = getDbcInspectSeq(session);
    const previewSeqRef = getDbcPreviewSeq(session);
    const seq = ++inspectSeqRef.current;
    previewSeqRef.current += 1;
    const generation = epoch.current;
    const current = stateRef.current;
    const channels = overrideChannels ?? current.dbcChannels;
    if (!channels.length) {
      patchState({
        dbcInspecting: false,
        dbcInspection: null,
        ...dbcBlueprintInvalidationPatch(current),
      });
      return;
    }
    const requestedEcu =
      overrideEcuNode !== undefined ? overrideEcuNode : current.dbcEcuNode.trim() || null;
    const effectiveEncoding = overrideEncoding ?? current.dbcEncoding;
    const encodingParam = effectiveEncoding === 'auto' ? null : effectiveEncoding;
    const isCurrentInspect = () => generation === epoch.current && inspectSeqRef.current === seq;

    patchState({
      dbcInspecting: true,
      notice: null,
      ...dbcBlueprintInvalidationPatch(current),
    });

    try {
      let report = await call('inspect_dbc_import', {
        channels,
        ecuNode: requestedEcu,
        encoding: encodingParam,
      });
      if (!isCurrentInspect()) return;

      // For a single-ECU DBC, wait until that node's direction stats finish computing
      // before exposing the inspection result so counts never flash 0/unselected.
      if (
        !requestedEcu &&
        report.nodes.length === 1 &&
        !report.selectedEcuNode &&
        report.nodes[0]
      ) {
        const onlyNode = report.nodes[0];
        report = await call('inspect_dbc_import', {
          channels,
          ecuNode: onlyNode,
          encoding: encodingParam,
        });
        if (!isCurrentInspect()) return;
      }

      const nextEcu = requestedEcu
        ? (report.selectedEcuNode ?? requestedEcu)
        : report.nodes.length === 1
          ? (report.selectedEcuNode ?? report.nodes[0] ?? '')
          : (report.selectedEcuNode ?? '');
      patchState({
        dbcInspecting: false,
        dbcInspection: report,
        dbcEcuNode: nextEcu,
        notice: null,
      });
    } catch (error) {
      if (!isCurrentInspect() || isStaleSupersededError(error)) return;
      const prevInspection = stateRef.current.dbcInspection;
      patchState({
        dbcInspecting: false,
        // Retain discovered node names so the user can switch nodes or retry, while
        // clearing stale direction stats and `canImport` from any previous node.
        dbcInspection: prevInspection
          ? {
              ...prevInspection,
              selectedEcuNode: null,
              canImport: false,
              rxMessages: 0,
              txMessages: 0,
              rxSignals: 0,
              txSignals: 0,
              channels: [],
              conflicts: [],
              unsupportedItems: [],
            }
          : null,
      });
      const label = message('activity.inspectDbc');
      setNotice({
        tone: 'error',
        text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
        detail: errorText(error),
      });
    }
  }

  async function applyDbcFileSelection(
    paths: readonly string[],
    options?: { preserveExistingChannelNames?: boolean; openEntry?: boolean },
  ) {
    const cleaned = paths.map((item) => item.trim()).filter(Boolean);
    if (!cleaned.length) return;
    getDbcPreviewSeq(session).current += 1;
    const previous = options?.preserveExistingChannelNames ? stateRef.current.dbcChannels : [];
    const nextChannels = buildDbcChannels(cleaned, previous);
    if (options?.openEntry) {
      openProjectEntry('dbc');
    } else if (!stateRef.current.workspace && stateRef.current.source !== 'dbc') {
      setSource('dbc');
    }
    patchState({
      dbcChannels: nextChannels,
      dbcPathText: cleaned.join('\n'),
      dbcInspection: null,
      dbcEcuNode: '',
      ...dbcBlueprintInvalidationPatch(),
    });
    await inspectDbcImport(nextChannels, null);
  }

  async function chooseDbcFiles() {
    if (!native || busy) return;
    try {
      const defaultPath = session.capabilitiesRef.current?.dialogDirectories?.dbc ?? undefined;
      const paths = await openNativeDialog(
        {
          multiple: true,
          ...(defaultPath ? { defaultPath } : {}),
          filters: [{ name: 'CAN DBC', extensions: ['dbc'] }],
          title: translate('workflow.dialog.chooseDbc'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (paths) {
        const selected = Array.isArray(paths) ? paths : [paths];
        if (!selected.some((item) => typeof item === 'string' && item.trim())) return;
        await applyDbcFileSelection(selected, { preserveExistingChannelNames: true });
      }
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.error.chooseFiles', { error: errorText(error) }),
      });
    }
  }

  function updateDbcChannelName(index: number, channelName: string) {
    getDbcInspectSeq(session).current += 1;
    getDbcPreviewSeq(session).current += 1;
    const nextChannels = stateRef.current.dbcChannels.map((item, i) =>
      i === index ? { ...item, channelName } : item,
    );
    patchState({
      dbcChannels: nextChannels,
      dbcInspecting: false,
      dbcInspection: null,
      ...dbcBlueprintInvalidationPatch(),
    });
  }

  function removeDbcChannel(index: number) {
    getDbcInspectSeq(session).current += 1;
    getDbcPreviewSeq(session).current += 1;
    const nextChannels = stateRef.current.dbcChannels.filter((_, i) => i !== index);
    patchState({
      dbcChannels: nextChannels,
      dbcPathText: nextChannels.map((item) => item.path).join('\n'),
      dbcInspecting: false,
      dbcInspection: null,
      ...dbcBlueprintInvalidationPatch(),
      ...(nextChannels.length === 0 ? { dbcEcuNode: '' } : {}),
    });
  }

  function setDbcChannelsFromText(rawText: string) {
    getDbcInspectSeq(session).current += 1;
    getDbcPreviewSeq(session).current += 1;
    const paths = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const nextChannels = buildDbcChannels(paths, stateRef.current.dbcChannels);
    patchState({
      dbcPathText: rawText,
      dbcChannels: nextChannels,
      dbcInspecting: false,
      dbcInspection: null,
      ...dbcBlueprintInvalidationPatch(),
    });
  }

  async function selectDbcEcuNode(node: string) {
    getDbcPreviewSeq(session).current += 1;
    patchState({
      dbcEcuNode: node,
      ...dbcBlueprintInvalidationPatch(),
    });
    if (stateRef.current.dbcChannels.length) {
      await inspectDbcImport(stateRef.current.dbcChannels, node.trim() || null);
    } else {
      getDbcInspectSeq(session).current += 1;
    }
  }

  async function selectDbcEncoding(encoding: import('../../ipc/types').NetworkTextEncoding) {
    getDbcPreviewSeq(session).current += 1;
    patchState({
      dbcEncoding: encoding,
      dbcInspection: null,
      ...dbcBlueprintInvalidationPatch(),
    });
    if (stateRef.current.dbcChannels.length) {
      await inspectDbcImport(
        stateRef.current.dbcChannels,
        stateRef.current.dbcEcuNode.trim() || null,
        encoding,
      );
    } else {
      getDbcInspectSeq(session).current += 1;
    }
  }

  function previewDbcProject() {
    void replaceProject(message('activity.importDbc'), async () => {
      const current = stateRef.current;
      const ecuNode = current.dbcEcuNode.trim();
      const projectName = current.projectName.trim();
      const projectDirectory = current.projectDirectory;
      const encoding = current.dbcEncoding;
      const channels = current.dbcChannels.map((ch) => ({ ...ch }));
      if (
        !channels.length ||
        !ecuNode ||
        !projectDirectory ||
        !projectName ||
        current.dbcInspecting ||
        !current.dbcInspection?.canImport ||
        current.dbcInspection.selectedEcuNode !== ecuNode
      ) {
        setNotice({ tone: 'error', text: message('workflow.dbc.requireInputs') });
        return;
      }
      const inspectSeqRef = getDbcInspectSeq(session);
      const previewSeqRef = getDbcPreviewSeq(session);
      const inspectSeq = inspectSeqRef.current;
      const previewSeq = ++previewSeqRef.current;
      const generation = epoch.current;
      await run(
        { kind: 'action', label: message('activity.previewDbcImport') },
        () =>
          call('preview_dbc_project_creation', {
            request: {
              directory: projectDirectory,
              name: projectName,
              ecuNode,
              channels,
              encoding: encoding === 'auto' ? null : encoding,
            },
          }),
        (dbcPreview) => {
          const live = stateRef.current;
          const channelsMatch =
            live.dbcChannels.length === channels.length &&
            live.dbcChannels.every(
              (ch, idx) =>
                ch.channelName === channels[idx]?.channelName && ch.path === channels[idx]?.path,
            );
          if (
            generation !== epoch.current ||
            previewSeqRef.current !== previewSeq ||
            inspectSeqRef.current !== inspectSeq ||
            live.dbcInspecting ||
            live.projectDirectory !== projectDirectory ||
            live.projectName.trim() !== projectName ||
            live.dbcEcuNode.trim() !== ecuNode ||
            live.dbcEncoding !== encoding ||
            !channelsMatch
          ) {
            return;
          }
          patchState({
            dbcInspection: dbcPreview.inspection,
            dbcProjectPreview: dbcPreview,
            dbcSelectedRxSignal: null,
            projectPreview: dbcPreview.project,
            projectPreviewKind: 'dbc',
          });
        },
      );
    });
  }

  async function previewExportDbc() {
    if (!stateRef.current.workspace) return;
    await run(
      { kind: 'action', label: message('activity.previewDbcExport') },
      () => call('preview_export_dbc'),
      (bundle) => patchState({ dbcExportPreview: bundle, notice: null }),
    );
  }

  async function confirmExportDbc() {
    const current = stateRef.current;
    if (!current.dbcExportPreview) return;
    const directory = current.dbcExportDirectory.trim();
    if (!directory) {
      setNotice({ tone: 'error', text: message('workflow.dbc.exportRequireDirectory') });
      return;
    }
    await run(
      { kind: 'action', label: message('activity.exportDbc') },
      () => call('export_dbc_to_directory', { directory }),
      (report) => {
        patchState({ dbcExportPreview: null });
        setNotice({
          tone: 'success',
          text: message('workflow.dbc.exported', {
            count: report.files.length,
            directory: report.directory,
          }),
        });
      },
    );
  }

  async function exportValidationReport(format: ReportFormat): Promise<ReportExportOutcome | null> {
    const current = stateRef.current;
    if (!current.workspace) return null;
    const formatMeta: Record<ReportFormat, { label: string; ext: string; filterName: string }> = {
      html: { label: 'HTML', ext: 'html', filterName: 'HTML Report' },
      sarif: { label: 'SARIF 2.1.0', ext: 'sarif', filterName: 'SARIF 2.1.0 Report' },
      json: { label: 'JSON', ext: 'json', filterName: 'JSON Report' },
    };
    const meta = formatMeta[format];
    const safeStem =
      current.workspace.name
        .trim()
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'autra-project';
    const fileName = `${safeStem}-validation-report.${meta.ext}`;
    const anchorPath = current.memberProjectPath ?? current.workspace.files[0]?.path ?? '';
    const lastSep = Math.max(anchorPath.lastIndexOf('/'), anchorPath.lastIndexOf('\\'));
    const defaultPath = lastSep >= 0 ? `${anchorPath.slice(0, lastSep + 1)}${fileName}` : fileName;

    const selectedPath = await saveNativeDialog(
      {
        title: translate('workflow.report.saveDialogTitle', { format: meta.label }),
        defaultPath,
        filters: [{ name: meta.filterName, extensions: [meta.ext] }],
      },
      Boolean(current.capabilities?.verificationMode),
    );
    if (!selectedPath || !selectedPath.trim()) return null;

    let exported: ReportExportOutcome | null = null;
    await run(
      { kind: 'action', label: message('activity.exportValidationReport') },
      () =>
        call('export_validation_report', {
          format,
          outputPath: selectedPath,
        }),
      (outcome) => {
        exported = outcome;
        setNotice({
          tone: outcome.passed ? 'success' : 'warning',
          text: outcome.passed
            ? message('workflow.report.exportedPass', {
                format: meta.label,
                path: outcome.outputPath,
                warnings: outcome.warningCount,
              })
            : message('workflow.report.exportedFail', {
                format: meta.label,
                path: outcome.outputPath,
                errors: outcome.errorCount,
                warnings: outcome.warningCount,
              }),
        });
      },
    );
    return exported;
  }

  async function exportOdxD(): Promise<OdxExportOutcome | null> {
    const current = stateRef.current;
    if (!current.workspace) return null;
    const safeStem =
      current.workspace.name
        .trim()
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'ecu-diagnostics';
    const fileName = `${safeStem}.odx-d`;
    const anchorPath = current.memberProjectPath ?? current.workspace.files[0]?.path ?? '';
    const lastSep = Math.max(anchorPath.lastIndexOf('/'), anchorPath.lastIndexOf('\\'));
    const defaultPath = lastSep >= 0 ? `${anchorPath.slice(0, lastSep + 1)}${fileName}` : fileName;

    const selectedPath = await saveNativeDialog(
      {
        title: translate('workflow.odx.saveDialogTitle'),
        defaultPath,
        filters: [{ name: 'ODX-D Diagnostic Database', extensions: ['odx-d'] }],
      },
      Boolean(current.capabilities?.verificationMode),
    );
    if (!selectedPath || !selectedPath.trim()) return null;

    let exported: OdxExportOutcome | null = null;
    await run(
      { kind: 'action', label: message('activity.exportOdx') },
      () =>
        call('export_odx_d', {
          outputPath: selectedPath,
        }),
      (outcome) => {
        exported = outcome;
        setNotice({
          tone: 'success',
          text: message('workflow.odx.exported', {
            path: outcome.outputPath,
            dids: outcome.summary.didCount,
            dtcs: outcome.summary.dtcCount,
            services: outcome.summary.serviceCount,
          }),
        });
      },
    );
    return exported;
  }

  function resolveActionChannelInfo(
    current: WorkbenchState,
    query: {
      id?: string;
      name?: string;
      clusterPath?: string | null;
      physicalChannelPath?: string | null;
    },
  ) {
    if (!current.projection) return null;
    const lookup = indexProjection(current.projection);
    const { channelMap } = collectCanChannels(
      current.projection,
      current.integrationInspection?.description ?? null,
      lookup,
      current.changes,
    );
    const trimmedId = query.id?.trim() ?? '';
    if (trimmedId && channelMap.has(trimmedId)) {
      return channelMap.get(trimmedId) ?? null;
    }
    const trimmedCluster = query.clusterPath?.trim() ?? '';
    if (trimmedCluster) {
      const byCluster = [...channelMap.values()].find(
        (ch) => !ch.identityUnresolved && ch.clusterPath === trimmedCluster,
      );
      if (byCluster) return byCluster;
    }
    const trimmedPhys = query.physicalChannelPath?.trim() ?? '';
    if (trimmedPhys) {
      const byPhys = [...channelMap.values()].find(
        (ch) => !ch.identityUnresolved && ch.physicalChannelPath === trimmedPhys,
      );
      if (byPhys) return byPhys;
    }
    const trimmedName = query.name?.trim() ?? '';
    if (trimmedName) {
      if (channelMap.has(trimmedName)) {
        return channelMap.get(trimmedName) ?? null;
      }
      const byName = [...channelMap.values()].filter(
        (ch) =>
          ch.name === trimmedName ||
          ch.name.toLowerCase() === trimmedName.toLowerCase() ||
          ch.id.toLowerCase() === trimmedName.toLowerCase(),
      );
      if (byName.length === 1) return byName[0];
      if (byName.some((ch) => ch.identityUnresolved)) {
        return byName.find((ch) => ch.identityUnresolved) ?? null;
      }
    }
    return null;
  }

  async function openDbcDeltaUpdate(preferredChannel?: string, preferredMode?: DbcDialogMode) {
    const current = stateRef.current;
    if (!current.workspace) return;
    if (current.integrationInspection?.layers) {
      setNotice({ tone: 'error', text: message('shell.reason.layeredDbc') });
      return;
    }
    const trimmedPrefArg = preferredChannel?.trim() ?? '';
    let resolvedPreferredChannel = trimmedPrefArg;
    if (preferredMode !== 'add' && trimmedPrefArg) {
      const liveChannel = resolveActionChannelInfo(current, {
        id: trimmedPrefArg,
        name: trimmedPrefArg,
        clusterPath: trimmedPrefArg.startsWith('/') ? trimmedPrefArg : null,
      });
      if (liveChannel?.identityUnresolved) {
        setNotice({ tone: 'info', text: message('editor.comm.channelUnresolvedReason') });
        return;
      }
      if (liveChannel?.clusterPath) {
        if (
          trimmedPrefArg.startsWith('/') &&
          trimmedPrefArg !== liveChannel.clusterPath &&
          !trimmedPrefArg.startsWith(`${liveChannel.clusterPath}/`)
        ) {
          setNotice({ tone: 'info', text: message('editor.comm.channelUnresolvedReason') });
          return;
        }
        // Prefer the authoritative clusterPath over raw controller ID/shortName so a controller
        // named e.g. "ClusterB" mapped to "/Extract/ClusterA" always selects ClusterA (R4 #2).
        resolvedPreferredChannel = liveChannel.clusterPath;
      }
    }
    await guardContext(message('activity.previewDbcDelta'), async () => {
      rememberDialogOpener();
      await run(
        { kind: 'action', label: message('activity.listDbcChannels') },
        () => call('list_dbc_channels'),
        (channels) => {
          const hasChannels = channels.length > 0;
          const mode: DbcDialogMode = !hasChannels ? 'add' : (preferredMode ?? 'delta');
          const trimmedPref = resolvedPreferredChannel;
          const matched =
            hasChannels && trimmedPref
              ? (channels.find(
                  (ch) =>
                    ch.clusterPath === trimmedPref || trimmedPref.startsWith(`${ch.clusterPath}/`),
                ) ??
                (() => {
                  const nameMatches = channels.filter(
                    (ch) =>
                      ch.channelName === trimmedPref ||
                      ch.clusterShortName === trimmedPref ||
                      ch.channelName.toLowerCase() === trimmedPref.toLowerCase(),
                  );
                  return nameMatches.length === 1 ? nameMatches[0] : undefined;
                })())
              : undefined;
          // When an explicit target channel was requested for delta update and failed to match,
          // NEVER silently fall back to channels[0] (P1-B).
          const selected = hasChannels
            ? trimmedPref && mode === 'delta'
              ? (matched ?? null)
              : (matched ?? channels[0])
            : null;
          patchState({
            dbcDeltaOpen: true,
            dbcDialogMode: mode,
            dbcDeltaChannels: channels,
            dbcDeltaTargetChannel: selected?.clusterPath ?? '',
            dbcDeltaPath: '',
            dbcDeltaEcuNode: selected?.defaultEcuNode ?? '',
            dbcDeltaEncoding: 'auto',
            dbcDeltaPreview: null,
            dbcDeltaPreviewInputs: null,
            dbcDeltaDiffPath: '',
            dbcAddPath: '',
            dbcAddChannelName: suggestNextChannelName(channels),
            dbcAddEcuNode: '',
            dbcAddFdMode: 'auto',
            dbcAddNominalBitrate: '',
            dbcAddDataBitrate: '',
            dbcAddEncoding: 'auto',
            dbcAddPreview: null,
            dbcAddPreviewInputs: null,
            dbcAddPreviewRequest: null,
            dbcAddDiffPath: '',
            notice: null,
          });
        },
      );
    });
  }

  function closeDbcDeltaUpdate() {
    patchState({
      dbcDeltaOpen: false,
      dbcDeltaPreview: null,
      dbcDeltaPreviewInputs: null,
      dbcDeltaDiffPath: '',
      dbcAddPreview: null,
      dbcAddPreviewInputs: null,
      dbcAddPreviewRequest: null,
      dbcAddDiffPath: '',
    });
  }

  async function previewDbcDeltaUpdate(overrides?: {
    targetChannel?: string;
    dbcPath?: string;
    ecuNode?: string;
    encoding?: import('../../ipc/types').NetworkTextEncoding;
  }) {
    const current = stateRef.current;
    if (!current.workspace) return;
    const targetChannel = (overrides?.targetChannel ?? current.dbcDeltaTargetChannel).trim();
    const dbcPath = (overrides?.dbcPath ?? current.dbcDeltaPath).trim();
    const ecuNode = (overrides?.ecuNode ?? current.dbcDeltaEcuNode).trim();
    const encoding = overrides?.encoding ?? current.dbcDeltaEncoding;
    // Always clear any prior preview before starting a new comparison so cancellation or
    // failure can never leave an older channel/file/ECU preview armed for Confirm.
    patchState({
      ...(overrides?.targetChannel !== undefined ? { dbcDeltaTargetChannel: targetChannel } : {}),
      ...(overrides?.dbcPath !== undefined ? { dbcDeltaPath: dbcPath } : {}),
      ...(overrides?.ecuNode !== undefined ? { dbcDeltaEcuNode: ecuNode } : {}),
      ...(overrides?.encoding !== undefined ? { dbcDeltaEncoding: encoding } : {}),
      dbcDeltaPreview: null,
      dbcDeltaPreviewInputs: null,
      dbcDeltaDiffPath: '',
    });
    if (!targetChannel || !dbcPath) {
      setNotice({ tone: 'error', text: message('workflow.dbc.deltaRequireInputs') });
      return;
    }
    await run(
      { kind: 'action', label: message('activity.previewDbcDelta') },
      () =>
        call('preview_dbc_delta_update', {
          request: {
            targetChannel,
            dbcPath,
            ecuNode: ecuNode || null,
            encoding: encoding === 'auto' ? null : encoding,
          },
        }),
      (preview) => {
        const firstChanged =
          preview.files.find((f) => f.changed)?.path ?? preview.files[0]?.path ?? '';
        const boundChannel = preview.clusterPath || targetChannel;
        patchState({
          dbcDeltaTargetChannel: boundChannel,
          dbcDeltaPath: dbcPath,
          dbcDeltaEcuNode: preview.ecuNode,
          dbcDeltaEncoding: encoding,
          dbcDeltaPreview: preview,
          dbcDeltaPreviewInputs: {
            targetChannel: boundChannel,
            dbcPath,
            ecuNode: preview.ecuNode,
            encoding,
          },
          dbcDeltaDiffPath: firstChanged,
          notice: null,
        });
      },
    );
  }

  async function chooseDbcDeltaFile() {
    if (!native || busy) return;
    try {
      const defaultPath = session.capabilitiesRef.current?.dialogDirectories?.dbc ?? undefined;
      const selected = await openNativeDialog(
        {
          multiple: false,
          ...(defaultPath ? { defaultPath } : {}),
          filters: [{ name: 'CAN DBC', extensions: ['dbc'] }],
          title: translate('workflow.dialog.chooseDbc'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path === 'string' && path.trim()) {
        patchState({
          dbcDeltaPath: path,
          dbcDeltaPreview: null,
          dbcDeltaPreviewInputs: null,
          dbcDeltaDiffPath: '',
        });
        if (stateRef.current.dbcDeltaTargetChannel.trim()) {
          await previewDbcDeltaUpdate({ dbcPath: path });
        }
      }
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.error.chooseFiles', { error: errorText(error) }),
      });
    }
  }

  async function confirmDbcDeltaUpdate() {
    const current = stateRef.current;
    const preview = current.dbcDeltaPreview;
    if (!current.workspace || !preview || !preview.canApply || !preview.hasChanges) return;
    const currentChannel = current.dbcDeltaTargetChannel.trim();
    const currentPath = current.dbcDeltaPath.trim();
    const currentEcu = current.dbcDeltaEcuNode.trim();
    const currentEncoding = current.dbcDeltaEncoding;
    const bound = current.dbcDeltaPreviewInputs;
    const expectedChannel = (bound?.targetChannel ?? preview.clusterPath).trim();
    const expectedPath = (bound?.dbcPath ?? preview.dbcPath).trim();
    const expectedEcu = (bound?.ecuNode ?? preview.ecuNode).trim();
    const expectedEncoding = bound?.encoding ?? 'auto';
    if (
      !currentPath ||
      currentChannel !== expectedChannel ||
      currentPath !== expectedPath ||
      currentEcu !== expectedEcu ||
      currentEncoding !== expectedEncoding
    ) {
      return;
    }
    const request = {
      targetChannel: preview.clusterPath,
      dbcPath: currentPath,
      ecuNode: preview.ecuNode.trim() || null,
      encoding: currentEncoding === 'auto' ? null : currentEncoding,
    };
    const generation = epoch.current;
    let appliedWorkspace: WorkspaceView | null = null;
    let appliedProjection: ProjectProjection | null = null;
    let appliedStats: {
      addedMessages: number;
      modifiedMessages: number;
      removedMessages: number;
      changedFiles: number;
    } | null = null;
    await run(
      { kind: 'action', label: message('activity.applyDbcDelta') },
      async () => {
        // Let the dialog's busy indicator paint cleanly before starting heavy Rust ARXML
        // delta-merge work so WebKitGTK's software renderer is not CPU-starved mid-frame.
        await waitNextPaintFrame();
        if (generation !== epoch.current) throw new StaleDeliverySupersededError();
        const outcome = await call('apply_dbc_delta_update', {
          request,
          revision: preview.revision,
        });
        if (generation !== epoch.current) return outcome;
        // Close the heavy DBC delta preview dialog in its own paint frame before committing
        // the new projection so Radix Dialog unmount + full-window backdrop repaint never
        // collides with mounting the updated communication matrix in a single frame.
        if (stateRef.current.dbcDeltaOpen) {
          await waitNextPaintFrame();
          if (generation !== epoch.current) return outcome;
          patchState({
            dbcDeltaOpen: false,
            dbcDeltaPreview: null,
            dbcDeltaPreviewInputs: null,
            dbcDeltaDiffPath: '',
          });
          // Two frames ensure WebKitGTK's software repaint of dialog unmount finishes and
          // yields at least one clean idle rAF/timer tick before pre-warming the matrix.
          await waitNextPaintFrame();
          if (generation !== epoch.current) return outcome;
          await waitNextPaintFrame();
        }
        if (generation !== epoch.current) return outcome;
        // Pre-warm the CommunicationView model cache off the commit frame when the user is
        // viewing Communication so mounting the new frames does not pay model construction
        // inside React render.
        if (
          stateRef.current.activeDocument.kind === 'communication' &&
          !(outcome.projection.diagnostics ?? []).some((d) => d.severity === 'error')
        ) {
          const nextSaved = outcome.projection.dirty
            ? stateRef.current.savedValues
            : (getCachedProjectionBaseline(outcome.projection) ?? stateRef.current.savedValues);
          buildCommunicationModel(
            outcome.projection,
            null,
            stateRef.current.changes,
            EMPTY_MARKS,
            nextSaved,
          );
          await waitNextPaintFrame();
        }
        return outcome;
      },
      (outcome) => {
        appliedWorkspace = outcome.workspace;
        appliedProjection = outcome.projection;
        appliedStats = {
          addedMessages: outcome.stats.addedMessages,
          modifiedMessages: outcome.stats.modifiedMessages,
          removedMessages: outcome.stats.removedMessages,
          changedFiles: outcome.changedFiles,
        };
        invalidateAfterEdit();
        invalidateRefreshLanes(session, ['assembly', 'gateway', 'lin', 'integration']);
        const coordinator = getRefreshCoordinator(session);
        const nextFp = outcome.projection.inputFingerprint || activeSessionFingerprint(session);
        if (nextFp) {
          coordinator.autoInspectedFingerprint = nextFp;
        }
        const pruned = pruneSelectionForProjection(stateRef.current, outcome.projection);
        const nextDocKind = pruned.activeDocument.kind;
        patchState({
          workspace: outcome.workspace,
          projection: outcome.projection,
          projectionStatus: 'ready',
          projectionError: null,
          memberProjectPath: outcome.projection.projectPath,
          ...pruned,
          assemblyProjection: null,
          assemblyProjectionStatus:
            nextDocKind === 'scheduling' ||
            nextDocKind === 'architecture' ||
            nextDocKind === 'testbench'
              ? 'loading'
              : 'idle',
          assemblyProjectionError: null,
          assemblyProjectionFingerprint: null,
          gatewayProjection: null,
          gatewayProjectionStatus: nextDocKind === 'communication' ? 'loading' : 'idle',
          gatewayProjectionError: null,
          gatewayProjectionFingerprint: null,
          linProjection: null,
          linProjectionStatus: 'idle',
          linProjectionError: null,
          linProjectionFingerprint: null,
          integrationSavePending: false,
          savePreview: null,
          generationPreview: null,
          changePreview: null,
          preparedChangeSet: null,
          applicationPreview: null,
          dbcDeltaOpen: false,
          dbcDeltaPreview: null,
          dbcDeltaPreviewInputs: null,
          dbcDeltaDiffPath: '',
          sourceText: null,
          integrationInspection: null,
          integrationIssues: [],
          integrationPreview: null,
        });
      },
    );
    if (generation !== epoch.current || !appliedWorkspace || !appliedProjection) return;

    // Mount the in-flow success toast after the updated matrix paint completes and yields
    // a clean idle frame so `.notice-toast-stack` layout shift never merges into the mount frame.
    await waitNextPaintFrame();
    if (generation !== epoch.current) return;
    await waitNextPaintFrame();
    if (generation !== epoch.current) return;
    if (appliedStats) {
      const stats = appliedStats as {
        addedMessages: number;
        modifiedMessages: number;
        removedMessages: number;
        changedFiles: number;
      };
      setNotice({
        tone: 'success',
        text: message('workflow.dbc.deltaApplied', {
          channel: preview.targetChannel,
          added: stats.addedMessages,
          modified: stats.modifiedMessages,
          removed: stats.removedMessages,
          files: stats.changedFiles,
        }),
      });
    }

    // Reload active ARXML source tab text after a successful merge (matching batchEditing.ts).
    const activeDoc = stateRef.current.activeDocument;
    if (activeDoc.kind === 'source' && activeDoc.sourceId) {
      const targetSourceId = activeDoc.sourceId;
      const projectionSources = (appliedProjection as ProjectProjection).sources;
      if (projectionSources.some((src) => src.sourceId === targetSourceId)) {
        const sourceReadSeq = getSourceReadSeq(session);
        const readSeq = ++sourceReadSeq.current;
        const isSourceReadCurrent = () => {
          const live = stateRef.current;
          return (
            generation === epoch.current &&
            sourceReadSeq.current === readSeq &&
            live.activeDocument.kind === 'source' &&
            live.activeDocument.sourceId === targetSourceId
          );
        };
        try {
          const sourceText = await call('read_project_source', { sourceId: targetSourceId });
          if (generation !== epoch.current) return;
          if (isSourceReadCurrent()) {
            patchState({ sourceText, activeSourceId: targetSourceId });
          }
        } catch (error) {
          if (generation !== epoch.current) return;
          if (isSourceReadCurrent() && !isStaleSupersededError(error)) {
            patchState({ sourceText: null });
            setNotice({
              tone: 'error',
              text: composedMessage('workflow.error.readSource', { error: errorText(error) }),
            });
          }
        }
      }
    }

    if ((appliedWorkspace as WorkspaceView).integrationCandidate) {
      const coordinator = getRefreshCoordinator(session);
      const inspectSeq = ++coordinator.seq.integration;
      // Wait for the newly committed communication matrix to paint before starting
      // background integration inspection so validation never contends with first paint.
      await waitNextPaintFrame();
      if (generation !== epoch.current || coordinator.seq.integration !== inspectSeq) return;
      try {
        const report = await call('inspect_integration');
        if (generation !== epoch.current || coordinator.seq.integration !== inspectSeq) return;
        await waitNextPaintFrame();
        if (generation === epoch.current && coordinator.seq.integration === inspectSeq) {
          acceptIntegration(report);
        }
      } catch (error) {
        if (
          !isStaleSupersededError(error) &&
          generation === epoch.current &&
          coordinator.seq.integration === inspectSeq
        ) {
          const detail = errorText(error);
          patchState({
            stages: {
              ...stateRef.current.stages,
              validate: { state: 'failed', detail },
            },
            integrationNotice: composedMessage('workflow.error.integrationRecheckRequired', {
              error: detail,
            }),
          });
          setNotice({
            tone: 'error',
            text: composedMessage('workflow.error.batchRecheck', { error: detail }),
            detail,
          });
        }
      }
    }
  }

  async function previewDbcChannelAddition(overrides?: Partial<DbcAddPreviewInputs>) {
    const current = stateRef.current;
    if (!current.workspace) return;
    const nextInputs: DbcAddPreviewInputs = {
      dbcPath: (overrides?.dbcPath ?? current.dbcAddPath).trim(),
      channelName: (overrides?.channelName ?? current.dbcAddChannelName).trim(),
      ecuNode: (overrides?.ecuNode ?? current.dbcAddEcuNode).trim(),
      fdMode: overrides?.fdMode ?? current.dbcAddFdMode,
      nominalBitrate: (overrides?.nominalBitrate ?? current.dbcAddNominalBitrate).trim(),
      dataBitrate: (overrides?.dataBitrate ?? current.dbcAddDataBitrate).trim(),
      encoding: overrides?.encoding ?? current.dbcAddEncoding,
    };
    patchState({
      ...(overrides?.dbcPath !== undefined ? { dbcAddPath: nextInputs.dbcPath } : {}),
      ...(overrides?.channelName !== undefined
        ? { dbcAddChannelName: nextInputs.channelName }
        : {}),
      ...(overrides?.ecuNode !== undefined ? { dbcAddEcuNode: nextInputs.ecuNode } : {}),
      ...(overrides?.fdMode !== undefined ? { dbcAddFdMode: nextInputs.fdMode } : {}),
      ...(overrides?.nominalBitrate !== undefined
        ? { dbcAddNominalBitrate: nextInputs.nominalBitrate }
        : {}),
      ...(overrides?.dataBitrate !== undefined
        ? { dbcAddDataBitrate: nextInputs.dataBitrate }
        : {}),
      ...(overrides?.encoding !== undefined ? { dbcAddEncoding: nextInputs.encoding } : {}),
      dbcAddPreview: null,
      dbcAddPreviewInputs: null,
      dbcAddPreviewRequest: null,
      dbcAddDiffPath: '',
    });
    if (!nextInputs.dbcPath) {
      setNotice({ tone: 'error', text: message('workflow.dbc.addRequireInputs') });
      return;
    }
    const request = buildDbcChannelAdditionRequest(nextInputs);
    await run(
      { kind: 'action', label: message('activity.previewDbcChannelAdd') },
      () => call('preview_dbc_channel_addition', { request }),
      (preview) => {
        const firstChanged =
          preview.files.find((f) => f.changed)?.path ?? preview.files[0]?.path ?? '';
        const resolvedChannelName = nextInputs.channelName || preview.suggestedChannelName;
        const resolvedEcu = preview.selectedEcuNode ?? nextInputs.ecuNode;
        const resolvedFdMode = preview.effectiveFdEnabled ? 'fd' : 'classic';
        const resolvedNominal = bitrateKbpsString(preview.effectiveNominalBitrate);
        const resolvedData = preview.effectiveFdEnabled
          ? bitrateKbpsString(preview.effectiveDataBitrate)
          : '';
        const boundInputs: DbcAddPreviewInputs = {
          dbcPath: nextInputs.dbcPath,
          channelName: resolvedChannelName,
          ecuNode: resolvedEcu,
          fdMode: resolvedFdMode,
          nominalBitrate: resolvedNominal,
          dataBitrate: resolvedData,
          encoding: nextInputs.encoding,
        };
        patchState({
          dbcAddPath: boundInputs.dbcPath,
          dbcAddChannelName: boundInputs.channelName,
          dbcAddEcuNode: boundInputs.ecuNode,
          dbcAddFdMode: boundInputs.fdMode,
          dbcAddNominalBitrate: boundInputs.nominalBitrate,
          dbcAddDataBitrate: boundInputs.dataBitrate,
          dbcAddEncoding: boundInputs.encoding,
          dbcAddPreview: preview,
          dbcAddPreviewInputs: boundInputs,
          dbcAddPreviewRequest: request,
          dbcAddDiffPath: firstChanged,
          notice: null,
        });
      },
    );
  }

  async function chooseDbcAddFile() {
    if (!native || busy) return;
    try {
      const defaultPath = session.capabilitiesRef.current?.dialogDirectories?.dbc ?? undefined;
      const selected = await openNativeDialog(
        {
          multiple: false,
          ...(defaultPath ? { defaultPath } : {}),
          filters: [{ name: 'CAN DBC', extensions: ['dbc'] }],
          title: translate('workflow.dialog.chooseDbc'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (typeof path === 'string' && path.trim()) {
        patchState({
          dbcAddPath: path,
          dbcAddEcuNode: '',
          dbcAddFdMode: 'auto',
          dbcAddNominalBitrate: '',
          dbcAddDataBitrate: '',
          dbcAddPreview: null,
          dbcAddPreviewInputs: null,
          dbcAddPreviewRequest: null,
          dbcAddDiffPath: '',
        });
        await previewDbcChannelAddition({
          dbcPath: path,
          ecuNode: '',
          fdMode: 'auto',
          nominalBitrate: '',
          dataBitrate: '',
        });
      }
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.error.chooseFiles', { error: errorText(error) }),
      });
    }
  }

  async function confirmDbcChannelAddition() {
    const current = stateRef.current;
    const preview = current.dbcAddPreview;
    const request = current.dbcAddPreviewRequest;
    const bound = current.dbcAddPreviewInputs;
    if (!native || running.current) return;
    if (!current.workspace || !preview || !preview.canApply || !request || !bound) return;
    if (
      current.dbcAddPath.trim() !== bound.dbcPath.trim() ||
      current.dbcAddChannelName.trim() !== bound.channelName.trim() ||
      current.dbcAddEcuNode.trim() !== bound.ecuNode.trim() ||
      current.dbcAddFdMode !== bound.fdMode ||
      current.dbcAddNominalBitrate.trim() !== bound.nominalBitrate.trim() ||
      current.dbcAddDataBitrate.trim() !== bound.dataBitrate.trim() ||
      current.dbcAddEncoding !== bound.encoding
    ) {
      return;
    }
    const label = message('activity.applyDbcChannelAdd');
    const generation = epoch.current;
    running.current = true;
    patchState({ busy: label, notice: null });
    try {
      const outcome = await call('apply_dbc_channel_addition', {
        request,
        revision: preview.revision,
      });
      if (generation !== epoch.current) return;
      invalidateAfterEdit();
      invalidateRefreshLanes(session, ['projection', 'assembly', 'gateway', 'lin', 'integration']);
      const coordinator = getRefreshCoordinator(session);
      patchState({
        workspace: outcome.workspace,
        projectionStatus: 'loading',
        projectionError: null,
        assemblyProjection: null,
        assemblyProjectionStatus: 'idle',
        assemblyProjectionError: null,
        assemblyProjectionFingerprint: null,
        gatewayProjection: null,
        gatewayProjectionStatus: 'loading',
        gatewayProjectionError: null,
        gatewayProjectionFingerprint: null,
        linProjection: null,
        linProjectionStatus: 'idle',
        linProjectionError: null,
        linProjectionFingerprint: null,
        integrationSavePending: false,
        savePreview: null,
        generationPreview: null,
        changePreview: null,
        preparedChangeSet: null,
        applicationPreview: null,
        dbcDeltaOpen: false,
        dbcDeltaPreview: null,
        dbcDeltaPreviewInputs: null,
        dbcDeltaDiffPath: '',
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
        sourceText: null,
        integrationInspection: null,
        integrationIssues: [],
        integrationPreview: null,
      });
      const projOutcome = await refreshProjection({ force: true, silentNotice: true });
      if (generation !== epoch.current) return;
      const refreshedFp = activeSessionFingerprint(session);
      if (projOutcome.status === 'error') {
        const detail = projOutcome.error;
        patchState({
          projectionStatus: 'error',
          projectionError: detail,
          gatewayProjection: null,
          gatewayProjectionStatus: 'error',
          gatewayProjectionError: detail,
          gatewayProjectionFingerprint: refreshedFp,
          assemblyProjection: null,
          assemblyProjectionStatus: 'error',
          assemblyProjectionError: detail,
          assemblyProjectionFingerprint: refreshedFp,
          stages: {
            ...stateRef.current.stages,
            validate: { state: 'failed', detail },
          },
          integrationNotice: composedMessage('workflow.error.integrationRecheckRequired', {
            error: detail,
          }),
        });
        focusCommunication({ channel: outcome.stats.channelName, subTab: 'matrix' });
        setNotice({
          tone: 'error',
          text: composedMessage('controller.project.projectionFailed', { error: detail }),
          detail,
        });
        return;
      }
      if (projOutcome.status === 'superseded') return;
      let inspectFailed = false;
      if (outcome.workspace.integrationCandidate) {
        if (refreshedFp) {
          coordinator.autoInspectedFingerprint = refreshedFp;
        }
        const inspectSeq = ++coordinator.seq.integration;
        try {
          const report = await call('inspect_integration');
          if (generation === epoch.current && coordinator.seq.integration === inspectSeq) {
            acceptIntegration(report);
            if (!report.description) {
              inspectFailed = true;
              const detail =
                report.diagnostics.length > 0
                  ? errorText(report.diagnostics)
                  : message('workflow.stage.blockingErrors', {
                      count: report.diagnostics.length,
                    });
              setNotice({
                tone: 'error',
                text: composedMessage(
                  'workflow.dbc.channelAddedValidationFailed',
                  { error: detail },
                  { channel: outcome.stats.channelName },
                ),
                detail,
              });
            }
          }
        } catch (error) {
          if (
            !isStaleSupersededError(error) &&
            generation === epoch.current &&
            coordinator.seq.integration === inspectSeq
          ) {
            inspectFailed = true;
            const detail = errorText(error);
            patchState({
              stages: {
                ...stateRef.current.stages,
                validate: { state: 'failed', detail },
              },
              integrationNotice: composedMessage('workflow.error.integrationRecheckRequired', {
                error: detail,
              }),
            });
            setNotice({
              tone: 'error',
              text: composedMessage(
                'workflow.dbc.channelAddedValidationFailed',
                { error: detail },
                { channel: outcome.stats.channelName },
              ),
              detail,
            });
          }
        }
      }
      if (generation !== epoch.current) return;
      focusCommunication({ channel: outcome.stats.channelName, subTab: 'matrix' });
      if (!inspectFailed && !stateRef.current.notice) {
        setNotice({
          tone: 'success',
          text: message(
            outcome.stats.remappedCount > 0
              ? 'workflow.dbc.channelAddedWithRemap'
              : 'workflow.dbc.channelAdded',
            {
              channel: outcome.stats.channelName,
              frames: outcome.stats.addedFrames,
              signals: outcome.stats.addedSignals,
              remapped: outcome.stats.remappedCount,
            },
          ),
        });
      }
    } catch (error) {
      if (generation !== epoch.current) return;
      const detail = errorText(error);
      setNotice({
        tone: 'error',
        text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
        detail,
      });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function openCanChannelRemoval(target: {
    id?: string;
    name: string;
    clusterPath?: string | null;
    physicalChannelPath?: string | null;
    adjacentChannel?: string | null;
    identityUnresolved?: boolean;
  }) {
    const current = stateRef.current;
    if (!native || running.current) return;
    if (!current.workspace) return;
    const requestedClusterPath = target.clusterPath?.trim() ?? '';
    const liveChannel = resolveActionChannelInfo(current, {
      id: target.id,
      name: target.name,
      clusterPath: requestedClusterPath || null,
      physicalChannelPath: target.physicalChannelPath,
    });
    // Reject immediately (0 IPC calls) whenever the channel identity is unresolved—even if the
    // caller supplied a stale non-empty clusterPath—or when the supplied clusterPath conflicts
    // with the authoritative liveChannel.clusterPath (R4 #2).
    const clusterPathConflictsWithAuthoritative = Boolean(
      requestedClusterPath &&
      liveChannel &&
      !liveChannel.identityUnresolved &&
      liveChannel.clusterPath &&
      requestedClusterPath !== liveChannel.clusterPath &&
      !requestedClusterPath.startsWith(`${liveChannel.clusterPath}/`),
    );
    if (
      target.identityUnresolved ||
      liveChannel?.identityUnresolved ||
      clusterPathConflictsWithAuthoritative
    ) {
      setNotice({ tone: 'info', text: message('editor.comm.channelUnresolvedReason') });
      return;
    }
    if (current.integrationInspection?.layers) {
      const layeredNotice: NonNullable<Notice> = {
        tone: 'error',
        text: message('shell.reason.layeredDbc'),
      };
      if (current.canChannelRemovalOpen) {
        patchState({ canChannelRemovalError: layeredNotice });
      }
      setNotice(layeredNotice);
      return;
    }
    if (current.changes.length > 0 || current.integrationUnapplied) {
      const draftNotice: NonNullable<Notice> = {
        tone: 'error',
        text: message('shell.reason.draft'),
      };
      if (current.canChannelRemovalOpen) {
        patchState({ canChannelRemovalError: draftNotice });
      }
      setNotice(draftNotice);
      return;
    }

    rememberDialogOpener();
    const label = message('activity.previewCanChannelRemoval');
    const generation = epoch.current;
    running.current = true;
    // Prefer authoritative liveChannel.clusterPath / physicalChannelPath / displayName over raw
    // controller shortName when liveChannel identity is confirmed (R4 #2).
    const authoritativeClusterPath =
      liveChannel && !liveChannel.identityUnresolved ? (liveChannel.clusterPath?.trim() ?? '') : '';
    let resolvedClusterPath = authoritativeClusterPath || requestedClusterPath;
    const physicalChannelPath =
      (liveChannel && !liveChannel.identityUnresolved
        ? liveChannel.physicalChannelPath?.trim()
        : null) ||
      target.physicalChannelPath?.trim() ||
      null;
    const effectiveChannelName =
      (liveChannel && !liveChannel.identityUnresolved ? liveChannel.name : null) || target.name;
    const adjacentChannel = target.adjacentChannel ?? null;

    patchState({
      busy: label,
      notice: null,
      canChannelRemovalOpen: true,
      canChannelRemovalTarget: {
        id: target.id,
        clusterPath: resolvedClusterPath,
        channelName: effectiveChannelName,
        physicalChannelPath,
        adjacentChannel,
      },
      canChannelRemovalPreview: null,
      canChannelRemovalError: null,
      canChannelRemovalDiffPath: '',
    });

    try {
      if (!resolvedClusterPath) {
        const channels = await call('list_dbc_channels');
        if (generation !== epoch.current) return;
        const physicalPath = target.physicalChannelPath?.trim() ?? '';
        const trimmedName = target.name.trim();
        const trimmedId = target.id?.trim() ?? '';
        const allowNameMatch =
          channels.length <= 1 ||
          Boolean(physicalPath) ||
          Boolean(stateRef.current.integrationInspection?.description);
        const matched =
          (physicalPath
            ? channels.find(
                (ch) =>
                  ch.clusterPath === physicalPath || physicalPath.startsWith(`${ch.clusterPath}/`),
              )
            : undefined) ??
          (allowNameMatch
            ? (() => {
                const nameMatches = channels.filter(
                  (ch) =>
                    ch.channelName === trimmedName ||
                    ch.clusterShortName === trimmedName ||
                    ch.channelName.toLowerCase() === trimmedName.toLowerCase() ||
                    (trimmedId !== '' &&
                      (ch.channelName === trimmedId ||
                        ch.clusterShortName === trimmedId ||
                        ch.channelName.toLowerCase() === trimmedId.toLowerCase())),
                );
                return nameMatches.length === 1 ? nameMatches[0] : undefined;
              })()
            : undefined) ??
          (channels.length === 1 ? channels[0] : undefined);
        if (!matched) {
          throw new ProductError(
            !allowNameMatch
              ? message('editor.comm.channelUnresolvedReason')
              : message('workflow.dbc.removeChannelNotFound', { channel: target.name }),
          );
        }
        resolvedClusterPath = matched.clusterPath;
        patchState({
          canChannelRemovalTarget: {
            id: target.id,
            clusterPath: resolvedClusterPath,
            channelName: matched.channelName || target.name,
            physicalChannelPath,
            adjacentChannel,
          },
        });
      }

      const preview = await call('preview_can_channel_removal', {
        request: { clusterPath: resolvedClusterPath },
      });
      if (generation !== epoch.current) return;
      const firstChanged =
        preview.files.find((f) => f.changed)?.path ?? preview.files[0]?.path ?? '';
      patchState({
        canChannelRemovalOpen: true,
        canChannelRemovalTarget: {
          id: target.id,
          clusterPath: preview.clusterPath,
          channelName: preview.channelName || target.name,
          physicalChannelPath,
          adjacentChannel,
        },
        canChannelRemovalPreview: preview,
        canChannelRemovalError: null,
        canChannelRemovalDiffPath: firstChanged,
        notice: null,
      });
    } catch (error) {
      if (generation !== epoch.current) return;
      const detail = errorText(error);
      const failureNotice: NonNullable<Notice> = {
        tone: 'error',
        text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
        detail,
      };
      patchState({ canChannelRemovalError: failureNotice });
      setNotice(failureNotice);
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  function closeCanChannelRemoval() {
    patchState({
      canChannelRemovalOpen: false,
      canChannelRemovalTarget: null,
      canChannelRemovalPreview: null,
      canChannelRemovalError: null,
      canChannelRemovalDiffPath: '',
      notice: null,
    });
  }

  async function confirmCanChannelRemoval() {
    const current = stateRef.current;
    const preview = current.canChannelRemovalPreview;
    const target = current.canChannelRemovalTarget;
    if (!native || running.current) return;
    if (!current.workspace || !preview || !preview.canApply) return;
    if (current.integrationInspection?.layers) {
      setNotice({ tone: 'error', text: message('shell.reason.layeredDbc') });
      return;
    }
    if (current.changes.length > 0 || current.integrationUnapplied) {
      setNotice({ tone: 'warning', text: message('shell.reason.draft') });
      return;
    }

    const label = message('activity.applyCanChannelRemoval');
    const generation = epoch.current;
    running.current = true;
    patchState({ busy: label, notice: null });
    try {
      const outcome = await call('apply_can_channel_removal', {
        request: { clusterPath: preview.clusterPath },
        revision: preview.revision,
      });
      if (generation !== epoch.current) return;
      invalidateAfterEdit();
      invalidateRefreshLanes(session, ['projection', 'assembly', 'gateway', 'lin', 'integration']);
      const coordinator = getRefreshCoordinator(session);
      const nextProjection = outcome.projection;
      const nextFp = nextProjection.inputFingerprint || activeSessionFingerprint(session);
      if (nextFp) {
        coordinator.autoInspectedFingerprint = nextFp;
      }
      const pruned = pruneSelectionForProjection(stateRef.current, nextProjection);
      const nextDocKind = pruned.activeDocument.kind;

      patchState({
        workspace: outcome.workspace,
        projection: nextProjection,
        projectionStatus: 'ready',
        projectionError: null,
        memberProjectPath: nextProjection.projectPath,
        ...pruned,
        assemblyProjection: null,
        assemblyProjectionStatus:
          nextDocKind === 'scheduling' ||
          nextDocKind === 'architecture' ||
          nextDocKind === 'testbench'
            ? 'loading'
            : 'idle',
        assemblyProjectionError: null,
        assemblyProjectionFingerprint: null,
        gatewayProjection: null,
        gatewayProjectionStatus: nextDocKind === 'communication' ? 'loading' : 'idle',
        gatewayProjectionError: null,
        gatewayProjectionFingerprint: null,
        linProjection: null,
        linProjectionStatus: 'idle',
        linProjectionError: null,
        linProjectionFingerprint: null,
        integrationSavePending: false,
        savePreview: null,
        generationPreview: null,
        changePreview: null,
        preparedChangeSet: null,
        applicationPreview: null,
        canChannelRemovalOpen: false,
        canChannelRemovalTarget: null,
        canChannelRemovalPreview: null,
        canChannelRemovalError: null,
        canChannelRemovalDiffPath: '',
        dbcDeltaOpen: false,
        dbcDeltaPreview: null,
        dbcDeltaPreviewInputs: null,
        dbcDeltaDiffPath: '',
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
        sourceText: null,
        integrationInspection: null,
        integrationIssues: [],
        integrationPreview: null,
      });

      const nextActiveDocument = pruned.activeDocument;
      if (
        nextActiveDocument.kind === 'source' &&
        nextActiveDocument.sourceId &&
        nextProjection.sources.some((src) => src.sourceId === nextActiveDocument.sourceId)
      ) {
        const targetSourceId = nextActiveDocument.sourceId;
        const sourceReadSeq = getSourceReadSeq(session);
        const readSeq = ++sourceReadSeq.current;
        const isSourceReadCurrent = () => {
          const live = stateRef.current;
          return (
            generation === epoch.current &&
            sourceReadSeq.current === readSeq &&
            live.activeDocument.kind === 'source' &&
            live.activeDocument.sourceId === targetSourceId
          );
        };
        try {
          const sourceText = await call('read_project_source', {
            sourceId: targetSourceId,
          });
          if (generation !== epoch.current) return;
          if (isSourceReadCurrent()) {
            patchState({ sourceText, activeSourceId: targetSourceId });
          }
        } catch (error) {
          if (generation !== epoch.current) return;
          if (isSourceReadCurrent() && !isStaleSupersededError(error)) {
            patchState({ sourceText: null });
            setNotice({
              tone: 'error',
              text: composedMessage('workflow.error.readSource', { error: errorText(error) }),
            });
          }
        }
      }

      let inspectFailed = false;
      const removedChannelName = outcome.stats.channelName || preview.channelName;
      if (outcome.workspace.integrationCandidate) {
        const inspectSeq = ++coordinator.seq.integration;
        try {
          const report = await call('inspect_integration');
          if (generation === epoch.current && coordinator.seq.integration === inspectSeq) {
            acceptIntegration(report);
            if (!report.description) {
              inspectFailed = true;
              const detail =
                report.diagnostics.length > 0
                  ? errorText(report.diagnostics)
                  : message('workflow.stage.blockingErrors', {
                      count: report.diagnostics.length,
                    });
              setNotice({
                tone: 'error',
                text: composedMessage(
                  'workflow.dbc.channelRemovedValidationFailed',
                  { error: detail },
                  { channel: removedChannelName },
                ),
                detail,
              });
            }
          }
        } catch (error) {
          if (
            !isStaleSupersededError(error) &&
            generation === epoch.current &&
            coordinator.seq.integration === inspectSeq
          ) {
            inspectFailed = true;
            const detail = errorText(error);
            patchState({
              stages: {
                ...stateRef.current.stages,
                validate: { state: 'failed', detail },
              },
              integrationNotice: composedMessage('workflow.error.integrationRecheckRequired', {
                error: detail,
              }),
            });
            setNotice({
              tone: 'error',
              text: composedMessage(
                'workflow.dbc.channelRemovedValidationFailed',
                { error: detail },
                { channel: removedChannelName },
              ),
              detail,
            });
          }
        }
      }
      if (generation !== epoch.current) return;

      const remaining = outcome.stats.remainingChannels;
      if (remaining > 0) {
        const nextChannel = target?.adjacentChannel || preview.preserved.otherChannels[0] || '';
        if (nextChannel) {
          focusCommunication({ channel: nextChannel, subTab: 'matrix' });
        } else {
          patchState({ commFocus: null });
        }
      } else {
        patchState({ commFocus: null });
      }

      if (!inspectFailed && !stateRef.current.notice) {
        setNotice({
          tone: 'success',
          text: message(
            remaining === 0 ? 'workflow.dbc.channelRemovedZero' : 'workflow.dbc.channelRemoved',
            {
              channel: removedChannelName,
              frames: outcome.stats.removedFrames,
              signals: outcome.stats.removedSignals,
              remaining,
            },
          ),
        });
      }
    } catch (error) {
      if (generation !== epoch.current) return;
      const detail = errorText(error);
      setNotice({
        tone: 'error',
        text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
        detail,
      });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  /** The in-app dialog for a definition catalog; resolves with the user's decision. */
  function confirmCatalog(kind: 'accept' | 'remove', subject: string): Promise<boolean> {
    if (busy || integrationProcessing || catalogDecision.current) return Promise.resolve(false);
    rememberDialogOpener();
    return new Promise((resolve) => {
      catalogDecision.current = resolve;
      patchState({ catalogConfirmation: { kind, subject } });
    });
  }

  function resolveCatalogConfirmation(accepted: boolean) {
    const decide = catalogDecision.current;
    catalogDecision.current = null;
    patchState({ catalogConfirmation: null });
    decide?.(accepted);
  }

  /** Opening lands on architecture overview (or explicit initialDocument); reopening keeps active view. */
  function applyProject(
    view: WorkspaceView,
    reopened = false,
    options?: {
      initialDocument?: DocumentTab;
      memberProjectPath?: string | null;
      onProjectionReady?: (outcome: RefreshProjectionOutcome) => void;
    },
  ) {
    const previousKind = stateRef.current.activeDocument.kind;
    const keepIntegration = reopened && view.integrationCandidate && previousKind === 'integration';
    const keepConfiguration = reopened && previousKind === 'configuration';
    const queuedLdfPath = !reopened ? stateRef.current.pendingLdfPath : null;
    const applyGeneration = epoch.current;
    setIntegrationUnapplied(false);
    invalidateOperation();
    getDbcInspectSeq(session).current += 1;
    if (session.ldfPreviewSeq) session.ldfPreviewSeq.current += 1;
    if (session.ldfPickerSeq) session.ldfPickerSeq.current += 1;
    setIntegrationProcessing(false);
    const initialActiveDocument: DocumentTab = options?.initialDocument ?? {
      kind: keepIntegration ? 'integration' : keepConfiguration ? 'configuration' : 'architecture',
    };
    const baseTabs: DocumentTab[] = view.integrationCandidate
      ? [{ kind: 'architecture' }, { kind: 'configuration' }, { kind: 'integration' }]
      : [{ kind: 'architecture' }, { kind: 'configuration' }];
    const initialTabs = baseTabs.some((tab) => sameTab(tab, initialActiveDocument))
      ? baseTabs
      : [baseTabs[0]!, initialActiveDocument, ...baseTabs.slice(1)];
    const resolvedPaths = session.capabilitiesRef.current?.projectPaths;
    patchState({
      integrationInspection: null,
      integrationIssues: [],
      connectionDrafts: [],
      variantSelection: null,
      signalDrafts: {},
      integrationIds: {},
      integrationPeriod: '',
      integrationPreview: null,
      integrationPreviewPath: '',
      saveErrorNotice: null,
      saveErrorNoticeId: null,
      integrationNotice: message('controller.integration.notInspected'),
      ecuOutputDirectory: resolvedPaths?.ecuOutputDirectory ?? '',
      ecuImportDirectory: '',
      dbcExportDirectory: resolvedPaths?.dbcExportDirectory ?? '',
      externalSdkDirectory: resolvedPaths?.externalSdkDirectory ?? '',
      externalMcalArMinor: null,
      externalSdkProbe: null,
      externalSdkProbeError: null,
      externalSdkProbing: false,
      externalSdkBuild: null,
      externalSdkFocusRequestId: null,
      generationKind: view.integrationCandidate ? 'handoff' : 'project',
      projection: null,
      projectionStatus: native ? 'loading' : 'idle',
      projectionError: null,
      assemblyProjection: null,
      assemblyProjectionStatus:
        native &&
        (initialActiveDocument.kind === 'scheduling' ||
          initialActiveDocument.kind === 'architecture' ||
          initialActiveDocument.kind === 'testbench')
          ? 'loading'
          : 'idle',
      assemblyProjectionError: null,
      assemblyProjectionFingerprint: null,
      gatewayProjection: null,
      gatewayProjectionStatus:
        native && initialActiveDocument.kind === 'communication' ? 'loading' : 'idle',
      gatewayProjectionError: null,
      gatewayProjectionFingerprint: null,
      linProjection: null,
      linProjectionStatus: 'idle',
      linProjectionError: null,
      linProjectionFingerprint: null,
      applicationPreview: null,
      applicationWarnings: [],
      applicationRecoveryFiles: [],
      objectSelection: [],
      activeObjectId: null,
      activeFieldId: null,
      activeSourceId: null,
      sourceText: null,
      changes: [],
      changePreview: null,
      preparedChangeSet: null,
      plannedModuleHelp: null,
      unconfiguredModuleHint: null,
      inspectorFocusRequest: null,
      commFocus: null,
      diagFocus: null,
      schedFocus: null,
      systemIoFocus: null,
      pendingLdfPath: null,
      ldfImportOpen: false,
      ldfImportRequest: emptyLdfImportRequest(),
      ldfImportPreview: null,
      ldfImportPreviewKey: '',
      ldfImportDiffPath: '',
      ldfImportReloadNeeded: false,
      navigationHistory: pushNavigationHistory(emptyNavigationHistory(), {
        document: initialActiveDocument,
        activeObjectId: null,
        commFocus: null,
      }),
      tabs: initialTabs,
      activeDocument: initialActiveDocument,
      preflight: null,
      memberProjectPath: options?.memberProjectPath ?? null,
      integrationSavePending: false,
      dbcEncoding: 'auto',
      dbcInspecting: false,
      dbcExportPreview: null,
      dbcProjectPreview: null,
      dbcSelectedRxSignal: null,
      dbcPostCreateHandoff: null,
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
      testbenchFocus: null,
    });
    setStages({ ...stageDefaults, save: importedSaveStage(view) });
    setGenerated(null);
    setBuilt(null);
    setVirtualResult(null);
    setOperationIssues([]);
    setBuildDirectory(resolvedPaths?.buildDirectory ?? '');
    acceptView(view);
    const nextGeneration = epoch.current;
    void refreshProjection().then((outcome) => {
      if (epoch.current !== nextGeneration && epoch.current !== applyGeneration) return;
      options?.onProjectionReady?.(outcome);
      if (queuedLdfPath && openLdfImport && stateRef.current.workspace) {
        openLdfImport(queuedLdfPath);
      }
    });
  }

  function openProjectEntry(nextSource: WorkbenchState['source']) {
    setSource(nextSource);
    if (stateRef.current.workspace) openDocument({ kind: 'project-entry' });
  }

  async function startProject(nextSource: 'empty' | 'import' = 'empty') {
    if (integrationProcessing) return;
    await replaceProject(
      message('activity.closeProject'),
      async () => {
        try {
          await call('close_project');
          invalidateOperation();
          if (session.ldfPreviewSeq) session.ldfPreviewSeq.current += 1;
          if (session.ldfPickerSeq) session.ldfPickerSeq.current += 1;
        } catch (error) {
          setNotice({ tone: 'error', text: errorText(error) });
          return;
        }
        patchState({
          workspace: null,
          integrationSavePending: false,
          savePreview: null,
          previewPath: '',
          saveErrorNotice: null,
          saveErrorNoticeId: null,
          generationPreview: null,
          generationPreviewPath: '',
          generated: null,
          built: null,
          virtualResult: null,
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
          testbenchFocus: null,
          stages: { ...stageDefaults },
          operationIssues: [],
          integrationInspection: null,
          integrationIssues: [],
          connectionDrafts: [],
          variantSelection: null,
          signalDrafts: {},
          integrationIds: {},
          integrationPeriod: '',
          integrationPreview: null,
          integrationPreviewPath: '',
          integrationNotice: message('controller.integration.notInspected'),
          ecuOutputDirectory: '',
          ecuImportDirectory: '',
          buildDirectory: '',
          externalSdkDirectory: '',
          externalMcalArMinor: null,
          externalSdkProbe: null,
          externalSdkProbeError: null,
          externalSdkProbing: false,
          externalSdkBuild: null,
          externalSdkFocusRequestId: null,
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
          applicationPreview: null,
          applicationWarnings: [],
          applicationRecoveryFiles: [],
          activeObjectId: null,
          activeFieldId: null,
          objectSelection: [],
          changes: [],
          sourceText: null,
          activeSourceId: null,
          memberProjectPath: null,
          plannedModuleHelp: null,
          unconfiguredModuleHint: null,
          inspectorFocusRequest: null,
          commFocus: null,
          diagFocus: null,
          schedFocus: null,
          systemIoFocus: null,
          ldfImportOpen: false,
          ldfImportRequest: emptyLdfImportRequest(),
          ldfImportPreview: null,
          ldfImportPreviewKey: '',
          ldfImportDiffPath: '',
          ldfImportReloadNeeded: false,
          navigationHistory: emptyNavigationHistory(),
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
        });
        setIntegrationUnapplied(false);
        setSource(nextSource);
        setProjectName('');
        setProjectDirectory('');
        setImportPaths([]);
        setImportPathText('');
        setNotice(null);
      },
      { intent: 'close' },
    );
  }

  function resolveStandardProjectInputs() {
    const current = stateRef.current;
    const name = current.projectName.trim() || DEFAULT_NEW_PROJECT_NAME;
    const lastParent = session.capabilitiesRef.current?.dialogDirectories?.project ?? '';
    const directory =
      current.projectDirectory.trim() || buildProjectDirectoryFromParent(lastParent, name);
    return { name, directory, initAppScaffold: current.initAppScaffold };
  }

  function createProjectDirect() {
    void replaceProject(message('activity.newProject'), async () => {
      const { name, directory, initAppScaffold } = resolveStandardProjectInputs();
      if (!directory || !name) {
        setNotice({ tone: 'error', text: message('workflow.project.requireNameDirectory') });
        return;
      }
      await run(
        { kind: 'action', label: message('activity.createProject') },
        () =>
          call('create_project', {
            directory,
            name,
            initAppScaffold,
          }),
        (view) => {
          applyProject(view);
          setNotice({
            tone: 'success',
            text: message('workflow.project.created', { name: view.name, directory }),
          });
        },
      );
    });
  }

  function createProject() {
    void replaceProject(message('activity.newProject'), async () => {
      const { name, directory } = resolveStandardProjectInputs();
      if (!directory || !name) {
        setNotice({ tone: 'error', text: message('workflow.project.requireNameDirectory') });
        return;
      }
      await run(
        { kind: 'action', label: message('activity.previewNewProject') },
        () =>
          call('preview_project_creation', {
            directory,
            name,
            templateId: 'standard-ecu',
          }),
        (projectPreview) => patchState({ projectPreview, projectPreviewKind: 'create' }),
      );
    });
  }

  async function openDemoEcuProject() {
    await replaceProject(message('activity.openDemoEcu'), () =>
      run(
        { kind: 'action', label: message('activity.openDemoEcu') },
        () => call('open_demo_ecu_project'),
        (view) => {
          applyProject(view, false, { initialDocument: { kind: 'testbench' } });
          setNotice({
            tone: 'success',
            text: message('workflow.project.demoOpened', { name: view.name }),
          });
        },
      ),
    );
  }

  async function chooseLdfEntryFile() {
    if (!native || busy) return;
    if (stateRef.current.workspace) {
      openLdfImport?.();
      return;
    }
    try {
      const defaultPath = session.capabilitiesRef.current?.dialogDirectories?.dbc ?? undefined;
      const picked = await openNativeDialog(
        {
          multiple: false,
          ...(defaultPath ? { defaultPath } : {}),
          filters: [{ name: 'LIN Description File', extensions: ['ldf'] }],
          title: translate('workflow.ldf.dialogChooseTitle'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (typeof picked !== 'string' || !picked.trim()) return;
      const fileName = picked.trim().split(/[\\/]/).at(-1) || picked.trim();
      openProjectEntry('empty');
      patchState({
        pendingLdfPath: picked,
        notice: {
          tone: 'info',
          text: message('shell.drop.ldfQueued', { file: fileName }),
        },
      });
    } catch (error) {
      setNotice({
        tone: 'error',
        text: composedMessage('workflow.ldf.errorChooseFile', { error: errorText(error) }),
      });
    }
  }

  function importProject() {
    if (!importPaths.length) {
      setNotice({ tone: 'error', text: message('workflow.project.requireArxml') });
      return;
    }
    void replaceProject(message('activity.importArxml'), () =>
      run(
        { kind: 'action', label: message('activity.importArxml') },
        () => call('open_project', { paths: importPaths }),
        applyProject,
      ),
    );
  }

  function sameTab(a: DocumentTab, b: DocumentTab) {
    return a.kind === b.kind && a.sourceId === b.sourceId;
  }

  function derivedProjectionLoadingPatch(
    current: WorkbenchState,
    nextKind: DocumentTab['kind'],
  ): Partial<WorkbenchState> {
    if (!native || !current.workspace || !session.capabilitiesRef.current?.hasWorkspace) {
      return {};
    }
    if (current.projectionStatus === 'error') {
      return {};
    }
    const fp = session.capabilitiesRef.current.fingerprint ?? current.projection?.inputFingerprint;
    if (!fp) return {};
    const patch: Partial<WorkbenchState> = {};
    if (
      nextKind === 'communication' &&
      !(
        current.gatewayProjectionFingerprint === fp &&
        (current.gatewayProjectionStatus === 'ready' || current.gatewayProjectionStatus === 'error')
      )
    ) {
      patch.gatewayProjectionStatus = 'loading';
      patch.gatewayProjectionError = null;
    }
    if (
      (nextKind === 'scheduling' || nextKind === 'architecture' || nextKind === 'testbench') &&
      !(
        current.assemblyProjectionFingerprint === fp &&
        (current.assemblyProjectionStatus === 'ready' ||
          current.assemblyProjectionStatus === 'error')
      )
    ) {
      patch.assemblyProjectionStatus = 'loading';
      patch.assemblyProjectionError = null;
    }
    return patch;
  }

  function openDocument(tab: DocumentTab, options?: { recordHistory?: boolean }) {
    const current = stateRef.current;
    if (!sameTab(current.activeDocument, tab)) {
      getSourceReadSeq(session).current += 1;
    }
    const recordHistory = options?.recordHistory !== false && Boolean(current.workspace);
    patchState({
      ...derivedProjectionLoadingPatch(current, tab.kind),
      tabs: current.tabs.some((other) => sameTab(other, tab))
        ? current.tabs
        : [...current.tabs, tab],
      activeDocument: tab,
      ...(recordHistory
        ? {
            navigationHistory: pushNavigationHistory(current.navigationHistory, {
              document: tab,
              activeObjectId: current.activeObjectId,
              commFocus: current.commFocus,
              ...(tab.kind === 'diagnostics'
                ? { diagFocus: current.diagFocus ?? { tab: 'did' } }
                : {}),
              ...(tab.kind === 'scheduling'
                ? { schedFocus: current.schedFocus ?? { tab: 'tasks' } }
                : {}),
              ...(tab.kind === 'system-io'
                ? { systemIoFocus: current.systemIoFocus ?? { moduleId: 'EcuM' } }
                : {}),
            }),
          }
        : {}),
    });
  }

  async function closeTabsByPredicate(keep: (other: DocumentTab, index: number) => boolean) {
    const before = stateRef.current;
    const keptPreview = before.tabs.filter(keep);
    const remainingPreview: DocumentTab[] = keptPreview.length
      ? keptPreview
      : [{ kind: 'architecture' }];
    const wouldChange =
      remainingPreview.length !== before.tabs.length ||
      remainingPreview.some((tab, index) => !sameTab(tab, before.tabs[index]));
    if (!wouldChange) return;

    const closingActive = !remainingPreview.some((tab) => sameTab(tab, before.activeDocument));
    const apply = async () => {
      const current = stateRef.current;
      const activeIndex = current.tabs.findIndex((tab) => sameTab(tab, current.activeDocument));
      const kept = current.tabs.filter(keep);
      const nextTabs: DocumentTab[] = kept.length ? kept : [{ kind: 'architecture' }];
      const activeStillOpen = nextTabs.some((tab) => sameTab(tab, current.activeDocument));
      const fallbackIndex = activeIndex >= 0 ? Math.min(activeIndex, nextTabs.length - 1) : 0;
      const activeDocument = activeStillOpen
        ? current.activeDocument
        : (nextTabs[fallbackIndex] ?? nextTabs[0]);
      patchState({
        ...(!activeStillOpen ? derivedProjectionLoadingPatch(current, activeDocument.kind) : {}),
        tabs: nextTabs,
        activeDocument,
        ...(!activeStillOpen && current.workspace
          ? {
              navigationHistory: pushNavigationHistory(current.navigationHistory, {
                document: activeDocument,
                activeObjectId: current.activeObjectId,
                commFocus: current.commFocus,
              }),
            }
          : {}),
      });
      if (!activeStillOpen && activeDocument.kind === 'source' && activeDocument.sourceId) {
        await readSource(activeDocument.sourceId, { recordHistory: false });
      }
    };

    if (closingActive) {
      await guardContext(message('activity.closeDocument'), apply);
    } else {
      await apply();
    }
  }

  async function closeDocument(tab: DocumentTab) {
    const before = stateRef.current;
    if (
      before.tabs.length <= 1 &&
      before.tabs[0]?.kind === 'architecture' &&
      sameTab(before.tabs[0], tab)
    ) {
      return;
    }
    await guardContext(message('activity.closeDocument'), async () => {
      const current = stateRef.current;
      const closingIndex = current.tabs.findIndex((other) => sameTab(other, tab));
      if (closingIndex < 0) return;
      if (current.tabs.length <= 1 && tab.kind === 'architecture') return;
      const tabs = current.tabs.filter((_, index) => index !== closingIndex);
      const closingActive = sameTab(current.activeDocument, tab);
      // Prefer right neighbor when closing the active tab, falling back to left neighbor at the end.
      const activeDocument: DocumentTab = closingActive
        ? (tabs[closingIndex] ?? tabs[closingIndex - 1] ?? { kind: 'architecture' })
        : current.activeDocument;
      patchState({
        ...(closingActive ? derivedProjectionLoadingPatch(current, activeDocument.kind) : {}),
        tabs: tabs.length ? tabs : [{ kind: 'architecture' }],
        activeDocument,
        ...(closingActive && current.workspace
          ? {
              navigationHistory: pushNavigationHistory(current.navigationHistory, {
                document: activeDocument,
                activeObjectId: current.activeObjectId,
                commFocus: current.commFocus,
              }),
            }
          : {}),
      });
      if (closingActive && activeDocument.kind === 'source' && activeDocument.sourceId)
        await readSource(activeDocument.sourceId, { recordHistory: false });
    });
  }

  function reorderDocumentTab(fromIndex: number, toIndex: number) {
    const current = stateRef.current;
    const count = current.tabs.length;
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= count ||
      toIndex >= count
    ) {
      return;
    }
    const nextTabs = [...current.tabs];
    const [moved] = nextTabs.splice(fromIndex, 1);
    if (!moved) return;
    nextTabs.splice(toIndex, 0, moved);
    patchState({ tabs: nextTabs });
  }

  async function closeOtherDocuments(tab: DocumentTab) {
    await closeTabsByPredicate((other) => sameTab(other, tab));
  }

  async function closeDocumentsToRight(tab: DocumentTab) {
    const targetIndex = stateRef.current.tabs.findIndex((other) => sameTab(other, tab));
    if (targetIndex < 0) return;
    await closeTabsByPredicate((_, index) => index <= targetIndex);
  }

  async function closeAllDocuments() {
    await closeTabsByPredicate(() => false);
  }

  const commFocusSeq = session.commFocusSeq ?? { current: 0 };

  function focusCommunication(focus: CommFocusRequest) {
    const current = stateRef.current;
    const tab: DocumentTab = { kind: 'communication' };
    const shouldStampRequestId = Boolean(
      focus.linChannelPath ||
      focus.linFramePath ||
      focus.linSchedulePath ||
      focus.linSubTab ||
      focus.frameId ||
      focus.signalId ||
      focus.requestId !== undefined,
    );
    const stampedFocus: CommFocusRequest = shouldStampRequestId
      ? {
          ...focus,
          requestId: focus.requestId ?? (commFocusSeq.current += 1),
        }
      : focus;
    patchState({
      ...derivedProjectionLoadingPatch(current, 'communication'),
      commFocus: stampedFocus,
      tabs: current.tabs.some((other) => sameTab(other, tab))
        ? current.tabs
        : [...current.tabs, tab],
      activeDocument: tab,
      ...(current.workspace
        ? {
            navigationHistory: pushNavigationHistory(current.navigationHistory, {
              document: tab,
              activeObjectId: current.activeObjectId,
              commFocus: stampedFocus,
            }),
          }
        : {}),
    });
  }

  function focusDiagnostics(focus: DiagFocusRequest) {
    const current = stateRef.current;
    const tab: DocumentTab = { kind: 'diagnostics' };
    patchState({
      diagFocus: focus,
      tabs: current.tabs.some((other) => sameTab(other, tab))
        ? current.tabs
        : [...current.tabs, tab],
      activeDocument: tab,
      ...(current.workspace
        ? {
            navigationHistory: pushNavigationHistory(current.navigationHistory, {
              document: tab,
              activeObjectId: current.activeObjectId,
              commFocus: null,
              diagFocus: focus,
            }),
          }
        : {}),
    });
  }

  const testbenchFocusSeq = session.testbenchFocusSeq ?? { current: 0 };

  function focusTestbench(focus: import('../../app/shellState').TestbenchFocusRequest) {
    const current = stateRef.current;
    const tab: DocumentTab = { kind: 'testbench' };
    const stampedFocus = {
      ...focus,
      requestId: focus.requestId ?? (testbenchFocusSeq.current += 1),
    };
    patchState({
      testbenchFocus: stampedFocus,
      ...(stampedFocus.didHex
        ? {
            testbenchSelectedDid: {
              didHex: stampedFocus.didHex,
              didNumeric: stampedFocus.didNumeric ?? null,
              didName: stampedFocus.didName ?? null,
              expectedByteLength: stampedFocus.expectedByteLength ?? null,
              buildVersion: stampedFocus.buildVersion ?? null,
            },
          }
        : {}),
      tabs: current.tabs.some((other) => sameTab(other, tab))
        ? current.tabs
        : [...current.tabs, tab],
      activeDocument: tab,
      ...(current.workspace
        ? {
            navigationHistory: pushNavigationHistory(current.navigationHistory, {
              document: tab,
              activeObjectId: current.activeObjectId,
              commFocus: null,
              diagFocus: null,
            }),
          }
        : {}),
    });
  }

  function focusScheduling(focus: SchedFocusRequest) {
    const current = stateRef.current;
    const tab: DocumentTab = { kind: 'scheduling' };
    const enriched: SchedFocusRequest = {
      ...focus,
      revision: focus.revision ?? current.projection?.inputFingerprint,
    };
    patchState({
      ...derivedProjectionLoadingPatch(current, 'scheduling'),
      schedFocus: enriched,
      tabs: current.tabs.some((other) => sameTab(other, tab))
        ? current.tabs
        : [...current.tabs, tab],
      activeDocument: tab,
      ...(current.workspace
        ? {
            navigationHistory: pushNavigationHistory(current.navigationHistory, {
              document: tab,
              activeObjectId: current.activeObjectId,
              commFocus: null,
              schedFocus: enriched,
            }),
          }
        : {}),
    });
  }

  function focusSystemIo(focus: SystemIoFocusRequest) {
    const current = stateRef.current;
    const tab: DocumentTab = { kind: 'system-io' };
    const nextRequestId = (current.systemIoFocus?.requestId ?? 0) + 1;
    const enriched: SystemIoFocusRequest = {
      moduleId: focus.moduleId,
      requestId: focus.requestId ?? nextRequestId,
    };
    patchState({
      systemIoFocus: enriched,
      tabs: current.tabs.some((other) => sameTab(other, tab))
        ? current.tabs
        : [...current.tabs, tab],
      activeDocument: tab,
      ...(current.workspace
        ? {
            navigationHistory: pushNavigationHistory(current.navigationHistory, {
              document: tab,
              activeObjectId: current.activeObjectId,
              commFocus: null,
              systemIoFocus: { moduleId: enriched.moduleId },
            }),
          }
        : {}),
    });
  }

  async function cycleDocumentTab(direction: 1 | -1) {
    const current = stateRef.current;
    if (!current.workspace || current.tabs.length <= 1) return;
    const index = current.tabs.findIndex((tab) => sameTab(tab, current.activeDocument));
    const nextIndex =
      index < 0 ? 0 : (index + direction + current.tabs.length) % current.tabs.length;
    const target = current.tabs[nextIndex];
    if (!target) return;
    if (target.kind === 'source' && target.sourceId) {
      await readSource(target.sourceId);
    } else {
      openDocument(target);
    }
  }

  async function navigateHistory(direction: -1 | 1) {
    const initial = stateRef.current;
    if (!initial.workspace) return;
    const previewTarget = findNavigationTarget(
      initial.navigationHistory,
      direction,
      initial.projection,
    );
    if (!previewTarget) return;

    const activityKey = direction < 0 ? 'activity.navigateBack' : 'activity.navigateForward';
    await guardContext(message(activityKey), async () => {
      const current = stateRef.current;
      const target = findNavigationTarget(current.navigationHistory, direction, current.projection);
      if (!target) return;

      const { entry, index } = target;
      const nextHistory = { ...current.navigationHistory, index };
      const nextTabs = current.tabs.some((other) => sameTab(other, entry.document))
        ? current.tabs
        : [...current.tabs, entry.document];

      if (entry.document.kind === 'source' && entry.document.sourceId) {
        patchState({
          tabs: nextTabs,
          navigationHistory: nextHistory,
        });
        await readSource(entry.document.sourceId, { recordHistory: false });
        return;
      }

      if (entry.document.kind === 'configuration') {
        const targetObject = entry.activeObjectId
          ? current.projection?.objects.find((item) => item.objectId === entry.activeObjectId)
          : null;
        patchState({
          tabs: nextTabs,
          activeDocument: entry.document,
          navigationHistory: nextHistory,
          activeObjectId: targetObject ? targetObject.objectId : null,
          activeFieldId: null,
          activeSourceId: targetObject ? targetObject.sourceId : current.activeSourceId,
          treeMode: 'objects',
          treeRevealId: targetObject ? targetObject.objectId : null,
          objectSelection: targetObject ? [targetObject.objectId] : [],
        });
        return;
      }

      const restoredCommFocus =
        entry.document.kind === 'communication' &&
        entry.commFocus &&
        (entry.commFocus.linChannelPath ||
          entry.commFocus.linFramePath ||
          entry.commFocus.linSchedulePath ||
          entry.commFocus.linSubTab)
          ? { ...entry.commFocus, requestId: (commFocusSeq.current += 1) }
          : entry.commFocus;

      patchState({
        ...derivedProjectionLoadingPatch(current, entry.document.kind),
        tabs: nextTabs,
        activeDocument: entry.document,
        navigationHistory: nextHistory,
        ...(entry.document.kind === 'communication' ? { commFocus: restoredCommFocus } : {}),
        ...(entry.document.kind === 'diagnostics'
          ? { diagFocus: entry.diagFocus ? { ...entry.diagFocus } : { tab: 'did' } }
          : {}),
        ...(entry.document.kind === 'scheduling'
          ? { schedFocus: entry.schedFocus ? { ...entry.schedFocus } : { tab: 'tasks' } }
          : {}),
        ...(entry.document.kind === 'system-io'
          ? {
              systemIoFocus: {
                moduleId: entry.systemIoFocus?.moduleId ?? 'EcuM',
                requestId: (current.systemIoFocus?.requestId ?? 0) + 1,
              },
            }
          : {}),
      });
    });
  }

  async function navigateBack() {
    await navigateHistory(-1);
  }

  async function navigateForward() {
    await navigateHistory(1);
  }

  function hasDrafts(current = stateRef.current) {
    return current.integrationUnapplied || current.changes.length > 0;
  }

  function discardDrafts() {
    const current = stateRef.current;
    patchState({
      changes: [],
      changePreview: null,
      preparedChangeSet: null,
      applicationPreview: null,
      integrationUnapplied: false,
      connectionDrafts: [],
      variantSelection: null,
      signalDrafts: {},
      integrationIds: current.integrationInspection?.description
        ? Object.fromEntries(
            current.integrationInspection.description.signals.map((signal) => [
              signal.port,
              formatHexIdentifier(signal.canId, signal.extended ? 8 : 3),
            ]),
          )
        : {},
      integrationPeriod: applicationPeriodDraft(current.integrationInspection?.description),
    });
  }

  async function guardContext(title: Text, action: () => void | Promise<void>) {
    if (running.current || stateRef.current.guard) return;
    rememberDialogOpener();
    if (!hasDrafts()) {
      await action();
      return;
    }
    pendingGuard.current = action;
    patchState({ guard: { kind: 'context', title } });
  }

  async function replaceProject(
    title: Text,
    action: () => void | Promise<void>,
    options?: { intent?: DraftGuardIntent },
  ) {
    if (running.current || stateRef.current.guard) return;
    rememberDialogOpener();
    if (!hasDrafts() && !projectNeedsSave(stateRef.current)) {
      await action();
      return;
    }
    pendingGuard.current = action;
    patchState({
      guard: { kind: 'project', title, ...(options?.intent ? { intent: options.intent } : {}) },
    });
  }

  async function applyDrafts(): Promise<boolean> {
    const current = stateRef.current;
    if (!current.workspace || running.current) return false;
    const generation = epoch.current;
    running.current = true;
    setBusy(message('activity.apply'));
    let view = current.workspace;
    let applied = false;
    try {
      if (current.integrationUnapplied) {
        const report = await call('edit_integration', { changes: integrationPayload(current) });
        if (generation !== epoch.current) return false;
        applied = true;
        patchState({
          integrationSavePending: true,
          integrationPreview: null,
          integrationUnapplied: false,
          connectionDrafts: [],
          variantSelection: null,
          signalDrafts: {},
        });
        acceptIntegration(report);
        view = await call('workspace_view');
        if (generation !== epoch.current) return false;
        patchState({ workspace: view, integrationSavePending: false });
      }
      if (generation !== epoch.current) return false;
      if (view !== current.workspace) invalidateAfterEdit();
      await refreshProjection();
    } catch (error) {
      if (generation !== epoch.current) return false;
      if (!applied && current.integrationUnapplied && isPlanDiagnostics(error)) {
        patchState({
          integrationIssues: error,
          integrationNotice: message('controller.integration.editRejected'),
        });
      }
      if (applied) invalidateAfterEdit();
      await refreshProjection();
      setNotice({
        tone: 'error',
        text: applied
          ? composedMessage('workflow.error.draftsPartiallyApplied', { error: errorText(error) })
          : composedMessage('workflow.error.draftsRejected', { error: errorText(error) }),
      });
      return false;
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
    if (current.changes.length) {
      await prepareChanges();
      if (!stateRef.current.changePreview) return false;
      return await new Promise<boolean>((resolve) => {
        changeConfirmation.current = resolve;
      });
    }
    return true;
  }

  async function resolveGuard(choice: 'apply' | 'discard' | 'cancel') {
    const guard = stateRef.current.guard;
    const action = pendingGuard.current;
    if (!guard) return;
    patchState({ guard: null });
    pendingGuard.current = null;
    if (choice === 'cancel') return;
    if (choice === 'discard') {
      discardDrafts();
      await action?.();
      return;
    }
    if (!(await applyDrafts())) return;
    if (guard.kind === 'project') {
      pendingReplacement.current = action;
      patchState({ savingForReplacement: true });
      await requestSave();
    } else await action?.();
  }

  async function requestSave() {
    if (hasDrafts()) {
      await guardContext(message('activity.previewSave'), requestSave);
      return;
    }
    if (stateRef.current.workspace?.integrationCandidate) previewIntegrationSave();
    else saveProject();
  }

  async function saveDirect() {
    if (hasDrafts()) {
      await guardContext(message('activity.save'), saveDirect);
      return;
    }
    if (stateRef.current.workspace?.integrationCandidate) await directSaveIntegration();
    else await directSaveProject();
  }

  async function continueReplacement(saved: WorkspaceView, error: Text | null) {
    if (error || saved.dirty) {
      if (pendingReplacement.current || stateRef.current.savingForReplacement) {
        pendingReplacement.current = null;
        patchState({ savingForReplacement: false, replacementReady: false });
      }
      return;
    }
    if (!pendingReplacement.current) return;
    patchState({ replacementReady: true });
  }

  function cancelSavePreview() {
    if (running.current) return;
    pendingReplacement.current = null;
    patchState({
      savePreview: null,
      previewPath: '',
      integrationPreview: null,
      integrationPreviewPath: '',
      savingForReplacement: false,
      replacementReady: false,
    });
  }

  async function selectObject(
    objectId: string,
    multiple = false,
    options?: { onSelected?: () => void; preserveConfigurationView?: boolean },
  ): Promise<boolean> {
    const object = stateRef.current.projection?.objects.find((item) => item.objectId === objectId);
    if (!object) return false;
    let selected = false;
    const select = () => {
      const current = stateRef.current;
      const currentObject = current.projection?.objects.find((item) => item.objectId === objectId);
      if (!currentObject) return;
      patchState({
        activeObjectId: objectId,
        activeFieldId: current.activeObjectId === objectId ? current.activeFieldId : null,
        activeSourceId: currentObject.sourceId,
        unconfiguredModuleHint: null,
        ...(current.activeObjectId !== objectId ? { inspectorFocusRequest: null } : {}),
        ...(!multiple && !options?.preserveConfigurationView
          ? { configurationViewSeq: (current.configurationViewSeq ?? 0) + 1 }
          : {}),
        treeMode: 'objects',
        treeRevealId: objectId,
        ...(!multiple && current.treeNarrowViewport
          ? { treeNarrowOpen: false, treeRevealOverride: false }
          : {}),
        objectSelection: multiple
          ? current.objectSelection.includes(objectId)
            ? current.objectSelection.filter((id) => id !== objectId)
            : [...current.objectSelection, objectId]
          : [objectId],
      });
      openDocument({ kind: 'configuration' });
      selected = true;
      options?.onSelected?.();
    };
    if (multiple) select();
    else await guardContext(message('activity.chooseConfiguration'), select);
    return selected;
  }

  async function clearActiveObject(options?: {
    unconfiguredModuleHint?: UnconfiguredModuleHint | null;
  }): Promise<boolean> {
    let cleared = false;
    await guardContext(message('activity.chooseConfiguration'), () => {
      const current = stateRef.current;
      patchState({
        activeObjectId: null,
        activeFieldId: null,
        objectSelection: [],
        inspectorFocusRequest: null,
        plannedModuleHelp: null,
        unconfiguredModuleHint: options?.unconfiguredModuleHint ?? null,
        configurationViewSeq: (current.configurationViewSeq ?? 0) + 1,
      });
      openDocument({ kind: 'configuration' });
      cleared = true;
    });
    return cleared;
  }

  async function readSource(
    sourceId: string,
    options?: { recordHistory?: boolean },
  ): Promise<boolean> {
    if (!native) {
      if (options?.recordHistory !== false) {
        setNotice({
          tone: 'error',
          text: composedMessage('workflow.error.readSource', {
            error: message('editor.diag.nativeFileAccessUnavailable'),
          }),
        });
      }
      return false;
    }
    if (running.current) return false;
    const generation = epoch.current;
    running.current = true;
    setBusy(message('activity.readSource'));
    patchState({
      activeSourceId: sourceId,
      sourceText: null,
      treeMode: 'files',
      ...(stateRef.current.treeNarrowViewport
        ? { treeNarrowOpen: false, treeRevealOverride: false }
        : {}),
    });
    openDocument({ kind: 'source', sourceId }, options);
    const sourceReadSeq = getSourceReadSeq(session);
    const readSeq = ++sourceReadSeq.current;
    const isSourceReadCurrent = () => {
      const current = stateRef.current;
      return (
        generation === epoch.current &&
        sourceReadSeq.current === readSeq &&
        current.activeDocument.kind === 'source' &&
        current.activeDocument.sourceId === sourceId &&
        current.activeSourceId === sourceId
      );
    };
    try {
      const contents = await call('read_project_source', { sourceId });
      if (!isSourceReadCurrent()) return false;
      patchState({ sourceText: contents });
      return true;
    } catch (error) {
      if (isSourceReadCurrent() && !isStaleSupersededError(error))
        setNotice({
          tone: 'error',
          text: composedMessage('workflow.error.readSource', { error: errorText(error) }),
        });
      return false;
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function importDefinitionCatalog() {
    if (!native || running.current || stateRef.current.updateInstalling) return;
    try {
      const catalogPath = await openNativeDialog(
        {
          multiple: false,
          filters: [{ name: translate('workflow.dialog.catalogFilter'), extensions: ['json'] }],
          title: translate('workflow.dialog.chooseCatalog'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (typeof catalogPath !== 'string' || stateRef.current.updateInstalling) return;
      if (!(await confirmCatalog('accept', catalogPath))) return;
      if (stateRef.current.updateInstalling) return;
      await guardContext(message('activity.acceptDefinitions'), () =>
        run(
          { kind: 'action', label: message('activity.acceptDefinitions') },
          () => call('import_definition_catalog', { catalogPath }),
          (projection) => {
            patchState({ projection, projectionStatus: 'ready', projectionError: null });
            invalidateAfterEdit();
            setSettingsNotice({ tone: 'success', text: message('workflow.definitions.accepted') });
          },
        ),
      );
    } catch (error) {
      setSettingsNotice({
        tone: 'error',
        text: composedMessage('workflow.error.importDefinitions', { error: errorText(error) }),
      });
    }
  }

  async function removeDefinitionCatalog(catalogId: string) {
    if (!native || running.current || stateRef.current.updateInstalling) return;
    if (!(await confirmCatalog('remove', catalogId))) return;
    if (stateRef.current.updateInstalling) return;
    await guardContext(message('activity.removeDefinitions'), () =>
      run(
        { kind: 'action', label: message('activity.removeDefinitions') },
        () => call('remove_definition_catalog', { catalogId }),
        (projection) => {
          patchState({ projection, projectionStatus: 'ready', projectionError: null });
          invalidateAfterEdit();
          setSettingsNotice({ tone: 'success', text: message('workflow.definitions.changed') });
        },
      ),
    );
  }

  async function openInFileManager(path: string): Promise<boolean> {
    if (!native) {
      setNotice({
        tone: 'error',
        text: composedMessage('controller.operation.failed', {
          label: message('activity.openInFileManager'),
          error: message('editor.diag.nativeFileAccessUnavailable'),
        }),
      });
      return false;
    }
    if (!path.trim()) return false;
    try {
      await invoke('open_in_file_manager', { path });
      return true;
    } catch (error) {
      const errorKey = extractBackendErrorKey(error);
      const isCancelled = isOpenFileManagerCancelled(error);
      const isValidationRejection =
        errorKey === 'backend.desktop.path_not_found' ||
        errorKey === 'backend.desktop.unsafe_path' ||
        errorKey === 'backend.desktop.path_required';
      const allowCopyPath =
        errorKey !== 'backend.desktop.unsafe_path' && errorKey !== 'backend.desktop.path_required';
      setNotice({
        tone: isCancelled ? 'info' : 'error',
        text:
          isValidationRejection || isCancelled
            ? errorText(error)
            : composedMessage('controller.operation.failed', {
                label: message('activity.openInFileManager'),
                error: errorText(error),
              }),
        detail: errorText(error),
        operation: 'open-file-manager',
        ...(errorKey ? { errorKey } : {}),
        ...(allowCopyPath ? { copyPath: path.trim() } : {}),
      });
      return false;
    }
  }

  async function openMemberProjectPath(path: string) {
    if (!path.trim()) return;
    await replaceProject(message('activity.openProject'), async () => {
      await run(
        { kind: 'action', label: message('activity.openProject') },
        () => call('open_member_project', { path }),
        (view) => {
          applyProject(view, false, { memberProjectPath: path });
        },
      );
    });
  }

  async function handleExternalOpen(request: DroppedOpenRequest) {
    if (!request.paths.length) return;
    if (request.kind === 'project') {
      await openMemberProjectPath(request.paths[0]);
      return;
    }
    if (request.kind === 'ldf') {
      const ldfPath = request.paths[0]!;
      const fileName = ldfPath.trim().split(/[\\/]/).at(-1) || ldfPath.trim();
      if (stateRef.current.workspace) {
        openLdfImport?.(ldfPath);
        if (!stateRef.current.notice) {
          setNotice({
            tone: 'info',
            text: message('shell.drop.ldfLoaded', { file: fileName }),
          });
        }
      } else {
        openProjectEntry('empty');
        patchState({
          pendingLdfPath: ldfPath,
          notice: {
            tone: 'info',
            text: message('shell.drop.ldfQueued', { file: fileName }),
          },
        });
      }
      return;
    }
    if (request.kind === 'dbc') {
      await applyDbcFileSelection(request.paths, {
        preserveExistingChannelNames: false,
        openEntry: true,
      });
      if (!stateRef.current.notice) {
        setNotice({
          tone: 'info',
          text: message('shell.drop.dbcLoaded', { count: request.paths.length }),
        });
      }
      return;
    }
    if (request.kind === 'arxml') {
      openProjectEntry('import');
      patchState({
        importPaths: [...request.paths],
        importPathText: request.paths.join('\n'),
        notice: {
          tone: 'info',
          text: message('shell.drop.arxmlLoaded', { count: request.paths.length }),
        },
      });
    }
  }

  async function removeRecentProject(entry: RecentProject) {
    if (!native) return;
    await run(
      { kind: 'action', label: message('activity.removeRecent') },
      () =>
        call('remove_recent_project', {
          kind: entry.kind,
          path: entry.path,
          paths: entry.paths ?? [],
        }),
      () => {},
    );
  }

  async function pruneMissingRecentProjects() {
    if (!native) return;
    await run(
      { kind: 'action', label: message('activity.pruneRecent') },
      () => call('prune_missing_recent_projects'),
      (removed) => {
        if (removed > 0) {
          setNotice({
            tone: 'info',
            text: message('controller.recent.pruned', { count: removed }),
          });
        }
      },
    );
  }

  async function openRecentProject(entry: RecentProject) {
    if (entry.exists === false) return;
    await replaceProject(message('activity.openProject'), async () => {
      if (entry.kind === 'manifest') {
        await run(
          { kind: 'action', label: message('activity.openProject') },
          () => call('open_member_project', { path: entry.path }),
          (view) => {
            applyProject(view, false, { memberProjectPath: entry.path });
          },
        );
      } else {
        const savedPaths = entry.paths ?? [];
        const paths = savedPaths.length ? savedPaths : entry.path ? [entry.path] : [];
        if (!paths.length) return;
        await run(
          { kind: 'action', label: message('activity.importArxml') },
          () => call('open_project', { paths }),
          applyProject,
        );
      }
    });
  }

  async function openMemberProject() {
    await replaceProject(message('activity.openProject'), async () => {
      const defaultPath = session.capabilitiesRef.current?.dialogDirectories?.project ?? undefined;
      const path = await openNativeDialog(
        {
          multiple: false,
          ...(defaultPath ? { defaultPath } : {}),
          filters: [
            { name: translate('workflow.dialog.projectFilter'), extensions: ['autra', 'json'] },
          ],
          title: translate('workflow.dialog.chooseMemberProject'),
        },
        Boolean(session.capabilitiesRef.current?.verificationMode),
      );
      if (typeof path !== 'string') return;
      await run(
        { kind: 'action', label: message('activity.openProject') },
        () => call('open_member_project', { path }),
        (view) => {
          applyProject(view, false, { memberProjectPath: path });
        },
      );
    });
  }

  async function previewSaveAs() {
    await guardContext(message('activity.saveAs'), async () => {
      const current = stateRef.current;
      if (!current.projectDirectory) {
        setNotice({ tone: 'error', text: message('workflow.project.requireDirectory') });
        return;
      }
      await run(
        { kind: 'action', label: message('activity.previewSaveAs') },
        () =>
          call('preview_save_as_project', {
            directory: current.projectDirectory,
          }),
        (projectPreview) => patchState({ projectPreview, projectPreviewKind: 'save-as' }),
      );
    });
  }

  async function confirmProjectPreview() {
    const current = stateRef.current;
    const preview = current.projectPreview;
    if (!preview) return;
    const isDbc = current.projectPreviewKind === 'dbc';
    const dbcPreview = current.dbcProjectPreview;
    if (isDbc && !dbcPreview) return;
    if (isDbc && dbcPreview) {
      const req = dbcPreview.request;
      const reqEncoding = req.encoding ?? 'auto';
      const currentEncoding = current.dbcEncoding ?? 'auto';
      const channelsMatch =
        req.channels.length === current.dbcChannels.length &&
        req.channels.every(
          (ch, idx) =>
            ch.channelName === current.dbcChannels[idx]?.channelName &&
            ch.path === current.dbcChannels[idx]?.path,
        );
      if (
        req.name.trim() !== current.projectName.trim() ||
        req.directory !== current.projectDirectory ||
        req.ecuNode.trim() !== current.dbcEcuNode.trim() ||
        reqEncoding !== currentEncoding ||
        !channelsMatch
      ) {
        patchState(dbcBlueprintInvalidationPatch(current));
        return;
      }
    }
    const selectedRx = isDbc ? current.dbcSelectedRxSignal : null;
    const previewExtractXml = isDbc
      ? (preview.files.find((file) => /(?:^|[\\/])extract\.arxml$/i.test(file.path))?.contents ??
        null)
      : null;
    const hasRxSignals = isDbc ? (dbcPreview?.inspection.rxSignals ?? 0) > 0 : false;
    await run(
      {
        kind: 'action',
        label: isDbc
          ? message('activity.importDbc')
          : current.projectPreviewKind === 'create'
            ? message('activity.createProject')
            : message('activity.saveAs'),
      },
      () =>
        isDbc && dbcPreview
          ? call('create_dbc_project_previewed', { preview: dbcPreview })
          : current.projectPreviewKind === 'create'
            ? call('create_project_previewed', {
                preview,
                initAppScaffold: current.initAppScaffold,
              })
            : call('save_as_project_previewed', { preview }),
      (view) => {
        const manifest = preview.files.find((file) => isProjectManifestPath(file.path));
        const resolvedManifestPath = manifest
          ? /^(?:[A-Za-z]:[\\/]|[\\/])/.test(manifest.path)
            ? manifest.path
            : `${preview.directory.replace(/[\\/]$/, '')}/${manifest.path}`
          : null;
        patchState({ projectPreview: null, dbcProjectPreview: null, dbcSelectedRxSignal: null });
        applyProject(view, false, {
          memberProjectPath: resolvedManifestPath,
          initialDocument: selectedRx ? { kind: 'communication' } : undefined,
          onProjectionReady: isDbc
            ? (outcome) => {
                if (selectedRx) {
                  if (outcome.status === 'ok') {
                    const resolved = resolveDbcRxSignalInProjection(
                      selectedRx,
                      outcome.projection,
                      stateRef.current.integrationInspection,
                      previewExtractXml,
                    );
                    if (resolved.status === 'unique') {
                      patchState({ dbcPostCreateHandoff: null });
                      focusCommunication({
                        channel: resolved.channelId,
                        frameId: resolved.frameId,
                        signalId: resolved.signalId,
                        subTab: 'matrix',
                      });
                    } else {
                      patchState({
                        dbcPostCreateHandoff: {
                          kind: 'ambiguous-rx',
                          selected: selectedRx,
                          candidates: resolved.candidates,
                        },
                      });
                      if (resolved.channelId) {
                        focusCommunication({
                          channel: resolved.channelId,
                          subTab: 'matrix',
                        });
                      }
                    }
                  } else {
                    patchState({
                      dbcPostCreateHandoff: {
                        kind: 'ambiguous-rx',
                        selected: selectedRx,
                        candidates: [],
                      },
                    });
                  }
                } else {
                  patchState({
                    dbcPostCreateHandoff: {
                      kind: 'no-rx-selected',
                      projectName: view.name,
                      hasRxSignals,
                    },
                  });
                }
              }
            : undefined,
        });
        setNotice({
          tone: 'success',
          text: message(
            isDbc || current.projectPreviewKind === 'create'
              ? 'workflow.project.created'
              : 'workflow.project.savedAs',
            { name: view.name, directory: preview.directory },
          ),
        });
      },
    );
  }
  async function reopenIntegration() {
    const { workspace } = session.state;
    if (!workspace) return;
    const path = stateRef.current.memberProjectPath;
    await replaceProject(message('activity.reopen'), () =>
      run(
        { kind: 'action', label: message('activity.reopen') },
        () =>
          path
            ? call('open_member_project', { path })
            : call('open_project', {
                paths: workspace.files.map((file) => file.path),
              }),
        (view) => {
          applyProject(view, true, { memberProjectPath: path });
        },
      ),
    );
  }

  return {
    reopenIntegration,
    chooseDirectory,
    chooseBinary,
    chooseFiles,
    chooseDbcFiles,
    inspectDbcImport,
    invalidateDbcPreviewSeq,
    updateDbcChannelName,
    removeDbcChannel,
    setDbcChannelsFromText,
    selectDbcEcuNode,
    selectDbcEncoding,
    previewDbcProject,
    previewExportDbc,
    confirmExportDbc,
    exportValidationReport,
    exportOdxD,
    openDbcDeltaUpdate,
    closeDbcDeltaUpdate,
    chooseDbcDeltaFile,
    previewDbcDeltaUpdate,
    confirmDbcDeltaUpdate,
    chooseDbcAddFile,
    previewDbcChannelAddition,
    confirmDbcChannelAddition,
    openCanChannelRemoval,
    closeCanChannelRemoval,
    confirmCanChannelRemoval,
    resolveCatalogConfirmation,
    applyProject,
    openProjectEntry,
    startProject,
    createProjectDirect,
    createProject,
    openDemoEcuProject,
    chooseLdfEntryFile,
    importProject,
    openDocument,
    closeDocument,
    reorderDocumentTab,
    closeOtherDocuments,
    closeDocumentsToRight,
    closeAllDocuments,
    focusCommunication,
    focusDiagnostics,
    focusTestbench,
    focusScheduling,
    focusSystemIo,
    cycleDocumentTab,
    navigateBack,
    navigateForward,
    discardDrafts,
    guardContext,
    replaceProject,
    applyDrafts,
    resolveGuard,
    requestSave,
    saveDirect,
    continueReplacement,
    cancelSavePreview,
    selectObject,
    clearActiveObject,
    readSource,
    importDefinitionCatalog,
    removeDefinitionCatalog,
    openMemberProject,
    openMemberProjectPath,
    openRecentProject,
    removeRecentProject,
    pruneMissingRecentProjects,
    openInFileManager,
    handleExternalOpen,
    previewSaveAs,
    confirmProjectPreview,
  };
}
