// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { previewLanguage } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { ProjectTree } from '../src/features/project/ProjectTree';
import { ObjectEditor } from '../src/features/editing/ObjectEditor';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { SelectField } from '../src/shared/ui/SelectField';
import { groupedObjectTree, objectMarks } from '../src/features/project/projectGroups';
import {
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildSchedulingModel,
  creationExistingTargets,
  fieldReferenceCandidates,
  indexProjection,
  parentInstanceDefinitionOptions,
  resolveCreationTemplate,
} from '../src/features/views/model';
import { mockController, mockProjection, mockWorkspace } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

const wrap = (node) => createElement(TooltipProvider, null, node);

beforeEach(() => {
  previewLanguage('en');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  previewLanguage('system');
  vi.unstubAllGlobals();
});

function buildLargeHierarchyProjection(leafCount = 1200) {
  const objects = [
    {
      objectId: 'pkg-root',
      parentId: null,
      sourceId: 'src-0',
      path: '/Large',
      shortName: 'Large',
      kind: 'AR-PACKAGE',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'mod-com',
      parentId: 'pkg-root',
      sourceId: 'src-0',
      path: '/Large/Com',
      shortName: 'Com',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/Com',
      writable: true,
      reason: null,
    },
    {
      objectId: 'com-cfg',
      parentId: 'mod-com',
      sourceId: 'src-0',
      path: '/Large/Com/ComConfig',
      shortName: 'ComConfig',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig',
      writable: true,
      reason: null,
    },
  ];
  const fields = [];
  for (let i = 0; i < leafCount; i += 1) {
    const id = `sig-${String(i).padStart(4, '0')}`;
    const shortName = `VehicleSig_${String(i).padStart(4, '0')}`;
    objects.push({
      objectId: id,
      parentId: 'com-cfg',
      sourceId: 'src-0',
      path: `/Large/Com/ComConfig/${shortName}`,
      shortName,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
      writable: true,
      reason: null,
    });
    if (i === leafCount - 1) {
      fields.push({
        fieldId: `field-tail`,
        objectId: id,
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComSignalInitValue',
        description: null,
        elementKind: 'ECUC-INTEGER-PARAM-DEF',
        kind: 'integer',
        lowerMultiplicity: 0,
        upperMultiplicity: 1,
        unit: null,
        minimum: null,
        maximum: null,
        enumeration: [],
        defaultValue: null,
        defaultOrigin: null,
        referenceDestinations: [],
        writable: true,
        reason: null,
        linkedEdit: null,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '987654' } },
        reference: null,
      });
    }
  }
  return mockProjection({
    sources: [{ sourceId: 'src-0', path: '/large/com.arxml', readonly: false, sha256: 'a' }],
    objects,
    fields,
  });
}

test('ProjectTree virtualizes 1,200+ objects, preserves ARIA + off-screen keyboard nav, and filters accurately', () => {
  const projection = buildLargeHierarchyProjection(1200);
  const ctrl = (overrides = {}) =>
    withCommands(
      mockController({
        workspace: mockWorkspace({ name: 'LargeEcu' }),
        projection,
        treeVisible: true,
        activeObjectId: 'mod-com',
        objectSelection: ['mod-com'],
        ...overrides,
      }),
    );

  const view = render(wrap(createElement(ProjectTree, { controller: ctrl() })));

  // Virtualization keeps mounted treeitem count bounded well below total logical rows (1203).
  const mountedBefore = view.getAllByRole('treeitem');
  expect(mountedBefore.length).toBeLessThan(80);
  expect(mountedBefore[0].getAttribute('aria-level')).toBe('1');
  expect(mountedBefore[0].getAttribute('aria-expanded')).toBe('true');

  // Off-screen keyboard navigation: End jumps across >1,200 rows to the last logical treeitem.
  const firstRow = mountedBefore[0];
  act(() => firstRow.focus());
  fireEvent.keyDown(firstRow, { key: 'End' });

  const lastRow = view.getByRole('treeitem', { name: 'VehicleSig_1199' });
  expect(lastRow.dataset.treeKey).toBe('sig-1199');
  expect(lastRow.getAttribute('aria-level')).toBe('4');
  expect(lastRow.getAttribute('aria-posinset')).toBe('1200');
  expect(lastRow.getAttribute('aria-setsize')).toBe('1200');
  expect(document.activeElement).toBe(lastRow);

  // ArrowUp moves to the previous off-screen row; ArrowLeft jumps to parent container (ComConfig).
  fireEvent.keyDown(lastRow, { key: 'ArrowUp' });
  const prevRow = view.getByRole('treeitem', { name: 'VehicleSig_1198' });
  expect(document.activeElement).toBe(prevRow);

  fireEvent.keyDown(prevRow, { key: 'ArrowLeft' });
  const comCfgRow = view.getByRole('treeitem', { name: 'ComConfig' });
  expect(document.activeElement).toBe(comCfgRow);
  expect(comCfgRow.getAttribute('aria-expanded')).toBe('true');

  // ArrowLeft on an expanded parent collapses it; ArrowRight re-expands it; ArrowRight again enters first child.
  fireEvent.keyDown(comCfgRow, { key: 'ArrowLeft' });
  expect(comCfgRow.getAttribute('aria-expanded')).toBe('false');
  fireEvent.keyDown(comCfgRow, { key: 'ArrowRight' });
  expect(comCfgRow.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(comCfgRow, { key: 'ArrowRight' });
  expect(document.activeElement?.getAttribute('data-tree-key')).toBe('sig-0000');

  // Home returns to the very first row.
  fireEvent.keyDown(document.activeElement, { key: 'Home' });
  expect(document.activeElement?.getAttribute('data-tree-key')).toBe('group:modules');

  // Filtering by a field value on the last off-screen leaf expands ancestors and shows only the matching branch.
  view.rerender(wrap(createElement(ProjectTree, { controller: ctrl({ treeFilter: '987654' }) })));
  const filteredRows = view.getAllByRole('treeitem');
  expect(filteredRows.map((row) => row.dataset.treeKey)).toEqual([
    'group:modules',
    'mod-com',
    'com-cfg',
    'sig-1199',
  ]);
  expect(filteredRows[3].getAttribute('aria-posinset')).toBe('1');
  expect(filteredRows[3].getAttribute('aria-setsize')).toBe('1');

  // Clearing filter restores the full virtualized tree.
  view.rerender(wrap(createElement(ProjectTree, { controller: ctrl({ treeFilter: '' }) })));
  expect(view.getAllByRole('treeitem').length).toBeGreaterThan(10);
});

test('ObjectEditor virtualizes large object tables and finds off-screen rows via filter', () => {
  const projection = buildLargeHierarchyProjection(300);
  const ctrl = (overrides = {}) =>
    withCommands(
      mockController({
        workspace: mockWorkspace({ name: 'LargeEcu' }),
        projection,
        ...overrides,
      }),
    );

  const view = render(wrap(createElement(ObjectEditor, { controller: ctrl() })));
  const table = view.getByRole('table');
  const rows = within(table).getAllByRole('row');
  // Header + bounded visible rows + bottom spacer (far fewer than 303 logical objects).
  expect(rows.length).toBeLessThan(80);
  expect(view.queryByRole('button', { name: 'VehicleSig_0299' })).toBeNull();

  // Scrolling down reveals the distant off-screen row.
  const scrollWrap = table.closest('.object-table-virtual');
  expect(scrollWrap).not.toBeNull();
  Object.defineProperty(scrollWrap, 'clientHeight', { value: 400, configurable: true });
  scrollWrap.scrollTop = 295 * 40;
  fireEvent.scroll(scrollWrap);
  expect(view.getByRole('button', { name: 'VehicleSig_0299' })).toBeTruthy();

  // Filtering finds off-screen rows immediately regardless of scroll position.
  view.rerender(
    wrap(createElement(ObjectEditor, { controller: ctrl({ objectFilter: 'VehicleSig_0250' }) })),
  );
  expect(view.getByRole('button', { name: 'VehicleSig_0250' })).toBeTruthy();
});

test('CommunicationView virtualizes large frame lists and SelectField lazily mounts its portal', () => {
  const objects = [
    {
      objectId: 'pkg-0',
      parentId: null,
      sourceId: 'src-0',
      path: '/Comm',
      shortName: 'Comm',
      kind: 'AR-PACKAGE',
      definitionId: null,
      writable: true,
      reason: null,
    },
    {
      objectId: 'ecuc-mod',
      parentId: 'pkg-0',
      sourceId: 'src-0',
      path: '/Comm/EcuC',
      shortName: 'EcuC',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/EcuC',
      writable: true,
      reason: null,
    },
    {
      objectId: 'pdu-col',
      parentId: 'ecuc-mod',
      sourceId: 'src-0',
      path: '/Comm/EcuC/EcucPduCollection',
      shortName: 'EcucPduCollection',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-mod',
      parentId: 'pkg-0',
      sourceId: 'src-0',
      path: '/Comm/CanIf',
      shortName: 'CanIf',
      kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
      definitionId: '/AUTOSAR/EcucDefs/CanIf',
      writable: true,
      reason: null,
    },
    {
      objectId: 'canif-init',
      parentId: 'canif-mod',
      sourceId: 'src-0',
      path: '/Comm/CanIf/CanIfInitCfg',
      shortName: 'CanIfInitCfg',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
      writable: true,
      reason: null,
    },
  ];
  const fields = [];
  for (let i = 0; i < 80; i += 1) {
    const pduId = `pdu-${i}`;
    const pduPath = `/Comm/EcuC/EcucPduCollection/Pdu_${String(i).padStart(3, '0')}`;
    objects.push({
      objectId: pduId,
      parentId: 'pdu-col',
      sourceId: 'src-0',
      path: pduPath,
      shortName: `Pdu_${String(i).padStart(3, '0')}`,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
      writable: true,
      reason: null,
    });
    const canIfId = `canif-${i}`;
    objects.push({
      objectId: canIfId,
      parentId: 'canif-init',
      sourceId: 'src-0',
      path: `/Comm/CanIf/CanIfInitCfg/Frame_${String(i).padStart(3, '0')}`,
      shortName: `Frame_${String(i).padStart(3, '0')}`,
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
      writable: true,
      reason: null,
    });
    fields.push(
      {
        fieldId: `f-canid-${i}`,
        objectId: canIfId,
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
        description: null,
        elementKind: 'ECUC-INTEGER-PARAM-DEF',
        kind: 'integer',
        lowerMultiplicity: 1,
        upperMultiplicity: 1,
        unit: null,
        minimum: null,
        maximum: null,
        enumeration: [],
        defaultValue: null,
        defaultOrigin: null,
        referenceDestinations: [],
        writable: true,
        reason: null,
        linkedEdit: null,
        current: { state: 'explicit', value: { kind: 'integer', lexeme: String(0x100 + i) } },
        reference: null,
      },
      {
        fieldId: `f-ref-${i}`,
        objectId: canIfId,
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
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
          rawPath: pduPath,
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: pduId },
        },
      },
    );
  }
  const projection = mockProjection({
    sources: [{ sourceId: 'src-0', path: '/comm.arxml', readonly: false, sha256: 'b' }],
    objects,
    fields,
  });
  const controller = withCommands(
    mockController({ workspace: mockWorkspace({ name: 'CommLarge' }), projection }),
  );

  const view = render(wrap(createElement(CommunicationView, { controller })));
  const frameWrap = view.container.querySelector('.comm-frame-table-wrap');
  expect(frameWrap).not.toBeNull();
  const renderedFrames = frameWrap.querySelectorAll('tbody tr:not(.virtual-spacer-row)');
  // 80 frames should be virtualized to a bounded visible slice.
  expect(renderedFrames.length).toBeGreaterThan(0);
  expect(renderedFrames.length).toBeLessThan(40);
  expect(within(frameWrap).queryByText('Frame_079')).toBeNull();

  // Searching reveals an off-screen frame immediately.
  const searchInput = view.container.querySelector('.comm-search-input');
  expect(searchInput).not.toBeNull();
  fireEvent.change(searchInput, { target: { value: 'Frame_079' } });
  expect(within(frameWrap).getByText('Frame_079')).toBeTruthy();
  view.unmount();

  // SelectField lazy portal: closed trigger renders label without mounting listbox items; opening commits value.
  const onValueChange = vi.fn();
  const selectView = render(
    createElement(SelectField, {
      ariaLabel: 'Frame DLC',
      value: '8',
      options: [
        { value: '8', label: '8 B' },
        { value: '16', label: '16 B' },
        { value: '64', label: '64 B' },
      ],
      onValueChange,
    }),
  );
  const trigger = selectView.getByRole('combobox', { name: 'Frame DLC' });
  expect(trigger.textContent).toContain('8 B');
  expect(document.querySelector('[role="listbox"]')).toBeNull();

  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const opt64 = selectView.getByRole('option', { name: '64 B' });
  fireEvent.click(opt64);
  expect(onValueChange).toHaveBeenCalledWith('64');
});

test('normalized projection metadata helpers and WeakMap view-model caches stay consistent', () => {
  const projection = mockProjection({
    objects: [
      {
        objectId: 'parent-1',
        parentId: null,
        sourceId: 'src-0',
        path: '/Pkg/CanIfInitCfg',
        shortName: 'CanIfInitCfg',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg',
        writable: true,
        reason: null,
      },
      {
        objectId: 'target-pdu',
        parentId: null,
        sourceId: 'src-0',
        path: '/Pkg/Pdu_0',
        shortName: 'Pdu_0',
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
        writable: true,
        reason: null,
      },
    ],
    fields: [
      {
        fieldId: 'ref-field-1',
        objectId: 'parent-1',
        definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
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
        reference: { state: 'absent' },
      },
    ],
    referenceTargetsByDefinition: {
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef': [
        {
          targetId: 'target-pdu',
          path: '/Pkg/Pdu_0',
          shortName: 'Pdu_0',
          dest: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu',
        },
      ],
    },
    definitionTemplates: {
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg': {
        definition: {
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
          elementKind: 'ECUC-PARAM-CONF-CONTAINER-DEF',
          lowerMultiplicity: 0,
          upperMultiplicity: null,
          description: null,
        },
        fields: [],
        children: [],
        referenceOptions: [
          {
            fieldDefinitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
            destinations: ['ECUC-CONTAINER-VALUE'],
            existingTargets: [],
          },
        ],
      },
    },
    parentInstanceDefinitions: {
      'parent-1': ['/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg'],
    },
  });

  // Normalized lookup resolves candidates, parent options, templates, and creation targets.
  const candidates = fieldReferenceCandidates(projection, projection.fields[0]);
  expect(candidates).toHaveLength(1);
  expect(candidates[0].targetId).toBe('target-pdu');

  const options = parentInstanceDefinitionOptions(projection, 'parent-1');
  expect(options).toHaveLength(1);
  expect(options[0].definition.definitionId).toBe(
    '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
  );

  const template = resolveCreationTemplate(
    projection,
    '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg',
    options[0],
  );
  expect(template?.referenceOptions).toHaveLength(1);
  const creationTargets = creationExistingTargets(
    projection,
    template,
    '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
  );
  expect(creationTargets.map((item) => item.targetId)).toEqual(['target-pdu']);

  // WeakMap caches return identical object references across distinct empty-array inputs.
  expect(indexProjection(projection)).toBe(indexProjection(projection));
  const tree = groupedObjectTree(projection.objects);
  expect(groupedObjectTree(projection.objects)).toBe(tree);
  const marksA = objectMarks(tree, {
    objects: projection.objects,
    fields: projection.fields,
    diagnostics: [],
    integrationIssues: [],
    saved: null,
    changes: [],
  });
  const marksB = objectMarks(tree, {
    objects: projection.objects,
    fields: projection.fields,
    diagnostics: [],
    integrationIssues: [],
    saved: null,
    changes: [],
  });
  expect(marksB).toBe(marksA);

  const commA = buildCommunicationModel(projection, null, [], marksA, null);
  const commB = buildCommunicationModel(projection, null, [], marksB, null);
  expect(commB).toBe(commA);
  const diagA = buildDiagnosticsModel(projection, null, []);
  const diagB = buildDiagnosticsModel(projection, null, []);
  expect(diagB).toBe(diagA);
  const schedA = buildSchedulingModel(projection, null, [], commA, diagA);
  const schedB = buildSchedulingModel(projection, null, [], commB, diagB);
  expect(schedB).toBe(schedA);
});
