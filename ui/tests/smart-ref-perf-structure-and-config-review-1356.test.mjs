// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui';
import { ParameterCardList } from '../src/features/editing/ParameterCardList';
import {
  REFERENCE_LIST_INITIAL_LIMIT,
  REFERENCE_LIST_LOAD_STEP,
  SmartReferenceCombobox,
} from '../src/features/editing/SmartReferenceCombobox';
import { StructureEditor } from '../src/features/editing/StructureEditor';
import {
  annotateReferenceCandidates,
  classifyReferenceState,
} from '../src/features/editing/referenceLookup';
import { expandFixtureMatrix } from './fixtures/ui-states/registry.mjs';
import { auditConfigurationViewAssertions } from './ui-review/configuration-assertions.mjs';

afterEach(() => {
  cleanup();
  previewLanguage('zh-CN');
  document.body.innerHTML = '';
});

function withProviders(node) {
  return createElement(TooltipProvider, null, node);
}

function makeLargeReferenceProjection(count = 1200) {
  const defPdu = '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu';
  const defTx = '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg';
  const defTxRef = `${defTx}/CanIfTxPduRef`;
  const objects = [
    {
      objectId: 'canif-tx-0',
      parentId: 'canif-init',
      sourceId: 'src-ecuc',
      path: '/Configuration/CanIf/CanIfInitCfg/TxPdu0',
      shortName: 'TxPdu0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: defTx,
      writable: true,
      reason: null,
    },
    {
      objectId: 'pdu-0001',
      parentId: 'ecuc-bus-a',
      sourceId: 'src-ecuc',
      path: '/Configuration/EcuC/BusA/SharedPdu',
      shortName: 'SharedPdu',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: defPdu,
      writable: true,
      reason: null,
    },
    {
      objectId: 'pdu-0002',
      parentId: 'ecuc-bus-b',
      sourceId: 'src-ecuc',
      path: '/Configuration/EcuC/BusB/SharedPdu',
      shortName: 'SharedPdu',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: defPdu,
      writable: true,
      reason: null,
    },
    {
      objectId: 'pdu-0650',
      parentId: 'ecuc-bus-a',
      sourceId: 'src-ecuc',
      path: '/Configuration/EcuC/BusA/EcucPdu_0650',
      shortName: 'EcucPdu_0650',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: defPdu,
      writable: true,
      reason: null,
    },
  ];
  const targets = [
    {
      targetId: 'pdu-0001',
      path: '/Configuration/EcuC/BusA/SharedPdu',
      shortName: 'SharedPdu',
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: defPdu,
    },
    {
      targetId: 'pdu-0002',
      path: '/Configuration/EcuC/BusB/SharedPdu',
      shortName: 'SharedPdu',
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: defPdu,
    },
  ];
  for (let i = 3; i <= count; i += 1) {
    const padded = String(i).padStart(4, '0');
    const id = `pdu-${padded}`;
    targets.push({
      targetId: id,
      path: `/Configuration/EcuC/BusA/EcucPdu_${padded}`,
      shortName: `EcucPdu_${padded}`,
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: defPdu,
    });
  }
  const fields = [
    {
      fieldId: 'f-pdu-0650-len',
      objectId: 'pdu-0650',
      definitionId: `${defPdu}/PduLength`,
      elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
      kind: 'integer',
      lowerMultiplicity: 1,
      upperMultiplicity: 1,
      unit: 'bytes',
      minimum: '0',
      maximum: '64',
      enumeration: [],
      defaultValue: null,
      defaultOrigin: null,
      referenceDestinations: [],
      description: null,
      writable: true,
      reason: null,
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '64' } },
      reference: null,
      linkedEdit: null,
      provenance: { kind: 'userExplicit' },
    },
    {
      fieldId: 'f-tx-ref',
      objectId: 'canif-tx-0',
      definitionId: defTxRef,
      elementKind: 'ECUC-REFERENCE-VALUE',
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
      description: null,
      writable: true,
      reason: null,
      current: { state: 'absent' },
      reference: {
        state: 'explicit',
        rawPath: '/Configuration/EcuC/BusA/EcucPdu_0650',
        dest: 'ECUC-CONTAINER-VALUE',
        target: { kind: 'existing', objectId: 'pdu-0650' },
      },
      linkedEdit: null,
      provenance: { kind: 'userExplicit' },
    },
  ];
  const projection = {
    workspaceEpoch: 'epoch-1356',
    inputFingerprint: '1:0',
    definitionFingerprint: 'defs-1356',
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/workspace/demo/Large.autra',
    sources: [
      {
        sourceId: 'src-ecuc',
        path: '/workspace/demo/ecuc.arxml',
        role: 'ecuc',
        readonly: false,
        sha256: 'sha-1',
      },
    ],
    objects,
    fields,
    references: [
      {
        fieldId: 'f-tx-ref',
        objectId: 'canif-tx-0',
        rawPath: '/Configuration/EcuC/BusA/EcucPdu_0650',
        dest: 'ECUC-CONTAINER-VALUE',
        targetId: 'pdu-0650',
        reason: null,
      },
    ],
    diagnostics: [],
    validation: [],
    issues: [],
    capabilities: [],
    extensionDefinitions: [],
    acceptedExtensionDefinitions: [],
    dirty: false,
    referenceTargetsByDefinition: {
      [defTxRef]: targets,
    },
  };
  return { projection, targets, field: fields[1] };
}

describe('SmartReferenceCombobox large candidate set windowing (#1356)', () => {
  test('caps initial mounted [cmdk-item] count for 1,200 candidates while preserving exact match count, pinned selection + Peek, search, keyboard navigation, and show-more', () => {
    const { projection, targets, field } = makeLargeReferenceProjection(1200);
    const onSelectCandidate = vi.fn();
    const onRemoveReference = vi.fn();
    const onSelectObject = vi.fn();

    render(
      withProviders(
        createElement(SmartReferenceCombobox, {
          projection,
          changes: [],
          field,
          reference: field.reference,
          candidates: targets,
          name: 'CanIfTxPduRef',
          id: 'combo-large',
          invalid: false,
          onSelectCandidate,
          onRemoveReference,
          onSelectObject,
        }),
      ),
    );

    const trigger = document.querySelector('button.ref-combo-trigger[data-field-id="f-tx-ref"]');
    expect(trigger).not.toBeNull();
    fireEvent.click(trigger);

    const popover = document.querySelector('[data-testid="ref-combo-popover-f-tx-ref"]');
    expect(popover).not.toBeNull();

    // 1. Mounted [cmdk-item] count is strictly capped at REFERENCE_LIST_INITIAL_LIMIT (100), not 1,200
    const initialItems = popover.querySelectorAll('[cmdk-item]');
    expect(initialItems.length).toBe(REFERENCE_LIST_INITIAL_LIMIT);
    expect(initialItems.length).toBeLessThanOrEqual(100);

    // 2. Match count reports accurate 1200 / 1200 total, not truncated 100 / 1200
    expect(within(popover).getByTestId('ref-combo-count').textContent).toBe('1200 / 1200');

    // 3. Selected target (index 650) is kept visible & highlighted with live inline Peek
    const currentItem = popover.querySelector('[cmdk-item][data-current-selection="true"]');
    expect(currentItem).not.toBeNull();
    expect(currentItem.getAttribute('data-target-id')).toBe('pdu-0650');
    expect(currentItem.getAttribute('data-selected')).toBe('true');
    const inlinePeek = within(popover).getByTestId('ref-combo-inline-peek');
    expect(inlinePeek.textContent).toContain('EcucPdu_0650');
    expect(inlinePeek.textContent).toContain('64 bytes');

    // 4. Truncation bar & Show more button expand rendered window cleanly
    const windowBar = within(popover).getByTestId('ref-combo-window-bar');
    expect(windowBar.textContent).toContain('100');
    expect(windowBar.textContent).toContain('1200');
    const showMoreBtn = within(popover).getByTestId('ref-combo-show-more-btn');
    fireEvent.click(showMoreBtn);
    expect(popover.querySelectorAll('[cmdk-item]').length).toBe(
      REFERENCE_LIST_INITIAL_LIMIT + REFERENCE_LIST_LOAD_STEP,
    );
    expect(document.activeElement).toBe(popover.querySelector('.ref-combo-search-input'));

    // 5. Typing a search query resets the window cap and keeps exact match count
    const input = popover.querySelector('.ref-combo-search-input');
    fireEvent.change(input, { target: { value: 'EcucPdu_11' } });
    // EcucPdu_1100..EcucPdu_1199 -> 100 exact matches (+ possible fuzzy matches if any; strictly >= 100)
    const countAfterQuery = within(popover).getByTestId('ref-combo-count').textContent;
    const matchedTotal = Number.parseInt(countAfterQuery.split('/')[0].trim(), 10);
    expect(matchedTotal).toBeGreaterThanOrEqual(100);
    expect(popover.querySelectorAll('[cmdk-item]').length).toBeLessThanOrEqual(
      REFERENCE_LIST_INITIAL_LIMIT,
    );

    // 6. Narrowing to a unique deep candidate (EcucPdu_1188) hides truncation bar and selects via Enter
    fireEvent.change(input, { target: { value: 'EcucPdu_1188' } });
    expect(within(popover).getByTestId('ref-combo-count').textContent).toBe('1 / 1200');
    expect(popover.querySelector('[data-testid="ref-combo-window-bar"]')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelectCandidate).toHaveBeenCalledTimes(1);
    expect(onSelectCandidate.mock.calls[0][0]).toMatchObject({
      targetId: 'pdu-1188',
      shortName: 'EcucPdu_1188',
      dest: 'ECUC-CONTAINER-VALUE',
    });
  });

  test('ArrowDown at the bottom of a truncated window expands and highlights the next candidate', () => {
    const { projection, targets, field } = makeLargeReferenceProjection(25);
    const onSelectCandidate = vi.fn();

    render(
      withProviders(
        createElement(SmartReferenceCombobox, {
          projection,
          changes: [],
          field,
          reference: { state: 'absent' },
          candidates: targets,
          name: 'CanIfTxPduRef',
          id: 'combo-kbd-expand',
          invalid: false,
          initialRenderLimit: 4,
          onSelectCandidate,
          onRemoveReference: vi.fn(),
          onSelectObject: vi.fn(),
        }),
      ),
    );

    fireEvent.click(document.querySelector('button.ref-combo-trigger'));
    const popover = document.querySelector('[data-testid="ref-combo-popover-f-tx-ref"]');
    expect(popover.querySelectorAll('[cmdk-item]').length).toBe(4);
    const input = popover.querySelector('.ref-combo-search-input');

    // Navigate to item 4 (index 3), then one more ArrowDown to expand window to item 5 (index 4)
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(
      popover.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-target-id'),
    ).toBe('pdu-0004');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(popover.querySelectorAll('[cmdk-item]').length).toBe(25);
    expect(
      popover.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-target-id'),
    ).toBe('pdu-0005');

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelectCandidate).toHaveBeenCalledTimes(1);
    expect(onSelectCandidate.mock.calls[0][0].targetId).toBe('pdu-0005');
  });
});

describe('SmartReferenceCombobox busy remove button disabledReason (#1356)', () => {
  test.each([
    ['zh-CN', '正在应用配置变更…', '未应用'],
    ['en', 'Applying configuration changes…', 'Unapplied'],
  ])(
    'passes authentic busy reason in %s via ParameterCardList and never shows unapplied copy',
    (lang, busyText, forbiddenText) => {
      previewLanguage(lang);
      const { projection } = makeLargeReferenceProjection(10);
      const controller = {
        projection,
        changes: [],
        busy: busyText,
        activeFieldId: 'f-tx-ref',
        fieldErrors: {},
        actionReason: () => busyText,
        setActiveFieldId: vi.fn(),
        stageChange: vi.fn(),
        discardChanges: vi.fn(),
        applyFieldChange: vi.fn(),
        selectObject: vi.fn(),
      };

      render(
        withProviders(
          createElement(ParameterCardList, {
            controller,
            objects: [projection.objects[0]],
          }),
        ),
      );

      const trigger = document.querySelector('button.ref-combo-trigger[data-field-id="f-tx-ref"]');
      fireEvent.click(trigger);
      const popover = document.querySelector('[data-testid="ref-combo-popover-f-tx-ref"]');
      const removeBtn = within(popover).getByTestId('ref-combo-remove-btn');
      expect(removeBtn.disabled).toBe(true);

      const reason =
        removeBtn.closest('.disabled-tooltip-wrap')?.getAttribute('data-disabled-reason') ||
        removeBtn.getAttribute('aria-description') ||
        removeBtn.getAttribute('title') ||
        '';
      expect(reason).toBe(busyText);
      expect(reason).not.toContain(forbiddenText);
    },
  );

  test('falls back to localized busyDisabled copy (never unapplied) when busy=true without busyReason', () => {
    const { projection, targets, field } = makeLargeReferenceProjection(5);
    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const view = render(
        withProviders(
          createElement(SmartReferenceCombobox, {
            projection,
            changes: [],
            field,
            reference: field.reference,
            candidates: targets,
            name: 'CanIfTxPduRef',
            id: `combo-busy-${lang}`,
            invalid: false,
            busy: true,
            onSelectCandidate: vi.fn(),
            onRemoveReference: vi.fn(),
            onSelectObject: vi.fn(),
          }),
        ),
      );
      fireEvent.click(document.querySelector('button.ref-combo-trigger'));
      const removeBtn = document.querySelector('[data-testid="ref-combo-remove-btn"]');
      const reason =
        removeBtn.closest('.disabled-tooltip-wrap')?.getAttribute('data-disabled-reason') || '';
      expect(reason).toBe(translate('editor.reference.busyDisabled'));
      expect(reason).not.toBe(translate('editor.container.unapplied'));
      view.unmount();
    }
  });
});

describe('StructureEditor unified searchable reference combobox (#1356)', () => {
  function makeStructureFixture({ blockedReason = null } = {}) {
    const defInit = '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg';
    const defPdu = '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu';
    const defTx = '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg';
    const defTxRef = `${defTx}/CanIfTxPduRef`;
    const parentObj = {
      objectId: 'canif-init',
      parentId: 'mod-canif',
      sourceId: 'src-ecuc',
      path: '/Configuration/CanIf/CanIfInitCfg',
      shortName: 'CanIfInitCfg',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: defInit,
      writable: true,
      reason: null,
    };
    const existingTargets = [
      {
        targetId: 'gpdu-a',
        path: '/Configuration/EcuC/BusA/SharedPdu',
        shortName: 'SharedPdu',
        dest: 'ECUC-CONTAINER-VALUE',
        definitionId: defPdu,
      },
      {
        targetId: 'gpdu-b',
        path: '/Configuration/EcuC/BusB/SharedPdu',
        shortName: 'SharedPdu',
        dest: 'ECUC-CONTAINER-VALUE',
        definitionId: defPdu,
      },
      {
        targetId: 'gpdu-alt',
        path: '/Configuration/EcuC/BusA/TorqueCmdPdu',
        shortName: 'TorqueCmdPdu',
        dest: 'ECUC-CONTAINER-VALUE',
        definitionId: defPdu,
      },
    ];
    const projection = {
      workspaceEpoch: 'epoch-struct',
      inputFingerprint: '1:0',
      definitionFingerprint: 'defs-struct',
      release: 'R24-11',
      profile: 'singlecore-ecu-v1',
      projectPath: '/workspace/demo/Struct.autra',
      sources: [
        {
          sourceId: 'src-ecuc',
          path: '/workspace/demo/ecuc.arxml',
          role: 'ecuc',
          readonly: false,
          sha256: 'sha-s1',
        },
      ],
      objects: [
        parentObj,
        {
          objectId: 'gpdu-a',
          parentId: 'ecuc-a',
          sourceId: 'src-ecuc',
          path: '/Configuration/EcuC/BusA/SharedPdu',
          shortName: 'SharedPdu',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: defPdu,
          writable: true,
          reason: null,
        },
        {
          objectId: 'gpdu-b',
          parentId: 'ecuc-b',
          sourceId: 'src-ecuc',
          path: '/Configuration/EcuC/BusB/SharedPdu',
          shortName: 'SharedPdu',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: defPdu,
          writable: true,
          reason: null,
        },
        {
          objectId: 'gpdu-alt',
          parentId: 'ecuc-a',
          sourceId: 'src-ecuc',
          path: '/Configuration/EcuC/BusA/TorqueCmdPdu',
          shortName: 'TorqueCmdPdu',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: defPdu,
          writable: true,
          reason: null,
        },
      ],
      fields: [],
      references: [],
      diagnostics: [],
      validation: [],
      issues: [],
      capabilities: [],
      extensionDefinitions: [],
      acceptedExtensionDefinitions: [],
      dirty: false,
      parentInstanceDefinitions: {
        'canif-init': [defPdu, defTx],
      },
      definitionTemplates: {
        [defPdu]: {
          definition: {
            definitionId: defPdu,
            elementKind: 'ECUC-PARAM-CONF-CONTAINER-DEF',
            kind: null,
            lowerMultiplicity: 0,
            upperMultiplicity: null,
            unit: null,
            minimum: null,
            maximum: null,
            enumeration: [],
            defaultValue: null,
            description: null,
            writable: true,
            reason: null,
          },
          fields: [],
          children: [],
          referenceOptions: [],
        },
        [defTx]: {
          definition: {
            definitionId: defTx,
            elementKind: 'ECUC-PARAM-CONF-CONTAINER-DEF',
            kind: null,
            lowerMultiplicity: 0,
            upperMultiplicity: null,
            unit: null,
            minimum: null,
            maximum: null,
            enumeration: [],
            defaultValue: null,
            description: null,
            writable: true,
            reason: null,
          },
          fields: [
            {
              definitionId: defTxRef,
              elementKind: 'ECUC-REFERENCE-VALUE',
              kind: 'reference',
              lowerMultiplicity: 1,
              upperMultiplicity: 1,
              unit: null,
              minimum: null,
              maximum: null,
              enumeration: [],
              defaultValue: null,
              description: null,
              writable: true,
              reason: null,
            },
          ],
          children: [],
          referenceOptions: [
            {
              fieldDefinitionId: defTxRef,
              existingTargets,
              createdTargets: [{ definitionId: defPdu, dest: 'ECUC-CONTAINER-VALUE' }],
            },
          ],
        },
      },
    };
    const initialChanges = [
      {
        op: 'create-instance',
        changeId: 'create-pdu-1',
        parent: { kind: 'existing', objectId: 'canif-init' },
        sourceId: 'src-ecuc',
        definitionId: defPdu,
        shortName: 'SharedPdu',
      },
      {
        op: 'create-instance',
        changeId: 'create-tx-1',
        parent: { kind: 'existing', objectId: 'canif-init' },
        sourceId: 'src-ecuc',
        definitionId: defTx,
        shortName: 'NewTxPdu',
      },
    ];
    return { parentObj, projection, initialChanges, defTxRef, blockedReason };
  }

  test('searches, disambiguates, selects pending & existing targets, updates path after rename, clears reference, and respects blocked state', () => {
    const { parentObj, projection, initialChanges, defTxRef } = makeStructureFixture();
    let changes = [...initialChanges];
    const selectObject = vi.fn();

    const makeController = (blockedReason = null) => ({
      projection,
      changes,
      busy: blockedReason,
      actionReason: (action) => (action === 'prepare-change' ? blockedReason : null),
      stageChange: vi.fn((next) => {
        const idx = changes.findIndex((c) => c.changeId === next.changeId);
        if (idx >= 0) changes[idx] = next;
        else changes.push(next);
        return true;
      }),
      selectObject,
      requestInspectorFocus: vi.fn(),
    });

    const controller = makeController();
    const view = render(
      withProviders(createElement(StructureEditor, { controller, object: parentObj })),
    );

    // Zero native <select>, unified SmartReferenceCombobox trigger present
    expect(document.querySelectorAll('select').length).toBe(0);
    const trigger = document.querySelector('.structure-editor button.ref-combo-trigger');
    expect(trigger).not.toBeNull();

    // Open combobox -> existing + pending targets with disambiguation prefixes
    fireEvent.click(trigger);
    const popover = document.querySelector('.ref-combo-popover');
    expect(popover).not.toBeNull();
    const items = [...popover.querySelectorAll('[cmdk-item]')];
    expect(items.length).toBe(4); // 3 existing + 1 pending SharedPdu

    const pendingItem = popover.querySelector('[cmdk-item][data-pending-target="true"]');
    expect(pendingItem).not.toBeNull();
    expect(pendingItem.textContent).toContain('SharedPdu');
    expect(pendingItem.textContent).toContain(translate('editor.reference.pendingBadge'));
    // Disambiguation prefixes distinguish BusA/SharedPdu, BusB/SharedPdu, and CanIfInitCfg/SharedPdu
    const sharedItems = items.filter((el) => el.textContent.includes('SharedPdu'));
    expect(
      sharedItems.map((el) => el.querySelector('.ref-combo-item-disambig')?.textContent),
    ).toEqual(['BusA/', 'BusB/', 'CanIfInitCfg/']);

    // Search narrows down to pending target and selecting stages created target ref
    const searchInput = popover.querySelector('.ref-combo-search-input');
    fireEvent.change(searchInput, { target: { value: 'CanIfInitCfg SharedPdu' } });
    expect(popover.querySelectorAll('[cmdk-item]').length).toBe(1);
    fireEvent.click(popover.querySelector('[cmdk-item]'));

    const stagedRef = changes.find(
      (ch) => ch.op === 'set-reference' && ch.field.definitionId === defTxRef,
    );
    expect(stagedRef?.value).toEqual({
      state: 'explicit',
      rawPath: '/Configuration/CanIf/CanIfInitCfg/SharedPdu',
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'created', changeId: 'create-pdu-1' },
    });

    // Re-render with staged pending ref -> trigger shows resolved-pending + pending badge
    view.rerender(
      withProviders(
        createElement(StructureEditor, { controller: makeController(), object: parentObj }),
      ),
    );
    const updatedTrigger = document.querySelector('.structure-editor button.ref-combo-trigger');
    expect(updatedTrigger.getAttribute('data-reference-status')).toBe('resolved-pending');
    expect(updatedTrigger.textContent).toContain(translate('editor.reference.pendingBadge'));

    // Rename the pending target container -> pathStale indicator & updatePath button appear
    changes = changes.map((ch) =>
      ch.changeId === 'create-pdu-1' ? { ...ch, shortName: 'SharedPduRenamed' } : ch,
    );
    view.rerender(
      withProviders(
        createElement(StructureEditor, { controller: makeController(), object: parentObj }),
      ),
    );
    expect(
      document.querySelector('.structure-editor button.ref-combo-trigger')?.textContent,
    ).toContain(translate('editor.reference.pendingPathStale'));
    const updatePathBtn = [...document.querySelectorAll('.structure-editor button')].find((btn) =>
      btn.textContent.includes(translate('editor.structure.updatePath')),
    );
    expect(updatePathBtn).toBeDefined();
    fireEvent.click(updatePathBtn);

    const updatedRef = changes.find(
      (ch) => ch.op === 'set-reference' && ch.field.definitionId === defTxRef,
    );
    expect(updatedRef?.value.rawPath).toBe('/Configuration/CanIf/CanIfInitCfg/SharedPduRenamed');

    // Select an existing target -> ReferenceTargetPeek appears alongside combobox
    view.rerender(
      withProviders(
        createElement(StructureEditor, { controller: makeController(), object: parentObj }),
      ),
    );
    fireEvent.click(document.querySelector('.structure-editor button.ref-combo-trigger'));
    const reopened = document.querySelector('.ref-combo-popover');
    fireEvent.click(reopened.querySelector('[cmdk-item][data-target-id="gpdu-alt"]'));

    view.rerender(
      withProviders(
        createElement(StructureEditor, { controller: makeController(), object: parentObj }),
      ),
    );
    expect(document.querySelector('.structure-editor button.ref-peek-trigger')).not.toBeNull();

    // Remove reference via SmartReferenceCombobox footer button -> stages absent
    fireEvent.click(document.querySelector('.structure-editor button.ref-combo-trigger'));
    fireEvent.click(document.querySelector('[data-testid="ref-combo-remove-btn"]'));
    const clearedRef = changes.find(
      (ch) => ch.op === 'set-reference' && ch.field.definitionId === defTxRef,
    );
    expect(clearedRef?.value).toEqual({ state: 'absent' });

    // Blocked / busy state disables combobox trigger with exact blocked reason
    view.rerender(
      withProviders(
        createElement(StructureEditor, {
          controller: makeController('正在执行生成任务'),
          object: parentObj,
        }),
      ),
    );
    const blockedTrigger = document.querySelector('.structure-editor button.ref-combo-trigger');
    expect(blockedTrigger.disabled).toBe(true);
    expect(blockedTrigger.getAttribute('title')).toBe('正在执行生成任务');
  });

  test('classifyReferenceState stays backward-compatible for created targets when no pending candidate is provided', () => {
    const { projection } = makeStructureFixture();
    const existingOnly = annotateReferenceCandidates([
      {
        targetId: 'gpdu-a',
        path: '/Configuration/EcuC/BusA/SharedPdu',
        shortName: 'SharedPdu',
        dest: 'ECUC-CONTAINER-VALUE',
        definitionId: null,
      },
    ]);
    const ref = {
      state: 'explicit',
      rawPath: '/Configuration/CanIf/CanIfInitCfg/SharedPdu',
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'created', changeId: 'create-pdu-1' },
    };
    expect(classifyReferenceState(ref, projection, existingOnly)).toMatchObject({
      status: 'unresolved',
      reason: 'created-target',
    });

    const withPending = annotateReferenceCandidates([
      {
        targetId: 'created:create-pdu-1',
        path: '/Configuration/CanIf/CanIfInitCfg/SharedPdu',
        shortName: 'SharedPdu',
        dest: 'ECUC-CONTAINER-VALUE',
        definitionId: null,
        pendingCreationId: 'create-pdu-1',
      },
    ]);
    expect(classifyReferenceState(ref, projection, withPending)).toMatchObject({
      status: 'resolved-pending',
      changeId: 'create-pdu-1',
      pathStale: false,
    });
  });
});

describe('Configuration view ui:review coverage & hard geometry assertions (#1356)', () => {
  function mockRect(el, { left, top, right, bottom }) {
    el.getBoundingClientRect = () => ({
      left,
      top,
      right,
      bottom,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
      x: left,
      y: top,
      toJSON: () => ({}),
    });
  }

  test('registers all 3 configuration fixtures across 1080×720 & 1440×900, zh-CN & en, dark & light', () => {
    const scenarios = expandFixtureMatrix({ filter: 'configuration' });
    const fixtureIds = [...new Set(scenarios.map((s) => s.fixture.id))];
    expect(fixtureIds).toEqual([
      'configuration/grouped-cards-provenance-locks',
      'configuration/smart-ref-combobox-large-and-peek',
      'configuration/structure-editor-searchable-ref',
    ]);
    expect(scenarios).toHaveLength(24);
    for (const id of fixtureIds) {
      const matching = scenarios.filter((s) => s.fixture.id === id);
      expect(matching).toHaveLength(8);
      for (const theme of ['dark', 'light']) {
        for (const language of ['zh-CN', 'en']) {
          for (const width of [1080, 1440]) {
            expect(
              matching.some(
                (s) =>
                  s.baseline.theme === theme &&
                  s.baseline.language === language &&
                  s.baseline.viewport.width === width,
              ),
              `${id} ${theme} ${language} ${width}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  test('rejects wrapped badges, truncated field names, clipped 1080×720 popovers, and uncapped candidate lists', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1080 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
    document.body.innerHTML = `
      <div class="configuration-document">
        <div class="parameter-card">
          <span class="param-name" style="text-overflow: ellipsis;">CanIfTxPduLongName</span>
          <span class="autra-badge">DBC 派生</span>
        </div>
      </div>
      <div class="ref-combo-popover">
        <span data-testid="ref-combo-count">50 / 1200</span>
        ${Array.from({ length: 105 }, (_, i) => `<div cmdk-item="" data-idx="${i}">Item ${i}</div>`).join('')}
      </div>
    `;
    mockRect(document.querySelector('.configuration-document'), {
      left: 0,
      top: 0,
      right: 1080,
      bottom: 720,
    });
    mockRect(document.querySelector('.param-name'), { left: 20, top: 20, right: 120, bottom: 40 });
    mockRect(document.querySelector('.autra-badge'), { left: 20, top: 44, right: 90, bottom: 84 });
    mockRect(document.querySelector('.ref-combo-popover'), {
      left: 680,
      top: 300,
      right: 1120,
      bottom: 750,
    });

    const audit = auditConfigurationViewAssertions({
      doc: document,
      win: window,
      fixtureId: 'configuration/smart-ref-combobox-large-and-peek',
    });
    const categories = new Set(audit.violations.map((v) => v.category));
    expect(categories.has('config-badge-wrapped')).toBe(true);
    expect(categories.has('config-field-name-truncated')).toBe(true);
    expect(categories.has('config-popover-viewport-bounds')).toBe(true);
    expect(categories.has('config-combobox-window-cap')).toBe(true);
    expect(categories.has('config-combobox-total-count')).toBe(true);
    expect(categories.has('config-combobox-window-bar-missing')).toBe(true);
    expect(categories.has('config-combobox-peek-missing')).toBe(true);
  });

  test('passes with 0 violations on compliant configuration combobox DOM at 1080×720', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1080 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
    document.body.innerHTML = `
      <header class="menubar">
        <button type="button">文件</button>
      </header>
      <div class="configuration-document">
        <div class="parameter-card">
          <span class="param-name">CanIfTxPduRef</span>
          <span class="autra-badge">DBC 派生</span>
        </div>
      </div>
      <div class="ref-combo-popover">
        <input class="ref-combo-search-input" />
        <span data-testid="ref-combo-count">1200 / 1200</span>
        ${Array.from({ length: 100 }, (_, i) => `<div cmdk-item="" data-idx="${i}">Item ${i}</div>`).join('')}
        <div data-testid="ref-combo-window-bar">
          <button data-testid="ref-combo-show-more-btn">显示更多 (+100)</button>
        </div>
        <aside data-testid="ref-combo-inline-peek">
          <button data-testid="reference-peek-jump">跳转到目标</button>
        </aside>
        <button data-testid="ref-combo-remove-btn">移除引用</button>
      </div>
    `;
    mockRect(document.querySelector('header.menubar button'), {
      left: 12,
      top: 6,
      right: 76,
      bottom: 34,
    });
    mockRect(document.querySelector('.configuration-document'), {
      left: 0,
      top: 0,
      right: 1080,
      bottom: 720,
    });
    mockRect(document.querySelector('.param-name'), { left: 20, top: 20, right: 200, bottom: 40 });
    mockRect(document.querySelector('.autra-badge'), { left: 20, top: 44, right: 90, bottom: 64 });
    mockRect(document.querySelector('.ref-combo-popover'), {
      left: 520,
      top: 180,
      right: 960,
      bottom: 640,
    });
    mockRect(document.querySelector('.ref-combo-search-input'), {
      left: 530,
      top: 190,
      right: 880,
      bottom: 222,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-window-bar"]'), {
      left: 524,
      top: 400,
      right: 956,
      bottom: 430,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-show-more-btn"]'), {
      left: 840,
      top: 404,
      right: 950,
      bottom: 426,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-inline-peek"]'), {
      left: 524,
      top: 432,
      right: 956,
      bottom: 590,
    });
    mockRect(document.querySelector('[data-testid="reference-peek-jump"]'), {
      left: 840,
      top: 560,
      right: 948,
      bottom: 584,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-remove-btn"]'), {
      left: 840,
      top: 604,
      right: 948,
      bottom: 632,
    });

    act(() => {
      const audit = auditConfigurationViewAssertions({
        doc: document,
        win: window,
        fixtureId: 'configuration/smart-ref-combobox-large-and-peek',
      });
      expect(audit.violations).toEqual([]);
    });
  });
});
