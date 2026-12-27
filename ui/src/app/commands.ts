import { composedMessage, message } from '../i18n';
import type { Text } from '../i18n';
import { projectNeedsSave } from '../features/project/state';
import {
  canResetZoom,
  canZoomIn,
  canZoomOut,
  DEFAULT_UI_ZOOM_PERCENT,
  MAX_UI_ZOOM_PERCENT,
  MIN_UI_ZOOM_PERCENT,
  sanitizeUiZoomPercent,
} from './uiZoom';
import type { WorkbenchController } from './useWorkbench';

export type Command = {
  id: string;
  label: Text;
  menu?: 'file' | 'edit' | 'view' | 'tools' | 'help';
  /** Menu separators fall between consecutive commands of different groups. */
  group?: string;
  shortcut?: string;
  /** Why the command is unavailable; empty when it can run. */
  reason: Text;
  /** The command that resolves `reason`, offered beside it. */
  remedy?: Command;
  run: () => void | Promise<unknown>;
};

/**
 * Every entry (menu, toolbar, page, tool window, command search) reads availability and
 * reason from here, so one action has one precondition wherever it is triggered.
 */
export function workbenchCommands(c: WorkbenchController): Command[] {
  const workspaceReadonlyReason: Text = !c.workspace
    ? message('shell.reason.noProject')
    : c.disabled
      ? c.busy
        ? composedMessage('shell.busy', { operation: c.busy })
        : c.updateInstalling && c.native && c.capabilities && !c.capabilities.ruleError
          ? ''
          : (c.capabilities?.ruleError ?? message('shell.reason.backend'))
      : '';
  const workspaceWriteReason: Text =
    workspaceReadonlyReason ||
    (c.updateInstalling
      ? composedMessage('shell.busy', { operation: message('activity.installUpdate') })
      : '');
  const sourceReason: Text =
    workspaceWriteReason ||
    (projectNeedsSave(c) ? message('shell.reason.save') : '') ||
    (c.unapplied ? message('shell.reason.draft') : '');
  // Standalone delivery compiles the user application; config-only emits pure GenData without app/.
  const configOnly = c.deliveryMode === 'config-only';
  const configOnlyHostReason: Text = configOnly ? message('shell.reason.configOnlyNoHost') : '';
  const hostVerifyNotApplicableReason: Text =
    !configOnly && c.integrationInspection?.hostVerification?.applicable === false
      ? message('shell.reason.hostVerifyNotApplicable')
      : '';
  const initializeReason = message('backend.prepared.application_initialization_required');
  const deliveryReason: Text =
    sourceReason ||
    (!c.workspace?.integrationCandidate ? message('shell.reason.standard') : '') ||
    (!configOnly && !c.workspace?.applicationInitialized ? initializeReason : '');
  const toolReason = c.executionReason;
  const uiZoom = sanitizeUiZoomPercent(c.uiZoom);
  const dbcLayeredReason: Text = c.integrationInspection?.layers
    ? message('shell.reason.layeredDbc')
    : '';
  const commands: Command[] = [
    {
      id: 'new',
      group: 'open',
      label: message('action.newProject'),
      menu: 'file',
      shortcut: 'Ctrl+N',
      reason: c.actionReason('create'),
      run: () => c.openProjectEntry('empty'),
    },
    {
      id: 'try-demo-ecu',
      group: 'open',
      label: message('action.tryDemoEcu'),
      menu: 'file',
      reason: c.actionReason('create'),
      run: () => c.openDemoEcuProject?.(),
    },
    {
      id: 'open',
      group: 'open',
      label: message('action.importArxml'),
      menu: 'file',
      shortcut: 'Ctrl+O',
      reason: c.actionReason('open'),
      run: () => c.openProjectEntry('import'),
    },
    {
      id: 'import-dbc',
      group: 'open',
      label: message('action.importDbc'),
      menu: 'file',
      reason: c.actionReason('create'),
      run: () => c.openProjectEntry('dbc'),
    },
    {
      id: 'member',
      group: 'open',
      label: message('action.openProject'),
      menu: 'file',
      reason: c.actionReason('open'),
      run: c.openMemberProject,
    },
    {
      id: 'ecu-package',
      group: 'open',
      label: message('action.importHandoff'),
      menu: 'file',
      reason: c.actionReason('open'),
      run: c.importHandoff,
    },
    {
      id: 'save',
      group: 'save',
      label: message('action.save'),
      menu: 'file',
      shortcut: 'Ctrl+S',
      reason: workspaceWriteReason,
      run: c.saveDirect,
    },
    {
      id: 'preview-save',
      group: 'save',
      label: message('action.previewSave'),
      menu: 'file',
      shortcut: 'Ctrl+Shift+S',
      reason: workspaceWriteReason,
      run: c.requestSave,
    },
    {
      id: 'save-as',
      group: 'save',
      label: message('action.saveAs'),
      menu: 'file',
      reason: workspaceWriteReason || c.actionReason('save'),
      run: () => c.openProjectEntry('save-as'),
    },
    {
      id: 'dbc-delta-update',
      group: 'save',
      label: message('action.dbcDeltaUpdate'),
      menu: 'file',
      reason:
        workspaceWriteReason ||
        (c.unapplied ? message('shell.reason.draft') : '') ||
        dbcLayeredReason,
      run: () => c.openDbcDeltaUpdate(),
    },
    {
      id: 'import-ldf',
      group: 'save',
      label: message('action.importLdf'),
      menu: 'file',
      reason: workspaceWriteReason || (c.unapplied ? message('shell.reason.draft') : ''),
      run: () => c.openLdfImport(),
    },
    {
      id: 'export-dbc',
      group: 'save',
      label: message('action.exportDbc'),
      menu: 'file',
      reason: workspaceWriteReason,
      run: c.previewExportDbc,
    },
    {
      id: 'export-odx',
      group: 'save',
      label: message('action.exportOdx'),
      menu: 'file',
      reason: workspaceWriteReason,
      run: () => void c.exportOdxD?.(),
    },
    {
      id: 'close-tab',
      group: 'close',
      label: message('action.closeTab'),
      menu: 'file',
      shortcut: 'Ctrl+W',
      reason:
        workspaceReadonlyReason ||
        ((c.tabs?.length ?? 0) <= 1 && c.activeDocument?.kind === 'architecture'
          ? message('shell.reason.soleHomeTab')
          : ''),
      run: () => c.closeDocument(c.activeDocument),
    },
    {
      id: 'close',
      group: 'close',
      label: message('action.closeProject'),
      menu: 'file',
      reason: !c.workspace ? message('shell.reason.noProject') : c.actionReason('open'),
      run: () => c.startProject(),
    },
    {
      id: 'settings',
      group: 'settings',
      label: message('action.settings'),
      menu: 'file',
      shortcut: 'Ctrl+,',
      reason: '',
      run: () => c.setSettingsOpen(true),
    },
    {
      id: 'undo',
      group: 'history',
      label: message('action.undo'),
      menu: 'edit',
      shortcut: 'Ctrl+Z',
      reason:
        workspaceWriteReason ||
        (c.unapplied ? message('shell.reason.draft') : '') ||
        (!c.canUndo ? message('shell.reason.noUndoHistory') : ''),
      run: c.undoWorkspace,
    },
    {
      id: 'redo',
      group: 'history',
      label: message('action.redo'),
      menu: 'edit',
      shortcut: 'Ctrl+Shift+Z',
      reason:
        workspaceWriteReason ||
        (c.unapplied ? message('shell.reason.draft') : '') ||
        (!c.canRedo ? message('shell.reason.noRedoHistory') : ''),
      run: c.redoWorkspace,
    },
    {
      id: 'apply',
      group: 'drafts',
      label: message('action.apply'),
      menu: 'edit',
      reason: workspaceWriteReason || (!c.unapplied ? message('shell.reason.noChanges') : ''),
      run: c.applyCurrentDrafts,
    },
    {
      id: 'restore',
      group: 'drafts',
      label: message('action.revert'),
      menu: 'edit',
      reason: workspaceWriteReason || (!c.unapplied ? message('shell.reason.noChanges') : ''),
      run: c.restoreAllDrafts,
    },
    {
      id: 'navigate-back',
      group: 'navigation',
      label: message('action.navigateBack'),
      menu: 'view',
      shortcut: 'Alt+←',
      reason:
        workspaceReadonlyReason ||
        (!c.canNavigateBack ? message('shell.reason.noBackHistory') : ''),
      run: c.navigateBack,
    },
    {
      id: 'navigate-forward',
      group: 'navigation',
      label: message('action.navigateForward'),
      menu: 'view',
      shortcut: 'Alt+→',
      reason:
        workspaceReadonlyReason ||
        (!c.canNavigateForward ? message('shell.reason.noForwardHistory') : ''),
      run: c.navigateForward,
    },
    {
      id: 'next-tab',
      group: 'navigation',
      label: message('action.nextTab'),
      menu: 'view',
      shortcut: 'Ctrl+Tab',
      reason:
        workspaceReadonlyReason ||
        ((c.tabs?.length ?? 0) <= 1 ? message('shell.reason.singleTab') : ''),
      run: () => c.cycleDocumentTab(1),
    },
    {
      id: 'previous-tab',
      group: 'navigation',
      label: message('action.previousTab'),
      menu: 'view',
      shortcut: 'Ctrl+Shift+Tab',
      reason:
        workspaceReadonlyReason ||
        ((c.tabs?.length ?? 0) <= 1 ? message('shell.reason.singleTab') : ''),
      run: () => c.cycleDocumentTab(-1),
    },
    {
      id: 'zoom-in',
      group: 'zoom',
      label: message('action.zoomIn'),
      menu: 'view',
      shortcut: 'Ctrl+=',
      reason: canZoomIn(uiZoom)
        ? ''
        : message('shell.reason.maxZoom', { max: MAX_UI_ZOOM_PERCENT }),
      run: () => c.zoomIn(),
    },
    {
      id: 'zoom-out',
      group: 'zoom',
      label: message('action.zoomOut'),
      menu: 'view',
      shortcut: 'Ctrl+-',
      reason: canZoomOut(uiZoom)
        ? ''
        : message('shell.reason.minZoom', { min: MIN_UI_ZOOM_PERCENT }),
      run: () => c.zoomOut(),
    },
    {
      id: 'zoom-reset',
      group: 'zoom',
      label: message('action.resetZoom', { percent: uiZoom }),
      menu: 'view',
      shortcut: 'Ctrl+0',
      reason: canResetZoom(uiZoom)
        ? ''
        : message('shell.reason.defaultZoom', { percent: DEFAULT_UI_ZOOM_PERCENT }),
      run: () => c.resetZoom(),
    },
    {
      id: 'tree',
      group: 'panels',
      label: message('shell.command.tree'),
      menu: 'view',
      shortcut: 'Alt+1',
      reason: '',
      run: () => c.setTreeVisible((previous) => !previous),
    },
    {
      id: 'toggle-bottom-panel',
      group: 'panels',
      label: message('shell.command.toggleBottomPanel'),
      menu: 'view',
      shortcut: 'Ctrl+J',
      reason: '',
      run: () => c.toggleBottomPanel(),
    },
    {
      id: 'inspector',
      group: 'panels',
      label: message('shell.command.inspector'),
      menu: 'view',
      reason: '',
      run: () => c.setInspectorVisible((previous) => !previous),
    },
    {
      id: 'architecture',
      group: 'documents',
      label: message('shell.document.architecture'),
      menu: 'view',
      shortcut: 'Alt+0',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'architecture' }),
    },
    {
      id: 'communication',
      group: 'documents',
      label: message('shell.document.communication'),
      menu: 'view',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'communication' }),
    },
    {
      id: 'diagnostics',
      group: 'documents',
      label: message('shell.document.diagnostics'),
      menu: 'view',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'diagnostics' }),
    },
    {
      id: 'scheduling',
      group: 'documents',
      label: message('shell.document.scheduling'),
      menu: 'view',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'scheduling' }),
    },
    {
      id: 'testbench',
      group: 'documents',
      label: message('shell.document.testbench'),
      menu: 'view',
      shortcut: 'Alt+5',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'testbench' }),
    },
    {
      id: 'objects',
      group: 'documents',
      label: message('shell.document.configuration'),
      menu: 'view',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'configuration' }),
    },
    {
      id: 'standard',
      group: 'documents',
      label: message('shell.document.integration'),
      menu: 'view',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'integration' }),
    },
    {
      id: 'delivery',
      group: 'documents',
      label: message('shell.document.delivery'),
      menu: 'view',
      reason: workspaceReadonlyReason,
      run: () => c.openDocument({ kind: 'delivery' }),
    },
    {
      id: 'problems',
      group: 'tool-windows',
      label: message('shell.command.problems'),
      menu: 'view',
      reason: '',
      run: () => c.setToolWindow('problems'),
    },
    {
      id: 'build',
      group: 'tool-windows',
      label: message('shell.command.build'),
      menu: 'view',
      shortcut: 'Alt+4',
      reason: '',
      run: () => c.setToolWindow('build'),
    },
    {
      id: 'host',
      group: 'tool-windows',
      label: message('shell.command.host'),
      menu: 'view',
      shortcut: 'Alt+9',
      reason: '',
      run: () => c.setToolWindow('host'),
    },
    {
      id: 'notifications-toggle',
      group: 'tool-windows',
      label: c.notificationCenterOpen
        ? message('shell.command.notificationsClose')
        : message('shell.command.notificationsOpen'),
      menu: 'view',
      reason: '',
      run: () => c.setNotificationCenterOpen?.(!c.notificationCenterOpen),
    },
    {
      id: 'notifications-clear',
      label: message('action.clearNotifications'),
      reason: (c.notifications?.length ?? 0) === 0 ? message('shell.reason.noNotifications') : '',
      run: () => c.clearNotifications?.(),
    },
    {
      id: 'notifications-toggle-dnd',
      label: c.notificationsMuted
        ? message('action.disableNotificationsDnd')
        : message('action.enableNotificationsDnd'),
      reason: '',
      run: () => c.toggleNotificationsMuted?.(),
    },
    {
      id: 'validate',
      group: 'check',
      label: message('action.validate'),
      menu: 'tools',
      reason: workspaceWriteReason,
      run: () =>
        c.guardContext(message('activity.validate'), () =>
          c.workspace?.integrationCandidate ? c.inspectIntegration() : c.validateProject(),
        ),
    },
    {
      id: 'export-validation-report',
      group: 'check',
      label: message('action.exportValidationReport'),
      menu: 'tools',
      reason: workspaceWriteReason,
      run: () => {
        c.setToolWindow('problems');
        void c.exportValidationReport?.('html');
      },
    },
    {
      id: 'initialize-application',
      group: 'check',
      label: message('action.initializeApplication'),
      menu: 'tools',
      reason:
        sourceReason ||
        c.actionReason('edit') ||
        (!c.workspace?.integrationCandidate ? message('shell.reason.noSlots') : ''),
      run: c.previewApplicationInitialization,
    },
    {
      id: 'preview',
      group: 'delivery',
      label: message('action.previewSource'),
      menu: 'tools',
      reason: deliveryReason,
      run: () => {
        c.openDocument({ kind: 'delivery' });
        if (!c.ecuOutputDirectory.trim()) void c.chooseDirectory(c.changeEcuOutput);
        else c.previewEcu();
      },
    },
    {
      id: 'preflight',
      group: 'native',
      label: message('action.preflight'),
      menu: 'tools',
      reason: configOnlyHostReason || deliveryReason || toolReason,
      run: c.preflightEcu,
    },
    {
      id: 'build-ecu',
      group: 'native',
      label: message('action.build'),
      menu: 'tools',
      reason:
        configOnlyHostReason ||
        sourceReason ||
        toolReason ||
        (!c.generated || c.stages.generate.state !== 'done'
          ? message('shell.reason.generateFirst')
          : '') ||
        (!c.buildDirectory.trim() ? message('shell.reason.buildDirectory') : ''),
      run: c.buildEcu,
    },
    {
      id: 'verify-ecu',
      group: 'native',
      label: message('action.verifyHost'),
      menu: 'tools',
      reason:
        configOnlyHostReason ||
        hostVerifyNotApplicableReason ||
        sourceReason ||
        toolReason ||
        (!c.built || c.stages.build.state !== 'done' ? message('shell.reason.buildFirst') : ''),
      run: c.verifyEcu,
    },
    {
      id: 'cancel',
      group: 'cancel',
      label: message('action.cancelOperation'),
      menu: 'tools',
      reason: !c.busy ? message('shell.reason.idle') : '',
      run: c.cancelOperation,
    },
    {
      id: 'preview-changes',
      label: message('action.previewChanges'),
      reason: workspaceWriteReason || (!c.changes.length ? message('shell.reason.noChanges') : ''),
      run: c.prepareChanges,
    },
    {
      id: 'discard-changes',
      label: message('action.revert'),
      reason: workspaceWriteReason || (!c.changes.length ? message('shell.reason.noChanges') : ''),
      run: () => c.discardChanges(),
    },
    {
      id: 'accept-definitions',
      label: message('action.acceptDefinitions'),
      reason: workspaceWriteReason,
      run: c.importDefinitionCatalog,
    },
    {
      id: 'execution-tools',
      label: message('action.executionTools'),
      reason: '',
      run: () => {
        c.setSettingsCategory('tools');
        c.setSettingsOpen(true);
      },
    },
  ];
  if (c.capabilities?.verificationMode === true) {
    const reason: Text = !c.native
      ? message('shell.reason.desktop')
      : c.busy
        ? composedMessage('shell.busy', { operation: c.busy })
        : '';
    commands.push(
      {
        id: 'verification-owned-long-failure',
        label: message('shell.command.verifyFailure'),
        reason,
        run: () => c.verificationOwnedFailure(0),
      },
      {
        id: 'verification-owned-cancel',
        label: message('shell.command.verifyCancel'),
        reason,
        run: () => c.verificationOwnedFailure(5000),
      },
    );
  }
  const byId = (id: string) => commands.find((command) => command.id === id)!;
  // A tool problem is fixed in Settings › Execution tools; an uninitialized application by initializing it.
  for (const command of commands) {
    if (command.reason && command.reason === toolReason && c.capabilities?.toolError)
      command.remedy = byId('execution-tools');
    else if (command.reason === initializeReason) command.remedy = byId('initialize-application');
    else if (command.reason && command.reason === hostVerifyNotApplicableReason)
      command.remedy = byId('testbench');
  }
  return commands;
}

export function commandById(c: { commands: Command[] }, id: string): Command {
  const command = c.commands.find((entry) => entry.id === id);
  if (!command) throw new Error(`Unknown command ${id}`);
  return command;
}
