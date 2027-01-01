// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createElement, useState } from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { ConfigurationDocument, ContainerView } from '../src/features/editing/ContainerView';
import { ObjectInspector } from '../src/features/editing/ObjectEditor';
import {
  DERIVED_SOURCE_LABEL_KEYS,
  LOCK_REASON_META,
  classifyParameterGroup,
  describeValueProvenance,
  formatSourceRoleHint,
  groupParameterFields,
  isRequiredFieldMissing,
  resolveFieldEditLock,
  resolveObjectEditLock,
} from '../src/features/editing/fieldMetadata';
import { fieldState } from '../src/features/project/projectGroups';
import { initialState, mockWorkspace } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

beforeEach(() => previewLanguage('zh-CN'));
afterEach(() => {
  cleanup();
  previewLanguage('system');
});

const ALL_LOCK_REASONS = [
  'readOnlySourceFile',
  'baseLayerImmutable',
  'publishedInformation',
  'configPhaseRestricted',
  'unsafeXmlContext',
  'unsupportedDefinitionSemantics',
  'layerOperationRequired',
  'unsupportedVariationPoint',
  'unsupportedDefinitionEdition',
  'unknownDefinition',
  'duplicateObjectPath',
  'ruleInventoryFault',
];

const ALL_DERIVED_KINDS = ['dbc', 'ldf', 'ecuExtract', 'linkedGroup'];

function makeObject(objectId, extra = {}) {
  return {
    objectId,
    parentId: null,
    kind: 'ECUC-CONTAINER-VALUE',
    shortName: objectId,
    definitionId: `/AUTOSAR/EcucDefs/CanIf/${objectId}`,
    path: `/Configuration/CanIf/${objectId}`,
    sourceId: 'src-rw',
    writable: true,
    reason: null,
    lock: null,
    ...extra,
  };
}

function makeField(fieldId, extra = {}) {
  return {
    fieldId,
    objectId: 'obj-main',
    definitionId: `/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/${fieldId}`,
    description: null,
    elementKind: 'ECUC-NUMERICAL-PARAM-VALUE',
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
    current: { state: 'explicit', value: { kind: 'integer', lexeme: '10' } },
    reference: null,
    linkedEdit: null,
    provenance: { kind: 'userExplicit' },
    lock: null,
    ...extra,
  };
}

function makeController({
  objects = [makeObject('obj-main')],
  fields = [],
  diagnostics = [],
  sources = [
    {
      sourceId: 'src-rw',
      path: '/workspace/ecu/canif.arxml',
      readonly: false,
      sha256: 'aa',
      roleHint: 'source',
    },
  ],
  ...extra
} = {}) {
  const savedValues = Object.fromEntries(fields.map((item) => [item.fieldId, fieldState(item)]));
  return withCommands({
    ...initialState(),
    projection: {
      workspaceEpoch: 'ep-1323',
      inputFingerprint: 'fp-1323',
      definitionFingerprint: 'def-1323',
      profile: 'singlecore-ecu-v1',
      release: 'R24-11',
      objects,
      fields,
      diagnostics,
      referenceCandidates: [],
      instanceDefinitions: [],
      extensionDefinitions: [],
      validation: [],
      capabilities: [],
      acceptedExtensionDefinitions: [],
      sources,
      references: [],
      dirty: false,
    },
    activeObjectId: objects[0]?.objectId ?? null,
    objectSelection: objects[0] ? [objects[0].objectId] : [],
    savedValues,
    stageChange: vi.fn(),
    applyField: vi.fn(),
    prepareChanges: vi.fn(),
    discardChanges: vi.fn(),
    setActiveFieldId: vi.fn(),
    selectObject: vi.fn(),
    guardContext: vi.fn(),
    setInspectorTab: vi.fn(),
    openDocument: vi.fn(),
    ...extra,
  });
}

describe('fieldMetadata: authoritative provenance, locks, roleHint, and grouping', () => {
  test('covers all 7 ValueProvenance variants, all 4 DerivedSourceKind values, and undefined fallback in zh-CN & en', () => {
    const samples = [
      [{ kind: 'definitionDefault' }, 'definitionDefault', null],
      [
        { kind: 'baseInherited', layer: 'platform-base', file: 'base/canif.arxml' },
        'baseInherited',
        'platform-base',
      ],
      [
        { kind: 'projectOverride', baseValue: { kind: 'integer', lexeme: '250' } },
        'projectOverride',
        '250',
      ],
      [{ kind: 'projectOverride', baseValue: null }, 'projectOverride', null],
      [
        {
          kind: 'variantOverride',
          group: 'DriveMode',
          option: 'Sport',
          baseValue: { kind: 'integer', lexeme: '500' },
        },
        'variantOverride',
        'DriveMode=Sport',
      ],
      [
        { kind: 'variantOverride', group: 'Region', option: 'EU', baseValue: null },
        'variantOverride',
        'Region=EU',
      ],
      [{ kind: 'userExplicit' }, 'userExplicit', null],
      [{ kind: 'unconfirmed' }, 'unconfirmed', null],
      [undefined, 'unknown', null],
    ];

    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      for (const [prov, expectedKind, expectedFragment] of samples) {
        const summary = describeValueProvenance(prov, translate);
        expect(summary.kind).toBe(expectedKind);
        expect(summary.label.length).toBeGreaterThan(0);
        if (expectedFragment) {
          expect(summary.detail).toContain(expectedFragment);
        }
      }
      // Undefined provenance must NEVER be guessed as definitionDefault or userExplicit.
      const unknownSummary = describeValueProvenance(undefined, translate);
      expect(unknownSummary.kind).toBe('unknown');
      expect(unknownSummary.label).not.toBe(translate('editor.provenance.definitionDefault'));
      expect(unknownSummary.label).not.toBe(translate('editor.provenance.userExplicit'));

      for (const sourceKind of ALL_DERIVED_KINDS) {
        expect(DERIVED_SOURCE_LABEL_KEYS[sourceKind]).toBeTruthy();
        const derivedSummary = describeValueProvenance(
          { kind: 'derived', sourceKind, sourceRef: `ref-${sourceKind}` },
          translate,
        );
        expect(derivedSummary.kind).toBe('derived');
        expect(derivedSummary.derivedSourceKind).toBe(sourceKind);
        expect(derivedSummary.label).toBe(translate(DERIVED_SOURCE_LABEL_KEYS[sourceKind]));
        expect(derivedSummary.detail).toContain(`ref-${sourceKind}`);
      }
    }
  });

  test('covers all 12 LockReason values with non-empty localized labels and details in zh-CN & en', () => {
    expect(Object.keys(LOCK_REASON_META).sort()).toEqual([...ALL_LOCK_REASONS].sort());
    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      for (const reason of ALL_LOCK_REASONS) {
        const meta = LOCK_REASON_META[reason];
        const label = translate(meta.labelKey);
        const detail = translate(meta.detailKey);
        expect(label.length, `${lang}:${reason}:label`).toBeGreaterThan(0);
        expect(detail.length, `${lang}:${reason}:detail`).toBeGreaterThan(0);
        expect(label).not.toBe(reason);
      }
    }
  });

  test('resolves three-tier lock scopes and prioritizes field lock over object lock and readonly source', () => {
    const roSource = {
      sourceId: 's-ro',
      path: 'external/mcal/Can_EcucValues.arxml',
      readonly: true,
      sha256: '1',
      roleHint: 'external-mcal',
    };
    const rwSource = {
      sourceId: 's-rw',
      path: 'config/canif.arxml',
      readonly: false,
      sha256: '2',
      roleHint: 'source',
    };

    // 1. Read-only source file
    const roObject = makeObject('o-ro', {
      sourceId: 's-ro',
      writable: false,
      lock: { reason: 'readOnlySourceFile', editableHint: 'external/mcal/Can_EcucValues.arxml' },
    });
    const roField = makeField('f-ro', {
      objectId: 'o-ro',
      writable: false,
      lock: { reason: 'readOnlySourceFile', editableHint: 'external/mcal/Can_EcucValues.arxml' },
    });
    expect(resolveFieldEditLock(roField, roObject, roSource)).toMatchObject({
      scope: 'readOnlyFile',
      reason: 'readOnlySourceFile',
      editableHint: 'external/mcal/Can_EcucValues.arxml',
      sourceRoleHint: 'external-mcal',
    });

    // 2. Locked object (including backend-cloned lock on field)
    const baseObject = makeObject('o-base', {
      writable: false,
      lock: { reason: 'baseLayerImmutable', editableHint: 'project.operations' },
    });
    const inheritedLockField = makeField('f-base', {
      objectId: 'o-base',
      writable: false,
      lock: { reason: 'baseLayerImmutable', editableHint: 'project.operations' },
    });
    expect(resolveFieldEditLock(inheritedLockField, baseObject, rwSource)).toMatchObject({
      scope: 'lockedObject',
      reason: 'baseLayerImmutable',
      editableHint: 'project.operations',
    });

    // 3. Field lock overrides a different object lock
    const fieldOverrideLock = makeField('f-xml', {
      objectId: 'o-base',
      writable: false,
      lock: { reason: 'unsafeXmlContext', editableHint: 'config/canif.arxml#L42' },
    });
    expect(resolveFieldEditLock(fieldOverrideLock, baseObject, rwSource)).toMatchObject({
      scope: 'lockedField',
      reason: 'unsafeXmlContext',
      editableHint: 'config/canif.arxml#L42',
    });

    // 4. Writable object with field-level lock
    const rwObject = makeObject('o-rw', { writable: true, lock: null });
    const pubField = makeField('f-pub', {
      objectId: 'o-rw',
      writable: false,
      lock: { reason: 'publishedInformation', editableHint: null },
    });
    expect(resolveFieldEditLock(pubField, rwObject, rwSource)).toMatchObject({
      scope: 'lockedField',
      reason: 'publishedInformation',
      editableHint: null,
    });

    // 5. Object-level resolution
    expect(resolveObjectEditLock(roObject, roSource)).toMatchObject({
      scope: 'readOnlyFile',
      reason: 'readOnlySourceFile',
    });
    expect(resolveObjectEditLock(baseObject, rwSource)).toMatchObject({
      scope: 'lockedObject',
      reason: 'baseLayerImmutable',
    });
    expect(resolveObjectEditLock(rwObject, rwSource)).toBeNull();
  });

  test('classifyParameterGroup keeps same-value overrides and unconfirmed/unknown fields in core, and keeps read-only illegal items in attention', () => {
    const cleanCtx = {
      errorsCount: 0,
      warningsCount: 0,
      hasRejection: false,
      outOfRange: false,
      hasStaged: false,
    };

    // Same-value override counterexamples: lexeme === defaultValue.lexeme must NEVER go to default.
    for (const provenance of [
      { kind: 'projectOverride', baseValue: { kind: 'integer', lexeme: '500' } },
      {
        kind: 'variantOverride',
        group: 'Trim',
        option: 'Pro',
        baseValue: { kind: 'integer', lexeme: '500' },
      },
      { kind: 'userExplicit' },
    ]) {
      const sameAsDefault = makeField('f-same', {
        defaultValue: { kind: 'integer', lexeme: '500' },
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
        provenance,
      });
      expect(classifyParameterGroup(sameAsDefault, cleanCtx), provenance.kind).toBe('core');
    }

    // Unconfirmed counterexample: even absent with lowerMultiplicity 0 stays in core.
    const unconfirmedAbsent = makeField('f-unconfirmed', {
      lowerMultiplicity: 0,
      current: { state: 'absent' },
      provenance: { kind: 'unconfirmed' },
    });
    expect(classifyParameterGroup(unconfirmedAbsent, cleanCtx)).toBe('core');

    // Legacy omitted provenance with explicit value equal to default stays in core.
    const legacyExplicit = makeField('f-legacy-explicit', {
      lowerMultiplicity: 0,
      defaultValue: { kind: 'integer', lexeme: '5' },
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '5' } },
      provenance: undefined,
    });
    expect(classifyParameterGroup(legacyExplicit, cleanCtx)).toBe('core');

    // Legacy omitted provenance with absent value & reference & lowerMultiplicity === 0 -> core
    // (unknown provenance must never be silently folded into the default group).
    const legacyOptionalAbsent = makeField('f-legacy-opt', {
      lowerMultiplicity: 0,
      defaultValue: null,
      current: { state: 'absent' },
      reference: null,
      provenance: undefined,
    });
    expect(classifyParameterGroup(legacyOptionalAbsent, cleanCtx)).toBe('core');

    // Explicit definitionDefault -> default (unless attention condition triggers).
    const defDefault = makeField('f-def', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      defaultValue: { kind: 'integer', lexeme: '5' },
      provenance: { kind: 'definitionDefault' },
    });
    expect(classifyParameterGroup(defDefault, cleanCtx)).toBe('default');
    expect(classifyParameterGroup(defDefault, { ...cleanCtx, hasStaged: true })).toBe('attention');

    // Required missing (lowerMultiplicity >= 1, absent, non-definitionDefault) -> attention.
    const requiredMissing = makeField('f-req-missing', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: null,
      provenance: { kind: 'unconfirmed' },
    });
    expect(classifyParameterGroup(requiredMissing, cleanCtx)).toBe('attention');

    // Read-only illegal item -> attention (never filtered out).
    const readonlyIllegal = makeField('f-ro-err', {
      writable: false,
      lock: { reason: 'readOnlySourceFile', editableHint: 'mcal.arxml' },
      provenance: { kind: 'definitionDefault' },
    });
    expect(classifyParameterGroup(readonlyIllegal, { ...cleanCtx, errorsCount: 1 })).toBe(
      'attention',
    );
    expect(classifyParameterGroup(readonlyIllegal, { ...cleanCtx, warningsCount: 1 })).toBe(
      'attention',
    );

    const grouped = groupParameterFields(
      [defDefault, requiredMissing, unconfirmedAbsent],
      () => cleanCtx,
    );
    expect(grouped.attention.map((f) => f.fieldId)).toEqual(['f-req-missing']);
    expect(grouped.core.map((f) => f.fieldId)).toEqual(['f-unconfirmed']);
    expect(grouped.default.map((f) => f.fieldId)).toEqual(['f-def']);
  });

  test('formatSourceRoleHint maps known roles cleanly, preserves custom hints verbatim, and resists prototype collisions', () => {
    previewLanguage('zh-CN');
    expect(formatSourceRoleHint('external-mcal', translate)).toBe('外部 MCAL');
    expect(formatSourceRoleHint('vendor-future', translate)).toBe('vendor-future');
    expect(formatSourceRoleHint('', translate)).toBeNull();
    for (const protoKey of ['constructor', 'toString', '__proto__']) {
      expect(formatSourceRoleHint(protoKey, translate)).toBe(protoKey);
    }
    previewLanguage('en');
    expect(formatSourceRoleHint('external-mcal', translate)).toBe('External MCAL');
    expect(formatSourceRoleHint('base', translate)).toBe('Base layer');
    expect(formatSourceRoleHint('vendor-future', translate)).toBe('vendor-future');
    for (const protoKey of ['constructor', 'toString', '__proto__']) {
      expect(formatSourceRoleHint(protoKey, translate)).toBe(protoKey);
    }
  });
});

describe('ContainerView / ParameterCardList: smart grouping, provenance, locks, and interaction', () => {
  test('renders all 7 provenance kinds, 4 derived kinds, same-value overrides in Core, and read-only illegal items in Attention without role=alert spam', () => {
    const roSource = {
      sourceId: 'src-ro',
      path: '/workspace/ecu/external/mcal/Can_EcucValues.arxml',
      readonly: true,
      sha256: 'ro',
      roleHint: 'external-mcal',
    };
    const rwSource = {
      sourceId: 'src-rw',
      path: '/workspace/ecu/canif.arxml',
      readonly: false,
      sha256: 'rw',
      roleHint: 'source',
    };
    const obj = makeObject('obj-main', { sourceId: 'src-rw' });
    const fields = [
      // Read-only illegal item (error diagnostic) -> MUST stay in Attention with full error detail.
      makeField('ReadonlyIllegal', {
        writable: false,
        lock: {
          reason: 'readOnlySourceFile',
          editableHint: 'external/mcal/Can_EcucValues.arxml',
        },
        provenance: { kind: 'baseInherited', layer: 'mcal-base', file: 'Can_EcucValues.arxml' },
      }),
      // Read-only warning item -> MUST stay in Attention.
      makeField('ReadonlyWarn', {
        writable: false,
        lock: { reason: 'publishedInformation', editableHint: null },
        provenance: { kind: 'userExplicit' },
      }),
      // Same-value projectOverride -> MUST be in Core, never Default.
      makeField('SameValueProjectOverride', {
        defaultValue: { kind: 'integer', lexeme: '500' },
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
        provenance: { kind: 'projectOverride', baseValue: { kind: 'integer', lexeme: '250' } },
      }),
      // Same-value variantOverride -> MUST be in Core, never Default.
      makeField('SameValueVariantOverride', {
        defaultValue: { kind: 'integer', lexeme: '10' },
        current: { state: 'explicit', value: { kind: 'integer', lexeme: '10' } },
        provenance: {
          kind: 'variantOverride',
          group: 'Powertrain',
          option: 'EV',
          baseValue: { kind: 'integer', lexeme: '20' },
        },
      }),
      // Derived variants (all 4 kinds) -> Core
      makeField('DerivedDbc', {
        provenance: { kind: 'derived', sourceKind: 'dbc', sourceRef: 'Chassis.dbc#0x120' },
      }),
      makeField('DerivedLdf', {
        provenance: { kind: 'derived', sourceKind: 'ldf', sourceRef: 'DoorLin.ldf#Frame1' },
      }),
      makeField('DerivedExtract', {
        provenance: {
          kind: 'derived',
          sourceKind: 'ecuExtract',
          sourceRef: 'EcuExtract.arxml#/Sys/Sig1',
        },
      }),
      makeField('DerivedLinked', {
        provenance: {
          kind: 'derived',
          sourceKind: 'linkedGroup',
          sourceRef: '/CanIf/SharedCanId',
        },
      }),
      // Unconfirmed -> Core (never Default)
      makeField('UnconfirmedParam', {
        lowerMultiplicity: 0,
        current: { state: 'absent' },
        provenance: { kind: 'unconfirmed' },
      }),
      // Omitted provenance & no defaultValue -> Core with data-provenance="unknown" (never Default)
      makeField('UnknownAbsentParam', {
        lowerMultiplicity: 0,
        defaultValue: null,
        current: { state: 'absent' },
        provenance: undefined,
      }),
      // Definition default -> Default (collapsed initially)
      makeField('DefaultParam', {
        defaultValue: { kind: 'integer', lexeme: '8' },
        current: { state: 'absent' },
        provenance: { kind: 'definitionDefault' },
      }),
    ];

    const c = makeController({
      objects: [obj],
      fields,
      sources: [rwSource, roSource],
      diagnostics: [
        {
          code: 'MCAL_ERR_001',
          severity: 'error',
          scope: 'definition',
          objectId: 'obj-main',
          fieldId: 'ReadonlyIllegal',
          message: 'Clock divider exceeds external MCAL limit',
          remedy: 'Update the external MCAL source file',
        },
        {
          code: 'PUB_WARN_002',
          severity: 'warning',
          scope: 'definition',
          objectId: 'obj-main',
          fieldId: 'ReadonlyWarn',
          message: 'Published module revision differs from target baseline',
          remedy: '',
        },
      ],
    });

    const view = render(createElement(ContainerView, { controller: c }));
    const attentionGroup = view.container.querySelector('[data-parameter-group="attention"]');
    const coreGroup = view.container.querySelector('[data-parameter-group="core"]');
    const defaultGroup = view.container.querySelector('[data-parameter-group="default"]');
    expect(attentionGroup).not.toBeNull();
    expect(coreGroup).not.toBeNull();
    expect(defaultGroup).not.toBeNull();

    // Zero role="alert" spam in the parameter card stream; inline emphasis on error/warning badges.
    expect(view.container.querySelectorAll('.parameter-card-list [role="alert"]')).toHaveLength(0);
    expect(attentionGroup.querySelector('.status-error')?.getAttribute('data-emphasis')).toBe(
      'inline',
    );
    expect(attentionGroup.querySelector('.status-warning')?.getAttribute('data-emphasis')).toBe(
      'inline',
    );

    // Read-only illegal item stays in Attention with complete error details & editableHint.
    const roErrCard = attentionGroup.querySelector('[data-parameter-row="ReadonlyIllegal"]');
    expect(roErrCard).not.toBeNull();
    expect(roErrCard.classList.contains('row-err')).toBe(true);
    expect(roErrCard.querySelector('input, select')).toBeNull();
    expect(roErrCard.querySelector('.field-error')?.textContent).toContain('MCAL_ERR_001');
    expect(roErrCard.querySelector('.field-error')?.textContent).toContain(
      'Clock divider exceeds external MCAL limit',
    );
    expect(roErrCard.querySelector('[data-lock-scope="readOnlyFile"]')).not.toBeNull();
    expect(roErrCard.querySelector('[data-editable-hint]')?.textContent).toContain(
      'external/mcal/Can_EcucValues.arxml',
    );
    expect(roErrCard.querySelector('[data-provenance="baseInherited"]')).not.toBeNull();
    expect(roErrCard.textContent).toContain('mcal-base');

    // Read-only warning stays in Attention with lockedField scope.
    const roWarnCard = attentionGroup.querySelector('[data-parameter-row="ReadonlyWarn"]');
    expect(roWarnCard).not.toBeNull();
    expect(roWarnCard.querySelector('[data-lock-scope="lockedField"]')).not.toBeNull();
    expect(roWarnCard.textContent).toContain('PUB_WARN_002');

    // Same-value overrides stay in Core (not Default) with baseValue / variant details.
    const projCard = coreGroup.querySelector('[data-parameter-row="SameValueProjectOverride"]');
    expect(projCard).not.toBeNull();
    expect(projCard.querySelector('[data-provenance="projectOverride"]')).not.toBeNull();
    expect(projCard.textContent).toContain('250');

    const varCard = coreGroup.querySelector('[data-parameter-row="SameValueVariantOverride"]');
    expect(varCard).not.toBeNull();
    expect(varCard.querySelector('[data-provenance="variantOverride"]')).not.toBeNull();
    expect(varCard.textContent).toContain('Powertrain=EV');
    expect(varCard.textContent).toContain('20');

    // All 4 derived kinds & unconfirmed appear in Core.
    for (const [id, kind, ref] of [
      ['DerivedDbc', 'dbc', 'Chassis.dbc#0x120'],
      ['DerivedLdf', 'ldf', 'DoorLin.ldf#Frame1'],
      ['DerivedExtract', 'ecuExtract', 'EcuExtract.arxml#/Sys/Sig1'],
      ['DerivedLinked', 'linkedGroup', '/CanIf/SharedCanId'],
    ]) {
      const card = coreGroup.querySelector(`[data-parameter-row="${id}"]`);
      expect(card, id).not.toBeNull();
      expect(
        card.querySelector(`[data-provenance="derived"][data-derived-kind="${kind}"]`),
      ).not.toBeNull();
      expect(card.textContent).toContain(ref);
    }
    expect(coreGroup.querySelector('[data-parameter-row="UnconfirmedParam"]')).not.toBeNull();
    expect(defaultGroup.querySelector('[data-parameter-row="UnconfirmedParam"]')).toBeNull();
    const unknownCard = coreGroup.querySelector('[data-parameter-row="UnknownAbsentParam"]');
    expect(unknownCard).not.toBeNull();
    expect(unknownCard.querySelector('[data-provenance="unknown"]')).not.toBeNull();
    expect(defaultGroup.querySelector('[data-parameter-row="UnknownAbsentParam"]')).toBeNull();

    // Default group is collapsed initially because Attention & Core exist.
    expect(defaultGroup.getAttribute('data-open')).toBe('false');
    const defaultToggle = within(defaultGroup).getByTestId('parameter-default-group-toggle');
    expect(defaultToggle.getAttribute('aria-expanded')).toBe('false');
    expect(defaultGroup.querySelector('.collapsible-grid')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });

  test('Default group toggles manually, auto-expands on activeFieldId, stays open when alone, and opens on changed/issues filters', () => {
    const coreField = makeField('CoreParam', { provenance: { kind: 'userExplicit' } });
    const defaultField = makeField('DefParam', {
      defaultValue: { kind: 'integer', lexeme: '100' },
      current: { state: 'absent' },
      provenance: { kind: 'definitionDefault' },
    });

    const c = makeController({ fields: [coreField, defaultField] });
    const view = render(createElement(ContainerView, { controller: c }));
    const getDefaultGroup = () => view.container.querySelector('[data-parameter-group="default"]');

    // Collapsed initially
    expect(getDefaultGroup().getAttribute('data-open')).toBe('false');

    // Manual toggle opens and closes
    fireEvent.click(within(getDefaultGroup()).getByTestId('parameter-default-group-toggle'));
    expect(getDefaultGroup().getAttribute('data-open')).toBe('true');
    fireEvent.click(within(getDefaultGroup()).getByTestId('parameter-default-group-toggle'));
    expect(getDefaultGroup().getAttribute('data-open')).toBe('false');

    // External activeFieldId pointing into default group auto-expands synchronously
    view.rerender(
      createElement(ContainerView, {
        controller: makeController({
          fields: [coreField, defaultField],
          activeFieldId: 'DefParam',
        }),
      }),
    );
    expect(getDefaultGroup().getAttribute('data-open')).toBe('true');
    expect(getDefaultGroup().querySelector('.collapsible-grid')?.hasAttribute('aria-hidden')).toBe(
      false,
    );

    // When ONLY default fields exist, default group starts expanded without collapsed toggle
    cleanup();
    const onlyDefaultView = render(
      createElement(ContainerView, { controller: makeController({ fields: [defaultField] }) }),
    );
    const onlyDefaultGroup = onlyDefaultView.container.querySelector(
      '[data-parameter-group="default"]',
    );
    expect(onlyDefaultGroup.getAttribute('data-open')).toBe('true');
    expect(onlyDefaultView.queryByTestId('parameter-default-group-toggle')).toBeNull();
  });

  test('renders three distinct lock scopes (readOnlyFile / lockedObject / lockedField) with editableHint', () => {
    const roObj = makeObject('obj-ro', {
      sourceId: 'src-ro',
      writable: false,
      lock: { reason: 'readOnlySourceFile', editableHint: 'mcal/Can.arxml' },
    });
    const baseObj = makeObject('obj-base', {
      sourceId: 'src-rw',
      writable: false,
      lock: { reason: 'baseLayerImmutable', editableHint: 'project.operations' },
    });
    const fields = [
      makeField('FFileLock', {
        objectId: 'obj-ro',
        writable: false,
        lock: { reason: 'readOnlySourceFile', editableHint: 'mcal/Can.arxml' },
      }),
      makeField('FObjLock', {
        objectId: 'obj-base',
        writable: false,
        lock: { reason: 'baseLayerImmutable', editableHint: 'project.operations' },
      }),
      makeField('FFieldLock', {
        objectId: 'obj-base',
        writable: false,
        lock: { reason: 'unsafeXmlContext', editableHint: 'canif.arxml#line-88' },
      }),
    ];
    const c = makeController({
      objects: [roObj, baseObj],
      fields,
      objectSelection: ['obj-ro', 'obj-base'],
      sources: [
        {
          sourceId: 'src-ro',
          path: '/workspace/ecu/mcal/Can.arxml',
          readonly: true,
          sha256: '1',
          roleHint: 'external-mcal',
        },
        {
          sourceId: 'src-rw',
          path: '/workspace/ecu/canif.arxml',
          readonly: false,
          sha256: '2',
          roleHint: 'base',
        },
      ],
    });
    const view = render(createElement(ContainerView, { controller: c }));
    // Multi-object selection preserves object path section headings
    expect(view.container.querySelectorAll('.parameter-object-heading')).toHaveLength(2);
    expect(
      view.container.querySelector(
        '[data-parameter-row="FFileLock"] [data-lock-scope="readOnlyFile"]',
      ),
    ).not.toBeNull();
    expect(
      view.container.querySelector(
        '[data-parameter-row="FObjLock"] [data-lock-scope="lockedObject"]',
      ),
    ).not.toBeNull();
    expect(
      view.container.querySelector(
        '[data-parameter-row="FFieldLock"] [data-lock-scope="lockedField"]',
      ),
    ).not.toBeNull();
    expect(
      view.container.querySelector('[data-parameter-row="FFieldLock"] [data-editable-hint]')
        ?.textContent,
    ).toContain('canif.arxml#line-88');
  });

  test('preserves single-cell Enter/Escape, equivalent value guard, BatchBar, ContextMenu, and FilterBar', () => {
    const baud = makeField('CanBaudRate', {
      defaultValue: { kind: 'integer', lexeme: '500' },
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
      unit: 'kbit/s',
      minimum: '10',
      maximum: '1000',
      provenance: { kind: 'userExplicit' },
    });
    const floatField = makeField('TxPeriod', {
      kind: 'float',
      current: { state: 'explicit', value: { kind: 'float', lexeme: '0.01' } },
      provenance: { kind: 'userExplicit' },
    });
    const stagedChange = {
      op: 'set-value',
      changeId: 'CanBaudRate',
      field: { kind: 'existing', fieldId: 'CanBaudRate' },
      expected: baud.current,
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '250' } },
    };
    const c = makeController({
      workspace: mockWorkspace(),
      disabled: false,
      fields: [baud, floatField],
      changes: [stagedChange],
    });
    const view = render(createElement(ConfigurationDocument, { controller: c }));

    // BatchBar is visible with pending change count and clicking Preview triggers prepareChanges
    const batchBar = view.container.querySelector('.batch-bar');
    expect(batchBar).not.toBeNull();
    fireEvent.click(
      within(batchBar).getByRole('button', { name: translate('action.previewChanges') }),
    );
    expect(c.prepareChanges).toHaveBeenCalledTimes(1);

    // Enter commits staged field; Escape reverts only that cell without bubbling out
    const baudInput = view.container.querySelector('[data-field-id="CanBaudRate"]');
    fireEvent.keyDown(baudInput, { key: 'Enter' });
    expect(c.applyField).toHaveBeenCalledWith('CanBaudRate');

    const outsideEscape = vi.fn();
    document.addEventListener('keydown', outsideEscape);
    baudInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    document.removeEventListener('keydown', outsideEscape);
    expect(c.discardChanges).toHaveBeenCalledWith('CanBaudRate');
    expect(outsideEscape).not.toHaveBeenCalled();

    // Equivalent float input does not stage a false dirty edit
    const floatInput = view.container.querySelector('[data-field-id="TxPeriod"]');
    fireEvent.change(floatInput, { target: { value: '0.010' } });
    expect(c.stageChange).not.toHaveBeenCalled();

    // ContextMenu on parameter card offers Apply / Revert / Use default / Remove value
    const baudCard = view.container.querySelector('[data-parameter-row="CanBaudRate"]');
    fireEvent.contextMenu(baudCard);
    const menu = document.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu.textContent).toContain(translate('action.applyParameter'));
    expect(menu.textContent).toContain(translate('editor.container.revert'));
    expect(menu.textContent).toContain(translate('editor.objects.useDefault'));
    expect(menu.textContent).toContain(translate('editor.objects.removeValue'));
    fireEvent.keyDown(menu, { key: 'Escape' });

    // FilterBar filters to Changed only
    fireEvent.click(
      view.getByRole('button', {
        name: new RegExp(`^${translate('editor.container.filterChanged')}`),
      }),
    );
    expect(view.container.querySelector('[data-parameter-row="CanBaudRate"]')).not.toBeNull();
    expect(view.container.querySelector('[data-parameter-row="TxPeriod"]')).toBeNull();
  });

  test('preserves input focus and caret selection when editing transitions a field from Core to Attention', () => {
    const baud = makeField('CanBaudRate', {
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
      provenance: { kind: 'userExplicit' },
    });
    const baseCtrl = makeController({ fields: [baud] });
    const view = render(createElement(ContainerView, { controller: baseCtrl }));
    const coreInput = view.container.querySelector('[data-field-id="CanBaudRate"]');
    expect(coreInput.closest('[data-parameter-group="core"]')).not.toBeNull();
    coreInput.focus();
    coreInput.setSelectionRange(1, 2);
    expect(document.activeElement).toBe(coreInput);

    // Simulate staging a change with an explicit mid-string selection that moves Core -> Attention.
    fireEvent.change(coreInput, { target: { value: '250', selectionStart: 1, selectionEnd: 2 } });
    const stagedCtrl = makeController({
      fields: [baud],
      changes: [
        {
          op: 'set-value',
          changeId: 'CanBaudRate',
          field: { kind: 'existing', fieldId: 'CanBaudRate' },
          expected: baud.current,
          value: { state: 'explicit', value: { kind: 'integer', lexeme: '250' } },
        },
      ],
    });
    view.rerender(createElement(ContainerView, { controller: stagedCtrl }));
    const attentionInput = view.container.querySelector('[data-field-id="CanBaudRate"]');
    expect(attentionInput.closest('[data-parameter-group="attention"]')).not.toBeNull();
    expect(document.activeElement).toBe(attentionInput);
    expect(attentionInput.selectionStart).toBe(1);
    expect(attentionInput.selectionEnd).toBe(2);
  });

  test('preserves manual Default group expansion across Changed/Issues filter round-trips and auto-expands when active field migrates into Default', () => {
    const changedField = makeField('ChangedCore', {
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '10' } },
      provenance: { kind: 'userExplicit' },
    });
    const missingReqField = makeField('MissingReq', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: null,
      provenance: { kind: 'unconfirmed' },
    });
    const defaultField = makeField('DefParam', {
      defaultValue: { kind: 'integer', lexeme: '100' },
      current: { state: 'absent' },
      provenance: { kind: 'definitionDefault' },
    });
    const stagedChange = {
      op: 'set-value',
      changeId: 'ChangedCore',
      field: { kind: 'existing', fieldId: 'ChangedCore' },
      expected: changedField.current,
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '20' } },
    };

    const view = render(
      createElement(ContainerView, {
        controller: makeController({
          fields: [changedField, missingReqField, defaultField],
          changes: [stagedChange],
        }),
      }),
    );
    const getDefaultGroup = () => view.container.querySelector('[data-parameter-group="default"]');
    const clickFilter = (key) =>
      fireEvent.click(view.getByRole('button', { name: new RegExp(`^${translate(key)}`) }));

    // 1. Manually expand Default -> switch to Changed (unmounts Default) -> back to All -> stays open.
    expect(getDefaultGroup().getAttribute('data-open')).toBe('false');
    fireEvent.click(within(getDefaultGroup()).getByTestId('parameter-default-group-toggle'));
    expect(getDefaultGroup().getAttribute('data-open')).toBe('true');

    clickFilter('editor.container.filterChanged');
    expect(getDefaultGroup()).toBeNull();
    clickFilter('editor.container.filterAll');
    expect(getDefaultGroup().getAttribute('data-open')).toBe('true');

    // 2. Switch to Issues (unmounts Default again) -> back to All -> still stays open.
    clickFilter('editor.container.filterIssues');
    expect(getDefaultGroup()).toBeNull();
    clickFilter('editor.container.filterAll');
    expect(getDefaultGroup().getAttribute('data-open')).toBe('true');

    // 3. Manually collapse -> filter round-trip does NOT permanently force manual open.
    fireEvent.click(within(getDefaultGroup()).getByTestId('parameter-default-group-toggle'));
    expect(getDefaultGroup().getAttribute('data-open')).toBe('false');
    clickFilter('editor.container.filterChanged');
    clickFilter('editor.container.filterAll');
    expect(getDefaultGroup().getAttribute('data-open')).toBe('false');

    // 4. activeFieldId unchanged while the field migrates from Core/Attention -> Default -> auto-expands.
    cleanup();
    const migratingCore = makeField('MigratingParam', {
      defaultValue: { kind: 'integer', lexeme: '42' },
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '99' } },
      provenance: { kind: 'userExplicit' },
    });
    const otherCore = makeField('OtherCore', { provenance: { kind: 'userExplicit' } });
    const otherDefault = makeField('OtherDefault', {
      defaultValue: { kind: 'integer', lexeme: '7' },
      current: { state: 'absent' },
      provenance: { kind: 'definitionDefault' },
    });

    const migrateView = render(
      createElement(ContainerView, {
        controller: makeController({
          fields: [otherCore, migratingCore, otherDefault],
          activeFieldId: 'MigratingParam',
        }),
      }),
    );
    const getMigrateDefault = () =>
      migrateView.container.querySelector('[data-parameter-group="default"]');
    expect(getMigrateDefault().getAttribute('data-open')).toBe('false');

    // Same activeFieldId ('MigratingParam'), now classified into Default (e.g. reverted to default).
    const migratedToDefault = {
      ...migratingCore,
      current: { state: 'absent' },
      provenance: { kind: 'definitionDefault' },
    };
    migrateView.rerender(
      createElement(ContainerView, {
        controller: makeController({
          fields: [otherCore, migratedToDefault, otherDefault],
          activeFieldId: 'MigratingParam',
        }),
      }),
    );
    expect(getMigrateDefault().getAttribute('data-open')).toBe('true');
    expect(
      getMigrateDefault().querySelector('[data-parameter-row="MigratingParam"]'),
    ).not.toBeNull();
    expect(
      getMigrateDefault().querySelector('.collapsible-grid')?.hasAttribute('aria-hidden'),
    ).toBe(false);
  });

  test('aligns required-missing fields under Issues filter and separates valid staged drafts into Changed', () => {
    const reqValue = makeField('ReqMissingVal', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: null,
      provenance: { kind: 'unconfirmed' },
    });
    const reqRef = makeField('ReqMissingRef', {
      kind: 'reference',
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: { state: 'absent' },
      provenance: { kind: 'unconfirmed' },
    });
    const cleanCore = makeField('HealthyCore', { provenance: { kind: 'userExplicit' } });

    expect(isRequiredFieldMissing(reqValue)).toBe(true);
    expect(
      isRequiredFieldMissing(reqValue, {
        op: 'set-value',
        changeId: 'ReqMissingVal',
        field: { kind: 'existing', fieldId: 'ReqMissingVal' },
        expected: reqValue.current,
        value: { state: 'explicit', value: { kind: 'integer', lexeme: '128' } },
      }),
    ).toBe(false);
    expect(
      isRequiredFieldMissing(reqValue, {
        op: 'set-value',
        changeId: 'ReqMissingVal',
        field: { kind: 'existing', fieldId: 'ReqMissingVal' },
        expected: reqValue.current,
        value: { state: 'explicit', value: { kind: 'integer', lexeme: '   ' } },
      }),
    ).toBe(true);
    expect(
      isRequiredFieldMissing(reqRef, {
        op: 'set-reference',
        changeId: 'ReqMissingRef',
        field: { kind: 'existing', fieldId: 'ReqMissingRef' },
        expected: reqRef.reference,
        value: {
          state: 'explicit',
          rawPath: '/Configuration/CanIf/Target',
          dest: 'ECUC-CONTAINER-VALUE',
          target: { kind: 'existing', objectId: 'obj-target' },
        },
      }),
    ).toBe(false);

    // Without backend diagnostics, required-missing fields still appear under Issues (not Changed).
    const view = render(
      createElement(ContainerView, {
        controller: makeController({ fields: [reqValue, reqRef, cleanCore], diagnostics: [] }),
      }),
    );
    expect(
      view.queryByRole('button', {
        name: new RegExp(`^${translate('editor.container.filterChanged')}`),
      }),
    ).toBeNull();
    const issuesBtn = view.getByRole('button', {
      name: new RegExp(`^${translate('editor.container.filterIssues')}`),
    });
    expect(issuesBtn.textContent).toContain('(2)');
    fireEvent.click(issuesBtn);
    expect(view.container.querySelector('[data-parameter-row="ReqMissingVal"]')).not.toBeNull();
    expect(view.container.querySelector('[data-parameter-row="ReqMissingRef"]')).not.toBeNull();
    expect(view.container.querySelector('[data-parameter-row="HealthyCore"]')).toBeNull();

    // Staging valid non-empty value & explicit reference resolves missing issue and moves them to Changed only.
    view.rerender(
      createElement(ContainerView, {
        controller: makeController({
          fields: [reqValue, reqRef, cleanCore],
          diagnostics: [],
          changes: [
            {
              op: 'set-value',
              changeId: 'ReqMissingVal',
              field: { kind: 'existing', fieldId: 'ReqMissingVal' },
              expected: reqValue.current,
              value: { state: 'explicit', value: { kind: 'integer', lexeme: '128' } },
            },
            {
              op: 'set-reference',
              changeId: 'ReqMissingRef',
              field: { kind: 'existing', fieldId: 'ReqMissingRef' },
              expected: reqRef.reference,
              value: {
                state: 'explicit',
                rawPath: '/Configuration/CanIf/Target',
                dest: 'ECUC-CONTAINER-VALUE',
                target: { kind: 'existing', objectId: 'obj-target' },
              },
            },
          ],
        }),
      }),
    );
    expect(
      view.queryByRole('button', {
        name: new RegExp(`^${translate('editor.container.filterIssues')}`),
      }),
    ).toBeNull();
    const changedBtn = view.getByRole('button', {
      name: new RegExp(`^${translate('editor.container.filterChanged')}`),
    });
    expect(changedBtn.textContent).toContain('(2)');
    fireEvent.click(changedBtn);
    const valRow = view.container.querySelector('[data-parameter-row="ReqMissingVal"]');
    const refRow = view.container.querySelector('[data-parameter-row="ReqMissingRef"]');
    expect(valRow).not.toBeNull();
    expect(refRow).not.toBeNull();
    expect(valRow.querySelector('.status-missing')).toBeNull();
    expect(refRow.querySelector('.status-missing')).toBeNull();
  });

  test('keeps a focused required-missing field mounted in Issues during character-by-character typing and releases on blur, Enter, Escape, or filter switch', () => {
    function StatefulContainer({ fields, initialChanges = [], onApplyField }) {
      const [changes, setChanges] = useState(initialChanges);
      const [activeFieldId, setActiveFieldId] = useState(null);
      const controller = makeController({
        fields,
        diagnostics: [],
        changes,
        activeFieldId,
        setActiveFieldId,
        stageChange: (change) =>
          setChanges((prev) => [
            ...prev.filter((item) => item.changeId !== change.changeId),
            change,
          ]),
        discardChanges: (changeId) =>
          setChanges((prev) => prev.filter((item) => item.changeId !== changeId)),
        applyField: (fieldId) => {
          onApplyField?.(fieldId);
        },
      });
      return createElement(ContainerView, { controller });
    }

    const reqInt = makeField('ReqMissingInt', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: null,
      provenance: { kind: 'unconfirmed' },
    });
    const otherReqInt = makeField('OtherReqMissingInt', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: null,
      provenance: { kind: 'unconfirmed' },
    });
    const healthyCore = makeField('HealthyCore', { provenance: { kind: 'userExplicit' } });
    const filterBtn = (view, key) =>
      view.getByRole('button', { name: new RegExp(`^${translate(key)}`) });
    const queryFilterBtn = (view, key) =>
      view.queryByRole('button', { name: new RegExp(`^${translate(key)}`) });

    // 1. Sole issue field: typing '1' -> '12' -> '128' stays mounted & focused without EmptyState;
    //    blurring immediately releases the pin so it exits Issues and stays in Changed / All.
    const view = render(createElement(StatefulContainer, { fields: [reqInt, healthyCore] }));
    fireEvent.click(filterBtn(view, 'editor.container.filterIssues'));
    const input = view.container.querySelector('[data-field-id="ReqMissingInt"]');
    expect(input).not.toBeNull();
    act(() => {
      input.focus();
    });
    expect(document.activeElement).toBe(input);

    for (const typed of ['1', '12', '128']) {
      fireEvent.change(input, { target: { value: typed } });
      const liveInput = view.container.querySelector('[data-field-id="ReqMissingInt"]');
      expect(liveInput).toBe(input);
      expect(document.activeElement).toBe(liveInput);
      expect(liveInput.value).toBe(typed);
      expect(view.queryByText(translate('editor.container.noFilterMatch'))).toBeNull();
      expect(queryFilterBtn(view, 'editor.container.filterIssues')).toBeNull();
      expect(
        view.container.querySelector('[data-parameter-row="ReqMissingInt"] .status-missing'),
      ).toBeNull();
    }

    // Moving focus to the card's Apply button keeps the card mounted until click runs;
    // blurring outside exits Issues immediately.
    act(() => {
      input.blur();
    });
    expect(view.container.querySelector('[data-parameter-row="ReqMissingInt"]')).toBeNull();
    expect(view.getByText(translate('editor.container.noFilterMatch'))).toBeTruthy();

    fireEvent.click(filterBtn(view, 'editor.container.filterChanged'));
    expect(view.container.querySelector('[data-field-id="ReqMissingInt"]')?.value).toBe('128');
    fireEvent.click(filterBtn(view, 'editor.container.filterAll'));
    expect(view.container.querySelector('[data-field-id="ReqMissingInt"]')?.value).toBe('128');
    cleanup();

    // 2. Enter to apply, Apply button click, and explicit filter switch all release the pin immediately.
    const thirdReqInt = makeField('ThirdReqMissingInt', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: null,
      provenance: { kind: 'unconfirmed' },
    });
    const onApply = vi.fn();
    const multiView = render(
      createElement(StatefulContainer, {
        fields: [reqInt, otherReqInt, thirdReqInt, healthyCore],
        onApplyField: onApply,
      }),
    );
    fireEvent.click(filterBtn(multiView, 'editor.container.filterIssues'));
    const firstInput = multiView.container.querySelector('[data-field-id="ReqMissingInt"]');
    act(() => {
      firstInput.focus();
    });
    fireEvent.change(firstInput, { target: { value: '1' } });
    fireEvent.change(firstInput, { target: { value: '128' } });
    expect(
      multiView.container.querySelector('[data-parameter-row="ReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.keyDown(firstInput, { key: 'Enter' });
    expect(onApply).toHaveBeenCalledWith('ReqMissingInt');
    expect(multiView.container.querySelector('[data-parameter-row="ReqMissingInt"]')).toBeNull();

    // Moving focus to the card's Apply button keeps it clickable, then clicking Apply releases the pin.
    const secondInput = multiView.container.querySelector('[data-field-id="OtherReqMissingInt"]');
    act(() => {
      secondInput.focus();
    });
    fireEvent.change(secondInput, { target: { value: '64' } });
    const applyBtn = multiView.container.querySelector(
      '[data-parameter-row="OtherReqMissingInt"] .param-apply-btn',
    );
    fireEvent.blur(secondInput, { relatedTarget: applyBtn });
    expect(
      multiView.container.querySelector('[data-parameter-row="OtherReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.click(applyBtn);
    expect(onApply).toHaveBeenCalledWith('OtherReqMissingInt');
    expect(
      multiView.container.querySelector('[data-parameter-row="OtherReqMissingInt"]'),
    ).toBeNull();

    // Explicit filter switch without blur clears the pin so returning to Issues does not keep it.
    const fourthReqInt = makeField('FourthReqMissingInt', {
      lowerMultiplicity: 1,
      current: { state: 'absent' },
      reference: null,
      provenance: { kind: 'unconfirmed' },
    });
    cleanup();
    const switchView = render(
      createElement(StatefulContainer, { fields: [thirdReqInt, fourthReqInt, healthyCore] }),
    );
    fireEvent.click(filterBtn(switchView, 'editor.container.filterIssues'));
    const thirdInput = switchView.container.querySelector('[data-field-id="ThirdReqMissingInt"]');
    act(() => {
      thirdInput.focus();
    });
    fireEvent.change(thirdInput, { target: { value: '32' } });
    expect(
      switchView.container.querySelector('[data-parameter-row="ThirdReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.click(filterBtn(switchView, 'editor.container.filterAll'));
    fireEvent.click(filterBtn(switchView, 'editor.container.filterIssues'));
    expect(
      switchView.container.querySelector('[data-parameter-row="ThirdReqMissingInt"]'),
    ).toBeNull();
    expect(
      switchView.container.querySelector('[data-parameter-row="FourthReqMissingInt"]'),
    ).not.toBeNull();
    fireEvent.click(filterBtn(switchView, 'editor.container.filterChanged'));
    expect(switchView.container.querySelector('[data-field-id="ThirdReqMissingInt"]')?.value).toBe(
      '32',
    );
    cleanup();

    // 3. Escape reverts and releases the pin (both for out-of-range draft and re-typed required missing).
    const ranged = makeField('CanBaudRate', {
      minimum: '10',
      maximum: '1000',
      current: { state: 'explicit', value: { kind: 'integer', lexeme: '500' } },
      provenance: { kind: 'userExplicit' },
    });
    const outOfRangeDraft = {
      op: 'set-value',
      changeId: 'CanBaudRate',
      field: { kind: 'existing', fieldId: 'CanBaudRate' },
      expected: ranged.current,
      value: { state: 'explicit', value: { kind: 'integer', lexeme: '5' } },
    };
    const escView = render(
      createElement(StatefulContainer, {
        fields: [ranged, reqInt],
        initialChanges: [outOfRangeDraft],
      }),
    );
    fireEvent.click(filterBtn(escView, 'editor.container.filterIssues'));
    const baudInput = escView.container.querySelector('[data-field-id="CanBaudRate"]');
    act(() => {
      baudInput.focus();
    });
    fireEvent.change(baudInput, { target: { value: '50' } });
    expect(escView.container.querySelector('[data-parameter-row="CanBaudRate"]')).not.toBeNull();
    fireEvent.keyDown(baudInput, { key: 'Escape' });
    expect(escView.container.querySelector('[data-parameter-row="CanBaudRate"]')).toBeNull();

    // After Escape reverts a required-missing field, typing again without re-focusing still pins cleanly.
    const reqInput = escView.container.querySelector('[data-field-id="ReqMissingInt"]');
    act(() => {
      reqInput.focus();
    });
    fireEvent.change(reqInput, { target: { value: '12' } });
    fireEvent.keyDown(reqInput, { key: 'Escape' });
    expect(escView.container.querySelector('[data-field-id="ReqMissingInt"]')?.value).toBe('');
    fireEvent.change(reqInput, { target: { value: '2' } });
    fireEvent.change(reqInput, { target: { value: '256' } });
    expect(escView.container.querySelector('[data-field-id="ReqMissingInt"]')).toBe(reqInput);
    expect(document.activeElement).toBe(reqInput);
    expect(reqInput.value).toBe('256');
  });

  test('allows long spaceless default values to wrap while keeping short numeric specs nowrap', () => {
    const containerCss = readFileSync('src/features/editing/ContainerView.css', 'utf8');
    expect(containerCss).toMatch(
      /\.param-spec-val\s*\{[^}]*white-space:\s*nowrap;[^}]*overflow-wrap:\s*normal;/,
    );
    expect(containerCss).toMatch(
      /\.param-spec-val\.param-spec-val-wrap\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/,
    );

    const longDefault = 'AUTOSAR_LONG_DEFAULT_TOKEN_'.repeat(4);
    expect(longDefault.length).toBeGreaterThanOrEqual(100);
    const field = makeField('LongDefaultParam', {
      kind: 'string',
      unit: 'kbit/s',
      minimum: '0',
      maximum: '4294967295',
      defaultValue: { kind: 'string', lexeme: longDefault },
      current: { state: 'explicit', value: { kind: 'string', lexeme: 'custom' } },
      provenance: { kind: 'userExplicit' },
    });
    const view = render(
      createElement(ContainerView, { controller: makeController({ fields: [field] }) }),
    );
    const row = view.container.querySelector('[data-parameter-row="LongDefaultParam"]');
    const defaultSpec = row.querySelector('[data-spec="default"] .param-spec-val');
    expect(defaultSpec.classList.contains('param-spec-val-wrap')).toBe(true);
    expect(defaultSpec.textContent).toBe(longDefault);
    expect(defaultSpec.getAttribute('title')).toBe(longDefault);

    for (const spec of ['unit', 'range', 'multiplicity']) {
      const el = row.querySelector(`[data-spec="${spec}"] .param-spec-val`);
      expect(el, spec).not.toBeNull();
      expect(el.classList.contains('param-spec-val-wrap'), spec).toBe(false);
    }
  });

  test('deduplicates redundant read-only file lock phrasing while preserving guidance, editableHint, and distinct lock labels', () => {
    const roField = makeField('RoFileParam', {
      writable: false,
      lock: { reason: 'readOnlySourceFile', editableHint: 'external/mcal/Can.arxml' },
      provenance: { kind: 'baseInherited', layer: 'mcal', file: 'Can.arxml' },
    });
    const lockedField = makeField('PubLockedParam', {
      writable: false,
      lock: { reason: 'publishedInformation', editableHint: null },
      provenance: { kind: 'userExplicit' },
    });
    const c = makeController({
      fields: [roField, lockedField],
      diagnostics: [
        {
          code: 'MCAL_ERR_DEDUPE',
          severity: 'error',
          scope: 'definition',
          objectId: 'obj-main',
          fieldId: 'RoFileParam',
          message: 'Clock divider out of range',
          remedy: '',
        },
      ],
    });

    for (const [lang, expectedScope, forbiddenDup, expectedDetail, expectedDistinctReason] of [
      ['zh-CN', '只读文件', '只读源文件', '请在源文件所属工程中编辑。', '模块发布信息'],
      [
        'en',
        'Read-only file',
        'Read-only source file',
        'Edit in its owning project.',
        'Published information',
      ],
    ]) {
      previewLanguage(lang);
      const view = render(createElement(ContainerView, { controller: c }));
      const roStrip = view.container.querySelector(
        '[data-parameter-row="RoFileParam"] .param-lock-strip',
      );
      expect(roStrip.textContent).toContain(expectedScope);
      expect(roStrip.textContent).toContain(expectedDetail);
      expect(roStrip.textContent).toContain('external/mcal/Can.arxml');
      expect(roStrip.textContent).not.toContain(forbiddenDup);
      expect(
        view.container.querySelector('[data-parameter-row="RoFileParam"] .field-error')
          ?.textContent,
      ).toContain('MCAL_ERR_DEDUPE');

      const pubStrip = view.container.querySelector(
        '[data-parameter-row="PubLockedParam"] .param-lock-strip',
      );
      expect(pubStrip.textContent).toContain(expectedDistinctReason);
      cleanup();
    }
  });
});

describe('ObjectInspector & FieldDetails: structured locks, provenance, readonly & roleHint', () => {
  test('displays structured object.lock with editableHint, source.readonly, and friendly source.roleHint in both languages', () => {
    const roObj = makeObject('obj-mcal', {
      sourceId: 'src-mcal',
      writable: false,
      lock: {
        reason: 'readOnlySourceFile',
        editableHint: 'external/vendor/mcal/Can_PBcfg_Values.arxml',
      },
      reason: 'Fallback text should stay superseded by structured lock',
    });
    const field = makeField('McalClockRef', {
      objectId: 'obj-mcal',
      writable: false,
      lock: {
        reason: 'readOnlySourceFile',
        editableHint: 'external/vendor/mcal/Can_PBcfg_Values.arxml',
      },
      provenance: {
        kind: 'variantOverride',
        group: 'ChipRev',
        option: 'RevB',
        baseValue: { kind: 'integer', lexeme: '80000000' },
      },
    });
    const c = makeController({
      objects: [roObj],
      fields: [field],
      activeObjectId: 'obj-mcal',
      activeFieldId: 'McalClockRef',
      sources: [
        {
          sourceId: 'src-mcal',
          path: '/workspace/ecu/external/vendor/mcal/Can_PBcfg_Values.arxml',
          readonly: true,
          sha256: 'deadbeef',
          roleHint: 'external-mcal',
        },
      ],
    });

    for (const [lang, expectedRole, expectedScope] of [
      ['zh-CN', '外部 MCAL', '只读文件'],
      ['en', 'External MCAL', 'Read-only file'],
    ]) {
      previewLanguage(lang);
      const view = render(createElement(ObjectInspector, { controller: c }));

      const objLockBox = view.container.querySelector('.inspector-lock-box');
      expect(objLockBox).not.toBeNull();
      expect(objLockBox.getAttribute('data-lock-scope')).toBe('readOnlyFile');
      expect(objLockBox.getAttribute('data-lock-reason')).toBe('readOnlySourceFile');
      expect(objLockBox.textContent).toContain(expectedScope);
      expect(objLockBox.textContent).toContain('external/vendor/mcal/Can_PBcfg_Values.arxml');

      // Source row shows readonly badge & friendly roleHint
      expect(view.container.querySelector('[data-source-readonly="true"]')).not.toBeNull();
      const roleBadge = view.container.querySelector('[data-source-role-hint="external-mcal"]');
      expect(roleBadge).not.toBeNull();
      expect(roleBadge.textContent).toBe(expectedRole);

      // FieldDetails shows Value origin + detail & Edit access with lock + editableHint
      const details = view.container.querySelector('.field-details');
      expect(details).not.toBeNull();
      expect(details.querySelector('[data-provenance="variantOverride"]')).not.toBeNull();
      expect(details.textContent).toContain('ChipRev=RevB');
      expect(details.textContent).toContain('80000000');
      const fieldLock = details.querySelector('.field-details-lock');
      expect(fieldLock).not.toBeNull();
      expect(fieldLock.getAttribute('data-lock-scope')).toBe('readOnlyFile');
      expect(fieldLock.textContent).toContain('external/vendor/mcal/Can_PBcfg_Values.arxml');
      cleanup();
    }
  });

  test('preserves legacy object.reason fallback when object.lock is absent and shows custom roleHint verbatim', () => {
    const legacyObj = makeObject('obj-legacy', {
      sourceId: 'src-custom',
      writable: false,
      lock: null,
      reason: 'Legacy read-only explanation',
    });
    const c = makeController({
      objects: [legacyObj],
      fields: [],
      activeObjectId: 'obj-legacy',
      sources: [
        {
          sourceId: 'src-custom',
          path: '/workspace/ecu/vendor.arxml',
          readonly: false,
          sha256: '1234',
          roleHint: 'vendor-future',
        },
      ],
    });
    const view = render(createElement(ObjectInspector, { controller: c }));
    expect(view.container.querySelector('.inspector-lock-box')).toBeNull();
    expect(view.container.textContent).toContain('Legacy read-only explanation');
    expect(view.container.querySelector('[data-source-readonly="true"]')).toBeNull();
    expect(
      view.container.querySelector('[data-source-role-hint="vendor-future"]')?.textContent,
    ).toBe('vendor-future');
  });
});
