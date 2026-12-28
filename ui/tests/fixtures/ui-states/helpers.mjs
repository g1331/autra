/**
 * Shared deterministic fixture builders for the UI state gallery & E2E gates.
 * All paths use synthetic neutral prefixes (never personal host directories).
 */

export const FROZEN_TIMESTAMP_ISO = '2026-12-25T08:00:00.000Z';
export const FROZEN_TIMESTAMP_MS = Date.parse(FROZEN_TIMESTAMP_ISO);
export const DEFAULT_FIXTURE_PROJECT_PATH =
  '/workspace/ecu-projects/demo-body-ecu/VehicleBodyEcu.autra';

/**
 * Seeds a per-project manual preference keeping the project tree expanded on domain views
 * for explicit tree-open stress fixtures (Wave 2A-1, #1210).
 */
export function makeTreeOpenLocalStorage(projectPath = DEFAULT_FIXTURE_PROJECT_PATH) {
  return {
    'autra.shell.treePrefs.v1': {
      version: 1,
      projects: {
        [`project:${projectPath}`]: { domain: true },
      },
    },
  };
}

export function makeCapabilities(overrides = {}) {
  return {
    fingerprint: '1:0',
    target: 'linux-x64-controlled-v1',
    targets: ['linux-x64-controlled-v1', 'windows-x64-controlled-v1'],
    deliveryMode: 'standalone-virtual-ecu',
    withAppTests: false,
    nativeExecution: true,
    hasWorkspace: false,
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,
    settingsError: null,
    executionTools: {
      cmake: {
        status: 'found',
        path: '/opt/toolchain/bin/cmake',
        version: '3.30.0',
        source: 'path',
      },
      ninja: {
        status: 'found',
        path: '/opt/toolchain/bin/ninja',
        version: '1.12.1',
        source: 'path',
      },
      compiler: {
        status: 'found',
        path: '/opt/toolchain/bin/clang',
        version: '19.1.0',
        source: 'path',
      },
      python: {
        status: 'found',
        path: '/opt/toolchain/bin/python3',
        version: '3.12.4',
        source: 'path',
      },
    },
    configuredExecutionTools: null,
    toolError: null,
    environmentOverrides: [],
    operation: null,
    ruleSetIdentity: {
      release: 'R24-11',
      rulesVersion: '1',
      sha256: 'rules-fixture-sha256-0001',
    },
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: 'defs-fixture-sha256-0001',
    appearance: 'dark',
    language: 'zh-CN',
    appVersion: '0.5.0',
    updateChannel: 'stable',
    updaterConfigured: false,
    autoReopenLastProject: false,
    hasPendingExternalOpen: false,
    dialogDirectories: {
      project: '/workspace/ecu-projects',
      dbc: '/workspace/ecu-projects/dbc',
      arxml: '/workspace/ecu-projects/arxml',
    },
    projectPaths: {
      projectRoot: '/workspace/ecu-projects/demo-body-ecu',
      ecuOutputDirectory: '/workspace/ecu-projects/demo-body-ecu/out/ecu',
      buildDirectory: '/workspace/ecu-projects/demo-body-ecu/out/build',
      dbcExportDirectory: '/workspace/ecu-projects/demo-body-ecu/out/dbc',
      externalSdkDirectory: null,
      defaultEcuOutputDirectory: '/workspace/ecu-projects/demo-body-ecu/out/ecu',
      defaultBuildDirectory: '/workspace/ecu-projects/demo-body-ecu/out/build',
      defaultDbcExportDirectory: '/workspace/ecu-projects/demo-body-ecu/out/dbc',
      defaultExternalSdkDirectory: null,
      hasLocalOverride: false,
    },
    recentProjects: [],
    actions: [
      { action: 'open', available: true, reason: null },
      { action: 'create', available: true, reason: null },
      { action: 'source-view', available: true, reason: null },
      { action: 'validate', available: true, reason: null },
      { action: 'edit', available: true, reason: null },
      { action: 'prepare-change', available: true, reason: null },
      { action: 'save', available: true, reason: null },
      { action: 'generate', available: true, reason: null },
      { action: 'preflight', available: true, reason: null },
      { action: 'build', available: true, reason: null },
      { action: 'run', available: true, reason: null },
    ],
    verificationMode: true,
    ...overrides,
  };
}

export function makeWorkspace(overrides = {}) {
  return {
    name: 'VehicleBodyEcu',
    release: 'R24-11',
    files: ['/workspace/ecu-projects/demo-body-ecu/ecuc.arxml'],
    objects: [],
    issues: [],
    dirty: false,
    integrationCandidate: true,
    applicationInitialized: true,
    memberProject: true,
    ...overrides,
  };
}

export function makeObject(objectId, parentId, path, shortName, definitionId, extra = {}) {
  return {
    objectId,
    parentId,
    sourceId: 'src-ecuc',
    path,
    shortName,
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId,
    writable: true,
    reason: null,
    ...extra,
  };
}

export function makeModuleObject(name, objectId = `mod-${name.toLowerCase()}`, extra = {}) {
  return makeObject(objectId, null, `/Configuration/${name}`, name, `/AUTOSAR/EcucDefs/${name}`, {
    kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
    ...extra,
  });
}

export function makeField(fieldId, objectId, definitionId, kind, lexeme, extra = {}) {
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind:
      kind === 'reference'
        ? 'ECUC-REFERENCE-VALUE'
        : kind === 'string' || kind === 'enumeration'
          ? 'ECUC-TEXTUAL-PARAM-VALUE'
          : 'ECUC-NUMERICAL-PARAM-VALUE',
    kind,
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    unit: null,
    minimum: null,
    maximum: null,
    enumeration: [],
    defaultValue: null,
    defaultOrigin: null,
    referenceDestinations: [],
    description: null,
    writable: true,
    reason: null,
    current:
      kind === 'reference'
        ? { state: 'absent' }
        : { state: 'explicit', value: { kind, lexeme: String(lexeme) } },
    reference: null,
    linkedEdit: null,
    ...extra,
  };
}

export function makeRefField(fieldId, objectId, definitionId, targetId, rawPath, extra = {}) {
  return makeField(fieldId, objectId, definitionId, 'reference', '', {
    current: { state: 'absent' },
    reference: {
      state: 'explicit',
      rawPath,
      dest: 'ECUC-CONTAINER-VALUE',
      target: targetId ? { kind: 'existing', objectId: targetId } : { kind: 'unresolved' },
    },
    ...extra,
  });
}

export function makeProjection(overrides = {}) {
  return {
    workspaceEpoch: 'epoch-1',
    inputFingerprint: '1:0',
    definitionFingerprint: 'defs-fixture-sha256-0001',
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/workspace/ecu-projects/demo-body-ecu/VehicleBodyEcu.autra',
    sources: [
      {
        sourceId: 'src-ecuc',
        path: '/workspace/ecu-projects/demo-body-ecu/ecuc.arxml',
        role: 'ecuc',
        readonly: false,
        sha256: 'sha-ecuc-0001',
      },
      {
        sourceId: 'src-extract',
        path: '/workspace/ecu-projects/demo-body-ecu/system_extract.arxml',
        role: 'system-extract',
        readonly: false,
        sha256: 'sha-extract-0001',
      },
    ],
    objects: [],
    fields: [],
    references: [],
    diagnostics: [],
    validation: [
      { scope: 'schema', status: 'passed', coverage: [], diagnostics: [] },
      { scope: 'definition', status: 'passed', coverage: [], diagnostics: [] },
      { scope: 'target-generation', status: 'passed', coverage: [], diagnostics: [] },
    ],
    issues: [],
    capabilities: [],
    extensionDefinitions: [],
    acceptedExtensionDefinitions: [],
    dirty: false,
    ...overrides,
  };
}

export function makeIntegrationInspection(overrides = {}) {
  return {
    layers: null,
    connections: [],
    profile: 'singlecore-ecu-v1',
    description: {
      formatVersion: 1,
      profile: 'singlecore-ecu-v1',
      sources: [],
      objects: [],
      composition: null,
      comRuntime: null,
      communicationRuntime: null,
      modeRuntime: null,
      persistence: null,
      dem: null,
      schedule: {
        task: '/Configuration/Os/Task_AppControl_10ms',
        taskPriority: 10,
        os: {
          tasks: [],
          alarms: [],
          counters: [],
          events: [],
          resources: [],
          internalResources: [],
          isrs: [],
          scheduleTables: [],
        },
        timing: {
          counterTickMs: 1,
          alarms: [],
          scheduleTables: [],
        },
        inputEvent: '/Configuration/Os/OsEvent_Rx',
        counter: '/Configuration/Os/Counter_1ms',
        counterMaximum: 65535,
        counterTicksPerBase: 1,
        counterMinimumCycle: 1,
        counterTickMs: 1,
        entities: [],
        synchronousEvents: [],
      },
      counterService: {
        path: '/Configuration/Os/Counter_1ms',
        name: 'Counter_1ms',
      },
      additionalCounterServices: [],
      signals: [],
      diagnostic: null,
      diagnosticTransport: null,
      routes: [],
      configuration: [],
      events: [],
      handles: [],
      symbols: [],
      runtimeSources: {},
      validationDependencies: {},
      ruleSetIdentity: {
        release: 'R24-11',
        rulesVersion: '1',
        sha256: 'rules-fixture-sha256-0001',
      },
      requiredExtensionDefinitions: [],
    },
    diagnostics: [],
    ...overrides,
  };
}

export function makeToolchainDoctorReport(overrides = {}) {
  return {
    overall: 'ready',
    tools: [
      {
        kind: 'cmake',
        status: 'found',
        path: '/opt/toolchain/bin/cmake',
        version: '3.30.0',
        source: 'path',
        detail: null,
      },
      {
        kind: 'ninja',
        status: 'found',
        path: '/opt/toolchain/bin/ninja',
        version: '1.12.1',
        source: 'path',
        detail: null,
      },
      {
        kind: 'compiler',
        status: 'found',
        path: '/opt/toolchain/bin/clang',
        version: '19.1.0',
        source: 'path',
        detail: null,
      },
    ],
    ...overrides,
  };
}

export function makeLargeCodeSample(moduleName = 'Com', extraLines = 80) {
  const lines = [
    `/* AUTOSAR R24-11 Generated ${moduleName}_PBcfg.c */`,
    `#include "${moduleName}.h"`,
    `#include "${moduleName}_PBcfg.h"`,
    `#include "PduR_${moduleName}.h"`,
    '',
    `#define ${moduleName.toUpperCase()}_START_SEC_CONFIG_DATA_UNSPECIFIED`,
    `#include "${moduleName}_MemMap.h"`,
    '',
    `const ${moduleName}_ConfigType ${moduleName}_Config = {`,
    `    .configVersion = 0x24110001u,`,
    `    .txPduCount = 4u,`,
    `    .rxPduCount = 6u,`,
    `    .signalGroupCount = 2u,`,
    `    .gatewayRouteCount = 3u,`,
    `    .crcChecksum = 0xA5C3910Fu,`,
    `};`,
    '',
  ];
  for (let i = 0; i < extraLines; i += 1) {
    lines.push(
      `static const uint16 ${moduleName}_SignalMap_${String(i).padStart(3, '0')} = ${i * 8}u; /* AUTRA_MARKER_${i % 7 === 0 ? 'TARGET_SIG' : 'STD'} */`,
    );
  }
  lines.push(`#define ${moduleName.toUpperCase()}_STOP_SEC_CONFIG_DATA_UNSPECIFIED`);
  lines.push(`#include "${moduleName}_MemMap.h"`);
  return lines.join('\n') + '\n';
}

export function makeGenerationPreview(overrides = {}) {
  const comCfgBefore = makeLargeCodeSample('Com', 45);
  const comCfgAfter = comCfgBefore
    .replace('.txPduCount = 4u,', '.txPduCount = 5u,')
    .replace('AUTRA_MARKER_TARGET_SIG', 'AUTRA_MARKER_TARGET_SIG_UPDATED')
    .replace('.crcChecksum = 0xA5C3910Fu,', '.crcChecksum = 0xB7E4201Au,');

  const dcmCfgBefore = makeLargeCodeSample('Dcm', 35);
  const dcmCfgAfter = dcmCfgBefore.replace(
    '.configVersion = 0x24110001u,',
    '.configVersion = 0x24110002u, /* Added DID 0xF190 */',
  );

  const cmakeText = [
    'cmake_minimum_required(VERSION 3.24)',
    'project(VehicleBodyEcu_ConfigOnly C)',
    'add_library(autra_gendata STATIC',
    '  GenData/Com_PBcfg.c',
    '  GenData/Dcm_PBcfg.c',
    '  GenData/PduR_PBcfg.c',
    '  GenData/CanIf_PBcfg.c',
    ')',
    'target_include_directories(autra_gendata PUBLIC GenData)',
    '',
  ].join('\n');

  return {
    outputDirectory:
      '/workspace/ecu-projects/vehicle-powertrain-domain-controller/out/handoff-config-only',
    revision: 'gen-rev-1',
    target: 'linux-x64-controlled-v1',
    deliveryMode: 'config-only',
    files: [
      {
        path: 'GenData/Com_PBcfg.c',
        owner: 'generated',
        status: 'changed',
        before: comCfgBefore,
        after: comCfgAfter,
        contents: comCfgAfter,
      },
      {
        path: 'GenData/Dcm_PBcfg.c',
        owner: 'generated',
        status: 'changed',
        before: dcmCfgBefore,
        after: dcmCfgAfter,
        contents: dcmCfgAfter,
      },
      {
        path: 'GenData/PduR_PBcfg.c',
        owner: 'generated',
        status: 'new',
        before: null,
        after: makeLargeCodeSample('PduR', 20),
        contents: makeLargeCodeSample('PduR', 20),
      },
      {
        path: 'GenData/CanIf_PBcfg.c',
        owner: 'generated',
        status: 'unchanged',
        before: makeLargeCodeSample('CanIf', 18),
        after: makeLargeCodeSample('CanIf', 18),
        contents: makeLargeCodeSample('CanIf', 18),
      },
      {
        path: 'CMakeLists.txt',
        owner: 'generated',
        status: 'changed',
        before: cmakeText.replace('GenData/PduR_PBcfg.c\n', ''),
        after: cmakeText,
        contents: cmakeText,
      },
      {
        path: 'app/App_BodyControl.c',
        owner: 'application',
        status: 'unchanged',
        before: '/* User-owned application slot */\nvoid App_BodyControl_10ms(void) {}\n',
        after: '/* User-owned application slot */\nvoid App_BodyControl_10ms(void) {}\n',
        contents: '/* User-owned application slot */\nvoid App_BodyControl_10ms(void) {}\n',
      },
    ],
    ...overrides,
  };
}

export function makeSavePreview(overrides = {}) {
  const { bitPositionBefore = 8, bitPositionAfter = 16, ...restOverrides } = overrides;
  const bitChanged = String(bitPositionBefore) !== String(bitPositionAfter);
  const beforeLines = [];
  const afterLines = [];
  for (let i = 0; i < 42; i += 1) {
    const line = `        <ECUC-NUMERICAL-PARAM-VALUE><SHORT-NAME>Param_${String(i).padStart(2, '0')}</SHORT-NAME><VALUE>${i * 10}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>`;
    beforeLines.push(line);
    if (i === 5) {
      beforeLines[beforeLines.length - 1] =
        `        <ECUC-NUMERICAL-PARAM-VALUE><SHORT-NAME>ComBitPosition</SHORT-NAME><VALUE>${bitPositionBefore}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>`;
      afterLines.push(
        `        <ECUC-NUMERICAL-PARAM-VALUE><SHORT-NAME>ComBitPosition</SHORT-NAME><VALUE>${bitPositionAfter}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>`,
      );
    } else if (i === 34) {
      beforeLines[beforeLines.length - 1] =
        `        <ECUC-NUMERICAL-PARAM-VALUE><SHORT-NAME>ComSignalInitValue</SHORT-NAME><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>`;
      afterLines.push(
        `        <ECUC-NUMERICAL-PARAM-VALUE><SHORT-NAME>ComSignalInitValue</SHORT-NAME><VALUE>${bitChanged ? 1 : 0}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>`,
      );
    } else {
      afterLines.push(line);
    }
  }
  const before = `<AUTOSAR>\n  <AR-PACKAGES>\n${beforeLines.join('\n')}\n  </AR-PACKAGES>\n</AUTOSAR>\n`;
  const after = `<AUTOSAR>\n  <AR-PACKAGES>\n${afterLines.join('\n')}\n  </AR-PACKAGES>\n</AUTOSAR>\n`;

  return {
    revision: `save-rev-${bitPositionAfter}`,
    files: [
      {
        path: 'ecuc.arxml',
        changed: bitChanged,
        before,
        after,
      },
      {
        path: 'system_extract.arxml',
        changed: false,
        before: '<AUTOSAR><SHORT-NAME>Extract</SHORT-NAME></AUTOSAR>\n',
        after: '<AUTOSAR><SHORT-NAME>Extract</SHORT-NAME></AUTOSAR>\n',
      },
    ],
    ...restOverrides,
  };
}
