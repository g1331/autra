import { vi } from 'vitest';
import { initialDomains, workbenchSnapshot } from '../../src/app/state';
import { createWorkbenchStore } from '../../src/app/workbenchStore';

export function initialState() {
  return workbenchSnapshot(initialDomains());
}

export function mockCapabilities(overrides = {}) {
  return {
    fingerprint: '1:0',
    target: 'linux-x64-controlled-v1',
    targets: ['linux-x64-controlled-v1', 'windows-x64-controlled-v1'],
    nativeExecution: true,
    hasWorkspace: false,
    settingsError: null,
    executionTools: null,
    configuredExecutionTools: null,
    toolError: null,
    environmentOverrides: [],
    operation: null,
    ruleSetIdentity: {
      release: 'R24-11',
      rulesVersion: '1',
      sha256: 'rules-sha',
    },
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: null,
    appearance: 'system',
    language: 'zh-CN',
    appVersion: '0.1.0',
    updateChannel: 'stable',
    updaterConfigured: false,
    actions: [
      { action: 'open', available: true, reason: null },
      { action: 'create', available: true, reason: null },
      { action: 'source-view', available: true, reason: null },
      { action: 'validate', available: true, reason: null },
      { action: 'edit', available: true, reason: null },
      { action: 'save', available: true, reason: null },
      { action: 'generate', available: true, reason: null },
      { action: 'preflight', available: true, reason: null },
      { action: 'build', available: true, reason: null },
      { action: 'run', available: true, reason: null },
    ],
    verificationMode: false,
    ...overrides,
  };
}

export function mockWorkspace(overrides = {}) {
  return {
    name: 'TestProject',
    release: 'R24-11',
    files: ['project.arxml'],
    objects: [],
    issues: [],
    dirty: false,
    integrationCandidate: true,
    applicationInitialized: true,
    memberProject: false,
    ...overrides,
  };
}

export function mockProjection(overrides = {}) {
  return {
    workspaceEpoch: 'epoch-1',
    inputFingerprint: 'epoch-1:0',
    definitionFingerprint: 'defs-sha',
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    sources: [],
    objects: [],
    fields: [],
    references: [],
    diagnostics: [],
    validation: [],
    issues: [],
    capabilities: [],
    acceptedExtensionDefinitions: [],
    dirty: false,
    ...overrides,
  };
}

export function mockController(overrides = {}) {
  const store = createWorkbenchStore();
  return {
    store,
    ...initialState(),
    native: true,
    disabled: false,
    executionReason: '',
    unapplied: false,
    actionReason: vi.fn(() => ''),
    refreshProjection: vi.fn(),
    verificationOwnedFailure: vi.fn(),
    cancelOperation: vi.fn(),
    applyCurrentDrafts: vi.fn(),
    restoreAllDrafts: vi.fn(),
    setNotice: vi.fn(),
    setToolWindow: vi.fn(),
    setSettingsOpen: vi.fn(),
    setSettingsCategory: vi.fn(),
    setTreeVisible: vi.fn(),
    setInspectorVisible: vi.fn(),
    setInspectorTab: vi.fn(),
    setActiveFieldId: vi.fn(),
    setTreeMode: vi.fn(),
    setTreeFilter: vi.fn(),
    setTreeRevealId: vi.fn(),
    setObjectFilter: vi.fn(),
    openDocument: vi.fn(),
    closeDocument: vi.fn(),
    closeOtherDocuments: vi.fn(),
    closeDocumentsToRight: vi.fn(),
    closeAllDocuments: vi.fn(),
    focusCommunication: vi.fn(),
    cycleDocumentTab: vi.fn(),
    navigateBack: vi.fn(),
    navigateForward: vi.fn(),
    canNavigateBack: false,
    canNavigateForward: false,
    setCommFocus: vi.fn(),
    setPlannedModuleHelp: vi.fn(),
    requestSave: vi.fn(),
    saveDirect: vi.fn(),
    previewApplicationInitialization: vi.fn(),
    refreshTestbenchStatus: vi.fn(),
    buildTestbenchEcu: vi.fn(),
    startVirtualEcu: vi.fn(),
    stopVirtualEcu: vi.fn(),
    sendVirtualEcuCan: vi.fn(),
    sendVirtualEcuUds: vi.fn(),
    stepVirtualEcu: vi.fn(),
    setVirtualEcuChannelMode: vi.fn(),
    clearTestbenchTraces: vi.fn(),
    commands: [],
    errorCount: 0,
    warningCount: 0,
    infoCount: 0,
    problems: [],
    ...overrides,
  };
}
