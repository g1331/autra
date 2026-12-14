// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { initialDomains, reduceWorkbench } from '../../src/app/state';
import { buildQuickOpenItems, filterQuickOpenItems } from '../../src/app/quickOpen';
import { ProjectTree } from '../../src/features/project/ProjectTree';
import { ArchitectureCanvas } from '../../src/features/views/ArchitectureCanvas';
import { CommunicationView } from '../../src/features/views/CommunicationView';
import { DiagnosticsView } from '../../src/features/views/DiagnosticsView';
import { SchedulingView } from '../../src/features/views/SchedulingView';
import { ConfigurationDocument } from '../../src/features/editing/ContainerView';
import { ObjectInspector } from '../../src/features/editing/ObjectEditor';
import { TooltipProvider } from '../../src/shared/ui/Tooltip';
import { previewLanguage } from '../../src/i18n';
import { mockController, mockWorkspace } from '../support/workbench-state.mjs';
import { withCommands } from '../support/commands.mjs';

function round2(ms) {
  return Math.round(ms * 100) / 100;
}

function measure(fn) {
  const start = performance.now();
  const result = fn();
  return { ms: round2(performance.now() - start), result };
}

function buildSyntheticBundle() {
  const objects = [];
  const fields = [];
  const references = [];
  const pkg = {
    objectId: 'pkg-0',
    parentId: null,
    sourceId: 'src-0',
    path: '/Bench',
    shortName: 'Bench',
    kind: 'AR-PACKAGE',
    definitionId: null,
    writable: true,
    reason: null,
  };
  objects.push(pkg);

  const comMod = {
    objectId: 'mod-com',
    parentId: 'pkg-0',
    sourceId: 'src-0',
    path: '/Bench/Com',
    shortName: 'Com',
    kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
    definitionId: '/AUTOSAR/EcucDefs/Com',
    writable: true,
    reason: null,
  };
  const comCfg = {
    objectId: 'com-cfg',
    parentId: 'mod-com',
    sourceId: 'src-0',
    path: '/Bench/Com/ComConfig',
    shortName: 'ComConfig',
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig',
    writable: true,
    reason: null,
  };
  const canIfMod = {
    objectId: 'mod-canif',
    parentId: 'pkg-0',
    sourceId: 'src-0',
    path: '/Bench/CanIf',
    shortName: 'CanIf',
    kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
    definitionId: '/AUTOSAR/EcucDefs/CanIf',
    writable: true,
    reason: null,
  };
  const canIfInit = {
    objectId: 'canif-init',
    parentId: 'mod-canif',
    sourceId: 'src-0',
    path: '/Bench/CanIf/CanIfInitCfg',
    shortName: 'CanIfInitCfg',
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
    writable: true,
    reason: null,
  };
  const ecucMod = {
    objectId: 'mod-ecuc',
    parentId: 'pkg-0',
    sourceId: 'src-0',
    path: '/Bench/EcuC',
    shortName: 'EcuC',
    kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
    definitionId: '/AUTOSAR/EcucDefs/EcuC',
    writable: true,
    reason: null,
  };
  const pduCol = {
    objectId: 'ecuc-pdus',
    parentId: 'mod-ecuc',
    sourceId: 'src-0',
    path: '/Bench/EcuC/EcucPduCollection',
    shortName: 'EcucPduCollection',
    kind: 'ECUC-CONTAINER-VALUE',
    definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection',
    writable: true,
    reason: null,
  };
  objects.push(comMod, comCfg, canIfMod, canIfInit, ecucMod, pduCol);

  const makeIntField = (fieldId, objectId, defId, lexeme) => ({
    fieldId,
    objectId,
    definitionId: defId,
    description: null,
    elementKind: 'ECUC-INTEGER-PARAM-DEF',
    kind: 'integer',
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    unit: null,
    minimum: '0',
    maximum: '65535',
    enumeration: [],
    defaultValue: null,
    defaultOrigin: null,
    referenceDestinations: [],
    writable: true,
    reason: null,
    linkedEdit: null,
    current: { state: 'explicit', value: { kind: 'integer', lexeme } },
    reference: null,
  });

  const makeRefField = (fieldId, objectId, defId, targetId, rawPath) => {
    references.push({
      objectId,
      fieldId,
      rawPath,
      dest: 'ECUC-CONTAINER-VALUE',
      targetId,
      reason: null,
    });
    return {
      fieldId,
      objectId,
      definitionId: defId,
      description: null,
      elementKind: 'ECUC-REFERENCE-DEF',
      kind: 'reference',
      lowerMultiplicity: 1,
      upperMultiplicity: 1,
      unit: null,
      minimum: null,
      maximum: null,
      enumeration: [],
      defaultValue: null,
      defaultOrigin: null,
      referenceDestinations: ['ECUC-CONTAINER-VALUE'],
      writable: true,
      reason: null,
      linkedEdit: null,
      current: { state: 'absent' },
      reference: {
        state: 'explicit',
        rawPath,
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: targetId },
      },
    };
  };

  for (let i = 0; i < 120; i++) {
    const isTx = i % 2 === 0;
    const pduId = `pdu-${i}`;
    const pduPath = `/Bench/EcuC/EcucPduCollection/Pdu_${i}`;
    objects.push({
      objectId: pduId,
      parentId: pduCol.objectId,
      sourceId: 'src-0',
      path: pduPath,
      shortName: `Pdu_${i}`,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    });
    fields.push(
      makeIntField(
        `f-pdulen-${i}`,
        pduId,
        '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/PduLength',
        '8',
      ),
    );

    const canIfId = `canif-pdu-${i}`;
    objects.push({
      objectId: canIfId,
      parentId: canIfInit.objectId,
      sourceId: 'src-0',
      path: `/Bench/CanIf/CanIfInitCfg/CanIfPdu_${i}`,
      shortName: `CanIfPdu_${i}`,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: isTx
        ? '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg'
        : '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg',
      writable: true,
      reason: null,
    });
    fields.push(
      makeIntField(
        `f-canid-${i}`,
        canIfId,
        isTx
          ? '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId'
          : '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanId',
        String(0x100 + i),
      ),
      makeRefField(
        `f-canifref-${i}`,
        canIfId,
        isTx
          ? '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef'
          : '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduRef',
        pduId,
        pduPath,
      ),
    );

    const comPduId = `com-pdu-${i}`;
    objects.push({
      objectId: comPduId,
      parentId: comCfg.objectId,
      sourceId: 'src-0',
      path: `/Bench/Com/ComConfig/ComIPdu_${i}`,
      shortName: `ComIPdu_${i}`,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu',
      writable: true,
      reason: null,
    });
    fields.push(
      makeRefField(
        `f-compduref-${i}`,
        comPduId,
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComPduIdRef',
        pduId,
        pduPath,
      ),
    );

    for (let s = 0; s < 4; s++) {
      const sigId = `com-sig-${i}-${s}`;
      const sigName = `PT_TxSig_${String(i).padStart(3, '0')}_${s}`;
      const sigPath = `/Bench/Com/ComConfig/${sigName}`;
      objects.push({
        objectId: sigId,
        parentId: comCfg.objectId,
        sourceId: 'src-0',
        path: sigPath,
        shortName: sigName,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
        writable: true,
        reason: null,
      });
      fields.push(
        makeIntField(
          `f-bitpos-${i}-${s}`,
          sigId,
          '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
          String(s * 16),
        ),
        makeIntField(
          `f-bitsize-${i}-${s}`,
          sigId,
          '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitSize',
          '16',
        ),
        makeRefField(
          `f-pdusigref-${i}-${s}`,
          comPduId,
          '/AUTOSAR/EcucDefs/Com/ComConfig/ComIPdu/ComIPduSignalRef',
          sigId,
          sigPath,
        ),
      );
    }
  }

  for (let i = 0; i < 15000; i++) {
    objects.push({
      objectId: `preserved-${i}`,
      parentId: 'pkg-0',
      sourceId: 'src-1',
      path: `/Bench/Preserved_${String(i).padStart(5, '0')}`,
      shortName: `Preserved_${String(i).padStart(5, '0')}`,
      kind: 'IMPLEMENTATION-DATA-TYPE',
      definitionId: null,
      writable: false,
      reason: null,
    });
  }

  return {
    projection: {
      workspaceEpoch: 'bench-epoch',
      inputFingerprint: 'bench-epoch:0',
      definitionFingerprint: 'bench-defs',
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'bench' },
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      projectPath: null,
      sources: [
        { sourceId: 'src-0', path: '/bench/ecuc.arxml', readonly: false, sha256: 'a' },
        { sourceId: 'src-1', path: '/bench/preserved.arxml', readonly: false, sha256: 'b' },
      ],
      objects,
      fields,
      references,
      referenceCandidates: [],
      instanceDefinitions: [],
      extensionDefinitions: [],
      diagnostics: [],
      validation: [],
      capabilities: [
        { action: 'prepare-change', available: true, reason: null },
        { action: 'save', available: true, reason: null },
      ],
      acceptedExtensionDefinitions: [],
      dirty: false,
    },
    integrationInspection: null,
  };
}

function loadBundle() {
  const bundlePath = process.env.AUTRA_BENCH_BUNDLE;
  if (bundlePath) {
    return JSON.parse(readFileSync(bundlePath, 'utf8'));
  }
  return buildSyntheticBundle();
}

function wrap(node) {
  return createElement(TooltipProvider, null, node);
}

beforeEach(() => {
  previewLanguage('en');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    media: '',
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  }));
});

afterEach(() => {
  cleanup();
  previewLanguage('system');
  vi.unstubAllGlobals();
});

test('large-project UI responsiveness benchmark', () => {
  const bundle = loadBundle();
  const { projection, integrationInspection } = bundle;
  const metrics = {
    source: process.env.AUTRA_BENCH_BUNDLE ? 'rust_projection' : 'synthetic',
    objects: projection.objects.length,
    fields: projection.fields.length,
    references: projection.references.length,
    referenceCandidates: projection.referenceCandidates?.length ?? 0,
    instanceDefinitions: projection.instanceDefinitions?.length ?? 0,
  };

  // 1. Store baseline ingestion (projectionBaseline / savedValues)
  const baseline = measure(() => reduceWorkbench(initialDomains(), { projection }));
  metrics.projectionBaselineMs = baseline.ms;
  const savedValues = baseline.result.project.savedValues;

  const sampleSignal =
    projection.objects.find((obj) => obj.definitionId?.endsWith('/ComSignal')) ??
    projection.objects.find((obj) => obj.kind === 'ECUC-CONTAINER-VALUE') ??
    projection.objects[0];
  const sampleField =
    projection.fields.find((f) => f.objectId === sampleSignal.objectId && f.writable) ??
    projection.fields.find((f) => f.writable);

  const makeCtrl = (overrides = {}) =>
    withCommands(
      mockController({
        workspace: mockWorkspace({ name: 'VehicleBench', integrationCandidate: true }),
        projection,
        integrationInspection,
        savedValues,
        treeVisible: true,
        activeObjectId: sampleSignal.objectId,
        objectSelection: [sampleSignal.objectId],
        activeFieldId: sampleField?.fieldId ?? null,
        ...overrides,
      }),
    );

  // 2. ProjectTree initial mount + filter typing + clear + off-screen keyboard End
  const baseCtrl = makeCtrl();
  const treeInit = measure(() =>
    render(wrap(createElement(ProjectTree, { controller: baseCtrl }))),
  );
  metrics.treeInitialRenderMs = treeInit.ms;
  const treeView = treeInit.result;

  const filterMatchQuery = sampleSignal.shortName;
  const treeFilterMatch = measure(() =>
    treeView.rerender(
      wrap(createElement(ProjectTree, { controller: makeCtrl({ treeFilter: filterMatchQuery }) })),
    ),
  );
  metrics.treeFilterMatchMs = treeFilterMatch.ms;

  const treeFilterNoMatch = measure(() =>
    treeView.rerender(
      wrap(createElement(ProjectTree, { controller: makeCtrl({ treeFilter: 'zzzzz_no_match' }) })),
    ),
  );
  metrics.treeFilterNoMatchMs = treeFilterNoMatch.ms;

  const typingSteps = ['P', 'PT', 'PT_', 'PT_T', 'PT_Tx', 'PT_TxS', 'PT_TxSi', 'PT_TxSig'];
  const typingSeq = measure(() => {
    for (const q of typingSteps) {
      treeView.rerender(
        wrap(createElement(ProjectTree, { controller: makeCtrl({ treeFilter: q }) })),
      );
    }
  });
  metrics.treeFilterTyping8CharsMs = typingSeq.ms;

  const treeFilterClear = measure(() =>
    treeView.rerender(
      wrap(createElement(ProjectTree, { controller: makeCtrl({ treeFilter: '' }) })),
    ),
  );
  metrics.treeFilterClearMs = treeFilterClear.ms;

  // Off-screen keyboard navigation (End key jumps to last logical row across 16k rows)
  const firstItem = treeView.getAllByRole('treeitem')[0];
  act(() => firstItem.focus());
  const keyboardEnd = measure(() => {
    fireEvent.keyDown(firstItem, { key: 'End' });
  });
  metrics.treeKeyboardEndMs = keyboardEnd.ms;
  treeView.unmount();

  // 3. Domain views cold mount & round-trip view switching
  const archMount = measure(() =>
    render(wrap(createElement(ArchitectureCanvas, { controller: makeCtrl() }))),
  );
  metrics.viewArchitectureMountMs = archMount.ms;
  archMount.result.unmount();

  const commMount = measure(() =>
    render(wrap(createElement(CommunicationView, { controller: makeCtrl() }))),
  );
  metrics.viewCommunicationMountMs = commMount.ms;
  commMount.result.unmount();

  const diagMount = measure(() =>
    render(wrap(createElement(DiagnosticsView, { controller: makeCtrl() }))),
  );
  metrics.viewDiagnosticsMountMs = diagMount.ms;
  diagMount.result.unmount();

  const schedMount = measure(() =>
    render(wrap(createElement(SchedulingView, { controller: makeCtrl() }))),
  );
  metrics.viewSchedulingMountMs = schedMount.ms;
  schedMount.result.unmount();

  const cfgMount = measure(() =>
    render(wrap(createElement(ConfigurationDocument, { controller: makeCtrl() }))),
  );
  metrics.viewConfigurationObjectMs = cfgMount.ms;

  // Switch ConfigurationDocument -> "All objects" tab (ObjectEditor)
  const allObjectsTab = cfgMount.result.getByRole('tab', { name: /All objects/i });
  const allObjectsSwitch = measure(() => {
    fireEvent.click(allObjectsTab);
  });
  metrics.viewConfigurationAllObjectsMs = allObjectsSwitch.ms;
  cfgMount.result.unmount();

  // Round-trip view switch: Arch -> Comm -> Diag -> Sched -> Config -> Arch (2nd pass)
  const roundTrip = measure(() => {
    const v1 = render(wrap(createElement(ArchitectureCanvas, { controller: makeCtrl() })));
    v1.unmount();
    const v2 = render(wrap(createElement(CommunicationView, { controller: makeCtrl() })));
    v2.unmount();
    const v3 = render(wrap(createElement(DiagnosticsView, { controller: makeCtrl() })));
    v3.unmount();
    const v4 = render(wrap(createElement(SchedulingView, { controller: makeCtrl() })));
    v4.unmount();
    const v5 = render(wrap(createElement(ConfigurationDocument, { controller: makeCtrl() })));
    v5.unmount();
    const v6 = render(wrap(createElement(ArchitectureCanvas, { controller: makeCtrl() })));
    v6.unmount();
  });
  metrics.viewRoundtripSwitchMs = roundTrip.ms;

  // 4. ObjectInspector + ContainerView + ProjectTree combined edit staging
  const combinedCtrl = makeCtrl();
  const combined = render(
    wrap(
      createElement(
        'div',
        null,
        createElement(ProjectTree, { controller: combinedCtrl }),
        createElement(ConfigurationDocument, { controller: combinedCtrl }),
        createElement(ObjectInspector, { controller: combinedCtrl }),
      ),
    ),
  );

  const stageChangeMs = measure(() => {
    const stagedCtrl = makeCtrl({
      changes: sampleField
        ? [
            {
              op: 'set-value',
              changeId: sampleField.fieldId,
              field: { kind: 'existing', fieldId: sampleField.fieldId },
              expected: sampleField.current,
              value: { state: 'explicit', value: { kind: 'integer', lexeme: '12' } },
            },
          ]
        : [],
    });
    combined.rerender(
      wrap(
        createElement(
          'div',
          null,
          createElement(ProjectTree, { controller: stagedCtrl }),
          createElement(ConfigurationDocument, { controller: stagedCtrl }),
          createElement(ObjectInspector, { controller: stagedCtrl }),
        ),
      ),
    );
  });
  metrics.stageEditRerenderMs = stageChangeMs.ms;
  combined.unmount();

  // 5. Quick Open index build + fuzzy filter
  const qoBuild = measure(() =>
    buildQuickOpenItems(projection, integrationInspection, [], savedValues),
  );
  metrics.quickOpenBuildMs = qoBuild.ms;
  const qoFilter = measure(() => filterQuickOpenItems(qoBuild.result, 'PT_TxSig_039'));
  metrics.quickOpenFilterMs = qoFilter.ms;

  console.log(`AUTRA_UI_BENCH_JSON:${JSON.stringify(metrics)}`);
  expect(metrics.objects).toBeGreaterThanOrEqual(15000);
});
